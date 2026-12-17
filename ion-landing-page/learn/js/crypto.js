// BLAKE2b-512 (RFC 7693, unkeyed) and Ed25519 via WebCrypto, for the in-browser signing demonstration.
// Demonstration keys only. Never paste a real private key into a web page.
const IV = [0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n, 0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n];
const SIGMA = [[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15],[14,10,4,8,9,15,13,6,1,12,0,2,11,7,5,3],[11,8,12,0,5,2,15,13,10,14,3,6,7,1,9,4],[7,9,3,1,13,12,11,14,2,6,5,10,4,0,15,8],[9,0,5,7,2,4,10,15,14,1,11,12,6,8,3,13],[2,12,6,10,0,11,8,3,4,13,7,5,15,14,1,9],[12,5,1,15,14,13,4,10,0,7,6,3,9,2,8,11],[13,11,7,14,12,1,3,9,5,0,15,4,8,6,2,10],[6,15,14,9,11,3,0,8,12,2,13,7,1,4,10,5],[10,2,8,4,7,6,1,5,15,11,9,14,3,12,13,0]];
const M = 0xffffffffffffffffn;
const rot = (x, n) => ((x >> n) | (x << (64n - n))) & M;

export function blake2b512(bytes) {
  const h = IV.slice(); h[0] ^= 0x01010040n;
  const blocks = Math.max(1, Math.ceil(bytes.length / 128));
  for (let b = 0; b < blocks; b++) {
    const chunk = new Uint8Array(128); chunk.set(bytes.subarray(b * 128, b * 128 + 128));
    const view = new DataView(chunk.buffer);
    const m = Array.from({ length: 16 }, (_, i) => view.getBigUint64(i * 8, true));
    const last = b === blocks - 1;
    const v = h.concat(IV);
    v[12] ^= BigInt(last ? bytes.length : (b + 1) * 128);
    if (last) v[14] ^= M;
    const G = (a, c, d, e, x, y) => {
      v[a] = (v[a] + v[c] + x) & M; v[e] = rot(v[e] ^ v[a], 32n); v[d] = (v[d] + v[e]) & M; v[c] = rot(v[c] ^ v[d], 24n);
      v[a] = (v[a] + v[c] + y) & M; v[e] = rot(v[e] ^ v[a], 16n); v[d] = (v[d] + v[e]) & M; v[c] = rot(v[c] ^ v[d], 63n);
    };
    for (let r = 0; r < 12; r++) {
      const s = SIGMA[r % 10];
      G(0,4,8,12,m[s[0]],m[s[1]]); G(1,5,9,13,m[s[2]],m[s[3]]); G(2,6,10,14,m[s[4]],m[s[5]]); G(3,7,11,15,m[s[6]],m[s[7]]);
      G(0,5,10,15,m[s[8]],m[s[9]]); G(1,6,11,12,m[s[10]],m[s[11]]); G(2,7,8,13,m[s[12]],m[s[13]]); G(3,4,9,14,m[s[14]],m[s[15]]);
    }
    for (let i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
  }
  const out = new Uint8Array(64); const view = new DataView(out.buffer);
  h.forEach((w, i) => view.setBigUint64(i * 8, w, true));
  return out;
}
export const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const enc = new TextEncoder();

export const digestOf = body => b64(blake2b512(enc.encode(body)));
export const signingString = (created, expires, body, label = 'BLAKE-512') =>
  `(created): ${created}\n(expires): ${expires}\ndigest: ${label}=${digestOf(body)}`;

const KEYS = new Map();
export async function demoKey(name) {
  if (!KEYS.has(name)) KEYS.set(name, crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']));
  return KEYS.get(name);
}
export async function signDemo(name, keyId, body, now = Math.floor(Date.now() / 1000)) {
  const { privateKey } = await demoKey(name);
  const created = now, expires = now + 600;
  const sig = b64(await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, enc.encode(signingString(created, expires, body))));
  return { created, expires, sig, header: `Signature keyId="${keyId}",algorithm="ed25519",created="${created}",expires="${expires}",headers="(created) (expires) digest",signature="${sig}"` };
}
export async function verifyDemo(name, signed, body, now = Math.floor(Date.now() / 1000)) {
  if (now > signed.expires) return false;
  const { publicKey } = await demoKey(name);
  return crypto.subtle.verify({ name: 'Ed25519' }, publicKey, unb64(signed.sig), enc.encode(signingString(signed.created, signed.expires, body)));
}
export async function supported() { try { await demoKey('probe'); return true; } catch { return false; } }
