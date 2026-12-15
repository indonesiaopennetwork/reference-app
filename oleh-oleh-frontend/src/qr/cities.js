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

// A packet name for each city, suggested when a city is picked on the
// wizard's first step (and used for the packets made per city). Each has its
// own line, picked for what the city is known for; a city not listed gets
// "A Taste of <city>".
export const CITY_TAGLINES = {
  Bali: 'Bali, Wrapped to Take Home',
  Jogja: 'Sweet Memories of Jogja',
  Bandung: 'Bandung Bakery Favourites',
  Palembang: 'Palembang Pride, Packed for You',
  Medan: 'The Bold Flavours of Medan',
  Lampung: 'Lampung Crunch to Go',
  Jakarta: 'Jakarta Favourites to Go',
  Surabaya: 'Surabaya Signature Treats',
  Malang: 'Fresh Picks from Malang',
  Solo: 'Royal Flavours of Solo',
  Semarang: 'Semarang Treats to Share',
  Makassar: 'Treasures of Makassar',
  Padang: 'The Spice of Padang',
  Lombok: 'Lombok Island Treasures',
  Manado: 'Manado Flavours to Take Home',
};

// The name for a packet with every city's products.
export const ALL_CITIES_TAGLINE = 'Indonesia in One Bag';

// taglineFor returns the suggested packet name for city.
export function taglineFor(city) {
  return CITY_TAGLINES[city] || `A Taste of ${city}`;
}
