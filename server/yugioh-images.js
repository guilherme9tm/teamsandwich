const fs = require('node:fs/promises');
const path = require('node:path');

// Persist downloaded artwork so reloads and server restarts don't hotlink the source.
function createYugiohImages({ root, fetchImpl = fetch, interval = 250 }) {
  const pending = new Map(), failures = new Map();
  const directory = path.join(root, '.cache', 'yugioh-images');
  const lanes = Array.from({ length: 3 }, () => Promise.resolve());
  let nextLane = 0, start = Promise.resolve();
  return async function getImage(id, kind = 'cards') {
    if (!['cards', 'sets'].includes(kind) || !(kind === 'cards' ? /^[1-9]\d{0,9}$/ : /^[A-Za-z0-9_-]{1,40}$/).test(id)) throw Object.assign(new Error('invalidQuery'), { status: 400 });
    const key = `${kind}/${id}`;
    const cacheDirectory = kind === 'cards' ? directory : path.join(directory, 'sets');
    for (const file of [path.join(root, 'assets', 'images', 'yugioh', ...(kind === 'sets' ? ['sets'] : []), `${id}.jpg`), path.join(cacheDirectory, `${id}.jpg`)]) {
      try { return await fs.readFile(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (failures.get(key)?.until > Date.now()) throw Object.assign(new Error('sourceUnavailable'), { status: failures.get(key).status });
    if (!pending.has(key)) {
      if (pending.size >= 100) throw Object.assign(new Error('sourceBusy'), { status: 503 });
      const lane = nextLane++ % lanes.length;
      const task = lanes[lane].then(async () => {
        const turn = start;
        start = turn.then(() => new Promise(resolve => setTimeout(resolve, interval)));
        await turn;
        const response = await fetchImpl(`https://images.ygoprodeck.com/images/${kind}/${id}.jpg`, { signal: AbortSignal.timeout(15000), redirect: 'error' });
        if (!response.ok) throw Object.assign(new Error('sourceUnavailable'), { status: response.status === 404 ? 404 : 502 });
        if (!response.headers.get('content-type')?.startsWith('image/jpeg')) throw new Error('invalidResponse');
        const data = Buffer.from(await response.arrayBuffer());
        if (data.length > 2 * 1024 * 1024 || data.length < 3 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) throw new Error('invalidResponse');
        await fs.mkdir(cacheDirectory, { recursive: true });
        const file = path.join(cacheDirectory, `${id}.jpg`);
        await fs.writeFile(`${file}.tmp`, data);
        await fs.rename(`${file}.tmp`, file);
        return data;
      }).catch(error => {
        if (failures.size >= 300) failures.delete(failures.keys().next().value);
        failures.set(key, { until: Date.now() + 60000, status: error.status || 502 });
        throw error;
      });
      lanes[lane] = task.catch(() => {});
      pending.set(key, task.finally(() => pending.delete(key)));
    }
    return pending.get(key);
  };
}
module.exports = { createYugiohImages };
