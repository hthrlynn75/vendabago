// Price-check tests: the Dec 11, 2026 live price-check quotes —
// insert-only, idempotent, legacy shop only, trusted US quotes whose
// per-unit prices come from the packages actually read on the stores'
// product pages.
// Run: node --test test/pricecheck.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const { PRICE_CHECK_QUOTES, CHECK_DATE, addPriceCheckQuotes } = require('../src/pricecheck');
const { seedLegacySourcingQuotes, bestQuote } = require('../src/sourcing');
const { syncLegacyData } = require('../src/sync');
const { fillMissingMaterialCosts } = require('../src/costfill');
const { addSweetAlmondOil } = require('../src/sweetalmond');

const LEGACY = { id: 1, name: 'Mystic Goat Farms Soap Co.' };

function fakeStore() {
  const docs = { materials: [], soap_recipes: [], recipes: [], products: [], sourcing_quotes: [] };
  const counters = {};
  return {
    docs,
    async list(coll) { return [...(docs[coll] || [])]; },
    async insert(coll, doc) {
      const id = (counters[coll] = (counters[coll] || 0) + 1);
      const saved = { ...doc, id };
      docs[coll].push(saved);
      return saved;
    },
    async update(coll, id, doc) {
      const i = docs[coll].findIndex(d => d.id === Number(id));
      if (i < 0) return null;
      docs[coll][i] = { ...doc, id: Number(id) };
      return docs[coll][i];
    },
    async getMeta() { return null; },
  };
}

const mine = (store, coll) => store.docs[coll].filter(d => d.shop_id === LEGACY.id);

async function seededStore() {
  const store = fakeStore();
  await syncLegacyData(store, LEGACY);
  await fillMissingMaterialCosts(store, LEGACY);
  await addSweetAlmondOil(store, LEGACY);
  await seedLegacySourcingQuotes(store, LEGACY);
  return store;
}

test('price-check quotes land trusted, US, dated, with per-unit prices from the packages read', async () => {
  const store = await seededStore();
  const r = await addPriceCheckQuotes(store, LEGACY);
  assert.equal(r.inserted, PRICE_CHECK_QUOTES.length);
  // The receipt seed also carries one 2026-12-11 row (the Publix lard
  // price Heather dictated that day) — scope to this pass's own rows.
  const quotes = mine(store, 'sourcing_quotes')
    .filter(q => q.date_checked === CHECK_DATE && q.note.startsWith('Price check'));
  assert.equal(quotes.length, PRICE_CHECK_QUOTES.length);
  assert.ok(quotes.every(q => q.trusted === true), 'approved stores only — all trusted');
  assert.ok(quotes.every(q => q.vendor_country === 'US'), 'US only');
  assert.ok(quotes.every(q => q.url.startsWith('https://')), 'every quote carries the page it was read on');

  const materials = mine(store, 'materials');
  const matName = id => materials.find(m => m.id === id).name;
  const forMat = name => quotes.filter(q => matName(q.material_id) === name);

  // Catania coconut beats her recorded 12.5¢/oz LouAna cost.
  const coconut = forMat('Coconut Oil');
  assert.equal(coconut.length, 2);
  assert.equal(bestQuote(coconut).per_unit_cents, 11.49);
  assert.equal(bestQuote(coconut).vendor, 'Catania Oils (Shopify)');

  // Catania pomace beats the 15¢/oz Velona cost.
  assert.equal(forMat('Olive Oil (pomace)')[0].per_unit_cents, 11.97);
  // Catania palm undercuts the 25¢/oz recorded cost by a wide margin.
  assert.equal(forMat('Palm Oil')[0].per_unit_cents, 8.97);
  // Catania refined shea edges under the 27¢/oz recorded cost.
  assert.equal(forMat('Shea Butter')[0].per_unit_cents, 25.06);
  // The WSP 28 lb castor undercuts her 18.72¢/oz receipt price.
  assert.equal(forMat('Castor Oil')[0].per_unit_cents, 17.47);
  // WSP deodorized tallow is a current comparison, not a win.
  assert.equal(forMat('Tallow - Butcher Boy (Webstaurant)')[0].per_unit_cents, 28.44);
});

test('price-check backfill is idempotent and leaves hand-edited quotes alone', async () => {
  const store = await seededStore();
  await addPriceCheckQuotes(store, LEGACY);
  const afterFirst = JSON.stringify(store.docs.sourcing_quotes);
  const r2 = await addPriceCheckQuotes(store, LEGACY);
  assert.equal(r2.inserted, 0);
  assert.equal(JSON.stringify(store.docs.sourcing_quotes), afterFirst);

  // A hand-added quote with the same material + vendor + date blocks
  // the backfill row for that key.
  const store2 = await seededStore();
  const palm = mine(store2, 'materials').find(m => m.name === 'Palm Oil');
  await store2.insert('sourcing_quotes', {
    material_id: palm.id, vendor: 'Catania Oils (Shopify)', vendor_country: 'US', trusted: true,
    price_cents: 5100, package_size: 35, package_unit: 'lb', per_unit_cents: 9.11,
    url: '', date_checked: CHECK_DATE, note: 'her own entry', shop_id: LEGACY.id,
  });
  const r3 = await addPriceCheckQuotes(store2, LEGACY);
  assert.equal(r3.inserted, PRICE_CHECK_QUOTES.length - 1);
  const hers = mine(store2, 'sourcing_quotes')
    .filter(q => q.material_id === palm.id && q.date_checked === CHECK_DATE);
  assert.equal(hers.length, 1);
  assert.equal(hers[0].note, 'her own entry');
});

test("price-check backfill does not touch another shop's materials or quotes", async () => {
  const store = await seededStore();
  await store.insert('materials', {
    name: 'Coconut Oil', unit: 'oz', stock_on_hand: 0, reorder_point: 0,
    cost_per_unit_cents: null, lot_number: null, notes: 'another shop', shop_id: 999,
  });
  await addPriceCheckQuotes(store, LEGACY);
  assert.equal(store.docs.sourcing_quotes.filter(q => q.shop_id === 999).length, 0);
});
