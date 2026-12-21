const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { once } = require('node:events');
const { createStorePrices } = require('../server/store-prices');
const { createStoreLinks } = require('../server/store-links');
const { createServer } = require('../server');
const source = fs.readFileSync('js/offer-model.js', 'utf8') + '\n' + fs.readFileSync('js/store-prices.js', 'utf8');
const card = { game: 'mtg', name: 'Lightning Bolt', set: 'Magic 2010', number: '146' };
const product = { title: 'Lightning Bolt [146] [Magic 2010]', handle: 'bolt', type: 'MTG Single',
  available: true, price_min: '1.25', price_max: '1.25', variants: [] };
const store = { id: '401games', name: '401 Games', origin: 'https://store.401games.ca', active: true, games: ['mtg'] };

function frontend(extra = {}) {
  const context = vm.createContext({ AbortSignal, Date, URLSearchParams, TextDecoder, ...extra });
  vm.runInContext(source + '\nglobalThis.prices = StorePrices;', context);
  return context.prices;
}

async function waitForUpdate(predicate) {
  const deadline = Date.now() + 4000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, 'Timed out waiting for a live price update');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test('prices and product links arrive before a slow store finishes and subscribers share work', async () => {
  let releaseSlow, reachedSlow;
  const waiting = new Promise(resolve => { reachedSlow = resolve; });
  const updates = [], lateUpdates = [];
  const prices = createStorePrices({ stores: [store, { ...store, id: 'silvergoblin', origin: 'https://slow.example' }], fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    assert.equal(new URL(url).searchParams.get('resources[options][unavailable_products]'), 'show');
    if (url.startsWith('https://slow.example')) {
      reachedSlow(); await new Promise(resolve => { releaseSlow = resolve; });
    }
    return Response.json({ resources: { results: { products: [product] } } });
  } });
  const result = prices(card, value => updates.push(value));
  await waiting;
  // The fast shop finishes independently of the deliberately blocked one.
  await waitForUpdate(() => updates.some(value => value.offers.length));
  assert.equal(updates.at(-1).complete, false);
  assert.equal(updates.at(-1).listings[0].url, `${store.origin}/products/bolt`);
  const joined = prices(card, value => lateUpdates.push(value));
  assert.equal(lateUpdates[0].offers[0].price, 1.25);
  releaseSlow();
  const [first, second] = await Promise.all([result, joined]);
  assert.deepEqual(first, second);
  assert.equal(first.complete, true);
  assert.equal(first.offers.length, 2);
});

test('sold-out products remain linked without a price or working currency endpoint; discovery is reused', async () => {
  let linkRequests = 0;
  const links = createStoreLinks({ fetchImpl: async () => { linkRequests++; throw new Error('Must use discovered page'); } });
  const prices = createStorePrices({ stores: [store], rememberProducts: links.remember, fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return new Response('', { status: 503 });
    return Response.json({ resources: { results: { products: [{ ...product, available: false, price_min: null, price_max: null }] } } });
  } });
  const result = await prices(card);
  assert.equal(result.offers.length, 0);
  assert.equal(result.listings[0].available, false);
  assert.deepEqual(await links('401games', card), { direct: true, url: `${store.origin}/products/bolt` });
  assert.equal(linkRequests, 0);
});

test('frontend consumes partial stream chunks immediately and retains the latest quote if the stream fails', async () => {
  let controller;
  const updates = [];
  const offer = { price: 1.25, storeName: 'Loja É', currency: 'CAD', available: true };
  const stream = new ReadableStream({ start(value) { controller = value; } });
  const prices = frontend({ fetch: async () => new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } }) });
  const pending = prices.get({ id: 'bolt', game: 'mtg' }, () => true, value => updates.push(value));
  const bytes = new TextEncoder().encode(JSON.stringify({ offers: [offer], complete: false }) + '\n');
  // Split both a JSON record and the UTF-8 store name across transport chunks.
  const split = bytes.indexOf(0xc3) + 1;
  controller.enqueue(bytes.slice(0, split));
  controller.enqueue(bytes.slice(split));
  await waitForUpdate(() => updates.length);
  assert.equal(updates[0].offers[0].storeName, 'Loja É');
  assert.equal(updates[0].complete, false);
  controller.error(new Error('Disconnected'));
  const final = await pending;
  assert.equal(final.offers[0].price, 1.25);
  assert.equal(final.interrupted, true);
  assert.equal(final.complete, true);
});

test('a re-rendered printing receives its queued lookup after the previous row was detached', async () => {
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const calls = [];
  const prices = frontend({ fetch: async url => {
    calls.push(new URL(url, 'http://localhost').searchParams.get('printingId'));
    await blocked;
    return Response.json({ offers: [], complete: true });
  } });
  const jobs = Array.from({ length: 6 }, (_, index) => prices.get({ ...card, id: String(index) }));
  const printing = { ...card, id: 'reprint' };
  const previous = prices.get(printing, () => false);
  const replacement = prices.get(printing, () => true);
  assert.equal(calls.length, 6);
  release();
  await Promise.all([...jobs, previous]);
  assert.equal((await replacement).complete, true);
  assert.equal(calls.filter(id => id === printing.id).length, 1);
});

