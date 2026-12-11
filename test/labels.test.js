// Label library tests: real HTTP against the real app on a temp FileStore.
// Covers upload + tile rendering, the file route (bytes + content type),
// product linking, rename, delete, cross-shop isolation (list, file,
// delete), invalid-type and over-size rejection, and the Free-tier gate.
// Run: node --test test/labels.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n');

let server, base, store;
let legacyCookie, freeCookie, shopBId, labelAId, pdfId, productId;

async function req(method, p, { cookie, form, urlenc, raw } = {}) {
  const opts = { method, redirect: 'manual', headers: {} };
  if (cookie) opts.headers.cookie = cookie;
  if (form) opts.body = form;
  if (urlenc) {
    opts.headers['content-type'] = 'application/x-www-form-urlencoded';
    opts.body = new URLSearchParams(urlenc).toString();
  }
  if (raw) opts.body = raw;
  const res = await fetch(base + p, opts);
  return res;
}
const cookieOf = res => (res.headers.get('set-cookie') || '').split(';')[0];

function uploadForm({ filename, bytes, type, name, note, product_id }) {
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type }), filename);
  if (name !== undefined) fd.append('name', name);
  if (note !== undefined) fd.append('note', note);
  if (product_id !== undefined) fd.append('product_id', String(product_id));
  return fd;
}

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-labels-'));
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

  // Legacy owner sign-in (Heather's shop, shopkeeper tier).
  const login = await req('POST', '/login', { urlenc: { email: '', password: 'test-owner-pass' } });
  assert.equal(login.status, 302);
  legacyCookie = cookieOf(login);
  assert.ok(legacyCookie.startsWith('vb_session='));

  // A second shop signs up — Free tier by default.
  const signup = await req('POST', '/signup', {
    urlenc: { email: 'bee@example.com', password: 'password-123', shop_name: 'Bee Shop', icon: 'star' },
  });
  assert.equal(signup.status, 302);
  freeCookie = cookieOf(signup);
  const shops = await store.list('shops');
  shopBId = shops.find(s => s.owner_email === 'bee@example.com').id;
});

test.after(() => {
  if (server) { server.closeAllConnections?.(); server.close(); }
});

test('labels page loads for the owner shop and shows the upload form', async () => {
  const res = await req('GET', '/labels', { cookie: legacyCookie });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<h1>Labels<\/h1>/);
  assert.match(html, /enctype="multipart\/form-data"/);
  assert.match(html, /up to 10 MB/);
  // The legacy shop arrives pre-seeded with Heather's own label files
  // (see test/labelseed.test.js), Ivory Moon under its corrected name.
  assert.match(html, /Ivory Moon — Avery 22890 Label \(8-up\)/);
  assert.match(html, /Sunny Side Up — Solid Dish Soap Label/);
});

test('image upload lands as a tile showing the real artwork', async () => {
  const up = await req('POST', '/labels', {
    cookie: legacyCookie,
    form: uploadForm({ filename: 'goat-front.png', bytes: PNG, type: 'image/png', name: 'GOAT Front Label' }),
  });
  assert.equal(up.status, 302);
  const res = await req('GET', '/labels', { cookie: legacyCookie });
  const html = await res.text();
  assert.match(html, /GOAT Front Label/);
  const mine = (await store.list('labels')).find(l => l.name === 'GOAT Front Label');
  assert.ok(mine, 'uploaded label stored');
  labelAId = mine.id;
  assert.ok(html.includes(`<img src="/labels/${labelAId}/file"`), 'tile img points at the file route');
});

test('file route serves the exact bytes with the right content type', async () => {
  const res = await req('GET', `/labels/${labelAId}/file`, { cookie: legacyCookie });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  const buf = Buffer.from(await res.arrayBuffer());
  assert.ok(buf.equals(PNG));
  const dl = await req('GET', `/labels/${labelAId}/file?download=1`, { cookie: legacyCookie });
  assert.match(dl.headers.get('content-disposition') || '', /attachment/);
});

test('a label can be linked to one of the shop products, and the tile names it', async () => {
  const mk = await req('POST', '/products', {
    cookie: legacyCookie,
    urlenc: { title: 'Label Test Soap', retail: '8', stock_on_hand: '3' },
  });
  assert.equal(mk.status, 302);
  const products = await store.list('products');
  productId = products.find(p => p.title === 'Label Test Soap').id;
  const up = await req('POST', '/labels', {
    cookie: legacyCookie,
    form: uploadForm({ filename: 'soap-label.jpg', bytes: PNG, type: 'image/jpeg', name: 'Soap Label Linked', product_id: productId }),
  });
  assert.equal(up.status, 302);
  const html = await (await req('GET', '/labels', { cookie: legacyCookie })).text();
  assert.match(html, /Soap Label Linked/);
  assert.match(html, /For: Label Test Soap/);
});

test('PDF upload gets a placeholder tile and serves as application/pdf', async () => {
  const up = await req('POST', '/labels', {
    cookie: legacyCookie,
    form: uploadForm({ filename: 'candle-label.pdf', bytes: PDF, type: 'application/pdf', name: 'Candle Label PDF' }),
  });
  assert.equal(up.status, 302);
  const html = await (await req('GET', '/labels', { cookie: legacyCookie })).text();
  assert.match(html, /Candle Label PDF/);
  assert.match(html, /label-pdf-mark/);
  const minePdf = (await store.list('labels')).find(l => l.name === 'Candle Label PDF');
  assert.ok(minePdf, 'uploaded pdf stored');
  pdfId = minePdf.id;
  assert.ok(html.includes(`href="/labels/${pdfId}/file"`), 'pdf tile links to its file route');
  const res = await req('GET', `/labels/${pdfId}/file`, { cookie: legacyCookie });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
});

