/* =====================================================================
   api/lib/reviews.js - verified-customer reviews: invite, collect, moderate,
   publish. Modelled on api/lib/retention.js.

   The loop:
     1. An order reaches "delivered". INVITE_DELAY_DAYS (14) later it becomes
        "due" for a review invite.
     2. The invite email carries a tokenised link (HMAC of the order reference,
        unguessable and non-reversible, exactly like retention's unsub token).
     3. The customer opens the form, leaves a star rating + written and/or photo
        review, chooses to show their first name or stay anonymous, and submits.
     4. The review is stored PENDING (operator approves in the dashboard) and a
        single-use "thank you" discount code is issued immediately.
     5. Approved reviews publish to the storefront widget, Judge.me style.

   PII posture (same as retention): reviews store only what the customer chose to
   show (an optional first name) plus their rating/body/photo. The reviewer's
   email is recorded ONLY as an HMAC emailKey for dedupe/suppression, never in
   the clear. Invite state is keyed by order reference (not PII).

   Compliance: the invite is a commercial email (it offers a discount), so it
   carries sender identification and a working unsubscribe (shared with the
   retention suppression list). The 10% is for leaving ANY honest review, never
   conditioned on a positive one, and published reviews are labelled "Verified
   customer" with an incentive disclosure on the storefront.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./orderStore');
const flow = require('../commerce/flow');
const mailer = require('./mailer');
const codes = require('./reviewCodes');
const retention = require('./retention');
const cat = require('../commerce/catalogue');

const DAY = 86400000;
const INVITE_DELAY_DAYS = (process.env.NOVA_REVIEW_DELAY_DAYS != null && process.env.NOVA_REVIEW_DELAY_DAYS !== '')
  ? Math.max(0, Number(process.env.NOVA_REVIEW_DELAY_DAYS) || 0) : 14;
const CODE_PERCENT = Number(process.env.NOVA_REVIEW_CODE_PERCENT) || 10;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // 10MB decoded ceiling (covers a large uncompressed phone photo on the fallback path)

/* ---- where state lives - beside the orders volume ---------------------- */
function dataDir() {
  const d = process.env.NOVA_DATA_DIR && process.env.NOVA_DATA_DIR.trim();
  if (d) return d;
  // Persist on the SAME Railway volume as the orders (which survive deploys). Orders
  // live at NOVA_ORDERS_DIR=/data/orders, so reviews sit beside them at /data. Without
  // this, reviews fell back to the container's ephemeral .data and were wiped on every
  // deploy: a real customer's review would vanish the next time we shipped.
  const ordersDir = process.env.NOVA_ORDERS_DIR && process.env.NOVA_ORDERS_DIR.trim();
  if (ordersDir) return path.dirname(ordersDir); // /data/orders -> /data
  const vol = process.env.RAILWAY_VOLUME_MOUNT_PATH && process.env.RAILWAY_VOLUME_MOUNT_PATH.trim();
  if (vol) return vol; // /data
  return path.join(__dirname, '..', '..', '.data');
}
const REVIEWS_DIR = path.join(dataDir(), 'reviews');
const PHOTOS_DIR = path.join(dataDir(), 'review-photos');
const INVITES_PATH = path.join(dataDir(), 'review-invites.json');
const MANUAL_PATH = path.join(dataDir(), 'review-manual.json');

function ensureDirs() {
  fs.mkdirSync(REVIEWS_DIR, { recursive: true });
  fs.mkdirSync(PHOTOS_DIR, { recursive: true });
}

function secret() {
  return (process.env.NOVA_ORDERS_SECRET && process.env.NOVA_ORDERS_SECRET.trim())
    || 'novapeptides-dev-orders-secret-change-me';
}
function normEmail(e) { return String(e || '').trim().toLowerCase(); }
function emailKey(email) {
  return crypto.createHmac('sha256', secret() + ':reviews').update(normEmail(email)).digest('hex');
}
/* The invite/form token: HMAC of the order reference. Unguessable, stable, and
   never reveals the reference in a URL. Resolved back by scanning delivered
   orders and matching the hash (same trick retention's unsub uses). */
function orderToken(ref) {
  return crypto.createHmac('sha256', secret() + ':review-order').update(String(ref)).digest('hex');
}
function baseUrl() {
  return (process.env.NOVA_PUBLIC_BASE && process.env.NOVA_PUBLIC_BASE.trim().replace(/\/$/, ''))
    || 'https://www.novapeptidesaustralia.com';
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch];
  });
}
function firstName(name) {
  const n = String(name || '').trim();
  if (!n) return 'there';
  return n.split(/\s+/)[0];
}

