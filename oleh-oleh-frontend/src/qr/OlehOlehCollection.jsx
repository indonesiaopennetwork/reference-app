import { CheckCircle2, MapPin, Package, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { config } from '../config.js';
import { adminApi } from './api.js';
import { rupiah } from './domain.js';
import { cityOf } from './cities.js';
import { cx } from './styles.js';
import { Button, ErrorNote, Spinner } from './ui.jsx';

const ALL = 'All';

// OlehOlehCollection is the New packet page's product picker for the
// oleh-oleh merchant (config.collectionMerchant, OLEH-OLEH): its whole
// catalog as a grid of cards, filtered by city chips. Tapping a card adds the
// product to the packet, or takes it out again. The chips only filter, so a
// packet can mix cities.
//   items       the packet's items
//   onAdd(pr)   add a product (a product search result)
//   onRemove(pr) take it out
//   onCity(c)   a chip was picked: the city, or null for All
//   merchant    the packet's merchant ({bpp_id, provider_id}) or null; when
//               it is another merchant, the grid can't add to the packet
//   initialCity the city chip to open on (All when the catalog has none of it)
export default function OlehOlehCollection({ items, onAdd, onRemove, onCity, merchant, initialCity }) {
  const [state, setState] = useState({ loading: true, error: null, products: [] });
  const [picked, setCity] = useState(initialCity || ALL);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    adminApi.products({ provider_name: config.collectionMerchant }, ctrl.signal)
      .then(data => setState({ loading: false, error: null, products: data.products.map(pr => ({ ...pr, _city: cityOf(pr) })) }))
      .catch(error => error.name !== 'AbortError' && setState({ loading: false, error, products: [] }));
    return () => ctrl.abort();
  }, [reload]);

  // Chips: All, then each city by how many products it has, most first.
  const cities = useMemo(() => {
    const n = {};
    state.products.forEach(pr => { n[pr._city] = (n[pr._city] || 0) + 1; });
    return Object.keys(n).sort((a, b) => (a === 'Other') - (b === 'Other') || n[b] - n[a] || a.localeCompare(b))
      .map(c => ({ name: c, count: n[c] }));
  }, [state.products]);
  // The chosen chip, or All when the catalog has no such city.
  const city = picked === ALL || cities.some(c => c.name === picked) ? picked : ALL;

  const own = state.products[0];
  const blocked = Boolean(merchant && own && (merchant.bpp_id !== own.bpp_id || merchant.provider_id !== own.provider_id));
  const inPacket = pr => items.some(it => it.match_type === pr.suggested_match.match_type && it.match_value === pr.suggested_match.match_value);
  const shown = city === ALL ? state.products : state.products.filter(pr => pr._city === city);
  const selected = state.products.filter(inPacket).length;
  const toggle = pr => (inPacket(pr) ? onRemove(pr) : onAdd(pr));
  const pickCity = c => { setCity(c); onCity(c === ALL ? null : c); };
  const addAllShown = () => shown.filter(pr => !inPacket(pr)).forEach(onAdd);

  if (state.loading && !state.products.length) {
    return <p className="flex items-center gap-2 py-6 text-sm text-grey"><Spinner className="w-4 h-4" /> Loading the {config.collectionMerchant} catalog…</p>;
  }
  if (state.error) {
    return (
      <div className="space-y-3">
        <ErrorNote error={state.error} title={`Could not load the ${config.collectionMerchant} catalog`} />
        <Button size="sm" variant="secondary" onClick={() => { setState(s => ({ ...s, loading: true, error: null })); setReload(r => r + 1); }}><RefreshCw className="w-3.5 h-3.5" /> Try again</Button>
      </div>
    );
  }
  if (!state.products.length) {
    return <p className="py-6 text-sm text-grey">{config.collectionMerchant} has no products on the network right now.</p>;
  }

  return (
    <div className="space-y-4">
      {blocked && (
        <p className="rounded-xl border border-warn-soft bg-warn-soft px-3 py-2 text-sm text-warn-ink">
          This packet holds another merchant&apos;s products. Remove them to build an oleh-oleh collection.
        </p>
      )}

      <div>
        <p className="mb-2 text-xs font-semibold text-grey">City</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="City">
          {[{ name: ALL, count: state.products.length }, ...cities].map(c => (
            <button key={c.name} type="button" onClick={() => pickCity(c.name)} aria-pressed={city === c.name}
              className={cx('inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors',
                city === c.name ? 'bg-navy text-white' : 'bg-mist text-grey hover:text-navy')}>
              {c.name}<span className={cx('text-xs font-bold', city === c.name ? 'text-white/70' : 'text-grey')}>{c.count}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-navy">Select products</p>
        <div className="flex items-center gap-3">
          {!blocked && shown.some(pr => !inPacket(pr)) && (
            <button type="button" onClick={addAllShown} className="text-xs font-bold text-brand-dark hover:underline">
              Select all{city === ALL ? '' : ` in ${city}`}
            </button>
          )}
          <span className="text-sm text-grey" aria-live="polite">{selected} selected</span>
        </div>
      </div>

      {/* Scrolls inside the card, so the form stays in view. */}
      <ul className="-mx-1 grid max-h-[640px] grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4 overflow-y-auto px-1 pb-1">
        {shown.map(pr => {
          const on = inPacket(pr);
          return (
            <li key={`${pr.bpp_id}|${pr.resource_id}`}>
              <button type="button" onClick={() => toggle(pr)} disabled={blocked || (!on && items.length >= 50)} aria-pressed={on}
                className={cx('group flex h-full w-full flex-col overflow-hidden rounded-2xl border bg-white text-left transition-all disabled:cursor-not-allowed disabled:opacity-60',
                  on ? 'border-brand shadow-[0_0_0_2px_rgba(10,154,74,0.35)]' : 'border-line hover:border-edge hover:shadow-md')}>
                <span className="relative block aspect-[4/3] w-full bg-mist">
                  {pr.image
                    ? <img src={pr.image} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover" />
                    : <span className="absolute inset-0 grid place-items-center"><Package className="w-6 h-6 text-grey" /></span>}
                  <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-bold text-navy shadow-sm">
                    <MapPin className="w-3 h-3 text-brand-dark" />{pr._city}
                  </span>
                </span>
                <span className="flex flex-1 items-start gap-2 p-3">
                  <CheckCircle2 className={cx('mt-0.5 w-5 h-5 shrink-0 transition-colors', on ? 'fill-brand text-white' : 'text-edge group-hover:text-grey')} />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold leading-snug text-navy">{pr.name}</span>
                    <span className="mt-0.5 block text-xs text-grey">{rupiah(pr.price)}</span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
