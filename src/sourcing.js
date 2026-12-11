// Sourcing — price comparison across Heather's trusted suppliers.
//
// Heather's ask (Dec 11, 2026): "a sourcing page that compared current
// prices for the materials so you can buy the cheapest… No oils or
// anything sourced outside US." Her refinement the same day: trusted
// sources only — "which take time to build." The comparison universe is
// the vendors she already has a track record with, not arbitrary stores
// found on the web, and never a non-US source.
//
// Model: a `sourcing_quotes` doc per shop —
//   { material_id, vendor, vendor_country ('US'), trusted,
//     price_cents (package price, may be null when only a per-unit
//     price is on record), package_size, package_unit,
//     per_unit_cents (in the material's unit — the comparison value),
//     url, date_checked ('YYYY-MM-DD' or null), note }
// A quote's per-unit price is computed from its package when the units
// convert (lb <-> oz, gal <-> fl oz, or the same unit). When a record
// only carries a per-unit price (a receipt note that says "$0.255/oz"
// with no package size), the per-unit price is stored directly — no
// package size is ever invented to make the math work.
//
// Trust: every seeded vendor is trusted by definition — they are her
// actual suppliers (Velona, Wholesale Supplies Plus, WebstaurantStore,
// Brooksie, CandleScience, Bulk Apothecary, Bramble Berry, Mad Micas,
// Nashville Wraps, Publix, Walmart). Her named approved stores (see
// APPROVED_STORES below, plus suppliers' own Shopify storefronts) are
// verified automatically. A price from any OTHER store is allowed in,
// but it lands on the separate "Not verified" list: the comparison and
// the "cheapest" call run on verified quotes only, and an unverified
// price is never the recommended buy. It joins the comparison only
// when she marks that vendor trusted — the page's "mark trusted"
// action flags every quote from that vendor in her shop. US-only
// applies to both lists.
//
// The seed below is insert-only, legacy shop only, matched on
// material + vendor + date, and every row is read straight out of the
// receipt provenance already recorded on her materials (src/sync.js
// notes, src/costfill.js) — real prices she actually paid, with their
// real dates. Where a note gives no day, the date is null, not invented.

const { round2 } = require('./util');

// The approved store list for price checks, named by Heather on
// Dec 11, 2026 — exactly these, all US. This is the trusted-vendor
// universe for checking prices going forward. The seeded quotes below
// also include WebstaurantStore, Brooksie, Publix and LouAna: those
// stay because they are her actual recorded purchase prices (the
// "your current cost" side of the comparison is built from them),
// but they are not on the go-forward checking list.
const APPROVED_STORES = [
  'Amazon',
  'Walmart',
  'Wholesale Supplies Plus',
  'Velona',
  'Mad Micas',
  'Makesy',
  'Bulk Apothecary',
  'CandleScience',
  "Nature's Garden",
];

// A vendor counts as an approved store when it names one of the list
// above, or when it is a supplier's own Shopify storefront (Heather
// approved "Shopify stores" — suppliers selling through their own
// Shopify shops), which shows up in a vendor name mentioning Shopify.
function isApprovedStore(vendor) {
  const v = String(vendor || '').trim().toLowerCase();
  if (!v) return false;
  if (v.includes('shopify')) return true;
  return APPROVED_STORES.some(s => s.toLowerCase() === v);
}

// Convertible units. Weight and volume never convert into each other —
// a gallon of oil is not 128 weight ounces, which is exactly why the
// Velona quotes below carry their per-unit price directly ($2.40/lb).
const UNIT_KIND = {
  oz: { kind: 'weight', perBase: 1 },
  lb: { kind: 'weight', perBase: 16 },
  'fl oz': { kind: 'volume', perBase: 1 },
  gal: { kind: 'volume', perBase: 128 },
  gallon: { kind: 'volume', perBase: 128 },
};

const unitKey = u => String(u || '').trim().toLowerCase();

