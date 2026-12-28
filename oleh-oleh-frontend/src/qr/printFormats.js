// The Publisher's print formats: one packet's QR, in the look chosen for it
// ({mark, colour}, see brandedQr.js), laid out in one of four designs -- a
// poster, a table stand, a packaging sticker or a digital post -- each in
// a few sizes, in the QRION identity. Each is drawn as one SVG, so the same artwork is
// previewed, printed (at its paper size) and, for the digital formats, saved
// as a PNG.

import { DEFAULT_LOOK, GREEN as SIGNATURE, MARK_CALL, NAVY as DEEP_NAVY, TAGLINE, paletteOf, qrMarkSvg, wordmarkSvg } from './brandedQr.js';

const NAVY = DEEP_NAVY;
const INK = '#0B1426';
const GREEN = '#006E36';
const GREY = '#4A5A74';
const MIST = '#F6F8FB';
const FONT = "'Plus Jakarta Sans', 'Segoe UI', Arial, Helvetica, sans-serif";

// The designs, each in its sizes: a size has a label, a note, and either a
// paper size in mm (printed) or a size in px (saved as a PNG). For posters
// and digital posts, qr is the code's share of the width and products how
// many product names fit under it.
export const PRINT_FORMATS = [
  { key: 'poster', label: 'Poster', sizes: [
    { key: 'A1', label: 'A1', mm: [594, 841], qr: 0.5, products: 6, note: 'A1, for hotel lobbies and airport kiosks.' },
    { key: 'A3', label: 'A3', mm: [297, 420], qr: 0.5, products: 6, note: 'A3, for walls and shop windows.' },
    { key: 'A5', label: 'A5', mm: [148, 210], qr: 0.52, products: 4, note: 'A5, for counters and notice boards.' },
    { key: 'A6', label: 'A6', mm: [105, 148], qr: 0.6, products: 0, note: 'A6, a card for rooms and welcome kits.' },
  ] },
  { key: 'stand', label: 'Table stand', layout: 'stand', sizes: [
    { key: 'A5', label: 'A5', mm: [148, 210], note: 'A5, for café and restaurant tables: just the code and its call to action.' },
    { key: 'A6', label: 'A6', mm: [105, 148], note: 'A6, for small tables and counters: just the code and its call to action.' },
  ] },
  { key: 'sticker', label: 'Packaging sticker', layout: 'sticker', sizes: [
    { key: '100x50', label: '100 × 50 mm', mm: [100, 50], note: '100 × 50 mm, for oleh-oleh boxes and bags.' },
    { key: '70x35', label: '70 × 35 mm', mm: [70, 35], note: '70 × 35 mm, for small packs and jars.' },
  ] },
  { key: 'digital', label: 'Digital', sizes: [
    { key: 'post', label: 'Social post', px: [1080, 1350], qr: 0.5, products: 0,
      note: '1080 × 1350 for social posts, with the link written under the code for people already on their phone.' },
    { key: 'story', label: 'Phone story', px: [1080, 1920], qr: 0.72, products: 4,
      note: '1080 × 1920 for WhatsApp Status and Instagram Stories, or a ticket kept on the phone and shown at the counter.' },
  ] },
];

// formatOf is a design in one of its sizes (the first when sizeKey isn't
// one of them): what formatArtSvg draws.
export function formatOf(design, sizeKey) {
  const size = design.sizes.find(z => z.key === sizeKey) || design.sizes[0];
  return { ...size, design: design.key, layout: design.layout || 'poster', paper: size.label };
}

// The wordmark's colours on the navy header band and on white.
const ON_NAVY = { wmQr: '#FFFFFF', wmIon: SIGNATURE };
const ON_WHITE = { wmQr: NAVY, wmIon: SIGNATURE };

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Letter widths, in thousandths of an em, of Arial / Helvetica -- what the
// artwork is drawn in: as an <img> (preview, print, PNG) it can't use the
// page's web fonts, so it falls back to Arial. Regular, then bold.
const LETTERS = ' abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.,·&()/\'…:';
const REGULAR = [278, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 278, 278, 278, 667, 333, 333, 278, 191, 1000, 278];
const BOLD = [278, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500,
  722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 278, 278, 278, 722, 333, 333, 278, 238, 1000, 333];

