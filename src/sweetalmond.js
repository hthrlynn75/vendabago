// Sweet Almond Oil — a material Heather uses (The Frosted Goat lip
// balm, Mellow Goat) that never got a material record. The Dec 11, 2026
// receipt dig turned up its price as a by-catch on the same Velona
// order that priced her olive oil, and Heather confirmed on Dec 11,
// 2026 that it should be added.
//
//  - Velona order #16503, Jul 12, 2026 — Sweet Almond Oil, 1 gallon,
//    $18.95, at the receipt's $2.40/lb rate = $0.15/oz (15 cents), the
//    same weight-ounce basis as the other oils in the app.
//
// Like the catalog backfill, the Dec 8 sync and the additives module,
// this runs inside the tenancy migration on every boot, for Heather's
// legacy shop only, and is strictly insert-only: if a Sweet Almond Oil
// material already exists — hers, added by hand — it is left exactly
// as it is, cost, stock and notes untouched.
//
// Stock is recorded as 0 / not recorded: the gallon was bought in July
// 2026 and how much is left is unknown — claiming 128 oz on hand would
// be inventing inventory. No BOM in the app uses sweet almond oil yet
// (The Frosted Goat and Mellow Goat have no BOMs here), so this record
// changes no product's cost; it is the priced material those recipes
// will draw on when their BOMs are built.

const SWEET_ALMOND_OIL = {
  name: 'Sweet Almond Oil',
  unit: 'oz',
  stock_on_hand: 0,
  reorder_point: 0,
  cost_per_unit_cents: 15,
  notes: 'Velona order #16503, Jul 12, 2026 — 1 gallon $18.95 ($2.40/lb) = $0.15/oz. Stock on hand not recorded.',
};

const nameKey = s => String(s || '').trim().toLowerCase();

async function addSweetAlmondOil(store, legacyShop) {
  const result = { inserted: false };
  if (!legacyShop || !legacyShop.id) return result;
  const shopId = legacyShop.id;
  const mine = (await store.list('materials')).filter(m => m.shop_id === shopId);
  if (mine.some(m => nameKey(m.name) === nameKey(SWEET_ALMOND_OIL.name))) return result;
  const saved = await store.insert('materials', { ...SWEET_ALMOND_OIL, lot_number: null, shop_id: shopId });
  result.inserted = !!saved;
  return result;
}

module.exports = { SWEET_ALMOND_OIL, addSweetAlmondOil };
