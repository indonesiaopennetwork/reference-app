import qrcode from 'qrcode-generator';

// A packet's QR in the QRION identity (Indonesia Open Network's QR brand:
// "One QR. Endless possibilities."). Every look encodes the same link -- the
// packet's deep_link_url, which opens the scan page -- and comes in:
//
//   mark    shop    the code in a shopping bag, a bag in the middle:
//                   "Pindai untuk Belanja" (shops, restaurants, packaging)
//           redeem  the code in a ticket, a ticket in the middle:
//                   "Tunjukkan untuk Redeem" (tickets, events, reservations)
//           ion     the master mark: the code alone with ION in the middle
//                   and the QRION wordmark under it (also for small prints)
//           plain   a plain black code, for anywhere a brand doesn't fit
//   colour  full    Deep Navy with Signature Green
//           navy    navy only, for one-colour print
//           reverse knocked out: white on navy
//
// The branded marks use error correction H, so the logo in the middle (well
// under H's 30% recovery) doesn't stop them scanning; the finder patterns
// and a quiet zone of at least three modules are always kept.

export const NAVY = '#0D2746';
export const GREEN = '#05C356'; // Signature Green: wordmark and print
// A deeper green inside the code: dark enough for every scanner to read as a
// dark module.
const CODE_GREEN = '#03963F';
// The tagline on white: Signature Green is too light for small text.
const TAG_GREEN = '#12A150';
const WHITE = '#FFFFFF';
const FONT = "'Plus Jakarta Sans', 'Segoe UI', Arial, Helvetica, sans-serif";

export const QR_MARKS = [
  { key: 'shop', label: 'Shop', title: 'Pindai untuk Belanja: scan to shop' },
  { key: 'redeem', label: 'Redeem', title: 'Tunjukkan untuk Redeem: show to redeem' },
  { key: 'ion', label: 'ION', title: 'The QRION master mark, also for small prints' },
  { key: 'plain', label: 'Plain', title: 'A plain black code' },
];
export const QR_COLOURS = [
  { key: 'full', label: 'Full colour' },
  { key: 'navy', label: 'Navy' },
  { key: 'reverse', label: 'Reverse' },
];
export const DEFAULT_LOOK = { mark: 'shop', colour: 'full' };

// The call to action each mark carries: Indonesian, then English.
export const MARK_CALL = {
  shop: ['Pindai untuk Belanja', 'Scan to shop'],
  redeem: ['Tunjukkan untuk Redeem', 'Show to redeem'],
  ion: ['Pindai untuk Belanja', 'Scan to shop'],
  plain: ['Pindai untuk Belanja', 'Scan to shop'],
};
export const TAGLINE = 'Aplikasi Anda. Pilihan Anda.';

// The colours of each colourway: background, code, accent modules, finder
// eyes, frame and text, tagline, and the wordmark's two halves.
const PALETTES = {
  full: { bg: WHITE, ink: NAVY, accent: CODE_GREEN, eye: CODE_GREEN, frame: NAVY, tag: TAG_GREEN, wmQr: NAVY, wmIon: GREEN },
  navy: { bg: WHITE, ink: NAVY, accent: NAVY, eye: NAVY, frame: NAVY, tag: NAVY, wmQr: NAVY, wmIon: NAVY },
  reverse: { bg: NAVY, ink: WHITE, accent: WHITE, eye: WHITE, frame: WHITE, tag: GREEN, wmQr: WHITE, wmIon: GREEN },
};
export const paletteOf = colour => PALETTES[colour] || PALETTES.full;

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f2 = n => n.toFixed(2);

// wordmarkSvg is the QRION wordmark centred on x, its baseline at y: "QR"
// and "ION" in the palette's two colours, with "INDONESIA OPEN NETWORK"
// under it when sub is set.
export function wordmarkSvg(x, y, size, p, { sub = false, anchor = 'middle' } = {}) {
  let s = `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${FONT}" font-size="${size}" font-weight="900" letter-spacing="${f2(-0.02 * size)}">`
    + `<tspan fill="${p.wmQr}">QR</tspan><tspan fill="${p.wmIon}">ION</tspan></text>`;
  if (sub) {
    s += `<text x="${x}" y="${f2(y + size * 0.42)}" text-anchor="${anchor}" font-family="${FONT}" font-size="${f2(size * 0.235)}" font-weight="600" letter-spacing="${f2(size * 0.012)}" fill="${p.wmQr}">INDONESIA OPEN NETWORK</text>`;
  }
  return s;
}

