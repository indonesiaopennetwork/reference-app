import { useCallback, useEffect, useRef, useState } from "react";
import {
  Minus, Plus, Store, Truck, Plane, CheckCircle2, AlertCircle, RefreshCw, ChevronRight, ShieldCheck, Receipt, PackageCheck, QrCode, Star, ArrowLeft, XCircle, LifeBuoy, Clock, Copy, Check, Landmark, MapPin, User, Gift,
} from 'lucide-react';
import { LANGS, useI18n } from '../i18n.jsx';
import { basePath, captureTokenFromUrl, getToken } from '../auth.js';
import { qrApi, QrError } from './api.js';
import { formatDistance, rupiah } from './domain.js';
import { Alert, Button, Card, Field, Spinner } from './ui.jsx';
import { cx, inputClass } from './styles.js';

// The page a buyer lands on after scanning a packet QR: qr-service redirects
// {bap-frontend}/?packet_id=…&scan_id=… here. No login needed. Three steps:
//   1. Hamper      - resolve finds the packet's merchant (or nearby shops for
//                    older packets: the buyer picks one), then the buyer
//                    chooses items and quantities (min basket) → quote
//                    (Beckn select).
//   2. Fulfillment - delivery to an address the buyer types, or pickup at a
//                    collection centre (the BAP's pickup_points), plus name
//                    and phone → checkout (Beckn init).
//   3. Pay now     - the order at the merchant's total, then this page's own
//                    payment screen (QRIS or a bank virtual account; no
//                    DOKU, nothing leaves the page). "Simulate payment"
//                    stands in for the buyer paying → place (Beckn confirm).
// The page never asks for the phone's location.
// Progress is kept in sessionStorage so a reload resumes the same checkout.

const SESSION_KEY = id => `qr.checkout.${id}`;
const BUYER_KEY = 'qr.buyer';

const DELIVERY = 'DELIVERY_TO_QR_NODE';
const PICKUP = 'SELF_PICKUP';

