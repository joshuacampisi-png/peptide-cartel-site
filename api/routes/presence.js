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

/* Geo: resolve a visitor's state / city / lat-long from their IP so the dashboard
   can plot an Australia map of where organic traffic is coming from. ip-api.com
   free tier (no key, ~45 req/min), cached per IP so a multi-page session and its
   repeat heartbeats cost one lookup. The IP itself is NEVER stored on a session,
   only the resolved city/region/latlng. Private/local IPs are skipped. */
const GEO_CACHE = new Map(); // ip -> { country, region, city, lat, lng, at }
const GEO_TTL = 24 * 60 * 60 * 1000;
function clientIp(c) {
  const xff = String(c.req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || String((c.req.socket && c.req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
}
function lookupGeo(ip) {
  if (!ip || /^(10\.|127\.|0\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|fc|fd)/.test(ip)) return Promise.resolve(null);
  const cached = GEO_CACHE.get(ip);
  if (cached && (Date.now() - cached.at) < GEO_TTL) return Promise.resolve(cached);
  return fetch('http://ip-api.com/json/' + encodeURIComponent(ip) + '?fields=status,country,countryCode,regionName,city,lat,lon', { signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      if (!j || j.status !== 'success') return null;
      const g = { country: j.country, countryCode: j.countryCode, region: j.regionName, city: j.city, lat: j.lat, lng: j.lon, at: Date.now() };
      GEO_CACHE.set(ip, g);
      return g;
    }).catch(function () { return null; });
}
function attachGeo(c, vid) {
  const ip = clientIp(c);
  const s = SESSIONS.get(vid);
  if (!s || s.geo || s._geoPending) return;
  s._geoPending = true;
  lookupGeo(ip).then(function (g) {
    const cur = SESSIONS.get(vid);
    if (cur) { cur._geoPending = false; if (g) cur.geo = { country: g.country, countryCode: g.countryCode, region: g.region, city: g.city, lat: g.lat, lng: g.lng }; }
  });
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
    attachGeo(c, vid); // resolve state/city/latlng once per session (organic map)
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
        geo: s.geo || null,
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