// The bag's outline: a trapezoid, narrow at the top, with rounded corners.
function roundedPath(corners, r) {
  const pt = (a, b, d) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + ((b[0] - a[0]) * d) / len, a[1] + ((b[1] - a[1]) * d) / len];
  };
  let d = '';
  corners.forEach((c, i) => {
    const prev = corners[(i + corners.length - 1) % corners.length];
    const next = corners[(i + 1) % corners.length];
    const a = pt(c, prev, r);
    const b = pt(c, next, r);
    d += `${i === 0 ? 'M' : 'L'}${a[0].toFixed(1)} ${a[1].toFixed(1)} Q${c[0]} ${c[1]} ${b[0].toFixed(1)} ${b[1].toFixed(1)} `;
  });
  return `${d}Z`;
}

// The ticket's outline: a rounded rectangle with a half-round notch in the
// middle of each side.
function ticketPath(x0, y0, x1, y1, r, notch) {
  const my = (y0 + y1) / 2;
  return `M${x0 + r} ${y0} H${x1 - r} Q${x1} ${y0} ${x1} ${y0 + r} V${my - notch} A${notch} ${notch} 0 0 0 ${x1} ${my + notch} `
    + `V${y1 - r} Q${x1} ${y1} ${x1 - r} ${y1} H${x0 + r} Q${x0} ${y1} ${x0} ${y1 - r} V${my + notch} A${notch} ${notch} 0 0 0 ${x0} ${my - notch} `
    + `V${y0 + r} Q${x0} ${y0} ${x0 + r} ${y0} Z`;
}

// The logos in the middle of the code (lucide's shopping-bag and ticket, 24
// units), drawn in colour within a box `size` wide at x, y.
const ICONS = {
  shop: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  redeem: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
};
function iconSvg(name, x, y, size, colour) {
  const s = (size * 0.8) / 24;
  const off = (size - 24 * s) / 2;
  return `<g transform="translate(${f2(x + off)} ${f2(y + off)}) scale(${s.toFixed(3)})" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>`;
}

// accent picks about one dark module in nine to draw in green, always the
// same ones for the same code.
const accent = (r, c) => (((r * 73856093) ^ (c * 19349663) ^ (r * c * 83492791)) >>> 0) % 9 === 0;

// codeSvg draws the code `size` wide at x0, y0: rounded finder patterns,
// square modules (green accents in full colour), and the middle cleared for
// the mark's logo.
function codeSvg(qr, x0, y0, size, mark, p) {
  const n = qr.getModuleCount();
  const m = size / n;
  const inFinder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  // The middle kept clear: a square for an icon, a wider band for "ION".
  const cw = mark === 'ion' ? (Math.round(n * 0.32) | 1) : (Math.round(n * 0.22) | 1);
  const ch = mark === 'ion' ? (Math.round(n * 0.18) | 1) : cw;
  const r0 = Math.floor((n - ch) / 2);
  const c0 = Math.floor((n - cw) / 2);
  const inLogo = (r, c) => r >= r0 && r < r0 + ch && c >= c0 && c < c0 + cw;

  // Each row's runs of one colour as one rectangle; they overlap the next a
  // little so the blocks join without hairline seams.
  const ov = m * 0.12;
  const runs = { ink: '', accent: '' };
  const kind = (r, c) => {
    if (!qr.isDark(r, c) || inFinder(r, c) || inLogo(r, c)) return null;
    return p.accent !== p.ink && accent(r, c) ? 'accent' : 'ink';
  };
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const k = kind(r, c);
      if (!k) continue;
      let e = c;
      while (e + 1 < n && kind(r, e + 1) === k) e++;
      runs[k] += `<rect x="${f2(x0 + c * m)}" y="${f2(y0 + r * m)}" width="${f2((e - c + 1) * m + ov)}" height="${f2(m + ov)}"/>`;
      c = e;
    }
  }
  const finder = (r, c) => {
    const x = x0 + c * m;
    const y = y0 + r * m;
    return `<rect x="${f2(x + m / 2)}" y="${f2(y + m / 2)}" width="${f2(6 * m)}" height="${f2(6 * m)}" rx="${f2(m * 1.3)}" fill="none" stroke="${p.ink}" stroke-width="${f2(m)}"/>`
      + `<rect x="${f2(x + 2 * m)}" y="${f2(y + 2 * m)}" width="${f2(3 * m)}" height="${f2(3 * m)}" rx="${f2(m * 0.7)}" fill="${p.eye}"/>`;
  };
  let logo;
  if (mark === 'ion') {
    const fs = Math.min(ch * m * 0.66, (cw * m * 0.86) / 1.95);
    logo = `<text x="${f2(x0 + (c0 + cw / 2) * m)}" y="${f2(y0 + (r0 + ch / 2) * m + fs * 0.36)}" text-anchor="middle" font-family="${FONT}" font-size="${f2(fs)}" font-weight="800" letter-spacing="${f2(fs * 0.02)}" fill="${p.ink}">ION</text>`;
  } else {
    logo = iconSvg(mark, x0 + c0 * m, y0 + r0 * m, cw * m, p.ink);
  }
  return `<g fill="${p.ink}">${runs.ink}</g>`
    + (runs.accent ? `<g fill="${p.accent}">${runs.accent}</g>` : '')
    + finder(0, 0) + finder(0, n - 7) + finder(n - 7, 0)
    + logo;
}

