const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createPokemonData } = require('../server/pokemon-data');
const { createServer } = require('../server');

test('Pokemon proxy shares and caches fixed-origin downloads and rejects arbitrary paths or query fields', async () => {
  const calls = [];
  const get = createPokemonData({ interval: 0, fetchImpl: async url => {
    calls.push(url); return Response.json({ id: 'sv04.5-018', name: 'Pikachu' });
  } });
  const [a, b] = await Promise.all([get('/cards/sv04.5-018'), get('/cards/sv04.5-018')]);
  assert.deepEqual(a, b); await get('/cards/sv04.5-018');
  assert.deepEqual(calls, ['https://api.tcgdex.net/v2/en/cards/sv04.5-018']);
  for (const path of ['//evil.example/cards', '/cards/../sets', '/cards/a%2fb', '/users']) assert.throws(() => get(path), error => error.status === 400);
  assert.throws(() => get('/cards', 'url=https://evil.example'), error => error.status === 400);
  assert.equal(calls.length, 1);
});

test('Pokemon proxy retries one transient failure and respects retailer-independent API cooldown', async () => {
  let calls = 0;
  const get = createPokemonData({ interval: 0, fetchImpl: async () => ++calls === 1
    ? Response.json({}, { status: 503 }) : Response.json([]) });
  assert.deepEqual(await get('/cards', 'name=Pikachu'), []); assert.equal(calls, 2);
  let limitedCalls = 0;
  const limited = createPokemonData({ interval: 0, fetchImpl: async () => {
    limitedCalls++; return Response.json({}, { status: 429, headers: { 'Retry-After': '60' } });
  } });
  await assert.rejects(limited('/cards'), error => error.status === 429);
  await assert.rejects(limited('/sets'), error => error.status === 429);
  assert.equal(limitedCalls, 1);
});

test('same-origin Pokemon route returns card data and dotted set codes can retrieve actual store quotes', async () => {
  const server = createServer({ fetchImpl: async url => {
    if (url.startsWith('https://api.tcgdex.net/')) return Response.json({ id: 'sv04.5-018', name: 'Pikachu' });
    if (new URL(url).pathname === '/cart.js') return Response.json({ currency: 'CAD' });
    return Response.json({ resources: { results: { products: [{ title: 'Pikachu - 018/091 [sv04.5-018] [Paldean Fates]',
      handle: 'pikachu', type: 'Pokemon Single', available: true, price_min: '0.50', price_max: '0.50', variants: [] }] } } });
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const card = await fetch(`${base}/api/pokemon/cards/sv04.5-018`);
    assert.equal(card.status, 200); assert.equal((await card.json()).name, 'Pikachu');
    assert.equal((await fetch(`${base}/api/pokemon/cards?url=https://evil.example`)).status, 400);
    const params = new URLSearchParams({ game: 'pokemon', name: 'Pikachu', set: 'Paldean Fates', setCode: 'sv04.5', number: '018' });
    const result = await fetch(`${base}/api/store-price?${params}`);
    assert.equal(result.status, 200);
    const data = await result.json(); assert.ok(data.offers.length > 0); assert.equal(data.offers[0].price, 0.5);
    params.set('setCode', '../bad');
    assert.equal((await fetch(`${base}/api/store-price?${params}`)).status, 400);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
