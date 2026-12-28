'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword, slugify } = require('../lib/security');
const { addDaysISO } = require('../lib/utils');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'om-groceries.db');
const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL,
      address TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
      is_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      phone TEXT,
      code_hash TEXT NOT NULL,
      purpose TEXT NOT NULL CHECK(purpose IN ('register', 'reset_password')),
      attempts INTEGER NOT NULL DEFAULT 0,
      used INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      icon TEXT DEFAULT 'leaf',
      image_url TEXT DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      unit TEXT NOT NULL DEFAULT '500 g',
      price REAL NOT NULL CHECK(price >= 0),
      discount_percent REAL NOT NULL DEFAULT 0 CHECK(discount_percent >= 0 AND discount_percent <= 90),
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
      image_url TEXT DEFAULT '',
      expiry_date TEXT,
      origin TEXT DEFAULT 'Local Partner Farms',
      is_organic INTEGER NOT NULL DEFAULT 0,
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS offers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      badge TEXT DEFAULT 'OFFER',
      code TEXT UNIQUE,
      discount_type TEXT NOT NULL DEFAULT 'percent' CHECK(discount_type IN ('percent', 'flat')),
      discount_value REAL NOT NULL CHECK(discount_value >= 0),
      min_order REAL NOT NULL DEFAULT 0,
      valid_until TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity > 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, product_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wishlist_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, product_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      user_id INTEGER,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      shipping_address TEXT NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'COD',
      status TEXT NOT NULL DEFAULT 'Placed' CHECK(status IN ('Placed', 'Confirmed', 'Packed', 'Out for Delivery', 'Delivered', 'Cancelled')),
      subtotal REAL NOT NULL DEFAULT 0,
      product_discount_total REAL NOT NULL DEFAULT 0,
      coupon_code TEXT,
      coupon_discount REAL NOT NULL DEFAULT 0,
      delivery_fee REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      delivery_slot TEXT DEFAULT 'Express (30-45 mins)',
      notes TEXT DEFAULT '',
      placed_by TEXT NOT NULL DEFAULT 'customer',
      eta_text TEXT DEFAULT 'Within 45 mins',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      product_image TEXT DEFAULT '',
      unit TEXT DEFAULT '',
      unit_price REAL NOT NULL,
      discount_percent REAL NOT NULL DEFAULT 0,
      final_unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL,
      line_total REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS order_tracking_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blogs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      excerpt TEXT NOT NULL,
      content_html TEXT NOT NULL,
      cover_image TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT 'OM Engineering Team',
      category TEXT NOT NULL DEFAULT 'Engineering',
      tags TEXT DEFAULT '',
      read_time TEXT NOT NULL DEFAULT '6 min read',
      meta_title TEXT NOT NULL,
      meta_description TEXT NOT NULL,
      meta_keywords TEXT NOT NULL,
      published_at TEXT NOT NULL DEFAULT (date('now')),
      is_published INTEGER NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_products_expiry ON products(expiry_date);
    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_number ON orders(order_number);
    CREATE INDEX IF NOT EXISTS idx_otp_email ON otp_codes(email, purpose);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  `);
}

function seedData() {
  // 1. Seed required Admin Account: admin@gmail.com / Admin@123 (SHA-256 salted)
  const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get('admin@gmail.com');
  if (!existingAdmin) {
    db.prepare(`
      INSERT INTO users (name, email, phone, address, password_hash, role, is_verified)
      VALUES (?, ?, ?, ?, ?, 'admin', 1)
    `).run(
      'OM Store Admin',
      'admin@gmail.com',
      '9999999999',
      'OM Fresh HQ, Green Market Hub, Bengaluru 560001',
      hashPassword('Admin@123')
    );
  }

  // Seed a sample verified customer account for easy testing
  const existingCustomer = db.prepare('SELECT id FROM users WHERE email = ?').get('priya@omfresh.in');
  let sampleUserId;
  if (!existingCustomer) {
    const info = db.prepare(`
      INSERT INTO users (name, email, phone, address, password_hash, role, is_verified)
      VALUES (?, ?, ?, ?, ?, 'user', 1)
    `).run(
      'Priya Sharma',
      'priya@omfresh.in',
      '9876543210',
      '42 Indiranagar 100ft Road, Bengaluru 560038',
      hashPassword('Fresh@123')
    );
    sampleUserId = Number(info.lastInsertRowid);
  } else {
    sampleUserId = existingCustomer.id;
  }

  // 2. Seed Categories
  const categoryCount = db.prepare('SELECT COUNT(*) AS count FROM categories').get().count;
  if (categoryCount === 0) {
    const insertCat = db.prepare(`
      INSERT INTO categories (name, slug, description, icon, image_url, sort_order)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const categories = [
      ['Fresh Vegetables', 'fresh-vegetables', 'Crisp farm-picked seasonal vegetables & leafy greens.', 'carrot', '/images/cat-produce.jpg', 1],
      ['Seasonal Fruits', 'seasonal-fruits', 'Tree-ripened orchard fruits & antioxidant-rich berries.', 'apple', '/images/products/cat-fruits.jpg', 2],
      ['Dairy & Eggs', 'dairy-eggs', 'Farm milk, cultured butter, artisan curd & free-range eggs.', 'milk', '/images/products/cat-dairy-bakery.jpg', 3],
      ['Artisan Bakery', 'artisan-bakery', 'Small-batch sourdough, multigrain loaves & warm rolls.', 'croissant', '/images/products/cat-bakery.jpg', 4],
      ['Organic Pantry', 'organic-pantry', 'Cold-pressed oils, ancient grains, raw honey & nuts.', 'wheat', '/images/products/raw-wildflower-honey.jpg', 5],
      ['Fresh Herbs & Spices', 'herbs-spices', 'Aromatic garden herbs and single-origin whole spices.', 'sprout', '/images/products/sweet-genovese-basil.jpg', 6],
    ];
    for (const c of categories) insertCat.run(...c);
  }

  const catMap = {};
  for (const row of db.prepare('SELECT id, slug FROM categories').all()) {
    catMap[row.slug] = row.id;
  }

  // 3. Seed Products (with realistic expiry dates, discounts, and fresh curated imagery)
  const productCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
  if (productCount === 0) {
    const insertProd = db.prepare(`
      INSERT INTO products (
        category_id, name, slug, description, unit, price, discount_percent, stock,
        image_url, expiry_date, origin, is_organic, is_featured, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const products = [
      [catMap['fresh-vegetables'], 'Heirloom Vine Tomatoes', 'heirloom-vine-tomatoes', 'Sun-ripened juicy heirloom tomatoes harvested before dawn for rich sauces and crisp salads.', '500 g', 85, 12, 48, '/images/products/heirloom-vine-tomatoes.jpg', addDaysISO(5), 'Nashik Organic Collective', 1, 1],
      [catMap['fresh-vegetables'], 'Baby Spinach Leaves', 'baby-spinach-leaves', 'Triple-washed tender hydroponic spinach packed cold within 2 hours of harvest.', '250 g', 65, 10, 36, '/images/products/baby-spinach-leaves.jpg', addDaysISO(3), 'OM Hydroponics Farm', 1, 1],
      [catMap['fresh-vegetables'], 'Crisp Rainbow Bell Peppers', 'rainbow-bell-peppers', 'Sweet red, yellow, and orange capsicum rich in Vitamin C and natural crunch.', '500 g', 140, 15, 32, '/images/products/rainbow-bell-peppers.jpg', addDaysISO(6), 'Ooty Greenhouse Farms', 1, 0],
      [catMap['fresh-vegetables'], 'Tender Broccoli Florets', 'tender-broccoli-florets', 'Vibrant deep-green broccoli heads, freshly chilled and ideal for roasting or stir-fries.', '400 g', 95, 5, 29, '/images/products/tender-broccoli-florets.jpg', addDaysISO(4), 'Kodaikanal Valley Farms', 0, 1],
      [catMap['seasonal-fruits'], 'Hass Creamy Avocados', 'hass-creamy-avocados', 'Ready-to-eat buttery Hass avocados hand-graded for perfect texture and flavor.', '2 pcs', 260, 18, 22, '/images/products/hass-creamy-avocados.jpg', addDaysISO(4), 'Coorg Highland Orchards', 1, 1],
      [catMap['seasonal-fruits'], 'Fresh Farm Strawberries', 'fresh-farm-strawberries', 'Aromatic ruby-red Mahabaleshwar strawberries with balanced sweetness and zero wax.', '250 g', 180, 20, 18, '/images/products/fresh-farm-strawberries.jpg', addDaysISO(2), 'Mahabaleshwar Berry Farms', 1, 1],
      [catMap['seasonal-fruits'], 'Alphonso Golden Mangoes', 'alphonso-golden-mangoes', 'Carbide-free, naturally hay-ripened Ratnagiri Alphonso mangoes bursting with tropical aroma.', '1 kg', 480, 10, 25, '/images/products/alphonso-golden-mangoes.jpg', addDaysISO(8), 'Ratnagiri Estate', 1, 1],
      [catMap['seasonal-fruits'], 'Meyer Zest Lemons', 'meyer-zest-lemons', 'Thin-skinned floral lemons packed with bright juice for dressings, teas, and cooking.', '500 g', 90, 0, 60, '/images/products/meyer-zest-lemons.jpg', addDaysISO(14), 'Erode Citrus Groves', 0, 0],
      [catMap['dairy-eggs'], 'A2 Gir Cow Glass-Bottle Milk', 'a2-gir-cow-milk', 'Unprocessed farm-fresh A2 milk chilled to 4°C in returnable sterilized glass bottles.', '1 L', 98, 5, 42, '/images/products/a2-gir-cow-milk.jpg', addDaysISO(2), 'OM Pasture Dairy', 1, 1],
      [catMap['dairy-eggs'], 'Free-Range Brown Eggs', 'free-range-brown-eggs', 'Omega-3 rich golden-yolk eggs from pasture-raised hens fed natural herbal grain.', '6 pcs', 125, 8, 54, '/images/products/free-range-brown-eggs.jpg', addDaysISO(12), 'Mandya Happy Coop', 1, 0],
      [catMap['dairy-eggs'], 'Cultured Artisanal Malai Curd', 'cultured-malai-curd', 'Thick, velvety probiotic curd slow-set overnight in small clay-inspired batches.', '400 g', 78, 0, 35, '/images/products/cultured-malai-curd.jpg', addDaysISO(3), 'OM Pasture Dairy', 0, 0],
      [catMap['artisan-bakery'], 'Country Sourdough Boule', 'country-sourdough-boule', 'Naturally leavened for 28 hours with stone-milled organic wheat for a crackling crust.', '450 g', 195, 10, 14, '/images/products/country-sourdough-boule.jpg', addDaysISO(3), 'OM Bakehouse', 1, 1],
      [catMap['organic-pantry'], 'Cold-Pressed Extra Virgin Olive Oil', 'extra-virgin-olive-oil', 'First cold-pressed single-estate olive oil rich in polyphenols and peppery finish.', '500 ml', 690, 14, 28, '/images/products/extra-virgin-olive-oil.jpg', addDaysISO(210), 'Mediterranean Harvest', 1, 1],
      [catMap['organic-pantry'], 'Raw Wildflower Forest Honey', 'raw-wildflower-honey', 'Unheated, unfiltered raw honey collected responsibly from Nilgiri forest blooms.', '350 g', 340, 12, 30, '/images/products/raw-wildflower-honey.jpg', addDaysISO(365), 'Nilgiri Apiaries', 1, 0],
      [catMap['organic-pantry'], 'California Raw Whole Almonds', 'raw-whole-almonds', 'Crunchy unroasted premium almonds loaded with plant protein, vitamin E, and healthy fats.', '250 g', 310, 15, 45, '/images/products/raw-whole-almonds.jpg', addDaysISO(160), 'Direct Harvest Co.', 0, 1],
      [catMap['herbs-spices'], 'Sweet Genovese Basil Bunch', 'sweet-genovese-basil', 'Fragrant greenhouse-grown fresh basil leaves with roots intact for longer kitchen life.', '100 g', 55, 0, 40, '/images/products/sweet-genovese-basil.jpg', addDaysISO(5), 'OM Hydroponics Farm', 1, 0],
    ];
    for (const p of products) insertProd.run(...p);
  }

  // 4. Seed Offers & Discount Coupons
  const offerCount = db.prepare('SELECT COUNT(*) AS count FROM offers').get().count;
  if (offerCount === 0) {
    const insertOffer = db.prepare(`
      INSERT INTO offers (title, description, badge, code, discount_type, discount_value, min_order, valid_until, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    insertOffer.run(
      'First Harvest Welcome',
      'Get 15% off on your fresh grocery basket of ₹299 or more.',
      '15% OFF',
      'FRESH15',
      'percent',
      15,
      299,
      addDaysISO(60)
    );
    insertOffer.run(
      'Flat ₹75 Weekend Saver',
      'Instant ₹75 discount on farm orders above ₹599.',
      '₹75 OFF',
      'OM75',
      'flat',
      75,
      599,
      addDaysISO(30)
    );
    insertOffer.run(
      'Organic Zero-Waste Deal',
      'Take 10% off healthy pantry & dairy essentials above ₹450.',
      '10% OFF',
      'GREEN10',
      'percent',
      10,
      450,
      addDaysISO(45)
    );
  }

  // 5. Seed 3 Technical Blogs with Generated High-Res Editorial Cover Images
  const blogCount = db.prepare('SELECT COUNT(*) AS count FROM blogs').get().count;
  if (blogCount === 0) {
    const insertBlog = db.prepare(`
      INSERT INTO blogs (
        title, slug, excerpt, content_html, cover_image, author, category, tags, read_time,
        meta_title, meta_description, meta_keywords, published_at, is_published
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    insertBlog.run(
      'Cold-Chain IoT Sensors & Telemetry: Keeping Farm-to-Door Groceries Fresh',
      'cold-chain-iot-sensors-grocery-freshness',
      'How low-power BLE temperature probes, MQTT brokers, and real-time thermal decay curves protect organic produce quality from harvest crates to your kitchen.',
      `
<p>Every leafy green, berry, and glass bottle of A2 milk fights a quiet thermodynamic clock the second it leaves the farm. Traditional grocery logistics relied on manual clipboard checks once per warehouse transfer. At <strong>OM Fresh Groceries</strong>, modern cold-chain engineering replaces guesswork with continuous edge telemetry.</p>

<h2>1. Edge Sensor Architecture inside Produce Crates</h2>
<p>Modern smart crates attach compact Bluetooth Low Energy (BLE 5.3) temperature and relative-humidity nodes costing less than a few dollars at scale. Each sensor wakes every 60 seconds, samples ambient temperature (<code>±0.1°C</code> accuracy) and humidity, buffers readings into local flash when offline, and publishes compact CBOR payloads to an MQTT gateway mounted inside the refrigerated van.</p>

<pre><code>{
  "crateId": "OM-CR-4082",
  "zone": "leafy-greens-02",
  "tempC": 3.4,
  "humidityPct": 91.2,
  "batteryMv": 2980,
  "ts": "2026-12-28T06:40:00Z"
}</code></pre>

<h2>2. MQTT Ingestion & Anomaly Windowing</h2>
<p>Instead of flooding the cloud with noisy single-packet alerts when a delivery door opens for 30 seconds, our ingestion service computes a <strong>rolling 10-minute degree-minutes integral</strong> above the safe crop threshold (for example, 4°C for baby spinach and 2°C for strawberries). Only sustained thermal excursions trigger re-routing or immediate dynamic shelf-life recalculation.</p>

<h2>3. Dynamic Shelf-Life & Expiry Synchronization</h2>
<p>Each temperature excursion subtly accelerates respiration rate (modeled via the Q<sub>10</sub> biological temperature coefficient). By feeding crate telemetry straight into the product catalog's expiry metadata, operations teams can flag <em>Expiring Soon</em> inventory proactively, apply smart markdowns, and ensure customers only receive peak-freshness harvests.</p>

<blockquote>"A single unbroken 2°C–4°C cold chain can extend delicate strawberry and spinach shelf life by 3 to 5 full days compared to unmonitored ambient transit."</blockquote>

<h2>Key Engineering Takeaways</h2>
<ul>
  <li><strong>Buffer first, transmit second:</strong> Store-and-forward ring buffers prevent blind spots during rural farm pickups.</li>
  <li><strong>Use Q<sub>10</sub> decay scoring:</strong> Simple static expiry stickers ignore real transit conditions.</li>
  <li><strong>Design for low battery:</strong> Aggressive deep-sleep duty cycles let coin-cell nodes run 12+ months continuously.</li>
</ul>
      `.trim(),
      '/images/blog-cold-chain-iot.jpg',
      'Aarav Mehta · IoT Systems Lead',
      'IoT & Logistics',
      'IoT,Cold Chain,MQTT,BLE Sensors,Food Tech',
      '6 min read',
      'Cold-Chain IoT Sensors & Telemetry for Fresh Groceries | OM Tech Blog',
      'Learn how BLE temperature sensors, MQTT telemetry pipelines, and Q10 thermal decay modeling keep organic groceries fresh from farm to doorstep.',
      'cold chain IoT, grocery telemetry, MQTT sensors, fresh produce logistics, food tech engineering, OM groceries blog',
      addDaysISO(-6)
    );

    insertBlog.run(
      'Building an SQLite-Backed E-Commerce Engine with Zero-Downtime Inventory Sync',
      'sqlite-ecommerce-engine-inventory-sync',
      'Why embedded SQLite in WAL mode paired with atomic transactions, salted SHA-256 auth, and Node.js powers blazing-fast grocery checkout with zero infrastructure bloat.',
      `
<p>Most teams reach for heavy distributed clusters before their first thousand daily orders. Yet for hyperlocal grocery storefronts with fast read-heavy catalog browsing and bursty checkout writes, <strong>Node.js + SQLite in Write-Ahead Logging (WAL) mode</strong> delivers sub-millisecond queries with rock-solid ACID guarantees.</p>

<h2>1. Enabling WAL Mode & Concurrent Readers</h2>
<p>By default, SQLite uses a rollback journal that blocks readers during writes. Flipping three lightweight PRAGMAs at startup transforms concurrency characteristics completely:</p>

<pre><code>PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;</code></pre>

<p>With WAL enabled, dozens of simultaneous shoppers can filter categories, inspect nutrition details, and search organic produce without ever waiting on an incoming order checkout transaction.</p>

<h2>2. Atomic Stock Reservation at Checkout</h2>
<p>Overselling the last carton of fresh strawberries happens when apps run a naive <em>SELECT stock → check in JS → UPDATE stock</em> sequence outside a transaction. Wrapping the deduction in a single guarded SQL update eliminates race conditions:</p>

<pre><code>UPDATE products
SET stock = stock - ?, updated_at = datetime('now')
WHERE id = ? AND stock >= ?;</code></pre>

<p>Checking <code>changes === 1</code> inside a <code>BEGIN IMMEDIATE ... COMMIT</code> block guarantees two concurrent buyers can never claim the same final unit—if the second update touches zero rows, the entire order rolls back cleanly.</p>

<h2>3. Defense-in-Depth Auth with Salted SHA-256 & HttpOnly Sessions</h2>
<p>Customer passwords are never stored in plaintext. Each credential receives a unique 16-byte cryptographic salt hashed with SHA-256 and verified using <code>crypto.timingSafeEqual</code> to prevent timing side-channel leaks. Session cookies are issued with <code>HttpOnly; SameSite=Lax</code> while only SHA-256 token digests live inside the SQLite <code>sessions</code> table.</p>

<h2>Why It Excels on Cloud Containers like Render</h2>
<ul>
  <li><strong>Zero network hop latency:</strong> Queries run in-process over memory-mapped pages instead of waiting on a remote database VPC roundtrip.</li>
  <li><strong>Instant cold starts:</strong> No connection-pool warm-up delays during auto-scaling or redeploys.</li>
  <li><strong>Simple backups:</strong> A single <code>VACUUM INTO</code> command produces a consistent point-in-time snapshot anytime.</li>
</ul>
      `.trim(),
      '/images/blog-sqlite-inventory.jpg',
      'Neha Kulkarni · Backend Architect',
      'Backend Engineering',
      'SQLite,Node.js,WAL Mode,E-Commerce,SHA-256 Security',
      '7 min read',
      'SQLite E-Commerce Architecture & Inventory Sync | OM Tech Blog',
      'A practical guide to building a fast, ACID-compliant Node.js and SQLite grocery backend with WAL mode, atomic stock decrements, and salted SHA-256 authentication.',
      'SQLite WAL ecommerce, Node.js SQLite tutorial, atomic inventory sync, Render deploy Node SQLite, grocery backend architecture',
      addDaysISO(-3)
    );

    insertBlog.run(
      'How AI Demand Forecasting & Expiry Optimization Cuts Grocery Food Waste by 40%',
      'ai-demand-forecasting-expiry-optimization',
      'Combining time-series demand models, FEFO warehouse picking, and automated discount curves to slash perishable spoilage while keeping shelves effortlessly stocked.',
      `
<p>Perishable groceries carry razor-thin margins: order 15% too little and loyal customers leave empty-handed; order 15% too much and crisp produce spoils before Monday. Predictive demand forecasting paired with <strong>FEFO (First Expired, First Out)</strong> inventory workflows bridges that gap dramatically.</p>

<h2>1. Feature Engineering for Hyperlocal Produce Demand</h2>
<p>Generic moving averages miss real-world spikes. Effective grocery forecasting blends calendar seasonality, local rainfall/temperature, weekend cooking habits, payday cycles, and active promotional codes:</p>

<pre><code>// Weighted demand velocity score (simplified)
function forecastDailyUnits({ histAvg, weekendLift, rainFactor, promoLift }) {
  return Math.ceil(histAvg * weekendLift * rainFactor * promoLift);
}</code></pre>

<h2>2. FEFO Picking Over Traditional FIFO</h2>
<p>FIFO (First In, First Out) assumes every batch ages identically. In reality, two harvests arriving on the same truck may come from different orchards with distinct remaining shelf lives. Indexing the <code>products</code> table by <code>expiry_date</code> ensures admins immediately spot batches crossing the 7-day threshold.</p>

<h2>3. Dynamic Markdown Pricing Engine</h2>
<p>Rather than dumping unsold items at zero margin on expiry day, automated markdown rules nudge demand smoothly ahead of time:</p>
<ul>
  <li><strong>&gt; 7 days left:</strong> Full harvest price (normal organic margin).</li>
  <li><strong>4–7 days left:</strong> Gentle 10–15% featured deal badge on the storefront.</li>
  <li><strong>≤ 3 days left:</strong> Flash 25–35% zero-waste discount promoted at cart checkout.</li>
</ul>

<blockquote>"When freshness alerts flow directly to both store admins and shoppers through transparent discount badges, waste drops by up to 40% while average basket conversion rises."</blockquote>

<h2>Building Responsible, Fresh-First Supply Chains</h2>
<p>Pairing smart expiry dashboards in the OM Admin Console with real-time discount controls empowers neighborhood grocers to deliver fresher food, reward price-conscious families, and build genuinely sustainable farm-to-door logistics.</p>
      `.trim(),
      '/images/blog-ai-forecasting.jpg',
      'Rohan Verma · Data & ML Engineer',
      'AI & Data Science',
      'Machine Learning,Demand Forecasting,FEFO,Zero Waste,Analytics',
      '5 min read',
      'AI Demand Forecasting & Expiry Optimization in Groceries | OM Tech Blog',
      'Discover how time-series demand forecasting, FEFO expiry tracking, and automated markdown discounts cut grocery food waste by up to 40%.',
      'AI demand forecasting grocery, FEFO inventory optimization, food waste reduction tech, dynamic markdown pricing, expiry date management',
      addDaysISO(-1)
    );
  }

  // 6. Seed a realistic sample Order so Order History & Order Tracking shine immediately
  const orderCount = db.prepare('SELECT COUNT(*) AS count FROM orders').get().count;
  if (orderCount === 0 && sampleUserId) {
    const p1 = db.prepare('SELECT * FROM products WHERE slug = ?').get('heirloom-vine-tomatoes');
    const p2 = db.prepare('SELECT * FROM products WHERE slug = ?').get('hass-creamy-avocados');
    const p3 = db.prepare('SELECT * FROM products WHERE slug = ?').get('a2-gir-cow-milk');
    if (p1 && p2 && p3) {
      const subtotal = p1.price * 2 + p2.price * 1 + p3.price * 2;
      const p1Final = Math.round(p1.price * (1 - p1.discount_percent / 100) * 100) / 100;
      const p2Final = Math.round(p2.price * (1 - p2.discount_percent / 100) * 100) / 100;
      const p3Final = Math.round(p3.price * (1 - p3.discount_percent / 100) * 100) / 100;
      const net = p1Final * 2 + p2Final * 1 + p3Final * 2;
      const prodDiscount = Math.round((subtotal - net) * 100) / 100;
      const deliveryFee = net >= 499 ? 0 : 39;
      const total = Math.round((net + deliveryFee) * 100) / 100;

      const orderInfo = db.prepare(`
        INSERT INTO orders (
          order_number, user_id, customer_name, customer_email, customer_phone,
          shipping_address, payment_method, status, subtotal, product_discount_total,
          coupon_code, coupon_discount, delivery_fee, total_amount, delivery_slot,
          notes, placed_by, eta_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Out for Delivery', ?, ?, NULL, 0, ?, ?, 'Express (30-45 mins)', 'Leave at doorstep bell', 'customer', 'Arriving in ~18 mins')
      `).run(
        'OM-1001',
        sampleUserId,
        'Priya Sharma',
        'priya@omfresh.in',
        '9876543210',
        '42 Indiranagar 100ft Road, Bengaluru 560038',
        'UPI',
        subtotal,
        prodDiscount,
        deliveryFee,
        total
      );
      const orderId = Number(orderInfo.lastInsertRowid);
      const insertItem = db.prepare(`
        INSERT INTO order_items (order_id, product_id, product_name, product_image, unit, unit_price, discount_percent, final_unit_price, quantity, line_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertItem.run(orderId, p1.id, p1.name, p1.image_url, p1.unit, p1.price, p1.discount_percent, p1Final, 2, p1Final * 2);
      insertItem.run(orderId, p2.id, p2.name, p2.image_url, p2.unit, p2.price, p2.discount_percent, p2Final, 1, p2Final);
      insertItem.run(orderId, p3.id, p3.name, p3.image_url, p3.unit, p3.price, p3.discount_percent, p3Final, 2, p3Final * 2);

      const insertEvent = db.prepare('INSERT INTO order_tracking_events (order_id, status, note, created_at) VALUES (?, ?, ?, ?)');
      insertEvent.run(orderId, 'Placed', 'Order received by OM Fresh Groceries.', new Date(Date.now() - 45 * 60000).toISOString());
      insertEvent.run(orderId, 'Confirmed', 'Payment verified and farm-fresh stock reserved.', new Date(Date.now() - 38 * 60000).toISOString());
      insertEvent.run(orderId, 'Packed', 'Packed in chilled insulated crate (4°C).', new Date(Date.now() - 25 * 60000).toISOString());
      insertEvent.run(orderId, 'Out for Delivery', 'Rider Kabir is on the way with your fresh order.', new Date(Date.now() - 12 * 60000).toISOString());
    }
  }
}

initSchema();
seedData();

function nextOrderNumber() {
  const row = db.prepare('SELECT MAX(id) AS maxId FROM orders').get();
  const nextNum = 1001 + (row && row.maxId ? Number(row.maxId) : 0);
  return `OM-${nextNum}`;
}

function uniqueSlug(table, baseTitle) {
  const base = slugify(baseTitle);
  let candidate = base;
  let counter = 1;
  while (db.prepare(`SELECT 1 FROM ${table} WHERE slug = ?`).get(candidate)) {
    counter += 1;
    candidate = `${base}-${counter}`;
  }
  return candidate;
}

module.exports = {
  db,
  DB_PATH,
  nextOrderNumber,
  uniqueSlug,
};
