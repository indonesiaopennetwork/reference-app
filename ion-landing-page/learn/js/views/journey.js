import { $, $$, esc } from '../ui.js';
import * as store from '../store.js';
import { minutes, toFive } from '../../content/reading.js';
import { JOURNEYS, BEFORE, REFRESHERS, START, TOPICS, REPO, REPO_WANT } from '../../content/journeys.js';
import { TROUBLE } from '../../content/troubleshooting.js';

const visited = id => store.conceptState({ id }) !== 'none';
const stepDone = s => s.lessons.every(visited);
export const nextInJourney = j => j.steps.flatMap(s => s.lessons).find(id => !visited(id));
const sum = (ctx, ids) => ids.reduce((n, id) => n + ctx.lessons[id].minutes, 0);
const readTime = (ctx, j) => `About ${toFive(sum(ctx, j.steps.flatMap(s => s.lessons)))} min reading${j.learn ? '' : ', plus exercises'}`;
const eyebrow = text => `<p class="eyebrow">${esc(text)}</p>`;

function before({ topics, also }) {
  const chosen = topics.map(k => [k, REFRESHERS[k]]);
  return `<section class="refresher"><h2>Before you start</h2>
  <p>We assume you are familiar with these. <b>Quick refresher</b> <span class="caption">about ${minutes(chosen.map(([, r]) => [r.name, r.text, r.example]))} min. Tap a topic.</span></p>
  <div class="row">${chosen.map(([k, r]) => `<button type="button" class="chip" data-refresh="${k}" aria-expanded="false" aria-controls="r-${k}">${esc(r.name)}</button>`).join('')}</div>
  ${chosen.map(([k, r]) => `<div id="r-${k}" class="refresh-body" hidden><h3>${esc(r.name)}</h3><p>${esc(r.text)}</p><pre><code>${esc(r.example)}</code></pre><p><a href="${r.more[1]}" target="_blank" rel="noopener">Read more: ${esc(r.more[0])} ↗</a></p></div>`).join('')}
  ${also ? `<p class="caption">${esc(also)}</p>` : ''}</section>`;
}

const pick = (href, title, text, meta) => `<li><a class="pick" href="${href}"><span><h3>${esc(title)}</h3><p>${esc(text)}</p>${meta ? `<p class="caption">${meta}</p>` : ''}</span><i aria-hidden="true">→</i></a></li>`;

export function home(ctx) {
  const st = store.state();
  return `<div class="home">${eyebrow('Learn ION')}<h1>What do you want to <em>do</em>?</h1>
  <p class="lead">Understand the open network, look at real messages, then build an integration one step at a time.</p>
  <p class="row"><a class="btn green" href="#/learn">New to ION? Read the 7 basic lessons</a>${st.last ? `<a class="btn ghost" href="${esc(st.last)}">Continue where you left off</a>` : ''}</p>
  <p class="caption"><a href="#/overview">See how an order moves from buyer to seller</a></p>
  <div class="halves">
    <section><h2>Learn</h2><ul class="picks">
      ${pick('#/learn', 'Understand ION tech', 'How the messages, trust and tools work. No code.', readTime(ctx, JOURNEYS.tech))}
      ${pick('#/topics', 'Find a topic', 'Jump straight to one thing.')}
      ${pick('#/repo', 'Explore the ION repository', 'Find the right file in ion-specs.')}</ul></section>
    <section><h2>Build</h2><ul class="picks">
      ${pick('#/build/buyer', 'A buyer app', 'Shoppers find, order and pay.', readTime(ctx, JOURNEYS.buyer))}
      ${pick('#/build/seller', 'A seller app', 'Merchants list, receive and fulfil.', readTime(ctx, JOURNEYS.seller))}</ul>
      <div class="take"><h3>Take it with you</h3><p>The same guides as Markdown, for you or your AI coding agent.</p><a class="btn ghost" href="#/skill">Download ION Developer Skill</a></div></section>
  </div></div>`;
}