// Per-unit price in cents, in the material's unit, from a package
// price/size/unit — or null when it cannot be computed honestly
// (no price, no size, or units that don't convert).
function perUnitCents({ price_cents, package_size, package_unit }, materialUnit) {
  if (price_cents === null || price_cents === undefined) return null;
  const size = Number(package_size);
  if (!Number.isFinite(size) || size <= 0) return null;
  const pu = unitKey(package_unit);
  const mu = unitKey(materialUnit);
  if (!pu || !mu) return null;
  if (pu === mu) return round2(Number(price_cents) / size);
  const a = UNIT_KIND[pu];
  const b = UNIT_KIND[mu];
  if (a && b && a.kind === b.kind) {
    const sizeInMaterialUnit = (size * a.perBase) / b.perBase;
    return round2(Number(price_cents) / sizeInMaterialUnit);
  }
  return null;
}

// The cheapest quote on file for one material (quotes with a per-unit
// price only — a package-only quote can't be compared honestly).
function bestQuote(quotes) {
  let best = null;
  for (const q of quotes || []) {
    if (q.per_unit_cents === null || q.per_unit_cents === undefined) continue;
    if (!best || Number(q.per_unit_cents) < Number(best.per_unit_cents)) best = q;
  }
  return best;
}

// "18.72¢/oz" / "15¢/oz" — cents with up to two decimals, no $ rounding.
function formatPerUnit(cents, unit) {
  if (cents === null || cents === undefined || Number.isNaN(Number(cents))) return '—';
  const v = Math.round(Number(cents) * 100) / 100;
  return `${v}¢/${unit || ''}`;
}

// The one-line verdict for a material: how the best quote on file stacks
// up against the cost currently recorded in the app.
function compareSummary(material, quotes) {
  const unit = material.unit || '';
  const list = quotes || [];
  if (!list.length) return { kind: 'none', text: 'No prices checked yet.' };
  const best = bestQuote(list);
  if (!best) return { kind: 'unpriced', text: 'Quotes on file, but none with a comparable per-unit price.' };
  const current = material.cost_per_unit_cents;
  if (current === null || current === undefined) {
    return {
      kind: 'no-current', best,
      text: `No cost recorded yet — best quote on file: ${formatPerUnit(best.per_unit_cents, unit)} at ${best.vendor}.`,
    };
  }
  const diff = round2(Number(current) - Number(best.per_unit_cents));
  if (diff > 0) {
    return {
      kind: 'cheaper', best,
      text: `${formatPerUnit(diff, unit)} cheaper at ${best.vendor} (${formatPerUnit(best.per_unit_cents, unit)} vs your recorded ${formatPerUnit(current, unit)}).`,
    };
  }
  return {
    kind: 'current-best', best,
    text: 'Your current source is the cheapest on file.',
  };
}

