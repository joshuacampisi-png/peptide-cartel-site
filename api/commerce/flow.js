/* =====================================================================
   api/commerce/flow.js — the order lifecycle: stages, exception rules, and the
   customer messages sent at each one. Ported from the Pepology fulfilment model.

   Pure functions only, no imports. Runs on the server (to store and derive
   state) AND in the dashboard browser app (to build the WhatsApp link the moment
   a button is pressed), so it must not reach for node crypto, fs or fetch. A
   generated copy is emitted to the dashboard by the build.

   FIVE stages driven by FOUR presses. "placed" is written by the checkout; a
   human sets paid / confirmed / dispatched / delivered. A stage nobody presses
   is a stage that goes stale and starts lying.
   ===================================================================== */
'use strict';

var STAGES = [
  { id: 'placed', label: 'Received', full: 'Order received' },
  { id: 'paid', label: 'Paid', full: 'Payment verified' },
  { id: 'dispatched', label: 'Shipped', full: 'Shipped' },
  { id: 'delivered', label: 'Delivered', full: 'Delivered' },
];
var STAGE_IDS = STAGES.map(function (s) { return s.id; });
var SETTABLE_STAGES = ['paid', 'dispatched', 'delivered'];
var HOUR = 60 * 60 * 1000;

function isSettable(stage) { return SETTABLE_STAGES.indexOf(stage) !== -1; }

/* Coerce whatever came back from storage into a usable flow record. A missing or
   corrupt flow degrades to "only placed", never to an exception. */
function normaliseFlow(raw) {
  var events = (raw && Array.isArray(raw.events)) ? raw.events : [];
  var clean = [];
  for (var i = 0; i < events.length; i++) {
    var ev = events[i];
    if (!ev || STAGE_IDS.indexOf(ev.stage) === -1) continue;
    if (!ev.at || isNaN(new Date(ev.at).getTime())) continue;
    clean.push({ stage: ev.stage, at: ev.at, via: ev.via || null, note: ev.note || null });
  }
  clean.sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
  var tracking = (raw && raw.tracking && raw.tracking.number)
    ? { carrier: String(raw.tracking.carrier || '').trim(), number: String(raw.tracking.number).trim() }
    : null;
  // `archived` is an ISO timestamp once an operator files a completed order away,
  // else null. It lives in the plain flow record (no PII), never the order blob.
  var archived = (raw && raw.archived) ? String(raw.archived) : null;
  // Free-text dispatch/ops note, kept in the plain flow record (never the
  // encrypted PII blob). Survives stage/tracking/archive changes.
  var note = (raw && raw.note != null) ? String(raw.note) : null;
  return { events: clean, tracking: tracking, archived: archived, note: note };
}

/* When a stage was FIRST reached, or null (so undo+redo cannot rewrite history). */
function stageAt(flow, id) {
  var hit = (flow && flow.events ? flow.events : []).find(function (e) { return e.stage === id; });
  return hit ? hit.at : null;
}
function hasStage(flow, id) { return Boolean(stageAt(flow, id)); }

/* The furthest stage reached (not the last event: undoing "dispatched" drops
   back to "confirmed", it does not leave the order looking sent). */
function currentStage(flow) {
  for (var i = STAGE_IDS.length - 1; i >= 0; i--) {
    if (hasStage(flow, STAGE_IDS[i])) return STAGE_IDS[i];
  }
  return 'placed';
}

/* Add or remove a stage. Removing one removes everything after it too, because
   an order cannot be delivered but not dispatched. `at` is an ISO string the
   caller supplies (server stamps it; the browser passes new Date().toISOString()). */
function applyStage(flow, stage, on, at, via) {
  var base = normaliseFlow(flow);
  if (!isSettable(stage)) return base;
  var index = STAGE_IDS.indexOf(stage);
  if (!on) {
    return { events: base.events.filter(function (e) { return STAGE_IDS.indexOf(e.stage) < index; }), tracking: base.tracking, archived: base.archived, note: base.note };
  }
  if (hasStage(base, stage)) return base;
  var events = base.events.concat([{ stage: stage, at: at, via: via || null, note: null }]);
  events.sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
  return { events: events, tracking: base.tracking, archived: base.archived, note: base.note };
}

/* A phone number as WhatsApp wants it: country code, digits, nothing else.
   Australian numbers arrive four ways; anything with a country code is left
   alone. Returns null rather than a guess when it cannot be made sense of. */
function toE164(raw) {
  var input = String(raw || '').trim();
  if (!input) return null;
  var plus = input.charAt(0) === '+';
  var digits = input.replace(/\D/g, '');
  if (!digits) return null;
  if (plus) return digits.length >= 8 ? digits : null;
  if (digits.indexOf('61') === 0 && digits.length === 11) return digits;
  if (digits.charAt(0) === '0' && digits.length === 10) return '61' + digits.slice(1);
  if (digits.charAt(0) === '4' && digits.length === 9) return '61' + digits;
  return null;
}
function whatsappLink(phone, text) {
  var number = toE164(phone);
  if (!number) return null;
  return 'https://wa.me/' + number + '?text=' + encodeURIComponent(text);
}
function mailtoLink(email, subject, body) {
  if (!email) return null;
  return 'mailto:' + email + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
}

