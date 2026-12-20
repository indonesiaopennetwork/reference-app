/* Illustrated scenes (inline SVG, 800x600). Original flat illustrations, no external assets.
   Replace with approved photography/illustration later: scene() is the single swap point. */
const Scenes = (() => {
  const person = (x, y, o = {}) => {
    const { skin = '#C98B5F', top = '#1A2B4C', hair = '#2A1A12', s = 1, extra = '', bun = false, cap = '' } = o;
    return `<g transform="translate(${x} ${y}) scale(${s})">
      <rect x="-17" y="-34" width="14" height="34" rx="6" fill="#1d2a44"/><rect x="3" y="-34" width="14" height="34" rx="6" fill="#1d2a44"/>
      <rect x="-22" y="-98" width="44" height="70" rx="18" fill="${top}"/>${extra}
      <circle cx="0" cy="-120" r="20" fill="${skin}"/>
      <path d="M-20 -122a20 20 0 0 1 40 0c-9-9-31-9-40 0Z" fill="${hair}"/>${bun ? `<circle cx="0" cy="-146" r="9" fill="${hair}"/>` : ''}${cap}
    </g>`;
  };
  const sky = (u, a, b) => `<defs><linearGradient id="sk${u}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="800" height="600" fill="url(#sk${u})"/>`;
  const cloud = (x, y, s = 1, d = 0) => `<g class="drift" style="animation-delay:${d}s" transform="translate(${x} ${y}) scale(${s})"><g fill="#fff" opacity=".8"><ellipse cx="0" cy="0" rx="46" ry="16"/><ellipse cx="26" cy="-10" rx="30" ry="16"/><ellipse cx="-22" cy="-8" rx="24" ry="12"/></g></g>`;
  const ground = (c = '#8E7A66', c2 = '#6F5E4E') => `<rect y="500" width="800" height="100" fill="${c}"/><rect y="500" width="800" height="8" fill="${c2}" opacity=".5"/>`;
  const chips = (cols, x, y) => cols.map((c, i) => `<rect class="floatup" style="animation-delay:${i * 0.7}s" x="${x + i * 26}" y="${y}" width="16" height="16" rx="4" fill="${c}"/>`).join('');

  const warung = u => `<svg viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg">${sky(u, '#FFE9C9', '#FFCFA2')}
    <circle cx="660" cy="90" r="46" fill="#FFF3C4" opacity=".9"/>${cloud(160, 90, 1.1)}${cloud(520, 60, .8, -6)}${ground('#9A8672')}
    <rect x="100" y="150" width="600" height="30" fill="#B5532F"/><rect x="100" y="178" width="600" height="322" fill="#F2D7A8"/>
    <rect x="140" y="262" width="520" height="238" fill="#FFF4DF"/>
    ${[0, 1, 2].map(r => `<rect x="150" y="${318 + r * 62}" width="500" height="6" fill="#C9A66B"/>`).join('')}
    ${Array.from({ length: 24 }, (_, i) => { const r = Math.floor(i / 8), c = i % 8; const cols = ['#E2553F', '#2F6F8F', '#F2B134', '#4FA37A', '#8A5FBF']; return `<rect x="${160 + c * 60}" y="${284 + r * 62}" width="${34 + (i % 3) * 6}" height="${34 - (i % 2) * 6}" rx="4" fill="${cols[(i * 3) % 5]}" opacity=".9"/>` }).join('')}
    ${Array.from({ length: 10 }, (_, i) => `<g><rect x="${100 + i * 60}" y="188" width="60" height="64" fill="${i % 2 ? '#fff' : '#E2553F'}"/><circle cx="${130 + i * 60}" cy="252" r="30" fill="${i % 2 ? '#fff' : '#E2553F'}"/></g>`).join('')}
    <rect x="240" y="96" width="320" height="56" rx="12" fill="#1A2B4C"/><text x="400" y="133" text-anchor="middle" font-size="26" font-weight="800" fill="#fff" letter-spacing="2">WARUNG BU RINA</text>
    <rect x="140" y="430" width="520" height="70" fill="#8C5A3C"/><rect x="130" y="420" width="540" height="14" rx="6" fill="#B07A4C"/>
    ${person(330, 430, { top: '#2F6F8F', bun: true, hair: '#222' })}
    <g transform="translate(470 396)"><rect width="84" height="34" rx="6" fill="#1A2B4C"/><rect x="6" y="5" width="72" height="24" rx="3" fill="#0F1B33"/><circle class="pulse" cx="70" cy="17" r="5" fill="#00D26A"/><rect x="12" y="12" width="36" height="4" rx="2" fill="#4FA37A"/><rect x="12" y="20" width="24" height="4" rx="2" fill="#4FA37A" opacity=".6"/></g>
    ${chips(['#E2553F', '#F2B134', '#2F6F8F', '#4FA37A'], 480, 360)}
  </svg>`;

  const warkop = u => `<svg viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg">${sky(u, '#BFD8EC', '#FFDDB8')}
    ${cloud(140, 80, 1)}${cloud(560, 110, .9, -5)}${ground('#7C6A5A')}
    <rect x="90" y="150" width="620" height="350" fill="#6B4A33"/>${Array.from({ length: 11 }, (_, i) => `<rect x="${90 + i * 56}" y="150" width="3" height="350" fill="#523725"/>`).join('')}
    <rect x="70" y="130" width="660" height="26" rx="6" fill="#3E2A1D"/>
    <rect x="230" y="64" width="340" height="60" rx="12" fill="#2A1A12"/><text x="400" y="106" text-anchor="middle" font-size="30" font-weight="800" fill="#FFD27A" letter-spacing="3">WARKOP DIMAS</text>
    <rect x="130" y="190" width="200" height="170" rx="8" fill="#F6E7CC"/><rect x="130" y="190" width="200" height="170" rx="8" fill="none" stroke="#3E2A1D" stroke-width="8"/>
    <text x="230" y="236" text-anchor="middle" font-size="22" font-weight="800" fill="#3E2A1D">KOPI SUSU</text><text x="230" y="268" text-anchor="middle" font-size="20" fill="#3E2A1D">Rp 22.000</text><text x="230" y="300" text-anchor="middle" font-size="18" fill="#3E2A1D" opacity=".7">Es · Panas</text>
    <rect x="200" y="320" width="60" height="6" rx="3" fill="#B8743A"/>
    ${[430, 560].map((x, i) => `<g><line x1="${x}" y1="156" x2="${x}" y2="206" stroke="#2A1A12" stroke-width="3"/><circle class="glow" style="animation-delay:${i}s" cx="${x}" cy="226" r="26" fill="#FFD27A" opacity=".35"/><circle cx="${x}" cy="226" r="14" fill="#FFD27A"/></g>`).join('')}
    <rect x="90" y="420" width="620" height="80" fill="#4A3123"/><rect x="80" y="408" width="640" height="16" rx="6" fill="#A87349"/>
    ${[470, 550, 630].map((x, i) => `<g transform="translate(${x} 408)"><rect x="-18" y="-34" width="36" height="34" rx="6" fill="#fff"/><rect x="-18" y="-34" width="36" height="12" rx="6" fill="#B8743A"/><path class="steam" style="animation-delay:${i * .5}s" d="M-6 -44c-6-8 6-10 0-20M6 -44c-6-8 6-10 0-20" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/></g>`).join('')}
    ${person(372, 412, { top: '#E8DCC6', hair: '#1a1a1a', cap: '<rect x="-20" y="-142" width="40" height="12" rx="5" fill="#B8743A"/>', extra: '<rect x="-22" y="-70" width="44" height="42" rx="10" fill="#B8743A" opacity=".85"/>' })}
    ${[160, 700].map(x => `<g transform="translate(${x} 500)"><rect x="-22" y="-44" width="44" height="8" rx="4" fill="#A87349"/><rect x="-18" y="-36" width="6" height="36" fill="#3E2A1D"/><rect x="12" y="-36" width="6" height="36" fill="#3E2A1D"/></g>`).join('')}
  </svg>`;

  const umkm = u => `<svg viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg">${sky(u, '#FFEED4', '#FBD2A6')}
    <circle cx="150" cy="100" r="42" fill="#FFF3C4"/>${cloud(500, 80, 1)}${cloud(680, 150, .7, -4)}
    <path id="arc${u}" d="M610 330 Q690 120 780 70" stroke="#C9892B" stroke-width="3" stroke-dasharray="3 9" stroke-linecap="round" fill="none" opacity=".7"/>
    <g><rect x="-14" y="-10" width="28" height="20" rx="3" fill="#C9892B"/><path d="M-14 -2h28M0 -10v20" stroke="#fff" stroke-width="3"/><animateMotion dur="5s" repeatCount="indefinite" path="M610 330 Q690 120 780 70"/></g>
    ${ground('#8D7B5E')}
    <path d="M70 210 L400 120 L730 210 L690 236 L400 160 L110 236Z" fill="#7A3B24"/><path d="M150 250 L400 180 L650 250 L630 270 L400 210 L170 270Z" fill="#9B4E30"/>
    <rect x="150" y="262" width="500" height="238" fill="#EBCB92"/><rect x="150" y="262" width="500" height="14" fill="#B58A4E"/>
    ${[170, 400, 630].map(x => `<rect x="${x - 10}" y="270" width="20" height="230" fill="#7A3B24"/>`).join('')}
    <rect x="200" y="300" width="140" height="150" rx="6" fill="#FFF4DF"/><rect x="460" y="300" width="140" height="150" rx="6" fill="#FFF4DF"/>
    <rect x="215" y="316" width="110" height="26" rx="4" fill="#E2553F" opacity=".8"/><rect x="475" y="316" width="110" height="26" rx="4" fill="#4FA37A" opacity=".8"/>
    <rect x="130" y="440" width="540" height="22" rx="8" fill="#6F4A2F"/><rect x="150" y="462" width="14" height="40" fill="#523725"/><rect x="636" y="462" width="14" height="40" fill="#523725"/>
    ${[200, 270, 340, 420, 490].map((x, i) => `<g transform="translate(${x} 440)"><rect x="-26" y="-34" width="52" height="34" rx="5" fill="${['#E2553F', '#2F6F8F', '#F2B134', '#4FA37A', '#8A5FBF'][i]}"/><rect x="-26" y="-22" width="52" height="5" fill="#fff" opacity=".7"/></g>`).join('')}
    <g class="floatslow" transform="translate(580 400)"><path d="M-34 0h68l-6 36h-56z" fill="#B8743A"/><path d="M-44 -2h88" stroke="#7A4A22" stroke-width="6" stroke-linecap="round"/><rect x="-6" y="-26" width="12" height="26" fill="#E2553F"/><path d="M0 -26c-18-18-26 4-8 4M0 -26c18-18 26 4 8 4" fill="#E2553F"/></g>
    ${person(400, 440, { top: '#C9892B', bun: true, hair: '#222', skin: '#B97A52' })}
  </svg>`;

  const brand = u => `<svg viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg">${sky(u, '#DFEEF4', '#BFD9E6')}${cloud(150, 80)}${cloud(620, 110, .8, -7)}${ground('#7E8C94', '#5E6B73')}
    <rect x="80" y="130" width="640" height="370" fill="#F4F7F9"/><rect x="80" y="130" width="640" height="46" fill="#1A2B4C"/>
    <text x="400" y="162" text-anchor="middle" font-size="26" font-weight="800" fill="#fff" letter-spacing="6">NUSA STUDIO</text>
    <rect x="110" y="205" width="420" height="295" fill="#E3EEF3"/><rect x="110" y="205" width="420" height="295" fill="none" stroke="#1A2B4C" stroke-width="6"/>
    <line x1="150" y1="260" x2="500" y2="260" stroke="#1A2B4C" stroke-width="6" stroke-linecap="round"/>
    ${['#2F6F8F', '#9DB89B', '#E7D3A9', '#2F6F8F', '#C86B4A', '#9DB89B', '#E7D3A9'].map((c, i) => `<g transform="translate(${170 + i * 48} 262)"><path d="M-18 0l-8 12 6 8 6-4v34h28V16l6 4 6-8-8-12-6 6h-18z" fill="${c}"/><line x1="0" y1="-2" x2="0" y2="-12" stroke="#1A2B4C" stroke-width="3"/></g>`).join('')}
    <g transform="translate(330 500)"><rect x="-10" y="-190" width="20" height="40" rx="8" fill="#D6C3A8"/><path d="M-26 -150l-8 12 6 8 6-4v60h56v-60l6 4 6-8-8-12-10 8h-36z" transform="translate(0 0)" fill="#2F6F8F" opacity=".95"/><rect x="-4" y="-80" width="8" height="80" fill="#8B7A66"/><rect x="-26" y="-6" width="52" height="6" rx="3" fill="#8B7A66"/></g>
    <rect x="570" y="205" width="110" height="295" fill="#C8DCE6"/><rect x="570" y="205" width="110" height="295" fill="none" stroke="#1A2B4C" stroke-width="6"/><circle cx="590" cy="360" r="5" fill="#1A2B4C"/>
    <g class="floatslow" transform="translate(690 470)"><path d="M-24 -52h48l4 52h-56z" fill="#C86B4A"/><path d="M-12 -52v-10a12 12 0 0 1 24 0v10" stroke="#1A2B4C" stroke-width="4" fill="none"/></g>
    ${person(545, 500, { top: '#9DB89B', hair: '#1a1a1a', skin: '#D9A073' })}
  </svg>`;

  const retail = u => `<svg viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg">${sky(u, '#E9E1F5', '#F7F2FF')}${cloud(130, 70)}${cloud(650, 100, .9, -5)}${ground('#8B8798', '#6C6879')}
    <rect x="50" y="110" width="700" height="390" fill="#fff"/><rect x="50" y="110" width="700" height="50" fill="#3C2A66"/>
    <text x="400" y="146" text-anchor="middle" font-size="28" font-weight="800" fill="#fff" letter-spacing="8">RETAIL GROUP</text>
    ${[{ c: '#6B4FA0', k: 'shoe' }, { c: '#0F8F5B', k: 'cup' }, { c: '#E0763A', k: 'shirt' }, { c: '#2F6F8F', k: 'bag' }].map((p, i) => `<g transform="translate(${70 + i * 170} 190)"><rect width="150" height="310" rx="6" fill="${p.c}" opacity=".12"/><rect width="150" height="26" fill="${p.c}"/><rect y="26" width="150" height="14" fill="${p.c}" opacity=".6"/><g transform="translate(40 80) scale(1.1)" fill="none" stroke="${p.c}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" opacity=".95">${ICON[p.k]}</g><rect x="20" y="200" width="110" height="10" rx="5" fill="${p.c}" opacity=".5"/><rect x="20" y="222" width="70" height="8" rx="4" fill="${p.c}" opacity=".3"/><rect x="50" y="260" width="50" height="50" fill="#EEF" opacity=".8"/></g>`).join('')}
    ${person(190, 500, { top: '#6B4FA0', s: .9 })}${person(430, 500, { top: '#E0763A', hair: '#555', s: .85, skin: '#E3B089' })}${person(620, 500, { top: '#0F8F5B', s: .9, skin: '#B97A52' })}
    <g class="pulse"><circle cx="400" cy="170" r="0" fill="none"/></g>
  </svg>`;

  const tech = u => `<svg viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg">${sky(u, '#D5ECEE', '#EAF6F7')}${cloud(120, 80)}${cloud(630, 70, .9, -6)}${ground('#788A8C', '#586869')}
    <rect x="70" y="170" width="660" height="330" fill="#F5FAFA"/><rect x="70" y="170" width="660" height="40" fill="#14808A"/>
    <text x="400" y="198" text-anchor="middle" font-size="24" font-weight="800" fill="#fff" letter-spacing="5">NUSANTARA RETAIL</text>
    <rect x="100" y="240" width="300" height="190" rx="8" fill="#0F1B33"/>
    ${[200, 150, 240, 120, 210, 170].map((w, i) => `<rect class="type" style="animation-delay:${i * .5}s" x="120" y="${262 + i * 28}" width="${w}" height="8" rx="4" fill="${i % 3 === 0 ? '#00D26A' : i % 3 === 1 ? '#6EC5FF' : '#FFD27A'}"/>`).join('')}
    <rect x="430" y="240" width="270" height="190" fill="#E1EEEF"/>
    ${[0, 1, 2].map(i => `<g transform="translate(${450 + i * 80} 258)"><rect width="64" height="156" rx="6" fill="#1A2B4C"/>${[0, 1, 2, 3, 4, 5].map(j => `<rect x="8" y="${10 + j * 24}" width="48" height="14" rx="3" fill="#2E4470"/><circle class="pulse" style="animation-delay:${(i + j) * .3}s" cx="48" cy="${17 + j * 24}" r="3" fill="${(i + j) % 2 ? '#00D26A' : '#6EC5FF'}"/>`).join('')}</g>`).join('')}
    <rect x="100" y="440" width="140" height="60" fill="#14808A" opacity=".2"/>
    <g transform="translate(560 500)"><rect x="-70" y="-60" width="120" height="50" rx="8" fill="#14808A"/><rect x="50" y="-48" width="38" height="38" rx="6" fill="#0E6169"/><circle cx="-40" cy="-6" r="12" fill="#1A2B4C"/><circle cx="60" cy="-6" r="12" fill="#1A2B4C"/></g>
    ${person(300, 500, { top: '#14808A', hair: '#1a1a1a', extra: '<rect x="14" y="-80" width="34" height="22" rx="3" fill="#1A2B4C"/>' })}
  </svg>`;

  const skyline = (kind, c) => {
    if (kind === 'towers') return `<g fill="${c}" opacity=".55">${[[60, 330, 70], [150, 270, 80], [250, 360, 60], [330, 240, 90], [450, 330, 70], [540, 290, 80], [650, 350, 60]].map(([x, y, w]) => `<rect x="${x}" y="${y}" width="${w}" height="${500 - y}"/>`).join('')}<rect x="372" y="190" width="6" height="50"/></g>`;
    if (kind === 'temple') return `<g fill="${c}" opacity=".55"><path d="M120 500 L300 500 L270 440 L240 440 L220 380 L200 440 L170 440Z"/><path d="M420 500 L720 500 L690 420 L650 420 L620 340 L590 270 L560 340 L530 420 L470 420Z"/></g>`;
    return `<g fill="${c}" opacity=".5"><path d="M0 500 L0 380 Q120 270 250 380 Q380 220 520 360 Q650 280 800 390 L800 500Z"/></g>`;
  };
  const cust = (u, o = {}) => { const a = o.accent || '#0F8F5B'; return `<svg viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg">${sky(u, '#D8EAF7', '#F6EBDD')}${cloud(150, 90)}${cloud(600, 70, .9, -6)}${skyline(o.sky || 'towers', '#5C7C99')}${ground('#8C8C94', '#6C6C74')}
    <g transform="translate(370 500)">${person(0, 0, { top: a, s: 1.35, hair: '#1b1b1b', skin: '#C98B5F', extra: '<path d="M18 -78 L62 -112" stroke="#C98B5F" stroke-width="12" stroke-linecap="round"/>' })}</g>
    <g transform="translate(410 330) rotate(-8)"><rect x="0" y="0" width="64" height="106" rx="12" fill="#0F1B33"/><rect x="5" y="8" width="54" height="90" rx="8" fill="#fff"/><rect class="pulse" x="12" y="18" width="40" height="24" rx="6" fill="${a}" opacity=".85"/><rect x="12" y="50" width="40" height="8" rx="4" fill="#C7D1DB"/><rect x="12" y="64" width="28" height="8" rx="4" fill="#C7D1DB"/></g>
    <g class="floatslow" transform="translate(560 190)"><path d="M0 0h180a24 24 0 0 1 24 24v76a24 24 0 0 1-24 24H70l-28 30 4-30H0a24 24 0 0 1-24-24V24A24 24 0 0 1 0 0Z" transform="translate(-24 0)" fill="#fff" stroke="${a}" stroke-width="4"/><g transform="translate(40 24) scale(1.3)" fill="none" stroke="${a}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">${ICON[o.icon] || ''}</g></g>
  </svg>`; };

  const reg = { warung, warkop, umkm, brand, retail, tech, cust };
  let n = 0;
  return { render: (key, o) => reg[key](++n, o || {}) };
})();

function sceneFor(persona, idx) {
  const { sellers, customers } = ION;
  if (persona === 'customer') { const c = customers[idx]; return `<div class="pic">${Scenes.render('cust', { sky: c.sky, accent: c.accent, icon: c.icon })}${picOver('cust-' + c.id)}</div>`; }
  const s = sellers[idx]; return `<div class="pic">${Scenes.render(s.scene)}${picOver('seller-' + s.scene)}</div>`;
}
