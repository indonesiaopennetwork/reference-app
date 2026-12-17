import { $, $$, esc, tags, jsonBlock, pick, shuffle } from '../ui.js';
import * as store from '../store.js';
import { mountWidgets } from '../widgets.js';
import { JOURNEYS, TOPICS } from '../../content/journeys.js';
import { TROUBLE } from '../../content/troubleshooting.js';

export const badge = l => { const s = store.conceptState(l); return `<span class="state ${s}">${store.STATE_LABEL[s]}</span>`; };

function exerciseHtml(x) {
  if (x.type === 'match') return x.items.map((it, i) => `<fieldset><legend>${esc(it[0])}</legend>${x.options.map((o, j) => `<label><input type="radio" name="m${i}" value="${j}"> ${esc(o)}</label>`).join('')}<div data-fb="${i}"></div></fieldset>`).join('');
  if (x.type === 'multi') return `<fieldset><legend>Select every correct answer</legend>${x.options.map((o, j) => `<label><input type="checkbox" value="${j}"> ${esc(o)}</label>`).join('')}</fieldset>`;
  return `<ol class="order">${shuffle(x.items.map((t, i) => i), 3).map(i => `<li data-i="${i}"><span>${esc(x.items[i])}</span><button type="button" data-up aria-label="Move up: ${esc(x.items[i])}">↑</button><button type="button" data-down aria-label="Move down: ${esc(x.items[i])}">↓</button></li>`).join('')}</ol>`;
}

export function quizHtml(q, name) {
  return `<fieldset><legend>${esc(q.q)}</legend>${q.o.map((o, j) => `<label><input type="${Array.isArray(q.a) ? 'checkbox' : 'radio'}" name="${name}" value="${j}"> ${esc(o)}</label>`).join('')}<div data-fb></div></fieldset>`;
}
export function gradeQuiz(fieldset, q) {
  const got = $$('input:checked', fieldset).map(i => +i.value);
  const want = [].concat(q.a);
  const ok = got.length === want.length && want.every(v => got.includes(v));
  $('[data-fb]', fieldset).innerHTML = `<p class="feedback ${ok ? 'ok' : 'no'}">${ok ? `<b>Correct.</b> ${esc(q.why)}` : got.length ? '<b>Not yet.</b> Look again and retry.' : 'Choose an answer.'}</p>`;
  return ok;
}

