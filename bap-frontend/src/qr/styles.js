// Class-name helpers shared by the QR pages (kept out of ui.jsx so that file
// exports only components, for fast refresh).

export const cx = (...p) => p.filter(Boolean).join(' ');

export const inputClass = invalid => cx(
  'block w-full rounded-xl border bg-white px-3.5 py-3 text-sm text-ion-ink placeholder-slate-400 outline-none transition-shadow',
  invalid ? 'border-rose-400 focus:ring-2 focus:ring-rose-200' : 'border-ion-line focus:border-ion-green focus:ring-2 focus:ring-ion-green/20',
);
