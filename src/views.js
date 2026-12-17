// Server-rendered pages. 1970s Winnebago styling lives in public/style.css.

const {
  money, esc, PLATFORMS, platformLabel, sourceLabel, ORDER_STATUSES,
  TIERS, fmtDate, fmtDateShort, todayISO, soapCalc,
} = require('./util');
const { lotStatus, namesClearlyMatch } = require('./logic');
const { compareSummary, formatPerUnit, APPROVED_STORES } = require('./sourcing');
const { ICONS, iconSvg } = require('./icons');

// Third element: paid-tier feature (hidden from Free shops, whose plan is
// order management only).
const NAV = [
  ['/', 'Dashboard'],
  ['/orders', 'Orders'],
  ['/products', 'Products & Pricing'],
  ['/pricing', 'Price Calculator'],
  ['/inventory', 'Inventory / MRP', true],
  ['/lots', 'Lots', true],
  ['/labels', 'Labels', true],
  ['/sourcing', 'Sourcing', true],
  ['/invoices', 'Invoices'],
  ['/purchase-orders', 'Purchase Orders'],
  ['/soap', 'Recipes', true],
  ['/reports', 'Reports', true],
  ['/settings', 'Settings'],
];

function iconPickerHtml(selected) {
  return `<div class="icon-grid">${ICONS.map(i => `
    <label class="icon-choice">
      <input type="radio" name="icon" value="${i.key}" ${selected === i.key ? 'checked' : ''}>
      <span class="icon-tile">${i.svg}<span class="icon-name">${esc(i.label)}</span></span>
    </label>`).join('')}</div>`;
}

function layout({ title, active, shop, body }) {
  const free = Boolean(shop && shop.tier === 'free');
  const items = NAV.filter(([, , paid]) => !free || !paid);
  if (free) items.push(['/upgrade', 'Upgrade']);
  const nav = items.map(([href, label]) =>
    `<a href="${href}" class="${active === href ? 'active' : ''}">${label}</a>`).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Vendabago</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Righteous&family=Nunito+Sans:wght@400;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css">
<script>
  (function(){var t=localStorage.getItem('vb-theme');if(t)document.documentElement.dataset.theme=t;})();
  function toggleTheme(){var h=document.documentElement;var next=h.dataset.theme==='dark'?'light':'dark';h.dataset.theme=next;localStorage.setItem('vb-theme',next);}
</script>
</head>
<body>
<div class="tristripe"><div class="s1"></div><div class="s2"></div><div class="s3"></div></div>
<header class="topbar">
  <div class="topbar-inner">
    <a class="logo" href="/">Venda<span class="ago">bago</span></a>
    <span class="shop-badge">${iconSvg(shop && shop.icon ? shop.icon : 'winnebago')}</span>
    <span class="shopname">${esc(shop ? shop.name : '')} — every order in one spot, packed up and rolling</span>
    <span class="spacer"></span>
    <button class="secondary small" type="button" onclick="toggleTheme()">Light / Dark</button>
    <form method="post" action="/logout" style="display:inline;margin:0"><button class="secondary small" type="submit">Sign out</button></form>
  </div>
  <nav class="main">${nav}</nav>
</header>
<main>${body}</main>
<footer class="pagefoot">Vendabago · Handmade in Tennessee · Estimates are estimates — always check the carrier before you promise a price.</footer>
</body>
</html>`;
}

function statusBadge(status) {
  const cls = { new: 'orange', packing: 'gold', shipped: 'green', completed: 'green', cancelled: 'red' }[status] || '';
  return `<span class="badge ${cls}">${esc(status)}</span>`;
}

function dashboardPage({ shop, orders, materials, low, toPack, revenueCents, designs }) {
  const recent = orders.slice(0, 8).map(o => `
    <tr>
      <td><a href="/orders/${o.id}">#${esc(o.external_id || o.id)}</a></td>
      <td>${esc(platformLabel(o.platform))}<br><span class="small muted">${esc(sourceLabel(o.source))}</span></td>
      <td>${esc(o.customer_name || '')}</td>
      <td>${fmtDate(o.placed_at)}</td>
      <td>${statusBadge(o.status)}</td>
      <td class="num">${money(o.total_cents)}</td>
    </tr>`).join('');
  const lowHtml = low.length
    ? `<div class="alert"><strong>Low stock:</strong> ${low.map(m => `${esc(m.name)} (${m.stock_on_hand} ${esc(m.unit)} left, reorder at ${m.reorder_point})`).join(' · ')}</div>`
    : '';
  const body = `
  <h1>Dashboard</h1>
  ${lowHtml}
  <div class="cards">
    <a class="card" href="/orders"><div class="big">${toPack}</div><div class="label">Orders to pack</div></a>
    <a class="card" href="/orders"><div class="big">${orders.length}</div><div class="label">Orders in the hub</div></a>
    <a class="card" href="/reports"><div class="big">${money(revenueCents)}</div><div class="label">Sales in the hub</div></a>
    <a class="card" href="/inventory"><div class="big">${low.length}</div><div class="label">Low-stock materials</div></a>
  </div>
  <div class="panel">
    <h2 style="margin-top:0">Ask ${esc(shop.assistant_name || 'Tillie')}</h2>
    <div class="tillie-log" id="tillie-log"></div>
    <form class="tillie-form" id="tillie-form">
      <input id="tillie-q" placeholder="Try: what's low on stock? · sales this month · orders to pack" autocomplete="off">
      <button type="submit">Ask</button>
    </form>
  </div>
  <h2>Most recent orders</h2>
  <table><tr><th>Order</th><th>Channel</th><th>Customer</th><th>Date</th><th>Status</th><th class="num">Total</th></tr>${recent}</table>
  <script>
    var log=document.getElementById('tillie-log');
    function addMsg(text,cls){var d=document.createElement('div');d.className='msg '+cls;d.textContent=text;log.appendChild(d);log.scrollTop=log.scrollHeight;}
    addMsg('Hi, I\\'m ${esc(shop.assistant_name || 'Tillie')}. I answer from your shop\\'s own numbers — sales, stock, orders to pack, invoices.','bot');
    document.getElementById('tillie-form').addEventListener('submit',function(e){
      e.preventDefault();
      var q=document.getElementById('tillie-q').value.trim(); if(!q) return;
      addMsg(q,'user'); document.getElementById('tillie-q').value='';
      fetch('/api/tillie',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:q})})
        .then(function(r){return r.json();}).then(function(d){addMsg(d.answer,'bot');})
        .catch(function(){addMsg('Sorry — I could not reach the shop numbers just now.','bot');});
    });
  </script>`;
  return layout({ title: 'Dashboard', active: '/', shop, body });
}

function ordersPage({ shop, orders, filters, msg }) {
  const platformOpts = ['<option value="">All channels</option>']
    .concat(PLATFORMS.map(p => `<option value="${p.key}" ${filters.platform === p.key ? 'selected' : ''}>${p.label}</option>`)).join('');
  const statusOpts = ['<option value="">Any status</option>']
    .concat(ORDER_STATUSES.map(s => `<option value="${s}" ${filters.status === s ? 'selected' : ''}>${s}</option>`)).join('');
  const bulkStatusOpts = ORDER_STATUSES.map(s => `<option value="${s}">${s}</option>`).join('');
  const rows = orders.map(o => `
    <tr>
      <td><input type="checkbox" class="order-check" name="order_ids" value="${o.id}"></td>
      <td><a href="/orders/${o.id}">#${esc(o.external_id || o.id)}</a></td>
      <td>${esc(platformLabel(o.platform))}<br><span class="small muted">${esc(sourceLabel(o.source))}</span></td>
      <td>${esc(o.customer_name || '')}<br><span class="small muted">${esc(o.ship_city || '')}${o.ship_state ? ', ' + esc(o.ship_state) : ''}</span></td>
      <td>${(o.items || []).map(i => `${i.quantity} × ${esc(i.title)}`).join('<br>')}</td>
      <td>${fmtDateShort(o.placed_at)}${o.ship_by ? `<br><span class="small muted">Ship by ${esc(o.ship_by)}</span>` : ''}</td>
      <td>${statusBadge(o.status)}</td>
      <td class="num">${money(o.total_cents)}</td>
    </tr>`).join('');
  const body = `
  <h1>Orders</h1>
  ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
  <form class="filters compact" method="get" action="/orders">
    <div><label>Channel</label><select name="platform">${platformOpts}</select></div>
    <div><label>Status</label><select name="status">${statusOpts}</select></div>
    <div><label>Search</label><input name="q" value="${esc(filters.q || '')}" placeholder="Customer, product, order #"></div>
    <div><button type="submit">Filter</button></div>
    <div><a class="btn secondary" href="/orders/new">Add an order by hand</a></div>
  </form>
  <p class="muted small" style="margin:2px 0 6px">${orders.length} order${orders.length === 1 ? '' : 's'} shown.</p>
  <form method="post" action="/orders/bulk-status">
    <div class="bulkbar">
      <label class="bulk-all"><input type="checkbox" id="bulk-all" title="Select all shown"> All</label>
      <span class="small" style="font-weight:700">Bulk status — set ticked orders to</span>
      <select name="status" aria-label="Bulk status">${bulkStatusOpts}</select>
      <button type="submit" id="bulk-apply" disabled>Apply</button>
      <span class="small muted" id="bulk-count">Tick orders below to update them together.</span>
    </div>
    <table class="orders-table"><tr><th></th><th>Order</th><th>Channel</th><th>Customer</th><th>Items</th><th>Date</th><th>Status</th><th class="num">Total</th></tr>${rows || '<tr><td colspan="8">No orders match.</td></tr>'}</table>
  </form>
  <script>
    var checks=[].slice.call(document.querySelectorAll('.order-check'));
    var allBox=document.getElementById('bulk-all');
    var applyBtn=document.getElementById('bulk-apply');
    var countEl=document.getElementById('bulk-count');
    function refreshBulk(){
      var n=checks.filter(function(c){return c.checked;}).length;
      applyBtn.disabled=n===0;
      countEl.textContent=n===0?'Tick orders below to update them together.':(n+' order'+(n===1?'':'s')+' selected');
      if(allBox) allBox.checked=checks.length>0&&n===checks.length;
    }
    checks.forEach(function(c){c.addEventListener('change',refreshBulk);});
    if(allBox) allBox.addEventListener('change',function(){
      checks.forEach(function(c){c.checked=allBox.checked;}); refreshBulk();
    });
    refreshBulk();
  </script>`;
  return layout({ title: 'Orders', active: '/orders', shop, body });
}

function orderFormPage({ shop, order }) {
  const o = order || {};
  const platformOpts = PLATFORMS.map(p => `<option value="${p.key}" ${o.platform === p.key ? 'selected' : ''}>${p.label}</option>`).join('');
  const body = `
  <h1>Add an order by hand</h1>
  <p class="muted">For channels without a feed — TikTok Shop, Lemon8, Vinted, Whatnot, Facebook, Instagram, eBay, or anywhere else.</p>
  <form method="post" action="/orders" class="panel">
    <div class="grid">
      <div><label>Channel</label><select name="platform">${platformOpts}</select></div>
      <div><label>Order number (theirs)</label><input name="external_id"></div>
      <div><label>Customer name</label><input name="customer_name" required></div>
      <div><label>Customer email</label><input name="customer_email"></div>
      <div><label>Total paid ($)</label><input name="total" type="number" step="0.01" min="0" value="0"></div>
      <div><label>Ship-by note</label><input name="ship_by" placeholder="e.g. Dec 20, 2026"></div>
    </div>
    <label>Ship to — street address</label><input name="ship_address">
    <div class="grid">
      <div><label>City</label><input name="ship_city"></div>
      <div><label>State</label><input name="ship_state"></div>
      <div><label>ZIP</label><input name="ship_zip"></div>
      <div><label>Country</label><input name="ship_country" value="United States"></div>
    </div>
    <h3>Items — one per line: Quantity | Product title | Price each ($)</h3>
    <textarea name="items_text" rows="4" placeholder="1 | The GOAT Soap | 8.00"></textarea>
    <p style="margin-top:14px"><button type="submit">Save order</button></p>
  </form>`;
  return layout({ title: 'Add order', active: '/orders', shop, body });
}

function orderDetailPage({ shop, order, estimates, weightOz }) {
  const o = order;
  const items = (o.items || []).map(i => `
    <tr><td>${i.quantity}</td><td>${esc(i.title)}${i.variant ? `<br><span class="small muted">${esc(i.variant)}</span>` : ''}</td>
    <td class="num">${money(i.price_cents)}</td><td class="num">${money(Number(i.price_cents || 0) * Number(i.quantity || 1))}</td></tr>`).join('');
  const statusOpts = ORDER_STATUSES.map(s => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`).join('');
  const estHtml = estimates === null ? '' : `
    <h3>Shipping estimates ${weightOz ? `for ${esc(String(weightOz))} oz packed` : ''}</h3>
    ${estimates.length
      ? `<table><tr><th>Carrier</th><th>Service</th><th>Up to</th><th class="num">Estimate</th></tr>${estimates.map(e => `<tr><td>${esc(e.carrier)}</td><td>${esc(e.service)}</td><td>${e.max_weight_oz} oz</td><td class="num">${money(e.price_cents)}</td></tr>`).join('')}</table><p class="small muted">Estimates from your saved rate cards — not live carrier quotes.</p>`
      : '<p class="muted">No rate card covers that weight yet. Add cards in Settings → Rate cards.</p>'}`;
  const body = `
  <h1>Order #${esc(o.external_id || o.id)} ${statusBadge(o.status)}</h1>
  <p class="muted">${esc(platformLabel(o.platform))} · ${esc(sourceLabel(o.source))} · Placed ${fmtDate(o.placed_at)}${o.ship_by ? ` · Ship by ${esc(o.ship_by)}` : ''}</p>
  <div class="grid">
    <div class="panel">
      <h3 style="margin-top:0">Ship to</h3>
      <p>${esc(o.ship_name || o.customer_name || '')}<br>${esc(o.ship_address || '')}<br>
      ${esc(o.ship_city || '')}${o.ship_state ? ', ' + esc(o.ship_state) : ''} ${esc(o.ship_zip || '')}<br>${esc(o.ship_country || '')}</p>
      ${o.customer_email ? `<p class="small">${esc(o.customer_email)}</p>` : ''}
      <p>
        <a class="btn" href="/orders/${o.id}/slip">Print packing slip</a>
        <form method="post" action="/orders/${o.id}/invoice" style="display:inline"><button class="secondary" type="submit">Create invoice from this order</button></form>
      </p>
    </div>
    <div class="panel">
      <h3 style="margin-top:0">Update</h3>
      <form method="post" action="/orders/${o.id}/update">
        <label>Status</label><select name="status">${statusOpts}</select>
        <label>Carrier</label><input name="carrier" value="${esc(o.carrier || '')}">
        <label>Tracking number</label><input name="tracking_number" value="${esc(o.tracking_number || '')}">
        <label>Notes</label><textarea name="notes" rows="2">${esc(o.notes || '')}</textarea>
        <p><button type="submit">Save</button></p>
      </form>
    </div>
  </div>
  <h2>Items</h2>
  <table><tr><th>Qty</th><th>Item</th><th class="num">Each</th><th class="num">Line total</th></tr>${items}
  <tr><td colspan="3"><strong>Order total</strong></td><td class="num"><strong>${money(o.total_cents)}</strong></td></tr></table>
  ${(o.lot_allocations && o.lot_allocations.length) ? `
  <h2>Lots shipped in this order</h2>
  <table><tr><th>Lot</th><th>Product</th><th class="num">Units</th></tr>
  ${o.lot_allocations.map(a => `<tr><td>${a.lot_id ? `<a href="/lots/${a.lot_id}">${esc(a.lot_code)}</a>` : esc(a.lot_code)}</td><td>${esc(a.product_title)}</td><td class="num">${a.units}</td></tr>`).join('')}</table>
  <p class="small muted">Drawn oldest-lot-first when the order shipped — the traceability trail back to the batch and its materials.</p>` : ''}
  <div class="panel">
    <h3 style="margin-top:0">Shipping estimate</h3>
    <form method="get" action="/orders/${o.id}" class="filters" style="margin:0">
      <div><label>Packed weight (oz)</label><input name="weight_oz" type="number" step="0.1" min="0" value="${esc(weightOz || '')}"></div>
      <div><button type="submit">Estimate</button></div>
    </form>
    ${estHtml}
  </div>`;
  return layout({ title: `Order ${o.external_id || o.id}`, active: '/orders', shop, body });
}

