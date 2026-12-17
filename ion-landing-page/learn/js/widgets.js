import { $, $$, esc, jsonBlock, pick } from './ui.js';
import { signDemo, verifyDemo, supported, digestOf } from './crypto.js';
import { lookup } from './validate.js';

const PARTS = {
  shopper: ['Shopper', 'Uses the buyer app. Never touches the network directly.', 'Nothing network-specific.'],
  bapapp: ['Buyer application', 'Shows offers, takes choices and payment, keeps buyer-side order state, handles grievances.', 'You build this.'],
  bapx: ['ONIX (buyer)', 'Signs requests, verifies callbacks, validates, routes.', 'You configure and operate it.'],
  net: ['Network', 'HTTPS between adapters. There is no central order database.', 'Provided by the internet.'],
  bppx: ['ONIX (seller)', 'Verifies requests, signs callbacks, validates, routes.', 'You configure and operate it.'],
  bppapp: ['Seller application', 'Catalogue, stock, pricing, orders, fulfilment, seller-side state.', 'You build this.'],
  reg: ['Registry', 'Participant identities, endpoints and public keys.', 'ION and the registry infrastructure run it. You keep your record correct.'],
  spec: ['ION specifications', 'APIs, schema packs, flows, errors and policies every side follows.', 'You implement them; changes go through the repository.']
};
function architecture(el) {
  const b = k => `<button type="button" data-part="${k}" aria-pressed="false">${PARTS[k][0]}</button>`;
  el.innerHTML = `<div class="arch" role="group" aria-label="Architecture diagram: choose a component">
    ${b('shopper')}<b>→</b>${b('bapapp')}<b>⇄</b>${b('bapx')}<b>⇄</b>${b('net')}<b>⇄</b>${b('bppx')}<b>⇄</b>${b('bppapp')}
    <span class="full">${b('reg')}</span><span class="full">${b('spec')}</span></div>
    <div class="panel" aria-live="polite">Choose a component to see what it is responsible for.</div>`;
  $$('[data-part]', el).forEach(btn => btn.onclick = () => {
    $$('[data-part]', el).forEach(x => x.setAttribute('aria-pressed', x === btn));
    const [n, does, who] = PARTS[btn.dataset.part];
    $('.panel', el).innerHTML = `<h3 style="margin:0">${n}</h3><p>${does}</p><p><b>Who provides it:</b> ${who}</p>`;
  });
}

function asyncDemo(el) {
  let s = { sent: false, acked: false, order: null, seen: 0 };
  el.innerHTML = `<div class="panel"><p class="sim">Simulation. No message leaves your browser.</p>
    <div class="row"><button class="btn" data-a="send">Send /confirm</button>
      <button class="btn ghost" data-a="ontime">Deliver callback</button><button class="btn ghost" data-a="late">Deliver it late</button>
      <button class="btn ghost" data-a="dup">Deliver it again</button><button class="btn ghost" data-a="bad">Deliver invalid callback</button>
      <button class="btn ghost" data-a="lost">Lose the callback</button><button class="btn ghost" data-a="reset">Reset</button></div>
    <p>Order shown to the buyer: <b data-order></b></p><ul class="log" aria-live="polite"></ul></div>`;
  const log = (m, bad) => $('.log', el).insertAdjacentHTML('beforeend', `<li class="${bad ? 'bad' : ''}">${m}</li>`);
  const paint = () => {
    $('[data-order]', el).textContent = s.order || 'nothing yet';
    $$('[data-a]', el).forEach(b => b.disabled = !['send', 'reset'].includes(b.dataset.a) && !s.acked);
    $('[data-a=send]', el).disabled = s.sent;
  };
  $$('[data-a]', el).forEach(b => b.onclick = () => {
    const a = b.dataset.a;
    if (a === 'reset') { s = { sent: false, acked: false, order: null, seen: 0 }; $('.log', el).innerHTML = ''; }
    else if (a === 'send') { s.sent = s.acked = true; s.order = 'Pending'; log('Buyer saves a pending order, then sends <code>/confirm</code>.'); log('Seller side returns <b>ACK</b>. This is receipt only. The order stays Pending.'); }
    else if (a === 'bad') log('Callback has no <code>context.messageId</code>. Return <b>NACK</b> and change nothing. <b>Do:</b> log it and keep waiting. (Recommendation)', true);
    else if (a === 'lost') log(`No <code>/on_confirm</code> arrives. You do not know whether the order exists. <b>Do:</b> keep it Pending, tell the buyer, and follow up after your own timeout: retry with a new messageId or contact the seller. Never mark it failed or confirmed by guessing. (Recommendation)`, true);
    else if (s.seen) { s.seen++; log('Same callback again. <b>Do:</b> ACK it and change nothing. (Recommendation)'); }
    else {
      s.seen = 1; s.order = 'Confirmed';
      log(a === 'late' ? 'Callback arrives long after you expected. It is still the real outcome: verify it, apply it and tell the buyer. If the message has passed its <code>ttl</code>, the specification says the receiver SHOULD reject it, so your recovery path must cover that too.' : '<code>/on_confirm</code> arrives. Buyer matches it, ACKs it and marks the order <b>Confirmed</b>.');
    }
    paint();
  });
  paint();
}

