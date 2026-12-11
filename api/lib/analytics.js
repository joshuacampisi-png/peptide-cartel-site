/* =====================================================================
   api/lib/analytics.js: the storefront analytics store (shared).
   One durable, PII-free record of what happens on the site so the operator
   dashboard can report ecommerce metrics by day on Brisbane time:
     visitors, page views, searches (+ terms), add-to-carts (+ value),
     checkouts started, orders and revenue, plus a rolling event log for the
     per-session activity feed (what pages people visit, what they search).

   Used by the presence route (visits + events + /api/track), the order route
   (recordPurchase), and read back by GET /api/sessions. Stored as a small JSON
   file on the same durable volume as orders. It holds only random client ids
   (no names, emails, addresses). Brisbane is AEST = UTC+10 year round, so a
   Brisbane day is simply the UTC+10 calendar date.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const BRISBANE_OFFSET_MS = 10 * 60 * 60 * 1000;
function brisbaneDay(ms) { return new Date(ms + BRISBANE_OFFSET_MS).toISOString().slice(0, 10); }

/* Hosts that are our own advertorials. An arrival referred by one of these is
   a bridged click from an ad we paid for, as opposed to organic or direct. */
const ADVERTORIAL_HOSTS = ['australianhealthreview.com.au', 'americanhealthtoday.com', 'weekendinsider.com.au', 'australianskinfoundation.com'];
/* Genuine organic search engines and AI assistants. For NovaPeptides these are
   the ONLY way a visitor could arrive without having clicked one of our Meta ads,
   because the store has no other marketing and is not otherwise discoverable.
   Anything NOT in this list (including 'direct', which is what a real ad click
   looks like once a mobile in-app browser strips the referrer and the ad link
   carries no utm, and facebook/instagram referrers, which ARE Meta clicks) is
   therefore landing-page / ad traffic. */
const ORGANIC_HINTS = ['google.', 'bing.', 'duckduckgo', 'yahoo.', 'ecosia', 'yandex', 'baidu', 'chatgpt', 'openai.com', 'perplexity', 'gemini.google', 'bard.google', 'brave.com', 'search.brave', 'startpage', 'qwant'];
function isOrganicSrc(k) { const kk = String(k || '').toLowerCase(); return ORGANIC_HINTS.some(function (h) { return kk.indexOf(h) !== -1; }); }
/* Bucket a raw source token into a named traffic avenue for the breakdown panel.
   Order matters: an advertorial utm (meta:advertorial) is a landing page, not a
   Facebook click, so :advertorial is tested before the facebook/instagram rule. */
// Peptide Cartel runs NO ads: all traffic is organic. Buckets are organic
// channels only (AI assistants, organic search, organic social, direct, other).
// No landing-page / paid-ad avenue, because there is none.
function channelKey(k) {
  const kk = String(k || '').toLowerCase();
  if (kk.indexOf('chatgpt') !== -1 || kk.indexOf('openai') !== -1 || kk.indexOf('perplexity') !== -1 || kk.indexOf('gemini') !== -1 || kk.indexOf('bard') !== -1 || kk.indexOf('copilot') !== -1 || kk.indexOf('claude') !== -1) return 'ai';
  if (kk.indexOf('google') !== -1 || kk.indexOf('bing') !== -1 || kk.indexOf('duckduckgo') !== -1 || kk.indexOf('yahoo') !== -1 || kk.indexOf('ecosia') !== -1 || kk.indexOf('brave') !== -1 || kk.indexOf('startpage') !== -1 || kk.indexOf('qwant') !== -1 || kk.indexOf('yandex') !== -1) return 'search';
  if (kk.indexOf('instagram') !== -1 || kk.indexOf('facebook') !== -1 || kk.indexOf('stagram') !== -1 || kk.indexOf('tiktok') !== -1 || kk.indexOf('reddit') !== -1 || kk.indexOf('youtube') !== -1 || kk.indexOf('fb:') === 0 || kk.indexOf('l.facebook') !== -1 || kk.indexOf('lm.') === 0 || kk.indexOf('t.co') !== -1 || kk.indexOf('twitter') !== -1 || kk.indexOf('x.com') !== -1) return 'social';
  if (kk === 'direct' || kk === '') return 'direct';
  return 'other';
}
const KEEP_DAYS = 60;            // days of aggregates retained
const VID_DAYS = 3;              // days the raw id sets are kept (dedupe across restarts)
const MAX_IDS_PER_DAY = 50000;   // per-day cap so a flood cannot grow the file unbounded
const MAX_MAP = 300;             // cap per-day term/page maps
const EVENTS_MAX = 800;          // rolling recent-events ring

