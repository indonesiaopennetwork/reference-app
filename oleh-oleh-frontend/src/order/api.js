// Oleh-oleh's calls: the BAP's /api/v1/qr/* buyer routes (this app's nginx
// forwards /api/ to the BAP). No login: every call after resolve carries the
// guest token resolve returned.

import { basePath } from '../auth.js';

const BASE = `${basePath}api/v1/qr`;

export class QrError extends Error {
  constructor(status, code, message, data) {
    super(message || code || `HTTP ${status}`);
    this.status = status;
    this.code = code;
    this.data = data ?? null;
  }
}

async function readJSON(res) {
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return { error: text.slice(0, 200) }; }
}

async function call(path, { method = 'GET', body, guestToken, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (guestToken) headers['X-QR-Guest-Token'] = guestToken;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new QrError(0, 'NETWORK', 'No connection. Check your internet and try again.');
  }
  const data = await readJSON(res);
  if (!res.ok) throw new QrError(res.status, data?.code, data?.error, data?.data);
  return data;
}

export const qrApi = {
  settings: signal => call('/settings', { signal }),
  packet: (id, signal) => call(`/packets/${encodeURIComponent(id)}`, { signal }),
  resolve: (body, signal) => call('/resolve', { method: 'POST', body, signal }),
  // items: [{ packet_item_id, quantity }], what the buyer chose.
  quote: (candidateId, items, guestToken, fulfillment) => call('/quote', { method: 'POST', body: { candidate_id: candidateId, items, ...(fulfillment ? { fulfillment } : {}) }, guestToken }),
  checkout: (body, guestToken) => call('/checkout', { method: 'POST', body, guestToken }),
  // Beckn confirm at the total the buyer agreed to, paid (simulated) by
  // paymentMethod: QRIS or VIRTUAL_ACCOUNT_<bank>.
  placeOrder: (transactionId, expectedAmount, guestToken, paymentMethod) =>
    call(`/orders/${encodeURIComponent(transactionId)}/place`, { method: 'POST', body: { expected_amount: expectedAmount, payment_method: paymentMethod }, guestToken }),
  order: (transactionId, guestToken) => call(`/orders/${encodeURIComponent(transactionId)}`, { guestToken }),
  // After confirm: Beckn status / cancel / rate / support, sent by the BAP.
  refreshStatus: (transactionId, guestToken) => call(`/orders/${encodeURIComponent(transactionId)}/status`, { method: 'POST', guestToken }),
  cancel: (transactionId, reasonCode, guestToken) => call(`/orders/${encodeURIComponent(transactionId)}/cancel`, { method: 'POST', body: { reason_code: reasonCode }, guestToken }),
  rate: (transactionId, rating, feedback, guestToken) => call(`/orders/${encodeURIComponent(transactionId)}/rate`, { method: 'POST', body: { rating, feedback }, guestToken }),
  support: (transactionId, description, guestToken) => call(`/orders/${encodeURIComponent(transactionId)}/support`, { method: 'POST', body: { description }, guestToken }),
};
