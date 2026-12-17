// Runs one lab's tests against learner code. Used by the browser worker and by the Node tests.
import LABS from '../../content/codelabs.js';

export function runLab(id, code, examples) {
  const lab = LABS.find(l => l.id === id);
  let api;
  try {
    api = new Function('fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts',
      `"use strict";\n${code}\n;return { ${lab.fn.join(', ')} };`)();
  } catch (e) { return [['Your code loads', false, `${e.name}: ${e.message}`]]; }
  const ex = structuredClone(examples);
  const t = (name, check) => {
    try { return [name, check() === true, '']; }
    catch (e) { return [name, false, `${e.name}: ${e.message}`]; }
  };
  return lab.tests(api, ex, t);
}
