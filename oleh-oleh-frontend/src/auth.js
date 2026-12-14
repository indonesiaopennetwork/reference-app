// Login for the Oleh-oleh console. Like the buyer and seller apps, it has no
// login screen of its own: landing-page signs the user in with Zitadel and
// opens this app with ?token=… (see landing-page/src/App.jsx). The token goes
// with every BAP call; a visit without one is sent back to landing-page.
import { config } from './config.js'

const TOKEN_KEY = 'oo.accessToken'
const ID_TOKEN_KEY = 'oo.idToken'
const CONSOLE_KEY = 'oo.consoleKey'

// Access-key mode (config.accessMode === 'key'): no Zitadel login, the
// shared access key stands in for it. Kept for the browser session only.
export const keyMode = config.accessMode === 'key'
export function getConsoleKey() {
  return sessionStorage.getItem(CONSOLE_KEY)
}
export function setConsoleKey(key) {
  sessionStorage.setItem(CONSOLE_KEY, key)
}
export function clearConsoleKey() {
  sessionStorage.removeItem(CONSOLE_KEY)
}

// Path this app is mounted at, with a trailing slash: '/' at a domain root,
// '/tsp/remiges/oleh-oleh/' behind ion-landing-page's proxy. Derived from
// where the bundle was loaded from, as in bap-frontend's auth.js (and kept
// in a variable for the same Vite reason given there).
const moduleUrl = import.meta.url
export const basePath = new URL('..', moduleUrl).pathname

// captureTokenFromUrl stores ?token= / ?id_token= and strips them from the
// address bar.
export function captureTokenFromUrl() {
  const params = new URLSearchParams(window.location.search)
  const token = params.get('token')
  const idToken = params.get('id_token')
  if (!token && !idToken && !params.has('providerId')) return
  if (token) localStorage.setItem(TOKEN_KEY, token)
  if (idToken) localStorage.setItem(ID_TOKEN_KEY, idToken)
  params.delete('token')
  params.delete('id_token')
  params.delete('providerId')
  const query = params.toString()
  window.history.replaceState({}, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash)
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY)
}

export function getIdToken() {
  return localStorage.getItem(ID_TOKEN_KEY)
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(ID_TOKEN_KEY)
}

export function redirectToLogin() {
  window.location.href = config.landingPageUrl
}

// landing-page owns the Zitadel session, so it ends it (its /logout route).
// In access-key mode there is no session: forget the key and ask again.
export function logout() {
  if (keyMode) {
    clearConsoleKey()
    window.location.reload()
    return
  }
  clearToken()
  window.location.href = `${config.landingPageUrl.replace(/\/$/, '')}/logout`
}

// profileName reads the signed-in user's name or email from the id_token,
// for display only (never trusted for access).
export function profileName() {
  const idToken = getIdToken()
  if (!idToken) return ''
  try {
    const bin = atob(idToken.split('.')[1].replaceAll('-', '+').replaceAll('_', '/'))
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))))
    return claims.name || claims.email || ''
  } catch {
    return ''
  }
}