// measure is how wide `text` is set at `size` -- 600 and heavier are bold
// -- with letter-spacing in ems, and 4% to spare in case another font is
// used.
function measure(text, size, weight, spacing = 0) {
  const widths = weight >= 600 ? BOLD : REGULAR;
  let em = 0;
  for (const ch of String(text)) {
    const i = LETTERS.indexOf(ch);
    em += i < 0 ? 600 : widths[i];
  }
  return (em / 1000) * size * 1.04 + spacing * size * [...String(text)].length;
}

// fitSize is the largest size, from max down to min, at which `text` fits
// in `width` on one line.
function fitSize(text, width, max, min, weight, spacing = 0) {
  let size = max;
  while (size > min && measure(text, size, weight, spacing) > width) size -= 1;
  return size;
}

// oneLine fits `text` on one line in `width`: shrunk down to `min`, and
// only cut with an ellipsis when even that is too wide.
function oneLine(text, width, max, min, weight, spacing = 0) {
  const size = fitSize(text, width, max, min, weight, spacing);
  let line = String(text).trim();
  if (measure(line, size, weight, spacing) <= width) return { size, line };
  while (line.length > 1 && measure(`${line}…`, size, weight, spacing) > width) line = line.slice(0, -1);
  return { size, line: `${line.trimEnd()}…` };
}

const text = (x, y, size, weight, fill, s, extra = '') =>
  `<text x="${x}" y="${y.toFixed(1)}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" ${extra}>${esc(s)}</text>`;

// The code in its look (without its caption), placed at x, y, `width` wide.
function codeArt(url, look, x, y, width) {
  const svg = qrMarkSvg(url, { ...look, caption: false });
  const [, vw, vh] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  const height = (width * Number(vh)) / Number(vw);
  const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  return {
    height,
    svg: `<svg x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${width.toFixed(1)}" height="${height.toFixed(1)}" viewBox="0 0 ${vw} ${vh}">${inner}</svg>`,
  };
}

// formatSize is the artwork's size in its own units: 1000 wide, and as tall
// as the format's proportions.
export function formatSize(format) {
  const [w, h] = format.mm || format.px;
  return { W: 1000, H: Math.round((1000 * h) / w) };
}

