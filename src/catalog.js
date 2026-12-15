// Legacy-shop catalog backfill.
//
// Heather's real product list, from her finished-stock count dictated
// Dec 8, 2026 (~/workspace/vendabago-stock-count-dec8.md, 36 products),
// plus two products that exist only as order lines so far (the Sunny Side
// Up Set and the Lapis Lazuli Bracelet — stock was never counted for
// either, so they start at 0 and are flagged in the build report).
//
// Prices are her even-dollar prices: soaps $8, candles $16, sprays $14,
// oils $10, Sacred Armor $12, balms $14, lip balm / inhaler / wax melts $4,
// Sunny Side Up Set $20 / Refill $8, bracelet $8. Costs are NOT set here:
// a product's cost is derived from its recipe (see logic.js) — never
// invented, never hand-copied.
//
// `aliases` are the raw marketplace listing titles her orders actually
// carry, so order lines match the clean product record (matching itself
// lives in logic.titleResolver). One order title is deliberately NOT
// aliased: "Krampusnaucht Wrapping Paper" (a Printify product with no
// record here). The Blackhole Sun TikTok title below was confirmed by
// Heather on Dec 11, 2026 — TikTok renamed the listing on its side.
//
// The backfill runs inside the tenancy migration for the legacy shop only:
// it inserts records whose clean title is missing, so it is idempotent
// across redeploys and never overwrites anything Heather adds or edits by
// hand. The one exception: for a record that already exists, the backfill
// merges in any catalog aliases the record is missing (aliases confirmed
// after the record was created). The merge only ever ADDS an alias — it
// never removes one, never duplicates one, and changes no other field.

const fs = require('fs');
const path = require('path');
const { tierPrices } = require('./util');

const SOAP = 800, CANDLE = 1600, SPRAY = 1400, OIL = 1000, BALM = 1400, SMALL = 400;

const CATALOG = [
  // Soaps — $8
  { title: 'Autumn Walk Home', stock: 1, retail_cents: SOAP },
  { title: 'Crimson Moon', stock: 3, retail_cents: SOAP },
  { title: 'Velvet Rebellion', stock: 3, retail_cents: SOAP },
  { title: "Asgard's Wood", stock: 10, retail_cents: SOAP },
  {
    title: 'The GOAT', stock: 10, retail_cents: SOAP,
    aliases: ['The original GOAT- Big Lather Tallow Soap: Sandalwood and Patchouli Handmade Hot Process Bar'],
  },
  { title: 'Grease Beast', stock: 12, retail_cents: SOAP },
  { title: 'Honey Hush', stock: 3, retail_cents: SOAP },
  {
    title: 'Blackhole Sun', stock: 12, retail_cents: SOAP,
    aliases: ['Botanical Handmade Soap Bar, Small Batch Artisan Soap, Blackhole Sun by Mystic Goat Farms'],
  },
  { title: 'The Naughty List', stock: 3, retail_cents: SOAP },
  { title: 'Old Soul Sandalwood', stock: 1, retail_cents: SOAP },
  { title: 'Moonlit Lavender', stock: 8, retail_cents: SOAP },
  { title: 'Sakura Moon', stock: 0, retail_cents: SOAP },
  { title: 'Christmas Spell', stock: 6, retail_cents: SOAP },
  // Candles — $16
  { title: 'Crimson Moon Candle', stock: 3, retail_cents: CANDLE },
  { title: 'Velvet Rebellion Candle', stock: 2, retail_cents: CANDLE },
  { title: "Asgard's Wood Candle", stock: 3, retail_cents: CANDLE },
  { title: 'The Naughty List Candle', stock: 2, retail_cents: CANDLE },
  { title: 'The Goat Who Stole Christmas Candle', stock: 4, retail_cents: CANDLE },
  {
    title: 'Christmas Spell Candle', stock: 0, retail_cents: CANDLE,
    aliases: ['Christmas Spell Candle | Pine Cinnamon Orange Clove Vanilla | 8 oz Organic Soy Wood Wick'],
  },
  // Room sprays — $14
  { title: 'Dark Garden Room Spray', stock: 8, retail_cents: SPRAY },
  { title: 'Ivory Moon Room Spray', stock: 8, retail_cents: SPRAY },
  // Essential oils — $10
  { title: 'Open Sky Essential Oil', stock: 12, retail_cents: OIL },
  {
    title: 'Citrus Spell Essential Oil', stock: 12, retail_cents: OIL,
    aliases: ['Citrus Spell Essential Oil Blend, Orange Grapefruit Lemon Spearmint Aromatherapy (10 mL)'],
  },
  { title: 'Mystic Calm Lavender Essential Oil', stock: 9, retail_cents: OIL },
  // Balms and small goods
  { title: 'Sacred Armor', stock: 16, retail_cents: 1200 },
  { title: 'Bug Balm', stock: 8, retail_cents: BALM },
  { title: 'Mystic Mend', stock: 8, retail_cents: BALM },
  {
    title: 'Mellow Goat', stock: 8, retail_cents: BALM,
    aliases: ['The Mellow Goat Magnesium Balm'],
  },
  { title: 'The Frosted Goat', stock: 20, retail_cents: SMALL },
  { title: 'Eucalyptus Mint Nasal Inhaler', stock: 10, retail_cents: SMALL },
  // Dish soap
  { title: 'Sunny Side Up Refill', stock: 12, retail_cents: 800 },
  {
    title: 'Sunny Side Up Set', stock: 0, retail_cents: 2000, stock_uncounted: true,
    aliases: ['Sunny Side Up Solid Dish Soap | Lemon Sweet Orange, Zero Waste Kitchen Starter Set'],
  },
  // Wax melts — $4
  { title: 'Silent Night Wax Melts', stock: 2, retail_cents: SMALL },
  { title: 'Midnight Yule Wax Melts', stock: 1, retail_cents: SMALL },
  { title: 'Christmas Spell Wax Melts', stock: 6, retail_cents: SMALL },
  { title: 'Sugar Plum Wax Melts', stock: 9, retail_cents: SMALL },
  { title: "Asgard's Wood Wax Melts", stock: 6, retail_cents: SMALL },
  // Jewelry — stock never counted, starts at 0
  { title: 'Lapis Lazuli Bracelet', stock: 0, retail_cents: 800, stock_uncounted: true },
];

