// Class-name helpers shared by the console (kept out of ui.jsx so that file
// exports only components, for fast refresh).

export const cx = (...p) => p.filter(Boolean).join(' ');

export const inputClass = invalid => cx(
  'block w-full rounded-xl border bg-white px-3 py-2.5 text-sm text-navy placeholder-slate-400 outline-none transition-colors',
  invalid ? 'border-rose-400 focus:border-rose-500' : 'border-slate-200 focus:border-brand',
);