test('seeded PDF labels serve a real first-page preview for their tiles', async () => {
  const ivory = (await store.list('labels')).find(l => l.name.startsWith('Ivory Moon —'));
  assert.ok(ivory && ivory.preview_file_doc_id, 'seeded Ivory Moon label carries a preview');
  const html = await (await req('GET', '/labels', { cookie: legacyCookie })).text();
  assert.ok(html.includes(`<img class="pdf-preview" src="/labels/${ivory.id}/preview"`), 'tile uses the preview image');
  const res = await req('GET', `/labels/${ivory.id}/preview`, { cookie: legacyCookie });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.subarray(0, 4).toString('hex'), '89504e47');
  // An uploaded PDF has no preview — its route 404s and its tile stays the placeholder.
  const none = await req('GET', `/labels/${pdfId}/preview`, { cookie: legacyCookie });
  assert.equal(none.status, 404);
});

test('rename + note + unlink through the edit form', async () => {
  const upd = await req('POST', `/labels/${labelAId}/update`, {
    cookie: legacyCookie,
    urlenc: { name: 'GOAT Front Label v2', note: '2026 artwork', product_id: '' },
  });
  assert.equal(upd.status, 302);
  const html = await (await req('GET', '/labels', { cookie: legacyCookie })).text();
  assert.match(html, /GOAT Front Label v2/);
  assert.match(html, /2026 artwork/);
  assert.doesNotMatch(html, />GOAT Front Label</);
});

test('invalid file type and oversize files are rejected, nothing stored', async () => {
  const bad = await req('POST', '/labels', {
    cookie: legacyCookie,
    form: uploadForm({ filename: 'notes.txt', bytes: Buffer.from('hello'), type: 'text/plain', name: 'Notes' }),
  });
  assert.equal(bad.status, 200);
  assert.match(await bad.text(), /PNG, JPG, WebP or PDF/);
  const big = Buffer.alloc(10 * 1024 * 1024 + 1, 7);
  const huge = await req('POST', '/labels', {
    cookie: legacyCookie,
    form: uploadForm({ filename: 'huge.png', bytes: big, type: 'image/png', name: 'Huge' }),
  });
  assert.equal(huge.status, 200);
  assert.match(await huge.text(), /over the 10 MB limit/);
  const mine = (await store.list('labels')).filter(l => l.name === 'Notes' || l.name === 'Huge');
  assert.equal(mine.length, 0);
});

test('Free tier is gated out of /labels (page, nav and upload)', async () => {
  const res = await req('GET', '/labels', { cookie: freeCookie });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /paid-tier stop/);
  assert.match(html, /Label library/);
  const dash = await (await req('GET', '/', { cookie: freeCookie })).text();
  assert.doesNotMatch(dash, /href="\/labels"/);
  const post = await req('POST', '/labels', { cookie: freeCookie, urlenc: { name: 'x' } });
  assert.match(await post.text(), /paid-tier stop/);
});

test('a second paid shop sees only its own labels; cross-shop file/delete are refused', async () => {
  // Promote shop B to a paid tier directly in the store (billing is not
  // built yet; tier lives on the shop record).
  const shops = await store.list('shops');
  const b = shops.find(s => s.id === shopBId);
  await store.update('shops', b.id, { ...b, tier: 'seller' });

  const listB = await (await req('GET', '/labels', { cookie: freeCookie })).text();
  assert.match(listB, /<h1>Labels<\/h1>/);
  assert.doesNotMatch(listB, /GOAT Front Label v2/);
  assert.doesNotMatch(listB, /Candle Label PDF/);

  const fileB = await req('GET', `/labels/${labelAId}/file`, { cookie: freeCookie });
  assert.equal(fileB.status, 404);
  const updB = await req('POST', `/labels/${labelAId}/update`, {
    cookie: freeCookie, urlenc: { name: 'Hijacked', note: '', product_id: '' },
  });
  assert.equal(updB.status, 404);
  const delB = await req('POST', `/labels/${labelAId}/delete`, { cookie: freeCookie });
  assert.equal(delB.status, 302);
  const stillThere = await req('GET', `/labels/${labelAId}/file`, { cookie: legacyCookie });
  assert.equal(stillThere.status, 200);

  const upB = await req('POST', '/labels', {
    cookie: freeCookie,
    form: uploadForm({ filename: 'bee.png', bytes: PNG, type: 'image/png', name: 'Bee Shop Label' }),
  });
  assert.equal(upB.status, 302);
  const listB2 = await (await req('GET', '/labels', { cookie: freeCookie })).text();
  assert.match(listB2, /Bee Shop Label/);
  const listA2 = await (await req('GET', '/labels', { cookie: legacyCookie })).text();
  assert.doesNotMatch(listA2, /Bee Shop Label/);
});

test('delete removes the label and its file', async () => {
  const del = await req('POST', `/labels/${pdfId}/delete`, { cookie: legacyCookie });
  assert.equal(del.status, 302);
  const html = await (await req('GET', '/labels', { cookie: legacyCookie })).text();
  assert.doesNotMatch(html, /Candle Label PDF/);
  const gone = await req('GET', `/labels/${pdfId}/file`, { cookie: legacyCookie });
  assert.equal(gone.status, 404);
  const allFiles = await store.list('label_files');
  const labels = await store.list('labels');
  const liveFileIds = new Set(labels.flatMap(l => [l.file_doc_id, l.preview_file_doc_id].filter(Boolean)));
  assert.ok(allFiles.every(f => liveFileIds.has(f.id)), 'no orphaned file docs left behind');
});
