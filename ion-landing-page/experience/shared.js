/* Shared: state sync (long-poll), i18n, helpers, icon set. */
const FRESH = { persona: '', story: -1, step: 0, lang: 'en', route: '', apps: [], app: '', opts: {}, fulfil: '', offer: '', comm: '', shops: [], orderSeq: 0, orders: 0, seen: { seller: [], customer: [] }, boot: true, tv: 0, ctl: 0 };

/* Where this page lives (/experience/ in the cloud, also /experience/ on a laptop) and which room it syncs in.
   A room pairs one TV with the phones and tablets driving it, so several TVs never fight over one state. */
const BASE = location.pathname.replace(/\/(?:display|controller)(?:\.html)?\/?$|\/?$/, '/');
const LOCAL = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.local$/.test(location.hostname);
const ROOM_OK = v => (/^[A-Za-z0-9_-]{1,24}$/.test(v || '') ? v.toLowerCase() : '');
const store = (kind, k, v) => { try { const st = kind === 'local' ? localStorage : sessionStorage; if (v === undefined) return st.getItem(k) || ''; st.setItem(k, v); } catch (e) { return ''; } };
function newCode() { const A = 'ABCDEFGHJKMNPQRTUVWXYZ23456789'; let c = ''; for (let i = 0; i < 5; i++) c += A[Math.floor(Math.random() * A.length)]; return c.toLowerCase(); }

const Sync = {
  s: Object.assign({ rev: -1 }, JSON.parse(JSON.stringify(FRESH))),
  online: false, room: '',
  onChange: () => {}, onStatus: () => {},
  /* Pick the room. TV: ?room=, else the code this browser used last (so its QR stays the same), else a new one.
     Controller: ?room= (from the QR), else the code typed in earlier. On a laptop or local network both default to one room. */
  init(role) {
    const q = ROOM_OK(new URLSearchParams(location.search).get('room'));
    if (role === 'tv') {
      this.room = q || (LOCAL ? 'main' : ROOM_OK(store('local', 'ion-exp-room')) || newCode());
      if (!q && !LOCAL) store('local', 'ion-exp-room', this.room);
    } else {
      this.room = q || (LOCAL ? 'main' : ROOM_OK(store('session', 'ion-exp-room')));
      if (q) store('session', 'ion-exp-room', q);
    }
    return this.room;
  },
  api(p) { return BASE + 'api/' + p + (p.includes('?') ? '&' : '?') + 'room=' + encodeURIComponent(this.room); },
  async loop() {
    for (;;) {
      try {
        const r = await fetch(this.api('state?rev=' + this.s.rev), { cache: 'no-store' });
        if (!r.ok) throw new Error(r.status);
        const n = await r.json();
        this.setOnline(true);
        if (n.rev !== this.s.rev) { this.s = n; this.onChange(n); }
      } catch (e) { this.setOnline(false); await new Promise(r => setTimeout(r, 1000)); }
    }
  },
  setOnline(v) { if (v !== this.online) { this.online = v; this.onStatus(v); } },
  start(onChange, onStatus) { this.onChange = onChange; this.onStatus = onStatus || (() => {}); this.loop(); },
  /* heartbeat: tells the server this screen is alive, so setup can show who is connected */
  ping(role) {
    const id = Math.random().toString(36).slice(2, 10);
    const go = () => fetch(this.api('ping'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role, id }) }).catch(() => {});
    go(); setInterval(go, 4000);
  },
  async send(patch) {
    // optimistic local apply so the tablet feels instant; the server echo is authoritative
    const s = this.s;
    if (patch._reset) { const keep = { lang: s.lang, seen: s.seen, orderSeq: s.orderSeq, boot: s.boot, tv: s.tv, ctl: s.ctl }; Object.assign(s, JSON.parse(JSON.stringify(FRESH)), keep); if (patch._boot) s.boot = true; }
    for (const k in patch) if (k in FRESH) s[k] = patch[k];
    (patch._bump || []).forEach(k => { s[k] += 1; });
    this.onChange(s);
    try { await fetch(this.api('state'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }); } catch (e) { this.setOnline(false); }
  },
};

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const tr = (o, lang) => (o && typeof o === 'object' && !Array.isArray(o) ? (o[lang] ?? o.en) : o);
const fill = (str, map) => str.replace(/\{(\w+)\}/g, (_, k) => map[k] ?? '');
const money = n => 'Rp ' + (n < 0 ? '-' : '') + String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---- product selection helpers ---- */
function defaultOpts(product) {
  const o = {};
  product.groups.forEach(g => {
    const on = g.choices.filter(c => c.on).map(c => c.id);
    o[g.id] = g.multi ? on : (on[0] || g.choices[0].id);
  });
  return o;
}
function productOf(s) {
  const { sellers, customers } = ION;
  if (s.persona === 'customer') { const c = customers[s.story]; return c && (c.product || sellers[c.seller].product); }
  const se = sellers[s.story]; return se && se.product;
}
function selected(product, opts) {
  const lines = [];
  product.groups.forEach(g => {
    const v = (opts && opts[g.id] !== undefined) ? opts[g.id] : defaultOpts(product)[g.id];
    const ids = g.multi ? v : [v];
    g.choices.filter(c => ids.includes(c.id)).forEach(c => lines.push({ g, c }));
  });
  return lines;
}
function total(product, opts) { return product.base + selected(product, opts).reduce((a, l) => a + l.c.price, 0); }
function summary(product, opts, lang) {
  return selected(product, opts).map(l => tr(l.c.label, lang)).join(' · ');
}

