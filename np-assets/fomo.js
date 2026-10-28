/* =====================================================================
   np-assets/fomo.js, the Peptide Cartel recent-purchase social proof popup.
   Loaded site-wide (defer) via build-shared COMMERCE_JS.

   Shows cold, bank-transfer traffic that orders are happening: a small,
   clean card bottom-left (clear of the bottom-right WhatsApp bubble) that
   reads "Jack from NSW / purchased Retatrutide 10mg / 12 min ago, verified".
   The whole card is clickable through to that product. An X dismisses it and
   the choice is remembered in localStorage, so once a visitor closes it the
   popups never come back on that device.

   HONESTY MODEL: the PRODUCTS and their IMAGES are REAL (read live from
   window.NP_SHOP, the same catalogue the shop + cart use). The names, states
   and timings are generated social proof while order volume is low. Wording is
   "purchased", Australian English, no em or en dashes anywhere. Designed to
   shift to real orders later: feed real recent orders into buildFeed(realOrders)
   and they take priority, generated rows only pad the feed out.

   KILL SWITCH: set ENABLED = false to turn the whole thing off instantly.
   Never shown on the checkout page (never distract at the point of purchase).
   ===================================================================== */
(function () {
  'use strict';
  if (window.NPFomo) return;                       // never initialise twice

  /* ---- config (timing from CRO research: present but deliberately "not
     frequent"; ProveSource/Omnisend/AliaPopups all point to 30-90s spacing,
     a 5-10s first delay and a low per-session cap to avoid fatigue) ---- */
  var ENABLED       = true;
  var FIRST_DELAY   = 10000;   // orient before the first card (CRO 5-10s peak)
  var VISIBLE_MS    = 5000;    // readable but unobtrusive
  var GAP_MS        = 90000;   // calm 90s between cards
  var MAX_PER_SESSION = 4;     // ~one every 90s then it stops, no nagging
  var MOBILE_GAP    = 140000;  // dial the cadence DOWN on phones
  var MOBILE_MAX    = 3;
  var GAP_JITTER    = 0.15;    // randomise each gap +/-15% so it never looks scripted
  var OFF_KEY       = 'np_fomo_off';
  var MIN_FEED      = 24;
  var MAX_MINUTES   = 600;     // oldest label = 10 hours ago

  /* Never run on the checkout flow. */
  var path = (location.pathname || '').toLowerCase();
  if (/checkout/.test(path)) return;

  var SHOP = window.NP_SHOP || { variants: {} };
  var VAR = SHOP.variants || {};
  var CFG = SHOP.config || {};
  // Cart-only add-ons (Bacteriostatic Water, the reconstitution kit add-on) have
  // no product page to land on, so they must never appear as a clickable card.
  var UPSELL = {};
  (CFG.upsells || (CFG.upsell ? [CFG.upsell] : [])).forEach(function (u) { if (u && u.id) UPSELL[u.id] = 1; });

  /* ---- shopper pool: Australian + South American first names, no accents ---- */
  var NAMES = [
    'Jack','Oliver','Noah','William','Jackson','Thomas','Charlie','Cooper',
    'Lucas','Henry','Ethan','Liam','Mason','Harrison','Hunter','Riley',
    'Sarah','Charlotte','Olivia','Amelia','Isla','Mia','Ava','Grace',
    'Chloe','Ella','Zoe','Ruby','Sophie','Matilda','Georgia','Emily','Jade',
    'Mateo','Diego','Santiago','Sebastian','Nicolas','Alejandro','Andres',
    'Tomas','Felipe','Gabriel','Rafael','Bruno','Thiago','Emiliano',
    'Valentina','Sofia','Camila','Isabella','Luciana','Mariana','Gabriela',
    'Daniela','Carolina','Antonella','Renata','Julia','Ximena'
  ];
  // Weighted toward the more populous states so the mix reads naturally.
  var STATES = ['NSW','NSW','NSW','QLD','QLD','QLD','VIC','VIC','VIC','WA','WA','SA','SA','TAS','ACT','NT'];

  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }

  /* Relative time label: "just now", "N min ago", "N hour(s) ago". */
  function formatAgo(minutes) {
    var m = Math.max(0, Math.round(minutes));
    if (m <= 0) return 'just now';
    if (m < 60) return m + ' min ago';
    var h = Math.round(m / 60);
    return h + ' hour' + (h === 1 ? '' : 's') + ' ago';
  }

  /* A minutes-ago value from just now to 10 hours. Mostly spread across the
     whole window (Josh wants it to feel completely random), with a small chance
     of "just now" and a light skew to the recent end so cards still feel live. */
  function randomMinutesAgo() {
    if (Math.random() < 0.12) return 0;                 // sometimes "just now"
    var r = Math.random();
    r = r * (0.55 + Math.random() * 0.45);              // gentle recent skew
    return Math.max(1, Math.round(r * MAX_MINUTES));
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* Build the display product pool from the live catalogue. Includes peptide
     singles, peptide Full Kits and the equipment range so the feed is a true
     mix. Every entry carries a real image and a valid product link. */
  function buildPool() {
    var pool = [];
    Object.keys(VAR).forEach(function (id) {
      var v = VAR[id] || {};
      if (!v.name || !v.img) return;
      if (UPSELL[id]) return;                                      // cart-only add-on, no page to land on
      if (typeof v.stock === 'number' && v.stock <= 0) return;   // in stock only
      var isEquip = !v.stackable;                                  // equipment = non-stackable
      var label = v.name;
      if (isEquip) {
        label = v.name;                                           // e.g. "Bacteriostatic Water 3ml"
      } else if (v.isKit) {
        label = v.name + (v.strength ? ' ' + v.strength : '') + ' Full Kit';
      } else {
        label = v.name + (v.strength ? ' ' + v.strength : '');
      }
      var href = isEquip ? 'equipment.html' : ('shop-' + (v.slug || '') + '.html');
      pool.push({ label: label, img: v.img, href: href });
    });
    return pool;
  }

  /* Build the randomised feed. Real orders (if ever supplied) come first. */
  function buildFeed(realOrders) {
    var pool = buildPool();
    var feed = (realOrders || []).slice();
    var lastName = '', lastLabel = '', guard = 0;
    while (feed.length < MIN_FEED && pool.length && guard < MIN_FEED * 6) {
      guard++;
      var p = pick(pool);
      var name = pick(NAMES);
      if (pool.length > 1 && (name === lastName || p.label === lastLabel)) continue;   // no immediate repeats
      lastName = name; lastLabel = p.label;
      feed.push({
        name: name, state: pick(STATES),
        label: p.label, img: p.img, href: p.href,
        minutesAgo: randomMinutesAgo()
      });
    }
    return feed;
  }

  /* ---- DOM ---- */
  var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  var CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  var el, imgEl, l1, l2, l3, stopped = false;
  var hideT, nextT, onVisHandler;
  function build() {
    el = document.createElement('div');
    el.className = 'npf';
    // Decorative social-proof, not essential content: kept out of the screen
    // reader announcement queue (no role=status / aria-live) so it never
    // interrupts, and hidden from AT while off screen.
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML =
      '<button type="button" class="npf-card" data-npf-go>' +
        '<span class="npf-thumb"><img alt="" width="46" height="46" loading="lazy" decoding="async">' +
          '<span class="npf-tick">' + CHECK + '</span></span>' +
        '<span class="npf-body">' +
          '<span class="npf-l1"></span>' +
          '<span class="npf-l2"></span>' +
          '<span class="npf-l3"></span>' +
        '</span>' +
      '</button>' +
      '<button type="button" class="npf-x" data-npf-close aria-label="Dismiss">' + CLOSE + '</button>';
    document.body.appendChild(el);
    imgEl = el.querySelector('img');
    l1 = el.querySelector('.npf-l1');
    l2 = el.querySelector('.npf-l2');
    l3 = el.querySelector('.npf-l3');

    el.querySelector('[data-npf-go]').addEventListener('click', function () {
      if (el._href) { try { if (window.npTrack) npTrack('fomo_click', { href: el._href }); } catch (e) {} location.href = el._href; }
    });
    el.querySelector('[data-npf-close]').addEventListener('click', function (e) {
      e.stopPropagation(); dismiss();
    });
  }

  function paint(entry) {
    if (!el) build();
    el._href = entry.href;
    imgEl.src = entry.img + '?v=3';
    l1.textContent = entry.name + ' from ' + entry.state;
    l2.innerHTML = 'purchased <strong>' + esc(entry.label) + '</strong>';
    l3.innerHTML = '<span class="npf-ago">' + esc(formatAgo(entry.minutesAgo)) + '</span>' +
                   '<span class="npf-dot" aria-hidden="true"></span>' +
                   '<span class="npf-verified">' + CHECK + ' Lab tested</span>';
  }

  /* Sit clear of any bottom-anchored UI: the gold community button (bottom-left),
     the product sticky buy bar (full width), and the WhatsApp bubble region. We
     measure whatever is actually on screen so the card never overlaps a button. */
  function clearanceBottom() {
    var need = 18;                                              // base gap from the viewport bottom
    var vh = window.innerHeight || document.documentElement.clientHeight;
    ['.community-float', '.pdp-sticky', '.wa-float'].forEach(function (sel) {
      var node = document.querySelector(sel);
      if (!node) return;
      // offsetParent is null for position:fixed elements, so test real styles.
      var cs = window.getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return;
      var r = node.getBoundingClientRect();
      if (!r.height || r.top >= vh) return;                    // off screen
      // Only elements sharing the popup's left column would collide; the full
      // width buy bar always does. (wa-float is bottom-right, ignored.)
      var overlapsLeft = r.left < 380 || sel === '.pdp-sticky';
      if (!overlapsLeft) return;
      need = Math.max(need, (vh - r.top) + 12);
    });
    return Math.round(need);
  }
  function show(entry) {
    paint(entry);
    el.style.bottom = clearanceBottom() + 'px';
    el.classList.add('show');
    el.setAttribute('aria-hidden', 'false');
  }
  function hide() {
    if (!el) return;
    el.classList.remove('show');
    el.setAttribute('aria-hidden', 'true');
  }
  function dismiss() {
    stopped = true;
    hide();
    clearTimeout(hideT); clearTimeout(nextT);
    if (onVisHandler) { document.removeEventListener('visibilitychange', onVisHandler); onVisHandler = null; }
    try { localStorage.setItem(OFF_KEY, '1'); } catch (e) {}
  }

  /* ---- run loop ---- */
  function run() {
    var feed = buildFeed();
    if (!feed.length) return;
    var isMobile = (window.matchMedia && window.matchMedia('(max-width:560px)').matches);
    var baseGap = isMobile ? MOBILE_GAP : GAP_MS;
    var cap = isMobile ? MOBILE_MAX : MAX_PER_SESSION;
    var i = 0, shown = 0;
    function jitter(ms) { return Math.round(ms * (1 - GAP_JITTER + Math.random() * GAP_JITTER * 2)); }
    function schedule(fn, ms) {
      // A backgrounded tab must not burn the session cap: if hidden, wait until
      // the tab is visible again, then resume.
      if (document.hidden) {
        onVisHandler = function () {
          if (!document.hidden) { document.removeEventListener('visibilitychange', onVisHandler); onVisHandler = null; nextT = setTimeout(fn, ms); }
        };
        document.addEventListener('visibilitychange', onVisHandler);
      } else {
        nextT = setTimeout(fn, ms);
      }
    }
    function next() {
      if (stopped || shown >= cap) return;
      show(feed[i % feed.length]);
      shown++;
      hideT = setTimeout(function () {
        if (stopped) return;
        hide();
        i++;
        schedule(next, jitter(baseGap));
      }, VISIBLE_MS);
    }
    schedule(next, FIRST_DELAY);
  }

  function boot() {
    if (!ENABLED) return;
    try { if (localStorage.getItem(OFF_KEY) === '1') return; } catch (e) {}
    if (!Object.keys(VAR).length) return;             // no catalogue, nothing to show
    run();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // preview() renders the first card immediately (QA/debug only; no-op in normal use).
  window.NPFomo = { dismiss: dismiss, buildFeed: buildFeed, preview: function () { var f = buildFeed(); if (f[0]) { stopped = false; show(f[0]); } } };
})();
