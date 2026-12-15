// Multi-seller tenancy for Vendabago: accounts, sessions, migration, and a
// shop-scoped view of the store.
//
// Model:
//  - `shops` collection: { id, name, slug, icon, owner_email, legacy?, created_at }
//  - `users` collection: { id, email, password_hash, shop_id, created_at }
//  - Every tenant collection doc carries `shop_id`. Shops only ever see
//    their own docs because all route handlers go through scopedStore().
//  - Per-shop singletons live in meta under `shop:<id>` / `pricing:<id>`.
//  - The original single-password shop (Heather's) is the "legacy" shop:
//    APP_PASSWORD still signs into it, and all pre-accounts data was
//    migrated into it.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const TENANT_COLLECTIONS = [
  'designs', 'orders', 'products', 'materials', 'recipes',
  'soap_recipes', 'rate_cards', 'invoices', 'purchase_orders', 'platform_costs',
  'lots', 'labels', 'label_files', 'sourcing_quotes',
];

function readSeedJson(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seed', name + '.json'), 'utf8'));
  } catch {
    return null;
  }
}

// --- passwords (Node built-in scrypt, no extra deps) ---

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64);
  return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    const actual = crypto.scryptSync(String(password), salt, expected.length);
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// --- slugs ---

function slugify(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'shop';
}

