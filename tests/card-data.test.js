const test = require('node:test');
const assert = require('node:assert/strict');
const CardData = require('../js/card-data.js');
const CardPrices = require('../js/prices.js');

const card = { id: 'printing-a', name: 'Example', set: 'one', set_name: 'First', collector_number: '1', prices: { usd: '0.00', usd_foil: '3.50', eur: '2.00' } };
test('Scryfall shares concurrent requests, caches and expires entries', async () => {
  let requests = 0; let clock = 100;
  const client = CardData.createClient({ interval: 0, now: () => clock, fetchImpl: async () => { requests++; return Response.json(card); } });
  await Promise.all([client.request('/cards/printing-a', { ttl: 10 }), client.request('/cards/printing-a', { ttl: 10 })]);
  await client.request('/cards/printing-a'); assert.equal(requests, 1);
  clock = 111; await client.request('/cards/printing-a'); assert.equal(requests, 2);
});
test('a cancelled subscriber does not cancel other subscribers', async () => {
  const controller = new AbortController();
  const client = CardData.createClient({ interval: 0, fetchImpl: async () => { await new Promise(resolve => setTimeout(resolve, 10)); return Response.json(card); } });
  const cancelled = client.request('/cards/printing-a', { signal: controller.signal });
  const shared = client.request('/cards/printing-a'); controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' }); assert.equal((await shared).id, card.id);
});
test('errors and rate limits stay actionable; malformed lists are rejected', async () => {
  const limited = CardData.createClient({ fetchImpl: async () => new Response('', { status: 429, headers: { 'Retry-After': '60' } }) });
  await assert.rejects(limited.request('/cards/a'), error => error.code === 'rateLimited' && error.retryAfter === 60);
  const malformed = CardData.createClient({ fetchImpl: async () => Response.json({ data: [null] }) });
  await assert.rejects(malformed.request('/cards/search?q=test'), error => error.code === 'invalidResponse');
});
test('automatic catalog queries are bounded to the first remote page', async () => {
  let requestPath;
  const provider = CardData.createMtgProvider({ request: async request => { requestPath = request; return { data: [card], total_cards: 300, has_more: true }; } });
  const result = await provider.search(); assert.equal(result.cards.length, 1); assert.equal(result.nextPage, 2);
  const params = new URLSearchParams(requestPath.split('?')[1]); assert.equal(params.get('page'), '1'); assert.equal(params.get('q'), 'game:paper');
  assert.equal(params.get('order'), 'name'); assert.equal(params.get('dir'), 'asc');
});

test('Scryfall retries one transient failure and keeps shared requests deduplicated', async () => {
  for (const failure of ['network', 'server']) {
    let calls = 0;
    const client = CardData.createClient({ interval: 0, fetchImpl: async () => {
      calls++;
      if (calls === 1) { if (failure === 'network') throw new TypeError('fetch failed'); return new Response('', { status: 503 }); }
      return Response.json(card);
    } });
    const results = await Promise.all([client.request('/cards/printing-a'), client.request('/cards/printing-a')]);
    assert.equal(results[0].id, card.id); assert.equal(calls, 2);
  }
});
test('prices retain exact printing, variant, currency, zero and missing values', () => {
  const normalized = CardData.normalizeMtg(card); const values = CardPrices.entries(normalized);
  assert.equal(CardPrices.main(normalized).value, 0); assert.equal(values.find(price => price.variant === 'foil').value, 3.5);
  assert.ok(values.every(price => price.printingId === 'printing-a'));
  const noRegular = CardData.normalizeMtg({ ...card, id: 'printing-b', prices: { usd: null, usd_foil: '9.00' } });
  assert.equal(CardPrices.main(noRegular), null); assert.equal(CardPrices.entries(noRegular)[0].printingId, 'printing-b');
  assert.equal(CardPrices.format(values[0]), null, 'even explicit USD zero requires an exchange rate to display CAD');
  assert.deepEqual(CardPrices.entries({ id: 'selected', metadata: { priceRecords: [{ printingId: 'other', value: 20, currency: 'USD' }] } }), []);
});
test('collection matches missing cards by printing identifier rather than response position', async () => {
  const provider = CardData.createMtgProvider({ request: async () => ({ data: [card] }) });
  const results = await provider.collection([{ name: 'Missing' }, { name: 'Example', set: 'one', number: '1' }]);
  assert.equal(results[0], null); assert.equal(results[1].id, card.id);
});
test('only registered providers can be selected', () => {
  CardData.selectGame('mtg'); assert.equal(CardData.game, 'mtg');
  assert.throws(() => CardData.selectGame('unsupported')); assert.equal(CardData.game, 'mtg');
});


test('name normalization preserves original card display names and marks fuzzy matches', async () => {
  const CardData = require('../js/card-data.js');
  assert.equal(CardData.normalizeQuery('  Éowyn  //  Shieldmaiden  '), 'Eowyn // Shieldmaiden');
  const paths = [];
  const provider = CardData.createMtgProvider({ request: async path => {
    paths.push(path);
    if (path.includes('exact=')) throw new CardData.DataError('cardNotFoundTitle', 404);
    return { id: 'eowyn', name: 'Éowyn, Shieldmaiden' };
  } });
  const card = await provider.named('  Éowyn // back ');
  assert.match(paths[0], /exact=Eowyn$/); assert.match(paths[1], /fuzzy=Eowyn$/);
  assert.equal(card.name, 'Éowyn, Shieldmaiden'); assert.equal(card.metadata.fuzzyMatch, true);
});

test('Magic remote filters use the same stable source order for both local CAD sort directions', async () => {
  const CardData = require('../js/card-data.js'); let url;
  const provider = CardData.createMtgProvider({ request: async path => { url = new URL(path, 'https://api.scryfall.com'); return { data: [], total_cards: 0 }; } });
  await provider.search({ query: 'dragon', filters: { rarity: ['rare', 'mythic'], color: ['R', 'M'], type: ['Creature'] }, sort: 'price-asc' });
  assert.match(url.searchParams.get('q'), /r:rare or r:mythic/);
  assert.match(url.searchParams.get('q'), /c:r or c:m/); assert.match(url.searchParams.get('q'), /t:creature/);
  assert.equal(url.searchParams.get('dir'), 'asc'); assert.equal(url.searchParams.get('order'), 'name');
  const ascending = url.href;
  await provider.search({ query: 'dragon', filters: { rarity: ['rare', 'mythic'], color: ['R', 'M'], type: ['Creature'] }, sort: 'price-desc' });
  assert.equal(url.href, ascending);
});
