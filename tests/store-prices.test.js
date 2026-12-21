const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorePrices } = require('../server/store-prices');
const stores = [{ id: 'test', name: 'Test', origin: 'https://store.example', active: true, games: ['mtg'] }];
const card = { game: 'mtg', name: 'Lightning Bolt', set: 'Magic 2010', number: '146' };
test('price discovery scopes repeated collector numbers to the card and set, including condition probes', async () => {
  const queries = [];
  const item = { title: 'Lightning Bolt [146] [Magic 2010]', handle: 'bolt', type: 'MTG Single',
    available: true, price_min: '1.25', price_max: '2.50', variants: [] };
  const prices = createStorePrices({ stores: [{ ...stores[0], id: '401games' }], fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    const params = new URL(url).searchParams, query = params.get('q');
    queries.push(query);
    assert.equal(params.get('resources[options][fields]'), 'title,tag,variants.title');
    // A number-only search is crowded out by unrelated singles.
    const scoped = query.startsWith('Lightning Bolt Magic 2010 146');
    const variants = query.endsWith(' NM') ? [{ id: 1, title: 'NM', price: '1.25', available: true }] : [];
    return Response.json({ resources: { results: { products: scoped
      ? [{ ...item, variants }, { ...item, handle: 'wrong-edition', title: 'Lightning Bolt [146] [Other Set]', variants }]
      : [{ title: 'Other Card [146] [Magic 2010]', handle: 'other' }] } } });
  } });
  const result = await prices(card);
  assert.equal(queries[0], 'Lightning Bolt Magic 2010 146');
  assert.equal(queries[1], 'Lightning Bolt Magic 2010 146 NM');
  assert.equal(result.offers.length, 1);
  assert.equal(result.offers[0].price, 1.25);
  assert.match(result.offers[0].url, /\/products\/bolt\?variant=1$/);
});

