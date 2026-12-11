// Legacy-shop Dec 8 data sync.
//
// Heather's real working data — materials with receipt costs, her soap
// recipe library, and the per-bar bills of materials — was entered on
// Dec 7–8, 2026 into the order-hub Space, but the standalone app was
// seeded from an earlier (Dec 7) export, so none of it ever arrived here
// and no product could cost itself. This module imports that Dec 8 data
// for Heather's legacy shop only, from the Space records (read back
// through the Space's own list actions on Dec 11, 2026), cross-checked
// against ~/workspace/goals/vendly-order-app/files/vendabago-cost-prices.csv
// and the three recipe-card PDFs she sent (Big Lather, Grease Beast,
// Sunny Side Up), which agree with the Space figures.
//
// Like the catalog backfill (src/catalog.js), the sync runs inside the
// tenancy migration on every boot and is insert-only: it matches by name
// (materials, soap recipes) or product title (BOMs) and inserts only what
// is missing, so it never duplicates and never overwrites a record
// Heather added or edited by hand. One narrow exception, below: the
// app's own untouched seed Coconut Oil.
//
// Costs are copied exactly as recorded — in cents per unit, Space values
// where the CSV rounds differently (the Space is the newer record).
// Materials whose price was never found keep cost null so the app's
// "no cost yet" flag names them; nothing is invented. Olive Oil (pomace)
// and Castor Oil are among the unpriced in this data — both sit in
// almost every soap BOM. Their receipt prices were found in the Dec 11
// dig and are filled in separately (fill-only, never overwriting) by
// src/costfill.js; Lard's price came from Heather herself on Dec 11
// (Publix, $15 for 128 oz) and is filled by src/costfill.js the same way.
//
// BOMs are stored under the standalone app's clean product titles
// ("The GOAT", not the Space's "The GOAT Soap") so they match product
// records exactly; the amounts and material choices are the Dec 8 ones,
// including the two tallows: The GOAT uses the Brooksie grass-fed tallow,
// the other HP/CP bars use Butcher Boy, and Asgard's Wood uses lard.
//
// Dec 11 additions — documents Heather sent that morning, folded in
// where they speak (her own documents outrank earlier summaries):
//  - Her 224 oz master batch sheet: the same oil blend as Big Lather,
//    sized for 224 fl oz of mold capacity. Added as its OWN recipe —
//    not merged into Big Lather or the HP base.
//  - The Dark Garden spray batch recipe (PDF): a per-bottle BOM for
//    Dark Garden Room Spray. Its "Rose fragrance oil" is her Bohemian
//    Rose — the only rose fragrance oil in her records.
// The three Concept-to-Launch docs (Blackhole Sun, Honey Hush, Year of
// the Goat) and the Master Product Tracker turned out to be blank
// templates — no formula amounts or costs filled in anywhere — so they
// added nothing, and Blackhole Sun's charcoal + zeolite amounts were
// unstated in every source at sync time. Heather dictated them later on
// Dec 11 (per 5 lb mold batch: zeolite 1 Tbs mixed with the fragrance,
// activated charcoal almost 2 Tbs); they are recorded at batch level by
// src/additives.js, not as per-bar lines here. The Whipped Shea Body Butter sheet has full
// amounts but is not imported: the soap library's data model is
// soap-only (oils + lye calculation) and a body butter is not a soap.

// --- materials (Space records, Dec 8) ---