const DIRECTORY = {
  'buyer.example|k1|ed25519': { id: 'buyer.example', type: 'BAP', url: 'https://buyer.example/bap/receiver', key: 'DEMO-BUYER-KEY' },
  'kopi-seller.example|k1|ed25519': { id: 'kopi-seller.example', type: 'BPP', url: 'https://kopi-seller.example/bpp/receiver', key: 'DEMO-KOPI-KEY' },
  'batik-seller.example|k1|ed25519': { id: 'batik-seller.example', type: 'BPP', url: '', key: 'DEMO-BATIK-KEY' }
};
function registry(el) {
  el.innerHTML = `<div class="panel"><p class="sim">Simulation with fictional participants. ONIX performs the real lookup and caches it.</p>
    <label>keyId in the incoming signature<br><select>
    <option value="buyer.example|k1|ed25519">buyer.example|k1|ed25519</option>
    <option value="kopi-seller.example|k1|ed25519">kopi-seller.example|k1|ed25519</option>
    <option value="batik-seller.example|k1|ed25519">batik-seller.example|k1|ed25519 (no endpoint)</option>
    <option value="ghost.example|k1|ed25519">ghost.example|k1|ed25519 (not registered)</option>
    <option value="kopi-seller.example|k9|ed25519">kopi-seller.example|k9|ed25519 (unknown key)</option></select></label>
    <button class="btn">Look up</button><div aria-live="polite"></div></div>`;
  $('button', el).onclick = () => {
    const id = $('select', el).value, [sub] = id.split('|'), r = DIRECTORY[id];
    let html;
    if (!r) {
      const known = Object.values(DIRECTORY).some(x => x.id === sub);
      html = known ? '<p class="feedback no"><b>Unknown key.</b> The participant exists but has no such key. Verification fails (AUT_KEY_NOT_FOUND). Check for a key rotation that was not published.</p>'
        : '<p class="feedback no"><b>Unknown participant.</b> Nothing to verify against (AUT_SUBSCRIBER_NOT_FOUND). Reject the message.</p>';
    } else html = jsonBlock({ subscriber_id: r.id, type: r.type, url: r.url || undefined, signing_public_key: r.key })
      + (r.url ? '<p class="feedback ok">Key found: the signature can be checked. The record also holds the endpoint.</p>' : '<p class="feedback no"><b>Missing endpoint.</b> The signature can be checked, but anything that relies on this record’s url cannot reach the participant. Messages routed by context.bppUri still need a working URI.</p>');
    $('[aria-live]', el).innerHTML = html;
  };
}

async function signing(el, data) {
  if (!await supported()) { el.innerHTML = '<p class="warn">This browser does not offer Ed25519 in WebCrypto, so the signing simulation is unavailable. Use a current Chrome, Edge, Firefox or Safari.</p>'; return; }
  const body = JSON.stringify({ context: pick(data.examples['storefront/select'].data, 'context'), amount: 89000 });
  el.innerHTML = `<div class="panel"><p class="sim">Simulation: real Ed25519 and BLAKE2b-512, with throwaway keys made in this tab. Shortened message.</p>
    <label>Message body (edit it after signing)<textarea style="min-height:110px">${esc(body)}</textarea></label>
    <div class="row"><button class="btn" data-a="sign">1. Sign as buyer</button><button class="btn ghost" data-a="verify" disabled>2. Verify as seller</button>
      <button class="btn ghost" data-a="other" disabled>Verify with another key</button></div>
    <div data-out aria-live="polite"></div></div>`;
  let signed;
  const ta = $('textarea', el), out = $('[data-out]', el);
  $('[data-a=sign]', el).onclick = async () => {
    signed = await signDemo('buyer', 'buyer.example|demo-key-1|ed25519', ta.value);
    out.innerHTML = `<p><b>Authorization header</b></p><pre><code>${esc(signed.header)}</code></pre><p>Body digest: <code>${esc(digestOf(ta.value).slice(0, 44))}…</code></p>`;
    $$('[data-a]', el).forEach(b => b.disabled = false);
  };
  const verify = key => async () => {
    const ok = await verifyDemo(key, signed, ta.value);
    out.querySelector('.feedback')?.remove();
    out.insertAdjacentHTML('beforeend', `<p class="feedback ${ok ? 'ok' : 'no'}">${ok ? '<b>Verified.</b> Sent by the holder of the key and unchanged.' : `<b>Verification failed.</b> ${key === 'buyer' ? 'The body no longer matches what was signed.' : 'This is not the signer’s public key.'} A receiver answers 401 NACK.`}</p>`);
  };
  $('[data-a=verify]', el).onclick = verify('buyer');
  $('[data-a=other]', el).onclick = verify('someone-else');
}

