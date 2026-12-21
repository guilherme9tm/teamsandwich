const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const TournamentData = require('./js/tournament-data.js');
const { createStorePrices } = require('./server/store-prices.js');
const { createAuth } = require('./server/auth.js');
const { createYugiohImages } = require('./server/yugioh-images.js');
const { createStoreLinks } = require('./server/store-links.js');
const { createPokemonData } = require('./server/pokemon-data.js');

const storeIds = new Set(require('./data/stores.json').map(store => store.id));
function storeQuery(params) {
  const limits = { game: 10, name: 200, set: 160, setCode: 40, number: 40, rarity: 100,
    printingId: 240, condition: 6, finish: 24, art: 40, edition: 24, language: 12 };
  const card = {};
  for (const [key, max] of Object.entries(limits)) {
    const value = (params.get(key) || '').trim();
    if (value.length > max || /[\x00-\x1f]/.test(value)) return;
    if (value) card[key] = value;
  }
  if (!['mtg', 'pokemon', 'yugioh', 'onepiece'].includes(card.game) || !card.name) return;
  if (card.setCode && !/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(card.setCode)) return;
  if (['condition', 'finish', 'art', 'edition', 'language'].some(key => card[key] && !/^[a-z-]+$/i.test(card[key]))) return;
  return card;
}

