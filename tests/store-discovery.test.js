const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorePrices, sources } = require('../server/store-prices');
const { createStoreLinks } = require('../server/store-links');

const store = id => sources.find(item => item.id === id);
const results = products => Response.json({ resources: { results: { products } } });
const pikachu = { game: 'pokemon', name: 'Pikachu', set: '151', setCode: 'sv03.5', number: '025' };
const product = { id: 123, title: 'Pikachu - 025/165 - Common', type: 'Pokemon Singles',
  vendor: 'Scarlet & Violet: 151', handle: 'pikachu-025', available: true, price_min: '0.49', price_max: '0.75' };

test('one detail request resolves all conditions and links to the variant actually in stock', async () => {
  const calls = [], updates = [];
  const prices = createStorePrices({ stores: [store('401games')], fetchImpl: async url => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path === '/cart.js') return Response.json({ currency: 'CAD' });
    if (path === '/search/suggest.json') return results([product]);
    return Response.json({ ...product, variants: [
      { id: 1, price: 75, title: 'NM', available: false },
      { id: 2, price: 60, title: 'SP', available: true },
      { id: 3, price: 49, title: 'MP', available: false }
    ] });
  } });
  const data = await prices(pikachu, row => updates.push(row));
  assert.deepEqual(data.checkedStores, ['401games']);
  assert.ok(updates.some(row => row.ranges[0]?.min === 0.49 && !row.offers.length));
  assert.deepEqual(data.offers.filter(row => row.available).map(row => [row.price, row.variant, row.url]),
    [[0.60, 'SP', store('401games').origin + '/products/pikachu-025?variant=2']]);
  await prices(pikachu);
  assert.deepEqual(calls, ['/cart.js', '/search/suggest.json', '/products/pikachu-025.js']);
});

test('a server outside Canada requests the same Canadian market for search, price, currency and links', async () => {
  const requests = [];
  const options = { stores: [store('houseofcards')], fetchImpl: async url => {
    const { pathname: path, searchParams } = new URL(url);
    const ca = searchParams.get('country') === 'CA' && searchParams.get('currency') === 'CAD';
    requests.push([path, ca]);
    if (path === '/cart.js') return Response.json({ currency: ca ? 'CAD' : 'USD' });
    if (path === '/search/suggest.json') return results(ca ? [product] : []);
    return Response.json({ ...product, variants: [{ id: 456, price: ca ? 60 : 42, available: true }] });
  } };
  const data = await createStorePrices(options)(pikachu);
  assert.equal(data.offers[0].price, 0.60);
  assert.equal(data.offers[0].currency, 'CAD');
  assert.equal((await createStoreLinks(options)('houseofcards', pikachu)).direct, true);
  assert.deepEqual(requests, [['/cart.js', true], ['/search/suggest.json', true],
    ['/products/pikachu-025.js', true], ['/search/suggest.json', true]]);
});

test('a store that still returns USD supplies a direct listing but no CAD price', async () => {
  const prices = createStorePrices({ stores: [store('deckoutgaming')], fetchImpl: async url =>
    new URL(url).pathname === '/cart.js' ? Response.json({ currency: 'USD' }) : results([{ ...product, price_max: product.price_min }]) });
  const data = await prices(pikachu);
  assert.equal(data.listings[0].available, true);
  assert.deepEqual(data.offers, []);
  assert.deepEqual(data.ranges, []);
  assert.deepEqual(data.unavailable, ['deckoutgaming']);
  assert.equal(data.unavailableReasons.deckoutgaming, 'currencyMismatch');
});

test('price and link resolution retry a shorter Magic query while enforcing the requested printing', async () => {
  const card = { game: 'mtg', name: 'The One Ring', set: 'The Lord of the Rings: Tales of Middle-earth', setCode: 'ltr', number: '246' };
  const queries = [];
  const options = { stores: [store('facetoface')], fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    const query = new URL(url).searchParams.get('q');
    queries.push(query);
    const correct = query === 'The One Ring 246';
    return results([{ title: correct ? 'The One Ring [LTR-246]' : 'The One Ring [LTR-451]',
      handle: correct ? 'ring-246' : 'ring-451', type: 'MTG Single', price_min: '39.99', price_max: '39.99', available: true }]);
  } };
  const expected = store('facetoface').origin + '/products/ring-246';
  assert.equal((await createStorePrices(options)(card)).offers[0].url, expected);
  assert.deepEqual(await createStoreLinks(options)('facetoface', card), { url: expected, direct: true });
  const terms = ['The One Ring The Lord of the Rings: Tales of Middle-earth 246', 'The One Ring 246'];
  assert.deepEqual(queries, [...terms, ...terms]);
});

test('a different product ID, handle or printing cannot supply a variant quote', async () => {
  const prices = createStorePrices({ stores: [store('houseofcards'), store('deckoutgaming'), store('mythicstore')], fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    if (url.includes('/search/')) return results([product]);
    const mismatch = url.startsWith(store('houseofcards').origin) ? { id: 124 }
      : url.startsWith(store('deckoutgaming').origin) ? { handle: 'pikachu-026' } : { title: 'Pikachu (026/165)' };
    return Response.json({ ...product, ...mismatch, variants: [{ id: 1234, price: 1, available: true }] });
  } });
  const data = await prices(pikachu);
  assert.equal(data.listings.length, 3);
  assert.equal(data.ranges.length, 3);
  assert.deepEqual(data.offers, []);
});

test('sold-out ranges, absent products and failed inventory checks remain distinct', async () => {
  const calls = [];
  const prices = createStorePrices({ stores: [store('houseofcards'), store('deckoutgaming'), store('401games')], fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    if (url.includes('/search/')) {
      if (url.startsWith(store('deckoutgaming').origin)) return results([]);
      return results([{ ...product, available: url.startsWith(store('401games').origin) }]);
    }
    calls.push(url);
    return new Response('', { status: 429, headers: { 'Retry-After': '10' } });
  } });
  const data = await prices(pikachu);
  assert.deepEqual(calls, [store('401games').origin + '/products/pikachu-025.js?country=CA&currency=CAD']);
  assert.deepEqual(data.checkedStores.sort(), ['deckoutgaming', 'houseofcards']);
  assert.deepEqual(data.unavailable, ['401games']);
  assert.equal(data.ranges.find(row => row.storeId === 'houseofcards').available, false);
  assert.equal(data.ranges.find(row => row.storeId === '401games').available, true);
  assert.equal(data.listings.length, 2);
  assert.deepEqual(data.offers, []);
});
