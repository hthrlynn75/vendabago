// First live price-check pass — Dec 11, 2026.
//
// Heather approved a follow-up to the Sourcing page: check CURRENT
// prices at her approved US stores for her main oils and record them
// as sourcing quotes, so the page compares today's shelf prices, not
// just what she paid on old receipts. Every row below was read off a
// real product page on the store's own site on Dec 11, 2026 — package
// price and package size exactly as listed. Nothing was estimated:
// where a page's price could not be tied to a size (Bulk Apothecary's
// tallow page shows one price across three sizes), or only a stale
// cached copy was served (Amazon's Brooksie listing), no quote was
// recorded, and the gap is noted in the pass report instead.
//
// Vendors: Wholesale Supplies Plus (approved list) and Catania Oils,
// a US supplier selling through its own Shopify storefront — Heather
// approved "Shopify stores," and isApprovedStore() treats a supplier's
// own Shopify shop as verified, so these quotes are trusted.
//
// Like the sourcing seed, this is insert-only, legacy shop only,
// matched on material + vendor + date, so re-running never duplicates
// and a quote Heather edits by hand is left exactly as she left it.
// Per-unit prices are computed by sourcing.js's perUnitCents from the
// package — weight ounces only; no volume-to-weight conversions.

const { perUnitCents } = require('./sourcing');

const CHECK_DATE = '2026-12-11';

// [material name, vendor, package price cents, package size, package
//  unit, page URL, note]
const PRICE_CHECK_QUOTES = [
  ['Coconut Oil', 'Catania Oils (Shopify)', 6433, 35, 'lb',
    'https://shop.cataniaoils.com/products/catania-76-degree-coconut-oil',
    "Price check Dec 11, 2026 — Catania Coconut Oil (76°), 35 lb, $64.33, read on the store's product page."],
  ['Coconut Oil', 'Wholesale Supplies Plus', 10018, 28, 'lb',
    'https://www.wholesalesuppliesplus.com/products/coconut-oil-76o-melt',
    "Price check Dec 11, 2026 — Coconut Oil - 76º Melt, 28 lb, $100.18, read on the store's product page."],
  ['Olive Oil (pomace)', 'Catania Oils (Shopify)', 6702, 35, 'lb',
    'https://shop.cataniaoils.com/products/marconi-olive-pomace-oil',
    "Price check Dec 11, 2026 — Marconi Olive Pomace Oil, 35 lb, $67.02, read on the store's product page."],
  ['Palm Oil', 'Catania Oils (Shopify)', 5022, 35, 'lb',
    'https://shop.cataniaoils.com/pages/all-products',
    "Price check Dec 11, 2026 — Catania Palm Oil, 35 lb, $50.22, read on the store's all-products page."],
  ['Shea Butter', 'Catania Oils (Shopify)', 22050, 55, 'lb',
    'https://shop.cataniaoils.com/pages/all-products',
    "Price check Dec 11, 2026 — Atlantic Shea Butter (refined), 55 lb, $220.50, read on the store's all-products page."],
  ['Castor Oil', 'Wholesale Supplies Plus', 7827, 28, 'lb',
    'https://www.wholesalesuppliesplus.com/products/castor-oil',
    "Price check Dec 11, 2026 — Castor Oil, 28 lb, $78.27, read on the store's product page. (The 7 lb size was also re-read at $20.97, unchanged from her Sep 2026 receipt.)"],
  ['Tallow - Butcher Boy (Webstaurant)', 'Wholesale Supplies Plus', 22750, 50, 'lb',
    'https://www.wholesalesuppliesplus.com/products/beef-tallow-deodorized',
    "Price check Dec 11, 2026 — Beef Tallow - Deodorized, 50 lb, $227.50, read on the store's product page."],
];

const nameKey = s => String(s || '').trim().toLowerCase();
const quoteKey = (materialId, vendor, date) =>
  `${materialId}|${nameKey(vendor)}|${date || ''}`;

async function addPriceCheckQuotes(store, legacyShop) {
  const result = { inserted: 0, skipped: [] };
  if (!legacyShop || !legacyShop.id) return result;
  const shopId = legacyShop.id;
  const mine = docs => docs.filter(d => d.shop_id === shopId);
  const materials = mine(await store.list('materials'));
  const byName = new Map(materials.map(m => [nameKey(m.name), m]));
  const existing = new Set(
    mine(await store.list('sourcing_quotes')).map(q => quoteKey(q.material_id, q.vendor, q.date_checked)),
  );
  for (const [materialName, vendor, priceCents, size, unit, url, note] of PRICE_CHECK_QUOTES) {
    const material = byName.get(nameKey(materialName));
    if (!material) { result.skipped.push(materialName); continue; }
    const key = quoteKey(material.id, vendor, CHECK_DATE);
    if (existing.has(key)) continue;
    const saved = await store.insert('sourcing_quotes', {
      material_id: material.id,
      vendor,
      vendor_country: 'US',
      trusted: true,
      price_cents: priceCents,
      package_size: size,
      package_unit: unit,
      per_unit_cents: perUnitCents(
        { price_cents: priceCents, package_size: size, package_unit: unit }, material.unit),
      url,
      date_checked: CHECK_DATE,
      note,
      shop_id: shopId,
    });
    if (saved) {
      existing.add(key);
      result.inserted += 1;
    }
  }
  return result;
}

module.exports = { PRICE_CHECK_QUOTES, CHECK_DATE, addPriceCheckQuotes };
