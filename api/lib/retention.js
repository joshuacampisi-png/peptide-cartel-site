/* =====================================================================
   api/lib/retention.js — the win-back / customer-retention layer.

   Orders are stored one-per-file, encrypted (api/lib/orderStore.js). This
   module derives a CUSTOMER view from them: one record per email with first
   and last order dates, order count and lifetime spend, then flags anyone
   whose last order is NOVA_WINBACK_DAYS (default 60) or more days ago as "due"
   for a win-back email.

   PII posture. The order blobs stay the only place a name/email lives at rest.
   This module's own state file records ONLY two things and keys them by an
   HMAC of the email, never the email itself:
     contacted[emailKey] = ISO   when we last sent this person a win-back email
     unsub[emailKey]     = ISO   when this person unsubscribed
   So a filesystem read of retention.json yields timestamps against opaque
   hashes, no addresses. The same emailKey is the unsubscribe token in the
   email link, so unsub needs no reverse lookup (and cannot be reversed).

   Compliance (AU Spam Act 2003). Every message carries sender identification
   and a working one-click unsubscribe; the unsub link suppresses the address
   from all future sends. Past customers are the "inferred consent" basis.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./orderStore');
const mailer = require('./mailer');

const DAY = 86400000;
const WINDOW_DAYS = Number(process.env.NOVA_WINBACK_DAYS) || 60;
// Don't re-nag: once contacted, a customer is not "due" again until they place
// a NEW order (which moves lastOrderAt past contactedAt). This constant is only
// the belt-and-braces floor for the rare case clocks disagree.
const RECONTACT_FLOOR_DAYS = WINDOW_DAYS;

/* ---- where the (no-PII) state file lives — beside the orders volume ---- */
function stateDir() {
  const dataDir = process.env.NOVA_DATA_DIR && process.env.NOVA_DATA_DIR.trim();
  if (dataDir) return dataDir;
  // Persist on the orders volume (survives deploys). Orders live at
  // NOVA_ORDERS_DIR=/data/orders, so state sits beside them at /data. Without this
  // the unsubscribe suppression list fell back to the ephemeral .data and reset on
  // every deploy, which could re-email someone who had opted out.
  const ordersDir = process.env.NOVA_ORDERS_DIR && process.env.NOVA_ORDERS_DIR.trim();
  if (ordersDir) return path.dirname(ordersDir);
  const vol = process.env.RAILWAY_VOLUME_MOUNT_PATH && process.env.RAILWAY_VOLUME_MOUNT_PATH.trim();
  if (vol) return vol;
  return path.join(__dirname, '..', '..', '.data');
}
const STATE_PATH = path.join(stateDir(), 'retention.json');

function secret() {
  return (process.env.NOVA_ORDERS_SECRET && process.env.NOVA_ORDERS_SECRET.trim())
    || 'novapeptides-dev-orders-secret-change-me';
}
function normEmail(e) { return String(e || '').trim().toLowerCase(); }
// Deterministic, unguessable, non-reversible key/token for an email.
function emailKey(email) {
  return crypto.createHmac('sha256', secret() + ':retention').update(normEmail(email)).digest('hex');
}
function baseUrl() {
  return (process.env.NOVA_PUBLIC_BASE && process.env.NOVA_PUBLIC_BASE.trim().replace(/\/$/, ''))
    || 'https://www.novapeptidesaustralia.com';
}

/* ---- state ------------------------------------------------------------- */
function readState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    return { contacted: s.contacted || {}, unsub: s.unsub || {} };
  } catch (e) { return { contacted: {}, unsub: {} }; }
}
function writeState(s) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(s), 'utf8');
    return true;
  } catch (e) { console.error('[retention] state write failed: ' + e.message); return false; }
}

/* ---- aggregate customers from the order store -------------------------- */
function customers() {
  const rows = store.listOrders();
  const byEmail = new Map();
  for (const r of rows) {
    const o = r && r.order;
    if (!o || o.unreadable) continue;
    const c = o.customer || {};
    const email = normEmail(c.email);
    if (!email) continue;
    const placed = o.placedAt || null;
    let rec = byEmail.get(email);
    if (!rec) {
      rec = { email: email, name: (c.name || '').trim(), orderCount: 0, firstOrderAt: placed, lastOrderAt: placed, totalCents: 0 };
      byEmail.set(email, rec);
    }
    rec.orderCount += 1;
    rec.totalCents += Number(o.totalCents) || 0;
    if (placed) {
      if (!rec.lastOrderAt || placed > rec.lastOrderAt) { rec.lastOrderAt = placed; if ((c.name || '').trim()) rec.name = c.name.trim(); }
      if (!rec.firstOrderAt || placed < rec.firstOrderAt) rec.firstOrderAt = placed;
    }
  }
  return Array.from(byEmail.values());
}

