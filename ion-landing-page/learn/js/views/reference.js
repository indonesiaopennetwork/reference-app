import { $, $$, esc, jsonBlock } from '../ui.js';

const ABOUT = {
  'API definition': 'Endpoints and the envelope schema of every request and callback.',
  Schema: 'Fields, types and required rules of an attribute pack.',
  'JSON-LD context': 'Maps the pack’s field names to identifiers.',
  Vocabulary: 'Written definitions of those identifiers.',
  Example: 'A sample message. Illustrative; the schema is authoritative.',
  'Business flow': 'Message sequence, required fields and business rules.',
  Test: 'Tests of the specification’s own rules.',
  'Business rule': 'Rego rule evaluated by the policy checker.',
  'Error registry': 'ION error codes and their resolutions.',
  'Vendored Beckn': 'Pinned upstream schema. Do not edit by hand.',
  'Pack metadata': 'Describes the pack and how to display it.',
  Documentation: 'Explanations and guides.',
  Tooling: 'Scripts that build and validate releases.',
  'Policy terms': 'Published policy terms referenced by offers.',
  Other: 'Supporting file.'
};
const GUIDE = [
  ['API definitions', 'ion-beckn.yaml', 'API definition'], ['Schemas', 'attributes.yaml', 'Schema'], ['JSON-LD contexts', 'context.jsonld', 'JSON-LD context'],
  ['Vocabulary', 'vocab.jsonld', 'Vocabulary'], ['Extensions', 'schema/extension/trade', ''], ['Business flows', 'pattern.yaml', 'Business flow'],
  ['Examples', 'storefront examples', 'Example'], ['Tests', 'rules/tests', ''], ['Errors', 'errors/', 'Error registry']
];
const gh = (ctx, p) => `${ctx.data.meta.repo}/blob/${ctx.data.meta.commit}/${p.split('/').map(encodeURIComponent).join('/')}`;

export function related(files, p) {
  const dir = p.slice(0, p.lastIndexOf('/'));
  const root = dir.replace(/\/(examples|docs)$/, '');
  const name = p.split('/').pop().replace(/\.[^.]+$/, '');
  const pair = name.startsWith('on_') ? name.slice(3) : 'on_' + name;
  return files.filter(f => f.p !== p && (f.p.slice(0, f.p.lastIndexOf('/')) === root
    || ((p.startsWith('examples/') || p.includes('/examples/')) && f.p === `${dir}/${pair}.json`))).slice(0, 14);
}

export const render = ctx => `<div class="wide"><h1>Developer reference</h1>
  <p class="lead">Search the ION repository at the commit these lessons use. You do not need the Beckn core repository.</p>
  <input type="search" data-q style="width:100%" placeholder="Try: confirm, IONPayment, context.jsonld, cancellation" aria-label="Search files and fields">
  <div class="row"><select data-kind aria-label="File kind"><option value="">All kinds</option>${Object.keys(ABOUT).map(k => `<option>${k}</option>`).join('')}</select></div>
  <div class="row">${GUIDE.map(g => `<button type="button" class="btn ghost" data-g="${esc(g[1])}" data-k="${g[2]}">${g[0]}</button>`).join('')}</div>
  <div class="split"><div><p data-count aria-live="polite"></p><ul class="tree" data-list></ul></div><div data-detail aria-live="polite"></div></div>
  <h2>Errors</h2><details><summary>${ctx.data.errors.errors.length} ION error codes (${esc(ctx.data.errors.path)})</summary>
  <table><tr><th>Code</th><th>Meaning</th><th>Resolution</th></tr>${ctx.data.errors.errors.map(e => `<tr><td><code>${esc(e.code)}</code></td><td>${esc(e.title?.en || '')}</td><td>${esc(e.resolution?.en || '')}</td></tr>`).join('')}</table></details></div>`;

