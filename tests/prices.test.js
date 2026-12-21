const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function service() {
  const context = vm.createContext({ module: { exports: {} }, AbortController, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync('js/prices.js', 'utf8'), context);
  return context.module.exports;
}
const observation = { d: new Date().toISOString().slice(0, 10), FXUSDCAD: { v: '1.40' }, FXEURCAD: { v: '1.50' } };

test('CAD estimates convert source currencies, preserve records, zeros and digital units', async () => {
  const prices = service();
  await prices.loadRates(async () => Response.json({ observations: [observation] }));
  const source = { value: 10, currency: 'USD', variant: 'foil', printingId: 'one' };
  assert.equal(prices.toCAD(source).value, 14);
  assert.equal(source.value, 10); assert.equal(source.currency, 'USD');
  assert.match(prices.format(source), /CAD.*14\.00/);
  assert.equal(prices.toCAD({ value: 10, currency: 'EUR' }).value, 15);
  assert.equal(prices.toCAD({ value: 3, currency: 'CAD' }).value, 3);
  assert.match(prices.format({ value: 0, currency: 'USD' }), /CAD.*0\.00/);
  assert.equal(prices.format({ value: 2, currency: 'TIX' }), '2.00 TIX');
  assert.equal(prices.format(null), null);
});

test('missing, malformed and stale exchange rates never relabel USD amounts as CAD', async () => {
  for (const result of [null, { ...observation, FXUSDCAD: { v: '0' } }, { ...observation, d: '2000-01-01' }]) {
    const prices = service();
    await prices.loadRates(async () => result ? Response.json({ observations: [result] }) : new Response('', { status: 503 }));
    assert.equal(prices.format({ value: 10, currency: 'USD' }), null);
    assert.equal(prices.rateDate, null);
    assert.match(prices.format({ value: 10, currency: 'CAD' }), /CAD.*10\.00/);
  }
});

test('concurrent currency requests share a download and retain valid rates on a failed refresh', async () => {
  const prices = service(); let calls = 0;
  const download = async () => { calls++; return Response.json({ observations: [observation] }); };
  await Promise.all([prices.loadRates(download), prices.loadRates(download)]);
  assert.equal(calls, 1);
  await prices.loadRates(async () => { throw new Error('offline'); });
  assert.equal(prices.toCAD({ value: 10, currency: 'USD' }).value, 14);
});

test('reference fallback keeps the original currency if conversion fails and identifies foil prices', async () => {
  const prices = service();
  const reference = { currency: 'USD', value: 8, variant: 'foil' };
  assert.match(prices.formatReference(reference), /General reference:.*USD.*8\.00.*foil/);
  assert.equal(prices.format(reference), null);
  await prices.loadRates(async () => Response.json({ observations: [observation] }));
  assert.match(prices.formatReference(reference), /General reference:.*CAD.*11\.20.*foil/);
  assert.equal(prices.formatReference({ currency: 'USD', value: null }), null);
});

test('a missing selected-printing regular price never borrows a foil price', () => {
  const prices = require('../js/prices.js');
  assert.equal(prices.main({ id: 'selected', prices: { usd_foil: '99' } }), null);
  assert.deepEqual(prices.entries({ id: 'selected', metadata: { priceRecords: [{ printingId: 'other', currency: 'USD', variant: 'foil', value: 99 }] } }), []);
});

test('market conversions round half-up per copy and keep main and sideboard partial coverage explicit', async () => {
  const prices = service();
  await prices.loadRates(async () => Response.json({ observations: [{ ...observation, FXUSDCAD: { v: '1.005' } }] }));
  const card = { game: 'mtg', id: 'a', source: 'scryfall', prices: { usd: '1.00', usd_foil: '3.00' } };
  assert.equal(prices.toCAD(prices.main(card)).cents, 101);
  const entries = [
    { quantity: 3, section: 'main' }, { quantity: 2, finish: 'foil', section: 'sideboard' },
    { quantity: 4, printingId: 'wrong' }, { quantity: 5, game: 'pokemon' }, { quantity: 2, section: 'main' }
  ];
  const result = prices.estimate(entries, [card, card, card, card, null]);
  assert.equal(result.total, 16);
  assert.equal(result.priced, 5);
  assert.equal(result.main, 303);
  assert.equal(result.sideboard, 604);
  assert.equal(result.cents, 907);
  assert.equal(result.complete, false);
  assert.equal(result.rateDate, observation.d);
  assert.equal(prices.estimate(entries.slice(0, 2), [card, card]).complete, true);
  const specific = { ...card, collection: { id: 'cmd' }, number: '261' };
  assert.equal(prices.estimate([{ quantity: 1, set: 'CMD', number: '261' }], [specific]).priced, 1);
  for (const mismatch of [{ set: 'M10' }, { number: '260' }]) {
    assert.equal(prices.estimate([{ quantity: 1, ...mismatch }], [specific]).priced, 0);
  }
});

test('general, missing and malformed market data cannot fill a specific printing subtotal', () => {
  const prices = service();
  for (const value of [true, false, '  ', '0x10', '1,34', '-0.50', '2e5', {}, [], null, undefined]) {
    assert.equal(prices.main({ id: 'a', prices: { usd: value } }), null);
  }
  const aggregate = { id: 'a', metadata: { priceRecords: [
    { printingId: 'a', variant: 'normal', generalReference: true, currency: 'CAD', value: 5 }
  ] } };
  assert.equal(prices.estimate([{ quantity: 2, set: 'SDY', number: '006' }], [aggregate]).priced, 0);
  assert.equal(prices.estimate([{ quantity: 2 }], [aggregate]).cents, 1000);
});

test('imported foil and etched copies keep separate quantities, sections and finishes after a round trip', () => {
  const parser = require('../js/deck-import');
  const deck = parser.parse('2 Sol Ring (CMD) 261\n3 Sol Ring (CMD) 261 *F*\nSB: 1 Sol Ring (CMD) 261 *E*');
  assert.deepEqual(deck.entries.map(row => [row.quantity, row.finish, row.section]), [
    [2, undefined, 'main'], [3, 'foil', 'main'], [1, 'etched', 'sideboard']
  ]);
  assert.deepEqual(parser.readStored(deck), deck);
});
