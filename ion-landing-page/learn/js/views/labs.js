import { $, $$, esc, jsonBlock } from '../ui.js';
import * as store from '../store.js';
import LABS from '../../content/codelabs.js';
import { PAYLOAD_TASKS, SPEC_FIND, SPEC_BREAKING, SPEC_WORKED } from '../../content/tasks.js';
import { validateAll, validateSchema, LIMITS } from '../validate.js';
import { fieldHtml } from '../widgets.js';
import { quizHtml, gradeQuiz } from './lessons.js';

// ---------- payload lab ----------
const stepFor = (ctx, id, payload) => {
  if (!id.startsWith('storefront/')) return null;
  const a = payload?.context?.action;
  return Object.values(ctx.data.flows.storefront.data.phases).flatMap(p => p.steps).find(s => s.step === (a === 'catalog/publish' ? 'publish_catalog' : a) && (!s.trigger || id.endsWith(s.trigger)));
};
function typedBlocks(payload) {
  const out = [];
  (function walk(n, path) {
    if (!n || typeof n !== 'object') return;
    if (typeof n['@type'] === 'string') out.push({ path, type: n['@type'], node: n });
    for (const [k, v] of Object.entries(n)) walk(v, path ? `${path}.${k}` : k);
  })(payload, '');
  return out;
}

