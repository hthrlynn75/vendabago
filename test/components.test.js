// Sunny Side Up set components tests (src/components.js).
// Heather's dictation, Dec 14, 2026: 31 dish brushes and 27 ramekins
// on hand, and the Set's BOM is soap, brush and ramekin — 1 brush +
// 1 ramekin per set. One-time behind a meta flag, her shop only.
// Run: node --test test/components.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const { applySunnyComponents } = require('../src/components');

const LEGACY = { id: 1, name: 'Mystic Goat Farms Soap Co.' };
const FLAG = 'stock_fix_2026_12_14_components:1';

function fakeStore() {
  const docs = { products: [], materials: [], recipes: [] };
  const meta = {};
  const counters = {};
  return {
    docs, meta,
    async list(coll) { return [...(docs[coll] || [])]; },
    async insert(coll, doc) {
      const id = (counters[coll] = (counters[coll] || 0) + 1);
      const saved = { ...doc, id };
      (docs[coll] = docs[coll] || []).push(saved);
      return saved;
    },
    async update(coll, id, doc) {
      const i = docs[coll].findIndex(d => d.id === Number(id));
      if (i < 0) return null;
      docs[coll][i] = { ...doc, id: Number(id) };
      return docs[coll][i];
    },
    async remove(coll, id) {
      docs[coll] = (docs[coll] || []).filter(d => d.id !== Number(id));
    },
    async getMeta(key) { return meta[key] ?? null; },
    async setMeta(key, value) { meta[key] = value; },
  };
}

const myMaterials = store => store.docs.materials.filter(m => m.shop_id === LEGACY.id);
const myRecipes = store => store.docs.recipes.filter(r => r.shop_id === LEGACY.id);
const materialByName = (store, name) => myMaterials(store).find(m => m.name === name);
const setBom = store => myRecipes(store).find(r => r.product_title === 'Sunny Side Up Set');

async function seedHerShop(store) {
  // State on the evening of Dec 14, 2026: the brush material with its
  // stale Dec 7 count, no ramekin, the Set product, and no Set BOM.
  await store.insert('materials', {
    name: 'Dish Brush (Sunny Side Up set)', unit: 'each', stock_on_hand: 2,
    reorder_point: 8, cost_per_unit_cents: null, lot_number: null, shop_id: LEGACY.id,
  });
  await store.insert('materials', {
    name: 'Coconut Oil', unit: 'oz', stock_on_hand: 300,
    reorder_point: 64, cost_per_unit_cents: 13, lot_number: null, shop_id: LEGACY.id,
  });
  await store.insert('products', { title: 'Sunny Side Up Set', stock_on_hand: 5, retail_cents: 2000, reorder_point: 5, shop_id: LEGACY.id });
  await store.insert('recipes', {
    product_title: 'Sunny Side Up Refill',
    lines: [{ material_id: 2, amount: 1.277 }],
    shop_id: LEGACY.id,
  });
  // Another shop with a same-named brush and its own Set BOM — never touched.
  await store.insert('materials', {
    name: 'Dish Brush (Sunny Side Up set)', unit: 'each', stock_on_hand: 7,
    reorder_point: 8, cost_per_unit_cents: null, lot_number: null, shop_id: 999,
  });
  await store.insert('recipes', { product_title: 'Sunny Side Up Set', lines: [], shop_id: 999 });
}

