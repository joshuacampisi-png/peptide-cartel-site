/* =====================================================================
   np-assets/reviews.js - the storefront "Customer Reviews" widget.

   Renders verified-customer reviews Judge.me style: an aggregate header
   (average stars + count + a star-distribution bar) and a list of review
   cards (rating, verified badge, name or Anonymous, date, headline, body, and
   an optional photo with a click-to-zoom lightbox).

   Drop a container anywhere:
     <div data-nova-reviews data-slug="bpc-157"></div>   (a product page)
     <div data-nova-reviews></div>                         (store-wide, all products)

   Same origin as the API, so a plain fetch. Empty product sections hide
   themselves so a brand-new product never shows a bare "no reviews" block.
   On a product page with reviews it also injects AggregateRating + Review
   JSON-LD (real data only) for rich search results.
   ===================================================================== */
(function () {
  'use strict';
  var API = '/api/reviews/public';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  // Fisher-Yates shuffle (returns a new array) so reviews display in a fresh random
  // order on each load rather than the order they were submitted.
  function shuffle(arr) {
    var a = (arr || []).slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function stars(n, size) {
    n = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
    var out = '<span class="nvr-stars" style="font-size:' + (size || 15) + 'px" aria-label="' + n + ' out of 5">';
    for (var i = 1; i <= 5; i++) out += '<span class="nvr-star' + (i <= n ? ' on' : '') + '">★</span>';
    return out + '</span>';
  }
  function fmtDate(iso) {
    try {
      var d = new Date(iso);
      return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) { return ''; }
  }
  function initial(name) {
    var n = String(name || 'A').trim();
    return (n.charAt(0) || 'A').toUpperCase();
  }

  function distBar(distribution, count) {
    var rows = '';
    for (var s = 5; s >= 1; s--) {
      var c = (distribution && distribution[s]) || 0;
      var pct = count ? Math.round((c / count) * 100) : 0;
      rows += '<div class="nvr-distrow"><span class="nvr-distn">' + s + '★</span>' +
        '<span class="nvr-disttrack"><span class="nvr-distfill" style="width:' + pct + '%"></span></span>' +
        '<span class="nvr-distc">' + c + '</span></div>';
    }
    return '<div class="nvr-dist">' + rows + '</div>';
  }

  function card(r) {
    var photo = r.photo
      ? '<a class="nvr-photo" href="' + esc(r.photo) + '" data-zoom><img src="' + esc(r.photo) + '" alt="Customer photo" loading="lazy"></a>'
      : '';
    var badge = r.verified ? '<span class="nvr-verified" title="Verified customer">✓ Verified customer</span>' : '';
    var title = r.title ? '<div class="nvr-title">' + esc(r.title) + '</div>' : '';
    var body = r.body ? '<p class="nvr-body">' + esc(r.body) + '</p>' : '';
    return '<article class="nvr-card">' +
      '<div class="nvr-head"><span class="nvr-avatar">' + esc(initial(r.name)) + '</span>' +
      '<div class="nvr-who"><span class="nvr-name">' + esc(r.name || 'Anonymous') + '</span>' + badge + '</div></div>' +
      '<div class="nvr-rating">' + stars(r.rating, 15) + '</div>' +
      title + body + photo +
      '</article>';
  }

  function injectSchema(slug, data) {
    if (!slug || !data.count) return;
    try {
      var prod = document.querySelector('[data-nova-product-name]');
      var name = prod ? prod.getAttribute('data-nova-product-name') : null;
      if (!name) return;
      var node = {
        '@context': 'https://schema.org', '@type': 'Product', name: name,
        aggregateRating: { '@type': 'AggregateRating', ratingValue: data.average, reviewCount: data.count, bestRating: 5, worstRating: 1 },
        review: data.reviews.slice(0, 5).map(function (r) {
          return {
            '@type': 'Review', reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5 },
            author: { '@type': 'Person', name: r.name || 'Anonymous' },
            datePublished: (r.date || '').slice(0, 10),
            reviewBody: r.body || r.title || ''
          };
        })
      };
      var s = document.createElement('script');
      s.type = 'application/ld+json';
      s.setAttribute('data-nova-review-schema', '1');
      s.textContent = JSON.stringify(node);
      document.head.appendChild(s);
    } catch (e) {}
  }

  function lightbox(src) {
    var ov = document.createElement('div');
    ov.className = 'nvr-lightbox';
    ov.innerHTML = '<img src="' + esc(src) + '" alt="Customer photo"><button class="nvr-lbx" aria-label="Close">×</button>';
    ov.addEventListener('click', function () { document.body.removeChild(ov); });
    document.body.appendChild(ov);
  }

  // Small shield/check mark, the universal "verified" cue trusted-review widgets
  // use. This is Peptide Cartel' OWN verified-review system, not a third party.
  var CHECK = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>';

  function render(el, data) {
    var slug = el.getAttribute('data-slug') || null;
    var hideEmpty = el.getAttribute('data-hide-empty') !== 'false';
    if (!data.count && hideEmpty) { el.style.display = 'none'; return; }

    // Premium branded lockup: reads like the recognised third-party review
    // widgets shoppers trust, but it is our own verified-customer system.
    var brand =
      '<div class="nvr-brand">' +
        '<span class="nvr-brandmark">' + CHECK + '<span>Verified Reviews</span></span>' +
        '<span class="nvr-brandnote">Real reviews from real Peptide Cartel customers</span>' +
      '</div>';

    // Only show the score header when there are real reviews (never a bare 0.0).
    var header = data.count
      ? '<div class="nvr-agg">' +
          '<div class="nvr-aggnum">' + (data.average || 0).toFixed(1) + '</div>' +
          '<div class="nvr-aggmeta">' + stars(data.average, 22) +
            '<div class="nvr-aggcount">Based on ' + data.count + ' verified review' + (data.count === 1 ? '' : 's') + '</div></div>' +
          distBar(data.distribution, data.count) +
        '</div>'
      : '';

    var limit = parseInt(el.getAttribute('data-limit'), 10) || 0;
    var ordered = shuffle(data.reviews);
    var shownR = limit > 0 ? ordered.slice(0, limit) : ordered;
    var list = data.count
      ? '<div class="nvr-list">' + shownR.map(card).join('') + '</div>' +
        (limit > 0 && ordered.length > limit ? '<button type="button" class="nvr-seeall" data-nvr-seeall>See all ' + data.count + ' verified reviews</button>' : '')
      : '<p class="nvr-empty">Verified customers are invited to review after their order arrives. Real reviews appear here as they come in.</p>';

    el.innerHTML =
      '<div class="nvr-wrap">' + brand + header + list + '</div>';

    var seeAllBtn = el.querySelector('[data-nvr-seeall]');
    if (seeAllBtn) seeAllBtn.addEventListener('click', function () {
      var listEl = el.querySelector('.nvr-list');
      ordered.slice(limit).forEach(function (r) { listEl.insertAdjacentHTML('beforeend', card(r)); });
      seeAllBtn.remove();
      var zs = el.querySelectorAll('[data-zoom]');
      for (var k = 0; k < zs.length; k++) zs[k].addEventListener('click', function (e) { e.preventDefault(); lightbox(this.getAttribute('href')); });
    });

    // Photo lightbox
    var zoomers = el.querySelectorAll('[data-zoom]');
    for (var i = 0; i < zoomers.length; i++) {
      zoomers[i].addEventListener('click', function (e) { e.preventDefault(); lightbox(this.getAttribute('href')); });
    }
    injectSchema(slug, data);
  }

  // Optional compact trust strip (e.g. high on the homepage). Only appears when
  // real reviews exist, so it can never misrepresent an empty store.
  function fillStrip(el) {
    fetch(API, { headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || !data.count) { el.style.display = 'none'; return; }
        var href = el.getAttribute('data-target') || '#reviews';
        el.innerHTML =
          '<a class="nvr-strip-in" href="' + esc(href) + '">' +
            '<span class="nvr-strip-mark">' + CHECK + 'Verified Reviews</span>' +
            stars(data.average, 18) +
            '<span class="nvr-strip-num"><b>' + (data.average || 0).toFixed(1) + '</b> out of 5</span>' +
            '<span class="nvr-strip-count">' + data.count + ' verified review' + (data.count === 1 ? '' : 's') + '</span>' +
          '</a>';
        el.style.display = '';
      })
      .catch(function () { el.style.display = 'none'; });
  }

  function load(el) {
    var slug = el.getAttribute('data-slug');
    var url = API + (slug ? ('?slug=' + encodeURIComponent(slug)) : '');
    fetch(url, { headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (data) { render(el, data); })
      .catch(function () { el.style.display = 'none'; });
  }

  // ----- Hero review marquee: auto-scrolling + finger/mouse drag, PHOTO reviews only -----
  function marqueeCard(r) {
    var raw = String(r.body || r.title || '');
    var txt = raw.length > 120 ? raw.slice(0, 120).replace(/\s+\S*$/, '') + '…' : raw;
    var ver = r.verified ? '<span class="revm-ver">✓ Verified</span>' : '';
    return '<figure class="revm-card">' +
      '<div class="revm-photo"><img src="' + esc(r.photo) + '" alt="Verified customer review photo" loading="lazy" draggable="false"></div>' +
      '<figcaption class="revm-cap">' +
        '<div class="revm-stars">' + stars(r.rating, 14) + '</div>' +
        '<div class="revm-who"><span class="revm-name">' + esc(r.name || 'Anonymous') + '</span>' + ver + '</div>' +
        (txt ? '<p class="revm-text">' + esc(txt) + '</p>' : '') +
      '</figcaption>' +
    '</figure>';
  }
  function setupMarquee(viewport, track) {
    var offset = 0, speed = 1.1, paused = false, down = false, dragging = false, startX = 0, startOffset = 0, half = 0, step = 220, moved = false, anim = null;
    function measure() {
      half = track.scrollWidth / 2;
      var first = track.children[0];
      if (first) {
        var g = parseFloat(getComputedStyle(track).columnGap || getComputedStyle(track).gap || '0') || 0;
        step = first.getBoundingClientRect().width + g;
      }
    }
    function wrap() { if (half > 0) { while (offset < 0) offset += half; while (offset >= half) offset -= half; } }
    function apply() { track.style.transform = 'translateX(' + (-offset) + 'px)'; }
    function tick() { if (!paused && !dragging && !anim && half > 0) { offset += speed; if (offset >= half) offset -= half; apply(); } requestAnimationFrame(tick); }
    // Smoothly animate to a target offset, then run `done` (used to resume auto-scroll).
    function animateTo(target, done) {
      if (anim) { cancelAnimationFrame(anim); anim = null; }
      var from = offset, t0 = null, dur = 300;
      function frame(ts) {
        if (t0 === null) t0 = ts;
        var p = Math.min(1, (ts - t0) / dur), e = 1 - Math.pow(1 - p, 3);
        offset = from + (target - from) * e; wrap(); apply();
        if (p < 1) anim = requestAnimationFrame(frame); else { anim = null; if (done) done(); }
      }
      anim = requestAnimationFrame(frame);
    }
    // On release: snap to a review tile (a real swipe advances at least one tile in
    // the swipe direction), then resume the continuous auto-scroll.
    function snapNext() {
      if (step <= 0) { paused = false; return; }
      var dir = offset - startOffset, startTile = Math.round(startOffset / step), target;
      if (Math.abs(dir) > 14) {
        var tile = (dir > 0) ? Math.ceil(offset / step) : Math.floor(offset / step);
        if (dir > 0 && tile <= startTile) tile = startTile + 1;
        if (dir < 0 && tile >= startTile) tile = startTile - 1;
        target = tile * step;
      } else {
        target = Math.round(offset / step) * step;
      }
      animateTo(target, function () { paused = false; });
    }
    viewport.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse' && !down) paused = true; });
    viewport.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse' && !down) paused = false; });
    viewport.addEventListener('pointerdown', function (e) { down = true; dragging = true; moved = false; paused = true; if (anim) { cancelAnimationFrame(anim); anim = null; } startX = e.clientX; startOffset = offset; try { viewport.setPointerCapture(e.pointerId); } catch (x) {} });
    viewport.addEventListener('pointermove', function (e) { if (!down) return; var dx = e.clientX - startX; if (Math.abs(dx) > 3) moved = true; offset = startOffset - dx; wrap(); apply(); });
    function end() { if (!down) return; down = false; dragging = false; snapNext(); }
    viewport.addEventListener('pointerup', end);
    viewport.addEventListener('pointercancel', end);
    // a drag shouldn't trigger a click/tap on a card
    viewport.addEventListener('click', function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); } }, true);
    var imgs = track.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) imgs[i].addEventListener('load', measure);
    window.addEventListener('resize', measure);
    measure(); apply(); requestAnimationFrame(tick);
  }
  function marquee(el) {
    fetch(API, { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var revs = shuffle((data.reviews || []).filter(function (r) { return r.photo; }));
        if (revs.length < 2) { el.style.display = 'none'; return; }
        var cards = revs.map(marqueeCard).join('');
        el.innerHTML = '<div class="revm-track">' + cards + cards + '</div>';
        setupMarquee(el, el.querySelector('.revm-track'));
      })
      .catch(function () { el.style.display = 'none'; });
  }

  function init() {
    var els = document.querySelectorAll('[data-nova-reviews]');
    for (var i = 0; i < els.length; i++) load(els[i]);
    var strips = document.querySelectorAll('[data-nova-review-strip]');
    for (var j = 0; j < strips.length; j++) fillStrip(strips[j]);
    var marqs = document.querySelectorAll('[data-nova-review-marquee]');
    for (var k = 0; k < marqs.length; k++) marquee(marqs[k]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