export function journey(ctx, id) {
  const j = JOURNEYS[id];
  if (!j) return home(ctx);
  store.setPath(id);
  const next = nextInJourney(j);
  const all = j.steps.flatMap(s => s.lessons), seen = all.filter(visited).length;
  const start = START[id]?.[store.state().start];
  return `<div class="read">${eyebrow(j.learn ? 'Learn' : 'Build')}<h1>${j.learn ? 'Understand ION tech' : `Build a ${j.title.toLowerCase()}`}</h1>
  <p class="lead">${j.learn ? 'Read in order, or open whatever interests you.' : `${j.steps.length} steps, from the basics to a live order.`}</p>
  <p class="caption" data-time>${readTime(ctx, j)}. Stop anytime; your place is saved.${j.learn ? '' : ' Registration and certification take separate time.'}</p>
  ${before(j.learn ? BEFORE.learn : BEFORE.build)}
  ${j.learn ? '' : `<h2 id="q-start">Where are you starting from?</h2><div class="row" role="group" aria-labelledby="q-start"><button type="button" class="btn ${store.state().start === 'new' ? '' : 'ghost'}" data-start="new" aria-pressed="${store.state().start === 'new'}">A new app</button><button type="button" class="btn ${store.state().start === 'existing' ? '' : 'ghost'}" data-start="existing" aria-pressed="${store.state().start === 'existing'}">I already have an app</button></div>
  ${start ? `<div class="panel" data-guide><p>${esc(start.intro)}</p>${start.rows ? `<table><tr><th>In your app today</th><th>On ION</th></tr>${start.rows.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('')}</table>` : ''}</div>` : ''}`}
  <h2>Your path</h2>
  <div class="progress"><div class="bar" role="progressbar" aria-label="Lessons opened" aria-valuemin="0" aria-valuemax="${all.length}" aria-valuenow="${seen}"><i style="width:${seen / all.length * 100}%"></i></div><span class="caption">${seen} of ${all.length} lessons opened</span></div>
  ${next ? `<p><a class="btn green" href="#/lesson/${next}">${seen ? 'Continue' : 'Start'}: ${esc(ctx.lessons[next].title)}</a></p>` : '<p class="feedback ok">You have opened every lesson here.</p>'}
  <div class="timeline">${j.steps.map((s, i) => `<div class="tl ${stepDone(s) ? 'done' : ''}"><span class="n" aria-hidden="true">${stepDone(s) ? '✓' : i + 1}</span><details class="step" ${s.lessons.includes(next) ? 'open' : ''}><summary>${i + 1}. ${esc(s.title)} <span class="caption">${sum(ctx, s.lessons)} min${stepDone(s) ? ' · all opened' : ''}</span></summary>
    <ul class="rows">${s.lessons.map(l => `<li><span><a href="#/lesson/${l}">${esc(ctx.lessons[l].title)}</a><br><span class="caption">${esc(ctx.lessons[l].summary)}</span></span><span class="caption">${ctx.lessons[l].minutes} min</span></li>`).join('')}</ul>
    ${s.tasks.length ? `<p><b>Try it</b></p><ul class="rows">${s.tasks.map(t => `<li><a href="${ctx.taskLink(t)}">${esc(ctx.taskName(t))}</a><span>${store.passed(t) ? '<span class="ok">✔ Passed</span>' : ''}</span></li>`).join('')}</ul>` : ''}</details></div>`).join('')}</div>
  ${j.learn ? '<p class="caption">Ready to write code? <a href="#/build/buyer">Build a buyer app</a> or <a href="#/build/seller">a seller app</a>. What you have read stays read.</p>' : '<p class="caption">Finishing these steps is not certification.</p>'}</div>`;
}
export function mountJourney(root, ctx) {
  $$('[data-refresh]', root).forEach(b => b.onclick = () => {
    const open = b.getAttribute('aria-expanded') !== 'true';
    $$('[data-refresh]', root).forEach(o => { const on = open && o === b; o.setAttribute('aria-expanded', on); $(`#r-${o.dataset.refresh}`, root).hidden = !on; });
  });
  $$('[data-start]', root).forEach(b => b.onclick = () => { store.setStart(b.dataset.start); ctx.rerender(); $(`[data-start="${b.dataset.start}"]`, root).focus(); });
}

