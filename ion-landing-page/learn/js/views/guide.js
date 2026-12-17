// How ION works, troubleshooting, resources and the skill download.
import { IMPORT, IMPORT_CHAT, IMPORT_CHECKED } from '../../content/import-guide.js';
import { $, esc } from '../ui.js';
import { APIS, KNOWN_ISSUES } from '../../content/network.js';
import { TROUBLE, ERROR_PREFIXES } from '../../content/troubleshooting.js';
import { RESOURCES, fill } from '../../content/reference-links.js';
import { buildSkill, SKILL_NAME } from '../skill/build.js';
import { zip } from '../skill/zip.js';

const NAMES = { BAP: 'Buyer app', BPP: 'Seller app' };

function sequence(steps) {
  return `<ol class="flow">${steps.map(s => {
    const right = s.from === 'BAP';
    const kind = s.direction === 'request' ? 'Request' : s.direction === 'unsolicited' ? 'Unsolicited update' : 'Business response';
    return `<li class="${right ? 'to-seller' : 'to-buyer'} ${s.direction}"><div class="msg"><code>/${esc(s.step)}</code>${s.trigger ? ` <span class="caption">${esc(s.trigger.replaceAll('_', ' ').toLowerCase())}</span>` : ''}${s.optional ? ' <span class="caption">optional</span>' : ''}</div>
      <div class="arrow" aria-hidden="true"></div><div class="who">${kind}: ${NAMES[s.from]} → ${NAMES[s.to]}</div></li>`;
  }).join('')}</ol>`;
}

export function overview(ctx) {
  const flow = ctx.data.flows.storefront.data.phases;
  const phase = (n, title, open) => `<details ${open ? 'open' : ''}><summary>${title}</summary>${sequence(flow[n].steps)}</details>`;
  const node = (name, note, cls = '') => `<div class="node ${cls}"><b>${name}</b><small>${note}</small></div>`;
  return `<div class="read"><p class="eyebrow">How it works</p><h1>Participants, APIs and <em>messages</em></h1>
  <p class="lead">Two apps built by different companies trade through shared rules. There is no central order database.</p>
  <h2>Who takes part</h2>
  <figure class="map" aria-describedby="map-text">${node('Buyer app', 'BAP · you or a partner')}${node('ONIX', 'signs, checks, routes', 'onix')}<span class="link" aria-hidden="true">⇄<small>signed HTTPS</small></span>${node('ONIX', 'signs, checks, routes', 'onix')}${node('Seller app', 'BPP · you or a partner')}
    ${node('Registry', 'identities, endpoints, public keys', 'support')}${node('ION specifications', 'APIs, schemas, flows, errors', 'support')}</figure>
  <p id="map-text" class="caption">In words: your app talks to its own ONIX adaptor. The two adaptors exchange signed messages. Each looks the other up in the Registry to check signatures. Both follow the ION specifications.</p>
  <h2>One exchange: receipt first, answer later</h2>
  <ol class="flow two">
    <li class="to-seller request"><div class="msg"><code>/select</code></div><div class="arrow" aria-hidden="true"></div><div class="who">Request: Buyer app → Seller app</div></li>
    <li class="to-buyer ack"><div class="msg"><code>ACK</code></div><div class="arrow" aria-hidden="true"></div><div class="who">Acknowledgement, on the same connection: received, nothing decided</div></li>
    <li class="to-buyer callback"><div class="msg"><code>/on_select</code></div><div class="arrow" aria-hidden="true"></div><div class="who">Business response: Seller app → Buyer app, later, as a new request</div></li>
    <li class="to-seller ack"><div class="msg"><code>ACK</code></div><div class="arrow" aria-hidden="true"></div><div class="who">Acknowledgement of the callback</div></li></ol>
  <h2>A standard order</h2>
  <p>The messages in the Release 2 Storefront flow, in order. Every one is acknowledged; the acknowledgements are not drawn.</p>
  <p class="panel">First the seller <b>publishes its catalogue</b> and buyer apps find it by crawling. There is no live search.</p>
  ${phase('phase2', 'Order', true)}${phase('phase3', 'Fulfilment')}${phase('phase4', 'Settlement reconciliation')}${phase('phase5', 'Grievance, when needed')}
  <p class="caption">Drawn from ${ctx.fileLink(ctx.data.flows.storefront.path)}. Either side may send /reconcile.</p>
  <h2>The APIs</h2>
  ${APIS.map(([stage, rows]) => `<h3>${stage}</h3><table class="api"><tr><th>You send</th><th>Purpose</th></tr>${rows.map(([p, d]) => `<tr><td><code>${p}</code></td><td>${esc(d)}</td></tr>`).join('')}</table>`).join('')}
  <p class="caption">The order APIs are answered by the matching <code>/on_…</code> callback.</p>
  <p class="row"><a class="btn green" href="#/learn">Start the lessons</a><a class="btn ghost" href="#/lab/transaction">Step through real messages</a></p></div>`;
}

