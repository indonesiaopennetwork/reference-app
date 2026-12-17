import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import LABS from '../learn/content/codelabs.js';
import { runLab } from '../learn/js/labs/runner.js';
const ex = JSON.parse(fs.readFileSync(new URL('../learn/data/examples.json', import.meta.url)));
for (const lab of LABS) {
  test(`${lab.id}: the solution passes every test`, () => {
    assert.deepEqual(runLab(lab.id, lab.solution, ex).filter(r => !r[1]), []);
  });
  test(`${lab.id}: the starter code does not already pass`, () => {
    assert.ok(runLab(lab.id, lab.starter, ex).some(r => !r[1]));
  });
}