function uniqueSlug(shops, name) {
  const base = slugify(name);
  const taken = new Set(shops.map(s => s.slug));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

// --- sessions: signed httpOnly cookie tokens ---

function sessionSecret() {
  return process.env.SESSION_SECRET || process.env.APP_PASSWORD || 'vendabago-dev';
}

function signSession(payload) {
  const body = Buffer.from(JSON.stringify({
    ...payload,
    exp: Date.now() + 30 * 24 * 3600 * 1000,
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret()).update(body).digest('hex');
  return `${body}.${sig}`;
}

function verifySession(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', sessionSecret()).update(body).digest('hex');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.sid || !payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

// The pre-accounts cookie: an HMAC of a fixed string. Still honoured so a
// browser signed in before this change is never bounced.
function legacyCookieToken() {
  return crypto.createHmac('sha256', sessionSecret()).update('vendabago-session').digest('hex');
}

// --- migration ---

// Idempotent. Creates Heather's legacy shop on first run and stamps every
// un-owned tenant doc + the shop/pricing singletons into it.
async function migrateTenancy(store) {
  const shops = await store.list('shops');
  let legacy = shops.find(s => s.legacy) || shops[0] || null;
  if (!legacy) {
    const metaShop = await store.getMeta('shop');
    legacy = await store.insert('shops', {
      name: 'Mystic Goat Farms Soap Co.',
      slug: uniqueSlug(shops, 'Mystic Goat Farms Soap Co.'),
      icon: 'winnebago',
      owner_email: (metaShop && metaShop.from_email) || '',
      tier: 'shopkeeper',
      legacy: true,
      created_at: new Date().toISOString(),
    });
  } else if (!legacy.legacy || !legacy.tier) {
    // The owner's shop is always Shopkeeper tier, unrestricted.
    legacy = { ...legacy, legacy: true, tier: 'shopkeeper' };
    await store.update('shops', legacy.id, legacy);
  }
  // Per-shop singletons for the legacy shop, copied from the old globals.
  if (!(await store.getMeta('shop:' + legacy.id))) {
    const metaShop = await store.getMeta('shop');
    if (metaShop) {
      const copy = { ...metaShop };
      delete copy.id;
      await store.setMeta('shop:' + legacy.id, copy);
    }
  }
  if (!(await store.getMeta('pricing:' + legacy.id))) {
    const pricing = await store.getMeta('pricing');
    if (pricing) await store.setMeta('pricing:' + legacy.id, pricing);
  }
  // Stamp any tenant doc that predates accounts.
  for (const coll of TENANT_COLLECTIONS) {
    const docs = await store.list(coll);
    for (const doc of docs) {
      if (doc.shop_id == null) {
        await store.update(coll, doc.id, { ...doc, shop_id: legacy.id });
      }
    }
  }
  // Heather's product catalog (Dec 8 stock count) — inserts only records
  // that are missing, only for this legacy shop; see src/catalog.js.
  try {
    const { backfillLegacyCatalog } = require('./catalog');
    await backfillLegacyCatalog(store, legacy);
  } catch (err) {
    console.error('Catalog backfill failed (continuing):', err);
  }
  // The Dec 8 data sync: her materials, soap recipes and per-bar BOMs from
  // the order-hub Space — insert-only, same legacy shop; see src/sync.js.
  try {
    const { syncLegacyData } = require('./sync');
    await syncLegacyData(store, legacy);
  } catch (err) {
    console.error('Dec 8 data sync failed (continuing):', err);
  }
  // Receipt prices for Olive Oil (pomace) and Castor Oil, found in the
  // Dec 11 receipt dig — fill-in only where a material still has no
  // cost, same legacy shop; see src/costfill.js.
  try {
    const { fillMissingMaterialCosts } = require('./costfill');
    await fillMissingMaterialCosts(store, legacy);
  } catch (err) {
    console.error('Material cost fill failed (continuing):', err);
  }
  // Blackhole Sun additives (Heather's Dec 11, 2026 dictation): the two
  // materials exist uncosted, and the batch-level amounts (zeolite 1 Tbs
  // mixed with the fragrance, charcoal almost 2 Tbs, per 5 lb mold
  // batch) sit on the Blackhole Sun BOM's notes; see src/additives.js.
  try {
    const { applyBlackholeSunAdditives } = require('./additives');
    await applyBlackholeSunAdditives(store, legacy);
  } catch (err) {
    console.error('Blackhole Sun additives failed (continuing):', err);
  }
  // Sweet Almond Oil — a material Heather uses (lip balm, Mellow Goat)
  // with no record until now; priced from the Velona receipt found in
  // the Dec 11 dig and confirmed by Heather Dec 11, 2026. Insert-only,
  // same legacy shop; see src/sweetalmond.js.
  try {
    const { addSweetAlmondOil } = require('./sweetalmond');
    await addSweetAlmondOil(store, legacy);
  } catch (err) {
    console.error('Sweet Almond Oil material failed (continuing):', err);
  }
  // Heather's label files (uploaded Dec 11, 2026) — insert-only by name,
  // same legacy shop; see src/labelseed.js.
  try {
    const { seedLegacyLabels } = require('./labelseed');
    await seedLegacyLabels(store, legacy);
  } catch (err) {
    console.error('Label seed failed (continuing):', err);
  }
  // Sourcing seed quotes: the prices on her own receipts, from the
  // suppliers she already trusts — insert-only, matched on material +
  // vendor + date, same legacy shop; see src/sourcing.js.
  try {
    const { seedLegacySourcingQuotes } = require('./sourcing');
    await seedLegacySourcingQuotes(store, legacy);
  } catch (err) {
    console.error('Sourcing quote seed failed (continuing):', err);
  }
  // First live price-check pass (Dec 11, 2026): current shelf prices
  // read off approved stores' own product pages — insert-only, matched
  // on material + vendor + date, same legacy shop; see
  // src/pricecheck.js.
  try {
    const { addPriceCheckQuotes } = require('./pricecheck');
    await addPriceCheckQuotes(store, legacy);
  } catch (err) {
    console.error('Price-check quotes failed (continuing):', err);
  }
  // Reorder point 5 on all her products + her Dec 14, 2026 finished-
  // soap stock count (one-time load behind a meta flag), legacy shop
  // only; see src/reorderpoints.js.
  try {
    const { applyReorderPoints } = require('./reorderpoints');
    await applyReorderPoints(store, legacy);
  } catch (err) {
    console.error('Reorder points / stock count failed (continuing):', err);
  }
  // Sunny Side Up split fix (Heather's clarification, Dec 14, 2026):
  // the counted 9 was Set + Refill combined — 5 on the Set, 4 on the
  // Refill, and the standalone "Sunny Side Up" product the count fill
  // created is removed. One-time, behind a meta flag, legacy shop
  // only; see src/sunnysplit.js. Runs after the count load so the
  // standalone it deletes is the one that fill created.
  try {
    const { applySunnySplit } = require('./sunnysplit');
    await applySunnySplit(store, legacy);
  } catch (err) {
    console.error('Sunny Side Up split fix failed (continuing):', err);
  }
  // Sunny Side Up set components (Heather's dictation, Dec 14, 2026):
  // 31 dish brushes on the existing material, a new Ramekin material
  // at 27, and the Set's BOM gains 1 brush + 1 ramekin per set (the
  // Set had no BOM record; one holding just those two lines is
  // created). One-time, behind a meta flag, legacy shop only; see
  // src/components.js. Runs after the split fix, like the fills above.
  try {
    const { applySunnyComponents } = require('./components');
    await applySunnyComponents(store, legacy);
  } catch (err) {
    console.error('Sunny Side Up components fix failed (continuing):', err);
  }
  return legacy;
}

async function findLegacyShop(store) {
  const shops = await store.list('shops');
  return shops.find(s => s.legacy) || shops[0] || null;
}

// Default singletons for a brand-new shop.
async function initShopDefaults(store, shop, email) {
  await store.setMeta('shop:' + shop.id, {
    assistant_name: 'Tillie',
    currency: 'USD',
    plan: 'starter',
    from_name: shop.name,
    from_email: email || '',
    from_address: '',
    from_zip: '',
  });
  await store.setMeta('pricing:' + shop.id, readSeedJson('pricing') || {});
}

// --- shop-scoped store facade ---
//
// Route handlers use this instead of the raw store. Tenant reads/writes are
// filtered/stamped by shop_id; get() on another shop's doc returns null, so
// direct-id access across shops is a 404, not a leak. `shop`/`pricing`
// singletons resolve to the per-shop meta keys, with the shop record's
// name/icon merged into the `shop` view (single source of truth for both).

function scopedStore(base, shopId) {
  const tenant = coll => TENANT_COLLECTIONS.includes(coll);
  return {
    async list(coll) {
      const all = await base.list(coll);
      return tenant(coll) ? all.filter(d => d.shop_id === shopId) : all;
    },
    async get(coll, id) {
      const doc = await base.get(coll, id);
      if (!doc) return null;
      if (tenant(coll) && doc.shop_id !== shopId) return null;
      return doc;
    },
    async insert(coll, doc) {
      return base.insert(coll, tenant(coll) ? { ...doc, shop_id: shopId } : doc);
    },
    async update(coll, id, doc) {
      if (tenant(coll)) {
        const current = await base.get(coll, id);
        if (!current || current.shop_id !== shopId) return null;
        return base.update(coll, id, { ...doc, shop_id: shopId });
      }
      return base.update(coll, id, doc);
    },
    async remove(coll, id) {
      if (tenant(coll)) {
        const current = await base.get(coll, id);
        if (!current || current.shop_id !== shopId) return;
      }
      return base.remove(coll, id);
    },
    async getMeta(key) {
      if (key === 'shop') {
        const meta = (await base.getMeta('shop:' + shopId)) || {};
        const acct = await base.get('shops', shopId);
        return {
          ...meta,
          name: acct ? acct.name : (meta.name || ''),
          icon: acct ? acct.icon : meta.icon,
          slug: acct ? acct.slug : undefined,
          tier: acct ? (acct.tier || 'free') : 'free',
        };
      }
      if (key === 'pricing') {
        return (await base.getMeta('pricing:' + shopId)) || readSeedJson('pricing') || {};
      }
      return base.getMeta(key);
    },
    async setMeta(key, value) {
      if (key === 'shop') {
        const { name, icon, slug, id, tier, ...rest } = value || {};
        await base.setMeta('shop:' + shopId, rest);
        const acct = await base.get('shops', shopId);
        if (acct && (name !== undefined || icon !== undefined)) {
          await base.update('shops', shopId, {
            ...acct,
            name: name !== undefined ? name : acct.name,
            icon: icon !== undefined ? icon : acct.icon,
          });
        }
        return;
      }
      if (key === 'pricing') return base.setMeta('pricing:' + shopId, value);
      return base.setMeta(key, value);
    },
  };
}

module.exports = {
  TENANT_COLLECTIONS,
  hashPassword, verifyPassword,
  slugify, uniqueSlug,
  signSession, verifySession, legacyCookieToken,
  migrateTenancy, findLegacyShop, initShopDefaults,
  scopedStore,
};
