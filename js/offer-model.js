// Shared by the browser and Node. Retail sources do not document zero as a sale price.
const OfferModel = (() => {
  const ttl = Object.freeze({ offer: 600000, empty: 60000, failure: 15000 });
  const isCents = value => Number.isSafeInteger(value) && value > 0;
  function decimalCents(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
    if (!match) return null;
    const cents = Number(match[1] + (match[2] || '').padEnd(2, '0'));
    return isCents(cents) ? cents : null;
  }
  function normalizePrice(offer) {
    if (offer?.currency !== 'CAD' || typeof offer.available !== 'boolean') return null;
    const cents = decimalCents(offer.price);
    if (!cents || offer.priceCents !== undefined && offer.priceCents !== cents) return null;
    return { ...offer, priceCents: cents, price: cents / 100 };
  }
  function compatible(offer, card = {}) {
    if (offer.game && card.game && offer.game !== card.game) return false;
    const id = card.printingId || card.id;
    if (id && offer.printingId && String(id) !== String(offer.printingId)) return false;
    for (const field of ['name', 'setCode', 'number']) {
      if (card[field] != null && offer[field] != null && String(card[field]).toLowerCase() !== String(offer[field]).toLowerCase()) return false;
    }
    if (card.language && offer.language && offer.language !== card.language) return false;
    return ['finish', 'condition', 'art', 'edition'].every(key => !card[key] || card[key] === offer[key]);
  }
  function compare(a, b) {
    return Number(b.available === true) - Number(a.available === true)
      || Number(a.matchLevel === 'edition') - Number(b.matchLevel === 'edition')
      || (a.priceCents ?? decimalCents(a.min) ?? Infinity) - (b.priceCents ?? decimalCents(b.min) ?? Infinity)
      || a.url.localeCompare(b.url);
  }
  function oldest(value, fallback) {
    const dates = [value?.checkedAt, ...['offers', 'ranges', 'listings'].flatMap(key =>
      Array.isArray(value?.[key]) ? value[key].map(row => row?.checkedAt) : [])].filter(Boolean);
    return dates.reduce((min, date) => Math.min(min, Date.parse(date)), fallback);
  }
  function lifetime(value, limits = ttl) {
    return !value || value.interrupted || value.unavailable?.length ? limits.failure
      : value.offers?.length ? limits.offer : limits.empty;
  }
  return { decimalCents, isCents, normalizePrice, compatible, compare, ttl, oldest, lifetime };
})();
if (typeof module !== 'undefined') module.exports = OfferModel;
