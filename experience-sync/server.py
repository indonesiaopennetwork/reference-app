"""ION Experience sync server. Python 3 standard library only.

Keeps one small JSON state per *room* so a TV (/experience/display) and any
number of phones or tablets (/experience/controller) stay in step. Clients
long-poll GET /api/state; every change bumps the room's revision.

Two ways to run it:
  - Behind ion-landing-page (cloud / docker-compose): nginx forwards
    /experience/api/* here and serves the static files itself.
  - On a laptop, offline: `python server.py` also serves the static files
    from ../ion-landing-page/experience at /experience/.

State lives in memory, so run exactly ONE instance (the Terraform for the
Cloud Run service pins min = max = 1).
"""
import argparse, json, os, re, socket, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_STATIC = os.path.join(HERE, '..', 'ion-landing-page', 'experience')
PORT = int(os.environ.get('PORT', '8765'))
STATIC = os.environ.get('STATIC_DIR', '')  # empty = API only (cloud). Set by --static for laptop use.

FRESH = {'persona': '', 'story': -1, 'step': 0, 'lang': 'en', 'route': '', 'apps': [], 'app': '',
         'opts': {}, 'fulfil': '', 'offer': '', 'comm': '', 'shops': [], 'orderSeq': 0, 'orders': 0, 'seen': {'seller': [], 'customer': []}}
ALLOWED = set(FRESH) | {'boot'}
LIVE = 11            # seconds without a ping before a screen counts as gone
ROOM_TTL = 12 * 3600  # an untouched room is dropped after this long
MAX_ROOMS = 500
MAX_BODY = 16 * 1024
ROOM_RE = re.compile(r'^[a-z0-9_-]{1,24}$')


class Room:
    def __init__(self):
        self.cond = threading.Condition()
        self.state = dict(FRESH, rev=1, boot=True, tv=0, ctl=0)
        self.pings = {}  # (role, id) -> last seen
        self.touched = time.time()

    def counts(self):
        now = time.time()
        return {r: sum(1 for (rr, _), t in self.pings.items() if rr == r and now - t < LIVE) for r in ('tv', 'ctl')}

    def refresh(self):  # call with cond held
        c = self.counts()
        if c['tv'] != self.state['tv'] or c['ctl'] != self.state['ctl']:
            self.state['tv'], self.state['ctl'] = c['tv'], c['ctl']
            self.state['rev'] += 1
            self.cond.notify_all()

    def patch(self, d):
        s = self.state
        with self.cond:
            if d.get('_reset'):
                keep = {k: s[k] for k in ('lang', 'seen', 'orderSeq', 'boot')}
                s.update(json.loads(json.dumps(FRESH)))
                s.update(keep)
                if d.get('_boot'):
                    s['boot'] = True
                if d.get('_forget'):
                    s['seen'] = {'seller': [], 'customer': []}
            for k, v in d.items():
                if k in ALLOWED:
                    s[k] = v
            for k in d.get('_bump', []):
                if k in ('orderSeq', 'orders'):
                    s[k] += 1
            s['rev'] += 1
            self.cond.notify_all()


rooms, rooms_lock = {}, threading.Lock()


def get_room(name, create=True):
    with rooms_lock:
        r = rooms.get(name)
        if r is None and create:
            if len(rooms) >= MAX_ROOMS:
                return None
            r = rooms[name] = Room()
        if r:
            r.touched = time.time()
        return r


def watcher():
    while True:
        time.sleep(2)
        with rooms_lock:
            snapshot = list(rooms.items())
        now = time.time()
        for name, r in snapshot:
            with r.cond:
                r.refresh()
            if now - r.touched > ROOM_TTL:
                with rooms_lock:
                    rooms.pop(name, None)