// The packet's name, printed above the code so printed QRs can be told
// apart, on one line, or two for a long name.
const TITLE_WIDTH = 900; // of the 1000-wide image
const CHAR_EM = 0.58; // rough average glyph width of the bold font, in ems
const fits = (t, size) => t.length * CHAR_EM * size <= TITLE_WIDTH;

// cut shortens text to fit at size, ending in an ellipsis.
function cut(text, size) {
  if (fits(text, size)) return text;
  const max = Math.floor(TITLE_WIDTH / (CHAR_EM * size)) - 1;
  return `${text.slice(0, max).trimEnd()}…`;
}

// titleBlock lays the name out: one line, shrinking from 68 down to 52;
// else two lines split at the word nearest the middle, shrinking down to
// 44, the second line cut with an ellipsis if still too long. Returns the
// SVG text and the height it takes (the band the code moves down by).
function titleBlock(title, fill = NAVY) {
  const text = String(title).trim().replace(/\s+/g, ' ');
  const line = (t, y, size) => `<text x="500" y="${y}" text-anchor="middle" font-family="${FONT}" font-size="${size}" font-weight="800" fill="${fill}">${esc(t)}</text>`;
  for (let size = 68; size >= 52; size -= 2) {
    if (fits(text, size)) return { svg: line(text, 105, size), band: 150 };
  }
  const words = text.split(' ');
  const gap = i => Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
  let best = 1;
  for (let i = 2; i < words.length; i++) if (gap(i) < gap(best)) best = i;
  const a = words.slice(0, best).join(' ');
  const b = words.slice(best).join(' ');
  let size = 60;
  while (size > 44 && !(fits(a, size) && fits(b, size))) size -= 2;
  return { svg: line(cut(a, size), 95, size) + line(cut(b, size), 95 + size * 1.15, size), band: Math.round(130 + size * 1.15) };
}

// The caption under a framed mark: its call to action, the tagline, and the
// QRION wordmark. Returns the SVG and the height it takes, from y.
function captionSvg(mark, y, p) {
  const call = MARK_CALL[mark][0].toUpperCase();
  // As large as fits the width: bold capitals run about 0.74 em each.
  const size = Math.min(66, Math.floor(930 / (call.length * 0.74)));
  return {
    svg: `<text x="500" y="${y + 70}" text-anchor="middle" font-family="${FONT}" font-size="${size}" font-weight="800" letter-spacing="1" fill="${p.frame}">${esc(call)}</text>`
      + `<text x="500" y="${y + 140}" text-anchor="middle" font-family="${FONT}" font-size="46" font-weight="600" fill="${p.tag}">${TAGLINE}</text>`
      + wordmarkSvg(500, y + 235, 54, p),
    h: 280,
  };
}