/* ---- invite state ------------------------------------------------------ */
function readInvites() {
  try { return (JSON.parse(fs.readFileSync(INVITES_PATH, 'utf8')).invites) || {}; }
  catch (e) { return {}; }
}
function writeInvites(inv) {
  try {
    fs.mkdirSync(path.dirname(INVITES_PATH), { recursive: true });
    fs.writeFileSync(INVITES_PATH, JSON.stringify({ invites: inv }), 'utf8');
    return true;
  } catch (e) { console.error('[reviews] invite write failed: ' + e.message); return false; }
}

/* Unique reviewable products from an order (per-product, Judge.me style), with a
   store-wide fallback so every customer can always leave something. */
function productsFromOrder(order) {
  const out = [];
  const seen = new Set();
  const lines = (order && order.lines) || [];
  for (const l of lines) {
    let slug = null, name = l.name || 'Product', img = null;
    try {
      const v = cat.resolveVariant(l.id);
      if (v) { slug = v.slug; name = v.name; img = v.img; }
    } catch (e) {}
    if (!slug) slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product';
    if (seen.has(slug)) continue;
    seen.add(slug);
    out.push({ slug: slug, name: name, img: img });
  }
  return out;
}

/* ---- eligible orders (invite candidates) ------------------------------- */
function eligibleOrders(now) {
  now = now || Date.now();
  const inv = readInvites();
  const rows = store.listOrders();
  const list = [];
  for (const r of rows) {
    const o = r && r.order;
    if (!o || o.unreadable) continue;
    const email = normEmail(o.customer && o.customer.email);
    if (!email) continue;
    const deliveredAt = flow.stageAt(r.flow, 'delivered');
    if (!deliveredAt) continue; // only invite after delivery
    const deliveredMs = new Date(deliveredAt).getTime();
    if (!deliveredMs) continue;
    const daysSince = Math.floor((now - deliveredMs) / DAY);
    const st = inv[o.reference] || {};
    const unsubscribed = retention.isUnsubscribed ? retention.isUnsubscribed(email) : false;
    const due = !st.invitedAt && !st.reviewedAt && !unsubscribed && daysSince >= INVITE_DELAY_DAYS;
    list.push({
      reference: o.reference,
      name: (o.customer && o.customer.name) || '',
      email: email,
      deliveredAt: deliveredAt,
      daysSinceDelivered: daysSince,
      products: productsFromOrder(o),
      invitedAt: st.invitedAt || null,
      reviewedAt: st.reviewedAt || null,
      unsubscribed: unsubscribed,
      due: due,
    });
  }
  list.sort(function (a, b) {
    if (a.due !== b.due) return a.due ? -1 : 1;
    if (a.due) return String(a.deliveredAt).localeCompare(String(b.deliveredAt));
    return String(b.deliveredAt).localeCompare(String(a.deliveredAt));
  });
  return list;
}

/* Resolve an invite/form token back to its order row, by scanning delivered
   orders. Returns { reference, order, flow } or null. */
function orderFromToken(token) {
  const t = String(token || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(t)) return null;
  const rows = store.listOrders();
  for (const r of rows) {
    const o = r && r.order;
    if (!o || o.unreadable) continue;
    if (!flow.stageAt(r.flow, 'delivered')) continue;
    if (orderToken(o.reference) === t) return { reference: o.reference, order: o, flow: r.flow };
  }
  return null;
}

