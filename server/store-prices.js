const OfferModel = require('../js/offer-model');
const { createInventory } = require('./store-inventory');
const { sources } = require('./store-search');
const { createStoreTransport, subscribe } = require('./store-transport');

function integer(value, fallback, min = 1, max = 86400000) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : fallback;
}
function settings(options) {
  const env = process.env;
  return {
    timeoutMs: integer(options.timeoutMs ?? env.STORE_TIMEOUT_MS, 8000),
    deadlineMs: integer(options.deadlineMs ?? env.STORE_DEADLINE_MS, 25000),
    retries: integer(options.retries ?? env.STORE_RETRIES, 1, 0, 3),
    intervalMs: integer(options.intervalMs ?? env.STORE_INTERVAL_MS, 500, 0),
    concurrency: integer(options.concurrency, 3, 1, 3),
    maxResponses: integer(options.maxResponses, 1200, 1, 3000),
    maxEntries: integer(options.maxEntries, 300, 1, 1000),
    ttl: Object.fromEntries(Object.entries(OfferModel.ttl).map(([key, value]) =>
      [key, integer(options.ttl?.[key] ?? env['STORE_TTL_' + key.toUpperCase() + '_MS'], value)]))
  };
}
function ledger(now) {
  const offers = new Map(), listings = new Map(), ranges = new Map();
  const checkedStores = [], unavailableReasons = {};
  let observed = Infinity;
  function update(change) {
    if (change.checkedAt) observed = Math.min(observed, Date.parse(change.checkedAt));
    for (const product of change.replaceProducts || []) {
      for (const [url, row] of offers) if (row.productUrl === product) offers.delete(url);
      ranges.delete(product);
      listings.delete(product);
    }
    for (const row of change.offers || []) {
      const offer = OfferModel.normalizePrice(row);
      if (offer) offers.set(offer.url, offer);
    }
    for (const row of change.ranges || []) ranges.set(row.url, row);
    for (const row of change.listings || []) {
      listings.set(row.url, row);
      if (ranges.has(row.url)) ranges.set(row.url, { ...ranges.get(row.url), available: row.available });
    }
  }
  function snapshot(complete) {
    const unavailable = Object.keys(unavailableReasons);
    const result = {
      offers: [...offers.values()].sort(OfferModel.compare),
      listings: [...listings.values()], ranges: [...ranges.values()],
      checkedStores: [...checkedStores], unavailable, unavailableReasons: { ...unavailableReasons },
      partial: !complete || unavailable.length > 0, complete
    };
    result.checkedAt = new Date(OfferModel.oldest(result, Math.min(observed, now()))).toISOString();
    return result;
  }
  return { update, snapshot, checkedStores, unavailableReasons };
}

const reasons = new Set(['currencyMismatch', 'currencyUnavailable', 'rateLimited', 'invalidResponse',
  'requestTimeout', 'storeForbidden', 'storeRedirect', 'networkError', 'storeServerError', 'productNotFound']);
function createStorePrices(options = {}) {
  const { fetchImpl = fetch, stores = sources, now = Date.now, rememberProducts, random = Math.random } = options;
  const config = settings(options);
  const transport = createStoreTransport({ ...config, fetchImpl, now, random });
  const fromStore = createInventory({ json: transport.json, now, rememberProducts, ttl: config.ttl });
  const cache = new Map(), pending = new Map();

  async function collect(job, key, card, eligible, collection) {
    const state = ledger(now);
    const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(config.deadlineMs)]);
    function publish(change) {
      if (signal.aborted) return;
      state.update(change);
      job.latest = state.snapshot(false);
      for (const listener of job.listeners) {
        try { listener(job.latest); } catch { /* A detached view cannot break another subscription. */ }
      }
    }
    await Promise.all(eligible.map(async store => {
      try {
        await fromStore(store, card, signal, publish, collection);
        signal.throwIfAborted();
        state.checkedStores.push(store.id);
      } catch (error) {
        state.unavailableReasons[store.id] = signal.aborted ? 'requestTimeout'
          : reasons.has(error.message) ? error.message : 'sourceUnavailable';
      }
    }));
    job.controller.signal.throwIfAborted();
    const value = state.snapshot(true);
    const cooldowns = eligible.filter(store => value.unavailable.includes(store.id))
      .map(store => transport.cooldown(store.origin)).filter(ms => ms > 0);
    if (cooldowns.length) value.retryAfterMs = Math.min(...cooldowns);
    else if (Object.values(state.unavailableReasons).includes('requestTimeout')) {
      value.retryAfterMs = config.ttl.failure;
    }
    const failed = value.unavailable.length && !value.checkedStores.length && !value.listings.length;
    const expires = failed ? now() + (value.retryAfterMs || config.ttl.failure)
      : Math.min(Date.parse(value.checkedAt) + config.ttl.offer, (value.unavailable.length ? now() : Date.parse(value.checkedAt)) + OfferModel.lifetime(value, config.ttl));
    value.expiresAt = new Date(expires).toISOString();
    if (cache.size >= config.maxEntries) cache.delete(cache.keys().next().value);
    if (expires > now()) cache.set(key, { value, expires });
    return value;
  }

  async function prices(card, onUpdate, collection = false, { stores: selected, signal } = {}) {
    signal?.throwIfAborted();
    const eligible = stores.filter(store => store.active && store.games.includes(card.game)
      && (!selected || selected.includes(store.id)));
    const key = JSON.stringify([card, eligible.map(store => store.id)]);
    const hit = cache.get(key);
    if (hit?.expires > now()) {
      const value = hit.value.retryAfterMs ? { ...hit.value, retryAfterMs: Math.max(1, hit.expires - now()) } : hit.value;
      onUpdate?.(value);
      return value;
    }
    cache.delete(key);
    let job = pending.get(key);
    if (!job || job.controller.signal.aborted) {
      if (pending.size >= 30) throw Object.assign(new Error('sourceBusy'), { status: 503 });
      job = { users: 0, controller: new AbortController(), listeners: new Set() };
      job.promise = collect(job, key, card, eligible, collection).finally(() => {
        job.done = true;
        if (pending.get(key) === job) pending.delete(key);
      });
      pending.set(key, job);
    }
    if (onUpdate) {
      job.listeners.add(onUpdate);
      if (job.latest) onUpdate(job.latest);
    }
    return subscribe(job, signal, () => job.listeners.delete(onUpdate));
  }
  prices.json = transport.json;
  return prices;
}
module.exports = { createStorePrices, sources, settings };
