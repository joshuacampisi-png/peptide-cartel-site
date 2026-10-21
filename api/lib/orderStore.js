/* =====================================================================
   api/lib/orderStore.js — persistence for storefront orders.

   Two records per order, in separate files so a fulfilment click can never
   rewrite customer details:
     orders/<ref>.json         the order, AES-256-GCM ENCRYPTED (PII inside)
     orders/flow/<ref>.json    the lifecycle events + tracking, plain JSON (no PII)

   The order blob is encrypted because the data dir is only protected by the
   static server's dot-directory deny rule; encryption is defence in depth so a
   filesystem read never yields a name, email, phone or street address. The key
   derives from NOVA_ORDERS_SECRET (env). Rotating that secret makes existing
   orders unreadable, so decrypt and rewrite before rotating.

   Storage is awaited BEFORE any email/notify in the order route, so details
   survive even if everything downstream fails.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const flow = require('../commerce/flow');

/* ---- where orders live -------------------------------------------------- */
function ordersDir() {
  const explicit = process.env.NOVA_ORDERS_DIR && process.env.NOVA_ORDERS_DIR.trim();
  if (explicit) return explicit;
  const dataDir = process.env.NOVA_DATA_DIR && process.env.NOVA_DATA_DIR.trim();
  if (dataDir) return path.join(dataDir, 'orders');
  // Default: <root>/.data/orders. A dot-directory, which server.js's static
  // handler refuses at any depth, so the encrypted blobs are never served.
  return path.join(__dirname, '..', '..', '.data', 'orders');
}
const ORDERS_DIR = ordersDir();
const FLOW_DIR = path.join(ORDERS_DIR, 'flow');
function ensureDirs() {
  fs.mkdirSync(FLOW_DIR, { recursive: true });
}

