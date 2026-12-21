const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const baseCard = { id: 'first-print', name: 'A deliberately long card name for testing compact titles', set: 'one', set_name: 'First set', collector_number: '1', oracle_id: 'oracle-one', rarity: 'rare', lang: 'en', type_line: 'Creature', oracle_text: 'Draw a card.', image_uris: { normal: 'https://example.com/card.jpg' }, prices: { usd: '2.00', usd_foil: '4.00' }, legalities: { modern: 'legal' } };
const otherCard = { ...baseCard, id: 'second-print', set: 'two', set_name: 'Second set', prices: { usd: null, usd_foil: '8.00' } };
const tournament = { id: 'event-one', name: 'Integration fixture tournament', game: 'PTCG', format: 'STANDARD', date: '2026-11-01T12:00:00Z', players: 16 };
const standings = [{ name: 'Integration player', player: 'player-one', placing: 1, deck: { name: 'Integration archetype' }, decklist: { pokemon: [{ name: 'Tangela', count: 4, set: 'TWM', number: '1' }] } }];
async function waitFor(predicate, message) {
  const deadline = Date.now() + 6000;
  while (!predicate()) { if (Date.now() > deadline) throw new Error(`Timed out: ${message}`); await new Promise(resolve => setTimeout(resolve, 20)); }
}
function page(file, query = '', { failure = false, pokemonFailure = false, disablePokemon = false, searchPages = null, rateFailure = false, lang = null, local = {}, session = {}, standingsData = standings, ygoMissingPrintingPrice = false, storeOffers = null, pokemonSearchImage = true, pokemonHomeFailures = [] } = {}) {
  const html = fs.readFileSync(file, 'utf8');
  const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(match => match[1]);
  const errors = []; const requests = [];
  const virtualConsole = new VirtualConsole(); virtualConsole.on('jsdomError', error => errors.push(error));
  let rejectSearch = failure;
  const dom = new JSDOM(html.replace(/<script src="[^"]+"><\/script>/g, ''), {
    url: `http://localhost/${file}${query}`, runScripts: 'dangerously', virtualConsole,
    beforeParse(window) {
      for (const [key, value] of Object.entries(local)) window.localStorage.setItem(key, value);
      for (const [key, value] of Object.entries(session)) window.sessionStorage.setItem(key, value);
      if (lang) window.localStorage.setItem('lang', lang);
      window.scrollTo = () => {};
      window.fetch = async url => {
        requests.push(String(url));
        if (url === 'data/stores.json') return Response.json(JSON.parse(fs.readFileSync('data/stores.json', 'utf8')));
        if (url === 'data/store-health.json') return Response.json({});
        if (url === 'data/onepiece-set-images.json') return Response.json(JSON.parse(fs.readFileSync(url, 'utf8')));
        if (url.startsWith('/api/store-price?')) {
          if (storeOffers) return Response.json({ offers: storeOffers });
          const params = new URL(url, 'http://localhost').searchParams;
          const id = params.get('printingId');
          const raw = (searchPages?.flatMap(page => page.data) || [baseCard, otherCard]).find(card => card.id === id);
          // Independent CAD inventory fixture. A provider's USD order is intentionally unrelated.
          const amount = params.get('game') === 'pokemon' ? 1.75 : raw?.retailCents != null
            ? raw.retailCents / 100 : raw && raw.prices?.usd == null ? null : 2.80;
          return Response.json({ offers: amount == null ? [] : [{ storeId: '401games', storeName: '401 Games', currency: 'CAD', available: true, price: amount, url: 'https://store.401games.ca/products/test-card', variant: 'NM' }] });
        }
        if (url.includes('optcgapi.com/api/allSets/')) return Response.json([{ set_id: 'OP-01', set_name: 'Romance Dawn' }]);
        if (url.includes('optcgapi.com/api/allDecks/')) return Response.json([{ structure_deck_id: 'ST-01', structure_deck_name: 'Straw Hat Crew' }]);
        if (url.includes('optcgapi.com')) return Response.json([{ card_set_id: 'OP01-001', card_image_id: 'OP01-001', card_image: 'https://optcgapi.com/media/static/Card_Images/OP01-001.jpg', card_name: 'Roronoa Zoro', set_id: 'OP-01', set_name: 'Romance Dawn', rarity: 'L', market_price: 2 }]);
        if (url.includes('ygoprodeck.com/api/v7/cardsets.php')) return Response.json([{ set_name: 'Starter Deck Yugi', set_code: 'SDY', set_image: 'https://images.ygoprodeck.com/images/sets/SDY.jpg', num_of_cards: 50 }]);
        if (url.includes('ygoprodeck.com')) return Response.json({ data: [{ id: 46986414, name: 'Dark Magician', card_images: [{ id: 46986414 }], card_prices: [{ tcgplayer_price: '3' }], card_sets: [{ set_name: 'Starter Deck Yugi', set_code: 'SDY-006', set_rarity: 'Ultra Rare', set_price: ygoMissingPrintingPrice ? '0' : '2' }] }] });
        if (url.includes('bankofcanada.ca')) return rateFailure ? new Response('', { status: 503 })
          : Response.json({ observations: [{ d: new Date().toISOString().slice(0, 10), FXUSDCAD: { v: '1.40' }, FXEURCAD: { v: '1.50' } }] });
        if (url.includes('play.limitlesstcg.com')) return Response.json(url.includes('/standings') ? standingsData : [tournament]);
        if (url.startsWith('/api/') && !url.startsWith('/api/pokemon/')) return Response.json({ error: 'topdeckConfiguration' }, { status: 503 });
        if (url.includes('api.tcgdex.net') || url.startsWith('/api/pokemon/')) {
          if (pokemonFailure) return new Response('', { status: 503 });
          if (url.includes('/series/')) return Response.json({ sets: [{ id: 'A1' }] });
          if (url.includes('/sets?abbreviation')) return Response.json([{ id: 'sv06' }]);
          if (url.endsWith('/sets/sv06')) return Response.json({ cards: [{ id: 'sv06-001', name: 'Tangela', localId: '001' }] });
          if (url.includes('/sets')) return Response.json([{ id: 'sv06', name: 'Twilight Masquerade', cardCount: { total: 226 } }]);
          if (url.includes('/cards?')) {
            if (file === 'index.html') {
              const name = new URL(url, 'http://localhost').searchParams.get('name').replace('eq:', '');
              if (pokemonHomeFailures.includes(name)) return Response.json({ error: 'sourceUnavailable' }, { status: 502 });
              const number = String(['Pikachu', 'Charizard', 'Eevee', 'Mewtwo', 'Blastoise'].indexOf(name) + 1).padStart(3, '0');
              return Response.json([{ id: 'old-1', name, localId: '1' }, { id: `sv06-${number}`, name, localId: number, image: `https://assets.tcgdex.net/en/sv/sv06/${number}` }]);
            }
            return Response.json([{ id: 'sv06-001', name: 'Tangela', localId: '001', ...(pokemonSearchImage ? { image: 'https://assets.tcgdex.net/en/sv/sv06/001' } : {}) }]);
          }
          return Response.json({ id: 'sv06-001', name: 'Tangela', localId: '001', image: 'https://assets.tcgdex.net/en/sv/sv06/001', rarity: 'Rare Holo', category: 'Pokemon', set: { id: 'sv06', name: 'Twilight Masquerade' }, legal: { standard: true }, variants_detailed: [{ type: 'normal', variantId: 'verified', thirdParty: { tcgplayer: 1 }, pricing: { tcgplayer: { unit: 'USD', normal: { productId: 1, marketPrice: 1.25 } } } }] });
        }
        if (url.includes('/sets')) return Response.json({ object: 'list', data: [{ code: 'one', name: 'First set', icon_svg_uri: 'https://example.com/set.svg', set_type: 'expansion', card_count: 100, released_at: '2026-11-01' }, { code: 'future', name: 'Future set', set_type: 'expansion', card_count: 200, released_at: '2999-01-01' }] });
        if (url.includes('/cards/search?')) {
          if (file === 'index.html') return Response.json({ object: 'list', data: Array.from({ length: 5 }, (_, index) => ({ ...baseCard, id: `mythic-${index}`, rarity: 'mythic', prices: { usd: String(100 - index * 10) } })), has_more: false, total_cards: 5 });
          if (rejectSearch) return new Response('', { status: 503 });
          if (searchPages) return Response.json(searchPages[Number(new URL(url).searchParams.get('page')) - 1]);
          return Response.json({ object: 'list', data: [baseCard, otherCard], has_more: false, total_cards: 2 });
        }
        if (url.includes('/cards/collection')) return Response.json({ object: 'list', data: query.includes('view=lands')
          ? Object.values(require('../js/lands.js').cycles).map((cycle, index) => ({ ...baseCard, id: `land-reference-${index}`, name: cycle.cards[0], image_uris: { art_crop: 'https://example.com/land-art.jpg' } }))
          : [baseCard] });
        return Response.json(url.includes('second-print') ? otherCard : baseCard);
      };
      window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
      window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new window.Event('close')); };
      Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async value => { window.copiedText = value; } } });
    }
  });
  for (const script of scripts) {
    if (disablePokemon && script === 'js/pokemon-provider.js') continue;
    const element = dom.window.document.createElement('script'); element.textContent = fs.readFileSync(path.resolve(script), 'utf8'); dom.window.document.body.append(element);
  }
  return { dom, errors, requests, allowSearch: () => { rejectSearch = false; } };
}
test('home showcases provider card images and printing links for each game without language refetches', async () => {
  for (const game of ['mtg', 'pokemon']) {
    const { dom, requests, errors } = page('index.html', `?game=${game}`);
    try {
      const document = dom.window.document;
      await waitFor(() => document.querySelectorAll('.hero-card-back img').length === 5, `${game} hero images`);
      const slots = [...document.querySelectorAll('.hero-card-back')];
      for (const slot of slots) {
        const img = slot.querySelector('img');
        assert.ok(img.alt);
        assert.match(img.src, game === 'pokemon' ? /^https:\/\/assets.tcgdex.net\// : /^https:\/\/example.com\//);
        assert.equal(new URL(slot.closest('a').href).searchParams.get('game'), game);
        assert.ok(new URL(slot.closest('a').href).searchParams.get(game === 'mtg' ? 'set' : 'id'));
        img.dispatchEvent(new dom.window.Event('load'));
        assert.ok(slot.classList.contains('has-image'));
      }
      assert.equal(document.querySelectorAll('.hero-card-price').length, 5);
      if (game === 'mtg') {
        assert.equal(document.getElementById('heroCollection').textContent, 'First set');
        const params = new URL(requests.find(url => url.includes('/cards/search?'))).searchParams;
        assert.match(params.get('q'), /set:one.*r:mythic/);
        assert.equal(params.get('order'), 'name'); assert.equal(params.get('dir'), 'asc');
        assert.ok(!document.querySelector('#popularSetsGrid').textContent.includes('Future set'));
      }
      const namedCalls = requests.filter(url => url.includes('/cards/named')).length;
      const selector = document.querySelector('.lang-selector-select');
      selector.value = 'pt'; selector.dispatchEvent(new dom.window.Event('change'));
      assert.equal(document.getElementById('heroCardCredit'), null);
      assert.equal(requests.filter(url => url.includes('/cards/named')).length, namedCalls);
      slots[0].querySelector('img').dispatchEvent(new dom.window.Event('error'));
      if (game === 'pokemon') {
        assert.ok(slots[0].querySelector('img').src.endsWith('/low.webp'));
        slots[0].querySelector('img').dispatchEvent(new dom.window.Event('error'));
      }
      assert.equal(slots[0].querySelector('img'), null);
      assert.match(slots[0].textContent, /Imagem indisponível/);
      assert.deepEqual(errors, []);
    } finally { dom.window.close(); }
  }
});

test('all page headers display the original Team Sandwich logo', () => {
  for (const file of ['index.html', 'card.html', 'card-detail.html', 'competitive.html']) {
    const dom = new JSDOM(fs.readFileSync(file, 'utf8'));
    try {
      const document = dom.window.document;
      const logo = document.querySelector('.logo-link-header .header-logo');
      assert.ok(logo, `${file}: header logo`);
      assert.equal(logo.getAttribute('src'), 'assets/images/IMG_6262.jpg');
      assert.equal(logo.alt, 'Team Sandwich');
      assert.ok(fs.existsSync(path.resolve(logo.getAttribute('src'))));
      assert.equal(document.querySelector('.brand-mark'), null);
    } finally { dom.window.close(); }
  }
});

test('Pokemon home keeps illustrated cards and their prices when one named query fails', async () => {
  const { dom, requests, errors } = page('index.html', '?game=pokemon', { pokemonHomeFailures: ['Eevee'] });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelectorAll('.hero-card-price').length === 4
      && [...document.querySelectorAll('.hero-card-price')].every(element => element.textContent.includes('1.75')), 'partial Pokemon showcase and prices');
    assert.equal(document.querySelectorAll('.hero-card-back img').length, 4);
    assert.deepEqual([...document.querySelectorAll('.hero-card-name')].map(element => element.textContent), ['Pikachu', 'Charizard', 'Mewtwo', 'Blastoise']);
    assert.ok(!requests.some(url => url.includes('/cards/old-1')));
    assert.ok(requests.some(url => url.startsWith('/api/pokemon/cards?')));
    assert.ok(!requests.some(url => url.includes('api.tcgdex.net')));
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('Pokemon home exposes retry after total failure and recovers without reloading', async () => {
  const failures = ['Pikachu', 'Charizard', 'Eevee', 'Mewtwo', 'Blastoise'];
  const { dom, errors } = page('index.html', '?game=pokemon', { pokemonHomeFailures: failures });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.hero-card-stack button'), 'Pokemon home retry');
    assert.equal(document.querySelectorAll('.hero-card-item').length, 0);
    failures.splice(0);
    document.querySelector('.hero-card-stack button').click();
    await waitFor(() => document.querySelectorAll('.hero-card-back img').length === 5
      && [...document.querySelectorAll('.hero-card-price')].every(element => element.textContent.includes('1.75')), 'retried Pokemon home');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('catalog loads automatically, preserves imports/actions and applies exclusive game state', async () => {
  const { dom, requests, errors } = page('card.html');
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelectorAll('#resultado .card-img-link').length === 2, 'initial cards');
    assert.equal(requests.filter(url => url.includes('/cards/search?')).length, 1);
    await waitFor(() => document.querySelector('.card-price').textContent.includes('CAD'), 'CAD conversion');
    assert.match(document.querySelector('.card-price').textContent, /2\.80/);
    assert.equal(document.querySelector('.card-img-link').title, baseCard.name);
    assert.equal(document.querySelector('.card-img-link').getAttribute('aria-label'), baseCard.name);
    assert.equal(document.querySelector('.card-copy').textContent.includes(baseCard.name), false);
    const stores = document.querySelector('.card-price-row .toggle-btn');
    assert.equal(stores.getAttribute('aria-expanded'), 'false');
    stores.click(); assert.equal(stores.getAttribute('aria-expanded'), 'true');
    assert.equal(document.querySelector('.card-extra').style.display, 'block');
    stores.click(); assert.equal(stores.getAttribute('aria-expanded'), 'false');
    assert.ok(document.querySelector('.card-price-row .btn-wishlist svg'));
    assert.ok(document.querySelector('.card-price-row .btn-wishlist').getAttribute('aria-label'));
    assert.equal(document.querySelectorAll('.game-selector [aria-pressed="true"]').length, 1);
    assert.equal(document.querySelector('.game-selector [aria-pressed="true"]').textContent, 'Magic: The Gathering');
    assert.ok(document.querySelector('a[href*="view=lands"]'));
    assert.ok(document.getElementById('arquivoInput'));
    document.querySelector('.lang-selector-select').value = 'pt'; document.querySelector('.lang-selector-select').dispatchEvent(new dom.window.Event('change'));
    assert.equal(document.documentElement.lang, 'pt'); assert.equal(dom.window.localStorage.getItem('lang'), 'pt');
    assert.ok(document.querySelector('.card-price-row .btn-wishlist svg'), 'language updates preserve the action icon');
    assert.notEqual(document.querySelector('.card-price-row .btn-wishlist').getAttribute('aria-label'), 'wishlistAdd');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
test('catalog defaults to 45 cards and descending prices, including after clearing filters', async () => {
  const cards = [
    { ...baseCard, id: 'cheap', retailCents: 140, prices: { usd: '90.00' } },
    { ...baseCard, id: 'unknown', prices: { usd: null } },
    { ...baseCard, id: 'expensive', retailCents: 12600, prices: { usd: '1.00' } },
    { ...baseCard, id: 'middle', retailCents: 1680, prices: { usd: '12.00' } }
  ];
  const { dom, requests, errors } = page('card.html', '', { searchPages: [
    { object: 'list', data: cards, has_more: false, total_cards: cards.length }
  ] });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelectorAll('#resultado .card').length === 4, 'priced catalog');
    const order = () => [...document.querySelectorAll('#resultado .card')].map(card => card.dataset.printingId);
    await waitFor(() => order()[0] === 'expensive', 'retailer price sort');
    assert.equal(document.getElementById('perPageSelect').value, '45');
    assert.equal(document.getElementById('searchInfo').hidden, true);
    assert.deepEqual(order(), ['expensive', 'middle', 'cheap', 'unknown']);
    const query = new URL(requests.find(url => url.includes('/cards/search?'))).searchParams;
    assert.equal(query.get('order'), 'name'); assert.equal(query.get('dir'), 'asc');
    await dom.window.setFilterSort('price-asc');
    assert.deepEqual(order(), ['cheap', 'middle', 'expensive', 'unknown']);
    await dom.window.clearAllFilters();
    assert.deepEqual(order(), ['expensive', 'middle', 'cheap', 'unknown']);
    assert.equal(document.getElementById('filterClearBtn').style.display, 'none');
    assert.equal(requests.filter(url => url.includes('/cards/search?')).length, 1, 'changes to CAD order are local');
    await dom.window.setFilterSort('price-desc');
    assert.deepEqual(order(), ['expensive', 'middle', 'cheap', 'unknown']);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('pagination fetches more cards on demand without a load-more button', async () => {
  const firstBatch = Array.from({ length: 45 }, (_, index) => ({ ...baseCard, id: `print-${index}`, name: `Card ${index}` }));
  const secondBatch = Array.from({ length: 5 }, (_, index) => ({ ...baseCard, id: `next-${index}`, name: `Next ${index}` }));
  const { dom, requests, errors } = page('card.html', '', { searchPages: [
    { object: 'list', data: firstBatch, has_more: true, total_cards: 50 },
    { object: 'list', data: secondBatch, has_more: false, total_cards: 50 }
  ] });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelectorAll('#resultado .card-img-link').length === 45, 'first page');
    assert.equal(document.querySelector('#searchLoadControls button'), null);
    assert.equal(document.getElementById('searchLoadControls').hidden, true);
    assert.ok(!document.getElementById('searchLoadControls').textContent.includes('Filtering/sorting only loaded cards'));
    assert.equal(requests.filter(url => url.includes('/cards/search?')).length, 1);
    const next = document.querySelector('#pageNav .arrow-btn:last-of-type');
    assert.equal(next.disabled, false);
    next.click(); next.click();
    await waitFor(() => document.querySelector('.card-img-link')?.title === 'Next 0', 'remote page navigation');
    assert.equal(document.querySelectorAll('#resultado .card-img-link').length, 5);
    assert.equal(requests.filter(url => url.includes('/cards/search?')).length, 2);
    assert.equal(document.querySelector('#pageNav .arrow-btn:last-of-type').disabled, true);
    assert.equal(document.querySelector('#searchLoadControls button'), null);
    document.querySelector('#pageNav .arrow-btn').click();
    assert.equal(document.querySelector('.card-img-link').title, 'Card 0');
    assert.equal(requests.filter(url => url.includes('/cards/search?')).length, 2);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('catalog failures expose a working retry and clear skeletons', async () => {
  const current = page('card.html', '', { failure: true });
  try {
    const document = current.dom.window.document;
    await waitFor(() => document.querySelector('.load-error'), 'error state');
    assert.equal(document.querySelectorAll('.card-skeleton').length, 0);
    current.allowSearch(); document.querySelector('#searchLoadControls button').click();
    await waitFor(() => document.querySelector('.card-img-link'), 'retry result'); assert.deepEqual(current.errors, []);
  } finally { current.dom.window.close(); }
});

test('catalog and detail headline prices use the cheapest selected in-stock retailer, not the market reference', async () => {
  const offer = { storeId: '401games', storeName: '401 Games', currency: 'CAD', available: true, price: 4.25, url: 'https://store.401games.ca/products/test-card?variant=11', variant: 'NM' };
  const storeOffers = [{ ...offer, price: 0.25, available: false, url: 'https://store.401games.ca/products/test-card?variant=22' },
    offer, { ...offer, storeId: 'cardbrawlers', storeName: 'Card Brawlers', price: 1.99, url: 'https://cardbrawlers.com/products/test-card?variant=33' },
    { ...offer, price: 0.01, currency: 'USD' }];
  const catalog = page('card.html', '?game=onepiece&set=OP-01', { storeOffers });
  const details = page('card-detail.html', '?game=onepiece&id=sets~OP01-001~OP01-001', { storeOffers });
  try {
    await waitFor(() => catalog.dom.window.document.querySelector('.card-price')?.textContent.includes('1.99'), 'catalog store minimum');
    await waitFor(() => details.dom.window.document.querySelector('.primary-price-panel > strong')?.textContent.includes('1.99'), 'detail store minimum');
    assert.match(catalog.dom.window.document.querySelector('.card-price').title, /Card Brawlers/);
    assert.match(details.dom.window.document.querySelector('.store-price-source').textContent, /Card Brawlers/);
    assert.equal(details.dom.window.document.querySelector('.detail-store-item').href, storeOffers[2].url);
    for (const view of [catalog, details]) {
      const link = view.dom.window.document.querySelector('[data-store-id="401games"]');
      assert.equal(link.href, offer.url, 'quote and product link identify the same in-stock variant');
      assert.match(link.querySelector('.store-quote').textContent, /4\.25.*NM.*In stock/);
    }
    const checkbox = catalog.dom.window.document.querySelector('#storeList input[value="cardbrawlers"]');
    checkbox.checked = false; checkbox.dispatchEvent(new catalog.dom.window.Event('change', { bubbles: true }));
    await waitFor(() => catalog.dom.window.document.querySelector('.card-price')?.textContent.includes('4.25'), 'minimum after store deselection');
    assert.deepEqual([...catalog.errors, ...details.errors], []);
  } finally { catalog.dom.window.close(); details.dom.window.close(); }
});

test('next-page intent prefetches once without changing visible cards and reuses the result on navigation', async () => {
  const first = Array.from({ length: 45 }, (_, index) => ({ ...baseCard, id: `first-${index}`, name: `Card ${index}` }));
  const second = Array.from({ length: 45 }, (_, index) => ({ ...baseCard, id: `next-${index}`, name: `Next ${index}` }));
  const { dom, requests, errors } = page('card.html', '', { searchPages: [
    { data: first, has_more: true, total_cards: 135 },
    { data: second, has_more: true, total_cards: 135 },
    { data: [{ ...baseCard, id: 'last' }], has_more: false, total_cards: 135 }
  ] });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelectorAll('#resultado .card-img-link').length === 45, 'first visible page');
    // Wait for initial rates/stores to settle, then observe optional loading.
    await dom.window.eval('CardPrices.ready');
    await dom.window.loadStores();
    const image = document.querySelector('#resultado .card-img-link');
    const next = document.querySelector('#pageNav .arrow-btn:last-of-type');
    next.dispatchEvent(new dom.window.Event('pointerenter'));
    next.dispatchEvent(new dom.window.Event('focus'));
    await waitFor(() => requests.filter(url => url.includes('/cards/search?')).length === 2, 'one prefetched page');
    assert.equal(document.querySelector('#resultado .card-img-link'), image);
    assert.equal(document.querySelector('.card-skeleton'), null);
    await dom.window.loadNextCards();
    assert.equal(document.querySelector('#resultado .card-img-link'), image);
    await dom.window.goToPage(2);
    assert.equal(document.querySelector('.card-img-link').title, 'Next 0');
    assert.equal(requests.filter(url => url.includes('/cards/search?')).length, 2);
    assert.equal(document.getElementById('searchLoadControls').hidden, true);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
test('game selector disables Pokémon when no validated adapter is registered', async () => {
  const { dom, errors } = page('card.html', '', { disablePokemon: true });
  try {
    await waitFor(() => dom.window.document.querySelector('.game-selector'), 'game selector');
    const buttons = dom.window.document.querySelectorAll('.game-selector button');
    assert.equal(buttons[1].disabled, true); assert.equal(buttons[0].getAttribute('aria-pressed'), 'true'); assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
test('Pokémon search stays separate, hides Magic filters and enriches only visible prices', async () => {
  const { dom, requests, errors } = page('card.html', '?game=pokemon&name=Tangela');
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.card-price')?.textContent.includes('1.75'), 'Pokémon CAD price enrichment');
    assert.ok(requests.some(url => url.startsWith('/api/pokemon/cards?')));
    assert.ok(!requests.some(url => url.includes('scryfall')));
    assert.equal(document.querySelectorAll('.game-selector [aria-pressed="true"]').length, 1);
    assert.equal(document.querySelector('.game-selector [aria-pressed="true"]').textContent, 'Pokémon TCG');
    assert.equal(document.querySelector('a[href*="view=lands"]'), null);
    assert.match(document.querySelector('.card-img-link').href, /game=pokemon/); assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
test('Pokemon restores detail artwork omitted by search and sends named sets in every price lookup', async () => {
  const { dom, requests, errors } = page('card.html', '?game=pokemon&name=Tangela', { pokemonSearchImage: false });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.card-img-link img') && document.querySelector('.card-price')?.textContent.includes('1.75'), 'Pokemon artwork and retailer prices');
    const image = document.querySelector('.card-img-link img');
    assert.equal(image.src, 'https://assets.tcgdex.net/en/sv/sv06/001/high.webp');
    image.dispatchEvent(new dom.window.Event('error'));
    assert.equal(image.src, 'https://assets.tcgdex.net/en/sv/sv06/001/low.webp');
    const lookups = requests.filter(url => url.startsWith('/api/store-price?'));
    assert.ok(lookups.length > 0);
    for (const url of lookups) {
      const params = new URL(url, 'http://localhost').searchParams;
      assert.equal(params.get('set'), 'Twilight Masquerade');
      assert.equal(params.get('setCode'), 'sv06');
    }
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('Pokémon retailer links follow enriched printings and keep store preferences separate from Magic', async () => {
  const magicStores = JSON.stringify(['cardhoarder']);
  const { dom, errors } = page('card.html', '?game=pokemon&name=Tangela', { local: { stores: magicStores } });
  let reopened;
  try {
    const document = dom.window.document;
    await waitFor(() => {
      const link = document.querySelector('.card [data-store-id="silvergoblin"]');
      return link && new URL(link.href).searchParams.get('set') === 'Twilight Masquerade';
    }, 'enriched Pokémon printing');
    // The printing is resolved before the separate retailer request starts.
    await waitFor(() => document.querySelector('.card [data-store-id="401games"] .store-quote'), 'quote for enriched printing');
    const links = [...document.querySelectorAll('.card [data-store-id]')];
    assert.deepEqual(links.map(link => link.dataset.storeId).sort(), JSON.parse(fs.readFileSync('data/stores.json', 'utf8')).filter(site => site.active && site.games.includes('pokemon') && site.searchUrlTemplate.pokemon).map(site => site.id).sort());
    for (const link of links.filter(link => link.dataset.storeId !== 'tcgplayer')) {
      const target = new URL(link.href);
      if (link.dataset.storeId === '401games') {
        assert.equal(target.href, 'https://store.401games.ca/products/test-card');
        assert.match(link.querySelector('.store-quote').textContent, /1.75.*In stock/);
        continue;
      }
      assert.equal(target.pathname, '/api/store-link');
      assert.equal(target.searchParams.get('name'), 'Tangela');
      assert.equal(target.searchParams.get('set'), 'Twilight Masquerade');
      assert.equal(Number(target.searchParams.get('number')), 1);
      assert.equal(link.target, '_blank'); assert.equal(link.rel, 'noopener noreferrer');
    }
    assert.equal(document.querySelector('#storeList input[value="cardhoarder"]'), null);
    assert.equal(document.querySelector('#storeList input[value="mtgtop8"]'), null);
    const checkbox = document.querySelector('#storeList input[value="silvergoblin"]');
    checkbox.checked = false; checkbox.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(document.querySelector('.card [data-store-id="silvergoblin"]'), null);
    assert.equal(dom.window.localStorage.getItem('stores'), magicStores);
    const selected = dom.window.localStorage.getItem('stores.pokemon');
    assert.ok(!JSON.parse(selected).includes('silvergoblin'));
    reopened = page('card.html', '?game=pokemon&name=Tangela', { local: { stores: magicStores, 'stores.pokemon': selected } });
    await waitFor(() => reopened.dom.window.document.querySelector('.card'), 'restored Pokémon catalog');
    assert.equal(reopened.dom.window.document.querySelector('.card [data-store-id="silvergoblin"]'), null);
    assert.deepEqual(errors, []); assert.deepEqual(reopened.errors, []);
  } finally { dom.window.close(); reopened?.dom.window.close(); }
});

test('Pokémon details offer Canadian store searches without representing converted prices as store quotes', async () => {
  const { dom, errors } = page('card-detail.html', '?game=pokemon&id=sv06-001', { rateFailure: true });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.detail-store-item'), 'Pokémon store links');
    const links = [...document.querySelectorAll('.detail-store-item')];
    assert.equal(links.length, JSON.parse(fs.readFileSync('data/stores.json', 'utf8')).filter(site => site.active && site.games.includes('pokemon') && site.searchUrlTemplate.pokemon).length);
    assert.match(document.querySelector('.detail-stores-section h3').textContent, /Canadian stores/);
    assert.match(document.querySelector('.detail-stores-title-group p').textContent, /Prices in CAD/);
    await waitFor(() => document.querySelector('.primary-price-panel > strong').textContent.includes('1.75'), 'retailer price');
    const target = new URL(links.find(link => link.dataset.storeId === 'facetoface').href);
    assert.equal(target.pathname, '/api/store-link');
    assert.equal(target.searchParams.get('name'), 'Tangela');
    assert.equal(target.searchParams.get('set'), 'Twilight Masquerade');
    assert.equal(target.searchParams.get('setCode'), 'sv06');
    assert.equal(links.find(link => link.dataset.storeId === '401games').href, 'https://store.401games.ca/products/test-card');
    const build = dom.window.eval('storeSearchUrl');
    const site = dom.window.eval('sites.find(site => site.id === "silvergoblin")');
    const name = 'Mr. Mime & Friends + #1 /?';
    const url = new URL(build(site, { game: 'pokemon', name, number: '001', collection: { name: 'Test & Set' } }));
    assert.equal(url.searchParams.get('q'), `${name} Test & Set 1`);
    assert.deepEqual([...url.searchParams.keys()], ['q', 'options[prefix]']);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('sold-out cards retain artwork, a direct store page and a clearly marked store price', async () => {
  const offer = { storeId: '401games', storeName: '401 Games', currency: 'CAD', price: 4.25,
    available: false, url: 'https://store.401games.ca/products/sold-out-card' };
  const { dom, errors } = page('card-detail.html', '?id=first-print&storeUnavailable=other', { storeOffers: [offer] });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('[data-store-id="401games"] .store-quote')?.textContent.includes('Out of stock'), 'sold-out quote');
    assert.ok(document.querySelector('.detail-card-img'));
    const link = document.querySelector('[data-store-id="401games"]');
    assert.equal(link.href, offer.url);
    assert.match(link.querySelector('.store-quote').textContent, /4.25.*Out of stock/);
    assert.match(document.querySelector('.primary-price-panel > strong').textContent, /4.25.*Out of stock/);
    assert.match(document.querySelector('[role="status"]').textContent, /card remains available here/);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('Pokemon catalog opens a searchable set directory instead of mixed cards', async () => {
  const { dom, requests, errors } = page('card.html', '?game=pokemon');
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('#pokemonSets a'), 'set directory');
    const link = document.querySelector('#pokemonSets a');
    assert.match(link.textContent, /Twilight Masquerade/);
    assert.equal(new URL(link.href).searchParams.get('set'), 'sv06');
    assert.equal(document.getElementById('searchTitle').textContent, 'All Collections');
    assert.equal(document.querySelector('.results-section').hidden, true);
    assert.ok(!requests.some(url => url.includes('/cards?')));
    const input = document.getElementById('pokemonSetSearch');
    input.value = 'unknown'; input.dispatchEvent(new dom.window.Event('input'));
    assert.equal(document.querySelectorAll('#pokemonSets a').length, 0);
    input.value = 'sv06'; input.dispatchEvent(new dom.window.Event('input'));
    assert.equal(document.querySelectorAll('#pokemonSets a').length, 1);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('Pokemon set pages scope remote cards by set and display the collection name', async () => {
  const { dom, requests, errors } = page('card.html', '?game=pokemon&set=sv06&category=Pokemon');
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.card-img-link'), 'set cards');
    const url = new URL(requests.find(url => url.includes('/cards?')), 'http://localhost');
    assert.equal(url.searchParams.get('set.id'), 'eq:sv06');
    assert.equal(url.searchParams.get('category'), 'eq:Pokemon');
    assert.equal(document.getElementById('pokemonSetFilter').value, 'sv06');
    assert.equal(document.getElementById('pokemonCategoryFilter').value, 'Pokemon');
    assert.match(document.getElementById('searchTitle').textContent, /Twilight Masquerade/);
    assert.equal(document.getElementById('pokemonSets'), null);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('Pokemon directory failures offer retry without loading mixed cards', async () => {
  const { dom, requests, errors } = page('card.html', '?game=pokemon', { pokemonFailure: true });
  try {
    await waitFor(() => dom.window.document.querySelector('.pokemon-set-status button'), 'set retry');
    assert.ok(!requests.some(url => url.includes('/cards?')));
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('details and printing comparisons only show real store quotes, even with a foil market value', async () => {
  const { dom, errors } = page('card-detail.html', '?id=second-print');
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelectorAll('.printing-price-row').length === 2, 'printing comparisons');
    await waitFor(() => document.querySelector('.primary-price-panel > strong').textContent === 'No offers found', 'store search complete');
    assert.doesNotMatch(document.querySelector('.primary-price-panel').textContent, /General reference|11\.20|TCGplayer/);
    assert.doesNotMatch(document.querySelector('.printing-prices').textContent, /General reference|11\.20/);
    assert.match(document.querySelector('.printing-prices').textContent, /CAD.*2\.80/);
    assert.equal(document.querySelector('.primary-price-panel').nextElementSibling, document.querySelector('.detail-stores-section'));
    assert.equal(document.querySelector('.detail-stores-section h3').textContent, 'Store availability');
    assert.equal(document.querySelector('.detail-store-cta'), null);
    for (const link of document.querySelectorAll('.detail-store-item')) {
      assert.ok(link.getAttribute('aria-label'));
      assert.equal(link.querySelector('svg'), null);
      assert.ok(link.querySelector('img') || link.querySelector('.detail-store-name')?.textContent);
    }
    assert.match(document.querySelector('.primary-price-panel').textContent, /two #1/); assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('CAD offers link directly to the quoted product and do not depend on exchange rates', async () => {
  const { dom, requests, errors } = page('card-detail.html', '?id=first-print', { rateFailure: true });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.primary-price-panel > strong')?.textContent.includes('2.80'), 'CAD retailer price without exchange rate');
    assert.equal(document.querySelector('.exchange-rate-note'), null);
    assert.equal(new URL(document.querySelector('.detail-store-item').href).pathname, '/products/test-card');
    const priceRequest = requests.find(url => url.startsWith('/api/store-price?') && url.includes('printingId=first-print'));
    assert.equal(new URL(priceRequest, 'http://localhost').searchParams.get('setCode'), 'one');
    assert.equal(new URL(document.querySelector('[data-store-id="silvergoblin"]').href).searchParams.get('setCode'), 'one');
    assert.equal(document.querySelector('.variant-prices'), null);
    assert.match(document.querySelector('.store-price-source').textContent, /401 Games.*In stock/);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
test('Lands uses the common catalog and sends explicit cycle membership to Scryfall', async () => {
  const { dom, requests, errors } = page('card.html', '?view=lands');
  try {
    await waitFor(() => dom.window.document.querySelector('.card-img-link'), 'land results');
    const url = new URL(requests.find(url => url.includes('/cards/search?') && new URL(url).searchParams.get('q').includes('t:land'))); assert.match(url.searchParams.get('q'), /!"Arid Mesa"/);
    assert.equal(dom.window.document.querySelectorAll('.land-cycle-tile').length, 14);
    await waitFor(() => dom.window.document.querySelectorAll('.land-cycle-tile img').length === 14, 'land reference images');
    assert.equal(dom.window.document.getElementById('searchInfo').hidden, true);
    assert.equal(dom.window.document.getElementById('landSort'), null);
    const reference = requests.find(url => url.includes('/cards/search?') && new URL(url).searchParams.get('q').startsWith('!"Wooded Foothills"'));
    assert.ok(reference);
    assert.equal(new URL(reference).searchParams.get('order'), 'released');
    assert.equal(new URL(reference).searchParams.get('dir'), 'desc');
    const shock = dom.window.document.querySelector('[data-cycle="shock"]');
    shock.click();
    await waitFor(() => requests.some(url => url.includes('/cards/search?') && new URL(url).searchParams.get('q').includes('Hallowed Fountain')), 'shock selection');
    await waitFor(() => dom.window.document.getElementById('resultado').getAttribute('aria-busy') === 'false', 'shock results loaded');
    assert.equal(shock.getAttribute('aria-pressed'), 'true');
    assert.equal(dom.window.document.querySelector('[data-cycle="fetch"]').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
test('Pokémon details preserve source rarity and distinguish same-name cards from functional reprints', async () => {
  const { dom, errors } = page('card-detail.html', '?game=pokemon&id=sv06-001');
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.printing-price-row'), 'Pokémon printing comparisons');
    assert.equal(document.querySelector('.detail-rarity-chip').textContent, 'Rare Holo');
    assert.match(document.querySelector('.printing-prices h2').textContent, /rules may differ/);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
test('competitive page loads real-provider schemas, filters standings, analyzes and copies imports', async () => {
  const { dom, errors } = page('competitive.html', '?game=pokemon');
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.tournament-card'), 'tournament');
    document.querySelector('.tournament-card button').click();
    await waitFor(() => document.querySelector('.standings-row'), 'standings');
    document.getElementById('tournamentFormat').value = 'STANDARD';
    document.getElementById('analysisFilters').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.match(document.getElementById('frequencyRanking').textContent, /100.0%/);
    document.getElementById('playerSearch').value = 'absent'; document.getElementById('playerSearch').dispatchEvent(new dom.window.Event('input'));
    assert.equal(document.querySelectorAll('.tournament-card').length, 0);
    document.getElementById('pasteDeck').value = 'Deck\n4 Tangela (TWM) 1'; document.getElementById('pasteDeckForm').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.equal(document.getElementById('deckDialog').open, true);
    document.getElementById('copyDeck').click(); await waitFor(() => dom.window.copiedText, 'clipboard'); assert.match(dom.window.copiedText, /4 Tangela \(twm\) 1/);
    await waitFor(() => document.querySelector('#deckImages figure'), 'imported deck images');
    await waitFor(() => /CAD.*7\.00/.test(document.getElementById('deckPrice').textContent), 'deck price');
    document.getElementById('closeDeck').click();
    assert.match(document.getElementById('deckOrigin').textContent, /User import/); assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
test('two pasted decklists become available for comparison without tournament results', async () => {
  const { dom, errors } = page('competitive.html');
  try {
    const document = dom.window.document;
    await waitFor(() => document.getElementById('tournamentStatus').textContent.includes('TOPDECK_API_KEY'), 'unconfigured source');
    const form = document.getElementById('pasteDeckForm');
    assert.equal(document.getElementById('compareButton').disabled, true);
    document.getElementById('importDeckName').value = 'First local deck';
    document.getElementById('pasteDeck').value = 'Deck\n4 Lightning Bolt\n2 Counterspell';
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    document.getElementById('closeDeck').click();
    document.getElementById('importDeckName').value = 'Second local deck';
    document.getElementById('pasteDeck').value = 'Deck\n2 Lightning Bolt\n1 Sol Ring';
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    document.getElementById('closeDeck').click();
    assert.equal(document.getElementById('compareButton').disabled, false);
    assert.equal(document.getElementById('compareFirst').selectedOptions[0].textContent, 'First local deck');
    assert.equal(document.getElementById('compareSecond').selectedOptions[0].textContent, 'Second local deck');
    document.getElementById('compareButton').click();
    const rows = [...document.querySelectorAll('.comparison-table tbody tr')];
    const bolt = rows.find(row => row.textContent.includes('Lightning Bolt'));
    assert.deepEqual([...bolt.querySelectorAll('td')].map(cell => cell.textContent), ['4', '2']);
    assert.deepEqual([...document.querySelectorAll('.comparison-summary strong')].map(node => node.textContent), ['1', '1', '1']);
    document.getElementById('comparisonLoad').click();
    assert.match(document.getElementById('comparisonLoadStatus').textContent, /TOPDECK_API_KEY/);
    assert.deepEqual(errors, []);
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});

test('deck comparison visually separates shared and exclusive cards with counts and sections', async () => {
  const players = [
    { ...standings[0], player: 'one', name: 'Player One', decklist: { pokemon: [{ name: 'Tangela', count: 4, set: 'TWM', number: '1' }, { name: 'Oddish', count: 2, set: 'TWM', number: '2' }] } },
    { ...standings[0], player: 'two', name: 'Player Two', placing: 2, decklist: { pokemon: [{ name: 'Tangela', count: 2, set: 'TWM', number: '1' }, { name: 'Pikachu', count: 3, set: 'TWM', number: '3' }] } }
  ];
  const { dom, errors } = page('competitive.html', '?game=pokemon', { standingsData: players });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.tournament-card button'), 'tournament');
    document.querySelector('.tournament-card button').click();
    await waitFor(() => document.getElementById('compareSecond').options.length === 2, 'decks for comparison');
    document.getElementById('compareButton').click();
    const summary = [...document.querySelectorAll('.comparison-summary strong')].map(node => node.textContent);
    assert.deepEqual(summary, ['1', '1', '1']);
    const rows = [...document.querySelectorAll('.comparison-table tbody tr')];
    const tangela = rows.find(row => row.textContent.includes('Tangela'));
    assert.deepEqual([...tangela.querySelectorAll('td')].map(cell => cell.textContent), ['4', '2']);
    assert.ok(tangela.querySelector('.is-higher'));
    assert.equal(rows.length, 3);
    await waitFor(() => document.querySelector('.comparison-art img'), 'comparison image');
    assert.deepEqual(errors, []);
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});

test('deck comparison shows four large rows at a time and navigates without losing counts', async () => {
  const names = ['Alpha', 'Beta', 'Delta', 'Epsilon', 'Gamma', 'Zeta'];
  const players = [
    { ...standings[0], player: 'one', name: 'Player One', decklist: { pokemon: names.map((name, index) => ({ name, count: index + 1, set: 'TWM', number: String(index + 1) })) } },
    { ...standings[0], player: 'two', name: 'Player Two', placing: 2, decklist: { pokemon: [{ name: 'Alpha', count: 2, set: 'TWM', number: '1' }] } }
  ];
  const { dom, errors } = page('competitive.html', '?game=pokemon', { standingsData: players });
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.tournament-card button'), 'tournament');
    document.querySelector('.tournament-card button').click();
    await waitFor(() => document.getElementById('compareSecond').options.length === 2, 'decks');
    document.getElementById('compareButton').click();
    const visibleRows = () => [...document.querySelectorAll('.comparison-table tbody tr')].filter(row => !row.hidden);
    const nav = document.querySelector('.comparison-pagination');
    const [previous, next] = nav.querySelectorAll('button');
    assert.equal(visibleRows().length, 4);
    assert.equal(previous.disabled, true);
    assert.match(nav.textContent, /1.*4 \/ 6/);
    next.click();
    assert.equal(visibleRows().length, 2);
    assert.match(nav.textContent, /5.*6 \/ 6/);
    assert.equal(next.disabled, true);
    assert.ok(visibleRows().some(row => row.textContent.includes('Zeta')));
    previous.click();
    assert.equal(visibleRows().length, 4);
    assert.ok(visibleRows().some(row => row.textContent.includes('Alpha')));
    assert.deepEqual(errors, []);
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});

test('card frequency search loads available standings and reports decks and copies', async () => {
  const { dom, requests, errors } = page('competitive.html', '?game=pokemon');
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.tournament-card'), 'tournament');
    assert.equal(requests.filter(url => url.includes('/standings')).length, 0);
    const input = document.getElementById('analysisCardSearch');
    input.value = 'tAnGeLa';
    document.getElementById('analysisFilters').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await waitFor(() => /4 total copies/.test(document.getElementById('frequencyRanking').textContent), 'card statistics');
    const text = document.getElementById('frequencyRanking').textContent;
    assert.match(text, /Tangela/); assert.match(text, /1\/1 decks/); assert.match(text, /100\.0%/);
    assert.equal(requests.filter(url => url.includes('/standings')).length, 1);
    input.value = 'Nonexistent card';
    document.getElementById('analysisFilters').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await waitFor(() => /No matching cards/.test(document.getElementById('frequencyRanking').textContent), 'no match');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('competitive defaults to Modern and requests the selected date period', async () => {
  const { dom, requests, errors } = page('competitive.html');
  try {
    const document = dom.window.document;
    await waitFor(() => requests.some(url => url.startsWith('/api/topdeck/tournaments?')), 'initial request');
    assert.equal(document.getElementById('tournamentFormat').value, 'Modern');
    assert.equal(document.getElementById('tournamentGame'), null);
    assert.equal(document.querySelectorAll('[data-period]').length, 4);
    assert.equal(document.querySelector('input[type=date]'), null);
    const button = document.querySelector('[data-period="5d"]'); button.click();
    await waitFor(() => requests.filter(url => url.startsWith('/api/topdeck/tournaments?')).length === 2, 'period request');
    const params = new URL(requests.filter(url => url.startsWith('/api/topdeck/tournaments?')).at(-1), 'http://localhost').searchParams;
    assert.equal(params.get('format'), 'Modern');
    assert.equal((Date.parse(params.get('end')) - Date.parse(params.get('start'))) / 86400000, 4);
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('a published deck opens a clickable visual list and transfers its exact cards', async () => {
  const { dom, errors } = page('competitive.html', '?game=pokemon');
  try {
    const document = dom.window.document;
    await waitFor(() => document.querySelector('.tournament-card button'), 'tournament');
    document.querySelector('.tournament-card button').click();
    await waitFor(() => document.querySelector('.standings-deck-preview img'), 'deck thumbnail');
    const preview = document.querySelector('.standings-deck-preview');
    assert.equal(preview.tagName, 'A');
    assert.equal(preview.getAttribute('href'), '#deckDialog');
    assert.equal(preview.querySelector('img').alt, 'Tangela');
    assert.equal(preview.querySelector('.deck-thumbnail-quantity').textContent, '× 4');
    preview.click();
    assert.equal(document.getElementById('deckDialog').open, true);
    assert.match(document.getElementById('deckImages').textContent, /Tangela/);
    assert.equal(document.getElementById('deckText').hidden, true);
    assert.equal(document.getElementById('deckPrice').hidden, true);
    await waitFor(() => document.querySelector('#deckImages img'), 'deck artwork');
    assert.equal(document.getElementById('openDeckSearch').tagName, 'A');
    assert.equal(new URL(document.getElementById('openDeckSearch').href).searchParams.get('game'), 'pokemon');
    document.getElementById('openDeckSearch').click();
    const stored = JSON.parse(dom.window.sessionStorage.getItem('fileCards'));
    assert.equal(stored.fromCompetition, true);
    assert.equal(stored.entries[0].name, 'Tangela');
    assert.equal(stored.entries[0].quantity, 4);
    assert.equal(stored.entries[0].set, 'TWM');
    assert.equal(stored.entries[0].number, '1');
    assert.ok(errors.every(error => /navigation/i.test(error.message)));
  } finally { dom.window.close(); }
});

test('Magic tournaments report the missing credential with no fictitious cards', async () => {
  const { dom, errors } = page('competitive.html');
  try {
    await waitFor(() => dom.window.document.getElementById('tournamentStatus').textContent.includes('TOPDECK_API_KEY'), 'configuration notice');
    assert.equal(dom.window.document.querySelectorAll('.tournament-card').length, 0); assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('every catalog page restores the chosen language and updates content and both selectors', async () => {
  for (const file of ['index.html', 'card.html', 'card-detail.html', 'competitive.html']) {
    const { dom, errors } = page(file, '', { lang: 'pt' });
    try {
      const document = dom.window.document;
      await waitFor(() => document.querySelector('.catalog-nav a')?.textContent, `${file}: navigation`);
      if (file === 'index.html') await waitFor(() => document.querySelector('#popularSetsGrid .popular-set-card'), 'home sets');
      assert.equal(document.documentElement.lang, 'pt', file);
      const labels = { pt: 'Início', es: 'Inicio', fr: 'Accueil', de: 'Startseite', en: 'Home' };
      const login = { pt: 'Entrar', es: 'Iniciar sesión', fr: 'Connexion', de: 'Anmelden', en: 'Login' };
      for (const lang of ['de', 'es', 'fr', 'en', 'pt']) {
        const selector = document.querySelector('.sidebar-lang-select') || document.querySelector('.lang-selector-select');
        selector.value = lang; selector.dispatchEvent(new dom.window.Event('change'));
        assert.equal(document.documentElement.lang, lang, file);
        assert.equal(dom.window.localStorage.getItem('lang'), lang);
        assert.equal(document.querySelector('.catalog-nav a').textContent, labels[lang]);
        assert.equal(document.querySelector('#headerUserActions a').textContent, login[lang]);
        for (const select of document.querySelectorAll('.lang-selector-select, .sidebar-lang-select')) {
          assert.equal(select.value, lang); assert.equal(select.options.length, 5);
        }
        const locale = dom.window.eval('I18N');
        assert.equal(document.title, locale.t(document.querySelector('title').dataset.i18n));
        if (file === 'index.html') assert.equal(document.querySelector('.hero-subtitle'), null);
        if (file === 'card-detail.html') assert.equal(document.querySelector('.detail-loading-state h3').textContent, locale.t('noCardSpecifiedTitle'));
      }
      assert.deepEqual(errors, [], file);
    } finally { dom.window.close(); }
  }
});

test('expanded games render directories, exact printing details and no Magic legality or tournament claims', async () => {
  for (const [game, id, set] of [['onepiece', 'sets~OP01-001~OP01-001', 'OP-01'], ['yugioh', '46986414~SDY-006~Ultra%20Rare', 'Starter Deck Yugi']]) {
    const directory = page('card.html', `?game=${game}`);
    const details = page('card-detail.html', `?game=${game}&id=${encodeURIComponent(id)}`);
    const catalog = page('card.html', `?game=${game}&set=${encodeURIComponent(set)}`);
    try {
      await waitFor(() => directory.dom.window.document.querySelector('#pokemonSets a'), 'new game directory');
      await waitFor(() => details.dom.window.document.querySelector('.primary-price-panel'), 'new game details');
      await waitFor(() => catalog.dom.window.document.querySelector('.card[data-printing-id]'), 'new game set');
      assert.equal(catalog.dom.window.document.querySelector('.game-selector [aria-pressed="true"]').textContent, game === 'onepiece' ? 'One Piece' : 'Yu-Gi-Oh!');
      assert.equal(details.dom.window.document.querySelectorAll('.legality-item').length, 0);
      assert.equal(catalog.dom.window.document.querySelector('.catalog-nav [data-i18n="competitive"]'), null);
      assert.match(details.dom.window.document.querySelector('.primary-price-panel > strong').textContent, /2\.80/);
      assert.match(catalog.dom.window.document.querySelector('.card-price').textContent, /2\.80/);
      if (game === 'onepiece') {
        assert.match(directory.dom.window.document.querySelector('#pokemonSets .set-symbol img').getAttribute('src'), /^assets\/images\/onepiece\/sets\/OP-01\./);
        for (const [dom, selector] of [[catalog.dom, '.card-img-link img'], [details.dom, '.detail-card-img']]) {
          const image = dom.window.document.querySelector(selector);
          image.dispatchEvent(new dom.window.Event('error'));
          assert.equal(image.getAttribute('src'), 'https://en.onepiece-cardgame.com/images/cardlist/card/OP01-001.png');
          image.dispatchEvent(new dom.window.Event('error'));
          assert.equal(image.isConnected, false);
          assert.ok(dom.window.document.querySelector('.card-image-placeholder'));
        }
        for (const id of ['401games', 'cardbrawlers', 'omggames', 'locallegends']) {
          const logo = details.dom.window.document.querySelector(`[data-store-id="${id}"] img`);
          assert.ok(logo, `One Piece store logo: ${id}`);
          assert.match(logo.getAttribute('src'), /^assets\/images\/stores\//);
        }
      }
      if (game === 'yugioh') {
        assert.match(catalog.dom.window.document.querySelector('.card-img-link img').getAttribute('src'), /46986414\.jpg$/);
        const symbol = directory.dom.window.document.querySelector('#pokemonSets .set-symbol');
        const image = symbol.querySelector('img');
        assert.equal(image.getAttribute('src'), '/api/yugioh/sets/SDY.jpg');
        image.dispatchEvent(new directory.dom.window.Event('load'));
        assert.equal(image.style.visibility, 'visible'); assert.equal(symbol.querySelector('span').hidden, true);
        image.dispatchEvent(new directory.dom.window.Event('error'));
        assert.equal(symbol.querySelector('span').hidden, false); assert.equal(symbol.textContent, 'SDY');
      }
      assert.deepEqual([...directory.errors, ...details.errors, ...catalog.errors], []);
    } finally { directory.dom.window.close(); details.dom.window.close(); catalog.dom.window.close(); }
  }
});

test('missing store offers never show general Yu-Gi-Oh market references in shopping views', async () => {
  const catalog = page('card.html', '?game=yugioh&set=Starter%20Deck%20Yugi', { ygoMissingPrintingPrice: true, lang: 'pt', storeOffers: [] });
  const details = page('card-detail.html', '?game=yugioh&id=46986414~SDY-006~Ultra%2520Rare', { ygoMissingPrintingPrice: true, lang: 'pt', storeOffers: [] });
  try {
    await waitFor(() => catalog.dom.window.document.querySelector('.card-price'), 'fallback catalog price');
    await waitFor(() => details.dom.window.document.querySelector('.primary-price-panel > strong'), 'fallback detail price');
    for (const text of [catalog.dom.window.document.querySelector('.card-price').textContent, details.dom.window.document.querySelector('.primary-price-panel > strong').textContent]) {
      assert.equal(text, 'Nenhuma oferta encontrada');
    }
    assert.doesNotMatch(details.dom.window.document.getElementById('detailContainer').textContent, /Referência geral|General reference/);
    assert.deepEqual([...catalog.errors, ...details.errors], []);
  } finally { catalog.dom.window.close(); details.dom.window.close(); }
});

test('store filters preserve hidden selections without bulk-loading the catalog', async () => {
  const { dom, requests, errors } = page('card.html', '', { searchPages: [
    { data: [baseCard], has_more: true, total_cards: 2 },
    { data: [otherCard], has_more: false, total_cards: 2 }
  ] });
  try {
    await waitFor(() => dom.window.document.querySelector('.card[data-printing-id]') && dom.window.document.querySelector('#storeList input[value="facetoface"]'), 'catalog and store directory');
    assert.equal(dom.window.document.querySelectorAll('.card[data-printing-id]').length, 1);
    assert.equal(requests.filter(url => url.includes('/cards/search?')).length, 1);
    assert.equal(dom.window.document.querySelector('#searchLoadControls button'), null);
    const name = dom.window.document.querySelector('.store-filters input');
    name.value = 'Silver Goblin'; name.dispatchEvent(new dom.window.Event('input'));
    assert.equal(dom.window.document.querySelectorAll('#storeList input[type="checkbox"]').length, 1);
    const box = dom.window.document.querySelector('#storeList input[type="checkbox"]');
    box.checked = false; box.dispatchEvent(new dom.window.Event('change'));
    const saved = JSON.parse(dom.window.localStorage.getItem('stores'));
    assert.ok(saved.includes('facetoface')); assert.ok(!saved.includes('silvergoblin'));
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('language changes translate loaded errors, land cycles and competitive deck prices without reloading', async () => {
  const catalog = page('card.html', '', { failure: true });
  const lands = page('card.html', '?view=lands', { lang: 'pt' });
  const competitive = page('competitive.html', '?game=pokemon');
  try {
    await waitFor(() => catalog.dom.window.document.querySelector('.load-error'), 'catalog failure');
    const document = competitive.dom.window.document;
    await waitFor(() => document.querySelector('.tournament-card'), 'tournament');
    document.getElementById('pasteDeck').value = '4 Tangela';
    document.getElementById('pasteDeckForm').dispatchEvent(new competitive.dom.window.Event('submit', { cancelable: true }));
    await waitFor(() => document.getElementById('deckPrice').textContent.includes('copies priced'), 'deck pricing');
    for (const current of [catalog, lands, competitive]) {
      const selector = current.dom.window.document.querySelector('.lang-selector-select');
      selector.value = 'pt'; selector.dispatchEvent(new current.dom.window.Event('change'));
    }
    assert.match(catalog.dom.window.document.querySelector('.load-error').textContent, /indisponível/);
    assert.equal(catalog.dom.window.document.querySelector('#searchLoadControls button').textContent, 'Tentar novamente');
    assert.equal(lands.dom.window.document.querySelector('[data-cycle="fast"] span').textContent, 'Terrenos rápidos');
    assert.equal(lands.dom.window.document.title, 'Terrenos — Team Sandwich');
    assert.match(document.getElementById('deckPrice').textContent, /cópias com preço/);
    assert.match(document.querySelector('#deckImages figcaption').textContent, /Deck principal/);
    assert.equal(document.getElementById('pasteDeck').value, '4 Tangela');
    assert.match(document.getElementById('tournamentSource').textContent, /Fonte:/);
    assert.match(document.getElementById('tournamentStatus').textContent, /campeonatos carregados/);
    assert.equal(document.getElementById('deckDialog').open, true);
    assert.deepEqual([...catalog.errors, ...lands.errors, ...competitive.errors], []);
  } finally { catalog.dom.window.close(); lands.dom.window.close(); competitive.dom.window.close(); }
});

test('CAD ties, absent quotes and duplicate remote rows preserve page membership until the user requests a combined sort', async () => {
  const items = Array.from({ length: 18 }, (_, i) => ({ ...baseCard, id: 'p' + i,
    retailCents: i >= 15 ? 10000 : 200, prices: { usd: '10.00' } }));
  items[1] = { ...otherCard, id: 'p1' };
  const { dom, requests, errors } = page('card.html', '', { searchPages: [
    { data: [...items, items[5]], has_more: false, total_cards: 18 }
  ] });
  try {
    const document = dom.window.document;
    const ids = () => [...document.querySelectorAll('#resultado .card')].map(node => node.dataset.printingId);
    await waitFor(() => ids().length === 18 && ids()[0] === 'p15', 'all loaded prices');
    const select = document.getElementById('perPageSelect');
    select.value = '15';
    select.dispatchEvent(new dom.window.Event('change'));
    const first = ids();
    assert.equal(first.at(-1), 'p1');
    assert.deepEqual(first.slice(0, 3), ['p0', 'p2', 'p3']);
    await dom.window.goToPage(2);
    assert.deepEqual(ids(), ['p15', 'p16', 'p17']);
    assert.equal(new Set([...first, ...ids()]).size, 18);
    await dom.window.goToPage(1);
    assert.deepEqual(ids(), first);
    document.querySelector('.price-scope button').click();
    assert.deepEqual(ids().slice(0, 3), ['p15', 'p16', 'p17']);
    assert.equal(requests.filter(url => url.startsWith('/api/store-price?')).length, 18);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('an open catalog revokes expired offers and direct links without initiating a background refresh', async () => {
  const { dom, errors, requests } = page('card.html', '', { local: { stores: JSON.stringify(['401games']) } });
  try {
    const { document } = dom.window;
    await waitFor(() => document.querySelector('.card-price[data-price-kind="store"]'), 'fresh quote');
    const element = document.querySelector('.card-price[data-price-kind="store"]');
    const card = element.closest('.card');
    const link = card.querySelector('[data-store-id="401games"]');
    assert.match(link.href, /products\/test-card/);
    const count = () => requests.filter(url => url.startsWith('/api/store-price?')).length;
    const initial = count();
    Object.defineProperty(document, 'hidden', { value: false });
    dom.window.Date.now = () => Date.now() + 601000;
    dom.window.dispatchEvent(new dom.window.Event('pageshow'));
    assert.equal(element.dataset.priceKind, 'stale');
    assert.doesNotMatch(element.textContent, /CAD/);
    assert.equal(link.querySelector('.store-quote'), null);
    assert.equal(new URL(link.href).pathname, '/api/store-link');
    assert.ok(card.querySelector('.price-retry'));
    assert.equal(count(), initial);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('an imported catalog counts unloaded sideboard copies and prices their exact finish when loaded', async () => {
  const list = ['2 ' + baseCard.name + ' (ONE) 1', 'SB: 1 ' + baseCard.name + ' (ONE) 1 *F*'];
  const { dom, errors } = page('card.html', '?source=file', { session: { fileCards: JSON.stringify(list) } });
  try {
    const { document } = dom.window;
    const subtotal = () => document.querySelector('#searchLoadControls .market-reference')?.textContent || '';
    await waitFor(() => subtotal().includes('2/3'), 'partial imported estimate');
    assert.match(subtotal(), /Partial subtotal.*CAD.*5\.60/);
    document.querySelector('#searchLoadControls button').click();
    await waitFor(() => subtotal().includes('3/3'), 'sideboard estimate');
    assert.match(subtotal(), /Estimated deck total.*CAD.*11\.20/);
    assert.ok(document.querySelector('.card[data-quote-finish="foil"]'));
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
