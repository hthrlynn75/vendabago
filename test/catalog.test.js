// Catalog backfill tests: fresh insert, alias merge onto a pre-existing
// record, merge idempotency, hand-edit preservation, shop isolation, and
// order-title resolution through logic.titleResolver.
// Run: node --test test/catalog.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const { CATALOG, backfillLegacyCatalog } = require('../src/catalog');
const { titleResolver } = require('../src/logic');

const TIKTOK_TITLE = 'Botanical Handmade Soap Bar, Small Batch Artisan Soap, Blackhole Sun by Mystic Goat Farms';
const LEGACY = { id: 1, name: 'Mystic Goat Farms Soap Co.' };

// Minimal in-memory store with the same interface the backfill uses.
function fakeStore() {
  const docs = { products: [] };
  let nextId = 1;
  return {
    docs,
    async list(coll) { return [...(docs[coll] || [])]; },
    async insert(coll, doc) {
      const saved = { ...doc, id: nextId++ };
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

const blackhole = store => store.docs.products.find(p => p.title === 'Blackhole Sun');

test('fresh backfill inserts the whole catalog; Blackhole Sun carries the TikTok alias', async () => {
  const store = fakeStore();
  const r = await backfillLegacyCatalog(store, LEGACY);
  assert.equal(r.inserted, CATALOG.length);
  assert.equal(store.docs.products.length, CATALOG.length);
  assert.deepEqual(blackhole(store).aliases, [TIKTOK_TITLE]);
  assert.equal(blackhole(store).stock_on_hand, 12);
  assert.equal(blackhole(store).retail_cents, 800);
});

test('alias merge adds the TikTok alias to a pre-existing Blackhole Sun record', async () => {
  const store = fakeStore();
  // The record as the first backfill (commit ff15ae9) created it: no aliases.
  await store.insert('products', {
    title: 'Blackhole Sun', aliases: [], cost_cents: null, retail_cents: 800,
    stock_on_hand: 12, shop_id: LEGACY.id,
  });
  const r = await backfillLegacyCatalog(store, LEGACY);
  assert.equal(store.docs.products.filter(p => p.title === 'Blackhole Sun').length, 1);
  assert.deepEqual(blackhole(store).aliases, [TIKTOK_TITLE]);
  assert.equal(r.aliasesAdded, 1);
});

test('alias merge is idempotent: repeat runs add nothing and never duplicate', async () => {
  const store = fakeStore();
  await store.insert('products', {
    title: 'Blackhole Sun', aliases: [], cost_cents: null, retail_cents: 800,
    stock_on_hand: 12, shop_id: LEGACY.id,
  });
  await backfillLegacyCatalog(store, LEGACY);
  const afterFirst = JSON.stringify(store.docs.products);
  const r2 = await backfillLegacyCatalog(store, LEGACY);
  const r3 = await backfillLegacyCatalog(store, LEGACY);
  assert.equal(r2.aliasesAdded, 0);
  assert.equal(r3.aliasesAdded, 0);
  assert.equal(r2.inserted, 0);
  assert.equal(JSON.stringify(store.docs.products), afterFirst);
  assert.deepEqual(blackhole(store).aliases, [TIKTOK_TITLE]);
});

test('alias merge preserves hand edits and hand-added aliases on the record', async () => {
  const store = fakeStore();
  await store.insert('products', {
    title: 'Blackhole Sun', aliases: ['Some Title Heather Added'], cost_cents: 250,
    retail_cents: 900, stock_on_hand: 7, shop_id: LEGACY.id,
  });
  await backfillLegacyCatalog(store, LEGACY);
  const p = blackhole(store);
  assert.deepEqual(p.aliases, ['Some Title Heather Added', TIKTOK_TITLE]);
  assert.equal(p.stock_on_hand, 7);
  assert.equal(p.retail_cents, 900);
  assert.equal(p.cost_cents, 250);
});

test('alias merge does not touch another shop\'s record with the same title', async () => {
  const store = fakeStore();
  await store.insert('products', {
    title: 'Blackhole Sun', aliases: [], cost_cents: null, retail_cents: 800,
    stock_on_hand: 3, shop_id: 999,
  });
  await backfillLegacyCatalog(store, LEGACY);
  const other = store.docs.products.find(p => p.shop_id === 999);
  assert.deepEqual(other.aliases, []);
  const mine = store.docs.products.find(p => p.shop_id === LEGACY.id && p.title === 'Blackhole Sun');
  assert.deepEqual(mine.aliases, [TIKTOK_TITLE]);
});

test('the TikTok order title resolves to Blackhole Sun through titleResolver', async () => {
  const store = fakeStore();
  await backfillLegacyCatalog(store, LEGACY);
  const resolve = titleResolver(store.docs.products);
  assert.equal(resolve.get(TIKTOK_TITLE), 'Blackhole Sun');
  // Existing matches from the first backfill still resolve.
  assert.equal(resolve.get('The Mellow Goat Magnesium Balm'), 'Mellow Goat');
  assert.equal(resolve.get('Lapis Lazuli Bracelet'), 'Lapis Lazuli Bracelet');
});
