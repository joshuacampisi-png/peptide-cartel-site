/* =====================================================================
   api/lib/mailer.js — outbound transactional/retention email via Resend.

   The app has no email dependency: this is a single fetch() to the Resend
   HTTP API (Node 18+ has global fetch), so package.json stays at one dep.

   Configuration (Railway env):
     RESEND_API_KEY   the Resend API key. WITHOUT it, send() is a safe no-op
                      that returns { ok:false, error:'email_not_configured' }
                      so the dashboard can still PREVIEW an email and show a
                      clear "wire up email first" message rather than erroring.
     RESEND_FROM      the From header, e.g. "NovaPeptides <hello@novapeptidesaustralia.com>".
                      Must be a verified Resend sending domain in production.
                      Falls back to Resend's onboarding sender (test-only: it
                      can only deliver to the Resend account owner's address).

   Never throws. A failed send returns { ok:false, error } so a caller can
   report it per-recipient without a 500 taking down a batch.
   ===================================================================== */
'use strict';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

function apiKey() {
  return (process.env.RESEND_API_KEY && process.env.RESEND_API_KEY.trim()) || '';
}
function fromAddress() {
  return (process.env.RESEND_FROM && process.env.RESEND_FROM.trim()) || 'NovaPeptides <onboarding@resend.dev>';
}
// True once a key is present. The dashboard reads this to decide whether the
// Send button is live or greyed with a "not wired up yet" note.
function configured() {
  return !!apiKey();
}

async function send({ to, subject, html, text }) {
  const key = apiKey();
  if (!key) return { ok: false, error: 'email_not_configured' };
  if (!to || !subject || !(html || text)) return { ok: false, error: 'incomplete' };
  try {
    const r = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: fromAddress(),
        to: [String(to)],
        subject: String(subject),
        html: html || undefined,
        text: text || undefined,
      }),
    });
    let j = {};
    try { j = await r.json(); } catch (e) {}
    if (!r.ok) return { ok: false, error: (j && (j.message || j.name)) || ('http_' + r.status) };
    return { ok: true, id: (j && j.id) || null };
  } catch (e) {
    return { ok: false, error: (e && e.message) || 'send_failed' };
  }
}

module.exports = { send: send, configured: configured, fromAddress: fromAddress };
