/* =====================================================================
   api/routes/presence.js: live presence + storefront analytics endpoints.

   POST /api/session-ping  (public)  heartbeat from a storefront visitor.
   POST /api/track         (public)  a storefront event (search / add-to-cart /
                                      checkout / page view) for the dashboard.
   GET  /api/sessions?key= (key-gated) who is online now + recent visitors +
                                      ranged ecommerce metrics + activity feed.

   Live presence (who is browsing right now) is in-memory and non-persistent.
   The durable, PII-free analytics (daily aggregates + rolling events) live in
   api/lib/analytics.js on the order volume. Neither holds personal data (only a
   random client id, page path, referrer host, search terms). DB-independent, so
   it is exempt from the tracker-database gate in api/index.js.
   ===================================================================== */
'use strict';

const crypto = require('crypto');
const analytics = require('../lib/analytics');

const SESSIONS = new Map(); // vid -> { firstSeen, lastSeen, page, ref, hits }
const ONLINE_MS = 60 * 1000;       // online if seen within the last 60s
const KEEP_MS = 30 * 60 * 1000;    // kept as "recent" for 30 minutes
const MAX_SESSIONS = 5000;         // hard cap so a flood cannot grow memory unbounded

function prune(now) {
  for (const [vid, s] of SESSIONS) { if (now - s.lastSeen > KEEP_MS) SESSIONS.delete(vid); }
  if (SESSIONS.size > MAX_SESSIONS) {
    const sorted = [...SESSIONS.entries()].sort(function (a, b) { return a[1].lastSeen - b[1].lastSeen; });
    const drop = SESSIONS.size - MAX_SESSIONS;
    for (let i = 0; i < drop; i++) SESSIONS.delete(sorted[i][0]);
  }
}

/* Same dashboard key + CORS as the orders endpoints (duplicated deliberately to
   keep this module standalone). */
let _warned = false;
function ordersKey() {
  const k = process.env.NOVA_ORDERS_KEY && process.env.NOVA_ORDERS_KEY.trim();
  if (k) return k;
  if (!_warned) { _warned = true; console.warn('[presence] NOVA_ORDERS_KEY not set; using dev key.'); }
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
    c.res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  } catch (e) {}
}

function cleanVid(v) { return String(v || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64); }
function cleanStr(s, n) { return String(s == null ? '' : s).slice(0, n || 80); }
function cleanInt(n) { const x = Math.floor(Number(n) || 0); return x > 0 && x < 1e9 ? x : 0; }

module.exports = function (route) {
  route('POST', '/api/session-ping', 'public', async function (c) {
    setCors(c);
    const b = c.body || {};
    const vid = cleanVid(b.vid);
    if (!vid) return c.json(200, { ok: true });
    const now = Date.now();
    const page = cleanStr(b.page, 120);
    const prev = SESSIONS.get(vid);
    const pageChanged = !prev || prev.page !== page;
    const s = prev || { firstSeen: now, hits: 0 };
    s.lastSeen = now;
    s.hits = (s.hits || 0) + 1;
    s.page = page;
    s.ref = cleanStr(b.ref, 80);
    // The source the visitor ARRIVED from, pinned by the client at the first
    // page of the session and replayed on every ping. Without it the referrer
    // is self-referential from the second page onward and the bridge cannot
    // be measured at all.
    s.src = cleanStr(b.src, 80) || s.src || '';
    SESSIONS.set(vid, s);
    prune(now);
    analytics.recordVisit(vid, page, now);
    if (s.src) analytics.recordEntry(vid, s.src, now);
    // record a page_view event only when the page actually changes (not on every
    // 20s heartbeat) so the per-session activity feed reads as a clean journey.
    if (pageChanged && page) analytics.recordEvent(vid, 'page_view', { path: page, ref: s.ref }, page, now);
    return c.json(200, { ok: true });
  }, { max: 6000, windowMs: 60000 });
  route('OPTIONS', '/api/session-ping', 'public', async function (c) { setCors(c); c.res.writeHead(204); c.res.end(); });

  // Storefront events: search / search_click / add_to_cart / begin_checkout.
  route('POST', '/api/track', 'public', async function (c) {
    setCors(c);
    const b = c.body || {};
    const vid = cleanVid(b.vid);
    const type = cleanStr(b.type, 24);
    const allowed = { search: 1, search_click: 1, add_to_cart: 1, begin_checkout: 1, open_whatsapp: 1 };
    if (!type || !allowed[type]) return c.json(200, { ok: true });
    const d = b.detail || {};
    const detail = {
      q: cleanStr(d.q, 80), slug: cleanStr(d.slug, 60), id: cleanStr(d.id, 80),
      name: cleanStr(d.name, 80), qty: cleanInt(d.qty), valueCents: cleanInt(d.valueCents),
      items: cleanInt(d.items), results: cleanInt(d.results),
    };
    analytics.recordEvent(vid, type, detail, cleanStr(b.page, 120), Date.now());
    return c.json(200, { ok: true });
  }, { max: 6000, windowMs: 60000 });
  route('OPTIONS', '/api/track', 'public', async function (c) { setCors(c); c.res.writeHead(204); c.res.end(); });

  route('GET', '/api/sessions', 'public', async function (c) {
    setCors(c);
    if (!keyOk(c)) return c.fail(401, 'unauthorized', 'Invalid dashboard key.');
    const now = Date.now();
    prune(now);
    const online = [], recent = [];
    for (const [vid, s] of SESSIONS) {
      const secondsAgo = Math.round((now - s.lastSeen) / 1000);
      const row = {
        vid: vid, page: s.page || '/', ref: s.ref || '', secondsAgo: secondsAgo,
        durationSec: Math.round((s.lastSeen - s.firstSeen) / 1000), hits: s.hits,
      };
      if (now - s.lastSeen <= ONLINE_MS) { row.actions = analytics.eventsForVid(vid, 8); online.push(row); }
      else recent.push(row);
    }
    online.sort(function (a, b) { return a.secondsAgo - b.secondsAgo; });
    recent.sort(function (a, b) { return a.secondsAgo - b.secondsAgo; });
    return c.json(200, {
      onlineCount: online.length, online: online,
      recentCount: recent.length, recent: recent.slice(0, 40),
      ranges: analytics.ranges(now),
      events: analytics.recentEvents(120),
      timezone: 'Australia/Brisbane',
    }, { 'Cache-Control': 'private, no-store' });
  });
  route('OPTIONS', '/api/sessions', 'public', async function (c) { setCors(c); c.res.writeHead(204); c.res.end(); });
};
