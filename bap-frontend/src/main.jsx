import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import Reconciliation from './Reconciliation.jsx'
import { I18nProvider } from './i18n.jsx'
import { basePath } from './auth.js'

// /reconciliation is the settlement reconciliation view, kept apart from the
// shop and its buyer login. /packet?packet_id=…&scan_id=… opens a scanned QR
// packet in the shop (this app's choice on ION QR's scan page), without a
// login until checkout (see App.jsx).
//
// Oleh-oleh, ION QR's own no-login checkout, is not part of this app: it is
// served by the ION QR app (oleh-oleh-frontend, QR_CONSOLE_URL) at /order.
// Its old addresses here, /?packet_id=… and /qr/<packet_id>, forward there.
function olehOlehUrl() {
  const url = new URL('order', window.__env__?.QR_CONSOLE_URL || 'http://localhost:3005/')
  const q = new URLSearchParams(window.location.search)
  const m = window.location.pathname.slice(basePath.length).match(/^qr\/([a-z0-9]+)/i)
  if (m && !q.get('packet_id')) q.set('packet_id', m[1])
  url.search = q.toString()
  // Local phone login (LAN_LOGIN_PORT): on the PC's LAN address, localhost
  // would be the phone itself.
  const isLocal = host => host === 'localhost' || host === '127.0.0.1'
  if (window.__env__?.LAN_LOGIN_PORT && isLocal(url.hostname) && !isLocal(window.location.hostname)) url.hostname = window.location.hostname
  return url.href
}

function pickRoot() {
  const path = window.location.pathname
  // The QR packet console moved to its own app (oleh-oleh-frontend).
  if (path.startsWith(`${basePath}qr-admin`)) {
    window.location.replace(window.__env__?.QR_CONSOLE_URL || 'http://localhost:3005/')
    return () => null
  }
  if (path.startsWith(`${basePath}reconciliation`)) return Reconciliation
  if (path.replace(/\/+$/, '') === `${basePath}packet`) return App
  if (path.startsWith(`${basePath}qr/`) || new URLSearchParams(window.location.search).has('packet_id')) {
    window.location.replace(olehOlehUrl())
    return () => null
  }
  return App
}
const Root = pickRoot()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <I18nProvider>
      <Root />
    </I18nProvider>
  </StrictMode>,
)
