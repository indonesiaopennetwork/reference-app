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
const CHAR_EM = 0.56; // rough average glyph width, in ems

// wrap breaks text into at most `lines` lines of about `width` units at
// `size`, the last cut with an ellipsis if the text runs on.
function wrap(text, size, width, lines) {
  const max = Math.max(4, Math.floor(width / (CHAR_EM * size)));
  const all = [];
  for (const w of String(text).trim().split(/\s+/)) {
    const last = all[all.length - 1];
    if (last !== undefined && `${last} ${w}`.length <= max) all[all.length - 1] = `${last} ${w}`;
    else all.push(w.length > max ? `${w.slice(0, max - 1)}…` : w);
  }
  if (all.length <= lines) return all;
  const kept = all.slice(0, lines);
  kept[lines - 1] = `${kept[lines - 1].slice(0, max - 1).trimEnd()}…`;
  return kept;
}

// title picks the largest size (of `sizes`) at which the name fits in two
// lines, else the smallest with an ellipsis.
function fitTitle(text, width, sizes) {
  for (const size of sizes) {
    const lines = wrap(text, size, width, 2);
    if (!lines.some(l => l.endsWith('…'))) return { size, lines };
  }
  const size = sizes[sizes.length - 1];
  return { size, lines: wrap(text, size, width, 2) };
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

  // Header band: kicker, the packet's name, the call to scan.
  const t = fitTitle(packet.title || 'Your packet', W - pad * 2, [84, 76, 68, 60, 52]);
  let y = pad + 34;
  out += text(pad, y, 26, 800, MINT, 'OLEH-OLEH INDONESIA', 'letter-spacing="5"');
  y += 26;
  t.lines.forEach(l => { y += t.size * 1.12; out += text(pad, y, t.size, 300, '#FFFFFF', l, 'letter-spacing="-1.5"'); });
  y += 58;
  out += `<text x="${pad}" y="${y.toFixed(1)}" font-family="${FONT}" font-size="34" font-weight="700" fill="#FFFFFF">Scan untuk belanja<tspan font-weight="400" fill="#C7D0DF"> · Scan to shop</tspan></text>`;
  const band = y + 48;
  out = `<rect width="${W}" height="${band}" fill="${NAVY}"/>` + out;

  // Footer: who delivers, and the ION mark.
  const foot = 96;
  const footY = H - foot;
  out += `<rect y="${footY}" width="${W}" height="${foot}" fill="${MIST}"/>`;
  const how = packet.allow_node_as_delivery ? 'Pickup or delivery' : 'Pickup';
  out += text(pad, footY + 58, 26, 600, INK, merchant ? `${how} · ${merchant}` : how);
  out += text(W - pad, footY + 58, 22, 500, GREY, 'Powered by ', 'text-anchor="end" dx="-62"');
  out += text(W - pad, footY + 60, 32, 800, NAVY, 'ION', 'text-anchor="end"');

  // The rest: the code, its line, then products or the link.
  const below = [];
  const names = (packet.items || []).slice(0, format.products).map(it => it.display_name);
  const more = (packet.items || []).length - names.length;
  if (format.key === 'digital') below.push({ h: 60, svg: y0 => text(W / 2, y0 + 44, 30, 600, GREEN, packet.deep_link_url.replace(/^https?:\/\//, ''), 'text-anchor="middle"') });
  below.push({ h: 64, svg: y0 => text(W / 2, y0 + 46, 34, 700, INK, 'Pindai · Pesan · Terima', 'text-anchor="middle"') });
  if (names.length) {
    const rows = Math.ceil(names.length / 2);
    below.push({
      h: 70 + rows * 44 + (more > 0 ? 40 : 0),
      svg: y0 => {
        let s = `<line x1="${pad}" x2="${W - pad}" y1="${y0 + 14}" y2="${y0 + 14}" stroke="#C7D0DF" stroke-width="2" stroke-dasharray="8 8"/>`;
        s += text(pad, y0 + 54, 20, 800, GREY, 'ISI PAKET · IN THIS PACKET', 'letter-spacing="3"');
        names.forEach((n, i) => {
          const col = i % 2;
          const row = Math.floor(i / 2);
          s += text(pad + col * ((W - pad * 2) / 2), y0 + 98 + row * 44, 26, 600, INK, wrap(n, 26, (W - pad * 2) / 2 - 20, 1)[0]);
        });
        if (more > 0) s += text(pad, y0 + 98 + rows * 44, 22, 500, GREY, `and ${more} more`);
        return s;
      },
    });
  }
  const belowH = below.reduce((a, b) => a + b.h, 0);
  const room = footY - band;
  let qrW = W * format.qr;
  const qrH = r => r * (bag(packet.deep_link_url, 0, 0, 100).height / 100);
  // Shrink the code if the products would not fit.
  while (qrW > 300 && qrH(qrW) + belowH + 80 > room) qrW -= 20;
  const block = qrH(qrW) + belowH;
  let cy = band + Math.max(30, (room - block) / 2);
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
