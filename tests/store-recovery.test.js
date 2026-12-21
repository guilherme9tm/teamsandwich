const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const source = fs.readFileSync('js/offer-model.js', 'utf8') + '\n' + fs.readFileSync('js/store-prices.js', 'utf8');
const card = { game: 'pokemon', id: 'sv06-068', name: 'Luxray ex', number: '068' };
const failure = { complete: true, offers: [], listings: [], checkedStores: [], unavailable: ['shop'], retryAfterMs: 15000 };
const success = { complete: true, offers: [{ storeId: 'shop', price: 1.99, currency: 'CAD', available: true,
  url: 'https://store.example/products/luxray' }], checkedStores: ['shop'], unavailable: [] };
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(respond) {
  const timers = [], calls = [], saved = new Map();
  const context = vm.createContext({
    AbortSignal, URLSearchParams, TextDecoder, Date,
    setTimeout(run, delay) { timers.push({ run, delay }); },
    AppStorage: { session: { readJSON: (key, fallback) => saved.get(key) || fallback,
      setItem: (key, value) => saved.set(key, JSON.parse(value)) } },
    I18N: { t: key => key }, getSelected: () => ['shop'],
    fetch: async url => {
      const id = new URL(url, 'https://example.test').searchParams.get('printingId');
      calls.push(id);
      return respond(id, calls.length);
    }
  });
  vm.runInContext(source + '\nglobalThis.prices = StorePrices;', context);
  return { prices: context.prices, timers, calls, saved };
}

test('a timed retry releases its network slot, shares the pending lookup and streams the recovered offer', async () => {
  const { prices, timers, calls } = setup((id, n) => new Response(JSON.stringify(n < 7 ? failure : success) + '\n',
    { headers: { 'Content-Type': 'application/x-ndjson' } }));
  const jobs = Array.from({ length: 7 }, (_, i) => prices.get({ ...card, id: String(i) }));
  await flush();
  assert.equal(calls.length, 7);
  assert.equal(timers.length, 6);
  assert.ok(timers.every(timer => timer.delay === failure.retryAfterMs));
  const updates = [];
  const joined = prices.get({ ...card, id: '0' }, () => true, data => updates.push(data));
  assert.equal(prices.display({ ...card, id: '0', _storePriceData: updates[0] }).text, 'retryingStorePrices');
  for (const timer of timers.splice(0)) timer.run();
  const results = await Promise.all([...jobs, joined]);
  assert.equal(calls.length, 13);
  assert.ok(results.every(value => value.offers[0].price === 1.99));
  assert.equal(updates.at(-1).complete, true);
  assert.equal(updates.at(-1).offers[0].price, 1.99);
});

test('a card removed while waiting does not send its retry', async () => {
  const { prices, timers, calls } = setup(() => Response.json(failure));
  let visible = true;
  const job = prices.get(card, () => visible);
  await flush();
  visible = false;
  timers.shift().run();
  assert.equal(await job, null);
  assert.equal(calls.length, 1);
});

test('a second failure stops retries on re-render and stays out of session storage even after another card succeeds', async () => {
  const { prices, timers, calls, saved } = setup(id => Response.json(id === card.id ? failure : success));
  const job = prices.get(card);
  await flush();
  timers.shift().run();
  const value = await job;
  assert.equal(prices.display({ ...card, _storePriceData: value }).text, 'storeCheckFailed');
  assert.equal(await prices.get(card), value);
  assert.equal(timers.length, 0);
  assert.equal(calls.length, 2);
  assert.equal(saved.size, 0);
  await prices.get({ ...card, id: 'other' });
  assert.equal(saved.get('storePrices.v6').length, 1);
  assert.equal(saved.get('storePrices.v6')[0][1].value.offers[0].price, 1.99);
});

test('sold-out listings, partial checks and ordinary empty results do not trigger retries', async () => {
  const soldOut = { storeId: 'shop', url: 'https://store.example/products/luxray', available: false };
  const values = [{ ...failure, listings: [soldOut] }, { ...failure, checkedStores: ['other'] },
    { ...failure, checkedStores: ['shop'], unavailable: [] }];
  const { prices, timers } = setup(id => Response.json(values[Number(id)]));
  const data = await Promise.all(values.map((_, i) => prices.get({ ...card, id: String(i) })));
  assert.equal(timers.length, 0);
  assert.equal(prices.data({ ...card, _storePriceData: data[0] }), null, 'a different printing cannot inherit cached inventory');
  assert.equal(prices.display({ ...card, id: '0', _storePriceData: data[0] }).kind, 'soldOut');
  assert.equal(prices.display({ ...card, id: '2', _storePriceData: data[2] }).text, 'noStoreOffers');
});
