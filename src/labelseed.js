// Legacy-shop label seed.
//
// Heather's own label files, uploaded Dec 11, 2026 and shipped in
// seed/labels/ so the backfill can run on Render (where her uploads don't
// exist). Each PDF travels with a first-page preview PNG rendered from it
// with pdftoppm, so its library tile shows the real artwork instead of a
// placeholder; the JPG is its own tile. The true-soap declaration PDF from
// the same upload batch is deliberately NOT here — it's a TikTok document,
// not a label.
//
// Like catalog.js / sync.js, this runs inside the tenancy migration for
// the legacy shop only: it inserts labels whose name is missing (matched
// by name, scoped to the shop), so it is idempotent across redeploys and
// never modifies a record that already exists — a label Heather renamed
// or re-linked by hand is left exactly as she left it. (The flip side of
// insert-only: if she deletes one of these ten outright, a redeploy will
// bring it back, same as the catalog backfill's trade-off.)
//
// Product links resolve by exact catalog title within the legacy shop;
// a title that isn't in the catalog (e.g. there is no "Midnight Yule
// Candle" product — only the wax melts) leaves the label unlinked rather
// than guessing. "Linen & Light" is Ivory Moon under another name
// (Heather, Dec 11, 2026), so that sheet is seeded under the Ivory Moon
// name with "Linen & Light" kept in its note.

const fs = require('fs');
const path = require('path');

const LABEL_DIR = path.join(__dirname, '..', 'seed', 'labels');

// name / note / product_title are copied exactly from Heather's word.
const LABEL_SEED = [
  {
    name: 'Sunny Side Up — Solid Dish Soap Label', note: '',
    file: 'sunny-side-up-dish-soap-label.jpg', preview: null,
    original_filename: 'Sunny Side Up label photo.jpg',
    content_type: 'image/jpeg', product_title: 'Sunny Side Up Set',
  },
  {
    name: 'ZwTufts Label', note: '',
    file: 'zwtufts-label.pdf', preview: 'zwtufts-label-preview.png',
    original_filename: 'ZwTuftsLabel.pdf',
    content_type: 'application/pdf', product_title: null,
  },
  {
    name: 'Tales from Goat Hollow Labels 3x2.25 (6-up)',
    note: 'Pre-rename label — Tales from Goat Hollow is now The Naughty List.',
    file: 'tales-from-goat-hollow-labels-6up.pdf', preview: 'tales-from-goat-hollow-labels-6up-preview.png',
    original_filename: 'Tales_From_Goat_Hollow_3x2.25_Labels_6up.pdf',
    content_type: 'application/pdf', product_title: 'The Naughty List',
  },
  {
    name: 'The Rugged Goat Labels (R039A)', note: '',
    file: 'the-rugged-goat-r039a-labels.pdf', preview: 'the-rugged-goat-r039a-labels-preview.png',
    original_filename: 'The_Rugged_Goat_R039A_Labels.pdf',
    content_type: 'application/pdf', product_title: null,
  },
  {
    name: 'The Groovy Goat — Koala 1.5in Lid Labels', note: '',
    file: 'the-groovy-goat-koala-lid-labels.pdf', preview: 'the-groovy-goat-koala-lid-labels-preview.png',
    original_filename: 'The_Groovy_Goat_Koala_1.5in_Lid_Labels.pdf',
    content_type: 'application/pdf', product_title: null,
  },
  {
    name: 'Midnight Yule Candle Labels — Koala 1.5in (20-up)', note: '',
    file: 'midnight-yule-candle-labels-20up.pdf', preview: 'midnight-yule-candle-labels-20up-preview.png',
    original_filename: 'Midnight_Yule_Candle_Labels_Koala_1.5in_20up.pdf',
    content_type: 'application/pdf', product_title: 'Midnight Yule Candle',
  },
  {
    name: 'The Mellow Goat — Koala 2.5in Labels', note: '',
    file: 'the-mellow-goat-koala-labels.pdf', preview: 'the-mellow-goat-koala-labels-preview.png',
    original_filename: 'The_Mellow_Goat_Koala_2.5in_Labels.pdf',
    content_type: 'application/pdf', product_title: 'Mellow Goat',
  },
  {
    name: 'The Dark Garden — Koala 1.5in Lid Labels', note: '',
    file: 'the-dark-garden-koala-lid-labels.pdf', preview: 'the-dark-garden-koala-lid-labels-preview.png',
    original_filename: 'The_Dark_Garden_Koala_1.5in_Lid_Labels.pdf',
    content_type: 'application/pdf', product_title: 'Dark Garden Room Spray',
  },
  {
    name: 'The Rugged Goat — Koala 1.5in Lid Labels', note: '',
    file: 'the-rugged-goat-koala-lid-labels.pdf', preview: 'the-rugged-goat-koala-lid-labels-preview.png',
    original_filename: 'The_Rugged_Goat_Koala_1.5in_Lid_Labels.pdf',
    content_type: 'application/pdf', product_title: null,
  },
  {
    name: 'Ivory Moon — Avery 22890 Label (8-up)',
    note: 'Linen & Light — the Linen & Light Avery 22890 sheet is the Ivory Moon room spray label.',
    file: 'ivory-moon-avery-22890-8up.pdf', preview: 'ivory-moon-avery-22890-8up-preview.png',
    original_filename: 'Linen_and_Light_Avery_22890_8up.pdf',
    content_type: 'application/pdf', product_title: 'Ivory Moon Room Spray',
  },
];

