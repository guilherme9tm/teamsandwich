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
  assert.equal(b.images.normal, '/api/yugioh/images/1.jpg');
  assert.equal(a.metadata.reportedPrice.value, '2'); assert.equal(Prices.main(a).value, 2);
  assert.equal(Prices.main(b).value, 10); assert.equal(Prices.main(a).currency, 'USD');
  assert.equal(Prices.main(Yugioh.normalize(rawYgo)).value, 100);
  assert.equal(Prices.main(Yugioh.normalize(rawYgo, { ...rawYgo.card_sets[0], set_price: '0.00' })), null);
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

test('community providers reject missing and invalid prices rather than show free cards', () => {
  for (const value of [null, '', 'unavailable', -1, 0]) {
    assert.equal(Prices.main(OnePiece.normalize(op('OP01-001', value))), null);
    assert.equal(Prices.main(Yugioh.normalize(rawYgo, { ...rawYgo.card_sets[0], set_price: value })), null);
  }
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
