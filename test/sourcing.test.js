// Sourcing tests: per-unit math, best-price comparison, the legacy-shop
// seed (her real receipt prices, insert-only, idempotent), the
// verified / not-verified split (the cheapest call runs on verified
// quotes only), two-shop isolation, and the Free-tier gate.
// Run: node --test test/sourcing.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  SEED_QUOTES, APPROVED_STORES, isApprovedStore,
  perUnitCents, bestQuote, compareSummary, seedLegacySourcingQuotes,
} = require('../src/sourcing');
const { syncLegacyData } = require('../src/sync');
const { fillMissingMaterialCosts } = require('../src/costfill');
const { addSweetAlmondOil } = require('../src/sweetalmond');

const LEGACY = { id: 1, name: 'Mystic Goat Farms Soap Co.' };

// ---------- unit math ----------

test('per-unit math: same unit, lb->oz, gal->fl oz, and honest nulls', () => {
  // Same unit.
  assert.equal(perUnitCents({ price_cents: 1500, package_size: 128, package_unit: 'oz' }, 'oz'), 11.72);
  // WSP castor: $20.97 / 7 lb into oz = 2097/112 = 18.72.
  assert.equal(perUnitCents({ price_cents: 2097, package_size: 7, package_unit: 'lb' }, 'oz'), 18.72);
  // Spray base: $19.72 / 1 gal into fl oz = 1972/128 = 15.41.
  assert.equal(perUnitCents({ price_cents: 1972, package_size: 1, package_unit: 'gal' }, 'fl oz'), 15.41);
  // oz into lb.
  assert.equal(perUnitCents({ price_cents: 1600, package_size: 16, package_unit: 'oz' }, 'lb'), 1600);
  // Countables only match themselves.
  assert.equal(perUnitCents({ price_cents: 949, package_size: 50, package_unit: 'each' }, 'each'), 18.98);
  assert.equal(perUnitCents({ price_cents: 949, package_size: 50, package_unit: 'each' }, 'oz'), null);
  // Weight never converts into volume — a gallon of oil is not 128 oz.
  assert.equal(perUnitCents({ price_cents: 1895, package_size: 1, package_unit: 'gal' }, 'oz'), null);
  // Missing price or size: no number is invented.
  assert.equal(perUnitCents({ price_cents: null, package_size: 7, package_unit: 'lb' }, 'oz'), null);
  assert.equal(perUnitCents({ price_cents: 100, package_size: 0, package_unit: 'oz' }, 'oz'), null);
  assert.equal(perUnitCents({ price_cents: 100, package_size: null, package_unit: 'oz' }, 'oz'), null);
});

test('best quote picks the lowest per-unit price and skips unpriced quotes', () => {
  const quotes = [
    { vendor: 'A', per_unit_cents: 25.5 },
    { vendor: 'B', per_unit_cents: 12.5 },
    { vendor: 'C', per_unit_cents: null },
    { vendor: 'D', per_unit_cents: 15 },
  ];
  assert.equal(bestQuote(quotes).vendor, 'B');
  assert.equal(bestQuote([]), null);
  assert.equal(bestQuote([{ vendor: 'C', per_unit_cents: null }]), null);
});

test('compare summary: cheaper elsewhere, current cheapest, no quotes, no recorded cost', () => {
  const mat = { name: 'X', unit: 'oz', cost_per_unit_cents: 15 };
  assert.match(compareSummary(mat, []).text, /No prices checked yet/);
  const cheaper = compareSummary(mat, [{ vendor: 'Velona', per_unit_cents: 12 }]);
  assert.equal(cheaper.kind, 'cheaper');
  assert.match(cheaper.text, /3¢\/oz cheaper at Velona/);
  const same = compareSummary(mat, [{ vendor: 'Velona', per_unit_cents: 15 }]);
  assert.equal(same.kind, 'current-best');
  assert.match(same.text, /current source is the cheapest on file/);
  const noCost = compareSummary({ name: 'X', unit: 'oz', cost_per_unit_cents: null },
    [{ vendor: 'Velona', per_unit_cents: 12 }]);
  assert.equal(noCost.kind, 'no-current');
});

