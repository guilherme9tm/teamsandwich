const fs = require('node:fs/promises');
const path = require('node:path');

// Persist downloaded artwork so reloads and server restarts don't hotlink the source.
function createYugiohImages({ root, fetchImpl = fetch, interval = 250 }) {
  const pending = new Map(), failures = new Map();
  const directory = path.join(root, '.cache', 'yugioh-images');
  let queue = Promise.resolve(), nextStart = 0;
  return async function getImage(id) {
    if (!/^[1-9]\d{0,9}$/.test(id)) throw Object.assign(new Error('invalidQuery'), { status: 400 });
    for (const file of [path.join(root, 'assets', 'images', 'yugioh', `${id}.jpg`), path.join(directory, `${id}.jpg`)]) {
      try { return await fs.readFile(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (failures.get(id)?.until > Date.now()) throw Object.assign(new Error('sourceUnavailable'), { status: failures.get(id).status });
    if (!pending.has(id)) {
      if (pending.size >= 100) throw Object.assign(new Error('sourceBusy'), { status: 503 });
      const task = queue.then(async () => {
        await new Promise(resolve => setTimeout(resolve, Math.max(0, nextStart - Date.now())));
        nextStart = Date.now() + interval;
        const response = await fetchImpl(`https://images.ygoprodeck.com/images/cards/${id}.jpg`, { signal: AbortSignal.timeout(15000), redirect: 'error' });
        if (!response.ok) throw Object.assign(new Error('sourceUnavailable'), { status: response.status === 404 ? 404 : 502 });
        if (!response.headers.get('content-type')?.startsWith('image/jpeg')) throw new Error('invalidResponse');
        const data = Buffer.from(await response.arrayBuffer());
        if (data.length > 2 * 1024 * 1024 || data.length < 3 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) throw new Error('invalidResponse');
        await fs.mkdir(directory, { recursive: true });
        const file = path.join(directory, `${id}.jpg`);
        await fs.writeFile(`${file}.tmp`, data);
        await fs.rename(`${file}.tmp`, file);
        return data;
      }).catch(error => {
        if (failures.size >= 300) failures.delete(failures.keys().next().value);
        failures.set(id, { until: Date.now() + 60000, status: error.status || 502 });
        throw error;
      });
      queue = task.catch(() => {});
      pending.set(id, task.finally(() => pending.delete(id)));
    }
    return pending.get(id);
  };
}
module.exports = { createYugiohImages };
