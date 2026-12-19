
const requestedGame = new URLSearchParams(window.location.search).get('game') || 'mtg';
try { CardData.selectGame(requestedGame); } catch { CardData.selectGame('mtg'); }

function gameUrl(path, params = {}) {
  const url = new URL(path, window.location.href);
  url.searchParams.set('game', CardData.game);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
}

function createSetSymbol(set) {
  const symbol = document.createElement('span');
  symbol.className = `popular-set-code set-symbol${CardData.game === 'mtg' ? ' set-symbol-mtg' : CardData.game === 'onepiece' ? ' set-symbol-onepiece' : ''}`;
  symbol.setAttribute('aria-hidden', 'true');
  const fallback = document.createElement('span'); fallback.textContent = '◇'; symbol.append(fallback);
  if (['yugioh', 'onepiece'].includes(CardData.game) && set.symbol_code) fallback.textContent = set.symbol_code.replace('family:', '');
  if (typeof set.icon_svg_uri === 'string' && (/^https:\/\//i.test(set.icon_svg_uri) || /^\/api\/yugioh\/sets\/[A-Za-z0-9_-]+\.jpg$/.test(set.icon_svg_uri) || /^assets\/images\/onepiece\/[A-Z0-9_./-]+\.(?:png|jpg|webp)$/i.test(set.icon_svg_uri))) {
    const image = document.createElement('img');
    image.alt = ''; image.width = 32; image.height = 32; image.loading = 'lazy'; image.style.visibility = 'hidden';
    image.onload = () => { fallback.hidden = true; image.style.visibility = 'visible'; };
    image.onerror = () => { image.remove(); fallback.hidden = false; };
    image.src = set.icon_svg_uri; symbol.append(image);
  }
  return symbol;
}

function handleCardImageError(image, card, onUnavailable) {
  const fallback = card.images?.fallback;
  let tried = false;
  image.onerror = () => {
    if (!tried && fallback && image.getAttribute('src') !== fallback) {
      tried = true; image.src = fallback; return;
    }
    image.onerror = null;
    if (onUnavailable) onUnavailable();
    else {
      const placeholder = document.createElement('span'); placeholder.className = 'card-image-placeholder';
      I18N.bind(placeholder, 'imageUnavailable'); image.replaceWith(placeholder);
    }
  };
}

function initGameNavigation() {
  const header = document.querySelector('.header');
  if (!header) return;
  if (!document.getElementById('headerUserActions')) {
    const actions = document.createElement('div');
    actions.id = 'headerUserActions';
    actions.className = 'user-actions';
    header.append(actions);
  }
  const group = document.createElement('div');
  group.className = 'game-selector';
  group.setAttribute('role', 'group');
  group.dataset.i18nAria = 'game';
  for (const [game, label] of [['mtg', 'Magic: The Gathering'], ['pokemon', 'Pokémon TCG'], ['yugioh', 'Yu-Gi-Oh!'], ['onepiece', 'One Piece']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-pressed', String(CardData.game === game));
    try { CardData.provider(game); } catch { button.disabled = true; button.dataset.i18nTitle = 'unsupportedGame'; }
    button.onclick = () => { window.location.href = `card.html?game=${game}`; };
    group.append(button);
  }
  header.insertBefore(group, header.querySelector('.header-search-container'));
  const actionsRight = document.createElement('div');
  actionsRight.className = 'header-actions-right';
  const language = header.querySelector('.lang-selector') || header.querySelector('.lang-selector-select');
  if (language) actionsRight.append(language);
  actionsRight.append(document.getElementById('headerUserActions'));
  header.append(actionsRight);
  const nav = document.createElement('nav');
  nav.className = 'catalog-nav';
  nav.dataset.i18nAria = 'navigation';
  nav.innerHTML = `<div class="catalog-nav-links"><a href="${gameUrl('index.html')}" data-i18n="home"></a><a href="${gameUrl('card.html')}" data-i18n="catalog"></a>${CardData.game === 'mtg' ? '<a href="card.html?view=lands" data-i18n="lands">Lands</a>' : ''}<a href="${gameUrl('competitive.html')}" data-i18n="competitive"></a></div><span class="card-language-note" data-i18n="cardLanguage"></span>`;
  if (!['mtg', 'pokemon'].includes(CardData.game)) nav.querySelector('[data-i18n=competitive]')?.remove();
  const page = window.location.pathname.split('/').pop() || 'index.html';
  const isLands = new URLSearchParams(window.location.search).get('view') === 'lands';
  nav.querySelectorAll('a').forEach(link => {
    const target = new URL(link.href);
    const matches = page === 'card-detail.html' ? link.dataset.i18n === 'catalog'
      : page === target.pathname.split('/').pop() && (isLands ? target.searchParams.get('view') === 'lands' : !target.searchParams.has('view'));
    if (matches) link.setAttribute('aria-current', 'page');
  });
  header.after(nav);

  if (CardData.game !== 'mtg') {
    document.getElementById('sectionFormats')?.setAttribute('hidden', '');
    document.querySelectorAll('.hero-badge span').forEach(label => { label.textContent = CardData.provider().name.toUpperCase(); });
  }
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

const sites = [];
let storesReady;
async function loadStores() {
  if (storesReady) return storesReady;
  storesReady = (async () => {
    const response = await fetch('data/stores.json');
    if (!response.ok) throw new Error('sourceUnavailable');
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('invalidResponse');
    let health = {};
    try {
      const status = await fetch('data/store-health.json');
      if (status.ok) health = await status.json();
    } catch { /* Health checks are optional on static hosts. */ }
    sites.splice(0, sites.length, ...data.map(site => ({ ...site, nome: site.name,
      brokenGames: Object.entries(health.stores?.[site.id] || {}).filter(([, result]) => [404, 410].includes(result.status)).map(([game]) => game),
      link: (query, game = CardData.game) => site.searchUrlTemplate[game]?.replaceAll('{query}', query) })));
    initStores();
    window.dispatchEvent(new Event('storesChanged'));
  })().catch(() => {
    storesReady = null;
    const list = document.getElementById('storeList');
    if (list) {
      list.textContent = I18N.t('sourceUnavailable');
      const retry = document.createElement('button'); retry.textContent = I18N.t('retry');
      retry.onclick = () => loadStores(); list.append(retry);
    }
  });
  return storesReady;
}
function storesForGame(game = CardData.game) {
  return sites.filter(site => site.active && !site.brokenGames?.includes(game) && site.games.includes(game) && site.searchUrlTemplate[game]);
}

function storeSearchUrl(site, card) {
  const game = card.game || CardData.game;
  let query = card.name;
  if (game === 'pokemon' && site.canadianPokemon) {
    // TCGdex set IDs are not retailer set codes. Use the printed set name when
    // available and keep the collector number to narrow same-name printings.
    const set = card.collection?.name || card.set_name;
    const number = card.number ?? card.collector_number;
    query = [query, set, number == null ? '' : String(number).replace(/^0+(?=\d)/, '')].filter(Boolean).join(' ');
  }
  return site.link(encodeURIComponent(query), game);
}

function storeCardUrl(site, card, offer = StorePrices.preferred(StorePrices.data(card), [site.id])) {
  if (site.category === 'reference') return storeSearchUrl(site, card);
  const game = card.game || CardData.game;
  const origin = new URL(site.link('', game)).origin;
  if (offer) {
    try {
      const target = new URL(offer.url);
      if (offer.storeId === site.id && target.origin === origin && !target.username && !target.password
        && /^\/products\/(?!search$|suggest$)[\w-]{1,240}$/i.test(target.pathname)) return target.href;
    } catch { /* Resolve malformed or expired links through the server. */ }
  }
  const params = new URLSearchParams({ store: site.id, game: card.game || CardData.game, name: card.name,
    set: card.collection?.name || card.set_name || '', setCode: StorePrices.setCode(card),
    number: card.number ?? card.collector_number ?? '', rarity: card.rarity || '', lang: I18N.current, printingId: card.id || '' });
  return `/api/store-link?${params}`;
}

function renderSidebar() {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;

  const params = new URLSearchParams(window.location.search);
  const activeFormat = params.get('format') || 'all';

  sidebar.innerHTML = `
    <div class="sidebar-drawer-header">
      <button class="sidebar-close-btn" onclick="closeSidebarDrawer()" data-i18n-aria="closeMenu">
        &times;
      </button>
    </div>

    <div class="sidebar-mobile-actions">
      <div class="sidebar-mobile-lang">
        <label class="sidebar-field-label" data-i18n="languageLabel">Langue / Language</label>
        <select class="sidebar-lang-select" data-i18n-aria="languageLabel">
          <option value="fr">FR</option>
          <option value="en">EN</option>
        </select>
      </div>
      <div class="sidebar-mobile-auth" id="sidebarUserActions"></div>
    </div>

    <div class="sidebar-menu">
      <div class="sidebar-section" id="sectionFormats">
        <div class="sidebar-section-header" onclick="toggleSection('sectionFormats')">
          <span class="sec-icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M17.56,20.17A5.75,5.75,0,0,1,15,15.39V14a1,1,0,0,0-.55-.89l-2-1a1,1,0,0,0-.9,0l-2,1A1,1,0,0,0,9,14v1.42a5.75,5.75,0,0,1-2.56,4.78A1,1,0,0,0,7,22H17a1,1,0,0,0,.56-1.83Z" fill="currentColor"/><path d="M18,22H6a1,1,0,0,1,0-2H18a1,1,0,0,1,0,2ZM19.45,7.28a1,1,0,0,0-.81-.69l-4-.56L12.89,2.55a1,1,0,0,0-1.78,0L9.34,6l-4,.56a1,1,0,0,0-.81.69,1,1,0,0,0,.26,1L7.67,11,7,14.83a1,1,0,0,0,.39,1,1,1,0,0,0,1,.09L12,14.07l3.56,1.82A1.07,1.07,0,0,0,16,16a1,1,0,0,0,1-1.17L16.33,11l2.86-2.7A1,1,0,0,0,19.45,7.28Z" fill="var(--accent)"/></svg></span>
          <span class="sec-title" data-i18n="formats">Formats de jeu</span>
          <span class="sec-arrow">▼</span>
        </div>
        <div class="sidebar-section-content">
          <ul class="format-links">
            <li class="${activeFormat === 'all' ? 'active' : ''}" data-format="all" onclick="handleMenuFormatClick('all',event)"><span class="format-dot"></span><span data-i18n="all">Toutes</span></li>
            <li class="${activeFormat === 'standard' ? 'active' : ''}" data-format="standard" onclick="handleMenuFormatClick('standard',event)"><span class="format-dot"></span><span>Standard</span></li>
            <li class="${activeFormat === 'pioneer' ? 'active' : ''}" data-format="pioneer" onclick="handleMenuFormatClick('pioneer',event)"><span class="format-dot"></span><span>Pioneer</span></li>
            <li class="${activeFormat === 'modern' ? 'active' : ''}" data-format="modern" onclick="handleMenuFormatClick('modern',event)"><span class="format-dot"></span><span>Modern</span></li>
            <li class="${activeFormat === 'commander' ? 'active' : ''}" data-format="commander" onclick="handleMenuFormatClick('commander',event)"><span class="format-dot"></span><span>Commander (EDH)</span></li>
          </ul>
        </div>
      </div>

      <div class="sidebar-section" id="sectionImport">
        <div class="sidebar-section-header" onclick="toggleSection('sectionImport')">
          <span class="sec-icon"><svg width="18" height="18" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M0 1H5L8 3H13V5H3.7457L2.03141 11H4.11144L5.2543 7H16L14 14H0V1Z" fill="var(--accent)"/></svg></span>
          <span class="sec-title" data-i18n="importTitle">Importer un fichier</span>
          <span class="sec-arrow">▼</span>
        </div>
        <div class="sidebar-section-content">
          <div class="menu-section-body">
            <input type="file" id="arquivoInput" accept=".txt" onchange="handleFileSelected(event)">
            <button class="btn-primary" onclick="processarArquivo()" data-i18n="processFile">Traiter le fichier</button>
          </div>
        </div>
      </div>

      <div class="sidebar-section" id="sectionStores">
        <div class="sidebar-section-header" onclick="toggleSection('sectionStores')">
          <span class="sec-icon"><svg width="18" height="18" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="none"><g id="shop"><path fill="none" stroke="var(--accent)" stroke-linecap="square" stroke-miterlimit="10" stroke-width="1.91" d="M7.23,6.27v5.25a2.39,2.39,0,0,1-4.78,0L4.36,6.27Z"></path><path fill="none" stroke="var(--accent)" stroke-linecap="square" stroke-miterlimit="10" stroke-width="1.91" d="M12,6.27v5.25a2.39,2.39,0,1,1-4.77,0V6.27Z"></path><path fill="none" stroke="var(--accent)" stroke-linecap="square" stroke-miterlimit="10" stroke-width="1.91" d="M16.77,6.27v5.25a2.39,2.39,0,1,1-4.77,0V6.27Z"></path><path fill="none" stroke="var(--accent)" stroke-linecap="square" stroke-miterlimit="10" stroke-width="1.91" d="M21.55,11.52a2.39,2.39,0,0,1-4.78,0V6.27h2.87Z"></path><path fill="none" stroke="var(--accent)" stroke-linecap="square" stroke-miterlimit="10" stroke-width="1.91" d="M19.64,13.91V22.5H4.36V13.91h.48a2.39,2.39,0,0,0,2.39-2.39,2.39,2.39,0,1,0,4.77,0,2.39,2.39,0,1,0,4.77,0,2.39,2.39,0,0,0,2.39,2.39Z"></path><polyline fill="none" stroke="var(--accent)" stroke-linecap="square" stroke-miterlimit="10" stroke-width="1.91" points="1.5 22.5 4.36 22.5 19.64 22.5 22.5 22.5"></polyline><rect fill="none" stroke="var(--accent)" stroke-linecap="square" stroke-miterlimit="10" stroke-width="1.91" x="6.27" y="1.5" width="11.45" height="4.77"></rect><rect fill="none" stroke="var(--accent)" stroke-linecap="square" stroke-miterlimit="10" stroke-width="1.91" x="8.18" y="17.73" width="7.64" height="4.77"></rect></g></svg></span>
          <span class="sec-title" data-i18n="stores">Magasins</span>
          <span class="sec-arrow">▼</span>
        </div>
        <div class="sidebar-section-content">
          <div class="menu-section-body" id="storeList"></div>
        </div>
      </div>

      <div class="sidebar-section" id="sectionCollections">
        <div class="sidebar-section-header" onclick="toggleSection('sectionCollections')">
          <span class="sec-icon"><svg width="18" height="18" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><g id="shop-box"><path d="M7 1H4L1 6V15H15V6L12 1H9V6H7V1Z" fill="var(--accent)"></path></g></svg></span>
          <span class="sec-title" data-i18n="collections">Collections</span>
          <span class="sec-arrow">▼</span>
        </div>
        <div class="sidebar-section-content">
          <div class="menu-set-list" id="setList"></div>
        </div>
      </div>
    </div>
  `;
}

function handleMenuFormatClick(fmt, event) {
  if (event) event.preventDefault();
  closeSidebarDrawer();
  selectFormat(fmt, event);
}

function handleFileSelected(event) {
  const input = event.target;
  if (input && input.files.length) {
    const fileName = input.files[0].name;
    const btn = input.nextElementSibling;
    if (btn) btn.textContent = `${I18N.t('processFile')} · ${fileName}`;
  }
}

async function processarArquivo() {
  const arquivoInput = document.getElementById('arquivoInput');
  if (!arquivoInput || !arquivoInput.files || !arquivoInput.files.length) {
    alert(typeof I18N !== 'undefined' ? I18N.t('filePrompt') : 'Veuillez choisir un fichier TXT');
    return;
  }

  try {
    const file = arquivoInput.files[0];
    if (file.size > 256000) throw new Error('importTooLarge');
    const deck = DeckImport.parse(await file.text(), { game: CardData.game });
    if (deck.entries.length === 0) {
      alert(I18N.t('emptyImport'));
      return;
    }
    if (!AppStorage.session.setItem('fileCards', JSON.stringify(deck))) {
      alert(I18N.t('importStorageUnavailable'));
      return;
    }
    if (deck.warnings.length) alert(`${I18N.t('importSkippedLines')} ${deck.warnings.join(', ')}`);
    closeSidebarDrawer();
    window.location.href = gameUrl('card.html', { source: 'file' });
  } catch (err) {
    console.error("Erreur lors de la lecture du fichier:", err);
    alert(I18N.t(err.message === 'importTooLarge' ? 'importTooLarge' : 'invalidImport'));
  }
}

function initSidebar() {

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeSidebarDrawer();
    }
  });
}

