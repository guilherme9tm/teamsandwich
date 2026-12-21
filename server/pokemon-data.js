// Same-origin access to the fixed public TCGdex API. No client-supplied hosts.
function createPokemonData({ fetchImpl = fetch, now = Date.now, interval = 150, timeout = 10000, cardTtl = 300000 } = {}) {
  const cache = new Map(), pending = new Map();
  const lanes = [Promise.resolve(), Promise.resolve()];
  let next = 0, start = Promise.resolve(), cooldown = 0, bytes = 0;
  const fail = (message, status = 502) => Object.assign(new Error(message), { status });
  return function get(path, query = '') {
    if (!/^\/(?:series\/tcgp|cards(?:\/[A-Za-z0-9.-]{1,80})?|sets(?:\/[A-Za-z0-9.-]{1,80})?)$/.test(path)) throw fail('invalidQuery', 400);
    const params = new URLSearchParams(query);
    const allowed = new Set(['name', 'set.id', 'category', 'abbreviation.official', 'pagination:page', 'pagination:itemsPerPage', 'sort:field', 'sort:order']);
    if ([...params].some(([key, value]) => !allowed.has(key) || value.length > 200)
      || [...params].length > 10 || query.length > 1500) throw fail('invalidQuery', 400);
    params.sort();
    const key = path + (params.size ? `?${params}` : '');
    if (cache.get(key)?.expires > now()) return Promise.resolve(cache.get(key).data);
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 100) throw fail('sourceBusy', 503);
    const lane = next++ % lanes.length;
    const task = lanes[lane].then(async () => {
      const turn = start;
      start = turn.then(() => new Promise(resolve => setTimeout(resolve, interval)));
      await turn;
      if (cooldown > now()) throw fail('rateLimited', 429);
      let response;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await fetchImpl(`https://api.tcgdex.net/v2/en${key}`, {
            headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(timeout)
          });
        } catch { if (attempt) throw fail('sourceUnavailable'); }
        if (response && response.status < 500) break;
        if (!attempt) {
          await response?.body?.cancel().catch(() => {});
          response = null;
          await new Promise(resolve => setTimeout(resolve, 300 + Math.random() * 100));
        }
      }
      if (response.status === 429) {
        const header = response.headers.get('retry-after');
        cooldown = now() + Math.max(1000, Number(header) * 1000 || Date.parse(header) - now() || 60000);
      }
      if (!response.ok) throw fail(response.status === 429 ? 'rateLimited' : response.status === 404 ? 'cardNotFoundTitle' : 'sourceUnavailable',
        response.status === 429 || response.status === 404 ? response.status : 502);
      if (!/^application\/json\b/i.test(response.headers.get('content-type') || '')) throw fail('invalidResponse');
      const text = await response.text();
      if (text.length > 2 * 1024 * 1024) throw fail('invalidResponse');
      let data;
      try { data = JSON.parse(text); } catch { throw fail('invalidResponse'); }
      if (!data || typeof data !== 'object') throw fail('invalidResponse');
      const collectedAt = now();
      if (path.startsWith('/cards')) {
        const cards = path === '/cards' ? data : [data];
        if (!Array.isArray(cards) || cards.some(card => typeof card?.id !== 'string' || typeof card.name !== 'string')
          || path !== '/cards' && data.id !== path.slice('/cards/'.length)) throw fail('invalidResponse');
        const timestamp = new Date(collectedAt).toISOString();
        for (const card of cards) card._retrievedAt = timestamp;
      }
      const size = JSON.stringify(data).length * 2;
      if (size > 4 * 1024 * 1024) return data;
      if (cache.has(key)) { bytes -= cache.get(key).size; cache.delete(key); }
      while (cache.size && (cache.size >= 100 || bytes + size > 4 * 1024 * 1024)) {
        const oldest = cache.keys().next().value; bytes -= cache.get(oldest).size; cache.delete(oldest);
      }
      cache.set(key, { data, size, expires: collectedAt + (path.startsWith('/cards') ? cardTtl : 3600000) }); bytes += size;
      return data;
    });
    lanes[lane] = task.catch(() => {});
    const result = task.finally(() => pending.delete(key));
    pending.set(key, result);
    return result;
  };
}
module.exports = { createPokemonData };