/* ---- icon set: 64px line icons (stroke = currentColor) ---- */
const ICON = {
  store: '<path d="M8 26h48l-4-14H12L8 26Z"/><path d="M12 26v26h40V26"/><path d="M26 52V38h12v14"/><path d="M8 26c0 4 4 6 8 6s8-2 8-6c0 4 4 6 8 6s8-2 8-6c0 4 4 6 8 6s8-2 8-6" />',
  cup: '<path d="M12 22h34v14a14 14 0 0 1-14 14h-6a14 14 0 0 1-14-14V22Z"/><path d="M46 26h4a6 6 0 0 1 0 12h-4"/><path d="M22 8c-3 4 3 5 0 9M32 8c-3 4 3 5 0 9"/><path d="M10 56h40"/>',
  box: '<path d="M8 22 32 10l24 12v24L32 58 8 46V22Z"/><path d="M8 22l24 12 24-12M32 34v24"/><path d="M20 16l24 12"/>',
  shirt: '<path d="M22 8 6 18l6 12 8-4v30h24V26l8 4 6-12L42 8c-2 5-6 7-10 7s-8-2-10-7Z"/>',
  shoe: '<path d="M6 40V20l12 4 8 8h14c8 0 18 2 18 10v4H6v-6Z"/><path d="M6 46h52"/><path d="M26 32l-4 6M33 33l-3 5"/>',
  basket: '<path d="M6 26h52l-6 28H12L6 26Z"/><path d="M20 26l8-16M44 26 36 10"/><path d="M22 34v14M32 34v14M42 34v14"/>',
  building: '<path d="M10 56V14h28v42"/><path d="M38 28h16v28"/><path d="M4 56h56"/><path d="M18 22h4M26 22h4M18 32h4M26 32h4M18 42h4M26 42h4M44 38h4M44 46h4"/>',
  qr: '<path d="M8 8h18v18H8zM38 8h18v18H38zM8 38h18v18H8z"/><path d="M14 14h6v6h-6zM44 14h6v6h-6zM14 44h6v6h-6z"/><path d="M38 38h6v6h-6zM50 38h6v6h-6zM44 44h6v6h-6zM38 50h6v6h-6zM50 52h6"/>',
  truck: '<path d="M4 16h34v28H4zM38 24h12l10 10v10H38z"/><circle cx="16" cy="48" r="5"/><circle cx="48" cy="48" r="5"/>',
  phone: '<rect x="18" y="4" width="28" height="56" rx="6"/><path d="M28 52h8"/>',
  check: '<path d="M12 33l14 14 26-30"/>',
  pin: '<path d="M32 58S12 38 12 24a20 20 0 0 1 40 0c0 14-20 34-20 34Z"/><circle cx="32" cy="24" r="7"/>',
  globe: '<circle cx="32" cy="32" r="24"/><path d="M8 32h48M32 8c-10 10-10 38 0 48M32 8c10 10 10 38 0 48"/>',
  bag: '<path d="M10 20h44l-3 36H13l-3-36Z"/><path d="M22 28v-8a10 10 0 0 1 20 0v8"/>',
  person: '<circle cx="32" cy="20" r="11"/><path d="M10 56c2-14 12-20 22-20s20 6 22 20"/>',
  bell: '<path d="M14 46h36l-4-6V28a14 14 0 0 0-28 0v12l-4 6Z"/><path d="M27 52a5 5 0 0 0 10 0"/>',
  link: '<path d="M26 38a10 10 0 0 0 14 0l10-10a10 10 0 0 0-14-14l-4 4"/><path d="M38 26a10 10 0 0 0-14 0L14 36a10 10 0 0 0 14 14l4-4"/>',
};
const icon = (k, size = 40, extra = '') => `<svg class="ic" viewBox="0 0 64 64" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${ICON[k] || ''}</svg>`;

