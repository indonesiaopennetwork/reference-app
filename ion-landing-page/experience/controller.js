/* Tablet / phone controller: minimal, big, touch-first. The story itself plays on the TV. */
const { sellers, customers, apps, routes } = ION;
const hd = $('#hd'), mn = $('#mn'), ft = $('#ft');
const S = () => Sync.s, LG = () => Sync.s.lang, T = o => tr(o, LG()), U = k => T(ION.ui[k]);
const send = p => Sync.send(p);
const SELL = { route: '', apps: [], app: '', opts: {}, fulfil: '', offer: '', comm: '', shops: [] };
const effOpts = s => Object.assign(defaultOpts(productOf(s)), s.opts || {});
const effFul = s => { const p = productOf(s); return p.fulfil.includes(s.fulfil) ? s.fulfil : p.fulfil[0]; };
const subject = s => s.persona === 'customer' ? customers[s.story] : sellers[s.story];
const sellerOf = s => s.persona === 'customer' ? sellers[customers[s.story].seller] : sellers[s.story];
const CHK = icon('check', 20, 'stroke-width="6"');
let timer;
function bumpIdle() { clearTimeout(timer); timer = setTimeout(() => { if (S().persona) send({ _reset: true }); }, 90000); }
addEventListener('pointerdown', bumpIdle);

window.A = {
  lang: l => send({ lang: l }),
  reset: () => send({ _reset: true }),
  start: () => send({ boot: false }),
  setup: () => send({ _reset: true, _boot: true }),
  persona: p => send({ persona: p, story: -1, step: 0, ...SELL }),
  story: i => send({ story: i, step: 1, ...SELL }),
  back: () => { const s = S(); if (s.step <= 1) send({ story: -1, step: 0, ...SELL }); else go(s.step - 1); },
  go: n => go(n),
  route: r => send({ route: r }),
  toggleApp: id => { const a = S().apps.includes(id) ? S().apps.filter(x => x !== id) : [...S().apps, id]; send({ apps: a }); },
  allApps: () => send({ apps: apps.map(a => a.id) }),
  pickApp: id => send({ app: id }),
  scan: () => send({ app: 'qr' }),
  fulfil: f => send({ fulfil: f }),
  offer: id => send({ offer: id }),
  comm: v => send({ comm: v }),
  toggleShop: id => { const s = S(), a = s.shops.includes(id) ? s.shops.filter(x => x !== id) : [...s.shops, id]; send({ shops: a }); },
  opt: (g, c, multi) => { const s = S(), o = effOpts(s), grp = productOf(s).groups.find(x => x.id === g); let v = o[g];
    if (multi) { v = v.includes(c) ? v.filter(x => x !== c) : [...v, c]; if (!v.length && grp.choices.length) v = [c]; } else v = c;
    send({ opts: { ...o, [g]: v } }); },
  order: () => { const s = S(), o = effOpts(s); send({ opts: o, fulfil: effFul(s), app: s.app || (s.apps[0] || 'im3'), _bump: ['orderSeq', 'orders'] }); },
  bridge: () => { const s = S();
    if (s.persona === 'seller') { const i = customers.findIndex(c => c.seller === s.story); if (i >= 0) send({ persona: 'customer', story: i, step: 1, ...SELL }); }
    else send({ persona: 'seller', story: customers[s.story].seller, step: 1, ...SELL }); },
  another: () => send({ story: -1, step: 0, ...SELL }),
};
function go(n) {
  const s = S(), patch = { step: n };
  if (s.persona === 'seller' && n === 3) { patch.apps = apps.map(a => a.id); if (!s.offer) patch.offer = sellers[s.story].offers[0]; if (!s.comm) patch.comm = '5'; }
  if (s.persona === 'customer' && n === 3 && !s.shops.length) patch.shops = [customers[s.story].seller];
  if (s.persona === 'seller' && n === 4) patch.app = s.apps.includes(s.app) ? s.app : s.apps[0];
  if (n === 5) { const k = s.persona; const seen = JSON.parse(JSON.stringify(s.seen)); if (!seen[k].includes(s.story)) seen[k].push(s.story); patch.seen = seen; }
  if (s.persona === 'customer' && n === 5) { patch.opts = effOpts(s); patch.fulfil = effFul(s); patch.app = customers[s.story].qr ? 'qr' : (s.app || 'im3'); patch._bump = ['orderSeq']; }
  send(patch);
}
const btn = (label, act, cls = '', dis = false) => `<button class="btn ${cls}" onclick="${act}" ${dis ? 'disabled' : ''}>${label}</button>`;
const opt = (on, act, inner) => `<button class="opt ${on ? 'on' : ''}" onclick="${act}">${inner}<div class="rd">${on ? CHK : ''}</div></button>`;

