// Consumes the access token landing-page hands off via a URL param (see
// landing-page/src/App.jsx's "Enter as Buyer" link) and stores it for
// this app's own use. There's no login UI here at all -- landing-page is
// the single entry point; a visit with no token, ever, redirects there.
const TOKEN_KEY = 'bap.accessToken'
const PROVIDER_ID_KEY = 'bap.providerId'
const ID_TOKEN_KEY = 'bap.idToken'

// Path this app is mounted at, with a trailing slash: '/' when served at a
// domain root, '/tsp/remiges/cn/' behind ion-landing-page's proxy. Derived
// from where the bundle itself was loaded from (<base>assets/index-*.js in a
// build, /src/auth.js under `npm run dev`), so no per-mount config needed.
// Resolved through a variable on purpose: Vite rewrites the literal
// `new URL('<path>', import.meta.url)` form as a static asset reference,
// and under `npm run dev` that turned '..' into '/@fs/<abs path to this
// app>' (no trailing slash), so every API call went to a broken
// '/@fs/.../<app>api/v1/...' path. Via a variable it stays a plain runtime
// resolution -- the same result a production build gets.
const moduleUrl = import.meta.url
export const basePath = new URL('..', moduleUrl).pathname

// Reads ?token= from the URL (if present), stores it, and strips it from
// the URL bar via history.replaceState so it doesn't linger in the
// address bar or browser history.
export function captureTokenFromUrl() {
  const params = new URLSearchParams(window.location.search)
  const token = params.get('token')
  const providerId = params.get('providerId')
  const idToken = params.get('id_token')
  if (token) {
    localStorage.setItem(TOKEN_KEY, token)
    params.delete('token')
  }
  if (providerId) {
    localStorage.setItem(PROVIDER_ID_KEY, providerId)
    params.delete('providerId')
  }
  if (idToken) {
    localStorage.setItem(ID_TOKEN_KEY, idToken)
    params.delete('id_token')
  }
  const query = params.toString()
  const newUrl = window.location.pathname + (query ? `?${query}` : '') + window.location.hash
  window.history.replaceState({}, '', newUrl)
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY)
}

export function getProviderId() {
  return localStorage.getItem(PROVIDER_ID_KEY)
}

// Used only to decode profile claims (name/email) for UserProfileMenu --
// never sent anywhere, never used for authorization (that's getToken()'s job).
export function getIdToken() {
  return localStorage.getItem(ID_TOKEN_KEY)
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(PROVIDER_ID_KEY)
  localStorage.removeItem(ID_TOKEN_KEY)
}

// landingPageUrl is landing-page's address. With LAN_LOGIN_PORT set (local
// phone login, see scripts/lan-login.ps1) and this app opened on the PC's
// LAN address, a localhost landing-page address is moved to that same LAN
// address: on a phone, localhost is the phone itself.
function landingPageUrl() {
  const base = window.__env__?.LANDING_PAGE_URL || import.meta.env.VITE_LANDING_PAGE_URL || 'http://localhost:3002'
  const isLocal = host => host === 'localhost' || host === '127.0.0.1'
  if (!window.__env__?.LAN_LOGIN_PORT || isLocal(window.location.hostname)) return base
  const url = new URL(base)
  if (!isLocal(url.hostname)) return base
  url.hostname = window.location.hostname
  return base.endsWith('/') ? url.href : url.href.replace(/\/$/, '')
}

// redirectToLogin sends the browser to landing-page's login. next 'buyer'
// asks landing-page to come straight back to this app afterwards, without
// its app picker (a QR buyer checking out, see App.jsx).
// packet ({id, scanId, cart}) is the QR packet a guest is checking out
// from: landing-page sends the buyer back to it after the login, with the
// cart (resource id and quantity pairs, see App.jsx's packetCartParam), so
// the cart survives even when this app's address differs from the one
// landing-page returns to.
export function redirectToLogin({ next, packet } = {}) {
  const url = landingPageUrl()
  const params = new URLSearchParams()
  // Pass on the chosen language (see i18n.jsx) so the login page matches it.
  const lang = localStorage.getItem('lang')
  if (lang) params.set('lang', lang)
  if (next) params.set('next', next)
  if (packet?.id) {
    params.set('packet_id', packet.id)
    if (packet.scanId) params.set('scan_id', packet.scanId)
    if (packet.cart) params.set('cart', packet.cart)
  }
  const query = params.toString()
  window.location.href = query ? `${url}?${query}` : url
}

// This app never talks to Zitadel directly (it only decodes the id_token
// locally for display, in UserProfileMenu.jsx -- see getIdToken() above), so
// ending the SSO session has to happen on landing-page -- it owns the OIDC
// client and is the one that actually calls Zitadel's end_session endpoint.
// See landing-page/src/App.jsx's "/logout" route.
export function logout() {
  clearToken()
  window.location.href = `${landingPageUrl()}/logout`
}
