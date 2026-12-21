const YugiohCards = (() => {
  function normalize(card, printing = null, images = {}) {
    if (!Number.isSafeInteger(card.id) || typeof card.name !== 'string') throw new CardData.DataError('invalidResponse', 502);
    const id = [card.id, printing?.set_code || '', printing?.set_rarity || ''].map(encodeURIComponent).join('~');
    // Use the card's default artwork as a representative image for its printings.
    // Missing artwork is downloaded once by our server, never hotlinked by browsers.
    const artworkId = card.card_images?.find(image => image.id === card.id)?.id || card.card_images?.[0]?.id;
    const localImage = images[artworkId];
    const image = localImage && /^assets\/images\/yugioh\/\d+\.jpg$/.test(localImage) ? localImage
      : Number.isSafeInteger(artworkId) && artworkId > 0 ? `/api/yugioh/images/${artworkId}.jpg` : null;
    const priceRecords = [];
    function addPrice(raw, currency, market, generalReference = false) {
      const value = ProviderClient.referencePrice(raw);
      if (value == null) return;
      priceRecords.push({ printingId: id, currency, variant: 'normal', market, value, source: 'ygoprodeck',
        fetchedAt: card._retrievedAt || null, updatedAt: null, generalReference });
    }
    if (printing) addPrice(printing.set_price, 'USD', 'YGOPRODeck');
    if (!priceRecords.length) {
      addPrice(card.card_prices?.[0]?.tcgplayer_price, 'USD', 'TCGplayer', true);
      addPrice(card.card_prices?.[0]?.cardmarket_price, 'EUR', 'Cardmarket', true);
    }
    return CardData.normalizeCard({ id, game: 'yugioh', source: 'ygoprodeck', name: card.name,
      collection: { id: printing?.set_name || null, name: printing?.set_name || null },
      number: printing?.set_code || null, rarity: printing?.set_rarity || null,
      images: image ? { normal: image, ...(localImage ? { fallback: `/api/yugioh/images/${artworkId}.jpg` } : {}) } : {}, prices: {},
      fetchedAt: card._retrievedAt || null, metadata: { lang: 'en', type_line: card.type || '', oracle_text: card.desc || '',
        sourceCardId: card.id, atk: card.atk, def: card.def, level: card.level, attribute: card.attribute,
        printings: card.card_sets || [], artworkIds: (card.card_images || []).map(image => image.id),
        imageScope: printing ? 'representative' : 'card', priceScope: printing && !priceRecords[0]?.generalReference ? 'printing' : 'card',
        reportedPrice: printing?.set_price == null ? null : { value: printing.set_price, currency: 'USD', printingId: id }, priceRecords } });
  }
  function createProvider(options = {}) {
    const client = ProviderClient.create('https://db.ygoprodeck.com/api/v7', options);
    let imageManifest;
    async function images() {
      if (!imageManifest) imageManifest = (options.fetchImpl || fetch)('data/yugioh-images.json').then(response => response.ok ? response.json() : {}).catch(() => ({}));
      return imageManifest;
    }
    async function list(params, settings) {
      try {
        const data = await client.request(`/cardinfo.php?${new URLSearchParams(params)}`, settings);
        if (!Array.isArray(data.data)) throw new CardData.DataError('invalidResponse', 502);
        return data;
      } catch (error) { if ([400, 404].includes(error.status)) return { data: [] }; throw error; }
    }
    async function search({ query, set, page = 1, signal } = {}) {
      const params = { num: '30', offset: String((page - 1) * 30) };
      if (query) params.fname = CardData.normalizeQuery(query);
      if (set) params.cardset = set;
      const result = await list(params, { signal }); const manifest = await images();
      const cards = result.data.flatMap(card => set ? (card.card_sets || []).filter(printing => printing.set_name === set).map(printing => normalize(card, printing, manifest)) : [normalize(card, null, manifest)]);
      return { cards, total: set ? null : result.meta?.total_rows ?? null, nextPage: result.meta?.next_page ? page + 1 : null };
    }
    async function get(id, settings) {
      const [base, code, rarity] = id.split('~').map(decodeURIComponent);
      if (!/^\d+$/.test(base)) throw new CardData.DataError('invalidQuery', 400);
      const card = (await list({ id: base }, settings)).data[0];
      if (!card || String(card.id) !== base) throw new CardData.DataError('cardNotFoundTitle', 404);
      const printing = code ? card.card_sets?.find(printing => printing.set_code === code && printing.set_rarity === rarity) : null;
      if (code && !printing) throw new CardData.DataError('cardNotFoundTitle', 404);
      return normalize(card, printing, await images());
    }
    async function named(name, settings) {
      const result = await list({ name: CardData.nameQuery(name) }, settings);
      const found = result.data.find(card => CardData.normalizeQuery(card.name).toLowerCase() === CardData.normalizeQuery(name).toLowerCase());
      if (!found) throw new CardData.DataError('cardNotFoundTitle', 404);
      return normalize(found, null, await images());
    }
    return { id: 'yugioh', name: 'Yu-Gi-Oh!', search, get, named,
      async sets() {
        const data = await client.request('/cardsets.php', { ttl: 3600000 });
        if (!Array.isArray(data)) throw new CardData.DataError('invalidResponse', 502);
        return data.map(set => ({ code: set.set_name, name: set.set_name, symbol_code: set.set_code,
          icon_svg_uri: typeof set.set_image === 'string' && /^https:\/\/images\.ygoprodeck\.com\/images\/sets\/[A-Za-z0-9_-]+\.jpg$/.test(set.set_image)
            ? `/api/yugioh/sets/${set.set_image.split('/').pop()}` : null,
          card_count: set.num_of_cards ?? null, released_at: set.tcg_date || null, set_type: 'expansion' }));
      },
      async autocomplete(query, settings) { return [...new Set((await search({ query, ...settings })).cards.map(card => card.name))].slice(0, 8); },
      async collection(entries, settings) {
        return ProviderClient.collection(entries, async (entry, options) => {
          const card = await named(entry.name, options);
          if (!entry.set || !entry.number) return card;
          const printings = card.metadata.printings.filter(printing => (printing.set_name === entry.set || printing.set_code.split('-')[0].toLowerCase() === entry.set.toLowerCase())
            && (printing.set_code === entry.number || printing.set_code.endsWith(`-${entry.number}`)));
          return printings.length === 1 ? get([card.metadata.sourceCardId, printings[0].set_code, printings[0].set_rarity].map(encodeURIComponent).join('~'), options) : null;
        }, settings);
      },
      async arts(card, page = 1, settings) {
        if (page !== 1) return { cards: [], total: 0, nextPage: null };
        const raw = (await list({ id: card.metadata.sourceCardId }, settings)).data[0];
        if (!raw || raw.id !== card.metadata.sourceCardId) throw new CardData.DataError('cardNotFoundTitle', 404);
        const manifest = await images();
        const cards = (raw.card_sets || []).map(printing => normalize(raw, printing, manifest));
        return { cards, total: cards.length, nextPage: null };
      },
      async localized(card) { return card; }
    };
  }
  return { normalize, createProvider };
})();
CardData.register(YugiohCards.createProvider());
if (typeof module !== 'undefined') module.exports = YugiohCards;
