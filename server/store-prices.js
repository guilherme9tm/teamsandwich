const directory = require('../data/stores.json');
const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const contains = (text, value) => (` ${normalize(text)} `).includes(` ${normalize(value)} `);

// Only explicitly verified public Shopify Ajax endpoints. Never accepts client URLs.
const sources = ['facetoface', 'silvergoblin', '401games'].map(id => {
  const store = directory.find(store => store.id === id);
  return { ...store, origin: new URL(store.searchUrlTemplate.mtg).origin };
});
function createStorePrices({ fetchImpl = fetch, stores = sources, now = Date.now } = {}) {
  const cache = new Map(), pending = new Map(), cooldown = new Map();
  let tail = Promise.resolve();
  async function json(origin, path, signal) {
    const job = tail.then(async () => {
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
      return response.json();
    });
    tail = job.catch(() => {}).then(() => new Promise(resolve => setTimeout(resolve, 150)));
    return job;
  }
  async function fromStore(store, card, signal) {
    const { origin } = store;
    const cart = await json(origin, '/cart.js', signal);
    if (cart.currency !== 'CAD') return [];
    const params = new URLSearchParams({ q: [card.name, card.set, card.number].join(' '), 'resources[type]': 'product', 'resources[limit]': '10' });
    const search = await json(origin, `/search/suggest.json?${params}`, signal);
    const candidates = search.resources?.results?.products;
    if (!Array.isArray(candidates)) throw new Error('invalidResponse');
    const offers = [];
    for (const item of candidates.filter(item => contains(item.title, card.name) && contains(item.title, card.set)).slice(0, 3)) {
      if (!/^[\w-]{1,240}$/.test(item.handle)) continue;
      const product = await json(origin, `/products/${encodeURIComponent(item.handle)}.js`, signal);
      if (!contains(product.title, card.name) || !contains(product.title, card.set)
        || !contains(product.title, String(card.number).replace(/^0+(?=\d)/, '')) && !contains(product.title, card.number)
        || !/single/i.test(product.type || '') || /\b(lot|playset|bundle|booster|box)\b/i.test(product.title)) continue;
      for (const variant of product.variants || []) {
        if (!Number.isSafeInteger(variant.price) || variant.price < 0 || typeof variant.available !== 'boolean' || !Number.isSafeInteger(variant.id)) continue;
        offers.push({ storeId: store.id, storeName: store.name, game: card.game, name: card.name, set: card.set, number: card.number,
          currency: 'CAD', price: variant.price / 100, available: variant.available, variant: variant.title || null,
          url: `${origin}/products/${encodeURIComponent(item.handle)}?variant=${variant.id}`, checkedAt: new Date(now()).toISOString() });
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
      if (card.set && card.number) for (const store of stores.filter(store => store.active && store.games.includes(card.game))) {
        try { offers.push(...await fromStore(store, card, signal)); } catch { unavailable.push(store.id); }
      }
      offers.sort((a, b) => Number(b.available) - Number(a.available) || a.price - b.price);
      const value = { offers, unavailable, partial: true, checkedAt: new Date(now()).toISOString() };
      if (cache.size >= 300) cache.delete(cache.keys().next().value);
      cache.set(key, { value, expires: now() + 600000 });
      return value;
    })().finally(() => pending.delete(key));
    pending.set(key, task); return task;
  };
}
module.exports = { createStorePrices, sources };