function statsFile() {
  const explicit = process.env.NOVA_ORDERS_DIR && process.env.NOVA_ORDERS_DIR.trim();
  const dataDir = process.env.NOVA_DATA_DIR && process.env.NOVA_DATA_DIR.trim();
  let base;
  if (explicit) base = path.join(explicit, '..', 'stats');   // /data/orders -> /data/stats
  else if (dataDir) base = path.join(dataDir, 'stats');
  else base = path.join(__dirname, '..', '..', '.data', 'stats');
  return path.join(base, 'visits.json');
}
const STATS_FILE = statsFile();

// DAILY: 'YYYY-MM-DD' -> aggregate record. EVENTS: rolling ring (oldest first).
const DAILY = new Map();
const EVENTS = [];

function blankDay(now) {
  return {
    vids: new Set(), pv: new Set(), savedVisitors: 0, savedPageviews: 0,
    searches: 0, atc: 0, atcValue: 0, checkouts: 0, orders: 0, revenue: 0,
    whatsapp: 0,
    searchTerms: {}, pageHits: {}, firstSeen: now, lastSeen: now,
    // Entry source per day. srcs counts VISITORS, not pageviews, because the
    // question is how many people arrived from the advertorial and a single
    // reader browsing nine pages is still one arrival. srcSeen is the dedupe
    // set and is never persisted, same as vids.
    srcs: {}, srcSeen: new Set(),
  };
}
function day(now) {
  const k = brisbaneDay(now);
  let r = DAILY.get(k);
  if (!r) { r = blankDay(now); DAILY.set(k, r); }
  r.lastSeen = now;
  return r;
}
function dayVisitors(r) { return (r.vids && r.vids.size) || r.savedVisitors || 0; }
function dayPageviews(r) { return (r.pv && r.pv.size) || r.savedPageviews || 0; }

function bumpMap(obj, key, n) {
  if (!key) return;
  key = String(key).slice(0, 80);
  obj[key] = (obj[key] || 0) + (n || 1);
  const keys = Object.keys(obj);
  if (keys.length > MAX_MAP) { keys.sort(function (a, b) { return obj[a] - obj[b]; }); delete obj[keys[0]]; }
}
function topOf(obj, limit) {
  return Object.keys(obj)
    .map(function (k) { return { key: k, count: obj[k] }; })
    .sort(function (a, b) { return b.count - a.count; })
    .slice(0, limit || 15);
}

/* ---- writers ---- */
function recordVisit(vid, page, now) {
  const r = day(now);
  if (vid && r.vids.size < MAX_IDS_PER_DAY) r.vids.add(vid);
  const p = page || '/';
  if (r.pv.size < MAX_IDS_PER_DAY) r.pv.add((vid || '') + '|' + p);
  bumpMap(r.pageHits, p);
  scheduleSave();
}
/* The entry source of a session, counted once per visitor per day.

   The store records a referrer on every page view already, but it was thrown
   away in the daily rollup, and counting raw referrers would have been
   useless anyway: once a reader is inside the store, every subsequent hit
   refers itself. The client pins the source at the first page of the session
   and replays it, so this is the source a visitor ARRIVED from, which is the
   only version of the number that answers the question. */
