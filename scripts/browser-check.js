// Optional integration test. All browser requests, including auth and retailer data,
// are fulfilled locally. Install Playwright separately (see docs/Setup.md).
const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sizes = [[320,568],[360,800],[375,667],[390,844],[412,915],[430,932],[768,1024],[1024,768],[1366,768],[1920,1080],[568,320]];
const root = path.resolve(process.env.BROWSER_ROOT || '.');
const output = path.resolve(process.env.BROWSER_OUTPUT || '.preview/audit/after');
const baseline = process.argv.includes('--baseline');
const origin = 'https://catalog.test';
const cards = ['Sol Ring', 'Lightning Bolt', 'Birds of Paradise', 'An extremely long card name with a second face // Extra Title'].map((name, i) => ({
  id: 'print-' + i, name, set: 'one', set_name: 'Phyrexia: All Will Be One', collector_number: String(i + 1),
  oracle_id: 'oracle-' + i, rarity: 'rare', lang: 'en', type_line: 'Creature', oracle_text: 'Draw a card.',
  image_uris: { normal: 'https://fixture.test/card.svg' }, prices: { usd: String(i + 1) }, legalities: { modern: 'legal' }
}));
const user = { id: '11111111-1111-4111-8111-111111111111', email: 'player@example.com' };
const wishlist = [{ id: 'first', name: cards[0].name, printingId: cards[0].id, game: 'mtg', quantity: 2, number: '1', set: 'one' }];
const decks = [{ id: 'deck-1', name: 'Mono Red Burn', game: 'mtg', cards: [
  { id: 'main', name: cards[0].name, quantity: 3, owned: 1, section: 'main' },
  { id: 'side', name: cards[1].name, quantity: 2, owned: 0, section: 'sideboard' }
] }];
const art = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 244 340"><rect width="244" height="340" fill="#26372d"/><rect x="10" y="10" width="224" height="320" rx="8" fill="#12221b" stroke="#98bca2"/><circle cx="122" cy="160" r="68" fill="#41614e"/><text x="122" y="165" fill="#ffe1ae" text-anchor="middle" font-size="16">TEST CARD</text></svg>';
const pokemon = { id: 'sv06-001', name: 'Tangela', localId: '001', image: 'https://assets.tcgdex.net/en/sv/sv06/001', set: { id: 'sv06', name: 'Twilight Masquerade' }, rarity: 'Rare', category: 'Pokemon' };

function fixture(url, request) {
  const { hostname, pathname: route, searchParams: params } = url;
  if (route === '/api/auth/session') return { user: /\/(?:my-decks|wishlist)\.html/.test(request.frame().url()) ? user : null };
  if (route.startsWith('/api/library/')) return { items: route.endsWith('wishlist') ? wishlist : decks, revision: 1 };
  if (route === '/api/store-price') {
    const price = ({ 'print-0': 3, 'print-1': 1234.56, 'print-2': 1.99 })[params.get('printingId')] ?? 4;
    const checkedAt = new Date().toISOString();
    const offer = { storeName: '401 Games', storeId: '401games', currency: 'CAD', available: true, price,
      priceCents: Math.round(price * 100), checkedAt, variant: 'NM', condition: 'NM', finish: 'normal',
      url: 'https://store.401games.ca/products/test-card?variant=12', variantId: '12', matchLevel: 'printing' };
    return { complete: true, checkedAt, offers: params.get('printingId') === 'print-3' ? [] : [offer,
      { ...offer, price: 1500, priceCents: 150000, condition: 'LP', finish: 'foil', variant: 'LP / Foil', variantId: '15',
        url: 'https://store.401games.ca/products/test-card?variant=15' }], checkedStores: ['401games'] };
  }
  if (route.startsWith('/api/pokemon/') || hostname.includes('tcgdex')) {
    if (route.includes('/series/')) return { sets: [] };
    if (route.endsWith('/sets')) return [pokemon.set];
    if (route.includes('/sets/')) return { ...pokemon.set, cards: [pokemon] };
    return route.endsWith('/cards') ? [pokemon] : pokemon;
  }
  if (hostname.includes('ygoprodeck')) return route.endsWith('cardsets.php') ? [{ set_name: 'Starter Deck Yugi', set_code: 'SDY' }]
    : { data: [{ id: 46986414, name: 'Dark Magician', card_images: [{ id: 46986414 }], card_sets: [{ set_name: 'Starter Deck Yugi', set_code: 'SDY-006', set_rarity: 'Ultra Rare', set_price: '2' }] }] };
  if (hostname.includes('optcgapi')) {
    if (route.includes('/allSets/')) return [{ set_id: 'OP-01', set_name: 'Romance Dawn' }];
    if (route.includes('/allDecks/')) return [{ structure_deck_id: 'ST-01', structure_deck_name: 'Straw Hat Crew' }];
    return [{ card_set_id: 'OP01-001', card_image_id: 'OP01-001', card_image: 'https://optcgapi.com/media/static/Card_Images/OP01-001.jpg', card_name: 'Roronoa Zoro', set_id: 'OP-01', set_name: 'Romance Dawn', rarity: 'L', market_price: 2 }];
  }
  if (hostname.includes('bankofcanada')) return { observations: [{ d: new Date().toISOString().slice(0, 10), FXUSDCAD: { v: '1.40' }, FXEURCAD: { v: '1.50' } }] };
  if (hostname.includes('limitless') || route.startsWith('/api/topdeck/')) return [];
  if (route.endsWith('/sets')) return { object: 'list', data: [{ code: 'one', name: cards[0].set_name, set_type: 'expansion', card_count: 100, released_at: '2023-01-01' }] };
  if (route.endsWith('/cards/search') || route.endsWith('/cards/collection')) return { object: 'list', data: cards, total_cards: cards.length, has_more: false };
  if (route.endsWith('/autocomplete')) return { data: [cards[0].name] };
  return cards.find(card => route.endsWith('/' + card.id)) || cards[0];
}

