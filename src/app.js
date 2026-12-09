// Vendabago — standalone single-shop build.
//
// Auth: one shop password from the APP_PASSWORD env var (see README —
// multi-user accounts and Stripe billing are the launch phase, not this
// build). When APP_PASSWORD is unset, the app runs open for local dev.

const crypto = require('crypto');
const path = require('path');
const express = require('express');
const { getStore } = require('./store');
const util = require('./util');
const logic = require('./logic');
const tillie = require('./tillie');
const views = require('./views');

const { money, centsOf, tierPrices, soapCalc, PLATFORMS } = util;

function sessionToken() {
  const secret = process.env.SESSION_SECRET || process.env.APP_PASSWORD || 'vendabago-dev';
  return crypto.createHmac('sha256', secret).update('vendabago-session').digest('hex');
}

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
  return order;
}

function createApp() {
  const app = express();
  const store = getStore();

  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // --- password gate ---
  const passwordSet = Boolean(process.env.APP_PASSWORD);
  app.use((req, res, next) => {
    if (!passwordSet) return next();
    if (req.path === '/login' || req.path === '/style.css') return next();
    if (parseCookies(req).vb_session === sessionToken()) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Sign in required' });
    return res.redirect('/login');
  });
  app.get('/login', (req, res) => res.send(views.loginPage(false)));
  app.post('/login', (req, res) => {
    if (req.body.password === process.env.APP_PASSWORD) {
      res.setHeader('Set-Cookie', `vb_session=${sessionToken()}; Path=/; HttpOnly; Max-Age=${30 * 24 * 3600}; SameSite=Lax`);
      return res.redirect('/');
    }
    return res.send(views.loginPage(true));
  });
  app.post('/logout', (req, res) => {
    res.setHeader('Set-Cookie', 'vb_session=; Path=/; Max-Age=0');
    res.redirect('/login');
  });

  const wrap = fn => (req, res) => fn(req, res).catch(err => {
    console.error(err);
    res.status(500).send('<h1>Something went wrong</h1><p>' + util.esc(err.message) + '</p>');
  });

  // --- dashboard ---
  app.get('/', wrap(async (req, res) => {
    const d = await allData(store);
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
    const d = await allData(store);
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
      const order = await store.get('orders', id);
      if (!order) continue;
      await applyOrderStatus(store, order, status);
      updated += 1;
    }
    const label = status.charAt(0).toUpperCase() + status.slice(1);
    const msg = updated
      ? `${updated} order${updated === 1 ? '' : 's'} updated to ${label}`
      : 'No orders were selected';
    res.redirect('/orders?msg=' + encodeURIComponent(msg));
  }));

  app.get('/orders/new', wrap(async (req, res) => {
    const d = await allData(store);
    res.send(views.orderFormPage({ shop: d.shop, order: null }));
  }));

  app.post('/orders', wrap(async (req, res) => {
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
    const saved = await store.insert('orders', order);
    res.redirect('/orders/' + saved.id);
  }));

  app.get('/orders/:id', wrap(async (req, res) => {
    const d = await allData(store);
    const order = await store.get('orders', req.params.id);
    if (!order) return res.status(404).send('Order not found');
    let estimates = null;
    const weightOz = req.query.weight_oz || '';
    if (weightOz) estimates = logic.estimateShipping(d.rateCards, Number(weightOz));
    res.send(views.orderDetailPage({ shop: d.shop, order, estimates, weightOz }));
  }));

  app.post('/orders/:id/update', wrap(async (req, res) => {
    const order = await store.get('orders', req.params.id);
    if (!order) return res.status(404).send('Order not found');
    order.carrier = req.body.carrier || null;
    order.tracking_number = req.body.tracking_number || null;
    order.notes = req.body.notes || '';
    order.seen = true;
    await applyOrderStatus(store, order, req.body.status || order.status);
    res.redirect('/orders/' + order.id);
  }));

  app.get('/orders/:id/slip', wrap(async (req, res) => {
    const d = await allData(store);
    const order = await store.get('orders', req.params.id);
    if (!order) return res.status(404).send('Order not found');
    const design = d.designs.find(x => x.is_default) || d.designs[0] || null;
    res.send(views.slipPage({ shop: d.shop, order, design }));
  }));

  app.post('/orders/:id/invoice', wrap(async (req, res) => {
    const order = await store.get('orders', req.params.id);
    if (!order) return res.status(404).send('Order not found');
    const invoice = {
      customer_name: order.customer_name || order.ship_name || '',
      customer_email: order.customer_email || '',
      due_date: null, notes: `From order #${order.external_id || order.id} (${util.platformLabel(order.platform)})`,
      status: 'draft', created_at: new Date().toISOString(),
      items: (order.items || []).map(i => ({ quantity: i.quantity, title: i.title, price_cents: i.price_cents })),
    };
    const saved = await store.insert('invoices', invoice);
    res.redirect('/invoices/' + saved.id + '/print');
  }));

  // --- products ---
  app.get('/products', wrap(async (req, res) => {
    const d = await allData(store);
    const inOrders = new Set();
    for (const o of d.orders) for (const i of o.items || []) inOrders.add(i.title);
    const known = new Set(d.products.map(p => p.title));
    const uncostedTitles = [...inOrders].filter(t => !known.has(t)).sort();
    const edit = req.query.edit ? d.products.find(p => p.id === Number(req.query.edit)) : null;
    res.send(views.productsPage({ shop: d.shop, products: d.products, uncostedTitles, edit }));
  }));

  app.post('/products', wrap(async (req, res) => {
    const d = await allData(store);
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
    };
    if (b.id) {
      const existing = await store.get('products', b.id);
      if (existing) await store.update('products', existing.id, { ...existing, ...doc });
    } else {
      const existing = d.products.find(p => p.title === doc.title);
      if (existing) await store.update('products', existing.id, { ...existing, ...doc });
      else await store.insert('products', doc);
    }
    res.redirect('/products');
  }));

  app.post('/products/:id/delete', wrap(async (req, res) => {
    await store.remove('products', req.params.id);
    res.redirect('/products');
  }));

  // --- pricing calculator + New Year ---
  app.get('/pricing', wrap(async (req, res) => {
    const d = await allData(store);
    res.send(views.pricingPage({ shop: d.shop, settings: d.pricing, products: d.products }));
  }));

  app.post('/pricing/apply-new-year', wrap(async (req, res) => {
    if (req.body.confirm !== 'yes') return res.redirect('/pricing');
    const d = await allData(store);
    const pct = Number(d.pricing.new_year_increase_pct || 30);
    for (const p of d.products) {
      const retail = Math.round(Number(p.retail_cents || 0) * (1 + pct / 100));
      const auto = tierPrices(retail, d.pricing);
      await store.update('products', p.id, {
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
    const d = await allData(store);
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
      const existing = await store.get('materials', b.id);
      if (existing) await store.update('materials', existing.id, { ...existing, ...doc });
    } else await store.insert('materials', doc);
    res.redirect('/inventory');
  }));

  app.post('/inventory/materials/:id/adjust', wrap(async (req, res) => {
    const m = await store.get('materials', req.params.id);
    if (m) {
      m.stock_on_hand = Number(m.stock_on_hand || 0) + Number(req.body.delta || 0);
      await store.update('materials', m.id, m);
    }
    res.redirect('/inventory');
  }));

  app.post('/inventory/materials/:id/delete', wrap(async (req, res) => {
    const id = Number(req.params.id);
    await store.remove('materials', id);
    const recipes = await store.list('recipes');
    for (const r of recipes) {
      const lines = (r.lines || []).filter(l => l.material_id !== id);
      if (lines.length !== (r.lines || []).length) await store.update('recipes', r.id, { ...r, lines });
    }
    res.redirect('/inventory');
  }));

  app.post('/inventory/recipes', wrap(async (req, res) => {
    const d = await allData(store);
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
    if (existing) await store.update('recipes', existing.id, { ...existing, lines });
    else await store.insert('recipes', { product_title: title, lines });
    res.redirect('/inventory');
  }));

  app.post('/inventory/plan', wrap(async (req, res) => {
    const d = await allData(store);
    const lines = String(req.body.plan_text || '').split('\n').map(s => s.trim()).filter(Boolean).map(line => {
      const parts = line.split('|').map(s => s.trim());
      return { product_title: parts[0] || '', qty: Number(parts[1]) || 0 };
    }).filter(l => l.product_title && l.qty > 0);
    const planResult = logic.planRequirements(d, lines);
    return inventoryRender(req, res, { planResult });
  }));

  app.post('/inventory/production', wrap(async (req, res) => {
    const d = await allData(store);
    const title = req.body.product_title;
    const units = Number(req.body.units || 0);
    const plan = logic.planProduction(d, title, units);
    if (plan.error) return inventoryRender(req, res, { planError: plan.error });
    for (const ded of plan.deductions) {
      await store.update('materials', ded.material.id, { ...ded.material, stock_on_hand: ded.new_stock });
    }
    const product = d.products.find(p => p.title === title);
    if (product) {
      await store.update('products', product.id, { ...product, stock_on_hand: Number(product.stock_on_hand || 0) + units });
    }
    // Record the batch as a lot: what went in (with each material's supplier
    // lot number snapshotted now), how many came out, and when it's ready.
    // Best-effort like shipping allocation — a lot hiccup never undoes a run.
    let lotNote = '';
    try {
      const producedAt = util.todayISO();
      const lot = await store.insert('lots', {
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
    const d = await allData(store);
    const lots = [...d.lots].sort((a, b) =>
      String(b.produced_at || '').localeCompare(String(a.produced_at || '')) || (b.id - a.id));
    res.send(views.lotsPage({ shop: d.shop, lots, today: util.todayISO() }));
  }));

  app.get('/lots/:id', wrap(async (req, res) => {
    const lot = await store.get('lots', req.params.id);
    if (!lot) return res.status(404).send('Lot not found');
    const d = await allData(store);
    res.send(views.lotDetailPage({ shop: d.shop, lot, today: util.todayISO() }));
  }));

  // --- invoices ---
  app.get('/invoices', wrap(async (req, res) => {
    const d = await allData(store);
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
      const existing = await store.get('invoices', b.id);
      if (existing) await store.update('invoices', existing.id, { ...existing, ...doc });
      return res.redirect('/invoices');
    }
    const saved = await store.insert('invoices', { ...doc, status: 'draft', created_at: new Date().toISOString() });
    res.redirect('/invoices/' + saved.id + '/print');
  }));

  app.get('/invoices/:id/print', wrap(async (req, res) => {
    const d = await allData(store);
    const invoice = await store.get('invoices', req.params.id);
    if (!invoice) return res.status(404).send('Invoice not found');
    res.send(views.invoicePrintPage({ shop: d.shop, invoice }));
  }));

  app.post('/invoices/:id/status', wrap(async (req, res) => {
    const invoice = await store.get('invoices', req.params.id);
    if (invoice && ['draft', 'sent', 'paid', 'cancelled'].includes(req.body.status)) {
      invoice.status = req.body.status;
      await store.update('invoices', invoice.id, invoice);
    }
    res.redirect('/invoices/' + req.params.id + '/print');
  }));

  app.post('/invoices/:id/delete', wrap(async (req, res) => {
    await store.remove('invoices', req.params.id);
    res.redirect('/invoices');
  }));

  // --- purchase orders ---
  app.get('/purchase-orders', wrap(async (req, res) => {
    const d = await allData(store);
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
    const d = await allData(store);
    await savePO(store, d, req.body, null);
    res.redirect('/purchase-orders');
  }));

  app.post('/purchase-orders/from-shortages', wrap(async (req, res) => {
    const d = await allData(store);
    const ids = [].concat(req.body.material_id || []);
    const items = ids.map(id => {
      const m = d.materials.find(x => x.id === Number(id));
      if (!m) return null;
      return {
        quantity: Number(req.body['qty_' + id] || 0), description: m.name,
        cost_cents: m.cost_per_unit_cents || 0, material_id: m.id,
      };
    }).filter(Boolean);
    await savePO(store, d, { supplier: req.body.supplier || '', status: 'draft', notes: 'Created from the MRP order-up list' }, items);
    res.redirect('/purchase-orders');
  }));

  app.post('/purchase-orders/:id/delete', wrap(async (req, res) => {
    await store.remove('purchase_orders', req.params.id);
    res.redirect('/purchase-orders');
  }));

  // --- soap library ---
  app.get('/soap', wrap(async (req, res) => {
    const d = await allData(store);
    const edit = req.query.edit ? d.soapRecipes.find(r => r.id === Number(req.query.edit)) : null;
    res.send(views.soapPage({ shop: d.shop, recipes: d.soapRecipes, edit }));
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
      const existing = await store.get('soap_recipes', b.id);
      if (existing) await store.update('soap_recipes', existing.id, { ...existing, ...doc });
    } else await store.insert('soap_recipes', doc);
    res.redirect('/soap');
  }));

  app.post('/soap/:id/delete', wrap(async (req, res) => {
    await store.remove('soap_recipes', req.params.id);
    res.redirect('/soap');
  }));

  // --- reports + platform costs ---
  app.get('/reports', wrap(async (req, res) => {
    const d = await allData(store);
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
    await store.insert('platform_costs', {
      month: b.month || '', platform: b.platform || 'other',
      label: b.label || '', amount_cents: centsOf(b.amount || '0'),
    });
    res.redirect('/reports');
  }));

  app.post('/reports/costs/:id/delete', wrap(async (req, res) => {
    await store.remove('platform_costs', req.params.id);
    res.redirect('/reports');
  }));

  // --- settings ---
  app.get('/settings', wrap(async (req, res) => {
    const d = await allData(store);
    res.send(views.settingsPage({ shop: d.shop, designs: d.designs, pricing: d.pricing, rateCards: d.rateCards }));
  }));

  app.post('/settings/shop', wrap(async (req, res) => {
    const shop = await store.getMeta('shop');
    await store.setMeta('shop', {
      ...shop, name: req.body.name || shop.name, from_name: req.body.from_name || '',
      from_email: req.body.from_email || '', from_address: req.body.from_address || '',
      from_zip: req.body.from_zip || '',
    });
    res.redirect('/settings');
  }));

  app.post('/settings/assistant', wrap(async (req, res) => {
    const shop = await store.getMeta('shop');
    await store.setMeta('shop', { ...shop, assistant_name: (req.body.assistant_name || 'Tillie').trim() || 'Tillie' });
    res.redirect('/settings');
  }));

  app.post('/settings/plan', wrap(async (req, res) => {
    const shop = await store.getMeta('shop');
    if (['starter', 'seller', 'shopkeeper'].includes(req.body.plan)) {
      await store.setMeta('shop', { ...shop, plan: req.body.plan });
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
    await store.setMeta('pricing', pricing);
    if (b.recalc === 'yes') {
      const products = await store.list('products');
      for (const p of products) {
        const auto = tierPrices(Number(p.retail_cents || 0), pricing);
        await store.update('products', p.id, {
          ...p, friends_cents: auto.friends, wholesale_cents: auto.wholesale,
          tier1_cents: auto.tier1, tier2_cents: auto.tier2, tier3_cents: auto.tier3,
        });
      }
    }
    res.redirect('/settings');
  }));

  app.post('/settings/designs', wrap(async (req, res) => {
    const b = req.body;
    const designs = await store.list('designs');
    const doc = {
      name: (b.name || '').trim() || 'Design', accent_color: b.accent_color || '#b45309',
      thank_you: b.thank_you || '', footer: b.footer || '',
      show_prices: b.show_prices === 'yes', show_logo: true,
      is_default: b.is_default === 'yes',
    };
    if (doc.is_default) {
      for (const d of designs) {
        if (d.is_default && String(d.id) !== String(b.id)) await store.update('designs', d.id, { ...d, is_default: false });
      }
    }
    if (b.id) {
      const existing = await store.get('designs', b.id);
      if (existing) await store.update('designs', existing.id, { ...existing, ...doc });
    } else await store.insert('designs', doc);
    res.redirect('/settings');
  }));

  app.post('/settings/designs/:id/delete', wrap(async (req, res) => {
    await store.remove('designs', req.params.id);
    res.redirect('/settings');
  }));

  app.post('/settings/rate-cards', wrap(async (req, res) => {
    const b = req.body;
    await store.insert('rate_cards', {
      carrier: (b.carrier || '').trim(), service: (b.service || '').trim(),
      max_weight_oz: Number(b.max_weight_oz || 0), price_cents: centsOf(b.price || '0'),
    });
    res.redirect('/settings');
  }));

  app.post('/settings/rate-cards/:id/delete', wrap(async (req, res) => {
    await store.remove('rate_cards', req.params.id);
    res.redirect('/settings');
  }));

  // --- JSON API (calculator widgets + Tillie) ---
  app.post('/api/pricing/calc', (req, res) => {
    const retail = Math.round(Number(req.body.retail || 0) * 100);
    store.getMeta('pricing').then(pricing => {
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
    const cards = await store.list('rate_cards');
    res.json({ estimates: logic.estimateShipping(cards, Number(req.body.weight_oz || 0)) });
  }));

  app.post('/api/soap/calc', (req, res) => {
    const oils = Array.isArray(req.body.oils) ? req.body.oils : [];
    res.json(soapCalc(oils, Number(req.body.superfat_pct || 0), Number(req.body.water_pct_of_oils || 0)));
  });

  app.post('/api/tillie', wrap(async (req, res) => {
    const d = await allData(store);
    const answer = tillie.ask(req.body.question || '', {
      orders: d.orders, materials: d.materials, products: d.products,
      invoices: d.invoices, purchaseOrders: d.purchaseOrders,
      assistantName: d.shop.assistant_name, shopName: d.shop.from_name || d.shop.name,
    });
    res.json({ answer });
  }));

  return app;
}

module.exports = { createApp };
