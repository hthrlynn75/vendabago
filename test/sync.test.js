// Dec 8 data sync tests: fresh import counts, no-cost materials stay
// uncosted, idempotency, hand-edit preservation, the untouched-seed
// Coconut Oil correction (and its guard), shop isolation, and the derived
// costs the sync produces through logic.derivedProductCost.
// Run: node --test test/sync.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const { MATERIALS, SOAP_RECIPES, BOMS, syncLegacyData } = require('../src/sync');
const { derivedProductCost, effectiveCostCents } = require('../src/logic');

const LEGACY = { id: 1, name: 'Mystic Goat Farms Soap Co.' };

// Minimal in-memory store with the same interface the sync uses.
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

test('fresh sync imports all materials, soap recipes and BOMs for the legacy shop', async () => {
  const store = fakeStore();
  const r = await syncLegacyData(store, LEGACY);
  assert.equal(r.materialsInserted, MATERIALS.length);
  assert.equal(MATERIALS.length, 49); // 46 Space records + witch hazel, arnica, geranium
  assert.equal(r.soapRecipesInserted, SOAP_RECIPES.length);
  assert.equal(SOAP_RECIPES.length, 5);
  assert.equal(r.bomsInserted, BOMS.length);
  assert.equal(BOMS.length, 12);
  assert.deepEqual(r.bomsSkipped, []);
  assert.equal(mine(store, 'materials').length, 49);
  assert.equal(mine(store, 'soap_recipes').length, 5);
  assert.equal(mine(store, 'recipes').length, 12);
});

test('materials with no recorded price import with cost null — never invented', async () => {
  const store = fakeStore();
  await syncLegacyData(store, LEGACY);
  const uncosted = mine(store, 'materials').filter(m => m.cost_per_unit_cents === null).map(m => m.name).sort();
  assert.deepEqual(uncosted, [
    'Arnica Flowers', 'Castor Oil', 'Dish Brush (Sunny Side Up set)',
    'Geranium Essential Oil', 'Lard', 'Olive Oil (pomace)', 'Witch Hazel',
  ]);
  // Spot-check receipt costs landed exactly as recorded (cents per unit).
  assert.equal(byName(store, 'Tallow - Grass Fed Deodorized (Brooksie)').cost_per_unit_cents, 29);
  assert.equal(byName(store, 'Tallow - Butcher Boy (Webstaurant)').cost_per_unit_cents, 16);
  assert.equal(byName(store, 'Coconut Oil').cost_per_unit_cents, 13);
  assert.equal(byName(store, 'Coconut Oil').stock_on_hand, 300);
  assert.equal(byName(store, 'Citric Acid').cost_per_unit_cents, 70);
  assert.equal(byName(store, 'Palm Oil').cost_per_unit_cents, 25);
  assert.equal(byName(store, 'Pumice').cost_per_unit_cents, 37);
  assert.equal(byName(store, 'Castor Oil').stock_on_hand, 60);
});

test('soap recipes import with the right process and grouping names', async () => {
  const store = fakeStore();
  await syncLegacyData(store, LEGACY);
  const recipes = mine(store, 'soap_recipes');
  const bigLather = recipes.find(r => r.name.includes('Big Lather'));
  assert.equal(bigLather.method, 'cold_process');
  assert.equal(bigLather.oils.reduce((s, o) => s + o.ounces, 0), 190);
  assert.equal(bigLather.superfat_pct, 5);
  const grease = recipes.find(r => r.name.includes('Grease Beast'));
  assert.equal(grease.method, 'cold_process');
  assert.equal(grease.oils.reduce((s, o) => s + o.ounces, 0), 64);
  assert.ok(!grease.oils.some(o => /tallow|shea/i.test(o.name)));
  const sunny = recipes.find(r => r.name.includes('Sunny Side Up'));
  assert.equal(sunny.oils.reduce((s, o) => s + o.ounces, 0), 47.16);
  // The 224 oz master batch (her Dec 11 sheet): Big Lather's blend at
  // 168 oz oils, its own recipe in the master group.
  const m224 = recipes.find(r => r.name.includes('224 fl oz'));
  assert.equal(m224.method, 'cold_process');
  assert.equal(m224.oils.reduce((s, o) => s + o.ounces, 0), 168);
  assert.equal(m224.superfat_pct, 5);
  assert.deepEqual(m224.oils.map(o => o.ounces), [67.2, 42, 36.96, 13.44, 8.4]);
});

