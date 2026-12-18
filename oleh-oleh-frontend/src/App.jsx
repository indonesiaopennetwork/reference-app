import { lazy, Suspense } from 'react';
import KeyPrompt from './KeyPrompt.jsx';
import { basePath, getConsoleKey } from './auth.js';

// The ION QR app: the console, and Oleh-oleh, ION QR's own checkout.
// Oleh-oleh are the specialities a traveller brings home from a place; a
// packet is a merchant's oleh-oleh behind a QR code. A tourist who scans it
// picks an app on the scan page; Oleh-oleh's page is <app>/order (public,
// no access key), and its orders go over the ION network through the BAP.
// Each side loads only its own code.
const QrAdminPanel = lazy(() => import('./qr/QrAdmin.jsx'));
const OrderPage = lazy(() => import('./order/OrderPage.jsx'));

// The app's only pages (see QrAdmin.jsx): <app>/packets[/new | /<id> |
// /<id>/edit | /<id>/poster], <app>/publisher[/<id>], <app>/insights,
// <app>/simulator[/<id>] and <app>/apps, plus Oleh-oleh's <app>/order. Any
// other path opens the packets list.
const path = window.location.pathname.slice(basePath.length).replace(/\/+$/, '');
const page = /^packets(\/new|\/[a-z0-9]+(\/(edit|poster))?)?$|^(publisher|simulator)(\/[a-z0-9]+)?$|^(insights|apps|order)$/i;
if (!page.test(path)) window.history.replaceState({}, '', `${basePath}packets`);

// The console opens with the shared access key, asked for once per session.
export default function App() {
  if (path.toLowerCase() === 'order') return <Suspense fallback={null}><OrderPage /></Suspense>;
  if (!getConsoleKey()) return <KeyPrompt />;
  return <Suspense fallback={null}><QrAdminPanel /></Suspense>;
}
