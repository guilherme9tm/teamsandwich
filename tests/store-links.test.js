const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { checkStoreLinks } = require('../scripts/check-store-links');
test('link checks record 200/429/404 separately without parsing retailer HTML', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sandwich-links-'));
  try {
    await fs.mkdir(path.join(root, 'data'));
    await fs.writeFile(path.join(root, 'data/stores.json'), JSON.stringify([200, 429, 404].map(status => ({ id: String(status), searchUrlTemplate: { mtg: `https://example.com/${status}?q={query}`, pokemon: null } }))));
    const result = await checkStoreLinks({ root, fetchImpl: async url => new Response('', { status: Number(new URL(url).pathname.slice(1)) }) });
    for (const status of [200, 429, 404]) assert.equal(result.stores[status].mtg.status, status);
    assert.equal(JSON.parse(await fs.readFile(path.join(root, 'data/store-health.json'), 'utf8')).stores['404'].mtg.status, 404);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
