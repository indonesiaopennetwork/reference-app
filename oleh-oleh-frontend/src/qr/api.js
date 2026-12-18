// API client for the packet console. Calls go to bap-application's
// /api/v1/qr/* (this app's nginx forwards /api/ to the BAP), and the BAP
// forwards /api/v1/qr/admin/packets/* to qr-service. Every call sends the
// shared access key.

import { basePath, clearConsoleKey, getConsoleKey } from '../auth.js';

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

// qrApi.settings tells the console whether QR is set up on the BAP and
// whether its demo merchant is on.
export const qrApi = {
  settings: async signal => {
    const res = await fetch(`${BASE}/settings`, { headers: { Accept: 'application/json' }, signal });
    if (!res.ok) throw new QrError(res.status, 'SETTINGS', `HTTP ${res.status}`);
    return readJSON(res);
  },
};

// ---------------------------------------------------------------------------
// Packet console (qr-service admin API through bap-application)
// ---------------------------------------------------------------------------

// qr-service answers in the alya envelope:
//   {"status": "success"|"error", "data": ..., "messages": [{errcode, field, vals}]}
// bap-application's own errors (access key, proxy) are {error, code}.
export class AdminError extends Error {
  constructor(status, messages = [], data = null) {
    const first = messages[0];
    super(first ? describeMessage(first) : `HTTP ${status}`);
    this.status = status;
    this.messages = messages;
    this.data = data;
  }
  has(errcode) { return this.messages.some(m => m.errcode === errcode); }
}

const ERRCODE_TEXT = {
  PACKET_NOT_FOUND: 'Packet not found',
  APP_EXISTS: 'An app with this network ID is already listed.',
  APP_NOT_FOUND: 'App not found',
  DEFAULT_APP: 'The default app is set by qr-service settings (TENANT_NAME, TENANT_WEB_BASE_URL).',
  NOT_PACKET_OWNER: 'A seller app made this packet: only that app can edit it. You can still pause, resume, archive or delete it.',
  VERSION_CONFLICT: 'Someone else changed this packet. Reload and try again.',
  PACKET_RETIRED: 'This packet is retired and can no longer change.',
  PACKET_ACTIVE: 'This packet is live. Pause it before deleting.',
  INVALID_STATUS_TRANSITION: 'That status change is not allowed from the current status.',
  COVERAGE_NOT_CONFIGURED: 'qr-service has no buyer app configured for coverage checks.',
  COVERAGE_UNAVAILABLE: 'The coverage check is unreachable or timed out.',
  COVERAGE_INCOMPLETE: 'No merchant in range stocks every item.',
  RATE_LIMITED: 'Rate limited. Wait a minute and retry.',
  UNAUTHORIZED: 'qr-service rejected the admin credentials (QR_ADMIN_TOKEN).',
  FORBIDDEN: 'qr-service refused the BAP\'s admin token (QR_ADMIN_TOKEN needs the ion_admin role).',
  LOGIN_REQUIRED: 'Enter the access key to open the console.',
  INVALID_CONSOLE_KEY: 'Wrong access key.',
  QR_ADMIN_TOKEN_REQUIRED: 'The BAP has no QR_ADMIN_TOKEN, which the console needs.',
  QR_NOT_CONFIGURED: 'QR packets are not configured on this BAP (QR_SERVICE_URL).',
  QR_SERVICE_UNAVAILABLE: 'qr-service is unreachable. Is it running?',
  invalid_json: 'Request body is not valid JSON.',
  database_error: 'Server error. Check the qr-service logs.',
};

export function describeMessage(m) {
  const base = ERRCODE_TEXT[m.errcode] || m.errcode;
  const field = m.field ? ` [${m.field}]` : '';
  const vals = m.vals?.length ? `: ${m.vals.join(' ')}` : '';
  return `${base}${field}${vals}`;
}

function adminHeaders(extra = {}) {
  const key = getConsoleKey();
  return { Accept: 'application/json', ...(key ? { 'X-QR-Console-Key': key } : {}), ...extra };
}

// The key was changed on the BAP while this tab held the old one: forget
// it, so the console asks for the new one.
function dropStaleKey(code) {
  if (code === 'INVALID_CONSOLE_KEY') {
    clearConsoleKey();
    window.location.reload();
  }
}

// checkConsoleKey asks the BAP whether key is the console's access key.
// Resolves true or false; throws AdminError when the BAP can't say.
export async function checkConsoleKey(key) {
  let res;
  try {
    res = await fetch(`${BASE}/admin/packets?page=1&limit=1`, { headers: { Accept: 'application/json', 'X-QR-Console-Key': key } });
  } catch {
    throw new AdminError(0, [{ errcode: 'NETWORK', vals: ['bap-application unreachable'] }]);
  }
  if (res.ok) return true;
  const data = await readJSON(res);
  if (data?.code === 'INVALID_CONSOLE_KEY') return false;
  throw new AdminError(res.status, data?.messages || (data?.code ? [{ errcode: data.code }] : []));
}