function slipPage({ shop, order, design }) {
  const d = design || {};
  const items = (order.items || []).map(i => `
    <tr><td>${i.quantity}</td><td>${esc(i.title)}${i.variant ? ` — ${esc(i.variant)}` : ''}</td>
    ${d.show_prices !== false ? `<td class="num">${money(Number(i.price_cents || 0) * Number(i.quantity || 1))}</td>` : ''}</tr>`).join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Packing slip — order ${esc(order.external_id || order.id)}</title>
<link href="https://fonts.googleapis.com/css2?family=Righteous&family=Nunito+Sans:wght@400;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css"></head>
<body>
<main>
<p class="no-print"><button onclick="window.print()">Print this slip</button> <a class="btn secondary" href="/orders/${order.id}">Back to order</a></p>
<div class="print-sheet">
  <div class="tristripe"><div class="s1"></div><div class="s2"></div><div class="s3"></div></div>
  <h1 style="text-align:center;color:${esc(d.accent_color || '#b45309')}">Vendabago</h1>
  <p style="text-align:center"><strong>${esc(shop.from_name || shop.name)}</strong>${shop.from_address ? ` · ${esc(shop.from_address)}` : ''}</p>
  <p><strong>Order #${esc(order.external_id || order.id)}</strong> · ${fmtDate(order.placed_at)} · via ${esc(platformLabel(order.platform))}</p>
  <h3>Ship to</h3>
  <p>${esc(order.ship_name || order.customer_name || '')}<br>${esc(order.ship_address || '')}<br>
  ${esc(order.ship_city || '')}${order.ship_state ? ', ' + esc(order.ship_state) : ''} ${esc(order.ship_zip || '')}<br>${esc(order.ship_country || '')}</p>
  <table><tr><th>Qty</th><th>Item</th>${d.show_prices !== false ? '<th class="num">Amount</th>' : ''}</tr>${items}
  ${d.show_prices !== false ? `<tr><td colspan="2"><strong>Total paid</strong></td><td class="num"><strong>${money(order.total_cents)}</strong></td></tr>` : ''}</table>
  <p style="margin-top:22px">${esc(d.thank_you || 'Thank you for your order!')}</p>
  <p class="small" style="color:#777">${esc(d.footer || '')}</p>
</div>
</main></body></html>`;
}

module.exports = { layout, dashboardPage, ordersPage, orderFormPage, orderDetailPage, slipPage, statusBadge };

// ---- Products & pricing ----

function tierCells(p) {
  return TIERS.map(t => `<td class="num">${p[t.key + '_cents'] != null ? money(p[t.key + '_cents']) : '—'}</td>`).join('');
}

function productsPage({ shop, products, uncostedTitles, edit, addTitle, costInfo = {}, lowProducts = [] }) {
  const costCell = p => {
    const info = costInfo[p.id];
    if (info && info.status === 'complete') {
      return `${money(info.cost_cents)}<br><span class="badge green">from recipe</span>`;
    }
    if (info && info.status === 'partial') {
      return `<span class="badge gold">cost incomplete</span><br><span class="small">${money(info.cost_cents)} so far — no price yet for: ${info.missing.map(esc).join(', ')}</span>`;
    }
    return p.cost_cents != null ? money(p.cost_cents) : '<span class="muted">not saved</span>';
  };
  const lowIds = new Set((lowProducts || []).map(p => p.id));
  const rows = products.map(p => `
    <tr ${lowIds.has(p.id) ? 'style="background:rgba(179,64,42,.08)"' : ''}>
      <td>${esc(p.title)}</td>
      <td class="num">${costCell(p)}</td>
      <td class="num">${money(p.retail_cents)}</td>
      ${tierCells(p)}
      <td class="num">${p.weight_oz != null ? p.weight_oz + ' oz' : '—'}</td>
      <td class="num">${p.stock_on_hand ?? 0}</td>
      <td class="num">${p.reorder_point != null ? p.reorder_point : '—'}</td>
      <td><a href="/products?edit=${p.id}">Edit</a>
      <form class="inline" method="post" action="/products/${p.id}/delete" onsubmit="return confirm('Delete this product record?')"><button class="small secondary" type="submit">Delete</button></form></td>
    </tr>`).join('');
  const e = edit || {};
  const val = (k, dflt = '') => (e[k] != null ? e[k] : dflt);
  const dollars = (c) => (c != null ? (Number(c) / 100).toFixed(2) : '');
  const uncosted = uncostedTitles.length ? `
    <div class="notice"><strong>Seen in orders, no product record yet:</strong>
    <ul class="uncosted-list">
      ${uncostedTitles.map(t => `<li><span>${esc(t)}</span><a class="btn small secondary" href="/products?add=${encodeURIComponent(t)}#product-form">Add</a></li>`).join('')}
    </ul>
    <span class="small">Add a record with the exact title to start tracking its cost and profit — “Add” fills the title in for you below.</span></div>` : '';
  const lowAlert = (lowProducts || []).length ? `
    <div class="alert"><strong>Low stock:</strong> ${lowProducts.map(p => `${esc(p.title)} (${p.stock_on_hand ?? 0} left, reorder at ${p.reorder_point})`).join(' · ')}</div>` : '';
  const body = `
  <h1>Products &amp; Pricing</h1>
  ${lowAlert}
  ${uncosted}
  <table><tr><th>Product</th><th class="num">Cost</th><th class="num">Retail</th>${TIERS.map(t => `<th class="num">${t.label}</th>`).join('')}<th class="num">Weight</th><th class="num">Stock</th><th class="num">Reorder at</th><th></th></tr>
  ${rows || '<tr><td colspan="11">No product records yet.</td></tr>'}</table>
  <div class="panel" id="product-form">
    <h2 style="margin-top:0">${edit ? 'Edit product' : 'Add a product'}</h2>
    <form method="post" action="/products">
      <input type="hidden" name="id" value="${val('id')}">
      <label>Title (exact — this is how orders match)</label><input name="title" id="product-title" required value="${esc(edit ? val('title') : (addTitle || ''))}">
      <div class="grid">
        <div><label>Cost / COGS ($)</label><input name="cost" type="number" step="0.01" min="0" value="${dollars(e.cost_cents)}" placeholder="Leave blank if unknown"></div>
        <div><label>Retail / website price ($)</label><input name="retail" type="number" step="0.01" min="0" value="${dollars(e.retail_cents)}"></div>
        <div><label>Weight (oz)</label><input name="weight_oz" type="number" step="0.1" min="0" value="${val('weight_oz')}"></div>
        <div><label>Finished stock on hand</label><input name="stock_on_hand" type="number" step="1" value="${val('stock_on_hand', 0)}"></div>
        <div><label>Reorder point (email alert below this)</label><input name="reorder_point" type="number" step="1" min="0" value="${val('reorder_point', 5)}"></div>
      </div>
      <p class="small muted">If a product has a recipe (under Inventory / MRP), its cost is worked out from the recipe's ingredients and current material prices, and updates itself — a cost typed here is only used for products with no recipe. Leave the tier prices blank and they fill in from your price-break settings (Settings → Pricing). Fill any in to override.</p>
      <div class="grid">
        ${TIERS.map(t => `<div><label>${t.label} ($)</label><input name="${t.key}" type="number" step="0.01" min="0" value="${dollars(e[t.key + '_cents'])}"></div>`).join('')}
      </div>
      <p><button type="submit">${edit ? 'Save changes' : 'Add product'}</button></p>
    </form>
  </div>`;
  return layout({ title: 'Products', active: '/products', shop, body });
}

function pricingPage({ shop, settings, products }) {
  const rows = products.map(p => {
    const bumped = Math.round(Number(p.retail_cents || 0) * (1 + Number(settings.new_year_increase_pct || 30) / 100));
    return `<tr><td>${esc(p.title)}</td><td class="num">${money(p.retail_cents)}</td><td class="num">${money(bumped)}</td>
      <td class="num">${settings.new_bar_oz ? settings.new_bar_oz + ' oz' : '—'}</td></tr>`;
  }).join('');
  const body = `
  <h1>Price Calculator</h1>
  <div class="panel">
    <h2 style="margin-top:0">What does each customer tier pay?</h2>
    <div class="grid">
      <div><label>Retail price ($)</label><input id="calc-retail" type="number" step="0.01" min="0" value="8.00"></div>
      <div><label>Your cost ($)</label><input id="calc-cost" type="number" step="0.01" min="0" value=""></div>
      <div><label>Bar / item weight (oz)</label><input id="calc-weight" type="number" step="0.1" min="0" value=""></div>
    </div>
    <table style="margin-top:14px"><tr><th>Tier</th><th class="num">Discount</th><th class="num">Price</th><th class="num">Profit</th><th class="num">$/oz</th></tr>
    <tbody id="calc-rows"></tbody></table>
    <p class="small muted">Profit shows only when you enter a cost — Vendabago never guesses your costs.</p>
  </div>
  <div class="panel">
    <h2 style="margin-top:0">Price breaks &amp; the New Year plan</h2>
    <p>Current breaks: ${TIERS.map(t => `${t.label} ${settings[t.setting]}% off`).join(' · ')}. Change them in <a href="/settings">Settings</a>.</p>
    <p>Planned New Year increase: <strong>+${settings.new_year_increase_pct}%</strong>${settings.new_bar_oz ? `, new bar weight ${settings.new_bar_oz} oz` : ''}.</p>
    ${products.length ? `<table><tr><th>Product</th><th class="num">Retail now</th><th class="num">After +${settings.new_year_increase_pct}%</th><th class="num">New weight</th></tr>${rows}</table>
    <form method="post" action="/pricing/apply-new-year" onsubmit="return confirm('Apply the New Year increase to every product, including all tier prices? This changes live prices in this app.')">
      <label style="font-weight:400"><input type="checkbox" name="confirm" value="yes" style="width:auto" required> I mean it — apply the increase</label>
      <p><button class="green" type="submit">Apply New Year increase</button></p>
    </form>` : '<p class="muted">No product records yet, so there is nothing to preview. Add products under Products &amp; Pricing.</p>'}
  </div>
  <script>
    var settings=${JSON.stringify(settings)};
    var tiers=[['Retail',0,'retail'],['Friends',settings.friends_discount_pct,'friends'],['Wholesale',settings.wholesale_discount_pct,'wholesale'],['Tier 1',settings.tier1_discount_pct,'tier1'],['Tier 2',settings.tier2_discount_pct,'tier2'],['Tier 3',settings.tier3_discount_pct,'tier3']];
    function fmt(c){return '$'+(c/100).toFixed(2);}
    function recalc(){
      var retail=Math.round(parseFloat(document.getElementById('calc-retail').value||'0')*100);
      var costVal=document.getElementById('calc-cost').value;
      var cost=costVal===''?null:Math.round(parseFloat(costVal)*100);
      var weight=parseFloat(document.getElementById('calc-weight').value||'0');
      document.getElementById('calc-rows').innerHTML=tiers.map(function(t){
        var price=Math.round(retail*(1-t[1]/100));
        var profit=cost===null?'—':fmt(price-cost);
        var perOz=weight>0?'$'+(price/100/weight).toFixed(2):'—';
        return '<tr><td>'+t[0]+'</td><td class="num">'+t[1]+'%</td><td class="num">'+fmt(price)+'</td><td class="num">'+profit+'</td><td class="num">'+perOz+'</td></tr>';
      }).join('');
    }
    ['calc-retail','calc-cost','calc-weight'].forEach(function(id){document.getElementById(id).addEventListener('input',recalc);});
    recalc();
  </script>`;
  return layout({ title: 'Price Calculator', active: '/pricing', shop, body });
}

// ---- Inventory / MRP ----

function inventoryPage({ shop, materials, products, recipes, demand, low, planResult, planError }) {
  const matRows = materials.map(m => `
    <tr ${Number(m.stock_on_hand) <= Number(m.reorder_point) ? 'style="background:rgba(179,64,42,.08)"' : ''}>
      <td>${esc(m.name)}${m.lot_number ? `<br><span class="small muted">Supplier lot ${esc(m.lot_number)}</span>` : ''}${m.notes ? `<br><span class="small muted">${esc(m.notes)}</span>` : ''}</td>
      <td class="num">${m.stock_on_hand} ${esc(m.unit)}</td>
      <td class="num">${m.reorder_point}</td>
      <td class="num">${m.cost_per_unit_cents != null ? money(m.cost_per_unit_cents) + ' / ' + esc(m.unit) : '<span class="badge gold">no cost yet</span>'}</td>
      <td>
        <form class="inline" method="post" action="/inventory/materials/${m.id}/adjust">
          <input name="delta" type="number" step="any" style="width:80px" placeholder="+/-">
          <button class="small secondary" type="submit">Adjust</button>
        </form>
        <a href="/inventory?edit_material=${m.id}">Edit</a>
        <form class="inline" method="post" action="/inventory/materials/${m.id}/delete" onsubmit="return confirm('Delete this material and its recipe lines?')"><button class="small secondary" type="submit">Delete</button></form>
      </td>
    </tr>`).join('');
  const bomRows = products.map(p => {
    const r = recipes.find(x => x.product_title === p.title);
    return `<tr><td>${esc(p.title)}</td><td>${r ? (r.lines || []).map(l => {
      const m = materials.find(x => x.id === l.material_id);
      return `${l.amount} ${m ? esc(m.unit) : ''} ${m ? esc(m.name) : '(deleted material)'}`;
    }).join('<br>') : '<span class="muted">No recipe saved</span>'}</td>
    <td class="num">${p.stock_on_hand ?? 0}</td>
    <td><a href="/inventory?edit_recipe=${encodeURIComponent(p.title)}">Edit recipe</a>
    ${r ? `<form method="post" action="/inventory/production" style="margin-top:6px">
      <input type="hidden" name="product_title" value="${esc(p.title)}">
      <input name="units" type="number" min="1" value="1" style="width:70px" title="Units to make">
      <input name="cure_ready_at" type="date" title="Cure-ready date (optional) — the run is recorded as a lot">
      <input name="production_notes" placeholder="Batch notes (optional)" style="width:150px">
      <button class="small green" type="submit">Run production</button></form>` : ''}</td></tr>`;
  }).join('');
  const demandHtml = demand.length
    ? `<table><tr><th>Product</th><th class="num">Units on open orders</th></tr>${demand.map(d => `<tr><td>${esc(d.product_title)}</td><td class="num">${d.units}</td></tr>`).join('')}</table>`
    : '<p class="muted">No open-order demand.</p>';
  let planHtml = '';
  if (planError) planHtml = `<div class="alert">${esc(planError)}</div>`;
  if (planResult) {
    planHtml = `
    <h3>Requirements</h3>
    ${planResult.missing_recipes.length ? `<div class="notice">No bill of materials saved for: ${planResult.missing_recipes.map(esc).join(', ')} — those products were skipped.</div>` : ''}
    <table><tr><th>Material</th><th class="num">Required</th><th class="num">On hand</th><th class="num">Short</th></tr>
    ${planResult.rows.map(r => `<tr><td>${esc(r.name)}</td><td class="num">${r.required} ${esc(r.unit)}</td><td class="num">${r.on_hand} ${esc(r.unit)}</td><td class="num">${r.shortage > 0 ? '<strong>' + r.shortage + ' ' + esc(r.unit) + '</strong>' : '—'}</td></tr>`).join('')}</table>
    ${planResult.order_up.length ? `<form method="post" action="/purchase-orders/from-shortages" style="margin-top:12px">
      ${planResult.order_up.map(r => `<input type="hidden" name="material_id" value="${r.material_id}"><input type="hidden" name="qty_${r.material_id}" value="${r.shortage}">`).join('')}
      <label>Supplier name</label><input name="supplier" style="max-width:320px">
      <p><button type="submit">Create draft purchase order from the shortages</button></p></form>` : '<p class="muted">Stock covers the plan — nothing to order.</p>'}`;
  }
  const body = `
  <h1>Inventory / MRP</h1>
  ${low.length ? `<div class="alert"><strong>Low stock:</strong> ${low.map(m => `${esc(m.name)} — ${m.stock_on_hand} ${esc(m.unit)} on hand (reorder at ${m.reorder_point})`).join(' · ')}</div>` : ''}
  <h2>Raw materials</h2>
  <table><tr><th>Material</th><th class="num">On hand</th><th class="num">Reorder at</th><th class="num">Cost</th><th></th></tr>${matRows || '<tr><td colspan="5">No materials yet.</td></tr>'}</table>
  <div class="panel" id="material-form"><h3 style="margin-top:0">Add / edit material</h3>
    <form method="post" action="/inventory/materials">
      <input type="hidden" name="id" id="mat-id">
      <div class="grid">
        <div><label>Name</label><input name="name" id="mat-name" required></div>
        <div><label>Unit</label><input name="unit" id="mat-unit" value="oz"></div>
        <div><label>Stock on hand</label><input name="stock_on_hand" id="mat-stock" type="number" step="any" value="0"></div>
        <div><label>Reorder point</label><input name="reorder_point" id="mat-reorder" type="number" step="any" value="0"></div>
        <div><label>Cost per unit ($)</label><input name="cost" id="mat-cost" type="number" step="0.01" min="0"></div>
        <div><label>Supplier lot number (optional)</label><input name="lot_number" id="mat-lot" placeholder="e.g. TAL-2026-01"></div>
        <div><label>Notes (supplier etc.)</label><input name="notes" id="mat-notes"></div>
      </div>
      <p><button type="submit">Save material</button></p>
    </form>
  </div>
  <h2>Finished products &amp; recipes (bill of materials)</h2>
  <table><tr><th>Product</th><th>Uses per unit</th><th class="num">Stock</th><th></th></tr>${bomRows || '<tr><td colspan="4">Add products under Products &amp; Pricing first.</td></tr>'}</table>
  <div class="panel" id="recipe-form"><h3 style="margin-top:0">Set a recipe</h3>
    <form method="post" action="/inventory/recipes">
      <label>Product (exact title)</label>
      <input name="product_title" id="recipe-title" list="product-titles" required>
      <datalist id="product-titles">${products.map(p => `<option value="${esc(p.title)}">`).join('')}</datalist>
      <label>Lines — one per line: Material name | Amount per unit</label>
      <textarea name="lines_text" id="recipe-lines" rows="4" placeholder="Coconut Oil | 0.8"></textarea>
      <p><button type="submit">Save recipe</button></p>
    </form>
  </div>
  <h2>Open-order demand</h2>
  ${demandHtml}
  <div class="panel">
    <h2 style="margin-top:0">Requirements planner</h2>
    <form method="post" action="/inventory/plan">
      <label>Plan — one per line: Product title | Quantity</label>
      <textarea name="plan_text" rows="4" placeholder="The GOAT Soap | 20"></textarea>
      <p><button type="submit">Calculate requirements</button></p>
    </form>
    ${planHtml}
  </div>
  <script>
    var materials=${JSON.stringify(materials)};
    var recipes=${JSON.stringify(recipes)};
    var params=new URLSearchParams(location.search);
    var em=params.get('edit_material');
    if(em){var m=materials.find(function(x){return x.id===Number(em);});
      if(m){document.getElementById('mat-id').value=m.id;document.getElementById('mat-name').value=m.name;
      document.getElementById('mat-unit').value=m.unit;document.getElementById('mat-stock').value=m.stock_on_hand;
      document.getElementById('mat-reorder').value=m.reorder_point;
      document.getElementById('mat-cost').value=m.cost_per_unit_cents!=null?(m.cost_per_unit_cents/100):'';
      document.getElementById('mat-lot').value=m.lot_number||'';
      document.getElementById('mat-notes').value=m.notes||'';
      document.getElementById('material-form').scrollIntoView();}}
    var er=params.get('edit_recipe');
    if(er){document.getElementById('recipe-title').value=er;
      var r=recipes.find(function(x){return x.product_title===er;});
      if(r){document.getElementById('recipe-lines').value=r.lines.map(function(l){
        var mm=materials.find(function(x){return x.id===l.material_id;});
        return (mm?mm.name:'?')+' | '+l.amount;}).join('\\n');}
      document.getElementById('recipe-form').scrollIntoView();}
  </script>`;
  return layout({ title: 'Inventory / MRP', active: '/inventory', shop, body });
}

module.exports.productsPage = productsPage;
module.exports.pricingPage = pricingPage;
module.exports.inventoryPage = inventoryPage;

// ---- Lots ----

function lotStatusBadge(lot, today) {
  const s = lotStatus(lot, today);
  const cls = s === 'Ready' ? 'green' : s === 'Curing' ? 'gold' : 'red';
  return `<span class="badge ${cls}">${s}</span>`;
}

function lotsPage({ shop, lots, today }) {
  const rows = lots.map(l => `
    <tr>
      <td><a href="/lots/${l.id}">${esc(l.lot_code)}</a></td>
      <td>${esc(l.product_title)}</td>
      <td>${fmtDate(l.produced_at)}</td>
      <td>${l.cure_ready_at ? fmtDate(l.cure_ready_at) : '—'}</td>
      <td class="num">${l.units_produced}</td>
      <td class="num">${l.units_remaining}</td>
      <td>${lotStatusBadge(l, today)}</td>
    </tr>`).join('');
  const body = `
  <h1>Lots</h1>
  <p class="muted">Every production run becomes a lot with its own code — print the code on the batch with your lot printer, and Vendabago remembers what went into it and where it shipped. Lots are recorded when you run production in <a href="/inventory">Inventory / MRP</a>.</p>
  <table><tr><th>Lot code</th><th>Product</th><th>Made</th><th>Cure ready</th><th class="num">Made</th><th class="num">Remaining</th><th>Status</th></tr>
  ${rows || '<tr><td colspan="7">No lots yet — run a production batch and its lot will appear here.</td></tr>'}</table>`;
  return layout({ title: 'Lots', active: '/lots', shop, body });
}

function lotDetailPage({ shop, lot, today }) {
  const used = (lot.materials_used || []).map(mu => `
    <tr><td>${esc(mu.name)}</td><td class="num">${mu.amount_used} ${esc(mu.unit || '')}</td>
    <td>${mu.material_lot_number ? esc(mu.material_lot_number) : '<span class="muted">not recorded</span>'}</td></tr>`).join('');
  const body = `
  <h1>Lot ${esc(lot.lot_code)} ${lotStatusBadge(lot, today)}</h1>
  <p class="muted"><a href="/lots">← All lots</a></p>
  <div class="panel">
    <p><strong>Product:</strong> ${esc(lot.product_title)}<br>
    <strong>Made:</strong> ${fmtDate(lot.produced_at)}${lot.cure_ready_at ? `<br><strong>Cure ready:</strong> ${fmtDate(lot.cure_ready_at)}` : ''}<br>
    <strong>Units:</strong> ${lot.units_produced} made · ${lot.units_remaining} remaining</p>
    ${lot.notes ? `<p><strong>Batch notes:</strong> ${esc(lot.notes)}</p>` : ''}
  </div>
  <h2>What went into this lot</h2>
  <table><tr><th>Material</th><th class="num">Amount used</th><th>Supplier lot number</th></tr>
  ${used || '<tr><td colspan="3">No materials recorded for this lot.</td></tr>'}</table>
  <p class="small muted">The traceability chain: this batch, the materials in it, and the supplier lot each material came from. Orders that shipped from this lot carry its code on their order page.</p>`;
  return layout({ title: `Lot ${lot.lot_code}`, active: '/lots', shop, body });
}

module.exports.lotsPage = lotsPage;
module.exports.lotDetailPage = lotDetailPage;

// ---- Label library ----

function labelsPage({ shop, labels, products, edit, error }) {
  const productName = id => {
    const p = (products || []).find(p => p.id === Number(id));
    return p ? p.title : '';
  };
  const productOpts = sel => ['<option value="">No product link</option>']
    .concat((products || []).map(p =>
      `<option value="${p.id}" ${Number(sel) === p.id ? 'selected' : ''}>${esc(p.title)}</option>`)).join('');
  const tiles = (labels || []).map(l => {
    const thumb = l.content_type === 'application/pdf'
      ? (l.preview_file_doc_id
        ? `<img class="pdf-preview" src="/labels/${l.id}/preview" alt="${esc(l.name)}" loading="lazy">`
        : `<span class="label-pdf"><span class="label-pdf-mark">PDF</span><span class="small muted">${esc(l.original_filename || '')}</span></span>`)
      : `<img src="/labels/${l.id}/file" alt="${esc(l.name)}" loading="lazy">`;
    return `
    <div class="label-tile">
      <a class="label-thumb" href="/labels/${l.id}/file" target="_blank" rel="noopener">${thumb}</a>
      <div class="label-meta">
        <div class="label-name">${esc(l.name)}</div>
        ${l.product_id && productName(l.product_id) ? `<div class="small muted">For: ${esc(productName(l.product_id))}</div>` : ''}
        ${l.note ? `<div class="small muted">${esc(l.note)}</div>` : ''}
        <div class="small muted">Added ${fmtDate(l.uploaded_at)}</div>
        <div class="label-actions">
          <a href="/labels/${l.id}/file" target="_blank" rel="noopener">View</a>
          <a href="/labels/${l.id}/file?download=1">Download</a>
          <a href="/labels?edit=${l.id}">Edit</a>
          <form class="inline" method="post" action="/labels/${l.id}/delete" onsubmit="return confirm('Delete this label file?')"><button class="small secondary" type="submit">Delete</button></form>
        </div>
      </div>
    </div>`;
  }).join('');
  const editPanel = edit ? `
  <form method="post" action="/labels/${edit.id}/update" class="panel">
    <h3 style="margin-top:0">Edit label — ${esc(edit.name)}</h3>
    <div class="grid">
      <div><label>Name</label><input name="name" value="${esc(edit.name)}"></div>
      <div><label>Link to a product</label><select name="product_id">${productOpts(edit.product_id)}</select></div>
    </div>
    <label>Note</label><input name="note" value="${esc(edit.note || '')}">
    <p class="small muted">File: ${esc(edit.original_filename || '')} · Added ${fmtDate(edit.uploaded_at)} · <a href="/labels/${edit.id}/file" target="_blank" rel="noopener">View the file</a></p>
    <p><button type="submit">Save changes</button> <a class="btn secondary" href="/labels">Cancel</a></p>
  </form>` : '';
  const body = `
  <h1>Labels</h1>
  <p class="muted">Every label file for your shop in one place — soaps, candles, balms, all of it. Click a tile to see the full file.</p>
  ${error ? `<div class="alert"><strong>Upload didn't go through:</strong> ${esc(error)}</div>` : ''}
  <form method="post" action="/labels" enctype="multipart/form-data" class="panel">
    <h3 style="margin-top:0">Add a label</h3>
    <label>Label file — PNG, JPG, WebP or PDF, up to 10 MB</label>
    <input type="file" name="file" accept=".png,.jpg,.jpeg,.webp,.pdf" required>
    <div class="grid">
      <div><label>Name (optional — the file name is used if you leave this blank)</label><input name="name"></div>
      <div><label>Link to a product (optional)</label><select name="product_id">${productOpts(null)}</select></div>
    </div>
    <label>Note (optional)</label><input name="note" placeholder="e.g. Front label, 2 oz tin, 2026 artwork">
    <p style="margin-top:14px"><button type="submit">Upload label</button></p>
  </form>
  ${editPanel}
  ${labels && labels.length
    ? `<div class="label-grid">${tiles}</div>`
    : '<p class="muted">No labels yet — upload your first one above and it will show up here as a tile.</p>'}`;
  return layout({ title: 'Labels', active: '/labels', shop, body });
}

module.exports.labelsPage = labelsPage;

// ---- Invoices ----

function invoiceTotal(inv) {
  return (inv.items || []).reduce((s, i) => s + Number(i.price_cents || 0) * Number(i.quantity || 1), 0);
}

function invoicesPage({ shop, invoices }) {
  const rows = invoices.map(i => `
    <tr><td><a href="/invoices/${i.id}/print">#${i.id}</a></td><td>${esc(i.customer_name || '')}</td>
    <td>${fmtDate(i.created_at)}${i.due_date ? `<br><span class="small muted">Due ${fmtDate(i.due_date)}</span>` : ''}</td>
    <td><span class="badge ${i.status === 'paid' ? 'green' : i.status === 'sent' ? 'gold' : ''}">${esc(i.status)}</span></td>
    <td class="num">${money(invoiceTotal(i))}</td>
    <td><a href="/invoices/${i.id}/print">View / print</a> · <a href="/invoices?edit=${i.id}">Edit</a>
    <form class="inline" method="post" action="/invoices/${i.id}/delete" onsubmit="return confirm('Delete this invoice?')"><button class="small secondary" type="submit">Delete</button></form></td></tr>`).join('');
  const body = `
  <h1>Invoices</h1>
  <p><a class="btn" href="/invoices?edit=new">Write an invoice by hand</a> <span class="muted small">— or create one from any order's page.</span></p>
  <table><tr><th>#</th><th>Customer</th><th>Dates</th><th>Status</th><th class="num">Total</th><th></th></tr>
  ${rows || '<tr><td colspan="6">No invoices yet.</td></tr>'}</table>`;
  return layout({ title: 'Invoices', active: '/invoices', shop, body });
}

function invoiceFormPage({ shop, invoice }) {
  const i = invoice || { items: [] };
  const lines = (i.items || []).map(it => `${it.quantity} | ${it.title} | ${(Number(it.price_cents || 0) / 100).toFixed(2)}`).join('\n');
  const body = `
  <h1>${invoice && invoice.id ? 'Edit invoice #' + invoice.id : 'New invoice'}</h1>
  <form method="post" action="/invoices" class="panel">
    <input type="hidden" name="id" value="${i.id || ''}">
    <div class="grid">
      <div><label>Customer name</label><input name="customer_name" required value="${esc(i.customer_name || '')}"></div>
      <div><label>Customer email</label><input name="customer_email" value="${esc(i.customer_email || '')}"></div>
      <div><label>Due date</label><input name="due_date" type="date" value="${i.due_date ? String(i.due_date).slice(0, 10) : ''}"></div>
    </div>
    <label>Notes</label><textarea name="notes" rows="2">${esc(i.notes || '')}</textarea>
    <label>Line items — one per line: Quantity | Description | Price each ($)</label>
    <textarea name="items_text" rows="5">${esc(lines)}</textarea>
    <p><button type="submit">Save invoice (as draft)</button></p>
  </form>`;
  return layout({ title: 'Invoice', active: '/invoices', shop, body });
}

function invoicePrintPage({ shop, invoice }) {
  const items = (invoice.items || []).map(it => `
    <tr><td>${it.quantity}</td><td>${esc(it.title)}</td><td class="num">${money(it.price_cents)}</td>
    <td class="num">${money(Number(it.price_cents || 0) * Number(it.quantity || 1))}</td></tr>`).join('');
  const statusForm = ['draft', 'sent', 'paid', 'cancelled'].map(s =>
    `<form class="inline" method="post" action="/invoices/${invoice.id}/status"><input type="hidden" name="status" value="${s}"><button class="small ${invoice.status === s ? '' : 'secondary'}" type="submit">${s}</button></form>`).join(' ');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Invoice #${invoice.id}</title>
<link href="https://fonts.googleapis.com/css2?family=Righteous&family=Nunito+Sans:wght@400;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css"></head>
<body><main>
<p class="no-print">${statusForm} <button onclick="window.print()">Print</button> <a class="btn secondary" href="/invoices">Back</a></p>
<div class="print-sheet">
  <div class="tristripe"><div class="s1"></div><div class="s2"></div><div class="s3"></div></div>
  <h1>Invoice #${invoice.id}</h1>
  <p><strong>${esc(shop.from_name || shop.name)}</strong>${shop.from_address ? ` · ${esc(shop.from_address)}` : ''}${shop.from_email ? ` · ${esc(shop.from_email)}` : ''}</p>
  <p>Bill to: <strong>${esc(invoice.customer_name || '')}</strong>${invoice.customer_email ? ` · ${esc(invoice.customer_email)}` : ''}<br>
  Issued ${fmtDate(invoice.created_at)}${invoice.due_date ? ` · Due ${fmtDate(invoice.due_date)}` : ''} · Status: ${esc(invoice.status)}</p>
  <table><tr><th>Qty</th><th>Description</th><th class="num">Each</th><th class="num">Amount</th></tr>${items}
  <tr><td colspan="3"><strong>Total due</strong></td><td class="num"><strong>${money(invoiceTotal(invoice))}</strong></td></tr></table>
  ${invoice.notes ? `<p>${esc(invoice.notes)}</p>` : ''}
</div>
</main></body></html>`;
}

