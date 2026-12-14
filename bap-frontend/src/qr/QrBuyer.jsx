import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import {
  MapPin, Minus, Plus, Store, Truck, HandCoins, CheckCircle2, AlertCircle, RefreshCw, ChevronRight, ShieldCheck, Receipt, PackageCheck, QrCode, Star, ArrowLeft, XCircle, LifeBuoy, LocateFixed, LocateOff, ExternalLink,
} from 'lucide-react';
import { LanguageToggle, useI18n } from '../i18n.jsx';
import { basePath, captureTokenFromUrl, getToken } from '../auth.js';
import { qrApi, QrError } from './api.js';
import { formatDistance, rupiah } from './domain.js';
import { areaAt, currentPosition, LocationError } from './geo.js';
import { Alert, Button, Card, Field, Spinner } from './ui.jsx';
import { cx, inputClass } from './styles.js';

// The page a buyer lands on after scanning a packet QR: qr-service redirects
// {bap-frontend}/?packet_id=…&scan_id=… here. No login needed. Flow:
//   the phone's location → resolve (nearest merchant within the packet's
//   radius of the buyer) → [pick merchant] → choose items and how many
//   (min basket) → quote (Beckn select)
//   → details + checkout (Beckn init) → place order (Beckn confirm).
// A packet has no location of its own: the same QR works anywhere, and
// delivery goes to where the buyer scanned (the BAP fixes it at resolve).
// Payment: when the BAP takes payment online (PAYMENT_MODE=doku), placing
// the order opens DOKU's payment page; DOKU sends the buyer back to
// ?packet_id=…&qr_payment=<transaction id>, and the order is confirmed once
// DOKU reports the payment. Otherwise the order is confirmed at once.
// Progress is kept in sessionStorage so a reload resumes the same checkout.

const SESSION_KEY = id => `qr.checkout.${id}`;
const BUYER_KEY = 'qr.buyer';
// PENDING_PAY_KEY keeps { packetId, session } while the buyer is on DOKU's
// page, in case the browser comes back in a new tab (sessionStorage gone).
const PENDING_PAY_KEY = 'qr.pendingPayment';

