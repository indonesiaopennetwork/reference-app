import { useState, useEffect, useCallback, useMemo, Fragment } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  LayoutDashboard, ShoppingBag, Package, MessageSquare,
  ChevronRight, TrendingUp, Clock, CheckCircle2, AlertCircle,
  RefreshCw, X, ChevronLeft, ChevronRight as ChevronRightIcon,
  Upload, Plus, Trash2, Eye, Search,
  Store, Tag,
  ArrowRight, Circle, Star, Ticket, Ban, Wand2,
  BookOpen, Send, ArrowLeft, ExternalLink,
  ChevronDown, Copy, Check, Scale, Pencil, Compass, Lock,
  PauseCircle, PlayCircle, Layers, FileText, MapPin,
  QrCode, ArrowUp, ArrowDown, Download,
} from 'lucide-react'
import { captureTokenFromUrl, getToken, getIdToken, clearToken, redirectToLogin, basePath } from './auth.js'
import Tour from './Tour.jsx'
import { useReconSelection, inDateRange } from './reconSelection.js'
import { BatchSettlements, AnswerSummary, CollectionChip } from './ReconDetails.jsx'
import UserProfileMenu from './UserProfileMenu.jsx'
import { CrcSelect, CrcAttributes, crcByCode, crcResourceAttributes, crcFormValues, CRC_FIELD, CustomAttributes, customAttributes, customFormRows, CUSTOM_ATTRIBUTES_FIELD } from './CrcFields.jsx'
import { CRC_AUTOFILL } from './crcSamples.js'
import { useI18n, rich, LanguageToggle, tNow, localeNow } from './i18n.jsx'

const API_BASE = `${basePath}api/v1`
const BRAND = 'linear-gradient(135deg,#00b8e6 0%,#1e2fa0 100%)'
const BRAND2 = 'linear-gradient(135deg,#e6006e 0%,#7c3aed 100%)'

// ─── helpers ────────────────────────────────────────────────────────────────

async function apiFetch(path, opts = {}) {
  const token = getToken()
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...opts,
  })
  if (res.status === 401) {
    // Token missing/expired/invalid -- nothing to recover client-side,
    // send the seller back through landing-page's login redirect.
    clearToken()
    redirectToLogin()
    throw new Error('unauthorized')
  }
  if (!res.ok) { const b = await res.text(); throw new Error(b || res.statusText) }
  return res.json()
}

// LIVE_EVERY is how often a live page (useApi with { live: true }) refreshes
// its data in the background, so changes made elsewhere -- the buyer app's
// answers, automatic delivery and completion, reconciliation replies -- show
// without reloading the page.
const LIVE_EVERY = 5000

function useApi(path, deps = [], { live = false } = {}) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const load = useCallback(async () => {
    if (!path) return
    setLoading(true); setError(null)
    try { setData(await apiFetch(path)) }
    catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }, [path, ...deps]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load().catch(e => console.error(e)) }, [load])

  // Live pages refresh quietly (no spinner; a failed refresh keeps what is
  // shown) every LIVE_EVERY while the tab is visible, and when it comes back.
  useEffect(() => {
    if (!live || !path) return
    const refresh = () => {
      if (document.hidden) return
      apiFetch(path).then(d => { setData(d); setError(null) }).catch(() => { })
    }
    const timer = setInterval(refresh, LIVE_EVERY)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [live, path, ...deps]) // eslint-disable-line react-hooks/exhaustive-deps

  return { data, loading, error, reload: load }
}

// The logged-in seller's own provider ({id, name}) -- /providers is scoped to
// it server-side. Used to fill provider fields instead of hard-coded seeds.
function useOwnProvider() {
  const { data } = useApi('/providers')
  return data?.items?.[0] || null
}

const fmtDate = ts => {
  if (!ts) return '—'
  const d = new Date(ts)
  return d.toLocaleDateString(localeNow(), { day: '2-digit', month: 'short', year: 'numeric' })
    + ' ' + d.toLocaleTimeString(localeNow(), { hour: '2-digit', minute: '2-digit' })
}

const fmtDateShort = ts => {
  if (!ts) return '—'
  return new Date(ts).toLocaleDateString(localeNow(), { day: '2-digit', month: 'short', year: 'numeric' })
}

function fmtName(obj) {
  if (!obj) return '—'
  if (typeof obj === 'string') { try { obj = JSON.parse(obj) } catch { return obj } }
  return obj?.name || obj?.code || obj?.descriptor?.name || '—'
}

// ─── base components ─────────────────────────────────────────────────────────

function StatusBadge({ status }) {
  const { t } = useI18n()
  const map = {
    ACTIVE: { cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25', dot: 'bg-emerald-400' },
    DRAFT: { cls: 'bg-amber-500/15  text-amber-400  border-amber-500/25', dot: 'bg-amber-400' },
    // QR packets
    PAUSED: { cls: 'bg-orange-500/15 text-orange-400 border-orange-500/25', dot: 'bg-orange-400' },
    CANCELLED: { cls: 'bg-red-500/15    text-red-400    border-red-500/25', dot: 'bg-red-400' },
    COMPLETE: { cls: 'bg-sky-500/15    text-sky-400    border-sky-500/25', dot: 'bg-sky-400' },
    ACK: { cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25', dot: 'bg-emerald-400' },
    NACK: { cls: 'bg-red-500/15    text-red-400    border-red-500/25', dot: 'bg-red-400' },
    // reconciliation batches
    SENT: { cls: 'bg-sky-500/15    text-sky-400    border-sky-500/25', dot: 'bg-sky-400' },
    SENDING: { cls: 'bg-sky-500/15    text-sky-400    border-sky-500/25', dot: 'bg-sky-400' },
    PENDING: { cls: 'bg-amber-500/15  text-amber-400  border-amber-500/25', dot: 'bg-amber-400' },
    AGREED: { cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25', dot: 'bg-emerald-400' },
    ADJUSTED: { cls: 'bg-violet-500/15 text-violet-400 border-violet-500/25', dot: 'bg-violet-400' },
    DISPUTED: { cls: 'bg-red-500/15    text-red-400    border-red-500/25', dot: 'bg-red-400' },
    FAILED: { cls: 'bg-red-500/15    text-red-400    border-red-500/25', dot: 'bg-red-400' },
  }
  const s = map[status] || { cls: 'bg-slate-500/15 text-slate-400 border-slate-500/25', dot: 'bg-slate-400' }
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${s.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />
      {status ? t(status) : '—'}
    </span>
  )
}

function Card({ children, className = '', style, ...rest }) {
  return (
    <div className={`bg-[#111827] border border-white/[0.07] rounded-2xl ${className}`} style={style} {...rest}>
      {children}
    </div>
  )
}

function LoadingSpinner({ label }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 gap-3">
      <div className="w-8 h-8 rounded-full border-2 border-slate-700 border-t-cyan-400 animate-spin" />
      {label && <p className="text-xs text-slate-500">{label}</p>}
    </div>
  )
}

function ErrorBox({ message, onRetry }) {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-3 bg-red-500/10 border border-red-500/20 rounded-xl p-4 text-sm text-red-400">
      <AlertCircle size={16} className="shrink-0" />
      <span className="flex-1 text-xs">{message}</span>
      {onRetry && <button onClick={onRetry} className="text-xs font-semibold underline underline-offset-2 shrink-0">{t('Retry')}</button>}
    </div>
  )
}

function SectionTitle({ children }) {
  return (
    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-3">{children}</p>
  )
}

// JsonViewerModal: an overlay showing JSON as a collapsible tree, with
// expand/collapse-all and copy-to-clipboard buttons. `content` is the raw
// object to display; `loading`/`error` let the caller drive the fetch state
// from outside.
function JsonViewerModal({ title, subtitle, content, loading, error, onClose }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const pretty = content ? JSON.stringify(content, null, 2) : ''

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(pretty)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* ignore -- clipboard may be unavailable */ }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl border border-white/[0.08] bg-slate-900 shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-white/[0.06]">
          <div className="min-w-0">
            <p className="text-sm font-bold text-white">{title}</p>
            {subtitle && <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {content && (
              <button onClick={() => setCollapsed(c => !c)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20 transition-colors">
                {collapsed ? t('Expand all') : t('Collapse all')}
              </button>
            )}
            {content && (
              <button onClick={handleCopy}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20 transition-colors">
                {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? t('Copied!') : t('Copy')}
              </button>
            )}
            <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white transition-colors">
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto p-5">
          {loading ? <LoadingSpinner label={t('Loading…')} /> : error ? <ErrorBox message={error} /> : (
            content && (
              <div className="pl-3 text-[11px] leading-relaxed font-mono text-slate-300 whitespace-pre">
                {/* key remounts the tree so expand/collapse all resets every node */}
                <JsonNode key={collapsed ? 'collapsed' : 'expanded'} value={content} depth={0} last collapsed={collapsed} />
              </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}

function Pagination({ page, totalPages, onPage, total, limit }) {
  const { t } = useI18n()
  if (totalPages <= 1) return null
  return (
    <div className="flex items-center justify-between px-5 py-3 border-t border-white/[0.06]">
      <span className="text-xs text-slate-500">{t('{total} total · page {page}/{totalPages}', { total, page, totalPages })}</span>
      <div className="flex gap-1.5">
        <button disabled={page <= 1} onClick={() => onPage(p => p - 1)}
          className="p-1.5 rounded-lg border border-white/[0.08] text-slate-400 hover:text-white disabled:opacity-30 transition-colors">
          <ChevronLeft size={14} />
        </button>
        <button disabled={page >= totalPages} onClick={() => onPage(p => p + 1)}
          className="p-1.5 rounded-lg border border-white/[0.08] text-slate-400 hover:text-white disabled:opacity-30 transition-colors">
          <ChevronRightIcon size={14} />
        </button>
      </div>
    </div>
  )
}

// ─── Sidebar ─────────────────────────────────────────────────────────────────

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, desc: 'Stats & insights' },
  { id: 'catalogs', label: 'Catalogs', icon: BookOpen, desc: 'Manage & publish' },
  { id: 'orders', label: 'Orders', icon: ShoppingBag, desc: 'Manage contracts' },
  { id: 'inventory', label: 'Inventory', icon: Package, desc: 'Resources & offers' },
  { id: 'qr', label: 'QR Packets', icon: QrCode, desc: 'Printed QR price lists' },
  { id: 'reconciliation', label: 'Reconciliation', icon: Scale, desc: 'Settle with buyer apps' },
  { id: 'support', label: 'Support Tickets', icon: Ticket, desc: 'Customer support' },
  { id: 'ratings', label: 'Ratings', icon: Star, desc: 'Order ratings' },
  { id: 'messages', label: 'Message Log', icon: MessageSquare, desc: 'Protocol audit' },
]

// First-visit walkthrough of each dashboard section (see Tour.jsx). A step's
// `page` opens that section; `target` is the data-tour element to spotlight.
// The catalog part is hands-on: the user clicks the real buttons (Auto-fill
// does the typing) and ends up with a sample catalog published to the network.
const onPage = p => ({ page }) => page === p
const tourSteps = t => [
  {
    eyebrow: t('Welcome'), title: t('Your seller dashboard'),
    body: <p>{t("This is where you sell on the ION network: publish what you sell, fulfil the orders buyer apps send you, and get paid. This tour shows each section, and you'll publish a sample catalog along the way. It takes about three minutes.")}</p>
  },
  {
    eyebrow: t('Overview'), page: 'overview', target: 'nav-overview', title: t('Overview'),
    body: <p>{t("Your business at a glance: active and pending orders, today's volume and recent activity.")}</p>
  },

  {
    eyebrow: t('Catalogs'), page: 'catalogs', target: 'nav-catalogs', title: t("Let's publish a catalog"),
    skip: { label: t('Skip this part'), to: 'orders' },
    body: <><p>{rich(t("Buyers find you through your <b>catalog</b>. You'll now publish a sample one in four steps: create the catalog, add a product, give it an offer, then publish."))}</p><p className="text-slate-400">{rich(t('You click; <b>Auto-fill</b> does the typing.'))}</p></>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 1 }), page: 'catalogs', target: 'create-catalog', until: onPage('create_catalog'), waitLabel: t('Click Create Catalog'),
    title: t('Create a catalog'),
    body: <p>{rich(t('Click <b>Create Catalog</b>. You can have several catalogs, for example one per store or product line.'))}</p>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 1 }), target: 'catalog-autofill', action: 'click', waitLabel: t('Click Auto-fill Sample'),
    title: t('Fill in the details'),
    body: <p>{rich(t('A catalog needs an ID, a name and a validity period. Your provider details come from your account. Click <b>Auto-fill Sample</b> to fill in an example.'))}</p>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 1 }), target: 'catalog-submit', until: onPage('catalog_detail'), waitLabel: t('Click Create'),
    title: t('Save the catalog'),
    body: <p>{rich(t("The form is filled in. Click <b>Create Catalog & Add Products</b>. The catalog is saved as a <b>Draft</b>; buyers can't see it until you publish."))}</p>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 2 }), target: 'add-product', until: onPage('add_product'), waitLabel: t('Click Add Product'),
    title: t('Add a product'),
    body: <p>{rich(t("Your catalog is created, but it's empty. Click <b>Add Product</b>."))}</p>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 2 }), target: 'product-autofill', action: 'click', waitLabel: t('Click Auto-fill'),
    title: t('Describe the product'),
    body: <p>{rich(t('A product has a name, descriptions, an image, stock, and details like brand, weight and packaging. Click <b>Auto-fill</b> for a sample product.'))}</p>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 2 }), target: 'product-submit', until: onPage('add_offer'), waitLabel: t('Click Save'),
    title: t('Save the product'),
    body: <p>{rich(t('Click <b>Save Resource → Setup Offer</b>. The product is saved and you go straight to its offer.'))}</p>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 3 }), target: 'offer-autofill', action: 'click', waitLabel: t('Click Auto-fill'),
    title: t('Create the offer'),
    body: <p>{rich(t('The <b>offer</b> is how you sell the product: its price, tax and policies. The product is already linked. Click <b>Auto-fill</b>.'))}</p>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 3 }), target: 'offer-price', title: t('The price'),
    body: <p>{t("The price is before tax; the tax (PPN 12% by default) is set below it. The buyer's total, including tax, is worked out for you.")}</p>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 3 }), target: 'offer-policies', title: t('Your policies'),
    body: <><p>{rich(t('Under <b>Policies & Serviceability</b>, decide whether returns and cancellations are allowed, their windows, the cancellation cutoff and any restocking fee. Also set COD and your delivery area and hours.'))}</p><p className="text-slate-400">{t('These rules decide cancellations and returns automatically later. No approval is needed.')}</p></>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 3 }), target: 'offer-submit', until: onPage('catalog_detail'), waitLabel: t('Click Add Offer'),
    title: t('Save the offer'),
    body: <p>{rich(t('Click <b>Add Offer to Catalog</b>.'))}</p>
  },
  {
    eyebrow: t('Publish · {n} of 4', { n: 4 }), target: 'publish', until: () => !!document.querySelector('[data-tour="published-badge"]'), waitLabel: t('Click Publish'),
    title: t('Publish to Network'),
    body: <><p>{rich(t('Your catalog now has a product with an offer. Click <b>Publish to Network</b> and confirm.'))}</p><p className="text-slate-400">{t('Buyer apps on the network can then find it and place orders. You can keep editing and publish updates any time.')}</p></>
  },
  {
    eyebrow: t('Published'), target: 'published-badge', title: t("You're live"),
    body: <><p>{rich(t('Your catalog is <b>Published</b>: buyers can find it now.'))}</p><p className="text-slate-400">{t('You can still add products, edit existing ones, and click Update on Network any time to push your changes live.')}</p></>
  },

  {
    id: 'orders', eyebrow: t('Orders'), page: 'orders', target: 'nav-orders', title: t('Orders'),
    body: <><p>{rich(t('Orders arrive here once a buyer confirms. Open one and move it <b>Packed → Shipped</b>; it becomes <b>Delivered</b> automatically.'))}</p><p className="text-slate-400">{t("Cancellations and returns follow your offer's policies. You'll see the outcome here.")}</p></>
  },
  {
    eyebrow: t('Inventory'), page: 'inventory', target: 'nav-inventory', title: t('Inventory'),
    body: <p>{t('Everything you sell across catalogs: products, offers and live stock. Stock goes down when an order is confirmed and back up when one is cancelled or returned.')}</p>
  },
  {
    eyebrow: t('Reconciliation'), page: 'reconciliation', target: 'nav-reconciliation', title: t('Get paid'),
    body: <p>{rich(t("After delivery plus your settlement window, an order's payment falls <b>due</b>. Propose your figures to the buyer app (it can also propose its own); when both sides agree and the exchange is final, SEAM has the PJP pay you from the held funds."))}</p>
  },
  {
    eyebrow: t('Support'), page: 'support', target: 'nav-support', title: t('Support tickets'),
    body: <p>{t('Help requests buyers raise about their orders.')}</p>
  },
  {
    eyebrow: t('Ratings'), page: 'ratings', target: 'nav-ratings', title: t('Ratings'),
    body: <p>{t('How buyers rated their orders.')}</p>
  },
  {
    eyebrow: t('Message Log'), page: 'messages', target: 'nav-messages', title: t('Message Log'),
    body: <p>{t("Every Beckn message you sent or received, with its full payload. Useful when something doesn't look right.")}</p>
  },
  {
    eyebrow: t('Done'), target: 'tour-button', title: t("You're all set"),
    body: <p>{t('Start by creating your first catalog. You can run this tour again any time from here.')}</p>
  },
]
const TOUR_DONE_KEY = 'bpp.tourDone'

