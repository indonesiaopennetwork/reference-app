import qrcode from 'qrcode-generator';

// The branded packet QR: the code drawn inside a shopping bag with a green
// handle, rounded navy modules, green finder centres and a cart in the
// middle, with "Scan untuk Belanja · Scan to Shop · Powered by ION" below.
// It encodes the same link as qr-service's plain code (the packet's
// deep_link_url), at error correction H so the cart logo in the middle (well
// under H's 30% recovery) doesn't stop it scanning.

const NAVY = '#13254A';
const GREEN = '#0A9A4A';
const FONT = "'Plus Jakarta Sans', 'Segoe UI', Arial, Helvetica, sans-serif";

// The bag's outline: a trapezoid, narrow at the top, with rounded corners.
function bagPath(tl, tr, br, bl, r) {
  const pt = (a, b, d) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + ((b[0] - a[0]) * d) / len, a[1] + ((b[1] - a[1]) * d) / len];
  };
  const corners = [tl, tr, br, bl];
  let d = '';
  corners.forEach((c, i) => {
    const prev = corners[(i + 3) % 4];
    const next = corners[(i + 1) % 4];
    const a = pt(c, prev, r);
    const b = pt(c, next, r);
    d += `${i === 0 ? 'M' : 'L'}${a[0].toFixed(1)} ${a[1].toFixed(1)} Q${c[0]} ${c[1]} ${b[0].toFixed(1)} ${b[1].toFixed(1)} `;
  });
  return `${d}Z`;
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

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
function titleBlock(title) {
  const text = String(title).trim().replace(/\s+/g, ' ');
  const line = (t, y, size) => `<text x="500" y="${y}" text-anchor="middle" font-family="${FONT}" font-size="${size}" font-weight="800" fill="${NAVY}">${esc(t)}</text>`;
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

// brandedQrSvg returns the branded QR as SVG markup. caption: false leaves
// out the text under the bag (just the bag and its code). title: the
// packet's name, printed above the bag (omitted when empty).
export function brandedQrSvg(url, { caption = true, title = '' } = {}) {
  const qr = qrcode(0, 'H');
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount();

  const W = 1000;
  const head = title ? titleBlock(title) : { svg: '', band: 0 };
  const top = head.band;
  const H = (caption ? 1290 : 940) + top;
  // The code's square inside the bag.
  const qrSize = 480;
  const x0 = (W - qrSize) / 2;
  const y0 = 325;
  const m = qrSize / n;

  const inFinder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  // The middle kept clear for the cart (about 22% of the width).
  const logoModules = Math.round(n * 0.22) | 1;
  const lo = Math.floor((n - logoModules) / 2);
  const hi = lo + logoModules - 1;
  const inLogo = (r, c) => r >= lo && r <= hi && c >= lo && c <= hi;

  // Each row's dark runs as one rectangle; they overlap the next row a
  // little so the blocks join without hairline seams.
  const dark = (r, c) => qr.isDark(r, c) && !inFinder(r, c) && !inLogo(r, c);
  const ov = m * 0.12;
  let modules = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!dark(r, c)) continue;
      let e = c;
      while (e + 1 < n && dark(r, e + 1)) e++;
      modules += `<rect x="${(x0 + c * m).toFixed(2)}" y="${(y0 + r * m).toFixed(2)}" width="${((e - c + 1) * m + ov).toFixed(2)}" height="${(m + ov).toFixed(2)}"/>`;
      c = e;
    }
  }

  const finder = (r, c) => {
    const x = x0 + c * m;
    const y = y0 + r * m;
    return `<rect x="${(x + m / 2).toFixed(2)}" y="${(y + m / 2).toFixed(2)}" width="${(6 * m).toFixed(2)}" height="${(6 * m).toFixed(2)}" rx="${(m * 1.3).toFixed(2)}" fill="none" stroke="${NAVY}" stroke-width="${m.toFixed(2)}"/>`
      + `<rect x="${(x + 2 * m).toFixed(2)}" y="${(y + 2 * m).toFixed(2)}" width="${(3 * m).toFixed(2)}" height="${(3 * m).toFixed(2)}" rx="${(m * 0.7).toFixed(2)}" fill="${GREEN}"/>`;
  };

  // The cart, centred in the cleared middle (lucide's shopping-cart, 24 units).
  const box = logoModules * m;
  const bx = x0 + lo * m;
  const by = y0 + lo * m;
  const s = (box * 0.86) / 24;
  const cart = `<g transform="translate(${(bx + (box - 24 * s) / 2).toFixed(2)} ${(by + (box - 24 * s) / 2 + s).toFixed(2)}) scale(${s.toFixed(3)})" fill="none" stroke="${GREEN}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">`
    + '<path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>'
    + `<circle cx="8" cy="21" r="1.2" fill="${GREEN}"/><circle cx="19" cy="21" r="1.2" fill="${GREEN}"/></g>`;

  const bag = bagPath([205, 250], [795, 250], [855, 900], [145, 900], 70);
  const handle = `<path d="M385 275 V215 A115 115 0 0 1 615 215 V275" fill="none" stroke="${GREEN}" stroke-width="52" stroke-linecap="round"/>`;

  const text = caption
    ? `<text x="500" y="1040" text-anchor="middle" font-family="${FONT}" font-size="78" font-weight="800" fill="${NAVY}">Scan untuk Belanja</text>`
      + `<text x="500" y="1118" text-anchor="middle" font-family="${FONT}" font-size="50" font-style="italic" fill="${NAVY}">Scan to Shop</text>`
      + `<text x="500" y="1215" text-anchor="middle" font-family="${FONT}" fill="${NAVY}"><tspan font-size="36" font-style="italic">Powered by </tspan><tspan font-size="52" font-weight="800" letter-spacing="2">ION</tspan></text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`
    + `<title>${esc(url)}</title>`
    + `<rect width="${W}" height="${H}" fill="#fff"/>`
    + head.svg
    + `<g transform="translate(0 ${top})">`
    + `<path d="${bag}" fill="#fff" stroke="${NAVY}" stroke-width="34" stroke-linejoin="round"/>`
    + handle
    + `<g fill="${NAVY}">${modules}</g>`
    + finder(0, 0) + finder(0, n - 7) + finder(n - 7, 0)
    + cart
    + text
    + '</g></svg>';
}

// plainQrSvg returns a plain black-on-white code for url, with the usual
// four-module quiet zone, and the packet's name above it when title is set.
// Same link as the branded one; error correction M, as qr-service's own.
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
  return String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

export const svgDataUrl = svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

// brandedQrPng draws an SVG (branded or plain) onto a canvas `width` pixels wide.
export function brandedQrPng(svg, width) {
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
