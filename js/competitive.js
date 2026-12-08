const Competitive = (() => {
  const provider = TournamentData.createProvider();
  const byId = id => document.getElementById(id);
  let tournaments = [];
  let results = new Map();
  let nextPage = 1;
  let loading = false;
  let controller = new AbortController();
  let generation = 0;
  let currentDeck = null;
  const importedDecks = [];
  let importedDeckCounter = 0;
  let deckPriceState = null;
  let deckController = null;
  let comparisonController = null;
  let focusBeforeDeck = null;
  const previewCards = new WeakMap();
  function deckPreview(deck) {
    const link = document.createElement('a');
    link.className = 'standings-deck-preview'; link.href = '#deckDialog';
    link.setAttribute('aria-label', `${I18N.t('openDeck')}: ${deck.archetype || deck.player || I18N.t('deckName')}`);
    link.onclick = event => { event.preventDefault(); void openDeck(deck); };
    const entries = deck.entries.filter(entry => entry.section !== 'sideboard').slice(0, 15);
    if (!entries.length) entries.push(...deck.entries.slice(0, 15));
    const tiles = entries.map(entry => {
      const tile = document.createElement('span'); tile.className = 'deck-thumbnail-card'; tile.title = `${entry.quantity} × ${entry.name}`;
      const fallback = document.createElement('span'); fallback.className = 'deck-thumbnail-name'; fallback.textContent = entry.name;
      const quantity = document.createElement('span'); quantity.className = 'deck-thumbnail-quantity'; quantity.textContent = `× ${entry.quantity}`;
      tile.append(fallback, quantity); link.append(tile); return { tile, fallback };
    });
    let pending = previewCards.get(deck);
    if (!pending) {
      pending = CardData.provider(deck.game).collection(entries, { signal: controller.signal });
      previewCards.set(deck, pending);
      pending.catch(() => previewCards.delete(deck));
    }
    pending.then(cards => {
      if (!link.isConnected) return;
      tiles.forEach(({ tile, fallback }, index) => {
        const url = cards[index]?.images?.small || cards[index]?.images?.normal;
        if (!url || !/^https:\/\//i.test(url)) return;
        const image = document.createElement('img'); image.alt = entries[index].name; image.loading = 'lazy'; image.decoding = 'async';
        image.onload = () => { fallback.hidden = true; };
        image.onerror = () => { image.remove(); fallback.hidden = false; };
        image.src = url; tile.prepend(image);
      });
    }).catch(() => { /* Named thumbnails remain clickable when artwork is unavailable. */ });
    return link;
  }
  const formats = { mtg: ['Standard', 'Pioneer', 'Modern', 'Legacy', 'EDH', 'Pauper', 'Vintage', 'Premodern'], pokemon: ['STANDARD', 'EXPANDED', 'GLC', 'CUSTOM'] };
  let period = '3m';
  function filters() {
    const end = new Date();
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    if (period === '5d') start.setDate(start.getDate() - 4);
    else if (period === '2w') start.setDate(start.getDate() - 13);
    else {
      const months = period === '1m' ? 1 : 3;
      const day = start.getDate();
      start.setDate(1);
      start.setMonth(start.getMonth() - months);
      start.setDate(Math.min(day, new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate()));
    }
    const localDate = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    return { game: CardData.game, format: byId('tournamentFormat').value, start: localDate(start), end: localDate(end) };
  }
  function button(text, action) {
    const element = document.createElement('button'); element.type = 'button'; element.className = 'btn-secondary'; element.textContent = text; element.onclick = action; return element;
  }
  function sourceLink(container, label, url) {
    container.replaceChildren();
    const anchor = document.createElement('a'); anchor.textContent = label; anchor.href = url; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'; container.append(anchor);
  }
  async function load(reset = false) {
    if (loading && !reset) return;
    if (filters().start && filters().end && filters().start > filters().end) { I18N.bind(byId('tournamentStatus'), 'invalidQuery'); return; }
    if (reset) { controller.abort(); controller = new AbortController(); generation++; tournaments = []; results = new Map(); nextPage = 1; render(); }
    const version = generation;
    loading = true;
    I18N.bind(byId('tournamentStatus'), 'loading');
    byId('tournamentRetry').hidden = true;
    byId('moreTournaments').disabled = true;
    try {
      const page = await provider.list({ ...filters(), page: nextPage || 1, signal: controller.signal });
      if (version !== generation) return;
      const known = new Set(tournaments.map(tournament => tournament.id));
      tournaments.push(...page.tournaments.filter(tournament => !known.has(tournament.id)));
      nextPage = page.nextPage;
      I18N.bind(byId('tournamentStatus'), tournaments.length ? 'tournamentLoadedCount' : 'noResults', { count: tournaments.length });
      render();
    } catch (error) {
      if (version !== generation || error.name === 'AbortError') return;
      I18N.bind(byId('tournamentStatus'), error.message || 'sourceUnavailable');
      byId('tournamentRetry').hidden = false;
    } finally {
      if (version === generation) { loading = false; byId('moreTournaments').disabled = false; byId('moreTournaments').hidden = !nextPage; }
    }
  }
  function visibleTournaments() {
    const query = byId('tournamentSearch').value.trim().toLowerCase();
    const player = byId('playerSearch').value.trim().toLowerCase();
    const archetype = byId('archetypeSearch').value.trim().toLowerCase();
    return tournaments.filter(tournament => tournament.name.toLowerCase().includes(query)
      && (!player && !archetype || (results.get(tournament.id) || []).some(deck => (deck.player || '').toLowerCase().includes(player) && (deck.archetype || '').toLowerCase().includes(archetype))));
  }
  async function loadResults(tournament, actionButton) {
    if (actionButton) actionButton.disabled = true;
    const version = generation;
    try {
      if (!results.has(tournament.id)) {
        const standings = await provider.standings(tournament, { signal: controller.signal });
        if (version !== generation) return;
        results.set(tournament.id, standings);
      }
      render();
      return true;
    } catch (error) {
      if (version === generation && error.name !== 'AbortError') I18N.bind(byId('tournamentStatus'), error.message || 'sourceUnavailable');
      return false;
    } finally { if (actionButton) actionButton.disabled = false; }
  }
  function render() {
    const grid = byId('tournamentGrid'); grid.replaceChildren();
    const playerQuery = byId('playerSearch').value.trim().toLowerCase();
    const archetypeQuery = byId('archetypeSearch').value.trim().toLowerCase();
    for (const tournament of visibleTournaments()) {
      const card = document.createElement('article'); card.className = 'tournament-card';
      const title = document.createElement('h2'); title.textContent = tournament.name;
      const details = document.createElement('p'); details.textContent = `${tournament.date ? new Date(tournament.date).toLocaleDateString(I18N.current) : '—'} · ${tournament.format || '—'} · ${tournament.participants ?? '—'} ${I18N.t('participants')}`;
      const location = document.createElement('p'); location.textContent = tournament.location || I18N.t('locationUnavailable');
      const source = document.createElement('p'); sourceLink(source, tournament.source, tournament.sourceUrl);
      card.append(title, details, location, source);
      const standings = results.get(tournament.id);
      if (!standings) {
        const open = button(I18N.t('viewResults'), () => loadResults(tournament, open)); card.append(open);
      } else {
        const sampleSelect = document.createElement('select'); sampleSelect.setAttribute('aria-label', I18N.t('sample'));
        for (const [value, key] of [['8', 'top8'], ['16', 'top16'], ['0', 'allLists']]) { const option = new Option(I18N.t(key), value); sampleSelect.add(option); }
        const list = document.createElement('div');
        function show() {
          list.replaceChildren(); const limit = Number(sampleSelect.value);
          for (const deck of standings.filter(deck => (!limit || deck.placing && deck.placing <= limit)
            && (deck.player || '').toLowerCase().includes(playerQuery) && (deck.archetype || '').toLowerCase().includes(archetypeQuery))) {
            const row = document.createElement('div'); row.className = 'standings-row';
            const label = document.createElement('span'); label.textContent = `#${deck.placing ?? '—'} ${deck.player || '—'} · ${deck.archetype || I18N.t('unknownArchetype')}`; row.append(label);
            if (deck.entries?.length) row.append(deckPreview(deck));
            else if (deck.deckUrl) { const link = document.createElement('a'); link.textContent = I18N.t('externalDeck'); link.href = deck.deckUrl; link.target = '_blank'; link.rel = 'noopener noreferrer'; row.append(link); }
            else { const absent = document.createElement('small'); absent.textContent = I18N.t('deckUnavailable'); row.append(absent); }
            list.append(row);
          }
          if (!list.children.length) list.textContent = I18N.t('noResults');
        }
        sampleSelect.onchange = show; show(); card.append(sampleSelect, list);
      }
      grid.append(card);
    }
    updateAnalysisOptions(); analyze();
  }
  function availableDecks() { return [...results.values()].flat().filter(deck => deck.entries?.length); }
  function comparisonDecks() { return [...availableDecks(), ...importedDecks]; }
  function setOptions(select, options, all = false) {
    const previous = select.value; select.replaceChildren();
    if (all) select.add(new Option(I18N.t('all'), ''));
    for (const [id, name] of options) select.add(new Option(name, id));
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
  }
  function updateAnalysisOptions() {
    const decks = availableDecks();
    setOptions(byId('analysisTournament'), tournaments.filter(tournament => results.has(tournament.id)).map(tournament => [tournament.id, tournament.name]), true);
    setOptions(byId('analysisArchetype'), [...new Set(decks.map(deck => deck.archetype).filter(Boolean))].sort().map(name => [name, name]), true);
    const oldSecond = byId('compareSecond').value;
    const selectableDecks = comparisonDecks();
    for (const id of ['compareFirst', 'compareSecond']) setOptions(byId(id), selectableDecks.map(deck => [deck.id, deck.provenance === 'local' ? deck.archetype : [deck.player, deck.tournament, deck.archetype].filter(Boolean).join(' - ')]));
    if (!oldSecond && selectableDecks.length > 1) byId('compareSecond').value = selectableDecks[1].id;
    byId('compareButton').disabled = selectableDecks.length < 2;
  }
  function analyze() {
    const format = filters().format;
    const target = byId('frequencyRanking'); target.replaceChildren();
    if (!format) { byId('analysisStatus').textContent = I18N.t('selectAnalysisFormat'); return; }
    const sample = Number(byId('analysisSample').value);
    const tournamentId = byId('analysisTournament').value;
    const archetype = byId('analysisArchetype').value;
    const decks = availableDecks().filter(deck => (!filters().start || Date.parse(deck.date) >= Date.parse(filters().start)) && (!filters().end || Date.parse(deck.date) <= Date.parse(filters().end) + 86399999) && (!sample || deck.placing && deck.placing <= sample)
      && (!tournamentId || deck.tournamentId === tournamentId) && (!archetype || deck.archetype === archetype));
    try {
      const analysis = MetaAnalysis.analyze(decks, { game: CardData.game, format, core: Number(byId('coreThreshold').value), flex: Number(byId('flexThreshold').value), section: byId('analysisSection').value });
      byId('analysisStatus').textContent = `${analysis.sample} ${I18N.t('decksAnalyzed')} · ${format} · ${filters().start || '—'} — ${filters().end || '—'} · ${analysis.sources.join(', ')} · ${I18N.t('sampleLimitNotice')}`;
      if (CardData.game === 'pokemon') byId('analysisStatus').textContent += ` ${I18N.t('pokemonIdentityNotice')}`;
      const query = byId('analysisCardSearch').value.normalize('NFKC').trim().toLocaleLowerCase();
      const matchingCards = query ? analysis.cards.filter(stat => stat.name.normalize('NFKC').toLocaleLowerCase().includes(query)) : analysis.cards;
      if (!analysis.sample || (query && !matchingCards.length)) {
        const message = document.createElement('p'); message.textContent = I18N.t(!analysis.sample ? 'analysisNoDecks' : 'analysisNoMatch'); target.append(message);
      }
      for (const [index, stat] of matchingCards.entries()) {
        const row = document.createElement('div'); row.className = 'frequency-row';
        const label = document.createElement('span'); label.textContent = `${index + 1}. ${stat.name}${CardData.game === 'pokemon' && stat.set ? ` (${stat.set} ${stat.number})` : ''} · ${I18N.t(stat.category)}`;
        const values = document.createElement('div');
        const frequency = document.createElement('p'); frequency.textContent = `${stat.frequency.toFixed(1)}% · ${stat.decks}/${analysis.sample} ${I18N.t('decks')} \u00b7 ${stat.copies} ${I18N.t('analysisCopiesTotal')} · ${stat.averageCopies.toFixed(2)} ${I18N.t('averageCopies')}`;
        const bar = document.createElement('progress'); bar.max = 100; bar.value = stat.frequency; bar.setAttribute('aria-label', `${stat.name}: ${stat.frequency.toFixed(1)}%`);
        values.append(frequency, bar);
        const distribution = document.createElement('small'); distribution.textContent = Object.entries(stat.archetypes).map(([name, count]) => `${name}: ${count}`).join(' · '); values.append(distribution);
        if (stat.history.length >= 2) { const history = document.createElement('p'); history.textContent = stat.history.map(period => `${period.month}: ${period.frequency.toFixed(1)}% (n=${period.sample})`).join(' → '); values.append(history); }
        row.append(label, values); target.append(row);
      }
    } catch (error) { byId('analysisStatus').textContent = I18N.t(error.message); }
  }
  function deckText(deck) {
    return ['main', 'sideboard'].map(section => {
      const entries = deck.entries.filter(entry => entry.section === section);
      return entries.length ? `${section === 'main' ? 'Deck' : 'Sideboard'}\n${entries.map(entry => `${entry.quantity} ${entry.name}${entry.set && entry.number ? ` (${entry.set}) ${entry.number}` : ''}`).join('\n')}` : '';
    }).filter(Boolean).join('\n\n');
  }
  function renderDeck() {
    if (!currentDeck) return;
    byId('deckTitle').textContent = currentDeck.archetype || I18N.t('deckName');
    byId('deckMetadata').textContent = `${currentDeck.player || '—'} · ${currentDeck.tournament || '—'} · #${currentDeck.placing ?? '—'} · ${currentDeck.format || '—'}`;
    byId('deckText').textContent = deckText(currentDeck);
    if (currentDeck.sourceUrl) sourceLink(byId('deckOrigin'), `${I18N.t('publishedList')} · ${currentDeck.source} · ${I18N.t('retrievedAt')}: ${new Date(currentDeck.fetchedAt).toLocaleString(I18N.current)}`, currentDeck.sourceUrl);
    else byId('deckOrigin').textContent = I18N.t('localImportNotice');
    byId('deckImages').querySelectorAll('figcaption').forEach(caption => {
      const { quantity, name, section } = caption.dataset;
      caption.textContent = I18N.t('deckImageCaption', { quantity, name, section: I18N.t(section === 'sideboard' ? 'sideboard' : 'mainDeck') });
    });
    renderDeckPrice();
  }
  function renderDeckPrice() {
    if (!deckPriceState) return;
    const { subtotal, priced, complete, total } = deckPriceState;
    delete byId('deckPrice').dataset.i18n;
    byId('deckPrice').textContent = `${I18N.t(complete ? 'deckEstimate' : 'pricedSubtotal')}: ${priced ? CardPrices.format({ value: subtotal, currency: 'CAD' }, I18N.current) : I18N.t('priceUnavailable')} · ${priced}/${total} ${I18N.t('copiesPriced')} · ${I18N.t('representativePrintings')}`;
  }
  async function openDeck(deck) {
    currentDeck = deck;
    deckPriceState = null;
    deckController?.abort(); deckController = new AbortController(); const signal = deckController.signal;
    focusBeforeDeck = document.activeElement;
    ['deckMetadata', 'deckOrigin', 'deckPrice', 'copyDeck', 'printDeck'].forEach(id => { byId(id).hidden = deck.provenance !== 'local'; });
    renderDeck(); byId('deckImages').replaceChildren(); I18N.bind(byId('deckPrice'), 'loading'); byId('deckCopyStatus').textContent = ''; delete byId('deckCopyStatus').dataset.i18n;
    const images = byId('deckImages');
    const figures = deck.entries.map(entry => {
      const figure = document.createElement('figure');
      const placeholder = document.createElement('div'); placeholder.className = 'deck-image-placeholder'; placeholder.textContent = entry.name;
      const art = document.createElement('div');
      DeckCardStack.update(art, entry.quantity);
      art.append(placeholder);
      const caption = document.createElement('figcaption');
      Object.assign(caption.dataset, { quantity: entry.quantity, name: entry.name, section: entry.section });
      caption.textContent = `${entry.quantity} \u00d7 ${entry.name} \u00b7 ${I18N.t(entry.section === 'sideboard' ? 'sideboard' : 'mainDeck')}`;
      figure.append(art, caption); images.append(figure); return figure;
    });
    if (!byId('deckDialog').open) byId('deckDialog').showModal();
    let subtotal = 0; let priced = 0; let total = 0;
    try {
      if (signal.aborted) return;
      const cardProvider = CardData.provider(deck.game);
      const batchSize = deck.game === 'mtg' ? 75 : 30;
      for (let offset = 0; offset < deck.entries.length; offset += batchSize) {
        const entries = deck.entries.slice(offset, offset + batchSize);
        const cards = await cardProvider.collection(entries, { signal });
        if (signal.aborted) return;
        entries.forEach((entry, index) => {
          const card = cards[index];
          const figure = figures[offset + index];
          const url = card?.images.normal || card?.images.small;
          if (url && /^https:\/\//i.test(url)) {
            const image = document.createElement('img'); image.alt = card.name; image.loading = 'lazy';
            const art = figure.querySelector('.card-copy-stack');
            const placeholder = art.querySelector('.deck-image-placeholder');
            image.onload = () => {
              art.style.setProperty('--deck-card-image', `url(${JSON.stringify(image.currentSrc || image.src)})`);
              art.classList.add('has-image');
              placeholder.hidden = true;
            };
            image.onerror = () => {
              image.remove();
              art.classList.remove('has-image');
              art.style.removeProperty('--deck-card-image');
              placeholder.hidden = false;
            };
            image.src = url;
            art.append(image);
          }
        });
        if (deck.provenance !== 'local') continue;
        await CardPrices.ready;
        if (signal.aborted) return;
        entries.forEach((entry, index) => { const price = cards[index] ? CardPrices.toCAD(CardPrices.main(cards[index])) : null; total += entry.quantity; if (price) { subtotal += price.value * entry.quantity; priced += entry.quantity; } });
        deckPriceState = { subtotal, priced, complete: priced === total && offset + entries.length >= deck.entries.length, total: deck.entries.reduce((sum, entry) => sum + entry.quantity, 0) };
        renderDeckPrice();
      }
    } catch (error) { if (!signal.aborted) { deckPriceState = null; I18N.bind(byId('deckPrice'), error.code || error.message || 'sourceUnavailable'); } }
  }
  async function compare() {
    comparisonController?.abort(); comparisonController = new AbortController();
    const signal = comparisonController.signal;
    const target = byId('comparison'); target.replaceChildren();
    const decks = comparisonDecks(); const first = decks.find(deck => deck.id === byId('compareFirst').value); const second = decks.find(deck => deck.id === byId('compareSecond').value);
    if (!first || !second) { target.textContent = I18N.t('comparisonNeedDecks'); return; }
    try {
      const rows = MetaAnalysis.compare(first, second);
      const summary = document.createElement('div'); summary.className = 'comparison-summary';
      for (const [key, count] of [
        ['compareShared', rows.filter(row => row.first && row.second).length],
        ['compareOnlyFirst', rows.filter(row => row.first && !row.second).length],
        ['compareOnlySecond', rows.filter(row => row.second && !row.first).length]
      ]) {
        const item = document.createElement('div');
        const number = document.createElement('strong'); number.textContent = count;
        const label = document.createElement('span'); label.textContent = I18N.t(key);
        item.append(number, label); summary.append(item);
      }
      target.append(summary);
      const note = document.createElement('p'); note.className = 'sample-note'; note.textContent = I18N.t('comparisonSectionNote'); target.append(note);
      const cardProvider = CardData.provider(first.game);
      for (const section of ['main', 'sideboard']) {
        const sectionRows = rows.filter(row => row.section === section).sort((a, b) => a.name.localeCompare(b.name));
        if (!sectionRows.length) continue;
        const heading = document.createElement('h3'); heading.className = 'comparison-heading'; heading.textContent = I18N.t(section === 'main' ? 'mainDeck' : 'sideboard'); target.append(heading);
        const table = document.createElement('table'); table.className = 'comparison-table';
        const head = document.createElement('thead'); const headRow = document.createElement('tr');
        for (const label of [I18N.t('compareCard'), byId('compareFirst').selectedOptions[0]?.textContent || I18N.t('firstDeck'), byId('compareSecond').selectedOptions[0]?.textContent || I18N.t('secondDeck')]) {
          const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; headRow.append(th);
        }
        head.append(headRow); table.append(head);
        const body = document.createElement('tbody');
        const pageRows = [];
        for (const row of sectionRows) {
          const tr = document.createElement('tr');
          const nameCell = document.createElement('th'); nameCell.scope = 'row';
          const cardName = document.createElement('div'); cardName.className = 'comparison-card';
          const placeholder = document.createElement('span'); placeholder.className = 'comparison-art'; placeholder.setAttribute('aria-hidden', 'true');
          const name = document.createElement('span'); name.textContent = row.name + (first.game === 'pokemon' && row.set && row.number ? ` (${row.set.toUpperCase()} ${row.number})` : '');
          cardName.append(placeholder, name); nameCell.append(cardName); tr.append(nameCell);
          for (const [value, other] of [[row.first, row.second], [row.second, row.first]]) {
            const cell = document.createElement('td');
            const badge = document.createElement('span'); badge.className = `comparison-count${value > other ? ' is-higher' : ''}${!value ? ' is-empty' : ''}`;
            badge.textContent = value; cell.append(badge); tr.append(cell);
          }
          body.append(tr);
          const entry = [...first.entries, ...second.entries].find(item => item.section === section && item.name === row.name && (first.game !== 'pokemon' || (item.set || null) === row.set && (item.number || null) === row.number));
          pageRows.push({ element: tr, entry, placeholder, loaded: false, pending: false });
        }
        table.append(body); const scroll = document.createElement('div'); scroll.className = 'comparison-table-wrap'; scroll.append(table); target.append(scroll);
        const navigation = document.createElement('nav'); navigation.className = 'comparison-pagination';
        navigation.setAttribute('aria-label', I18N.t(section === 'main' ? 'mainDeck' : 'sideboard'));
        const previous = document.createElement('button'); previous.type = 'button'; previous.className = 'btn-secondary'; previous.textContent = I18N.t('previousPage');
        const status = document.createElement('span'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
        const next = document.createElement('button'); next.type = 'button'; next.className = 'btn-secondary'; next.textContent = I18N.t('nextPage');
        navigation.append(previous, status, next); target.append(navigation);
        const pageSize = 4;
        let page = 0;
        async function showPage() {
          const start = page * pageSize;
          const visible = pageRows.slice(start, start + pageSize);
          pageRows.forEach((item, index) => { item.element.hidden = index < start || index >= start + pageSize; });
          status.textContent = `${start + 1} - ${Math.min(start + pageSize, pageRows.length)} / ${pageRows.length}`;
          previous.disabled = page === 0; next.disabled = start + pageSize >= pageRows.length;
          const batch = visible.filter(item => item.entry && !item.loaded && !item.pending);
          if (!batch.length) return;
          batch.forEach(item => { item.pending = true; });
          try {
            const cards = await cardProvider.collection(batch.map(item => item.entry), { signal });
            if (signal.aborted) return;
            batch.forEach(({ placeholder }, index) => {
              const card = cards[index]; const url = card?.images?.normal || card?.images?.small;
              if (!url || !/^https:\/\//i.test(url)) return;
              const img = document.createElement('img'); img.src = url; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
              img.onerror = () => img.remove(); placeholder.append(img);
            });
            batch.forEach(item => { item.loaded = true; });
          } catch { /* Counts stay usable when images cannot be loaded. */ }
          finally { batch.forEach(item => { item.pending = false; }); }
        }
        previous.onclick = () => { if (page > 0) { page--; void showPage(); } };
        next.onclick = () => { if ((page + 1) * pageSize < pageRows.length) { page++; void showPage(); } };
        navigation.hidden = pageRows.length <= pageSize;
        void showPage();
      }
    } catch (error) {
      if (signal.aborted) return;
      if (!target.children.length) target.textContent = I18N.t(error.message || 'sourceUnavailable');
    }
  }
  function init() {
    const tabs = [...document.querySelectorAll('.workspace-tabs [role="tab"]')];
    function activateTab(tab) {
      tabs.forEach(element => {
        const selected = element === tab;
        element.setAttribute('aria-selected', String(selected));
        element.tabIndex = selected ? 0 : -1;
        byId(element.getAttribute('aria-controls')).hidden = !selected;
      });
    }
    tabs.forEach((tab, index) => {
      tab.onclick = () => activateTab(tab);
      tab.onkeydown = event => {
        const destination = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
        if (destination === null) return;
        event.preventDefault(); activateTab(tabs[destination]); tabs[destination].focus();
      };
    });
    byId('configureAnalysis').onclick = () => { activateTab(byId('resultsTab')); byId('tournamentFormat').focus(); };
    setOptions(byId('tournamentFormat'), formats[CardData.game].map(value => [value, value]), true);
    byId('tournamentFormat').value = CardData.game === 'mtg' ? 'Modern' : 'STANDARD';
    sourceLink(byId('tournamentSource'), `${I18N.t('source')}: ${CardData.game === 'mtg' ? 'TopDeck.gg' : 'Limitless TCG'}`, CardData.game === 'mtg' ? 'https://topdeck.gg' : 'https://play.limitlesstcg.com');
    byId('tournamentFilters').onsubmit = event => { event.preventDefault(); void load(true); };
    document.querySelectorAll('[data-period]').forEach(option => { option.onclick = () => { if (period === option.dataset.period) return; period = option.dataset.period; document.querySelectorAll('[data-period]').forEach(item => item.setAttribute('aria-pressed', String(item === option))); void load(true); }; });
    for (const id of ['tournamentSearch', 'playerSearch', 'archetypeSearch']) byId(id).oninput = render;
    byId('tournamentFormat').onchange = () => { void load(true); };
    byId('moreTournaments').onclick = () => load(); byId('tournamentRetry').onclick = () => load();
    async function loadAllStandings() {
      const button = byId('loadStandings');
      const comparisonButton = byId('comparisonLoad');
      if (button.disabled) return;
      if (!tournaments.length) {
        byId('comparisonLoadStatus').textContent = byId('tournamentStatus').textContent || I18N.t('noResults');
        return;
      }
      button.disabled = comparisonButton.disabled = true;
      I18N.bind(byId('comparisonLoadStatus'), 'loading');
      const version = generation;
      let failed = false;
      try {
        for (const tournament of tournaments) {
          if (version !== generation) break;
          if (!await loadResults(tournament)) failed = true;
        }
        if (version === generation) {
          if (failed) I18N.bind(byId('comparisonLoadStatus'), 'analysisPartial');
          else { delete byId('comparisonLoadStatus').dataset.i18n; byId('comparisonLoadStatus').textContent = ''; }
        }
      } finally { button.disabled = comparisonButton.disabled = false; }
    }
    byId('loadStandings').onclick = loadAllStandings;
    byId('analysisFilters').onsubmit = async event => {
      event.preventDefault();
      const button = event.currentTarget.querySelector('[type="submit"]');
      if (button.disabled) return;
      button.disabled = true;
      const version = generation;
      let incomplete = false;
      try {
        const selected = byId('analysisTournament').value;
        const targets = tournaments.filter(tournament => (!selected || tournament.id === selected) && !results.has(tournament.id));
        for (const tournament of targets) {
          if (version !== generation) return;
          byId('analysisStatus').textContent = I18N.t('analysisLoading');
          if (!await loadResults(tournament)) incomplete = true;
        }
        if (version !== generation) return;
        analyze();
        if (incomplete) byId('analysisStatus').textContent += ` \u00b7 ${I18N.t('analysisPartial')}`;
      } finally { button.disabled = false; }
    };
    byId('compareButton').onclick = compare;
    byId('comparisonLoad').onclick = loadAllStandings;
    byId('pasteDeckForm').onsubmit = event => {
      event.preventDefault();
      try {
        const parsed = DeckImport.parse(byId('pasteDeck').value, { game: CardData.game });
        if (!parsed.entries.length || parsed.warnings.length) throw new Error('invalidImport');
        const deck = { id: `local:${++importedDeckCounter}`, game: CardData.game, format: byId('importDeckFormat').value.trim() || filters().format, archetype: byId('importDeckName').value.trim() || I18N.t('deckName'), entries: parsed.entries, provenance: 'local', source: 'local' };
        importedDecks.push(deck);
        updateAnalysisOptions();
        byId('compareSecond').value = deck.id;
        byId('importStatus').textContent = ''; delete byId('importStatus').dataset.i18n; void openDeck(deck);
      } catch (error) { I18N.bind(byId('importStatus'), error.message); }
    };
    byId('openDeckSearch').href = gameUrl('card.html', { source: 'file' });
    byId('openDeckSearch').onclick = event => {
      event.preventDefault();
      if (!currentDeck) return;
      if (!AppStorage.session.setItem('fileCards', JSON.stringify({ version: 2, entries: currentDeck.entries, fromCompetition: true }))) { I18N.bind(byId('deckCopyStatus'), 'importStorageUnavailable'); return; }
      location.href = gameUrl('card.html', { source: 'file' });
    };
    byId('closeDeck').onclick = () => byId('deckDialog').close();
    byId('deckDialog').addEventListener('close', () => { deckController?.abort(); focusBeforeDeck?.focus(); });
    byId('copyDeck').onclick = async () => {
      try { await navigator.clipboard.writeText(deckText(currentDeck)); I18N.bind(byId('deckCopyStatus'), 'copied'); }
      catch { I18N.bind(byId('deckCopyStatus'), 'copyFailed'); }
    };
    byId('printDeck').onclick = () => window.print();
    window.addEventListener('languageChanged', () => {
      setOptions(byId('tournamentFormat'), formats[CardData.game].map(value => [value, value]), true);
      sourceLink(byId('tournamentSource'), `${I18N.t('source')}: ${CardData.game === 'mtg' ? 'TopDeck.gg' : 'Limitless TCG'}`, CardData.game === 'mtg' ? 'https://topdeck.gg' : 'https://play.limitlesstcg.com');
      render(); renderDeck();
      if (byId('comparison').textContent) compare();
    });
    I18N.updateDOM(); void load();
  }
  document.addEventListener('DOMContentLoaded', init);
  window.addEventListener('pagehide', () => { controller.abort(); deckController?.abort(); comparisonController?.abort(); });
  return { deckText };
})();
