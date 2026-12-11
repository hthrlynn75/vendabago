// Label seed tests: fresh insert of Heather's ten label files into the
// legacy shop only, exact names, product links by exact catalog title
// (with the deliberate Midnight Yule non-link), PDF previews stored,
// idempotency, hand-edit preservation, and shop isolation.
// Run: node --test test/labelseed.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const { LABEL_SEED, seedLegacyLabels } = require('../src/labelseed');

const LEGACY = { id: 1, name: 'Mystic Goat Farms Soap Co.' };

function fakeStore() {
  const docs = { labels: [], label_files: [], products: [] };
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

// The catalog titles the links resolve against. 'Midnight Yule Wax Melts'
// is here on purpose: the candle-label sheet must NOT link to it — there
// is no "Midnight Yule Candle" product, so that label stays unlinked.
async function seedProducts(store) {
  const titles = [
    'Sunny Side Up Set', 'The Naughty List', 'Mellow Goat',
    'Dark Garden Room Spray', 'Ivory Moon Room Spray', 'Midnight Yule Wax Melts',
  ];
  for (const title of titles) await store.insert('products', { title, shop_id: LEGACY.id });
}

const mine = store => store.docs.labels.filter(l => l.shop_id === LEGACY.id);
const byName = (store, name) => mine(store).find(l => l.name === name);
const productTitle = (store, label) => {
  if (!label || !label.product_id) return null;
  const p = store.docs.products.find(p => p.id === label.product_id);
  return p ? p.title : null;
};
const fileBytes = (store, docId) => {
  const doc = store.docs.label_files.find(f => f.id === docId);
  return doc ? Buffer.from(doc.data_base64, 'base64') : null;
};

let shared;
test('fresh seed inserts all ten labels for the legacy shop, with previews and file docs', async () => {
  shared = fakeStore();
  await seedProducts(shared);
  const r = await seedLegacyLabels(shared, LEGACY);
  assert.equal(r.inserted, LABEL_SEED.length);
  assert.equal(LABEL_SEED.length, 10);
  assert.equal(mine(shared).length, 10);
  for (const entry of LABEL_SEED) {
    const label = byName(shared, entry.name);
    assert.ok(label, `seeded: ${entry.name}`);
    const bytes = fileBytes(shared, label.file_doc_id);
    assert.ok(bytes && bytes.length === label.size_bytes, `bytes stored for ${entry.name}`);
    if (entry.content_type === 'application/pdf') {
      assert.equal(bytes.subarray(0, 4).toString(), '%PDF');
      assert.ok(label.preview_file_doc_id, `preview stored for ${entry.name}`);
      const preview = fileBytes(shared, label.preview_file_doc_id);
      assert.equal(preview.subarray(0, 4).toString('hex'), '89504e47', 'preview is a PNG');
    } else {
      assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8', 'JPG bytes');
      assert.equal(label.preview_file_doc_id, null, 'the JPG is its own tile — no preview doc');
    }
  }
});

test('product links resolve by exact catalog title; Midnight Yule deliberately unlinked', async () => {
  assert.equal(productTitle(shared, byName(shared, 'Sunny Side Up — Solid Dish Soap Label')), 'Sunny Side Up Set');
  assert.equal(productTitle(shared, byName(shared, 'Tales from Goat Hollow Labels 3x2.25 (6-up)')), 'The Naughty List');
  assert.equal(productTitle(shared, byName(shared, 'The Mellow Goat — Koala 2.5in Labels')), 'Mellow Goat');
  assert.equal(productTitle(shared, byName(shared, 'The Dark Garden — Koala 1.5in Lid Labels')), 'Dark Garden Room Spray');
  assert.equal(productTitle(shared, byName(shared, 'Ivory Moon — Avery 22890 Label (8-up)')), 'Ivory Moon Room Spray');
  const yule = byName(shared, 'Midnight Yule Candle Labels — Koala 1.5in (20-up)');
  assert.equal(yule.product_id, null);
  assert.equal(productTitle(shared, byName(shared, 'ZwTufts Label')), null);
  assert.equal(productTitle(shared, byName(shared, 'The Rugged Goat Labels (R039A)')), null);
  assert.equal(productTitle(shared, byName(shared, 'The Groovy Goat — Koala 1.5in Lid Labels')), null);
  assert.equal(productTitle(shared, byName(shared, 'The Rugged Goat — Koala 1.5in Lid Labels')), null);
});

test('the Linen & Light sheet is seeded as Ivory Moon, with the old name kept in its note', async () => {
  const label = byName(shared, 'Ivory Moon — Avery 22890 Label (8-up)');
  assert.ok(label);
  assert.match(label.note, /Linen & Light/);
  assert.equal(label.original_filename, 'Linen_and_Light_Avery_22890_8up.pdf');
  assert.equal(byName(shared, 'Linen & Light — Avery 22890 (8-up)'), undefined);
});

test('the Tales from Goat Hollow label keeps its own name and links to The Naughty List', async () => {
  const label = byName(shared, 'Tales from Goat Hollow Labels 3x2.25 (6-up)');
  assert.ok(label);
  assert.match(label.note, /Naughty List/);
});

test('seed is idempotent: a second run inserts nothing and changes nothing', async () => {
  const before = JSON.stringify({ labels: shared.docs.labels, files: shared.docs.label_files });
  const r = await seedLegacyLabels(shared, LEGACY);
  assert.equal(r.inserted, 0);
  assert.equal(r.skipped, 10);
  assert.equal(JSON.stringify({ labels: shared.docs.labels, files: shared.docs.label_files }), before);
});

test('a record Heather already has under a seed name is left exactly as-is', async () => {
  const store = fakeStore();
  await seedProducts(store);
  await store.insert('labels', {
    name: 'ZwTufts Label', note: 'Heather edited this', product_id: null,
    original_filename: 'hers.pdf', content_type: 'application/pdf', size_bytes: 3,
    file_doc_id: null, preview_file_doc_id: null, uploaded_at: '2026-12-01T00:00:00.000Z',
    shop_id: LEGACY.id,
  });
  const r = await seedLegacyLabels(store, LEGACY);
  assert.equal(r.inserted, 9);
  const kept = byName(store, 'ZwTufts Label');
  assert.equal(kept.note, 'Heather edited this');
  assert.equal(mine(store).filter(l => l.name === 'ZwTufts Label').length, 1);
});

test("another shop's labels never block or receive the seed", async () => {
  const store = fakeStore();
  await seedProducts(store);
  await store.insert('labels', {
    name: 'ZwTufts Label', note: 'someone else', product_id: null,
    original_filename: 'x.pdf', content_type: 'application/pdf', size_bytes: 1,
    file_doc_id: null, preview_file_doc_id: null, uploaded_at: '2026-12-01T00:00:00.000Z',
    shop_id: 999,
  });
  const r = await seedLegacyLabels(store, LEGACY);
  assert.equal(r.inserted, 10);
  const other = store.docs.labels.filter(l => l.shop_id === 999);
  assert.equal(other.length, 1);
  assert.equal(other[0].note, 'someone else');
  assert.ok(store.docs.label_files.every(f => f.shop_id === LEGACY.id));
});
