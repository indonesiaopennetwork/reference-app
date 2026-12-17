// Builds the downloadable skill from the same modules the website renders.
import { toMarkdown, labels } from './markdown.js';
import { crc32 } from './zip.js';
import { JOURNEYS, BEFORE, REFRESHERS, START, REPO, REPO_WANT } from '../../content/journeys.js';
import glossary from '../../content/glossary.js';
import { APIS, KNOWN_ISSUES } from '../../content/network.js';
import { TROUBLE, ERROR_PREFIXES } from '../../content/troubleshooting.js';
import { RESOURCES, fill } from '../../content/reference-links.js';
import { IMPORT, IMPORT_CHAT, IMPORT_CHECKED } from '../../content/import-guide.js';

export const SKILL_NAME = 'ion-developer';
const file = id => `guides/${id}.md`;
const bullets = xs => xs.map(x => `- ${toMarkdown(x)}`).join('\n');

/** data: { meta, examples } as loaded from data/*.json. Returns { path: text }. */
export function buildSkill(lessons, data) {
  const { meta, examples } = data;
  const src = p => p.startsWith('reference-app:') ? `[reference-app: ${p.slice(14)}](https://github.com/indonesiaopennetwork/reference-app/blob/main/${p.slice(14)})`
    : p.startsWith('beckn-onix') ? `[${p}](https://github.com/beckn/beckn-onix/blob/v1.9.0/${p.split(': ')[1]})`
    : `[${p}](${meta.repo}/${p.endsWith('/') ? 'tree' : 'blob'}/${meta.commit}/${p.replace(/\/$/, '')})`;
  const used = new Map();
  const out = {};
  const pick = (o, path) => path ? path.split('.').reduce((x, k) => x?.[k], o) : o;

  for (const l of Object.values(lessons)) {
    const ex = l.example.ex ? examples[l.example.ex] : null;
    if (ex) used.set(l.example.ex, ex);
    out[file(l.id)] = [
      `# ${l.title}`, labels(l.summary),
      '## In simple words', toMarkdown(l.simple),
      '## Why it matters in ION', toMarkdown(l.why),
      '## How it works', toMarkdown(l.technical),
      '## Advanced', toMarkdown(l.advanced),
      '## Example',
      ex ? `\`\`\`json\n${JSON.stringify(pick(ex.data, l.example.pick), null, 2)}\n\`\`\`\n\n${l.example.pick ? 'Shortened from' : 'From'} ${src(ex.path)}. Full file: ../examples/${l.example.ex}.json` : `\`\`\`\n${l.example.code}\n\`\`\``,
      '## You are responsible for', bullets(l.developer),
      '## Infrastructure handles', bullets(l.infrastructure),
      '## Common mistakes', bullets(l.mistakes),
      '## Sources', l.sources.map(p => `- ${src(p)}`).join('\n')
    ].join('\n\n') + '\n';
  }
  for (const [id, ex] of used) out[`examples/${id}.json`] = JSON.stringify(ex.data, null, 2) + '\n';

  const path = j => j.steps.map((s, i) => `${i + 1}. **${s.title}**: ${s.lessons.map(x => `[${lessons[x].title}](${file(x)})`).join(', ')}`).join('\n');
  const start = role => ['new', 'existing'].map(k => {
    const g = START[role][k];
    return `### ${k === 'new' ? 'Starting a new app' : 'Adding ION to an existing app'}\n\n${g.intro}${g.rows ? `\n\n| In your app today | On ION |\n| --- | --- |\n${g.rows.map(r => `| ${r[0]} | ${r[1]} |`).join('\n')}` : ''}`;
  }).join('\n\n');

  out['learning-path.md'] = `# Learning paths\n\n## Understand ION tech\n\n${path(JOURNEYS.tech)}\n\n## Build a buyer app\n\n${start('buyer')}\n\n${path(JOURNEYS.buyer)}\n\n## Build a seller app\n\n${start('seller')}\n\n${path(JOURNEYS.seller)}\n`;
  out['before-you-start.md'] = `# Before you start\n\n${BEFORE.build.topics.map(k => { const r = REFRESHERS[k]; return `## ${r.name}\n\n${r.text}\n\n\`\`\`\n${r.example}\n\`\`\`\n\n[Read more: ${r.more[0]}](${r.more[1]})`; }).join('\n\n')}\n\n${BEFORE.build.also}\n`;
  out['apis.md'] = `# APIs by stage\n\nThe order APIs are answered later by a callback named /on_… . The catalogue endpoints are described in the guides.\n\n${APIS.map(([s, rows]) => `## ${s}\n\n${rows.map(([p, d]) => `- \`${p}\`: ${d}`).join('\n')}`).join('\n\n')}\n`;
  out['troubleshooting.md'] = `# Troubleshooting\n\n${TROUBLE.map(([g, rows]) => `## ${g}\n\n${rows.map(([s, c, f, l]) => `### ${s}\n\n- Likely cause: ${c}\n- What to do: ${f}\n- Guide: [${lessons[l].title}](${file(l)})`).join('\n\n')}`).join('\n\n')}\n\n## Error code prefixes\n\n${ERROR_PREFIXES.map(([p, m]) => `- \`${p}\` ${m}`).join('\n')}\n`;
  out['known-issues.md'] = `# Known inconsistencies\n\nCheck these against the current specification before relying on them.\n\n${KNOWN_ISSUES.map(([t, d]) => `- **${t}.** ${d}`).join('\n')}\n`;
  out['glossary.md'] = `# Glossary\n\n${glossary.map(g => `- **${g[0]}**: ${g[1]}`).join('\n')}\n`;
  out['links.md'] = `# Official specifications, examples and tools\n\n${RESOURCES.map(([g, rows]) => `## ${g}\n\n${rows.map(([n, u, d]) => `- [${n}](${fill(u, meta)}): ${d}`).join('\n')}`).join('\n\n')}\n\n## Find a file\n\n${REPO_WANT.map(([w, p]) => `- ${w}: ${src(p)}`).join('\n')}\n\n## What is where\n\n${REPO.map(([p, d]) => `- ${src(p)}: ${d}`).join('\n')}\n`;

  out['IMPORT.md'] = `# Load this skill into your AI tool\n\nChecked against each vendor's documentation on ${IMPORT_CHECKED}. Menus change, so follow the linked page if a step differs.\n\n${IMPORT.map(t => `## ${t.name}\n\n${t.steps.map(s => `- ${toMarkdown(s)}`).join('\n')}\n\nSource: [${t.source[0]}](${t.source[1]})`).join('\n\n')}\n\n## Any chat tool\n\n${toMarkdown(IMPORT_CHAT)}\n`;

  const release = `${meta.release} (${meta.status}), ion-specs commit ${meta.commit.slice(0, 7)} of ${meta.commitDate}`;
  out['SKILL.md'] = `---
name: ${SKILL_NAME}
description: Build or explain an ION (Indonesia Open Network) buyer app or seller app integration. Use for ION messages, callbacks, signing, registry, ONIX, schemas, order flows, testing and troubleshooting.
---

# ION Developer

ION is an open network for commerce in Indonesia, based on Beckn Protocol 2.0. These guides describe ${release}. Release 2 is a draft; Release 1 is the published baseline. Ask which release the developer targets before writing code.

## Rules

- Do not invent API paths, headers, fields, registry operations or ONIX keys. Read the guide, then confirm against the specification file it cites.
- An ACK means a message was received. The business answer arrives later as a callback.
- Say when an example is illustrative or simulated.
- Never ask for, print or store real private keys. Use test keys for test networks.
- Passing these guides or their exercises is not ION certification or conformance.
- Read [known-issues.md](known-issues.md) before answering about signing, the registry, state fields or discovery.

## Where to look

| Need | Read |
| --- | --- |
| Where to start, buyer or seller, new or existing app | [learning-path.md](learning-path.md) |
| General technology refresher | [before-you-start.md](before-you-start.md) |
| Which API to call | [apis.md](apis.md) |
| Something fails | [troubleshooting.md](troubleshooting.md) |
| A term | [glossary.md](glossary.md) |
| The official file | [links.md](links.md) |

## Guides

${Object.values(lessons).map(l => `- [${l.title}](${file(l.id)}): ${labels(l.summary)}`).join('\n')}

## How to help a developer

1. Ask: buyer app or seller app; new or existing; which release.
2. Follow that path in [learning-path.md](learning-path.md), one step at a time.
3. Start from the official examples in \`examples/\` and the reference app, then change one thing at a time.
4. When something fails, find the layer first: network, routing, trust, schema, then business.

Version: see [VERSION.md](VERSION.md).
`;
  const version = crc32(new TextEncoder().encode(Object.keys(out).sort().map(k => k + out[k]).join(''))).toString(16).padStart(8, '0');
  out['VERSION.md'] = `# Version\n\n- Content version: ${version}\n- Specification: ${release}\n- Specification repository: ${meta.repo}\n- Data built: ${meta.built}\n- ONIX behaviour described: 1.9.0\n\nThe content version changes whenever the guides change. Download again from the Learn ION pages to update.\n`;
  return Object.fromEntries(Object.keys(out).sort((a, b) => (b === 'SKILL.md') - (a === 'SKILL.md') || a.localeCompare(b)).map(k => [`${SKILL_NAME}/${k}`, out[k]]));
}
