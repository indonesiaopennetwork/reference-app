// Regenerates CURRICULUM.md and SOURCE_MAPPING.md from the content. Run: node learn-tools/build_docs.mjs
import fs from 'node:fs';
import a from '../learn/content/lessons-network.js';
import b from '../learn/content/lessons-build.js';
import { JOURNEYS, TOPICS } from '../learn/content/journeys.js';
import { minutes } from '../learn/content/reading.js';
import LABS from '../learn/content/codelabs.js';
import { FLOWS } from '../learn/content/txn.js';
const meta = JSON.parse(fs.readFileSync(new URL('../learn/data/meta.json', import.meta.url)));
const lessons = [...a, ...b], by = Object.fromEntries(lessons.map(l => [l.id, l]));
const out = (n, t) => fs.writeFileSync(new URL(`../learn-docs/${n}`, import.meta.url), t);
out('CURRICULUM.md', `# Learn ION curriculum

Generated from learn/content. Do not edit by hand.

Concept states: Not started; Learning (opened); Practised (exercise solved); Demonstrated (all knowledge-check answers right in one submission, plus the lab task where listed).

## First screen
Learn: Understand ION tech, Find a topic, Explore the ION repository. Build: buyer app, seller app.

## Journeys
${Object.values(JOURNEYS).map(j => `### ${j.title}\n${j.steps.map((s, n) => `${n + 1}. ${s.title}: ${s.lessons.map(i => by[i].title).join('; ')}${s.tasks.length && !j.learn ? ` (tasks: ${s.tasks.join(', ')})` : ''}`).join('\n')}\n`).join('\n')}
## Topics
${TOPICS.map(([n, ids]) => `- ${n}: ${ids.map(i => by[i].title).join('; ')}`).join('\n')}

## Lessons
| Lesson | Minutes | Exercise | Questions | Lab task |
|---|---|---|---|---|
${lessons.map(l => `| ${l.title} | ${minutes(l)} | ${l.exercise.type} | ${l.check.length} | ${l.lab || ''} |`).join('\n')}

## Coding labs
${LABS.map(l => `- ${l.title}`).join('\n')}

## Transaction flows
${Object.values(FLOWS).map(f => `- ${f.title} (${f.steps.length} steps)`).join('\n')}
`);
out('SOURCE_MAPPING.md', `# Source mapping

Generated from learn/content. ion-specs ${meta.release} (${meta.status}), commit ${meta.commit}. ONIX behaviour: beckn-onix tag v1.9.0. "reference-app:" means this repository.

${lessons.map(l => `## ${l.title}\n${l.example.ex ? `- Example shown: ${l.example.ex}\n` : '- Example shown: written for the lesson (illustrative or shortened)\n'}${l.sources.map(s => `- ${s}`).join('\n')}\n`).join('\n')}
## Generated data (learn-tools/build_spec_data.py)
| File | From |
|---|---|
| data/schemas.json | schema/core/api/v2.0.0/*.yaml and each pack's attributes.yaml |
| data/contexts.json | each pack's context.jsonld and vocab.jsonld |
| data/examples.json | storefront, cancellation and API examples |
| data/flows.json | storefront pattern.yaml, cancellation variant.yaml, states.yaml |
| data/errors.json | errors/registry.json |
| data/files.json | index of repository files, other releases excluded |
`);
console.log('written');