test('sets brush 31, creates ramekin at 27, creates the Set BOM with 1 brush + 1 ramekin', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  const r = await applySunnyComponents(store, LEGACY);
  assert.equal(r.brushSet, 1);
  assert.equal(r.ramekinInserted, 1);
  assert.equal(r.ramekinSet, 0);
  assert.equal(r.bomCreated, 1);
  assert.equal(r.bomLinesAdded, 2);

  const brush = materialByName(store, 'Dish Brush (Sunny Side Up set)');
  assert.equal(brush.stock_on_hand, 31);
  // Nothing else about the brush record changed.
  assert.equal(brush.reorder_point, 8);
  assert.equal(brush.cost_per_unit_cents, null);

  const ramekin = materialByName(store, 'Ramekin');
  assert.equal(ramekin.unit, 'each');
  assert.equal(ramekin.stock_on_hand, 27);
  assert.equal(ramekin.cost_per_unit_cents, null);

  const bom = setBom(store);
  assert.equal(bom.lines.length, 2);
  assert.deepEqual(
    bom.lines.map(l => [l.material_id, l.amount]).sort((a, b) => a[0] - b[0]),
    [[brush.id, 1], [ramekin.id, 1]].sort((a, b) => a[0] - b[0]),
  );
  assert.match(bom.notes, /dish soap puck/);

  // The Refill BOM and unrelated materials are untouched.
  const refillBom = myRecipes(store).find(x => x.product_title === 'Sunny Side Up Refill');
  assert.deepEqual(refillBom.lines, [{ material_id: 2, amount: 1.277 }]);
  assert.equal(materialByName(store, 'Coconut Oil').stock_on_hand, 300);

  // The other shop is untouched.
  const otherBrush = store.docs.materials.find(m => m.shop_id === 999);
  assert.equal(otherBrush.stock_on_hand, 7);
  const otherBom = store.docs.recipes.find(x => x.shop_id === 999);
  assert.deepEqual(otherBom.lines, []);
  assert.equal(store.docs.materials.filter(m => m.shop_id === 999 && m.name === 'Ramekin').length, 0);

  assert.ok(await store.getMeta(FLAG));
});

test('runs once: a second run never rewinds later stock or duplicates BOM lines', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  await applySunnyComponents(store, LEGACY);
  // She uses 6 brushes and 6 ramekins packing sets, and sells some.
  const brush = materialByName(store, 'Dish Brush (Sunny Side Up set)');
  await store.update('materials', brush.id, { ...brush, stock_on_hand: 25 });
  const ramekin = materialByName(store, 'Ramekin');
  await store.update('materials', ramekin.id, { ...ramekin, stock_on_hand: 21 });
  const r2 = await applySunnyComponents(store, LEGACY);
  assert.deepEqual(r2, { brushSet: 0, ramekinSet: 0, ramekinInserted: 0, bomCreated: 0, bomLinesAdded: 0 });
  assert.equal(materialByName(store, 'Dish Brush (Sunny Side Up set)').stock_on_hand, 25);
  assert.equal(materialByName(store, 'Ramekin').stock_on_hand, 21);
  assert.equal(setBom(store).lines.length, 2);
});

test('adds only the missing lines to an existing Set BOM, preserving its lines', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  const brush = materialByName(store, 'Dish Brush (Sunny Side Up set)');
  // Her own Set BOM already exists: one unrelated line plus the brush.
  await store.insert('recipes', {
    product_title: 'Sunny Side Up Set',
    lines: [{ material_id: 2, amount: 1 }, { material_id: brush.id, amount: 1 }],
    shop_id: LEGACY.id,
  });
  const r = await applySunnyComponents(store, LEGACY);
  assert.equal(r.bomCreated, 0);
  assert.equal(r.bomLinesAdded, 1);
  const bom = setBom(store);
  assert.equal(bom.lines.length, 3);
  assert.deepEqual(bom.lines[0], { material_id: 2, amount: 1 });
  assert.deepEqual(bom.lines[1], { material_id: brush.id, amount: 1 });
  const ramekin = materialByName(store, 'Ramekin');
  assert.deepEqual(bom.lines[2], { material_id: ramekin.id, amount: 1 });
});

test('sets the count on an existing Ramekin instead of creating a second one', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  await store.insert('materials', {
    name: 'Ramekin', unit: 'each', stock_on_hand: 3,
    reorder_point: 0, cost_per_unit_cents: null, lot_number: null, shop_id: LEGACY.id,
  });
  const r = await applySunnyComponents(store, LEGACY);
  assert.equal(r.ramekinInserted, 0);
  assert.equal(r.ramekinSet, 1);
  assert.equal(myMaterials(store).filter(m => m.name === 'Ramekin').length, 1);
  assert.equal(materialByName(store, 'Ramekin').stock_on_hand, 27);
});

test('no-ops and claims no flag when the brush material is missing', async () => {
  const store = fakeStore();
  await store.insert('products', { title: 'Sunny Side Up Set', stock_on_hand: 5, retail_cents: 2000, shop_id: LEGACY.id });
  const r = await applySunnyComponents(store, LEGACY);
  assert.deepEqual(r, { brushSet: 0, ramekinSet: 0, ramekinInserted: 0, bomCreated: 0, bomLinesAdded: 0 });
  assert.equal(store.docs.materials.length, 0);
  assert.equal(store.docs.recipes.length, 0);
  assert.equal(await store.getMeta(FLAG), null);
});
