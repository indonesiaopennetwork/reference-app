import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2, AlertCircle, RefreshCw, ChevronRight, Star, ArrowLeft, XCircle, LifeBuoy, Clock, Copy, Check, Gift, Store, Truck, Plane, Share2,
} from 'lucide-react';
import { LANGS, useI18n } from '../i18n.jsx';
import { basePath, captureTokenFromUrl, getToken } from '../auth.js';
import { qrApi, QrError } from './api.js';
import { formatDistance, packetCity, rupiah } from './domain.js';
import { Alert, Button, Card, Field, Spinner } from './ui.jsx';
import { cx, inputClass } from './styles.js';
import wonderfulIndonesia from '../assets/wonderful-indonesia.png';

// The page a buyer lands on after scanning a packet QR: qr-service redirects
// {bap-frontend}/?packet_id=…&scan_id=… here. No login needed. It follows
// the ION QR traveller journey: Yours → Receive → Pay → Enjoy.
//   1. Yours   - resolve finds the packet's merchant (or nearby shops for
//                older packets: the buyer picks one); the packet opens with
//                one of each item, and the buyer changes or removes any
//                (min basket) → quote (Beckn select).
//   2. Receive - delivery to an address the buyer types, or pickup at a
//                collection centre (the BAP's pickup_points), plus name
//                and WhatsApp → checkout (Beckn init). Pickup is chosen first.
//   3. Pay     - the order at the merchant's total and a method (QRIS or a
//                bank virtual account), then this page's own payment screen
//                (no DOKU, nothing leaves the page). "Simulate payment"
//                stands in for the buyer paying → place (Beckn confirm).
//   4. Enjoy   - the order, its status and what the buyer can do with it.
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

// Which part of the journey a stage belongs to: 0 Yours, 1 Receive, 2 Pay,
// 3 Enjoy (none: before or outside it).
const PHASE_OF = { pick: 0, choose: 0, fulfil: 1, pay: 2, payment: 2, place: 2, order: 3 };
// Stages whose actions sit in the bar on the screen's bottom edge.
const WITH_FOOTER = new Set(['choose', 'fulfil', 'pay', 'payment', 'place', 'order']);

export default function QrBuyer() {
  const { t } = useI18n();
  // The scanned page is the Wonderful Indonesia app: its name in the tab.
  useEffect(() => {
    const before = document.title;
    document.title = 'Wonderful Indonesia';
    return () => { document.title = before; };
  }, []);
  const [packetId] = useState(packetIdFromUrl);
  const [scanId] = useState(() => new URLSearchParams(window.location.search).get("scan_id") || "");
  // Scan simulator demo (SINGLE): the BAP plays the packet's merchant itself.
  // Only honoured when the BAP enables demos.
  const [demo] = useState(() => (new URLSearchParams(window.location.search).get("demo") || "").toUpperCase());

  const [packet, setPacketState] = useState(null);
  // A fresh tab starts on the packet as soon as it is in; a tab with a
  // checkout first looks the order up (loading).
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
  const [payMethod, setPayMethod] = useState('QRIS'); // QRIS | VA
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
  // packet's items show from the packet itself meanwhile; only an older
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

  // On load: the packet (its items show at once), then resume a checkout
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
  // price (its delivery fee) depends on how the packet gets to the buyer.
  const toFulfillment = () => {
    quoting.current = null;
    setQuote(null);
    setCheckout(null);
    setStage('fulfil');
  };

  // The quote (Beckn select) for the packet and the buyer's fulfillment
  // choice: the merchant prices delivery from the postal code (nothing for a
  // pickup). The same packet and choice reuse the quote already asked for.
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
  const phase = PHASE_OF[stage];
  const pickupPoints = settings?.pickup_points || [];
  // The packet's lines: the merchant's live ones once resolve is in,
  // the packet's own (its picked products and prices) until then.
  const hamperLines = candidate?.lines || (packet?.merchant ? packetLines(packet) : []);
  const city = packetCity(packet);
  const showHero = ['loading', 'resolving', 'pick', 'choose', 'none', 'error'].includes(stage);

  return (
    // qr-scope hands button backgrounds and borders back to the utilities
    // (index.css resets them on every <button>); qr-light is the light theme.
    <div className={cx('qr-scope qr-light min-h-screen bg-white text-ion-ink', WITH_FOOTER.has(stage) ? 'pb-44' : 'pb-6')}>
      <header className="sticky top-0 z-20 border-b border-qr-line bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-[62px] max-w-md items-center gap-2 px-5">
          <a href={basePath} className="shrink-0 no-underline" aria-label="Wonderful Indonesia">
            <img src={wonderfulIndonesia} alt="Wonderful Indonesia" width="138" height="56" className="h-11 w-auto" />
          </a>
          {demo && (
            <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold tracking-wide text-violet-700" title={t('Demo: no real order is placed')}>
              DEMO
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {phase !== undefined && (
              <button type="button" onClick={restart} title={t('Start over')} aria-label={t('Start over')}
                className="grid h-11 w-11 place-items-center rounded-full text-qr-muted transition-colors hover:bg-qr-pick hover:text-ion-navy">
                <RefreshCw className="w-4 h-4" />
              </button>
            )}
            <LangToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-md">
        {phase !== undefined && <Journey phase={phase} />}
        {showHero && <PacketHero packet={packet} city={city} merchantName={merchantName} count={hamperLines.length} />}

        <div key={stage} className="qr-step-in space-y-[14px] px-5 pt-[18px]">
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
              method={payMethod}
              setMethod={setPayMethod}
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
              initialMethod={payMethod}
              demo={Boolean(demo)}
              onBack={stage === 'payment' ? () => setStage('pay') : null}
              onCancel={restart}
              onPay={placeOrder}
              onDone={() => setStage('order')}
            />
          ) : null}
          {stage === 'order' && session && (
            <OrderTracking transactionId={session.transactionId} guestToken={session.guestToken} city={city} packetId={packetId} onNew={restart} />
          )}
        </div>
      </main>
    </div>
  );
}