/* ---- the invite email -------------------------------------------------- */
// Shared HTML/text builder. Order-based and manual invites differ only in the
// form URL, so both feed the same premium template through here.
function _buildInvite(opts) {
  const base = opts.base || baseUrl();
  const formUrl = opts.formUrl;
  const unsubUrl = opts.unsubUrl;
  const hi = esc(firstName(opts.name));
  // Clean, personal subject (no "$" / "save %" / emoji), which reads as
  // transactional and lands better than a discount-shout.
  const subject = (opts.subject && String(opts.subject).trim()) || ('How was your order, ' + firstName(opts.name) + '?');
  const logoUrl = base + '/np-assets/logo-white.png?v=1';
  const heroUrl = base + '/np-assets/opt/desktop-hero.jpg?v=1';

  const html =
'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
'<meta name="color-scheme" content="light"><title>' + esc(subject) + '</title></head>' +
'<body style="margin:0;background:#eef2f0;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#12241c">' +
'<div style="display:none;max-height:0;overflow:hidden;opacity:0">Your NovaPeptides order arrived. Leave a quick review and get ' + CODE_PERCENT + '% off your next one.</div>' +
'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f0;padding:24px 12px"><tr><td align="center">' +
'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e2e8e5">' +
  '<tr><td style="background:#0c3b28;padding:20px 28px" align="center"><img src="' + esc(logoUrl) + '" alt="NovaPeptides" width="168" height="35" style="display:block;height:35px;width:auto"></td></tr>' +
  '<tr><td style="font-size:0;line-height:0"><a href="' + esc(formUrl) + '"><img src="' + esc(heroUrl) + '" alt="NovaPeptides research peptides, pen and kit" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0"></a></td></tr>' +
  '<tr><td style="padding:28px 30px 6px">' +
    '<h1 style="margin:0 0 12px;font-size:23px;line-height:1.25;color:#0c3b28">Hi ' + hi + ', how did we do?</h1>' +
    '<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:#3a4b43">Your recent order has arrived. An honest review from you helps other researchers and takes under a minute. Add a photo or just write a line, with your name or anonymously, whichever you prefer.</p>' +
  '</td></tr>' +
  '<tr><td style="padding:0 30px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="background:#eaf7ef;border:1px solid #bfe6cd;border-radius:14px;padding:16px 18px" align="center">' +
    '<div style="font-size:13px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#157a42">Your thank you</div>' +
    '<div style="font-size:26px;font-weight:800;color:#0c3b28;margin-top:3px">' + CODE_PERCENT + '% off your next order</div>' +
    '<div style="font-size:13px;color:#5a6b62;margin-top:3px">A single-use code appears the moment you submit.</div>' +
    '<div style="font-size:13px;font-weight:700;color:#157a42;margin-top:4px">It stacks on top of your Stack &amp; Save volume discount.</div>' +
  '</td></tr></table></td></tr>' +
  '<tr><td style="padding:20px 30px 30px" align="center">' +
    '<a href="' + esc(formUrl) + '" style="display:inline-block;background:#157a42;color:#ffffff;text-decoration:none;font-weight:800;font-size:16px;padding:15px 40px;border-radius:12px">Leave a review</a>' +
  '</td></tr>' +
  '<tr><td style="padding:18px 30px;border-top:1px solid #eef2f0;background:#fbfcfc">' +
    '<p style="margin:0 0 6px;font-size:12px;line-height:1.55;color:#8a988f">The ' + CODE_PERCENT + '% is for leaving a review, positive or not. You are receiving this because you ordered from NovaPeptides. Products are supplied for laboratory research use only.</p>' +
    '<p style="margin:0;font-size:12px;line-height:1.55;color:#8a988f">NovaPeptides, Australia &middot; <a href="' + esc(base) + '" style="color:#157a42;text-decoration:none">novapeptidesaustralia.com</a> &middot; <a href="' + esc(unsubUrl) + '" style="color:#8a988f;text-decoration:underline">Unsubscribe</a></p>' +
  '</td></tr>' +
'</table></td></tr></table></body></html>';

  const text =
'Hi ' + firstName(opts.name) + ', how did we do?\n\n' +
'Your recent order has arrived. An honest review helps other researchers and takes under a minute. Add a photo or just write a line, with your name or anonymously.\n\n' +
'Your thank you: ' + CODE_PERCENT + '% off your next order. A single-use code appears the moment you submit, and it stacks on top of your Stack & Save volume discount.\n\n' +
'Leave a review: ' + formUrl + '\n\n' +
'The ' + CODE_PERCENT + '% is for leaving a review, positive or not. You are receiving this because you ordered from NovaPeptides. Products are for laboratory research use only.\n' +
'NovaPeptides, Australia. ' + base + '\n' +
'Unsubscribe: ' + unsubUrl + '\n';

  return { subject: subject, html: html, text: text };
}

// Order-based invite (token = HMAC of the order reference).
function renderInviteEmail(rec, base) {
  base = base || baseUrl();
  return _buildInvite({
    name: rec.name,
    formUrl: base + '/api/review?t=' + orderToken(rec.reference),
    unsubUrl: base + '/api/retention/unsub?u=' + retention.emailKey(rec.email),
    base: base,
  });
}

// Manual invite (token = the random token stored on the manual-invite record).
function renderManualInviteEmail(rec, base, subject) {
  base = base || baseUrl();
  return _buildInvite({
    name: rec.name,
    subject: subject || null,
    formUrl: base + '/api/review?t=' + rec.token,
    unsubUrl: base + '/api/retention/unsub?u=' + retention.emailKey(rec.email),
    base: base,
  });
}

function findEligible(ref, now) {
  return eligibleOrders(now).find(function (x) { return x.reference === ref; }) || null;
}

function preview(ref, base) {
  const rec = findEligible(ref);
  if (!rec) return null;
  const m = renderInviteEmail(rec, base);
  return { subject: m.subject, html: m.html, due: rec.due, invitedAt: rec.invitedAt, reviewedAt: rec.reviewedAt };
}

function markInvited(ref) {
  const inv = readInvites();
  inv[ref] = Object.assign({}, inv[ref], { invitedAt: new Date().toISOString() });
  writeInvites(inv);
}

