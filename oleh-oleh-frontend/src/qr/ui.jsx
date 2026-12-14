// Small presentational pieces for the console, in the ION QR Studio style:
// navy pill buttons, quiet bordered cards, light headlines.
import { Loader2, X } from 'lucide-react';

import { cx } from './styles.js';

const BUTTON = {
  primary: 'bg-navy text-white hover:bg-navy-dark',
  secondary: 'border border-edge bg-white text-navy hover:bg-pick',
  success: 'bg-brand text-white hover:bg-brand-dark',
  warning: 'border border-edge bg-white text-warn-ink hover:bg-warn-soft',
  danger: 'bg-rose-700 text-white hover:bg-rose-800',
  ghost: 'text-navy hover:bg-pick',
};

export function Button({ variant = 'primary', size = 'md', busy, className, children, ...props }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        size === 'sm' ? 'min-h-[36px] px-3.5 text-[13px]' : size === 'lg' ? 'min-h-[52px] px-6 text-base' : 'min-h-[44px] px-[22px] text-sm',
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
    <section className={cx('rounded-2xl border border-line bg-white', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 px-[18px] pt-[18px]">
          <h2 className="font-display text-[15px] font-bold text-ink">{title}</h2>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={bodyClassName ?? 'p-[18px]'}>{children}</div>
    </section>
  );
}

const ALERT = {
  error: 'bg-rose-50 text-rose-800',
  warning: 'bg-warn-soft text-warn-ink',
  success: 'bg-brand-soft text-brand-dark',
  info: 'bg-pick text-navy',
};

export function Alert({ tone = 'info', title, children, onClose }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-[10px] px-3.5 py-3 text-[13px]', ALERT[tone])}>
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

// A packet's status as the Studio names it: an ACTIVE packet is Published,
// a RETIRED one Archived.
const STATUS = {
  DRAFT: ['Draft', 'bg-pick text-navy'],
  ACTIVE: ['Published', 'bg-brand-soft text-brand-dark'],
  PAUSED: ['Paused', 'bg-warn-soft text-warn-ink'],
  RETIRED: ['Archived', 'bg-mist text-grey'],
};

export function StatusBadge({ status }) {
  const [label, tone] = STATUS[status] || [status, STATUS.DRAFT[1]];
  return <span className={cx('inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold', tone)}>{label}</span>;
}

export function Tag({ children, className }) {
  return (
    <span className={cx('inline-flex items-center rounded-md bg-mist px-1.5 py-0.5 font-mono text-[11px] font-semibold text-grey', className)}>
      {children}
    </span>
  );
}

// PageHeader opens every console page, as the Studio does: a small green
// label, a light headline, a line of context, and the page's actions on the
// right.
export function PageHeader({ back, kicker, title, children, actions }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
      <div className="min-w-0 max-w-3xl">
        {back && <div className="mb-4">{back}</div>}
        {kicker && <p className="kicker mb-2">{kicker}</p>}
        <h1 className="break-words text-[32px] text-ink">{title}</h1>
        {children && <div className="mt-2 text-sm leading-[1.45] text-grey">{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </header>
  );
}

export function Field({ label, error, hint, htmlFor, className, children }) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-semibold text-ink">{label}</label>
      {children}
      {error ? <p className="mt-1 text-xs font-semibold text-rose-700">{error}</p> : hint && <p className="mt-1 text-xs text-grey">{hint}</p>}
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
