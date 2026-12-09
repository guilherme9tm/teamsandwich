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
            const params = new URLSearchParams({ game: card.game, name: card.name, set: card.collection?.name || card.collection?.id || '', number: card.number || '' });
            const response = await fetch(`/api/store-price?${params}`, { signal: AbortSignal.timeout(60000) });
            if ([404, 405].includes(response.status)) backendUnavailableUntil = Date.now() + 60000;
            if (response.ok) { const data = await response.json(); if (Array.isArray(data.offers)) value = data; }
          } catch { /* Static hosting and optional backend failures keep reference prices usable. */ }
          if (cache.size >= 300) cache.delete(cache.keys().next().value);
          cache.set(id, { value, expires: Date.now() + (value ? 600000 : 60000) });
          resolve(value);
        });
      }).finally(() => pending.delete(id));
      pending.set(id, promise); pump();
    }
    return pending.get(id);
  }
  function paint(container, data) {
    if (!container?.isConnected || !data) return;
    container.replaceChildren();
    const offers = data.offers.filter(offer => offer.currency === 'CAD' && typeof offer.available === 'boolean'
      && Number.isFinite(offer.price) && offer.price >= 0 && /^https:\/\//.test(offer.url) && getSelected(false).includes(offer.storeId));
    const note = document.createElement('small'); note.textContent = I18N.t('storeQuoteNote'); container.append(note);
    for (const offer of offers) {
      const link = document.createElement('a'); link.href = offer.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
      link.textContent = `${offer.storeName} · ${new Intl.NumberFormat(I18N.current, { style: 'currency', currency: 'CAD' }).format(offer.price)} · ${I18N.t(offer.available ? 'inStock' : 'outOfStock')} · ${offer.variant || I18N.t('unavailable')} · ${offer.checkedAt}`;
      container.append(link);
    }
  }
  async function enrichNow(cards) {
    await Promise.all(cards.filter(card => card.id && !card._notFound).map(async card => {
      const data = await get(card, () => typeof document !== 'undefined' && [...document.querySelectorAll('.card[data-printing-id]')].some(element => element.dataset.printingId === card.id));
      if (!data || typeof document === 'undefined') return;
      document.querySelectorAll('.card[data-printing-id]').forEach(element => {
        if (element.dataset.printingId === card.id) paint(element.querySelector('.store-quotes'), data);
      });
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
  return { get, paint, enrich };
})();
