/* =====================================================================
   api/lib/affiliateCodes.js - STICKY affiliate attribution.

   An affiliate/commission code (DEEVIP, NICKCEO) "sticks" to a customer the
   first time they use it. On every later order, even if they type nothing, the
   stuck code is applied: the discount comes through automatically AND the order
   is stamped with the code so the referrer (D, Nick) keeps earning commission.

   ATTRIBUTION: first-touch. The FIRST affiliate code a customer ever uses is
   locked to them permanently; a different affiliate code entered later does not
   overwrite it (protects the original referrer, avoids commission disputes).
   Flip FIRST_TOUCH to false for last-touch (most recent code wins).

   IDENTITY: the customer's email, the only stable identifier in guest checkout.
   Stored ONLY as an HMAC emailKey (same keying the reviews module uses), never
   as a raw address, so the state file carries no PII.

   State lives beside the orders volume, plain JSON (no PII):
     .data/affiliate-codes.json  { map: { <emailKey>: { code, label,
                                    firstOrderRef, firstAt, lastOrderRef,
                                    lastAt, orders } } }
   `code` is the canonical lowercase promo code (e.g. "deevip") so the order
   route can feed it straight back into config.priceCart.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// First-touch attribution: the first affiliate code a customer uses is locked
// in. Set to false for last-touch (a later affiliate code replaces it).
const FIRST_TOUCH = true;

function stateDir() {
  const dataDir = process.env.NOVA_DATA_DIR && process.env.NOVA_DATA_DIR.trim();
  if (dataDir) return dataDir;
  // Persist on the orders volume so a sticky mapping survives every deploy; a
  // reset here would silently drop a referrer's commission on reorders.
  const ordersDir = process.env.NOVA_ORDERS_DIR && process.env.NOVA_ORDERS_DIR.trim();
  if (ordersDir) return path.dirname(ordersDir);
  const vol = process.env.RAILWAY_VOLUME_MOUNT_PATH && process.env.RAILWAY_VOLUME_MOUNT_PATH.trim();
  if (vol) return vol;
  return path.join(__dirname, '..', '..', '.data');
}
const STATE_PATH = path.join(stateDir(), 'affiliate-codes.json');

function secret() {
  return (process.env.NOVA_ORDERS_SECRET && process.env.NOVA_ORDERS_SECRET.trim())
    || 'novapeptides-dev-orders-secret-change-me';
}
function normEmail(e) { return String(e || '').trim().toLowerCase(); }
// Same HMAC keying the reviews module uses, so the customer is identified
// consistently across features without the state file ever holding an address.
function emailKey(email) {
  return crypto.createHmac('sha256', secret() + ':reviews').update(normEmail(email)).digest('hex');
}

function read() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    return { map: s.map || {} };
  } catch (e) { return { map: {} }; }
}
function write(s) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(s), 'utf8');
    return true;
  } catch (e) { console.error('[affiliateCodes] state write failed: ' + e.message); return false; }
}

/* Look up the affiliate code stuck to an email. Returns the canonical lowercase
   code string (e.g. "deevip") or null. */
function lookup(email) {
  if (!normEmail(email)) return null;
  const rec = read().map[emailKey(email)];
  return rec && rec.code ? rec.code : null;
}

/* Full stuck record for an email (code + label), or null. */
function lookupRecord(email) {
  if (!normEmail(email)) return null;
  return read().map[emailKey(email)] || null;
}

/* Record that an affiliate code was used on an order. First-touch: the first
   code is locked and never overwritten; later orders only refresh the last-seen
   markers and the counter. `code` must be the canonical lowercase promo code;
   `label` is the display label (e.g. "DEEVIP"). `at` is an ISO timestamp.
   Never throws (attribution must never break an order). */
function capture(email, code, label, orderRef, at) {
  try {
    if (!normEmail(email) || !code) return { ok: false, error: 'missing' };
    const s = read();
    const k = emailKey(email);
    const now = at || new Date().toISOString();
    const existing = s.map[k];
    if (existing) {
      // Already attributed. First-touch keeps the original code; last-touch
      // would replace it. Either way, advance the last-seen markers/counter.
      if (!FIRST_TOUCH && existing.code !== code) {
        existing.code = code;
        existing.label = label || existing.label;
      }
      existing.lastOrderRef = orderRef || existing.lastOrderRef;
      existing.lastAt = now;
      existing.orders = (Number(existing.orders) || 1) + 1;
      write(s);
      return { ok: true, code: existing.code, first: false };
    }
    s.map[k] = {
      code: code,
      label: label || code.toUpperCase(),
      firstOrderRef: orderRef || null,
      firstAt: now,
      lastOrderRef: orderRef || null,
      lastAt: now,
      orders: 1,
    };
    write(s);
    return { ok: true, code: code, first: true };
  } catch (e) {
    console.error('[affiliateCodes] capture failed: ' + e.message);
    return { ok: false, error: e.message };
  }
}

module.exports = {
  STATE_PATH: STATE_PATH,
  FIRST_TOUCH: FIRST_TOUCH,
  lookup: lookup,
  lookupRecord: lookupRecord,
  capture: capture,
};
