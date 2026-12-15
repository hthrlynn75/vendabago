// Low-stock alert tests (src/alerts.js + src/mailer.js).
// Heather's rule (Dec 14, 2026): when a product's stock falls under
// its reorder point, Vendabago emails her — once per low spell, not
// on every save. Without SMTP env vars the mailer no-ops and the
// alert flag is never set, so nothing is swallowed before the
// credentials exist. The "sent" path is exercised against a throwaway
// fake SMTP server on localhost; no real email is ever sent.
// Run: node --test test/alerts.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');

// A minimal SMTP server that accepts anything and captures DATA.
function fakeSmtp() {
  const messages = [];
  const server = net.createServer(socket => {
    let inData = false;
    let buf = '';
    socket.write('220 fake ESMTP\r\n');
    socket.on('data', chunk => {
      const text = chunk.toString();
      if (inData) {
        buf += text;
        if (buf.includes('\r\n.\r\n')) {
          inData = false;
          messages.push(buf);
          socket.write('250 OK\r\n');
        }
        return;
      }
      for (const line of text.split('\r\n').filter(Boolean)) {
        const cmd = line.split(' ')[0].toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') socket.write('250-fake greets\r\n250 AUTH PLAIN\r\n');
        else if (cmd === 'AUTH') socket.write('235 Authentication successful\r\n');
        else if (cmd === 'DATA') { inData = true; buf = ''; socket.write('354 End data with <CR><LF>.<CR><LF>\r\n'); }
        else if (cmd === 'QUIT') { socket.write('221 Bye\r\n'); socket.end(); }
        else socket.write('250 OK\r\n');
      }
    });
    socket.on('error', () => {});
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({ server, messages, port: server.address().port }));
  });
}

function fakeStore(product) {
  const docs = { products: [product] };
  return {
    docs,
    async list(coll) { return [...(docs[coll] || [])]; },
    async update(coll, id, doc) {
      const i = docs[coll].findIndex(d => d.id === Number(id));
      if (i < 0) return null;
      docs[coll][i] = { ...doc, id: Number(id) };
      return docs[coll][i];
    },
    async getMeta(key) { return key === 'shop' ? { name: 'Mystic Goat Farms Soap Co.' } : null; },
  };
}

test('mailer is a no-op without SMTP env vars, and the alert flag is not set', async () => {
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  const mailer = require('../src/mailer');
  const { checkProductStockAlert } = require('../src/alerts');
  assert.equal(mailer.smtpConfig(), null);
  assert.equal(mailer.alertRecipient(), 'Mgsoapco@gmail.com'); // the default recipient
  const sent = await mailer.sendMail({ to: 'x@example.com', subject: 'hi', text: 'hello' });
  assert.equal(sent, false);
  const product = { id: 1, title: 'Honey Hush', stock_on_hand: 4, reorder_point: 5, shop_id: 1 };
  const store = fakeStore(product);
  const out = await checkProductStockAlert(store, product);
  assert.equal(out.low_alert_sent, undefined); // not sent → flag stays clear
  assert.equal(store.docs.products[0].low_alert_sent, undefined);
});

test('one email per crossing: sends below the point, silent while low, re-arms after restock', async () => {
  const { server, messages, port } = await fakeSmtp();
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(port);
  process.env.SMTP_USER = 'alerts@example.com';
  process.env.SMTP_PASS = 'not-a-real-password';
  process.env.MAIL_FROM = 'alerts@example.com';
  try {
    const { checkProductStockAlert } = require('../src/alerts');
    const product = { id: 1, title: 'Honey Hush', stock_on_hand: 6, reorder_point: 5, shop_id: 1 };
    const store = fakeStore(product);
    const current = () => store.docs.products[0];

    // At/above the point: no email.
    await checkProductStockAlert(store, current());
    assert.equal(messages.length, 0);

    // Drop under the point: exactly one email with the facts in it.
    await store.update('products', 1, { ...current(), stock_on_hand: 4 });
    await checkProductStockAlert(store, current());
    assert.equal(messages.length, 1);
    assert.match(messages[0], /Honey Hush/);
    assert.match(messages[0], /Stock on hand: 4/);
    assert.match(messages[0], /Reorder point: 5/);
    assert.equal(current().low_alert_sent, true);

    // Still low, another save: no second email.
    await store.update('products', 1, { ...current(), stock_on_hand: 3 });
    await checkProductStockAlert(store, current());
    assert.equal(messages.length, 1);

    // Restock above the point: flag clears, no email.
    await store.update('products', 1, { ...current(), stock_on_hand: 12 });
    await checkProductStockAlert(store, current());
    assert.equal(messages.length, 1);
    assert.equal(current().low_alert_sent, false);

    // Drop again: a fresh email goes out.
    await store.update('products', 1, { ...current(), stock_on_hand: 2 });
    await checkProductStockAlert(store, current());
    assert.equal(messages.length, 2);
    assert.equal(current().low_alert_sent, true);
  } finally {
    server.close();
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.MAIL_FROM;
  }
});

test('a product with no reorder point never alerts and never churns', async () => {
  const { checkProductStockAlert } = require('../src/alerts');
  const product = { id: 1, title: 'Old Record', stock_on_hand: 0, shop_id: 1 };
  const store = fakeStore(product);
  const out = await checkProductStockAlert(store, product);
  assert.equal(out, product);
  assert.equal(store.docs.products[0].low_alert_sent, undefined);
});
