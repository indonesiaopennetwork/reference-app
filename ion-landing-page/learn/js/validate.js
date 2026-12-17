// Partial validator for ION payloads. Three layers, reported separately:
//   1. envelope  - the request/callback schema for context.action (ion-beckn.yaml / ion-additional.yaml)
//   2. pack      - every object that carries a known ION @type, against that pack's schema
//   3. flow      - requiredFields of the Storefront pattern step, plus a few cross-field rules
// It is NOT a conformance test. See LIMITS below.
export const LIMITS = [
  'Supports the JSON Schema keywords used in these packs, not the whole of JSON Schema 2020-12.',
  'Checks "format" only for date-time, date, uuid, uri and email.',
  'Does not run the Release 2 Rego business rules, registry lookups, signatures or JSON-LD expansion.',
  'Flow checks cover Storefront required fields and a few cross-field rules, not every rule in pattern.yaml.',
  'Passing here does not mean ONIX will accept the message, and is not ION conformance.'
];

const typeOf = v => v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v;
const same = (a, b) => a === b || (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)
  && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => same(a[k], b[k])));
const FORMATS = {
  'date-time': s => /^\d{4}-\d\d-\d\d[Tt ]\d\d:\d\d:\d\d(\.\d+)?([Zz]|[+-]\d\d:\d\d)$/.test(s),
  date: s => /^\d{4}-\d\d-\d\d$/.test(s),
  uuid: s => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s),
  uri: s => /^[a-z][a-z0-9+.-]*:\S*$/i.test(s),
  email: s => /^[^@\s]+@[^@\s]+$/.test(s)
};

export function lookup(store, ref) {
  const [doc, ptr = ''] = ref.split('#');
  let node = store.docs[doc];
  for (const part of ptr.split('/').filter(Boolean)) node = node?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
  return node;
}