export function lesson(ctx, id, params) {
  const l = ctx.lessons[id];
  if (!l) return '<div class="read"><h1>Lesson not found</h1><p><a href="#/topics">Find a topic</a></p></div>';
  store.mark(id, 'opened');
  const back = params.get('back'), from = params.get('from');
  const ex = l.example.ex ? ctx.data.examples[l.example.ex] : null;
  const list = items => `<ul>${items.map(i => `<li>${tags(i)}</li>`).join('')}</ul>`;
  const journey = JOURNEYS[store.state().path];
  const inJourney = journey?.steps.some(x => x.lessons.includes(id));
  const order = inJourney ? journey.steps.flatMap(x => x.lessons) : TOPICS.find(t => t[1].includes(id))?.[1] || [];
  const idx = inJourney ? order.indexOf(id) : -1;
  const at = order.indexOf(id);
  const prevId = at > 0 ? order[at - 1] : null, nextId = at >= 0 ? order[at + 1] : null;
  const building = journey && !journey.learn && idx >= 0;
  const earlier = idx > 0 ? order[idx - 1] : null;
  const fixes = TROUBLE.flatMap(g => g[1]).filter(t => t[3] === id);
  return `<article class="read">
  ${back && back.startsWith('#/') ? `<p><a class="btn ghost" href="${esc(back)}">← Back to your transaction step</a></p>` : ''}
  ${from && /^[\w-]+$/.test(from) ? `<p><a class="btn ghost" href="../#${from}">← Back to the demo flow</a></p>` : ''}
  <div class="crumb">${idx >= 0 ? `<a href="#/${journey.learn ? 'learn' : 'build/' + store.state().path}">${esc(journey.title)}</a>` : '<a href="#/topics">Topics</a>'} · ${l.minutes} min reading${building ? ` · <span data-badge>${badge(l)}</span>` : ''}</div>
  <h1>${esc(l.title)}</h1><p class="lead">${esc(l.summary)}</p>
  <dl class="facts about"><dt>Before this</dt><dd>${earlier ? `<a href="#/lesson/${earlier}">${esc(ctx.lessons[earlier].title)}</a>` : 'HTTP APIs and JSON. No earlier lesson needed.'}</dd><dt>On this page</dt><dd class="jumps">${[['concept', 'Concept'], ['example', 'Example'], ['practise', building ? 'Practise' : 'Check yourself'], ...(fixes.length ? [['trouble', 'Troubleshooting']] : [])].map(([k, t]) => `<button type="button" data-jump="${k}">${t}</button>`).join('')}</dd></dl>
  <section id="concept" tabindex="-1">
  <h2>In simple words</h2>${tags(l.simple)}
  <h2>Why it matters in ION</h2>${tags(l.why)}
  <h2>How it works</h2>${tags(l.technical)}
  <details><summary>Advanced</summary>${tags(l.advanced)}</details>
  <details><summary>Who does what</summary><h3>You are responsible for</h3>${list(l.developer)}<h3>Infrastructure handles</h3>${list(l.infrastructure)}</details></section>
  <section id="example" tabindex="-1">
  <h2>ION example</h2>
  ${ex ? `${jsonBlock(pick(ex.data, l.example.pick))}<p class="caption">${l.example.pick ? 'Shortened from' : 'From'} ${ctx.fileLink(ex.path)}. ${esc(l.example.caption || '')}</p>` : `<pre><code>${esc(l.example.code)}</code></pre>`}
  <div class="note"><h3>Common mistakes</h3>${list(l.mistakes)}</div></section>
  <section id="practise" tabindex="-1">
  <details data-practise ${building ? 'open' : ''}><summary>${building ? 'Practise' : 'Check yourself (optional)'}</summary>
  <h2>Exercise</h2><p>${esc(l.exercise.prompt)}</p><p class="expect"><b>Expected result:</b> ${l.exercise.type === 'order' ? 'every step in the right order' : l.exercise.type === 'multi' ? 'all the right choices and no others' : 'every item matched correctly'}. You see why once it is correct.</p><form data-ex>${exerciseHtml(l.exercise)}<button class="btn">Check my answer</button><div data-exfb aria-live="polite"></div></form>
  <h2 id="check">Knowledge check</h2><p>All ${l.check.length} correct in one go demonstrates the concept. Retry as often as you like.</p>
  <form data-check>${l.check.map((q, i) => quizHtml(q, 'q' + i)).join('')}<button class="btn">Submit answers</button><div data-checkfb aria-live="polite"></div></form>
  ${l.lab ? `<h2>Practical task</h2><p>${store.passed(l.lab) ? '<span class="ok">✔ Passed.</span>' : 'Needed for “Demonstrated”:'} <a href="${ctx.taskLink(l.lab)}">${esc(ctx.taskName(l.lab))}</a></p>` : ''}
  </details></section>
  ${fixes.length ? `<section id="trouble" tabindex="-1"><h2>Troubleshooting</h2>${fixes.map(([symptom, cause, fix]) => `<details><summary>${esc(symptom)}</summary><p><b>Likely cause:</b> ${esc(cause)}</p><p><b>What to do:</b> ${esc(fix)}</p></details>`).join('')}<p><a href="#/troubleshooting">All troubleshooting</a></p></section>` : ''}
  <details><summary>Source files</summary><div class="files">${l.sources.map(ctx.fileLink).join('')}</div></details>
  <nav class="pager" aria-label="Previous and next lesson">${prevId ? `<a href="#/lesson/${prevId}"><small>← Previous</small>${esc(ctx.lessons[prevId].title)}</a>` : '<span></span>'}${nextId ? `<a class="next" href="#/lesson/${nextId}"><small>Next →</small>${esc(ctx.lessons[nextId].title)}</a>` : `<a class="next" href="${idx >= 0 ? `#/${journey.learn ? 'learn' : 'build/' + store.state().path}` : '#/topics'}"><small>Done →</small>${idx >= 0 ? 'Back to all steps' : 'Other topics'}</a>`}</nav>
  </article>`;
}

