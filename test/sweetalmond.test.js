// Sweet Almond Oil tests (src/sweetalmond.js): a material Heather uses
// (The Frosted Goat lip balm, Mellow Goat) that had no record. Priced
// from the Velona receipt found in the Dec 11, 2026 dig — order #16503,
// Jul 12, 2026, 1 gallon $18.95 at $2.40/lb = $0.15/oz — and confirmed
// by Heather on Dec 11, 2026. Insert-only: an existing record is left
// exactly as it is; stock is 0 / not recorded (the gallon was bought in
// July, current stock unknown — never claimed as 128 oz on hand). No
// BOM in the app uses it yet, so no product cost changes.
// Run: node --test test/sweetalmond.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const { syncLegacyData } = require('../src/sync');
const { fillMissingMaterialCosts } = require('../src/costfill');
const { applyBlackholeSunAdditives } = require('../src/additives');
const { SWEET_ALMOND_OIL, addSweetAlmondOil } = require('../src/sweetalmond');
const { derivedProductCost } = require('../src/logic');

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
const almond = store => mine(store, 'materials').find(m => m.name === 'Sweet Almond Oil');

async function syncedStore() {
  const store = fakeStore();
  await syncLegacyData(store, LEGACY);
  return store;
}

test('adds Sweet Almond Oil at 15c/oz from the Velona receipt, stock not recorded', async () => {
  const store = await syncedStore();
  assert.equal(almond(store), undefined);
  const r = await addSweetAlmondOil(store, LEGACY);
  assert.equal(r.inserted, true);
  const m = almond(store);
  assert.ok(m);
  assert.equal(m.unit, 'oz');
  assert.equal(m.cost_per_unit_cents, 15);
  assert.equal(m.cost_per_unit_cents, SWEET_ALMOND_OIL.cost_per_unit_cents);
  // The July gallon's remainder is unknown — never claimed on hand.
  assert.equal(m.stock_on_hand, 0);
  assert.match(m.notes, /Velona order #16503, Jul 12, 2026/);
  assert.match(m.notes, /1 gallon \$18\.95 \(\$2\.40\/lb\)/);
  assert.equal(m.shop_id, LEGACY.id);
});

test('an existing Sweet Almond Oil record is left exactly as it is', async () => {
  const store = await syncedStore();
  await store.insert('materials', {
    name: 'Sweet Almond Oil', unit: 'oz', stock_on_hand: 40, reorder_point: 8,
    cost_per_unit_cents: 22, lot_number: 'LOT-9', notes: 'her own record', shop_id: LEGACY.id,
  });
  const before = JSON.stringify(almond(store));
  const r = await addSweetAlmondOil(store, LEGACY);
  assert.equal(r.inserted, false);
  assert.equal(JSON.stringify(almond(store)), before);
  assert.equal(mine(store, 'materials').filter(m => m.name === 'Sweet Almond Oil').length, 1);
});

test('idempotent: repeat runs change nothing', async () => {
  const store = await syncedStore();
  await addSweetAlmondOil(store, LEGACY);
  const afterFirst = JSON.stringify(store.docs);
  const r2 = await addSweetAlmondOil(store, LEGACY);
  assert.equal(r2.inserted, false);
  assert.equal(JSON.stringify(store.docs), afterFirst);
});

test("scoped to the legacy shop: another shop's record neither blocks nor is touched", async () => {
  const store = await syncedStore();
  await store.insert('materials', {
    name: 'Sweet Almond Oil', unit: 'oz', stock_on_hand: 3, reorder_point: 0,
    cost_per_unit_cents: 99, lot_number: null, notes: 'someone else', shop_id: 999,
  });
  const r = await addSweetAlmondOil(store, LEGACY);
  assert.equal(r.inserted, true);
  assert.equal(almond(store).cost_per_unit_cents, 15);
  const other = store.docs.materials.find(m => m.shop_id === 999);
  assert.equal(other.cost_per_unit_cents, 99);
  assert.equal(other.notes, 'someone else');
});

test('no BOM effect: The Frosted Goat and Mellow Goat have no BOMs, so no cost changes', async () => {
  const store = await syncedStore();
  await fillMissingMaterialCosts(store, LEGACY);
  await applyBlackholeSunAdditives(store, LEGACY);
  const before = mine(store, 'products').length;
  await addSweetAlmondOil(store, LEGACY);
  const materials = mine(store, 'materials');
  const recipes = mine(store, 'recipes');
  const m = almond(store);
  // No recipe line anywhere points at the new material.
  assert.ok(!recipes.some(r => (r.lines || []).some(l => l.material_id === m.id)));
  // Neither product has a BOM in the app, so both still derive 'none'.
  for (const title of ['The Frosted Goat', 'Mellow Goat']) {
    const d = derivedProductCost({ title }, recipes, materials);
    assert.equal(d.status, 'none', title);
    assert.equal(d.cost_cents, null, title);
  }
  assert.equal(mine(store, 'products').length, before);
});