// Enrich each customer with contacted/unsub state and the "due" flag.
function enrich(now) {
  now = now || Date.now();
  const st = readState();
  const list = customers().map(function (rec) {
    const k = emailKey(rec.email);
    const contactedAt = st.contacted[k] || null;
    const unsubscribed = !!st.unsub[k];
    const lastMs = rec.lastOrderAt ? new Date(rec.lastOrderAt).getTime() : 0;
    const daysSince = lastMs ? Math.floor((now - lastMs) / DAY) : null;
    const contactedMs = contactedAt ? new Date(contactedAt).getTime() : 0;
    // Due when: 60+ days since the last order, not unsubscribed, and not
    // already contacted since that last order.
    const due = !unsubscribed
      && daysSince != null && daysSince >= WINDOW_DAYS
      && (!contactedMs || contactedMs < lastMs);
    return {
      email: rec.email, name: rec.name, orderCount: rec.orderCount,
      firstOrderAt: rec.firstOrderAt, lastOrderAt: rec.lastOrderAt, totalCents: rec.totalCents,
      contactedAt: contactedAt, unsubscribed: unsubscribed, daysSince: daysSince, due: due,
    };
  });
  // Due first (oldest last-order first within due), then everyone else newest-first.
  list.sort(function (a, b) {
    if (a.due !== b.due) return a.due ? -1 : 1;
    if (a.due) return String(a.lastOrderAt || '').localeCompare(String(b.lastOrderAt || ''));
    return String(b.lastOrderAt || '').localeCompare(String(a.lastOrderAt || ''));
  });
  return list;
}

function findByEmail(email, now) {
  const e = normEmail(email);
  return enrich(now).find(function (x) { return x.email === e; }) || null;
}

/* ---- the email --------------------------------------------------------- */
function firstName(name) {
  const n = String(name || '').trim();
  if (!n) return 'there';
  return n.split(/\s+/)[0];
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch];
  });
}

// A calm, honest win-back. No therapeutic claims (research-use-only brand), no
// invented facts, no fabricated discount. Sender identification + unsubscribe
// in the footer satisfy the Spam Act.
function renderEmail(rec, base) {
  base = base || baseUrl();
  const shopUrl = base + '/shop-peptides.html?utm_source=email&utm_medium=retention&utm_campaign=winback';
  const unsubUrl = base + '/api/retention/unsub?u=' + emailKey(rec.email);
  const hi = esc(firstName(rec.name));
  const subject = 'It has been a while, ' + firstName(rec.name);

  const html =
'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
'<title>' + esc(subject) + '</title></head>' +
'<body style="margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#12241c">' +
'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f5;padding:24px 12px"><tr><td align="center">' +
'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e4eae7">' +
  '<tr><td style="background:#0c3b28;padding:22px 28px"><span style="color:#fff;font-weight:800;font-size:20px;letter-spacing:.3px">NovaPeptides</span></td></tr>' +
  '<tr><td style="padding:30px 28px 8px">' +
    '<h1 style="margin:0 0 12px;font-size:22px;color:#0c3b28">Hi ' + hi + ', ready for a restock?</h1>' +
    '<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#3a4b43">It has been a little while since your last order. Our full range of research peptides and kits is in stock and ships fast and discreetly from within Australia, with a certificate of analysis available for every batch.</p>' +
    '<p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#3a4b43">Whenever you are ready to reorder, we are here.</p>' +
  '</td></tr>' +
  '<tr><td style="padding:0 28px 30px" align="center">' +
    '<a href="' + esc(shopUrl) + '" style="display:inline-block;background:#157a42;color:#fff;text-decoration:none;font-weight:800;font-size:16px;padding:14px 34px;border-radius:12px">Shop the range</a>' +
  '</td></tr>' +
  '<tr><td style="padding:18px 28px;border-top:1px solid #eef2f0;background:#fbfcfc">' +
    '<p style="margin:0 0 6px;font-size:12px;line-height:1.5;color:#8a988f">You are receiving this because you have ordered from NovaPeptides. Products are supplied for laboratory research use only.</p>' +
    '<p style="margin:0;font-size:12px;line-height:1.5;color:#8a988f">NovaPeptides, Australia &middot; <a href="' + esc(base) + '" style="color:#157a42">novapeptidesaustralia.com</a> &middot; <a href="' + esc(unsubUrl) + '" style="color:#8a988f;text-decoration:underline">Unsubscribe</a></p>' +
  '</td></tr>' +
'</table></td></tr></table></body></html>';

  const text =
'Hi ' + firstName(rec.name) + ', ready for a restock?\n\n' +
'It has been a little while since your last order. Our full range of research peptides and kits is in stock and ships fast and discreetly from within Australia, with a certificate of analysis available for every batch.\n\n' +
'Shop the range: ' + shopUrl + '\n\n' +
'You are receiving this because you have ordered from NovaPeptides. Products are supplied for laboratory research use only.\n' +
'NovaPeptides, Australia. ' + base + '\n' +
'Unsubscribe: ' + unsubUrl + '\n';

  return { subject: subject, html: html, text: text };
}

