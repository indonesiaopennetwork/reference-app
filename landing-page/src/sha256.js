// SHA-256 in plain JavaScript, for the PKCE code challenge where the browser
// has no crypto.subtle: browsers offer it only on https and localhost, and a
// phone opens this page on the PC's plain-http LAN address (local phone
// login, see config.js). Returns the 32-byte digest as an ArrayBuffer, like
// crypto.subtle.digest.

// The round constants and initial hash values: the first 32 bits of the
// fractional parts of the cube roots of the first 64 primes and the square
// roots of the first 8 (FIPS 180-4, section 4.2.2 and 5.3.3).
const K = new Uint32Array(64)
const H0 = new Uint32Array(8)
for (let n = 2, found = 0; found < 64; n++) {
  let prime = true
  for (let d = 2; d * d <= n; d++) {
    if (n % d === 0) {
      prime = false
      break
    }
  }
  if (!prime) continue
  if (found < 8) H0[found] = (Math.sqrt(n) % 1) * 0x100000000
  K[found] = (Math.cbrt(n) % 1) * 0x100000000
  found++
}

const rotr = (x, n) => (x >>> n) | (x << (32 - n))

export function sha256(bytes) {
  const length = bytes.length
  const padded = new Uint8Array(Math.ceil((length + 9) / 64) * 64)
  padded.set(bytes)
  padded[length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000))
  view.setUint32(padded.length - 4, (length * 8) >>> 0)

  const hash = H0.slice()
  const w = new Uint32Array(64)
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = w[i - 16] + s0 + w[i - 7] + s1
    }
    let [a, b, c, d, e, f, g, h] = hash
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    hash[0] += a
    hash[1] += b
    hash[2] += c
    hash[3] += d
    hash[4] += e
    hash[5] += f
    hash[6] += g
    hash[7] += h
  }

  const out = new DataView(new ArrayBuffer(32))
  hash.forEach((v, i) => out.setUint32(i * 4, v))
  return out.buffer
}