test('sync is idempotent: repeat runs insert nothing and change nothing', async () => {
  const store = fakeStore();
  await syncLegacyData(store, LEGACY);
  const afterFirst = JSON.stringify(store.docs);
  const r2 = await syncLegacyData(store, LEGACY);
  const r3 = await syncLegacyData(store, LEGACY);
  assert.deepEqual(
    [r2.materialsInserted, r2.soapRecipesInserted, r2.bomsInserted, r2.coconutCorrected],
    [0, 0, 0, 0]);
  assert.deepEqual(
    [r3.materialsInserted, r3.soapRecipesInserted, r3.bomsInserted, r3.coconutCorrected],
    [0, 0, 0, 0]);
  assert.equal(JSON.stringify(store.docs), afterFirst);
});

test('sync never overwrites records Heather added or edited by hand', async () => {
  const store = fakeStore();
  await store.insert('materials', {
    name: 'Pumice', unit: 'oz', stock_on_hand: 99, reorder_point: 1,
    cost_per_unit_cents: 999, lot_number: null, notes: 'her edit', shop_id: LEGACY.id,
  });
  await store.insert('soap_recipes', {
    name: 'Big Lather — Cold Process Master Base (8L mold)', method: 'cold_process',
    oils: [], superfat_pct: 9, water_pct_of_oils: 20, fragrance: '', notes: 'her edit', shop_id: LEGACY.id,
  });
  await store.insert('recipes', {
    product_title: 'The GOAT', lines: [{ material_id: 12345, amount: 7 }], shop_id: LEGACY.id,
  });
  const r = await syncLegacyData(store, LEGACY);
  assert.equal(byName(store, 'Pumice').cost_per_unit_cents, 999);
  assert.equal(byName(store, 'Pumice').stock_on_hand, 99);
  const bigLather = mine(store, 'soap_recipes').find(x => x.name.includes('Big Lather'));
  assert.equal(bigLather.superfat_pct, 9);
  assert.equal(bigLather.notes, 'her edit');
  const goatBom = mine(store, 'recipes').find(x => x.product_title === 'The GOAT');
  assert.deepEqual(goatBom.lines, [{ material_id: 12345, amount: 7 }]);
  // Everything else still imported around her records.
  assert.equal(r.materialsInserted, MATERIALS.length - 1);
  assert.equal(r.soapRecipesInserted, SOAP_RECIPES.length - 1);
  assert.equal(r.bomsInserted, BOMS.length - 1);
});

test('the untouched seed Coconut Oil is corrected to the Dec 8 record', async () => {
  const store = fakeStore();
  // The app seed's one material, byte for byte (seed/materials.json).
  await store.insert('materials', {
    name: 'Coconut Oil', unit: 'oz', stock_on_hand: 300, reorder_point: 50,
    cost_per_unit_cents: 120, notes: 'Bulk Apothecary', shop_id: LEGACY.id,
  });
  const r = await syncLegacyData(store, LEGACY);
  assert.equal(r.coconutCorrected, 1);
  assert.equal(mine(store, 'materials').filter(m => m.name === 'Coconut Oil').length, 1);
  const coconut = byName(store, 'Coconut Oil');
  assert.equal(coconut.cost_per_unit_cents, 13);
  assert.equal(coconut.reorder_point, 64);
  assert.equal(coconut.stock_on_hand, 300);
  // And the correction itself is idempotent.
  const r2 = await syncLegacyData(store, LEGACY);
  assert.equal(r2.coconutCorrected, 0);
});

test('a Coconut Oil she touched in the app is NOT corrected', async () => {
  const store = fakeStore();
  await store.insert('materials', {
    name: 'Coconut Oil', unit: 'oz', stock_on_hand: 300, reorder_point: 50,
    cost_per_unit_cents: 55, notes: 'Bulk Apothecary', shop_id: LEGACY.id,
  });
  const r = await syncLegacyData(store, LEGACY);
  assert.equal(r.coconutCorrected, 0);
  assert.equal(byName(store, 'Coconut Oil').cost_per_unit_cents, 55);
});

