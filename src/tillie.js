// Tillie — the shop assistant. Rule-based answers from the app's own live
// data (orders, sales, stock, invoices, purchase orders). No external AI
// keys, no network calls: she reads the same numbers the seller sees.

const { money, platformLabel, fmtDate } = require('./util');
const { lowStock, openDemand, effectiveCostCents } = require('./logic');

function inDays(orders, days) {
  const cutoff = Date.now() - days * 24 * 3600 * 1000;
  return orders.filter(o => o.status !== 'cancelled' && new Date(o.placed_at).getTime() >= cutoff);
}

function salesSummary(orders, days, label) {
  const set = inDays(orders, days);
  const total = set.reduce((s, o) => s + (o.total_cents || 0), 0);
  return `${label}: ${set.length} order${set.length === 1 ? '' : 's'}, ${money(total)} in sales.`;
}

function ask(question, data) {
  const q = String(question || '').toLowerCase();
  const { orders, materials, products, invoices, purchaseOrders } = data;
  const name = data.assistantName || 'Tillie';

  if (!q.trim()) return `Hi, I'm ${name}. Ask me about sales, top products, low stock, orders to pack, or unpaid invoices.`;

  if (/(low stock|low on stock|running low|reorder|out of)/.test(q)) {
    const low = lowStock(materials);
    if (!low.length) return 'Nothing is at or below its reorder point right now. Stock looks fine.';
    return 'Low stock: ' + low.map(m => `${m.name} — ${m.stock_on_hand} ${m.unit} on hand (reorder at ${m.reorder_point})`).join('; ') + '.';
  }

  if (/(pack|ship|unshipped|fulfil|fulfill|to do)/.test(q)) {
    const open = orders.filter(o => o.status === 'new' || o.status === 'packing');
    if (!open.length) return 'Nothing waiting to pack — every open order is shipped or done.';
    const demand = openDemand(orders).slice(0, 5)
      .map(d => `${d.units} × ${d.product_title}`).join('; ');
    return `${open.length} order${open.length === 1 ? '' : 's'} still to pack. Most wanted: ${demand}.`;
  }

  if (/(top|best|selling|popular)/.test(q)) {
    const counts = new Map();
    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      for (const i of o.items || []) {
        const e = counts.get(i.title) || { units: 0, revenue: 0 };
        e.units += Number(i.quantity || 1);
        e.revenue += Number(i.price_cents || 0) * Number(i.quantity || 1);
        counts.set(i.title, e);
      }
    }
    const top = [...counts.entries()].sort((a, b) => b[1].revenue - a[1].revenue).slice(0, 5);
    if (!top.length) return 'No sales yet to rank.';
    return 'Top products by revenue: ' + top.map(([t, e], i) => `${i + 1}. ${t} — ${e.units} sold, ${money(e.revenue)}`).join('  ') + '.';
  }

  if (/(channel|platform|etsy|shopify|tiktok|ebay|website|where.*sell|sell.*where)/.test(q)) {
    const byCh = new Map();
    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      byCh.set(o.platform, (byCh.get(o.platform) || 0) + (o.total_cents || 0));
    }
    if (!byCh.size) return 'No channel sales yet.';
    return 'Sales by channel: ' + [...byCh.entries()].sort((a, b) => b[1] - a[1])
      .map(([p, v]) => `${platformLabel(p)} ${money(v)}`).join(', ') + '.';
  }

  if (/(invoice|owed|owing|unpaid)/.test(q)) {
    const open = invoices.filter(i => i.status === 'sent');
    if (!open.length) return 'No sent-but-unpaid invoices right now.';
    const total = open.reduce((s, i) => s + (i.items || []).reduce((a, it) => a + Number(it.price_cents || 0) * Number(it.quantity || 1), 0), 0);
    return `${open.length} unpaid invoice${open.length === 1 ? '' : 's'} out, worth ${money(total)}: ` +
      open.map(i => `${i.customer_name || 'Customer'} (${money((i.items || []).reduce((a, it) => a + Number(it.price_cents || 0) * Number(it.quantity || 1), 0))})`).join(', ') + '.';
  }

  if (/(purchase order|po\b|supplier|on order)/.test(q)) {
    const open = purchaseOrders.filter(p => p.status === 'ordered' || p.status === 'draft');
    if (!open.length) return 'No open purchase orders.';
    return 'Open purchase orders: ' + open.map(p => `${p.supplier || 'Supplier'} — ${p.status}${p.expected_date ? ', expected ' + fmtDate(p.expected_date) : ''}`).join('; ') + '.';
  }

  if (/(today)/.test(q)) return salesSummary(orders, 1, 'In the last 24 hours');
  if (/(week|7 day)/.test(q)) return salesSummary(orders, 7, 'Last 7 days');
  if (/(month|30 day)/.test(q)) return salesSummary(orders, 30, 'Last 30 days');

  if (/(sales|revenue|sold|made|money)/.test(q)) {
    const total = orders.filter(o => o.status !== 'cancelled').reduce((s, o) => s + (o.total_cents || 0), 0);
    return `All time: ${orders.filter(o => o.status !== 'cancelled').length} orders, ${money(total)} in sales. ` +
      salesSummary(orders, 30, 'Last 30 days');
  }

  if (/(thank)/.test(q)) {
    return 'Draft thank-you note: "Thank you so much for your order — everything is handmade in small batches here in Tennessee, and we appreciate you. — ' + (data.shopName || 'the shop') + '"';
  }

  if (/(product|price|cost)/.test(q)) {
    if (!products.length) return 'No product records saved yet — add products under Products & Pricing to track costs and tier prices.';
    const recipes = data.recipes || [];
    return `${products.length} product record${products.length === 1 ? '' : 's'} saved. ` +
      products.slice(0, 5).map(p => {
        const c = effectiveCostCents(p, recipes, materials);
        return `${p.title}: retail ${money(p.retail_cents)}${c != null ? ', cost ' + money(c) : ', no cost saved'}`;
      }).join('; ') + '.';
  }

  return `I can answer from your shop's own numbers: try "sales this month", "what's selling best", "what's low on stock", "how many orders to pack", "sales by channel", or "unpaid invoices".`;
}

module.exports = { ask };