/* ─────────────────────────── chrome ──────────────────────────────────────── */

// LangToggle: one pill that switches to the other language (EN ⇄ ID).
function LangToggle() {
  const { lang, setLang, t } = useI18n();
  const other = LANGS.find(l => l.code !== lang) || LANGS[0];
  return (
    <button type="button" onClick={() => setLang(other.code)} aria-label={t('Switch language')} title={other.label}
      className="h-11 rounded-full border border-qr-edge bg-white px-[14px] text-sm font-semibold text-ion-navy transition-colors hover:bg-qr-pick">
      {other.short}
    </button>
  );
}

// Journey: the four parts of the journey as bars, done ones green.
function Journey({ phase }) {
  const { t } = useI18n();
  const parts = [t('Yours'), t('Receive'), t('Pay'), t('Enjoy')];
  return (
    <ol className="grid grid-cols-4 gap-1.5 px-5 pt-2.5" aria-label={t('Progress')}>
      {parts.map((label, i) => (
        <li key={label} className="flex flex-col gap-[5px]" aria-current={i === phase ? 'step' : undefined}>
          <span className={cx('h-[3px] rounded-sm transition-colors', i <= phase ? 'bg-qr-green' : 'bg-qr-line')} />
          <span className={cx('text-[11px] font-semibold', i <= phase ? 'text-ion-ink' : 'text-qr-muted')}>{label}</span>
        </li>
      ))}
    </ol>
  );
}

// Landscape: the packet's picture, a volcano over rice terraces under the
// sun; Bali adds its split gate.
function Landscape({ city }) {
  const { t } = useI18n();
  return (
    <svg role="img" aria-label={city ? t('Illustration of {city}', { city }) : t('Illustration of Indonesia')} viewBox="0 0 390 190" className="block h-auto w-full">
      <rect width="390" height="190" fill="#E7F1F4" />
      <circle cx="292" cy="62" r="30" fill="#F2B45A" />
      <path d="M0 118 L86 52 L170 118Z" fill="#8FB3A4" />
      <path d="M58 74 L86 52 L114 74 L100 70 L88 80 L76 68Z" fill="#E7F1F4" />
      <path d="M0 112 C90 90 190 136 390 104 V190 H0Z" fill="#6E9E7A" />
      <path d="M0 132 C90 110 190 156 390 124 V190 H0Z" fill="#57895F" />
      <path d="M0 152 C90 130 190 176 390 144 V190 H0Z" fill="#447349" />
      <path d="M0 172 C90 150 190 196 390 164 V190 H0Z" fill="#335C39" />
      {city === 'Bali' && (
        <>
          <path transform="translate(232 44)" d="M0 120 V16 L8 16 L8 34 L18 34 L18 56 L26 56 L26 80 L34 80 L34 120Z" fill="#1A2B4C" />
          <path transform="translate(318 44) scale(-1 1)" d="M0 120 V16 L8 16 L8 34 L18 34 L18 56 L26 56 L26 80 L34 80 L34 120Z" fill="#1A2B4C" />
        </>
      )}
    </svg>
  );
}

// PacketHero: the packet's picture, where it is from, its name and merchant.
function PacketHero({ packet, city, merchantName, count }) {
  const { t } = useI18n();
  if (!packet) return <div className="h-[190px] animate-pulse bg-qr-pick" />;
  return (
    <section>
      <div className="mt-2.5"><Landscape city={city} /></div>
      <div className="space-y-3 px-5 pt-[18px]">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-qr-green">
          Oleh-oleh Indonesia{city ? ` · ${city}` : ''}
        </p>
        <h1 className="qr-display text-[32px] text-ion-ink">{packet.title}</h1>
        {count > 0 && (
          <p className="text-[13px] leading-[1.45] text-qr-muted">
            {count === 1 ? t('A local favourite, ready to take home.') : t('{n} local favourites, ready to take home. Keep what you like.', { n: count })}
          </p>
        )}
        {merchantName && (
          <p className="flex items-center gap-1.5 text-[13px] text-qr-muted">
            <Store className="w-4 h-4 shrink-0 text-qr-green" /> {t('From {m}', { m: merchantName })}
          </p>
        )}
        {packet.status && packet.status !== 'ACTIVE' && (
          <p role="alert" className="rounded-[10px] bg-[#FFF4E5] px-3 py-2.5 text-[13px] text-[#7C3A00]">{t('This packet is not taking orders right now.')}</p>
        )}
      </div>
    </section>
  );
}

// Footer: a step's actions, in a bar on the screen's bottom edge so they
// stay in reach while the buyer scrolls.
function Footer({ children }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-qr-line bg-white">
      <div className="mx-auto flex max-w-md flex-col gap-2 px-5 pb-[18px] pt-3">{children}</div>
    </div>
  );
}

// FooterNote: the small line under a footer's buttons.
const FooterNote = ({ children }) => <p className="text-center text-[11px] leading-[1.45] text-qr-muted">{children}</p>;

