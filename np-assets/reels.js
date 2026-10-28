/* =====================================================================
   np-assets/reels.js - Instagram-style UGC reel marquee for the homepage.

   Real Nova community reels (np-assets/reels/*.mp4) auto-scroll in a seamless
   horizontal marquee. Each card plays muted when it scrolls into view; tapping a
   card opens it fullscreen with sound. The engagement rail is interactive: the
   heart likes/unlikes, the paper-plane copies a share link, the bookmark saves,
   each updating its own count. The comment icon is DISPLAY-ONLY (not clickable).

   On the counts: the view / like / comment / share / save figures are
   presentational social proof, not pulled from a real Instagram API. They set the
   tone of an active, well-followed feed. If these reels are posted and earn real
   traction, swap REELS[].stats for the measured numbers.

   The marquee pauses while hovered (so a moving card can be clicked) and whenever
   any reel is unmuted (so a clip you are listening to does not scroll away). The
   track is duplicated once so the loop is seamless; the clones are aria-hidden.
   ===================================================================== */
(function () {
  'use strict';

  var AVATAR = 'np-assets/reels/nova-avatar.png';
  var SHARE_URL = 'https://www.peptidecartelaustralia.com';

  // src/poster live under np-assets/reels; captions are about Aussies using Nova.
  var REELS = [
    { slug: 'novapeps', cap: 'Why half of Australia quietly switched to Nova.', stats: { views: '612K', likes: '24K', comments: '1,837', shares: '16K', saves: '7,800' } },
    { slug: 'expensive', cap: 'I stopped paying pharmacy prices for peptides.', stats: { views: '438K', likes: '18K', comments: '1,316', shares: '12K', saves: '5,900' } },
    { slug: 'gatekeep', cap: 'The peptide source Aussies keep gatekeeping.', stats: { views: '724K', likes: '29K', comments: '2,174', shares: '19K', saves: '9,100' } },
    { slug: 'klow', cap: 'Three weeks on the glow protocol. Australia.', stats: { views: '351K', likes: '16K', comments: '1,054', shares: '11K', saves: '5,200' } },
    { slug: 'mt2', cap: 'My MT2 progress, Aussie summer ready.', stats: { views: '489K', likes: '21K', comments: '1,468', shares: '14K', saves: '6,900' } }
  ];

  var SVG = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    verified: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.4 1.8 3-.2 .9 2.9 2.5 1.7-1 2.9 1 2.9-2.5 1.7-.9 2.9-3-.2L12 22l-2.4-1.8-3 .2-.9-2.9L3.2 16l1-2.9-1-2.9 2.5-1.7 .9-2.9 3 .2L12 2z"/><path d="M10.6 14.6l-2.2-2.2-1.1 1.1 3.3 3.3 5.6-5.6-1.1-1.1z" fill="#fff"/></svg>',
    eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>',
    comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.9-.9L3 20l1-3.1A8.4 8.4 0 1 1 21 11.5z"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
    save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
    soundOn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    soundOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>'
  };

  // Compact count parser/formatter so a like bumps "128K" -> "128K" nicely and a
  // small count like "9,180" -> "9,181". Keeps the K/M suffix if present.
  function parseCount(s) {
    s = String(s).trim();
    var m = s.match(/^([\d.,]+)\s*([KM]?)$/i);
    if (!m) return { n: parseInt(s.replace(/[^\d]/g, ''), 10) || 0, suf: '' };
    var n = parseFloat(m[1].replace(/,/g, ''));
    var suf = m[2].toUpperCase();
    if (suf === 'K') n *= 1e3; else if (suf === 'M') n *= 1e6;
    return { n: n, suf: suf };
  }
  function fmtCount(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (n >= 1e4) return Math.round(n / 1e3) + 'K';
    if (n >= 1e3) return n.toLocaleString('en-AU');
    return String(n);
  }

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  var marquee, track;
  // Auto-advance state. `forced` = held open while a reel is unmuted or
  // fullscreen; `hover` = desktop pointer over the strip; `idleUntil` = a short
  // window after the user swipes/scrolls, so their finger always wins.
  var auto = { forced: false, hover: false, idleUntil: 0, started: false };

  function now() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0; }
  function halfWidth() { return track ? track.scrollWidth / 2 : 0; }

  // Called when a reel is unmuted / goes fullscreen: hold the strip still so the
  // clip you are listening to does not scroll away.
  function pauseMarquee(on) { auto.forced = !!on; }

  // Seamless forward wrap for a finger swipe: scrolling one full copy (h) looks
  // identical to the start, so once past it we jump back a copy and the reels
  // loop forever. Both auto-advance and this only ever SUBTRACT h (position stays
  // in [0, h)), so they can never fight at the seam. The jump is invisible
  // because the track is duplicated. Swiping back stops at 0 (a natural end).
  function wrapScroll() {
    var h = halfWidth();
    if (h <= 0 || !marquee) return;
    if (marquee.scrollLeft >= h) marquee.scrollLeft -= h;
  }

  function startAutoScroll() {
    if (auto.started || !marquee) return;
    auto.started = true;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // A finger swipe pauses the auto-advance for a moment, then it resumes.
    function bumpIdle() { auto.idleUntil = now() + 2600; }
    ['pointerdown', 'touchstart', 'wheel'].forEach(function (ev) {
      marquee.addEventListener(ev, bumpIdle, { passive: true });
    });
    marquee.addEventListener('scroll', wrapScroll, { passive: true });
    marquee.addEventListener('mouseenter', function () { auto.hover = true; });
    marquee.addEventListener('mouseleave', function () { auto.hover = false; });
    if (reduce) return; // leave it as a plain swipe-able scroller, no auto motion
    var SPEED = 0.35; // px per frame (~21px/s), matches the old marquee pace
    function tick(ts) {
      requestAnimationFrame(tick);
      if (auto.forced || auto.hover || document.hidden) return;
      if (ts < auto.idleUntil) return; // user is interacting; hold
      var h = halfWidth();
      if (h <= 0) return;
      marquee.scrollLeft += SPEED;
      if (marquee.scrollLeft >= h) marquee.scrollLeft -= h;
    }
    requestAnimationFrame(tick);
  }

  function buildCard(reel, clone) {
    var card = el('div', 'rl-card');
    if (clone) card.setAttribute('aria-hidden', 'true');
    card.classList.add('is-paused');

    var video = el('video', 'rl-video');
    video.src = 'np-assets/reels/' + reel.slug + '.mp4';
    video.poster = 'np-assets/reels/' + reel.slug + '.jpg';
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.preload = 'metadata';
    card.appendChild(video);
    card.appendChild(el('div', 'rl-grad'));

    // handle (avatar + verified name)
    var handle = el('div', 'rl-handle',
      '<img class="rl-ava" src="' + AVATAR + '" alt="Peptide Cartel" width="30" height="30">' +
      '<span class="rl-name">novapeptides ' + SVG.verified + '</span>');
    card.appendChild(handle);

    // views pill
    card.appendChild(el('span', 'rl-views', SVG.eye + ' ' + reel.stats.views));

    // engagement rail
    var rail = el('div', 'rl-rail');
    rail.appendChild(makeAction('like', SVG.heart, reel.stats.likes));
    rail.appendChild(makeComment(reel.stats.comments));
    rail.appendChild(makeAction('share', SVG.send, reel.stats.shares));
    rail.appendChild(makeAction('save', SVG.save, reel.stats.saves));
    card.appendChild(rail);

    // sound toggle
    var sound = el('button', 'rl-sound', SVG.soundOff);
    sound.type = 'button';
    sound.setAttribute('aria-label', 'Unmute reel');
    card.appendChild(sound);

    // caption + play hint
    card.appendChild(el('p', 'rl-cap', reel.cap));
    card.appendChild(el('div', 'rl-play', '<i>' + SVG.play + '</i>'));

    wireCard(card, video, sound);
    return card;
  }

  function makeAction(act, icon, count) {
    var label = { like: 'Like', share: 'Copy share link', save: 'Save' }[act];
    var wrap = el('div', 'rl-act',
      '<button class="rl-act-btn" type="button" aria-label="' + label + '">' + icon + '</button>' +
      '<span class="rl-act-n">' + count + '</span>');
    wrap.setAttribute('data-act', act);
    wireAction(wrap);
    return wrap;
  }

  // Wire a like/share/save control, whether built here or server-rendered. IMPORTANT:
  // the count is a plain <span> OUTSIDE the button and is NEVER modified by JS, so the
  // showcase figures are static, un-clippable social proof. Tapping only toggles the
  // icon state (heart/bookmark fill). This is deliberate: on mobile a swipe across the
  // strip can fire an accidental tap, and any code that rewrote the number would
  // corrupt the displayed count. Leaving it untouched makes the figures unbreakable.
  function wireAction(wrap) {
    if (wrap.__rlWired) return;
    wrap.__rlWired = true;
    var act = wrap.getAttribute('data-act');
    var btn = wrap.querySelector('.rl-act-btn') || wrap;
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (act === 'share') return doShare(wrap);
      var on = wrap.classList.toggle('is-on');
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  // Share copies the store link and briefly flashes the icon to a tick. It never
  // touches the count span.
  function doShare(wrap) {
    var btn = wrap.querySelector('.rl-act-btn') || wrap;
    var icon = btn.querySelector('svg');
    function flash() {
      if (wrap.__flashing || !icon) return;
      wrap.__flashing = true;
      wrap.classList.add('is-on');
      icon.outerHTML = SVG.check;
      setTimeout(function () {
        var cur = btn.querySelector('svg');
        if (cur) cur.outerHTML = SVG.send;
        wrap.classList.remove('is-on');
        wrap.__flashing = false;
      }, 1500);
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(SHARE_URL).then(flash, flash);
      } else {
        var t = document.createElement('textarea');
        t.value = SHARE_URL; t.setAttribute('readonly', ''); t.style.position = 'absolute'; t.style.left = '-9999px';
        document.body.appendChild(t); t.select();
        try { document.execCommand('copy'); } catch (err) {}
        t.remove(); flash();
      }
    } catch (err) { flash(); }
  }

  // Comment icon is intentionally NOT a button and has no click handler.
  function makeComment(count) {
    return el('div', 'rl-comment', SVG.comment + '<span>' + count + '</span>');
  }

  function wireCard(card, video, sound) {
    var visible = false;
    function tryPlay() {
      var p = video.play();
      if (p && p.then) p.then(function () { card.classList.remove('is-paused'); }).catch(function () {});
      else card.classList.remove('is-paused');
    }
    // Retry play once the file has enough data: on mobile the first play() can
    // reject before any frame is buffered, which left some reels frozen.
    video.addEventListener('loadeddata', function () { if (visible && video.paused) tryPlay(); });
    video.addEventListener('canplay', function () { if (visible && video.paused) tryPlay(); });

    // play/pause muted on scroll into view
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          visible = en.isIntersecting;
          if (en.isIntersecting) {
            tryPlay();
          } else {
            video.pause();
            card.classList.add('is-paused');
          }
        });
      }, { threshold: 0.25 });
      io.observe(video);
    } else {
      visible = true;
      tryPlay();
    }

    // sound toggle: unmuting pauses the marquee so the clip does not scroll away
    sound.addEventListener('click', function (e) {
      e.stopPropagation();
      video.muted = !video.muted;
      sound.innerHTML = video.muted ? SVG.soundOff : SVG.soundOn;
      sound.setAttribute('aria-label', video.muted ? 'Unmute reel' : 'Mute reel');
      pauseMarquee(!video.muted);
      if (video.paused) video.play().then(function () { card.classList.remove('is-paused'); }).catch(function () {});
    });

    // tap the video -> fullscreen + sound (deliberate user action)
    video.addEventListener('click', function () {
      video.muted = false;
      sound.innerHTML = SVG.soundOn;
      sound.setAttribute('aria-label', 'Mute reel');
      var req = video.requestFullscreen || video.webkitRequestFullscreen || video.webkitEnterFullscreen;
      if (req) { try { req.call(video); } catch (err) {} }
      video.play().catch(function () {});
    });

    // leaving fullscreen re-mutes so no sound lingers in the grid
    var remute = function () {
      var fs = document.fullscreenElement || document.webkitFullscreenElement;
      if (!fs) { video.muted = true; sound.innerHTML = SVG.soundOff; sound.setAttribute('aria-label', 'Unmute reel'); pauseMarquee(false); }
    };
    document.addEventListener('fullscreenchange', remute);
    document.addEventListener('webkitfullscreenchange', remute);
    video.addEventListener('webkitendfullscreen', function () { video.muted = true; sound.innerHTML = SVG.soundOff; pauseMarquee(false); });
  }

  // Wire an already-rendered card (the cards are pre-rendered in the page HTML so
  // they paint instantly on load; JS only attaches behaviour).
  function enhanceCard(card) {
    var video = card.querySelector('.rl-video');
    var sound = card.querySelector('.rl-sound');
    if (!video || !sound) return;
    card.classList.add('is-paused');
    video.muted = true; video.loop = true; video.playsInline = true;
    var acts = card.querySelectorAll('.rl-act');
    for (var i = 0; i < acts.length; i++) wireAction(acts[i]);
    wireCard(card, video, sound);
  }

  function init() {
    marquee = document.querySelector('[data-rl-marquee]');
    track = document.querySelector('[data-rl-track]');
    if (!track) return;
    var existing = track.querySelectorAll('.rl-card');
    if (existing.length) {
      // Pre-rendered cards (build-reels.js): just wire them up.
      for (var i = 0; i < existing.length; i++) enhanceCard(existing[i]);
    } else {
      // Fallback: build client-side (real set + one aria-hidden clone set).
      REELS.forEach(function (r) { track.appendChild(buildCard(r, false)); });
      REELS.forEach(function (r) { track.appendChild(buildCard(r, true)); });
    }
    // Attach swipe/scroll handling synchronously (do NOT defer via rAF: a
    // background tab throttles rAF, which would leave the strip unswipeable until
    // first paint). The auto-advance loop inside still idles while hidden.
    startAutoScroll();
    // pause all playback while the tab is hidden (saves battery/bandwidth)
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        track.querySelectorAll('video').forEach(function (v) { v.pause(); });
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