// Field explorer: every field of an attributes block, its type and description from the pack schema,
// and the IRI its JSON-LD context gives it.
function expand(ctx, curie) {
  if (typeof curie !== 'string') return '';
  const [p, ...rest] = curie.split(':');
  return typeof ctx[p] === 'string' && rest.length ? ctx[p] + rest.join(':') : curie;
}
export function fieldInfo(data, type, field) {
  const pack = data.schemas.packs[type];
  if (!pack) return null;
  const find = (node, depth = 0) => {
    if (!node || depth > 20) return null;
    if (node.properties?.[field]) return node.properties[field];
    if (node.$ref) { const r = find(lookup(data.schemas, node.$ref), depth + 1); if (r) return r; }
    for (const s of node.allOf || []) { const r = find(s, depth + 1); if (r) return r; }
    return null;
  };
  let prop = find({ $ref: pack.ref });
  const required = !!lookup(data.schemas, pack.ref)?.required?.includes(field);
  for (let i = 0; prop && !prop.type && i < 6; i++) prop = prop.$ref ? { ...lookup(data.schemas, prop.$ref), ...prop, $ref: undefined } : prop.allOf ? { ...lookup(data.schemas, prop.allOf[0].$ref || ''), ...prop.allOf[0], description: prop.description, allOf: undefined } : prop;
  const c = data.contexts[pack.dir];
  const term = c?.context?.[field];
  const id = typeof term === 'string' ? term : term?.['@id'];
  return { pack, prop, required, id, iri: c ? expand(c.context, id) : '', meaning: c?.vocab?.[id], file: `${pack.dir}/attributes.yaml`, contextFile: `${pack.dir}/context.jsonld` };
}
export function fieldHtml(data, type, field, fileLink) {
  const f = fieldInfo(data, type, field);
  if (!f) return '<p>No pack definition for this type.</p>';
  return `<h3 style="margin-top:0"><code>${esc(field)}</code></h3><dl class="facts">
    <dt>Meaning</dt><dd>${esc(f.prop?.description || f.meaning || 'No description in the pack; it may be inherited or an undeclared extra field.')}</dd>
    <dt>Type</dt><dd>${esc(f.prop?.type || (f.prop ? 'object (referenced)' : 'not declared'))}${f.prop?.enum ? ` — one of ${f.prop.enum.map(e => `<code>${esc(e)}</code>`).join(' ')}` : ''}</dd>
    <dt>Required</dt><dd>${f.required ? 'Yes, by the pack' : 'Not by the pack itself (a flow may still require it)'}</dd>
    <dt>Context term</dt><dd>${f.id ? `<code>${esc(f.id)}</code><br>${esc(f.iri)}` : 'Not defined in this pack’s context'}</dd>
    <dt>Schema</dt><dd>${fileLink(f.file)}</dd><dt>Context</dt><dd>${fileLink(f.contextFile)}</dd></dl>`;
}
function jsonld(el, data) {
  const blocks = { 'ion:IONTradePerformance': pick(data.examples['storefront/select'].data, 'message.contract.performance.0.performanceAttributes'),
    'ion:IONPayment': pick(data.examples['storefront/init'].data, 'message.contract.settlements.0.settlementAttributes'),
    'ion:IONTradeOffer': pick(data.examples['storefront/on_confirm'].data, 'message.contract.commitments.0.offer.offerAttributes') };
  const link = p => `<a href="#/reference?file=${encodeURIComponent(p)}">${esc(p)}</a>`;
  el.innerHTML = `<div class="panel"><label>Real block from a repository example
    <select>${Object.keys(blocks).map(k => `<option>${k}</option>`).join('')}</select></label>
    <p>Select a field to see its meaning, type, schema and context definition.</p><div class="row" data-fields></div><div data-info aria-live="polite"></div><div data-json></div></div>`;
  const show = () => {
    const type = $('select', el).value, block = blocks[type];
    $('[data-fields]', el).innerHTML = Object.keys(block).filter(k => k[0] !== '@').map(k => `<button type="button" class="btn ghost" data-f="${k}">${k}</button>`).join('');
    $('[data-info]', el).innerHTML = '';
    $('[data-json]', el).innerHTML = jsonBlock(block);
    $$('[data-f]', el).forEach(b => b.onclick = () => $('[data-info]', el).innerHTML = fieldHtml(data, type, b.dataset.f, link));
  };
  $('select', el).onchange = show;
  show();
}

const WIDGETS = { architecture, async: asyncDemo, registry, signing, jsonld };
export function mountWidgets(root, data) {
  $$('[data-widget]', root).forEach(el => WIDGETS[el.dataset.widget]?.(el, data));
}
