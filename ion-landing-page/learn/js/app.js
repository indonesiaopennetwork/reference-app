import { $, $$, esc, copyButtons } from './ui.js';
import { initChrome } from './chrome.js';
import * as store from './store.js';
import network from '../content/lessons-network.js';
import build from '../content/lessons-build.js';
import glossary from '../content/glossary.js';
import LABS from '../content/codelabs.js';
import { PAYLOAD_TASKS, TXN_TASKS } from '../content/tasks.js';
import * as L from './views/lessons.js';
import * as J from './views/journey.js';
import * as G from './views/guide.js';
import { minutes } from '../content/reading.js';
import * as txn from './views/txn.js';
import * as labs from './views/labs.js';
import * as reference from './views/reference.js';

const main = $('#main');
copyButtons(main);
initChrome();
const lessons = Object.fromEntries([...network, ...build].map(l => [l.id, l]));

async function loadData() {
  const names = ['meta', 'schemas', 'contexts', 'examples', 'flows', 'errors', 'files'];
  const parts = await Promise.all(names.map(async n => {
    const r = await fetch(new URL(`../data/${n}.json`, import.meta.url));
    if (!r.ok) throw new Error(`data/${n}.json: HTTP ${r.status}`);
    return r.json();
  }));
  return Object.fromEntries(names.map((n, i) => [n, parts[i]]));
}

function makeContext(data) {
  const fileSet = new Set(data.files.map(f => f.p));
  const gh = p => `${data.meta.repo}/blob/${data.meta.commit}/${p}`;
  Object.values(lessons).forEach(l => { l.minutes = minutes(l); });
  return {
    data, lessons, glossary,
    // Sources outside ion-specs are shown as text or linked to their own repository.
    fileLink(p) {
      if (p.startsWith('reference-app:')) { const q = p.slice(14); return `<a target="_blank" rel="noopener" href="https://github.com/indonesiaopennetwork/reference-app/blob/main/${q}">reference-app: ${esc(q)} ↗</a>`; }
      if (p.startsWith('beckn-onix')) return `<a target="_blank" rel="noopener" href="https://github.com/beckn/beckn-onix/blob/v1.9.0/${p.split(': ')[1]}">${esc(p)} ↗</a>`;
      if (fileSet.has(p)) return `<a href="#/reference?file=${encodeURIComponent(p)}">${esc(p)}</a>`;
      if (p.endsWith('/')) return `<a target="_blank" rel="noopener" href="${gh(p.slice(0, -1)).replace('/blob/', '/tree/')}">${esc(p)} ↗</a>`;
      return `<a target="_blank" rel="noopener" href="${gh(p)}">${esc(p)} ↗</a>`;
    },
    taskName(t) {
      const [k, id] = t.split(':');
      if (k === 'code') return 'Coding lab ' + (LABS.find(l => l.id === id)?.title || id);
      if (k === 'payload') return 'Payload lab: ' + PAYLOAD_TASKS.find(x => x.id === id)?.title;
      if (k === 'spec') return { find: 'Specification lab: find the files', worked: 'Specification lab: worked change', breaking: 'Specification lab: spot the breaking change' }[id];
      if (id === 'failure') return 'Transaction lab: handle an injected failure';
      return 'Transaction lab: ' + TXN_TASKS.find(x => x.id === id)?.title;
    },
    taskLink(t) {
      const [k, id] = t.split(':');
      if (k === 'code') return `#/lab/code/${id}`;
      if (k === 'payload') return `#/lab/payload/task/${id}`;
      if (k === 'spec') return `#/lab/spec?at=${id}`;
      return `#/lab/transaction/${TXN_TASKS.find(x => x.id === id)?.flow || 'order'}/0`;
    }
  };
}

