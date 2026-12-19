const directory = require('../data/stores.json');
const { matches, matchesLink } = require('./store-links');
const conditions = {
  '401games': ['NM', 'LP', 'MP', 'HP', 'DMG'],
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
const sources = ['facetoface', 'silvergoblin', '401games', 'cardbrawlers', 'locallegends'].map(id => {
  const store = directory.find(store => store.id === id);
  return { ...store, origin: new URL(store.searchUrlTemplate.mtg).origin };
});
function createStorePrices({ fetchImpl = fetch, stores = sources, now = Date.now, rememberProducts = () => {} } = {}) {
  const cache = new Map(), pending = new Map(), cooldown = new Map(), pools = new Map(), currencies = new Map(), responses = new Map(), downloads = new Map();
  const listeners = new Map(), latest = new Map();
  async function json(origin, path, signal) {
    const key = origin + path;
    if (responses.get(key)?.expires > now()) return responses.get(key).data;
    if (downloads.has(key)) return downloads.get(key);
    if (!pools.has(origin)) pools.set(origin, { lanes: Array.from({ length: 3 }, () => Promise.resolve()), next: 0, start: Promise.resolve() });
    const pool = pools.get(origin), lane = pool.next++ % pool.lanes.length;
    const job = pool.lanes[lane].then(async () => {
      if (responses.get(key)?.expires > now()) return responses.get(key).data;
      // Overlap slow responses, while keeping starts paced and at most three
      // requests active per shop. Shared requests (e.g. cart.js) download once.
      const turn = pool.start;
      pool.start = turn.then(() => new Promise(resolve => setTimeout(resolve, 150)));
      await turn;
      if (signal?.aborted) throw new Error('requestTimeout');
      if ((cooldown.get(origin) || 0) > now()) throw new Error('rateLimited');
      const timeout = AbortSignal.timeout(8000);
      let response;
      try {
        response = await fetchImpl(origin + path, { headers: { Accept: 'application/json' }, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      } catch (error) {
        if (!signal?.aborted && path !== '/cart.js') cooldown.set(origin, now() + 15000);
        throw error;
      }
      if (response.status === 429) {
        const header = response.headers.get('retry-after');
        cooldown.set(origin, now() + Math.max(1000, Number(header) * 1000 || Date.parse(header) - now() || 60000));
      }
      else if (path !== '/cart.js' && (response.status === 403 || response.status >= 500)) cooldown.set(origin, now() + 15000);
      // Shopify .js Ajax responses are JSON served as text/javascript on some
      // shops. Parse as JSON only; never execute script or consume HTML.
      if (!response.ok || !/^(?:application\/json|(?:text|application)\/javascript)/i.test(response.headers.get('content-type') || '')) throw new Error('sourceUnavailable');
      const data = await response.json();
      if (responses.size >= 2000) responses.delete(responses.keys().next().value);
      responses.set(key, { data, expires: now() + 600000 });
      return data;
    });
    pool.lanes[lane] = job.catch(() => {});
    const download = job.finally(() => downloads.delete(key));
    downloads.set(key, download);
    return download;
  }
  async function fromStore(store, card, signal, publish) {
    if (card.number && /^\d+[a-z]?$/i.test(card.number) && !card.set) return [];
    const { origin } = store;
    const currency = (async () => {
      let cart = currencies.get(origin);
      if (!cart || cart.expires < now()) {
        cart = { ...(await json(origin, '/cart.js', signal)), expires: now() + 3600000 };
        currencies.set(origin, cart);
      }
      return cart;
    })().catch(() => {
      currencies.set(origin, { unavailable: true, expires: now() + 15000 });
      return null;
    });
    async function searchProducts(condition = '') {
      // Collector numbers repeat across games and sets. Searching only for the
      // number fills Shopify's ten-result window with unrelated products.
      const identity = card.game === 'pokemon' && store.id === 'facetoface' && card.setCode && card.number
        ? [card.name, `${card.setCode}-${card.number}`] : [card.name, card.set, card.number];
      const params = new URLSearchParams({ q: [...identity, condition].filter(Boolean).join(' '),
        'resources[type]': 'product', 'resources[limit]': '10', 'resources[options][fields]': 'title,tag,variants.title',
        'resources[options][unavailable_products]': 'show' });
      const search = await json(origin, `/search/suggest.json?${params}`, signal);
      const candidates = search.resources?.results?.products;
      if (!Array.isArray(candidates)) throw new Error('invalidResponse');
      const products = candidates.filter(item => matchesLink(item, card) && /^[\w-]{1,240}$/.test(item.handle));
      rememberProducts(store.id, card, products);
      publish([], products.map(item => ({ storeId: store.id, storeName: store.name,
        url: `${origin}/products/${item.handle}`, available: typeof item.available === 'boolean' ? item.available : null })));
      return products;
    }
    // Product discovery is independent of currency and stock. A currency failure
    // must not hide an otherwise valid (possibly sold-out) product page.
    const candidates = await searchProducts();
    const cart = await currency;
    if (!cart || cart.unavailable) throw new Error('currencyUnavailable');
    if (cart.currency !== 'CAD') return [];
    const offers = [];
    function add(item, variant, cents) {
      if (cents == null || typeof variant.available !== 'boolean') return;
      if (variant.id != null && !Number.isSafeInteger(variant.id)) return;
      const url = `${origin}/products/${encodeURIComponent(item.handle)}${variant.id != null ? `?variant=${variant.id}` : ''}`;
      if (offers.some(offer => offer.url === url)) return;
      offers.push({ storeId: store.id, storeName: store.name, game: card.game, name: card.name, set: card.set, number: card.number,
        matchLevel: matches(item, card) ? 'printing' : 'edition',
        currency: 'CAD', price: cents / 100, available: variant.available, variant: variant.title || null,
        url, checkedAt: new Date(now()).toISOString() });
      publish(offers, []);
    }
    if (conditions[store.id]) {
      // Predictive variants contain decimal prices and explicit variant stock.
      // Product-level price_min can belong to an unavailable condition.
      const singles = candidates.filter(item => /single/i.test(item.type || ''));
      const collect = item => {
        for (const variant of item.variants || []) if (Number.isSafeInteger(variant.id)) add(item, variant, decimalCents(variant.price));
        const min = decimalCents(item.price_min), max = decimalCents(item.price_max);
        if (min != null && min === max && !(item.variants || []).length) add(item, { available: item.available }, min);
      };
      singles.forEach(collect);
      const unresolved = singles.filter(item => item.available === true && (decimalCents(item.price_min) == null
        || decimalCents(item.price_max) == null || decimalCents(item.price_min) !== decimalCents(item.price_max)));
      const handles = new Set(unresolved.map(item => item.handle));
      for (const condition of handles.size ? conditions[store.id] : []) {
        try { for (const item of await searchProducts(condition)) if (handles.has(item.handle)) collect(item); }
        catch (error) { if (!offers.length) throw error; break; }
        if (unresolved.every(item => offers.some(offer => offer.available && offer.url.startsWith(`${origin}/products/${item.handle}?`)
          && Math.round(offer.price * 100) === decimalCents(item.price_min)))) break;
      }
      return offers;
    }
    for (const item of candidates.slice(0, 3)) {
      const product = await json(origin, `/products/${encodeURIComponent(item.handle)}.js`, signal);
      if (!matchesLink(product, card) || !/single/i.test(product.type || '') || /\b(lot|playset|bundle|booster|box)\b/i.test(product.title)) continue;
      for (const variant of product.variants || []) {
        if (!Number.isSafeInteger(variant.price) || variant.price < 0 || typeof variant.available !== 'boolean' || !Number.isSafeInteger(variant.id)) continue;
        add(item, variant, variant.price);
      }
    }
    return offers;
  }
  return async function prices(card, onUpdate) {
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
      const offers = [], listings = [], unavailable = [];
      const snapshot = complete => ({ offers: [...offers].sort((a, b) => Number(b.available) - Number(a.available) || a.price - b.price),
        listings: [...listings], unavailable: [...unavailable], partial: true, complete, checkedAt: new Date(now()).toISOString() });
      const notify = () => {
        const value = snapshot(false); latest.set(key, value);
        for (const listener of listeners.get(key) || []) { try { listener(value); } catch { /* Disconnected subscriber. */ } }
      };
      await Promise.all(stores.filter(store => store.active && store.games.includes(card.game)).map(async store => {
        try { await fromStore(store, card, signal, (quotes, products) => {
          for (const offer of quotes) if (!offers.some(existing => existing.url === offer.url)) offers.push(offer);
          for (const listing of products) if (!listings.some(existing => existing.url === listing.url)) listings.push(listing);
          notify();
        }); } catch { unavailable.push(store.id); notify(); }
      }));
      const value = snapshot(true);
      if (cache.size >= 300) cache.delete(cache.keys().next().value);
      cache.set(key, { value, expires: now() + (offers.length ? 600000 : 60000) });
      return value;
    })().finally(() => { pending.delete(key); listeners.delete(key); latest.delete(key); });
    pending.set(key, task); return task;
  };
}
module.exports = { createStorePrices, sources };
