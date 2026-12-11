/* =====================================================================
   api/routes/reviews.js - verified-customer review endpoints.

   PUBLIC (same origin as the storefront):
     GET  /api/reviews/public?slug=  approved reviews + aggregate, for the widget
     GET  /api/review?t=<token>      the review FORM page (HTML), token-gated
     POST /api/review                submit a review (token in body) -> issues code
     GET  /api/review/photo?id=      serve a review photo
     POST /api/promo/validate        validate a code (deevip OR review) for the cart

   OPERATOR (key-gated with NOVA_ORDERS_KEY, CORS for the Vercel dashboard):
     GET  /api/reviews?key=          moderation feed + invite status + code stats
     POST /api/reviews?key=          preview | send | sendAll | approve | reject | delete
   ===================================================================== */
'use strict';

const crypto = require('crypto');
const reviews = require('../lib/reviews');
const reviewCodes = require('../lib/reviewCodes');
const cfg = require('../commerce/config');
const affiliate = require('../lib/affiliateCodes');

/* ---- operator key + CORS (mirrors routes/commerce.js) ------------------ */
function ordersKey() {
  const k = process.env.NOVA_ORDERS_KEY && process.env.NOVA_ORDERS_KEY.trim();
  return k || 'nova-dev-dashboard-key';
}
function keyOk(c) {
  const provided = String((c.query && c.query.key) || c.req.headers['x-orders-key'] || '');
  const expected = ordersKey();
  const a = Buffer.from(provided), b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  try { return crypto.timingSafeEqual(a, b); } catch (e) { return false; }
}
function setCors(c) {
  try {
    const allow = (process.env.NOVA_DASHBOARD_ORIGIN || '').trim();
    const origin = String(c.req.headers['origin'] || '');
    let value = '*';
    if (allow) { const list = allow.split(',').map(function (s) { return s.trim(); }); value = list.indexOf(origin) !== -1 ? origin : list[0]; }
    c.res.setHeader('Access-Control-Allow-Origin', value);
    c.res.setHeader('Vary', 'Origin');
    c.res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-orders-key');
    c.res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    c.res.setHeader('Access-Control-Max-Age', '86400');
  } catch (e) {}
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch];
  });
}
function htmlPage(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

/* ---- the review form page --------------------------------------------- */
function shellPage(bodyHtml) {
  return '<!doctype html><html lang="en-AU"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex,nofollow">' +
    '<title>Leave a review · NovaPeptides</title>' +
    '<style>' +
    ':root{--ink:#12241c;--navy:#0c3b28;--green:#157a42;--line:#e4eae7;--muted:#7a8a80}' +
    '*{box-sizing:border-box}body{margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:var(--ink)}' +
    '.wrap{max-width:520px;margin:0 auto;padding:22px 14px 60px}' +
    '.card{background:#fff;border:1px solid var(--line);border-radius:18px;overflow:hidden;box-shadow:0 10px 30px rgba(12,59,40,.08)}' +
    '.top{background:var(--navy);padding:18px 22px;color:#fff;font-weight:800;font-size:19px}' +
    '.pad{padding:22px}' +
    'h1{font-size:21px;margin:0 0 6px;color:var(--navy)}.sub{color:var(--muted);font-size:14px;margin:0 0 18px;line-height:1.5}' +
    'label{display:block;font-weight:700;font-size:13px;margin:16px 0 7px;color:var(--navy)}' +
    '.stars{display:inline-flex;flex-direction:row-reverse;justify-content:flex-end}' +
    '.stars input{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}' +
    '.stars label{font-size:44px;line-height:1;color:#d7ddd9;cursor:pointer;padding:6px 6px;transition:color .1s,transform .1s;-webkit-tap-highlight-color:transparent;touch-action:manipulation;-webkit-user-select:none;user-select:none}' +
    '.stars label:active{transform:scale(1.2)}' +
    '.stars input:checked ~ label,.stars label:hover,.stars label:hover ~ label{color:#f5a623}' +
    'select,input[type=text],textarea{width:100%;border:1.5px solid var(--line);border-radius:11px;padding:12px 13px;font-size:15px;font-family:inherit;color:var(--ink);background:#fff}' +
    'textarea{min-height:110px;resize:vertical}' +
    '.row{display:flex;align-items:center;gap:9px;margin-top:12px}.row input{width:auto}' +
    '.photo{margin-top:8px}.photo img{max-width:120px;border-radius:12px;border:1px solid var(--line);display:block;margin-top:8px}' +
    '.btn{width:100%;margin-top:22px;background:var(--green);color:#fff;border:0;border-radius:12px;padding:15px;font-size:16px;font-weight:800;cursor:pointer}' +
    '.btn:disabled{opacity:.55;cursor:default}' +
    '.err{color:#b0261a;font-size:13px;margin-top:10px;display:none}' +
    '.fine{color:var(--muted);font-size:11.5px;line-height:1.5;margin-top:16px}' +
    '.done{text-align:center;padding:8px 0}.code{font-family:ui-monospace,Menlo,monospace;font-size:26px;font-weight:800;letter-spacing:1px;color:var(--navy);background:#eef7f1;border:1px dashed #9ecdb2;border-radius:12px;padding:14px;margin:14px 0}' +
    '.cta{display:inline-block;margin-top:8px;background:var(--green);color:#fff;text-decoration:none;font-weight:800;padding:13px 26px;border-radius:11px}' +
    '#photoBarFill{height:100%;width:40%;background:var(--green);border-radius:99px;animation:rvbar 1.1s ease-in-out infinite}' +
    '@keyframes rvbar{0%{margin-left:-40%}100%{margin-left:100%}}' +
    '</style></head><body><div class="wrap"><div class="card">' + bodyHtml + '</div>' +
    '<p class="fine" style="text-align:center">NovaPeptides, Australia · Products supplied for laboratory research use only.</p>' +
    '</div></body></html>';
}

function formPage(products, token, base, percent) {
  products = products || [];
  const opts = products.map(function (p) { return '<option value="' + esc(p.slug) + '">' + esc(p.name) + '</option>'; }).join('') +
    '<option value="store">My overall NovaPeptides experience</option>';
  // NATIVE form POST (no JavaScript needed to submit) for maximum reliability on
  // every phone browser and in-app webview. JS only enhances the photo.
  const body =
    '<div class="top">NovaPeptides</div><div class="pad">' +
    '<h1>Leave a review</h1>' +
    '<p class="sub">Thanks for your order. Your honest review helps other researchers, and you will get <strong>' + percent + '% off your next order</strong> the moment you submit. Positive or not, your call.</p>' +
    '<form id="rvForm" method="POST" action="/api/review" enctype="application/x-www-form-urlencoded">' +
    '<input type="hidden" name="token" value="' + esc(token) + '">' +
    '<input type="hidden" name="photo" id="photoField">' +
    '<label>Your rating</label>' +
    '<div class="stars" id="stars" role="radiogroup" aria-label="Your rating">' +
      [5, 4, 3, 2, 1].map(function (n) { return '<input type="radio" name="rating" id="rvstar' + n + '" value="' + n + '"><label for="rvstar' + n + '" aria-label="' + n + ' star">★</label>'; }).join('') +
    '</div>' +
    '<label for="prod">What are you reviewing?</label>' +
    '<select id="prod" name="productSlug">' + opts + '</select>' +
    '<label for="title">Headline (optional)</label>' +
    '<input type="text" id="title" name="title" maxlength="140" placeholder="Sum it up in a few words">' +
    '<label for="body">Your review</label>' +
    '<textarea id="body" name="body" maxlength="4000" placeholder="Tell other researchers what you thought. Delivery, packaging, quality, service, whatever matters to you."></textarea>' +
    '<label for="photo">Add a photo (optional)</label>' +
    // form="__nophoto" (no such form exists) disassociates the file picker from
    // the review form, so its presence can NEVER switch the submit to multipart.
    // JS reads it and copies the compressed image into the hidden #photoField,
    // which IS part of the form and rides along as normal urlencoded text.
    '<input type="file" id="photo" form="__nophoto" accept="image/*" class="photo">' +
    '<div id="photoStatus" style="font-size:12.5px;margin-top:8px;min-height:16px;font-weight:600"></div>' +
    '<div id="photoBar" style="display:none;height:6px;border-radius:99px;background:#e7edea;overflow:hidden;margin-top:6px"><div id="photoBarFill"></div></div>' +
    '<div class="photo" id="preview"></div>' +
    '<label for="name">Show your name?</label>' +
    '<input type="text" id="name" name="displayName" maxlength="40" placeholder="First name (leave blank to stay anonymous)">' +
    '<div class="row"><input type="checkbox" id="anon" name="anonymous" value="on"><label for="anon" style="margin:0;font-weight:600">Post anonymously</label></div>' +
    '<button type="submit" class="btn" id="submit">Submit review &amp; get ' + percent + '% off</button>' +
    '<p class="fine">Reviews are from verified customers and are published after a quick check. A discount was offered for leaving this review.</p>' +
    '</form></div>' +
    // External (not inline) because /api/* is served under a strict CSP that blocks
    // inline scripts. Same-origin 'self' allows this file. Bump ?v= when it changes.
    '<script src="/np-assets/review-form.js?v=4"></script>';
  return shellPage(body);
}

// Result page shown after a NATIVE form submit (the browser navigates here).
function formResultPage(ok, result, token) {
  if (ok) {
    return shellPage('<div class="top">NovaPeptides</div><div class="pad done">' +
      '<h1>Thank you! 🙏</h1>' +
      '<p class="sub">Your review has been received. Here is your ' + result.percent + '% off code for your next order:</p>' +
      '<div class="code">' + esc(result.code) + '</div>' +
      '<p class="sub">Enter it at checkout. It is yours to use once.</p>' +
      '<a class="cta" href="/shop-peptides.html">Shop the range</a></div>');
  }
  var map = { already_reviewed: 'You have already left a review for this order. Thank you!', bad_token: 'This review link is not valid or has expired.', bad_photo: 'That image could not be read. Try a JPG or PNG, or submit without a photo.', empty: 'Please add a star rating, then submit again.', bad_rating: 'Please tap a star rating, then submit again.' };
  var terminal = result.error === 'bad_token' || result.error === 'already_reviewed';
  var back = terminal
    ? '<a class="cta" href="/shop-peptides.html">Shop the range</a>'
    : '<a class="cta" href="/api/review?t=' + esc(token) + '">Go back</a>';
  return shellPage('<div class="top">NovaPeptides</div><div class="pad">' +
    '<h1>Almost there</h1>' +
    '<p class="sub">' + esc(map[result.error] || 'Something went wrong. Please go back and try again.') + '</p>' + back + '</div>');
}

// The review-form photo script lives in np-assets/review-form.js (loaded as an
// EXTERNAL file because /api/* is served under a strict CSP that blocks inline
// scripts). formPage references it via <script src=...>.


module.exports = function (route) {

  /* -------- GET /api/reviews/public : approved reviews for the widget ---- */
  route('GET', '/api/reviews/public', 'public', async function (c) {
    const slug = String((c.query && c.query.slug) || '').trim() || null;
    const data = reviews.publicReviews({ slug: slug, base: reviews.baseUrl() });
    return c.json(200, data, { 'Cache-Control': 'public, max-age=20' });
  });

  /* -------- GET /api/review : the token-gated review form ---------------- */
  route('GET', '/api/review', 'public', async function (c) {
    const token = String((c.query && c.query.t) || '').trim();
    // resolveToken handles BOTH order-based and manual (dashboard-created) links.
    const ctx = reviews.resolveToken(token);
    if (!ctx) {
      return htmlPage(c.res, 200, shellPage('<div class="top">NovaPeptides</div><div class="pad"><h1>Link not valid</h1><p class="sub">This review link is not valid or has expired. If you believe this is a mistake, reply to your review email and we will help.</p></div>'));
    }
    // Already reviewed? Tell them warmly instead of showing the form again.
    if (ctx.reviewed) {
      return htmlPage(c.res, 200, shellPage('<div class="top">NovaPeptides</div><div class="pad"><h1>Already reviewed</h1><p class="sub">You have already left a review for this order. Thank you so much!</p><a class="cta" href="/shop-peptides.html">Shop the range</a></div>'));
    }
    return htmlPage(c.res, 200, formPage(ctx.products, token, reviews.baseUrl(), reviews.CODE_PERCENT));
  });

  /* -------- POST /api/review : submit ----------------------------------- */
  route('POST', '/api/review', 'public', async function (c) {
    const b = c.body || {};
    const isForm = String(c.req.headers['content-type'] || '').indexOf('application/x-www-form-urlencoded') !== -1;
    const res = reviews.submit({
      token: b.token, rating: b.rating, title: b.title, body: b.body,
      photo: b.photo, productSlug: b.productSlug, displayName: b.displayName, anonymous: b.anonymous,
    });
    // Native form submit -> the browser navigates here, so return a full HTML
    // result page (success shows the code; error offers a way back).
    if (isForm) {
      return htmlPage(c.res, 200, formResultPage(res.ok, res, String(b.token || '').trim()));
    }
    // AJAX/JSON callers still get JSON.
    if (!res.ok) return c.fail(400, res.error || 'failed', 'Could not save your review.');
    return c.json(200, { ok: true, code: res.code, percent: res.percent });
  });

  /* -------- POST /api/review/photo : upload a photo BEFORE submit -------- */
  // Keeps the review form POST tiny (it carries only the returned id), so a big
  // photo can never drop the connection on a mobile browser. Token-gated.
  route('POST', '/api/review/photo', 'public', async function (c) {
    const b = c.body || {};
    const res = reviews.storePhoto(b.token, b.photo);
    if (!res.ok) return c.fail(400, res.error || 'failed', 'Could not save the photo.');
    return c.json(200, { ok: true, id: res.id });
  });

  /* -------- GET /api/review/photo : serve a review image ---------------- */
  route('GET', '/api/review/photo', 'public', async function (c) {
    const id = String((c.query && c.query.id) || '');
    const p = reviews.photoFile(id);
    if (!p) { c.res.writeHead(404); return c.res.end(); }
    const fs = require('fs');
    try {
      const buf = fs.readFileSync(p);
      c.res.writeHead(200, { 'Content-Type': reviews.photoContentType(id), 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Length': buf.length });
      c.res.end(buf);
    } catch (e) { c.res.writeHead(404); c.res.end(); }
  });

  /* -------- POST /api/promo/validate : cart-side code check -------------- */
  route('POST', '/api/promo/validate', 'public', async function (c) {
    const code = String((c.body && c.body.code) || '').trim();
    if (!code) return c.json(200, { valid: false });
    var promo = cfg.resolvePromo(code);
    if (promo) {
      return c.json(200, { valid: true, code: promo.code, label: promo.label, extraStackPercent: promo.extraStackPercent || 0, wholeCart: !!promo.wholeCart, freeShipping: !!promo.freeShipping, freeBacWater: !!promo.freeBacWater, giveawayBonusTickets: promo.giveawayBonusTickets || 0, kind: 'promo' });
    }
    const rc = reviewCodes.validate(code);
    if (rc) return c.json(200, {
      valid: true, label: rc.label,
      extraStackPercent: rc.extraStackPercent || 0,
      fixedCents: rc.fixedCents || 0,
      wholeCart: !!rc.wholeCart,
      freeShipping: !!rc.freeShipping,
      kind: rc.kind || 'review',
    });
    return c.json(200, { valid: false });
  });

  /* -------- POST /api/affiliate/lookup : returning-customer sticky code ---
     Checkout calls this once the customer's email is entered: if an affiliate
     code (DEEVIP, NICKCEO) is locked to that email, we hand it back so the cart
     auto-applies the discount they already earned, before they submit. The
     server reprices and re-stamps authoritatively at /api/order regardless, so
     this is a display convenience, not where the discount is enforced. */
  route('POST', '/api/affiliate/lookup', 'public', async function (c) {
    setCors(c);
    const email = String((c.body && c.body.email) || '').trim();
    if (!/.+@.+\..+/.test(email)) return c.json(200, { code: null });
    const stuck = affiliate.lookup(email); // canonical lowercase code or null
    if (!stuck) return c.json(200, { code: null });
    const promo = cfg.resolvePromo(stuck);
    if (!promo) return c.json(200, { code: null });
    return c.json(200, { code: promo.code, label: promo.label, extraStackPercent: promo.extraStackPercent || 0, freeShipping: !!promo.freeShipping, freeBacWater: !!promo.freeBacWater }, { 'Cache-Control': 'private, no-store' });
  });

  /* -------- GET /api/reviews : operator moderation feed ------------------ */
  route('GET', '/api/reviews', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    return c.json(200, reviews.dashboardFeed(Date.now()), { 'Cache-Control': 'private, no-store' });
  });

  /* -------- POST /api/reviews : operator actions ------------------------- */
  route('POST', '/api/reviews', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const b = c.body || {};
    const action = String(b.action || '').trim();
    const base = reviews.baseUrl();
    if (action === 'preview') {
      const p = reviews.preview(String(b.reference || ''), base);
      if (!p) return c.fail(404, 'not_found', 'No eligible order with that reference.');
      return c.json(200, { ok: true, subject: p.subject, html: p.html, due: p.due, invitedAt: p.invitedAt, reviewedAt: p.reviewedAt });
    }
    if (action === 'testEmail') {
      const to = String(b.to || '').trim();
      if (!/.+@.+\..+/.test(to)) return c.fail(400, 'bad_email', 'Provide a valid email address.');
      return c.json(200, await reviews.sendTest(to));
    }
    if (action === 'testInvite') {
      const to = String(b.to || '').trim();
      if (!/.+@.+\..+/.test(to)) return c.fail(400, 'bad_email', 'Provide a valid email address.');
      return c.json(200, await reviews.sendTestInvite(to, base));
    }
    // Manual review request: operator enters email + name + product, we mint a
    // review link, email it (if the mailer can deliver), and always return the
    // form link so the operator can copy/send it themselves too.
    if (action === 'requestReview') {
      const to = String(b.to || b.email || '').trim();
      if (!/.+@.+\..+/.test(to)) return c.fail(400, 'bad_email', 'Provide a valid email address.');
      const r = await reviews.sendManualInvite({ email: to, name: b.name, productSlug: b.productSlug, subject: b.subject }, base);
      return c.json(r.ok ? 200 : 400, r);
    }
    // Delete a manual review-request link (declutter / kill a stale link).
    if (action === 'deleteRequest') {
      const r = reviews.deleteManualInvite(String(b.id || b.token || ''));
      return c.json(r.ok ? 200 : 400, r);
    }
    if (action === 'send') { return c.json(200, await reviews.sendOne(String(b.reference || ''), base)); }
    if (action === 'sendAll') { return c.json(200, await reviews.sendAllDue(base)); }
    if (action === 'sendAllNow') { return c.json(200, await reviews.sendAllNow(base)); }
    if (action === 'approve') { const r = reviews.setStatus(String(b.id || ''), 'approved'); return c.json(r.ok ? 200 : 400, r); }
    if (action === 'reject') { const r = reviews.setStatus(String(b.id || ''), 'rejected'); return c.json(r.ok ? 200 : 400, r); }
    if (action === 'unpublish') { const r = reviews.setStatus(String(b.id || ''), 'pending'); return c.json(r.ok ? 200 : 400, r); }
    if (action === 'delete') { const r = reviews.deleteReview(String(b.id || '')); return c.json(r.ok ? 200 : 400, r); }
    return c.fail(400, 'bad_action', 'Unknown action.');
  });

  /* -------- OPTIONS preflight for the key-gated endpoints ---------------- */
  function preflight(c) { setCors(c); c.res.writeHead(204); c.res.end(); }
  route('OPTIONS', '/api/reviews', 'public', async function (c) { preflight(c); });
  route('OPTIONS', '/api/review', 'public', async function (c) { preflight(c); });
  route('OPTIONS', '/api/promo/validate', 'public', async function (c) { preflight(c); });
  route('OPTIONS', '/api/affiliate/lookup', 'public', async function (c) { preflight(c); });
};
