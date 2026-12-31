import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useLive } from './live.js';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ShoppingCart, Search, X, Package, CheckCircle2, Loader2,
  ArrowRight, ChevronRight, Minus, Plus, Sparkles, Tag,
  RotateCcw, CreditCard, ShieldCheck, Clock,
  Star, Info, Receipt, Store, MapPin, Calendar, Zap, Truck, HandCoins,
  User, Phone, Home, ChevronLeft, Banknote,
  Ban, MessageSquare, RefreshCw, ThumbsUp,
  History, Wand2, ExternalLink, ChevronDown,
  Compass, AlertCircle, Copy, Images, QrCode, LogIn,
} from 'lucide-react';
import Tour from './Tour.jsx';
import { useI18n, rich, LanguageToggle, tNow, localeNow } from './i18n.jsx';
import { captureTokenFromUrl, getToken, getIdToken, getProviderId, clearToken, redirectToLogin, basePath } from './auth.js';
import UserProfileMenu from './UserProfileMenu.jsx';

// BPP target, network ID, and BAP identity are all server-side config (BAP .env).
// The frontend only needs the API base path.
const API_BASE = `${basePath}api/v1`;

// Attaches the buyer's bearer token (if any) to every API call. Auth is a
// frontend-only gate here (see App()'s authReady check) -- the backend
// doesn't hard-reject a missing/invalid token, so a 401 should never
// happen in normal use, but we still recover the same way bpp-frontend
// does if it ever does.
async function apiFetch(path, opts = {}) {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...opts,
    headers: {
      ...opts.headers,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (res.status === 401) {
    clearToken();
    redirectToLogin();
  }
  return res;
}

// localStorage key for the transaction id this browser was sent to DOKU's
// hosted checkout page for -- read back by App() on /payment/return to
// resume the right transaction's polling/checkout UI after the buyer comes
// back, since a full top-level navigation away and back loses all React
// state. See goToDokuCheckout and App()'s auth-gating effect.
const PENDING_PAYMENT_TXN_KEY = 'bap.pendingPaymentTxn';
// The cart and billing details at the moment the browser left for DOKU,
// as { txnId, cart, billing } -- restored on return (they're React state
// only, and the redirect reloads the app). See handleInitiatePayment.
const PENDING_PAYMENT_CART_KEY = 'bap.pendingPaymentCart';

// Starts payment for transactionId (POST /api/v1/payment/checkout). What
// happens depends on bap-application's PAYMENT_MODE:
// - doku: the response carries DOKU's hosted payment_url and the browser
//   navigates there; the real Beckn confirm fires server-side, from DOKU's
//   notification webhook, once the buyer actually pays (see
//   internal/dokunotifysvc). Resolves to { direct: false } just before the
//   page navigates away.
// - direct: the backend has already confirmed the order with a mock payment
//   (no payment_url); resolves to { direct: true } so the caller can show
//   CONFIRM_SENT, the same as the old direct Confirm call.
// Throws on failure, same contract as a raw fetch call the caller already
// wraps in try/catch. The thrown Error carries the HTTP status and bap's
// error code: 409 ALREADY_PAID (the order is already paid -- wait for it to
// confirm) or 409 PAYMENT_NOT_ALLOWED (the order isn't waiting for payment).
async function goToDokuCheckout(transactionId) {
  const r = await apiFetch('/payment/checkout', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transaction_id: transactionId }),
  });
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    const err = new Error(body.error || `HTTP ${r.status}`);
    err.status = r.status;
    err.code = body.code;
    throw err;
  }
  const { payment_url } = await r.json();
  if (!payment_url) return { direct: true };
  try { localStorage.setItem(PENDING_PAYMENT_TXN_KEY, transactionId); } catch { /* storage blocked */ }
  window.location.href = payment_url;
  return { direct: false };
}

// A QR packet opened in this shop. The ION QR scan page sends buyers who
// pick this app to <base>packet?packet_id=…&scan_id=… They see the packet's
// products with live prices and fill the cart without logging in; checkout
// asks for the login, and GUEST_CART_KEY carries the cart (and the packet)
// across it for up to GUEST_CART_TTL_MS.
const GUEST_CART_KEY = 'bap.guestCart';
const GUEST_CART_TTL_MS = 60 * 60 * 1000;
const PACKET_ID_RE = /^[a-z0-9]{12,16}$/;

// packetEntry is the packet this visit opened, or null.
function packetEntry() {
  if (window.location.pathname.replace(/\/+$/, '') !== `${basePath}packet`) return null;
  const q = new URLSearchParams(window.location.search);
  const id = q.get('packet_id') || '';
  return PACKET_ID_RE.test(id) ? { id, scanId: q.get('scan_id') || '' } : null;
}

// packetCartParam writes a QR cart for the login round trip: each line as
// <resource id>:<qty>, the id URI-encoded, lines joined by commas. Prices
// are not carried: the packet page finds them again after the login.
function packetCartParam(items) {
  return items.map(i => `${encodeURIComponent(i.id)}:${Math.max(1, Math.min(999, Number(i.qty) || 1))}`).join(',');
}

// parsePacketCart reads packetCartParam's form back: [{id, qty}], or [].
function parsePacketCart(value) {
  if (!value || value.length > 4000) return [];
  const lines = [];
  for (const part of value.split(',')) {
    const m = /^([^:]+):([0-9]{1,3})$/.exec(part);
    if (!m) return [];
    try {
      lines.push({ id: decodeURIComponent(m[1]), qty: Math.max(1, Number(m[2])) });
    } catch { return []; }
  }
  return lines;
}

// takeGuestCart returns (and forgets) the cart a guest left for the login,
// if it is recent.
function takeGuestCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(GUEST_CART_KEY) || 'null');
    localStorage.removeItem(GUEST_CART_KEY);
    if (saved && Array.isArray(saved.cart) && saved.cart.length && Date.now() - saved.savedAt < GUEST_CART_TTL_MS) return saved;
  } catch { /* storage blocked or bad JSON */ }
  return null;
}

/* ─────────────────────────── helpers ────────────────────────────────────── */

// The price, currency and per-unit breakup of an offer: its consideration,
// else its Release 2 offerAttributes.price (UNIT list price plus a negative
// DISCOUNT amount component, value being the selling price).
function offerPricing(offer, name) {
  const pa = offer.offerAttributes?.price || {};
  const cons = offer.considerations?.[0]?.considerationAttributes || {};
  const price = cons.totalAmount ?? pa.value ?? 0;
  const currency = cons.currency || pa.currency || 'IDR';
  let breakup = cons.breakup || [];
  if (!breakup.length && pa.value != null) {
    const unit = (pa.components || []).find(c => c.type === 'UNIT');
    const discount = (pa.components || []).find(c => c.type === 'DISCOUNT');
    breakup = [{ title: name || tNow('Item price'), amount: unit?.value ?? pa.value, type: 'BASE_PRICE' }];
    if (discount?.value) breakup.push({ title: tNow('Discount'), amount: -Math.abs(discount.value), type: 'DISCOUNT' });
  }
  return { price, currency, breakup };
}

// A Release 2 promotion offer's terms (offerAttributes offerType +
// mechanics), or null for an ordinary offer.
function promotionOf(offer) {
  const a = offer?.offerAttributes || {};
  const m = a.mechanics;
  if (!m || !a.offerType || ['LIST_PRICE', 'AUCTION'].includes(a.offerType)) return null;
  const v = a.validity || offer.validity || {};
  const pick = (...keys) => keys.map(k => v[k]).find(Boolean) || '';
  const group = m.voucher || m.discount || m.freeDelivery || m.buyXGetY || m.bundle || m.cashback || {};
  return {
    offerType: a.offerType,
    code: m.voucher?.code || '',
    discount: m.voucher?.discount || m.discount?.discount || null,
    appliesTo: m.discount?.appliesTo || '',
    minBasket: group.minBasketAmount ?? null,
    buy: m.buyXGetY?.buyQuantity, get: m.buyXGetY?.getQuantity,
    maxDelivery: m.freeDelivery?.maxDiscountAmount ?? null,
    validFrom: pick('schema:startDate', 'startDate'), validTo: pick('schema:endDate', 'endDate'),
    usageLimit: a.usageLimitPerUser || null,
  };
}

// What a promotion gives and needs, in words: "20% off (up to Rp 25.000)",
// "min. basket Rp 75.000", "until 31 Dec 2026".
function promotionTerms(p, currency, t) {
  if (!p) return { benefit: '', conditions: [] };
  const d = p.discount;
  const off = d ? (d.type === 'PERCENT'
    ? (d.cap ? t('{pct}% off (up to {cap})', { pct: d.value, cap: fmt(d.cap, currency) }) : t('{pct}% off', { pct: d.value }))
    : t('{amount} off', { amount: fmt(d.value, currency) })) : '';
  let benefit = off;
  if (p.offerType === 'FREE_DELIVERY') benefit = p.maxDelivery ? t('Free delivery (up to {cap})', { cap: fmt(p.maxDelivery, currency) }) : t('Free delivery');
  if (p.offerType === 'BUY_X_GET_Y') benefit = t('Buy {buy} get {get} free', { buy: p.buy, get: p.get });
  if (p.offerType === 'DISCOUNT' && p.appliesTo === 'BASKET') benefit = t('{off} the whole order', { off });
  const conditions = [];
  if (p.minBasket) conditions.push(t('min. order {amount}', { amount: fmt(p.minBasket, currency) }));
  if (p.validTo) conditions.push(t('until {date}', { date: fmtDay(p.validTo) }));
  if (p.usageLimit) conditions.push(t('{n} use(s) per buyer', { n: p.usageLimit }));
  return { benefit, conditions };
}

// The product as ordered with one of its promotion offers (a coupon), or as
// it is when promo is null.
function withPromotion(product, promo) {
  if (!promo) return product;
  return {
    ...product, offerId: promo.offerId, offerName: promo.offerName, offerAttr: promo.offerAttr,
    offerConsiderations: promo.offerConsiderations, price: promo.price, currency: promo.currency,
    breakup: promo.breakup, promotion: promo,
  };
}

/* ─────────────────────────── CouponPicker ─────────────────────────────── */
// The product's coupons and promotions (Release 2 promotion offers): the
// buyer picks one, or none; the seller decides at checkout whether it
// applies and the quote shows the discount.
function CouponPicker({ product, value, onChange }) {
  const { t } = useI18n();
  const promos = product.promotions || [];
  const own = product.promotion && !promos.some(p => p.offerId === product.offerId) ? product.promotion : null;
  if (!promos.length && !own) return null;
  const row = (key, p, label, checked, onPick) => {
    const { benefit, conditions } = promotionTerms(p, product.currency, t);
    return (
      <label key={key} className={`flex items-start gap-2 px-3 py-2 rounded-lg border cursor-pointer ${checked ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-white/10 hover:bg-white/[0.03]'}`}>
        {onPick && <input type="radio" className="mt-1 accent-emerald-500" checked={checked} onChange={onPick} />}
        <span className="text-xs">
          <span className="font-semibold text-slate-200">{label}</span>
          {benefit && <span className="text-emerald-400"> · {benefit}</span>}
          {conditions.length > 0 && <span className="block text-[11px] text-slate-500">{conditions.join(' · ')}</span>}
        </span>
      </label>
    );
  };
  const labelOf = p => (p.code ? t('Coupon {code}', { code: p.code }) : t(p.offerType));
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2">
      <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5"><Tag className="w-3.5 h-3.5 text-emerald-400" />{t('Coupons & promotions')}</p>
      {own && row('own', own, labelOf(own), true, null)}
      {promos.length > 0 && (
        <>
          {!own && row('none', null, t('No coupon'), !value, () => onChange(''))}
          {promos.map(p => row(p.offerId, p, labelOf(p), value === p.offerId, () => onChange(p.offerId)))}
        </>
      )}
      <p className="text-[10px] text-slate-600">{t('The seller checks the coupon at checkout; the quote shows whether it applies.')}</p>
    </div>
  );
}

function parseCatalogs(data) {
  // Use a Map keyed by "bppId::resourceId" so that duplicate resources from
  // overlapping discover results (re-indexing, multiple catalogs from the same
  // BPP) are deduplicated. Last-write wins, which is fine — they're identical.
  const seen = new Map();

  (data?.message?.catalogs || []).forEach(cat => {
    (cat.resources || []).forEach(res => {
      if (!res?.id) return; // skip malformed entries

      // Find the offer that covers this resource. A resource can have more than
      // one matching offer — e.g. bpp-frontend's "Add Product" step creates an
      // empty placeholder offer (no price) alongside the resource, then a real
      // priced offer gets added afterward via "Add Offer". Prefer whichever
      // matching offer actually carries price data over the first one found.
      const offerHasPrice = o =>
        (o.considerations?.[0]?.considerationAttributes?.totalAmount != null) ||
        (o.offerAttributes?.price?.value != null);
      const matchingOffers = (cat.offers || []).filter(o => o.resourceIds?.includes(res.id));
      // Release 2 promotion offers (offerType + mechanics, e.g. a VOUCHER)
      // are coupons the buyer may choose; the product shows its ordinary
      // offer, or the promotion offer when that is the only one.
      const priced = matchingOffers.filter(offerHasPrice);
      const ordinary = priced.filter(o => !promotionOf(o));
      const offer = ordinary[0] || priced[0] || matchingOffers[0] || null;

      // Resources with no offer have no price — skip them to avoid blank cards.
      if (!offer) return;

      const oa = offer.offerAttributes || {};
      const { price, currency, breakup } = offerPricing(offer, res.descriptor?.name);
      const cons = offer.considerations?.[0]?.considerationAttributes || {};
      const promotions = priced.filter(o => o !== offer && promotionOf(o)).map(o => ({
        ...promotionOf(o), ...offerPricing(o, res.descriptor?.name),
        offerId: o.id, offerName: o.descriptor?.name || '',
        offerAttr: o.offerAttributes || {}, offerConsiderations: o.considerations || [],
      }));

      // Seller / provider
      const provider = offer.provider || cat.provider || res.provider || {};
      const sellerName = provider.descriptor?.name || '';
      const sellerAddress = provider.availableAt?.[0]?.address;

      // Policies
      const policies = oa.policies || {};
      const serviceability = oa.serviceability || {};
      const timing = serviceability.timing?.[0] || {};

      // Composite dedup key: bpp + resource so cross-BPP resources with
      // the same resource ID (unlikely but possible) are treated as distinct.
      const bppId = cat.bppId || '';
      const bppUri = cat.bppUri || '';
      const dedupKey = `${bppId}::${res.id}`;

      // Image URLs from descriptor.mediaFile, in the seller's order: images
      // only (a missing mimeType is taken as an image), no duplicates.
      const images = [...new Set((res.descriptor?.mediaFile || [])
        .filter(m => m?.uri && (!m.mimeType || m.mimeType.startsWith('image/')))
        .map(m => m.uri))];
      if (!images.length) images.push(FALLBACK_IMG);

      seen.set(dedupKey, {
        id: res.id,
        name: res.descriptor?.name || tNow('Unknown Product'),
        shortDesc: res.descriptor?.shortDesc || '',
        longDesc: res.descriptor?.longDesc || '',
        productHighlights: res.resourceAttributes?.productHighlights || '',
        specifications: res.resourceAttributes?.specifications || '',
        category: cat.descriptor?.name || tNow('Retail'),
        price,
        currency,
        // Every photo the seller added (bpp-frontend lets a product carry
        // several); image stays the first one for the card, cart and orders.
        images,
        image: images[0],
        offerId: offer.id || '',
        offerName: offer.descriptor?.name || offer.descriptor?.shortDesc || '',
        providerId: provider.id || '',
        sellerName,
        bppId,
        bppUri,
        offerAttr: oa,
        offerConsiderations: offer.considerations || [],
        // The seller's delivery charge per order (IONTradeConsideration
        // deliveryFee); null when the offer states none.
        deliveryFee: cons.deliveryFee?.amount ?? null,
        // The fee the seller pays this buyer app (IONTradeConsideration
        // buyerFinderFee: feeType, feeValue, appliesTo); null when none.
        finderFee: cons.buyerFinderFee?.feeType ? cons.buyerFinderFee : null,
        // The resource as discover returned it, sent on in select.
        resourceDetail: { descriptor: res.descriptor, resourceAttributes: res.resourceAttributes },
        // The seller's availability signal (IN_STOCK, LOW_STOCK, OUT_OF_STOCK, ...).
        availability: res.resourceAttributes?.availability?.status || '',
        // Release 2 variant family membership (see groupVariants), or null.
        variant: res.resourceAttributes?.variantFamilyId ? {
          familyId: res.resourceAttributes.variantFamilyId,
          isDefault: res.resourceAttributes.isDefaultVariant === true,
          groups: res.resourceAttributes.variantGroups || [],
          values: res.resourceAttributes.variantValues || [],
        } : null,
        breakup,
        // The coupons / promotions the buyer may choose (see CouponPicker),
        // and the promotion of the offer shown when it is one itself.
        promotions,
        promotion: promotionOf(offer),
        sellerAddress,
        returnPolicy: policies.returns,
        cancelPolicy: policies.cancellation,
        codAvailable: oa.paymentConstraints?.codAvailable,
        deliveryDays: timing.daysOfWeek || [],
        deliveryHours: timing.timeRange ? `${timing.timeRange.start}–${timing.timeRange.end}` : '',
        // ISO date; shown with fmtDay() in the current language.
        offerValidity: offer.validity?.endDate || '',
      });
    });
  });

  return Array.from(seen.values());
}

// Release 2 variant families (ION-R2-TRD-0003): the SKUs of one family --
// same seller app, seller and variantFamilyId -- show as one card: the
// default SKU (isDefaultVariant), carrying every SKU in variants for the
// picker. Other products pass through; order is kept.
function groupVariants(products) {
  const families = new Map();
  const out = [];
  for (const p of products) {
    if (!p.variant) { out.push(p); continue; }
    const key = `${p.bppId}::${p.providerId}::${p.variant.familyId}`;
    let fam = families.get(key);
    if (!fam) { fam = { skus: [], slot: out.length }; families.set(key, fam); out.push(null); }
    fam.skus.push(p);
  }
  for (const fam of families.values()) {
    const shown = fam.skus.find(s => s.variant.isDefault) || fam.skus[0];
    out[fam.slot] = fam.skus.length > 1 ? { ...shown, variants: fam.skus } : shown;
  }
  return out;
}

// What the seller's availability signal says, for the picker.
const AVAILABILITY_LABELS = {
  IN_STOCK: 'In stock', LOW_STOCK: 'Low stock', OUT_OF_STOCK: 'Out of stock',
  PREORDER: 'Pre-order', DISCONTINUED: 'Discontinued',
};

// A SKU's code on one variant axis (e.g. "storage" -> "256gb").
const variantCodeOf = (sku, option) => sku?.variant?.values.find(v => v.option === option)?.code;

// LocalisedText in the shown language: id is Bahasa Indonesia, en English.
const localised = (text, lang) => (lang === 'id' ? text?.id ?? text?.en : text?.en ?? text?.id) ?? '';

// One row of choices per variant axis. Picking a choice moves to the SKU
// with that choice and the current choices on the other axes; a choice with
// no such SKU is shown dashed and moves to the first SKU that has it.
// Variant picker in the usual shop style: the heading names the current
// choice ("Color: Black"); colours are picture tiles, other choices are boxes
// with that version's price under them; the selected tile has a thick blue
// border. A choice not sold with the other current choices is dimmed and
// dashed (picking it changes them); an out-of-stock version is struck through.
const PICKER_BLUE = '#38bdf8';
const isColourAxis = id => ['color', 'colour'].includes(String(id).toLowerCase());

