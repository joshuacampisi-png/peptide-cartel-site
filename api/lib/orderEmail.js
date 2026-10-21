/* =====================================================================
   api/lib/orderEmail.js - the order-confirmation email.

   Payment is bank transfer, verified by hand before dispatch. The amount due
   and the bank details previously lived ONLY on checkout-success.html (restored
   from localStorage). A customer who left to do the transfer and came back via
   the homepage, a new tab, or another device had no record of what to pay. This
   emails them the reference, the itemised total and the bank details the moment
   the order is placed, so the payment info is always in their inbox.

   Safe no-op (returns ok:false) when the mailer is unconfigured, so it can never
   break the checkout path. Fire it and forget it from the order route.
   ===================================================================== */
'use strict';

const mailer = require('./mailer');
const cfg = require('../commerce/config');

function money(cents) {
  return '$' + (Math.round(Number(cents) || 0) / 100).toFixed(2);
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch];
  });
}
function firstName(name) {
  const n = String(name || '').trim();
  return n ? n.split(/\s+/)[0] : 'there';
}
function formatBsb(bsb) {
  const d = String(bsb || '').replace(/\D/g, '');
  return d.length === 6 ? d.slice(0, 3) + ' ' + d.slice(3) : String(bsb || '');
}
function baseUrl() {
  return (process.env.NOVA_PUBLIC_BASE && process.env.NOVA_PUBLIC_BASE.trim().replace(/\/$/, ''))
    || 'https://www.novapeptidesaustralia.com';
}

