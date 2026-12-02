const Lands = (() => {
  const cycles = {
    fetch: { label: 'Fetchlands', cards: ['Arid Mesa', 'Marsh Flats', 'Misty Rainforest', 'Scalding Tarn', 'Verdant Catacombs', 'Flooded Strand', 'Polluted Delta', 'Bloodstained Mire', 'Wooded Foothills', 'Windswept Heath'] },
    shock: { label: 'Shocklands', cards: ['Hallowed Fountain', 'Watery Grave', 'Blood Crypt', 'Stomping Ground', 'Temple Garden', 'Godless Shrine', 'Steam Vents', 'Overgrown Tomb', 'Sacred Foundry', 'Breeding Pool'] },
    fast: { label: 'Fast Lands', cards: ['Seachrome Coast', 'Darkslick Shores', 'Blackcleave Cliffs', 'Copperline Gorge', 'Razorverge Thicket', 'Concealed Courtyard', 'Spirebluff Canal', 'Blooming Marsh', 'Inspiring Vantage', 'Botanical Sanctum'] },
    dual: { label: 'Original Dual Lands', cards: ['Tundra', 'Underground Sea', 'Badlands', 'Taiga', 'Savannah', 'Scrubland', 'Volcanic Island', 'Bayou', 'Plateau', 'Tropical Island'] },
    check: { label: 'Check Lands', cards: ['Glacial Fortress', 'Drowned Catacomb', 'Dragonskull Summit', 'Rootbound Crag', 'Sunpetal Grove', 'Isolated Chapel', 'Sulfur Falls', 'Woodland Cemetery', 'Clifftop Retreat', 'Hinterland Harbor'] },
    pain: { label: 'Pain Lands', cards: ['Adarkar Wastes', 'Underground River', 'Sulfurous Springs', 'Karplusan Forest', 'Brushland', 'Caves of Koilos', 'Shivan Reef', 'Llanowar Wastes', 'Battlefield Forge', 'Yavimaya Coast'] },
    filter: { label: 'Filter Lands', cards: ['Mystic Gate', 'Sunken Ruins', 'Graven Cairns', 'Fire-Lit Thicket', 'Wooded Bastion', 'Fetid Heath', 'Cascade Bluffs', 'Twilight Mire', 'Rugged Prairie', 'Flooded Grove'] },
    bond: { label: 'Bond Lands', cards: ['Sea of Clouds', 'Morphic Pool', 'Luxury Suite', 'Spire Garden', 'Bountiful Promenade', 'Vault of Champions', 'Training Center', 'Undergrowth Stadium', 'Spectator Seating', 'Rejuvenating Springs'] },
    horizon: { label: 'Horizon Lands', cards: ['Horizon Canopy', 'Silent Clearing', 'Fiery Islet', 'Nurturing Peatland', 'Sunbaked Canyon', 'Waterlogged Grove'] },
    pathway: { label: 'Pathway Lands', cards: ['Brightclimb Pathway', 'Clearwater Pathway', 'Riverglide Pathway', 'Cragcrown Pathway', 'Branchloft Pathway', 'Needleverge Pathway', 'Hengegate Pathway', 'Blightstep Pathway', 'Darkbore Pathway', 'Barkchannel Pathway'] },
    triome: { label: 'Triomes', cards: ['Indatha Triome', 'Ketria Triome', 'Raugrin Triome', 'Savai Triome', 'Zagoth Triome', "Raffine's Tower", "Spara's Headquarters", "Xander's Lounge", "Ziatora's Proving Ground", "Jetmir's Garden"] },
    surveil: { label: 'Surveil Lands', cards: ['Meticulous Archive', 'Undercity Sewers', 'Raucous Theater', 'Commercial District', 'Lush Portico', 'Shadowy Backstreet', 'Thundering Falls', 'Underground Mortuary', 'Elegant Parlor', 'Hedge Maze'] },
    utility: { label: 'Utility Lands', cards: ['Boseiju, Who Endures', 'Otawara, Soaring City', 'Urza\'s Saga', 'Wasteland', 'Strip Mine', 'Field of Ruin', 'Cavern of Souls', 'Ancient Tomb', 'City of Traitors', 'Karakas'] },
    creature: { label: 'Manlands / Creature Lands', cards: ['Celestial Colonnade', 'Creeping Tar Pit', 'Lavaclaw Reaches', 'Raging Ravine', 'Stirring Wildwood', 'Shambling Vent', 'Wandering Fumarole', 'Hissing Quagmire', 'Needle Spires', 'Lumbering Falls', 'Mutavault', 'Mishra\'s Factory'] }
  };
  const active = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('view') === 'lands' && CardData.game === 'mtg';
  let cycle = 'fetch';
  let name = '';
  function query() {
    const names = cycles[cycle].cards.map(card => `!"${card}"`).join(' or ');
    return `t:land (${names})`;
  }
  function includes(cycleId, cardName) {
    return !!cycles[cycleId]?.cards.includes(cardName.split(' // ')[0]);
  }
  let selectionVersion = 0;
  async function selectCycle(id, controls) {
    if (id === cycle) return;
    cycle = id;
    const version = ++selectionVersion;
    controls.querySelectorAll('[data-cycle]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.cycle === cycle));
    });
    searchController.abort();
    while (isLoadingCards) await new Promise(resolve => setTimeout(resolve, 20));
    if (version !== selectionVersion) return;
    searchController = new AbortController();
    allCards = []; nextRemotePage = 1; remoteTotal = null;
    applyFilters();
    await loadNextCards();
  }
  async function loadReferences(controls) {
    const entries = Object.entries(cycles);
    const references = { fetch: 'Wooded Foothills', shock: 'Stomping Ground', fast: 'Copperline Gorge', dual: 'Taiga', check: 'Rootbound Crag', pain: 'Karplusan Forest', filter: 'Fire-Lit Thicket', bond: 'Spire Garden', horizon: 'Horizon Canopy', pathway: 'Cragcrown Pathway', triome: 'Ketria Triome', surveil: 'Commercial District', utility: 'Boseiju, Who Endures', creature: 'Raging Ravine' };
    const today = new Date().toISOString().slice(0, 10);
    await Promise.allSettled(entries.map(async ([id]) => {
      const result = await CardData.provider('mtg').search({ query: `!"${references[id]}" game:paper lang:en date<=${today}`, prints: true });
      const card = result.cards[0];
      const url = card?.images.art_crop || card?.images.normal;
      if (!controls.isConnected || !url || !/^https:\/\//i.test(url)) return;
      const image = document.createElement('img');
      image.src = url; image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
      image.width = 160; image.height = 160;
      image.onerror = () => image.remove();
      controls.querySelector(`[data-cycle="${id}"]`).prepend(image);
    }));
  }

  function init() {
    if (!active) return;
    const controls = document.createElement('section');
    controls.className = 'lands-controls lands-gallery';
    controls.innerHTML = `<div class="land-cycle-grid" role="group" data-i18n-aria="cycle" aria-label="${I18N.t('cycle')}">
      ${Object.entries(cycles).map(([id, data]) => `<button type="button" class="land-cycle-tile" data-cycle="${id}" aria-pressed="${id === cycle}"><span data-i18n="landCycle_${id}">${data.label}</span></button>`).join('')}
      </div><label class="land-name-search"><span data-i18n="searchPlaceholder"></span><input id="landName" type="search"></label>`;
    document.getElementById('cardFiltersBar').before(controls);
    document.getElementById('mainLayout').classList.add('lands-page');
    controls.querySelectorAll('[data-cycle]').forEach(button => {
      button.onclick = () => void selectCycle(button.dataset.cycle, controls);
    });
    const grid = controls.querySelector('.land-cycle-grid');
    const rail = document.createElement('div'); rail.className = 'land-cycle-rail';
    grid.before(rail);
    const arrow = (direction, key, symbol) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'land-cycle-arrow';
      button.dataset.i18nAria = key; button.setAttribute('aria-label', I18N.t(key));
      button.textContent = symbol;
      button.onclick = () => grid.scrollBy({ left: direction * Math.max(160, grid.clientWidth * 0.7), behavior: 'smooth' });
      return button;
    };
    rail.append(arrow(-1, 'previousLandTypes', '\u2039'), grid, arrow(1, 'nextLandTypes', '\u203a'));
    let drag = null;
    let suppressClick = false;
    grid.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      suppressClick = false;
      drag = { x: event.clientX, scroll: grid.scrollLeft, moved: false };
    });
    grid.addEventListener('pointermove', event => {
      if (!drag) return;
      const distance = event.clientX - drag.x;
      if (!drag.moved && Math.abs(distance) < 6) return;
      drag.moved = true;
      suppressClick = true;
      grid.setPointerCapture(event.pointerId);
      grid.classList.add('is-dragging');
      grid.scrollLeft = drag.scroll - distance;
      event.preventDefault();
    });
    const stopDrag = () => { drag = null; grid.classList.remove('is-dragging'); };
    grid.addEventListener('pointerup', stopDrag);
    grid.addEventListener('pointercancel', stopDrag);
    grid.addEventListener('lostpointercapture', stopDrag);
    grid.addEventListener('pointerleave', () => { if (drag && !drag.moved) stopDrag(); });
    grid.addEventListener('dragstart', event => event.preventDefault());
    grid.addEventListener('click', event => {
      if (suppressClick) { event.preventDefault(); event.stopImmediatePropagation(); suppressClick = false; }
    }, true);
    controls.querySelector('#landName').oninput = event => { name = event.target.value.trim().toLowerCase(); applyFilters(); };
    I18N.updateDOM();
    void loadReferences(controls);
  }
  return { active, cycles, query, includes, init, matches: card => !active || card.name.toLowerCase().includes(name) };
})();
if (typeof module !== 'undefined') module.exports = Lands;
