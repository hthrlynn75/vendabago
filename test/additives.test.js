// Blackhole Sun additives tests (src/additives.js): Heather dictated the
// amounts on Dec 11, 2026 at batch level — per 5 lb mold batch, zeolite
// 1 Tbs mixed with the fragrance, activated charcoal almost 2 Tbs. The
// module adds the two materials uncosted if missing, records the amounts
// on the Blackhole Sun BOM's notes (append-once, lines never touched),
// and adds NO per-bar lines: no stored bar yield for a 5 lb batch and
// no stated Tbs-to-weight conversion exist, so a per-bar split would be
// guessing. Idempotent, legacy-shop only.
// Run: node --test test/additives.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const { syncLegacyData } = require('../src/sync');
const { fillMissingMaterialCosts } = require('../src/costfill');
const { ADDITIVE_MATERIALS, BLACKHOLE_SUN_NOTE, applyBlackholeSunAdditives } = require('../src/additives');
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
const blackholeBom = store => mine(store, 'recipes').find(r => r.product_title === 'Blackhole Sun');

async function syncedStore() {
  const store = fakeStore();
  await syncLegacyData(store, LEGACY);
  return store;
}

test('adds Activated Charcoal and Zeolite uncosted — names from her Tracker, no invented price', async () => {
  const store = await syncedStore();
  assert.equal(byName(store, 'Activated Charcoal'), undefined);
  assert.equal(byName(store, 'Zeolite'), undefined);
  const r = await applyBlackholeSunAdditives(store, LEGACY);
  assert.deepEqual([...r.materialsInserted].sort(), ['Activated Charcoal', 'Zeolite']);
  for (const entry of ADDITIVE_MATERIALS) {
    const m = byName(store, entry.name);
    assert.ok(m, entry.name);
    assert.equal(m.cost_per_unit_cents, null, entry.name);
    assert.equal(m.unit, 'oz', entry.name);
    assert.match(m.notes, /Master Product Tracker/, entry.name);
    assert.equal(m.shop_id, LEGACY.id, entry.name);
  }
});

test('an existing material is left exactly as it is', async () => {
  const store = await syncedStore();
  await store.insert('materials', {
    name: 'Zeolite', unit: 'oz', stock_on_hand: 5, reorder_point: 1,
    cost_per_unit_cents: 42, lot_number: null, notes: 'her own record', shop_id: LEGACY.id,
  });
  const r = await applyBlackholeSunAdditives(store, LEGACY);
  assert.deepEqual(r.materialsInserted, ['Activated Charcoal']);
  const z = byName(store, 'Zeolite');
  assert.equal(z.cost_per_unit_cents, 42);
  assert.equal(z.stock_on_hand, 5);
  assert.equal(z.notes, 'her own record');
});

test("records Heather's dictated amounts verbatim on the Blackhole Sun BOM notes", async () => {
  const store = await syncedStore();
  const linesBefore = JSON.stringify(blackholeBom(store).lines);
  const r = await applyBlackholeSunAdditives(store, LEGACY);
  assert.equal(r.bomFound, true);
  assert.equal(r.noteAdded, true);
  assert.equal(blackholeBom(store).notes, BLACKHOLE_SUN_NOTE);
  assert.equal(
    BLACKHOLE_SUN_NOTE,
    'Per 5 lb mold batch: zeolite 1 Tbs, mixed with the fragrance; activated charcoal almost 2 Tbs (Heather, Dec 11, 2026).',
  );
  // The BOM's per-bar lines are never touched by this module.
  assert.equal(JSON.stringify(blackholeBom(store).lines), linesBefore);
});

test("appends the note after Heather's own BOM notes without replacing them", async () => {
  const store = await syncedStore();
  const bom = blackholeBom(store);
  await store.update('recipes', bom.id, { ...bom, notes: 'her own words' });
  const r = await applyBlackholeSunAdditives(store, LEGACY);
  assert.equal(r.noteAdded, true);
  assert.equal(blackholeBom(store).notes, `her own words ${BLACKHOLE_SUN_NOTE}`);
});

test('idempotent: repeat runs change nothing', async () => {
  const store = await syncedStore();
  await applyBlackholeSunAdditives(store, LEGACY);
  const afterFirst = JSON.stringify(store.docs);
  const r2 = await applyBlackholeSunAdditives(store, LEGACY);
  assert.deepEqual(r2.materialsInserted, []);
  assert.equal(r2.noteAdded, false);
  assert.equal(JSON.stringify(store.docs), afterFirst);
});

test("does not touch another shop's materials or BOMs", async () => {
  const store = await syncedStore();
  await store.insert('recipes', { product_title: 'Blackhole Sun', lines: [], shop_id: 999 });
  await applyBlackholeSunAdditives(store, LEGACY);
  const other = store.docs.recipes.find(r => r.shop_id === 999);
  assert.equal(other.notes, undefined);
  assert.equal(store.docs.materials.filter(m => m.shop_id === 999).length, 0);
  // And the legacy shop still got its note.
  assert.equal(blackholeBom(store).notes, BLACKHOLE_SUN_NOTE);
});

test('no BOM yet: materials still land, note reports not found, nothing crashes', async () => {
  const store = fakeStore();
  const r = await applyBlackholeSunAdditives(store, LEGACY);
  assert.deepEqual([...r.materialsInserted].sort(), ['Activated Charcoal', 'Zeolite']);
  assert.equal(r.bomFound, false);
  assert.equal(r.noteAdded, false);
});

test('cost status: additives are batch-level only — no per-bar lines, cost stays the five priced oils', async () => {
  const store = await syncedStore();
  await fillMissingMaterialCosts(store, LEGACY);
  await applyBlackholeSunAdditives(store, LEGACY);
  const materials = mine(store, 'materials');
  const recipes = mine(store, 'recipes');
  const bom = blackholeBom(store);
  // No BOM line points at either additive material.
  const additiveIds = new Set(ADDITIVE_MATERIALS.map(e => byName(store, e.name).id));
  assert.ok(!(bom.lines || []).some(l => additiveIds.has(l.material_id)));
  // So the derived cost is the five priced CP oil lines — complete at
  // 51c (1.28x16 + 0.8x13 + 0.704x15 + 0.256x27 + 0.16x18.72 = 51.3472)
  // — with the additives recorded in the note, outside the per-bar
  // cost, until a per-bar amount and prices exist.
  const d = derivedProductCost({ title: 'Blackhole Sun' }, recipes, materials);
  assert.equal(d.status, 'complete');
  assert.equal(d.cost_cents, 51);
  assert.deepEqual(d.missing, []);
  assert.equal(effectiveCostCents({ title: 'Blackhole Sun', cost_cents: null }, recipes, materials), 51);
  assert.equal(bom.notes, BLACKHOLE_SUN_NOTE);
});
