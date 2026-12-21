const OnePieceCards = (() => {
  const families = ['sets', 'decks', 'promos', 'don'];
  function normalize(card, family = 'sets', collections = {}) {
    if (typeof card.card_name !== 'string' || (family !== 'don' && typeof card.card_set_id !== 'string') || typeof card.card_image_id !== 'string') throw new CardData.DataError('invalidResponse', 502);
    const id = [family, card.card_set_id || card.card_image_id, card.card_image_id].map(encodeURIComponent).join('~');
    const setId = card.set_id || card.structure_deck_id || card.deck_id || null;
    const setImage = collections[setId]?.image;
    let image = null;
    try {
      if (typeof card.card_image === 'string' && card.card_image.trim()) {
        const url = new URL(card.card_image, 'https://optcgapi.com');
        if (['optcgapi.com', 'www.optcgapi.com'].includes(url.hostname) && ['https:', 'http:'].includes(url.protocol) && url.pathname.startsWith('/media/')) {
          url.protocol = 'https:'; image = url.href;
        }
      }
    } catch { /* Ignore malformed source URLs. */ }
    const fallback = ['sets', 'decks'].includes(family) && /^(?:OP|ST|EB|PRB|PEB)\d{2}-\d{3}(?:_p\d+)?$/.test(card.card_image_id)
      ? `https://en.onepiece-cardgame.com/images/cardlist/card/${card.card_image_id}.png` : null;
    // OPTCG's market prices are TCGplayer USD, scoped to this exact artwork.
    const value = ProviderClient.referencePrice(card.market_price);
    const priceRecords = value != null
      ? [{ printingId: id, currency: 'USD', variant: 'normal', market: 'TCGplayer', value, source: 'optcgapi',
        artworkId: card.card_image_id, fetchedAt: card._retrievedAt || null, updatedAt: card.date_scraped || null }]
      : [];
    return CardData.normalizeCard({ id, game: 'onepiece', source: 'optcgapi', name: card.card_name,
      collection: { id: setId, name: card.set_name || card.structure_deck_name || card.deck_name || null }, number: card.card_set_id || null,
      rarity: card.rarity || null, images: image || fallback ? { normal: image || fallback, ...(image && fallback ? { fallback } : {}) } : {}, prices: {},
      fetchedAt: card._retrievedAt || null, priceUpdatedAt: card.date_scraped || null,
      metadata: { family, artworkId: card.card_image_id, lang: 'en', collectionImage: /^assets\/images\/onepiece\/sets\/[A-Z0-9-]+\.(?:png|jpg|webp)$/.test(setImage || '') ? setImage : 'assets/images/onepiece/logo.png', type_line: card.card_type || '', oracle_text: card.card_text || '',
        power: card.card_power, life: card.life, cost: card.card_cost, color: card.card_color,
        reportedPrice: { printingId: id, market: card.market_price ?? null, inventory: card.inventory_price ?? null, currency: 'USD' }, priceRecords } });
  }
  function createProvider(options = {}) {
    const client = ProviderClient.create('https://optcgapi.com/api', { interval: 250, ...options });
    let setImages;
    async function collectionImages() {
      if (!setImages) setImages = (options.fetchImpl || fetch)('data/onepiece-set-images.json').then(response => response.ok ? response.json() : {}).catch(() => ({}));
      return setImages;
    }
    async function rows(path, settings) {
      try {
        const data = await client.request(path, settings);
        if (!Array.isArray(data)) throw new CardData.DataError('invalidResponse', 502);
        return data;
      } catch (error) { if ([400, 404].includes(error.status)) return []; throw error; }
    }
    async function search({ query, set, page = 1, perPage = 30, signal } = {}) {
      let all = [];
      let sourceError = null;
      const artwork = await collectionImages();
      if (set && !set.startsWith('family:')) {
        const family = set.startsWith('ST') ? 'decks' : 'sets';
        all = (await rows(`/${family}/${encodeURIComponent(set)}/`, { signal })).map(card => normalize(card, family, artwork));
      } else {
        for (const family of set?.startsWith('family:') ? [set.slice(7)] : families) {
          if (!families.includes(family)) throw new CardData.DataError('invalidQuery', 400);
          const path = query ? `/${family}/filtered/?${new URLSearchParams({ card_name: CardData.normalizeQuery(query) })}`
            : ({ sets: '/allSetCards/', decks: '/allSTCards/', promos: '/allPromos/', don: '/allDonCards/' })[family];
          try { all.push(...(await rows(path, { signal })).map(card => normalize(card, family, artwork))); }
          catch (error) {
            if (CardData.isAbort(error)) throw error;
            sourceError = error;
            if (error.status === 429) break;
          }
        }
      }
      if (!all.length && sourceError) throw sourceError;
      if (query) all = all.filter(card => CardData.normalizeQuery(card.name).toLowerCase().includes(CardData.normalizeQuery(query).toLowerCase()));
      all = [...new Map(all.map(card => [card.id, card])).values()];
      const size = Math.max(1, Math.min(75, perPage));
      return { cards: all.slice((page - 1) * size, page * size), total: sourceError ? null : all.length, partial: !!sourceError, nextPage: page * size < all.length ? page + 1 : null };
    }
    async function get(id, settings) {
      const [family, number, image] = id.split('~').map(decodeURIComponent);
      if (!families.includes(family) || !number || !image) throw new CardData.DataError('invalidQuery', 400);
      const path = ['sets', 'decks'].includes(family) ? `/${family}/card/${encodeURIComponent(number)}/`
        : family === 'don' ? '/allDonCards/' : `/${family}/filtered/?${new URLSearchParams({ card_set_id: number })}`;
      const data = await rows(path, settings);
      const match = data.find(card => (family === 'don' || card.card_set_id === number) && card.card_image_id === image);
      if (!match) throw new CardData.DataError('cardNotFoundTitle', 404);
      return normalize(match, family, await collectionImages());
    }
    async function named(name, settings) {
      const result = await search({ query: name, perPage: 75, ...settings });
      const match = result.cards.find(card => CardData.normalizeQuery(card.name).toLowerCase() === CardData.normalizeQuery(name).toLowerCase());
      if (!match) throw new CardData.DataError('cardNotFoundTitle', 404);
      return match;
    }
    return { id: 'onepiece', name: 'One Piece', search, get, named,
      async sets() {
        const sets = await rows('/allSets/', { ttl: 3600000 });
        const decks = await rows('/allDecks/', { ttl: 3600000 });
        const images = await collectionImages();
        const decorate = set => ({ ...set, symbol_code: set.code,
          icon_svg_uri: /^assets\/images\/onepiece\/sets\/[A-Z0-9-]+\.(?:png|jpg|webp)$/.test(images[set.code]?.image || '') ? images[set.code].image : 'assets/images/onepiece/logo.png' });
        return [...sets.map(set => ({ code: set.set_id, name: set.set_name, card_count: null, set_type: 'expansion' })),
          ...decks.map(deck => ({ code: deck.structure_deck_id || deck.deck_id || deck.st_id || deck.set_id, name: deck.structure_deck_name || deck.deck_name || deck.st_name || deck.set_name, card_count: null, set_type: 'starter' })),
          { code: 'family:promos', name: 'Promos', card_count: null, set_type: 'promo' },
          { code: 'family:don', name: 'DON!!', card_count: null, set_type: 'promo' }].filter(set => set.code && set.name).map(decorate);
      },
      async autocomplete(query, settings) { return [...new Set((await search({ query, perPage: 75, ...settings })).cards.map(card => card.name))].slice(0, 8); },
      async collection(entries, settings) {
        return ProviderClient.collection(entries, async (entry, options) => {
          if (!entry.set || !entry.number) return named(entry.name, options);
          const set = entry.set.toUpperCase();
          const result = await search({ set, query: entry.name, perPage: 75, ...options });
          const matches = result.cards.filter(card => card.collection.id === set && card.number === entry.number
            && card.name.toLowerCase() === entry.name.toLowerCase() && (!entry.artworkId || entry.artworkId === card.metadata.artworkId));
          return matches.length === 1 ? matches[0] : null;
        }, settings);
      },
      async arts(card, page = 1, settings) {
        if (page !== 1) return { cards: [], total: 0, nextPage: null };
        const family = card.metadata.family;
        if (family === 'don') return { cards: [card], total: 1, nextPage: null };
        const data = ['sets', 'decks'].includes(family) ? await rows(`/${family}/card/${encodeURIComponent(card.number)}/`, settings)
          : await rows(`/${family}/filtered/?${new URLSearchParams({ card_set_id: card.number })}`, settings);
        const artwork = await collectionImages();
        const cards = data.filter(row => row.card_set_id === card.number).map(row => normalize(row, family, artwork));
        return { cards, total: cards.length, nextPage: null };
      },
      async localized(card) { return card; }
    };
  }
  return { normalize, createProvider };
})();
CardData.register(OnePieceCards.createProvider());
if (typeof module !== 'undefined') module.exports = OnePieceCards;
