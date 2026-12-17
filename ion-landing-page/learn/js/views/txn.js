import { $, $$, esc, jsonBlock } from '../ui.js';
import * as store from '../store.js';
import { FLOWS, FAILURES } from '../../content/txn.js';
import { TXN_TASKS } from '../../content/tasks.js';
import { validateAll } from '../validate.js';
import { signDemo, verifyDemo, supported } from '../crypto.js';
import { quizHtml, gradeQuiz } from './lessons.js';

let timer = null, view = 'both';
export function stopPlayback() { clearInterval(timer); timer = null; }
const action = e => e.data.context.action;
const other = r => r === 'BAP' ? 'BPP' : 'BAP';

export function render(ctx, flowId = 'order', n = 0) {
  const flow = FLOWS[flowId] || FLOWS.order;
  if (!FLOWS[flowId]) flowId = 'order';
  n = Math.max(0, Math.min(flow.steps.length - 1, +n || 0));
  return `<div class="wide"><h1>Transaction lab</h1>
  <p class="sim">Simulation built from repository examples. Acknowledgements, routing and signatures are generated here to illustrate behaviour. Nothing is sent anywhere.</p>
  <div class="row"><label>Flow <select data-flow>${Object.entries(FLOWS).map(([k, f]) => `<option value="${k}" ${k === flowId ? 'selected' : ''}>${f.title}</option>`).join('')}</select></label>
    <label>View as <select data-view><option value="both">Both sides</option><option value="BAP" ${view === 'BAP' ? 'selected' : ''}>Buyer (BAP)</option><option value="BPP" ${view === 'BPP' ? 'selected' : ''}>Seller (BPP)</option></select></label></div>
  <div class="row"><button class="btn ghost" data-nav="reset">⏮ Reset</button><button class="btn ghost" data-nav="back" ${n === 0 ? 'disabled' : ''}>◀ Back</button>
    <button class="btn" data-nav="play">${timer ? '⏸ Pause' : '▶ Play'}</button><button class="btn ghost" data-nav="next" ${n === flow.steps.length - 1 ? 'disabled' : ''}>Forward ▶</button>
    <button class="btn ghost" data-nav="replay">↺ Replay this step</button><span aria-live="polite">Step ${n + 1} of ${flow.steps.length}</span></div>
  ${flowId === 'order' ? '' : `<p class="caption">This branch starts from a confirmed order, or after it. Its examples use their own identifiers.</p>`}
  <div class="txn"><ol class="seq" aria-label="Messages">${flow.steps.map((s, i) => {
    const a = action(ctx.data.examples[s.ex]);
    const dir = view === 'both' ? `${s.from} → ${a === 'catalog/publish' ? 'catalogue' : other(s.from)}` : s.from === view ? 'you send' : a === 'catalog/publish' ? 'you crawl' : 'you receive';
    return `<li><button type="button" data-step="${i}" ${i === n ? 'aria-current="step"' : ''} class="${i > n ? 'other' : ''}">${esc(a)}<small>${dir}</small></button></li>`;
  }).join('')}</ol><section data-detail></section></div>
  <h2>Check yourself</h2>${TXN_TASKS.filter(t => !t.flow || t.flow === flowId).map(t => `<form data-task="${t.id}">${store.passed('txn:' + t.id) ? '<p class="ok">✔ Passed</p>' : ''}${quizHtml(t, t.id)}<button class="btn ghost">Submit</button></form>`).join('')}
  <p class="caption">Release 2 has return and substitution examples. They are not simulated here yet.</p></div>`;
}

