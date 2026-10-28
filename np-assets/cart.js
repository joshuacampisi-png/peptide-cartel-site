/* =====================================================================
   np-assets/cart.js, the Peptide Cartel cart. Loaded site-wide (defer).
   Reads window.NP_SHOP (np-assets/shop-data.js) for the catalogue + config,
   keeps the cart in localStorage, renders the slide-in drawer, and mirrors the
   server pricing (Stack & Save, free shipping) for display. The server reprices
   authoritatively at POST /api/order, so a tampered client value can never
   change what an order is charged.
   ===================================================================== */
(function () {
  'use strict';
  if (window.NPCart) return;              // idempotency: never initialise twice
  var SHOP = window.NP_SHOP || { config: {}, variants: {} };
  var CFG = SHOP.config || {};
  var VAR = SHOP.variants || {};
  var KEY = 'np_cart_v1';

  /* ---- state ---- */
  function read() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter(function (i) { return i && i.id && VAR[i.id] && typeof i.qty === 'number' && i.qty > 0; })
                .map(function (i) { return { id: i.id, qty: Math.max(1, Math.floor(i.qty)) }; });
    } catch (e) { return []; }
  }
  function write(items) { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {} }
  var items = read();

  /* ---- out-of-stock sweep -------------------------------------------------
     A product can go out of stock while it is already sitting in a customer's
     cart. The server blocks the sale at /api/order, but we also strip any
     now-zero-stock line from the cart on load so the customer sees it is gone
     and is told why, before they reach checkout. Only prunes KNOWN variants
     whose stock is an explicit number < 1 (unknown ids are left to read()). */
  var oosRemoved = [];
  function pruneOutOfStock() {
    var kept = [];
    for (var i = 0; i < items.length; i++) {
      var v = VAR[items[i].id];
      var stock = v && typeof v.stock === 'number' ? v.stock : null;
      if (stock !== null && stock < 1) {
        oosRemoved.push((v.name || 'An item') + (v.strength ? ' ' + v.strength : '') + (v.isKit ? ' (Full Kit)' : ''));
      } else {
        kept.push(items[i]);
      }
    }
    if (oosRemoved.length) { items = kept; write(items); }
  }
  pruneOutOfStock();

  /* ---- promo code (mirror of api/commerce/config PROMO; server reprices
     authoritatively at /api/order, so a faked code can never change the charge) ---- */
  var PROMO = { code: 'deevip', extra: 5, label: 'DEEVIP' };
  var PROMO_KEY = 'np_promo';
  var PROMO_DESC_KEY = 'np_promo_desc'; // cached descriptor for a validated review code (NOVA-XXXX)
  function getCode() { try { return (localStorage.getItem(PROMO_KEY) || '').trim(); } catch (e) { return ''; } }
  function codeIsValid(c) { return String(c || '').trim().toLowerCase() === PROMO.code; }
  // Resolve the applied code to a pricing descriptor (or null). deevip is built
  // in; a single-use review code uses the descriptor cached when it validated
  // against /api/promo/validate. The server reprices authoritatively either way.
  function currentDesc() {
    var c = getCode(); if (!c) return null;
    if (codeIsValid(c)) return { code: PROMO.code, label: PROMO.label, extra: PROMO.extra, wholeCart: false, freeShip: true };
    try { var d = JSON.parse(localStorage.getItem(PROMO_DESC_KEY) || 'null'); if (d && String(d.code || '').toUpperCase() === c.toUpperCase()) return d; } catch (e) {}
    return null;
  }
  function codeApplied() { return currentDesc(); }
  function setCode(c) { try { localStorage.setItem(PROMO_KEY, String(c || '').trim()); } catch (e) {} }
  function setDesc(d) { try { localStorage.setItem(PROMO_DESC_KEY, JSON.stringify(d)); } catch (e) {} }
  function clearCode() { try { localStorage.removeItem(PROMO_KEY); localStorage.removeItem(PROMO_DESC_KEY); } catch (e) {} }

  /* ---- money ---- */
  function centsOf(dollars) { return Math.round(Number(dollars) * 100); }
  function fmt(cents) { return '$' + (cents / 100).toFixed(2); }
  function fmtShort(cents) { return cents % 100 === 0 ? '$' + (cents / 100) : '$' + (cents / 100).toFixed(2); }

  /* Stack & Save tier resolver, mirror of api/commerce/config.stackTier. Reads
     the same tier table shipped in shop-data config, so the drawer nudge and the
     server charge can never drift. */
  function stackTier(vialCount) {
    var ss = CFG.stackSave || {};
    var tiers = (ss.enabled && ss.tiers) || [];
    var n = Math.max(0, Math.floor(Number(vialCount) || 0));
    var percentOff = 0;
    for (var i = 0; i < tiers.length; i++) { if (n >= tiers[i].vials) percentOff = tiers[i].percentOff; }
    var next = null;
    for (var j = 0; j < tiers.length; j++) {
      if (tiers[j].vials > n) { next = { vials: tiers[j].vials, addVials: tiers[j].vials - n, percentOff: tiers[j].percentOff }; break; }
    }
    return { percentOff: percentOff, next: next, atMax: !next && percentOff > 0 };
  }

  /* ---- pricing mirror (matches api/commerce/config.priceCart) ---- */
  function priced() {
    var ss = CFG.stackSave || { enabled: false }, fs = CFG.freeShipping || { enabled: false };
    var lines = items.map(function (it) {
      var v = VAR[it.id] || {};
      var unit = centsOf(v.price);
      // v.was (bundle only) = pre-sale unit price, drives the was/save strikethrough.
      var wasUnit = v.was ? centsOf(v.was) : 0;
      return { id: it.id, name: v.name, strength: v.strength, isKit: !!v.isKit, stackable: !!v.stackable, cat: v.cat || null, img: v.img, qty: it.qty, stock: v.stock, unitCents: unit, lineCents: unit * it.qty, wasUnitCents: wasUnit, wasLineCents: wasUnit * it.qty };
    });
    var subtotalCents = lines.reduce(function (s, l) { return s + l.lineCents; }, 0);
    var count = lines.reduce(function (s, l) { return s + l.qty; }, 0);
    // Stack & Save counts and discounts PEPTIDE VIALS ONLY (single or Full Kit).
    var vialCount = lines.reduce(function (s, l) { return s + (l.stackable ? l.qty : 0); }, 0);
    var stackableSubtotal = lines.reduce(function (s, l) { return s + (l.stackable ? l.lineCents : 0); }, 0);
    var tier = stackTier(vialCount);
    // deevip: extra % on the vial subtotal (when a vial is present) + free ship.
    // A review code (wholeCart): its % comes off the WHOLE merchandise subtotal
    // so it works even on an oral/equipment-only cart, and stacks with Stack &
    // Save. Mirrors config.priceCart exactly; the server reprices authoritatively.
    var desc = currentDesc();
    var codeOk = !!desc;
    var vialExtra = (codeOk && !desc.wholeCart && vialCount >= 1) ? (desc.extra || 0) : 0;
    var effectivePercent = tier.percentOff + vialExtra; // Stack & Save % on vials
    var discountCents = effectivePercent > 0 ? Math.round(stackableSubtotal * effectivePercent / 100) : 0;
    var codeWholePercent = (codeOk && desc.wholeCart) ? (desc.extra || 0) : 0;
    if (codeWholePercent > 0) discountCents += Math.round(subtotalCents * codeWholePercent / 100);
    var discountLabel = null;
    if (effectivePercent > 0) discountLabel = ss.label + ' (' + effectivePercent + '%)';
    if (codeWholePercent > 0) discountLabel = discountLabel ? (discountLabel + ' + ' + desc.label + ' ' + codeWholePercent + '%') : (desc.label + ' (' + codeWholePercent + '%)');
    // Free bac water (NICKCEO): one 3ml bac water free, only with a qualifying vial/kit.
    var freeBwId = CFG.freeBacWaterId || 'bacteriostatic-water-3ml';
    var freeBacWaterCents = 0, bacWaterInCart = false, freeBacWaterEligible = false;
    if (codeOk && desc.freeBacWater) {
      var bwLine = lines.filter(function (l) { return l.id === freeBwId; })[0];
      bacWaterInCart = !!bwLine;
      if (bwLine && vialCount >= 1) {
        var freeUnits = Math.min(bwLine.qty, vialCount); // one free per vial
        freeBacWaterCents = bwLine.unitCents * freeUnits;
        if (freeBacWaterCents > 0) {
          discountCents += freeBacWaterCents;
          var bwLabel = 'Free bac water' + (freeUnits > 1 ? ' x' + freeUnits : '');
          discountLabel = discountLabel ? (discountLabel + ' + ' + bwLabel) : bwLabel;
        }
      }
      // eligible but not yet in the cart -> prompt them to add it free
      freeBacWaterEligible = vialCount >= 1 && !bacWaterInCart;
    }
    // Free 3ml reconstitution needle: ALWAYS, one per SINGLE vial (not Full Kits).
    // ZERO the free portion of the needle line (it costs nothing) and flag it so
    // render() shows $10 struck through -> Free. Removed from the subtotal rather
    // than shown as a discount, so the cart math reads cleanly.
    var ndId = CFG.freeReconNeedleId || '3ml-reconstitution-needle';
    var singleVialCount = lines.reduce(function (s, l) { return s + ((l.stackable && !l.isKit) ? l.qty : 0); }, 0);
    var freeReconNeedleUnits = 0, freeReconNeedleCents = 0;
    if (singleVialCount >= 1) {
      var ndLine = lines.filter(function (l) { return l.id === ndId; })[0];
      if (ndLine) {
        freeReconNeedleUnits = Math.min(ndLine.qty, singleVialCount);
        freeReconNeedleCents = ndLine.unitCents * freeReconNeedleUnits;
        ndLine.freeGift = true;                      // render as a free gift line
        ndLine.wasLineCentsGift = ndLine.lineCents;  // the $10 to strike through
        ndLine.lineCents = ndLine.unitCents * (ndLine.qty - freeReconNeedleUnits); // free units removed
        subtotalCents -= freeReconNeedleCents;       // keep subtotal clean
      }
    }
    var itemsTotalCents = subtotalCents - discountCents;
    var thresholdCents = fs.enabled ? Math.round(fs.thresholdAud * 100) : Infinity;
    var codeFreeShip = codeOk && !!desc.freeShip;
    var freeShip = codeFreeShip || (fs.enabled && itemsTotalCents >= thresholdCents);
    var remainingCents = Math.max(0, thresholdCents - itemsTotalCents);
    var pct = fs.enabled && thresholdCents > 0 ? Math.min(100, Math.round(itemsTotalCents / thresholdCents * 100)) : 100;
    return { lines: lines, subtotalCents: subtotalCents, discountCents: discountCents, discountLabel: discountLabel,
             itemsTotalCents: itemsTotalCents, count: count, vialCount: vialCount, stackPercent: tier.percentOff, stackNext: tier.next, stackAtMax: tier.atMax,
             freeShip: freeShip, remainingCents: remainingCents, progressPct: (codeFreeShip ? 100 : pct),
             code: codeOk ? desc.label : null, codeExtraPercent: (codeOk ? (desc.wholeCart ? codeWholePercent : vialExtra) : 0), codeWholeCart: codeOk && desc.wholeCart, codeFreeShip: codeFreeShip,
             codeFreeBacWater: codeOk && !!desc.freeBacWater, freeBacWaterCents: freeBacWaterCents, freeBacWaterEligible: freeBacWaterEligible,
             codeGiveawayBonus: codeOk ? (Number(desc.giveawayBonus) || 0) : 0 };
  }

  /* ---- mutations ---- */
  function add(id, qty) {
    if (!VAR[id]) return;
    qty = Math.max(1, Math.floor(qty || 1));
    var ex = items.find(function (i) { return i.id === id; });
    if (ex) ex.qty += qty; else items.push({ id: id, qty: qty });
    commit();
    pulse();
    // First add of a session opens the drawer (so the cart is never a surprise
    // at checkout); later adds just pop the badge + a toast.
    var firstAdd = false;
    try { if (!sessionStorage.getItem('np_seen_cart')) { sessionStorage.setItem('np_seen_cart', '1'); firstAdd = true; } } catch (e) {}
    if (firstAdd) open(); else toast(VAR[id]);
    try { if (window.npTrack) { var _v = VAR[id]; npTrack('add_to_cart', { id: id, name: _v.name, qty: qty, valueCents: Math.round((Number(_v.price) || 0) * 100) * qty }); } } catch (e) {}
  }
  function setQty(id, qty) {
    qty = Math.floor(qty);
    if (qty <= 0) return remove(id);
    var ex = items.find(function (i) { return i.id === id; });
    if (ex) { ex.qty = qty; commit(); }
  }
  function remove(id) {
    var removed = items.find(function (i) { return i.id === id; });
    items = items.filter(function (i) { return i.id !== id; });
    commit();
    if (removed) showUndo(removed);
  }
  function clear() { items = []; commit(); }
  // Free bac water (NICKCEO): keep the cart holding exactly one free Bacteriostatic
  // Water per vial automatically while a freeBacWater code is applied, so the benefit
  // is given on EVERY vial without the customer hunting for an "add" button. Returns
  // true if it changed the cart. Mutates items + persists; never calls render itself
  // (callers render), so it cannot loop.
  function syncFreeBacWater() {
    var desc = currentDesc();
    var freeBwId = CFG.freeBacWaterId || 'bacteriostatic-water-3ml';
    if (!desc || !desc.freeBacWater || !VAR[freeBwId]) return false;
    var vialCount = items.reduce(function (s, i) { var v = VAR[i.id]; return s + ((v && v.stackable) ? i.qty : 0); }, 0);
    var bw = items.find(function (i) { return i.id === freeBwId; });
    var have = bw ? bw.qty : 0;
    var want = vialCount; // one free bac water per vial
    if (have === want) return false;
    if (want <= 0) items = items.filter(function (i) { return i.id !== freeBwId; });
    else if (bw) bw.qty = want;
    else items.push({ id: freeBwId, qty: want });
    write(items);
    return true;
  }
  // Free 3ml reconstitution needle: ALWAYS keep the cart holding exactly one free
  // needle per SINGLE peptide vial (never Full Kits, which already include recon
  // gear). No promo code needed. Mirrors syncFreeBacWater; callers render.
  function syncFreeReconNeedle() {
    var ndId = CFG.freeReconNeedleId || '3ml-reconstitution-needle';
    if (!VAR[ndId]) return false;
    var singleVialCount = items.reduce(function (s, i) { var v = VAR[i.id]; return s + ((v && v.stackable && !v.isKit) ? i.qty : 0); }, 0);
    var nd = items.find(function (i) { return i.id === ndId; });
    var have = nd ? nd.qty : 0;
    var want = singleVialCount; // one free needle per single vial
    if (have === want) return false;
    if (want <= 0) items = items.filter(function (i) { return i.id !== ndId; });
    else if (nd) nd.qty = want;
    else items.push({ id: ndId, qty: want });
    write(items);
    return true;
  }
  function commit() { syncFreeBacWater(); syncFreeReconNeedle(); write(items); render(); badge(); }

  /* ---- drawer DOM ---- */
  var root, panel, backdrop, listEl, footEl, extrasEl;
  function build() {
    root = document.createElement('div');
    root.className = 'npc-root';
    root.innerHTML =
      '<div class="npc-backdrop" data-cart-close></div>' +
      '<aside class="npc-drawer" role="dialog" aria-modal="true" aria-label="Your cart" aria-hidden="true">' +
        '<div class="npc-head"><span class="npc-title">Your cart <span class="npc-headcount"></span></span>' +
          '<button class="npc-x" type="button" data-cart-close aria-label="Close cart">&times;</button></div>' +
        '<div class="npc-scroll">' +
          '<div class="npc-ship" data-ship></div>' +
          '<div class="npc-items" data-items></div>' +
          '<div class="npc-empty" data-empty hidden><div class="npc-empty-ic">🧪</div><p>Your cart is empty.</p><a class="npc-browse" href="shop-peptides.html">Browse peptides</a></div>' +
          '<div class="npc-stack" data-stack hidden></div>' +
          '<div class="npc-upsell" data-drawer-upsell></div>' +
          '<div class="npc-extras" data-extras></div>' +
        '</div>' +
        '<div class="npc-foot" data-foot></div>' +
      '</aside>';
    document.body.appendChild(root);
    panel = root.querySelector('.npc-drawer');
    backdrop = root.querySelector('.npc-backdrop');
    listEl = root.querySelector('[data-items]');
    footEl = root.querySelector('[data-foot]');
    extrasEl = root.querySelector('[data-extras]');
  }

  function open() { if (!root) build(); render(); root.classList.add('open'); panel.setAttribute('aria-hidden', 'false'); document.body.style.overflow = 'hidden'; var x = panel.querySelector('.npc-x'); if (x) x.focus(); try { sessionStorage.setItem('np_cart_open', '1'); } catch (e) {} }
  function close() { if (!root) return; root.classList.remove('open'); panel.setAttribute('aria-hidden', 'true'); document.body.style.overflow = ''; try { sessionStorage.removeItem('np_cart_open'); } catch (e) {} }
  // Mobile browsers evict a backgrounded tab (e.g. when the buyer flips to their
  // banking app) and reload it on return. The cart items live in localStorage, but
  // the OPEN drawer would otherwise close. Reopen it if it was open, so switching
  // to the bank and back lands them right back on their cart. Never on the checkout
  // pages (would cover the form) and never for an empty cart.
  function onCheckoutPage() { return (location.pathname || '').toLowerCase().indexOf('checkout') !== -1; }
  function maybeReopenCart() {
    try {
      if (sessionStorage.getItem('np_cart_open') !== '1') return;
      if (onCheckoutPage() || !items.length) return;
      if (root && root.classList.contains('open')) return;
      open();
    } catch (e) {}
  }

  /* ---- render ---- */
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  /* A placed-but-unpaid order the customer may be coming back to pay. checkout.js
     saves it as 'np_last_order' (14 day TTL). If they left to do the bank transfer
     and returned to an empty cart, this lets them jump straight back to their
     payment details instead of thinking the order vanished. */
  function pendingOrder() {
    try {
      var o = JSON.parse(localStorage.getItem('np_last_order') || 'null');
      if (!o || !o.ref) return null;
      if (o.placedAt && (Date.now() - o.placedAt) > 7 * 24 * 60 * 60 * 1000) return null; // 7 days
      return o;
    } catch (e) { return null; }
  }
  function pendingOrderHtml(o) {
    var url = 'checkout-success.html?ref=' + encodeURIComponent(o.ref)
      + (o.totalCents != null ? '&total=' + o.totalCents : '')
      + (o.items ? '&items=' + encodeURIComponent(o.items) : '');
    var due = (o.totalCents != null) ? (fmt(o.totalCents) + ' to pay by bank transfer') : 'View your payment details';
    return '<a href="' + url + '" style="display:block;text-align:left;text-decoration:none;background:#f3faf5;border:1px solid #cfe7d8;border-radius:14px;padding:14px 16px;margin:0 0 16px;color:#0c3b28">'
      + '<div style="font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#157a42;margin-bottom:3px">Pending order</div>'
      + '<div style="font-weight:800;font-size:15px">' + esc(o.ref) + '</div>'
      + '<div style="font-size:13px;color:#3a4b43;margin-top:2px">' + due + '</div>'
      + '<div style="font-weight:800;font-size:13px;color:#157a42;margin-top:8px">View payment details &rsaquo;</div></a>';
  }
  function lineName(l) { return esc(l.name) + (l.strength ? ' <span class="npc-str">' + esc(l.strength) + '</span>' : '') + (l.isKit ? ' <span class="npc-kit">Full Kit</span>' : ''); }

  /* Stack & Save drawer nudge. Returns the inner HTML and toggles the wrapper's
     hidden state. Shown only once there is at least one peptide vial in the cart;
     equipment/water/kit-add-on never count. */
  var STACK_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2 2 7l10 5 10-5-10-5z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/></svg>';
  var STACK_TICK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  /* Payment + delivery trust marks for the cart footer. Rendered as uniform
     white rounded badges (Australia Post is its brand red) so they read as real
     payment logos, not clip art. Kept as self-contained SVG so there is no image
     dependency and they render identically everywhere. */
  var PAY_VISA    = '<svg class="npc-pb" viewBox="0 0 48 30" role="img" aria-label="Visa"><rect x=".5" y=".5" width="47" height="29" rx="5" fill="#fff" stroke="#e3e8ee"/><text x="24" y="20.5" text-anchor="middle" font-family="\'Plus Jakarta Sans\',Arial,sans-serif" font-size="13.5" font-weight="800" font-style="italic" fill="#1434CB" letter-spacing=".4">VISA</text></svg>';
  var PAY_MC      = '<svg class="npc-pb" viewBox="0 0 48 30" role="img" aria-label="Mastercard"><rect x=".5" y=".5" width="47" height="29" rx="5" fill="#fff" stroke="#e3e8ee"/><circle cx="20.5" cy="15" r="7.2" fill="#EB001B"/><circle cx="27.5" cy="15" r="7.2" fill="#F79E1B" fill-opacity=".88"/></svg>';
  var PAY_PAYID   = '<svg class="npc-pb npc-pb-w" viewBox="0 0 56 30" role="img" aria-label="PayID"><rect x=".5" y=".5" width="55" height="29" rx="5" fill="#fff" stroke="#e3e8ee"/><text x="28" y="20" text-anchor="middle" font-family="\'Plus Jakarta Sans\',Arial,sans-serif" font-size="13" font-weight="800"><tspan fill="#0b3b3f">Pay</tspan><tspan fill="#12787e">ID</tspan></text></svg>';
  var PAY_AUSPOST = '<svg class="npc-pb npc-pb-w" viewBox="0 0 56 30" role="img" aria-label="Australia Post"><rect width="56" height="30" rx="5" fill="#DC1928"/><text x="28" y="19.5" text-anchor="middle" font-family="\'Plus Jakarta Sans\',Arial,sans-serif" font-size="11" font-weight="800" fill="#fff" letter-spacing=".2">auspost</text></svg>';
  var LOCK_SVG    = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
  var TRUCK_SVG   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"/><path d="M16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>';

  function renderStack(p, wrap) {
    var ss = CFG.stackSave || {};
    if (!ss.enabled || !p.vialCount) { if (wrap) wrap.hidden = true; return ''; }
    if (wrap) wrap.hidden = false;
    var maxVials = ss.maxVials || 4;
    var tiers = ss.tiers || [];
    var maxPct = tiers.length ? tiers[tiers.length - 1].percentOff : 20;
    var filled = Math.min(p.vialCount, maxVials);
    var pips = '';
    for (var i = 1; i <= maxVials; i++) { pips += '<i class="' + (i <= filled ? 'on' : '') + '"></i>'; }
    // With deevip applied, every displayed tier percent carries the extra 5% so
    // the nudge, the discount row and the code chip all tell one consistent story.
    var boost = p.codeExtraPercent || 0;
    var curPct = p.stackPercent + boost;
    var pct, msg;
    if (p.stackAtMax) {
      pct = curPct + '% off';
      msg = '<strong>Maximum ' + curPct + '% off unlocked.</strong> Applied to every vial in your cart.';
    } else {
      var n = p.stackNext || { addVials: 1, percentOff: maxPct };
      var vialWord = n.addVials > 1 ? 'vials' : 'vial';
      var nextPct = n.percentOff + boost;
      if (curPct > 0) {
        pct = curPct + '% off';
        msg = '<strong>' + curPct + '% off applied.</strong> Add <strong>' + n.addVials + ' more ' + vialWord + '</strong> to reach <strong>' + nextPct + '% off</strong>.';
      } else {
        pct = 'Save up to ' + (maxPct + boost) + '%';
        msg = 'Add <strong>' + n.addVials + ' more ' + vialWord + '</strong> to unlock <strong>' + nextPct + '% off</strong> your vials.';
      }
    }
    return '<div class="npc-stack-card' + (p.stackAtMax ? ' is-max' : '') + '">' +
      '<div class="npc-stack-top">' +
        '<span class="npc-stack-eyebrow">' + (p.stackAtMax ? STACK_TICK : STACK_ICON) + ' Stack &amp; Save</span>' +
        '<span class="npc-stack-pct">' + pct + '</span>' +
      '</div>' +
      '<div class="npc-stack-msg">' + msg + '</div>' +
      '<div class="npc-stack-pips">' + pips + '</div>' +
    '</div>';
  }

  function render() {
    syncFreeBacWater(); // keep one free bac water per vial while NICKCEO is applied
    syncFreeReconNeedle(); // ALWAYS keep one free recon needle per single vial
    if (!root) return;
    var p = priced();
    var headcount = root.querySelector('.npc-headcount');
    if (headcount) headcount.textContent = p.count ? '(' + p.count + ')' : '';
    var emptyEl = root.querySelector('[data-empty]');
    var shipEl = root.querySelector('[data-ship]');
    var stackEl = root.querySelector('[data-stack]');
    var upsellEl = root.querySelector('[data-drawer-upsell]');

    if (!p.lines.length) {
      listEl.innerHTML = '';
      if (emptyEl) {
        var po = pendingOrder();
        emptyEl.innerHTML = (po ? pendingOrderHtml(po) : '')
          + '<div class="npc-empty-ic">🧪</div><p>Your cart is empty.</p><a class="npc-browse" href="shop-peptides.html">Browse peptides</a>';
        emptyEl.hidden = false;
      }
      if (shipEl) shipEl.innerHTML = '';
      if (stackEl) { stackEl.innerHTML = ''; stackEl.hidden = true; }
      if (upsellEl) upsellEl.innerHTML = '';
      if (extrasEl) extrasEl.innerHTML = '';
      footEl.innerHTML = '';
      return;
    }
    if (emptyEl) emptyEl.hidden = true;

    // Stack & Save nudge: progress toward the next vial tier, or the unlocked
    // state at the cap. Vials only (single or Full Kit); hidden with 0 vials.
    if (stackEl) stackEl.innerHTML = renderStack(p, stackEl);

    // free-shipping progress
    if (shipEl) {
      if (p.freeShip) {
        shipEl.innerHTML = '<div class="npc-ship-bar unlocked"><span>&#10003; Free Express shipping unlocked</span><div class="npc-track"><i style="width:100%"></i></div></div>';
      } else {
        shipEl.innerHTML = '<div class="npc-ship-bar"><span>' + fmtShort(p.remainingCents) + ' away from free Express shipping</span><div class="npc-track"><i style="width:' + p.progressPct + '%"></i></div></div>';
      }
    }

    // line items. A line with wasLineCents (the Spring Stack bundle) shows a
    // Save chip under the name and the was price struck through above the now price.
    listEl.innerHTML = p.lines.map(function (l) {
      // Free gift line (auto-added 3ml reconstitution needle): shows a "Free gift"
      // badge and $10 struck through -> Free, with no qty or remove controls (it is
      // automatic, one per single vial).
      if (l.freeGift) {
        return '<div class="npc-item npc-item-gift" data-id="' + esc(l.id) + '">' +
          '<img class="npc-thumb" src="' + esc(l.img) + '?v=4" alt="" width="54" height="54" loading="lazy">' +
          '<div class="npc-item-main"><div class="npc-item-name">' + esc(l.name) + (l.qty > 1 ? ' &times;' + l.qty : '') + '</div>' +
            '<div class="npc-gift-tag">&#127873; Free gift with your vial</div></div>' +
          '<div class="npc-item-price"><s class="npc-was">' + fmt(l.wasLineCentsGift || l.lineCents) + '</s><span class="npc-free">FREE</span></div>' +
        '</div>';
      }
      var onSale = l.wasLineCents > l.lineCents;
      var saveChip = '', wasStrike = '';
      if (onSale) {
        var saveCents = l.wasLineCents - l.lineCents;
        var pct = Math.round(saveCents / l.wasLineCents * 100);
        saveChip = '<div class="npc-save">Save ' + fmt(saveCents) + ' &middot; ' + pct + '% off</div>';
        wasStrike = '<s class="npc-was">' + fmt(l.wasLineCents) + '</s>';
      }
      return '<div class="npc-item' + (onSale ? ' npc-item-sale' : '') + '" data-id="' + esc(l.id) + '">' +
        '<img class="npc-thumb' + (onSale ? ' npc-thumb-wide' : '') + '" src="' + esc(l.img) + '?v=4" alt="" width="54" height="54" loading="lazy">' +
        '<div class="npc-item-main"><div class="npc-item-name">' + lineName(l) + '</div>' + saveChip +
          '<div class="npc-qty"><button type="button" class="npc-q" data-dec aria-label="Decrease quantity">&minus;</button>' +
          '<span class="npc-qn">' + l.qty + '</span>' +
          '<button type="button" class="npc-q" data-inc aria-label="Increase quantity">+</button>' +
          '<button type="button" class="npc-rm" data-rm>Remove</button></div></div>' +
        '<div class="npc-item-price">' + wasStrike + '<span class="npc-now">' + fmt(l.lineCents) + '</span></div>' +
      '</div>';
    }).join('');

    // upsells: shown when the cart holds a single vial with no kit (they have a
    // vial but nothing to reconstitute it with). Bac Water + the $95 Full Kit.
    if (upsellEl) {
      var ups = CFG.upsells || (CFG.upsell ? [CFG.upsell] : []);
      var upIds = CFG.upsellIds || ups.map(function (u) { return u.id; });
      var hasLoneVial = items.some(function (i) { var v = VAR[i.id]; return v && !v.isKit && upIds.indexOf(i.id) === -1; });
      var html = '';
      if (hasLoneVial) {
        ups.forEach(function (up) {
          if (items.some(function (i) { return i.id === up.id; })) return; // already in cart
          var priceHtml;
          if (up.valueAud && up.valueAud > up.price) {
            var saveC = centsOf(up.valueAud) - centsOf(up.price);
            priceHtml = '<s>' + fmtShort(centsOf(up.valueAud)) + '</s> <b>' + fmtShort(centsOf(up.price)) + '</b> <span class="npc-up-save">Save ' + fmtShort(saveC) + '</span>';
          } else {
            priceHtml = '<b>' + fmtShort(centsOf(up.price)) + '</b>';
          }
          var noteHtml = up.note ? '<span class="npc-up-note">' + esc(up.note) + '</span>' : '';
          var whatHtml = (up.includes && up.includes.length)
            ? '<details class="npc-up-what"><summary>What’s in the kit</summary><ul>' +
                up.includes.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') +
              '</ul></details>'
            : '';
          html += '<div class="npc-up"><img src="' + esc(up.img) + '?v=6" alt="" width="40" height="40">' +
            '<div class="npc-up-t"><strong>Add ' + esc(up.name) + '</strong>' + noteHtml + '<span>' + esc(up.blurb) + '</span>' + whatHtml + '<span class="npc-up-price">' + priceHtml + '</span></div>' +
            '<button type="button" class="npc-up-add" data-add data-id="' + esc(up.id) + '">Add</button></div>';
        });
        if (html) html = '<p class="npc-up-head">Complete your setup</p>' + html;
      }
      upsellEl.innerHTML = html;
    }

    // footer totals + checkout. Shipping is a flat $10 Australia wide (free over
    // the threshold), and it is folded into the total, matching the checkout.
    var methods = (CFG.shipping && CFG.shipping.methods) || [{ key: 'standard', priceAud: 10 }];
    var stdM = methods.filter(function (m) { return m.key === 'standard'; })[0] || methods[0];
    var expM = methods.filter(function (m) { return m.key === 'express'; })[0] || methods[methods.length - 1];
    var shipCents = p.freeShip ? 0 : Math.round(stdM.priceAud * 100); // drawer shows the cheapest (Standard); exact method chosen at checkout
    var grand = p.itemsTotalCents + shipCents;
    var threshold = (CFG.freeShipping && CFG.freeShipping.thresholdAud) || 250;
    // promo code: an applied chip, or the input to enter one
    var promoHtml;
    if (p.code) {
      promoHtml = '<div class="npc-promo is-on">' +
        '<span class="npc-promo-tick">' + STACK_TICK + '</span>' +
        '<span class="npc-promo-txt"><strong>' + esc(p.code) + ' applied</strong>' +
          '<span>' + (p.codeWholeCart
            ? (p.codeExtraPercent + '% off your order' + (p.codeFreeShip ? ' plus free Express shipping' : ''))
            : ('Free Express shipping' + (p.codeExtraPercent ? ' plus ' + p.codeExtraPercent + '% extra off your vials' : '') + (p.codeFreeBacWater ? ' plus a free bac water with any vial' : '') + (p.codeGiveawayBonus ? ' plus ' + p.codeGiveawayBonus + ' giveaway tickets' : ''))) + '</span></span>' +
        '<button type="button" class="npc-promo-x" data-promo-remove aria-label="Remove code">&times;</button>' +
      '</div>';
    } else {
      promoHtml = '<div class="npc-promo">' +
        '<div class="npc-promo-row">' +
          '<input type="text" class="npc-promo-in" data-promo-input placeholder="Discount code" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Discount code">' +
          '<button type="button" class="npc-promo-apply" data-promo-apply>Apply</button>' +
        '</div>' +
        '<p class="npc-promo-msg" data-promo-msg hidden></p>' +
      '</div>';
    }
    // Community giveaway tickets: 1 per peptide vial, 2 per Full Kit (mirrors the
    // server). Shown as a live banner that links to the public spin wheel.
    var gw = CFG.giveaway;
    var gwTix = 0, gwBig = false;
    if (gw && gw.active) {
      var gwStackCents = 0;
      gwTix = p.lines.reduce(function (s, l) {
        var per = l.stackable ? (l.isKit ? (gw.entriesPerKit || 2) : (gw.entriesPerVial || 1))
          : (l.cat === 'Oral Tablets' ? (gw.entriesPerTablet || 1) : 0);
        if (per <= 0) return s;
        gwStackCents += l.lineCents;
        return s + per * l.qty;
      }, 0);
      // Big-order bonus: peptide subtotal over the threshold doubles the tickets.
      if (gw.bigOrderThresholdCents && gwStackCents > gw.bigOrderThresholdCents) {
        gwTix *= (gw.bigOrderMultiplier || 1); gwBig = true;
      }
    }
    // A code can add bonus giveaway entries (e.g. JOEYVIP = +5), on top of the
    // per item tickets. Shown in the same banner so the buyer sees the full count.
    var gwBonus = (gw && gw.active) ? (p.codeGiveawayBonus || 0) : 0;
    var gwTotal = gwTix + gwBonus;
    var giveawayHtml = (gw && gw.active && gwTotal > 0)
      ? '<a class="npc-giveaway" href="giveaway.html">' +
          '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v14"/></svg>' +
          '<span class="npc-gw-t"><strong>' + gwTotal + ' giveaway ' + (gwTotal === 1 ? 'ticket' : 'tickets') + (gwBig ? ' (2x bonus)' : '') + '</strong>' +
            '<span>' + (gwBonus ? ('includes ' + gwBonus + ' from ' + esc(p.code || 'your code') + ' &middot; ') : '') + 'into the ' + esc(gw.prizeLabel || '$500') + ' draw</span></span>' +
          '<span class="npc-gw-go">&rsaquo;</span></a>'
      : '';
    // Free bac water prompt: code applied, a qualifying vial/kit is in the cart, but
    // no bac water yet. One click adds the free 3ml bac water.
    var freeBwId = CFG.freeBacWaterId || 'bacteriostatic-water-3ml';
    var freeBwHtml = p.freeBacWaterEligible
      ? '<button type="button" class="npc-freebw" data-add data-id="' + esc(freeBwId) + '">' +
          '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8"/><path d="M2 7h20v5H2z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7Z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7Z"/></svg>' +
          '<span class="npc-freebw-t"><strong>Add a FREE bac water to your order</strong><span>Your code includes a free Bacteriostatic Water 3ml with any vial purchased.</span></span>' +
          '<span class="npc-freebw-add">Add it free</span></button>'
      : '';
    var rows = '<div class="npc-row"><span>Subtotal</span><span>' + fmt(p.subtotalCents) + '</span></div>';
    if (p.discountCents > 0) rows += '<div class="npc-row npc-row-save"><span>' + esc(p.discountLabel) + '</span><span>&minus;' + fmt(p.discountCents) + '</span></div>';
    rows += '<div class="npc-row"><span>Shipping</span><span>' + (p.freeShip ? '<b class="npc-free">Free</b>' : 'from ' + fmt(shipCents)) + '</span></div>';
    rows += '<div class="npc-row npc-total"><span>Total</span><span>' + fmt(grand) + '</span></div>';
    // Value-add banners + promo live in the SCROLL area (below the products) so the
    // fixed footer stays small and the product list keeps the room to be seen.
    if (extrasEl) extrasEl.innerHTML = giveawayHtml + freeBwHtml + promoHtml;
    // Lean fixed footer: just the money summary + checkout + a compact trust strip.
    footEl.innerHTML = rows +
      '<p class="npc-shipnote">' + (p.freeShip ? '&#10003; Free Express shipping, Australia wide.' : 'Standard ' + fmtShort(centsOf(stdM.priceAud)) + ' or Express ' + fmtShort(centsOf(expM.priceAud)) + ', free over ' + fmtShort(centsOf(threshold)) + '.') + '</p>' +
      '<a class="npc-checkout" href="checkout.html">Checkout ' + fmt(grand) + '</a>' +
      '<div class="npc-trust npc-trust-slim">' +
        '<div class="npc-pay" role="img" aria-label="Visa, Mastercard, PayID and Australia Post">' + PAY_VISA + PAY_MC + PAY_PAYID + PAY_AUSPOST + '</div>' +
        '<span class="npc-trust-b">' + LOCK_SVG + '<span>Secure checkout &middot; same day dispatch before 11am</span></span>' +
      '</div>';
  }

  /* ---- promo code apply / remove / celebrate ---- */
  function applyPromo() {
    var input = root && root.querySelector('[data-promo-input]');
    var msg = root && root.querySelector('[data-promo-msg]');
    var btn = root && root.querySelector('[data-promo-apply]');
    var raw = input ? String(input.value || '').trim() : '';
    if (!raw) return;
    function showErr() {
      if (btn) { btn.disabled = false; btn.textContent = 'Apply'; }
      if (msg) { msg.textContent = 'That code is not valid. Please check and try again.'; msg.hidden = false; }
      if (input) { input.classList.add('is-err'); input.focus(); }
    }
    // deevip is validated locally (mirrors the server); any other code is checked
    // with the server so single-use review codes (NOVA-XXXX) apply cleanly.
    if (codeIsValid(raw)) {
      setCode(PROMO.code); render(); celebrate();
      try { if (window.npTrack) npTrack('promo_applied', { code: PROMO.label }); } catch (e) {}
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = '...'; }
    fetch('/api/promo/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: raw }) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.valid) { showErr(); return; }
        var desc = { code: raw.toUpperCase(), label: d.label || raw.toUpperCase(), extra: d.extraStackPercent || 0, wholeCart: !!d.wholeCart, freeShip: !!d.freeShipping, freeBacWater: !!d.freeBacWater, giveawayBonus: Number(d.giveawayBonusTickets) || 0 };
        setCode(raw); setDesc(desc); render(); celebrate(desc);
        try { if (window.npTrack) npTrack('promo_applied', { code: desc.label }); } catch (e) {}
      })
      .catch(function () { showErr(); });
  }
  function removePromo() {
    // If the removed code was giving free bac water, take those auto-added free
    // waters back out so the customer is never silently charged for them.
    var hadFreeBw = false; try { var d = currentDesc(); hadFreeBw = !!(d && d.freeBacWater); } catch (e) {}
    clearCode();
    if (hadFreeBw) { var freeBwId = CFG.freeBacWaterId || 'bacteriostatic-water-3ml'; items = items.filter(function (i) { return i.id !== freeBwId; }); write(items); }
    render(); badge();
  }

  // Full-screen "unlock" celebration when a valid code is applied.
  var celebEl;
  function celebrate(desc) {
    desc = desc || { label: PROMO.label, extra: PROMO.extra, wholeCart: false, freeShip: true };
    if (!celebEl) { celebEl = document.createElement('div'); celebEl.className = 'npc-celeb'; document.body.appendChild(celebEl); }
    var confetti = '';
    var cols = ['#12787e', '#46abb0', '#e3b23c', '#86c8cc', '#0b3b3f'];
    for (var i = 0; i < 26; i++) {
      var left = Math.round((i * 3.7 + (i % 5) * 4) % 100);
      var delay = ((i % 7) * 90);
      var dur = 1600 + (i % 6) * 220;
      var col = cols[i % cols.length];
      var rot = (i % 2 ? '' : '-') + (140 + (i % 5) * 40) + 'deg';
      confetti += '<i style="left:' + left + '%;background:' + col + ';animation-delay:' + delay + 'ms;animation-duration:' + dur + 'ms;--r:' + rot + '"></i>';
    }
    // Build the perk list from the code's ACTUAL benefits, so each code shows only
    // what it really gives (no phantom "0% off" or "stacks" lines for codes that
    // only do free shipping / giveaway tickets).
    var perks = [];
    if (desc.wholeCart && (desc.extra || 0) > 0) {
      perks.push('<strong>' + desc.extra + '% off</strong> your entire order');
      perks.push('Stacks on top of <strong>Stack &amp; Save</strong> on your vials');
    } else if ((desc.extra || 0) > 0) {
      perks.push('<strong>An extra ' + desc.extra + '% off</strong> every Stack &amp; Save tier');
      perks.push('Stacks with your vials, up to <strong>25% off</strong>');
    }
    if (desc.freeShip) perks.push('<strong>Free Express shipping</strong> on your order');
    if (desc.freeBacWater) perks.push('A <strong>free bac water</strong> with any vial');
    if ((desc.giveawayBonus || 0) > 0) perks.push('<strong>' + desc.giveawayBonus + ' extra ' + (desc.giveawayBonus === 1 ? 'entry' : 'entries') + '</strong> into the monthly giveaway');
    if (!perks.length) perks.push('Your code has been applied');
    var perksHtml = perks.map(function (p) { return '<li>' + STACK_TICK + '<span>' + p + '</span></li>'; }).join('');

    celebEl.innerHTML =
      '<div class="npc-celeb-bd" data-celeb-close></div>' +
      '<div class="npc-celeb-confetti" aria-hidden="true">' + confetti + '</div>' +
      '<div class="npc-celeb-card" role="dialog" aria-modal="true" aria-label="Code applied">' +
        '<div class="npc-celeb-ring"><span class="npc-celeb-ic">' + STACK_TICK + '</span></div>' +
        '<p class="npc-celeb-eyebrow">Code ' + esc(desc.label) + ' unlocked</p>' +
        '<h3 class="npc-celeb-h">Congratulations</h3>' +
        '<p class="npc-celeb-sub">Your code has been applied. You now get</p>' +
        '<ul class="npc-celeb-list">' + perksHtml + '</ul>' +
        '<button type="button" class="npc-celeb-cta" data-celeb-close>Let\'s go</button>' +
      '</div>';
    void celebEl.offsetWidth; celebEl.classList.add('show'); document.body.style.overflow = 'hidden';
  }
  function closeCeleb() {
    if (!celebEl) return;
    celebEl.classList.remove('show');
    // Keep scroll locked if the cart drawer is still open; otherwise restore it.
    document.body.style.overflow = (root && root.classList.contains('open')) ? 'hidden' : '';
  }

  /* ---- badge + feedback ---- */
  function badge() {
    var n = items.reduce(function (s, i) { return s + i.qty; }, 0);
    [].forEach.call(document.querySelectorAll('[data-cart-count]'), function (el) {
      el.textContent = n;
      el.hidden = n === 0;
    });
  }
  function flashAdded(btn) {
    if (btn._flashing) return;
    btn._flashing = true;
    var orig = btn.innerHTML;
    btn.classList.add('is-added');
    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg><span>Added</span>';
    setTimeout(function () { btn.classList.remove('is-added'); btn.innerHTML = orig; btn._flashing = false; }, 1300);
  }
  function pulse() {
    [].forEach.call(document.querySelectorAll('.cart-btn'), function (b) {
      b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
    });
  }
  var toastEl;
  function toast(v) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'npc-toast'; document.body.appendChild(toastEl); }
    toastEl.innerHTML = '<span class="npc-toast-ic">&#10003;</span> Added <strong>' + esc(v.name) + (v.strength ? ' ' + esc(v.strength) : '') + (v.isKit ? ' (Full Kit)' : '') + '</strong>';
    toastEl.classList.remove('show'); void toastEl.offsetWidth; toastEl.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }

  // Out-of-stock notice: shown once on load when a now-unavailable line was
  // stripped from the cart, so the customer knows why it vanished.
  var oosEl;
  function oosNotice(names) {
    if (!names || !names.length) return;
    if (!oosEl) { oosEl = document.createElement('div'); oosEl.className = 'npc-oos'; document.body.appendChild(oosEl); }
    var label = names.length === 1 ? esc(names[0]) : (names.length + ' items');
    oosEl.innerHTML = '<span class="npc-oos-ic">&#9888;</span><span><strong>' + label + '</strong> ' +
      (names.length === 1 ? 'is now out of stock' : 'are now out of stock') + ' and has been removed from your cart.</span>' +
      '<button type="button" class="npc-oos-x" aria-label="Dismiss">&times;</button>';
    oosEl.classList.remove('show'); void oosEl.offsetWidth; oosEl.classList.add('show');
    oosEl.querySelector('.npc-oos-x').onclick = function () { oosEl.classList.remove('show'); };
    clearTimeout(oosNotice._t); oosNotice._t = setTimeout(function () { if (oosEl) oosEl.classList.remove('show'); }, 9000);
  }

  // "Removed, Undo" toast: restores the exact line for 5s after a removal.
  var undoEl;
  function showUndo(removed) {
    if (!undoEl) { undoEl = document.createElement('div'); undoEl.className = 'npc-undo'; document.body.appendChild(undoEl); }
    var v = VAR[removed.id] || {};
    undoEl.innerHTML = '<span>Removed <strong>' + esc(v.name || 'item') + (v.strength ? ' ' + esc(v.strength) : '') + (v.isKit ? ' (Full Kit)' : '') + '</strong></span><button type="button" class="npc-undo-btn">Undo</button>';
    undoEl.classList.remove('show'); void undoEl.offsetWidth; undoEl.classList.add('show');
    undoEl.querySelector('.npc-undo-btn').onclick = function () {
      var ex = items.find(function (i) { return i.id === removed.id; });
      if (ex) ex.qty += removed.qty; else items.push({ id: removed.id, qty: removed.qty });
      commit(); undoEl.classList.remove('show');
    };
    clearTimeout(showUndo._t); showUndo._t = setTimeout(function () { undoEl.classList.remove('show'); }, 5000);
  }

  /* ---- PDP inline upsell slot ---- */
  function renderPdpUpsell() {
    var slot = document.querySelector('[data-upsell]');
    if (!slot || !CFG.upsell) return;
    var up = CFG.upsell;
    function paint() {
      var inCart = items.some(function (i) { return i.id === up.id; });
      slot.innerHTML = '<div class="pdp-up">' +
        '<img src="' + esc(up.img) + '?v=3" alt="' + esc(up.name) + '" width="52" height="52">' +
        '<div class="pdp-up-t"><span class="pdp-up-eyebrow">Recommended add-on</span><strong>' + esc(up.name) + '</strong>' +
          '<span class="pdp-up-note">' + esc(up.blurb) + ' ' + fmtShort(centsOf(up.price)) + '</span></div>' +
        (inCart ? '<span class="pdp-up-added">&#10003; Added</span>' : '<button type="button" class="pdp-up-add" data-add data-id="' + esc(up.id) + '">Add</button>') +
      '</div>';
    }
    paint();
    slot._paint = paint;
  }

  /* ---- events ---- */
  // "what's in the Full Kit" popover (the (i) on the kit option)
  var kitPop;
  function hideKitInfo() { if (kitPop) kitPop.classList.remove('show'); }
  function showKitInfo(anchor) {
    var inc = CFG.kitIncludes || [];
    if (!kitPop) { kitPop = document.createElement('div'); kitPop.className = 'np-kitinfo'; document.body.appendChild(kitPop); }
    kitPop.innerHTML = '<div class="np-kitinfo-h">In the Full Kit</div><ul>' + inc.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') + '</ul>';
    kitPop.style.visibility = 'hidden'; kitPop.classList.add('show');
    var r = anchor.getBoundingClientRect();
    var w = kitPop.offsetWidth, h = kitPop.offsetHeight;
    var left = Math.min(r.left, window.innerWidth - w - 10); left = Math.max(10, left);
    var top = r.bottom + 8; if (top + h > window.innerHeight - 10) top = Math.max(10, r.top - h - 8);
    kitPop.style.left = left + 'px'; kitPop.style.top = top + 'px'; kitPop.style.visibility = '';
  }

  // Novagen COA proof sheet (opened from the card's "Verified 99.x%" chip)
  var SHIELD_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>';
  var coaSheet;
  function hideCoaSheet() { if (coaSheet) { coaSheet.classList.remove('show'); document.body.style.overflow = ''; } }
  function showCoaSheet(el) {
    var name = el.getAttribute('data-name'), batch = el.getAttribute('data-batch'), purity = el.getAttribute('data-purity'), result = el.getAttribute('data-result') || 'PASS', url = el.getAttribute('data-cert');
    if (!coaSheet) { coaSheet = document.createElement('div'); coaSheet.className = 'np-sheet'; document.body.appendChild(coaSheet); }
    coaSheet.innerHTML = '<div class="np-sheet-bd" data-sheet-close></div><div class="np-sheet-panel" role="dialog" aria-modal="true" aria-label="Certificate of Analysis">' +
      '<button class="np-sheet-x" type="button" data-sheet-close aria-label="Close">&times;</button>' +
      '<div class="np-sheet-badge">' + SHIELD_SVG + ' Novagen verified</div>' +
      '<h3 class="np-sheet-h">' + esc(name) + '</h3>' +
      '<div class="np-sheet-rows"><div><span>Result</span><b class="np-sheet-pass">' + esc(result) + '</b></div><div><span>Purity</span><b>' + esc(purity) + '</b></div><div><span>Batch</span><b>' + esc(batch) + '</b></div></div>' +
      '<p class="np-sheet-note">Independently tested by Novagen Analytical Labs. Open the certificate on the lab\'s own register to verify it yourself.</p>' +
      '<a class="np-sheet-btn" href="' + esc(url) + '" target="_blank" rel="noopener">View full certificate on Novagen &rsaquo;</a>' +
    '</div>';
    void coaSheet.offsetWidth; coaSheet.classList.add('show'); document.body.style.overflow = 'hidden';
  }

  document.addEventListener('change', function (e) {
    var sel = e.target && e.target.closest && e.target.closest('.npp-strsel');
    if (!sel) return;
    var scard = sel.closest('.npp-card');
    if (!scard) return;
    var str = sel.value;
    [].forEach.call(scard.querySelectorAll('.npp-buyrow'), function (r) { r.hidden = r.getAttribute('data-str') !== str; });
    var sMedia = scard.querySelector('.npp-media[data-has-kit]');
    var sRow = scard.querySelector('.npp-buyrow:not([hidden])');
    var sSel = sRow && sRow.querySelector('.npp-cell.is-sel');
    if (sMedia && sSel) sMedia.setAttribute('data-mode', sSel.getAttribute('data-kind') === 'kit' ? 'kit' : 'single');
  });

  document.addEventListener('click', function (e) {
    var t = e.target;
    var coaBtn = t.closest && t.closest('[data-coa]');
    if (coaBtn) { e.preventDefault(); showCoaSheet(coaBtn); return; }
    if (t.closest && t.closest('[data-sheet-close]')) { hideCoaSheet(); return; }
    var info = t.closest && t.closest('[data-kitinfo]');
    if (info) { e.preventDefault(); e.stopPropagation(); if (kitPop && kitPop.classList.contains('show')) hideKitInfo(); else showKitInfo(info); return; }
    if (kitPop && kitPop.classList.contains('show') && !(t.closest && t.closest('.np-kitinfo'))) hideKitInfo();
    var opener = t.closest && t.closest('[data-cart-open]');
    if (opener) { e.preventDefault(); open(); return; }
    var closer = t.closest && t.closest('[data-cart-close]');
    if (closer) { e.preventDefault(); close(); return; }

    // promo code apply / remove / celebration close
    if (t.closest && t.closest('[data-celeb-close]')) { e.preventDefault(); closeCeleb(); return; }
    if (t.closest && t.closest('[data-promo-apply]')) { e.preventDefault(); applyPromo(); return; }
    if (t.closest && t.closest('[data-promo-remove]')) { e.preventDefault(); removePromo(); return; }

    // product-card strength chip: switch the visible buy row (works on shop + homepage)
    var strChip = t.closest && t.closest('.npp-str');
    if (strChip) {
      var scard = strChip.closest('.npp-card');
      if (scard) {
        var str = strChip.getAttribute('data-str');
        [].forEach.call(scard.querySelectorAll('.npp-str'), function (b) { var on = b === strChip; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
        [].forEach.call(scard.querySelectorAll('.npp-buyrow'), function (r) { r.hidden = r.getAttribute('data-str') !== str; });
        // keep the card image in sync with the newly-shown row's selected option
        var sMedia = scard.querySelector('.npp-media[data-has-kit]');
        var sRow = scard.querySelector('.npp-buyrow:not([hidden])');
        var sSel = sRow && sRow.querySelector('.npp-cell.is-sel');
        if (sMedia && sSel) sMedia.setAttribute('data-mode', sSel.getAttribute('data-kind') === 'kit' ? 'kit' : 'single');
      }
      return;
    }
    // product-card segmented cell (Single / Full Kit): SELECT only, never auto-add;
    // also update the Add-to-cart button's price to the selected option
    var optBtn = t.closest && t.closest('.npp-cell');
    if (optBtn && !optBtn.disabled) {
      var orow = optBtn.closest('.npp-buyrow');
      if (orow) {
        [].forEach.call(orow.querySelectorAll('.npp-cell'), function (b) { var on = b === optBtn; b.classList.toggle('is-sel', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
        var ap = orow.querySelector('.npp-add-p'); if (ap) ap.textContent = optBtn.getAttribute('data-price') || ap.textContent;
        // swap the card image: Full Kit shows vial + kit composite, Single shows the vial
        var oCard = optBtn.closest('.npp-card');
        var oMedia = oCard && oCard.querySelector('.npp-media[data-has-kit]');
        if (oMedia) oMedia.setAttribute('data-mode', optBtn.getAttribute('data-kind') === 'kit' ? 'kit' : 'single');
      }
      return;
    }
    // product-card Add to cart: add whichever cell is selected in the row
    var addRow = t.closest && t.closest('[data-add-row]');
    if (addRow && !addRow.disabled) {
      e.preventDefault();
      var arow = addRow.closest('.npp-buyrow');
      var sel = arow && arow.querySelector('.npp-cell.is-sel');
      var sid = sel && sel.getAttribute('data-id');
      if (sid) { add(sid, 1); flashAdded(addRow); }
      return;
    }

    // equipment card: pack-size chip selects the id + updates the shown price
    var eqPack = t.closest && t.closest('.eq-pack');
    if (eqPack) {
      var ecard = eqPack.closest('.eq-card');
      if (ecard) {
        [].forEach.call(ecard.querySelectorAll('.eq-pack'), function (b) { var on = b === eqPack; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
        var epr = ecard.querySelector('[data-eq-price]'); if (epr) epr.textContent = eqPack.getAttribute('data-price') || epr.textContent;
        var eab = ecard.querySelector('[data-add-eq]'); if (eab) eab.setAttribute('data-id', eqPack.getAttribute('data-id'));
      }
      return;
    }
    // equipment card: add the selected pack (or the single item) to cart
    var eqAdd = t.closest && t.closest('[data-add-eq]');
    if (eqAdd && !eqAdd.disabled) {
      e.preventDefault();
      var eid = eqAdd.getAttribute('data-id');
      if (eid) { add(eid, 1); flashAdded(eqAdd); }
      return;
    }

    // add-to-cart: PDP add (data-single/data-kit + data-kind) or drawer/PDP upsell (data-id)
    var addBtn = t.closest && t.closest('[data-add]');
    if (addBtn && !addBtn.disabled) {
      e.preventDefault();
      var id = addBtn.getAttribute('data-id');
      if (!id && addBtn.hasAttribute('data-single')) {
        var kind = addBtn.getAttribute('data-kind') || 'single';
        id = kind === 'kit' ? addBtn.getAttribute('data-kit') : addBtn.getAttribute('data-single');
      }
      if (id) { add(id, 1); if (slotRepaint) slotRepaint(); }
      return;
    }

    // qty steppers / remove inside the drawer
    var item = t.closest && t.closest('.npc-item');
    if (item) {
      var iid = item.getAttribute('data-id');
      if (t.closest('[data-inc]')) { var c = items.find(function (i) { return i.id === iid; }); setQty(iid, (c ? c.qty : 0) + 1); return; }
      if (t.closest('[data-dec]')) { var c2 = items.find(function (i) { return i.id === iid; }); setQty(iid, (c2 ? c2.qty : 0) - 1); return; }
      if (t.closest('[data-rm]')) { remove(iid); return; }
    }
  });
  function slotRepaint() { var slot = document.querySelector('[data-upsell]'); if (slot && slot._paint) slot._paint(); }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target && e.target.matches && e.target.matches('[data-promo-input]')) { e.preventDefault(); applyPromo(); return; }
    if (e.key === 'Escape') {
      if (celebEl && celebEl.classList.contains('show')) { closeCeleb(); return; }
      hideKitInfo(); hideCoaSheet(); if (root && root.classList.contains('open')) close();
    }
  });

  /* Fit each product-card name into its fixed-height box: scale the font down
     only until the full name fits (short names keep full size). Keeps every card
     the same height and never moves the button, while showing the whole name. */
  function fitNames() {
    var names = document.querySelectorAll('.npp-name a');
    [].forEach.call(names, function (a) {
      var box = a.parentNode; if (!box) return;
      a.style.fontSize = '';
      var size = parseFloat((window.getComputedStyle ? getComputedStyle(a).fontSize : '') || '16') || 16;
      var min = 10, guard = 0;
      while (a.scrollHeight > box.clientHeight && size > min && guard < 40) { size -= 0.5; a.style.fontSize = size + 'px'; guard++; }
    });
  }
  var _fitT = null;
  function fitNamesSoon() { if (_fitT) clearTimeout(_fitT); _fitT = setTimeout(fitNames, 120); }
  window.addEventListener('resize', fitNamesSoon);
  window.addEventListener('load', fitNames); // refit once webfonts have loaded
  if (document.fonts && document.fonts.ready && document.fonts.ready.then) { document.fonts.ready.then(fitNames); }

  /* ---- boot ---- */
  function boot() { build(); badge(); render(); renderPdpUpsell(); fitNames(); maybeReopenCart(); if (oosRemoved.length) oosNotice(oosRemoved); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  // Fired when the tab is restored from the back/forward cache or re-shown after
  // the OS backgrounded it (the banking-app switch). Re-assert the open drawer.
  window.addEventListener('pageshow', maybeReopenCart);

  /* ---- public API (checkout.js reads this) ---- */
  // On load, reconcile the free bac water against the saved cart + code, so a
  // returning customer (and the checkout page, which reads the same localStorage)
  // always has one free bac water per vial while NICKCEO is applied.
  try { syncFreeBacWater(); } catch (e) {}

  window.NPCart = {
    add: add, remove: remove, setQty: setQty, clear: clear, open: open, close: close,
    items: function () { return items.slice(); }, priced: priced, config: CFG, variants: VAR,
    fmt: fmt, centsOf: centsOf,
    promoCode: function () { return codeApplied() ? getCode() : ''; },
    // Apply a code programmatically (used by checkout to auto-apply a returning
    // customer's stuck affiliate code). deevip validates locally; any other code
    // needs its descriptor (code,label,extra,freeShip,freeBacWater). No celebrate
    // UI. Returns true when a code was applied.
    applyCode: function (code, desc) {
      var raw = String(code || '').trim();
      if (!raw) return false;
      if (codeIsValid(raw)) { setCode(PROMO.code); }
      else if (desc) { setCode(raw); setDesc(desc); }
      else { return false; }
      try { syncFreeBacWater(); } catch (e) {}
      try { render(); badge(); } catch (e) {}
      return true;
    },
  };
})();
