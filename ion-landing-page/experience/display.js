/* TV display — an interactive documentary. Renders a "scene" per state; small live updates happen in place. */
const { sellers, customers, apps, routes } = ION;
const stage = $('#stage'), sceneEl = $('#scene');
const st = () => Sync.s, LG = () => Sync.s.lang, T = o => tr(o, LG()), U = k => T(ION.ui[k]);
const subject = s => s.persona === 'customer' ? customers[s.story] : sellers[s.story];
const sellerOf = s => s.persona === 'customer' ? sellers[customers[s.story].seller] : sellers[s.story];
const effOpts = s => Object.assign(defaultOpts(productOf(s)), s.opts || {});
const effFul = s => { const p = productOf(s); return p.fulfil.includes(s.fulfil) ? s.fulfil : p.fulfil[0]; };
const appBy = id => id === 'qr' ? { id: 'qr', name: 'ION QR', c1: '#00A651', c2: '#007a3d', ink: '#fff' } : (apps.find(a => a.id === id) || apps[0]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const CHAP = { seller: [['Meet', 'Kenali'], ['Join', 'Bergabung'], ['Publish', 'Terbitkan'], ['First order', 'Pesanan'], ['Possibilities', 'Kemungkinan']], customer: [['Meet', 'Kenali'], ['App', 'Aplikasi'], ['Discover', 'Temukan'], ['Customise', 'Sesuaikan'], ['Order', 'Pesan']] };

function fit() { const k = Math.min(innerWidth / 1920, innerHeight / 1080); stage.style.transform = `translate(${(innerWidth - 1920 * k) / 2}px,${(innerHeight - 1080 * k) / 2}px) scale(${k})`; }
addEventListener('resize', fit); fit();

/* ---------- chrome (header / footer) ---------- */
function chrome(s, foot) {
  const chap = s.persona && s.story >= 0 ? CHAP[s.persona].map((c, i) => `<div class="${i + 1 < s.step ? 'done' : i + 1 === s.step ? 'on' : ''}"><i></i>${LG() === 'id' ? c[1] : c[0]}</div>`).join('') : '';
  $('#top').innerHTML = `<div class="logo" ${!s.persona && !s.boot ? 'style="visibility:hidden"' : ''}><img src="assets/logo/ion-mark-dark.png" alt="ION"><span>Experience</span></div><div class="chap">${chap}</div><div class="badge">${U('illustrative')}</div>`;
  $('#foot').innerHTML = `<div class="disc">${foot || U('pilotNote')}</div><div>${U('fictional')}</div>`;
}

/* ---------- phone / devices ---------- */
function phoneScreen(c) {
  const a = appBy(c.appId), p = c.product, lg = c.lang, tt = o => tr(o, lg);
  const head = `<div class="sbar"><span>9:41</span><span>●●● ▮</span></div><div class="ahead" style="background:${a.c1};color:${a.ink}">${c.appId === 'qr' ? 'ION QR · ' + tt(L2('Tourism village', 'Desa wisata')) : a.name}</div>`;
  const tint = c.accent + '22';
  const ph = `<div class="ph" style="background:${tint};color:${c.accent}">${icon(p.icon, 44)}${prodImg(p)}</div>`;
  if (c.screen === 'list') return head + `<div class="sbox">${icon('link', 20)}&nbsp;${tt(L2('Search products and shops', 'Cari produk dan toko'))}</div>
    <div class="chips"><span class="chp on">${tt(L2('All', 'Semua'))}</span><span class="chp">${tt(L2('Food', 'Makanan'))}</span><span class="chp">${tt(L2('Fashion', 'Fesyen'))}</span><span class="chp">${tt(L2('Gifts', 'Hadiah'))}</span></div>
    <div class="sect">${tt(ION.ui.nearYou)}</div>
    <div class="pcard hi">${ph}<div><b>${tt(p.name)}</b><small>${tt(p.shop)} · ${fill(tt(ION.ui.inKm), { k: p.km })}</small><em>${money(c.price)}</em>${c.offer ? `<span class="otag">${tt(ION.offers[c.offer].tag)}</span>` : ''}</div></div>
    ${(c.extra || []).map(q => `<div class="pcard"><div class="ph" style="background:${q.accent}22;color:${q.accent}">${icon(q.product.icon, 36)}</div><div><b>${tt(q.product.name)}</b><small>${tt(q.product.shop)} · ${q.place}</small><em>${money(q.product.base || 0)}</em><span class="otag">${tt(ION.offers[q.offers[0]].tag)}</span></div></div>`).join('')}
    ${Array.from({ length: Math.max(0, 3 - (c.extra || []).length) }, () => '<div class="sk"><i></i><div><u style="width:80%"></u><u style="width:55%"></u><u style="width:30%"></u></div></div>').join('')}`;
  if (c.screen === 'detail') return head + `<div class="hero" style="background:${tint};color:${c.accent}">${icon(p.icon, 84)}${prodImg(p)}</div>
    <div class="pname">${tt(p.name)}</div><div class="pshop">${tt(p.shop)}</div>
    ${p.groups.map(g => { const v = c.opts[g.id], ids = g.multi ? v : [v]; return `<div class="grp"><small>${tt(g.label)}</small><div>${g.choices.map(ch => `<span class="chp ${ids.includes(ch.id) ? 'on' : ''}">${tt(ch.label)}${ch.price ? ` · ${ch.price > 0 ? '+' : ''}${money(ch.price).replace('Rp ', '')}` : ''}</span>`).join('')}</div></div>`; }).join('')}
    <div class="cta-b ${c.sent ? 'ok' : ''}">${c.sent ? tt(L2('Placing order…', 'Membuat pesanan…')) : `${tt(L2('Order', 'Pesan'))} · ${money(c.price)}`}</div>`;
  /* track */
  const labels = [tt(ION.ui.confirmed), tt(ION.ui.preparing), tt(c.fulfil === 'pickup' ? ION.ui.ready : ION.ui.onItsWay)];
  return head + `<div class="trk"><div class="okc">${icon('check', 52)}</div><h4>${c.stage >= 1 ? tt(ION.ui.confirmed) : tt(L2('Sending…', 'Mengirim…'))}</h4><p>${tt(p.name)} · ${money(c.price)}<br>${tt(p.shop)}</p>
    <div class="steps">${labels.map((l, i) => `<div class="${c.stage > i ? 'on' : ''}"><i>${c.stage > i ? icon('check', 16, 'stroke-width="6"') : ''}</i>${l}</div>`).join('')}</div>
    ${c.fulfil === 'pickup' && c.stage >= 1 ? `<div class="code">${tt(L2('Pickup code', 'Kode pengambilan'))}<b>4 1 2 7</b></div>` : ''}</div>`;
}
const L2 = (en, id) => ({ en, id });
function phoneHTML(c, style) { return `<div class="phone" style="${style}"><div class="scr">${phoneScreen(c)}</div></div>`; }

/* ---------- scenes ---------- */
function attract(s) {
  let i = 0, t;
  return {
    foot: U('pilotNote'),
    html: `<div class="sc attract"><div><img class="biglogo" src="assets/logo/ion-full-dark.png" alt="ION, Indonesia Open Network"><div class="eyebrow">${U('brand')} · ${LG() === 'id' ? 'Indonesia yang terhubung' : 'A connected Indonesia'}</div>
      <h1><span>${U('tagline1')}</span><span>${U('tagline2')}</span><span>${U('tagline3')}</span></h1><div class="cta"><i></i>${U('begin')}</div><div class="joinqr" id="jq"></div></div>
      <div><div class="rot">${sellers.map((x, k) => `<div class="art ${k ? '' : 'on'}">${sceneFor('seller', k)}</div>`).join('')}</div>
      <div class="rotcap"><b></b><span></span></div><div class="dots">${sellers.map((_, k) => `<i class="${k ? '' : 'on'}"></i>`).join('')}</div></div></div>`,
    init(el) {
      const arts = $$('.rot .art', el), dots = $$('.dots i', el), b = $('.rotcap b', el), sp = $('.rotcap span', el);
      const show = k => { arts.forEach((a, j) => a.classList.toggle('on', j === k)); dots.forEach((a, j) => a.classList.toggle('on', j === k)); const x = sellers[k]; b.textContent = `${x.name} · ${x.place}`; sp.textContent = T(x.hook); };
      joinQR($('#jq', el));
      show(0); t = setInterval(() => { i = (i + 1) % sellers.length; show(i); }, 6000);
    },
    destroy() { clearInterval(t); },
  };
}


/* ---------- boot / setup screen: scan, confirm every screen is alive, then start ---------- */
function boot(s) {
  let raf, nodes = [], burst = 0, was = false, i = 0, tm;
  const rows = [['bootTv', 'bootTvOk', 1.0], ['bootSrv', 'bootSrvOk', 1.7], ['bootCtl', '', 0]];
  const row = (r, k) => `<div class="brow rise" id="br${k}" style="--d:${.55 + k * .22}s"><div class="bic">${k < 2 ? `<u class="sp" style="--o:${r[2]}s"></u><b class="tk" style="--o:${r[2]}s">${icon('check', 26, 'stroke-width="6"')}</b>` : `<u class="sp"></u><b class="tk">${icon('check', 26, 'stroke-width="6"')}</b>`}</div>
    <div class="blab"><span>${U(r[0])}</span><em id="bs${k}">${k < 2 ? U(r[1]) : U('bootCtlWait')}</em></div></div>`;
  const thumb = (src, n, k) => `<div class="tn" style="--d:${k * .09}s"><div><img src="assets/img/${src}.jpg" alt="" onerror="this.remove()"><b>${n[0]}</b></div><span>${n}</span></div>`;
  const slides = [
    `<div class="eyebrow">${U('brand')} · ${U('bootEyebrow')}</div>
      <h1 class="bt"><span class="a"><span>${U('bootTitle')}</span></span><span class="b"><span>${U('bootReadyTitle')}</span></span></h1>
      <div class="brows">${rows.map(row).join('')}</div>`,
    `<div class="eyebrow">${U('bootInside')}</div><h2 class="bh">${U('bootTwoTitle')}</h2><p class="bp">${U('bootTwoSub')}</p>
      <div class="two"><div class="pc"><div class="ib">${icon('store', 64)}</div><b>${U('seller')}</b><span>${U('sellerSub')}</span><em>${U('bootSix')}</em></div>
      <div class="link"><i></i><u></u></div>
      <div class="pc g"><div class="ib">${icon('person', 64)}</div><b>${U('customer')}</b><span>${U('customerSub')}</span><em>${U('bootSix')}</em></div></div>`,
    `<div class="eyebrow">${U('bootInside')}</div><h2 class="bh">${U('bootTwelveTitle')}</h2>
      <div class="tl"><small>${U('bootOwners')}</small><div class="trow">${sellers.map((x, k) => thumb('seller-' + x.scene, x.name, k)).join('')}</div></div>
      <div class="tl"><small>${U('bootCustomers')}</small><div class="trow">${customers.map((x, k) => thumb('cust-' + x.id, x.name, k + 6)).join('')}</div></div>`,
    `<div class="eyebrow">${U('bootInside')}</div><h2 class="bh">${U('bootFlowTitle')}</h2><p class="bp">${U('bootFlowSub')}</p>
      <div class="flow">${[['phone', 'bootN1'], ['globe', 'bootN2'], ['link', 'bootN3'], ['store', 'bootN4']].map((n, k) => `${k ? '<div class="fl"><i></i></div>' : ''}<div class="fn" style="--d:${k * .35}s"><div class="ib">${icon(n[0], 54)}</div><b>${U(n[1])}</b><span>${U(n[1] + 's')}</span></div>`).join('')}</div>`,
  ];
  return {
    foot: U('pilotNote'),
    html: `<div class="sc boot" data-sl="0"><canvas id="bnet" width="1920" height="1080"></canvas>
      <div class="bl"><div class="bslides">${slides.map((h, k) => `<div class="bsl ${k ? '' : 'on'}">${h}</div>`).join('')}</div>
        <div class="bdots">${slides.map((_, k) => `<i class="${k ? '' : 'on'}"></i>`).join('')}</div>
        <div class="bstat"><div class="bready"><div class="pl">${icon('check', 30, 'stroke-width="5"')}</div><div><b>${U('bootReadySub')}</b><span>${U('bootKey')}</span></div></div>
          <div class="bchips"><span class="ok">${U('bootTv')}</span><span class="ok">${U('bootSrv')}</span><span id="bc2">${U('bootCtl')}</span></div></div></div>
      <div class="br"><div class="qrw rise" style="--d:.5s"><div class="qrcard"><div id="bq"></div><div class="sw"></div><i class="c1"></i><i class="c2"></i><i class="c3"></i><i class="c4"></i>
        <div class="qrok">${icon('check', 150, 'stroke-width="5"')}</div></div></div>
        <div class="bcap rise" style="--d:.9s"><b>${U('bootScan')}</b><span id="burl"></span><em id="bcode"></em><small>${LOCAL ? U('bootWifi') : U('bootOnline')}</small></div></div></div>`,
    init(el, q) {
      bootQR($('#bq', el), $('#burl', el), $('#bcode', el));
      const sl = $$('.bsl', el), dots = $$('.bdots i', el);
      const show = k => { sl.forEach((x, j) => x.classList.toggle('on', j === k)); dots.forEach((x, j) => x.classList.toggle('on', j === k)); el.dataset.sl = k; };
      const next = () => { i = (i + 1) % sl.length; show(i); tm = setTimeout(next, i === 0 ? 11000 : 8000); };
      tm = setTimeout(next, 11000);
      const cv = $('#bnet', el), cx = cv.getContext('2d');
      for (let n = 0; n < 64; n++) nodes.push({ x: Math.random() * 1920, y: Math.random() * 1080, vx: (Math.random() - .5) * .45, vy: (Math.random() - .5) * .45, r: 2 + Math.random() * 2.6, p: Math.random() * 6 });
      const hub = { x: 1510, y: 556 }; // centre of the QR card (canvas = stage coordinates)
      const draw = t => {
        cx.clearRect(0, 0, 1920, 1080);
        const g = cur.sc && cur.sc.on ? 1 : 0;
        for (const n of nodes) { n.x += n.vx; n.y += n.vy; if (n.x < -20) n.x = 1940; if (n.x > 1940) n.x = -20; if (n.y < -20) n.y = 1100; if (n.y > 1100) n.y = -20; }
        for (let a = 0; a < nodes.length; a++) for (let b = a + 1; b < nodes.length; b++) {
          const p = nodes[a], r = nodes[b], dx = p.x - r.x, dy = p.y - r.y, dd = dx * dx + dy * dy;
          if (dd < 40000) { const al = (1 - Math.sqrt(dd) / 200) * (g ? .5 : .28); cx.strokeStyle = g ? `rgba(0,210,106,${al})` : `rgba(159,190,230,${al})`; cx.lineWidth = 1.2; cx.beginPath(); cx.moveTo(p.x, p.y); cx.lineTo(r.x, r.y); cx.stroke(); }
        }
        for (const n of nodes) { const k = .6 + .4 * Math.sin(t / 700 + n.p); cx.fillStyle = g ? `rgba(0,230,120,${.55 * k + .2})` : `rgba(190,215,245,${.5 * k + .12})`; cx.beginPath(); cx.arc(n.x, n.y, n.r * (g ? 1.25 : 1), 0, 6.283); cx.fill(); }
        if (burst) { const k = (t - burst) / 1600; if (k < 1) { for (let r = 0; r < 3; r++) { const kk = Math.max(0, k - r * .12); cx.strokeStyle = `rgba(0,210,106,${(1 - kk) * .7})`; cx.lineWidth = 5 - 3 * kk; cx.beginPath(); cx.arc(hub.x, hub.y, kk * 1300, 0, 6.283); cx.stroke(); } } else burst = 0; }
        raf = requestAnimationFrame(draw);
      };
      raf = requestAnimationFrame(draw);
      this.burstNow = () => { burst = performance.now(); };
      this.update(q, el);
    },
    update(q, el) {
      el = el || sceneEl.firstElementChild;
      const on = q.ctl > 0; this.on = on;
      el.classList.toggle('ready', on);
      const txt = on ? U('bootCtlOk') + (q.ctl > 1 ? ' · ' + fill(U('bootDevices'), { n: q.ctl }) : '') : U('bootCtlWait');
      const c = $('#bs2', el); if (c) c.textContent = txt;
      const ch = $('#bc2', el); if (ch) { ch.textContent = U('bootCtl') + (on ? ' · ' + U('bootCtlOk') : ''); ch.classList.toggle('ok', on); }
      if (on && !was && this.burstNow) this.burstNow(); was = on;
    },
    destroy() { cancelAnimationFrame(raf); clearTimeout(tm); },
  };
}
async function bootQR(box, urlEl, codeEl) {
  await resolveJoin();
  if (!box) return;
  if (!joinUrl) { box.innerHTML = `<div class="noqr">${U('bootNoUrl')}</div>`; return; }
  const q = qrcode(0, 'M'); q.addData(joinUrl); q.make();
  box.innerHTML = q.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
  if (urlEl) urlEl.textContent = joinLabel();
  if (codeEl && !LOCAL) codeEl.textContent = fill(U('bootCode'), { c: Sync.room.toUpperCase() });
}

function gallery(s) {
  const seller = s.persona === 'seller', list = seller ? sellers : customers, seen = s.seen[s.persona] || [];
  return {
    foot: U('pilotNote'),
    html: `<div class="sc"><div class="eyebrow">${U('chooseStory')}</div><div class="h2">${seller ? U('meetBiz') : U('whatToDo')}</div>
      <div class="gal">${list.map((x, i) => `<div class="gcard rise" style="--d:${i * .08}s">${seen.includes(i) ? `<div class="seenb">✓ ${U('seen')}</div>` : ''}<div class="art" style="aspect-ratio:2.2/1">${wide(sceneFor(s.persona, i))}</div>
        <b>${seller ? x.name : T(x.intent)}</b><span>${seller ? T(x.hook) : `${x.name} · ${x.place}`}</span></div>`).join('')}</div></div>`,
  };
}

function meet(s) {
  const seller = s.persona === 'seller', x = subject(s);
  const facts = seller ? [[U('who'), T(x.who)], [U('problem'), T(x.problem)], [U('dream'), T(x.dream)]] : [[U('need'), T(x.intent)], [U('story'), T(x.back)]];
  return {
    foot: U('pilotNote'),
    html: `<div class="sc split"><div><div class="eyebrow">${seller ? U('sellerStory') : U('customerStory')}</div><div class="h1">${U('meet')} ${x.name}.</div>
      <div class="where">${icon('pin', 30)}${x.place}${seller ? ' · ' + T(x.type) : ''}</div>
      <div class="facts">${facts.map((f, i) => `<div class="fact rise" style="--d:${.5 + i * .5}s"><b>${f[0]}</b><p>${f[1]}</p></div>`).join('')}</div></div>
      <div class="art rise" style="--d:.2s">${sceneFor(s.persona, s.story)}<div class="who">${seller ? x.name : x.name} <span>${seller ? T(x.type) : T(x.cap)}</span></div></div></div>`,
  };
}

function routeDetail(se, rid) {
  if (!rid) return `<div class="empty">${LG() === 'id' ? 'Pilih jalur di tablet' : 'Choose a route on the tablet'}</div>`;
  const r = routes[rid];
  return `<div class="k">${T(r.kind)}</div><h3>${r.label}</h3><p>${T(r.what)}</p>
    <div class="row"><small>${U('suitable')}</small><div>${T(r.fit)}</div></div>
    <div class="chain"><div class="n">${se.name}</div><div class="ar"></div><div class="n sel">${r.node}</div><div class="ar"></div><div class="n ion">ION</div></div>`;
}
function join(s) {
  const se = sellers[s.story];
  return {
    foot: U('routeNote'),
    html: `<div class="sc split" style="grid-template-columns:1fr 1.05fr"><div><div class="eyebrow">${U('sellerStory')} · ${se.name}</div><div class="h2">${fill(U('howJoin'), { n: se.name })}</div>
      <div class="lead" style="margin-top:20px">${U('howJoinSub')}</div>
      <div class="routes">${se.routes.map(r => `<div class="route" data-r="${r}"><div><b>${routes[r].label}</b><span>${T(routes[r].kind)}</span></div><i>${icon('check', 20, 'stroke-width="6"')}</i></div>`).join('')}</div></div>
      <div class="detail" id="rd"></div></div>`,
    init(el) { this.update(st(), el); },
    update(s, el) {
      el = el || sceneEl; const rid = s.route; const cur = el.dataset.rid;
      $$('.route', el).forEach(x => x.classList.toggle('on', x.dataset.r === rid));
      if (cur !== (rid || '-')) { el.dataset.rid = rid || '-'; $('#rd', el).innerHTML = routeDetail(se, rid); }
    },
  };
}

/* network: sources -> route -> ION -> Buyer Apps */
function connect(s) {
  const se = sellers[s.story], rid = s.route || se.routes[0], r = routes[rid], own = rid === 'own';
  const cy = own ? 590 : 570, n = se.sources.length;
  const sy = i => cy + (i - (n - 1) / 2) * (n > 1 ? 130 : 0);
  const ay = j => cy + (j - 1.5) * 150;
  const cols = ['#00D26A', '#6EC5FF', '#FFD27A', '#FF8A6B'];
  const pk = (d, k, dur = 2.6) => [0, 1, 2].map(m => `<circle class="pk" r="9" fill="${cols[(k + m) % 4]}"><animateMotion dur="${dur}s" begin="${-m * dur / 3}s" repeatCount="indefinite" path="${d}"/></circle>`).join('');
  const curve = (x1, y1, x2, y2) => { const m = (x1 + x2) / 2; return `M${x1} ${y1} C${m} ${y1} ${m} ${y2} ${x2} ${y2}`; };
  const paths = [];
  se.sources.forEach((x, i) => paths.push({ d: curve(360, sy(i), 450, cy), k: i, always: true }));
  paths.push({ d: `M790 ${cy} L880 ${cy}`, k: 1, always: true });
  apps.forEach((a, j) => paths.push({ d: curve(1120, cy, 1340, ay(j)), k: j, app: a.id }));
  const svg = `<svg viewBox="0 0 1740 892">${paths.map(p => p.app ? `<g class="g off" data-app="${p.app}"><path class="ln on" d="${p.d}"/>${pk(p.d, p.k)}</g>` : `<g><path class="ln on" d="${p.d}"/>${pk(p.d, p.k)}</g>`).join('')}</svg>`;
  const nodes = se.sources.map((x, i) => `<div class="nd src" style="left:190px;top:${sy(i)}px"><div>${se.sourceNames ? se.sourceNames[x] : x}<small>${se.sourceNames ? U('business') + ' · ' + (LG() === 'id' ? 'ilustratif' : 'illustrative') : se.place}</small></div></div>`).join('')
    + `<div class="nd rt" style="left:620px;top:${cy}px"><div>${r.node}<small>${T(r.kind)}</small></div></div>`
    + `<div class="hub" style="left:1000px;top:${cy}px"><div><b>ION</b><span>${U('openNetwork')}</span></div></div>`
    + apps.map((a, j) => `<div class="nd app" data-app="${a.id}" style="left:1530px;top:${ay(j)}px"><div class="lg" style="background:${a.c1};color:${a.ink}">${a.name.slice(0, 3).replace('Liv', 'Li')}</div><div>${a.name}<small>${U('buyerApps').replace(/s$/, '')}</small></div><div class="tick">${icon('check', 30, 'stroke-width="6"')}</div></div>`).join('')
    + `<div class="colh" style="left:190px;top:${cy - 270}px;display:${n > 1 ? 'block' : 'none'}"></div>`;
  const top = own ? `<div class="pipe">${ION.ui.pipeline.map((p, i) => `${i ? '<div class="ar">›</div>' : ''}<div class="st">${i + 1}. ${T(p)}</div>`).join('')}</div>` : `<div class="banner">${T(se.benefit)}</div>`;
  return {
    foot: U('disc'),
    html: `<div class="sc"><div><div class="eyebrow">${U('sellerStory')} · ${se.name}</div><div class="h2" style="font-size:46px;max-width:1010px">${fill(U('publishTitle'), { n: se.name })}</div></div>
      <div class="stats"><div class="stat"><b id="sr">1</b><span>${U('routesUsed')}</span></div><div class="stat"><b id="sa">0</b><span>${U('appsReached')}</span></div></div>
      <div class="offchip" id="offc"></div>
      ${top}<div class="net">${svg}${nodes}</div></div>`,
    init(el) { this.update(st(), el); },
    update(s, el) {
      el = el || sceneEl; const on = s.apps || [], of = s.offer && s.offer !== 'none' ? ION.offers[s.offer] : null;
      $('#offc', el).innerHTML = of ? `<b>${U('offerHead')}</b> ${T(of.label)} <span>· ${fill(U('commLine'), { c: s.comm || '5' })}</span>` : `<b>${U('offerHead')}</b> ${U('offerNone')} <span>· ${fill(U('commLine'), { c: s.comm || '5' })}</span>`;
      $$('.nd.app', el).forEach(x => { const sm = $('small', x); if (sm) sm.textContent = on.includes(x.dataset.app) ? (of ? T(of.tag) + ' · ' : '') + (s.comm || '5') + '%' : U('buyerApps').replace(/s$/, ''); });
      $$('.nd.app', el).forEach(x => x.classList.toggle('on', on.includes(x.dataset.app)));
      $$('.g[data-app]', el).forEach(x => x.classList.toggle('off', !on.includes(x.dataset.app)));
      $('#sa', el).textContent = on.length;
    },
  };
}

/* order triangle: phone -> ION -> seller device. Used by seller step 4 and customer step 5. */
function triangle(s, auto) {
  const seller = s.persona === 'seller', se = sellerOf(s), p = productOf(s), rid = seller ? (s.route || se.routes[0]) : se.routes[0];
  const qr = s.persona === 'customer' && customers[s.story].qr;
  const appId = qr ? 'qr' : (seller ? (s.app && (s.apps || []).includes(s.app) ? s.app : (s.apps && s.apps[0]) || 'im3') : (s.app || 'im3'));
  const ctx = () => { const q = st(); const o = effOpts(q); return { appId, product: p, opts: o, lang: LG(), accent: seller ? se.accent : customers[q.story].accent, price: total(p, o), fulfil: effFul(q), screen: 'detail', stage: 0, sent: false }; };
  const sdevBody = (mode, q) => {
    const o = effOpts(q), ful = effFul(q), a = appBy(appId);
    if (mode === 'idle') return `<div class="idle">${icon('bell', 60)}${U('waiting')}</div>`;
    return `<div class="ord"><div class="t"><span>${U('newOrder')} #1042</span><span>${a.name}</span></div><h5>${T(p.name)}</h5><p>${summary(p, o, LG())}</p>
      <span class="tag">${ful === 'pickup' ? U('pickup') : U('delivery')}</span><div class="tot"><span>${U('total')}</span><span>${money(total(p, o))}</span></div>
      <div class="btn-s ${mode === 'acc' ? 'done' : ''}">${mode === 'acc' ? '✓ ' + U('accepted') + ' · ' + (ful === 'pickup' ? U('prepare') : U('prepareDel')) : (ful === 'pickup' ? U('prepare') : U('prepareDel'))}</div></div>`;
  };
  let run = 0, seq = s.orderSeq, el0;
  const P = { x: 40, y: 20 }, HUB = { x: 850, y: 380 }, SD = { x: 1180, y: 110 };
  async function play(q) {
    const id = ++run, ok = () => id === run && el0 && el0.isConnected;
    const ph = $('.phone .scr', el0), sd = $('.sdev .bd', el0), out = $('.outc', el0), c = ctx();
    out.classList.remove('on'); $('.qrfinal', el0)?.classList.remove('on');
    ph.innerHTML = phoneScreen(c); sd.innerHTML = sdevBody('idle', q);
    const move = (a, b, ms) => { const k = $('.pkt', el0); k.getAnimations().forEach(x => x.cancel()); return k.animate([{ transform: `translate(${a.x}px,${a.y}px)`, opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 1, offset: .85 }, { transform: `translate(${b.x}px,${b.y}px)`, opacity: 0 }], { duration: ms, easing: 'ease-in-out' }).finished.catch(() => {}); };
    await sleep(900); if (!ok()) return;
    c.sent = true; ph.innerHTML = phoneScreen(c);
    await sleep(500); if (!ok()) return;
    await move({ x: 420, y: HUB.y - 13 }, { x: HUB.x - 120, y: HUB.y - 13 }, 800); if (!ok()) return;
    await move({ x: HUB.x + 100, y: HUB.y - 13 }, { x: SD.x, y: HUB.y - 13 }, 800); if (!ok()) return;
    sd.innerHTML = sdevBody('new', st());
    await sleep(2000); if (!ok()) return;
    sd.innerHTML = sdevBody('acc', st());
    await sleep(500); if (!ok()) return;
    await move({ x: SD.x, y: HUB.y + 27 }, { x: 420, y: HUB.y + 27 }, 1500); if (!ok()) return;
    c.screen = 'track'; c.stage = 1; ph.innerHTML = phoneScreen(c);
    await sleep(1800); if (!ok()) return;
    c.stage = 2; ph.innerHTML = phoneScreen(c);
    if (seller) { $('.outc b', out).textContent = fill(U('orderVia'), { a: appBy(appId).name, r: routes[rid].node }); $('.outc small', out).textContent = fill(U('sellerGot'), { n: se.name }); out.classList.add('on'); return; }
    await sleep(2000); if (!ok()) return;
    c.stage = 3; ph.innerHTML = phoneScreen(c);
    await sleep(900); if (!ok()) return;
    out.classList.add('on');
    if (qr) { await sleep(5500); if (ok()) $('.qrfinal', el0).classList.add('on'); }
  }
  const x = subject(s);
  const outcomeText = seller ? '' : T(x.outcomeT);
  const link = seller ? '' : fill(U('seeSeller'), { n: se.name });
  return {
    foot: seller ? U('disc') : U('noPayment') + ' ' + U('pilotNote'),
    html: `<div class="sc"><div class="eyebrow" style="position:absolute;left:470px;top:0">${seller ? U('firstOrder') : U('orderOf')}</div>
      ${phoneHTML(Object.assign(ctx(), { screen: 'detail' }), `left:${P.x}px;top:${P.y}px`)}
      <div class="tline" style="left:430px;width:${HUB.x - 120 - 430}px;top:${HUB.y - 2}px"></div><div class="tline" style="left:${HUB.x + 120}px;width:${SD.x - HUB.x - 120}px;top:${HUB.y - 2}px"></div>
      <div class="hub sm" style="left:${HUB.x}px;top:${HUB.y}px"><div><b>ION</b><span>${U('openNetwork')}</span></div></div>
      <div class="sdev" style="left:${SD.x}px;top:${SD.y}px"><div class="hd"><div>${se.name}<br><span>${T(routes[rid].kind)} · ${routes[rid].node}</span></div>${icon('store', 34)}</div><div class="bd">${sdevBody('idle', s)}</div></div>
      <div class="pkt"></div>
      <div class="outc" style="left:470px"><div><div id="ot">${seller ? '<b></b>' : outcomeText}</div><small>${seller ? '' : link + ' · ' + U('tapTablet')}</small></div></div>
      ${qr ? `<div class="qrfinal"><div><div class="eyebrow">ION QR</div><div class="h1">${U('realQrTitle')}</div><div class="lead" style="margin-top:24px;max-width:760px">${U('realQrSub')}</div></div><div class="slot"><img src="assets/optional/ion-qr.png" onerror="this.replaceWith(document.createTextNode('${U('realQrSlot').replace(/'/g, '’')}'))"></div></div>` : ''}</div>`,
    init(el) {
      el0 = el; const out = $('.outc', el);
      if (seller) { out.innerHTML = `<div><b style="font-size:30px"></b><small></small></div>`; }
      if (auto) play(st());
    },
    update(q, el) {
      if (q.orderSeq !== seq) { seq = q.orderSeq; if (!auto) play(q); return; }
      if (!auto) { const ph = $('.phone .scr', el); const c = ctx(); if (run === 0) ph.innerHTML = phoneScreen(c); }
    },
    destroy() { run++; },
  };
}

function outcome(s) {
  const se = sellers[s.story], link = customers.findIndex(c => c.seller === s.story);
  const seenBoth = link >= 0 && (s.seen.customer || []).includes(link);
  return {
    foot: U('disc'),
    html: `<div class="sc split"><div><div class="eyebrow">${U('outcome')} · ${se.name}</div><div class="h1" style="font-size:70px">${T(se.benefit)}</div>
      <div class="lead" style="margin-top:28px">${T(se.outcome)}</div>
      <div class="chipl">${se.stats.map(t => `<span>${icon('check', 26, 'stroke-width="5"')}${T(t)}</span>`).join('')}</div>
      <div class="bigstats"><div class="stat rise" style="--d:.3s"><b>1</b><span>${U('routesUsed')}</span></div><div class="stat rise" style="--d:.5s"><b>${(s.apps || []).length}</b><span>${U('appsReached')}</span></div><div class="stat rise" style="--d:.7s"><b>${s.orders || 0}</b><span>${U('ordersIn')}</span></div></div>
      ${link >= 0 ? `<div class="bridge rise" style="--d:1.1s">${icon('person', 40)}<div>${seenBoth ? U('seenBoth') : fill(U('becomeCustomer'), {})} · ${customers[link].name}<small>${U('tapTablet')}</small></div></div>` : ''}</div>
      <div class="art rise" style="--d:.2s">${sceneFor('seller', s.story)}</div></div>`,
  };
}

function appPick(s) {
  const c = customers[s.story];
  if (c.qr) {
    return {
      foot: U('pilotNote'),
      html: `<div class="sc split"><div><div class="eyebrow">${U('customerStory')} · ${c.name}</div><div class="h1" style="font-size:78px">${U('scanTitle')}</div><div class="lead" style="margin-top:26px">${U('scanSub')}</div>
        <div class="three">${[['qrDiscover', 'qrDiscoverSub'], ['qrCustomize', 'qrCustomizeSub'], ['qrReceive', 'qrReceiveSub']].map((k, i) => `<div class="rise" style="--d:${.4 + i * .3}s"><i>${i + 1}</i><div><b>${U(k[0])}</b><span>${U(k[1])}</span></div></div>`).join('')}</div></div>
        <div class="stand"><div class="qrbox ${s.app === 'qr' ? 'scanned' : ''}" id="qrb"><div class="qq">${fakeQR()}<div class="laser"></div><div class="scanok">${icon('check', 70, 'stroke-width="5"')} ${U('scanned')}</div></div><b>${U('scanTitle')}</b><span>${LG() === 'id' ? 'Ilustrasi, bukan kode yang bisa dipindai' : 'Illustration, not a scannable code'}</span></div></div></div>`,
      update(q, el) { $('#qrb', el || sceneEl).classList.toggle('scanned', q.app === 'qr'); },
    };
  }
  return {
    foot: U('pilotNote'),
    html: `<div class="sc split" style="grid-template-columns:.9fr 1.1fr"><div><div class="eyebrow">${U('customerStory')} · ${c.name}</div><div class="h2">${U('chooseApp')}</div><div class="lead" style="margin-top:22px">${U('chooseAppSub')}</div></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:26px">${apps.map((a, i) => `<div class="route rise" style="--d:${i * .12}s;padding:34px 30px;flex-direction:column;align-items:flex-start;gap:20px" data-a="${a.id}"><div class="nd app on" style="position:static;transform:none;background:none;box-shadow:none;border:0;opacity:1;filter:none;padding:0;width:auto;height:auto"><div class="lg" style="width:110px;height:110px;border-radius:30px;font-size:34px;background:${a.c1};color:${a.ink}">${a.name.slice(0, 3).replace('Liv', 'Li')}</div></div><div><b>${a.name}</b><span>${U('buyerApps').replace(/s$/, '')}</span></div></div>`).join('')}</div></div>`,
    init(el) { this.update(st(), el); },
    update(q, el) { $$('.route', el || sceneEl).forEach(x => x.classList.toggle('on', x.dataset.a === q.app)); },
  };
}

function discover(s) {
  const c = customers[s.story], se = sellers[c.seller], p = productOf(s), a = appBy(c.qr ? 'qr' : (s.app || 'im3')), rid = se.routes[0];
  const listC = q => { const sh = c.qr ? [] : (q.shops || []); return { appId: a.id, product: p, opts: effOpts(q), lang: LG(), accent: c.qr ? '#0F8F5B' : se.accent, price: total(p, effOpts(q)), screen: 'list', offer: !c.qr && sh.includes(c.seller) ? se.offers[0] : '', extra: sh.filter(i => i !== c.seller).slice(0, 3).map(i => sellers[i]) }; };
  const ph = phoneHTML(listC(s), 'left:1220px;top:50px');
  return {
    update(q, el) { $('.phone .scr', el || sceneEl).innerHTML = phoneScreen(listC(q)); },
    foot: U('disc'),
    html: `<div class="sc"><div class="lcol" style="max-width:1000px"><div class="eyebrow">${U('customerStory')} · ${c.name}</div><div class="h2">${fill(c.qr ? U('qrOpens') : U('discoverIn'), { n: c.name, a: a.name })}</div>
      <div class="lead rise" style="margin-top:30px;--d:.6s">${T(c.discover)}</div>
      <div class="card rise" style="margin-top:54px;--d:1.1s"><div class="eyebrow" style="font-size:17px;margin-bottom:6px">${U('behind')}</div>
      <div class="chain" style="margin-top:18px;color:#fff"><div class="n" style="background:#fff;color:var(--ink)">${a.name}</div><div class="ar"></div><div class="n ion">ION</div><div class="ar"></div><div class="n sel">${c.qr ? 'Gerai Nusa' : routes[rid].node}</div><div class="ar"></div><div class="n" style="background:#fff;color:var(--ink)">${T(p.shop)}</div></div></div></div>${ph}</div>`,
  };
}

function customise(s) {
  const c = customers[s.story], p = productOf(s), a = appBy(c.qr ? 'qr' : (s.app || 'im3'));
  const panel = q => {
    const o = effOpts(q), lines = selected(p, o), ful = effFul(q);
    return `<div class="card" style="padding:34px 40px"><div style="font-size:34px;font-weight:800;letter-spacing:-.02em">${T(p.name)}</div><div class="mut" style="font-size:21px;margin:4px 0 22px">${T(p.shop)}</div>
      <div style="display:grid;gap:12px;font-size:25px"><div style="display:flex;justify-content:space-between"><span>${T(L2('Base price', 'Harga dasar'))}</span><b>${money(p.base)}</b></div>
      ${lines.map(l => `<div style="display:flex;justify-content:space-between;color:#D2DCEB"><span>${T(l.c.label)} <span class="mut" style="font-size:18px">· ${T(l.g.label)}</span></span><b>${l.c.price ? (l.c.price > 0 ? '+' : '') + money(l.c.price) : '—'}</b></div>`).join('')}
      <div style="display:flex;justify-content:space-between;color:#D2DCEB"><span>${U('fulfilShort')}</span><b>${ful === 'pickup' ? U('pickup') : U('delivery')}</b></div></div>
      <div style="display:flex;justify-content:space-between;align-items:baseline;border-top:1px solid var(--line);margin-top:24px;padding-top:22px"><span style="font-size:24px" class="mut">${U('total')}</span><b style="font-size:64px;letter-spacing:-.04em">${money(total(p, o))}</b></div></div>`;
  };
  return {
    foot: U('noPayment') + ' ' + U('pilotNote'),
    html: `<div class="sc"><div class="lcol" style="width:1000px"><div class="eyebrow">${U('customerStory')} · ${c.name}</div><div class="h2">${U('makeItYours')}</div><div class="lead" style="margin:18px 0 36px">${T(c.back).split('.')[0]}.</div><div id="pn">${panel(s)}</div></div>
      <div id="phw">${phoneHTML({ appId: a.id, product: p, opts: effOpts(s), lang: LG(), accent: c.qr ? '#0F8F5B' : se2(s).accent, price: total(p, effOpts(s)), screen: 'detail' }, 'left:1220px;top:50px')}</div></div>`,
    update(q, el) {
      el = el || sceneEl; $('#pn', el).innerHTML = panel(q);
      $('#phw .scr', el).innerHTML = phoneScreen({ appId: a.id, product: p, opts: effOpts(q), lang: LG(), accent: c.qr ? '#0F8F5B' : se2(q).accent, price: total(p, effOpts(q)), screen: 'detail' });
    },
  };
}
const se2 = s => sellerOf(s);

function buildScene(s) {
  if (s.boot) return boot(s);
  if (!s.persona) return attract(s);
  if (s.story < 0 || s.step < 1) return gallery(s);
  if (s.persona === 'seller') return [null, meet, join, connect, s => triangle(s, false), outcome][s.step](s);
  return [null, meet, appPick, discover, customise, s => triangle(s, true)][s.step](s);
}

/* ---------- background artwork: one image per kind of screen, cross-faded. Missing file = plain gradient. ---------- */
const BG = {
  attract: { f: 'bg-attract', o: 1, d: 'linear-gradient(90deg,rgba(8,16,32,.72),rgba(8,16,32,.5) 55%,rgba(8,16,32,.42))' },
  network: { f: 'bg-network', o: .9, d: 'rgba(8,16,32,.08)' },
  outcome: { f: 'bg-outcome', o: .8, d: 'linear-gradient(180deg,rgba(8,16,32,.5),rgba(8,16,32,.72))' },
  stage: { f: 'bg-stage', o: .5, d: 'rgba(8,16,32,.45)' },
  boot: { f: 'bg-network', o: .55, d: 'linear-gradient(90deg,rgba(8,16,32,.8),rgba(8,16,32,.5) 60%,rgba(8,16,32,.35))' }
};
let bgCur = '';
function bgFor(s) {
  if (s.boot) return 'boot';
  if (!s.persona) return 'attract';
  if (s.story < 0 || s.step < 1) return 'stage';
  if (s.persona === 'seller') return s.step === 3 || s.step === 4 ? 'network' : s.step === 5 ? 'outcome' : 'stage';
  return s.step === 5 ? 'network' : 'stage';
}
function setBg(s) {
  const m = bgFor(s); if (m === bgCur) return; bgCur = m;
  const b = BG[m], box = $('#bgimg'), img = new Image();
  $('#bgdim').style.background = b.d;
  img.onload = () => {
    if (bgCur !== m) return;
    [...box.children].forEach(c => c.classList.remove('on'));
    const d = document.createElement('div'); d.style.backgroundImage = `url(assets/img/${b.f}.jpg)`; d.style.setProperty('--bgo', b.o);
    box.appendChild(d); requestAnimationFrame(() => requestAnimationFrame(() => d.classList.add('on')));
    setTimeout(() => [...box.children].forEach(c => { if (!c.classList.contains('on')) c.remove(); }), 1700);
    stage.classList.add('hasbg');
  };
  img.src = `assets/img/${b.f}.jpg`;
}

/* ---------- render loop ---------- */
let cur = { key: '', sc: null, boot: false }, lastSeenLang = '';
function key(s) { return [s.boot ? 'boot' : '', s.lang, s.persona, s.story, s.step, s.persona === 'seller' && s.step === 3 ? s.route : '', s.persona === 'seller' && s.step === 5 ? (s.apps || []).length + ':' + s.orders : ''].join('|'); }
function render(s) {
  const k = key(s);
  if (k !== cur.key) {
    cur.sc?.destroy?.();
    if (cur.boot && !s.boot) launch();
    setBg(s);
    const sc = buildScene(s); cur = { key: k, sc, boot: s.boot };
    sceneEl.innerHTML = sc.html.startsWith('<div class="sc') ? sc.html : `<div class="sc">${sc.html}</div>`;
    const el = sceneEl.firstElementChild; sc.el = el;
    chrome(s, sc.foot); sc.init?.(el, s); sc.update && !sc.init && sc.update(s, el);
  } else cur.sc.update?.(s, sceneEl.firstElementChild);
}
/* start: Enter on the TV works too; a quick flash plays as the show begins */
function launch() { const l = $('#launch'); l.classList.remove('go'); void l.offsetWidth; l.classList.add('go'); }
addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && Sync.s.boot) { e.preventDefault(); Sync.send({ boot: false }); } if (e.key === 'F2') Sync.send({ _reset: true, _boot: true }); });
Sync.init('tv');
Sync.ping('tv');
Sync.start(render, ok => $('#conn').classList.toggle('off', !ok));
render(Sync.s);

