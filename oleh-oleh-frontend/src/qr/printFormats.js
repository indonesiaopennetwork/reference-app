// The Publisher's print formats: one packet's QR laid out as a standee, a
// tabletop card, a room card or a social post. Each is drawn as one SVG, so
// the same artwork is previewed, printed (at its paper size) and, for the
// digital format, saved as a PNG.

import { brandedQrSvg } from './brandedQr.js';

const NAVY = '#1A2B4C';
const INK = '#0B1426';
const GREEN = '#006E36';
const MINT = '#7FE0A8';
const GREY = '#4A5A74';
const MIST = '#F6F8FB';
const FONT = "'Plus Jakarta Sans', 'Segoe UI', Arial, Helvetica, sans-serif";

// key, chip label, note, and either a paper size in mm or a size in px.
// products: how many product names fit under the code.
export const PRINT_FORMATS = [
  { key: 'standee', label: 'Large standee', paper: 'A1', mm: [594, 841], qr: 0.5, products: 6,
    note: 'A1, for hotel lobbies and airport kiosks.' },
  { key: 'tabletop', label: 'Tabletop display', paper: 'A5', mm: [148, 210], qr: 0.52, products: 4,
    note: 'A5, for breakfast tables and counters.' },
  { key: 'card', label: 'Printed card', paper: 'A6', mm: [105, 148], qr: 0.6, products: 0,
    note: 'A6, for rooms and welcome kits.' },
  { key: 'digital', label: 'Digital campaign', px: [1080, 1350], qr: 0.5, products: 0,
    note: '1080 × 1350 for social posts, with the link written under the code for people already on their phone.' },
];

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

// The branded bag (without its caption), placed at x, y, `width` wide.
function bag(url, x, y, width) {
  const svg = brandedQrSvg(url, { caption: false });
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

// formatArtSvg draws a packet in a format. packet: {title, deep_link_url,
// items, merchant, allow_node_as_delivery}.
export function formatArtSvg(packet, format) {
  const { W, H } = formatSize(format);
  const pad = 70;
  const merchant = packet.merchant ? (packet.merchant.name || packet.merchant.provider_id) : '';
  let out = '';

  // Header band: kicker and the packet's name, on one line -- the longer
  // the name, the smaller it's set.
  const t = oneLine(packet.title || 'Your packet', W - pad * 2, 84, 14, 300, -0.012);
  let y = pad + 34;
  out += text(pad, y, 26, 800, MINT, 'OLEH-OLEH INDONESIA', 'letter-spacing="5"');
  y += 26 + t.size * 1.12;
  out += text(pad, y, t.size, 300, '#FFFFFF', t.line, `letter-spacing="${(-0.012 * t.size).toFixed(2)}"`);
  const band = y + Math.max(44, t.size * 0.6);
  out = `<rect width="${W}" height="${band}" fill="${NAVY}"/>` + out;

  // Footer: who delivers, and the ION mark.
  const foot = 96;
  const footY = H - foot;
  out += `<rect y="${footY}" width="${W}" height="${foot}" fill="${MIST}"/>`;
  const how = packet.allow_node_as_delivery ? 'Pickup or delivery' : 'Pickup';
  // Room up to "Powered by ION" at the right.
  const f = oneLine(merchant ? `${how} · ${merchant}` : how, W - pad * 2 - 230, 26, 16, 600);
  out += text(pad, footY + 58, f.size, 600, INK, f.line);
  out += text(W - pad, footY + 58, 22, 500, GREY, 'Powered by ', 'text-anchor="end" dx="-62"');
  out += text(W - pad, footY + 60, 32, 800, NAVY, 'ION', 'text-anchor="end"');

  // The rest: the call to scan, the code, its line, then products or the
  // link.
  const scanEn = ' · Scan to shop';
  const scan = fitSize(`Scan untuk belanja${scanEn}`, W - pad * 2, 40, 22, 700);
  const above = {
    h: scan * 2.1,
    svg: y0 => `<text x="${W / 2}" y="${(y0 + scan * 1.2).toFixed(1)}" font-family="${FONT}" font-size="${scan}" font-weight="700" fill="${INK}" text-anchor="middle">Scan untuk belanja<tspan font-weight="400" fill="${GREY}">${scanEn}</tspan></text>`,
  };
  const below = [];
  const names = (packet.items || []).slice(0, format.products).map(it => it.display_name);
  const more = (packet.items || []).length - names.length;
  if (format.key === 'digital') {
    const l = oneLine(packet.deep_link_url.replace(/^https?:\/\//, ''), W - pad * 2, 30, 16, 600);
    below.push({ h: 60, svg: y0 => text(W / 2, y0 + 44, l.size, 600, GREEN, l.line, 'text-anchor="middle"') });
  }
  below.push({ h: 64, svg: y0 => text(W / 2, y0 + 46, 34, 700, INK, 'Pindai · Pesan · Terima', 'text-anchor="middle"') });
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
  const qrH = r => r * (bag(packet.deep_link_url, 0, 0, 100).height / 100);
  // Shrink the code if the products would not fit.
  while (qrW > 300 && qrH(qrW) + belowH + 80 > room) qrW -= 20;
  const block = qrH(qrW) + belowH;
  let cy = band + Math.max(30, (room - block) / 2);
  out += above.svg(cy);
  cy += above.h;
  const code = bag(packet.deep_link_url, (W - qrW) / 2, cy, qrW);
  out += code.svg;
  cy += code.height;
  for (const b of below) { out += b.svg(cy); cy += b.h; }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`
    + `<title>${esc(packet.title || '')}</title>`
    + `<rect width="${W}" height="${H}" fill="#FFFFFF"/>`
    + out
    + '</svg>';
}

// codeWidthMm is how wide the bag prints on a paper format, in mm.
export function codeWidthMm(packet, format) {
  if (!format.mm) return null;
  const svg = formatArtSvg(packet, format);
  const m = [...svg.matchAll(/<svg x="[\d.]+" y="[\d.]+" width="([\d.]+)"/g)][0];
  return m ? Math.round((Number(m[1]) / 1000) * format.mm[0]) : null;
}
