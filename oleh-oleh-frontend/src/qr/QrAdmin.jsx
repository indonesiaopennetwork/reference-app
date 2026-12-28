import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Store, Plus, RefreshCw, AlertTriangle, XCircle, Info, Truck, Wallet, Receipt, PauseCircle, Archive, MoreHorizontal, ExternalLink, Printer, Download, Copy, ArrowLeft, Pencil, Trash2, Smartphone, RotateCcw, CheckCircle2, Search, MapPin, Wand2, ChevronDown, Package, X, ArrowRight } from 'lucide-react';
import { basePath } from '../auth.js';
import { adminApi, AdminError, qrApi } from './api.js';
import { taglineFor } from './cities.js';
import {
  FORMAT_TYPES, PACKET_PRESETS, STATUSES, formatDistance,
  formatLabel, rupiah, serverFieldErrors, shortTime, statusLabel, validatePacketForm,
} from './domain.js';
import { Alert, Button, Card, ErrorNote, Field, PageHeader, Spinner, StatusBadge, Tag } from './ui.jsx';
import Shell from '../Shell.jsx';
import { DEFAULT_LOOK, QR_COLOURS, QR_MARKS, fileSlug, loadLook, qrMarkSvg, saveLook, svgDataUrl, svgToPng } from './brandedQr.js';
import { cx, inputClass } from './styles.js';
import { PRINT_FORMATS, codeWidthMm, formatArtSvg, formatOf } from './printFormats.js';
import OlehOlehCollection from './OlehOlehCollection.jsx';
import Apps from './Apps.jsx';

// The Oleh-oleh app: four sections.
//   <app>/packets[/new | /<id> | /<id>/edit | /<id>/poster]
//       Packets: create, list and view QR packets (and print them).
//   <app>/publisher[/<id>]
//       Publisher: a packet's master QR and print formats, pause or resume.
//   <app>/insights
//       Insights: checkouts and orders across all packets.
//   <app>/simulator[/<id>]
//       Scan simulator: the demonstration -- pick a packet and run the buyer
//       flow on a simulated phone, on the real network or as a demo.
//   <app>/apps
//       Apps: every app that uses ION QR; which buyer apps the scan page
//       offers, and blocking an app.
// Packets live in ion-qr-code's qr-service; bap-application forwards these
// calls to it (internal/qrsvc HandleAdmin) and lists each packet's orders.

const APP = basePath.replace(/\/$/, '');

// Oleh-oleh's page for a packet (this app's /order, see App.jsx): the
// simulator runs it in a phone frame.
const buyerPage = id => `${basePath}order?packet_id=${encodeURIComponent(id)}`;

// The map (Leaflet) loads only when the packet form opens.
const LocationPicker = lazy(() => import('./LocationPicker.jsx'));

/* ─────────────────────────── tiny router ─────────────────────────────────── */

function currentRoute() {
  const rest = window.location.pathname.slice(APP.length).replace(/^\/+|\/+$/g, '');
  return { parts: rest ? rest.split('/') : [], query: new URLSearchParams(window.location.search) };
}

function useRoute() {
  const [route, setRoute] = useState(currentRoute);
  useEffect(() => {
    const on = () => setRoute(currentRoute());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const navigate = useCallback((to, state) => {
    window.history.pushState(state || {}, '', `${APP}${to}`);
    setRoute(currentRoute());
    window.scrollTo(0, 0);
  }, []);
  return [route, navigate];
}

function Link({ to, navigate, className, children }) {
  return (
    <a href={`${APP}${to}`} className={className} onClick={e => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); navigate(to); } }}>
      {children}
    </a>
  );
}

// useLoad runs load(signal) when deps change; {data, error, loading, reload, setData}.
function useLoad(load, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal)
      .then(data => !ctrl.signal.aborted && setState({ data, error: null, loading: false }))
      .catch(error => { if (error.name !== 'AbortError') setState(s => ({ ...s, error, loading: false })); });
    return () => ctrl.abort();
  }, [...deps, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = useCallback(() => { setState(s => ({ ...s, loading: true, error: null })); setTick(n => n + 1); }, []);
  return { ...state, reload, setData: data => setState(s => ({ ...s, data })) };
}

/* ─────────────────────────── panel ───────────────────────────────────────── */

// QrAdminPanel is the console body; App.jsx renders it under the app header.
export default function QrAdminPanel() {
  const [route, navigate] = useRoute();
  const [section, a, b] = route.parts;
  const simulating = section === 'simulator';
  const publishing = section === 'publisher';
  const insights = section === 'insights';
  const apps = section === 'apps';
  let page;
  if (apps) page = <Apps />;
  else if (insights) page = <Insights navigate={navigate} />;
  else if (publishing) page = <Publisher id={a} navigate={navigate} />;
  else if (simulating) page = a ? <Simulator id={a} navigate={navigate} /> : <SimulatorPicker navigate={navigate} />;
  else if (!a) page = <PacketsList navigate={navigate} query={route.query} />;
  else if (a === 'new') page = <PacketForm navigate={navigate} />;
  else if (b === 'edit') page = <PacketForm id={a} navigate={navigate} />;
  else if (b === 'poster') page = <Poster id={a} navigate={navigate} />;
  else page = <PacketDetail id={a} navigate={navigate} />;
  const nav = [['/packets', 'Experiences', !simulating && !publishing && !insights && !apps], ['/publisher', 'Publisher', publishing], ['/insights', 'Insights', insights], ['/simulator', 'Scan simulator', simulating], ['/apps', 'Apps', apps]].map(([to, label, active]) => ({
    label, active, href: `${APP}${to}`,
    onClick: e => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); navigate(to); } },
  }));
  return (
    <Shell nav={nav}>
      {/* Keyed on the section so switching tabs fades the new page in. */}
      <div key={section || 'packets'} className="page-in space-y-8">{page}</div>
    </Shell>
  );
}

// SimulatorPicker is the Scan Simulator tab: search the ACTIVE packets (or
// paste any packet id) and open one in the phone simulator.
const PACKET_ID_RE = /^[a-z0-9]{12,16}$/;

