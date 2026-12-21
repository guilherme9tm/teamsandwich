const { decimalCents, isCents, compatible, ttl: defaults } = require('../js/offer-model');
const { createCollectionLookup } = require('./store-collections');
const { matchLevel, productTraits, variantTraits } = require('./store-matching');
const { searchTerms, searchPath, validHandle } = require('./store-search');

const longConditions = ['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'];
const conditions = {
  '401games': ['NM', 'SP', 'LP', 'MP', 'HP', 'DMG'],
  facetoface: ['NM', 'PL', 'HP', 'DMG'],
  silvergoblin: longConditions, cardbrawlers: longConditions, locallegends: longConditions
};
const single = type => typeof type === 'string' && /\bsingles?\b/i.test(type);
const validId = id => Number.isSafeInteger(id) && id > 0;
const stock = item => typeof item?.available === 'boolean' ? item.available : null;
const descriptiveFields = ['id', 'title', 'condition', 'finish', 'language', 'art', 'edition', 'currency', 'available'];
const pick = (item, fields) => Object.fromEntries(fields.filter(key => item[key] != null).map(key => [key, item[key]]));

// Only retain inventory metadata, never cookies, descriptions or image galleries.
// Predictive search and collections report decimals. Ajax product.js reports cents.
function compact(raw, source, checkedAt) {
  const product = pick(raw, [...descriptiveFields, 'vendor', 'tags', 'handle', 'type', 'product_type',
    'price_min', 'price_max', 'game', 'setCode', 'set_code', 'collectorNumber', 'collector_number', 'printingId', 'rarity']);
  product.type ??= product.product_type;
  const detail = source === 'shopify-product';
  const rows = Array.isArray(raw.variants) ? raw.variants : [];
  const byId = new Map();
  let complete = Array.isArray(raw.variants) && rows.length < 250
    && (rows.length > 0 || raw.available === false);
  let invalid = false;
  for (const rawVariant of rows) {
    if (!validId(rawVariant?.id) || stock(rawVariant) == null) { complete = false; invalid = true; continue; }
    const variant = pick(rawVariant, [...descriptiveFields, 'price', 'sku']);
    if (typeof variant.title !== 'string') delete variant.title;
    if (detail ? !isCents(variant.price) : !decimalCents(variant.price)) invalid = true;
    if (byId.has(variant.id) && JSON.stringify(byId.get(variant.id)) !== JSON.stringify(variant)) {
      // Conflicting duplicates cannot prove price or availability.
      byId.set(variant.id, null);
      complete = false;
      invalid = true;
    } else byId.set(variant.id, variant);
  }
  const variants = [...byId.values()].filter(Boolean);
  const incomplete = invalid || detail && !complete;
  return { ...product, checkedAt, source, variants, complete, incomplete };
}