// --- seed quotes: her real receipts, read off the material records ---
// [material name, vendor, package price cents, package size, package
//  unit, per-unit override (null = compute from the package),
//  date checked (null = the record gives no day), note]
const SEED_QUOTES = [
  // The Dec 11 receipt dig (src/costfill.js) — per-unit stored directly:
  // both Velona oils were priced by the pound off a gallon, and a gallon
  // is a volume, so no honest package conversion exists.
  ['Olive Oil (pomace)', 'Velona', 1895, 1, 'gal', 15, '2026-07-12', 'Velona order #16503 — Olive Pomace Oil (Wholesale) 1 gallon, $18.95 at the receipt rate of $2.40/lb = $0.15/oz.'],
  ['Sweet Almond Oil', 'Velona', 1895, 1, 'gal', 15, '2026-07-12', 'Velona order #16503 — Sweet Almond Oil 1 gallon, $18.95 at $2.40/lb = $0.15/oz.'],
  ['Castor Oil', 'Wholesale Supplies Plus', 2097, 7, 'lb', null, '2026-09-24', 'WSP order WSP-2648134 — Castor Oil 7 lb, $20.97 ($3.00/lb).'],
  ['Lard', 'Publix', 1500, 128, 'oz', null, '2026-12-11', 'Per Heather Dec 11, 2026 — $15 for 128 oz at Publix.'],
  // Tallows and coconut oil (src/sync.js material notes).
  ['Tallow - Butcher Boy (Webstaurant)', 'WebstaurantStore', 12649, 50, 'lb', null, '2026-10-21', 'Receipt Oct 21 2026 — Butcher Boy Beef Tallow 50 lb, $126.49.'],
  ['Tallow - Grass Fed Deodorized (Brooksie)', 'Brooksie', 6499, 14, 'lb', null, '2026-09-24', 'Brooksie Naturals via Shop, receipt Sep 24 2026 — 14 lb, $64.99.'],
  ['Tallow - Grass Fed Deodorized (Brooksie)', 'Brooksie', 3499, 7, 'lb', null, '2026-07-10', 'Brooksie receipt Jul 10 2026 — 7 lb cooking tallow, $34.99.'],
  ['Coconut Oil', 'WebstaurantStore', 6999, 35, 'lb', null, '2026-10-21', 'Receipt Oct 21 2026 — LouAna Coconut Oil 35 lb, $69.99, via WebstaurantStore.'],
  ['Coconut Oil', 'Bulk Apothecary', null, null, null, 25.5, '2026-10-19', 'Bulk Apothecary receipt Oct 19 2026 — $0.255/oz (package size not in the record, per-unit stored directly).'],
  // Everything else whose material record carries vendor + price + date.
  ['Black Heart Box - Large 9.25x8x1.25', 'Nashville Wraps', 600, 3, 'each', null, '2026-12-04', 'Invoice Dec 4 2026 — $6.00 per pack of 3.'],
  ['Black Iron Oxide Pigment', 'Mad Micas', 495, 1, 'oz', null, '2026-10-04', 'Receipt Oct 4 2026 — $4.95 / 1 oz jar.'],
  ['Cajeput Essential Oil', 'Bulk Apothecary', 602, 0.5, 'fl oz', null, '2025-12-14', 'Receipt Dec 14 2025 — $6.02 / 0.5 oz.'],
  ['Camphor Essential Oil', 'Bulk Apothecary', 773, 2, 'fl oz', null, '2025-12-14', 'Receipt Dec 14 2025 — $7.73 / 2 oz.'],
  ['Candle Lid - 70-400 Black Threaded', 'CandleScience', 838, 12, 'each', null, '2026-10-24', 'Receipt Oct 24 2026 — $8.38 / bag of 12.'],
  ['Candle Lid - Silver Metal Flat', 'CandleScience', 1175, 12, 'each', null, '2026-10-16', 'Receipt Oct 16 2026 — $11.75 / bag of 12.'],
  ['Citric Acid', 'Walmart', 700, 10, 'oz', null, null, "Heather's Sunny Side Up recipe sheet — Walmart 10 oz / $7.00."],
  ['Cotton Favor Bag 3x4 (drawstring)', 'Nashville Wraps', 300, 12, 'each', null, '2026-12-04', 'Invoice Dec 4 2026 — $3.00 per pack of 12.'],
  ['Crinkle Cut Shredded Paper 8 oz bag', 'Nashville Wraps', 500, 1, 'bag', null, '2026-12-04', 'Invoice Dec 4 2026 — $5.00 per 8 oz bag.'],
  ['Fragrance Oil - Alchemy', 'CandleScience', 1494, 4, 'fl oz', null, null, 'CandleScience receipts Oct 2026 — $14.94 / 4 oz bottle.'],
  ['Fragrance Oil - Apothecary', 'CandleScience', 1363, 4, 'fl oz', null, '2026-10-24', 'Receipt Oct 24 2026 — $13.63 / 4 oz bottle.'],
  ['Fragrance Oil - Black Currant Absinthe', 'CandleScience', 3586, 16, 'fl oz', null, '2026-10-16', 'Receipt Oct 16 2026 — $35.86 / 16 oz bottle.'],
  ['Fragrance Oil - Bohemian Rose', 'CandleScience', 349, 1, 'fl oz', null, '2026-10-16', 'Receipt Oct 16 2026 — $3.49 / 1 oz bottle.'],
  ['Fragrance Oil - Dark Orchard', 'CandleScience', 349, 1, 'fl oz', null, '2026-10-16', 'Receipt Oct 16 2026 — $3.49 / 1 oz bottle.'],
  ['Fragrance Oil - F*cking Fabulous (WSP)', 'Wholesale Supplies Plus', 2616, 8, 'fl oz', null, '2026-11-14', 'Receipt Nov 14 2026 — $26.16 / 8 fl oz.'],
  ['Fragrance Oil - Good Girl Gone Bad (WSP)', 'Wholesale Supplies Plus', 4301, 16, 'fl oz', null, '2026-11-14', 'Receipt Nov 14 2026 — $43.01 / 16 fl oz.'],
  ['Fragrance Oil - King of the North (WSP)', 'Wholesale Supplies Plus', 3603, 16, 'fl oz', null, '2026-11-14', 'Receipt Nov 14 2026 — $36.03 / 16 fl oz.'],
  ['Fragrance Oil - Moonlight Path', 'Bulk Apothecary', 684, 2, 'fl oz', null, '2026-10-19', 'Receipt Oct 19 2026 — $6.84 / 2 oz bottle.'],
  ['Fragrance Oil - One Million (WSP)', 'Wholesale Supplies Plus', 753, 1, 'fl oz', null, '2026-11-15', 'Receipt Nov 15 2026 — $7.53 / 1 fl oz.'],
  ['Fragrance Oil - Oud Wood (WSP)', 'Wholesale Supplies Plus', 978, 4, 'fl oz', null, '2026-11-15', 'Receipt Nov 15 2026 — $9.78 / 4 fl oz.'],
  ['Fragrance Oil - Silver Birch and Vetiver (WSP)', 'Wholesale Supplies Plus', 1810, 8, 'fl oz', null, '2026-11-15', 'Receipt Nov 15 2026 — $18.10 / 8 fl oz.'],
  ['Fragrance Oil - The Perfect Man (WSP)', 'Wholesale Supplies Plus', 1828, 4, 'fl oz', null, '2026-11-15', 'Receipt Nov 15 2026 — $18.28 / 4 fl oz.'],
  ['Fragrance Oil - Vampire Blood (WSP)', 'Wholesale Supplies Plus', 4301, 16, 'fl oz', null, '2026-11-14', 'Receipt Nov 14 2026 — $43.01 / 16 fl oz.'],
  ['Glow Green Pigment', 'Mad Micas', 875, 1, 'oz', null, '2026-10-04', 'Receipt Oct 4 2026 — $8.75 / 1 oz jar.'],
  ['Golden Wax 454 (coco soy)', 'Bulk Apothecary', 2544, 8, 'lb', null, '2024-09-27', 'Receipt Sep 27 2024 — $25.44 / 8 lb.'],
  ['Kraft Soap Band', 'Bulk Apothecary', 2250, 100, 'each', null, '2024-09-27', 'Receipt Sep 27 2024 — $22.50 / bag of 100.'],
  ['Lip Balm Tube (clear)', 'Bramble Berry', 949, 50, 'each', null, '2026-10-16', 'Receipt Oct 16 2026 — $9.49 / pack of 50.'],
  ['Mica - Space Walk', 'Mad Micas', 750, 1, 'oz', null, '2026-10-04', 'Receipt Oct 4 2026 — $7.50 / 1 oz jar.'],
  ['Mica - Velvet Plum', 'Mad Micas', 695, 1, 'oz', null, '2026-10-04', 'Receipt Oct 4 2026 — $6.95 / 1 oz jar.'],
  ['Mica - Zero Gravity', 'Mad Micas', 695, 1, 'oz', null, '2026-10-04', 'Receipt Oct 4 2026 — $6.95 / 1 oz jar.'],
  ['Pumice', 'Bulk Apothecary', 585, 1, 'lb', null, '2026-10-19', 'Receipt Oct 19 2026 — $5.85 / lb.'],
  ['Sapphire Glow Pigment', 'Mad Micas', 875, 1, 'oz', null, '2026-10-04', 'Receipt Oct 4 2026 — $8.75 / 1 oz jar.'],
  ['Shea Butter', 'Bulk Apothecary', 3045, 7, 'lb', null, '2024-09-27', 'Receipt Sep 27 2024 — $30.45 / 7 lb.'],
  ['Shrink Wrap Soap Band', 'Bulk Apothecary', 954, 200, 'each', null, '2024-09-02', 'Receipt Sep 2 2024 — $9.54 / 200 count.'],
  ['Silver Sheer Gusseted Bag 2.75x2.75x8', 'Nashville Wraps', 75, 10, 'each', null, '2026-12-04', 'Invoice Dec 4 2026 — $0.75 per pack of 10.'],
  ['Tissue Paper 20x30 (Nashville Wraps)', 'Nashville Wraps', 300, 24, 'sheet', null, '2026-12-04', 'Invoice Dec 4 2026 — $3.00 per 24 sheets.'],
  ['Tumbler Jar', 'CandleScience', 2365, 12, 'each', null, '2026-10-16', 'Receipt Oct 16 2026 — $23.65 / case of 12.'],
  ['Unscented Body Mist / Linen Spray Base', 'Bulk Apothecary', 1972, 1, 'gal', null, '2026-10-26', 'Receipt Oct 26 2026 — $19.72 / gallon.'],
];

