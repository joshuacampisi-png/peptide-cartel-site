/* =====================================================================
   api/routes/commerce.js: the storefront order endpoints.

   POST /api/order            (public) place an order. Reprices server-side
                              against api/commerce so a total is never trusted
                              from the client, checks live stock, mints an
                              NP- reference, persists (encrypted), returns the
                              reference + total for the confirmation screen.

   The dashboard endpoints are gated by NOVA_ORDERS_KEY (constant-time), NOT by
   the member auth system, because the orders board is a separate operator tool:
   GET    /api/orders?key=    list every order + derived lifecycle for the board
   POST   /api/orders?key=    set a lifecycle stage, or save a tracking number
   DELETE /api/orders?key=    delete an order (duplicate cleanup)

   Payment is bank transfer only, verified by hand before dispatch. There is no
   card processor and no redirect.
   ===================================================================== */
'use strict';

const crypto = require('crypto');
const cfg = require('../commerce/config');
const cat = require('../commerce/catalogue');
const store = require('../lib/orderStore');
const flow = require('../commerce/flow');
const retention = require('../lib/retention');
const reviewCodes = require('../lib/reviewCodes');
const giveaway = require('../lib/giveaway');
const affiliate = require('../lib/affiliateCodes');

/* Constant-time key check for the operator dashboard. */
let _warnedKey = false;
function ordersKey() {
  const k = process.env.NOVA_ORDERS_KEY && process.env.NOVA_ORDERS_KEY.trim();
  if (k) return k;
  if (!_warnedKey) {
    _warnedKey = true;
    console.warn('[commerce] NOVA_ORDERS_KEY is not set. Using a development key. Set it before going live.');
  }
  return 'nova-dev-dashboard-key';
}
function keyOk(c) {
  const provided = String((c.query && c.query.key) || c.req.headers['x-orders-key'] || '');
  const expected = ordersKey();
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  try { return crypto.timingSafeEqual(a, b); } catch (e) { return false; }
}

/* CORS for the operator dashboard, which may be hosted on a different origin
   (e.g. a Vercel web app) than this API. No cookies are used; access is gated by
   the constant-time key, so reflecting any origin is safe. NOVA_DASHBOARD_ORIGIN
   (comma-separated) narrows it when set. Applied on the dashboard endpoints only.
   Set on c.res BEFORE json/fail so success AND error responses carry the header. */
function setCors(c) {
  try {
    const allow = (process.env.NOVA_DASHBOARD_ORIGIN || '').trim();
    const origin = String(c.req.headers['origin'] || '');
    let value = '*';
    if (allow) {
      const list = allow.split(',').map(function (s) { return s.trim(); });
      value = list.indexOf(origin) !== -1 ? origin : list[0];
    }
    c.res.setHeader('Access-Control-Allow-Origin', value);
    c.res.setHeader('Vary', 'Origin');
    c.res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-orders-key');
    c.res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    c.res.setHeader('Access-Control-Max-Age', '86400');
  } catch (e) {}
}