test('public API offers require CAD, exact printing, integer cents and explicit stock; deduplicate/cache requests', async () => {
  let calls = 0;
  const prices = createStorePrices({ stores, fetchImpl: async url => {
    calls++;
    if (new URL(url).pathname === '/cart.js') return new Response(JSON.stringify({ currency: 'CAD' }), { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } });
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

test('a different collector number and a retailer 429 never become a selected-printing offer', async () => {
  const prices = createStorePrices({ stores, fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    if (url.includes('/search/')) return Response.json({ resources: { results: { products: [{ handle: 'wrong', title: 'Lightning Bolt Magic 2010 999' }] } } });
    return Response.json({ title: 'Lightning Bolt Magic 2010 999', type: 'MTG Single', variants: [{ id: 1, price: 1, available: true }] });
  } });
  assert.deepEqual((await prices(card)).offers, []);
  let calls = 0;
  const limited = createStorePrices({ stores, fetchImpl: async () => { calls++; return Response.json({}, { status: 429, headers: { 'Retry-After': '60' } }); } });
  await limited(card); await limited({ ...card, number: '147' }); assert.equal(calls, 1);
});

test('frontend overlaps six price lookups and keeps failure results separate from references', async () => {
  const vm = require('node:vm'), fs = require('node:fs');
  let active = 0, maximum = 0;
  const release = [];
  const context = vm.createContext({ AbortSignal, Date, URLSearchParams, fetch: async () => {
    active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => release.push(resolve)); active--;
    return Response.json({ offers: [] });
  } });
  vm.runInContext(fs.readFileSync('js/offer-model.js', 'utf8') + '\n' + fs.readFileSync('js/store-prices.js', 'utf8') + '\nglobalThis.prices = StorePrices;', context);
  const cards = Array.from({ length: 7 }, (_, index) => ({ game: 'mtg', id: String(index), name: 'Bolt', collection: { name: 'Set' }, number: String(index) }));
  const jobs = cards.map(card => context.prices.get(card));
  assert.equal(release.length, 6);
  release.splice(0).forEach(resolve => resolve());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(release.length, 1); release.shift()();
  await Promise.all(jobs); assert.equal(maximum, 6);
  assert.equal(cards[0].prices, undefined);
});

test('headline price is the lowest confirmed CAD offer in stock among selected stores', () => {
  const vm = require('node:vm'), fs = require('node:fs');
  let selected = ['a', 'b'];
  const context = vm.createContext({ getSelected: () => selected, Date, URLSearchParams });
  vm.runInContext(fs.readFileSync('js/offer-model.js', 'utf8') + '\n' + fs.readFileSync('js/store-prices.js', 'utf8') + '\nglobalThis.prices = StorePrices;', context);
  const offer = { storeId: 'a', price: 4, currency: 'CAD', available: true, url: 'https://store.example/products/one' };
  const card = { _storePriceData: { offers: [offer, { ...offer, storeId: 'b', price: 2 },
    { ...offer, price: 0.01, available: false }, { ...offer, price: 0.5, currency: 'USD' },
    { ...offer, storeId: 'unselected', price: 1 }, { ...offer, price: -1 }, { ...offer, price: 0.1, url: 'javascript:bad()' }] } };
  assert.equal(context.prices.main(card).value, 2);
  selected = ['a']; assert.equal(context.prices.main(card).value, 4);
  selected = []; assert.equal(context.prices.main(card), null);
  assert.equal(context.prices.main({ prices: { usd: '100' } }), null);
});

function pricePage() {
  const vm = require('node:vm'), fs = require('node:fs');
  const release = new Map(), scheduled = [];
  let elements = [];
  const context = vm.createContext({ AbortSignal, Date, URLSearchParams,
    document: { querySelectorAll: () => elements },
    getSelected: () => ['test'], I18N: { current: 'en', t: key => key },
    CardPrices: { format: price => price ? `CAD ${price.value}` : null },
    setTimeout: callback => scheduled.push(callback), applyFilters: () => {},
    IntersectionObserver: class { constructor() { throw new Error('Prices must load below the fold too'); } },
    fetch: async url => {
      const id = new URL(url, 'http://localhost').searchParams.get('printingId');
      await new Promise(resolve => release.set(id, resolve));
      return Response.json({ offers: [{ storeId: 'test', price: Number(id), currency: 'CAD', available: true, url: 'https://store.example/products/test' }] });
    }
  });
  vm.runInContext(fs.readFileSync('js/offer-model.js', 'utf8') + '\n' + fs.readFileSync('js/store-prices.js', 'utf8') + '\nglobalThis.prices = StorePrices;', context);
  return { prices: context.prices, release, scheduled, show(ids) {
    elements = ids.map(id => ({ dataset: { printingId: String(id) }, price: { textContent: 'pending' }, querySelector() { return this.price; } }));
    return elements;
  } };
}

test('page prices appear as each card completes while sorting waits for the batch', async () => {
  const page = pricePage(), elements = page.show([1, 2, 3]);
  const cards = [1, 2, 3].map(id => ({ game: 'mtg', id: String(id), name: 'Bolt' }));
  const done = page.prices.enrich(cards);
  assert.equal(page.release.size, 3);
  page.release.get('2')();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(elements.map(element => element.price.textContent), ['pending', 'CAD 2', 'pending']);
  assert.equal(cards[0]._storePriceData, undefined);
  assert.equal(cards[1]._storePriceData.offers[0].price, 2);
  assert.equal(page.scheduled.length, 0);
  page.release.get('3')(); page.release.get('1')();
  await done;
  assert.deepEqual(elements.map(element => element.price.textContent), ['CAD 1', 'CAD 2', 'CAD 3']);
  assert.equal(page.scheduled.length, 1);
});

test('a new page ignores stale responses and a rerender reuses pending page lookups', async () => {
  const page = pricePage(); page.show([1]);
  const old = { game: 'mtg', id: '1', name: 'Old' }, current = { game: 'mtg', id: '2', name: 'Current' };
  const first = page.prices.enrich([old]);
  const elements = page.show([2]);
  const second = page.prices.enrich([current]), rerender = page.prices.enrich([current]);
  assert.equal(page.release.size, 2);
  page.release.get('2')(); await Promise.all([second, rerender]);
  assert.equal(elements[0].price.textContent, 'CAD 2');
  page.release.get('1')(); await first;
  assert.equal(old._storePriceData, undefined);
  assert.equal(elements[0].price.textContent, 'CAD 2');
  assert.equal(page.scheduled.length, 1);
});

test('the server overlaps at most three slow searches and skips currency discovery for empty results', async () => {
  let carts = 0, active = 0, maximum = 0;
  const release = [];
  const prices = createStorePrices({ stores, fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') { carts++; return Response.json({ currency: 'CAD' }); }
    active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => release.push(resolve)); active--;
    return Response.json({ resources: { results: { products: [] } } });
  } });
  const jobs = Array.from({ length: 6 }, (_, index) => prices({ ...card, number: String(index) }));
  async function waitForThree() {
    const deadline = Date.now() + 3000;
    while (release.length < 3 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(release.length, 3);
  }
  await waitForThree();
  assert.equal(carts, 0); assert.equal(active, 3);
  release.splice(0).forEach(resolve => resolve());
  await waitForThree();
  release.splice(0).forEach(resolve => resolve());
  await Promise.all(jobs);
  assert.equal(maximum, 3);
  assert.equal(carts, 0);
});

test('Shopify predictive variants supply real decimal CAD quotes without requesting the throttled product endpoint', async () => {
  const calls = [];
  const item = { title: 'Lightning Bolt [Magic 2010] 146', type: 'MTG Single', handle: 'bolt', available: true, price_min: '1.25', price_max: '2.50', variants: [] };
  const prices = createStorePrices({ stores: [{ ...stores[0], id: '401games' }], fetchImpl: async url => {
    calls.push(url);
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    assert.ok(!url.includes('/products/'), 'No product detail request');
    const q = new URL(url).searchParams.get('q');
    const variants = q.endsWith(' NM') ? [{ id: 1, title: 'NM', price: '2.50', available: true }]
      : q.endsWith(' MP') ? [{ id: 2, title: 'MP', price: '1.25', available: false }]
        : q.endsWith(' HP') ? [{ id: 3, title: 'HP', price: '0.001', available: true }] : [];
    return Response.json({ resources: { results: { products: [{ ...item, variants }] } } });
  } });
  const result = await prices(card);
  assert.deepEqual(result.offers.map(offer => [offer.price, offer.available]), [[2.5, true], [1.25, false]]);
  assert.match(result.offers[0].url, /\?variant=1$/);
  const count = calls.length; await prices(card); assert.equal(calls.length, count);
});

test('a later predictive rate limit does not discard a price already confirmed in stock', async () => {
  const item = { title: 'Lightning Bolt [Magic 2010] 146', type: 'MTG Single', handle: 'bolt', available: true, price_min: '1.25', price_max: '2.50', variants: [] };
  const prices = createStorePrices({ stores: [{ ...stores[0], id: '401games' }], fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    const q = new URL(url).searchParams.get('q');
    if (q.endsWith(' LP')) return Response.json({}, { status: 429, headers: { 'Retry-After': '60' } });
    return Response.json({ resources: { results: { products: [{ ...item, variants: q.endsWith(' NM') ? [{ id: 1, title: 'NM', price: '2.50', available: true }] : [] }] } } });
  } });
  assert.equal((await prices(card)).offers[0].price, 2.5);
});

