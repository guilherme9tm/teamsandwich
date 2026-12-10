const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createServer } = require('../server');
const { createYugiohImages } = require('../server/yugioh-images');

test('Yu-Gi-Oh images download once, survive server restart and are served as local JPEGs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sandwich-ygo-'));
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  let calls = 0;
  const fetchImpl = async url => {
    calls++; assert.equal(url, 'https://images.ygoprodeck.com/images/cards/123.jpg');
    return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } });
  };
  const server = createServer({ root, fetchImpl });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const responses = await Promise.all([fetch(`${base}/api/yugioh/images/123.jpg`), fetch(`${base}/api/yugioh/images/123.jpg`)]);
    for (const response of responses) {
      assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg);
    }
    assert.equal(calls, 1);
    assert.deepEqual(await createYugiohImages({ root, fetchImpl })('123'), jpeg);
    assert.equal(calls, 1);
    assert.equal((await fetch(`${base}/api/yugioh/images/123.jpg`, { method: 'HEAD' })).status, 200);
    assert.equal((await fetch(`${base}/api/yugioh/images/not-an-id.jpg`)).status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Yu-Gi-Oh set images use a separate persistent cache and a fixed upstream path', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sandwich-ygo-'));
  let calls = 0;
  const get = createYugiohImages({ root, interval: 0, fetchImpl: async url => {
    calls++; assert.equal(url, 'https://images.ygoprodeck.com/images/sets/SDY.jpg');
    return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { headers: { 'Content-Type': 'image/jpeg' } });
  } });
  try {
    await get('SDY', 'sets'); await get('SDY', 'sets'); assert.equal(calls, 1);
    assert.ok((await fs.stat(path.join(root, '.cache/yugioh-images/sets/SDY.jpg'))).size > 0);
    await assert.rejects(get('../SDY', 'sets')); await assert.rejects(get('SDY', 'cards'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Yu-Gi-Oh image failures are cached and HTML is never stored as artwork', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sandwich-ygo-'));
  let calls = 0;
  const get = createYugiohImages({ root, interval: 0, fetchImpl: async () => { calls++; return new Response('<html>blocked</html>'); } });
  try {
    await assert.rejects(get('../123'));
    assert.equal(calls, 0);
    await assert.rejects(get('123')); await assert.rejects(get('123'));
    assert.equal(calls, 1);
    await assert.rejects(fs.access(path.join(root, '.cache/yugioh-images/123.jpg')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('slow Yu-Gi-Oh artwork overlaps within a three-download limit instead of blocking the gallery', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sandwich-ygo-'));
  const release = [];
  let active = 0, maximum = 0, cleaningUp = false;
  const get = createYugiohImages({ root, interval: 0, fetchImpl: async () => {
    active++; maximum = Math.max(maximum, active);
    if (!cleaningUp) await new Promise(resolve => release.push(resolve)); active--;
    return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { headers: { 'Content-Type': 'image/jpeg' } });
  } });
  const jobs = [1, 2, 3, 4].map(id => get(String(id)));
  try {
    const deadline = Date.now() + 3000;
    while (release.length < 3 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(release.length, 3);
    release.splice(0).forEach(resolve => resolve());
    // Filesystem reads can assign download lanes in a different order from IDs.
    while (!release.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(release.length, 1); release.shift()();
    await Promise.all(jobs);
    assert.equal(maximum, 3);
  } finally {
    cleaningUp = true;
    release.splice(0).forEach(resolve => resolve());
    await Promise.allSettled(jobs);
    await fs.rm(root, { recursive: true, force: true });
  }
});