export function troubleshooting(ctx) {
  return `<div class="read"><p class="eyebrow">Troubleshooting</p><h1>Find the layer, then the cause</h1>
  <p class="lead">Ask where the message stopped: network, routing, trust, schema or business.</p>
  ${TROUBLE.map(([group, rows]) => `<h2>${esc(group)}</h2>${rows.map(([symptom, cause, fix, l]) => `<details><summary>${esc(symptom)}</summary><dl class="facts"><dt>Likely cause</dt><dd>${esc(cause)}</dd><dt>What to do</dt><dd>${esc(fix)}</dd><dt>Lesson</dt><dd><a href="#/lesson/${l}">${esc(ctx.lessons[l].title)}</a></dd></dl></details>`).join('')}`).join('')}
  <h2>Error code prefixes</h2><table><tr><th>Prefix</th><th>Area</th></tr>${ERROR_PREFIXES.map(([p, m]) => `<tr><td><code>${p}</code></td><td>${m}</td></tr>`).join('')}</table>
  <p>ION’s own sector codes are in ${ctx.fileLink(ctx.data.errors.path)}.</p>
  <h2>Where the sources do not line up</h2><ul>${KNOWN_ISSUES.map(([t, d]) => `<li><b>${esc(t)}.</b> ${esc(d)}</li>`).join('')}</ul></div>`;
}

export function resources(ctx) {
  return `<div class="read"><p class="eyebrow">Resources</p><h1>Specifications, apps and tools</h1>
  <p class="warn">Calls you make from the reference apps, Postman or your own code go to a real <b>test network</b>. You need your own registration and test keys. The labs on these pages send nothing.</p>
  ${RESOURCES.map(([group, rows]) => `<h2>${esc(group)}</h2><ul class="rows">${rows.map(([name, url, note]) => `<li><span><a href="${fill(url, ctx.data.meta)}" ${url.startsWith('mailto:') ? '' : 'target="_blank" rel="noopener"'}>${esc(name)}${url.startsWith('mailto:') ? '' : ' ↗'}</a><br><span class="caption">${esc(note)}</span></span></li>`).join('')}</ul>`).join('')}
  <h2>On these pages</h2><ul class="rows"><li><a href="#/repo">Explore the ION repository</a></li><li><a href="#/glossary">Glossary</a></li><li><a href="#/progress">My progress</a></li><li><a href="#/skill">Download ION Developer Skill</a></li></ul></div>`;
}

export function skill(ctx) {
  const files = buildSkill(ctx.lessons, ctx.data);
  const names = Object.keys(files);
  const count = dir => names.filter(n => n.startsWith(`${SKILL_NAME}/${dir}/`)).length;
  const version = files[`${SKILL_NAME}/VERSION.md`].match(/Content version: (\w+)/)[1];
  return `<div class="read"><p class="eyebrow">Learn anywhere</p><h1>ION Developer Skill</h1>
  <p class="lead">The guides on these pages as plain Markdown, packaged for your AI assistant or coding agent, or for reading offline.</p>
  <p><button class="btn green" data-download>Download ION Developer Skill</button> <span class="caption">ZIP · content version ${version}</span></p>
  <p data-status role="status" class="caption"></p>
  <h2>What is inside</h2>
  <ul class="rows"><li><span><code>SKILL.md</code><br><span class="caption">What an agent reads first: rules and where to look.</span></span></li>
  <li><span><code>guides/</code><br><span class="caption">${count('guides')} lessons.</span></span></li>
  <li><span><code>examples/</code><br><span class="caption">${count('examples')} official example messages used by the lessons.</span></span></li>
  <li><span><code>learning-path.md</code>, <code>apis.md</code>, <code>troubleshooting.md</code>, <code>glossary.md</code></span></li>
  <li><span><code>links.md</code>, <code>known-issues.md</code>, <code>VERSION.md</code><br><span class="caption">Official sources pinned to a commit, open questions and version.</span></span></li>
  <li><span><code>IMPORT.md</code><br><span class="caption">How to load the skill into each AI tool.</span></span></li></ul>
  <p class="caption">Not included: the full specification, the schemas and the interactive labs. They are linked. No keys, credentials or environment files are included.</p>
  <h2>How to use it</h2>
  <p>Download first. The ZIP holds one folder, <code>${SKILL_NAME}</code>. Then choose your tool.</p>
  ${IMPORT.map(t => `<details><summary>${esc(t.name)}</summary><ul>${t.steps.map(x => `<li>${x}</li>`).join('')}</ul><p class="caption"><a href="${t.source[1]}" target="_blank" rel="noopener">${esc(t.source[0])} ↗</a></p></details>`).join('')}
  <details><summary>Any other chat tool</summary><p>${IMPORT_CHAT}</p></details>
  <p class="caption">Without an AI tool, open the Markdown files and read them. Steps checked ${IMPORT_CHECKED}; menus change.</p>
  <h2>SKILL.md</h2><pre tabindex="0" aria-label="SKILL.md preview"><code>${esc(files[`${SKILL_NAME}/SKILL.md`])}</code></pre></div>`;
}
export function mountSkill(root, ctx) {
  $('[data-download]', root).onclick = () => {
    const url = URL.createObjectURL(new Blob([zip(buildSkill(ctx.lessons, ctx.data))], { type: 'application/zip' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'ion-developer-skill.zip' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    $('[data-status]', root).textContent = 'Download started: ion-developer-skill.zip';
  };
}
