// Shared helpers: money, channels, regions, pricing tiers, soap math.

function money(cents) {
  if (cents === null || cents === undefined || Number.isNaN(Number(cents))) return '—';
  const v = Number(cents) / 100;
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function centsOf(dollars) {
  const n = parseFloat(dollars);
  return Number.isNaN(n) ? 0 : Math.round(n * 100);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// Channels a seller can sell on. `feed` is how orders typically arrive in
// Vendabago for that channel; each order also carries its own source label.
const PLATFORMS = [
  { key: 'etsy', label: 'Etsy', feed: 'Email feed' },
  { key: 'tiktok', label: 'TikTok Shop', feed: 'Manual entry' },
  { key: 'lemon8', label: 'Lemon8', feed: 'Manual entry' },
  { key: 'vinted', label: 'Vinted', feed: 'Manual entry' },
  { key: 'whatnot', label: 'Whatnot', feed: 'Manual entry' },
  { key: 'facebook', label: 'Facebook', feed: 'Manual entry' },
  { key: 'instagram', label: 'Instagram', feed: 'Manual entry' },
  { key: 'website', label: 'Website (WooCommerce)', feed: 'Email feed' },
  { key: 'shopify', label: 'Shopify', feed: 'Live sync' },
  { key: 'ebay', label: 'eBay', feed: 'Manual entry' },
  { key: 'other', label: 'Other', feed: 'Manual entry' },
];

function platformLabel(key) {
  const p = PLATFORMS.find(p => p.key === key);
  return p ? p.label : (key || 'Other');
}

function sourceLabel(source) {
  if (source === 'email') return 'Email feed';
  if (source === 'live') return 'Live sync';
  return 'Manual entry';
}

const ORDER_STATUSES = ['new', 'packing', 'shipped', 'completed', 'cancelled'];

const REGIONS = {
  Northeast: ['ME', 'NH', 'VT', 'MA', 'RI', 'CT', 'NY', 'NJ', 'PA'],
  South: ['DE', 'MD', 'DC', 'VA', 'WV', 'NC', 'SC', 'GA', 'FL', 'KY', 'TN', 'AL', 'MS', 'AR', 'LA', 'OK', 'TX'],
  Midwest: ['OH', 'IN', 'IL', 'MI', 'WI', 'MN', 'IA', 'MO', 'KS', 'NE', 'SD', 'ND'],
  West: ['MT', 'WY', 'CO', 'NM', 'AZ', 'UT', 'ID', 'NV', 'WA', 'OR', 'CA', 'AK', 'HI'],
};

function regionOf(state) {
  const s = String(state || '').trim().toUpperCase();
  for (const [region, states] of Object.entries(REGIONS)) {
    if (states.includes(s)) return region;
  }
  return 'Other';
}

// Customer price tiers, as discounts off the Retail (website) price.
const TIERS = [
  { key: 'friends', label: 'Friends', setting: 'friends_discount_pct' },
  { key: 'wholesale', label: 'Wholesale', setting: 'wholesale_discount_pct' },
  { key: 'tier1', label: 'Tier 1', setting: 'tier1_discount_pct' },
  { key: 'tier2', label: 'Tier 2', setting: 'tier2_discount_pct' },
  { key: 'tier3', label: 'Tier 3', setting: 'tier3_discount_pct' },
];

function tierPrices(retailCents, settings) {
  const out = { retail: retailCents };
  for (const t of TIERS) {
    const pct = Number(settings[t.setting] ?? 0);
    out[t.key] = Math.round(retailCents * (1 - pct / 100));
  }
  return out;
}

// Soap lye calculator: NaOH = sum(oil oz x SAP) discounted by superfat;
// water = total oils x water % of oils.
function soapCalc(oils, superfatPct, waterPct) {
  const totalOils = oils.reduce((s, o) => s + Number(o.ounces || 0), 0);
  const rawLye = oils.reduce((s, o) => s + Number(o.ounces || 0) * Number(o.sap_naoh || 0), 0);
  const lye = rawLye * (1 - Number(superfatPct || 0) / 100);
  const water = totalOils * (Number(waterPct || 0) / 100);
  return {
    total_oils_oz: round2(totalOils),
    lye_naoh_oz: round2(lye),
    water_oz: round2(water),
  };
}

function round2(n) { return Math.round(Number(n) * 100) / 100; }

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function fmtDateShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function todayISO() { return new Date().toISOString().slice(0, 10); }

module.exports = {
  money, centsOf, esc, PLATFORMS, platformLabel, sourceLabel,
  ORDER_STATUSES, REGIONS, regionOf, TIERS, tierPrices, soapCalc,
  round2, fmtDate, fmtDateShort, todayISO,
};