/** The left column: the journey in hand, or the lessons on the same topic. */
export function side(ctx, id, lessonId) {
  const j = JOURNEYS[id];
  const link = l => `<a href="#/lesson/${l}" ${l === lessonId ? 'aria-current="page"' : ''}>${esc(ctx.lessons[l].title)}</a>`;
  if (!j || !j.steps.some(s => s.lessons.includes(lessonId))) {
    const group = TOPICS.find(t => t[1].includes(lessonId));
    return group ? `<a class="side-title" href="#/topics">All topics</a><p class="side-note">${esc(group[0])}</p><div class="sub">${group[1].map(link).join('')}</div>` : '';
  }
  return `<a class="side-title" href="${j.learn ? '#/learn' : `#/build/${id}`}">${esc(j.title)}</a>${j.steps.map((s, i) => {
    const here = s.lessons.includes(lessonId);
    return `<a href="#/lesson/${s.lessons.find(l => !visited(l)) || s.lessons[0]}" class="${here ? 'here' : ''}">${i + 1}. ${esc(s.title)}${stepDone(s) ? ' ✓' : ''}</a>${here ? `<div class="sub">${s.lessons.map(link).join('')}</div>` : ''}`;
  }).join('')}`;
}

export const topics = () => `<div class="read">${eyebrow('Search')}<h1>Find a topic</h1>
  <input type="search" data-q class="big-search" placeholder="Try: signature, callback, refund, ONIX" aria-label="Search lessons, terms and problems">
  <div data-out aria-live="polite"></div>
  <p class="caption">Hands-on: <a href="#/lab/transaction">follow an order</a> · <a href="#/lab/payload">edit a message</a> · <a href="#/lab/code">write code</a> · <a href="#/lab/spec">change the specification</a> · <a href="#/glossary">glossary</a></p></div>`;
export function mountTopics(root, ctx, params) {
  const q = $('[data-q]', root), out = $('[data-out]', root);
  const text = l => [l.title, l.summary, l.simple, l.why, l.technical, l.advanced, l.example.code, ...l.developer, ...l.mistakes].join(' ').replace(/<[^>]+>/g, ' ').toLowerCase();
  const row = l => `<li><span><a href="#/lesson/${l.id}">${esc(l.title)}</a><br><span class="caption">${esc(l.summary)}</span></span><span class="caption">${l.minutes} min</span></li>`;
  const problems = TROUBLE.flatMap(g => g[1]);
  const paint = () => {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.innerHTML = TOPICS.map(([name, ids]) => `<details><summary>${esc(name)}</summary><ul class="rows">${ids.map(i => row(ctx.lessons[i])).join('')}</ul></details>`).join('');
      return;
    }
    const all = s => words.every(w => s.toLowerCase().includes(w));
    const score = l => words.reduce((n, w) => n + (l.title.toLowerCase().includes(w) ? 10 : 0) + (l.summary.toLowerCase().includes(w) ? 4 : 0) + 1, 0);
    const hits = Object.values(ctx.lessons).filter(l => all(text(l))).sort((a, b) => score(b) - score(a)).slice(0, 8);
    const terms = ctx.glossary.filter(g => all(g[0] + ' ' + g[1])).slice(0, 5);
    const fixes = problems.filter(p => all(p.slice(0, 3).join(' '))).slice(0, 4);
    out.innerHTML = (terms.length ? `<h2>Terms</h2><dl>${terms.map(g => `<dt>${esc(g[0])}</dt><dd>${esc(g[1])}</dd>`).join('')}</dl>` : '')
      + (hits.length ? `<h2>Lessons</h2><ul class="rows">${hits.map(row).join('')}</ul>` : '<p>No lesson mentions that.</p>')
      + (fixes.length ? `<h2>Troubleshooting</h2><ul class="rows">${fixes.map(p => `<li><span><a href="#/troubleshooting">${esc(p[0])}</a><br><span class="caption">${esc(p[1])}</span></span></li>`).join('')}</ul>` : '')
      + `<p><a href="#/reference?q=${encodeURIComponent(q.value)}">Search the specification files for “${esc(q.value)}”</a></p>`;
  };
  q.oninput = paint;
  q.value = params?.get('q') || '';
  paint();
}

export const repo = ctx => {
  const at = p => `${ctx.data.meta.repo}/${p.endsWith('/') ? 'tree' : 'blob'}/${ctx.data.meta.commit}/${p.replace(/\/$/, '')}`;
  return `<div class="read">${eyebrow('Specifications')}<h1>Explore the ION repository</h1>
  <p class="lead">Everything ION has specified is in <a href="${ctx.data.meta.repo}" target="_blank" rel="noopener">ion-specs ↗</a>.</p>
  <h2>I want to…</h2><ul class="rows">${REPO_WANT.map(([w, p]) => `<li><a href="#/reference?file=${encodeURIComponent(p)}">${esc(w)}</a></li>`).join('')}</ul>
  <h2>What is where</h2><ul class="rows folders">${REPO.map(([p, d]) => `<li><div><a href="${at(p)}" target="_blank" rel="noopener"><code>${esc(p)}</code> ↗</a><br><span class="caption">${esc(d)}</span></div></li>`).join('')}</ul>
  <p><a class="btn" href="#/reference">Search all files</a></p>
  <p class="caption">These pages describe commit ${esc(ctx.data.meta.commit.slice(0, 7))}. ${ctx.data.meta.release === 'release2' ? 'Release 2 is a draft; Release 1 is the current release.' : ''}</p></div>`;
};
