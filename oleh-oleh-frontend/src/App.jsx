import QrAdminPanel from './qr/QrAdmin.jsx';
import KeyPrompt from './KeyPrompt.jsx';
import { basePath, captureTokenFromUrl, clearToken, getConsoleKey, getToken, keyMode, redirectToLogin } from './auth.js';

// Oleh-oleh: the QR packet console, on its own, outside the buyer app.
// Oleh-oleh are the specialities a traveller brings home from a place; a
// packet is a merchant's oleh-oleh behind a QR code, and a tourist who scans
// it orders them through the buyer app (BAP) over the ION network.

// <app>/logout is loaded in a hidden frame by landing-page's Log out, to
// drop this app's copy of the token.
const loggingOut = window.location.pathname === `${basePath}logout`;
if (loggingOut) {
  clearToken();
} else {
  captureTokenFromUrl();
  // The app's only pages (see QrAdmin.jsx): <app>/packets[/new | /<id> |
  // /<id>/edit | /<id>/poster], <app>/publisher[/<id>], <app>/insights
  // and <app>/simulator[/<id>]. Any other path opens the packets list.
  const path = window.location.pathname.slice(basePath.length).replace(/\/+$/, '');
  const page = /^packets(\/new|\/[a-z0-9]+(\/(edit|poster))?)?$|^(publisher|simulator)(\/[a-z0-9]+)?$|^insights$/i;
  if (!page.test(path)) window.history.replaceState({}, '', `${basePath}packets`);
}

export default function App() {
  if (loggingOut) return null;
  // Access-key mode (the /qr-console/ URL): no Zitadel, ask for the key.
  if (keyMode) {
    if (!getConsoleKey()) return <KeyPrompt />;
    return <QrAdminPanel />;
  }
  if (!getToken()) {
    redirectToLogin();
    return null;
  }
  return <QrAdminPanel />;
}
