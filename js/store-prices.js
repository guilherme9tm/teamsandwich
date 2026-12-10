const StorePrices = (() => {
  const cache = new Map(), pending = new Map(), queue = [];
  let active = 0, backendUnavailableUntil = 0;
  function pump() {
    while (active < 6 && queue.length) {
      const job = queue.shift(); active++;
      job().finally(() => { active--; pump(); });
    }
  }
  function key(card) { return JSON.stringify([card.game, card.id, card.collection?.id, card.collection?.name, card.number, card.rarity]); }
  function get(card, stillVisible = () => true) {
    const id = key(card), hit = cache.get(id);
    if (hit?.expires > Date.now()) return Promise.resolve(hit.value);
    if (!pending.has(id)) {
      const params = new URLSearchParams({ game: card.game, name: card.name, set: card.collection?.name || card.collection?.id || '',
        setCode: card.game === 'pokemon' ? card.collection?.id || '' : '', number: card.number || '', rarity: card.rarity || '', printingId: card.id });
      const promise = new Promise(resolve => {
        queue.push(async () => {
          if (Date.now() < backendUnavailableUntil || !stillVisible()) { resolve(null); return; }
          let value = null;
          try {
            const response = await fetch(`/api/store-price?${params}`, { signal: AbortSignal.timeout(60000) });
            if ([404, 405].includes(response.status)) backendUnavailableUntil = Date.now() + 60000;
            if (response.ok) { const data = await response.json(); if (Array.isArray(data.offers)) value = data; }
          } catch { /* Static hosting and optional backend failures keep reference prices usable. */ }
          if (cache.size >= 300) cache.delete(cache.keys().next().value);
          cache.set(id, { value, expires: Date.now() + (value?.offers.length ? 600000 : 60000) });
          resolve(value);
        });
      }).finally(() => pending.delete(id));
      pending.set(id, promise); pump();
    }
    return pending.get(id);
  }
  function best(card, data = card._storePriceData ?? (cache.get(key(card))?.expires > Date.now() ? cache.get(key(card)).value : null)) {
    const selected = getSelected(false);
    return (data?.offers || []).filter(offer => offer.currency === 'CAD' && offer.available === true
      && Number.isFinite(offer.price) && offer.price >= 0 && /^https:\/\//.test(offer.url) && selected.includes(offer.storeId))
      .sort((a, b) => a.price - b.price)[0] || null;
  }
  function main(card) {
    const offer = best(card);
    return offer ? { ...offer, value: offer.price } : null;
  }
  function paintPrice(element, card) {
    if (!element) return;
    const offer = best(card);
    element.textContent = CardPrices.format(main(card), I18N.current) || I18N.t('priceUnavailable');
    element.title = offer ? [offer.storeName, offer.variant].filter(Boolean).join(' · ') : '';
  }
  let refreshScheduled = false;
  function refreshSort() {
    if (refreshScheduled || typeof applyFilters !== 'function') return;
    refreshScheduled = true;
    setTimeout(() => { refreshScheduled = false; applyFilters(false, true); }, 100);
  }
  let generation = 0;
  let pageKeys = new Set();
  async function enrich(cards) {
    const batch = ++generation;
    const entries = cards.filter(card => card.id && !card._notFound);
    const keys = entries.map(key);
    pageKeys = new Set(keys);
    // Load the whole page, including cards below the fold. Commit once so
    // prices and price sorting do not jump with each individual response.
    const results = await Promise.all(entries.map((card, index) => get(card, () => pageKeys.has(keys[index]))));
    if (batch !== generation || typeof document === 'undefined') return;
    if (entries.some((card, index) => key(card) !== keys[index])) return enrich(cards);
    let changed = false;
    entries.forEach((card, index) => {
      changed ||= card._storePriceData !== results[index];
      card._storePriceData = results[index];
    });
    const byId = new Map(entries.map(card => [card.id, card]));
    document.querySelectorAll('.card[data-printing-id]').forEach(element => {
      const card = byId.get(element.dataset.printingId);
      if (card) paintPrice(element.querySelector('.card-price'), card);
    });
    if (changed) refreshSort();
  }
  return { get, best, main, paintPrice, enrich };
})();
