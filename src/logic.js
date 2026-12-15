// Business logic shared by pages and the API: reports, MRP, shipping.

const { regionOf } = require('./util');

function orderInRange(order, from, to) {
  const day = String(order.placed_at || '').slice(0, 10);
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

// --- Product costing: one derivation path ---
//
// A product's cost comes from its recipe (bill of materials): each BOM line's
// amount x that material's stored cost. This is the ONLY place that math
// lives — pages and reports all read costs through here, recomputed from the
// current data on every read, so a material price change flows through on
// its own. A line whose material has no cost makes the product's cost
// PARTIAL: the missing materials are named, the partial sum is labelled as
// such, and reports treat the product as uncosted — a partial cost is never
// silently used as if it were the whole cost, and nothing is ever filled in
// with an invented number. Products with no recipe fall back to a cost saved
// on the product record itself (for things that are not made from a recipe).

function nameKey(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }

// Two names belong together when one clearly contains the other
// ("Grease Beast" / "Grease Beast — Double Batch"). Anything weaker — a
// shared word or two — is not a match.
function namesClearlyMatch(a, b) {
  const ka = nameKey(a), kb = nameKey(b);
  return ka.length >= 4 && kb.length >= 4 && (ka.includes(kb) || kb.includes(ka));
}

// A product's BOM: exact product_title match first, then the clear
// containment match. Anything weaker stays unmatched.
function findBomForProduct(recipes, productTitle) {
  const exact = (recipes || []).find(r => r.product_title === productTitle);
  if (exact) return exact;
  return (recipes || []).find(r => namesClearlyMatch(r.product_title, productTitle)) || null;
}

function bomCost(bom, materials) {
  const byId = new Map((materials || []).map(m => [m.id, m]));
  let cost = 0;
  const missing = [];
  for (const line of bom.lines || []) {
    const m = byId.get(line.material_id);
    if (!m) { missing.push('(deleted material)'); continue; }
    if (m.cost_per_unit_cents === null || m.cost_per_unit_cents === undefined) { missing.push(m.name); continue; }
    cost += Number(line.amount || 0) * Number(m.cost_per_unit_cents);
  }
  return { cost_cents: Math.round(cost), missing, complete: missing.length === 0 };
}

// status: 'complete' (recipe fully priced), 'partial' (recipe exists, some
// ingredient prices missing), 'none' (no recipe with lines — use the
// product record's own saved cost, if any).
function derivedProductCost(product, recipes, materials) {
  const bom = findBomForProduct(recipes, product.title);
  if (!bom || !(bom.lines || []).length) return { status: 'none', cost_cents: null, missing: [], bom: null };
  const { cost_cents, missing, complete } = bomCost(bom, materials);
  return { status: complete ? 'complete' : 'partial', cost_cents, missing, bom };
}

// The cost the rest of the app should use for a product. One path: if the
// product has a recipe, the recipe governs — fully priced means the derived
// cost, partially priced means NO usable cost yet (never the partial sum,
// never a stale hand-typed number fighting the recipe). Only products with
// no recipe at all use the cost saved on the record itself.
function effectiveCostCents(product, recipes, materials) {
  const d = derivedProductCost(product, recipes, materials);
  if (d.status === 'complete') return d.cost_cents;
  if (d.status === 'partial') return null;
  return (product.cost_cents === null || product.cost_cents === undefined) ? null : Number(product.cost_cents);
}

// Order item titles (long marketplace listing titles) resolve to a product
// record by its exact title or by one of its saved aliases.
function titleResolver(products) {
  const map = new Map();
  for (const p of products || []) {
    map.set(p.title, p.title);
    for (const a of p.aliases || []) map.set(a, p.title);
  }
  return map;
}

// Sales + profit report. Gross profit only counts order lines whose product
// title matches a saved product record WITH a cost; everything else is
// reported as uncosted so the profit figure is labelled partial, never faked.
function buildReport({ orders, products, platformCosts, recipes = [], materials = [] }, { from, to, platform, state, product }) {
  const resolve = titleResolver(products);
  const costByTitle = new Map();
  for (const p of products) {
    const eff = effectiveCostCents(p, recipes, materials);
    if (eff !== null) {
      costByTitle.set(p.title, eff);
      for (const a of p.aliases || []) costByTitle.set(a, eff);
    }
  }
  const filtered = orders.filter(o =>
    o.status !== 'cancelled' &&
    orderInRange(o, from, to) &&
    (!platform || o.platform === platform) &&
    (!state || String(o.ship_state || '').toUpperCase() === state.toUpperCase()) &&
    (!product || (o.items || []).some(i => (resolve.get(i.title) || i.title) === product)));

  let revenue = 0, units = 0, grossProfit = 0, costedRevenue = 0, uncostedLines = 0;
  const byPlatform = new Map(), byState = new Map(), byRegion = new Map(), byDay = new Map();
  const byProduct = new Map();

  const bump = (map, key, rev, ord, un) => {
    const e = map.get(key) || { revenue_cents: 0, orders: 0, units: 0 };
    e.revenue_cents += rev; e.orders += ord; e.units += un;
    map.set(key, e);
  };

  for (const o of filtered) {
    revenue += o.total_cents || 0;
    let orderUnits = 0;
    for (const item of o.items || []) {
      const qty = Number(item.quantity || 1);
      const lineRevenue = Number(item.price_cents || 0) * qty;
      orderUnits += qty;
      units += qty;
      const cost = costByTitle.get(item.title);
      if (cost === undefined) {
        uncostedLines += 1;
      } else {
        grossProfit += (Number(item.price_cents || 0) - cost) * qty;
        costedRevenue += lineRevenue;
      }
      const pe = byProduct.get(item.title) || { title: item.title, units: 0, revenue_cents: 0, channels: {} };
      pe.units += qty; pe.revenue_cents += lineRevenue;
      pe.channels[o.platform] = (pe.channels[o.platform] || 0) + qty;
      byProduct.set(item.title, pe);
    }
    bump(byPlatform, o.platform || 'other', o.total_cents || 0, 1, orderUnits);
    bump(byState, String(o.ship_state || '—').toUpperCase(), o.total_cents || 0, 1, orderUnits);
    bump(byRegion, regionOf(o.ship_state), o.total_cents || 0, 1, orderUnits);
    bump(byDay, String(o.placed_at || '').slice(0, 10), o.total_cents || 0, 1, orderUnits);
  }

  const costsInRange = platformCosts.filter(c => {
    if (platform && c.platform !== platform) return false;
    const ym = String(c.month || '');
    if (from && ym < from.slice(0, 7)) return false;
    if (to && ym > to.slice(0, 7)) return false;
    return true;
  });
  const platformCostTotal = costsInRange.reduce((s, c) => s + Number(c.amount_cents || 0), 0);

  const profitComplete = uncostedLines === 0;
  return {
    order_count: filtered.length,
    units,
    revenue_cents: revenue,
    gross_profit_cents: profitComplete || costedRevenue > 0 ? grossProfit : null,
    gross_profit_partial: !profitComplete,
    uncosted_lines: uncostedLines,
    platform_costs_cents: platformCostTotal,
    net_profit_cents: (profitComplete || costedRevenue > 0) ? grossProfit - platformCostTotal : null,
    by_platform: [...byPlatform.entries()].map(([k, v]) => ({ key: k, ...v })).sort((a, b) => b.revenue_cents - a.revenue_cents),
    by_state: [...byState.entries()].map(([k, v]) => ({ key: k, ...v })).sort((a, b) => b.revenue_cents - a.revenue_cents),
    by_region: [...byRegion.entries()].map(([k, v]) => ({ key: k, ...v })).sort((a, b) => b.revenue_cents - a.revenue_cents),
    by_day: [...byDay.entries()].map(([k, v]) => ({ key: k, ...v })).sort((a, b) => a.key.localeCompare(b.key)),
    top_products: [...byProduct.values()].sort((a, b) => b.revenue_cents - a.revenue_cents),
  };
}

// MRP requirements: lines = [{ product_title, qty }]. Uses each product's
// bill of materials (recipes collection) against material stock on hand.
function planRequirements({ materials, recipes }, lines) {
  const materialById = new Map(materials.map(m => [m.id, m]));
  const recipeByTitle = new Map(recipes.map(r => [r.product_title, r]));
  const required = new Map(); // material_id -> amount
  const missingRecipes = [];

  for (const line of lines) {
    const recipe = recipeByTitle.get(line.product_title);
    if (!recipe) { missingRecipes.push(line.product_title); continue; }
    for (const bomLine of recipe.lines || []) {
      const need = Number(bomLine.amount || 0) * Number(line.qty || 0);
      required.set(bomLine.material_id, (required.get(bomLine.material_id) || 0) + need);
    }
  }

  const rows = [];
  for (const [materialId, need] of required.entries()) {
    const m = materialById.get(materialId);
    if (!m) continue;
    const onHand = Number(m.stock_on_hand || 0);
    const shortage = Math.max(0, need - onHand);
    rows.push({
      material_id: materialId, name: m.name, unit: m.unit,
      required: need, on_hand: onHand, shortage,
      reorder_point: Number(m.reorder_point || 0),
      cost_per_unit_cents: m.cost_per_unit_cents ?? null,
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return { rows, order_up: rows.filter(r => r.shortage > 0), missing_recipes: missingRecipes };
}

// Run one production batch of a finished product. Deducts only what is on
// hand (like the original app), adds finished units, reports shortages.
function planProduction({ materials, recipes }, productTitle, units) {
  const recipe = (recipes || []).find(r => r.product_title === productTitle);
  if (!recipe) return { error: `No bill of materials saved for "${productTitle}".` };
  const deductions = [];
  const shortages = [];
  for (const line of recipe.lines || []) {
    const m = materials.find(x => x.id === line.material_id);
    if (!m) continue;
    const need = Number(line.amount || 0) * Number(units || 0);
    const take = Math.min(need, Number(m.stock_on_hand || 0));
    deductions.push({ material: m, need, take, new_stock: Number(m.stock_on_hand || 0) - take });
    if (take < need) shortages.push({ name: m.name, unit: m.unit, missing: need - take });
  }
  return { deductions, shortages };
}

// Shipping estimates from the shop's own rate cards: for each carrier +
// service, the smallest card that fits the packed weight. Always estimates.
function estimateShipping(rateCards, weightOz) {
  const w = Number(weightOz || 0);
  const byService = new Map();
  for (const card of rateCards) {
    if (Number(card.max_weight_oz) < w) continue;
    const key = `${card.carrier} — ${card.service}`;
    const cur = byService.get(key);
    if (!cur || Number(card.max_weight_oz) < Number(cur.max_weight_oz)) byService.set(key, card);
  }
  return [...byService.values()]
    .map(c => ({ carrier: c.carrier, service: c.service, max_weight_oz: c.max_weight_oz, price_cents: c.price_cents, estimate: true }))
    .sort((a, b) => a.price_cents - b.price_cents);
}

// --- Lot tracking ---
// Lot codes look like GOAT-261209-A: a product prefix, the production date
// (YYMMDD), and a letter sequence so codes never collide within a day.

// Prefix = first meaningful word of the product title (a leading "The" is
// skipped), letters only, uppercase, max 4 chars. "The GOAT" -> "GOAT".
function lotPrefix(productTitle) {
  const words = String(productTitle || '').split(/\s+/).filter(Boolean);
  const word = (words.length > 1 && words[0].toLowerCase() === 'the') ? words[1] : (words[0] || 'LOT');
  return (word.replace(/[^A-Za-z]/g, '').toUpperCase() || 'LOT').slice(0, 4);
}

// 0 -> A, 25 -> Z, 26 -> AA, 27 -> AB ...
function seqLetters(n) {
  let s = '';
  let x = Number(n) || 0;
  do { s = String.fromCharCode(65 + (x % 26)) + s; x = Math.floor(x / 26) - 1; } while (x >= 0);
  return s;
}

function nextLotCode(existingLots, productTitle, producedAt) {
  const prefix = lotPrefix(productTitle);
  const day = String(producedAt || '').slice(0, 10); // YYYY-MM-DD
  const yymmdd = day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10);
  const used = new Set((existingLots || []).map(l => l.lot_code));
  // Start from the count of same-prefix lots made that day, then bump until
  // the code is unique — collision-free even if two products share a prefix.
  let n = (existingLots || []).filter(l =>
    lotPrefix(l.product_title) === prefix && String(l.produced_at || '').slice(0, 10) === day).length;
  let code = `${prefix}-${yymmdd}-${seqLetters(n)}`;
  while (used.has(code)) { n += 1; code = `${prefix}-${yymmdd}-${seqLetters(n)}`; }
  return code;
}

function lotStatus(lot, today) {
  if (Number(lot.units_remaining || 0) <= 0) return 'Depleted';
  if (lot.cure_ready_at && String(lot.cure_ready_at).slice(0, 10) > String(today || '').slice(0, 10)) return 'Curing';
  return 'Ready';
}

// FIFO lot allocation for an order: oldest lot of each ordered product is
// drained first. Pure — returns the allocations to stamp on the order and
// the per-lot decrements to apply. Products with no lot simply allocate
// nothing (shipping is never blocked).
function planLotAllocation(lots, order) {
  const remaining = new Map((lots || []).map(l => [l.id, Number(l.units_remaining || 0)]));
  const sorted = [...(lots || [])].sort((a, b) =>
    String(a.produced_at || '').localeCompare(String(b.produced_at || '')) || (a.id - b.id));
  const allocations = [];
  for (const item of order.items || []) {
    let need = Number(item.quantity || 1);
    for (const lot of sorted) {
      if (need <= 0) break;
      if (lot.product_title !== item.title) continue;
      const avail = remaining.get(lot.id) || 0;
      if (avail <= 0) continue;
      const take = Math.min(avail, need);
      remaining.set(lot.id, avail - take);
      need -= take;
      allocations.push({ lot_id: lot.id, lot_code: lot.lot_code, product_title: item.title, units: take });
    }
  }
  const decrements = [];
  for (const lot of lots || []) {
    const nr = remaining.get(lot.id);
    if (nr !== undefined && nr !== Number(lot.units_remaining || 0)) {
      decrements.push({ lot, new_remaining: nr });
    }
  }
  return { allocations, decrements };
}

function lowStock(materials) {
  return materials.filter(m => Number(m.stock_on_hand || 0) <= Number(m.reorder_point || 0));
}

// The products counterpart of lowStock: finished goods at or under
// their reorder point. A product only counts when it has a point set
// (> 0) — a record that predates product reorder points is not
// "low", it is unconfigured.
function lowProducts(products) {
  return (products || []).filter(p =>
    Number(p.reorder_point || 0) > 0 &&
    Number(p.stock_on_hand || 0) <= Number(p.reorder_point || 0));
}

function openDemand(orders) {
  const demand = new Map();
  for (const o of orders) {
    if (o.status === 'cancelled' || o.status === 'shipped' || o.status === 'completed') continue;
    for (const item of o.items || []) {
      demand.set(item.title, (demand.get(item.title) || 0) + Number(item.quantity || 1));
    }
  }
  return [...demand.entries()].map(([product_title, units]) => ({ product_title, units }))
    .sort((a, b) => b.units - a.units);
}

module.exports = {
  buildReport, planRequirements, planProduction, estimateShipping, lowStock, lowProducts, openDemand,
  lotPrefix, nextLotCode, lotStatus, planLotAllocation,
  nameKey, namesClearlyMatch, findBomForProduct, bomCost, derivedProductCost, effectiveCostCents, titleResolver,
};
