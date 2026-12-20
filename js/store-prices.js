const StorePrices = (() => {
  const cache = new Map(), pending = new Map(), queue = [];
  const storageKey = 'storePrices.v6';
  function failedCheck(value) {
    return !!value?.unavailable?.length && !value.checkedStores?.length && !value.listings?.length
      && !value.offers?.length && !value.ranges?.length;
  }
  function reusable(value) {
    return value && !value.interrupted && value.complete !== false && !failedCheck(value);
  }
  if (typeof AppStorage !== 'undefined') {
    const saved = AppStorage.session.readJSON(storageKey, []);
    if (Array.isArray(saved)) for (const entry of saved.slice(-300)) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[1]?.expires > Date.now()
        && reusable(entry[1].value) && Array.isArray(entry[1].value.offers)) cache.set(entry[0], entry[1]);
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
  function setCode(card) {
    const code = card.collection?.id || '';
    return ['pokemon', 'mtg'].includes(card.game) && /^[A-Za-z0-9][A-Za-z0-9.-]{0,39}$/.test(code) ? code : '';
  }
  function get(card, stillVisible = () => true, onUpdate) {
    const id = key(card), hit = cache.get(id);
    if (hit?.expires > Date.now()) { onUpdate?.(hit.value); return Promise.resolve(hit.value); }
    const request = pending.get(id) || { visible: new Set(), subscribers: new Set() };
    request.visible.add(stillVisible);
    if (onUpdate) request.subscribers.add(onUpdate);
    if (request.latest) onUpdate?.(request.latest);
    if (!request.promise) {
      const params = new URLSearchParams({ game: card.game, name: card.name, set: card.collection?.name || card.collection?.id || '',
        setCode: setCode(card), number: card.number ?? '', rarity: card.rarity || '', printingId: card.id, stream: '1' });
      if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('set')) params.set('collection', '1');
      request.promise = new Promise(resolve => {
        let retried = false;
        const attempt = async () => {
          if (Date.now() < backendUnavailableUntil || ![...request.visible].some(visible => visible())) { resolve(null); return; }
          let value = null;
          const publish = data => {
            if (!Array.isArray(data?.offers)) return;
            value = data;
            const retry = !retried && data.complete === true && failedCheck(data)
              && Number.isFinite(data.retryAfterMs) && data.retryAfterMs > 0 && data.retryAfterMs <= 120000;
            request.latest = retry ? { ...data, complete: false, retrying: true } : data;
            for (const listener of request.subscribers) { try { listener(request.latest); } catch { /* Detached view. */ } }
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
          } catch { /* Keep any confirmed offers received before a disconnect. */ }
          if (!retried && request.latest?.retrying) {
            // Share the wait across subscribers. Other cards can use this slot
            // immediately, and the queued retry checks visibility again.
            retried = true;
            setTimeout(() => { queue.push(attempt); pump(); }, Math.ceil(value.retryAfterMs));
            return;
          }
          if (value?.complete === false) value = { ...value, complete: true, interrupted: true };
          if (cache.size >= 300) cache.delete(cache.keys().next().value);
          // A replayed server result must not gain a fresh ten minutes on every navigation.
          const checkedAt = Date.parse(value?.checkedAt);
          const ttl = value?.interrupted || !value ? 15000 : value.unavailable?.length || !value.offers.length ? 60000 : 600000;
          const expires = failedCheck(value) ? Date.now() + Math.max(15000, Number(value.retryAfterMs) || 0)
            : (Number.isFinite(checkedAt) ? Math.min(checkedAt, Date.now()) : Date.now()) + ttl;
          cache.set(id, { value, expires });
          if (reusable(value) && typeof AppStorage !== 'undefined') {
            AppStorage.session.setItem(storageKey, JSON.stringify([...cache].filter(([, hit]) => reusable(hit.value) && hit.expires > Date.now())));
          }
          resolve(value);
        };
        queue.push(attempt);
      }).finally(() => pending.delete(id));
      pending.set(id, request); pump();
    }
    return request.promise;
  }
  function data(card) { return card._storePriceData ?? (cache.get(key(card))?.expires > Date.now() ? cache.get(key(card)).value : null); }
  function preferred(current, selected) {
    if (!current) return null;
    const valid = item => item && selected.includes(item.storeId) && /^https:\/\//.test(item.url);
    const order = (a, b) => Number(a.matchLevel === 'edition') - Number(b.matchLevel === 'edition')
      || (a.price ?? a.min) - (b.price ?? b.min);
    const offers = (current.offers || []).filter(item => valid(item) && item.currency === 'CAD'
      && Number.isFinite(item.price) && item.price >= 0).sort(order);
    const available = offers.find(item => item.available === true);
    if (available) return available;
    const ranges = current.ranges?.filter(item => valid(item) && item.currency === 'CAD'
      && Number.isFinite(item.min) && Number.isFinite(item.max) && item.min >= 0 && item.max >= item.min).sort(order) || [];
    const listings = current.listings?.filter(valid) || [];
    // A sold-out condition does not mean the whole product is unavailable.
    return ranges.find(item => item.available === true) || listings.find(item => item.available === true)
      || offers.find(item => item.available === false) || ranges.find(item => item.available === false)
      || listings.find(item => item.available === false) || listings[0] || null;
  }
  function best(card, current = data(card)) {
    const offer = preferred(current, getSelected(false));
    return offer?.available === true && offer.currency === 'CAD' && Number.isFinite(offer.price) ? offer : null;
  }
  function main(card) {
    const offer = best(card);
    return offer ? { ...offer, value: offer.price } : null;
  }
  function describe(item, pending) {
    const priced = item.currency === 'CAD' && typeof item.available === 'boolean';
    const quote = priced && Number.isFinite(item.price);
    const range = priced && !quote && Number.isFinite(item.min) && Number.isFinite(item.max);
    const format = value => CardPrices.format({ value, currency: 'CAD' }, I18N.current);
    const edition = item.matchLevel === 'edition';
    const soldOut = item.available === false;
    const kind = soldOut ? 'soldOut' : range ? 'range' : quote ? edition ? 'edition' : 'store' : 'listing';
    const amount = quote ? format(item.price) : range ? [format(item.min), format(item.max)].join('–') : '';
    const status = soldOut ? I18N.t('outOfStock') : item.available === true ? I18N.t('inStock') : '';
    const text = [amount, range && I18N.t('storePriceRange'), (quote || range) && edition && I18N.t('editionPrice'),
      soldOut || !amount ? status : '', !amount && !soldOut && (pending ? I18N.t('loadingStorePrices') : I18N.t('checkStorePrice'))]
      .filter(Boolean).join(' · ');
    return { kind, text, item, status, price: quote ? { ...item, value: item.price } : null };
  }
  function display(card) {
    const current = data(card), selected = getSelected(false);
    if (!selected.length) return { price: null, kind: 'empty', text: I18N.t('chooseStores') };
    if (current?.retrying) return { price: null, kind: 'loading', text: I18N.t('retryingStorePrices') };
    const item = preferred(current, selected);
    const loading = current?.complete === false || card._storePriceData === undefined && !current;
    if (item && (item.available !== false || !loading)) return describe(item, loading);
    const failed = !current || current.interrupted || current.unavailable?.some(id => selected.includes(id));
    const kind = loading ? 'loading' : failed ? 'error' : 'empty';
    const checked = current?.checkedStores?.some(id => selected.includes(id));
    return { price: null, kind, text: I18N.t(loading ? 'loadingStorePrices' : !failed ? 'noStoreOffers'
      : checked ? 'storeCheckIncomplete' : 'storeCheckFailed') };
  }
  function caption(card, result = display(card)) {
    const { item, kind, status } = result;
    if (!item) return '';
    return [kind === 'store' && I18N.t('lowestStorePrice'), item.storeName, item.variant, item.available === true && status]
      .filter(Boolean).join(' · ');
  }
  function paintPrice(element, card) {
    if (!element) return;
    const result = display(card);
    if (element.textContent !== result.text) element.textContent = result.text;
    const title = caption(card, result);
    if (element.title !== title) element.title = title;
    if (element.dataset && element.dataset.priceKind !== result.kind) element.dataset.priceKind = result.kind;
    const source = element.closest?.('.card-copy')?.querySelector('.card-price-source');
    if (source) {
      const text = [result.item?.storeName, result.item?.available && result.status].filter(Boolean).join(' · ');
      if (source.textContent !== text) source.textContent = text;
    }
    return result;
  }
  function paintStores(root, card) {
    if (!root?.querySelectorAll || typeof storeCardUrl !== 'function') return;
    const current = data(card);
    if (!current) return;
    const stores = new Map(storesForGame(card.game).map(site => [site.id, site]));
    const ranked = [];
    for (const link of root.querySelectorAll('[data-store-id]')) {
      const site = stores.get(link.dataset.storeId);
      if (!site) continue;
      const item = preferred(current, [site.id]);
      const failed = current.unavailable?.includes(site.id);
      if (!item && !failed && !current.checkedStores?.includes(site.id)) continue;
      const row = item && describe(item, current.complete === false);
      const target = storeCardUrl(site, card, item);
      if (link.getAttribute('href') !== target) link.href = target;
      let label = link.querySelector('.store-quote');
      if (!label) { label = document.createElement('small'); label.className = 'store-quote'; link.append(label); }
      const text = row ? [row.text, row.price && item.variant, (row.price || row.kind === 'range') && item.available && row.status]
        .filter(Boolean).join(' · ') : I18N.t(current.retrying ? 'retryingStorePrices' : failed ? 'storeCheckFailed' : 'noStoreOffers');
      if (label.textContent !== text) {
        label.textContent = text;
        link.setAttribute('aria-label', [link.title, text].join(' · '));
      }
      const kind = row?.kind || (current.retrying ? 'loading' : failed ? 'error' : 'empty');
      if (link.dataset.priceKind !== kind) link.dataset.priceKind = kind;
      if (item && link.classList.contains('detail-store-item')) ranked.push({ link, item });
    }
    // Keep confirmed offers visible above stores with no product page.
    if (ranked.length) {
      ranked.sort((a, b) => Number(b.item.available === true) - Number(a.item.available === true)
        || (a.item.price ?? Infinity) - (b.item.price ?? Infinity));
      const grid = ranked[0].link.parentElement;
      ranked.forEach(({ link }, index) => {
        if (grid.children[index] !== link) grid.insertBefore(link, grid.children[index]);
      });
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
    if (typeof document === 'undefined') return;
    const batch = ++generation;
    const entries = cards.filter(card => card.id && !card._notFound);
    const keys = entries.map(key);
    pageKeys = new Set(keys);
    const byId = new Map();
    for (const element of document.querySelectorAll('.card[data-printing-id]')) {
      const id = element.dataset.printingId;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(element);
    }
    let changed = false;
    await Promise.all(entries.map(async (card, index) => {
      const paint = value => {
        if (batch !== generation || typeof document === 'undefined' || key(card) !== keys[index]) return;
        changed ||= card._storePriceData !== value;
        card._storePriceData = value;
        for (const element of byId.get(card.id) || []) {
          paintPrice(element.querySelector('.card-price'), card);
          paintStores(element, card);
        }
      };
      const value = await get(card, () => pageKeys.has(keys[index]), paint);
      paint(value);
    }));
    if (batch !== generation || typeof document === 'undefined') return;
    if (entries.some((card, index) => key(card) !== keys[index])) return enrich(cards);
    if (changed) refreshSort();
  }
  return { get, data, setCode, preferred, best, main, display, caption, paintPrice, paintStores, enrich };
})();