function aud(cents) {
  return '$' + ((Number(cents) || 0) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function firstName(customer) {
  var name = String((customer && customer.name) || '').trim();
  if (!name) return 'there';
  return name.split(/\s+/)[0];
}
function lineLabel(l) {
  return l.quantity + 'x ' + l.name + (l.strength ? ' ' + l.strength : '') + (l.isKit ? ' (Full Kit)' : '');
}
function itemLines(order) {
  var lines = (order && order.lines) || [];
  if (!lines.length) return 'Your items';
  return lines.map(function (l) { return '- ' + lineLabel(l); }).join('\n');
}

/* The order confirmation, filled from the real order. "Order total" (not "Total
   paid") until payment is verified: bank transfer lands out of band, and telling
   someone they have paid before the money arrives is the one line that costs
   real money. No em dashes, house rule. */
function confirmMessage(order, opts) {
  var paid = opts && opts.paid;
  return [
    'Thank you, ' + firstName(order && order.customer) + '! 🙌',
    '',
    "We've received your order #" + ((order && order.reference) || '') + '.',
    '',
    'Your order:',
    itemLines(order),
    '',
    (paid ? 'Total paid' : 'Order total') + ': ' + aud(order && order.totalCents),
    '',
    "Your order is now with our team. We'll ship it out and send your tracking as soon as possible. 📦",
    '',
    'Thank you again for your order. We really appreciate your support!',
  ].join('\n');
}

/* Formats a 6-digit BSB as "923 100". */
function formatBsb(bsb) {
  var d = String(bsb || '').replace(/\D/g, '');
  return d.length === 6 ? d.slice(0, 3) + ' ' + d.slice(3) : String(bsb || '');
}

/* Payment-not-received reminder with a hard 24h cancel warning + how to pay. */
function paymentReminderMessage(order) {
  var bank = (order && order.bank) || {};
  var pay = [];
  if (bank.payid) pay.push('PayID ' + bank.payid);
  if (bank.bsb && bank.accountNumber) pay.push('bank transfer (BSB ' + formatBsb(bank.bsb) + ', Acc ' + bank.accountNumber + ')');
  var payStr = pay.join(' or ');
  var ref = (order && order.reference) || 'your reference';
  return [
    'Hi ' + firstName(order && order.customer) + ', thanks for your order #' + ((order && order.reference) || '') + '. 🙏',
    '',
    'We have not received your payment yet. To secure your order please transfer ' + aud(order && order.totalCents) + (payStr ? ' by ' + payStr : '') + ', using ' + ref + ' as the payment reference.',
    '',
    'If payment is not received within 24 hours this order will be cancelled and you will need to place a new one.',
    '',
    'Any questions, just reply here and we will help.',
  ].join('\n');
}

function dispatchMessage(order, tracking) {
  var out = ['Good news ' + firstName(order && order.customer) + ', your NovaPeptides order #' + ((order && order.reference) || '') + ' has been packed and sent. 📦'];
  if (tracking && tracking.number) {
    out.push('', 'Tracking' + (tracking.carrier ? ' (' + tracking.carrier + ')' : '') + ': ' + tracking.number);
  }
  out.push('', "Any questions at all, just reply here and we'll help.");
  return out.join('\n');
}

/* AusPost consumer tracking deep link for a tracking number (no login needed). */
function auspostTrackingUrl(number) {
  var n = String(number || '').replace(/\s/g, '');
  return n ? 'https://auspost.com.au/mypost/track/details/' + encodeURIComponent(n) : null;
}

/* One clear, friendly, on-brand customer message per lifecycle stage. This is the
   text pre-loaded into WhatsApp (or email) the moment a stage is tapped in the
   dashboard. No em dashes (house rule). */
function stageMessage(order, stageId, tracking) {
  var name = firstName(order && order.customer);
  var ref = (order && order.reference) || '';
  var total = aud(order && order.totalCents);
  if (stageId === 'placed') {
    return [
      'Hi ' + name + ' 👋',
      '',
      'Great news, your NovaPeptides order #' + ref + ' has come through. 🎉',
      '',
      'Your order:',
      itemLines(order),
      '',
      'Order total: ' + total,
      '',
      "We'll hold it here until your payment is confirmed, then get everything moving for you straight away.",
      '',
      'Thank you so much for your order!',
    ].join('\n');
  }
  if (stageId === 'paid') {
    return [
      'Hi ' + name + ' 🙌',
      '',
      "We've received your payment for order #" + ref + ', thank you!',
      '',
      "Your order is now being packed and we'll send your tracking details the moment it ships. 📦",
      '',
      'Thanks again for your order.',
    ].join('\n');
  }
  if (stageId === 'dispatched') {
    var out = [
      'Hi ' + name + ' 🚚',
      '',
      'Your NovaPeptides order #' + ref + ' is on its way!',
    ];
    var url = tracking && tracking.number ? auspostTrackingUrl(tracking.number) : null;
    if (url) {
      out.push('', 'Follow your delivery here:', url, '', 'Tracking number: ' + String(tracking.number).replace(/\s/g, ''));
    }
    out.push('', "Any questions at all, just reply here and we'll help. Thanks again!");
    return out.join('\n');
  }
  if (stageId === 'delivered') {
    return [
      'Hi ' + name + ' 🎉',
      '',
      'Your NovaPeptides order #' + ref + ' has been delivered.',
      '',
      'We hope everything arrived perfectly. Thank you so much for your order, it genuinely means a lot to us. 🙏',
      '',
      "If you ever need anything, we're only a message away.",
    ].join('\n');
  }
  return confirmMessage(order, { paid: true });
}

/* Management by exception: only surface orders that have stalled or cannot be
   actioned. `now` is passed in so this stays pure and testable. */
function exceptionsFor(order, flow, now) {
  var out = [];
  var c = (order && order.customer) || {};
  var stage = currentStage(flow);
  var placed = new Date((order && order.placedAt) || 0).getTime() || now;
  var age = now - placed;

  var phone = toE164(c.phone);
  if (!phone && !c.email) {
    out.push({ id: 'no_contact', tone: 'bad', label: 'No way to contact', detail: 'This order has no usable phone number and no email address.' });
  } else if (!phone) {
    out.push({ id: 'no_whatsapp', tone: 'warn', label: 'No WhatsApp number', detail: c.phone ? '"' + c.phone + '" is not a number WhatsApp can open. Confirm by email instead.' : 'No phone number was given. Confirm by email instead.' });
  }

  if (stage === 'placed') {
    if (age > 48 * HOUR) {
      out.push({ id: 'payment_overdue', tone: 'bad', label: 'Payment not seen in 48 hours', detail: 'Placed two days ago with no payment marked. Chase it or cancel it.' });
    } else if (age > 24 * HOUR) {
      out.push({ id: 'awaiting_payment', tone: 'warn', label: 'Awaiting payment over 24 hours', detail: 'Placed yesterday and payment has not been marked received yet.' });
    }
  }

  var paidAt = stageAt(flow, 'paid');
  if (stage === 'paid' && paidAt && now - new Date(paidAt).getTime() > 24 * HOUR) {
    out.push({ id: 'not_dispatched', tone: 'warn', label: 'Paid over 24 hours ago, not sent', detail: 'The money is in and the box has not gone out.' });
  }

  var dispatchEvent = (flow && flow.events ? flow.events : []).find(function (e) { return e.stage === 'dispatched'; });
  var dispatchedAt = dispatchEvent ? dispatchEvent.at : null;
  if (dispatchedAt && stage === 'dispatched' && (!flow.tracking || !flow.tracking.number) && now - new Date(dispatchedAt).getTime() < 7 * 24 * HOUR) {
    out.push({ id: 'no_tracking', tone: 'warn', label: 'Sent with no tracking', detail: 'No tracking number was recorded, so the customer cannot follow it.' });
  }

  return out;
}

/* Orders that look like the same order placed twice: same person, same total,
   inside a day. Returns reference -> [other references it matches]. */
function findDuplicates(orders) {
  var pairs = {};
  function keyOf(o) {
    var c = (o && o.customer) || {};
    var who = toE164(c.phone) || String(c.email || '').trim().toLowerCase();
    return who ? who + '|' + (o && o.totalCents) : null;
  }
  var groups = {};
  orders.forEach(function (order) {
    var k = keyOf(order);
    if (!k) return;
    (groups[k] = groups[k] || []).push(order);
  });
  Object.keys(groups).forEach(function (k) {
    var group = groups[k];
    if (group.length < 2) return;
    group.forEach(function (a) {
      group.forEach(function (b) {
        if (a.reference === b.reference) return;
        var gap = Math.abs(new Date(a.placedAt || 0).getTime() - new Date(b.placedAt || 0).getTime());
        if (gap > 24 * HOUR) return;
        (pairs[a.reference] = pairs[a.reference] || []).push(b.reference);
      });
    });
  });
  return pairs;
}

var API = {
  STAGES: STAGES, STAGE_IDS: STAGE_IDS, SETTABLE_STAGES: SETTABLE_STAGES,
  isSettable: isSettable, normaliseFlow: normaliseFlow, stageAt: stageAt, hasStage: hasStage,
  currentStage: currentStage, applyStage: applyStage,
  toE164: toE164, whatsappLink: whatsappLink, mailtoLink: mailtoLink,
  confirmMessage: confirmMessage, dispatchMessage: dispatchMessage, paymentReminderMessage: paymentReminderMessage, stageMessage: stageMessage, auspostTrackingUrl: auspostTrackingUrl, formatBsb: formatBsb, lineLabel: lineLabel,
  exceptionsFor: exceptionsFor, findDuplicates: findDuplicates,
};

/* Dual export: CommonJS for the server/build, and window.NPFlow for the dashboard
   (the same file is copied to np-assets and loaded with a plain <script>). */
if (typeof module !== 'undefined' && module.exports) module.exports = API;
if (typeof window !== 'undefined') window.NPFlow = API;
