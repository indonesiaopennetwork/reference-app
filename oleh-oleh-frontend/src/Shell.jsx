import { KeyRound, LayoutGrid, LogOut } from 'lucide-react';
import { keyMode, logout, profileName } from './auth.js';
import { config } from './config.js';
import jadestaLogo from './assets/jadesta.jpg';

// Shell is the app frame, as the ION QR Studio design: a sidebar with the
// Jadesta logo, "ION QR Studio", the console's sections, and at its foot who is
// signed in with "All apps" (back to landing-page's app picker) and Log out.
// Below lg the sidebar becomes a bar across the top.
//   nav: [{ label, href, active, onClick }]
const FOOT_BUTTON = 'inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full border border-edge bg-white px-3 text-[13px] font-semibold text-navy no-underline transition-colors hover:bg-pick';

export default function Shell({ nav, children }) {
  const name = profileName();
  return (
    <div className="min-h-screen lg:flex">
      <aside className="border-b border-line bg-mist lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[208px] lg:shrink-0 lg:flex-col lg:border-b-0 lg:border-r print:hidden">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3 lg:h-full lg:flex-col lg:flex-nowrap lg:items-stretch lg:gap-1.5 lg:px-3.5 lg:py-5">
          <a href={nav[0]?.href} onClick={nav[0]?.onClick} className="flex items-center gap-3 no-underline lg:mx-2 lg:mb-4 lg:flex-col lg:items-start lg:gap-2">
            <img src={jadestaLogo} alt="Jadesta" width="56" height="56" className="h-10 w-10 rounded-[10px] lg:h-14 lg:w-14 lg:rounded-xl" />
            <span className="font-display text-[13px] font-bold text-brand">ION QR Studio</span>
          </a>
          <nav aria-label="Studio" className="order-last -mx-5 flex w-[calc(100%+2.5rem)] gap-1.5 overflow-x-auto px-5 [scrollbar-width:none] lg:order-none lg:mx-0 lg:w-full lg:flex-col lg:overflow-visible lg:px-0">
            {nav.map(item => (
              <a key={item.label} href={item.href} onClick={item.onClick} aria-current={item.active ? 'page' : undefined}
                className={`flex h-11 items-center whitespace-nowrap rounded-[10px] px-3 text-sm font-semibold no-underline transition-colors ${item.active ? 'bg-navy text-white' : 'text-navy hover:bg-pick'}`}>
                {item.label}
              </a>
            ))}
          </nav>
          {/* Who is signed in, and the way out: the sidebar's foot. */}
          <div className="ml-auto flex items-center gap-2 lg:mt-auto lg:ml-0 lg:flex-col lg:items-stretch lg:rounded-xl lg:border lg:border-line lg:bg-white lg:p-3">
            <div className="hidden min-w-0 lg:block">
              <p className="truncate text-xs font-bold text-ink">{keyMode ? 'Access key' : (name || 'Signed in')}</p>
              <p className="text-xs text-grey">{keyMode ? 'Shared console' : 'Oleh-oleh creator'}</p>
            </div>
            {keyMode && <KeyRound className="h-4 w-4 text-grey lg:hidden" aria-hidden="true" />}
            <div className="flex gap-2">
              {/* The app picker is behind the Zitadel login: not offered
                  in access-key mode. */}
              {!keyMode && (
                <a href={config.landingPageUrl} title="Choose another app" className={FOOT_BUTTON}>
                  <LayoutGrid className="h-[15px] w-[15px]" /> <span className="hidden sm:inline">All apps</span>
                </a>
              )}
              <button type="button" onClick={logout} title="Log out" className={FOOT_BUTTON}>
                <LogOut className="h-[15px] w-[15px]" /> <span className="hidden sm:inline">Log out</span>
              </button>
            </div>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-5 pb-24 pt-7 sm:px-8 print:p-0">
        <div className="mx-auto max-w-[1100px]">{children}</div>
      </main>
    </div>
  );
}