function SimulatorPicker({ navigate }) {
  const { data, error, loading, reload } = useLoad(signal => adminApi.list({ status: 'ACTIVE', limit: 100 }, signal), []);
  const [query, setQuery] = useState('');
  const open = id => navigate(`/simulator/${id}`);

  const packets = data?.packets || [];
  const q = query.trim().toLowerCase();
  const shown = q
    ? packets.filter(p => `${p.title} ${p.id} ${merchantName(p.merchant)}`.toLowerCase().includes(q))
    : packets;
  // A pasted id that isn't in the active list can still be opened (any status).
  const pastedId = PACKET_ID_RE.test(q) && !packets.some(p => p.id === q) ? q : null;

  return (
    <div className="space-y-6">
      <PageHeader kicker="Scan simulator" title="Try a scan as the traveller"
        actions={<Button variant="secondary" onClick={reload} busy={loading}><RefreshCw className="w-4 h-4" /> Refresh</Button>}>
        Pick a packet and order it on a simulated phone, on the real network or as a demo.
      </PageHeader>

      <form className="flex flex-wrap items-center gap-3" onSubmit={e => { e.preventDefault(); if (pastedId) open(pastedId); else if (shown.length === 1) open(shown[0].id); }}>
        <div className="relative min-w-[260px] max-w-xl flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 w-4 h-4 -translate-y-1/2 text-grey" />
          <input value={query} onChange={e => setQuery(e.target.value)}
            placeholder="Search by title, merchant or id, or paste a packet id" aria-label="Search packets"
            className="h-11 w-full rounded-full border-0 bg-white pl-11 pr-10 text-sm text-navy shadow-[inset_0_0_0_1px_#E2E7EE] outline-none placeholder:text-grey/80 focus:shadow-[inset_0_0_0_2px_#00A651]" />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search"
            className="absolute right-2.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-grey hover:bg-mist hover:text-navy"><X className="w-3.5 h-3.5" /></button>}
        </div>
        {data && <span className="ml-auto text-sm text-grey">{q ? `${shown.length} of ${packets.length}` : packets.length} published {packets.length === 1 ? 'packet' : 'packets'}</span>}
      </form>

      <ErrorNote error={error} title="Could not load packets" />

      {pastedId && (
        <button type="button" onClick={() => open(pastedId)}
          className="flex w-full items-center gap-4 rounded-[20px] border border-brand/25 bg-brand-soft px-5 py-4 text-left transition-colors hover:border-brand/50">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-brand-dark"><Smartphone className="w-4 h-4" /></span>
          <span className="min-w-0 flex-1 text-sm text-grey">Open packet <span className="font-mono font-semibold text-navy">{pastedId}</span> in the simulator, whatever its status</span>
          <span className="flex items-center gap-1 text-sm font-bold text-brand-dark">Open <ArrowRight className="w-4 h-4" /></span>
        </button>
      )}

      {loading && !data ? (
        <div className="flex justify-center py-16 text-grey"><Spinner className="w-6 h-6" /></div>
      ) : packets.length === 0 && !error ? (
        <div className="flex flex-col items-center gap-3 rounded-[20px] border border-line bg-white px-6 py-14 text-center shadow-[0_14px_40px_rgba(26,43,76,0.06)]">
          <span className="grid h-12 w-12 place-items-center rounded-full bg-mist text-accent"><Smartphone className="w-5 h-5" /></span>
          <p className="font-bold text-navy">No published packets</p>
          <p className="max-w-md text-sm text-grey">Only published packets are listed here. Paste a packet id above to open any other.</p>
        </div>
      ) : shown.length === 0 && !pastedId ? (
        <p className="py-10 text-center text-sm text-grey">No published packet matches &quot;{query}&quot;.</p>
      ) : (
        // A full-width list, like the Packets table, so one packet or fifty
        // both read well and the two tabs share a layout.
        <Card bodyClassName="p-0">
          <ul className="divide-y divide-line">
            {shown.map(p => (
              <li key={p.id}>
                <button type="button" onClick={() => open(p.id)}
                  className="group flex w-full flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4 text-left transition-colors hover:bg-mist/70 sm:flex-nowrap">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-soft text-brand-dark transition-colors group-hover:bg-brand group-hover:text-white">
                    <Smartphone className="w-5 h-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-display text-base font-semibold tracking-[-0.02em] text-navy">{p.title}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-grey">
                      <Tag>{p.id}</Tag>
                      {p.merchant ? <span className="flex items-center gap-1"><Store className="w-3 h-3" />{merchantName(p.merchant)}</span> : <span>{formatLabel(p.format_type)}</span>}
                      <span>· updated {shortTime(p.updated_at)}</span>
                    </span>
                  </span>
                  <span className="hidden shrink-0 gap-2 text-xs font-semibold text-accent md:flex">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-mist px-3 py-1.5"><MapPin className="w-3.5 h-3.5" /> {formatDistance(p.radius_meters)}</span>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-mist px-3 py-1.5"><Wallet className="w-3.5 h-3.5" /> {p.min_basket_value > 0 ? `Min ${rupiah(p.min_basket_value)}` : 'No minimum'}</span>
                  </span>
                  <span className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full bg-navy px-4 text-[13px] font-bold text-white transition-colors group-hover:bg-navy-dark">
                    Simulate <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/* ─────────────────────────── status actions ──────────────────────────────── */

const ACTIONS = {
  validate: { label: 'Check and publish', verb: 'Published', variant: 'success' },
  pause: { label: 'Pause packet', verb: 'Paused', variant: 'warning' },
  retire: { label: 'Archive', verb: 'Archived', variant: 'danger' },
};

function allowedActions(status) {
  if (status === 'DRAFT' || status === 'PAUSED') return ['validate', 'retire'];
  if (status === 'ACTIVE') return ['pause', 'retire'];
  return [];
}

async function runAction(packet, action) {
  try {
    const data = await adminApi.transition(packet.id, action, packet.version);
    const warnings = data.warnings || [];
    return { tone: warnings.length ? 'warning' : 'success', title: `${ACTIONS[action].verb}: ${data.packet.title} is now ${statusLabel(data.packet.status).toLowerCase()}`, lines: warnings, coverage: data.coverage, packet: data.packet };
  } catch (err) {
    if (!(err instanceof AdminError)) throw err;
    if (err.has('COVERAGE_NOT_CONFIGURED') || err.has('COVERAGE_UNAVAILABLE')) {
      return {
        tone: 'warning',
        title: err.has('COVERAGE_NOT_CONFIGURED') ? 'qr-service has no coverage check: packet stays as it was' : 'Coverage check unreachable: packet left unchanged',
        lines: [...(err.messages[0]?.vals || []), 'Set COVERAGE_BAP_URL on qr-service, or for local testing REQUIRE_COVERAGE_FOR_ACTIVATION=false to activate with a warning.'],
      };
    }
    if (err.has('COVERAGE_INCOMPLETE')) {
      const m = packet.merchant;
      const title = m ? `${m.name || m.provider_id} doesn't sell every item` : 'No merchant on the network stocks every item';
      return { tone: 'error', title, lines: err.data?.missing_items?.length ? [`Missing: ${err.data.missing_items.join(', ')}`] : [], packet };
    }
    return { tone: 'error', title: err.message, lines: err.messages.slice(1).map(m => m.errcode) };
  }
}

// deletePacket asks, then deletes; a live packet is paused first (qr-service
// refuses to delete an ACTIVE one). Returns an ActionResult, or null if cancelled.
async function deletePacket(packet) {
  const live = packet.status === 'ACTIVE';
  const ok = window.confirm(live
    ? `"${packet.title}" is live. Pause it and delete it permanently? Its printed QR code will stop working.`
    : `Delete "${packet.title}" permanently? Its QR code will stop working. Orders already placed stay in the order history.`);
  if (!ok) return null;
  try {
    let version = packet.version;
    if (live) version = (await adminApi.transition(packet.id, 'pause', version)).packet.version;
    await adminApi.remove(packet.id, version);
    return { tone: 'success', title: `Deleted "${packet.title}"`, lines: [] };
  } catch (err) {
    return { tone: 'error', title: err.message, lines: [] };
  }
}

// ActionResult shows an action's outcome as a toast at the bottom of the
// screen, over the page, so nothing below moves. It closes by itself: a
// success after 4 s, a warning or error after 8 s (they say what to fix);
// hovering keeps it open.
const TOAST_MS = { success: 4000, info: 4000, warning: 8000, error: 8000 };
const TOAST_ICON = { success: CheckCircle2, info: CheckCircle2, warning: AlertTriangle, error: XCircle };
const TOAST_TONE = { success: 'text-brand', info: 'text-navy', warning: 'text-warn-ink', error: 'text-rose-600' };

function ActionResult({ result, onClose }) {
  const [hover, setHover] = useState(false);
  useEffect(() => {
    if (!result || hover) return undefined;
    const t = setTimeout(onClose, TOAST_MS[result.tone] || 5000);
    return () => clearTimeout(t);
  }, [result, hover, onClose]);
  if (!result) return null;
  const cov = result.coverage;
  const merchantPacket = Boolean(result.packet?.merchant);
  const Icon = TOAST_ICON[result.tone] || CheckCircle2;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4 print:hidden">
      <div role={result.tone === 'error' ? 'alert' : 'status'} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
        className="toast-in pointer-events-auto flex w-full max-w-md gap-3 rounded-2xl border border-line bg-white px-4 py-3.5 shadow-[0_18px_50px_rgba(26,43,76,0.18)]">
        <Icon className={cx('mt-0.5 h-5 w-5 shrink-0', TOAST_TONE[result.tone])} />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-bold text-navy">{result.title}</p>
          <div className="mt-0.5 space-y-0.5 text-grey">
            {result.lines.map((l, i) => <p key={i}>{l}</p>)}
            {cov && (merchantPacket || cov.eligible_providers?.length === 1 ? (
              cov.eligible_providers?.length
                ? <p>{cov.eligible_providers[0].provider_name || cov.eligible_providers[0].provider_id} sells every item.</p>
                : <p>The merchant doesn&apos;t sell every item{cov.missing_items?.length ? `: missing ${cov.missing_items.join(', ')}` : ''}.</p>
            ) : (
              <>
                <p className="pt-1 font-semibold text-navy">Merchants that stock every item</p>
                {cov.eligible_providers?.length ? (
                  <ul className="list-disc pl-4">
                    {cov.eligible_providers.map(p => <li key={`${p.bpp_id}|${p.provider_id}`}>{p.provider_name || p.provider_id}{p.distance_meters >= 0 && ` · ${formatDistance(p.distance_meters)}`}</li>)}
                  </ul>
                ) : <p>No eligible merchants.</p>}
              </>
            ))}
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Dismiss" className="self-start rounded-full p-1 text-grey hover:bg-pick hover:text-navy">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/* ─────────────────────────── list ────────────────────────────────────────── */

const PAGE = 25;

function PacketsList({ navigate, query }) {
  const status = query.get('status') || '';
  const page = Number(query.get('page') || 1);
  const [result, setResult] = useState(() => window.history.state?.deleted || null);
  const clearResult = useCallback(() => setResult(null), []);
  const [busy, setBusy] = useState(null);
  const { data, error, loading, reload } = useLoad(signal => adminApi.list({ status, page, limit: PAGE }, signal), [status, page]);

  const go = (s, p = 1) => navigate(`/packets${s || p > 1 ? '?' : ''}${new URLSearchParams({ ...(s && { status: s }), ...(p > 1 && { page: String(p) }) })}`);
  const toggle = async p => {
    setBusy(p.id);
    setResult(null);
    try { setResult(await runAction(p, p.status === 'ACTIVE' ? 'pause' : 'validate')); reload(); } finally { setBusy(null); }
  };
  const remove = async p => {
    setBusy(`del:${p.id}`);
    try { const r = await deletePacket(p); if (r) { setResult(r); reload(); } } finally { setBusy(null); }
  };
  const packets = data?.packets || [];
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  const counts = useStatusCounts([data]);

  return (
    <div className="space-y-[14px]">
      <PageHeader title="Your shopping experiences"
        actions={<>
          <Button variant="secondary" onClick={reload} busy={loading} aria-label="Refresh"><RefreshCw className="w-4 h-4" /></Button>
          <Button onClick={() => navigate('/packets/new')}>Create a packet</Button>
        </>}>
        A merchant&apos;s oleh-oleh behind one QR: travellers scan, order and receive it their way.
      </PageHeader>

      <div className="grid gap-[14px] sm:grid-cols-3">
        <Stat label="Published packets" value={counts?.ACTIVE} note="Taking orders now" />
        <Stat label="Paused" value={counts?.PAUSED} note="QR codes show a polite notice" />
        <Stat label="Drafts" value={counts?.DRAFT} note="Not yet published" />
      </div>

      <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2 pt-1">
        {['', ...STATUSES].map(s => (
          <Chip key={s || 'ALL'} active={status === s} onClick={() => go(s)}>{s ? statusLabel(s) : 'All'}</Chip>
        ))}
        {data && <span className="ml-auto self-center text-[13px] text-grey">{data.total} {data.total === 1 ? 'packet' : 'packets'}</span>}
      </div>

      <ActionResult result={result} onClose={clearResult} />
      <ErrorNote error={error} title="Could not load packets" />

      {loading && !data ? (
        <div className="flex justify-center py-16 text-grey"><Spinner className="w-6 h-6" /></div>
      ) : packets.length === 0 && !error ? (
        <div className="glass flex flex-col items-center gap-3 rounded-2xl px-6 py-12 text-center">
          <p className="font-display text-[15px] font-bold text-ink">{status ? `No ${statusLabel(status).toLowerCase()} packets` : 'No packets yet'}</p>
          <p className="max-w-md text-[13px] text-grey">Pick a merchant's oleh-oleh, publish the packet, then print its QR.</p>
          <Button onClick={() => navigate('/packets/new')}>Create a packet</Button>
        </div>
      ) : (
        <Card bodyClassName="px-[18px] pb-1.5 pt-[18px]">
          {/* relative: keeps the sr-only header inside the scroll box, so a
              phone's page doesn't scroll sideways. */}
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="text-xs font-semibold text-grey">
                <tr><th className="pb-2.5 pr-3 font-semibold">Packet</th><th className="pb-2.5 pr-3 font-semibold">Status</th><th className="pb-2.5 pr-3 font-semibold">Format</th><th className="pb-2.5 pr-3 font-semibold">Updated</th><th className="pb-2.5 text-right font-semibold"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {packets.map(p => (
                  <tr key={p.id} className="border-t border-line">
                    <td className="py-3.5 pr-3">
                      <Link to={`/packets/${p.id}`} navigate={navigate} className="font-bold text-ink no-underline hover:text-brand">{p.title}</Link>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-grey">
                        {p.merchant && <span className="flex items-center gap-1"><Store className="w-3 h-3" />{merchantName(p.merchant)}</span>}
                        {sellerApp(p) ? <span>made in seller app {sellerApp(p)}</span> : <span>delivers within {formatDistance(p.radius_meters)}</span>}
                        <Tag>{p.id}</Tag>
                      </div>
                    </td>
                    <td className="py-3.5 pr-3"><StatusBadge status={p.status} /></td>
                    <td className="py-3.5 pr-3 text-ink">{formatLabel(p.format_type)}</td>
                    <td className="py-3.5 pr-3 text-[13px] text-grey">{shortTime(p.updated_at)}</td>
                    <td className="py-3.5">
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="secondary" onClick={() => navigate(`/packets/${p.id}`)}>Open</Button>
                        {/* Same width for Pause and Publish (and a blank slot
                            when archived) so the buttons line up row to row. */}
                        {p.status !== 'RETIRED' ? (
                          <Button size="sm" className="w-[92px]" variant={p.status === 'ACTIVE' ? 'warning' : 'success'} busy={busy === p.id} onClick={() => toggle(p)}>
                            {p.status === 'ACTIVE' ? 'Pause' : p.status === 'PAUSED' ? 'Resume' : 'Publish'}
                          </Button>
                        ) : <span className="w-[92px]" aria-hidden="true" />}
                        <Button size="sm" variant="ghost" className="w-9 px-0 text-rose-700 hover:text-rose-700" busy={busy === `del:${p.id}`} onClick={() => remove(p)} title="Delete packet" aria-label={`Delete ${p.title}`}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-between border-t border-line py-2 text-[13px]">
              <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => go(status, page - 1)}>← Prev</Button>
              <span className="text-grey">Page {page} of {pages}</span>
              <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => go(status, page + 1)}>Next →</Button>
            </div>
          )}
        </Card>
      )}
      <p className="text-[13px] text-grey">Status: Published, Draft, Paused or Archived. Open a packet for its QR codes, poster and orders.</p>
    </div>
  );
}

// useStatusCounts: how many packets are Published, Paused and Drafts (one
// small list call each), fetched again whenever deps change (the list
// reloads after an action).
function useStatusCounts(deps) {
  const [counts, setCounts] = useState(null);
  useEffect(() => {
    const ctl = new AbortController();
    const want = ['ACTIVE', 'PAUSED', 'DRAFT'];
    Promise.all(want.map(s => adminApi.list({ status: s, page: 1, limit: 1 }, ctl.signal).then(r => r.total)))
      .then(totals => setCounts(Object.fromEntries(want.map((s, i) => [s, totals[i]]))))
      .catch(() => {});
    return () => ctl.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller says when to count again
  }, deps);
  return counts;
}

// Stat: one figure on the dashboard, as the Studio's cards.
function Stat({ label, value, note }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-line bg-white p-[18px]">
      <span className="text-xs font-semibold text-grey">{label}</span>
      <span className="display text-[30px] text-ink">{value ?? '–'}</span>
      <span className="text-xs text-brand">{note}</span>
    </div>
  );
}

// Chip: a pill to pick one of a few options; a 2px navy edge when chosen.
function Chip({ active, onClick, children }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={cx('inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold text-navy transition-colors',
        active ? 'border-2 border-navy bg-pick' : 'border border-edge bg-white hover:bg-pick')}>
      {children}
    </button>
  );
}

/* ─────────────────────────── create / edit ───────────────────────────────── */

/* ─────────────────────────── basket: product search + rows ───────────────── */

// A packet holds one merchant's products. qr-service stores the merchant on
// the packet ({bpp_id, provider_id, name}) and each item as that merchant's
// product (ION_SKU, match_value = its resource id) with its name, image and
// price. Once one product is picked, search shows only that merchant, and a
// scan finds only that merchant.

// merchantName is a packet merchant's display name ('' without one).
const merchantName = m => m ? (m.name || m.provider_id) : '';

// sellerApp is the seller app that made p, or null when the console made it.
// The console sees every app's packets and can change their status, but
// only the app that made a packet edits it.
const sellerApp = p => (p.editable === false ? p.tenant_id : null);

// itemRule says how an item is found when the QR is scanned. Name and barcode
// rules only exist on packets saved before packets became merchant-specific.
const itemRule = (it, merchant) => {
  if (merchant && it.match_type === 'ION_SKU') return `Product id ${it.match_value}${it.catalog_id ? ` · catalog ${it.catalog_id}` : ''}`;
  if (it.match_type === 'TEXT_QUERY') return `Name: ${it.match_value.split('|').map(s => s.trim()).filter(Boolean).join(' or ')}`;
  return `${it.match_type === 'GTIN' ? 'Barcode' : 'Product id'} ${it.match_value}`;
};

// ProductSearch searches the network (a Beckn discover through the BAP) for
// products to add to the basket (the whole network: the radius only matters at
// scan time). With merchant set ({bpp_id, provider_id, name}), only that
// merchant's products are shown.
// SEARCH_DEBOUNCE_MS: the pause after typing before a search runs.
const SEARCH_DEBOUNCE_MS = 500;

function ProductSearch({ items, onAdd, merchant }) {
  const [q, setQ] = useState('');
  const [state, setState] = useState({ loading: false, error: null, data: null, query: '' });
  const ctrlRef = useRef(null);
  const inBasket = pr => items.some(it => it.match_type === pr.suggested_match.match_type && it.match_value === pr.suggested_match.match_value);
  const bppId = merchant?.bpp_id;
  const providerId = merchant?.provider_id;
  // A saved packet has no merchant name; the merchant's own results carry it.
  const merchantName = merchant && (merchant.name || state.data?.products[0]?.provider_name || merchant.provider_id);

  // Runs one search, cancelling the one before; a stale answer is dropped.
  const runSearch = useCallback(async raw => {
    const query = raw.trim();
    ctrlRef.current?.abort();
    if (query.length < 2) {
      setState({ loading: false, error: null, data: null, query: '' });
      return;
    }
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    setState(st => ({ ...st, loading: true, error: null, query }));
    try {
      const data = await adminApi.products({ q: query, bpp_id: bppId, provider_id: providerId }, ctrl.signal);
      if (!ctrl.signal.aborted) setState({ loading: false, error: null, data, query });
    } catch (err) {
      if (err.name !== 'AbortError' && !ctrl.signal.aborted) setState({ loading: false, error: err, data: null, query });
    }
  }, [bppId, providerId]);

  // Search as you type, once typing pauses.
  useEffect(() => {
    const t = setTimeout(() => runSearch(q), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q, runSearch]);
  useEffect(() => () => ctrlRef.current?.abort(), []);

  // Not a <form>: this sits inside the packet form, and a nested form's submit
  // would also submit (and validate) the packet.
  return (
    <div>
      {merchant && (
        <div className="mb-3 flex items-center gap-2.5 rounded-xl border border-brand/20 bg-brand/[0.06] px-3 py-2">
          <Store className="w-4 h-4 shrink-0 text-brand-dark" />
          <p className="min-w-0 text-sm text-grey">Products from <span className="font-semibold text-navy">{merchantName}</span></p>
        </div>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 w-4 h-4 -translate-y-1/2 text-grey" />
        <input className={cx(inputClass(false), 'py-3 pl-10 pr-10')} value={q} onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); runSearch(q); }
            if (e.key === 'Escape') setQ('');
          }}
          placeholder={merchant ? `Search more products from ${merchantName}` : 'Search products to add, e.g. keripik, indomie, aqua'} aria-label="Search products" />
        <span className="absolute right-3 top-1/2 -translate-y-1/2">
          {state.loading ? <Spinner className="w-4 h-4 text-brand-dark" />
            : q && <button type="button" onClick={() => setQ('')} className="grid h-6 w-6 place-items-center rounded-full text-grey hover:bg-pick hover:text-navy" aria-label="Clear search"><X className="w-3.5 h-3.5" /></button>}
        </span>
      </div>

      {state.loading && !state.data && <p className="mt-3 flex items-center gap-2 text-sm text-grey"><Spinner className="w-4 h-4" /> {merchant ? `Searching ${merchantName}…` : 'Searching the network…'}</p>}
      {state.error && <div className="mt-3"><ErrorNote error={state.error} title="Search failed" /></div>}
      {state.data && (
        state.data.products.length === 0 ? (
          <p className="mt-3 text-sm text-grey">{merchant ? `${merchantName} has no products matching` : 'No products match'} &quot;{state.query}&quot;.</p>
        ) : (
          <div className="mt-2 overflow-hidden rounded-xl border border-line bg-white">
            <p className="border-b border-line px-3 py-1.5 text-xs font-semibold text-grey">
              {state.data.products.length} result{state.data.products.length === 1 ? '' : 's'}
            </p>
            <ul className="max-h-72 divide-y divide-line overflow-y-auto">
              {state.data.products.map(pr => {
                const added = inBasket(pr);
                return (
                  <li key={`${pr.bpp_id}|${pr.resource_id}`} className="flex items-center gap-3 px-3 py-2 hover:bg-pick">
                    <Thumb src={pr.image} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-navy">{pr.name}</p>
                      <p className="truncate text-xs text-grey">{pr.provider_name} · {rupiah(pr.price)}</p>
                    </div>
                    <Button size="sm" variant={added ? 'ghost' : 'secondary'} disabled={added || items.length >= 50} onClick={() => onAdd(pr)}>
                      {added ? <><CheckCircle2 className="w-3.5 h-3.5 text-brand" /> Added</> : <><Plus className="w-3.5 h-3.5" /> Add</>}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </div>
        )
      )}
    </div>
  );
}

// Thumb is a product image, or a placeholder.
function Thumb({ src, size = 'h-10 w-10' }) {
  return src
    ? <img src={src} alt="" className={cx(size, 'shrink-0 rounded-lg object-cover')} />
    : <div className={cx(size, 'grid shrink-0 place-items-center rounded-lg bg-mist')}><Package className="w-4 h-4 text-grey" /></div>;
}

// BasketItem is one packet item, added from search. The buyer chooses which
// items to order and how many after scanning, so there is no quantity here.
// An item saved before packets became merchant-specific shows its old rule.
function BasketItem({ it, i, err, remove, merchant }) {
  const itemErr = err(`items.${i}.match_type`) || err(`items.${i}.match_value`) || err(`items.${i}.display_name`);
  const legacy = !merchant || it.match_type !== 'ION_SKU';

  return (
    <li className={cx('flex items-center gap-3 rounded-xl border p-3', itemErr ? 'border-rose-400/40 bg-rose-500/5' : 'border-line bg-mist')}>
      <Thumb src={it.image_url} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-navy">{it.display_name}</p>
        {it.price != null && <p className="mt-0.5 text-xs text-grey">{rupiah(it.price)}</p>}
        {legacy && <p className="mt-0.5 truncate text-xs text-grey">{itemRule(it, merchant)}</p>}
        {itemErr && <p className="mt-1 text-xs font-semibold text-rose-700">{itemErr}: remove it and add it again from search.</p>}
      </div>
      <button type="button" onClick={() => remove(i)} aria-label={`Remove ${it.display_name}`} title="Remove"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-grey transition-colors hover:bg-rose-500/15 hover:text-rose-700">
        <X className="w-4 h-4" />
      </button>
    </li>
  );
}

// PrefillMenu is a card-header menu that fills that card from a preset.
// options are {name}; picking one calls onPick(name) and resets the menu.
function PrefillMenu({ label, options, onPick }) {
  return (
    <label className="relative inline-flex items-center">
      <Wand2 className="pointer-events-none absolute left-2.5 w-3.5 h-3.5 text-brand-dark" />
      <select value="" onChange={e => onPick(e.target.value)} aria-label={label} title={label}
        className="w-[7.5rem] cursor-pointer appearance-none truncate rounded-xl border border-brand/30 bg-brand/10 py-1.5 pl-8 pr-7 text-xs font-semibold text-brand-dark outline-none transition-colors hover:bg-brand/15 focus:border-brand/60">
        <option value="" className="text-grey">Prefill</option>
        {options.map(o => <option key={o.name} value={o.name} className="text-ink">{o.name}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 w-3.5 h-3.5 text-brand-dark" />
    </label>
  );
}

// A packet has no location: each scan searches around the buyer's phone.
const blankForm = () => ({
  title: '', format_type: 'GENERAL', allow_node_as_delivery: true,
  radius_meters: 3000, min_basket_value: 0, merchant: null, items: [],
});

const fromPacket = p => ({
  title: p.title, format_type: p.format_type, allow_node_as_delivery: p.allow_node_as_delivery,
  radius_meters: p.radius_meters, min_basket_value: p.min_basket_value, merchant: p.merchant || null,
  items: (p.items || []).map(({ id, match_type, match_value, display_name, image_url, price }, i) => ({ match_type, match_value, display_name, image_url, price, _key: id || `saved-${i}` })),
});

const toInput = f => ({
  title: f.title.trim(), format_type: f.format_type, allow_node_as_delivery: f.allow_node_as_delivery,
  radius_meters: Number(f.radius_meters), min_basket_value: Number(f.min_basket_value),
  ...(f.merchant ? { merchant: f.merchant } : {}),
  items: f.items.map((it, i) => ({
    match_type: it.match_type, match_value: it.match_value.trim(), display_name: it.display_name.trim(), sort_order: i,
    ...(it.image_url ? { image_url: it.image_url } : {}), ...(it.price != null ? { price: it.price } : {}),
  })),
});

function PacketForm({ id, navigate }) {
  const editing = Boolean(id);
  const [form, setForm] = useState(blankForm);
  const [packet, setPacket] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [saving, setSaving] = useState(false);
  // Where products are picked from: the oleh-oleh collection (city grid,
  // the default for a new packet) or a search of the whole network.
  const [source, setSource] = useState(editing ? 'search' : 'collection');
  // The title last suggested from a city chip, so a later chip can replace it
  // but never a title typed by hand.
  const suggestedTitle = useRef('');

  useEffect(() => {
    if (!editing) return;
    adminApi.get(id).then(p => {
      if (sellerApp(p)) { setLoadError(new AdminError(403, [{ errcode: 'NOT_PACKET_OWNER' }])); return; }
      setPacket(p); setForm(fromPacket(p));
    }).catch(setLoadError);
  }, [editing, id]);

  // clearError drops a field's error once the creator changes that field.
  const clearError = k => setErrors(e => {
    if (!e[k]) return e;
    const { [k]: _gone, ...rest } = e;
    return rest;
  });
  const set = (k, v) => { clearError(k); setForm(f => ({ ...f, [k]: v })); };
  const prefillPacket = name => {
    const p = PACKET_PRESETS.find(x => x.name === name);
    if (p) { setErrors({}); setForm(f => ({ ...f, ...p.values })); }
  };
  // The first picked product sets the packet's merchant; after that only that
  // merchant's products can be added (search shows only them anyway).
  const addProduct = pr => clearError('items') || setForm(f => {
    const m = f.merchant;
    if (m && (m.bpp_id !== pr.bpp_id || m.provider_id !== pr.provider_id)) return f;
    const item = {
      match_type: pr.suggested_match.match_type, match_value: pr.suggested_match.match_value,
      display_name: pr.display_name, image_url: pr.image || null, price: pr.price ?? null,
      _key: `${pr.bpp_id}|${pr.resource_id}|${Date.now()}`,
    };
    return { ...f, merchant: m || { bpp_id: pr.bpp_id, provider_id: pr.provider_id, name: pr.provider_name }, items: [...f.items, item] };
  });
  // Removing the last product frees the packet to pick another merchant.
  const removeItem = j => setForm(f => {
    const items = f.items.filter((_, k) => k !== j);
    return { ...f, items, merchant: items.length ? f.merchant : null };
  });
  // removeProduct takes a picked product (a search result) out again.
  const removeProduct = pr => setForm(f => {
    const items = f.items.filter(it => !(it.match_type === pr.suggested_match.match_type && it.match_value === pr.suggested_match.match_value));
    return { ...f, items, merchant: items.length ? f.merchant : null };
  });
  // A city chip suggests a title (its tagline, e.g. "Bali, Wrapped to Take
  // Home"; see cities.js) while the title
  // is empty or still the last suggestion.
  const suggestTitle = city => {
    if (!city || (form.title.trim() && form.title !== suggestedTitle.current)) return;
    suggestedTitle.current = taglineFor(city);
    set('title', suggestedTitle.current);
  };

  // Which step shows, and the furthest one reached (a new packet's steps
  // open in order; an edited packet's all open at once).
  const [step, setStep] = useState(1);
  const [reached, setReached] = useState(editing ? WIZARD_STEPS.length : 1);
  const [region, setRegion] = useState('');
  const [look, setLook] = useState(() => (editing ? loadLook(id) : DEFAULT_LOOK));

  // goTo opens a step, as far as the furthest reached.
  const goTo = n => { setStep(n); setReached(r => Math.max(r, n)); window.scrollTo({ top: 0 }); };
  // next checks this step's fields, then opens the following step.
  const next = () => {
    const errs = validatePacketForm(form);
    const here = Object.fromEntries(Object.entries(errs).filter(([k]) => stepOfField(k) === step));
    setErrors(here);
    if (Object.keys(here).length) return;
    goTo(step + 1);
  };
  // A city picked on step 1 suggests the title and opens step 2 on it.
  const pickRegion = c => { setRegion(c); suggestTitle(c); };

  // save creates (or updates) the packet; publish then checks it against the
  // network and makes it live. Errors send the creator to the step that has
  // them.
  const save = async publish => {
    setSubmitError(null);
    const errs = validatePacketForm(form);
    setErrors(errs);
    if (Object.keys(errs).length) { goTo(Math.min(...Object.keys(errs).map(stepOfField))); return; }
    setSaving(publish ? 'publish' : 'save');
    try {
      const data = editing ? await adminApi.update(id, packet.version, toInput(form)) : await adminApi.create(toInput(form));
      saveLook(data.packet.id, look);
      // An edit that leaves a live packet live has nothing left to publish.
      if (publish && data.packet.status !== 'ACTIVE') {
        // The packet is saved by now: a failed publish still opens it (as a
        // draft), so a second click can't create it twice.
        const result = await runAction(data.packet, 'validate')
          .catch(e => ({ tone: 'error', title: 'Saved as a draft, but publishing failed', lines: [e.message] }));
        navigate(`/packets/${data.packet.id}`, { result: { ...result, packet: undefined } });
      } else {
        navigate(`/packets/${data.packet.id}`, { saved: editing ? 'updated' : 'created', warnings: data.warnings, coverage: data.coverage });
      }
    } catch (err) {
      if (err instanceof AdminError) {
        const fields = serverFieldErrors(err);
        setErrors(fields);
        if (Object.keys(fields).length) goTo(Math.min(...Object.keys(fields).map(stepOfField)));
      }
      setSubmitError(err);
    } finally {
      setSaving(false);
    }
  };

  if (editing && loadError) return <ErrorNote error={loadError} title="Could not load packet" />;
  if (editing && !packet) return <div className="flex justify-center py-16 text-grey"><Spinner className="w-6 h-6" /></div>;
  const err = k => errors[k];
  const subtotal = form.items.reduce((sum, it) => sum + (it.price || 0), 0);
  const last = step === WIZARD_STEPS.length;

  return (
    <form onSubmit={e => { e.preventDefault(); if (!last) next(); }} noValidate className="space-y-[14px]">
      <PageHeader back={<Link to={editing ? `/packets/${id}` : '/packets'} navigate={navigate} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-grey no-underline hover:text-brand-dark"><ArrowLeft className="w-3.5 h-3.5" /> {editing ? 'Back to packet' : 'All experiences'}</Link>}
        title={editing ? 'Edit packet' : 'Create a packet'}
        actions={editing && <Button busy={saving === 'save'} disabled={Boolean(saving)} onClick={() => save(false)}>Save changes</Button>}>
        {editing && <span className="flex flex-wrap items-center gap-2"><StatusBadge status={packet.status} /><span className="font-mono text-[13px]">{id}</span></span>}
      </PageHeader>

      <ol className="grid grid-cols-5 gap-2" aria-label="Steps">
        {WIZARD_STEPS.map((label, i) => {
          const n = i + 1;
          const open = n <= reached;
          return (
            <li key={label}>
              <button type="button" onClick={() => open && goTo(n)} disabled={!open} aria-current={n === step ? 'step' : undefined}
                className="flex min-h-11 w-full flex-col gap-1.5 text-left disabled:cursor-default">
                <span className={cx('h-[3px] w-full rounded-sm transition-colors', n <= step ? 'bg-brand' : 'bg-line')} />
                <span className={cx('text-xs font-bold', n <= step ? 'text-ink' : 'text-grey')}>{n} <span className="hidden sm:inline">{label}</span></span>
              </button>
            </li>
          );
        })}
      </ol>

      {editing && packet.status === 'ACTIVE' && (
        <Alert tone="info" title="This packet is live">Changing the products moves it back to Draft until it is published again.</Alert>
      )}
      <ErrorNote error={submitError} title="Save failed" onClose={() => setSubmitError(null)} />

      {step === 1 && (
        <Card title="Packet details" actions={<PrefillMenu label="Packet presets" options={PACKET_PRESETS} onPick={prefillPacket} />}>
          <div className="space-y-4">
            <Field label="Name" htmlFor="title" error={err('title')} hint="Travellers see it on the packet's page, and it is printed on its QR.">
              <input id="title" className={inputClass(err('title'))} value={form.title} maxLength={120} onChange={e => set('title', e.target.value)} placeholder="e.g. Bali, Wrapped to Take Home" autoFocus={!editing} />
            </Field>
            <div>
              <p className="mb-1.5 text-[13px] font-semibold text-ink">City</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="City">
                {['', ...REGIONS].map(c => <Chip key={c || 'any'} active={region === c} onClick={() => pickRegion(c)}>{c || 'Any'}</Chip>)}
              </div>
              <p className="mt-1.5 text-xs text-grey">Opens the product step on that city&apos;s oleh-oleh, and suggests a name.</p>
            </div>
            <Field label="Where it's posted" htmlFor="format" error={err('format_type')} className="max-w-sm">
              <select id="format" className={inputClass(err('format_type'))} value={form.format_type} onChange={e => set('format_type', e.target.value)}>
                {FORMAT_TYPES.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>
            </Field>
            <p className="text-[13px] leading-[1.45] text-grey">The permanent link is made from the packet, not the products, so printed QR codes never need reprinting.</p>
          </div>
        </Card>
      )}

      {step === 2 && (
        <Card title="Select products" actions={form.items.length > 0 && <span className="text-[13px] text-grey">{form.items.length} selected · {rupiah(subtotal)}</span>}>
          <p className="-mt-2 mb-4 text-[13px] text-grey">One seller per packet. Travellers choose which of these to order, and how many.</p>
          <div className="mb-4 grid max-w-md grid-cols-2 gap-2" role="group" aria-label="Pick products from">
            {[['collection', 'Oleh-oleh collection'], ['search', 'Search network']].map(([key, label]) => (
              <Chip key={key} active={source === key} onClick={() => setSource(key)}>{label}</Chip>
            ))}
          </div>
          {source === 'collection'
            ? <OlehOlehCollection items={form.items} onAdd={addProduct} onRemove={removeProduct} onCity={suggestTitle} merchant={form.merchant} initialCity={region} />
            : <ProductSearch items={form.items} onAdd={addProduct} merchant={form.merchant} />}
          {err('items') && <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">{err('items')}</p>}
          {form.items.length > 0 && (
            <>
              <p className="mb-2 mt-5 text-xs font-semibold text-grey">In this packet</p>
              <ul className="grid gap-2 md:grid-cols-2">
                {form.items.map((it, i) => (
                  <BasketItem key={it._key} it={it} i={i} err={err} merchant={form.merchant} remove={removeItem} />
                ))}
              </ul>
            </>
          )}
        </Card>
      )}

      {step === 3 && (
        <Card title="Configure fulfilment">
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2" role="group" aria-label="How travellers receive it">
              <span className="inline-flex h-11 items-center rounded-full border-2 border-navy bg-pick px-4 text-[13px] font-semibold text-navy" title="Always offered">Pickup</span>
              <Chip active={form.allow_node_as_delivery} onClick={() => set('allow_node_as_delivery', !form.allow_node_as_delivery)}>Delivery</Chip>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-line p-[18px]">
                <p className="font-display text-[15px] font-bold text-ink">Pickup</p>
                <p className="mt-1 text-[13px] leading-[1.45] text-grey">At a collection centre, such as the airport. Always offered, free.</p>
              </div>
              <div className={cx('rounded-2xl border border-line p-[18px]', !form.allow_node_as_delivery && 'opacity-50')}>
                <p className="font-display text-[15px] font-bold text-ink">Delivery</p>
                <p className="mt-1 text-[13px] leading-[1.45] text-grey">{form.allow_node_as_delivery ? 'To the traveller\'s address, priced by the seller at checkout.' : 'Not offered: tap Delivery above to offer it.'}</p>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <RadiusControl value={Number(form.radius_meters)} error={err('radius_meters')} onChange={v => set('radius_meters', v)} />
              <Field label="Minimum order" htmlFor="minb" error={err('min_basket_value')} hint="The smallest order a traveller can place. 0 for none.">
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-grey">Rp</span>
                  <input id="minb" type="number" min="0" step="500" className={cx(inputClass(err('min_basket_value')), 'pl-10')} value={form.min_basket_value} onChange={e => set('min_basket_value', e.target.value)} />
                </div>
              </Field>
            </div>
            <p className="text-[13px] leading-[1.45] text-grey">These are promises to the traveller. The seller confirms stock, price and delivery again at checkout.</p>
          </div>
        </Card>
      )}

      {step === 4 && (
        <div className="grid items-start gap-4 md:grid-cols-[1fr_280px]">
          <Card title="Customize design">
            <div className="space-y-4">
              <LookPicker look={look} onChange={setLook} labelled />
              <p className="text-[13px] leading-[1.45] text-grey">Every look carries the packet&apos;s name and opens the same packet. Once it is saved, the packet&apos;s page and the Publisher download it as PNG or SVG and print it in every format.</p>
              <p className="text-[13px] leading-[1.45] text-grey">The QR finder patterns and the quiet zone are fixed, so every code scans.</p>
            </div>
          </Card>
          <QrPreview title={form.title} look={look} url={packet?.deep_link_url} />
        </div>
      )}

      {step === 5 && (
        <Card title="Review and publish" bodyClassName="px-[18px] pb-2 pt-3">
          <dl>
            {[
              ['Name', form.title.trim() || '—', 1],
              ['Products', `${form.items.length} ${form.items.length === 1 ? 'product' : 'products'} · ${rupiah(subtotal)}${form.merchant ? ` · ${merchantName(form.merchant)}` : ''}`, 2],
              ['Fulfilment', `${form.allow_node_as_delivery ? 'Delivery and pickup' : 'Pickup only'} · within ${formatDistance(Number(form.radius_meters))}`, 3],
              ['Minimum order', Number(form.min_basket_value) > 0 ? rupiah(Number(form.min_basket_value)) : 'None', 3],
              ['Where it\'s posted', formatLabel(form.format_type), 1],
              ['Publishing', 'Checks that the seller has every product on the network, then makes the QR live', 0],
            ].map(([label, value, to]) => (
              <div key={label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line py-3 text-sm first:border-t-0">
                <dt className="text-ink">{label}</dt>
                <dd className={cx('flex items-center gap-3', to > 0 ? 'font-semibold text-brand-dark' : 'text-[13px] text-grey')}>
                  {value}
                  {to > 0 && <button type="button" onClick={() => goTo(to)} className="min-h-11 text-[13px] font-semibold text-navy underline-offset-2 hover:underline">Change</button>}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      )}

      <div className="sticky bottom-0 z-10 -mx-5 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-white/95 px-5 py-3 backdrop-blur sm:-mx-8 sm:px-8">
        <Button variant="secondary" onClick={() => (step === 1 ? window.history.back() : goTo(step - 1))}>{step === 1 ? 'Cancel' : 'Back'}</Button>
        <span className="text-[13px] text-grey">{step === 2 ? `${form.items.length} selected · ${rupiah(subtotal)}` : `Step ${step} of ${WIZARD_STEPS.length}`}</span>
        {last ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" busy={saving === 'save'} disabled={Boolean(saving)} onClick={() => save(false)}>{editing ? 'Save changes' : 'Save as draft'}</Button>
            <Button busy={saving === 'publish'} disabled={Boolean(saving)} onClick={() => save(true)}>{editing ? 'Save and publish' : 'Publish packet'}</Button>
          </div>
        ) : <Button type="submit">Continue</Button>}
      </div>
    </form>
  );
}

// The create/edit wizard's steps, and the step each form field is on.
const WIZARD_STEPS = ['Details', 'Products', 'Fulfilment', 'Design', 'Publish'];
const stepOfField = k => (k === 'title' || k === 'format_type' ? 1 : k.startsWith('items') ? 2 : 3);

// The cities step 1 offers: those the oleh-oleh collection holds.
const REGIONS = ['Bali', 'Jogja', 'Bandung', 'Palembang', 'Medan', 'Lampung'];

// QrPreview: the packet's QR as it will print, with its name. Before the
// packet is saved its link doesn't exist yet, so the code shown is a sample.
function QrPreview({ title, look, url }) {
  const sample = !url;
  const svg = useMemo(() => qrMarkSvg(url || 'https://qr.ion.id/p/preview', { ...look, title: title.trim() }),
    [look, url, title]);
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-brand-soft/40 p-[18px]">
      <p className="kicker">QRION</p>
      <img src={svgDataUrl(svg)} alt={`QR code for ${title || 'the packet'}`} className="w-full max-w-[220px]" />
      <p className="text-center text-[13px] text-grey">{sample ? 'Sample code: the real one links to the packet once it is saved.' : 'This packet\'s QR code.'}</p>
    </div>
  );
}

// RadiusControl: how far from the merchant a buyer may be to order, typed in
// km (0.1 to 1,000); the form keeps meters. The typed text is kept as is so
// "1." or an empty box can be edited freely.
function RadiusControl({ value, error, onChange }) {
  const [text, setText] = useState(() => String(value / 1000));
  const typed = text.trim() === '' ? NaN : Math.round(Number(text) * 1000);
  const shown = typed === value || (Number.isNaN(typed) && !value) ? text : String(value / 1000);
  return (
    <Field label="Delivery range" htmlFor="radius" error={error} hint="From the merchant to the buyer, 0.1 to 1,000 km.">
      <div className="relative">
        <input id="radius" type="number" inputMode="decimal" min="0.1" max="1000" step="0.1" className={cx(inputClass(error), 'pr-12')} value={shown}
          onChange={e => { setText(e.target.value); const m = Math.round(Number(e.target.value) * 1000); onChange(e.target.value.trim() === '' || Number.isNaN(m) ? 0 : m); }} />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-grey">km</span>
      </div>
    </Field>
  );
}

/* ─────────────────────────── detail ──────────────────────────────────────── */

// useBlobUrl loads an image blob as an object URL; load may return null
// (nothing to load).
function useBlobUrl(load, deps) {
  const [s, setS] = useState({ url: null, blob: null, error: null });
  useEffect(() => {
    const ctrl = new AbortController();
    let url;
    const run = load(ctrl.signal);
    if (!run) return undefined;
    run.then(blob => { url = URL.createObjectURL(blob); setS({ url, blob, error: null }); })
      .catch(error => error.name !== 'AbortError' && setS({ url: null, blob: null, error }));
    return () => { ctrl.abort(); if (url) URL.revokeObjectURL(url); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return s;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// useLook is a packet's QR look ({mark, colour}, see brandedQr.js), as last
// chosen for it in this browser; setting it keeps it there.
function useLook(id) {
  const [kept, setKept] = useState({ id, look: loadLook(id) });
  const look = kept.id === id ? kept.look : loadLook(id);
  const setLook = useCallback(next => { setKept({ id, look: next }); if (id) saveLook(id, next); }, [id]);
  return [look, setLook];
}

// Segmented: one row of pill buttons, the chosen one raised.
function Segmented({ options, value, onChange, label, disabled = false }) {
  return (
    <div className={cx('grid gap-1 rounded-full bg-mist p-1', disabled && 'opacity-50')} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} role="group" aria-label={label}>
      {options.map(o => (
        <button key={o.key} type="button" title={o.title} disabled={disabled} onClick={() => onChange(o.key)} aria-pressed={value === o.key}
          className={cx('h-8 rounded-full px-1 text-xs font-bold transition-all', value === o.key ? 'bg-white text-navy shadow-[0_2px_8px_rgba(26,43,76,0.12)]' : 'text-grey enabled:hover:text-navy')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// LookPicker chooses the QR's look: its mark (Shop, Redeem, ION, Plain) and
// colourway (Full colour, Navy, Reverse; a plain code is always black).
function LookPicker({ look, onChange, labelled = false }) {
  const plain = look.mark === 'plain';
  const rows = [
    ['QR identity', <Segmented key="m" label="QR identity" options={QR_MARKS} value={look.mark} onChange={mark => onChange({ ...look, mark })} />],
    ['Colour', <Segmented key="c" label="Colour" options={QR_COLOURS} value={look.colour} disabled={plain} onChange={colour => onChange({ ...look, colour })} />],
  ];
  return (
    <div className="space-y-2">
      {rows.map(([label, control]) => (
        <div key={label}>
          {labelled && <p className="mb-1.5 text-[13px] font-semibold text-ink">{label}</p>}
          {control}
        </div>
      ))}
    </div>
  );
}

// lookSuffix names a look in a file name: none for the default.
const lookSuffix = l => (l.mark === 'plain' ? '-plain' : `${l.mark === 'shop' ? '' : `-${l.mark}`}${l.colour === 'full' ? '' : `-${l.colour}`}`);

// QrStudio: a packet's QR in its look, with its link and downloads. The
// Publisher passes the look it shares with its print formats.
function QrStudio({ packet, navigate, title = 'QR code', poster = true, look: shared, onLook }) {
  const [size, setSize] = useState(1024);
  const [own, setOwn] = useLook(packet.id);
  const look = shared || own;
  const setLook = onLook || setOwn;
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const svg = useMemo(() => qrMarkSvg(packet.deep_link_url, { ...look, title: packet.title }),
    [look, packet.deep_link_url, packet.title]);
  // Files named after the packet and look: kos-melati-paket-malam-<id>[-redeem-navy].png
  const fileBase = [fileSlug(packet.title), packet.id].filter(Boolean).join('-') + lookSuffix(look);
  const downloadPng = async () => {
    setBusy(true);
    try { download(await svgToPng(svg, size), `${fileBase}-${size}.png`); } finally { setBusy(false); }
  };
  const downloadSvg = () => download(new Blob([svg], { type: 'image/svg+xml' }), `${fileBase}.svg`);
  const copy = async () => { await navigator.clipboard.writeText(packet.deep_link_url); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return (
    <Card title={title} className="min-w-0 lg:sticky lg:top-24">
      <div className="space-y-4">
        {/* The code on a soft panel, as demo.ion.id frames its app previews. */}
        <LookPicker look={look} onChange={setLook} />
        <div className="grid place-items-center rounded-2xl bg-gradient-to-br from-mist to-[#E9EEF5] p-6">
          <div className={cx('grid w-full max-w-[230px] place-items-center rounded-2xl p-3 shadow-[0_14px_40px_rgba(26,43,76,0.12)]', look.colour === 'reverse' && look.mark !== 'plain' ? 'bg-[#0D2746]' : 'bg-white')}>
            <img src={svgDataUrl(svg)} alt={`QR code for ${packet.title}`} className="w-full" />
          </div>
        </div>
        <div>
          <p className="text-xs font-semibold text-grey">Opens</p>
          <div className="mt-1.5 flex items-center gap-2 rounded-xl bg-mist px-3 py-2">
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-navy" title={packet.deep_link_url}>{packet.deep_link_url}</span>
            <button type="button" onClick={copy} className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold text-brand-dark hover:bg-white">
              {copied ? 'Copied' : <span className="flex items-center gap-1"><Copy className="w-3 h-3" /> Copy</span>}
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select value={size} onChange={e => setSize(Number(e.target.value))} aria-label="PNG size"
            className="min-h-[32px] cursor-pointer rounded-full bg-white px-3 text-xs font-bold text-navy shadow-[inset_0_0_0_1px_rgba(26,43,76,0.28)] outline-none">
            {[256, 512, 1024, 2048].map(s => <option key={s} value={s}>{s}px</option>)}
          </select>
          <Button size="sm" variant="secondary" busy={busy} onClick={downloadPng}><Download className="w-3.5 h-3.5" /> PNG</Button>
          <Button size="sm" variant="secondary" onClick={downloadSvg}><Download className="w-3.5 h-3.5" /> SVG</Button>
        </div>
        {poster && <Button className="w-full" onClick={() => navigate(`/packets/${packet.id}/poster`)}><Printer className="w-4 h-4" /> Print poster</Button>}
      </div>
    </Card>
  );
}

const ORDER_TONE = {
  CONFIRMED: 'text-brand', CONFIRM_SENT: 'text-brand',
  AWAITING_CONFIRM: 'text-warn-ink', AWAITING_PAYMENT: 'text-warn-ink', INIT_SENT: 'text-warn-ink', QUOTED: 'text-grey', FAILED: 'text-rose-700',
};

function PacketOrders({ packetId }) {
  const { data, error, loading, reload } = useLoad(signal => adminApi.orders(packetId, signal), [packetId]);
  return (
    <Card title={<CountTitle label="Orders from this QR" n={data?.length} />} actions={<Button size="sm" variant="ghost" onClick={reload} busy={loading} aria-label="Refresh orders"><RefreshCw className="w-3.5 h-3.5" /></Button>} bodyClassName="p-0">
      {error ? <div className="p-4"><ErrorNote error={error} title="Could not load orders" /></div>
        : !data ? <div className="flex justify-center py-6"><Spinner /></div>
          : data.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-brand-soft text-brand-dark"><Receipt className="h-5 w-5" /></span>
              <p className="font-semibold text-navy">No orders yet</p>
              <p className="max-w-sm text-sm text-grey">Each checkout made by scanning this QR shows up here.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="text-xs font-semibold text-grey"><tr className="border-b border-line"><th className="px-5 py-3">When</th><th className="px-5 py-3">Scanned at</th><th className="px-5 py-3">Merchant</th><th className="px-5 py-3">State</th><th className="px-5 py-3 text-right">Total</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {data.map(o => (
                    <tr key={o.transaction_id} title={o.transaction_id}>
                      <td className="whitespace-nowrap px-5 py-3 align-top text-xs text-grey">{shortTime(o.created_at)}<div className="font-mono text-[10px] text-grey">{o.transaction_id.slice(0, 8)}</div></td>
                      <td className="max-w-[240px] px-5 py-3 align-top text-xs text-grey">
                        <a className="line-clamp-2 hover:text-brand-dark hover:underline" target="_blank" rel="noreferrer" title="Open on the map"
                          href={`https://www.openstreetmap.org/?mlat=${o.scan_lat}&mlon=${o.scan_lon}#map=17/${o.scan_lat}/${o.scan_lon}`}>
                          {o.scan_area || (Number.isFinite(o.scan_lat) && Number.isFinite(o.scan_lon) ? `${o.scan_lat.toFixed(5)}, ${o.scan_lon.toFixed(5)}` : '—')}
                        </a>
                        {o.fulfillment_mode !== 'SELF_PICKUP' && o.unit_label && <div className="truncate text-[11px] text-grey">{o.unit_label}</div>}
                      </td>
                      <td className="px-5 py-3 align-top text-ink">{o.provider_name}<div className="whitespace-nowrap text-[11px] text-grey">{[o.distance_meters != null && `${formatDistance(o.distance_meters)} away`, o.fulfillment_mode === 'SELF_PICKUP' ? 'Self pickup' : o.fulfillment_mode ? 'Delivery' : ''].filter(Boolean).join(' · ')}</div></td>
                      <td className={cx('px-5 py-3 align-top text-xs font-semibold', ORDER_TONE[o.state])}>{o.state}{o.demo_scenario && <span className="ml-1.5 rounded bg-violet-500/20 px-1 py-0.5 text-[10px] font-bold text-violet-700">DEMO</span>}{o.transaction_status && o.transaction_status !== o.state && <div className="font-normal text-grey">{o.transaction_status}</div>}{o.last_error && <div className="max-w-[220px] truncate font-normal text-rose-700" title={o.last_error}>{o.last_error}</div>}</td>
                      <td className="whitespace-nowrap px-5 py-3 align-top text-right text-ink">{rupiah(o.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
    </Card>
  );
}

function PacketDetail({ id, navigate }) {
  const saved = window.history.state?.saved;
  const [result, setResult] = useState(() => window.history.state?.result || (saved ? { tone: window.history.state.warnings?.length ? 'warning' : 'success', title: `Packet ${saved}`, lines: window.history.state.warnings || [], coverage: window.history.state.coverage } : null));
  const [busy, setBusy] = useState(null);
  const clearResult = useCallback(() => setResult(null), []);
  const { data: packet, error, loading, reload, setData } = useLoad(signal => adminApi.get(id, signal), [id]);

  const remove = async () => {
    setBusy('delete');
    try {
      const r = await deletePacket(packet);
      if (!r) return;
      if (r.tone === 'success') navigate('/packets', { deleted: r }); else setResult(r);
    } finally { setBusy(null); }
  };

  const act = async action => {
    if (action === 'retire' && !window.confirm('Retire this packet permanently? Its QR code will stop working.')) return;
    setBusy(action);
    try {
      const r = await runAction(packet, action);
      setResult(r);
      if (r.packet) setData({ ...packet, ...r.packet }); else reload();
    } finally { setBusy(null); }
  };

  if (error) return <ErrorNote error={error} title="Could not load packet" />;
  if (loading && !packet) return <div className="flex justify-center py-16 text-grey"><Spinner className="w-6 h-6" /></div>;
  const statusActions = allowedActions(packet.status).filter(a => a !== 'retire');
  const facts = [
    packet.merchant && { icon: Store, label: 'Merchant', value: packet.merchant.name || packet.merchant.provider_id },
    { icon: MapPin, label: 'Delivery range', value: formatDistance(packet.radius_meters), note: packet.merchant ? 'from the merchant' : 'around the buyer' },
    { icon: Truck, label: 'Delivery', value: packet.allow_node_as_delivery ? 'To the buyer' : 'Self pickup only', note: packet.allow_node_as_delivery ? 'or self pickup' : null },
    { icon: Wallet, label: 'Minimum order', value: packet.min_basket_value > 0 ? rupiah(packet.min_basket_value) : 'None' },
  ].filter(Boolean);
  return (
    <div className="space-y-6">
      <PageHeader back={<Link to="/packets" navigate={navigate} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-grey no-underline hover:text-brand-dark"><ArrowLeft className="w-3.5 h-3.5" /> All experiences</Link>}
        kicker={packet.merchant ? `From ${merchantName(packet.merchant)}` : 'Packet'} title={packet.title}
        actions={<>
          {statusActions.map(a => a === 'validate'
            ? <Button key={a} variant="success" busy={busy === a} onClick={() => act(a)}><CheckCircle2 className="w-4 h-4" /> {packet.status === 'PAUSED' ? 'Resume packet' : sellerApp(packet) ? 'Publish' : 'Check and publish'}</Button>
            : <Button key={a} variant="secondary" busy={busy === a} onClick={() => act(a)}><PauseCircle className="w-4 h-4" /> {ACTIONS[a].label}</Button>)}
          {packet.status !== 'RETIRED' && !sellerApp(packet) && <Button onClick={() => navigate(`/packets/${id}/edit`)}><Pencil className="w-4 h-4" /> Edit</Button>}
          <MoreMenu items={[
            allowedActions(packet.status).includes('retire') && { label: 'Archive packet', hint: 'Its QR code stops working for good', icon: Archive, busy: busy === 'retire', onClick: () => act('retire') },
            { label: 'Delete packet', hint: packet.status === 'ACTIVE' ? 'Pauses it first' : 'Removes it and its QR code', icon: Trash2, busy: busy === 'delete', onClick: remove },
          ].filter(Boolean)} />
        </>}>
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <StatusBadge status={packet.status} /><Tag>{packet.id}</Tag>{packet.format_type !== 'GENERAL' && <span className="text-sm">{formatLabel(packet.format_type)}</span>}
          <span className="text-sm">Updated {shortTime(packet.updated_at)}{sellerApp(packet) ? <> · made in seller app <span className="font-mono text-[13px]">{sellerApp(packet)}</span></> : packet.created_by && <> · by <span className="font-mono text-[13px]">{packet.created_by}</span></>}</span>
        </span>
      </PageHeader>

      <ActionResult result={result} onClose={clearResult} />
      {packet.status === 'DRAFT' && (
        <div className="flex gap-3 rounded-2xl border border-brand/25 bg-brand-soft px-5 py-4 text-sm">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-brand-dark" />
          <div>
            <p className="font-bold text-navy">Draft: scans don&apos;t reach checkout yet</p>
            <p className="mt-0.5 text-grey">{sellerApp(packet)
              ? <>Publish makes it live at once, as when the seller app publishes it. Only the seller app edits its products.</>
              : packet.merchant
              ? <>Validate &amp; activate checks that {(packet.merchant.name || packet.merchant.provider_id)} sells every item. Buyers within {formatDistance(packet.radius_meters)} of the merchant can then order.</>
              : <>Validate &amp; activate checks that some merchant on the network stocks every item. Each scan then looks for merchants within {formatDistance(packet.radius_meters)} of the buyer.</>}</p>
          </div>
        </div>
      )}

      {/* Key facts, as demo.ion.id's hero stats: label over a bold value. */}
      <dl className={cx('grid overflow-hidden rounded-[20px] border border-line bg-white shadow-[0_14px_40px_rgba(26,43,76,0.06)] sm:grid-cols-2',
        facts.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
        {facts.map(f => (
          <div key={f.label} className="flex gap-3 border-line px-5 py-4 not-last:border-b sm:not-last:border-b-0 sm:[&:nth-child(-n+2)]:border-b lg:[&:nth-child(-n+2)]:border-b-0 lg:not-last:border-r">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-mist text-accent"><f.icon className="h-4 w-4" /></span>
            <div className="min-w-0">
              <dt className="text-xs font-semibold text-grey">{f.label}</dt>
              <dd className="mt-0.5 truncate font-display text-[17px] font-semibold tracking-[-0.02em] text-navy">{f.value}</dd>
              {f.note && <dd className="text-xs text-grey">{f.note}</dd>}
            </div>
          </div>
        ))}
      </dl>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          <Card title={<CountTitle label="Products" n={packet.items.length} />} bodyClassName="p-0">
            <ul className="divide-y divide-line">
              {packet.items.map(it => (
                <li key={it.id} className="flex items-center gap-4 px-5 py-3.5">
                  <Thumb src={it.image_url} size="h-12 w-12" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold leading-snug text-navy">{it.display_name}</p>
                    {it.price == null && <p className="text-xs text-grey">{itemRule(it, packet.merchant)}</p>}
                  </div>
                  {it.price != null && <p className="shrink-0 whitespace-nowrap font-display text-base font-semibold text-navy">{rupiah(it.price)}</p>}
                </li>
              ))}
            </ul>
            <p className="border-t border-line bg-mist/60 px-5 py-3 text-xs text-grey">Buyers choose which products and how many. Prices are from when each product was added; buyers pay the merchant&apos;s price at checkout.</p>
          </Card>

          <PacketOrders packetId={packet.id} />
        </div>
        <QrStudio packet={packet} navigate={navigate} />
      </div>
    </div>
  );
}

// CountTitle is a card title with a count chip.
function CountTitle({ label, n }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      {n != null && <span className="rounded-full bg-mist px-2 py-0.5 text-[11px] tracking-normal text-navy">{n}</span>}
    </span>
  );
}

// MoreMenu is the "⋯" button holding the rarely used, destructive actions.
function MoreMenu({ items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = e => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <Button variant="secondary" aria-label="More actions" aria-expanded={open} onClick={() => setOpen(o => !o)} className="!px-3"><MoreHorizontal className="w-5 h-5" /></Button>
      {open && (
        <div role="menu" className="toast-in absolute right-0 top-full z-30 mt-2 w-64 overflow-hidden rounded-2xl border border-line bg-white p-1.5 shadow-[0_18px_50px_rgba(26,43,76,0.18)]">
          {items.map(it => (
            <button key={it.label} type="button" role="menuitem" disabled={it.busy} onClick={() => { setOpen(false); it.onClick(); }}
              className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-rose-50 disabled:opacity-50">
              {it.busy ? <Spinner className="mt-0.5 h-4 w-4 text-rose-600" /> : <it.icon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />}
              <span>
                <span className="block text-sm font-bold text-rose-700">{it.label}</span>
                <span className="block text-xs text-grey">{it.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────── scan simulator ──────────────────────────────── */

// The simulator runs the real Oleh-oleh page (src/order/QrBuyer.jsx) in a phone
// frame: every step is live (discover, select, init, confirm).
// "New scan" reloads the frame with a new sim= value; the buyer page then
// drops the checkout it kept in sessionStorage and starts from the scan
// again. (The clears below cover a same-origin frame, as in the cloud.)
const SIM_POLL_MS = 3000;


// BecknTrail lists one order's Beckn messages as the BAP logged them
// (OUTBOUND = this BAP sent it through onix-bap, INBOUND = the seller's on_*
// callback), refreshed while open.
function BecknTrail({ transactionId, demo }) {
  const [msgs, setMsgs] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (demo) return undefined;
    let stop = false;
    const load = () => adminApi.becknMessages(transactionId).then(m => !stop && setMsgs(m)).catch(e => !stop && setError(e));
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, SIM_POLL_MS);
    return () => { stop = true; clearInterval(t); };
  }, [transactionId, demo]);

  if (demo) return <p className="px-4 pb-3 text-xs text-violet-700">Demo order: the BAP played the merchant, so no Beckn messages were sent.</p>;
  if (error) return <p className="px-4 pb-3 text-xs text-rose-700">{error.message}</p>;
  if (!msgs) return <div className="px-4 pb-3"><Spinner className="w-4 h-4 text-grey" /></div>;
  if (msgs.length === 0) return <p className="px-4 pb-3 text-xs text-grey">No Beckn messages logged yet.</p>;
  return (
    <ol className="space-y-1 px-4 pb-3">
      {msgs.map((m, i) => {
        const out = m.direction === 'OUTBOUND';
        return (
          <li key={i} className="flex items-center gap-2 font-mono text-[11px]">
            <span className="w-16 shrink-0 text-grey">{new Date(m.at).toLocaleTimeString()}</span>
            <span className={cx('w-4 shrink-0 text-center', out ? 'text-brand-dark' : 'text-brand')} title={out ? 'BAP → network (via onix-bap)' : 'network → BAP (callback)'}>{out ? '→' : '←'}</span>
            <span className="w-24 shrink-0 text-ink">{m.action}</span>
            {m.ack_status && (
              <span className={cx('rounded px-1.5 py-0.5 text-[10px] font-bold', m.ack_status === 'ACK' ? 'bg-emerald-500/15 text-brand' : 'bg-rose-500/15 text-rose-700')}>{m.ack_status}</span>
            )}
            {m.duration_ms != null && <span className="text-grey">{m.duration_ms} ms</span>}
            {m.error && <span className="truncate text-rose-700" title={m.error}>{m.error}</span>}
          </li>
        );
      })}
    </ol>
  );
}

// SimStep is one numbered step of the simulator's setup card.
function SimStep({ n, title, actions, hint, children }) {
  return (
    <div className="px-5 py-4">
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-extrabold text-brand-dark">{n}</span>
        <h3 className="flex-1 font-sans text-[15px] font-bold text-navy">{title}</h3>
        {actions}
      </div>
      {children}
      {hint && <p className="mt-3 text-xs text-grey">{hint}</p>}
    </div>
  );
}

// SimOption is a choice card with a radio mark.
function SimOption({ selected, disabled, onClick, title, detail, code }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-pressed={selected}
      className={cx('flex gap-3 rounded-2xl border px-4 py-3.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-40',
        selected ? 'border-brand bg-brand-soft shadow-[inset_0_0_0_1px_#00A651]' : 'border-line bg-white hover:border-brand/40 hover:bg-mist/60')}>
      <span className={cx('mt-0.5 grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border-2 transition-colors', selected ? 'border-brand' : 'border-line')}>
        {selected && <span className="h-2 w-2 rounded-full bg-brand" />}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-bold text-navy">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-grey">{detail}</span>
        {/* The address only on the chosen option, to keep the cards light. */}
        {code && selected && <span className="mt-2 block break-all rounded-lg bg-white/80 px-2 py-1 font-mono text-[11px] text-accent shadow-[inset_0_0_0_1px_#E2E7EE]">{code}</span>}
      </span>
    </button>
  );
}

const orderChip = state => state === 'CONFIRMED' || state === 'CONFIRM_SENT' ? 'bg-brand-soft text-brand'
  : state === 'FAILED' ? 'bg-rose-50 text-rose-700'
    : state === 'QUOTED' ? 'bg-mist text-accent' : 'bg-warn-soft text-warn-ink';

function Simulator({ id, navigate }) {
  const { data: packet, error } = useLoad(signal => adminApi.get(id, signal), [id]);
  const qr = useBlobUrl(signal => adminApi.qrPng(id, 512, signal), [id]);
  const [mode, setMode] = useState('direct'); // direct | redirect
  const [frameKey, setFrameKey] = useState(0);
  // '' = the real network; SINGLE = the packet's merchant played by the BAP
  // (only when it has QR_DEMO_ENABLED). null until known.
  const [scenario, setScenario] = useState(null);
  const { data: settings } = useLoad(signal => qrApi.settings(signal), []);
  const demoEnabled = Boolean(settings?.demo_enabled);
  const activeScenario = scenario ?? '';
  const [since, setSince] = useState(() => new Date().toISOString());
  const [orders, setOrders] = useState(null);
  const [trail, setTrail] = useState(null); // transaction id whose Beckn messages are open

  // Live activity: this packet's orders, refreshed while the page is open.
  useEffect(() => {
    let stop = false;
    const load = () => adminApi.orders(id).then(o => !stop && setOrders(o)).catch(() => {});
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, SIM_POLL_MS);
    return () => { stop = true; clearInterval(t); };
  }, [id]);

  const newScan = () => {
    try {
      sessionStorage.removeItem(`qr.checkout.${id}`);
      sessionStorage.removeItem(`qr.scanKey.${id}`);
    } catch { /* storage blocked */ }
    setSince(new Date().toISOString());
    setFrameKey(k => k + 1);
  };
  if (error) return <ErrorNote error={error} title="Could not load packet" />;
  if (!packet) return <div className="flex justify-center py-16 text-grey"><Spinner className="w-6 h-6" /></div>;

  // A demo scenario rides on the page address, which the QR redirect can't
  // carry, so demos always open by direct link. sim= forces a fresh load.
  const useRedirect = mode === 'redirect' && !activeScenario;
  const src = useRedirect
    ? packet.deep_link_url
    : `${buyerPage(id)}&sim=${frameKey}${activeScenario ? `&demo=${activeScenario}` : ''}`;
  const pickScenario = next => {
    try {
      sessionStorage.removeItem(`qr.checkout.${id}`);
      sessionStorage.removeItem(`qr.scanKey.${id}`);
    } catch { /* storage blocked */ }
    setScenario(next);
    if (next) setMode('direct');
    setSince(new Date().toISOString());
    setFrameKey(k => k + 1);
  };
  const scenarios = [
    ['', 'Real network', `Discover, select, init and confirm go over Beckn to ${packet.merchant ? merchantName(packet.merchant) : 'real merchants'}: a real order.`],
    ['SINGLE', 'Demo', `${packet.merchant ? `${packet.merchant.name || packet.merchant.provider_id}, played` : 'One merchant, played'} by this app at the packet's prices: fast checkout, nothing reaches a seller.`],
  ];
  const recent = (orders || []).slice(0, 8);
  const modes = [
    ['direct', 'Direct link', 'Recorded as a DIRECT_RESOLVE scan.', buyerPage(id)],
    ['redirect', 'Through the QR code', 'Exactly what the printed QR encodes: the scan page, where the phone picks an app.', packet.deep_link_url],
  ];

  const merchantLabel = packet.merchant ? merchantName(packet.merchant) : null;
  const setupChips = [
    activeScenario ? 'Demo' : 'Real network',
    useRedirect ? 'Through the QR code' : 'Direct link',
  ];

  return (
    <div className="space-y-6">
      <PageHeader back={<Link to="/simulator" navigate={navigate} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-grey no-underline hover:text-brand-dark"><ArrowLeft className="w-3.5 h-3.5" /> All packets to simulate</Link>}
        title={packet.title}
        actions={<>
          <a href={src} target="_blank" rel="noreferrer"><Button variant="secondary"><ExternalLink className="w-4 h-4" /> Open in new tab</Button></a>
          <Button onClick={newScan}><RotateCcw className="w-4 h-4" /> New scan</Button>
        </>}>
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <StatusBadge status={packet.status} /><Tag>{packet.id}</Tag>
          {merchantLabel && <span className="flex items-center gap-1.5 text-sm"><Store className="w-3.5 h-3.5" /> {merchantLabel}</span>}
        </span>
      </PageHeader>

      {packet.status !== 'ACTIVE' && (
        <div className="flex gap-3 rounded-2xl border border-warn-soft bg-warn-soft px-5 py-4 text-sm">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warn-ink" />
          <div>
            <p className="font-bold text-navy">This packet is {packet.status.toLowerCase()}</p>
            <p className="mt-0.5 text-grey">Scans stop at the &quot;not taking orders&quot; screen until it is validated and active.</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[420px_minmax(0,1fr)]">
        {/* The phone, on a soft stage; it scrolls with the page. */}
        <div className="min-w-0">
          <div className="relative overflow-hidden rounded-[28px] border border-line bg-[linear-gradient(160deg,#F5F7FA_0%,#E7F6EE_100%)] px-5 pb-5 pt-6">
            <div className="dot-grid pointer-events-none absolute inset-0 opacity-60" />
            <div className="relative mx-auto w-full max-w-[340px]">
              {/* A phone at a real phone's proportions (9 : 19.5). The bezel
                  is drawn over the screen's corners (a ring of bezel colour
                  around a rounded box): clipping an iframe isn't enough, as
                  the buyer page's blurred header escapes any clip in Chrome. */}
              <div className="relative overflow-hidden rounded-[32px] bg-navy-dark p-[10px] shadow-[0_30px_60px_rgba(11,20,38,0.28)]">
                <div className="relative aspect-[9/19.5] w-full">
                  <iframe key={`${frameKey}-${useRedirect ? 'r' : 'd'}`} src={src} title="Buyer phone"
                    className="absolute inset-0 block h-full w-full border-0 bg-[#F5F7FA]" />
                  <div className="pointer-events-none absolute inset-0 rounded-[22px] shadow-[0_0_0_16px_#0B1426]" />
                </div>
              </div>
            </div>
            <div className="relative mt-4 flex flex-wrap justify-center gap-1.5">
              {setupChips.map(c => <span key={c} className="max-w-full truncate rounded-full bg-white/90 px-3 py-1 text-[11px] font-semibold text-accent shadow-[inset_0_0_0_1px_#E2E7EE]">{c}</span>)}
            </div>
          </div>
          <p className="mt-2.5 text-center text-xs text-grey">The real buyer page, as a phone sees it after scanning.</p>
        </div>

        <div className="min-w-0 space-y-6">
          <Card title="Set up the scan" bodyClassName="divide-y divide-line">
            <SimStep n={1} title="Who sells"
              hint={demoEnabled ? 'Demo makes no Beckn calls. Scan and order states are real.' : 'Demo is off on this BAP (set QR_DEMO_ENABLED=true to turn it on).'}>
              <div className="grid gap-3 sm:grid-cols-2">
                {scenarios.map(([key, title, detail]) => (
                  <SimOption key={key || 'real'} selected={activeScenario === key} disabled={key !== '' && !demoEnabled}
                    onClick={() => pickScenario(key)} title={title} detail={detail} />
                ))}
              </div>
            </SimStep>

            <SimStep n={2} title="How the phone opens it"
              hint={activeScenario ? 'Demo opens by direct link: the QR redirect can’t carry it.' : null}>
              <div className="grid gap-3 sm:grid-cols-2">
                {modes.map(([key, title, detail, url]) => (
                  <SimOption key={key} selected={(useRedirect ? 'redirect' : 'direct') === key} disabled={key === 'redirect' && Boolean(activeScenario)}
                    onClick={() => { setMode(key); setSince(new Date().toISOString()); }} title={title} detail={detail} code={url} />
                ))}
              </div>
              {useRedirect && (
                <p className="mt-3 rounded-xl bg-warn-soft px-3 py-2 text-xs text-warn-ink">
                  The QR opens qr-service's scan page; picking Oleh-oleh there opens its TENANT_WEB_BASE_URL, which must be this app's /order page ({new URL(`${basePath}order`, window.location.href).href}).
                </p>
              )}
            </SimStep>
          </Card>

          <Card title={<CountTitle label="Live activity" n={recent.length || null} />}
            actions={<span className="flex items-center gap-1.5 text-xs font-semibold text-brand-dark"><span className="pulse-dot h-1.5 w-1.5 rounded-full bg-brand" /> Live</span>} bodyClassName="p-0">
            {!orders ? <div className="flex justify-center py-8"><Spinner /></div>
              : recent.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
                  <span className="grid h-11 w-11 place-items-center rounded-full bg-mist text-accent"><Receipt className="w-5 h-5" /></span>
                  <p className="max-w-sm text-sm text-grey">No checkouts yet. Go through the flow on the phone and each step shows up here.</p>
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {recent.map(o => {
                    const fresh = o.created_at >= since;
                    const open = trail === o.transaction_id;
                    return (
                      <li key={o.transaction_id} className={cx(fresh && 'bg-brand-soft/50')}>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
                          <span className={cx('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold tracking-[0.04em]', orderChip(o.state))}>
                            {o.state === 'CONFIRMED' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
                            {o.state.replace(/_/g, ' ')}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-navy">
                              {o.provider_name}
                              {o.demo_scenario && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700">DEMO</span>}
                              {fresh && <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-bold text-white">THIS SCAN</span>}
                            </p>
                            <p className="truncate text-xs text-grey">
                              {shortTime(o.created_at)} · Beckn {o.transaction_status || '—'}
                              {o.last_error && <span className="text-rose-700"> · {o.last_error}</span>}
                            </p>
                          </div>
                          <span className="font-display text-[15px] font-semibold text-navy">{rupiah(o.total)}</span>
                          <button type="button" onClick={() => setTrail(open ? null : o.transaction_id)} aria-expanded={open}
                            className={cx('inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full px-3 text-xs font-bold transition-colors',
                              open ? 'bg-navy text-white' : 'text-navy shadow-[inset_0_0_0_1px_#E2E7EE] hover:bg-mist')}>
                            Beckn messages <ChevronDown className={cx('w-3.5 h-3.5 transition-transform', open && 'rotate-180')} />
                          </button>
                        </div>
                        {open && <BecknTrail transactionId={o.transaction_id} demo={Boolean(o.demo_scenario)} />}
                      </li>
                    );
                  })}
                </ul>
              )}
          </Card>

          <Card title="Scan with a real phone">
            <div className="flex flex-col items-center gap-5 sm:flex-row">
              <div className="grid h-36 w-36 shrink-0 place-items-center rounded-2xl bg-[linear-gradient(160deg,#F5F7FA_0%,#E7F6EE_100%)] p-2.5">
                {qr.url ? <img src={qr.url} alt="Packet QR code" className="h-full w-full rounded-xl bg-white object-contain p-1.5" /> : <Spinner className="w-5 h-5 text-grey" />}
              </div>
              <div className="w-full min-w-0 flex-1 space-y-2">
                <p className="text-sm text-navy">Point a phone camera at this code to run the same flow on a real device.</p>
                <p className="break-all rounded-xl bg-mist px-3 py-2 font-mono text-xs text-accent">{packet.deep_link_url}</p>
                <p className="text-xs text-grey">The phone must be able to reach that address: set PUBLIC_BASE_URL and TENANT_WEB_BASE_URL on qr-service to this computer&apos;s LAN address.</p>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );

}

/* ─────────────────────────── printable poster ────────────────────────────── */

function Poster({ id, navigate }) {
  const { data: packet, error } = useLoad(signal => adminApi.get(id, signal), [id]);
  if (error) return <ErrorNote error={error} title="Could not load packet" />;
  if (!packet) return <div className="flex justify-center py-16"><Spinner className="w-6 h-6" /></div>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link to={`/packets/${id}`} navigate={navigate} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-grey no-underline hover:text-brand-dark"><ArrowLeft className="w-3.5 h-3.5" /> Back to packet</Link>
        <div className="flex items-center gap-3">
          {packet.status !== 'ACTIVE' && <span className="text-xs font-semibold text-warn-ink">Packet is {packet.status}: scans won't reach checkout until it's active.</span>}
          <Button onClick={() => window.print()}><Printer className="w-4 h-4" /> Print</Button>
        </div>
      </div>
      <article className="mx-auto flex aspect-[210/297] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl bg-white text-ink shadow-xl print:max-w-none print:rounded-none print:shadow-none">
        <header className="bg-navy px-8 py-6 text-white">
          <p className="text-xs font-bold tracking-[0.25em] text-emerald-300 uppercase">Scan · Pesan · Antar</p>
          <h1 className="mt-1 text-3xl leading-tight">{packet.title}</h1>
          {packet.format_type !== 'GENERAL' && <p className="mt-1 text-sm text-edge">{formatLabel(packet.format_type)}</p>}
        </header>
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 py-6">
          <img src={svgDataUrl(qrMarkSvg(packet.deep_link_url, loadLook(packet.id)))} alt="QR code" className="w-[50%]" />
        </div>
        <section className="border-t-2 border-dashed border-edge px-8 py-5">
          <h2 className="text-xs font-bold tracking-widest text-grey uppercase" style={{ fontFamily: 'inherit' }}>Isi paket · In this bundle</h2>
          <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
            {packet.items.map(it => (
              <li key={it.id} className="font-semibold">{it.display_name}</li>
            ))}
          </ul>
        </section>
        <footer className="flex items-center justify-between gap-4 bg-mist px-8 py-3 text-xs text-ink">
          <span className="font-semibold">{packet.merchant ? `Diantar oleh ${(packet.merchant.name || packet.merchant.provider_id)} · Delivered by ${(packet.merchant.name || packet.merchant.provider_id)}` : 'Diantar dari toko terdekat · From the nearest shop'}</span><span className="font-mono text-grey">{packet.id}</span>
        </footer>
      </article>
    </div>
  );
}

/* ─────────────────────────── publisher ───────────────────────────────────── */

// Publisher puts one packet into the world: its master QR (the same code
// everywhere it is posted), its print formats, and pausing or resuming it.
// id: the packet; without one, the first published packet (or any).
function Publisher({ id, navigate }) {
  const list = useLoad(signal => adminApi.list({ limit: 100 }, signal), []);
  const packets = (list.data?.packets || []).filter(p => p.status !== 'RETIRED');
  const chosen = id || (packets.find(p => p.status === 'ACTIVE') || packets[0])?.id;
  const { data: packet, error, reload, setData } = useLoad(signal => (chosen ? adminApi.get(chosen, signal) : Promise.resolve(null)), [chosen]);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(null);
  // The look shared by the master QR and its print formats.
  const [look, setLook] = useLook(packet?.id);
  const clearResult = useCallback(() => setResult(null), []);
  // Put the packet shown by default into the address, so pausing it (it is
  // then no longer "the first published one") keeps it on screen.
  useEffect(() => {
    if (id || !chosen) return;
    window.history.replaceState({}, '', `${APP}/publisher/${chosen}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, [id, chosen]);

  const act = async action => {
    setBusy(action);
    try {
      const r = await runAction(packet, action);
      setResult(r);
      if (r.packet) setData({ ...packet, ...r.packet }); else reload();
      list.reload();
    } finally { setBusy(null); }
  };

  const header = (
    <PageHeader kicker="Publisher" title={packet ? packet.title : 'Publisher'}
      actions={packets.length > 1 && (
        <select value={chosen || ''} onChange={e => navigate(`/publisher/${e.target.value}`)} aria-label="Packet"
          className={cx(inputClass(false), 'w-auto max-w-[260px] cursor-pointer')}>
          {packets.map(p => <option key={p.id} value={p.id}>{p.title} · {statusLabel(p.status)}</option>)}
        </select>
      )}>
      {packet ? (
        <span className="flex flex-wrap items-center gap-2">
          <StatusBadge status={packet.status} />
          <span>{packet.status === 'PAUSED' ? 'QR codes show a polite notice.' : packet.status === 'DRAFT' ? 'Not live yet: scans won\'t reach checkout.' : 'Live: scans open the packet.'}</span>
        </span>
      ) : 'Print and post a packet\'s QR code.'}
    </PageHeader>
  );

  if (list.error) return <ErrorNote error={list.error} title="Could not load packets" />;
  if (list.loading && !list.data) return <div className="flex justify-center py-16 text-grey"><Spinner className="w-6 h-6" /></div>;
  if (!chosen) {
    return (
      <div className="space-y-5">
        {header}
        <Card>
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <p className="font-display text-[15px] font-bold text-ink">No packets to publish yet</p>
            <p className="max-w-md text-sm text-grey">Create a packet first; its QR code and print formats appear here.</p>
            <Button onClick={() => navigate('/packets/new')}><Plus className="w-4 h-4" /> Create a packet</Button>
          </div>
        </Card>
      </div>
    );
  }
  if (error) return <div className="space-y-5">{header}<ErrorNote error={error} title="Could not load packet" /></div>;
  if (!packet) return <div className="space-y-5">{header}<div className="flex justify-center py-16 text-grey"><Spinner className="w-6 h-6" /></div></div>;

  const next = packet.status === 'ACTIVE' ? 'pause' : (packet.status === 'DRAFT' || packet.status === 'PAUSED') ? 'validate' : null;
  const nextLabel = { pause: 'Pause packet', validate: packet.status === 'PAUSED' ? 'Resume packet' : 'Check and publish' }[next];

  return (
    <div className="space-y-[14px]">
      <div className="print:hidden space-y-[14px]">
        {header}
        <div className="flex flex-wrap gap-2">
          {next && <Button variant={next === 'pause' ? 'secondary' : 'primary'} busy={busy === next} disabled={Boolean(busy)} onClick={() => act(next)}>
            {next === 'pause' ? <PauseCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />} {nextLabel}
          </Button>}
          <Button variant="secondary" onClick={() => navigate(`/packets/${packet.id}`)}>Open packet</Button>
        </div>
        <ActionResult result={result} onClose={clearResult} />
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
          <div className="min-w-0 space-y-2">
            <QrStudio packet={packet} navigate={navigate} title="Master QR" poster={false} look={look} onLook={setLook} />
            <p className="px-1 text-[13px] leading-[1.45] text-grey">One code for every place it is posted. It opens the packet, so changing the products never needs a reprint.</p>
          </div>
          <Formats packet={packet} look={look} />
        </div>
      </div>
    </div>
  );
}

// Formats: the packet's QR laid out for each print format, previewed, then
// printed at its paper size or saved as a PNG.
function Formats({ packet, look }) {
  const [key, setKey] = useState(PRINT_FORMATS[0].key);
  // The size picked for each design.
  const [sizes, setSizes] = useState({});
  const [busy, setBusy] = useState(false);
  const design = PRINT_FORMATS.find(f => f.key === key);
  const format = useMemo(() => formatOf(design, sizes[design.key]), [design, sizes]);
  const svg = useMemo(() => formatArtSvg(packet, format, look), [packet, format, look]);
  const mm = useMemo(() => codeWidthMm(packet, format, look), [packet, format, look]);
  const fileBase = [fileSlug(packet.title), format.design, format.key.toLowerCase()].filter(Boolean).join('-') + lookSuffix(look);

  // Prints the artwork alone, on a page of the format's size.
  const print = () => {
    const page = document.createElement('style');
    page.textContent = `@page { size: ${format.mm[0]}mm ${format.mm[1]}mm; margin: 0; }`;
    document.head.appendChild(page);
    const done = () => { page.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  };
  const savePng = async () => {
    setBusy(true);
    try { download(await svgToPng(svg, format.px[0]), `${fileBase}-${format.px.join('x')}.png`); } finally { setBusy(false); }
  };
  const saveSvg = () => download(new Blob([svg], { type: 'image/svg+xml' }), `${fileBase}.svg`);

  return (
    <Card title="Formats">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Format">
          {PRINT_FORMATS.map(f => <Chip key={f.key} active={f.key === key} onClick={() => setKey(f.key)}>{f.label}</Chip>)}
        </div>
        {design.sizes.length > 1 && (
          <div className="max-w-[420px]">
            <Segmented label="Size" options={design.sizes} value={format.key} onChange={k => setSizes(z => ({ ...z, [design.key]: k }))} />
          </div>
        )}
        <p className="text-[13px] leading-[1.45] text-grey">
          {format.note}{mm ? ` The code prints about ${mm} mm wide.` : ''}
        </p>
        <div className="grid place-items-center rounded-2xl bg-mist p-5">
          <img src={svgDataUrl(svg)} alt={`${design.label} ${format.label} for ${packet.title}`}
            className="w-full max-w-[300px] rounded-sm shadow-[0_14px_40px_rgba(26,43,76,0.16)]" />
        </div>
        <div className="flex flex-wrap gap-2">
          {format.mm
            ? <Button onClick={print}><Printer className="w-4 h-4" /> Print {format.paper}</Button>
            : <Button busy={busy} onClick={savePng}><Download className="w-4 h-4" /> PNG {format.px.join(' × ')}</Button>}
          <Button variant="secondary" onClick={saveSvg}><Download className="w-4 h-4" /> SVG</Button>
        </div>
        {packet.status !== 'ACTIVE' && (
          <p className="text-[13px] text-warn-ink">This packet is {statusLabel(packet.status).toLowerCase()}: a printed code shows a notice instead of the packet until it is published.</p>
        )}
      </div>
      {/* What the printer gets: the artwork alone, filling the page. */}
      {createPortal(
        <img src={svgDataUrl(svg)} alt="" className="print-art" />,
        document.body,
      )}
    </Card>
  );
}

/* ─────────────────────────── insights ────────────────────────────────────── */

// How far a checkout got, by its order state: 1 started (a quote), 2 the
// traveller's details sent, 3 order placed (paying or confirming), 4
// confirmed. A failed one counts as started only.
const ORDER_STAGE = { QUOTED: 1, FAILED: 1, INIT_SENT: 2, AWAITING_CONFIRM: 2, AWAITING_PAYMENT: 3, CONFIRM_SENT: 3, CONFIRMED: 4 };
const STAGES = ['Checkout started', 'Details entered', 'Order placed', 'Order confirmed'];
const PERIODS = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['all', 'All time']];
const ORDERS_CAP = 100; // the BAP lists a packet's newest 100 orders

const percent = (n, d) => (d ? `${((100 * n) / d).toFixed(n && n < d / 10 ? 1 : 0)}%` : '—');
const count = n => n.toLocaleString('id-ID');

// loadInsights fetches every packet (but drafts never scanned) and each
// one's orders, six packets at a time.
async function loadInsights(signal) {
  const list = await adminApi.list({ limit: 100 }, signal);
  const packets = list.packets.filter(p => p.status !== 'DRAFT');
  const rows = [];
  let failed = 0;
  for (let i = 0; i < packets.length; i += 6) {
    const batch = packets.slice(i, i + 6);
    const got = await Promise.all(batch.map(p => adminApi.orders(p.id, signal).catch(e => {
      if (e.name === 'AbortError') throw e;
      failed++;
      return null;
    })));
    batch.forEach((p, k) => rows.push({ packet: p, orders: got[k] || [] }));
  }
  return { rows, failed, more: list.total > list.packets.length, at: Date.now() };
}

// Insights: what travellers did with the packets, from their checkouts.
// Scans are not shown: qr-service records them but has no way to read them.
function Insights({ navigate }) {
  const { data, error, loading, reload } = useLoad(loadInsights, []);
  const [period, setPeriod] = useState('30');
  const [demos, setDemos] = useState(false);

  const view = useMemo(() => {
    if (!data) return null;
    const since = period === 'all' ? 0 : data.at - Number(period) * 864e5;
    const keep = o => (demos || !o.demo_scenario) && new Date(o.created_at).getTime() >= since;
    const all = [];
    const byPacket = data.rows.map(({ packet, orders }) => {
      const mine = orders.filter(keep);
      all.push(...mine);
      const done = mine.filter(o => o.state === 'CONFIRMED');
      return { packet, started: mine.length, confirmed: done.length, value: done.reduce((v, o) => v + (o.total || 0), 0), capped: orders.length >= ORDERS_CAP };
    }).filter(r => r.started > 0).sort((a, b) => b.confirmed - a.confirmed || b.started - a.started);
    const confirmed = all.filter(o => o.state === 'CONFIRMED');
    const value = confirmed.reduce((v, o) => v + (o.total || 0), 0);
    const funnel = STAGES.map((label, i) => ({ label, n: all.filter(o => (ORDER_STAGE[o.state] || 1) >= i + 1).length }));
    const tally = (list, key) => {
      const m = new Map();
      list.forEach(o => { const k = key(o); if (k) m.set(k, (m.get(k) || 0) + 1); });
      return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };
    const modes = tally(confirmed, o => (o.fulfillment_mode === 'SELF_PICKUP' ? 'Pickup' : o.fulfillment_mode ? 'Delivery' : null));
    const areas = tally(confirmed, o => o.scan_area || null).slice(0, 5);
    return { all, confirmed, value, funnel, byPacket, modes, areas, capped: byPacket.some(r => r.capped), demoCount: data.rows.reduce((n, r) => n + r.orders.filter(o => o.demo_scenario).length, 0) };
  }, [data, period, demos]);

  const header = (
    <PageHeader kicker="Insights" title="Insights"
      actions={<Button variant="secondary" onClick={reload} busy={loading} aria-label="Refresh"><RefreshCw className="w-4 h-4" /></Button>}>
      What travellers did after scanning: checkouts and orders across all packets.
    </PageHeader>
  );
  if (error) return <div className="space-y-5">{header}<ErrorNote error={error} title="Could not load insights" /></div>;
  if (!view) return <div className="space-y-5">{header}<div className="flex justify-center py-16 text-grey"><Spinner className="w-6 h-6" /></div></div>;

  const started = view.all.length;
  const done = view.confirmed.length;
  const top = Math.max(1, ...view.byPacket.map(r => r.confirmed));

  return (
    <div className="space-y-[14px]">
      {header}
      <div className="flex flex-wrap items-center gap-2">
        {PERIODS.map(([k, label]) => <Chip key={k} active={period === k} onClick={() => setPeriod(k)}>{label}</Chip>)}
        <label className="ml-auto flex min-h-11 cursor-pointer items-center gap-2 text-[13px] text-ink">
          <input type="checkbox" className="h-4 w-4 accent-brand" checked={demos} onChange={e => setDemos(e.target.checked)} />
          Include simulator demos{view.demoCount ? ` (${view.demoCount})` : ''}
        </label>
      </div>
      {data.failed > 0 && <Alert tone="warning" title={`Orders of ${data.failed} ${data.failed === 1 ? 'packet' : 'packets'} could not be loaded`}>The figures below leave them out. Refresh to try again.</Alert>}

      <div className="grid gap-[14px] sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Checkouts started" value={count(started)} note={`from ${view.byPacket.length} ${view.byPacket.length === 1 ? 'packet' : 'packets'}`} />
        <Stat label="Confirmed orders" value={count(done)} note={started ? `${percent(done, started)} of checkouts` : 'none yet'} />
        <Stat label="Checkout to order" value={percent(done, started)} note={`${count(done)} of ${count(started)}`} />
        <Stat label="Order value" value={rupiahShort(view.value)} note={done ? `about ${rupiah(Math.round(view.value / done))} each` : 'confirmed orders only'} />
      </div>

      {started === 0 ? (
        <Card>
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <p className="font-display text-[15px] font-bold text-ink">No checkouts {period === 'all' ? 'yet' : 'in this period'}</p>
            <p className="max-w-md text-sm text-grey">
              {view.demoCount && !demos ? 'Simulator demos are left out: tick "Include simulator demos" to count them.' : 'Each checkout started from a packet\'s QR code is counted here.'}
            </p>
          </div>
        </Card>
      ) : (
        <div className="grid gap-[14px] lg:grid-cols-2">
          <Card title="From checkout to order">
            <div className="space-y-3">
              {view.funnel.map(f => <Bar key={f.label} label={f.label} value={`${count(f.n)} · ${percent(f.n, started)}`} share={f.n / started} />)}
              <p className="text-[13px] leading-[1.45] text-grey">{funnelNote(view.funnel)}</p>
            </div>
          </Card>
          <Card title="Orders by packet">
            <div className="space-y-3">
              {view.byPacket.slice(0, 6).map(r => (
                <Bar key={r.packet.id} tone="brand" share={r.confirmed / top}
                  label={<Link to={`/packets/${r.packet.id}`} navigate={navigate} className="text-ink no-underline hover:text-brand-dark hover:underline">{r.packet.title}</Link>}
                  value={`${count(r.confirmed)} of ${count(r.started)}${r.value ? ` · ${rupiahShort(r.value)}` : ''}`} />
              ))}
              {view.byPacket.length > 6 && <p className="text-[13px] text-grey">and {view.byPacket.length - 6} more packets</p>}
            </div>
          </Card>
          {view.modes.length > 0 && (
            <Card title="Pickup or delivery">
              <div className="space-y-3">
                {view.modes.map(([label, n]) => <Bar key={label} label={label} value={`${count(n)} · ${percent(n, done)}`} share={n / done} />)}
              </div>
            </Card>
          )}
          {view.areas.length > 0 && (
            <Card title="Where travellers ordered">
              <div className="space-y-3">
                {view.areas.map(([label, n]) => <Bar key={label} tone="brand" label={label} value={count(n)} share={n / view.areas[0][1]} />)}
              </div>
            </Card>
          )}
        </div>
      )}

      <p className="text-[13px] leading-[1.45] text-grey">
        Counts only, no traveller identities. Each packet&apos;s {ORDERS_CAP} most recent checkouts{view.capped ? ' (some packets have more, so older ones are left out)' : ''}{data.more ? '; the first 100 packets' : ''}.
        Scans are not counted yet: qr-service records them but does not report them.
      </p>
    </div>
  );
}

// funnelNote names the step that loses the most checkouts.
function funnelNote(funnel) {
  let worst = null;
  for (let i = 1; i < funnel.length; i++) {
    const lost = funnel[i - 1].n - funnel[i].n;
    if (lost > 0 && (!worst || lost > worst.lost)) worst = { lost, from: funnel[i - 1].label, to: funnel[i].label };
  }
  return worst
    ? `The biggest drop is from "${worst.from.toLowerCase()}" to "${worst.to.toLowerCase()}": ${count(worst.lost)} ${worst.lost === 1 ? 'checkout' : 'checkouts'}.`
    : 'Every checkout went all the way to a confirmed order.';
}

// Bar: a label and value over a 10px track, filled to share (0..1).
function Bar({ label, value, share, tone = 'navy' }) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="min-w-0 truncate">{label}</span>
        <strong className="shrink-0 font-semibold text-ink">{value}</strong>
      </div>
      <div className="h-2.5 rounded-full bg-pick">
        <div className={cx('h-2.5 rounded-full', tone === 'brand' ? 'bg-brand' : 'bg-navy')} style={{ width: `${Math.max(share > 0 ? 2 : 0, Math.min(1, share) * 100)}%` }} />
      </div>
    </div>
  );
}

// rupiahShort: a large amount as Rp 6,4 juta or Rp 1,2 miliar (in
// Indonesian "M" means miliar, so the units are written out).
function rupiahShort(n) {
  if (n >= 1e9) return `Rp ${(n / 1e9).toFixed(1).replace('.', ',')} miliar`;
  if (n >= 1e6) return `Rp ${(n / 1e6).toFixed(1).replace('.', ',')} juta`;
  return rupiah(n);
}