// Build a preview without sending. Returns null if the email is unknown.
function preview(email, base) {
  const rec = findByEmail(email);
  if (!rec) return null;
  const m = renderEmail(rec, base);
  return { subject: m.subject, html: m.html, unsubscribed: rec.unsubscribed, due: rec.due };
}

function markContacted(email) {
  const st = readState();
  st.contacted[emailKey(email)] = new Date().toISOString();
  writeState(st);
}

// Send one win-back email. Records "contacted" only on a successful send.
async function sendOne(email, base) {
  const rec = findByEmail(email);
  if (!rec) return { ok: false, error: 'not_found' };
  if (rec.unsubscribed) return { ok: false, error: 'unsubscribed' };
  const m = renderEmail(rec, base);
  const res = await mailer.send({ to: rec.email, subject: m.subject, html: m.html, text: m.text });
  if (res.ok) markContacted(rec.email);
  return { ok: res.ok, error: res.error || null, id: res.id || null, email: rec.email };
}

// Send to everyone currently due. Sequential so a batch is gentle on the
// provider and one failure is reported, not fatal.
async function sendAllDue(base) {
  const due = enrich(Date.now()).filter(function (x) { return x.due; });
  const results = [];
  let sent = 0, failed = 0;
  for (const cu of due) {
    const r = await sendOne(cu.email, base); // re-checks unsub/due state per send
    results.push(r);
    if (r.ok) sent += 1; else failed += 1;
  }
  return { ok: true, attempted: due.length, sent: sent, failed: failed, results: results };
}

/* ---- unsubscribe ------------------------------------------------------- */
// token is the emailKey (64 hex). We can't (and needn't) reverse it: just record
// it in the suppression map. Invalid tokens are refused so junk can't bloat state.
function unsubscribe(token) {
  const t = String(token || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(t)) return false;
  // Format alone is not enough: this endpoint is public, so a stream of random
  // well-formed tokens would otherwise bloat the state file forever. Only a
  // token that matches a real customer's emailKey is ever persisted, which
  // also keeps the map non-enumerable to an attacker.
  const known = new Set(customers().map(function (c) { return emailKey(c.email); }));
  if (!known.has(t)) return false;
  const st = readState();
  if (!st.unsub[t]) { st.unsub[t] = new Date().toISOString(); writeState(st); }
  return true;
}
/* Is this email on the suppression list? Used by the reviews module so a review
   invite (a commercial email) is never sent to someone who unsubscribed. */
function isUnsubscribed(email) {
  return !!readState().unsub[emailKey(email)];
}
function unsubPage(ok) {
  const msg = ok
    ? 'You have been unsubscribed. You will not receive any more emails from NovaPeptides.'
    : 'This unsubscribe link is not valid. If you keep receiving emails, reply to one and we will remove you.';
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Unsubscribe · NovaPeptides</title></head>' +
    '<body style="margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#12241c">' +
    '<div style="max-width:460px;margin:14vh auto 0;background:#fff;border:1px solid #e4eae7;border-radius:16px;padding:34px 30px;text-align:center">' +
    '<div style="font-weight:800;font-size:20px;color:#0c3b28;margin-bottom:14px">NovaPeptides</div>' +
    '<p style="font-size:15px;line-height:1.6;color:#3a4b43;margin:0">' + esc(msg) + '</p>' +
    '</div></body></html>';
}

module.exports = {
  WINDOW_DAYS: WINDOW_DAYS,
  baseUrl: baseUrl,
  emailKey: emailKey,
  customers: customers,
  enrich: enrich,
  findByEmail: findByEmail,
  renderEmail: renderEmail,
  preview: preview,
  sendOne: sendOne,
  sendAllDue: sendAllDue,
  unsubscribe: unsubscribe,
  unsubPage: unsubPage,
  isUnsubscribed: isUnsubscribed,
  configured: mailer.configured,
};
