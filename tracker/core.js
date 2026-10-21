/* ===========================================================================
   core.js — the foundation every view is built on.
   ---------------------------------------------------------------------------
   Four things live here and nothing else: element construction, the API client,
   the router, and a handful of formatters.

   WHY THERE IS NO innerHTML ANYWHERE IN THIS APPLICATION.
   This app renders three kinds of text it did not write: the user's own notes,
   the display names of other things they typed, and abstracts pulled from
   PubMed, ClinicalTrials.gov and Reddit. That last category is third-party text
   from the open internet. Assigning any of it to innerHTML is a script
   injection waiting to happen, and the payoff would be a session cookie
   attached to someone's health log.

   So the whole interface is built from h(), which only ever sets textContent.
   It is not a discipline someone has to remember; there is no escape hatch to
   forget about. Nothing in this codebase can produce markup from a string.
   =========================================================================== */
'use strict';

window.NOVA = window.NOVA || {};

(function (NOVA) {

  /* ---------------------------------------------------------------- h() */

  // h('div.card', {...props}, child, child, ...)
  //
  // Tag accepts a dotted class shorthand: 'button.btn.primary'.
  // Props:
  //   text     -> textContent (the only way text ever gets in)
  //   class    -> className, appended to any shorthand classes
  //   on       -> { click: fn, input: fn, ... }
  //   dataset  -> { key: value }
  //   style    -> { prop: value }
  //   anything else is setAttribute, so aria-* and role work naturally.
  // Children may be nodes, strings, numbers, arrays, or null (skipped).
  function h(tag, props) {
    const bits = String(tag).split('.');
    const el = document.createElement(bits[0] || 'div');
    if (bits.length > 1) el.className = bits.slice(1).join(' ');

    if (props && typeof props === 'object' && !props.nodeType && !Array.isArray(props)) {
      for (const key of Object.keys(props)) {
        const val = props[key];
        if (val === null || val === undefined || val === false) continue;
        if (key === 'text') { el.textContent = String(val); continue; }
        if (key === 'class') { el.className = (el.className ? el.className + ' ' : '') + val; continue; }
        if (key === 'on') {
          for (const evt of Object.keys(val)) el.addEventListener(evt, val[evt]);
          continue;
        }
        if (key === 'dataset') { for (const d of Object.keys(val)) el.dataset[d] = val[d]; continue; }
        if (key === 'style') { for (const s of Object.keys(val)) el.style.setProperty(s, val[s]); continue; }
        if (key === 'value') { el.value = val; continue; }
        if (key === 'checked' || key === 'disabled' || key === 'selected') { el[key] = !!val; continue; }
        el.setAttribute(key, val === true ? '' : String(val));
      }
    } else if (props !== undefined && props !== null) {
      append(el, props);
    }

    for (let i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }

  function append(parent, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { append(parent, c); }); return; }
    parent.appendChild(child.nodeType ? child : document.createTextNode(String(child)));
  }

  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  function frag() {
    const f = document.createDocumentFragment();
    for (let i = 0; i < arguments.length; i++) append(f, arguments[i]);
    return f;
  }

  /* ------------------------------------------------------------- the API */

  function ApiError(status, code, message, extra) {
    this.name = 'ApiError';
    this.status = status;
    this.code = code || 'error';
    this.message = message || 'Something went wrong.';
    this.field = extra && extra.field;
    this.extra = extra || {};
  }
  ApiError.prototype = Object.create(Error.prototype);

  function cookie(name) {
    const parts = String(document.cookie || '').split(';');
    for (const p of parts) {
      const t = p.trim();
      if (t.indexOf(name + '=') === 0) return decodeURIComponent(t.slice(name.length + 1));
    }
    return null;
  }

  // Double-submit CSRF. The token is in a cookie the page can read; the server
  // compares a hash of the header against the session. Sending it on GET too is
  // harmless and means one code path rather than two.
  async function request(method, path, body, opts) {
    const options = {
      method: method,
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    };
    const csrf = cookie('nova_csrf');
    if (csrf) options.headers['X-Nova-Csrf'] = csrf;
    if (body !== undefined && body !== null) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }

    let res;
    try {
      res = await fetch(path, options);
    } catch (e) {
      // A network failure and a server error are different things and the user
      // can act on the difference: one means try again, the other does not.
      throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.');
    }

    let data = null;
    const type = res.headers.get('content-type') || '';
    if (type.indexOf('application/json') !== -1) {
      try { data = await res.json(); } catch (e) { data = null; }
    }

    if (!res.ok) {
      // A 401 anywhere means the session is gone. Rather than let each caller
      // handle it, the app drops back to the sign-in screen once.
      if (res.status === 401 && !(opts && opts.allow401)) {
        NOVA.session.user = null;
        if (location.hash.indexOf('#/signin') !== 0 && location.hash.indexOf('#/signup') !== 0) {
          NOVA.router.go('/signin?next=' + encodeURIComponent(location.hash.slice(1) || '/today'));
        }
      }
      let message = (data && data.message) || res.statusText || 'Request failed.';

      /* A 429 knows how long the wait is and, until now, never said so. The server
         computes `retryAfter` in seconds and puts it on the body; nothing on the client
         ever read it, so what the user saw was "Too many requests, please slow down."
         That is an instruction with no quantity in it, and the natural response to it is
         to press the button again, which lands inside the same window and extends it.
         The one place this can be fixed once is here, because every catch block in the
         app already renders `message` and none of them look in `extra`. */
      const wait = data && Number(data.retryAfter);
      if (res.status === 429 && isFinite(wait) && wait > 0) message += ' ' + retryPhrase(wait);

      throw new ApiError(res.status, (data && data.error) || 'error', message, data || {});
    }
    return data;
  }

  // Seconds as something a person can act on. Anything under a couple of seconds is
  // "a moment" rather than a countdown, because naming a number that small invites
  // watching the clock for it, and the window may have moved on by the time they read it.
  function retryPhrase(sec) {
    const s = Math.ceil(sec);
    if (s <= 2) return 'Try again in a moment.';
    if (s < 60) return 'Try again in ' + s + ' seconds.';
    const m = Math.round(s / 60);
    return 'Try again in about ' + (m <= 1 ? 'a minute' : m + ' minutes') + '.';
  }

  const api = {
    get: function (p, opts) { return request('GET', p, null, opts); },
    post: function (p, b, opts) { return request('POST', p, b || {}, opts); },
    put: function (p, b) { return request('PUT', p, b || {}); },
    patch: function (p, b) { return request('PATCH', p, b || {}); },
    del: function (p) { return request('DELETE', p, {}); },
    // Query-string builder that drops empty values, so callers can pass an
    // object with optional keys without assembling the string by hand.
    qs: function (obj) {
      const parts = [];
      Object.keys(obj || {}).forEach(function (k) {
        const v = obj[k];
        if (v === null || v === undefined || v === '') return;
        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
      });
      return parts.length ? '?' + parts.join('&') : '';
    }
  };

  /* ------------------------------------------------------------- session */

  const session = {
    user: null,
    profile: null,
    onboarded: false,
    catalogue: null,     // cached; the library does not change during a session
    capabilities: {},    // filled by refresh(); see the note there
    notifications: 0,
    isAdmin: function () { return !!(session.user && (session.user.role === 'admin' || session.user.role === 'support')); },
    isFullAdmin: function () { return !!(session.user && session.user.role === 'admin'); },

    refresh: async function () {
      const me = await api.get('/api/me', { allow401: true });
      session.user = me.authenticated ? me.user : null;
      session.profile = me.profile || null;
      session.onboarded = !!me.onboarded;
      /* What this deployment can do, as opposed to what the code can do. Sent signed out
         too, because the screen that reads it is the password reset form. Kept as an
         object rather than spread into flags so that a capability this build has never
         heard of is simply absent instead of silently false. */
      session.capabilities = me.capabilities || {};
      return session.user;
    },

    // The catalogue is public, static for the life of a deploy, and used by four
    // different screens. Fetching it once and holding it saves a round trip on
    // every cycle form and every library visit.
    getCatalogue: async function () {
      if (!session.catalogue) session.catalogue = await api.get('/api/catalogue');
      return session.catalogue;
    }
  };

  /* -------------------------------------------------------------- router */

  const routes = [];

  // register('/cycles/:id', handler)
  function register(pattern, handler, opts) {
    const keys = [];
    const rx = new RegExp('^' + pattern.replace(/:[A-Za-z0-9_]+/g, function (m) {
      keys.push(m.slice(1));
      return '([^/]+)';
    }).replace(/\//g, '\\/') + '$');
    routes.push({ pattern: pattern, rx: rx, keys: keys, handler: handler, opts: opts || {} });
  }

  function parseHash() {
    const raw = location.hash.slice(1) || '/';
    const qi = raw.indexOf('?');
    const path = qi === -1 ? raw : raw.slice(0, qi);
    const query = {};
    if (qi !== -1) {
      raw.slice(qi + 1).split('&').forEach(function (pair) {
        if (!pair) return;
        const eq = pair.indexOf('=');
        const k = decodeURIComponent(eq === -1 ? pair : pair.slice(0, eq));
        const v = eq === -1 ? '' : decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, ' '));
        if (!Object.prototype.hasOwnProperty.call(query, k)) query[k] = v;
      });
    }
    return { path: path.replace(/\/+$/, '') || '/', query: query };
  }

  /* A depth, not a boolean. render() awaits its route handler, so a second navigation
     can start while the first is still in flight. With a boolean, the first render
     finishing clears the flag while the second is still running, and everything the
     second announces after that point is misread as an action result rather than a
     screen title. A depth is only zero when no render is in flight at all. */
  let renderDepth = 0;
  let currentToken = 0;

  const router = {
    go: function (to, replace) {
      const target = '#' + (to.charAt(0) === '/' ? to : '/' + to);
      if (location.hash === target) return router.render();
      if (replace) location.replace(target); else location.hash = target;
    },
    back: function (fallback) {
      if (history.length > 1) history.back();
      else router.go(fallback || '/today');
    },
    current: parseHash,

    render: async function () {
      const loc = parseHash();
      const token = ++currentToken;
      let match = null;
      for (const r of routes) {
        const m = r.rx.exec(loc.path);
        if (!m) continue;
        match = { route: r, params: {} };
        r.keys.forEach(function (k, i) { match.params[k] = decodeURIComponent(m[i + 1]); });
        break;
      }

      if (!match) return NOVA.shell.renderNotFound(loc.path);

      // Auth gate. Every route declares whether it needs a session; a route that
      // forgets defaults to requiring one, because the failure mode of the other
      // default is leaking a screen.
      const isPublic = match.route.opts.public === true;
      if (!isPublic && !session.user) {
        return router.go('/signin?next=' + encodeURIComponent(loc.path), true);
      }
      if (!isPublic && session.user && !session.onboarded && match.route.opts.allowPreOnboard !== true) {
        return router.go('/welcome', true);
      }
      if (match.route.opts.admin && !session.isAdmin()) {
        return NOVA.shell.renderNotFound(loc.path);
      }

      renderDepth++;
      try {
        await match.route.handler({ params: match.params, query: loc.query, path: loc.path });
      } catch (e) {
        if (token !== currentToken) return;   // a newer navigation won; drop this one
        console.error('[router]', loc.path, e);
        NOVA.shell.renderError(e);
      } finally {
        renderDepth--;
      }
      if (token === currentToken) window.scrollTo(0, 0);
    },
    isRendering: function () { return renderDepth > 0; },
    register: register
  };

  window.addEventListener('hashchange', function () { router.render(); });

  /* --------------------------------------------------------- announcements */

  /* Screen readers get told what happened. A single-page app that swaps its main
     region without announcing is silent to anyone not watching it.

     This used to be a bare setTimeout with no handle on it, so two calls inside one
     tick both fired at about the same moment and the later simply overwrote the
     earlier. Every announce() call the UI harness makes was logged and the collisions
     counted. Both real ones were the wrong way round:

       3ms apart  LOST: 'Cycle started. A vial has been opened for it.'  KEPT: 'Retatrutide 10 mg'
       3ms apart  LOST: 'Announced once'                                 KEPT: 'New cycle'

     Someone who had just started a cycle heard the name of the screen they landed on
     and was never told a vial had been opened for them.

     A plain FIFO queue was tried next and is wrong in the other direction. Replaying
     every message in turn brings back the stale-location problem, and it lags: each
     entry needs the region to itself for a while, so a burst backs up behind the
     first. Replayed against the recorded log, that same 'Cycle started' line came out
     2277ms after the click, behind three screen titles. An announcement two seconds
     late is describing something the user has already moved on from.

     So messages are coalesced rather than queued. #live is aria-atomic, so the screen
     reader reads the whole region on every change and several messages written as one
     string are read as one utterance, in order, with nothing dropped. A burst costs
     one write rather than one write per message, which is what bounds the delay. It
     also reads correctly: the collision above becomes "Cycle started. A vial has been
     opened for it. Retatrutide 10 mg", which is both facts in the order they happened.

     An earlier attempt sorted messages into screen titles and action results, so that a
     stale screen title could be dropped rather than replayed. That is necessary for a
     queue and pointless for a coalescer, which reads the pair correctly anyway. It only
     pays off when two screen titles collide, and in the recorded log that happens zero
     times in eight consecutive pairs; two mutations of the rule were also caught by
     nothing. It is gone.

     LIVE_HOLD_MS is the one number here that is a judgement rather than a
     measurement. It is how long a written message keeps the region before a waiting
     batch may replace it, and how long a screen reader needs is a property of the
     screen reader, of which there is none in this environment. Whatever the burst
     size it bounds the delay on any single message to LIVE_HOLD_MS + LIVE_GAP_MS. It
     stays on the list of things that need testing with real assistive technology and
     it is not claimed as verified.

     The blank-then-write is older and unrelated: a live region only re-announces when
     its contents change, so writing the same string twice in a row (log a dose, undo
     it, log it again) says nothing the second time unless the region is emptied
     first. */
  const liveBatch = [];
  let liveBusy = false;
  const LIVE_GAP_MS = 60;
  const LIVE_HOLD_MS = 150;

  function announce(message) {
    if (!document.getElementById('live')) return;
    // An empty announcement would blank the region and say nothing, which is worse
    // than not announcing: it also wipes whatever was waiting to be read.
    const text = message === null || message === undefined ? '' : String(message).trim();
    if (!text) return;
    liveBatch.push(text);
    if (!liveBusy) liveWrite();
  }

  function liveWrite() {
    /* Looked up each time rather than captured once. A batch can outlive the render
       that started it, and writing to a node that is no longer in the document is
       exactly the silent no-op this function exists to avoid. */
    const live = document.getElementById('live');
    if (!live || !liveBatch.length) { liveBusy = false; return; }
    liveBusy = true;
    const text = liveJoin(liveBatch);
    liveBatch.length = 0;
    live.textContent = '';
    setTimeout(function () {
      const el = document.getElementById('live');
      if (el) el.textContent = text;
      setTimeout(liveWrite, LIVE_HOLD_MS);
    }, LIVE_GAP_MS);
  }

  /* Coalesced messages are read as one utterance, so the parts have to be sentences.
     "Retatrutide 10 mg" and "Showing the week of 3 August." joined with a space run
     together into a clause that is neither of them. */
  function liveJoin(parts) {
    let out = '';
    for (let i = 0; i < parts.length; i++) {
      if (!out) { out = parts[i]; continue; }
      out += (/[.!?]$/.test(out) ? ' ' : '. ') + parts[i];
    }
    return out;
  }

  /* --------------------------------------------------------------- toast */

  function toast(message, kind, ms) {
    const host = document.getElementById('toasts');
    if (!host) return;
    /* No role="status" on the toast itself. It used to carry one, and announce()
       below writes the same string into #live, which IS a live region: every toast
       was therefore announced twice. "Dose logged. Dose logged." on every write in
       the app is the kind of thing that makes someone turn the screen reader off.
       #live is the channel that stays, because it blanks itself first and so
       re-announces two identical messages in a row (log a dose, undo it, log it
       again), which a freshly inserted live element cannot reliably do. */
    const el = h('div.toast' + (kind ? '.' + kind : ''), { text: message });
    host.appendChild(el);
    announce(message);
    setTimeout(function () {
      el.style.setProperty('opacity', '0');
      el.style.setProperty('transition', 'opacity .2s');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }, ms || 3400);
  }

  /* --------------------------------------------------------------- modal */

  let openModal = null;

  /* Where focus goes when a dialog closes.
     The obvious version, opener.focus(), is right most of the time and silently wrong in
     the one case that matters. If the dialog's action re-rendered the screen, and most of
     them do because most of them save something, the button that opened it no longer
     exists. Focusing a detached node throws nothing and does nothing: focus falls back to
     <body>, which sends a screen reader cursor to the top of the document and puts a
     keyboard user's next Tab on the first link on the page, several screens away from what
     they were doing.
     Deferred by a frame because that re-render usually happens immediately after close()
     returns. Asking "is the opener still on the page?" during close() answers for the
     moment the question is asked, not for the moment focus actually lands. */
  function restoreFocus(opener) {
    const settle = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 0); };
    settle(function () {
      /* A second dialog opened in the meantime: one modal displacing another at the top of
         modal(), or a confirm() raised by this one's own close handler. It owns focus now
         and pulling it back out would drop the user behind the dialog they are looking at. */
      if (openModal || document.querySelector('.modal-back')) return;

      if (opener && opener !== document.body && opener.focus && document.contains(opener)) {
        try { opener.focus(); return; } catch (e) { /* gone between the check and the call */ }
      }

      /* The opener is gone. <main> is the fallback rather than the first heading because
         it is already the target mount() uses on a route change, it already carries
         tabindex="-1", and mount() sets its aria-label to the screen title, so landing
         there says which screen the user is now on instead of saying nothing. */
      const main = document.getElementById('main');
      if (main && main.focus) { main.focus({ preventScroll: true }); return; }

      // The signed-out and failure screens build no chrome, so there is no <main> to land
      // on. Their heading is the only thing that names where the user is.
      const root = document.getElementById('root');
      const heading = root && root.querySelector('h1');
      if (!heading) return;
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      try { heading.focus({ preventScroll: true }); } catch (e) { /* leave focus be */ }
    });
  }

  // build(close) must return the modal body. Focus is trapped inside while it is
  // open and returned to whatever opened it on close, because a dialog you can
  // tab out of behind is a dialog a keyboard user gets lost in.
  function modal(title, build, opts) {
    if (openModal) openModal.close();
    const opener = document.activeElement;

    const back = h('div.modal-back', { role: 'presentation' });
    const box = h('div.modal', {
      role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1'
    });

    // Every route out of this dialog runs through here: the × button, Escape, a backdrop
    // click, a caller's own close(), and being displaced by another modal. That is why
    // opts.onClose exists rather than callers wrapping the returned close(): a wrapper
    // only covers the one path the caller holds a reference to, and the other four
    // dismissals would skip it. confirm() depends on this to settle its promise.
    // The Tab trap below only governs the Tab key. A screen reader's own cursor does not
    // use Tab: VoiceOver and NVDA browse the document tree directly, so without this the
    // whole app behind the dialog stays readable and a blind user can be halfway down the
    // Today screen with no idea a dialog is open in front of them. aria-modal is supposed
    // to cover that and is set on the box, but its support is inconsistent enough that it
    // cannot be the only measure. inert removes the background from the accessibility tree
    // AND from pointer and focus order, in one attribute, which is exactly the situation.
    const background = document.getElementById('root');
    if (background) { background.inert = true; background.setAttribute('inert', ''); }

    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      if (back.parentNode) back.parentNode.removeChild(back);
      document.body.style.removeProperty('overflow');
      // Cleared before focus goes back to the opener: focusing an element inside an inert
      // subtree does nothing at all, silently, and the opener lives in that subtree.
      if (background) { background.inert = false; background.removeAttribute('inert'); }
      openModal = null;
      restoreFocus(opener);
      if (opts && typeof opts.onClose === 'function') opts.onClose();
    }

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      const focusables = box.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }

    box.appendChild(h('div.modal-head', {},
      h('h2', { text: title }),
      h('button.icon-btn', { type: 'button', 'aria-label': 'Close', text: '×', on: { click: close } })
    ));
    append(box, build(close));

    back.appendChild(box);
    back.addEventListener('mousedown', function (e) {
      if (e.target === back && !(opts && opts.sticky)) close();
    });
    document.addEventListener('keydown', onKey, true);
    document.getElementById('modal-host').appendChild(back);
    document.body.style.setProperty('overflow', 'hidden');

    const auto = box.querySelector('input, textarea, select, button.primary');
    if (auto && auto.focus) auto.focus(); else box.focus();

    openModal = { close: close };
    return { close: close };
  }

  // A confirm that makes the consequence explicit rather than saying "Are you
  // sure?", which tells nobody anything.
  function confirm(opts) {
    return new Promise(function (resolve) {
      let settled = false;
      // Dismissing by Escape, backdrop or × is a "no". It must resolve, not hang: the
      // callers of confirm() await it before re-enabling the button that opened it, so a
      // promise that never settles leaves that control disabled with a spinner on it
      // until the user reloads the page.
      function settle(v) { if (settled) return; settled = true; resolve(v); }
      modal(opts.title, function (close) {
        function answer(v) { settle(v); close(); }
        return frag(
          h('p', { text: opts.body }),
          opts.consequence ? h('div.notice.warn', { text: opts.consequence }) : null,
          h('div.btn-row', { style: { 'margin-top': '16px', 'justify-content': 'flex-end' } },
            h('button.btn.secondary', { type: 'button', text: opts.cancelLabel || 'Cancel', on: { click: function () { answer(false); } } }),
            h('button.btn.' + (opts.danger ? 'danger' : 'primary'), {
              type: 'button', text: opts.confirmLabel || 'Confirm',
              on: { click: function () { answer(true); } }
            })
          )
        );
      }, { onClose: function () { settle(false); } });
    });
  }

  /* ---------------------------------------------------------- formatting */

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // Everything date-shaped in this app is a YYYY-MM-DD calendar string, never an
  // instant. Parsing one with new Date('2026-08-24') gives UTC midnight, which
  // in Brisbane is the previous day at 10am; that off-by-one is exactly how a
  // dose ends up logged against the wrong date. Parse the parts by hand.
  function parseDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function toISO(d) {
    const p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* The account's day, not the browser's.

     This was `toISO(new Date())`, which is the client-side twin of a server bug that was
     already found, fixed and written up in the README: the calendar day has to come from
     the timezone the user set, because the device clock is not it. Someone whose account
     says Australia/Brisbane, opening the app from a hotel in London at 9pm, has a device
     that says one day and an account that says the next. Every consumer of this function
     inherited that: the `max` on the log-dose date input, the "not yet" guard on future
     calendar days, the streak, "Today" in the relative-date formatter. So the client
     would offer a date the server then refused as future_date, and the two halves of the
     app disagreed about what day it was — the same class of fault, on the same app, that
     the server fix already documented. Mirrors api/lib/calc.js todayIn().

     Falls back to the device clock when there is no session yet (the login screen) or the
     stored timezone is one Intl will not accept. A wrong date is still better than a
     thrown exception on a screen that is only formatting a caption. */
  const TZ_FORMATTERS = {};
  function dayFormatter(tz) {
    if (TZ_FORMATTERS[tz] !== undefined) return TZ_FORMATTERS[tz];
    let f = null;
    try {
      f = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
      });
    } catch (e) { f = null; }
    TZ_FORMATTERS[tz] = f;
    return f;
  }

  function today() {
    const tz = session.user && session.user.timezone;
    const f = tz ? dayFormatter(tz) : null;
    if (!f) return toISO(new Date());
    // Assembled from parts rather than parsed out of a formatted string, because the
    // order and separators of a formatted date are a locale's business, not ours.
    const parts = {};
    f.formatToParts(new Date()).forEach(function (p) { parts[p.type] = p.value; });
    if (!parts.year || !parts.month || !parts.day) return toISO(new Date());
    return parts.year + '-' + parts.month + '-' + parts.day;
  }

  function addDays(iso, n) {
    const d = parseDate(iso);
    if (!d) return iso;
    d.setDate(d.getDate() + n);
    return toISO(d);
  }

  function daysBetween(a, b) {
    const da = parseDate(a), dbb = parseDate(b);
    if (!da || !dbb) return null;
    return Math.round((dbb - da) / 86400000);
  }

  function fmtDate(iso, style) {
    const d = parseDate(iso);
    if (!d) return String(iso || '');
    if (style === 'long') return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    if (style === 'month') return MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    return d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getFullYear();
  }

  // "Today", "Yesterday", "in 3 days" — used wherever the exact date matters
  // less than the distance from now.
  function relDate(iso) {
    const diff = daysBetween(today(), iso);
    if (diff === null) return String(iso || '');
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
    if (diff > 1 && diff <= 7) return 'In ' + diff + ' days';
    if (diff < -1 && diff >= -7) return diff * -1 + ' days ago';
    return fmtDate(iso);
  }

  function fmtDateTime(isoInstant) {
    const d = new Date(isoInstant);
    if (isNaN(d.getTime())) return '';
    const p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getFullYear() + ', ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  // Doses run from 0.05 mg to 15 mg in this catalogue. A fixed decimal count is
  // wrong at both ends, so significant digits are chosen per magnitude.
  function fmtMg(mg) {
    const n = Number(mg);
    if (!isFinite(n)) return '';
    if (n === 0) return '0 mg';
    if (n < 0.01) return (n * 1000).toFixed(1).replace(/\.0$/, '') + ' mcg';
    if (n < 1) return n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + ' mg';
    if (n < 10) return n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '') + ' mg';
    return n.toFixed(1).replace(/\.0$/, '') + ' mg';
  }

  function plural(n, one, many) {
    return n + ' ' + (Math.abs(n) === 1 ? one : (many || one + 's'));
  }

  /* Seven, not six, and deliberately not eight.

     Six was one short of the case this app is explicitly for: somebody running five to
     eight compounds at once. An eighth was tried and abandoned on measurement rather than
     taste. Every existing colour sits between 4.46:1 and 6.92:1 against the card surface,
     and inside that band the hue wheel has room for about seven a person can actually
     tell apart. The best eighth candidates were either out of family (a near-black blue
     at 13.5:1) or too close to something already here: a blue 48 units from teal, a rust
     43 from amber, against an existing worst pair of green/teal at 68. Olive was the one
     hue with real room, 80 units from its nearest neighbour at 4.70:1.

     The more important finding is why this list is no longer the whole answer. Simulating
     dichromacy over these colours collapses pairs that look obviously different here:
     green and rose land 19 units apart under deuteranopia, which is roughly one man in
     twelve, and amber and olive 16 apart under protanopia. Colour was never a safe way to
     tell one pen from another, at eight or at six.

     It stays because it is genuinely useful to most people at a glance, and it is now
     backed by initials(), which carries the same identity as text. Colour is the fast
     channel, the letters are the reliable one, and neither is asked to work alone. */
  const COLOURS = ['green', 'teal', 'amber', 'violet', 'rose', 'slate', 'olive'];
  function colourClass(name, prefix) {
    const c = COLOURS.indexOf(name) === -1 ? 'green' : name;
    return (prefix || 'c-') + c;
  }

  /* The first two alphanumerics of the label, uppercased: BPC-157 reads BP, TB-500 reads
     TB, NAD+ reads NA, "GLOW blend for skin and hair" reads GL.

     First-letter-of-each-word was the other candidate and it is worse here, because
     compound names are mostly one word with punctuation inside them, so it degrades to a
     single letter exactly where the list is longest and needs the most separation. Two
     characters off the front is also what people already write on the vial in marker.

     Two pens can still land on the same pair: Retatrutide and "Reta low" both read RE.
     They will not also share a colour unless there are more than seven cycles, and by
     then the schedule and dose lines underneath are carrying the difference. This is a
     second channel, not a unique key, and it is not sold as one. */
  function initials(label) {
    const chars = String(label === null || label === undefined ? '' : label).replace(/[^a-zA-Z0-9]/g, '');
    return chars ? chars.slice(0, 2).toUpperCase() : '?';
  }

  /* --------------------------------------------------- shared components */

  function pill(text, kind) { return h('span.pill' + (kind ? '.' + kind : ''), { text: text }); }

  /* The thing that identifies one pen from another in a list of eight: the cycle's colour
     carrying the compound's first two letters.

     It replaces a bare 10px dot. The dot was fine at one or two cycles and useless at
     eight, partly because the colour it was showing was the same green on every row (the
     create form pre-selected the first swatch and the server defaulted to the same one),
     and partly because a 10px circle cannot be told from another 10px circle by anyone
     who does not see those two hues as different.

     aria-hidden, and deliberately so. The compound name is always in the text beside it,
     so announcing "BP" first would make every row in the list start with a stutter of the
     name that follows. The chip is a visual shortcut for people scanning; it adds nothing
     for anyone listening, and adding it anyway would be adding noise, not access. */
  function penChip(label, colour) {
    return h('span.pen-chip', {
      class: colourClass(colour),
      text: initials(label),
      'aria-hidden': 'true'
    });
  }

  function metric(label, value, sub, unit) {
    return h('div.metric', {},
      h('div.k', { text: label }),
      h('div.v', {}, String(value), unit ? h('small', { text: ' ' + unit }) : null),
      sub ? h('div.sub', { text: sub }) : null
    );
  }

  /* ---------------------------------------------------------------- icons */

  /* These were Unicode geometric glyphs: ◎ for Today, ◈ for Cycles, ◭ for Progress.
     Three problems with that. They are drawn by whatever font happens to resolve them,
     so weight and size are inconsistent and unfixable. Several carried no meaning at all
     (▥ for the calculator, ▣ for saved items). And ◭ renders in most stacks as a filled
     warning triangle, which on the primary tab bar of a health app reads as a hazard
     sign sitting permanently over the word "Progress".

     So: a small hand-built set, one stroke weight, drawn on the same 24-unit grid, in
     currentColor so the active-state colour keeps working. Built through
     createElementNS because an <svg> from createElement is inert, and shape by shape
     because this app has no innerHTML anywhere (see the note at the top of this file).
     They are decorative: every one is inside a control that already has a text label or
     an aria-label, so each carries aria-hidden and adds nothing to the accessible name. */

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const ICONS = {
    /* A tick rather than a dot inside the calendar. Today and Calendar are adjacent in
       the rail at 19px, and a calendar-with-a-dot next to a calendar-with-a-grid is a
       distinction you have to squint for. A tick also says what the screen is: the list
       you come to mark off. */
    today: [['rect', { x: 3, y: 4.5, width: 18, height: 17, rx: 2.5 }],
      ['path', { d: 'M8 2v4M16 2v4M3 10h18' }],
      ['path', { d: 'M8.6 15.4l2.3 2.3 4.5-4.9' }]],
    cycles: [['path', { d: 'M17 1.5l3.5 3.5L17 8.5' }],
      ['path', { d: 'M3.5 11.5V10a4 4 0 0 1 4-4h13' }],
      ['path', { d: 'M7 22.5L3.5 19 7 15.5' }],
      ['path', { d: 'M20.5 12.5V14a4 4 0 0 1-4 4h-13' }]],
    calendar: [['rect', { x: 3, y: 4.5, width: 18, height: 17, rx: 2.5 }],
      ['path', { d: 'M8 2v4M16 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01' }]],
    vial: [['path', { d: 'M9 2.5h6' }],
      ['path', { d: 'M10 2.5v7L6.3 17a3.2 3.2 0 0 0 2.8 4.7h5.8a3.2 3.2 0 0 0 2.8-4.7L14 9.5v-7' }],
      ['path', { d: 'M7.6 15.5h8.8' }]],
    progress: [['path', { d: 'M22 7l-7.5 7.5-4-4L2.5 18' }],
      ['path', { d: 'M16.5 7H22v5.5' }]],
    timeline: [['path', { d: 'M4 6.5h9M8 12h11M6 17.5h7' }]],
    checkin: [['path', { d: 'M15.5 4.5H17A2.5 2.5 0 0 1 19.5 7v12.5A2.5 2.5 0 0 1 17 22H7a2.5 2.5 0 0 1-2.5-2.5V7A2.5 2.5 0 0 1 7 4.5h1.5' }],
      ['rect', { x: 8.5, y: 2, width: 7, height: 4.2, rx: 1.4 }],
      ['path', { d: 'M9 14l2.2 2.2L15.5 12' }]],
    measurements: [['rect', { x: 2, y: 8, width: 20, height: 8, rx: 2 }],
      ['path', { d: 'M7 8v3.2M12 8v4.4M17 8v3.2' }]],
    achievements: [['path', { d: 'M12 2.6l2.9 6 6.6.9-4.8 4.5 1.2 6.5-5.9-3.2-5.9 3.2 1.2-6.5L2.5 9.5l6.6-.9z' }]],
    library: [['path', { d: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' }],
      ['path', { d: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' }],
      ['path', { d: 'M8 7h8' }]],
    calculator: [['rect', { x: 4, y: 2, width: 16, height: 20, rx: 2.5 }],
      ['path', { d: 'M8 6.5h8' }],
      ['path', { d: 'M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5h.01' }]],
    research: [['circle', { cx: 10.8, cy: 10.8, r: 7 }],
      ['path', { d: 'M21 21l-5.2-5.2' }]],
    saved: [['path', { d: 'M19 21.5l-7-5-7 5V5a2.5 2.5 0 0 1 2.5-2.5h9A2.5 2.5 0 0 1 19 5z' }]],
    nova: [['path', { d: 'M20.5 11.8a8.2 8.2 0 0 1-8.8 8.2 9 9 0 0 1-3.2-.7L3.5 21l1.7-5a8.2 8.2 0 0 1 6.6-12.2 8.2 8.2 0 0 1 8.7 8z' }],
      ['path', { d: 'M12 7.5l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z' }]],
    notifications: [['path', { d: 'M18 8.5a6 6 0 0 0-12 0c0 6.5-2.5 8.5-2.5 8.5h17S18 15 18 8.5' }],
      ['path', { d: 'M13.7 21a2 2 0 0 1-3.4 0' }]],
    reorder: [['path', { d: 'M6.5 2.5L3.5 6.5v13A2.5 2.5 0 0 0 6 22h12a2.5 2.5 0 0 0 2.5-2.5v-13l-3-4z' }],
      ['path', { d: 'M3.5 6.5h17' }],
      ['path', { d: 'M16 10.5a4 4 0 0 1-8 0' }]],
    settings: [['path', { d: 'M4 21.5v-6.5M4 11V2.5M12 21.5v-8.5M12 9V2.5M20 21.5v-4.5M20 13V2.5' }],
      ['path', { d: 'M1.5 15h5M9.5 9h5M17.5 17h5' }]],
    admin: [['path', { d: 'M12 22s8-4.2 8-10.2V5.2L12 2 4 5.2v6.6C4 17.8 12 22 12 22z' }],
      ['path', { d: 'M9.2 11.8l2 2 3.6-3.8' }]],
    // Empty states only. Nothing here is on the nav.
    inbox: [['path', { d: 'M21.5 12.5h-5l-1.5 3h-6l-1.5-3h-5' }],
      ['path', { d: 'M6 3.5h12l3.5 9v6A2.5 2.5 0 0 1 19 21H5a2.5 2.5 0 0 1-2.5-2.5v-6z' }]],
    chart: [['path', { d: 'M3 3v16.5A1.5 1.5 0 0 0 4.5 21H21' }],
      ['path', { d: 'M7.5 16.5v-4M12 16.5v-8M16.5 16.5v-5.5' }]]
  };

  /* Named so a typo is loud rather than an invisible blank box. There is no runtime
     source of icon names, they are all literals in this codebase, so an unknown name is
     always a bug being written and never a value arriving from a user. */
  function icon(name, cls) {
    const shapes = ICONS[name];
    if (!shapes) throw new Error('icon: no such icon "' + name + '"');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.75');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    // className on an SVG element is a read-only SVGAnimatedString, so it has to be set
    // as an attribute. Assigning it the way h() does would silently do nothing.
    svg.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
    shapes.forEach(function (s) {
      const el = document.createElementNS(SVG_NS, s[0]);
      for (const k of Object.keys(s[1])) el.setAttribute(k, String(s[1][k]));
      svg.appendChild(el);
    });
    return svg;
  }

  function empty(iconName, title, body, action) {
    return h('div.empty', {},
      h('div.empty-ic', {}, icon(iconName)),
      h('h3', { text: title }),
      h('p.small', { text: body }),
      action ? h('div', { style: { 'margin-top': '16px' } }, action) : null
    );
  }

  function skeleton(lines) {
    const box = h('div.card');
    for (let i = 0; i < (lines || 3); i++) {
      box.appendChild(h('div.skel.skel-line', { style: { width: (60 + Math.min(35, i * 13)) + '%' } }));
    }
    return box;
  }

  // A button that shows it is working and cannot be double-fired. Every mutating
  // action in this app goes through it, because a double-tap on "log dose" over
  // a slow connection is the most likely duplicate in the whole system.
  function actionButton(label, kind, fn) {
    let busy = false;
    const btn = h('button.btn.' + (kind || 'primary'), { type: 'button', text: label });
    btn.addEventListener('click', async function () {
      if (busy) return;
      busy = true;
      /* aria-disabled, not disabled. A disabled element cannot hold focus, so the
         browser drops focus to <body> the instant this is pressed: a keyboard user who
         logs a dose is thrown to the top of the document, hears nothing, and has to tab
         back down to where they were. The `busy` flag above is what actually prevents
         the double-fire, which was the only job `disabled` was doing here. */
      btn.setAttribute('aria-disabled', 'true');
      btn.setAttribute('aria-busy', 'true');
      const original = btn.textContent;
      clear(btn).appendChild(h('span.spinner', { 'aria-hidden': 'true' }));
      btn.appendChild(document.createTextNode(' Working'));
      try {
        await fn();
      } catch (e) {
        toast(e.message || 'That did not work.', 'err');
      } finally {
        busy = false;
        btn.removeAttribute('aria-disabled');
        btn.removeAttribute('aria-busy');
        clear(btn).textContent = original;
      }
    });
    return btn;
  }

  // Says a control is working, without taking focus off it.
  //
  // Setting .disabled on the button someone just pressed makes the browser move focus to
  // <body>. On a form that fails validation that is the worst possible moment for it: the
  // error appears, focus is at the top of the document, nothing is announced, and the user
  // has to tab back down to find out what went wrong. aria-disabled says the same thing to
  // assistive technology and keeps the element focusable. It does NOT block the click, so
  // the caller must keep its own re-entry guard, which every caller here already had.
  // The label argument is optional to callers but never optional in the result: when it is
  // omitted the button says "Working" and its original text is restored on the way out.
  // Four call sites used to omit it, and on those the only sign that anything was happening
  // was aria-busy, which is a region-level hint that most readers say nothing about on a
  // button. Pressing Save on a slow connection gave no feedback at all, and the second
  // press was swallowed silently by the caller's re-entry guard.
  function setBusy(el, isBusy, label) {
    if (!el) return;
    if (isBusy) {
      el.setAttribute('aria-disabled', 'true');
      el.setAttribute('aria-busy', 'true');
      // Captured once. A double-press must not save "Working" as the original.
      if (el.dataset.restoreLabel === undefined) el.dataset.restoreLabel = el.textContent;
      el.textContent = label || 'Working';
    } else {
      el.removeAttribute('aria-disabled');
      el.removeAttribute('aria-busy');
      el.textContent = label || el.dataset.restoreLabel || el.textContent;
      delete el.dataset.restoreLabel;
    }
  }

  // A sideways-scrolling box that a keyboard can actually scroll.
  //
  // .table-wrap is overflow-x: auto. In Chrome and Safari a scroll container with no
  // focusable children inside it cannot be reached by keyboard at all, so on a phone the
  // right-hand columns of a table are simply unreachable without a mouse or a touch
  // gesture. That is WCAG 2.1.1, and on these screens the columns being cut off are the
  // numbers the screen exists to show. Firefox makes such containers focusable on its
  // own; the other two do not, which is why this looks fine in one browser and fails in
  // the two that most people use.
  //
  // The tab stop is added ONLY while the content is genuinely wider than the box. An
  // unconditional tabindex would drop a silent, empty stop into the tab order of every
  // desktop screen where there is nothing to scroll, which trades one nuisance for
  // another. Every table in the app goes through here so that a new one cannot be added
  // without it: grep for 'table-wrap' and this should be the only construction site.
  function scrollBox(label, content) {
    const wrap = h('div.table-wrap', {}, content);
    function measure() {
      // +1 absorbs the sub-pixel difference a fractional layout width can leave behind.
      if (wrap.scrollWidth > wrap.clientWidth + 1) {
        wrap.setAttribute('tabindex', '0');
        wrap.setAttribute('role', 'group');
        wrap.setAttribute('aria-label', label + ', scrolls sideways');
      } else {
        wrap.removeAttribute('tabindex');
        wrap.removeAttribute('role');
        wrap.removeAttribute('aria-label');
      }
    }
    /* Measured on resize, not once: a table that fits in landscape does not fit in
       portrait, and the tab stop has to appear and disappear with the overflow.

       BOTH boxes are observed, and the inner one is the one that actually matters. The
       wrapper is a block-level div whose width comes from its parent, so when the table
       inside it grows the wrapper's own box does not change and a wrapper-only observer
       never fires. Two tables here are filled in after first paint (the admin audit log,
       and the vial history that re-renders after every dose), so the tab stop would have
       been decided by a measurement taken while the table was still empty and then stayed
       wrong for the life of the screen. */
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(wrap);
      if (content && content.nodeType === 1) ro.observe(content);
    } else {
      setTimeout(measure, 0);
    }
    return wrap;
  }

  // A labelled field. Returns { wrap, input, setError } so a caller can attach
  // a validation message without hunting through the DOM for it.
  function field(label, input, hint) {
    const id = input.id || ('f' + Math.random().toString(36).slice(2, 9));
    input.id = id;

    /* The hint is described, not merely displayed. Fifty-seven fields in this app pass a
       hint and not one of them used to reference it, so a screen reader user landed on the
       input, heard the label, and never learned what was actually wanted: the password
       rules, the vial and water figures the click maths depends on, the date formats. All
       of it was sighted-only. One line here fixes every call site at once, which is most of
       the reason this helper exists rather than each screen building its own fields. */
    const hintEl = hint ? h('div.hint', { id: id + '-hint', text: hint }) : null;

    /* The id is given at construction rather than lazily on first error, and below the
       element is revealed BEFORE its text is written. Both matter: a number of screen
       readers register a live region at the moment it is inserted and do not re-fire for a
       mutation made while it is still hidden, so writing the message first and un-hiding it
       second can announce nothing at all. */
    const err = h('div.err-msg', { id: id + '-err', hidden: true, role: 'alert' });

    const wrap = h('div.field', {},
      h('label', { for: id, text: label }),
      input,
      hintEl,
      err
    );

    /* The description is a LIST, and an error is appended to the hint rather than
       replacing it. Overwriting threw the format rule away at precisely the moment the
       user had just got the format wrong. */
    function describe(withError) {
      const ids = [];
      if (hintEl) ids.push(id + '-hint');
      if (withError) ids.push(id + '-err');
      if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
      else input.removeAttribute('aria-describedby');
    }
    describe(false);

    return {
      wrap: wrap, input: input,
      setError: function (msg) {
        if (msg) {
          err.hidden = false;
          err.textContent = msg;
          input.setAttribute('aria-invalid', 'true');
          describe(true);
        } else {
          err.hidden = true;
          err.textContent = '';
          input.removeAttribute('aria-invalid');
          /* Clearing the association matters as much as setting it. It used to be left
             pointing at a now-hidden div for the rest of the page's life, so on a form
             where one field was corrected and another still failed, the corrected input
             went on advertising a description that resolved to nothing. On signup that
             compounded across three fields. */
          describe(false);
        }
      }
    };
  }

  /* One toggle group, built once and used by both screens that ask the questionnaire.

     It exists because those two screens write to the same stored field. Onboarding asks
     the question the first time and Settings > About you edits the answer afterwards, and
     until now each built its own row of buttons with its own idea of what a valid answer
     was. That is survivable while every question takes exactly one answer. It stops being
     survivable the moment one of them takes several and has an option that cannot be
     combined with the others: two implementations of "Prefer not to say clears the rest"
     is two chances to get it wrong, and the screen that got it wrong would be writing an
     answer the other screen cannot represent.

     `q` is the question as the server defines it, so the option list, the multi flag and
     the exclusive option all arrive from the one place that decides them. The caller gets
     back the element and a getter, and is told about changes; it keeps ownership of what
     happens next, because onboarding advances a step on a single-answer tap and Settings
     waits for Save.

     Selection order is deliberately not preserved. The value is re-sorted into the order
     the options are declared in, so two users who picked the same three goals in a
     different sequence store the same thing and the display cannot drift from the form. */
  function choiceGroup(q, options) {
    const cfg = options || {};
    const multi = q.type === 'multi';
    const exclusive = q.exclusive || null;
    const all = q.options || [];

    // A legacy single answer widens to a one-item list rather than being discarded, so a
    // question that used to take one answer can start taking several without anybody
    // losing what they already said.
    let value = multi
      ? (Array.isArray(cfg.selected) ? all.filter(function (o) { return cfg.selected.indexOf(o) !== -1; })
        : (cfg.selected ? [cfg.selected] : []))
      : (cfg.selected || null);

    const list = h('div.choice-list', {
      role: 'group',
      /* Says it can take more than one before the first tap, for someone who never sees
         the note next to it. No separator is added, because every question in the set ends
         in a question mark and a screen reader would otherwise read "tracking for question
         mark full stop". */
      'aria-label': multi ? q.label + ' Choose as many as apply.' : q.label
    });
    const btns = [];

    function isOn(opt) { return multi ? value.indexOf(opt) !== -1 : value === opt; }
    function paint() {
      btns.forEach(function (b, i) { b.setAttribute('aria-pressed', isOn(all[i]) ? 'true' : 'false'); });
    }

    all.forEach(function (opt) {
      const btn = h('button.choice', { type: 'button' }, h('span.t', { text: opt }));
      btn.addEventListener('click', function () {
        if (multi) {
          if (isOn(opt)) {
            value = value.filter(function (x) { return x !== opt; });
          } else if (exclusive && opt === exclusive) {
            // "Prefer not to say" alongside three stated goals is not an answer, it is a
            // contradiction. Picking it means picking it instead of the rest.
            value = [opt];
          } else {
            value = value.filter(function (x) { return x !== exclusive; }).concat([opt]);
          }
          value = all.filter(function (o) { return value.indexOf(o) !== -1; });
        } else {
          value = (cfg.allowClear && value === opt) ? null : opt;
        }
        paint();
        if (cfg.onChange) cfg.onChange(multi ? value.slice() : value, opt);
      });
      btns.push(btn);
      list.appendChild(btn);
    });

    paint();
    return { el: list, get: function () { return multi ? value.slice() : value; } };
  }

  // The standing regulatory line. It is a function rather than a constant so a
  // screen can add the sentence that applies to it without restating the rest.
  function complianceNote(extra) {
    return h('p.compliance-note', {
      text: 'NovaPeptides supplies research materials. Nothing in this tracker is medical advice, a dosing recommendation or a statement that any compound works. ' +
        (extra ? extra + ' ' : '') +
        'Decisions about what to take belong to you and a qualified person who knows your history.'
    });
  }

  /* Every rule the server actually enforces, in one sentence, in one place.

     The two screens that take a password each carried their own hint and each named a
     single rule: "At least 10 characters." The server enforces four. So someone could
     read the hint, satisfy it exactly, type `password123`, and be refused for a reason
     the app had given them no way to anticipate. Being told the bar and then failing at
     the bar is the moment a signup gets abandoned, and it happens on the one screen with
     nothing else on it to reassure them.

     Kept here rather than in each view because the two copies had already drifted apart
     into two different sentences saying the same wrong thing, and a third screen will
     eventually want it. Anything added to validate.password belongs in this string on
     the same commit. */
  const passwordHint = 'At least 10 characters, up to 200. No symbols required, but ' +
    'common or obviously simple passwords are refused, so length is what helps.';

  NOVA.h = h;
  NOVA.clear = clear;
  NOVA.frag = frag;
  NOVA.append = append;
  NOVA.api = api;
  NOVA.ApiError = ApiError;
  NOVA.cookie = cookie;
  NOVA.session = session;
  NOVA.router = router;
  NOVA.toast = toast;
  NOVA.announce = announce;
  NOVA.modal = modal;
  NOVA.confirm = confirm;
  NOVA.ui = {
    pill: pill, metric: metric, empty: empty, skeleton: skeleton, icon: icon,
    actionButton: actionButton, setBusy: setBusy, scrollBox: scrollBox, penChip: penChip,
    field: field, choiceGroup: choiceGroup, complianceNote: complianceNote, passwordHint: passwordHint
  };
  NOVA.fmt = {
    parseDate: parseDate, toISO: toISO, today: today, addDays: addDays, daysBetween: daysBetween,
    date: fmtDate, relDate: relDate, dateTime: fmtDateTime, mg: fmtMg, plural: plural,
    colourClass: colourClass, COLOURS: COLOURS, MONTHS: MONTHS, DAYS: DAYS, initials: initials
  };

})(window.NOVA);
