const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorePrices } = require('../server/store-prices');
const { matches, matchesLink } = require('../server/store-links');
const { variantTraits } = require('../server/store-matching');
const { createCollectionLookup } = require('../server/store-collections');
const { parseInventory } = require('../server/store-inventory');

const store = { id: 'test', name: 'Shop', origin: 'https://shop.example', active: true, games: ['mtg', 'pokemon'] };
const card = { game: 'mtg', name: 'Lightning Bolt', set: 'Magic 2010', setCode: 'm10', number: '146', printingId: 'bolt-m10', rarity: 'Common' };
const searchVariant = { id: 20, title: 'Near Mint / Non-Foil', available: true, price: '1.05' };
const product = { id: 12, title: 'Lightning Bolt [146] [Magic 2010]', type: 'MTG Single', handle: 'bolt',
  price_min: '1.05', price_max: '8.00', available: true, variants: [searchVariant] };
const cad = { 'Set-Cookie': 'cart_currency=CAD; Path=/' };
const response = raw => Response.json(raw, { headers: cad });
const search = products => response({ resources: { results: { products } } });
const lookup = (detail, initial = product, options = {}) => createStorePrices({
  stores: [store], intervalMs: 0, retries: 0,
  fetchImpl: async url => url.includes('/search/') ? search([initial]) : detail instanceof Response ? detail : response(detail),
  ...options
});

test('a complete product supersedes contradictory predictive stock, deleted variants and ranges in every snapshot after reconciliation', async () => {
  const frames = [];
  const detail = { ...product, variants: [
    { ...searchVariant, available: false, price: 40 },
    { id: 24, available: true, title: 'SP / Etched Foil / English', price: 490 }
  ] };
  const prices = lookup(detail, { ...product, variants: [searchVariant, { ...searchVariant, id: 21 }] });
  const result = await prices(card, frame => frames.push(frame));
  assert.ok(frames.some(frame => frame.offers.some(offer => offer.variantId === 21 && offer.available)));
  for (const frame of [frames.at(-1), result, await prices(card)]) {
    assert.deepEqual(frame.offers.map(row => [row.variantId, row.available, row.priceCents]), [[24, true, 490], [20, false, 40]]);
    assert.deepEqual(frame.ranges, []);
    const best = frame.offers[0];
    assert.equal(best.finish, 'etched');
    assert.equal(best.condition, 'SP');
    assert.equal(best.language, 'en');
    assert.equal(best.source, 'shopify-product');
    assert.equal(best.printingId, card.printingId);
    assert.equal(best.setCode, card.setCode);
    assert.equal(best.productId, product.id);
    assert.equal(best.url, store.origin + '/products/bolt?variant=24');
  }
});

test('explicit sold-out details, even empty inventory, cannot leave an available listing or variant', async () => {
  for (const variants of [[], [{ ...searchVariant, price: 105 }], [{ ...searchVariant, price: 105, available: false }]]) {
    const result = await lookup({ ...product, available: false, variants })(card);
    assert.equal(result.offers.some(row => row.available), false);
    assert.equal(result.listings[0].available, false);
    assert.deepEqual(result.ranges, []);
  }
  const result = await lookup({ ...product, variants: [{ ...searchVariant, available: false, price: 105 }] })(card);
  assert.equal(result.listings[0].available, false, 'the complete list overrides a stale aggregate flag');
});

test('a malformed, missing, rate-limited or unrelated detail preserves confirmed search rows and signals partial verification', async () => {
  for (const detail of [{ ...product, variants: null }, { ...product, variants: [], available: true }, { ...product, id: 13 }, { ...product, title: 'Lightning Bolt [147] [Magic 2010]' },
    new Response('unavailable', { status: 503 }), new Response('', { status: 429 }),
    new Response('<not json>', { headers: { 'Content-Type': 'application/json' } })]) {
    const result = await lookup(detail, { ...product, variants: [searchVariant, { id: 22, price: '0.01' }] })(card);
    assert.equal(result.partial, true);
    assert.deepEqual(result.unavailable, [store.id]);
    assert.deepEqual(result.offers.map(offer => [offer.variantId, offer.priceCents, offer.source]), [[20, 105, 'shopify-search']]);
  }
});

test('unrelated products remain in the ledger when one complete product loses all variants', async () => {
  const other = { ...product, id: 13, handle: 'other', variants: [{ ...searchVariant, id: 25 }] };
  const prices = lookup(null, product, { fetchImpl: async url => {
    if (url.includes('/search/')) return search([product, other, other]);
    if (url.endsWith('/bolt.js')) return response({ ...product, variants: [], available: false });
    return response({ ...other, variants: Array(2).fill({ ...other.variants[0], price: 110 }) });
  } });
  const result = await prices(card);
  assert.equal(result.listings.length, 2);
  assert.deepEqual(result.offers.map(row => row.variantId), [25]);
});

