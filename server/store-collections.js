const { matches } = require('./store-matching');
const { decimalCents, ttl: defaults } = require('../js/offer-model');
const { subscribe } = require('./store-subscribe');
const { validHandle } = require('./store-search');

// These feeds expose a whole set's conditions in a few requests. The URL
// identifies candidates only. A card still needs the exact set and number.
const names401 = {
  fin: 'mtg-universes-beyond-final-fantasy', tdm: 'mtg-tarkir-dragonstorm',
  fdn: 'magic-the-gathering-foundations', spm: 'marvels-spider-man'
};
function collectionSlug(storeId, card) {
  if (!card.set || !card.setCode || !card.number) return;
  const slug = card.set.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug || slug.length > 100) return;
  if (card.game === 'mtg') {
    if (storeId === 'mythicstore') return slug + '-singles';
    if (storeId === '401games') {
      const code = card.setCode.toLowerCase();
      return Object.hasOwn(names401, code) ? names401[code] : slug;
    }
  }
  if (card.game === 'pokemon' && storeId === '401games') {
    if (card.setCode === 'sv06') return 'pokemon-twilight-masquerade';
    if (['sv08', 'sv09', 'sv10'].includes(card.setCode)) return 'scarlet-violet-' + slug;
  }
}

function skuFields(storeId, sku) {
  if (typeof sku !== 'string') return;
  const m = storeId === '401games' ? /^MTG([NF])-.+-([A-Z0-9]+)-(\d+[a-z]?)(?:NM|LP|SP|MP|HP|DMG)?$/i.exec(sku)
    : /^(?:([A-Z0-9]+)-(\d+[a-z]?)-EN-(NF|F)-)/i.exec(sku);
  if (!m) return;
  const [, finish, code, number] = storeId === '401games' ? m : [m[0], m[3], m[1], m[2]];
  return { code, number, finish: finish === 'F' ? 'foil' : 'normal' };
}

function single(raw, storeId, checkedAt) {
  if (!validHandle(raw?.handle) || !/\bsingles?\b/i.test(raw.product_type) || !Array.isArray(raw.variants)) return;
  const variants = raw.variants.filter(v => Number.isSafeInteger(v?.id) && v.id > 0 && typeof v.available === 'boolean'
    && decimalCents(v.price) && (!v.currency || v.currency === 'CAD'))
    .map(({ id, title, price, available, sku }) => {
      const print = skuFields(storeId, sku);
      return { id, title: typeof title === 'string' ? title : '', price, available, print, finish: print?.finish };
    });
  if (!variants.length) return;
  return { id: raw.id, handle: raw.handle, title: raw.title, vendor: raw.vendor, type: raw.product_type,
    tags: raw.tags, currency: raw.currency, game: raw.game, language: raw.language, rarity: raw.rarity,
    available: raw.available === false ? false : variants.some(v => v.available),
    variants, checkedAt, source: 'shopify-collection', incomplete: variants.length !== raw.variants.length };
}

function forPrinting(product, card) {
  // SKU evidence must hold for each condition, including cheaper variants.
  const variants = product.variants.filter(({ print }) => !print || (print.code.toLowerCase() === card.setCode.toLowerCase()
    && print.number.replace(/^0+(?=\d)/, '').toLowerCase() === String(card.number).replace(/^0+(?=\d)/, '').toLowerCase()));
  if (!variants.length) return;
  const verified = variants.filter(variant => variant.print);
  const item = { ...product, variants, available: product.available && variants.some(v => v.available) };
  if (matches(item, card)) return item;
  if (!verified.length) return;
  const tagged = { ...item, collector_number: verified[0].print.number, variants: verified,
    available: product.available && verified.some(v => v.available) };
  if (matches(tagged, card)) return tagged;
}

function createCollectionLookup(now, ttl = defaults) {
  const cache = new Map();
  return async function lookup(store, card, readPage, signal) {
    const slug = collectionSlug(store.id, card);
    if (!slug) return [];
    const key = store.id + '/' + slug;
    let entry = cache.get(key);
    if (!entry || entry.expires <= now() || entry.controller.signal.aborted) {
      if (cache.size >= 12) cache.delete(cache.keys().next().value);
      entry = { expires: Infinity, users: 0, controller: new AbortController() };
      cache.set(key, entry);
      entry.promise = (async () => {
        const products = [];
        let incomplete = false;
        let oldest = Infinity;
        for (let page = 1; page <= 5; page++) {
          try {
            const data = await readPage('/collections/' + slug + '/products.json?limit=250&page=' + page, entry.controller.signal);
            const items = Array.isArray(data) ? data : data.products;
            const checkedAt = data.checkedAt || new Date(now()).toISOString();
            oldest = Math.min(oldest, Date.parse(checkedAt));
            for (const raw of items) {
              const item = single(raw, store.id, checkedAt);
              if (item) products.push(item);
            }
            if (items.length < 250) break;
            if (page === 5) incomplete = true;
          } catch { incomplete = true; break; } // Keep verified pages. Unmatched cards use discovery.
        }
        entry.expires = Math.min(now(), oldest) + (incomplete ? ttl.failure : products.length ? ttl.offer : ttl.empty);
        return { products, incomplete };
      })().finally(() => { entry.done = true; });
    }
    const { products, incomplete } = await subscribe(entry, signal);
    const matches = products.map(item => forPrinting(item, card)).filter(Boolean);
    if (matches.length && (incomplete || matches.some(item => item.incomplete))) matches.incomplete = true;
    return matches;
  };
}

module.exports = { createCollectionLookup };
