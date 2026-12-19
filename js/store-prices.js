const StorePrices = (() => {
  const cache = new Map(), pending = new Map(), subscribers = new Map(), queue = [];
  const storageKey = 'storePrices.v3';
  if (typeof AppStorage !== 'undefined') {
    const saved = AppStorage.session.readJSON(storageKey, []);
    if (Array.isArray(saved)) for (const entry of saved.slice(-300)) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[1]?.expires > Date.now()
        && Array.isArray(entry[1].value?.offers)) cache.set(entry[0], entry[1]);
    }
  }
  let active = 0, backendUnavailableUntil = 0;
  function pump() {
    while (active < 6 && queue.length) {
      const job = queue.shift(); active++;
      job().finally(() => { active--; pump(); });
    }
  }
  function key(card) { return JSON.stringify([card.game, card.id, card.collection?.id, card.collection?.name, card.number, card.rarity]); }
  function get(card, stillVisible = () => true, onUpdate) {
    const id = key(card), hit = cache.get(id);
    if (hit?.expires > Date.now()) { onUpdate?.(hit.value); return Promise.resolve(hit.value); }
    if (onUpdate) {
      if (!subscribers.has(id)) subscribers.set(id, new Set());
      subscribers.get(id).add(onUpdate);
    }
    if (!pending.has(id)) {
      const params = new URLSearchParams({ game: card.game, name: card.name, set: card.collection?.name || card.collection?.id || '',
        setCode: card.game === 'pokemon' ? card.collection?.id || '' : '', number: card.number || '', rarity: card.rarity || '', printingId: card.id, stream: '1' });
      const promise = new Promise(resolve => {
        queue.push(async () => {
          if (Date.now() < backendUnavailableUntil || !stillVisible()) { resolve(null); return; }
          let value = null;
          const publish = data => {
            if (!Array.isArray(data?.offers)) return;
            value = data;
            for (const listener of subscribers.get(id) || []) { try { listener(data); } catch { /* Detached view. */ } }
          };
          try {
            const response = await fetch(`/api/store-price?${params}`, { signal: AbortSignal.timeout(60000) });
            if ([404, 405].includes(response.status)) backendUnavailableUntil = Date.now() + 60000;
            if (response.ok) {
              if (/application\/x-ndjson/i.test(response.headers.get('content-type') || '') && response.body) {
                const reader = response.body.getReader(), decoder = new TextDecoder();
                let buffer = '';
                try {
                  while (true) {
                    const chunk = await reader.read();
                    buffer += decoder.decode(chunk.value, { stream: !chunk.done });
                    const lines = buffer.split('\n'); buffer = lines.pop();
                    for (const line of lines) if (line.trim()) publish(JSON.parse(line));
                    if (chunk.done) { if (buffer.trim()) publish(JSON.parse(buffer)); break; }
                  }
                } finally { reader.releaseLock(); }
              } else publish(await response.json());
            }
          } catch { /* Static hosting and optional backend failures keep reference prices usable. */ }
          if (cache.size >= 300) cache.delete(cache.keys().next().value);
          cache.set(id, { value, expires: Date.now() + (value?.complete !== false && value?.offers.length ? 600000 : 60000) });
          if (value && value.complete !== false && typeof AppStorage !== 'undefined') {
            AppStorage.session.setItem(storageKey, JSON.stringify([...cache].filter(([, hit]) => hit.value && hit.value.complete !== false && hit.expires > Date.now())));
          }
          resolve(value);
        });
      }).finally(() => { pending.delete(id); subscribers.delete(id); });
      pending.set(id, promise); pump();
    }
    return pending.get(id);
  }
  function data(card) { return card._storePriceData ?? (cache.get(key(card))?.expires > Date.now() ? cache.get(key(card)).value : null); }
  function best(card, data = StorePrices.data(card)) {
    const selected = getSelected(false);
    return (data?.offers || []).filter(offer => offer.currency === 'CAD' && offer.available === true && offer.matchLevel !== 'edition'
      && Number.isFinite(offer.price) && offer.price >= 0 && /^https:\/\//.test(offer.url) && selected.includes(offer.storeId))
      .sort((a, b) => a.price - b.price)[0] || null;
  }
  function main(card) {
    const offer = best(card);
    return offer ? { ...offer, value: offer.price } : null;
  }
  function display(card) {
    const exact = best(card);
    if (exact) return { price: { ...exact, value: exact.price }, kind: 'store', text: CardPrices.format({ ...exact, value: exact.price }, I18N.current) };
    const selected = getSelected(false);
    const offer = (data(card)?.offers || []).filter(offer => selected.includes(offer.storeId) && offer.currency === 'CAD'
      && typeof offer.available === 'boolean' && Number.isFinite(offer.price) && offer.price >= 0 && /^https:\/\//.test(offer.url))
      .sort((a, b) => Number(b.available) - Number(a.available) || a.price - b.price)[0];
    if (offer) {
      const price = { ...offer, value: offer.price };
      return { price, kind: offer.matchLevel === 'edition' ? 'edition' : 'soldOut',
        text: [CardPrices.format(price, I18N.current), offer.matchLevel === 'edition' ? I18N.t('editionPrice') : '',
          !offer.available ? I18N.t('outOfStock') : ''].filter(Boolean).join(' · ') };
    }
    const reference = CardPrices.main?.(card) || CardPrices.entries?.(card).find(price => ['CAD', 'USD', 'EUR'].includes(price.currency));
    if (reference) {
      const text = CardPrices.formatReference?.(reference, I18N.current);
      if (text) return { price: reference, kind: 'reference', text };
    }
    const current = data(card);
    return { price: null, kind: 'empty', text: I18N.t(current?.complete === false || card._storePriceData === undefined && !current
      ? 'loadingStorePrices' : 'priceUnavailable') };
  }
  function caption(card) {
    const result = display(card), price = result.price;
    return result.kind === 'reference' ? [price.market, price.variant].filter(Boolean).join(' · ')
      : [result.kind === 'edition' ? I18N.t('editionPrice') : I18N.t('lowestStorePrice'), price?.storeName, price?.variant].filter(Boolean).join(' · ');
  }
  function paintPrice(element, card) {
    if (!element) return;
    const result = display(card);
    element.textContent = result.text;
    element.title = result.price ? caption(card) : '';
    if (element.dataset) element.dataset.priceKind = result.kind;
  }
  function paintStores(root, card) {
    if (!root?.querySelectorAll || typeof storeCardUrl !== 'function') return;
    const current = data(card);
    if (!current) return;
    const stores = new Map(storesForGame(card.game).map(site => [site.id, site]));
    for (const link of root.querySelectorAll('[data-store-id]')) {
      const site = stores.get(link.dataset.storeId);
      if (!site) continue;
      const offers = (current?.offers || []).filter(offer => offer.storeId === site.id && offer.currency === 'CAD'
        && Number.isFinite(offer.price) && offer.price >= 0).sort((a, b) => Number(b.available) - Number(a.available) || a.price - b.price);
      const listing = current?.listings?.find(item => item.storeId === site.id);
      if (!offers.length && !listing) continue;
      const target = storeCardUrl(site, card);
      if (link.getAttribute('href') !== target) link.href = target;
      let label = link.querySelector('.store-quote');
      if (!label) { label = document.createElement('small'); label.className = 'store-quote'; link.append(label); }
      const offer = offers[0], available = offer?.available ?? listing?.available;
      const text = [offer ? CardPrices.format({ ...offer, value: offer.price }, I18N.current) : '',
        offer?.matchLevel === 'edition' ? I18N.t('editionPrice') : '',
        typeof available === 'boolean' ? I18N.t(available ? 'inStock' : 'outOfStock')
          : I18N.t(current?.complete === false || card._storePriceData === undefined && !current ? 'loadingStorePrices' : 'priceUnavailable')].filter(Boolean).join(' · ');
      if (label.textContent !== text) label.textContent = text;
    }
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
    let changed = false;
    await Promise.all(entries.map(async (card, index) => {
      const paint = value => {
        if (batch !== generation || typeof document === 'undefined' || key(card) !== keys[index]) return;
        changed ||= card._storePriceData !== value;
        card._storePriceData = value;
        document.querySelectorAll('.card[data-printing-id]').forEach(element => {
          if (element.dataset.printingId !== card.id) return;
          paintPrice(element.querySelector('.card-price'), card);
          paintStores(element, card);
        });
      };
      const value = await get(card, () => pageKeys.has(keys[index]), paint);
      paint(value);
    }));
    if (batch !== generation || typeof document === 'undefined') return;
    if (entries.some((card, index) => key(card) !== keys[index])) return enrich(cards);
    if (changed) refreshSort();
  }
  return { get, data, best, main, display, caption, paintPrice, paintStores, enrich };
})();