function readJSON(storage, key) {
  try { return JSON.parse(storage.getItem(key) || 'null'); } catch { return null; }
}
function writeJSON(storage, key, value) {
  try { value == null ? storage.removeItem(key) : storage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
}

// sessionOnLoad is this tab's checkout for the packet. Coming back from DOKU
// (?qr_payment=<transaction id>), the checkout saved before leaving is put
// back if this tab lost it, and the payment params leave the URL.
function sessionOnLoad(packetId) {
  let s = readJSON(sessionStorage, SESSION_KEY(packetId));
  const params = new URLSearchParams(window.location.search);
  const paying = params.get('qr_payment');
  if (!paying) return s;
  const saved = readJSON(localStorage, PENDING_PAY_KEY);
  if (s?.transactionId !== paying && saved?.packetId === packetId && saved.session?.transactionId === paying) {
    s = saved.session;
    writeJSON(sessionStorage, SESSION_KEY(packetId), s);
  }
  writeJSON(localStorage, PENDING_PAY_KEY, null);
  params.delete('qr_payment');
  params.delete('qr_payment_back');
  const qs = params.toString();
  window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
  return s;
}

// The map (Leaflet) loads only when the buyer has to place the pin.
const LocationPicker = lazy(() => import('./LocationPicker.jsx'));

// AREA_LOOKUP_MS bounds the area-name lookup before resolve; resolve goes on
// without a name when it is slow.
const AREA_LOOKUP_MS = 3000;

// A browser fix less precise than this (laptops and indoor phones often give
// a Wi-Fi / cell estimate hundreds of meters off) is shown as a pin for the
// buyer to adjust instead of being used as the delivery point straight away.
const PRECISE_ENOUGH_M = 150;

// SPOT_KEY keeps the buyer's confirmed spot for this tab, so a reload or
// "Start over" doesn't ask again (and a hand-placed pin isn't lost).
const SPOT_KEY = 'qr.spot';
const validSpot = s => s && Number.isFinite(s.lat) && Number.isFinite(s.lon) && Math.abs(s.lat) <= 90 && Math.abs(s.lon) <= 180;

// Stages where the buyer may move the delivery spot (it restarts the search).
const SPOT_CHANGEABLE = ['pick', 'choose', 'none', 'review'];

// simulatedSpot: the console's scan simulator places the buyer with
// ?at=lat,lon. It is honoured only inside the console's own frame (same
// origin), so a shared link can't choose where an order is delivered.
function simulatedSpot() {
  const at = new URLSearchParams(window.location.search).get('at');
  if (!at) return null;
  try {
    if (window.top === window.self || !window.parent.location.pathname.includes('qr-admin')) return null;
  } catch {
    return null; // framed by another site
  }
  const [lat, lon] = at.split(',').map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

// newScanKey is a random idempotency key for a direct-link scan.
// crypto.randomUUID exists only on HTTPS / localhost pages, so plain-http
// pages (e.g. a phone on the LAN) fall back to getRandomValues.
function newScanKey() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}

function packetIdFromUrl() {
  const q = new URLSearchParams(window.location.search);
  if (q.get('packet_id')) return q.get('packet_id');
  const m = window.location.pathname.slice(basePath.length).match(/^qr\/([a-z0-9]+)/i);
  return m ? m[1] : '';
}

export default function QrBuyer() {
  const { t } = useI18n();
  const [packetId] = useState(packetIdFromUrl);
  const [scanId] = useState(() => new URLSearchParams(window.location.search).get("scan_id") || "");
  // Scan simulator demo (SINGLE): the BAP plays the packet's merchant itself.
  // Only honoured when the BAP enables demos.
  const [demo] = useState(() => (new URLSearchParams(window.location.search).get("demo") || "").toUpperCase());

  const [packet, setPacket] = useState(null);
  const [stage, setStage] = useState(packetId ? 'locating' : 'error'); // locating | location | resolving | pick | choose | quoting | review | place | order | none | error
  const [spot, setSpot] = useState(null); // where the buyer is: {lat, lon, area}
  // Why the buyer is placing the pin: { reason, start (a spot to begin from), back (stage to cancel to) }.
  const [pickFrom, setPickFrom] = useState(null);
  // In the console's scan simulator the console places the phone.
  const [simulated] = useState(() => simulatedSpot() !== null);
  const [candidate, setCandidate] = useState(null); // the merchant the buyer is choosing from
  const [chosen, setChosen] = useState({}); // packet_item_id → quantity
  const [resolved, setResolved] = useState(null);
  const [quote, setQuote] = useState(null);
  const [amount, setAmount] = useState(null); // order total to place (resumed order)
  const [session, setSessionState] = useState(() => sessionOnLoad(packetId));
  // Orders are paid on DOKU's page (never a demo order's).
  const [onlinePayment, setOnlinePayment] = useState(false);
  const pays = onlinePayment && !demo;
  const [paymentUrl, setPaymentUrl] = useState(null); // DOKU page to open in a new tab (framed only)
  const [error, setError] = useState(() => (packetId ? null : new QrError(404, 'PACKET_NOT_FOUND', 'This link has no packet id')));
  const [notice, setNotice] = useState(null);

  const setSession = useCallback(next => {
    setSessionState(next);
    writeJSON(sessionStorage, SESSION_KEY(packetId), next);
  }, [packetId]);

  // resolveAt discovers the merchants around a spot ({lat, lon, area}); the
  // spot is also where the order is delivered.
  const resolveAt = useCallback(async here => {
    setSpot(here);
    if (!simulatedSpot()) writeJSON(sessionStorage, SPOT_KEY, here);
    setPickFrom(null);
    setError(null);
    setNotice(null);
    setQuote(null);
    setStage('resolving');
    try {
      let scanKey = '';
      if (!scanId) {
        scanKey = sessionStorage.getItem(`qr.scanKey.${packetId}`) || newScanKey();
        try { sessionStorage.setItem(`qr.scanKey.${packetId}`, scanKey); } catch { /* storage blocked */ }
      }
      const r = await qrApi.resolve({
        packet_id: packetId,
        ...(scanId ? { scan_id: scanId } : { client_scan_key: scanKey }),
        ...(demo ? { demo_scenario: demo } : {}),
        lat: here.lat, lon: here.lon, area_label: here.area.slice(0, 200),
      });
      setPacket(r.packet);
      setResolved(r);
      if (r.mode === 'NO_MERCHANT') { setStage('none'); return; }
      setSession({ guestToken: r.guest_token, transactionId: null });
      setChosen({});
      if (r.mode === 'FAST_CHECKOUT') {
        setCandidate(r.candidates[0]);
        setStage('choose');
      } else {
        setStage('pick');
      }
    } catch (e) {
      setError(e);
      setStage('error');
    }
  }, [packetId, scanId, demo, setSession]);

  // askForPin has the buyer place (or adjust) the pin on a map.
  const askForPin = useCallback(from => { setPickFrom(from); setStage('location'); }, []);

  // Fresh resolve. Where the buyer is comes from, in order: the simulator,
  // the spot already confirmed in this tab, or the browser's location. With
  // no browser location (blocked, unavailable, an http:// page) or only a
  // rough one, the buyer places the pin. That spot is searched around and
  // delivered to.
  const runResolve = useCallback(async () => {
    const sim = simulatedSpot();
    if (sim) return resolveAt({ ...sim, area: await areaAt(sim.lat, sim.lon, AREA_LOOKUP_MS) });
    const saved = readJSON(sessionStorage, SPOT_KEY);
    if (validSpot(saved)) return resolveAt({ ...saved, area: saved.area || '' });
    let pos;
    try {
      pos = await currentPosition();
    } catch (e) {
      askForPin({ reason: e instanceof LocationError ? e.reason : 'UNAVAILABLE' });
      return;
    }
    const here = { lat: pos.lat, lon: pos.lon, area: await areaAt(pos.lat, pos.lon, AREA_LOOKUP_MS) };
    if (pos.accuracy > PRECISE_ENOUGH_M) { askForPin({ reason: 'IMPRECISE', start: here }); return; }
    return resolveAt(here);
  }, [resolveAt, askForPin]);

  const resolve = useCallback(() => {
    setStage('locating');
    setError(null);
    setNotice(null);
    setQuote(null);
    return runResolve();
  }, [runResolve]);

  // The buyer moves the delivery spot: back to the map, starting from it.
  const changeSpot = () => askForPin({ reason: 'CHANGE', start: spot, back: stage });

  // On load: show the packet, then resume a checkout from this tab or resolve.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('token')) captureTokenFromUrl();
    if (!packetId) return;
    qrApi.packet(packetId).then(setPacket).catch(() => {});
    qrApi.settings().then(st => setOnlinePayment(Boolean(st?.online_payment))).catch(() => {});
    const s = readJSON(sessionStorage, SESSION_KEY(packetId));
    if (s?.transactionId && s?.guestToken) {
      qrApi.order(s.transactionId, s.guestToken).then(o => {
        if (o.state === 'AWAITING_CONFIRM') { setAmount(o.total); setStage('place'); }
        else if (['AWAITING_PAYMENT', 'CONFIRM_SENT', 'CONFIRMED', 'FAILED'].includes(o.state)) setStage('order');
        else resolve();
      }).catch(() => resolve());
    } else {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sets state only after its await
      runResolve();
    }
  }, [packetId, resolve, runResolve]);

  // Picking a merchant starts a fresh choice (its items and prices differ).
  const pick = c => {
    if (c.candidate_id !== candidate?.candidate_id) setChosen({});
    setCandidate(c);
    setNotice(null);
    setStage('choose');
  };

  // Quote what the buyer chose (Beckn select).
  const getQuote = async () => {
    setStage('quoting');
    setError(null);
    setNotice(null);
    try {
      const items = Object.entries(chosen).filter(([, n]) => n > 0).map(([id, n]) => ({ packet_item_id: id, quantity: n }));
      const q = await qrApi.quote(candidate.candidate_id, items, session.guestToken);
      setQuote(q);
      setSession({ ...session, transactionId: q.transaction_id });
      setStage('review');
    } catch (e) {
      setNotice(e.message);
      setStage('choose');
    }
  };

  // Place the order at the agreed total; errors go back to the caller. With
  // online payment the answer has DOKU's payment_url: the browser goes there
  // (the returned promise never settles, so buttons stay busy meanwhile).
  // Inside a frame (the console's scan simulator) the payment page opens in a
  // new tab instead (payment pages refuse to be framed): the buyer clicks
  // "Open payment page" (a click, so no popup blocker), and this frame waits
  // on the order like a phone that came back.
  const placeOrder = async total => {
    const o = await qrApi.placeOrder(session.transactionId, total, session.guestToken);
    if (o?.payment_url) {
      writeJSON(localStorage, PENDING_PAY_KEY, { packetId, session });
      if (window.top !== window.self) {
        setPaymentUrl(o.payment_url);
        setStage('order');
        return;
      }
      window.location.assign(o.payment_url);
      return new Promise(() => {});
    }
    setStage('order');
  };

  const restart = () => { setSession(null); resolve(); };
  // The merchant a packet orders from (older packets have none: any nearby shop).
  const merchantName = packet?.merchant ? (packet.merchant.name || packet.merchant.provider_id) : '';

  return (
    <div className="qr-scope min-h-screen pb-16">
      <header className="sticky top-0 z-20 glass border-b border-white/[0.06]">
        <div className="mx-auto flex max-w-xl items-center gap-2 px-4 h-14 sm:gap-3">
          <a href={basePath} className="text-lg font-bold text-white">ION</a>
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-brand/10 px-2.5 py-1 text-xs font-semibold text-brand">
            <QrCode className="w-3.5 h-3.5" /> {t('QR order')}
          </span>
          {demo && (
            <span className="shrink-0 rounded-full bg-violet-500/20 px-2 py-0.5 text-[10px] font-bold tracking-wide text-violet-200" title={t('Demo: no real order is placed')}>
              DEMO
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
            {!['locating', 'location', 'resolving', 'order'].includes(stage) && (
              <button type="button" onClick={restart} title={t('Start over')} aria-label={t('Start over')}
                className="flex items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 text-xs text-slate-400 hover:bg-white/[0.06] hover:text-white">
                {/* Icon only on narrow phones, where the label would wrap. */}
                <RefreshCw className="w-3.5 h-3.5" /> <span className="hidden min-[400px]:inline">{t('Start over')}</span>
              </button>
            )}
            <LanguageToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-xl space-y-4 px-4 pt-4">
        <PacketHeader packet={packet} merchantName={merchantName} spot={stage === 'location' ? null : spot}
          onChangeSpot={!simulated && SPOT_CHANGEABLE.includes(stage) ? changeSpot : null} />

        {stage === 'locating' && <Progress title={t('Finding your location…')} lines={[t('Asking your phone where you are'), t('Looking up your area')]} />}
        {stage === 'location' && pickFrom && (
          <PickLocation key={`${pickFrom.reason}|${pickFrom.start?.lat}|${pickFrom.start?.lon}`} from={pickFrom} merchantName={merchantName}
            delivers={packet?.allow_node_as_delivery !== false} onPick={resolveAt}
            onCancel={pickFrom.back ? () => { setPickFrom(null); setStage(pickFrom.back); } : null} />
        )}
        {stage === 'resolving' && (merchantName
          ? <Progress title={t('Checking with {m}…', { m: merchantName })} lines={[t('Checking {m} delivers to your location', { m: merchantName }), t('Getting the latest prices')]} />
          : <Progress title={t('Finding the nearest merchant…')} lines={[t('Searching shops near you on the ION network'), t('Checking which items each shop has')]} />)}
        {stage === 'quoting' && <Progress title={merchantName ? t('Asking {m} for a price…', { m: merchantName }) : t('Asking the merchant for a price…')} lines={[t('Sending your basket to the merchant'), t('Waiting for their quote')]} />}
        {stage === 'error' && <ErrorScreen error={error} onRetry={resolve} />}
        {stage === 'none' && <NoMerchant resolved={resolved} merchantName={merchantName} onRetry={resolve} onChangeSpot={simulated ? null : changeSpot} />}
        {stage === 'pick' && <PickMerchant resolved={resolved} notice={notice} onPick={pick} />}
        {stage === 'choose' && candidate && (
          <ChooseItems
            candidate={candidate}
            minBasket={packet?.min_basket_value || 0}
            chosen={chosen}
            setChosen={setChosen}
            notice={notice}
            onBack={resolved?.candidates?.length > 1 ? () => setStage('pick') : null}
            onNext={getQuote}
          />
        )}
        {stage === 'review' && quote && (
          <Review
            quote={quote}
            guestToken={session?.guestToken}
            onBack={() => setStage('choose')}
            pays={pays}
            demo={Boolean(demo)}
            onPlace={placeOrder}
            onExpired={restart}
          />
        )}
        {stage === 'place' && session && <PlaceOrder amount={amount} pays={pays} onPlace={placeOrder} onExpired={restart} />}
        {stage === 'order' && session && <OrderTracking transactionId={session.transactionId} guestToken={session.guestToken} paymentUrl={paymentUrl} onPay={placeOrder} onNew={restart} />}
      </main>
    </div>
  );
}

/* ─────────────────────────── packet header ───────────────────────────────── */

// PacketHeader: the packet, and where the buyer is (with "Change" while the
// spot can still be moved).
function PacketHeader({ packet, merchantName, spot, onChangeSpot }) {
  const { t } = useI18n();
  if (!packet) return <div className="glass h-24 animate-pulse rounded-2xl" />;
  return (
    <section className="glass rounded-2xl p-4">
      <p className="text-[11px] font-bold tracking-[0.2em] text-brand uppercase">{t('Scan · Order · Delivered')}</p>
      <h1 className="mt-1 text-2xl text-white">{packet.title}</h1>
      {merchantName && (
        <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-300">
          <Store className="w-4 h-4 shrink-0 text-brand" /> {t('From {m}', { m: merchantName })}
        </p>
      )}
      {spot && (
        <div className="mt-1 flex items-start gap-1.5 text-sm text-slate-400">
          <MapPin className="mt-0.5 w-4 h-4 shrink-0" />
          <span className="min-w-0 flex-1">{spot.area || t('Your location')}</span>
          {onChangeSpot && (
            <button type="button" onClick={onChangeSpot} className="shrink-0 text-xs font-semibold text-brand hover:underline">{t('Change')}</button>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {packet.items?.map(it => (
          <span key={it.id} className="rounded-lg border border-white/10 bg-white/[0.06] px-2 py-1 text-xs text-slate-200">{it.display_name}</span>
        ))}
      </div>
      {packet.status && packet.status !== 'ACTIVE' && (
        <p className="mt-3 text-xs font-semibold text-amber-300">{t('This packet is not taking orders right now.')}</p>
      )}
    </section>
  );
}

function Progress({ title, lines }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setI(n => Math.min(n + 1, lines.length - 1)), 2500);
    return () => clearInterval(id);
  }, [lines.length]);
  return (
    <Card>
      <div className="flex flex-col items-center gap-4 py-6 text-center">
        <Spinner className="w-8 h-8 text-brand" />
        <p className="text-base font-semibold text-white">{title}</p>
        {/* Steps read as a checklist: left-aligned, the icon on the first line. */}
        <ul className="w-full max-w-xs space-y-2 text-left text-sm">
          {lines.map((l, n) => (
            <li key={l} className={cx('flex items-start gap-2.5', n < i ? 'text-emerald-300' : n === i ? 'text-slate-200' : 'text-slate-600')}>
              {n < i ? <CheckCircle2 className="mt-0.5 w-4 h-4 shrink-0" /> : <span className="mt-0.5 inline-block w-4 h-4 shrink-0 rounded-full border border-current" />}
              <span className="min-w-0 leading-snug">{l}</span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

// PickLocation: the buyer places (or adjusts) the pin: search, tap the map,
// drag, or the locate button on the map (the browser asks for permission).
// Shown when the browser shares no location, when it shares only a rough one
// (the pin starts there), and when the buyer taps "Change". The pin is both
// where shops are searched and where the order goes; checkout only adds
// house / room details, so the delivery address can't drift from the
// searched area.
function PickLocation({ from, merchantName, delivers, onPick, onCancel }) {
  const { t } = useI18n();
  const { reason, start } = from;
  const [pin, setPin] = useState(() => (start
    ? { lat: String(start.lat), lon: String(start.lon), label: start.area || '' }
    : { lat: '', lon: '', label: '' }));
  const [busy, setBusy] = useState(null); // gps | confirm
  const [note, setNote] = useState(null);
  // Why location couldn't be used, shown as a popup. The automatic attempt
  // on arrival opens it too when the buyer blocked the prompt or location is
  // off; an http:// page (no location at all) stays quiet until they tap.
  const [help, setHelp] = useState(() => (['DENIED', 'UNAVAILABLE', 'TIMEOUT'].includes(reason) ? reason : null));
  const placed = pin.lat !== '' && pin.lon !== '';

  // A precise fix is used straight away; a rough one moves the pin there to adjust.
  const useGps = async () => {
    setBusy('gps');
    setNote(null);
    setHelp(null);
    try {
      const pos = await currentPosition();
      const here = { lat: pos.lat, lon: pos.lon, area: await areaAt(pos.lat, pos.lon, AREA_LOOKUP_MS) };
      if (pos.accuracy <= PRECISE_ENOUGH_M) { onPick(here); return; }
      setPin({ lat: String(here.lat), lon: String(here.lon), label: here.area });
      setNote(t('Your phone only knows roughly where you are. Drag the pin to your exact spot.'));
    } catch (e) {
      setHelp(e instanceof LocationError ? e.reason : 'UNAVAILABLE');
    }
    setBusy(null);
  };

  const confirm = async () => {
    setBusy('confirm');
    const lat = Number(pin.lat), lon = Number(pin.lon);
    onPick({ lat, lon, area: pin.label || await areaAt(lat, lon, AREA_LOOKUP_MS) });
  };

  const intro = {
    IMPRECISE: t('Your phone only knows roughly where you are. Drag the pin to your exact spot, then confirm.'),
    CHANGE: merchantName ? t('Move the pin to where you are. We check {m} delivers there.', { m: merchantName }) : t('Move the pin to where you are. Shops near it are searched again.'),
  }[reason] || t('Search your address, tap the map, or use your location.');

  return (
    <Card>
      <div className="space-y-3">
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand"><LocateFixed className="w-5 h-5" /></div>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold text-white">{delivers ? t('Where should we deliver?') : t('Where are you?')}</p>
            <p className="text-sm text-slate-400">{intro}</p>
          </div>
          {onCancel && <button type="button" onClick={onCancel} className="shrink-0 text-xs text-slate-400 hover:text-white">{t('Cancel')}</button>}
        </div>
        {note && <p className="text-sm text-amber-300">{note}</p>}
        <Suspense fallback={<div className="grid h-56 place-items-center rounded-xl border border-white/10 bg-white/[0.03]"><Spinner className="w-5 h-5 text-slate-400" /></div>}>
          <LocationPicker lat={pin.lat} lon={pin.lon} onChange={patch => setPin(p => ({ ...p, ...patch }))}
            onLocate={useGps} locateBusy={busy !== null} />
        </Suspense>
        {placed && (
          <p className="flex items-start gap-1.5 text-sm text-slate-200">
            <MapPin className="mt-0.5 w-4 h-4 shrink-0 text-brand" /> {pin.label || t('Pin placed')}
          </p>
        )}
        <Button size="lg" className="w-full" disabled={!placed || busy === 'gps'} busy={busy === 'confirm'} onClick={confirm}>
          {t('Confirm location')} <ChevronRight className="w-4 h-4" />
        </Button>
      </div>
      {help && <LocationHelp reason={help} onRetry={useGps} onClose={() => setHelp(null)} />}
    </Card>
  );
}

// LocationHelp: a popup saying why the phone's location couldn't be used and
// what to do (allow it in the browser, turn on GPS), with "Try again" where
// that can work. Closing it leaves the buyer on the map to place the pin.
function LocationHelp({ reason, onRetry, onClose }) {
  const { t } = useI18n();
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const content = {
    DENIED: {
      title: t('Location permission is off'),
      body: t('You blocked location for this site. To turn it on, tap the icon left of the web address, open Permissions → Location and choose Allow. Then tap Try again.'),
      retry: true,
    },
    UNAVAILABLE: {
      title: t("Couldn't find your location"),
      body: t('Make sure Location (GPS) is turned on in your phone settings, then try again.'),
      retry: true,
    },
    TIMEOUT: {
      title: t('Finding your location took too long'),
      body: t('Move near a window or outdoors, check that Location (GPS) is on, then try again.'),
      retry: true,
    },
  }[reason] || {
    title: t('Location not available here'),
    body: t("This page can't use your phone's location. Search your address or tap the map to drop the pin."),
    retry: false,
  };

  return (
    <div className="fixed inset-0 z-[3000] flex items-end justify-center bg-black/60 p-3 backdrop-blur-sm sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="loc-help-title" onClick={e => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-white/10 bg-slate-900 p-5 shadow-2xl">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-amber-400/15 text-amber-300">
          <LocateOff className="w-6 h-6" />
        </div>
        <h2 id="loc-help-title" className="mt-3 text-center text-lg font-semibold text-white">{content.title}</h2>
        <p className="mt-1.5 text-center text-sm text-slate-300">{content.body}</p>
        <div className="mt-5 space-y-2">
          {content.retry && (
            <Button size="lg" className="w-full" onClick={onRetry}>
              <LocateFixed className="w-4 h-4" /> {t('Try again')}
            </Button>
          )}
          <Button size="lg" variant={content.retry ? 'secondary' : 'primary'} className="w-full" onClick={onClose}>
            <MapPin className="w-4 h-4" /> {t('Place the pin myself')}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ErrorScreen({ error, onRetry }) {
  const { t } = useI18n();
  const inactive = error?.code === 'PACKET_NOT_ACTIVE';
  const notFound = error?.code === 'PACKET_NOT_FOUND';
  return (
    <Card>
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <AlertCircle className="w-10 h-10 text-rose-400" />
        <p className="text-lg font-semibold text-white">
          {inactive ? t('This QR code is paused') : notFound ? t('Unknown QR code') : t('Something went wrong')}
        </p>
        <p className="max-w-sm text-sm text-slate-400">{error?.message}</p>
        <div className="flex gap-2">
          {!notFound && !inactive && <Button onClick={onRetry}><RefreshCw className="w-4 h-4" /> {t('Try again')}</Button>}
          <a href={basePath}><Button variant="secondary">{t('Browse the shop')}</Button></a>
        </div>
      </div>
    </Card>
  );
}

// NoMerchant: nobody can take the order here. For a merchant packet: the
// merchant doesn't deliver this far (the buyer can move the pin), or doesn't
// have the items now. For an older packet: no shop nearby sells them.
function NoMerchant({ resolved, merchantName, onRetry, onChangeSpot }) {
  const { t } = useI18n();
  const reason = resolved?.reason;
  const outOfRange = reason === 'OUT_OF_RANGE';
  let title, body;
  if (outOfRange) {
    title = t("{m} doesn't deliver to your location", { m: merchantName });
    body = resolved.merchant_distance_meters != null
      ? t('{m} is {d} away and delivers within {r}.', { m: merchantName, d: formatDistance(resolved.merchant_distance_meters), r: formatDistance(resolved.packet?.radius_meters) })
      : null;
  } else if (reason === 'MERCHANT_UNAVAILABLE') {
    title = t("{m} doesn't have these items right now", { m: merchantName });
    body = t('Please check again a little later.');
  } else {
    title = t('No shop nearby sells these items right now');
    body = resolved?.message;
  }
  return (
    <Card>
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <Store className="w-10 h-10 text-amber-300" />
        <p className="text-lg font-semibold text-white">{title}</p>
        {body && <p className="max-w-sm text-sm text-slate-400">{body}</p>}
        {!merchantName && resolved?.missing_items?.length > 0 && (
          <p className="text-sm text-slate-300">{t('Not available nearby:')} <b>{resolved.missing_items.join(', ')}</b></p>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          {outOfRange && onChangeSpot
            ? <Button onClick={onChangeSpot}><MapPin className="w-4 h-4" /> {t('Change location')}</Button>
            : <Button onClick={onRetry}><RefreshCw className="w-4 h-4" /> {t('Check again')}</Button>}
          <a href={basePath}><Button variant="secondary">{t('Browse the shop')}</Button></a>
        </div>
      </div>
    </Card>
  );
}

/* ─────────────────────────── merchant picker ─────────────────────────────── */

function PickMerchant({ resolved, notice, onPick }) {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-lg text-white">{t('Choose a merchant')}</h2>
        <p className="text-sm text-slate-400">{t('{n} shops nearby. Shops with the most items first, then nearest.', { n: resolved.candidates.length })}</p>
        {resolved.missing_items?.length > 0 && (
          <p className="mt-1 text-xs text-amber-300">{t('No shop nearby sells:')} {resolved.missing_items.join(', ')}</p>
        )}
      </div>
      {notice && <Alert tone="warning">{notice}</Alert>}
      {resolved.candidates.map(c => (
        <button key={c.candidate_id} type="button" onClick={() => onPick(c)}
          className="glass w-full rounded-2xl p-4 text-left transition-colors hover:border-brand/40">
          {/* Name and price share the top row; everything else runs full width
              below, so a narrow phone doesn't squeeze the name. */}
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand"><Store className="w-5 h-5" /></div>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 font-semibold leading-snug text-white">{c.provider_name}</p>
              <p className="truncate text-xs text-slate-400">
                {c.distance_meters != null ? t('{d} away', { d: formatDistance(c.distance_meters) }) : t('Distance unknown')}
                {c.address && ` · ${c.address}`}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <p className="whitespace-nowrap font-semibold text-white">{rupiah(c.estimated_subtotal)}</p>
              <ChevronRight className="w-4 h-4 text-slate-500" />
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {c.recommended && (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300"><Star className="w-3 h-3" /> {t('Best match')}</span>
            )}
            {c.items_covered >= c.items_total ? (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                <CheckCircle2 className="w-3 h-3" /> {c.items_total === 1 ? t('Has the item') : t('All {n} items', { n: c.items_total })}
              </span>
            ) : (
              <span className="whitespace-nowrap rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">{t('{c} of {n} items', { c: c.items_covered, n: c.items_total })}</span>
            )}
            <span className="whitespace-nowrap text-[11px] text-slate-500">{t('one of each')}{c.delivery_fee != null && ` · + ${rupiah(c.delivery_fee)} ${t('delivery')}`}</span>
          </div>
          {c.missing_items?.length > 0 && <p className="mt-1 text-[11px] text-slate-500">{t('Not here:')} {c.missing_items.join(', ')}</p>}
        </button>
      ))}
    </div>
  );
}

/* ─────────────────────────── choose items ────────────────────────────────── */

// MerchantPlace: how far the merchant is and where, when its catalog says;
// nothing otherwise (the merchant is fixed, an unknown distance says nothing).
function MerchantPlace({ m }) {
  const { t } = useI18n();
  const parts = [m.distance_meters != null && t('{d} away', { d: formatDistance(m.distance_meters) }), m.address].filter(Boolean);
  return parts.length ? <p className="text-xs text-slate-400">{parts.join(' · ')}</p> : null;
}

// ChooseItems: the buyer picks which of the merchant's items to order and how
// many. The subtotal must reach the packet's minimum basket before quoting.
function ChooseItems({ candidate, minBasket, chosen, setChosen, notice, onBack, onNext }) {
  const { t } = useI18n();
  const qtyOf = l => chosen[l.packet_item_id] || 0;
  const setQty = (l, n) => setChosen(c => ({ ...c, [l.packet_item_id]: Math.max(0, Math.min(999, n)) }));
  const subtotal = candidate.lines.reduce((sum, l) => sum + l.unit_price * qtyOf(l), 0);
  const count = candidate.lines.reduce((sum, l) => sum + qtyOf(l), 0);
  const short = Math.max(0, minBasket - subtotal);
  return (
    <div className="space-y-3">
      <Card>
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand"><Store className="w-5 h-5" /></div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-slate-400">{t('Choose from')}</p>
            <p className="font-semibold text-white">{candidate.provider_name}</p>
            <MerchantPlace m={candidate} />
          </div>
          {onBack && <button type="button" onClick={onBack} className="shrink-0 whitespace-nowrap text-xs text-brand hover:underline flex items-center gap-1"><ArrowLeft className="w-3 h-3" />{t('Change')}</button>}
        </div>
        <ul className="mt-4 divide-y divide-white/[0.06]">
          {candidate.lines.map(l => {
            const n = qtyOf(l);
            return (
              <li key={l.packet_item_id} className="flex items-center gap-3 py-2.5">
                {l.image ? <img src={l.image} alt="" className="h-12 w-12 rounded-lg object-cover" /> : <div className="h-12 w-12 rounded-lg bg-white/[0.06]" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug text-slate-100">{l.name}</p>
                  <p className="text-xs text-slate-400">{rupiah(l.unit_price)}</p>
                </div>
                {n === 0 ? (
                  <Button size="sm" variant="secondary" onClick={() => setQty(l, 1)}><Plus className="w-3.5 h-3.5" /> {t('Add')}</Button>
                ) : (
                  <div className="flex items-center rounded-xl border border-brand/40 bg-brand/10" aria-label={t('Quantity')}>
                    <button type="button" className="px-2.5 py-1.5 text-brand" onClick={() => setQty(l, n - 1)} aria-label={t('Less')}><Minus className="w-3.5 h-3.5" /></button>
                    <span className="w-7 text-center text-sm font-semibold text-white">{n}</span>
                    <button type="button" className="px-2.5 py-1.5 text-brand disabled:opacity-40" disabled={n >= 999} onClick={() => setQty(l, n + 1)} aria-label={t('More')}><Plus className="w-3.5 h-3.5" /></button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {candidate.missing_items?.length > 0 && (
          <p className="mt-2 border-t border-white/[0.06] pt-2.5 text-xs text-slate-500">{t('Not sold here:')} {candidate.missing_items.join(', ')}</p>
        )}
      </Card>

      {notice && <Alert tone="warning">{notice}</Alert>}

      <div className="glass sticky bottom-3 rounded-2xl p-4">
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-300">{count === 0 ? t('No items yet') : count === 1 ? t('1 item') : t('{n} items', { n: count })}</span>
          <span className="font-semibold text-white">{rupiah(subtotal)}</span>
        </div>
        {minBasket > 0 && (
          <p className={cx('mt-1 text-xs', short > 0 ? 'text-amber-300' : 'text-emerald-300')}>
            {short > 0
              ? t('Minimum order {min}: add {more} more', { min: rupiah(minBasket), more: rupiah(short) })
              : t('Minimum order {min} reached', { min: rupiah(minBasket) })}
          </p>
        )}
        <Button size="lg" className="mt-3 w-full" disabled={count === 0 || short > 0} onClick={onNext}>
          {t('Continue')} <ChevronRight className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}

/* ─────────────────────────── review + checkout ───────────────────────────── */

function PriceRows({ pricing }) {
  const { t } = useI18n();
  return (
    <dl className="space-y-1.5 text-sm">
      <Row label={t('Items')} value={rupiah(pricing.items_subtotal)} />
      {pricing.tax > 0 && <Row label={t('Tax')} value={rupiah(pricing.tax)} />}
      {pricing.delivery_fee > 0 && <Row label={t('Delivery fee')} value={rupiah(pricing.delivery_fee)} />}
      <div className="flex justify-between border-t border-white/10 pt-2 text-base font-bold text-white">
        <dt>{t('Total')}</dt><dd>{rupiah(pricing.grand_total)}</dd>
      </div>
    </dl>
  );
}

const Row = ({ label, value }) => (
  <div className="flex justify-between text-slate-300"><dt>{label}</dt><dd>{value}</dd></div>
);

function Review({ quote, guestToken, pays, demo, onBack, onPlace, onExpired }) {
  const { t } = useI18n();
  const nodeOk = quote.node.allow_node_as_delivery;
  const saved = readJSON(localStorage, BUYER_KEY) || {};
  const [form, setForm] = useState({
    mode: nodeOk ? 'DELIVERY_TO_QR_NODE' : 'SELF_PICKUP',
    unit: saved.unit || '', name: saved.name || '', phone: saved.phone || '',
  });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [changed, setChanged] = useState(null); // QUOTE_CHANGED data
  // The checkout already sent for these details: when placing it failed
  // (e.g. the payment page didn't open), trying again only places it again.
  // The order has moved on (AWAITING_PAYMENT), so a second checkout is refused.
  const checkedOut = useRef(null); // { key, total }
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const submit = async e => {
    e.preventDefault();
    const errs = {};
    if (form.mode === 'DELIVERY_TO_QR_NODE' && !form.unit.trim()) errs.unit = t('Add your house number, room or a landmark');
    if (!form.name.trim()) errs.name = t('Enter your name');
    if (!/^(\+62|62|0)8[\d\s-]{7,15}$/.test(form.phone.trim())) errs.phone = t('Enter an Indonesian mobile number, e.g. 0812 3456 7890');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    writeJSON(localStorage, BUYER_KEY, { name: form.name.trim(), phone: form.phone.trim(), unit: form.unit.trim() });
    setBusy(true);
    setFailure(null);
    const details = {
      transaction_id: quote.transaction_id, fulfillment_mode: form.mode,
      unit_label: form.mode === 'DELIVERY_TO_QR_NODE' ? form.unit.trim() : '',
      buyer_name: form.name.trim(), buyer_phone: form.phone.trim(),
    };
    const key = JSON.stringify(details);
    try {
      if (checkedOut.current?.key !== key) {
        const r = await qrApi.checkout(details, guestToken);
        checkedOut.current = { key, total: r.pricing.grand_total };
      }
      await onPlace(checkedOut.current.total);
    } catch (err) {
      if (err.code === 'QUOTE_CHANGED' && err.data) setChanged(err.data);
      else if (err.code === 'INVALID_PHONE') setErrors({ phone: err.message });
      else if (err.code === 'UNIT_REQUIRED' || err.code === 'INVALID_UNIT') setErrors({ unit: err.message });
      else setFailure(err);
    } finally {
      setBusy(false);
    }
  };

  const acceptChanged = async () => {
    setBusy(true);
    setFailure(null);
    try { await onPlace(changed.pricing.grand_total); } catch (err) { setFailure(err); } finally { setBusy(false); }
  };

  if (changed) {
    return (
      <Card>
        <div className="space-y-4">
          <Alert tone="warning" title={t('The merchant updated the total')}>
            <p>{t('Was {a}, now {b}.', { a: rupiah(changed.previous_total), b: rupiah(changed.pricing.grand_total) })}</p>
          </Alert>
          <PriceRows pricing={changed.pricing} />
          {failure && <Alert tone="error" title={t('Couldn\'t place the order')}><p>{failure.message}</p></Alert>}
          <Button size="lg" className="w-full" busy={busy} onClick={acceptChanged}>
            {t(pays ? 'Accept and pay · {total}' : 'Accept and place order · {total}', { total: rupiah(changed.pricing.grand_total) })}
          </Button>
          <Button variant="ghost" className="w-full" onClick={onExpired}>{t('Cancel and start over')}</Button>
        </div>
      </Card>
    );
  }

  const m = quote.merchant;
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Card>
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-500/10 text-emerald-300"><Store className="w-5 h-5" /></div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-slate-400">{t('Your basket from')}</p>
            <p className="font-semibold text-white">{m.provider_name}</p>
            <MerchantPlace m={m} />
          </div>
          {onBack && <button type="button" onClick={onBack} className="shrink-0 whitespace-nowrap text-xs text-brand hover:underline flex items-center gap-1"><ArrowLeft className="w-3 h-3" />{t('Edit items')}</button>}
        </div>
        <ul className="mt-4 space-y-2">
          {quote.lines.map(l => (
            <li key={l.packet_item_id + l.name} className="flex items-center gap-3 text-sm">
              {l.image ? <img src={l.image} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <div className="h-10 w-10 rounded-lg bg-white/[0.06]" />}
              <div className="min-w-0 flex-1">
                <p className="leading-snug text-slate-100">{l.name}</p>
                <p className="text-xs text-slate-500">{l.offer_name && l.offer_name !== l.name ? `${l.offer_name} · ` : ''}{rupiah(l.unit_price)} × {l.quantity}</p>
              </div>
              <p className="text-slate-200">{rupiah(l.subtotal)}</p>
            </li>
          ))}
        </ul>
        <div className="mt-4"><PriceRows pricing={quote.pricing} /></div>
        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-slate-500"><ShieldCheck className="mt-px w-3.5 h-3.5 shrink-0" /> {demo ? t('Demo price: nothing is sent to the merchant') : t('Price quoted by the merchant over the ION network')}</p>
      </Card>

      <Card title={t('How do you want it?')}>
        <div className="grid gap-2 sm:grid-cols-2">
          <ModeOption active={form.mode === 'DELIVERY_TO_QR_NODE'} disabled={!nodeOk} onClick={() => set('mode', 'DELIVERY_TO_QR_NODE')}
            icon={<Truck className="w-4 h-4" />} title={t('Deliver to me')} detail={nodeOk ? (quote.node.location_label || t('Your location')) : t('Not offered for this packet')} />
          <ModeOption active={form.mode === 'SELF_PICKUP'} onClick={() => set('mode', 'SELF_PICKUP')}
            icon={<HandCoins className="w-4 h-4" />} title={t('I\'ll pick it up')} detail={t('Collect at {m}', { m: m.provider_name })} />
        </div>
        <div className="mt-4 space-y-3">
          {form.mode === 'DELIVERY_TO_QR_NODE' && (
            <Field label={t('House / room / landmark')} htmlFor="unit" error={errors.unit}
              hint={t('We deliver to the location above. Add details so the courier finds you.')}>
              <input id="unit" className={inputClass(errors.unit)} value={form.unit} maxLength={100} onChange={e => set('unit', e.target.value)} placeholder="Kos Melati, kamar 12" />
            </Field>
          )}
          <Field label={t('Your name')} htmlFor="name" error={errors.name}>
            <input id="name" autoComplete="name" className={inputClass(errors.name)} value={form.name} maxLength={100} onChange={e => set('name', e.target.value)} />
          </Field>
          <Field label={t('WhatsApp / phone')} htmlFor="phone" error={errors.phone}>
            <input id="phone" type="tel" autoComplete="tel" inputMode="tel" className={inputClass(errors.phone)} value={form.phone} onChange={e => set('phone', e.target.value)} placeholder="0812 3456 7890" />
          </Field>
        </div>
      </Card>

      {failure && (
        <Alert tone="error" title={t('Checkout failed')}>
          <p>{failure.message}</p>
          {['QUOTE_UNAVAILABLE', 'INVALID_GUEST_TOKEN', 'ORDER_NOT_FOUND'].includes(failure.code) && (
            <Button size="sm" variant="secondary" onClick={onExpired}>{t('Start over')}</Button>
          )}
        </Alert>
      )}

      <Button type="submit" size="lg" className="w-full" busy={busy}>
        {busy
          ? t(pays ? 'Opening the payment page…' : 'Placing your order…')
          : t(pays ? 'Continue to payment · {total}' : 'Place order · {total}', { total: rupiah(quote.pricing.grand_total) })}
      </Button>
    </form>
  );
}

function ModeOption({ active, disabled, onClick, icon, title, detail }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className={cx('rounded-xl border p-3 text-left transition-colors disabled:opacity-40',
        active ? 'border-brand/60 bg-brand/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]')}>
      <p className={cx('flex items-center gap-2 text-sm font-semibold', active ? 'text-brand' : 'text-white')}>{icon}{title}</p>
      <p className="mt-0.5 line-clamp-2 text-xs text-slate-400">{detail}</p>
    </button>
  );
}

/* ─────────────────────────── place order ─────────────────────────────────── */

// PlaceOrder: an order whose checkout is done but not yet placed (e.g. the
// page was reloaded in between). Placing sends Beckn confirm.
function PlaceOrder({ amount, pays, onPlace, onExpired }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const place = async () => {
    setBusy(true);
    setError(null);
    try { await onPlace(amount); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Card>
      <div className="flex flex-col items-center gap-3 text-center">
        <p className="text-xs font-bold tracking-[0.2em] text-slate-400 uppercase">{t('Ready to order')}</p>
        <p className="text-3xl font-bold text-white">{rupiah(amount)}</p>
        <p className="text-sm text-slate-400">{pays ? t('Your details are with the merchant. Pay to place the order.') : t('Your details are with the merchant. Place the order to confirm it.')}</p>
        {error && <Alert tone="error" title={t('Couldn\'t place the order')}><p>{error.message}</p></Alert>}
        <Button size="lg" className="w-full" busy={busy} onClick={place}>{t(pays ? 'Continue to payment' : 'Place order')}</Button>
        <Button variant="ghost" className="w-full" onClick={onExpired}>{t('Cancel and start over')}</Button>
      </div>
    </Card>
  );
}

/* ─────────────────────────── order tracking ──────────────────────────────── */

const FULFILMENT_LABELS = {
  PENDING: 'Waiting for the merchant', PACKED: 'Packed', DISPATCHED: 'On the way', SHIPPED: 'On the way',
  OUT_FOR_DELIVERY: 'Out for delivery', IN_TRANSIT: 'On the way', DELIVERED: 'Delivered', COMPLETED: 'Delivered',
};

// AwaitingPayment: the order is waiting for its DOKU payment. The page keeps
// polling; DOKU's notification moves it on (paid → confirmed). The buyer can
// open the payment page again (came back without paying, or it failed).
function AwaitingPayment({ order, paymentUrl, onPay, onNew }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pay = async () => {
    setBusy(true);
    setError(null);
    try { await onPay(order.total); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const paid = order.payment_status === 'PAID';
  const failed = ['FAILED', 'EXPIRED'].includes(order.payment_status);
  return (
    <Card>
      <div className="flex flex-col items-center gap-3 text-center">
        {paid ? <Spinner /> : failed ? <AlertCircle className="w-12 h-12 text-amber-300" /> : <Receipt className="w-12 h-12 text-brand" />}
        <p className="text-xl font-bold text-white">
          {paid ? t('Payment received') : failed ? t('Payment didn\'t go through') : t('Waiting for your payment')}
        </p>
        <p className="text-sm text-slate-400">
          {paid ? t('Confirming your order with {m}…', { m: order.provider_name })
            : failed ? t('No money was taken for this attempt. You can try again.')
              : t('If you have paid, this page updates in a moment.')}
        </p>
        <p className="text-3xl font-bold text-white">{rupiah(order.total)}</p>
        {error && <Alert tone="error" title={t('Couldn\'t open the payment page')}><p>{error.message}</p></Alert>}
        {!paid && (
          <>
            {paymentUrl && !failed ? (
              <Button size="lg" className="w-full" onClick={() => window.open(paymentUrl, '_blank', 'noopener')}>
                {t('Open payment page')} <ExternalLink className="w-4 h-4" />
              </Button>
            ) : (
              <Button size="lg" className="w-full" busy={busy} onClick={pay}>
                {failed ? t('Try again · {total}', { total: rupiah(order.total) }) : t('Pay · {total}', { total: rupiah(order.total) })}
              </Button>
            )}
            <Button variant="ghost" className="w-full" onClick={onNew}>{t('Cancel and start over')}</Button>
          </>
        )}
      </div>
    </Card>
  );
}

function OrderTracking({ transactionId, guestToken, paymentUrl, onPay, onNew }) {
  const { t } = useI18n();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => qrApi.order(transactionId, guestToken).then(o => { setOrder(o); setError(null); }).catch(setError), [transactionId, guestToken]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) load(); }, 5000);
    // Back on this tab (e.g. after paying in another one): refresh at once.
    const onVisible = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [load]);

  if (!order) return error ? <Alert tone="error">{error.message}</Alert> : <Card><div className="flex justify-center py-8"><Spinner /></div></Card>;
  if (order.state === 'AWAITING_PAYMENT') return <AwaitingPayment order={order} paymentUrl={paymentUrl} onPay={onPay} onNew={onNew} />;

  const confirmed = order.state === 'CONFIRMED' || ['CONFIRMED', 'COMPLETE', 'STATUS_SENT', 'UPDATE_SENT', 'CANCEL_SENT', 'RATE_SENT', 'SUPPORT_SENT'].includes(order.transaction_status);
  const cancelled = order.transaction_status === 'CANCELLED';
  const delivered = ['DELIVERED', 'COMPLETED'].includes(order.fulfillment_status) || order.transaction_status === 'COMPLETE';
  const steps = [
    { label: t('Order placed'), done: true },
    { label: t('Confirmed by {m}', { m: order.provider_name }), done: confirmed },
    { label: order.fulfillment_status && !['PENDING'].includes(order.fulfillment_status) ? t(FULFILMENT_LABELS[order.fulfillment_status] || order.fulfillment_status) : t('Being prepared'), done: confirmed && !!order.fulfillment_status && order.fulfillment_status !== 'PENDING' },
    { label: t('Delivered'), done: delivered },
  ];

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-col items-center gap-2 text-center">
          {order.state === 'FAILED' ? <AlertCircle className="w-12 h-12 text-rose-400" /> : cancelled ? <AlertCircle className="w-12 h-12 text-amber-300" /> : <PackageCheck className="w-12 h-12 text-emerald-400" />}
          <p className="text-xl font-bold text-white">
            {order.state === 'FAILED' ? t('We couldn\'t place your order') : cancelled ? t('Order cancelled') : confirmed ? t('Order confirmed!') : t('Order placed')}
          </p>
          <p className="text-sm text-slate-400">
            {order.state === 'FAILED' ? t('The merchant didn\'t accept it. Please try again.') : confirmed ? t('{m} is preparing your basket.', { m: order.provider_name }) : t('Sending your order to {m}…', { m: order.provider_name })}
          </p>
        </div>
        {order.state !== 'FAILED' && !cancelled && (
          <ol className="mt-5 space-y-3">
            {steps.map((s, i) => (
              <li key={i} className="flex items-center gap-3 text-sm">
                <span className={cx('grid h-6 w-6 place-items-center rounded-full border', s.done ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300' : 'border-white/15 text-slate-600')}>
                  {s.done ? <CheckCircle2 className="w-4 h-4" /> : i + 1}
                </span>
                <span className={s.done ? 'text-slate-100' : 'text-slate-500'}>{s.label}</span>
              </li>
            ))}
          </ol>
        )}
        {order.last_error && <p className="mt-3 rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{order.last_error}</p>}
      </Card>

      <Card title={t('Order details')}>
        <ul className="space-y-1.5 text-sm">
          {order.lines.map(l => (
            <li key={l.packet_item_id + l.name} className="flex items-start justify-between gap-3 text-slate-300"><span className="min-w-0">{l.name} ×{l.quantity}</span><span className="shrink-0 whitespace-nowrap">{rupiah(l.subtotal)}</span></li>
          ))}
        </ul>
        <div className="mt-3 flex justify-between border-t border-white/10 pt-2 font-bold text-white"><span>{t('Total')}</span><span>{rupiah(order.total)}</span></div>
        <dl className="mt-4 space-y-1 text-xs text-slate-400">
          <div className="flex items-start gap-2">{order.fulfillment_mode === 'SELF_PICKUP' ? <HandCoins className="mt-px w-3.5 h-3.5 shrink-0" /> : <Truck className="mt-px w-3.5 h-3.5 shrink-0" />}
            <span className="min-w-0">{order.fulfillment_mode === 'SELF_PICKUP' ? t('Self pickup at {m}', { m: order.provider_name }) : [order.unit_label, order.node.location_label || t('Your location')].filter(Boolean).join(', ')}</span></div>
          <div className="flex items-start gap-2"><Receipt className="mt-px w-3.5 h-3.5 shrink-0" /><span className="min-w-0 break-all font-mono">{order.transaction_id}</span></div>
        </dl>
      </Card>

      {['CONFIRMED', 'CONFIRM_SENT'].includes(order.state) && (
        <OrderActions order={order} transactionId={transactionId} guestToken={guestToken} onUpdate={setOrder} delivered={delivered} cancelled={cancelled} />
      )}

      <div className="flex flex-col gap-2">
        {getToken() && <a href={basePath}><Button variant="secondary" className="w-full">{t('See it in my orders')}</Button></a>}
        <Button variant="ghost" className="w-full" onClick={onNew}>{t('Order this basket again')}</Button>
      </div>
    </div>
  );
}

/* ─────────────────────────── after-order actions (Beckn) ─────────────────── */

// Reasons a buyer may give for cancelling (ION cancellation reason codes).
const CANCEL_REASONS = [
  ['CHANGE_OF_MIND', 'Change of mind'],
  ['ITEM_NO_LONGER_NEEDED', 'Item no longer needed'],
  ['DELIVERY_TOO_LONG', 'Delivery takes too long'],
  ['INCORRECT_ADDRESS', 'Incorrect address'],
  ['DUPLICATE_ORDER', 'Duplicate order'],
  ['WRONG_ITEM_ORDERED', 'Wrong item ordered'],
  ['FOUND_BETTER_PRICE', 'Found a better price'],
  ['SELLER_UNRESPONSIVE', 'Seller unresponsive'],
];

// The BAP sends each of these to the merchant as a Beckn message (status,
// cancel, rate, support) through its ONIX adapter; the merchant's on_* answer
// updates the order, which OrderTracking keeps polling.
function OrderActions({ order, transactionId, guestToken, onUpdate, delivered, cancelled }) {
  const { t } = useI18n();
  const [panel, setPanel] = useState(null); // cancel | rate | support
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  const [reason, setReason] = useState(CANCEL_REASONS[0][0]);
  const [stars, setStars] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [support, setSupport] = useState('');
  const demo = Boolean(order.demo_scenario);

  const run = async (key, fn, done) => {
    setBusy(key);
    setNote(null);
    try {
      onUpdate(await fn());
      setNote({ tone: 'success', text: done });
      setPanel(null);
    } catch (e) {
      setNote({ tone: 'error', text: e.message });
    } finally {
      setBusy(null);
    }
  };

  const sent = demo ? t('Done (demo order: nothing is sent to a merchant).') : null;
  const pending = { CANCEL_SENT: t('Cancellation requested; waiting for the merchant.'), RATE_SENT: t('Rating sent to the merchant.'), SUPPORT_SENT: t('Support request sent to the merchant.'), STATUS_SENT: t('Asked the merchant for the latest status.') }[order.transaction_status];

  if (cancelled) return null;
  return (
    <Card title={t('Your order with {m}', { m: order.provider_name })}>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" busy={busy === 'status'}
          onClick={() => run('status', () => qrApi.refreshStatus(transactionId, guestToken), sent || t('Asked the merchant for the latest status.'))}>
          <RefreshCw className="w-3.5 h-3.5" /> {t('Check status')}
        </Button>
        {!delivered && <Button size="sm" variant="secondary" onClick={() => setPanel(panel === 'cancel' ? null : 'cancel')}><XCircle className="w-3.5 h-3.5" /> {t('Cancel order')}</Button>}
        {delivered && <Button size="sm" variant="secondary" onClick={() => setPanel(panel === 'rate' ? null : 'rate')}><Star className="w-3.5 h-3.5" /> {t('Rate')}</Button>}
        <Button size="sm" variant="secondary" onClick={() => setPanel(panel === 'support' ? null : 'support')}><LifeBuoy className="w-3.5 h-3.5" /> {t('Get help')}</Button>
      </div>

      {panel === 'cancel' && (
        <div className="mt-4 space-y-3 rounded-xl border border-white/10 p-3">
          <Field label={t('Why are you cancelling?')} htmlFor="cancel-reason">
            <select id="cancel-reason" className={inputClass(false)} value={reason} onChange={e => setReason(e.target.value)}>
              {CANCEL_REASONS.map(([code, label]) => <option key={code} value={code} className="bg-slate-900">{t(label)}</option>)}
            </select>
          </Field>
          <p className="text-xs text-slate-500">{t('The merchant\'s cancellation policy decides; a refund follows if it accepts.')}</p>
          <Button size="sm" variant="danger" busy={busy === 'cancel'}
            onClick={() => run('cancel', () => qrApi.cancel(transactionId, reason, guestToken), sent || t('Cancellation sent to the merchant.'))}>
            {t('Cancel order')}
          </Button>
        </div>
      )}

      {panel === 'rate' && (
        <div className="mt-4 space-y-3 rounded-xl border border-white/10 p-3">
          <div className="flex gap-1" role="radiogroup" aria-label={t('Rating')}>
            {[1, 2, 3, 4, 5].map(n => (
              <button key={n} type="button" role="radio" aria-checked={stars === n} onClick={() => setStars(n)} className="p-1" aria-label={`${n}`}>
                <Star className={cx('w-6 h-6', n <= stars ? 'fill-amber-400 text-amber-400' : 'text-slate-600')} />
              </button>
            ))}
          </div>
          <textarea rows={2} className={inputClass(false)} value={feedback} maxLength={300} onChange={e => setFeedback(e.target.value)} placeholder={t('Anything to add? (optional)')} />
          <Button size="sm" disabled={!stars} busy={busy === 'rate'}
            onClick={() => run('rate', () => qrApi.rate(transactionId, stars, feedback, guestToken), sent || t('Thanks! Your rating was sent to the merchant.'))}>
            {t('Send rating')}
          </Button>
        </div>
      )}

      {panel === 'support' && (
        <div className="mt-4 space-y-3 rounded-xl border border-white/10 p-3">
          <textarea rows={3} className={inputClass(false)} value={support} maxLength={500} onChange={e => setSupport(e.target.value)} placeholder={t('What went wrong?')} />
          <Button size="sm" disabled={!support.trim()} busy={busy === 'support'}
            onClick={() => run('support', () => qrApi.support(transactionId, support.trim(), guestToken), sent || t('Sent. The merchant will get back to you.'))}>
            {t('Send to the merchant')}
          </Button>
        </div>
      )}

      {note && <div className="mt-3"><Alert tone={note.tone}>{note.text}</Alert></div>}
      {!note && pending && !demo && <p className="mt-3 text-xs text-slate-400">{pending}</p>}
    </Card>
  );
}
