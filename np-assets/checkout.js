/* =====================================================================
   np-assets/checkout.js, powers checkout.html and checkout-success.html.
   Reads the cart from window.NPCart, reprices for display (server reprices
   authoritatively at POST /api/order), collects delivery details, places the
   order, then the success page shows the bank details + a prefilled WhatsApp
   confirmation. Bank transfer only, verified by hand before dispatch.
   ===================================================================== */
(function () {
  'use strict';
  function ready(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(c) { return '$' + (c / 100).toFixed(2); }

  function cfg() { return (window.NP_SHOP && window.NP_SHOP.config) || {}; }
  function waHref(msg) { return 'https://wa.me/' + (cfg().waNumber || '61466984705') + '?text=' + encodeURIComponent(msg); }

  // Durable, per-browser record of the last placed order + the in-progress
  // delivery details, so a refresh (or reopening the tab, or coming back from
  // WhatsApp) never loses the order reference, bank details or typed fields.
  var LS_ORDER = 'np_last_order';        // the placed order (ref/total/items)
  var LS_FIELDS = 'np_checkout_fields';  // in-progress delivery form fields
  var ORDER_TTL_MS = 14 * 24 * 60 * 60 * 1000; // keep a placed order retrievable for 14 days
  function lsGet(k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  // Full pricing incl. shipping, mirroring api/commerce/config.priceCart. Above
  // the free threshold only free Express is offered; below it the customer picks
  // Standard or Express.
  function pricedWithShipping(methodKey) {
    var C = cfg();
    var base = window.NPCart ? window.NPCart.priced() : null;
    if (!base) return null;
    var methods = (C.shipping && C.shipping.methods) || [{ key: 'standard', label: 'Standard Tracked Shipping', priceAud: 10 }];
    var method;
    if (base.freeShip) { method = methods.filter(function (m) { return m.key === 'express'; })[0] || methods[methods.length - 1]; }
    else { method = methods.filter(function (m) { return m.key === methodKey; })[0] || methods[0]; }
    var shipCents = base.freeShip ? 0 : Math.round(method.priceAud * 100);
    return { base: base, method: method, methods: methods, shipCents: shipCents, totalCents: base.itemsTotalCents + shipCents };
  }

  function itemsSummary(lines) {
    return lines.map(function (l) { return l.qty + 'x ' + l.name + (l.strength ? ' ' + l.strength : '') + (l.isKit ? ' (Full Kit)' : ''); }).join(', ');
  }
  function bankRows(bank, amountCents, reference) {
    // PayID is the primary rail: instant, no BSB/account typing. Bank transfer is
    // the fallback and takes 24 to 48 hours. Amount + reference apply to either.
    function row(k, v, copyVal) {
      return '<div class="co-bank-row"><span class="co-bank-k">' + esc(k) + '</span>' +
        '<span class="co-bank-v">' + esc(v) + '</span>' +
        '<button type="button" class="co-copy" data-copy="' + esc(copyVal == null ? v : copyVal) + '">Copy</button></div>';
    }
    function subhead(label, time, col) {
      return '<div class="co-bank-sub" style="display:flex;align-items:center;gap:8px;margin:18px 0 8px;font-size:12px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:#6b7d72">' +
        esc(label) + '<span style="font-weight:800;color:' + col + '">' + esc(time) + '</span></div>';
    }
    var out = '';
    if (bank.payid) {
      out += subhead('PayID', 'Instant', '#157a42');
      out += row('PayID', bank.payid, String(bank.payid).replace(/\s/g, ''));
      if (bank.accountName) out += row('Name', bank.accountName);
    }
    // Amount + reference, used with either method.
    out += row('Amount', fmt(amountCents) + ' AUD');
    if (reference) out += row('Reference', reference);
    // Bank transfer fallback.
    out += subhead('Or bank transfer', '24 to 48 hours', '#b4690e');
    out += row('Account Name', bank.accountName);
    out += row('BSB', bank.bsbDisplay || bank.bsb);
    out += row('Account Number', bank.accountNumber);
    if (bank.bankName) out += row('Bank', bank.bankName);
    return out;
  }

  /* ---------------------------------------------------------------- CHECKOUT PAGE */
  function initCheckout() {
    var form = document.getElementById('coForm');
    if (!form) return false;
    var summaryEl = document.getElementById('coSummary');
    var shipEl = document.getElementById('coShip');
    var bankEl = document.getElementById('coBank');
    var errEl = document.getElementById('coError');
    var submitBtn = document.getElementById('coSubmit');
    var submitTotal = document.getElementById('coSubmitTotal');
    var C0 = cfg();
    var shipSel = (C0.shipping && C0.shipping.defaultMethod) || 'standard';

    function draw() {
      var pr = pricedWithShipping(shipSel);
      if (!pr || !pr.base.lines.length) {
        document.querySelector('.co-grid').innerHTML = '<div class="co-empty"><p>Your cart is empty.</p><a class="co-empty-btn" href="shop-peptides.html">Browse the shop</a></div>';
        return;
      }
      var p = pr.base;
      // summary
      summaryEl.innerHTML = '<h2>Order summary</h2><ul class="co-lines">' +
        p.lines.map(function (l) {
          // Free gift line (auto 3ml reconstitution needle): $10 struck through -> Free.
          if (l.freeGift) {
            return '<li><span class="co-line-n">' + esc(l.name) + ' <span class="co-line-kit">Free gift</span> <span class="co-line-q">x' + l.qty + '</span></span>' +
              '<span class="co-line-p"><s class="co-line-was">' + fmt(l.wasLineCentsGift || l.lineCents) + '</s> <b style="color:#1f8f4e">FREE</b></span></li>';
          }
          // Bundle line (wasLineCents) shows a Save chip + struck-through was price.
          var onSale = l.wasLineCents > l.lineCents;
          var saveTag = onSale ? ' <span class="co-line-save">Save ' + fmt(l.wasLineCents - l.lineCents) + '</span>' : '';
          var priceCell = onSale
            ? '<span class="co-line-p"><s class="co-line-was">' + fmt(l.wasLineCents) + '</s> ' + fmt(l.lineCents) + '</span>'
            : '<span class="co-line-p">' + fmt(l.lineCents) + '</span>';
          return '<li><span class="co-line-n">' + esc(l.name) + (l.strength ? ' <em>' + esc(l.strength) + '</em>' : '') + (l.isKit ? ' <span class="co-line-kit">Full Kit</span>' : '') + saveTag + ' <span class="co-line-q">x' + l.qty + '</span></span>' + priceCell + '</li>';
        }).join('') + '</ul>' +
        '<div class="co-sum">' +
          '<div class="co-sum-r"><span>Subtotal</span><span>' + fmt(p.subtotalCents) + '</span></div>' +
          (p.discountCents > 0 ? '<div class="co-sum-r co-sum-save"><span>' + esc(p.discountLabel) + '</span><span>&minus;' + fmt(p.discountCents) + '</span></div>' : '') +
          '<div class="co-sum-r"><span>Shipping</span><span>' + (pr.shipCents === 0 ? '<b class="co-free">Free</b>' : fmt(pr.shipCents)) + '</span></div>' +
          '<div class="co-sum-r co-sum-total"><span>Total</span><span>' + fmt(pr.totalCents) + ' AUD</span></div>' +
        '</div>';
      // shipping method, choice of Standard / Express below the threshold,
      // free Express above it.
      // coloured icon chip per method: a teal parcel for Standard, an amber
      // lightning bolt for Express, so the two options read at a glance and the
      // section has some depth instead of two flat rows of text.
      var SHIP_ICONS = {
        standard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M3 8l9 5 9-5"/></svg>',
        express: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/></svg>'
      };
      function shipIcon(key) {
        return '<span class="co-ship-ic co-ship-ic-' + esc(key) + '">' + (SHIP_ICONS[key] || SHIP_ICONS.standard) + '</span>';
      }
      var shipHtml;
      if (pr.base.freeShip) {
        shipHtml = '<button type="button" class="co-ship-opt selected" data-ship="express"><span class="co-ship-l">' + shipIcon('express') + '<span class="co-ship-t"><b>Express Tracked Shipping</b><small>1 to 4 business days, Australia wide</small></span></span><span class="co-ship-p"><b class="co-free">Free</b></span></button>';
      } else {
        shipHtml = pr.methods.map(function (m) {
          var sel = m.key === shipSel;
          return '<button type="button" class="co-ship-opt' + (sel ? ' selected' : '') + '" data-ship="' + m.key + '" aria-pressed="' + (sel ? 'true' : 'false') + '"><span class="co-ship-l">' + shipIcon(m.key) + '<span class="co-ship-t"><b>' + esc(m.label) + '</b><small>' + esc(m.eta || '') + '</small></span></span><span class="co-ship-p">' + fmt(Math.round(m.priceAud * 100)) + '</span></button>';
        }).join('');
      }
      shipEl.innerHTML = shipHtml +
        (pr.base.freeShip ? '<p class="co-ship-note"><svg class="co-ship-note-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Free Express shipping unlocked, tracked door to door with Australia Post.</p>' : '<p class="co-ship-note"><svg class="co-ship-note-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Tracked door to door with Australia Post. Free Express on orders over $' + (cfg().freeShipping ? cfg().freeShipping.thresholdAud : 250) + '.</p>');
      // bank
      bankEl.innerHTML = bankRows(cfg().bank || {}, pr.totalCents, null) +
        '<p class="co-bank-note">Use the order reference shown after you place your order as the transfer description. Orders ship once payment is verified.</p>';
      // submit total
      if (submitTotal) submitTotal.textContent = fmt(pr.totalCents) + ' AUD';
    }
    draw();

    // analytics: checkout started (once, when the cart has items)
    try { var _pr = pricedWithShipping(shipSel); if (window.npTrack && _pr && _pr.base.lines.length) npTrack('begin_checkout', { valueCents: _pr.totalCents, items: _pr.base.lines.reduce(function (s, l) { return s + l.qty; }, 0) }); } catch (e) {}

    // shipping method selection
    if (shipEl) shipEl.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-ship]');
      if (!b) return;
      shipSel = b.getAttribute('data-ship');
      draw();
    });

    // free AU address helper: a valid 4-digit postcode auto-fills the State
    // (deterministic postcode->state ranges, no API or key needed).
    var pcEl = form.querySelector('[name="postcode"]');
    var stEl = form.querySelector('[name="state"]');
    function stateForPostcode(pc) {
      if (!/^\d{4}$/.test(pc)) return '';
      var n = parseInt(pc, 10);
      if ((n >= 1000 && n <= 2599) || (n >= 2620 && n <= 2899) || (n >= 2921 && n <= 2999)) return 'NSW';
      if ((n >= 2600 && n <= 2618) || (n >= 2900 && n <= 2920) || (n >= 200 && n <= 299)) return 'ACT';
      if ((n >= 3000 && n <= 3999) || (n >= 8000 && n <= 8999)) return 'VIC';
      if ((n >= 4000 && n <= 4999) || (n >= 9000 && n <= 9999)) return 'QLD';
      if (n >= 5000 && n <= 5799) return 'SA';
      if (n >= 6000 && n <= 6797) return 'WA';
      if (n >= 7000 && n <= 7799) return 'TAS';
      if (n >= 800 && n <= 899) return 'NT';
      return '';
    }
    if (pcEl && stEl) pcEl.addEventListener('input', function () {
      var s = stateForPostcode(pcEl.value.trim());
      if (s) stEl.value = s;
    });

    // Persist the delivery details so a refresh of the checkout page keeps what
    // the customer has typed (the cart itself already persists via NPCart).
    var FIELD_NAMES = ['name', 'email', 'phone', 'address', 'suburb', 'state', 'postcode'];
    (function restoreFields() {
      var saved = lsGet(LS_FIELDS); if (!saved) return;
      FIELD_NAMES.forEach(function (k) { var el = form.querySelector('[name="' + k + '"]'); if (el && !el.value && saved[k]) el.value = saved[k]; });
    })();
    form.addEventListener('input', function () {
      var d = {}; FIELD_NAMES.forEach(function (k) { var el = form.querySelector('[name="' + k + '"]'); d[k] = el ? el.value : ''; });
      lsSet(LS_FIELDS, d);
    });

    // Returning-customer sticky affiliate code. When the email is entered, ask
    // the server if an affiliate code (DEEVIP, NICKCEO) is locked to it and, if
    // so, auto-apply the discount they already earned so they SEE it before
    // submitting. Only fills in when no code is currently applied, so it never
    // overrides a code the customer just typed. The server reprices and
    // re-stamps authoritatively at /api/order regardless of this.
    var emailEl = form.querySelector('[name="email"]');
    var lastLookup = '';
    function stickyLookup() {
      var email = emailEl ? String(emailEl.value || '').trim().toLowerCase() : '';
      if (!email || !/.+@.+\..+/.test(email) || email === lastLookup) return;
      if (window.NPCart && window.NPCart.promoCode && window.NPCart.promoCode()) return; // a code is already applied
      lastLookup = email;
      fetch('/api/affiliate/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email }) })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d || !d.code) return;
          if (window.NPCart && window.NPCart.promoCode && window.NPCart.promoCode()) return; // raced a manual code
          var desc = { code: String(d.code).toUpperCase(), label: d.label || String(d.code).toUpperCase(), extra: d.extraStackPercent || 0, wholeCart: false, freeShip: !!d.freeShipping, freeBacWater: !!d.freeBacWater, giveawayBonus: 0 };
          if (window.NPCart && window.NPCart.applyCode && window.NPCart.applyCode(d.code, desc)) { draw(); }
        })
        .catch(function () {});
    }
    if (emailEl) { emailEl.addEventListener('blur', stickyLookup); emailEl.addEventListener('change', stickyLookup); }
    stickyLookup(); // a restored email (returning visitor) resolves on load too

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
      var data = {};
      ['name', 'email', 'phone', 'address', 'suburb', 'state', 'postcode'].forEach(function (k) {
        var el = form.querySelector('[name="' + k + '"]'); data[k] = el ? el.value.trim() : '';
      });
      var req = ['name', 'email', 'address', 'suburb', 'state', 'postcode'];
      if (req.some(function (k) { return !data[k]; })) { return showErr('Please complete all required delivery fields.'); }
      if (!/.+@.+\..+/.test(data.email)) { return showErr('Please enter a valid email address.'); }
      var items = window.NPCart.items();
      if (!items.length) { return showErr('Your cart is empty.'); }
      var pr = pricedWithShipping(shipSel);
      var summary = itemsSummary(pr.base.lines);
      var gwHandleEl = form.querySelector('[name="giveawayHandle"]');
      var gwHandle = gwHandleEl ? gwHandleEl.value.trim() : '';

      submitBtn.disabled = true; submitBtn.classList.add('loading');
      // Bank-transfer store (PayID / bank transfer), verified by hand before
      // dispatch. Record the order on the backend (so it appears in the orders
      // dashboard) and take the authoritative reference + repriced total. If the
      // backend is unreachable or declines, fall back to a client-side reference
      // so checkout NEVER breaks. Either way the success page shows the bank
      // details + a WhatsApp confirm, and the reference ties the transfer to it.
      function clientRef() {
        var _d = new Date(), _p = function (n) { return (n < 10 ? '0' : '') + n; };
        return 'PC' + String(_d.getFullYear()).slice(2) + _p(_d.getMonth() + 1) + _p(_d.getDate()) + '-' + String(Math.floor(1000 + Math.random() * 9000));
      }
      function goSuccess(ref, totalCents) {
        var order = { ref: ref, totalCents: totalCents, items: summary, customer: data, placedAt: Date.now() };
        lsSet(LS_ORDER, order); lsDel(LS_FIELDS);
        try { if (window.npTrack) npTrack('order', { valueCents: totalCents, items: items.reduce(function (s, i) { return s + i.qty; }, 0), ref: ref }); } catch (e) {}
        var q = new URLSearchParams({ ref: ref, total: String(totalCents), items: summary });
        window.NPCart.clear();
        window.location.href = 'checkout-success.html?' + q.toString();
      }
      fetch('/api/order', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map(function (i) { return { id: i.id, quantity: i.qty }; }),
          shippingMethod: shipSel, customer: data, vid: window.npVid || '',
          code: (window.NPCart.promoCode ? window.NPCart.promoCode() : ''),
        }),
      }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { goSuccess((j && j.reference) || clientRef(), (j && j.totalCents != null) ? j.totalCents : pr.totalCents); })
        .catch(function () { goSuccess(clientRef(), pr.totalCents); });
    });
    function showErr(m) { if (errEl) { errEl.textContent = m; errEl.hidden = false; errEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
    return true;
  }

  /* ---------------------------------------------------------------- SUCCESS PAGE */
  function initSuccess() {
    var card = document.getElementById('cosCard');
    if (!card) return false;
    var q = new URLSearchParams(location.search);
    var ref = q.get('ref');
    var totalCents = Number(q.get('total')) || 0;
    var summary = q.get('items') || '';
    var gwTickets = Number(q.get('gt')) || 0;
    var gwHandle = q.get('gh') || '';
    var gwHandleError = q.get('ge') || '';
    if (window.NPCart) { try { window.NPCart.clear(); } catch (e) {} }

    if (ref) {
      // Arrived with the order in the URL: (re)persist it so any later refresh,
      // tab reopen, or return from WhatsApp still shows the same confirmation.
      var prev = lsGet(LS_ORDER) || {};
      lsSet(LS_ORDER, { ref: ref, totalCents: totalCents, items: summary, placedAt: prev.ref === ref && prev.placedAt ? prev.placedAt : Date.now() });
    } else {
      // URL lost its params (refresh after reopening, back from WhatsApp, a
      // bookmarked/shared link): restore the last placed order from localStorage
      // so the reference and bank details never vanish.
      var saved = lsGet(LS_ORDER);
      if (saved && saved.ref && (!saved.placedAt || (Date.now() - saved.placedAt) < ORDER_TTL_MS)) {
        ref = saved.ref; totalCents = saved.totalCents || 0; summary = saved.items || '';
        gwTickets = saved.gwTickets || 0; gwHandle = saved.gwHandle || ''; gwHandleError = saved.gwHandleError || '';
      }
    }

    if (!ref) {
      card.innerHTML = '<div class="cos-empty"><h1>No order to show</h1><a class="cos-btn" href="shop-peptides.html">Browse the shop</a></div>';
      return true;
    }
    // Giveaway confirmation: how many tickets this order earned, and whether a
    // display name is already on the wheel (set at checkout) or still to be set.
    var gwBlock = '';
    if (gwTickets > 0) {
      var line = gwHandle
        ? 'You are on the live wheel as <strong>' + esc(gwHandle) + '</strong>.'
        : gwHandleError === 'taken'
          ? 'That display name is already taken. Tap here to pick another and get on the wheel.'
          : 'Set a display name to see yourself on the wheel.';
      gwBlock =
        '<a class="cos-gw" href="giveaway.html">' +
          '<span class="cos-gw-ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8"/><path d="M2 7h20v5H2z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7Z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7Z"/></svg></span>' +
          '<span class="cos-gw-t"><strong>You earned ' + gwTickets + ' giveaway ' + (gwTickets === 1 ? 'ticket' : 'tickets') + '</strong><span>' + line + ' See the live $500 wheel.</span></span>' +
          '<span class="cos-gw-go">&rsaquo;</span></a>';
    }
    var bank = cfg().bank || {};
    var msg = 'Hi Peptide Cartel, I have just placed an order and would like to confirm it.\n\n' +
      'Reference: ' + ref + '\n' + (summary ? 'Items: ' + summary + '\n' : '') +
      'Total: ' + fmt(totalCents) + ' AUD\nPayment: Bank transfer';
    card.innerHTML =
      '<div class="cos-ic">&#10003;</div>' +
      '<p class="cos-eyebrow">Order confirmation</p>' +
      '<h1 class="cos-h1">Order received</h1>' +
      '<p class="cos-lead">Thank you. Complete your bank transfer below and your order ships once payment is verified.</p>' +
      '<p class="cos-ref">Reference: <strong>' + esc(ref) + '</strong></p>' +
      gwBlock +
      '<div class="cos-bank"><div class="cos-bank-head">Bank transfer details</div>' + bankRows(bank, totalCents, ref) +
        '<p class="cos-bank-note">Use your reference <strong>' + esc(ref) + '</strong> as the transfer description. Orders are processed only after payment is verified. Processing time is 1 to 2 business days.</p></div>' +
      '<a class="cos-wa" data-cta="WhatsApp: order confirmation" href="' + waHref(msg) + '" target="_blank" rel="noopener">' +
        '<svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2z"/></svg>' +
        ' Confirm your order on WhatsApp</a>' +
      '<p class="cos-wa-note">Jump into our live chat and we will confirm your order and get it dispatched right away.</p>' +
      '<a class="cos-cont" href="shop-peptides.html">Continue shopping</a>';
    return true;
  }

  /* copy buttons (checkout + success) */
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-copy]');
    if (!b) return;
    var text = b.getAttribute('data-copy');
    function done() { var o = b.textContent; b.textContent = 'Copied'; setTimeout(function () { b.textContent = o; }, 1500); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, done); else done();
  });

  ready(function () { initCheckout() || initSuccess(); });
})();