// ---- Purchase orders ----

function poTotal(po) {
  return (po.items || []).reduce((s, i) => s + Number(i.cost_cents || 0) * Number(i.quantity || 0), 0);
}

function purchaseOrdersPage({ shop, purchaseOrders, edit }) {
  const rows = purchaseOrders.map(p => `
    <tr><td>#${p.id}</td><td>${esc(p.supplier || '')}</td><td>${fmtDate(p.created_at)}${p.expected_date ? `<br><span class="small muted">Expected ${fmtDate(p.expected_date)}</span>` : ''}</td>
    <td>${(p.items || []).map(i => `${i.quantity} × ${esc(i.description)}`).join('<br>')}</td>
    <td><span class="badge ${p.status === 'received' ? 'green' : p.status === 'ordered' ? 'gold' : ''}">${esc(p.status)}</span></td>
    <td class="num">${money(poTotal(p))}</td>
    <td><a href="/purchase-orders?edit=${p.id}">Edit</a>
    <form class="inline" method="post" action="/purchase-orders/${p.id}/delete" onsubmit="return confirm('Delete this purchase order?')"><button class="small secondary" type="submit">Delete</button></form></td></tr>`).join('');
  const e = edit || {};
  const lines = (e.items || []).map(it => `${it.quantity} | ${it.description} | ${(Number(it.cost_cents || 0) / 100).toFixed(2)}`).join('\n');
  const body = `
  <h1>Purchase Orders</h1>
  <p class="muted">Marking a PO <strong>received</strong> adds its lines that name a known material back into stock. Create one from MRP shortages in <a href="/inventory">Inventory / MRP</a>, or by hand below.</p>
  <table><tr><th>#</th><th>Supplier</th><th>Dates</th><th>Lines</th><th>Status</th><th class="num">Total</th><th></th></tr>
  ${rows || '<tr><td colspan="7">No purchase orders yet.</td></tr>'}</table>
  <div class="panel">
    <h2 style="margin-top:0">${edit ? 'Edit purchase order #' + edit.id : 'New purchase order'}</h2>
    <form method="post" action="/purchase-orders">
      <input type="hidden" name="id" value="${e.id || ''}">
      <div class="grid">
        <div><label>Supplier</label><input name="supplier" required value="${esc(e.supplier || '')}"></div>
        <div><label>Expected date</label><input name="expected_date" type="date" value="${e.expected_date ? String(e.expected_date).slice(0, 10) : ''}"></div>
        <div><label>Status</label><select name="status">${['draft', 'ordered', 'received', 'cancelled'].map(s => `<option value="${s}" ${e.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      </div>
      <label>Notes</label><textarea name="notes" rows="2">${esc(e.notes || '')}</textarea>
      <label>Lines — one per line: Quantity | Description (use the exact material name to restock it) | Cost each ($)</label>
      <textarea name="items_text" rows="5">${esc(lines)}</textarea>
      <p><button type="submit">Save purchase order</button></p>
    </form>
  </div>`;
  return layout({ title: 'Purchase Orders', active: '/purchase-orders', shop, body });
}

// ---- Recipes: soap library + bills of materials ----
//
// One home for recipes. Soap recipes are grouped by kind — master bases
// first, then hot process, cold process, and everything else — and the
// per-product bills of materials sit underneath, cross-linked to a soap
// recipe where the names clearly belong together. Grouping uses only what
// is stored: the recipe's name (master bases and dish soap say so) and its
// method field. Nothing is reclassified on a guess.

function recipeGroup(r) {
  const name = String(r.name || '').toLowerCase();
  if (/master|base|big lather/.test(name)) return 'master';
  if (/dish/.test(name)) return 'other';
  if (r.method === 'hot_process') return 'hot';
  if (r.method === 'cold_process') return 'cold';
  return 'other';
}

const RECIPE_GROUPS = [
  ['master', 'Master Bases', 'The bases your bars are built on.'],
  ['hot', 'Hot Process', 'Cooked in the pot.'],
  ['cold', 'Cold Process', 'Poured, then cured the slow way.'],
  ['other', 'Other', 'Not a bar-soap batch — dish soap and the like.'],
];

function nameKey(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }
function anchorKey(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }

// A bill of materials belongs to a soap recipe when the names clearly
// match (the shared rule in logic.js). Anything weaker stays unlinked.
function bomRecipeMatch(bom, recipes) {
  return recipes.find(r => namesClearlyMatch(r.name, bom.product_title)) || null;
}

function soapPage({ shop, recipes, boms = [], materials = [], edit }) {
  const sorted = [...recipes].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const bomForRecipe = new Map();
  for (const bom of boms) {
    const match = bomRecipeMatch(bom, sorted);
    if (match && !bomForRecipe.has(match.id)) bomForRecipe.set(match.id, bom);
  }
  const recipeCard = r => {
    const calc = soapCalc(r.oils || [], r.superfat_pct, r.water_pct_of_oils);
    const total = calc.total_oils_oz;
    const badges = [
      r.method === 'hot_process' ? '<span class="badge orange">Hot process</span>'
        : r.method === 'cold_process' ? '<span class="badge green">Cold process</span>' : '',
      recipeGroup(r) === 'master' ? '<span class="badge gold">Master base</span>' : '',
      /template/i.test(r.name || '') ? '<span class="badge gold">Starter template</span>' : '',
    ].filter(Boolean).join(' ');
    const bom = bomForRecipe.get(r.id);
    return `
    <div class="recipe-card" id="recipe-${r.id}">
      <h3>${esc(r.name)}</h3>
      ${badges ? `<div class="recipe-badges">${badges}</div>` : ''}
      <div class="recipe-stats">
        <span>Oils <strong>${total} oz</strong></span>
        <span>NaOH <strong>${calc.lye_naoh_oz} oz</strong></span>
        <span>Water <strong>${calc.water_oz} oz</strong></span>
        <span>Superfat <strong>${r.superfat_pct}%</strong></span>
        <span>Water <strong>${r.water_pct_of_oils}%</strong> of oils</span>
        ${r.fragrance ? `<span>Fragrance <strong>${esc(r.fragrance)}</strong></span>` : ''}
      </div>
      <ul class="oil-list">
        ${(r.oils || []).map(o => `<li><span>${esc(o.name)}</span><span class="oz">${o.ounces} oz${total ? ` · ${Math.round(Number(o.ounces || 0) / total * 100)}%` : ''}</span></li>`).join('')}
      </ul>
      ${r.notes ? `<p class="recipe-notes">${esc(r.notes)}</p>` : ''}
      <div class="recipe-actions">
        ${bom ? `<a href="#bom-${anchorKey(bom.product_title)}">Per-unit recipe for ${esc(bom.product_title)} ↓</a>` : ''}
        <a href="/soap?edit=${r.id}">Edit</a>
        <form class="inline" method="post" action="/soap/${r.id}/delete" onsubmit="return confirm('Delete this recipe?')"><button class="small secondary" type="submit">Delete</button></form>
      </div>
    </div>`;
  };
  const sections = RECIPE_GROUPS.map(([key, label, sub]) => {
    const inGroup = sorted.filter(r => recipeGroup(r) === key);
    if (!inGroup.length) return '';
    return `
  <section class="recipe-section">
    <h2>${label} <span class="muted small">(${inGroup.length})</span></h2>
    <p class="section-sub">${sub}</p>
    <div class="recipe-grid">${inGroup.map(recipeCard).join('')}</div>
  </section>`;
  }).join('');
  const bomCards = [...boms]
    .sort((a, b) => String(a.product_title).localeCompare(String(b.product_title)))
    .map(bom => {
      const match = bomRecipeMatch(bom, sorted);
      return `
    <div class="recipe-card" id="bom-${anchorKey(bom.product_title)}">
      <h3>${esc(bom.product_title)}</h3>
      <p class="section-sub" style="margin:0">Uses per unit made</p>
      <ul class="oil-list">
        ${(bom.lines || []).map(l => {
          const m = materials.find(x => x.id === l.material_id);
          return `<li><span>${m ? esc(m.name) : '(deleted material)'}</span><span class="oz">${l.amount}${m ? ' ' + esc(m.unit) : ''}</span></li>`;
        }).join('') || '<li><span class="muted">No lines saved</span></li>'}
      </ul>
      ${bom.notes ? `<p class="recipe-notes">${esc(bom.notes)}</p>` : ''}
      <div class="recipe-actions">
        ${match ? `<a href="#recipe-${match.id}">Full batch recipe: ${esc(match.name)} ↑</a>` : ''}
        <a href="/inventory?edit_recipe=${encodeURIComponent(bom.product_title)}">Edit or run production</a>
      </div>
    </div>`;
    }).join('');
  const bomSection = boms.length ? `
  <section class="recipe-section">
    <h2>What Each Product Uses <span class="muted small">(${boms.length})</span></h2>
    <p class="section-sub">The per-unit bill of materials for each product — the same recipes the planner and production runs work from in Inventory / MRP.</p>
    <div class="recipe-grid">${bomCards}</div>
  </section>` : '';
  const e = edit || {};
  const oilLines = (e.oils || []).map(o => `${o.name} | ${o.ounces} | ${o.sap_naoh}`).join('\n');
  const body = `
  <h1>Recipes</h1>
  <p class="muted">Your soap recipes with the lye and water worked out, and what each finished product uses — all in one place. Always double-check lye against your own calculator before a production batch, and keep hot process and cold process workflows separate.</p>
  ${sections || '<div class="panel">No recipes saved yet. Add your first one below.</div>'}
  ${bomSection}
  <div class="panel">
    <h2 style="margin-top:0">${edit ? 'Edit recipe' : 'Add a recipe'}</h2>
    <form method="post" action="/soap">
      <input type="hidden" name="id" value="${e.id || ''}">
      <div class="grid">
        <div><label>Name</label><input name="name" required value="${esc(e.name || '')}"></div>
        <div><label>Method</label><select name="method">
          <option value="hot_process" ${e.method === 'hot_process' ? 'selected' : ''}>Hot process</option>
          <option value="cold_process" ${e.method === 'cold_process' ? 'selected' : ''}>Cold process</option></select></div>
        <div><label>Superfat %</label><input name="superfat_pct" type="number" step="0.1" value="${e.superfat_pct ?? 5}"></div>
        <div><label>Water % of oils</label><input name="water_pct_of_oils" type="number" step="0.1" value="${e.water_pct_of_oils ?? 38}"></div>
        <div><label>Fragrance</label><input name="fragrance" value="${esc(e.fragrance || '')}"></div>
      </div>
      <label>Oils — one per line: Name | Ounces | NaOH SAP value</label>
      <textarea name="oils_text" rows="5" placeholder="Tallow | 10 | 0.140">${esc(oilLines)}</textarea>
      <label>Notes</label><textarea name="notes" rows="2">${esc(e.notes || '')}</textarea>
      <p><button type="submit">Save recipe</button> <span id="live-calc" class="muted"></span></p>
    </form>
  </div>
  <script>
  var form=document.querySelector('form[action="/soap"]');
  function liveCalc(){
    var text=form.querySelector('[name="oils_text"]').value.split('\\n');
    var raw=0,total=0;
    text.forEach(function(line){var p=line.split('|');if(p.length>=3){var oz=parseFloat(p[1])||0;var sap=parseFloat(p[2])||0;total+=oz;raw+=oz*sap;}});
    var sf=parseFloat(form.querySelector('[name="superfat_pct"]').value||'0');
    var wp=parseFloat(form.querySelector('[name="water_pct_of_oils"]').value||'0');
    var lye=raw*(1-sf/100), water=total*(wp/100);
    document.getElementById('live-calc').textContent= total?('Live check: '+total.toFixed(2)+' oz oils → '+lye.toFixed(2)+' oz NaOH, '+water.toFixed(2)+' oz water'):'';
  }
  form.addEventListener('input',liveCalc); liveCalc();
  </script>`;
  return layout({ title: 'Recipes', active: '/soap', shop, body });
}

// ---- Reports ----

function reportsPage({ shop, report, filters, products, costs, costEdit }) {
  const f = filters;
  const platformOpts = ['<option value="">All channels</option>']
    .concat(PLATFORMS.map(p => `<option value="${p.key}" ${f.platform === p.key ? 'selected' : ''}>${p.label}</option>`)).join('');
  const productOpts = ['<option value="">All products</option>']
    .concat([...new Set(products.map(p => p.title))].map(t => `<option value="${esc(t)}" ${f.product === t ? 'selected' : ''}>${esc(t)}</option>`)).join('');
  const sumTable = (title, rows, keyLabel) => rows.length ? `
    <h3>${title}</h3>
    <table><tr><th>${keyLabel}</th><th class="num">Orders</th><th class="num">Units</th><th class="num">Revenue</th></tr>
    ${rows.map(r => `<tr><td>${esc(r.key === r.key.toLowerCase() && PLATFORMS.some(p => p.key === r.key) ? platformLabel(r.key) : r.key)}</td><td class="num">${r.orders}</td><td class="num">${r.units}</td><td class="num">${money(r.revenue_cents)}</td></tr>`).join('')}</table>` : '';
  const profitNote = report.gross_profit_cents === null
    ? '<div class="notice">Profit is <strong>unavailable</strong>: no order lines in this range match a product record with a saved cost. Add costs under Products &amp; Pricing and profit will appear — Vendabago never guesses.</div>'
    : report.gross_profit_partial
      ? `<div class="notice">Profit is <strong>partial</strong>: ${report.uncosted_lines} order line(s) have no saved product cost, so they are left out of the profit figure.</div>`
      : '';
  const costRows = costs.map(c => `
    <tr><td>${esc(c.month)}</td><td>${esc(platformLabel(c.platform))}</td><td>${esc(c.label || '')}</td>
    <td class="num">${money(c.amount_cents)}</td>
    <td><form class="inline" method="post" action="/reports/costs/${c.id}/delete" onsubmit="return confirm('Delete this cost entry?')"><button class="small secondary" type="submit">Delete</button></form></td></tr>`).join('');
  const body = `
  <h1>Reports</h1>
  <form class="filters" method="get" action="/reports">
    <div><label>From</label><input type="date" name="from" value="${esc(f.from || '')}"></div>
    <div><label>To</label><input type="date" name="to" value="${esc(f.to || '')}"></div>
    <div><label>Channel</label><select name="platform">${platformOpts}</select></div>
    <div><label>Ship-to state</label><input name="state" value="${esc(f.state || '')}" placeholder="e.g. TN" style="width:90px"></div>
    <div><label>Product</label><select name="product">${productOpts}</select></div>
    <div><button type="submit">Run report</button></div>
  </form>
  <div class="cards">
    <div class="card"><div class="big">${report.order_count}</div><div class="label">Orders</div></div>
    <div class="card"><div class="big">${money(report.revenue_cents)}</div><div class="label">Revenue</div></div>
    <div class="card"><div class="big">${report.gross_profit_cents === null ? '—' : money(report.gross_profit_cents)}</div><div class="label">Gross profit${report.gross_profit_partial ? ' (partial)' : ''}</div></div>
    <div class="card"><div class="big">${report.net_profit_cents === null ? '—' : money(report.net_profit_cents)}</div><div class="label">Net after platform costs</div></div>
  </div>
  ${profitNote}
  ${sumTable('By channel', report.by_platform, 'Channel')}
  ${sumTable('By state', report.by_state, 'State')}
  ${sumTable('By region', report.by_region, 'Region')}
  ${sumTable('By day', report.by_day, 'Day')}
  ${report.top_products.length ? `<h3>Top products</h3>
    <table><tr><th>Product</th><th class="num">Units</th><th class="num">Revenue</th><th>By channel</th></tr>
    ${report.top_products.map(p => `<tr><td>${esc(p.title)}</td><td class="num">${p.units}</td><td class="num">${money(p.revenue_cents)}</td>
      <td class="small">${Object.entries(p.channels).map(([k, v]) => `${platformLabel(k)}: ${v}`).join(' · ')}</td></tr>`).join('')}</table>` : ''}
  <h2>Monthly platform costs</h2>
  <p class="muted">Shop fees, subscriptions, listing costs — subtracted from gross profit for the net figure above.</p>
  <table><tr><th>Month</th><th>Channel</th><th>What</th><th class="num">Amount</th><th></th></tr>
  ${costRows || '<tr><td colspan="5">No cost entries yet.</td></tr>'}</table>
  <div class="panel"><h3 style="margin-top:0">Add a cost entry</h3>
    <form method="post" action="/reports/costs">
      <div class="grid">
        <div><label>Month (YYYY-MM)</label><input name="month" required placeholder="2026-12" value="${esc((costEdit || {}).month || todayISO().slice(0, 7))}"></div>
        <div><label>Channel</label><select name="platform">${PLATFORMS.map(p => `<option value="${p.key}">${p.label}</option>`).join('')}</select></div>
        <div><label>What</label><input name="label" placeholder="Shop subscription"></div>
        <div><label>Amount ($)</label><input name="amount" type="number" step="0.01" min="0" required></div>
      </div>
      <p><button type="submit">Save cost</button></p>
    </form>
  </div>`;
  return layout({ title: 'Reports', active: '/reports', shop, body });
}

// ---- Settings ----

const PLANS = [
  { key: 'starter', name: 'Starter', price: 13, blurb: 'All your orders in one spot, new-order notifications, packing lists, and basic sales reports. Built so a brand-new seller can afford to start organised.' },
  { key: 'seller', name: 'Seller', price: 25, blurb: 'Everything in Starter, plus the custom packing-slip designer, carrier shipping estimates from your own rate cards, the full report builder with graphs, what\'s-selling-where, the platform cost tracker, gross & net profit, the pricing calculator with customer tiers, and invoice creation.' },
  { key: 'shopkeeper', name: 'Shopkeeper', price: 40, blurb: 'Everything in Seller, plus full MRP inventory, region & state reports, the New Year price planner, purchase orders, the soap recipe calculator and recipe library, and Tillie, your AI assistant.' },
];

const TIER_LABELS = { free: 'Free', starter: 'Starter', seller: 'Seller', shopkeeper: 'Shopkeeper' };

function settingsPage({ shop, designs, pricing, rateCards, canChangeTier }) {
  const planCards = PLANS.map(p => `
    <div class="card" style="${shop.plan === p.key ? 'border-color:var(--avocado);border-width:2px' : ''}">
      <div class="display" style="font-size:1.2rem">${p.name}</div>
      <div class="big">$${p.price}<span class="small muted">/mo</span></div>
      <p class="small">${esc(p.blurb)}</p>
      ${shop.plan === p.key ? '<span class="badge green">Your plan</span>' : `<form method="post" action="/settings/plan"><input type="hidden" name="plan" value="${p.key}"><button class="small secondary" type="submit">Use this plan</button></form>`}
    </div>`).join('');
  const designRows = designs.map(d => `
    <tr><td>${esc(d.name)}${d.is_default ? ' <span class="badge green">default</span>' : ''}</td>
      <td><span style="display:inline-block;width:18px;height:18px;border-radius:4px;background:${esc(d.accent_color)};vertical-align:middle"></span> ${esc(d.accent_color)}</td>
      <td>${esc(d.thank_you || '')}</td><td>${esc(d.footer || '')}</td>
      <td>${d.show_prices !== false ? 'Prices on' : 'Prices off'}</td>
      <td><a href="/settings?edit_design=${d.id}">Edit</a>
      <form class="inline" method="post" action="/settings/designs/${d.id}/delete" onsubmit="return confirm('Delete this design?')"><button class="small secondary" type="submit">Delete</button></form></td></tr>`).join('');
  const rateRows = rateCards.map(c => `
    <tr><td>${esc(c.carrier)}</td><td>${esc(c.service)}</td><td class="num">${c.max_weight_oz} oz</td><td class="num">${money(c.price_cents)}</td>
    <td><form class="inline" method="post" action="/settings/rate-cards/${c.id}/delete" onsubmit="return confirm('Delete this rate card?')"><button class="small secondary" type="submit">Delete</button></form></td></tr>`).join('');
  const designsSection = shop.tier === 'free'
    ? `<div class="panel"><h2 style="margin-top:0">Packing-slip designs</h2><p class="small">The slip designer is a paid-tier extra — Free shops print the standard slip from any order. See <a href="/upgrade">what the paid tiers add</a>.</p></div>`
    : `
  <h2>Packing-slip designs</h2>
  <table><tr><th>Name</th><th>Accent</th><th>Thank-you line</th><th>Footer</th><th>Prices</th><th></th></tr>
  ${designRows || '<tr><td colspan="6">No designs.</td></tr>'}</table>
  <div class="panel"><h3 style="margin-top:0">Add / edit design</h3>
    <form method="post" action="/settings/designs">
      <input type="hidden" name="id" id="design-id">
      <div class="grid">
        <div><label>Name</label><input name="name" id="design-name" required></div>
        <div><label>Accent colour</label><input name="accent_color" id="design-accent" type="color" value="#b45309"></div>
        <div><label>Thank-you line</label><input name="thank_you" id="design-thanks"></div>
        <div><label>Footer</label><input name="footer" id="design-footer"></div>
      </div>
      <label style="font-weight:400"><input type="checkbox" name="show_prices" value="yes" id="design-prices" style="width:auto" checked> Show prices on slips</label>
      <label style="font-weight:400"><input type="checkbox" name="is_default" value="yes" id="design-default" style="width:auto"> Make this the default design</label>
      <p><button type="submit">Save design</button></p>
    </form>
  </div>`;
  const body = `
  <h1>Settings</h1>
  <h2>Your plan</h2>
  <div class="cards">${planCards}</div>
  <p class="muted small">Plans are shown for the record — in your own copy, features are not locked by plan. Plan locking and Stripe billing arrive with the public launch.</p>
  <div class="panel">
    <h2 style="margin-top:0">Your tier: ${esc(TIER_LABELS[shop.tier] || 'Free')}</h2>
    ${shop.tier === 'free'
      ? '<p class="small">Free covers order management — up to 15 orders a month. Recipes, inventory / MRP, lots, reports and the packing-slip designer live on the paid tiers.</p>'
      : '<p class="small">Paid tiers have every feature open. Billing arrives with Stripe — for now tiers are set by the owner.</p>'}
    ${canChangeTier ? `<form method="post" action="/settings/tier">
      <label>Set this shop's tier (owner only)</label>
      <div style="display:flex;gap:8px;align-items:end;flex-wrap:wrap">
        <select name="tier" style="max-width:220px">${Object.entries(TIER_LABELS).map(([k, v]) => `<option value="${k}" ${shop.tier === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <button class="secondary" type="submit">Save tier</button>
      </div>
    </form>` : ''}
  </div>
  <p class="muted small">Channel feeds: ${PLATFORMS.map(p => `${p.label} — ${p.feed}`).join(' · ')}</p>
  <div class="grid">
    <div class="panel">
      <h2 style="margin-top:0">Shop</h2>
      <form method="post" action="/settings/shop">
        <label>Shop name</label><input name="name" value="${esc(shop.name)}">
        <label>Shop icon</label>
        ${iconPickerHtml(shop.icon || 'winnebago')}
        <label>From name (packing slips)</label><input name="from_name" value="${esc(shop.from_name || '')}">
        <label>From email</label><input name="from_email" value="${esc(shop.from_email || '')}">
        <label>From town / address line</label><input name="from_address" value="${esc(shop.from_address || '')}">
        <label>From ZIP</label><input name="from_zip" value="${esc(shop.from_zip || '')}">
        <p><button type="submit">Save shop</button></p>
      </form>
    </div>
    <div class="panel">
      <h2 style="margin-top:0">Assistant</h2>
      <form method="post" action="/settings/assistant">
        <label>Assistant name</label><input name="assistant_name" value="${esc(shop.assistant_name || 'Tillie')}">
        <p><button type="submit">Rename</button></p>
      </form>
      <h2>Vendor insurance</h2>
      <p class="small">Market liability cover, the kind you already carry for fairs:</p>
      <p><a class="btn secondary" href="https://www.simplybusiness.com/cs/welcome/vendor-insurance/" target="_blank" rel="noopener">Simply Business — vendor insurance</a></p>
      <h2>Find markets</h2>
      <p class="small">Fairs, markets, festivals and pop-ups taking vendor applications:</p>
      <p><a class="btn secondary" href="https://vendorsmap.com" target="_blank" rel="noopener">VendorsMap — find markets</a></p>
    </div>
  </div>
  <div class="panel">
    <h2 style="margin-top:0">Pricing — customer tiers</h2>
    <form method="post" action="/settings/pricing">
      <div class="grid">
        ${TIERS.map(t => `<div><label>${t.label} — % off Retail</label><input name="${t.setting}" type="number" step="0.01" min="0" max="100" value="${pricing[t.setting]}"></div>`).join('')}
        <div><label>New Year increase %</label><input name="new_year_increase_pct" type="number" step="0.1" min="0" value="${pricing.new_year_increase_pct}"></div>
        <div><label>Current bar weight (oz)</label><input name="current_bar_oz" type="number" step="0.1" min="0" value="${pricing.current_bar_oz ?? ''}"></div>
        <div><label>New bar weight (oz)</label><input name="new_bar_oz" type="number" step="0.1" min="0" value="${pricing.new_bar_oz ?? ''}"></div>
      </div>
      <label style="font-weight:400"><input type="checkbox" name="recalc" value="yes" style="width:auto"> Recalculate every product's tier prices from Retail with these breaks</label>
      <p><button type="submit">Save pricing</button></p>
    </form>
  </div>
  ${designsSection}
  <h2>Shipping rate cards</h2>
  <p class="muted">Your own carrier prices, used for the estimates on order pages. Estimates only — not live quotes.</p>
  <table><tr><th>Carrier</th><th>Service</th><th class="num">Up to</th><th class="num">Price</th><th></th></tr>
  ${rateRows || '<tr><td colspan="5">No rate cards yet.</td></tr>'}</table>
  <div class="panel"><h3 style="margin-top:0">Add a rate card</h3>
    <form method="post" action="/settings/rate-cards">
      <div class="grid">
        <div><label>Carrier</label><input name="carrier" required placeholder="USPS"></div>
        <div><label>Service</label><input name="service" required placeholder="Ground Advantage"></div>
        <div><label>Up to weight (oz)</label><input name="max_weight_oz" type="number" step="0.1" min="0" required></div>
        <div><label>Price ($)</label><input name="price" type="number" step="0.01" min="0" required></div>
      </div>
      <p><button type="submit">Save rate card</button></p>
    </form>
  </div>
  <script>
    var designs=${JSON.stringify(designs)};
    var ed=new URLSearchParams(location.search).get('edit_design');
    if(ed){var d=designs.find(function(x){return x.id===Number(ed);});
      if(d){document.getElementById('design-id').value=d.id;document.getElementById('design-name').value=d.name;
      document.getElementById('design-accent').value=d.accent_color;document.getElementById('design-thanks').value=d.thank_you||'';
      document.getElementById('design-footer').value=d.footer||'';
      document.getElementById('design-prices').checked=d.show_prices!==false;
      document.getElementById('design-default').checked=!!d.is_default;}}
  </script>`;
  return layout({ title: 'Settings', active: '/settings', shop, body });
}

const SITE_DESCRIPTION = 'Vendabago puts every marketplace order in one spot for small sellers — Etsy, TikTok Shop, Shopify, your own website and more, packed up and rolling. Free to start.';

function authShell(title, inner) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${SITE_DESCRIPTION}">
<title>${esc(title)} · Vendabago</title>
<link href="https://fonts.googleapis.com/css2?family=Righteous&family=Nunito+Sans:wght@400;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css"></head>
<body>
<div class="tristripe"><div class="s1"></div><div class="s2"></div><div class="s3"></div></div>
<main style="max-width:520px">
  <h1 style="text-align:center">Venda<span style="color:var(--orange)">bago</span></h1>
  ${inner}
</main></body></html>`;
}

// Public front door. This is the page Google can index: everything else in
// the app sits behind sign-in. Copy stays to what the app does today —
// paid tiers are listed as plans, with free signup as the call to action.
function landingPage() {
  const planCards = PLANS.map(p => `
    <div class="card">
      <div class="display" style="font-size:1.2rem">${p.name}</div>
      <div class="big">$${p.price}<span class="small muted">/mo</span></div>
      <p class="small">${esc(p.blurb)}</p>
    </div>`).join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${SITE_DESCRIPTION}">
<link rel="canonical" href="https://vendabago.com/">
<meta property="og:type" content="website">
<meta property="og:title" content="Vendabago — every order in one spot">
<meta property="og:description" content="${SITE_DESCRIPTION}">
<meta property="og:url" content="https://vendabago.com/">
<title>Vendabago — every marketplace order in one spot, for small sellers</title>
<link href="https://fonts.googleapis.com/css2?family=Righteous&family=Nunito+Sans:wght@400;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css"></head>
<body>
<div class="tristripe"><div class="s1"></div><div class="s2"></div><div class="s3"></div></div>
<main style="max-width:860px">
  <h1 style="text-align:center">Venda<span style="color:var(--orange)">bago</span></h1>
  <p style="text-align:center;font-size:1.15rem">Every order in one spot, packed up and rolling.</p>
  <p>Vendabago is an order hub for small sellers. Orders from the places you sell — Etsy, TikTok Shop, Shopify, your own website, eBay and more — land in one list, so packing day is one list to work from instead of five dashboards to check.</p>
  <p>Free to start: order management for up to 15 orders a month. Paid tiers add recipes, inventory, lots and reports when you're ready.</p>
  <p style="text-align:center"><a class="btn" href="/signup">Create your shop — free</a> &nbsp; <a href="/login">Sign in</a></p>
  <div class="grid">${planCards}</div>
</main></body></html>`;
}

function loginPage({ error } = {}) {
  return authShell('Sign in', `
  <div class="panel">
    ${error ? `<div class="alert">${esc(error)}</div>` : ''}
    <form method="post" action="/login">
      <label>Email</label><input type="email" name="email" autocomplete="username" autofocus>
      <label>Password</label><input type="password" name="password" required autocomplete="current-password">
      <p><button type="submit" style="width:100%">Sign in</button></p>
    </form>
    <p class="small muted">Signing in with the original shop password? Leave the email blank and enter just the password.</p>
    <p class="small">New to Vendabago? <a href="/signup">Create your shop</a> — free to start.</p>
  </div>`);
}

function signupPage({ error, values } = {}) {
  const v = values || {};
  return authShell('Create your shop', `
  <div class="panel">
    <h2 style="margin-top:0">Create your shop</h2>
    <p class="small muted">Free to start: order management for up to 15 orders a month. Paid tiers add recipes, inventory, lots and reports when you're ready.</p>
    ${error ? `<div class="alert">${esc(error)}</div>` : ''}
    <form method="post" action="/signup">
      <label>Shop name</label><input name="shop_name" required value="${esc(v.shop_name || '')}" placeholder="e.g. Sunny Suds Soap Co.">
      <label>Pick your shop icon</label>
      ${iconPickerHtml(v.icon || 'winnebago')}
      <label>Your email</label><input type="email" name="email" required value="${esc(v.email || '')}" autocomplete="email">
      <label>Password (8+ characters)</label><input type="password" name="password" required minlength="8" autocomplete="new-password">
      <p><button type="submit" style="width:100%">Create my shop</button></p>
    </form>
    <p class="small">Already have a shop? <a href="/login">Sign in</a>.</p>
  </div>`);
}

function upgradePage({ shop, feature, message }) {
  const body = `
  <h1>That's a paid-tier stop</h1>
  <div class="panel">
    ${feature ? `<p><strong>${esc(feature)}</strong> isn't part of the Free plan.</p>` : ''}
    <p>${esc(message || 'The Free plan covers order management — up to 15 orders a month, all in one spot. Paid tiers open up recipes, inventory / MRP, lot tracking, reports, and the packing-slip designer.')}</p>
    <p class="small muted">Upgrades open as soon as billing lands — until then, everything you already have stays right where it is.</p>
    <p><a class="btn" href="/orders">Back to my orders</a></p>
  </div>`;
  return layout({ title: 'Upgrade', active: '/upgrade', shop, body });
}

module.exports.invoicesPage = invoicesPage;
module.exports.invoiceFormPage = invoiceFormPage;
module.exports.invoicePrintPage = invoicePrintPage;
module.exports.invoiceTotal = invoiceTotal;
module.exports.purchaseOrdersPage = purchaseOrdersPage;
module.exports.poTotal = poTotal;
module.exports.soapPage = soapPage;
module.exports.reportsPage = reportsPage;
module.exports.settingsPage = settingsPage;
module.exports.landingPage = landingPage;
module.exports.loginPage = loginPage;
module.exports.signupPage = signupPage;
module.exports.upgradePage = upgradePage;
module.exports.iconPickerHtml = iconPickerHtml;
module.exports.PLANS = PLANS;

// ---- Sourcing ----
//
// Price comparison across the shop's own trusted US suppliers. Two
// lists, kept separate: verified prices (her approved stores and the
// suppliers she has marked trusted) drive the comparison and the
// "cheapest" call; prices from any other store sit in their own
// "Not verified" list and are never the recommended buy. Every source
// is in the US, and every price here is one the shop saved itself.

function sourcingPage({ shop, materials, quotes, error, today }) {
  const materialById = new Map((materials || []).map(m => [m.id, m]));
  const verifiedByMaterial = new Map();
  const unverified = [];
  for (const q of quotes || []) {
    if (q.trusted) {
      if (!verifiedByMaterial.has(q.material_id)) verifiedByMaterial.set(q.material_id, []);
      verifiedByMaterial.get(q.material_id).push(q);
    } else {
      unverified.push(q);
    }
  }
  const unverifiedCount = new Map();
  for (const q of unverified) unverifiedCount.set(q.material_id, (unverifiedCount.get(q.material_id) || 0) + 1);

  const materialOpts = (materials || []).map(m =>
    `<option value="${m.id}">${esc(m.name)} (${esc(m.unit)})</option>`).join('');
  const unitOpts = ['oz', 'lb', 'fl oz', 'gal', 'each', 'bag', 'sheet']
    .map(u => `<option value="${u}">${u}</option>`).join('');

  const quoteRow = (q, m, showMaterial) => {
    const pkg = q.price_cents !== null && q.price_cents !== undefined
      ? `${money(q.price_cents)}${q.package_size ? ` for ${q.package_size} ${esc(q.package_unit || '')}` : ''}`
      : '<span class="muted">per-unit price on record</span>';
    const perUnit = q.per_unit_cents !== null && q.per_unit_cents !== undefined
      ? formatPerUnit(q.per_unit_cents, m.unit)
      : '<span class="muted">—</span>';
    const link = q.url ? ` · <a href="${esc(q.url)}" target="_blank" rel="noopener">Listing</a>` : '';
    const trustBtn = q.trusted
      ? ''
      : ` <form class="inline" method="post" action="/sourcing/quotes/${q.id}/trust"><button class="small secondary" type="submit">Mark ${esc(q.vendor)} trusted</button></form>`;
    return `
      <tr>
        <td>${showMaterial ? `<strong>${esc(m.name)}</strong><br>` : ''}${esc(q.vendor)}${trustBtn}<br><span class="small muted">${esc(q.note || '')}</span></td>
        <td>${pkg}</td>
        <td class="num">${perUnit}</td>
        <td>${q.date_checked ? fmtDate(q.date_checked) : '<span class="muted">date not recorded</span>'}${link}</td>
        <td><form class="inline" method="post" action="/sourcing/quotes/${q.id}/delete" onsubmit="return confirm('Delete this quote?')"><button class="small secondary" type="submit">Delete</button></form></td>
      </tr>`;
  };

  const cards = (materials || []).map(m => {
    const list = [...(verifiedByMaterial.get(m.id) || [])].sort((a, b) =>
      String(b.date_checked || '').localeCompare(String(a.date_checked || '')) || (b.id - a.id));
    const summary = compareSummary(m, list);
    const current = m.cost_per_unit_cents !== null && m.cost_per_unit_cents !== undefined
      ? formatPerUnit(m.cost_per_unit_cents, m.unit)
      : '<span class="muted">no cost recorded</span>';
    const extra = unverifiedCount.get(m.id)
      ? `<p class="small muted" style="margin:4px 0">${unverifiedCount.get(m.id)} unverified price${unverifiedCount.get(m.id) === 1 ? '' : 's'} for this material in the Not verified list below — not counted here.</p>`
      : '';
    return `
    <div class="panel">
      <h3 style="margin-top:0">${esc(m.name)}</h3>
      <p style="margin:4px 0">Your recorded cost: <strong>${current}</strong><br>
      <strong>${esc(summary.text)}</strong></p>
      ${extra}
      ${list.length
        ? `<table><tr><th>Supplier</th><th>Package</th><th class="num">Per ${esc(m.unit)}</th><th>Checked</th><th></th></tr>${list.map(q => quoteRow(q, m, false)).join('')}</table>`
        : ''}
    </div>`;
  }).join('');

  const unverifiedSection = unverified.length ? `
  <div class="panel">
    <h2 style="margin-top:0">Not verified — check before trusting</h2>
    <p class="muted">Prices from stores that are not on your approved list and have not been marked trusted. They are kept out of the comparison above and are never the recommended buy. If a supplier earns your trust, mark them trusted and their prices join the comparison.</p>
    <table><tr><th>Material / Supplier</th><th>Package</th><th class="num">Per unit</th><th>Checked</th><th></th></tr>
    ${[...unverified].sort((a, b) => (a.id - b.id)).map(q => quoteRow(q, materialById.get(q.material_id) || { name: '', unit: '' }, true)).join('')}
    </table>
  </div>` : '';

  const body = `
  <h1>Sourcing</h1>
  <p class="muted">Your material prices, side by side across the suppliers you already buy from — so the cheapest one is easy to spot. The comparison runs on verified prices only: your receipts, and prices checked at your approved stores. Vendabago does not go shopping at random stores, and every source is in the US.</p>
  <p class="muted">Your approved stores for price checks: <strong>${APPROVED_STORES.map(esc).join(', ')}</strong>, and suppliers' own Shopify stores. Prices from your other regular suppliers are here too — they are what you actually paid, and your recorded costs are built from them.</p>
  ${error ? `<div class="alert"><strong>Not saved:</strong> ${esc(error)}</div>` : ''}
  <form method="post" action="/sourcing/quotes" class="panel">
    <h3 style="margin-top:0">Add a price you checked</h3>
    <div class="grid">
      <div><label>Material</label><select name="material_id" required>${materialOpts}</select></div>
      <div><label>Supplier</label><input name="vendor" list="approved-stores" required placeholder="One of your trusted suppliers">
        <datalist id="approved-stores">${APPROVED_STORES.map(s => `<option value="${esc(s)}">`).join('')}</datalist></div>
      <div><label>Country</label><input name="vendor_country" value="US"></div>
      <div><label>Package price ($)</label><input name="price" type="number" step="0.01" min="0" placeholder="e.g. 20.97"></div>
      <div><label>Package size</label><input name="package_size" type="number" step="any" min="0" placeholder="e.g. 7"></div>
      <div><label>Package unit</label><select name="package_unit">${unitOpts}</select></div>
      <div><label>Date checked</label><input name="date_checked" type="date" value="${esc(today || '')}"></div>
      <div><label>Listing URL (optional)</label><input name="url" placeholder="https://…"></div>
    </div>
    <label>Note (optional)</label><input name="note" placeholder="e.g. Receipt, order #, or where you saw it">
    <label style="font-weight:400"><input type="checkbox" name="trusted" value="yes" style="width:auto"> This is one of my trusted suppliers (stores on the approved list are verified automatically)</label>
    <p class="small muted">A price from a store that is not on your approved list is saved under "Not verified" until you mark that supplier trusted — it never counts as the cheapest. Use the material's own unit, or lb / gal — Vendabago converts so the per-unit prices line up. US suppliers only.</p>
    <p><button type="submit">Save price</button></p>
  </form>
  ${cards || '<p class="muted">No materials yet — add materials in Inventory / MRP first.</p>'}
  ${unverifiedSection}`;
  return layout({ title: 'Sourcing', active: '/sourcing', shop, body });
}

module.exports.sourcingPage = sourcingPage;
