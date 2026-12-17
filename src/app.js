// Vendabago — multi-seller build.
//
// Auth: sellers sign up and sign in with their own email + password, and
// each shop only ever sees its own data (see tenancy.js). The original
// APP_PASSWORD still signs into Heather's legacy shop, so she is never
// locked out. When APP_PASSWORD is unset, the app runs open for local dev
// on the legacy shop. Stripe billing is the next phase, not this build.

const path = require('path');
const express = require('express');
const { getStore } = require('./store');
const util = require('./util');
const logic = require('./logic');
const tillie = require('./tillie');
const views = require('./views');
const sourcing = require('./sourcing');
const tenancy = require('./tenancy');
const alerts = require('./alerts');
const icons = require('./icons');

const { money, centsOf, tierPrices, soapCalc, PLATFORMS } = util;

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// Parse "Qty | Title | Price" style line blocks used by several forms.
function parseLines(text, kind) {
  return String(text || '').split('\n').map(s => s.trim()).filter(Boolean).map(line => {
    const parts = line.split('|').map(s => s.trim());
    if (kind === 'order' || kind === 'invoice') {
      return { quantity: parseInt(parts[0], 10) || 1, title: parts[1] || '', variant: null, price_cents: centsOf(parts[2] || '0') };
    }
    if (kind === 'po') {
      return { quantity: parseFloat(parts[0]) || 0, description: parts[1] || '', cost_cents: centsOf(parts[2] || '0'), material_id: null };
    }
    return null;
  }).filter(x => x && (x.title || x.description));
}

async function allData(store) {
  const [shop, pricing, designs, orders, products, materials, recipes, soapRecipes,
    rateCards, invoices, purchaseOrders, platformCosts, lots] = await Promise.all([
    store.getMeta('shop'), store.getMeta('pricing'),
    store.list('designs'), store.list('orders'), store.list('products'),
    store.list('materials'), store.list('recipes'), store.list('soap_recipes'),
    store.list('rate_cards'), store.list('invoices'), store.list('purchase_orders'),
    store.list('platform_costs'), store.list('lots'),
  ]);
  return { shop, pricing, designs, orders, products, materials, recipes, soapRecipes, rateCards, invoices, purchaseOrders, platformCosts, lots };
}

// The one status-change path for orders, used by the single-order form AND
// the bulk status bar so both behave identically. Moving an order into
// shipped/completed drains its products' lots FIFO (oldest first) and stamps
// the allocations on the order. Best-effort by design: a lot problem must
// never block an order update, and products with no lot ship with none.
async function applyOrderStatus(store, order, newStatus) {
  const wasFinal = order.status === 'shipped' || order.status === 'completed';
  const isFinal = newStatus === 'shipped' || newStatus === 'completed';
  order.status = newStatus;
  if (isFinal && !wasFinal && !(order.lot_allocations && order.lot_allocations.length)) {
    try {
      const lots = await store.list('lots');
      const plan = logic.planLotAllocation(lots, order);
      for (const dec of plan.decrements) {
        await store.update('lots', dec.lot.id, { ...dec.lot, units_remaining: dec.new_remaining });
      }
      if (plan.allocations.length) order.lot_allocations = plan.allocations;
    } catch (err) {
      console.error('Lot allocation failed (order update continues):', err);
    }
  }
  await store.update('orders', order.id, order);
  // Low-stock email check for the products this order just shipped
  // (best-effort, like the lot allocation above it).
  if (isFinal && !wasFinal) {
    try {
      const products = await store.list('products');
      const resolver = logic.titleResolver(products);
      const seen = new Set();
      for (const item of order.items || []) {
        const title = resolver.get(item.title);
        if (!title || seen.has(title)) continue;
        seen.add(title);
        const product = products.find(p => p.title === title);
        if (product) await alerts.checkProductStockAlert(store, product);
      }
    } catch (err) {
      console.error('Low-stock alert check failed (order update continues):', err);
    }
  }
  return order;
}

