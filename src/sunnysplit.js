// Sunny Side Up split fix (Heather's clarification, Dec 14, 2026).
//
// The Dec 14 stock count loaded "Sunny Side Up — 9" onto a standalone
// product of that exact title, because no record with that title
// existed (only the Set and the Refill). Heather clarified the same
// evening: the 9 was the Set and the Refill combined — 5 sets and 4
// refills. This fix, for her shop only:
//   1. "Sunny Side Up Set"    stock_on_hand = 5
//   2. "Sunny Side Up Refill" stock_on_hand = 4
//   3. The standalone "Sunny Side Up" product (the one the count fill
//      created) is deleted. The Set and the Refill are never matched
//      by that title and are left in place.
// Both keep reorder_point 5, enforced separately by reorderpoints.js.
//
// One-time, behind a meta flag, like the count load itself: once it
// has run, later stock movements are the truth and a redeploy must
// never rewind them or resurrect the deleted product. The flag is
// only set when both the Set and the Refill were found, so a run that
// somehow happens before those records exist retries on a later boot
// instead of claiming a fix it did not make.
//
// Runs inside the tenancy migration, legacy shop only. Other shops'
// products are never read for writing and never touched.

const REORDER_POINT = 5;
const SUNNY_FIX_FLAG = 'stock_fix_2026_12_14_sunny';

const SET_TITLE = 'Sunny Side Up Set';
const REFILL_TITLE = 'Sunny Side Up Refill';
const STANDALONE_TITLE = 'Sunny Side Up';
const SET_STOCK = 5;
const REFILL_STOCK = 4;

const titleKey = s => String(s || '').trim().toLowerCase();

async function applySunnySplit(store, legacyShop) {
  const result = { set: 0, refill: 0, deleted: 0 };
  if (!legacyShop || !legacyShop.id) return result;
  const shopId = legacyShop.id;

  const flagKey = `${SUNNY_FIX_FLAG}:${shopId}`;
  if (await store.getMeta(flagKey)) return result;

  const mine = (await store.list('products')).filter(p => p.shop_id === shopId);
  const byTitle = new Map(mine.map(p => [titleKey(p.title), p]));
  const set = byTitle.get(titleKey(SET_TITLE));
  const refill = byTitle.get(titleKey(REFILL_TITLE));
  if (!set || !refill) return result; // retry on a later boot

  if (Number(set.stock_on_hand || 0) !== SET_STOCK || Number(set.reorder_point || 0) !== REORDER_POINT) {
    await store.update('products', set.id, {
      ...set,
      stock_on_hand: SET_STOCK,
      reorder_point: REORDER_POINT,
    });
    result.set = 1;
  }
  if (Number(refill.stock_on_hand || 0) !== REFILL_STOCK || Number(refill.reorder_point || 0) !== REORDER_POINT) {
    await store.update('products', refill.id, {
      ...refill,
      stock_on_hand: REFILL_STOCK,
      reorder_point: REORDER_POINT,
    });
    result.refill = 1;
  }

  // Delete only a product whose title is exactly "Sunny Side Up" —
  // the Set and Refill have different titles and cannot match this.
  const standalone = byTitle.get(titleKey(STANDALONE_TITLE));
  if (standalone && String(standalone.title || '').trim() === STANDALONE_TITLE) {
    await store.remove('products', standalone.id);
    result.deleted = 1;
  }

  await store.setMeta(flagKey, {
    applied_at: new Date().toISOString(),
    source: "Heather's clarification, Dec 14, 2026: the Sunny Side Up 9 was Set 5 + Refill 4",
  });
  return result;
}

module.exports = { SUNNY_FIX_FLAG, applySunnySplit };
