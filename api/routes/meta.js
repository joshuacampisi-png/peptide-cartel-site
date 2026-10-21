/* =====================================================================
   api/routes/meta.js: Meta ad reporting for the dashboard.

   GET /api/meta?key=   (key-gated) spend, impressions, reach, clicks, CTR,
                        landing page views and purchases for the configured
                        ad account, on Brisbane days, plus a campaign
                        breakdown. Add &force=1 to bypass the 5 minute cache.

   The access token stays on the server. The dashboard only ever sees the
   numbers, never the token. DB-independent, like the other dashboard routes,
   so a tracker database outage never blanks the ad reporting.
   ===================================================================== */
'use strict';

const crypto = require('crypto');
const metaAds = require('../lib/metaAds');

let _warned = false;
function ordersKey() {
  const k = process.env.NOVA_ORDERS_KEY && process.env.NOVA_ORDERS_KEY.trim();
  if (k) return k;
  if (!_warned) { _warned = true; console.warn('[meta] NOVA_ORDERS_KEY not set; using dev key.'); }
  return 'nova-dev-dashboard-key';
}
function keyOk(c) {
  const provided = String((c.query && c.query.key) || c.req.headers['x-orders-key'] || '');
  const a = Buffer.from(provided), b = Buffer.from(ordersKey());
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
    c.res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  } catch (e) {}
}

module.exports = function (route) {
  route('GET', '/api/meta', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const force = String((c.query && c.query.force) || '') === '1';
    const payload = await metaAds.report({ force: force });
    return c.json(200, payload, { 'Cache-Control': 'private, no-store' });
  }, { max: 120, windowMs: 60000 });

  route('OPTIONS', '/api/meta', 'public', async function (c) { setCors(c); c.res.writeHead(204); c.res.end(); });
};
