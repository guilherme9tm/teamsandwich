const PokemonCards = (() => {
  function normalize(card) {
    const priceRecords = [];
    const fields = { normal: 'normal', holo: 'holofoil', reverse: 'reverse-holofoil' };
    const validId = value => ['number', 'string'].includes(typeof value) && /^[1-9]\d*$/.test(String(value));
    for (const variant of Array.isArray(card.variants_detailed) ? card.variants_detailed : []) {
      if (!variant?.variantId || !Object.hasOwn(fields, variant.type) || variant.size && variant.size !== 'standard') continue;
      const tcg = variant.pricing?.tcgplayer;
      const record = tcg?.[fields[variant.type]];
      if (typeof record?.marketPrice === 'number' && Number.isFinite(record.marketPrice) && record.marketPrice > 0 && tcg.unit === 'USD'
        && validId(record.productId) && record.productId === variant.thirdParty?.tcgplayer) {
        priceRecords.push({ printingId: card.id, variantId: variant.variantId, currency: 'USD', variant: variant.type, market: 'TCGplayer', source: 'tcgdex', value: record.marketPrice, updatedAt: tcg.updated || null, fetchedAt: card._retrievedAt || null });
      }
      const market = variant.pricing?.cardmarket;
      const field = variant.type === 'normal' ? 'trend' : variant.type === 'holo' ? 'trend-holo' : null;
      if (field && typeof market?.[field] === 'number' && Number.isFinite(market[field]) && market[field] > 0 && market.unit === 'EUR'
        && validId(market.idProduct) && market.idProduct === variant.thirdParty?.cardmarket) {
        priceRecords.push({ printingId: card.id, variantId: variant.variantId, currency: 'EUR', variant: variant.type, market: 'Cardmarket', source: 'tcgdex', value: market[field], updatedAt: market.updated || null, fetchedAt: card._retrievedAt || null });
      }
    }
    return CardData.normalizeCard({ id: card.id, game: 'pokemon', source: 'tcgdex', name: card.name,
      collection: { id: card.set?.id || card.id.slice(0, card.id.lastIndexOf('-')), name: card.set?.name || null },
      number: card.localId, rarity: card.rarity || null,
      images: card.image ? { small: `${card.image}/low.webp`, normal: `${card.image}/high.webp`, large: `${card.image}/high.webp`, fallback: `${card.image}/low.webp` } : {},
      prices: { usd: priceRecords.find(price => price.currency === 'USD' && price.variant === 'normal')?.value ?? null },
      fetchedAt: card._retrievedAt || null, metadata: { lang: 'en', detailed: !!card.category, type_line: [card.category, ...(card.types || [])].filter(Boolean).join(' · '),
        oracle_text: [...(card.abilities || []), ...(card.attacks || [])].map(effect => `${effect.name}${effect.damage ? ` (${effect.damage})` : ''}: ${effect.effect || ''}`).concat(card.effect || []).join('\n\n'),
        legalities: Object.fromEntries(Object.entries(card.legal || {}).map(([format, legal]) => [format, legal ? 'legal' : 'not_legal'])),
        hp: card.hp, artist: card.illustrator, variants: card.variants || {}, priceRecords, updatedAt: card.updated || null } });
  }
  function createProvider({ fetchImpl = (...args) => fetch(...args), now = Date.now, interval = 150, cardTtl = 300000 } = {}) {
    const cache = new Map();
    const pending = new Map();
    let tail = Promise.resolve();
    let nextStart = 0;
    let cooldown = 0;
    let proxyAvailable = typeof window !== 'undefined';
    async function download(path) {
      if (proxyAvailable) {
        try {
          const response = await fetchImpl(`/api/pokemon${path}`, { signal: AbortSignal.timeout(25000) });
          if (![404, 405].includes(response.status)) return response;
          if (response.status === 404) {
            const data = await response.clone().json().catch(() => null);
            if (data?.error && data.error !== 'notFound') return response;
          }
          // Static hosting/older deployments can still use the public API.
          proxyAvailable = false;
        } catch { /* A browser can still reach TCGdex if its own server is offline. */ }
      }
      let response;
      for (let attempt = 0; attempt < 2; attempt++) {
        try { response = await fetchImpl(`https://api.tcgdex.net/v2/en${path}`, { signal: AbortSignal.timeout(12000) }); }
        catch { if (attempt) throw new CardData.DataError('sourceUnavailable'); }
        if (response && response.status < 500) return response;
        if (!attempt) {
          await response?.body?.cancel().catch(() => {});
          response = null;
          await new Promise(resolve => setTimeout(resolve, 300 + Math.random() * 100));
        }
      }
      return response;
    }
    const persisted = typeof AppStorage !== 'undefined' ? AppStorage.session.readJSON('tcgdexCache', []) : [];
    if (Array.isArray(persisted)) for (const stored of persisted.slice(-100)) {
      if (Array.isArray(stored) && typeof stored[0] === 'string' && stored[1]?.data && Number.isFinite(stored[1].expires)
        && stored[1].expires > now() && stored[1].expires <= now() + 3600000) cache.set(stored[0], stored[1]);
    }
    let pocketCache = typeof AppStorage !== 'undefined' ? AppStorage.session.readJSON('tcgdexPocketSets', null) : null;
    let pocketPending = null;
    async function pocketSets() {
      if (pocketCache?.expires > now() && Array.isArray(pocketCache.ids)) return new Set(pocketCache.ids);
      if (!pocketPending) pocketPending = (async () => {
        const series = await request('/series/tcgp', { ttl: 3600000 });
        if (!Array.isArray(series.sets) || series.sets.some(set => typeof set.id !== 'string')) throw new CardData.DataError('invalidResponse', 502);
        pocketCache = { ids: series.sets.map(set => set.id), expires: now() + 3600000 };
        if (typeof AppStorage !== 'undefined') AppStorage.session.setItem('tcgdexPocketSets', JSON.stringify(pocketCache));
        return new Set(pocketCache.ids);
      })().finally(() => { pocketPending = null; });
      return pocketPending;
    }
    async function request(path, { signal, ttl = cardTtl } = {}) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const cached = cache.get(path);
      if (cached?.expires > now()) return cached.data;
      if (!pending.has(path)) {
        const job = tail.then(async () => {
          if (now() < cooldown) throw new CardData.DataError('rateLimited', 429);
          await new Promise(resolve => setTimeout(resolve, Math.max(0, nextStart - now())));
          nextStart = now() + interval;
          let response;
          try { response = await download(path); }
          catch { throw new CardData.DataError('sourceUnavailable'); }
          if (response.status === 429) {
            const wait = response.headers.get('retry-after');
            cooldown = now() + Math.max(1000, Number(wait) * 1000 || Date.parse(wait) - now() || 60000);
          }
          if (!response.ok) throw new CardData.DataError(response.status === 404 ? 'cardNotFoundTitle' : response.status === 429 ? 'rateLimited' : 'sourceUnavailable', response.status);
          let data;
          try { data = await response.json(); } catch { throw new CardData.DataError('invalidResponse', 502); }
          if (!data || typeof data !== 'object') throw new CardData.DataError('invalidResponse', 502);
          let collectedAt = now();
          if (path.startsWith('/cards')) {
            const detail = path.startsWith('/cards/');
            const cards = detail ? [data] : data;
            if (!Array.isArray(cards) || cards.some(card => typeof card?.id !== 'string' || typeof card.name !== 'string')
              || detail && data.id !== decodeURIComponent(path.slice('/cards/'.length))) throw new CardData.DataError('invalidResponse', 502);
            const downloaded = new Date(collectedAt).toISOString();
            for (const card of cards) {
              // The same-origin proxy may itself have returned a cached card.
              card._retrievedAt ??= downloaded;
              const original = Date.parse(card._retrievedAt);
              if (!Number.isFinite(original) || original > now() + 60000 || original + ttl <= now()) throw new CardData.DataError('invalidResponse', 502);
              collectedAt = Math.min(collectedAt, original);
            }
          }
          if (cache.size >= 100) cache.delete(cache.keys().next().value);
          cache.set(path, { data, expires: collectedAt + ttl });
          const snapshot = JSON.stringify([...cache]);
          if (snapshot.length <= 1000000 && typeof AppStorage !== 'undefined') AppStorage.session.setItem('tcgdexCache', snapshot);
          return data;
        });
        tail = job.catch(() => {});
        pending.set(path, job.finally(() => pending.delete(path)));
      }
      const data = await pending.get(path);
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      return data;
    }
    async function search({ query, set, category, page = 1, perPage = 30, signal } = {}) {
      const excluded = await pocketSets();
      const params = new URLSearchParams({ 'pagination:page': page, 'pagination:itemsPerPage': perPage });
      if (query) params.set('name', CardData.normalizeQuery(query));
      if (set) params.set('set.id', `eq:${set}`);
      if (category) params.set('category', `eq:${category}`);
      const data = await request(`/cards?${params}`, { signal });
      if (!Array.isArray(data) || data.some(card => !card.id || !card.name)) throw new CardData.DataError('invalidResponse', 502);
      // Search records omit set names. Resolve them once from the shared set
      // directory before requesting retailer prices, rather than quoting "sv06".
      const directory = await request('/sets?sort:field=releaseDate&sort:order=DESC', { signal }).catch(error => {
        if (CardData.isAbort(error)) throw error;
        return [];
      });
      const names = new Map((Array.isArray(directory) ? directory : []).map(set => [set.id, set.name]));
      return { cards: data.filter(card => !excluded.has(card.id.slice(0, card.id.lastIndexOf('-')))).map(card => {
        const id = card.set?.id || card.id.slice(0, card.id.lastIndexOf('-'));
        return normalize({ ...card, set: { ...card.set, id, name: card.set?.name || names.get(id) || null } });
      }), total: null, nextPage: data.length === perPage ? page + 1 : null };
    }
    async function get(id, options) {
      const excluded = await pocketSets();
      if (excluded.has(id.slice(0, id.lastIndexOf('-')))) throw new CardData.DataError('cardNotFoundTitle', 404);
      return normalize(await request(`/cards/${encodeURIComponent(id)}`, options));
    }
    async function externalPrinting(entry, options) {
      const matching = await request(`/sets?${new URLSearchParams({ 'abbreviation.official': `eq:${entry.set.toUpperCase()}` })}`, options);
      if (!Array.isArray(matching) || matching.length !== 1) return null;
      const set = await request(`/sets/${encodeURIComponent(matching[0].id)}`, options);
      const candidates = set.cards?.filter(card => String(card.localId).replace(/^0+(?=\d)/, '') === String(entry.number).replace(/^0+(?=\d)/, '')) || [];
      if (candidates.length !== 1 || candidates[0].name.toLowerCase() !== entry.name.toLowerCase()) return null;
      return get(candidates[0].id, options);
    }
    async function named(name, options) {
      const result = await search({ query: `eq:${name}`, ...options });
      if (!result.cards.length) throw new CardData.DataError('cardNotFoundTitle', 404);
      return get(result.cards[0].id, options);
    }
    return { id: 'pokemon', name: 'Pokémon TCG', search, get, named,
      async sets() {
        const excluded = await pocketSets();
        const data = await request('/sets?sort:field=releaseDate&sort:order=DESC');
        if (!Array.isArray(data)) throw new CardData.DataError('invalidResponse', 502);
        return data.filter(set => !excluded.has(set.id)).map(set => ({ ...set, code: set.id, icon_svg_uri: set.symbol ? `${set.symbol}.webp` : '', set_type: 'expansion', card_count: set.cardCount?.total || 0, released_at: set.releaseDate || null }));
      },
      async autocomplete(query, options) { return [...new Set((await search({ query, ...options })).cards.map(card => card.name))].slice(0, 8); },
      async collection(entries, options) {
        if (entries.length > 75) throw new CardData.DataError('invalidQuery', 400);
        const results = new Array(entries.length);
        let next = 0;
        async function worker() {
          while (next < entries.length) {
            if (options?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
            const index = next++; const entry = entries[index];
            try { results[index] = entry.set && entry.number ? await externalPrinting(entry, options) : await named(entry.name, options); }
            catch (error) {
              if (CardData.isAbort(error) || !options?.partial && error.status !== 404) throw error;
              results[index] = null;
              if (error.status === 429) { next = entries.length; return; }
            }
          }
        }
        await Promise.all([worker(), worker()]);
        return results;
      },
      async arts(card, page, options) {
        const result = await search({ query: `eq:${card.name}`, page, perPage: 6, ...options });
        const cards = [];
        for (const printing of result.cards) cards.push(await get(printing.id, options));
        return { ...result, cards };
      },
      async localized(card) { return card; }
    };
  }
  return { normalize, createProvider };
})();
CardData.register(PokemonCards.createProvider());
if (typeof module !== 'undefined') module.exports = PokemonCards;