async function routes(page, calls) {
  await page.route('**/*', async handler => {
    const request = handler.request();
    const url = new URL(request.url());
    const { pathname } = url;
    if (pathname === '/api/store-price') calls.push(url.search);
    const file = path.resolve(root, '.' + pathname);
    if (url.origin === origin && file.startsWith(root + path.sep) && /^\/(?:[\w-]+\.html|(?:assets|js|css|data)\/)/.test(pathname) && fs.existsSync(file)) {
      return handler.fulfill({ path: file });
    }
    if (request.resourceType() === 'image') return handler.fulfill({ contentType: 'image/svg+xml', body: art });
    if (request.resourceType() === 'stylesheet') return handler.fulfill({ contentType: 'text/css', body: '' });
    return handler.fulfill({ json: fixture(url, request), headers: { 'access-control-allow-origin': '*' } });
  });
}

function dimensions() {
  const width = innerWidth;
  const problems = [];
  const rect = node => node.getBoundingClientRect();
  const header = document.querySelector('.header');
  const controls = [...header.querySelectorAll('button, a, input, select')].filter(node => rect(node).width);
  for (const [index, control] of controls.entries()) {
    const a = rect(control);
    if (a.right > width + 1 || a.left < -1) problems.push('header ' + control.className);
    if (controls.slice(index + 1).some(node => {
      const b = rect(node);
      return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
    })) problems.push('overlap ' + control.className);
  }
  for (const node of document.querySelectorAll('.card-price, .card-price-source, .hero-card-price, .workspace-panel, .workspace-controls, .deck-card, .detail-grid, .pagination-bar, .quote-filters, dialog[open], .collections-modal.visible, .filter-drawer.open, .workspace-tabs, .workspace-controls button, .catalog-nav-links, .sidebar[open], .deck-dialog[open]')) {
    if (!node.clientWidth) continue;
    if (node.scrollWidth > node.clientWidth + 1) problems.push('overflow ' + (node.id || node.className) + ' ' + node.scrollWidth + '/' + node.clientWidth);
    if (node.matches('.card-price[data-price-kind="store"]')) {
      const range = document.createRange(); range.selectNodeContents(node);
      if (range.getClientRects().length > 1) problems.push('split ' + node.textContent);
    }
  }
  const overflow = document.documentElement.scrollWidth - width;
  if (overflow > 1) problems.push('document +' + overflow);
  return { header: Math.round(rect(header).height), problems: [...new Set(problems)] };
}

