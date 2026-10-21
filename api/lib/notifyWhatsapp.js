/* =====================================================================
   api/lib/notifyWhatsapp.js — Peptide Cartel automated WhatsApp replies.

   Outbound WhatsApp via the Meta WhatsApp Cloud API (graph.facebook.com).
   Used for order correspondence: a confirmation when an order is marked
   PAID, and a dispatch message with tracking when it SHIPS. Also exposes a
   generic send() for ad-hoc customer correspondence from the dashboard.

   SAFE BY DESIGN
   --------------
   - Fully env-gated. If WHATSAPP_TOKEN or WHATSAPP_PHONE_ID is unset, every
     function is a no-op that returns { skipped: true } and NEVER throws. So
     this can be deployed and wired now, before the retailer's WhatsApp number
     and API credentials exist — it simply does nothing until they're set.
   - Never throws into the order flow. Callers can `await notify...` without a
     try/catch and a messaging failure will never break an order.

   ACTIVATION (set these env vars on the backend once the number is live)
   ----------------------------------------------------------------------
     WHATSAPP_TOKEN       Meta WhatsApp Cloud API permanent access token
     WHATSAPP_PHONE_ID    The phone number ID (NOT the phone number) from the
                          Meta WhatsApp > API Setup page
     WHATSAPP_FROM_LABEL  Optional display name used in message copy
                          (default "Peptide Cartel")
   Message templates: for business-initiated messages outside the 24h window
   Meta requires pre-approved templates. Free-form text (used here) works
   inside the 24h customer-service window and for replies. For proactive
   confirmation/dispatch messages you will register two templates in Meta and
   switch sendTemplate() on — see WHATSAPP_SETUP.md.
   ===================================================================== */
'use strict';

const GRAPH_VERSION = process.env.WHATSAPP_GRAPH_VERSION || 'v21.0';

function creds() {
  const token = (process.env.WHATSAPP_TOKEN || '').trim();
  const phoneId = (process.env.WHATSAPP_PHONE_ID || '').trim();
  return { token, phoneId, ok: !!(token && phoneId) };
}

function brand() {
  return (process.env.WHATSAPP_FROM_LABEL || 'Peptide Cartel').trim();
}

/* Normalise an AU mobile to E.164 digits (no +). 04xxxxxxxx -> 614xxxxxxxx.
   Returns null if it doesn't look like a phone number. */
function toWaId(phone) {
  let d = String(phone == null ? '' : phone).replace(/[^\d+]/g, '');
  if (!d) return null;
  d = d.replace(/^\+/, '');
  if (d.startsWith('0')) d = '61' + d.slice(1);        // AU local -> +61
  else if (d.length === 9 && d.startsWith('4')) d = '61' + d; // 4xxxxxxxx
  if (d.length < 10 || d.length > 15) return null;
  return d;
}

/* Low-level: send a free-form text message. Resolves { skipped } when not
   configured, { ok, id } on success, { ok:false, error } on a handled failure.
   Never rejects. */
async function sendText(phone, body) {
  const c = creds();
  if (!c.ok) return { skipped: true, reason: 'whatsapp-not-configured' };
  const to = toWaId(phone);
  if (!to) return { ok: false, error: 'invalid-phone' };
  if (!body || !String(body).trim()) return { ok: false, error: 'empty-body' };
  const url = 'https://graph.facebook.com/' + GRAPH_VERSION + '/' + c.phoneId + '/messages';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + c.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: to,
        type: 'text',
        text: { preview_url: false, body: String(body).slice(0, 4000) },
      }),
    });
    const json = await res.json().catch(function () { return {}; });
    if (!res.ok) return { ok: false, error: (json && json.error && json.error.message) || ('http-' + res.status) };
    const id = json && json.messages && json.messages[0] && json.messages[0].id;
    return { ok: true, id: id || null };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/* Proactive confirmation/dispatch messages sent OUTSIDE the 24h service window
   must use a pre-approved Meta template. Set WHATSAPP_USE_TEMPLATES=1 and
   register the templates named below to route through here instead of text. */
async function sendTemplate(phone, name, params) {
  const c = creds();
  if (!c.ok) return { skipped: true, reason: 'whatsapp-not-configured' };
  const to = toWaId(phone);
  if (!to) return { ok: false, error: 'invalid-phone' };
  const url = 'https://graph.facebook.com/' + GRAPH_VERSION + '/' + c.phoneId + '/messages';
  const components = (params && params.length)
    ? [{ type: 'body', parameters: params.map(function (p) { return { type: 'text', text: String(p) }; }) }]
    : [];
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + c.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: to, type: 'template',
        template: { name: name, language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' }, components: components },
      }),
    });
    const json = await res.json().catch(function () { return {}; });
    if (!res.ok) return { ok: false, error: (json && json.error && json.error.message) || ('http-' + res.status) };
    return { ok: true, id: (json.messages && json.messages[0] && json.messages[0].id) || null };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

const useTemplates = function () { return String(process.env.WHATSAPP_USE_TEMPLATES || '').trim() === '1'; };

/* ---- the automated messages -------------------------------------------- */

// Order marked PAID -> confirmation. order: { ref, firstName?, totalLabel? }
async function sendOrderConfirmation(phone, order) {
  order = order || {};
  const first = order.firstName ? (' ' + order.firstName) : '';
  if (useTemplates()) return sendTemplate(phone, 'order_confirmation', [order.firstName || 'there', order.ref || '', order.totalLabel || '']);
  const body =
    'Hey' + first + ', it\'s ' + brand() + '. Payment received for order ' + (order.ref || '') + ''
    + (order.totalLabel ? (' (' + order.totalLabel + ')') : '') + '. '
    + 'We\'re packing it now and dispatch same day before 11am. We\'ll message your tracking the moment it ships. No limits.';
  return sendText(phone, body);
}

// Order SHIPPED -> dispatch + tracking. tracking: { carrier?, number? }
async function sendShipped(phone, order, tracking) {
  order = order || {}; tracking = tracking || {};
  const first = order.firstName ? (' ' + order.firstName) : '';
  const carrier = tracking.carrier ? (tracking.carrier + ' ') : '';
  const num = tracking.number || '';
  if (useTemplates()) return sendTemplate(phone, 'order_shipped', [order.firstName || 'there', order.ref || '', (carrier + num).trim()]);
  const body =
    'Good news' + first + ' — your ' + brand() + ' order ' + (order.ref || '') + ' has shipped. '
    + (num ? ('Tracking: ' + carrier + num + '. ') : '')
    + 'Reply here any time if you need a hand. Science · Performance · Recovery.';
  return sendText(phone, body);
}

// Ad-hoc reply / correspondence from the dashboard (inside the 24h window).
async function sendReply(phone, message) {
  return sendText(phone, message);
}

module.exports = {
  configured: function () { return creds().ok; },
  toWaId: toWaId,
  sendText: sendText,
  sendTemplate: sendTemplate,
  sendReply: sendReply,
  sendOrderConfirmation: sendOrderConfirmation,
  sendShipped: sendShipped,
};