// Returns {errors, evaluated:Set of property names seen at this object level}
function check(store, schema, value, path, depth) {
  const errors = [];
  const seen = new Set();
  const fail = (keyword, message, at = path) => errors.push({ path: at, keyword, message });
  if (schema === true || schema === undefined) return { errors, seen };
  if (schema === false) { fail('false', 'no value is allowed here'); return { errors, seen }; }
  if (depth > 90) return { errors, seen };
  const sub = (s, v = value, p = path) => check(store, s, v, p, depth + 1);
  const merge = r => { errors.push(...r.errors); r.seen.forEach(k => seen.add(k)); };

  if (schema.$ref) {
    const target = lookup(store, schema.$ref);
    if (target === undefined) fail('$ref', `schema reference not found: ${schema.$ref}`);
    else merge(sub(target));
  }
  (schema.allOf || []).forEach(s => merge(sub(s)));
  for (const kw of ['anyOf', 'oneOf']) {
    if (!schema[kw]) continue;
    const results = schema[kw].map(s => sub(s));
    const ok = results.filter(r => !r.errors.length);
    ok.forEach(r => r.seen.forEach(k => seen.add(k)));
    if (!ok.length) {
      const closest = results.slice().sort((a, b) => a.errors.length - b.errors.length)[0];
      fail(kw, `does not match any permitted shape (closest: ${closest.errors[0]?.message || 'n/a'})`);
    } else if (kw === 'oneOf' && ok.length > 1) fail(kw, 'matches more than one of the alternative shapes');
  }
  if (schema.not && !sub(schema.not).errors.length) fail('not', 'matches a shape that is not allowed');
  if (schema.if !== undefined) {
    const cond = sub(schema.if);
    if (!cond.errors.length) { cond.seen.forEach(k => seen.add(k)); if (schema.then) merge(sub(schema.then)); }
    else if (schema.else) merge(sub(schema.else));
  }

  const t = typeOf(value);
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some(x => x === t || (x === 'number' && t === 'integer'))) {
      fail('type', `must be ${types.join(' or ')}, but is ${t}`);
      return { errors, seen };
    }
  }
  if (schema.enum && !schema.enum.some(e => same(e, value))) fail('enum', `must be one of: ${schema.enum.join(', ')}`);
  if ('const' in schema && !same(schema.const, value)) fail('const', `must be exactly ${JSON.stringify(schema.const)}`);
  if (t === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) fail('pattern', `does not match the pattern ${schema.pattern}`);
    if (schema.minLength !== undefined && [...value].length < schema.minLength) fail('minLength', `needs at least ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength) fail('maxLength', `allows at most ${schema.maxLength} characters`);
    if (schema.format && FORMATS[schema.format] && !FORMATS[schema.format](value)) fail('format', `is not a valid ${schema.format}`);
  }
  if (t === 'integer' || t === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) fail('minimum', `must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) fail('maximum', `must be at most ${schema.maximum}`);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) fail('exclusiveMinimum', `must be greater than ${schema.exclusiveMinimum}`);
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) fail('exclusiveMaximum', `must be less than ${schema.exclusiveMaximum}`);
  }
  if (t === 'array') {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail('minItems', `needs at least ${schema.minItems} item(s)`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail('maxItems', `allows at most ${schema.maxItems} item(s)`);
    if (schema.uniqueItems && value.some((v, i) => value.slice(i + 1).some(w => same(v, w)))) fail('uniqueItems', 'items must be unique');
    if (schema.items) value.forEach((v, i) => errors.push(...sub(schema.items, v, `${path}[${i}]`).errors));
    if (schema.contains && !value.some((v, i) => !sub(schema.contains, v, `${path}[${i}]`).errors.length)) fail('contains', 'does not contain a required kind of item');
  }
  if (t === 'object') {
    for (const k of schema.required || []) if (!(k in value)) fail('required', `missing required field "${k}"`);
    for (const [k, deps] of Object.entries(schema.dependentRequired || {}))
      if (k in value) deps.filter(d => !(d in value)).forEach(d => fail('dependentRequired', `"${d}" is required when "${k}" is present`));
    const props = schema.properties || {};
    const pats = Object.entries(schema.patternProperties || {});
    for (const [k, v] of Object.entries(value)) {
      let local = false;
      if (Object.hasOwn(props, k)) { local = true; errors.push(...sub(props[k], v, `${path}.${k}`).errors); }
      for (const [re, s] of pats) if (new RegExp(re, 'u').test(k)) { local = true; errors.push(...sub(s, v, `${path}.${k}`).errors); }
      if (!local && schema.additionalProperties !== undefined) {
        if (schema.additionalProperties === false) fail('additionalProperties', `unknown field "${k}" is not allowed`, `${path}.${k}`);
        else errors.push(...sub(schema.additionalProperties, v, `${path}.${k}`).errors);
        local = true;
      }
      if (local) seen.add(k);
    }
    if (schema.minProperties !== undefined && Object.keys(value).length < schema.minProperties) fail('minProperties', `needs at least ${schema.minProperties} field(s)`);
    if (schema.unevaluatedProperties === false)
      Object.keys(value).filter(k => !seen.has(k)).forEach(k => fail('unevaluatedProperties', `unknown field "${k}" is not allowed`, `${path}.${k}`));
  }
  return { errors, seen };
}

export function validateSchema(store, schema, value, path = '$') {
  const unique = new Map();
  for (const e of check(store, schema, value, path, 0).errors) unique.set(e.path + e.message, e);
  return [...unique.values()];
}

export function validateEnvelope(store, payload) {
  const action = payload?.context?.action;
  if (!action) return [{ path: '$.context.action', keyword: 'required', message: 'context.action is missing, so no API schema can be chosen' }];
  const key = action === 'publish' ? 'catalog/publish' : action;
  const api = store.actions[key];
  if (!api) return [{ path: '$.context.action', keyword: 'enum', message: `"${action}" is not an action in the ION API files` }];
  return validateSchema(store, api.schema, payload);
}

