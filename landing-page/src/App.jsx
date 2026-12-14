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
        }

        const validToken = getValidToken()
        if (!validToken) {
          await startLogin() // redirects the browser away; nothing after this runs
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
      <div className="text-center text-grey">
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
        <h1 className="text-2xl font-bold tracking-tight text-navy mb-2">Set up your seller profile</h1>
        <p className="text-grey text-sm mb-6">
          One more step — what's your business called?
        </p>
        <input
          autoFocus
          value={businessName}
          onChange={(e) => setBusinessName(e.target.value)}
          placeholder="Business name"
          className="w-full rounded-xl border border-line bg-white px-4 py-3 text-ink placeholder:text-slate-400 outline-none focus:border-navy mb-4"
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
  const idTokenParam = idToken ? `&id_token=${encodeURIComponent(idToken)}` : ''
  const providerIdParam = providerId ? `&providerId=${encodeURIComponent(providerId)}` : ''
  const buyerUrl = `${config.bapUrl}/?token=${encodeURIComponent(token)}${idTokenParam}${providerIdParam}`
  const sellerUrl = `${config.bppUrl}/?token=${encodeURIComponent(token)}${idTokenParam}${providerIdParam}`
  // Oleh-oleh (QR packets) is its own app, outside the buyer app.
  const qrUrl = `${config.qrUrl}/?token=${encodeURIComponent(token)}${idTokenParam}`
  return (
    <div className="relative min-h-screen flex flex-col">
      <div aria-hidden className="dot-grid" />
      {/* Same header as oleh-oleh-frontend's Shell.jsx -- keep them in step. */}
      <header className="sticky top-0 z-40 border-b border-line bg-white/85 backdrop-blur-lg">
        <div className="flex h-[72px] items-center gap-x-8 px-6 md:px-10">
          <span className="flex shrink-0 items-center gap-3.5">
            <span className="text-2xl font-extrabold tracking-[-0.04em] text-navy" style={{ fontFamily: 'Inter, sans-serif' }}>ION</span>
            <span className="border-l border-line pl-3.5 text-xs font-bold uppercase tracking-[0.1em] text-accent">Reference App</span>
          </span>
          <div className="ml-auto flex items-center gap-3">
            {name && <span className="hidden max-w-[14rem] truncate pr-2 text-sm text-grey lg:inline">{name}</span>}
            <button onClick={logout} className="pill ghost" title="Log out">
              <LogOut size={15} /> Log out
            </button>
          </div>
        </div>
      </header>
      <main className="relative flex flex-1 items-center justify-center p-6 pb-20">
        <div className="max-w-4xl w-full text-center">
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight text-navy" style={{ fontFamily: 'Inter, sans-serif', letterSpacing: '-0.035em' }}>
            ION <span className="font-normal text-accent">Reference App</span>
          </h1>
          <span className="inline-block mt-4 rounded-full bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-white">
            This is the reference app for ION network managed by remiges technologies pvt. ltd.
          </span>
          <p className="mx-auto mt-5 mb-10 max-w-xl text-base leading-relaxed text-grey">
            A working demo of the Beckn Protocol — a buyer app and a seller app that
            discover, quote, and transact with each other purely through an open
            network protocol.
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <a href={buyerUrl} className="entry">
              <span className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-brand-dark">
                Buyer app (BAP)
              </span>Enter as Buyer
            </a>
            <a href={sellerUrl} className="entry">
              <span className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-sky-700">
                Seller app (BPP)
              </span>Enter as Seller
            </a>
            <a href={qrUrl} className="entry">
              <span className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-orange-600">
                Oleh-oleh (QR packets)
              </span>Enter Oleh-oleh
            </a>
          </div>
        </div>
      </main>
    </div>
  )
}
