// Reading time: words on the page at 200 a minute, rounded up.
export const WPM = 200;
const SKIP = new Set(['id', 'type', 'sources', 'minutes']);
const text = v => typeof v === 'string' ? v : v && typeof v === 'object'
  ? Object.entries(v).filter(([k]) => !SKIP.has(k)).map(([, x]) => text(x)).join(' ') : '';
export const words = v => text(v).replace(/<[^>]+>/g, ' ').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
export const minutes = v => Math.max(1, Math.ceil(words(v) / WPM));
export const toFive = n => Math.max(5, Math.round(n / 5) * 5);