function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;

  if (sidebar.classList.contains('open') || sidebar.classList.contains('mobile-open')) {
    closeSidebarDrawer();
  } else {
    openSidebarDrawer();
  }
}

function toggleSidebarMobile() {
  toggleSidebar();
}

function openSidebarDrawer() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('menuOverlay');
  const btn = document.getElementById('hamburgerBtn');
  if (!sidebar) return;

  sidebar.classList.remove('collapsed');
  sidebar.classList.add('open');
  sidebar.classList.add('mobile-open');
  if (overlay) overlay.classList.add('open');
  if (btn) btn.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeSidebarDrawer() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('menuOverlay');
  const btn = document.getElementById('hamburgerBtn');
  if (!sidebar) return;

  sidebar.classList.add('collapsed');
  sidebar.classList.remove('open');
  sidebar.classList.remove('mobile-open');
  if (overlay) overlay.classList.remove('open');
  if (btn) btn.classList.remove('active');
  document.body.style.overflow = '';
}

function toggleMenu() {
  toggleSidebar();
}

function buscarCartaManuellement() {
  const input = document.getElementById('pesquisaInput');
  if (!input) return;
  const nome = input.value.trim();
  if (!nome) {
    alert(typeof I18N !== 'undefined' ? I18N.t('enterName') : 'Entrez un nom');
    return;
  }
  closeSidebarDrawer();
  window.location.href = gameUrl('card.html', { name: nome });
}

