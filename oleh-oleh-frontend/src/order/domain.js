// Formatting helpers for the Oleh-oleh page.

// rupiah formats an amount in IDR, the only currency QR orders are in.
export const rupiah = n =>
  n == null ? '—' : new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);

export const formatDistance = m => (m == null ? null : m < 1000 ? `${Math.round(m)} m` : m < 10000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000).toLocaleString('en-US')} km`);

// [city, pattern]: the cities oleh-oleh packets come from, as the console's
// collection (oleh-oleh-frontend/src/qr/cities.js), checked on whole words.
const CITY_WORDS = [
  ['Jogja', /\b(jogja|yogya|yogyakarta|jogjakarta|bakpia|gudeg)\b/i],
  ['Bandung', /\bbandung\b/i],
  ['Bali', /\b(bali|kintamani|denpasar|ubud|barong|joger)\b/i],
  ['Palembang', /\b(palembang|pempek|empek[- ]empek)\b/i],
  ['Medan', /\b(medan|batak|ulos)\b/i],
  ['Lampung', /\blampung\b/i],
  ['Jakarta', /\bjakarta\b/i],
  ['Surabaya', /\bsurabaya\b/i],
  ['Malang', /\bmalang\b/i],
  ['Solo', /\b(solo|surakarta)\b/i],
  ['Semarang', /\bsemarang\b/i],
  ['Makassar', /\bmakassar\b/i],
  ['Padang', /\b(padang|minang)\b/i],
  ['Lombok', /\blombok\b/i],
  ['Manado', /\bmanado\b/i],
];
const cityIn = text => CITY_WORDS.find(([, re]) => re.test(text || ''))?.[0];

// packetCity: the city a packet is from, named in its title, else the city
// most of its items name; '' when none does.
export function packetCity(packet) {
  if (!packet) return '';
  const fromTitle = cityIn(packet.title);
  if (fromTitle) return fromTitle;
  const counts = {};
  for (const it of packet.items || []) {
    const c = cityIn(it.display_name);
    if (c) counts[c] = (counts[c] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}
