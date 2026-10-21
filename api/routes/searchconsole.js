/* =====================================================================
   api/routes/searchconsole.js - dashboard-gated endpoint exposing the real
   organic Google search queries from Search Console.

     GET /api/search-console?key=   -> { configured, queries[], totals, range }

   Key-gated with the same dashboard key as /api/sessions. No personal data:
   Search Console returns aggregated search terms, never per-visitor.
   ===================================================================== */
'use strict';

const crypto = require('crypto');
const sc = require('../lib/searchConsole');

function ordersKey() {
  const k = process.env.NOVA_ORDERS_KEY && process.env.NOVA_ORDERS_KEY.trim();
  return k || 'nova-dev-dashboard-key';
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
  route('GET', '/api/search-console', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const force = !!(c.query && (c.query.force === '1' || c.query.force === 'true'));
    const data = await sc.topQueries({ force: force, limit: 50 });
    return c.json(200, data);
  });
  route('OPTIONS', '/api/search-console', 'public', async function (c) { setCors(c); c.res.writeHead(204); c.res.end(); });
};