function render(order) {
  const bank = order.bank || cfg.BANK || {};
  const ref = order.reference || '';
  const hi = esc(firstName(order.customer && order.customer.name));
  const base = baseUrl();
  const subject = 'Your NovaPeptides order ' + ref + ', payment details inside';

  const lineRows = (order.lines || []).map(function (l) {
    const name = esc((l.quantity || 1) + ' x ' + (l.name || '') + (l.strength ? ' ' + l.strength : '') + (l.isKit ? ' (Full Kit)' : ''));
    return '<tr><td style="padding:6px 0;font-size:14px;color:#3a4b43">' + name + '</td>'
      + '<td style="padding:6px 0;font-size:14px;color:#12241c;text-align:right;font-variant-numeric:tabular-nums">' + money(l.lineCents) + '</td></tr>';
  }).join('');

  const totalsRows =
    '<tr><td style="padding:3px 0;font-size:13px;color:#6b7d72">Subtotal</td><td style="padding:3px 0;font-size:13px;color:#3a4b43;text-align:right">' + money(order.subtotalCents) + '</td></tr>'
    + (order.discountCents ? '<tr><td style="padding:3px 0;font-size:13px;color:#157a42">' + esc(order.discountLabel || 'Discount') + '</td><td style="padding:3px 0;font-size:13px;color:#157a42;text-align:right">&minus;' + money(order.discountCents) + '</td></tr>' : '')
    + '<tr><td style="padding:3px 0;font-size:13px;color:#6b7d72">' + esc(order.shippingLabel || 'Shipping') + '</td><td style="padding:3px 0;font-size:13px;color:#3a4b43;text-align:right">' + (order.shippingCents ? money(order.shippingCents) : 'Free') + '</td></tr>';

  const html =
'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(subject) + '</title></head>'
+ '<body style="margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#12241c">'
+ '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f5;padding:24px 12px"><tr><td align="center">'
+ '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e4eae7">'
+   '<tr><td style="background:#0c3b28;padding:22px 28px"><span style="color:#fff;font-weight:800;font-size:20px">NovaPeptides</span></td></tr>'
+   '<tr><td style="padding:28px 28px 6px">'
+     '<h1 style="margin:0 0 8px;font-size:22px;color:#0c3b28">Thanks, ' + hi + ', your order is in</h1>'
+     '<p style="margin:0 0 4px;font-size:15px;line-height:1.6;color:#3a4b43">To finish your order, transfer the total below by bank transfer. We dispatch as soon as the payment lands. Keep this email so you have your amount and our bank details handy.</p>'
+   '</td></tr>'
+   '<tr><td style="padding:10px 28px 0">'
+     '<div style="background:#f3faf5;border:1px solid #d7ece0;border-radius:12px;padding:14px 16px">'
+       '<div style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#6b7d72">Order reference</div>'
+       '<div style="font-family:\'IBM Plex Mono\',monospace;font-weight:700;font-size:20px;color:#0c3b28;margin-top:2px">' + esc(ref) + '</div>'
+     '</div>'
+   '</td></tr>'
+   '<tr><td style="padding:16px 28px 0">'
+     '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + lineRows
+       '<tr><td colspan="2" style="border-top:1px solid #eef2f0;padding-top:8px"></td></tr>' + totalsRows
+       '<tr><td style="padding:8px 0 0;font-size:16px;font-weight:800;color:#0c3b28">Total due</td><td style="padding:8px 0 0;font-size:18px;font-weight:800;color:#0c3b28;text-align:right">' + money(order.totalCents) + '</td></tr>'
+     '</table>'
+   '</td></tr>'
+   '<tr><td style="padding:20px 28px 6px">'
+     '<div style="border:1px solid #cfe7d8;border-radius:12px;padding:16px 18px;background:#fbfffc">'
+       '<div style="font-size:13px;font-weight:800;color:#0c3b28;margin-bottom:12px">How to pay</div>'
+       (bank.payid
          ? ('<div style="font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#157a42;margin:0 0 4px">PayID &middot; Instant</div>'
            + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14.5px;color:#12241c;margin:0 0 14px">'
            + '<tr><td style="padding:3px 0;color:#6b7d72">PayID</td><td style="padding:3px 0;text-align:right;font-weight:800">' + esc(bank.payid) + '</td></tr>'
            + '<tr><td style="padding:3px 0;color:#6b7d72">Name</td><td style="padding:3px 0;text-align:right;font-weight:700">' + esc(bank.accountName || '') + '</td></tr>'
            + '</table>')
          : '')
+       '<div style="font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#b4690e;margin:0 0 4px">Or bank transfer &middot; 24 to 48 hours</div>'
+       '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14.5px;color:#12241c">'
+         '<tr><td style="padding:3px 0;color:#6b7d72">Account name</td><td style="padding:3px 0;text-align:right;font-weight:700">' + esc(bank.accountName || '') + '</td></tr>'
+         '<tr><td style="padding:3px 0;color:#6b7d72">BSB</td><td style="padding:3px 0;text-align:right;font-weight:700;font-variant-numeric:tabular-nums">' + esc(formatBsb(bank.bsb)) + '</td></tr>'
+         '<tr><td style="padding:3px 0;color:#6b7d72">Account number</td><td style="padding:3px 0;text-align:right;font-weight:700;font-variant-numeric:tabular-nums">' + esc(bank.accountNumber || '') + '</td></tr>'
+       '</table>'
+       '<div style="margin:12px 0 0;padding:9px 12px;background:#f3faf5;border-radius:8px;font-size:14px;color:#12241c">Payment reference: <b style="color:#157a42">' + esc(ref) + '</b></div>'
+       '<p style="margin:10px 0 0;font-size:12.5px;line-height:1.5;color:#8a988f">Use <b>' + esc(ref) + '</b> as the reference for either method so we can match your payment and dispatch quickly.</p>'
+     '</div>'
+   '</td></tr>'
+   '<tr><td style="padding:16px 28px 28px">'
+     '<p style="margin:0;font-size:13px;line-height:1.6;color:#3a4b43">Questions? Just reply to this email or message us on WhatsApp and we will sort it out.</p>'
+   '</td></tr>'
+   '<tr><td style="padding:16px 28px;border-top:1px solid #eef2f0;background:#fbfcfc">'
+     '<p style="margin:0;font-size:12px;line-height:1.5;color:#8a988f">Products are supplied for laboratory research use only. NovaPeptides, Australia &middot; <a href="' + esc(base) + '" style="color:#157a42">novapeptidesaustralia.com</a></p>'
+   '</td></tr>'
+ '</table></td></tr></table></body></html>';

  const text =
'Thanks, ' + firstName(order.customer && order.customer.name) + ', your order is in.\n\n'
+ 'To finish your order, transfer the total below by bank transfer. We dispatch as soon as the payment lands.\n\n'
+ 'Order reference: ' + ref + '\n\n'
+ (order.lines || []).map(function (l) { return '  ' + (l.quantity || 1) + ' x ' + (l.name || '') + (l.strength ? ' ' + l.strength : '') + (l.isKit ? ' (Full Kit)' : '') + '  ' + money(l.lineCents); }).join('\n') + '\n'
+ '  Subtotal ' + money(order.subtotalCents) + (order.discountCents ? '\n  ' + (order.discountLabel || 'Discount') + ' -' + money(order.discountCents) : '') + '\n'
+ '  ' + (order.shippingLabel || 'Shipping') + ' ' + (order.shippingCents ? money(order.shippingCents) : 'Free') + '\n'
+ '  TOTAL DUE ' + money(order.totalCents) + '\n\n'
+ 'How to pay:\n'
+ (bank.payid ? '  PayID (Instant): ' + bank.payid + '   Name: ' + (bank.accountName || '') + '\n' : '')
+ '  Or bank transfer (24 to 48 hours):\n'
+ '    Account name: ' + (bank.accountName || '') + '\n'
+ '    BSB: ' + formatBsb(bank.bsb) + '\n'
+ '    Account number: ' + (bank.accountNumber || '') + '\n'
+ '  Payment reference: ' + ref + '   (use this for either method so we can match your payment)\n\n'
+ 'Products are supplied for laboratory research use only. NovaPeptides, Australia. ' + base + '\n';

  return { subject: subject, html: html, text: text };
}