function readJSON(storage, key) {
  try { return JSON.parse(storage.getItem(key) || 'null'); } catch { return null; }
}
function writeJSON(storage, key, value) {
  try { value == null ? storage.removeItem(key) : storage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
}

// The Oleh-oleh console (oleh-oleh-frontend), whose scan simulator runs this
// page in a frame. Same origin as this app in the cloud, another port locally.
// Two URLs serve it: the Zitadel-login one (QR_CONSOLE_URL) and the
// access-key one (QR_KEY_CONSOLE_URL, optional).
const CONSOLE_URLS = [
  window.__env__?.QR_CONSOLE_URL || 'http://localhost:3004/',
  window.__env__?.QR_KEY_CONSOLE_URL,
].filter(Boolean).map(u => new URL(u, window.location.href));

// inConsoleFrame: this page is a console's simulator frame.
function inConsoleFrame() {
  if (window.top === window.self) return false;
  try {
    const href = window.parent.location.href;
    return CONSOLE_URLS.some(u => href.startsWith(u.href));
  } catch {
    // Cross-origin parent: only its origin is known, from the referrer.
    if (!document.referrer) return false;
    const origin = new URL(document.referrer).origin;
    return CONSOLE_URLS.some(u => origin === u.origin);
  }
}

// sessionOnLoad is this tab's checkout for the packet.
function sessionOnLoad(packetId) {
  const params = new URLSearchParams(window.location.search);
  // The simulator's "New scan" reloads its frame with a new sim= value:
  // start that scan from scratch.
  const sim = params.get('sim');
  if (sim !== null && inConsoleFrame() && sessionStorage.getItem(`qr.sim.${packetId}`) !== sim) {
    try {
      sessionStorage.removeItem(SESSION_KEY(packetId));
      sessionStorage.removeItem(`qr.scanKey.${packetId}`);
      sessionStorage.setItem(`qr.sim.${packetId}`, sim);
    } catch { /* storage blocked */ }
  }
  return readJSON(sessionStorage, SESSION_KEY(packetId));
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

// packetLines: a merchant packet's items as hamper lines, from the products
// and prices picked in the console (the merchant's live ones replace them
// once resolve is in; the quote is always at the live price).
function packetLines(packet) {
  return (packet.items || []).filter(it => it.price != null).map(it => ({
    packet_item_id: it.id, name: it.display_name, image: it.image_url || '', unit_price: it.price,
  }));
}

// oneOfEach: a hamper starting with one of every product (the buyer then
// changes quantities or removes items).
const oneOfEach = lines => Object.fromEntries(lines.map(l => [l.packet_item_id, 1]));

// keepAvailable: the buyer's choice limited to what the merchant actually
// has (its live lines); one of each when nothing of it is left.
function keepAvailable(chosen, lines) {
  const ids = new Set(lines.map(l => l.packet_item_id));
  const kept = Object.fromEntries(Object.entries(chosen).filter(([id]) => ids.has(id)));
  return Object.keys(kept).length ? kept : oneOfEach(lines);
}

// Which of the three steps a stage belongs to (0 = before / outside them).
const STEP_OF = { pick: 1, choose: 1, fulfil: 2, pay: 3, payment: 3, place: 3 };

export default function QrBuyer() {
  const { t } = useI18n();
  const [packetId] = useState(packetIdFromUrl);
  const [scanId] = useState(() => new URLSearchParams(window.location.search).get("scan_id") || "");
  // Scan simulator demo (SINGLE): the BAP plays the packet's merchant itself.
  // Only honoured when the BAP enables demos.
  const [demo] = useState(() => (new URLSearchParams(window.location.search).get("demo") || "").toUpperCase());

  const [packet, setPacketState] = useState(null);
  // A fresh tab starts on the hamper as soon as the packet is in; a tab
  // with a checkout first looks the order up (loading).
  // This tab's checkout (restored first).
  const [session, setSessionState] = useState(() => sessionOnLoad(packetId));
  const [stage, setStage] = useState(() => (!packetId ? 'error' : readJSON(sessionStorage, SESSION_KEY(packetId))?.transactionId ? 'loading' : 'resolving')); // loading | resolving | pick | choose | fulfil | pay | payment | place | order | none | error
  const [candidate, setCandidate] = useState(null); // the merchant the buyer is choosing from
  const [chosen, setChosen] = useState({}); // packet_item_id → quantity
  const [resolved, setResolved] = useState(null);
  const [quote, setQuote] = useState(null);
  // Step 2's answers, kept while the buyer moves between steps.
  const [fulfil, setFulfil] = useState(null);
  // The checkout for those answers: { key, pricing, previous (a changed total) }.
  const [checkout, setCheckout] = useState(null);
  const [amount, setAmount] = useState(null); // order total to place (resumed order)
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(() => (packetId ? null : new QrError(404, 'PACKET_NOT_FOUND', 'This link has no packet id')));
  const [notice, setNotice] = useState(null);
  // The running resolve and quote (promises), so the buyer never waits on a
  // screen for them: each is awaited only where its answer is needed.
  const resolving = useRef(null);
  const quoting = useRef(null);
  const packetRef = useRef(null);

  const setPacket = useCallback(p => { packetRef.current = p; setPacketState(p); }, []);
  const setSession = useCallback(next => {
    setSessionState(next);
    writeJSON(sessionStorage, SESSION_KEY(packetId), next);
  }, [packetId]);

  // resolve finds the packet's merchant (no location: it is found wherever
  // it is; the buyer says where the order goes in step 2). A merchant
  // packet's hamper shows from the packet itself meanwhile; only an older
  // packet (any shop) waits on it to know whom to buy from.
  const resolve = useCallback(() => {
    setError(null);
    setNotice(null);
    setQuote(null);
    setCheckout(null);
    setCandidate(null);
    setChosen(packetRef.current?.merchant ? oneOfEach(packetLines(packetRef.current)) : {});
    quoting.current = null;
    setStage(packetRef.current?.merchant ? 'choose' : 'resolving');
    let scanKey = '';
    if (!scanId) {
      scanKey = sessionStorage.getItem(`qr.scanKey.${packetId}`) || newScanKey();
      try { sessionStorage.setItem(`qr.scanKey.${packetId}`, scanKey); } catch { /* storage blocked */ }
    }
    const run = qrApi.resolve({
      packet_id: packetId,
      ...(scanId ? { scan_id: scanId } : { client_scan_key: scanKey }),
      ...(demo ? { demo_scenario: demo } : {}),
    });
    resolving.current = run;
    run.then(r => {
      if (resolving.current !== run) return;
      setPacket(r.packet);
      setResolved(r);
      if (r.mode === 'NO_MERCHANT') { setStage('none'); return; }
      setSession({ guestToken: r.guest_token, transactionId: null });
      if (r.mode === 'FAST_CHECKOUT') {
        setCandidate(r.candidates[0]);
        setChosen(c => keepAvailable(c, r.candidates[0].lines || []));
        setStage(s => (s === 'resolving' ? 'choose' : s));
      } else {
        setStage(s => (s === 'resolving' ? 'pick' : s));
      }
    }, e => {
      if (resolving.current !== run) return;
      setError(e);
      setStage('error');
    });
    return run;
  }, [packetId, scanId, demo, setSession, setPacket]);

  // On load: the packet (its hamper shows at once), then resume a checkout
  // from this tab or resolve.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('token')) captureTokenFromUrl();
    if (!packetId) return;
    qrApi.packet(packetId).then(p => {
      setPacket(p);
      if (p.merchant) {
        setChosen(c => (Object.keys(c).length ? c : oneOfEach(packetLines(p))));
        setStage(s => (s === 'resolving' ? 'choose' : s));
      }
    }).catch(() => {});
    qrApi.settings().then(setSettings).catch(() => {});
    const s = readJSON(sessionStorage, SESSION_KEY(packetId));
    if (s?.transactionId && s?.guestToken) {
      qrApi.order(s.transactionId, s.guestToken).then(o => {
        if (['AWAITING_CONFIRM', 'AWAITING_PAYMENT'].includes(o.state)) { setAmount(o.total); setStage('place'); }
        else if (['CONFIRM_SENT', 'CONFIRMED', 'FAILED'].includes(o.state)) setStage('order');
        else resolve();
      }).catch(() => resolve());
    } else {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the first resolve of the page
      resolve();
    }
  }, [packetId, resolve, setPacket]);

  // Picking a merchant starts a fresh choice (its items and prices differ),
  // with one of each of its products.
  const pick = c => {
    if (c.candidate_id !== candidate?.candidate_id) setChosen(oneOfEach(c.lines || []));
    setCandidate(c);
    setNotice(null);
    setStage('choose');
  };

  // Step 1 → 2 at once: nothing is asked of the merchant yet, because the
  // price (its delivery fee) depends on how the hamper gets to the buyer.
  const toFulfillment = () => {
    quoting.current = null;
    setQuote(null);
    setCheckout(null);
    setStage('fulfil');
  };

  // The quote (Beckn select) for the hamper and the buyer's fulfillment
  // choice: the merchant prices delivery from the postal code (nothing for a
  // pickup). The same hamper and choice reuse the quote already asked for.
  const quoteFor = fulfillment => {
    const items = Object.entries(chosen).filter(([, n]) => n > 0).map(([id, n]) => ({ packet_item_id: id, quantity: n }));
    const key = JSON.stringify([candidate?.candidate_id || '', items, fulfillment]);
    if (quoting.current?.key === key) return quoting.current.run;
    const picked = candidate;
    const run = resolving.current.then(r => {
      const c = picked || r.candidates?.[0];
      if (!c) throw new QrError(409, 'NO_MERCHANT', t('No shop sells these items right now'));
      return qrApi.quote(c.candidate_id, items, r.guest_token, fulfillment).then(q => {
        if (quoting.current?.run === run) {
          setQuote(q);
          setSession({ guestToken: r.guest_token, transactionId: q.transaction_id });
        }
        return { quote: q, guestToken: r.guest_token };
      });
    });
    quoting.current = { key, run };
    run.catch(() => { if (quoting.current?.run === run) quoting.current = null; });
    return run;
  };

  // Place the order at the agreed total, paid (simulated) by method; errors
  // go back to the payment screen, which moves on to the order itself.
  const placeOrder = (total, method) => qrApi.placeOrder(session.transactionId, total, session.guestToken, method);

  const restart = () => { setSession(null); resolve(); };
  // The merchant a packet orders from (older packets have none: any nearby shop).
  const merchantName = packet?.merchant ? (packet.merchant.name || packet.merchant.provider_id) : '';
  const step = STEP_OF[stage] || 0;
  const pickupPoints = settings?.pickup_points || [];
  // The hamper's lines: the merchant's live ones once resolve is in,
  // the packet's own (its picked products and prices) until then.
  const hamperLines = candidate?.lines || (packet?.merchant ? packetLines(packet) : []);

  return (
    // qr-scope hands button backgrounds and borders back to the utilities
    // (index.css resets them on every <button>); qr-light is the light theme.
    <div className={cx('qr-scope qr-light min-h-screen text-ion-ink', stage === 'choose' ? 'pb-28' : 'pb-5')}>
      <header className="sticky top-0 z-20 border-b border-ion-line bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-md items-center gap-2 px-4">
          <a href={basePath} className="text-xl font-extrabold tracking-[-0.04em] text-ion-navy no-underline">ION</a>
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-ion-green-soft px-2.5 py-1 text-xs font-bold text-ion-green-dark">
            <QrCode className="w-3.5 h-3.5" /> {t('QR order')}
          </span>
          {demo && (
            <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold tracking-wide text-violet-700" title={t('Demo: no real order is placed')}>
              DEMO
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {step > 0 && (
              <button type="button" onClick={restart} title={t('Start over')} aria-label={t('Start over')}
                className="grid h-8 w-8 place-items-center rounded-full text-ion-grey transition-colors hover:bg-ion-mist hover:text-ion-navy">
                <RefreshCw className="w-4 h-4" />
              </button>
            )}
            <LangSwitch />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-md space-y-4 px-4 pt-4">
        <PacketHeader packet={packet} merchantName={merchantName} />
        {step > 0 && <Stepper step={step} />}

        <div key={stage} className="qr-step-in space-y-4">
          {(stage === 'loading' || (stage === 'resolving' && !packet)) && <Skeleton />}
          {stage === 'resolving' && packet && <Progress title={t('Finding a merchant…')} lines={[t('Searching shops on the ION network'), t('Checking which items each shop has')]} />}
          {stage === 'error' && <ErrorScreen error={error} onRetry={resolve} />}
          {stage === 'none' && <NoMerchant resolved={resolved} merchantName={merchantName} onRetry={resolve} />}
          {stage === 'pick' && <PickMerchant resolved={resolved} notice={notice} onPick={pick} />}
          {stage === 'choose' && hamperLines.length > 0 && (
            <Hamper
              lines={hamperLines}
              missing={candidate?.missing_items}
              minBasket={packet?.min_basket_value || 0}
              chosen={chosen}
              setChosen={setChosen}
              notice={notice}
              onBack={resolved?.candidates?.length > 1 ? () => setStage('pick') : null}
              onNext={toFulfillment}
            />
          )}
          {stage === 'fulfil' && (
            <Fulfillment
              getQuote={quoteFor}
              deliveryOk={packet?.allow_node_as_delivery !== false}
              pickupPoints={pickupPoints}
              initial={fulfil}
              checkout={checkout}
              onBack={() => setStage('choose')}
              onExpired={restart}
              onDone={(form, result, q) => { setQuote(q); setFulfil(form); setCheckout(result); setStage('pay'); }}
            />
          )}
          {stage === 'pay' && quote && checkout && (
            <PayNow
              quote={quote}
              checkout={checkout}
              fulfil={fulfil}
              point={pickupPoints.find(p => p.id === fulfil?.pointId)}
              demo={Boolean(demo)}
              onBack={() => setStage('fulfil')}
              onNext={() => setStage('payment')}
            />
          )}
          {(stage === 'payment' && session && checkout) || (stage === 'place' && session && amount != null) ? (
            <Payment
              amount={stage === 'payment' ? checkout.pricing.grand_total : amount}
              merchantName={quote?.merchant?.provider_name || merchantName}
              transactionId={session.transactionId}
              demo={Boolean(demo)}
              onBack={stage === 'payment' ? () => setStage('pay') : null}
              onCancel={restart}
              onPay={placeOrder}
              onDone={() => setStage('order')}
            />
          ) : null}
          {stage === 'order' && session && <OrderTracking transactionId={session.transactionId} guestToken={session.guestToken} onNew={restart} />}
        </div>
      </main>
    </div>
  );
}

/* ─────────────────────────── chrome ──────────────────────────────────────── */

// LangSwitch: EN | ID, in the page's light style.
function LangSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <fieldset aria-label={t('Language')} className="inline-flex shrink-0 rounded-full bg-ion-mist p-0.5 text-[11px] font-bold">
      {LANGS.map(l => (
        <button key={l.code} type="button" onClick={() => setLang(l.code)} aria-pressed={lang === l.code} title={l.label}
          className={cx('rounded-full px-2.5 py-1 transition-colors', lang === l.code ? 'bg-white text-ion-navy shadow-sm' : 'text-ion-grey hover:text-ion-navy')}>
          {l.short}
        </button>
      ))}
    </fieldset>
  );
}

