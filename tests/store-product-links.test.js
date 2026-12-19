const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createStoreLinks, matches } = require('../server/store-links');
const { createServer } = require('../server');
const card = { game: 'yugioh', name: 'Cyber Dragon', set: 'Battles of Legend', number: 'BLC1-EN021', rarity: 'Ultra Rare' };
const product = { title: 'Cyber Dragon - BLC1-EN021 - Ultra Rare', url: '/products/cyber-dragon-blc1-en021?tracking=1' };

test('Yu-Gi-Oh matches complete names with internal dashes and parentheses without accepting another card', () => {
  const card = { game: 'yugioh', name: 'Black Luster Soldier - Envoy of the Beginning', number: 'IOC-025', rarity: 'Ultra Rare' };
  assert.equal(matches({ title: `${card.name} - IOC-025 - Ultra Rare` }, card), true);
  assert.equal(matches({ title: `${card.name} [IOC-025] [Ultra Rare]` }, card), true);
  assert.equal(matches({ title: `${card.name} Reborn - IOC-025 - Ultra Rare` }, card), false);
  assert.equal(matches({ title: 'Dark Magician (Arkana) - YGLD-ENB02 - Ultra Rare' }, { ...card, name: 'Dark Magician (Arkana)', number: 'YGLD-ENB02' }), true);
});

test('Pokemon provider printing codes establish the exact set when the retailer title omits its name', () => {
  const card = { game: 'pokemon', name: 'Tangela', set: 'Twilight Masquerade', setCode: 'sv06', number: '001' };
  assert.equal(matches({ title: 'Tangela - 001/167 - Common [sv06-001] [Non-Holo]' }, card), true);
  assert.equal(matches({ title: 'Tangela - 001/167 - Common [other-001] [Non-Holo]' }, card), false);
  assert.equal(matches({ title: 'Tangela - 002/167 - Common [sv06-002] [Non-Holo]' }, card), false);
  assert.equal(matches({ title: 'Tangela - 001/167 - Common [sv06-001] [Non-Holo]' }, { ...card, setCode: '' }), false);
});

test('store links resolve exact products independently of price, stock and currency and cache requests', async () => {
  let calls = 0;
  const resolve = createStoreLinks({ fetchImpl: async () => { calls++; return Response.json({ resources: { results: { products: [product] } } }); } });
  const results = await Promise.all([resolve('401games', card), resolve('401games', card)]);
  assert.equal(results[0].direct, true);
  assert.equal(results[0].url, 'https://store.401games.ca/products/cyber-dragon-blc1-en021');
  await resolve('401games', card); assert.equal(calls, 1);
});

test('store links reject another card, printing, rarity and external URL', async () => {
  for (const products of [
    [{ ...product, title: 'Cyber Dragon Core - BLC1-EN021 - Ultra Rare' }],
    [{ ...product, title: 'Cyber Dragon - BLC1-EN022 - Ultra Rare' }],
    [{ ...product, title: 'Cyber Dragon - BLC1-EN021 - Secret Rare' }],
    [{ ...product, url: 'https://evil.example/products/one' }],
    [{ ...product, url: '//evil.example/products/one' }]
  ]) {
    const resolve = createStoreLinks({ fetchImpl: async () => Response.json({ resources: { results: { products } } }) });
    const result = await resolve('401games', card);
    assert.equal(result.direct, false); assert.equal(result.url, null);
  }
});

test('HTML storefront links are read without executing scripts and source failures never open search', async () => {
  const resolve = createStoreLinks({ fetchImpl: async () => new Response('<a href="/products/cyber-dragon-blc1"><img alt="Cyber Dragon - BLC1-EN021 - Ultra Rare"></a>', { headers: { 'Content-Type': 'text/html' } }) });
  assert.equal((await resolve('omggames', card)).url, 'https://www.omggames.ca/products/cyber-dragon-blc1');
  const failed = createStoreLinks({ fetchImpl: async () => new Response('', { status: 429 }) });
  assert.deepEqual(await failed('401games', card), { direct: false, url: null });
  await assert.rejects(failed('https://evil.example', card), error => error.status === 400);
});

test('product discovery includes name and set so repeated numbers do not crowd out the card', async () => {
  const card = { game: 'mtg', name: 'Lightning Bolt', set: 'Magic 2010', number: '146' };
  const resolve = createStoreLinks({ fetchImpl: async url => {
    assert.equal(new URL(url).searchParams.get('q'), 'Lightning Bolt Magic 2010 146');
    return Response.json({ resources: { results: { products: [
      { title: 'Lightning Bolt [146] [Magic 2010]', handle: 'lightning-bolt-m10' }
    ] } } });
  } });
  assert.deepEqual(await resolve('401games', card), { direct: true, url: 'https://store.401games.ca/products/lightning-bolt-m10' });
});

