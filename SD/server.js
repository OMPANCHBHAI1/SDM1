'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const { db, DB_PATH, nextOrderNumber, uniqueSlug } = require('./db/database');
const {
  hashPassword,
  verifyPassword,
  sha256,
  generateSessionToken,
  generateOTP,
  isValidPhone,
  isValidOTP,
  isValidEmail,
  isValidPassword,
} = require('./lib/security');
const {
  MIME_TYPES,
  sendJson,
  sendHtml,
  sendText,
  readJsonBody,
  parseCookies,
  makeCookieHeader,
  sanitizeImageUrl,
  roundMoney,
  getExpiryStatus,
} = require('./lib/utils');
const {
  generateRobotsTxt,
  generateSitemapXml,
  renderBlogListPage,
  renderBlogPostPage,
  renderProductSeoPage,
} = require('./lib/seo');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_COOKIE = 'om_session';
const SESSION_DAYS = 7;
const FREE_DELIVERY_THRESHOLD = 499;
const DELIVERY_FEE = 39;
const DEMO_OTP_MODE = process.env.DEMO_OTP_MODE !== 'false';
const VALID_ORDER_STATUSES = ['Placed', 'Confirmed', 'Packed', 'Out for Delivery', 'Delivered', 'Cancelled'];

function isSecureCookie(req) {
  return process.env.NODE_ENV === 'production' && (req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted);
}

function decorateProduct(p) {
  if (!p) return null;
  const discountPct = Number(p.discount_percent || 0);
  const finalPrice = roundMoney(Number(p.price) * (1 - discountPct / 100));
  const expiryInfo = getExpiryStatus(p.expiry_date);
  return {
    ...p,
    price: roundMoney(p.price),
    discount_percent: discountPct,
    final_price: finalPrice,
    savings: roundMoney(Number(p.price) - finalPrice),
    expiry_status: expiryInfo.status,
    expiry_days_left: expiryInfo.daysLeft,
    expiry_label: expiryInfo.label,
  };
}

function safeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    address: u.address,
    role: u.role,
    is_verified: Boolean(u.is_verified),
    created_at: u.created_at,
  };
}

