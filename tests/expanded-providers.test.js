const test = require('node:test');
const assert = require('node:assert/strict');
global.CardData = require('../js/card-data');
global.ProviderClient = require('../js/provider-client');
const Yugioh = require('../js/yugioh-provider');
const OnePiece = require('../js/onepiece-provider');
const Prices = require('../js/prices');
const rawYgo = { id: 1, name: 'Dark Magician', card_images: [{ id: 1, image_url: 'https://images.ygoprodeck.com/1.jpg' }], card_prices: [{ tcgplayer_price: '100' }], card_sets: [
  { set_name: 'Set A', set_code: 'A-001', set_rarity: 'Rare', set_price: '2' },
  { set_name: 'Set A', set_code: 'A-001', set_rarity: 'Ultra Rare', set_price: '10' }
] };
const op = (image, price) => ({ card_set_id: 'OP01-001', card_image_id: image, card_name: `Zoro${image.endsWith('p1') ? ' (Parallel)' : ''}`, set_id: 'OP-01', set_name: 'Romance Dawn', market_price: price, rarity: 'L', card_image: `https://optcgapi.com/media/static/${image}.jpg` });
test('Yu-Gi-Oh printings expose their own prices and representative images without borrowing card-level prices', async () => {
  const a = Yugioh.normalize(rawYgo, rawYgo.card_sets[0], { 1: 'assets/images/yugioh/1.jpg' });
  const b = Yugioh.normalize(rawYgo, rawYgo.card_sets[1]);
  assert.notEqual(a.id, b.id); assert.equal(a.rarity, 'Rare'); assert.equal(a.images.normal, 'assets/images/yugioh/1.jpg');
  assert.equal(a.images.fallback, '/api/yugioh/images/1.jpg');
  assert.equal(b.images.normal, '/api/yugioh/images/1.jpg');
  assert.equal(a.metadata.reportedPrice.value, '2'); assert.equal(Prices.main(a).value, 2);
  assert.equal(Prices.main(b).value, 10); assert.equal(Prices.main(a).currency, 'USD');
  assert.equal(Prices.main(Yugioh.normalize(rawYgo)).value, 100);
  const fallback = Yugioh.normalize(rawYgo, { ...rawYgo.card_sets[0], set_price: '0.00' });
  assert.equal(Prices.main(fallback).value, 100);
  assert.equal(Prices.main(fallback).generalReference, true);
  assert.equal(fallback.metadata.priceScope, 'card');
  assert.equal(Prices.main(a).generalReference, false);
  const provider = Yugioh.createProvider({ interval: 0, fetchImpl: async url => url === 'data/yugioh-images.json' ? Response.json({ 1: 'assets/images/yugioh/1.jpg' }) : Response.json({ data: [rawYgo] }) });
  assert.equal((await provider.get(a.id)).rarity, 'Rare');
  assert.deepEqual((await provider.collection([{ name: 'Dark Magician', set: 'Set A', number: 'A-001' }]))[0], null);
  const card = await provider.named('Dark Magician'); assert.equal(card.images.normal, 'assets/images/yugioh/1.jpg');
  const arts = await provider.arts(card); assert.equal(arts.cards.length, 2);
  assert.equal(arts.cards[0].images.normal, 'assets/images/yugioh/1.jpg');
});
test('One Piece keeps parallel variants distinct and paginates actual API rows', async () => {
  const provider = OnePiece.createProvider({ interval: 0, fetchImpl: async () => Response.json([op('OP01-001', 1), op('OP01-001_p1', 100)]) });
  const first = await provider.search({ set: 'OP-01', perPage: 1 });
  const second = await provider.search({ set: 'OP-01', perPage: 1, page: 2 });
  assert.equal(first.total, 2); assert.equal(first.nextPage, 2); assert.equal(second.nextPage, null);
  assert.notEqual(first.cards[0].id, second.cards[0].id);
  assert.equal((await provider.get(second.cards[0].id)).metadata.reportedPrice.market, 100);
  assert.equal(Prices.main(first.cards[0]).value, 1);
  assert.equal(Prices.main(second.cards[0]).value, 100);
  assert.equal(Prices.main(second.cards[0]).currency, 'USD');
  await Prices.loadRates(async () => Response.json({ observations: [{ d: new Date().toISOString().slice(0, 10), FXUSDCAD: { v: '1.4' }, FXEURCAD: { v: '1.5' } }] }));
  assert.equal(Prices.toCAD(Prices.main(second.cards[0])).value, 140);
  assert.match(Prices.format(Prices.main(first.cards[0])), /1\.40/);
});

