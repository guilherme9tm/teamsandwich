const directory = require('../data/stores.json');
const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const decode = value => String(value).replace(/&(?:amp|quot|apos|lt|gt|#39|#x27);/g, entity => ({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&#x27;': "'", '&lt;': '<', '&gt;': '>' })[entity]);
const shopify = new Set(['cardbrawlers', '401games', 'locallegends', 'facetoface', 'silvergoblin', 'wizardtower', 'altf4']);

function matches(product, card) {
  const title = decode(product.title || '').trim();
  const name = card.game === 'onepiece' ? card.name.replace(/\s*\((?:\d+|parallel|alternate art|alt art|manga|super leader parallel)\)/gi, '').trim() : card.name.trim();
  if (card.game === 'onepiece') {
    const alternate = value => /\b(?:parallel|alternate art|alt art|manga|super leader)\b/i.test(value);
    if (alternate(title) !== alternate(card.name)) return false;
  }
  // A name prefix must end at an edition delimiter, not at another card's name.
  // Names can themselves contain parentheses or spaced dashes (Yu-Gi-Oh).
  // Accept a complete name only at an edition boundary, never a name prefix.
  const boundaries = [...title.matchAll(/\s+[–—|]|\s+-\s+|\s*[\[({#]/g)].map(match => match.index);
  if (![title.length, ...boundaries].some(end => normalize(title.slice(0, end)) === normalize(name))) return false;
  if (/\b(bundle|playset|booster|sleeves|deck box)\b/i.test(title)) return false;
  const context = normalize(`${title} ${product.vendor || ''} ${Array.isArray(product.tags) ? product.tags.join(' ') : product.tags || ''}`);
  const contains = value => (` ${context} `).includes(` ${normalize(value)} `);
  if (card.number && !contains(card.number) && !contains(String(card.number).replace(/^0+(?=\d)/, ''))) return false;
  const pokemonCode = card.game === 'pokemon' && card.setCode && card.number
    && contains(`${card.setCode}-${card.number}`);
  if (card.set && (!card.number || /^\d+[a-z]?$/i.test(card.number)) && !contains(card.set) && !pokemonCode) return false;
  if (card.rarity && card.game === 'yugioh' && !contains(card.rarity)) return false;
  return true;
}

function matchesLink(product, card) {
  if (matches(product, card)) return true;
  // Some MTG shops publish one edition listing without a collector number,
  // e.g. "Lightning Bolt (M10)" with vendor "Magic 2010". Confirm both the
  // complete name and edition; price matching still requires the printing.
  return card.game === 'mtg' && !!card.set && normalize(product.vendor) === normalize(card.set)
    && normalize(decode(product.title || '').replace(/\s*\([a-z][a-z0-9]{1,7}\)\s*$/i, '')) === normalize(card.name)
    && matches(product, { ...card, number: '' });
}

function createStoreLinks({ fetchImpl = fetch, stores = directory, now = Date.now } = {}) {
  const cache = new Map(), pending = new Map(), cooldown = new Map();
  let queue = Promise.resolve();
  async function resolve(storeId, card) {
    const store = stores.find(item => item.id === storeId && item.active && item.games.includes(card.game));
    const template = store?.searchUrlTemplate?.[card.game];
    if (!template) throw Object.assign(new Error('invalidQuery'), { status: 400 });
    const fallback = template.replaceAll('{query}', encodeURIComponent([card.name, card.set, card.number].filter(Boolean).join(' ')));
    const origin = new URL(fallback).origin;
    const key = JSON.stringify([storeId, card]);
    if (cache.get(key)?.until > now()) return cache.get(key).value;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 40) return { url: null, direct: false };
    const task = queue.then(async () => {
      let result = { url: null, direct: false };
      try {
        if (cooldown.get(origin) > now()) return result;
        // Collector numbers repeat across sets and games. Include the name and
        // edition so the ten predictive results contain the selected printing.
        const identity = card.game === 'pokemon' && storeId === 'facetoface' && card.setCode && card.number
          ? [card.name, `${card.setCode}-${card.number}`] : [card.name, card.set, card.number];
        const params = new URLSearchParams({ q: identity.filter(Boolean).join(' '), 'resources[type]': 'product', 'resources[limit]': '10', 'resources[options][fields]': 'title,tag', 'resources[options][unavailable_products]': 'show' });
        const url = shopify.has(storeId) ? `${origin}/search/suggest.json?${params}` : fallback;
        const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000), redirect: 'error', headers: { Accept: shopify.has(storeId) ? 'application/json' : 'text/html' } });
        if (response.status === 429) cooldown.set(origin, now() + Math.max(60000, Number(response.headers.get('retry-after')) * 1000 || 0));
        if (!response.ok) throw new Error('sourceUnavailable');
        const text = await response.text();
        if (text.length > 2 * 1024 * 1024) throw new Error('invalidResponse');
        let products;
        if (shopify.has(storeId)) products = JSON.parse(text).resources?.results?.products || [];
        else products = [...text.matchAll(/<a\b([^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi)].map(match => ({
          url: decode(match[2]), title: decode(match[1].match(/\btitle=["']([^"']*)["']/i)?.[1]
            || match[3].match(/\balt=["']([^"']*)["']/i)?.[1] || match[3].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())
        }));
        const candidates = products.filter(product => matchesLink(product, card)).flatMap(product => {
          try {
            if (!product.url && !/^[\w-]{1,240}$/.test(product.handle || '')) return [];
            const target = new URL(product.url || `/products/${product.handle}`, origin);
            if (target.origin !== origin || target.username || target.password
              || /\/(?:search|suggest)(?:[/.]|$)/i.test(target.pathname)
              || !/(?:\/products?\/[^/]+|\/catalog\/[^?#]+|\/buy[^?#]+|\/[^/?]+\/\d+[^/?]*\.html)(?:[/?#]|$)/i.test(target.pathname)) return [];
            target.search = ''; target.hash = '';
            return [target.href];
          } catch { return []; }
        });
        const unique = [...new Set(candidates)];
        // Several listings can share the exact printed code and rarity (condition,
        // language or artwork); any matching listing still opens this card.
        if (unique.length === 1 || (card.number || !card.set) && unique.length) result = { url: unique[0], direct: true };
      } catch { /* An unavailable product must never become a store search link. */ }
      if (cache.size >= 300) cache.delete(cache.keys().next().value);
      cache.set(key, { value: result, until: now() + (result.direct ? 3600000 : 60000) });
      return result;
    });
    queue = task.catch(() => {}).then(() => new Promise(resolve => setTimeout(resolve, 150)));
    pending.set(key, task.finally(() => pending.delete(key)));
    return pending.get(key);
  }
  resolve.remember = (storeId, card, products) => {
    const store = stores.find(item => item.id === storeId);
    if (!store?.searchUrlTemplate?.[card.game]) return;
    const origin = new URL(store.searchUrlTemplate[card.game]).origin;
    const product = products.find(item => matchesLink(item, card) && /^[\w-]{1,240}$/.test(item.handle || ''));
    if (product) {
      if (cache.size >= 300) cache.delete(cache.keys().next().value);
      cache.set(JSON.stringify([storeId, card]), { until: now() + 3600000,
        value: { url: `${origin}/products/${product.handle}`, direct: true } });
    }
  };
  return resolve;
}
module.exports = { createStoreLinks, matches, matchesLink };
