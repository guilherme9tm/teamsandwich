const directory = require('../data/stores.json');
const { decode, matches, matchesLink } = require('./store-matching');
const { shopify, shopifyHeaders, searchTerms, searchPath, validHandle } = require('./store-search');

function linkKey(storeId, card) {
  return JSON.stringify([storeId, card.game, card.name, card.set, card.setCode, card.number, card.rarity,
    card.printingId || card.id, card.condition, card.finish, card.art, card.edition, card.language]);
}
function createStoreLinks({ fetchImpl = fetch, stores = directory, now = Date.now, json } = {}) {
  const cache = new Map(), pending = new Map(), cooldown = new Map();
  const queues = new Map();
  async function resolve(storeId, card) {
    const store = stores.find(item => item.id === storeId && item.active && item.games.includes(card.game));
    const template = store?.searchUrlTemplate?.[card.game];
    if (!template) throw Object.assign(new Error('invalidQuery'), { status: 400 });
    const fallback = template.replaceAll('{query}', encodeURIComponent([card.name, card.set, card.number].filter(Boolean).join(' ')));
    const origin = new URL(fallback).origin;
    const key = linkKey(storeId, card);
    if (cache.get(key)?.until > now()) return cache.get(key).value;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 40) return { url: null, direct: false };
    const task = (queues.get(origin) || Promise.resolve()).then(async () => {
      let result = { url: null, direct: false };
      try {
        if (cooldown.get(origin) > now()) return result;
        const signal = AbortSignal.timeout(8000);
        const rank = products => products.filter(product => product && matchesLink(product, card))
          .sort((a, b) => Number(matches(b, card)) - Number(matches(a, card))
            || Number(b.available === true) - Number(a.available === true));
        const readProducts = async query => {
          // The application injects the same domain queue, cooldown and response
          // cache used for prices. Standalone link checks can still use fetch.
          if (shopify.has(storeId) && json) return rank((await json(origin, searchPath(query), signal)).products);
          const url = shopify.has(storeId) ? origin + searchPath(query) : fallback;
          const headers = shopify.has(storeId) ? shopifyHeaders : { Accept: 'text/html' };
          const response = await fetchImpl(url, { signal, redirect: 'error', headers });
          if (response.status === 429) {
            const header = response.headers.get('retry-after');
            const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now();
            cooldown.set(origin, now() + (Number.isFinite(delay) ? Math.max(1000, delay) : 60000));
          }
          if (!response.ok) throw new Error('sourceUnavailable');
          const text = await response.text();
          if (text.length > 2 * 1024 * 1024) throw new Error('invalidResponse');
          let products;
          if (shopify.has(storeId)) products = JSON.parse(text).resources?.results?.products || [];
          else products = [...text.matchAll(/<a\b([^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi)].map(match => ({
            url: decode(match[2]), title: decode(match[1].match(/\btitle=["']([^"']*)["']/i)?.[1]
              || match[3].match(/\balt=["']([^"']*)["']/i)?.[1] || match[3].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())
          }));
          return rank(products);
        };
        let candidates = [];
        for (const query of searchTerms(storeId, card)) {
          candidates = await readProducts(query);
          if (candidates.length) break;
        }
        const targets = candidates.flatMap(product => {
          try {
            if (!product.url && !validHandle(product.handle)) return [];
            const target = new URL(product.url || `/products/${product.handle}`, origin);
            if (target.origin !== origin || target.username || target.password
              || /\/(?:search|suggest)(?:[/.]|$)/i.test(target.pathname)
              || !/(?:\/products?\/[^/]+|\/catalog\/[^?#]+|\/buy[^?#]+|\/[^/?]+\/\d+[^/?]*\.html)(?:[/?#]|$)/i.test(target.pathname)) return [];
            target.search = ''; target.hash = '';
            return [target.href];
          } catch { return []; }
        });
        const unique = [...new Set(targets)];
        // Several listings can share the exact printed code and rarity (condition,
        // language or artwork); any matching listing still opens this card.
        if (unique.length === 1 || (card.number || !card.set) && unique.length) result = { url: unique[0], direct: true };
      } catch { /* An unavailable product must never become a store search link. */ }
      if (cache.size >= 300) cache.delete(cache.keys().next().value);
      cache.set(key, { value: result, until: now() + (result.direct ? 3600000 : 60000) });
      return result;
    });
    queues.set(origin, task.catch(() => {}).then(() => new Promise(resolve => setTimeout(resolve, 150))));
    pending.set(key, task.finally(() => pending.delete(key)));
    return pending.get(key);
  }
  resolve.remember = (storeId, card, products) => {
    const store = stores.find(item => item.id === storeId);
    if (!store?.searchUrlTemplate?.[card.game]) return;
    const origin = new URL(store.searchUrlTemplate[card.game]).origin;
    const product = products.find(item => matchesLink(item, card) && validHandle(item.handle));
    if (product) {
      if (cache.size >= 300) cache.delete(cache.keys().next().value);
      const collected = Date.parse(product.checkedAt);
      cache.set(linkKey(storeId, card), { until: (Number.isFinite(collected) ? collected : now()) + 3600000,
        value: { url: `${origin}/products/${product.handle}`, direct: true } });
    }
  };
  return resolve;
}
module.exports = { createStoreLinks, matches, matchesLink };
