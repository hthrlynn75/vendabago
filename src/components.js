// Sunny Side Up set components — Heather's count and the Set's BOM
// (Dec 14, 2026).
//
// That evening, right after the finished-soap count, Heather gave the
// component counts for the Sunny Side Up sets and stated the set's
// bill of materials:
//   - Dish brushes on hand: 31. The "Dish Brush (Sunny Side Up set)"
//     material already exists with a stale count of 2 (Dec 7) — its
//     stock_on_hand becomes 31.
//   - Ramekins on hand: 27. No Ramekin material exists yet — one is
//     created (unit "each", stock 27, NO cost: she has never given a
//     ramekin price and none is invented here).
//   - "It's BOM is soap brush and ramekin": the Sunny Side Up Set uses
//     1 dish brush and 1 ramekin per set.
//
// The Set had NO BOM record at all (only the Refill has one — the
// per-puck ingredient lines). The recipes model supports a partial
// BOM cleanly: lines whose materials have no cost make the product's
// derived cost "partial" and the app reports no usable cost rather
// than a wrong one (both components are uncosted, same as before —
// the Set's saved cost_cents is null either way). So this fill gives
// the Set a BOM holding exactly the two stocked components Heather
// named. The dish soap puck itself is NOT a BOM line: it is made from
// the Sunny Side Up batch recipe (see the Refill BOM for its per-puck
// ingredients), it is not a stocked material, and no "puck" material
// is invented to stand in for it — the BOM's notes say so plainly.
// With the BOM in place, a production run of the Set deducts 1 brush
// + 1 ramekin per set made, which is the behaviour she described.
//
// One-time, behind a meta flag, like the count load and the split
// fix: once it has run, later stock movements are the truth and a
// redeploy must never rewind them. The flag is only set when every
// piece landed — if the brush material is somehow missing, nothing is
// claimed and a later boot retries. Runs inside the tenancy
// migration, legacy shop only. Other shops' materials and BOMs are
// never read for writing and never touched.

const COMPONENTS_FLAG = 'stock_fix_2026_12_14_components';

const BRUSH_NAME = 'Dish Brush (Sunny Side Up set)';
const BRUSH_STOCK = 31;
const RAMEKIN_NAME = 'Ramekin';
const RAMEKIN_STOCK = 27;
const SET_TITLE = 'Sunny Side Up Set';

const RAMEKIN_NOTES = 'Counted by Heather, Dec 14, 2026: 27 on hand for the Sunny Side Up sets. No cost entered yet.';
const SET_BOM_NOTE = 'Per set: 1 dish brush + 1 ramekin (Heather, Dec 14, 2026). The set also holds one dish soap puck, made from the Sunny Side Up batch recipe — the puck is not a stocked material, so it has no line here.';

const nameKey = s => String(s || '').trim().toLowerCase();

async function applySunnyComponents(store, legacyShop) {
  const result = { brushSet: 0, ramekinSet: 0, ramekinInserted: 0, bomCreated: 0, bomLinesAdded: 0 };
  if (!legacyShop || !legacyShop.id) return result;
  const shopId = legacyShop.id;

  const flagKey = `${COMPONENTS_FLAG}:${shopId}`;
  if (await store.getMeta(flagKey)) return result;

  const mine = docs => docs.filter(d => d.shop_id === shopId);
  const byName = new Map(mine(await store.list('materials')).map(m => [nameKey(m.name), m]));

  // The brush material is the anchor: it is known to exist. If it is
  // somehow absent, claim nothing and let a later boot retry.
  const brush = byName.get(nameKey(BRUSH_NAME));
  if (!brush) return result;

  if (Number(brush.stock_on_hand || 0) !== BRUSH_STOCK) {
    const saved = await store.update('materials', brush.id, { ...brush, stock_on_hand: BRUSH_STOCK });
    byName.set(nameKey(BRUSH_NAME), saved);
    result.brushSet = 1;
  }

  // Ramekin: set the count on an existing record, or create the
  // material — uncosted, because no ramekin price has ever been given.
  let ramekin = byName.get(nameKey(RAMEKIN_NAME));
  if (ramekin) {
    if (Number(ramekin.stock_on_hand || 0) !== RAMEKIN_STOCK) {
      ramekin = await store.update('materials', ramekin.id, { ...ramekin, stock_on_hand: RAMEKIN_STOCK });
      byName.set(nameKey(RAMEKIN_NAME), ramekin);
      result.ramekinSet = 1;
    }
  } else {
    ramekin = await store.insert('materials', {
      name: RAMEKIN_NAME,
      unit: 'each',
      stock_on_hand: RAMEKIN_STOCK,
      reorder_point: 0,
      cost_per_unit_cents: null,
      notes: RAMEKIN_NOTES,
      lot_number: null,
      shop_id: shopId,
    });
    byName.set(nameKey(RAMEKIN_NAME), ramekin);
    result.ramekinInserted = 1;
  }

  // The Set's BOM: add the brush and ramekin lines (1 each) to the
  // existing record if there is one, or create the record holding
  // just those two lines — the Set had none. Existing lines are never
  // removed or altered.
  const bom = mine(await store.list('recipes')).find(r => nameKey(r.product_title) === nameKey(SET_TITLE));
  if (bom) {
    const lines = [...(bom.lines || [])];
    let changed = false;
    for (const m of [brush, ramekin]) {
      if (!lines.some(l => l.material_id === m.id)) {
        lines.push({ material_id: m.id, amount: 1 });
        result.bomLinesAdded += 1;
        changed = true;
      }
    }
    if (changed) await store.update('recipes', bom.id, { ...bom, lines });
  } else {
    await store.insert('recipes', {
      product_title: SET_TITLE,
      lines: [
        { material_id: brush.id, amount: 1 },
        { material_id: ramekin.id, amount: 1 },
      ],
      notes: SET_BOM_NOTE,
      shop_id: shopId,
    });
    result.bomCreated = 1;
    result.bomLinesAdded = 2;
  }

  await store.setMeta(flagKey, {
    applied_at: new Date().toISOString(),
    source: "Heather's dictation, Dec 14, 2026: 31 dish brushes, 27 ramekins; the Set's BOM is soap, brush and ramekin",
  });
  return result;
}

module.exports = { COMPONENTS_FLAG, BRUSH_NAME, RAMEKIN_NAME, SET_TITLE, applySunnyComponents };