function limparResultado() {
  const input = document.getElementById('pesquisaInput');
  if (input) input.value = '';
}

function toggleSection(sectionId) {
  const section = document.getElementById(sectionId);
  if (section) {
    section.classList.toggle('active');
    if (sectionId === 'sectionCollections' && section.classList.contains('active') && (!allSetsData || allSetsData.length === 0)) {
      loadSets();
    }
  }
}

let currentFormat = 'all';
function selectFormat(fmt, event) {
  event && event.preventDefault();
  currentFormat = fmt;

  document.querySelectorAll('.format-links li').forEach(li => {
    li.classList.toggle('active', li.dataset.format === fmt);
  });

  const params = new URLSearchParams(window.location.search);
  if (fmt === 'all') {
    params.delete('format');
  } else {
    params.set('format', fmt);
  }

  const isHomepage = window.location.pathname.includes('index.html') ||
    window.location.pathname === '/' ||
    window.location.pathname.endsWith('/teamsandwich/') ||
    window.location.pathname.endsWith('/teamsandwich/index.html');

  if (isHomepage) {
    const newUrl = params.toString() ? `?${params.toString()}` : window.location.pathname;
    history.pushState(null, '', newUrl);
    if (typeof selectFormatFromHome === 'function') {
      selectFormatFromHome(fmt);
    } else if (typeof renderHomepageEvents === 'function') {
      renderHomepageEvents(fmt);
    }
  } else {
    window.location.href = `index.html?format=${fmt}`;
  }
}