test("approved stores: Heather's named list, plus suppliers' Shopify storefronts", () => {
  for (const s of ['Amazon', 'Walmart', 'Wholesale Supplies Plus', 'Velona', 'Mad Micas',
    'Makesy', 'Bulk Apothecary', 'CandleScience', "Nature's Garden"]) {
    assert.ok(APPROVED_STORES.includes(s), s);
    assert.ok(isApprovedStore(s.toLowerCase()), s);
  }
  assert.ok(isApprovedStore("Some Soap Supply (Shopify)"));
  assert.ok(!isApprovedStore('Random Web Store'));
  assert.ok(!isApprovedStore(''));
});

// ---------- seed ----------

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
  // Sweet Almond Oil arrives via its own module in the real migration,
  // before the sourcing seed runs.
  await addSweetAlmondOil(store, LEGACY);
  return store;
}

test('seed inserts her receipt quotes — trusted, US, with real per-unit prices', async () => {
  const store = await seededStore();
  const r = await seedLegacySourcingQuotes(store, LEGACY);
  assert.equal(r.inserted, SEED_QUOTES.length);
  const quotes = mine(store, 'sourcing_quotes');
  assert.equal(quotes.length, SEED_QUOTES.length);
  assert.ok(quotes.every(q => q.trusted === true), 'every seeded vendor is trusted');
  assert.ok(quotes.every(q => q.vendor_country === 'US'), 'US only');
  const materials = mine(store, 'materials');
  const matName = id => materials.find(m => m.id === id).name;
  const forMat = name => quotes.filter(q => matName(q.material_id) === name);

  const olive = forMat('Olive Oil (pomace)');
  assert.equal(olive.length, 1);
  assert.equal(olive[0].vendor, 'Velona');
  assert.equal(olive[0].per_unit_cents, 15);
  assert.equal(olive[0].date_checked, '2026-07-12');

  const castor = forMat('Castor Oil');
  assert.equal(castor[0].vendor, 'Wholesale Supplies Plus');
  assert.equal(castor[0].per_unit_cents, 18.72);
  assert.equal(castor[0].date_checked, '2026-09-24');

  const lard = forMat('Lard');
  assert.equal(lard[0].vendor, 'Publix');
  assert.equal(lard[0].per_unit_cents, 11.72);

  // Coconut oil carries both receipts; the LouAna/Webstaurant one wins.
  const coconut = forMat('Coconut Oil');
  assert.equal(coconut.length, 2);
  assert.equal(bestQuote(coconut).per_unit_cents, 12.5);
  assert.equal(bestQuote(coconut).vendor, 'WebstaurantStore');

  // Brooksie has two dated quotes; the Sep 2026 one is cheaper.
  const brooksie = forMat('Tallow - Grass Fed Deodorized (Brooksie)');
  assert.equal(brooksie.length, 2);
  assert.equal(bestQuote(brooksie).per_unit_cents, 29.01);
  assert.equal(bestQuote(brooksie).date_checked, '2026-09-24');

  // Materials with no price anywhere get no quote.
  assert.equal(forMat('Witch Hazel').length, 0);
  assert.equal(forMat('Arnica Flowers').length, 0);
  assert.equal(forMat('Geranium Essential Oil').length, 0);
});

test('seed is idempotent and never duplicates a quote added by hand', async () => {
  const store = await seededStore();
  await seedLegacySourcingQuotes(store, LEGACY);
  const afterFirst = JSON.stringify(store.docs.sourcing_quotes);
  const r2 = await seedLegacySourcingQuotes(store, LEGACY);
  assert.equal(r2.inserted, 0);
  assert.equal(JSON.stringify(store.docs.sourcing_quotes), afterFirst);

  // A hand-added quote with the same material + vendor + date blocks
  // the seed row for that key and is left exactly as she wrote it.
  const store2 = await seededStore();
  const olive = mine(store2, 'materials').find(m => m.name === 'Olive Oil (pomace)');
  await store2.insert('sourcing_quotes', {
    material_id: olive.id, vendor: 'Velona', vendor_country: 'US', trusted: true,
    price_cents: 2000, package_size: 1, package_unit: 'gal', per_unit_cents: 16,
    url: '', date_checked: '2026-07-12', note: 'her own entry', shop_id: LEGACY.id,
  });
  const r3 = await seedLegacySourcingQuotes(store2, LEGACY);
  assert.equal(r3.inserted, SEED_QUOTES.length - 1);
  const hers = mine(store2, 'sourcing_quotes').filter(q => q.material_id === olive.id);
  assert.equal(hers.length, 1);
  assert.equal(hers[0].note, 'her own entry');
  assert.equal(hers[0].price_cents, 2000);
});

