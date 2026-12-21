const StorePrices = (() => {
  const cache = new Map(), pending = new Map(), queue = [], metadata = new WeakMap();
  const storageKey = 'storePrices.v6';
  const limits = OfferModel.ttl;
  const maxEntries = 300;
  function failedCheck(value) {
    return !!value?.unavailable?.length && !value.checkedStores?.length && !value.listings?.length
      && !value.offers?.length && !value.ranges?.length;
  }
  function reusable(value) {
    return value && !value.interrupted && value.complete !== false && !failedCheck(value)
      && Array.isArray(value.offers) && ['listings', 'ranges', 'unavailable', 'checkedStores'].every(k =>
        value[k] == null || Array.isArray(value[k]));
  }
  function expiry(value, now) {
    const stamp = OfferModel.oldest(value, now);
    const end = value?.expiresAt ? Date.parse(value.expiresAt) : Infinity;
    if (!Number.isFinite(stamp) || Number.isNaN(end)) return 0;
    const ttl = OfferModel.lifetime(value, limits);
    // A failed verification may be repeated sooner, but never refreshes existing stock.
    return Math.min(stamp + (value?.offers?.length ? limits.offer : ttl), now + ttl, end);
  }
  if (typeof AppStorage !== 'undefined') {
    const saved = AppStorage.session.readJSON(storageKey, []);
    if (Array.isArray(saved)) for (const entry of saved.slice(-maxEntries)) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
      const [id, hit] = entry;
      if (!reusable(hit?.value) || !Number.isFinite(hit.expires)) continue;
      hit.expires = Math.min(hit.expires, expiry(hit.value, Date.now()));
      if (hit.expires > Date.now()) {
        metadata.set(hit.value, { id, expires: hit.expires });
        cache.set(id, hit);
      }
    }
  }
  function save(id, value) {
    const now = Date.now();
    const expires = failedCheck(value) ? now + Math.max(limits.failure, Number(value.retryAfterMs) || 0) : expiry(value, now);
    if (value) metadata.set(value, { id, expires });
    if (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
    if (expires > now) cache.set(id, { value, expires });
    if (reusable(value) && typeof AppStorage !== 'undefined') {
      const entries = [];
      let length = 0;
      for (const entry of [...cache].reverse()) {
        if (!reusable(entry[1].value) || entry[1].expires <= now) continue;
        const serialized = JSON.stringify(entry);
        if ((length += serialized.length + 1) > 1000000) break;
        entries.push(serialized);
      }
      AppStorage.session.setItem(storageKey, '[' + entries.reverse().join(',') + ']');
    }
  }

  let active = 0, backendUnavailableUntil = 0;
  function pump() {
    while (active < 6 && queue.length) {
      const job = queue.shift(); active++;
      job().finally(() => { active--; pump(); });
    }
  }
  function selectedFor(card) {
    if (typeof getSelected !== 'function') return null;
    const selected = getSelected(false);
    const ids = typeof storesForGame === 'function'
      ? storesForGame(card.game).filter(site => site.priceProvider && selected.includes(site.id)).map(site => site.id)
      : selected;
    return [...new Set(ids)].sort();
  }
  function variant(card) {
    const effects = Array.isArray(card.metadata?.frame_effects) ? card.metadata.frame_effects : [];
    const art = card.art || (effects.includes('extendedart') ? 'extended' : effects.includes('showcase') ? 'showcase'
      : card.metadata?.border_color === 'borderless' ? 'borderless' : null);
    const result = {};
    for (const [key, value] of Object.entries({ finish: card._deck?.finish || card.finish, condition: card.condition,
      edition: card.edition || (card.metadata?.promo ? 'promo' : null), art, language: card.language || card.metadata?.lang })) {
      if (typeof value === 'string' && /^[a-z-]+$/i.test(value)) result[key] = value;
    }
    return result;
  }
  function key(card, selected = selectedFor(card)) {
    return JSON.stringify([card.game, card.id, card.name, card.collection?.id, card.collection?.name,
      card.number, card.rarity, variant(card), selected]);
  }
  function setCode(card) {
    const code = card.game === 'yugioh' ? card.number?.split('-')[0] : card.collection?.id;
    return code && /^[A-Za-z0-9][A-Za-z0-9.-]{0,39}$/.test(code) ? code : '';
  }
  async function stream(response, publish) {
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const chunk = await reader.read();
        buffer += decoder.decode(chunk.value, { stream: !chunk.done });
        const lines = buffer.split('\n'); buffer = lines.pop();
        for (const line of lines) if (line.trim()) publish(JSON.parse(line));
        if (chunk.done) { if (buffer.trim()) publish(JSON.parse(buffer)); break; }
        if (buffer.length > 2000000) throw new Error('invalidResponse');
      }
    } catch (error) { await reader.cancel().catch(() => {}); throw error; }
    finally { reader.releaseLock(); }
  }
  function cancelObsolete() {
    for (const request of pending.values()) {
      if (![...request.visible].some(check => check())) request.cancel();
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => { for (const request of pending.values()) request.cancel(); });
    window.addEventListener('storesChanged', cancelObsolete);
  }
  function get(card, stillVisible = () => true, onUpdate) {
    const selected = selectedFor(card);
    if (selected && !selected.length) return Promise.resolve(null);
    const id = key(card, selected), hit = cache.get(id);
    if (hit?.expires > Date.now()) { onUpdate?.(hit.value); return Promise.resolve(hit.value); }
    cache.delete(id);
    const request = pending.get(id) || { visible: new Set(), subscribers: new Set() };
    const valid = () => stillVisible() && key(card) === id;
    request.visible.add(valid);
    if (onUpdate) request.subscribers.add(onUpdate);
    if (request.latest) onUpdate?.(request.latest);
    if (request.promise) return request.promise;
    const params = new URLSearchParams({ game: card.game, name: card.name, set: card.collection?.name || card.collection?.id || '',
      setCode: setCode(card), number: card.number ?? '', rarity: card.rarity || '', printingId: card.id, ...variant(card), stream: '1' });
    if (selected) params.set('stores', selected.join(','));
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('set')) params.set('collection', '1');
    request.promise = new Promise(resolve => {
      let retried = false, timer, controller, cancelled = false;
      request.cancel = () => {
        cancelled = true;
        pending.delete(id);
        controller?.abort();
        if (timer != null && typeof clearTimeout !== 'undefined') clearTimeout(timer);
        resolve(null);
      };
      const attempt = async () => {
        if (cancelled || Date.now() < backendUnavailableUntil || ![...request.visible].some(visible => visible())) {
          resolve(null); return;
        }
        let value = null, interrupted = false;
        const publish = data => {
          if (cancelled) return;
          if (!Array.isArray(data?.offers) || !['listings', 'ranges', 'checkedStores', 'unavailable'].every(field =>
            data[field] == null || Array.isArray(data[field]))) throw new Error('invalidResponse');
          value = data;
          const retry = !retried && data.complete === true && failedCheck(data)
            && Number.isFinite(data.retryAfterMs) && data.retryAfterMs > 0 && data.retryAfterMs <= 60000;
          request.latest = retry ? { ...data, complete: false, retrying: true } : data;
          metadata.set(request.latest, { id, expires: expiry(request.latest, Date.now()) });
          for (const listener of request.subscribers) { try { listener(request.latest); } catch { /* Detached view. */ } }
        };
        try {
          controller = typeof AbortController === 'function' ? new AbortController() : null;
          const timeout = AbortSignal.timeout(35000);
          const signal = controller && AbortSignal.any ? AbortSignal.any([controller.signal, timeout]) : timeout;
          const response = await fetch('/api/store-price?' + params, { signal });
          if ([404, 405].includes(response.status)) backendUnavailableUntil = Date.now() + 60000;
          if (response.ok) {
            if (/application\/x-ndjson/i.test(response.headers.get('content-type') || '') && response.body) {
              await stream(response, publish);
              interrupted = value?.complete !== true;
            } else publish(await response.json());
          }
        } catch { interrupted = true; }
        if (cancelled) return;
        if (!retried && request.latest?.retrying && value) {
          retried = true;
          timer = setTimeout(() => { queue.push(attempt); pump(); }, Math.ceil(value.retryAfterMs));
          return;
        }
        if (value && (interrupted || value.complete === false)) value = { ...value, complete: true, interrupted: true };
        save(id, value);
        resolve(value);
      };
      queue.push(attempt);
    }).finally(() => { if (pending.get(id) === request) pending.delete(id); });
    pending.set(id, request); pump();
    return request.promise;
  }
  function state(card) {
    const id = key(card), hit = cache.get(id);
    const inline = card._storePriceData;
    const meta = inline && metadata.get(inline);
    if (hit?.expires > Date.now()) return { value: hit.value };
    if (inline && (!meta || meta.id === id)) {
      const expires = meta?.expires ?? expiry(inline, Date.now());
      if (expires > Date.now()) return { value: inline };
      return { stale: true };
    }
    return { stale: !!hit };
  }
  function data(card) { return state(card).value ?? null; }

  const preferences = new Map();
  const choices = {
    condition: ['NM', 'LP', 'SP', 'MP', 'HP', 'DMG', 'PL'],
    finish: ['normal', 'foil', 'etched', 'holo', 'reverse-holo']
  };
  function preference(game) {
    if (!preferences.has(game)) {
      const saved = typeof AppStorage === 'undefined' ? {} : AppStorage.session.readJSON('quoteFilters.' + game, {});
      const prefs = {};
      for (const [field, values] of Object.entries(choices)) {
        if (values.includes(saved?.[field])) prefs[field] = saved[field];
      }
      preferences.set(game, prefs);
    }
    return preferences.get(game);
  }
  function setPreference(game, field, value) {
    const prefs = preference(game);
    if (choices[field].includes(value)) prefs[field] = value;
    else delete prefs[field];
    if (typeof AppStorage !== 'undefined') AppStorage.session.setItem('quoteFilters.' + game, JSON.stringify(prefs));
  }
  function filters(parent, cards, repaint) {
    const game = cards[0]?.game;
    if (!parent || !game) return;
    const prefs = preference(game);
    const rows = cards.flatMap(card => data(card)?.offers || []);
    let panel = parent.querySelector('.quote-filters');
    if (!panel) { panel = document.createElement('div'); panel.className = 'quote-filters'; parent.append(panel); }
    for (const [field, values] of Object.entries(choices)) {
      let select = panel.querySelector('select[data-quote="' + field + '"]');
      const available = values.filter(value => prefs[field] === value || rows.some(row => row?.[field] === value));
      if (!available.length) { select?.parentElement.remove(); continue; }
      if (!select) {
        const label = document.createElement('label');
        label.append(document.createElement('span'));
        select = document.createElement('select');
        select.dataset.quote = field;
        label.append(select);
        panel.append(label);
      }
      select.previousElementSibling.textContent = I18N.t('quote_' + field);
      const signature = [I18N.current, ...available].join('/');
      if (select.dataset.options !== signature) {
        select.replaceChildren(new Option(I18N.t('quote_any_' + field), ''));
        for (const value of available) select.add(new Option(I18N.t('quote_' + value), value));
        select.dataset.options = signature;
      }
      select.value = prefs[field] || '';
      select.onchange = () => { setPreference(game, field, select.value); repaint(); };
    }
    panel.hidden = !panel.childElementCount;
  }
  function matchesPrefs(item, card) {
    const specific = variant(card);
    const prefs = preference(card.game);
    // An import's explicit finish cannot be replaced by a broader display filter.
    if (specific.finish && prefs.finish && specific.finish !== prefs.finish) return false;
    return OfferModel.compatible(item, { game: card.game, id: card.id, name: card.name,
      setCode: setCode(card) || null, number: card.number, ...prefs, ...specific });
  }
  function preferred(current, selected, card = {}) {
    if (!current) return null;
    const valid = item => item && selected.includes(item.storeId) && /^https:\/\/[^/@\s]+\/products\/[\w-]+(?:\?variant=\d+)?$/i.test(item.url)
      && matchesPrefs(item, card);
    const offers = (current.offers || []).filter(valid).map(OfferModel.normalizePrice).filter(Boolean).sort(OfferModel.compare);
    const available = offers.find(item => item.available === true);
    if (available) return available;
    const ranges = current.ranges?.filter(item => valid(item) && item.currency === 'CAD'
      && OfferModel.decimalCents(item.min) && OfferModel.decimalCents(item.max) && item.max > item.min).sort(OfferModel.compare) || [];
    const listings = current.listings?.filter(valid) || [];
    return ranges.find(item => item.available === true) || listings.find(item => item.available === true)
      || offers.find(item => item.available === false) || ranges.find(item => item.available === false)
      || listings.find(item => item.available === false) || listings[0] || null;
  }
  function best(card, current = data(card)) {
    const offer = preferred(current, getSelected(false), card);
    return offer?.available === true && offer.currency === 'CAD' && OfferModel.isCents(offer.priceCents) ? offer : null;
  }
  function main(card) {
    const offer = best(card);
    return offer ? { ...offer, value: offer.price } : null;
  }
  function attributes(item) {
    if (!item) return '';
    const parts = [item.condition, item.finish && I18N.t('quote_' + item.finish), item.edition && I18N.t('quote_' + item.edition),
      item.art && item.art !== 'regular' && item.art, item.language?.toUpperCase()].filter(Boolean);
    return parts.length ? parts.join(' · ') : item.variant || '';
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
    const { value: current, stale } = state(card), selected = getSelected(false);
    if (!selected.length) return { price: null, kind: 'empty', text: I18N.t('chooseStores') };
    if (stale) return { price: null, kind: 'stale', text: I18N.t('quote_stale'), retry: true };
    if (current?.retrying) return { price: null, kind: 'loading', text: I18N.t('retryingStorePrices') };
    const item = preferred(current, selected, card);
    const loading = current?.complete === false || !current && (card._storePriceData === undefined || pending.has(key(card)) && card._storePriceData);
    const failed = !current || current.interrupted || current.unavailable?.some(id => selected.includes(id));
    if (item && (item.available !== false || !loading)) return {
      ...describe(item, loading), partial: !!failed || loading, retry: !!failed && !loading
    };
    const kind = loading ? 'loading' : failed ? 'error' : 'empty';
    const checked = current?.checkedStores?.some(id => selected.includes(id));
    const noProvider = selectedFor(card)?.length === 0;
    return { price: null, kind: noProvider ? 'empty' : kind, retry: !noProvider && kind === 'error',
      text: I18N.t(noProvider ? 'quote_no_provider' : loading ? 'loadingStorePrices' : !failed ? 'noStoreOffers'
        : checked ? 'storeCheckIncomplete' : 'storeCheckFailed') };
  }
  function caption(card, result = display(card)) {
    const { item, kind, status } = result;
    if (!item) return '';
    return [kind === 'store' && I18N.t('lowestStorePrice'), item.storeName, attributes(item), item.available === true && status,
      result.partial && I18N.t('storeCheckIncomplete')].filter(Boolean).join(' · ');
  }
  function paintRetry(element, card, result) {
    const host = element.closest?.('.card-copy, .primary-price-panel');
    if (!host) return;
    let retry = host.querySelector('.price-retry');
    if (!result.retry) { retry?.remove(); return; }
    if (!retry) {
      retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'price-retry btn-secondary';
      host.append(retry);
    }
    retry.textContent = I18N.t('retry');
    retry.onclick = async () => {
      const hit = cache.get(key(card));
      const until = Math.max(backendUnavailableUntil, hit?.expires || 0);
      if (until > Date.now()) {
        retry.textContent = I18N.t('quote_wait').replace('{seconds}', Math.ceil((until - Date.now()) / 1000));
        return;
      }
      retry.disabled = true;
      retry.textContent = I18N.t('loadingStorePrices');
      const value = await get(card, () => element.isConnected);
      if (!element.isConnected) return;
      retry.disabled = false;
      card._storePriceData = value;
      if (typeof renderCardDetailView === 'function') renderCardDetailView(card);
      else { paintPrice(element, card); paintStores(host.closest('.card'), card); refreshSort(); }
    };
  }
  // A tab can stay open past the TTL. Revoke stale prices in place without
  // polling retailers, including when a background tab becomes visible again.
  const painted = new WeakMap();
  function expireVisible() {
    if (document.hidden) return;
    for (const element of document.querySelectorAll('[data-price-kind]')) {
      const observed = painted.get(element);
      if (!observed || observed.expires > Date.now()) continue;
      const { card } = observed;
      if (pending.has(key(card))) continue;
      const result = paintPrice(element, card);
      const host = element.closest('.card, .primary-price-panel, .printing-price-row');
      if (host?.classList.contains('card')) {
        paintStores(host, card);
        refreshSort();
      } else if (host) {
        const label = host.querySelector('.quote-detail');
        if (label) label.textContent = caption(card, result);
        const stamp = host.querySelector('.store-checked-at');
        if (stamp && !result.item) stamp.textContent = '';
        if (host.classList.contains('primary-price-panel')) paintStores(host.closest('#detailContainer'), card);
      }
    }
  }
  if (typeof document !== 'undefined' && typeof window !== 'undefined' && typeof window.setInterval === 'function') {
    window.setInterval(expireVisible, 5000);
    document.addEventListener('visibilitychange', expireVisible);
    window.addEventListener('pageshow', expireVisible);
  }
  function paintPrice(element, card) {
    if (!element) return;
    const result = display(card);
    const meta = metadata.get(data(card));
    if (meta && result.kind !== 'stale') painted.set(element, { card, expires: meta.expires });
    else painted.delete(element);
    if (element.textContent !== result.text) element.textContent = result.text;
    const checked = Date.parse(result.item?.checkedAt);
    const when = Number.isFinite(checked) ? new Date(checked).toLocaleString(I18N.current) : '';
    const title = [caption(card, result), when].filter(Boolean).join(' · ');
    if (element.title !== title) element.title = title;
    if (element.dataset && element.dataset.priceKind !== result.kind) element.dataset.priceKind = result.kind;
    const source = element.closest?.('.card-copy')?.querySelector('.card-price-source');
    if (source) {
      const text = [result.item?.storeName, attributes(result.item), result.item?.available && result.status,
        result.partial && I18N.t('storeCheckIncomplete')].filter(Boolean).join(' · ');
      if (source.textContent !== text) source.textContent = text;
    }
    paintRetry(element, card, result);
    return result;
  }
  function paintStores(root, card) {
    if (!root?.querySelectorAll || typeof storeCardUrl !== 'function') return;
    const current = data(card);
    const stores = new Map(storesForGame(card.game).map(site => [site.id, site]));
    const ranked = [];
    for (const link of root.querySelectorAll('[data-store-id]')) {
      const site = stores.get(link.dataset.storeId);
      if (!site) continue;
      if (!current) {
        const old = link.querySelector('.store-quote');
        if (old) {
          old.remove();
          link.href = storeCardUrl(site, card, null);
          link.setAttribute('aria-label', link.title);
          delete link.dataset.priceKind;
        }
        continue;
      }
      const item = preferred(current, [site.id], card);
      const failed = current.unavailable?.includes(site.id);
      if (!item && !failed && !current.checkedStores?.includes(site.id)) continue;
      const row = item && describe(item, current.complete === false);
      const target = storeCardUrl(site, card, item);
      if (link.getAttribute('href') !== target) link.href = target;
      let label = link.querySelector('.store-quote');
      if (!label) { label = document.createElement('small'); label.className = 'store-quote'; link.append(label); }
      const text = row ? [row.text, row.price && attributes(item), failed && I18N.t('storeCheckIncomplete'), (row.price || row.kind === 'range') && item.available && row.status]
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
  async function enrich(cards, waiting) {
    if (typeof document === 'undefined') return;
    const batch = ++generation;
    const entries = cards.filter(card => card.id && !card._notFound);
    const keys = entries.map(card => key(card));
    pageKeys = new Set(keys);
    cancelObsolete();
    const byId = new Map();
    for (const element of document.querySelectorAll('.card[data-printing-id]')) {
      const id = element.dataset.printingId;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(element);
    }
    let changed = false;
    // Visible images lead the bounded FIFO. Below-fold cards always keep a place.
    const prioritized = entries.map((card, index) => {
      const rect = byId.get(card.id)?.[0]?.getBoundingClientRect?.();
      const visible = rect && rect.bottom > 0 && rect.top < window.innerHeight;
      return { card, index, visible: !!visible };
    }).sort((a, b) => Number(b.visible) - Number(a.visible));
    await Promise.all(prioritized.map(async ({ card, index }) => {
      if (waiting?.has(card)) {
        await waiting.get(card).promise;
        if (batch !== generation) return;
        keys[index] = key(card);
        pageKeys.add(keys[index]);
      }
      const paint = value => {
        if (batch !== generation || typeof document === 'undefined' || key(card) !== keys[index]) return;
        changed ||= card._storePriceData !== value;
        card._storePriceData = value;
        for (const element of byId.get(card.id) || []) {
          if ((element.dataset.quoteFinish || '') !== (variant(card).finish || '')) continue;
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
  return { get, data, setCode, variant, filters, preference, setPreference, cancelObsolete, preferred, best, main, display, caption, paintPrice, paintStores, enrich };
})();