test('search decimals and Ajax product cents use source units, without coercion, zero or magnitude heuristics', async () => {
  const malformed = [null, '', '   ', false, true, 0, -1, [], {}, '1e3', '1.050', '100,50', 1.005];
  const rows = malformed.map((price, i) => ({ id: i + 1, title: 'NM', price, available: true }));
  const initial = { ...product, variants: [...rows, { ...searchVariant, price: 1200 }] };
  const detail = { ...product, variants: [...rows, { id: 77, price: '1200', available: true }, { ...searchVariant, price: 1200 }] };
  const frames = [];
  const result = await lookup(detail, initial)(card, frame => frames.push(frame));
  assert.deepEqual(frames.find(frame => frame.offers.length).offers.map(row => row.priceCents), [120000]);
  assert.deepEqual(result.offers.map(row => row.priceCents), [1200]);
  assert.equal(result.offers[0].price, 12);
  assert.equal(result.partial, true);
});

test('reused search and product responses retain original timestamps, even when another printing ID misses the aggregate cache', async () => {
  let time = 10000, calls = 0;
  const prices = lookup(null, product, { now: () => time, ttl: { offer: 1000, empty: 900 }, fetchImpl: async url => {
    calls++;
    return url.includes('/search/') ? search([product]) : response({ ...product, variants: [{ ...searchVariant, price: 125 }] });
  } });
  const first = await prices(card);
  time += 800;
  const replay = await prices({ ...card, printingId: 'provider-alias' });
  for (const row of [first, replay, ...replay.offers, ...replay.listings]) assert.equal(Date.parse(row.checkedAt), 10000);
  assert.equal(calls, 2);
  time += 201;
  const fresh = await prices({ ...card, printingId: 'provider-alias' });
  assert.equal(calls, 4);
  assert.equal(Date.parse(fresh.offers[0].checkedAt), time);
});

test('a response at the Shopify 250-variant boundary cannot prove that an absent variant was removed', async () => {
  const variants = Array.from({ length: 250 }, (_, i) => ({ id: 500 + i, price: 115, available: false }));
  const result = await lookup({ ...product, variants })(card);
  assert.equal(result.partial, true);
  assert.equal(result.offers.find(offer => offer.variantId === 20).available, true);
});

test('discovery excludes conflicting identities even if a set-only fallback could otherwise match', () => {
  const unnumbered = { ...product, title: 'Lightning Bolt [Magic 2010]' };
  assert.equal(matches({ ...unnumbered, tags: ['146', '2010'] }, card), false);
  assert.equal(matches({ ...unnumbered, tags: ['Number_0146'] }, card), true);
  for (const bad of [
    { type: 'Pokémon Singles' }, { game: 'onepiece' }, { vendor: 'Yu-Gi-Oh!' },
    { tags: ['Brand_Pokémon'] }, { tags: ['Number_145'] }, { tags: ['Collector Number: 147'] },
    { tags: ['Number_146', 'Number_001'] }, { printingId: 'wrong' }, { rarity: 'Mythic' },
    { collector_number: '147' }, { setCode: 'm11' }
  ]) {
    assert.equal(matchesLink({ ...unnumbered, ...bad }, card), false, JSON.stringify(bad));
    assert.equal(matchesLink({ ...product, ...bad }, card), false, JSON.stringify(bad));
  }
  assert.equal(matchesLink({ ...product, title: 'Lightning Bolt [146] [147] [Magic 2010]' }, card), false);
  assert.equal(matchesLink({ ...product, title: 'Lightning Bolt [146] [Magic 2011]' }, card), false);
  assert.equal(matchesLink({ ...product, title: 'Lightning Bolt [146] (Alternate Art) [Magic 2010]' }, card), false);
  assert.equal(matchesLink({ ...product, title: 'Lightning Bolt [146] [Magic 2010] (Foil)' }, { ...card, finish: 'normal' }), false);
  const pikachu = { game: 'pokemon', name: 'Pikachu', number: '025', set: '151', setCode: 'sv03.5' };
  assert.equal(matchesLink({ title: 'Pikachu (025/165) (Cosmos Holo) (Costco Exclusive) [Scarlet & Violet 151]' }, pikachu), false);
  assert.equal(matchesLink({ title: 'Pikachu (025/165) (Holoiday Calendar) [Scarlet & Violet 151]' }, pikachu), false);
  assert.equal(matchesLink({ title: 'Pikachu - 025/165 [SV035 - 026/165]' }, pikachu), false);
});