export function mountLesson(root, ctx, id) {
  const l = ctx.lessons[id];
  if (!l) return;
  mountWidgets(root, ctx.data);
  $$('[data-jump]', root).forEach(b => b.onclick = () => {
    const to = $(`#${b.dataset.jump}`, root);
    const d = $('details[data-practise]', to); if (d) d.open = true;
    to.scrollIntoView(); to.focus({ preventScroll: true });
  });
  $$('[data-up],[data-down]', root).forEach(b => b.onclick = () => {
    const li = b.closest('li'), up = 'up' in b.dataset, other = up ? li.previousElementSibling : li.nextElementSibling;
    if (other) { up ? other.before(li) : other.after(li); b.focus(); }
  });
  const refresh = () => { const b = $('[data-badge]', root); if (b) b.innerHTML = badge(l); };
  $('[data-ex]', root).onsubmit = e => {
    e.preventDefault();
    const x = l.exercise, form = e.target;
    let ok;
    if (x.type === 'match') {
      ok = true;
      x.items.forEach((it, i) => {
        const v = $(`input[name=m${i}]:checked`, form), right = v && +v.value === it[1];
        ok = ok && !!right;
        $(`[data-fb="${i}"]`, form).innerHTML = `<p class="feedback ${right ? 'ok' : 'no'}">${right ? `Correct. ${esc(it[2])}` : v ? 'Not this one. Try again.' : 'Choose an answer.'}</p>`;
      });
    } else {
      const got = x.type === 'multi' ? $$('input:checked', form).map(i => +i.value) : $$('.order li', form).map(li => +li.dataset.i);
      ok = x.type === 'multi' ? got.length === x.answers.length && x.answers.every(a => got.includes(a)) : got.every((v, i) => v === i);
      $('[data-exfb]', form).innerHTML = `<p class="feedback ${ok ? 'ok' : 'no'}">${ok ? `<b>Correct.</b> ${esc(x.why)}` : `<b>Not yet.</b> ${x.type === 'multi' ? 'At least one choice is wrong or missing.' : 'At least one step is out of place.'}`}</p>`;
    }
    if (ok) { store.mark(id, 'exercise'); refresh(); }
  };
  $('[data-check]', root).onsubmit = e => {
    e.preventDefault();
    const results = $$('fieldset', e.target).map((f, i) => gradeQuiz(f, l.check[i]));
    const ok = results.every(Boolean);
    $('[data-checkfb]', e.target).innerHTML = `<p class="feedback ${ok ? 'ok' : 'no'}">${results.filter(Boolean).length} of ${results.length} correct.</p>`;
    if (ok) { store.mark(id, 'check'); refresh(); }
  };
}

export const glossary = ctx => `<div class="read"><h1>Glossary</h1><input type="search" data-q placeholder="Search terms" aria-label="Search the glossary">
  <dl data-list></dl></div>`;
export function mountGlossary(root, ctx, params) {
  const q = $('[data-q]', root);
  q.value = params.get('q') || '';
  const paint = () => {
    const s = q.value.trim().toLowerCase();
    const rows = ctx.glossary.filter(g => !s || (g[0] + ' ' + g[1]).toLowerCase().includes(s)).sort((a, b) => (b[0].toLowerCase().startsWith(s) - a[0].toLowerCase().startsWith(s)) || a[0].localeCompare(b[0]));
    $('[data-list]', root).innerHTML = rows.map(([t, d, l]) => `<dt>${esc(t)}</dt><dd>${esc(d)} <a href="#/lesson/${l}">Lesson: ${esc(ctx.lessons[l].title)}</a></dd>`).join('') || '<p>No matching term.</p>';
  };
  q.oninput = paint;
  paint();
}

export function progress(ctx) {
  const all = Object.values(ctx.lessons);
  const tasks = Object.keys(store.state().tasks);
  return `<div class="read"><h1>My progress</h1>
  <p class="caption">Stored only in this browser. Clearing site data removes it.${store.persistent ? '' : ' This browser is blocking storage, so progress will be lost when you leave.'}</p>
  <table><tr><th>Lesson</th><th>State</th></tr>${all.map(l => `<tr><td><a href="#/lesson/${l.id}">${esc(l.title)}</a></td><td>${badge(l)}</td></tr>`).join('')}</table>
  <h2>Practical work</h2>${tasks.length ? `<ul>${tasks.map(t => `<li>✔ ${esc(ctx.taskName(t))} <span class="caption">${esc(store.state().tasks[t])}</span></li>`).join('')}</ul>` : '<p>No lab tasks passed yet.</p>'}
  <p><button class="btn ghost" data-reset>Reset all progress</button></p></div>`;
}
export function mountProgress(root, ctx, rerender) {
  const b = $('[data-reset]', root);
  b.onclick = () => {
    if (b.dataset.sure) { store.reset(); rerender(); }
    else { b.dataset.sure = 1; b.textContent = 'Press again to erase all progress'; }
  };
}