let storeSelection = null;
function initStores() {
  const container = document.getElementById('storeList');
  if (!container) return;
  const key = CardData.game === 'mtg' ? 'stores' : `stores.${CardData.game}`;
  const saved = AppStorage.local.readJSON(key, null);
  if (!storeSelection) storeSelection = new Set(Array.isArray(saved) ? saved : sites.map(site => site.id));
  container.replaceChildren();
  const filters = document.createElement('div'); filters.className = 'store-filters';
  const name = document.createElement('input'); name.type = 'search'; name.placeholder = I18N.t('storeName'); name.setAttribute('aria-label', I18N.t('storeName'));
  function select(label, values) {
    const element = document.createElement('select'); element.setAttribute('aria-label', label);
    element.add(new Option(label, ''));
    for (const value of [...new Set(values.filter(Boolean))].sort()) element.add(new Option(value, value));
    filters.append(element); return element;
  }
  filters.append(name);
  const province = select(I18N.t('province'), sites.map(site => site.province));
  const city = select(I18N.t('city'), sites.flatMap(site => site.locations || [site.city]));
  const game = select(I18N.t('game'), sites.flatMap(site => site.games)); game.value = CardData.game;
  const results = document.createElement('div'); container.append(filters, results);
  function render() {
    results.replaceChildren();
    const groups = [['physicalStores', site => site.category !== 'reference' && site.type === 'fisica'],
      ['onlineStores', site => site.category !== 'reference' && site.type === 'online'], ['referenceSources', site => site.category === 'reference']];
    for (const [label, matches] of groups) {
      const entries = sites.filter(site => matches(site) && (!game.value || site.games.includes(game.value))
        && (!province.value || site.province === province.value) && (!city.value || (site.locations || [site.city]).includes(city.value))
        && site.name.toLocaleLowerCase().includes(name.value.trim().toLocaleLowerCase()));
      if (!entries.length) continue;
      const title = document.createElement('h4'); title.textContent = I18N.t(label); results.append(title);
      for (const site of entries) {
        const row = document.createElement('label'); row.className = 'store-item-checkbox';
        const box = document.createElement('input'); box.type = 'checkbox'; box.value = site.id;
        box.checked = storeSelection.has(site.id);
        box.disabled = !site.active || !site.searchUrlTemplate[game.value || CardData.game] || site.brokenGames?.includes(game.value || CardData.game);
        box.onchange = () => { box.checked ? storeSelection.add(site.id) : storeSelection.delete(site.id); getSelected(); };
        const text = document.createElement('span'); text.textContent = site.name + (box.disabled ? ` · ${I18N.t('storeLinkUnavailable')}` : '');
        row.append(box, text); results.append(row);
      }
    }
  }
  for (const input of [name, province, city, game]) input.oninput = render;
  render();
}
function getSelected(persist = true) {
  const selected = [...(storeSelection || new Set(sites.map(site => site.id)))];
  if (persist) {
    AppStorage.local.setItem(CardData.game === 'mtg' ? 'stores' : `stores.${CardData.game}`, JSON.stringify(selected));
    window.dispatchEvent(new Event('storesChanged'));
  }
  return selected;
}