function createServer({ apiKey = process.env.TOPDECK_API_KEY, fetchImpl = fetch, root = __dirname, auth = {} } = {}) {
  const storeLinks = createStoreLinks({ fetchImpl, json: (...args) => storePrices.json(...args) });
  const storePrices = createStorePrices({ fetchImpl, rememberProducts: storeLinks.remember });
  const yugiohImages = createYugiohImages({ root, fetchImpl });
  const pokemonData = createPokemonData({ fetchImpl });
  const handleAuth = createAuth({ fetchImpl, ...auth });
  const cache = new Map();
  const pending = new Map();
  let queue = Promise.resolve();
  let nextStart = 0;
  let cooldown = 0;
  async function topdeck(endpoint) {
    if (!apiKey) throw Object.assign(new Error('topdeckConfiguration'), { status: 503 });
    if (cache.get(endpoint)?.expires > Date.now()) return cache.get(endpoint).value;
    if (!pending.has(endpoint)) {
      if (pending.size >= 30) throw Object.assign(new Error('sourceBusy'), { status: 503 });
      const task = queue.then(async () => {
        if (cooldown > Date.now()) throw Object.assign(new Error('rateLimited'), { status: 429 });
        await new Promise(resolve => setTimeout(resolve, Math.max(0, nextStart - Date.now())));
        nextStart = Date.now() + 1500;
        const response = await fetchImpl(`https://topdeck.gg/api/v2/${endpoint}`, {
          headers: { Authorization: apiKey, Accept: 'application/json' }, signal: AbortSignal.timeout(15000)
        });
        if (response.status === 429) {
          cooldown = Date.now() + Math.max(60, Number(response.headers.get('retry-after')) || 60) * 1000;
          throw Object.assign(new Error('rateLimited'), { status: 429 });
        }
        if (!response.ok) throw Object.assign(new Error('sourceUnavailable'), { status: 502 });
        const value = await response.json();
        if (cache.size >= 200) cache.delete(cache.keys().next().value);
        cache.set(endpoint, { value, expires: Date.now() + 600000 });
        return value;
      });
      queue = task.catch(() => {});
      pending.set(endpoint, task.finally(() => pending.delete(endpoint)));
    }
    return pending.get(endpoint);
  }
  function json(response, status, value) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(JSON.stringify(value));
  }
  return http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname.startsWith('/api/auth/')) return await handleAuth(request, response, url.pathname, json);
      if (url.pathname.startsWith('/api/library/')) return await handleAuth.library(request, response, url.pathname, json);
      if (request.method !== 'GET' && request.method !== 'HEAD') return json(response, 405, { error: 'methodNotAllowed' });
      if (url.pathname.startsWith('/api/pokemon/')) return json(response, 200, await pokemonData(url.pathname.slice('/api/pokemon'.length), url.search.slice(1)));
      if (url.pathname === '/api/store-link') {
        const card = storeQuery(url.searchParams);
        if (!card) return json(response, 400, { error: 'invalidQuery' });
        const result = await storeLinks(url.searchParams.get('store'), card);
        if (!result.direct) {
          const params = new URLSearchParams({ game: card.game, name: card.name, storeUnavailable: url.searchParams.get('store') });
          const printingId = url.searchParams.get('printingId');
          if (printingId && printingId.length <= 200) params.set('id', printingId);
          response.writeHead(302, { Location: `/card-detail.html?${params}`, 'Cache-Control': 'no-store' });
          return response.end();
        }
        response.writeHead(302, { Location: result.url, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return response.end();
      }
      const imageMatch = url.pathname.match(/^\/api\/yugioh\/(images|sets)\/([A-Za-z0-9_-]{1,40})\.jpg$/);
      if (imageMatch) {
        const data = await yugiohImages(imageMatch[2], imageMatch[1] === 'sets' ? 'sets' : 'cards');
        response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': data.length,
          'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
        return response.end(request.method === 'HEAD' ? undefined : data);
      }
      if (url.pathname === '/api/store-price') {
        const collection = url.searchParams.get('collection') === '1';
        const card = storeQuery(url.searchParams);
        if (!card) return json(response, 400, { error: 'invalidQuery' });
        const stores = url.searchParams.has('stores') ? [...new Set(url.searchParams.get('stores').split(',').filter(Boolean))] : undefined;
        if (stores?.some(id => !storeIds.has(id)) || url.searchParams.has('url')) return json(response, 400, { error: 'invalidQuery' });
        const controller = new AbortController();
        response.once('close', () => { if (!response.writableEnded) controller.abort(); });
        const options = { stores, signal: controller.signal };
        if (url.searchParams.get('stream') === '1' && request.method === 'GET') {
          response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no' });
          response.flushHeaders();
          // Coalesce near-simultaneous snapshots. Always send the first in-stock
          // quote immediately and send the complete response exactly once.
          let timer, latest, sentPrice = false;
          const publish = value => { if (!response.destroyed) response.write(JSON.stringify(value) + '\n'); };
          const update = value => {
            if (value.complete || response.destroyed) return;
            latest = value;
            if (!sentPrice && value.offers.some(offer => offer.available)) {
              sentPrice = true;
              clearTimeout(timer);
              timer = null;
              publish(value);
            } else if (!timer) {
              timer = setTimeout(() => { timer = null; publish(latest); }, 60);
            }
          };
          try { publish(await storePrices(card, update, collection, options)); }
          catch { publish({ error: 'sourceUnavailable', complete: true }); }
          finally { clearTimeout(timer); }
          return response.end();
        }
        return json(response, 200, await storePrices(card, undefined, collection, options));
      }
      if (url.pathname === '/api/topdeck/tournaments') {
        const page = Math.max(1, Math.min(1000, Number.parseInt(url.searchParams.get('page'), 10) || 1));
        const start = url.searchParams.get('start') || new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
        const end = url.searchParams.get('end') || new Date().toISOString().slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) return json(response, 400, { error: 'invalidQuery' });
        const params = new URLSearchParams({ game: 'Magic: The Gathering', page, perPage: 24,
          start: Math.floor(Date.parse(start) / 1000), end: Math.floor((Date.parse(end) + 86399999) / 1000) });
        const format = url.searchParams.get('format');
        if (format && /^[\w :/-]{1,60}$/.test(format)) params.set('format', format);
        const result = await topdeck(`tournaments?${params}`);
        if (!Array.isArray(result.tournaments)) throw new Error('invalidResponse');
        return json(response, 200, { tournaments: result.tournaments.map(TournamentData.normalizeTopdeck), nextPage: page * 24 < result.found ? page + 1 : null });
      }
      const standingsMatch = url.pathname.match(/^\/api\/topdeck\/tournaments\/([a-zA-Z0-9_-]{1,100})\/standings$/);
      if (standingsMatch) {
        const result = await topdeck(`tournaments/${standingsMatch[1]}`);
        const tournament = TournamentData.normalizeTopdeck(result.data);
        if (!Array.isArray(result.standings)) throw new Error('invalidResponse');
        return json(response, 200, result.standings.map((row, index) => TournamentData.normalizeStanding(row, tournament, index)));
      }
      if (url.pathname.startsWith('/api/')) return json(response, 404, { error: 'notFound' });
      const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      const resolved = path.resolve(root, `.${relative}`);
      const inside = path.relative(root, resolved);
      const segments = inside.split(/[\\/]/);
      if (inside.startsWith('..') || path.isAbsolute(inside) || segments.some(segment => segment.startsWith('.')) || !/\.(html|css|js|json|png|jpg|jpeg|webp|svg|ico|woff2)$/i.test(resolved)
        || !['assets', 'css', 'js', 'data'].includes(segments[0]) && segments.length > 1
        || segments.length === 1 && !/\.html$/i.test(resolved)) return json(response, 404, { error: 'notFound' });
      const data = await fs.readFile(resolved);
      const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };
      response.writeHead(200, { 'Content-Type': `${types[path.extname(resolved)] || 'application/octet-stream'}; charset=utf-8`, 'X-Content-Type-Options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : data);
    } catch (error) {
      if (response.destroyed) return;
      json(response, error.code === 'ENOENT' ? 404 : error.status || 502, { error: ['topdeckConfiguration', 'rateLimited', 'sourceBusy'].includes(error.message) ? error.message : 'sourceUnavailable' });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 5500;
  const host = process.env.HOST || (process.env.RENDER === 'true' || process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
  createServer().listen(port, host, () => console.log(`Team Sandwich: http://${host}:${port}`));
}
module.exports = { createServer };
