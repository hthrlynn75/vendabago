// Sunny Side Up split fix tests (src/sunnysplit.js).
// Heather's clarification, Dec 14, 2026: the counted "Sunny Side Up — 9"
// was the Set and the Refill combined — 5 on the Set, 4 on the Refill —
// and the standalone "Sunny Side Up" product the count fill created
// should not exist. One-time behind a meta flag, her shop only.
// Run: node --test test/sunnysplit.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const { applySunnySplit } = require('../src/sunnysplit');

const LEGACY = { id: 1, name: 'Mystic Goat Farms Soap Co.' };

function fakeStore() {
  const docs = { products: [] };
  const meta = {};
  const counters = {};
  return {
    docs, meta,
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
    async remove(coll, id) {
      docs[coll] = (docs[coll] || []).filter(d => d.id !== Number(id));
    },
    async getMeta(key) { return meta[key] ?? null; },
    async setMeta(key, value) { meta[key] = value; },
  };
}

const mine = store => store.docs.products.filter(p => p.shop_id === LEGACY.id);
const byTitle = (store, title) => mine(store).find(p => p.title === title);

async function seedHerShop(store) {
  // State right after the Dec 14 count load: Set and Refill with their
  // old stock, plus the standalone the fill created at 9.
  const seed = [
    { title: 'Sunny Side Up Set', stock_on_hand: 1, retail_cents: 2000 },
    { title: 'Sunny Side Up Refill', stock_on_hand: 7, retail_cents: 800 },
    { title: 'Sunny Side Up', stock_on_hand: 9, retail_cents: 800 },
    { title: 'The GOAT', stock_on_hand: 6, retail_cents: 800 },
  ];
  for (const s of seed) {
    await store.insert('products', { aliases: [], cost_cents: null, reorder_point: 5, ...s, shop_id: LEGACY.id });
  }
  // Another shop that happens to use the same titles — never touched.
  await store.insert('products', { title: 'Sunny Side Up', stock_on_hand: 3, retail_cents: 800, shop_id: 999 });
  await store.insert('products', { title: 'Sunny Side Up Set', stock_on_hand: 2, retail_cents: 2000, shop_id: 999 });
}

test('splits the 9: Set 5, Refill 4, standalone deleted, ROP 5 kept', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  const r = await applySunnySplit(store, LEGACY);
  assert.equal(r.set, 1);
  assert.equal(r.refill, 1);
  assert.equal(r.deleted, 1);
  assert.equal(byTitle(store, 'Sunny Side Up Set').stock_on_hand, 5);
  assert.equal(byTitle(store, 'Sunny Side Up Refill').stock_on_hand, 4);
  assert.equal(byTitle(store, 'Sunny Side Up Set').reorder_point, 5);
  assert.equal(byTitle(store, 'Sunny Side Up Refill').reorder_point, 5);
  assert.equal(byTitle(store, 'Sunny Side Up'), undefined);
  // Unrelated products in her shop are untouched.
  assert.equal(byTitle(store, 'The GOAT').stock_on_hand, 6);
  // The other shop's identically titled products are untouched.
  const others = store.docs.products.filter(p => p.shop_id === 999);
  assert.equal(others.length, 2);
  assert.equal(others.find(p => p.title === 'Sunny Side Up').stock_on_hand, 3);
  assert.equal(others.find(p => p.title === 'Sunny Side Up Set').stock_on_hand, 2);
});

test('runs once: a second run never rewinds later stock or resurrects the standalone', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  await applySunnySplit(store, LEGACY);
  // She sells 2 sets and makes 3 refills after the fix.
  const set = byTitle(store, 'Sunny Side Up Set');
  await store.update('products', set.id, { ...set, stock_on_hand: 3 });
  const refill = byTitle(store, 'Sunny Side Up Refill');
  await store.update('products', refill.id, { ...refill, stock_on_hand: 7 });
  const r2 = await applySunnySplit(store, LEGACY);
  assert.deepEqual(r2, { set: 0, refill: 0, deleted: 0 });
  assert.equal(byTitle(store, 'Sunny Side Up Set').stock_on_hand, 3);
  assert.equal(byTitle(store, 'Sunny Side Up Refill').stock_on_hand, 7);
  assert.equal(byTitle(store, 'Sunny Side Up'), undefined);
});

test('no-ops safely when the Set or Refill record is missing', async () => {
  const store = fakeStore();
  await store.insert('products', { title: 'Sunny Side Up', stock_on_hand: 9, retail_cents: 800, reorder_point: 5, shop_id: LEGACY.id });
  const r = await applySunnySplit(store, LEGACY);
  assert.deepEqual(r, { set: 0, refill: 0, deleted: 0 });
  // Nothing deleted and no flag claimed — a later boot can retry.
  assert.equal(byTitle(store, 'Sunny Side Up').stock_on_hand, 9);
  assert.equal(await store.getMeta('stock_fix_2026_12_14_sunny:1'), null);
});
