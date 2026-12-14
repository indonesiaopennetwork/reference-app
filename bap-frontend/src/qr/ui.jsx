// Small presentational pieces for the QR buyer page, in ION's light style.
import { Loader2, X } from 'lucide-react';

import { cx } from './styles.js';

const BUTTON = {
  primary: 'bg-ion-navy text-white hover:bg-ion-ink shadow-[0_8px_20px_rgba(26,43,76,0.18)]',
  pay: 'bg-ion-green text-white hover:bg-ion-green-dark shadow-[0_8px_20px_rgba(0,166,81,0.25)]',
  secondary: 'bg-white text-ion-navy border border-ion-line hover:bg-ion-mist',
  success: 'bg-emerald-500 text-white hover:bg-emerald-600',
  warning: 'bg-amber-400 text-ion-ink hover:bg-amber-300',
  danger: 'bg-rose-600 text-white hover:bg-rose-700',
  ghost: 'text-ion-grey hover:bg-ion-mist hover:text-ion-navy',
};

export function Button({ variant = 'primary', size = 'md', busy, className, children, ...props }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none',
        size === 'sm' ? 'rounded-full px-3 py-1.5 text-xs' : size === 'lg' ? 'h-[52px] whitespace-nowrap rounded-2xl px-5 text-[15px]' : 'rounded-xl px-3.5 py-2 text-sm',
        BUTTON[variant], className,
      )}
    >
      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Card({ title, actions, className, bodyClassName, children }) {
  return (
    <section className={cx('rounded-3xl border border-ion-line bg-white shadow-[0_10px_30px_rgba(26,43,76,0.06)]', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ion-line px-4 py-3">
          <h2 className="text-[15px] font-bold text-ion-navy">{title}</h2>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx('p-4', bodyClassName)}>{children}</div>
    </section>
  );
}

const ALERT = {
  error: 'bg-rose-50 text-rose-800 border-rose-200',
  warning: 'bg-amber-50 text-amber-900 border-amber-200',
  success: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  info: 'bg-sky-50 text-sky-900 border-sky-200',
};

export function Alert({ tone = 'info', title, children, onClose }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-2xl border px-3.5 py-3 text-sm', ALERT[tone])}>
      <div className="min-w-0 flex-1">
        {title && <p className="font-bold">{title}</p>}
        {children && <div className={cx(title && 'mt-1', 'space-y-1')}>{children}</div>}
      </div>
      {onClose && (
        <button type="button" onClick={onClose} className="self-start opacity-60 hover:opacity-100" aria-label="Dismiss">
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

export function Field({ label, error, hint, htmlFor, className, children }) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-bold text-ion-navy">{label}</label>
      {children}
      {error ? <p className="mt-1 text-xs font-semibold text-rose-600">{error}</p> : hint && <p className="mt-1 text-xs text-ion-grey">{hint}</p>}
    </div>
  );
}

export function Spinner({ className = 'w-5 h-5' }) {
  return <Loader2 className={cx('animate-spin', className)} />;
}
