/* =====================================================================
   api/lib/starshippit.js — auto-mark NovaPeptides orders Delivered from
   Starshippit tracking, so a delivered order clears off the dashboard board
   with no manual tap.

   How it stays inside a SHARED Starshippit account: it only ever calls
   GET /api/track?tracking_number=<n> for tracking numbers that are already
   stored on Nova's OWN orders. That endpoint returns just that one parcel, so
   the other company's orders are never listed or touched. (The /api/orders
   list endpoint IS account-wide and is deliberately never used here.)

   Read-only against Starshippit. Zero dependencies. Started from api/index.js
   the same way api/lib/purge is, so it cannot be mounted without its executor.
   ===================================================================== */
'use strict';

const https = require('https');
const store = require('./orderStore');
const flow = require('../commerce/flow');

const HOST = 'api.starshipit.com';
const POLL_MS = 30 * 60 * 1000;      // every 30 minutes
const FIRST_RUN_MS = 25 * 1000;      // once, shortly after boot
const DELIVERED = /^\s*delivered\s*$/i;

function creds() {
  const apiKey = String(process.env.NOVA_STARSHIPPIT_API_KEY || '').trim();
  const subKey = String(process.env.NOVA_STARSHIPPIT_SUBSCRIPTION_KEY || '').trim();
  return (apiKey && subKey) ? { apiKey: apiKey, subKey: subKey } : null;
}

/* Track a single parcel by its number. Resolves (never rejects) to a small
   status object, so one bad lookup can never sink the poll. */
function track(number, c) {
  return new Promise(function (resolve) {
    const req = https.request({
      host: HOST,
      path: '/api/track?tracking_number=' + encodeURIComponent(number),
      method: 'GET',
      headers: {
        'StarShipIT-Api-Key': c.apiKey,
        'Ocp-Apim-Subscription-Key': c.subKey,
        'Content-Type': 'application/json',
      },
    }, function (res) {
      let data = '';
      res.on('data', function (d) { data += d; });
      res.on('end', function () {
        try {
          const j = JSON.parse(data);
          const r = (j && j.results) || {};
          resolve({
            ok: res.statusCode === 200 && j && j.success !== false,
            trackingStatus: String(r.tracking_status || '').trim(),
            orderStatus: String(r.order_status || '').trim(),
          });
        } catch (e) { resolve({ ok: false }); }
      });
    });
    req.on('error', function () { resolve({ ok: false }); });
    req.setTimeout(15000, function () { try { req.destroy(); } catch (e) {} resolve({ ok: false }); });
    req.end();
  });
}

function deliveredFrom(status) {
  return DELIVERED.test(status.trackingStatus || '') || DELIVERED.test(status.orderStatus || '');
}

/* One sweep: every Nova order sitting at 'dispatched' with a tracking number is
   checked; a Delivered result advances it to 'delivered' (dropping it off the
   active board). Orders not yet dispatched, already delivered, or without a
   tracking number are skipped, so this self-limits to in-transit Nova parcels. */
async function pollOnce() {
  const c = creds();
  if (!c) return { ran: false, reason: 'not_configured' };
  let rows;
  try { rows = store.listOrders(); } catch (e) { return { ran: false, reason: 'store_error' }; }
  let checked = 0, delivered = 0, errors = 0;
  const marked = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const f = row.flow || {};
    const stage = flow.currentStage(f);
    const number = f.tracking && f.tracking.number;
    if (stage !== 'dispatched' || !number) continue;
    checked++;
    const s = await track(number, c);
    if (!s.ok) { errors++; continue; }
    if (deliveredFrom(s)) {
      try {
        const res = store.setStage(row.order.reference, 'delivered', true);
        if (res && res.ok) {
          delivered++; marked.push(row.order.reference);
          // Thank-you email + auto-archive, same as a manual delivered mark.
          try { await require('./onDelivered').onDelivered(row.order.reference); } catch (e) {}
        }
      } catch (e) { errors++; }
    }
  }
  if (delivered) console.log('[starshippit] auto-delivered ' + delivered + ' order(s): ' + marked.join(', '));
  return { ran: true, checked: checked, delivered: delivered, errors: errors, marked: marked };
}

let _timer = null;
function start() {
  if (_timer) return;
  if (!creds()) { console.log('[starshippit] disabled: NOVA_STARSHIPPIT_API_KEY / NOVA_STARSHIPPIT_SUBSCRIPTION_KEY not set'); return; }
  console.log('[starshippit] auto-delivery poller started (every ' + (POLL_MS / 60000) + ' min)');
  setTimeout(function () {
    pollOnce().then(function (r) {
      if (r.ran) console.log('[starshippit] first poll: checked ' + r.checked + ', delivered ' + r.delivered + ', errors ' + r.errors);
    }).catch(function () {});
  }, FIRST_RUN_MS);
  _timer = setInterval(function () { pollOnce().catch(function () {}); }, POLL_MS);
  if (_timer.unref) _timer.unref();
}

module.exports = { start: start, pollOnce: pollOnce, track: track };