test('uniform-price predictive products need no condition probe and still require CAD and explicit stock', async () => {
  let calls = 0;
  const prices = createStorePrices({ stores: [{ ...stores[0], id: '401games' }], fetchImpl: async url => {
    calls++;
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    return Response.json({ resources: { results: { products: [{ title: 'Lightning Bolt [Magic 2010] 146', type: 'MTG Single', handle: 'bolt', available: true, price_min: '0.99', price_max: '0.99', variants: [] }] } } });
  } });
  const result = await prices(card);
  assert.equal(result.offers[0].price, 0.99); assert.equal(result.offers[0].available, true);
  assert.equal(calls, 2);
});

test('Silver Goblin condition searches use full names to retrieve Pokemon variants', async () => {
  const queries = [];
  const prices = createStorePrices({ stores: [{ ...stores[0], id: 'silvergoblin', games: ['pokemon'] }], fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    const q = new URL(url).searchParams.get('q'); queries.push(q);
    return Response.json({ resources: { results: { products: [{ title: 'Tangela (1) - Twilight Masquerade',
      handle: 'tangela', type: 'Pokemon Single', available: true, price_min: '0.27', price_max: '0.50',
      variants: q.endsWith('Near Mint') ? [{ id: 1, title: 'Near Mint', price: '0.27', available: true }] : []
    }] } } });
  } });
  const data = await prices({ game: 'pokemon', name: 'Tangela', set: 'Twilight Masquerade', number: '001' });
  assert.equal(data.offers[0].price, 0.27);
  assert.ok(queries[1].endsWith('Near Mint'));
});

test('Face to Face Pokemon searches use the printed provider code to retain condition-specific results', async () => {
  const queries = [];
  const prices = createStorePrices({ stores: [{ ...stores[0], id: 'facetoface', games: ['pokemon'] }], fetchImpl: async url => {
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    const q = new URL(url).searchParams.get('q'); queries.push(q);
    return Response.json({ resources: { results: { products: [{ title: 'Tangela - 001/167 - Common [sv06-001] [Non-Holo]',
      handle: 'tangela', type: 'Singles', available: true, price_min: '0.23', price_max: '0.29',
      variants: q.endsWith(' NM') ? [{ id: 1, title: 'NM', price: '0.29', available: true }] : []
    }] } } });
  } });
  const data = await prices({ game: 'pokemon', name: 'Tangela', set: 'Twilight Masquerade', setCode: 'sv06', number: '001' });
  assert.equal(queries[0], 'Tangela sv06-001');
  assert.equal(queries[1], 'Tangela sv06-001 NM');
  assert.equal(data.offers[0].price, 0.29);
});
