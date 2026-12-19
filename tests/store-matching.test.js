const test = require('node:test');
const assert = require('node:assert/strict');
const { matches, matchesLink } = require('../server/store-links');

test('Magic collector fields accept padding and set codes without borrowing a year, unrelated tags or another print', () => {
  const card = { game: 'mtg', name: 'Cloud, Midgar Mercenary', set: 'Final Fantasy', setCode: 'fin', number: '10' };
  assert.equal(matches({ title: 'Cloud, Midgar Mercenary (010) Foil - FINAL FANTASY' }, card), true);
  assert.equal(matches({ title: 'Cloud, Midgar Mercenary [10] [FINAL FANTASY] [Non-Foil]' }, card), true);
  assert.equal(matchesLink({ title: 'Cloud, Midgar Mercenary (375) - FINAL FANTASY', tags: ['Number_10'] }, card), false);
  assert.equal(matches({ title: 'Cloud, Midgar Mercenary [010] [FINAL FANTASY: Promos]' }, card), false);
  const bolt = { game: 'mtg', name: 'Lightning Bolt', set: 'Double Masters 2022', setCode: '2x2', number: '117' };
  const product = { title: 'Lightning Bolt [2X2 - 117]', vendor: 'Double Masters 2022' };
  assert.equal(matches(product, bolt), true);
  assert.equal(matches(product, { ...bolt, setCode: '2xm' }), false);
  assert.equal(matches(product, { ...bolt, number: '2022' }), false);
});

test('unnumbered Magic listings match only a confirmed edition without alternate-art descriptors', () => {
  const card = { game: 'mtg', name: 'Lightning Bolt', set: 'Magic 2010', setCode: 'm10', number: '146' };
  for (const product of [{ title: 'Lightning Bolt [Magic 2010]', vendor: 'Magic: The Gathering' },
    { title: 'Lightning Bolt (Foil) (M10)', vendor: 'Magic 2010' }]) {
    assert.equal(matches(product, card), false);
    assert.equal(matchesLink(product, card), true);
  }
  for (const title of ['Lightning Bolt (M11)', 'Lightning Bolt (147)', 'Lightning Bolt [Magic 2010 Prerelease Promo]',
    'Lightning Bolt (Alternate Art) [Magic 2010]', 'Lightning Bolt (Extended Art) (M10)']) {
    assert.equal(matchesLink({ title, vendor: 'Magic 2010' }, card), false, title);
  }
});

test('double-faced names accept retailer separators and reject reprints that reference the original set code', () => {
  const card = { game: 'mtg', name: 'Bala Ged Recovery // Bala Ged Sanctuary', set: 'Zendikar Rising', setCode: 'znr', number: '180' };
  assert.equal(matches({ title: 'Bala Ged Recovery / Bala Ged Sanctuary [180] [Zendikar Rising]' }, card), true);
  assert.equal(matches({ title: 'Bala Ged Recovery // Bala Ged Sanctuary [ZNR-180] [The List] [Non-Foil]' }, card), false);
  assert.equal(matches({ title: 'Bala Ged Recovery // Bala Ged Sanctuary (Prerelease) (180) Foil - Zendikar Rising' }, card), false);
});

test('Pokémon 151 uses the numerator and the vendor set or compact TCGdex code, excluding other languages and promos', () => {
  const card = { game: 'pokemon', name: 'Pikachu', set: '151', setCode: 'sv03.5', number: '025' };
  assert.equal(matches({ title: 'Pikachu - 025/165 - Common [sv035-025] [Non-Holo]' }, card), true);
  assert.equal(matches({ title: 'Pikachu (25) - 151' }, card), true);
  assert.equal(matches({ title: 'Pikachu (025/165) [Scarlet & Violet 151]' }, card), true);
  for (const title of ['Pikachu - 025/165 - Promo [sv035msp-025]', 'Pikachu (Japanese) - 025/165 - Common',
    'Pikachu (025/165) (PokePost Promo) [Scarlet & Violet 151]', 'Pikachu - 005/025 - Common']) {
    assert.equal(matches({ title, vendor: 'Scarlet & Violet: 151' }, card), false, title);
  }
  const tangela = { game: 'pokemon', name: 'Tangela', set: 'Twilight Masquerade', setCode: 'sv06', number: '001' };
  assert.equal(matches({ title: 'Tangela (1) [SV06: Twilight Masquerade]' }, tangela), true);
  assert.equal(matches({ title: 'Tangela (001/167) [Scarlet & Violet: Twilight Masquerade]' }, tangela), true);
});

test('Yu-Gi-Oh listings identify the game for unscoped cards and separate rarities sharing a code', () => {
  const card = { game: 'yugioh', name: 'Dark Magician' };
  assert.equal(matches({ title: 'Dark Magician - SDY-006 - Ultra Rare' }, card), true);
  assert.equal(matches({ title: 'Dark Magician [Foundations]', type: 'MTG Single' }, card), false);
  assert.equal(matches({ title: 'Dark Magician (Playmat)', vendor: 'Yu-Gi-Oh!' }, card), false);
  assert.equal(matches({ title: 'Dark Magician', type: 'Singles' }, card), false);
  const ash = { game: 'yugioh', name: 'Ash Blossom & Joyous Spring', number: 'RA01-EN008', rarity: 'Secret Rare' };
  assert.equal(matches({ title: 'Ash Blossom & Joyous Spring (RA01-EN008) Secret Rare' }, ash), true);
  assert.equal(matches({ title: 'Ash Blossom & Joyous Spring - RA01-EN008 - Quarter Century Secret Rare - 1st Edition' }, ash), false);
});

test('One Piece confirms the set and artwork even when another product reuses the printed code', () => {
  const card = { game: 'onepiece', name: 'Roronoa Zoro (001)', number: 'OP01-001', set: 'Romance Dawn' };
  assert.equal(matches({ title: 'Roronoa Zoro - OP01-001 - Leader', vendor: 'OP-01 Booster Pack: Romance Dawn' }, card), true);
  assert.equal(matches({ title: 'Roronoa Zoro (001) (OP01-001) - Romance Dawn' }, card), true);
  assert.equal(matches({ title: 'Roronoa Zoro (Premium Card Collection) - OP01-001 - Leader', vendor: 'One Piece Promotion Cards' }, card), false);
  assert.equal(matches({ title: 'Roronoa Zoro (OP01-001) - One Piece Demo Deck Cards' }, card), false);
  assert.equal(matches({ title: 'Roronoa Zoro (Parallel) (OP01-001) - Romance Dawn' }, { ...card, name: 'Roronoa Zoro (001) (Alternate Art)' }), false);
  assert.equal(matches({ title: 'Roronoa Zoro (Alt Art) (OP01-001) - Romance Dawn' }, { ...card, name: 'Roronoa Zoro (001) (Alternate Art)' }), true);
});