/* Send the confirmation. Safe no-op when the mailer is off or there is no email.
   Never throws into the checkout path. */
async function sendOrderConfirmation(order) {
  try {
    const to = (order && order.customer && order.customer.email || '').trim();
    if (!to) return { ok: false, error: 'no_email' };
    const m = render(order);
    return await mailer.send({ to: to, subject: m.subject, html: m.html, text: m.text });
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* ---- delivery confirmation (sent once, when an order is marked delivered) ---- */
function renderDelivered(order) {
  const ref = order.reference || '';
  const hi = esc(firstName(order.customer && order.customer.name));
  const base = baseUrl();
  const subject = 'Your NovaPeptides order ' + ref + ' has been delivered';
  const html =
'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(subject) + '</title></head>'
+ '<body style="margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#12241c">'
+ '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f5;padding:24px 12px"><tr><td align="center">'
+ '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e4eae7">'
+   '<tr><td style="background:#0c3b28;padding:22px 28px"><span style="color:#fff;font-weight:800;font-size:20px">NovaPeptides</span></td></tr>'
+   '<tr><td style="padding:30px 28px 10px">'
+     '<h1 style="margin:0 0 10px;font-size:22px;color:#0c3b28">Delivered, ' + hi + ' &#127881;</h1>'
+     '<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#3a4b43">Your order <b>' + esc(ref) + '</b> has been marked delivered. Thank you so much for your order, it genuinely means a lot to a small Aussie team.</p>'
+     '<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#3a4b43">We hope everything arrived perfectly. If anything is not quite right, just reply to this email and we will take care of it straight away.</p>'
+     '<p style="margin:14px 0 0;font-size:15px;color:#3a4b43">Thanks again,<br>The NovaPeptides team</p>'
+   '</td></tr>'
+   '<tr><td style="padding:18px 28px;border-top:1px solid #eef2f0;background:#fbfcfc">'
+     '<p style="margin:0;font-size:12px;line-height:1.5;color:#8a988f">Products are supplied for laboratory research use only. NovaPeptides, Australia &middot; <a href="' + esc(base) + '" style="color:#157a42">novapeptidesaustralia.com</a></p>'
+   '</td></tr>'
+ '</table></td></tr></table></body></html>';
  const text =
'Delivered, ' + firstName(order.customer && order.customer.name) + '\n\n'
+ 'Your order ' + ref + ' has been marked delivered. Thank you so much for your order.\n\n'
+ 'We hope everything arrived perfectly. If anything is not quite right, just reply to this email and we will take care of it.\n\n'
+ 'Thanks again,\nThe NovaPeptides team\n\n'
+ 'Products are supplied for laboratory research use only. NovaPeptides, Australia. ' + base + '\n';
  return { subject: subject, html: html, text: text };
}

async function sendDeliveredConfirmation(order) {
  try {
    const to = (order && order.customer && order.customer.email || '').trim();
    if (!to) return { ok: false, error: 'no_email' };
    const m = renderDelivered(order);
    return await mailer.send({ to: to, subject: m.subject, html: m.html, text: m.text });
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

module.exports = {
  render: render,
  sendOrderConfirmation: sendOrderConfirmation,
  renderDelivered: renderDelivered,
  sendDeliveredConfirmation: sendDeliveredConfirmation,
};