let allSetsData = [];

async function loadSets() {
  const container = document.getElementById("setList");
  if (!container) return;
  try {
    allSetsData = (await CardData.provider().sets())
      .filter(set => set.code && set.name)
      .sort((a, b) => new Date(b.released_at) - new Date(a.released_at));

    const recentSets = allSetsData.slice(0, 8);
    container.innerHTML = '';

    recentSets.forEach(set => {
      const div = document.createElement("button");
      div.type = 'button';
      div.className = "store-item";
      if (set.icon_svg_uri) { const image = document.createElement('img'); image.src = set.icon_svg_uri; image.width = 24; image.alt = ''; div.append(image); }
      const label = document.createElement('span'); label.textContent = `${set.code.toUpperCase()} - ${set.name}`; div.append(label);
      div.style.cursor = "pointer";
      div.onclick = () => { window.location.href = gameUrl('card.html', { set: set.code }); };
      container.appendChild(div);
    });

    const viewAllBtn = document.createElement("button");
    viewAllBtn.className = "btn-view-all-collections";
    viewAllBtn.setAttribute("data-i18n", "viewAllCollections");
    I18N.bind(viewAllBtn, 'viewAllCollections');
    viewAllBtn.onclick = () => openCollectionsModal();
    container.appendChild(viewAllBtn);

  } catch (e) {
    container.replaceChildren();
    const message = document.createElement('p'); I18N.bind(message, e.code || 'sourceUnavailable');
    const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'btn-secondary'; I18N.bind(retry, 'retry'); retry.onclick = loadSets;
    container.append(message, retry);
  }
}