function getSessionUser(req) {
  const cookies = parseCookies(req);
  let rawToken = cookies[SESSION_COOKIE] || '';
  if (!rawToken && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    rawToken = req.headers.authorization.slice(7).trim();
  }
  if (!rawToken) return null;

  const tokenHash = sha256(rawToken);
  const row = db.prepare(`
    SELECT u.*, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash);

  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return row;
}

function createSession(userId, req) {
  const rawToken = generateSessionToken();
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(tokenHash, userId, expiresAt);
  const cookie = makeCookieHeader(SESSION_COOKIE, rawToken, {
    maxAge: SESSION_DAYS * 24 * 60 * 60,
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecureCookie(req),
  });
  return { rawToken, cookie };
}

function clearSession(req) {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE];
  if (rawToken) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(rawToken));
  }
  return makeCookieHeader(SESSION_COOKIE, '', {
    maxAge: 0,
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecureCookie(req),
  });
}

function createOtp(email, phone, purpose) {
  const code = generateOTP();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  db.prepare('UPDATE otp_codes SET used = 1 WHERE email = ? AND purpose = ? AND used = 0').run(email, purpose);
  db.prepare(`
    INSERT INTO otp_codes (email, phone, code_hash, purpose, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(email, phone || '', sha256(code), purpose, expiresAt);
  return { code, expiresAt };
}

function verifyOtpRecord(email, code, purpose) {
  const record = db.prepare(`
    SELECT * FROM otp_codes
    WHERE email = ? AND purpose = ? AND used = 0
    ORDER BY id DESC LIMIT 1
  `).get(email, purpose);

  if (!record) return { ok: false, message: 'No active OTP found. Please request a new 4-digit OTP.' };
  if (new Date(record.expires_at).getTime() <= Date.now()) {
    db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(record.id);
    return { ok: false, message: 'OTP expired. Please resend a fresh 4-digit OTP.' };
  }
  if (record.attempts >= 5) {
    db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(record.id);
    return { ok: false, message: 'Too many invalid attempts. Please request a new OTP.' };
  }
  if (sha256(code) !== record.code_hash) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(record.id);
    return { ok: false, message: 'Invalid 4-digit OTP. Please try again.' };
  }
  db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(record.id);
  return { ok: true };
}

function getUserCounts(userId) {
  const cartRow = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS count FROM cart_items WHERE user_id = ?').get(userId);
  const wishRow = db.prepare('SELECT COUNT(*) AS count FROM wishlist_items WHERE user_id = ?').get(userId);
  return { cartCount: Number(cartRow.count || 0), wishlistCount: Number(wishRow.count || 0) };
}

function calculateCoupon(code, netSubtotal) {
  if (!code || !String(code).trim()) return { coupon: null, discount: 0, error: null };
  const normalized = String(code).trim().toUpperCase();
  const offer = db.prepare('SELECT * FROM offers WHERE UPPER(code) = ? AND is_active = 1').get(normalized);
  if (!offer) return { coupon: null, discount: 0, error: 'Invalid or inactive coupon code.' };
  if (offer.valid_until) {
    const end = new Date(`${offer.valid_until}T23:59:59`);
    if (end.getTime() < Date.now()) return { coupon: null, discount: 0, error: 'This coupon has expired.' };
  }
  if (netSubtotal < Number(offer.min_order || 0)) {
    return { coupon: null, discount: 0, error: `Minimum order ₹${offer.min_order} required for code ${offer.code}.` };
  }
  let discount = 0;
  if (offer.discount_type === 'percent') {
    discount = roundMoney((netSubtotal * Number(offer.discount_value)) / 100);
  } else {
    discount = roundMoney(Math.min(Number(offer.discount_value), netSubtotal));
  }
  return { coupon: offer, discount, error: null };
}

function getCartDetails(userId, couponCode = '') {
  const rows = db.prepare(`
    SELECT c.quantity, p.*, cat.name AS category_name
    FROM cart_items c
    JOIN products p ON p.id = c.product_id
    LEFT JOIN categories cat ON cat.id = p.category_id
    WHERE c.user_id = ? AND p.is_active = 1
    ORDER BY c.id DESC
  `).all(userId);

  let rawSubtotal = 0;
  let netSubtotal = 0;
  const items = rows.map((r) => {
    const prod = decorateProduct(r);
    const qty = Number(r.quantity);
    const lineRaw = roundMoney(prod.price * qty);
    const lineTotal = roundMoney(prod.final_price * qty);
    rawSubtotal += lineRaw;
    netSubtotal += lineTotal;
    return {
      product_id: prod.id,
      name: prod.name,
      slug: prod.slug,
      unit: prod.unit,
      category_name: prod.category_name || 'Fresh',
      image_url: prod.image_url,
      price: prod.price,
      discount_percent: prod.discount_percent,
      final_price: prod.final_price,
      stock: prod.stock,
      expiry_date: prod.expiry_date,
      expiry_status: prod.expiry_status,
      quantity: qty,
      line_total: lineTotal,
    };
  });

  rawSubtotal = roundMoney(rawSubtotal);
  netSubtotal = roundMoney(netSubtotal);
  const productDiscountTotal = roundMoney(rawSubtotal - netSubtotal);
  const couponResult = calculateCoupon(couponCode, netSubtotal);
  const afterCoupon = Math.max(0, roundMoney(netSubtotal - couponResult.discount));
  const deliveryFee = items.length === 0 ? 0 : afterCoupon >= FREE_DELIVERY_THRESHOLD ? 0 : DELIVERY_FEE;
  const totalAmount = roundMoney(afterCoupon + deliveryFee);

  return {
    items,
    item_count: items.reduce((s, i) => s + i.quantity, 0),
    subtotal: rawSubtotal,
    net_subtotal: netSubtotal,
    product_discount_total: productDiscountTotal,
    coupon_code: couponResult.coupon ? couponResult.coupon.code : null,
    coupon_discount: couponResult.discount,
    coupon_error: couponResult.error,
    delivery_fee: deliveryFee,
    free_delivery_threshold: FREE_DELIVERY_THRESHOLD,
    total_amount: totalAmount,
  };
}

function enrichOrder(order) {
  if (!order) return null;
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(order.id);
  const events = db.prepare('SELECT status, note, created_at FROM order_tracking_events WHERE order_id = ? ORDER BY id ASC').all(order.id);
  return { ...order, items, tracking_events: events };
}

function placeOrderTransaction({
  userId = null,
  customerName,
  customerEmail,
  customerPhone,
  shippingAddress,
  paymentMethod = 'COD',
  couponCode = '',
  deliverySlot = 'Express (30-45 mins)',
  notes = '',
  placedBy = 'customer',
  requestedItems,
}) {
  if (!Array.isArray(requestedItems) || requestedItems.length === 0) {
    const err = new Error('Order must contain at least one item.');
    err.statusCode = 400;
    throw err;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    let rawSubtotal = 0;
    let netSubtotal = 0;
    const preparedItems = [];

    for (const reqItem of requestedItems) {
      const productId = Number(reqItem.product_id || reqItem.productId);
      const qty = Math.floor(Number(reqItem.quantity || 0));
      if (!productId || qty <= 0) {
        throw Object.assign(new Error('Invalid order item or quantity.'), { statusCode: 400 });
      }
      const product = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(productId);
      if (!product) {
        throw Object.assign(new Error(`Product #${productId} is unavailable.`), { statusCode: 404 });
      }
      const upd = db.prepare("UPDATE products SET stock = stock - ?, updated_at = datetime('now') WHERE id = ? AND stock >= ?").run(qty, productId, qty);
      if (upd.changes !== 1) {
        throw Object.assign(new Error(`Insufficient stock for "${product.name}". Only ${product.stock} left.`), { statusCode: 409 });
      }
      const unitPrice = roundMoney(product.price);
      const discPct = Number(product.discount_percent || 0);
      const finalUnit = roundMoney(unitPrice * (1 - discPct / 100));
      rawSubtotal += roundMoney(unitPrice * qty);
      netSubtotal += roundMoney(finalUnit * qty);
      preparedItems.push({
        product_id: product.id,
        product_name: product.name,
        product_image: product.image_url,
        unit: product.unit,
        unit_price: unitPrice,
        discount_percent: discPct,
        final_unit_price: finalUnit,
        quantity: qty,
        line_total: roundMoney(finalUnit * qty),
      });
    }

    rawSubtotal = roundMoney(rawSubtotal);
    netSubtotal = roundMoney(netSubtotal);
    const prodDiscTotal = roundMoney(rawSubtotal - netSubtotal);
    const couponRes = calculateCoupon(couponCode, netSubtotal);
    if (couponCode && couponRes.error) {
      throw Object.assign(new Error(couponRes.error), { statusCode: 400 });
    }
    const afterCoupon = Math.max(0, roundMoney(netSubtotal - couponRes.discount));
    const deliveryFee = afterCoupon >= FREE_DELIVERY_THRESHOLD ? 0 : DELIVERY_FEE;
    const totalAmount = roundMoney(afterCoupon + deliveryFee);
    const orderNumber = nextOrderNumber();
    const initialStatus = placedBy === 'admin' ? 'Confirmed' : 'Placed';
    const etaText = deliverySlot.includes('Express') ? 'Within 45 mins' : deliverySlot;

    const info = db.prepare(`
      INSERT INTO orders (
        order_number, user_id, customer_name, customer_email, customer_phone,
        shipping_address, payment_method, status, subtotal, product_discount_total,
        coupon_code, coupon_discount, delivery_fee, total_amount, delivery_slot,
        notes, placed_by, eta_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderNumber,
      userId,
      String(customerName).trim(),
      String(customerEmail).trim().toLowerCase(),
      String(customerPhone).trim(),
      String(shippingAddress).trim(),
      String(paymentMethod || 'COD').trim(),
      initialStatus,
      rawSubtotal,
      prodDiscTotal,
      couponRes.coupon ? couponRes.coupon.code : null,
      couponRes.discount,
      deliveryFee,
      totalAmount,
      deliverySlot,
      String(notes || '').trim(),
      placedBy,
      etaText
    );
    const orderId = Number(info.lastInsertRowid);

    const insertItem = db.prepare(`
      INSERT INTO order_items (
        order_id, product_id, product_name, product_image, unit,
        unit_price, discount_percent, final_unit_price, quantity, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const it of preparedItems) {
      insertItem.run(orderId, it.product_id, it.product_name, it.product_image, it.unit, it.unit_price, it.discount_percent, it.final_unit_price, it.quantity, it.line_total);
    }

    db.prepare('INSERT INTO order_tracking_events (order_id, status, note) VALUES (?, ?, ?)').run(
      orderId,
      initialStatus,
      placedBy === 'admin'
        ? 'Order placed directly by OM Store Admin and confirmed.'
        : 'Order received by OM Fresh Groceries. Preparing your fresh harvest!'
    );

    if (placedBy === 'customer' && userId) {
      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
    }

    db.exec('COMMIT');
    return enrichOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function mergeGuestCart(userId, guestItems) {
  if (!Array.isArray(guestItems) || guestItems.length === 0) return;
  const upsert = db.prepare(`
    INSERT INTO cart_items (user_id, product_id, quantity)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, product_id) DO UPDATE SET quantity = MIN(99, cart_items.quantity + excluded.quantity)
  `);
  for (const item of guestItems) {
    const pid = Number(item.product_id || item.productId || item.id);
    const qty = Math.max(1, Math.min(20, Math.floor(Number(item.quantity || 1))));
    if (!pid) continue;
    const prod = db.prepare('SELECT id, stock FROM products WHERE id = ? AND is_active = 1').get(pid);
    if (prod && prod.stock > 0) {
      upsert.run(userId, pid, Math.min(qty, prod.stock));
    }
  }
}

function requireAuth(req, res) {
  const user = getSessionUser(req);
  if (!user) {
    sendJson(res, 401, { error: 'Please sign in to continue.' });
    return null;
  }
  return user;
}

function requireAdmin(req, res) {
  const user = getSessionUser(req);
  if (!user) {
    sendJson(res, 401, { error: 'Admin login required.' });
    return null;
  }
  if (user.role !== 'admin') {
    sendJson(res, 403, { error: 'Admin access required.' });
    return null;
  }
  return user;
}

function serveStaticFile(req, res, pathname) {
  let relPath = pathname === '/' ? '/index.html' : pathname;
  try {
    relPath = decodeURIComponent(relPath);
  } catch {
    return sendText(res, 400, 'Bad Request');
  }

  const safePath = path.normalize(path.join(PUBLIC_DIR, relPath));
  if (!safePath.startsWith(PUBLIC_DIR)) {
    return sendText(res, 403, 'Forbidden');
  }

  if (!fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
    // Allow clean extensionless html paths like /cart -> /cart.html
    const htmlFallback = `${safePath}.html`;
    if (fs.existsSync(htmlFallback) && htmlFallback.startsWith(PUBLIC_DIR)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(htmlFallback).pipe(res);
    }
    return sendHtml(
      res,
      404,
      `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page Not Found | OM Fresh Groceries</title><script src="https://cdn.tailwindcss.com"></script></head><body class="min-h-screen flex items-center justify-center bg-slate-50 text-slate-900 p-6"><div class="text-center max-w-md"><p class="text-6xl font-black text-emerald-600 mb-3">404</p><h1 class="text-2xl font-bold mb-2">Fresh page not found</h1><p class="text-slate-600 mb-6">The page you are looking for might have moved or harvested out.</p><a href="/" class="inline-block px-6 py-3 rounded-full bg-emerald-600 text-white font-semibold hover:bg-emerald-700">Back to OM Store</a></div></body></html>`
    );
  }

  const ext = path.extname(safePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.ico'].includes(ext)
    ? 'public, max-age=86400'
    : 'no-cache';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(safePath).pipe(res);
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

async function handleApi(req, res, pathname, url) {
  const method = req.method.toUpperCase();

  // Health Check (Render)
  if (method === 'GET' && pathname === '/api/health') {
    const productCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
    return sendJson(res, 200, { status: 'ok', service: 'om-fresh-groceries', products: productCount, time: new Date().toISOString() });
  }

  // ---------- AUTH ----------
  if (method === 'POST' && pathname === '/api/auth/register') {
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const address = String(body.address || '').trim();
    const password = String(body.password || '');

    if (name.length < 2) return sendJson(res, 400, { error: 'Please enter your full name (at least 2 characters).' });
    if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Please enter a valid email address.' });
    if (!isValidPhone(phone)) return sendJson(res, 400, { error: 'Contact number must be exactly 10 digits.' });
    if (address.length < 5) return sendJson(res, 400, { error: 'Please enter a complete delivery address.' });
    if (!isValidPassword(password)) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });

    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (existing && existing.is_verified) {
      return sendJson(res, 409, { error: 'An account with this email already exists. Please sign in.' });
    }

    const passwordHash = hashPassword(password);
    if (existing && !existing.is_verified) {
      db.prepare(`
        UPDATE users SET name = ?, phone = ?, address = ?, password_hash = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(name, phone, address, passwordHash, existing.id);
    } else {
      db.prepare(`
        INSERT INTO users (name, email, phone, address, password_hash, role, is_verified)
        VALUES (?, ?, ?, ?, ?, 'user', 0)
      `).run(name, email, phone, address, passwordHash);
    }

    const otp = createOtp(email, phone, 'register');
    return sendJson(res, 200, {
      message: '4-digit OTP sent for account verification.',
      email,
      expiresInMinutes: 10,
      ...(DEMO_OTP_MODE ? { demoOtp: otp.code } : {}),
    });
  }

  if (method === 'POST' && pathname === '/api/auth/verify-otp') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const otp = String(body.otp || '').trim();
    if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Valid email is required.' });
    if (!isValidOTP(otp)) return sendJson(res, 400, { error: 'OTP must be a 4-digit number.' });

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) return sendJson(res, 404, { error: 'Account not found for this email.' });

    const check = verifyOtpRecord(email, otp, 'register');
    if (!check.ok) return sendJson(res, 400, { error: check.message });

    db.prepare("UPDATE users SET is_verified = 1, updated_at = datetime('now') WHERE id = ?").run(user.id);
    if (Array.isArray(body.guestCart)) mergeGuestCart(user.id, body.guestCart);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    const { cookie } = createSession(updated.id, req);
    return sendJson(
      res,
      200,
      { message: 'Email verified & account activated!', user: safeUser(updated), counts: getUserCounts(updated.id) },
      { 'Set-Cookie': cookie }
    );
  }

  if (method === 'POST' && pathname === '/api/auth/resend-otp') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const purpose = body.purpose === 'reset_password' ? 'reset_password' : 'register';
    if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Valid email is required.' });

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) return sendJson(res, 404, { error: 'No account found with this email.' });

    const otp = createOtp(email, user.phone, purpose);
    return sendJson(res, 200, {
      message: 'A new 4-digit OTP has been generated.',
      email,
      ...(DEMO_OTP_MODE ? { demoOtp: otp.code } : {}),
    });
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!isValidEmail(email) || !password) {
      return sendJson(res, 400, { error: 'Please enter both email and password.' });
    }
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return sendJson(res, 401, { error: 'Invalid email or password.' });
    }
    if (!user.is_verified) {
      const otp = createOtp(email, user.phone, 'register');
      return sendJson(res, 403, {
        error: 'Please verify your 4-digit OTP before signing in.',
        requiresOtp: true,
        email,
        ...(DEMO_OTP_MODE ? { demoOtp: otp.code } : {}),
      });
    }

    if (Array.isArray(body.guestCart)) mergeGuestCart(user.id, body.guestCart);

    const { cookie } = createSession(user.id, req);
    return sendJson(
      res,
      200,
      { message: `Welcome back, ${user.name}!`, user: safeUser(user), counts: getUserCounts(user.id) },
      { 'Set-Cookie': cookie }
    );
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const cookie = clearSession(req);
    return sendJson(res, 200, { message: 'Logged out successfully.' }, { 'Set-Cookie': cookie });
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    const user = getSessionUser(req);
    if (!user) return sendJson(res, 200, { authenticated: false, user: null, counts: { cartCount: 0, wishlistCount: 0 } });
    return sendJson(res, 200, { authenticated: true, user: safeUser(user), counts: getUserCounts(user.id) });
  }

  if (method === 'POST' && pathname === '/api/auth/forgot-password') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Please enter a valid registered email.' });

    const user = db.prepare('SELECT id, phone FROM users WHERE email = ?').get(email);
    if (!user) return sendJson(res, 404, { error: 'No account found with this email address.' });

    const otp = createOtp(email, user.phone, 'reset_password');
    return sendJson(res, 200, {
      message: 'Password reset 4-digit OTP generated.',
      email,
      ...(DEMO_OTP_MODE ? { demoOtp: otp.code } : {}),
    });
  }

  if (method === 'POST' && pathname === '/api/auth/reset-password') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const otp = String(body.otp || '').trim();
    const newPassword = String(body.newPassword || '');

    if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Valid email is required.' });
    if (!isValidOTP(otp)) return sendJson(res, 400, { error: 'Please enter a valid 4-digit OTP.' });
    if (!isValidPassword(newPassword)) return sendJson(res, 400, { error: 'New password must be at least 6 characters.' });

    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (!user) return sendJson(res, 404, { error: 'Account not found.' });

    const check = verifyOtpRecord(email, otp, 'reset_password');
    if (!check.ok) return sendJson(res, 400, { error: check.message });

    db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(hashPassword(newPassword), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    return sendJson(res, 200, { message: 'Password reset successful! You can now sign in with your new password.' });
  }

  // ---------- USER PROFILE ----------
  if (method === 'PUT' && pathname === '/api/user/profile') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    const phone = String(body.phone || '').trim();
    const address = String(body.address || '').trim();

    if (name.length < 2) return sendJson(res, 400, { error: 'Name must be at least 2 characters.' });
    if (!isValidPhone(phone)) return sendJson(res, 400, { error: 'Contact number must be exactly 10 digits.' });
    if (address.length < 5) return sendJson(res, 400, { error: 'Please enter a valid address.' });

    db.prepare("UPDATE users SET name = ?, phone = ?, address = ?, updated_at = datetime('now') WHERE id = ?").run(name, phone, address, user.id);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    return sendJson(res, 200, { message: 'Profile updated successfully.', user: safeUser(updated) });
  }

  if (method === 'PUT' && pathname === '/api/user/change-password') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');

    if (!verifyPassword(currentPassword, user.password_hash)) {
      return sendJson(res, 400, { error: 'Current password is incorrect.' });
    }
    if (!isValidPassword(newPassword)) {
      return sendJson(res, 400, { error: 'New password must be at least 6 characters.' });
    }

    db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(hashPassword(newPassword), user.id);
    return sendJson(res, 200, { message: 'Password updated successfully.' });
  }

  // ---------- PUBLIC CATALOG ----------
  if (method === 'GET' && pathname === '/api/catalog') {
    const category = url.searchParams.get('category') || '';
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    const sort = url.searchParams.get('sort') || 'featured';
    const organicOnly = url.searchParams.get('organic') === '1';
    const discountedOnly = url.searchParams.get('discounted') === '1';

    const categories = db.prepare(`
      SELECT c.*, COUNT(p.id) AS product_count
      FROM categories c
      LEFT JOIN products p ON p.category_id = c.id AND p.is_active = 1
      WHERE c.is_active = 1
      GROUP BY c.id
      ORDER BY c.sort_order ASC, c.name ASC
    `).all();

    const offers = db.prepare(`
      SELECT * FROM offers
      WHERE is_active = 1 AND (valid_until IS NULL OR valid_until = '' OR valid_until >= date('now'))
      ORDER BY id DESC
    `).all();

    let query = `
      SELECT p.*, c.name AS category_name, c.slug AS category_slug
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.is_active = 1
    `;
    const params = [];

    if (category && category !== 'all') {
      query += ' AND c.slug = ?';
      params.push(category);
    }
    if (search) {
      query += ' AND (LOWER(p.name) LIKE ? OR LOWER(p.description) LIKE ? OR LOWER(COALESCE(c.name, \'\')) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (organicOnly) query += ' AND p.is_organic = 1';
    if (discountedOnly) query += ' AND p.discount_percent > 0';

    if (sort === 'price_asc') query += ' ORDER BY (p.price * (1 - p.discount_percent / 100.0)) ASC';
    else if (sort === 'price_desc') query += ' ORDER BY (p.price * (1 - p.discount_percent / 100.0)) DESC';
    else if (sort === 'discount') query += ' ORDER BY p.discount_percent DESC, p.id DESC';
    else if (sort === 'expiry') query += ' ORDER BY COALESCE(p.expiry_date, \'9999-12-31\') ASC';
    else query += ' ORDER BY p.is_featured DESC, p.id DESC';

    const products = db.prepare(query).all(...params).map(decorateProduct);
    const currentUser = getSessionUser(req);
    const wishlistIds = currentUser
      ? db.prepare('SELECT product_id FROM wishlist_items WHERE user_id = ?').all(currentUser.id).map((r) => r.product_id)
      : [];

    return sendJson(res, 200, { categories, offers, products, wishlistIds });
  }

  if (method === 'GET' && /^\/api\/products\/\d+$/.test(pathname)) {
    const id = Number(pathname.split('/').pop());
    const prod = db.prepare(`
      SELECT p.*, c.name AS category_name, c.slug AS category_slug
      FROM products p LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.id = ? AND p.is_active = 1
    `).get(id);
    if (!prod) return sendJson(res, 404, { error: 'Product not found.' });
    return sendJson(res, 200, { product: decorateProduct(prod) });
  }

  if (method === 'GET' && pathname === '/api/offers') {
    const offers = db.prepare(`
      SELECT * FROM offers WHERE is_active = 1 AND (valid_until IS NULL OR valid_until = '' OR valid_until >= date('now'))
      ORDER BY id DESC
    `).all();
    return sendJson(res, 200, { offers });
  }

  if (method === 'POST' && pathname === '/api/offers/validate') {
    const body = await readJsonBody(req);
    const result = calculateCoupon(body.code, Number(body.subtotal || 0));
    if (result.error) return sendJson(res, 400, { error: result.error });
    return sendJson(res, 200, { offer: result.coupon, discount: result.discount });
  }

  // ---------- BLOGS API ----------
  if (method === 'GET' && pathname === '/api/blogs') {
    const blogs = db.prepare(`
      SELECT id, title, slug, excerpt, cover_image, author, category, tags, read_time, published_at
      FROM blogs WHERE is_published = 1 ORDER BY published_at DESC, id DESC
    `).all();
    return sendJson(res, 200, { blogs });
  }

  if (method === 'GET' && pathname.startsWith('/api/blogs/')) {
    const slug = pathname.slice('/api/blogs/'.length);
    const blog = db.prepare('SELECT * FROM blogs WHERE slug = ? AND is_published = 1').get(slug);
    if (!blog) return sendJson(res, 404, { error: 'Blog post not found.' });
    return sendJson(res, 200, { blog });
  }

  // ---------- CART ----------
  if (method === 'GET' && pathname === '/api/cart') {
    const user = requireAuth(req, res);
    if (!user) return;
    const coupon = url.searchParams.get('coupon') || '';
    return sendJson(res, 200, getCartDetails(user.id, coupon));
  }

  if (method === 'POST' && pathname === '/api/cart') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    const productId = Number(body.product_id || body.productId);
    const quantity = Math.max(1, Math.floor(Number(body.quantity || 1)));

    const product = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(productId);
    if (!product) return sendJson(res, 404, { error: 'Product not found.' });
    if (product.stock <= 0) return sendJson(res, 409, { error: 'This item is currently out of stock.' });

    const existing = db.prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND product_id = ?').get(user.id, productId);
    const nextQty = Math.min(product.stock, (existing ? existing.quantity : 0) + quantity);

    db.prepare(`
      INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?, ?, ?)
      ON CONFLICT(user_id, product_id) DO UPDATE SET quantity = ?
    `).run(user.id, productId, nextQty, nextQty);

    return sendJson(res, 200, { message: `${product.name} added to cart.`, ...getCartDetails(user.id) });
  }

  if (method === 'POST' && pathname === '/api/cart/sync') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    mergeGuestCart(user.id, body.items || []);
    return sendJson(res, 200, getCartDetails(user.id));
  }

  if (method === 'PUT' && /^\/api\/cart\/\d+$/.test(pathname)) {
    const user = requireAuth(req, res);
    if (!user) return;
    const productId = Number(pathname.split('/').pop());
    const body = await readJsonBody(req);
    const quantity = Math.floor(Number(body.quantity || 0));

    if (quantity <= 0) {
      db.prepare('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?').run(user.id, productId);
    } else {
      const product = db.prepare('SELECT stock FROM products WHERE id = ? AND is_active = 1').get(productId);
      if (!product) return sendJson(res, 404, { error: 'Product not found.' });
      const clamped = Math.min(product.stock, quantity);
      if (clamped <= 0) {
        db.prepare('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?').run(user.id, productId);
      } else {
        db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND product_id = ?').run(clamped, user.id, productId);
      }
    }
    return sendJson(res, 200, getCartDetails(user.id, body.coupon || ''));
  }

  if (method === 'DELETE' && /^\/api\/cart\/\d+$/.test(pathname)) {
    const user = requireAuth(req, res);
    if (!user) return;
    const productId = Number(pathname.split('/').pop());
    db.prepare('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?').run(user.id, productId);
    return sendJson(res, 200, getCartDetails(user.id));
  }

  if (method === 'DELETE' && pathname === '/api/cart') {
    const user = requireAuth(req, res);
    if (!user) return;
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    return sendJson(res, 200, getCartDetails(user.id));
  }

  // ---------- WISHLIST ----------
  if (method === 'GET' && pathname === '/api/wishlist') {
    const user = requireAuth(req, res);
    if (!user) return;
    const items = db.prepare(`
      SELECT p.*, c.name AS category_name, w.created_at AS saved_at
      FROM wishlist_items w
      JOIN products p ON p.id = w.product_id
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE w.user_id = ? AND p.is_active = 1
      ORDER BY w.id DESC
    `).all(user.id).map(decorateProduct);
    return sendJson(res, 200, { items });
  }

  if (method === 'POST' && pathname === '/api/wishlist/toggle') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    const productId = Number(body.product_id || body.productId);
    const exists = db.prepare('SELECT id FROM wishlist_items WHERE user_id = ? AND product_id = ?').get(user.id, productId);
    let saved = false;
    if (exists) {
      db.prepare('DELETE FROM wishlist_items WHERE id = ?').run(exists.id);
    } else {
      const prod = db.prepare('SELECT id FROM products WHERE id = ? AND is_active = 1').get(productId);
      if (!prod) return sendJson(res, 404, { error: 'Product not found.' });
      db.prepare('INSERT INTO wishlist_items (user_id, product_id) VALUES (?, ?)').run(user.id, productId);
      saved = true;
    }
    return sendJson(res, 200, { saved, message: saved ? 'Saved to wishlist.' : 'Removed from wishlist.', counts: getUserCounts(user.id) });
  }

  if (method === 'DELETE' && /^\/api\/wishlist\/\d+$/.test(pathname)) {
    const user = requireAuth(req, res);
    if (!user) return;
    const productId = Number(pathname.split('/').pop());
    db.prepare('DELETE FROM wishlist_items WHERE user_id = ? AND product_id = ?').run(user.id, productId);
    return sendJson(res, 200, { message: 'Removed from wishlist.', counts: getUserCounts(user.id) });
  }

  // ---------- ORDERS & TRACKING ----------
  if (method === 'POST' && pathname === '/api/orders') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    const cartItems = db.prepare('SELECT product_id, quantity FROM cart_items WHERE user_id = ?').all(user.id);
    if (cartItems.length === 0) {
      return sendJson(res, 400, { error: 'Your cart is empty. Add fresh items before placing an order.' });
    }
    const phone = String(body.phone || user.phone || '').trim();
    const address = String(body.address || user.address || '').trim();
    const customerName = String(body.name || user.name || '').trim();
    if (!isValidPhone(phone)) return sendJson(res, 400, { error: 'Delivery contact number must be 10 digits.' });
    if (address.length < 5) return sendJson(res, 400, { error: 'Please provide a complete delivery address.' });

    const order = placeOrderTransaction({
      userId: user.id,
      customerName,
      customerEmail: user.email,
      customerPhone: phone,
      shippingAddress: address,
      paymentMethod: body.paymentMethod || 'COD',
      couponCode: body.couponCode || '',
      deliverySlot: body.deliverySlot || 'Express (30-45 mins)',
      notes: body.notes || '',
      placedBy: 'customer',
      requestedItems: cartItems,
    });
    return sendJson(res, 201, { message: `Order ${order.order_number} placed successfully!`, order });
  }

  if (method === 'GET' && pathname === '/api/orders') {
    const user = requireAuth(req, res);
    if (!user) return;
    const rows = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC').all(user.id);
    return sendJson(res, 200, { orders: rows.map(enrichOrder) });
  }

  if (method === 'GET' && pathname.startsWith('/api/orders/')) {
    const user = requireAuth(req, res);
    if (!user) return;
    const key = decodeURIComponent(pathname.slice('/api/orders/'.length)).trim();
    const row = db.prepare('SELECT * FROM orders WHERE UPPER(order_number) = UPPER(?) OR id = ?').get(key, Number(key) || -1);
    if (!row) return sendJson(res, 404, { error: 'Order not found.' });
    if (user.role !== 'admin' && row.user_id !== user.id) {
      return sendJson(res, 403, { error: 'Access denied.' });
    }
    return sendJson(res, 200, { order: enrichOrder(row) });
  }

  if (method === 'GET' && pathname.startsWith('/api/track/')) {
    const orderNumber = decodeURIComponent(pathname.slice('/api/track/'.length)).trim().toUpperCase();
    const order = db.prepare('SELECT * FROM orders WHERE UPPER(order_number) = ?').get(orderNumber);
    if (!order) return sendJson(res, 404, { error: `No order found with ID "${orderNumber}". Try OM-1001.` });
    const full = enrichOrder(order);
    return sendJson(res, 200, {
      order: {
        order_number: full.order_number,
        status: full.status,
        eta_text: full.eta_text,
        delivery_slot: full.delivery_slot,
        customer_name: full.customer_name.split(' ')[0],
        payment_method: full.payment_method,
        total_amount: full.total_amount,
        created_at: full.created_at,
        updated_at: full.updated_at,
        items: full.items,
        tracking_events: full.tracking_events,
      },
    });
  }

  // ---------- ADMIN API ----------
  if (method === 'GET' && pathname === '/api/admin/overview') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const allProducts = db.prepare('SELECT * FROM products').all().map(decorateProduct);
    const revenueRow = db.prepare("SELECT COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*) AS totalOrders FROM orders WHERE status != 'Cancelled'").get();
    const activeOrdersRow = db.prepare("SELECT COUNT(*) AS count FROM orders WHERE status IN ('Placed', 'Confirmed', 'Packed', 'Out for Delivery')").get();
    const catCount = db.prepare('SELECT COUNT(*) AS count FROM categories').get().count;
    const offerCount = db.prepare('SELECT COUNT(*) AS count FROM offers WHERE is_active = 1').get().count;
    const customerCount = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'user'").get().count;

    const expiringSoon = allProducts.filter((p) => p.expiry_status === 'expiring_soon' || p.expiry_status === 'critical').length;
    const expired = allProducts.filter((p) => p.expiry_status === 'expired').length;
    const lowStock = allProducts.filter((p) => p.stock <= 15).length;

    const recentOrders = db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 6').all().map(enrichOrder);

    return sendJson(res, 200, {
      stats: {
        revenue: roundMoney(revenueRow.revenue),
        totalOrders: Number(revenueRow.totalOrders),
        activeOrders: Number(activeOrdersRow.count),
        totalProducts: allProducts.length,
        totalCategories: Number(catCount),
        activeOffers: Number(offerCount),
        customers: Number(customerCount),
        expiringSoon,
        expired,
        lowStock,
      },
      recentOrders,
    });
  }

  if (method === 'GET' && pathname === '/api/admin/customers') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const customers = db.prepare("SELECT id, name, email, phone, address, is_verified, created_at FROM users WHERE role = 'user' ORDER BY id DESC").all();
    return sendJson(res, 200, { customers });
  }

  // Admin Products (Add, Update, Price, Discount, Expiry, Delete)
  if (method === 'GET' && pathname === '/api/admin/products') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const products = db.prepare(`
      SELECT p.*, c.name AS category_name
      FROM products p LEFT JOIN categories c ON c.id = p.category_id
      ORDER BY p.id DESC
    `).all().map(decorateProduct);
    return sendJson(res, 200, { products });
  }

  if (method === 'POST' && pathname === '/api/admin/products') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    const price = Number(body.price);
    const discountPercent = Math.max(0, Math.min(90, Number(body.discount_percent || 0)));
    const stock = Math.max(0, Math.floor(Number(body.stock || 0)));
    if (name.length < 2) return sendJson(res, 400, { error: 'Product name is required.' });
    if (Number.isNaN(price) || price < 0) return sendJson(res, 400, { error: 'Enter a valid price.' });

    const slug = uniqueSlug('products', name);
    const categoryId = body.category_id ? Number(body.category_id) : null;
    const info = db.prepare(`
      INSERT INTO products (
        category_id, name, slug, description, unit, price, discount_percent, stock,
        image_url, expiry_date, origin, is_organic, is_featured, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      categoryId,
      name,
      slug,
      String(body.description || 'Farm-fresh curated grocery item.').trim(),
      String(body.unit || '500 g').trim(),
      roundMoney(price),
      discountPercent,
      stock,
      sanitizeImageUrl(body.image_url, '/images/cat-produce.jpg'),
      body.expiry_date || null,
      String(body.origin || 'Local Partner Farms').trim(),
      body.is_organic ? 1 : 0,
      body.is_featured ? 1 : 0,
      body.is_active === false || body.is_active === 0 ? 0 : 1
    );
    const created = db.prepare('SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?').get(Number(info.lastInsertRowid));
    return sendJson(res, 201, { message: `"${name}" added to catalog.`, product: decorateProduct(created) });
  }

  if (method === 'PUT' && /^\/api\/admin\/products\/\d+$/.test(pathname)) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = Number(pathname.split('/').pop());
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) return sendJson(res, 404, { error: 'Product not found.' });

    const body = await readJsonBody(req);
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    const categoryId = body.category_id !== undefined ? (body.category_id ? Number(body.category_id) : null) : existing.category_id;
    const description = body.description !== undefined ? String(body.description).trim() : existing.description;
    const unit = body.unit !== undefined ? String(body.unit).trim() : existing.unit;
    const price = body.price !== undefined ? roundMoney(Number(body.price)) : existing.price;
    const discountPercent = body.discount_percent !== undefined ? Math.max(0, Math.min(90, Number(body.discount_percent))) : existing.discount_percent;
    const stock = body.stock !== undefined ? Math.max(0, Math.floor(Number(body.stock))) : existing.stock;
    const imageUrl = body.image_url !== undefined ? sanitizeImageUrl(body.image_url, existing.image_url) : existing.image_url;
    const expiryDate = body.expiry_date !== undefined ? (body.expiry_date || null) : existing.expiry_date;
    const origin = body.origin !== undefined ? String(body.origin).trim() : existing.origin;
    const isOrganic = body.is_organic !== undefined ? (body.is_organic ? 1 : 0) : existing.is_organic;
    const isFeatured = body.is_featured !== undefined ? (body.is_featured ? 1 : 0) : existing.is_featured;
    const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;

    if (!name) return sendJson(res, 400, { error: 'Product name cannot be empty.' });
    if (Number.isNaN(price) || price < 0) return sendJson(res, 400, { error: 'Invalid price.' });

    db.prepare(`
      UPDATE products SET
        category_id = ?, name = ?, description = ?, unit = ?, price = ?, discount_percent = ?,
        stock = ?, image_url = ?, expiry_date = ?, origin = ?, is_organic = ?,
        is_featured = ?, is_active = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(categoryId, name, description, unit, price, discountPercent, stock, imageUrl, expiryDate, origin, isOrganic, isFeatured, isActive, id);

    const updated = db.prepare('SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?').get(id);
    return sendJson(res, 200, { message: `"${updated.name}" updated.`, product: decorateProduct(updated) });
  }

  if (method === 'DELETE' && /^\/api\/admin\/products\/\d+$/.test(pathname)) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = Number(pathname.split('/').pop());
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    return sendJson(res, 200, { message: 'Product deleted.' });
  }

  // Admin Categories
  if (method === 'GET' && pathname === '/api/admin/categories') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const categories = db.prepare(`
      SELECT c.*, COUNT(p.id) AS product_count
      FROM categories c LEFT JOIN products p ON p.category_id = c.id
      GROUP BY c.id ORDER BY c.sort_order ASC, c.id ASC
    `).all();
    return sendJson(res, 200, { categories });
  }

  if (method === 'POST' && pathname === '/api/admin/categories') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    if (name.length < 2) return sendJson(res, 400, { error: 'Category name is required.' });
    const slug = uniqueSlug('categories', name);
    try {
      const info = db.prepare(`
        INSERT INTO categories (name, slug, description, icon, image_url, sort_order, is_active)
        VALUES (?, ?, ?, ?, ?, ?, 1)
      `).run(
        name,
        slug,
        String(body.description || '').trim(),
        String(body.icon || 'leaf').trim(),
        sanitizeImageUrl(body.image_url, '/images/cat-produce.jpg'),
        Number(body.sort_order || 10)
      );
      const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(info.lastInsertRowid));
      return sendJson(res, 201, { message: `Category "${name}" created.`, category: cat });
    } catch {
      return sendJson(res, 409, { error: 'Category already exists.' });
    }
  }

  if (method === 'PUT' && /^\/api\/admin\/categories\/\d+$/.test(pathname)) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = Number(pathname.split('/').pop());
    const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    if (!existing) return sendJson(res, 404, { error: 'Category not found.' });
    const body = await readJsonBody(req);
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    db.prepare(`
      UPDATE categories SET name = ?, description = ?, image_url = ?, sort_order = ?, is_active = ? WHERE id = ?
    `).run(
      name,
      body.description !== undefined ? String(body.description).trim() : existing.description,
      body.image_url !== undefined ? sanitizeImageUrl(body.image_url, existing.image_url) : existing.image_url,
      body.sort_order !== undefined ? Number(body.sort_order) : existing.sort_order,
      body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active,
      id
    );
    return sendJson(res, 200, { message: 'Category updated.' });
  }

  if (method === 'DELETE' && /^\/api\/admin\/categories\/\d+$/.test(pathname)) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = Number(pathname.split('/').pop());
    db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    return sendJson(res, 200, { message: 'Category deleted.' });
  }

  // Admin Offers & Discounts
  if (method === 'GET' && pathname === '/api/admin/offers') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const offers = db.prepare('SELECT * FROM offers ORDER BY id DESC').all();
    return sendJson(res, 200, { offers });
  }

  if (method === 'POST' && pathname === '/api/admin/offers') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    const code = body.code ? String(body.code).trim().toUpperCase().replace(/\s+/g, '') : null;
    const discountType = body.discount_type === 'flat' ? 'flat' : 'percent';
    const discountValue = Number(body.discount_value || 0);
    if (!title) return sendJson(res, 400, { error: 'Offer title is required.' });
    if (discountValue <= 0) return sendJson(res, 400, { error: 'Discount value must be greater than 0.' });
    try {
      const info = db.prepare(`
        INSERT INTO offers (title, description, badge, code, discount_type, discount_value, min_order, valid_until, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        title,
        String(body.description || '').trim(),
        String(body.badge || (discountType === 'percent' ? `${discountValue}% OFF` : `₹${discountValue} OFF`)).trim(),
        code,
        discountType,
        discountValue,
        Number(body.min_order || 0),
        body.valid_until || null,
        body.is_active === false ? 0 : 1
      );
      return sendJson(res, 201, { message: 'Offer created.', offer: db.prepare('SELECT * FROM offers WHERE id = ?').get(Number(info.lastInsertRowid)) });
    } catch {
      return sendJson(res, 409, { error: 'Offer code already exists.' });
    }
  }

  if (method === 'PUT' && /^\/api\/admin\/offers\/\d+$/.test(pathname)) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = Number(pathname.split('/').pop());
    const existing = db.prepare('SELECT * FROM offers WHERE id = ?').get(id);
    if (!existing) return sendJson(res, 404, { error: 'Offer not found.' });
    const body = await readJsonBody(req);
    db.prepare(`
      UPDATE offers SET title = ?, description = ?, badge = ?, code = ?, discount_type = ?, discount_value = ?, min_order = ?, valid_until = ?, is_active = ?
      WHERE id = ?
    `).run(
      body.title !== undefined ? String(body.title).trim() : existing.title,
      body.description !== undefined ? String(body.description).trim() : existing.description,
      body.badge !== undefined ? String(body.badge).trim() : existing.badge,
      body.code !== undefined ? (body.code ? String(body.code).trim().toUpperCase() : null) : existing.code,
      body.discount_type === 'flat' ? 'flat' : (body.discount_type === 'percent' ? 'percent' : existing.discount_type),
      body.discount_value !== undefined ? Number(body.discount_value) : existing.discount_value,
      body.min_order !== undefined ? Number(body.min_order) : existing.min_order,
      body.valid_until !== undefined ? (body.valid_until || null) : existing.valid_until,
      body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active,
      id
    );
    return sendJson(res, 200, { message: 'Offer updated.' });
  }

  if (method === 'DELETE' && /^\/api\/admin\/offers\/\d+$/.test(pathname)) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = Number(pathname.split('/').pop());
    db.prepare('DELETE FROM offers WHERE id = ?').run(id);
    return sendJson(res, 200, { message: 'Offer deleted.' });
  }

  // Admin Orders (View all, Place on behalf of customer, Update status)
  if (method === 'GET' && pathname === '/api/admin/orders') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const status = url.searchParams.get('status') || '';
    let rows;
    if (status && status !== 'All') {
      rows = db.prepare('SELECT * FROM orders WHERE status = ? ORDER BY id DESC').all(status);
    } else {
      rows = db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
    }
    return sendJson(res, 200, { orders: rows.map(enrichOrder) });
  }

  if (method === 'POST' && pathname === '/api/admin/orders') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = await readJsonBody(req);
    const customerName = String(body.customer_name || '').trim();
    const customerEmail = String(body.customer_email || '').trim().toLowerCase();
    const customerPhone = String(body.customer_phone || '').trim();
    const shippingAddress = String(body.shipping_address || '').trim();
    if (!customerName) return sendJson(res, 400, { error: 'Customer name is required.' });
    if (!isValidEmail(customerEmail)) return sendJson(res, 400, { error: 'Valid customer email is required.' });
    if (!isValidPhone(customerPhone)) return sendJson(res, 400, { error: 'Customer contact number must be 10 digits.' });
    if (shippingAddress.length < 5) return sendJson(res, 400, { error: 'Shipping address is required.' });

    const matchedUser = db.prepare('SELECT id FROM users WHERE email = ?').get(customerEmail);
    const order = placeOrderTransaction({
      userId: matchedUser ? matchedUser.id : (body.user_id ? Number(body.user_id) : null),
      customerName,
      customerEmail,
      customerPhone,
      shippingAddress,
      paymentMethod: body.payment_method || 'COD',
      couponCode: body.coupon_code || '',
      deliverySlot: body.delivery_slot || 'Express (30-45 mins)',
      notes: body.notes || 'Placed via OM Admin Desk',
      placedBy: 'admin',
      requestedItems: body.items || [],
    });
    return sendJson(res, 201, { message: `Order ${order.order_number} placed for ${customerName}.`, order });
  }

  if (method === 'PUT' && /^\/api\/admin\/orders\/\d+\/status$/.test(pathname)) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = Number(pathname.split('/')[4]);
    const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!existing) return sendJson(res, 404, { error: 'Order not found.' });

    const body = await readJsonBody(req);
    const status = String(body.status || '');
    if (!VALID_ORDER_STATUSES.includes(status)) {
      return sendJson(res, 400, { error: 'Invalid order status.' });
    }
    const note = String(body.note || `Order status updated to ${status}.`).trim();
    const etaText = String(body.eta_text || (status === 'Delivered' ? 'Delivered' : existing.eta_text)).trim();

    db.prepare("UPDATE orders SET status = ?, eta_text = ?, updated_at = datetime('now') WHERE id = ?").run(status, etaText, id);
    db.prepare('INSERT INTO order_tracking_events (order_id, status, note) VALUES (?, ?, ?)').run(id, status, note);

    const updated = enrichOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(id));
    return sendJson(res, 200, { message: `Order ${updated.order_number} marked as ${status}.`, order: updated });
  }

  return sendJson(res, 404, { error: `API route not found: ${method} ${pathname}` });
}

