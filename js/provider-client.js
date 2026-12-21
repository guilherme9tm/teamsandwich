// Bounded, serial JSON transport for community APIs. A cancelled caller stops
// waiting; a deduplicated download can still finish for another subscriber.
const ProviderClient = (() => {
  function create(base, { fetchImpl = (...args) => fetch(...args), interval = 200, timeout = 12000, now = Date.now } = {}) {
    const cache = new Map(), pending = new Map();
    let tail = Promise.resolve(), cooldown = 0, bytes = 0;
    function subscribe(promise, signal) {
      if (!signal) return promise;
      if (signal.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
      return new Promise((resolve, reject) => {
        const abort = () => reject(new DOMException('Cancelled', 'AbortError'));
        signal.addEventListener('abort', abort, { once: true });
        promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
      });
    }
    function request(path, { signal, ttl = 300000 } = {}) {
      if (!path.startsWith('/') || path.startsWith('//')) return Promise.reject(new CardData.DataError('invalidQuery', 400));
      if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
      if (cache.get(path)?.expires > now()) return subscribe(Promise.resolve(cache.get(path).data), signal);
      if (!pending.has(path)) {
        if (pending.size >= 100) return Promise.reject(new CardData.DataError('sourceBusy', 503));
        const job = tail.then(async () => {
          if (cooldown > now()) throw new CardData.DataError('rateLimited', 429, Math.ceil((cooldown - now()) / 1000));
          let response;
          for (let attempt = 0; attempt < 2; attempt++) {
            try { response = await fetchImpl(base + path, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) }); }
            catch (error) {
              if (['AbortError', 'TimeoutError'].includes(error.name)) throw new CardData.DataError('requestTimeout');
              if (attempt) throw new CardData.DataError('sourceUnavailable');
            }
            if (response && response.status < 500) break;
            if (!attempt) {
              await response?.body?.cancel().catch(() => {});
              await new Promise(resolve => setTimeout(resolve, 300 + Math.random() * 100));
            }
          }
          if (response.status === 429) {
            const header = response.headers.get('retry-after');
            cooldown = now() + Math.max(1000, Number(header) * 1000 || Date.parse(header) - now() || 60000);
          }
          if (!response.ok) throw new CardData.DataError(response.status === 404 || response.status === 400 ? 'cardNotFoundTitle' : response.status === 429 ? 'rateLimited' : 'sourceUnavailable', response.status);
          let data;
          try { data = await response.json(); } catch { throw new CardData.DataError('invalidResponse', 502); }
          if (!data || typeof data !== 'object') throw new CardData.DataError('invalidResponse', 502);
          // These adapters slice and normalize raw rows again on every page.
          // Stamp the download once, before caching it.
          const retrievedAt = new Date(now()).toISOString();
          const rows = Array.isArray(data) ? data : data.data;
          if (Array.isArray(rows)) for (const row of rows) {
            if (row && typeof row === 'object') row._retrievedAt = retrievedAt;
          }
          const size = JSON.stringify(data).length * 2;
          if (size <= 4 * 1024 * 1024) {
            if (cache.has(path)) { bytes -= cache.get(path).size; cache.delete(path); }
            while (cache.size >= 100 || bytes + size > 4 * 1024 * 1024) {
              const oldest = cache.keys().next().value; bytes -= cache.get(oldest).size; cache.delete(oldest);
            }
            cache.set(path, { data, size, expires: now() + ttl }); bytes += size;
          }
          return data;
        });
        tail = job.catch(() => {}).then(() => new Promise(resolve => setTimeout(resolve, interval)));
        pending.set(path, job.finally(() => pending.delete(path)));
      }
      return subscribe(pending.get(path), signal);
    }
    return { request };
  }
  async function collection(entries, resolve, options) {
    if (entries.length > 75) throw new CardData.DataError('invalidQuery', 400);
    const output = new Array(entries.length); let index = 0;
    async function worker() {
      while (index < entries.length) {
        const current = index++;
        try { output[current] = await resolve(entries[current], options); }
        catch (error) {
          if (CardData.isAbort(error) || !options?.partial && ![400, 404].includes(error.status)) throw error;
          output[current] = null;
          if (error.status === 429) { index = entries.length; return; }
        }
      }
    }
    await Promise.all([worker(), worker()]); return output;
  }
  // Both community APIs use nonpositive values as unavailable prices.
  function referencePrice(value) {
    const prices = typeof CardPrices !== 'undefined' ? CardPrices : require('./prices.js');
    return prices.decimal(value);
  }
  return { create, collection, referencePrice };
})();
if (typeof module !== 'undefined') module.exports = ProviderClient;