let collectionsModalSort = 'newest';

function openCollectionsModal() {
  closeSidebarDrawer();
  const modal = document.getElementById('collectionsModal');
  const overlay = document.getElementById('collectionsModalOverlay');
  if (!modal || !overlay) return;

  modal.classList.add('visible');
  overlay.classList.add('visible');
  document.body.style.overflow = 'hidden';

  const searchInput = document.getElementById('collectionsSearchInput');
  if (searchInput) searchInput.value = '';
  collectionsModalSort = 'newest';
  updateCollectionsSortButtons();
  renderCollectionsGrid(allSetsData);
}

function closeCollectionsModal() {
  const modal = document.getElementById('collectionsModal');
  const overlay = document.getElementById('collectionsModalOverlay');
  if (modal) modal.classList.remove('visible');
  if (overlay) overlay.classList.remove('visible');
  document.body.style.overflow = '';
}

function setCollectionsSort(sortType) {
  collectionsModalSort = sortType;
  updateCollectionsSortButtons();
  filterAndRenderCollections();
}

function updateCollectionsSortButtons() {
  document.querySelectorAll('.collections-sort-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.sort === collectionsModalSort);
  });
}

function filterAndRenderCollections() {
  const searchInput = document.getElementById('collectionsSearchInput');
  const query = searchInput ? searchInput.value.trim().toLowerCase() : '';

  let filtered = allSetsData;
  if (query) {
    filtered = allSetsData.filter(set =>
      set.name.toLowerCase().includes(query) ||
      set.code.toLowerCase().includes(query)
    );
  }

  let sorted = [...filtered];
  switch (collectionsModalSort) {
    case 'newest':
      sorted.sort((a, b) => new Date(b.released_at) - new Date(a.released_at));
      break;
    case 'oldest':
      sorted.sort((a, b) => new Date(a.released_at) - new Date(b.released_at));
      break;
    case 'az':
      sorted.sort((a, b) => a.name.localeCompare(b.name));
      break;
    case 'za':
      sorted.sort((a, b) => b.name.localeCompare(a.name));
      break;
  }

  renderCollectionsGrid(sorted);
}

