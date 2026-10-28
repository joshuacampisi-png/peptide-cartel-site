/* =====================================================================
   Peptide Cartel, shared site behaviour (no dependencies)
   One source of truth for: nav dropdowns + mobile drawer, condensing
   header, scroll-progress, scrollspy section-nav, back-to-top,
   scroll-reveal, accessible modal helper, and WhatsApp links.
   Loaded with `defer` on every page.
   ===================================================================== */
(function () {
  'use strict';
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var WA_NUMBER = '61420744532';

  /* ---------- WhatsApp links (data-wa [+ data-wa-msg]) ---------- */
  function waHref(msg) {
    var text = msg || "Hi Peptide Cartel, I'd like to ask about your research peptides.";
    return 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(text);
  }
  [].forEach.call(document.querySelectorAll('[data-wa]'), function (el) {
    el.setAttribute('href', waHref(el.getAttribute('data-wa-msg')));
    if (el.tagName === 'A') { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener'); }
  });

  /* ---------- in-app-browser WhatsApp fallback ----------
     wa.me hand-off frequently fails inside Facebook / Instagram / Messenger in-app
     browsers (a shared link opens in their webview, which blocks the app switch to
     WhatsApp). Detect those and, on a WhatsApp tap, guide the user to open in their
     real browser and offer the number to copy. Normal browsers are untouched. */
  var UA = navigator.userAgent || '';
  var inAppFB = /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Messenger|Line\/|Snapchat/i.test(UA);
  var WA_DISPLAY = '0420 744 532';
  function waFallback(waUrl) {
    if (document.getElementById('waFallback')) return;
    var ov = document.createElement('div');
    ov.id = 'waFallback';
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'How to reach us on WhatsApp');
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:flex-end;justify-content:center;background:rgba(6,18,33,.55);';
    ov.innerHTML =
      '<div style="background:#fff;width:100%;max-width:520px;border-radius:18px 18px 0 0;padding:20px 20px calc(20px + env(safe-area-inset-bottom));box-shadow:0 -10px 40px rgba(6,18,33,.35);font-family:Inter,-apple-system,BlinkMacSystemFont,sans-serif;">' +
        '<div style="width:38px;height:4px;border-radius:2px;background:#D7E0EC;margin:0 auto 16px;"></div>' +
        '<div style="font-family:\'Plus Jakarta Sans\',sans-serif;font-weight:800;font-size:18px;color:#0A2A4E;margin:0 0 8px;">One quick step to chat</div>' +
        '<p style="font-size:14.5px;line-height:1.55;color:#51687F;margin:0 0 16px;">You&#39;re viewing this inside an app, so WhatsApp can&#39;t open from here. Tap the <b>menu</b> at the top of the screen and choose <b>&#8220;Open in browser&#8221;</b>, then the WhatsApp button will work.</p>' +
        '<div style="background:#F4F8FD;border:1px solid #E2ECF6;border-radius:12px;padding:13px 15px;margin:0 0 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;">' +
          '<div><div style="font-size:11px;font-weight:700;letter-spacing:.08em;color:#1763C7;">OR MESSAGE US ON WHATSAPP</div><div style="font-family:\'Plus Jakarta Sans\',sans-serif;font-weight:800;font-size:19px;color:#0A2A4E;">' + WA_DISPLAY + '</div></div>' +
          '<button id="waCopy" type="button" style="flex:none;background:#0A2A4E;color:#fff;border:0;border-radius:9px;font-weight:700;font-size:13px;padding:10px 15px;cursor:pointer;">Copy</button>' +
        '</div>' +
        '<a href="' + waUrl + '" target="_blank" rel="noopener" style="display:block;text-align:center;background:#25D366;color:#073b1e;font-weight:800;font-size:15px;text-decoration:none;padding:14px;border-radius:12px;margin:0 0 8px;">Try WhatsApp anyway</a>' +
        '<button id="waClose" type="button" style="display:block;width:100%;background:none;border:0;color:#8194A6;font-size:14px;font-weight:600;padding:8px;cursor:pointer;">Close</button>' +
      '</div>';
    document.body.appendChild(ov);
    function close() { if (ov.parentNode) ov.parentNode.removeChild(ov); }
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.querySelector('#waClose').addEventListener('click', close);
    ov.querySelector('#waCopy').addEventListener('click', function () {
      var btn = this, done = function () { btn.textContent = 'Copied'; };
      function legacy() { var t = document.createElement('textarea'); t.value = WA_DISPLAY; t.style.cssText = 'position:fixed;opacity:0;'; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (e) {} document.body.removeChild(t); done(); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(WA_DISPLAY).then(done, legacy); else legacy();
    });
  }
  if (inAppFB) {
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest && e.target.closest('[data-wa]');
      if (!a) return;
      e.preventDefault();
      waFallback(a.getAttribute('href') || waHref());
    }, true);
  }

  /* Count WhatsApp opens (any [data-wa] tap) so the dashboard "Opened WhatsApp"
     tile is real. Fires alongside the fallback above; the server records it via
     /api/track like every other storefront event. */
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('[data-wa]');
    if (!a) return;
    try { if (window.npTrack) npTrack('open_whatsapp', { href: a.getAttribute('href') || '' }); } catch (err) {}
  }, false);

  /* ---------- copy-to-clipboard buttons ([data-key], e.g. COA verification key) ---------- */
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('[data-key]');
    if (!b) return;
    var key = b.getAttribute('data-key');
    var label = b.getAttribute('data-label');
    if (!label) { label = b.textContent; b.setAttribute('data-label', label); }
    function flash(msg) { b.textContent = msg; setTimeout(function () { b.textContent = label; }, 1800); }
    // iOS/Safari-safe copy: off-screen, selectable, contentEditable textarea
    function execCopy(text) {
      var t = document.createElement('textarea');
      t.value = text; t.readOnly = false; t.contentEditable = 'true';
      t.style.cssText = 'position:fixed;left:-9999px;top:0;font-size:16px;';
      document.body.appendChild(t);
      var okc = false;
      try {
        var range = document.createRange(); range.selectNodeContents(t);
        var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
        t.setSelectionRange(0, text.length);
        okc = document.execCommand('copy');
      } catch (err) { okc = false; }
      document.body.removeChild(t);
      return okc;
    }
    // last resort: select the visible key so the OS copy menu can be used
    function selectKeyText() {
      try {
        var box = (b.closest && b.closest('.nc-keybox')) || b.parentNode;
        var kEl = box && box.querySelector && box.querySelector('.nc-key');
        if (kEl) { var r = document.createRange(); r.selectNodeContents(kEl); var sg = window.getSelection(); sg.removeAllRanges(); sg.addRange(r); }
      } catch (err) {}
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(key).then(
        function () { flash('Copied'); },
        function () { if (execCopy(key)) flash('Copied'); else { selectKeyText(); flash('Select & copy'); } }
      );
    } else {
      if (execCopy(key)) flash('Copied'); else { selectKeyText(); flash('Select & copy'); }
    }
  });

  /* ---------- WhatsApp community group invite ([data-community]) ----------
     Opens the group invite in a new tab so the current page stays put, then
     plays a "your invite has been sent" completion toast. The main 1:1 chat
     stays the primary CTA; this is the secondary community nudge. */
  function showInviteToast() {
    var old = document.getElementById('npInviteToast');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var t = document.createElement('div');
    t.id = 'npInviteToast';
    t.className = 'np-invite-toast';
    t.setAttribute('role', 'status');
    t.setAttribute('aria-live', 'polite');
    t.innerHTML =
      '<div class="np-invite-check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg></div>' +
      '<div class="np-invite-txt"><strong>Your invite has been sent</strong><span>Check WhatsApp to join our community group.</span></div>';
    document.body.appendChild(t);
    // force a reflow so the CSS transition runs, then reveal. rAF can be throttled
    // in background/inactive tabs, so this is more reliable than requestAnimationFrame.
    void t.offsetWidth;
    t.classList.add('show');
    setTimeout(function () {
      t.classList.remove('show');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 400);
    }, 3400);
  }
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('[data-community]');
    if (!b) return;
    e.preventDefault();
    var link = b.getAttribute('data-community') || b.getAttribute('href');
    if (link) {
      var w = null;
      try { w = window.open(link, '_blank', 'noopener'); } catch (err) { w = null; }
      if (!w) { try { location.href = link; } catch (e2) {} }
    }
    showInviteToast();
  });

  /* ---------- condensing header + scroll progress + back-to-top ---------- */
  var header = document.getElementById('siteHeader') || document.querySelector('header.site');
  var progress = document.getElementById('scrollProgress');
  var toTop = document.getElementById('backToTop');
  function onScroll() {
    var y = window.pageYOffset || document.documentElement.scrollTop || 0;
    if (header) header.classList.toggle('scrolled', y > 8);
    if (progress) {
      var h = document.documentElement.scrollHeight - window.innerHeight;
      progress.style.width = (h > 0 ? (y / h) * 100 : 0) + '%';
    }
    if (toTop) toTop.classList.toggle('show', y > 600);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  // Keep --header-h matched to the real (condensing) header so the sticky section-nav + anchor offsets line up.
  function syncHeaderH() { if (header) document.documentElement.style.setProperty('--header-h', header.offsetHeight + 'px'); }
  syncHeaderH();
  window.addEventListener('resize', syncHeaderH);
  if (document.fonts && document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(syncHeaderH);
  if (toTop) toTop.addEventListener('click', function () {
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  });

  /* ---------- desktop nav dropdowns (hover + click + keyboard) ---------- */
  var drops = [].slice.call(document.querySelectorAll('.navdrop'));
  function closeDrops(except) {
    drops.forEach(function (d) {
      if (d === except) return;
      d.removeAttribute('data-open');
      var t = d.querySelector('.navdrop-t'); if (t) t.setAttribute('aria-expanded', 'false');
    });
  }
  drops.forEach(function (d) {
    var t = d.querySelector('.navdrop-t');
    if (!t) return;
    t.setAttribute('aria-haspopup', 'true');
    t.setAttribute('aria-expanded', 'false');
    t.addEventListener('click', function (e) {
      e.preventDefault();
      var open = d.hasAttribute('data-open');
      closeDrops(d);
      if (open) { d.removeAttribute('data-open'); t.setAttribute('aria-expanded', 'false'); }
      else { d.setAttribute('data-open', ''); t.setAttribute('aria-expanded', 'true'); }
    });
  });
  document.addEventListener('click', function (e) { if (!e.target.closest('.navdrop')) closeDrops(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrops(); });

  /* ---------- mobile drawer ---------- */
  var drawer = document.getElementById('mobileDrawer');
  var navToggle = document.querySelector('.nav-toggle');
  function openDrawer() {
    if (!drawer) return;
    drawer.classList.add('open'); drawer.setAttribute('aria-hidden', 'false'); document.body.style.overflow = 'hidden';
    if (navToggle) navToggle.setAttribute('aria-expanded', 'true');
    var first = drawer.querySelector('.md-close'); if (first) first.focus();
  }
  function closeDrawer() {
    if (!drawer) return;
    drawer.classList.remove('open'); drawer.setAttribute('aria-hidden', 'true'); document.body.style.overflow = '';
    if (navToggle) { navToggle.setAttribute('aria-expanded', 'false'); navToggle.focus(); }
  }
  if (navToggle) navToggle.addEventListener('click', openDrawer);
  if (drawer) {
    drawer.addEventListener('click', function (e) {
      if (e.target.closest('.md-close') || e.target.classList.contains('md-backdrop')) closeDrawer();
      else if (e.target.closest('a[href]')) closeDrawer();
    });
    document.addEventListener('keydown', function (e) {
      if (!drawer.classList.contains('open')) return;
      if (e.key === 'Escape') { closeDrawer(); return; }
      if (e.key === 'Tab') {
        var f = [].slice.call(drawer.querySelectorAll('a[href],button:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')).filter(function (n) { return n.offsetParent !== null; });
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
  }

  /* ---------- active nav state (current page) ---------- */
  var path = (location.pathname.split('/').pop() || 'index.html');
  [].forEach.call(document.querySelectorAll('.hnav a[href], .navdrop-menu a[href], .md-panel a[href]'), function (a) {
    var href = a.getAttribute('href') || '';
    var file = href.split('#')[0].split('/').pop();
    if (file && file === path && file !== 'index.html') a.classList.add('active');
  });

  /* ---------- scroll-reveal (scroll/load driven so content is never stuck hidden) ---------- */
  var reveals = [].slice.call(document.querySelectorAll('.reveal'));
  if (reveals.length) {
    if (reduce) {
      reveals.forEach(function (el) { el.classList.add('in'); });
    } else {
      var ticking = false;
      function revealNow() {
        ticking = false;
        var vh = window.innerHeight || document.documentElement.clientHeight;
        for (var i = reveals.length - 1; i >= 0; i--) {
          if (reveals[i].getBoundingClientRect().top < vh * 0.92) { reveals[i].classList.add('in'); reveals.splice(i, 1); }
        }
      }
      function onReveal() { if (!ticking) { ticking = true; (window.requestAnimationFrame || function (f) { setTimeout(f, 16); })(revealNow); } }
      window.addEventListener('scroll', onReveal, { passive: true });
      window.addEventListener('resize', onReveal, { passive: true });
      window.addEventListener('load', revealNow);
      revealNow();
      setTimeout(revealNow, 400); setTimeout(revealNow, 1500); // catch-ups (only reveal in-view; animation preserved)
    }
  }

  /* ---------- scrollspy section-nav (a.section-nav link -> #section) ---------- */
  var spyLinks = [].slice.call(document.querySelectorAll('.section-nav a[href^="#"]'));
  if (spyLinks.length && 'IntersectionObserver' in window) {
    var secs = spyLinks.map(function (l) { return document.getElementById(l.getAttribute('href').slice(1)); }).filter(Boolean);
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          var id = en.target.id;
          spyLinks.forEach(function (l) { l.classList.toggle('active', l.getAttribute('href') === '#' + id); });
        }
      });
    }, { rootMargin: '-45% 0px -50% 0px', threshold: 0 });
    secs.forEach(function (s) { spy.observe(s); });
  }

  /* ---------- accessible modal helper (Esc + focus-trap + restore) ---------- */
  // Usage: NP.modal.open(boxEl, { onClose }) / NP.modal.close()
  var activeModal = null, lastFocus = null, onCloseCb = null;
  function trap(e) {
    if (!activeModal || e.key !== 'Tab') return;
    var f = [].slice.call(activeModal.querySelectorAll('a[href],button:not([disabled]),input,textarea,select,iframe,[tabindex]:not([tabindex="-1"])')).filter(function (n) { return n.offsetParent !== null; });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  function openModal(box, opts) {
    opts = opts || {};
    activeModal = box; lastFocus = document.activeElement; onCloseCb = opts.onClose || null;
    box.classList.add('open'); document.body.style.overflow = 'hidden';
    var f = box.querySelector('.dl-close,.vl-close,.coa-close,[data-modal-close],button,a[href]');
    if (f) f.focus();
    document.addEventListener('keydown', trap);
  }
  function closeModal() {
    if (!activeModal) return;
    var box = activeModal;
    box.classList.remove('open'); document.body.style.overflow = '';
    document.removeEventListener('keydown', trap);
    if (onCloseCb) { try { onCloseCb(box); } catch (e) {} }
    if (lastFocus && lastFocus.focus) lastFocus.focus();
    activeModal = null; lastFocus = null; onCloseCb = null;
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && activeModal) closeModal(); });
  window.NP = window.NP || {};
  window.NP.modal = { open: openModal, close: closeModal };
  window.NP.waHref = waHref;
})();
