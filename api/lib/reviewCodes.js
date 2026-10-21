/* =====================================================================
   api/lib/reviewCodes.js - single-use "thank you for your review" discount
   codes. Issued the moment a verified customer submits a review; each code is
   real, server-authoritative, and can be redeemed exactly once.

   State lives beside the orders volume, plain JSON (no PII: the customer is
   recorded only as the same HMAC emailKey the reviews module uses):
     .data/review-codes.json  { codes: { CODE: { percent, freeShip, emailKey,
                                 reviewId, createdAt, expiresAt, redeemedAt,
                                 redeemedOrderRef } } }

   The percent STACKS on top of Stack & Save exactly like the deevip promo
   (config.js PROMO.extraStackPercent), so "save 10% on your next purchase"
   behaves as an extra 10% on the vial subtotal. Non-stackable-only carts (an
   oral-tablet-only or equipment-only order) still get the code recorded but no
   percentage, matching how deevip already behaves; free shipping (if granted)
   applies to any order.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DAY = 86400000;
// Codes are generous but not immortal: a stale code is a liability. 180 days.
const DEFAULT_TTL_DAYS = Number(process.env.NOVA_REVIEW_CODE_TTL_DAYS) || 180;
const DEFAULT_PERCENT = Number(process.env.NOVA_REVIEW_CODE_PERCENT) || 10;

function stateDir() {
  const dataDir = process.env.NOVA_DATA_DIR && process.env.NOVA_DATA_DIR.trim();
  if (dataDir) return dataDir;
  // Persist on the orders volume (survives deploys), else the single-use discount
  // codes reset on every deploy: a customer's NOVA-XXXX code would stop working, or a
  // spent code could come back to life. Orders are at NOVA_ORDERS_DIR=/data/orders.
  const ordersDir = process.env.NOVA_ORDERS_DIR && process.env.NOVA_ORDERS_DIR.trim();
  if (ordersDir) return path.dirname(ordersDir);
  const vol = process.env.RAILWAY_VOLUME_MOUNT_PATH && process.env.RAILWAY_VOLUME_MOUNT_PATH.trim();
  if (vol) return vol;
  return path.join(__dirname, '..', '..', '.data');
}
const STATE_PATH = path.join(stateDir(), 'review-codes.json');

function read() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    return { codes: s.codes || {} };
  } catch (e) { return { codes: {} }; }
}
function write(s) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(s), 'utf8');
    return true;
  } catch (e) { console.error('[reviewCodes] state write failed: ' + e.message); return false; }
}

// A readable, unambiguous code: NOVA-XXXXXX from a no-look-alike alphabet
// (no 0/O/1/I). Uppercase canonical form; matched case-insensitively.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function mintCode() {
  let body = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) body += ALPHABET[bytes[i] % ALPHABET.length];
  return 'NOVA-' + body;
}
function norm(code) { return String(code || '').trim().toUpperCase(); }

/* Issue a fresh single-use code. Retries on the astronomically unlikely
   collision. Returns the code string. */
function issue(opts) {
  opts = opts || {};
  const s = read();
  let code = mintCode();
  let guard = 0;
  while (s.codes[code] && guard < 20) { code = mintCode(); guard++; }
  const now = Date.now();
  const ttlDays = opts.ttlDays != null ? Number(opts.ttlDays) : DEFAULT_TTL_DAYS;
  // A code is EITHER a percentage "thank you" code (the default) OR a fixed-amount
  // store-credit coupon (fixedCents, e.g. the $500 giveaway prize). The single-use,
  // collision-safe, redeem-once store is identical for both; only the discount
  // shape differs, so the giveaway prize reuses this machinery rather than a
  // parallel store that could drift on single-use enforcement.
  const fixedCents = opts.fixedCents != null ? Math.max(0, Math.round(Number(opts.fixedCents) || 0)) : 0;
  s.codes[code] = {
    percent: fixedCents > 0 ? 0 : (opts.percent != null ? Number(opts.percent) : DEFAULT_PERCENT),
    fixedCents: fixedCents,       // the original store-credit amount (reference)
    balanceCents: fixedCents,     // remaining credit; decrements per order until 0
    uses: [],                     // [{ amountCents, orderRef, at }] draw-down history
    kind: opts.kind || (fixedCents > 0 ? 'giveaway' : 'review'),
    label: opts.label || null,
    freeShip: !!opts.freeShip,
    emailKey: opts.emailKey || null,
    reviewId: opts.reviewId || null,
    createdAt: new Date(now).toISOString(),
    expiresAt: ttlDays > 0 ? new Date(now + ttlDays * DAY).toISOString() : null,
    redeemedAt: null,
    redeemedOrderRef: null,
  };
  write(s);
  return code;
}