function renderCollectionsGrid(sets) {
  const grid = document.getElementById('collectionsGrid');
  if (!grid) return;

  if (sets.length === 0) {
    grid.innerHTML = `<div class="collections-empty" data-i18n="noCollectionsFound">${I18N.t('noCollectionsFound')}</div>`;
    return;
  }

  grid.innerHTML = sets.map(set => {
    const year = set.released_at ? new Date(set.released_at).getFullYear() : '';
    return `
      <a class="collection-card" href="${gameUrl('card.html', { set: set.code })}">
        <div class="collection-card-icon">
          ${set.icon_svg_uri ? `<img src="${escapeHTML(set.icon_svg_uri)}" alt="" width="32" height="32">` : ''}
        </div>
        <div class="collection-card-info">
          <span class="collection-card-code">${escapeHTML(set.code.toUpperCase())}</span>
          <span class="collection-card-name">${escapeHTML(set.name)}</span>
          ${year ? `<span class="collection-card-year">${year}</span>` : ''}
        </div>
      </a>
    `;
  }).join('');
}

function initCollectionsSearch() {
  const input = document.getElementById('collectionsSearchInput');
  if (!input) return;
  let debounce;
  input.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => filterAndRenderCollections(), 200);
  });
}

let searchDebounceTimer = null;
let currentAutocompleteQuery = '';
let autocompleteController = null;

function initHeaderSearch() {
  const input = document.getElementById('headerSearchInput');
  if (!input) return;

  input.addEventListener('input', () => {
    clearTimeout(searchDebounceTimer);
    autocompleteController?.abort();
    const q = input.value.trim();
    currentAutocompleteQuery = q;
    if (q.length < 2) {
      hideAutocomplete();
      currentAutocompleteQuery = '';
      return;
    }
    searchDebounceTimer = setTimeout(() => fetchAutocomplete(q), 300);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      hideAutocomplete();
      submitHeaderSearch();
    }
  });

  document.addEventListener('click', (e) => {
    const container = document.querySelector('.header-search-container');
    if (container && !container.contains(e.target)) hideAutocomplete();
  });
}

async function fetchAutocomplete(query) {
  currentAutocompleteQuery = query;
  autocompleteController?.abort();
  const controller = new AbortController();
  autocompleteController = controller;
  try {
    const names = await CardData.provider().autocomplete(CardData.nameQuery(query), { signal: controller.signal });
    if (controller.signal.aborted || currentAutocompleteQuery !== query) return;
    if (!names.length) {
      hideAutocomplete();
      return;
    }

    // Names are useful immediately; thumbnails are optional background enrichment.
    showAutocomplete(names.map(name => ({ name })));
    try {
      const cards = await CardData.provider().collection(names.map(name => ({ name })), { signal: controller.signal, background: true });
      if (controller.signal.aborted || currentAutocompleteQuery !== query) return;
      showAutocomplete(names.map((name, index) => ({ name, id: cards[index]?.id, image: cards[index]?.images.small })));
    } catch (error) { /* Keep names when optional thumbnails are unavailable. */ }
  } catch (e) {
    if (!CardData.isAbort(e) && currentAutocompleteQuery === query) {
      hideAutocomplete();
    }
  }
}

function showAutocomplete(cards) {
  const dd = document.getElementById('autocompleteDropdown');
  if (!dd) return;
  if (!cards.length) { hideAutocomplete(); return; }

  dd.replaceChildren();
  cards.forEach(card => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'ac-item';
    item.onclick = () => selectAutocomplete(card.name, card.id);
    const thumbnail = document.createElement(card.image ? 'img' : 'span');
    thumbnail.className = card.image ? 'ac-thumbnail' : 'ac-thumbnail-placeholder';
    if (card.image) { thumbnail.src = card.image; thumbnail.alt = ''; thumbnail.loading = 'lazy'; }
    const name = document.createElement('span');
    name.className = 'ac-name';
    name.textContent = card.name;
    item.append(thumbnail, name);
    dd.appendChild(item);
  });
  dd.classList.add('visible');
}