function parseInventory(path, raw, currency, checkedAt) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalidResponse');
  if (raw.currency != null) {
    if (typeof raw.currency !== 'string' || !/^[A-Z]{3}$/.test(raw.currency)) throw new Error('currencyUnavailable');
    if (currency && currency !== raw.currency) throw new Error('currencyUnavailable');
    currency = raw.currency;
  }
  if (path === '/cart.js') {
    if (!currency) throw new Error('currencyUnavailable');
    return { currency, checkedAt };
  }
  if (path.startsWith('/collections/')) {
    if (!Array.isArray(raw.products) || raw.products.length > 250) throw new Error('invalidResponse');
    return { products: raw.products, currency, checkedAt };
  }
  if (path.startsWith('/search/')) {
    const rows = raw.resources?.results?.products;
    if (!Array.isArray(rows) || rows.length > 10) throw new Error('invalidResponse');
    const products = [];
    for (const row of rows) {
      if (!row || typeof row.title !== 'string') continue;
      const handle = row.handle ?? /^\/products\/([\w-]+)(?:[?#]|$)/.exec(row.url)?.[1];
      if (validHandle(handle)) products.push(compact({ ...row, handle }, 'shopify-search', checkedAt));
    }
    return { products, currency, checkedAt, incomplete: products.length !== rows.length || products.some(product => product.incomplete) };
  }
  if (typeof raw.title !== 'string') throw new Error('invalidResponse');
  const product = compact(raw, 'shopify-product', checkedAt);
  return { product, currency, checkedAt, incomplete: product.incomplete };
}

function listing(store, card, product) {
  const level = matchLevel(product, card);
  const url = store.origin + '/products/' + product.handle;
  return {
    game: card.game, name: card.name, set: card.set || null, setCode: card.setCode || null,
    // Do not attribute a collector number or printing-specific rarity to a set-only match.
    number: level === 'printing' ? card.number : null,
    printingId: level === 'printing' ? card.printingId || card.id || null : null,
    rarity: product.rarity || (level === 'printing' ? card.rarity : null) || null,
    storeId: store.id, storeName: store.name, url, productUrl: url, productId: product.id ?? null,
    matchLevel: level, available: stock(product), checkedAt: product.checkedAt, source: product.source,
    ...productTraits(product, card)
  };
}

function quote(base, product, variant, cents, card) {
  if (!isCents(cents) || stock(variant) == null || base.matchLevel === 'card') return;
  if (variant.currency != null && variant.currency !== 'CAD') return;
  const traits = variantTraits(product, variant, card);
  if (!traits) return;
  const offer = {
    ...base, ...traits, currency: 'CAD', priceCents: cents, price: cents / 100,
    available: product.available !== false && variant.available, variant: variant.title || null,
    variantId: variant.id ?? null, url: base.productUrl + (variant.id == null ? '' : '?variant=' + variant.id)
  };
  if (compatible(offer, card)) return offer;
}

function createInventory({ json, now, rememberProducts = () => {}, ttl = defaults }) {
  const collectionLookup = createCollectionLookup(now, ttl);
  return async function fromStore(store, card, signal, publish, collection) {
    if (card.number && /^\d+[a-z]?$/i.test(card.number) && !card.set) return;
    const { origin } = store;
    const confirmCAD = async (currency, consumer = signal) => {
      if (!currency) currency = (await json(origin, '/cart.js', consumer)).currency;
      if (!currency) throw new Error('currencyUnavailable');
      if (currency !== 'CAD') throw new Error('currencyMismatch');
    };
    let incomplete = false;
    const search = async query => {
      const data = await json(origin, searchPath(query), signal);
      incomplete ||= data.incomplete;
      const candidates = data.products.filter(item => matchLevel(item, card) && (!item.type || single(item.type)));
      if (!candidates.length) publish({ checkedAt: data.checkedAt });
      return { candidates, currency: data.currency };
    };
    let candidates = [], query, currency;
    if (collection) {
      candidates = await collectionLookup(store, card, async (path, consumer) => {
        const page = await json(origin, path, consumer);
        await confirmCAD(page.currency, consumer);
        return page;
      }, signal);
      incomplete ||= !!candidates.incomplete;
    }
    const fromCollection = candidates.length > 0;
    if (!fromCollection) {
      for (query of searchTerms(store.id, card)) {
        ({ candidates, currency } = await search(query));
        if (candidates.length) break;
      }
    }
    if (!candidates.length) {
      if (incomplete) throw new Error('invalidResponse');
      return;
    }
    const rank = item => (matchLevel(item, card) === 'printing' ? 0 : 2) + Number(item.available !== true);
    candidates.sort((a, b) => rank(a) - rank(b));
    candidates = [...new Map(candidates.map(item => [item.handle, item])).values()];
    rememberProducts(store.id, card, candidates);
    publish({ listings: candidates.map(item => listing(store, card, item)) });
    if (!fromCollection) await confirmCAD(currency);

    const offers = new Map(), ranges = [], unresolved = [];
    function collect(item, base) {
      for (const variant of item.variants) {
        if (variant.currency != null && variant.currency !== 'CAD') { incomplete = true; continue; }
        const cents = item.source === 'shopify-product' ? variant.price : decimalCents(variant.price);
        const offer = quote(base, item, variant, cents, card);
        if (offer) offers.set(offer.url, offer);
      }
    }
    for (const item of candidates) {
      if (item.currency != null && item.currency !== 'CAD') { incomplete = true; continue; }
      const base = listing(store, card, item);
      if (base.matchLevel === 'card') continue;
      if (!single(item.type)) { unresolved.push(item); continue; }
      collect(item, base);
      if (fromCollection) continue;
      const min = decimalCents(item.price_min), max = decimalCents(item.price_max);
      if (min && min === max && stock(item) != null && !item.variants.length && !item.incomplete) {
        const offer = quote(base, item, { available: item.available }, min, card);
        if (offer) {
          // A uniform price is confirmed at product level. There is no variant ID.
          offers.set(base.url, offer);
          continue;
        }
      }
      if (min && max && min < max && stock(item) != null && compatible(base, card)) {
        ranges.push({ ...base, currency: 'CAD', minCents: min, maxCents: max, min: min / 100, max: max / 100 });
        if (!item.available) continue;
      }
      unresolved.push(item);
    }
    if (offers.size || ranges.length) publish({ offers: [...offers.values()], ranges });

    // A predictive result is not the complete variant list. Replace precisely
    // this product in the shared stream, never merge old stock into a full list.
    const probe = new Set();
    if (unresolved.length > 3) incomplete = true;
    for (const item of unresolved.slice(0, 3)) {
      if (!validId(item.id) && !item.variants.length && conditions[store.id]) { probe.add(item.handle); continue; }
      // A cached detail predating this search cannot override newer stock.
      const data = await json(origin, '/products/' + item.handle + '.js', signal, Date.parse(item.checkedAt));
      await confirmCAD(data.currency);
      const detail = data.product;
      if ((item.id != null && item.id !== detail.id) || (detail.handle && detail.handle !== item.handle)
        || !matchLevel(detail, card) || !single(detail.type)) { incomplete = true; continue; }
      const confirmed = { ...detail, handle: item.handle };
      const base = listing(store, card, confirmed);
      const ids = new Set(detail.variants.map(v => v.id));
      incomplete ||= data.incomplete;
      for (const [url, offer] of offers) {
        if (offer.productUrl !== base.url) continue;
        if (detail.complete || ids.has(offer.variantId)) offers.delete(url);
        else if (detail.available === false) offers.set(url, { ...offer, available: false });
      }
      collect(confirmed, base);
      if (detail.complete) {
        base.available = detail.available === false ? false : detail.variants.length
          ? detail.variants.some(v => v.available) : null;
      }
      const retained = !detail.complete ? ranges.filter(range => range.productUrl === base.url)
        .map(range => ({ ...range, available: base.available })) : [];
      publish({ replaceProducts: [base.url], offers: [...offers.values()].filter(row => row.productUrl === base.url),
        listings: [base], ranges: retained });
    }

    // Older feeds without a product ID expose only the matching condition.
    // Restrict follow-up queries to the original product handles.
    for (const condition of probe.size ? conditions[store.id] || [] : []) {
      const result = await search(query + ' ' + condition);
      if (result.candidates.length) await confirmCAD(result.currency);
      for (const item of result.candidates) {
        if (probe.has(item.handle) && single(item.type) && (!item.currency || item.currency === 'CAD')) {
          collect(item, listing(store, card, item));
        }
      }
      if (offers.size) publish({ offers: [...offers.values()] });
      if (unresolved.filter(item => probe.has(item.handle)).every(item => [...offers.values()].some(offer =>
        offer.available && offer.productUrl === origin + '/products/' + item.handle
          && offer.priceCents === decimalCents(item.price_min)))) break;
    }
    if (incomplete) throw new Error('invalidResponse');
  };
}
module.exports = { createInventory, parseInventory };
