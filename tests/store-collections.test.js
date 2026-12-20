const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorePrices, sources } = require('../server/store-prices');
const { createStoreLinks } = require('../server/store-links');
const { createCollectionLookup } = require('../server/store-collections');

const store = sources.find(s => s.id === '401games');
const card = { game: 'mtg', name: 'Hexing Squelcher', set: 'Lorwyn Eclipsed', number: '145', setCode: 'ecl' };
const other = { ...card, name: 'Moonshadow', number: '110' };
const product = { title: 'Hexing Squelcher (ECL)', vendor: card.set, product_type: 'Magic: The Gathering Singles',
  handle: 'hexing-squelcher-ecl', variants: [
    { id: 1, sku: 'MTGN-110-ECL-145', title: 'NM', price: '40.00', available: false },
    { id: 2, sku: 'MTGN-110-ECL-145SP', title: 'SP', price: '36.00', available: true }
  ] };
const second = { ...product, title: 'Moonshadow (ECL)', handle: 'moonshadow-ecl',
  variants: [{ id: 3, sku: 'MTGN-110-ECL-110', title: 'NM', price: '27.00', available: false }] };
const cad = { 'Set-Cookie': 'cart_currency=CAD; Path=/' };

test('two different cards share a paginated inventory and keep the exact variant and stock', async () => {
  const calls = [];
  const links = createStoreLinks({ stores: [store], fetchImpl: async () => { throw new Error('link cache miss'); } });
  const prices = createStorePrices({ stores: [store], rememberProducts: links.remember, fetchImpl: async url => {
    const page = new URL(url).searchParams.get('page');
    calls.push(url);
    const products = page === '1' ? [product, ...Array(249).fill({ ...second, product_type: 'Sealed' })] : [second];
    return Response.json({ products }, { headers: cad });
  } });
  const [a, b] = await Promise.all([prices(card, null, true), prices(other, null, true)]);
  assert.deepEqual(calls, [1, 2].map(page => store.origin + '/collections/lorwyn-eclipsed/products.json?limit=250&page=' + page));
  assert.equal(a.offers[0].matchLevel, 'printing');
  assert.equal(a.offers[0].price, 36);
  assert.equal(a.offers[0].available, true);
  assert.equal(a.offers[0].url, store.origin + '/products/hexing-squelcher-ecl?variant=2');
  assert.equal(b.offers.length, 1);
  assert.equal(b.offers[0].available, false);
  assert.equal(b.offers[0].price, 27);
  assert.equal((await links('401games', card)).url, store.origin + '/products/hexing-squelcher-ecl');
});

test('collector and set in the SKU reject unrelated products and confirm unnumbered titles', async () => {
  const lookup = createCollectionLookup(Date.now);
  const variants = sku => [{ ...product.variants[0], sku }];
  const invalid = await lookup(store, card, async () => [
    { ...product, variants: variants('MTGN-110-ECC-145') }, { ...product, variants: variants('MTGN-110-ECL-146') },
    { ...product, handle: '../other' }, { ...product, title: 'Moonshadow (ECL)' }
  ]);
  assert.equal(invalid.length, 0);
  const mythic = await lookup({ id: 'mythicstore' }, card, async path => {
    if (!path.startsWith('/collections/lorwyn-eclipsed-singles/')) throw new Error('unexpected path');
    return [{ ...product, title: 'Hexing Squelcher [Lorwyn Eclipsed]', vendor: 'Magic: The Gathering',
      variants: variants('ECL-145-EN-NF-1') }];
  });
  assert.equal(mythic.length, 1);
});

test('empty or non-CAD catalogs use ordinary discovery and never claim a missing card is sold out', async () => {
  for (const currency of ['USD', 'CAD']) {
    const calls = [];
    const prices = createStorePrices({ stores: [store], fetchImpl: async url => {
      calls.push(new URL(url).pathname);
      if (url.includes('/collections/')) return Response.json({ products: currency === 'CAD' ? [] : [product] },
        { headers: { 'Set-Cookie': 'cart_currency=' + currency } });
      return Response.json({ resources: { results: { products: [{
        title: 'Hexing Squelcher [145] [Lorwyn Eclipsed]', handle: 'regular', type: 'MTG Single',
        price_min: '42.00', price_max: '42.00', available: true
      }] } } }, { headers: cad });
    } });
    const data = await prices(card, null, true);
    assert.deepEqual(calls, ['/collections/lorwyn-eclipsed/products.json', '/search/suggest.json']);
    assert.equal(data.offers[0].price, 42);
    assert.deepEqual(data.unavailable, []);
  }
});

test('a later rate limit preserves the confirmed first page without launching more requests', async () => {
  let calls = 0;
  const prices = createStorePrices({ stores: [store], fetchImpl: async () => {
    calls++;
    return calls === 1 ? Response.json({ products: [product, ...Array(249).fill({})] }, { headers: cad })
      : new Response('', { status: 429, headers: { 'Retry-After': '60' } });
  } });
  const data = await prices(card, null, true);
  assert.equal(data.offers[0].price, 36);
  assert.equal((await prices(other, null, true)).unavailableReasons['401games'], 'rateLimited');
  assert.equal(calls, 2);
});
