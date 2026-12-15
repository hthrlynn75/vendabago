// Reorder points + Dec 14, 2026 stock count tests (src/reorderpoints.js).
// Heather's rules from that evening: reorder point is 5 for ALL her
// products, and her dictated finished-soap count (samples included)
// becomes the stock on hand. The ROP is enforced every run; the stock
// count is a one-time load behind a meta flag, so a later redeploy can
// never rewind stock she has since made or sold. Legacy shop only.
// Run: node --test test/reorderpoints.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const { REORDER_POINT, STOCK_COUNT, applyReorderPoints } = require('../src/reorderpoints');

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
    async getMeta(key) { return meta[key] ?? null; },
    async setMeta(key, value) { meta[key] = value; },
  };
}

const mine = store => store.docs.products.filter(p => p.shop_id === LEGACY.id);
const byTitle = (store, title) => mine(store).find(p => p.title.toLowerCase() === title.toLowerCase());

function seedHerShop(store) {
  // A few pre-existing records: no reorder point yet, stale stock.
  const seed = [
    { title: 'The GOAT', stock_on_hand: 10, retail_cents: 800 },
    { title: 'honey hush', stock_on_hand: 3, retail_cents: 800 }, // title case differs from her dictation
    { title: 'Christmas Spell Candle', stock_on_hand: 0, retail_cents: 1600 }, // not in the soap count
  ];
  return Promise.all(seed.map(s => store.insert('products', { aliases: [], cost_cents: null, ...s, shop_id: LEGACY.id })));
}

test('sets reorder point 5 on every product in her shop, and only hers', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  await store.insert('products', { title: 'Someone Elses Soap', stock_on_hand: 2, retail_cents: 800, shop_id: 999 });
  const r = await applyReorderPoints(store, LEGACY);
  assert.ok(r.ropSet >= 3);
  for (const p of mine(store)) assert.equal(p.reorder_point, REORDER_POINT, p.title);
  const other = store.docs.products.find(p => p.shop_id === 999);
  assert.equal(other.reorder_point, undefined);
});

test('loads the Dec 14 count onto matching products, matched case-insensitively', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  await applyReorderPoints(store, LEGACY);
  assert.equal(byTitle(store, 'The GOAT').stock_on_hand, 6);
  // Her record's own title spelling is kept; only the stock changes.
  const hh = byTitle(store, 'Honey Hush');
  assert.equal(hh.title, 'honey hush');
  assert.equal(hh.stock_on_hand, 4);
  // Products outside the count keep their stock.
  assert.equal(byTitle(store, 'Christmas Spell Candle').stock_on_hand, 0);
});

test('creates the new soaps from the count at $8 with stock and ROP 5', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  const r = await applyReorderPoints(store, LEGACY);
  for (const title of ['Twilight Meadow Lavender', 'Rainbow in the Dark']) {
    const p = byTitle(store, title);
    assert.ok(p, title);
    assert.equal(p.retail_cents, 800, title);
    assert.equal(p.reorder_point, 5, title);
  }
  assert.equal(byTitle(store, 'Twilight Meadow Lavender').stock_on_hand, 13);
  assert.equal(byTitle(store, 'Rainbow in the Dark').stock_on_hand, 11);
  assert.ok(r.inserted >= 2);
  // Every counted soap is present afterwards with the counted stock.
  for (const entry of STOCK_COUNT) {
    const p = byTitle(store, entry.title);
    assert.ok(p, entry.title);
    assert.equal(p.stock_on_hand, entry.stock, entry.title);
  }
});

test('the stock count loads once: a second run never rewinds later stock', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  await applyReorderPoints(store, LEGACY);
  // She makes 10 more GOAT bars and sells 2 Honey Hush after the count.
  const goat = byTitle(store, 'The GOAT');
  await store.update('products', goat.id, { ...goat, stock_on_hand: 16 });
  const hh = byTitle(store, 'Honey Hush');
  await store.update('products', hh.id, { ...hh, stock_on_hand: 2 });
  const r2 = await applyReorderPoints(store, LEGACY);
  assert.equal(r2.stockLoaded, 0);
  assert.equal(r2.inserted, 0);
  assert.equal(byTitle(store, 'The GOAT').stock_on_hand, 16);
  assert.equal(byTitle(store, 'Honey Hush').stock_on_hand, 2);
});

test('ROP enforcement is idempotent and re-applies after a hand edit', async () => {
  const store = fakeStore();
  await seedHerShop(store);
  await applyReorderPoints(store, LEGACY);
  const afterFirst = JSON.stringify(store.docs.products);
  const r2 = await applyReorderPoints(store, LEGACY);
  assert.equal(r2.ropSet, 0);
  assert.equal(JSON.stringify(store.docs.products), afterFirst);
  const goat = byTitle(store, 'The GOAT');
  await store.update('products', goat.id, { ...goat, reorder_point: 9 });
  await applyReorderPoints(store, LEGACY);
  assert.equal(byTitle(store, 'The GOAT').reorder_point, 5);
});