test("seed does not touch another shop's materials or quotes", async () => {
  const store = await seededStore();
  await store.insert('materials', {
    name: 'Castor Oil', unit: 'oz', stock_on_hand: 0, reorder_point: 0,
    cost_per_unit_cents: null, lot_number: null, notes: 'another shop', shop_id: 999,
  });
  await seedLegacySourcingQuotes(store, LEGACY);
  assert.equal(store.docs.sourcing_quotes.filter(q => q.shop_id === 999).length, 0);
});

// ---------- HTTP ----------

let server, base, store;
let legacyCookie, freeCookie;

async function req(method, p, { cookie, urlenc } = {}) {
  const opts = { method, redirect: 'manual', headers: {} };
  if (cookie) opts.headers.cookie = cookie;
  if (urlenc) {
    opts.headers['content-type'] = 'application/x-www-form-urlencoded';
    opts.body = new URLSearchParams(urlenc).toString();
  }
  return fetch(base + p, opts);
}
const cookieOf = res => (res.headers.get('set-cookie') || '').split(';')[0];

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-sourcing-'));
  process.env.DATA_DIR = dir;
  process.env.APP_PASSWORD = 'test-owner-pass';
  delete process.env.DATABASE_URL;
  delete process.env.SESSION_SECRET;
  const { createStore } = require('../src/store');
  store = await createStore();
  const { createApp } = require('../src/app');
  const app = createApp();
  await new Promise(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;

  const login = await req('POST', '/login', { urlenc: { email: '', password: 'test-owner-pass' } });
  assert.equal(login.status, 302);
  legacyCookie = cookieOf(login);

  const signup = await req('POST', '/signup', {
    urlenc: { email: 'bee@example.com', password: 'password-123', shop_name: 'Bee Shop', icon: 'star' },
  });
  assert.equal(signup.status, 302);
  freeCookie = cookieOf(signup);
});

test.after(() => {
  if (server) { server.closeAllConnections?.(); server.close(); }
});

test('sourcing page loads for the owner with her seeded trusted prices', async () => {
  const res = await req('GET', '/sourcing', { cookie: legacyCookie });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<h1>Sourcing<\/h1>/);
  assert.match(html, /Velona/);
  assert.match(html, /Wholesale Supplies Plus/);
  assert.match(html, /approved stores for price checks/);
  assert.match(html, /Nature&#39;s Garden/);
  // Olive oil: recorded cost (15) equals the Velona quote — current best.
  assert.match(html, /Your current source is the cheapest on file/);
  // A material with no prices anywhere says so plainly.
  assert.match(html, /No prices checked yet/);
});

test('adding a cheaper verified quote moves the cheapest call', async () => {
  const materials = await store.list('materials');
  const olive = materials.find(m => m.name === 'Olive Oil (pomace)');
  const add = await req('POST', '/sourcing/quotes', {
    cookie: legacyCookie,
    urlenc: {
      material_id: String(olive.id), vendor: 'Amazon', vendor_country: 'US',
      price: '14.00', package_size: '128', package_unit: 'oz',
      date_checked: '2026-12-11', note: 'Checked today', url: 'https://example.com/olive',
    },
  });
  assert.equal(add.status, 302);
  const saved = (await store.list('sourcing_quotes'))
    .find(q => q.vendor === 'Amazon' && q.material_id === olive.id);
  assert.ok(saved, 'quote stored');
  assert.equal(saved.per_unit_cents, 10.94); // 1400/128
  assert.equal(saved.trusted, true, 'Amazon is on the approved list — verified automatically');
  const html = await (await req('GET', '/sourcing', { cookie: legacyCookie })).text();
  assert.match(html, /cheaper at Amazon/);
});

