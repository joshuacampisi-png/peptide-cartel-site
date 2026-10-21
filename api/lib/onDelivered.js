/* =====================================================================
   api/lib/onDelivered.js — what happens the moment an order is delivered.

   Called from BOTH delivery paths so they behave identically:
     - manual:  the dashboard marks an order delivered (POST /api/orders)
     - auto:    the Starshippit poller advances a parcel to delivered

   On the FIRST time an order reaches delivered it:
     1. emails the customer a thank-you / delivery confirmation, and
     2. archives the order so it drops off the active board (only undelivered
        orders stay visible).

   Idempotent: an already-archived order is treated as already processed, so a
   re-poll or a double click never sends a second email. Never throws into the
   caller (checkout/poller paths must not break on an email failure).
   ===================================================================== */
'use strict';

const store = require('./orderStore');
const orderEmail = require('./orderEmail');

async function onDelivered(reference) {
  try {
    const ref = String(reference || '').trim();
    if (!ref) return { ok: false, error: 'no_reference' };
    const row = store.getOrder(ref);
    if (!row || !row.order || row.order.unreadable) return { ok: false, error: 'no_order' };
    // Already archived => delivery was already handled. Do nothing (no 2nd email).
    if (row.flow && row.flow.archived) return { ok: true, already: true };

    // 1) Thank-you / delivery confirmation (safe no-op if the mailer is off or
    //    there is no email on file).
    let mail = { ok: false, error: 'skipped' };
    try { mail = await orderEmail.sendDeliveredConfirmation(row.order); } catch (e) { mail = { ok: false, error: e.message }; }

    // 2) Auto-archive so the board only shows orders not yet delivered.
    let archived = false;
    try { archived = !!(store.setArchived(ref, true) || {}).ok; } catch (e) {}

    return { ok: true, emailed: !!mail.ok, archived: archived };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

module.exports = { onDelivered: onDelivered };
