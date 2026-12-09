const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorePrices } = require('../server/store-prices');
const stores = [{ id: 'test', name: 'Test', origin: 'https://store.example', active: true, games: ['mtg'] }];
const card = { game: 'mtg', name: 'Lightning Bolt', set: 'Magic 2010', number: '146' };
test('public API offers require CAD, exact printing, integer cents and explicit stock; deduplicate/cache requests', async () => {
  let calls = 0;
  const prices = createStorePrices({ stores, fetchImpl: async url => {
    calls++;
    if (url.endsWith('/cart.js')) return Response.json({ currency: 'CAD' });
    if (url.includes('/search/')) return Response.json({ resources: { results: { products: [{ title: 'Lightning Bolt [Magic 2010] 146', handle: 'bolt' }] } } });
    return Response.json({ title: 'Lightning Bolt [Magic 2010] 146', type: 'MTG Single', variants: [
      { id: 1, title: 'Near Mint / Normal', price: 125, available: true },
      { id: 2, title: 'Foil', price: 250, available: false },
      { id: 3, title: 'Unknown', price: null, available: true }
    ] });
  } });
  const [a, b] = await Promise.all([prices(card), prices(card)]);
  assert.deepEqual(a, b); assert.equal(calls, 3); assert.equal(a.offers.length, 2);
  assert.equal(a.offers[0].price, 1.25); assert.equal(a.offers[1].available, false);
  await prices(card); assert.equal(calls, 3);
});
test('unknown currency, unverified printing and upstream failure never invent quotes', async () => {
  const prices = createStorePrices({ stores, fetchImpl: async () => Response.json({ currency: 'USD' }) });
  assert.deepEqual((await prices(card)).offers, []);
  assert.deepEqual((await prices({ ...card, number: '' })).offers, []);
  const failed = createStorePrices({ stores, fetchImpl: async () => { throw new Error('offline'); } });
  assert.deepEqual((await failed(card)).unavailable, ['test']);
});
