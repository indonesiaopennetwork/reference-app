// Access for the ION QR console. There is no login: the user types the
// shared access key (the BAP's QR_CONSOLE_KEY) once, it is kept for the
// browser session, and every BAP call sends it as X-QR-Console-Key.

const CONSOLE_KEY = 'oo.consoleKey'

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
// a sub-path such as '/qr-console/' behind ion-landing-page's proxy.
// Derived from where the bundle was loaded from, as in bap-frontend's
// auth.js (and kept in a variable for the same Vite reason given there).
const moduleUrl = import.meta.url
export const basePath = new URL('..', moduleUrl).pathname

// logout forgets the key, so the console asks for it again.
export function logout() {
  clearConsoleKey()
  window.location.reload()
}
