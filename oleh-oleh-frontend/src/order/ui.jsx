// Small presentational pieces for the Oleh-oleh page, in the ION QR
// traveller-journey style: navy pill buttons, quiet bordered cards.
import { Loader2, X } from 'lucide-react';

import { cx } from './styles.js';

const BUTTON = {
  primary: 'bg-ion-navy text-white hover:bg-ion-ink',
  pay: 'bg-ion-navy text-white hover:bg-ion-ink',
  secondary: 'bg-white text-ion-navy border border-qr-edge hover:bg-qr-pick',
  success: 'bg-qr-green text-white hover:bg-qr-green-dark',
  warning: 'bg-amber-400 text-ion-ink hover:bg-amber-300',
  danger: 'bg-rose-700 text-white hover:bg-rose-800',
  ghost: 'text-ion-navy hover:bg-qr-pick',
};

// Every size is at least 44px tall, a finger's reach.
const SIZE = {
  sm: 'h-11 px-4 text-[13px]',
  md: 'h-11 px-[18px] text-sm',
  lg: 'h-[52px] px-5 text-base',
};

export function Button({ variant = 'primary', size = 'md', busy, className, children, ...props }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      className={cx(
        'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        SIZE[size], BUTTON[variant], className,
      )}
    >
      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Card({ title, actions, className, bodyClassName, children }) {
  return (
    <section className={cx('rounded-2xl border border-qr-line bg-white', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 px-[14px] pt-[14px]">
          <h2 className="text-[15px] font-bold text-ion-ink">{title}</h2>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx('p-[14px]', bodyClassName)}>{children}</div>
    </section>
  );
}

const ALERT = {
  error: 'bg-rose-50 text-rose-800',
  warning: 'bg-[#FFF4E5] text-[#7C3A00]',
  success: 'bg-qr-green-soft text-qr-green-dark',
  info: 'bg-qr-pick text-ion-navy',
};

export function Alert({ tone = 'info', title, children, onClose }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-[10px] px-3 py-2.5 text-[13px]', ALERT[tone])}>
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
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
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-semibold text-ion-ink">{label}</label>
      {children}
      {error ? <p role="alert" className="mt-1 text-[13px] text-[#9A3412]">{error}</p> : hint && <p className="mt-1 text-xs text-qr-muted">{hint}</p>}
    </div>
  );
}

export function Spinner({ className = 'w-5 h-5' }) {
  return <Loader2 className={cx('animate-spin', className)} />;
}
