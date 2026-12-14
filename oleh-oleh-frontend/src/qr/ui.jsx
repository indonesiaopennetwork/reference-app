// Small presentational pieces for the console, in the ION light style.
import { Loader2, X } from 'lucide-react';

import { cx } from './styles.js';

const BUTTON = {
  primary: 'bg-navy text-white hover:bg-navy-dark hover:-translate-y-px',
  secondary: 'bg-white text-navy shadow-[inset_0_0_0_1px_rgba(26,43,76,0.28)] hover:shadow-[inset_0_0_0_1px_#1A2B4C]',
  success: 'bg-brand text-white hover:bg-brand-dark',
  warning: 'bg-amber-400 text-slate-950 hover:bg-amber-300',
  danger: 'bg-rose-600 text-white hover:bg-rose-700',
  ghost: 'text-slate-600 hover:bg-slate-100',
};

export function Button({ variant = 'primary', size = 'md', busy, className, children, ...props }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-bold transition-all disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0',
        size === 'sm' ? 'min-h-[32px] px-3 text-xs' : size === 'lg' ? 'min-h-[50px] px-6 text-base' : 'min-h-[42px] px-5 text-sm',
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
    <section className={cx('rounded-[20px] border border-line bg-white shadow-[0_14px_40px_rgba(26,43,76,0.06)]', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
          <h2 className="font-sans text-xs font-bold uppercase tracking-[0.08em] text-accent">{title}</h2>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={bodyClassName ?? 'p-5'}>{children}</div>
    </section>
  );
}

const ALERT = {
  error: 'bg-rose-50 text-rose-800 border-rose-200',
  warning: 'bg-amber-50 text-amber-900 border-amber-200',
  success: 'bg-emerald-50 text-emerald-900 border-emerald-200',
  info: 'bg-sky-50 text-sky-900 border-sky-200',
};

export function Alert({ tone = 'info', title, children, onClose }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-xl border px-3.5 py-3 text-sm', ALERT[tone])}>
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

const STATUS = {
  DRAFT: 'bg-slate-100 text-slate-600 border-slate-200',
  ACTIVE: 'bg-brand-soft text-brand-dark border-emerald-200',
  PAUSED: 'bg-amber-50 text-amber-700 border-amber-200',
  RETIRED: 'bg-rose-50 text-rose-700 border-rose-200',
};

export function StatusBadge({ status }) {
  return (
    <span className={cx('inline-flex min-w-[84px] items-center justify-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold', STATUS[status] || STATUS.DRAFT)}>
      <span className={cx('w-1.5 h-1.5 rounded-full', status === 'ACTIVE' ? 'bg-brand' : 'bg-current opacity-60')} />
      {status}
    </span>
  );
}

export function Tag({ children, className }) {
  return (
    <span className={cx('inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600', className)}>
      {children}
    </span>
  );
}

// PageHeader opens every console page, as demo.ion.id opens its sections:
// a green-ruled kicker, a large title, a line of context, and the page's
// actions on the right.
export function PageHeader({ back, kicker, title, children, actions }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
      <div className="min-w-0 max-w-3xl">
        {back && <div className="mb-4">{back}</div>}
        {kicker && <p className="kicker">{kicker}</p>}
        <h1 className="mt-3 break-words text-[clamp(30px,3.8vw,46px)] leading-[1.05] tracking-[-0.04em]">{title}</h1>
        {children && <div className="mt-3 text-[15.5px] leading-relaxed text-grey">{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </header>
  );
}

export function Field({ label, error, hint, htmlFor, className, children }) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1 block text-xs font-semibold text-slate-600">{label}</label>
      {children}
      {error ? <p className="mt-1 text-xs font-semibold text-rose-600">{error}</p> : hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}


export function Spinner({ className = 'w-5 h-5' }) {
  return <Loader2 className={cx('animate-spin', className)} />;
}

export function ErrorNote({ error, title = 'Request failed', onClose }) {
  if (!error) return null;
  const msgs = error.messages?.length > 1 ? error.messages : null;
  return (
    <Alert tone="error" title={`${title}${error.status ? ` (HTTP ${error.status})` : ''}`} onClose={onClose}>
      {msgs ? (
        <ul className="list-disc pl-4">{msgs.map((m, i) => <li key={i}><span className="font-mono">{m.errcode}</span>{m.field && ` on ${m.field}`}{m.vals?.length > 0 && `: ${m.vals.join(' ')}`}</li>)}</ul>
      ) : <p>{error.message}</p>}
    </Alert>
  );
}
