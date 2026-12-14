// Runtime config, injected via env-config.js at container start (see env.sh)
// so the same build works locally and in the cloud. window.__env__ is
// undefined under `npm run dev`; the defaults are the local docker-compose
// addresses.
const env = typeof window !== 'undefined' ? window.__env__ || {} : {}

// withSlash makes "http://host/app" and "http://host/app/" the same base.
const withSlash = url => (url.endsWith('/') ? url : `${url}/`)

export const config = {
  // The buyer app (bap-frontend). A scanned QR opens its /qr/<packet_id>
  // page; the scan simulator runs that page in a phone frame.
  buyerAppUrl: withSlash(env.BUYER_APP_URL || 'http://localhost:3000'),
  // landing-page: login, and where "Log out" and a missing login go.
  landingPageUrl: env.LANDING_PAGE_URL || 'http://localhost:3002',
  // How the console is opened. 'zitadel' (default): landing-page's login.
  // 'key': no Zitadel; the user types the shared access key (the BAP's
  // QR_CONSOLE_KEY) once, and it goes with every call as X-QR-Console-Key.
  accessMode: env.ACCESS_MODE === 'key' ? 'key' : 'zitadel',
  // The merchant whose catalog the New packet page shows as the oleh-oleh
  // collection: city chips over a product grid (see qr/OlehOlehCollection.jsx).
  collectionMerchant: env.COLLECTION_MERCHANT || 'OLEH-OLEH',
}