async function sendOne(ref, base) {
  const rec = findEligible(ref);
  if (!rec) return { ok: false, error: 'not_found', reference: ref };
  if (rec.unsubscribed) return { ok: false, error: 'unsubscribed', reference: ref };
  const m = renderInviteEmail(rec, base);
  const res = await mailer.send({ to: rec.email, subject: m.subject, html: m.html, text: m.text });
  if (res.ok) markInvited(ref);
  return { ok: res.ok, error: res.error || null, id: res.id || null, reference: ref };
}

async function sendAllDue(base) {
  const due = eligibleOrders(Date.now()).filter(function (x) { return x.due; });
  const results = [];
  let sent = 0, failed = 0;
  for (const cu of due) {
    const r = await sendOne(cu.reference, base);
    results.push(r);
    if (r.ok) sent += 1; else failed += 1;
  }
  return { ok: true, attempted: due.length, sent: sent, failed: failed, results: results };
}

/* One-time back-fill blast: invite EVERY past customer with a delivered order and
   an email who has not already been invited/reviewed/unsubscribed, ignoring the
   14-day gate. Used once to seed the platform; the daily 14-day flywheel then
   handles all fresh orders on its own. Each recipient is marked invited so this is
   safe to run more than once (it never double-sends). */
async function sendAllNow(base) {
  const all = eligibleOrders(Date.now()).filter(function (x) {
    return x.email && !x.invitedAt && !x.reviewedAt && !x.unsubscribed;
  });
  const results = [];
  let sent = 0, failed = 0;
  for (const cu of all) {
    const r = await sendOne(cu.reference, base);
    results.push(r);
    if (r.ok) sent += 1; else failed += 1;
  }
  return { ok: true, attempted: all.length, sent: sent, failed: failed, results: results };
}

/* Send a one-off TEST email to any address, to confirm the mail pipe (Resend)
   is wired. Key-gated at the route. No customer/order needed. */
async function sendTest(to) {
  const base = baseUrl();
  const html =
'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
'<body style="margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#12241c">' +
'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f5;padding:24px 12px"><tr><td align="center">' +
'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e4eae7">' +
  '<tr><td style="background:#0c3b28;padding:20px 26px"><span style="color:#fff;font-weight:800;font-size:20px">NovaPeptides</span></td></tr>' +
  '<tr><td style="padding:28px 26px">' +
    '<h1 style="margin:0 0 12px;font-size:22px;color:#0c3b28">Email is working ✅</h1>' +
    '<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#3a4b43">This is a test from your NovaPeptides review system. If you are reading this, outbound email is wired up correctly and review invites (with the 10% thank-you code) will send automatically 14 days after each delivery.</p>' +
    '<p style="margin:0;font-size:13px;line-height:1.6;color:#8a988f">Sent from the storefront server. Products supplied for laboratory research use only.</p>' +
  '</td></tr>' +
'</table></td></tr></table></body></html>';
  const text = 'Email is working. This is a test from your NovaPeptides review system. Review invites with the 10% thank-you code will auto-send 14 days after delivery.\n' + base + '\n';
  const res = await mailer.send({ to: to, subject: 'NovaPeptides email test ✅', html: html, text: text });
  return { ok: res.ok, error: res.error || null, id: res.id || null, to: to, from: mailer.fromAddress ? mailer.fromAddress() : null };
}

/* Send the ACTUAL review-invite email (with a real, working form link) for a
   demo/test. Finds a DELIVERED order for `to` (ignoring the 14-day due gate) so
   an operator can walk the whole flow: email -> form -> submit -> approve. */
async function sendTestInvite(to, base) {
  base = base || baseUrl();
  const email = normEmail(to);
  const match = eligibleOrders(Date.now()).find(function (x) { return x.email === email; });
  if (!match) return { ok: false, error: 'no_delivered_order', detail: 'No delivered order for ' + email + '. Place a test order with this email and mark it Delivered first.' };
  const m = renderInviteEmail(match, base);
  const res = await mailer.send({ to: to, subject: m.subject, html: m.html, text: m.text });
  return { ok: res.ok, error: res.error || null, id: res.id || null, reference: match.reference, to: to };
}

/* ---- manual invites (operator-created, no order needed) ---------------- */
// For customers from the old, pre-website system. The operator enters an email,
// name and product in the dashboard; we mint a random-token invite, email the
// review form, and the submission bakes into the SAME pending -> approved ->
// widget pipeline as an order-based review. The email is stored here (operator
// only, on the encrypted volume) because we need it to send the invite; the
// published review still stores only an emailKey, never the address.
function readManual() {
  try { return (JSON.parse(fs.readFileSync(MANUAL_PATH, 'utf8')).invites) || {}; }
  catch (e) { return {}; }
}
function writeManual(m) {
  try {
    fs.mkdirSync(path.dirname(MANUAL_PATH), { recursive: true });
    fs.writeFileSync(MANUAL_PATH, JSON.stringify({ invites: m }), 'utf8');
    return true;
  } catch (e) { console.error('[reviews] manual write failed: ' + e.message); return false; }
}