/* Validate a code for DISPLAY / pricing. Never mutates. Returns a promo-shaped
   descriptor the pricing layer understands, or null when the code is unknown,
   already used, or expired. */
function validate(code) {
  const c = norm(code);
  if (!c) return null;
  const s = read();
  const rec = s.codes[c];
  if (!rec) return null;
  if (rec.redeemedAt) return null;
  if (rec.expiresAt && Date.now() > new Date(rec.expiresAt).getTime()) return null;
  const original = Math.max(0, Math.round(Number(rec.fixedCents) || 0));
  if (original > 0) {
    // Reusable store-credit coupon (giveaway prize): a $500 balance that draws
    // down per order until spent. fixedCents here is the REMAINING balance, so the
    // pricing layer only ever applies what is left; any shortfall is charged.
    const balance = Math.max(0, Math.round(Number(rec.balanceCents != null ? rec.balanceCents : original) || 0));
    if (balance <= 0) return null; // fully spent
    return {
      valid: true,
      code: c,
      label: rec.label || 'Store credit',
      fixedCents: balance,
      balanceCents: balance,
      extraStackPercent: 0,
      wholeCart: false,
      freeShipping: rec.freeShip !== false, // the prize covers shipping
      kind: rec.kind || 'giveaway',
    };
  }
  return {
    valid: true,
    code: c,
    label: c,
    extraStackPercent: Number(rec.percent) || 0,
    wholeCart: true, // a review code discounts the whole cart, not just vials
    freeShipping: !!rec.freeShip,
    kind: rec.kind || 'review',
  };
}

/* Redeem exactly once, tying the code to the order it paid for. Re-reads state
   immediately before writing so two near-simultaneous orders cannot both spend
   it. Returns { ok, reason }. */
function redeem(code, orderRef) {
  const c = norm(code);
  if (!c) return { ok: false, reason: 'empty' };
  const s = read();
  const rec = s.codes[c];
  if (!rec) return { ok: false, reason: 'unknown' };
  if (rec.redeemedAt) return { ok: false, reason: 'already_redeemed' };
  if (rec.expiresAt && Date.now() > new Date(rec.expiresAt).getTime()) return { ok: false, reason: 'expired' };
  rec.redeemedAt = new Date().toISOString();
  rec.redeemedOrderRef = String(orderRef || '').slice(0, 40) || null;
  write(s);
  return { ok: true };
}

/* Draw down a store-credit balance by the amount applied to an order (not a full
   single-use consume). Re-reads state immediately before writing so two near
   simultaneous orders cannot both spend the same dollars. When the balance hits
   zero the code is marked fully redeemed. Returns { ok, applied, remaining }. */
function redeemAmount(code, amountCents, orderRef) {
  const c = norm(code);
  if (!c) return { ok: false, reason: 'empty' };
  const s = read();
  const rec = s.codes[c];
  if (!rec) return { ok: false, reason: 'unknown' };
  if (rec.redeemedAt) return { ok: false, reason: 'already_redeemed' };
  if (rec.expiresAt && Date.now() > new Date(rec.expiresAt).getTime()) return { ok: false, reason: 'expired' };
  const balance = Math.max(0, Math.round(Number(rec.balanceCents != null ? rec.balanceCents : rec.fixedCents) || 0));
  const applied = Math.max(0, Math.min(Math.round(Number(amountCents) || 0), balance));
  rec.balanceCents = balance - applied;
  if (!rec.uses) rec.uses = [];
  rec.uses.push({ amountCents: applied, orderRef: String(orderRef || '').slice(0, 40) || null, at: new Date().toISOString() });
  if (rec.balanceCents <= 0) { rec.redeemedAt = new Date().toISOString(); rec.redeemedOrderRef = String(orderRef || '').slice(0, 40) || null; }
  write(s);
  return { ok: true, applied: applied, remaining: rec.balanceCents };
}

/* Dashboard roll-up: how many issued / redeemed / live. No code strings leak
   further than the operator board (key-gated). */
function stats() {
  const s = read();
  const all = Object.keys(s.codes);
  let redeemed = 0, live = 0, expired = 0;
  const now = Date.now();
  for (const k of all) {
    const r = s.codes[k];
    if (r.redeemedAt) redeemed++;
    else if (r.expiresAt && now > new Date(r.expiresAt).getTime()) expired++;
    else live++;
  }
  return { issued: all.length, redeemed: redeemed, live: live, expired: expired };
}

module.exports = {
  issue: issue,
  validate: validate,
  redeem: redeem,
  redeemAmount: redeemAmount,
  stats: stats,
  DEFAULT_PERCENT: DEFAULT_PERCENT,
};
