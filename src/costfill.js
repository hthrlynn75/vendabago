// Price fill for the materials the Dec 8 sync imported uncosted.
//
// The Dec 8 sync (src/sync.js) brought Olive Oil (pomace) and Castor Oil
// in with cost null — their prices were "pending the Amazon receipt dig"
// in Heather's records, and both sit in almost every soap BOM, so nearly
// every soap honestly reported "cost incomplete" naming them. The dig
// (Dec 11, 2026, hthrlynn75@gmail.com) found the actual emailed receipts
// — neither turned out to be Amazon, whatever Heather remembered:
//
//  - Olive Oil (pomace): Velona order #16503, Jul 12, 2026 —
//    "Olive Pomace Oil (Wholesale) - 1 gallon ($2.40 / lb)", $18.95 per
//    gallon. At the receipt's own $2.40/lb rate that is $0.15/oz
//    (15 cents), the same weight-ounce basis as the other oils here.
//  - Castor Oil: Wholesale Supplies Plus order WSP-2648134, Sep 24,
//    2026 — Castor Oil 7 lb, $20.97 ($3.00/lb). Price paid over total
//    ounces: $20.97 / 112 oz = $0.1872/oz (18.72 cents).
//
// Amazon itself was searched hard (auto-confirm, ship-confirm and
// order-update mail, plus "olive pomace" / "castor oil" anywhere in the
// mailbox) — no Amazon receipt for either oil exists; the only matches
// anywhere were the two receipts above.
//
// Lard was searched the same way and has NO emailed receipt anywhere
// (consistent with the Dec 7 note: bought at Publix in-store). Heather
// gave the price directly on Dec 11, 2026: $15 for 128 oz at Publix =
// $0.1171875/oz, stored as 11.72 cents/oz (same two-decimal rounding as
// the castor fill). With Lard priced, Asgard's Wood — the last BOM'd
// product with an unpriced ingredient — costs out complete.
//
// Like the catalog backfill and the Dec 8 sync, this runs inside the
// tenancy migration on every boot, for Heather's legacy shop only, and
// is strictly fill-in: a material's cost is set ONLY when it currently
// has none. An existing cost — hers, or a later receipt's — is never
// overwritten. The provenance note is appended to the material's notes
// (once) so the record shows where the price came from.

const COST_FILLS = [
  {
    name: 'Olive Oil (pomace)',
    cost_per_unit_cents: 15,
    note: 'Price from emailed receipt, found Dec 11 2026: Velona order #16503 (Jul 12 2026), Olive Pomace Oil (Wholesale) 1 gallon, $18.95 at the receipt rate of $2.40/lb = $0.15/oz. (The emailed receipt is Velona direct, not Amazon.)',
  },
  {
    name: 'Castor Oil',
    cost_per_unit_cents: 18.72,
    note: 'Price from emailed receipt, found Dec 11 2026: Wholesale Supplies Plus order WSP-2648134 (Sep 24 2026), Castor Oil 7 lb, $20.97 = $0.1872/oz.',
  },
  {
    name: 'Lard',
    cost_per_unit_cents: 11.72,
    note: 'Publix — $15 for 128 oz, per Heather Dec 11, 2026 = $0.1171875/oz.',
  },
];

const nameKey = s => String(s || '').trim().toLowerCase();

async function fillMissingMaterialCosts(store, legacyShop) {
  const result = { filled: [] };
  if (!legacyShop || !legacyShop.id) return result;
  const shopId = legacyShop.id;
  const materials = (await store.list('materials')).filter(m => m.shop_id === shopId);
  for (const fill of COST_FILLS) {
    const m = materials.find(x => nameKey(x.name) === nameKey(fill.name));
    if (!m) continue;
    // Fill-in only: never overwrite a cost that is already recorded.
    if (m.cost_per_unit_cents !== null && m.cost_per_unit_cents !== undefined) continue;
    const notes = m.notes && m.notes.includes(fill.note)
      ? m.notes
      : [m.notes, fill.note].filter(Boolean).join(' ');
    const saved = await store.update('materials', m.id, {
      ...m,
      cost_per_unit_cents: fill.cost_per_unit_cents,
      notes,
    });
    if (saved) result.filled.push(m.name);
  }
  return result;
}

module.exports = { COST_FILLS, fillMissingMaterialCosts };
