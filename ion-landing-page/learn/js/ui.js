export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const tags = html => String(html)
  .replaceAll('{ION}', '<span class="tag ion">ION requirement</span>')
  .replaceAll('{BKN}', '<span class="tag bkn">Adopted Beckn</span>')
  .replaceAll('{GEN}', '<span class="tag">General concept</span>')
  .replaceAll('{REC}', '<span class="tag">Recommendation</span>')
  .replaceAll('{ILL}', '<span class="tag ill">Illustrative</span>');

export function highlight(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return esc(text).replace(/(&quot;(?:(?!&quot;).|\\&quot;)*?&quot;)(\s*:)?|\b(true|false|null)\b|(?<![\w"])-?\d+(\.\d+)?(?![\w"])/g,
    (m, str, colon, bool) => str ? `<span class="${colon ? 'j-k' : 'j-s'}">${str}</span>${colon || ''}` : `<span class="${bool ? 'j-b' : 'j-n'}">${m}</span>`);
}
export const jsonBlock = (v, label = 'JSON payload') => `<pre tabindex="0" aria-label="${esc(label)}"><code>${highlight(v)}</code></pre>`;

export function pick(obj, path) {
  return path ? path.split('.').reduce((o, k) => o?.[k], obj) : obj;
}

export const shuffle = (a, seed) => a.map((v, i) => [Math.sin(seed + i * 99.7) % 1, v]).sort((x, y) => x[0] - y[0]).map(x => x[1]);

/** Adds a Copy button to every code block under root, including ones drawn later. */
export function copyButtons(root) {
  const copy = async text => {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* not a secure context, or refused */ }
    const t = Object.assign(document.createElement('textarea'), { value: text });
    t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  };
  const add = () => $$('pre', root).filter(p => !p.parentElement.classList.contains('code')).forEach(pre => {
    const box = document.createElement('div'); box.className = 'code';
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'copy', textContent: 'Copy' });
    b.setAttribute('aria-live', 'polite');
    b.onclick = async () => { b.textContent = await copy(pre.textContent) ? 'Copied' : 'Press Ctrl+C'; setTimeout(() => { b.textContent = 'Copy'; }, 2000); };
    pre.before(box); box.append(b, pre);
    if (!pre.hasAttribute('tabindex')) pre.tabIndex = 0;
  });
  new MutationObserver(add).observe(root, { childList: true, subtree: true });
  add();
}
