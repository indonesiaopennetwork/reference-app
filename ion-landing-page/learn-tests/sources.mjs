// Every source named by a lesson or task must exist. Usage: node learn-tests/sources.mjs <reference-app root>
import fs from 'node:fs';
import path from 'node:path';
import a from '../learn/content/lessons-network.js';
import b from '../learn/content/lessons-build.js';
import { REPO, REPO_WANT } from '../learn/content/journeys.js';
import { APIS } from '../learn/content/network.js';
import { SPEC_FIND, SPEC_WORKED } from '../learn/content/tasks.js';
const root = process.argv[2] || new URL('../..', import.meta.url).pathname;
const read = n => JSON.parse(fs.readFileSync(new URL(`../learn/data/${n}.json`, import.meta.url)));
const files = read('files').map(f => f.p), examples = read('examples');
const known = p => p.endsWith('/') ? files.some(f => f.startsWith(p)) : files.includes(p);
const bad = [], external = [];
for (const l of [...a, ...b]) {
  if (l.example.ex && !examples[l.example.ex]) bad.push(`${l.id}: example ${l.example.ex}`);
  for (const s of l.sources) {
    if (s.startsWith('reference-app:')) { if (!fs.existsSync(path.join(root, s.slice(14)))) bad.push(`${l.id}: ${s}`); }
    else if (s.startsWith('beckn-onix')) external.push(s);
    else if (!known(s)) bad.push(`${l.id}: ${s}`);
  }
}
for (const p of [...SPEC_FIND.flatMap(f => f.a), SPEC_WORKED.pack + '/attributes.yaml']) if (!known(p)) bad.push(`task: ${p}`);
for (const p of [...REPO, ...REPO_WANT.map(x => [x[1]])].map(x => x[0])) if (!known(p)) bad.push(`repo page: ${p}`);
// API paths named on "How ION works" must be in the pinned API files.
const specs = process.env.ION_SPECS || new URL('../../../../specs/ion-specs', import.meta.url).pathname;
if (fs.existsSync(specs)) {
  const api = ['ion-beckn', 'ion-additional'].map(n => fs.readFileSync(path.join(specs, `releases/release2/schema/core/api/v2.0.0/${n}.yaml`), 'utf8')).join('\n');
  for (const [p] of APIS.flatMap(x => x[1])) if (!api.includes(`\n  ${p}:`)) bad.push(`API path not found: ${p}`);
} else external.push('API paths (set ION_SPECS to check them)');
console.log(bad.length ? bad.join('\n') : 'all repository sources exist');
console.log('not checked here (beckn-onix):', [...new Set(external)].join('; '));
process.exit(bad.length ? 1 : 0);