export function payload(ctx, rest, params) {
  const task = rest[0] === 'task' ? PAYLOAD_TASKS.find(t => t.id === rest[1]) : null;
  const id = task ? task.example : ctx.data.examples[rest.join('/')] ? rest.join('/') : 'storefront/select';
  const ex = ctx.data.examples[id];
  const data = structuredClone(ex.data);
  if (task) task.break(data);
  const back = params.get('back');
  return `<div class="wide">${back?.startsWith('#/') ? `<p><a class="btn ghost" href="${esc(back)}">← Back to your transaction step</a></p>` : ''}
  <h1>${task ? esc(task.title) : 'Payload explorer'}</h1>
  ${task ? `<p class="lead">${esc(task.brief)}</p><p class="expect"><b>Expected result:</b> ${esc(task.expect)}</p>${store.passed('payload:' + task.id) ? '<p class="ok">✔ Passed before. Try again if you like.</p>' : ''}` : '<p class="lead">Real examples from the repository. Edit one and validate it.</p>'}
  <div class="row"><label>Example <select data-ex>${Object.keys(ctx.data.examples).map(k => `<option ${k === id ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
    <span>Tasks:</span>${PAYLOAD_TASKS.map(t => `<a href="#/lab/payload/task/${t.id}">${store.passed('payload:' + t.id) ? '✔ ' : ''}${esc(t.title)}</a>`).join(' · ')}</div>
  <p class="caption">${ctx.fileLink(ex.path)}${task ? ' — deliberately broken for this task.' : ''}</p>
  <div class="split"><div><label for="pl">Payload</label><textarea id="pl" spellcheck="false" style="min-height:560px">${esc(JSON.stringify(data, null, 2))}</textarea>
    <div class="row"><button class="btn" data-validate>Validate</button><button class="btn ghost" data-restore>Restore</button></div></div>
  <div><div data-result aria-live="polite"></div>
    <details><summary>What this validator does not check</summary><ul>${LIMITS.map(l => `<li>${esc(l)}</li>`).join('')}</ul></details>
    <h3>Explain a field</h3><p class="caption">Pick a typed block, then a field.</p><div class="row"><select data-block aria-label="Typed block"></select><select data-field aria-label="Field"></select></div><div data-info></div></div></div></div>`;
}

export function mountPayload(root, ctx, rest) {
  const task = rest[0] === 'task' ? PAYLOAD_TASKS.find(t => t.id === rest[1]) : null;
  const ta = $('#pl', root), sel = $('[data-ex]', root), original = ta.value, id = sel.value;
  sel.onchange = () => location.hash = `#/lab/payload/${sel.value}`;
  let blocks = [];
  const fields = () => {
    const b = blocks[$('[data-block]', root).value];
    $('[data-field]', root).innerHTML = b ? Object.keys(b.node).filter(k => k[0] !== '@').map(k => `<option>${esc(k)}</option>`).join('') : '';
    info();
  };
  const info = () => {
    const b = blocks[$('[data-block]', root).value], f = $('[data-field]', root).value;
    $('[data-info]', root).innerHTML = b && f ? fieldHtml(ctx.data, b.type, f, ctx.fileLink) : '<p>No typed blocks in this payload. Its fields are defined by the API file.</p>';
  };
  $('[data-block]', root).onchange = fields;
  $('[data-field]', root).onchange = info;
  const run = byUser => {
    const out = $('[data-result]', root);
    let p;
    try { p = JSON.parse(ta.value); }
    catch (e) { out.innerHTML = `<p class="feedback no"><b>Not valid JSON.</b> ${esc(e.message)}. Fix the syntax before any schema can be checked.</p>`; return; }
    const v = validateAll(ctx.data.schemas, p, stepFor(ctx, id, p));
    const section = (title, help, list) => `<h2 class="issues">${title} ${list.length ? `<span class="no">${list.length}</span>` : '<span class="ok">✔</span>'}</h2>${list.length ? `<p class="caption">${help}</p><ul class="log">${list.slice(0, 25).map(e => `<li class="bad"><code>${esc(e.path)}</code><br>${esc(e.message)}${e.pack ? ` <span class="tag">${esc(e.pack)}</span>` : ''}</li>`).join('')}</ul>` : ''}`;
    out.innerHTML = section('Envelope schema', 'The request or callback shape in the API file for this action.', v.envelope)
      + section('Extension schemas', 'Blocks with an ION @type, checked against their pack.', v.packs)
      + section('Flow and business checks', 'Required fields of the Storefront step, and arithmetic.', v.flow)
      + (v.warnings.length ? `<p class="caption">${v.warnings.length} format warning(s), for example <code>${esc(v.warnings[0].path)}</code> ${esc(v.warnings[0].message)}.</p>` : '');
    if (byUser && task && v.valid && task.goal(p)) { store.passTask('payload:' + task.id); out.insertAdjacentHTML('afterbegin', '<p class="feedback ok"><b>Task passed.</b> The payload is clean and the fault is fixed.</p>'); }
    else if (byUser && task) out.insertAdjacentHTML('afterbegin', `<p class="feedback no"><b>Not passed yet.</b> ${v.valid ? 'The validator is satisfied, but the intended fault is not fixed. Read the brief again.' : 'Start with the first issue below.'}</p>`);
    blocks = typedBlocks(p);
    $('[data-block]', root).innerHTML = blocks.map((b, i) => `<option value="${i}">${esc(b.type)} — ${esc(b.path)}</option>`).join('');
    fields();
  };
  $('[data-validate]', root).onclick = () => run(true);
  $('[data-restore]', root).onclick = () => { ta.value = original; run(false); };
  run(false);
}

// ---------- coding labs ----------
export function code(ctx, id) {
  const lab = LABS.find(l => l.id === id);
  if (!lab) return `<div class="wide"><h1>Coding labs</h1><p class="lead">JavaScript is the reference language and runs in your browser. Each brief states the behaviour in plain words, so you can build the same thing in Java, Python, Go or anything else.</p>
    <div class="cards">${LABS.map(l => `<a class="card" href="#/lab/code/${l.id}">${store.passed('code:' + l.id) ? '<span class="state demonstrated">Passed</span>' : '<span class="state">To do</span>'}<h3>${esc(l.title)}</h3><p>Lesson: ${esc(ctx.lessons[l.lesson].title)}</p></a>`).join('')}</div></div>`;
  return `<div class="wide"><div class="crumb"><a href="#/lab/code">Coding labs</a></div><h1>${esc(lab.title)}</h1>
  <div class="split"><div>${lab.brief}
    <details><summary>Expected result: every check passes</summary><ul>${[...lab.tests.toString().matchAll(/\bt\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)].map(m => `<li>${esc(m[2])}</li>`).join('')}</ul></details>
    ${lab.hints.map((h, i) => `<details><summary>Hint ${i + 1}</summary><p>${esc(h)}</p></details>`).join('')}
    <details><summary>Solution</summary><pre><code>${esc(lab.solution)}</code></pre></details>
    <p><a href="#/lesson/${lab.lesson}">Read the lesson: ${esc(ctx.lessons[lab.lesson].title)}</a></p></div>
  <div><label for="src">Your code</label><textarea id="src" spellcheck="false" style="min-height:420px">${esc(lab.starter)}</textarea>
    <div class="row"><button class="btn" data-run>Run tests</button><button class="btn ghost" data-reset>Reset code</button></div>
    <p class="caption">Press Tab to move on from the editor. Code runs in a background worker in this browser and is stopped after 5 seconds.</p>
    <div data-out aria-live="polite"></div></div></div></div>`;
}
export function mountCode(root, ctx, id) {
  const lab = LABS.find(l => l.id === id);
  if (!lab) return;
  const src = $('#src', root), out = $('[data-out]', root), key = 'ion-learn-code-' + id;
  try { src.value = localStorage.getItem(key) || lab.starter; } catch { /* ignore */ }
  src.oninput = () => { try { localStorage.setItem(key, src.value); } catch { /* ignore */ } };
  $('[data-reset]', root).onclick = () => { src.value = lab.starter; src.oninput(); out.innerHTML = ''; };
  $('[data-run]', root).onclick = e => {
    const btn = e.target;
    btn.disabled = true;
    out.innerHTML = '<p>Running…</p>';
    const w = new Worker(new URL('../labs/worker.js', import.meta.url), { type: 'module' });
    let limit;
    const finish = html => { clearTimeout(limit); w.terminate(); btn.disabled = false; out.innerHTML = html; };
    const boot = setTimeout(() => finish('<p class="feedback no">The test runner did not start. Reload and try again.</p>'), 10000);
    w.onerror = () => { clearTimeout(boot); finish('<p class="feedback no">The test runner could not load.</p>'); };
    w.onmessage = ({ data }) => {
      if (data === 'ready') {
        clearTimeout(boot);
        limit = setTimeout(() => finish('<p class="feedback no"><b>Stopped after 5 seconds.</b> Look for a loop that never ends.</p>'), 5000);
        w.postMessage({ id, code: src.value, examples: ctx.data.examples });
        return;
      }
      const all = data.every(r => r[1]);
      if (all) store.passTask('code:' + id);
      finish(`<p class="feedback ${all ? 'ok' : 'no'}"><b>${data.filter(r => r[1]).length} of ${data.length} tests passed.</b></p><ul class="log">${data.map(([n, ok, err]) => `<li class="${ok ? '' : 'bad'}">${ok ? '✔' : '✘'} ${esc(n)}${err ? `<br><code>${esc(err)}</code>` : ''}</li>`).join('')}</ul>`);
    };
  };
}

// ---------- specification lab ----------
export function spec(ctx) {
  const W = SPEC_WORKED;
  const done = t => store.passed('spec:' + t) ? '<span class="state demonstrated">Passed</span>' : '';
  const box = (k, label, file) => `<label for="w-${k}"><b>${label}</b> <span class="caption">${esc(file)}</span></label><textarea id="w-${k}" spellcheck="false" style="min-height:${k === 'schema' ? 130 : 56}px">${esc(W[k])}</textarea>`;
  return `<div class="wide"><h1>Specification lab</h1><p class="lead">Find the files, make a change the way the repository does it, and review compatibility. This is practice: nothing is written to ion-specs.</p>
  <h2 id="find">1. Find the files for order confirmation ${done('find')}</h2>
  <p>Paste or choose the repository path for each. The <a href="#/reference">developer reference</a> helps you search.</p>
  <form data-find>${SPEC_FIND.map((f, i) => `<fieldset><legend>${esc(f.q)}</legend><input type="text" list="paths" data-i="${i}" style="width:100%" aria-label="${esc(f.q)}" placeholder="releases/release2/…"><div data-fb></div></fieldset>`).join('')}
  <datalist id="paths">${ctx.data.files.filter(f => /^releases\/release2\/(schema\/(core|common\/Payment|extension\/trade\/TradePerformance)|flows\/trade\/patterns\/storefront)/.test(f.p)).map(f => `<option value="${esc(f.p)}">`).join('')}</datalist><button class="btn">Check paths</button></form>
  <h2 id="worked">2. Worked change: where should the parcel be handed over? ${done('worked')}</h2>
  <div class="panel"><p><span class="tag ill">Illustrative</span> This change is an exercise, not a proposal ION has accepted.</p>
  <h3>Business requirement</h3><p>Buyers in apartments and offices want to ask for handover at the security post or reception, and the courier system must act on it.</p>
  <h3>Existing schema review</h3><ul><li><code>Contract.contractAttributes.deliveryPreferences</code> offers <code>leaveAtDoor</code>, <code>contactless</code> and <code>preferredTimeSlot</code>. None names a handover point.</li>
  <li><code>buyerInstructions</code> is free text. It would be enough if a person reads it. A courier system cannot route on it.</li><li><code>IONTradePerformance</code> has no <code>${W.field}</code>.</li></ul>
  <h3>Proposed change</h3><p>One optional string, <code>${W.field}</code>, with values ${W.values.map(v => `<code>${v}</code>`).join(', ')}, on <code>IONTradePerformance</code>. Not required, so existing messages stay valid.</p></div>
  ${box('schema', 'Schema update: the property', W.pack + '/attributes.yaml (mirror in schema.json). Shown as JSON.')}
  ${box('context', 'Context update', W.pack + '/context.jsonld')}${box('vocab', 'Vocabulary update', W.pack + '/vocab.jsonld')}${box('example', 'Example value in a payload', W.pack + '/examples/')}
  <div class="row"><button class="btn" data-worked>Run positive and negative tests</button><button class="btn ghost" data-solve>Show a solution</button></div><div data-wout aria-live="polite"></div>
  <details><summary>Compatibility review</summary><ul><li>Optional and additive: old messages still validate.</li><li>A receiver that ignores it delivers as before, so a buyer must not assume it will be honoured. Say so in the description.</li><li>Adding a fourth value later can break receivers that validate the enum strictly.</li><li>It belongs in Release 2, the draft. Release 1 is immutable.</li></ul></details>
  <details><summary>Change documentation</summary><p>Add a <code>CHANGELOG.md</code> entry under Release 2:</p><pre><code>### handoverPoint on IONTradePerformance
- New optional string: RECIPIENT, SECURITY_POST, RECEPTION.
- Additive. Existing messages remain valid; receivers may ignore it.</code></pre>
  <p>Then keep <code>profile.json</code> and the pack README aligned, record checksums and run <code>ruby tools/release/validate_release.rb releases/release2</code>.</p></details>
  <h2 id="breaking">3. Spot the breaking changes ${done('breaking')}</h2><form data-break>${quizHtml(SPEC_BREAKING, 'brk')}<button class="btn">Submit</button></form></div>`;
}
export function mountSpec(root, ctx) {
  const W = SPEC_WORKED;
  $('[data-find]', root).onsubmit = e => {
    e.preventDefault();
    const results = $$('input', e.target).map(input => {
      const ok = SPEC_FIND[input.dataset.i].a.includes(input.value.trim());
      $('[data-fb]', input.parentElement).innerHTML = `<p class="feedback ${ok ? 'ok' : 'no'}">${ok ? 'Correct.' : `Not that file. Search the reference for “${esc(SPEC_FIND[input.dataset.i].search)}”.`}</p>`;
      return ok;
    });
    if (results.every(Boolean)) store.passTask('spec:find');
  };
  $('[data-break]', root).onsubmit = e => { e.preventDefault(); if (gradeQuiz($('fieldset', e.target), SPEC_BREAKING)) store.passTask('spec:breaking'); };
  $('[data-solve]', root).onclick = () => Object.entries(W.solution).forEach(([k, v]) => $('#w-' + k, root).value = v);
  $('[data-worked]', root).onclick = () => {
    const out = $('[data-wout]', root), parsed = {};
    for (const k of ['schema', 'context', 'vocab', 'example']) {
      try { parsed[k] = JSON.parse($('#w-' + k, root).value); }
      catch (e) { out.innerHTML = `<p class="feedback no">The ${k} box is not valid JSON: ${esc(e.message)}</p>`; return; }
    }
    const { schema, context, vocab, example } = parsed;
    const ok = v => !validateSchema(ctx.data.schemas, schema, v).length;
    const base = ctx.data.examples['storefront/select'].data.message.contract.performance[0].performanceAttributes;
    const pack = ctx.data.schemas.packs[W.type];
    const rows = [
      ['Schema: a documented string', schema.type === 'string' && String(schema.description || '').length > 10],
      ['Positive: all three values are accepted', W.values.every(ok)],
      ['Negative: "GARAGE" is rejected', !ok('GARAGE')],
      ['Negative: a number is rejected', !ok(3)],
      ['Your example value is valid', ok(example)],
      ['Compatibility: the existing block without the field still passes the pack', !validateSchema(ctx.data.schemas, { $ref: pack.ref }, base).length],
      ['Context maps the term into the ion: namespace', context[W.field] === 'ion:' + W.field],
      ['Vocabulary defines the same IRI with a comment', vocab['@id'] === 'ion:' + W.field && String(vocab['rdfs:comment'] || '').length > 10]
    ];
    const all = rows.every(r => r[1]);
    if (all) store.passTask('spec:worked');
    out.innerHTML = `<p class="feedback ${all ? 'ok' : 'no'}"><b>${rows.filter(r => r[1]).length} of ${rows.length} checks passed.</b></p><ul class="log">${rows.map(([n, r]) => `<li class="${r ? '' : 'bad'}">${r ? '✔' : '✘'} ${esc(n)}</li>`).join('')}</ul>${all ? jsonBlock({ ...base, [W.field]: example }, 'Example payload block') : ''}`;
  };
}