test('Pokemon product discovery uses the provider set code at Face to Face', async () => {
  const card = { game: 'pokemon', name: 'Tangela', set: 'Twilight Masquerade', setCode: 'sv06', number: '001' };
  const resolve = createStoreLinks({ fetchImpl: async url => {
    assert.equal(new URL(url).searchParams.get('q'), 'Tangela sv06-001');
    return Response.json({ resources: { results: { products: [
      { title: 'Tangela - 001/167 - Common [sv06-001]', handle: 'tangela-sv06-001' }
    ] } } });
  } });
  assert.equal((await resolve('facetoface', card)).direct, true);
});

test('MTG edition listings without collector numbers require the complete name and exact vendor set', async () => {
  const card = { game: 'mtg', name: 'Lightning Bolt', set: 'Magic 2010', number: '146' };
  const resolve = createStoreLinks({ fetchImpl: async () => Response.json({ resources: { results: { products: [
    { title: 'Lightning Bolt (4ED)', vendor: 'Fourth Edition', handle: 'wrong-set' },
    { title: 'Lightning Bolt (147)', vendor: 'Magic 2010', handle: 'wrong-number' },
    { title: 'Lightning Bolt Reborn (M10)', vendor: 'Magic 2010', handle: 'wrong-card' },
    { title: 'Lightning Bolt (M10)', vendor: 'Magic 2010', handle: 'lightning-bolt-m10' }
  ] } } }) });
  assert.equal((await resolve('401games', card)).url, 'https://store.401games.ca/products/lightning-bolt-m10');
});

test('missing handles and search URLs cannot be mistaken for a direct product', async () => {
  for (const candidate of [{ title: product.title }, { ...product, url: '/products/search?q=Cyber' }]) {
    const resolve = createStoreLinks({ fetchImpl: async () => Response.json({ resources: { results: { products: [candidate] } } }) });
    assert.deepEqual(await resolve('401games', card), { direct: false, url: null });
  }
});

test('unconfirmed store products keep the card accessible locally instead of showing an error or store search', async () => {
  const server = createServer({ fetchImpl: async () => Response.json({ resources: { results: { products: [] } } }) });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${base}/api/store-link?${new URLSearchParams({ store: '401games', ...card, lang: 'pt' })}`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    const target = new URL(response.headers.get('location'), base);
    assert.equal(target.pathname, '/card-detail.html');
    assert.equal(target.searchParams.get('name'), card.name);
    assert.equal(target.searchParams.get('storeUnavailable'), '401games');
    assert.equal((await fetch(`${base}/api/store-link?${new URLSearchParams({ store: '401games', ...card, setCode: '<bad>' })}`)).status, 400);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('numeric collector numbers also require the selected set', async () => {
  const resolve = createStoreLinks({ fetchImpl: async () => Response.json({ resources: { results: { products: [
    { title: 'Tangela - 001 - Different Set', url: '/products/tangela-wrong' },
    { title: 'Tangela - 001 - Twilight Masquerade', url: '/products/tangela-correct' }
  ] } } }) });
  const result = await resolve('401games', { game: 'pokemon', name: 'Tangela', number: '001', set: 'Twilight Masquerade' });
  assert.equal(result.url, 'https://store.401games.ca/products/tangela-correct');
});

test('One Piece regular cards do not redirect to a parallel artwork with the same printed code', async () => {
  const resolve = createStoreLinks({ fetchImpl: async () => Response.json({ resources: { results: { products: [
    { title: 'St. Shepherd Ju Peter (Parallel) (OP13-084) - Carrying On His Will', url: '/products/parallel' },
    { title: 'St. Shepherd Ju Peter (OP13-084) - Carrying On His Will', url: '/products/regular' }
  ] } } }) });
  const card = { game: 'onepiece', name: 'St. Shepherd Ju Peter', number: 'OP13-084', set: 'Carrying On His Will' };
  assert.equal((await resolve('cardbrawlers', card)).url, 'https://cardbrawlers.com/products/regular');
  assert.equal((await resolve('cardbrawlers', { ...card, name: 'St. Shepherd Ju Peter (084) (Parallel)' })).url, 'https://cardbrawlers.com/products/parallel');
});

test('store button route redirects to the confirmed card and validates input', async () => {
  const server = createServer({ fetchImpl: async () => Response.json({ resources: { results: { products: [product] } } }) });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${base}/api/store-link?${new URLSearchParams({ store: '401games', ...card })}`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'https://store.401games.ca/products/cyber-dragon-blc1-en021');
    assert.equal((await fetch(`${base}/api/store-link?store=401games&game=yugioh`)).status, 400);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
