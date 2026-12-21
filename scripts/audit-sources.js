/* Optional, read-only live checks. No cookies, credentials or customer data in the report. */
const { setTimeout: wait } = require('node:timers/promises');
const { sources, searchTerms, searchPath, shopifyHeaders, validHandle } = require('../server/store-search');

const sample = { game: 'pokemon', name: 'Pikachu', set: '151', setCode: 'sv03.5', number: '025' };
async function probe(store) {
  const report = { id: store.id, calls: [] };
  async function get(path) {
    if (report.calls.length) await wait(1000);
    const response = await fetch(store.origin + path, {
      headers: shopifyHeaders, signal: AbortSignal.timeout(10000), redirect: 'manual'
    });
    report.calls.push([path.split('?')[0], response.status]);
    if (!response.ok) { await response.body?.cancel(); throw new Error('HTTP ' + response.status); }
    const currency = response.headers.getSetCookie().map(c => /^cart_currency=([A-Z]{3});/.exec(c)?.[1]).find(Boolean);
    if (currency) report.currency = currency;
    return response.json();
  }
  try {
    for (const query of searchTerms(store.id, sample)) {
      const search = await get(searchPath(query));
      const items = search.resources?.results?.products;
      if (!Array.isArray(items)) throw new Error('invalid search');
      report.products = items.length;
      const item = items.find(row => validHandle(row.handle) && /pikachu/i.test(row.title) && /singles?\b/i.test(row.type));
      if (!item) continue;
      report.search = { title: item.title, min: item.price_min, max: item.price_max, available: item.available };
      if (!report.currency) report.currency = (await get('/cart.js')).currency;
      const details = await get('/products/' + item.handle + '.js');
      report.product = {
        sameId: item.id === details.id, handle: details.handle === item.handle,
        variants: details.variants?.length, integerPrices: details.variants?.every(v => Number.isSafeInteger(v.price)),
        stock: details.variants?.every(v => typeof v.available === 'boolean'),
        first: details.variants?.[0]?.title
      };
      break;
    }
  } catch (e) { report.error = e.name === 'SyntaxError' ? 'invalid JSON' : e.message; }
  return report;
}

async function main() {
  for (const store of sources) console.log(JSON.stringify(await probe(store)));
  for (const [name, url, inspect] of [
    ['YGOPRODeck', 'https://db.ygoprodeck.com/api/v7/cardinfo.php?id=46986414', data => data.data[0].card_sets.length],
    ['OPTCG', 'https://optcgapi.com/api/sets/OP-01/', data => data.filter(row => row.card_image_id && row.market_price != null).length],
    ['Bank of Canada', 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD,FXEURCAD/json?recent=1', data => data.observations.at(-1)]
  ]) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      console.log(JSON.stringify({ name, status: response.status, sample: response.ok ? inspect(await response.json()) : null }));
    } catch (error) { console.log(JSON.stringify({ name, error: error.name })); }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
