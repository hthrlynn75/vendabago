# Vendabago — standalone build

Every marketplace order in one spot: Etsy, TikTok Shop, Lemon8, Vinted,
Whatnot, Facebook, Instagram, your website (WooCommerce), Shopify, eBay —
with packing slips, shipping estimates from your own rate cards, sales and
profit reports, a pricing calculator with customer tiers, MRP inventory,
invoices, purchase orders, a soap recipe library, a label library (upload
label artwork — PNG, JPG, WebP or PDF up to 10 MB — stored in the database
and browsed as a tile grid, each label optionally linked to a product;
the owner's shop is seeded with her own label files, PDFs carrying a
rendered first-page preview so their tiles show the real artwork),
a sourcing page (each material's recorded cost side by side with the
cheapest price from your trusted US suppliers; prices from other stores
sit on a separate "not verified" list until you mark the vendor trusted),
and Tillie, the shop assistant who answers from your own numbers.

This is the standalone version of Vendabago, packaged to deploy on
[Render](https://render.com) (web service + Postgres) under
**vendabago.com** / **vendabago.app**. It ships seeded with the shop's real
orders, materials, soap recipes, pricing breaks, and packing-slip design
from the original build.

## Run it locally (no setup)

```bash
npm install
npm start
```

Open http://localhost:3000. With no environment set, the app uses a local
file store (`data/store.json`) and runs open (no password). Your seeded
orders, recipes, and settings are already in it.

## Configuration

| Variable | What it does |
| --- | --- |
| `PORT` | Port to listen on. Render sets this automatically. |
| `DATABASE_URL` | Postgres connection string. When set, all data lives in Postgres; when unset, the local file store is used. |
| `APP_PASSWORD` | The shop sign-in password. **Set this before going live** — without it the app is open to anyone with the link. |
| `SESSION_SECRET` | Signs the sign-in cookie. Render generates one via the blueprint. |
| `DATA_DIR` | Optional: folder for the local file store (dev only). |

See `.env.example`.

## Deploy to Render (exact steps)

You need: a Render account, this codebase in a Git repo Render can see
(GitHub/GitLab), and access to the Porkbun account that holds
vendabago.com and vendabago.app.

1. **Put the code in a repo.** Commit this folder to a GitHub (or GitLab)
   repository. `data/` and `.env` are git-ignored on purpose — production
   data lives in Postgres, never in the repo.
2. **Create the Blueprint.** In the Render dashboard: **New → Blueprint**,
   pick the repo. Render reads `render.yaml` and proposes one web service
   (`vendabago`, Starter plan, ~$7/mo) and one Postgres database
   (`vendabago-db`, Basic 256 MB, ~$6/mo). Apply it.
3. **Set the password.** The blueprint leaves `APP_PASSWORD` unset on
   purpose. In the web service → **Environment**, set `APP_PASSWORD` to a
   strong password. This is the shop's sign-in for now (see "Access"
   below). Save — the service redeploys.
4. **First visit.** Open the service's `onrender.com` URL, sign in with
   `APP_PASSWORD`, and check the dashboard: your seeded orders, materials,
   soap recipes, pricing breaks, and the Classic slip design are already
   there (seeding happens once, on first boot, only when the database is
   empty).
5. **Add the custom domains.** In the web service → **Settings → Custom
   Domains**, add `vendabago.com`, `www.vendabago.com`, and
   `vendabago.app`. Render shows a DNS target for each and verifies them
   automatically once DNS is in place; HTTPS certificates are issued by
   Render for free.
6. **Point Porkbun DNS at Render.** In Porkbun → vendabago.com → DNS:
   - Add an **ALIAS** record for the root (`@`) pointing to the target
     Render shows for `vendabago.com` (Porkbun supports ALIAS at the root;
     a plain A record will not work for Render).
   - Add a **CNAME** record for `www` pointing to the target Render shows
     for `www.vendabago.com`.
   Repeat for vendabago.app (ALIAS for `@`, CNAME for `www`) if you want
   both domains live; otherwise set vendabago.app to redirect to
   vendabago.com in Porkbun.
   DNS can take a few minutes to a few hours to propagate. Render flips
   each domain to "Verified" and starts serving HTTPS on its own.