class Quiet(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        import sys
        if isinstance(sys.exc_info()[1], (ConnectionError, BrokenPipeError, TimeoutError)):
            return  # a browser closed or refreshed mid-request: harmless
        super().handle_error(request, client_address)


class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=STATIC or HERE, **k)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _api(self):
        """Return (api path, query dict) if this is an API call, else (None, None).
        Accepts /api/... (behind nginx, prefix stripped) and /experience/api/... (direct)."""
        u = urlparse(self.path)
        p = u.path
        if p.startswith('/experience/'):
            p = p[len('/experience'):]
        if p.startswith('/api/') or p == '/healthz':
            return p, {k: v[0] for k, v in parse_qs(u.query).items()}
        return None, None

    def _room(self, q, create=True):
        name = q.get('room', '').lower()  # rooms are case-insensitive, so a code typed on a phone just works
        if not ROOM_RE.match(name):
            self._json({'error': 'bad room'}, 400)
            return None
        r = get_room(name, create)
        if r is None:
            self._json({'error': 'too many rooms'}, 503)
        return r

    def do_GET(self):
        p, q = self._api()
        if p == '/healthz':
            return self._json({'ok': True, 'rooms': len(rooms)})
        if p == '/api/state':
            r = self._room(q)
            if r is None:
                return
            try:
                have = int(q.get('rev', '-1'))
            except ValueError:
                have = -1
            with r.cond:  # long-poll: answer at once if newer, else wait up to 20s for a change
                if r.state['rev'] == have:
                    r.cond.wait(timeout=20)
                snap = dict(r.state)
            return self._json(snap)
        if p == '/api/info':  # laptop use only: the addresses a tablet can open
            return self._json({'port': PORT, 'urls': ['http://%s:%d/experience/controller' % (ip, PORT) for ip in lan_ips()]})
        if p:
            return self.send_error(404)
        if not STATIC:
            return self.send_error(404)
        path = urlparse(self.path).path
        if path in ('/', '/experience', '/experience/'):
            return self._redirect('/experience/controller')
        if path in ('/display', '/controller'):
            return self._redirect('/experience' + path)
        if path.startswith('/experience/'):
            rel = path[len('/experience'):]  # '/display', '/style.css', ...
            self.path = rel + '.html' if rel in ('/display', '/controller') else rel
            return super().do_GET()
        return self.send_error(404)

    def _redirect(self, to):
        self.send_response(302)
        self.send_header('Location', to)
        self.end_headers()

    def do_POST(self):
        p, q = self._api()
        if p not in ('/api/state', '/api/ping'):
            return self.send_error(404)
        try:
            n = int(self.headers.get('Content-Length', 0))
            if n > MAX_BODY:
                return self.send_error(413)
            d = json.loads(self.rfile.read(n) or b'{}')
            r = self._room(q)
            if r is None:
                return
            if p == '/api/ping':
                role = 'tv' if d.get('role') == 'tv' else 'ctl'
                with r.cond:
                    r.pings[(role, str(d.get('id', ''))[:40])] = time.time()
                    if len(r.pings) > 200:  # drop the oldest entries
                        for k in sorted(r.pings, key=r.pings.get)[:50]:
                            r.pings.pop(k, None)
                    r.refresh()
                return self._json({'ok': True})
            r.patch(d)
            self._json({'ok': True, 'rev': r.state['rev']})
        except (ValueError, TypeError):
            self.send_error(400)


def lan_ips():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('10.255.255.255', 1)); ips.add(s.getsockname()[0]); s.close()
    except Exception:
        pass
    try:
        for r in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(r[4][0])
    except Exception:
        pass
    return sorted(i for i in ips if not i.startswith('127.'))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--static', nargs='?', const=DEFAULT_STATIC, default=None,
                    help='also serve the experience files at /experience/ (laptop use). Default folder: ../ion-landing-page/experience')
    a = ap.parse_args()
    if a.static:
        STATIC = os.path.abspath(a.static)
    threading.Thread(target=watcher, daemon=True).start()
    print('\n  ION EXPERIENCE sync server\n')
    if STATIC:
        print('  TV (on the laptop, press F11):   http://localhost:%d/experience/display' % PORT)
        for ip in lan_ips() or ['<laptop-ip>']:
            print('  Tablet (same Wi-Fi):             http://%s:%d/experience/controller' % (ip, PORT))
    else:
        print('  API only, listening on :%d (static files are served by ion-landing-page)' % PORT)
    print('\n  Ctrl+C to stop.\n', flush=True)
    Quiet(('0.0.0.0', PORT), H).serve_forever()