function recordEntry(vid, src, now) {
  if (!vid || !src) return;
  const r = day(now);
  // A record restored from disk, or written by a build that predates this
  // function, carries neither field. Assuming otherwise threw on the first
  // ping after a restart and took the whole session endpoint down with it.
  if (!r.srcs) r.srcs = {};
  if (!(r.srcSeen instanceof Set)) r.srcSeen = new Set(Array.isArray(r.srcSeen) ? r.srcSeen : []);
  const k = String(vid) + '|' + String(src);
  if (r.srcSeen.has(k)) return;
  if (r.srcSeen.size < MAX_IDS_PER_DAY) r.srcSeen.add(k);
  bumpMap(r.srcs, String(src).slice(0, 80));
  scheduleSave();
}
function pushEvent(vid, type, detail, page, now) {
  EVENTS.push({ vid: vid || '', type: type, detail: detail || {}, page: page || '', ts: now });
  while (EVENTS.length > EVENTS_MAX) EVENTS.shift();
}
function recordEvent(vid, type, detail, page, now) {
  const r = day(now);
  detail = detail || {};
  if (type === 'search') { r.searches++; if (detail.q) bumpMap(r.searchTerms, String(detail.q).toLowerCase()); }
  else if (type === 'add_to_cart') { r.atc++; r.atcValue += Math.max(0, Math.round(Number(detail.valueCents) || 0)); }
  else if (type === 'begin_checkout') { r.checkouts++; }
  else if (type === 'open_whatsapp' || type === 'whatsapp') { r.whatsapp = (r.whatsapp || 0) + 1; }
  pushEvent(vid, type, detail, page, now);
  scheduleSave();
}
function recordPurchase(valueCents, now, ref, vid) {
  const r = day(now);
  r.orders++;
  r.revenue += Math.max(0, Math.round(Number(valueCents) || 0));
  pushEvent(vid, 'purchase', { ref: ref || '', valueCents: Math.round(Number(valueCents) || 0) }, '', now);
  scheduleSave();
}

/* Rebuild the orders + revenue figures for every recorded day directly from the
   order store (the source of truth). Deleting an order removes it from the store
   but not from this rollup, so a removed/test order otherwise leaves ghost
   revenue behind; calling this after a deletion (and as a one-off repair) makes
   the daily sales match reality exactly. Only touches orders/revenue and the
   'purchase' events; visitors, searches, sources etc. are untouched. */
function recomputeSales(orders) {
  const byDay = {};
  (orders || []).forEach(function (o) {
    const ms = new Date((o && o.placedAt) || 0).getTime();
    if (!ms) return;
    const k = brisbaneDay(ms);
    if (!byDay[k]) byDay[k] = { orders: 0, revenue: 0 };
    byDay[k].orders += 1;
    byDay[k].revenue += Math.max(0, Math.round(Number(o.totalCents) || 0));
  });
  // Correct every day we already have a record for (these are the ones that can
  // carry ghost revenue), plus any real-order day not yet recorded.
  const allKeys = new Set(DAILY.keys());
  Object.keys(byDay).forEach(function (k) { allKeys.add(k); });
  allKeys.forEach(function (k) {
    let r = DAILY.get(k);
    if (!r) { r = blankDay(Date.now()); DAILY.set(k, r); }
    r.orders = byDay[k] ? byDay[k].orders : 0;
    r.revenue = byDay[k] ? byDay[k].revenue : 0;
  });
  // Drop stale 'purchase' events for orders that no longer exist so the activity
  // feed and any event-derived total also reconcile.
  const liveRefs = new Set((orders || []).map(function (o) { return (o && o.reference) || ''; }));
  for (let i = EVENTS.length - 1; i >= 0; i--) {
    const e = EVENTS[i];
    if (e && e.type === 'purchase' && e.detail && e.detail.ref && !liveRefs.has(e.detail.ref)) EVENTS.splice(i, 1);
  }
  save();
  return { days: Object.keys(byDay).length };
}

