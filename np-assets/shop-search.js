/* =====================================================================
   shop-search.js: site-wide predictive peptide search.
   Wires every [data-np-search] container (the search bar lives in the sticky
   header, so it is on every page and always usable). Reads
   window.NP_SHOP.config.products (loaded everywhere via COMMERCE_JS) and shows a
   live dropdown of image + full name + from-price as the customer types; Enter
   or click opens that product's page.
   Also: syncs --header-h to the header's real height (so every sticky offset
   stays exact with the added search row), and reports what people search for to
   the analytics tracker (window.npTrack) when present.
   ===================================================================== */
(function () {
  'use strict';

  /* ---- keep --header-h equal to the real sticky-header height ---- */
  function syncHeaderH() {
    try {
      var h = document.getElementById('siteHeader') || document.querySelector('header.site');
      if (h) document.documentElement.style.setProperty('--header-h', Math.round(h.getBoundingClientRect().height) + 'px');
    } catch (e) {}
  }
  syncHeaderH();
  window.addEventListener('load', syncHeaderH);
  window.addEventListener('resize', syncHeaderH);
  try {
    var hEl = document.getElementById('siteHeader') || document.querySelector('header.site');
    if (hEl && window.ResizeObserver) { new ResizeObserver(syncHeaderH).observe(hEl); }
  } catch (e) {}

  function money(n) { return '$' + (Math.round(Number(n) * 100) / 100).toString().replace(/\.00$/, ''); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function track(type, detail) { try { if (window.npTrack) window.npTrack(type, detail); } catch (e) {} }

  // Lower score = better. Word-start match beats mid-word; earlier position wins.
  function score(p, q) {
    var t = p.terms || (p.name + ' ' + (p.label || '')).toLowerCase();
    var i = t.indexOf(q);
    if (i < 0) return -1;
    var wordStart = t.indexOf(q) === 0 || t.indexOf(' ' + q) >= 0;
    return (wordStart ? 0 : 100) + i;
  }

  function wire(box) {
    var results = box.querySelector('.hsearch-results');
    var clearBtn = box.querySelector('.hsearch-x');
    if (!results) return;
    var data = (window.NP_SHOP && NP_SHOP.config && NP_SHOP.config.products) || [];
    var rows = [], active = -1, lastTracked = '', trackTimer = null;

    function openList() { results.hidden = false; input.setAttribute('aria-expanded', 'true'); }
    function closeList() { results.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; }

    // report the finished query to analytics (debounced, deduped)
    function scheduleTrack(q, count) {
      if (trackTimer) clearTimeout(trackTimer);
      trackTimer = setTimeout(function () {
        if (q.length >= 2 && q !== lastTracked) { lastTracked = q; track('search', { q: q, results: count }); }
      }, 900);
    }

    function render(q) {
      var matches = data
        .map(function (p) { return { p: p, s: score(p, q) }; })
        .filter(function (m) { return m.s >= 0; })
        .sort(function (a, b) { return (a.s - b.s) || ((a.p.soldOut ? 1 : 0) - (b.p.soldOut ? 1 : 0)); })
        .slice(0, 8);
      scheduleTrack(q, matches.length);
      if (!matches.length) {
        results.innerHTML = '<div class="sp-sr-empty">No peptides match &ldquo;' + esc(q) + '&rdquo;. Try a shorter word.</div>';
        rows = []; active = -1; openList(); return;
      }
      results.innerHTML = matches.map(function (m, idx) {
        var p = m.p;
        var meta = p.soldOut ? '<span class="sp-sr-out">Sold out</span>' : 'from ' + money(p.fromPrice);
        // Peptides have their own PDP (shop-<slug>.html); equipment lives on
        // equipment.html, so honour an explicit href when the entry carries one.
        var href = p.href || ('shop-' + p.slug + '.html');
        return '<a class="sp-sr" role="option" id="np-sr-' + idx + '" href="' + esc(href) + '" data-slug="' + esc(p.slug) + '" data-q="' + esc(q) + '">' +
          '<img class="sp-sr-img" src="' + esc(p.img) + '?v=4" alt="" width="46" height="46" loading="lazy">' +
          '<span class="sp-sr-tx"><span class="sp-sr-name">' + esc(p.name) + '</span>' +
          '<span class="sp-sr-meta">' + esc(p.cat) + ' &middot; ' + meta + '</span></span>' +
          '<span class="sp-sr-go" aria-hidden="true">&rsaquo;</span></a>';
      }).join('');
      rows = [].slice.call(results.querySelectorAll('.sp-sr'));
      active = -1; openList();
    }

    function onInput() {
      var q = input.value.trim().toLowerCase();
      if (clearBtn) clearBtn.hidden = !input.value;
      if (q.length < 1) { closeList(); results.innerHTML = ''; return; }
      render(q);
    }
    function setActive(i) {
      if (!rows.length) return;
      active = (i + rows.length) % rows.length;
      rows.forEach(function (r, idx) {
        var on = idx === active;
        r.classList.toggle('is-active', on);
        if (on) { r.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', r.id); }
      });
    }

    var input = box.querySelector('.hsearch-in');
    if (!input) return;
    input.addEventListener('input', onInput);
    input.addEventListener('focus', function () { var q = input.value.trim().toLowerCase(); if (q) render(q); });
    input.addEventListener('keydown', function (e) {
      if (results.hidden) { if (e.key === 'ArrowDown' && input.value.trim()) onInput(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
      // Enter opens the highlighted row, or the top match if none is highlighted
      // (the instinctive action, especially the mobile keyboard's Search/Go key).
      else if (e.key === 'Enter') { if (active >= 0 && rows[active]) { e.preventDefault(); go(rows[active]); } else if (rows[0]) { e.preventDefault(); go(rows[0]); } }
      else if (e.key === 'Escape') { closeList(); input.blur(); }
    });
    // record the click-through (which peptide a search led to) then navigate
    function go(a) {
      track('search_click', { q: a.getAttribute('data-q') || input.value.trim().toLowerCase(), slug: a.getAttribute('data-slug') });
      window.location.href = a.getAttribute('href');
    }
    results.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('.sp-sr');
      if (a) { e.preventDefault(); go(a); }
    });
    if (clearBtn) clearBtn.addEventListener('click', function () { input.value = ''; clearBtn.hidden = true; closeList(); results.innerHTML = ''; input.focus(); });
    document.addEventListener('click', function (e) { if (!(e.target.closest && e.target.closest('.hsearch'))) closeList(); });
  }

  [].slice.call(document.querySelectorAll('[data-np-search]')).forEach(wire);
})();
