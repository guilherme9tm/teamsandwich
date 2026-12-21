const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const { createServer } = require('../server');
const { createStorePrices, sources } = require('../server/store-prices');
const { retryDelay } = require('../server/store-transport');
const { decimalCents, normalizePrice } = require('../js/offer-model');
const card = { game: 'mtg', name: 'Sol Ring', set: 'Commander', setCode: 'cmd', number: '261' };
const shop = sources.find(row => row.id === '401games');
const setup = (fetchImpl, options = {}) => createStorePrices({
  stores: [shop], fetchImpl, intervalMs: 0, random: () => 0, ...options
});
const product = { title: 'Sol Ring [261] [Commander]', handle: 'ring', type: 'MTG Single',
  price_min: '3.10', price_max: '3.10', available: true };
const inventory = (products = [product]) => Response.json({ resources: { results: { products } } },
  { headers: { 'Set-Cookie': 'cart_currency=CAD; Path=/' } });

test('same store selection shares the complete request, an empty selection performs no I/O and URLs are rejected', async t => {
  const calls = [];
  const server = createServer({ fetchImpl: async url => { calls.push(new URL(url).host); return inventory(); } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = ids => fetch('http://127.0.0.1:' + server.address().port + '/api/store-price?' +
    new URLSearchParams({ ...card, printingId: 'cmd-261', stores: ids }));
  for (const bad of ['https://invalid.example', '401games,unregistered']) assert.equal((await request(bad)).status, 400);
  assert.deepEqual((await (await request('')).json()).offers, []);
  assert.equal(calls.length, 0);
  const responses = await Promise.all([request('401games'), request('401games,401games')]);
  for (const response of responses) {
    const data = await response.json();
    assert.deepEqual(data.checkedStores, ['401games']);
    assert.equal(data.offers[0].printingId, 'cmd-261');
    assert.equal(data.offers[0].priceCents, 310);
  }
  assert.deepEqual(calls, ['store.401games.ca']);
  const other = await (await request('silvergoblin')).json();
  assert.deepEqual(other.checkedStores, ['silvergoblin']);
  assert.equal(calls.length, 2);
});

test('one 500 or connection reset retries once with a shared result; timeouts are bounded even for an uncooperative adapter', async () => {
  for (const error of [500, 'offline']) {
    let calls = 0;
    const prices = setup(async () => {
      if (++calls > 1) return inventory();
      if (error === 'offline') throw new Error('network error');
      return new Response('', { status: error });
    });
    const results = await Promise.all([prices(card), prices(card)]);
    assert.equal(calls, 2);
    assert.ok(results.every(value => value.offers[0].priceCents === 310));
  }
  const hanging = setup(() => new Promise(() => {}), { timeoutMs: 12, retries: 0 });
  const data = await hanging(card);
  assert.equal(data.unavailableReasons['401games'], 'requestTimeout');
  assert.equal(data.complete, true);
  assert.ok(data.retryAfterMs > 0);
});

test('403, 404, 429 and 503 remain failures; cooldown is per origin and respects numeric and date headers', async () => {
  const clock = Date.UTC(2026, 11, 1);
  assert.equal(retryDelay(new Date(clock + 97000).toUTCString(), clock), 97000);
  assert.equal(retryDelay('23', clock), 23000);
  const stores = [403, 404, 429, 503].map(status => ({ ...shop, id: String(status), origin: 'https://' + status + '.example' }));
  let calls = 0, now = clock;
  const prices = setup(async url => {
    calls++;
    const status = Number(new URL(url).hostname.split('.')[0]);
    return new Response('', { status, headers: status === 429 ? { 'Retry-After': '97' } : {} });
  }, { stores, now: () => now });
  const result = await prices(card);
  assert.deepEqual(result.unavailableReasons, { 403: 'storeForbidden', 404: 'productNotFound', 429: 'rateLimited', 503: 'storeServerError' });
  assert.deepEqual(result.checkedStores, []);
  assert.deepEqual(result.offers, []);
  assert.equal(result.partial, true);
  assert.equal(result.complete, true);
  assert.equal(calls, 4);
  now += 20000;
  const rate = await prices({ ...card, number: '262' }, null, false, { stores: ['429'] });
  assert.equal(rate.retryAfterMs, 77000);
  assert.equal(calls, 4);
  await prices({ ...card, number: '262' }, null, false, { stores: ['503'] });
  assert.equal(calls, 5);
});

test('one client can leave a shared quote; the last cancellation aborts the retailer fetch', async () => {
  let release, started, network;
  const ready = new Promise(resolve => { started = resolve; });
  const prices = setup((url, { signal }) => {
    network = signal;
    started();
    return new Promise(resolve => { release = resolve; });
  });
  const first = new AbortController();
  const joined = prices(card, null, false, { signal: first.signal });
  const other = prices(card);
  await ready;
  first.abort();
  await assert.rejects(joined, { name: 'AbortError' });
  assert.equal(network.aborted, false);
  release(inventory());
  assert.equal((await other).offers.length, 1);
  const last = new AbortController();
  const startedAgain = new Promise(resolve => { started = resolve; });
  const next = prices({ ...card, name: 'Other' }, null, false, { signal: last.signal });
  await startedAgain;
  last.abort();
  await assert.rejects(next, { name: 'AbortError' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(network.aborted, true);
});

test('empty, successful and failed responses expire independently without extending an old timestamp', async () => {
  let time = 1000000, calls = 0;
  const prices = setup(async () => ++calls < 3 ? inventory([]) : inventory(), { now: () => time });
  const empty = await prices(card);
  assert.equal(calls, 2);
  time += 59999;
  assert.equal((await prices(card)).checkedAt, empty.checkedAt);
  time += 1;
  const quote = await prices(card);
  assert.equal(calls, 3);
  time += 599999;
  assert.equal((await prices(card)).offers[0].checkedAt, quote.checkedAt);
  time++;
  assert.notEqual((await prices(card)).checkedAt, quote.checkedAt);
  assert.equal(calls, 4);
});

test('retail currency, decimal contracts and cents cannot disagree', () => {
  for (const raw of [null, undefined, '', '   ', true, false, '1e2', [], -1, '0.001', '0.00', 0, NaN]) {
    assert.equal(decimalCents(raw), null);
  }
  for (const [price, priceCents] of [['0.01', 1], ['1100.12', 110012], [125, 12500]]) {
    const row = { price, priceCents, currency: 'CAD', available: true };
    assert.equal(normalizePrice(row).priceCents, priceCents);
    assert.equal(normalizePrice({ ...row, priceCents: priceCents + 1 }), null);
    assert.equal(normalizePrice({ ...row, currency: 'USD' }), null);
  }
});

function client(options) {
  const ctx = vm.createContext({ URLSearchParams, TextDecoder, AbortController, AbortSignal, Date, setTimeout, clearTimeout,
    I18N: { t: key => key }, ...options });
  for (const name of ['offer-model', 'store-prices']) vm.runInContext(fs.readFileSync('js/' + name + '.js', 'utf8'), ctx);
  return vm.runInContext('StorePrices', ctx);
}

test('selection, finish and printing change browser keys; stale inline or session data cannot win', async () => {
  let time = 1000000, selected = ['401games'];
  const saved = new Map(), calls = [];
  const view = { ...card, id: 'cmd-261', collection: { id: card.setCode, name: card.set } };
  const config = { getSelected: () => selected, Date: class extends Date { static now() { return time; } },
    AppStorage: { session: { readJSON: (key, fallback) => JSON.parse(saved.get(key) || 'null') ?? fallback,
      setItem: (key, value) => saved.set(key, value) } },
    fetch: async url => {
      const query = new URL(url, 'http://test').searchParams;
      calls.push(query.get('stores'));
      const checkedAt = new Date(time - 599000).toISOString();
      const base = { currency: 'CAD', available: true, checkedAt, game: 'mtg', printingId: query.get('printingId'),
        storeId: query.get('stores'), url: 'https://store.401games.ca/products/ring', matchLevel: 'printing', finish: 'normal' };
      return Response.json({ offers: [
        { ...base, price: 1, matchLevel: 'edition' }, { ...base, price: 8, condition: 'NM' },
        { ...base, price: 3, condition: 'DMG' }, { ...base, price: 12, condition: 'NM', finish: 'foil' }
      ], checkedAt, complete: true });
    } };
  const prices = client(config);
  view._storePriceData = await prices.get(view);
  assert.equal(prices.main(view).value, 3);
  prices.setPreference('mtg', 'condition', 'NM');
  assert.equal(prices.main(view).value, 8);
  prices.setPreference('mtg', 'finish', 'foil');
  assert.equal(prices.main(view).value, 12);
  assert.equal((await client(config).get(view)).checkedAt, view._storePriceData.checkedAt);
  assert.equal(calls.length, 1);
  time += 1001;
  assert.equal(prices.main(view), null);
  assert.equal(prices.display(view).kind, 'stale');
  await client(config).get(view);
  selected = [];
  assert.equal(await prices.get(view), null);
  selected = ['silvergoblin'];
  await prices.get(view);
  await prices.get({ ...view, _deck: { finish: 'foil' } });
  await prices.get({ ...view, id: 'other' });
  assert.deepEqual(calls, ['401games', '401games', 'silvergoblin', 'silvergoblin', 'silvergoblin']);
});
