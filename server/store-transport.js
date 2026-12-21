const { setTimeout: delay } = require('node:timers/promises');
const { shopifyHeaders } = require('./store-search');
const { parseInventory } = require('./store-inventory');

function retryDelay(header, now) {
  if (!header) return null;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  // Keep the absolute cooldown representable even for a malformed delta-seconds header.
  return Number.isFinite(ms) ? Math.min(8640000000000000 - now, Math.max(1000, ms)) : null;
}

const { subscribe } = require('./store-subscribe');

function createStoreTransport({ fetchImpl, now, ttl, timeoutMs, retries, intervalMs, concurrency, random, maxResponses }) {
  const responses = new Map(), downloads = new Map(), pools = new Map();
  function domain(origin) {
    if (!pools.has(origin)) pools.set(origin, {
      lanes: Array.from({ length: concurrency }, () => Promise.resolve()),
      start: Promise.resolve(), next: 0, until: 0, failures: 0
    });
    return pools.get(origin);
  }
  function check(pool) {
    if (pool.until > now()) throw new Error(pool.reason);
  }
  function trip(pool, reason, duration) {
    const until = now() + duration;
    if (until >= pool.until) Object.assign(pool, { until, reason });
    throw new Error(reason);
  }
  async function read(origin, path, signal, pool) {
    const response = await fetchImpl(origin + path, { headers: shopifyHeaders, redirect: 'manual', signal });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const after = retryDelay(response.headers.get('retry-after'), now());
      const status = response.status;
      if (status === 429) trip(pool, 'rateLimited', after ?? 60000);
      if (status === 403) trip(pool, 'storeForbidden', Math.max(after || 0, 30000));
      if (status === 503 || status >= 500 && after) trip(pool, 'storeServerError', after ?? ttl.failure);
      if (status >= 500) throw new Error('storeServerError');
      if (status === 404 || status === 410) throw new Error('productNotFound');
      throw new Error(status >= 300 && status < 400 ? 'storeRedirect' : 'sourceUnavailable');
    }
    if (!/^(?:application\/json|(?:text|application)\/javascript)(?:;|$)/i.test(response.headers.get('content-type') || '')) {
      await response.body?.cancel().catch(() => {});
      throw new Error('invalidResponse');
    }
    let raw;
    try { raw = await response.json(); } catch { throw new Error('invalidResponse'); }
    const currency = response.headers.getSetCookie?.().map(cookie =>
      /^cart_currency=([A-Z]{3})(?:;|$)/.exec(cookie)?.[1]).find(Boolean);
    if (!raw || typeof raw !== 'object') throw new Error('invalidResponse');
    return parseInventory(path, raw, currency, new Date(now()).toISOString());
  }
  async function attempt(origin, path, signal, pool) {
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let stop;
    try {
      const cancelled = new Promise((_, reject) => {
        stop = () => reject(new Error('requestTimeout'));
        combined.addEventListener('abort', stop, { once: true });
      });
      return await Promise.race([read(origin, path, combined, pool), cancelled]);
    } finally {
      clearTimeout(timeout);
      combined.removeEventListener('abort', stop);
    }
  }
  async function download(origin, path, signal, pool) {
    for (let attemptNo = 0; ; attemptNo++) {
      check(pool);
      signal.throwIfAborted();
      const start = pool.start;
      pool.start = start.then(() => delay(intervalMs));
      await start;
      signal.throwIfAborted();
      check(pool);
      try {
        const result = await attempt(origin, path, signal, pool);
        pool.failures = 0;
        return result;
      } catch (error) {
        signal.throwIfAborted();
        check(pool);
        if (['invalidResponse', 'currencyUnavailable', 'productNotFound', 'storeRedirect', 'sourceUnavailable'].includes(error.message)) throw error;
        const reason = ['storeServerError', 'requestTimeout'].includes(error.message) ? error.message : 'networkError';
        if (attemptNo >= retries || ++pool.failures >= 3) trip(pool, reason, ttl.failure);
        await delay(Math.ceil(250 * 2 ** attemptNo * (0.5 + random())), undefined, { signal });
      }
    }
  }
  async function json(origin, path, signal, minCheckedAt = -Infinity) {
    signal?.throwIfAborted();
    const key = origin + path;
    const hit = responses.get(key);
    if (hit?.expires > now() && Date.parse(hit.data.checkedAt) >= minCheckedAt) return hit.data;
    responses.delete(key);
    const pool = domain(origin);
    check(pool);
    let job = downloads.get(key);
    if (!job || job.controller.signal.aborted) {
      job = { users: 0, controller: new AbortController() };
      const lane = pool.next++ % pool.lanes.length;
      job.promise = pool.lanes[lane].then(async () => {
        const data = await download(origin, path, job.controller.signal, pool);
        // Collections have their own bounded, compact index. Never retain raw galleries.
        if (!data.incomplete && !path.startsWith('/collections/')) {
          if (responses.size >= maxResponses) responses.delete(responses.keys().next().value);
          const duration = path.startsWith('/search/') || data.currency && data.currency !== 'CAD' ? ttl.empty : ttl.offer;
          responses.set(key, { data, expires: Date.parse(data.checkedAt) + duration });
        }
        return data;
      }).finally(() => {
        job.done = true;
        if (downloads.get(key) === job) downloads.delete(key);
      });
      pool.lanes[lane] = job.promise.catch(() => {});
      downloads.set(key, job);
    }
    return subscribe(job, signal);
  }
  return { json, cooldown: origin => Math.max(0, domain(origin).until - now()) };
}

module.exports = { createStoreTransport, retryDelay, subscribe };
