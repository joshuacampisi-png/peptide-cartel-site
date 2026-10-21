/* =====================================================================
   np-assets/presence.js: a tiny presence heartbeat so the operator dashboard
   can show who is browsing right now. Sends a random per-browser id + the page
   path (no personal data) to /api/session-ping on load, every 20s while the tab
   is visible, and when the tab becomes visible again. Best effort and silent.
   ===================================================================== */
(function () {
  'use strict';
  var K = 'np_vid';
  function vid() {
    try {
      var v = localStorage.getItem(K);
      if (!v) { v = Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem(K, v); }
      return v;
    } catch (e) { return 'anon-' + Math.random().toString(36).slice(2, 8); }
  }
  var ID = vid();

  /* Entry source, decided once at the first page of a session and reused for
     the rest of it. Referrer alone is useless past the landing hit because the
     store then refers itself, and utm alone is unreliable because parameters
     get stripped in transit. Take the utm first where it exists, fall back to
     the referring host, and remember whichever won. */
  var SRC_K = 'np_src';
  function entrySrc() {
    try {
      var pinned = sessionStorage.getItem(SRC_K);
      if (pinned) return pinned;
      var q = new URLSearchParams(location.search);
      var host = (document.referrer || '').replace(/^https?:\/\//, '').split('/')[0];
      var self = location.hostname.replace(/^www\./, '');
      if (host.replace(/^www\./, '') === self) host = '';
      // Advertorial BRIDGE pages are reached only from our ad landing pages and
      // are never linked anywhere inside the store, so a session that STARTS on
      // one is a landing-page arrival even when the referrer AND the utm tags
      // were stripped in transit (routine on mobile in-app browsers). Tagging it
      // :advertorial is what makes the dashboard's "Visits from landing pages"
      // count real ad traffic instead of reading zero. Priority: an explicit utm
      // wins, then a real referring host, then the bridge fallback.
      var BRIDGE = { '/cases.html': 1, '/cases': 1, '/klow.html': 1, '/klow': 1 };
      var onBridge = !!BRIDGE[location.pathname];
      var src = (q.get('utm_source') && q.get('utm_medium'))
        ? (q.get('utm_source') + ':' + q.get('utm_medium'))
        : (host ? host : (onBridge ? 'landingpage:advertorial' : 'direct'));
      sessionStorage.setItem(SRC_K, src);
      return src;
    } catch (e) { return 'direct'; }
  }
  var SRC = entrySrc();
  function ping() {
    if (document.visibilityState === 'hidden') return;
    try {
      var body = JSON.stringify({ vid: ID, page: location.pathname, src: SRC, ref: (document.referrer || '').replace(/^https?:\/\//, '').split('/')[0] });
      if (navigator.sendBeacon) { navigator.sendBeacon('/api/session-ping', new Blob([body], { type: 'application/json' })); }
      else { fetch('/api/session-ping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }); }
    } catch (e) {}
  }
  ping();
  setInterval(ping, 20000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') ping(); });

  // Analytics event tracker used by cart.js (add to cart), shop-search.js
  // (searches) and checkout.js (checkout started). Same random id as presence,
  // no personal data, best effort and silent.
  window.npVid = ID;
  window.npTrack = function (type, detail) {
    try {
      var body = JSON.stringify({ vid: ID, type: type, detail: detail || {}, page: location.pathname });
      if (navigator.sendBeacon) { navigator.sendBeacon('/api/track', new Blob([body], { type: 'application/json' })); }
      else { fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }); }
    } catch (e) {}
  };
})();
