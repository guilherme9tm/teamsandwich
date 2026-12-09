const OnePieceCards = (() => {
  const families = ['sets', 'decks', 'promos', 'don'];
  function normalize(card, family = 'sets') {
    if (typeof card.card_name !== 'string' || (family !== 'don' && typeof card.card_set_id !== 'string') || typeof card.card_image_id !== 'string') throw new CardData.DataError('invalidResponse', 502);
    const id = [family, card.card_set_id || card.card_image_id, card.card_image_id].map(encodeURIComponent).join('~');
    const image = typeof card.card_image === 'string' && /^https:\/\/optcgapi\.com\/media\//.test(card.card_image) ? card.card_image : null;
    // OPTCG's market prices are TCGplayer USD, scoped to this exact artwork.
    const rawPrice = card.market_price;
    const priceRecords = rawPrice != null && rawPrice !== '' && Number.isFinite(Number(rawPrice)) && Number(rawPrice) > 0
      ? [{ printingId: id, currency: 'USD', variant: 'normal', market: 'TCGplayer', value: Number(rawPrice), source: 'optcgapi', updatedAt: card.date_scraped || null }]
      : [];
    return CardData.normalizeCard({ id, game: 'onepiece', source: 'optcgapi', name: card.card_name,
      collection: { id: card.set_id || card.structure_deck_id || card.deck_id || null, name: card.set_name || card.structure_deck_name || card.deck_name || null }, number: card.card_set_id || null,
      rarity: card.rarity || null, images: image ? { normal: image } : {}, prices: {},
      fetchedAt: new Date().toISOString(), priceUpdatedAt: card.date_scraped || null,
      metadata: { family, lang: 'en', type_line: card.card_type || '', oracle_text: card.card_text || '',
        power: card.card_power, life: card.life, cost: card.card_cost, color: card.card_color,
        reportedPrice: { printingId: id, market: card.market_price ?? null, inventory: card.inventory_price ?? null, currency: 'USD' }, priceRecords } });
  }
  function createProvider(options = {}) {
    const client = ProviderClient.create('https://optcgapi.com/api', { interval: 250, ...options });
    async function rows(path, settings) {
      try {
        const data = await client.request(path, settings);
        if (!Array.isArray(data)) throw new CardData.DataError('invalidResponse', 502);
        return data;
      } catch (error) { if ([400, 404].includes(error.status)) return []; throw error; }
    }
    async function search({ query, set, page = 1, perPage = 30, signal } = {}) {
      let all = [];
      if (set && !set.startsWith('family:')) {
        const family = set.startsWith('ST') ? 'decks' : 'sets';
        all = (await rows(`/${family}/${encodeURIComponent(set)}/`, { signal })).map(card => normalize(card, family));
      } else {
        for (const family of set?.startsWith('family:') ? [set.slice(7)] : families) {
          if (!families.includes(family)) throw new CardData.DataError('invalidQuery', 400);
          const path = query ? `/${family}/filtered/?${new URLSearchParams({ card_name: CardData.normalizeQuery(query) })}`
            : ({ sets: '/allSetCards/', decks: '/allSTCards/', promos: '/allPromoCards/', don: '/allDonCards/' })[family];
          all.push(...(await rows(path, { signal })).map(card => normalize(card, family)));
        }
      }
      if (query) all = all.filter(card => CardData.normalizeQuery(card.name).toLowerCase().includes(CardData.normalizeQuery(query).toLowerCase()));
      all = [...new Map(all.map(card => [card.id, card])).values()];
      const size = Math.max(1, Math.min(75, perPage));
      return { cards: all.slice((page - 1) * size, page * size), total: all.length, nextPage: page * size < all.length ? page + 1 : null };
    }
    async function get(id, settings) {
      const [family, number, image] = id.split('~').map(decodeURIComponent);
      if (!families.includes(family) || !number || !image) throw new CardData.DataError('invalidQuery', 400);
      const path = ['sets', 'decks'].includes(family) ? `/${family}/card/${encodeURIComponent(number)}/`
        : family === 'don' ? '/allDonCards/' : `/${family}/filtered/?${new URLSearchParams({ card_set_id: number })}`;
      const data = await rows(path, settings);
      const match = data.find(card => (family === 'don' || card.card_set_id === number) && card.card_image_id === image);
      if (!match) throw new CardData.DataError('cardNotFoundTitle', 404);
      return normalize(match, family);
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
        return [...sets.map(set => ({ code: set.set_id, name: set.set_name, card_count: null, set_type: 'expansion' })),
          ...decks.map(deck => ({ code: deck.structure_deck_id || deck.deck_id || deck.st_id || deck.set_id, name: deck.structure_deck_name || deck.deck_name || deck.st_name || deck.set_name, card_count: null, set_type: 'starter' })),
          { code: 'family:promos', name: 'Promos', card_count: null, set_type: 'promo' },
          { code: 'family:don', name: 'DON!!', card_count: null, set_type: 'promo' }].filter(set => set.code && set.name);
      },
      async autocomplete(query, settings) { return [...new Set((await search({ query, perPage: 75, ...settings })).cards.map(card => card.name))].slice(0, 8); },
      async collection(entries, settings) {
        return ProviderClient.collection(entries, async (entry, options) => {
          if (!entry.set || !entry.number) return named(entry.name, options);
          const result = await search({ set: entry.set, query: entry.name, perPage: 75, ...options });
          const matches = result.cards.filter(card => card.number === entry.number && card.name === entry.name);
          return matches.length === 1 ? matches[0] : null;
        }, settings);
      },
      async arts(card, page = 1, settings) {
        if (page !== 1) return { cards: [], total: 0, nextPage: null };
        const family = card.metadata.family;
        if (family === 'don') return { cards: [card], total: 1, nextPage: null };
        const data = ['sets', 'decks'].includes(family) ? await rows(`/${family}/card/${encodeURIComponent(card.number)}/`, settings)
          : await rows(`/${family}/filtered/?${new URLSearchParams({ card_set_id: card.number })}`, settings);
        const cards = data.filter(row => row.card_set_id === card.number).map(row => normalize(row, family));
        return { cards, total: cards.length, nextPage: null };
      },
      async localized(card) { return card; }
    };
  }
  return { normalize, createProvider };
})();
CardData.register(OnePieceCards.createProvider());
if (typeof module !== 'undefined') module.exports = OnePieceCards;
