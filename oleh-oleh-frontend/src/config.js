// Runtime config, injected via env-config.js at container start (see env.sh)
// so the same build works locally and in the cloud. window.__env__ is
// undefined under `npm run dev`; the defaults are the local docker-compose
// addresses.
const env = typeof window !== 'undefined' ? window.__env__ || {} : {}

export const config = {
  // The merchant whose catalog the New packet page shows as the oleh-oleh
  // collection: city chips over a product grid (see qr/OlehOlehCollection.jsx).
  collectionMerchant: env.COLLECTION_MERCHANT || 'OLEH-OLEH',
}
