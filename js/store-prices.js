const StorePrices = (() => {
  const cache = new Map(), pending = new Map(), queue = [];
  let active = 0, backendUnavailableUntil = 0;
  function pump() {
    while (active < 2 && queue.length) {
      const job = queue.shift(); active++;
      job().finally(() => { active--; pump(); });
    }
  }
  function key(card) { return JSON.stringify([card.game, card.id, card.collection?.name, card.number]); }
  function get(card, stillVisible = () => true) {
    const id = key(card), hit = cache.get(id);
    if (hit?.expires > Date.now()) return Promise.resolve(hit.value);
    if (!pending.has(id)) {
      const promise = new Promise(resolve => {
        queue.push(async () => {
          if (Date.now() < backendUnavailableUntil || !stillVisible()) { resolve(null); return; }
          let value = null;
          try {
            const params = new URLSearchParams({ game: card.game, name: card.name, set: card.collection?.name || card.collection?.id || '', number: card.number || '', rarity: card.rarity || '', printingId: card.id });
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
  async function enrichNow(cards) {
    await Promise.all(cards.filter(card => card.id && !card._notFound).map(async card => {
      const data = await get(card, () => typeof document !== 'undefined' && [...document.querySelectorAll('.card[data-printing-id]')].some(element => element.dataset.printingId === card.id));
      if (typeof document === 'undefined') return;
      const changed = card._storePriceData !== data;
      card._storePriceData = data;
      document.querySelectorAll('.card[data-printing-id]').forEach(element => {
        if (element.dataset.printingId === card.id) paintPrice(element.querySelector('.card-price'), card);
      });
      if (changed) refreshSort();
    }));
  }
  let observer;
  function enrich(cards) {
    if (typeof IntersectionObserver === 'undefined') return enrichNow(cards);
    observer?.disconnect();
    const byId = new Map(cards.map(card => [card.id, card]));
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        observer.unobserve(entry.target);
        const card = byId.get(entry.target.dataset.printingId);
        if (card) void enrichNow([card]);
      }
    });
    document.querySelectorAll('.card[data-printing-id]').forEach(element => observer.observe(element));
  }
  return { get, best, main, paintPrice, enrich };
})();