function readSeedFile(name) {
  try {
    return fs.readFileSync(path.join(LABEL_DIR, name));
  } catch {
    return null;
  }
}

async function seedLegacyLabels(store, legacyShop) {
  if (!legacyShop || !legacyShop.id) return { inserted: 0, skipped: 0, unlinked: [] };
  const mine = (await store.list('labels')).filter(l => l.shop_id === legacyShop.id);
  const byName = new Map(mine.map(l => [String(l.name || '').trim().toLowerCase(), l]));
  const products = (await store.list('products')).filter(p => p.shop_id === legacyShop.id);
  const productByTitle = new Map(products.map(p => [String(p.title || '').trim().toLowerCase(), p]));
  let inserted = 0;
  let skipped = 0;
  const unlinked = [];
  for (const entry of LABEL_SEED) {
    if (byName.has(entry.name.trim().toLowerCase())) { skipped += 1; continue; }
    const bytes = readSeedFile(entry.file);
    if (!bytes) { skipped += 1; continue; }
    const fileDoc = await store.insert('label_files', {
      data_base64: bytes.toString('base64'), size_bytes: bytes.length,
      shop_id: legacyShop.id,
    });
    let previewDocId = null;
    if (entry.preview) {
      const previewBytes = readSeedFile(entry.preview);
      if (previewBytes) {
        const previewDoc = await store.insert('label_files', {
          data_base64: previewBytes.toString('base64'), size_bytes: previewBytes.length,
          shop_id: legacyShop.id,
        });
        previewDocId = previewDoc.id;
      }
    }
    let productId = null;
    if (entry.product_title) {
      const product = productByTitle.get(entry.product_title.trim().toLowerCase());
      if (product) productId = product.id;
      else unlinked.push(entry.name);
    }
    const saved = await store.insert('labels', {
      name: entry.name,
      note: entry.note || '',
      product_id: productId,
      original_filename: entry.original_filename,
      content_type: entry.content_type,
      size_bytes: bytes.length,
      file_doc_id: fileDoc.id,
      preview_file_doc_id: previewDocId,
      uploaded_at: new Date().toISOString(),
      shop_id: legacyShop.id,
    });
    byName.set(entry.name.trim().toLowerCase(), saved);
    inserted += 1;
  }
  return { inserted, skipped, unlinked };
}

module.exports = { LABEL_SEED, seedLegacyLabels };