const nameKey = s => String(s || '').trim().toLowerCase();
const quoteKey = (materialId, vendor, date) =>
  `${materialId}|${nameKey(vendor)}|${date || ''}`;

// Insert-only, legacy shop only, matched on material + vendor + date:
// a quote already on file — seeded or added by hand — is left exactly
// as it is, and repeat runs insert nothing.
async function seedLegacySourcingQuotes(store, legacyShop) {
  const result = { inserted: 0, skipped: [] };
  if (!legacyShop || !legacyShop.id) return result;
  const shopId = legacyShop.id;
  const mine = docs => docs.filter(d => d.shop_id === shopId);
  const materials = mine(await store.list('materials'));
  const byName = new Map(materials.map(m => [nameKey(m.name), m]));
  const existing = new Set(
    mine(await store.list('sourcing_quotes')).map(q => quoteKey(q.material_id, q.vendor, q.date_checked)),
  );
  for (const [materialName, vendor, priceCents, size, unit, perUnitOverride, date, note] of SEED_QUOTES) {
    const material = byName.get(nameKey(materialName));
    if (!material) { result.skipped.push(materialName); continue; }
    const key = quoteKey(material.id, vendor, date);
    if (existing.has(key)) continue;
    const perUnit = perUnitOverride !== null && perUnitOverride !== undefined
      ? perUnitOverride
      : perUnitCents({ price_cents: priceCents, package_size: size, package_unit: unit }, material.unit);
    const saved = await store.insert('sourcing_quotes', {
      material_id: material.id,
      vendor,
      vendor_country: 'US',
      trusted: true,
      price_cents: priceCents,
      package_size: size,
      package_unit: unit,
      per_unit_cents: perUnit,
      url: '',
      date_checked: date,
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

module.exports = {
  SEED_QUOTES, APPROVED_STORES, isApprovedStore,
  perUnitCents, bestQuote, formatPerUnit, compareSummary,
  seedLegacySourcingQuotes,
};
