const directory = require('../data/stores.json');
const { matches, matchesLink } = require('./store-links');
const { createCollectionLookup } = require('./store-collections');
const { priceStores, shopifyHeaders, searchTerms, searchPath, validHandle } = require('./store-search');
const conditions = {
  '401games': ['NM', 'SP', 'LP', 'MP', 'HP', 'DMG'],
  facetoface: ['NM', 'PL', 'HP', 'DMG'],
  silvergoblin: ['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'],
  cardbrawlers: ['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'],
  locallegends: ['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged']
};
function decimalCents(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value);
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}
// Only explicitly verified public Shopify Ajax endpoints. Never accepts client URLs.
const sources = priceStores.map(id => {
  const store = directory.find(store => store.id === id);
  return { ...store, origin: new URL(Object.values(store.searchUrlTemplate).find(Boolean)).origin };
});
// Retain inventory fields only. Store descriptions and image galleries can be
// much larger than the data needed by a whole page of quotes.
function inventory({ id, title, vendor, tags, handle, type, available, price_min, price_max, variants }) {
  return { id, title, vendor, tags, handle, type, available, price_min, price_max,
    variants: Array.isArray(variants) ? variants.filter(Boolean).map(({ id, title, price, available }) => ({ id, title, price, available })) : [] };
}
function createStorePrices({ fetchImpl = fetch, stores = sources, now = Date.now, rememberProducts = () => {} } = {}) {
  const cache = new Map(), pending = new Map(), cooldown = new Map(), pools = new Map(), currencies = new Map(), responses = new Map(), downloads = new Map();
  const listeners = new Map(), latest = new Map();
  const collectionLookup = createCollectionLookup(now);
  function checkCooldown(origin) {
    const paused = cooldown.get(origin);
    if (paused?.until > now()) throw new Error(paused.reason);
  }
  function pause(origin, reason, delay) {
    const until = now() + delay;
    if (!(cooldown.get(origin)?.until >= until)) cooldown.set(origin, { reason, until });
    throw new Error(reason);
  }
  async function json(origin, path, signal) {
    const key = origin + path;
    if (responses.get(key)?.expires > now()) return responses.get(key).data;
    if (downloads.has(key)) return downloads.get(key);
    checkCooldown(origin);
    if (!pools.has(origin)) pools.set(origin, { lanes: Array.from({ length: 3 }, () => Promise.resolve()), next: 0, start: Promise.resolve() });
    const pool = pools.get(origin), lane = pool.next++ % pool.lanes.length;
    const job = pool.lanes[lane].then(async () => {
      if (responses.get(key)?.expires > now()) return responses.get(key).data;
      checkCooldown(origin);
      if (signal?.aborted) throw new Error('requestTimeout');
      // Overlap slow responses, while keeping starts paced and at most three
      // requests active per shop. Shared requests (e.g. cart.js) download once.
      const turn = pool.start;
      pool.start = turn.then(() => new Promise(resolve => setTimeout(resolve, 500)));
      await turn;
      if (signal?.aborted) throw new Error('requestTimeout');
      checkCooldown(origin);
      const timeout = AbortSignal.timeout(8000);
      let response;
      try {
        response = await fetchImpl(origin + path, { headers: shopifyHeaders,
          redirect: 'manual', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      } catch {
        if (signal?.aborted || timeout.aborted) throw new Error('requestTimeout');
        pause(origin, 'networkError', 15000);
      }
      if (response.status === 429) {
        const header = response.headers.get('retry-after');
        const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now();
        pause(origin, 'rateLimited', Number.isFinite(delay) ? Math.max(1000, delay) : 60000);
      }
      if (response.status >= 300 && response.status < 400) throw new Error('storeRedirect');
      if (response.status === 403) pause(origin, 'storeForbidden', 30000);
      if (response.status >= 500) pause(origin, 'storeServerError', 15000);
      // Shopify .js Ajax responses are JSON served as text/javascript on some
      // shops. Parse as JSON only; never execute script or consume HTML.
      if (!response.ok) throw new Error('sourceUnavailable');
      if (!/^(?:application\/json|(?:text|application)\/javascript)/i.test(response.headers.get('content-type') || '')) throw new Error('invalidResponse');
      const raw = await response.json();
      if (path === '/cart.js') return { currency: raw.currency };
      const products = raw.resources?.results?.products;
      if (path.startsWith('/search/') && !Array.isArray(products)) throw new Error('invalidResponse');
      // Read only the currency set by this response. Never store session cookies.
      const currency = response.headers.getSetCookie?.().map(cookie => /^cart_currency=([A-Z]{3})(?:;|$)/.exec(cookie)?.[1]).find(Boolean);
      if (path.startsWith('/collections/')) {
        if (!Array.isArray(raw.products) || raw.products.length > 250) throw new Error('invalidResponse');
        return { products: raw.products, currency };
      }
      const data = path.startsWith('/search/') ? { products: products.filter(Boolean).map(inventory), currency }
        : { product: inventory(raw), currency };
      if (responses.size >= 1200) responses.delete(responses.keys().next().value);
      responses.set(key, { data, expires: now() + (data.products?.length === 0 ? 60000 : 600000) });
      return data;
    });
    pool.lanes[lane] = job.catch(() => {});
    const download = job.finally(() => downloads.delete(key));
    downloads.set(key, download);
    return download;
  }
  async function fromStore(store, card, signal, publish, collection) {
    if (card.number && /^\d+[a-z]?$/i.test(card.number) && !card.set) return [];
    const { origin } = store;
    const confirmCAD = async currency => {
      if (!currency) {
        let cart = currencies.get(origin);
        if (!cart || cart.expires <= now()) {
          const result = await json(origin, '/cart.js', signal);
          cart = { currency: result.currency, expires: now() + (result.currency === 'CAD' ? 3600000 : 60000) };
          currencies.set(origin, cart);
        }
        currency = cart.currency;
      }
      if (!currency) throw new Error('currencyUnavailable');
      if (currency !== 'CAD') throw new Error('currencyMismatch');
    };
    const search = async query => {
      const { products, currency } = await json(origin, searchPath(query), signal);
      const candidates = products.filter(item => validHandle(item.handle) && matchesLink(item, card)
        && (!item.type || /singles?\b/i.test(item.type)));
      return { candidates, currency };
    };
    let candidates = [], query, currency;
    if (collection) {
      candidates = await collectionLookup(store, card, async path => {
        const page = await json(origin, path, signal);
        await confirmCAD(page.currency);
        return page.products;
      });
    }
    const fromCollection = !!candidates.length;
    if (!fromCollection) {
      for (query of searchTerms(store.id, card)) {
        ({ candidates, currency } = await search(query));
        if (candidates.length) break;
      }
    }
    if (!candidates.length) return;
    const rank = item => (item.available === true ? 0 : 2) + (matches(item, card) ? 0 : 1);
    candidates.sort((a, b) => rank(a) - rank(b));
    rememberProducts(store.id, card, candidates);
    const listing = item => ({
      storeId: store.id, storeName: store.name, url: origin + '/products/' + item.handle,
      matchLevel: matches(item, card) ? 'printing' : 'edition',
      available: typeof item.available === 'boolean' ? item.available : null
    });
    publish({ listings: candidates.map(listing) });
    if (!fromCollection) await confirmCAD(currency);

    const offers = new Map(), ranges = [];
    function add(item, variant, cents) {
      if (cents == null || typeof variant.available !== 'boolean') return;
      if (variant.id != null && !Number.isSafeInteger(variant.id)) return;
      const product = listing(item);
      const url = product.url + (variant.id == null ? '' : '?variant=' + variant.id);
      offers.set(url, { ...product, game: card.game, name: card.name, set: card.set, number: card.number,
        currency: 'CAD', price: cents / 100, available: variant.available, variant: variant.title || null,
        url, checkedAt: item.checkedAt || new Date(now()).toISOString() });
    }
    const collect = item => {
      for (const variant of item.variants) {
        if (Number.isSafeInteger(variant.id)) add(item, variant, decimalCents(variant.price));
      }
    };
    const unresolved = [];
    for (const item of candidates) {
      if (!/singles?\b/i.test(item.type)) { unresolved.push(item); continue; }
      collect(item);
      if (fromCollection) continue;
      const min = decimalCents(item.price_min), max = decimalCents(item.price_max);
      if (min != null && min === max && typeof item.available === 'boolean') {
        if (!item.variants.length) add(item, { available: item.available }, min);
        if (!item.variants.length || item.variants.some(v => v.available === item.available && decimalCents(v.price) === min)) continue;
      }
      if (min != null && max != null && min < max && typeof item.available === 'boolean') {
        // The cheapest condition may be sold out. This is a range, not a quote.
        ranges.push({ ...listing(item), currency: 'CAD', min: min / 100, max: max / 100 });
        if (!item.available) continue;
      }
      if (min == null || !item.variants.some(v => v.available === true && decimalCents(v.price) === min)) unresolved.push(item);
    }
    if (offers.size || ranges.length) publish({ offers: [...offers.values()], ranges });

    // Read every condition in one request when the search supplied a product ID.
    // Verify that the detail response still belongs to this product and printing.
    const probe = new Set();
    for (const item of unresolved.slice(0, 3)) {
      if (!Number.isSafeInteger(item.id) && conditions[store.id]) {
        probe.add(item.handle);
        continue;
      }
      const { product: detail, currency: detailCurrency } = await json(origin, '/products/' + item.handle + '.js', signal);
      await confirmCAD(detailCurrency);
      if ((item.id != null && item.id !== detail.id) || (detail.handle && detail.handle !== item.handle)
        || !matchesLink(detail, card) || !/singles?\b/i.test(detail.type)) continue;
      const confirmed = { ...detail, handle: item.handle };
      const rows = detail.variants.filter(v => Number.isSafeInteger(v.id) && Number.isSafeInteger(v.price)
        && v.price >= 0 && typeof v.available === 'boolean');
      if (!rows.length) { probe.add(item.handle); continue; }
      for (const variant of rows) add(confirmed, variant, variant.price);
      const available = rows.some(v => v.available) || detail.available === true;
      publish({ offers: [...offers.values()], listings: [{ ...listing(confirmed), available }] });
    }

    // Some search feeds omit product IDs or complete variant records. Ask those
    // stores for individual conditions, restricted to the original handles.
    for (const condition of probe.size ? conditions[store.id] || [] : []) {
      const before = offers.size;
      const result = await search(query + ' ' + condition);
      if (result.candidates.length) await confirmCAD(result.currency);
      for (const item of result.candidates) {
        if (probe.has(item.handle) && /singles?\b/i.test(item.type)) collect(item);
      }
      if (offers.size !== before) publish({ offers: [...offers.values()] });
      if (unresolved.filter(item => probe.has(item.handle)).every(item => [...offers.values()].some(offer =>
        offer.available && offer.url.startsWith(listing(item).url + '?') && Math.round(offer.price * 100) === decimalCents(item.price_min)))) break;
    }
  }
  return async function prices(card, onUpdate, collection = false) {
    const key = JSON.stringify(card);
    if (cache.get(key)?.expires > now()) {
      onUpdate?.(cache.get(key).value);
      return cache.get(key).value;
    }
    if (!pending.has(key) && pending.size >= 30) throw Object.assign(new Error('sourceBusy'), { status: 503 });
    if (onUpdate) {
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(onUpdate);
      if (latest.has(key)) onUpdate(latest.get(key));
    }
    if (pending.has(key)) return pending.get(key).finally(() => listeners.get(key)?.delete(onUpdate));
    const task = (async () => {
      const signal = AbortSignal.timeout(25000);
      const offers = new Map(), listings = new Map(), ranges = new Map();
      const unavailable = [], checkedStores = [], unavailableReasons = {};
      const snapshot = complete => ({
        offers: [...offers.values()].sort((a, b) => Number(b.available) - Number(a.available)
          || Number(a.matchLevel === 'edition') - Number(b.matchLevel === 'edition') || a.price - b.price),
        listings: [...listings.values()], ranges: [...ranges.values()], unavailable: [...unavailable],
        checkedStores: [...checkedStores], unavailableReasons: { ...unavailableReasons },
        partial: true, complete, checkedAt: new Date(now()).toISOString()
      });
      const publish = change => {
        for (const offer of change.offers || []) offers.set(offer.url, offer);
        for (const range of change.ranges || []) ranges.set(range.url, range);
        for (const item of change.listings || []) {
          listings.set(item.url, item);
          if (ranges.has(item.url)) ranges.set(item.url, { ...ranges.get(item.url), available: item.available });
        }
        const value = snapshot(false);
        latest.set(key, value);
        for (const listener of listeners.get(key) || []) { try { listener(value); } catch { /* Disconnected subscriber. */ } }
      };
      const eligible = stores.filter(store => store.active && store.games.includes(card.game));
      await Promise.all(eligible.map(async store => {
        try {
          await fromStore(store, card, signal, publish, collection);
          checkedStores.push(store.id);
        } catch (error) {
          unavailable.push(store.id);
          unavailableReasons[store.id] = ['currencyMismatch', 'currencyUnavailable', 'rateLimited', 'invalidResponse',
            'requestTimeout', 'storeForbidden', 'storeRedirect', 'networkError', 'storeServerError'].includes(error?.message)
            ? error.message : 'sourceUnavailable';
        }
      }));
      const value = snapshot(true);
      // Do not extend the age of a previously downloaded collection on reuse.
      for (const offer of value.offers) if (offer.checkedAt < value.checkedAt) value.checkedAt = offer.checkedAt;
      if (!checkedStores.length && !listings.size && unavailable.length) {
        // A transient outage is shared by origin. Never pin a failed card for a
        // full minute after the store is reachable again.
        const delays = eligible.map(store => cooldown.get(store.origin)?.until - now()).filter(ms => ms > 0);
        if (delays.length || Object.values(unavailableReasons).includes('requestTimeout')) {
          value.retryAfterMs = delays.length ? Math.max(1000, Math.min(...delays)) : 5000;
        }
        return value;
      }
      if (cache.size >= 300) cache.delete(cache.keys().next().value);
      const expires = Math.min(Date.parse(value.checkedAt) + 600000, now() + (offers.size && !unavailable.length ? 600000 : 60000));
      cache.set(key, { value, expires });
      return value;
    })().finally(() => { pending.delete(key); listeners.delete(key); latest.delete(key); });
    pending.set(key, task); return task;
  };
}
module.exports = { createStorePrices, sources };
