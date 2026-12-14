// The city an oleh-oleh product comes from, for the collection's city chips.
// The catalog's City tag (resourceAttributes.additionalAttributes, returned by
// the BAP as `city`) decides; a product without one is placed by a city (or a
// speciality only one city has) named in its name, then its description.
// See catalog-seed/oleh-oleh/README.md.

// [city, pattern]: checked in order, on whole words.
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

const guess = text => CITY_WORDS.find(([, re]) => re.test(text || ''))?.[0];

// cityOf returns pr's city, or 'Other' when nothing names one.
export function cityOf(pr) {
  return (pr.city || '').trim() || guess(pr.name) || guess(pr.short_desc) || 'Other';
}