/* QR that opens the controller on a visitor's phone. In the cloud it is this site's own /experience/controller
   plus the room code, so the QR never changes for a given TV. On a laptop the server supplies its LAN address. */
var joinUrl; // no initialiser: the first render runs before this line and may already have set it
async function resolveJoin() {
  if (joinUrl) return;
  const withRoom = u => u + (Sync.room && Sync.room !== 'main' || !LOCAL ? (u.includes('?') ? '&' : '?') + 'room=' + Sync.room : '');
  if (LOCAL) { try { const r = await (await fetch(BASE + 'api/info')).json(); if (r.urls && r.urls[0]) { joinUrl = withRoom(r.urls[0]); return; } } catch (e) {} }
  joinUrl = withRoom(location.origin + BASE + 'controller');
}
const joinLabel = () => joinUrl.replace(/^https?:\/\//, '').replace(/\?.*$/, '');
async function joinQR(box) {
  await resolveJoin();
  if (!box || !joinUrl) return;
  const q = qrcode(0, 'M'); q.addData(joinUrl); q.make();
  box.innerHTML = `<div class="jqi">${q.createSvgTag({ cellSize: 6, margin: 2, scalable: true })}</div><div><b>${U('joinPhone')}</b><span>${joinLabel()}</span>${LOCAL ? '' : `<span>${fill(U('bootCode'), { c: Sync.room.toUpperCase() })}</span>`}</div>`;
}