/* A flat product list for the dashboard "request a review" dropdown: every
   peptide + equipment item, plus a store-wide option. */
function catalogueProducts() {
  const out = [];
  try {
    (cat.PRODUCTS || []).forEach(function (p) { out.push({ slug: p.slug, name: p.name, img: p.img ? ('np-assets/pep/' + p.img) : null }); });
    (cat.EQUIPMENT || []).forEach(function (p) { out.push({ slug: p.slug, name: p.name, img: null }); });
  } catch (e) {}
  out.push({ slug: 'store', name: 'My overall NovaPeptides experience', img: null });
  return out;
}
function productMeta(slug) {
  if (slug === 'store') return { slug: 'store', name: 'NovaPeptides', img: null };
  let p = null;
  try { p = cat.productBySlug ? cat.productBySlug(slug) : null; } catch (e) {}
  if (!p) return null;
  return { slug: p.slug, name: p.name, img: p.img ? ('np-assets/pep/' + p.img) : null };
}

function createManualInvite(input) {
  input = input || {};
  const email = normEmail(input.email);
  if (!/.+@.+\..+/.test(email)) return { ok: false, error: 'bad_email' };
  const name = String(input.name || '').trim().slice(0, 80);
  let slug = String(input.productSlug || 'store').trim() || 'store';
  const meta = productMeta(slug) || { slug: 'store', name: 'NovaPeptides', img: null };
  const token = crypto.randomBytes(32).toString('hex');
  const id = 'mi_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  const rec = {
    id: id, token: token, email: email, name: name,
    productSlug: meta.slug, productName: meta.name, productImg: meta.img || null,
    createdAt: new Date().toISOString(), invitedAt: null, reviewedAt: null, reviewId: null,
  };
  const m = readManual();
  m[token] = rec;
  writeManual(m);
  return { ok: true, invite: rec, token: token };
}
function manualFromToken(token) {
  const t = String(token || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(t)) return null;
  return readManual()[t] || null;
}
function markManualInvited(token) {
  const m = readManual();
  if (m[token]) { m[token].invitedAt = new Date().toISOString(); writeManual(m); }
}
// Remove a manual review-request link (by its mi_ id OR its token). Only removes
// the invite/log entry; any review already submitted through it is kept (reviews
// are stored separately and managed in the pending/published lists). The link
// stops resolving afterwards, which is the point: declutter + kill a stale link.
function deleteManualInvite(idOrToken) {
  const v = String(idOrToken || '').trim();
  if (!v) return { ok: false, error: 'bad_id' };
  const m = readManual();
  let key = null;
  if (m[v]) key = v;
  else { for (const t in m) { if (m[t] && m[t].id === v) { key = t; break; } } }
  if (!key) return { ok: false, error: 'not_found' };
  delete m[key];
  writeManual(m);
  return { ok: true };
}
function manualList() {
  const m = readManual();
  return Object.keys(m).map(function (t) {
    const r = m[t];
    return {
      id: r.id, to: r.email, name: r.name || '',
      productName: r.productName, productSlug: r.productSlug,
      createdAt: r.createdAt, invitedAt: r.invitedAt || null, reviewedAt: r.reviewedAt || null,
      formUrl: baseUrl() + '/api/review?t=' + r.token,
    };
  }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
}

/* Resolve ANY review token (order-based OR manual) to a uniform context the
   form and submit path can use without caring which kind it is. */
function resolveToken(token) {
  const ord = orderFromToken(token);
  if (ord) {
    const inv = readInvites();
    return {
      kind: 'order', token: String(token).trim(), reference: ord.reference, order: ord.order, flow: ord.flow,
      name: (ord.order.customer && ord.order.customer.name) || '',
      email: normEmail(ord.order.customer && ord.order.customer.email),
      products: productsFromOrder(ord.order),
      reviewed: !!(inv[ord.reference] && inv[ord.reference].reviewedAt),
    };
  }
  const man = manualFromToken(token);
  if (man) {
    const prod = man.productSlug === 'store' ? [] : [{ slug: man.productSlug, name: man.productName, img: man.productImg }];
    return {
      kind: 'manual', token: man.token, name: man.name || '', email: man.email,
      products: prod, reviewed: !!man.reviewedAt,
    };
  }
  return null;
}

/* Create + email a manual invite in one call. Returns ok:true even when the
   mailer cannot deliver (unverified domain), because the operator can still copy
   formUrl and send it themselves; `sent` and `error` report the mail outcome. */
async function sendManualInvite(input, base) {
  base = base || baseUrl();
  const created = createManualInvite(input);
  if (!created.ok) return created;
  const rec = created.invite;
  const formUrl = base + '/api/review?t=' + rec.token;
  const m = renderManualInviteEmail(rec, base, input.subject || null);
  const res = await mailer.send({ to: rec.email, subject: m.subject, html: m.html, text: m.text });
  if (res.ok) markManualInvited(rec.token);
  return {
    ok: true, sent: !!res.ok, error: res.error || null, id: res.id || null,
    to: rec.email, formUrl: formUrl, productName: rec.productName, inviteId: rec.id,
  };
}

/* ---- photo handling ---------------------------------------------------- */
const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
function decodePhoto(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch (e) { return null; }
  if (!buf.length || buf.length > MAX_PHOTO_BYTES) return null;
  // Sniff magic bytes so a mislabelled blob is refused.
  const b = buf;
  const isJpg = b[0] === 0xff && b[1] === 0xd8;
  const isPng = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const isWebp = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  let ext = null;
  if (isJpg) ext = 'jpg'; else if (isPng) ext = 'png'; else if (isWebp) ext = 'webp'; else return null;
  return { buf: buf, ext: ext };
}
function photoFile(id) {
  const safe = /^[A-Za-z0-9_-]{1,64}\.(jpg|png|webp)$/.test(String(id || ''));
  if (!safe) return null;
  const p = path.join(PHOTOS_DIR, String(id));
  return fs.existsSync(p) ? p : null;
}
function photoContentType(id) {
  const ext = String(id).split('.').pop();
  return ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
}

/* ---- submit a review --------------------------------------------------- */
function newId() {
  return 'rv_' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
}
function reviewPath(id) { return path.join(REVIEWS_DIR, id + '.json'); }

/* Store a photo on its own, BEFORE the review is submitted, so the review form
   POST never has to carry it. Token-gated (a valid, unreviewed invite) and size
   sniffed by decodePhoto. Returns the stored file id for the hidden form field. */
function storePhoto(token, dataUrl) {
  const ctx = resolveToken(token);
  if (!ctx) return { ok: false, error: 'bad_token' };
  if (ctx.reviewed) return { ok: false, error: 'already_reviewed' };
  const dec = decodePhoto(dataUrl);
  if (!dec) return { ok: false, error: 'bad_photo' };
  ensureDirs();
  const id = newId() + '.' + dec.ext;
  try { fs.writeFileSync(path.join(PHOTOS_DIR, id), dec.buf); }
  catch (e) { return { ok: false, error: 'photo_write_failed' }; }
  return { ok: true, id: id };
}

function submit(input) {
  input = input || {};
  const ctx = resolveToken(input.token);
  if (!ctx) return { ok: false, error: 'bad_token' };
  if (ctx.reviewed) return { ok: false, error: 'already_reviewed' };

  const rating = Math.round(Number(input.rating) || 0);
  if (rating < 1 || rating > 5) return { ok: false, error: 'bad_rating' };
  const body = String(input.body || '').trim().slice(0, 4000);
  const title = String(input.title || '').trim().slice(0, 140);

  // Which product this review is about (must be one the invite covered, or the
  // store-wide fallback). Manual invites carry a single chosen product.
  const products = ctx.products || [];
  const slugs = products.map(function (p) { return p.slug; });
  let productSlug = String(input.productSlug || '').trim();
  let productName = '';
  if (productSlug === 'store') { productName = 'NovaPeptides'; }
  else if (slugs.indexOf(productSlug) !== -1) { productName = (products.find(function (p) { return p.slug === productSlug; }) || {}).name || productSlug; }
  else { productSlug = products[0] ? products[0].slug : 'store'; productName = products[0] ? products[0].name : 'NovaPeptides'; }

  // Photo is optional and a photo problem must NEVER fail the review. The reliable
  // path: the photo was uploaded separately (POST /api/review/photo) BEFORE submit,
  // so input.photo is just a short stored-file id and the form body stays tiny (a
  // big photo in the navigating form POST is exactly what dropped Safari's
  // connection). A data: URL is still accepted as a fallback for older links.
  let photo = null;
  if (input.photo) {
    const val = String(input.photo);
    if (/^rv_[A-Za-z0-9]+\.(jpg|png|webp)$/.test(val)) {
      if (photoFile(val)) photo = val; // already stored; missing => just skip it
    } else if (val.slice(0, 5) === 'data:') {
      const dec = decodePhoto(val);
      if (dec) {
        ensureDirs();
        const id = newId() + '.' + dec.ext;
        try { fs.writeFileSync(path.join(PHOTOS_DIR, id), dec.buf); photo = id; }
        catch (e) { photo = null; }
      }
    }
  }

  // anonymous arrives as a real boolean (AJAX) OR "on"/"1"/"true" (native form
  // checkbox) OR absent. Treat any truthy flag, or an empty display name, as anon.
  const wantsAnon = input.anonymous === true || input.anonymous === 'on' || input.anonymous === '1' || input.anonymous === 'true';
  const givenName = String(input.displayName || '').trim();
  const anonymous = wantsAnon || !givenName;
  const displayName = anonymous ? '' : firstName(givenName);

  const email = ctx.email;
  const id = newId();
  const record = {
    id: id,
    reference: ctx.kind === 'order' ? ctx.reference : ('manual:' + ctx.token.slice(0, 12)),
    emailKey: emailKey(email),
    productSlug: productSlug,
    productName: productName,
    rating: rating,
    title: title,
    body: body,
    photo: photo,
    displayName: displayName,
    anonymous: anonymous,
    verified: true,
    source: ctx.kind === 'manual' ? 'manual' : 'invited',
    status: 'pending',
    createdAt: new Date().toISOString(),
    approvedAt: null,
  };
  ensureDirs();
  try { fs.writeFileSync(reviewPath(id), JSON.stringify(record), 'utf8'); }
  catch (e) { return { ok: false, error: 'store_failed' }; }

  // Issue the single-use thank-you code and close the invite (order or manual).
  const code = codes.issue({ percent: CODE_PERCENT, emailKey: emailKey(email), reviewId: id });
  if (ctx.kind === 'order') {
    const inv = readInvites();
    inv[ctx.reference] = Object.assign({}, inv[ctx.reference], { reviewedAt: new Date().toISOString(), reviewId: id });
    writeInvites(inv);
  } else {
    const m = readManual();
    if (m[ctx.token]) { m[ctx.token].reviewedAt = new Date().toISOString(); m[ctx.token].reviewId = id; writeManual(m); }
  }

  return { ok: true, reviewId: id, code: code, percent: CODE_PERCENT };
}

/* ---- read reviews (moderation + public) -------------------------------- */
function listReviews() {
  ensureDirs();
  let files = [];
  try { files = fs.readdirSync(REVIEWS_DIR).filter(function (f) { return /\.json$/.test(f); }); } catch (e) {}
  const out = [];
  for (const f of files) {
    try { out.push(JSON.parse(fs.readFileSync(path.join(REVIEWS_DIR, f), 'utf8'))); } catch (e) {}
  }
  out.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  return out;
}
function setStatus(id, status) {
  if (!/^rv_[A-Za-z0-9]+$/.test(String(id || ''))) return { ok: false, error: 'bad_id' };
  if (['approved', 'rejected', 'pending'].indexOf(status) === -1) return { ok: false, error: 'bad_status' };
  const p = reviewPath(id);
  let rec;
  try { rec = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return { ok: false, error: 'not_found' }; }
  rec.status = status;
  rec.approvedAt = status === 'approved' ? (rec.approvedAt || new Date().toISOString()) : null;
  // Giveaway free-route: an APPROVED review grants the reviewer +1 giveaway entry,
  // once per review (idempotent). The reviewer's email comes from the order the
  // review is tied to (the record stores only the order reference, not PII).
  if (status === 'approved' && !rec.giveawayEntryGranted && rec.reference && String(rec.reference).indexOf('manual:') !== 0) {
    try {
      const giveaway = require('./giveaway');
      const rows = store.listOrders();
      let email = null;
      for (const r of rows) {
        const o = r && r.order;
        if (o && String(o.reference) === String(rec.reference)) { email = o.customer && o.customer.email; break; }
      }
      if (email) { giveaway.grantBonus(email, 1, 'review ' + rec.id); rec.giveawayEntryGranted = true; }
    } catch (e) {}
  }
  try { fs.writeFileSync(p, JSON.stringify(rec), 'utf8'); } catch (e) { return { ok: false, error: 'write_failed' }; }
  return { ok: true, review: rec };
}
function deleteReview(id) {
  if (!/^rv_[A-Za-z0-9]+$/.test(String(id || ''))) return { ok: false, error: 'bad_id' };
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(reviewPath(id), 'utf8')); } catch (e) {}
  if (rec && rec.photo) { try { fs.unlinkSync(path.join(PHOTOS_DIR, rec.photo)); } catch (e) {} }
  try { fs.unlinkSync(reviewPath(id)); return { ok: true }; } catch (e) { return { ok: false, error: 'not_found' }; }
}