test('fresh browser session cache avoids another lookup and expires normally', async () => {
  const saved = new Map(); let calls = 0, time = Date.now();
  class Clock extends Date { static now() { return time; } }
  const session = { readJSON: (key, fallback) => JSON.parse(saved.get(key) || 'null') ?? fallback,
    setItem: (key, value) => saved.set(key, value) };
  const extra = { Date: Clock, AppStorage: { session }, fetch: async () => {
    calls++; return Response.json({ offers: [{ price: 1.25 }], complete: true });
  } };
  const card = { id: 'bolt', game: 'mtg', name: 'Bolt' };
  await frontend(extra).get(card);
  await frontend(extra).get(card);
  assert.equal(calls, 1);
  time += 600001;
  await frontend(extra).get(card);
  assert.equal(calls, 2);
});

test('HTTP stream delivers a confirmed quote while another shop is blocked', async () => {
  let releaseSlow;
  const hold = new Promise(resolve => { releaseSlow = resolve; });
  const server = createServer({ fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    if (url.startsWith(store.origin)) await hold;
    return Response.json({ resources: { results: { products: [product] } } });
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/store-price?${new URLSearchParams({ ...card, stream: '1' })}`,
      { signal: AbortSignal.timeout(5000) });
    assert.match(response.headers.get('content-type'), /application\/x-ndjson/);
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let text = '', early = false;
    while (!early) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      text += decoder.decode(chunk.value, { stream: true });
      const lines = text.split('\n'); text = lines.pop();
      early = lines.some(line => { const value = JSON.parse(line); return value.offers.length > 0 && value.complete === false; });
    }
    releaseSlow();
    while (!(await reader.read()).done) { /* Drain the final snapshots. */ }
  } finally { releaseSlow(); await new Promise(resolve => server.close(resolve)); }
});

test('MTG offers without a collector number are exposed as edition prices, never as exact printing quotes', async () => {
  const prices = createStorePrices({ stores: [store], fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    return Response.json({ resources: { results: { products: [
      { ...product, title: 'Lightning Bolt (M10)', vendor: 'Magic 2010' },
      { ...product, title: 'Lightning Bolt (4ED)', vendor: 'Fourth Edition', handle: 'wrong-set' }
    ] } } });
  } });
  const data = await prices(card);
  assert.equal(data.offers.length, 1);
  assert.equal(data.offers[0].price, 1.25);
  assert.equal(data.offers[0].matchLevel, 'edition');
  const display = frontend({ getSelected: () => ['401games'], I18N: { current: 'en', t: key => key },
    CardPrices: { format: price => `CAD ${price.value}` } });
  const selected = { ...card, _storePriceData: data };
  assert.equal(display.main(selected).value, 1.25, 'sort by the displayed, identified edition price');
  assert.equal(display.display(selected).kind, 'edition');
  assert.match(display.display(selected).text, /1.25.*editionPrice/);
});

test('store price states distinguish an empty search, failed checks and pending data without falling back to market prices', () => {
  const display = frontend({ getSelected: () => ['401games'], I18N: { current: 'en', t: key => key },
    CardPrices: { main: card => card.reference, formatReference: price => `Reference: USD ${price.value}` } });
  const selected = { ...card, reference: { value: 2, currency: 'USD', market: 'TCGplayer', variant: 'normal' },
    _storePriceData: { offers: [], complete: true } };
  assert.equal(display.display(selected).text, 'noStoreOffers');
  assert.equal(display.display(selected).kind, 'empty');
  assert.equal(display.main(selected), null);
  assert.equal(display.caption(selected), '');
  selected._storePriceData.complete = false;
  assert.equal(display.display(selected).text, 'loadingStorePrices');
  selected._storePriceData.complete = true;
  selected._storePriceData.unavailable = ['401games'];
  assert.equal(display.display(selected).text, 'storeCheckFailed');
  selected._storePriceData = { offers: [], complete: true, checkedStores: ['401games'], interrupted: true };
  assert.equal(display.display(selected).text, 'storeCheckIncomplete');
  selected._storePriceData = null;
  assert.equal(display.display(selected).text, 'storeCheckFailed');
});

test('available ranges are labeled, never quoted as exact prices, and outrank sold-out variants', () => {
  const display = frontend({ getSelected: () => ['a', 'b'], I18N: { current: 'en', t: key => key },
    CardPrices: { format: price => `CAD ${price.value}` } });
  const range = { storeId: 'a', storeName: 'First', available: true, currency: 'CAD', min: 2, max: 5, url: 'https://a.example/products/bolt' };
  const other = { storeId: 'b', storeName: 'Second', available: false, currency: 'CAD', price: 0.5, url: 'https://b.example/products/bolt' };
  const result = { offers: [other], ranges: [range], complete: true };
  const selected = { ...card, _storePriceData: result };
  assert.equal(display.main(selected), null);
  assert.match(display.display(selected).text, /CAD 2–CAD 5.*storePriceRange/);
  other.available = true;
  assert.equal(display.display(selected).text, 'CAD 0.5');
  result.offers = [];
  range.available = false;
  assert.match(display.display(selected).text, /CAD 2–CAD 5.*outOfStock/);
  result.listings = [{ ...other, price: undefined }];
  assert.equal(display.display(selected).text, 'inStock · checkStorePrice');
  assert.doesNotMatch(display.display(selected).text, /outOfStock/);
});