/* ---- readers ---- */
function keysForRange(now, backDays, offsetDays) {
  offsetDays = offsetDays || 0;
  const out = [];
  for (let i = offsetDays; i < offsetDays + backDays; i++) out.push(brisbaneDay(now - i * 86400000));
  return out;
}
function aggregate(dayKeys) {
  const acc = { visitors: 0, pageviews: 0, searches: 0, atc: 0, atcValue: 0, checkouts: 0, orders: 0, revenue: 0, whatsapp: 0 };
  const terms = {}, pages = {}, srcs = {};
  dayKeys.forEach(function (k) {
    const r = DAILY.get(k); if (!r) return;
    acc.visitors += dayVisitors(r);
    acc.pageviews += dayPageviews(r);
    acc.searches += r.searches || 0;
    acc.atc += r.atc || 0;
    acc.atcValue += r.atcValue || 0;
    acc.checkouts += r.checkouts || 0;
    acc.orders += r.orders || 0;
    acc.revenue += r.revenue || 0;
    acc.whatsapp += r.whatsapp || 0;
    Object.keys(r.searchTerms || {}).forEach(function (t) { terms[t] = (terms[t] || 0) + r.searchTerms[t]; });
    Object.keys(r.pageHits || {}).forEach(function (p) { pages[p] = (pages[p] || 0) + r.pageHits[p]; });
    Object.keys(r.srcs || {}).forEach(function (q) { srcs[q] = (srcs[q] || 0) + r.srcs[q]; });
  });
  // Unique visitors across the window, split into new vs returning. A visitor id
  // seen on ANY day before this window is "returning"; otherwise new to the site
  // here. acc.visitors stays the summed per-day figure ("Visits"); uniqueVisitors
  // is the deduped headcount ("Website visitors"). Best-effort on the days whose
  // vid sets we still retain, which covers today/yesterday/7d cleanly.
  const inRange = new Set();
  dayKeys.forEach(function (k) { const r = DAILY.get(k); if (r && r.vids) r.vids.forEach(function (v) { inRange.add(v); }); });
  const earliest = dayKeys.reduce(function (m, k) { return (m === null || k < m) ? k : m; }, null);
  const before = new Set();
  if (earliest) { for (const [k, r] of DAILY) { if (k < earliest && r.vids) r.vids.forEach(function (v) { before.add(v); }); } }
  let nv = 0, ret = 0;
  inRange.forEach(function (v) { if (before.has(v)) ret++; else nv++; });
  acc.uniqueVisitors = inRange.size;
  acc.newVisitors = nv;
  acc.returning = ret;
  acc.topSources = topOf(srcs, 15).map(function (x) { return { source: x.key, count: x.count }; });
  // Visits that came from one of our landing pages. Meta ads are Nova's only
  // inbound channel, so every arrival that is not a genuine organic search / AI
  // referral is landing-page (ad) traffic. This deliberately counts 'direct'
  // (a real ad click looks direct once a mobile in-app browser strips the
  // referrer and the ad link carries no utm), facebook/instagram referrers (Meta
  // clicks), our advertorial hosts, :advertorial utm tags and the bridge-page
  // fallback. Only search engines / AI assistants are excluded, because they are
  // the sole way to reach a store that has no other marketing.
  acc.advertorialArrivals = Object.keys(srcs).reduce(function (n, k) {
    return isOrganicSrc(k) ? n : n + srcs[k];
  }, 0);
  // Kept split out so the dashboard can still show a genuinely-organic figure.
  acc.organicArrivals = Object.keys(srcs).reduce(function (n, k) {
    return isOrganicSrc(k) ? n + srcs[k] : n;
  }, 0);
  // Named traffic-avenue breakdown for the "where sessions come from" panel.
  var ch = { direct: 0, search: 0, ai: 0, social: 0, other: 0 };
  Object.keys(srcs).forEach(function (k) { ch[channelKey(k)] += srcs[k]; });
  acc.channels = ch;
  acc.topSearches = topOf(terms, 15).map(function (x) { return { term: x.key, count: x.count }; });
  acc.topPages = topOf(pages, 15).map(function (x) { return { path: x.key, count: x.count }; });
  return acc;
}
function ranges(now) {
  // Brisbane is UTC+10 year round (no DST), so the fraction of the current day
  // elapsed lets the dashboard cut "yesterday" to the same point when it shows a
  // delta against today, instead of comparing three hours to a whole day.
  const briSecOfDay = ((Math.floor(now / 1000) + 10 * 3600) % 86400 + 86400) % 86400;
  return {
    today: aggregate(keysForRange(now, 1, 0)),
    yesterday: aggregate(keysForRange(now, 1, 1)),
    d7: aggregate(keysForRange(now, 7, 0)),
    d14: aggregate(keysForRange(now, 14, 0)),
    d30: aggregate(keysForRange(now, 30, 0)),
    // Previous equivalent window for each range, so the dashboard can show a
    // like-for-like delta chip on every tile.
    prev: {
      today: aggregate(keysForRange(now, 1, 1)),
      yesterday: aggregate(keysForRange(now, 1, 2)),
      d7: aggregate(keysForRange(now, 7, 7)),
      d14: aggregate(keysForRange(now, 14, 14)),
      d30: aggregate(keysForRange(now, 30, 30)),
    },
    dayElapsedFrac: briSecOfDay / 86400,
    timezone: 'Australia/Brisbane',
    todayKey: brisbaneDay(now),
  };
}
function recentEvents(limit) {
  return EVENTS.slice(-(limit || 200)).reverse();
}
function eventsForVid(vid, limit) {
  const out = [];
  for (let i = EVENTS.length - 1; i >= 0 && out.length < (limit || 12); i--) { if (EVENTS[i].vid === vid) out.push(EVENTS[i]); }
  return out;
}