test('an unverified store never wins the cheapest call and sits in its own section', async () => {
  const materials = await store.list('materials');
  const olive = materials.find(m => m.name === 'Olive Oil (pomace)');
  const add = await req('POST', '/sourcing/quotes', {
    cookie: legacyCookie,
    urlenc: {
      material_id: String(olive.id), vendor: 'Bargain Web Store', vendor_country: 'US',
      price: '5.00', package_size: '128', package_unit: 'oz',
      date_checked: '2026-12-11', note: 'Saw it online', url: '',
    },
  });
  assert.equal(add.status, 302);
  const saved = (await store.list('sourcing_quotes')).find(q => q.vendor === 'Bargain Web Store');
  assert.ok(saved, 'quote stored');
  assert.equal(saved.trusted, false, 'not on the approved list, box unticked — not verified');
  assert.equal(saved.per_unit_cents, 3.91); // cheaper than everything, on purpose

  const html = await (await req('GET', '/sourcing', { cookie: legacyCookie })).text();
  assert.match(html, /Not verified — check before trusting/);
  assert.match(html, /Bargain Web Store/);
  assert.doesNotMatch(html, /cheaper at Bargain Web Store/);
  // The verified verdict for olive oil still names Amazon.
  assert.match(html, /cheaper at Amazon/);
  // The unverified section comes after the comparison cards.
  assert.ok(html.indexOf('Not verified — check before trusting') > html.indexOf('cheaper at Amazon'));

  // Marking the vendor trusted moves its prices into the comparison.
  const trust = await req('POST', `/sourcing/quotes/${saved.id}/trust`, { cookie: legacyCookie, urlenc: {} });
  assert.equal(trust.status, 302);
  const after = (await store.list('sourcing_quotes')).find(q => q.id === saved.id);
  assert.equal(after.trusted, true);
  const html2 = await (await req('GET', '/sourcing', { cookie: legacyCookie })).text();
  assert.match(html2, /cheaper at Bargain Web Store/);
  assert.doesNotMatch(html2, /Not verified — check before trusting/);
});

test('a non-US quote is refused and nothing is stored', async () => {
  const materials = await store.list('materials');
  const olive = materials.find(m => m.name === 'Olive Oil (pomace)');
  const before = (await store.list('sourcing_quotes')).length;
  const res = await req('POST', '/sourcing/quotes', {
    cookie: legacyCookie,
    urlenc: {
      material_id: String(olive.id), vendor: 'Overseas Oils', vendor_country: 'China',
      price: '1.00', package_size: '128', package_unit: 'oz', date_checked: '2026-12-11', note: '', url: '',
    },
  });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /US suppliers only/);
  assert.equal((await store.list('sourcing_quotes')).length, before);
});

test('deleting a quote removes it', async () => {
  const q = (await store.list('sourcing_quotes')).find(x => x.vendor === 'Amazon');
  const del = await req('POST', `/sourcing/quotes/${q.id}/delete`, { cookie: legacyCookie, urlenc: {} });
  assert.equal(del.status, 302);
  assert.ok(!(await store.list('sourcing_quotes')).some(x => x.id === q.id));
});

test('Free tier is gated out of /sourcing (page and nav)', async () => {
  const res = await req('GET', '/sourcing', { cookie: freeCookie });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /paid-tier stop/);
  assert.match(html, /Sourcing/);
  const dash = await (await req('GET', '/', { cookie: freeCookie })).text();
  assert.doesNotMatch(dash, /href="\/sourcing"/);
});

test("a second shop sees none of Heather's quotes and cannot delete them", async () => {
  const shops = await store.list('shops');
  const b = shops.find(s => s.owner_email === 'bee@example.com');
  await store.update('shops', b.id, { ...b, tier: 'seller' });
  const html = await (await req('GET', '/sourcing', { cookie: freeCookie })).text();
  assert.match(html, /<h1>Sourcing<\/h1>/);
  // The approved-store list names Velona on every shop's page — what
  // must not leak is her actual seeded quotes (order numbers, vendors
  // from her receipts).
  assert.doesNotMatch(html, /Velona order #16503/);
  assert.doesNotMatch(html, /Brooksie/);
  const hers = (await store.list('sourcing_quotes')).find(q => q.vendor === 'Velona');
  const del = await req('POST', `/sourcing/quotes/${hers.id}/delete`, { cookie: freeCookie, urlenc: {} });
  assert.equal(del.status, 302);
  assert.ok((await store.list('sourcing_quotes')).some(q => q.id === hers.id), 'her quote survives');
});