function VariantPicker({ skus, current, onPick }) {
  const { t, lang } = useI18n();
  const groups = current.variant?.groups || [];
  return (
    <div className="space-y-4">
      {groups.map(g => {
        const choices = [];
        for (const s of skus) {
          const v = s.variant.values.find(x => x.option === g.id);
          if (v && !choices.some(c => c.code === v.code)) choices.push(v);
        }
        const currentValue = current.variant.values.find(x => x.option === g.id);
        const pictures = isColourAxis(g.id);
        return (
          <div key={g.id}>
            <p className="text-sm text-slate-400 mb-2">
              {localised(g.name, lang) || g.id}:{' '}
              <span className="font-semibold text-white">{currentValue ? (localised(currentValue.value, lang) || currentValue.code) : ''}</span>
            </p>
            <div className="flex flex-wrap gap-2.5">
              {choices.map(c => {
                const exact = skus.find(s => variantCodeOf(s, g.id) === c.code &&
                  groups.every(h => h.id === g.id || variantCodeOf(s, h.id) === variantCodeOf(current, h.id)));
                const target = exact || skus.find(s => variantCodeOf(s, g.id) === c.code);
                const selected = variantCodeOf(current, g.id) === c.code;
                const soldOut = ['OUT_OF_STOCK', 'DISCONTINUED'].includes(target?.availability);
                const label = localised(c.value, lang) || c.code;
                const style = selected
                  ? { border: `2px solid ${PICKER_BLUE}`, background: 'rgba(56,189,248,0.10)', boxShadow: '0 0 0 1px rgba(56,189,248,0.35)' }
                  : { border: `1px ${exact ? 'solid' : 'dashed'} rgba(255,255,255,${exact ? 0.22 : 0.12})`, background: 'rgba(255,255,255,0.03)' };
                return (
                  <button key={c.code} type="button" onClick={() => target && onPick(target)} aria-pressed={selected}
                    title={exact ? undefined : t('Not sold with your other choices; picking it changes them')}
                    style={style}
                    className={`rounded-lg text-left transition-colors hover:bg-white/[0.07] ${exact || selected ? '' : 'opacity-60'}`}>
                    {pictures ? (
                      <span className="flex flex-col items-center gap-1 p-1.5 w-20">
                        <img src={target?.images?.[0]} alt="" className="w-16 h-16 rounded-md object-cover bg-slate-800" />
                        <span className={`text-xs leading-tight text-center ${selected ? 'text-white font-semibold' : 'text-slate-300'} ${soldOut ? 'line-through' : ''}`}>{label}</span>
                      </span>
                    ) : (
                      <span className="flex flex-col px-3.5 py-2 min-w-[96px]">
                        <span className={`text-sm ${selected ? 'text-white font-semibold' : 'text-slate-200'} ${soldOut ? 'line-through' : ''}`}>{label}</span>
                        {target && (
                          <span className={`text-[11px] mt-0.5 ${soldOut ? 'text-rose-400' : 'text-slate-400'}`}>
                            {soldOut ? t('Out of stock') : fmt(target.price, target.currency)}
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Parse the on_select contract from status polling to get the BPP-confirmed quote
// The seller prices each item with its own tax line ("PPN 12%" per product).
// Show tax once: lines with the same title are added up and listed after the
// items. Different rates (PPN 11% / 12%) stay separate lines.
function combineTax(breakup) {
  const items = [], taxes = new Map();
  for (const b of breakup || []) {
    if (b.type !== 'TAX') { items.push(b); continue; }
    const t = taxes.get(b.title);
    if (t) t.amount = Math.round((t.amount + Number(b.amount || 0)) * 100) / 100;
    else taxes.set(b.title, { ...b, amount: Number(b.amount || 0) });
  }
  return [...items, ...taxes.values()];
}

// React keys for rows that carry no id of their own: built from the row's
// fields, with a #n suffix on repeats so identical rows still differ.
// Returns [key, row] pairs.
function keyedRows(rows, keyOf) {
  const seen = new Map();
  return rows.map(row => {
    const base = String(keyOf(row));
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return [n ? `${base}#${n}` : base, row];
  });
}
const lineKey = b => `${b.type}|${b.title}|${b.amount}`;

function parseOnSelectContract(contract) {
  if (!contract) return null;
  const consideration = contract.consideration?.[0] ?? contract.considerations?.[0];
  const commitment = contract.commitments?.[0];
  const ca = consideration?.considerationAttributes || {};
  const pol = commitment?.offer?.offerAttributes?.policies || {};
  return {
    total: ca.totalAmount,
    currency: ca.currency || 'IDR',
    breakup: combineTax(ca.breakup),
    finderFee: ca.buyerFinderFee?.feeAmount ?? null,
    paymentMethods: ca.paymentMethods || [],
    codAvailable: commitment?.offer?.offerAttributes?.paymentConstraints?.codAvailable,
    seller: commitment?.offer?.provider?.descriptor?.name,
    offerName: commitment?.offer?.descriptor?.name,
    returnPolicy: pol.returns,
    cancelPolicy: pol.cancellation,
    // The seller marks an item it no longer has as CLOSED and leaves it out
    // of the price; with nothing priced there is no consideration at all.
    unavailable: (contract.commitments || [])
      .filter(c => (c.status?.descriptor?.code || c.status?.code) === 'CLOSED')
      .map(c => ({
        ids: (c.resources || []).map(r => r.id),
        name: c.resources?.[0]?.descriptor?.name || c.offer?.descriptor?.name || c.resources?.[0]?.id || c.offer?.id,
      })),
    unpriced: !consideration,
    // Coupons the seller applied (IONTradeConsideration appliedVouchers),
    // and the coupons asked for (a line ordered with a VOUCHER offer) that it
    // did not apply -- the quote is then without them.
    appliedVouchers: ca.appliedVouchers || [],
    couponsNotApplied: (contract.commitments || [])
      .filter(c => (c.status?.descriptor?.code || c.status?.code) !== 'CLOSED')
      .map(c => promotionOf(c.offer))
      .filter((p, i, all) => p?.code && all.findIndex(q => q?.code === p.code) === i
        && !(ca.appliedVouchers || []).some(v => v.code === p.code)),
  };
}

// Shown with a quote when a coupon the buyer chose was not applied by the
// seller (e.g. the order is below its minimum), with the coupon's terms.
function CouponNotAppliedNote({ quote }) {
  const { t } = useI18n();
  const missing = quote?.couponsNotApplied || [];
  if (!missing.length) return null;
  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 space-y-1">
      {missing.map(p => {
        const { conditions } = promotionTerms(p, quote.currency, t);
        return (
          <p key={p.code} className="text-xs text-amber-300">
            {t('Coupon {code} was not applied by the seller; the total is without it.', { code: p.code })}
            {conditions.length > 0 && <span className="block text-[11px] text-amber-400/80">{t('Coupon terms: {terms}', { terms: conditions.join(' · ') })}</span>}
          </p>
        );
      })}
    </div>
  );
}

// An order can't go ahead when any item is unavailable or nothing is priced.
const quoteBlocked = q => !!q && (q.unavailable.length > 0 || q.unpriced);

/* ─────────────────────────── UnavailablePanel ───────────────────────────── */
// Shown instead of the quote when the seller can't supply the order. The
// seller doesn't name an item it no longer has, so nameOf (from the cart or
// the product shown) supplies the name the buyer knows it by.
function UnavailablePanel({ quote, onRemove, nameOf = () => null }) {
  const { t } = useI18n();
  const names = quote.unavailable.map(u => u.ids.map(nameOf).find(Boolean) || u.name).filter(Boolean);
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
      className="rounded-xl border border-rose-500/25 bg-rose-500/5 px-4 py-3 space-y-2" data-tour="unavailable">
      <p className="flex items-center gap-2 text-sm font-semibold text-rose-300">
        <AlertCircle className="w-4 h-4 shrink-0" /> {t('No longer available')}
      </p>
      <p className="text-xs text-slate-300">
        {names.length > 0
          ? t('The seller no longer has: {items}.', { items: names.join(', ') })
          : t('The seller could not price this order.')}
      </p>
      <p className="text-xs text-slate-500">{t('Remove it from your cart and try again, or choose another product.')}</p>
      {onRemove && (
        <button onClick={() => onRemove(quote.unavailable.flatMap(u => u.ids))}
          className="w-full mt-1 py-2.5 rounded-xl text-xs font-semibold bg-rose-500/15 text-rose-200 border border-rose-500/30 hover:bg-rose-500/25 transition-all">
          {t('Remove unavailable items')}
        </button>
      )}
    </motion.div>
  );
}

const fmt = (amount, currency = 'IDR') => {
  if (!amount && amount !== 0) return '—';
  const sym = currency === 'IDR' ? 'Rp' : '₹';
  return `${sym}${Number(amount).toLocaleString(localeNow())}`;
};

// An offer's end date ("12 Oct 2026" / "12 Okt 2026").
const fmtDay = iso => (iso ? new Date(iso).toLocaleDateString(localeNow(), { day: 'numeric', month: 'short', year: 'numeric' }) : '');

// "1 item" / "3 items".
const itemCount = (t, n) => (n === 1 ? t('1 item') : t('{count} items', { count: n }));

// "P7D" → "7" for day-based ISO-8601 windows; anything else as given.
const isoDays = w => (w || '').replace(/^P(\d+)D$/, '$1');

const FALLBACK_IMG = 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=600&auto=format&fit=crop&q=70';

/* ─────────────────────────── Product gallery ────────────────────────────── */
// The product's photos in ProductModal: the current one fills the hero, with
// arrows, a counter and dots when there is more than one. index/onIndex are
// held by the modal so GalleryThumbs below stays in step.
function GalleryHero({ images, index, onIndex, alt }) {
  const { t } = useI18n();
  const n = images.length;
  const go = d => e => { e.stopPropagation(); onIndex((index + d + n) % n); };
  return (
    <>
      <img key={images[index]} src={images[index]} alt={alt}
        className="w-full h-full object-cover opacity-90"
        onError={e => { e.target.src = FALLBACK_IMG; }} />
      {n > 1 && (
        <>
          {/* Colours sit on the inner span: index.css's global
              `button { background: none }` is unlayered, so it beats
              Tailwind's bg-* utilities on a <button> itself. */}
          <button onClick={go(-1)} aria-label={t('Previous photo')}
            className="group/nav absolute left-2 top-1/2 -translate-y-1/2 z-10">
            <span className="w-8 h-8 flex items-center justify-center rounded-full bg-black/50 backdrop-blur text-white group-hover/nav:bg-black/70 transition-colors">
              <ChevronLeft className="w-4 h-4" />
            </span>
          </button>
          <button onClick={go(1)} aria-label={t('Next photo')}
            className="group/nav absolute right-2 top-1/2 -translate-y-1/2 z-10">
            <span className="w-8 h-8 flex items-center justify-center rounded-full bg-black/50 backdrop-blur text-white group-hover/nav:bg-black/70 transition-colors">
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>
          <span className="absolute top-3 left-3 z-10 text-[10px] font-semibold text-white bg-black/50 backdrop-blur px-2 py-0.5 rounded-full">
            {index + 1} / {n}
          </span>
          <div className="absolute bottom-4 right-4 z-10 flex gap-1.5">
            {images.map((src, i) => (
              <button key={src} onClick={e => { e.stopPropagation(); onIndex(i); }}
                aria-label={t('Photo {n}', { n: i + 1 })} className="group/dot py-1">
                <span className={`block h-1.5 rounded-full transition-all ${i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/50 group-hover/dot:bg-white/80'}`} />
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

// Clickable thumbnails under the hero -- only when there is more than one.
function GalleryThumbs({ images, index, onIndex, alt }) {
  if (images.length < 2) return null;
  return (
    <div className="flex gap-2 overflow-x-auto pb-1">
      {images.map((src, i) => (
        <button key={src} onClick={() => onIndex(i)} className="shrink-0">
          {/* Border on the inner span, not the <button>: see GalleryHero. */}
          <span className={`block w-14 h-14 rounded-lg overflow-hidden border-2 transition-all ${i === index ? 'border-emerald-400' : 'border-transparent opacity-60 hover:opacity-100'}`}>
            <img src={src} alt={`${alt} ${i + 1}`} className="w-full h-full object-cover"
              onError={e => { e.target.src = FALLBACK_IMG; }} />
          </span>
        </button>
      ))}
    </div>
  );
}

/* ─────────────────────────── SkeletonCard ───────────────────────────────── */
function SkeletonCard() {
  return (
    <div className="glass rounded-2xl overflow-hidden">
      <div className="skeleton h-44 w-full" />
      <div className="p-4 space-y-2.5">
        <div className="skeleton h-3 w-1/3" />
        <div className="skeleton h-4 w-4/5" />
        <div className="skeleton h-3 w-2/3" />
        <div className="flex justify-between items-center pt-2">
          <div className="skeleton h-6 w-16" />
          <div className="skeleton h-9 w-20 rounded-xl" />
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────── FinderFeeRow ───────────────────────────────── */
// The buyer finder fee on an order: what the seller pays this app. It is not
// part of the buyer's total.
function FinderFeeRow({ amount, currency, className = 'text-xs' }) {
  const { t } = useI18n();
  if (amount == null) return null;
  return (
    <div className={`flex justify-between ${className} text-slate-500`} title={t('Paid by the seller to this app; not added to your total')}>
      <span className="flex items-center gap-1"><HandCoins className="w-3 h-3" /> {t('Buyer finder fee (paid by seller)')}</span>
      <span>{fmt(amount, currency)}</span>
    </div>
  );
}

// The offer's buyer finder fee terms, e.g. "3% of item total".
function finderFeeTerms(fee, currency, t) {
  if (fee.feeType === 'PERCENT') {
    return fee.appliesTo === 'ORDER_TOTAL'
      ? t('{pct}% of order total', { pct: fee.feeValue })
      : t('{pct}% of item total', { pct: fee.feeValue });
  }
  return t('{amount} per unit', { amount: fmt(fee.feeValue, currency) });
}

/* ─────────────────────────── OfferInfoPanel ─────────────────────────────── */
// Shows catalog offer details: price breakdown, seller, policies, serviceability
function OfferInfoPanel({ product }) {
  const { breakup, currency, price, sellerName, sellerAddress,
    returnPolicy, cancelPolicy, codAvailable,
    deliveryRange, deliveryHours, offerName, offerValidity, deliveryFee, finderFee } = product;
  const { t } = useI18n();

  const shortAddr = sellerAddress
    ? [sellerAddress.streetAddress, sellerAddress.addressLocality, sellerAddress.addressRegion].filter(Boolean).join(', ')
    : '';

  return (
    <div className="space-y-3">
      {/* Price section */}
      <div className="rounded-xl border border-white/10 bg-white/[0.03] overflow-hidden">
        <div className="px-4 py-2.5 bg-white/[0.04] border-b border-white/[0.07] flex items-center gap-2">
          <Receipt className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
            {offerName || t('Pricing')}
          </span>
          {offerValidity && (
            <span className="ml-auto text-[10px] text-slate-500 flex items-center gap-1">
              <Calendar className="w-3 h-3" /> {t('Valid till {date}', { date: fmtDay(offerValidity) })}
            </span>
          )}
        </div>
        <div className="px-4 py-3 space-y-1.5">
          {breakup.length > 0 ? (
            <>
              {keyedRows(breakup, lineKey).map(([key, b]) => (
                <div key={key} className="flex justify-between text-sm">
                  <span className="text-slate-400">{b.title}</span>
                  <span className={
                    b.type === 'DISCOUNT' ? 'text-emerald-400 font-medium' :
                      b.type === 'TAX' ? 'text-amber-400' : 'text-slate-200'
                  }>
                    {b.type === 'DISCOUNT' && b.amount < 0 ? '−' : ''}{fmt(Math.abs(b.amount), currency)}
                  </span>
                </div>
              ))}
              <div className="border-t border-white/10 pt-2 mt-1 flex justify-between items-center">
                <span className="text-sm font-semibold text-slate-300">{t('Total')}</span>
                <span className="text-xl font-bold text-emerald-300">{fmt(price, currency)}</span>
              </div>
            </>
          ) : (
            <div className="flex justify-between items-center">
              <span className="text-sm text-slate-400">{t('Price')}</span>
              <span className="text-xl font-bold text-emerald-300">{fmt(price, currency)}</span>
            </div>
          )}
        </div>
      </div>

      {/* The seller's delivery fee: once per order, added to the quote. */}
      {deliveryFee != null && (
        <div className="flex items-center justify-between px-4 py-2.5 rounded-xl border border-white/10 bg-white/[0.03] text-sm">
          <span className="flex items-center gap-2 text-slate-400"><Truck className="w-4 h-4" /> {t('Delivery fee (per order)')}</span>
          <span className="text-slate-200">{deliveryFee > 0 ? fmt(deliveryFee, currency) : t('Free delivery')}</span>
        </div>
      )}

      {/* The fee the seller pays this app; not charged to the buyer. */}
      {finderFee && (
        <div className="px-4 py-2.5 rounded-xl border border-white/10 bg-white/[0.03] text-sm">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-slate-400"><HandCoins className="w-4 h-4" /> {t('Buyer finder fee')}</span>
            <span className="text-slate-200">{finderFeeTerms(finderFee, currency, t)}</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">{t('Paid by the seller to this app; not added to your total')}</p>
        </div>
      )}

      {/* Seller */}
      {sellerName && (
        <div className="flex items-start gap-3 px-4 py-3 rounded-xl border border-white/10 bg-white/[0.03]">
          <Store className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
          <div>
            <p className="text-sm font-medium text-slate-200">{sellerName}</p>
            {shortAddr && <p className="text-xs text-slate-500 mt-0.5">{shortAddr}</p>}
          </div>
        </div>
      )}

      {/* Delivery & badges */}
      <div className="flex flex-wrap gap-2">
        {deliveryHours && (
          <span className="flex items-center gap-1 text-[10px] font-semibold bg-white/5 text-slate-400 border border-white/10 px-2.5 py-1 rounded-full">
            <Clock className="w-3 h-3" /> {deliveryHours}
          </span>
        )}
        {codAvailable && (
          <span className="flex items-center gap-1 text-[10px] font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20 px-2.5 py-1 rounded-full">
            <CreditCard className="w-3 h-3" /> {t('Cash on Delivery')}
          </span>
        )}
        {returnPolicy?.allowed && (
          <span className="flex items-center gap-1 text-[10px] font-semibold bg-purple-500/10 text-purple-400 border border-purple-500/20 px-2.5 py-1 rounded-full">
            <RotateCcw className="w-3 h-3" /> {t('{days}-day returns', { days: isoDays(returnPolicy.window) })}
          </span>
        )}
        {cancelPolicy?.allowed && (
          <span className="flex items-center gap-1 text-[10px] font-semibold bg-rose-500/10 text-rose-400 border border-rose-500/20 px-2.5 py-1 rounded-full">
            <X className="w-3 h-3" /> {t('Free cancellation')}
          </span>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────── ConfirmedQuotePanel ────────────────────────── */
// Shows the BPP-confirmed quote from on_select (may differ from catalog price)
function ConfirmedQuotePanel({ quote, onInit, isLoading, nameOf }) {
  const { t } = useI18n();
  if (!quote) return null;
  if (quoteBlocked(quote)) return <UnavailablePanel quote={quote} nameOf={nameOf} />;
  const { total, currency, breakup, paymentMethods, codAvailable,
    seller, returnPolicy, finderFee } = quote;
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
      className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 overflow-hidden"
    >
      <div className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500/10 border-b border-emerald-500/15">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
        <span className="text-xs font-semibold text-emerald-300 uppercase tracking-wider">{t('Confirmed Quote')}</span>
        {seller && <span className="ml-auto text-[10px] text-slate-400 flex items-center gap-1"><Store className="w-3 h-3" />{seller}</span>}
      </div>
      <div className="px-4 py-3 space-y-2">
        {breakup.length > 0 && (
          <div className="space-y-1.5">
            {keyedRows(breakup, lineKey).map(([key, b]) => (
              <div key={key} className="flex justify-between text-sm">
                <span className="text-slate-400">{b.title}</span>
                <span className={b.type === 'TAX' ? 'text-amber-400' : b.type === 'DISCOUNT' ? 'text-emerald-400' : 'text-slate-200'}>
                  {fmt(b.amount, currency)}
                </span>
              </div>
            ))}
            <div className="border-t border-white/10 pt-2 flex justify-between font-bold">
              <span className="text-slate-200">{t('Total')}</span>
              <span className="text-emerald-300 text-lg">{fmt(total, currency)}</span>
            </div>
            <FinderFeeRow amount={finderFee} currency={currency} />
            <CouponNotAppliedNote quote={quote} />
          </div>
        )}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {codAvailable && <span className="text-[10px] bg-amber-500/10 text-amber-400 border border-amber-500/20 px-2 py-0.5 rounded-full">{t('COD')}</span>}
          {paymentMethods?.map(m => <span key={m} className="text-[10px] bg-white/5 text-slate-400 border border-white/10 px-2 py-0.5 rounded-full">{m}</span>)}
          {returnPolicy?.allowed && <span className="text-[10px] bg-purple-500/10 text-purple-400 border border-purple-500/20 px-2 py-0.5 rounded-full">↩ {t('{days}-day returns', { days: isoDays(returnPolicy.window) })}</span>}
        </div>
        <button
          onClick={onInit} disabled={isLoading}
          className="w-full mt-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-lg shadow-emerald-600/30"
        >
          {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><ShieldCheck className="w-4 h-4" /><span>{t('Place Order')}</span></>}
        </button>
      </div>
    </motion.div>
  );
}

/* ─────────────────────────── PlacingStoppedNote ─────────────────────────── */
// Why placing the order stopped before confirm: the seller's final total
// (on_init) differs from the quote, or the confirm failed.
function PlacingStoppedNote({ transaction }) {
  const { t } = useI18n();
  const changed = transaction?.priceChanged;
  return (
    <div className={`flex items-start gap-2 text-sm rounded-xl px-4 py-3 border ${changed
      ? 'text-amber-200 bg-amber-500/10 border-amber-500/25' : 'text-slate-300 bg-emerald-500/5 border-emerald-500/20'}`}>
      <Info className={`w-4 h-4 shrink-0 mt-0.5 ${changed ? 'text-amber-400' : 'text-emerald-400'}`} />
      <span>{changed
        ? t('The seller updated the total from {from} to {to}. Place the order at the new total?', { from: fmtIDR(changed.from), to: fmtIDR(changed.to) })
        : t('Your order is ready. Click below to place it.')}</span>
    </div>
  );
}

/* ─────────────────────────── CheckoutErrorNote ──────────────────────────── */
// The seller answered on_select, on_init or on_confirm with an error instead
// of the outcome; the BAP's status API returns it as transaction.error.
const FAILED_STATUSES = ['QUOTE_FAILED', 'INIT_FAILED', 'CONFIRM_FAILED'];
const ADDRESS_ERROR_CODES = ['BIZ_FULFILLMENT_UNAVAILABLE', 'POL_GEO_RESTRICTED'];
function CheckoutErrorNote({ transaction }) {
  const { t } = useI18n();
  const status = transaction?.status;
  const err = transaction?.error;
  const title = status === 'QUOTE_FAILED' ? t('The seller could not quote this order')
    : status === 'CONFIRM_FAILED' ? t('The seller could not confirm this order')
      : ADDRESS_ERROR_CODES.includes(err?.code) ? t("The seller can't deliver to this address")
        : t('The seller could not accept this order');
  const hint = status === 'INIT_FAILED' ? t('Change your delivery details and place the order again.')
    : status === 'CONFIRM_FAILED' ? t('If you were charged, contact support with the transaction id.')
      : t('Try again, or choose another product.');
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} role="alert"
      className="flex items-start gap-2 text-sm rounded-xl px-4 py-3 border text-rose-200 bg-rose-500/10 border-rose-500/25">
      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
      <div className="space-y-1 min-w-0">
        <p className="font-semibold">{title}</p>
        {err?.message && <p className="text-rose-100/90">{err.message}</p>}
        {err?.cause && <p className="text-xs text-rose-300/80">{err.cause}</p>}
        <p className="text-xs text-slate-400">{hint}</p>
        {err?.code && <p className="text-[10px] font-mono text-slate-500 break-all">{err.code}</p>}
      </div>
    </motion.div>
  );
}

/* ─────────────────────────── ProductModal ───────────────────────────────── */
function ProductModal({ product: card, transaction, onClose, onSelect, onInit, onConfirm, onAddToCart, isLoading }) {
  const { t } = useI18n();
  // A variant family's card opens on its default SKU; the picker switches
  // the SKU shown (price, availability, images) and the one ordered.
  const [skuId, setSkuId] = useState(card.id);
  const product = card.variants?.find(v => v.id === skuId) || card;
  // The coupon (promotion offer) the buyer picked, if any: the product is
  // ordered with that offer.
  const [promoId, setPromoId] = useState('');
  const ordered = withPromotion(product, (product.promotions || []).find(p => p.offerId === promoId) || null);
  const soldOut = Boolean(card.variants) && ['OUT_OF_STOCK', 'DISCONTINUED'].includes(product.availability);
  const isThisProduct = transaction?.product?.id === product.id;
  const status = isThisProduct ? transaction.status : null;
  const images = product.images?.length ? product.images : [product.image];
  const [imgIdxRaw, setImgIdx] = useState(0);
  const imgIdx = imgIdxRaw < images.length ? imgIdxRaw : 0; // another product's index

  // Parse confirmed on_select contract once QUOTE_RECEIVED. After INIT_FAILED
  // the latest contract is still that quote, and the buyer places it again.
  const quoteStep = status === 'QUOTE_RECEIVED' || status === 'INIT_FAILED';
  const confirmedQuote = (quoteStep && transaction?.contract)
    ? parseOnSelectContract(
      typeof transaction.contract === 'string'
        ? JSON.parse(transaction.contract)
        : transaction.contract
    )
    : null;

  // Placing the order: init, then a DOKU Checkout redirect, then confirm
  // (server-side, once DOKU's notification confirms payment) all run in the
  // background (App). AWAITING_PAYMENT is only "placing" while actively
  // mid-redirect (transaction.placing) -- once resumed without a completed
  // payment, it falls through to the retry block below instead of a
  // permanent spinner.
  const placing = status === 'INIT_SENT' || status === 'CONFIRM_SENT' ||
    ((status === 'INIT_RECEIVED' || status === 'AWAITING_PAYMENT') && transaction?.placing) ||
    (status === 'AWAITING_PAYMENT' && transaction?.checkingPayment);
  const isPending = status === 'SELECT_SENT' || placing;

  const pendingLabel = status === 'SELECT_SENT'
    ? t('Requesting a quote from the seller…')
    : status === 'AWAITING_PAYMENT'
      ? (transaction?.checkingPayment ? t('Checking your payment…') : t('Redirecting you to payment…'))
      : t('Placing your order…');

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:p-4">
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div
        initial={{ opacity: 0, y: 60, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 40, scale: 0.97 }}
        transition={{ type: 'spring', damping: 28, stiffness: 300 }}
        className="relative w-full max-w-lg glass rounded-3xl overflow-hidden max-h-[94vh] flex flex-col"
      >
        {/* ── Hero image ─────────────────────────────────────────────── */}
        <div className="relative h-52 shrink-0 bg-slate-800/80 overflow-hidden">
          <GalleryHero images={images} index={imgIdx} onIndex={setImgIdx} alt={product.name} />
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 pointer-events-none" />
          <button onClick={onClose}
            className="absolute top-3 right-3 w-8 h-8 flex items-center justify-center rounded-full bg-black/50 backdrop-blur text-white hover:bg-black/70 transition-colors z-10">
            <X className="w-4 h-4" />
          </button>
          <div className="absolute bottom-4 left-4 right-4 flex items-end justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-widest bg-black/50 text-emerald-400 border border-emerald-500/20 px-2.5 py-1 rounded-full backdrop-blur">
              <Tag className="inline w-2.5 h-2.5 mr-1 -mt-0.5" />{product.category}
            </span>
          </div>
        </div>

        {/* ── Scrollable body ─────────────────────────────────────────── */}
        <div className="overflow-y-auto flex-grow px-5 py-4 space-y-4">

          <GalleryThumbs images={images} index={imgIdx} onIndex={setImgIdx} alt={product.name} />

          {/* Product name & description */}
          <div>
            <h2 className="text-xl leading-snug">{product.name}</h2>
            {product.shortDesc && (
              <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">{product.shortDesc}</p>
            )}
            {product.longDesc && product.longDesc !== product.shortDesc && (
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">{product.longDesc}</p>
            )}
            {product.productHighlights && (
              <div className="mt-4">
                <h3 className="text-sm font-bold text-slate-200 mb-1.5">{t('Product Highlights')}</h3>
                <div className="text-xs text-slate-400 leading-relaxed whitespace-pre-wrap">{product.productHighlights}</div>
              </div>
            )}
            {product.specifications && (
              <div className="mt-4">
                <h3 className="text-sm font-bold text-slate-200 mb-1.5">{t('Specifications')}</h3>
                <div className="text-xs text-slate-400 leading-relaxed whitespace-pre-wrap">{product.specifications}</div>
              </div>
            )}
          </div>

          {/* ── Variant picker (Release 2 variant family) ───────────── */}
          {card.variants && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
              <VariantPicker skus={card.variants} current={product} onPick={sku => setSkuId(sku.id)} />
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
                <div>
                  <p className="text-lg font-bold">{fmt(product.price, product.currency)}</p>
                  {product.availability && (
                    <p className={`text-[11px] ${soldOut ? 'text-rose-400' : product.availability === 'LOW_STOCK' ? 'text-amber-400' : 'text-emerald-400'}`}>
                      {t(AVAILABILITY_LABELS[product.availability] || product.availability)}
                    </p>
                  )}
                </div>
                {onAddToCart && (
                  <button type="button" disabled={soldOut} onClick={() => onAddToCart(ordered)}
                    className="flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-bold text-white transition-all active:scale-95 shadow disabled:opacity-40"
                    style={{ background: 'linear-gradient(135deg,#00b8e6,#1e2fa0)' }}>
                    <Plus className="w-3.5 h-3.5" /> {t('Add to cart')}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ── Offer info from catalog (always shown) ───────────────── */}
          <CouponPicker product={product} value={promoId} onChange={setPromoId} />
          <OfferInfoPanel product={ordered} />

          {/* ── Action area ─────────────────────────────────────────── */}

          {/* No transaction yet — show Select button */}
          {!status && (
            <button onClick={() => onSelect(ordered)} disabled={isLoading || soldOut}
              className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white py-3.5 rounded-2xl font-bold text-sm transition-all active:scale-[0.98] shadow-lg shadow-emerald-600/30">
              {isLoading
                ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('Getting a quote…')}</>
                : <><Zap className="w-4 h-4" /> {t('Get a Quote')}</>}
            </button>
          )}

          {/* Waiting for async response */}
          {isPending && (
            <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-white/[0.04] border border-white/10">
              <Loader2 className="w-5 h-5 text-emerald-400 animate-spin shrink-0" />
              <div>
                <p className="text-sm text-slate-300">{pendingLabel}</p>
                <p className="text-xs text-slate-500 mt-0.5">{t('Txn {id}…', { id: transaction.id.slice(0, 8) })}</p>
              </div>
            </div>
          )}

          {/* The seller answered with an error */}
          {FAILED_STATUSES.includes(status) && <CheckoutErrorNote transaction={transaction} />}
          {status === 'QUOTE_FAILED' && (
            <button onClick={() => onSelect(ordered)} disabled={isLoading}
              className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white py-3.5 rounded-2xl font-bold text-sm transition-all active:scale-[0.98] shadow-lg shadow-emerald-600/30">
              {isLoading
                ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('Getting a quote…')}</>
                : <><RefreshCw className="w-4 h-4" /> {t('Try again')}</>}
            </button>
          )}

          {/* on_select confirmed quote */}
          {quoteStep && (
            <ConfirmedQuotePanel quote={confirmedQuote} onInit={onInit} isLoading={isLoading}
              nameOf={id => (id === product.id ? product.name : null)} />
          )}

          {/* Placing stopped (the price changed, or confirm failed): the buyer confirms */}
          {status === 'INIT_RECEIVED' && !placing && (
            <div className="space-y-3">
              <PlacingStoppedNote transaction={transaction} />
              <button onClick={onConfirm} disabled={isLoading}
                className="w-full flex items-center justify-center gap-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-white py-3.5 rounded-2xl font-bold text-sm transition-all active:scale-[0.98] shadow-lg shadow-amber-500/30">
                {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><ShieldCheck className="w-4 h-4" />{t('Pay & Place Order')}</>}
              </button>
            </div>
          )}

          {/* Returned from DOKU without finishing payment (or a prior
              attempt's session was abandoned/expired): let the buyer retry */}
          {status === 'AWAITING_PAYMENT' && !placing && (
            <div className="space-y-3">
              <div className="flex items-start gap-2 text-sm rounded-xl px-4 py-3 border text-amber-200 bg-amber-500/10 border-amber-500/25">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                <span>{t('A payment was started for this order but never finished. Try again to pay and confirm it.')}</span>
              </div>
              <button onClick={onConfirm} disabled={isLoading}
                className="w-full flex items-center justify-center gap-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-white py-3.5 rounded-2xl font-bold text-sm transition-all active:scale-[0.98] shadow-lg shadow-amber-500/30">
                {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><ShieldCheck className="w-4 h-4" />{t('Pay & Place Order')}</>}
              </button>
            </div>
          )}

          {/* Confirmed */}
          {status === 'CONFIRMED' && (
            <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
              className="flex flex-col items-center gap-2 py-4">
              <div className="w-16 h-16 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8 text-emerald-400" />
              </div>
              <p className="font-bold text-emerald-300 text-lg">{t('Order Confirmed!')}</p>
              <p className="text-sm text-slate-400 text-center">{t('Your order has been placed on the ION network.')}</p>
              <div className="w-full mt-2 text-left"><LiveOrderItems txnId={transaction.id} /></div>
              <button onClick={onClose} className="mt-1 text-sm text-slate-400 hover:text-white transition-colors underline underline-offset-4">
                {t('Continue Shopping')}
              </button>
            </motion.div>
          )}
        </div>
      </motion.div>
    </div>
  );
}

/* ─────────────────────────── CheckoutFlow ──────────────────────────────── */
// Multi-step checkout inside the cart drawer:
//   SELECT_SENT → polling → QUOTE_RECEIVED → billing form → INIT_SENT → polling → INIT_RECEIVED → CONFIRM_SENT → CONFIRMED
function StarRating({ value, onChange }) {
  const [hover, setHover] = useState(0);
  return (
    <div className="flex gap-1">
      {[1, 2, 3, 4, 5].map(n => (
        <button key={n}
          onClick={() => onChange(n)}
          onMouseEnter={() => setHover(n)}
          onMouseLeave={() => setHover(0)}
          className="transition-transform hover:scale-110">
          <Star className={`w-6 h-6 ${n <= (hover || value) ? 'text-amber-400 fill-amber-400' : 'text-slate-600'}`} />
        </button>
      ))}
    </div>
  );
}

function CheckoutFlow({ cart, cartTotal, transaction, billing, setBilling, isLoading, onInit, onConfirm, onDone, onStatusChange, onRate, onSupport, onRequestStatus, onRemoveItems }) {
  const { t } = useI18n();
  const [ratingValue, setRatingValue] = useState(0);
  const [ratingFeedback, setRatingFeedback] = useState('');
  const [showRatingForm, setShowRatingForm] = useState(false);
  const [showSupportForm, setShowSupportForm] = useState(false);
  const [supportDesc, setSupportDesc] = useState('');
  const status = transaction?.status;

  // Parse BPP-confirmed quote from on_select. After INIT_FAILED the latest
  // contract is still that quote: the buyer fixes the details and places it
  // again from the same form.
  const quoteStep = status === 'QUOTE_RECEIVED' || status === 'INIT_FAILED';
  const confirmedQuote = (quoteStep && transaction?.contract)
    ? parseOnSelectContract(
      typeof transaction.contract === 'string'
        ? JSON.parse(transaction.contract)
        : transaction.contract
    )
    : null;

  const currency = confirmedQuote?.currency || 'IDR';
  const blocked = quoteBlocked(confirmedQuote);

  /* ── Stepper ───────────────────────────────────────────────────────── */
  // Placing the order (init, then confirm) runs in the background from
  // Billing; it stops at INIT_RECEIVED only when the buyer must confirm.
  const STEPS = [t('Quote'), t('Billing'), t('Done')];
  const stepIndex = {
    SELECT_SENT: 0,
    QUOTE_FAILED: 0,
    QUOTE_RECEIVED: 1,
    INIT_FAILED: 1,
    INIT_SENT: 1,
    INIT_RECEIVED: 1,
    AWAITING_PAYMENT: 1,
    CONFIRM_SENT: 1,
    CONFIRM_FAILED: 1,
    CONFIRMED: 2,
    STATUS_SENT: 2,
    CANCEL_SENT: 2,
    CANCELLED: 2,
    RATE_SENT: 2,
    SUPPORT_SENT: 2,
  }[status] ?? 0;
  const placing = status === 'INIT_SENT' || status === 'CONFIRM_SENT' ||
    ((status === 'INIT_RECEIVED' || status === 'AWAITING_PAYMENT') && transaction?.placing) ||
    (status === 'AWAITING_PAYMENT' && transaction?.checkingPayment);

  return (
    <div className="flex flex-col flex-grow overflow-hidden">

      {/* Stepper */}
      <div className="px-5 pt-4 pb-3 shrink-0" data-tour="checkout-stepper">
        <div className="relative flex items-center justify-between">
          <div className="absolute inset-x-0 top-3 h-px bg-white/10" />
          <div className="absolute left-0 top-3 h-px bg-emerald-400 transition-all duration-700"
            style={{ width: `${(stepIndex / (STEPS.length - 1)) * 100}%` }} />
          {STEPS.map((label, i) => (
            <div key={label} className="relative flex flex-col items-center gap-1.5 z-10">
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold transition-all duration-500 ${i < stepIndex ? 'bg-emerald-400 text-slate-900' :
                i === stepIndex ? 'bg-emerald-400 text-slate-900 ring-4 ring-emerald-400/20' :
                  'bg-slate-700 text-slate-400'}`}>
                {i < stepIndex ? <CheckCircle2 className="w-3.5 h-3.5" /> : i + 1}
              </div>
              <span className={`text-[10px] font-medium whitespace-nowrap ${i <= stepIndex ? 'text-emerald-400' : 'text-slate-500'}`}>{label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Scrollable content */}
      <div className="flex-grow overflow-y-auto px-5 py-3 space-y-4">

        {/* Cart items summary (always shown, compact) */}
        <div className="rounded-xl border border-white/10 bg-white/[0.03] overflow-hidden">
          <div className="px-4 py-2.5 bg-white/[0.04] border-b border-white/[0.07] flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{t('Order Summary')}</span>
            <span className="text-xs text-slate-400">{itemCount(t, cart.reduce((s, i) => s + i.qty, 0))}</span>
          </div>
          <div className="px-4 py-2 space-y-1.5">
            {cart.map(item => (
              <div key={item.id} className="flex items-center gap-2 py-1">
                <div className="w-8 h-8 rounded-md overflow-hidden shrink-0 bg-slate-800">
                  <img src={item.image} alt={item.name} className="w-full h-full object-cover"
                    onError={e => { e.target.src = FALLBACK_IMG; }} />
                </div>
                <span className="flex-grow text-xs text-slate-300 truncate">{item.name}</span>
                <span className="text-xs font-semibold text-slate-200 shrink-0">×{item.qty}</span>
                <span className="text-xs font-bold shrink-0">{fmt(item.price * item.qty, item.currency)}</span>
              </div>
            ))}
            <div className="border-t border-white/10 pt-2 flex justify-between items-center">
              <span className="text-xs text-slate-400">{t('Estimated Total')}</span>
              <span className="text-base font-bold text-emerald-300">{fmt(cartTotal, 'IDR')}</span>
            </div>
          </div>
        </div>

        {/* ── The seller answered with an error ─────────────────────── */}
        {FAILED_STATUSES.includes(status) && (
          <div className="space-y-3">
            <CheckoutErrorNote transaction={transaction} />
            {status !== 'INIT_FAILED' && (
              <button onClick={onDone}
                className="w-full bg-slate-700 hover:bg-slate-600 text-white py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all">
                <Sparkles className="w-4 h-4" /> {t('Back to Shopping')}
              </button>
            )}
          </div>
        )}

        {/* ── Step: Waiting for on_select ─────────────────────────────── */}
        {status === 'SELECT_SENT' && (
          <div className="flex flex-col items-center gap-3 py-8">
            <div className="relative w-12 h-12">
              <div className="absolute inset-0 rounded-full border-2 border-emerald-500/20 border-t-emerald-400 animate-spin" />
              <Sparkles className="absolute inset-0 m-auto w-5 h-5 text-emerald-400" />
            </div>
            <p className="text-sm text-slate-300">{t('Getting a quote from the network…')}</p>
            <p className="text-xs text-slate-500">{t('Txn {id}…', { id: transaction.id.slice(0, 8) })}</p>
          </div>
        )}

        {/* ── Step: Quote received, but the seller can't supply it ────── */}
        {quoteStep && blocked && (
          <UnavailablePanel quote={confirmedQuote} onRemove={onRemoveItems}
            nameOf={id => cart.find(i => i.id === id)?.name} />
        )}

        {/* ── Step: Quote received → show BPP quote + billing form ────── */}
        {quoteStep && !blocked && (
          <div className="space-y-4">
            {/* BPP confirmed quote */}
            {confirmedQuote && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 overflow-hidden">
                <div className="px-4 py-2.5 bg-emerald-500/10 border-b border-emerald-500/15 flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-xs font-semibold text-emerald-300 uppercase tracking-wider">{t('Quote Confirmed by Seller')}</span>
                  {confirmedQuote.seller && (
                    <span className="ml-auto text-[10px] text-slate-400 flex items-center gap-1">
                      <Store className="w-3 h-3" />{confirmedQuote.seller}
                    </span>
                  )}
                </div>
                <div className="px-4 py-3 space-y-1.5">
                  {keyedRows(confirmedQuote.breakup, lineKey).map(([key, b]) => (
                    <div key={key} className="flex justify-between text-sm">
                      <span className="text-slate-400">{b.title}</span>
                      <span className={b.type === 'DISCOUNT' ? 'text-emerald-400' : b.type === 'TAX' ? 'text-amber-400' : 'text-slate-200'}>
                        {fmt(b.amount, currency)}
                      </span>
                    </div>
                  ))}
                  {confirmedQuote.total && (
                    <div className="border-t border-white/10 pt-2 flex justify-between font-bold">
                      <span className="text-slate-200">{t('Total')}</span>
                      <span className="text-emerald-300 text-lg">{fmt(confirmedQuote.total, currency)}</span>
                    </div>
                  )}
                  <FinderFeeRow amount={confirmedQuote.finderFee} currency={currency} />
                  <CouponNotAppliedNote quote={confirmedQuote} />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {confirmedQuote.codAvailable && (
                      <span className="text-[10px] bg-amber-500/10 text-amber-400 border border-amber-500/20 px-2 py-0.5 rounded-full flex items-center gap-1">
                        <Banknote className="w-2.5 h-2.5" /> {t('COD available')}
                      </span>
                    )}
                    {confirmedQuote.returnPolicy?.allowed && (
                      <span className="text-[10px] bg-purple-500/10 text-purple-400 border border-purple-500/20 px-2 py-0.5 rounded-full">
                        ↩ {t('{days}-day returns', { days: isoDays(confirmedQuote.returnPolicy.window) })}
                      </span>
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {/* Billing form */}
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
              className="rounded-xl border border-white/10 bg-white/[0.03] overflow-hidden">
              <div className="px-4 py-2.5 bg-white/[0.04] border-b border-white/[0.07] flex items-center gap-2">
                <User className="w-3.5 h-3.5 text-slate-400" />
                <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex-1">{t('Billing Details')}</span>
                <button
                  type="button" data-tour="billing-autofill"
                  onClick={() => {
                    const profile = BILLING_PROFILES[_billingIdx % BILLING_PROFILES.length];
                    _billingIdx++;
                    setBilling(profile);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-purple-500/30 text-purple-400 hover:bg-purple-500/10 transition-colors"
                >
                  <Wand2 className="w-3 h-3" /> {t('Auto-fill')}
                </button>
              </div>
              <div className="px-4 py-3 space-y-3">
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
                  <input
                    type="text" placeholder={t('Full name')}
                    value={billing.name}
                    onChange={e => setBilling(p => ({ ...p, name: e.target.value }))}
                    className="w-full bg-slate-900 border border-white/10 rounded-lg pl-9 pr-3 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500/40 transition-colors"
                  />
                </div>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
                  <input
                    type="tel" placeholder={t('Phone number')}
                    value={billing.phone}
                    onChange={e => setBilling(p => ({ ...p, phone: e.target.value }))}
                    className="w-full bg-slate-900 border border-white/10 rounded-lg pl-9 pr-3 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500/40 transition-colors"
                  />
                </div>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
                  <input
                    type="email" placeholder={t('Email address')}
                    value={billing.email}
                    onChange={e => setBilling(p => ({ ...p, email: e.target.value }))}
                    className="w-full bg-slate-900 border border-white/10 rounded-lg pl-9 pr-3 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500/40 transition-colors"
                  />
                </div>
                <DeliveryAddressFields billing={billing} setBilling={setBilling} />
              </div>
            </motion.div>
          </div>
        )}

        {/* ── Step: Waiting for on_init ──────────────────────────────── */}
        {placing && (
          <div className="flex flex-col items-center gap-3 py-8">
            <div className="relative w-12 h-12">
              <div className="absolute inset-0 rounded-full border-2 border-emerald-500/20 border-t-emerald-400 animate-spin" />
              <ShieldCheck className="absolute inset-0 m-auto w-5 h-5 text-emerald-400" />
            </div>
            <p className="text-sm text-slate-300">
              {status === 'AWAITING_PAYMENT'
                ? (transaction?.checkingPayment ? t('Checking your payment…') : t('Redirecting you to payment…'))
                : t('Placing your order…')}
            </p>
          </div>
        )}

        {/* ── Step: Init received → ready to confirm ─────────────────── */}
        {status === 'INIT_RECEIVED' && !placing && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
            className="space-y-2">
            <PlacingStoppedNote transaction={transaction} />
            <div className="pt-1 text-xs text-slate-500 space-y-1">
              <p><span className="text-slate-400">{t('Name:')}</span> {billing.name || t('Customer')}</p>
              <p><span className="text-slate-400">{t('Phone:')}</span> {billing.phone || '—'}</p>
              {billing.email && <p><span className="text-slate-400">{t('Email:')}</span> {billing.email}</p>}
              <p><span className="text-slate-400">{t('Address:')}</span> {formatBillingAddress(billing) || '—'}</p>
            </div>
          </motion.div>
        )}

        {/* ── Step: Awaiting payment, but not actively redirecting ──────
             (returned from DOKU without finishing payment, or a prior
             attempt's DOKU session was abandoned/expired) ───────────── */}
        {status === 'AWAITING_PAYMENT' && !placing && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
            className="space-y-2">
            <div className="flex items-start gap-2 text-sm rounded-xl px-4 py-3 border text-amber-200 bg-amber-500/10 border-amber-500/25">
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>{t('A payment was started for this order but never finished. Try again to pay and confirm it.')}</span>
            </div>
          </motion.div>
        )}


        {/* ── Step: Status requested ─────────────────────────────────── */}
        {status === 'STATUS_SENT' && (
          <div className="flex flex-col items-center gap-3 py-4">
            <div className="relative w-12 h-12">
              <div className="absolute inset-0 rounded-full border-2 border-blue-500/20 border-t-blue-400 animate-spin" />
              <RefreshCw className="absolute inset-0 m-auto w-5 h-5 text-blue-400" />
            </div>
            <p className="text-sm text-slate-300">{t('Fetching the latest order status…')}</p>
          </div>
        )}

        {/* ── Step: Confirmed — Order Detail card ─────────────────── */}
        {status === 'CONFIRMED' && (
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
            className="space-y-4">
            {/* Success banner */}
            <div className="flex flex-col items-center gap-2 py-4 text-center" data-tour="order-placed">
              <div className="w-16 h-16 rounded-full bg-emerald-500/15 border-2 border-emerald-500/40 flex items-center justify-center">
                <CheckCircle2 className="w-9 h-9 text-emerald-400" />
              </div>
              <p className="font-bold text-emerald-300 text-xl">{t('Order Placed!')}</p>
              <p className="text-xs text-slate-400">{t('Confirmed on the ION network')}</p>
            </div>

            {/* Order info */}
            <div className="text-xs text-slate-500 bg-white/[0.03] border border-white/[0.06] rounded-lg px-4 py-2.5 space-y-1">
              <p><span className="text-slate-400">{t('Order ID:')}</span> <span className="font-mono text-slate-300 break-all">{transaction.id}</span></p>
              {billing.name && <p><span className="text-slate-400">{t('Ordered by:')}</span> {billing.name}</p>}
              {billing.phone && <p><span className="text-slate-400">{t('Phone:')}</span> {billing.phone}</p>}
            </div>

            {/* Items — cancel one item, some quantity, or the whole order */}
            <LiveOrderItems txnId={transaction.id} onStatus={onStatusChange} />

            {/* Action buttons */}
            <div className="space-y-4" data-tour="order-actions">
              <button onClick={onRequestStatus}
                className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-semibold bg-blue-500/10 text-blue-300 border border-blue-500/20 hover:bg-blue-500/20 transition-all">
                <RefreshCw className="w-3.5 h-3.5" /> {t('Refresh Status')}
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button onClick={() => { setShowRatingForm(v => !v); setShowSupportForm(false); }}
                  className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/20 hover:bg-amber-500/20 transition-all">
                  <Star className="w-3.5 h-3.5" /> {t('Rate Order')}
                </button>
                <button onClick={() => { setShowSupportForm(v => !v); setShowRatingForm(false); }}
                  className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-semibold bg-purple-500/10 text-purple-300 border border-purple-500/20 hover:bg-purple-500/20 transition-all">
                  <MessageSquare className="w-3.5 h-3.5" /> {t('Get Support')}
                </button>
              </div>
            </div>

            {/* Inline rating form */}
            <AnimatePresence>
              {showRatingForm && !transaction.rated && (
                <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                  className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3 space-y-3">
                  <p className="text-xs font-semibold text-amber-300">{t('How was your experience?')}</p>
                  <StarRating value={ratingValue} onChange={setRatingValue} />
                  <textarea
                    value={ratingFeedback} onChange={e => setRatingFeedback(e.target.value)}
                    placeholder={t('Optional feedback…')}
                    rows={2}
                    className="w-full bg-slate-900 border border-white/10 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none resize-none"
                  />
                  <button
                    disabled={!ratingValue || isLoading}
                    onClick={() => { onRate(ratingValue, ratingFeedback); setShowRatingForm(false); }}
                    className="w-full py-2 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-white disabled:opacity-50 flex items-center justify-center gap-2 transition-all">
                    {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><ThumbsUp className="w-3.5 h-3.5" /> {t('Submit Rating')}</>}
                  </button>
                </motion.div>
              )}
              {transaction.rated && (
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-2.5 text-xs text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {t('Rated {n}/5 — thank you!', { n: transaction.rated })}
                </div>
              )}
            </AnimatePresence>

            {/* Inline support form */}
            <AnimatePresence>
              {showSupportForm && (
                <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                  className="rounded-xl border border-purple-500/20 bg-purple-500/5 px-4 py-3 space-y-3">
                  <p className="text-xs font-semibold text-purple-300">{t('Describe your issue')}</p>
                  <textarea
                    value={supportDesc} onChange={e => setSupportDesc(e.target.value)}
                    placeholder={t('What do you need help with?')}
                    rows={3}
                    className="w-full bg-slate-900 border border-white/10 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none resize-none"
                  />
                  <button
                    disabled={!supportDesc.trim() || isLoading}
                    onClick={() => { onSupport(supportDesc); setSupportDesc(''); setShowSupportForm(false); }}
                    className="w-full py-2 rounded-lg text-xs font-bold bg-purple-600 hover:bg-purple-500 text-white disabled:opacity-50 flex items-center justify-center gap-2 transition-all">
                    {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><MessageSquare className="w-3.5 h-3.5" /> {t('Submit Request')}</>}
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            <button onClick={onDone} data-tour="continue"
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all shadow-lg shadow-emerald-600/30">
              <Sparkles className="w-4 h-4" /> {t('Continue Shopping')}
            </button>
          </motion.div>
        )}

        {/* ── Step: Cancel sent / Cancelled ──────────────────────────── */}
        {(status === 'CANCEL_SENT' || status === 'CANCELLED') && (
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
            className="flex flex-col items-center gap-3 py-6 text-center">
            <div className="w-16 h-16 rounded-full bg-rose-500/15 border-2 border-rose-500/40 flex items-center justify-center">
              {status === 'CANCEL_SENT'
                ? <Loader2 className="w-9 h-9 text-rose-400 animate-spin" />
                : <Ban className="w-9 h-9 text-rose-400" />}
            </div>
            <p className="font-bold text-rose-300 text-lg">
              {status === 'CANCEL_SENT' ? t('Cancelling…') : t('Order Cancelled')}
            </p>
            <p className="text-xs text-slate-400">
              {status === 'CANCEL_SENT' ? t('Waiting for the seller to confirm the cancellation.') : t('Your order has been cancelled.')}
            </p>
            {status === 'CANCELLED' && (
              <button onClick={onDone}
                className="w-full mt-2 bg-slate-700 hover:bg-slate-600 text-white py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all">
                <Sparkles className="w-4 h-4" /> {t('Back to Shopping')}
              </button>
            )}
          </motion.div>
        )}
      </div>

      {/* ── Sticky action footer ────────────────────────────────────── */}
      {((quoteStep && !blocked) || (status === 'INIT_RECEIVED' && !placing) || (status === 'AWAITING_PAYMENT' && !placing)) && (
        <div className="px-5 py-4 border-t border-white/[0.07] shrink-0">
          {quoteStep && (
            <button onClick={onInit} disabled={isLoading} data-tour="init"
              className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-lg shadow-emerald-600/30">
              {isLoading
                ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('Placing your order…')}</>
                : <><ShieldCheck className="w-4 h-4" /> {t('Place Order')}</>}
            </button>
          )}
          {status === 'INIT_RECEIVED' && (
            <button onClick={onConfirm} disabled={isLoading} data-tour="confirm"
              className="w-full bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-white py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-lg shadow-amber-500/30">
              {isLoading
                ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('Confirming…')}</>
                : <><ShieldCheck className="w-4 h-4" /> {t('Pay & Place Order')}</>}
            </button>
          )}
          {status === 'AWAITING_PAYMENT' && (
            <button onClick={onConfirm} disabled={isLoading}
              className="w-full bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-white py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-lg shadow-amber-500/30">
              {isLoading
                ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('Redirecting…')}</>
                : <><ShieldCheck className="w-4 h-4" /> {t('Pay & Place Order')}</>}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ─────────────────── Delivery address (ION) ────────────────────────────── */

// The buyer's delivery address in the shape of ION's IONAddress
// (common/Address/v1): the Beckn/Schema.org PostalAddress fields plus the
// Indonesian details. The BAP sends it as the delivery performance's
// deliveryDetails and END stop (IONTradePerformance).
const EMPTY_BILLING = {
  name: '', email: '', phone: '',
  streetAddress: '', extendedAddress: '', addressLocality: '', addressRegion: '',
  postalCode: '', addressCountry: 'ID',
  provinsiCode: '', kabupatenCode: '', kecamatan: '', kelurahan: '', rt: '', rw: '',
  addressType: '', landmark: '', blockUnit: '', receiverInstructions: '',
  latitude: null, longitude: null, gpsAccuracyMeters: null,
};

// BPS province codes, IONAddress.provinsiCode's enum.
const PROVINCES = [
  ['BPS-11', 'Aceh'], ['BPS-12', 'Sumatera Utara'], ['BPS-13', 'Sumatera Barat'],
  ['BPS-14', 'Riau'], ['BPS-15', 'Jambi'], ['BPS-16', 'Sumatera Selatan'],
  ['BPS-17', 'Bengkulu'], ['BPS-18', 'Lampung'], ['BPS-19', 'Kepulauan Bangka Belitung'],
  ['BPS-21', 'Kepulauan Riau'], ['BPS-31', 'DKI Jakarta'], ['BPS-32', 'Jawa Barat'],
  ['BPS-33', 'Jawa Tengah'], ['BPS-34', 'DI Yogyakarta'], ['BPS-35', 'Jawa Timur'],
  ['BPS-36', 'Banten'], ['BPS-51', 'Bali'], ['BPS-52', 'Nusa Tenggara Barat'],
  ['BPS-53', 'Nusa Tenggara Timur'], ['BPS-61', 'Kalimantan Barat'], ['BPS-62', 'Kalimantan Tengah'],
  ['BPS-63', 'Kalimantan Selatan'], ['BPS-64', 'Kalimantan Timur'], ['BPS-65', 'Kalimantan Utara'],
  ['BPS-71', 'Sulawesi Utara'], ['BPS-72', 'Sulawesi Tengah'], ['BPS-73', 'Sulawesi Selatan'],
  ['BPS-74', 'Sulawesi Tenggara'], ['BPS-75', 'Gorontalo'], ['BPS-76', 'Sulawesi Barat'],
  ['BPS-81', 'Maluku'], ['BPS-82', 'Maluku Utara'], ['BPS-91', 'Papua Barat'],
  ['BPS-92', 'Papua Barat Daya'], ['BPS-94', 'Papua'],
];

const ADDRESS_TYPES = [
  ['HOME', 'Home'], ['OFFICE', 'Office'], ['APARTMENT', 'Apartment'],
  ['BOARDING_HOUSE', 'Boarding house (kost)'], ['WAREHOUSE', 'Warehouse'],
  ['PO_BOX', 'PO box'], ['PICKUP_POINT', 'Pickup point'], ['OTHER', 'Other'],
];

function formatBillingAddress(b) {
  const rtrw = b.rt || b.rw ? `RT ${b.rt || '-'}/RW ${b.rw || '-'}` : '';
  return [b.streetAddress, b.blockUnit, rtrw, b.kelurahan, b.kecamatan,
    b.addressLocality, b.addressRegion, b.postalCode].filter(Boolean).join(', ');
}

const FIELD_CLS = 'w-full bg-slate-900 border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500/40 transition-colors';

function DeliveryAddressFields({ billing, setBilling }) {
  const { t } = useI18n();
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState('');
  const set = (k) => (e) => setBilling(p => ({ ...p, [k]: e.target.value }));
  const digits = (k, max) => (e) => setBilling(p => ({ ...p, [k]: e.target.value.replace(/\D/g, '').slice(0, max) }));
  const isID = (billing.addressCountry || 'ID').toUpperCase() === 'ID';
  const postalBad = isID && billing.postalCode && !/^[0-9]{5}$/.test(billing.postalCode);
  const kabBad = billing.kabupatenCode && billing.provinsiCode &&
    billing.kabupatenCode.length === 4 && billing.kabupatenCode.slice(0, 2) !== billing.provinsiCode.slice(4);
  const hasPin = billing.latitude != null && billing.longitude != null;

  const pickProvince = (e) => {
    const code = e.target.value;
    const name = PROVINCES.find(([c]) => c === code)?.[1];
    setBilling(p => ({ ...p, provinsiCode: code, addressRegion: name || p.addressRegion }));
  };

  const locate = () => {
    if (!navigator.geolocation) { setLocError(t('Location is not available in this browser.')); return; }
    setLocating(true); setLocError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setBilling(p => ({
          ...p,
          latitude: +pos.coords.latitude.toFixed(6),
          longitude: +pos.coords.longitude.toFixed(6),
          gpsAccuracyMeters: Math.round(pos.coords.accuracy),
        }));
        setLocating(false);
      },
      (err) => { setLocError(err.message); setLocating(false); },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  return (
    <>
      <div className="relative">
        <Home className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
        <input type="text" placeholder={t('Street address')} value={billing.streetAddress}
          onChange={set('streetAddress')} className={`${FIELD_CLS} pl-9`} />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input type="text" placeholder={t('Block / floor / unit')} value={billing.blockUnit}
          onChange={set('blockUnit')} className={FIELD_CLS} />
        <select value={billing.addressType} onChange={set('addressType')} className={FIELD_CLS}>
          <option value="">{t('Address type')}</option>
          {ADDRESS_TYPES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <input type="text" inputMode="numeric" placeholder="RT" value={billing.rt}
          onChange={digits('rt', 3)} className={FIELD_CLS} />
        <input type="text" inputMode="numeric" placeholder="RW" value={billing.rw}
          onChange={digits('rw', 3)} className={FIELD_CLS} />
        <input type="text" placeholder={t('Kelurahan / desa')} value={billing.kelurahan}
          onChange={set('kelurahan')} className={`${FIELD_CLS} col-span-2`} />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input type="text" placeholder={t('Kecamatan')} value={billing.kecamatan}
          onChange={set('kecamatan')} className={FIELD_CLS} />
        <input type="text" placeholder={t('City / regency')} value={billing.addressLocality}
          onChange={set('addressLocality')} className={FIELD_CLS} />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <select value={billing.provinsiCode} onChange={pickProvince} className={FIELD_CLS}>
          <option value="">{t('Province')}</option>
          {PROVINCES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
        </select>
        <input type="text" inputMode="numeric" placeholder={t('Regency/city code (BPS, 4 digits)')}
          value={billing.kabupatenCode} onChange={digits('kabupatenCode', 4)}
          className={`${FIELD_CLS} ${kabBad ? 'border-rose-500/50' : ''}`} />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input type="text" inputMode="numeric" placeholder={t('Postal code')} value={billing.postalCode}
          onChange={set('postalCode')} className={`${FIELD_CLS} ${postalBad ? 'border-rose-500/50' : ''}`} />
        <input type="text" placeholder={t('Country (e.g. ID)')} value={billing.addressCountry}
          onChange={set('addressCountry')} className={FIELD_CLS} />
      </div>
      {(postalBad || kabBad) && (
        <p className="text-[11px] text-rose-400">
          {postalBad ? t('Indonesian postal codes have 5 digits.') : t('This regency/city code is not in the selected province.')}
        </p>
      )}
      <input type="text" placeholder={t('Landmark (e.g. next to the mosque)')} value={billing.landmark}
        onChange={set('landmark')} className={FIELD_CLS} />
      <textarea rows={2} maxLength={500} placeholder={t('Delivery instructions')}
        value={billing.receiverInstructions} onChange={set('receiverInstructions')}
        className={`${FIELD_CLS} resize-none`} />
      <div className="flex items-center gap-2 text-[11px]">
        <button type="button" onClick={locate} disabled={locating}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-semibold border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-50 transition-colors">
          <MapPin className="w-3 h-3" /> {locating ? t('Locating…') : hasPin ? t('Update pin') : t('Pin my location')}
        </button>
        {hasPin && (
          <>
            <span className="text-slate-400 font-mono">
              {billing.latitude}, {billing.longitude}{billing.gpsAccuracyMeters != null ? ` ±${billing.gpsAccuracyMeters} m` : ''}
            </span>
            <button type="button" className="text-slate-500 hover:text-rose-400"
              onClick={() => setBilling(p => ({ ...p, latitude: null, longitude: null, gpsAccuracyMeters: null }))}>
              {t('Remove')}
            </button>
          </>
        )}
        {locError && <span className="text-rose-400">{locError}</span>}
      </div>
    </>
  );
}

/* ─────────────────── Sample billing profiles ───────────────────────────── */

const BILLING_PROFILES = [
  {
    ...EMPTY_BILLING,
    name: 'Reza Pratama',
    email: 'reza.pratama@example.id',
    phone: '+6281234567890',
    streetAddress: 'Jl. Pintu Satu Senayan No. 52',
    addressLocality: 'Jakarta Pusat',
    addressRegion: 'DKI Jakarta',
    postalCode: '10270',
    provinsiCode: 'BPS-31', kabupatenCode: '3173',
    kecamatan: 'Tanah Abang', kelurahan: 'Gelora', rt: '02', rw: '03',
    addressType: 'OFFICE', landmark: 'Seberang Gelora Bung Karno',
  },
  {
    ...EMPTY_BILLING,
    name: 'Siti Rahmawati',
    email: 'siti.rahmawati@example.id',
    phone: '+6282112345678',
    streetAddress: 'Jl. Ir. H. Juanda No. 88',
    addressLocality: 'Kota Bandung',
    addressRegion: 'Jawa Barat',
    postalCode: '40135',
    provinsiCode: 'BPS-32', kabupatenCode: '3273',
    kecamatan: 'Coblong', kelurahan: 'Dago', rt: '05', rw: '01',
    addressType: 'HOME', landmark: 'Dekat Taman Cikapayang',
    receiverInstructions: 'Telepon dulu sebelum sampai.',
  },
  {
    ...EMPTY_BILLING,
    name: 'Budi Santoso',
    email: 'budi.santoso@example.id',
    phone: '+6281398765432',
    streetAddress: 'Jl. Tunjungan No. 21',
    addressLocality: 'Kota Surabaya',
    addressRegion: 'Jawa Timur',
    postalCode: '60275',
    provinsiCode: 'BPS-35', kabupatenCode: '3578',
    kecamatan: 'Genteng', kelurahan: 'Genteng', rt: '01', rw: '04',
    addressType: 'APARTMENT', blockUnit: 'Tower B Lantai 7 Unit 12',
    receiverInstructions: 'Titipkan di resepsionis lobi.',
  },
];
let _billingIdx = 0;

/* ─────────────────── Order History Drawer ──────────────────────────────── */

const STATUS_COLORS = {
  CONFIRMED: { bg: 'bg-emerald-500/10', text: 'text-emerald-400', border: 'border-emerald-500/20' },
  CANCELLED: { bg: 'bg-rose-500/10', text: 'text-rose-400', border: 'border-rose-500/20' },
  QUOTE_FAILED: { bg: 'bg-rose-500/10', text: 'text-rose-400', border: 'border-rose-500/20' },
  INIT_FAILED: { bg: 'bg-rose-500/10', text: 'text-rose-400', border: 'border-rose-500/20' },
  CONFIRM_FAILED: { bg: 'bg-rose-500/10', text: 'text-rose-400', border: 'border-rose-500/20' },
  INIT_SENT: { bg: 'bg-blue-500/10', text: 'text-blue-400', border: 'border-blue-500/20' },
  CONFIRM_SENT: { bg: 'bg-amber-500/10', text: 'text-amber-400', border: 'border-amber-500/20' },
  INIT_RECEIVED: { bg: 'bg-emerald-500/10', text: 'text-emerald-300', border: 'border-emerald-500/20' },
  AWAITING_PAYMENT: { bg: 'bg-emerald-500/10', text: 'text-emerald-300', border: 'border-emerald-500/20' },
  CANCEL_SENT: { bg: 'bg-rose-500/10', text: 'text-rose-400', border: 'border-rose-500/20' },
  UPDATE_SENT: { bg: 'bg-purple-500/10', text: 'text-purple-400', border: 'border-purple-500/20' },
  Return_Initiated: { bg: 'bg-yellow-500/10', text: 'text-yellow-400', border: 'border-yellow-500/20' },
  Return_Approved: { bg: 'bg-green-500/10', text: 'text-green-400', border: 'border-green-500/20' },
  Return_Rejected: { bg: 'bg-red-500/10', text: 'text-red-400', border: 'border-red-500/20' },
};

// A transaction's status as shown to the buyer (codes from the BAP's
// transactions table); unknown codes are shown as they are.
const TXN_STATUS_LABELS = {
  SELECT_SENT: 'Getting quote', QUOTE_RECEIVED: 'Quote received', INIT_SENT: 'Processing', INIT_RECEIVED: 'Preparing payment',
  AWAITING_PAYMENT: 'Awaiting payment',
  QUOTE_FAILED: 'Quote failed', INIT_FAILED: 'Seller declined', CONFIRM_FAILED: 'Confirmation failed',
  CONFIRM_SENT: 'Confirming', CONFIRMED: 'Confirmed', STATUS_SENT: 'Checking status', CANCEL_SENT: 'Cancelling',
  CANCELLED: 'Cancelled', UPDATE_SENT: 'Updating', COMPLETE: 'Completed', RATE_SENT: 'Rating sent', SUPPORT_SENT: 'Support requested',
  Return_Initiated: 'Return requested', Return_Approved: 'Return approved', Return_Rejected: 'Return rejected',
};
const txnStatusLabel = (t, s) => (TXN_STATUS_LABELS[s] ? t(TXN_STATUS_LABELS[s]) : String(s || '').replaceAll('_', ' '));

function fmtOrderDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(localeNow(), {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch { return iso; }
}

/* ── helpers to parse contract data ─────────────────────────────────────── */

const fmtIDR = (amount, cur) => {
  if (amount == null) return '—';
  try { return new Intl.NumberFormat('id-ID', { style: 'currency', currency: cur || 'IDR', maximumFractionDigits: 0 }).format(amount); }
  catch { return `${cur || 'IDR'} ${amount}`; }
};

// ION cancellation reasons a buyer can give (TradeOffer
// policies.cancellation.allowedReasons; BUYER_FRAUD_SUSPECTED is seller-side).
const CANCEL_REASONS = [
  ['CHANGE_OF_MIND', 'Change of mind'],
  ['WRONG_ITEM_ORDERED', 'Wrong item ordered'],
  ['ORDERED_WRONG_VARIANT', 'Ordered wrong variant'],
  ['FOUND_BETTER_PRICE', 'Found a better price'],
  ['DELIVERY_TOO_LONG', 'Delivery takes too long'],
  ['INCORRECT_ADDRESS', 'Incorrect address'],
  ['DUPLICATE_ORDER', 'Duplicate order'],
  ['PAYMENT_METHOD_CHANGE', 'Payment method change'],
  ['ITEM_NO_LONGER_NEEDED', 'Item no longer needed'],
  ['SELLER_UNRESPONSIVE', 'Seller unresponsive'],
  ['QUALITY_ISSUE_AT_PREVIEW', 'Quality issue at preview'],
];

// A return leg: performancePurpose RETURN (ION Release 2) or type RETURN (older BAPs).
const isReturnPerformance = p =>
  p?.performanceAttributes?.performancePurpose === 'RETURN' || p?.performanceAttributes?.type === 'RETURN';

// Fulfillment stage of a performance status code (PENDING → Packed → Shipped
// → Delivered; returns only follow delivery).
const stageRank = code => {
  const c = String(code || '').toUpperCase();
  if (c === 'PACKED') return 1;
  if (['DISPATCHED', 'SHIPPED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY'].includes(c)) return 2;
  if (c === 'DELIVERED' || c.startsWith('RETURN')) return 3;
  return 0;
};

// Why an item can't be cancelled any more under its offer's cancellation
// policy (allowed=false, or the cutoffEvent has passed), or null if it can.
// The BAP and BPP enforce the same rule.
// Fulfillment status codes as shown to the buyer.
const STAGE_LABELS = {
  PENDING: 'Pending', CONFIRMED: 'Confirmed', PACKED: 'Packed', DISPATCHED: 'Dispatched', SHIPPED: 'Shipped',
  IN_TRANSIT: 'In transit', OUT_FOR_DELIVERY: 'Out for delivery', DELIVERED: 'Delivered',
  Return_Initiated: 'Return requested', Return_Approved: 'Return approved', Return_Rejected: 'Return rejected',
};
// Codes arrive as PACKED or Packed, depending on the seller.
const stageLabel = code => {
  const label = STAGE_LABELS[code] || STAGE_LABELS[String(code || '').toUpperCase()];
  return label ? tNow(label) : code;
};

// Cancellation cutoffs (policies.cancellation.cutoffEvent), as a phrase.
const CUTOFF_LABELS = {
  BEFORE_CONFIRMATION: 'before confirmation', BEFORE_PACKING: 'before packing',
  BEFORE_DISPATCH: 'before dispatch', BEFORE_SHIPMENT: 'before shipment',
};

function cancelBlockedReason(policy, fulfillmentStatus) {
  if (policy?.allowed === false) return tNow('This item cannot be cancelled');
  const stage = stageRank(fulfillmentStatus);
  const passed = {
    BEFORE_CONFIRMATION: true,
    BEFORE_PACKING: stage >= 1,
    BEFORE_DISPATCH: stage >= 2,
    BEFORE_SHIPMENT: stage >= 2,
  }[policy?.cutoffEvent];
  if (!passed) return null;
  const when = tNow(CUTOFF_LABELS[policy.cutoffEvent]);
  return tNow('Cancellation closed — only allowed {when}; the order is {status}', {
    when, status: fulfillmentStatus ? stageLabel(fulfillmentStatus) : tNow('Confirmed'),
  });
}

// ISO 8601 duration (P7D, PT2H, P1W2DT3H) in milliseconds; null if invalid.
function isoDurationMs(s) {
  const m = /^P([^T]*)(?:T(.*))?$/.exec(s || '');
  if (!m || s === 'P' || s === 'PT') return null;
  const date = durationFields(m[1], 'YMWD');
  const time = durationFields(m[2] ?? '', 'HMS');
  if (!date || !time) return null;
  const [y, mo, w, d] = date, [h, mi, se] = time;
  return ((((y * 365 + mo * 30 + w * 7 + d) * 24 + h) * 60 + mi) * 60 + se) * 1000;
}

// One part of an ISO 8601 duration ("1Y2M", "3H30M"): numbers each followed
// by one of `units`, in that order and at most once each. The values in
// `units` order (0 for a unit not given), or null if the part is malformed.
function durationFields(part, units) {
  const values = Array.from(units, () => 0);
  const field = /(\d+(?:\.\d+)?)([A-Z])/y;
  let next = 0;
  while (field.lastIndex < part.length) {
    const f = field.exec(part);
    const at = f ? units.indexOf(f[2], next) : -1;
    if (at < 0) return null;
    values[at] = Number(f[1]);
    next = at + 1;
  }
  return values;
}

// Return eligibility under an item's offer policies.returns -- the BAP and
// BPP enforce the same rule. { blocked } explains a refusal; otherwise
// { until, fee } describe the open window and the restocking fee.
function returnEligibility(policy, fulfillmentStatus, deliveredAt) {
  if (!policy?.allowed) return { blocked: tNow('This item is not returnable') };
  if (stageRank(fulfillmentStatus) < 3) return { blocked: tNow('Returns open once the order is delivered') };
  const f = policy.restockingFee;
  const fee = f?.type === 'PERCENTAGE' ? tNow('{pct}% restocking fee', { pct: f.value })
    : f?.type === 'FIXED' ? tNow('{amount} restocking fee', { amount: `Rp ${Number(f.value).toLocaleString(localeNow())}` })
      : tNow('No restocking fee');
  const ms = isoDurationMs(policy.window);
  if (!policy.window || ms == null || !deliveredAt) return { fee };
  const until = new Date(new Date(deliveredAt).getTime() + ms);
  if (Date.now() > until.getTime()) {
    return { blocked: tNow('The return window ({window}) closed on {date}', { window: policy.window, date: fmtOrderDate(until) }) };
  }
  return { until, fee };
}

// A refund's status (a refund event's, or an older refund settlement's
// settlementAttributes.refund.status) for display.
const REFUND_STATUS = { PENDING: 'pending', INITIATED: 'initiated', PROCESSING: 'processing', COMPLETED: 'completed', COMPLETE: 'completed', FAILED: 'failed' };
const refundStatus = (t, s) => {
  const k = String(s || '').toUpperCase();
  return REFUND_STATUS[k] ? t(REFUND_STATUS[k]) : String(s || '').toLowerCase();
};

// Reason picker limited to what every offer involved allows (all reasons when
// no offer declares allowedReasons).
function CancelReasonSelect({ value, onChange, allowedLists = [] }) {
  const lists = allowedLists.filter(l => Array.isArray(l) && l.length);
  const options = CANCEL_REASONS.filter(([code]) => lists.every(l => l.includes(code)));
  const { t } = useI18n();
  return (
    <select value={value} onChange={e => onChange(e.target.value)}
      className="bg-slate-900 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-rose-500/40">
      <option value="">{t('Reason for cancelling…')}</option>
      {options.map(([code, label]) => <option key={code} value={code}>{t(label)}</option>)}
    </select>
  );
}

function parseContractDetail(contract) {
  if (!contract || typeof contract !== 'object') return null;

  // Commitments → items
  const commitments = contract.commitments || [];
  const items = commitments.map(c => ({
    id: c.id || '',
    // The product (resource) name; the offer name only for orders placed before
    // commitments carried resource descriptors.
    name: c.resources?.[0]?.descriptor?.name || c.offer?.descriptor?.name || c.id || tNow('Item'),
    qty: c.resources?.[0]?.quantity?.unitQuantity ?? c.commitmentAttributes?.quantity?.unitQuantity ?? 1,
    offerId: c.offer?.id || '',
    resourceId: c.resources?.[0]?.id || c.offer?.resourceIds?.[0] || '',
    // A cancelled commitment is CLOSED (its ACTIVE replacement carries what remains).
    cancelled: c.status?.descriptor?.code === 'CLOSED',
    closedAs: c.status?.descriptor?.name,
    allowedReasons: c.offer?.offerAttributes?.policies?.cancellation?.allowedReasons,
    cancelPolicy: c.offer?.offerAttributes?.policies?.cancellation,
    returnPolicy: c.offer?.offerAttributes?.policies?.returns,
    // Per-unit price incl. tax (the offer consideration's totalAmount), falling
    // back to the commitment's pre-tax unit price for older orders.
    unitPrice: c.offer?.considerations?.[0]?.considerationAttributes?.totalAmount
      ?? c.commitmentAttributes?.price?.value ?? null,
  }));

  // Consideration → price. After a cancellation the old price is CANCELLED and
  // the ACTIVE one (if any) is what the buyer still pays; cancellation fees are
  // separate "cancellation-…" considerations.
  const considerations = contract.consideration || [];
  const isFee = c => /^(cancellation|restocking)-/.test(c.id || '');
  const consideration = considerations.find(c => !isFee(c) && c.status?.code !== 'CANCELLED')
    || considerations.find(c => !isFee(c)) || considerations[0];
  const fees = considerations.filter(isFee).map(c => ({
    id: c.id,
    amount: c.considerationAttributes?.totalAmount ?? 0,
    title: c.considerationAttributes?.breakup?.[0]?.title || tNow('Cancellation fee'),
  }));
  // Refunds: the refundEvents of the payment (ION Release 2 IONPayment), or
  // the separate refund settlements of an order stored before Release 2.
  const refunds = (contract.settlements || []).flatMap(st => {
    const a = st.settlementAttributes || {};
    if (a['@type'] === 'ion:IONPayment') {
      return (a.refundEvents || []).map(ev => ({ id: ev.id, amount: ev.amount, status: ev.status }));
    }
    return a.refund ? [{ id: st.id, ...a.refund }] : [];
  });
  const fullyCancelled = contract.status?.code === 'CANCELLED';
  const consAttr = consideration?.considerationAttributes || {};
  const price = consAttr.totalAmount ?? null;
  const currency = consAttr.currency || 'IDR';
  const breakup = combineTax(consAttr.breakup);

  // Participants
  const participants = contract.participants || [];
  const buyer = participants.find(p => p.role?.code === 'BUYER' || p.role === 'BUYER');
  const seller = participants.find(p => p.role?.code === 'SELLER' || p.role === 'SELLER');

  // Status
  const statusCode = contract.status?.code || '';

  // Performance (replaces fulfillments in Beckn v2)
  const performances = contract.performance || [];
  let fulfillmentStatus = performances[0]?.status?.code || '';
  const returnPerformance = performances.find(isReturnPerformance);
  // Every return request and its policy outcome (Return_Approved / Return_Rejected + reason).
  const returns = performances.filter(isReturnPerformance).map(p => ({
    id: p.id, code: p.status?.code || '', reason: p.status?.shortDesc || '',
    items: (p.commitmentIds || []).map(id => commitments.find(c => c.id === id)?.resources?.[0]?.descriptor?.name
      || commitments.find(c => c.id === id)?.offer?.descriptor?.name || id),
  }));
  if (returnPerformance?.status?.code) {
    fulfillmentStatus = returnPerformance.status.code;
  }

  return {
    items, price: fullyCancelled && consideration?.status?.code === 'CANCELLED' ? 0 : price,
    currency, breakup: fullyCancelled ? [] : breakup, fees, refunds, returns,
    finderFee: fullyCancelled ? null : consAttr.buyerFinderFee?.feeAmount ?? null,
    buyer, seller, statusCode, fulfillmentStatus, id: contract.id,
  };
}

const ACTION_LABELS = {
  select: { icon: '🔍', label: 'Item Selected', color: 'text-cyan-400' },
  on_select: { icon: '💬', label: 'Quote Received', color: 'text-blue-400' },
  init: { icon: '📋', label: 'Order Initialised', color: 'text-indigo-400' },
  on_init: { icon: '✅', label: 'Order Confirmed', color: 'text-emerald-400' },
  confirm: { icon: '🛒', label: 'Confirm Sent', color: 'text-amber-400' },
  on_confirm: { icon: '🎉', label: 'Order Placed', color: 'text-emerald-400' },
  cancel: { icon: '🚫', label: 'Cancel Requested', color: 'text-rose-400' },
  on_cancel: { icon: '❌', label: 'Order Cancelled', color: 'text-rose-400' },
  rate: { icon: '⭐', label: 'Rated', color: 'text-amber-400' },
  on_rate: { icon: '⭐', label: 'Rating Confirmed', color: 'text-amber-400' },
  on_status: { icon: '📊', label: 'Status Update', color: 'text-slate-400' },
  update: { icon: '✏️', label: 'Update Requested', color: 'text-sky-400' },
  on_update: { icon: '🔄', label: 'Order Updated', color: 'text-sky-400' },
  reconcile: { icon: '🏦', label: 'Seller Settlement', color: 'text-emerald-400' },
};

// What a preview (the BPP's on_cancel / on_update with try true) would change,
// compared with the order as it is: the refund this change adds, any new fee,
// the new total and, for a return, the seller's decision.
function previewSummary(previewContract, current) {
  const next = parseContractDetail(previewContract);
  if (!next) return null;
  const sum = list => (list || []).reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const feeIds = new Set((current?.fees || []).map(f => f.id));
  const known = new Set((current?.returns || []).map(r => `${r.id}:${r.code}`));
  return {
    refund: Math.max(0, sum(next.refunds) - sum(current?.refunds)),
    fees: next.fees.filter(f => !feeIds.has(f.id)),
    total: next.price,
    currency: next.currency,
    cancelsAll: next.statusCode === 'CANCELLED',
    returnOutcome: next.returns.find(r => !known.has(`${r.id}:${r.code}`)),
  };
}

// An order's open previews (cancel / partial cancel / return / a change the
// seller proposes): the seller's answer -- refund, fees, new total -- with
// Confirm and Keep order. Nothing changes on the order until Confirm (the
// BAP then commits with the preview's digest). previewKey reloads the list;
// onOpenChange says whether one is open; onCommitted runs after a commit.
function ChangePreviews({ txnId, order, previewKey, onOpenChange, onCommitted }) {
  const { t } = useI18n();
  const [list, setList] = useState([]);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    let live = true;
    apiFetch(`/previews?transaction_id=${encodeURIComponent(txnId)}`)
      .then(r => r.ok ? r.json() : { previews: [] })
      .then(d => { if (live) setList(d.previews || []); })
      .catch(() => { });
    return () => { live = false; };
  }, [txnId, previewKey, tick]);
  useEffect(() => { onOpenChange?.(list.length > 0); }, [list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // Waiting for the seller's answer: check again shortly.
  useEffect(() => {
    if (!list.some(p => p.state === 'SENT')) return;
    const timer = setTimeout(() => setTick(k => k + 1), 1500);
    return () => clearTimeout(timer);
  }, [list]);

  const answer = async (p, how) => {
    setBusy(p.id);
    try {
      const r = await apiFetch(`/previews/${p.id}/${how}`, { method: 'POST' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
      if (how === 'accept') onCommitted?.();
    } catch (e) {
      alert(t('The seller did not accept it: {error}', { error: e.message }));
    } finally {
      setBusy(null);
      setTick(k => k + 1);
    }
  };

  if (!list.length) return null;
  return (
    <div className="divide-y divide-white/[0.06] border-b border-white/[0.06]">
      {list.map(p => {
        const age = (Date.now() - new Date(p.created_at).getTime()) / 1000;
        const sum = p.preview_contract ? previewSummary(p.preview_contract, order) : null;
        const isReturn = !!sum?.returnOutcome;
        const title = p.started_by === 'BPP' ? t('The seller proposes a change')
          : p.action === 'cancel' ? t('Cancellation quote')
          : isReturn ? t('Return quote') : t('Change quote');
        if (p.state === 'SENT') {
          return (
            <div key={p.id} className="px-4 py-3 text-xs flex items-center gap-2 text-amber-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="flex-1">{age > 30 ? t('The seller has not answered yet.') : t('Asking the seller for the refund and fees…')}</span>
              {age > 30 && <button onClick={() => answer(p, 'decline')} disabled={busy === p.id}
                className="px-2 py-1 rounded-lg border border-white/10 text-slate-300 hover:bg-white/5">{t('Dismiss')}</button>}
            </div>
          );
        }
        if (p.state === 'FAILED') {
          return (
            <div key={p.id} className="px-4 py-3 text-xs flex items-start gap-2 text-rose-300">
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span className="flex-1">{title}: {p.error || t('the seller refused it')}</span>
              <button onClick={() => answer(p, 'decline')} disabled={busy === p.id}
                className="px-2 py-1 rounded-lg border border-white/10 text-slate-300 hover:bg-white/5">{t('Dismiss')}</button>
            </div>
          );
        }
        const rejected = sum?.returnOutcome?.code === 'Return_Rejected';
        return (
          <div key={p.id} className="px-4 py-3 space-y-2" style={{ background: 'rgba(245,158,11,0.05)' }}>
            <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300">{title}</p>
            {sum && (
              <div className="space-y-1 text-xs">
                {rejected && (
                  <p className="text-rose-300">{t('The seller rejects this return')}{sum.returnOutcome.reason ? ` — ${sum.returnOutcome.reason}` : ''}</p>
                )}
                {sum.fees.map(f => (
                  <div key={f.id} className="flex justify-between"><span className="text-slate-400">{f.title}</span>
                    <span className="text-amber-400">{fmtIDR(f.amount, sum.currency)}</span></div>
                ))}
                {!rejected && (
                  <div className="flex justify-between"><span className="text-slate-400">{t('You get back')}</span>
                    <span className="text-emerald-400 font-semibold">{fmtIDR(sum.refund, sum.currency)}</span></div>
                )}
                {!sum.cancelsAll && sum.total != null && (
                  <div className="flex justify-between"><span className="text-slate-400">{t('New order total')}</span>
                    <span className="text-slate-200">{fmtIDR(sum.total, sum.currency)}</span></div>
                )}
                {sum.cancelsAll && <p className="text-slate-400">{t('The whole order will be cancelled.')}</p>}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={() => answer(p, 'decline')} disabled={!!busy}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-300 border border-white/10 hover:bg-white/5 disabled:opacity-50">
                {p.started_by === 'BPP' ? t('Decline') : t('Keep order as is')}
              </button>
              {!rejected && (
                <button onClick={() => answer(p, 'accept')} disabled={!!busy}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-amber-600 hover:bg-amber-500 disabled:opacity-50">
                  {busy === p.id ? t('Sending…') : p.started_by === 'BPP' ? t('Accept') : t('Confirm')}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Items of a confirmed order with per-item cancellation: pick a quantity and
// cancel it, or cancel the whole order. Cancelling everything still active
// goes out as Beckn cancel, anything less as a partial-cancellation update --
// the BAP decides (/cancel-items). Either is first a preview: the seller's
// refund and fees show in ChangePreviews, and nothing happens until the
// buyer confirms there. onChanged is called once a change is committed.
function OrderItemsCard({ txnId, order, txnStatus, deliveredAt, onChanged }) {
  const { t } = useI18n();
  const [cancelQty, setCancelQty] = useState({});   // commitmentId → units to cancel / return
  const [cancelling, setCancelling] = useState(null); // commitmentId | 'ALL' | null
  const [cancelReason, setCancelReason] = useState('');
  const [previewKey, setPreviewKey] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  // Delivered orders switch from cancellation to returns (offer return policy).
  const delivered = stageRank(order.fulfillmentStatus) >= 3;

  const activeItems = order.items.filter(it => !it.cancelled);
  const blockedReason = it => cancelBlockedReason(it.cancelPolicy, order.fulfillmentStatus)
    || (stageRank(order.fulfillmentStatus) >= 3 ? t('Already delivered — use Return instead') : null);
  const cancellable = activeItems.filter(it => !blockedReason(it));
  // Cancellation is offered on a confirmed order, per item, until its offer's cutoff.
  const canCancel = !delivered && txnStatus === 'CONFIRMED' && cancellable.length > 0;
  const returnable = activeItems.filter(it => !returnEligibility(it.returnPolicy, order.fulfillmentStatus, deliveredAt).blocked);
  // A delivered order may already be COMPLETE (its settlement basis event has
  // passed); it can still be returned within the return window.
  const returnOpen = txnStatus === 'CONFIRMED' || txnStatus === 'COMPLETE';
  const canReturn = delivered && returnOpen && returnable.length > 0;

  // Both ask the seller for a preview first (refund, fees); the buyer
  // confirms or keeps the order in ChangePreviews.
  const returnItems = async (items, key) => {
    setCancelling(key);
    try {
      const r = await apiFetch('/return-items', { method: 'POST', body: JSON.stringify({ transaction_id: txnId, items }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
      setCancelQty({});
      setPreviewKey(k => k + 1);
    } catch (e) {
      alert(t('Return failed: {error}', { error: e.message }));
    } finally {
      setCancelling(null);
    }
  };

  const cancelItems = async (items, key) => {
    if (!cancelReason) { alert(t('Please choose a reason for cancelling.')); return; }
    setCancelling(key);
    try {
      const r = await apiFetch('/cancel-items', {
        method: 'POST',
        body: JSON.stringify({ transaction_id: txnId, items, reason_code: cancelReason }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
      setCancelQty({});
      setPreviewKey(k => k + 1);
    } catch (e) {
      alert(t('Cancel failed: {error}', { error: e.message }));
    } finally {
      setCancelling(null);
    }
  };

  return (
    <div className="rounded-xl border border-white/[0.07] overflow-hidden" style={{ background: 'rgba(255,255,255,0.02)' }}>
      <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center gap-2">
        <ShoppingCart className="w-3.5 h-3.5 text-slate-500" />
        <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500">{t('Items Ordered')}</p>
        {['CANCEL_SENT', 'UPDATE_SENT'].includes(txnStatus) && (
          <span className="ml-auto flex items-center gap-1 text-[10px] text-amber-400"><Loader2 className="w-3 h-3 animate-spin" /> {t('Updating…')}</span>
        )}
      </div>
      <ChangePreviews txnId={txnId} order={order} previewKey={previewKey} onOpenChange={setPreviewOpen} onCommitted={onChanged} />
      <div className="divide-y divide-white/[0.04]">
        {keyedRows(order.items, item => item.id).map(([key, item]) => {
          const q = Math.min(cancelQty[item.id] ?? 1, item.qty);
          return (
            <div key={key} className={`px-4 py-2.5 ${item.cancelled ? 'opacity-60' : ''}`}>
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center shrink-0">
                  {item.cancelled ? <Ban className="w-3.5 h-3.5 text-rose-400" /> : <Package className="w-3.5 h-3.5 text-slate-500" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className={`text-sm font-medium truncate ${item.cancelled ? 'text-slate-400 line-through' : 'text-white'}`}>{item.name}</p>
                  {item.resourceId && <p className="text-[10px] font-mono text-slate-600 truncate">{item.resourceId}</p>}
                </div>
                <div className="text-right shrink-0 flex items-center gap-2">
                  {item.cancelled && <span className="text-[10px] font-bold text-rose-400 bg-rose-500/10 border border-rose-500/20 px-1.5 py-0.5 rounded">{item.closedAs === 'Returned' ? t('Returned') : t('Cancelled')}</span>}
                  <div>
                    {item.unitPrice != null && (
                      <p className={`text-sm font-semibold tabular-nums ${item.cancelled ? 'text-slate-500 line-through' : 'text-slate-200'}`}>
                        {fmtIDR(item.unitPrice * item.qty, order.currency)}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      ×{item.qty}{item.unitPrice != null && item.qty > 1 ? ` · ${t('{price} each', { price: fmtIDR(item.unitPrice, order.currency) })}` : ''}
                    </p>
                  </div>
                </div>
              </div>
              {!delivered && txnStatus === 'CONFIRMED' && !item.cancelled && blockedReason(item) && (
                <p className="mt-1.5 text-right text-[10px] text-slate-500">{blockedReason(item)}</p>
              )}
              {delivered && returnOpen && !item.cancelled && (() => {
                const el = returnEligibility(item.returnPolicy, order.fulfillmentStatus, deliveredAt);
                if (el.blocked) return <p className="mt-1.5 text-right text-[10px] text-slate-500">{el.blocked}</p>;
                return (
                  <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                    <span className="text-[10px] text-slate-500 mr-auto">
                      {el.until ? `${t('Returnable until {date}', { date: fmtOrderDate(el.until) })} · ` : ''}{el.fee}
                    </span>
                    {item.qty > 1 && (
                      <div className="flex items-center rounded-lg border border-white/10 overflow-hidden text-xs">
                        <button className="px-2 py-1 text-slate-400 hover:text-white disabled:opacity-30" disabled={q <= 1}
                          onClick={() => setCancelQty(m => ({ ...m, [item.id]: q - 1 }))}><Minus className="w-3 h-3" /></button>
                        <span className="px-2 text-slate-200 tabular-nums">{q}</span>
                        <button className="px-2 py-1 text-slate-400 hover:text-white disabled:opacity-30" disabled={q >= item.qty}
                          onClick={() => setCancelQty(m => ({ ...m, [item.id]: q + 1 }))}><Plus className="w-3 h-3" /></button>
                      </div>
                    )}
                    <button disabled={!!cancelling || previewOpen}
                      onClick={() => returnItems([{ commitment_id: item.id, quantity: q }], item.id)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-purple-300 border border-purple-500/30 hover:bg-purple-500/10 disabled:opacity-50">
                      {cancelling === item.id ? t('Requesting…') : item.qty > 1 ? t('Return {n}', { n: q }) : t('Return item')}
                    </button>
                  </div>
                );
              })()}
              {canCancel && !item.cancelled && !blockedReason(item) && (
                <div className="mt-2 flex items-center justify-end gap-2">
                  {item.qty > 1 && (
                    <div className="flex items-center rounded-lg border border-white/10 overflow-hidden text-xs">
                      <button className="px-2 py-1 text-slate-400 hover:text-white disabled:opacity-30" disabled={q <= 1}
                        onClick={() => setCancelQty(m => ({ ...m, [item.id]: q - 1 }))}><Minus className="w-3 h-3" /></button>
                      <span className="px-2 text-slate-200 tabular-nums">{q}</span>
                      <button className="px-2 py-1 text-slate-400 hover:text-white disabled:opacity-30" disabled={q >= item.qty}
                        onClick={() => setCancelQty(m => ({ ...m, [item.id]: q + 1 }))}><Plus className="w-3 h-3" /></button>
                    </div>
                  )}
                  <button disabled={!!cancelling || previewOpen}
                    onClick={() => cancelItems([{ commitment_id: item.id, quantity: q }], item.id)}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-rose-300 border border-rose-500/30 hover:bg-rose-500/10 disabled:opacity-50">
                    {cancelling === item.id ? t('Cancelling…') : item.qty > 1 ? t('Cancel {n}', { n: q }) : t('Cancel item')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {canCancel && (
        <div className="px-4 py-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-end gap-2">
          <CancelReasonSelect value={cancelReason} onChange={setCancelReason} allowedLists={cancellable.map(it => it.allowedReasons)} />
          {cancellable.length === activeItems.length && <button disabled={!!cancelling || previewOpen}
            onClick={() => cancelItems(activeItems.map(it => ({ commitment_id: it.id, quantity: it.qty })), 'ALL')}
            className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50">
            {cancelling === 'ALL' ? t('Cancelling…') : t('Cancel entire order')}
          </button>}
        </div>
      )}
      {canReturn && returnable.length === activeItems.length && activeItems.length > 1 && (
        <div className="px-4 py-2.5 border-t border-white/[0.06] flex justify-end">
          <button disabled={!!cancelling || previewOpen}
            onClick={() => returnItems(activeItems.map(it => ({ commitment_id: it.id, quantity: it.qty })), 'ALL')}
            className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50">
            {cancelling === 'ALL' ? t('Requesting…') : t('Return all items')}
          </button>
        </div>
      )}
      {order.returns?.length > 0 && (
        <div className="px-4 py-2.5 border-t border-white/[0.06] space-y-1">
          {order.returns.map(r => {
            const rejected = r.reason ? `${t('Rejected')} — ${r.reason}` : t('Rejected');
            return (
              <div key={r.id} className="text-xs flex items-start justify-between gap-3">
                <span className="text-slate-400">{t('Return')} · {r.items.join(', ') || r.id}</span>
                <span className={r.code === 'Return_Approved' ? 'text-emerald-400' : r.code === 'Return_Rejected' ? 'text-rose-400 text-right' : 'text-amber-400'}>
                  {r.code === 'Return_Approved' ? t('Approved') : r.code === 'Return_Rejected' ? rejected : t('Requested…')}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {(order.fees.length > 0 || order.refunds.length > 0) && (
        <div className="px-4 py-2.5 border-t border-white/[0.06] space-y-1">
          {order.fees.map(f => (
            <div key={f.id} className="flex justify-between text-xs">
              <span className="text-slate-400">{f.title}</span>
              <span className="text-amber-400">{fmtIDR(f.amount, order.currency)}</span>
            </div>
          ))}
          {order.refunds.map(r => (
            <div key={r.id} className="flex justify-between text-xs">
              <span className="text-slate-400">
                {t('Refund')} <span className="text-slate-600">· {refundStatus(t, r.status)}{r.timelineDays ? ` · ${t('within {n} days', { n: r.timelineDays })}` : ''}</span>
              </span>
              <span className="text-emerald-400">{fmtIDR(r.amount, order.currency)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// OrderItemsCard for a just-confirmed order: loads the latest contract itself
// and re-fetches until a cancel/update callback lands. onStatus is told only
// when the order ends up fully CANCELLED -- in-flight states stay in the card.
function LiveOrderItems({ txnId, onStatus }) {
  const [data, setData] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    apiFetch(`/status/${txnId}`).then(r => r.json()).then(d => {
      setData(d);
      if (d.status === 'CANCELLED') onStatus?.(d.status);
    }).catch(() => { });
  }, [txnId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!data || !['CANCEL_SENT', 'UPDATE_SENT'].includes(data.status)) return;
    const timer = setTimeout(() => setTick(k => k + 1), 2000);
    return () => clearTimeout(timer);
  }, [data]);
  const contract = typeof data?.contract === 'string' ? JSON.parse(data.contract) : data?.contract;
  const order = parseContractDetail(contract?.message?.contract || contract);
  if (!order?.items?.length) return null;
  return <OrderItemsCard txnId={txnId} order={order} txnStatus={data.status} onChanged={() => setTick(k => k + 1)} />;
}

function OrderDetailPanel({ txnId, onBack }) {
  const { t } = useI18n();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (reloadKey === 0) { setLoading(true); setError(null); }
    apiFetch(`/orders/${txnId}`)
      .then(async r => {
        if (r.ok) return r.json();
        const e = await r.json();
        throw e.error || t('Could not load the order');
      })
      .then(d => { setDetail(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [txnId, reloadKey]);

  // Live: re-fetch quietly so the seller's changes (delivery, completion,
  // refunds) show on their own.
  useLive(() => setReloadKey(k => k + 1), !!detail);

  // While a cancel/update is in flight, re-fetch until the BPP's callback lands.
  useEffect(() => {
    if (!detail || !['CONFIRM_SENT', 'CANCEL_SENT', 'UPDATE_SENT'].includes(detail.status)) return;
    const timer = setTimeout(() => setReloadKey(k => k + 1), 2000);
    return () => clearTimeout(timer);
  }, [detail]);

  if (loading) return (
    <div className="flex-1 flex items-center justify-center">
      <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
    </div>
  );

  if (error) return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-500 px-6">
      <Package className="w-10 h-10 opacity-20" />
      <p className="text-sm text-center">{error}</p>
    </div>
  );

  const sc = STATUS_COLORS[detail.status] || { bg: 'bg-slate-700/30', text: 'text-slate-400', border: 'border-slate-600/30' };

  // Best contract: latest snapshot with most data
  let bestContract = null;
  const snaps = (detail.snapshots || []);
  for (const s of [...snaps].reverse()) {
    const parsed = parseContractDetail(s.contract);
    if (parsed && (parsed.items.length > 0 || parsed.price !== null)) {
      bestContract = parsed;
      break;
    }
  }
  // Fallback to top-level contract
  if (!bestContract) bestContract = parseContractDetail(detail.contract);

  const fmt = fmtIDR;

  // Pay an order left at INIT_RECEIVED (the seller's on_init terms were
  // received but checkout was never started) or AWAITING_PAYMENT (a DOKU
  // checkout session was created but the buyer never finished paying, or
  // closed the tab) -- same DOKU redirect as the normal checkout flow; the
  // browser navigates away, so there's no local state to update on success.
  const handleRetryPayment = async () => {
    setConfirming(true);
    try {
      const { direct } = await goToDokuCheckout(txnId);
      if (direct) {
        // Direct mode: already confirmed server-side; re-fetch until on_confirm lands.
        setReloadKey(k => k + 1);
        setConfirming(false);
      }
    } catch (e) {
      // 409: already paid, or no longer waiting for payment -- no new
      // checkout was started; reload the order to show where it really is.
      if (e.status === 409) {
        setReloadKey(k => k + 1);
      } else {
        alert(t('Confirm failed: {error}', { error: e.message }));
      }
      setConfirming(false);
    }
  };

  // When the order was first seen Delivered -- the start of the return window.
  const deliveredAt = (detail.snapshots || [])
    .filter(sn => (parseContractDetail(sn.contract?.message?.contract || sn.contract)?.fulfillmentStatus === 'Delivered')
      || (sn.contract?.performance || []).some(p => p.status?.code === 'Delivered'))
    .map(sn => sn.created_at).sort()[0] || null;

  return (
    <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">

      {/* Status banner */}
      <div className={`rounded-xl px-4 py-3 flex items-center gap-3 border ${sc.bg} ${sc.border}`}>
        <div className={`w-9 h-9 rounded-full flex items-center justify-center ${sc.bg} border ${sc.border}`}>
          {detail.status === 'CONFIRMED' || detail.status === 'on_confirm'
            ? <CheckCircle2 className={`w-5 h-5 ${sc.text}`} />
            : detail.status.includes('CANCEL')
              ? <Ban className={`w-5 h-5 ${sc.text}`} />
              : <Package className={`w-5 h-5 ${sc.text}`} />
          }
        </div>
        <div>
          <p className={`text-sm font-bold ${sc.text}`}>{txnStatusLabel(t, detail.status)}</p>
          <p className="text-[10px] text-slate-500">{fmtOrderDate(detail.updated_at)}</p>
        </div>
      </div>

      {(detail.status === 'INIT_RECEIVED' || detail.status === 'AWAITING_PAYMENT') && (
        <div className="rounded-xl border border-emerald-500/20 px-4 py-3 bg-emerald-500/5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-emerald-300">{t('Awaiting payment')}</p>
            <p className="text-[10px] text-emerald-400/70 mt-0.5">
              {detail.status === 'AWAITING_PAYMENT'
                ? t('A payment was started for this order but never finished. Try again to pay and confirm it.')
                : t('The seller has accepted your order. Pay to confirm it.')}
            </p>
          </div>
          <button disabled={confirming} onClick={handleRetryPayment}
            className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold transition-colors disabled:opacity-50">
            {confirming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
            {confirming ? t('Redirecting…') : t('Pay & Confirm')}
          </button>
        </div>
      )}
      {FAILED_STATUSES.includes(detail.status) && <CheckoutErrorNote transaction={detail} />}
      {detail.status === 'CONFIRM_SENT' && (
        <div className="rounded-xl border border-amber-500/20 px-4 py-3 bg-amber-500/5 flex items-center gap-2 text-xs text-amber-300">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t('Confirming your order with the seller…')}
        </div>
      )}



      {/* IDs */}
      <div className="rounded-xl border border-white/[0.07] px-4 py-3 space-y-2" style={{ background: 'rgba(255,255,255,0.02)' }}>
        <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-2">{t('Transaction')}</p>
        <div className="flex items-start justify-between gap-2">
          <span className="text-[11px] text-slate-500 shrink-0">{t('Txn ID')}</span>
          <span className="text-[11px] font-mono text-slate-300 break-all text-right">{detail.transaction_id}</span>
        </div>
        {bestContract?.id && (
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] text-slate-500 shrink-0">{t('Contract ID')}</span>
            <span className="text-[11px] font-mono text-slate-300 break-all text-right">{bestContract.id}</span>
          </div>
        )}
      </div>

      {/* Items + cancellation */}
      {bestContract?.items?.length > 0 && (
        <OrderItemsCard txnId={txnId} order={bestContract} txnStatus={detail.status} deliveredAt={deliveredAt}
          onChanged={() => setReloadKey(k => k + 1)} />
      )}

      {/* Price / Breakup */}
      {bestContract?.price !== null && bestContract?.price !== undefined && (
        <div className="rounded-xl border border-white/[0.07] overflow-hidden" style={{ background: 'rgba(255,255,255,0.02)' }}>
          <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center gap-2">
            <CreditCard className="w-3.5 h-3.5 text-slate-500" />
            <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500">{t('Payment')}</p>
          </div>
          <div className="px-4 py-3 space-y-1.5">
            {keyedRows(bestContract.breakup, lineKey).map(([key, b]) => (
              <div key={key} className="flex justify-between text-xs">
                <span className="text-slate-400">{b.title}</span>
                <span className={b.amount < 0 ? 'text-emerald-400' : 'text-slate-300'}>{fmt(b.amount, bestContract.currency)}</span>
              </div>
            ))}
            <div className="flex justify-between pt-2 border-t border-white/[0.06]">
              <span className="text-sm font-bold text-white">{t('Total')}</span>
              <span className="text-sm font-bold text-emerald-300">{fmt(bestContract.price, bestContract.currency)}</span>
            </div>
            <FinderFeeRow amount={bestContract.finderFee} currency={bestContract.currency} />
          </div>
        </div>
      )}

      {/* Buyer / Seller */}
      {(bestContract?.buyer || bestContract?.seller) && (
        <div className="rounded-xl border border-white/[0.07] overflow-hidden" style={{ background: 'rgba(255,255,255,0.02)' }}>
          <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center gap-2">
            <User className="w-3.5 h-3.5 text-slate-500" />
            <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500">{t('Participants')}</p>
          </div>
          <div className="divide-y divide-white/[0.04]">
            {[bestContract.buyer && { role: t('Buyer'), p: bestContract.buyer }, bestContract.seller && { role: t('Seller'), p: bestContract.seller }].filter(Boolean).map(({ role, p }) => (
              <div key={role} className="px-4 py-2.5">
                <p className="text-[10px] text-slate-500 mb-1 uppercase tracking-wider">{role}</p>
                <p className="text-sm text-white font-medium">{p.descriptor?.name || p.contact?.name || '—'}</p>
                {p.contact?.phone && <p className="text-xs text-slate-400">{p.contact.phone}</p>}
                {p.contact?.email && <p className="text-xs text-slate-400">{p.contact.email}</p>}
                {p.location?.address && <p className="text-xs text-slate-500 mt-0.5">{p.location.address}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Timeline */}
      {snaps.length > 0 && (
        <div className="rounded-xl border border-white/[0.07] overflow-hidden" style={{ background: 'rgba(255,255,255,0.02)' }}>
          <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-slate-500" />
            <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500">{t('Order Timeline')}</p>
          </div>
          <div className="px-4 py-3 space-y-3">
            {keyedRows(snaps, s => `${s.action}@${s.created_at}`).map(([key, s], i) => {
              const al = ACTION_LABELS[s.action] || { icon: '•', label: s.action, color: 'text-slate-500' };
              let displayLabel = ACTION_LABELS[s.action] ? t(al.label) : al.label;
              let displayIcon = al.icon;
              let displayColor = al.color;
              
              if (s.action === 'on_status' || s.action === 'on_update' || s.action === 'update') {
                const parsedSn = parseContractDetail(s.contract);
                const fs = parsedSn.fulfillmentStatus?.toLowerCase() || '';
                
                if (fs === 'packed') {
                  displayLabel = t('Order Packed');
                  displayIcon = '📦';
                  displayColor = 'text-orange-400';
                } else if (fs === 'shipped') {
                  displayLabel = t('Order Shipped');
                  displayIcon = '🚚';
                  displayColor = 'text-blue-400';
                } else if (fs === 'delivered') {
                  displayLabel = t('Order Delivered');
                  displayIcon = '📬';
                  displayColor = 'text-emerald-400';
                } else if (fs === 'return_initiated') {
                  displayLabel = t('Return Requested');
                  displayIcon = '🔄';
                  displayColor = 'text-purple-400';
                } else if (fs === 'return_approved') {
                  displayLabel = t('Return Approved');
                  displayIcon = '✅';
                  displayColor = 'text-emerald-400';
                } else if (fs === 'return_rejected') {
                  displayLabel = t('Return Rejected');
                  displayIcon = '❌';
                  displayColor = 'text-rose-400';
                }
              }
              
              return (
                <div key={key} className="flex items-start gap-3">
                  <div className="flex flex-col items-center shrink-0">
                    <div className={`w-7 h-7 rounded-full flex items-center justify-center text-base bg-slate-800 border border-white/[0.07] ${displayColor}`}>
                      {displayIcon}
                    </div>
                    {i < snaps.length - 1 && <div className="w-px h-4 bg-white/[0.06] mt-1" />}
                  </div>
                  <div className="flex-1 pb-1">
                    <p className={`text-xs font-semibold ${displayColor}`}>{displayLabel}</p>
                    <p className="text-[10px] text-slate-600">{fmtOrderDate(s.created_at)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────── Payload viewer ────────────────────────────── */
// Same as bpp-frontend's message log: a collapsible JSON tree -- click the
// ▸/▾ toggle (or a folded {…} summary) on any object or array to fold it;
// everything starts expanded.
function JsonNode({ name, value, depth, last }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(true);
  const isArr = Array.isArray(value);
  const isObj = value !== null && typeof value === 'object';
  const comma = last ? '' : ',';
  const label = name !== undefined && (
    <><span className="text-sky-300">"{name}"</span><span className="text-slate-500">: </span></>
  );
  const indent = { paddingLeft: depth ? 14 : 0 };

  if (!isObj) {
    const color = typeof value === 'string' ? 'text-emerald-300'
      : typeof value === 'number' ? 'text-amber-300'
        : typeof value === 'boolean' ? 'text-violet-300' : 'text-slate-500';
    return <div style={indent}>{label}<span className={color}>{JSON.stringify(value)}</span><span className="text-slate-500">{comma}</span></div>;
  }

  const entries = isArr ? value.map((v, i) => [i, v]) : Object.entries(value);
  const [openCh, closeCh] = isArr ? ['[', ']'] : ['{', '}'];
  const toggle = e => { e.stopPropagation(); setOpen(o => !o); };
  const toggler = entries.length > 0 && (
    <button onClick={toggle} className="inline-block w-3 -ml-3 text-slate-500 hover:text-cyan-400" aria-label={open ? t('Collapse') : t('Expand')}>
      {open ? '▾' : '▸'}
    </button>
  );

  if (!entries.length) {
    return <div style={indent}>{label}<span className="text-slate-400">{openCh}{closeCh}</span><span className="text-slate-500">{comma}</span></div>;
  }

  if (!open) {
    return (
      <div style={indent}>
        {toggler}{label}
        <button onClick={toggle} className="text-slate-400 hover:text-cyan-400">
          {openCh}<span className="px-1 text-slate-500 italic">{t(isArr ? '{count} items' : '{count} keys', { count: entries.length })}</span>{closeCh}
        </button>
        <span className="text-slate-500">{comma}</span>
      </div>
    );
  }

  return (
    <div style={indent}>
      <div>{toggler}{label}<span className="text-slate-400">{openCh}</span></div>
      {entries.map(([k, v], i) => (
        <JsonNode key={k} name={isArr ? undefined : k} value={v} depth={depth + 1} last={i === entries.length - 1} />
      ))}
      <div><span className="text-slate-400">{closeCh}</span><span className="text-slate-500">{comma}</span></div>
    </div>
  );
}

// One message opened: request / response tabs, the error if any, and the
// payload as a collapsible tree with copy-to-clipboard.
function PayloadPanel({ message: m }) {
  const { t } = useI18n();
  const tabs = [
    { id: 'request', label: m.direction === 'OUTBOUND' ? t('Request sent') : t('Message received'), data: m.request_payload },
    ...(m.response_payload != null ? [{ id: 'response', label: m.direction === 'OUTBOUND' ? t('Response received') : t('Response sent'), data: m.response_payload }] : []),
  ];
  const [tab, setTab] = useState('request');
  const [copied, setCopied] = useState(false);
  const current = tabs.find(x => x.id === tab) || tabs[0];
  const text = current.data == null ? '' : JSON.stringify(current.data, null, 2);

  const copy = async e => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked */ }
  };

  return (
    <div className="rounded-lg border border-white/[0.07] bg-slate-950/60 overflow-hidden" role="presentation" onClick={e => e.stopPropagation()}>
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-white/[0.06] flex-wrap">
        <div className="flex gap-1">
          {tabs.map(x => (
            <button key={x.id} onClick={() => setTab(x.id)}
              className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${current.id === x.id ? 'text-white bg-white/[0.08]' : 'text-slate-400 hover:text-slate-200'}`}>
              {x.label}
            </button>
          ))}
        </div>
        {text && (
          <button onClick={copy} className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white transition-colors">
            {copied ? <CheckCircle2 className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />} {copied ? t('Copied') : t('Copy')}
          </button>
        )}
      </div>
      {text ? (
        <div className="max-h-[28rem] overflow-auto p-2.5 text-[10.5px] leading-relaxed font-mono text-slate-300 whitespace-pre">
          <JsonNode value={current.data} depth={0} last />
        </div>
      ) : (
        <div className="p-2.5 text-xs text-slate-500">{t('No payload recorded')}</div>
      )}
    </div>
  );
}

/* ─────────────────────────── MessageLogPanel ────────────────────────────── */
// The buyer's own Beckn messages (GET /messages): their searches (discover /
// on_discover) and every message of their orders, newest first. Each row
// opens to the request sent and the response received, like the BPP's log.
const MESSAGE_KINDS = ['ALL', 'DISCOVER', 'ORDERS'];
const isDiscover = a => a === 'discover' || a === 'on_discover';

function MessageLogPanel() {
  const { t, locale } = useI18n();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [kind, setKind] = useState('ALL');
  const [dir, setDir] = useState('ALL');
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(() => new Set());

  const load = useCallback(async (silent = false) => {
    if (!silent) { setLoading(true); setError(null); }
    try {
      const r = await apiFetch('/messages?limit=200');
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
      setItems((await r.json()).items || []);
    } catch (e) {
      if (!silent) setError(e.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]); // load reports its own errors
  useLive(() => load(true));

  const toggle = id => setOpen(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const shown = items.filter(m =>
    (kind === 'ALL' || (kind === 'DISCOVER') === isDiscover(m.action)) &&
    (dir === 'ALL' || m.direction === dir) &&
    (!filter || m.action.includes(filter.toLowerCase()) || (m.transaction_id || '').includes(filter.trim())));
  const acks = shown.filter(m => m.ack_status === 'ACK').length;
  const nacks = shown.filter(m => m.ack_status === 'NACK').length;
  const when = ts => new Date(ts).toLocaleString(locale, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const pill = (active) => `px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${active ? 'text-white' : 'text-slate-400 hover:text-slate-200'}`;
  const pillStyle = active => (active ? { background: 'linear-gradient(135deg,#00b8e6,#1e2fa0)' } : {});

  return (
    <div className="flex-1 flex flex-col overflow-hidden" data-tour="message-log">
      <div className="shrink-0 px-4 pt-3 pb-2 space-y-2 border-b border-white/[0.06]">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex gap-1 p-0.5 rounded-xl bg-white/[0.04] border border-white/[0.07]">
            {MESSAGE_KINDS.map(k => (
              <button key={k} onClick={() => setKind(k)} className={pill(kind === k)} style={pillStyle(kind === k)}>
                {t({ ALL: 'All', DISCOVER: 'Discover', ORDERS: 'Orders' }[k])}
              </button>
            ))}
          </div>
          <div className="flex gap-1 p-0.5 rounded-xl bg-white/[0.04] border border-white/[0.07]">
            {['ALL', 'OUTBOUND', 'INBOUND'].map(d => (
              <button key={d} onClick={() => setDir(d)} className={pill(dir === d)} style={pillStyle(dir === d)}>
                {t({ ALL: 'Both', OUTBOUND: 'Sent', INBOUND: 'Received' }[d])}
              </button>
            ))}
          </div>
          <button onClick={() => load()} title={t('Refresh')}
            className="ml-auto p-1.5 rounded-lg text-slate-400 hover:text-white border border-white/[0.08]">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
            <input value={filter} onChange={e => setFilter(e.target.value)} placeholder={t('Filter by action or txn ID…')}
              className="w-full bg-slate-900 border border-white/[0.08] rounded-lg pl-8 pr-2 py-1.5 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-cyan-500/40" />
          </div>
          <span className="shrink-0 text-[11px] text-slate-500 tabular-nums">
            {shown.length} · <span className="text-emerald-400">{acks} ACK</span> · <span className="text-rose-400">{nacks} NACK</span>
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
        {loading && items.length === 0 && (
          <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 text-cyan-400 animate-spin" /></div>
        )}
        {error && <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
        {!loading && !error && shown.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-16 text-slate-500">
            <MessageSquare className="w-10 h-10 opacity-20" />
            <p className="text-sm">{t('No messages yet')}</p>
            <p className="text-xs opacity-60">{t('Your searches and orders send Beckn messages; they appear here.')}</p>
          </div>
        )}
        {shown.map(m => {
          const isOpen = open.has(m.id);
          const ack = m.ack_status === 'ACK' ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
            : m.ack_status === 'NACK' ? 'text-rose-300 bg-rose-500/10 border-rose-500/25' : 'text-slate-400 bg-white/5 border-white/10';
          return (
            <div key={m.id} className="rounded-xl border border-white/[0.07] overflow-hidden" style={{ background: 'rgba(255,255,255,0.025)' }}>
              <button onClick={() => toggle(m.id)} className="w-full text-left px-3 py-2.5 flex items-center gap-2 hover:bg-white/[0.03]">
                <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-slate-500 transition-transform ${isOpen ? 'rotate-180 text-cyan-400' : ''}`} />
                <span className={`shrink-0 text-[10px] font-bold ${m.direction === 'OUTBOUND' ? 'text-cyan-300' : 'text-violet-300'}`}>
                  {m.direction === 'OUTBOUND' ? '→' : '←'}
                </span>
                <span className="font-mono text-xs font-semibold text-white">{m.action}</span>
                {m.ack_status && <span className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded border ${ack}`}>{m.ack_status}</span>}
                <span className="font-mono text-[10px] text-slate-500 truncate" title={m.transaction_id}>{(m.transaction_id || '').slice(0, 8)}</span>
                <span className="ml-auto shrink-0 text-[10px] text-slate-500 tabular-nums">{when(m.created_at)}</span>
              </button>
              {isOpen && (
                <div className="px-3 pb-3 space-y-2">
                  {m.error_message && <p className="text-[11px] text-rose-300 break-words">{m.error_message}</p>}
                  <p className="text-[10px] text-slate-500 break-all">
                    {t('Txn ID')}: <span className="font-mono text-slate-400">{m.transaction_id}</span>
                    {m.url && <> · <span className="font-mono">{m.url}</span></>}
                    {m.processing_duration_ms != null && <> · {m.processing_duration_ms} ms</>}
                  </p>
                  <PayloadPanel message={m} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function OrderHistoryDrawer({ open, onClose }) {
  const { t, locale } = useI18n();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const [tab, setTab] = useState('orders'); // orders | messages
  const limit = 10;

  const load = useCallback(async (p = 1, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const r = await apiFetch(`/orders?page=${p}&limit=${limit}`);
      if (!r.ok) throw new Error(await r.text());
      const d = await r.json();
      setOrders(d.items || []);
      setTotal(d.total || 0);
      setPage(p);
    } catch (e) {
      console.error('orders fetch', e);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);
  // Live while the order list is showing (the detail panel refreshes itself).
  useLive(() => load(page, true), open && tab === 'orders' && !selectedId);

  useEffect(() => {
    if (open) { void load(1); setSelectedId(null); setTab('orders'); } // load logs its own errors
  }, [open, load]);

  const totalPages = Math.ceil(total / limit);
  const statusStyle = (s) => STATUS_COLORS[s] || { bg: 'bg-slate-700/40', text: 'text-slate-400', border: 'border-slate-600/30' };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40" onClick={onClose} />
          <motion.aside
            initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 300 }}
            className={`fixed right-0 top-0 h-full w-full glass z-50 flex flex-col shadow-2xl overflow-hidden transition-[max-width] duration-300 ${tab === 'messages' ? 'max-w-2xl' : 'max-w-md'}`}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07] shrink-0">
              <div className="flex items-center gap-2">
                {selectedId ? (
                  <button onClick={() => setSelectedId(null)} className="text-slate-400 hover:text-white transition-colors mr-1">
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                ) : null}
                <History className="w-5 h-5 text-cyan-400" />
                <h2 className="text-lg font-bold text-white">
                  {selectedId ? t('Order Detail') : tab === 'messages' ? t('Message Log') : t('Order History')}
                </h2>
                {!selectedId && tab === 'orders' && total > 0 && (
                  <span className="bg-cyan-500/20 text-cyan-400 text-xs font-bold px-2 py-0.5 rounded-full">{total}</span>
                )}
              </div>
              <button onClick={onClose} className="text-slate-400 hover:text-white transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Orders | Message Log */}
            {!selectedId && (
              <div className="shrink-0 flex gap-1 px-4 pt-3" role="tablist">
                {[['orders', t('Orders'), History], ['messages', t('Message Log'), MessageSquare]].map(([id, label, Icon]) => (
                  <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} data-tour={`tab-${id}`}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${tab === id ? 'text-white' : 'text-slate-400 hover:text-slate-200 bg-white/[0.04]'}`}
                    style={tab === id ? { background: 'linear-gradient(135deg,#00b8e6,#1e2fa0)' } : {}}>
                    <Icon className="w-3.5 h-3.5" /> {label}
                  </button>
                ))}
              </div>
            )}

            {/* Detail panel */}
            <AnimatePresence mode="wait">
              {!selectedId && tab === 'messages' ? (
                <motion.div key="messages" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  className="flex-1 flex flex-col overflow-hidden">
                  <MessageLogPanel />
                </motion.div>
              ) : selectedId ? (
                <motion.div key="detail" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }}
                  className="flex-1 flex flex-col overflow-hidden">
                  <OrderDetailPanel txnId={selectedId} onBack={() => setSelectedId(null)} />
                </motion.div>
              ) : (
                <motion.div key="list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  className="flex-1 flex flex-col overflow-hidden" data-tour="orders-list">

                  {/* Order list */}
                  <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
                    {loading && (
                      <div className="flex items-center justify-center py-16">
                        <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
                      </div>
                    )}

                    {!loading && orders.length === 0 && (
                      <div className="flex flex-col items-center gap-3 py-20 text-slate-500">
                        <Package className="w-12 h-12 opacity-20" />
                        <p className="text-sm">{t('No orders yet')}</p>
                        <p className="text-xs opacity-60">{t('Your orders will appear here')}</p>
                      </div>
                    )}

                    {!loading && orders.map(order => {
                      const sc = statusStyle(order.status);
                      return (
                        <button key={order.transaction_id}
                          onClick={() => setSelectedId(order.transaction_id)}
                          className="w-full text-left rounded-xl border border-white/[0.07] px-4 py-3 flex items-center gap-3 hover:bg-white/[0.04] active:scale-[0.99] transition-all"
                          style={{ background: 'rgba(255,255,255,0.025)' }}>
                          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${sc.bg}`}>
                            <Package className={`w-4 h-4 ${sc.text}`} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-semibold text-white truncate">
                                {order.item_name || t('Order #{id}', { id: order.transaction_id.slice(0, 8) })}
                              </p>
                              <span className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${sc.bg} ${sc.text} ${sc.border}`}>
                                {txnStatusLabel(t, order.status)}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 mt-0.5 flex-wrap">
                              {order.item_price > 0 && (
                                <span className="text-xs font-semibold text-emerald-300">
                                  {order.currency} {order.item_price.toLocaleString(locale)}
                                </span>
                              )}
                              <span className="text-[10px] text-slate-600">
                                <Clock className="inline w-2.5 h-2.5 mr-0.5" />{fmtOrderDate(order.created_at)}
                              </span>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-600 shrink-0" />
                        </button>
                      );
                    })}
                  </div>

                  {/* Pagination */}
                  {totalPages > 1 && (
                    <div className="shrink-0 flex items-center justify-between px-5 py-3 border-t border-white/[0.06]">
                      <button onClick={() => load(page - 1)} disabled={page <= 1}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-400 border border-white/[0.08] hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors">
                        ← {t('Prev')}
                      </button>
                      <span className="text-xs text-slate-500">{t('Page {page} of {total}', { page, total: totalPages })}</span>
                      <button onClick={() => load(page + 1)} disabled={page >= totalPages}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-400 border border-white/[0.08] hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors">
                        {t('Next')} →
                      </button>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

/* ─────────────────────────── App ────────────────────────────────────────── */
/* ── Guided tour ────────────────────────────────────────────────────────── */
// The ordering part is hands-on: the buyer clicks the real buttons (Auto-fill
// does the typing) and ends up with a sample order placed with a seller.
const TOUR_DONE_KEY = 'bap.tourDone';
const statusIn = (...list) => ({ status }) => list.includes(status);
const PLACED = ['CONFIRMED', 'COMPLETE', 'STATUS_SENT', 'CANCEL_SENT', 'CANCELLED', 'RATE_SENT', 'SUPPORT_SENT'];

// Statuses where a request is out and the seller's on_* answer will move the
// order on -- the only time the checkout polls bap (see "Transaction
// polling"). RATE_SENT / SUPPORT_SENT are left out on purpose: on_rate and
// on_support don't change the status, so waiting on them would never end.
const WAITING_STATUSES = ['SELECT_SENT', 'INIT_SENT', 'CONFIRM_SENT', 'STATUS_SENT', 'CANCEL_SENT', 'UPDATE_SENT'];
// Longer than any normal round trip, including onix's cold-cache delays
// (10-35s+) and the 90s proxy timeout on the request that started it.
const POLL_TIMEOUT_MS = 120_000;
// After "Back to Merchant" before paying on DOKU: long enough for a
// notification that is already on its way (normally ~1s), no longer.
const BACK_TO_MERCHANT_CHECK_MS = 6_000;
const tourSteps = t => [
  { eyebrow: t('Welcome'), title: t('Shop the ION network'),
    body: <p>{t("This buyer app shows products from every seller on the ION network in one place. This tour shows how it works, and you'll place a sample order along the way. It takes about two minutes.")}</p> },
  { eyebrow: t('Search'), target: 'search', title: t('Search'),
    body: <p>{t('Search by product name. The search runs across every seller on the network.')}</p> },
  { eyebrow: t('Browse'), target: 'filters', title: t('Categories and sorting'),
    body: <p>{t('Narrow the list by category, or sort by price or name. Tap any product card to see its details, offer, and return and cancellation policies.')}</p> },

  { eyebrow: t('Order · {n} of 3', { n: 1 }), target: 'add-first', action: 'click', waitLabel: t('Click ADD'),
    skip: { label: t('Skip this part'), to: 'orders' }, title: t("Let's place an order"),
    body: <><p>{rich(t('Click <b>ADD</b> on the first product to put it in your cart.'))}</p><p className="text-slate-400">{t('No products? A seller has to publish a catalog first, from the BPP app.')}</p></> },
  { eyebrow: t('Order · {n} of 3', { n: 1 }), target: 'view-cart', until: s => s.isCartOpen, waitLabel: t('Click View Cart'),
    title: t('Open your cart'),
    body: <p>{rich(t('Your cart can hold products from different sellers. Click <b>View Cart</b>.'))}</p> },
  { eyebrow: t('Order · {n} of 3', { n: 2 }), target: 'checkout', until: s => s.cartCheckout, waitLabel: t('Click Checkout'),
    title: t('Check out'),
    body: <p>{rich(t('Click <b>Proceed to Checkout</b>. The app asks the seller for a <b>quote</b>: live price, stock, tax and delivery.'))}</p> },
  { eyebrow: t('Order · {n} of 3', { n: 2 }), target: 'checkout-stepper', until: statusIn('QUOTE_RECEIVED', 'INIT_SENT', 'INIT_RECEIVED', 'CONFIRM_SENT', ...PLACED),
    waitLabel: t('Waiting for the seller…'), title: t('Getting a quote'),
    body: <p>{t('The seller is working out your quote. This usually takes a second or two.')}</p> },
  { eyebrow: t('Order · {n} of 3', { n: 3 }), target: 'billing-autofill', action: 'click', waitLabel: t('Click Auto-fill'),
    title: t('Your details'),
    body: <p>{rich(t("The quote shows the seller's price, tax and delivery. Below it, enter who the order is for and where to deliver it. Click <b>Auto-fill</b> for a sample address."))}</p> },
  { eyebrow: t('Order · {n} of 3', { n: 3 }), target: 'init', until: statusIn(...PLACED), waitLabel: t('Click Place Order'),
    title: t('Place the order'),
    body: <><p>{rich(t('Click <b>Place Order</b>. The app agrees the final terms with the seller and places the order in one go.'))}</p><p className="text-slate-400">{t('The payment gateway holds your payment until the order is settled with the seller.')}</p></> },
  { eyebrow: t('Order placed'), target: 'order-placed', title: t('Order placed!'),
    body: <p>{t("The seller has your order. Its items are listed below. You can cancel the whole order, or just some items, if the seller's policy allows it.")}</p> },
  { eyebrow: t('Order placed'), target: 'order-actions', title: t('After you order'),
    body: <p>{rich(t('<b>Refresh Status</b> checks for updates, <b>Rate Order</b> tells the seller how it went, and <b>Get Support</b> raises a ticket with them.'))}</p> },
  { eyebrow: t('Order placed'), target: 'continue', action: 'click', waitLabel: t('Click Continue Shopping'),
    title: t('Back to the shop'),
    body: <p>{rich(t('Click <b>Continue Shopping</b>. Your order is saved in your order history.'))}</p> },

  { id: 'orders', eyebrow: t('Orders'), target: 'orders-button', closeDrawers: true, until: s => s.isOrdersOpen, waitLabel: t('Click Orders'),
    title: t('Your orders'),
    body: <p>{rich(t('Every order you place is kept here. Click <b>Orders</b>.'))}</p> },
  { eyebrow: t('Orders'), target: 'orders-list', title: t('Order history'),
    body: <p>{t("Tap an order to see its status, delivery progress and items. From there you can cancel, or return items once they're delivered, within the seller's return window.")}</p> },
  { eyebrow: t('Done'), target: 'tour-button', closeDrawers: true, title: t("You're all set"),
    body: <p>{t('Happy shopping! You can run this tour again any time from here, and switch between English and Bahasa Indonesia with EN | ID next to it.')}</p> },
];

export default function App() {
  const { t } = useI18n();
  const steps = useMemo(() => tourSteps(t), [t]);
  const [catalog, setCatalog] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [providerQuery, setProviderQuery] = useState('');
  const [cart, setCart] = useState([]);
  const [transaction, setTransaction] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isOrdersOpen, setIsOrdersOpen] = useState(false);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [cartCheckout, setCartCheckout] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [error, setError] = useState(null);
  // Sellers whose catalogs were left out of the last search because their
  // data was rejected (bap's discover "warnings", see discover_status.go),
  // and whether the search failed because no results arrived at all.
  const [searchWarnings, setSearchWarnings] = useState([]);
  const [searchNoResponse, setSearchNoResponse] = useState(false);
  const [activeCategory, setActiveCategory] = useState('All');
  const [sortBy, setSortBy] = useState('default');
  const [billing, setBilling] = useState({ ...EMPTY_BILLING });
  const debounceRef = useRef(null);
  const [authReady, setAuthReady] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  // guest: browsing without a login, which only a QR packet allows.
  const [guest, setGuest] = useState(false);
  // The QR packet on show ({id, scanId, loading, title, merchant, items,
  // unavailable}); null when browsing normally.
  const [packet, setPacket] = useState(null);
  // The cart a QR visit opens on, filled with live prices when the packet's
  // products arrive: {all: true} (a fresh scan: every product, once each) or
  // {lines, checkout: true} (back from the login: the cart the login URL
  // carried, then straight on to checkout). The packet loader adds merchant
  // and ids.
  const pendingCartRef = useRef(null);
  // No tour over a QR buyer's packet or restored cart.
  const skipTourRef = useRef(false);

  // Gate on a token before rendering anything real. There's no login UI
  // here at all -- landing-page is the single entry point (see
  // src/auth.js); a visit with no token, ever, redirects there.
  useEffect(() => {
    if (window.location.pathname === `${basePath}logout`) {
      clearToken(); // loaded in a hidden iframe from landing-page's logout button
      return;
    }
    captureTokenFromUrl();
    const entry = packetEntry();
    if (!getToken()) {
      if (!entry) {
        redirectToLogin();
        return;
      }
      // A QR buyer sees the packet first; checkout asks for the login.
      setGuest(true);
    }
    if (entry) {
      skipTourRef.current = true;
      setPacket({ ...entry, loading: true });
      // A QR visit opens on the cart: every product of the packet once, or,
      // back from the login, the cart the login URL carried.
      const params = new URLSearchParams(window.location.search);
      if (params.has('cart')) {
        const lines = parsePacketCart(params.get('cart'));
        params.delete('cart');
        window.history.replaceState({}, '', window.location.pathname + (params.toString() ? `?${params}` : '') + window.location.hash);
        takeGuestCart(); // this browser's own copy is not needed any more
        pendingCartRef.current = lines.length ? { lines, checkout: true } : { all: true };
      } else {
        pendingCartRef.current = { all: true };
      }
    } else {
      // Back from the login a guest's checkout asked for: the cart again.
      const saved = takeGuestCart();
      if (saved) {
        skipTourRef.current = true;
        setCart(saved.cart);
        if (saved.packet?.id) setPacket({ id: saved.packet.id, scanId: saved.packet.scanId || '', loading: true });
        setIsCartOpen(true);
      }
    }
    setAuthReady(true);

    // Resuming after a DOKU Checkout redirect: DOKU's order.callback_url
    // (see goToDokuCheckout) sends the browser back here once the buyer is
    // done on DOKU's hosted page. Landing on the domain root with a query
    // param, not a nested path/route -- a full top-level navigation to a
    // nested path (e.g. /payment/return) would resolve this build's
    // relative vite asset base against that nested path and never load the
    // app at all (see service.go's returnURL comment). A full top-level
    // navigation away and back loses all React state, so pick the
    // checkout/polling UI back up on the pending transaction instead of
    // showing the normal landing screen. The real payment outcome comes
    // from DOKU's notification webhook (bap-application), not this
    // redirect -- this only restores the UI; the transaction-status poll
    // below takes it from here.
    if (new URLSearchParams(window.location.search).get('doku_return') === '1') {
      // doku_back=1: the buyer used "Back to Merchant" on DOKU's main page,
      // before paying (bap's callback_url) -- check only briefly, in case
      // they did pay, then offer a retry instead of a 2-minute spinner.
      const leftBeforePaying = new URLSearchParams(window.location.search).get('doku_back') === '1';
      let txnId = null;
      try { txnId = localStorage.getItem(PENDING_PAYMENT_TXN_KEY); } catch { /* storage blocked */ }
      if (!txnId) txnId = new URLSearchParams(window.location.search).get('transaction_id');
      if (txnId) {
        // checkingPayment: poll bap (see "Transaction polling") until DOKU's
        // notification moves the order past AWAITING_PAYMENT -- it may land
        // before or a few seconds after this redirect. If it never does
        // within POLL_TIMEOUT_MS, the flag is cleared and the buyer sees the
        // retry button instead of a permanent spinner.
        setTransaction({
          id: txnId, status: 'AWAITING_PAYMENT', placing: false, checkingPayment: true,
          checkDeadlineMs: leftBeforePaying ? BACK_TO_MERCHANT_CHECK_MS : POLL_TIMEOUT_MS,
        });
        // Put back the cart and billing details this order was placed with
        // (saved by handleInitiatePayment), only if they belong to it.
        try {
          const snap = JSON.parse(localStorage.getItem(PENDING_PAYMENT_CART_KEY) || 'null');
          if (snap?.txnId === txnId) {
            if (Array.isArray(snap.cart)) setCart(snap.cart);
            if (snap.billing) setBilling({ ...EMPTY_BILLING, ...snap.billing });
          }
        } catch { /* storage blocked or bad JSON: nothing to restore */ }
        setCartCheckout(true);
        setIsCartOpen(true);
      }
      try { localStorage.removeItem(PENDING_PAYMENT_TXN_KEY); } catch { /* storage blocked */ }
      try { localStorage.removeItem(PENDING_PAYMENT_CART_KEY); } catch { /* storage blocked */ }
      window.history.replaceState(null, '', basePath || '/');
    }
  }, []);

  /* ── Discover ─────────────────────────────────────────────────────────── */
  // A newer search must never let an older, slower one overwrite its
  // results once it lands -- the old request is aborted outright, and
  // if it was already in flight past that point, its AbortError is
  // ignored rather than clearing what the newer search just showed.
  const discoverAbortRef = useRef(null);
  // resourceIds, when given, asks only for those products (a scanned QR
  // packet's): the BAP sends them as one JSONPath filter on resource ids.
  const discover = useCallback((q = '', provider = '', resourceIds = []) => {
    discoverAbortRef.current?.abort();
    const controller = new AbortController();
    discoverAbortRef.current = controller;

    setIsSearching(true);
    setError(null);
    setSearchWarnings([]);
    setSearchNoResponse(false);
    let path = `/discover`;
    const params = new URLSearchParams();
    if (q.trim()) params.append('q', q.trim());
    if (provider.trim()) params.append('provider_name', provider.trim());
    resourceIds.forEach(id => params.append('resource_id', id));
    if (params.toString()) path += `?${params.toString()}`;

    apiFetch(path, { signal: controller.signal })
      .then(async r => {
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw Object.assign(new Error(`Status ${r.status}`), { status: r.status, body });
        }
        return r.json();
      })
      .then(data => {
        // /api/v1/discover now returns the catalog result directly, whether
        // DISCOVER_METHOD routed it via DiscoverSync (a direct call to
        // discovery-service) or Discover (async via onix-bap, blocked on
        // internal/discoverwait until on_discover arrives) -- both are
        // synchronous from the browser's point of view, so no more polling
        // /discover/results/:message_id here.
        const found = parseCatalogs(data);
        setCatalog(found);
        // A QR visit's cart (see pendingCartRef), with live prices.
        const pending = pendingCartRef.current;
        if (pending?.merchant) {
          pendingCartRef.current = null;
          const product = id => found.find(p => p.id === id && p.bppId === pending.merchant.bpp_id && p.providerId === pending.merchant.provider_id);
          const lines = pending.lines || (pending.ids || []).map(id => ({ id, qty: 1 }));
          const items = lines
            .map(l => ({ qty: l.qty, product: product(l.id) }))
            .filter(l => l.product)
            .map(l => ({ ...l.product, qty: l.qty }));
          if (items.length) {
            setCart(items);
            setIsCartOpen(true);
            if (pending.checkout && getToken()) selectItemsRef.current?.(items);
          }
        }
        setSearchWarnings(Array.isArray(data?.warnings) ? data.warnings : []);
        setActiveCategory('All');
        setIsSearching(false);
      })
      .catch(e => {
        if (e.name === 'AbortError') return; // superseded by a newer search
        setCatalog([]);
        setIsSearching(false);
        if (e.body?.code === 'DISCOVER_REJECTED') {
          // Every matching seller's data was rejected: show why, as a
          // search with no results rather than a network error.
          setSearchWarnings(Array.isArray(e.body.warnings) ? e.body.warnings : []);
          if (!e.body.warnings?.length) setError(e.body.error || e.message);
          return;
        }
        if (e.body?.code === 'DISCOVER_NO_RESPONSE') setSearchNoResponse(true);
        setError(e.message);
      });
  }, []);

  // First search once the buyer is signed in.
  const discoveredRef = useRef(false);
  useEffect(() => {
    if (!authReady || discoveredRef.current) return;
    discoveredRef.current = true;
    if (!packet) discover(); // a packet searches for its own products (below)
  }, [authReady, discover, packet]);

  /* ── QR packet ────────────────────────────────────────────────────────── */
  // Loads the packet (public, no login), then asks the network for exactly
  // its products: the packet names them, the search brings live prices.
  useEffect(() => {
    if (!authReady || !packet?.loading) return;
    const ctrl = new AbortController();
    fetch(`${API_BASE}/qr/packets/${encodeURIComponent(packet.id)}`, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
      .then(async r => {
        const d = await r.json().catch(() => null);
        if (!r.ok || !d) throw new Error(d?.error || `Status ${r.status}`);
        return d;
      })
      .then(d => {
        if (d.status !== 'ACTIVE' || !d.merchant) {
          setPacket(p => ({ ...p, loading: false, unavailable: true }));
          discover();
          return;
        }
        setPacket(p => ({ ...p, loading: false, title: d.title, merchant: d.merchant, items: d.items || [] }));
        const ids = [...new Set((d.items || []).map(i => i.match_value).filter(Boolean))];
        if (pendingCartRef.current) Object.assign(pendingCartRef.current, { merchant: d.merchant, ids });
        if (ids.length) discover('', '', ids);
        else discover('', d.merchant.name || d.merchant.provider_id || '');
      })
      .catch(e => {
        if (e.name === 'AbortError') return;
        setPacket(p => ({ ...p, loading: false, unavailable: true }));
        discover();
      });
    return () => ctrl.abort();
  }, [authReady, packet?.id, packet?.loading, discover]);

  // leavePacket goes back to browsing the whole network.
  const leavePacket = () => {
    setPacket(null);
    discover(searchQuery, providerQuery);
  };

  /* ── Guided tour ──────────────────────────────────────────────────────── */
  // Opens by itself on a buyer's first visit; "Tour" in the header reruns it.
  useEffect(() => {
    if (!authReady || skipTourRef.current) return;
    let done = false;
    try { done = localStorage.getItem(TOUR_DONE_KEY) === '1'; } catch { /* storage blocked */ }
    if (!done) setTourOpen(true);
  }, [authReady]);
  const closeTour = useCallback(() => {
    setTourOpen(false);
    try { localStorage.setItem(TOUR_DONE_KEY, '1'); } catch { /* storage blocked */ }
  }, []);
  const onTourStep = useCallback(step => {
    if (step.closeDrawers) { setIsOrdersOpen(false); setIsCartOpen(false); setSelectedProduct(null); }
  }, []);

  const handleSearchChange = e => {
    const v = e.target.value;
    setPacket(null);
    setSearchQuery(v);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => discover(v, providerQuery), 500);
  };

  const handleProviderChange = e => {
    const v = e.target.value;
    setPacket(null);
    setProviderQuery(v);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => discover(searchQuery, v), 500);
  };

  /* ── Derived: categories + filtered + sorted catalog ─────────────────── */
  const categories = ['All', ...Array.from(new Set(catalog.map(p => p.category))).filter(Boolean)];

  // Variant families show as one card each (groupVariants); a QR packet
  // (below) lists the exact SKUs it names.
  const visibleCatalog = groupVariants(catalog)
    .filter(p => activeCategory === 'All' || p.category === activeCategory)
    .filter(p => !providerQuery.trim() || p.sellerName.toLowerCase().includes(providerQuery.toLowerCase().trim()))
    .sort((a, b) => {
      if (sortBy === 'price_asc') return a.price - b.price;
      if (sortBy === 'price_desc') return b.price - a.price;
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      return 0;
    });

  const myProviderId = getProviderId();
  const myResources = visibleCatalog.filter(p => p.providerId === myProviderId);
  const otherResources = visibleCatalog.filter(p => p.providerId !== myProviderId);

  // A packet shows only its products, as the search found them, in the
  // packet's order: same seller app, merchant and product id.
  const packetView = Boolean(packet?.items);
  const inPacket = (it, p) => p.id === it.match_value && p.bppId === packet.merchant.bpp_id && p.providerId === packet.merchant.provider_id;
  const packetProducts = packetView ? packet.items.map(it => catalog.find(p => inPacket(it, p))).filter(Boolean) : [];
  const packetMissing = packetView && !isSearching ? packet.items.filter(it => !catalog.some(p => inPacket(it, p))) : [];
  const shownCatalog = packetView ? packetProducts : visibleCatalog;
  const packetLoading = Boolean(packet?.loading);

  const catalogSections = packetView ? [
    { title: t('From the QR code'), icon: <QrCode className="w-5 h-5 text-emerald-400" />, items: packetProducts },
  ] : [
    { title: 'My Resources', icon: <User className="w-5 h-5 text-emerald-400" />, items: myResources },
    { title: 'All other resources', icon: <Package className="w-5 h-5 text-sky-400" />, items: otherResources }
  ];

  /* ── Cart ─────────────────────────────────────────────────────────────── */
  const updateQty = (id, delta) =>
    setCart(p => p.map(i => i.id === id ? { ...i, qty: i.qty + delta } : i).filter(i => i.qty > 0));

  const addToCart = p => setCart(prev => {
    const ex = prev.some(i => i.id === p.id);
    // Adding again keeps the latest offer chosen (e.g. a coupon picked now).
    return ex ? prev.map(i => i.id === p.id ? { ...i, ...p, qty: i.qty + 1 } : i) : [...prev, { ...p, qty: 1 }];
  });

  const addAllToCart = products => setCart(prev => [
    ...prev,
    ...products.filter(p => !prev.some(i => i.id === p.id)).map(p => ({ ...p, qty: 1 })),
  ]);

  const cartCount = cart.reduce((s, i) => s + i.qty, 0);
  const cartTotal = cart.reduce((s, i) => s + i.price * i.qty, 0);

  /* ── Transaction polling ─────────────────────────────────────────────── */
  // Depends only on transaction?.id, not the whole transaction object --
  // setTransaction below builds a new object on every tick (even when
  // nothing changed), and depending on the full object would re-run this
  // effect on every single poll, tearing down and restarting the interval
  // from zero each time. That silently doubled the worst-case wait: a
  // status landing just after a tick found nothing new had to wait a full
  // fresh interval again instead of the remainder of the original one.
  //
  // Polls ONLY while a request is out and the seller's on_* answer is still
  // pending (waitingFor below) -- never while the buyer is reading a quote,
  // filling the billing form, or has walked away from an open cart. bap
  // writes the *_SENT status before it sends the request, so a poll can't
  // read an older status and stop early. The effect re-runs only when
  // waitingFor changes (a new request goes out, or the answer lands), not on
  // every tick, since the status stays the same while waiting.
  // Back from DOKU (checkingPayment), AWAITING_PAYMENT is waited on too:
  // DOKU's notification, not the redirect, moves it to CONFIRM_SENT.
  const waitingFor = WAITING_STATUSES.includes(transaction?.status) ||
    (transaction?.status === 'AWAITING_PAYMENT' && transaction?.checkingPayment)
    ? transaction.status : null;
  useEffect(() => {
    if (!transaction || !waitingFor) return;
    const startedAt = Date.now();
    const timeoutMs = (waitingFor === 'AWAITING_PAYMENT' && transaction.checkDeadlineMs) || POLL_TIMEOUT_MS;
    const id = setInterval(() => {
      // A lost callback must not poll forever (and keep bap from scaling to
      // zero): give up after timeoutMs and tell the buyer.
      if (Date.now() - startedAt > timeoutMs) {
        clearInterval(id);
        setTransaction(p => (p ? { ...p, placing: false, checkingPayment: false } : p));
        if (waitingFor !== 'AWAITING_PAYMENT') {
          alert(t('No reply from the seller yet. It may still arrive: check Orders before trying again.'));
        }
        return;
      }
      apiFetch(`/status/${transaction.id}`)
        .then(r => r.json())
        .then(d => {
          // Don't revert CANCEL_SENT back to CONFIRMED -- the cancel is still
          // in-flight. Only advance to CANCELLED or later states.
          if (waitingFor === 'CANCEL_SENT' && d.status === 'CONFIRMED') return;
          setTransaction(p => (p ? { ...p, ...d } : p));
          if (d.status !== waitingFor) clearInterval(id); // answer arrived
        })
        .catch(() => { });
    }, 500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transaction?.id, waitingFor]);

  /* ── Guest checkout: log in first ─────────────────────────────────────── */
  // The order is the buyer's from select on, so a guest logs in before it:
  // the cart (and the packet) are kept for after the login.
  const loginToCheckout = items => {
    try {
      localStorage.setItem(GUEST_CART_KEY, JSON.stringify({
        cart: items, packet: packet ? { id: packet.id, scanId: packet.scanId } : null, savedAt: Date.now(),
      }));
    } catch { /* storage blocked: the login still works, the cart is lost */ }
    // The packet's own products also ride along in the login URL, for when
    // the login comes back to another address of this app.
    const fromPacket = packet?.items ? items.filter(i => packet.items.some(it => inPacket(it, i))) : [];
    redirectToLogin({
      next: 'buyer',
      packet: packet ? { id: packet.id, scanId: packet.scanId, cart: packetCartParam(fromPacket) } : null,
    });
  };

  /* ── Beckn: Select (single product from modal) ───────────────────────── */
  const handleSelectProduct = async (product) => {
    if (!getToken()) {
      loginToCheckout(cart.some(i => i.id === product.id) ? cart : [...cart, { ...product, qty: 1 }]);
      return;
    }
    setIsLoading(true);
    try {
      const r = await apiFetch(`/select`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{
            resource_id: product.id,
            offer_id: product.offerId,
            offer_name: product.offerName,
            quantity: 1,
            provider_id: product.providerId,
            provider_name: product.sellerName,
            offer_attributes: product.offerAttr || {},
            offer_considerations: product.offerConsiderations || [],
            resource: product.resourceDetail,
            bpp_id: product.bppId || '',
            bpp_uri: product.bppUri || '',
          }],
        }),
      });
      if (!r.ok) throw new Error(await r.text());
      const d = await r.json();
      setTransaction({ id: d.transaction_id, status: 'SELECT_SENT', product });
    } catch (e) { alert(t('Select failed: {error}', { error: e.message })); }
    finally { setIsLoading(false); }
  };

  /* ── Beckn: Select (from cart) ───────────────────────────────────────── */
  // selectItems asks the sellers for a quote on items (the cart).
  const selectItems = async items => {
    if (!getToken()) {
      loginToCheckout(items);
      return;
    }
    setIsLoading(true);
    try {
      const r = await apiFetch(`/select`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map(i => ({
            resource_id: i.id,
            offer_id: i.offerId || '',
            offer_name: i.offerName || i.name,
            quantity: i.qty,
            provider_id: i.providerId || '',
            provider_name: i.sellerName || '',
            offer_attributes: i.offerAttr || {},
            offer_considerations: i.offerConsiderations || [],
            resource: i.resourceDetail,
            bpp_id: i.bppId || '',
            bpp_uri: i.bppUri || '',
          })),
        }),
      });
      if (!r.ok) throw new Error(await r.text());
      const d = await r.json();
      setTransaction({ id: d.transaction_id, status: 'SELECT_SENT' });
      setCartCheckout(true);
      setIsCartOpen(true);
    } catch (e) { alert(t('Select failed: {error}', { error: e.message })); }
    finally { setIsLoading(false); }
  };
  const handleSelectCart = () => selectItems(cart);
  // For the search callback, which continues a QR checkout after the login.
  const selectItemsRef = useRef(null);
  useEffect(() => { selectItemsRef.current = selectItems; });

  /* ── Beckn: Init ─────────────────────────────────────────────────────── */
  const handleInit = async () => {
    if (!transaction) return;
    setIsLoading(true);
    try {
      const r = await apiFetch(`/init`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transaction_id: transaction.id,
          billing: {
            ...billing,
            name: billing.name || 'Customer',
            phone: billing.phone || '9999999999',
            streetAddress: billing.streetAddress || 'TBD',
            addressLocality: billing.addressLocality || 'TBD',
            addressRegion: billing.addressRegion || 'TBD',
            addressCountry: billing.addressCountry || 'ID',
          },
        }),
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        // 409: the seller can no longer supply this order.
        throw new Error(r.status === 409 ? t('Some items are no longer available from the seller.') : (err.error || `HTTP ${r.status}`));
      }
      // Placing: once on_init is in, confirm follows on its own (below).
      const quoted = parseOnSelectContract(typeof transaction.contract === 'string'
        ? JSON.parse(transaction.contract) : transaction.contract)?.total ?? null;
      setTransaction(p => ({ ...p, status: 'INIT_SENT', placing: true, quoteTotal: quoted, priceChanged: null, error: null }));
    } catch (e) { alert(t('Init failed: {error}', { error: e.message })); }
    finally { setIsLoading(false); }
  };

  /* ── DOKU Checkout: create a payment session and redirect ────────────── */
  // Replaces the old direct Confirm call: payment is now a real, asynchronous
  // gateway flow (buyer leaves the site, pays on DOKU's hosted page, DOKU
  // notifies bap-application later), so this can only start that flow, not
  // complete it. The real Beckn confirm fires server-side, from
  // internal/dokunotifysvc, once DOKU's notification reports the payment
  // paid -- see goToDokuCheckout.
  const handleInitiatePayment = async () => {
    if (!transaction) return;
    setIsLoading(true);
    const dropCartSnapshot = () => {
      try { localStorage.removeItem(PENDING_PAYMENT_CART_KEY); } catch { /* storage blocked */ }
    };
    try {
      setTransaction(p => ({ ...p, status: 'AWAITING_PAYMENT', placing: true }));
      // Saved before the request: in doku mode goToDokuCheckout navigates
      // away as soon as it has the payment URL.
      try {
        localStorage.setItem(PENDING_PAYMENT_CART_KEY, JSON.stringify({ txnId: transaction.id, cart, billing }));
      } catch { /* storage blocked */ }
      const { direct } = await goToDokuCheckout(transaction.id);
      if (direct) {
        dropCartSnapshot(); // no redirect, nothing to restore
        // Direct mode (PAYMENT_MODE=direct): the backend already sent
        // confirm with a mock payment -- same as the old direct Confirm.
        setTransaction(p => ({ ...p, status: 'CONFIRM_SENT', placing: false }));
        setIsLoading(false);
      }
      // Doku mode: no further state update -- the browser is navigating
      // away to DOKU's page right now.
    } catch (e) {
      dropCartSnapshot();
      if (e.status === 409 && e.code === 'ALREADY_PAID') {
        // DOKU already has this order's payment; its notification will
        // confirm the order -- wait for it like after a DOKU return.
        setTransaction(p => ({
          ...p, status: 'AWAITING_PAYMENT', placing: false,
          checkingPayment: true, checkDeadlineMs: POLL_TIMEOUT_MS,
        }));
      } else if (e.status === 409) {
        // Not waiting for payment any more (e.g. already confirmed): show
        // the order's real status instead of an error.
        try {
          const d = await (await apiFetch(`/status/${transaction.id}`)).json();
          setTransaction(p => ({ ...p, ...d, placing: false, checkingPayment: false }));
        } catch {
          setTransaction(p => ({ ...p, placing: false }));
        }
      } else {
        // Stop placing; the buyer can try again with Pay & Place Order.
        setTransaction(p => ({ ...p, status: 'INIT_RECEIVED', placing: false }));
        alert(t('Confirm failed: {error}', { error: e.message }));
      }
      setIsLoading(false);
    }
  };

  /* ── Placing: start DOKU Checkout once on_init is in ──────────────────── */
  // The seller's on_init states the final terms. Payment starts at once
  // unless the total differs from the quote the buyer saw; then the buyer
  // decides (PlacingStoppedNote).
  const confirmedFor = useRef(null);
  useEffect(() => {
    if (transaction?.status !== 'INIT_RECEIVED' || !transaction.placing) return;
    if (confirmedFor.current === transaction.id) return;
    confirmedFor.current = transaction.id;
    const contract = typeof transaction.contract === 'string' ? JSON.parse(transaction.contract) : transaction.contract;
    const total = parseOnSelectContract(contract)?.total ?? null;
    const quoted = transaction.quoteTotal;
    if (quoted != null && total != null && Math.abs(Number(total) - Number(quoted)) > 0.005) {
      setTransaction(p => ({ ...p, placing: false, priceChanged: { from: quoted, to: total } }));
      return;
    }
    handleInitiatePayment();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transaction?.status, transaction?.placing, transaction?.id]);

  /* ── Beckn: Request Status ───────────────────────────────────────────── */
  const handleRequestStatus = async () => {
    if (!transaction) return;
    try {
      await apiFetch(`/request-status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction_id: transaction.id }),
      });
      setTransaction(p => ({ ...p, status: 'STATUS_SENT' }));
    } catch (e) { alert(t('Status request failed: {error}', { error: e.message })); }
  };

  /* ── Beckn: Cancel ───────────────────────────────────────────────────── */
  // Cancellations run from the order's items card (LiveOrderItems); keep the
  // top-level transaction status in step with what it reports.
  const handleStatusChange = useCallback(status => {
    setTransaction(p => (p && p.status !== status ? { ...p, status } : p));
  }, []);

  /* ── Beckn: Rate ─────────────────────────────────────────────────────── */
  const handleRate = async (rating, feedback) => {
    if (!transaction) return;
    setIsLoading(true);
    try {
      const ratingInput = {
        id: transaction.id,
        ratingCategory: 'order',
        range: { min: 1, max: 5, value: rating },
      };
      if (feedback?.trim()) {
        ratingInput.feedbackFormSubmission = { data: { comment: feedback.trim() } };
      }
      const r = await apiFetch(`/rate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transaction_id: transaction.id,
          ratingInputs: [ratingInput],
        }),
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({ error: r.statusText }));
        throw new Error(err.error || t('Rating submission failed'));
      }
      setTransaction(p => ({ ...p, rated: rating }));
    } catch (e) { alert(t('Rating failed: {error}', { error: e.message })); }
    finally { setIsLoading(false); }
  };

  /* ── Beckn: Support ──────────────────────────────────────────────────── */
  const handleSupport = async (description) => {
    if (!transaction) return;
    setIsLoading(true);
    try {
      const r = await apiFetch(`/support`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transaction_id: transaction.id,
          orderId: transaction.id,
          description,
        }),
      });
      const d = await r.json();
      setTransaction(p => ({ ...p, supportTicketStatus: d.status || 'SUPPORT_SENT' }));
      alert(t('Support ticket created! The seller will get back to you.'));
    } catch (e) { alert(t('Support request failed: {error}', { error: e.message })); }
    finally { setIsLoading(false); }
  };

  /* ── Drop items the seller no longer has, back to the cart ─────────── */
  const removeUnavailable = ids => {
    setCart(prev => prev.filter(i => !ids.includes(i.id)));
    setTransaction(null);
    setCartCheckout(false);
  };

  /* ── Reset cart checkout back to browsing ─────────────────────────────── */
  const resetCart = () => {
    setCartCheckout(false);
    setTransaction(null);
    setCart([]);
    setBilling({ ...EMPTY_BILLING });
    setIsCartOpen(false);
  };

  /* ── Render ───────────────────────────────────────────────────────────── */
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-slate-400 text-sm">{t('Redirecting to login…')}</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen">

      {/* ── Nav ──────────────────────────────────────────────────────────── */}
      {/* Own backdrop colour: the glass blur alone leaves it see-through where
          backdrop-filter does not apply, and scrolled content shows through. */}
      <header className="sticky top-0 z-30 glass border-b border-white/[0.06] print:hidden" style={{ backgroundColor: 'rgba(8,13,30,0.92)' }}>
        {/* Phones: the search box gets its own row under the logo and buttons.
            Button labels show from xl up; below that the buttons are icons. */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 sm:py-0 sm:h-16 flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-4">
          <a href="https://ion.id" target="_blank" rel="noopener noreferrer" className="shrink-0">
            <span className="text-xl font-bold text-white tracking-tight">
              ION <span className="hidden xl:inline font-normal text-slate-400">{t('Reference App')}</span>
            </span>
          </a>

          {/* Phones: the language switch sits beside the search box. */}
          <div className="order-last sm:order-none basis-full sm:basis-auto flex-1 max-w-2xl mx-auto flex items-center gap-2">
          <form data-tour="search" onSubmit={e => { e.preventDefault(); clearTimeout(debounceRef.current); setPacket(null); discover(searchQuery, providerQuery); }} className="flex-1 min-w-0 flex gap-2">
            <div className="search-glow relative flex-1 flex items-center bg-white/[0.06] border border-white/10 rounded-xl transition-all duration-300">
              {isSearching
                ? <Loader2 className="absolute left-3 w-4 h-4 text-emerald-400 animate-spin" />
                : <Search className="absolute left-3 w-4 h-4 text-slate-400" />
              }
              <input
                type="text" value={searchQuery} onChange={handleSearchChange}
                placeholder={t('Search products on the ION network…')}
                className="w-full bg-transparent pl-9 pr-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none"
              />
              {searchQuery && (
                <button type="button" onClick={() => { setSearchQuery(''); discover('', providerQuery); }}
                  className="absolute right-3 text-slate-400 hover:text-white transition-colors">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="search-glow relative w-48 flex items-center bg-white/[0.06] border border-white/10 rounded-xl transition-all duration-300 hidden sm:flex">
              <Store className="absolute left-3 w-4 h-4 text-slate-400" />
              <input
                type="text" value={providerQuery} onChange={handleProviderChange}
                placeholder="Provider name…"
                className="w-full bg-transparent pl-9 pr-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none"
              />
              {providerQuery && (
                <button type="button" onClick={() => { setProviderQuery(''); discover(searchQuery, ''); }}
                  className="absolute right-3 text-slate-400 hover:text-white transition-colors">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </form>
          <span className="sm:hidden"><LanguageToggle /></span>
          </div>

          {!guest && <a
            href={`${window.__env__?.BPP_ADMIN_URL || import.meta.env.VITE_BPP_ADMIN_URL || "#"}?token=${encodeURIComponent(getToken() || '')}&id_token=${encodeURIComponent(getIdToken() || '')}`}
            target="_blank"
            rel="noopener noreferrer" title={t('BPP APP')}
            className="shrink-0 ml-auto sm:ml-0 flex items-center gap-2 px-3 py-2 rounded-xl transition-all text-sm font-medium text-emerald-400 hover:text-emerald-300 border border-emerald-500/20 hover:border-emerald-500/40 bg-emerald-500/10"
          >
            <ExternalLink className="w-4 h-4" />
            <span className="hidden xl:block">{t('BPP APP')}</span>
          </a>}

          <button
            onClick={() => setTourOpen(true)} data-tour="tour-button" title={t('Take the tour')}
            className="shrink-0 flex items-center gap-2 px-3 py-2 rounded-xl transition-all text-sm font-medium text-cyan-300 hover:text-cyan-200 border border-cyan-500/20 hover:border-cyan-500/40 bg-cyan-500/10"
          >
            <Compass className="w-4 h-4" />
            <span className="hidden xl:block">{t('Tour')}</span>
          </button>

          <span className="hidden sm:inline-flex"><LanguageToggle /></span>

          {!guest && <button
            onClick={() => setIsOrdersOpen(true)} data-tour="orders-button" title={t('Orders')}
            className="shrink-0 flex items-center gap-2 px-3 py-2 rounded-xl transition-all text-sm font-medium text-slate-400 hover:text-white border border-white/[0.08] hover:border-white/[0.15]"
          >
            <History className="w-4 h-4" />
            <span className="hidden xl:block">{t('Orders')}</span>
          </button>}

          <button
            onClick={() => setIsCartOpen(true)} title={t('Cart')}
            className="relative shrink-0 flex items-center gap-2 px-4 py-2 rounded-xl transition-all text-sm font-medium text-white"
            style={{ background: 'rgba(0,184,230,0.15)', border: '1px solid rgba(0,184,230,0.3)' }}
          >
            <ShoppingCart className="w-4 h-4" />
            <span className="hidden xl:block">{t('Cart')}</span>
            {cartCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-rose-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                {cartCount}
              </span>
            )}
          </button>

          {guest ? (
            <button onClick={() => loginToCheckout(cart)} title={t('Log in')}
              className="shrink-0 flex items-center gap-2 px-3 py-2 rounded-xl transition-all text-sm font-medium text-white border border-white/[0.15] hover:border-white/30">
              <LogIn className="w-4 h-4" />
              <span className="hidden sm:block">{t('Log in')}</span>
            </button>
          ) : <UserProfileMenu />}
        </div>
      </header>

      <div className="bg-orange-500 text-white text-xs sm:text-sm text-center py-1.5 px-4 print:hidden">
        {t('[FOR DEMO PURPOSE ONLY] - This is a sample application for reference and testing')}
      </div>

      {/* ── Category chips + sort ─────────────────────────────────────────── */}
      {catalog.length > 0 && !packetView && (
        <div className="sticky top-[6.75rem] sm:top-16 z-20 bg-[#080d1e]/90 backdrop-blur border-b border-white/[0.05]" data-tour="filters">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center gap-3">
            {/* Scrollable category chips */}
            <div className="flex gap-2 overflow-x-auto flex-1 scrollbar-none pb-0.5">
              {categories.map(cat => (
                <button
                  key={cat}
                  onClick={() => setActiveCategory(cat)}
                  className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap
                    ${activeCategory === cat
                      ? 'text-white shadow-sm'
                      : 'bg-white/[0.06] text-slate-400 hover:text-slate-200 border border-white/[0.08]'
                    }`}
                  style={activeCategory === cat ? { background: 'linear-gradient(135deg,#00b8e6,#1e2fa0)', border: 'none' } : {}}
                >
                  {cat === 'All' ? t('All') : cat}
                </button>
              ))}
            </div>
            {/* Sort dropdown */}
            <select
              value={sortBy}
              onChange={e => setSortBy(e.target.value)}
              className="shrink-0 bg-slate-900 border border-white/[0.08] text-slate-300 text-xs rounded-xl px-3 py-1.5 outline-none focus:border-white/20 cursor-pointer"
            >
              <option value="default">{t('Relevance')}</option>
              <option value="price_asc">{t('Price: Low → High')}</option>
              <option value="price_desc">{t('Price: High → Low')}</option>
              <option value="name">{t('Name A–Z')}</option>
            </select>
          </div>
        </div>
      )}

      {/* ── Page header ──────────────────────────────────────────────────── */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 pb-5">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <p className="text-xs uppercase tracking-widest font-semibold mb-1" style={{ color: '#00b8e6' }}>
              {packetView ? `${t('Scanned QR code')} · ${packet.merchant.name || packet.merchant.provider_id}` : t('Remiges Retail · ION Network')}
            </p>
            <h1 className="text-3xl sm:text-4xl gradient-text">
              {packetView ? packet.title : searchQuery ? t('Results for "{q}"', { q: searchQuery }) : activeCategory !== 'All' ? activeCategory : t('Discover Products')}
            </h1>
          </div>
          {shownCatalog.length > 0 && (
            <span className="text-sm text-slate-500">{shownCatalog.length === 1 ? t('1 product') : t('{count} products', { count: shownCatalog.length })}</span>
          )}
        </div>
        {packetView && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {packetProducts.length > 0 && (
              <button onClick={() => { addAllToCart(packetProducts); setIsCartOpen(true); }}
                className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 transition-all">
                <ShoppingCart className="w-4 h-4" /> {t('Add all to cart')}
              </button>
            )}
            <button onClick={leavePacket}
              className="px-4 py-2 rounded-xl text-sm font-medium text-slate-300 border border-white/10 hover:border-white/20 transition-all">
              {t('See all products')}
            </button>
          </div>
        )}
        {packetMissing.length > 0 && (
          <p role="status" className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-sm text-amber-200">
            {t('Not available right now: {names}', { names: packetMissing.map(it => it.display_name).join(', ') })}
          </p>
        )}
        {packet?.unavailable && (
          <p role="status" className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-sm text-amber-200">
            {t("This QR code isn't available right now.")}
          </p>
        )}
      </div>

      {/* ── Catalog ──────────────────────────────────────────────────────── */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 pb-36">

        {(isSearching || packetLoading) && shownCatalog.length === 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {Array.from({ length: 8 }).map((_, i) => <SkeletonCard key={i} />)}
          </div>
        )}

        {!isSearching && searchWarnings.length > 0 && (
          <div role="status" className="mb-6 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
            <p className="font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {t("Some results couldn't be shown")}
            </p>
            <ul className="mt-1.5 space-y-1 text-amber-100/80">
              {searchWarnings.map((w, i) => (
                <li key={`${w.catalogId}-${i}`}>
                  {t("{seller}'s catalog has an error", { seller: w.seller || w.bppId || w.catalogId })}
                  {w.reason && <span className="opacity-80"> ({w.reason})</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && !isSearching && (
          <div className="flex flex-col items-center justify-center py-28 gap-4 text-slate-400">
            <Package className="w-14 h-14 opacity-20" />
            <p className="font-medium">{searchNoResponse ? t("Search results didn't arrive.") : t('Could not reach the network.')}</p>
            <p className="text-sm opacity-60">{searchNoResponse ? t('Please try again in a moment.') : t('Check your connection and try again.')}</p>
            <button onClick={() => discover(searchQuery, providerQuery)}
              className="mt-1 px-5 py-2 rounded-xl text-sm font-semibold text-white transition-all"
              style={{ background: 'linear-gradient(135deg,#00b8e6,#1e2fa0)' }}>
              {t('Retry')}
            </button>
          </div>
        )}

        {!isSearching && !packetLoading && !error && shownCatalog.length === 0 && (
          <div className="flex flex-col items-center justify-center py-28 gap-3 text-slate-400">
            <div className="w-20 h-20 rounded-full bg-white/[0.04] flex items-center justify-center mb-2">
              <Search className="w-9 h-9 opacity-30" />
            </div>
            <p className="font-semibold text-slate-300">{t('No products found')}</p>
            <p className="text-sm opacity-60">{packetView ? t("This QR code's products aren't on sale right now.") : searchQuery ? t('No results for "{q}"', { q: searchQuery }) : t('Try selecting a different category.')}</p>
            {activeCategory !== 'All' && (
              <button onClick={() => setActiveCategory('All')}
                className="mt-2 text-sm font-semibold px-4 py-1.5 rounded-full border border-white/10 text-slate-300 hover:border-white/20 transition-all">
                {t('Clear filter')}
              </button>
            )}
          </div>
        )}

        {shownCatalog.length > 0 && catalogSections.map((section, sIdx) => (
          <div key={section.title} className={`rounded-3xl p-6 sm:p-8 border border-white/[0.05] bg-white/[0.02] ${sIdx > 0 ? "mt-8" : ""}`}>
            {section.title && (
              <h2 className="text-xl font-bold text-white mb-6 flex items-center gap-3">
                <div className="p-2 rounded-xl bg-white/[0.04]">
                  {section.icon}
                </div>
                {section.title}
              </h2>
            )}
            {section.items.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 bg-white/[0.01] rounded-2xl border border-dashed border-white/10">
                <p className="text-slate-400 text-sm">{t('No resources found in this section.')}</p>
              </div>
            ) : (
              <motion.div layout className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              <AnimatePresence>
                {section.items.map((product, i) => {
                  // A variant family's card adds a version from its picker.
                  const inCart = !product.variants && cart.find(c => c.id === product.id);
                  const cardKey = `${product.bppId}::${product.id}`;
                  return (
                    <motion.div
                      key={cardKey} layout
                      initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.22, delay: i * 0.025 }}
                      className="product-card glass rounded-2xl overflow-hidden flex flex-col cursor-pointer group"
                      onClick={() => setSelectedProduct(product)}
                    >
                      {/* Image */}
                      <div className="relative h-44 overflow-hidden bg-slate-800/60 shrink-0">
                        <img
                          src={product.image} alt={product.name}
                          className="w-full h-full object-cover opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-all duration-500"
                          onError={e => { e.target.src = FALLBACK_IMG; }}
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent" />
                        {/* Category badge */}
                        <span className="absolute top-2.5 left-2.5 bg-black/55 backdrop-blur-md text-[10px] font-bold uppercase tracking-widest px-2.5 py-1 rounded-full border border-white/10 text-slate-300">
                          {product.category.length > 18 ? product.category.slice(0, 18) + '…' : product.category}
                        </span>
                        {/* COD badge */}
                        {product.codAvailable && (
                          <span className="absolute top-2.5 right-2.5 bg-amber-500/90 text-[9px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full text-white">
                            {t('COD')}
                          </span>
                        )}
                        {/* Offer validity */}
                        {product.offerValidity && (
                          <span className="absolute bottom-2.5 left-2.5 text-[10px] text-slate-300 bg-black/50 backdrop-blur px-2 py-0.5 rounded-full flex items-center gap-1">
                            <Calendar className="w-2.5 h-2.5" /> {t('Till {date}', { date: fmtDay(product.offerValidity) })}
                          </span>
                        )}
                        {/* More photos: open the product to see them all */}
                        {product.images?.length > 1 && (
                          <span title={t('{n} photos', { n: product.images.length })}
                            className="absolute bottom-2.5 right-2.5 text-[10px] text-slate-200 bg-black/50 backdrop-blur px-2 py-0.5 rounded-full flex items-center gap-1">
                            <Images className="w-2.5 h-2.5" /> {product.images.length}
                          </span>
                        )}
                      </div>

                      {/* Body */}
                      <div className="p-3.5 flex flex-col flex-grow gap-1.5">
                        <h3 className="text-sm font-semibold leading-snug line-clamp-2">{product.name}</h3>
                        {product.variants && (
                          <span className="self-start text-[10px] text-purple-300 bg-purple-500/10 border border-purple-500/25 px-2 py-0.5 rounded-full">
                            {t('{n} versions', { n: product.variants.length })}
                          </span>
                        )}
                        {product.shortDesc && (
                          <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">{product.shortDesc}</p>
                        )}

                        {/* Seller + delivery info */}
                        <div className="flex flex-col gap-1 mt-0.5">
                          {product.sellerName && (
                            <p className="text-[11px] text-slate-500 flex items-center gap-1 truncate">
                              <Store className="w-3 h-3 shrink-0" /> {product.sellerName}
                            </p>
                          )}
                          <div className="flex gap-1.5 flex-wrap">
                            {product.deliveryFee != null && (
                              <span className="text-[10px] text-slate-400 flex items-center gap-0.5">
                                <Truck className="w-2.5 h-2.5" />
                                {product.deliveryFee > 0 ? t('Delivery {amount}', { amount: fmt(product.deliveryFee, product.currency) }) : t('Free delivery')}
                              </span>
                            )}
                            {product.deliveryRange && (
                              <span className="text-[10px] text-blue-400 flex items-center gap-0.5">
                                <MapPin className="w-2.5 h-2.5" />{product.deliveryRange}
                              </span>
                            )}
                            {product.deliveryHours && (
                              <span className="text-[10px] text-slate-500 flex items-center gap-0.5">
                                <Clock className="w-2.5 h-2.5" />{product.deliveryHours}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Price + cart controls */}
                        <div className="mt-auto pt-2.5 flex items-center justify-between gap-2 border-t border-white/[0.05]">
                          <span className="text-base font-bold">{fmt(product.price, product.currency)}</span>

                          {inCart ? (
                            <div
                              role="presentation"
                              onClick={e => e.stopPropagation()}
                              className="flex items-center gap-0 rounded-xl overflow-hidden border"
                              style={{ borderColor: 'rgba(0,184,230,0.3)', background: 'rgba(0,184,230,0.1)' }}
                            >
                              <button onClick={() => updateQty(product.id, -1)}
                                className="w-8 h-8 flex items-center justify-center hover:bg-white/10 transition-colors"
                                style={{ color: '#00b8e6' }}>
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="w-7 text-center text-sm font-bold" style={{ color: '#00b8e6' }}>{inCart.qty}</span>
                              <button onClick={() => updateQty(product.id, 1)}
                                className="w-8 h-8 flex items-center justify-center hover:bg-white/10 transition-colors"
                                style={{ color: '#00b8e6' }}>
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <button data-tour={sIdx === 0 && i === 0 ? 'add-first' : undefined}
                              onClick={e => { e.stopPropagation(); if (product.variants) setSelectedProduct(product); else addToCart(product); }}
                              className="flex items-center gap-1 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white transition-all active:scale-95 shadow"
                              style={{ background: 'linear-gradient(135deg,#00b8e6,#1e2fa0)' }}
                            >
                              <Plus className="w-3.5 h-3.5" /> {t('ADD')}
                            </button>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
              </motion.div>
            )}
          </div>
        ))}
      </main>

      {/* ── Sticky cart footer (Swiggy-style) ────────────────────────────── */}
      <AnimatePresence>
        {cart.length > 0 && !isCartOpen && (
          <motion.div
            initial={{ y: 100, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 100, opacity: 0 }}
            transition={{ type: 'spring', damping: 28, stiffness: 300 }}
            className="fixed bottom-0 inset-x-0 z-30 px-4 pb-4 sm:px-6"
          >
            <button data-tour="view-cart"
              onClick={() => { setIsCartOpen(true); setCartCheckout(false); }}
              className="w-full max-w-lg mx-auto flex items-center justify-between px-5 py-4 rounded-2xl text-white shadow-2xl transition-all active:scale-[0.99]"
              style={{ background: 'linear-gradient(135deg,#00b8e6 0%,#1e2fa0 100%)' }}
            >
              <div className="flex items-center gap-3">
                <div className="w-7 h-7 rounded-lg bg-white/20 flex items-center justify-center text-xs font-bold">
                  {cartCount}
                </div>
                <div className="text-left">
                  <p className="text-xs font-medium opacity-80">{cartCount === 1 ? t('1 item added') : t('{count} items added', { count: cartCount })}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 font-bold">
                <span>{fmt(cartTotal, 'IDR')}</span>
                <div className="flex items-center gap-1 bg-white/15 px-3 py-1.5 rounded-xl text-sm">
                  {t('View Cart')} <ChevronRight className="w-4 h-4" />
                </div>
              </div>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Product Detail / Quote Modal ─────────────────────────────────── */}
      <AnimatePresence>
        {selectedProduct && (
          <ProductModal
            key={`${selectedProduct.bppId}::${selectedProduct.id}`}
            product={selectedProduct}
            transaction={transaction}
            onClose={() => setSelectedProduct(null)}
            onAddToCart={p => { addToCart(p); setSelectedProduct(null); }}
            onSelect={handleSelectProduct}
            onInit={handleInit}
            onConfirm={handleInitiatePayment}
            isLoading={isLoading}
          />
        )}
      </AnimatePresence>

      {/* ── Order History Drawer ─────────────────────────────────────────── */}
      <OrderHistoryDrawer open={isOrdersOpen} onClose={() => setIsOrdersOpen(false)} />

      {/* ── Cart Drawer ───────────────────────────────────────────────────── */}
      <AnimatePresence>
        {isCartOpen && (
          <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40"
              onClick={() => { if (!cartCheckout) setIsCartOpen(false); }} />
            <motion.aside
              initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 300 }}
              className="fixed right-0 top-0 h-full w-full max-w-sm glass z-50 flex flex-col shadow-2xl"
            >
              {/* ── Drawer header ─────────────────────────────────── */}
              <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07] shrink-0">
                <div className="flex items-center gap-2">
                  {cartCheckout && transaction?.status !== 'CONFIRMED' && (
                    <button onClick={() => { setCartCheckout(false); setTransaction(null); }}
                      className="text-slate-400 hover:text-white transition-colors mr-1">
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                  )}
                  {cartCheckout
                    ? <><Receipt className="w-5 h-5 text-emerald-400" /><h2 className="text-lg">{t('Checkout')}</h2></>
                    : <><ShoppingCart className="w-5 h-5 text-emerald-400" /><h2 className="text-lg">{t('Your Cart')}</h2>
                      {cartCount > 0 && <span className="bg-emerald-500/20 text-emerald-400 text-xs font-bold px-2 py-0.5 rounded-full">{cartCount}</span>}</>
                  }
                </div>
                {!cartCheckout && (
                  <button onClick={() => setIsCartOpen(false)} className="text-slate-400 hover:text-white transition-colors">
                    <X className="w-5 h-5" />
                  </button>
                )}
              </div>

              {/* ── CART MODE: item list ──────────────────────────── */}
              {!cartCheckout && (
                <>
                  <div className="flex-grow overflow-y-auto px-5 py-4 space-y-3">
                    {cart.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-slate-500 gap-3 py-16">
                        <ShoppingCart className="w-12 h-12 opacity-20" />
                        <p className="text-sm">{t('Your cart is empty')}</p>
                        <p className="text-xs opacity-60">{t('Add products from the shop to see them here')}</p>
                      </div>
                    ) : cart.map(item => {
                      const shortAddr = item.sellerAddress
                        ? [item.sellerAddress.streetAddress, item.sellerAddress.addressLocality, item.sellerAddress.addressRegion].filter(Boolean).join(', ')
                        : '';
                      return (
                        <div key={item.id} className="bg-white/[0.03] border border-white/[0.06] rounded-xl overflow-hidden">
                          {/* Hero image */}
                          <div className="relative h-36 bg-slate-800/80 overflow-hidden">
                            <img src={item.image} alt={item.name}
                              className="w-full h-full object-cover opacity-90"
                              onError={e => { e.target.src = FALLBACK_IMG; }} />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10" />
                            <div className="absolute bottom-0 left-0 right-0 px-3 pb-3">
                              <p className="font-bold text-white text-sm leading-snug">{item.name}</p>
                              {item.shortDesc && <p className="text-[11px] text-slate-300 mt-0.5 line-clamp-1">{item.shortDesc}</p>}
                            </div>
                          </div>

                          <div className="p-3 space-y-2.5">
                            {/* Offer name + validity */}
                            {(item.offerName || item.offerValidity) && (
                              <div className="flex items-center gap-2 text-[11px]">
                                {item.offerName && (
                                  <span className="bg-indigo-500/15 text-indigo-300 border border-indigo-500/25 px-2 py-0.5 rounded-full font-semibold">
                                    {item.offerName}
                                  </span>
                                )}
                                {item.offerValidity && (
                                  <span className="text-slate-500 flex items-center gap-1 ml-auto">
                                    <Calendar className="w-3 h-3" /> {t('Valid till {date}', { date: fmtDay(item.offerValidity) })}
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Price row */}
                            <div className="flex items-center justify-between">
                              <span className="text-lg font-bold text-emerald-300">{fmt(item.price, item.currency)}</span>
                              <div className="flex items-center gap-1">
                                <button onClick={() => updateQty(item.id, -1)} className="w-7 h-7 flex items-center justify-center rounded-lg bg-white/[0.06] hover:bg-white/10 transition-colors"><Minus className="w-3 h-3" /></button>
                                <span className="w-7 text-center text-sm font-bold">{item.qty}</span>
                                <button onClick={() => updateQty(item.id, 1)} className="w-7 h-7 flex items-center justify-center rounded-lg bg-white/[0.06] hover:bg-white/10 transition-colors"><Plus className="w-3 h-3" /></button>
                              </div>
                            </div>

                            {/* Seller */}
                            {item.sellerName && (
                              <div className="flex items-start gap-2 text-[11px] text-slate-400">
                                <Store className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-500" />
                                <span>
                                  <span className="font-medium text-slate-300">{item.sellerName}</span>
                                  {shortAddr && <span className="text-slate-500 ml-1">· {shortAddr}</span>}
                                </span>
                              </div>
                            )}

                            {/* Delivery badges */}
                            {(item.deliveryHours || item.codAvailable || item.returnPolicy?.allowed || item.cancelPolicy?.allowed) && (
                              <div className="flex flex-wrap gap-1.5">
                                {item.deliveryHours && (
                                  <span className="flex items-center gap-1 text-[10px] font-semibold bg-white/5 text-slate-400 border border-white/10 px-2 py-0.5 rounded-full">
                                    <Clock className="w-2.5 h-2.5" /> {item.deliveryHours}
                                  </span>
                                )}
                                {item.codAvailable && (
                                  <span className="flex items-center gap-1 text-[10px] font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20 px-2 py-0.5 rounded-full">
                                    <CreditCard className="w-2.5 h-2.5" /> {t('Cash on Delivery')}
                                  </span>
                                )}
                                {item.returnPolicy?.allowed && (
                                  <span className="flex items-center gap-1 text-[10px] font-semibold bg-purple-500/10 text-purple-400 border border-purple-500/20 px-2 py-0.5 rounded-full">
                                    <RotateCcw className="w-2.5 h-2.5" /> {t('{days}-day returns', { days: isoDays(item.returnPolicy.window) })}
                                  </span>
                                )}
                                {item.cancelPolicy?.allowed && (
                                  <span className="flex items-center gap-1 text-[10px] font-semibold bg-rose-500/10 text-rose-400 border border-rose-500/20 px-2 py-0.5 rounded-full">
                                    <X className="w-2.5 h-2.5" /> {t('Free cancellation')}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {cart.length > 0 && (
                    <div className="px-5 py-4 border-t border-white/[0.07] space-y-3 shrink-0">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 text-sm">{itemCount(t, cartCount)}</span>
                        <span className="text-xl font-bold">{fmt(cartTotal, 'IDR')}</span>
                      </div>
                      <button onClick={handleSelectCart} disabled={isLoading} data-tour="checkout"
                        className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-lg shadow-emerald-600/30">
                        {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><span>{guest ? t('Log in to check out') : t('Proceed to Checkout')}</span><ChevronRight className="w-4 h-4" /></>}
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* ── CHECKOUT MODE ─────────────────────────────────── */}
              {cartCheckout && (
                <CheckoutFlow
                  cart={cart} cartTotal={cartTotal}
                  transaction={transaction}
                  billing={billing} setBilling={setBilling}
                  isLoading={isLoading}
                  onInit={handleInit}
                  onConfirm={handleInitiatePayment}
                  onDone={resetCart}
                  onStatusChange={handleStatusChange}
                  onRate={handleRate}
                  onSupport={handleSupport}
                  onRequestStatus={handleRequestStatus}
                  onRemoveItems={removeUnavailable}
                />
              )}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <Tour steps={steps} open={tourOpen} onClose={closeTour} onStep={onTourStep}
        state={{ cartCount, isCartOpen, cartCheckout, isOrdersOpen, status: transaction?.status }} />
    </div>
  );
}