export function validatePacks(store, payload) {
  const out = [];
  const used = new Set();
  (function walk(node, path) {
    if (Array.isArray(node)) return node.forEach((v, i) => walk(v, `${path}[${i}]`));
    if (!node || typeof node !== 'object') return;
    const type = node['@type'];
    if (typeof type === 'string') {
      const pack = store.packs[type];
      if (pack) {
        used.add(type);
        out.push(...validateSchema(store, { $ref: pack.ref }, node, path).map(e => ({ ...e, pack: type })));
      } else if (type.startsWith('ion:')) out.push({ path: `${path}.@type`, keyword: '@type', message: `"${type}" is not a type defined by any pack in this release` });
    }
    Object.entries(node).forEach(([k, v]) => walk(v, `${path}.${k}`));
  })(payload, '$');
  return { errors: out, types: [...used] };
}

// Resolve a pattern.yaml field path such as message.contract.participants[role=BUYER].id
export function fieldValues(payload, field) {
  let nodes = [payload];
  for (const part of field.split(/\.(?![^\[]*\])/)) {
    const m = part.match(/^([^\[]+)(?:\[(.*)\])?$/);
    if (!m || m[1] === '*') return null;
    const [, key, sel] = m;
    const next = [];
    for (const n of nodes) {
      let v = n?.[key];
      if (v === undefined) continue;
      if (sel === undefined) next.push(v);
      else {
        if (!Array.isArray(v)) v = [v];
        if (sel.includes('=')) {
          const [sk, sv] = sel.split('=');
          v = v.filter(x => sk.split('.').reduce((o, k) => o?.[k], x) === sv || x?.participantAttributes?.[sk] === sv || x?.settlementAttributes?.[sk] === sv);
        }
        next.push(...v);
      }
    }
    nodes = next;
    if (!nodes.length) break;
  }
  return nodes;
}

export function validateFlow(payload, step) {
  const out = [];
  for (const f of step?.requiredFields || []) {
    // Known inconsistencies in pattern.yaml (see REVIEW_NOTES.md):
    // context.domain and context.location are not defined by the ION 2.0.0 Context schema, and
    // Performance.status is a Descriptor, so its code is status.code.
    if (f === 'context.domain' || f.startsWith('context.location.')) continue;
    const field = f.replace('performance[].status.descriptor.code', 'performance[].status.code');
    const found = fieldValues(payload, field);
    if (found && !found.length) out.push({ path: field, keyword: 'requiredFields', message: `the Storefront flow requires ${field} at this step` });
  }
  const c = payload?.message?.contract;
  for (const cons of c?.consideration || []) {
    const a = cons.considerationAttributes;
    if (a?.breakup && typeof a.totalAmount === 'number' && cons.status?.code !== 'CLOSED') {
      const sum = a.breakup.filter(l => !l.taxDetail?.included).reduce((s, l) => s + (l.amount || 0), 0);
      if (sum !== a.totalAmount) out.push({ path: 'consideration.considerationAttributes.totalAmount', keyword: 'sum', message: `breakup lines add up to ${sum}, but totalAmount is ${a.totalAmount}` });
    }
  }
  const ids = new Set((c?.commitments || []).map(x => x.id));
  for (const p of c?.performance || [])
    for (const id of p.commitmentIds || []) if (ids.size && !ids.has(id))
      out.push({ path: 'performance.commitmentIds', keyword: 'reference', message: `performance ${p.id} refers to commitment "${id}", which is not in this message` });
  return out;
}

export function validateAll(store, payload, step) {
  const env = validateEnvelope(store, payload);
  const packs = validatePacks(store, payload);
  const flow = step ? validateFlow(payload, step) : [];
  // JSON Schema 2020-12 treats "format" as an annotation by default, so report it as a warning.
  const warnings = [...env, ...packs.errors].filter(e => e.keyword === 'format');
  const envelope = env.filter(e => e.keyword !== 'format');
  const packErrors = packs.errors.filter(e => e.keyword !== 'format');
  return { envelope, packs: packErrors, types: packs.types, flow, warnings, valid: !envelope.length && !packErrors.length && !flow.length };
}
