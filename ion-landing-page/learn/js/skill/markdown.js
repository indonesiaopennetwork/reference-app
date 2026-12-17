// Turns the small HTML used in lesson content into Markdown. Works without a DOM.
const ENTITIES = { lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ', amp: '&' };
const decode = s => s.replace(/&(lt|gt|quot|#39|nbsp|amp);/g, (_, e) => ENTITIES[e]);
const LABEL = { ION: '[ION requirement]', BKN: '[Adopted Beckn]', GEN: '[General concept]', REC: '[Recommendation]', ILL: '[Illustrative]' };
export const labels = s => String(s).replace(/\{(ION|BKN|GEN|REC|ILL)\}/g, (_, k) => LABEL[k]);

const inline = s => s
  .replace(/<code>([\s\S]*?)<\/code>/g, (_, c) => `\`${c}\``)
  .replace(/<(b|strong)>([\s\S]*?)<\/\1>/g, '**$2**')
  .replace(/<(i|em)>([\s\S]*?)<\/\1>/g, '*$2*')
  .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, '[$2]($1)')
  .replace(/<br\s*\/?>/g, ' ');
const plain = s => decode(inline(s).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

const table = (_, body) => {
  const rows = [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(r => [...r[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(c => plain(c[1]).replace(/\|/g, '\\|')));
  if (!rows.length) return '';
  const line = r => `| ${r.join(' | ')} |`;
  return `\n\n${line(rows[0])}\n${line(rows[0].map(() => '---'))}\n${rows.slice(1).map(line).join('\n')}\n\n`;
};
const list = (_, tag, body) => `\n\n${[...body.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m, i) => `${tag === 'ol' ? `${i + 1}.` : '-'} ${plain(m[1])}`).join('\n')}\n\n`;

export function toMarkdown(html) {
  const blocks = [];
  const keep = s => `\u0000${blocks.push(s) - 1}\u0000`;
  let s = labels(html)
    .replace(/<pre>(?:<code>)?([\s\S]*?)(?:<\/code>)?<\/pre>/g, (_, c) => keep(`\n\n\`\`\`\n${decode(c)}\n\`\`\`\n\n`))
    .replace(/<div data-widget="[^"]*"><\/div>/g, '')
    .replace(/<table>([\s\S]*?)<\/table>/g, (m, b) => keep(table(m, b)))
    .replace(/<(ul|ol)>([\s\S]*?)<\/\1>/g, (m, t, b) => keep(list(m, t, b)))
    .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g, (_, t) => keep(`\n\n### ${plain(t)}\n\n`))
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/g, (_, t) => keep(`\n\n${plain(t)}\n\n`));
  s = decode(inline(s).replace(/<[^>]+>/g, ''));
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i]).replace(/\n{3,}/g, '\n\n').trim();
}
