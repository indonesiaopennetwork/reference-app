// Coding labs. Reference language: JavaScript. Each lab states its contract in plain words so it
// can be rebuilt in any language. tests(api, ex) returns [name, passed, detail] rows.
// api = { <learner function> }, ex = repository examples by id, t = assertion helpers.
export default [
{
  id: 'receive', title: '1. Receive a callback', lesson: 'async', fn: ['receive'],
  brief: `Write <code>receive(body)</code>. <code>body</code> is the raw request text. Return <code>{ status, response }</code>.
<ul><li>Not valid JSON: status 400, <code>response.message.status = "NACK"</code>.</li><li>No <code>context.messageId</code>, or action does not start with <code>on_</code>: 400, NACK.</li><li>A callback must carry exactly one of <code>message</code> or <code>error</code>: otherwise 400, NACK.</li><li>Otherwise 200 with <code>{ message: { status: "ACK", messageId } }</code>. An error callback is still ACKed: you received it.</li></ul>`,
  starter: `function receive(body) {
  const payload = JSON.parse(body);
  return { status: 200, response: { message: { status: 'ACK' } } };
}`,
  hints: ['Wrap JSON.parse in try/catch.', '"message" in payload and "error" in payload must differ.', 'The ACK echoes the messageId.'],
  solution: `function receive(body) {
  const nack = (why) => ({ status: 400, response: { message: { status: 'NACK' }, error: { code: 'SCH_SCHEMA_VALIDATION_FAILED', message: why } } });
  let p;
  try { p = JSON.parse(body); } catch { return nack('invalid JSON'); }
  const c = p?.context;
  if (!c?.messageId || !String(c.action).startsWith('on_')) return nack('not a callback');
  if (('message' in p) === ('error' in p)) return nack('need exactly one of message or error');
  return { status: 200, response: { message: { status: 'ACK', messageId: c.messageId } } };
}`,
  tests(api, ex, t) {
    const ok = ex['storefront/on_select'].data, rej = ex['cancellation/on_cancel_rejected'].data;
    const run = o => api.receive(typeof o === 'string' ? o : JSON.stringify(o));
    const bad = (o) => { const r = run(o); return r.status === 400 && r.response.message.status === 'NACK'; };
    return [
      t('ACKs a success callback with its messageId', () => { const r = run(ok); return r.status === 200 && r.response.message.status === 'ACK' && r.response.message.messageId === ok.context.messageId; }),
      t('ACKs an error callback', () => run(rej).status === 200),
      t('NACKs broken JSON without crashing', () => bad('{"context":')),
      t('NACKs a request that is not a callback', () => bad(ex['storefront/select'].data)),
      t('NACKs a callback with neither message nor error', () => bad({ context: ok.context })),
      t('NACKs a callback with both', () => bad({ context: ok.context, message: {}, error: { code: 'X', message: 'y' } }))
    ];
  }
},
{
  id: 'correlate', title: '2. Correlate a callback with a transaction', lesson: 'state', fn: ['correlate'],
  brief: `Write <code>correlate(sent, callback)</code>. <code>sent</code> is a list of requests you sent: <code>{ transactionId, messageId, action }</code>. Return the string:
<ul><li><code>"matched"</code>: same transactionId and messageId, and the callback action is <code>on_</code> + the request action.</li><li><code>"unsolicited"</code>: no such request, but the action is <code>on_status</code>, <code>on_update</code> or <code>on_support</code> and the transactionId is one of yours.</li><li><code>"unknown"</code>: anything else.</li></ul>`,
  starter: `function correlate(sent, callback) {
  const c = callback.context;
  return sent.some(r => r.messageId === c.messageId) ? 'matched' : 'unknown';
}`,
  hints: ['Compare all three: transactionId, messageId and action.', 'Only three callback actions may arrive unasked here.'],
  solution: `function correlate(sent, callback) {
  const c = callback.context;
  const mine = sent.filter(r => r.transactionId === c.transactionId);
  if (mine.some(r => r.messageId === c.messageId && 'on_' + r.action === c.action)) return 'matched';
  if (mine.length && ['on_status', 'on_update', 'on_support'].includes(c.action)) return 'unsolicited';
  return 'unknown';
}`,
  tests(api, ex, t) {
    const req = e => { const c = ex[e].data.context; return { transactionId: c.transactionId, messageId: c.messageId, action: c.action }; };
    const sent = [req('storefront/select'), req('storefront/confirm')];
    const cb = (e, over = {}) => ({ ...ex[e].data, context: { ...ex[e].data.context, ...over } });
    return [
      t('matches on_select to select', () => api.correlate(sent, cb('storefront/on_select')) === 'matched'),
      t('matches on_confirm to confirm', () => api.correlate(sent, cb('storefront/on_confirm')) === 'matched'),
      t('rejects the right messageId under the wrong action', () => api.correlate(sent, cb('storefront/on_select', { action: 'on_init' })) === 'unknown'),
      t('rejects another transaction', () => api.correlate(sent, cb('storefront/on_select', { transactionId: '00000000-0000-4000-8000-000000000000' })) === 'unknown'),
      t('accepts a pushed on_status for your transaction', () => api.correlate(sent, cb('storefront/on_status_DISPATCHED')) === 'unsolicited'),
      t('rejects an on_init you never asked for', () => api.correlate(sent, cb('storefront/on_init')) === 'unknown')
    ];
  }
},
{
  id: 'validate', title: '3. Validate an ION payload', lesson: 'validation', fn: ['missingFields'],
  brief: `Write <code>missingFields(select)</code> returning the list of missing paths in a <code>/select</code>. Check:
<ul><li><code>context.transactionId</code>, <code>context.messageId</code>, <code>context.bapUri</code></li><li>for each commitment <code>i</code>: <code>message.contract.commitments[i].id</code>, <code>…[i].offer.id</code></li><li>for each resource <code>j</code>: <code>…[i].resources[j].quantity.unitQuantity</code> and <code>.unitCode</code></li></ul>Report paths exactly in that form, with real indexes. These are a subset of the Storefront required fields.`,
  starter: `function missingFields(p) {
  const out = [];
  if (!p.context.transactionId) out.push('context.transactionId');
  return out;
}`,
  hints: ['A quantity of 0 is present, so test for undefined, not falsiness.', 'Use forEach with its index.'],
  solution: `function missingFields(p) {
  const out = [];
  const need = (v, path) => { if (v === undefined || v === null || v === '') out.push(path); };
  for (const k of ['transactionId', 'messageId', 'bapUri']) need(p.context?.[k], 'context.' + k);
  (p.message?.contract?.commitments ?? []).forEach((c, i) => {
    const base = \`message.contract.commitments[\${i}]\`;
    need(c.id, base + '.id');
    need(c.offer?.id, base + '.offer.id');
    (c.resources ?? []).forEach((r, j) => {
      need(r.quantity?.unitQuantity, \`\${base}.resources[\${j}].quantity.unitQuantity\`);
      need(r.quantity?.unitCode, \`\${base}.resources[\${j}].quantity.unitCode\`);
    });
  });
  return out;
}`,
  tests(api, ex, t) {
    const fresh = () => structuredClone(ex['storefront/select'].data);
    const got = f => { const p = fresh(); f(p); return JSON.stringify(api.missingFields(p).slice().sort()); };
    const want = (...a) => JSON.stringify(a.sort());
    const C = 'message.contract.commitments[0]';
    return [
      t('finds nothing wrong with the repository example', () => got(() => {}) === want()),
      t('finds a missing bapUri', () => got(p => delete p.context.bapUri) === want('context.bapUri')),
      t('finds a missing offer id', () => got(p => delete p.message.contract.commitments[0].offer.id) === want(C + '.offer.id')),
      t('finds a missing unitCode with its index', () => got(p => delete p.message.contract.commitments[0].resources[0].quantity.unitCode) === want(C + '.resources[0].quantity.unitCode')),
      t('accepts quantity 0 as present', () => got(p => { p.message.contract.commitments[0].resources[0].quantity.unitQuantity = 0; }) === want())
    ];
  }
},
{
  id: 'duplicates', title: '4. Handle duplicate messages', lesson: 'state', fn: ['createInbox'],
  brief: `Write <code>createInbox()</code> returning an object with <code>receive(payload)</code> that returns <code>"process"</code> or <code>"duplicate"</code>. A redelivery of the same message is a duplicate, even if it arrives much later. Different updates that share a <code>messageId</code> are not.`,
  starter: `function createInbox() {
  const seen = new Set();
  return {
    receive(p) {
      if (seen.has(p.context.messageId)) return 'duplicate';
      seen.add(p.context.messageId);
      return 'process';
    }
  };
}`,
  hints: ['Look at messageId in the four on_status examples.', 'Include the action and the business content in your key.', 'context.timestamp may differ between a message and its retry in some senders; the message body does not.'],
  solution: `function createInbox() {
  const seen = new Set();
  return {
    receive(p) {
      const c = p.context;
      const key = [c.transactionId, c.messageId, c.action, JSON.stringify(p.message ?? p.error)].join('|');
      if (seen.has(key)) return 'duplicate';
      seen.add(key);
      return 'process';
    }
  };
}`,
  tests(api, ex, t) {
    const s = k => ex['storefront/on_status_' + k].data;
    return [
      t('processes the first delivery', () => api.createInbox().receive(s('PACKED')) === 'process'),
      t('flags an identical redelivery', () => { const b = api.createInbox(); b.receive(s('PACKED')); return b.receive(structuredClone(s('PACKED'))) === 'duplicate'; }),
      t('processes all four status updates although messageId repeats', () => { const b = api.createInbox(); return ['PACKED', 'DISPATCHED', 'OUT_FOR_DELIVERY', 'DELIVERED'].every(k => b.receive(s(k)) === 'process'); }),
      t('flags an old update arriving again after newer ones', () => { const b = api.createInbox(); b.receive(s('PACKED')); b.receive(s('DISPATCHED')); return b.receive(s('PACKED')) === 'duplicate'; }),
      t('keeps separate inboxes separate', () => { api.createInbox().receive(s('PACKED')); return api.createInbox().receive(s('PACKED')) === 'process'; })
    ];
  }
},
{
  id: 'buyer', title: '5. Buyer side: build /init from /on_select', lesson: 'buyer', fn: ['buildInit'],
  brief: `Write <code>buildInit(onSelect, buyer, ids)</code>. <code>buyer</code> is <code>{ person, billingAddress }</code>; <code>ids</code> is <code>{ messageId, timestamp }</code>. Return an /init payload:
<ul><li>same context as on_select, but <code>action: "init"</code> and the new messageId and timestamp</li><li>the same commitments and performance</li><li>participants: the provider (id from the first commitment's offer.provider.id, role PROVIDER) and the buyer (<code>id</code> = person.id, role BUYER, person, billingAddress)</li><li>one settlement with <code>settlementAttributes</code>: method and paymentRail "QRIS", collectedBy "BAP", status "PENDING", and currency and amount taken from the quote</li></ul>This is an exercise, not a complete production /init.`,
  starter: `function buildInit(onSelect, buyer, ids) {
  return { context: onSelect.context, message: onSelect.message };
}`,
  hints: ['Copy with structuredClone so you do not change the input.', 'The quote is message.contract.consideration[0].considerationAttributes.', 'participants are { id, participantAttributes: { role, person, billingAddress } }.'],
  solution: `function buildInit(onSelect, buyer, ids) {
  const src = structuredClone(onSelect.message.contract);
  const quote = src.consideration[0].considerationAttributes;
  return {
    context: { ...onSelect.context, action: 'init', messageId: ids.messageId, timestamp: ids.timestamp },
    message: { contract: {
      commitments: src.commitments,
      performance: src.performance,
      participants: [
        { id: src.commitments[0].offer.provider.id, participantAttributes: { role: 'PROVIDER' } },
        { id: buyer.person.id, participantAttributes: { role: 'BUYER', ...buyer } }
      ],
      settlements: [{ id: 'SETTLEMENT-001', settlementAttributes: { method: 'QRIS', paymentRail: 'QRIS', collectedBy: 'BAP', status: 'PENDING', currency: quote.currency, amount: quote.totalAmount } }]
    } }
  };
}`,
  tests(api, ex, t) {
    const q = ex['storefront/on_select'].data;
    const buyer = { person: { id: 'PERSON-TEST', name: 'Test Buyer', telephone: '+620000000000' }, billingAddress: { addressCountry: 'ID', postalCode: '12190' } };
    const ids = { messageId: '11111111-1111-4111-8111-111111111111', timestamp: '2026-09-19T10:01:00.000+07:00' };
    const before = JSON.stringify(q);
    const out = () => api.buildInit(structuredClone(q), buyer, ids);
    const st = () => out().message.contract.settlements[0].settlementAttributes;
    const part = role => out().message.contract.participants.find(p => p.participantAttributes.role === role);
    return [
      t('sets action init with the new messageId', () => out().context.action === 'init' && out().context.messageId === ids.messageId && out().context.timestamp === ids.timestamp),
      t('keeps the transactionId', () => out().context.transactionId === q.context.transactionId),
      t('names the provider and the buyer', () => part('PROVIDER').id === q.message.contract.commitments[0].offer.provider.id && part('BUYER').participantAttributes.person.name === 'Test Buyer'),
      t('takes amount and currency from the quote', () => st().amount === 98790 && st().currency === 'IDR'),
      t('marks payment PENDING, collected by the BAP', () => st().status === 'PENDING' && st().collectedBy === 'BAP'),
      t('does not modify the input', () => { api.buildInit(q, buyer, ids); return JSON.stringify(q) === before; })
    ];
  }
},
{
  id: 'seller', title: '6. Seller side: answer /select', lesson: 'seller', fn: ['onSelect'],
  brief: `Write <code>onSelect(select, stock, ids)</code>. <code>stock</code> maps resource id to <code>{ price, available }</code>. Return an /on_select payload.
<ul><li>same context, with <code>action: "on_select"</code> and <code>ids.timestamp</code>. The messageId does <b>not</b> change.</li><li>If any resource is unknown or short of stock: <code>{ context, error: { code: "BIZ_QUANTITY_UNAVAILABLE", message } }</code> and no <code>message</code>.</li><li>Otherwise <code>message.contract.consideration[0].considerationAttributes</code> with currency "IDR", a BASE_PRICE breakup line per resource (price × quantity), one TAX line of 11% of the base rounded to whole rupiah, and totalAmount.</li></ul>The 11% rate mirrors the repository example and is for the exercise only.`,
  starter: `function onSelect(select, stock, ids) {
  return { context: { ...select.context, action: 'on_select' }, message: {} };
}`,
  hints: ['Check all stock before pricing anything.', 'Resources are commitments[].resources[] with resource.id and quantity.unitQuantity.', 'totalAmount is base plus tax.'],
  solution: `function onSelect(select, stock, ids) {
  const context = { ...select.context, action: 'on_select', timestamp: ids.timestamp };
  const lines = select.message.contract.commitments.flatMap(c => c.resources.map(r => ({ id: r.resource.id, qty: r.quantity.unitQuantity })));
  if (lines.some(l => !stock[l.id] || stock[l.id].available < l.qty))
    return { context, error: { code: 'BIZ_QUANTITY_UNAVAILABLE', message: 'One or more items are not available' } };
  const breakup = lines.map(l => ({ title: l.id, resourceId: l.id, amount: stock[l.id].price * l.qty, type: 'BASE_PRICE' }));
  const base = breakup.reduce((s, l) => s + l.amount, 0);
  const tax = Math.round(base * 0.11);
  breakup.push({ title: 'PPN 11%', amount: tax, type: 'TAX' });
  return { context, message: { contract: { commitments: select.message.contract.commitments,
    consideration: [{ id: 'CONSID-001', considerationAttributes: { currency: 'IDR', breakup, totalAmount: base + tax } }] } } };
}`,
  tests(api, ex, t) {
    const s = ex['storefront/select'].data, id = 'PIZZA-PEPPERONI-LARGE';
    const ids = { timestamp: '2026-09-19T10:00:05.000+07:00' };
    const run = (stock, qty = 1) => { const p = structuredClone(s); p.message.contract.commitments[0].resources[0].quantity.unitQuantity = qty; return api.onSelect(p, stock, ids); };
    const stock = { [id]: { price: 89000, available: 3 } };
    const quote = r => r.message.contract.consideration[0].considerationAttributes;
    return [
      t('keeps transactionId and messageId', () => { const c = run(stock).context; return c.action === 'on_select' && c.messageId === s.context.messageId && c.transactionId === s.context.transactionId; }),
      t('quotes the example total of 98790', () => quote(run(stock)).totalAmount === 98790),
      t('breakup adds up for quantity 3', () => { const q = quote(run(stock, 3)); return q.totalAmount === 296370 && q.breakup.reduce((a, l) => a + l.amount, 0) === q.totalAmount; }),
      t('refuses more than available, with error and no message', () => { const r = run(stock, 4); return r.error?.code === 'BIZ_QUANTITY_UNAVAILABLE' && !('message' in r); }),
      t('refuses an unknown resource', () => !!run({}).error)
    ];
  }
},
{
  id: 'routing', title: '7. Diagnose a routing failure', lesson: 'onix', fn: ['route'],
  brief: `Reproduce how ONIX picks a destination. Write <code>route(rules, endpoint, context)</code>. <code>rules</code> is a list of <code>{ version, targetType, url?, endpoints }</code>.
<ul><li>Find a rule whose version equals context.version and whose endpoints include endpoint. None: return <code>{ error: "NO_ROUTE" }</code>.</li><li>targetType "bpp" uses context.bppUri, "bap" uses context.bapUri. Missing: <code>{ error: "NO_URI" }</code>. Else <code>{ url: uri + "/" + endpoint }</code>.</li><li>targetType "url": <code>{ url: rule.url + "/" + endpoint }</code>.</li></ul>Avoid a double slash. This is a simplified model of the ONIX router.`,
  starter: `function route(rules, endpoint, context) {
  const rule = rules[0];
  return { url: context.bppUri + '/' + endpoint };
}`,
  hints: ['Use rules.find with both conditions.', 'Strip trailing slashes with .replace(/\\/+$/, "").'],
  solution: `function route(rules, endpoint, context) {
  const rule = rules.find(r => r.version === context.version && r.endpoints.includes(endpoint));
  if (!rule) return { error: 'NO_ROUTE' };
  const base = rule.targetType === 'bpp' ? context.bppUri : rule.targetType === 'bap' ? context.bapUri : rule.url;
  if (!base) return { error: 'NO_URI' };
  return { url: base.replace(/\\/+$/, '') + '/' + endpoint };
}`,
  tests(api, ex, t) {
    const ctx = { version: '2.0.0', bapUri: 'https://buyer.example/bap/receiver/', bppUri: 'https://seller.example/bpp/receiver' };
    const rules = [{ version: '2.0.0', targetType: 'bpp', endpoints: ['select', 'init', 'confirm'] }, { version: '2.0.0', targetType: 'bap', endpoints: ['on_select'] }, { version: '2.0.0', targetType: 'url', url: 'http://app:8080/api/webhook', endpoints: ['on_status'] }];
    const r = (e, c = ctx) => api.route(rules, e, c);
    return [
      t('sends select to the seller', () => r('select').url === 'https://seller.example/bpp/receiver/select'),
      t('sends on_select to the buyer without a double slash', () => r('on_select').url === 'https://buyer.example/bap/receiver/on_select'),
      t('uses the fixed URL', () => r('on_status').url === 'http://app:8080/api/webhook/on_status'),
      t('reports an endpoint with no rule', () => r('reconcile').error === 'NO_ROUTE'),
      t('reports a version with no rule', () => r('select', { ...ctx, version: '1.2.0' }).error === 'NO_ROUTE'),
      t('reports a missing URI', () => r('select', { version: '2.0.0' }).error === 'NO_URI')
    ];
  }
},
{
  id: 'signature', title: '8. Diagnose a signature failure', lesson: 'signatures', fn: ['diagnose'],
  brief: `Write <code>diagnose(input)</code> for an incoming message. <code>input</code> = <code>{ keyId, created, expires, signedLine, now, registry, digest, verify }</code>. <code>registry</code> maps keyId to a public key; <code>digest</code> is base64 BLAKE2b-512 of the received body; <code>signedLine</code> is the digest line the sender signed, shown for you to inspect; <code>verify(text, publicKey)</code> returns true if the signature matches that text. Return the first that applies:
<ul><li><code>"EXPIRED"</code> if now &gt; expires</li><li><code>"UNKNOWN_KEY"</code> if the keyId is not registered</li><li><code>"OK"</code> if it verifies with a <code>BLAKE-512=</code> digest line (what ONIX builds)</li><li><code>"WRONG_DIGEST_LABEL"</code> if it verifies only with <code>BLAKE2b-512=</code></li><li><code>"BAD_SIGNATURE"</code> otherwise</li></ul>`,
  starter: `function diagnose({ keyId, created, expires, now, registry, digest, verify }) {
  return verify(digest, registry[keyId]) ? 'OK' : 'BAD_SIGNATURE';
}`,
  hints: ['The signed text is three lines joined with \\n.', 'Line 1 is "(created): N", line 2 "(expires): N".', 'Try both labels.'],
  solution: `function diagnose({ keyId, created, expires, now, registry, digest, verify }) {
  if (now > expires) return 'EXPIRED';
  const key = registry[keyId];
  if (!key) return 'UNKNOWN_KEY';
  const text = label => \`(created): \${created}\\n(expires): \${expires}\\ndigest: \${label}=\${digest}\`;
  if (verify(text('BLAKE-512'), key)) return 'OK';
  if (verify(text('BLAKE2b-512'), key)) return 'WRONG_DIGEST_LABEL';
  return 'BAD_SIGNATURE';
}`,
  tests(api, ex, t) {
    // The stand-in "signature" is the signed text itself plus the signer's key, so no real cryptography is needed here.
    const base = { keyId: 'a|k1|ed25519', created: 1000, expires: 1600, now: 1100, registry: { 'a|k1|ed25519': 'PUB-A' }, digest: 'abc=' };
    const run = (label, over = {}, signedDigest = 'abc=', signer = 'PUB-A') => {
      const signed = `(created): 1000\n(expires): 1600\ndigest: ${label}=${signedDigest}`;
      return api.diagnose({ ...base, ...over, signedLine: `digest: ${label}=${signedDigest}`, verify: (text, pk) => text === signed && pk === signer });
    };
    return [
      t('accepts a correct signature', () => run('BLAKE-512') === 'OK'),
      t('spots an expired signature', () => run('BLAKE-512', { now: 1601 }) === 'EXPIRED'),
      t('spots an unregistered key', () => run('BLAKE-512', { keyId: 'a|k2|ed25519' }) === 'UNKNOWN_KEY'),
      t('spots the BLAKE2b-512 label', () => run('BLAKE2b-512') === 'WRONG_DIGEST_LABEL'),
      t('spots a changed body', () => run('BLAKE-512', {}, 'zzz=') === 'BAD_SIGNATURE'),
      t('spots the wrong signer', () => run('BLAKE-512', {}, 'abc=', 'PUB-B') === 'BAD_SIGNATURE')
    ];
  }
}
];