function hideAutocomplete() {
  clearTimeout(searchDebounceTimer);
  autocompleteController?.abort();
  const dd = document.getElementById('autocompleteDropdown');
  if (dd) dd.classList.remove('visible');
}

function selectAutocomplete(name, cardId) {
  hideAutocomplete();
  window.location.href = gameUrl('card-detail.html', { ...(cardId ? { id: cardId } : {}), name });
}

function submitHeaderSearch() {
  const input = document.getElementById('headerSearchInput');
  if (!input) return;
  const q = input.value.trim();
  if (!q) return;
  window.location.href = gameUrl('card.html', { name: q });
}

function clearHeaderSearch() {
  const input = document.getElementById('headerSearchInput');
  if (input) input.value = '';
  hideAutocomplete();
}

function openLoginModal() {
  window.location.href = DeckAccess.allowed() ? 'my-decks.html' : 'login.html';
}

function openSignupModal() {
  window.location.href = DeckAccess.allowed() ? 'my-decks.html' : 'login.html?mode=signup';
}

function closeAuthModals() {
  document.querySelectorAll('.auth-modal').forEach(m => m.classList.remove('visible'));
  const overlay = document.getElementById('authModalOverlay');
  if (overlay) overlay.classList.remove('visible');
}

function switchToSignup(e) { e && e.preventDefault(); closeAuthModals(); openSignupModal(); }
function switchToLogin(e) { e && e.preventDefault(); closeAuthModals(); openLoginModal(); }

function handleLoginSubmit(e) {
  e.preventDefault();
  openLoginModal();
}

function handleSignupSubmit(e) {
  e.preventDefault();
  openLoginModal();
}

function updateUserUI() {
  const userActions = document.getElementById('headerUserActions');
  const sidebarActions = document.getElementById('sidebarUserActions');
  const user = DeckAccess.allowed();

  const renderAuth = (container) => {
    if (!container) return;
    if (user) {
      container.innerHTML = `
        <a class="btn-login-header" href="my-decks.html" data-i18n="myDecks">${I18N.t('myDecks')}</a>
        <a class="btn-login-header" href="wishlist.html" data-i18n="wishlist">${I18N.t('wishlist')}</a>
        <button class="btn-logout-header" onclick="logoutUser()" data-i18n="logout">${I18N.t('logout')}</button>
      `;
    } else {
      container.innerHTML = `
        <a class="btn-login-header" href="login.html" data-i18n="login">${I18N.t('login')}</a>
      `;
    }
  };

  renderAuth(userActions);
  renderAuth(sidebarActions);
}

async function logoutUser() {
  try {
    await DeckAccess.logout();
    updateUserUI();
    if (window.location.pathname.endsWith('/my-decks.html')) window.location.replace('login.html');
  } catch { window.alert(I18N.t('authUnavailable')); }
}

function initLangSelector() {
  I18N.updateDOM();
}

window.addEventListener('languageChanged', () => {
  updateUserUI();
  if (sites.length) initStores();
  if (document.getElementById('collectionsModal')?.classList.contains('visible')) filterAndRenderCollections();
});

window.addEventListener('pageshow', updateUserUI);
window.addEventListener('authChanged', updateUserUI);
window.addEventListener('storage', event => {
  if (event.key === 'user' || event.key === null) updateUserUI();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') updateUserUI();
});

document.addEventListener('DOMContentLoaded', () => {
  renderSidebar();
  initGameNavigation();
  document.addEventListener('click', event => {
    const anchor = event.target.closest('a[href]');
    if (!anchor || anchor.origin !== location.origin) return;
    const url = new URL(anchor.href);
    if (/\/(?:index|card|card-detail|competitive)\.html$/.test(url.pathname) && !url.searchParams.has('game')) {
      url.searchParams.set('game', CardData.game);
      anchor.href = url.href;
    }
  });
  initSidebar();
  void loadStores();
  loadSets();
  initCollectionsSearch();
  initHeaderSearch();
  initLangSelector();
  I18N.updateDOM();
  updateUserUI();
});
