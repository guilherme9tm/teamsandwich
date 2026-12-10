const test = require('node:test');
const assert = require('node:assert/strict');
global.CardData = require('../js/card-data.js');
const PokemonCards = require('../js/pokemon-provider.js');
const prices = require('../js/prices.js');
test('Pokémon provider uses its own paginated source and excludes Pocket sets', async () => {
  const requests = [];
  const provider = PokemonCards.createProvider({ fetchImpl: async url => {
    requests.push(url);
    if (url.includes('/series/')) return Response.json({ sets: [{ id: 'A1' }] });
    return Response.json([{ id: 'A1-001', name: 'Pocket' }, { id: 'sv06-001', name: 'Tangela' }]);
  } });
  const result = await provider.search({ query: 'Tangela', set: 'sv06', page: 2, category: 'Pokemon' });
  assert.deepEqual(result.cards.map(card => card.id), ['sv06-001']);
  const url = new URL(requests[1]); assert.equal(url.searchParams.get('pagination:page'), '2'); assert.equal(url.searchParams.get('pagination:itemsPerPage'), '30'); assert.equal(url.searchParams.get('category'), 'eq:Pokemon');
  assert.ok(requests.every(url => url.startsWith('https://api.tcgdex.net/')));
  assert.equal(url.searchParams.get('set.id'), 'eq:sv06');
  await assert.rejects(provider.get('A1-001'), error => error.status === 404);
});
test('Pokémon prices are associated with reported finish and currency only', () => {
  const card = PokemonCards.normalize({ id: 'set-1', name: 'Example', variants_detailed: [
    { type: 'normal', variantId: 'normal-id', thirdParty: { tcgplayer: 1 }, pricing: { tcgplayer: { unit: 'USD', normal: { productId: 1, marketPrice: 1.25 } } } },
    { type: 'reverse', variantId: 'reverse-id', thirdParty: { tcgplayer: 1 }, pricing: { tcgplayer: { unit: 'USD', 'reverse-holofoil': { productId: 1, marketPrice: 4 } } } }
  ] });
  assert.equal(prices.main(card).value, 1.25); assert.equal(prices.entries(card)[1].variant, 'reverse'); assert.equal(prices.entries(card)[1].printingId, 'set-1');
  assert.deepEqual(prices.entries(PokemonCards.normalize({ id: 'set-2', name: 'Legacy mapping', pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 99 } } } })), []);
});
test('external set codes and collector number padding resolve exact Pokémon printings', async () => {
  const provider = PokemonCards.createProvider({ fetchImpl: async url => {
    if (url.includes('/series/')) return Response.json({ sets: [] });
    if (url.includes('/sets?')) return Response.json([{ id: 'sv06' }]);
    if (url.endsWith('/sets/sv06')) return Response.json({ cards: [{ id: 'sv06-001', localId: '001', name: 'Tangela' }] });
    if (url.endsWith('/cards/sv06-001')) return Response.json({ id: 'sv06-001', name: 'Tangela', localId: '001' });
    throw new Error('unexpected endpoint');
  } });
  const result = await provider.collection([{ name: 'Tangela', set: 'TWM', number: '1' }, { name: 'Different card', set: 'TWM', number: '1' }]);
  assert.equal(result[0].id, 'sv06-001'); assert.equal(result[1], null);
});
test('game selection remains exclusive and Magic stays the default', () => {
  assert.equal(CardData.game, 'mtg'); CardData.selectGame('pokemon'); assert.equal(CardData.provider().id, 'pokemon');
  CardData.selectGame('mtg'); assert.equal(CardData.provider().id, 'mtg');
});

test('Pocket directory is shared across parallel collection workers and output keeps input order', async () => {
  let seriesCalls = 0;
  const provider = PokemonCards.createProvider({ fetchImpl: async url => {
    if (url.includes('/series/')) { seriesCalls++; return Response.json({ sets: [] }); }
    if (url.includes('/cards?')) { const name = new URL(url).searchParams.get('name').replace('eq:', ''); return Response.json([{ id: `set-${name}`, name }]); }
    const id = url.split('/').at(-1); return Response.json({ id, name: id.slice(4), category: 'Pokemon' });
  } });
  const result = await provider.collection([{ name: 'One' }, { name: 'Two' }, { name: 'Three' }]);
  assert.deepEqual(result.map(card => card.name), ['One', 'Two', 'Three']);
  await provider.search({ query: 'Four' }); assert.equal(seriesCalls, 1);
});

test('Pokemon search resolves set names before retailer lookups and retains a same-card low-resolution fallback', async () => {
  let directories = 0, details = 0;
  const provider = PokemonCards.createProvider({ fetchImpl: async url => {
    if (url.includes('/series/')) return Response.json({ sets: [] });
    if (url.includes('/sets?')) { directories++; return Response.json([{ id: 'sv06', name: 'Twilight Masquerade' }]); }
    if (url.includes('/cards?')) return Response.json([{ id: 'sv06-001', localId: '001', name: 'Tangela', image: 'https://assets.tcgdex.net/en/sv/sv06/001' }]);
    details++; throw new Error('Search must not download individual cards to identify their set');
  } });
  const { cards } = await provider.search({ query: 'Tangela' });
  await provider.search({ query: 'Tangela', page: 2 });
  assert.deepEqual(cards[0].collection, { id: 'sv06', name: 'Twilight Masquerade' });
  assert.equal(cards[0].images.fallback, 'https://assets.tcgdex.net/en/sv/sv06/001/low.webp');
  assert.equal(directories, 1); assert.equal(details, 0);
});
