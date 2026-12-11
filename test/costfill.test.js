// Price fill tests (src/costfill.js): after the Dec 8 sync, the fill
// prices Olive Oil (pomace) and Castor Oil from the emailed receipts
// found Dec 11, 2026, and Lard from Heather's own word the same day
// (Publix, $15 for 128 oz) — fill-only where a material has no cost,
// never overwriting, idempotent, legacy-shop only — and the derived
// costs that complete as a result, Asgard's Wood included.
// Run: node --test test/costfill.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const { syncLegacyData } = require('../src/sync');
const { COST_FILLS, fillMissingMaterialCosts } = require('../src/costfill');
const { derivedProductCost, effectiveCostCents } = require('../src/logic');

const LEGACY = { id: 1, name: 'Mystic Goat Farms Soap Co.' };

// Minimal in-memory store with the same interface the modules use.
function fakeStore() {
  const docs = { materials: [], soap_recipes: [], recipes: [], products: [] };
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
const byName = (store, name) => mine(store, 'materials').find(m => m.name === name);

async function syncedStore() {
  const store = fakeStore();
  await syncLegacyData(store, LEGACY);
  return store;
}

test('fill prices olive oil and castor oil from the found receipts, exactly as computed', async () => {
  const store = await syncedStore();
  const r = await fillMissingMaterialCosts(store, LEGACY);
  assert.deepEqual([...r.filled].sort(), ['Castor Oil', 'Lard', 'Olive Oil (pomace)']);
  // Velona order #16503 (Jul 12 2026): 1 gallon $18.95 at $2.40/lb = 15c/oz.
  assert.equal(byName(store, 'Olive Oil (pomace)').cost_per_unit_cents, 15);
  // WSP order WSP-2648134 (Sep 24 2026): 7 lb $20.97 -> 2097/112 = 18.72c/oz.
  assert.equal(byName(store, 'Castor Oil').cost_per_unit_cents, 18.72);
  // Provenance lands in the notes, alongside what the sync recorded.
  assert.match(byName(store, 'Olive Oil (pomace)').notes, /Velona order #16503/);
  assert.match(byName(store, 'Castor Oil').notes, /WSP-2648134/);
});

test("fill prices lard from Heather's word: Publix $15 for 128 oz = 11.72c/oz", async () => {
  const store = await syncedStore();
  await fillMissingMaterialCosts(store, LEGACY);
  // $15.00 / 128 oz = $0.1171875/oz -> 11.72c/oz (two-decimal rounding).
  assert.equal(byName(store, 'Lard').cost_per_unit_cents, 11.72);
  assert.match(byName(store, 'Lard').notes, /Publix — \$15 for 128 oz, per Heather Dec 11, 2026/);
  assert.ok(COST_FILLS.some(f => f.name === 'Lard'));
});

test('fill never overwrites a cost that is already recorded', async () => {
  const store = await syncedStore();
  const castor = byName(store, 'Castor Oil');
  await store.update('materials', castor.id, { ...castor, cost_per_unit_cents: 999, notes: 'her price' });
  const r = await fillMissingMaterialCosts(store, LEGACY);
  assert.deepEqual(r.filled, ['Olive Oil (pomace)', 'Lard']);
  assert.equal(byName(store, 'Castor Oil').cost_per_unit_cents, 999);
  assert.equal(byName(store, 'Castor Oil').notes, 'her price');
});

test('fill is idempotent: repeat runs change nothing, notes never duplicate', async () => {
  const store = await syncedStore();
  await fillMissingMaterialCosts(store, LEGACY);
  const afterFirst = JSON.stringify(store.docs);
  const r2 = await fillMissingMaterialCosts(store, LEGACY);
  assert.deepEqual(r2.filled, []);
  assert.equal(JSON.stringify(store.docs), afterFirst);
});

test("fill does not touch another shop's uncosted materials", async () => {
  const store = await syncedStore();
  await store.insert('materials', {
    name: 'Castor Oil', unit: 'oz', stock_on_hand: 0, reorder_point: 0,
    cost_per_unit_cents: null, lot_number: null, notes: 'another shop', shop_id: 999,
  });
  await fillMissingMaterialCosts(store, LEGACY);
  const other = store.docs.materials.find(m => m.shop_id === 999);
  assert.equal(other.cost_per_unit_cents, null);
  assert.equal(byName(store, 'Castor Oil').cost_per_unit_cents, 18.72);
});

test('derived costs complete once olive + castor + lard are priced — every BOM costs out', async () => {
  const store = await syncedStore();
  await fillMissingMaterialCosts(store, LEGACY);
  const materials = mine(store, 'materials');
  const recipes = mine(store, 'recipes');
  const costOf = title => derivedProductCost({ title }, recipes, materials);

  // GOAT: Brooksie 29 + olive 15 + coconut 0.8x13 + castor 0.4x18.72 = 61.888 -> 62.
  assert.deepEqual(costOf('The GOAT'), { ...costOf('The GOAT'), status: 'complete', cost_cents: 62, missing: [] });
  // Butcher Boy HP bars: 16 + 15 + 10.4 + 7.488 = 48.888 -> 49.
  for (const title of ['Honey Hush', 'Old Soul Sandalwood', 'Moonlit Lavender']) {
    const d = costOf(title);
    assert.equal(d.status, 'complete', title);
    assert.equal(d.cost_cents, 49, title);
    assert.deepEqual(d.missing, [], title);
  }
  // CP bars: 1.28x16 + 0.8x13 + 0.704x15 + 0.256x27 + 0.16x18.72 = 51.3472 -> 51.
  for (const title of ['Blackhole Sun', 'Christmas Spell', 'Sakura Moon', 'Velvet Rebellion']) {
    const d = costOf(title);
    assert.equal(d.status, 'complete', title);
    assert.equal(d.cost_cents, 51, title);
    assert.deepEqual(d.missing, [], title);
  }
  // Grease Beast: 1.917x13 + 0.583x15 + 0.167x18.72 + 0.053x37 = 38.75324 -> 39.
  const grease = costOf('Grease Beast');
  assert.equal(grease.status, 'complete');
  assert.equal(grease.cost_cents, 39);
  // Sunny Side Up Refill: 1.277x13 + 0.491x25 + 0.197x18.72 + 0.03x70 = 34.66384 -> 35.
  const sunny = costOf('Sunny Side Up Refill');
  assert.equal(sunny.status, 'complete');
  assert.equal(sunny.cost_cents, 35);

  // Completed derived costs are usable downstream.
  for (const [title, cents] of [['The GOAT', 62], ['Blackhole Sun', 51], ['Grease Beast', 39], ['Sunny Side Up Refill', 35]]) {
    assert.equal(effectiveCostCents({ title, cost_cents: null }, recipes, materials), cents, title);
  }

  // Asgard's Wood: lard 1x11.72 + olive 15 + coconut 0.8x13 + castor
  // 0.4x18.72 = 44.608 -> 45. With Lard priced it completes too — every
  // product with a BOM now shows a complete derived cost.
  const asgard = costOf("Asgard's Wood");
  assert.equal(asgard.status, 'complete');
  assert.equal(asgard.cost_cents, 45);
  assert.deepEqual(asgard.missing, []);
  assert.equal(effectiveCostCents({ title: "Asgard's Wood", cost_cents: null }, recipes, materials), 45);
});