test("sync does not touch another shop's records, and same-named records don't block the import", async () => {
  const store = fakeStore();
  await store.insert('materials', {
    name: 'Pumice', unit: 'oz', stock_on_hand: 5, reorder_point: 0,
    cost_per_unit_cents: 111, lot_number: null, notes: 'another shop', shop_id: 999,
  });
  const r = await syncLegacyData(store, LEGACY);
  assert.equal(r.materialsInserted, MATERIALS.length);
  const other = store.docs.materials.find(m => m.shop_id === 999);
  assert.equal(other.cost_per_unit_cents, 111);
  assert.equal(byName(store, 'Pumice').cost_per_unit_cents, 37);
});

test('derived costs after the sync: every BOM is honestly partial until olive + castor are priced', async () => {
  const store = fakeStore();
  await syncLegacyData(store, LEGACY);
  const materials = mine(store, 'materials');
  const recipes = mine(store, 'recipes');
  const costOf = title => derivedProductCost({ title }, recipes, materials);

  // Priced lines only: Brooksie tallow 29 + coconut 0.8x13 = 39.4 -> 39.
  const goat = costOf('The GOAT');
  assert.equal(goat.status, 'partial');
  assert.equal(goat.cost_cents, 39);
  assert.deepEqual(goat.missing, ['Olive Oil (pomace)', 'Castor Oil']);

  // Butcher Boy tallow 16 + coconut 10.4 = 26.4 -> 26.
  for (const title of ['Honey Hush', 'Old Soul Sandalwood', 'Moonlit Lavender']) {
    const d = costOf(title);
    assert.equal(d.status, 'partial', title);
    assert.equal(d.cost_cents, 26, title);
    assert.deepEqual(d.missing, ['Olive Oil (pomace)', 'Castor Oil'], title);
  }

  // Lard is unpriced too, so only the coconut line counts: 10.4 -> 10.
  const asgard = costOf("Asgard's Wood");
  assert.equal(asgard.status, 'partial');
  assert.equal(asgard.cost_cents, 10);
  assert.deepEqual(asgard.missing, ['Lard', 'Olive Oil (pomace)', 'Castor Oil']);

  // CP bars: tallow 1.28x16 + coconut 10.4 + shea 0.256x27 = 37.792 -> 38.
  for (const title of ['Blackhole Sun', 'Christmas Spell', 'Sakura Moon', 'Velvet Rebellion']) {
    const d = costOf(title);
    assert.equal(d.status, 'partial', title);
    assert.equal(d.cost_cents, 38, title);
    assert.deepEqual(d.missing, ['Olive Oil (pomace)', 'Castor Oil'], title);
  }

  // Coconut 1.917x13 + pumice 0.053x37 = 26.882 -> 27.
  const grease = costOf('Grease Beast');
  assert.equal(grease.status, 'partial');
  assert.equal(grease.cost_cents, 27);
  assert.deepEqual(grease.missing, ['Olive Oil (pomace)', 'Castor Oil']);

  // Coconut 1.277x13 + palm 0.491x25 + citric 0.03x70 = 30.976 -> 31.
  const sunny = costOf('Sunny Side Up Refill');
  assert.equal(sunny.status, 'partial');
  assert.equal(sunny.cost_cents, 31);
  assert.deepEqual(sunny.missing, ['Castor Oil']);

  // A partial cost is never used as a real cost anywhere downstream.
  for (const title of ['The GOAT', 'Blackhole Sun', 'Grease Beast', 'Sunny Side Up Refill']) {
    assert.equal(effectiveCostCents({ title, cost_cents: null }, recipes, materials), null, title);
  }

  // Dark Garden Room Spray (her Dec 11 batch recipe, per bottle: base
  // 3.92x15 + Dark Orchard 0.03x349 + Bohemian Rose 0.02x349 + Alchemy
  // 0.03x374 = 87.47 -> 87) is the one fully priced recipe: every
  // ingredient has a cost, so its derived cost is complete and usable.
  const darkGarden = costOf('Dark Garden Room Spray');
  assert.equal(darkGarden.status, 'complete');
  assert.equal(darkGarden.cost_cents, 87);
  assert.deepEqual(darkGarden.missing, []);
  assert.equal(
    effectiveCostCents({ title: 'Dark Garden Room Spray', cost_cents: null }, recipes, materials), 87);
  // Products with no BOM stay 'none'. (Note: 'Christmas Spell Candle'
  // is not used here — logic's pre-existing containment rule matches it
  // to the Christmas Spell soap BOM, names clearly containing each other.)
  assert.equal(costOf('Lapis Lazuli Bracelet').status, 'none');
  assert.equal(costOf('Sacred Armor').status, 'none');
});
