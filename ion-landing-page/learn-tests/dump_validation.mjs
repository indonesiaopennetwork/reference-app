import fs from 'node:fs';
import { validateAll } from '../learn/js/validate.js';
const d = f => JSON.parse(fs.readFileSync(new URL(`../learn/data/${f}.json`, import.meta.url)));
const store = d('schemas'), ex = d('examples'), flows = d('flows').storefront.data;
const steps = Object.values(flows.phases).flatMap(p => p.steps);
const out = {};
for (const [id, e] of Object.entries(ex)) {
  const a = e.data.context?.action;
  const step = id.startsWith('storefront/') ? steps.find(s => s.step === (a === 'catalog/publish' ? 'publish_catalog' : a) && (!s.trigger || id.endsWith(s.trigger))) : null;
  out[id] = validateAll(store, e.data, step);
}
console.log(JSON.stringify(out));
