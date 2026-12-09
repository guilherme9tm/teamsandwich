// Explicit image mirroring, never a browser hotlink or a store HTML scraper.
const fs = require('node:fs/promises');
const path = require('node:path');
async function main() {
  const ids = process.argv.slice(2);
  if (!ids.length || ids.length > 50 || ids.some(id => !/^\d{1,10}$/.test(id))) throw new Error('Usage: node scripts/cache-yugioh-images.js <art-id> [art-id ...] (max 50)');
  const root = path.resolve(__dirname, '..');
  const manifestPath = path.join(root, 'data/yugioh-images.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  await fs.mkdir(path.join(root, 'assets/images/yugioh'), { recursive: true });
  for (const id of [...new Set(ids)]) {
    const relative = `assets/images/yugioh/${id}.jpg`;
    try { await fs.access(path.join(root, relative)); manifest[id] = relative; continue; } catch { /* Download once. */ }
    const response = await fetch(`https://images.ygoprodeck.com/images/cards/${id}.jpg`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error(`Image unavailable: ${id} (${response.status})`);
    await fs.writeFile(path.join(root, relative), Buffer.from(await response.arrayBuffer()));
    manifest[id] = relative;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