module.exports = function (route) {

  /* -------- POST /api/order : place an order ---------------------------- */
  route('POST', '/api/order', 'public', async function (c) {
    const body = c.body || {};

    // Customer / delivery details (no processor collects these, so we must).
    const cust = body.customer || {};
    const required = ['name', 'email', 'address', 'suburb', 'state', 'postcode'];
    for (const f of required) {
      if (!cust[f] || !String(cust[f]).trim()) {
        return c.fail(400, 'incomplete', 'Please complete all required delivery fields.');
      }
    }
    if (!/.+@.+\..+/.test(String(cust.email))) {
      return c.fail(400, 'bad_email', 'Please enter a valid email address.');
    }

    // Merge duplicate ids, drop junk.
    const rawItems = Array.isArray(body.items) ? body.items : [];
    const merged = new Map();
    for (const item of rawItems) {
      const qty = Math.floor(Number(item && item.quantity) || 0);
      if (!item || !item.id || qty < 1) continue;
      merged.set(item.id, (merged.get(item.id) || 0) + qty);
    }
    const items = [...merged.entries()].map(function (e) { return { id: e[0], quantity: e[1] }; });
    if (!items.length) return c.fail(400, 'empty_cart', 'Your cart is empty.');

    // Validate every line against the catalogue and live stock. Stock is shared
    // across a variant's single + kit ids, so demand is summed per underlying
    // vial (coreId) before the check, so single + kit of one strength cannot
    // together oversell the vial.
    const demandByCore = new Map();
    for (const item of items) {
      const p = cat.resolveVariant(item.id);
      if (!p) return c.fail(400, 'unavailable', 'An item in your cart is no longer available. Please remove it and try again.', { productId: item.id });
      demandByCore.set(p.coreId, (demandByCore.get(p.coreId) || 0) + item.quantity);
    }
    for (const item of items) {
      const p = cat.resolveVariant(item.id);
      const stock = Math.floor(Number(p.stock_quantity) || 0);
      const demand = demandByCore.get(p.coreId) || item.quantity;
      if (stock < 1) return c.fail(400, 'out_of_stock', p.name + (p.strength ? ' ' + p.strength : '') + ' is out of stock.', { productId: item.id });
      if (demand > stock) {
        return c.fail(400, 'low_stock',
          'Only ' + stock + ' unit' + (stock === 1 ? '' : 's') + ' of ' + p.name + (p.strength ? ' ' + p.strength : '') + ' ' + (stock === 1 ? 'is' : 'are') + ' available. Please adjust the quantity.',
          { productId: item.id });
      }
    }

    // Shipping method: validate against known keys; unknown falls back to the
    // default, never to a cheaper/free rate.
    const shippingMethod = cfg.SHIPPING.methods.some(function (m) { return m.key === body.shippingMethod; })
      ? body.shippingMethod : cfg.SHIPPING.defaultMethod;

    // Promo code (server-authoritative: an unknown code simply has no effect).
    // A code is EITHER the static deevip promo (handled inside priceCart) OR a
    // single-use "thank you for your review" code, validated here against the
    // code store and passed in as an override. It is only marked redeemed AFTER
    // the order is safely stored, so a failed save never burns the code.
    const code = String(body.code || '').trim();
    // A single-use code from the code store: a review "thank you" (percent) OR a
    // giveaway prize ($500 fixed credit). Both live in the same store and are
    // redeemed-once below.
    const reviewPromo = reviewCodes.validate(code); // null unless a live store code

    // STICKY AFFILIATE ATTRIBUTION. An affiliate code (DEEVIP, NICKCEO) locks to
    // the customer's email the first time they use it, then applies itself on
    // every later order so the discount comes through automatically and the
    // referrer keeps earning commission. If this order carries no code (and no
    // single-use store code), fall back to whatever affiliate code is stuck to
    // this email. A code the customer DID type always wins for this order; the
    // first-time capture happens after the order is safely stored (below).
    const custEmail = String(cust.email || '').trim();
    let effectiveCode = code;
    if (!code && !reviewPromo) {
      const stuck = affiliate.lookup(custEmail); // canonical lowercase code or null
      if (stuck) effectiveCode = stuck;
    }
    const priced = cfg.priceCart(items, cat.resolveVariant, shippingMethod, effectiveCode, reviewPromo);
    const reference = store.makeReference();
    // Above the free-shipping threshold only free Express is offered, so record
    // Express regardless of what the client sent (shipping is $0 either way).
    const effectiveShipping = priced.freeShipping ? 'express' : shippingMethod;
    const shipConfig = cfg.SHIPPING.methods.find(function (m) { return m.key === effectiveShipping; });

    const order = {
      reference: reference,
      paymentMethod: 'bank',
      lines: priced.lines,
      subtotalCents: priced.subtotalCents,
      discountCents: priced.discountCents,
      discountLabel: priced.discountLabel,
      shippingMethod: effectiveShipping,
      shippingLabel: shipConfig ? shipConfig.label : 'Shipping',
      shippingCents: priced.shippingCents,
      totalCents: priced.totalCents,
      code: priced.code,
      bank: cfg.BANK,
      customer: {
        name: String(cust.name).trim(),
        email: String(cust.email).trim(),
        phone: String(cust.phone || '').trim(),
        address: String(cust.address).trim(),
        suburb: String(cust.suburb).trim(),
        state: String(cust.state).trim(),
        postcode: String(cust.postcode).trim(),
      },
    };

    // Persist BEFORE anything downstream, so the details survive a later failure.
    const stored = await store.saveOrder(order);

    // Lock the affiliate code to this customer's email now the order is safely
    // stored. First-touch: the first affiliate code sticks; a stuck code just
    // refreshes its counters. Never breaks the order (capture swallows errors).
    if (cfg.isAffiliateCode(effectiveCode)) {
      const promo = cfg.resolvePromo(effectiveCode);
      affiliate.capture(custEmail, promo.code, promo.label, reference, stored && stored.placedAt);
    }

    // Email the customer their reference, amount due and bank details right away,
    // so a buyer who leaves to do the transfer and comes back (new tab, phone,
    // homepage) always has the payment info in their inbox. Fire-and-forget: it
    // must never delay or break the order response.
    try { require('../lib/orderEmail').sendOrderConfirmation(order).catch(function () {}); } catch (e) {}

    // Burn a single-use review code now that the order is safely stored. If this
    // fails the order still stands; the code simply stays live (fail-open toward
    // the customer, never double-charging or losing the sale).
    if (reviewPromo && reviewPromo.kind === 'review') {
      try { reviewCodes.redeem(code, reference); } catch (e) {}
    } else if (reviewPromo && reviewPromo.kind === 'giveaway') {
      // Store credit: draw down only the amount actually applied to this order, so
      // the code keeps working on later orders until the $500 balance is spent.
      try { reviewCodes.redeemAmount(code, priced.fixedCreditCents, reference); } catch (e) {}
    }

    // Record the sale in the analytics store (orders + revenue by Brisbane day).
    try { require('../lib/analytics').recordPurchase(priced.totalCents, Date.now(), reference, String((c.body && c.body.vid) || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)); } catch (e) {}

    // Giveaway: this order's entries and the optional display handle chosen at
    // checkout. The buyer owns this order, so the handle needs no proof here.
    // Never breaks the order. Mirrors the server entry rule: 1 per vial, 2 per kit.
    var gwActive = !!(cfg.GIVEAWAY && cfg.GIVEAWAY.active);
    var gwTickets = 0, gwHandle = '', gwHandleError = '';
    if (gwActive) {
      var perVial = Math.max(0, Math.floor(Number(cfg.GIVEAWAY.entriesPerVial) || 1));
      var perKit = Math.max(0, Math.floor(Number(cfg.GIVEAWAY.entriesPerKit) || 2));
      var perTablet = Math.max(0, Math.floor(Number(cfg.GIVEAWAY.entriesPerTablet) || 1));
      var gwEntryCents = 0;
      gwTickets = (priced.lines || []).reduce(function (s, l) {
        var per = l.stackable ? (l.isKit ? perKit : perVial) : (l.cat === 'Oral Tablets' ? perTablet : 0);
        if (per <= 0) return s;
        gwEntryCents += Number(l.lineCents) || 0;
        return s + per * l.quantity;
      }, 0);
      var gwThresh = Math.max(0, Math.round(Number(cfg.GIVEAWAY.bigOrderThresholdCents) || 0));
      var gwMult = Math.max(1, Math.floor(Number(cfg.GIVEAWAY.bigOrderMultiplier) || 1));
      if (gwThresh > 0 && gwEntryCents > gwThresh) gwTickets *= gwMult;
      // Promo codes that add bonus entries (e.g. JOEYVIP = +5): include them in the
      // count shown on the success page. The grant itself happens once paid.
      var gwPromo = cfg.resolvePromo(priced.code);
      if (gwPromo && gwPromo.giveawayBonusTickets) gwTickets += Math.floor(Number(gwPromo.giveawayBonusTickets) || 0);
      if (body.giveawayHandle) {
        try {
          var hr = giveaway.setHandleForOrder(String(cust.email).trim(), String(body.giveawayHandle));
          if (hr && hr.ok) gwHandle = hr.handle; else if (hr && hr.reason) gwHandleError = hr.reason;
        } catch (e) {}
      }
    }

    return c.json(200, {
      reference: reference,
      paymentMethod: 'bank',
      totalCents: priced.totalCents,
      recorded: stored.saved,
      giveaway: gwActive ? { active: true, tickets: gwTickets, handle: gwHandle, handleError: gwHandleError } : { active: false },
    });
  });

  /* -------- GET /api/orders : the operator dashboard feed --------------- */
  route('GET', '/api/orders', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const now = Date.now();
    const rows = store.listOrders();
    const dupes = flow.findDuplicates(rows.map(function (r) { return r.order; }));
    const orders = rows.map(function (r) {
      return {
        order: r.order,
        flow: r.flow,
        stage: flow.currentStage(r.flow),
        exceptions: flow.exceptionsFor(r.order, r.flow, now),
        duplicateOf: dupes[r.order.reference] || null,
      };
    });
    // Small revenue roll-up for the board header (orders PLACED, not paid).
    let revenueCents = 0, open = 0;
    for (const o of orders) {
      revenueCents += Number(o.order.totalCents) || 0;
      if (o.stage !== 'dispatched' && o.stage !== 'delivered') open++;
    }
    return c.json(200, {
      count: orders.length, openCount: open, revenueCents: revenueCents,
      stages: flow.STAGES, orders: orders,
    }, { 'Cache-Control': 'private, no-store' });
  });

  /* -------- POST /api/orders : set a stage or tracking ------------------ */
  route('POST', '/api/orders', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const body = c.body || {};

    // "Sync deliveries now": poll Starshippit and auto-advance any Shipped order
    // whose parcel is now Delivered. No reference needed. Same manual trigger the
    // background poller runs every 30 min.
    if (String(body.action || '') === 'syncDeliveries') {
      let sync;
      try { sync = await require('../lib/starshippit').pollOnce(); }
      catch (e) { return c.fail(500, 'sync_failed', 'Could not reach Starshippit.'); }
      return c.json(200, { ok: true, sync: sync });
    }

    // Rebuild the daily orders + revenue rollup from the live order store, so any
    // ghost revenue from deleted/test orders is wiped from the Today/revenue tiles.
    if (String(body.action || '') === 'recomputeSales') {
      try {
        const out = require('../lib/analytics').recomputeSales(store.listOrders().map(function (r) { return r.order; }));
        return c.json(200, { ok: true, recomputed: out });
      } catch (e) { return c.fail(500, 'recompute_failed', 'Could not recompute sales.'); }
    }

    const ref = String(body.reference || '').trim();
    if (!ref) return c.fail(400, 'no_reference', 'An order reference is required.');

    if (body.tracking) {
      const res = store.setTracking(ref, body.tracking.carrier, body.tracking.number);
      if (!res.ok) return c.fail(404, res.error, 'Order not found.');
      return c.json(200, { ok: true, flow: res.flow });
    }

    // Archive (file away a completed order) or restore it to the active board.
    if (typeof body.archived === 'boolean') {
      const res = store.setArchived(ref, body.archived);
      if (!res.ok) return c.fail(404, res.error, 'Order not found.');
      return c.json(200, { ok: true, flow: res.flow });
    }

    // Free-text dispatch note for the team, saved against the order.
    if (typeof body.note === 'string') {
      const res = store.setNote(ref, body.note);
      if (!res.ok) return c.fail(404, res.error, 'Order not found.');
      return c.json(200, { ok: true, flow: res.flow });
    }

    const stage = String(body.stage || '').trim();
    if (!flow.isSettable(stage)) return c.fail(400, 'bad_stage', 'That stage cannot be set.');
    const on = body.on !== false; // default to turning the stage ON
    // Was this order already payment-verified before this change? Used to fire the
    // "your giveaway tickets are live" email exactly once, on the first time it is
    // marked paid (tickets only count once payment is verified).
    const prev = store.getOrder(ref);
    const prevStage = prev && prev.flow ? flow.currentStage(prev.flow) : null;
    const wasPaid = !!(prev && prev.flow && prevStage !== 'placed');
    const res = store.setStage(ref, stage, on);
    if (!res.ok) return c.fail(404, res.error, 'Order not found.');
    if (on && !wasPaid && flow.currentStage(res.flow) !== 'placed') {
      giveaway.emailTicketsLive(ref).catch(function () {});
      // Promo codes that grant extra giveaway entries (e.g. JOEYVIP = +5): credit
      // them now the order is paid, the same gate as the order's own tickets.
      try {
        const paidOrder = prev && prev.order;
        const promo = paidOrder && paidOrder.code ? cfg.resolvePromo(paidOrder.code) : null;
        const bonus = promo ? Math.floor(Number(promo.giveawayBonusTickets) || 0) : 0;
        const email = paidOrder && paidOrder.customer && paidOrder.customer.email;
        if (bonus > 0 && email) giveaway.grantBonus(email, bonus, (promo.label || 'PROMO') + ' order ' + ref);
      } catch (e) {}
    }
    // Newly delivered: email the customer a thank-you and auto-archive the order,
    // so the board only shows orders not yet delivered. Awaited so the response
    // carries the archived flow and the card drops off the board immediately.
    if (on && prevStage !== 'delivered' && flow.currentStage(res.flow) === 'delivered') {
      try { await require('../lib/onDelivered').onDelivered(ref); } catch (e) {}
      const after = store.getOrder(ref);
      return c.json(200, { ok: true, flow: after && after.flow ? after.flow : res.flow, stage: 'delivered' });
    }
    return c.json(200, { ok: true, flow: res.flow, stage: flow.currentStage(res.flow) });
  });

  /* -------- DELETE /api/orders : remove an order ------------------------ */
  route('DELETE', '/api/orders', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const ref = String((c.body && c.body.reference) || (c.query && c.query.reference) || '').trim();
    if (!ref) return c.fail(400, 'no_reference', 'An order reference is required.');
    const res = store.deleteOrder(ref);
    if (!res.ok) return c.fail(404, res.error || 'not_found', 'Order not found.');
    // Keep the sales rollup honest: a deleted order must not leave ghost revenue
    // in the daily analytics (which the dashboard's Today/revenue tiles read).
    try { require('../lib/analytics').recomputeSales(store.listOrders().map(function (r) { return r.order; })); } catch (e) {}
    return c.json(200, { ok: true });
  });
  /* ===================================================================
     Retention / win-back. Same constant-time dashboard key as the orders
     board. The customer view is DERIVED from the encrypted order store, so
     these touch no database (added to DB_INDEPENDENT in api/index.js).
     =================================================================== */

  /* -------- GET /api/retention : the win-back customer feed ------------- */
  route('GET', '/api/retention', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const list = retention.enrich(Date.now());
    const dueCount = list.filter(function (x) { return x.due; }).length;
    return c.json(200, {
      windowDays: retention.WINDOW_DAYS,
      emailConfigured: retention.configured(),
      count: list.length,
      dueCount: dueCount,
      customers: list,
    }, { 'Cache-Control': 'private, no-store' });
  });

  /* -------- POST /api/retention : preview or send win-back emails -------- */
  route('POST', '/api/retention', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const body = c.body || {};
    const action = String(body.action || '').trim();
    const base = retention.baseUrl();
    if (action === 'preview') {
      const p = retention.preview(String(body.email || ''), base);
      if (!p) return c.fail(404, 'not_found', 'No customer with that email.');
      return c.json(200, { ok: true, subject: p.subject, html: p.html, unsubscribed: p.unsubscribed, due: p.due });
    }
    if (action === 'send') {
      const r = await retention.sendOne(String(body.email || ''), base);
      return c.json(r.ok ? 200 : 400, r);
    }
    if (action === 'sendAll') {
      const r = await retention.sendAllDue(base);
      return c.json(200, r);
    }
    return c.fail(400, 'bad_action', 'Unknown action.');
  });

  /* -------- GET /api/retention/unsub : one-click unsubscribe (no key) ----
     Public and token-gated (the token is an unguessable HMAC of the email in
     the email's own link). Returns a small HTML confirmation page, not JSON. */
  route('GET', '/api/retention/unsub', 'public', async function (c) {
    const ok = retention.unsubscribe(String((c.query && c.query.u) || ''));
    c.res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    c.res.end(retention.unsubPage(ok));
  });

  /* -------- OPTIONS preflight (CORS) for the dashboard endpoints --------- */
  function preflight(c) { setCors(c); c.res.writeHead(204); c.res.end(); }
  route('OPTIONS', '/api/orders', 'public', async function (c) { preflight(c); });
  route('OPTIONS', '/api/order', 'public', async function (c) { preflight(c); });
  route('OPTIONS', '/api/retention', 'public', async function (c) { preflight(c); });
};
