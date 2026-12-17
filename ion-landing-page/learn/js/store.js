// Progress is kept in this browser only. No account, nothing sent anywhere.
const KEY = 'ion-learn-v1';
const empty = () => ({ v: 1, lessons: {}, tasks: {}, path: null, last: null });
let memory = empty();
try { const s = JSON.parse(localStorage.getItem(KEY)); if (s?.v === 1) memory = { ...empty(), ...s }; } catch { /* storage unavailable */ }

export let persistent = true;
function save() { try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch { persistent = false; } }

export const state = () => memory;
export const lesson = id => memory.lessons[id] || {};
export function mark(id, field) { memory.lessons[id] = { ...lesson(id), [field]: true }; save(); }
export function passTask(id) { if (!memory.tasks[id]) { memory.tasks[id] = new Date().toISOString().slice(0, 10); save(); } }
export const passed = id => Boolean(memory.tasks[id]);
export function setPath(id) { memory.path = id; save(); }
export function setStart(v) { memory.start = v; save(); }
export function setLast(hash) { memory.last = hash; save(); }
export function reset() { memory = empty(); save(); }

// Not started -> Learning (opened) -> Practised (exercise solved) -> Demonstrated
// (knowledge check fully correct in one submission, and the linked practical task passed if there is one).
export function conceptState(l) {
  const s = lesson(l.id);
  if (s.check && (!l.lab || passed(l.lab))) return 'demonstrated';
  if (s.exercise) return 'practised';
  if (s.opened || s.check) return 'learning';
  return 'none';
}
export const STATE_LABEL = { none: 'Not started', learning: 'Learning', practised: 'Practised', demonstrated: 'Demonstrated' };