// formatArtSvg draws a packet in a format and look. packet: {title,
// deep_link_url, items, merchant, allow_node_as_delivery}.
export function formatArtSvg(packet, format, look = DEFAULT_LOOK) {
  if (format.layout === 'sticker') return stickerArtSvg(packet, format, look);
  if (format.layout === 'stand') return standArtSvg(packet, format, look);
  const { W, H } = formatSize(format);
  const call = MARK_CALL[look.mark] || MARK_CALL.shop;
  const pad = 70;
  const merchant = packet.merchant ? (packet.merchant.name || packet.merchant.provider_id) : '';
  let out = '';

  // Header band: the QRION wordmark and the packet's name, on one line --
  // the longer the name, the smaller it's set.
  const t = oneLine(packet.title || 'Your packet', W - pad * 2, 84, 14, 300, -0.012);
  let y = pad + 36;
  out += wordmarkSvg(pad, y, 44, ON_NAVY, { anchor: 'start' });
  y += 30 + t.size * 1.12;
  out += text(pad, y, t.size, 300, '#FFFFFF', t.line, `letter-spacing="${(-0.012 * t.size).toFixed(2)}"`);
  const band = y + Math.max(44, t.size * 0.6);
  out = `<rect width="${W}" height="${band}" fill="${NAVY}"/>` + out;

  // Footer: who delivers, and the ION mark.
  const foot = 96;
  const footY = H - foot;
  out += `<rect y="${footY}" width="${W}" height="${foot}" fill="${MIST}"/>`;
  const how = packet.allow_node_as_delivery ? 'Pickup or delivery' : 'Pickup';
  // Room up to the wordmark at the right.
  const f = oneLine(merchant ? `${how} · ${merchant}` : how, W - pad * 2 - 200, 26, 16, 600);
  out += text(pad, footY + 58, f.size, 600, INK, f.line);
  out += wordmarkSvg(W - pad, footY + 62, 38, ON_WHITE, { anchor: 'end' });

  // The rest: the call to scan, the code, its line, then products or the
  // link.
  const scanEn = ` · ${call[1]}`;
  const scan = fitSize(`${call[0]}${scanEn}`, W - pad * 2, 40, 22, 700);
  const above = {
    h: scan * 2.1,
    svg: y0 => `<text x="${W / 2}" y="${(y0 + scan * 1.2).toFixed(1)}" font-family="${FONT}" font-size="${scan}" font-weight="700" fill="${INK}" text-anchor="middle">${esc(call[0])}<tspan font-weight="400" fill="${GREY}">${esc(scanEn)}</tspan></text>`,
  };
  const below = [];
  const names = (packet.items || []).slice(0, format.products).map(it => it.display_name);
  const more = (packet.items || []).length - names.length;
  if (format.px) {
    const l = oneLine(packet.deep_link_url.replace(/^https?:\/\//, ''), W - pad * 2, 30, 16, 600);
    below.push({ h: 60, svg: y0 => text(W / 2, y0 + 44, l.size, 600, GREEN, l.line, 'text-anchor="middle"') });
  }
  below.push({ h: 64, svg: y0 => text(W / 2, y0 + 46, 34, 700, GREEN, TAGLINE, 'text-anchor="middle"') });
  if (names.length) {
    const rows = Math.ceil(names.length / 2);
    below.push({
      h: 70 + rows * 44 + (more > 0 ? 40 : 0),
      svg: y0 => {
        let s = `<line x1="${pad}" x2="${W - pad}" y1="${y0 + 14}" y2="${y0 + 14}" stroke="#C7D0DF" stroke-width="2" stroke-dasharray="8 8"/>`;
        s += text(pad, y0 + 54, 20, 800, GREY, 'ISI PAKET · IN THIS PACKET', 'letter-spacing="3"');
        // One size for every name: the largest at which each fits its
        // column on one line.
        const colW = (W - pad * 2) / 2 - 20;
        const size = Math.min(...names.map(n => fitSize(n, colW, 26, 13, 600)));
        names.forEach((n, i) => {
          const col = i % 2;
          const row = Math.floor(i / 2);
          s += text(pad + col * ((W - pad * 2) / 2), y0 + 98 + row * 44, size, 600, INK, oneLine(n, colW, size, size, 600).line);
        });
        if (more > 0) s += text(pad, y0 + 98 + rows * 44, 22, 500, GREY, `and ${more} more`);
        return s;
      },
    });
  }
  const belowH = above.h + below.reduce((a, b) => a + b.h, 0);
  const room = footY - band;
  let qrW = W * format.qr;
  const qrH = r => r * (codeArt(packet.deep_link_url, look, 0, 0, 100).height / 100);
  // Shrink the code if the products would not fit.
  while (qrW > 300 && qrH(qrW) + belowH + 80 > room) qrW -= 20;
  const block = qrH(qrW) + belowH;
  let cy = band + Math.max(30, (room - block) / 2);
  out += above.svg(cy);
  cy += above.h;
  const code = codeArt(packet.deep_link_url, look, (W - qrW) / 2, cy, qrW);
  out += code.svg;
  cy += code.height;
  for (const b of below) { out += b.svg(cy); cy += b.h; }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`
    + `<title>${esc(packet.title || '')}</title>`
    + `<rect width="${W}" height="${H}" fill="#FFFFFF"/>`
    + out
    + '</svg>';
}

// standArtSvg draws the table stand, as on a café table: the call to
// action, the code, the tagline, the packet's name and the wordmark, on the
// look's own background (navy for reverse).
function standArtSvg(packet, format, look) {
  const { W, H } = formatSize(format);
  const p = paletteOf(look.mark === 'plain' ? 'full' : look.colour);
  const soft = p.bg === '#FFFFFF' ? GREY : '#C9D3E3';
  const call = MARK_CALL[look.mark] || MARK_CALL.shop;
  const pad = 80;
  const c = oneLine(call[0].toUpperCase(), (W - pad * 2) * 0.9, 66, 24, 800, 0.02);
  const en = oneLine(call[1], W - pad * 2, 36, 16, 400);
  const tag = oneLine(TAGLINE, W - pad * 2, 42, 18, 600);
  const t = oneLine(packet.title || 'Your packet', W - pad * 2, 32, 14, 600);
  let y = pad + c.size;
  let out = text(W / 2, y, c.size, 800, p.frame, c.line, `text-anchor="middle" letter-spacing="${(0.02 * c.size).toFixed(2)}"`);
  y += 16 + en.size;
  out += text(W / 2, y, en.size, 400, soft, en.line, 'text-anchor="middle"');
  const top = y + 50;
  // Under the code: tagline, name and wordmark.
  const bottom = 40 + tag.size + 24 + t.size + 70 + 60 + pad;
  const room = H - top - bottom;
  const unit = codeArt(packet.deep_link_url, look, 0, 0, 100).height / 100;
  const qrW = Math.min(W * 0.8, room / unit);
  out += codeArt(packet.deep_link_url, look, (W - qrW) / 2, top + (room - qrW * unit) / 2, qrW).svg;
  y = top + room + 40 + tag.size;
  out += text(W / 2, y, tag.size, 600, p.tag, tag.line, 'text-anchor="middle"');
  y += 24 + t.size;
  out += text(W / 2, y, t.size, 600, soft, t.line, 'text-anchor="middle"');
  out += wordmarkSvg(W / 2, H - pad, 60, p);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`
    + `<title>${esc(packet.title || '')}</title>`
    + `<rect width="${W}" height="${H}" fill="${p.bg}"/>`
    + out
    + '</svg>';
}

// stickerArtSvg draws the packaging sticker: a landscape label with the
// code on the left and, on the right, the wordmark, the packet's name, the
// call to action and the tagline.
function stickerArtSvg(packet, format, look) {
  const { W, H } = formatSize(format);
  const call = MARK_CALL[look.mark] || MARK_CALL.shop;
  const pad = 36;
  // The code as tall as the label allows.
  const unit = codeArt(packet.deep_link_url, look, 0, 0, 100).height / 100;
  const qrW = Math.min(W * 0.42, (H - pad * 2) / unit);
  const code = codeArt(packet.deep_link_url, look, pad, (H - qrW * unit) / 2, qrW);
  const x = pad + qrW + 40;
  const w = W - x - pad;
  // Capitals in a wider font than measured need room to spare.
  const t = oneLine(packet.title || 'Your packet', w, 50, 18, 700);
  const c = oneLine(call[0].toUpperCase(), w * 0.9, 40, 16, 800, 0.02);
  const en = oneLine(call[1], w, 28, 14, 400);
  const tag = oneLine(TAGLINE, w, 30, 14, 600);
  // The text block, centred on the label: wordmark, name, call, English,
  // tagline.
  const block = 50 + (30 + t.size) + (24 + c.size) + (10 + en.size) + (30 + tag.size);
  let y = (H - block) / 2 + 42;
  let out = wordmarkSvg(x, y, 50, ON_WHITE, { anchor: 'start' });
  y += 30 + t.size;
  out += text(x, y, t.size, 700, INK, t.line);
  y += 24 + c.size;
  out += text(x, y, c.size, 800, NAVY, c.line, `letter-spacing="${(0.02 * c.size).toFixed(2)}"`);
  y += 10 + en.size;
  out += text(x, y, en.size, 400, GREY, en.line);
  y += 30 + tag.size;
  out += text(x, y, tag.size, 600, GREEN, tag.line);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`
    + `<title>${esc(packet.title || '')}</title>`
    + `<rect width="${W}" height="${H}" fill="#FFFFFF"/>`
    + code.svg + out
    + '</svg>';
}

// codeWidthMm is how wide the code prints on a paper format, in mm.
export function codeWidthMm(packet, format, look = DEFAULT_LOOK) {
  if (!format.mm) return null;
  const svg = formatArtSvg(packet, format, look);
  const m = [...svg.matchAll(/<svg x="[\d.]+" y="[\d.]+" width="([\d.]+)"/g)][0];
  return m ? Math.round((Number(m[1]) / 1000) * format.mm[0]) : null;
}
