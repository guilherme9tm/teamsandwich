const fs = require('node:fs/promises');
const path = require('node:path');
async function checkStoreLinks({ fetchImpl = fetch, root = path.resolve(__dirname, '..') } = {}) {
  const stores = JSON.parse(await fs.readFile(path.join(root, 'data/stores.json'), 'utf8'));
  const report = { checkedAt: new Date().toISOString(), stores: {} };
  for (const store of stores) {
    report.stores[store.id] = {};
    for (const [game, template] of Object.entries(store.searchUrlTemplate)) {
      if (!template) continue;
      const url = template.replaceAll('{query}', encodeURIComponent(game === 'pokemon' ? 'Pikachu' : game === 'mtg' ? 'Lightning Bolt' : 'card'));
      let status = 0;
      try {
        let response = await fetchImpl(url, { method: 'HEAD', signal: AbortSignal.timeout(10000) });
        if (response.status === 405) response = await fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(10000) });
        status = response.status;
        await response.body?.cancel(); // Status only: never parse retailer HTML.
      } catch { /* A timeout is unknown, not a broken link. */ }
      report.stores[store.id][game] = { status };
      console.log(`${store.id}/${game}: ${status || 'unknown'}`);
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  }
  const target = path.join(root, 'data/store-health.json');
  await fs.writeFile(target + '.tmp', JSON.stringify(report, null, 2) + '\n');
  await fs.rename(target + '.tmp', target);
  return report;
}
module.exports = { checkStoreLinks };