async function checkSize(browser, name, [width, height], index) {
  const lang = ['pt','en','fr','es','de'][index % 5];
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  const calls = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.setDefaultTimeout(7000);
  await routes(page, calls);
  await page.addInitScript(language => {
    localStorage.setItem('lang', language);
    localStorage.setItem('stores', '["401games"]');
  }, lang);
  const sample = { width, height, lang, errors };
  const visit = async (path, ready) => {
    await page.goto(origin + '/' + path);
    await page.locator(ready).first().waitFor();
  };
  const snap = async key => {
    const result = await page.evaluate(dimensions);
    sample[key] = { ...sample[key], ...result };
    if (key === 'catalog' || index === 0 || index === 7) {
      await page.screenshot({ path: path.join(output, name + '-' + width + 'x' + height + '-' + key + '.png'), animations: 'disabled' });
    }
  };
  try {
    await visit('card.html', '.card-price[data-price-kind="store"]');
    await page.waitForFunction(() => document.querySelectorAll('.card-price[data-price-kind="store"]').length === 3 && !document.querySelector('.card-skeleton'));
    await snap('catalog');
    sample.priceCalls = calls.length;
    if (!baseline) {
      const mobile = width <= 768;
      async function sort(order) {
        await page.locator(mobile ? '#filtersMobileBtn' : '#filterPrice > button').click();
        await page.locator('#filterPrice [data-value="' + order + '"]').click();
        if (mobile) await page.locator('#filterDrawer .btn-primary').click();
        await page.locator('#cardFiltersBar .filters-desktop').waitFor({ state: 'attached' });
      }
      const ids = () => page.locator('#resultado .card').evaluateAll(nodes => nodes.map(node => node.dataset.printingId));
      await sort('price-asc');
      assert.deepEqual(await ids(), ['print-2', 'print-0', 'print-1', 'print-3']);
      await sort('price-desc');
      assert.deepEqual(await ids(), ['print-1', 'print-0', 'print-2', 'print-3']);
      if (mobile) await page.locator('#filtersMobileBtn').click();
      await page.locator('select[data-quote=condition]').selectOption('LP');
      await page.locator('select[data-quote=finish]').selectOption('foil');
      await snap('filters');
      if (mobile) await page.locator('#filterDrawer .btn-primary').click();
      await page.locator('.card .toggle-btn').first().click();
      assert.match(await page.locator('.card [data-store-id="401games"]').first().getAttribute('href'), /variant=15$/);
      assert.match(await page.locator('.card-price-source').first().innerText(), /LP/);
      if (mobile) await page.locator('#filtersMobileBtn').click();
      await page.locator(mobile ? '#filterDrawer .btn-secondary' : '#filterClearBtn').click();
      if (mobile) await page.keyboard.press('Escape');
      assert.equal(calls.length, sample.priceCalls, 'local filters, sort and expansion must not fetch');
      await page.locator('.card-price').first().evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await snap('prices');
      sample.localActions = true;
    }
    await page.locator('#hamburgerBtn').click();
    await page.locator('#sectionStores .sidebar-section-header').click();
    const last = page.locator('#storeList .store-item-checkbox').last();
    await page.locator('#sidebar').evaluate(node => { node.scrollTop = node.scrollHeight; });
    sample.shops = await last.evaluate(node => {
      const section = node.closest('.sidebar-section-content');
      const box = node.getBoundingClientRect();
      return { full: section.scrollHeight, visible: section.clientHeight, reachable: node.contains(document.elementFromPoint(box.x + 8, box.y + box.height / 2)) };
    });
    await snap('shops');
    await page.keyboard.press('Escape');
    if (!baseline) await page.waitForFunction(() => document.activeElement.id === 'hamburgerBtn');
    await page.locator('#hamburgerBtn').click();
    await page.locator('#sectionCollections .sidebar-section-header').click();
    await page.locator('#setList .btn-view-all-collections').click();
    await snap('collections');
    await page.keyboard.press('Escape');
    if (!baseline) await page.locator('#collectionsModal[open]').waitFor({ state: 'detached' });
    if (!baseline && [0,7,10].includes(index)) {
      await visit('card.html', '#headerSearchInput');
      await page.locator('#headerSearchInput').fill('Sol Ring');
      await page.locator('#headerSearchInput').press('Enter');
      await page.waitForURL(/name=Sol\+Ring/);
      await page.locator('.card-price[data-price-kind="store"]').first().waitFor();
      sample.games = ['mtg'];
      for (const [n, game] of ['pokemon', 'yugioh', 'onepiece'].entries()) {
        await page.locator('.game-selector button').nth(n + 1).click();
        await page.waitForURL('**/card.html?game=' + game);
        await page.locator('#pokemonSets .popular-set-card').first().click();
        await page.locator('.card-price[data-price-kind="store"]').first().waitFor();
        if (width <= 768) await page.locator('#filtersMobileBtn').click();
        else await page.locator('#filterPrice > button').click();
        await page.locator('#filterPrice [data-value="price-asc"]').click();
        if (width <= 768) await page.locator('#filterDrawer .btn-primary').click();
        await page.locator('#cardFiltersBar .filter-option.active[data-value="price-asc"]').waitFor({state: 'attached'});
        await snap(game);
        sample.games.push(game);
      }
    }
    await visit('index.html', '.hero-card-price');
    await snap('home');
    await visit('card-detail.html?id=print-0', '.detail-grid');
    await snap('detail');
    await page.locator('#viewArtsButton').click();
    await page.locator('#artsDialog[open]').waitFor();
    await snap('gallery');
    await page.keyboard.press('Escape');
    await visit('competitive.html?game=pokemon', '#tournamentFilters');
    await snap('competitive');
    await page.locator('#analysisTab').click();
    await snap('analysis');
    await page.locator('#deckToolsTab').click();
    await snap('tools');
    await visit('wishlist.html', '#wishlistCards article');
    await snap('wishlist');
    if (!baseline) {
      assert.match(await page.locator('#wishlistCards article a').first().getAttribute('href'), /print-0/);
      await page.locator('#wishlistGame').selectOption('pokemon');
      assert.equal(await page.locator('#wishlistCards article').count(), 0);
      await page.locator('#wishlistGame').selectOption('mtg');
      await page.locator('#wishlistCards article').waitFor();
    }
    await visit('my-decks.html', '#deckBoxes button');
    await page.locator('#deckBoxes button').first().click();
    await page.locator('.deck-card').first().waitFor();
    await snap('decks');
    await page.locator('#deckFile').setInputFiles({ name: 'list.txt', mimeType: 'text/plain', buffer: Buffer.from('4 Sol Ring\nSideboard\n2 Lightning Bolt') });
    await page.locator('#importDialog[open]').waitFor();
    await snap('import');
    await page.keyboard.press('Escape');
    await visit('login.html', '#authEmail');
    await snap('login');
    await visit('reset-password.html', '.deck-login');
    await snap('reset');
  } catch (error) {
    errors.push(page.url() + ' ' + error.message);
  } finally { await page.close(); }
  return sample;
}