test('One Piece accepts source image URL forms and falls back to the exact official artwork only', () => {
  for (const url of ['/media/static/Card_Images/OP01-001.jpg', 'http://www.optcgapi.com/media/static/Card_Images/OP01-001.jpg']) {
    const card = OnePiece.normalize({ ...op('OP01-001', 2), card_image: url });
    assert.match(card.images.normal, /^https:\/\/(?:www\.)?optcgapi.com\/media\//);
    assert.equal(card.images.fallback, 'https://en.onepiece-cardgame.com/images/cardlist/card/OP01-001.png');
  }
  const parallel = OnePiece.normalize({ ...op('OP01-001_p1', 100), card_image: null });
  assert.equal(parallel.images.normal, 'https://en.onepiece-cardgame.com/images/cardlist/card/OP01-001_p1.png');
  assert.deepEqual(OnePiece.normalize({ ...op('OP01-001', 2), card_image: null }, 'promos').images, {});
  assert.equal(OnePiece.normalize({ ...op('OP01-001', 2), card_image: 'https://evil.example/media/card.jpg' }).images.normal, 'https://en.onepiece-cardgame.com/images/cardlist/card/OP01-001.png');
});

test('One Piece collection artwork is local and promos use the working bulk endpoint', async () => {
  const calls = [];
  const provider = OnePiece.createProvider({ interval: 0, fetchImpl: async url => {
    calls.push(url);
    if (url === 'data/onepiece-set-images.json') return Response.json({ 'OP-01': { image: 'assets/images/onepiece/sets/OP-01.png' } });
    if (url.endsWith('/allSets/')) return Response.json([{ set_id: 'OP-01', set_name: 'Romance Dawn' }]);
    if (url.endsWith('/allDecks/')) return Response.json([]);
    return Response.json([op('OP01-001', 2)]);
  } });
  const sets = await provider.sets();
  assert.equal(sets[0].icon_svg_uri, 'assets/images/onepiece/sets/OP-01.png');
  assert.equal(sets.find(set => set.code === 'family:promos').icon_svg_uri, 'assets/images/onepiece/logo.png');
  const promos = await provider.search({ set: 'family:promos' });
  assert.equal(promos.cards.length, 1);
  assert.ok(calls.some(url => url.endsWith('/allPromos/')));
  assert.ok(!calls.some(url => url.endsWith('/allPromoCards/')));
});

test('community providers reject missing and invalid prices rather than show free cards', () => {
  for (const value of [null, '', 'unavailable', -1, 0]) {
    assert.equal(Prices.main(OnePiece.normalize(op('OP01-001', value))), null);
    assert.equal(Prices.main(Yugioh.normalize({ ...rawYgo, card_prices: [] }, { ...rawYgo.card_sets[0], set_price: value })), null);
  }
});

test('Yu-Gi-Oh collection images use source set artwork through the local cache route', async () => {
  const provider = Yugioh.createProvider({ interval: 0, fetchImpl: async () => Response.json([
    { set_name: 'Starter Deck: Yugi', set_code: 'SDY', set_image: 'https://images.ygoprodeck.com/images/sets/SDY.jpg' },
    { set_name: 'Missing image', set_code: 'NONE' },
    { set_name: 'Untrusted image', set_code: 'BAD', set_image: 'https://example.com/BAD.jpg' }
  ]) });
  const sets = await provider.sets();
  assert.equal(sets[0].icon_svg_uri, '/api/yugioh/sets/SDY.jpg');
  assert.equal(sets[0].code, 'Starter Deck: Yugi');
  assert.equal(sets[0].symbol_code, 'SDY');
  assert.equal(sets[1].icon_svg_uri, null); assert.equal(sets[2].icon_svg_uri, null);
});
test('community transport shares requests, respects cancellation and does not retry 429 before cooldown', async () => {
  let calls = 0;
  const client = ProviderClient.create('https://example.com', { interval: 0, fetchImpl: async () => { calls++; return Response.json({}, { status: 429, headers: { 'Retry-After': '30' } }); } });
  await assert.rejects(client.request('/one'), error => error.status === 429);
  await assert.rejects(client.request('/two'), error => error.status === 429);
  assert.equal(calls, 1);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(client.request('/three', { signal: controller.signal }), error => error.name === 'AbortError');
});

test('community transport recovers from a temporary network or server failure with one retry', async () => {
  for (const failure of ['network', 'server']) {
    let calls = 0;
    const client = ProviderClient.create('https://example.com', { interval: 0, fetchImpl: async () => {
      calls++;
      if (calls === 1) { if (failure === 'network') throw new TypeError('fetch failed'); return new Response('', { status: 502 }); }
      return Response.json({ data: ['recovered'] });
    } });
    assert.deepEqual(await client.request('/cards'), { data: ['recovered'] }); assert.equal(calls, 2);
  }
});

test('One Piece search retains found cards when an unrelated category is unavailable', async () => {
  const provider = OnePiece.createProvider({ interval: 0, fetchImpl: async url => {
    if (url === 'data/onepiece-set-images.json') return Response.json({});
    if (url.includes('/sets/filtered/')) return Response.json([op('OP01-001', 2)]);
    if (url.includes('/promos/filtered/')) return new Response('', { status: 503 });
    return Response.json([]);
  } });
  const result = await provider.search({ query: 'Zoro' });
  assert.equal(result.cards.length, 1); assert.equal(result.partial, true); assert.equal(result.total, null);
  const unavailable = OnePiece.createProvider({ interval: 0, fetchImpl: async url => url === 'data/onepiece-set-images.json' ? Response.json({}) : new Response('', { status: 503 }) });
  await assert.rejects(unavailable.search({ set: 'OP-01' }), error => error.code === 'sourceUnavailable');
});
