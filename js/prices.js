const CardPrices = (() => {
  const rateUrl = 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD,FXEURCAD/json?recent=1';
  const maxAge = 7 * 86400000;
  const refreshInterval = 3600000;
  let rates = null;
  let pending = null;
  let retryAt = 0;
  // Reference feeds supply decimal units, never cents. Only accept decimal
  // literals, with explicit zero opt-in from the source adapter.
  function decimal(raw, allowZero = false) {
    if (!['string', 'number'].includes(typeof raw) || !/^\d{1,14}(?:\.\d{1,12})?$/.test(String(raw))) return null;
    const amount = Number(raw);
    return (amount > 0 || allowZero && amount === 0) && amount <= Number.MAX_SAFE_INTEGER / 100 ? amount : null;
  }
  function validRates(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value?.date)) return false;
    const age = Date.now() - Date.parse(value?.date);
    return Number.isFinite(age) && age >= 0 && age <= maxAge
      && new Date(value.date).toISOString().slice(0, 10) === value.date
      && ['USD', 'EUR'].every(currency => typeof value[currency] === 'number' && decimal(value[currency]) != null);
  }
  if (typeof AppStorage !== 'undefined') {
    const cached = AppStorage.session.readJSON('cadExchangeRates', null);
    if (validRates(cached)) rates = cached;
  }
  async function loadRates(fetchImpl) {
    if (pending) return pending;
    const now = Date.now();
    if (!fetchImpl && (now < retryAt || validRates(rates) && rates.fetchedAt <= now && now - rates.fetchedAt < refreshInterval)) {
      return validRates(rates) ? rates : null;
    }
    fetchImpl ||= (...args) => fetch(...args);
    pending = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetchImpl(rateUrl, { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!response.ok) {
          if (response.status === 429) {
            const wait = response.headers.get('retry-after');
            retryAt = /^\d+$/.test(wait) ? Date.now() + Number(wait) * 1000 : Date.parse(wait) || Date.now() + 60000;
          }
          throw new Error('exchangeRateUnavailable');
        }
        const data = await response.json();
        const observation = data.observations?.at(-1);
        const value = { date: observation?.d, fetchedAt: Date.now(), USD: decimal(observation?.FXUSDCAD?.v), EUR: decimal(observation?.FXEURCAD?.v) };
        if (!validRates(value)) throw new Error('exchangeRateUnavailable');
        if (!validRates(rates) || rates.date <= value.date) rates = value;
        retryAt = 0;
        if (typeof AppStorage !== 'undefined') AppStorage.session.setItem('cadExchangeRates', JSON.stringify(rates));
      } catch {
        retryAt = Math.max(retryAt, Date.now() + 30000);
        if (!validRates(rates)) rates = null;
      } finally { clearTimeout(timer); }
      return rates;
    })();
    try { return await pending; } finally { pending = null; }
  }
  const fields = { usd: ['USD', 'normal', 'TCGplayer'], usd_foil: ['USD', 'foil', 'TCGplayer'],
    usd_etched: ['USD', 'etched', 'TCGplayer'], eur: ['EUR', 'normal', 'Cardmarket'],
    eur_foil: ['EUR', 'foil', 'Cardmarket'], tix: ['TIX', 'digital', 'Cardhoarder'] };
  function entries(card) {
    if (!card?.id) return [];
    if (Array.isArray(card.metadata?.priceRecords)) return card.metadata.priceRecords.filter(price => price?.printingId === card.id
      && (!price.game || price.game === card.game) && (!price.source || !card.source || price.source === card.source)
      && typeof price.value === 'number' && decimal(price.value, price.source === 'scryfall') != null
      && ['CAD', 'USD', 'EUR', 'TIX'].includes(price.currency));
    if (card.source && card.source !== 'scryfall') return [];
    return Object.entries(fields).flatMap(([field, [currency, variant, market]]) => {
      const value = decimal(card.prices?.[field], true);
      if (value == null) return [];
      return [{ printingId: card.id, currency, variant, market, value,
        source: card.source || 'scryfall', updatedAt: card.priceUpdatedAt || null, fetchedAt: card.fetchedAt || null }];
    });
  }
  function main(card, variant = 'normal') {
    const prices = entries(card).filter(price => price.variant === variant);
    for (const currency of ['CAD', 'USD', 'EUR']) {
      const matches = prices.filter(price => price.currency === currency);
      if (matches.length === 1) return matches[0];
    }
    return null;
  }
  // Multiply exact decimal digits, then round the unit price HALF_UP to
  // Canadian cents once. Quantities always multiply the displayed unit price.
  function convertedCents(value, rate) {
    const [units, fraction = ''] = String(value).split('.');
    const [factor, decimals = ''] = String(rate).split('.');
    const denominator = 10n ** BigInt(fraction.length + decimals.length);
    const numerator = BigInt(units + fraction) * BigInt(factor + decimals) * 100n;
    const cents = Number((numerator + denominator / 2n) / denominator);
    return Number.isSafeInteger(cents) ? cents : null;
  }
  function toCAD(price) {
    if (typeof price?.value !== 'number' || decimal(price.value, true) == null) return null;
    const native = price.currency === 'CAD';
    if (!native && (!['USD', 'EUR'].includes(price.currency) || !validRates(rates))) return null;
    const cents = convertedCents(price.value, native ? 1 : rates[price.currency]);
    if (cents == null) return null;
    return { ...price, currency: 'CAD', cents, value: cents / 100,
      ...(!native && { originalCurrency: price.currency, originalValue: price.value, rateDate: rates.date, rate: rates[price.currency] }) };
  }
  function format(price, lang = 'en') {
    if (typeof price?.value !== 'number' || decimal(price.value, true) == null) return null;
    if (price.currency === 'TIX') return `${price.value.toFixed(2)} TIX`;
    const converted = toCAD(price);
    if (!converted) return null;
    const formatted = money(converted, lang);
    return price.generalReference
      ? (typeof I18N !== 'undefined' ? I18N.t('generalPriceReference') : 'General reference: {price}').replace('{price}', formatted)
      : formatted;
  }
  const formatters = new Map();
  function money(price, lang) {
    const key = lang + price.currency;
    if (!formatters.has(key)) formatters.set(key, new Intl.NumberFormat(lang, { style: 'currency', currency: price.currency, currencyDisplay: 'code' }));
    return formatters.get(key).format(price.value).replace(/ /g, '\u00a0');
  }
  function referenceNote(card) {
    const markets = [...new Set(entries(card).map(price => price.market))].join('/') || 'TCGplayer/Cardmarket';
    return I18N.t('referencePriceNote').replace('{market}', markets).replace('{date}', validRates(rates) ? rates.date : I18N.t('exchangeRateUnavailable'));
  }
  function formatReference(price, lang = 'en') {
    if (typeof price?.value !== 'number' || decimal(price.value, true) == null || !['CAD', 'USD', 'EUR'].includes(price.currency)) return null;
    const converted = toCAD(price);
    const amount = money(converted || price, lang);
    const key = price.generalReference || !price.printingId ? 'generalPriceReference' : 'marketReference';
    const label = typeof I18N !== 'undefined' ? I18N.t(key) : 'General reference: {price}';
    return [label.replace('{price}', amount), price.variant !== 'normal' && price.variant, price.market,
      converted?.rateDate && `${price.currency} → CAD · ${converted.rateDate}`].filter(Boolean).join(' · ');
  }
  function estimate(entries, cards) {
    const result = { cents: 0, priced: 0, total: 0, main: 0, sideboard: 0, rateDate: null };
    entries.forEach((entry, index) => {
      const { quantity } = entry;
      if (!Number.isSafeInteger(quantity) || quantity <= 0) return;
      result.total += quantity;
      const card = cards[index];
      if (!card || entry.printingId && card.id !== entry.printingId || entry.game && card.game !== entry.game) return;
      if (card.game === 'mtg') {
        if (entry.set && card.collection?.id && entry.set.toLowerCase() !== card.collection.id.toLowerCase()) return;
        if (entry.number && card.number && String(entry.number).toLowerCase() !== String(card.number).toLowerCase()) return;
      }
      const record = main(card, entry.finish || 'normal');
      if (!record || record.generalReference && (entry.set || entry.number || entry.printingId)) return;
      const price = toCAD(record);
      if (!price) return;
      const line = price.cents * quantity;
      if (!Number.isSafeInteger(result.cents + line)) return;
      result.cents += line;
      result[entry.section === 'sideboard' ? 'sideboard' : 'main'] += line;
      result.priced += quantity;
      if (price.rateDate) result.rateDate = price.rateDate;
    });
    result.complete = result.total > 0 && result.priced === result.total;
    return result;
  }
  function formatEstimate(result) {
    const { cents, priced, total, complete, rateDate } = result;
    const amount = priced ? money({ value: cents / 100, currency: 'CAD' }, I18N.current) : I18N.t('priceUnavailable');
    return [`${I18N.t(complete ? 'deckEstimate' : 'pricedSubtotal')} · ${amount}`, `${priced}/${total} ${I18N.t('copiesPriced')}`,
      I18N.t('representativePrintings'), rateDate && I18N.t('exchangeRateDate', { date: rateDate })].filter(Boolean).join(' · ');
  }
  return { decimal, referenceNote, entries, main, format, formatReference, toCAD, loadRates, estimate, formatEstimate,
    get ready() { return loadRates(); }, get rateDate() { return validRates(rates) ? rates.date : null; } };
})();
if (typeof module !== 'undefined') module.exports = CardPrices;
