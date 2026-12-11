// Data layer for Vendabago.
//
// One interface, two backends:
//  - Postgres (when DATABASE_URL is set): one table of JSONB documents.
//  - Local JSON file (development fallback): data/store.json, zero setup.
//
// Every entity is a "document" in a named collection. Singletons (shop,
// pricing settings) live in a meta table under their own keys.

const fs = require('fs');
const path = require('path');

const SEED_DIR = path.join(__dirname, '..', 'seed');
const COLLECTIONS = [
  'shops', 'users',
  'designs', 'orders', 'products', 'materials', 'recipes',
  'soap_recipes', 'rate_cards', 'invoices', 'purchase_orders', 'platform_costs',
  'lots', 'labels', 'label_files', 'sourcing_quotes',
];
const SINGLETONS = ['shop', 'pricing'];

function readSeed(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(SEED_DIR, name + '.json'), 'utf8'));
  } catch {
    return null;
  }
}

class FileStore {
  constructor() {
    const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'store.json');
    this.db = { docs: {}, meta: {}, counters: {} };
    if (fs.existsSync(this.file)) {
      try { this.db = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* start fresh */ }
    }
    for (const c of COLLECTIONS) if (!this.db.docs[c]) this.db.docs[c] = [];
  }
  persist() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.db, null, 1));
    fs.renameSync(tmp, this.file);
  }
  async list(coll) { return [...(this.db.docs[coll] || [])]; }
  async get(coll, id) { return (this.db.docs[coll] || []).find(d => d.id === Number(id)) || null; }
  async insert(coll, doc) {
    const next = (this.db.counters[coll] || 0) + 1;
    this.db.counters[coll] = next;
    const saved = { ...doc, id: next };
    this.db.docs[coll].push(saved);
    this.persist();
    return saved;
  }
  async update(coll, id, doc) {
    const arr = this.db.docs[coll] || [];
    const i = arr.findIndex(d => d.id === Number(id));
    if (i < 0) return null;
    arr[i] = { ...doc, id: Number(id) };
    this.persist();
    return arr[i];
  }
  async remove(coll, id) {
    this.db.docs[coll] = (this.db.docs[coll] || []).filter(d => d.id !== Number(id));
    this.persist();
  }
  async getMeta(key) { return this.db.meta[key] ?? null; }
  async setMeta(key, value) { this.db.meta[key] = value; this.persist(); }
  async seedIfEmpty() {
    if (this.db.meta.__seeded) return;
    for (const coll of COLLECTIONS) {
      const seed = readSeed(coll);
      if (Array.isArray(seed)) {
        this.db.docs[coll] = seed;
        this.db.counters[coll] = seed.reduce((m, d) => Math.max(m, d.id || 0), 0);
      }
    }
    for (const key of SINGLETONS) {
      const seed = readSeed(key);
      if (seed) this.db.meta[key] = seed;
    }
    this.db.meta.__seeded = true;
    this.persist();
  }
}

class PgStore {
  constructor(url) {
    const { Pool } = require('pg');
    const needsSsl = !/localhost|127\.0\.0\.1/.test(url);
    this.pool = new Pool({ connectionString: url, ssl: needsSsl ? { rejectUnauthorized: false } : false });
  }
  async init() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS vb_docs (
      coll text NOT NULL, id int NOT NULL, data jsonb NOT NULL,
      PRIMARY KEY (coll, id))`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS vb_meta (
      key text PRIMARY KEY, value jsonb NOT NULL)`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS vb_counters (
      coll text PRIMARY KEY, next int NOT NULL)`);
  }
  async list(coll) {
    const r = await this.pool.query('SELECT data FROM vb_docs WHERE coll=$1 ORDER BY id', [coll]);
    return r.rows.map(row => row.data);
  }
  async get(coll, id) {
    const r = await this.pool.query('SELECT data FROM vb_docs WHERE coll=$1 AND id=$2', [coll, Number(id)]);
    return r.rows.length ? r.rows[0].data : null;
  }
  async insert(coll, doc) {
    const c = await this.pool.query(
      'INSERT INTO vb_counters (coll, next) VALUES ($1, 1) ON CONFLICT (coll) DO UPDATE SET next = vb_counters.next + 1 RETURNING next',
      [coll]);
    const id = c.rows[0].next;
    const saved = { ...doc, id };
    await this.pool.query('INSERT INTO vb_docs (coll, id, data) VALUES ($1, $2, $3)', [coll, id, saved]);
    return saved;
  }
  async update(coll, id, doc) {
    const saved = { ...doc, id: Number(id) };
    const r = await this.pool.query('UPDATE vb_docs SET data=$3 WHERE coll=$1 AND id=$2', [coll, Number(id), saved]);
    return r.rowCount ? saved : null;
  }
  async remove(coll, id) {
    await this.pool.query('DELETE FROM vb_docs WHERE coll=$1 AND id=$2', [coll, Number(id)]);
  }
  async getMeta(key) {
    const r = await this.pool.query('SELECT value FROM vb_meta WHERE key=$1', [key]);
    return r.rows.length ? r.rows[0].value : null;
  }
  async setMeta(key, value) {
    await this.pool.query(
      'INSERT INTO vb_meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=$2',
      [key, value]);
  }
  async seedIfEmpty() {
    if (await this.getMeta('__seeded')) return;
    for (const coll of COLLECTIONS) {
      const seed = readSeed(coll);
      if (Array.isArray(seed)) {
        for (const doc of seed) {
          await this.pool.query(
            'INSERT INTO vb_docs (coll, id, data) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
            [coll, doc.id, doc]);
        }
        const maxId = seed.reduce((m, d) => Math.max(m, d.id || 0), 0);
        if (maxId) {
          await this.pool.query(
            'INSERT INTO vb_counters (coll, next) VALUES ($1, $2) ON CONFLICT (coll) DO UPDATE SET next = GREATEST(vb_counters.next, $2)',
            [coll, maxId]);
        }
      }
    }
    for (const key of SINGLETONS) {
      const seed = readSeed(key);
      if (seed) await this.setMeta(key, seed);
    }
    await this.setMeta('__seeded', true);
  }
}

let store = null;

async function createStore() {
  if (process.env.DATABASE_URL) {
    store = new PgStore(process.env.DATABASE_URL);
    await store.init();
  } else {
    store = new FileStore();
  }
  await store.seedIfEmpty();
  return store;
}

function getStore() {
  if (!store) throw new Error('Store not initialised');
  return store;
}

module.exports = { createStore, getStore, COLLECTIONS };
