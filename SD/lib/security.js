'use strict';

const crypto = require('node:crypto');

/**
 * Hash a password using SHA-256 with a unique per-user random salt.
 * Format: "<salt_hex>:<sha256_hex>"
 */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .createHash('sha256')
    .update(`${salt}:${String(password)}`, 'utf8')
    .digest('hex');
  return `${salt}:${hash}`;
}

/**
 * Verify a plain password against a stored salted SHA-256 hash using timing-safe comparison.
 */
function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex || originalHex.length !== 64) return false;

  const candidateHex = crypto
    .createHash('sha256')
    .update(`${salt}:${String(password)}`, 'utf8')
    .digest('hex');

  try {
    const a = Buffer.from(originalHex, 'hex');
    const b = Buffer.from(candidateHex, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Hash an OTP or session token with SHA-256 for storage.
 */
function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

/**
 * Generate a cryptographically secure random session token.
 */
function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Generate a 4-digit numeric OTP (0000 - 9999, zero-padded to 4 digits).
 */
function generateOTP() {
  const num = crypto.randomInt(1000, 10000);
  return String(num);
}

/**
 * Validate 10-digit contact number (strictly numeric, max/exact 10 digits).
 */
function isValidPhone(phone) {
  return /^\d{10}$/.test(String(phone || '').trim());
}

/**
 * Validate 4-digit OTP (strictly numeric, 4 digits).
 */
function isValidOTP(otp) {
  return /^\d{4}$/.test(String(otp || '').trim());
}

/**
 * Validate email address.
 */
function isValidEmail(email) {
  const v = String(email || '').trim().toLowerCase();
  return v.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

/**
 * Validate password strength.
 */
function isValidPassword(password) {
  const p = String(password || '');
  return p.length >= 6 && p.length <= 128;
}

/**
 * Escape HTML special characters for safe SSR interpolation.
 */
function escapeHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Safe slug generator.
 */
function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || `item-${Date.now()}`;
}

module.exports = {
  hashPassword,
  verifyPassword,
  sha256,
  generateSessionToken,
  generateOTP,
  isValidPhone,
  isValidOTP,
  isValidEmail,
  isValidPassword,
  escapeHtml,
  slugify,
};
