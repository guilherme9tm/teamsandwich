const { matches } = require('./store-links');
const { validHandle } = require('./store-search');

// These feeds expose a whole set's conditions in a few requests. The URL
// identifies candidates only. A card still needs the exact set and number.
const names401 = {
  fin: 'mtg-universes-beyond-final-fantasy', tdm: 'mtg-tarkir-dragonstorm',
  fdn: 'magic-the-gathering-foundations', spm: 'marvels-spider-man'
};
function collectionSlug(storeId, card) {
  if (!card.set || !card.setCode || !card.number) return;
  const slug = card.set.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug || slug.length > 100) return;
  if (card.game === 'mtg') {
    if (storeId === 'mythicstore') return slug + '-singles';
    if (storeId === '401games') {
      const code = card.setCode.toLowerCase();
      return Object.hasOwn(names401, code) ? names401[code] : slug;
    }
  }
  if (card.game === 'pokemon' && storeId === '401games') {
    if (card.setCode === 'sv06') return 'pokemon-twilight-masquerade';
    if (['sv08', 'sv09', 'sv10'].includes(card.setCode)) return 'scarlet-violet-' + slug;
  }
}

function single(raw, storeId) {
  if (!validHandle(raw?.handle) || !/singles?\b/i.test(raw.product_type) || !Array.isArray(raw.variants)) return;
  const variants = raw.variants.filter(v => Number.isSafeInteger(v?.id) && typeof v.available === 'boolean'
    && /^\d+(\.\d{1,2})?$/.test(v.price));
  if (!variants.length) return;
  const tags = Array.isArray(raw.tags) ? raw.tags.filter(tag => /^(?:set|brand|number)[_ :]/i.test(tag)) : [];
  const sku = variants[0].sku || '';
  const print = storeId === '401games' ? /^MTG[NF]-.+-([A-Z0-9]+)-(\d+)$/i.exec(sku)
    : /^([A-Z0-9]+)-(\d+)-EN-/i.exec(sku);
  if (print) tags.push('Number_' + print[2]);
  return { handle: raw.handle, title: raw.title, vendor: raw.vendor, type: raw.product_type, tags,
    print, available: variants.some(v => v.available),
    variants: variants.map(({ id, title, price, available }) => ({ id, title, price, available })) };
}

function createCollectionLookup(now) {
  const cache = new Map();
  return async function lookup(store, card, readPage) {
    const slug = collectionSlug(store.id, card);
    if (!slug) return [];
    const key = store.id + '/' + slug;
    let entry = cache.get(key);
    if (!entry || entry.expires <= now()) {
      if (cache.size >= 12) cache.delete(cache.keys().next().value);
      entry = { expires: Infinity };
      cache.set(key, entry);
      entry.pending = (async () => {
        const products = [];
        for (let page = 1; page <= 5; page++) {
          try {
            const items = await readPage('/collections/' + slug + '/products.json?limit=250&page=' + page);
            for (const raw of items) {
              const item = single(raw, store.id);
              if (item) products.push({ ...item, checkedAt: new Date(now()).toISOString() });
            }
            if (items.length < 250) break;
          } catch { break; } // Preserve verified earlier pages. Missing cards use normal discovery.
        }
        entry.expires = now() + (products.length ? 600000 : 60000);
        return products;
      })();
    }
    const products = await entry.pending;
    return products.filter(item => (!item.print || (item.print[1].toLowerCase() === card.setCode.toLowerCase()
      && Number(item.print[2]) === Number(card.number))) && matches(item, card));
  };
}

module.exports = { createCollectionLookup };