test('condition, finish, edition, artwork and language remain distinct traits, including seller variants', async () => {
  for (const [title, condition] of [['Near Mint', 'NM'], ['Lightly Played', 'LP'], ['Slightly Played', 'SP'],
    ['Moderately Played', 'MP'], ['Heavily Played', 'HP'], ['Damaged', 'DMG']]) {
    assert.equal(variantTraits(product, { title }, card).condition, condition);
  }
  for (const [title, finish] of [['Non-Foil', 'normal'], ['Foil', 'foil'], ['Foil Etched', 'etched'], ['Holofoil', 'holo'],
    ['Reverse Holofoil', 'reverse-holo']]) assert.equal(variantTraits(product, { title }, card).finish, finish);
  for (const [title, edition] of [['1st Edition', 'first'], ['Unlimited', 'unlimited'], ['Promotional', 'promo']]) {
    assert.equal(variantTraits(product, { title }, { ...card, edition }).edition, edition);
  }
  const variants = ['NM / Foil', 'DMG / Non-Foil', 'NM / Non-Foil', 'NM / Non-Foil / Japanese', 'NM / Non-Foil / Alternate Art']
    .map((title, i) => ({ id: i + 1, title, available: true, price: 10 + i }));
  const prices = lookup({ ...product, variants });
  const filtered = await prices({ ...card, condition: 'NM', finish: 'normal' });
  assert.deepEqual(filtered.offers.map(offer => offer.variantId), [3]);
  assert.deepEqual((await prices(card)).offers.map(offer => offer.variantId), [1, 2, 3]);
  for (const [label, art] of [['Alternate Art', 'alternate'], ['Parallel', 'parallel'], ['Manga Rare', 'manga']]) {
    const onepiece = { game: 'onepiece', name: 'Zoro (' + label + ')', number: 'OP01-001' };
    const title = 'Zoro (' + label + ') (OP01-001)';
    assert.equal(matches({ title }, onepiece), true);
    assert.equal(variantTraits({ title }, {}, onepiece).art, art);
    assert.equal(matches({ title }, { ...onepiece, name: 'Zoro' }), false);
  }
});

test('collection lookups reject a different SKU per variant, preserve the page clock and isolate subscriber cancellation', async () => {
  const lookup = createCollectionLookup(() => 30000);
  const item = { ...product, title: 'Lightning Bolt (M10)', vendor: card.set, product_type: 'Magic Singles',
    variants: [{ ...searchVariant, sku: 'MTGN-110-M10-146' }, { ...searchVariant, id: 22, sku: 'MTGN-110-M10-147SP' }] };
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const page = async (path, signal) => {
    await pending;
    signal.throwIfAborted();
    return { products: [item], checkedAt: new Date(20000).toISOString() };
  };
  const controller = new AbortController();
  const first = lookup({ id: '401games' }, card, page, controller.signal);
  const second = lookup({ id: '401games' }, card, page);
  controller.abort();
  release();
  await assert.rejects(first, { name: 'AbortError' });
  const verified = await second;
  assert.deepEqual(verified[0].variants.map(row => row.id), [20]);
  assert.equal(Date.parse(verified[0].checkedAt), 20000);
});

test('malformed envelopes and conflicting currency metadata cannot supply a quote', () => {
  for (const raw of [null, true, {}, { resources: { results: { products: {} } } }]) {
    assert.throws(() => parseInventory('/search/suggest.json', raw, 'CAD', new Date().toISOString()), /invalidResponse/);
  }
  assert.throws(() => parseInventory('/products/bolt.js', { ...product, currency: 'USD' }, 'CAD', new Date().toISOString()), /currencyUnavailable/);
});

test('a newer search cannot be overwritten by a stale Ajax product cached for another selection', async () => {
  let time = 10000, details = 0;
  const prices = lookup(null, product, { now: () => time, fetchImpl: async url => {
    const available = time === 10000;
    if (url.includes('/search/')) return search([{ ...product, variants: [{ ...searchVariant, available }] }]);
    details++;
    return response({ ...product, variants: [{ ...searchVariant, price: 105, available }] });
  } });
  assert.equal((await prices(card)).offers[0].available, true);
  time += 61000;
  const refreshed = await prices({ ...card, condition: 'NM' });
  assert.equal(details, 2);
  assert.equal(refreshed.offers[0].available, false);
  assert.equal(Date.parse(refreshed.offers[0].checkedAt), time);
});

test('conflicting One Piece and Yu-Gi-Oh! title codes override otherwise matching tags', () => {
  for (const [game, name, type, number, other] of [
    ['onepiece', 'Zoro', 'One Piece Single', 'OP01-001', 'OP01-002'],
    ['yugioh', 'Dark Magician', 'Yu-Gi-Oh! Single', 'LOB-EN001', 'LOB-EN002']
  ]) {
    const candidate = { type, tags: [number], title: name + ' (' + number + ')' };
    assert.equal(matches(candidate, { game, name, number }), true);
    assert.equal(matchesLink({ ...candidate, title: name + ' (' + other + ')' }, { game, name, number }), false);
  }
});
