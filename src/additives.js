// Blackhole Sun additives — Heather's dictated amounts (Dec 11, 2026).
//
// The Dec 8 sync (src/sync.js) deliberately left activated charcoal and
// zeolite out of Blackhole Sun's per-bar BOM: their amounts had never
// been given in any source, and nothing is invented here. On Dec 11,
// 2026 Heather dictated them at BATCH level: per 5 lb mold batch —
// zeolite 1 Tbs, mixed with the fragrance before it goes into the batch;
// activated charcoal almost 2 Tbs.
//
// What this module does, for Heather's legacy shop only, on every boot:
//  - Makes sure the two materials exist (her Master Product Tracker
//    lists both names with no cost or quantity). A missing one is added
//    with NO cost — never an invented price — so the app's "no cost yet"
//    flag names it until she gives a price. A material that already
//    exists is left exactly as it is.
//  - Records the dictated amounts verbatim on the Blackhole Sun BOM's
//    notes (appended once, never replacing anything already there).
//
// Per-bar BOM lines are NOT added, on purpose: nothing in the app
// stores how many bars a 5 lb Blackhole Sun batch yields, and no
// tablespoon-to-weight conversion for either powder is stated anywhere
// in her records — splitting tablespoons-per-batch into ounces-per-bar
// would be guessing. The amounts live at batch level until she gives
// the batch's bar count. Blackhole Sun's derived cost therefore covers
// its five priced per-bar oil lines; the two additives sit outside that
// cost (batch-level note, no per-bar amount, no price) rather than
// silently zeroing or faking it.

const ADDITIVE_MATERIALS = [
  { name: 'Activated Charcoal', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: null, notes: "Listed in Heather's Master Product Tracker (Dec 11 2026) with no cost or quantity. Price still needed from Heather." },
  { name: 'Zeolite', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: null, notes: "Listed in Heather's Master Product Tracker (Dec 11 2026) with no cost or quantity. Price still needed from Heather." },
];

const BLACKHOLE_SUN_NOTE = 'Per 5 lb mold batch: zeolite 1 Tbs, mixed with the fragrance; activated charcoal almost 2 Tbs (Heather, Dec 11, 2026).';

const nameKey = s => String(s || '').trim().toLowerCase();

async function applyBlackholeSunAdditives(store, legacyShop) {
  const result = { materialsInserted: [], noteAdded: false, bomFound: false };
  if (!legacyShop || !legacyShop.id) return result;
  const shopId = legacyShop.id;
  const mine = docs => docs.filter(d => d.shop_id === shopId);

  // The two materials exist for her shop — added uncosted if missing,
  // untouched if present.
  const byName = new Map(mine(await store.list('materials')).map(m => [nameKey(m.name), m]));
  for (const entry of ADDITIVE_MATERIALS) {
    if (byName.has(nameKey(entry.name))) continue;
    const saved = await store.insert('materials', { ...entry, lot_number: null, shop_id: shopId });
    byName.set(nameKey(entry.name), saved);
    result.materialsInserted.push(entry.name);
  }

  // The dictated amounts, on the Blackhole Sun BOM's notes. Append-once:
  // anything already in the notes (hers) stays, and a repeat run adds
  // nothing. The BOM's lines are never touched by this module.
  const bom = mine(await store.list('recipes')).find(r => nameKey(r.product_title) === 'blackhole sun');
  if (bom) {
    result.bomFound = true;
    if (!String(bom.notes || '').includes(BLACKHOLE_SUN_NOTE)) {
      const notes = [bom.notes, BLACKHOLE_SUN_NOTE].filter(Boolean).join(' ');
      await store.update('recipes', bom.id, { ...bom, notes });
      result.noteAdded = true;
    }
  }

  return result;
}

module.exports = { ADDITIVE_MATERIALS, BLACKHOLE_SUN_NOTE, applyBlackholeSunAdditives };