// PacketHeader: the packet and its merchant.
function PacketHeader({ packet, merchantName }) {
  const { t } = useI18n();
  if (!packet) return <div className="h-28 animate-pulse rounded-3xl bg-white" />;
  return (
    <section className="relative overflow-hidden rounded-3xl border border-ion-line bg-white p-5 shadow-[0_10px_30px_rgba(26,43,76,0.06)]">
      <div className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-ion-green-soft" />
      <div className="relative">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-ion-green">{t('Oleh-oleh hamper')}</p>
        <h1 className="mt-1.5 text-[26px] font-bold leading-tight text-ion-navy">{packet.title}</h1>
        {merchantName && (
          <p className="mt-1.5 flex items-center gap-1.5 text-sm text-ion-grey">
            <Store className="w-4 h-4 shrink-0 text-ion-green" /> {t('From {m}', { m: merchantName })}
          </p>
        )}
        {packet.status && packet.status !== 'ACTIVE' && (
          <p className="mt-3 text-xs font-semibold text-amber-700">{t('This packet is not taking orders right now.')}</p>
        )}
      </div>
    </section>
  );
}

// Stepper: Hamper → Fulfillment → Pay now.
function Stepper({ step }) {
  const { t } = useI18n();
  const steps = [t('Hamper'), t('Fulfillment'), t('Pay now')];
  // Number over label, so the labels never truncate on a narrow phone. The
  // line between two steps runs level with the numbers and stops 6px short
  // of each circle (circle 28px: centre ± 20px), never entering one.
  return (
    <ol className="flex rounded-2xl border border-ion-line bg-white px-2 py-3">
      {steps.map((label, i) => {
        const n = i + 1;
        const done = n < step;
        const current = n === step;
        return (
          <li key={label} className="relative flex min-w-0 flex-1 flex-col items-center gap-1.5">
            {i > 0 && <span className={cx('absolute top-[13px] h-0.5 rounded-full', n <= step ? 'bg-ion-green' : 'bg-ion-line')}
              style={{ left: 'calc(-50% + 20px)', width: 'calc(100% - 40px)' }} />}
            <span className={cx('relative grid h-7 w-7 place-items-center rounded-full text-xs font-extrabold transition-colors',
              done ? 'bg-ion-green text-white' : current ? 'bg-ion-navy text-white ring-4 ring-ion-navy/10' : 'bg-ion-mist text-ion-grey')}>
              {done ? <CheckCircle2 className="w-4 h-4" /> : n}
            </span>
            <span className={cx('max-w-full truncate text-[11px] font-bold', current ? 'text-ion-navy' : done ? 'text-ion-green-dark' : 'text-ion-grey')}>{label}</span>
          </li>
        );
      })}
    </ol>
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
        <span className="grid h-14 w-14 place-items-center rounded-full bg-ion-green-soft text-ion-green"><Spinner className="w-7 h-7" /></span>
        <p className="text-base font-bold text-ion-navy">{title}</p>
        <ul className="w-full max-w-xs space-y-2 text-left text-sm">
          {lines.map((l, n) => (
            <li key={l} className={cx('flex items-start gap-2.5', n < i ? 'text-ion-green-dark' : n === i ? 'text-ion-navy' : 'text-slate-400')}>
              {n < i ? <CheckCircle2 className="mt-0.5 w-4 h-4 shrink-0" /> : <span className="mt-0.5 inline-block w-4 h-4 shrink-0 rounded-full border-2 border-current" />}
              <span className="min-w-0 leading-snug">{l}</span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

// Skeleton: the page's shape while the packet loads.
function Skeleton() {
  return (
    <div className="space-y-3" aria-busy="true">
      <div className="h-6 w-48 animate-pulse rounded-full bg-white" />
      {[0, 1].map(i => <div key={i} className="h-20 animate-pulse rounded-3xl bg-white" />)}
    </div>
  );
}

// CenterMessage: an icon, a title and a line, for the dead ends.
function CenterMessage({ icon, tone = 'grey', title, body, children }) {
  const tones = { grey: 'bg-ion-mist text-ion-grey', rose: 'bg-rose-50 text-rose-500', amber: 'bg-amber-50 text-amber-500', green: 'bg-ion-green-soft text-ion-green' };
  return (
    <Card>
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <span className={cx('grid h-14 w-14 place-items-center rounded-full', tones[tone])}>{icon}</span>
        <p className="text-lg font-bold text-ion-navy">{title}</p>
        {body && <p className="max-w-sm text-sm text-ion-grey">{body}</p>}
        {children}
      </div>
    </Card>
  );
}

function ErrorScreen({ error, onRetry }) {
  const { t } = useI18n();
  const inactive = error?.code === 'PACKET_NOT_ACTIVE';
  const notFound = error?.code === 'PACKET_NOT_FOUND';
  return (
    <CenterMessage icon={<AlertCircle className="w-7 h-7" />} tone="rose"
      title={inactive ? t('This QR code is paused') : notFound ? t('Unknown QR code') : t('Something went wrong')} body={error?.message}>
      <div className="flex gap-2">
        {!notFound && !inactive && <Button onClick={onRetry}><RefreshCw className="w-4 h-4" /> {t('Try again')}</Button>}
        <a href={basePath}><Button variant="secondary">{t('Browse the shop')}</Button></a>
      </div>
    </CenterMessage>
  );
}

// NoMerchant: nobody can take the order. For a merchant packet: the merchant
// doesn't have the items now. For an older packet: no shop sells them.
function NoMerchant({ resolved, merchantName, onRetry }) {
  const { t } = useI18n();
  const reason = resolved?.reason;
  let title, body;
  if (reason === 'OUT_OF_RANGE') {
    title = t("{m} doesn't deliver to your location", { m: merchantName });
    body = resolved.merchant_distance_meters != null
      ? t('{m} is {d} away and delivers within {r}.', { m: merchantName, d: formatDistance(resolved.merchant_distance_meters), r: formatDistance(resolved.packet?.radius_meters) })
      : null;
  } else if (reason === 'MERCHANT_UNAVAILABLE') {
    title = t("{m} doesn't have these items right now", { m: merchantName });
    body = t('Please check again a little later.');
  } else {
    title = t('No shop sells these items right now');
    body = resolved?.message;
  }
  return (
    <CenterMessage icon={<Store className="w-7 h-7" />} tone="amber" title={title} body={body}>
      {!merchantName && resolved?.missing_items?.length > 0 && (
        <p className="text-sm text-ion-grey">{t('Not available:')} <b className="text-ion-navy">{resolved.missing_items.join(', ')}</b></p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={onRetry}><RefreshCw className="w-4 h-4" /> {t('Check again')}</Button>
        <a href={basePath}><Button variant="secondary">{t('Browse the shop')}</Button></a>
      </div>
    </CenterMessage>
  );
}

// StepTitle opens a step: its heading, a line, and a way back.
function StepTitle({ title, sub, onBack, backLabel }) {
  return (
    // The way back sits above the heading, so the heading keeps the full
    // width of a narrow phone.
    <div className="px-1">
      {onBack && (
        <button type="button" onClick={onBack} className="-ml-1 mb-1 flex items-center gap-1 rounded-full px-1 py-0.5 text-xs font-bold text-ion-grey hover:text-ion-navy">
          <ArrowLeft className="w-3.5 h-3.5" /> {backLabel}
        </button>
      )}
      <h2 className="text-xl font-bold text-ion-navy">{title}</h2>
      {sub && <p className="mt-0.5 text-sm text-ion-grey">{sub}</p>}
    </div>
  );
}

// Thumb: a product picture, or a soft placeholder.
function Thumb({ src, size = 'h-14 w-14' }) {
  return src
    ? <img src={src} alt="" className={cx(size, 'shrink-0 rounded-2xl object-cover ring-1 ring-ion-line')} />
    : <div className={cx(size, 'grid shrink-0 place-items-center rounded-2xl bg-ion-mist text-ion-grey')}><Gift className="w-5 h-5" /></div>;
}

/* ─────────────────────────── merchant picker ─────────────────────────────── */

function PickMerchant({ resolved, notice, onPick }) {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <StepTitle title={t('Choose a merchant')} sub={t('{n} shops have these items. Most items first.', { n: resolved.candidates.length })} />
      {resolved.missing_items?.length > 0 && <p className="px-1 text-xs text-amber-700">{t('No shop sells:')} {resolved.missing_items.join(', ')}</p>}
      {notice && <Alert tone="warning">{notice}</Alert>}
      {resolved.candidates.map(c => (
        <button key={c.candidate_id} type="button" onClick={() => onPick(c)}
          className="w-full rounded-3xl border border-ion-line bg-white p-4 text-left shadow-[0_10px_30px_rgba(26,43,76,0.05)] transition-colors hover:border-ion-green/50">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-ion-green-soft text-ion-green"><Store className="w-5 h-5" /></div>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 font-bold leading-snug text-ion-navy">{c.provider_name}</p>
              {c.address && <p className="truncate text-xs text-ion-grey">{c.address}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <p className="whitespace-nowrap font-bold text-ion-navy">{rupiah(c.estimated_subtotal)}</p>
              <ChevronRight className="w-4 h-4 text-ion-grey" />
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {c.recommended && (
              <span className="inline-flex items-center gap-1 rounded-full bg-ion-green-soft px-2 py-0.5 text-[11px] font-bold text-ion-green-dark"><Star className="w-3 h-3" /> {t('Best match')}</span>
            )}
            {c.items_covered >= c.items_total ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-ion-mist px-2 py-0.5 text-[11px] font-semibold text-ion-navy">
                <CheckCircle2 className="w-3 h-3 text-ion-green" /> {c.items_total === 1 ? t('Has the item') : t('All {n} items', { n: c.items_total })}
              </span>
            ) : (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">{t('{c} of {n} items', { c: c.items_covered, n: c.items_total })}</span>
            )}
          </div>
        </button>
      ))}
    </div>
  );
}

/* ─────────────────────────── step 1: hamper ──────────────────────────────── */

// Hamper: the buyer picks which of the merchant's items go in and how many.
// The subtotal must reach the packet's minimum basket before quoting.
function Hamper({ lines, missing, minBasket, chosen, setChosen, notice, onBack, onNext }) {
  const { t } = useI18n();
  const qtyOf = l => chosen[l.packet_item_id] || 0;
  const setQty = (l, n) => setChosen(c => ({ ...c, [l.packet_item_id]: Math.max(0, Math.min(999, n)) }));
  const subtotal = lines.reduce((sum, l) => sum + l.unit_price * qtyOf(l), 0);
  const count = lines.reduce((sum, l) => sum + qtyOf(l), 0);
  const short = Math.max(0, minBasket - subtotal);
  const progress = minBasket > 0 ? Math.min(100, Math.round((subtotal / minBasket) * 100)) : 100;
  return (
    <div className="space-y-3">
      <StepTitle title={t('Build your hamper')} sub={t('Pick the items and how many of each.')}
        onBack={onBack} backLabel={t('Change shop')} />

      <Card bodyClassName="p-2">
        <ul className="divide-y divide-ion-line">
          {lines.map(l => {
            const n = qtyOf(l);
            return (
              <li key={l.packet_item_id} className="flex items-center gap-3 px-2 py-3">
                <Thumb src={l.image} />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-semibold leading-snug text-ion-navy">{l.name}</p>
                  <p className="mt-0.5 text-sm font-bold text-ion-green-dark">{rupiah(l.unit_price)}</p>
                </div>
                {n === 0 ? (
                  <button type="button" onClick={() => setQty(l, 1)}
                    className="flex h-9 shrink-0 items-center gap-1 rounded-full border border-ion-green px-3.5 text-xs font-bold text-ion-green-dark transition-colors hover:bg-ion-green-soft">
                    <Plus className="w-3.5 h-3.5" /> {t('Add')}
                  </button>
                ) : (
                  <div className="flex h-9 shrink-0 items-center rounded-full bg-ion-green text-white" aria-label={t('Quantity')}>
                    <button type="button" className="grid h-9 w-9 place-items-center rounded-full hover:bg-black/10" onClick={() => setQty(l, n - 1)} aria-label={t('Less')}><Minus className="w-3.5 h-3.5" /></button>
                    <span className="w-6 text-center text-sm font-bold">{n}</span>
                    <button type="button" className="grid h-9 w-9 place-items-center rounded-full hover:bg-black/10 disabled:opacity-40" disabled={n >= 999} onClick={() => setQty(l, n + 1)} aria-label={t('More')}><Plus className="w-3.5 h-3.5" /></button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {missing?.length > 0 && (
          <p className="border-t border-ion-line px-2 pb-1 pt-2.5 text-xs text-ion-grey">{t('Not sold here:')} {missing.join(', ')}</p>
        )}
      </Card>

      {notice && <Alert tone="warning">{notice}</Alert>}

      {/* The total and Continue sit in a bar on the bottom edge of the screen,
          always in reach while the buyer scrolls the items. */}
      {/* One slim floating bar: what's in the hamper on the left, Continue on
          the right. Grey and inert until the hamper can be ordered. */}
      <div className="fixed inset-x-0 bottom-0 z-20 px-3 pb-3">
        {short > 0 && count > 0 && (
          <p className="mx-auto mb-1.5 w-fit max-w-md rounded-full bg-amber-50 px-3 py-1 text-center text-[11px] font-semibold text-amber-800 shadow-sm ring-1 ring-amber-200">
            {t('Add {more} more (min {min})', { more: rupiah(short), min: rupiah(minBasket) })}
          </p>
        )}
        <button type="button" onClick={onNext} disabled={count === 0 || short > 0}
          className="relative mx-auto flex h-12 w-full max-w-md items-center gap-3 overflow-hidden rounded-2xl bg-ion-navy pl-4 pr-3 text-white shadow-[0_12px_28px_rgba(26,43,76,0.28)] transition-colors hover:bg-ion-ink disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none">
          {minBasket > 0 && short > 0 && count > 0 && (
            <span className="absolute inset-y-0 left-0 bg-white/10" style={{ width: `${progress}%` }} />
          )}
          <span className="relative min-w-0 flex-1 truncate text-left text-[13px]">
            {count === 0
              ? <span className="font-semibold">{t('Add items to your hamper')}</span>
              : <><span className="font-bold">{rupiah(subtotal)}</span><span className="text-white/70"> · {count === 1 ? t('1 item') : t('{n} items', { n: count })}</span></>}
          </span>
          <span className="relative flex shrink-0 items-center gap-1 text-sm font-bold">
            {t('Continue')} <ChevronRight className="w-4 h-4" />
          </span>
        </button>
      </div>
    </div>
  );
}

/* ─────────────────────────── step 2: fulfillment ─────────────────────────── */

// fulfilKey identifies a set of step-2 answers, so going back and forth
// without changes doesn't send checkout again.
const fulfilKey = (txn, f) => JSON.stringify([txn, f.mode, f.address.trim(), f.postal.trim(), f.pointId, f.name.trim(), f.phone.trim()]);

// Fulfillment: delivered to an address, or picked up at a collection
// centre; plus who the order is for. Sends checkout (Beckn init).
function Fulfillment({ getQuote, deliveryOk, pickupPoints, initial, checkout, onBack, onExpired, onDone }) {
  const { t } = useI18n();
  const [form, setForm] = useState(() => {
    if (initial) return initial;
    const saved = readJSON(localStorage, BUYER_KEY) || {};
    return {
      mode: deliveryOk ? DELIVERY : PICKUP, address: saved.address || '', postal: saved.postal || '', pointId: '',
      name: saved.name || '', phone: saved.phone || '',
    };
  });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null); // { err, hamper: the quote failed, so the hamper must change }
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  // The collection centres arrive with the page's settings: the first is
  // chosen until the buyer picks one.
  const pointId = form.pointId || pickupPoints[0]?.id || '';

  const submit = async e => {
    e.preventDefault();
    const errs = {};
    if (form.mode === DELIVERY && !form.address.trim()) errs.address = t('Enter the delivery address');
    if (form.mode === DELIVERY && !/^\d{5}$/.test(form.postal.trim())) errs.postal = t('Enter the 5-digit postal code');
    if (form.mode === PICKUP && !pointId) errs.point = t('Choose a collection center');
    if (!form.name.trim()) errs.name = t('Enter your name');
    if (!/^(\+62|62|0)8[\d\s-]{7,15}$/.test(form.phone.trim())) errs.phone = t('Enter an Indonesian mobile number, e.g. 0812 3456 7890');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const answers = { ...form, pointId };
    writeJSON(localStorage, BUYER_KEY, { name: form.name.trim(), phone: form.phone.trim(), address: form.address.trim(), postal: form.postal.trim() });

    setBusy(true);
    setFailure(null);
    // The merchant's price for this hamper delivered here (or picked up there).
    let q;
    try {
      q = await getQuote(answers.mode === DELIVERY
        ? { mode: DELIVERY, postal_code: answers.postal.trim() }
        : { mode: PICKUP, pickup_point_id: pointId });
    } catch (err) {
      setFailure({ err, hamper: true });
      setBusy(false);
      return;
    }
    const key = fulfilKey(q.quote.transaction_id, answers);
    if (checkout?.key === key) { setBusy(false); onDone(answers, checkout, q.quote); return; }
    try {
      const r = await qrApi.checkout({
        transaction_id: q.quote.transaction_id, fulfillment_mode: answers.mode,
        unit_label: answers.mode === DELIVERY ? answers.address.trim() : '',
        postal_code: answers.mode === DELIVERY ? answers.postal.trim() : '',
        pickup_point_id: answers.mode === PICKUP ? pointId : '',
        buyer_name: answers.name.trim(), buyer_phone: answers.phone.trim(),
      }, q.guestToken);
      onDone(answers, { key, pricing: r.pricing }, q.quote);
    } catch (err) {
      if (err.code === 'QUOTE_CHANGED' && err.data) onDone(answers, { key, pricing: err.data.pricing, previous: err.data.previous_total }, q.quote);
      else if (err.code === 'INVALID_PHONE') setErrors({ phone: err.message });
      else if (err.code === 'UNIT_REQUIRED' || err.code === 'INVALID_UNIT') setErrors({ address: err.message });
      else if (err.code === 'INVALID_POSTAL_CODE') setErrors({ postal: err.message });
      else if (err.code === 'PICKUP_POINT_REQUIRED') setErrors({ point: err.message });
      else setFailure({ err, hamper: err.code === 'QUOTE_UNAVAILABLE' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <StepTitle title={t('How do you want it?')} sub={t('Delivered to you, or ready at an airport collection center.')}
        onBack={onBack} backLabel={t('Edit hamper')} />

      <div className="grid grid-cols-2 gap-2.5">
        <ModeCard active={form.mode === DELIVERY} disabled={!deliveryOk} onClick={() => set('mode', DELIVERY)}
          icon={<Truck className="w-5 h-5" />} title={t('Deliver')} detail={deliveryOk ? t('To an address') : t('Not offered')} />
        <ModeCard active={form.mode === PICKUP} disabled={pickupPoints.length === 0} onClick={() => set('mode', PICKUP)}
          icon={<Plane className="w-5 h-5" />} title={t('Pick up')} detail={t('At the airport')} />
      </div>

      {form.mode === DELIVERY ? (
        <Card>
          <div className="space-y-3">
            <Field label={t('Delivery address')} htmlFor="address" error={errors.address}
              hint={t('Street, number, building or room, and the area or city.')}>
              <textarea id="address" rows={3} autoComplete="street-address" className={cx(inputClass(errors.address), 'resize-none')} value={form.address} maxLength={190}
                onChange={e => set('address', e.target.value)} placeholder="Jl. Margonda Raya No. 12, Kos Melati kamar 12, Depok" />
            </Field>
            <Field label={t('Postal code')} htmlFor="postal" error={errors.postal} className="max-w-[10rem]">
              <input id="postal" inputMode="numeric" autoComplete="postal-code" maxLength={5} className={inputClass(errors.postal)} value={form.postal}
                onChange={e => set('postal', e.target.value.replace(/\D/g, ''))} placeholder="16424" />
            </Field>
          </div>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {pickupPoints.map(p => {
            const active = pointId === p.id;
            return (
              <button key={p.id} type="button" onClick={() => set('pointId', p.id)} aria-pressed={active}
                className={cx('flex w-full gap-3 rounded-3xl border bg-white p-4 text-left transition-all',
                  active ? 'border-ion-green shadow-[inset_0_0_0_1px_#00A651,0_10px_30px_rgba(0,166,81,0.10)]' : 'border-ion-line hover:border-ion-green/50')}>
                <span className={cx('grid h-11 w-11 shrink-0 place-items-center rounded-2xl transition-colors', active ? 'bg-ion-green text-white' : 'bg-ion-mist text-ion-navy')}>
                  <Plane className="w-5 h-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-ion-navy">{p.name}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-ion-grey">{p.address}, {p.city} {p.postal_code}</span>
                  <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-ion-mist px-2 py-0.5 text-[11px] font-semibold text-ion-navy"><Clock className="w-3 h-3" /> {p.hours}</span>
                </span>
                <span className={cx('mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2', active ? 'border-ion-green' : 'border-ion-line')}>
                  {active && <span className="h-2.5 w-2.5 rounded-full bg-ion-green" />}
                </span>
              </button>
            );
          })}
          {errors.point && <p className="px-1 text-xs font-semibold text-rose-600">{errors.point}</p>}
        </div>
      )}

      <Card title={t('Your details')}>
        <div className="space-y-3">
          <Field label={t('Your name')} htmlFor="name" error={errors.name}>
            <input id="name" autoComplete="name" className={inputClass(errors.name)} value={form.name} maxLength={100} onChange={e => set('name', e.target.value)} />
          </Field>
          <Field label={t('WhatsApp / phone')} htmlFor="phone" error={errors.phone}>
            <input id="phone" type="tel" autoComplete="tel" inputMode="tel" className={inputClass(errors.phone)} value={form.phone} onChange={e => set('phone', e.target.value)} placeholder="0812 3456 7890" />
          </Field>
        </div>
      </Card>

      {failure && (
        <Alert tone="error" title={failure.hamper ? t('The merchant couldn\'t take this hamper') : t('Checkout failed')}>
          <p>{failure.err.message}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            {failure.hamper && <Button size="sm" variant="secondary" onClick={onBack}>{t('Edit hamper')}</Button>}
            {['INVALID_GUEST_TOKEN', 'ORDER_NOT_FOUND', 'INVALID_STATE', 'CANDIDATE_EXPIRED'].includes(failure.err.code) && (
              <Button size="sm" variant="secondary" onClick={onExpired}>{t('Start over')}</Button>
            )}
          </div>
        </Alert>
      )}

      <Button type="submit" size="lg" className="w-full" busy={busy}>
        {busy ? t('Confirming…') : <>{t('Continue to payment')} <ChevronRight className="w-4 h-4" /></>}
      </Button>
    </form>
  );
}

function ModeCard({ active, disabled, onClick, icon, title, detail }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-pressed={active}
      className={cx('flex flex-col items-start gap-2 rounded-3xl border bg-white p-4 text-left transition-all disabled:cursor-not-allowed disabled:opacity-40',
        active ? 'border-ion-green shadow-[inset_0_0_0_1px_#00A651,0_10px_30px_rgba(0,166,81,0.10)]' : 'border-ion-line hover:border-ion-green/50')}>
      <span className={cx('grid h-10 w-10 place-items-center rounded-2xl transition-colors', active ? 'bg-ion-green text-white' : 'bg-ion-mist text-ion-navy')}>{icon}</span>
      <span>
        <span className="block text-sm font-bold text-ion-navy">{title}</span>
        <span className="block text-xs text-ion-grey">{detail}</span>
      </span>
    </button>
  );
}

/* ─────────────────────────── step 3: pay now ─────────────────────────────── */

function PriceRows({ pricing, pickup }) {
  const { t } = useI18n();
  return (
    <dl className="space-y-1.5 text-sm">
      <Row label={t('Items')} value={rupiah(pricing.items_subtotal)} />
      {pricing.tax > 0 && <Row label={t('Tax')} value={rupiah(pricing.tax)} />}
      {pickup ? <Row label={t('Pickup')} value={t('Free')} />
        : pricing.delivery_fee > 0 && <Row label={t('Delivery fee')} value={rupiah(pricing.delivery_fee)} />}
      <div className="flex items-baseline justify-between border-t border-dashed border-ion-line pt-2.5">
        <dt className="font-bold text-ion-navy">{t('Total')}</dt><dd className="text-xl font-bold text-ion-navy">{rupiah(pricing.grand_total)}</dd>
      </div>
    </dl>
  );
}

const Row = ({ label, value }) => (
  <div className="flex justify-between text-ion-grey"><dt>{label}</dt><dd className="text-ion-navy">{value}</dd></div>
);

// PayNow: the whole order (hamper, how it gets to the buyer, the merchant's
// total) and one button to pay and place it.
function PayNow({ quote, checkout, fulfil, point, demo, onBack, onNext }) {
  const { t } = useI18n();
  const total = checkout.pricing.grand_total;
  const pickup = fulfil.mode === PICKUP;

  return (
    <div className="space-y-3">
      <StepTitle title={t('Review and pay')} sub={t('Check your order, then pay to place it.')} onBack={onBack} backLabel={t('Change')} />

      {checkout.previous != null && (
        <Alert tone="warning" title={t('The merchant updated the total')}>
          <p>{t('Was {a}, now {b}.', { a: rupiah(checkout.previous), b: rupiah(total) })}</p>
        </Alert>
      )}

      <Card>
        <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.12em] text-ion-grey"><Gift className="w-3.5 h-3.5" /> {t('Your hamper from {m}', { m: quote.merchant.provider_name })}</p>
        <ul className="mt-3 space-y-2.5">
          {quote.lines.map(l => (
            <li key={l.packet_item_id + l.name} className="flex items-center gap-3 text-sm">
              <Thumb src={l.image} size="h-11 w-11" />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 font-semibold leading-snug text-ion-navy">{l.name}</p>
                <p className="text-xs text-ion-grey">{rupiah(l.unit_price)} × {l.quantity}</p>
              </div>
              <p className="shrink-0 font-semibold text-ion-navy">{rupiah(l.subtotal)}</p>
            </li>
          ))}
        </ul>
        <div className="mt-4"><PriceRows pricing={checkout.pricing} pickup={pickup} /></div>
      </Card>

      <Card>
        <div className="space-y-3 text-sm">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ion-green-soft text-ion-green">{pickup ? <Plane className="w-4 h-4" /> : <Truck className="w-4 h-4" />}</span>
            <div className="min-w-0">
              <p className="text-xs font-bold text-ion-grey">{pickup ? t('Pick up at') : t('Deliver to')}</p>
              <p className="font-semibold text-ion-navy">{pickup ? point?.name : fulfil.address}</p>
              {pickup && point && <p className="text-xs text-ion-grey">{point.address}, {point.city} · {point.hours}</p>}
            </div>
          </div>
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ion-mist text-ion-navy"><User className="w-4 h-4" /></span>
            <div className="min-w-0">
              <p className="text-xs font-bold text-ion-grey">{t('Contact')}</p>
              <p className="font-semibold text-ion-navy">{fulfil.name} · {fulfil.phone}</p>
            </div>
          </div>
        </div>
      </Card>

      <Button variant="pay" size="lg" className="w-full" onClick={onNext}>
        {t('Pay now · {total}', { total: rupiah(total) })}
      </Button>
      <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-ion-grey">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-ion-green" />
        {demo ? t('Demo: nothing is sent to the merchant and no money is taken') : t('Pay with QRIS or a bank virtual account')}
      </p>
    </div>
  );
}

/* ─────────────────────────── step 3: payment (simulated) ─────────────────── */

// The banks a virtual account can be paid at: DOKU's method name (sent with
// the order) and the bank's VA prefix shown before the number.
const VA_BANKS = [
  { id: 'VIRTUAL_ACCOUNT_BCA', name: 'BCA', prefix: '39358' },
  { id: 'VIRTUAL_ACCOUNT_BANK_MANDIRI', name: 'Mandiri', prefix: '89508' },
  { id: 'VIRTUAL_ACCOUNT_BNI', name: 'BNI', prefix: '8578' },
  { id: 'VIRTUAL_ACCOUNT_BRI', name: 'BRI', prefix: '13925' },
];
const PAY_WINDOW = 15 * 60; // seconds a QRIS code or VA number stays valid

// seeded returns a small random generator fixed by a string (the
// transaction id), so an order always shows the same QR and VA number.
function seeded(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return () => {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    return (h >>> 0) / 4294967296;
  };
}
const digits = (rand, n) => Array.from({ length: n }, () => Math.floor(rand() * 10)).join('');

// DemoQris: a QR-code-looking picture for the demo (it encodes nothing).
function DemoQris({ seed }) {
  const n = 29;
  const rand = seeded(seed);
  const finder = (x, y) => {
    for (const [cx, cy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      const dx = x - cx, dy = y - cy;
      if (dx >= -1 && dx <= 7 && dy >= -1 && dy <= 7) {
        if (dx < 0 || dy < 0 || dx > 6 || dy > 6) return false;
        return dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4);
      }
    }
    return null;
  };
  const cells = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const f = finder(x, y);
      const logo = x >= 11 && x <= 17 && y >= 12 && y <= 16;
      const on = f !== null ? f : !logo && rand() < 0.5;
      if (on) cells.push(<rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" />);
    }
  }
  return (
    <svg viewBox={`-2 -2 ${n + 4} ${n + 4}`} className="h-full w-full" role="img" aria-label="QRIS">
      <rect x="-2" y="-2" width={n + 4} height={n + 4} fill="#fff" />
      <g fill="#0B1426">{cells}</g>
      <rect x="11" y="12" width="7" height="5" rx="1" fill="#fff" />
      <text x="14.5" y="15.4" textAnchor="middle" fontSize="2.6" fontWeight="800" fill="#E4002B" fontFamily="Arial, sans-serif">QRIS</text>
    </svg>
  );
}

// Payment: the buyer pays here, on this page (no payment gateway): a QRIS
// code or a bank virtual account for the order total, valid for 15 minutes.
// "Simulate payment" stands in for the buyer paying: it places the order
// (Beckn confirm) with the chosen method, then shows the order.
function Payment({ amount, merchantName, transactionId, demo, onBack, onCancel, onPay, onDone }) {
  const { t } = useI18n();
  const [method, setMethod] = useState('QRIS'); // QRIS | VA
  const [bank, setBank] = useState(VA_BANKS[0].id);
  const [left, setLeft] = useState(PAY_WINDOW);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);

  // An expired code is simply replaced by a fresh one (a new window).
  useEffect(() => {
    const id = setInterval(() => setLeft(s => (s > 1 ? s - 1 : PAY_WINDOW)), 1000);
    return () => clearInterval(id);
  }, []);

  const rand = seeded(transactionId);
  const nmid = `ID${digits(rand, 13)}`;
  const vaTail = digits(rand, 11);
  const chosenBank = VA_BANKS.find(b => b.id === bank);
  const vaNumber = (chosenBank.prefix + vaTail).slice(0, 16);
  const mmss = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
  const methodLabel = method === 'QRIS' ? 'QRIS' : t('{bank} virtual account', { bank: chosenBank.name });

  const copy = () => {
    try { navigator.clipboard?.writeText(vaNumber); } catch { /* clipboard blocked */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const simulate = async () => {
    setBusy(true);
    setError(null);
    try {
      await onPay(amount, method === 'QRIS' ? 'QRIS' : bank);
      setPaid(true);
      setTimeout(onDone, 1600); // a moment on "Payment received", then the order
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (paid) {
    return (
      <CenterMessage tone="green" icon={<CheckCircle2 className="w-7 h-7" />} title={t('Payment received')}
        body={t('{amount} via {method}. Sending your order to {m}…', { amount: rupiah(amount), method: methodLabel, m: merchantName })}>
        <Spinner className="w-5 h-5 text-ion-green" />
      </CenterMessage>
    );
  }

  return (
    <div className="space-y-3">
      <StepTitle title={t('Payment')} sub={t('Pay with QRIS or a bank virtual account.')} onBack={onBack} backLabel={t('Back')} />

      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-ion-line/60 p-1">
        {[['QRIS', <QrCode key="q" className="w-4 h-4" />, 'QRIS'], ['VA', <Landmark key="v" className="w-4 h-4" />, t('Virtual account')]].map(([id, icon, label]) => (
          <button key={id} type="button" onClick={() => setMethod(id)} aria-pressed={method === id}
            className={cx('flex h-10 items-center justify-center gap-1.5 rounded-xl text-sm font-bold transition-all',
              method === id ? 'bg-white text-ion-navy shadow-[0_2px_8px_rgba(26,43,76,0.12)]' : 'text-ion-grey hover:text-ion-navy')}>
            {icon} {label}
          </button>
        ))}
      </div>

      <Card>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-ion-grey">{t('Total to pay')}</p>
            <p className="text-2xl font-bold text-ion-navy">{rupiah(amount)}</p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold tabular-nums text-amber-700">
            <Clock className="w-3.5 h-3.5" /> {mmss}
          </span>
        </div>

        {method === 'QRIS' ? (
          <div className="mt-4 flex flex-col items-center text-center">
            <p className="text-sm font-bold text-ion-navy">{merchantName}</p>
            <p className="text-[11px] text-ion-grey">NMID {nmid}</p>
            <div className="mt-3 aspect-square w-52 rounded-2xl border border-ion-line p-2">
              <DemoQris seed={transactionId} />
            </div>
            <p className="mt-3 text-xs text-ion-grey">{t('Scan with any banking or e-wallet app.')}</p>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-4 gap-2">
              {VA_BANKS.map(b => (
                <button key={b.id} type="button" onClick={() => setBank(b.id)} aria-pressed={bank === b.id}
                  className={cx('h-10 rounded-xl border text-sm font-bold transition-all',
                    bank === b.id ? 'border-ion-green bg-ion-green-soft text-ion-green-dark' : 'border-ion-line bg-white text-ion-navy hover:border-ion-green/50')}>
                  {b.name}
                </button>
              ))}
            </div>
            <div className="rounded-2xl bg-ion-mist p-3">
              <p className="text-xs font-bold text-ion-grey">{t('{bank} virtual account number', { bank: chosenBank.name })}</p>
              <div className="mt-1 flex items-center justify-between gap-2">
                <p className="font-mono text-lg font-bold tracking-wider text-ion-navy">{vaNumber.replace(/(\d{4})(?=\d)/g, '$1 ')}</p>
                <button type="button" onClick={copy} title={t('Copy')} aria-label={t('Copy')}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ion-grey transition-colors hover:bg-white hover:text-ion-navy">
                  {copied ? <Check className="w-4 h-4 text-ion-green" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
              <p className="mt-1 text-xs text-ion-grey">{t('Account name: {m}', { m: merchantName })}</p>
            </div>
            <p className="text-xs text-ion-grey">{t('Pay from {bank} mobile banking, internet banking or an ATM.', { bank: chosenBank.name })}</p>
          </div>
        )}

        <p className="mt-4 flex items-center justify-center gap-2 border-t border-dashed border-ion-line pt-3 text-xs font-semibold text-ion-grey">
          <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" /><span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" /></span>
          {t('Waiting for payment…')}
        </p>
      </Card>

      {error && (
        <Alert tone="error" title={t('Couldn\'t place the order')}>
          <p>{error.message}</p>
          {['QUOTE_UNAVAILABLE', 'INVALID_GUEST_TOKEN', 'ORDER_NOT_FOUND', 'INVALID_STATE'].includes(error.code) && (
            <Button size="sm" variant="secondary" onClick={onCancel}>{t('Start over')}</Button>
          )}
        </Alert>
      )}

      <Button variant="pay" size="lg" className="w-full" busy={busy} onClick={simulate}>
        {busy ? t('Confirming…') : <><CheckCircle2 className="w-4 h-4" /> {t('Simulate payment')}</>}
      </Button>
      <p className="text-center text-[11px] text-ion-grey">
        {demo ? t('Demo: nothing is sent to the merchant and no money is taken') : t('Demo payment: no money is taken')}
      </p>
      {!onBack && <Button variant="ghost" className="w-full" onClick={onCancel}>{t('Cancel and start over')}</Button>}
    </div>
  );
}

/* ─────────────────────────── order tracking ──────────────────────────────── */

const FULFILMENT_LABELS = {
  PENDING: 'Waiting for the merchant', PACKED: 'Packed', DISPATCHED: 'On the way', SHIPPED: 'On the way',
  OUT_FOR_DELIVERY: 'Out for delivery', IN_TRANSIT: 'On the way', DELIVERED: 'Delivered', COMPLETED: 'Delivered',
};

function OrderTracking({ transactionId, guestToken, onNew }) {
  const { t } = useI18n();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => qrApi.order(transactionId, guestToken).then(o => { setOrder(o); setError(null); }).catch(setError), [transactionId, guestToken]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) load(); }, 5000);
    // Back on this tab: refresh at once.
    const onVisible = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [load]);

  if (!order) return error ? <Alert tone="error">{error.message}</Alert> : <Card><div className="flex justify-center py-8 text-ion-green"><Spinner /></div></Card>;

  const pickup = order.fulfillment_mode === PICKUP;
  const confirmed = order.state === 'CONFIRMED' || ['CONFIRMED', 'COMPLETE', 'STATUS_SENT', 'UPDATE_SENT', 'CANCEL_SENT', 'RATE_SENT', 'SUPPORT_SENT'].includes(order.transaction_status);
  const cancelled = order.transaction_status === 'CANCELLED';
  const delivered = ['DELIVERED', 'COMPLETED'].includes(order.fulfillment_status) || order.transaction_status === 'COMPLETE';
  const failed = order.state === 'FAILED';
  const steps = [
    { label: t('Order placed'), done: true },
    { label: t('Confirmed by {m}', { m: order.provider_name }), done: confirmed },
    { label: order.fulfillment_status && !['PENDING'].includes(order.fulfillment_status) ? t(FULFILMENT_LABELS[order.fulfillment_status] || order.fulfillment_status) : t('Being prepared'), done: confirmed && !!order.fulfillment_status && order.fulfillment_status !== 'PENDING' },
    { label: pickup ? t('Ready for pickup') : t('Delivered'), done: delivered },
  ];

  return (
    <div className="space-y-4">
      <CenterMessage tone={failed ? 'rose' : cancelled ? 'amber' : 'green'}
        icon={failed || cancelled ? <AlertCircle className="w-7 h-7" /> : <PackageCheck className="w-7 h-7" />}
        title={failed ? t('We couldn\'t place your order') : cancelled ? t('Order cancelled') : confirmed ? t('Order confirmed!') : t('Order placed')}
        body={failed ? t('The merchant didn\'t accept it. Please try again.') : confirmed ? t('{m} is preparing your hamper.', { m: order.provider_name }) : t('Sending your order to {m}…', { m: order.provider_name })}>
        {!failed && !cancelled && (
          <ol className="mt-2 w-full space-y-3 text-left">
            {steps.map((s, i) => (
              <li key={i} className="flex items-center gap-3 text-sm">
                <span className={cx('grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold', s.done ? 'bg-ion-green text-white' : 'bg-ion-mist text-ion-grey')}>
                  {s.done ? <CheckCircle2 className="w-4 h-4" /> : i + 1}
                </span>
                <span className={s.done ? 'font-semibold text-ion-navy' : 'text-ion-grey'}>{s.label}</span>
              </li>
            ))}
          </ol>
        )}
        {order.last_error && <p className="w-full rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{order.last_error}</p>}
      </CenterMessage>

      <Card title={t('Order details')}>
        <ul className="space-y-1.5 text-sm">
          {order.lines.map(l => (
            <li key={l.packet_item_id + l.name} className="flex items-start justify-between gap-3 text-ion-grey"><span className="min-w-0">{l.name} ×{l.quantity}</span><span className="shrink-0 whitespace-nowrap text-ion-navy">{rupiah(l.subtotal)}</span></li>
          ))}
        </ul>
        <div className="mt-3 flex justify-between border-t border-dashed border-ion-line pt-2.5 font-bold text-ion-navy"><span>{t('Total')}</span><span>{rupiah(order.total)}</span></div>
        <dl className="mt-4 space-y-1.5 text-xs text-ion-grey">
          <div className="flex items-start gap-2">{pickup ? <Plane className="mt-px w-3.5 h-3.5 shrink-0" /> : <MapPin className="mt-px w-3.5 h-3.5 shrink-0" />}
            <span className="min-w-0">{pickup ? t('Pick up at {p}', { p: order.unit_label || order.provider_name }) : [order.unit_label, order.node.location_label].filter(Boolean).join(', ')}</span></div>
          <div className="flex items-start gap-2"><Receipt className="mt-px w-3.5 h-3.5 shrink-0" /><span className="min-w-0 break-all font-mono">{order.transaction_id}</span></div>
        </dl>
      </Card>

      {['CONFIRMED', 'CONFIRM_SENT'].includes(order.state) && (
        <OrderActions order={order} transactionId={transactionId} guestToken={guestToken} onUpdate={setOrder} delivered={delivered} cancelled={cancelled} />
      )}

      <div className="flex flex-col gap-2">
        {getToken() && <a href={basePath}><Button variant="secondary" className="w-full">{t('See it in my orders')}</Button></a>}
        <Button variant="ghost" className="w-full" onClick={onNew}>{t('Order this hamper again')}</Button>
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
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const run = async (key, fn, done) => {
    setBusy(key);
    setNote(null);
    try {
      const o = await fn();
      if (!mounted.current) return;
      onUpdate(o);
      setNote({ tone: 'success', text: done });
      setPanel(null);
    } catch (e) {
      if (mounted.current) setNote({ tone: 'error', text: e.message });
    } finally {
      if (mounted.current) setBusy(null);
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
        <div className="mt-4 space-y-3 rounded-2xl bg-ion-mist p-3">
          <Field label={t('Why are you cancelling?')} htmlFor="cancel-reason">
            <select id="cancel-reason" className={inputClass(false)} value={reason} onChange={e => setReason(e.target.value)}>
              {CANCEL_REASONS.map(([code, label]) => <option key={code} value={code}>{t(label)}</option>)}
            </select>
          </Field>
          <p className="text-xs text-ion-grey">{t('The merchant\'s cancellation policy decides; a refund follows if it accepts.')}</p>
          <Button size="sm" variant="danger" busy={busy === 'cancel'}
            onClick={() => run('cancel', () => qrApi.cancel(transactionId, reason, guestToken), sent || t('Cancellation sent to the merchant.'))}>
            {t('Cancel order')}
          </Button>
        </div>
      )}

      {panel === 'rate' && (
        <div className="mt-4 space-y-3 rounded-2xl bg-ion-mist p-3">
          <div className="flex gap-1" role="radiogroup" aria-label={t('Rating')}>
            {[1, 2, 3, 4, 5].map(n => (
              <button key={n} type="button" role="radio" aria-checked={stars === n} onClick={() => setStars(n)} className="p-1" aria-label={`${n}`}>
                <Star className={cx('w-6 h-6', n <= stars ? 'fill-amber-400 text-amber-400' : 'text-slate-300')} />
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
        <div className="mt-4 space-y-3 rounded-2xl bg-ion-mist p-3">
          <textarea rows={3} className={inputClass(false)} value={support} maxLength={500} onChange={e => setSupport(e.target.value)} placeholder={t('What went wrong?')} />
          <Button size="sm" disabled={!support.trim()} busy={busy === 'support'}
            onClick={() => run('support', () => qrApi.support(transactionId, support.trim(), guestToken), sent || t('Sent. The merchant will get back to you.'))}>
            {t('Send to the merchant')}
          </Button>
        </div>
      )}

      {note && <div className="mt-3"><Alert tone={note.tone}>{note.text}</Alert></div>}
      {!note && pending && !demo && <p className="mt-3 text-xs text-ion-grey">{pending}</p>}
    </Card>
  );
}
