/* =====================================================================
   api/routes/giveaway.js — the community giveaway endpoints.

   Public (no key):
     GET  /api/giveaway          the live board + draw state (handles + counts
                                 only; never an email or the prize coupon).
     POST /api/giveaway/claim    set your display handle, proven by email + an
                                 order reference you placed.

   Operator (NOVA_ORDERS_KEY, the same constant-time key as the orders board):
     POST /api/giveaway/spin     run the verifiable draw, mint the $500 coupon.
     POST /api/giveaway/clear    clear the draw (return the wheel to live mode).
     POST /api/giveaway/grant    add free-route bonus entries for an email.

   Entries are DERIVED from the encrypted order store, so these touch no DB and
   are registered in DB_INDEPENDENT (api/index.js).
   ===================================================================== */
'use strict';

const crypto = require('crypto');
const giveaway = require('../lib/giveaway');

let _warnedKey = false;
function ordersKey() {
  const k = process.env.NOVA_ORDERS_KEY && process.env.NOVA_ORDERS_KEY.trim();
  if (k) return k;
  if (!_warnedKey) { _warnedKey = true; console.warn('[giveaway] NOVA_ORDERS_KEY is not set. Using a development key.'); }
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
    c.res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    c.res.setHeader('Access-Control-Max-Age', '86400');
  } catch (e) {}
}

module.exports = function (route) {

  /* -------- GET /api/giveaway : public board + draw state --------------- */
  route('GET', '/api/giveaway', 'public', async function (c) {
    setCors(c);
    return c.json(200, giveaway.board(), { 'Cache-Control': 'no-store' });
  });

  /* -------- POST /api/giveaway/claim : set a display handle ------------- */
  route('POST', '/api/giveaway/claim', 'public', async function (c) {
    setCors(c);
    const body = c.body || {};
    const res = giveaway.claimHandle(String(body.email || ''), String(body.reference || ''), String(body.handle || ''));
    if (!res.ok) {
      const code = res.error === 'not_verified' ? 403 : 400;
      return c.fail(code, res.error || 'bad_request', res.message || 'Could not set that display name.');
    }
    return c.json(200, { ok: true, handle: res.handle });
  });

  /* -------- POST /api/giveaway/spin : operator runs the draw ------------ */
  route('POST', '/api/giveaway/spin', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const body = c.body || {};
    const res = giveaway.spin({ seed: body.seed, durationMs: body.durationMs });
    if (!res.ok) return c.fail(400, res.error || 'spin_failed', res.error === 'no_entrants' ? 'There are no entries to draw from yet.' : 'Could not run the draw.');
    // Email the winner their code automatically (safe no-op if the mailer is off).
    let mail = { ok: false, error: 'skipped' };
    try { mail = await giveaway.emailWinner(res); } catch (e) { mail = { ok: false, error: e.message }; }
    res.emailSent = !!mail.ok;
    res.emailError = mail.ok ? null : (mail.error || 'send_failed');
    return c.json(200, res, { 'Cache-Control': 'no-store' });
  });

  /* -------- POST /api/giveaway/clear : reset the wheel to live ---------- */
  route('POST', '/api/giveaway/clear', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    return c.json(200, giveaway.clearDraw());
  });

  /* -------- POST /api/giveaway/grant : add free-route bonus entries ----- */
  route('POST', '/api/giveaway/grant', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const body = c.body || {};
    const res = giveaway.grantBonus(String(body.email || ''), body.entries, String(body.reason || ''), String(body.handle || ''));
    if (!res.ok) return c.fail(400, res.error || 'grant_failed', 'Provide an email and a whole number of entries.');
    return c.json(200, res);
  });

  /* -------- OPTIONS preflight ------------------------------------------- */
  function preflight(c) { setCors(c); c.res.writeHead(204); c.res.end(); }
  route('OPTIONS', '/api/giveaway', 'public', async function (c) { preflight(c); });
  route('OPTIONS', '/api/giveaway/claim', 'public', async function (c) { preflight(c); });
  route('OPTIONS', '/api/giveaway/spin', 'public', async function (c) { preflight(c); });
  route('OPTIONS', '/api/giveaway/clear', 'public', async function (c) { preflight(c); });
  route('OPTIONS', '/api/giveaway/grant', 'public', async function (c) { preflight(c); });
};