const server = http.createServer(async (req, res) => {
  setSecurityHeaders(res);
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    // SEO Endpoints
    if (req.method === 'GET' && pathname === '/robots.txt') {
      return sendText(res, 200, generateRobotsTxt(req), 'text/plain; charset=utf-8');
    }
    if (req.method === 'GET' && pathname === '/sitemap.xml') {
      return sendText(res, 200, generateSitemapXml(req, db), 'application/xml; charset=utf-8');
    }

    // SSR SEO-Friendly Blogs & Product Pages
    if (req.method === 'GET' && (pathname === '/blogs' || pathname === '/blogs/' || pathname === '/blogs.html')) {
      return sendHtml(res, 200, renderBlogListPage(req, db));
    }
    if (req.method === 'GET' && pathname.startsWith('/blogs/')) {
      const slug = decodeURIComponent(pathname.slice('/blogs/'.length)).replace(/\/$/, '');
      const html = renderBlogPostPage(req, db, slug);
      if (!html) return sendHtml(res, 404, '<h1>Blog Post Not Found</h1><p><a href="/blogs">Browse all blogs</a></p>');
      return sendHtml(res, 200, html);
    }
    if (req.method === 'GET' && pathname.startsWith('/products/')) {
      const slug = decodeURIComponent(pathname.slice('/products/'.length)).replace(/\/$/, '');
      const html = renderProductSeoPage(req, db, slug);
      if (!html) return sendHtml(res, 404, '<h1>Product Not Found</h1><p><a href="/">Back to OM Store</a></p>');
      return sendHtml(res, 200, html);
    }

    // REST API
    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, pathname, url);
    }

    // Static assets & HTML pages
    return serveStaticFile(req, res, pathname);
  } catch (err) {
    console.error('[OM Server Error]', err);
    const status = err.statusCode || 500;
    if (req.url && req.url.startsWith('/api/')) {
      return sendJson(res, status, { error: err.message || 'Internal server error.' });
    }
    return sendText(res, status, 'Internal Server Error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  OM Fresh Groceries running at http://localhost:${PORT}`);
  console.log(`  SQLite Database: ${DB_PATH}`);
  console.log(`  Admin Login: admin@gmail.com / Admin@123`);
  console.log(`  Customer Demo: priya@omfresh.in / Fresh@123\n`);
});

function shutdown() {
  console.log('\nShutting down OM Fresh Groceries gracefully...');
  server.close(() => {
    try { db.close(); } catch {}
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
