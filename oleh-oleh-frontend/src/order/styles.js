// Class-name helpers shared by the Oleh-oleh page (kept out of ui.jsx so that file
// exports only components, for fast refresh).

export const cx = (...p) => p.filter(Boolean).join(' ');

export const inputClass = invalid => cx(
  'block min-h-[46px] w-full rounded-[10px] border bg-white px-3 py-2.5 text-sm text-ion-ink placeholder-qr-faint outline-none transition-shadow',
  invalid ? 'border-rose-400 focus:ring-2 focus:ring-rose-200' : 'border-qr-edge focus:border-ion-navy focus:ring-2 focus:ring-ion-navy/15',
);