const MATERIALS = [
  { name: 'Black Heart Box - Large 9.25x8x1.25', unit: 'each', stock_on_hand: 9, reorder_point: 0, cost_per_unit_cents: 200, notes: 'Nashville Wraps invoice Dec 4 2026: $6.00 per pack of 3 = $2.00/box. Stock not entered.' },
  { name: 'Black Iron Oxide Pigment', unit: 'oz', stock_on_hand: 3, reorder_point: 0, cost_per_unit_cents: 495, notes: 'Mad Micas receipt Oct 4 2026: $4.95 / 1 oz jar. Stock not entered.' },
  { name: 'Cajeput Essential Oil', unit: 'fl oz', stock_on_hand: 1, reorder_point: 0, cost_per_unit_cents: 1204, notes: 'Bulk Apothecary receipt Dec 14 2025: $6.02 / 0.5 oz. Stock not entered.' },
  { name: 'Camphor Essential Oil', unit: 'fl oz', stock_on_hand: 1, reorder_point: 0, cost_per_unit_cents: 387, notes: 'Bulk Apothecary receipt Dec 14 2025: $7.73 / 2 oz. Stock not entered.' },
  { name: 'Candle Lid - 70-400 Black Threaded', unit: 'each', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 70, notes: 'CandleScience receipt Oct 24 2026: $8.38 / bag of 12. Stock not entered.' },
  { name: 'Candle Lid - Silver Metal Flat', unit: 'each', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 98, notes: 'CandleScience receipt Oct 16 2026: $11.75 / bag of 12. Stock not entered.' },
  { name: 'Castor Oil', unit: 'oz', stock_on_hand: 60, reorder_point: 0, cost_per_unit_cents: null, notes: 'Sourced from Amazon per Heather Dec 7 2026. Price pending receipt.' },
  { name: 'Citric Acid', unit: 'oz', stock_on_hand: 4, reorder_point: 0, cost_per_unit_cents: 70, notes: "Heather's Sunny Side Up recipe sheet: Walmart 10 oz / $7.00 = $0.70/oz. Stock not entered." },
  { name: 'Coconut Oil', unit: 'oz', stock_on_hand: 300, reorder_point: 64, cost_per_unit_cents: 13, notes: 'LouAna via WebstaurantStore, receipt Oct 21 2026: $69.99 / 35 lb = $0.125/oz. Also Bulk Apothecary Oct 19 2026: $0.255/oz. Heather confirmed Dec 7 2026 to use the newest receipt (replaced $1.20/oz).' },
  { name: 'Cotton Favor Bag 3x4 (drawstring)', unit: 'each', stock_on_hand: 12, reorder_point: 4, cost_per_unit_cents: 25, notes: 'Nashville Wraps invoice Dec 4 2026: $3.00 per pack of 12 = $0.25/bag. Stock not entered.' },
  { name: 'Crinkle Cut Shredded Paper 8 oz bag', unit: 'bag', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 500, notes: 'Nashville Wraps invoice Dec 4 2026: $5.00 per 8 oz bag. Colors bought: black, fuchsia, purple. Stock not entered.' },
  { name: 'Dish Brush (Sunny Side Up set)', unit: 'each', stock_on_hand: 2, reorder_point: 8, cost_per_unit_cents: null, notes: 'Heather reported Dec 7 2026: 2 left after selling 6 sets over the weekend. No receipt found yet, so no cost entered.' },
  { name: 'Fragrance Oil - Alchemy', unit: 'fl oz', stock_on_hand: 6, reorder_point: 2, cost_per_unit_cents: 374, notes: 'CandleScience receipts Oct 2026: $14.94 / 4 oz bottle. Stock not entered.' },
  { name: 'Fragrance Oil - Apothecary', unit: 'fl oz', stock_on_hand: 2, reorder_point: 2, cost_per_unit_cents: 341, notes: 'CandleScience receipt Oct 24 2026: $13.63 / 4 oz bottle. Stock not entered.' },
  { name: 'Fragrance Oil - Black Currant Absinthe', unit: 'fl oz', stock_on_hand: 8, reorder_point: 4, cost_per_unit_cents: 224, notes: 'CandleScience receipt Oct 16 2026: $35.86 / 16 oz bottle. Stock not entered.' },
  { name: 'Fragrance Oil - Bohemian Rose', unit: 'fl oz', stock_on_hand: 0.5, reorder_point: 4, cost_per_unit_cents: 349, notes: 'CandleScience receipt Oct 16 2026: $3.49 / 1 oz bottle. Stock not entered.' },
  { name: 'Fragrance Oil - Dark Orchard', unit: 'fl oz', stock_on_hand: 6, reorder_point: 3, cost_per_unit_cents: 349, notes: 'CandleScience receipt Oct 16 2026: $3.49 / 1 oz bottle. Stock not entered.' },
  { name: 'Fragrance Oil - F*cking Fabulous (WSP)', unit: 'fl oz', stock_on_hand: 8, reorder_point: 2, cost_per_unit_cents: 327, notes: 'Wholesale Supplies Plus receipt Nov 14 2026: $26.16 / 8 fl oz. Stock not entered.' },
  { name: 'Fragrance Oil - Good Girl Gone Bad (WSP)', unit: 'fl oz', stock_on_hand: 16, reorder_point: 6, cost_per_unit_cents: 269, notes: 'Wholesale Supplies Plus receipt Nov 14 2026: $43.01 / 16 fl oz. Velvet Rebellion scent. Stock not entered.' },
  { name: 'Fragrance Oil - King of the North (WSP)', unit: 'fl oz', stock_on_hand: 16, reorder_point: 8, cost_per_unit_cents: 225, notes: "Wholesale Supplies Plus receipt Nov 14 2026: $36.03 / 16 fl oz. Northman - Asgard's Wood scent. Stock not entered." },
  { name: 'Fragrance Oil - Moonlight Path', unit: 'fl oz', stock_on_hand: 2, reorder_point: 0, cost_per_unit_cents: 342, notes: 'Bulk Apothecary receipt Oct 19 2026: $6.84 / 2 oz bottle. Stock not entered.' },
  { name: 'Fragrance Oil - One Million (WSP)', unit: 'fl oz', stock_on_hand: 4, reorder_point: 2, cost_per_unit_cents: 753, notes: 'Wholesale Supplies Plus receipt Nov 15 2026: $7.53 / 1 fl oz. Stock not entered.' },
  { name: 'Fragrance Oil - Oud Wood (WSP)', unit: 'fl oz', stock_on_hand: 4, reorder_point: 2, cost_per_unit_cents: 245, notes: 'Wholesale Supplies Plus receipt Nov 15 2026: $9.78 / 4 fl oz. Midnight Yule melt scent. Stock not entered.' },
  { name: 'Fragrance Oil - Silver Birch and Vetiver (WSP)', unit: 'fl oz', stock_on_hand: 4, reorder_point: 2, cost_per_unit_cents: 226, notes: 'Wholesale Supplies Plus receipt Nov 15 2026: $18.10 / 8 fl oz. Stock not entered.' },
  { name: 'Fragrance Oil - The Perfect Man (WSP)', unit: 'fl oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 457, notes: 'Wholesale Supplies Plus receipt Nov 15 2026: $18.28 / 4 fl oz. Stock not entered.' },
  { name: 'Fragrance Oil - Vampire Blood (WSP)', unit: 'fl oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 269, notes: 'Wholesale Supplies Plus receipt Nov 14 2026: $43.01 / 16 fl oz. Crimson Moon scent. Stock not entered.' },
  { name: 'Glow Green Pigment', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 875, notes: 'Mad Micas receipt Oct 4 2026: $8.75 / 1 oz jar. Stock not entered.' },
  { name: 'Golden Wax 454 (coco soy)', unit: 'lb', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 318, notes: 'Bulk Apothecary receipt Sep 27 2024: $25.44 / 8 lb. Stock not entered.' },
  { name: 'Kraft Soap Band', unit: 'each', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 23, notes: 'Bulk Apothecary receipt Sep 27 2024: $22.50 / bag of 100. Stock not entered.' },
  { name: 'Lard', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: null, notes: 'Bought at Publix in-store per Heather Dec 7 2026. Price pending from Heather.' },
  { name: 'Lip Balm Tube (clear)', unit: 'each', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 19, notes: 'Bramble Berry receipt Oct 16 2026: $9.49 / pack of 50. Stock not entered.' },
  { name: 'Mica - Space Walk', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 750, notes: 'Mad Micas receipt Oct 4 2026: $7.50 / 1 oz jar. Stock not entered.' },
  { name: 'Mica - Velvet Plum', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 695, notes: 'Mad Micas receipt Oct 4 2026: $6.95 / 1 oz jar. Stock not entered.' },
  { name: 'Mica - Zero Gravity', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 695, notes: 'Mad Micas receipt Oct 4 2026: $6.95 / 1 oz jar. Stock not entered.' },
  { name: 'Olive Oil (pomace)', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: null, notes: 'Sourced from Amazon per Heather Dec 7 2026. Price pending receipt.' },
  { name: 'Palm Oil', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 25, notes: "Heather's Sunny Side Up recipe sheet: 5 lb / $20.00 = $0.25/oz. Stock not entered." },
  { name: 'Pumice', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 37, notes: 'Bulk Apothecary receipt Oct 19 2026: $5.85 / lb. Cost entered from receipt; stock not entered.' },
  { name: 'Sapphire Glow Pigment', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 875, notes: 'Mad Micas receipt Oct 4 2026: $8.75 / 1 oz jar. Stock not entered.' },
  { name: 'Shea Butter', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 27, notes: 'Bulk Apothecary receipt Sep 27 2024: $30.45 / 7 lb = $4.35/lb. Cost entered from receipt; stock not entered.' },
  { name: 'Shrink Wrap Soap Band', unit: 'each', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 5, notes: 'Bulk Apothecary receipt Sep 2 2024: $9.54 / 200 count. Stock not entered.' },
  { name: 'Silver Sheer Gusseted Bag 2.75x2.75x8', unit: 'each', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 8, notes: 'Nashville Wraps invoice Dec 4 2026: $0.75 per pack of 10 = $0.075/bag. Stock not entered.' },
  { name: 'Tallow - Butcher Boy (Webstaurant)', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 16, notes: 'WebstaurantStore receipt Oct 21 2026: Butcher Boy Beef Tallow 50 lb, $126.49 = $2.53/lb. Stock not entered.' },
  { name: 'Tallow - Grass Fed Deodorized (Brooksie)', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 29, notes: 'Brooksie Naturals via Shop, receipt Sep 24 2026: 14 lb, $64.99 = $4.64/lb. Also Brooksie Jul 10 2026: 7 lb cooking tallow $34.99 ($5.00/lb). Stock not entered.' },
  { name: 'Tissue Paper 20x30 (Nashville Wraps)', unit: 'sheet', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 13, notes: 'Nashville Wraps invoice Dec 4 2026: $3.00 per 24 sheets = $0.125/sheet. Colors bought: black, cerise pink, lavender, turquoise. Stock not entered.' },
  { name: 'Tumbler Jar', unit: 'each', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 197, notes: 'CandleScience receipt Oct 16 2026: $23.65 / case of 12 (email does not state jar size). Stock not entered.' },
  { name: 'Unscented Body Mist / Linen Spray Base', unit: 'fl oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: 15, notes: 'Bulk Apothecary receipt Oct 26 2026: $19.72 / gallon. Cost entered from receipt; stock not entered.' },
  // Known price gaps from the Dec 7 fill-in sheet (vendabago-cost-prices.csv):
  // in-store purchases with no receipt anywhere. Imported with NO cost so
  // the app flags them by name; prices are Heather's to give.
  { name: 'Witch Hazel', unit: 'fl oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: null, notes: 'Bought at Dollar General in-store per Heather Dec 7 2026. Price/size still needed from Heather.' },
  { name: 'Arnica Flowers', unit: 'oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: null, notes: 'Bought at a Mexican store per Heather Dec 7 2026 — she infuses her own arnica oil from the flowers. Price/size still needed from Heather.' },
  { name: 'Geranium Essential Oil', unit: 'fl oz', stock_on_hand: 0, reorder_point: 0, cost_per_unit_cents: null, notes: 'Bought at Hobby Lobby in-store per Heather Dec 7 2026 (for Mellow Goat). Price still needed from Heather.' },
];

// The standalone app's seed carried one material: a Coconut Oil at the
// stale $1.20/oz Heather replaced on Dec 7 (see its Space note above).
// If — and only if — the live record still matches that untouched seed
// exactly, it was never a record she entered or edited in this app, and
// the sync corrects it to the Dec 8 record. Any difference at all means
// she touched it, and it is left alone like everything else.
const SEED_COCONUT = { name: 'Coconut Oil', unit: 'oz', stock_on_hand: 300, reorder_point: 50, cost_per_unit_cents: 120, notes: 'Bulk Apothecary' };

function isUntouchedSeedCoconut(m) {
  return m
    && m.name === SEED_COCONUT.name
    && m.unit === SEED_COCONUT.unit
    && Number(m.stock_on_hand) === SEED_COCONUT.stock_on_hand
    && Number(m.reorder_point) === SEED_COCONUT.reorder_point
    && Number(m.cost_per_unit_cents) === SEED_COCONUT.cost_per_unit_cents
    && m.notes === SEED_COCONUT.notes
    && (m.lot_number === null || m.lot_number === undefined);
}

// --- soap recipes (Space library records, Dec 8; cards agree) ---

const SOAP_RECIPES = [
  {
    name: 'Master Base — Hot Process (32 oz oils)', method: 'hot_process',
    oils: [
      { name: 'Tallow', ounces: 10, sap_naoh: 0.14 },
      { name: 'Olive oil', ounces: 10, sap_naoh: 0.135 },
      { name: 'Coconut oil', ounces: 8, sap_naoh: 0.183 },
      { name: 'Castor oil', ounces: 4, sap_naoh: 0.128 },
    ],
    superfat_pct: 5, water_pct_of_oils: 38, fragrance: '',
    notes: "Master-batch base for the hot-process bars (oils only — never master-batch lye or water). Batch-note reference: 4.47 oz NaOH + 12.16 oz water per 32 oz oils. Exceptions: Asgard's Wood uses lard in place of tallow; Blackhole Sun is cold process with activated charcoal + zeolite. Always verify lye with the calculator before a production batch.",
  },
  {
    name: 'Big Lather — Cold Process Master Base (8L mold)', method: 'cold_process',
    oils: [
      { name: 'Beef tallow', ounces: 76, sap_naoh: 0.1405 },
      { name: 'Coconut oil', ounces: 47.5, sap_naoh: 0.183 },
      { name: 'Olive oil', ounces: 41.8, sap_naoh: 0.135 },
      { name: 'Shea butter', ounces: 15.2, sap_naoh: 0.128 },
      { name: 'Castor oil', ounces: 9.5, sap_naoh: 0.128 },
    ],
    superfat_pct: 5, water_pct_of_oils: 14.1, fragrance: '',
    notes: "Heather's own CP master base, from her Big Lather recipe card (sent Dec 8 2026). 190 oz oils for the 8-liter mold. Lye worked as a 50/50 premixed NaOH solution: 53.52 oz total (26.76 oz NaOH + 26.76 oz water). Card's own warning: lye amount is scaled from a saved formula, not independently verified — recalculate before use. Process, then add soap-specific color and scent.",
  },
  {
    name: 'Grease Beast — Cold Process Mechanic Soap (double batch, 24 bars)', method: 'cold_process',
    oils: [
      { name: 'Coconut oil', ounces: 46, sap_naoh: 0.183 },
      { name: 'Olive oil', ounces: 14, sap_naoh: 0.134 },
      { name: 'Castor oil', ounces: 4, sap_naoh: 0.128 },
    ],
    superfat_pct: 15, water_pct_of_oils: 30.5,
    fragrance: 'Smoked Quartz & Leather fragrance oil, 1.30 oz per double batch (about 2% of oil weight)',
    notes: "Heather's own Grease Beast recipe card (sent Dec 8 2026). Double batch: 24 round 4 oz bars, 2 molds of 12. Oils total 64 oz — no tallow, no shea. Lye: 18.40 oz of 50% premixed NaOH solution (9.20 oz NaOH + 9.20 oz water) plus 10.32 oz additional distilled water; total water 19.52 oz. Add fine pumice 1.28 oz dispersed in a little batter at trace. Cure 4-6 weeks. Card's own warnings: superfat approx 15% from typical SAP values — recheck in a trusted lye calculator with exact oils, and confirm the premix is truly 50% NaOH by weight before making.",
  },
  {
    // Heather's 224 oz master batch sheet (sent Dec 11 2026). Same oil
    // blend and percentages as Big Lather, scaled for molds holding
    // 224 fl oz total — the sheet's own basis is the 48 fl oz mold
    // recipe (36 oz oils + 10.14 oz of 50% lye solution) x 4.6667. Kept
    // as its own recipe, per the sheet: it is the unscented/uncolored
    // master base the Autumn Walk Home / Black Hole Sun bars are built
    // on, divided and finished per soap.
    name: 'Master Soap Base — 224 fl oz Mold (168 oz oils)', method: 'cold_process',
    oils: [
      { name: 'Beef tallow', ounces: 67.2, sap_naoh: 0.1405 },
      { name: 'Coconut oil', ounces: 42, sap_naoh: 0.183 },
      { name: 'Olive oil', ounces: 36.96, sap_naoh: 0.135 },
      { name: 'Shea butter', ounces: 13.44, sap_naoh: 0.128 },
      { name: 'Castor oil', ounces: 8.4, sap_naoh: 0.128 },
    ],
    superfat_pct: 5, water_pct_of_oils: 14.1, fragrance: '',
    notes: "Heather's 224 oz master batch sheet (sent Dec 11 2026), based on the established Autumn Walk Home / Black Hole Sun base: 168.00 oz oils + 47.32 oz of 50% premixed NaOH solution (23.66 oz NaOH + 23.66 oz water), no additional water, 5% superfat — 215.32 oz total base batter. Same oil blend as Big Lather at a different scale (molds holding 224 fl oz total). Use as the unscented/uncolored master base: divide the finished base among individual soap batches, then add each soap's fragrance, colorants, zeolite, charcoal, honey, or other additives separately. Sheet's own safety check: it is a direct scale-up of the saved 36 oz oil formula — independently verify the lye amount in a trusted soap calculator for these exact oils and 5% superfat before making the batch.",
  },
  {
    name: 'Sunny Side Up — Cold Process Dish Soap (24 pucks)', method: 'cold_process',
    oils: [
      { name: 'Coconut oil', ounces: 30.65, sap_naoh: 0.183 },
      { name: 'Palm oil', ounces: 11.79, sap_naoh: 0.141 },
      { name: 'Castor oil', ounces: 4.72, sap_naoh: 0.128 },
    ],
    superfat_pct: 2, water_pct_of_oils: 35.1,
    fragrance: 'Lemon EO 0.35 oz + Sweet Orange EO 0.35 oz + Sunflower FO 1.00 oz per batch',
    notes: "Heather's own Sunny Side Up project sheet (sent Dec 8 2026). Vegan dish soap — no tallow. 47.16 oz oils, 24 pucks per batch. Lye: 16.34 oz of 50% premixed NaOH solution (sheet figure: 8.17 oz NaOH) plus 8.40 oz additional distilled water with 0.71 oz citric acid and about 3 tsp granulated sugar dissolved in it. Yellow mica 0.50 oz. Superfat 2%. Her sheet's hard cost: about $21.25 per batch / $0.89 per puck before labor and fees. Verify lye in a trusted calculator before making.",
  },
];

// --- bills of materials (Dec 8, per bar / per puck) ---
// Lines are [material name, amount per unit] in the app's material units
// (oz for all of these). Blackhole Sun also uses activated charcoal +
// zeolite, but their amounts were never given — those lines are NOT
// added (nothing invented); the gap is Heather's to dictate. (She
// dictated them on Dec 11 at batch level — per 5 lb mold batch — and
// src/additives.js records them on the BOM's notes; per-bar lines still
// wait on the batch's bar count, so they are not added here either.)

const HP_LINES = tallow => [
  [tallow, 1], ['Olive Oil (pomace)', 1], ['Coconut Oil', 0.8], ['Castor Oil', 0.4],
];
const CP_LINES = [
  ['Tallow - Butcher Boy (Webstaurant)', 1.28], ['Coconut Oil', 0.8],
  ['Olive Oil (pomace)', 0.704], ['Shea Butter', 0.256], ['Castor Oil', 0.16],
];

const BOMS = [
  { product_title: 'The GOAT', lines: HP_LINES('Tallow - Grass Fed Deodorized (Brooksie)') },
  { product_title: 'Honey Hush', lines: HP_LINES('Tallow - Butcher Boy (Webstaurant)') },
  { product_title: 'Old Soul Sandalwood', lines: HP_LINES('Tallow - Butcher Boy (Webstaurant)') },
  { product_title: 'Moonlit Lavender', lines: HP_LINES('Tallow - Butcher Boy (Webstaurant)') },
  { product_title: "Asgard's Wood", lines: HP_LINES('Lard') },
  { product_title: 'Blackhole Sun', lines: CP_LINES },
  { product_title: 'Christmas Spell', lines: CP_LINES },
  { product_title: 'Sakura Moon', lines: CP_LINES },
  { product_title: 'Velvet Rebellion', lines: CP_LINES },
  {
    product_title: 'Grease Beast',
    lines: [['Coconut Oil', 1.917], ['Olive Oil (pomace)', 0.583], ['Castor Oil', 0.167], ['Pumice', 0.053]],
  },
  {
    product_title: 'Sunny Side Up Refill',
    lines: [['Coconut Oil', 1.277], ['Palm Oil', 0.491], ['Castor Oil', 0.197], ['Citric Acid', 0.03]],
  },
  {
    // Dark Garden spray batch recipe (Heather's PDF, sent Dec 11 2026):
    // 32 fl oz batch fills eight 4 fl oz bottles — base 31.36, Dark
    // Orchard 0.24, Rose 0.16, Alchemy 0.24 — divided by 8 per bottle.
    // Amounts are fl oz, matching these materials' units. "Rose" is her
    // Bohemian Rose fragrance oil (the only rose FO in her records).
    product_title: 'Dark Garden Room Spray',
    lines: [
      ['Unscented Body Mist / Linen Spray Base', 3.92],
      ['Fragrance Oil - Dark Orchard', 0.03],
      ['Fragrance Oil - Bohemian Rose', 0.02],
      ['Fragrance Oil - Alchemy', 0.03],
    ],
  },
];

const nameKey = s => String(s || '').trim().toLowerCase();

async function syncLegacyData(store, legacyShop) {
  const result = { materialsInserted: 0, coconutCorrected: 0, soapRecipesInserted: 0, bomsInserted: 0, bomsSkipped: [] };
  if (!legacyShop || !legacyShop.id) return result;
  const shopId = legacyShop.id;
  const mine = docs => docs.filter(d => d.shop_id === shopId);

  // Materials first: BOM lines resolve against them.
  const byName = new Map(mine(await store.list('materials')).map(m => [nameKey(m.name), m]));
  for (const entry of MATERIALS) {
    const existing = byName.get(nameKey(entry.name));
    if (!existing) {
      const saved = await store.insert('materials', { ...entry, lot_number: null, shop_id: shopId });
      byName.set(nameKey(entry.name), saved);
      result.materialsInserted += 1;
      continue;
    }
    if (entry.name === 'Coconut Oil' && isUntouchedSeedCoconut(existing)) {
      const saved = await store.update('materials', existing.id, {
        ...existing,
        cost_per_unit_cents: entry.cost_per_unit_cents,
        reorder_point: entry.reorder_point,
        notes: entry.notes,
      });
      byName.set(nameKey(entry.name), saved);
      result.coconutCorrected += 1;
    }
  }

  // Soap recipe library.
  const recipeNames = new Set(mine(await store.list('soap_recipes')).map(r => nameKey(r.name)));
  for (const entry of SOAP_RECIPES) {
    if (recipeNames.has(nameKey(entry.name))) continue;
    await store.insert('soap_recipes', { ...entry, shop_id: shopId });
    recipeNames.add(nameKey(entry.name));
    result.soapRecipesInserted += 1;
  }

  // Bills of materials. An existing BOM for a product is hers — the sync
  // never replaces its lines.
  const bomTitles = new Set(mine(await store.list('recipes')).map(r => r.product_title));
  for (const bom of BOMS) {
    if (bomTitles.has(bom.product_title)) continue;
    const lines = [];
    let unresolved = null;
    for (const [materialName, amount] of bom.lines) {
      const m = byName.get(nameKey(materialName));
      if (!m) { unresolved = materialName; break; }
      lines.push({ material_id: m.id, amount });
    }
    if (unresolved) { result.bomsSkipped.push(`${bom.product_title} (no material "${unresolved}")`); continue; }
    await store.insert('recipes', { product_title: bom.product_title, lines, shop_id: shopId });
    bomTitles.add(bom.product_title);
    result.bomsInserted += 1;
  }

  return result;
}

module.exports = { MATERIALS, SOAP_RECIPES, BOMS, isUntouchedSeedCoconut, syncLegacyData };