/* ---- persistence ---- */
let _saveTimer = null, _dirty = false;
function scheduleSave() {
  _dirty = true;
  if (_saveTimer) return;
  _saveTimer = setTimeout(function () { _saveTimer = null; if (_dirty) save(); }, 4000);
  if (_saveTimer && _saveTimer.unref) _saveTimer.unref();
}
function save() {
  _dirty = false;
  try {
    const keys = [...DAILY.keys()].sort();
    while (keys.length > KEEP_DAYS) { DAILY.delete(keys.shift()); }
    const vidCutoff = brisbaneDay(Date.now() - VID_DAYS * 86400000);
    const out = { days: {}, events: EVENTS.slice(-EVENTS_MAX) };
    for (const [k, r] of DAILY) {
      const row = {
        visitors: dayVisitors(r), pageviews: dayPageviews(r),
        searches: r.searches || 0, atc: r.atc || 0, atcValue: r.atcValue || 0,
        checkouts: r.checkouts || 0, orders: r.orders || 0, revenue: r.revenue || 0,
        whatsapp: r.whatsapp || 0,
        searchTerms: r.searchTerms || {}, pageHits: r.pageHits || {},
        srcs: r.srcs || {},
        firstSeen: r.firstSeen || null, lastSeen: r.lastSeen || null,
      };
      if (k >= vidCutoff) {
        row.vids = [...r.vids].slice(0, MAX_IDS_PER_DAY);
        row.pv = [...r.pv].slice(0, MAX_IDS_PER_DAY);
        // srcSeen is the per-visitor dedupe for entry sources. It has to survive
        // a restart or every visitor still on site gets counted a second time.
        if (r.srcSeen instanceof Set) row.srcSeen = [...r.srcSeen].slice(0, MAX_IDS_PER_DAY);
      }
      out.days[k] = row;
    }
    fs.mkdirSync(path.dirname(STATS_FILE), { recursive: true });
    const tmp = STATS_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out));
    fs.renameSync(tmp, STATS_FILE);
  } catch (e) { /* disk issue: keep counting in memory */ }
}
function load() {
  try {
    const j = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
    const days = (j && j.days) || {};
    Object.keys(days).forEach(function (k) {
      const d = days[k] || {};
      DAILY.set(k, {
        vids: new Set(Array.isArray(d.vids) ? d.vids : []),
        pv: new Set(Array.isArray(d.pv) ? d.pv : []),
        savedVisitors: typeof d.visitors === 'number' ? d.visitors : (Array.isArray(d.vids) ? d.vids.length : 0),
        savedPageviews: typeof d.pageviews === 'number' ? d.pageviews : 0,
        searches: d.searches || 0, atc: d.atc || 0, atcValue: d.atcValue || 0,
        checkouts: d.checkouts || 0, orders: d.orders || 0, revenue: d.revenue || 0,
        whatsapp: d.whatsapp || 0,
        searchTerms: d.searchTerms || {}, pageHits: d.pageHits || {},
        srcs: d.srcs || {},
        srcSeen: new Set(Array.isArray(d.srcSeen) ? d.srcSeen : []),
        firstSeen: d.firstSeen || null, lastSeen: d.lastSeen || null,
      });
    });
    if (Array.isArray(j && j.events)) { j.events.slice(-EVENTS_MAX).forEach(function (e) { EVENTS.push(e); }); }
  } catch (e) { /* first run: no file yet */ }
}
load();

module.exports = {
  brisbaneDay: brisbaneDay,
  recordVisit: recordVisit,
  recordEvent: recordEvent,
  recordEntry: recordEntry,
  recordPurchase: recordPurchase,
  recomputeSales: recomputeSales,
  ranges: ranges,
  recentEvents: recentEvents,
  eventsForVid: eventsForVid,
};
