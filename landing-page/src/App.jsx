import { useEffect, useState } from 'react'
import { LogOut } from 'lucide-react'
import { config, basePath } from './config.js'
import { startLogin, handleCallback, getValidToken, getIdToken, clearToken, logout } from './oidc.js'

async function bootstrap(token, businessName) {
  const res = await fetch(`${config.bppApiUrl}/api/v1/auth/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(businessName ? { businessName } : {}),
  })
  if (res.status === 400) return { needsBusinessName: true }
  if (!res.ok) throw new Error(`bootstrap failed: ${res.status}`)
  return res.json()
}

// ?next=buyer: the buyer app sent a buyer here to log in at checkout (a QR
// buyer, see bap-frontend's App.jsx). Remembered across the Zitadel
// round-trip, then the buyer goes straight back, without the app picker.
// A QR buyer also brings packet_id, scan_id and cart (resource id:qty
// lines): they go back with the buyer, to the packet page, so the cart
// survives the login. Only the configured buyer app is ever the target.
const NEXT_KEY = 'landing.next'
const PACKET_ID_RE = /^[a-z0-9]{12,16}$/
const SCAN_ID_RE = /^[0-9a-fA-F-]{36}$/
const CART_RE = /^[A-Za-z0-9\-_.!~*'()%]+:[0-9]{1,3}(,[A-Za-z0-9\-_.!~*'()%]+:[0-9]{1,3})*$/
function rememberNext() {
  const q = new URLSearchParams(window.location.search)
  if (q.get('next') !== 'buyer') {
    sessionStorage.removeItem(NEXT_KEY)
    return
  }
  const next = { app: 'buyer' }
  const packetId = q.get('packet_id') || ''
  if (PACKET_ID_RE.test(packetId)) {
    next.packetId = packetId
    const scanId = q.get('scan_id') || ''
    const cart = q.get('cart') || ''
    if (SCAN_ID_RE.test(scanId)) next.scanId = scanId
    if (cart.length <= 4000 && CART_RE.test(cart)) next.cart = cart
  }
  sessionStorage.setItem(NEXT_KEY, JSON.stringify(next))
}
function takeNext() {
  const raw = sessionStorage.getItem(NEXT_KEY)
  sessionStorage.removeItem(NEXT_KEY)
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

// buyerReturnUrl opens the buyer app (base) with this login: on the QR
// packet page when the buyer came from one, otherwise on its home page.
function buyerReturnUrl(base, token, idToken, next) {
  if (!next.packetId) return appUrl(base, token, idToken)
  const q = new URLSearchParams({ packet_id: next.packetId })
  if (next.scanId) q.set('scan_id', next.scanId)
  if (next.cart) q.set('cart', next.cart)
  q.set('token', token)
  if (idToken) q.set('id_token', idToken)
  return `${base.replace(/\/+$/, '')}/packet?${q}`
}

// appUrl opens the buyer or seller app (base) with this login.
function appUrl(base, token, idToken, providerId) {
  const idTokenParam = idToken ? `&id_token=${encodeURIComponent(idToken)}` : ''
  const providerIdParam = providerId ? `&providerId=${encodeURIComponent(providerId)}` : ''
  return `${base}/?token=${encodeURIComponent(token)}${idTokenParam}${providerIdParam}`
}

function retry() {
  clearToken()
  window.location.href = basePath
}

export default function App() {
  const [state, setState] = useState('loading') // loading | needs-profile | ready | error
  const [errorMessage, setErrorMessage] = useState('')
  const [token, setToken] = useState(null)
  const [providerId, setProviderId] = useState(null)

  useEffect(() => {
    async function run() {
      try {
        if (window.location.pathname === `${basePath}logout`) {
          logout() // navigates away; nothing after this runs
          return
        }

        if (window.location.pathname === `${basePath}callback`) {
          await handleCallback()
          window.history.replaceState({}, '', basePath)
        } else {
          rememberNext()
        }

        const validToken = getValidToken()
        if (!validToken) {
          await startLogin() // redirects the browser away; nothing after this runs
          return
        }
        const next = takeNext()
        if (next?.app === 'buyer') {
          // A buyer needs no seller profile: back to the buyer app at once.
          window.location.replace(buyerReturnUrl(config.bapUrl, validToken, getIdToken(), next))
          return
        }
        setToken(validToken)

        const result = await bootstrap(validToken)
        if (result.needsBusinessName) {
          setState('needs-profile')
        } else {
          if (result.providerId) {
            setProviderId(result.providerId)
          }
          setState('ready')
        }
      } catch (err) {
        console.error(err)
        setErrorMessage(err.message || String(err))
        setState('error')
      }
    }
    run().catch((err) => {
      console.error(err)
      setErrorMessage(err.message || String(err))
      setState('error')
    })
  }, [])

  async function handleProfileSubmit(businessName) {
    try {
      const result = await bootstrap(token, businessName)
      if (result.providerId) {
        setProviderId(result.providerId)
      }
      setState('ready')
    } catch (err) {
      console.error(err)
      setErrorMessage(err.message || String(err))
      setState('error')
    }
  }

  if (state === 'loading') return <CenteredMessage text="Loading..." />
  if (state === 'error') {
    return (
      <CenteredMessage text={`Something went wrong: ${errorMessage}`}>
        <button onClick={retry} className="pill ghost mt-4">
          Try again
        </button>
      </CenteredMessage>
    )
  }
  if (state === 'needs-profile') {
    return <SellerProfileForm onSubmit={handleProfileSubmit} />
  }

  return <Landing token={token} providerId={providerId} />
}

function CenteredMessage({ text, children }) {
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="text-center text-slate-300">
        <p>{text}</p>
        {children}
      </div>
    </div>
  )
}

function SellerProfileForm({ onSubmit }) {
  const [businessName, setBusinessName] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    if (!businessName.trim()) return
    setSubmitting(true)
    await onSubmit(businessName.trim())
    setSubmitting(false)
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <form onSubmit={handleSubmit} className="w-full max-w-sm text-center">
        <h1 className="text-2xl font-bold tracking-tight text-white mb-2">Set up your seller profile</h1>
        <p className="text-slate-400 text-sm mb-6">
          One more step — what's your business called?
        </p>
        <input
          autoFocus
          value={businessName}
          onChange={(e) => setBusinessName(e.target.value)}
          placeholder="Business name"
          className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-white placeholder:text-slate-500 outline-none focus:border-white/20 mb-4"
        />
        <button
          type="submit"
          disabled={submitting || !businessName.trim()}
          className="pill primary w-full"
        >
          {submitting ? 'Saving…' : 'Continue'}
        </button>
      </form>
    </div>
  )
}

// profileName reads the signed-in user's name or email from the id_token,
// for display only.
function profileName(idToken) {
  if (!idToken) return ''
  try {
    const bin = atob(idToken.split('.')[1].replaceAll('-', '+').replaceAll('_', '/'))
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))))
    return claims.name || claims.email || ''
  } catch {
    return ''
  }
}

function Landing({ token, providerId }) {
  // Forwarded so bap-frontend/bpp-frontend can decode profile claims
  // (name/email) locally -- see their own auth.js/UserProfileMenu.jsx.
  const idToken = getIdToken()
  const name = profileName(idToken)
  const buyerUrl = appUrl(config.bapUrl, token, idToken, providerId)
  const sellerUrl = appUrl(config.bppUrl, token, idToken, providerId)
  return (
    <div className="relative min-h-screen flex flex-col">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#080d1e]/85 backdrop-blur-lg">
        <div className="flex h-[72px] items-center gap-x-8 px-6 md:px-10">
          <span className="flex shrink-0 items-center gap-3.5">
            <span className="text-2xl font-extrabold tracking-[-0.04em] text-white" style={{ fontFamily: 'Inter, sans-serif' }}>ION</span>
            <span className="border-l border-white/10 pl-3.5 text-xs font-bold uppercase tracking-[0.1em] text-slate-400">Reference App</span>
          </span>
          <div className="ml-auto flex items-center gap-3">
            {name && <span className="hidden max-w-[14rem] truncate pr-2 text-sm text-slate-400 lg:inline">{name}</span>}
            <button onClick={logout} className="pill logout" title="Log out">
              <LogOut size={15} /> Log out
            </button>
          </div>
        </div>
      </header>
      <main className="relative flex flex-1 items-center justify-center p-6 pb-20">
        <div className="max-w-4xl w-full text-center">
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight text-white" style={{ fontFamily: 'Inter, sans-serif', letterSpacing: '-0.035em' }}>
            ION <span className="font-normal text-slate-400">Reference App</span>
          </h1>
          <span className="inline-block mt-4 rounded-full bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-white">
            This is the reference app for ION network managed by remiges technologies pvt. ltd.
          </span>
          <p className="mx-auto mt-5 mb-10 max-w-xl text-base leading-relaxed text-slate-400">
            A working demo of the Beckn Protocol — a buyer app and a seller app that
            discover, quote, and transact with each other purely through an open
            network protocol.
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <a href={buyerUrl} className="entry">
              <span className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-emerald-400">
                Buyer app (BAP)
              </span>Enter as Buyer
            </a>
            <a href={sellerUrl} className="entry">
              <span className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-sky-400">
                Seller app (BPP)
              </span>Enter as Seller
            </a>
          </div>
        </div>
      </main>
    </div>
  )
}
