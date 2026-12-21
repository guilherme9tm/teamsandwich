// Only these storefronts have been checked for CAD and single-card inventory.
const directory = require('../data/stores.json');
const priceStores = directory.filter(store => store.priceProvider === 'shopify').map(store => store.id);
// The browser selects IDs. Only the local directory supplies an origin.
const sources = priceStores.map(id => {
  const store = directory.find(item => item.id === id);
  return { ...store, origin: new URL(Object.values(store.searchUrlTemplate).find(Boolean)).origin };
});
const shopify = new Set([...priceStores, 'wizardtower']);
// Keep the canonical Ajax routes. Select the Canadian storefront without
// supplying a currency. The retailer must report the actual currency itself.
const shopifyHeaders = Object.freeze({ Accept: 'application/json', Cookie: 'localization=CA' });
const validHandle = value => typeof value === 'string' && /^(?!search$|suggest$)[\w-]{1,240}$/i.test(value);

// Limit discovery to two queries. The second uses a different retailer naming
// convention, but every result must pass the same printing checks.
function searchTerms(storeId, card) {
  const join = (...fields) => fields.filter(Boolean).join(' ').trim();
  const { game, name, number, set, setCode } = card;
  const full = join(name, set, number);
  if (!shopify.has(storeId)) return [full];
  let first = full, alternative;
  if (game === 'pokemon') {
    if (storeId === 'facetoface' && setCode && number) {
      first = join(name, setCode.replaceAll('.', '') + '-' + number);
      alternative = full;
    } else {
      alternative = join(name, String(number || '').replace(/^0+(?=\d)/, ''));
    }
  } else if (game === 'mtg') {
    const front = name.split(' // ')[0];
    first = join(front, set, number);
    if (storeId === '401games' && setCode) alternative = join(front, setCode);
    else if (storeId === 'facetoface' && number) alternative = join(front, number);
    else alternative = join(front, set);
  } else if (game === 'yugioh' && number) {
    first = join(name, number);
    alternative = number;
  } else if (game === 'onepiece' && number) {
    first = join(name.replace(/\s*\([^)]*\)/g, ''), set, number);
    alternative = number;
  }
  return [...new Set([first, alternative].filter(Boolean))];
}

function searchPath(query) {
  const params = new URLSearchParams({ q: query, 'resources[type]': 'product', 'resources[limit]': '10',
    'resources[options][fields]': 'title,tag,variants.title', 'resources[options][unavailable_products]': 'show' });
  return '/search/suggest.json?' + params;
}

module.exports = { priceStores, sources, shopify, shopifyHeaders, searchTerms, searchPath, validHandle };