async function run(engine, name) {
  const browser = await engine.launch(name === 'chrome' ? { channel: 'chrome' } : {});
  const samples = [];
  try {
    const selected = process.argv.includes('--quick') ? sizes.slice(0, 1) : sizes;
    for (let i = 0; i < selected.length; i += 2) {
      samples.push(...await Promise.all(selected.slice(i, i + 2).map((size, j) => checkSize(browser, name, size, i + j))));
    }
    fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify({ version: browser.version(), samples }, null, 2));
    const failures = samples.flatMap(sample => [
      ...sample.errors, ...Object.entries(sample).flatMap(([key, value]) => (value.problems || []).map(issue => sample.width + ' ' + key + ' ' + issue)),
      ...(sample.shops?.reachable ? [] : ['last shop ' + sample.width])
    ]);
    console.log(name, browser.version(), samples.length, 'sizes', failures.length, 'issues', failures.slice(0, 20));
    if (!baseline && failures.length) process.exitCode = 1;
  } finally { await browser.close(); }
}

fs.mkdirSync(output, { recursive: true });
const engines = process.argv.includes('--chrome') ? [[chromium, 'chrome']] : [[chromium, 'chrome'], [webkit, 'webkit']];
Promise.all(engines.map(([engine, name]) => run(engine, name))).catch(error => { console.error(error); process.exitCode = 1; });