// qrMarkSvg returns a packet's QR in a look ({mark, colour}) as SVG markup.
// caption: false leaves out the text under the mark (formats print their
// own). title: the packet's name, printed above (omitted when empty).
export function qrMarkSvg(url, { mark = 'shop', colour = 'full', caption = true, title = '' } = {}) {
  if (mark === 'plain') return plainQrSvg(url, { title });
  const p = paletteOf(colour);
  const qr = qrcode(0, 'H');
  qr.addData(url);
  qr.make();

  const W = 1000;
  const head = title ? titleBlock(title, p.frame) : { svg: '', band: 0 };
  let body;
  let bodyH;
  if (mark === 'shop') {
    const bag = roundedPath([[205, 250], [795, 250], [855, 900], [145, 900]], 70);
    body = `<path d="${bag}" fill="${p.bg}" stroke="${p.frame}" stroke-width="34" stroke-linejoin="round"/>`
      + `<path d="M385 275 V215 A115 115 0 0 1 615 215 V275" fill="none" stroke="${p.frame}" stroke-width="44" stroke-linecap="round"/>`
      + codeSvg(qr, 260, 325, 480, mark, p);
    bodyH = 950;
  } else if (mark === 'redeem') {
    body = `<path d="${ticketPath(110, 60, 890, 760, 64, 62)}" fill="${p.bg}" stroke="${p.frame}" stroke-width="32" stroke-linejoin="round"/>`
      + codeSvg(qr, 260, 170, 480, mark, p);
    bodyH = 830;
  } else {
    body = codeSvg(qr, 180, 50, 640, mark, p);
    bodyH = 740;
  }
  let foot = { svg: '', h: 0 };
  if (caption) {
    foot = mark === 'ion'
      ? { svg: wordmarkSvg(500, bodyH + 85, 120, p, { sub: true }), h: 190 }
      : captionSvg(mark, bodyH, p);
  }
  const H = head.band + bodyH + foot.h;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`
    + `<title>${esc(url)}</title>`
    + `<rect width="${W}" height="${H}" fill="${p.bg}"/>`
    + head.svg
    + `<g transform="translate(0 ${head.band})">${body}${foot.svg}</g>`
    + '</svg>';
}

// plainQrSvg returns a plain black-on-white code for url, with the usual
// four-module quiet zone, and the packet's name above it when title is set.
// Same link as the branded ones; error correction M, as qr-service's own.
export function plainQrSvg(url, { title = '' } = {}) {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount();
  const W = 1000;
  const m = W / (n + 8);
  const head = title ? titleBlock(title) : { svg: '', band: 0 };
  const top = head.band;
  let modules = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      let e = c;
      while (e + 1 < n && qr.isDark(r, e + 1)) e++;
      modules += `<rect x="${((c + 4) * m).toFixed(2)}" y="${(top + (r + 4) * m).toFixed(2)}" width="${((e - c + 1) * m + 0.4).toFixed(2)}" height="${(m + 0.4).toFixed(2)}"/>`;
      c = e;
    }
  }
  const H = W + top;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`
    + `<title>${esc(url)}</title>`
    + `<rect width="${W}" height="${H}" fill="#fff"/>`
    + head.svg
    + `<g fill="#000">${modules}</g>`
    + '</svg>';
}

// fileSlug turns a packet's name into a file-name part:
// "Kos Melati – Paket Malam" -> "kos-melati-paket-malam".
export function fileSlug(title) {
  return String(title || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

export const svgDataUrl = svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

// svgToPng draws an SVG onto a canvas `width` pixels wide.
export function svgToPng(svg, width) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = Math.round((width * img.naturalHeight) / img.naturalWidth);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not draw the PNG'))), 'image/png');
    };
    img.onerror = () => reject(new Error('Could not draw the PNG'));
    img.src = svgDataUrl(svg);
  });
}

// The look a packet's QR was last given here, kept in this browser.
const LOOK_KEY = id => `qrion-look:${id}`;
export function loadLook(id) {
  try {
    const v = JSON.parse(localStorage.getItem(LOOK_KEY(id)) || 'null');
    if (v && QR_MARKS.some(m => m.key === v.mark) && QR_COLOURS.some(c => c.key === v.colour)) return v;
  } catch { /* none kept */ }
  return DEFAULT_LOOK;
}
export function saveLook(id, look) {
  try { localStorage.setItem(LOOK_KEY(id), JSON.stringify(look)); } catch { /* private mode */ }
}