/* Shape a stored review for PUBLIC display: strip internal fields. */
function publicShape(r, base) {
  return {
    id: r.id,
    productSlug: r.productSlug,
    productName: r.productName,
    rating: r.rating,
    title: r.title,
    body: r.body,
    photo: r.photo ? (base || baseUrl()) + '/api/review/photo?id=' + encodeURIComponent(r.photo) : null,
    name: r.displayName ? r.displayName : 'Anonymous',
    verified: true,
    date: r.createdAt,
  };
}
/* Approved reviews, optionally for one product slug, plus the aggregate the
   Judge.me-style header shows (average + star distribution). */
function publicReviews(opts) {
  opts = opts || {};
  const base = opts.base || baseUrl();
  const slug = opts.slug ? String(opts.slug) : null;
  const approved = listReviews().filter(function (r) { return r.status === 'approved'; });
  const scoped = slug ? approved.filter(function (r) { return r.productSlug === slug; }) : approved;
  const count = scoped.length;
  const sum = scoped.reduce(function (s, r) { return s + (Number(r.rating) || 0); }, 0);
  const average = count ? Math.round((sum / count) * 10) / 10 : 0;
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  scoped.forEach(function (r) { const k = Math.max(1, Math.min(5, Math.round(r.rating))); distribution[k]++; });
  return {
    slug: slug || 'all',
    count: count,
    average: average,
    distribution: distribution,
    reviews: scoped.map(function (r) { return publicShape(r, base); }),
  };
}