export function mount(root, ctx, params) {
  const q = $('[data-q]', root), kind = $('[data-kind]', root), files = ctx.data.files;
  // Field names per pack, so a search for a field finds the schema that declares it.
  const fields = {};
  for (const [doc, d] of Object.entries(ctx.data.schemas.docs)) {
    const names = new Set();
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      if (n.properties) Object.keys(n.properties).forEach(k => names.add(k));
      Object.values(n).forEach(walk);
    })(d);
    fields[doc] = [...names].join(' ').toLowerCase();
  }
  for (const [type, pack] of Object.entries(ctx.data.schemas.packs))
    for (const file of ['attributes.yaml', 'schema.json']) {
      const p = `${pack.dir}/${file}`;
      fields[p] = `${fields[p] || ''} ${type} ${pack.name}`.toLowerCase();
    }
  const show = p => {
    const f = files.find(x => x.p === p);
    if (!f) { $('[data-detail]', root).innerHTML = '<p>That path is not in this release’s index.</p>'; return; }
    const ex = Object.entries(ctx.data.examples).find(([, e]) => e.path === p);
    const rel = related(files, p);
    $('[data-detail]', root).innerHTML = `<div class="panel"><h3 style="margin-top:0"><code>${esc(p)}</code></h3>
      <p><span class="tag">${f.k}</span> ${esc(f.t)}</p><p>${ABOUT[f.k]}</p>
      <p><a class="btn" href="${gh(ctx, p)}" target="_blank" rel="noopener">Open on GitHub ↗</a> ${ex ? `<a class="btn ghost" href="#/lab/payload/${ex[0]}">Open in payload explorer</a>` : ''}</p>
      ${ex ? jsonBlock(ex[1].data) : ''}
      <h3>Related files</h3><ul class="tree">${rel.map(r => `<li><button type="button" data-p="${esc(r.p)}">${esc(r.p)}</button></li>`).join('') || '<li>None in the same folder.</li>'}</ul></div>`;
    $$('[data-detail] [data-p]', root).forEach(b => b.onclick = () => show(b.dataset.p));
  };
  const paint = () => {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    const score = f => {
      const hay = (f.p + ' ' + f.t + ' ' + f.k).toLowerCase(), extra = fields[f.p] || '';
      if (!words.every(w => hay.includes(w) || extra.includes(w))) return -1;
      const base = f.p.split('/').pop().toLowerCase();
      return words.reduce((s, w) => s + (base.startsWith(w + '.') ? 8 : base.includes(w) ? 4 : hay.includes(w) ? 2 : 1), 0)
        + (f.p.startsWith('releases/release2/') ? 2 : 0) + (f.p.includes('/storefront/') ? 1 : 0) - (f.p.includes('/vendored/') ? 2 : 0);
    };
    const hits = files.filter(f => !kind.value || f.k === kind.value).map(f => [score(f), f]).filter(x => x[0] >= 0).sort((a, b) => b[0] - a[0] || b[1].p.includes('/patterns/storefront/') - a[1].p.includes('/patterns/storefront/') || a[1].p.localeCompare(b[1].p));
    $('[data-count]', root).textContent = `${hits.length} file(s)${hits.length > 60 ? ', showing 60' : ''}`;
    $('[data-list]', root).innerHTML = hits.slice(0, 60).map(([, f]) => `<li><button type="button" data-p="${esc(f.p)}">${esc(f.p)}</button><br><span class="caption">${f.k}${f.t ? ' · ' + esc(f.t) : ''}</span></li>`).join('');
    $$('[data-list] [data-p]', root).forEach(b => b.onclick = () => show(b.dataset.p));
  };
  q.oninput = paint;
  kind.onchange = paint;
  $$('[data-g]', root).forEach(b => b.onclick = () => { q.value = b.dataset.g; kind.value = b.dataset.k; paint(); });
  q.value = params.get('q') || '';
  paint();
  if (params.get('file')) show(params.get('file'));
}