export function mount(root, ctx, flowId = 'order', n = 0) {
  const flow = FLOWS[flowId] || FLOWS.order;
  if (!FLOWS[flowId]) flowId = 'order';
  n = Math.max(0, Math.min(flow.steps.length - 1, +n || 0));
  const go = i => location.hash = `#/lab/transaction/${flowId}/${i}`;
  $('[data-flow]', root).onchange = e => { stopPlayback(); location.hash = `#/lab/transaction/${e.target.value}/0`; };
  $('[data-view]', root).onchange = e => { view = e.target.value; ctx.rerender(); };
  $$('[data-step]', root).forEach(b => b.onclick = () => { stopPlayback(); go(+b.dataset.step); });
  $$('[data-nav]', root).forEach(b => b.onclick = () => {
    const k = b.dataset.nav;
    if (k === 'play') {
      if (timer) { stopPlayback(); ctx.rerender(); return; }
      let i = n === flow.steps.length - 1 ? 0 : n;
      timer = setInterval(() => { if (++i >= flow.steps.length) { stopPlayback(); ctx.rerender(); } else go(i); }, 3000);
      if (i !== n) go(i); else ctx.rerender();
      return;
    }
    stopPlayback();
    if (k === 'replay') return ctx.rerender();
    const t = k === 'reset' ? 0 : k === 'back' ? n - 1 : n + 1;
    t === n ? ctx.rerender() : go(t);
  });
  $$('form[data-task]', root).forEach(f => f.onsubmit = e => {
    e.preventDefault();
    const t = TXN_TASKS.find(x => x.id === f.dataset.task);
    if (gradeQuiz($('fieldset', f), t)) store.passTask('txn:' + t.id);
  });
  const cur = $('[aria-current=step]', root), list = $('.seq', root);
  list.scrollTop = cur.offsetTop - list.offsetTop - list.clientHeight / 2;
  detail($('[data-detail]', root), ctx, flowId, flow, n);
}