async function adminCall(path, { method = 'GET', body, signal } = {}) {
  const headers = adminHeaders(body !== undefined ? { 'Content-Type': 'application/json' } : {});
  let res;
  try {
    res = await fetch(`${BASE}/admin/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify({ data: body }), signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new AdminError(0, [{ errcode: 'NETWORK', vals: ['bap-application unreachable'] }]);
  }
  const data = await readJSON(res);
  if (data && data.code && !data.status) {
    dropStaleKey(data.code);
    throw new AdminError(res.status, [{ errcode: data.code, vals: [] }]);
  }
  if (!res.ok || data?.status === 'error') throw new AdminError(res.status, data?.messages || [], data?.data ?? null);
  return data?.data;
}

async function adminBlob(path, signal) {
  const res = await fetch(`${BASE}/admin/${path}`, { headers: adminHeaders(), signal });
  if (!res.ok) {
    const data = await readJSON(res);
    dropStaleKey(data?.code);
    throw new AdminError(res.status, data?.messages || (data?.code ? [{ errcode: data.code }] : []));
  }
  return res.blob();
}

export const adminApi = {
  list: ({ status, page = 1, limit = 25 } = {}, signal) => {
    const q = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (status) q.set('status', status);
    return adminCall(`packets?${q}`, { signal });
  },
  get: (id, signal) => adminCall(`packets/${encodeURIComponent(id)}`, { signal }),
  create: input => adminCall('packets', { method: 'POST', body: input }),
  update: (id, version, input) => adminCall(`packets/${encodeURIComponent(id)}`, { method: 'PUT', body: { ...input, version } }),
  remove: (id, version) => adminCall(`packets/${encodeURIComponent(id)}?version=${version}`, { method: 'DELETE' }),
  transition: (id, action, version) => adminCall(`packets/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: { version } }),
  qrPng: (id, size, signal) => adminBlob(`packets/${encodeURIComponent(id)}/qr.png?size=${size}`, signal),
  qrSvg: (id, signal) => adminBlob(`packets/${encodeURIComponent(id)}/qr.svg`, signal),
  // Apps: every app that uses ION QR, and which of them the scan page offers.
  apps: {
    list: signal => adminCall('apps', { signal }),
    create: input => adminCall('apps', { method: 'POST', body: input }),
    update: (id, input) => adminCall(`apps/${encodeURIComponent(id)}`, { method: 'PUT', body: input }),
  },
  // Product search for a packet's basket (a Beckn discover run by the BAP).
  // bpp_id + provider_id: only that merchant's products (a packet holds one merchant's).
  // provider_name without q: everything that merchant sells (browse mode),
  // each product with its catalog City tag as city when set.
  products: async ({ q, lat, lon, radius_meters, bpp_id, provider_id, provider_name }, signal) => {
    const qs = new URLSearchParams();
    if (q) qs.set('q', q);
    if (provider_name) qs.set('provider_name', provider_name);
    if (bpp_id && provider_id) { qs.set('bpp_id', bpp_id); qs.set('provider_id', provider_id); }
    if (lat != null && lon != null) { qs.set('lat', String(lat)); qs.set('lon', String(lon)); qs.set('radius_meters', String(radius_meters || 3000)); }
    const res = await fetch(`${BASE}/products?${qs}`, { headers: adminHeaders(), signal });
    const data = await readJSON(res);
    if (!res.ok) throw new AdminError(res.status, [{ errcode: data?.code || `HTTP ${res.status}`, vals: data?.error ? [data.error] : [] }]);
    return data;
  },
  // The Beckn messages the BAP logged for one order (console only).
  becknMessages: async (transactionId, signal) => {
    const res = await fetch(`${BASE}/orders/${encodeURIComponent(transactionId)}/beckn`, { headers: adminHeaders(), signal });
    const data = await readJSON(res);
    if (!res.ok) throw new AdminError(res.status, [{ errcode: data?.code || `HTTP ${res.status}`, vals: [] }]);
    return data;
  },
  orders: async (id, signal) => {
    const res = await fetch(`${BASE}/packet-orders/${encodeURIComponent(id)}`, { headers: adminHeaders(), signal });
    const data = await readJSON(res);
    if (!res.ok) dropStaleKey(data?.code);
    if (!res.ok) throw new AdminError(res.status, [{ errcode: data?.code || `HTTP ${res.status}`, vals: [] }]);
    return data;
  },
};
