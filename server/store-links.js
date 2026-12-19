const directory = require('../data/stores.json');
const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const decode = value => String(value).replace(/&(?:amp|quot|apos|lt|gt|#39|#x27);/g, entity => ({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&#x27;': "'", '&lt;': '<', '&gt;': '>' })[entity]);
const { shopify, shopifyUrl, searchTerms, searchPath, validHandle } = require('./store-search');

// Compare the collector field, never the denominator in 005/025, a set year
// or an unrelated numeric tag. Silver Goblin pads some Magic numbers to 3 digits.
const collector = value => normalize(value).replace(/^([a-z]*)0+(?=\d)/, '$1');
const setCode = value => normalize(value).replaceAll(' ', '');
const mtgSet = value => normalize(value).replace(/^universes beyond /, '');
function matchesCollector(suffix, tags, product, card) {
  const wanted = collector(card.number);
  if (card.game === 'mtg' && !/\b(?:promo|promos|the list)\b/i.test(card.set)
    && /\b(?:prerelease|promo pack|the list)\b/i.test(suffix)) return false;
  const code = suffix.match(/\[([a-z0-9.]+)\s*-\s*([a-z]*\d+[a-z]?)\]/i);
  const fraction = suffix.match(/\b([a-z]*\d+[a-z]?)\s*\/\s*[a-z]*\d+\b/i);
  const field = suffix.match(/(?:[\[(#]\s*|^\s*[-–—|]\s+)([a-z]*\d+[a-z]?)(?=[)\]\s]|$)/i);
  const printed = fraction?.[1] || field?.[1] || code?.[2] || suffix.match(/\]\s+#?(\d+[a-z]?)$/i)?.[1];
  if (wanted && (printed ? collector(printed) !== wanted : !tags.some(tag => collector(String(tag).replace(/^number[_: ]+/i, '')) === wanted))) return false;
  if (code && card.setCode) {
    // TCGdex uses sv03.5, where the Face to Face code is sv035.
    return setCode(code[1]) === setCode(card.setCode) && (!wanted || collector(code[2]) === wanted);
  }
  if (!card.set) return true;
  const fields = [product.vendor, ...tags.map(tag => String(tag).replace(/^set[_: ]+/i, '')),
    ...suffix.split(/[\[\](){}]|\s+[-–—|]\s+/)];
  if (card.game === 'mtg') return fields.some(field => mtgSet(field) === mtgSet(card.set));
  const set = normalize(card.set);
  return fields.some(field => normalize(field) === set || normalize(field).endsWith(' ' + set)
    || normalize(field).startsWith(set + ' 25th anniversary'));
}

function matches(product, card) {
  const title = decode(product.title || '').trim();
  const tags = Array.isArray(product.tags) ? product.tags : String(product.tags || '').split(',');
  const brand = normalize([product.type, product.vendor, ...tags.filter(tag => /^brand_/i.test(tag))].join(' '));
  if (/\b(accessory|accessories|sealed|deck box|playmat|sleeves|booster box)\b/.test(brand)) return false;
  const name = card.game === 'onepiece' ? card.name.replace(/\s*\((?:\d+|parallel|alternate art|alt art|manga|super leader parallel)\)/gi, '') : card.name;
  // Card names themselves may contain parentheses or spaced dashes.
  const boundaries = [...title.matchAll(/\s+[–—|]|\s+-\s+|\s*[\[({#]/g)].map(match => match.index);
  const end = [title.length, ...boundaries].find(index => normalize(title.slice(0, index)) === normalize(name));
  if (end == null) return false;
  const suffix = title.slice(end);
  if (/\b(bundle|playset|booster (?:box|pack)|sleeves|playmat|deck box|token pack)\b/i.test(suffix)) return false;
  if (card.game === 'pokemon' && /\b(?:japanese|korean|chinese|pokepost promo)\b/i.test(suffix)) return false;
  if (card.game === 'mtg' || card.game === 'pokemon') return matchesCollector(suffix, tags, product, card);
  const context = ' ' + normalize([suffix, product.vendor, ...tags].join(' ')) + ' ';
  const contains = value => context.includes(' ' + normalize(value) + ' ');
  if (card.number && !contains(card.number)) return false;
  if (card.game === 'onepiece') {
    // One Piece reuses the printed code for promotional and alternate artworks.
    const art = value => normalize(value).match(/\b(?:manga|super leader parallel|parallel|(?:alternate|alt) art|wanted poster|sp|gold|reprint)\b/g)?.map(x => x.replace('alternate art', 'alt art')).join(' ') || '';
    if (art(title) !== art(card.name)) return false;
    if (card.set && (product.vendor || /\)\s+-\s+/.test(suffix)) && !contains(card.set)) return false;
  }
  if (card.game === 'yugioh') {
    if (!card.number && !/\byu gi oh\b|\byugioh\b/.test(brand) && !/\b[A-Z0-9]{2,8}-(?:EN)?[A-Z]?\d{2,3}\b/i.test(suffix)) return false;
    if (/\b(?:one piece|mtg|magic the gathering|pokemon)\b/.test(brand)) return false;
    // "Secret Rare" alone must not select a "Quarter Century Secret Rare".
    const fields = [...suffix.split(/[\[\](){}]|\s+[-–—|]\s+/), ...tags.map(tag => String(tag).replace(/^rarity[_: ]+/i, ''))];
    if (card.rarity && !fields.some(field => normalize(field) === normalize(card.rarity))) return false;
  }
  return !!card.number || !card.set || contains(card.set);
}

function matchesLink(product, card) {
  if (matches(product, card)) return true;
  if (card.game !== 'mtg' || !card.set) return false;
  // Edition-only products are shown separately from exact printing quotes.
  // Accept only the unnumbered formats used by 401 Games and Card Brawlers.
  const title = decode(product.title || '').trim();
  const bracket = title.match(/^(.+?)\s+\[([^\]]+)\]$/);
  if (bracket && normalize(bracket[1]) === normalize(card.name) && mtgSet(bracket[2]) === mtgSet(card.set))
    return matches(product, { ...card, number: '' });
  const simple = title.match(/^(.+?)(?:\s+\(Foil\))?\s+\(([a-z0-9]{2,8})\)$/i);
  return !!simple && /[a-z]/i.test(simple[2]) && normalize(simple[1]) === normalize(card.name)
    && (!card.setCode || setCode(card.setCode) === setCode(simple[2]))
    && mtgSet(product.vendor) === mtgSet(card.set) && matches(product, { ...card, number: '' });
}

function createStoreLinks({ fetchImpl = fetch, stores = directory, now = Date.now } = {}) {
  const cache = new Map(), pending = new Map(), cooldown = new Map();
  const queues = new Map();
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
    const task = (queues.get(origin) || Promise.resolve()).then(async () => {
      let result = { url: null, direct: false };
      try {
        if (cooldown.get(origin) > now()) return result;
        const signal = AbortSignal.timeout(8000);
        const readProducts = async query => {
          const url = shopify.has(storeId) ? shopifyUrl(origin, searchPath(query)) : fallback;
          const headers = { Accept: shopify.has(storeId) ? 'application/json' : 'text/html' };
          const response = await fetchImpl(url, { signal, redirect: 'error', headers });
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
          return products.filter(product => product && matchesLink(product, card))
            .sort((a, b) => Number(b.available === true) - Number(a.available === true)
              || Number(matches(b, card)) - Number(matches(a, card)));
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
      cache.set(JSON.stringify([storeId, card]), { until: now() + 3600000,
        value: { url: `${origin}/products/${product.handle}`, direct: true } });
    }
  };
  return resolve;
}
module.exports = { createStoreLinks, matches, matchesLink };