function Sidebar({ active, onNav, open, onClose, onTour }) {
  const { t } = useI18n()
  const ownProvider = useOwnProvider()
  const bapBaseUrl = window.__env__?.BAP_URL || import.meta.env.VITE_BAP_URL || '#'
  const bapUrl = (() => {
    if (bapBaseUrl === '#') return '#'
    const params = new URLSearchParams()
    const tok = getToken()
    const idTok = getIdToken()
    if (tok) params.set('token', tok)
    if (idTok) params.set('id_token', idTok)
    if (ownProvider?.id) params.set('providerId', ownProvider.id)
    const qs = params.toString()
    // `<base>/?...`, like landing-page: in the cloud BAP_URL is .../tsp/remiges/cn,
    // and ion-landing-page's 301 from /cn to /cn/ drops the query (and the token).
    return `${bapBaseUrl.replace(/\/+$/, '')}/${qs ? `?${qs}` : ''}`
  })()
  // Escape closes the mobile drawer, like a click on its backdrop.
  useEffect(() => {
    if (!open || !onClose) return
    const onKey = e => { if (e.key === 'Escape') onClose() }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [open, onClose])
  const navContent = (
    <>
      {/* Logo */}
      <div className="px-5 pt-5 pb-4 border-b border-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-lg font-bold text-white tracking-tight truncate">
            ION <span className="font-normal text-slate-400">{t('Reference App')}</span>
          </span>
          {onClose && (
            <button onClick={onClose} className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:text-white">
              <X size={18} />
            </button>
          )}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
          <p className="text-[10px] text-slate-500 font-medium truncate">{t('BPP Admin · ION Network')}</p>
          <LanguageToggle className="ml-auto" />
        </div>
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
        {NAV_ITEMS.map(({ id, label, icon: Icon, desc }) => {
          const isActive = active === id || (id === 'catalogs' && ['catalog_detail', 'create_catalog', 'add_product', 'add_family', 'add_offer', 'edit_product', 'edit_offer', 'publish'].includes(active))
          return (
            <button key={id} data-tour={`nav-${id}`} onClick={() => { onNav(id); onClose?.() }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all group ${isActive ? 'text-white' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                }`}
              style={isActive ? { background: 'rgba(0,184,230,0.12)', border: '1px solid rgba(0,184,230,0.25)' } : {}}
            >
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-all ${isActive ? '' : 'bg-slate-900 group-hover:bg-white/[0.07]'
                }`}
                style={isActive ? { background: 'rgba(0,184,230,0.2)' } : {}}>
                <Icon size={15} style={isActive ? { color: '#00b8e6' } : {}} />
              </div>
              <div className="flex-1 min-w-0 text-left">
                <p className="text-sm leading-none">{t(label)}</p>
                <p className={`text-[10px] mt-0.5 truncate ${isActive ? 'text-cyan-400/60' : 'text-slate-600'}`}>{t(desc)}</p>
              </div>
              {isActive && <ChevronRight size={13} style={{ color: '#00b8e6', flexShrink: 0 }} />}
            </button>
          )
        })}
      </nav>

      {/* Footer */}
      <div className="px-4 py-3 border-t border-white/[0.06] space-y-3">
        <button data-tour="tour-button" onClick={() => { onClose?.(); onTour?.() }}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-cyan-300 transition-all bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/20 hover:border-cyan-500/40">
          <Compass size={13} className="shrink-0" /> <span className="truncate">{t('Take the tour')}</span>
        </button>
        <a
          href={bapUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-emerald-400 transition-all bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 hover:border-emerald-500/40"
        >
          <ExternalLink size={13} /> {t('Go to BAP APP')}
        </a>
        <UserProfileMenu />
        <p className="text-[10px] text-slate-600 text-center">Beckn Protocol v2.0 · ION Retail</p>
      </div>
    </>
  )

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 z-40 flex-col w-64 border-r border-white/[0.06]"
        style={{ background: '#0a0e1a' }}>
        {navContent}
      </aside>

      {/* Mobile drawer */}
      {open && (
        <>
          <div role="presentation" className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={onClose} />
          <aside className="fixed inset-y-0 left-0 z-50 flex flex-col w-72 border-r border-white/[0.06] lg:hidden"
            style={{ background: '#0a0e1a' }}>
            {navContent}
          </aside>
        </>
      )}
    </>
  )
}

// ─── PageHeader ───────────────────────────────────────────────────────────────

function PageHeader({ title, subtitle, action, breadcrumb }) {
  return (
    <div className="flex items-start justify-between gap-3 mb-7">
      <div className="min-w-0">
        {breadcrumb && <p className="text-[10px] font-semibold uppercase tracking-widest mb-1.5" style={{ color: '#00b8e6' }}>{breadcrumb}</p>}
        <h1 className="text-2xl font-bold text-white leading-tight">{title}</h1>
        {subtitle && <p className="text-sm text-slate-400 mt-1">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

// ─── Overview ────────────────────────────────────────────────────────────────

function StatCard({ label, value, icon: Icon, gradient, sub, onClick, loading }) {
  const { t } = useI18n()
  const Wrap = onClick ? 'button' : 'div'
  return (
    <Wrap onClick={onClick}
      className={`relative w-full text-left rounded-2xl p-5 border border-white/[0.07] overflow-hidden transition-all
        ${onClick ? 'cursor-pointer hover:border-white/[0.14] hover:shadow-lg active:scale-[0.98]' : ''}`}
      style={{ background: '#111827' }}
    >
      {/* Glow blob */}
      <div className="absolute -right-4 -top-4 w-24 h-24 rounded-full opacity-10 blur-xl"
        style={{ background: gradient }} />

      <div className="relative flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">{label}</p>
          <p className="text-4xl font-bold text-white mt-1.5 leading-none">
            {loading ? <span className="inline-block w-12 h-8 rounded bg-slate-700/60 animate-pulse" /> : (value ?? '—')}
          </p>
          {sub && <p className="text-xs text-slate-500 mt-2">{sub}</p>}
        </div>
        <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
          style={{ background: gradient + '33' }}>
          <Icon size={18} style={{ color: 'white', opacity: 0.9 }} />
        </div>
      </div>
      {onClick && (
        <div className="relative mt-4 flex items-center gap-1 text-[11px] font-semibold"
          style={{ color: '#00b8e6' }}>
          {t('View details')} <ArrowRight size={11} />
        </div>
      )}
    </Wrap>
  )
}

function FunnelCard({ funnel, loading }) {
  const { t } = useI18n()
  const steps = [
    { key: 'select', label: 'Select', color: '#00b8e6', emoji: '🔍' },
    { key: 'init', label: 'Init', color: '#7c3aed', emoji: '📋' },
    { key: 'confirm', label: 'Confirm', color: '#10b981', emoji: '✅' },
  ]
  const max = Math.max(1, ...steps.map(s => funnel?.[s.key] ?? 0))
  const selectCount = funnel?.select ?? 0
  const confirmCount = funnel?.confirm ?? 0
  const convRate = selectCount > 0 ? Math.round((confirmCount / selectCount) * 100) : 0

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between mb-4">
        <SectionTitle>{t('Conversion Funnel')}</SectionTitle>
        {!loading && (
          <span className="text-xs font-bold px-2.5 py-1 rounded-full"
            style={{ background: 'rgba(16,185,129,0.15)', color: '#10b981' }}>
            {t('{rate}% conversion', { rate: convRate })}
          </span>
        )}
      </div>
      {loading ? <LoadingSpinner /> : (
        <div className="space-y-4">
          {steps.map(({ key, label, color, emoji }, idx) => {
            const val = funnel?.[key] ?? 0
            const pct = (val / max) * 100
            const drop = idx > 0 ? steps[idx - 1].key : null
            const dropVal = drop ? (funnel?.[drop] ?? 0) : null
            const dropPct = dropVal > 0 ? Math.round(((dropVal - val) / dropVal) * 100) : null
            return (
              <div key={key}>
                <div className="flex justify-between items-center text-xs mb-1.5">
                  <span className="text-slate-300 font-medium flex items-center gap-1.5">
                    {emoji} {label}
                  </span>
                  <div className="flex items-center gap-2">
                    {dropPct !== null && dropPct > 0 && (
                      <span className="text-red-400 text-[10px]">−{dropPct}%</span>
                    )}
                    <span className="font-bold text-white">{val}</span>
                  </div>
                </div>
                <div className="h-2.5 bg-slate-800 rounded-full overflow-hidden">
                  <motion.div
                    className="h-full rounded-full"
                    style={{ background: color }}
                    initial={{ width: 0 }}
                    animate={{ width: `${pct}%` }}
                    transition={{ duration: 0.8, ease: 'easeOut', delay: idx * 0.1 }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}

function ActivityRow({ o, onView }) {
  return (
    <div className="flex items-center gap-3 py-3 border-b border-white/[0.05] last:border-0 group">
      <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 text-sm"
        style={{ background: 'rgba(0,184,230,0.1)' }}>
        {o.status === 'ACTIVE' ? '✅' : o.status === 'DRAFT' ? '⏳' : o.status === 'CANCELLED' ? '❌' : '📦'}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-slate-200 truncate">{o.bap_id}</p>
        <p className="text-[11px] text-slate-500 font-mono">{o.transaction_id?.slice(0, 12)}…</p>
      </div>
      <div className="flex flex-col items-end gap-1 shrink-0">
        <StatusBadge status={o.status} />
        <p className="text-[10px] text-slate-600">{fmtDateShort(o.created_at?.Time || o.created_at)}</p>
      </div>
      <button onClick={() => onView(o)} className="opacity-0 group-hover:opacity-100 transition-opacity ml-1 text-cyan-400">
        <Eye size={14} />
      </button>
    </div>
  )
}

function OverviewPage({ onNav }) {
  const { t } = useI18n()
  const { data: stats, loading: sLoad, error: sErr, reload } = useApi('/dashboard/stats', [], { live: true })
  const { data: orders } = useApi('/orders?limit=6', [], { live: true })
  const { data: supportData } = useApi('/support-tickets?page=1&limit=1')
  const { data: ratingsData } = useApi('/ratings?page=1&limit=1')
  const totalTickets = supportData?.total ?? null
  const totalRatings = ratingsData?.total ?? null

  return (
    <div>
      <PageHeader
        breadcrumb={t('BPP Admin · Dashboard')}
        title={t('Overview')}
        subtitle={t('Live snapshot of your seller activity on the ION network')}
        action={
          <button onClick={reload}
            className="shrink-0 whitespace-nowrap flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition-colors px-3 py-1.5 rounded-lg border border-white/[0.07] hover:border-white/20">
            <RefreshCw size={12} className={sLoad ? 'animate-spin' : ''} />
            {t('Refresh')}
          </button>
        }
      />

      {sErr && <div className="mb-4"><ErrorBox message={sErr} onRetry={reload} /></div>}

      {/* Stock alerts */}
      {!sLoad && (stats?.out_of_stock > 0 || stats?.low_stock > 0) && (
        <div className="mb-5 flex flex-wrap gap-3">
          {stats?.out_of_stock > 0 && (
            <button onClick={() => onNav('inventory', { initialTab: 'availability' })}
              className="flex items-center gap-2 text-sm font-semibold px-4 py-2 rounded-xl transition-all hover:opacity-90"
              style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.25)', color: '#ef4444' }}>
              <AlertCircle size={14} />
              {t(stats.out_of_stock === 1 ? '{count} product out of stock — view availability' : '{count} products out of stock — view availability', { count: stats.out_of_stock })}
            </button>
          )}
          {stats?.low_stock > 0 && (
            <button onClick={() => onNav('inventory', { initialTab: 'availability' })}
              className="flex items-center gap-2 text-sm font-semibold px-4 py-2 rounded-xl transition-all hover:opacity-90"
              style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.25)', color: '#f59e0b' }}>
              <AlertCircle size={14} />
              {t(stats.low_stock === 1 ? '{count} product low on stock — view availability' : '{count} products low on stock — view availability', { count: stats.low_stock })}
            </button>
          )}
        </div>
      )}

      {/* Stat cards */}
      <div className="grid grid-cols-2 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-4">
        <StatCard label={t('Active Orders')} value={stats?.active_orders} icon={CheckCircle2} gradient="linear-gradient(135deg,#10b981,#059669)" loading={sLoad} onClick={() => onNav('orders')} />
        <StatCard label={t('Pending Orders')} value={stats?.pending_orders} icon={Clock} gradient="linear-gradient(135deg,#f59e0b,#d97706)" loading={sLoad} onClick={() => onNav('orders')} />
        <StatCard label={t('Orders Today')} value={stats?.today_orders} icon={TrendingUp} gradient="linear-gradient(135deg,#00b8e6,#1e2fa0)" loading={sLoad} onClick={() => onNav('orders')} />
        <StatCard label={t('Resources')} value={stats?.resource_count} icon={Package} gradient="linear-gradient(135deg,#06b6d4,#0891b2)" loading={sLoad} onClick={() => onNav('inventory', { initialTab: 'resources' })} />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        <StatCard label={t('Active Offers')} value={stats?.offer_count} icon={Tag} gradient="linear-gradient(135deg,#e6006e,#7c3aed)" loading={sLoad} onClick={() => onNav('inventory', { initialTab: 'offers' })} />
        <StatCard label={t('Out of Stock')} value={stats?.out_of_stock ?? 0} icon={Ban} gradient="linear-gradient(135deg,#ef4444,#b91c1c)" loading={sLoad} onClick={() => onNav('inventory', { initialTab: 'availability' })} />
        <StatCard label={t('Support Tickets')} value={totalTickets} icon={Ticket} gradient="linear-gradient(135deg,#8b5cf6,#6d28d9)" loading={totalTickets === null} onClick={() => onNav('support')} />
        <StatCard label={t('Ratings')} value={totalRatings} icon={Star} gradient="linear-gradient(135deg,#f59e0b,#b45309)" loading={totalRatings === null} onClick={() => onNav('ratings')} />
      </div>

      {/* Bottom section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Recent orders */}
        <div className="lg:col-span-2">
          <Card>
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06]">
              <div>
                <p className="text-sm font-bold text-white">{t('Recent Orders')}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{t('Latest incoming contracts')}</p>
              </div>
              <button onClick={() => onNav('orders')}
                className="flex items-center gap-1 text-xs font-semibold transition-colors"
                style={{ color: '#00b8e6' }}>
                {t('View all')} <ChevronRight size={12} />
              </button>
            </div>
            <div className="px-5 py-1">
              {!orders?.items?.length
                ? <p className="text-sm text-slate-500 py-8 text-center">{t('No orders yet')}</p>
                : orders.items.map(o => (
                  <ActivityRow key={o.id} o={o} onView={() => onNav('orders')} />
                ))
              }
            </div>
          </Card>
        </div>

        {/* Funnel */}
        <FunnelCard funnel={stats?.funnel} loading={sLoad} />
      </div>
    </div>
  )
}

// ─── Orders ───────────────────────────────────────────────────────────────────

// BPS province codes (IONAddress.provinsiCode) to names.
const PROVINCE_NAMES = {
  'BPS-11': 'Aceh', 'BPS-12': 'Sumatera Utara', 'BPS-13': 'Sumatera Barat', 'BPS-14': 'Riau',
  'BPS-15': 'Jambi', 'BPS-16': 'Sumatera Selatan', 'BPS-17': 'Bengkulu', 'BPS-18': 'Lampung',
  'BPS-19': 'Kepulauan Bangka Belitung', 'BPS-21': 'Kepulauan Riau', 'BPS-31': 'DKI Jakarta',
  'BPS-32': 'Jawa Barat', 'BPS-33': 'Jawa Tengah', 'BPS-34': 'DI Yogyakarta', 'BPS-35': 'Jawa Timur',
  'BPS-36': 'Banten', 'BPS-51': 'Bali', 'BPS-52': 'Nusa Tenggara Barat', 'BPS-53': 'Nusa Tenggara Timur',
  'BPS-61': 'Kalimantan Barat', 'BPS-62': 'Kalimantan Tengah', 'BPS-63': 'Kalimantan Selatan',
  'BPS-64': 'Kalimantan Timur', 'BPS-65': 'Kalimantan Utara', 'BPS-71': 'Sulawesi Utara',
  'BPS-72': 'Sulawesi Tengah', 'BPS-73': 'Sulawesi Selatan', 'BPS-74': 'Sulawesi Tenggara',
  'BPS-75': 'Gorontalo', 'BPS-76': 'Sulawesi Barat', 'BPS-81': 'Maluku', 'BPS-82': 'Maluku Utara',
  'BPS-91': 'Papua Barat', 'BPS-92': 'Papua Barat Daya', 'BPS-94': 'Papua',
}

const ADDRESS_TYPE_LABELS = {
  HOME: 'Home', OFFICE: 'Office', APARTMENT: 'Apartment', BOARDING_HOUSE: 'Boarding house (kost)',
  WAREHOUSE: 'Warehouse', PO_BOX: 'PO box', PICKUP_POINT: 'Pickup point', OTHER: 'Other',
}

// The buyer's delivery address (GET /orders/:id "delivery"): the END stop of
// the contract's IONTradePerformance, or its deliveryDetails.
function DeliveryAddressCard({ delivery }) {
  const { t } = useI18n()
  const a = delivery.address || {}
  const ion = delivery.ion || {}
  const rtrw = ion.rt || ion.rw ? `RT ${ion.rt || '-'} / RW ${ion.rw || '-'}` : ''
  const region = ion.provinsiCode
    ? `${PROVINCE_NAMES[ion.provinsiCode] || a.addressRegion || ''} (${ion.provinsiCode})`
    : a.addressRegion
  const rows = [
    [t('Recipient'), [delivery.contact?.name, delivery.contact?.phone].filter(Boolean).join(' · ')],
    [t('Street'), [a.streetAddress, ion.blockUnit, a.extendedAddress].filter(Boolean).join(', ')],
    [t('RT / RW'), rtrw],
    [t('Kelurahan'), ion.kelurahan],
    [t('Kecamatan'), ion.kecamatan],
    [t('City / regency'), [a.addressLocality, ion.kabupatenCode && `(${ion.kabupatenCode})`].filter(Boolean).join(' ')],
    [t('Province'), region],
    [t('Postal code'), [a.postalCode, a.addressCountry].filter(Boolean).join(' · ')],
    [t('Address type'), ion.addressType && t(ADDRESS_TYPE_LABELS[ion.addressType] || ion.addressType)],
    [t('Landmark'), ion.landmark],
    [t('Instructions'), delivery.instructions],
  ].filter(([, v]) => v)
  const geo = delivery.geo
  return (
    <section>
      <SectionTitle>{t('Delivery Address')}</SectionTitle>
      <Card className="divide-y divide-white/[0.05]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-start justify-between gap-4 px-4 py-2.5 text-sm">
            <span className="text-slate-500 shrink-0 w-28">{k}</span>
            <span className="text-slate-200 text-right break-words">{v}</span>
          </div>
        ))}
        {geo && (
          <div className="flex items-center justify-between px-4 py-2.5 text-sm">
            <span className="text-slate-500 shrink-0 w-28">{t('Pin')}</span>
            <a href={`https://www.google.com/maps/search/?api=1&query=${geo.latitude},${geo.longitude}`}
              target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-1 text-cyan-400 hover:text-cyan-300 font-mono text-xs">
              <MapPin size={12} /> {geo.latitude}, {geo.longitude}
              {ion.gpsAccuracyMeters != null && <span className="text-slate-500"> ±{ion.gpsAccuracyMeters} m</span>}
            </a>
          </div>
        )}
      </Card>
    </section>
  )
}

// A return leg: performancePurpose RETURN (ION Release 2) or type RETURN (older BAPs).
const isReturnPerformance = p =>
  p?.performanceAttributes?.performancePurpose === 'RETURN' || p?.performanceAttributes?.type === 'RETURN'

function OrderDetailDrawer({ order, onClose }) {
  const { t } = useI18n()
  const { data, loading, reload } = useApi(order?.id ? `/orders/${order.id}` : null, [order?.id], { live: true })
  const [updating, setUpdating] = useState(false)

  let contractAttrs = data?.contract?.contract_attributes;
  if (typeof contractAttrs === 'string') {
    try { contractAttrs = JSON.parse(contractAttrs); } catch { }
  }
  const performances = contractAttrs?.performance || [];
  // Returns are decided by the offer's return policy when the buyer requests
  // them -- the seller only sees the outcome.
  const returnPerfs = performances.filter(isReturnPerformance);
  const deliveryPerf = performances.find(p => !isReturnPerformance(p));
  const deliveryStatus = deliveryPerf?.status?.code;

  const updateStatus = async (status) => {
    setUpdating(true)
    try {
      await apiFetch(`/orders/${order.id}/fulfillment-status`, {
        method: 'PUT',
        body: JSON.stringify({ status })
      })
      reload().catch(e => console.error(e))
    } catch (e) {
      alert(t('Failed to update status: {error}', { error: e.message }))
    } finally {
      setUpdating(false)
    }
  }

  return (
    <AnimatePresence>
      {order && (
        <>
          <motion.div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose} />
          <motion.div
            className="fixed right-0 top-0 bottom-0 z-50 w-[500px] flex flex-col border-l border-white/[0.07]"
            style={{ background: '#0a0e1a' }}
            initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 280, damping: 28 }}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07] shrink-0">
              <div>
                <p className="font-bold text-white">{t('Order Detail')}</p>
                <p className="text-xs text-slate-500 font-mono mt-0.5">{order.transaction_id}</p>
              </div>
              <button onClick={onClose}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.07] transition-all">
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              {loading ? <LoadingSpinner label={t('Loading contract…')} /> : (
                <>
                  {/* Contract info */}
                  <section>
                    <SectionTitle>{t('Contract')}</SectionTitle>
                    <Card className="divide-y divide-white/[0.05]">
                      {[
                        [t('Status'), <StatusBadge key="s" status={data?.contract?.status} />],
                        [t('Buyer'), data?.contract?.bap_id],
                        [t('Domain'), data?.contract?.domain || '—'],
                        [t('Created'), fmtDate(data?.contract?.created_at?.Time || data?.contract?.created_at)],
                        [t('Updated'), fmtDate(data?.contract?.updated_at?.Time || data?.contract?.updated_at)],
                      ].map(([k, v]) => (
                        <div key={k} className="flex items-center justify-between px-4 py-2.5 text-sm">
                          <span className="text-slate-500 shrink-0 w-24">{k}</span>
                          <span className="text-slate-200 text-right">{v}</span>
                        </div>
                      ))}
                    </Card>
                  </section>

                  {data?.delivery && <DeliveryAddressCard delivery={data.delivery} />}

                  {/* Performance Actions */}
                  {data?.contract?.status === 'ACTIVE' && (
                    <section>
                      <SectionTitle>{t('Performance Actions')}</SectionTitle>

                      {returnPerfs.length > 0 ? (
                        <Card className="p-4 space-y-2">
                          <p className="text-sm font-semibold text-purple-400 flex items-center gap-2">
                            <RefreshCw size={16} /> {t('Returns')}
                          </p>
                          {returnPerfs.map(rp => {
                            const code = rp.status?.code || ''
                            const color = code === 'Return_Approved' ? 'text-emerald-400' : code === 'Return_Rejected' ? 'text-rose-400' : 'text-amber-400'
                            return (
                              <div key={rp.id} className="text-xs flex items-start justify-between gap-3">
                                <span className="text-slate-400 font-mono">{rp.id} · {(rp.commitmentIds || []).join(', ')}</span>
                                <span className={`${color} text-right`}>
                                  {t(code.replaceAll('_', ' '))}{rp.status?.shortDesc ? ` — ${rp.status.shortDesc}` : ''}
                                </span>
                              </div>
                            )
                          })}
                          <p className="text-[10px] text-slate-500">{t("Accepted or rejected automatically by the offer's return policy (window, restocking fee).")}</p>
                        </Card>
                      ) : (
                        <Card className="p-4 flex items-center gap-3">
                          {(!deliveryStatus || (deliveryStatus.toLowerCase() !== 'packed' && deliveryStatus.toLowerCase() !== 'shipped' && deliveryStatus.toLowerCase() !== 'delivered')) && (
                            <button
                              disabled={updating}
                              onClick={() => updateStatus('Packed')}
                              className="flex-1 py-2 px-3 bg-amber-500/10 text-amber-400 border border-amber-500/20 hover:bg-amber-500/20 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50"
                            >
                              {updating ? t('Updating…') : t('Mark Packed')}
                            </button>
                          )}
                          {deliveryStatus?.toLowerCase() === 'packed' && (
                            <button
                              disabled={updating}
                              onClick={() => updateStatus('Shipped')}
                              className="flex-1 py-2 px-3 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/20 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50"
                            >
                              {updating ? t('Updating…') : t('Mark Shipped')}
                            </button>
                          )}
                          {deliveryStatus?.toLowerCase() === 'shipped' && (
                            <p className="text-sm font-semibold text-cyan-400 w-full text-center">
                              {t('Order is Shipped (Auto-Delivering)')}
                            </p>
                          )}
                          {deliveryStatus?.toLowerCase() === 'delivered' && (
                            <p className="text-sm font-semibold text-slate-400 w-full text-center">
                              {t('Order is Delivered')}
                            </p>
                          )}
                        </Card>
                      )}
                    </section>
                  )}

                  {/* Commitments */}
                  {data?.commitments?.length > 0 && (
                    <section>
                      <SectionTitle>{t('Commitments ({count})', { count: data.commitments.length })}</SectionTitle>
                      <div className="space-y-2">
                        {data.commitments.map(cm => (
                          <Card key={cm.id} className="p-4 space-y-2">
                            <div className="flex items-center justify-between">
                              <p className="text-xs font-mono text-slate-400 truncate">{cm.id}</p>
                              <StatusBadge status={cm.status} />
                            </div>
                            {cm.offer_id && (
                              <div className="flex items-center gap-2 text-xs">
                                <Tag size={11} className="text-slate-500" />
                                <span className="text-slate-300">{cm.offer_id}</span>
                              </div>
                            )}
                          </Card>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Considerations */}
                  {data?.considerations?.length > 0 && (
                    <section>
                      <SectionTitle>{t('Consideration')}</SectionTitle>
                      <div className="space-y-2">
                        {data.considerations.map((c, i) => {
                          let attrs = c.consideration_attributes
                          try { if (typeof attrs === 'string') attrs = JSON.parse(attrs) } catch { }
                          const price = attrs?.price || attrs?.totalAmount
                          const currency = attrs?.currency || 'IDR'
                          return (
                            <Card key={c.id ?? i} className="p-4">
                              <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-semibold text-slate-300">{c.status_code}</span>
                                {price && (
                                  <span className="text-lg font-bold" style={{ color: '#00b8e6' }}>
                                    {currency === 'IDR' ? 'Rp' : currency === 'INR' ? '₹' : ''}{Number(price).toLocaleString(localeNow())}
                                  </span>
                                )}
                              </div>
                              {attrs && (
                                <pre className="text-[10px] text-slate-500 bg-black/30 rounded-lg p-2 overflow-x-auto mt-1">
                                  {JSON.stringify(attrs, null, 2)}
                                </pre>
                              )}
                            </Card>
                          )
                        })}
                      </div>
                    </section>
                  )}

                  {/* Ratings */}
                  {data?.contract?.id && <OrderRatings contractId={data.contract.id} />}
                </>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}

// Delivery progress of an order (PENDING → Packed → Shipped → Delivered), with
// the latest return's outcome underneath when there is one.
const FULFILLMENT_STYLE = {
  PENDING: 'bg-slate-500/15 text-slate-300 border-slate-500/25',
  PACKED: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
  SHIPPED: 'bg-sky-500/15 text-sky-300 border-sky-500/25',
  DELIVERED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25',
}
const RETURN_LABEL = {
  Return_Approved: ['Return approved', 'text-emerald-400'],
  Return_Rejected: ['Return rejected', 'text-rose-400'],
  Return_Initiated: ['Return requested', 'text-amber-400'],
}

function FulfillmentStatus({ status, returnStatus, contractStatus }) {
  const { t } = useI18n()
  const code = String(status || '').toUpperCase()
  // An order cancelled before it was packed never entered fulfillment.
  if (contractStatus === 'CANCELLED' && (!code || code === 'PENDING')) {
    return <span className="text-xs text-slate-500">{t('Not fulfilled')}</span>
  }
  if (!code) return <span className="text-xs text-slate-600">—</span>
  const [retText, retCls] = RETURN_LABEL[returnStatus] || []
  return (
    <div className="flex flex-col items-start gap-1">
      <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold border ${FULFILLMENT_STYLE[code] || FULFILLMENT_STYLE.PENDING}`}>
        {t(status)}
      </span>
      {retText && <span className={`text-[10px] font-semibold ${retCls}`}>{t(retText)}</span>}
    </div>
  )
}

function OrdersPage() {
  const { t } = useI18n()
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(null)
  const [search, setSearch] = useState('')
  const limit = 20
  const { data, loading, error, reload } = useApi(`/orders?page=${page}&limit=${limit}`, [page], { live: true })
  const total = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / limit))
  const items = (data?.items ?? []).filter(o =>
    !search || o.bap_id?.includes(search) || o.transaction_id?.includes(search) || o.status?.includes(search.toUpperCase())
  )

  return (
    <div>
      <PageHeader breadcrumb={t('Orders')} title={t('Order Management')}
        subtitle={total ? t('{total} total contracts on the network', { total }) : t('No orders yet')}
        action={
          <button onClick={reload}
            className="shrink-0 whitespace-nowrap flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition-colors px-3 py-1.5 rounded-lg border border-white/[0.07]">
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {t('Refresh')}
          </button>
        }
      />

      {error && <div className="mb-4"><ErrorBox message={error} onRetry={reload} /></div>}

      {/* Search */}
      <div className="relative mb-4 max-w-sm">
        <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
        <input value={search} onChange={e => setSearch(e.target.value)}
          placeholder={t('Search buyer, txn ID or status…')}
          className="w-full bg-slate-900 border border-white/[0.08] rounded-xl pl-9 pr-3 py-2 text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500/40 transition-colors" />
      </div>

      <Card>
        {loading ? <LoadingSpinner label={t('Loading orders…')} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm min-w-[500px]">
            <thead>
              <tr className="text-[10px] font-bold text-slate-500 uppercase tracking-widest border-b border-white/[0.06]">
                <th className="text-left px-5 py-3">{t('Txn ID')}</th>
                <th className="text-left px-5 py-3">{t('Buyer')}</th>
                <th className="text-left px-5 py-3">{t('Status')}</th>
                <th className="text-left px-5 py-3">{t('Fulfillment')}</th>
                <th className="text-left px-5 py-3">{t('Offer')}</th>
                <th className="text-left px-5 py-3">{t('Created')}</th>
                <th className="px-5 py-3 w-16" />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {items.map(o => (
                <tr key={o.id} className="hover:bg-white/[0.025] transition-colors group">
                  <td className="px-5 py-3 font-mono text-xs text-slate-500">{o.transaction_id?.slice(0, 8)}…</td>
                  <td className="px-5 py-3 text-slate-300 font-medium max-w-[180px] truncate">{o.bap_id}</td>
                  <td className="px-5 py-3"><StatusBadge status={o.status} /></td>
                  <td className="px-5 py-3"><FulfillmentStatus status={o.fulfillment_status} returnStatus={o.return_status} contractStatus={o.status} /></td>
                  <td className="px-5 py-3 text-slate-400 text-xs max-w-[140px] truncate">{fmtName(o.offer_descriptor)}</td>
                  <td className="px-5 py-3 text-slate-500 text-xs">{fmtDateShort(o.created_at?.Time || o.created_at)}</td>
                  <td className="px-5 py-3">
                    <button onClick={() => setSelected(o)}
                      className="opacity-0 group-hover:opacity-100 flex items-center gap-1 text-xs font-semibold transition-all"
                      style={{ color: '#00b8e6' }}>
                      <Eye size={13} /> {t('View')}
                    </button>
                  </td>
                </tr>
              ))}
              {!items.length && (
                <tr><td colSpan={7} className="px-5 py-12 text-center text-slate-500">{t('No orders found')}</td></tr>
              )}
            </tbody>
          </table>
          </div>
        )}
        <Pagination page={page} totalPages={totalPages} onPage={setPage} total={total} limit={limit} />
      </Card>

      <OrderDetailDrawer order={selected} onClose={() => setSelected(null)} />
    </div>
  )
}

// ─── Inventory ────────────────────────────────────────────────────────────────

function ResourcesTab() {
  const { t } = useI18n()
  const [page, setPage] = useState(1)
  const limit = 20
  const { data, loading, error, reload } = useApi(`/inventory/resources?page=${page}&limit=${limit}`, [page])
  const total = data?.total ?? 0

  return (
    <div>
      {error && <div className="mb-3"><ErrorBox message={error} onRetry={reload} /></div>}
      <Card className="mt-4">
        {loading ? <LoadingSpinner label={t('Loading resources…')} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm min-w-[500px]">
            <thead>
              <tr className="text-[10px] font-bold text-slate-500 uppercase tracking-widest border-b border-white/[0.06]">
                <th className="text-left px-5 py-3">{t('Resource ID')}</th>
                <th className="text-left px-5 py-3">{t('Name')}</th>
                <th className="text-left px-5 py-3">{t('Description')}</th>
                <th className="text-left px-5 py-3">{t('Catalog')}</th>
                <th className="text-center px-5 py-3">{t('Availability')}</th>
                <th className="text-left px-5 py-3">{t('Added')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {(data?.items ?? []).map(r => {
                return (
                  <tr key={r.id} className="hover:bg-white/[0.025] transition-colors">
                    <td className="px-5 py-3 font-mono text-[11px] text-slate-500 max-w-[140px] truncate" title={r.id}>{r.id}</td>
                    <td className="px-5 py-3 text-slate-200 font-semibold">{r.descriptor_name || '—'}</td>
                    <td className="px-5 py-3 text-slate-400 text-xs max-w-[220px] truncate">{r.descriptor_short_desc || '—'}</td>
                    <td className="px-5 py-3">
                      <span className="text-[11px] bg-white/[0.06] border border-white/[0.08] px-2 py-0.5 rounded-full text-slate-400">{r.catalog_id}</span>
                    </td>
                    <td className="px-5 py-3 text-center">
                      <AvailabilityBadge status={r.resource_attributes?.availability?.status} />
                    </td>
                    <td className="px-5 py-3 text-slate-500 text-xs">{fmtDateShort(r.created_at?.Time || r.created_at)}</td>
                  </tr>
                )
              })}
              {!data?.items?.length && (
                <tr><td colSpan={6} className="px-5 py-12 text-center text-slate-500">{t('No resources published yet')}</td></tr>
              )}
            </tbody>
          </table>
          </div>
        )}
        <Pagination page={page} totalPages={Math.max(1, Math.ceil(total / limit))} onPage={setPage} total={total} limit={limit} />
      </Card>
    </div>
  )
}

// A product's published availability (resourceAttributes.availability.status;
// see AVAILABILITY_STATUSES). The BPP keeps no stock count.
const AVAILABILITY_STYLE = {
  IN_STOCK: ['#10b981', 'rgba(16,185,129,0.1)', 'rgba(16,185,129,0.2)'],
  LOW_STOCK: ['#f59e0b', 'rgba(245,158,11,0.1)', 'rgba(245,158,11,0.2)'],
  OUT_OF_STOCK: ['#ef4444', 'rgba(239,68,68,0.1)', 'rgba(239,68,68,0.2)'],
  PREORDER: ['#38bdf8', 'rgba(56,189,248,0.1)', 'rgba(56,189,248,0.2)'],
  DISCONTINUED: ['#94a3b8', 'rgba(148,163,184,0.1)', 'rgba(148,163,184,0.2)'],
}
function AvailabilityBadge({ status }) {
  const { t } = useI18n()
  const label = AVAILABILITY_STATUSES.find(([v]) => v === status)?.[1]
  if (!label) return <span className="text-xs text-slate-600">—</span>
  const [color, background, border] = AVAILABILITY_STYLE[status]
  return (
    <span className="text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap" style={{ color, background, border: `1px solid ${border}` }}>
      {t(label)}
    </span>
  )
}

// The product image at url, or a placeholder while there is none or it fails
// to load. compact is the small thumbnail under the Image URL field.
function ProductImage({ url, compact = false }) {
  const { t } = useI18n()
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [url])
  const size = compact ? 'h-24 w-24' : 'aspect-square w-full'
  if (!url || failed) {
    return (
      <div className={`${size} rounded-xl border border-dashed border-white/[0.10] flex flex-col items-center justify-center gap-2 text-slate-600`}>
        <Package size={compact ? 20 : 32} />
        {!compact && <p className="text-xs text-center px-4">{url ? t('The image could not be loaded — check the URL') : t('Enter an Image URL to see it here')}</p>}
      </div>
    )
  }
  return <img src={url} alt="" onError={() => setFailed(true)} className={`${size} rounded-xl object-cover border border-white/[0.08] bg-white/[0.02]`} />
}

// A product's images: the selected one large, with arrows and a row of
// thumbnails to pick from. compact shows only the thumbnails.
function ProductGallery({ urls, compact = false }) {
  const { t } = useI18n()
  const [index, setIndex] = useState(0)
  const current = Math.min(index, Math.max(urls.length - 1, 0))
  const step = d => setIndex((current + d + urls.length) % urls.length)
  const thumbs = urls.length > (compact ? 0 : 1) && (
    <div className="flex flex-wrap gap-2">
      {urls.map((u, i) => (
        <button key={u} type="button" onClick={() => setIndex(i)} title={i === 0 ? t('Main image') : t('Image {n}', { n: i + 1 })}
          className={`rounded-lg overflow-hidden border-2 transition-colors ${i === current ? 'border-emerald-400' : 'border-transparent opacity-70 hover:opacity-100'}`}>
          <img src={u} alt="" className="h-12 w-12 object-cover bg-white/[0.02]" onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
        </button>
      ))}
    </div>
  )
  if (compact) return thumbs || null
  return (
    <div className="space-y-2">
      <div className="relative">
        <ProductImage url={urls[current]} />
        {urls.length > 1 && (
          <>
            <button type="button" onClick={() => step(-1)} title={t('Previous image')}
              className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/50 text-white hover:bg-black/70 transition-colors">
              <ChevronLeft size={16} />
            </button>
            <button type="button" onClick={() => step(1)} title={t('Next image')}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/50 text-white hover:bg-black/70 transition-colors">
              <ChevronRightIcon size={16} />
            </button>
            <span className="absolute bottom-2 right-2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-black/60 text-white">{current + 1} / {urls.length}</span>
          </>
        )}
      </div>
      {thumbs}
    </div>
  )
}

// Availability tab: how many products have each availability status, and
// every product with its status.
function AvailabilityTab() {
  const { t } = useI18n()
  const [page, setPage] = useState(1)
  const limit = 20
  const { data, loading, error, reload } = useApi(`/inventory/items?page=${page}&limit=${limit}`, [page])
  const items = data?.items ?? []
  const total = data?.total ?? 0
  // Counts over all products (the API counts them), not just this page.
  const count = st => data?.availability?.[st] ?? 0

  return (
    <div>
      {error && <div className="mb-3"><ErrorBox message={error} onRetry={reload} /></div>}

      <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-3 mb-4">
        {AVAILABILITY_STATUSES.map(([st, label]) => (
          <div key={st} className="rounded-xl p-4 border border-white/[0.07]" style={{ background: '#111827' }}>
            <p className="text-[11px] uppercase tracking-widest font-semibold text-slate-500 mb-1">{t(label)}</p>
            <p className="text-2xl font-bold" style={{ color: AVAILABILITY_STYLE[st][0] }}>{loading ? '…' : count(st)}</p>
          </div>
        ))}
      </div>

      {count('OUT_OF_STOCK') > 0 && (
        <div className="mb-4 px-4 py-3 rounded-xl text-sm font-semibold flex items-center gap-2"
          style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', color: '#ef4444' }}>
          <AlertCircle size={14} />
          {t(count('OUT_OF_STOCK') === 1 ? '{count} product is out of stock' : '{count} products are out of stock', { count: count('OUT_OF_STOCK') })}
        </div>
      )}

      <Card>
        {loading ? <LoadingSpinner label={t('Loading products…')} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm min-w-[500px]">
            <thead>
              <tr className="text-[10px] font-bold text-slate-500 uppercase tracking-widest border-b border-white/[0.06]">
                <th className="text-left px-5 py-3">{t('Resource')}</th>
                <th className="text-left px-5 py-3">{t('Catalog')}</th>
                <th className="text-center px-5 py-3">{t('Availability')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {items.map(r => (
                <tr key={`${r.catalogId}/${r.id}`} className="hover:bg-white/[0.025] transition-colors">
                  <td className="px-5 py-3">
                    <p className="text-slate-200 font-semibold text-sm">{r.name}</p>
                    <p className="text-[11px] font-mono text-slate-600 mt-0.5" title={r.id}>{r.id}</p>
                  </td>
                  <td className="px-5 py-3">
                    <span className="text-[11px] bg-white/[0.06] border border-white/[0.08] px-2 py-0.5 rounded-full text-slate-400">{r.catalogName || r.catalogId || '—'}</span>
                  </td>
                  <td className="px-5 py-3 text-center"><AvailabilityBadge status={r.availability} /></td>
                </tr>
              ))}
              {!items.length && (
                <tr><td colSpan={3} className="px-5 py-12 text-center text-slate-500">
                  {t('No products yet — set each product\u2019s availability when you add it')}
                </td></tr>
              )}
            </tbody>
          </table>
          </div>
        )}
        <Pagination page={page} totalPages={Math.max(1, Math.ceil(total / limit))} onPage={setPage} total={total} limit={limit} />
      </Card>
    </div>
  )
}

function OffersTab() {
  const { t } = useI18n()
  const [page, setPage] = useState(1)
  const limit = 20
  const { data, loading, error, reload } = useApi(`/inventory/offers?page=${page}&limit=${limit}`, [page])
  const total = data?.total ?? 0

  return (
    <div>
      {error && <div className="mb-3"><ErrorBox message={error} onRetry={reload} /></div>}
      <Card className="mt-4">
        {loading ? <LoadingSpinner label={t('Loading offers…')} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm min-w-[500px]">
            <thead>
              <tr className="text-[10px] font-bold text-slate-500 uppercase tracking-widest border-b border-white/[0.06]">
                <th className="text-left px-5 py-3">{t('Offer ID')}</th>
                <th className="text-left px-5 py-3">{t('Name')}</th>
                <th className="text-left px-5 py-3">{t('Resources')}</th>
                <th className="text-left px-5 py-3">{t('Valid Until')}</th>
                <th className="text-left px-5 py-3">{t('Added')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {(data?.items ?? []).map(o => (
                <tr key={o.id} className="hover:bg-white/[0.025] transition-colors">
                  <td className="px-5 py-3 font-mono text-[11px] text-slate-500 max-w-[140px] truncate" title={o.id}>{o.id}</td>
                  <td className="px-5 py-3 text-slate-200 font-semibold">{o.descriptor_name || '—'}</td>
                  <td className="px-5 py-3">
                    {o.resource_ids?.length
                      ? <span className="text-xs px-2 py-0.5 rounded-full border border-cyan-500/25 font-semibold" style={{ color: '#00b8e6', background: 'rgba(0,184,230,0.1)' }}>
                        {t(o.resource_ids.length === 1 ? '{count} resource' : '{count} resources', { count: o.resource_ids.length })}
                      </span>
                      : <span className="text-slate-600">—</span>
                    }
                  </td>
                  <td className="px-5 py-3 text-slate-500 text-xs">
                    {o.validity_end?.Time ? fmtDateShort(o.validity_end.Time) : '—'}
                  </td>
                  <td className="px-5 py-3 text-slate-500 text-xs">{fmtDateShort(o.created_at?.Time || o.created_at)}</td>
                </tr>
              ))}
              {!data?.items?.length && (
                <tr><td colSpan={5} className="px-5 py-12 text-center text-slate-500">{t('No offers published yet')}</td></tr>
              )}
            </tbody>
          </table>
          </div>
        )}
        <Pagination page={page} totalPages={Math.max(1, Math.ceil(total / limit))} onPage={setPage} total={total} limit={limit} />
      </Card>
    </div>
  )
}

function InventoryProductsTab() {
  const { t } = useI18n()
  const [search, setSearch] = useState('')
  const [catalogFilter, setCatalogFilter] = useState('')
  const [page, setPage] = useState(1)
  const limit = 20

  // provider_id is no longer a query param -- the API always scopes to the
  // logged-in seller's own provider (see internal/dashboardsvc), so there's
  // nothing left to filter by there.
  const url = `/inventory/items?search=${encodeURIComponent(search)}&catalog_id=${encodeURIComponent(catalogFilter)}&page=${page}&limit=${limit}`
  const { data, loading, error, reload } = useApi(url, [search, catalogFilter, page])
  const { data: catData } = useApi('/catalogs?limit=100', [])

  const items = data?.items || []
  const total = data?.total || 0
  const totalPages = Math.max(1, Math.ceil(total / limit))
  const catalogs = catData?.items || []

  // Group items by provider then catalog
  const grouped = {}
  items.forEach(item => {
    const pKey = item.providerName || item.providerId
    const cKey = item.catalogName || item.catalogId
    if (!grouped[pKey]) grouped[pKey] = {}
    if (!grouped[pKey][cKey]) grouped[pKey][cKey] = []
    grouped[pKey][cKey].push(item)
  })

  return (
    <div className="space-y-4 mt-6">
      {/* Filters */}
      <Card className="p-4">
        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative flex-1 min-w-44">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}
              placeholder={t('Search by name or ID…')}
              className="w-full pl-8 pr-3 py-2 rounded-lg text-sm text-white placeholder-slate-600 border border-white/[0.08] bg-slate-900 focus:outline-none focus:border-blue-500/50 transition-colors" />
          </div>
          <select value={catalogFilter} onChange={e => { setCatalogFilter(e.target.value); setPage(1) }}
            className="px-3 py-2 rounded-lg text-sm text-white border border-white/[0.08] bg-slate-900 focus:outline-none">
            <option value="">{t('All Catalogs')}</option>
            {catalogs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button onClick={reload} className="p-2 rounded-lg border border-white/[0.08] text-slate-400 hover:text-white transition-colors">
            <RefreshCw size={13} />
          </button>
        </div>
      </Card>

      {loading ? <LoadingSpinner /> : error ? <ErrorBox message={error} /> : (
        Object.keys(grouped).length === 0 ? (
          <Card className="p-12 text-center text-slate-500">{t('No products found.')}</Card>
        ) : (
          Object.entries(grouped).map(([providerName, catalogs]) => (
            <div key={providerName} className="space-y-3">
              {/* Provider header */}
              <div className="flex items-center gap-2 px-1">
                <Store size={14} className="text-slate-500" />
                <p className="text-sm font-bold text-slate-300">{providerName}</p>
              </div>
              {Object.entries(catalogs).map(([catalogName, resources]) => (
                <Card key={catalogName}>
                  {/* Catalog sub-header */}
                  <div className="flex items-center gap-2 px-4 py-3 border-b border-white/[0.06]">
                    <BookOpen size={12} className="text-slate-500" />
                    <p className="text-xs font-semibold text-slate-400">{catalogName}</p>
                    <span className="ml-auto text-[10px] text-slate-600">{t('{count} products', { count: resources.length })}</span>
                  </div>
                  <div className="overflow-x-auto"><table className="w-full text-sm min-w-[500px]">
                    <thead>
                      <tr>
                        {['Resource', 'Description', 'Availability'].map(h => (
                          <th key={h} className="px-4 py-2 text-left text-[10px] uppercase tracking-widest text-slate-600 font-semibold">{t(h)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {resources.map(r => (
                        <tr key={r.id} className="border-t border-white/[0.04] hover:bg-white/[0.02] transition-colors">
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-white text-sm">{r.name}</p>
                            <p className="text-[11px] font-mono text-slate-600">{r.id}</p>
                          </td>
                          <td className="px-4 py-2.5 text-xs text-slate-500 max-w-48 truncate">{r.shortDesc || '—'}</td>
                          <td className="px-4 py-2.5"><AvailabilityBadge status={r.availability} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </Card>
              ))}
            </div>
          ))
        )
      )}
      <Pagination page={page} totalPages={totalPages} onPage={setPage} total={total} limit={limit} />
    </div>
  )
}

function InventoryPage({ initialTab = 'products' }) {
  const { t } = useI18n()
  const [tab, setTab] = useState(initialTab)
  return (
    <div>
      <PageHeader breadcrumb={t('Inventory')} title={t('Your Inventory')}
        subtitle={t('Products by provider & catalog, with their availability')} />
      <div className="flex gap-1 p-1 rounded-xl w-fit max-w-full overflow-x-auto" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}>
        {['products', 'resources', 'offers', 'availability'].map(k => (
          <button key={k} onClick={() => setTab(k)}
            className={`shrink-0 whitespace-nowrap px-3 sm:px-5 py-2 rounded-lg text-sm font-semibold transition-all ${tab !== k ? 'text-slate-400 hover:text-slate-200' : 'text-white shadow-lg'
              }`}
            style={tab === k ? { background: BRAND } : {}}>
            {k === 'products' ? `🏪 ${t('By Catalog')}` : k === 'resources' ? `📦 ${t('Resources')}` : k === 'offers' ? `🏷️ ${t('Offers')}` : `📊 ${t('Availability')}`}
          </button>
        ))}
      </div>
      {tab === 'products' ? <InventoryProductsTab />
        : tab === 'resources' ? <ResourcesTab />
          : tab === 'offers' ? <OffersTab />
            : <AvailabilityTab />}
    </div>
  )
}

// ─── Publish ──────────────────────────────────────────────────────────────────

const EMPTY_RESOURCE = () => ({
  id: '', name: '', short_desc: '', long_desc: '',
  product_highlights: '', specifications: '',
  media_url: '', more_media: [],
  // availability: the signal published instead of a stock count
  availability: 'IN_STOCK',
  // identity
  brand: '', origin_country: 'ID',
  // physical
  weight_value: '', weight_unit: 'G',
  volume_value: '', volume_unit: 'ML',
  dim_unit: 'CM', dim_length: '', dim_breadth: '', dim_height: '',
  color: '', material: '', finish: '',
  // packaged goods
  mfr_type: 'MANUFACTURER', mfr_name: '', mfr_address: '',
  common_name: '',
  net_qty_value: '', net_qty_unit: 'ML',
  // variant family (Release 2): see applyVariantAttrs
  variant: EMPTY_VARIANT(),
})

// IONTaxDetail enums (ion common/Tax/v1) offered in the offer form.
const TAX_REGIMES = ['PPN', 'PPNBM', 'EXEMPT']
const TAX_CATEGORIES = ['BKP', 'JKP', 'NON_BKP']

// Per-unit price breakup for an offer consideration: the entered (pre-tax)
// price as BASE_PRICE plus one TAX line carrying IONTaxDetail. PPN on regular
// goods follows PMK 131/2024 -- 12% on a DPP (taxableBase) of 11/12 of the
// price, i.e. 11% effective; PPNBM applies its rate to the full price; EXEMPT
// declares a zero TAX line. totalAmount = base + tax (tax-exclusive pricing).
function buildPriceBreakup(o) {
  const base = Number(o.price)
  const regime = o.tax_regime || 'PPN'
  const rate = regime === 'EXEMPT' ? 0 : Number(o.tax_rate || 0) / 100
  const taxableBase = Math.round((regime === 'PPN' ? base * 11 / 12 : base) * 100) / 100
  const taxAmount = Math.round(taxableBase * rate)
  return {
    breakup: [
      { title: o.name || o.id, amount: base, type: 'BASE_PRICE' },
      {
        title: regime === 'EXEMPT' ? 'Tax exempt' : `${regime} ${Number(o.tax_rate || 0)}%`,
        amount: taxAmount, type: 'TAX',
        taxDetail: { rate, included: false, taxableBase, taxRegime: regime, taxCategory: o.tax_category || 'BKP' },
      },
    ],
    totalAmount: base + taxAmount,
  }
}

// Tax regime / category / rate inputs for an offer, with a live total preview.
// Payout terms an offer may set (IONTradeOffer policies.settlement).
const SETTLEMENT_BASES = [
  ['AFTER_DELIVERY', 'After delivery'],
  ['AFTER_SHIPMENT', 'After shipment'],
  ['ON_CONFIRMATION', 'On order confirmation'],
  ['AFTER_RETURN_WINDOW', 'After the return window closes'],
]
const SETTLEMENT_WINDOWS = [
  ['PT2M', '2 minutes (testing)'], ['PT1H', '1 hour'], ['P1D', '1 day'], ['P3D', '3 days'],
  ['P7D', '7 days'], ['P14D', '14 days'], ['P30D', '30 days'],
]

// The offer form's buyer finder fee (one per offer; the form keeps it as
// commissions[0]).
const NEW_FEE = () => ({ type: 'PERCENT', value: '', applies_to: 'ITEM_TOTAL' })

// The buyer finder fee the seller pays the buyer app, on the offer's
// consideration (IONTradeConsideration buyerFinderFee): PERCENT of the item
// value without tax (ITEM_TOTAL) or with tax (ORDER_TOTAL), or a fixed AMOUNT
// per unit sold. null without a value.
function buildBuyerFinderFee(o) {
  const c = (o.commissions || [])[0]
  if (!c || c.value === '' || c.value == null) return null
  const fee = { feeType: c.type === 'AMOUNT' ? 'AMOUNT' : 'PERCENT', feeValue: Number(c.value) || 0 }
  if (fee.feeType === 'PERCENT') fee.appliesTo = c.applies_to || 'ITEM_TOTAL'
  return fee
}

// The seller's delivery charge per order, on the offer's consideration
// (IONTradeConsideration deliveryFee). The BPP charges the highest one among
// the offers ordered, once, as a DELIVERY_CHARGE line. null without a value.
function buildDeliveryFee(o) {
  if (o.delivery_fee === '' || o.delivery_fee == null) return null
  return { amount: Number(o.delivery_fee) || 0 }
}

// The delivery fee field of an offer form.
function DeliveryFeeField({ offer, onChange, labelCls, inputCls }) {
  const { t } = useI18n()
  return (
    <div className="p-3 rounded-lg bg-slate-800/50 border border-white/[0.06] space-y-2">
      <p className="text-xs font-semibold text-slate-300">🚚 {t('Delivery fee')}</p>
      <div><label className={labelCls}>{t('Per order ({currency})', { currency: offer.currency || 'IDR' })}</label>
        <input className={inputCls} type="number" min="0" step="1" value={offer.delivery_fee ?? ''}
          onChange={e => onChange('delivery_fee', e.target.value)} placeholder={t('Empty: no delivery fee')} />
      </div>
      <p className="text-[10px] text-slate-600">{t('Charged once per order for your own delivery; with several offers in one order, the highest fee applies. 0 is free delivery.')}</p>
    </div>
  )
}

// The offer's payout term, policies.settlement.
function buildSettlementPolicy(o) {
  return { settlementBasis: o.settlement_basis || 'AFTER_DELIVERY', settlementWindow: o.settlement_window || 'P1D' }
}

// Buyer finder fee and payout term of an offer form, with what the fee comes
// to per unit at the offer's price.
function SettlementTermsFields({ offer, onChange, labelCls, inputCls }) {
  const { t } = useI18n()
  const commissions = offer.commissions || []
  const price = Number(offer.price) || 0
  const withTax = offer.price ? buildPriceBreakup(offer).totalAmount : 0
  const perUnit = commissions.slice(0, 1).reduce((sum, c) => {
    const v = Number(c.value) || 0
    if (c.type === 'AMOUNT') return sum + v
    return sum + (c.applies_to === 'ORDER_TOTAL' ? withTax : price) * v / 100
  }, 0)
  const setFee = (k, v) => onChange('commissions', [{ ...(commissions[0] || NEW_FEE()), [k]: v }])
  const windows = SETTLEMENT_WINDOWS.some(([v]) => v === offer.settlement_window) || !offer.settlement_window
    ? SETTLEMENT_WINDOWS : [...SETTLEMENT_WINDOWS, [offer.settlement_window, offer.settlement_window]]
  return (
    <div className="p-3 rounded-lg bg-slate-800/50 border border-white/[0.06] space-y-2" data-tour="offer-settlement">
      <p className="text-xs font-semibold text-slate-300">💸 {t('Settlement terms')}</p>
      <p className="text-[11px] text-slate-500">{t('Buyer finder fee (paid to the buyer app)')}</p>
      {(() => {
        const c = commissions[0] || NEW_FEE()
        const percent = c.type !== 'AMOUNT'
        return (
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_0.8fr_1.2fr] gap-2 items-end">
            <div><label className={labelCls}>{t('Type')}</label>
              <select className={inputCls} value={c.type} onChange={e => setFee('type', e.target.value)}>
                <option value="PERCENT" className="bg-slate-900">{t('Percent')}</option>
                <option value="AMOUNT" className="bg-slate-900">{t('Fixed amount per unit')}</option>
              </select>
            </div>
            <div><label className={labelCls}>{percent ? t('Value (%)') : t('Value ({currency})', { currency: offer.currency || 'IDR' })}</label>
              <input className={inputCls} type="number" min="0" max={percent ? 100 : undefined} step="0.01" required
                value={c.value} onChange={e => setFee('value', e.target.value)} placeholder={percent ? '3' : '1000'} />
            </div>
            {percent ? (
              <div><label className={labelCls}>{t('Fee on')}</label>
                <select className={inputCls} value={c.applies_to} onChange={e => setFee('applies_to', e.target.value)}>
                  <option value="ITEM_TOTAL" className="bg-slate-900">{t('Item price (without tax)')}</option>
                  <option value="ORDER_TOTAL" className="bg-slate-900">{t('Price with tax')}</option>
                </select>
              </div>
            ) : <div />}
          </div>
        )
      })()}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        <div><label className={labelCls}>{t('Payout starts')}</label>
          <select className={inputCls} value={offer.settlement_basis} onChange={e => onChange('settlement_basis', e.target.value)}>
            {SETTLEMENT_BASES.map(([v, l]) => <option key={v} value={v} className="bg-slate-900">{t(l)}</option>)}
          </select>
        </div>
        <div><label className={labelCls}>{t('Paid out within')}</label>
          <select className={inputCls} value={offer.settlement_window} onChange={e => onChange('settlement_window', e.target.value)}>
            {windows.map(([v, l]) => <option key={v} value={v} className="bg-slate-900">{t(l)}</option>)}
          </select>
        </div>
      </div>
      <p className="text-[10px] text-slate-600">
        {price > 0 ? t('Buyer finder fee ≈ {currency} {amount} per unit at this price, deducted from your payout.', { currency: offer.currency || 'IDR', amount: Math.round(perUnit * 100) / 100 }) + ' ' : ''}
        {t('The payout is due this long after the event; with several offers in one order, the latest due date applies.')}
      </p>
    </div>
  )
}

function OfferTaxFields({ offer, onChange, labelCls, inputCls }) {
  const { t } = useI18n()
  const exempt = offer.tax_regime === 'EXEMPT'
  const preview = offer.price ? buildPriceBreakup(offer) : null
  const tax = preview?.breakup.find(b => b.type === 'TAX')
  return (
    <>
      <div><label className={labelCls}>{t('Tax Regime')}</label>
        <select className={inputCls} value={offer.tax_regime || 'PPN'} onChange={e => onChange('tax_regime', e.target.value)}>
          {TAX_REGIMES.map(r => <option key={r} className="bg-slate-900">{r}</option>)}
        </select>
      </div>
      <div><label className={labelCls}>{t('Tax Category')}</label>
        <select className={inputCls} value={offer.tax_category || 'BKP'} onChange={e => onChange('tax_category', e.target.value)}>
          {TAX_CATEGORIES.map(c => <option key={c} className="bg-slate-900">{c}</option>)}
        </select>
      </div>
      <div><label className={labelCls}>{t('Tax Rate (%)')}</label>
        <input type="number" min="0" step="any" className={inputCls} disabled={exempt}
          value={exempt ? '0' : (offer.tax_rate ?? '')} onChange={e => onChange('tax_rate', e.target.value)} placeholder="12" />
      </div>
      {preview && (
        <p className="col-span-full text-[11px] text-slate-500">
          {offer.tax_regime === 'PPN' && <>{t('PPN on DPP 11/12 × price (Rp {amount})', { amount: tax.taxDetail.taxableBase.toLocaleString(localeNow()) })} · </>}
          {t('Tax Rp {amount}', { amount: tax.amount.toLocaleString(localeNow()) })} · {t('Buyer pays')} <span className="text-slate-300 font-semibold">Rp {preview.totalAmount.toLocaleString(localeNow())}</span>
        </p>
      )}
    </>
  )
}

// RetailOffer 2.1 policies.returns.method / policies.replacement.method enum.
const RETURN_METHODS = ['SELLER_PICKUP', 'BUYER_SHIP', 'DROP_OFF']
// RetailOffer 2.1 policies.returns.restockingFee.type enum.
const FEE_TYPES = ['PERCENTAGE', 'FIXED']

// Promotion fields of the offer form (Release 2 IONTradeOffer offerType +
// mechanics). promo_type '' is an ordinary offer.
const EMPTY_PROMOTION = () => ({
  promo_type: '', promo_code: '', promo_discount_type: 'PERCENT', promo_value: '', promo_cap: '',
  promo_min_basket: '', promo_buy: '2', promo_get: '1', promo_max_delivery: '',
  promo_stacking_group: '', promo_usage_limit: '',
})
const PROMOTION_TYPES = ['', 'VOUCHER', 'DISCOUNT', 'FREE_DELIVERY', 'BUY_X_GET_Y']
const STACKING_GROUPS = ['', 'SELLER', 'PLATFORM', 'PAYMENT', 'BRAND', 'SHIPPING', 'CASHBACK']

// offerType + mechanics (+ stackingGroup, usageLimitPerUser) for the form's
// promotion, or {} for an ordinary offer. A DISCOUNT here is a basket
// discount (an item discount belongs in the price itself).
function buildPromotion(o) {
  if (!o.promo_type) return {}
  const n = v => (v === '' || v == null ? undefined : Number(v))
  const discount = () => {
    const d = { type: o.promo_discount_type || 'PERCENT', value: n(o.promo_value) }
    if (d.type === 'PERCENT' && n(o.promo_cap)) d.cap = n(o.promo_cap)
    return d
  }
  const min = n(o.promo_min_basket)
  let mechanics
  switch (o.promo_type) {
    case 'VOUCHER':
      mechanics = { voucher: { code: (o.promo_code || '').trim().toUpperCase(), discount: discount(), ...(min ? { minBasketAmount: min } : {}) } }
      break
    case 'DISCOUNT':
      mechanics = { discount: { discount: discount(), appliesTo: 'BASKET', minBasketAmount: min } }
      break
    case 'FREE_DELIVERY':
      mechanics = { freeDelivery: { minBasketAmount: min, ...(n(o.promo_max_delivery) ? { maxDiscountAmount: n(o.promo_max_delivery) } : {}) } }
      break
    case 'BUY_X_GET_Y':
      mechanics = { buyXGetY: { buyQuantity: n(o.promo_buy), getQuantity: n(o.promo_get), rewardScope: 'SAME_RESOURCE', rewardDiscount: { type: 'PERCENT', value: 100 } } }
      break
    default:
      return {}
  }
  return {
    offerType: o.promo_type, mechanics,
    ...(o.promo_stacking_group ? { stackingGroup: o.promo_stacking_group } : {}),
    ...(n(o.promo_usage_limit) ? { usageLimitPerUser: n(o.promo_usage_limit) } : {}),
  }
}

// Reverse of buildPromotion: a stored offer's offerAttributes back into the
// form's promotion fields.
function promotionToForm(a) {
  const blank = EMPTY_PROMOTION()
  const m = a?.mechanics || {}
  const s = v => (v == null ? '' : String(v))
  const fromDiscount = d => d ? { promo_discount_type: d.type || 'PERCENT', promo_value: s(d.value), promo_cap: s(d.cap) } : {}
  const common = { promo_stacking_group: a?.stackingGroup || '', promo_usage_limit: s(a?.usageLimitPerUser) }
  if (m.voucher) return { ...blank, ...common, promo_type: 'VOUCHER', promo_code: m.voucher.code || '', ...fromDiscount(m.voucher.discount), promo_min_basket: s(m.voucher.minBasketAmount) }
  if (m.discount) return { ...blank, ...common, promo_type: 'DISCOUNT', ...fromDiscount(m.discount.discount), promo_min_basket: s(m.discount.minBasketAmount) }
  if (m.freeDelivery) return { ...blank, ...common, promo_type: 'FREE_DELIVERY', promo_min_basket: s(m.freeDelivery.minBasketAmount), promo_max_delivery: s(m.freeDelivery.maxDiscountAmount) }
  if (m.buyXGetY) return { ...blank, ...common, promo_type: 'BUY_X_GET_Y', promo_buy: s(m.buyXGetY.buyQuantity), promo_get: s(m.buyXGetY.getQuantity) }
  return blank
}

// The offer form's promotion section: a coupon (VOUCHER), a basket
// discount, free delivery or buy X get Y, checked by the BPP at select.
function PromotionFields({ offer, onChange, labelCls, inputCls }) {
  const { t } = useI18n()
  const type = offer.promo_type || ''
  const cur = offer.currency || 'IDR'
  const hasDiscount = type === 'VOUCHER' || type === 'DISCOUNT'
  return (
    <div className="p-3 rounded-lg bg-slate-800/50 border border-white/[0.06] space-y-2">
      <p className="text-xs font-semibold text-slate-300">🏷️ {t('Promotion')}</p>
      <div><label className={labelCls}>{t('Promotion type')}</label>
        <select className={inputCls} value={type} onChange={e => onChange('promo_type', e.target.value)}>
          {PROMOTION_TYPES.map(p => <option key={p} value={p}>{p ? t(p) : t('None (ordinary offer)')}</option>)}
        </select>
      </div>
      {type === 'VOUCHER' && (
        <div><label className={labelCls}>{t('Coupon code *')}</label>
          <input className={inputCls} value={offer.promo_code || ''} maxLength={128}
            onChange={e => onChange('promo_code', e.target.value.toUpperCase())} placeholder="HEMAT20" />
        </div>
      )}
      {hasDiscount && (
        <div className="grid grid-cols-3 gap-2">
          <div><label className={labelCls}>{t('Discount')}</label>
            <select className={inputCls} value={offer.promo_discount_type} onChange={e => onChange('promo_discount_type', e.target.value)}>
              <option value="PERCENT">%</option>
              <option value="AMOUNT">{cur}</option>
            </select>
          </div>
          <div><label className={labelCls}>{t('Value *')}</label>
            <input className={inputCls} type="number" min="0" max={offer.promo_discount_type === 'PERCENT' ? 100 : undefined}
              value={offer.promo_value} onChange={e => onChange('promo_value', e.target.value)} placeholder={offer.promo_discount_type === 'PERCENT' ? '20' : '10000'} />
          </div>
          {offer.promo_discount_type === 'PERCENT' && (
            <div><label className={labelCls}>{t('Cap ({currency})', { currency: cur })}</label>
              <input className={inputCls} type="number" min="0" value={offer.promo_cap} onChange={e => onChange('promo_cap', e.target.value)} placeholder="25000" />
            </div>
          )}
        </div>
      )}
      {(hasDiscount || type === 'FREE_DELIVERY') && (
        <div><label className={labelCls}>{type === 'VOUCHER' ? t('Minimum basket ({currency})', { currency: cur }) : t('Minimum basket ({currency}) *', { currency: cur })}</label>
          <input className={inputCls} type="number" min="0" value={offer.promo_min_basket} onChange={e => onChange('promo_min_basket', e.target.value)} placeholder="75000" />
        </div>
      )}
      {type === 'FREE_DELIVERY' && (
        <div><label className={labelCls}>{t('Most taken off delivery ({currency})', { currency: cur })}</label>
          <input className={inputCls} type="number" min="0" value={offer.promo_max_delivery} onChange={e => onChange('promo_max_delivery', e.target.value)} placeholder={t('Empty: all of it')} />
        </div>
      )}
      {type === 'BUY_X_GET_Y' && (
        <div className="grid grid-cols-2 gap-2">
          <div><label className={labelCls}>{t('Buy')}</label>
            <input className={inputCls} type="number" min="1" step="1" value={offer.promo_buy} onChange={e => onChange('promo_buy', e.target.value)} />
          </div>
          <div><label className={labelCls}>{t('Get free')}</label>
            <input className={inputCls} type="number" min="1" step="1" value={offer.promo_get} onChange={e => onChange('promo_get', e.target.value)} />
          </div>
        </div>
      )}
      {type && (
        <div className="grid grid-cols-2 gap-2">
          <div><label className={labelCls}>{t('Stacking group')}</label>
            <select className={inputCls} value={offer.promo_stacking_group} onChange={e => onChange('promo_stacking_group', e.target.value)}>
              {STACKING_GROUPS.map(g => <option key={g} value={g}>{g || t('None')}</option>)}
            </select>
          </div>
          <div><label className={labelCls}>{t('Uses per buyer')}</label>
            <input className={inputCls} type="number" min="1" step="1" value={offer.promo_usage_limit} onChange={e => onChange('promo_usage_limit', e.target.value)} placeholder={t('Empty: no limit')} />
          </div>
        </div>
      )}
      {type && <p className="text-[10px] text-slate-600">{t('Buyers get this when they order with this offer. Your app checks the dates, minimum basket, cap and limits at checkout and shows the discount in the quote.')}</p>}
    </div>
  )
}

const EMPTY_OFFER = () => ({
  id: '', name: '', short_desc: '', resource_ids: '', price: '', currency: 'IDR', delivery_fee: '',
  // tax (price is pre-tax; see buildPriceBreakup)
  tax_regime: 'PPN', tax_category: 'BKP', tax_rate: '12',
  validity_start: '', validity_end: '',
  // offer attributes
  offer_context: 'https://schema.ion.id/release2/schema/extension/trade/TradeOffer/v1/context.jsonld',
  // policies
  returns_allowed: true, returns_window: 'P7D', returns_method: 'SELLER_PICKUP',
  returns_fee_type: '', returns_fee_value: '',
  cancel_allowed: true, cancel_window: 'PT2H', cancel_event: 'BEFORE_PACKING',
  replace_allowed: true, replace_window: 'P7D', replace_method: 'SELLER_PICKUP', replace_subject_avail: true,
  // settlement terms: the commission paid to the buyer app (on the price
  // consideration) and the payout term (policies.settlement)
  commissions: [{ name: 'Finder fee', type: 'PERCENT', value: '3', applies_to: 'ITEM_TOTAL' }],
  settlement_basis: 'AFTER_DELIVERY', settlement_window: 'P1D',
  // payment & serviceability
  cod_available: true,
  max_distance: '15', distance_unit: 'KM',
  // Release 2 promotion (offerAttributes.offerType + mechanics); '' = none
  ...EMPTY_PROMOTION(),
})

const CATALOG_TYPES = ['', 'regular']

// ---------------------------------------------------------------------------
// Auto-fill seed data — pool of real Indonesian snack products.
// Each entry maps 1:1 to a complete form state (catalog + 1 resource + 1 offer).
// ---------------------------------------------------------------------------
// A sample validity period for Auto-fill: from now for a year, in the
// datetime-local form (local time, YYYY-MM-DDTHH:mm).
const sampleValidity = () => {
  const local = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  const now = new Date(), end = new Date(now)
  end.setFullYear(end.getFullYear() + 1)
  return { validity_start: local(now), validity_end: local(end) }
}

const AUTO_FILL_POOL = [
  {
    catalog_id: 'cat-khong-guan-001', catalog_name: 'Toko Camilan Nusantara', catalog_type: '',
    validity_start: '2026-04-11', validity_end: '2027-04-11',
    resources: [{
      ...EMPTY_RESOURCE(),
      id: 'res-biscuit-khong-guan-001',
      name: 'Biskuit Kaleng Khong Guan (Khong Guan Assorted Biscuits Tin)',
      short_desc: 'Aneka biskuit renyah dalam kaleng ikonik (Assorted crispy biscuits in iconic tin)',
      long_desc: 'Koleksi biskuit klasik Khong Guan dengan berbagai rasa: vanila, cokelat, dan keju. Hadir dalam kaleng dekoratif yang bisa digunakan kembali. (Classic Khong Guan biscuit collection with vanilla, chocolate, and cheese varieties in a reusable decorative tin.)',
      media_url: 'https://images.unsplash.com/photo-1558961363-fa8fdf82db35?w=800&q=80',
      brand: 'Khong Guan', origin_country: 'ID',
      weight_value: '1600', weight_unit: 'G', color: 'Red', material: 'Tin', finish: 'Glossy',
      mfr_type: 'MANUFACTURER', mfr_name: 'Khong Guan Biscuit Factory Pte Ltd', mfr_address: 'Jakarta, DKI Jakarta, ID',
      common_name: 'Biskuit Assorted (Assorted Biscuits)', net_qty_value: '1600', net_qty_unit: 'G',
    }],
    offers: [{
      ...EMPTY_OFFER(),
      commissions: [{ name: 'Finder fee', type: 'PERCENT', value: '3', applies_to: 'ITEM_TOTAL' }], settlement_basis: 'AFTER_DELIVERY', settlement_window: 'P1D',
      id: 'offer-biscuit-khong-guan-001', name: 'Biskuit Kaleng Khong Guan (Khong Guan Assorted Biscuits Tin)',
      short_desc: 'Aneka biskuit renyah dalam kaleng ikonik', resource_ids: 'res-biscuit-khong-guan-001',
      price: '185000', currency: 'IDR', delivery_fee: '10000', validity_start: '2026-04-11', validity_end: '2027-04-11',
    }],
  },
  {
    catalog_id: 'cat-chitato-001', catalog_name: 'Toko Camilan Nusantara', catalog_type: '',
    validity_start: '2026-04-11', validity_end: '2027-04-11',
    resources: [{
      ...EMPTY_RESOURCE(),
      id: 'res-chips-chitato-sapi-003',
      name: 'Keripik Chitato Rasa Sapi Panggang (Chitato Beef BBQ Potato Chips)',
      short_desc: 'Keripik kentang gurih rasa sapi panggang (Crunchy potato chips with BBQ beef flavor)',
      long_desc: 'Chitato hadir dengan rasa Sapi Panggang yang kaya dan bumbu khas Indonesia. Dibuat dari kentang pilihan yang diproses dengan teknologi modern untuk tekstur renyah sempurna. (Chitato with rich BBQ Beef flavor and distinctive Indonesian seasoning, made from selected potatoes for perfect crunch.)',
      media_url: 'https://images.unsplash.com/photo-1621939514649-280e2ee25f60?w=800&q=80',
      brand: 'Chitato', origin_country: 'ID',
      weight_value: '68', weight_unit: 'G', color: 'Red', material: 'Plastic', finish: 'Glossy',
      mfr_type: 'MANUFACTURER', mfr_name: 'PT Indofood CBP Sukses Makmur Tbk', mfr_address: 'Jakarta, DKI Jakarta, ID',
      common_name: 'Keripik Kentang (Potato Chips)', net_qty_value: '68', net_qty_unit: 'G',
    }],
    offers: [{
      ...EMPTY_OFFER(),
      commissions: [{ name: 'Finder fee', type: 'PERCENT', value: '4', applies_to: 'ORDER_TOTAL' }, { name: 'Platform fee', type: 'PERCENT', value: '1', applies_to: 'ITEM_TOTAL' }], settlement_basis: 'AFTER_DELIVERY', settlement_window: 'P3D',
      id: 'offer-chips-chitato-sapi-003', name: 'Keripik Chitato Rasa Sapi Panggang (Chitato Beef BBQ Potato Chips)',
      short_desc: 'Keripik kentang gurih rasa sapi panggang', resource_ids: 'res-chips-chitato-sapi-003',
      price: '12000', currency: 'IDR', delivery_fee: '8000', validity_start: '2026-04-11', validity_end: '2027-04-11',
      returns_allowed: false, replace_window: 'P3D',
    }],
  },
  {
    catalog_id: 'cat-lapis-legit-001', catalog_name: 'Toko Camilan Nusantara', catalog_type: '',
    validity_start: '2026-04-11', validity_end: '2027-04-11',
    resources: [{
      ...EMPTY_RESOURCE(),
      id: 'res-cake-lapis-legit-005',
      name: 'Kue Lapis Legit Premium (Premium Spekkoek Layered Cake)',
      short_desc: 'Kue lapis klasik Belanda-Indonesia dengan lapisan sempurna (Classic Dutch-Indonesian layered cake)',
      long_desc: 'Lapis Legit adalah kue tradisional warisan Belanda-Indonesia yang dibuat dengan lebih dari 18 lapisan tipis. Setiap lapisan dipanggang satu per satu menggunakan rempah pilihan seperti kayu manis, cengkeh, dan kapulaga. (Lapis Legit is a traditional Dutch-Indonesian heritage cake with over 18 thin layers, each baked individually using selected spices like cinnamon, cloves, and cardamom.)',
      media_url: 'https://images.unsplash.com/photo-1578985545062-69928b1d9587?w=800&q=80',
      brand: 'Dapur Lapis', origin_country: 'ID',
      weight_value: '700', weight_unit: 'G', color: 'Brown', material: 'Paper Box', finish: 'Matte',
      mfr_type: 'MANUFACTURER', mfr_name: 'CV Dapur Lapis Nusantara', mfr_address: 'Bandung, Jawa Barat, ID',
      common_name: 'Kue Lapis Legit (Spekkoek Cake)', net_qty_value: '700', net_qty_unit: 'G',
    }],
    offers: [{
      ...EMPTY_OFFER(),
      commissions: [{ name: 'Finder fee', type: 'AMOUNT', value: '5000' }], settlement_basis: 'AFTER_RETURN_WINDOW', settlement_window: 'P1D',
      id: 'offer-cake-lapis-legit-005', name: 'Kue Lapis Legit Premium (Premium Spekkoek Layered Cake)',
      short_desc: 'Kue lapis klasik Belanda-Indonesia', resource_ids: 'res-cake-lapis-legit-005',
      price: '185000', currency: 'IDR', delivery_fee: '0', validity_start: '2026-04-11', validity_end: '2027-04-11',
      returns_allowed: false, replace_allowed: false, max_distance: '10',
    }],
  },
  {
    catalog_id: 'cat-monde-butter-001', catalog_name: 'Toko Camilan Nusantara', catalog_type: '',
    validity_start: '2026-04-11', validity_end: '2027-04-11',
    resources: [{
      ...EMPTY_RESOURCE(),
      id: 'res-biscuit-monde-butter-007',
      name: 'Biskuit Monde Butter Cookies (Monde Butter Cookies)',
      short_desc: 'Kue kering butter premium dalam kaleng cantik (Premium butter cookies in a beautiful tin)',
      long_desc: 'Monde Butter Cookies hadir dalam kaleng premium dengan pilihan cookies berbentuk bunga, pretzel, dan cinnamon. Dibuat dari butter pilihan berkualitas tinggi dengan tekstur yang lumer di mulut. (Monde Butter Cookies in premium tin with flower-shaped, pretzel, and cinnamon cookie varieties. Made from high-quality selected butter with a melt-in-your-mouth texture.)',
      media_url: 'https://images.unsplash.com/photo-1548365328-8c6db3220e4c?w=800&q=80',
      brand: 'Monde', origin_country: 'ID',
      weight_value: '454', weight_unit: 'G', color: 'Blue', material: 'Tin', finish: 'Glossy',
      mfr_type: 'MANUFACTURER', mfr_name: 'PT Monde Mahkota Biskuit', mfr_address: 'Jakarta, DKI Jakarta, ID',
      common_name: 'Kue Kering Butter (Butter Cookies)', net_qty_value: '454', net_qty_unit: 'G',
    }],
    offers: [{
      ...EMPTY_OFFER(),
      commissions: [{ name: 'Finder fee', type: 'PERCENT', value: '2.5', applies_to: 'ITEM_TOTAL' }], settlement_basis: 'ON_CONFIRMATION', settlement_window: 'P7D',
      id: 'offer-biscuit-monde-butter-007', name: 'Biskuit Monde Butter Cookies (Monde Butter Cookies)',
      short_desc: 'Kue kering butter premium dalam kaleng cantik', resource_ids: 'res-biscuit-monde-butter-007',
      price: '120000', currency: 'IDR', delivery_fee: '12000', validity_start: '2026-04-11', validity_end: '2027-04-11',
    }],
  },
  {
    catalog_id: 'cat-brownies-amanda-001', catalog_name: 'Toko Camilan Nusantara', catalog_type: '',
    validity_start: '2026-04-11', validity_end: '2027-04-11',
    resources: [{
      ...EMPTY_RESOURCE(),
      id: 'res-cake-brownies-amanda-009',
      name: 'Brownies Kukus Amanda Cokelat (Amanda Steamed Chocolate Brownies)',
      short_desc: 'Brownies kukus lembut khas Bandung dengan cokelat premium (Soft steamed Bandung-style brownies)',
      long_desc: 'Brownies Kukus Amanda adalah ikon kuliner Bandung yang terkenal. Dibuat dengan cokelat premium, teksturnya sangat lembut dan basah. Tersedia dalam varian original, keju, dan tiramisu. (Amanda Steamed Brownies are a famous Bandung culinary icon. Made with premium chocolate, extremely soft and moist. Available in original, cheese, and tiramisu variants.)',
      media_url: 'https://images.unsplash.com/photo-1606313564200-e75d5e30476c?w=800&q=80',
      brand: 'Amanda', origin_country: 'ID',
      weight_value: '800', weight_unit: 'G', color: 'Brown', material: 'Cardboard', finish: 'Matte',
      mfr_type: 'MANUFACTURER', mfr_name: 'CV Amanda Brownies', mfr_address: 'Bandung, Jawa Barat, ID',
      common_name: 'Brownies Kukus (Steamed Brownies)', net_qty_value: '800', net_qty_unit: 'G',
    }],
    offers: [{
      ...EMPTY_OFFER(),
      commissions: [{ name: 'Finder fee', type: 'AMOUNT', value: '2000' }], settlement_basis: 'AFTER_SHIPMENT', settlement_window: 'P3D',
      id: 'offer-cake-brownies-amanda-009', name: 'Brownies Kukus Amanda Cokelat (Amanda Steamed Chocolate Brownies)',
      short_desc: 'Brownies kukus lembut khas Bandung dengan cokelat premium', resource_ids: 'res-cake-brownies-amanda-009',
      price: '95000', currency: 'IDR', delivery_fee: '15000', validity_start: '2026-04-11', validity_end: '2027-04-11',
      returns_allowed: false, replace_allowed: false, max_distance: '10',
    }],
  },
]

const TRADE_RESOURCE_CONTEXT = 'https://schema.ion.id/release2/schema/extension/trade/TradeResource/v1/context.jsonld'

// A product's availability signal (IONTradeResource availability.status).
// A stock count is never published -- only one of these.
const AVAILABILITY_STATUSES = [
  ['IN_STOCK', 'In stock'], ['LOW_STOCK', 'Low stock'], ['OUT_OF_STOCK', 'Out of stock'],
  ['PREORDER', 'Pre-order'], ['DISCONTINUED', 'Discontinued'],
]

// Build resourceAttributes JSON-LD object from flat form fields.
function buildResourceAttrs(r) {
  const hasIdentity = r.brand || r.origin_country
  const hasPhysical = r.weight_value || r.volume_value || r.dim_length || r.color || r.material || r.finish
  const hasPkg = r.mfr_name || r.common_name || r.net_qty_value

  // Every product publishes its availability, so there are always attributes.
  const attrs = {
    '@context': TRADE_RESOURCE_CONTEXT,
    '@type': 'ion:IONTradeResource',
    availability: { status: r.availability || 'IN_STOCK' },
  }
  if (r.product_highlights) attrs.productHighlights = r.product_highlights
  if (r.specifications) attrs.specifications = r.specifications
  if (hasIdentity) {
    attrs.identity = {}
    if (r.brand) attrs.identity.brand = r.brand
    if (r.origin_country) attrs.identity.originCountry = r.origin_country
  }
  if (hasPhysical) {
    attrs.physical = {}
    if (r.weight_value) attrs.physical.weight = { unitCode: r.weight_unit, unitQuantity: Number(r.weight_value) }
    if (r.volume_value) attrs.physical.volume = { unitCode: r.volume_unit, unitQuantity: Number(r.volume_value) }
    if (r.dim_length || r.dim_breadth || r.dim_height)
      attrs.physical.dimensions = { unit: r.dim_unit, length: Number(r.dim_length) || 0, breadth: Number(r.dim_breadth) || 0, height: Number(r.dim_height) || 0 }
    if (r.color || r.material || r.finish) {
      attrs.physical.appearance = {}
      if (r.color) attrs.physical.appearance.color = r.color
      if (r.material) attrs.physical.appearance.material = r.material
      if (r.finish) attrs.physical.appearance.finish = r.finish
    }
  }
  if (hasPkg) {
    attrs.packagedGoodsDeclaration = {}
    if (r.mfr_name) attrs.packagedGoodsDeclaration.manufacturerOrPacker = { type: r.mfr_type, name: r.mfr_name, ...(r.mfr_address ? { address: r.mfr_address } : {}) }
    if (r.common_name) attrs.packagedGoodsDeclaration.commonOrGenericName = r.common_name
    if (r.net_qty_value) attrs.packagedGoodsDeclaration.netQuantity = { unitCode: r.net_qty_unit, unitQuantity: Number(r.net_qty_value) }
  }
  return attrs
}

// ── Product variants (Release 2, ION-R2-TRD-0003) ──────────────────────
// A product sold in several versions (colours, sizes, storage, RAM) is a
// variant family: one product (SKU) per combination, each with its own offer
// and price, tied together by a family id. Exactly one SKU is the default --
// the one buyers see first. A SKU's choices also set the matching product
// attribute (physical.appearance.color, fashion.size, electronics.storage,
// electronics.ram), so the two always agree, as the network checks.
const VARIANT_AXES = [
  { id: 'color', label: 'Color', nameId: 'Warna', nameEn: 'Color', placeholder: 'Black' },
  { id: 'size', label: 'Size', nameId: 'Ukuran', nameEn: 'Size', placeholder: 'M' },
  { id: 'storage', label: 'Storage', nameId: 'Penyimpanan', nameEn: 'Storage', placeholder: '256 GB' },
  { id: 'ram', label: 'RAM', nameId: 'Memori', nameEn: 'Memory', placeholder: '8 GB' },
]

function EMPTY_VARIANT() { return { family_id: '', is_default: false, values: {} } }

// A choice's language-independent code: "Phantom Black" -> phantom-black,
// "256 GB" -> 256gb (as in ION's examples).
function variantCode(axis, value) {
  const code = String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return axis === 'storage' || axis === 'ram' ? code.replaceAll('-', '') : code
}

// "256 GB" -> { unitQuantity: 256, unitText: 'GB' }, or null.
function variantQuantity(value) {
  const m = String(value).trim().match(/^(\d+(?:\.\d+)?)\s*(\S.*)$/)
  return m ? { unitQuantity: Number(m[1]), unitText: m[2].trim() } : null
}

// The axes a SKU's choices fill, in VARIANT_AXES order.
const variantAxesOf = values => VARIANT_AXES.filter(a => String(values?.[a.id] ?? '').trim())

const sameText = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()

// Sets resource attributes' variant fields (in place) from the form's
// variant: resourceStructure VARIANT, the family id, the default flag, the
// groups and this SKU's values, and the product attribute each choice must
// agree with. Without a family id the product is PLAIN (or keeps another
// structure it was saved with). stored: the SKU's attributes as saved, whose
// group names and value texts (e.g. Bahasa and English) are kept.
function applyVariantAttrs(attrs, variant, stored = {}) {
  for (const k of ['variantFamilyId', 'isDefaultVariant', 'variantGroups', 'variantValues']) delete attrs[k]
  const familyId = (variant?.family_id || '').trim()
  if (!familyId) {
    attrs.resourceStructure = stored.resourceStructure && stored.resourceStructure !== 'VARIANT' ? stored.resourceStructure : 'PLAIN'
    return attrs
  }
  const axes = variantAxesOf(variant.values)
  const storedGroups = Object.fromEntries((stored.variantGroups || []).map(g => [g.id, g]))
  const storedValues = Object.fromEntries((stored.variantValues || []).map(v => [v.option, v]))
  attrs.resourceStructure = 'VARIANT'
  attrs.variantFamilyId = familyId
  attrs.isDefaultVariant = !!variant.is_default
  attrs.variantGroups = axes.map(a => storedGroups[a.id] || { id: a.id, name: { id: a.nameId, en: a.nameEn } })
  attrs.variantValues = axes.map(a => {
    const text = String(variant.values[a.id]).trim()
    const old = storedValues[a.id]
    if (old && (sameText(old.value?.id, text) || sameText(old.value?.en, text))) return old
    return { option: a.id, code: variantCode(a.id, text), value: { id: text, en: text } }
  })
  for (const a of axes) {
    const text = String(variant.values[a.id]).trim()
    if (a.id === 'color') {
      attrs.physical = { ...(attrs.physical || {}) }
      attrs.physical.appearance = { ...(attrs.physical.appearance || {}), color: text }
    } else if (a.id === 'size') {
      attrs.fashion = { ...(attrs.fashion || {}), size: text }
    } else {
      const q = variantQuantity(text)
      if (q) attrs.electronics = { ...(attrs.electronics || {}), [a.id]: q }
    }
  }
  return attrs
}

// The form's variant from saved resource attributes.
function variantFromAttrs(a = {}) {
  if (!a.variantFamilyId) return EMPTY_VARIANT()
  return {
    family_id: a.variantFamilyId,
    is_default: !!a.isDefaultVariant,
    values: Object.fromEntries((a.variantValues || []).map(v => [v.option, v.value?.en ?? v.value?.id ?? v.code])),
  }
}

// "Black / 256 GB / 8 GB" -- a SKU's choices, for labels.
const variantLabel = values => variantAxesOf(values).map(a => String(values[a.id]).trim()).join(' / ')

// Family id, default flag and one choice per axis, on the product form.
function VariantFields({ variant, onChange, labelCls, inputCls, t }) {
  const v = variant || EMPTY_VARIANT()
  const set = (k, val) => onChange({ ...v, [k]: val })
  return (
    <div className="space-y-3">
      <div>
        <label className={labelCls}>{t('Variant family ID')}</label>
        <input className={inputCls} value={v.family_id} onChange={e => set('family_id', e.target.value)} placeholder="nusa-x1" />
        <p className="mt-1 text-[10px] text-slate-600">{t('Leave empty for a product without versions. Every version (colour, size, storage, RAM) of one product uses the same family ID.')}</p>
      </div>
      {v.family_id.trim() && (
        <>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" className="accent-blue-500" checked={!!v.is_default} onChange={e => set('is_default', e.target.checked)} />
            <span className="text-xs text-slate-300">{t('Default version (shown to buyers first; one per family)')}</span>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {VARIANT_AXES.map(a => (
              <div key={a.id}>
                <label className={labelCls}>{t(a.label)}</label>
                <input className={inputCls} value={v.values?.[a.id] ?? ''} placeholder={a.placeholder}
                  onChange={e => set('values', { ...(v.values || {}), [a.id]: e.target.value })} />
              </div>
            ))}
          </div>
          <p className="text-[10px] text-slate-600">{t('Fill the same fields on every version of the family. They also set the product\'s colour, size, storage and RAM.')}</p>
        </>
      )}
    </div>
  )
}

// Build offerAttributes JSON-LD from flat form fields.
// Returns undefined when no meaningful attributes are set so the field is
// omitted from the payload entirely (avoids sending a broken @context to CDS).
// Most images one product may have: the main image plus the extra ones.
const MAX_PRODUCT_IMAGES = 8

// The form's image URLs (main image first), trimmed, without blanks or repeats.
function productImageUrls(r) {
  return [...new Set([r.media_url, ...(r.more_media || [])].map(u => (u || '').trim()).filter(Boolean))]
}

// descriptor.mediaFile for the form's images.
function productMediaFiles(r) {
  const mime = u => {
    const ext = u.split(/[?#]/)[0].split('.').pop().toLowerCase()
    return { png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', avif: 'image/avif' }[ext] || 'image/jpeg'
  }
  return productImageUrls(r).map(uri => ({ uri, mimeType: mime(uri) }))
}

// Reverse of buildResourceAttrs + the publish descriptor: a stored resource
// (GET /catalogs/:id/resources/:rid) back into the Add Product form's fields.
function resourceToForm(r) {
  const a = r.resourceAttributes || {}
  const id = a.identity || {}, ph = a.physical || {}, ap = ph.appearance || {}, dim = ph.dimensions || {}
  const pkg = a.packagedGoodsDeclaration || {}, mfr = pkg.manufacturerOrPacker || {}
  const s = v => (v == null ? '' : String(v))
  return {
    ...EMPTY_RESOURCE(),
    id: r.id, name: r.descriptor?.name || '', short_desc: r.descriptor?.shortDesc || '', long_desc: r.descriptor?.longDesc || '',
    media_url: r.descriptor?.mediaFile?.[0]?.uri || '',
    more_media: (r.descriptor?.mediaFile || []).slice(1).map(m => m.uri).filter(Boolean),
    availability: a.availability?.status || 'IN_STOCK',
    product_highlights: a.productHighlights || '', specifications: a.specifications || '',
    brand: id.brand || '', origin_country: id.originCountry || '',
    weight_value: s(ph.weight?.unitQuantity), weight_unit: ph.weight?.unitCode || 'G',
    volume_value: s(ph.volume?.unitQuantity), volume_unit: ph.volume?.unitCode || 'ML',
    dim_unit: dim.unit || 'CM', dim_length: s(dim.length || ''), dim_breadth: s(dim.breadth || ''), dim_height: s(dim.height || ''),
    color: ap.color || '', material: ap.material || '', finish: ap.finish || '',
    mfr_type: mfr.type || 'MANUFACTURER', mfr_name: mfr.name || '', mfr_address: mfr.address || '',
    common_name: pkg.commonOrGenericName || '',
    net_qty_value: s(pkg.netQuantity?.unitQuantity), net_qty_unit: pkg.netQuantity?.unitCode || 'ML',
    variant: variantFromAttrs(a),
  }
}

// Reverse of buildOfferAttrs + buildPriceBreakup: a stored offer
// (GET /catalogs/:id/offers/:oid) back into the offer form's fields.
function offerToForm(o) {
  const a = o.offerAttributes || {}
  const pol = a.policies || {}, ret = pol.returns || {}, can = pol.cancellation || {}, rep = pol.replacement || {}
  const svc = a.serviceability || {}
  const ca = o.considerations?.[0]?.considerationAttributes || {}
  // The buyer finder fee: on the consideration (buyerFinderFee), or stored
  // the earlier ways (policies.commission entries, consideration commission).
  const fee = ca.buyerFinderFee || (Array.isArray(pol.commission) ? pol.commission[0] : ca.commission)
  const commissions = fee ? [fee] : null
  const payout = pol.settlement || {}
  const base = (ca.breakup || []).find(b => b.type === 'BASE_PRICE')
  const tax = (ca.breakup || []).find(b => b.type === 'TAX')
  const local = iso => {
    if (!iso) return ''
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? '' : new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  }
  const blank = EMPTY_OFFER()
  return {
    ...blank,
    id: o.id, name: o.descriptor?.name || '', short_desc: o.descriptor?.shortDesc || '',
    resource_ids: (o.resourceIds || []).join(', '),
    price: base ? String(base.amount) : ca.totalAmount != null ? String(ca.totalAmount) : '',
    currency: ca.currency || 'IDR',
    delivery_fee: ca.deliveryFee?.amount != null ? String(ca.deliveryFee.amount) : '',
    tax_regime: tax?.taxDetail?.taxRegime || (tax ? 'PPN' : 'EXEMPT'),
    tax_category: tax?.taxDetail?.taxCategory || 'BKP',
    tax_rate: tax?.taxDetail?.rate != null ? String(Math.round(tax.taxDetail.rate * 10000) / 100) : blank.tax_rate,
    validity_start: local(o.validity?.startDate), validity_end: local(o.validity?.endDate),
    offer_context: a['@context'] || blank.offer_context,
    returns_allowed: !!ret.allowed, returns_window: ret.window || blank.returns_window, returns_method: ret.method || blank.returns_method,
    returns_fee_type: ret.restockingFee?.type || '', returns_fee_value: ret.restockingFee?.value != null ? String(ret.restockingFee.value) : '',
    cancel_allowed: !!can.allowed, cancel_window: can.window || blank.cancel_window, cancel_event: can.cutoffEvent || blank.cancel_event,
    replace_allowed: !!rep.allowed, replace_window: rep.window || blank.replace_window, replace_method: rep.method || blank.replace_method,
    replace_subject_avail: rep.subjectToAvailability ?? blank.replace_subject_avail,
    commissions: commissions
      // ION names (feeType, feeValue), or the earlier ones (type, value)
      ? commissions.map(c => {
        const value = c.feeValue ?? c.value
        return { type: c.feeType ?? c.type ?? 'PERCENT', value: value != null ? String(value) : '', applies_to: c.appliesTo || 'ITEM_TOTAL' }
      })
      : blank.commissions,
    settlement_basis: payout.settlementBasis || blank.settlement_basis,
    settlement_window: payout.settlementWindow || blank.settlement_window,
    cod_available: !!a.paymentConstraints?.codAvailable,
    max_distance: svc.distanceConstraint?.maxDistance != null ? String(svc.distanceConstraint.maxDistance) : '',
    distance_unit: svc.distanceConstraint?.unit || 'KM',
    ...promotionToForm(a),
  }
}

function buildOfferAttrs(o) {
  const hasPolicies = o.returns_allowed || o.cancel_allowed || o.replace_allowed
  const hasPayment = o.cod_available
  const hasServiceability = o.max_distance

  // Every offer states its payout term (policies.settlement).
  const attrs = {
    '@context': o.offer_context || EMPTY_OFFER().offer_context, '@type': 'ion:IONTradeOffer',
    policies: { settlement: buildSettlementPolicy(o) },
  }

  if (hasPolicies) {
    attrs.policies = {
      ...attrs.policies,
      returns: {
        allowed: !!o.returns_allowed,
        ...(o.returns_allowed ? { window: o.returns_window, method: o.returns_method } : {}),
        // RetailOffer 2.1 policies.returns.restockingFee: { type: PERCENTAGE|FIXED, value }
        ...(o.returns_allowed && o.returns_fee_type && o.returns_fee_value !== '' && o.returns_fee_value != null
          ? { restockingFee: { type: o.returns_fee_type, value: Number(o.returns_fee_value) } } : {}),
      },
      cancellation: { allowed: !!o.cancel_allowed, ...(o.cancel_allowed ? { window: o.cancel_window, cutoffEvent: o.cancel_event } : {}) },
      replacement: { allowed: !!o.replace_allowed, ...(o.replace_allowed ? { window: o.replace_window, method: o.replace_method, subjectToAvailability: !!o.replace_subject_avail } : {}) },
    }
  }
  if (hasPayment) attrs.paymentConstraints = { codAvailable: true }
  Object.assign(attrs, buildPromotion(o))

  if (hasServiceability) {
    attrs.serviceability = {}
    if (o.max_distance) {
      attrs.serviceability.distanceConstraint = { maxDistance: Number(o.max_distance), unit: o.distance_unit || 'KM' }
    }
  }
  return attrs
}

function PublishPage({ onNav }) {
  const { t } = useI18n()
  const [step, setStep] = useState(0) // 0=catalog, 1=resources, 2=offers, 3=review
  const [form, setForm] = useState({
    catalog_id: '', catalog_name: '', provider_id: '', provider_name: '', catalog_type: '',
    validity_start: '', validity_end: '',
    resources: [EMPTY_RESOURCE()], offers: [EMPTY_OFFER()],
  })
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)
  const [autoFillIdx, setAutoFillIdx] = useState(0)
  const ownProvider = useOwnProvider()
  // The provider is the seller's own account, never typed in.
  useEffect(() => {
    if (ownProvider) setForm(f => ({ ...f, provider_id: ownProvider.id, provider_name: ownProvider.name }))
  }, [ownProvider])
  // track which resource/offer "advanced" sections are expanded
  const [resOpen, setResOpen] = useState({})
  const [offOpen, setOffOpen] = useState({})

  // Cycle through AUTO_FILL_POOL on each click so consecutive clicks give different products.
  // A short hex suffix is appended to every ID to guarantee uniqueness across publishes.
  const handleAutoFill = () => {
    const seed = AUTO_FILL_POOL[autoFillIdx % AUTO_FILL_POOL.length]
    const suffix = Date.now().toString(36) // e.g. "lf3k2a"
    const uid = id => `${id}-${suffix}`

    setForm({
      ...seed,
      ...sampleValidity(),
      provider_id: ownProvider?.id || '', provider_name: ownProvider?.name || '',
      catalog_id: uid(seed.catalog_id),
      resources: seed.resources.map(r => ({ ...r, id: uid(r.id) })),
      offers: seed.offers.map(o => ({
        ...o,
        ...sampleValidity(),
        id: uid(o.id),
        resource_ids: o.resource_ids.split(',').map(rid => uid(rid.trim())).join(', '),
      })),
    })
    setAutoFillIdx(i => i + 1)
    setResOpen({})
    setOffOpen({})
    setStep(0)
  }

  const STEPS = ['Catalog Info', 'Resources', 'Offers', 'Review & Publish']

  const setField = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const setResourceField = (i, k, v) => setForm(f => { const r = [...f.resources]; r[i] = { ...r[i], [k]: v }; return { ...f, resources: r } })
  const setOfferField = (i, k, v) => setForm(f => { const o = [...f.offers]; o[i] = { ...o[i], [k]: v }; return { ...f, offers: o } })
  const toISO = dt => dt ? new Date(dt).toISOString() : undefined

  const handleSubmit = async () => {
    setLoading(true); setError(null)
    try {
      const catStart = toISO(form.validity_start), catEnd = toISO(form.validity_end)
      const catalog = {
        id: form.catalog_id,
        descriptor: { name: form.catalog_name },
        provider: { id: form.provider_id, descriptor: { name: form.provider_name } },
        ...(catStart ? { validity: { startDate: catStart, endDate: catEnd } } : {}),
        resources: form.resources.map(r => {
          const media = productMediaFiles(r)
          const mediaFile = media.length ? media : undefined
          const attrs = buildResourceAttrs(r)
          return {
            id: r.id,
            descriptor: {
              name: r.name, shortDesc: r.short_desc, longDesc: r.long_desc,
              ...(mediaFile ? { mediaFile } : {}),
            },
            ...(attrs ? { resourceAttributes: attrs } : {}),
          }
        }),
        offers: form.offers.map(o => {
          const start = toISO(o.validity_start), end = toISO(o.validity_end)
          const offerAttrs = buildOfferAttrs(o)
          return {
            id: o.id,
            descriptor: { name: o.name, shortDesc: o.short_desc },
            resourceIds: o.resource_ids.split(',').map(s => s.trim()).filter(Boolean),
            ...(o.price ? {
              considerations: [{
                id: `${o.id}-price`, status: { code: 'ACTIVE', name: 'ACTIVE' },
                considerationAttributes: {
                  '@context': 'https://schema.ion.id/release2/schema/extension/trade/TradeConsideration/v1/context.jsonld',
                  '@type': 'ion:IONTradeConsideration',
                  currency: o.currency,
                  ...buildPriceBreakup(o),
                  ...(buildBuyerFinderFee(o) ? { buyerFinderFee: buildBuyerFinderFee(o) } : {}),
                  ...(buildDeliveryFee(o) ? { deliveryFee: buildDeliveryFee(o) } : {}),
                  paymentMethods: o.cod_available ? ['PREPAID', 'COD', 'DIGITAL_WALLET'] : ['PREPAID', 'DIGITAL_WALLET'],
                }
              }]
            } : {}),
            ...(start ? { validity: { startDate: start, endDate: end } } : {}),
            ...(offerAttrs ? { offerAttributes: offerAttrs } : {}),
          }
        }),
        ...(form.catalog_type ? { publishDirectives: { catalogType: form.catalog_type } } : {}),
      }
      await apiFetch('/catalog/publish', { method: 'POST', body: JSON.stringify({ catalogs: [catalog] }) })
      onNav('inventory')
    } catch (err) { setError(err.message) }
    finally { setLoading(false) }
  }

  const inputCls = 'w-full bg-slate-900 border border-white/[0.08] rounded-xl px-3.5 py-2.5 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500/40 focus:bg-slate-800 transition-all'
  const labelCls = 'block text-xs font-semibold text-slate-400 mb-1.5'

  return (
    <div className="max-w-3xl">
      <div className="flex items-start justify-between gap-4 mb-6">
        <PageHeader breadcrumb={t('Publish Catalog')} title={t('Publish to Network')}
          subtitle={t('Push your resources and offers to the ION network')} />
        <button onClick={handleAutoFill}
          className="shrink-0 flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-dashed border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/10 hover:border-cyan-500/70 transition-all active:scale-95 mt-1"
          title={t('Auto-fill form with a sample Indonesian product')}>
          <Wand2 size={15} /> {t('Auto-fill Sample')}
        </button>
      </div>

      {/* Stepper */}
      <div className="flex items-center mb-8">
        {STEPS.map((s, i) => (
          <div key={i} className="flex items-center flex-1 last:flex-none">
            <button onClick={() => i < step && setStep(i)}
              className={`flex items-center gap-2 text-xs font-semibold transition-all ${i < step ? 'cursor-pointer' : 'cursor-default'
                }`}>
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold transition-all ${i < step ? 'bg-emerald-500 text-white' :
                i === step ? 'text-white' : 'bg-slate-800 text-slate-500'
                }`}
                style={i === step ? { background: BRAND } : {}}>
                {i < step ? <CheckCircle2 size={14} /> : i + 1}
              </div>
              <span className={i === step ? 'text-white' : i < step ? 'text-emerald-400' : 'text-slate-500'}>{t(s)}</span>
            </button>
            {i < STEPS.length - 1 && (
              <div className="flex-1 mx-3 h-px" style={{ background: i < step ? '#10b981' : 'rgba(255,255,255,0.08)' }} />
            )}
          </div>
        ))}
      </div>

      {error && <div className="mb-4"><ErrorBox message={error} /></div>}

      <AnimatePresence mode="wait">
        <motion.div key={step}
          initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}
          transition={{ duration: 0.18 }}>

          {/* ── Step 0: Catalog Info ── */}
          {step === 0 && (
            <Card className="p-6 space-y-5">
              <p className="text-sm font-bold text-white">{t('Catalog Details')}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div><label className={labelCls}>{t('Catalog ID *')}</label>
                  <input className={inputCls} value={form.catalog_id} onChange={e => setField('catalog_id', e.target.value)} placeholder="cat-venky-bazaar-2026" required />
                </div>
                <div><label className={labelCls}>{t('Catalog Name *')}</label>
                  <input className={inputCls} value={form.catalog_name} onChange={e => setField('catalog_name', e.target.value)} placeholder={t('Venky Bazaar Catalog')} required />
                </div>
                <div><label className={labelCls}>{t('Provider ID *')}</label>
                  <input className={inputCls + ' opacity-60 cursor-not-allowed'} value={form.provider_id} readOnly placeholder={t('Loading…')}
                    title={t('Your provider comes from your account')} />
                </div>
                <div><label className={labelCls}>{t('Provider Name *')}</label>
                  <input className={inputCls + ' opacity-60 cursor-not-allowed'} value={form.provider_name} readOnly placeholder={t('Loading…')}
                    title={t('Your provider comes from your account')} />
                </div>
                <div className="col-span-2">
                  <label className={labelCls}>{t('Catalog Type')} <span className="text-slate-600 font-normal">({t('optional')})</span></label>
                  <select className={inputCls} value={form.catalog_type} onChange={e => setField('catalog_type', e.target.value)}>
                    {CATALOG_TYPES.map(c => <option key={c} value={c}>{c || t('— select type —')}</option>)}
                  </select>
                </div>
              </div>
              {/* Catalog validity */}
              <div className="pt-3 border-t border-white/[0.06]">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3">{t('Catalog Validity')} <span className="text-slate-600 font-normal normal-case">({t('optional')})</span></p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div><label className={labelCls}>{t('Valid From')}</label>
                    <input type="datetime-local" className={inputCls} value={form.validity_start} onChange={e => setField('validity_start', e.target.value)} />
                  </div>
                  <div><label className={labelCls}>{t('Valid Until')}</label>
                    <input type="datetime-local" className={inputCls} value={form.validity_end} onChange={e => setField('validity_end', e.target.value)} />
                  </div>
                </div>
              </div>
            </Card>
          )}

          {/* ── Step 1: Resources ── */}
          {step === 1 && (
            <div className="space-y-3 max-w-2xl">
              {form.resources.map((r, i) => (
                <Card key={i} className="p-5">
                  {/* Card header */}
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded-md flex items-center justify-center text-[11px] font-bold text-white" style={{ background: BRAND }}>{i + 1}</div>
                      <p className="text-sm font-bold text-white">{t('Resource {n}', { n: i + 1 })}</p>
                    </div>
                    {form.resources.length > 1 && (
                      <button onClick={() => setForm(f => ({ ...f, resources: f.resources.filter((_, j) => j !== i) }))}
                        className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1 transition-colors">
                        <Trash2 size={12} /> {t('Remove')}
                      </button>
                    )}
                  </div>

                  {/* Basic info */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div><label className={labelCls}>{t('Resource ID *')}</label>
                      <input className={inputCls} value={r.id} onChange={e => setResourceField(i, 'id', e.target.value)} placeholder="item-flask-mh500-yellow" required />
                    </div>
                    <div><label className={labelCls}>{t('Name *')}</label>
                      <input className={inputCls} value={r.name} onChange={e => setResourceField(i, 'name', e.target.value)} placeholder={t('Stainless Steel Hiking Flask')} required />
                    </div>
                    <div><label className={labelCls}>{t('Short Description')}</label>
                      <input className={inputCls} value={r.short_desc} onChange={e => setResourceField(i, 'short_desc', e.target.value)} placeholder={t('500ml insulated flask')} />
                    </div>
                    <div><label className={labelCls}>{t('Long Description')}</label>
                      <textarea className={inputCls} rows="2" value={r.long_desc} onChange={e => setResourceField(i, 'long_desc', e.target.value)} placeholder={t('Full product description…')} />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                    <div><label className={labelCls}>{t('Product Highlights')}</label>
                      <textarea className={inputCls} rows="3" value={r.product_highlights} onChange={e => setResourceField(i, 'product_highlights', e.target.value)} placeholder={t('List highlights separated by newlines…')} />
                    </div>
                    <div><label className={labelCls}>{t('Specifications')}</label>
                      <textarea className={inputCls} rows="3" value={r.specifications} onChange={e => setResourceField(i, 'specifications', e.target.value)} placeholder={t('List specifications separated by newlines…')} />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                    <div><label className={labelCls}>{t('Availability')}</label>
                      <select className={inputCls} value={r.availability} onChange={e => setResourceField(i, 'availability', e.target.value)}>
                        {AVAILABILITY_STATUSES.map(([v, l]) => <option key={v} value={v} className="bg-slate-900">{t(l)}</option>)}
                      </select>
                    </div>
                    <div><label className={labelCls}>{t('Image URL')} <span className="text-slate-600 font-normal">({t('optional')})</span></label>
                      <input className={inputCls} value={r.media_url} onChange={e => setResourceField(i, 'media_url', e.target.value)} placeholder="https://example.com/product.jpg" />
                    </div>
                  </div>

                  {/* Identity & Physical — collapsible */}
                  <button onClick={() => setResOpen(s => ({ ...s, [`${i}_phys`]: !s[`${i}_phys`] }))}
                    className="mt-4 w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors pt-3 border-t border-white/[0.06]">
                    <span>🏷️ {t('Identity & Physical Attributes')}</span>
                    <ChevronRightIcon size={13} className={resOpen[`${i}_phys`] ? 'transition-transform rotate-90' : 'transition-transform'} />
                  </button>
                  {resOpen[`${i}_phys`] && (
                    <div className="mt-3 space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div><label className={labelCls}>{t('Brand')}</label>
                          <input className={inputCls} value={r.brand} onChange={e => setResourceField(i, 'brand', e.target.value)} placeholder="InstaCuppa" />
                        </div>
                        <div><label className={labelCls}>{t('Origin Country')}</label>
                          <input className={inputCls} value={r.origin_country} onChange={e => setResourceField(i, 'origin_country', e.target.value)} placeholder="IN" />
                        </div>
                      </div>
                      <p className="text-[10px] uppercase tracking-widest text-slate-600 font-bold">{t('Weight & Volume')}</p>
                      <div className="grid grid-cols-4 gap-2">
                        <div className="col-span-2"><label className={labelCls}>{t('Weight')}</label>
                          <input className={inputCls} type="number" value={r.weight_value} onChange={e => setResourceField(i, 'weight_value', e.target.value)} placeholder="350" />
                        </div>
                        <div className="col-span-2"><label className={labelCls}>{t('Unit')}</label>
                          <select className={inputCls} value={r.weight_unit} onChange={e => setResourceField(i, 'weight_unit', e.target.value)}>
                            {['G', 'KG', 'MG', 'OZ', 'LB'].map(u => <option key={u}>{u}</option>)}
                          </select>
                        </div>
                        <div className="col-span-2"><label className={labelCls}>{t('Volume')}</label>
                          <input className={inputCls} type="number" value={r.volume_value} onChange={e => setResourceField(i, 'volume_value', e.target.value)} placeholder="500" />
                        </div>
                        <div className="col-span-2"><label className={labelCls}>{t('Unit')}</label>
                          <select className={inputCls} value={r.volume_unit} onChange={e => setResourceField(i, 'volume_unit', e.target.value)}>
                            {['ML', 'L', 'FL_OZ'].map(u => <option key={u}>{u}</option>)}
                          </select>
                        </div>
                      </div>
                      <p className="text-[10px] uppercase tracking-widest text-slate-600 font-bold">{t('Dimensions')}</p>
                      <div className="grid grid-cols-4 gap-2">
                        <div><label className={labelCls}>{t('L (cm)')}</label>
                          <input className={inputCls} type="number" value={r.dim_length} onChange={e => setResourceField(i, 'dim_length', e.target.value)} placeholder="25" />
                        </div>
                        <div><label className={labelCls}>{t('B (cm)')}</label>
                          <input className={inputCls} type="number" value={r.dim_breadth} onChange={e => setResourceField(i, 'dim_breadth', e.target.value)} placeholder="7" />
                        </div>
                        <div><label className={labelCls}>{t('H (cm)')}</label>
                          <input className={inputCls} type="number" value={r.dim_height} onChange={e => setResourceField(i, 'dim_height', e.target.value)} placeholder="7" />
                        </div>
                        <div><label className={labelCls}>{t('Unit')}</label>
                          <select className={inputCls} value={r.dim_unit} onChange={e => setResourceField(i, 'dim_unit', e.target.value)}>
                            {['CM', 'MM', 'IN'].map(u => <option key={u}>{u}</option>)}
                          </select>
                        </div>
                      </div>
                      <p className="text-[10px] uppercase tracking-widest text-slate-600 font-bold">{t('Appearance')}</p>
                      <div className="grid grid-cols-3 gap-3">
                        <div><label className={labelCls}>{t('Color')}</label>
                          <input className={inputCls} value={r.color} onChange={e => setResourceField(i, 'color', e.target.value)} placeholder={t('Yellow')} />
                        </div>
                        <div><label className={labelCls}>{t('Material')}</label>
                          <input className={inputCls} value={r.material} onChange={e => setResourceField(i, 'material', e.target.value)} placeholder={t('Stainless Steel')} />
                        </div>
                        <div><label className={labelCls}>{t('Surface Finish')}</label>
                          <input className={inputCls} value={r.finish} onChange={e => setResourceField(i, 'finish', e.target.value)} placeholder={t('Matte')} />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Packaged goods — collapsible */}
                  <button onClick={() => setResOpen(s => ({ ...s, [`${i}_pkg`]: !s[`${i}_pkg`] }))}
                    className="mt-4 w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors pt-3 border-t border-white/[0.06]">
                    <span>📦 {t('Packaged Goods Declaration')}</span>
                    <ChevronRightIcon size={13} className={resOpen[`${i}_pkg`] ? 'transition-transform rotate-90' : 'transition-transform'} />
                  </button>
                  {resOpen[`${i}_pkg`] && (
                    <div className="mt-3 space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div><label className={labelCls}>{t('Manufacturer Type')}</label>
                          <select className={inputCls} value={r.mfr_type} onChange={e => setResourceField(i, 'mfr_type', e.target.value)}>
                            {['MANUFACTURER', 'PACKER', 'IMPORTER'].map(m => <option key={m} value={m}>{t(m)}</option>)}
                          </select>
                        </div>
                        <div><label className={labelCls}>{t('Manufacturer Name')}</label>
                          <input className={inputCls} value={r.mfr_name} onChange={e => setResourceField(i, 'mfr_name', e.target.value)} placeholder="InstaCuppa India Pvt Ltd" />
                        </div>
                        <div className="col-span-2"><label className={labelCls}>{t('Manufacturer Address')}</label>
                          <input className={inputCls} value={r.mfr_address} onChange={e => setResourceField(i, 'mfr_address', e.target.value)} placeholder="Bangalore, Karnataka, IN" />
                        </div>
                        <div><label className={labelCls}>{t('Common / Generic Name')}</label>
                          <input className={inputCls} value={r.common_name} onChange={e => setResourceField(i, 'common_name', e.target.value)} placeholder={t('Stainless Steel Vacuum Flask')} />
                        </div>
                        <div><label className={labelCls}>{t('Net Qty')}</label>
                          <div className="flex gap-2">
                            <input className={inputCls} type="number" value={r.net_qty_value} onChange={e => setResourceField(i, 'net_qty_value', e.target.value)} placeholder="500" />
                            <select className={inputCls.replace('w-full', 'w-24') + ' shrink-0'} value={r.net_qty_unit} onChange={e => setResourceField(i, 'net_qty_unit', e.target.value)}>
                              {['ML', 'L', 'G', 'KG', 'PCS'].map(u => <option key={u}>{u}</option>)}
                            </select>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </Card>
              ))}
              <button onClick={() => setForm(f => ({ ...f, resources: [...f.resources, EMPTY_RESOURCE()] }))}
                className="w-full py-3 rounded-xl border border-dashed border-white/[0.12] text-sm text-slate-400 hover:text-slate-200 hover:border-white/20 flex items-center justify-center gap-2 transition-all">
                <Plus size={14} /> {t('Add Another Resource')}
              </button>
            </div>
          )}

          {/* ── Step 2: Offers ── */}
          {step === 2 && (
            <div className="space-y-3 max-w-2xl">
              {form.offers.map((o, i) => (
                <Card key={i} className="p-5">
                  {/* Card header */}
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded-md flex items-center justify-center text-[11px] font-bold text-white" style={{ background: BRAND2 }}>{i + 1}</div>
                      <p className="text-sm font-bold text-white">{t('Offer {n}', { n: i + 1 })}</p>
                    </div>
                    {form.offers.length > 1 && (
                      <button onClick={() => setForm(f => ({ ...f, offers: f.offers.filter((_, j) => j !== i) }))}
                        className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1 transition-colors">
                        <Trash2 size={12} /> {t('Remove')}
                      </button>
                    )}
                  </div>

                  {/* Basic info */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div><label className={labelCls}>{t('Offer ID *')}</label>
                      <input className={inputCls} value={o.id} onChange={e => setOfferField(i, 'id', e.target.value)} placeholder="offer-flask-mh500-yellow" required />
                    </div>
                    <div><label className={labelCls}>{t('Offer Name *')}</label>
                      <input className={inputCls} value={o.name} onChange={e => setOfferField(i, 'name', e.target.value)} placeholder={t('Hiking Flask MH500 Yellow')} required />
                    </div>
                    <div className="col-span-2"><label className={labelCls}>{t('Short Description')}</label>
                      <input className={inputCls} value={o.short_desc} onChange={e => setOfferField(i, 'short_desc', e.target.value)} placeholder={t('Brief offer description')} />
                    </div>
                    <div className="col-span-2"><label className={labelCls}>{t('Resource IDs')} <span className="text-slate-600 font-normal">({t('comma-separated')})</span></label>
                      <input className={inputCls} value={o.resource_ids} onChange={e => setOfferField(i, 'resource_ids', e.target.value)} placeholder="item-flask-mh500-yellow" />
                    </div>
                    <div><label className={labelCls}>{t('Price')}</label>
                      <div className="relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 text-sm">Rp</span>
                        <input className={inputCls + ' pl-9'} value={o.price} onChange={e => setOfferField(i, 'price', e.target.value)} placeholder="799" />
                      </div>
                    </div>
                    <div><label className={labelCls}>{t('Currency')}</label>
                      <input className={inputCls} value={o.currency} onChange={e => setOfferField(i, 'currency', e.target.value)} placeholder="IDR" />
                    </div>
                    <OfferTaxFields offer={o} onChange={(k, v) => setOfferField(i, k, v)} labelCls={labelCls} inputCls={inputCls} />
                    <div><label className={labelCls}>{t('Validity Start')}</label>
                      <input type="datetime-local" className={inputCls} value={o.validity_start} onChange={e => setOfferField(i, 'validity_start', e.target.value)} />
                    </div>
                    <div><label className={labelCls}>{t('Validity End')}</label>
                      <input type="datetime-local" className={inputCls} value={o.validity_end} onChange={e => setOfferField(i, 'validity_end', e.target.value)} />
                    </div>
                  </div>

                  {/* Policies — collapsible */}
                  <button onClick={() => setOffOpen(s => ({ ...s, [`${i}_pol`]: !s[`${i}_pol`] }))}
                    className="mt-4 w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors pt-3 border-t border-white/[0.06]">
                    <span>📋 {t('Policies (Settlement · Returns · Cancellation · Replacement)')}</span>
                    <ChevronRightIcon size={13} className={offOpen[`${i}_pol`] ? 'transition-transform rotate-90' : 'transition-transform'} />
                  </button>
                  {offOpen[`${i}_pol`] && (
                    <div className="mt-3 space-y-4">
                      <SettlementTermsFields offer={o} onChange={(k, v) => setOfferField(i, k, v)} labelCls={labelCls} inputCls={inputCls} />
                      <DeliveryFeeField offer={o} onChange={(k, v) => setOfferField(i, k, v)} labelCls={labelCls} inputCls={inputCls} />
                      <PromotionFields offer={o} onChange={(k, v) => setOfferField(i, k, v)} labelCls={labelCls} inputCls={inputCls} />
                      {/* Returns */}
                      <div className="p-3 rounded-lg border border-white/[0.06]" style={{ background: 'rgba(0,184,230,0.04)' }}>
                        <div className="flex items-center justify-between mb-2">
                          <p className="text-xs font-bold text-cyan-400">{t('Returns')}</p>
                          <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                            <input type="checkbox" className="rounded" checked={o.returns_allowed} onChange={e => setOfferField(i, 'returns_allowed', e.target.checked)} />
                            {t('Allowed')}
                          </label>
                        </div>
                        {o.returns_allowed && (
                          <div className="grid grid-cols-2 gap-2">
                            <div><label className={labelCls}>{t('Window (ISO 8601)')}</label>
                              <input className={inputCls} value={o.returns_window} onChange={e => setOfferField(i, 'returns_window', e.target.value)} placeholder="P7D" />
                            </div>
                            <div><label className={labelCls}>{t('Method')}</label>
                              <select className={inputCls} value={o.returns_method} onChange={e => setOfferField(i, 'returns_method', e.target.value)}>
                                {RETURN_METHODS.map(m => <option key={m} value={m}>{t(m)}</option>)}
                              </select>
                            </div>
                            <div><label className={labelCls}>{t('Restocking Fee')}</label>
                              <select className={inputCls} value={o.returns_fee_type || ''} onChange={e => setOfferField(i, 'returns_fee_type', e.target.value)}>
                                <option value="">{t('None')}</option>
                                {FEE_TYPES.map(f => <option key={f} value={f}>{t(f)}</option>)}
                              </select>
                            </div>
                            <div><label className={labelCls}>{o.returns_fee_type === 'PERCENTAGE' ? t('Fee (%)') : t('Fee Amount')}</label>
                              <input type="number" min="0" step="any" className={inputCls} disabled={!o.returns_fee_type}
                                value={o.returns_fee_value ?? ''} onChange={e => setOfferField(i, 'returns_fee_value', e.target.value)}
                                placeholder={o.returns_fee_type === 'PERCENTAGE' ? '10' : '5000'} />
                            </div>
                          </div>
                        )}
                      </div>
                      {/* Cancellation */}
                      <div className="p-3 rounded-lg border border-white/[0.06]" style={{ background: 'rgba(245,158,11,0.04)' }}>
                        <div className="flex items-center justify-between mb-2">
                          <p className="text-xs font-bold text-amber-400">{t('Cancellation')}</p>
                          <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                            <input type="checkbox" className="rounded" checked={o.cancel_allowed} onChange={e => setOfferField(i, 'cancel_allowed', e.target.checked)} />
                            {t('Allowed')}
                          </label>
                        </div>
                        {o.cancel_allowed && (
                          <div className="grid grid-cols-2 gap-2">
                            <div><label className={labelCls}>{t('Window (ISO 8601)')}</label>
                              <input className={inputCls} value={o.cancel_window} onChange={e => setOfferField(i, 'cancel_window', e.target.value)} placeholder="PT2H" />
                            </div>
                            <div><label className={labelCls}>{t('Cutoff Event')}</label>
                              <select className={inputCls} value={o.cancel_event} onChange={e => setOfferField(i, 'cancel_event', e.target.value)}>
                                {['BEFORE_PACKING', 'BEFORE_DISPATCH', 'BEFORE_DELIVERY'].map(e => <option key={e} value={e}>{t(e)}</option>)}
                              </select>
                            </div>
                          </div>
                        )}
                      </div>
                      {/* Replacement */}
                      <div className="p-3 rounded-lg border border-white/[0.06]" style={{ background: 'rgba(16,185,129,0.04)' }}>
                        <div className="flex items-center justify-between mb-2">
                          <p className="text-xs font-bold text-emerald-400">{t('Replacement')}</p>
                          <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                            <input type="checkbox" className="rounded" checked={o.replace_allowed} onChange={e => setOfferField(i, 'replace_allowed', e.target.checked)} />
                            {t('Allowed')}
                          </label>
                        </div>
                        {o.replace_allowed && (
                          <div className="grid grid-cols-2 gap-2">
                            <div><label className={labelCls}>{t('Window (ISO 8601)')}</label>
                              <input className={inputCls} value={o.replace_window} onChange={e => setOfferField(i, 'replace_window', e.target.value)} placeholder="P7D" />
                            </div>
                            <div><label className={labelCls}>{t('Method')}</label>
                              <select className={inputCls} value={o.replace_method} onChange={e => setOfferField(i, 'replace_method', e.target.value)}>
                                {RETURN_METHODS.map(m => <option key={m} value={m}>{t(m)}</option>)}
                              </select>
                            </div>
                            <div className="col-span-2">
                              <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                                <input type="checkbox" className="rounded" checked={o.replace_subject_avail} onChange={e => setOfferField(i, 'replace_subject_avail', e.target.checked)} />
                                {t('Subject to availability')}
                              </label>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Payment & Serviceability — collapsible */}
                  <button onClick={() => setOffOpen(s => ({ ...s, [`${i}_svc`]: !s[`${i}_svc`] }))}
                    className="mt-4 w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors pt-3 border-t border-white/[0.06]">
                    <span>🚚 {t('Payment & Serviceability')}</span>
                    <ChevronRightIcon size={13} className={offOpen[`${i}_svc`] ? 'transition-transform rotate-90' : 'transition-transform'} />
                  </button>
                  {offOpen[`${i}_svc`] && (
                    <div className="mt-3 space-y-4">
                      <label className="flex items-center gap-3 text-sm text-slate-300 cursor-pointer">
                        <input type="checkbox" className="rounded" checked={o.cod_available} onChange={e => setOfferField(i, 'cod_available', e.target.checked)} />
                        <span>{t('Cash on Delivery (COD) available')}</span>
                      </label>
                      <div className="grid grid-cols-3 gap-3">
                        <div className="col-span-2"><label className={labelCls}>{t('Max Delivery Distance')}</label>
                          <input className={inputCls} type="number" value={o.max_distance} onChange={e => setOfferField(i, 'max_distance', e.target.value)} placeholder="15" />
                        </div>
                        <div><label className={labelCls}>{t('Unit')}</label>
                          <select className={inputCls} value={o.distance_unit} onChange={e => setOfferField(i, 'distance_unit', e.target.value)}>
                            {['KM', 'MI'].map(u => <option key={u}>{u}</option>)}
                          </select>
                        </div>
                      </div>
                    </div>
                  )}
                </Card>
              ))}
              <button onClick={() => setForm(f => ({ ...f, offers: [...f.offers, EMPTY_OFFER()] }))}
                className="w-full py-3 rounded-xl border border-dashed border-white/[0.12] text-sm text-slate-400 hover:text-slate-200 hover:border-white/20 flex items-center justify-center gap-2 transition-all">
                <Plus size={14} /> {t('Add Another Offer')}
              </button>
            </div>
          )}

          {/* ── Step 3: Review ── */}
          {step === 3 && (
            <div className="space-y-4">
              <Card className="p-5">
                <SectionTitle>{t('Catalog')}</SectionTitle>
                <div className="space-y-2 text-sm">
                  {[
                    [t('ID'), form.catalog_id], [t('Name'), form.catalog_name],
                    [t('Provider'), `${form.provider_name} (${form.provider_id})`],
                    [t('Type'), form.catalog_type || t('Not set')],
                    [t('Valid From'), form.validity_start ? fmtDate(new Date(form.validity_start).toISOString()) : '—'],
                    [t('Valid Until'), form.validity_end ? fmtDate(new Date(form.validity_end).toISOString()) : '—'],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between">
                      <span className="text-slate-500">{k}</span>
                      <span className="text-slate-200 font-medium">{v || '—'}</span>
                    </div>
                  ))}
                </div>
              </Card>
              <Card className="p-5">
                <SectionTitle>{t('Resources ({count})', { count: form.resources.length })}</SectionTitle>
                <div className="space-y-3">
                  {form.resources.map((r, i) => (
                    <div key={i} className="flex items-start gap-3 text-sm">
                      {r.media_url
                        ? <img src={r.media_url} alt={r.name} className="w-10 h-10 rounded-lg object-cover shrink-0 border border-white/[0.08]" onError={e => { e.target.style.display = 'none' }} />
                        : <div className="w-10 h-10 rounded-lg shrink-0 flex items-center justify-center" style={{ background: 'rgba(0,184,230,0.08)', border: '1px solid rgba(0,184,230,0.15)' }}><Package size={16} style={{ color: '#00b8e6' }} /></div>
                      }
                      <div className="flex-1 min-w-0">
                        <p className="text-slate-200 font-semibold truncate">{r.name || '—'}</p>
                        <p className="text-[11px] font-mono text-slate-600">{r.id}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {r.brand && <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-400">{r.brand}</span>}
                          {r.color && <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-400">{r.color}</span>}
                          {r.material && <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-400">{r.material}</span>}
                        </div>
                      </div>
                      <span className="shrink-0"><AvailabilityBadge status={r.availability} /></span>
                    </div>
                  ))}
                </div>
              </Card>
              <Card className="p-5">
                <SectionTitle>{t('Offers ({count})', { count: form.offers.length })}</SectionTitle>
                <div className="space-y-3">
                  {form.offers.map((o, i) => (
                    <div key={i} className="flex items-start justify-between gap-3 text-sm">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <Tag size={13} className="text-slate-500 shrink-0" />
                          <span className="text-slate-200 font-semibold truncate">{o.name || '—'}</span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-600 mt-0.5 ml-5">{o.id}</p>
                        <div className="flex flex-wrap gap-1 mt-1 ml-5">
                          {o.cod_available && <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-400">COD ✓</span>}
                          {o.returns_allowed && <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-400">{t('Returns {window}', { window: o.returns_window })}</span>}
                          {o.max_distance && <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-400">📍 {o.max_distance} {o.distance_unit}</span>}
                        </div>
                      </div>
                      {o.price && <span className="shrink-0 text-xs font-bold" style={{ color: '#00b8e6' }}>{o.price} {o.currency}</span>}
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      {/* Navigation buttons */}
      <div className="flex items-center justify-between mt-6 pt-5 border-t border-white/[0.06]">
        <button onClick={() => step > 0 && setStep(s => s - 1)}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all
            ${step === 0 ? 'opacity-0 pointer-events-none' : 'text-slate-400 hover:text-white border border-white/[0.08] hover:border-white/20'}`}>
          <ChevronLeft size={15} /> {t('Back')}
        </button>
        {step < 3 ? (
          <button onClick={() => setStep(s => s + 1)}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold text-white transition-all active:scale-95 shadow-lg"
            style={{ background: BRAND }}>
            {t('Continue')} <ArrowRight size={15} />
          </button>
        ) : (
          <button onClick={handleSubmit} disabled={loading}
            className="flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-bold text-white disabled:opacity-60 transition-all active:scale-95 shadow-lg"
            style={{ background: BRAND }}>
            {loading ? <><RefreshCw size={14} className="animate-spin" /> {t('Publishing…')}</> : <><Upload size={14} /> {t('Publish Catalog')}</>}
          </button>
        )}
      </div>
    </div>
  )
}

// ─── Messages ─────────────────────────────────────────────────────────────────

const ACTION_META = {
  select: { color: '#00b8e6', bg: 'rgba(0,184,230,0.12)', label: 'SELECT' },
  on_select: { color: '#67e8f9', bg: 'rgba(103,232,249,0.1)', label: 'ON_SELECT' },
  init: { color: '#a78bfa', bg: 'rgba(167,139,250,0.12)', label: 'INIT' },
  on_init: { color: '#c4b5fd', bg: 'rgba(196,181,253,0.1)', label: 'ON_INIT' },
  confirm: { color: '#34d399', bg: 'rgba(52,211,153,0.12)', label: 'CONFIRM' },
  on_confirm: { color: '#6ee7b7', bg: 'rgba(110,231,183,0.1)', label: 'ON_CONFIRM' },
  cancel: { color: '#f87171', bg: 'rgba(248,113,113,0.12)', label: 'CANCEL' },
  on_cancel: { color: '#fca5a5', bg: 'rgba(252,165,165,0.1)', label: 'ON_CANCEL' },
  // ION QR packets (QR Packets tab), sent to ION's QR service
  ...Object.fromEntries(['create', 'update', 'publish', 'pause', 'retire', 'delete'].map(a =>
    [`qr/${a}_packet`, { color: '#fbbf24', bg: 'rgba(251,191,36,0.12)', label: `QR ${a.toUpperCase()}_PACKET` }])),
}

function MessagesPage() {
  const { t } = useI18n()
  const [limit, setLimit] = useState(50)
  const [filter, setFilter] = useState('')
  const [dirFilter, setDirFilter] = useState('ALL')
  const { data, loading, error, reload } = useApi(`/messages?limit=${limit}`, [limit], { live: true })
  const [expanded, setExpanded] = useState(() => new Set())
  const toggle = key => setExpanded(prev => {
    const next = new Set(prev)
    next.has(key) ? next.delete(key) : next.add(key)
    return next
  })

  const items = (data?.items ?? []).filter(m => {
    const matchText = !filter || String(m.action).includes(filter.toLowerCase()) || String(m.transaction_id).includes(filter)
    const matchDir = dirFilter === 'ALL' || m.direction === dirFilter
    return matchText && matchDir
  })

  const ackCount = items.filter(m => m.ack_status?.ack_status === 'ACK' || m.ack_status === 'ACK').length
  const nackCount = items.filter(m => m.ack_status?.ack_status === 'NACK' || m.ack_status === 'NACK').length

  return (
    <div>
      <PageHeader breadcrumb={t('Protocol Audit')} title={t('Message Log')}
        subtitle={t('{count} recent protocol messages', { count: items.length })}
        action={
          <button onClick={reload}
            className="shrink-0 whitespace-nowrap flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition-colors px-3 py-1.5 rounded-lg border border-white/[0.07]">
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {t('Refresh')}
          </button>
        }
      />

      {/* Quick stats */}
      {!loading && items.length > 0 && (
        <div className="grid grid-cols-3 gap-2 sm:gap-3 mb-5">
          <Card className="p-3 sm:p-4 flex items-center gap-3">
            <div className="hidden sm:flex w-8 h-8 rounded-lg items-center justify-center text-sm" style={{ background: 'rgba(0,184,230,0.15)' }}>📨</div>
            <div><p className="text-[11px] text-slate-500">{t('Total')}</p><p className="text-lg font-bold text-white">{items.length}</p></div>
          </Card>
          <Card className="p-3 sm:p-4 flex items-center gap-3">
            <div className="hidden sm:flex w-8 h-8 rounded-lg items-center justify-center text-sm" style={{ background: 'rgba(16,185,129,0.15)' }}>✅</div>
            <div><p className="text-[11px] text-slate-500">ACK</p><p className="text-lg font-bold text-emerald-400">{ackCount}</p></div>
          </Card>
          <Card className="p-3 sm:p-4 flex items-center gap-3">
            <div className="hidden sm:flex w-8 h-8 rounded-lg items-center justify-center text-sm" style={{ background: 'rgba(239,68,68,0.15)' }}>❌</div>
            <div><p className="text-[11px] text-slate-500">NACK</p><p className="text-lg font-bold text-red-400">{nackCount}</p></div>
          </Card>
        </div>
      )}

      {error && <div className="mb-4"><ErrorBox message={error} onRetry={reload} /></div>}

      {/* Filters */}
      <div className="flex gap-3 mb-4 flex-wrap">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input value={filter} onChange={e => setFilter(e.target.value)}
            placeholder={t('Filter by action or txn ID…')}
            className="w-full bg-slate-900 border border-white/[0.08] rounded-xl pl-9 pr-3 py-2 text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500/40 transition-colors" />
        </div>
        <div className="flex gap-1 p-0.5 rounded-xl" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}>
          {['ALL', 'INBOUND', 'OUTBOUND'].map(d => (
            <button key={d} onClick={() => setDirFilter(d)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${dirFilter === d ? 'text-white' : 'text-slate-400 hover:text-slate-200'}`}
              style={dirFilter === d ? { background: BRAND } : {}}>
              {t(d)}
            </button>
          ))}
        </div>
        <select value={limit} onChange={e => setLimit(Number(e.target.value))}
          className="bg-slate-900 border border-white/[0.08] rounded-xl px-3 py-2 text-sm text-slate-300 focus:outline-none focus:border-cyan-500/40 cursor-pointer">
          {[25, 50, 100, 200].map(n => <option key={n} value={n}>{t('{count} rows', { count: n })}</option>)}
        </select>
        {items.length > 0 && (
          <button onClick={() => setExpanded(expanded.size ? new Set() : new Set(items.map((m, i) => m.id || i)))}
            className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white border border-white/[0.08] transition-colors">
            {expanded.size ? t('Collapse all') : t('Expand all')}
          </button>
        )}
      </div>

      <Card>
        {loading ? <LoadingSpinner label={t('Loading messages…')} /> : !items.length ? (
          <div className="px-5 py-12 text-center text-sm text-slate-500">{t('No messages found')}</div>
        ) : (
          <>
            {/* Desktop / tablet: table with expandable payload rows */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] font-bold text-slate-500 uppercase tracking-widest border-b border-white/[0.06]">
                    <th className="w-10 px-3 py-3" />
                    <th className="text-left px-4 py-3">{t('Action')}</th>
                    <th className="text-left px-4 py-3">{t('Direction')}</th>
                    <th className="text-left px-4 py-3">{t('Status')}</th>
                    <th className="text-left px-4 py-3">{t('Txn ID')}</th>
                    <th className="text-left px-4 py-3 hidden lg:table-cell">URL</th>
                    <th className="text-left px-4 py-3">{t('Time')}</th>
                    <th className="text-left px-4 py-3">{t('Payload')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((m, idx) => {
                    const key = m.id || idx
                    const open = expanded.has(key)
                    return (
                      <Fragment key={key}>
                        <tr onClick={() => toggle(key)}
                          className={`cursor-pointer border-t border-white/[0.04] transition-colors ${open ? 'bg-white/[0.035]' : 'hover:bg-white/[0.025]'}`}>
                          <td className="px-3 py-2.5 text-slate-500">
                            <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180 text-cyan-400' : ''}`} />
                          </td>
                          <td className="px-4 py-2.5"><ActionBadge action={m.action} /></td>
                          <td className="px-4 py-2.5"><DirectionLabel direction={m.direction} /></td>
                          <td className="px-4 py-2.5"><StatusBadge status={ackOf(m)} /></td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">{shortTxn(m.transaction_id)}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-500 max-w-[180px] truncate hidden lg:table-cell" title={m.url}>{m.url || '—'}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">{fmtDate(m.created_at?.Time || m.created_at)}</td>
                          <td className="px-4 py-2.5 max-w-[260px]">
                            <span className="block truncate font-mono text-[11px] text-slate-500" title={t('Click to expand')}>
                              {payloadPreview(m.request_payload)}
                            </span>
                          </td>
                        </tr>
                        {open && (
                          <tr className="bg-white/[0.035]">
                            <td colSpan={8} className="px-4 pb-4 pt-1"><PayloadPanel message={m} /></td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile: stacked cards */}
            <div className="md:hidden divide-y divide-white/[0.05]">
              {items.map((m, idx) => {
                const key = m.id || idx
                const open = expanded.has(key)
                return (
                  <div key={key} className={open ? 'bg-white/[0.035]' : ''}>
                    <button onClick={() => toggle(key)} className="w-full text-left px-4 py-3 flex items-start gap-3">
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <ActionBadge action={m.action} />
                          <DirectionLabel direction={m.direction} />
                          <StatusBadge status={ackOf(m)} />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="font-mono">{shortTxn(m.transaction_id)}</span>
                          <span className="whitespace-nowrap">{fmtDate(m.created_at?.Time || m.created_at)}</span>
                        </div>
                      </div>
                      <ChevronDown size={16} className={`mt-1 shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180 text-cyan-400' : ''}`} />
                    </button>
                    {open && <div className="px-4 pb-4"><PayloadPanel message={m} /></div>}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </Card>
    </div>
  )
}

const ackOf = m => m.ack_status?.ack_status || m.ack_status
const shortTxn = id => (id ? String(id).slice(0, 8) + '…' : '—')

// One-line preview of a payload for the collapsed row.
const payloadPreview = p => {
  if (p == null) return '—'
  const s = typeof p === 'string' ? p : JSON.stringify(p)
  return s.length > 120 ? s.slice(0, 120) + '…' : s
}

function ActionBadge({ action }) {
  const meta = ACTION_META[action] || { color: '#94a3b8', bg: 'rgba(148,163,184,0.08)', label: action?.toUpperCase() }
  return (
    <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-[11px] font-bold font-mono"
      style={{ background: meta.bg, color: meta.color }}>
      {meta.label}
    </span>
  )
}

function DirectionLabel({ direction }) {
  const { t } = useI18n()
  return (
    <span className={`text-xs font-medium whitespace-nowrap ${direction === 'INBOUND' ? 'text-cyan-400' : 'text-violet-400'}`}>
      {direction === 'INBOUND' ? `↓ ${t('IN')}` : `↑ ${t('OUT')}`}
    </span>
  )
}

// Collapsible JSON tree: click the ▸/▾ toggle (or the collapsed summary) on
// any object or array to fold it. Everything starts expanded, unless
// `collapsed` is set: then only the root is open.
function JsonNode({ name, value, depth, last, collapsed }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(!(collapsed && depth > 0))
  const isArr = Array.isArray(value)
  const isObj = value !== null && typeof value === 'object'
  const comma = last ? '' : ','
  const label = name !== undefined && (
    <><span className="text-sky-300">"{name}"</span><span className="text-slate-500">: </span></>
  )
  const indent = { paddingLeft: depth ? 14 : 0 }

  if (!isObj) {
    const color = typeof value === 'string' ? 'text-emerald-300'
      : typeof value === 'number' ? 'text-amber-300'
        : typeof value === 'boolean' ? 'text-violet-300' : 'text-slate-500'
    return <div style={indent}>{label}<span className={color}>{JSON.stringify(value)}</span><span className="text-slate-500">{comma}</span></div>
  }

  const entries = isArr ? value.map((v, i) => [i, v]) : Object.entries(value)
  const [openCh, closeCh] = isArr ? ['[', ']'] : ['{', '}']
  const toggle = e => { e.stopPropagation(); setOpen(o => !o) }
  const toggler = entries.length > 0 && (
    <button onClick={toggle} className="inline-block w-3 -ml-3 text-slate-500 hover:text-cyan-400" aria-label={open ? t('Collapse') : t('Expand')}>
      {open ? '▾' : '▸'}
    </button>
  )

  if (!entries.length) {
    return <div style={indent}>{label}<span className="text-slate-400">{openCh}{closeCh}</span><span className="text-slate-500">{comma}</span></div>
  }

  if (!open) {
    return (
      <div style={indent}>
        {toggler}{label}
        <button onClick={toggle} className="text-slate-400 hover:text-cyan-400">
          {openCh}<span className="px-1 text-slate-500 italic">{t(isArr ? '{count} items' : '{count} keys', { count: entries.length })}</span>{closeCh}
        </button>
        <span className="text-slate-500">{comma}</span>
      </div>
    )
  }

  return (
    <div style={indent}>
      <div>{toggler}{label}<span className="text-slate-400">{openCh}</span></div>
      {entries.map(([k, v], i) => (
        <JsonNode key={k} name={isArr ? undefined : k} value={v} depth={depth + 1} last={i === entries.length - 1} collapsed={collapsed} />
      ))}
      <div><span className="text-slate-400">{closeCh}</span><span className="text-slate-500">{comma}</span></div>
    </div>
  )
}

// Expanded view of a message: request / response payload tabs, error details,
// pretty-printed JSON with copy-to-clipboard.
function PayloadPanel({ message: m }) {
  const { t } = useI18n()
  const tabs = [
    { id: 'request', label: t('Request'), data: m.request_payload },
    ...(m.response_payload != null ? [{ id: 'response', label: t('Response'), data: m.response_payload }] : []),
  ]
  const [tab, setTab] = useState('request')
  const [copied, setCopied] = useState(false)
  const current = tabs.find(x => x.id === tab) || tabs[0]
  const text = current.data == null ? '' : JSON.stringify(current.data, null, 2)

  const copy = async e => {
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { }
  }

  return (
    <div className="rounded-xl border border-white/[0.07] bg-slate-950/60 overflow-hidden" role="presentation" onClick={e => e.stopPropagation()}>
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-white/[0.06] flex-wrap">
        <div className="flex gap-1">
          {tabs.map(x => (
            <button key={x.id} onClick={() => setTab(x.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${current.id === x.id ? 'text-white bg-white/[0.08]' : 'text-slate-400 hover:text-slate-200'}`}>
              {x.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-500 min-w-0">
          {m.message_id && <span className="font-mono truncate hidden sm:inline" title={t('Message ID')}>msg {String(m.message_id).slice(0, 8)}…</span>}
          {text && (
            <button onClick={copy} className="flex items-center gap-1 text-slate-400 hover:text-white transition-colors">
              {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />} {copied ? t('Copied') : t('Copy')}
            </button>
          )}
        </div>
      </div>
      {m.error_message && (
        <div className="px-3 py-2 text-xs text-red-300 bg-red-500/10 border-b border-red-500/20 break-words">{m.error_message}</div>
      )}
      {text ? (
        <div className="max-h-[28rem] overflow-auto p-3 text-[11px] leading-relaxed font-mono text-slate-300 whitespace-pre">
          <JsonNode value={current.data} depth={0} last />
        </div>
      ) : (
        <div className="p-3 text-xs text-slate-500">{t('No payload recorded')}</div>
      )}
    </div>
  )
}

// ─── Reconciliation ───────────────────────────────────────────────────────────
// Settlement reconciliation with buyer apps (ION Release 1
// core/api/v2.0.0/ion-additional.yaml in ion-specs), agreed per settlement.
// The buyer's payment is held at the PJP. Per BAP:
// contracts due now (payout basis event + settlementWindow has passed) with
// the summary /reconcile would carry, and a manual send; contracts still to
// fall due; and past batches, sent or received from the buyer app.

const rupiah = n => n == null ? '—' : `Rp ${Number(n).toLocaleString('id-ID')}`

function untilText(dueAt, now) {
  if (!dueAt) return null
  const ms = new Date(dueAt).getTime() - now
  if (ms <= 0) return tNow('due now')
  const s = Math.round(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60)
  return tNow('due in {time}', { time: d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s` })
}

// How many contracts the next /reconcile to a BAP carries: a disputed batch
// again in full, or what is due now (in_next_batch, decided by the server).
// The batch summary for just the ticked contracts.
function tickedSummary(rows) {
  const sum = k => Math.round(rows.reduce((t, r) => t + (r[k] || 0), 0) * 100) / 100
  return { contractCount: rows.length, totalOrderAmount: sum('order_amount'), totalRefund: sum('refund'), totalCommission: sum('commission'), totalNetPayable: sum('net_payable') }
}

// Agreement is per settlement. A disputed contract (accord false with a
// mismatch) is sent again once corrected; a pending one (accord false,
// SETTLEMENT_WINDOW_NOT_REACHED or AWAITING_INFORMATION) keeps no status and
// is sent again later. last_result says which, why, and the figures that
// differ.
const isDisputed = r => r.reconciliation_status === 'DISPUTED'
const isPending = r => !r.reconciliation_status && r.last_result?.pending
const diffOf = (r, field) => r.reconciliation_status === 'DISPUTED' && r.last_result?.diffs?.find(d => d.field === field)

function DiffNote({ d }) {
  const { t } = useI18n()
  if (!d) return null
  return (
    <div className="text-[10px] font-semibold text-rose-300" title={t('Your figure: {ours}', { ours: rupiah(d.ours) })}>
      {t('Buyer app: {amount}', { amount: rupiah(d.theirs) })} ({d.diff > 0 ? '+' : '−'}{rupiah(Math.abs(d.diff))})
    </div>
  )
}

// select (optional, from useReconSelection) adds a checkbox column for
// choosing the contracts the next /reconcile carries.
function ReconContractsTable({ rows, now, select }) {
  const { t } = useI18n()
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-[10px] font-bold text-slate-500 uppercase tracking-widest border-b border-white/[0.06]">
            {select && (
              <th className="pl-4 pr-1 py-2 w-6">
                <input type="checkbox" className="accent-cyan-500 cursor-pointer disabled:cursor-not-allowed" disabled={select.header.disabled}
                  checked={select.header.checked} ref={el => { if (el) el.indeterminate = select.header.indeterminate }}
                  onChange={select.toggleAll} title={t('Select all due and disputed contracts')} />
              </th>
            )}
            <th className="text-left px-4 py-2">{t('Contract')}</th>
            <th className="text-left px-4 py-2">{t('Created')}</th>
            <th className="text-left px-4 py-2">{t('Order date')}</th>
            <th className="text-left px-4 py-2">{t('Status')}</th>
            <th className="text-left px-4 py-2">{t('Payout clock')}</th>
            <th className="text-right px-4 py-2">{t('Paid')}</th>
            <th className="text-right px-4 py-2">{t('Refund')}</th>
            <th className="text-right px-4 py-2">{t('Finder fee')}</th>
            <th className="text-right px-4 py-2">{t('Net payable')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.04]">
          {rows.map(r => (
            <tr key={r.contract_id}>
              {select && (
                <td className="pl-4 pr-1 py-2">
                  {r.selectable && (
                    <input type="checkbox" className="accent-cyan-500 cursor-pointer"
                      checked={select.isTicked(r)} onChange={() => select.toggle(r)}
                      title={t('Include in the next proposal')} />
                  )}
                </td>
              )}
              <td className="px-4 py-2 font-mono text-slate-400 whitespace-nowrap" title={r.contract_id}>{String(r.contract_id).slice(0, 8)}…</td>
              <td className="px-4 py-2 text-slate-400 whitespace-nowrap">{r.created_at ? fmtDate(r.created_at) : '—'}</td>
              <td className="px-4 py-2 text-slate-400 whitespace-nowrap" title={t('Creation date in Asia/Jakarta time (orderDate)')}>{r.order_date || '—'}</td>
              <td className="px-4 py-2 whitespace-nowrap">
                <StatusBadge status={r.status} />
                {isDisputed(r) && <span className="ml-1.5 text-[11px] font-semibold text-rose-300" title={r.last_result?.code}>{t('Disputed')}{r.last_result?.field ? ` · ${r.last_result.field}` : ''}</span>}
                {isPending(r) && <span className="ml-1.5 text-[11px] font-semibold text-amber-300" title={r.last_result.code}>{t('Pending')} · {r.last_result.code === 'AWAITING_INFORMATION' ? t('awaiting information') : t('sent before settlement window')}</span>}
                {isPending(r) && r.last_result.reason && <div className="mt-0.5 text-[10px] text-amber-300/80 whitespace-normal max-w-[18rem]">{r.last_result.reason}</div>}
                {isDisputed(r) && !r.last_result?.diffs?.length && r.last_result?.reason && <div className="mt-0.5 text-[10px] text-rose-300/80 whitespace-normal max-w-[18rem]">{r.last_result.reason}</div>}
                {r.refunded_after_payout > 0 && <span className="ml-1.5 text-[11px] text-slate-500" title={t('Refunded by you after payout — outside reconciliation')}>{t('+{amount} refunded after payout', { amount: rupiah(r.refunded_after_payout) })}</span>}
              </td>
              <td className="px-4 py-2 text-slate-400 min-w-[12rem]">
                <span className="text-slate-300">{t(r.basis_event)}</span>
                {r.basis_at && <> {fmtDate(r.basis_at)}</>}
                <span className="text-slate-600"> + {r.settlement_window}</span>
                {r.due_at && <span className={`ml-2 font-semibold ${r.due ? 'text-emerald-400' : 'text-amber-400'}`}>{untilText(r.due_at, now)}</span>}
                {r.due_date && <div className="text-[10px] text-slate-500">{t('dueDate {date}', { date: r.due_date })}</div>}
              </td>
              <td className="px-4 py-2 text-right tabular-nums text-slate-300 whitespace-nowrap">{rupiah(r.order_amount)}<DiffNote d={diffOf(r, 'orderAmount')} /><div><CollectionChip collections={r.collections} /></div></td>
              <td className="px-4 py-2 text-right tabular-nums text-rose-300 whitespace-nowrap">{r.refund ? `− ${rupiah(r.refund)}` : '—'}<DiffNote d={diffOf(r, 'refundAmount')} /></td>
              <td className="px-4 py-2 text-right tabular-nums text-amber-300 whitespace-nowrap">{r.commission ? `− ${rupiah(r.commission)}` : '—'}<DiffNote d={diffOf(r, 'commission')} /></td>
              <td className="px-4 py-2 text-right tabular-nums font-semibold text-white whitespace-nowrap">{rupiah(r.net_payable)}<DiffNote d={diffOf(r, 'netPayable')} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// One buyer app's contracts to reconcile, and its Send. The ticked contracts
// (see useReconSelection) are what the /reconcile carries.
function BapReconCard({ g, now, visible, sending, onSend }) {
  const { t } = useI18n()
  const sel = useReconSelection(g.due, visible)
  const count = sel.ticked.length
  const due = g.due.filter(visible), upcoming = g.upcoming.filter(visible)
  return (
    <Card className="mb-5 overflow-hidden">
      <div className="px-5 py-3 border-b border-white/[0.06] flex flex-wrap items-center gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">{t('Buyer app')}</p>
          <p className="text-sm font-mono text-white truncate">{g.bap_id}</p>
        </div>
        <button disabled={!count || sending} onClick={() => onSend(g.bap_id, sel.ticked)}
          className="ml-auto flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white disabled:opacity-40 transition-opacity"
          style={{ background: BRAND }}>
          <Send size={13} /> {sending ? t('Sending…')
            : count && count < sel.total ? t('Send proposal ({count} of {total})', { count, total: sel.total })
            : count ? t('Send proposal ({count})', { count })
            : g.due.some(r => r.selectable) ? t('No contract selected') : t('Nothing due yet')}
        </button>
      </div>

      {count > 0 && (() => {
        const sm = tickedSummary(sel.ticked)
        return (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px bg-white/[0.04]">
          {[
            [t('Contracts'), sm.contractCount, 'text-white'],
            [t('Paid (held at PJP)'), rupiah(sm.totalOrderAmount), 'text-slate-200'],
            [t('Refunds'), sm.totalRefund ? `− ${rupiah(sm.totalRefund)}` : '—', 'text-rose-300'],
            [t('Finder fee to buyer app'), sm.totalCommission ? `− ${rupiah(sm.totalCommission)}` : '—', 'text-amber-300'],
            [t('Net payable'), rupiah(sm.totalNetPayable), 'text-emerald-300'],
          ].map(([label, value, cls]) => (
            <div key={label} className="bg-slate-950/40 px-4 py-3">
              <p className="text-[10px] text-slate-500">{label}</p>
              <p className={`text-sm font-bold tabular-nums ${cls}`}>{value}</p>
            </div>
          ))}
        </div>
        )
      })()}

      {due.length > 0 && (
        <div className="pt-2">
          <p className="px-5 pt-2 text-[11px] font-bold uppercase tracking-widest text-emerald-400">{t('Due now')}</p>
          <ReconContractsTable rows={due} now={now} select={sel} />
        </div>
      )}
      {upcoming.length > 0 && (
        <div className="pt-2 pb-1">
          <p className="px-5 pt-2 text-[11px] font-bold uppercase tracking-widest text-amber-400">{t('Upcoming')}</p>
          <ReconContractsTable rows={upcoming} now={now} />
        </div>
      )}
    </Card>
  )
}

// reconMessageTitle names a stored reconciliation message by its action and
// phase, and whether this app sent it.
function reconMessageTitle(t, payload, mine) {
  let m = payload
  try { if (typeof m === 'string') m = JSON.parse(m) } catch { }
  const what = m?.context?.action ? `/${m.context.action} ${m.message?.phase || (m.error ? 'error' : '')}`.trim() : (mine ? t('Proposal') : t('Answer'))
  return `${what} · ${mine ? t('sent') : t('received')}`
}

function ReconciliationPage() {
  const { t } = useI18n()
  const { data, loading, error, reload } = useApi('/reconciliation', [], { live: true })
  const [now, setNow] = useState(Date.now())
  const [sending, setSending] = useState(null)
  const [notice, setNotice] = useState(null)
  const [openBatch, setOpenBatch] = useState(null)
  // Filters: one buyer app (each gets its own /reconcile) and the
  // contracts' creation date.
  const [np, setNp] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const visible = useCallback(r => inDateRange(r, from, to), [from, to])

  // Tick every second for the countdowns; the data itself is live (useApi),
  // so contracts move from upcoming to due and batch outcomes arrive.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])

  const send = async (bapId, rows) => {
    const ids = rows.map(r => r.contract_id)
    const question = t('Send a reconciliation proposal (/on_reconcile) to {bap} for the {count} selected contracts?', { bap: bapId, count: ids.length })
    if (!window.confirm(question)) return
    setSending(bapId); setNotice(null)
    try {
      const r = await apiFetch('/reconciliation/send', { method: 'POST', body: JSON.stringify({ bap_id: bapId, contract_ids: ids }) })
      const sentBatches = r.batches?.length ? r.batches : [r.batch]
      setNotice({ ok: true, text: sentBatches.map(b => t('Sent {id} — net payable {amount}', { id: b.order_date ? `${b.id} (${b.order_date})` : b.id, amount: rupiah(b.summary?.totalNetPayable) })).join(' · ') })
    } catch (e) {
      let msg = e.message
      try { msg = JSON.parse(e.message).error || msg } catch { }
      setNotice({ ok: false, text: msg })
    } finally {
      setSending(null); reload().catch(err => console.error(err))
    }
  }

  const allBaps = data?.baps || []
  const baps = np ? allBaps.filter(g => g.bap_id === np) : allBaps
  const batches = data?.batches || []
  const terms = data?.terms

  return (
    <div>
      <PageHeader breadcrumb={t('Settlement')} title={t('Reconciliation')}
        subtitle={terms ? t('Default payout terms: {basis} + {window} (each offer can set its own)', { basis: terms.settlement_basis, window: terms.settlement_window }) : t('Settle with buyer apps')}
        action={
          <button onClick={reload}
            className="shrink-0 whitespace-nowrap flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition-colors px-3 py-1.5 rounded-lg border border-white/[0.07]">
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {t('Refresh')}
          </button>
        }
      />

      {allBaps.length > 0 && (
        <Card className="mb-4 px-4 py-3 flex flex-wrap items-end gap-3">
          <label className="text-[11px] text-slate-400 flex flex-col gap-1">
            {t('Buyer app')}
            <select value={np} onChange={e => setNp(e.target.value)} className="bg-slate-900 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white">
              <option value="">{t('All buyer apps ({count})', { count: allBaps.length })}</option>
              {allBaps.map(g => <option key={g.bap_id} value={g.bap_id}>{g.bap_id}</option>)}
            </select>
          </label>
          <label className="text-[11px] text-slate-400 flex flex-col gap-1">
            {t('Created from')}
            <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} className="bg-slate-900 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white [color-scheme:dark]" />
          </label>
          <label className="text-[11px] text-slate-400 flex flex-col gap-1">
            {t('Created to')}
            <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} className="bg-slate-900 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white [color-scheme:dark]" />
          </label>
          {(np || from || to) && (
            <button onClick={() => { setNp(''); setFrom(''); setTo('') }} className="text-xs text-slate-400 hover:text-white px-3 py-1.5 rounded-lg border border-white/10">{t('Clear filters')}</button>
          )}
          <p className="text-[11px] text-slate-500 basis-full">{t('Each buyer app gets its own proposal, one per order date. Tick any due or disputed contracts that match the filters; they go out together.')}</p>
        </Card>
      )}

      {error && <div className="mb-4"><ErrorBox message={error} onRetry={reload} /></div>}
      {notice && (
        <div className={`mb-4 px-4 py-3 rounded-xl text-sm border ${notice.ok ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300' : 'bg-red-500/10 border-red-500/20 text-red-300'}`}>
          {notice.text}
        </div>
      )}

      {loading && !data ? <LoadingSpinner label={t('Loading settlements…')} /> : baps.length === 0 ? (
        <Card className="p-8 text-center text-sm text-slate-500">{t('Nothing to reconcile — every settlement is in a batch.')}</Card>
      ) : baps.map(g => (
        <BapReconCard key={g.bap_id} g={g} now={now} visible={visible} sending={sending === g.bap_id} onSend={send} />
      ))}

      <SectionTitleBar>{t('Batches')}</SectionTitleBar>
      <Card>
        {!batches.length ? <p className="px-5 py-8 text-center text-sm text-slate-500">{t('No reconciliation exchanged yet.')}</p> : (
          <div className="divide-y divide-white/[0.05]">
            {batches.map(b => {
              let sum = b.summary
              try { if (typeof sum === 'string') sum = JSON.parse(sum) } catch { }
              const open = openBatch === b.id
              const sent = b.direction !== 'INBOUND'
              return (
                <div key={b.id}>
                  <button onClick={() => setOpenBatch(open ? null : b.id)}
                    className="w-full text-left px-5 py-3 flex flex-wrap items-center gap-3 hover:bg-white/[0.025]">
                    <ChevronDown size={14} className={`text-slate-500 transition-transform ${open ? 'rotate-180 text-cyan-400' : ''}`} />
                    <span className={`text-[10px] font-bold uppercase tracking-widest ${sent ? 'text-cyan-300' : 'text-slate-400'}`}>{sent ? t('Sent') : t('Received')}</span>
                    <span className="font-mono text-xs text-slate-300 truncate max-w-[22rem]" title={t('Exchange (transactionId); this app calls it {id}', { id: b.id })}>{b.transaction_id || b.id}</span>
                    <StatusBadge status={b.status} />
                    {b.order_date && <span className="text-xs text-slate-400">{t('orders of {date}', { date: b.order_date })}</span>}
                    {b.step && <span className={`text-xs ${b.undelivered ? 'text-red-300' : 'text-slate-400'}`}>{t(b.step)}</span>}
                    {b.waiting_for_final && <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold border bg-cyan-500/15 text-cyan-300 border-cyan-500/30">{t('Waiting for final')}</span>}
                    <span className="text-xs text-slate-500">{t('{count} contracts', { count: b.contract_ids?.length || 0 })}</span>
                    {(() => {
                      let ans = b.response_payload
                      try { if (typeof ans === 'string') ans = JSON.parse(ans) } catch { }
                      const a = ans?.message?.settlementSummary
                      return a?.agreedCount != null && (
                        <span className="text-xs">
                          <span className="text-emerald-300">{t('{count} agreed', { count: a.agreedCount })}</span>
                          {a.disputedCount > 0 && <span className="text-rose-300">{' · '}{t('{count} disputed', { count: a.disputedCount })}</span>}
                          {a.pendingCount > 0 && <span className="text-amber-300">{' · '}{t('{count} pending', { count: a.pendingCount })}</span>}
                        </span>
                      )
                    })()}
                    <span className="ml-auto text-xs font-semibold text-emerald-300 tabular-nums">{rupiah(sum?.totalNetPayable)}</span>
                    <span className="text-[11px] text-slate-500 whitespace-nowrap">{fmtDate(b.created_at)}</span>
                  </button>
                  {b.error_message && <p className="px-5 pb-2 -mt-1 text-xs text-red-300 break-words">{b.error_message}</p>}
                  {open && (
                    <div className="px-5 pb-3 space-y-3">
                      <AnswerSummary request={b.request_payload} response={b.response_payload} />
                      <BatchSettlements request={b.request_payload} response={b.response_payload} sent={sent} final={b.phase === 'FINAL'} />
                    </div>
                  )}
                  {open && (
                    <div className="px-5 pb-4 grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {[[reconMessageTitle(t, b.request_payload, sent), b.request_payload],
                        [reconMessageTitle(t, b.response_payload, !sent), b.response_payload]].map(([label, payload]) => (
                        <div key={label} className="rounded-xl border border-white/[0.07] bg-slate-950/60 overflow-hidden">
                          <p className="px-3 py-2 text-[11px] font-semibold text-slate-400 border-b border-white/[0.06]">{label}</p>
                          {payload ? (
                            <div className="max-h-[28rem] overflow-auto p-3 text-[11px] leading-relaxed font-mono text-slate-300 whitespace-pre">
                              <JsonNode value={typeof payload === 'string' ? JSON.parse(payload) : payload} depth={0} last />
                            </div>
                          ) : <p className="p-3 text-xs text-slate-500">{t('Nothing yet')}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </Card>
    </div>
  )
}

function SectionTitleBar({ children }) {
  return <p className="mt-2 mb-3 text-[11px] font-bold uppercase tracking-widest text-slate-500">{children}</p>
}

// ─── OrderRatings (inline inside OrderDetailDrawer) ──────────────────────────

function OrderRatings({ contractId }) {
  const { t } = useI18n()
  const { data, loading } = useApi(contractId ? `/ratings?limit=20` : null, [contractId])
  const ratings = (data?.items || []).filter(r => r.contractId === contractId)
  if (loading) return null
  if (!ratings.length) return null
  return (
    <section>
      <SectionTitle>{t('Customer Ratings ({count})', { count: ratings.length })}</SectionTitle>
      <div className="space-y-2">
        {ratings.map(r => {
          let range = r.range
          try { if (typeof range === 'string') range = JSON.parse(range) } catch { }
          const score = range?.value ?? range?.score ?? '?'
          const max = range?.max ?? 5
          return (
            <Card key={r.id} className="p-4">
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-1">
                  {Array.from({ length: max }, (_, i) => (
                    <Star key={i} size={12} className={i < score ? 'text-amber-400 fill-amber-400' : 'text-slate-600'} />
                  ))}
                  <span className="text-xs text-slate-400 ml-1">{score}/{max}</span>
                </div>
                <span className="text-[10px] text-slate-500">{fmtDate(r.createdAt)}</span>
              </div>
              <p className="text-[10px] text-slate-500">{r.bapId}</p>
            </Card>
          )
        })}
      </div>
    </section>
  )
}

// ─── SupportPage ─────────────────────────────────────────────────────────────

function SupportPage() {
  const { t } = useI18n()
  const [page, setPage] = useState(1)
  const limit = 20
  const { data, loading, error, reload } = useApi(`/support-tickets?page=${page}&limit=${limit}`, [page], { live: true })
  const items = data?.items || []
  const total = data?.total ?? 0
  const totalPages = Math.ceil(total / limit) || 1

  const statusCls = {
    OPEN: 'bg-amber-500/15 text-amber-400 border border-amber-500/25',
    RESOLVED: 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25',
  }

  return (
    <div>
      <PageHeader title={t('Support Tickets')} subtitle={t('Customer support requests received via Beckn protocol')}
        action={<button onClick={reload} className="shrink-0 whitespace-nowrap flex items-center gap-2 text-xs font-semibold px-4 py-2 rounded-xl text-slate-300 border border-white/10 hover:border-white/20 transition-all"><RefreshCw size={13} /> {t('Refresh')}</button>} />

      {error && <ErrorBox message={error} onRetry={reload} />}

      <Card>
        {loading ? <LoadingSpinner label={t('Loading tickets…')} /> : (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-white/[0.06]">
                {['Ticket ID', 'Order (Txn)', 'BAP', 'Description', 'Status', 'Created'].map(h => (
                  <th key={h} className="px-5 py-3 text-left text-[10px] font-bold uppercase tracking-widest text-slate-500">{t(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map(tk => (
                <tr key={tk.id} className="border-b border-white/[0.04] hover:bg-white/[0.02] transition-colors">
                  <td className="px-5 py-3 font-mono text-slate-400">{tk.id.slice(0, 8)}…</td>
                  <td className="px-5 py-3 font-mono text-slate-400">{tk.transactionId ? tk.transactionId.slice(0, 8) + '…' : '—'}</td>
                  <td className="px-5 py-3 text-slate-300 max-w-[140px] truncate">{tk.bapId || '—'}</td>
                  <td className="px-5 py-3 text-slate-300 max-w-[200px] truncate">{tk.name || tk.shortDesc || '—'}</td>
                  <td className="px-5 py-3">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${statusCls[tk.status] || 'bg-slate-500/15 text-slate-400'}`}>
                      {tk.status ? t(tk.status) : '—'}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-slate-500">{fmtDateShort(tk.createdAt)}</td>
                </tr>
              ))}
              {!items.length && (
                <tr><td colSpan={6} className="px-5 py-12 text-center text-slate-500">{t('No support tickets yet')}</td></tr>
              )}
            </tbody>
          </table>
        )}
        <Pagination page={page} totalPages={totalPages} onPage={setPage} total={total} limit={limit} />
      </Card>
    </div>
  )
}

// ─── RatingsPage ─────────────────────────────────────────────────────────────

function RatingsPage() {
  const { t } = useI18n()
  const [page, setPage] = useState(1)
  const limit = 20
  const { data, loading, error, reload } = useApi(`/ratings?page=${page}&limit=${limit}`, [page], { live: true })
  const items = data?.items || []
  const total = data?.total ?? 0
  const totalPages = Math.ceil(total / limit) || 1

  return (
    <div>
      <PageHeader title={t('Ratings')} subtitle={t('Order ratings submitted by buyers')}
        action={<button onClick={reload} className="shrink-0 whitespace-nowrap flex items-center gap-2 text-xs font-semibold px-4 py-2 rounded-xl text-slate-300 border border-white/10 hover:border-white/20 transition-all"><RefreshCw size={13} /> {t('Refresh')}</button>} />

      {error && <ErrorBox message={error} onRetry={reload} />}

      <Card>
        {loading ? <LoadingSpinner label={t('Loading ratings…')} /> : (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-white/[0.06]">
                {['Order (Txn)', 'BAP', 'Target', 'Score', 'Date'].map(h => (
                  <th key={h} className="px-5 py-3 text-left text-[10px] font-bold uppercase tracking-widest text-slate-500">{t(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map(r => {
                let range = r.range
                try { if (typeof range === 'string') range = JSON.parse(range) } catch { }
                const score = range?.value ?? range?.score ?? '?'
                const max = range?.max ?? 5
                return (
                  <tr key={r.id} className="border-b border-white/[0.04] hover:bg-white/[0.02] transition-colors">
                    <td className="px-5 py-3 font-mono text-slate-400">{r.transactionId ? r.transactionId.slice(0, 8) + '…' : '—'}</td>
                    <td className="px-5 py-3 text-slate-300 max-w-[140px] truncate">{r.bapId || '—'}</td>
                    <td className="px-5 py-3 text-slate-400 max-w-[120px] truncate">{r.targetId || '—'}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-1">
                        {Array.from({ length: max }, (_, i) => (
                          <Star key={i} size={11} className={i < score ? 'text-amber-400 fill-amber-400' : 'text-slate-700'} />
                        ))}
                        <span className="ml-1 text-slate-300 font-semibold">{score}/{max}</span>
                      </div>
                    </td>
                    <td className="px-5 py-3 text-slate-500">{fmtDateShort(r.createdAt)}</td>
                  </tr>
                )
              })}
              {!items.length && (
                <tr><td colSpan={5} className="px-5 py-12 text-center text-slate-500">{t('No ratings yet')}</td></tr>
              )}
            </tbody>
          </table>
        )}
        <Pagination page={page} totalPages={totalPages} onPage={setPage} total={total} limit={limit} />
      </Card>
    </div>
  )
}

// ─── Catalog Management ───────────────────────────────────────────────────────

function CatalogsPage({ onNav }) {
  const { t } = useI18n()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [publishing, setPublishing] = useState(null)
  const [indexViewer, setIndexViewer] = useState(null) // { loading, error, content } | null
  const limit = 20

  const handleViewIndex = async () => {
    setIndexViewer({ loading: true, error: null, content: null })
    try {
      const data = await apiFetch('/catalog-index')
      setIndexViewer({ loading: false, error: null, content: data })
    } catch (e) {
      setIndexViewer({ loading: false, error: e.message, content: null })
    }
  }

  // provider_id is no longer a query param -- the API always scopes to the
  // logged-in seller's own provider (see internal/dashboardsvc), so there's
  // nothing left to filter by there.
  const url = `/catalogs?search=${encodeURIComponent(search)}&page=${page}&limit=${limit}`
  const { data, loading, error, reload } = useApi(url, [search, page])

  const items = data?.items || []
  const total = data?.total || 0
  const totalPages = Math.max(1, Math.ceil(total / limit))

  const handlePublish = async (id) => {
    if (!window.confirm(t('Publish catalog "{id}" to the network?', { id }))) return
    setPublishing(id)
    try {
      await apiFetch(`/catalogs/${id}/publish`, { method: 'POST' })
      alert(t('Catalog published successfully!'))
    } catch (e) {
      alert(t('Publish failed: {error}', { error: e.message }))
    } finally {
      setPublishing(null)
    }
  }

  const fmtDate = ts => ts ? new Date(ts).toLocaleDateString(localeNow()) : '—'

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-white tracking-tight">{t('Catalogs')}</h1>
          <p className="text-sm text-slate-500 mt-0.5">{t('Create catalogs, add products, and publish to the network')}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button onClick={handleViewIndex}
            className="whitespace-nowrap flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold border border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20 transition-colors">
            <FileText size={15} /> {t('View Index File')}
          </button>
          <button data-tour="create-catalog" onClick={() => onNav('create_catalog')}
            className="whitespace-nowrap flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-white shadow-lg transition-all hover:scale-105 active:scale-95"
            style={{ background: BRAND }}>
            <Plus size={15} /> {t('Create Catalog')}
          </button>
        </div>
      </div>

      {indexViewer && (
        <JsonViewerModal title={t('Catalog Index File')} subtitle="index/becknCatalogs.index.json"
          loading={indexViewer.loading} error={indexViewer.error} content={indexViewer.content}
          onClose={() => setIndexViewer(null)} />
      )}

      {/* Filters */}
      <Card>
        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative flex-1 min-w-52">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}
              placeholder={t('Search by name, ID or provider…')}
              className="w-full pl-9 pr-3 py-2 rounded-lg text-sm text-white placeholder-slate-600 border border-white/[0.08] bg-slate-900 focus:outline-none focus:border-blue-500/50 transition-colors" />
          </div>
          <button onClick={reload} className="p-2 rounded-lg border border-white/[0.08] text-slate-400 hover:text-white transition-colors">
            <RefreshCw size={14} />
          </button>
        </div>
      </Card>

      {/* Table */}
      <Card>
        {loading ? <LoadingSpinner /> : error ? <ErrorBox message={error} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm min-w-[500px]">
            <thead>
              <tr className="border-b border-white/[0.06]">
                {['Catalog', 'Category (CRC)', 'Provider', 'Products', 'Status', 'Validity', 'Actions'].map(h => (
                  <th key={h} className="px-4 py-3 text-left text-[10px] uppercase tracking-widest text-slate-500 font-semibold">{t(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map(cat => (
                <tr key={cat.id} className="border-b border-white/[0.04] hover:bg-white/[0.02] transition-colors">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-white">{cat.name}</p>
                    <p className="text-[11px] text-slate-500 font-mono mt-0.5">{cat.id}</p>
                  </td>
                  <td className="px-4 py-3">
                    {cat.crc ? (
                      <div title={crcByCode(cat.crc)?.description}>
                        <p className="text-xs text-slate-200">{crcByCode(cat.crc)?.name || cat.crc}</p>
                        <p className="text-[11px] text-slate-500 font-mono mt-0.5">{cat.crc}</p>
                      </div>
                    ) : <span className="text-slate-600 text-xs">—</span>}
                  </td>
                  <td className="px-4 py-3 text-slate-400 text-xs">{cat.providerId}</td>
                  <td className="px-4 py-3">
                    <span className="text-slate-300 text-xs">{t('{res} products · {offers} offers', { res: cat.resourceCount, offers: cat.offerCount })}</span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      {cat.isPublished ? (
                        <>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 w-fit">
                            <CheckCircle2 size={9} /> {t('Published')}
                          </span>
                          <span className="text-[10px] text-slate-600">{fmtDate(cat.networkPublishedAt)}</span>
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400 w-fit">
                          <Circle size={9} className="fill-amber-400" /> {t('Draft')}
                        </span>
                      )}
                      {!cat.isActive && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400 w-fit">
                          <PauseCircle size={9} /> {t('Paused')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {cat.validityStart ? `${fmtDate(cat.validityStart)} – ${fmtDate(cat.validityEnd)}` : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <button onClick={() => onNav('catalog_detail', { catalogId: cat.id })}
                        className="px-2.5 py-1 rounded-md text-xs font-medium border border-white/[0.10] text-slate-300 hover:text-white hover:border-white/30 transition-colors flex items-center gap-1">
                        <Eye size={11} /> {t('View')}
                      </button>
                      <button onClick={() => onNav('add_product', { catalogId: cat.id })}
                        className="px-2.5 py-1 rounded-md text-xs font-medium border border-blue-500/30 text-blue-400 hover:bg-blue-500/10 transition-colors flex items-center gap-1">
                        <Plus size={11} /> {t('Product')}
                      </button>
                      <button onClick={() => handlePublish(cat.id)} disabled={publishing === cat.id || !cat.resourceCount && !cat.offerCount}
                        title={(!cat.resourceCount && !cat.offerCount) ? t('Add a product or offer before publishing') : undefined}
                        className="px-2.5 py-1 rounded-md text-xs font-medium border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10 transition-colors flex items-center gap-1 disabled:opacity-40">
                        {publishing === cat.id ? <RefreshCw size={11} className="animate-spin" /> : <Send size={11} />} {cat.isPublished ? t('Update') : t('Publish')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!items.length && (
                <tr><td colSpan={7} className="px-4 py-12 text-center text-slate-500">
                  {t('No catalogs yet.')} <button onClick={() => onNav('create_catalog')} className="text-blue-400 hover:underline ml-1">{t('Create one →')}</button>
                </td></tr>
              )}
            </tbody>
          </table>
          </div>
        )}
        <Pagination page={page} totalPages={totalPages} onPage={setPage} total={total} limit={limit} />
      </Card>
    </div>
  )
}

// ─── Create Catalog Page ──────────────────────────────────────────────────────

const CATALOG_AUTOFILL_POOL = [
  {
    id: 'cat-outdoor-gear', name: 'Outdoor Gear Store', short_desc: 'Camping, hiking & adventure equipment',
  },
  {
    id: 'cat-indonesian-snacks', name: 'Toko Camilan Nusantara', short_desc: 'Authentic Indonesian biscuits, chips & sweets',
  },
  {
    id: 'cat-electronics', name: 'Tech Essentials Hub', short_desc: 'Gadgets, accessories and consumer electronics',
  },
  {
    id: 'cat-apparel', name: 'FashionForward Apparel', short_desc: 'Trendy clothing for men and women',
  },
]
let _catalogFillIdx = 0

function CreateCatalogPage({ onNav }) {
  const { t } = useI18n()
  const [form, setForm] = useState({
    id: '', name: '', short_desc: '',
    provider_id: '', provider_name: '',
    validity_start: '', validity_end: '', crc: '',
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const ownProvider = useOwnProvider()

  const labelCls = 'block text-[11px] uppercase tracking-widest text-slate-500 font-semibold mb-1'
  const inputCls = 'w-full px-3 py-2 rounded-lg text-sm text-white placeholder-slate-600 border border-white/[0.08] bg-slate-900 focus:outline-none focus:border-blue-500/50 transition-colors'

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  // The provider is the seller's own account, never typed in.
  useEffect(() => {
    if (ownProvider) setForm(f => ({ ...f, provider_id: ownProvider.id, provider_name: ownProvider.name }))
  }, [ownProvider])

  const handleAutoFill = () => {
    const seed = CATALOG_AUTOFILL_POOL[_catalogFillIdx % CATALOG_AUTOFILL_POOL.length]
    _catalogFillIdx++
    const suffix = Date.now().toString(36)
    const now = new Date()
    const start = now.toISOString().slice(0, 16)
    const end = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16)
    setForm(f => ({
      crc: f.crc,
      ...seed,
      provider_id: ownProvider?.id || '', provider_name: ownProvider?.name || '',
      id: `${seed.id}-${suffix}`, validity_start: start, validity_end: end,
    }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!form.id || !form.name || !form.provider_id || !form.provider_name) {
      setError(t('Catalog ID, Name, Provider ID and Provider Name are required.'))
      return
    }
    setLoading(true)
    setError(null)
    try {
      await apiFetch('/catalogs', {
        method: 'POST',
        body: JSON.stringify({
          id: form.id,
          descriptor: { name: form.name, shortDesc: form.short_desc },
          provider: { id: form.provider_id, descriptor: { name: form.provider_name } },
          ...(form.validity_start && form.validity_end ? {
            validity: { startDate: new Date(form.validity_start).toISOString(), endDate: new Date(form.validity_end).toISOString() }
          } : {}),
          ...(form.crc ? { crc: form.crc } : {}),
        }),
      })
      onNav('catalog_detail', { catalogId: form.id })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-center gap-3">
        <button onClick={() => onNav('catalogs')} className="p-2 rounded-lg border border-white/[0.08] text-slate-400 hover:text-white transition-colors">
          <ArrowLeft size={16} />
        </button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-white tracking-tight">{t('Create Catalog')}</h1>
          <p className="text-sm text-slate-500 mt-0.5">{t('Fill in the catalog details — add products after creation')}</p>
        </div>
        <button type="button" data-tour="catalog-autofill" onClick={handleAutoFill}
          className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border border-purple-500/30 text-purple-400 hover:bg-purple-500/10 transition-colors">
          <Wand2 size={13} /> {t('Auto-fill Sample')}
        </button>
      </div>

      {error && <ErrorBox message={error} />}

      <Card data-tour="catalog-form">
        <form onSubmit={handleSubmit} className="space-y-5">
          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold pb-2 border-b border-white/[0.06]">{t('Catalog Info')}</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div><label className={labelCls}>{t('Catalog ID *')}</label>
              <input className={inputCls} value={form.id} onChange={e => set('id', e.target.value)} placeholder="cat-outdoor-2026" required />
            </div>
            <div><label className={labelCls}>{t('Catalog Name *')}</label>
              <input className={inputCls} value={form.name} onChange={e => set('name', e.target.value)} placeholder={t('Outdoor Gear 2026')} required />
            </div>
            <div className="col-span-2"><label className={labelCls}>{t('Short Description')}</label>
              <input className={inputCls} value={form.short_desc} onChange={e => set('short_desc', e.target.value)} placeholder={t('Camping and hiking gear for adventurers')} />
            </div>
            <div className="col-span-2"><label className={labelCls}>{t('Product Category (ION CRC)')}</label>
              <CrcSelect value={form.crc} onChange={v => set('crc', v)} inputCls={inputCls} t={t} />
            </div>
          </div>

          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold pb-2 border-b border-white/[0.06] mt-4 flex items-center gap-2">
            {t('Provider')}
            <span className="normal-case tracking-normal font-medium text-slate-600 flex items-center gap-1"><Lock size={10} /> {t('From your account')}</span>
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div><label className={labelCls}>{t('Provider ID *')}</label>
              <input className={inputCls + ' opacity-60 cursor-not-allowed'} value={form.provider_id} readOnly placeholder={t('Loading…')}
                title={t('Your provider comes from your account')} />
            </div>
            <div><label className={labelCls}>{t('Provider Name *')}</label>
              <input className={inputCls + ' opacity-60 cursor-not-allowed'} value={form.provider_name} readOnly placeholder={t('Loading…')}
                title={t('Your provider comes from your account')} />
            </div>
          </div>

          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold pb-2 border-b border-white/[0.06] mt-4">{t('Validity (optional)')}</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div><label className={labelCls}>{t('Start Date')}</label>
              <input type="datetime-local" className={inputCls} value={form.validity_start} onChange={e => set('validity_start', e.target.value)} />
            </div>
            <div><label className={labelCls}>{t('End Date')}</label>
              <input type="datetime-local" className={inputCls} value={form.validity_end} onChange={e => set('validity_end', e.target.value)} />
            </div>
          </div>

          <div className="flex gap-3 pt-2">
            <button type="button" onClick={() => onNav('catalogs')}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold border border-white/[0.10] text-slate-400 hover:text-white transition-colors">
              {t('Cancel')}
            </button>
            <button type="submit" data-tour="catalog-submit" disabled={loading}
              className="flex-1 px-5 py-2.5 rounded-xl text-sm font-semibold text-white shadow-lg transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50"
              style={{ background: BRAND }}>
              {loading ? t('Creating…') : t('Create Catalog & Add Products →')}
            </button>
          </div>
        </form>
      </Card>
    </div>
  )
}

// ─── Catalog Detail Page ──────────────────────────────────────────────────────

function CatalogDetailPage({ onNav, catalogId }) {
  const { t } = useI18n()
  const { data, loading, error, reload } = useApi(`/catalogs/${catalogId}`, [catalogId])
  const [publishing, setPublishing] = useState(false)
  const [togglingActive, setTogglingActive] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [compacting, setCompacting] = useState(false)
  const [fileViewer, setFileViewer] = useState(null) // { loading, error, content } | null

  const cat = data?.catalog || {}
  const resources = data?.resources || []
  const offers = data?.offers || []
  const catalogEmpty = !resources.length && !offers.length

  // Build a map from resource_id → ALL offers referencing it (an offer's
  // resourceIds is an array, so more than one offer can share a resource).
  const offersByResourceId = {}
  offers.forEach(o => {
    (o.resourceIds || []).forEach(rid => {
      offersByResourceId[rid] ||= []
      offersByResourceId[rid].push(o)
    })
  })

  // Flatten to one row per resource-offer pair (a resource with N offers
  // gets N rows; a resource with none gets a single offer-less row) so
  // every offer is individually visible, editable and removable -- a
  // resource with 2+ live offers otherwise hid every offer but the last
  // from this page, including from "Remove offer".
  const productRows = resources.flatMap(r => {
    const rOffers = offersByResourceId[r.id] || []
    if (rOffers.length === 0) return [{ resource: r, offer: null, isFirst: true }]
    return rOffers.map((offer, i) => ({ resource: r, offer, isFirst: i === 0 }))
  })

  // Number of default SKUs per variant family, so a family with two
  // defaults (refused at publish) still offers "Make default" on each.
  const familyDefaults = {}
  for (const r of resources) {
    const a = r.resourceAttributes
    if (a?.variantFamilyId && a.isDefaultVariant) familyDefaults[a.variantFamilyId] = (familyDefaults[a.variantFamilyId] || 0) + 1
  }

  // Variant families: make one SKU the family's default (the server unsets
  // the others in the same transaction).
  const handleMakeDefault = async rid => {
    try {
      await apiFetch(`/catalogs/${catalogId}/variant-default`, { method: 'POST', body: JSON.stringify({ resourceId: rid }) })
      reload().catch(err => console.error(err))
    } catch (err) {
      alert(err.message)
    }
  }

  const handlePublish = async () => {
    if (!window.confirm(t('Publish this catalog to the Beckn network?'))) return
    setPublishing(true)
    try {
      await apiFetch(`/catalogs/${catalogId}/publish`, { method: 'POST' })
      reload().catch(err => console.error(err))
      alert(t('Published successfully!'))
    } catch (e) {
      alert(t('Publish failed: {error}', { error: e.message }))
    } finally {
      setPublishing(false)
    }
  }

  const handleForceRepublish = async () => {
    const name = cat.name || catalogId
    if (!window.confirm(t('This rewrites "{name}"\'s entire change history as one fresh baseline. Useful if it has accumulated a long chain of small edits. Continue?', { name }))) return
    setCompacting(true)
    try {
      await apiFetch(`/catalogs/${catalogId}/publish`, { method: 'POST', body: JSON.stringify({ forceBaseline: true }) })
      reload()
      alert(t('Republished with a fresh baseline!'))
    } catch (e) {
      alert(t('Force republish failed: {error}', { error: e.message }))
    } finally {
      setCompacting(false)
    }
  }

  const handleToggleActive = async () => {
    const next = !cat.isActive
    const msg = !cat.isPublished
      ? (next ? t('Resume this catalog?') : t('Pause this catalog? It stays fully intact, but will be excluded from search once published.'))
      : (next
        ? t('Resume this catalog? It will be searchable again immediately.')
        : t('Pause this catalog? It will be excluded from search immediately.'))
    if (!window.confirm(msg)) return
    setTogglingActive(true)
    try {
      const res = await apiFetch(`/catalogs/${catalogId}/active`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: next }),
      })
      if (res?.published === false) {
        alert(t('Catalog {state} locally, but republishing failed: {error} — click Publish to retry.', {
          state: next ? t('resumed') : t('paused'),
          error: res.publishError || t('unknown error'),
        }))
      }
      reload().catch(err => console.error(err))
    } catch (e) {
      alert(t('Update failed: {error}', { error: e.message }))
    } finally {
      setTogglingActive(false)
    }
  }

  const handleRemoveOffer = async (oid) => {
    if (!window.confirm(t('Remove this offer? This cannot be undone.'))) return
    try {
      await apiFetch(`/catalogs/${catalogId}/offers/${oid}`, { method: 'DELETE' })
      reload().catch(err => console.error(err))
    } catch (e) {
      alert(t('Remove failed: {error}', { error: e.message }))
    }
  }

  const handleDeleteCatalog = async () => {
    const name = cat.name || catalogId
    const msg = cat.isPublished
      ? t('This permanently retires "{name}" from the Beckn network. This cannot be undone, and this catalog ID can never be reused. Continue?', { name })
      : t('Delete "{name}"? It has never been published, so this just removes it from your catalog list.', { name })
    if (!window.confirm(msg)) return
    setDeleting(true)
    try {
      await apiFetch(`/catalogs/${catalogId}`, { method: 'DELETE' })
      onNav('catalogs')
    } catch (e) {
      alert(t('Delete failed: {error}', { error: e.message }))
      setDeleting(false)
    }
  }

  const handleViewCatalogFile = async () => {
    setFileViewer({ loading: true, error: null, content: null })
    try {
      const data = await apiFetch(`/catalogs/${catalogId}/latest-file`)
      setFileViewer({ loading: false, error: null, content: data })
    } catch (e) {
      setFileViewer({ loading: false, error: e.message, content: null })
    }
  }

  const fmtDate = ts => ts ? new Date(ts).toLocaleDateString(localeNow()) : '—'

  const getPrice = (offer) => {
    if (!offer) return '—'
    try {
      const ca = typeof offer.considerationAttributes === 'string'
        ? JSON.parse(offer.considerationAttributes)
        : offer.considerationAttributes
      if (ca?.totalAmount !== undefined) return `${ca.currency || ''} ${ca.totalAmount}`.trim()
      if (ca?.breakup?.[0]?.amount !== undefined) return `${ca.breakup[0].amount}`
    } catch { /* ignore */ }
    return '—'
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <button onClick={() => onNav('catalogs')} className="p-2 rounded-lg border border-white/[0.08] text-slate-400 hover:text-white transition-colors">
          <ArrowLeft size={16} />
        </button>
        <div className="flex-1">
          {loading ? <div className="h-7 w-48 rounded bg-white/[0.06] animate-pulse" /> : (
            <>
              <div className="flex items-center gap-3">
                <h1 className="text-2xl font-bold text-white tracking-tight">{cat.name || catalogId}</h1>
                {cat.crc && (
                  <span title={t('Product Category (ION CRC)')} className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-500/15 text-blue-300">
                    {crcByCode(cat.crc)?.name || cat.crc} · {cat.crc}
                  </span>
                )}
                {cat.isPublished ? (
                  <span data-tour="published-badge" className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400">
                    <CheckCircle2 size={10} /> {t('Published')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400">
                    <Circle size={10} className="fill-amber-400" /> {t('Draft')}
                  </span>
                )}
                {!cat.isActive && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400">
                    <PauseCircle size={10} /> {t('Paused')}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 font-mono mt-0.5">{cat.id} · {cat.providerId}
                {cat.networkPublishedAt && <span className="ml-2 text-emerald-600">· {t('Last published {date}', { date: fmtDate(cat.networkPublishedAt) })}</span>}
              </p>
            </>
          )}
        </div>
        <div className="flex gap-2">
          <button onClick={handleDeleteCatalog} disabled={deleting}
            title={t('Permanently delete this catalog')}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold border border-red-500/30 text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-50">
            <Trash2 size={14} />
            {deleting ? t('Deleting…') : t('Delete Catalog')}
          </button>
          {cat.isPublished && (
            <button onClick={handleViewCatalogFile}
              title={t('View this catalog\'s latest published file')}
              className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold border border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20 transition-colors">
              <FileText size={14} /> {t('View Catalog File')}
            </button>
          )}
          <button onClick={handleToggleActive} disabled={togglingActive}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold border border-slate-500/30 text-slate-400 hover:bg-slate-500/10 transition-colors disabled:opacity-50">
            {cat.isActive ? <PauseCircle size={14} /> : <PlayCircle size={14} />}
            {cat.isActive ? t('Pause') : t('Resume')}
          </button>
          <button onClick={() => onNav('add_offer', { catalogId })}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold border border-slate-500/30 text-slate-400 hover:bg-slate-500/10 transition-colors">
            <Tag size={14} /> {t('Add Offer')}
          </button>
          <button onClick={() => onNav('add_family', { catalogId })}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold border border-purple-500/30 text-purple-400 hover:bg-purple-500/10 transition-colors">
            <Layers size={14} /> {t('Add Variant Family')}
          </button>
          <button data-tour="add-product" onClick={() => onNav('add_product', { catalogId })}
            className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border border-blue-500/30 text-blue-400 hover:bg-blue-500/10 transition-colors">
            <Plus size={14} /> {t('Add Product')}
          </button>
          <div className="flex flex-col items-end gap-1">
            <button data-tour="publish" onClick={handlePublish} disabled={publishing || catalogEmpty}
              title={catalogEmpty ? t('Add a product or offer before publishing') : undefined}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-white shadow-lg transition-all hover:scale-105 active:scale-95 disabled:opacity-50 disabled:hover:scale-100">
              {publishing ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
              {publishing ? t('Publishing…') : cat.isPublished ? t('Update on Network') : t('Publish to Network')}
            </button>
            {catalogEmpty && (
              <p className="text-[11px] text-amber-500">{t('Add a product or offer before publishing')}</p>
            )}
            {cat.isPublished && !catalogEmpty && (
              <button onClick={handleForceRepublish} disabled={compacting}
                title={t('Rewrite this catalog\'s change history as one fresh baseline')}
                className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-300 transition-colors disabled:opacity-50">
                <Layers size={11} />
                {compacting ? t('Rewriting…') : t('Manual Compaction')}
              </button>
            )}
          </div>
        </div>
      </div>

      {error && <ErrorBox message={error} />}

      {/* Catalog meta */}
      {!loading && cat.id && (
        <div className="grid grid-cols-4 gap-4">
          <Card className="p-4">
            <p className="text-[10px] uppercase tracking-widest text-slate-600 font-bold mb-1">{t('Provider')}</p>
            <p className="text-sm font-semibold text-slate-200">{cat.providerName || cat.providerId}</p>
          </Card>
          <Card className="p-4">
            <p className="text-[10px] uppercase tracking-widest text-slate-600 font-bold mb-1">{t('Products')}</p>
            <p className="text-sm font-semibold text-slate-200">{t('{res} products · {offers} offers', { res: resources.length, offers: offers.length })}</p>
          </Card>
          <Card className="p-4">
            <p className="text-[10px] uppercase tracking-widest text-slate-600 font-bold mb-1">{t('Validity')}</p>
            <p className="text-sm font-semibold text-slate-200">{cat.validityStart ? `${fmtDate(cat.validityStart)} – ${fmtDate(cat.validityEnd)}` : t('Not set')}</p>
          </Card>
          <Card className="p-4">
            <p className="text-[10px] uppercase tracking-widest text-slate-600 font-bold mb-1">{t('Network Status')}</p>
            {cat.isPublished ? (
              <div>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400"><CheckCircle2 size={11} /> {t('Published')}</span>
                <p className="text-[10px] text-slate-600 mt-0.5">{fmtDate(cat.networkPublishedAt)}</p>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-400"><Circle size={11} className="fill-amber-400" /> {t('Draft (never published)')}</span>
            )}
            {!cat.isActive && (
              <p className="text-[10px] text-amber-500 mt-1 flex items-center gap-1"><PauseCircle size={10} /> {t('Paused — excluded from search once published')}</p>
            )}
          </Card>
        </div>
      )}

      {/* Products table */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <p className="text-sm font-bold text-slate-200">{t('Products')}</p>
          </div>
          <div className="flex gap-2">
            <button onClick={reload} className="p-1.5 rounded-lg border border-white/[0.08] text-slate-500 hover:text-white transition-colors">
              <RefreshCw size={13} />
            </button>
            <button onClick={() => onNav('add_product', { catalogId })}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white transition-all hover:scale-105"
              style={{ background: BRAND }}>
              <Plus size={12} /> {t('Add Product')}
            </button>
          </div>
        </div>
        {loading ? <LoadingSpinner /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm min-w-[500px]">
            <thead>
              <tr className="border-b border-white/[0.06]">
                {['Resource', 'Description', 'Price', 'Offer ID', 'Validity', ''].map(h => (
                  <th key={h} className="px-4 py-2 text-left text-[10px] uppercase tracking-widest text-slate-500 font-semibold">{h && t(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {productRows.map(({ resource: r, offer, isFirst }, idx) => (
                <tr key={`${r.id}-${offer?.id || 'none'}-${idx}`} className="border-b border-white/[0.04] hover:bg-white/[0.02] transition-colors">
                  <td className="px-4 py-3">
                    {isFirst ? (
                      <div className="flex items-center gap-3">
                        {r.mediaFiles && r.mediaFiles !== '[]' && r.mediaFiles !== 'null' && (() => {
                          try {
                            const mf = typeof r.mediaFiles === 'string' ? JSON.parse(r.mediaFiles) : r.mediaFiles
                            const first = Array.isArray(mf) ? mf[0] : mf
                            const url = first?.uri || first?.url
                            if (url) return <img src={url} alt="" className="w-10 h-10 rounded-lg object-cover border border-white/10 shrink-0" />
                          } catch { return null }
                          return null
                        })()}
                        <div>
                          <p className="font-semibold text-white">{r.name}</p>
                          <p className="text-[11px] font-mono text-slate-500">{r.id}</p>
                          {r.resourceAttributes?.variantFamilyId && (() => {
                            const v = variantFromAttrs(r.resourceAttributes)
                            return (
                              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                <span className="px-1.5 py-0.5 rounded bg-purple-500/10 border border-purple-500/30 text-purple-300">
                                  {t('Family {id}', { id: v.family_id })}{variantLabel(v.values) ? ` · ${variantLabel(v.values)}` : ''}
                                </span>
                                {v.is_default && <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">{t('Default')}</span>}
                                {v.is_default && familyDefaults[v.family_id] > 1 && <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300">{t('Family has more than one default')}</span>}
                                {(!v.is_default || familyDefaults[v.family_id] > 1) && <button type="button" onClick={() => handleMakeDefault(r.id)} className="text-blue-400 hover:underline">{t(v.is_default ? 'Keep only this as default' : 'Make default')}</button>}
                              </p>
                            )
                          })()}
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-600 italic pl-[52px]">{t('(same product)')}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-400 text-xs max-w-48 truncate">{isFirst ? (r.shortDesc || '—') : ''}</td>
                  <td className="px-4 py-3 font-semibold text-emerald-400">{getPrice(offer)}</td>
                  <td className="px-4 py-3 text-[11px] font-mono text-slate-500">{offer?.id || '—'}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {offer?.validityStart ? `${fmtDate(offer.validityStart)} – ${fmtDate(offer.validityEnd)}` : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1.5">
                      {isFirst && (
                        <button onClick={() => onNav('edit_product', { catalogId, editResourceId: r.id })}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20 transition-colors whitespace-nowrap">
                          <Pencil size={11} /> {t('Edit product')}
                        </button>
                      )}
                      {offer ? (
                        <>
                          <button onClick={() => onNav('edit_offer', { catalogId, editOfferId: offer.id })}
                            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20 transition-colors whitespace-nowrap">
                            <Tag size={11} /> {t('Edit offer')}
                          </button>
                          <button onClick={() => handleRemoveOffer(offer.id)}
                            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border border-red-500/30 text-red-400 hover:bg-red-500/10 transition-colors whitespace-nowrap">
                            <Trash2 size={11} /> {t('Remove offer')}
                          </button>
                        </>
                      ) : (
                        <button onClick={() => onNav('add_offer', { catalogId, preselectedResourceId: r.id })}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border border-blue-500/30 text-blue-400 hover:bg-blue-500/10 transition-colors whitespace-nowrap">
                          <Plus size={11} /> {t('Add offer')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!resources.length && (
                <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                  {t('No products yet.')}{' '}
                  <button onClick={() => onNav('add_product', { catalogId })} className="text-blue-400 hover:underline">{t('Add the first product →')}</button>
                </td></tr>
              )}
            </tbody>
          </table>
          </div>
        )}
      </Card>

      {fileViewer && (
        <JsonViewerModal title={t('Catalog File')} subtitle={`catalogs/${catalogId}.latest.json.gz`}
          loading={fileViewer.loading} error={fileViewer.error} content={fileViewer.content}
          onClose={() => setFileViewer(null)} />
      )}
    </div>
  )
}

// ─── Add Product Page ─────────────────────────────────────────────────────────


const PRODUCT_AUTOFILL_POOL = [
  {
    res: { id: 'item-keripik-singkong', name: 'Keripik Singkong Balado (Spicy Cassava Chips)', short_desc: 'Crispy cassava chips with balado seasoning', long_desc: 'Keripik singkong renyah dengan bumbu balado khas Minang yang pedas manis. (Crispy cassava chips with authentic Minang sweet and spicy balado seasoning.)', product_highlights: '- Terbuat dari singkong segar pilihan (Made from fresh selected cassava)\n- Bumbu balado asli minang (Authentic Minang balado seasoning)\n- Tanpa pengawet buatan (No artificial preservatives)', specifications: '- Berat Bersih (Net Weight): 150g\n- Kemasan (Packaging): Plastik Ziplock (Ziplock Plastic)\n- Bahan Utama (Main Ingredient): Singkong, Cabai (Cassava, Chili)', media_url: 'https://images.unsplash.com/photo-1621939514649-280e2ee25f60?w=400', brand: 'Chitato', origin_country: 'ID', weight_value: '150', weight_unit: 'G', color: 'Golden', material: 'Cassava' },
    off: { id: 'offer-keripik-singkong', delivery_fee: '10000', commissions: [{ name: 'Finder fee', type: 'PERCENT', value: '5', applies_to: 'ITEM_TOTAL' }], settlement_basis: 'AFTER_DELIVERY', settlement_window: 'P3D', name: 'Keripik Singkong Balado', price: '25000', currency: 'IDR', cod_available: true, returns_allowed: true, returns_window: 'P7D', returns_method: 'SELLER_PICKUP', returns_fee_type: 'PERCENTAGE', returns_fee_value: '10', cancel_allowed: true, cancel_window: 'PT2H', cancel_event: 'BEFORE_PACKING', replace_allowed: false, max_distance: '20', offer_context: 'https://schema.ion.id/release2/schema/extension/trade/TradeOffer/v1/context.jsonld' }
  },
  {
    res: { id: 'item-bolu-pisang', name: 'Bolu Pisang Cokelat (Chocolate Banana Cake)', short_desc: 'Soft banana cake with chocolate chips', long_desc: 'Bolu pisang panggang yang lembut dipadukan dengan taburan cokelat lezat di atasnya. (Soft baked banana cake topped with delicious chocolate chips.)', product_highlights: '- Dibuat dengan pisang ambon segar (Made with fresh Ambon bananas)\n- Tekstur lembut dan lumer di mulut (Soft texture that melts in the mouth)\n- Taburan cokelat premium (Premium chocolate chips)', specifications: '- Berat Bersih (Net Weight): 400g\n- Kemasan (Packaging): Kardus Makanan (Food Box)\n- Bahan Utama (Main Ingredient): Tepung, Pisang, Cokelat (Flour, Banana, Chocolate)', media_url: 'https://images.unsplash.com/photo-1578985545062-69928b1d9587?w=400', brand: 'HomeMade', origin_country: 'ID', weight_value: '400', weight_unit: 'G', color: 'Brown', material: 'Flour' },
    off: { id: 'offer-bolu-pisang', delivery_fee: '15000', commissions: [{ name: 'Finder fee', type: 'AMOUNT', value: '1500' }], settlement_basis: 'ON_CONFIRMATION', settlement_window: 'P1D', name: 'Bolu Pisang Cokelat', price: '45000', currency: 'IDR', cod_available: true, returns_allowed: false, cancel_allowed: true, cancel_window: 'PT1H', cancel_event: 'BEFORE_PACKING', replace_allowed: false, max_distance: '10', offer_context: 'https://schema.ion.id/release2/schema/extension/trade/TradeOffer/v1/context.jsonld' }
  },
  {
    res: { id: 'item-teh-botol', name: 'Teh Botol Sosro (Bottled Jasmine Tea)', short_desc: 'Ready-to-drink jasmine tea', long_desc: 'Minuman teh melati siap saji legendaris Indonesia yang menyegarkan dahaga. (Legendary Indonesian ready-to-drink jasmine tea that is very refreshing.)', product_highlights: '- Terbuat dari daun teh melati asli (Made from real jasmine tea leaves)\n- Proses penyeduhan higienis (Hygienic brewing process)\n- Menyegarkan dahaga (Refreshing thirst quencher)', specifications: '- Isi Bersih (Net Volume): 350ml\n- Kemasan (Packaging): Botol Plastik PET (PET Plastic Bottle)\n- Bahan Utama (Main Ingredient): Air, Ekstrak Teh (Water, Tea Extract)', media_url: 'https://images.unsplash.com/photo-1556679343-c7306c1976bc?w=400', brand: 'Sosro', origin_country: 'ID', weight_value: '350', weight_unit: 'ML', color: 'Amber', material: 'PET Bottle' },
    off: { id: 'offer-teh-botol', delivery_fee: '0', commissions: [{ name: 'Finder fee', type: 'PERCENT', value: '2', applies_to: 'ORDER_TOTAL' }], settlement_basis: 'AFTER_DELIVERY', settlement_window: 'P1D', name: 'Teh Botol Sosro', price: '5000', currency: 'IDR', cod_available: true, returns_allowed: false, cancel_allowed: true, cancel_window: 'PT30M', cancel_event: 'BEFORE_PACKING', replace_allowed: false, max_distance: '15', offer_context: 'https://schema.ion.id/release2/schema/extension/trade/TradeOffer/v1/context.jsonld' }
  },
]
// Next sample per CRC for the Add Product page's Auto-fill (CRC_AUTOFILL).
const _crcFillIdx = {}
let _productFillIdx = 0

// ── Shared offer form component ────────────────────────────────────────────

function OfferForm({ off, oSet, offOpen, setOffOpen, catalogId, lockId, showResourcePicker }) {
  const { t } = useI18n()
  const labelCls = 'block text-[11px] uppercase tracking-widest text-slate-500 font-semibold mb-1'
  const inputCls = 'w-full px-3 py-2 rounded-lg text-sm text-white placeholder-slate-600 border border-white/[0.08] bg-slate-900 focus:outline-none focus:border-blue-500/50 transition-colors'

  const { data: catResData } = useApi(showResourcePicker && !lockId ? `/catalogs/${catalogId}/resources` : null, [catalogId, showResourcePicker, lockId])
  const existingResources = catResData?.items || []

  return (
    <>
      {/* Resource picker for offer-only mode -- not shown while editing an
          existing offer (lockId): its resource association stays fixed. */}
      {showResourcePicker && !lockId && existingResources.length > 0 && (
        <div className="mb-4">
          <label className={labelCls}>{t('Link to Resource(s) *')}</label>
          <div className="space-y-1 max-h-48 overflow-y-auto">
            {existingResources.map(r => (
              <label key={r.id} className="flex items-center gap-2 px-3 py-2 rounded-lg border border-white/[0.06] hover:bg-slate-800 cursor-pointer">
                <input type="checkbox" className="accent-blue-500"
                  checked={off.resource_ids.split(',').map(s => s.trim()).includes(r.id)}
                  onChange={e => {
                    const cur = off.resource_ids.split(',').map(s => s.trim()).filter(Boolean)
                    const next = e.target.checked ? [...cur, r.id] : cur.filter(x => x !== r.id)
                    oSet('resource_ids', next.join(', '))
                  }} />
                <span className="text-xs text-slate-300 flex-1">{r.name}</span>
                <span className="text-[10px] font-mono text-slate-600">{r.id}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div><label className={labelCls}>{t('Offer ID *')}</label>
          <input className={inputCls + (lockId ? ' opacity-60 cursor-not-allowed' : '')} value={off.id} readOnly={lockId}
            title={lockId ? t('The offer ID cannot change') : undefined}
            onChange={e => oSet('id', e.target.value)} placeholder="offer-flask-mh500" required />
        </div>
        <div><label className={labelCls}>{t('Offer Name *')}</label>
          <input className={inputCls} value={off.name} onChange={e => oSet('name', e.target.value)} placeholder={t('Flask 500ml Yellow')} required />
        </div>
        {!showResourcePicker && !lockId && (
          <div className="col-span-full"><label className={labelCls}>{t('Resource IDs')} <span className="text-slate-600 font-normal">({t('comma-separated; leave blank to auto-link')})</span></label>
            <input className={inputCls} value={off.resource_ids} onChange={e => oSet('resource_ids', e.target.value)} placeholder="item-flask-mh500" />
          </div>
        )}
        <div data-tour="offer-price"><label className={labelCls}>{t('Price')}</label>
          <input className={inputCls} type="number" min="0" step="0.01" value={off.price} onChange={e => oSet('price', e.target.value)} placeholder="499" />
        </div>
        <div><label className={labelCls}>{t('Currency')}</label>
          <select className={inputCls} value={off.currency} onChange={e => oSet('currency', e.target.value)}>
            {['IDR', 'INR', 'USD', 'EUR', 'SGD', 'MYR'].map(c => <option key={c} className="bg-slate-900">{c}</option>)}
          </select>
        </div>
        <OfferTaxFields offer={off} onChange={oSet} labelCls={labelCls} inputCls={inputCls} />
        <div><label className={labelCls}>{t('Validity Start')}</label>
          <input type="datetime-local" className={inputCls} value={off.validity_start} onChange={e => oSet('validity_start', e.target.value)} />
        </div>
        <div><label className={labelCls}>{t('Validity End')}</label>
          <input type="datetime-local" className={inputCls} value={off.validity_end} onChange={e => oSet('validity_end', e.target.value)} />
        </div>
        <div><label className={labelCls}>{t('Short Description')}</label>
          <input className={inputCls} value={off.short_desc} onChange={e => oSet('short_desc', e.target.value)} placeholder={t('Best seller flask')} />
        </div>
      </div>

      {/* Policies collapsible */}
      <button type="button" data-tour="offer-policies" onClick={() => setOffOpen(s => ({ ...s, pol: !s.pol }))}
        className="mt-4 w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors pt-3 border-t border-white/[0.06]">
        <span>📋 {t('Policies & Serviceability')}</span>
        <ChevronRightIcon size={13} className={`transition-transform ${offOpen.pol ? 'rotate-90' : ''}`} />
      </button>
      {offOpen.pol && (
        <div className="mt-3 space-y-3">
          <SettlementTermsFields offer={off} onChange={oSet} labelCls={labelCls} inputCls={inputCls} />
          <DeliveryFeeField offer={off} onChange={oSet} labelCls={labelCls} inputCls={inputCls} />
          <PromotionFields offer={off} onChange={oSet} labelCls={labelCls} inputCls={inputCls} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Returns */}
            <div className="p-3 rounded-lg bg-slate-800/50 border border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-300">{t('Returns')}</p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <span className="text-xs text-slate-500">{t('Allowed')}</span>
                  <input type="checkbox" checked={off.returns_allowed} onChange={e => oSet('returns_allowed', e.target.checked)} className="accent-blue-500" />
                </label>
              </div>
              {off.returns_allowed && (
                <div className="grid grid-cols-2 gap-2">
                  <div><label className={labelCls}>{t('Window')}</label>
                    <input className={inputCls} value={off.returns_window} onChange={e => oSet('returns_window', e.target.value)} placeholder="P7D" />
                  </div>
                  <div><label className={labelCls}>{t('Method')}</label>
                    <select className={inputCls} value={off.returns_method} onChange={e => oSet('returns_method', e.target.value)}>
                      {RETURN_METHODS.map(m => <option key={m} value={m} className="bg-slate-900">{t(m)}</option>)}
                    </select>
                  </div>
                  <div><label className={labelCls}>{t('Restocking Fee')}</label>
                    <select className={inputCls} value={off.returns_fee_type || ''} onChange={e => oSet('returns_fee_type', e.target.value)}>
                      <option value="" className="bg-slate-900">{t('None')}</option>
                      {FEE_TYPES.map(f => <option key={f} value={f} className="bg-slate-900">{t(f)}</option>)}
                    </select>
                  </div>
                  <div><label className={labelCls}>{off.returns_fee_type === 'PERCENTAGE' ? t('Fee (%)') : t('Fee Amount')}</label>
                    <input type="number" min="0" step="any" className={inputCls} disabled={!off.returns_fee_type}
                      value={off.returns_fee_value ?? ''} onChange={e => oSet('returns_fee_value', e.target.value)}
                      placeholder={off.returns_fee_type === 'PERCENTAGE' ? '10' : '5000'} />
                  </div>
                </div>
              )}
            </div>
            {/* Cancellation */}
            <div className="p-3 rounded-lg bg-slate-800/50 border border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-300">{t('Cancellation')}</p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <span className="text-xs text-slate-500">{t('Allowed')}</span>
                  <input type="checkbox" checked={off.cancel_allowed} onChange={e => oSet('cancel_allowed', e.target.checked)} className="accent-blue-500" />
                </label>
              </div>
              {off.cancel_allowed && (
                <div className="grid grid-cols-2 gap-2">
                  <div><label className={labelCls}>{t('Window')}</label>
                    <input className={inputCls} value={off.cancel_window} onChange={e => oSet('cancel_window', e.target.value)} placeholder="PT2H" />
                  </div>
                  <div><label className={labelCls}>{t('Cutoff')}</label>
                    <select className={inputCls} value={off.cancel_event} onChange={e => oSet('cancel_event', e.target.value)}>
                      {['BEFORE_PACKING', 'BEFORE_SHIPPING', 'BEFORE_DELIVERY'].map(ev => <option key={ev} value={ev} className="bg-slate-900">{t(ev)}</option>)}
                    </select>
                  </div>
                </div>
              )}
            </div>
          </div>
          {/* COD + distance */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-slate-800/50 border border-white/[0.06]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={off.cod_available} onChange={e => oSet('cod_available', e.target.checked)} className="accent-blue-500" />
                <span className="text-xs font-semibold text-slate-300">{t('Cash on Delivery (COD)')}</span>
              </label>
            </div>
            <div className="p-3 rounded-lg bg-slate-800/50 border border-white/[0.06] space-y-2">
              <p className="text-xs font-semibold text-slate-300">{t('Delivery Radius')}</p>
              <div className="flex gap-2">
                <input className={inputCls} type="number" value={off.max_distance} onChange={e => oSet('max_distance', e.target.value)} placeholder="15" />
                <select className={`${inputCls.replace('w-full', 'w-20')} shrink-0`} value={off.distance_unit} onChange={e => oSet('distance_unit', e.target.value)}>
                  {['KM', 'MI'].map(u => <option key={u} className="bg-slate-900">{u}</option>)}
                </select>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// ── Add Product Page (resource only) ──────────────────────────────────────

function AddProductPage({ onNav, catalogId, editResourceId }) {
  const { t } = useI18n()
  const labelCls = 'block text-[11px] uppercase tracking-widest text-slate-500 font-semibold mb-1'
  const inputCls = 'w-full px-3 py-2 rounded-lg text-sm text-white placeholder-slate-600 border border-white/[0.08] bg-slate-900 focus:outline-none focus:border-blue-500/50 transition-colors'

  const [res, setRes] = useState(EMPTY_RESOURCE())
  const [resOpen, setResOpen] = useState({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(false)

  const rSet = (k, v) => setRes(r => ({ ...r, [k]: v }))
  const editing = !!editResourceId
  const [loadingItem, setLoadingItem] = useState(editing)

  // The product's ION category (CRC): the catalog's, or -- for a catalog
  // without one -- chosen here; an edited product keeps its own.
  const { data: catalogData } = useApi(`/catalogs/${catalogId}`, [catalogId])
  const catalogCrc = catalogData?.catalog?.crc || ''
  const [crcCode, setCrcCode] = useState('')
  const [crcValues, setCrcValues] = useState({})
  const [customRows, setCustomRows] = useState([])
  const [storedAttrs, setStoredAttrs] = useState(null)
  useEffect(() => {
    if (!crcCode && catalogCrc && !editing) setCrcCode(catalogCrc)
  }, [catalogCrc, crcCode, editing])
  useEffect(() => {
    if (!storedAttrs) return
    const code = storedAttrs[CRC_FIELD] || catalogCrc
    if (code) { setCrcCode(code); setCrcValues(crcFormValues(code, storedAttrs)) }
  }, [storedAttrs, catalogCrc])
  const crcLocked = !!catalogCrc || !!storedAttrs?.[CRC_FIELD]
  const crc = crcByCode(crcCode)

  // Edit mode: load the stored resource into the form.
  useEffect(() => {
    if (!editing) return
    apiFetch(`/catalogs/${catalogId}/resources/${encodeURIComponent(editResourceId)}`)
      .then(d => {
        const attrs = d.resource?.resourceAttributes || {}
        setRes(resourceToForm(d.resource)); setStoredAttrs(attrs); setCustomRows(customFormRows(attrs))
      })
      .catch(e => setError(e.message))
      .finally(() => setLoadingItem(false))
  }, [editing, catalogId, editResourceId])

  // Auto-fill: the CRC's sample products (with their category and custom
  // attributes) when it has some, otherwise the general samples.
  const handleAutoFill = () => {
    const uid = id => `${id}-${Date.now().toString(36)}`
    const samples = CRC_AUTOFILL[crcCode]
    if (samples?.length) {
      _crcFillIdx[crcCode] = (_crcFillIdx[crcCode] ?? -1) + 1
      const seed = samples[_crcFillIdx[crcCode] % samples.length]
      setRes({ ...EMPTY_RESOURCE(), ...seed.res, id: uid(seed.res.id) })
      setCrcValues(structuredClone(seed.crc || {}))
      setCustomRows(structuredClone(seed.custom || []))
      setResOpen({ phys: true, pkg: true }); setError(null)
      return
    }
    const seed = PRODUCT_AUTOFILL_POOL[_productFillIdx % PRODUCT_AUTOFILL_POOL.length]
    _productFillIdx++
    setRes({ ...EMPTY_RESOURCE(), ...seed.res, id: uid(seed.res.id) })
    setCrcValues({}); setCustomRows([])
    setResOpen({}); setError(null)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!res.id || !res.name) { setError(t('Resource ID and Name are required.')); return }
    let crcAttrs, custom
    try {
      crcAttrs = crcResourceAttributes(crcCode, crcValues)
    } catch (err) {
      setError(t('Fill in the required fields: {fields}', { fields: err.message }))
      return
    }
    try {
      custom = customAttributes(customRows)
    } catch (err) {
      setError(t('Additional attributes need both a name and a value (row {rows}).', { rows: err.message }))
      return
    }
    if (custom.length) crcAttrs = { ...crcAttrs, [CUSTOM_ATTRIBUTES_FIELD]: custom }
    if (res.variant?.family_id?.trim() && !variantAxesOf(res.variant.values).length) {
      setError(t('A version of a variant family needs at least one choice (colour, size, storage or RAM).'))
      return
    }
    setLoading(true); setError(null)

    // Common attributes, plus the CRC and its category attributes.
    const common = buildResourceAttrs(res)
    const resourceAttrs = common || Object.keys(crcAttrs).length
      ? applyVariantAttrs({ ...(common || { '@context': TRADE_RESOURCE_CONTEXT, '@type': 'ion:IONTradeResource' }), ...crcAttrs }, res.variant, storedAttrs || {})
      : undefined
    const mediaFile = productMediaFiles(res)

    const resource = {
      id: res.id,
      descriptor: { name: res.name, shortDesc: res.short_desc, longDesc: res.long_desc, mediaFile },
      ...(resourceAttrs ? { resourceAttributes: resourceAttrs } : {}),
    }
    try {
      if (editing) {
        await apiFetch(`/catalogs/${catalogId}/resources/${encodeURIComponent(editResourceId)}`, { method: 'PUT', body: JSON.stringify(resource) })
        setSuccess(true)
        setTimeout(() => onNav('catalog_detail', { catalogId }), 1000)
        return
      }
      // Resource only -- the real offer is created on the next (add_offer) page.
      await apiFetch(`/catalogs/${catalogId}/products`, { method: 'POST', body: JSON.stringify({ resource }) })
      setSuccess(true)
      setTimeout(() => onNav('add_offer', { catalogId, preselectedResourceId: res.id }), 1000)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (success) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <CheckCircle2 size={48} className="text-emerald-400" />
        <p className="text-white text-lg font-semibold">{editing ? t('Product updated!') : t('Resource added!')}</p>
        <p className="text-slate-500 text-sm">{editing ? t('Back to the catalog — publish to send the change') : t('Opening offer setup…')}</p>
      </div>
    )
  }

  return (
    <div className="xl:flex xl:items-start xl:gap-6">
    <div className="max-w-2xl flex-1 min-w-0 space-y-6">
      <div className="flex items-center gap-3">
        <button onClick={() => onNav('catalog_detail', { catalogId })} className="p-2 rounded-lg border border-white/[0.08] text-slate-400 hover:text-white transition-colors">
          <ArrowLeft size={16} />
        </button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-white tracking-tight">{editing ? t('Edit Product') : t('Add Product')}</h1>
          <p className="text-xs text-slate-500 font-mono mt-0.5">{t('catalog: {id}', { id: catalogId })}</p>
        </div>
        {!editing && (
          <button type="button" data-tour="product-autofill" onClick={handleAutoFill}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border border-purple-500/30 text-purple-400 hover:bg-purple-500/10 transition-colors">
            <Wand2 size={13} /> {t('Auto-fill')}
          </button>
        )}
      </div>

      {error && <ErrorBox message={error} />}
      {loadingItem && <LoadingSpinner label={t('Loading product…')} />}

      <form onSubmit={handleSubmit} className={`space-y-4 ${loadingItem ? 'hidden' : ''}`}>
        <Card className="p-4 sm:p-6" data-tour="product-form">
          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold pb-3 border-b border-white/[0.06] mb-4">📦 {t('Resource Details')}</p>

          <div className="mb-4">
            <label className={labelCls}>{t('Product Category (ION CRC)')}</label>
            {crcLocked
              ? <p className="text-sm text-white">{crc ? `${crc.name} (${crc.code})` : crcCode}
                  <span className="ml-2 text-[11px] text-slate-500">{storedAttrs?.[CRC_FIELD] ? t('as published') : t("from the catalog")}</span></p>
              : <CrcSelect value={crcCode} onChange={v => { setCrcCode(v); setCrcValues({}) }} inputCls={inputCls} t={t} />}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className={labelCls}>{t('Resource ID *')}</label>
              <input className={inputCls + (editing ? ' opacity-60 cursor-not-allowed' : '')} value={res.id} readOnly={editing}
                title={editing ? t('The resource ID cannot change') : undefined}
                onChange={e => rSet('id', e.target.value)} placeholder="item-flask-mh500" required />
            </div>
            <div><label className={labelCls}>{t('Name *')}</label>
              <input className={inputCls} value={res.name} onChange={e => rSet('name', e.target.value)} placeholder={t('Stainless Steel Hiking Flask')} required />
            </div>
            <div><label className={labelCls}>{t('Short Description')}</label>
              <input className={inputCls} value={res.short_desc} onChange={e => rSet('short_desc', e.target.value)} placeholder={t('500ml insulated flask')} />
            </div>
            <div><label className={labelCls}>{t('Long Description')}</label>
              <textarea className={inputCls} rows="2" value={res.long_desc} onChange={e => rSet('long_desc', e.target.value)} placeholder={t('Full description…')} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
            <div><label className={labelCls}>{t('Product Highlights')}</label>
              <textarea className={inputCls} rows="3" value={res.product_highlights} onChange={e => rSet('product_highlights', e.target.value)} placeholder={t('List highlights separated by newlines…')} />
            </div>
            <div><label className={labelCls}>{t('Specifications')}</label>
              <textarea className={inputCls} rows="3" value={res.specifications} onChange={e => rSet('specifications', e.target.value)} placeholder={t('List specifications separated by newlines…')} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
            <div><label className={labelCls}>{t('Availability')}</label>
              <select className={inputCls} value={res.availability} onChange={e => rSet('availability', e.target.value)}>
                {AVAILABILITY_STATUSES.map(([v, l]) => <option key={v} value={v} className="bg-slate-900">{t(l)}</option>)}
              </select>
              <p className="mt-1 text-[10px] text-slate-600">{t('Only this status is published, never a stock count.')}</p>
            </div>
            <div><label className={labelCls}>{t('Main Image URL')}</label>
              <input className={inputCls} value={res.media_url} onChange={e => rSet('media_url', e.target.value)} placeholder="https://example.com/product.jpg" />
            </div>
          </div>

          <div className="mt-3">
            <label className={labelCls}>{t('More images')}</label>
            <div className="space-y-2">
              {res.more_media.map((url, i) => (
                <div key={i} className="flex gap-2">
                  <input className={inputCls} value={url} placeholder="https://example.com/product-side.jpg"
                    onChange={e => rSet('more_media', res.more_media.map((u, j) => (j === i ? e.target.value : u)))} />
                  <button type="button" title={t('Remove image')} onClick={() => rSet('more_media', res.more_media.filter((_, j) => j !== i))}
                    className="p-2 rounded-lg border border-white/[0.08] text-slate-500 hover:text-red-400 transition-colors shrink-0">
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              {1 + res.more_media.length < MAX_PRODUCT_IMAGES && (
                <button type="button" onClick={() => rSet('more_media', [...res.more_media, ''])}
                  className="flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white transition-colors">
                  <Plus size={13} /> {t('Add image')}
                </button>
              )}
            </div>
            <p className="mt-1 text-[10px] text-slate-600">{t('Up to {n} images. The main image is shown first to buyers.', { n: MAX_PRODUCT_IMAGES })}</p>
            {productImageUrls(res).length > 0 && <div className="mt-3 xl:hidden"><ProductGallery urls={productImageUrls(res)} compact /></div>}
          </div>

          {/* Identity & Physical */}
          <button type="button" onClick={() => setResOpen(s => ({ ...s, phys: !s.phys }))}
            className="mt-4 w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors pt-3 border-t border-white/[0.06]">
            <span>🏷️ {t('Identity & Physical Attributes')}</span>
            <ChevronRightIcon size={13} className={`transition-transform ${resOpen.phys ? 'rotate-90' : ''}`} />
          </button>
          {resOpen.phys && (
            <div className="mt-3 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div><label className={labelCls}>{t('Brand')}</label>
                  <input className={inputCls} value={res.brand} onChange={e => rSet('brand', e.target.value)} placeholder="InstaCuppa" />
                </div>
                <div><label className={labelCls}>{t('Origin Country')}</label>
                  <input className={inputCls} value={res.origin_country} onChange={e => rSet('origin_country', e.target.value)} placeholder="IN" />
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="col-span-1 sm:col-span-2"><label className={labelCls}>{t('Weight')}</label>
                  <input className={inputCls} type="number" value={res.weight_value} onChange={e => rSet('weight_value', e.target.value)} placeholder="350" />
                </div>
                <div className="col-span-1 sm:col-span-2"><label className={labelCls}>{t('Unit')}</label>
                  <select className={inputCls} value={res.weight_unit} onChange={e => rSet('weight_unit', e.target.value)}>
                    {['G', 'KG', 'MG', 'OZ', 'LB'].map(u => <option key={u} className="bg-slate-900">{u}</option>)}
                  </select>
                </div>
                <div className="col-span-1 sm:col-span-2"><label className={labelCls}>{t('Volume')}</label>
                  <input className={inputCls} type="number" value={res.volume_value} onChange={e => rSet('volume_value', e.target.value)} placeholder="500" />
                </div>
                <div className="col-span-1 sm:col-span-2"><label className={labelCls}>{t('Unit')}</label>
                  <select className={inputCls} value={res.volume_unit} onChange={e => rSet('volume_unit', e.target.value)}>
                    {['ML', 'L', 'FL_OZ'].map(u => <option key={u} className="bg-slate-900">{u}</option>)}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div><label className={labelCls}>{t('Color')}</label><input className={inputCls} value={res.color} onChange={e => rSet('color', e.target.value)} placeholder={t('Yellow')} /></div>
                <div><label className={labelCls}>{t('Material')}</label><input className={inputCls} value={res.material} onChange={e => rSet('material', e.target.value)} placeholder={t('Steel')} /></div>
                <div><label className={labelCls}>{t('Surface Finish')}</label><input className={inputCls} value={res.finish} onChange={e => rSet('finish', e.target.value)} placeholder={t('Matte')} /></div>
              </div>
            </div>
          )}

          {/* Category attributes (from the CRC) */}
          {crc && crc.sections.length > 0 && (
            <>
              <button type="button" onClick={() => setResOpen(s => ({ ...s, crc: !(s.crc ?? true) }))}
                className="mt-4 w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors pt-3 border-t border-white/[0.06]">
                <span>🗂️ {t('{category} attributes', { category: crc.name })}</span>
                <ChevronRightIcon size={13} className={`transition-transform ${(resOpen.crc ?? true) ? 'rotate-90' : ''}`} />
              </button>
              {(resOpen.crc ?? true) && (
                <div className="mt-3">
                  <CrcAttributes code={crcCode} values={crcValues} onChange={setCrcValues} labelCls={labelCls} inputCls={inputCls} t={t} />
                </div>
              )}
            </>
          )}

          {/* Seller-defined attributes */}
          <button type="button" onClick={() => setResOpen(s => ({ ...s, custom: !(s.custom ?? customRows.length > 0) }))}
            className="mt-4 w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors pt-3 border-t border-white/[0.06]">
            <span>➕ {t('Additional attributes')}{customRows.length ? ` (${customRows.length})` : ''}</span>
            <ChevronRightIcon size={13} className={`transition-transform ${(resOpen.custom ?? customRows.length > 0) ? 'rotate-90' : ''}`} />
          </button>
          {(resOpen.custom ?? customRows.length > 0) && (
            <div className="mt-3">
              <CustomAttributes rows={customRows} onChange={setCustomRows} inputCls={inputCls} t={t} />
            </div>
          )}

          {/* Packaged Goods */}
          <button type="button" onClick={() => setResOpen(s => ({ ...s, pkg: !s.pkg }))}
            className="mt-4 w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors pt-3 border-t border-white/[0.06]">
            <span>📦 {t('Packaged Goods Declaration')}</span>
            <ChevronRightIcon size={13} className={`transition-transform ${resOpen.pkg ? 'rotate-90' : ''}`} />
          </button>
          {resOpen.pkg && (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label className={labelCls}>{t('Manufacturer Type')}</label>
                <select className={inputCls} value={res.mfr_type} onChange={e => rSet('mfr_type', e.target.value)}>
                  {['MANUFACTURER', 'PACKER', 'IMPORTER'].map(m => <option key={m} value={m} className="bg-slate-900">{t(m)}</option>)}
                </select>
              </div>
              <div><label className={labelCls}>{t('Manufacturer Name')}</label>
                <input className={inputCls} value={res.mfr_name} onChange={e => rSet('mfr_name', e.target.value)} placeholder={t('Company Ltd')} />
              </div>
              <div className="col-span-full"><label className={labelCls}>{t('Manufacturer Address')}</label>
                <input className={inputCls} value={res.mfr_address} onChange={e => rSet('mfr_address', e.target.value)} placeholder={t('City, State, Country')} />
              </div>
              <div><label className={labelCls}>{t('Common / Generic Name')}</label>
                <input className={inputCls} value={res.common_name} onChange={e => rSet('common_name', e.target.value)} placeholder={t('Vacuum Flask')} />
              </div>
              <div><label className={labelCls} title={t('How much product is inside one pack, as printed on the label (berat bersih / isi bersih), e.g. 250 G of coffee, 600 ML of water, 4 PCS of tablets. For a shirt or a phone: 1 PCS.')}>{t('Net contents per pack')}</label>
                <div className="flex gap-2">
                  <input className={inputCls} type="number" value={res.net_qty_value} onChange={e => rSet('net_qty_value', e.target.value)} placeholder="500" />
                  <select className={`${inputCls.replace('w-full', 'w-24')} shrink-0`} value={res.net_qty_unit} onChange={e => rSet('net_qty_unit', e.target.value)}>
                    {['ML', 'L', 'G', 'KG', 'PCS'].map(u => <option key={u} className="bg-slate-900">{u}</option>)}
                  </select>
                </div>
                <p className="mt-1 text-[10px] text-slate-600">{t('Amount inside one pack (berat / isi bersih), e.g. 250 G, 600 ML; 1 PCS for a shirt or phone.')}</p>
              </div>
            </div>
          )}
        </Card>

        <Card className="p-4 sm:p-6">
          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold pb-3 border-b border-white/[0.06] mb-4">🎨 {t('Variant (optional)')}</p>
          <VariantFields variant={res.variant} onChange={v => rSet('variant', v)} labelCls={labelCls} inputCls={inputCls} t={t} />
        </Card>

        <div className="flex flex-col sm:flex-row gap-3">
          <button type="button" onClick={() => onNav('catalog_detail', { catalogId })}
            className="px-5 py-3 rounded-xl text-sm font-semibold border border-white/[0.10] text-slate-400 hover:text-white transition-colors text-center">
            {t('Cancel')}
          </button>
          <button type="submit" data-tour="product-submit" disabled={loading}
            className="flex-1 px-5 py-3 rounded-xl text-sm font-semibold text-white shadow-lg transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2"
            style={{ background: BRAND }}>
            {loading ? <><RefreshCw size={14} className="animate-spin" /> {t('Saving…')}</> : editing ? <><Check size={14} /> {t('Save Changes')}</> : <><Plus size={14} /> {t('Save Resource → Setup Offer')}</>}
          </button>
        </div>
      </form>
    </div>

    {/* Live preview of the product image, in the space beside the form on wide screens */}
    {!loadingItem && (
      <aside className="hidden xl:block w-80 shrink-0 sticky top-6">
        <Card className="p-4 space-y-3">
          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold">🖼️ {t('Preview')}</p>
          <ProductGallery urls={productImageUrls(res)} />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-white break-words">{res.name || <span className="text-slate-600">{t('Product name')}</span>}</p>
            {res.short_desc && <p className="text-xs text-slate-400 break-words">{res.short_desc}</p>}
            {res.brand && <p className="text-[11px] text-slate-500">{res.brand}</p>}
          </div>
          <AvailabilityBadge status={res.availability} />
        </Card>
      </aside>
    )}
    </div>
  )
}

// ── Add Variant Family Page ───────────────────────────────────────────────
// One product sold in several versions: the seller lists the choices on each
// axis (e.g. colour "Black, Green", storage "128 GB, 256 GB"), the page lists
// every combination, and the seller keeps the ones sold, gives each a price
// and picks the default. Saving creates one product and one offer per kept
// combination (see applyVariantAttrs); the offer terms below apply to all.

// Every combination of the axes' choices: [{ key, values: { axis: text } }].
function variantCombinations(choices) {
  let combos = [{}]
  for (const a of VARIANT_AXES) {
    const list = [...new Set(String(choices[a.id] || '').split(',').map(x => x.trim()).filter(Boolean))]
    if (!list.length) continue
    combos = combos.flatMap(c => list.map(v => ({ ...c, [a.id]: v })))
  }
  if (combos.length === 1 && !Object.keys(combos[0]).length) return []
  return combos.map(values => ({ key: variantAxesOf(values).map(a => `${a.id}=${variantCode(a.id, values[a.id])}`).join('|'), values }))
}

function VariantFamilyPage({ onNav, catalogId }) {
  const { t } = useI18n()
  const labelCls = 'block text-[11px] uppercase tracking-widest text-slate-500 font-semibold mb-1'
  const inputCls = 'w-full px-3 py-2 rounded-lg text-sm text-white placeholder-slate-600 border border-white/[0.08] bg-slate-900 focus:outline-none focus:border-blue-500/50 transition-colors'
  const { data: catalogData } = useApi(`/catalogs/${catalogId}`, [catalogId])
  const catalogCrc = catalogData?.catalog?.crc || ''

  const [base, setBase] = useState({ family_id: '', name: '', short_desc: '', long_desc: '', brand: '', media_url: '' })
  const bSet = (k, v) => setBase(b => ({ ...b, [k]: v }))
  const [choices, setChoices] = useState({})
  // Per combination key: { include, price, image }; defaultKey: the default SKU.
  const [rows, setRows] = useState({})
  const [defaultKey, setDefaultKey] = useState('')
  const [off, setOff] = useState(() => ({ ...EMPTY_OFFER(), ...sampleValidity() }))
  const oSet = (k, v) => setOff(o => ({ ...o, [k]: v }))
  const [offOpen, setOffOpen] = useState({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)

  const combos = useMemo(() => variantCombinations(choices), [choices])
  const row = k => ({ include: true, price: '', image: '', ...(rows[k] || {}) })
  const setRow = (k, patch) => setRows(r => ({ ...r, [k]: { ...row(k), ...patch } }))
  const skuId = c => `${variantCode('', base.family_id) || 'family'}-${variantAxesOf(c.values).map(a => variantCode(a.id, c.values[a.id])).join('-')}`
  const kept = combos.filter(c => row(c.key).include)
  // A family that already has a default in this catalog keeps it unless the
  // seller picks a new one here (then the server moves the default after
  // saving), so adding versions never leaves two defaults.
  const newIds = new Set(kept.map(skuId))
  const existingDefault = (catalogData?.resources || []).find(r =>
    !newIds.has(r.id) && base.family_id.trim() && r.resourceAttributes?.variantFamilyId === base.family_id.trim() && r.resourceAttributes?.isDefaultVariant)
  const effectiveDefault = kept.some(c => c.key === defaultKey) ? defaultKey : (existingDefault ? '' : kept[0]?.key)

  const handleSubmit = async e => {
    e.preventDefault()
    if (!base.family_id.trim() || !base.name.trim()) { setError(t('Family ID and product name are required.')); return }
    if (!kept.length) { setError(t('Keep at least one combination.')); return }
    const unpriced = kept.filter(c => !(Number(row(c.key).price) > 0))
    if (unpriced.length) { setError(t('Give every kept combination a price ({list}).', { list: unpriced.map(c => variantLabel(c.values)).join(', ') })); return }
    setSaving(true); setError(null)
    const created = []
    try {
      for (const c of kept) {
        const id = skuId(c)
        const label = variantLabel(c.values)
        const name = `${base.name.trim()} (${label})`
        const r = { ...EMPTY_RESOURCE(), id, name, short_desc: base.short_desc, long_desc: base.long_desc, brand: base.brand,
          media_url: row(c.key).image || base.media_url }
        const attrs = applyVariantAttrs(
          { ...buildResourceAttrs(r), ...(catalogCrc ? { [CRC_FIELD]: catalogCrc } : {}) },
          { family_id: base.family_id.trim(), is_default: !existingDefault && c.key === effectiveDefault, values: c.values })
        const resource = {
          id,
          descriptor: { name, shortDesc: base.short_desc, longDesc: base.long_desc, mediaFile: productMediaFiles(r) },
          resourceAttributes: attrs,
        }
        // The product and its offer in one call (one transaction).
        const offer = buildOfferPayload({ ...off, id: `offer-${id}`, name, resource_ids: id, price: row(c.key).price })
        await apiFetch(`/catalogs/${catalogId}/products`, { method: 'POST', body: JSON.stringify({ resource, offer }) })
        created.push(id)
      }
      const picked = kept.find(c => c.key === effectiveDefault)
      if (existingDefault && picked) {
        await apiFetch(`/catalogs/${catalogId}/variant-default`, { method: 'POST', body: JSON.stringify({ resourceId: skuId(picked) }) })
      }
      setDone(created)
      setTimeout(() => onNav('catalog_detail', { catalogId }), 1500)
    } catch (err) {
      setError(created.length
        ? t('{error} -- saved before it stopped: {list}', { error: err.message, list: created.join(', ') })
        : err.message)
    } finally {
      setSaving(false)
    }
  }

  if (done) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <CheckCircle2 size={48} className="text-emerald-400" />
        <p className="text-white text-lg font-semibold">{t('{n} versions saved', { n: done.length })}</p>
        <p className="text-slate-500 text-sm">{t('Back to the catalog — publish to send them')}</p>
      </div>
    )
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <button onClick={() => onNav('catalog_detail', { catalogId })} className="p-2 rounded-lg border border-white/[0.08] text-slate-400 hover:text-white transition-colors">
          <ArrowLeft size={16} />
        </button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-white tracking-tight">{t('Add Variant Family')}</h1>
          <p className="text-xs text-slate-500 mt-0.5">{t('One product in several versions (colour, size, storage, RAM), each with its own price.')}</p>
        </div>
      </div>

      {error && <ErrorBox message={error} />}

      <form onSubmit={handleSubmit} className="space-y-4">
        <Card className="p-4 sm:p-6">
          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold pb-3 border-b border-white/[0.06] mb-4">📦 {t('Product')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className={labelCls}>{t('Variant family ID')} *</label>
              <input className={inputCls} value={base.family_id} onChange={e => bSet('family_id', e.target.value)} placeholder="nusa-x1" required />
            </div>
            <div><label className={labelCls}>{t('Product name')} *</label>
              <input className={inputCls} value={base.name} onChange={e => bSet('name', e.target.value)} placeholder="Nusa X1" required />
            </div>
            <div><label className={labelCls}>{t('Brand')}</label>
              <input className={inputCls} value={base.brand} onChange={e => bSet('brand', e.target.value)} placeholder="Nusa" />
            </div>
            <div><label className={labelCls}>{t('Image URL')}</label>
              <input className={inputCls} value={base.media_url} onChange={e => bSet('media_url', e.target.value)} placeholder="https://…" />
            </div>
            <div className="col-span-full"><label className={labelCls}>{t('Short Description')}</label>
              <input className={inputCls} value={base.short_desc} onChange={e => bSet('short_desc', e.target.value)} />
            </div>
            <div className="col-span-full"><label className={labelCls}>{t('Long Description')}</label>
              <textarea className={inputCls} rows={2} value={base.long_desc} onChange={e => bSet('long_desc', e.target.value)} />
            </div>
          </div>
        </Card>

        <Card className="p-4 sm:p-6">
          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold pb-3 border-b border-white/[0.06] mb-4">🎨 {t('Options')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {VARIANT_AXES.map(a => (
              <div key={a.id}><label className={labelCls}>{t(a.label)}</label>
                <input className={inputCls} value={choices[a.id] || ''} onChange={e => setChoices(c => ({ ...c, [a.id]: e.target.value }))}
                  placeholder={`${a.placeholder}, …`} />
              </div>
            ))}
          </div>
          <p className="mt-2 text-[10px] text-slate-600">{t('Comma-separated choices; leave an option empty when the product has no such choice.')}</p>

          {combos.length > 0 && (
            <div className="mt-4 overflow-x-auto"><table className="w-full text-sm min-w-[520px]">
              <thead><tr className="border-b border-white/[0.06]">
                {['Sold', 'Version', 'Price', 'Image URL (optional)', 'Default'].map(h => (
                  <th key={h} className="px-2 py-2 text-left text-[10px] uppercase tracking-widest text-slate-500 font-semibold">{t(h)}</th>
                ))}
              </tr></thead>
              <tbody>
                {combos.map(c => {
                  const r = row(c.key)
                  return (
                    <tr key={c.key} className={`border-b border-white/[0.04] ${r.include ? '' : 'opacity-40'}`}>
                      <td className="px-2 py-2"><input type="checkbox" className="accent-blue-500" checked={r.include} onChange={e => setRow(c.key, { include: e.target.checked })} /></td>
                      <td className="px-2 py-2"><p className="text-slate-200">{variantLabel(c.values)}</p><p className="text-[10px] font-mono text-slate-600">{skuId(c)}</p></td>
                      <td className="px-2 py-2 w-36"><input className={inputCls} type="number" min="0" step="0.01" disabled={!r.include} value={r.price} onChange={e => setRow(c.key, { price: e.target.value })} placeholder="3499000" /></td>
                      <td className="px-2 py-2"><input className={inputCls} disabled={!r.include} value={r.image} onChange={e => setRow(c.key, { image: e.target.value })} placeholder={t('Same as product')} /></td>
                      <td className="px-2 py-2 text-center"><input type="radio" name="variant-default" className="accent-blue-500" disabled={!r.include}
                        checked={c.key === effectiveDefault} onChange={() => setDefaultKey(c.key)} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {existingDefault && (
              <label className="mt-3 flex items-center gap-2 text-xs text-slate-300">
                <input type="radio" name="variant-default" className="accent-blue-500" checked={!effectiveDefault} onChange={() => setDefaultKey('')} />
                {t('Keep the current default: {name}', { name: existingDefault.name || existingDefault.id })}
              </label>
            )}
            </div>
          )}
        </Card>

        <Card className="p-4 sm:p-6">
          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold pb-3 border-b border-white/[0.06] mb-4">🏷️ {t('Offer terms (all versions)')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className={labelCls}>{t('Currency')}</label>
              <select className={inputCls} value={off.currency} onChange={e => oSet('currency', e.target.value)}>
                {['IDR', 'INR', 'USD', 'EUR', 'SGD', 'MYR'].map(c => <option key={c} className="bg-slate-900">{c}</option>)}
              </select>
            </div>
            <OfferTaxFields offer={off} onChange={oSet} labelCls={labelCls} inputCls={inputCls} />
          </div>
          <button type="button" onClick={() => setOffOpen(o => ({ ...o, pol: !o.pol }))}
            className="mt-4 w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors pt-3 border-t border-white/[0.06]">
            <span>📋 {t('Payout & delivery')}</span>
            <ChevronRightIcon size={13} className={`transition-transform ${offOpen.pol ? 'rotate-90' : ''}`} />
          </button>
          {offOpen.pol && (
            <div className="mt-3 space-y-3">
              <SettlementTermsFields offer={off} onChange={oSet} labelCls={labelCls} inputCls={inputCls} />
              <DeliveryFeeField offer={off} onChange={oSet} labelCls={labelCls} inputCls={inputCls} />
              <PromotionFields offer={off} onChange={oSet} labelCls={labelCls} inputCls={inputCls} />
            </div>
          )}
          <p className="mt-3 text-[10px] text-slate-600">{t('Return, cancellation and other terms use the usual defaults; edit any version\'s offer afterwards to change them.')}</p>
        </Card>

        <div className="flex flex-col sm:flex-row gap-3">
          <button type="button" onClick={() => onNav('catalog_detail', { catalogId })}
            className="px-5 py-3 rounded-xl text-sm font-semibold border border-white/[0.10] text-slate-400 hover:text-white transition-colors text-center">
            {t('Cancel')}
          </button>
          <button type="submit" disabled={saving || !kept.length}
            className="flex-1 px-5 py-3 rounded-xl text-sm font-semibold text-white shadow-lg transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2"
            style={{ background: BRAND }}>
            {saving ? <><RefreshCw size={14} className="animate-spin" /> {t('Saving…')}</> : <><Plus size={14} /> {t('Save {n} versions', { n: kept.length })}</>}
          </button>
        </div>
      </form>
    </div>
  )
}

// ── Add Offer Page (standalone) ───────────────────────────────────────────

// The offer form's fields as the offer body for POST/PUT /catalogs/:id/offers.
function buildOfferPayload(off) {
  const offerAttrs = buildOfferAttrs(off)
  const resourceIds = off.resource_ids.split(',').map(s => s.trim()).filter(Boolean)
  return {
    id: off.id,
    descriptor: { name: off.name, shortDesc: off.short_desc },
    resourceIds,
    ...(off.validity_start && off.validity_end ? {
      validity: { startDate: new Date(off.validity_start).toISOString(), endDate: new Date(off.validity_end).toISOString() }
    } : {}),
    ...(offerAttrs ? { offerAttributes: offerAttrs } : {}),
    ...(off.price ? {
      considerations: [{
        id: `${off.id}-price`,
        status: { code: 'ACTIVE', name: 'ACTIVE' },
        considerationAttributes: {
          '@context': 'https://schema.ion.id/release2/schema/extension/trade/TradeConsideration/v1/context.jsonld',
          '@type': 'ion:IONTradeConsideration',
          currency: off.currency,
          ...buildPriceBreakup(off),
          ...(buildBuyerFinderFee(off) ? { buyerFinderFee: buildBuyerFinderFee(off) } : {}),
          ...(buildDeliveryFee(off) ? { deliveryFee: buildDeliveryFee(off) } : {}),
          paymentMethods: off.cod_available ? ['PREPAID', 'COD', 'DIGITAL_WALLET'] : ['PREPAID', 'DIGITAL_WALLET'],
        },
      }],
    } : {}),
  }
}

function AddOfferPage({ onNav, catalogId, preselectedResourceId, editOfferId }) {
  const { t } = useI18n()
  const [off, setOff] = useState(() => ({
    ...EMPTY_OFFER(),
    resource_ids: preselectedResourceId || '',
  }))
  const [offOpen, setOffOpen] = useState({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(false)

  const oSet = (k, v) => setOff(o => ({ ...o, [k]: v }))
  const editing = !!editOfferId
  const [loadingItem, setLoadingItem] = useState(editing)

  // Edit mode: load the stored offer (with its price) into the form.
  useEffect(() => {
    if (!editing) return
    apiFetch(`/catalogs/${catalogId}/offers/${encodeURIComponent(editOfferId)}`)
      .then(d => setOff(offerToForm(d.offer)))
      .catch(e => setError(e.message))
      .finally(() => setLoadingItem(false))
  }, [editing, catalogId, editOfferId])

  const handleAutoFill = () => {
    const seed = PRODUCT_AUTOFILL_POOL[_productFillIdx % PRODUCT_AUTOFILL_POOL.length]
    _productFillIdx++
    const uid = id => `${id}-${Date.now().toString(36)}`
    setOff({
      ...EMPTY_OFFER(), ...seed.off, ...sampleValidity(), id: uid(seed.off.id),
      resource_ids: preselectedResourceId || ''
    })
    setOffOpen({}); setError(null)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!off.id || !off.name) { setError(t('Offer ID and Name are required.')); return }
    setLoading(true); setError(null)

    const payload = buildOfferPayload(off)

    try {
      if (editing) {
        await apiFetch(`/catalogs/${catalogId}/offers/${encodeURIComponent(editOfferId)}`, { method: 'PUT', body: JSON.stringify(payload) })
      } else {
        await apiFetch(`/catalogs/${catalogId}/offers`, { method: 'POST', body: JSON.stringify(payload) })
      }
      setSuccess(true)
      setTimeout(() => onNav('catalog_detail', { catalogId }), 1200)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (success) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <CheckCircle2 size={48} className="text-emerald-400" />
        <p className="text-white text-lg font-semibold">{editing ? t('Offer updated!') : t('Offer added!')}</p>
        <p className="text-slate-500 text-sm">{t('Redirecting to catalog…')}</p>
      </div>
    )
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-center gap-3">
        <button onClick={() => onNav('catalog_detail', { catalogId })} className="p-2 rounded-lg border border-white/[0.08] text-slate-400 hover:text-white transition-colors">
          <ArrowLeft size={16} />
        </button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-white tracking-tight">{editing ? t('Edit Offer') : t('Add Offer')}</h1>
          <p className="text-xs text-slate-500 font-mono mt-0.5">{t('catalog: {id}', { id: catalogId })}</p>
        </div>
        {!editing && (
          <button type="button" data-tour="offer-autofill" onClick={handleAutoFill}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border border-purple-500/30 text-purple-400 hover:bg-purple-500/10 transition-colors">
            <Wand2 size={13} /> {t('Auto-fill')}
          </button>
        )}
      </div>

      {error && <ErrorBox message={error} />}
      {loadingItem && <LoadingSpinner label={t('Loading offer…')} />}

      <form onSubmit={handleSubmit} className={`space-y-4 ${loadingItem ? 'hidden' : ''}`}>
        <Card className="p-4 sm:p-6">
          <p className="text-xs uppercase tracking-widest text-slate-500 font-bold pb-3 border-b border-white/[0.06] mb-4">🏷️ {t('Offer Details')}</p>
          <OfferForm off={off} oSet={oSet} offOpen={offOpen} setOffOpen={setOffOpen}
            catalogId={catalogId} showResourcePicker={!preselectedResourceId} lockId={editing} />
        </Card>

        <div className="flex flex-col sm:flex-row gap-3">
          <button type="button" onClick={() => onNav('catalog_detail', { catalogId })}
            className="px-5 py-3 rounded-xl text-sm font-semibold border border-white/[0.10] text-slate-400 hover:text-white transition-colors text-center">
            {t('Cancel')}
          </button>
          <button type="submit" data-tour="offer-submit" disabled={loading}
            className="flex-1 px-5 py-3 rounded-xl text-sm font-semibold text-white shadow-lg transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2"
            style={{ background: BRAND }}>
            {loading ? <><RefreshCw size={14} className="animate-spin" /> {editing ? t('Saving…') : t('Adding…')}</> : editing ? <><Check size={14} /> {t('Save Changes')}</> : <><Tag size={14} /> {t('Add Offer to Catalog')}</>}
          </button>
        </div>
      </form>
    </div>
  )
}

// ─── QR Packets ───────────────────────────────────────────────────────────────
// A QR packet is a printed QR code that opens a short list of the seller's
// products in any buyer app on the ION network. ION's QR service keeps the
// packets; this BPP creates and manages them (/api/v1/qr, internal/qrsvc).

const QR_FORMATS = [
  ['GENERAL', 'General'],
  ['KOS_KOSAN', 'Boarding house (kos)'],
  ['CAFE_TO_HOME', 'Café to home'],
  ['APARTMENT_LOBBY', 'Apartment lobby'],
  ['WARUNG_B2B', 'Warung (B2B)'],
  ['CATALOG_WALL', 'Catalog wall'],
]

const QR_ERRORS = {
  VERSION_CONFLICT: 'This packet was changed elsewhere. Refresh and try again.',
  PACKET_ACTIVE: 'Pause or retire the packet before deleting it.',
  PACKET_RETIRED: 'A retired packet can’t be changed.',
  INVALID_STATUS_TRANSITION: 'The packet’s status doesn’t allow this.',
  QR_SERVICE_UNREACHABLE: 'The QR service can’t be reached. Try again shortly.',
  QR_NOT_CONFIGURED: 'QR packets aren’t set up for this seller app.',
}

// qrError turns a failed /qr call (apiFetch's Error carries the JSON body
// {error, code}) into a message.
function qrError(e, t) {
  try {
    const b = JSON.parse(e.message)
    if (QR_ERRORS[b.code]) return t(QR_ERRORS[b.code])
    return b.code && b.error && b.error !== b.code ? `${b.error} (${b.code})` : (b.error || b.code || e.message)
  } catch { return e.message }
}

const pickKey = p => `${p.catalog_id}|${p.resource_id}`

function QrThumb({ url }) {
  const [failed, setFailed] = useState(false)
  if (!url || failed) {
    return <div className="h-10 w-10 shrink-0 rounded-lg border border-dashed border-white/[0.10] flex items-center justify-center text-slate-600"><Package size={14} /></div>
  }
  return <img src={url} alt="" onError={() => setFailed(true)} className="h-10 w-10 shrink-0 rounded-lg object-cover border border-white/[0.08]" />
}

function QrPacketsPage() {
  const { t } = useI18n()
  const { data, loading, error, reload } = useApi('/qr/packets')
  const [editing, setEditing] = useState(null) // null | 'new' | packet id
  const [qrOf, setQrOf] = useState(null)
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const items = data?.items || []

  const act = async (p, action) => {
    if (action === 'retire' && !window.confirm(t('Retire “{title}” for good? Its QR code will stop taking orders.', { title: p.title }))) return
    if (action === 'delete' && !window.confirm(t('Delete “{title}”? This can’t be undone.', { title: p.title }))) return
    setBusy(p.id); setActionError(null)
    try {
      if (action === 'delete') await apiFetch(`/qr/packets/${p.id}?version=${p.version}`, { method: 'DELETE' })
      else await apiFetch(`/qr/packets/${p.id}/${action}`, { method: 'POST', body: JSON.stringify({ version: p.version }) })
      await reload()
    } catch (e) { setActionError(qrError(e, t)) }
    finally { setBusy(null) }
  }

  if (editing) {
    return <QrPacketEditor id={editing === 'new' ? null : editing} onDone={() => { setEditing(null); reload() }} />
  }

  const btn = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors disabled:opacity-40'
  const plain = `${btn} border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20`
  return (
    <div>
      <PageHeader title={t('QR Packets')} subtitle={t('Printed QR codes that open your products in any buyer app')}
        action={
          <div className="flex gap-2 shrink-0">
            <button onClick={reload} className="whitespace-nowrap flex items-center gap-2 text-xs font-semibold px-4 py-2 rounded-xl text-slate-300 border border-white/10 hover:border-white/20 transition-all"><RefreshCw size={13} /> {t('Refresh')}</button>
            <button onClick={() => setEditing('new')} className="whitespace-nowrap flex items-center gap-2 text-xs font-semibold px-4 py-2 rounded-xl text-white transition-all" style={{ background: BRAND }}><Plus size={13} /> {t('New packet')}</button>
          </div>
        } />

      {(error || actionError) && <div className="mb-4"><ErrorBox message={actionError || qrError(new Error(error), t)} onRetry={actionError ? null : reload} /></div>}

      <Card>
        {loading ? <LoadingSpinner label={t('Loading packets…')} /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  {['Packet', 'Status', 'Placed at', 'Updated', 'Actions'].map(h => (
                    <th key={h} className="px-5 py-3 text-left text-[10px] font-bold uppercase tracking-widest text-slate-500">{t(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map(p => {
                  const s = p.status
                  const format = QR_FORMATS.find(([v]) => v === p.format_type)?.[1] || p.format_type
                  return (
                    <tr key={p.id} className="border-b border-white/[0.04] hover:bg-white/[0.02] transition-colors">
                      <td className="px-5 py-3">
                        <p className="text-slate-200 font-semibold">{p.title}</p>
                        <p className="font-mono text-[10px] text-slate-500 mt-0.5">{p.id}</p>
                      </td>
                      <td className="px-5 py-3"><StatusBadge status={s} /></td>
                      <td className="px-5 py-3 text-slate-400">{t(format)}</td>
                      <td className="px-5 py-3 text-slate-500">{fmtDateShort(p.updated_at)}</td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button onClick={() => setQrOf(p)} className={plain}><QrCode size={12} /> {t('QR code')}</button>
                          {s !== 'RETIRED' && <button disabled={busy === p.id} onClick={() => setEditing(p.id)} className={plain}><Pencil size={12} /> {t('Edit')}</button>}
                          {(s === 'DRAFT' || s === 'PAUSED') && <button disabled={busy === p.id} onClick={() => act(p, 'publish')} className={`${btn} border-emerald-500/25 text-emerald-400 hover:bg-emerald-500/10`}><PlayCircle size={12} /> {t('Publish')}</button>}
                          {s === 'ACTIVE' && <button disabled={busy === p.id} onClick={() => act(p, 'pause')} className={`${btn} border-amber-500/25 text-amber-400 hover:bg-amber-500/10`}><PauseCircle size={12} /> {t('Pause')}</button>}
                          {s !== 'RETIRED' && <button disabled={busy === p.id} onClick={() => act(p, 'retire')} className={plain}><Ban size={12} /> {t('Retire')}</button>}
                          {s !== 'ACTIVE' && <button disabled={busy === p.id} onClick={() => act(p, 'delete')} className={`${btn} border-red-500/25 text-red-400 hover:bg-red-500/10`}><Trash2 size={12} /> {t('Delete')}</button>}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {!items.length && (
                  <tr><td colSpan={5} className="px-5 py-12 text-center text-slate-500">{t('No QR packets yet')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {qrOf && <QrImageModal packet={qrOf} onClose={() => setQrOf(null)} />}
    </div>
  )
}

function QrPacketEditor({ id, onDone }) {
  const { t } = useI18n()
  const [form, setForm] = useState({ title: '', format_type: 'GENERAL', allow_node_as_delivery: true, radius_km: 3, min_basket_value: 0 })
  const [picked, setPicked] = useState([])
  const [version, setVersion] = useState(null)
  const [loadingPacket, setLoadingPacket] = useState(!!id)
  const [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)
  const { data: productData, loading: loadingProducts, error: productError } = useApi('/qr/products')

  useEffect(() => {
    if (!id) return
    apiFetch(`/qr/packets/${id}`).then(p => {
      setForm({
        title: p.title, format_type: p.format_type || 'GENERAL', allow_node_as_delivery: p.allow_node_as_delivery,
        radius_km: p.radius_meters / 1000, min_basket_value: p.min_basket_value,
      })
      setPicked(p.items || [])
      setVersion(p.version)
    }).catch(e => setErr(qrError(e, t))).finally(() => setLoadingPacket(false))
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  const products = productData?.items || []
  const q = search.trim().toLowerCase()
  const shown = q ? products.filter(p => `${p.name} ${p.resource_id} ${p.catalog_name}`.toLowerCase().includes(q)) : products
  const pickedKeys = new Set(picked.map(pickKey))
  const toggle = p => setPicked(list => pickedKeys.has(pickKey(p))
    ? list.filter(x => pickKey(x) !== pickKey(p))
    : list.length >= 50 ? list : [...list, { catalog_id: p.catalog_id, resource_id: p.resource_id, name: p.name, image_url: p.image_url }])
  const move = (i, d) => setPicked(list => {
    const next = [...list]; const j = i + d
    if (j < 0 || j >= next.length) return list
    ;[next[i], next[j]] = [next[j], next[i]]
    return next
  })
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  // The range is typed in km and sent in meters (radius_meters), 0.1 to 1,000 km.
  const radiusMeters = String(form.radius_km).trim() === '' ? NaN : Math.round(Number(form.radius_km) * 1000)
  const radiusOk = Number.isFinite(radiusMeters) && radiusMeters >= 100 && radiusMeters <= 1000000

  const save = async () => {
    setSaving(true); setErr(null)
    const { radius_km: _km, ...rest } = form
    const body = {
      ...rest,
      radius_meters: radiusMeters,
      min_basket_value: Number(form.min_basket_value) || 0,
      items: picked.map(({ catalog_id, resource_id }) => ({ catalog_id, resource_id })),
    }
    try {
      if (id) await apiFetch(`/qr/packets/${id}`, { method: 'PUT', body: JSON.stringify({ ...body, version }) })
      else await apiFetch('/qr/packets', { method: 'POST', body: JSON.stringify(body) })
      onDone()
    } catch (e) { setErr(qrError(e, t)) }
    finally { setSaving(false) }
  }

  const labelCls = 'block text-xs font-semibold text-slate-400 mb-1.5'
  const inputCls = 'w-full bg-slate-900 border border-white/[0.08] rounded-xl px-3.5 py-2.5 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500/40 focus:bg-slate-800 transition-all'
  const canSave = form.title.trim() && picked.length > 0 && radiusOk && !saving && !loadingPacket

  return (
    <div>
      <PageHeader breadcrumb={t('QR Packets')} title={id ? t('Edit packet') : t('New packet')}
        subtitle={id ? null : t('Saved as a draft. Publish it when it’s ready.')}
        action={
          <div className="flex gap-2 shrink-0">
            <button onClick={onDone} className="whitespace-nowrap flex items-center gap-2 text-xs font-semibold px-4 py-2 rounded-xl text-slate-300 border border-white/10 hover:border-white/20 transition-all"><ArrowLeft size={13} /> {t('Cancel')}</button>
            <button disabled={!canSave} onClick={save} className="whitespace-nowrap flex items-center gap-2 text-xs font-semibold px-4 py-2 rounded-xl text-white transition-all disabled:opacity-40" style={{ background: BRAND }}><Check size={13} /> {saving ? t('Saving…') : t('Save')}</button>
          </div>
        } />

      {err && <div className="mb-4"><ErrorBox message={err} /></div>}

      {loadingPacket ? <LoadingSpinner label={t('Loading packet…')} /> : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-6">
            <Card className="p-5 space-y-4">
              <SectionTitle>{t('Settings')}</SectionTitle>
              <div>
                <label className={labelCls}>{t('Title')}</label>
                <input className={inputCls} maxLength={120} value={form.title} onChange={e => set('title', e.target.value)} placeholder={t('e.g. Kos Melati - Night snacks')} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>{t('Placed at')}</label>
                  <select className={inputCls} value={form.format_type} onChange={e => set('format_type', e.target.value)}>
                    {QR_FORMATS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>{t('Delivery range (km)')}</label>
                  <input type="number" inputMode="decimal" min={0.1} max={1000} step={0.1} aria-invalid={!radiusOk} className={inputCls} value={form.radius_km} onChange={e => set('radius_km', e.target.value)} />
                  {!radiusOk && <p className="mt-1 text-xs text-red-400">{t('Enter 0.1 to 1,000 km')}</p>}
                </div>
                <div>
                  <label className={labelCls}>{t('Minimum order (IDR)')}</label>
                  <input type="number" min={0} step={1000} className={inputCls} value={form.min_basket_value} onChange={e => set('min_basket_value', e.target.value)} />
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-300 sm:mt-6">
                  <input type="checkbox" checked={form.allow_node_as_delivery} onChange={e => set('allow_node_as_delivery', e.target.checked)} />
                  {t('Offer delivery (self pickup is always offered)')}
                </label>
              </div>
            </Card>

            <Card className="p-5">
              <SectionTitle>{t('Products in this packet ({n}/50)', { n: picked.length })}</SectionTitle>
              {!picked.length && <p className="text-xs text-slate-500">{t('Pick products from your catalogs.')}</p>}
              <div className="space-y-2">
                {picked.map((p, i) => (
                  <div key={pickKey(p)} className="flex items-center gap-3 rounded-xl border border-white/[0.06] px-3 py-2">
                    <QrThumb url={p.image_url} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-slate-200 truncate">{p.name}</p>
                      <p className="font-mono text-[10px] text-slate-500 truncate">{p.catalog_id} / {p.resource_id}</p>
                    </div>
                    <button onClick={() => move(i, -1)} disabled={i === 0} className="p-1 text-slate-500 hover:text-white disabled:opacity-30" aria-label={t('Move up')}><ArrowUp size={14} /></button>
                    <button onClick={() => move(i, 1)} disabled={i === picked.length - 1} className="p-1 text-slate-500 hover:text-white disabled:opacity-30" aria-label={t('Move down')}><ArrowDown size={14} /></button>
                    <button onClick={() => setPicked(list => list.filter((_, j) => j !== i))} className="p-1 text-slate-500 hover:text-red-400" aria-label={t('Remove')}><X size={14} /></button>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card className="p-5">
            <SectionTitle>{t('Your products')}</SectionTitle>
            <div className="relative mb-3">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input className={`${inputCls} pl-9`} value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Search products…')} />
            </div>
            {productError && <ErrorBox message={qrError(new Error(productError), t)} />}
            {loadingProducts ? <LoadingSpinner /> : (
              <div className="space-y-1 max-h-[60vh] overflow-y-auto">
                {shown.map(p => {
                  const on = pickedKeys.has(pickKey(p))
                  return (
                    <label key={pickKey(p)} className={`flex items-center gap-3 rounded-xl px-3 py-2 cursor-pointer transition-colors ${on ? 'bg-cyan-500/10' : 'hover:bg-white/[0.03]'}`}>
                      <input type="checkbox" checked={on} onChange={() => toggle(p)} disabled={!on && picked.length >= 50} />
                      <QrThumb url={p.image_url} />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-slate-200 truncate">{p.name}</p>
                        <p className="text-[10px] text-slate-500 truncate">
                          {p.catalog_name}
                          {!p.published && <span className="ml-2 text-amber-400">{t('not published')}</span>}
                        </p>
                      </div>
                    </label>
                  )
                })}
                {!shown.length && <p className="text-xs text-slate-500 py-6 text-center">{t('No products found')}</p>}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}

function QrImageModal({ packet, onClose }) {
  const { t } = useI18n()
  const [img, setImg] = useState(null)
  const [err, setErr] = useState(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    apiFetch(`/qr/packets/${packet.id}/image?format=png&size=1024`).then(setImg).catch(e => setErr(qrError(e, t)))
  }, [packet.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [onClose])

  const download = async format => {
    try {
      const d = format === 'png' ? img : await apiFetch(`/qr/packets/${packet.id}/image?format=svg`)
      const a = document.createElement('a')
      a.href = `data:${d.content_type};base64,${d.image_base64}`
      a.download = `qr-${packet.id}.${format}`
      a.click()
    } catch (e) { setErr(qrError(e, t)) }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(packet.deep_link_url); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* clipboard unavailable */ }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div role="presentation" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl border border-white/[0.08] bg-slate-900 shadow-2xl p-5">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">{packet.title}</p>
            <p className="text-[11px] font-mono text-slate-500 mt-0.5">{packet.id}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white" aria-label={t('Close')}><X size={16} /></button>
        </div>
        {err && <ErrorBox message={err} />}
        {!img && !err && <LoadingSpinner />}
        {img && <img src={`data:${img.content_type};base64,${img.image_base64}`} alt={t('QR code')} className="w-full rounded-xl bg-white p-3" />}
        {packet.status !== 'ACTIVE' && <p className="mt-3 text-xs text-amber-400">{t('This packet isn’t taking orders until it’s published.')}</p>}
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-white/[0.08] px-3 py-2">
          <span className="flex-1 min-w-0 truncate font-mono text-[11px] text-slate-400">{packet.deep_link_url}</span>
          <button onClick={copy} className="shrink-0 text-slate-400 hover:text-white" aria-label={t('Copy link')}>{copied ? <Check size={13} /> : <Copy size={13} />}</button>
        </div>
        <div className="mt-4 flex gap-2">
          <button disabled={!img} onClick={() => download('png')} className="flex-1 flex items-center justify-center gap-2 text-xs font-semibold px-4 py-2 rounded-xl text-white disabled:opacity-40" style={{ background: BRAND }}><Download size={13} /> PNG</button>
          <button disabled={!img} onClick={() => download('svg')} className="flex-1 flex items-center justify-center gap-2 text-xs font-semibold px-4 py-2 rounded-xl text-slate-300 border border-white/10 hover:border-white/20 disabled:opacity-40"><Download size={13} /> SVG</button>
        </div>
      </div>
    </div>
  )
}

// ─── App shell ────────────────────────────────────────────────────────────────

const PAGES = {
  overview: OverviewPage,
  orders: OrdersPage,
  inventory: InventoryPage,
  catalogs: CatalogsPage,
  create_catalog: CreateCatalogPage,
  catalog_detail: CatalogDetailPage,
  add_product: AddProductPage,
  add_offer: AddOfferPage,
  edit_product: AddProductPage,
  add_family: VariantFamilyPage,
  edit_offer: AddOfferPage,
  publish: PublishPage,
  messages: MessagesPage,
  reconciliation: ReconciliationPage,
  support: SupportPage,
  ratings: RatingsPage,
  qr: QrPacketsPage,
}

export default function App() {
  const { t, chosen: langChosen } = useI18n()
  const [page, setPage] = useState('overview')
  const [navExtra, setNavExtra] = useState({})
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [authReady, setAuthReady] = useState(false)
  const Page = PAGES[page] || OverviewPage

  const onNav = (target, extra = {}) => { setPage(target); setNavExtra(extra); setSidebarOpen(false) }

  // Guided tour: opens by itself on a seller's first visit, and from the
  // sidebar's "Take the tour" any time after.
  const [tourOpen, setTourOpen] = useState(false)
  const tourStepList = useMemo(() => tourSteps(t), [t])
  // First visit: the tour starts once a language has been picked.
  useEffect(() => {
    if (!authReady || !langChosen) return
    let done = false
    try { done = localStorage.getItem(TOUR_DONE_KEY) === '1' } catch { }
    if (!done) setTourOpen(true)
  }, [authReady, langChosen])
  const closeTour = useCallback(() => {
    setTourOpen(false)
    setSidebarOpen(false)
    try { localStorage.setItem(TOUR_DONE_KEY, '1') } catch { }
  }, [])
  // Each step opens its section; on small screens the sidebar (drawer) is
  // opened too so the highlighted menu item is visible.
  const onTourStep = useCallback(step => {
    if (step.page) { setPage(step.page); setNavExtra(step.extra || {}) }
    setSidebarOpen(window.innerWidth < 1024 && !!step.target && (step.target.startsWith('nav-') || step.target === 'tour-button'))
  }, [])

  // Gate on a token before rendering anything real. There's no login UI
  // here at all -- landing-page is the single entry point (see
  // src/auth.js); a visit with no token, ever, redirects there.
  useEffect(() => {
    if (window.location.pathname === `${basePath}logout`) {
      clearToken() // loaded in a hidden iframe from landing-page's logout button
      return
    }
    captureTokenFromUrl()
    if (!getToken()) {
      redirectToLogin()
      return
    }
    setAuthReady(true)
  }, [])

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center" style={{ background: '#080d1e' }}>
        <p className="text-slate-400 text-sm">{t('Redirecting to login…')}</p>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen" style={{ background: '#080d1e' }}>
      <Sidebar active={page} onNav={onNav} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onTour={() => setTourOpen(true)} />
      <Tour steps={tourStepList} open={tourOpen} onClose={closeTour} onStep={onTourStep} state={{ page }} />

      <main className="flex-1 lg:ml-64 min-h-screen overflow-y-auto">
        <div className="bg-orange-500 text-white text-xs sm:text-sm text-center py-1.5 px-4">
          {t('[FOR DEMO PURPOSE ONLY] - This is a sample application for reference and testing')}
        </div>

        {/* Mobile top bar */}
        <div className="lg:hidden sticky top-0 z-30 flex items-center gap-3 px-4 py-3 border-b border-white/[0.06]"
          style={{ background: '#0a0e1a' }}>
          <button onClick={() => setSidebarOpen(true)} aria-label={t('Open menu')} className="p-2 rounded-lg text-slate-400 hover:text-white transition-colors">
            <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <span className="text-sm font-semibold text-white">{t('BPP Admin')}</span>
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <LanguageToggle className="ml-auto" />
        </div>

        <div className="p-4 sm:p-6 lg:p-9">
          <AnimatePresence mode="wait">
            <motion.div key={page}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}>
              <Page onNav={onNav} {...navExtra} />
            </motion.div>
          </AnimatePresence>
        </div>
      </main>
    </div>
  )
}