function createApp() {
  const app = express();
  const baseStore = getStore();
  const tenancyReady = tenancy.migrateTenancy(baseStore);

  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const wrap = fn => (req, res) => fn(req, res).catch(err => {
    console.error(err);
    res.status(500).send('<h1>Something went wrong</h1><p>' + util.esc(err.message) + '</p>');
  });

  function setSessionCookie(res, payload) {
    res.setHeader('Set-Cookie', `vb_session=${tenancy.signSession(payload)}; Path=/; HttpOnly; Max-Age=${30 * 24 * 3600}; SameSite=Lax`);
  }

  // --- accounts gate ---
  // Every signed-in request resolves to one shop; handlers use req.store, a
  // facade that only ever exposes that shop's data. Sellers sign in with
  // their own email + password. The original APP_PASSWORD (no email) still
  // signs into Heather's legacy shop, and a pre-accounts cookie still works,
  // so she is never locked out.
  app.use(async (req, res, next) => {
    try {
      await tenancyReady;
    } catch (err) {
      return next(err);
    }
    if (req.path === '/login' || req.path === '/signup' || req.path === '/style.css') return next();
    const cookies = parseCookies(req);
    let shopId = null;
    let legacySession = false;
    const payload = tenancy.verifySession(cookies.vb_session);
    if (payload) {
      shopId = payload.sid;
      legacySession = Boolean(payload.legacy);
    } else if (cookies.vb_session && cookies.vb_session === tenancy.legacyCookieToken()) {
      const legacy = await tenancy.findLegacyShop(baseStore);
      shopId = legacy ? legacy.id : null;
      legacySession = Boolean(shopId);
    }
    if (!shopId && !process.env.APP_PASSWORD) {
      // Local dev with no password configured: run open on the legacy shop.
      const legacy = await tenancy.findLegacyShop(baseStore);
      shopId = legacy ? legacy.id : null;
      legacySession = Boolean(shopId);
    }
    if (!shopId) {
      if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Sign in required' });
      // Signed-out visitors (and Google) get the public front door at /
      // instead of a bare sign-in redirect; signed-in sellers fall through
      // to their dashboard as before.
      if (req.path === '/') return res.send(views.landingPage());
      return res.redirect('/login');
    }
    const shopRecord = await baseStore.get('shops', shopId);
    if (!shopRecord) {
      if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Sign in required' });
      return res.redirect('/login');
    }
    req.shopId = shopId;
    req.shopTier = shopRecord.tier || 'free';
    req.legacySession = legacySession;
    req.store = tenancy.scopedStore(baseStore, shopId);
    return next();
  });

  // Paid-tier features. Free shops are order management only: no recipes,
  // no inventory/MRP or materials, no lots, no reports, no slip designer.
  const PAID_FEATURES = [
    [/^\/inventory(\/|$)/, 'Inventory / MRP'],
    [/^\/lots(\/|$)/, 'Lots'],
    [/^\/labels(\/|$)/, 'Label library'],
    [/^\/sourcing(\/|$)/, 'Sourcing'],
    [/^\/soap(\/|$)/, 'Recipes'],
    [/^\/recipes(\/|$)/, 'Recipes'],
    [/^\/reports(\/|$)/, 'Reports'],
    [/^\/settings\/designs(\/|$)/, 'Packing-slip designer'],
  ];
  app.use(async (req, res, next) => {
    if (!req.shopId || req.shopTier !== 'free') return next();
    const hit = PAID_FEATURES.find(([re]) => re.test(req.path));
    if (!hit) return next();
    if (req.path.startsWith('/api/')) return res.status(403).json({ error: 'That feature is not on the Free plan' });
    try {
      const shop = await req.store.getMeta('shop');
      return res.send(views.upgradePage({ shop, feature: hit[1] }));
    } catch (err) {
      return next(err);
    }
  });
  app.get('/recipes', (req, res) => res.redirect('/soap'));
  app.get('/upgrade', wrap(async (req, res) => {
    const d = await allData(req.store);
    res.send(views.upgradePage({ shop: d.shop, feature: String(req.query.feature || '') }));
  }));

  app.get('/login', (req, res) => res.send(views.loginPage({})));
  app.post('/login', wrap(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (email) {
      const users = await baseStore.list('users');
      const user = users.find(u => u.email === email);
      if (user && tenancy.verifyPassword(password, user.password_hash)) {
        setSessionCookie(res, { uid: user.id, sid: user.shop_id });
        return res.redirect('/');
      }
      return res.send(views.loginPage({ error: 'That email and password did not match. Try again.' }));
    }
    // Legacy owner sign-in: the original shop password, no email.
    if (process.env.APP_PASSWORD && password === process.env.APP_PASSWORD) {
      const legacy = await tenancy.findLegacyShop(baseStore);
      if (legacy) {
        setSessionCookie(res, { legacy: true, sid: legacy.id });
        return res.redirect('/');
      }
    }
    return res.send(views.loginPage({ error: 'That sign-in did not match. Try again.' }));
  }));

  app.get('/signup', (req, res) => res.send(views.signupPage({})));
  app.post('/signup', wrap(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const shopName = String(req.body.shop_name || '').trim();
    const icon = icons.ICON_KEYS.includes(req.body.icon) ? req.body.icon : icons.ICON_KEYS[0];
    const values = { email, shop_name: shopName, icon };
    const fail = error => res.send(views.signupPage({ error, values }));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Please enter a valid email address.');
    if (password.length < 8) return fail('Please choose a password of at least 8 characters.');
    if (!shopName) return fail('Please give your shop a name.');
    const users = await baseStore.list('users');
    if (users.some(u => u.email === email)) return fail('That email already has an account — sign in instead.');
    const shops = await baseStore.list('shops');
    const shop = await baseStore.insert('shops', {
      name: shopName, slug: tenancy.uniqueSlug(shops, shopName), icon,
      owner_email: email, tier: 'free', legacy: false,
      created_at: new Date().toISOString(),
    });
    const user = await baseStore.insert('users', {
      email, password_hash: tenancy.hashPassword(password), shop_id: shop.id,
      created_at: new Date().toISOString(),
    });
    await tenancy.initShopDefaults(baseStore, shop, email);
    setSessionCookie(res, { uid: user.id, sid: shop.id });
    return res.redirect('/');
  }));

  app.post('/logout', (req, res) => {
    res.setHeader('Set-Cookie', 'vb_session=; Path=/; Max-Age=0');
    res.redirect('/login');
  });

  // --- dashboard ---
  app.get('/', wrap(async (req, res) => {
    const d = await allData(req.store);
    const orders = [...d.orders].sort((a, b) => String(b.placed_at).localeCompare(String(a.placed_at)));
    const toPack = orders.filter(o => o.status === 'new' || o.status === 'packing').length;
    const revenue = orders.filter(o => o.status !== 'cancelled').reduce((s, o) => s + (o.total_cents || 0), 0);
    res.send(views.dashboardPage({
      shop: d.shop, orders, materials: d.materials, low: logic.lowStock(d.materials),
      toPack, revenueCents: revenue, designs: d.designs,
    }));
  }));

  // --- orders ---
  app.get('/orders', wrap(async (req, res) => {
    const d = await allData(req.store);
    const filters = { platform: req.query.platform || '', status: req.query.status || '', q: req.query.q || '' };
    let orders = [...d.orders].sort((a, b) => String(b.placed_at).localeCompare(String(a.placed_at)));
    if (filters.platform) orders = orders.filter(o => o.platform === filters.platform);
    if (filters.status) orders = orders.filter(o => o.status === filters.status);
    if (filters.q) {
      const q = filters.q.toLowerCase();
      orders = orders.filter(o =>
        String(o.customer_name || '').toLowerCase().includes(q) ||
        String(o.external_id || '').includes(q) ||
        (o.items || []).some(i => i.title.toLowerCase().includes(q)));
    }
    res.send(views.ordersPage({ shop: d.shop, orders, filters, msg: req.query.msg || '' }));
  }));

  // Bulk status: tick any rows on the orders list and set them all to one
  // status. Goes through applyOrderStatus, the same path as a single-order
  // update, so lot FIFO allocation fires per order exactly the same way.
  app.post('/orders/bulk-status', wrap(async (req, res) => {
    const status = req.body.status || '';
    if (!util.ORDER_STATUSES.includes(status)) return res.redirect('/orders');
    const ids = [].concat(req.body.order_ids || []).map(Number).filter(n => n > 0);
    let updated = 0;
    for (const id of ids) {
      const order = await req.store.get('orders', id);
      if (!order) continue;
      await applyOrderStatus(req.store, order, status);
      updated += 1;
    }
    const label = status.charAt(0).toUpperCase() + status.slice(1);
    const msg = updated
      ? `${updated} order${updated === 1 ? '' : 's'} updated to ${label}`
      : 'No orders were selected';
    res.redirect('/orders?msg=' + encodeURIComponent(msg));
  }));

  app.get('/orders/new', wrap(async (req, res) => {
    const d = await allData(req.store);
    res.send(views.orderFormPage({ shop: d.shop, order: null }));
  }));

  app.post('/orders', wrap(async (req, res) => {
    // Free plan: 15 orders per calendar month. Existing orders stay
    // viewable and editable — only creating/importing more is blocked.
    if (req.shopTier === 'free') {
      const mine = await req.store.list('orders');
      const month = new Date().toISOString().slice(0, 7);
      const thisMonth = mine.filter(o => String(o.placed_at || '').slice(0, 7) === month).length;
      if (thisMonth >= 15) {
        const d = await allData(req.store);
        return res.send(views.upgradePage({
          shop: d.shop, feature: 'More orders',
          message: 'Your Free plan includes 15 orders a month, and this month is full. Upgrade to add more — every order you already have stays right here.',
        }));
      }
    }
    const b = req.body;
    const items = parseLines(b.items_text, 'order');
    const computed = items.reduce((s, i) => s + i.price_cents * i.quantity, 0);
    const order = {
      platform: b.platform || 'other', source: 'manual',
      external_id: b.external_id || '', status: 'new', seen: false,
      customer_name: b.customer_name || '', customer_email: b.customer_email || '',
      ship_name: b.customer_name || '', ship_address: b.ship_address || '',
      ship_city: b.ship_city || '', ship_state: b.ship_state || '',
      ship_zip: b.ship_zip || '', ship_country: b.ship_country || 'United States',
      ship_by: b.ship_by || null, items,
      total_cents: b.total ? centsOf(b.total) : computed,
      currency: 'USD', placed_at: new Date().toISOString(),
      carrier: null, tracking_number: null, notes: '',
    };
    const saved = await req.store.insert('orders', order);
    res.redirect('/orders/' + saved.id);
  }));

  app.get('/orders/:id', wrap(async (req, res) => {
    const d = await allData(req.store);
    const order = await req.store.get('orders', req.params.id);
    if (!order) return res.status(404).send('Order not found');
    let estimates = null;
    const weightOz = req.query.weight_oz || '';
    if (weightOz) estimates = logic.estimateShipping(d.rateCards, Number(weightOz));
    res.send(views.orderDetailPage({ shop: d.shop, order, estimates, weightOz }));
  }));

  app.post('/orders/:id/update', wrap(async (req, res) => {
    const order = await req.store.get('orders', req.params.id);
    if (!order) return res.status(404).send('Order not found');
    order.carrier = req.body.carrier || null;
    order.tracking_number = req.body.tracking_number || null;
    order.notes = req.body.notes || '';
    order.seen = true;
    await applyOrderStatus(req.store, order, req.body.status || order.status);
    res.redirect('/orders/' + order.id);
  }));

  app.get('/orders/:id/slip', wrap(async (req, res) => {
    const d = await allData(req.store);
    const order = await req.store.get('orders', req.params.id);
    if (!order) return res.status(404).send('Order not found');
    const design = d.designs.find(x => x.is_default) || d.designs[0] || null;
    res.send(views.slipPage({ shop: d.shop, order, design }));
  }));

  app.post('/orders/:id/invoice', wrap(async (req, res) => {
    const order = await req.store.get('orders', req.params.id);
    if (!order) return res.status(404).send('Order not found');
    const invoice = {
      customer_name: order.customer_name || order.ship_name || '',
      customer_email: order.customer_email || '',
      due_date: null, notes: `From order #${order.external_id || order.id} (${util.platformLabel(order.platform)})`,
      status: 'draft', created_at: new Date().toISOString(),
      items: (order.items || []).map(i => ({ quantity: i.quantity, title: i.title, price_cents: i.price_cents })),
    };
    const saved = await req.store.insert('invoices', invoice);
    res.redirect('/invoices/' + saved.id + '/print');
  }));

  // --- products ---
  app.get('/products', wrap(async (req, res) => {
    const d = await allData(req.store);
    const inOrders = new Set();
    for (const o of d.orders) for (const i of o.items || []) inOrders.add(i.title);
    const known = new Set();
    for (const p of d.products) {
      known.add(p.title);
      for (const a of p.aliases || []) known.add(a);
    }
    const uncostedTitles = [...inOrders].filter(t => !known.has(t)).sort();
    const costInfo = {};
    for (const p of d.products) costInfo[p.id] = logic.derivedProductCost(p, d.recipes, d.materials);
    const edit = req.query.edit ? d.products.find(p => p.id === Number(req.query.edit)) : null;
    const addTitle = !edit && req.query.add ? String(req.query.add) : '';
    res.send(views.productsPage({ shop: d.shop, products: d.products, uncostedTitles, edit, addTitle, costInfo, lowProducts: logic.lowProducts(d.products) }));
  }));

  app.post('/products', wrap(async (req, res) => {
    const d = await allData(req.store);
    const b = req.body;
    const retail = centsOf(b.retail || '0');
    const auto = tierPrices(retail, d.pricing);
    const doc = {
      title: (b.title || '').trim(),
      cost_cents: b.cost === '' || b.cost === undefined ? null : centsOf(b.cost),
      retail_cents: retail,
      friends_cents: b.friends ? centsOf(b.friends) : auto.friends,
      wholesale_cents: b.wholesale ? centsOf(b.wholesale) : auto.wholesale,
      tier1_cents: b.tier1 ? centsOf(b.tier1) : auto.tier1,
      tier2_cents: b.tier2 ? centsOf(b.tier2) : auto.tier2,
      tier3_cents: b.tier3 ? centsOf(b.tier3) : auto.tier3,
      weight_oz: b.weight_oz === '' ? null : Number(b.weight_oz),
      stock_on_hand: Number(b.stock_on_hand || 0),
      reorder_point: b.reorder_point === '' || b.reorder_point === undefined ? 5 : Number(b.reorder_point),
    };
    let saved = null;
    if (b.id) {
      const existing = await req.store.get('products', b.id);
      if (existing) saved = await req.store.update('products', existing.id, { ...existing, ...doc });
    } else {
      const existing = d.products.find(p => p.title === doc.title);
      if (existing) saved = await req.store.update('products', existing.id, { ...existing, ...doc });
      else saved = await req.store.insert('products', doc);
    }
    // A hand save can move a product across its reorder point either way.
    if (saved) await alerts.checkProductStockAlert(req.store, saved);
    res.redirect('/products');
  }));

  app.post('/products/:id/delete', wrap(async (req, res) => {
    await req.store.remove('products', req.params.id);
    res.redirect('/products');
  }));

  // --- pricing calculator + New Year ---
  app.get('/pricing', wrap(async (req, res) => {
    const d = await allData(req.store);
    res.send(views.pricingPage({ shop: d.shop, settings: d.pricing, products: d.products }));
  }));

  app.post('/pricing/apply-new-year', wrap(async (req, res) => {
    if (req.body.confirm !== 'yes') return res.redirect('/pricing');
    const d = await allData(req.store);
    const pct = Number(d.pricing.new_year_increase_pct || 30);
    for (const p of d.products) {
      const retail = Math.round(Number(p.retail_cents || 0) * (1 + pct / 100));
      const auto = tierPrices(retail, d.pricing);
      await req.store.update('products', p.id, {
        ...p, retail_cents: retail,
        friends_cents: auto.friends, wholesale_cents: auto.wholesale,
        tier1_cents: auto.tier1, tier2_cents: auto.tier2, tier3_cents: auto.tier3,
        weight_oz: d.pricing.new_bar_oz ?? p.weight_oz,
      });
    }
    res.redirect('/pricing');
  }));

  // --- inventory / MRP ---
  async function inventoryRender(req, res, extra = {}) {
    const d = await allData(req.store);
    res.send(views.inventoryPage({
      shop: d.shop, materials: d.materials, products: d.products, recipes: d.recipes,
      demand: logic.openDemand(d.orders), low: logic.lowStock(d.materials),
      planResult: extra.planResult || null, planError: extra.planError || null,
    }));
  }
  app.get('/inventory', wrap(async (req, res) => inventoryRender(req, res)));

  app.post('/inventory/materials', wrap(async (req, res) => {
    const b = req.body;
    const doc = {
      name: (b.name || '').trim(), unit: b.unit || 'oz',
      stock_on_hand: Number(b.stock_on_hand || 0), reorder_point: Number(b.reorder_point || 0),
      cost_per_unit_cents: b.cost === '' || b.cost === undefined ? null : centsOf(b.cost),
      lot_number: (b.lot_number || '').trim() || null,
      notes: b.notes || '',
    };
    if (b.id) {
      const existing = await req.store.get('materials', b.id);
      if (existing) await req.store.update('materials', existing.id, { ...existing, ...doc });
    } else await req.store.insert('materials', doc);
    res.redirect('/inventory');
  }));

  app.post('/inventory/materials/:id/adjust', wrap(async (req, res) => {
    const m = await req.store.get('materials', req.params.id);
    if (m) {
      m.stock_on_hand = Number(m.stock_on_hand || 0) + Number(req.body.delta || 0);
      await req.store.update('materials', m.id, m);
    }
    res.redirect('/inventory');
  }));

  app.post('/inventory/materials/:id/delete', wrap(async (req, res) => {
    const id = Number(req.params.id);
    await req.store.remove('materials', id);
    const recipes = await req.store.list('recipes');
    for (const r of recipes) {
      const lines = (r.lines || []).filter(l => l.material_id !== id);
      if (lines.length !== (r.lines || []).length) await req.store.update('recipes', r.id, { ...r, lines });
    }
    res.redirect('/inventory');
  }));

  app.post('/inventory/recipes', wrap(async (req, res) => {
    const d = await allData(req.store);
    const byName = new Map(d.materials.map(m => [m.name.toLowerCase(), m]));
    const lines = [];
    for (const raw of String(req.body.lines_text || '').split('\n')) {
      const parts = raw.split('|').map(s => s.trim());
      if (parts.length < 2) continue;
      const m = byName.get((parts[0] || '').toLowerCase());
      if (!m) continue;
      lines.push({ material_id: m.id, amount: Number(parts[1]) || 0 });
    }
    const title = (req.body.product_title || '').trim();
    const existing = d.recipes.find(r => r.product_title === title);
    if (existing) await req.store.update('recipes', existing.id, { ...existing, lines });
    else await req.store.insert('recipes', { product_title: title, lines });
    res.redirect('/inventory');
  }));

  app.post('/inventory/plan', wrap(async (req, res) => {
    const d = await allData(req.store);
    const lines = String(req.body.plan_text || '').split('\n').map(s => s.trim()).filter(Boolean).map(line => {
      const parts = line.split('|').map(s => s.trim());
      return { product_title: parts[0] || '', qty: Number(parts[1]) || 0 };
    }).filter(l => l.product_title && l.qty > 0);
    const planResult = logic.planRequirements(d, lines);
    return inventoryRender(req, res, { planResult });
  }));

  app.post('/inventory/production', wrap(async (req, res) => {
    const d = await allData(req.store);
    const title = req.body.product_title;
    const units = Number(req.body.units || 0);
    const plan = logic.planProduction(d, title, units);
    if (plan.error) return inventoryRender(req, res, { planError: plan.error });
    for (const ded of plan.deductions) {
      await req.store.update('materials', ded.material.id, { ...ded.material, stock_on_hand: ded.new_stock });
    }
    const product = d.products.find(p => p.title === title);
    if (product) {
      const updated = await req.store.update('products', product.id, { ...product, stock_on_hand: Number(product.stock_on_hand || 0) + units });
      // Fresh stock usually clears a low spell (and re-arms the alert).
      if (updated) await alerts.checkProductStockAlert(req.store, updated);
    }
    // Record the batch as a lot: what went in (with each material's supplier
    // lot number snapshotted now), how many came out, and when it's ready.
    // Best-effort like shipping allocation — a lot hiccup never undoes a run.
    let lotNote = '';
    try {
      const producedAt = util.todayISO();
      const lot = await req.store.insert('lots', {
        lot_code: logic.nextLotCode(d.lots, title, producedAt),
        product_title: title,
        units_produced: units,
        units_remaining: units,
        produced_at: producedAt,
        cure_ready_at: req.body.cure_ready_at || null,
        materials_used: plan.deductions.map(ded => ({
          material_id: ded.material.id,
          name: ded.material.name,
          amount_used: ded.take,
          unit: ded.material.unit,
          material_lot_number: ded.material.lot_number || null,
        })),
        notes: req.body.production_notes || '',
      });
      lotNote = ` Lot ${lot.lot_code} recorded.`;
    } catch (err) {
      console.error('Lot creation failed (production run continues):', err);
    }
    const note = (plan.shortages.length
      ? `Ran ${units} × ${title}. Short on: ${plan.shortages.map(s => `${s.name} (${s.missing} ${s.unit} missing — used what was on hand)`).join(', ')}.`
      : `Ran ${units} × ${title} — all materials covered.`) + lotNote;
    return inventoryRender(req, res, { planError: note });
  }));

  // --- lots ---
  app.get('/lots', wrap(async (req, res) => {
    const d = await allData(req.store);
    const lots = [...d.lots].sort((a, b) =>
      String(b.produced_at || '').localeCompare(String(a.produced_at || '')) || (b.id - a.id));
    res.send(views.lotsPage({ shop: d.shop, lots, today: util.todayISO() }));
  }));

  app.get('/lots/:id', wrap(async (req, res) => {
    const lot = await req.store.get('lots', req.params.id);
    if (!lot) return res.status(404).send('Lot not found');
    const d = await allData(req.store);
    res.send(views.lotDetailPage({ shop: d.shop, lot, today: util.todayISO() }));
  }));

  // --- label library ---
  // Label artwork lives in the store, never on disk (Render's disk is
  // ephemeral): metadata in `labels`, the file bytes (base64) in a separate
  // `label_files` doc so listing pages stay light. Both collections are
  // tenant-scoped, so a shop only ever sees its own labels.
  const LABEL_MAX_BYTES = 10 * 1024 * 1024; // 10 MB per file, stated in the UI
  const LABEL_TYPES = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.webp': 'image/webp', '.pdf': 'application/pdf',
  };

  function readRawBody(req, cap) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', chunk => {
        size += chunk.length;
        if (size > cap) {
          const err = new Error('Upload too large');
          err.code = 'TOO_LARGE';
          req.destroy();
          reject(err);
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  async function renderLabels(req, res, extra = {}) {
    const labels = [...(await req.store.list('labels'))]
      .sort((a, b) => String(b.uploaded_at || '').localeCompare(String(a.uploaded_at || '')) || (b.id - a.id));
    const products = await req.store.list('products');
    const shop = await req.store.getMeta('shop');
    const edit = extra.editId ? labels.find(l => l.id === Number(extra.editId)) || null : null;
    res.send(views.labelsPage({ shop, labels, products, edit, error: extra.error || '' }));
  }

  app.get('/labels', wrap(async (req, res) => {
    await renderLabels(req, res, { editId: req.query.edit });
  }));

  app.post('/labels', wrap(async (req, res) => {
    const contentType = String(req.headers['content-type'] || '');
    if (!contentType.startsWith('multipart/form-data')) return res.redirect('/labels');
    let form;
    try {
      // Multipart overhead rides on top of the file, so the raw cap is
      // the file cap plus room for the form fields and boundaries.
      const raw = await readRawBody(req, LABEL_MAX_BYTES + 1024 * 1024);
      const parsed = new Request('http://vendabago.local/labels', {
        method: 'POST', headers: { 'content-type': contentType }, body: raw,
      });
      form = await parsed.formData();
    } catch (err) {
      if (err.code === 'TOO_LARGE') {
        return renderLabels(req, res, { error: 'That file is over the 10 MB limit — please upload a smaller label file.' });
      }
      throw err;
    }
    const file = form.get('file');
    if (!file || typeof file.arrayBuffer !== 'function' || !file.size) {
      return renderLabels(req, res, { error: 'Choose a label file to upload first.' });
    }
    const originalFilename = String(file.name || 'label');
    const ext = (originalFilename.toLowerCase().match(/\.[a-z0-9]+$/) || [''])[0];
    const mime = LABEL_TYPES[ext];
    if (!mime) {
      return renderLabels(req, res, { error: 'Labels must be PNG, JPG, WebP or PDF files.' });
    }
    if (file.size > LABEL_MAX_BYTES) {
      return renderLabels(req, res, { error: 'That file is over the 10 MB limit — please upload a smaller label file.' });
    }
    let productId = null;
    const productRaw = String(form.get('product_id') || '');
    if (productRaw) {
      const product = await req.store.get('products', productRaw);
      if (product) productId = product.id;
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const fileDoc = await req.store.insert('label_files', {
      data_base64: bytes.toString('base64'), size_bytes: bytes.length,
    });
    await req.store.insert('labels', {
      name: String(form.get('name') || '').trim() || originalFilename,
      note: String(form.get('note') || '').trim(),
      product_id: productId,
      original_filename: originalFilename,
      content_type: mime,
      size_bytes: bytes.length,
      file_doc_id: fileDoc.id,
      uploaded_at: new Date().toISOString(),
    });
    return res.redirect('/labels');
  }));

  app.get('/labels/:id/file', wrap(async (req, res) => {
    const label = await req.store.get('labels', req.params.id);
    if (!label) return res.status(404).send('Label not found');
    const fileDoc = label.file_doc_id ? await req.store.get('label_files', label.file_doc_id) : null;
    if (!fileDoc || !fileDoc.data_base64) return res.status(404).send('Label file not found');
    const buf = Buffer.from(fileDoc.data_base64, 'base64');
    const safeName = String(label.original_filename || 'label').replace(/["\\\r\n]/g, '_');
    res.setHeader('Content-Type', label.content_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${safeName}"`);
    res.setHeader('Content-Length', buf.length);
    return res.send(buf);
  }));

  // First-page preview image for a PDF label (seeded labels carry one, so
  // their tiles show the real artwork; uploaded PDFs have none and keep
  // the placeholder tile).
  app.get('/labels/:id/preview', wrap(async (req, res) => {
    const label = await req.store.get('labels', req.params.id);
    if (!label || !label.preview_file_doc_id) return res.status(404).send('No preview for this label');
    const fileDoc = await req.store.get('label_files', label.preview_file_doc_id);
    if (!fileDoc || !fileDoc.data_base64) return res.status(404).send('No preview for this label');
    const buf = Buffer.from(fileDoc.data_base64, 'base64');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Length', buf.length);
    return res.send(buf);
  }));

  app.post('/labels/:id/update', wrap(async (req, res) => {
    const label = await req.store.get('labels', req.params.id);
    if (!label) return res.status(404).send('Label not found');
    let productId = null;
    if (req.body.product_id) {
      const product = await req.store.get('products', req.body.product_id);
      if (product) productId = product.id;
    }
    await req.store.update('labels', label.id, {
      ...label,
      name: String(req.body.name || '').trim() || label.name,
      note: String(req.body.note || '').trim(),
      product_id: productId,
    });
    return res.redirect('/labels');
  }));

  app.post('/labels/:id/delete', wrap(async (req, res) => {
    const label = await req.store.get('labels', req.params.id);
    if (label) {
      if (label.file_doc_id) await req.store.remove('label_files', label.file_doc_id);
      if (label.preview_file_doc_id) await req.store.remove('label_files', label.preview_file_doc_id);
      await req.store.remove('labels', label.id);
    }
    return res.redirect('/labels');
  }));

  // --- sourcing ---
  // Price comparison across the shop's own trusted US suppliers. Quotes
  // are saved prices (receipts, or prices checked by hand) — Vendabago
  // never goes shopping at random stores, and never outside the US.
  async function renderSourcing(req, res, extra = {}) {
    const shop = await req.store.getMeta('shop');
    const materials = [...(await req.store.list('materials'))]
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const quotes = await req.store.list('sourcing_quotes');
    res.send(views.sourcingPage({
      shop, materials, quotes, error: extra.error || '', today: util.todayISO(),
    }));
  }

  app.get('/sourcing', wrap(async (req, res) => {
    await renderSourcing(req, res);
  }));

  app.post('/sourcing/quotes', wrap(async (req, res) => {
    const b = req.body;
    const material = b.material_id ? await req.store.get('materials', b.material_id) : null;
    if (!material) return renderSourcing(req, res, { error: 'Pick the material this price is for.' });
    const vendor = String(b.vendor || '').trim();
    if (!vendor) return renderSourcing(req, res, { error: 'Name the supplier this price came from.' });
    // US sources only — anything else is not saved.
    const countryRaw = String(b.vendor_country || 'US').trim();
    if (!/^(us|usa|u\.s\.a?\.?|united states)$/i.test(countryRaw)) {
      return renderSourcing(req, res, { error: 'Sourcing only compares US suppliers — that quote was not saved.' });
    }
    const priceCents = b.price === '' || b.price === undefined ? null : centsOf(b.price);
    const size = b.package_size === '' || b.package_size === undefined ? null : Number(b.package_size);
    const unit = String(b.package_unit || material.unit || '').trim();
    const perUnit = sourcing.perUnitCents(
      { price_cents: priceCents, package_size: size, package_unit: unit }, material.unit);
    const url = String(b.url || '').trim();
    await req.store.insert('sourcing_quotes', {
      material_id: material.id,
      vendor,
      vendor_country: 'US',
      // Vendors on Heather's approved store list are trusted by
      // definition; any other vendor is trusted only when she ticks
      // the box (or marks it trusted later).
      trusted: b.trusted === 'yes' || sourcing.isApprovedStore(vendor),
      price_cents: priceCents,
      package_size: size,
      package_unit: unit || null,
      per_unit_cents: perUnit,
      url: /^https?:\/\//i.test(url) ? url : '',
      date_checked: /^\d{4}-\d{2}-\d{2}$/.test(String(b.date_checked || '')) ? String(b.date_checked) : util.todayISO(),
      note: String(b.note || '').trim(),
    });
    return res.redirect('/sourcing');
  }));

  // Marking a vendor trusted flags every quote from that vendor in the
  // shop — trust is about the supplier, not one price.
  app.post('/sourcing/quotes/:id/trust', wrap(async (req, res) => {
    const quote = await req.store.get('sourcing_quotes', req.params.id);
    if (!quote) return res.status(404).send('Quote not found');
    const quotes = await req.store.list('sourcing_quotes');
    const key = String(quote.vendor || '').trim().toLowerCase();
    for (const q of quotes) {
      if (String(q.vendor || '').trim().toLowerCase() === key && !q.trusted) {
        await req.store.update('sourcing_quotes', q.id, { ...q, trusted: true });
      }
    }
    return res.redirect('/sourcing');
  }));

  app.post('/sourcing/quotes/:id/delete', wrap(async (req, res) => {
    await req.store.remove('sourcing_quotes', req.params.id);
    return res.redirect('/sourcing');
  }));

  // --- invoices ---
  app.get('/invoices', wrap(async (req, res) => {
    const d = await allData(req.store);
    if (req.query.edit) {
      const invoice = req.query.edit === 'new' ? null : d.invoices.find(i => i.id === Number(req.query.edit));
      return res.send(views.invoiceFormPage({ shop: d.shop, invoice }));
    }
    const invoices = [...d.invoices].sort((a, b) => b.id - a.id);
    res.send(views.invoicesPage({ shop: d.shop, invoices }));
  }));

  app.post('/invoices', wrap(async (req, res) => {
    const b = req.body;
    const doc = {
      customer_name: b.customer_name || '', customer_email: b.customer_email || '',
      due_date: b.due_date || null, notes: b.notes || '',
      items: parseLines(b.items_text, 'invoice').map(i => ({ quantity: i.quantity, title: i.title, price_cents: i.price_cents })),
    };
    if (b.id) {
      const existing = await req.store.get('invoices', b.id);
      if (existing) await req.store.update('invoices', existing.id, { ...existing, ...doc });
      return res.redirect('/invoices');
    }
    const saved = await req.store.insert('invoices', { ...doc, status: 'draft', created_at: new Date().toISOString() });
    res.redirect('/invoices/' + saved.id + '/print');
  }));

  app.get('/invoices/:id/print', wrap(async (req, res) => {
    const d = await allData(req.store);
    const invoice = await req.store.get('invoices', req.params.id);
    if (!invoice) return res.status(404).send('Invoice not found');
    res.send(views.invoicePrintPage({ shop: d.shop, invoice }));
  }));

  app.post('/invoices/:id/status', wrap(async (req, res) => {
    const invoice = await req.store.get('invoices', req.params.id);
    if (invoice && ['draft', 'sent', 'paid', 'cancelled'].includes(req.body.status)) {
      invoice.status = req.body.status;
      await req.store.update('invoices', invoice.id, invoice);
    }
    res.redirect('/invoices/' + req.params.id + '/print');
  }));

  app.post('/invoices/:id/delete', wrap(async (req, res) => {
    await req.store.remove('invoices', req.params.id);
    res.redirect('/invoices');
  }));

  // --- purchase orders ---
  app.get('/purchase-orders', wrap(async (req, res) => {
    const d = await allData(req.store);
    const pos = [...d.purchaseOrders].sort((a, b) => b.id - a.id);
    const edit = req.query.edit ? d.purchaseOrders.find(p => p.id === Number(req.query.edit)) : null;
    res.send(views.purchaseOrdersPage({ shop: d.shop, purchaseOrders: pos, edit }));
  }));

  async function savePO(storeRef, d, body, itemsOverride) {
    const items = itemsOverride || parseLines(body.items_text, 'po').map(line => {
      const m = d.materials.find(x => x.name.toLowerCase() === line.description.toLowerCase());
      return { ...line, material_id: m ? m.id : null };
    });
    const doc = {
      supplier: body.supplier || '', expected_date: body.expected_date || null,
      notes: body.notes || '', items,
    };
    const newStatus = body.status || 'draft';
    if (body.id) {
      const existing = await storeRef.get('purchase_orders', body.id);
      if (!existing) return null;
      const wasReceived = existing.status === 'received';
      const saved = await storeRef.update('purchase_orders', existing.id, { ...existing, ...doc, status: newStatus });
      if (newStatus === 'received' && !wasReceived) await restock(storeRef, saved);
      return saved;
    }
    const saved = await storeRef.insert('purchase_orders', { ...doc, status: newStatus, created_at: new Date().toISOString() });
    if (newStatus === 'received') await restock(storeRef, saved);
    return saved;
  }

  async function restock(storeRef, po) {
    for (const line of po.items || []) {
      if (!line.material_id) continue;
      const m = await storeRef.get('materials', line.material_id);
      if (m) await storeRef.update('materials', m.id, { ...m, stock_on_hand: Number(m.stock_on_hand || 0) + Number(line.quantity || 0) });
    }
  }

  app.post('/purchase-orders', wrap(async (req, res) => {
    const d = await allData(req.store);
    await savePO(req.store, d, req.body, null);
    res.redirect('/purchase-orders');
  }));

  app.post('/purchase-orders/from-shortages', wrap(async (req, res) => {
    const d = await allData(req.store);
    const ids = [].concat(req.body.material_id || []);
    const items = ids.map(id => {
      const m = d.materials.find(x => x.id === Number(id));
      if (!m) return null;
      return {
        quantity: Number(req.body['qty_' + id] || 0), description: m.name,
        cost_cents: m.cost_per_unit_cents || 0, material_id: m.id,
      };
    }).filter(Boolean);
    await savePO(req.store, d, { supplier: req.body.supplier || '', status: 'draft', notes: 'Created from the MRP order-up list' }, items);
    res.redirect('/purchase-orders');
  }));

  app.post('/purchase-orders/:id/delete', wrap(async (req, res) => {
    await req.store.remove('purchase_orders', req.params.id);
    res.redirect('/purchase-orders');
  }));

  // --- soap library ---
  app.get('/soap', wrap(async (req, res) => {
    const d = await allData(req.store);
    const edit = req.query.edit ? d.soapRecipes.find(r => r.id === Number(req.query.edit)) : null;
    res.send(views.soapPage({ shop: d.shop, recipes: d.soapRecipes, boms: d.recipes, materials: d.materials, edit }));
  }));

  app.post('/soap', wrap(async (req, res) => {
    const b = req.body;
    const oils = String(b.oils_text || '').split('\n').map(s => s.trim()).filter(Boolean).map(line => {
      const parts = line.split('|').map(s => s.trim());
      return { name: parts[0] || '', ounces: Number(parts[1]) || 0, sap_naoh: Number(parts[2]) || 0 };
    }).filter(o => o.name);
    const doc = {
      name: (b.name || '').trim(), method: b.method === 'cold_process' ? 'cold_process' : 'hot_process',
      oils, superfat_pct: Number(b.superfat_pct || 0), water_pct_of_oils: Number(b.water_pct_of_oils || 0),
      fragrance: b.fragrance || '', notes: b.notes || '',
    };
    if (b.id) {
      const existing = await req.store.get('soap_recipes', b.id);
      if (existing) await req.store.update('soap_recipes', existing.id, { ...existing, ...doc });
    } else await req.store.insert('soap_recipes', doc);
    res.redirect('/soap');
  }));

  app.post('/soap/:id/delete', wrap(async (req, res) => {
    await req.store.remove('soap_recipes', req.params.id);
    res.redirect('/soap');
  }));

  // --- reports + platform costs ---
  app.get('/reports', wrap(async (req, res) => {
    const d = await allData(req.store);
    const filters = {
      from: req.query.from || '', to: req.query.to || '',
      platform: req.query.platform || '', state: req.query.state || '', product: req.query.product || '',
    };
    const report = logic.buildReport(d, filters);
    const costs = [...d.platformCosts].sort((a, b) => String(b.month).localeCompare(String(a.month)));
    res.send(views.reportsPage({ shop: d.shop, report, filters, products: d.products, costs, costEdit: null }));
  }));

  app.post('/reports/costs', wrap(async (req, res) => {
    const b = req.body;
    await req.store.insert('platform_costs', {
      month: b.month || '', platform: b.platform || 'other',
      label: b.label || '', amount_cents: centsOf(b.amount || '0'),
    });
    res.redirect('/reports');
  }));

  app.post('/reports/costs/:id/delete', wrap(async (req, res) => {
    await req.store.remove('platform_costs', req.params.id);
    res.redirect('/reports');
  }));

  // --- settings ---
  app.get('/settings', wrap(async (req, res) => {
    const d = await allData(req.store);
    res.send(views.settingsPage({
      shop: d.shop, designs: d.designs, pricing: d.pricing, rateCards: d.rateCards,
      canChangeTier: req.legacySession,
    }));
  }));

  app.post('/settings/shop', wrap(async (req, res) => {
    const shop = await req.store.getMeta('shop');
    await req.store.setMeta('shop', {
      ...shop, name: req.body.name || shop.name,
      icon: icons.ICON_KEYS.includes(req.body.icon) ? req.body.icon : shop.icon,
      from_name: req.body.from_name || '',
      from_email: req.body.from_email || '', from_address: req.body.from_address || '',
      from_zip: req.body.from_zip || '',
    });
    res.redirect('/settings');
  }));

  // Tier changes are owner-only for now (legacy sign-in). No self-serve
  // upgrade flow until Stripe billing lands.
  app.post('/settings/tier', wrap(async (req, res) => {
    if (!req.legacySession) return res.status(403).send('Tier changes are owner-only for now.');
    const tier = String(req.body.tier || '');
    if (!['free', 'starter', 'seller', 'shopkeeper'].includes(tier)) return res.redirect('/settings');
    const shopRecord = await baseStore.get('shops', req.shopId);
    if (shopRecord) await baseStore.update('shops', req.shopId, { ...shopRecord, tier });
    res.redirect('/settings');
  }));

  app.post('/settings/assistant', wrap(async (req, res) => {
    const shop = await req.store.getMeta('shop');
    await req.store.setMeta('shop', { ...shop, assistant_name: (req.body.assistant_name || 'Tillie').trim() || 'Tillie' });
    res.redirect('/settings');
  }));

  app.post('/settings/plan', wrap(async (req, res) => {
    const shop = await req.store.getMeta('shop');
    if (['starter', 'seller', 'shopkeeper'].includes(req.body.plan)) {
      await req.store.setMeta('shop', { ...shop, plan: req.body.plan });
    }
    res.redirect('/settings');
  }));

  app.post('/settings/pricing', wrap(async (req, res) => {
    const b = req.body;
    const pricing = {
      friends_discount_pct: Number(b.friends_discount_pct || 0),
      wholesale_discount_pct: Number(b.wholesale_discount_pct || 0),
      tier1_discount_pct: Number(b.tier1_discount_pct || 0),
      tier2_discount_pct: Number(b.tier2_discount_pct || 0),
      tier3_discount_pct: Number(b.tier3_discount_pct || 0),
      new_year_increase_pct: Number(b.new_year_increase_pct || 0),
      current_bar_oz: b.current_bar_oz === '' ? null : Number(b.current_bar_oz),
      new_bar_oz: b.new_bar_oz === '' ? null : Number(b.new_bar_oz),
    };
    await req.store.setMeta('pricing', pricing);
    if (b.recalc === 'yes') {
      const products = await req.store.list('products');
      for (const p of products) {
        const auto = tierPrices(Number(p.retail_cents || 0), pricing);
        await req.store.update('products', p.id, {
          ...p, friends_cents: auto.friends, wholesale_cents: auto.wholesale,
          tier1_cents: auto.tier1, tier2_cents: auto.tier2, tier3_cents: auto.tier3,
        });
      }
    }
    res.redirect('/settings');
  }));

  app.post('/settings/designs', wrap(async (req, res) => {
    const b = req.body;
    const designs = await req.store.list('designs');
    const doc = {
      name: (b.name || '').trim() || 'Design', accent_color: b.accent_color || '#b45309',
      thank_you: b.thank_you || '', footer: b.footer || '',
      show_prices: b.show_prices === 'yes', show_logo: true,
      is_default: b.is_default === 'yes',
    };
    if (doc.is_default) {
      for (const d of designs) {
        if (d.is_default && String(d.id) !== String(b.id)) await req.store.update('designs', d.id, { ...d, is_default: false });
      }
    }
    if (b.id) {
      const existing = await req.store.get('designs', b.id);
      if (existing) await req.store.update('designs', existing.id, { ...existing, ...doc });
    } else await req.store.insert('designs', doc);
    res.redirect('/settings');
  }));

  app.post('/settings/designs/:id/delete', wrap(async (req, res) => {
    await req.store.remove('designs', req.params.id);
    res.redirect('/settings');
  }));

  app.post('/settings/rate-cards', wrap(async (req, res) => {
    const b = req.body;
    await req.store.insert('rate_cards', {
      carrier: (b.carrier || '').trim(), service: (b.service || '').trim(),
      max_weight_oz: Number(b.max_weight_oz || 0), price_cents: centsOf(b.price || '0'),
    });
    res.redirect('/settings');
  }));

  app.post('/settings/rate-cards/:id/delete', wrap(async (req, res) => {
    await req.store.remove('rate_cards', req.params.id);
    res.redirect('/settings');
  }));

  // --- JSON API (calculator widgets + Tillie) ---
  app.post('/api/pricing/calc', (req, res) => {
    const retail = Math.round(Number(req.body.retail || 0) * 100);
    req.store.getMeta('pricing').then(pricing => {
      const prices = tierPrices(retail, pricing);
      const weight = Number(req.body.weight_oz || 0);
      const out = {};
      for (const [k, v] of Object.entries(prices)) {
        out[k] = { cents: v, per_oz_cents: weight > 0 ? Math.round(v / weight) : null };
      }
      res.json(out);
    }).catch(err => res.status(500).json({ error: err.message }));
  });

  app.post('/api/shipping/estimate', wrap(async (req, res) => {
    const cards = await req.store.list('rate_cards');
    res.json({ estimates: logic.estimateShipping(cards, Number(req.body.weight_oz || 0)) });
  }));

  app.post('/api/soap/calc', (req, res) => {
    const oils = Array.isArray(req.body.oils) ? req.body.oils : [];
    res.json(soapCalc(oils, Number(req.body.superfat_pct || 0), Number(req.body.water_pct_of_oils || 0)));
  });

  app.post('/api/tillie', wrap(async (req, res) => {
    const d = await allData(req.store);
    const answer = tillie.ask(req.body.question || '', {
      orders: d.orders, materials: d.materials, products: d.products, recipes: d.recipes,
      invoices: d.invoices, purchaseOrders: d.purchaseOrders,
      assistantName: d.shop.assistant_name, shopName: d.shop.from_name || d.shop.name,
    });
    res.json({ answer });
  }));

  return app;
}

module.exports = { createApp };