/* ---- dashboard feed ---------------------------------------------------- */
function dashboardFeed(now) {
  now = now || Date.now();
  const eligible = eligibleOrders(now);
  const all = listReviews();
  const pending = all.filter(function (r) { return r.status === 'pending'; });
  const approved = all.filter(function (r) { return r.status === 'approved'; });
  return {
    inviteDelayDays: INVITE_DELAY_DAYS,
    codePercent: CODE_PERCENT,
    emailConfigured: mailer.configured(),
    dueCount: eligible.filter(function (x) { return x.due; }).length,
    invitedCount: eligible.filter(function (x) { return x.invitedAt; }).length,
    pendingCount: pending.length,
    approvedCount: approved.length,
    codeStats: codes.stats(),
    // Operator-only response (key-gated), so it is safe to include each order's
    // invite-link token here for a "copy link" button.
    eligible: eligible.map(function (x) { return Object.assign({}, x, { token: orderToken(x.reference) }); }),
    reviews: all,
    // For the "Request a review" tool: the full product dropdown + a log of
    // manual invites already created (with their copyable form links).
    products: catalogueProducts(),
    manual: manualList(),
  };
}

/* ---- daily auto-invite ------------------------------------------------- */
// Sends review invites to every order that is now 14+ days past delivery and
// not yet invited. Runs shortly after boot and then once a day. A tick with no
// mailer configured, or nothing due, is a quiet no-op, so no redeploy is needed
// once the email key is added: the next tick simply starts sending.
let _autoTimer = null;
function _tick() {
  try {
    if (!mailer.configured()) return;
    const due = eligibleOrders(Date.now()).filter(function (x) { return x.due; });
    if (!due.length) return;
    sendAllDue(baseUrl()).then(function (r) {
      console.log('[reviews] auto-invite sent ' + r.sent + '/' + r.attempted + (r.failed ? (', ' + r.failed + ' failed') : ''));
    }).catch(function (e) { console.error('[reviews] auto-invite failed: ' + (e && e.message)); });
  } catch (e) { console.error('[reviews] auto-invite tick error: ' + (e && e.message)); }
}
function start() {
  if (_autoTimer) return;
  console.log('[reviews] auto-invite scheduler started (delivered + ' + INVITE_DELAY_DAYS + 'd, daily)');
  setTimeout(_tick, 3 * 60 * 1000); // 3 min after boot, once storage has settled
  _autoTimer = setInterval(_tick, 24 * 60 * 60 * 1000);
}