function seedPricing() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seed', 'pricing.json'), 'utf8'));
  } catch {
    return {};
  }
}

async function backfillLegacyCatalog(store, legacyShop) {
  if (!legacyShop || !legacyShop.id) return { inserted: 0, aliasesAdded: 0 };
  const mine = (await store.list('products')).filter(p => p.shop_id === legacyShop.id);
  const byTitle = new Map(mine.map(p => [String(p.title || '').trim().toLowerCase(), p]));
  const pricing = (await store.getMeta('pricing:' + legacyShop.id)) || seedPricing();
  let inserted = 0;
  for (const entry of CATALOG) {
    if (byTitle.has(entry.title.trim().toLowerCase())) continue;
    const tiers = tierPrices(entry.retail_cents, pricing);
    const saved = await store.insert('products', {
      title: entry.title,
      aliases: entry.aliases || [],
      cost_cents: null,
      retail_cents: entry.retail_cents,
      friends_cents: tiers.friends,
      wholesale_cents: tiers.wholesale,
      tier1_cents: tiers.tier1,
      tier2_cents: tiers.tier2,
      tier3_cents: tiers.tier3,
      weight_oz: null,
      stock_on_hand: entry.stock,
      reorder_point: 5,
      shop_id: legacyShop.id,
    });
    byTitle.set(entry.title.trim().toLowerCase(), saved);
    inserted += 1;
  }
  // Alias merge: a record created before one of its aliases was confirmed
  // (e.g. Blackhole Sun's TikTok title) still needs that alias, or its
  // orders stop matching. Add only the aliases the record is missing —
  // never remove, never duplicate, never touch any other field, so a
  // record Heather edited by hand keeps everything but gains the alias.
  let aliasesAdded = 0;
  for (const entry of CATALOG) {
    if (!entry.aliases || !entry.aliases.length) continue;
    const record = byTitle.get(entry.title.trim().toLowerCase());
    if (!record) continue;
    const current = Array.isArray(record.aliases) ? record.aliases : [];
    const missing = entry.aliases.filter(a => !current.includes(a));
    if (!missing.length) continue;
    await store.update('products', record.id, { ...record, aliases: [...current, ...missing] });
    aliasesAdded += missing.length;
  }
  return { inserted, aliasesAdded };
}

module.exports = { CATALOG, backfillLegacyCatalog };
