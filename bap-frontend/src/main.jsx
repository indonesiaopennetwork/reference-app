import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import Reconciliation from './Reconciliation.jsx'
import QrBuyer from './qr/QrBuyer.jsx'
import { I18nProvider, LanguagePicker } from './i18n.jsx'
import { basePath } from './auth.js'

// /reconciliation is the settlement reconciliation view, kept apart from the
// shop and its buyer login. A scanned packet QR lands on
// /?packet_id=…&scan_id=… (qr-service's redirect) or /qr/<packet_id>: the QR
// checkout, which needs no login.
function pickRoot() {
  const path = window.location.pathname
  // The QR packet console moved to its own app (oleh-oleh-frontend).
  if (path.startsWith(`${basePath}qr-admin`)) {
    window.location.replace(window.__env__?.QR_CONSOLE_URL || 'http://localhost:3004/')
    return () => null
  }
  if (path.startsWith(`${basePath}reconciliation`)) return Reconciliation
  if (path.startsWith(`${basePath}qr/`) || new URLSearchParams(window.location.search).has('packet_id')) return QrBuyer
  return App
}
const Root = pickRoot()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <I18nProvider>
      <Root />
      <LanguagePicker />
    </I18nProvider>
  </StrictMode>,
)
