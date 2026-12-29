# OM Fresh Groceries

A full-stack, **Render-deployable** fresh groceries e-commerce web application built with **HTML, Tailwind CSS, JavaScript, Node.js, and SQLite** (`node:sqlite` WAL mode).

## Highlights

- **Brand Identity**: Custom geometric **OM** SVG logo + `favicon.svg`
- **Theme**: **Light mode by default** with persistent **Light / Dark toggle** (`localStorage`)
- **Zero Native Build Dependencies**: Uses Node.js built-in `http`, `crypto`, and `node:sqlite` (`DatabaseSync`) — deploys to Render in seconds
- **SEO-Ready Architecture**:
  - Meta Title, Meta Description, Meta Keywords, Canonical URLs, Open Graph, and Twitter Cards on every page
  - JSON-LD Structured Data (`GroceryStore`, `WebSite`, `Product`, `BlogPosting`, `BreadcrumbList`, `FAQPage`)
  - Dynamic `/sitemap.xml` and `/robots.txt`
  - Server-Side Rendered (SSR) SEO routes for `/blogs`, `/blogs/:slug`, and `/products/:slug`
- **3 Technical Blogs with Custom Cover Images**:
  1. `/blogs/cold-chain-iot-sensors-grocery-freshness`
  2. `/blogs/sqlite-ecommerce-engine-inventory-sync`
  3. `/blogs/ai-demand-forecasting-expiry-optimization`

## Default Accounts

| Role | Email | Password | Notes |
| --- | --- | --- | --- |
| **Admin** | `admin@gmail.com` | `Admin@123` | Full catalog, pricing, offers, expiry & order control |
| **Demo Customer** | `priya@omfresh.in` | `Fresh@123` | Verified customer with sample order `OM-1001` |

> **Demo OTP Mode**: `DEMO_OTP_MODE=true` returns the generated 4-digit OTP in the API response and displays it in a verification banner so registration and password resets can be tested immediately without an external SMS/email provider.

## Customer Features

1. User Registration (Name, Email, **10-digit Contact No.**, Address, **Salted SHA-256 Password**) + **4-Digit OTP Verification**
2. Login / Logout (HttpOnly cookie + SQLite server-side sessions; guest cart auto-merges on login)
3. Forgot Password (4-digit reset OTP)
4. Reset Password
5. Profile Management (edit Name, Contact No., Address)
6. Change Password
7. Shopping Cart (live discounts, promo codes like `FRESH15`, `OM75`, `GREEN10`, delivery slots, checkout)
8. Wishlist (save/remove favorites, move to cart)
9. Order History (printable tax invoice modal + one-click reorder)
10. Live Order Tracking (`/track.html?order=OM-1001` with 5-step visual timeline)

## Admin Controls (`/admin.html`)

1. Add Grocery Items
2. Inline Quick Price & Discount Editing (updates storefront immediately)
3. Add / Delete Categories
4. Add / Pause / Delete Promotional Offers & Coupon Codes
5. Manage Product Discounts
6. Manage Product Expiry Dates (soonest-first alerts + 1-click 25% zero-waste discount)
7. Full Update / Delete Item Modal
8. View All Orders, Update Tracking Status/ETA, and **Place Orders directly from the Admin Desk**

## Run Locally

Requires **Node.js >= 22.13.0** (uses built-in `node:sqlite`).

```bash
npm start
```

Open `http://localhost:3000`.

## Deploy to Vercel (Recommended — Persistent Turso / libSQL)

This project includes a ready-to-use Vercel serverless entrypoint ([api/index.js](api/index.js)) and [vercel.json](vercel.json). Because Vercel's filesystem is read-only/ephemeral, **do not rely on a local SQLite file on Vercel** — use [Turso](https://turso.tech) (SQLite-compatible libSQL over HTTP):

1. Create a free database on [Turso](https://turso.tech) and copy your:
   - `TURSO_DATABASE_URL` (e.g. `libsql://om-groceries-<org>.turso.io`)
   - `TURSO_AUTH_TOKEN`
2. *(Optional — copy existing local data from `db/om-groceries.db`)*:
   ```powershell
   $env:TURSO_DATABASE_URL="libsql://your-db-org.turso.io"
   $env:TURSO_AUTH_TOKEN="your-auth-token"
   npm run migrate:turso
   ```
   *(If skipped, the app auto-creates the schema and seeds default categories, 16 products, 3 offers, 3 blogs, admin account, and sample order `OM-1001` on first request.)*
3. In **Vercel Dashboard → Project Settings → Environment Variables**, add:
   - `TURSO_DATABASE_URL`
   - `TURSO_AUTH_TOKEN`
   - `SITE_URL` (your Vercel URL, e.g. `https://your-app.vercel.app`)
   - `DEMO_OTP_MODE` = `true` (until you connect an SMS/email OTP provider)
   - `NODE_ENV` = `production`
4. Push changes to Git and redeploy on Vercel (or run `npx vercel --prod`).
5. Verify `/api/health` returns `{"status":"ok","database":{"mode":"turso","connected":true}}`.

## Deploy to Render

This repository includes a ready-to-use `render.yaml` blueprint:

1. Push this project folder to a GitHub/GitLab repository.
2. Go to [Render Dashboard](https://dashboard.render.com) → **New +** → **Blueprint** (or **Web Service**).
3. Connect the repository. Render reads `render.yaml` automatically:
   - **Runtime**: Node (`NODE_VERSION=22.16.0`)
   - **Build Command**: `npm install`
   - **Start Command**: `node server.js`
   - **Health Check Path**: `/api/health`
4. Set `SITE_URL` in Render Environment Variables to your final Render/custom domain (e.g. `https://om-fresh-groceries.onrender.com`) so canonical URLs and `/sitemap.xml` use the exact production domain.
5. **Recommended for persistent SQLite data**: Attach a Render Disk (e.g. mounted at `/var/data`) and set `DB_PATH=/var/data/om-groceries.db`. On Render's free tier (no persistent disk), `/tmp/om-groceries.db` initializes and seeds cleanly on boot.

## Google & Bing SEO Launch Checklist

No website can guarantee #1 search rankings within a fixed 30-day window (ranking speed depends on domain age, competition, backlinks, and crawl frequency), but this app gives you a strong technical foundation. After deploying:

1. Set `SITE_URL` to your live HTTPS domain.
2. Submit `https://<your-domain>/sitemap.xml` in **Google Search Console** and **Bing Webmaster Tools**.
3. Use URL Inspection to request indexing for `/`, `/blogs`, and each `/blogs/<slug>` post.
4. Keep adding helpful weekly blog posts, local business listings, and crisp product descriptions to accelerate organic traffic.
5. For production security, rotate the default admin password immediately after first login and connect a live SMS/email provider to set `DEMO_OTP_MODE=false`.