function Progress({ title, lines }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setI(n => Math.min(n + 1, lines.length - 1)), 2500);
    return () => clearInterval(id);
  }, [lines.length]);
  return (
    <Card>
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-full bg-qr-green-soft text-qr-green"><Spinner className="w-7 h-7" /></span>
        <p className="text-base font-semibold text-ion-ink">{title}</p>
        <ul className="w-full max-w-xs space-y-2 text-left text-sm">
          {lines.map((l, n) => (
            <li key={l} className={cx('flex items-start gap-2.5', n < i ? 'text-qr-green' : n === i ? 'text-ion-ink' : 'text-qr-faint')}>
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
      <div className="h-6 w-48 animate-pulse rounded-full bg-qr-pick" />
      {[0, 1].map(i => <div key={i} className="h-20 animate-pulse rounded-2xl bg-qr-pick" />)}
    </div>
  );
}

// CenterMessage: an icon, a light headline and a line, for the dead ends.
function CenterMessage({ icon, tone = 'grey', title, body, children }) {
  const tones = { grey: 'bg-qr-pick text-qr-muted', rose: 'bg-rose-50 text-rose-600', amber: 'bg-[#FFF4E5] text-[#B45309]', green: 'bg-qr-green-soft text-qr-green' };
  return (
    <div className="flex flex-col items-center gap-3.5 py-6 text-center">
      <span className={cx('grid h-14 w-14 place-items-center rounded-full', tones[tone])}>{icon}</span>
      <h2 className="qr-display text-[28px] text-ion-ink">{title}</h2>
      {body && <p className="max-w-sm text-sm leading-[1.45] text-qr-muted">{body}</p>}
      {children}
    </div>
  );
}

function ErrorScreen({ error, onRetry }) {
  const { t } = useI18n();
  const inactive = error?.code === 'PACKET_NOT_ACTIVE';
  const notFound = error?.code === 'PACKET_NOT_FOUND';
  if (inactive) {
    return (
      <CenterMessage icon={<Clock className="w-7 h-7" />} tone="amber" title={t('This packet is taking a break')}
        body={t('The creator has paused it. Your QR still works, and nothing needs reprinting. Please check again later or ask at reception.')}>
        <Button variant="secondary" onClick={onRetry}><RefreshCw className="w-4 h-4" /> {t('Check again')}</Button>
      </CenterMessage>
    );
  }
  return (
    <CenterMessage icon={<AlertCircle className="w-7 h-7" />} tone="rose"
      title={notFound ? t('Unknown QR code') : t('Something went wrong')} body={error?.message}>
      <div className="flex flex-wrap justify-center gap-2">
        {!notFound && <Button onClick={onRetry}><RefreshCw className="w-4 h-4" /> {t('Try again')}</Button>}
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
        <p className="text-sm text-qr-muted">{t('Not available:')} <b className="text-ion-ink">{resolved.missing_items.join(', ')}</b></p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={onRetry}><RefreshCw className="w-4 h-4" /> {t('Check again')}</Button>
        <a href={basePath}><Button variant="secondary">{t('Browse the shop')}</Button></a>
      </div>
    </CenterMessage>
  );
}

// StepTitle opens a step: its light headline, a line, and a way back.
function StepTitle({ title, sub, onBack, backLabel }) {
  return (
    <div>
      {onBack && (
        <button type="button" onClick={onBack} className="-ml-2 mb-1 flex h-11 items-center gap-1 rounded-full px-2 text-[13px] font-semibold text-qr-muted hover:text-ion-navy">
          <ArrowLeft className="w-4 h-4" /> {backLabel}
        </button>
      )}
      <h1 className="qr-display text-[28px] text-ion-ink">{title}</h1>
      {sub && <p className="mt-2 text-[13px] leading-[1.45] text-qr-muted">{sub}</p>}
    </div>
  );
}

// Thumb: a product picture, or a soft placeholder.
function Thumb({ src, size = 'h-16 w-16' }) {
  return src
    ? <img src={src} alt="" referrerPolicy="no-referrer" className={cx(size, 'shrink-0 rounded-xl bg-qr-pick object-cover')} />
    : <div className={cx(size, 'grid shrink-0 place-items-center rounded-xl bg-[#F1F5F9] text-qr-muted')}><Gift className="w-5 h-5" /></div>;
}

// Choice: a selectable card (delivery or pickup, a payment method): a 2px
// navy edge on a soft fill when chosen.
function Choice({ active, disabled, onClick, className, children }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-pressed={active}
      className={cx('rounded-[14px] p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        active ? 'border-2 border-ion-navy bg-qr-pick' : 'border border-qr-edge bg-white hover:bg-qr-pick/60', className)}>
      {children}
    </button>
  );
}

/* ─────────────────────────── merchant picker ─────────────────────────────── */

function PickMerchant({ resolved, notice, onPick }) {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-base font-bold text-ion-ink">{t('Choose a merchant')}</h2>
        <p className="mt-1 text-[13px] text-qr-muted">{t('{n} shops have these items. Most items first.', { n: resolved.candidates.length })}</p>
      </div>
      {resolved.missing_items?.length > 0 && <p className="text-xs text-[#7C3A00]">{t('No shop sells:')} {resolved.missing_items.join(', ')}</p>}
      {notice && <Alert tone="warning">{notice}</Alert>}
      {resolved.candidates.map(c => (
        <button key={c.candidate_id} type="button" onClick={() => onPick(c)}
          className="w-full rounded-2xl border border-qr-line bg-white p-[14px] text-left transition-colors hover:border-ion-navy">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-qr-green-soft text-qr-green"><Store className="w-5 h-5" /></div>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 font-semibold leading-snug text-ion-ink">{c.provider_name}</p>
              {c.address && <p className="truncate text-xs text-qr-muted">{c.address}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <p className="whitespace-nowrap font-semibold text-ion-ink">{rupiah(c.estimated_subtotal)}</p>
              <ChevronRight className="w-4 h-4 text-qr-muted" />
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {c.recommended && (
              <span className="inline-flex items-center gap-1 rounded-full bg-qr-green-soft px-2 py-0.5 text-[11px] font-bold text-qr-green-dark"><Star className="w-3 h-3" /> {t('Best match')}</span>
            )}
            {c.items_covered >= c.items_total ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-qr-pick px-2 py-0.5 text-[11px] font-semibold text-ion-navy">
                <CheckCircle2 className="w-3 h-3 text-qr-green" /> {c.items_total === 1 ? t('Has the item') : t('All {n} items', { n: c.items_total })}
              </span>
            ) : (
              <span className="rounded-full bg-[#FFF4E5] px-2 py-0.5 text-[11px] font-semibold text-[#7C3A00]">{t('{c} of {n} items', { c: c.items_covered, n: c.items_total })}</span>
            )}
          </div>
        </button>
      ))}
    </div>
  );
}

/* ─────────────────────────── step 1: yours ───────────────────────────────── */

// Hamper: the packet's items, one of each to start; the buyer changes how
// many or removes any (a removed item stays, faded, to add back). The
// subtotal must reach the packet's minimum basket before quoting.
function Hamper({ lines, missing, minBasket, chosen, setChosen, notice, onBack, onNext }) {
  const { t } = useI18n();
  const qtyOf = l => chosen[l.packet_item_id] || 0;
  const setQty = (l, n) => setChosen(c => ({ ...c, [l.packet_item_id]: Math.max(0, Math.min(999, n)) }));
  const subtotal = lines.reduce((sum, l) => sum + l.unit_price * qtyOf(l), 0);
  const count = lines.reduce((sum, l) => sum + qtyOf(l), 0);
  const short = Math.max(0, minBasket - subtotal);
  return (
    <div className="space-y-3">
      {onBack && (
        <button type="button" onClick={onBack} className="-ml-2 flex h-11 items-center gap-1 rounded-full px-2 text-[13px] font-semibold text-qr-muted hover:text-ion-navy">
          <ArrowLeft className="w-4 h-4" /> {t('Change shop')}
        </button>
      )}
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-bold text-ion-ink">{t('Your packet')}</h2>
        <span className="text-xs text-qr-muted">{t('Change or remove anything')}</span>
      </div>

      <ul>
        {lines.map(l => {
          const n = qtyOf(l);
          return (
            <li key={l.packet_item_id} className={cx('flex gap-3 border-t border-qr-line py-3 transition-opacity', n === 0 && 'opacity-55')}>
              <Thumb src={l.image} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="line-clamp-2 text-[15px] font-semibold leading-snug text-ion-ink">{l.name}</p>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-ion-ink">{rupiah(l.unit_price)}</span>
                  {n === 0 ? (
                    <Button variant="secondary" size="sm" onClick={() => setQty(l, 1)}>{t('Add back')}</Button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={() => setQty(l, n - 1)} aria-label={t('Decrease quantity')}
                        className="grid h-11 w-11 place-items-center rounded-full border border-qr-edge bg-white text-xl text-ion-navy hover:bg-qr-pick">−</button>
                      <span className="w-6 text-center font-semibold" aria-live="polite">{n}</span>
                      <button type="button" onClick={() => setQty(l, n + 1)} disabled={n >= 999} aria-label={t('Increase quantity')}
                        className="grid h-11 w-11 place-items-center rounded-full border border-qr-edge bg-white text-xl text-ion-navy hover:bg-qr-pick disabled:opacity-40">+</button>
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {missing?.length > 0 && <p className="text-xs text-qr-muted">{t('Not sold here:')} {missing.join(', ')}</p>}
      <p className="text-xs leading-[1.45] text-qr-muted">{t('Prices are indicative until the seller confirms them at checkout. One seller fulfils the whole packet.')}</p>

      {notice && <Alert tone="warning">{notice}</Alert>}

      <Footer>
        {short > 0 && count > 0 && (
          <p className="text-center text-xs font-semibold text-[#7C3A00]">{t('Add {more} more (min {min})', { more: rupiah(short), min: rupiah(minBasket) })}</p>
        )}
        <Button size="lg" className="w-full" onClick={onNext} disabled={count === 0 || short > 0}>
          {count === 0 ? t('Add items to your packet') : t('Continue · {total}', { total: rupiah(subtotal) })}
        </Button>
        <FooterNote>{t('No app. No account. Nothing to search.')}</FooterNote>
      </Footer>
    </div>
  );
}

/* ─────────────────────────── step 2: receive ─────────────────────────────── */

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
    // Pickup is the default; delivery only when there is nowhere to pick up.
    return {
      mode: pickupPoints.length === 0 && deliveryOk ? DELIVERY : PICKUP, address: saved.address || '', postal: saved.postal || '', pointId: '',
      name: saved.name || '', phone: saved.phone || '',
    };
  });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null); // { err, hamper: the quote failed, so the packet must change }
  // A changed answer drops its error; a changed mode drops the other
  // mode's errors (address and postal code, or pickup point).
  const set = (k, v) => {
    setForm(f => ({ ...f, [k]: v }));
    setErrors(e => (k === 'mode' ? { name: e.name, phone: e.phone } : { ...e, [k === 'pointId' ? 'point' : k]: undefined }));
  };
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
    // The merchant's price for this packet delivered here (or picked up there).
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
    <form onSubmit={submit} className="space-y-[14px]" noValidate>
      <StepTitle title={t('Receive it your way')} />

      <div className="grid grid-cols-2 gap-2.5">
        <Choice active={form.mode === DELIVERY} disabled={!deliveryOk} onClick={() => set('mode', DELIVERY)} className="flex min-h-24 flex-col gap-1">
          <Truck className="w-5 h-5 text-ion-navy" aria-hidden="true" />
          <span className="text-[15px] font-bold text-ion-ink">{t('Delivery')}</span>
          <span className="text-xs text-qr-muted">{deliveryOk ? t('To an address') : t('Not offered')}</span>
        </Choice>
        <Choice active={form.mode === PICKUP} disabled={pickupPoints.length === 0} onClick={() => set('mode', PICKUP)} className="flex min-h-24 flex-col gap-1">
          <Plane className="w-5 h-5 text-ion-navy" aria-hidden="true" />
          <span className="text-[15px] font-bold text-ion-ink">{t('Pickup')}</span>
          <span className="text-xs text-qr-muted">{t('At the airport')} · {t('Free')}</span>
        </Choice>
      </div>

      {form.mode === DELIVERY ? (
        <div className="space-y-3">
          <Field label={t('Deliver to')} htmlFor="address" error={errors.address}
            hint={t('Street, number, building or room, and the area or city.')}>
            <textarea id="address" rows={3} autoComplete="street-address" className={cx(inputClass(errors.address), 'resize-none')} value={form.address} maxLength={190}
              onChange={e => set('address', e.target.value)} placeholder="Jl. Margonda Raya No. 12, Kos Melati kamar 12, Depok" />
          </Field>
          <Field label={t('Postal code')} htmlFor="postal" error={errors.postal} className="max-w-[10rem]">
            <input id="postal" inputMode="numeric" autoComplete="postal-code" maxLength={5} className={inputClass(errors.postal)} value={form.postal}
              onChange={e => set('postal', e.target.value.replace(/\D/g, ''))} placeholder="16424" />
          </Field>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p className="text-sm font-semibold text-ion-ink">{t('Pick up at')}</p>
          {pickupPoints.map(p => (
            <Choice key={p.id} active={pointId === p.id} onClick={() => set('pointId', p.id)} className="flex w-full flex-col gap-1 p-[14px]">
              <span className="text-sm font-semibold text-ion-ink">{p.name}</span>
              <span className="text-[13px] leading-[1.45] text-qr-muted">{p.address}, {p.city} {p.postal_code}</span>
              <span className="inline-flex items-center gap-1 text-xs text-qr-muted"><Clock className="w-3.5 h-3.5" /> {p.hours}</span>
            </Choice>
          ))}
          {errors.point && <p role="alert" className="text-[13px] text-[#9A3412]">{errors.point}</p>}
          <p className="text-[13px] leading-[1.45] text-qr-muted">{t('Show your order reference when you collect it.')}</p>
        </div>
      )}

      <Field label={t('Your name')} htmlFor="name" error={errors.name}>
        <input id="name" autoComplete="name" className={inputClass(errors.name)} value={form.name} maxLength={100} onChange={e => set('name', e.target.value)} />
      </Field>
      <Field label={t('WhatsApp number')} htmlFor="phone" error={errors.phone} hint={t('Used only for your receipt and order updates.')}>
        <input id="phone" type="tel" autoComplete="tel" inputMode="tel" className={inputClass(errors.phone)} value={form.phone} onChange={e => set('phone', e.target.value)} placeholder="0812 3456 7890" />
      </Field>

      {failure && (
        <Alert tone="error" title={failure.hamper ? t('The seller couldn\'t take this packet') : t('Checkout failed')}>
          <p>{failure.err.message}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            {failure.hamper && <Button size="sm" variant="secondary" onClick={onBack}>{t('Change packet')}</Button>}
            {['INVALID_GUEST_TOKEN', 'ORDER_NOT_FOUND', 'INVALID_STATE', 'CANDIDATE_EXPIRED'].includes(failure.err.code) && (
              <Button size="sm" variant="secondary" onClick={onExpired}>{t('Start over')}</Button>
            )}
          </div>
        </Alert>
      )}

      <Footer>
        <Button type="submit" size="lg" className="w-full" busy={busy}>
          {busy ? t('Checking with the seller…') : t('Check price and pay')}
        </Button>
        <Button variant="ghost" className="w-full" onClick={onBack}>{t('Back')}</Button>
      </Footer>
    </form>
  );
}

/* ─────────────────────────── step 3: pay ─────────────────────────────────── */

// Line: one row of a bill.
const Line = ({ label, value }) => (
  <div className="flex justify-between gap-3 text-sm text-ion-ink"><span className="min-w-0">{label}</span><span className="shrink-0 whitespace-nowrap">{value}</span></div>
);

// Bill: the order's lines, how it gets to the buyer, and the total.
function Bill({ lines, pricing, pickup, children }) {
  const { t } = useI18n();
  return (
    <Card bodyClassName="flex flex-col gap-2.5 p-[14px]">
      {children}
      {lines.map(l => <Line key={l.packet_item_id + l.name} label={`${l.quantity} × ${l.name}`} value={rupiah(l.subtotal)} />)}
      {pricing.tax > 0 && <Line label={t('Tax')} value={rupiah(pricing.tax)} />}
      {pickup ? <Line label={t('Pickup')} value={t('Free')} />
        : <Line label={t('Delivery')} value={pricing.delivery_fee > 0 ? rupiah(pricing.delivery_fee) : t('Free')} />}
      <div className="flex items-baseline justify-between border-t border-qr-line pt-2.5">
        <span className="text-sm font-semibold text-ion-ink">{t('Total')}</span>
        <span className="qr-heading text-2xl font-bold text-ion-ink">{rupiah(pricing.grand_total)}</span>
      </div>
    </Card>
  );
}

// The ways to pay: id, title, the line under it.
const PAY_METHODS = [
  ['QRIS', 'QRIS', 'Indonesian banks and e-wallets'],
  ['VA', 'Bank transfer', 'Virtual account'],
];

// PayNow: the seller's confirmed order (items, how it gets to the buyer,
// the total), a way to pay, and one button to pay.
function PayNow({ quote, checkout, fulfil, point, method, setMethod, demo, onBack, onNext }) {
  const { t } = useI18n();
  const total = checkout.pricing.grand_total;
  const pickup = fulfil.mode === PICKUP;
  const seller = quote.merchant.provider_name;

  return (
    <div className="space-y-[14px]">
      <StepTitle title={t('Pay')} />

      {checkout.previous != null ? (
        <Alert tone="warning" title={t('The seller updated the total')}>
          <p>{t('Was {a}, now {b}.', { a: rupiah(checkout.previous), b: rupiah(total) })}</p>
        </Alert>
      ) : (
        <p className="rounded-[10px] bg-qr-green-soft px-3 py-2.5 text-[13px] font-semibold text-qr-green-dark">{t('The seller has confirmed stock and price.')}</p>
      )}

      <Bill lines={quote.lines} pricing={checkout.pricing} pickup={pickup} />

      <p className="text-[13px] leading-[1.45] text-qr-muted">
        {pickup
          ? t('Pickup: {p}. Ready for {name} · {phone}.', { p: [point?.name, point?.hours].filter(Boolean).join(', '), name: fulfil.name, phone: fulfil.phone })
          : t('Delivery: {a}. For {name} · {phone}.', { a: fulfil.address, name: fulfil.name, phone: fulfil.phone })}
      </p>

      <h2 className="text-base font-bold text-ion-ink">{t('Pay with')}</h2>
      <div className="flex flex-col gap-2">
        {PAY_METHODS.map(([id, label, note]) => (
          <Choice key={id} active={method === id} onClick={() => setMethod(id)} className="flex min-h-14 flex-col justify-center gap-0.5 rounded-xl px-[14px] py-2">
            <span className="text-sm font-bold text-ion-ink">{t(label)}</span>
            <span className="text-xs text-qr-muted">{t(note)}</span>
          </Choice>
        ))}
      </div>

      <p className="text-xs leading-[1.45] text-qr-muted">{t('Sold by: {m}. Checkout by: ION Buyer App.', { m: seller })}</p>

      <Footer>
        <Button size="lg" className="w-full" onClick={onNext}>{t('Pay {total}', { total: rupiah(total) })}</Button>
        <Button variant="ghost" className="w-full" onClick={onBack}>{t('Back')}</Button>
        {demo && <FooterNote>{t('Demo: nothing is sent to the merchant and no money is taken')}</FooterNote>}
      </Footer>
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
// (Beckn confirm) with the chosen method, then shows the order. A resumed
// order (no way back to the method list) picks its method here.
function Payment({ amount, merchantName, transactionId, initialMethod, demo, onBack, onCancel, onPay, onDone }) {
  const { t } = useI18n();
  const [method, setMethod] = useState(initialMethod || 'QRIS'); // QRIS | VA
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
        <Spinner className="w-5 h-5 text-qr-green" />
      </CenterMessage>
    );
  }

  return (
    <div className="space-y-[14px]">
      <StepTitle title={t('Waiting for your payment')} sub={t('Your order is not confirmed yet. Do not pay twice.')} />

      {!onBack && (
        <div className="grid grid-cols-2 gap-2">
          {PAY_METHODS.map(([id, label]) => (
            <Choice key={id} active={method === id} onClick={() => setMethod(id)} className="flex h-11 items-center justify-center rounded-full py-0 text-sm font-semibold text-ion-navy">
              {t(label)}
            </Choice>
          ))}
        </div>
      )}

      <Card bodyClassName="flex flex-col gap-2.5 p-[14px]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[13px] text-qr-muted">{t('Total to pay')}</p>
            <p className="qr-heading text-2xl font-bold text-ion-ink">{rupiah(amount)}</p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FFF4E5] px-2.5 py-1 text-xs font-bold tabular-nums text-[#7C3A00]">
            <Clock className="w-3.5 h-3.5" /> {mmss}
          </span>
        </div>

        {method === 'QRIS' ? (
          <div className="flex flex-col items-center border-t border-qr-line pt-3 text-center">
            <p className="text-sm font-semibold text-ion-ink">{merchantName}</p>
            <p className="text-[11px] text-qr-muted">NMID {nmid}</p>
            <div className="mt-3 aspect-square w-52 rounded-xl border border-qr-line p-2">
              <DemoQris seed={transactionId} />
            </div>
            <p className="mt-3 text-[13px] leading-[1.45] text-qr-muted">{t('Scan with any banking or e-wallet app.')}</p>
          </div>
        ) : (
          <div className="space-y-3 border-t border-qr-line pt-3">
            <div className="grid grid-cols-4 gap-2">
              {VA_BANKS.map(b => (
                <Choice key={b.id} active={bank === b.id} onClick={() => setBank(b.id)} className="flex h-11 items-center justify-center rounded-xl p-0 text-sm font-bold text-ion-navy">
                  {b.name}
                </Choice>
              ))}
            </div>
            <div className="rounded-xl bg-qr-pick p-3">
              <p className="text-xs font-semibold text-qr-muted">{t('{bank} virtual account number', { bank: chosenBank.name })}</p>
              <div className="mt-1 flex items-center justify-between gap-2">
                <p className="font-mono text-lg font-bold tracking-wider text-ion-ink">{vaNumber.replace(/(\d{4})(?=\d)/g, '$1 ')}</p>
                <button type="button" onClick={copy} title={t('Copy')} aria-label={t('Copy')}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-qr-muted transition-colors hover:bg-white hover:text-ion-navy">
                  {copied ? <Check className="w-4 h-4 text-qr-green" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
              <p className="mt-1 text-xs text-qr-muted">{t('Account name: {m}', { m: merchantName })}</p>
            </div>
            <p className="text-[13px] leading-[1.45] text-qr-muted">{t('Pay from {bank} mobile banking, internet banking or an ATM.', { bank: chosenBank.name })}</p>
          </div>
        )}
      </Card>

      {error && (
        <Alert tone="error" title={t('Couldn\'t place the order')}>
          <p>{error.message}</p>
          {['QUOTE_UNAVAILABLE', 'INVALID_GUEST_TOKEN', 'ORDER_NOT_FOUND', 'INVALID_STATE'].includes(error.code) && (
            <Button size="sm" variant="secondary" onClick={onCancel}>{t('Start over')}</Button>
          )}
        </Alert>
      )}

      <Footer>
        <Button size="lg" className="w-full" busy={busy} onClick={simulate}>
          {busy ? t('Confirming…') : t('Demo: payment received')}
        </Button>
        {onBack
          ? <Button variant="secondary" className="w-full" onClick={onBack}>{t('Choose another method')}</Button>
          : <Button variant="ghost" className="w-full" onClick={onCancel}>{t('Cancel and start over')}</Button>}
        <FooterNote>{demo ? t('Demo: nothing is sent to the merchant and no money is taken') : t('Demo payment: no money is taken')}</FooterNote>
      </Footer>
    </div>
  );
}

/* ─────────────────────────── step 4: enjoy ───────────────────────────────── */

const FULFILMENT_LABELS = {
  PENDING: 'Waiting for the merchant', PACKED: 'Packed', DISPATCHED: 'On the way', SHIPPED: 'On the way',
  OUT_FOR_DELIVERY: 'Out for delivery', IN_TRANSIT: 'On the way', DELIVERED: 'Delivered', COMPLETED: 'Delivered',
};

// Timeline: the order's stages, a dot each joined by a line, done ones green.
function Timeline({ steps }) {
  return (
    <ol className="flex flex-col">
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        const nextDone = !last && steps[i + 1].done;
        return (
          <li key={i} className="flex min-h-[58px] gap-3.5">
            <div className="flex flex-col items-center">
              <span className={cx('h-4 w-4 shrink-0 rounded-full border-[3px]', s.done ? 'border-qr-green bg-qr-green' : 'border-qr-edge bg-white')} />
              {!last && <span className={cx('w-0.5 flex-1', nextDone ? 'bg-qr-green' : 'bg-qr-edge')} />}
            </div>
            <div className="flex flex-col gap-0.5 pb-3">
              <span className={cx('text-sm font-bold', s.done ? 'text-ion-ink' : 'text-qr-muted')}>{s.label}</span>
              {s.sub && <span className="text-xs text-qr-muted">{s.sub}</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function OrderTracking({ transactionId, guestToken, city, packetId, onNew }) {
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

  if (!order) return error ? <Alert tone="error">{error.message}</Alert> : <div className="flex justify-center py-10 text-qr-green"><Spinner /></div>;

  const pickup = order.fulfillment_mode === PICKUP;
  const confirmed = order.state === 'CONFIRMED' || ['CONFIRMED', 'COMPLETE', 'STATUS_SENT', 'UPDATE_SENT', 'CANCEL_SENT', 'RATE_SENT', 'SUPPORT_SENT'].includes(order.transaction_status);
  const cancelled = order.transaction_status === 'CANCELLED';
  const delivered = ['DELIVERED', 'COMPLETED'].includes(order.fulfillment_status) || order.transaction_status === 'COMPLETE';
  const failed = order.state === 'FAILED';
  const moving = confirmed && !!order.fulfillment_status && order.fulfillment_status !== 'PENDING';
  const steps = [
    { label: t('Order placed'), done: true },
    { label: t('Confirmed by {m}', { m: order.provider_name }), done: confirmed },
    { label: moving ? t(FULFILMENT_LABELS[order.fulfillment_status] || order.fulfillment_status) : t('Being prepared'), done: moving },
    { label: pickup ? t('Ready for pickup') : t('Delivered'), done: delivered },
  ];
  const where = pickup
    ? t('Pick up at {p}', { p: order.unit_label || order.provider_name })
    : [order.unit_label, order.node?.location_label].filter(Boolean).join(', ');
  // The order reference the buyer reads out: the transaction id's head.
  const reference = order.transaction_id.split('-')[0].toUpperCase();
  // What the total adds to the items: the delivery fee (taxes included).
  const extra = Math.max(0, (order.total ?? 0) - order.lines.reduce((sum, l) => sum + l.subtotal, 0));

  let title, body;
  if (failed) { title = t('We couldn\'t place your order'); body = t('The merchant didn\'t accept it. Please try again.'); }
  else if (cancelled) { title = t('Order cancelled'); body = null; }
  else if (confirmed) {
    title = city ? t('Your {city} is on its way', { city }) : t('Your order is on its way');
    body = t('Payment received and {m} accepted your order.', { m: order.provider_name });
  } else { title = t('Order placed'); body = t('Sending your order to {m}…', { m: order.provider_name }); }

  return (
    <div className="space-y-[14px]">
      {failed || cancelled
        ? <span className="grid h-14 w-14 place-items-center rounded-full bg-[#FFF4E5] text-[#B45309]"><AlertCircle className="w-7 h-7" /></span>
        : (
          <svg aria-hidden="true" viewBox="0 0 48 48" className="h-14 w-14">
            <circle cx="24" cy="24" r="24" fill={confirmed ? '#006E36' : '#C7D0DF'} />
            <path d="M14 25 l7 7 l13 -15" fill="none" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      <h1 className="qr-display text-[30px] text-ion-ink">{title}</h1>
      {body && <p className="text-[13px] leading-[1.45] text-qr-muted">{body}</p>}
      {order.last_error && <Alert tone="error">{order.last_error}</Alert>}

      <Card bodyClassName="flex flex-col gap-2.5 p-[14px]">
        <div className="flex justify-between text-[13px] text-qr-muted">
          <span>{t('Order reference')}</span><span className="font-bold text-ion-ink" title={order.transaction_id}>{reference}</span>
        </div>
        {order.lines.map(l => <Line key={l.packet_item_id + l.name} label={`${l.quantity} × ${l.name}`} value={rupiah(l.subtotal)} />)}
        {pickup ? <Line label={t('Pickup')} value={extra > 0 ? rupiah(extra) : t('Free')} />
          : extra > 0 && <Line label={t('Delivery')} value={rupiah(extra)} />}
        <div className="flex items-baseline justify-between border-t border-qr-line pt-2.5">
          <span className="text-sm font-semibold text-ion-ink">{t('Total')}</span>
          <span className="qr-heading text-2xl font-bold text-ion-ink">{rupiah(order.total)}</span>
        </div>
      </Card>

      {where && (
        <Card>
          <p className="text-sm font-semibold text-ion-ink">{pickup ? t('Pickup') : t('Delivery')}</p>
          <p className="mt-1 text-[13px] leading-[1.45] text-qr-muted">{where}</p>
        </Card>
      )}

      {!failed && !cancelled && (
        <>
          <h2 className="pt-1 text-base font-bold text-ion-ink">{t('Order status')}</h2>
          <Timeline steps={steps} />
        </>
      )}

      {['CONFIRMED', 'CONFIRM_SENT'].includes(order.state) && (
        <OrderActions order={order} transactionId={transactionId} guestToken={guestToken} onUpdate={setOrder} delivered={delivered} cancelled={cancelled} />
      )}

      <SharePacket packetId={packetId} />

      <Footer>
        <Button size="lg" className="w-full" onClick={onNew}>{t('Order this packet again')}</Button>
        {getToken() && <a href={basePath} className="block"><Button variant="secondary" className="w-full">{t('See it in my orders')}</Button></a>}
      </Footer>
    </div>
  );
}

// SharePacket: the packet's own link (not this order's), for a friend to
// order the same packet; the phone's share sheet where there is one.
function SharePacket({ packetId }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  const url = new URL(`${basePath}?packet_id=${encodeURIComponent(packetId)}`, window.location.origin).href;
  const share = async () => {
    try {
      if (navigator.share) { await navigator.share({ url }); return; }
      await navigator.clipboard?.writeText(url);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch { /* share sheet closed or clipboard blocked */ }
  };
  return (
    <Card bodyClassName="flex flex-col gap-2.5 p-[14px]">
      <p className="text-sm font-semibold text-ion-ink">{t('Share this packet')}</p>
      <p className="break-all text-[13px] text-qr-muted">{url.replace(/^https?:\/\//, '')}</p>
      <Button variant="secondary" onClick={share}>
        {done ? <><Check className="w-4 h-4 text-qr-green" /> {t('Link copied')}</> : <><Share2 className="w-4 h-4" /> {t('Share link')}</>}
      </Button>
    </Card>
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

// Chip: a pill that opens one of the order's actions.
function Chip({ active, busy, onClick, children }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} disabled={busy}
      className={cx('inline-flex min-h-11 items-center gap-1.5 rounded-full px-[14px] text-[13px] font-semibold text-ion-navy transition-colors disabled:opacity-50',
        active ? 'border-2 border-ion-navy bg-qr-pick' : 'border border-qr-edge bg-white hover:bg-qr-pick')}>
      {busy ? <Spinner className="w-3.5 h-3.5" /> : null}
      {children}
    </button>
  );
}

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
  const toggle = p => setPanel(panel === p ? null : p);

  const sent = demo ? t('Done (demo order: nothing is sent to a merchant).') : null;
  const pending = { CANCEL_SENT: t('Cancellation requested; waiting for the merchant.'), RATE_SENT: t('Rating sent to the merchant.'), SUPPORT_SENT: t('Support request sent to the merchant.'), STATUS_SENT: t('Asked the merchant for the latest status.') }[order.transaction_status];

  if (cancelled) return null;
  return (
    <Card bodyClassName="flex flex-col gap-2.5 p-[14px]">
      <p className="text-sm font-semibold text-ion-ink">{t('Something wrong?')}</p>
      <p className="text-[13px] leading-[1.45] text-qr-muted">{t('Raise it here. {m} gets it straight away.', { m: order.provider_name })}</p>
      <div className="flex flex-wrap gap-2">
        <Chip busy={busy === 'status'}
          onClick={() => run('status', () => qrApi.refreshStatus(transactionId, guestToken), sent || t('Asked the merchant for the latest status.'))}>
          <RefreshCw className="w-3.5 h-3.5" /> {t('Check status')}
        </Chip>
        <Chip active={panel === 'support'} onClick={() => toggle('support')}><LifeBuoy className="w-3.5 h-3.5" /> {t('Get help')}</Chip>
        {!delivered && <Chip active={panel === 'cancel'} onClick={() => toggle('cancel')}><XCircle className="w-3.5 h-3.5" /> {t('Cancel order')}</Chip>}
        {delivered && <Chip active={panel === 'rate'} onClick={() => toggle('rate')}><Star className="w-3.5 h-3.5" /> {t('Rate')}</Chip>}
      </div>

      {panel === 'cancel' && (
        <div className="space-y-3 rounded-xl bg-qr-pick p-3">
          <Field label={t('Why are you cancelling?')} htmlFor="cancel-reason">
            <select id="cancel-reason" className={inputClass(false)} value={reason} onChange={e => setReason(e.target.value)}>
              {CANCEL_REASONS.map(([code, label]) => <option key={code} value={code}>{t(label)}</option>)}
            </select>
          </Field>
          <p className="text-xs text-qr-muted">{t('The merchant\'s cancellation policy decides; a refund follows if it accepts.')}</p>
          <Button size="sm" variant="danger" busy={busy === 'cancel'}
            onClick={() => run('cancel', () => qrApi.cancel(transactionId, reason, guestToken), sent || t('Cancellation sent to the merchant.'))}>
            {t('Cancel order')}
          </Button>
        </div>
      )}

      {panel === 'rate' && (
        <div className="space-y-3 rounded-xl bg-qr-pick p-3">
          <div className="flex gap-1" role="radiogroup" aria-label={t('Rating')}>
            {[1, 2, 3, 4, 5].map(n => (
              <button key={n} type="button" role="radio" aria-checked={stars === n} onClick={() => setStars(n)} className="grid h-11 w-11 place-items-center" aria-label={`${n}`}>
                <Star className={cx('w-6 h-6', n <= stars ? 'fill-amber-400 text-amber-400' : 'text-qr-edge')} />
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
        <div className="space-y-3 rounded-xl bg-qr-pick p-3">
          <textarea rows={3} className={inputClass(false)} value={support} maxLength={500} onChange={e => setSupport(e.target.value)} placeholder={t('What went wrong?')} aria-label={t('What went wrong?')} />
          <Button size="sm" disabled={!support.trim()} busy={busy === 'support'}
            onClick={() => run('support', () => qrApi.support(transactionId, support.trim(), guestToken), sent || t('Sent. The merchant will get back to you.'))}>
            {t('Send to the merchant')}
          </Button>
        </div>
      )}

      {note && <Alert tone={note.tone}>{note.text}</Alert>}
      {!note && pending && !demo && <p className="text-xs text-qr-muted">{pending}</p>}
    </Card>
  );
}
