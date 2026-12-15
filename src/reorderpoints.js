// Reorder points + the Dec 14, 2026 stock count (Heather's dictation).
//
// Two things Heather set on Dec 14, 2026:
//   1. "Reorder point is five for all" — every product in her shop gets
//      reorder_point 5, so the low-stock alerts (src/alerts.js) and the
//      products-page low-stock treatment have a point to work against.
//      This is enforced on every boot, like the other fills: a product
//      whose point is anything else is set to 5, a product already at 5
//      is left untouched, so repeat runs write nothing.
//   2. Her finished-soap count from that evening (totals include sample
//      bars). Stock figures are a one-time load: they are written once,
//      behind a meta flag, because after that night the app's own stock
//      movements (production runs, hand edits) are the truth and a
//      redeploy must never rewind them. A soap with no product record
//      yet — Twilight Meadow Lavender and Rainbow in the Dark were new
//      that night — is created at her $8 soap price with the count as
//      its opening stock.
//
// Runs inside the tenancy migration, legacy shop only, like the
// catalog backfill and the other fills. Other shops' products are
// never read for writing and never touched.

const fs = require('fs');
const path = require('path');
const { tierPrices } = require('./util');

const REORDER_POINT = 5;
const SOAP_RETAIL_CENTS = 800;
const STOCK_COUNT_FLAG = 'stock_count_2026_12_14';

// Heather's count, Dec 14, 2026 — bars on hand, samples included.
const STOCK_COUNT = [
  { title: 'The GOAT', stock: 6 },
  { title: 'Honey Hush', stock: 4 },
  { title: 'The Naughty List', stock: 4 },
  { title: 'Moonlit Lavender', stock: 2 },
  { title: 'Twilight Meadow Lavender', stock: 13 },
  { title: 'Grease Beast', stock: 12 },
  { title: 'Sunny Side Up', stock: 9 },
  { title: 'Autumn Walk Home', stock: 2 },
  { title: 'Blackhole Sun', stock: 11 },
  { title: 'Velvet Rebellion', stock: 5 },
  { title: 'Crimson Moon', stock: 3 },
  { title: "Asgard's Wood", stock: 10 },
  { title: 'Christmas Spell', stock: 9 },
  { title: 'Rainbow in the Dark', stock: 11 },
  { title: 'Sakura Moon', stock: 1 },
  { title: 'Old Soul Sandalwood', stock: 2 },
];

const titleKey = s => String(s || '').trim().toLowerCase();

function seedPricing() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seed', 'pricing.json'), 'utf8'));
  } catch {
    return {};
  }
}

async function applyReorderPoints(store, legacyShop) {
  const result = { ropSet: 0, stockLoaded: 0, inserted: 0 };
  if (!legacyShop || !legacyShop.id) return result;
  const shopId = legacyShop.id;
  const mine = async () => (await store.list('products')).filter(p => p.shop_id === shopId);

  // 1. Reorder point 5 on every product she has.
  for (const p of await mine()) {
    if (Number(p.reorder_point || 0) !== REORDER_POINT) {
      await store.update('products', p.id, { ...p, reorder_point: REORDER_POINT });
      result.ropSet += 1;
    }
  }

  // 2. The Dec 14 count — once only, behind a meta flag.
  const flagKey = `${STOCK_COUNT_FLAG}:${shopId}`;
  if (await store.getMeta(flagKey)) return result;
  const byTitle = new Map((await mine()).map(p => [titleKey(p.title), p]));
  const pricing = (await store.getMeta('pricing:' + shopId)) || seedPricing();
  for (const entry of STOCK_COUNT) {
    const existing = byTitle.get(titleKey(entry.title));
    if (existing) {
      if (Number(existing.stock_on_hand || 0) !== entry.stock) {
        const updated = {
          ...existing,
          stock_on_hand: entry.stock,
          reorder_point: REORDER_POINT,
        };
        await store.update('products', existing.id, updated);
        byTitle.set(titleKey(entry.title), updated);
        result.stockLoaded += 1;
      }
    } else {
      const tiers = tierPrices(SOAP_RETAIL_CENTS, pricing);
      const saved = await store.insert('products', {
        title: entry.title,
        aliases: [],
        cost_cents: null,
        retail_cents: SOAP_RETAIL_CENTS,
        friends_cents: tiers.friends,
        wholesale_cents: tiers.wholesale,
        tier1_cents: tiers.tier1,
        tier2_cents: tiers.tier2,
        tier3_cents: tiers.tier3,
        weight_oz: null,
        stock_on_hand: entry.stock,
        reorder_point: REORDER_POINT,
        shop_id: shopId,
      });
      byTitle.set(titleKey(entry.title), saved);
      result.inserted += 1;
    }
  }
  await store.setMeta(flagKey, {
    applied_at: new Date().toISOString(),
    source: "Heather's finished-soap count, Dec 14, 2026 (samples included)",
  });
  return result;
}

module.exports = { REORDER_POINT, STOCK_COUNT, applyReorderPoints };