/* ---- crypto ------------------------------------------------------------- */
// A stable dev secret so the sample runs out of the box; MUST be overridden in
// production. Logged loudly once when the fallback is in use.
let _warnedSecret = false;
function orderSecret() {
  const s = process.env.NOVA_ORDERS_SECRET && process.env.NOVA_ORDERS_SECRET.trim();
  if (s) return s;
  if (!_warnedSecret) {
    _warnedSecret = true;
    console.warn('[orderStore] NOVA_ORDERS_SECRET is not set. Using a development fallback. Set it before going live or orders are not securely encrypted.');
  }
  return 'novapeptides-dev-orders-secret-change-me';
}
let _key = null;
function key() {
  if (_key) return _key;
  _key = crypto.scryptSync(orderSecret(), 'novapeptides-orders-v1', 32);
  return _key;
}
function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: tag.toString('base64'), ct: ct.toString('base64') });
}
function decrypt(raw) {
  const parsed = JSON.parse(raw);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(parsed.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  const pt = Buffer.concat([decipher.update(Buffer.from(parsed.ct, 'base64')), decipher.final()]);
  return JSON.parse(pt.toString('utf8'));
}

function safeRef(ref) {
  // References are minted here as NP-<base36>, but never trust a path segment
  // from a caller: allow only the characters a reference can contain.
  return /^[A-Za-z0-9-]{1,40}$/.test(String(ref || ''));
}
const orderPath = (ref) => path.join(ORDERS_DIR, ref + '.json');
const flowPath = (ref) => path.join(FLOW_DIR, ref + '.json');

/* ---- create ------------------------------------------------------------- */
function makeReference() {
  // Base36 of the request time, uppercased. Unique and sortable. NP- prefix.
  return 'NP-' + Date.now().toString(36).toUpperCase();
}

async function saveOrder(order) {
  ensureDirs();
  const reference = order.reference;
  const placedAt = new Date().toISOString();
  const record = Object.assign({}, order, { placedAt: placedAt });
  fs.writeFileSync(orderPath(reference), encrypt(record), 'utf8');
  // Seed the flow with the placement event so currentStage/exceptions have an
  // anchor. Stored separate from the order, plain JSON, no PII.
  const seeded = { events: [{ stage: 'placed', at: placedAt, via: 'checkout', note: null }], tracking: null };
  fs.writeFileSync(flowPath(reference), JSON.stringify(seeded), 'utf8');
  return { saved: true, reference: reference, placedAt: placedAt };
}

/* ---- read --------------------------------------------------------------- */
function readFlow(ref) {
  try {
    return flow.normaliseFlow(JSON.parse(fs.readFileSync(flowPath(ref), 'utf8')));
  } catch (e) {
    return flow.normaliseFlow(null);
  }
}
function getOrder(ref) {
  if (!safeRef(ref)) return null;
  let record;
  try {
    record = decrypt(fs.readFileSync(orderPath(ref), 'utf8'));
  } catch (e) {
    return null;
  }
  return { order: record, flow: readFlow(ref) };
}

function listOrders() {
  ensureDirs();
  let files;
  try {
    files = fs.readdirSync(ORDERS_DIR).filter(function (f) { return /\.json$/.test(f); });
  } catch (e) {
    return [];
  }
  const out = [];
  for (const f of files) {
    const ref = f.replace(/\.json$/, '');
    try {
      const record = decrypt(fs.readFileSync(orderPath(ref), 'utf8'));
      out.push({ order: record, flow: readFlow(ref) });
    } catch (e) {
      // A single unreadable blob must not sink the whole list.
      out.push({ order: { reference: ref, unreadable: true }, flow: flow.normaliseFlow(null) });
    }
  }
  out.sort(function (a, b) {
    return String(b.order.placedAt || '').localeCompare(String(a.order.placedAt || ''));
  });
  return out;
}

/* ---- mutate flow -------------------------------------------------------- */
function setStage(ref, stage, on) {
  if (!safeRef(ref)) return { ok: false, error: 'bad_reference' };
  if (!fs.existsSync(orderPath(ref))) return { ok: false, error: 'not_found' };
  const current = readFlow(ref);
  const next = flow.applyStage(current, stage, on, new Date().toISOString(), 'dashboard');
  fs.writeFileSync(flowPath(ref), JSON.stringify(next), 'utf8');
  return { ok: true, flow: next };
}
function setTracking(ref, carrier, number) {
  if (!safeRef(ref)) return { ok: false, error: 'bad_reference' };
  if (!fs.existsSync(orderPath(ref))) return { ok: false, error: 'not_found' };
  const current = readFlow(ref);
  const next = {
    events: current.events,
    tracking: String(number || '').trim() ? { carrier: String(carrier || '').trim(), number: String(number).trim() } : null,
    archived: current.archived || null,
    note: current.note || null,
  };
  fs.writeFileSync(flowPath(ref), JSON.stringify(next), 'utf8');
  return { ok: true, flow: next };
}
/* Save (or clear) a free-text dispatch note on an order. Writes only the plain
   flow record, never the encrypted PII blob. */
function setNote(ref, note) {
  if (!safeRef(ref)) return { ok: false, error: 'bad_reference' };
  if (!fs.existsSync(orderPath(ref))) return { ok: false, error: 'not_found' };
  const current = readFlow(ref);
  const text = String(note == null ? '' : note).slice(0, 2000);
  const next = {
    events: current.events,
    tracking: current.tracking || null,
    archived: current.archived || null,
    note: text || null,
  };
  fs.writeFileSync(flowPath(ref), JSON.stringify(next), 'utf8');
  return { ok: true, flow: next };
}
/* Archive (on) or restore (off) a completed order. Writes only the plain flow
   record, so filing an order away never rewrites the encrypted PII blob. */
function setArchived(ref, on, at) {
  if (!safeRef(ref)) return { ok: false, error: 'bad_reference' };
  if (!fs.existsSync(orderPath(ref))) return { ok: false, error: 'not_found' };
  const current = readFlow(ref);
  const next = {
    events: current.events,
    tracking: current.tracking,
    archived: on ? (at || new Date().toISOString()) : null,
    note: current.note || null,
  };
  fs.writeFileSync(flowPath(ref), JSON.stringify(next), 'utf8');
  return { ok: true, flow: next };
}
function deleteOrder(ref) {
  if (!safeRef(ref)) return { ok: false, error: 'bad_reference' };
  let removed = false;
  try { fs.unlinkSync(orderPath(ref)); removed = true; } catch (e) {}
  try { fs.unlinkSync(flowPath(ref)); } catch (e) {}
  return { ok: removed, error: removed ? null : 'not_found' };
}

module.exports = {
  ORDERS_DIR: ORDERS_DIR,
  makeReference: makeReference,
  saveOrder: saveOrder,
  getOrder: getOrder,
  listOrders: listOrders,
  setStage: setStage,
  setTracking: setTracking,
  setArchived: setArchived,
  setNote: setNote,
  deleteOrder: deleteOrder,
};