/* An illustrative (NOT scannable) QR look-alike. Deterministic pattern. */
function fakeQR(size = 25, cell = 8, fg = '#0F1B33') {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const f = (x, y) => (x < 8 && y < 8) || (x >= size - 8 && y < 8) || (x < 8 && y >= size - 8);
  let r = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!f(x, y) && rnd() > 0.52) r += `<rect x="${x * cell}" y="${y * cell}" width="${cell}" height="${cell}"/>`;
  const finder = (x, y) => `<rect x="${x * cell}" y="${y * cell}" width="${7 * cell}" height="${7 * cell}" fill="${fg}"/><rect x="${(x + 1) * cell}" y="${(y + 1) * cell}" width="${5 * cell}" height="${5 * cell}" fill="#fff"/><rect x="${(x + 2) * cell}" y="${(y + 2) * cell}" width="${3 * cell}" height="${3 * cell}" fill="${fg}"/>`;
  const w = size * cell;
  return `<svg viewBox="0 0 ${w} ${w}" xmlns="http://www.w3.org/2000/svg"><rect width="${w}" height="${w}" fill="#fff"/><g fill="${fg}">${r}</g>${finder(0, 0)}${finder(size - 7, 0)}${finder(0, size - 7)}</svg>`;
}

/* wide crop for thumbnails (2.2:1) that keeps signs and counters in frame */
const wide = svg => svg.replace('viewBox="0 0 800 600"', 'viewBox="0 70 800 364"');

/* ---------- optional artwork (assets/img). Anything missing falls back to the drawn SVG / icon. ---------- */
const IMGPOS = { 'seller-tech': '62% 50%', 'seller-retail': '42% 50%', 'cust-tara': '50% 28%' };
const PRODFILE = { basket: 'grocery', cup: 'coffee', box: 'snacks', shirt: 'shirt', shoe: 'shoes' };
function picOver(name) {
  return `<img src="assets/img/${name}.jpg" alt="" style="object-position:${IMGPOS[name] || '50% 50%'}" onload="this.previousElementSibling&&(this.previousElementSibling.style.display='none')" onerror="this.remove()">`;
}
function prodImg(p) {
  const n = p.img || PRODFILE[p.icon]; if (!n) return '';
  return `<img class="pimg" src="assets/img/prod-${n}.jpg" alt="" onerror="this.remove()">`;
}