let ctx, lastPath = null;
function route(keepScroll) {
  const hash = location.hash || '#/';
  if (!hash.startsWith('#/')) return;
  const [pathPart, query = ''] = hash.slice(1).split('?');
  const params = new URLSearchParams(query);
  const [a, b, ...rest] = pathPart.split('/').filter(Boolean);
  const isTxn = a === 'lab' && b === 'transaction';
  if (!isTxn) txn.stopPlayback();
  const y = scrollY;
  const view = (html, mount) => { main.innerHTML = html; mount?.(); };

  if (!a) view(J.home(ctx));
  else if (a === 'learn') view(J.journey(ctx, 'tech'), () => J.mountJourney(main, ctx));
  else if (a === 'build') view(J.journey(ctx, b), () => J.mountJourney(main, ctx));
  else if (a === 'topics' || a === 'search') view(J.topics(), () => J.mountTopics(main, ctx, params));
  else if (a === 'overview') view(G.overview(ctx));
  else if (a === 'troubleshooting') view(G.troubleshooting(ctx));
  else if (a === 'resources') view(G.resources(ctx));
  else if (a === 'skill') view(G.skill(ctx), () => G.mountSkill(main, ctx));
  else if (a === 'repo') view(J.repo(ctx));
  else if (a === 'lesson') view(L.lesson(ctx, b, params), () => L.mountLesson(main, ctx, b));
  else if (a === 'glossary') view(L.glossary(ctx), () => L.mountGlossary(main, ctx, params));
  else if (a === 'progress') view(L.progress(ctx), () => L.mountProgress(main, ctx, ctx.rerender));
  else if (a === 'reference') view(reference.render(ctx), () => reference.mount(main, ctx, params));
  else if (isTxn) view(txn.render(ctx, rest[0], rest[1]), () => txn.mount(main, ctx, rest[0], rest[1]));
  else if (a === 'lab' && b === 'payload') view(labs.payload(ctx, rest, params), () => labs.mountPayload(main, ctx, rest));
  else if (a === 'lab' && b === 'code') view(labs.code(ctx, rest[0]), () => labs.mountCode(main, ctx, rest[0]));
  else if (a === 'lab' && b === 'spec') view(labs.spec(ctx), () => labs.mountSpec(main, ctx));
  else view(J.home(ctx));

  const steps = a === 'lesson' ? J.side(ctx, store.state().path, b) : '';
  $('#side').innerHTML = steps;
  $('.shell').classList.toggle('solo', !steps);
  toggle.hidden = !steps;
  $$('.navlinks a').forEach(l => l.hash === `#/${a || ''}` ? l.setAttribute('aria-current', 'page') : l.removeAttribute('aria-current'));
  closeMenu();
  if (a === 'lesson' || a === 'lab' || a === 'build' || a === 'learn') store.setLast(hash);
  document.title = `${main.querySelector('h1')?.textContent || 'Learn ION'} | Learn ION`;

  const samePlace = keepScroll === true || (isTxn && lastPath?.startsWith(`/lab/transaction/${rest[0]}/`));
  if (samePlace) scrollTo(0, y);
  else if (lastPath !== null) { scrollTo(0, 0); main.focus({ preventScroll: true }); }
  if (params.get('at')) document.getElementById(params.get('at'))?.scrollIntoView();
  lastPath = pathPart;
}

const toggle = $('.side-toggle');
function closeMenu() { $('#side').classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); }
toggle.onclick = () => toggle.setAttribute('aria-expanded', String($('#side').classList.toggle('open')));
addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#side').classList.contains('open')) { closeMenu(); toggle.focus(); }
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.target.closest('input,textarea,select')) { e.preventDefault(); $('.navsearch input').focus(); }
});
$('.navsearch').onsubmit = e => {
  e.preventDefault();
  const q = e.target.q.value.trim(), to = `#/search${q ? `?q=${encodeURIComponent(q)}` : ''}`;
  e.target.reset(); closeMenu();
  if (location.hash === to) route(); else location.hash = to;
};
$('.skip').onclick = e => { e.preventDefault(); main.focus(); };

loadData().then(data => {
  ctx = makeContext(data);
  ctx.rerender = () => route(true);
  addEventListener('hashchange', () => route());
  route();
}).catch(err => {
  main.innerHTML = `<div class="read"><h1>Learn ION could not load</h1><p class="warn">${esc(err.message)}</p><p>Reload the page. If it keeps failing, the data files were not deployed: see the README.</p></div>`;
});
