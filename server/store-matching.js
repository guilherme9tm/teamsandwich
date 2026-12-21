const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const decode = value => String(value).replace(/&(?:amp|quot|apos|lt|gt|#39|#x27);/g, entity => ({
  '&amp;': '&', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&#x27;': "'", '&lt;': '<', '&gt;': '>'
})[entity]);
const tagsOf = product => (Array.isArray(product.tags) ? product.tags : String(product.tags || '').split(','))
  .filter(tag => typeof tag === 'string').map(tag => tag.trim());
const collector = value => normalize(value).replace(/^([a-z]*)0+(?=\d)/, '$1');
const setCode = value => normalize(value).replaceAll(' ', '');
const mtgSet = value => normalize(value).replace(/^universes beyond /, '');
const tagFields = (tags, pattern) => tags.map(tag => pattern.exec(tag)?.[1]).filter(Boolean);
const gameNames = {
  mtg: /\b(?:mtg|magic the gathering|magic singles?)\b/,
  pokemon: /\b(?:pokemon|pkmn|ptcg)\b/,
  yugioh: /\b(?:yu gi oh|yu gi oh tcg|yugioh|ygo)\b/,
  onepiece: /\b(?:one piece|onepiece|optcg)\b/
};
const conditionNames = [
  ['NM', /\b(?:nm|near mint)\b/], ['LP', /\b(?:lp|lightly played|light played)\b/],
  ['SP', /\b(?:sp|slightly played)\b/], ['MP', /\b(?:mp|moderately played|moderate played)\b/],
  ['HP', /\b(?:hp|heavily played|heavy played)\b/], ['DMG', /\b(?:dmg|damaged|damage)\b/],
  ['PL', /\b(?:pl|played)\b/]
];
const finishes = [
  ['reverse-holo', /\breverse(?: holo(?:foil|graphic)?| foil)?\b/],
  ['etched', /\betched\b/], ['normal', /\b(?:normal|regular finish|non ?(?:foil|holo(?:foil|graphic)?))\b/],
  ['holo', /\bholo(?:foil|graphic)?\b/], ['foil', /\bfoil\b/]
];
const artworks = [
  ['manga', /\bmanga(?: rare)?\b/], ['super-leader-parallel', /\bsuper leader parallel\b/],
  ['wanted-poster', /\bwanted poster\b/], ['alternate', /\b(?:(?:alternate|alt)(?: art(?:work)?)?|alternative art)\b/],
  ['parallel', /\bparallel\b/], ['extended', /\bextended art\b/], ['showcase', /\bshowcase\b/],
  ['borderless', /\bborderless\b/],
  ['exclusive', /\b(?:cosmos holo|costco exclusive|store exclusive|stamped|holo?iday calendar|advent calendar)\b/]
];
const editions = [
  ['first', /\b(?:first|1st) (?:edition|ed)\b|^first$/], ['unlimited', /\bunlimited\b/],
  ['promo', /\b(?:promos?|promotional|prerelease)\b/]
];
const languages = [
  ['en', /\benglish\b/], ['fr', /\b(?:french|francais)\b/], ['de', /\b(?:german|deutsch)\b/],
  ['es', /\b(?:spanish|espanol)\b/], ['pt', /\b(?:portuguese|portugues)\b/],
  ['ja', /\b(?:japanese|jpn)\b/], ['ko', /\bkorean\b/], ['zh', /\bchinese\b/],
  ['it', /\bitalian\b/], ['ru', /\brussian\b/]
];
function identify(value, rules) {
  const text = normalize(value);
  return rules.find(([, regex]) => regex.test(text))?.[0] || null;
}
function language(value, label) {
  const code = normalize(value);
  return languages.find(([id]) => id === code)?.[0] || identify([value, label].join(' '), languages);
}
function artwork(value, game) {
  const label = normalize(value);
  return identify(label, artworks) || (game === 'onepiece' ? label.match(/\b(?:sp|gold|reprint)\b/)?.[0] : null);
}
function expectedArt(card) {
  if (card.art) return card.art;
  if (card.game === 'onepiece') {
    const named = artwork(card.name, card.game);
    if (named) return named;
    // Artwork suffixes such as _p1 identify distinct prints. Their ordinal is
    // not a retailer's art description, so it cannot prove a regular printing.
    if (/_p\d+$/i.test(card.printingId || card.id)) return null;
  }
  return 'regular';
}
function titleParts(title, card) {
  // Card names may themselves contain parentheses or spaced dashes.
  const name = card.game === 'onepiece' ? card.name.replace(/\s*\((?:\d+|parallel|alternate art|alt art|manga(?: rare)?|super leader parallel|wanted poster|sp|gold|reprint)\)/gi, '') : card.name;
  const boundaries = [...title.matchAll(/\s+[–—|]|\s+-\s+|\s*[\[({#]/g)].map(match => match.index);
  const wanted = normalize(name);
  const end = [title.length, ...boundaries].find(index => normalize(title.slice(0, index)) === wanted);
  return end == null ? null : title.slice(end);
}
function productTraits(product, card, suffix = titleParts(decode(product.title || '').trim(), card), tags = tagsOf(product)) {
  const read = pattern => tagFields(tags, pattern)[0];
  const lang = product.language || read(/^(?:language|lang)[_: ]+(.+)$/i);
  const finish = product.finish || read(/^(?:finish|foiling)[_: ]+(.+)$/i);
  const art = product.art || read(/^(?:art|artwork)[_: ]+(.+)$/i);
  const edition = product.edition || read(/^edition[_: ]+(.+)$/i);
  return {
    condition: identify(product.condition || read(/^condition[_: ]+(.+)$/i), conditionNames),
    finish: identify(finish || suffix, finishes), art: artwork(art || suffix, card.game) || 'regular',
    edition: identify(edition || suffix, editions), language: language(lang, suffix)
  };
}
function variantTraits(product, variant, card) {
  const label = variant.title || '';
  const item = productTraits(product, card);
  const specific = {
    condition: identify(variant.condition || label, conditionNames),
    finish: identify(variant.finish || label, finishes),
    // A standalone SP variant is a physical condition, unlike an SP artwork.
    art: artwork(variant.art || label.replace(/\bSP\b/i, ''), card.game),
    edition: identify(variant.edition || label, editions),
    language: language(variant.language, label)
  };
  for (const [key, value] of Object.entries(specific)) {
    if (!value) continue;
    if (item[key] && item[key] !== 'regular' && item[key] !== value) return null;
    item[key] = value;
  }
  if (item.art !== expectedArt(card)) return null;
  if (item.edition === 'promo' && !expectsPromo(card)) return null;
  if (item.language && item.language !== (card.language || 'en')) return null;
  return item;
}
function expectsPromo(card) {
  return card.edition === 'promo' || /\b(?:promos?|promotional|prerelease|promotion)\b/i.test([card.name, card.set, card.rarity].join(' '))
    || card.printingId?.startsWith('promos~');
}

// A collector number is evidence only in a recognized field. Never borrow
// a standalone numeric tag, a set year or the denominator of a fraction.
function collectorEvidence(suffix, tags, product, card) {
  const numbers = [product.collector_number, product.collectorNumber,
    ...tagFields(tags, /^(?:collector[_: -]*(?:number|no\.?|#)|number)[_: #=-]+([a-z]*\d+[a-z]?)(?:\s*\/\s*\w+)?$/i)]
    .filter(value => value != null && value !== '');
  const codes = [product.setCode, product.set_code, ...tagFields(tags, /^set[_ -]?code[_: ]+(.+)$/i)].filter(Boolean);
  const codeField = /[\[(]([a-z0-9.]+)\s*-\s*([a-z]*\d+[a-z]?)(?:\s*\/\s*\w+)?[\])]/gi;
  for (const match of suffix.matchAll(codeField)) {
    codes.push(match[1]);
    numbers.push(match[2]);
  }
  for (const match of suffix.matchAll(/\b([a-z]*\d+[a-z]?)\s*\/\s*[a-z]*\d+\b/gi)) numbers.push(match[1]);
  for (const match of suffix.replace(codeField, '').matchAll(/(?:[\[(#]\s*|^\s*[-–—|]\s+)([a-z]*\d+[a-z]?)(?=[)\]\s]|$)/gi)) {
    const field = match[1];
    if (setCode(field) === setCode(card.set) || setCode(field) === setCode(card.setCode)) continue;
    // "(M10)" is a retailer's set code, not collector #10.
    if (card.game === 'mtg' && /^[a-z]+\d+/i.test(field) && !match[0].includes('#')) continue;
    numbers.push(field);
  }
  const afterSet = suffix.match(/\]\s+#?(\d+[a-z]?)$/i)?.[1];
  if (afterSet) numbers.push(afterSet);
  return { numbers: numbers.map(collector), codes: codes.map(setCode) };
}
function collectorLevel(suffix, tags, product, card) {
  const { numbers, codes } = collectorEvidence(suffix, tags, product, card);
  const wanted = collector(card.number);
  if (wanted && numbers.some(number => number !== wanted)) return null;
  if (card.setCode && codes.some(code => code !== setCode(card.setCode))) return null;
  if (card.game === 'mtg' && !expectsPromo(card) && !/\bthe list\b/i.test(card.set)
    && /\b(?:prerelease|promo pack|the list)\b/i.test(suffix)) return null;
  const fields = [product.vendor, ...tags.map(tag => tag.replace(/^set[_: ]+/i, '')),
    ...suffix.split(/[\[\](){}]|\s+[-–—|]\s+/)];
  const set = normalize(card.set);
  const correctSet = card.game === 'mtg' ? fields.some(field => mtgSet(field) === mtgSet(card.set))
    : fields.some(field => normalize(field) === set || normalize(field).endsWith(' ' + set)
      || normalize(field).startsWith(set + ' 25th anniversary'));
  if (card.set && !correctSet && !(card.setCode && codes.length)) return null;
  if (wanted && numbers.length) return 'printing';
  if (!wanted) return card.set ? 'edition' : 'card';
  if (card.game !== 'mtg' || !card.set) return null;
  // For unnumbered products a full edition name or a vendor-confirmed code
  // is required. Explicitly conflicting evidence has already been rejected.
  const bracket = suffix.match(/^\s+\[([^\]]+)\]$/);
  if (bracket && mtgSet(bracket[1]) === mtgSet(card.set)) return 'edition';
  const simple = suffix.match(/^(?:\s+\(Foil\))?\s+\(([a-z0-9]{2,8})\)$/i);
  return simple && /[a-z]/i.test(simple[1]) && (!card.setCode || setCode(card.setCode) === setCode(simple[1]))
    && mtgSet(product.vendor) === mtgSet(card.set) ? 'edition' : null;
}

function matchLevel(product, card) {
  if (!product || typeof product.title !== 'string' || !card?.name || product.title.length > 600) return null;
  const tags = tagsOf(product);
  const title = decode(product.title).trim();
  const suffix = titleParts(title, card);
  if (suffix == null) return null;
  const brand = normalize([product.game, product.type, product.product_type, product.vendor, ...tags].join(' '));
  const context = ' ' + normalize([suffix, product.vendor, ...tags].join(' ')) + ' ';
  if (card.game !== 'mtg' && [product.game, product.type, product.vendor, ...tags].some(value =>
    /^(?:(?:game|brand) )?magic$/.test(normalize(value)))) return null;
  if (Object.entries(gameNames).some(([id, regex]) => card.game !== id && regex.test(brand + ' ' + normalize(suffix)))) return null;
  if (/\b(?:accessor(?:y|ies)|sealed|deck box|playmat|sleeves|booster box)\b/.test(brand)
    || /\b(?:bundle|playset|booster (?:box|pack)|sleeves|playmat|deck box|token pack)\b/i.test(suffix)) return null;
  if (card.printingId && product.printingId && product.printingId !== card.printingId) return null;
  const traits = productTraits(product, card, suffix, tags);
  if (traits.art !== expectedArt(card) || traits.edition === 'promo' && !expectsPromo(card)) return null;
  if (traits.language && traits.language !== (card.language || 'en')) return null;
  if (['condition', 'finish', 'edition'].some(key => card[key] && traits[key] && card[key] !== traits[key])) return null;
  const rarities = [product.rarity, ...tagFields(tags, /^rarity[_: ]+(.+)$/i)].filter(Boolean);
  if (card.rarity && rarities.some(value => normalize(value) !== normalize(card.rarity))) return null;
  if (card.game === 'mtg' || card.game === 'pokemon') return collectorLevel(suffix, tags, product, card);
  const contains = value => context.includes(' ' + normalize(value) + ' ');
  if (card.number) {
    if (!contains(card.number)) return null;
    // A matching tag cannot cancel a contradictory card code printed in the title.
    const pattern = card.game === 'onepiece' ? /\b(?:[A-Z]{1,5}\d{1,3}|P)-\d{3}\b/gi
      : /\b[A-Z0-9]{2,8}-(?:[A-Z]{1,3})?\d{2,4}[A-Z]?\b/gi;
    const explicit = [suffix, ...tags, product.collector_number, product.collectorNumber]
      .flatMap(field => String(field || '').match(pattern) || []);
    if (explicit.some(code => normalize(code) !== normalize(card.number))) return null;
  }
  if (card.game === 'onepiece') {
    // A printed One Piece code is shared by promotional and alternate artwork.
    if (card.set && (product.vendor || /\)\s+-\s+/.test(suffix)) && !contains(card.set)) return null;
  } else if (card.game === 'yugioh') {
    if (!card.number && !gameNames.yugioh.test(brand) && !/\b[A-Z0-9]{2,8}-(?:EN)?[A-Z]?\d{2,3}\b/i.test(suffix)) return null;
    // "Secret Rare" must not select a "Quarter Century Secret Rare".
    const fields = [...suffix.split(/[\[\](){}]|\s+[-–—|]\s+/), ...rarities];
    if (card.rarity && !fields.some(field => normalize(field) === normalize(card.rarity))) return null;
  } else return null;
  if (card.number) return 'printing';
  return !card.set ? 'card' : contains(card.set) ? 'edition' : null;
}
function matches(product, card) {
  const level = matchLevel(product, card);
  return !!level && (level === 'printing' || !card.number);
}
const matchesLink = (product, card) => !!matchLevel(product, card);
module.exports = { decode, matches, matchesLink, matchLevel, variantTraits, productTraits };