function head(s) {
  const l = LG();
  hd.innerHTML = `<div class="logo"><img src="assets/logo/ion-mark-light.png" alt="ION"><span>Experience</span></div><div class="sp"></div>
    <div class="lang"><button class="${l === 'en' ? 'on' : ''}" onclick="A.lang('en')">EN</button><button class="${l === 'id' ? 'on' : ''}" onclick="A.lang('id')">ID</button></div>
    ${s.persona ? `<button class="reset" onclick="A.reset()">${U('startOver')}</button>` : `<button class="reset" onclick="A.setup()">${U('bootSetup')}</button>`}`;
}
function bootView(s) {
  const tvOk = s.tv > 0;
  hd.innerHTML = `<div class="logo"><img src="assets/logo/ion-mark-light.png" alt="ION"><span>Experience</span></div><div class="sp"></div><div class="lang"><button class="${LG() === 'en' ? 'on' : ''}" onclick="A.lang('en')">EN</button><button class="${LG() === 'id' ? 'on' : ''}" onclick="A.lang('id')">ID</button></div>`;
  mn.innerHTML = `<div class="eb">${U('bootEyebrow')}</div><h1>${tvOk ? U('bootReadyTitle') : U('bootWait')}</h1>
    <div class="chk"><div class="ci ok"><i>${CHK}</i><div><b>${U('bootCtl')}</b><span>${U('bootCtlHello')}</span></div></div>
    <div class="ci ${tvOk ? 'ok' : 'wait'}"><i>${tvOk ? CHK : '<u></u>'}</i><div><b>${U('bootTv')}</b><span>${tvOk ? U('bootTvOk') : U('bootTvWait')}</span></div></div></div>`;
  ft.innerHTML = btn(U('bootStart') + ' →', 'A.start()', 'pri', !tvOk);
}
function view(s) {
  if (s.boot) return bootView(s);
  head(s); ft.innerHTML = '';
  if (!s.persona) {
    mn.innerHTML = `<div class="eb">${U('touch')}</div><h1>${U('whoAreYou')}</h1>
      <div class="big2"><button class="role" onclick="A.persona('customer')"><div class="ib">${icon('person', 46)}</div><div><b>${U('customer')}</b><span>${U('customerSub')}</span></div></button>
      <button class="role s" onclick="A.persona('seller')"><div class="ib">${icon('store', 46)}</div><div><b>${U('seller')}</b><span>${U('sellerSub')}</span></div></button></div>`;
    return;
  }
  if (s.story < 0 || s.step < 1) {
    const sel = s.persona === 'seller', list = sel ? sellers : customers, seen = s.seen[s.persona] || [];
    mn.innerHTML = `<div class="eb">${U('chooseStory')}</div><h1>${sel ? U('meetBiz') : U('whatToDo')}</h1>
      <div class="list">${list.map((x, i) => `<button class="st" onclick="A.story(${i})">${seen.includes(i) ? `<div class="ck">✓ ${U('seen')}</div>` : ''}<div class="th">${wide(sceneFor(s.persona, i))}</div><div class="t"><b>${sel ? x.name : T(x.intent)}</b><span>${sel ? T(x.hook) : x.name + ' · ' + x.place}</span></div></button>`).join('')}</div>`;
    ft.innerHTML = btn('← ' + U('back'), 'A.reset()');
    return;
  }
  const sel = s.persona === 'seller', x = subject(s), se = sellerOf(s), step = s.step, p = productOf(s);
  const back = btn('← ' + U('back'), 'A.back()');
  const next = (label, dis = false, n = step + 1) => btn(label + ' →', `A.go(${n})`, 'pri', dis);
  const crumb = `<div class="eb">${sel ? U('sellerStory') : U('customerStory')} · ${x.name} · ${step}/5</div>`;
  let body = '', foot = back + next(U('cont'));

  if (step === 1) {
    body = `${crumb}<h1>${U('meet')} ${x.name}</h1><p class="sub">${sel ? T(x.type) + ' · ' + x.place : T(x.intent) + ' · ' + x.place}</p>
      <div class="hero"><div class="th">${sceneFor(s.persona, s.story)}</div><div><p class="sub" style="font-size:21px;color:var(--tx)">${sel ? T(x.hook) : T(x.cap)}</p></div></div>
      <div class="hint">${icon('globe', 30)}<span>${LG() === 'id' ? 'Ceritanya tampil di layar TV.' : 'The story is playing on the TV.'}</span></div>`;
    foot = back + next(sel ? fill(U('helpJoin'), { n: x.name }) : U('cont'));
  } else if (sel && step === 2) {
    body = `${crumb}<h1>${fill(U('howJoin'), { n: x.name })}</h1><p class="sub">${U('howJoinSub')}</p>
      <div class="opts">${x.routes.map(r => opt(s.route === r, `A.route('${r}')`, `<div><b>${routes[r].label}</b><span>${T(routes[r].kind)}</span></div>`)).join('')}</div><p class="note">${U('routeNote')}</p>`;
    foot = back + next(U('cont'), !s.route);
  } else if (sel && step === 3) {
    const of = s.offer || x.offers[0];
    body = `${crumb}<h1>${fill(U('publishTitle'), { n: x.name })}</h1><p class="sub">${U('publishSub')}</p>
      <div class="grp"><small>${U('offerHead')}</small><div class="seg">${x.offers.map(o => `<button class="${of === o ? 'on' : ''}" onclick="A.offer('${o}')">${T(ION.offers[o].label)}</button>`).join('')}<button class="${of === 'none' ? 'on' : ''}" onclick="A.offer('none')">${U('offerNone')}</button></div></div>
      <div class="grp"><small>${U('commHead')}</small><div class="seg">${x.comms.map(v => `<button class="${(s.comm || '5') === v ? 'on' : ''}" onclick="A.comm('${v}')">${v}%</button>`).join('')}</div></div>
      <p class="note">${U('commNote')} ${U('offerNote')} ${U('disc')}</p>`;
    foot = back + next(U('cont'));
  } else if (sel && step === 4) {
    const ordered = s.orders > 0, ful = effFul(s), cur = s.apps.includes(s.app) ? s.app : s.apps[0];
    body = `${crumb}<h1>${U('firstOrder')}</h1><p class="sub">${U('firstOrderSub')}</p>
      <div class="grp"><small>${U('fromApp')}</small><div class="seg">${s.apps.map(id => `<button class="${cur === id ? 'on' : ''}" onclick="A.pickApp('${id}')">${apps.find(a => a.id === id).name}</button>`).join('')}</div></div>
      <div class="grp"><small>${U('fulfilment')}</small><div class="seg">${p.fulfil.map(f => `<button class="${ful === f ? 'on' : ''}" onclick="A.fulfil('${f}')">${f === 'pickup' ? U('pickup') : U('delivery')}</button>`).join('')}</div></div>
      ${ordered ? `<div class="sendok">${icon('check', 28, 'stroke-width="5"')}${U('simulated')}</div>` : ''}`;
    foot = back + btn(U('simulate'), 'A.order()', ordered ? '' : 'pri') + (ordered ? next(U('cont')) : '');
  } else if (sel && step === 5) {
    const li = customers.findIndex(c => c.seller === s.story);
    body = `${crumb}<h1>${T(x.benefit)}</h1><p class="sub">${T(x.outcome)}</p><div class="hint">${icon('globe', 30)}<span>${LG() === 'id' ? 'Hasilnya tampil di layar TV.' : 'The outcome is on the TV.'}</span></div>`;
    foot = back + (li >= 0 ? btn(`${U('becomeCustomer')} · ${customers[li].name}`, 'A.bridge()', 'pri') : '') + btn(U('another'), 'A.another()', li >= 0 ? '' : 'nav');
  } else if (!sel && step === 2) {
    if (x.qr) {
      body = `${crumb}<h1>${U('scanTitle')}</h1><p class="sub">${U('scanSub')}</p><div class="opts">${opt(s.app === 'qr', 'A.scan()', `<div class="lg" style="background:#E3F6EB;color:var(--green)">${icon('qr', 30)}</div><div><b>${U('scanBtn')}</b><span>${s.app === 'qr' ? U('scanned') : ''}</span></div>`)}</div>`;
      foot = back + next(U('cont'), s.app !== 'qr');
    } else {
      body = `${crumb}<h1>${U('chooseApp')}</h1><p class="sub">${U('chooseAppSub')}</p>
        <div class="opts">${apps.map(a => opt(s.app === a.id, `A.pickApp('${a.id}')`, `<div class="lg" style="background:${a.c1};color:${a.ink}">${a.name.slice(0, 3).replace('Liv', 'Li')}</div><div><b>${a.name}</b><span>${U('buyerApps').replace(/s$/, '')}</span></div>`)).join('')}</div>`;
      foot = back + next(U('cont'), !s.app);
    }
  } else if (!sel && step === 3) {
    const must = x.seller, okShop = x.qr || s.shops.includes(must);
    body = `${crumb}<h1>${U('discover')}</h1><p class="sub">${T(x.discover)}</p>` + (x.qr ? '' : `<div class="grp"><small>${U('shopsTitle')}</small></div><p class="note" style="margin:0 0 6px">${U('shopsSub')}</p>
      <div class="opts" style="margin-top:6px">${sellers.map((q, i) => opt(s.shops.includes(i), `A.toggleShop(${i})`, `<div class="lg" style="background:${q.accent}22;color:${q.accent}">${icon(q.icon, 28)}</div><div><b>${T(q.product.shop)}</b><span>${q.place} · ${T(ION.offers[q.offers[0]].tag)}</span></div>`)).join('')}</div>
      <div class="cnt"><b>${s.shops.length}</b> ${U('shopsCount').replace('{k} ', '')}</div><p class="note">${U('offerEx')}.</p>`) + `<div class="hint">${icon('phone', 30)}<span>${LG() === 'id' ? 'Lihat ponsel di layar TV.' : 'Watch the phone on the TV.'}</span></div>`;
    foot = back + next(okShop ? U('makeItYours') : fill(U('shopsNeed'), { n: T(sellers[must].product.shop) }), !okShop);
  } else if (!sel && step === 4) {
    const o = effOpts(s), ful = effFul(s);
    body = `${crumb}<h1>${U('makeItYours')}</h1><p class="sub">${T(p.name)} · ${T(p.shop)}</p>
      ${p.groups.map(g => `<div class="grp"><small>${T(g.label)}</small><div class="seg">${g.choices.map(c => { const on = g.multi ? o[g.id].includes(c.id) : o[g.id] === c.id; return `<button class="${on ? 'on' : ''}" onclick="A.opt('${g.id}','${c.id}',${!!g.multi})">${T(c.label)}${c.price ? ` · ${c.price > 0 ? '+' : ''}${money(c.price).replace('Rp ', '')}` : ''}</button>`; }).join('')}</div></div>`).join('')}
      <div class="grp"><small>${U('fulfilment')}</small><div class="seg">${p.fulfil.map(f => `<button class="${ful === f ? 'on' : ''}" onclick="A.fulfil('${f}')">${f === 'pickup' ? U('pickup') : U('delivery')}</button>`).join('')}</div></div>
      <div class="tot"><span class="sub">${U('total')}</span><b>${money(total(p, o))}</b></div><p class="note">${U('noPayment')}</p>`;
    foot = back + btn(U('placeOrder'), 'A.go(5)', 'pri');
  } else if (!sel && step === 5) {
    body = `${crumb}<h1>${T(x.outcomeT)}</h1><p class="sub">${U('noPayment')}</p><div class="hint">${icon('globe', 30)}<span>${LG() === 'id' ? 'Pesanan Anda berjalan di layar TV.' : 'Your order is playing on the TV.'}</span></div>`;
    foot = btn(fill(U('seeSeller'), { n: se.name }), 'A.bridge()', 'pri') + btn(U('another'), 'A.another()');
  }
  mn.innerHTML = body; ft.innerHTML = foot; mn.scrollTop = view.lastKey === s.step + ':' + s.story + ':' + s.persona ? mn.scrollTop : 0; view.lastKey = s.step + ':' + s.story + ':' + s.persona;
}
/* No room yet (a phone that opened the address without scanning the QR): ask for the code shown on the TV. */
function joinView() {
  const id = (navigator.language || '').toLowerCase().startsWith('id');
  const t = (en, bi) => (id ? bi : en);
  hd.innerHTML = `<div class="logo"><img src="assets/logo/ion-mark-light.png" alt="ION"><span>Experience</span></div>`;
  mn.innerHTML = `<div class="eb">${t('Join', 'Bergabung')}</div><h1>${t('Enter the code on the TV', 'Masukkan kode di layar TV')}</h1>
    <p class="sub">${t('Or scan the QR code on the TV with your camera.', 'Atau pindai kode QR di layar TV dengan kamera Anda.')}</p>
    <input id="rc" class="rc" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="K7M2Q">
    <p class="note" id="re"></p>`;
  ft.innerHTML = btn(t('Join', 'Bergabung') + ' →', 'goRoom()', 'pri');
  $('#rc').addEventListener('keydown', e => { if (e.key === 'Enter') goRoom(); });
}
window.goRoom = () => {
  const v = $('#rc').value.trim();
  if (!/^[A-Za-z0-9_-]{1,24}$/.test(v)) { $('#re').textContent = '…'; return; }
  location.search = '?room=' + encodeURIComponent(v.toLowerCase());
};

if (!Sync.init('ctl')) joinView();
else {
  Sync.ping('ctl');
  Sync.start(s => { document.documentElement.lang = s.lang; view(s); }, ok => {});
  view(S()); bumpIdle();
}
