import { LayoutGrid, LogOut } from 'lucide-react';
import { keyMode, logout, profileName } from './auth.js';
import { config } from './config.js';

// Shell is the app frame. Its header is the same as landing-page's (the
// screen where the user picks an app) -- same height, width, brand and
// buttons -- so moving between them doesn't jump; keep the two in step.
// This one adds the console's sections and "All apps" (back to that screen).
//   nav: [{ label, href, active, onClick }]
const PILL = 'inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full bg-white px-4 text-sm font-bold text-navy no-underline shadow-[inset_0_0_0_1px_rgba(26,43,76,0.28)] transition-shadow hover:shadow-[inset_0_0_0_1px_#1A2B4C]';

export default function Shell({ nav, children }) {
  const name = profileName();
  return (
    <div className="relative min-h-screen">
      <div aria-hidden className="dot-grid print:hidden" />
      <header className="sticky top-0 z-40 border-b border-line bg-white/85 backdrop-blur-lg print:hidden">
        <div className="flex flex-wrap items-center gap-x-8 px-6 sm:h-[72px] sm:flex-nowrap md:px-10">
          <a href={nav[0]?.href} onClick={nav[0]?.onClick} className="flex h-[72px] shrink-0 items-center gap-3.5 no-underline sm:h-auto">
            <span className="font-display text-2xl font-extrabold tracking-[-0.04em] text-navy">ION</span>
            <span className="border-l border-line pl-3.5 text-xs font-bold uppercase tracking-[0.1em] text-accent">Oleh-oleh</span>
          </a>
          {/* Below sm the sections take their own row under the brand. */}
          <nav aria-label="Oleh-oleh" className="order-last flex h-11 w-full items-center gap-7 sm:order-none sm:h-full sm:w-auto">
            {nav.map(item => (
              <a key={item.label} href={item.href} onClick={item.onClick} aria-current={item.active ? 'page' : undefined}
                className={`relative flex h-full items-center whitespace-nowrap text-sm font-semibold no-underline transition-colors ${item.active ? 'text-navy after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-brand' : 'text-grey hover:text-brand-dark'}`}>
                {item.label}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {name && <span className="hidden max-w-[14rem] truncate pr-2 text-sm text-grey lg:inline">{name}</span>}
            {/* The app picker is behind the Zitadel login: not offered here
                in access-key mode. */}
            {!keyMode && (
              <a href={config.landingPageUrl} title="Choose another app" className={PILL}>
                <LayoutGrid className="h-[15px] w-[15px]" /> <span className="hidden sm:inline">All apps</span>
              </a>
            )}
            <button type="button" onClick={logout} title="Log out" className={PILL}>
              <LogOut className="h-[15px] w-[15px]" /> <span className="hidden sm:inline">Log out</span>
            </button>
          </div>
        </div>
      </header>
      <main className="relative mx-auto max-w-[1200px] px-6 pb-24 pt-10 sm:px-8 sm:pt-14 print:p-0">
        {children}
      </main>
    </div>
  );
}