7. **Sanity-check on the real domain.** Sign in at https://vendabago.com,
   open an order, print a packing slip, run the price calculator
   ($8.00 retail should show Friends $4.00 and Wholesale $4.50).

## Access — seller accounts & tiers

This build is **multi-seller**. Sellers sign up at `/signup` with their
own email + password, choose a shop name and a shop icon, and only ever
see their own shop's data — every record is stamped with a `shop_id` and
all reads/writes go through a shop-scoped store facade.

The original `APP_PASSWORD` still works: enter it on the sign-in page
with the email left blank and it lands in the owner's (legacy) shop,
which holds all the pre-accounts data. Pre-accounts session cookies are
honoured too, so the owner is never locked out.

**Tiers** (on each shop record: `free | starter | seller | shopkeeper`):

- **Free** — order management only, 15 orders per calendar month. No
  recipes, inventory/MRP, lots, labels, sourcing, reports, or packing-slip designer;
  those routes show an upgrade notice. New signups start here.
- **Starter / Seller / Shopkeeper** — every feature open. The owner's
  shop is Shopkeeper. Tier changes are owner-only (legacy sign-in) for
  now.

**Not built yet — next phases:**

- Stripe subscription billing and self-serve upgrades (tiers are set by
  the owner until then)
- Password reset by email
- Automatic order feeds (the original Muse build read order emails and
  Shopify; here, orders arrive by manual entry until the feeds are wired)
- In-app shipping label purchase (Shippo)

## Data & seeding

`seed/*.json` holds the one-time seed: the shop record, the Classic
packing-slip design, pricing breaks (Friends 50% off, Wholesale 43.75% off,
Tier 1 30%, Tier 2 20%, Tier 3 10%, New Year plan +30%), 14 orders, one
material (Coconut Oil), and two soap recipes — the real hot-process master
base and a clearly labelled cold-process starter template (the template is
a starting point, **not** a production recipe).

Products, bills of materials, rate cards, invoices, purchase orders, and
platform costs start empty — in the original build those were never filled
in either. Costs are never invented: report lines without a saved product
cost show profit as unavailable or partial.

On every boot, the tenancy migration also backfills the legacy shop
(only) with the owner's real catalog — the Dec 8 stock-count products
(`src/catalog.js`) — and her Dec 8 working data (`src/sync.js`): 49
materials with receipt costs, the Big Lather / Grease Beast / Sunny Side
Up / 224 oz master base soap recipes, and per-unit BOMs for 12 products
(including the Dark Garden room spray, from her batch recipe). Both backfills are
insert-only and idempotent: they add what is missing and never overwrite
a record the owner added or edited by hand. (One exception: the seed's
own untouched Coconut Oil, still carrying the stale $1.20/oz she replaced
on Dec 7, is corrected to the Dec 8 record.) Materials with no recorded
price — olive oil, castor oil, lard, witch hazel, arnica flowers,
geranium oil, the dish brush — import with no cost, so the soaps using
them honestly report "cost incomplete" naming the missing ingredient
until the price is entered.

## Layout

```
server.js          entry point (PORT, DATABASE_URL)
render.yaml        Render blueprint: web service + Postgres
seed/              one-time seed data (JSON)
src/store.js       data layer — Postgres (DATABASE_URL) or local file store
src/util.js        money, channels, regions, tier math, soap lye math
src/logic.js       reports, MRP planning/production, shipping estimates
src/tillie.js      Tillie — rule-based answers from the shop's own data
src/views.js       server-rendered pages (Winnebago palette, light/dark)
src/app.js         Express routes
public/style.css   the 1970s Winnebago theme
```