module.exports = {
  INVITE_DELAY_DAYS: INVITE_DELAY_DAYS,
  CODE_PERCENT: CODE_PERCENT,
  start: start,
  baseUrl: baseUrl,
  orderToken: orderToken,
  orderFromToken: orderFromToken,
  resolveToken: resolveToken,
  eligibleOrders: eligibleOrders,
  productsFromOrder: productsFromOrder,
  catalogueProducts: catalogueProducts,
  renderInviteEmail: renderInviteEmail,
  renderManualInviteEmail: renderManualInviteEmail,
  preview: preview,
  sendOne: sendOne,
  sendAllDue: sendAllDue,
  sendAllNow: sendAllNow,
  sendTest: sendTest,
  sendTestInvite: sendTestInvite,
  createManualInvite: createManualInvite,
  manualFromToken: manualFromToken,
  manualList: manualList,
  deleteManualInvite: deleteManualInvite,
  sendManualInvite: sendManualInvite,
  submit: submit,
  storePhoto: storePhoto,
  listReviews: listReviews,
  setStatus: setStatus,
  deleteReview: deleteReview,
  publicReviews: publicReviews,
  dashboardFeed: dashboardFeed,
  photoFile: photoFile,
  photoContentType: photoContentType,
  configured: mailer.configured,
};