async function detail(el, ctx, flowId, flow, n) {
  const step = flow.steps[n], ex = ctx.data.examples[step.ex], c = ex.data.context, a = action(ex);
  const publish = a === 'catalog/publish';
  const from = step.from, to = publish ? 'catalogue service / buyer crawl' : other(from);
  const name = r => r === 'BAP' ? `Buyer app (BAP, ${c.bapId || 'bapId not set'})` : r === 'BPP' ? `Seller app (BPP, ${c.bppId || 'bppId not set'})` : r;
  const isCallback = a.startsWith('on_');
  const pair = flow.steps.map((s, i) => ({ i, e: ctx.data.examples[s.ex] })).filter(x => x.i !== n && x.e.data.context.messageId === c.messageId);
  const request = isCallback ? pair.find(x => action(x.e) === a.slice(3) && x.i < n) : null;
  const callbacks = !isCallback ? pair.filter(x => action(x.e) === 'on_' + a && x.i > n) : [];
  const flowStep = Object.values(ctx.data.flows.storefront.data.phases).flatMap(p => p.steps).find(s => s.step === (publish ? 'publish_catalog' : a) && (!s.trigger || step.ex.endsWith(s.trigger)));
  const v = validateAll(ctx.data.schemas, ex.data, step.ex.startsWith('storefront/') ? flowStep : null);
  const issues = [...v.envelope, ...v.packs, ...v.flow];
  const target = from === 'BAP' ? c.bppUri : c.bapUri;
  const receiverModule = from === 'BAP' ? 'bppTxnReceiver' : 'bapTxnReceiver';
  const back = encodeURIComponent(`#/lab/transaction/${flowId}/${n}`);
  const link = (x) => `<a href="#/lab/transaction/${flowId}/${x.i}">step ${x.i + 1}: ${esc(action(x.e))}</a>`;
  const reuse = isCallback && !request && a !== 'on_status' ? '' : '';
  const sharedNote = a.includes('support') ? '<br><span class="caption">The repository examples reuse one messageId for every grievance message, although the flow text says unsolicited events take a new one.</span>'
    : a.includes('status') ? '<br><span class="caption">All status updates here share the messageId of the /status request.</span>' : '';
  el.innerHTML = `<h2 style="margin-top:0">${esc(a)}</h2><p>${esc(step.purpose)}</p>${reuse}
  <div class="row"><a class="btn green" href="#/lesson/${step.lesson}?back=${back}">Learn this concept: ${esc(ctx.lessons[step.lesson].title)}</a><a class="btn ghost" href="#/lab/payload/${step.ex}?back=${back}">Edit this payload</a></div>
  <dl class="facts">
    <dt>Sender</dt><dd>${esc(name(from))}</dd><dt>Receiver</dt><dd>${esc(name(to))}</dd>
    <dt>Acknowledgement</dt><dd>${publish ? 'The publish call’s own HTTP response. No /catalog/on_publish through the ONIX plugin.' : `<code>{"message":{"status":"ACK","messageId":"${esc(c.messageId)}"}}</code> with a <code>Signature</code> header (illustrative)`}</dd>
    <dt>Callback</dt><dd>${publish ? 'None' : isCallback ? (request ? `This is the callback to ${link(request)}` : 'This is a callback with no request in this view (pushed unasked)') : callbacks.length ? callbacks.map(link).join(', ') : `Expect on_${esc(a)}`}</dd>
    <dt>transactionId</dt><dd><code>${esc(c.transactionId || '—')}</code></dd><dt>messageId</dt><dd><code>${esc(c.messageId || '—')}</code>${sharedNote}</dd>
    <dt>Contract ID</dt><dd><code>${esc(ex.data.message?.contract?.id || ex.data.message?.support?.orderId || '—')}</code></dd>
    <dt>Routing</dt><dd>${publish ? 'Seller app → ONIX publish module → signed catalogue files and index' : `${from === 'BAP' ? 'Buyer' : 'Seller'} app → own ONIX caller (addRoute) → <code>${esc((target || '?') + '/' + a)}</code> → ${receiverModule} → ${from === 'BAP' ? 'seller' : 'buyer'} webhook`}</dd>
    <dt>Signature</dt><dd data-sig>Checking…</dd>
    <dt>State change</dt><dd>${esc(step.change)}</dd>
    <dt>Specification</dt><dd class="files">${ctx.fileLink(ex.path)}${ctx.fileLink(step.ex.startsWith('cancellation/') ? ctx.data.flows.cancellation.path : ctx.data.flows.storefront.path)}${ctx.fileLink(a.includes('reconcile') ? ctx.data.schemas.apiAdditional : ctx.data.schemas.api)}</dd>
    <dt>Schema check</dt><dd>${issues.length ? `<span class="no">${issues.length} issue(s) in this repository example</span>: ${esc(issues[0].path)} ${esc(issues[0].message)}` : '<span class="ok">No issues found by this partial validator</span>'}</dd>
  </dl>
  <h3>Payload</h3>${jsonBlock(ex.data)}
  <h3>Failure injection</h3><div class="row">${FAILURES.map(f => `<button type="button" class="btn ghost" data-fail="${f.id}">${f.name}</button>`).join('')}</div><div data-failout aria-live="polite"></div>`;
  $$('[data-fail]', el).forEach(b => b.onclick = () => {
    const f = FAILURES.find(x => x.id === b.dataset.fail);
    const out = $('[data-failout]', el);
    out.innerHTML = `<form class="panel"><p><b>Injected into ${esc(a)}:</b> ${esc(f.what)}</p>${quizHtml({ q: 'What should the receiving side do?', o: f.choices }, 'fail')}<button class="btn">Decide</button></form>`;
    $('form', out).onsubmit = e => { e.preventDefault(); if (gradeQuiz($('fieldset', out), { a: f.answer, why: f.why })) store.passTask('txn:failure'); };
  });
  const sig = $('[data-sig]', el);
  if (!await supported()) { sig.textContent = 'Ed25519 is not available in this browser.'; return; }
  const body = JSON.stringify(ex.data), keyId = `${from === 'BAP' ? c.bapId : c.bppId}|demo-key|ed25519`;
  const signed = await signDemo(from, keyId, body);
  const ok = await verifyDemo(from, signed, body);
  sig.innerHTML = `<span class="${ok ? 'ok' : 'no'}">${ok ? '✔ Verified' : '✘ Failed'}</span> in simulation with a throwaway key. <details><summary>Authorization header</summary><code>${esc(signed.header)}</code></details>`;
}
