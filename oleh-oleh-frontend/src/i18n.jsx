// The console is English-only. LocationPicker (shared with the buyer app)
// asks for t(); this one fills {name} placeholders and nothing else.
const fill = (text, vars) => (vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text);
const value = { t: fill, lang: 'en' };

export function useI18n() {
  return value;
}
