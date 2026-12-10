const directory = require('../data/stores.json');
const { matches } = require('./store-links');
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
function createStorePrices({ fetchImpl = fetch, stores = sources, now = Date.now } = {}) {
  const cache = new Map(), pending = new Map(), cooldown = new Map(), pools = new Map(), currencies = new Map(), responses = new Map(), downloads = new Map();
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
      const response = await fetchImpl(origin + path, { headers: { Accept: 'application/json' }, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (response.status === 429) {
        const header = response.headers.get('retry-after');
        cooldown.set(origin, now() + Math.max(1000, Number(header) * 1000 || Date.parse(header) - now() || 60000));
      }
      // Shopify .js Ajax responses are JSON served as text/javascript on some
      // shops. Parse as JSON only; never execute script or consume HTML.
      if (!response.ok || !/^(?:application\/json|(?:text|application)\/javascript)/i.test(response.headers.get('content-type') || '')) throw new Error('sourceUnavailable');
      const data = await response.json();
      if (responses.size >= 100) responses.delete(responses.keys().next().value);
      responses.set(key, { data, expires: now() + 600000 });
      return data;
    });
    pool.lanes[lane] = job.catch(() => {});
    const download = job.finally(() => downloads.delete(key));
    downloads.set(key, download);
    return download;
  }
  async function fromStore(store, card, signal) {
    if (card.number && /^\d+[a-z]?$/i.test(card.number) && !card.set) return [];
    const { origin } = store;
    let cart = currencies.get(origin);
    if (!cart || cart.expires < now()) {
      cart = { ...(await json(origin, '/cart.js', signal)), expires: now() + 3600000 };
      currencies.set(origin, cart);
    }
    if (cart.currency !== 'CAD') return [];
    async function searchProducts(condition = '') {
      // Collector numbers repeat across games and sets. Searching only for the
      // number fills Shopify's ten-result window with unrelated products.
      const identity = card.game === 'pokemon' && store.id === 'facetoface' && card.setCode && card.number
        ? [card.name, `${card.setCode}-${card.number}`] : [card.name, card.set, card.number];
      const params = new URLSearchParams({ q: [...identity, condition].filter(Boolean).join(' '),
        'resources[type]': 'product', 'resources[limit]': '10', 'resources[options][fields]': 'title,tag,variants.title' });
      const search = await json(origin, `/search/suggest.json?${params}`, signal);
      const candidates = search.resources?.results?.products;
      if (!Array.isArray(candidates)) throw new Error('invalidResponse');
      return candidates.filter(item => matches(item, card) && /^[\w-]{1,240}$/.test(item.handle));
    }
    const candidates = await searchProducts();
    const offers = [];
    function add(item, variant, cents) {
      if (cents == null || typeof variant.available !== 'boolean') return;
      if (variant.id != null && !Number.isSafeInteger(variant.id)) return;
      const url = `${origin}/products/${encodeURIComponent(item.handle)}${variant.id != null ? `?variant=${variant.id}` : ''}`;
      if (offers.some(offer => offer.url === url)) return;
      offers.push({ storeId: store.id, storeName: store.name, game: card.game, name: card.name, set: card.set, number: card.number,
        currency: 'CAD', price: cents / 100, available: variant.available, variant: variant.title || null,
        url, checkedAt: new Date(now()).toISOString() });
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
      if (!matches(product, card) || !/single/i.test(product.type || '') || /\b(lot|playset|bundle|booster|box)\b/i.test(product.title)) continue;
      for (const variant of product.variants || []) {
        if (!Number.isSafeInteger(variant.price) || variant.price < 0 || typeof variant.available !== 'boolean' || !Number.isSafeInteger(variant.id)) continue;
        add(item, variant, variant.price);
      }
    }
    return offers;
  }
  return async function prices(card) {
    const key = JSON.stringify(card);
    if (cache.get(key)?.expires > now()) return cache.get(key).value;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 30) throw Object.assign(new Error('sourceBusy'), { status: 503 });
    const task = (async () => {
      const signal = AbortSignal.timeout(25000);
      const offers = [], unavailable = [];
      await Promise.all(stores.filter(store => store.active && store.games.includes(card.game)).map(async store => {
        try { offers.push(...await fromStore(store, card, signal)); } catch { unavailable.push(store.id); }
      }));
      offers.sort((a, b) => Number(b.available) - Number(a.available) || a.price - b.price);
      const value = { offers, unavailable, partial: true, checkedAt: new Date(now()).toISOString() };
      if (cache.size >= 300) cache.delete(cache.keys().next().value);
      cache.set(key, { value, expires: now() + (offers.length ? 600000 : 60000) });
      return value;
    })().finally(() => pending.delete(key));
    pending.set(key, task); return task;
  };
}
module.exports = { createStorePrices, sources };
