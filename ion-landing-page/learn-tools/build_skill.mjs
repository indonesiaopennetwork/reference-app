// Writes the skill to a folder, for checking: node learn-tools/build_skill.mjs <out-dir>
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import network from '../learn/content/lessons-network.js';
import build from '../learn/content/lessons-build.js';
import { minutes } from '../learn/content/reading.js';
import { buildSkill } from '../learn/js/skill/build.js';
import { zip } from '../learn/js/skill/zip.js';

const json = n => JSON.parse(readFileSync(new URL(`../learn/data/${n}.json`, import.meta.url)));
const lessons = Object.fromEntries([...network, ...build].map(l => [l.id, { ...l, minutes: minutes(l) }]));
const files = buildSkill(lessons, { meta: json('meta'), examples: json('examples') });
const out = process.argv[2] || 'dist';
for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(out, p)), { recursive: true }); writeFileSync(join(out, p), text); }
writeFileSync(join(out, 'ion-developer-skill.zip'), zip(files));
console.log(Object.keys(files).length, 'files');
