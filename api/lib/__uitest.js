/* ===========================================================================
   __uitest.js — a smoke test for the /tracker front end.
   ---------------------------------------------------------------------------
   WHAT THIS IS AND, MORE IMPORTANTLY, WHAT IT IS NOT.

   It is a very small DOM standing in for a browser: enough of createElement,
   textContent, attributes, events and a hash location for core.js and the view
   files to run unmodified, driven against a real server over real HTTP with a
   real session cookie. Every route gets rendered and its output inspected.

   It is NOT a browser. It does not lay anything out, it does not apply a line
   of CSS, and it cannot tell you that something is unreadable at 375px or that
   a button is under the tab bar. Anything visual still has to be looked at.

   What it does catch is the entire class of defect that would otherwise reach
   a user first: a view calling a helper that does not exist, a route pointing
   at an undefined handler, an API shape the screen did not expect, a crash on
   an empty account. Those are worth catching without a browser.

   Run:  node api/lib/__uitest.js [baseUrl]
   =========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const BASE = process.argv[2] || 'http://127.0.0.1:3321';
const USER_DIR = path.join(__dirname, '..', '..', 'tracker');

/* ============================================================ a small DOM */

function Style() { this._p = {}; }
Style.prototype.setProperty = function (k, v) { this._p[k] = v; };
Style.prototype.removeProperty = function (k) { delete this._p[k]; };
Style.prototype.getPropertyValue = function (k) { return this._p[k] || ''; };

function TextNode(text) { this.nodeType = 3; this.textContent = String(text); this.parentNode = null; }

function Fragment() { this.nodeType = 11; this.childNodes = []; }
Fragment.prototype.appendChild = function (n) { this.childNodes.push(n); return n; };

function Element(tag, ns) {
  this.nodeType = 1;
  this.tagName = String(tag).toUpperCase();
  this.namespaceURI = ns || null;
  this.attributes = Object.create(null);
  this.childNodes = [];
  this.parentNode = null;
  // dataset writes through to data-* attributes, as it does in a browser, so a
  // [data-path] selector finds what el.dataset.path set.
  const el = this;
  const dashed = function (k) { return String(k).replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }); };
  this.dataset = new Proxy({}, {
    get: function (_, k) { return el.attributes['data-' + dashed(k)]; },
    set: function (_, k, v) { el.attributes['data-' + dashed(k)] = String(v); return true; },
    has: function (_, k) { return ('data-' + dashed(k)) in el.attributes; },
    deleteProperty: function (_, k) { delete el.attributes['data-' + dashed(k)]; return true; },
    ownKeys: function () {
      return Object.keys(el.attributes).filter(function (a) { return a.indexOf('data-') === 0; })
        .map(function (a) { return a.slice(5); });
    },
    getOwnPropertyDescriptor: function () { return { enumerable: true, configurable: true }; }
  });
  this.style = new Style();
  this._on = Object.create(null);
  // Form controls carry a value in a browser whether or not anyone set one, and
  // views legitimately read `input.value.trim()` on a field nobody has touched.
  // A stub that leaves it undefined invents failures in correct code.
  if (this.tagName === 'INPUT' || this.tagName === 'TEXTAREA' || this.tagName === 'SELECT') {
    this.value = '';
    this.checked = false;
  }
  /* A <select> reports the value of its selected option, or of the first option when
     none is marked. A flat `this.value = ''` is wrong for every select that has
     options, and the wrongness is the kind that hides rather than fails: a test that
     dispatches `change` without assigning a value first drives the view with an empty
     string, which a browser would never hand it. That is how the week picker on the
     check-in screen came to announce "Showing the week of ." in the harness, a state
     the real control cannot produce. Assigning to .value still wins, as it does in a
     browser, so nothing that sets a value first behaves differently. */
  if (this.tagName === 'SELECT') {
    let assigned = null;
    Object.defineProperty(this, 'value', {
      configurable: true,
      enumerable: true,
      get: function () {
        if (assigned !== null) return assigned;
        const opts = this.querySelectorAll('option');
        for (const o of opts) if (o.selected) return optionValue(o);
        return opts.length ? optionValue(opts[0]) : '';
      },
      /* A browser will not accept a value no option carries: assigning one leaves the
         select reading "". Reproduced here because the alternative lets a test assign
         a value the control could never hold and then assert it reads back, which
         proves only that the assignment happened. */
      set: function (v) {
        const want = v === null || v === undefined ? '' : String(v);
        const opts = this.querySelectorAll('option');
        for (const o of opts) if (optionValue(o) === want) { assigned = want; return; }
        assigned = '';
      }
    });
  }
}

// An <option> with no value attribute falls back to its own text, as in a browser.
function optionValue(o) {
  return o.value !== undefined && o.value !== null && o.value !== '' ? o.value : o.textContent;
}

// Attribute-backed properties, so `el.hidden = false` clears the attribute the
// way it does in a browser. The error-notice assertions depend on it.
function attrProp(name, attr, empty) {
  Object.defineProperty(Element.prototype, name, {
    get: function () { return attr in this.attributes ? this.attributes[attr] : (empty === undefined ? '' : empty); },
    set: function (v) {
      if (v === false || v === null || v === undefined) delete this.attributes[attr];
      else this.attributes[attr] = v === true ? '' : String(v);
    }
  });
}
attrProp('className', 'class');
attrProp('id', 'id');
Object.defineProperty(Element.prototype, 'hidden', {
  get: function () { return 'hidden' in this.attributes; },
  set: function (v) { if (v) this.attributes.hidden = ''; else delete this.attributes.hidden; }
});
Object.defineProperty(Element.prototype, 'disabled', {
  get: function () { return 'disabled' in this.attributes; },
  set: function (v) { if (v) this.attributes.disabled = ''; else delete this.attributes.disabled; }
});
Object.defineProperty(Element.prototype, 'firstChild', {
  get: function () { return this.childNodes[0] || null; }
});
Object.defineProperty(Element.prototype, 'classList', {
  get: function () {
    const el = this;
    const list = function () { return String(el.className || '').split(/\s+/).filter(Boolean); };
    return {
      add: function (c) { const l = list(); if (l.indexOf(c) === -1) { l.push(c); el.className = l.join(' '); } },
      remove: function (c) { el.className = list().filter(function (x) { return x !== c; }).join(' '); },
      contains: function (c) { return list().indexOf(c) !== -1; },
      /* Present in every browser and absent here, which is worse than a shim being
         incomplete: app code that is correct crashes the harness, so the failure reads as
         a bug in the feature rather than a gap in the fake DOM. Second argument honoured
         because that is the form worth using, since it states the condition rather than
         relying on what the class happened to be. */
      toggle: function (c, force) {
        const on = force === undefined ? list().indexOf(c) === -1 : !!force;
        if (on) this.add(c); else this.remove(c);
        return on;
      }
    };
  }
});
Object.defineProperty(Element.prototype, 'textContent', {
  get: function () {
    return this.childNodes.map(function (n) {
      return n.nodeType === 3 ? n.textContent : (n.nodeType === 1 ? n.textContent : '');
    }).join('');
  },
  set: function (v) {
    this.childNodes = [];
    if (v !== '' && v !== null && v !== undefined) this.appendChild(new TextNode(v));
  }
});

Element.prototype.appendChild = function (node) {
  if (node && node.nodeType === 11) {
    const kids = node.childNodes.slice();
    node.childNodes = [];
    kids.forEach(function (k) { this.appendChild(k); }, this);
    return node;
  }
  if (node.parentNode && node.parentNode.removeChild) node.parentNode.removeChild(node);
  node.parentNode = this;
  this.childNodes.push(node);
  return node;
};
/* Removing the focused element drops focus, exactly as a browser does.

   Without this the mini-DOM keeps pointing activeElement at a node that is no longer in
   the document, and the whole class of "this re-render destroyed the control the user was
   on" bug becomes invisible to the harness: every check still sees a plausible-looking
   focused element and passes. A browser resets to <body>, which is why that bug shows up
   as a tab-from-the-top for a keyboard user. null is this harness's <body>. */
function dropFocusWithin(node) {
  const active = DOC.activeElement;
  if (!active) return;
  for (let n = active; n; n = n.parentNode) {
    if (n === node) { DOC.activeElement = null; return; }
  }
}
Element.prototype.removeChild = function (node) {
  const i = this.childNodes.indexOf(node);
  if (i !== -1) this.childNodes.splice(i, 1);
  dropFocusWithin(node);
  node.parentNode = null;
  return node;
};
Element.prototype.replaceChild = function (fresh, stale) {
  const i = this.childNodes.indexOf(stale);
  if (i === -1) throw new Error('replaceChild: node is not a child');
  this.childNodes[i] = fresh;
  fresh.parentNode = this;
  dropFocusWithin(stale);
  stale.parentNode = null;
  return stale;
};
Element.prototype.insertBefore = function (fresh, ref) {
  const i = ref ? this.childNodes.indexOf(ref) : -1;
  if (i === -1) return this.appendChild(fresh);
  this.childNodes.splice(i, 0, fresh);
  fresh.parentNode = this;
  return fresh;
};
Element.prototype.setAttribute = function (k, v) {
  if (k === 'class') { this.className = v; return; }
  this.attributes[k] = String(v);
};
Element.prototype.getAttribute = function (k) { return k in this.attributes ? this.attributes[k] : null; };
Element.prototype.removeAttribute = function (k) { delete this.attributes[k]; };
Element.prototype.hasAttribute = function (k) { return k in this.attributes; };
Element.prototype.addEventListener = function (t, fn) { (this._on[t] = this._on[t] || []).push(fn); };
Element.prototype.removeEventListener = function (t, fn) {
  if (!this._on[t]) return;
  this._on[t] = this._on[t].filter(function (f) { return f !== fn; });
};
Element.prototype.dispatchEvent = function (evt) {
  const fns = this._on[evt.type] || [];
  evt.target = evt.target || this;
  evt.preventDefault = evt.preventDefault || function () { evt.defaultPrevented = true; };
  evt.stopPropagation = evt.stopPropagation || function () {};
  fns.slice().forEach(function (f) { f.call(this, evt); }, this);
  return !evt.defaultPrevented;
};
Element.prototype.click = function () { return this.dispatchEvent({ type: 'click' }); };
/* focus() on a node that is not in the document does nothing at all, silently, and
   activeElement stays where it was. Modelled because that is the entire failure mode of
   handing focus back after a re-render: the call looks like it worked, and a shim that
   accepted it would keep reporting a plausible focused element for a user who is actually
   sitting on <body> at the top of the page. */
Element.prototype.focus = function () { if (DOC.contains(this)) DOC.activeElement = this; };
Element.prototype.blur = function () { if (DOC.activeElement === this) DOC.activeElement = null; };

/* A selector matcher that covers what this codebase actually uses:
   tag, .class, #id, [attr], [attr="value"], :not([attr]), and comma lists. */
function matches(el, sel) {
  return sel.split(',').some(function (part) {
    const s = part.trim();
    if (!s) return false;
    let rest = s;
    let ok = true;

    rest = rest.replace(/:not\(([^)]*)\)/g, function (_, inner) {
      if (matches(el, inner)) ok = false;
      return '';
    });
    if (!ok) return false;

    rest = rest.replace(/\[([A-Za-z0-9_-]+)(?:=("?)([^\]"]*)\2)?\]/g, function (_, name, __, val) {
      const has = el.hasAttribute(name);
      if (val === undefined || val === '') { if (!has) ok = false; }
      else if (String(el.getAttribute(name)) !== String(val)) ok = false;
      return '';
    });
    if (!ok) return false;

    const classes = [];
    rest = rest.replace(/\.([A-Za-z0-9_-]+)/g, function (_, c) { classes.push(c); return ''; });
    rest = rest.replace(/#([A-Za-z0-9_-]+)/g, function (_, id) { if (el.id !== id) ok = false; return ''; });
    if (!ok) return false;

    const tag = rest.trim();
    /* Everything this shim understands has been consumed by now, so what is left must be a
       bare tag name. If it is not, the selector used syntax this matcher does not
       implement, and the honest response is to say so rather than to quietly match
       nothing.

       Silence was the old behaviour and it is the dangerous one: `a[href^="http"]` is not
       handled by the attribute regex above, so it fell through to here, failed the tag
       comparison, and returned zero elements. Zero elements reads exactly like "the
       element is not on the page", so a check asserting an element is ABSENT passes on a
       typo, and one asserting it is PRESENT reports a defect that is not there. Measured:
       this cost a real debugging cycle in this file, on an assertion that was correct. */
    if (tag && tag !== '*' && !/^[A-Za-z][A-Za-z0-9]*$/.test(tag)) {
      throw new Error('the test DOM does not implement the selector "' + s + '" (left over: "'
        + tag + '"). It handles tags, .class, #id, [attr], [attr=value] and :not(). '
        + 'Rewrite the query, or teach matches() the syntax, but do not leave it: an '
        + 'unsupported selector matches nothing, which is indistinguishable from a passing '
        + 'absence check.');
    }
    if (tag && tag !== '*' && el.tagName !== tag.toUpperCase()) return false;
    return classes.every(function (c) { return el.classList.contains(c); });
  });
}

function walk(node, fn) {
  (node.childNodes || []).forEach(function (c) {
    if (c.nodeType === 1) { fn(c); walk(c, fn); }
  });
}
Element.prototype.querySelectorAll = function (sel) {
  const out = [];
  walk(this, function (el) { if (matches(el, sel)) out.push(el); });
  return out;
};
Element.prototype.querySelector = function (sel) { return this.querySelectorAll(sel)[0] || null; };
/* contains(), which every real node has, and which is how code asks the one question this
   harness already goes out of its way to answer honestly: is this element still in the
   document, or did a re-render throw it away? Without it here, code that checks before
   touching a possibly-detached node crashes the harness instead of being tested by it. */
Element.prototype.contains = function (node) {
  for (let n = node; n; n = n.parentNode) if (n === this) return true;
  return false;
};

/* ------------------------------------------------------------- document */

const DOC = {
  activeElement: null,
  title: '',
  cookie: '',
  createElement: function (t) { return new Element(t); },
  createElementNS: function (ns, t) { return new Element(t, ns); },
  createTextNode: function (t) { return new TextNode(t); },
  createDocumentFragment: function () { return new Fragment(); },
  addEventListener: function () {},
  removeEventListener: function () {},
  getElementById: function (id) {
    let found = null;
    walk(DOC.body, function (el) { if (!found && el.id === id) found = el; });
    return found;
  },
  contains: function (node) { return DOC.body.contains(node); },
  querySelector: function (s) { return DOC.body.querySelector(s); },
  querySelectorAll: function (s) { return DOC.body.querySelectorAll(s); }
};
DOC.body = new Element('body');
DOC.body.style = new Style();
['root', 'live', 'toasts', 'modal-host'].forEach(function (id) {
  const el = new Element('div');
  el.id = id;
  DOC.body.appendChild(el);
});

/* -------------------------------------------------------------- window */

const hashListeners = [];
let currentHash = '';

const location = {
  href: BASE + '/tracker',
  pathname: '/tracker',
  get hash() { return currentHash; },
  set hash(v) {
    const next = v.charAt(0) === '#' ? v : '#' + v;
    if (next === currentHash) return;
    currentHash = next;
    fireHash();
  },
  replace: function (v) {
    const next = v.charAt(0) === '#' ? v : '#' + v;
    if (next === currentHash) return;
    currentHash = next;
    fireHash();
  },
  reload: function () {}
};
function fireHash() {
  setTimeout(function () { hashListeners.slice().forEach(function (f) { f({ type: 'hashchange' }); }); }, 0);
}

/* --------------------------------------------------------- cookie jar */

const jar = Object.create(null);

function cookieHeader() {
  return Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; ');
}
Object.defineProperty(DOC, 'cookie', {
  get: function () { return cookieHeader(); },
  set: function () { /* the app never writes cookies; the server does */ }
});

async function harnessFetch(url, options) {
  const opts = Object.assign({}, options || {});
  opts.headers = Object.assign({}, opts.headers || {});
  const ck = cookieHeader();
  if (ck) opts.headers.Cookie = ck;
  opts.redirect = 'manual';
  const res = await fetch(url.indexOf('http') === 0 ? url : BASE + url, opts);
  let setCookies = [];
  if (typeof res.headers.getSetCookie === 'function') setCookies = res.headers.getSetCookie();
  else if (res.headers.get('set-cookie')) setCookies = [res.headers.get('set-cookie')];
  setCookies.forEach(function (line) {
    const first = String(line).split(';')[0];
    const eq = first.indexOf('=');
    if (eq === -1) return;
    const name = first.slice(0, eq).trim();
    const val = first.slice(eq + 1).trim();
    if (val === '' || /Max-Age=0/i.test(line)) delete jar[name];
    else jar[name] = val;
  });
  return res;
}

/* ------------------------------------------------------------- sandbox */

const sandbox = {
  console: console,
  setTimeout: setTimeout, clearTimeout: clearTimeout,
  setInterval: setInterval, clearInterval: clearInterval,
  Promise: Promise, JSON: JSON, Math: Math, Date: Date, Intl: Intl,
  Number: Number, String: String, Boolean: Boolean, Array: Array, Object: Object,
  RegExp: RegExp, Error: Error, isFinite: isFinite, isNaN: isNaN, parseInt: parseInt, parseFloat: parseFloat,
  encodeURIComponent: encodeURIComponent, decodeURIComponent: decodeURIComponent,
  document: DOC,
  location: location,
  history: { length: 1, back: function () {}, pushState: function () {}, replaceState: function () {} },
  navigator: { clipboard: { writeText: async function () {} }, userAgent: 'nova-uitest' },
  fetch: harnessFetch,
  scrollTo: function () {},
  requestAnimationFrame: function (fn) { return setTimeout(fn, 0); },
  addEventListener: function (t, fn) { if (t === 'hashchange') hashListeners.push(fn); },
  removeEventListener: function () {}
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

const FILES = ['core.js', 'views-auth.js', 'views-track.js', 'views-library.js',
  'views-research.js', 'views-progress.js', 'views-settings.js', 'app.js'];

/* =========================================================== the test run */

let pass = 0, fail = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) { pass++; return true; }
  fail++;
  failures.push(name + (detail ? ' — ' + detail : ''));
  return false;
}

function settle(ticks) {
  // Let queued hashchange dispatches and any in-flight awaits drain.
  let p = Promise.resolve();
  for (let i = 0; i < (ticks || 6); i++) {
    p = p.then(function () { return new Promise(function (r) { setTimeout(r, 12); }); });
  }
  return p;
}

function rootText() { return DOC.getElementById('root').textContent; }

function errorNotices() {
  // A visible error notice. `hidden` ones are the forms' pre-armed slots.
  return DOC.getElementById('root').querySelectorAll('.notice.err')
    .filter(function (n) { return !n.hidden && n.textContent.trim(); });
}

async function go(hash) {
  currentHash = '';                 // force the setter to fire even for a repeat
  location.hash = hash;
  await settle();
}

// `expectNotice` names a screen whose red notice is the point of the screen
// rather than a fault. Only one qualifies: the admin system page is supposed to
// shout when the development file driver is serving real accounts.
async function renders(label, hash, expectSome, expectNotice) {
  await go(hash);
  const text = rootText();
  const title = DOC.title;
  const errs = errorNotices().map(function (n) { return n.textContent.slice(0, 90); });

  // UITEST_DUMP=1 prints what each screen actually said. A test that only
  // asserts "something rendered" passes just as happily on a not-found page,
  // so the output is worth reading once by eye before trusting the tick.
  if (process.env.UITEST_DUMP) {
    const heading = DOC.getElementById('root').querySelector('h1');
    console.log('\n--- ' + label + ' (' + hash + ') h1=' + (heading ? heading.textContent : '(none)') + '\n    '
      + text.replace(/\s+/g, ' ').slice(0, 220));
  }

  if (!check(label + ' renders content', text.length > 40, text.length + ' chars')) return;
  check(label + ' did not hit the error screen',
    title.indexOf('Something went wrong') === -1 && title.indexOf('No connection') === -1,
    'document.title = ' + title);
  if (expectNotice) {
    check(label + ' warns about ' + expectNotice,
      errs.some(function (e) { return e.indexOf(expectNotice) !== -1; }), errs.join(' | '));
  } else {
    check(label + ' has no unexpected error notice', errs.length === 0, errs.join(' | '));
  }
  if (expectSome) {
    check(label + ' shows "' + expectSome + '"', text.indexOf(expectSome) !== -1,
      'not found in ' + text.length + ' chars');
  }
}

async function main() {
  /* 0. Server reachable before anything else, so a dead port reads as a dead port rather
        than forty mysterious front-end failures.

        The answer is then read, not just counted. This path was pinged here for months and
        the ping accepted any reply at all, which is how /api/health came to be named in
        the launch runbook without ever having been implemented. In production that is not
        a 404: the static handler serves the marketing index.html for an unknown path with
        a 200, so the runbook's status-code check passed, in HTML, against a build that did
        not contain the tracker. Parsing the body is the difference between "the tracker
        answered" and "something answered". */
  let health = null;
  try {
    const ping = await fetch(BASE + '/api/health').catch(function () { return null; });
    if (!ping) throw new Error('no answer');
    try { health = await ping.json(); } catch (e) { health = null; }
  } catch (e) {
    console.error('Cannot reach ' + BASE + '. Start the server first:\n' +
      '  PORT=3321 NOVA_DATA_DIR=/tmp/nova-ui-check node server.js &');
    process.exit(2);
  }
  check('the health endpoint answers as JSON, rather than as the marketing homepage',
    !!health, 'the body did not parse as JSON, which is what a catch-all HTML page looks like here');
  check('and names the storage driver, which is the line the runbook reads',
    !!health && (health.storage === 'postgres' || health.storage === 'file'),
    'storage was ' + JSON.stringify(health && health.storage));
  // Anything watching from outside reads `durable` rather than reasoning about driver
  // names, so it is not allowed to disagree with the driver it was derived from.
  check('and does not describe an ephemeral store as durable',
    !!health && health.durable === (health.storage === 'postgres'),
    JSON.stringify(health && { storage: health.storage, durable: health.durable }));

  // 1. Create a real account over HTTP. The harness holds the session cookie
  //    and the CSRF cookie exactly as a browser would.
  const email = 'uitest+' + Date.now() + '@example.com';
  const signup = await harnessFetch('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: email, password: 'a-long-enough-passphrase', displayName: 'Test Member',
      acceptedTerms: true, timezone: 'Australia/Brisbane'
    })
  });
  check('signup returns a session', signup.status === 200 || signup.status === 201, 'status ' + signup.status);
  check('session cookie was set', !!jar.nova_sid, Object.keys(jar).join(','));
  check('csrf cookie was set', !!jar.nova_csrf, Object.keys(jar).join(','));

  // 2. Load the front end in the order index.html loads it. app.js boots on
  //    load, so the first route renders as a side effect of this loop.
  currentHash = '#/today';
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(USER_DIR, f), 'utf8');
    try {
      vm.runInContext(src, sandbox, { filename: 'tracker/' + f });
      pass++;
    } catch (e) {
      fail++;
      failures.push(f + ' threw while loading — ' + e.message);
      console.error('\nFATAL: ' + f + '\n' + e.stack + '\n');
      return report();
    }
  }
  check('NOVA.shell is implemented',
    !!(sandbox.NOVA.shell && sandbox.NOVA.shell.mount && sandbox.NOVA.shell.head &&
       sandbox.NOVA.shell.busy && sandbox.NOVA.shell.renderNav &&
       sandbox.NOVA.shell.renderNotFound && sandbox.NOVA.shell.renderError));

  // 3. Every registered route points at a function. A typo here is a blank
  //    screen at runtime and nothing else tells you about it.
  const V = sandbox.NOVA.views;
  const NEEDED = ['signIn', 'signUp', 'forgot', 'reset', 'welcome', 'today', 'cycles',
    'cycleDetail', 'newCycle', 'calendar', 'vials', 'library', 'product', 'calculator',
    'research', 'saved', 'nova', 'threads', 'progress', 'timeline', 'checkin',
    'measurements', 'achievements', 'settings', 'profile', 'health', 'security',
    'reminders', 'notifications', 'privacy', 'reorder', 'admin', 'adminUsers',
    'adminUser', 'adminAudit', 'adminConflicts', 'adminCohort', 'adminSystem'];
  NEEDED.forEach(function (k) {
    check('view ' + k + ' exists', typeof V[k] === 'function', typeof V[k]);
  });

  await settle(10);

  // 4. Onboarding gate: a brand new account must be pushed to /welcome, not
  //    dropped into an empty tracker.
  check('new account is sent to onboarding',
    sandbox.location.hash === '#/welcome' || rootText().indexOf('Welcome') !== -1,
    'hash ' + sandbox.location.hash);

  await renders('welcome', '/welcome');

  /* 4b. Onboarding, walked rather than looked at.

     Everything above draws the first screen of the flow and stops, which is why the
     progress bar sat at 88% on the final screen for as long as it did: nothing here had
     ever pressed through to the end to read it. A bar that never fills, on the last
     screen of a health-data signup, reads as a step still outstanding.

     The walk is by skipping, which is the fastest way to the finish and also the route a
     cautious person genuinely takes, since every question here is optional. */
  await go('/welcome');
  const bar = function () { return DOC.getElementById('root').querySelector('[role="progressbar"]'); };
  const pctNow = function () { const b = bar(); return b ? Number(b.getAttribute('aria-valuenow')) : NaN; };
  const buttonSaying = function (text) {
    const all = DOC.getElementById('root').querySelectorAll('button');
    for (let i = 0; i < all.length; i++) {
      if (all[i].textContent.trim() === text) return all[i];
    }
    return null;
  };

  if (check('onboarding draws a progress bar', !!bar())) {
    const readings = [pctNow()];
    /* Where focus lands after each step. Onboarding re-renders into the same host, so
       every advance destroys the button that was just pressed, and in a browser that puts
       focus back on <body> — the top of the document. This flow gates the entire app, so
       a keyboard or screen reader user pays a tab-from-the-start on all eight screens
       before they can use anything. The live region says the heading, but saying a heading
       and being AT it are different things: the user is announced a question they then
       have to go hunting for.

       Recorded as the tag name so a failure prints the walk rather than just a count. */
    const landings = [];
    const landing = function () {
      const a = DOC.activeElement;
      return a ? (a.tagName || '?').toLowerCase() : 'body';
    };

    /* The bar's text equivalent, on every screen.

       aria-valuenow is correct and is read out, so this is not about screen readers. It
       is about everyone else. The bar is a 4px fill and nothing else, so "how much of
       this is left" is carried entirely by a few pixels of colour against a similar
       colour: no use at low vision, no use at a glance, no use to anyone who has turned
       colour off. And the only place a number appeared was the question eyebrow, so the
       two screens where a user is most likely to be deciding whether to bother — the
       opening fork and the finish screen — showed no count at all. */
    const counts = [], screenTexts = [];
    const countNow = function () {
      const el = DOC.getElementById('root').querySelector('.onb-count');
      return el ? el.textContent.trim() : '(none)';
    };
    const sampleCount = function () { counts.push(countNow()); screenTexts.push(rootText()); };
    sampleCount();
    const fork = DOC.getElementById('root').querySelector('button.choice');
    if (check('onboarding opens on the path fork', !!fork)) {
      fork.click();
      await settle(2);
      // Guarded rather than while(true): a broken step counter would otherwise hang the
      // whole harness instead of failing one check.
      /* The one multi-answer question, exercised through the DOM rather than only through
         the API, because the rule it enforces is one a user can break by tapping.

         Found by its options rather than by its position, so re-ordering the question set
         does not silently stop testing it. */
      const choicesNow = function () {
        return Array.prototype.slice.call(DOC.getElementById('root').querySelectorAll('button.choice'));
      };
      const optionSaying = function (text) {
        return choicesNow().filter(function (b) { return b.textContent.trim() === text; })[0] || null;
      };
      let goalsSeen = false;

      for (let guard = 0; guard < 40; guard++) {
        readings.push(pctNow());
        landings.push(landing());
        sampleCount();

        const weightLoss = optionSaying('Weight loss');
        if (!goalsSeen && weightLoss) {
          goalsSeen = true;
          check('the goals question offers to be skipped while nothing is picked',
            !!buttonSaying('Skip this question'), 'no skip button on the goals step');

          const skinHair = optionSaying('Skin and hair');
          weightLoss.click();
          if (skinHair) skinHair.click();
          check('a second goal does not replace the first',
            weightLoss.getAttribute('aria-pressed') === 'true'
              && !!skinHair && skinHair.getAttribute('aria-pressed') === 'true',
            'weight loss=' + weightLoss.getAttribute('aria-pressed')
              + ' skin and hair=' + (skinHair ? skinHair.getAttribute('aria-pressed') : 'missing'));

          /* Toggling has to work in both directions or the only way out of a mis-tap is to
             abandon the question. */
          if (skinHair) skinHair.click();
          check('tapping a picked goal again removes it',
            !!skinHair && skinHair.getAttribute('aria-pressed') === 'false'
              && weightLoss.getAttribute('aria-pressed') === 'true',
            skinHair ? skinHair.getAttribute('aria-pressed') : 'missing');

          const prefer = optionSaying('Prefer not to say');
          if (prefer) prefer.click();
          check('prefer not to say clears the goals it contradicts',
            !!prefer && prefer.getAttribute('aria-pressed') === 'true'
              && weightLoss.getAttribute('aria-pressed') === 'false',
            'prefer=' + (prefer ? prefer.getAttribute('aria-pressed') : 'missing')
              + ' weight loss=' + weightLoss.getAttribute('aria-pressed'));

          if (prefer) prefer.click();
          weightLoss.click();
          /* The button label is the whole of what tells a user this step is waiting for
             them rather than done with them, so it has to follow the selection. */
          check('the skip button becomes continue once a goal is picked',
            !buttonSaying('Skip this question') && !!buttonSaying('Continue'),
            'skip=' + !!buttonSaying('Skip this question') + ' continue=' + !!buttonSaying('Continue'));
        }

        // Continue and Skip are the same control wearing the label that fits what pressing
        // it will do, so the walk accepts either.
        const next = buttonSaying('Skip this question') || buttonSaying('Continue');
        if (!next) break;
        next.click();
        await settle(2);
      }

      check('the multi-answer goals question was reached and tested', goalsSeen,
        'no step offered a "Weight loss" option');

      check('the last onboarding screen is the finish screen',
        rootText().indexOf('That is everything') !== -1, rootText().slice(0, 80));
      check('the progress bar reaches 100 on the final screen',
        readings[readings.length - 1] === 100, readings.join(' -> '));
      check('the progress bar starts empty and only ever moves forward',
        readings[0] === 0 && readings.every(function (p, i) {
          return isFinite(p) && p >= 0 && p <= 100 && (i === 0 || p >= readings[i - 1]);
        }), readings.join(' -> '));

      /* h1 specifically, not "anything focusable". Landing on the heading puts the user
         at the top of the new step with the question read out and the answers next in
         reading order. Landing on the first answer button would also be non-null and
         would skip past the question being asked. */
      check('every onboarding step lands focus on its heading',
        landings.length > 0 && landings.every(function (t) { return t === 'h1'; }),
        landings.join(' -> ') + '  (body = focus fell to the top of the document)');

      check('every onboarding screen shows its position in words, not just as a bar',
        counts.length > 0 && counts.every(function (c) { return /\d+\s+of\s+\d+/.test(c); }),
        counts.join(' | '));

      /* One denominator on screen, not two. The bar divides by screens and the eyebrow
         used to divide by questions, so a user could be looking at "Step 4 of 8" and
         "Question 3 of 7" at the same moment and reasonably conclude one of them was
         broken. */
      const denominators = {};
      screenTexts.forEach(function (s) {
        (String(s).match(/\bof\s+(\d+)/g) || []).forEach(function (m) { denominators[m] = true; });
      });
      check('the step count and the screen agree on how many steps there are',
        Object.keys(denominators).length === 1, Object.keys(denominators).join(' and '));
    }
  }

  /* The reminder question, which is the one place onboarding could promise something
     the app cannot do. There is no push service and no mail provider wired in, so
     answering Yes records a preference and nothing else. The settings screen has always
     said so; the question that creates the expectation had not. */
  const onbQs = (await (await harnessFetch('/api/profile')).json()).questions || [];
  const reminderQ = onbQs.filter(function (q) { return q.key === 'remindersWanted'; })[0];
  check('the onboarding reminder question admits nothing can send a reminder yet',
    !!(reminderQ && /no push|no reminder|cannot send|nothing can send/i.test(reminderQ.note || '')),
    reminderQ ? JSON.stringify(reminderQ.note || null) : 'question missing');

  /* The goals question, checked at the endpoint as well as in the DOM. The client already
     refuses to combine the exclusive option, but a rule about what may be written to a
     health record does not get to live only in a screen: anything holding a session cookie
     can post here. */
  const goalQ = onbQs.filter(function (q) { return q.key === 'primaryGoal'; })[0];
  check('the goals question accepts more than one answer',
    !!(goalQ && goalQ.type === 'multi'), goalQ ? 'type=' + goalQ.type : 'question missing');
  check('weight loss is one of the goals offered',
    !!(goalQ && (goalQ.options || []).indexOf('Weight loss') !== -1),
    goalQ ? (goalQ.options || []).join(', ') : 'question missing');

  const postGoals = async function (value) {
    const res = await harnessFetch('/api/onboarding', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Nova-Csrf': jar.nova_csrf },
      body: JSON.stringify({ path: 'explore', answers: { primaryGoal: value } })
    });
    const body = await res.json();
    return (body.answers || {}).primaryGoal;
  };

  const twoGoals = await postGoals(['Skin and hair', 'Weight loss']);
  check('two goals are stored as two goals',
    Array.isArray(twoGoals) && twoGoals.length === 2 && twoGoals.indexOf('Weight loss') !== -1,
    JSON.stringify(twoGoals));
  /* Declared order, not tap order, so two people who picked the same goals in a different
     sequence have the same answer stored and the screen cannot render it back differently
     from how it was saved. */
  check('goals are stored in the order the options are offered',
    Array.isArray(twoGoals) && twoGoals[0] === 'Weight loss', JSON.stringify(twoGoals));

  const exclusiveGoals = await postGoals(['Weight loss', 'Prefer not to say']);
  check('prefer not to say cannot be stored alongside a stated goal',
    Array.isArray(exclusiveGoals) && exclusiveGoals.length === 1 && exclusiveGoals[0] === 'Prefer not to say',
    JSON.stringify(exclusiveGoals));

  const junkGoals = await postGoals(['Weight loss', 'Becoming a helicopter', 42, null]);
  check('a goal the server never offered is dropped rather than stored',
    Array.isArray(junkGoals) && junkGoals.length === 1 && junkGoals[0] === 'Weight loss',
    JSON.stringify(junkGoals));

  // The shape this question used to take. An answer given before it went multi still has
  // to be readable, and an older client still has to be able to save one.
  const legacyGoal = await postGoals('Longevity');
  check('a single goal sent as a bare string is still accepted',
    Array.isArray(legacyGoal) && legacyGoal.length === 1 && legacyGoal[0] === 'Longevity',
    JSON.stringify(legacyGoal));

  // 5. Complete onboarding through the API, refresh the session, then walk the
  //    whole app. Every one of these is an empty account, which is the state
  //    most likely to divide by zero or read [0] of nothing.
  await harnessFetch('/api/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Nova-Csrf': jar.nova_csrf },
    body: JSON.stringify({ path: 'explore', answers: {} })
  });
  await sandbox.NOVA.session.refresh();

  const TOUR = [
    ['today', '/today'],
    ['cycles', '/cycles'],
    ['new cycle', '/cycles/new'],
    ['calendar', '/calendar'],
    ['vials', '/vials'],
    ['library', '/library'],
    ['calculator', '/calculator'],
    ['research', '/research'],
    ['saved', '/saved'],
    ['ask nova', '/nova'],
    ['nova threads', '/nova/threads'],
    ['progress', '/progress'],
    ['timeline', '/timeline'],
    ['check-in', '/checkin'],
    ['measurements', '/measurements'],
    ['achievements', '/achievements'],
    ['settings', '/settings'],
    ['profile', '/settings/profile'],
    ['health questionnaire', '/settings/health'],
    ['security', '/settings/security'],
    ['reminders', '/settings/reminders'],
    ['privacy', '/settings/privacy'],
    ['notifications', '/notifications'],
    ['reorder', '/reorder']
  ];
  for (const [label, hash] of TOUR) await renders(label, hash);

  /* Two reminders that differ only in kind and time, which is the case the screen got
     wrong: every toggle was hardcoded aria-label="Enabled" and every button just said
     "Delete", so a screen reader user heard the same two controls over and over with the
     thing being controlled sitting in a sibling div they never reached. Toggling the
     wrong one silently switches off a different reminder. */
  for (const r of [{ kind: 'dose', timeLocal: '08:00' }, { kind: 'checkin', timeLocal: '19:30' }]) {
    await harnessFetch('/api/reminders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Nova-Csrf': jar.nova_csrf },
      body: JSON.stringify(r)
    });
  }
  await go('/settings/reminders');
  const remRoot = DOC.getElementById('root');
  const toggles = remRoot.querySelectorAll('input[type="checkbox"]');
  const dels = remRoot.querySelectorAll('button').filter(function (b) {
    return /^Delete\b/.test(b.textContent.trim());
  });
  const nameOf = function (el) {
    return (el.getAttribute('aria-label') || el.textContent || '').trim();
  };
  if (check('two reminders are listed with a toggle and a delete each',
    toggles.length === 2 && dels.length === 2,
    toggles.length + ' toggles, ' + dels.length + ' delete buttons')) {

    const tNames = toggles.map(nameOf), dNames = dels.map(nameOf);
    check('each reminder toggle is named after the reminder it switches',
      tNames[0] !== tNames[1] && tNames.every(function (n) { return /08:00|19:30/.test(n); }),
      JSON.stringify(tNames));
    check('each Delete button says what it deletes',
      dNames[0] !== dNames[1] && dNames.every(function (n) { return /08:00|19:30/.test(n); }),
      JSON.stringify(dNames));

    /* Acting on a settings row rebuilds the screen underneath the user without changing
       the route, and the shell only moves focus to <main> when the path changes, so
       nothing at all is spoken. The toast is deliberately not a live region (see the
       comment on it in core.js), which leaves the whole of settings silent: the row is
       gone, the focus the user had on its Delete button is gone with it, and the only
       report that anything happened was visual.

       Deleting is the honest one to drive, because it is the action whose result is
       hardest to go and check afterwards. */
    const liveBeforeDel = DOC.getElementById('live').textContent;
    /* The time is read off the button rather than written in, because the list order is
       the server's business and a hardcoded "19:30" would pass or fail on that rather
       than on what is being tested. What matters is that the confirmation names the SAME
       reminder as the button that was pressed. */
    const doomedTime = (dNames[1].match(/\d\d:\d\d/) || [''])[0];
    dels[1].click();
    await settle(14);   // network round trip, re-render, then announce()'s own 60ms
    const spokenDel = DOC.getElementById('live').textContent;
    check('deleting a reminder says which reminder went',
      spokenDel !== liveBeforeDel && !!doomedTime && spokenDel.indexOf(doomedTime) !== -1,
      spokenDel ? 'live region said "' + spokenDel + '", button said "' + dNames[1] + '"'
        : 'live region stayed empty');
    check('and the row really is gone',
      DOC.getElementById('root').querySelectorAll('button').filter(function (b) {
        return /^Delete\b/.test(b.textContent.trim());
      }).length === 1);
  }

  /* The log-dose modal's Taken/Skipped pair.

     Two aria-pressed buttons sitting next to each other are, to a screen reader, two
     unrelated toggles. Nothing says they are a choice between two things, and nothing
     says what the choice is about, so the user hears "Taken, toggle button, not pressed"
     with no clue that pressing it is what decides whether this dose counts.

     Choosing Skipped then hides three fields — amount, site and time. Fields vanishing is
     obvious to someone looking at the screen and completely silent otherwise, and the
     silence is the worse half: a user who does not know the amount field has gone may
     still be looking for it.

     Driven through NOVA.track.logDose because that is the function the Today screen
     calls. The modal is left open and closed by hand at the end. */
  const modalHost = DOC.getElementById('modal-host');
  sandbox.NOVA.track.logDose({ label: 'Harness', doseMg: 1 }, { date: '2026-01-05' });
  await settle(6);

  const takenBtn = modalHost.querySelectorAll('button.choice')[0];
  const statusGroup = modalHost.querySelector('[role="group"]');
  if (check('the log-dose modal opens with a Taken and a Skipped button',
    modalHost.querySelectorAll('button.choice').length === 2,
    modalHost.querySelectorAll('button.choice').length + ' choice buttons')) {

    check('Taken and Skipped are presented as one labelled choice, not two loose toggles',
      !!(statusGroup && (statusGroup.getAttribute('aria-labelledby') || statusGroup.getAttribute('aria-label'))),
      statusGroup ? 'group has no accessible name' : 'no role="group" wrapping them');

    if (statusGroup && statusGroup.getAttribute('aria-labelledby')) {
      const legend = modalHost.querySelector('#' + statusGroup.getAttribute('aria-labelledby'));
      check('and the group\'s label actually resolves to text',
        !!(legend && legend.textContent.trim()),
        legend ? 'empty' : 'aria-labelledby points at nothing');
    }

    // Choosing Skipped must say what it did, not just do it.
    const liveBefore = DOC.getElementById('live').textContent;
    const skipBtn = modalHost.querySelectorAll('button.choice')[1];
    skipBtn.click();
    await settle(10);   // announce() clears the region and writes 60ms later; outwait it
    check('choosing Skipped announces that the amount, site and time fields have gone',
      DOC.getElementById('live').textContent !== liveBefore &&
      /amount|site|time|field/i.test(DOC.getElementById('live').textContent),
      'live region said ' + JSON.stringify(DOC.getElementById('live').textContent.slice(0, 90)));

    takenBtn.click();
    await settle(2);
  }
  const closer = modalHost.querySelector('[aria-label="Close"]');
  if (closer) closer.click();
  await settle(4);

  /* The duplicate-dose confirmation, driven through the real modal.

     The hazard this exists to catch is not the wording, it is the shape. NOVA.modal()
     closes whatever is already open before it opens anything, so the obvious way to
     write this feature — raise NOVA.confirm() from inside the log form — destroys the
     form behind it. Answer "no" and the amount, site, time and note the user just typed
     are gone, and there is nothing to go back to. That failure is invisible to a check
     that only looks at whether a confirmation appeared, so what is asserted here is that
     the FORM SURVIVES, with a typed note still in it, on both answers.

     The server is stubbed rather than driven, because this section runs before any cycle
     exists and the behaviour under test is entirely on the client. The stub mirrors the
     route's own rule, including the replaceId exemption, so the edit path is tested
     against the same condition the server applies. */
  {
    const realPost = sandbox.NOVA.api.post;
    const sent = [];
    const EXISTING_ID = 'dose-already-there';
    sandbox.NOVA.api.post = async function (path, body) {
      if (path !== '/api/doses') return realPost(path, body);
      sent.push(body);
      if (!body.confirmReplace && body.replaceId !== EXISTING_ID) {
        const err = new Error('You have already logged a dose for Harness on 2026-01-05.'
          + ' Saving this replaces that entry rather than adding a second one.');
        err.name = 'ApiError';
        err.status = 409;
        err.code = 'already_logged';
        err.extra = {
          existing: {
            id: EXISTING_ID, date: '2026-01-05', slot: 'main', slotLabel: 'Dose',
            status: 'taken', doseMg: 0.25, timeLocal: '07:10', site: 'left thigh', note: null
          },
          cycleLabel: 'Harness', multiSlot: false
        };
        throw err;
      }
      return { dose: { id: EXISTING_ID }, unlocked: [], rotationHint: null, ledgerNote: null };
    };

    /* Hidden buttons do not count. The confirmation step and the ordinary Cancel/Save
       row swap places by being hidden rather than by being torn down, so a lookup that
       ignores `hidden` finds both at once and every assertion below passes without
       testing anything. */
    const onScreen = function (el) {
      for (let n = el; n; n = n.parentNode) if (n.hidden) return false;
      return true;
    };
    const buttonSaying = function (re) {
      return modalHost.querySelectorAll('button').filter(function (b) {
        return onScreen(b) && re.test(b.textContent.trim());
      })[0] || null;
    };

    sandbox.NOVA.track.logDose({ cycleId: 'c-harness', label: 'Harness', doseMg: 1 }, { date: '2026-01-05' });
    await settle(6);

    const noteBox = modalHost.querySelectorAll('textarea')[0];
    if (noteBox) noteBox.value = 'first thing in the morning';
    const logIt = buttonSaying(/^Log\b/);
    if (check('the log form offers a save button', !!logIt)) {
      logIt.click();
      await settle(8);

      const warned = modalHost.querySelectorAll('.notice.warn').filter(function (n) {
        return /already logged/i.test(n.textContent);
      })[0] || null;
      check('logging a dose onto a day that already has one asks before saving',
        !!warned, 'no "already logged" confirmation appeared');
      check('and it says what is already recorded rather than just that something is',
        !!(warned && /0\.25|left thigh|07:10/.test(warned.textContent)),
        warned ? JSON.stringify(warned.textContent.slice(0, 120)) : 'nothing to read');
      check('and it says the save will replace that entry, not add a second one',
        !!(warned && /replaces that entry/i.test(warned.textContent)),
        warned ? JSON.stringify(warned.textContent.slice(0, 160)) : 'nothing to read');
      check('the confirmation takes focus, so a keyboard user is not left on a stale button',
        DOC.activeElement === warned || (warned && DOC.activeElement && DOC.activeElement.parentNode === warned),
        'focus is on <' + ((DOC.activeElement && DOC.activeElement.tagName) || 'nothing') + '>');
      // The whole reason this is a step inside the form and not a modal on top of it.
      check('the form is still there underneath, with what was typed into it',
        !!(modalHost.querySelectorAll('textarea')[0]
          && modalHost.querySelectorAll('textarea')[0].value === 'first thing in the morning'),
        'note field is ' + JSON.stringify(modalHost.querySelectorAll('textarea')[0]
          && modalHost.querySelectorAll('textarea')[0].value));
      check('and nothing has been written while the question is unanswered',
        sent.length === 1 && !sent[0].confirmReplace,
        JSON.stringify(sent.map(function (b) { return !!b.confirmReplace; })));

      const keep = buttonSaying(/^Keep the existing/);
      if (check('answering no is offered as plainly as answering yes', !!keep)) {
        keep.click();
        await settle(4);
        check('keeping the existing entry puts the form back rather than closing it',
          !!buttonSaying(/^Log\b/) && sent.length === 1,
          'save button ' + !!buttonSaying(/^Log\b/) + ', writes ' + sent.length);
        check('and the note that was typed is still there afterwards',
          !!(modalHost.querySelectorAll('textarea')[0]
            && modalHost.querySelectorAll('textarea')[0].value === 'first thing in the morning'),
          'note field is ' + JSON.stringify(modalHost.querySelectorAll('textarea')[0]
            && modalHost.querySelectorAll('textarea')[0].value));
      }

      const again = buttonSaying(/^Log\b/);
      if (again) { again.click(); await settle(8); }
      const replace = buttonSaying(/^Replace that entry/);
      if (check('and confirming is offered on the same terms', !!replace)) {
        replace.click();
        await settle(8);
        const confirmed = sent[sent.length - 1] || {};
        check('confirming sends the same entry back with the replacement agreed to',
          confirmed.confirmReplace === true && confirmed.note === 'first thing in the morning',
          JSON.stringify(confirmed));
        check('and the form closes once the entry is saved',
          !modalHost.querySelector('textarea'), 'the modal is still open');
      }
    }

    // The edit path names the row it came from, so editing an entry is not read as a
    // collision with itself. Without this every edit opens with the warning, which
    // teaches people to tap past the one time it matters.
    if (modalHost.querySelector('[aria-label="Close"]')) modalHost.querySelector('[aria-label="Close"]').click();
    await settle(4);
    sent.length = 0;
    sandbox.NOVA.track.logDose(
      { cycleId: 'c-harness', label: 'Harness', doseMg: 1 },
      { date: '2026-01-05', existing: { id: EXISTING_ID, date: '2026-01-05', slot: 'main', status: 'taken', doseMg: 0.25 } }
    );
    await settle(6);
    const saveEdit = buttonSaying(/^Save changes/);
    if (check('editing an entry opens as an edit, not as a new log', !!saveEdit)) {
      saveEdit.click();
      await settle(8);
      check('editing an existing entry says which row it is editing',
        (sent[0] || {}).replaceId === EXISTING_ID, JSON.stringify(sent[0]));
      check('and it saves without being asked to confirm a duplicate of itself',
        !modalHost.querySelectorAll('.notice.warn').filter(function (n) {
          return /already logged/i.test(n.textContent);
        }).length,
        'the duplicate warning appeared on an edit');
    }

    if (modalHost.querySelector('[aria-label="Close"]')) modalHost.querySelector('[aria-label="Close"]').click();
    await settle(4);
    sandbox.NOVA.api.post = realPost;
  }

  /* Where focus goes when a dialog closes, in the case that is easy to get wrong.

     A dialog hands focus back to whatever opened it. That is right until the dialog does
     something, and almost all of these do: they save, and saving re-renders the screen, so
     the button that opened the dialog no longer exists by the time it closes. Focusing a
     node that is not in the document does nothing at all and reports no error. Focus falls
     to <body>, which sends a screen reader cursor to the top of the page and puts the next
     Tab on the first link in the header, several screens away from what the user was doing.
     Nobody using a mouse ever sees this, which is why it survives.

     The opener is removed by hand here rather than by triggering a real save. That is the
     same thing a re-render does to that node, it is done at the exact moment a real one
     would do it, and it does not need a save whose own failure could be mistaken for this
     one. */
  {
    await go('/today');
    /* Any focusable control on the screen will do, and at this point in the run the Today
       screen has no cycles on it and so no buttons, only links. What is under test is what
       modal() does when the thing it is holding a reference to goes away, and that does not
       depend on which kind of control it was. */
    const opener = DOC.getElementById('root').querySelector('button, a');
    if (check('there is a real control on the Today screen to open a dialog from', !!opener)) {
      opener.focus();
      sandbox.NOVA.modal('Harness focus check', function () {
        return sandbox.NOVA.h('p', { text: 'Nothing to see.' });
      });
      await settle(4);

      // The re-render, arriving while the dialog is up, exactly as a save would cause.
      opener.parentNode.removeChild(opener);

      const x = modalHost.querySelector('[aria-label="Close"]');
      if (check('the dialog offers a close button', !!x)) {
        x.click();
        await settle(4);
        const landed = DOC.activeElement;
        check('closing a dialog whose action destroyed the opener still lands focus somewhere real',
          !!landed && DOC.contains(landed),
          landed ? 'focus is on a <' + landed.tagName.toLowerCase() + '> that is no longer in the document'
            : 'focus was dropped to the top of the page');
        check('and it lands on the screen the user is actually on',
          !!landed && landed.id === 'main',
          landed ? 'focus is on ' + (landed.id ? '#' + landed.id : '<' + landed.tagName.toLowerCase() + '>') : 'nothing');
      }
    }

    /* The other direction, because this is the kind of fix that overshoots. A dialog that
       was only read and dismissed leaves the page exactly as it found it, and focus belongs
       back on the control that opened it. Sending everyone to the top of the screen instead
       would be a regression dressed as an improvement: it would cost a keyboard user their
       place on the page every single time they opened and closed a dialog. */
    const survivor = DOC.getElementById('root').querySelector('button, a');
    if (survivor) {
      survivor.focus();
      sandbox.NOVA.modal('Harness focus check, nothing changed', function () {
        return sandbox.NOVA.h('p', { text: 'Nothing to see.' });
      });
      await settle(4);
      const x2 = modalHost.querySelector('[aria-label="Close"]');
      if (x2) {
        x2.click();
        await settle(4);
        const back = DOC.activeElement;
        check('while a dialog that changed nothing gives focus back to what opened it',
          back === survivor,
          'focus is on ' + (back ? (back.id ? '#' + back.id : '<' + back.tagName.toLowerCase() + '>') : 'nothing'));
      }
    }
  }

  /* The weekly check-in's week picker must survive being used.

     Its change handler redraws the form, and the picker was drawn inside the part being
     redrawn, so choosing a week destroyed the control doing the choosing. On a keyboard
     that is worse than it sounds: on Windows a native select fires change on every arrow
     key, so moving down the list tore the form down under the user once per option and
     dropped them at the top of the document each time. */
  await go('/checkin');
  const weekSel = DOC.getElementById('root').querySelector('select[aria-label="Week"]');
  if (check('the check-in offers a week picker', !!weekSel)) {
    const options = weekSel.querySelectorAll('option');
    weekSel.focus();
    /* .value, not getAttribute('value'). h() assigns an option's value as a property
       and never as an attribute, so getAttribute returns null here. This line used to
       read it that way, which set the select to null, and the assertion below then
       compared null against null and passed without testing anything. It was also the
       source of the week picker announcing "Showing the week of ." in the harness. */
    const chosenWeek = options.length > 1 ? options[1].value : options[0].value;
    weekSel.value = chosenWeek;
    weekSel.dispatchEvent({ type: 'change' });
    await settle(4);

    const stillThere = DOC.activeElement;
    check('choosing a week does not destroy the control that chose it',
      stillThere === weekSel,
      stillThere ? 'focus moved to <' + (stillThere.tagName || '?').toLowerCase() + '>'
                 : 'focus fell to the top of the document');
    // Compared against the week that was chosen, not against weekSel.value, which the
    // fallback arm of this expression used to do: value === value is true whatever
    // happened to the control.
    check('and the picker is still in the document showing the chosen week',
      !!(weekSel.parentNode && !!chosenWeek && weekSel.value === chosenWeek),
      'attached=' + !!weekSel.parentNode + ' value=' + JSON.stringify(weekSel.value)
        + ' chose=' + JSON.stringify(chosenWeek));
  }

  // 6. A real catalogue key, so the detail screen runs with data rather than a
  //    404 path.
  const cat = await (await harnessFetch('/api/catalogue')).json();
  const first = cat.products && cat.products[0];
  if (first) await renders('product page', '/library/' + first.key, first.name);
  check('catalogue exposes a contact number', !!(cat.contact && cat.contact.whatsappNumber));

  /* The contact object is served to anyone, signed in or not. It used to carry a `source`
     string naming an internal build file and a server-side environment variable, which is a
     developer note that had been typed into the response body instead of into a comment.
     Nothing read it. Asserted by key name rather than by grepping for the old sentence, so
     the check still bites if someone reintroduces the same idea under a different wording. */
  check('and the public contact object carries no internal developer metadata',
    !!cat.contact && Object.keys(cat.contact).every(function (k) {
      return k === 'whatsappNumber' || k === 'whatsappUrl';
    }),
    'keys=' + JSON.stringify(Object.keys(cat.contact || {})));

  /* RFC 9110 section 15.5.6: a 405 has to name what the path DOES accept. The router
     already knows, because it goes on matching the path after the method fails. It used to
     put that in prose in the body and leave the standard header empty. */
  const wrongMethod = await harnessFetch('/api/auth/signup', { method: 'GET' });
  const allowHeader = wrongMethod.headers.get('allow');
  check('a 405 names the methods the endpoint does accept',
    wrongMethod.status === 405 && !!allowHeader && /POST/.test(allowHeader),
    'status=' + wrongMethod.status + ' allow=' + JSON.stringify(allowHeader));

  // A path that does not exist at all is still a 404, not a 405 with an empty Allow.
  const noSuchPath = await harnessFetch('/api/definitely-not-a-route', { method: 'GET' });
  check('and a path that does not exist is a 404 rather than an empty 405',
    noSuchPath.status === 404 && !noSuchPath.headers.get('allow'),
    'status=' + noSuchPath.status + ' allow=' + JSON.stringify(noSuchPath.headers.get('allow')));

  // Every table in the app is built by ui.scrollBox now, so that the keyboard
  // affordance cannot be forgotten at a new call site. This only proves the twelve
  // sites still render: whether the tab stop appears depends on measured widths,
  // and there is no layout in this harness to measure.
  if (first) {
    const wraps = DOC.getElementById('root').querySelectorAll('.table-wrap');
    check('the product page still builds its table through the shared wrapper',
      wraps.length >= 1 && wraps.every(function (w) { return w.querySelector('table') !== null; }),
      wraps.length + ' wrappers');
  }

  /* 6b. A product whose published vial size contradicts itself, on the two screens where
     that contradiction turns into a number in a syringe.

     Checked here rather than in the unit suite because the unit suite can only prove the
     API SERVES the flag. What went wrong was never the flag: the conflict was raised,
     triaged as high severity and rendered on an admin dashboard, and no member-facing
     screen read it. The new-cycle form went on typing the losing figure into the vial
     field. BPC-157 is sold in 10 mg and its pen panel is built on 5 mg, so accepting that
     prefill meant being told 8 clicks delivered 0.2 mg when the vial in hand made it
     0.4 mg. These checks only work because this harness actually runs the view.

     Fields are found through their <label for>, not a selector on the input, because
     ui.field() generates a random id per render and the inputs carry no name attribute.
     A getElementById on a guessed id would report "field not found" forever and read as
     a harness problem rather than a missing prefill. */
  const fieldByLabel = function (text) {
    const labels = DOC.getElementById('root').querySelectorAll('label');
    for (const l of labels) {
      if (l.textContent.trim() === text) return DOC.getElementById(l.getAttribute('for'));
    }
    return null;
  };

  await go('/library/bpc-157');
  const libText = rootText();
  check('a disputed panel says so on the product page',
    libText.indexOf('published figures disagree') !== -1, libText.slice(0, 160));
  // Substring attribute selectors are not supported by this harness's DOM, so the links
  // are collected by tag and filtered here.
  const calcLinks = DOC.getElementById('root').querySelectorAll('a')
    .filter(function (a) { return String(a.getAttribute('href') || '').indexOf('/calculator') !== -1; });
  check('and does not seed the calculator with the disputed vial size',
    calcLinks.length > 0 && calcLinks.every(function (a) { return a.getAttribute('href').indexOf('vialMg=') === -1; }),
    calcLinks.length + ' links: ' + calcLinks.map(function (a) { return a.getAttribute('href'); }).join(' | '));

  await go('/cycles/new?peptide=bpc-157');
  const newText = rootText();
  const vialField = fieldByLabel('Vial size');
  check('the new-cycle form leaves a disputed vial size blank',
    !!vialField && !vialField.value, vialField ? 'value=' + JSON.stringify(vialField.value) : 'field not found');
  check('and explains why nothing was prefilled',
    newText.indexOf('Nothing has been prefilled') !== -1, newText.replace(/\s+/g, ' ').slice(0, 200));

  // The other half of the bargain. An undisputed product must still be prefilled, or this
  // fix has simply broken the feature for every product that was never in doubt.
  await go('/cycles/new?peptide=tb-500');
  const okField = fieldByLabel('Vial size');
  check('an undisputed product is still prefilled from its published panel',
    !!okField && Number(okField.value) === 10, okField ? 'value=' + okField.value : 'field not found');

  // 7. Screens that must NOT render for a member.
  await go('/admin');
  check('admin is refused to a member',
    rootText().indexOf('does not exist') !== -1,
    rootText().slice(0, 120));

  await go('/no-such-screen');
  check('unknown route renders the not-found screen',
    rootText().indexOf('does not exist') !== -1,
    rootText().slice(0, 120));

  // 8. The nav. Both the rail and the tab bar should mark the current section,
  //    including from a child path.
  await go('/cycles/new');
  const current = DOC.getElementById('root').querySelectorAll('[aria-current]');
  check('nav marks the current section from a child route',
    current.length >= 2 && current.every(function (a) { return a.dataset.path === '/cycles'; }),
    current.map(function (a) { return a.dataset.path; }).join(',') || 'none');

  // 8b. Accessibility structure that a rendering smoke test would sail straight
  //     past. Each of these was a real defect: the calendar claimed to be a grid
  //     without rows and without arrow keys, and every toast was announced twice.
  await go('/calendar');
  const calGrid = DOC.getElementById('root').querySelector('[role="grid"]');
  check('the calendar renders a grid', !!calGrid);

  if (calGrid) {
    const calRows = calGrid.querySelectorAll('[role="row"]');
    const calCells = calGrid.querySelectorAll('[role="gridcell"]');
    check('every calendar cell is inside a row',
      calCells.length > 0 && calCells.every(function (c) {
        return c.parentNode && c.parentNode.getAttribute && c.parentNode.getAttribute('role') === 'row';
      }),
      calCells.length + ' cells, ' + calRows.length + ' rows');
    check('every week is seven cells wide',
      calRows.length > 0 && calRows.every(function (r) { return r.childNodes.length === 7; }),
      calRows.map(function (r) { return r.childNodes.length; }).join(','));

    // role="grid" promises one tab stop and arrow-key movement inside it. Before
    // this, all 31 days were separate tab stops and the arrows did nothing.
    const stops = calGrid.querySelectorAll('[tabindex="0"]');
    check('the month is a single tab stop', stops.length === 1, stops.length + ' cells are tabbable');

    const before = stops[0];
    calGrid.dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
    const after = calGrid.querySelectorAll('[tabindex="0"]');
    check('an arrow key moves the tab stop to the next day',
      after.length === 1 && after[0] !== before && DOC.activeElement === after[0],
      after.length + ' tabbable, focus moved: ' + (DOC.activeElement === after[0]));

    calGrid.dispatchEvent({ type: 'keydown', key: 'Home' });
    const atHome = calGrid.querySelector('[tabindex="0"]');
    check('Home lands on a real day, not on the padding before the 1st',
      !!atHome && atHome.tagName === 'BUTTON',
      atHome ? atHome.tagName : 'nothing tabbable');
  }

  /* Two announcements close together.

     announce() blanks #live and writes the message on a 60ms timer, holding no handle
     on that timer. Two calls inside one tick therefore both fire at roughly the same
     moment and the second overwrites the first, so one of the two messages was never
     in the region long enough to be read. This is not a contrived pairing: a save that
     both toasts and re-renders announces twice, and there are 24 call sites.

     What is asserted here is the mechanism, not the audio: that every message reaches
     #live, and in order. Whether a given screen reader voices both is not something
     this harness can know, and it stays on the manual list. */
  {
    const live = DOC.getElementById('live');
    // Anything an earlier test announced has to finish before this one starts, or
    // what gets measured is that test's backlog rather than this test's messages.
    await settle(40);
    const seen = [];
    const watch = setInterval(function () {
      const t = live.textContent;
      if (t && seen[seen.length - 1] !== t) seen.push(t);
    }, 5);
    sandbox.NOVA.announce('First thing that happened');
    sandbox.NOVA.announce('Second thing that happened');
    await settle(40);
    clearInterval(watch);
    /* Asserted against everything the region held, joined, rather than against a
       list of exact values. Whether the two messages arrive as two separate writes
       or coalesced into one is an implementation choice this test should not pin:
       #live is aria-atomic, so one string containing both is read as one utterance
       containing both. What must not happen is that a message never appears at all,
       or that the two appear the wrong way round. */
    const held = seen.join(' | ');
    const iFirst = held.indexOf('First thing that happened');
    const iSecond = held.indexOf('Second thing that happened');
    check('two announcements in one tick both reach the live region',
      iFirst !== -1 && iSecond !== -1,
      'live region held: ' + JSON.stringify(seen));
    // Both indexes have to be real for this to mean anything. Written as
    // "iFirst < iSecond" alone it passes on -1 < 0, which is the state where the
    // first message was dropped entirely: the exact bug, reported as a pass.
    check('and in the order they happened',
      iFirst !== -1 && iSecond !== -1 && iFirst < iSecond,
      JSON.stringify(seen));
  }

  /* Three at once, which is the case that actually exercises the coalescing.

     With two, the first write goes out immediately and the second lands in the batch
     alone, so the join only ever sees one part and a join that dropped everything but
     the last part would still pass. Three is the smallest number that puts two
     messages into one write. The separator is asserted too: these messages do not end
     in a full stop, and joined with a bare space "Beta happened Gamma happened" is one
     clause that is neither of them. */
  {
    await settle(40);
    const seen = [];
    const watch = setInterval(function () {
      const t = DOC.getElementById('live').textContent;
      if (t && seen[seen.length - 1] !== t) seen.push(t);
    }, 5);
    sandbox.NOVA.announce('Alpha happened');
    sandbox.NOVA.announce('Beta happened');
    sandbox.NOVA.announce('Gamma happened');
    await settle(45);
    clearInterval(watch);
    const held3 = seen.join(' | ');
    const iA = held3.indexOf('Alpha happened');
    const iB = held3.indexOf('Beta happened');
    const iG = held3.indexOf('Gamma happened');
    check('three announcements in one tick all reach the live region, in order',
      iA !== -1 && iB !== -1 && iG !== -1 && iA < iB && iB < iG,
      'live region held: ' + JSON.stringify(seen));
    check('and coalesced messages are separated into sentences',
      held3.indexOf('Beta happened. Gamma happened') !== -1,
      JSON.stringify(seen));
  }

  /* The same message twice, far enough apart to be two separate writes.

     A live region only re-announces when its contents change, so assigning the same
     string to it a second time is silent. That matters for the ordinary case of
     logging a dose, undoing it, and logging it again: the second confirmation is the
     one the user is least sure about and the one they would hear nothing for. The
     region is therefore blanked before every write. Nothing held that down until now,
     and removing the blank passed the whole suite. */
  {
    await settle(40);
    const seenRep = [];
    const watchRep = setInterval(function () {
      // Records the blanks too, unlike the watchers above. The blank IS the subject.
      const t = DOC.getElementById('live').textContent;
      if (seenRep.length === 0 || seenRep[seenRep.length - 1] !== t) seenRep.push(t);
    }, 5);
    sandbox.NOVA.announce('Repeat me');
    await settle(30);
    sandbox.NOVA.announce('Repeat me');
    await settle(20);
    clearInterval(watchRep);
    const first = seenRep.indexOf('Repeat me');
    const blank = first === -1 ? -1 : seenRep.indexOf('', first);
    const again = blank === -1 ? -1 : seenRep.indexOf('Repeat me', blank);
    check('the same message twice is blanked in between, so it announces twice',
      first !== -1 && blank !== -1 && again !== -1,
      'live region held: ' + JSON.stringify(seenRep));
  }

  // A toast used to carry role="status" AND get routed through announce(), so a
  // screen reader said everything twice.
  sandbox.NOVA.toast('Announced once', 'ok');
  const toastEls = DOC.getElementById('toasts').querySelectorAll('.toast');
  check('a toast is not a second live region',
    toastEls.length > 0 && toastEls.every(function (t) {
      return !t.hasAttribute('role') && !t.hasAttribute('aria-live');
    }),
    toastEls.length + ' toasts');

  /* 8c. The submit path.

     Everything above this point renders a screen and reads it. That is why this
     harness reported 154 passed against a build where a blank Label hard-rejected
     the very first cycle a new account creates: it drew /cycles/new perfectly and
     never pressed the button. A form that renders is not a form that works, and
     the main path through this app is a form.

     Blank Label specifically, because that is the regression. The field is marked
     Optional and documented to fall back to the compound name, and the server used
     to demand it on create — failing closed on the one screen every new user meets
     first, with an error naming a field the form calls optional. */
  await go('/cycles/new');
  const cycleForm = DOC.getElementById('root').querySelector('form');
  if (check('the new-cycle screen has a form', !!cycleForm)) {
    // Fields are found by their visible label rather than by position, so that
    // reordering the form does not silently retarget these writes.
    const named = function (text) {
      const labels = cycleForm.querySelectorAll('label');
      for (let i = 0; i < labels.length; i++) {
        if (labels[i].textContent.trim() === text) return DOC.getElementById(labels[i].getAttribute('for'));
      }
      return null;
    };
    const compound = named('Compound');
    const vial = named('Vial size');
    const water = named('Bacteriostatic water');
    const amount = named('Dose');
    const schedule = named('Schedule');
    const labelInput = named('Label');

    if (check('the new-cycle form exposes its fields by label',
      !!(compound && vial && water && amount && schedule && labelInput),
      'compound=' + !!compound + ' vial=' + !!vial + ' water=' + !!water +
      ' dose=' + !!amount + ' schedule=' + !!schedule + ' label=' + !!labelInput)) {

      const key = (cat.products && cat.products[0] && cat.products[0].key) || '';
      compound.value = key;
      // Set explicitly because this mini-DOM does not implement a select's default
      // selection the way a browser does: a real <select> reports its first option,
      // this one reports ''. That is a gap in the harness, not in the form.
      schedule.value = Object.keys(cat.frequencies || { daily: 1 })[0];
      vial.value = '10';
      water.value = '2';
      amount.value = '2';
      labelInput.value = '';        // the point of the test

      const before = sandbox.location.hash;
      cycleForm.dispatchEvent({ type: 'submit', preventDefault: function () {} });
      await settle(10);

      const errs = errorNotices().map(function (n) { return n.textContent.slice(0, 90); });
      check('a cycle saves with the Label left blank', errs.length === 0, errs.join(' | '));
      check('saving navigates to the new cycle',
        sandbox.location.hash !== before && sandbox.location.hash.indexOf('#/cycles/') === 0,
        'hash is ' + sandbox.location.hash);

      // And the fallback actually happened, rather than the row being saved untitled.
      const listed = await (await harnessFetch('/api/cycles')).json();
      const made = (listed.cycles || [])[0];
      check('the blank Label fell back to the compound name',
        !!(made && made.label && made.label.trim()),
        made ? JSON.stringify(made.label) : 'no cycle was created');
    }
  }

  /* 8d. The calendar day the client thinks it is.

     fmt.today() used to read the device clock. It feeds the `max` on the log-dose
     date input, the "not yet" guard on future days, and every "Today" caption, so
     a device in a different zone from the account made the client offer a date the
     server then refused. Two zones 25 hours apart can never be the same calendar
     day, which makes this assertion true at every hour of the year rather than
     only when the test happens to run near a boundary. */
  const savedUser = sandbox.NOVA.session.user;
  sandbox.NOVA.session.user = { timezone: 'Pacific/Kiritimati' };   // UTC+14
  const dayAhead = sandbox.NOVA.fmt.today();
  sandbox.NOVA.session.user = { timezone: 'Pacific/Niue' };         // UTC-11
  const dayBehind = sandbox.NOVA.fmt.today();
  sandbox.NOVA.session.user = { timezone: 'Not/AZone' };            // Intl will reject this
  const dayFallback = sandbox.NOVA.fmt.today();
  sandbox.NOVA.session.user = savedUser;

  check('the client day follows the account timezone, not the device clock',
    dayAhead !== dayBehind, 'Kiritimati ' + dayAhead + ' vs Niue ' + dayBehind);
  check('a client day is a calendar date',
    /^\d{4}-\d{2}-\d{2}$/.test(dayAhead) && /^\d{4}-\d{2}-\d{2}$/.test(dayBehind),
    dayAhead + ' / ' + dayBehind);
  check('an unusable timezone falls back rather than throwing',
    /^\d{4}-\d{2}-\d{2}$/.test(dayFallback), String(dayFallback));

  /* 8e. The dose-sanity warnings, at the layer the log-dose modal reads them from.
     A dose larger than the whole vial used to compute a serene five-figure click
     count, save with a 201 and empty the vial ledger in one write. */
  const overVial = await (await harnessFetch('/api/calc/reconstitution', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Nova-Csrf': jar.nova_csrf },
    body: JSON.stringify({ vialMg: 10, waterMl: 2, doseMg: 2000 })
  })).json();
  check('a dose bigger than the vial comes back with a warning',
    !!(overVial.result && overVial.result.exceedsVial &&
       (overVial.result.warnings || []).length > 0),
    JSON.stringify((overVial.result || {}).warnings || []));

  /* 8f. The vial ledger and the mix, which is where the quietest faults in this app
     live: every one of them showed a plausible number and said nothing.

     Driven through the API rather than the rendered DOM because the failures are in the
     bookkeeping under the screen. Each check below is a reproduction that was measured
     failing on this build before the fix. */
  async function send(method, path, body) {
    const res = await harnessFetch(path, {
      method: method,
      headers: { 'Content-Type': 'application/json', 'X-Nova-Csrf': jar.nova_csrf },
      body: body ? JSON.stringify(body) : undefined
    });
    let json = null;
    try { json = await res.json(); } catch (e) { json = null; }
    return { status: res.status, body: json || {} };
  }

  // A cycle PLANNED at 10 mg in 2 mL, so a 1 mg dose is 20 clicks on the plan. Its
  // auto-opened vial is discarded and replaced with one actually mixed at 10 mg in
  // 3 mL, where the same dose is 30 clicks. The gap between those two numbers is the
  // whole point: one of them is what is in the user's hand.
  const led = await send('POST', '/api/cycles', {
    peptideKey: 'retatrutide-10', doseMg: 1, frequency: 'daily',
    startDate: '2026-08-10', vialMg: 10, waterMl: 2, label: 'Ledger probe'
  });
  const ledCycle = (led.body.cycle || {}).id;
  const vialsNow = async function () { return (await send('GET', '/api/vials')).body.vials || []; };
  const autoVial = (await vialsNow()).filter(function (x) { return x.cycleId === ledCycle; })[0];
  if (autoVial) await send('PATCH', '/api/vials/' + autoVial.id, { status: 'discarded' });
  await send('POST', '/api/vials', { cycleId: ledCycle, vialMg: 10, waterMl: 3, openedOn: '2026-08-10' });

  const dueOf = async function () {
    const t = await send('GET', '/api/today');
    return (t.body.due || []).filter(function (r) { return r.cycleId === ledCycle; })[0] || {};
  };
  const onVial = await dueOf();
  check('the click count comes from the open vial, not the cycle plan',
    onVial.clicks === 30 && onVial.mixFrom === 'vial',
    'clicks ' + onVial.clicks + ' from ' + onVial.mixFrom);

  /* Three identical POSTs for the same (cycle, date, slot). One row, one debit.

     The replays carry `confirmReplace` because a bare replay is now refused (checked
     immediately below), and without it these three requests would collapse to one that
     reached the ledger at all — which would leave this assertion passing for the wrong
     reason and stop testing the thing it was written for. */
  const firstLog = await send('POST', '/api/doses', { cycleId: ledCycle, date: '2026-08-11', doseMg: 1, status: 'taken' });
  check('the first dose of the day is logged without being questioned',
    firstLog.status === 201, String(firstLog.status) + ' ' + String(firstLog.body.error || ''));

  /* Logging a second dose against a day that already has one. This used to be a 201
     that silently overwrote the first entry — its amount, its site, its time and its
     note — and said nothing about it. */
  const dup = await send('POST', '/api/doses', { cycleId: ledCycle, date: '2026-08-11', doseMg: 2, status: 'taken', site: 'somewhere else' });
  check('a second dose for a day already logged is refused until it is confirmed',
    dup.status === 409 && dup.body.error === 'already_logged',
    dup.status + ' ' + dup.body.error);
  check('and the refusal says what is already recorded, so nobody agrees to lose it blind',
    !!(dup.body.existing && dup.body.existing.id && Number(dup.body.existing.doseMg) === 1),
    JSON.stringify(dup.body.existing));
  /* The wording, checked as carefully as the status code, because this is the one place
     the app could tell a comfortable lie. Under a (cycle, date, slot) key there is no
     second row at the end of "log another": saying so and then overwriting would be the
     same silent loss with a dialog in front of it. */
  check('the refusal says replace rather than add, because replace is what the storage does',
    /\breplaces that entry rather than adding a second one\b/i.test(String(dup.body.message)),
    JSON.stringify(dup.body.message));
  const stillFirst = ((await send('GET', '/api/doses')).body.doses || [])
    .filter(function (d) { return d.cycleId === ledCycle && d.date === '2026-08-11'; });
  check('and the refused write left the original entry exactly as it was',
    stillFirst.length === 1 && Number(stillFirst[0].doseMg) === 1 && !stillFirst[0].site,
    JSON.stringify(stillFirst.map(function (d) { return d.doseMg + '/' + (d.site || 'no site'); })));

  // Editing that same row is not a collision with itself, so it goes through unasked.
  const selfEdit = await send('POST', '/api/doses', {
    cycleId: ledCycle, date: '2026-08-11', doseMg: 1, status: 'taken', replaceId: stillFirst[0].id
  });
  check('editing an entry is not treated as a duplicate of itself',
    selfEdit.status === 201, String(selfEdit.status) + ' ' + String(selfEdit.body.error || ''));

  for (let i = 0; i < 2; i++) {
    await send('POST', '/api/doses', { cycleId: ledCycle, date: '2026-08-11', doseMg: 1, status: 'taken', confirmReplace: true });
  }
  const afterReplay = (await vialsNow()).filter(function (x) { return x.status === 'open' && x.cycleId === ledCycle; })[0];
  check('a replayed dose is debited from the vial once, not once per request',
    Number(afterReplay.usedMg) === 1, 'usedMg ' + (afterReplay || {}).usedMg);

  // Drain it. The vial should be stamped finished on the date of the dose that emptied
  // it, not on whatever today happens to be when the backlog is entered.
  for (const d of ['2026-08-12','2026-08-13','2026-08-14','2026-08-15','2026-08-16','2026-08-17','2026-08-18','2026-08-19','2026-08-20']) {
    await send('POST', '/api/doses', { cycleId: ledCycle, date: d, doseMg: 1, status: 'taken' });
  }
  const drained = (await vialsNow()).filter(function (x) { return Number(x.waterMl) === 3 && x.cycleId === ledCycle; })[0];
  check('a vial is finished on the date of the dose that emptied it',
    drained.status === 'finished' && drained.finishedOn === '2026-08-20',
    drained.status + ' on ' + drained.finishedOn);

  // No vial open now. The figure falls back to the cycle plan, which is the right
  // answer, but it is a different concentration and it has to say so.
  const onPlan = await dueOf();
  check('a fall back to the cycle plan is disclosed, not silent',
    onPlan.clicks === 20 && onPlan.mixFrom === 'cycle' && onPlan.mixHadVial === true,
    'clicks ' + onPlan.clicks + ' from ' + onPlan.mixFrom + ' hadVial ' + onPlan.mixHadVial);

  // And a dose logged with nothing to charge says so rather than vanishing.
  const unbacked = await send('POST', '/api/doses', { cycleId: ledCycle, date: '2026-08-21', doseMg: 1, status: 'taken' });
  check('a dose with no vial open comes back with a ledger note',
    unbacked.status === 201 && !!unbacked.body.ledgerNote, String(unbacked.body.ledgerNote));

  // Delete an entry after the vial it was charged to has been replaced. The credit
  // belongs on the vial named by the entry, not on whatever is open now.
  await send('POST', '/api/vials', { cycleId: ledCycle, vialMg: 10, waterMl: 1, openedOn: '2026-08-22' });
  const replacement = (await vialsNow()).filter(function (x) { return x.status === 'open' && x.cycleId === ledCycle; })[0];
  const oldEntry = ((await send('GET', '/api/doses')).body.doses || [])
    .filter(function (d) { return d.cycleId === ledCycle && d.date === '2026-08-13'; })[0];
  await send('DELETE', '/api/doses/' + oldEntry.id);
  const post = await vialsNow();
  const backOnOld = post.filter(function (x) { return x.id === drained.id; })[0];
  const untouched = post.filter(function (x) { return x.id === replacement.id; })[0];
  check('deleting an entry credits the vial it was charged to, not the one open now',
    Number(backOnOld.usedMg) === 9 && Number(untouched.usedMg) === 0,
    'charged vial ' + backOnOld.usedMg + ', current vial ' + untouched.usedMg);

  /* 8g. A dose dated after the cycle has ended. It used to take a 201 and then be
     debited from the vial while counting towards nothing, because adherence, the
     calendar and the projection all work inside the cycle's own date range. */
  const ended = await send('POST', '/api/cycles', {
    peptideKey: 'retatrutide-10', doseMg: 1, frequency: 'daily',
    startDate: '2026-08-10', endDate: '2026-08-15', vialMg: 10, waterMl: 2, label: 'Ended probe'
  });
  const endedId = (ended.body.cycle || {}).id;
  const late = await send('POST', '/api/doses', { cycleId: endedId, date: '2026-08-23', doseMg: 1, status: 'taken' });
  check('a dose dated after the cycle ended is refused',
    late.status === 400 && late.body.error === 'after_cycle', late.status + ' ' + late.body.error);
  const onEnd = await send('POST', '/api/doses', { cycleId: endedId, date: '2026-08-15', doseMg: 1, status: 'taken' });
  check('a dose dated on the end date itself is still accepted',
    onEnd.status === 201, String(onEnd.status) + ' ' + String(onEnd.body.error || ''));

  /* 8i. Zero milligrams, logged as taken. The validator allowed it because min is 0, and
     an explicit 0 is not null so it survived the fall-back to the cycle's planned dose.
     Measured on the build before this check existed:

       POST /api/doses {doseMg: 0, status: 'taken'}   201
       stored dose                                    doseMg 0, clicks 0
       the vial it was charged to                     usedMg unchanged
       adherence                                      counts the day as done

     Which is the shape of a skipped day wearing the label of a taken one. The two are
     already different things in this app, they are stored differently, they count
     differently, and the user has a button for each. Refused rather than quietly rewritten
     to `skipped`, because zero is far more often a half-finished form than a considered
     statement, and rewriting somebody's log entry into a different kind of entry is not a
     correction the app gets to make on their behalf. */
  const zero = await send('POST', '/api/doses', { cycleId: ledCycle, date: '2026-08-23', doseMg: 0, status: 'taken' });
  check('a dose of zero logged as taken is refused',
    zero.status === 400 && zero.body.error === 'zero_dose',
    String(zero.status) + ' ' + String(zero.body.error || ''));
  check('and the refusal names skipping as the thing that was probably meant',
    /skip/i.test(String((zero.body || {}).message || '')), JSON.stringify(zero.body));

  // The same zero, honestly labelled, is a normal entry and must stay one.
  const zeroSkip = await send('POST', '/api/doses', { cycleId: ledCycle, date: '2026-08-24', doseMg: 0, status: 'skipped' });
  check('a skipped day carrying a zero is still accepted',
    zeroSkip.status === 201, String(zeroSkip.status) + ' ' + String(zeroSkip.body.error || ''));

  // And the ordinary path, where no amount is sent at all and the cycle's planned dose is
  // used. This is the case a clumsy zero check would break.
  const noDose = await send('POST', '/api/doses', { cycleId: ledCycle, date: '2026-08-25', status: 'taken' });
  check('a dose logged with no amount still falls back to the cycle plan',
    noDose.status === 201 && Number(((noDose.body || {}).dose || {}).doseMg) === 1,
    String(noDose.status) + ' doseMg ' + JSON.stringify(((noDose.body || {}).dose || {}).doseMg));

  /* 8h. The streak and the adherence figure, which are the two numbers on this app that
     a user reads as a verdict on themselves. Both used to be flattering and wrong, and
     both were wrong in the same direction, which is the direction nobody checks.

     Dated relative to the server's own today rather than to fixed days, because these
     two are the only figures here that are computed by walking backwards from it. */
  const priorCycles = (await send('GET', '/api/cycles')).body.cycles || [];
  for (const p of priorCycles) await send('PATCH', '/api/cycles/' + p.id, { status: 'abandoned' });
  const todayISO = (await send('GET', '/api/today')).body.date;
  const shift = function (n) {
    const d = new Date(todayISO + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };

  // Twice daily for ten days with only the morning ever taken. Ten days, half of them
  // done. The streak index used to be keyed by cycle and date alone, so one dose stood
  // in for the whole day and this reported an unbroken run of ten.
  const twice = await send('POST', '/api/cycles', {
    peptideKey: 'retatrutide-10', doseMg: 1, frequency: 'twice_daily',
    startDate: shift(-9), vialMg: 10, waterMl: 2, label: 'Slot probe'
  });
  const twiceId = (twice.body.cycle || {}).id;
  const slotKeys = ((twice.body.cycle || {}).slots || []).map(function (s) { return s.slot; });
  for (let i = 9; i >= 0; i--) {
    await send('POST', '/api/doses', { cycleId: twiceId, date: shift(-i), slot: slotKeys[0], doseMg: 1, status: 'taken' });
  }
  const morningOnly = (await send('GET', '/api/today')).body.streak || {};
  check('a day with one of two scheduled doses does not count towards the streak',
    morningOnly.days === 0, 'streak ' + morningOnly.days + ' on ten half-logged days');

  for (let i = 9; i >= 0; i--) {
    await send('POST', '/api/doses', { cycleId: twiceId, date: shift(-i), slot: slotKeys[1], doseMg: 1, status: 'taken' });
  }
  const bothSlots = (await send('GET', '/api/today')).body.streak || {};
  check('a fully logged twice daily schedule counts every day of it',
    bothSlots.days === 10, 'streak ' + bothSlots.days);

  /* An honestly logged SKIP against a day left blank.

     These two used to be the same thing. The streak was built from taken doses alone, so
     "I decided not to take this one" and "I never opened the app" were both simply absent
     from the set and both ended the run: ten days with one skip in the middle reported
     4, which is what ten days with one blank day reported too.

     That is the app paying for a false entry. It calls a skip the honest thing to log,
     gives an achievement for it, and prints "an accurate log beats a perfect-looking one"
     on the achievements page, and then charged the user their whole visible run for
     believing it. The cheapest way to keep the number was to log an injection that never
     happened, in the one record that has to be true.

     Both halves are checked here, because the fix is only right if it holds the line as
     well as moving it. A skip keeps the run; a blank day still breaks it. */
  const skipDay = shift(-4);
  const skipRows = ((await send('GET', '/api/doses')).body.doses || [])
    .filter(function (d) { return d.cycleId === twiceId && d.date === skipDay; });
  for (const d of skipRows) await send('DELETE', '/api/doses/' + d.id);
  for (const s of slotKeys) {
    await send('POST', '/api/doses', { cycleId: twiceId, date: skipDay, slot: s, status: 'skipped' });
  }
  const withSkip = (await send('GET', '/api/today')).body.streak || {};
  check('a day logged as skipped keeps the streak alive',
    withSkip.days === 10, 'streak ' + withSkip.days + ' with one honest skip on day -4');
  check('and the streak says how many of its days were skips',
    withSkip.daysWithSkips === 1, 'daysWithSkips ' + JSON.stringify(withSkip.daysWithSkips));

  // The other direction: nothing logged at all is a hole in the record, not a decision.
  const blankRows = ((await send('GET', '/api/doses')).body.doses || [])
    .filter(function (d) { return d.cycleId === twiceId && d.date === skipDay; });
  for (const d of blankRows) await send('DELETE', '/api/doses/' + d.id);
  const withGap = (await send('GET', '/api/today')).body.streak || {};
  check('a day with no entry at all still breaks the streak',
    withGap.days === 4, 'streak ' + withGap.days + ', expected 4 (today back to the blank day)');

  // Put the day back so the adherence block below sees the schedule it expects.
  for (const s of slotKeys) {
    await send('POST', '/api/doses', { cycleId: twiceId, date: skipDay, slot: s, doseMg: 1, status: 'taken' });
  }

  /* Same schedule, back to morning only, read as adherence. The numerator counted doses
     and the denominator counted dosing DAYS, so a twice-daily cycle was inflated by
     exactly the factor of its own schedule and this printed 100% over a schedule half of
     which had never been followed. */
  const evening = ((await send('GET', '/api/doses')).body.doses || [])
    .filter(function (d) { return d.cycleId === twiceId && d.slot === slotKeys[1]; });
  for (const d of evening) await send('DELETE', '/api/doses/' + d.id);
  const adherence = ((await send('GET', '/api/insights')).body.cards || [])
    .filter(function (x) { return x.kind === 'adherence'; })[0] || {};
  check('adherence counts doses against doses, not doses against dosing days',
    adherence.value === '50%' && /\b10 of 20\b/.test(adherence.detail || ''),
    adherence.value + ' - ' + adherence.detail);

  /* A pause, end to end. The route can only ever stamp the stretch with today, so what
     is checked here is that it writes one at all, that the screens honour it, and that
     resuming closes it. The multi-week arithmetic is in the calc self-test, which is the
     only place a long stretch can be constructed. */
  const pausing = await send('POST', '/api/cycles', {
    peptideKey: 'retatrutide-20', doseMg: 1, frequency: 'daily',
    startDate: shift(-20), vialMg: 20, waterMl: 2, label: 'Pause probe'
  });
  const pausingId = (pausing.body.cycle || {}).id;
  const rowOf = async function () {
    return ((await send('GET', '/api/cycles')).body.cycles || [])
      .filter(function (x) { return x.id === pausingId; })[0] || {};
  };
  const beforePause = await rowOf();
  const paused = await send('PATCH', '/api/cycles/' + pausingId, { status: 'paused' });
  const stretches = (paused.body.cycle || {}).pauses || [];
  check('pausing a cycle records when, not just that',
    stretches.length === 1 && stretches[0].from === todayISO && stretches[0].to === null,
    JSON.stringify(stretches));

  const afterPause = await rowOf();
  check('a paused cycle stops accruing scheduled doses',
    afterPause.scheduledSoFar === beforePause.scheduledSoFar - 1,
    beforePause.scheduledSoFar + ' -> ' + afterPause.scheduledSoFar);
  const dueWhilePaused = ((await send('GET', '/api/today')).body.due || [])
    .some(function (r) { return r.cycleId === pausingId; });
  check('a paused cycle is not due today', dueWhilePaused === false, String(dueWhilePaused));
  const cal = (await send('GET', '/api/calendar?from=' + shift(-2) + '&to=' + todayISO)).body.days || [];
  const drawnToday = cal.filter(function (d) {
    return d.date === todayISO && (d.scheduled || []).some(function (s) { return s.cycleId === pausingId; });
  }).length;
  check('a paused cycle stops being drawn on the calendar', drawnToday === 0, 'days drawing it ' + drawnToday);

  // Repeating the pause must not stack a second stretch on top of the open one.
  const again = await send('PATCH', '/api/cycles/' + pausingId, { status: 'paused' });
  check('pausing an already paused cycle does not open a second stretch',
    (((again.body.cycle || {}).pauses) || []).length === 1,
    JSON.stringify(((again.body.cycle || {}).pauses) || []));

  const resumed = await send('PATCH', '/api/cycles/' + pausingId, { status: 'active' });
  const closed = ((resumed.body.cycle || {}).pauses || [])[0] || {};
  check('resuming closes the stretch on the day dosing resumed',
    closed.to === todayISO, JSON.stringify(closed));
  const dueAgain = ((await send('GET', '/api/today')).body.due || [])
    .some(function (r) { return r.cycleId === pausingId; });
  check('a resumed cycle is due again', dueAgain === true, String(dueAgain));

  /* A finished course, which was the same fault as the pause and worse: nothing on the
     form makes you set an end date, so a completed cycle had no end at all. Measured on
     this build before the fix, a ten day course with every dose taken was still drawn as
     due on all seven of the following seven days, and its adherence fell about four
     points a day forever. */
  const course = await send('POST', '/api/cycles', {
    peptideKey: 'retatrutide-10', doseMg: 1, frequency: 'daily',
    startDate: shift(-9), vialMg: 10, waterMl: 2, label: 'Finished course'
  });
  const courseId = (course.body.cycle || {}).id;
  for (let i = 9; i >= 0; i--) {
    await send('POST', '/api/doses', { cycleId: courseId, date: shift(-i), doseMg: 1, status: 'taken' });
  }
  const done = await send('PATCH', '/api/cycles/' + courseId, { status: 'completed' });
  const future = ((await send('GET', '/api/calendar?from=' + shift(1) + '&to=' + shift(7))).body.days || [])
    .filter(function (d) { return (d.scheduled || []).some(function (s) { return s.cycleId === courseId; }); });
  check('a completed cycle stops being drawn on the calendar',
    future.length === 0, 'days in the next week still drawing it ' + future.length);

  /* And today, on which a dose WAS logged, stays owed. The stretch opens tomorrow rather
     than today for exactly this reason: dosing and then marking the course finished is
     the ordinary way a course ends, and starting the stretch today deleted a day the
     user had actually completed. That printed "10 of 9 scheduled doses logged". */
  const doneStretch = ((done.body.cycle || {}).pauses || [])[0] || {};
  check('completing a cycle after dosing today does not erase today',
    doneStretch.from === shift(1), JSON.stringify(doneStretch));
  const doneRow = ((await send('GET', '/api/cycles')).body.cycles || [])
    .filter(function (x) { return x.id === courseId; })[0] || {};
  check('a fully logged course reads as fully logged',
    doneRow.scheduledSoFar === 10 && doneRow.adherence === 100,
    doneRow.adherence + '% over ' + doneRow.scheduledSoFar);

  /* 8i. Three places the app told the user something that was not true, none of which a
     rendering smoke test can see, because in every case the screen drew perfectly. */

  // The password rules. Signup and Settings each carried their own hint, each naming
  // only the length rule, while the server enforces four. Someone could satisfy the
  // hint exactly, type a password off the common list, and be refused for a reason the
  // interface had given them no way to anticipate. Asserted on the shared constant and
  // then on a real screen, because the fault was two copies drifting apart.
  const hint = sandbox.NOVA.ui.passwordHint;
  check('the password hint names more than the length rule',
    typeof hint === 'string' && /10 characters/.test(hint) && /common|simple/i.test(hint),
    JSON.stringify(hint));
  await go('/settings/security');
  check('the password screen shows the shared hint rather than its own copy',
    !!hint && rootText().indexOf(hint) !== -1,
    'not found in ' + rootText().length + ' chars');

  /* `unitSystem` was accepted here, validated against metric/imperial, stored, and read
     by nothing. Every figure in the app is kg and cm at every layer, and the settings
     screen already tells the user no unit switch is offered. An endpoint that takes a
     preference and answers 200 has said it was applied. Sent alongside a field that does
     work, so a pass means the key was dropped and not that the request was refused. */
  const unitProbe = await send('PUT', '/api/profile', { startWeekOn: 'monday', unitSystem: 'imperial' });
  check('a profile patch carrying a dead unit preference still succeeds',
    unitProbe.status === 200, 'status ' + unitProbe.status);
  const afterUnit = (await send('GET', '/api/profile')).body.profile || {};
  check('the dead unit preference is dropped rather than stored',
    afterUnit.unitSystem === undefined && afterUnit.startWeekOn === 'monday',
    'unitSystem=' + JSON.stringify(afterUnit.unitSystem) + ' startWeekOn=' + JSON.stringify(afterUnit.startWeekOn));

  /* 8n. The notification feed, driven through the operations that are supposed to fill it.

     The empty state on the settings screen says "Account changes, and any time a staff
     member looks at your account, land in this feed". Only the second half was ever true:
     admin.js was the sole writer, so every security-relevant thing that could happen to
     an account happened silently. api/notify.js exists to close that, and this is what
     stops it quietly reopening.

     Run on a THROWAWAY ACCOUNT with its own cookie jar, deliberately not the harness's.
     Two of the operations here (changing the password, scheduling deletion) tear down
     every session on the account, and the harness's own session has to survive into
     section 9 below. A private jar also means these checks cannot be satisfied by
     notices left over from anything earlier in the run: the feed starts genuinely empty
     and every kind that appears in it was written by the call just made.

     Driven through the endpoints rather than by calling notify() directly. The failure
     being guarded against is not "notify writes a bad row", it is "the operation forgot
     to call it", and only the real route can catch that. */
  const nJar = Object.create(null);
  async function nSend(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    const ck = Object.keys(nJar).map(function (k) { return k + '=' + nJar[k]; }).join('; ');
    if (ck) headers.Cookie = ck;
    if (nJar.nova_csrf) headers['X-Nova-Csrf'] = nJar.nova_csrf;
    const res = await fetch(BASE + path, {
      method: method, headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual'
    });
    let lines = [];
    if (typeof res.headers.getSetCookie === 'function') lines = res.headers.getSetCookie();
    else if (res.headers.get('set-cookie')) lines = [res.headers.get('set-cookie')];
    lines.forEach(function (line) {
      const first = String(line).split(';')[0];
      const eq = first.indexOf('=');
      if (eq === -1) return;
      const name = first.slice(0, eq).trim();
      const val = first.slice(eq + 1).trim();
      if (val === '' || /Max-Age=0/i.test(line)) delete nJar[name];
      else nJar[name] = val;
    });
    let json = null;
    try { json = JSON.parse(await res.text()); } catch (e) { json = null; }
    return { status: res.status, body: json || {} };
  }
  async function nFeed() {
    return (await nSend('GET', '/api/notifications')).body || {};
  }
  async function nKinds() {
    return ((await nFeed()).notifications || []).map(function (n) { return n.kind; });
  }

  const nEmail = 'uitest-notify-' + Date.now() + '@example.com';
  const nPw = 'first-long-passphrase-here';
  const nPw2 = 'second-long-passphrase-here';
  const nUp = await nSend('POST', '/api/auth/signup',
    { email: nEmail, password: nPw, displayName: 'Notify probe', acceptedTerms: true });
  if (check('a throwaway account can be created for the notification checks',
    nUp.status < 300, 'signup -> ' + nUp.status)) {

    // The baseline. Everything below is measured as a change from this, so if signup
    // itself started writing notices the checks would be reading someone else's work.
    const nStart = await nKinds();
    check('a brand new account has an empty notification feed',
      nStart.length === 0, JSON.stringify(nStart));

    /* The export is the entire account in one response: dose log, notes, measurements,
       check-ins, conversations. If a session is ever taken over this is how the data
       leaves, and it leaves in a single quiet request. The notice is the only trace the
       owner gets. */
    const nExp = await nSend('GET', '/api/account/export');
    check('downloading the full export tells the account owner',
      (await nKinds()).indexOf('data_exported') !== -1,
      'export -> ' + nExp.status + ', feed ' + JSON.stringify(await nKinds()));

    const nChanged = await nSend('POST', '/api/auth/change-password',
      { currentPassword: nPw, newPassword: nPw2 });
    check('changing the password tells the account owner',
      (await nKinds()).indexOf('password_changed') !== -1,
      'change-password -> ' + nChanged.status + ', feed ' + JSON.stringify(await nKinds()));

    /* A notice that exists but says nothing useful is the same failure wearing a
       different hat. Each of these is a "someone may be in your account" message, so it
       has to name the way out, not merely announce that a thing occurred. */
    const nAll = (await nFeed()).notifications || [];
    const nPwNote = nAll.filter(function (n) { return n.kind === 'password_changed'; })[0] || {};
    check('and the notice tells them what to do if it was not them',
      /if that was not you/i.test(String(nPwNote.body)),
      JSON.stringify(nPwNote.body || null));

    /* Unread is the ABSENCE of readAt (account.js filters on !n.readAt). A notice
       written already-read is a notice the member never sees, which is exactly the
       silence this whole block is here to prevent, and it would look perfectly healthy
       in the feed listing above. */
    check('every notice arrives unread',
      nAll.length > 0 && nAll.every(function (n) { return !n.readAt; }),
      nAll.length + ' notices, readAt: ' + JSON.stringify(nAll.map(function (n) { return n.readAt; })));
    const nUnread = (await nFeed()).unread;
    check('and the badge count agrees with the feed it is counting',
      nUnread === nAll.length, 'unread ' + nUnread + ' of ' + nAll.length);

    /* Scheduled deletion, which signs every session out on its way past. The notice has
       to be written BEFORE that happens, or it is never written at all: the request that
       would write it is the last one this session gets to make. Signing back in is also
       how the deletion is cancelled, so both halves land in the same round trip. */
    const nDel = await nSend('POST', '/api/account/delete', { confirmEmail: nEmail });
    check('scheduling deletion is recorded before the session ends',
      nDel.status === 200, 'delete -> ' + nDel.status);
    await nSend('POST', '/api/auth/login', { email: nEmail, password: nPw2 });
    const nAfter = await nKinds();
    check('the deletion notice is waiting when the owner signs back in',
      nAfter.indexOf('delete_scheduled') !== -1, JSON.stringify(nAfter));
    check('and cancelling it by signing back in is recorded too',
      nAfter.indexOf('delete_cancelled') !== -1, JSON.stringify(nAfter));
  }

  /* A 429 knows how long the wait is. The server has always put `retryAfter` on the
     body and nothing on the client ever read it, so what the user saw was "Too many
     requests, please slow down" — an instruction with no quantity in it, whose natural
     answer is to press the button again and land inside the same window.

     Driven through NOVA.api rather than fetch, because the sentence is assembled on the
     client and reading the raw body would prove nothing. Export is the route used
     because it is a GET with its own tight budget, so exhausting it costs five requests
     and takes nothing else down with it.

     KEEP THIS LAST AMONG THE EXPORT CHECKS. The limiter is keyed by route and client
     address, NOT by account, so this leaves /api/account/export answering 429 to every
     account from this machine for the rest of the window. The notification block above
     originally sat below this one and failed for exactly that reason: a fresh account, a
     correct call, and an empty feed, because the export never ran. Anything that needs a
     real export has to go above here. */
  let limited = null;
  for (let i = 0; i < 8 && !limited; i++) {
    try {
      await sandbox.NOVA.api.get('/api/account/export');
    } catch (e) {
      if (e.status === 429) limited = e;
    }
  }
  if (check('the export route is rate limited at all', !!limited)) {
    check('a rate limit tells the user how long to wait',
      /try again in/i.test(limited.message) && limited.message !== 'Too many requests, please slow down.',
      JSON.stringify(limited.message));
    check('the wait comes from the server rather than being invented',
      Number(limited.extra.retryAfter) > 0, JSON.stringify(limited.extra.retryAfter));
  }

  /* The calculator's four tiles. Three are about one injection and one is about the
     whole vial, and they were interleaved: "Clicks in vial 300" sat beside "Your dose
     10 clicks", same size, same typeface. 300 is a plausible number to dial, and a pen
     barrel only holds 100 clicks, so it is not even a number a pen could take. Checked
     by position as well as by wording, because the wording alone can be right while the
     tile still sits in the middle of the per-injection group. */
  await go('/calculator?vialMg=30&waterMl=3&doseMg=1.5');
  await settle(8);
  const tiles = DOC.getElementById('root').querySelectorAll('.metric').map(function (m) {
    const k = m.querySelector('.k'), sub = m.querySelector('.sub');
    return { label: k ? k.textContent.trim() : '', sub: sub ? sub.textContent.trim() : '' };
  });
  const vialTile = tiles.filter(function (t) { return /vial/i.test(t.label); })[0];
  if (check('the calculator renders its figures', tiles.length >= 4, tiles.length + ' tiles')) {
    check('the whole-vial total is not labelled as though it were a dose',
      !!(vialTile && /whole vial/i.test(vialTile.label) && /not a dose/i.test(vialTile.sub)),
      vialTile ? JSON.stringify(vialTile) : 'no vial tile');
    const doseAt = tiles.findIndex(function (t) { return /your dose/i.test(t.label); });
    const vialAt = tiles.findIndex(function (t) { return /vial/i.test(t.label); });
    check('the whole-vial total comes after the per-injection figures',
      doseAt !== -1 && vialAt > doseAt, 'dose at ' + doseAt + ', vial at ' + vialAt);
  }

  /* 8j. Three ways of sending a request that this API could not answer honestly. None
     of them is a request the app's own client makes, which is exactly why they went
     unnoticed: every one arrived from something else on the network and was answered
     with a status that pointed at the wrong culprit.

     Raw text rather than `send`, because two of the three are about bodies that
     JSON.stringify would never produce. */
  async function sendRaw(path, text) {
    try {
      const res = await harnessFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Nova-Csrf': jar.nova_csrf },
        body: text
      });
      let json = null;
      try { json = await res.json(); } catch (e) { json = null; }
      return { status: res.status, body: json || {} };
    } catch (e) {
      // A thrown fetch is itself the finding: it means no status ever arrived.
      return { status: 0, body: {}, threw: e.message + (e.cause ? ' / ' + e.cause.message : '') };
    }
  }

  /* A body of `null`, `5`, `"hello"` or `true` is valid JSON and is not a request this
     API has any way to serve. Every route reads named fields off the body, so a scalar
     reached handler code as `c.body` and died on the first property access: all four
     came back 500 server_error, which says the server has a fault when the truth is
     that the request does not make sense, and which gets logged and alerted on as
     though something here needed fixing.

     `[]` is in the list for a second reason. It used to reach a route and be answered
     400 nothing_to_save, an answer about the CONTENT of a body whose SHAPE was already
     wrong, which sends anyone reading the log looking in the wrong place entirely. */
  const shapes = ['null', '5', '"hello"', 'true', '[]'];
  const shapeResults = [];
  for (let i = 0; i < shapes.length; i++) {
    const r = await sendRaw('/api/measurements', shapes[i]);
    shapeResults.push(shapes[i] + ' -> ' + r.status + ' ' + (r.body.error || r.threw || ''));
  }
  check('a JSON body that is not an object is refused as a bad request, not a server fault',
    shapeResults.every(function (line) { return / 400 invalid_body$/.test(line); }),
    shapeResults.join(' | '));

  /* The 256KB ceiling was enforced and never communicated. `req.destroy()` tore the
     socket down before the 413 could be written, so what the caller saw was
     `fetch failed / read ECONNRESET`: no status at all. A limit you cannot see is
     indistinguishable from the server being broken, and nothing tells the caller that
     sending less would have worked.

     The check is deliberately about the STATUS ARRIVING rather than about the limit
     existing, because the limit was never the part that was broken. */
  const big = await sendRaw('/api/measurements', JSON.stringify({ note: 'x'.repeat(400 * 1024) }));
  if (check('an oversized body gets an answer rather than a dropped connection',
    big.status !== 0, big.threw || 'status ' + big.status)) {
    check('the answer to an oversized body is 413 and names the limit',
      big.status === 413 && big.body.error === 'payload_too_large' && /\d+ KB/.test(big.body.message || ''),
      big.status + ' ' + JSON.stringify(big.body.message));
  }

  /* `Number([5])` is 5, because a one element array stringifies to its only element.
     So `{"doseMg": [1], "vialMg": [10]}` used to validate, pass every bound, and be
     stored as a dose of 1 mg from a 10 mg vial: measured on this build, a 201 with the
     arrays silently flattened. Narrow, since `[5, 6]` gives NaN and was already caught,
     but the field it opens onto is a dose.

     Checked on a dose field specifically, and then on the plain-number version of the
     same request, so a pass cannot come from the endpoint simply refusing everything. */
  const arrayDose = await send('POST', '/api/cycles', {
    peptideKey: 'retatrutide-10', doseMg: [1], frequency: 'daily',
    startDate: '2026-08-10', vialMg: [10], waterMl: 2, label: 'Array probe'
  });
  check('a dose smuggled in as a one-element array is refused',
    arrayDose.status === 400 && arrayDose.body.error === 'invalid_input',
    arrayDose.status + ' ' + JSON.stringify(arrayDose.body.message ||
      ((arrayDose.body.cycle || {}).doseMg)));
  const plainDose = await send('POST', '/api/cycles', {
    peptideKey: 'retatrutide-10', doseMg: 1, frequency: 'daily',
    startDate: '2026-08-10', vialMg: 10, waterMl: 2, label: 'Plain probe'
  });
  check('the same request with plain numbers still succeeds',
    plainDose.status === 201, 'status ' + plainDose.status);
  // Strings must keep working: a number input and a query string both hand over text,
  // and every caller of v.num relies on that. This is the check that stops the fix
  // above from being widened into "numbers only".
  const stringDose = await send('POST', '/api/cycles', {
    peptideKey: 'retatrutide-10', doseMg: '1', frequency: 'daily',
    startDate: '2026-08-10', vialMg: '10', waterMl: '2', label: 'String probe'
  });
  check('a number sent as text is still accepted',
    stringDose.status === 201, 'status ' + stringDose.status);

  /* The timeline's bars, now that there are cycles to draw.

     Each bar is a bare <div> positioned with percentages, carrying its description in a
     `title` attribute. title is not a reliable accessible name — several readers ignore
     it — and it is unreachable entirely by keyboard and by touch, so it is not a text
     equivalent for anything.

     The fix is NOT to move that string into an aria-label. The row underneath every bar
     already prints the dates, the doses logged, the skips and the status, so labelling
     the bar would make a reader announce each lane twice. A graphic that restates
     adjacent text is decorative, and the honest marking for it is aria-hidden. What this
     checks is that each bar is one or the other — named or hidden — never a silent
     unnamed div, and that the text it defers to is really there. */
  await go('/timeline');
  const lanes = DOC.getElementById('root').querySelectorAll('.tl-track');
  if (check('the timeline draws at least one lane', lanes.length > 0, lanes.length + ' lanes')) {
    const unmarked = lanes.filter(function (t) {
      const named = t.getAttribute('role') === 'img' && (t.getAttribute('aria-label') || '').trim();
      return !(named || t.getAttribute('aria-hidden') === 'true');
    });
    check('every timeline bar is either named or marked decorative, never a silent div',
      unmarked.length === 0, unmarked.length + ' of ' + lanes.length + ' are neither');

    // And the thing a hidden bar defers to. Without this, the check above could be
    // satisfied by hiding the bars and leaving nothing in their place.
    const timelineText = rootText();
    check('the timeline states each lane in text as well as in bars',
      /ongoing|→/.test(timelineText) && /dose/.test(timelineText) && /active|completed/i.test(timelineText),
      timelineText.replace(/\s+/g, ' ').slice(0, 120));
  }

  /* The delete buttons on the measurements list, which a review flagged as having no
     accessible name. That was wrong. Computing the name the way the platform computes it,
     which is aria-label, then aria-labelledby, then contents, then title, every one of
     them resolved to "Delete" from its contents, so the name was there.

     The real problem was one level down and only visible with more than one row. A screen
     reader listing the buttons on this page read: Delete, Delete, Delete, Delete. Nothing
     in the name says which entry it ends, and this is the only control on the screen that
     destroys something.

     So the check is not "does it have a name". A name it already had. It is that no two
     of them share one, which is the property that was actually missing and the one that
     would silently come back if the label were ever dropped for being redundant. */
  const mDates = ['2026-08-02', '2026-08-09', '2026-08-16'];
  for (let i = 0; i < mDates.length; i++) {
    await send('POST', '/api/measurements', { date: mDates[i], weightKg: 82 + i });
  }
  await go('/measurements');
  // The name the platform would compute: aria-label first, contents second. Deliberately
  // not falling back to `title`, because title is what the timeline section above already
  // establishes is not a text equivalent, and counting it here would let a title-only
  // button pass a check about accessible names.
  const mName = function (el) {
    return ((el.getAttribute('aria-label') || '').trim() || (el.textContent || '').trim());
  };
  const mRows = DOC.getElementById('root').querySelectorAll('li').filter(function (li) {
    return li.querySelectorAll('button').some(function (b) {
      return /^delete$/i.test((b.textContent || '').trim());
    });
  });
  if (check('the measurements list draws a delete button for each entry',
    mRows.length >= mDates.length,
    mRows.length + ' rows with a delete button, for ' + mDates.length + ' entries')) {
    const mNames = mRows.map(function (li) {
      return mName(li.querySelectorAll('button').filter(function (b) {
        return /^delete$/i.test((b.textContent || '').trim());
      })[0]);
    });
    const unnamed = mNames.filter(function (n) { return !n; });
    check('every delete button on the measurements list has an accessible name',
      unnamed.length === 0, unnamed.length + ' of ' + mNames.length + ' have none');
    check('and no two of them say the same thing, so the name identifies the row it ends',
      new Set(mNames).size === mNames.length, mNames.join(' | '));

    /* Each name has to carry the heading of its OWN row, not merely be unique.

       The first version of this checked that the name had a digit in it and was longer
       than "Delete", which sounded like the same thing. It is not: a mutation replacing
       the date with the record's internal id passed it untouched, and an id identifies
       the row to the database rather than to the person reading the screen. Comparing
       against the heading the row is actually printed with is the claim being made. */
    const mismatched = mRows.map(function (li, i) {
      const heading = ((li.querySelector('.strong') || {}).textContent || '').trim();
      return { heading: heading, name: mNames[i] };
    }).filter(function (p) { return !p.heading || p.name.indexOf(p.heading) === -1; });
    check('and each name carries the heading its own row is printed with',
      mismatched.length === 0,
      mismatched.map(function (p) { return JSON.stringify(p.name) + ' misses ' + JSON.stringify(p.heading); }).join(' | '));
  }

  /* 8p. Eight pens at once, which is the case this app is explicitly for and the only
     one nothing else in this harness covers. Every other section here drives one or two
     cycles, and one or two cycles is the count at which everything looks fine.

     What it was hiding: the new-cycle form started at 'green' with the first swatch
     shown as pressed, and POST /api/cycles defaulted a missing colour to 'green' too, so
     both ends agreed on the same answer and every cycle in an account came out the same
     colour. Measured on an eight-pen account before the fix: eight greens, on a build
     whose calendar legend reads "the colour is whichever cycle it belongs to, so your
     marks will not all be green". The screen was contradicting its own caption.

     These cycles are created through the API rather than by driving the form, because
     what is under test is what the screens do with eight of them. The form's own
     behaviour is checked separately below, on the body it would send. */
  const penNames = ['Retatrutide', 'Tirzepatide', 'BPC-157', 'TB-500',
    'GLOW blend for skin and hair', 'Ipamorelin', 'NAD+', 'Semaglutide'];

  /* The colours this account is already using, read before anything is added. The
     expected sequence is predicted from this rather than hard-coded, because by the time
     this section runs the account has been through eight earlier sections and the number
     of cycles it holds is not something this check should have to know. */
  const before = ((await send('GET', '/api/cycles')).body || {}).cycles || [];
  const palette = sandbox.NOVA.fmt.COLOURS;
  const tally = {};
  palette.forEach(function (name) { tally[name] = 0; });
  before.forEach(function (c) { if (tally[c.colour] !== undefined) tally[c.colour] += 1; });
  const expected = penNames.map(function () {
    let pick = palette[0];
    palette.forEach(function (name) { if (tally[name] < tally[pick]) pick = name; });
    tally[pick] += 1;
    return pick;
  });

  const pens = [];
  for (const name of penNames) {
    const made = await send('POST', '/api/cycles', {
      peptideKey: 'custom:' + name, label: name,
      vialMg: 10, waterMl: 2, doseMg: 0.25, frequency: 'weekly', startDate: sandbox.NOVA.fmt.today()
    });
    if (made.status === 200 || made.status === 201) {
      const c = (made.body || {}).cycle || made.body || {};
      pens.push({ id: c.id, colour: c.colour });
    }
  }
  const penIds = pens.map(function (p) { return p.colour; });
  check('eight cycles can be created in one account', pens.length === 8, pens.length + ' were made');

  /* Two assertions, and the blunt one is not redundant. The predicted sequence is
     exact and so it also fails if the tie-break order changes, which is a real thing to
     know but not the thing that hurt anyone. The second states the defect in the words it
     was found in, so a reader of a future failure does not have to reconstruct why a list
     of colour names matters. */
  check('a colour is assigned by what the account is using least, not by a fixed default',
    penIds.join(',') === expected.join(','),
    'server gave ' + penIds.join(', ') + ' / expected ' + expected.join(', '));
  check('eight cycles do not all come out the same colour',
    new Set(penIds).size > 1, 'colours assigned: ' + penIds.join(', '));

  /* And the second channel, which is the one that survives colour blindness. Simulating
     dichromacy over this palette collapses pairs that look plainly different to most
     people: green and rose land 19 units apart under deuteranopia, roughly one man in
     twelve. So colour was never a safe identifier at any count, and the letters are not
     decoration on top of the fix, they are the fix. */
  const ini = sandbox.NOVA.fmt.initials;
  check('a compound reads as the first two letters people would write on the vial',
    ini('BPC-157') === 'BP' && ini('TB-500') === 'TB' && ini('NAD+') === 'NA'
    && ini('GLOW blend for skin and hair') === 'GL',
    [ini('BPC-157'), ini('TB-500'), ini('NAD+'), ini('GLOW blend for skin and hair')].join(' '));
  check('a label with nothing alphanumeric in it still produces a mark rather than a gap',
    ini('') === '?' && ini('...') === '?' && ini(null) === '?' && ini(undefined) === '?',
    [ini(''), ini('...'), String(ini(null)), String(ini(undefined))].join(' '));

  await go('/cycles');
  const cycleChips = DOC.getElementById('root').querySelectorAll('.pen-chip');
  check('the cycles screen identifies each pen by its letters, not by a colour alone',
    cycleChips.length >= 8, cycleChips.length + ' chips for ' + penIds.length + ' cycles');
  check('and the chip is hidden from screen readers, because the name is already beside it',
    cycleChips.every(function (el) { return el.getAttribute('aria-hidden') === 'true'; }),
    'some chips would be announced twice');

  /* The chip carries the cycle's colour class, so that the two channels agree. Without
     this the letters could be right while every chip stayed the same colour, which is the
     original defect wearing a disguise. */
  const chipColours = new Set(cycleChips.map(function (el) {
    return (el.getAttribute('class') || '').split(/\s+/).filter(function (c) { return c.indexOf('c-') === 0; }).join('');
  }));
  check('the chips carry the cycle colours rather than one shared class',
    chipColours.size > 1, Array.from(chipColours).join(', '));

  /* The index has to stay scannable, which is the requirement in plain words. The rich
     per-cycle dashboard moved to the cycle's own screen, so the metric tiles that made
     each card a screen and a half tall must not be back on this one. */
  const indexTiles = DOC.getElementById('root').querySelectorAll('.metric').length;
  check('the cycles index is a list rather than eight stacked dashboards',
    indexTiles === 0, indexTiles + ' metric tiles on the index');

  /* Paired with the check above, and not optional. On its own, "no tiles on the index"
     is satisfied by deleting the numbers from the product entirely, which is not the
     change that was made. They moved. This is the half that says so. */
  if (pens.length) {
    await go('/cycles/' + pens[0].id);
    const detailText = rootText();
    check('and every number that came off the index is still on the cycle itself',
      DOC.getElementById('root').querySelectorAll('.metric').length > 0
      && /adherence/i.test(detailText),
      DOC.getElementById('root').querySelectorAll('.metric').length + ' tiles, text: '
        + detailText.replace(/\s+/g, ' ').slice(0, 120));
  }

  /* 8q. An empty vial must not advertise a date in the future.
     ------------------------------------------------------------------------
     Found on the multi-pen screen, where a cycle with nothing left in the vial
     read "0% of the vial left, 0 doses, out around 27 Aug" while 27 Aug was two
     days away. The date was the next scheduled dose, laid down from a zero-day
     projection, so an exhausted vial described itself as lasting until the middle
     of the week. That is the figure people reorder against and it pointed the
     wrong way.

     Driven by drawing a real vial down to nothing over HTTP rather than by
     constructing a projection, because the defect lived in the join between the
     projection and the schedule and either half looks correct alone. */
  {
    /* This account is already at the twelve-active ceiling by the time it gets here, so
       a thirteenth cycle comes back 400 and every check below it would pass or fail on
       undefined rather than on the thing it names. One pen is closed off first to make
       room. Measured, not assumed: without this the POST returns too_many_cycles. */
    if (pens.length) await send('PATCH', '/api/cycles/' + pens[0].id, { status: 'completed' });

    const drain = await send('POST', '/api/cycles', {
      peptideKey: 'custom:Drain me', label: 'Drain me',
      vialMg: 5, waterMl: 1, doseMg: 2.5, frequency: 'weekly',
      /* Backdated so the two doses below land on real scheduled days: started today they
         would fall before the cycle existed, the vial would never be charged for them, and
         the check would sit at "2 doses left" forever.

         Thirteen days rather than fourteen, deliberately. On a weekly schedule that puts
         the next dose tomorrow instead of today, which is the shape the defect was found
         in: an exhausted vial announcing a run-out date still ahead of it. Fourteen days
         reproduces a milder version of the same bug (out around today) and would let a
         partial fix through. */
      startDate: sandbox.NOVA.fmt.addDays(sandbox.NOVA.fmt.today(), -13)
    });
    const dc = ((drain.body || {}).cycle || drain.body || {});
    check('the drain cycle was actually created, so the checks below mean something',
      !!dc.id, 'POST returned ' + drain.status + ' ' + JSON.stringify(drain.body).slice(0, 160));

    const full = ((await send('GET', '/api/cycles/' + dc.id)).body || {}).cycle || {};
    check('a fresh vial with doses left still gives a date to reorder against',
      !!full.runsOutOn && full.projection && full.projection.dosesRemaining > 0,
      'runsOutOn ' + full.runsOutOn + ', ' + (full.projection || {}).dosesRemaining + ' doses left');

    /* Two doses of 2.5mg empties a 5mg vial exactly. Dated onto the two scheduled
       days that have already been and gone, leaving tomorrow's still to come. */
    for (const back of [13, 6]) {
      await send('POST', '/api/doses', {
        cycleId: dc.id, date: sandbox.NOVA.fmt.addDays(sandbox.NOVA.fmt.today(), -back),
        status: 'taken', doseMg: 2.5, confirmReplace: true
      });
    }

    const empty = ((await send('GET', '/api/cycles/' + dc.id)).body || {}).cycle || {};
    const proj = empty.projection || {};
    check('the vial really did run dry, so the check below is testing the state it names',
      proj.dosesRemaining === 0, proj.dosesRemaining + ' doses left, ' + proj.remainingMg + ' mg');
    check('an empty vial does not claim it runs out at some point in the future',
      !empty.runsOutOn, 'runsOutOn came back as ' + empty.runsOutOn
        + ' with next dose ' + empty.nextDose);

    await go('/cycles');
    const emptyText = rootText();
    check('and the screen says the vial is empty rather than leaving it at "0 doses"',
      /Nothing left in this vial/.test(emptyText),
      emptyText.replace(/\s+/g, ' ').slice(0, 160));
    check('with no run-out date printed beside it',
      !/Drain me[^]{0,80}out around/.test(emptyText.replace(/\s+/g, ' ')),
      emptyText.replace(/\s+/g, ' ').slice(0, 200));
  }

  /* 8r. A dose logged off-schedule has to say which pen it came from.

     Found by looking at the calendar on the eight-pen account rather than by any check in
     here. The day panel builds its scheduled rows from `scheduled`, which carries a label
     and a colour, and its off-schedule rows from `logged`, which carried neither: the
     server was sending the raw dose document, and a dose names a cycleId and nothing a
     reader can use. So the panel printed the amount on its own. On one pen "2.5 mg" is
     unambiguous. On a day holding five entries across eight pens it names nothing, and
     the screen that exists to answer "what did I take on Monday" could not say what.

     The as-needed frequency is the case that made this worst and is the case used here:
     as_needed schedules nothing, so every one of its doses is off-schedule by definition,
     and the client could not fall back to reading a colour off a scheduled entry either
     because there is never one to read. Driven over HTTP because the defect lived in what
     the API chose to send, and confirmed on the rendered panel because the fix is only
     worth anything if it reaches the screen. */
  {
    /* Room first: this account is at the twelve-active ceiling by now, same as 8q, and a
       thirteenth cycle would come back 400 and leave every check below asserting against
       undefined. Measured, not assumed. */
    if (pens.length > 1) await send('PATCH', '/api/cycles/' + pens[1].id, { status: 'completed' });

    const spot = await send('POST', '/api/cycles', {
      peptideKey: 'custom:Spot dose pen', label: 'Spot dose pen',
      vialMg: 10, waterMl: 2, doseMg: 0.5, frequency: 'as_needed',
      startDate: sandbox.NOVA.fmt.addDays(sandbox.NOVA.fmt.today(), -3)
    });
    const sc = ((spot.body || {}).cycle || spot.body || {});
    check('the as-needed cycle was created, so the checks below mean something',
      !!sc.id, 'POST returned ' + spot.status + ' ' + JSON.stringify(spot.body).slice(0, 160));

    const when = sandbox.NOVA.fmt.addDays(sandbox.NOVA.fmt.today(), -2);
    await send('POST', '/api/doses', {
      cycleId: sc.id, date: when, status: 'taken', doseMg: 0.5, confirmReplace: true
    });

    const cal = (await send('GET', '/api/calendar?from=' + when + '&to=' + when)).body || {};
    const day = (cal.days || [])[0] || { scheduled: [], logged: [] };
    const mine = (day.logged || []).filter(function (l) { return l.cycleId === sc.id; })[0];

    check('the dose is on the day it was logged against',
      !!mine, JSON.stringify(day.logged || []).slice(0, 160));
    /* Named separately from the colour because they fail for different reasons and a
       reader of a future failure should not have to guess which half went missing. */
    check('a logged dose carries the name of the pen it belongs to',
      !!mine && mine.label === 'Spot dose pen', 'label came back as ' + (mine && mine.label));
    check('and the colour that pen is drawn in everywhere else',
      !!mine && mine.colour === sc.colour,
      'entry says ' + (mine && mine.colour) + ', cycle says ' + sc.colour);
    /* The ledger endpoint stays clean of them.

       This check was first written as "the calendar copies the dose rather than mutating
       it", and it did not earn that name: mutating the stored object in the calendar
       handler leaves this passing, because the store hands back a freshly built object per
       read and an in-memory mutation there never reaches disk. Measured, not reasoned
       about. The copy in the handler is still right as defence, but a test that cannot
       tell the two apart should not claim to.

       What it does prove is worth keeping on its own terms: /api/doses is what the
       timeline and the data export are built from, and a dose in that feed is a record of
       what someone did. A label and a colour are how one screen chose to draw it. If they
       ever start arriving here, presentation has leaked into the ledger and it will follow
       the user out through their export. */
    check('the dose ledger itself stays free of presentation fields',
      !((((await send('GET', '/api/doses?from=' + when + '&to=' + when)).body || {}).doses || [])
        .some(function (d) { return 'label' in d || 'colour' in d; })),
      'a dose in /api/doses came back carrying a label or a colour');

    /* Nothing is scheduled on this day for this cycle, which is what puts the entry in
       the off-schedule list rather than the one above it. Stated as a check so a change
       to as_needed scheduling shows up here as a cause and not as a mystery. */
    check('an as-needed dose is genuinely off-schedule, which is why it lands in that list',
      !(day.scheduled || []).some(function (s) { return s.cycleId === sc.id; }));

    await go('/calendar');
    const cell = (sandbox.document.querySelectorAll('.cal-day') || []).filter(function (c) {
      return (c.textContent || '').trim().indexOf(String(Number(when.slice(8, 10)))) === 0;
    })[0];
    if (cell && cell.click) cell.click();
    const panel = rootText().replace(/\s+/g, ' ');
    check('the day panel names the pen instead of printing a bare amount',
      /Spot dose pen/.test(panel), panel.slice(0, 200));
    check('and still shows what was taken, next to the name rather than instead of it',
      /Spot dose pen[^]{0,40}0\.5/.test(panel), panel.slice(0, 240));
  }

  // 9. Sign out, then confirm a protected route bounces to sign in rather than
  //    rendering anything.
  await harnessFetch('/api/auth/logout', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nova-Csrf': jar.nova_csrf }, body: '{}'
  });
  sandbox.NOVA.session.user = null;
  await go('/today');
  check('signed out, a tracker route lands on sign in',
    rootText().indexOf('Sign in') !== -1 || sandbox.location.hash.indexOf('#/signin') === 0,
    'hash ' + sandbox.location.hash + ' | ' + rootText().slice(0, 90));

  await renders('sign in', '/signin', 'Sign in');

  /* A rejected sign-in has to be spoken, not only drawn.

     The error block on these screens is built hidden, then filled, then revealed. That
     looks like a live region and is not one: a screen reader reports a live region that
     changes while it is in the accessibility tree, and a hidden element is not in the tree,
     so the text is already in place by the time anything can observe it. These blocks
     carried role="alert", which is why the gap survived review; the role was on an element
     that never changed in front of anybody.

     The cost is specific. Sign-in is the front door, the failure is silent, and the app
     helpfully clears the password box and puts the cursor back in it, so a blind user is
     returned to an empty field with no idea whether the password was wrong, the account is
     locked, or the form simply did not submit. */
  {
    const root = DOC.getElementById('root');
    const emailIn = root.querySelector('input[type="email"]');
    const passIn = root.querySelector('input[type="password"]');
    const form = root.querySelector('form');
    if (check('the sign-in screen has a form to fail', !!(emailIn && passIn && form))) {
      /* Read before the submit, because "the region is not empty" is not evidence of
         anything. By this point in the run it already holds the title announced on the way
         to this screen, and it will go on holding it forever if nothing new is ever
         written. An assertion phrased against empty passes on that stale sentence and
         reports success for an app that said nothing.

         Held until the region goes quiet, because arriving straight off a route change
         means announce() still has that screen title in flight. A baseline snatched
         mid-flush records a value that is about to change by itself, and the check below
         would see the change and credit it to the error message. Quiet is two identical
         non-empty reads: identical alone would settle inside the 60ms blank that announce()
         opens before every write. */
      let before = '';
      for (let i = 0; i < 40; i++) {
        await settle(2);
        const now = DOC.getElementById('live').textContent.trim();
        if (now && now === before) break;
        before = now;
      }
      emailIn.value = 'nobody-here@rollback.invalid';
      passIn.value = 'definitely-not-the-password';
      form.dispatchEvent({ type: 'submit' });
      /* Waited for, rather than slept on for a guessed interval. announce() blanks the
         region before it writes, so a fixed wait that lands slightly early reads an empty
         region that is about to be filled and calls it a failure. Polling until the region
         actually carries the visible message steps over that gap instead of trying to time
         it. Bounded, so a message that never arrives still fails rather than hanging. */
      let shown = null;
      let spoken = '';
      for (let i = 0; i < 40; i++) {
        await settle(2);
        shown = root.querySelectorAll('.notice.err').filter(function (n) {
          return !n.hidden && n.textContent.trim();
        })[0] || null;
        spoken = DOC.getElementById('live').textContent.trim();
        if (shown && spoken.indexOf(shown.textContent.trim()) !== -1) break;
      }
      check('a rejected sign-in puts the reason on screen',
        !!shown, 'no visible error notice appeared');
      check('and says it out loud, rather than leaving a blind user in a cleared password box',
        spoken !== before,
        'the live region still holds what it held before the submit: ' + JSON.stringify(spoken.slice(0, 80)));
      /* The same sentence, not merely something. A live region that said "Error" while the
         screen explained which one would still be the app keeping the answer back. */
      check('and what it says out loud is what the screen says',
        !!(shown && spoken && spoken.indexOf(shown.textContent.trim()) !== -1),
        'screen: ' + JSON.stringify(shown && shown.textContent.trim().slice(0, 80))
          + ' live: ' + JSON.stringify(spoken.slice(0, 80)));
    }
  }

  await renders('sign up', '/signup', 'Create account');
  await renders('forgot password', '/forgot');

  /* The reset screen must not promise an email this deployment cannot send.

     Nothing in this project sends mail, and the endpoint has said so in capitals since it
     was written, but the screen in front of the user said "we will send a reset link",
     took the address and answered "a reset link is on its way". The person reading that
     is by definition locked out and cannot check, so they wait instead of asking for
     help. It was the only screen in the app that stated something the code knew to be
     false.

     Driven off the same capability the page reads, rather than asserting one fixed
     wording, so that this still holds once a provider IS configured: with mail on, the
     promise is fine and the check wants it; with mail off, the word must not appear. */
  const meNow = await send('GET', '/api/me');
  const canEmail = ((meNow.body || {}).capabilities || {}).passwordResetByEmail === true;
  const forgotText = rootText();
  const promisesDelivery = /we will send|on its way|check your (inbox|email)/i.test(forgotText);
  check('the reset screen only promises an email when this deployment can send one',
    promisesDelivery === canEmail,
    'passwordResetByEmail=' + canEmail + ', screen says: ' + forgotText.replace(/\s+/g, ' ').slice(0, 150));
  check('and the reset screen says which it is either way',
    canEmail || /not set up|cannot send|administrator/i.test(forgotText),
    forgotText.replace(/\s+/g, ' ').slice(0, 150));

  /* The two surfaces that answer "can this deployment send mail" have to agree.

     Without this, the check above has a blind spot big enough to drive the bug back
     through: it compares the screen against /api/me, and the screen ALSO reads /api/me
     and defaults to false when the field is missing. Drop the capability server-side and
     both sides go false together, the check passes, and a deployment with a working mail
     provider quietly starts telling every locked-out user that reset is unavailable.
     Verified by mutation: removing the capability from /api/me survived the check above.

     The endpoint reports its own view in `mailConfigured`, reached through the route
     rather than through the session handler, so it is a genuinely separate path to the
     same fact. A nonexistent address is used because the response is deliberately
     identical either way, so nothing is created and nothing is revealed. */
  const forgotPost = await send('POST', '/api/auth/forgot-password',
    { email: 'uitest-capability-probe@example.invalid' });
  check('the reset endpoint and /api/me agree on whether mail can be sent',
    (forgotPost.body || {}).mailConfigured === canEmail,
    '/api/me said ' + canEmail + ', the endpoint said ' + JSON.stringify((forgotPost.body || {}).mailConfigured));

  /* The screen and the answer it gets back must not contradict each other.

     They did. With no mail provider the banner said "You can still record the request
     below and an administrator can complete the reset", because all the screen knew was
     that email was off. On a deployment where NOVA_RESET_TOKEN_TO_LOG is also unset the
     endpoint then answered that nobody could generate a link at all. Somebody locked out
     read the encouraging sentence, submitted, and got the flat denial of it back, at the
     single worst moment to be confused about which of two statements is true.

     Asserted against the capability rather than against one wording, so it keeps holding
     when the deployment configuration changes rather than pinning today's sentence. */
  const byOperator = ((meNow.body || {}).capabilities || {}).passwordResetByOperator === true;
  const offersOperator = /an administrator can complete/i.test(forgotText);
  if (!canEmail) {
    check('the reset screen only offers an administrator when one can actually do it',
      offersOperator === byOperator,
      'passwordResetByOperator=' + byOperator + ', screen says: '
        + forgotText.replace(/\s+/g, ' ').slice(0, 220));
    check('and the screen and the endpoint do not contradict each other',
      !(offersOperator && /nobody here can generate one/i.test(String(forgotPost.body.message || ''))),
      'screen offered an administrator, endpoint said nobody can: '
        + String(forgotPost.body.message || '').slice(0, 160));

    /* And when neither door is open, the way out has to BE somewhere. The endpoint used to
       end "Contact us directly", naming no destination, on the one screen in the app
       reached by a person who cannot get in. A instruction with nowhere to follow it to is
       not a route back, and this is the screen where that costs the most. */
    if (!byOperator) {
      /* Filtered in JavaScript rather than asked for as `a[href^="http"]`, because the DOM
         shim in this file does not implement the prefix-match operator and now says so out
         loud instead of matching nothing. Written this way it also reads better: the test
         is not "is there an anchor whose href starts with http", it is "is there a way off
         this screen that leads somewhere real", and the regex below is the thing making
         that judgement. */
      const links = DOC.getElementById('root').querySelectorAll('a').filter(function (a) {
        return /^https?:\/\/.+\..+/.test(a.getAttribute('href') || '');
      });
      check('a member who cannot be reset by email or by an admin is given somewhere to go',
        links.length > 0,
        'no link off the reset screen. Anchors present: '
          + JSON.stringify(DOC.getElementById('root').querySelectorAll('a')
              .map(function (a) { return a.getAttribute('href'); })));
      check('and the screen does not tell them to contact somebody it declines to name',
        !/contact us directly/i.test(forgotText + ' ' + String(forgotPost.body.message || '')),
        forgotText.replace(/\s+/g, ' ').slice(0, 220));
      check('while still saying plainly that recording the request is not the way back in',
        /does not get you back in/i.test(forgotText),
        forgotText.replace(/\s+/g, ' ').slice(0, 220));
    }
  }

  await go('/no-such-screen');
  check('signed out not-found stays off the app chrome',
    DOC.getElementById('root').querySelector('.rail') === null,
    'the navigation rail was rendered to a signed-out visitor');

  // 10. The staff layer, only when the server was started with a matching
  //     NOVA_BOOTSTRAP_ADMIN. Skipped rather than faked otherwise: promoting an
  //     account from inside the test would be testing the test.
  const adminEmail = String(process.env.UITEST_ADMIN_EMAIL || '').trim();
  if (!adminEmail) {
    console.log('\n  (admin routes skipped: set UITEST_ADMIN_EMAIL and start the server with the\n' +
      '   same address in NOVA_BOOTSTRAP_ADMIN to include them)');
    return report();
  }

  /* Signing up is the first choice because it also exercises the bootstrap promotion. But
     the admin address is pinned to NOVA_BOOTSTRAP_ADMIN and cannot be varied per run, so on
     any store that outlives one run the second attempt is a 409. That is not a fault in the
     application: it is the harness assuming a throwaway data directory, which stopped being
     true the first time it was pointed at a real Postgres. Signing in is the same account by
     the same route, so the assertions below are unaffected either way. */
  const HARNESS_PASSWORD = 'a-long-enough-passphrase';
  const asAdmin = await harnessFetch('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: adminEmail, password: HARNESS_PASSWORD, displayName: 'Test Admin',
      acceptedTerms: true, timezone: 'Australia/Brisbane'
    })
  });
  const adminIsNew = asAdmin.status === 200 || asAdmin.status === 201;
  if (!adminIsNew) {
    const back = await harnessFetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: HARNESS_PASSWORD })
    });
    if (!check('the harness got into the bootstrap admin account', back.status === 200,
        'signup said ' + asAdmin.status + ' and login said ' + back.status + '. The address '
        + adminEmail + ' already exists on this store with a different password, so the '
        + 'harness cannot use it. Point UITEST_ADMIN_EMAIL and NOVA_BOOTSTRAP_ADMIN at an '
        + 'address this run owns, or use a fresh NOVA_DATA_DIR.')) {
      return report();
    }
  }
  // Only on a new account. Replaying onboarding over an existing profile would overwrite
  // answers this run did not put there.
  if (adminIsNew) {
    await harnessFetch('/api/onboarding', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Nova-Csrf': jar.nova_csrf },
      body: JSON.stringify({ path: 'known', answers: {} })
    });
  }
  await sandbox.NOVA.session.refresh();
  check('the bootstrap account really is staff', sandbox.NOVA.session.isAdmin(),
    'role ' + (sandbox.NOVA.session.user && sandbox.NOVA.session.user.role));

  /* The system screen's headline warning depends on which storage driver the server is
     actually running, so what this asserts has to depend on it too. Hardcoding the file
     driver here was wrong in a way that only showed up the first time anything was run
     against a real Postgres: the screen correctly went quiet, and the harness called that
     a failure.

     Asserted in both directions on purpose. "The warning appears on the file driver" alone
     would still pass if the warning were hardcoded to always appear, which is the version
     of this bug that matters: a permanent warning on a properly configured production
     database is a warning people learn to scroll past, and then it is not there when it
     counts. */
  const driver = await harnessFetch('/api/health')
    .then(function (r) { return r.json(); })
    .then(function (h) { return h.storage; })
    .catch(function () { return null; });
  check('the harness could read which storage driver is live', !!driver, 'storage was ' + driver);

  for (const [label, hash, expect, notice] of [
    ['admin overview', '/admin'],
    ['admin users', '/admin/users'],
    ['admin audit', '/admin/audit'],
    ['admin conflicts', '/admin/conflicts'],
    ['admin system', '/admin/system', null,
      driver === 'file' ? 'DEVELOPMENT FILE DRIVER' : null]
  ]) await renders(label, hash, expect, notice);

  /* renders() already asserted "no unexpected error notice" for the postgres case, which
     covers this. It is restated as its own line because that assertion is generic and this
     is the specific claim worth being able to point at: on a real database, the screen does
     not cry wolf. */
  if (driver !== 'file') {
    check('admin system does NOT warn about the file driver when running on ' + driver,
      rootText().indexOf('DEVELOPMENT FILE DRIVER') === -1,
      'the file driver warning is showing on a ' + driver + ' deployment');
  }

  // The Staff group is built into the nav only for a staff session, and app.js
  // has to notice the role changed under it rather than reusing the member nav.
  check('the staff group appears in the rail for staff',
    DOC.getElementById('root').querySelectorAll('[data-path="/admin"]').length >= 1,
    'no admin link in the navigation');

  /* 10b. The cohort screen, which is the only staff screen built from what members wrote
     down. What is being asserted here is mostly an ABSENCE, so it is asserted in both
     directions: below the floor nothing is reported, above it the numbers appear, and the
     move between those two states happens because members were added and nothing else.

     A test that only ran the empty case would pass on an endpoint that reported nothing
     ever, which is exactly the failure that would go unnoticed in production. */
  async function req(method, path, body) {
    const res = await harnessFetch(path, {
      method: method,
      headers: { 'Content-Type': 'application/json', 'X-Nova-Csrf': jar.nova_csrf },
      body: body ? JSON.stringify(body) : undefined
    });
    let json = null;
    try { json = await res.json(); } catch (e) { json = null; }
    return { status: res.status, body: json || {} };
  }

  /* The health endpoint's whole job is to name the live driver to someone who has not
     signed in, and the checks at step 0 cannot tell a true name from a hardcoded one:
     "postgres" is a valid-looking answer whether or not it is the truth. /api/admin/system
     reads the same value from behind an admin session, so the two are compared. If they
     ever disagree, the unauthenticated one is the one to distrust, and the runbook is
     reading it to decide whether it is safe to invite a community in. */
  const sys = await req('GET', '/api/admin/system');
  check('the admin screen and the public health endpoint name the same driver',
    sys.status === 200 && !!health && (sys.body.database || {}).driver === health.storage,
    'admin says ' + JSON.stringify((sys.body.database || {}).driver) +
    ', health says ' + JSON.stringify(health && health.storage));

  const thin = await req('GET', '/api/admin/checkins/aggregate');
  check('an admin can read cohort statistics', thin.status === 200, 'status ' + thin.status);
  const floor = (thin.body.overall || {}).minimumCohort;
  check('the report states the floor it is applying', floor === 5, 'got ' + floor);

  /* Everything from here reads the aggregate over the WHOLE population, so the empty half of
     the pair only means something on a store that starts empty. That was every run until
     this harness was first pointed at a persistent Postgres, where members from earlier runs
     are still there and the population is already above the floor.

     Skipped out loud rather than quietly relaxed. An assertion rewritten until it passes on
     both a full and an empty store is an assertion about neither, and the suppression floor
     is the one piece of this screen that members are relying on. It still runs on every
     file-driver run, which is a fresh NOVA_DATA_DIR each time. */
  const populationAlreadySeeded = !!thin.body.overall
    && thin.body.overall.scales.energy.reported === true;

  /* Hoisted out of the fixture below because things after it need them whether or not the
     fixture runs: the member-refusal check needs an address to sign in as, and the two
     leak assertions on the rendered screen need the strings to look for. */
  const madeEmails = [];
  const SECRET_TEXT = 'zzunmistakablesideeffecttextzz';
  // A real option from the onboarding question, held by exactly one member below. It has to
  // be a real one: a made-up string would be dropped server-side and the assertion would
  // then pass because nothing was ever stored, which proves nothing about the floor.
  const LONE_GOAL = 'Longevity';
  for (let i = 0; i < 5; i++) madeEmails.push('cohort' + i + '.' + adminEmail);

  if (populationAlreadySeeded) {
    console.log('\n  (cohort floor checks skipped: this store already holds members above the\n'
      + '   floor of ' + floor + ' from an earlier run, so the empty half of the pair cannot be\n'
      + '   observed here. Run against a fresh NOVA_DATA_DIR or a fresh database to include them.)');
  } else {
    check('below the floor no scale is reported',
      !!thin.body.overall && thin.body.overall.scales.energy.reported === false,
      JSON.stringify(thin.body.overall && thin.body.overall.scales.energy));

    /* Five members, each filing the same week with the same answers, which makes the
       expected median arithmetic rather than a judgement. They are created through the real
       signup and check-in endpoints: a fixture written straight into the store would prove
       the aggregator works on data the application cannot actually produce.

       `sideEffects` is filled in on every one of them so the free-text count has something
       to find, and the text is distinctive enough that finding it in the response would be
       unambiguous rather than a coincidence. */
    // Any past date is a valid weekStart when one is sent explicitly, and the same one for
    // everybody is what puts them in a single bucket, which is the point of the fixture.
    const COHORT_WEEK = sandbox.NOVA.fmt.addDays(sandbox.NOVA.fmt.today(), -7);
    for (let i = 0; i < 5; i++) {
      const email = madeEmails[i];
      const up = await req('POST', '/api/auth/signup', {
        email: email, password: 'a-long-enough-passphrase', displayName: 'Cohort ' + i,
        acceptedTerms: true, timezone: 'Australia/Brisbane'
      });
      if (up.status !== 200 && up.status !== 201) { check('cohort member ' + i + ' was created', false, 'status ' + up.status); break; }
      /* Everybody picks the same goal so that one bucket clears the floor and its arithmetic
         is checkable. One of them picks a second goal nobody else picks, which is the whole
         point: it gives the run a goal held by exactly one member, and a goal held by one
         member is the thing the floor has to swallow. Without it the goal assertions below
         only ever see the happy case, and dropping the floor filter would go unnoticed. */
      const goals = i === 0 ? ['Weight loss', LONE_GOAL] : ['Weight loss'];
      await req('POST', '/api/onboarding', { path: 'known', answers: { primaryGoal: goals } });
      await req('POST', '/api/checkins', {
        weekStart: COHORT_WEEK, energy: 4, sleep: 3, mood: 4, appetite: 3, soreness: 2, focus: 5,
        sideEffects: SECRET_TEXT
      });
    }

    const backIn = await req('POST', '/api/auth/login', { email: adminEmail, password: 'a-long-enough-passphrase' });
    check('the admin session was resumed after creating the cohort', backIn.status === 200, 'status ' + backIn.status);
    await sandbox.NOVA.session.refresh();

    const full = await req('GET', '/api/admin/checkins/aggregate');
    const o = full.body.overall || { scales: {}, totals: {}, freeText: {} };
    check('at the floor the same scale reports', o.scales.energy && o.scales.energy.reported === true,
      JSON.stringify(o.scales.energy));
    check('and reports the median those members actually gave', o.scales.energy && o.scales.energy.median, 4);
    check('the count is of distinct members rather than rows', o.scales.energy && o.scales.energy.members >= 5,
      JSON.stringify(o.scales.energy));
    check('side-effect mentions are counted', o.freeText.reported === true && o.freeText.checkinsMentioningSideEffects >= 5,
      JSON.stringify(o.freeText));

    /* The assertion the whole design exists for. Everything above could be true of an
       endpoint that also shipped the text and the account it came from. */
    const raw = JSON.stringify(full.body);
    check('the text of a side-effect box never reaches the response',
      raw.indexOf(SECRET_TEXT) === -1, 'the response contained the side-effect text');
    check('and no member email appears anywhere in it',
      madeEmails.every(function (e) { return raw.indexOf(e) === -1; }),
      'a member email was in the cohort response');

    const goalBucket = (full.body.byGoal || []).filter(function (g) { return g.goal === 'Weight loss'; })[0];
    check('members are split by what they are tracking for', !!goalBucket, 'no Weight loss bucket');
    check('and a goal bucket reports on its own membership rather than the whole cohort',
      !!goalBucket && goalBucket.totals.membersWithCheckins >= 5,
      JSON.stringify(goalBucket && goalBucket.totals));

    /* The other half of that, and the half a screen makes obvious in a way a payload does
       not. Exactly one member picked LONE_GOAL. Naming it at all, even attached to a row of
       suppressed zeroes, says at least one account picked it, and one is below the floor.
       The goal list is drawn from the same health answers as every number on the page, so it
       is held to the same rule: a thin goal is not named, not named-and-blanked. */
    const loneNamed = (full.body.byGoal || []).some(function (g) { return g.goal === LONE_GOAL; });
    check('a goal only one member picked is not named in the response', !loneNamed,
      JSON.stringify((full.body.byGoal || []).map(function (g) { return g.goal; })));
    check('and it appears nowhere else in the payload either', raw.indexOf(LONE_GOAL) === -1,
      'the response mentioned ' + LONE_GOAL);
    /* Said out loud rather than left to be inferred from a short list, because a list with
       one entry reads as "one goal was chosen" unless the screen says otherwise. */
    check('and the screen says thin goals are left out rather than letting the gap speak',
      typeof full.body.byGoalNote === 'string' && full.body.byGoalNote.indexOf(String(floor)) !== -1,
      JSON.stringify(full.body.byGoalNote));
  }

  /* The screen itself renders on every run, seeded store or not. Only the two assertions
     that hunt for this run's fixture strings are held back, and they are held back for the
     reason the floor checks are: on a store somebody else seeded, those strings were never
     written, so finding nothing proves nothing about whether the screen would print them. */
  await renders('admin check-in statistics', '/admin/checkins');
  const cohortText = rootText();
  check('the screen names the scales the way the member was asked them',
    /Soreness/.test(cohortText) && /1 none, 5 a lot/i.test(cohortText),
    cohortText.replace(/\s+/g, ' ').slice(0, 200));
  check('the screen says on its face that nobody can be named',
    /Nobody is named here/.test(cohortText), cohortText.replace(/\s+/g, ' ').slice(0, 200));
  if (!populationAlreadySeeded) {
    check('and the screen does not print the side-effect text either',
      cohortText.indexOf(SECRET_TEXT) === -1, 'the rendered screen contained the side-effect text');
    check('nor the name of a goal only one member picked',
      cohortText.indexOf(LONE_GOAL) === -1, 'the rendered screen named ' + LONE_GOAL);
  }
  /* The heading stays even when nothing under it qualifies. A section that disappeared
     would read as nobody having picked a goal at all, which is both false here and a claim
     this screen is in no position to make. */
  check('while the goals section still explains itself when little qualifies',
    /only broken out once at least/i.test(cohortText), cohortText.replace(/\s+/g, ' ').slice(0, 200));

  /* Ask Nova's status endpoint, asked by an admin and then by a member.

     When the assistant is not configured the page prints a yellow "Why:" box straight
     from this endpoint's `reasons`, and what it printed was the sentence
     "ANTHROPIC_API_KEY is not set on the server." to whoever opened it. A member cannot
     set an environment variable and has already been told the plain thing by the empty
     state above the box: the assistant is off, the rest of the tracker is not.

     Both people are asked because either half alone passes on the wrong repair. A check
     that only watched the member would go green if the reasons were deleted outright,
     which leaves the one person who can fix it with nothing to go on. */
  const novaAdmin = await req('GET', '/api/nova/status');
  if (novaAdmin.status === 200 && novaAdmin.body.available === false) {
    check('an admin asking why Ask Nova is off is told which setting is missing',
      (novaAdmin.body.reasons || []).length > 0, 'the reasons came back empty');
  }

  /* A member is refused by the API independently of the router gate that hides the link.

     Sign-up-or-sign-in rather than sign-in, because this check has nothing to do with the
     floor and must run on a seeded store too, where the fixture above did not create the
     account. And the session is asserted before the refusal is: a failed sign-in leaves the
     ADMIN session in the jar, and an admin is correctly served this endpoint, so without
     the line below a broken sign-in reads as a broken permission check. */
  const memberEmail = madeEmails[0];
  const asMemberUp = await req('POST', '/api/auth/signup', {
    email: memberEmail, password: 'a-long-enough-passphrase', displayName: 'Cohort 0',
    acceptedTerms: true, timezone: 'Australia/Brisbane'
  });
  const asMemberIn = (asMemberUp.status === 200 || asMemberUp.status === 201)
    ? asMemberUp
    : await req('POST', '/api/auth/login', { email: memberEmail, password: 'a-long-enough-passphrase' });
  const holdsMember = await req('GET', '/api/me');
  const memberOk = (holdsMember.body.user || {}).role !== 'admin'
    && holdsMember.body.authenticated === true;
  check('the harness is holding a member session, not the admin one', memberOk,
    'signup ' + asMemberUp.status + ', login ' + asMemberIn.status + ', /api/me says '
      + JSON.stringify(holdsMember.body.user || null));

  const asMember = await req('GET', '/api/admin/checkins/aggregate');
  check('a member is refused the cohort endpoint', asMember.status === 403, 'status ' + asMember.status);

  const novaMember = await req('GET', '/api/nova/status');
  check('a member is told nothing about the configuration behind Ask Nova',
    (novaMember.body.reasons || []).length === 0,
    JSON.stringify(novaMember.body.reasons));
  /* Not a search for the one string that was wrong, because the next one will be spelled
     differently. Anything shaped like an environment variable is the actual property:
     SCREAMING_SNAKE appears nowhere in the prose this endpoint is meant to return, so a
     match means an internal name has been handed to a member again. */
  const novaLeak = JSON.stringify(novaMember.body || {}).match(/[A-Z][A-Z0-9]{2,}_[A-Z0-9_]{2,}/);
  check('and nothing shaped like an internal setting name reaches them either',
    !novaLeak, novaLeak ? 'the member response contained ' + novaLeak[0] : '');

  /* 11b. The accountability spine of the admin interface, exercised end to end.

     /api/admin/users/:id/inspect is the only path by which a staff member can look at an
     account that is not their own. It is allowed to exist because of three promises made
     together: it returns counts and never content, it refuses to run without a written
     reason, and the member is told about it afterwards in their own feed.

     The first two are enforced by code a reader can see at a glance. The third is a database
     write in the middle of a handler, and until this block existed nothing anywhere asserted
     it happened. That is the failure worth catching: delete the notice and the endpoint still
     answers, the audit log still records the access, every other check in this file still
     passes, and the one person with a reason to care never hears about it.

     It is also the only notice the harness cannot reach any other way. The "every notice
     arrives unread" check earlier in this file runs on an account generating its own notices,
     and nobody can inspect themselves.

     Ends holding the member session, which is the state the code below already expected. */
  const memberId = (holdsMember.body.user || {}).id;
  if (check('the harness knows the id of the account it is holding', !!memberId,
      JSON.stringify(holdsMember.body.user || null))) {
    // Unique per run. The same store gets tested repeatedly, so a reason that only varied by
    // date would match a notice an earlier run wrote and the check would prove nothing.
    const REASON = 'Harness check on a member account, run ' + Date.now();
    const backAsAdmin = await req('POST', '/api/auth/login',
      { email: adminEmail, password: HARNESS_PASSWORD });

    if (check('the harness can get back into the admin account',
        backAsAdmin.status === 200, 'login -> ' + backAsAdmin.status)) {

      /* Refused with no reason first. A break-glass endpoint that opens on an empty string
         is not break-glass, and the minimum length is what keeps "ok" and "." from passing
         as a written justification. */
      const noReason = await req('POST', '/api/admin/users/' + memberId + '/inspect', { reason: '' });
      check('inspecting an account without a written reason is refused',
        noReason.status === 400, 'status ' + noReason.status);
      const tooThin = await req('POST', '/api/admin/users/' + memberId + '/inspect', { reason: 'ok' });
      check('and a reason too short to mean anything is refused as well',
        tooThin.status === 400, 'status ' + tooThin.status);

      const looked = await req('POST', '/api/admin/users/' + memberId + '/inspect', { reason: REASON });
      check('inspecting with a reason on it is allowed', looked.status === 200,
        'status ' + looked.status + ' ' + JSON.stringify(looked.body).slice(0, 200));

      /* Counts, and only counts. Asserted as a shape rather than by hunting for a leaked
         string, because a search for peptide names passes whether or not the endpoint is
         careful: it depends entirely on what this particular fixture account happens to
         hold. Every table has to be present and every value has to be a number, so a field
         carrying content instead of a tally fails here even if nobody thought to name it. */
      const counts = looked.body.counts || {};
      const wanted = ['cycles', 'vials', 'doses', 'checkins', 'measurements', 'saved_research',
        'ai_threads', 'reminders'];
      check('and answers with a tally of every table rather than the contents of any',
        wanted.every(function (t) { return typeof counts[t] === 'number'; }),
        JSON.stringify(counts));
      check('and lists on its face what it refused to show',
        Array.isArray(looked.body.withheld) && looked.body.withheld.length > 0,
        JSON.stringify(looked.body.withheld || null));

      const backAsMember = await req('POST', '/api/auth/login',
        { email: memberEmail, password: 'a-long-enough-passphrase' });
      if (check('and the harness is back in the member account to read the feed',
          backAsMember.status === 200, 'login -> ' + backAsMember.status)) {
        const feed = (await req('GET', '/api/notifications')).body || {};
        const all = feed.notifications || [];
        const mine = all.filter(function (n) {
          return n.kind === 'admin_access' && String(n.body || '').indexOf(REASON) !== -1;
        });
        const notice = mine[0] || {};

        check('the member is told that a staff member looked at their account',
          mine.length === 1,
          'found ' + mine.length + ' matching, feed kinds: ' +
            JSON.stringify(all.map(function (n) { return n.kind; })));
        /* The reason quoted back, not merely "an access occurred". A notice that cannot say
           why is a notice the member has no way to dispute. */
        check('and the notice quotes back the reason the staff member typed',
          String(notice.body || '').indexOf(REASON) !== -1, JSON.stringify(notice.body || null));
        check('and says what was not visible, so it does not read as a full read of their data',
          /could not see/i.test(String(notice.body || '')), JSON.stringify(notice.body || null));

        /* Unread is the absence of readAt, everywhere that counts it. Written as read:false
           instead, which is what this handler did until recently, the notice still lists and
           still counts as unread, so nothing visible breaks and the two conventions quietly
           drift apart. Only a check that names the field notices. */
        check('and it arrives unread by the convention the feed actually counts',
          notice.readAt === null && notice.read === undefined,
          'readAt ' + JSON.stringify(notice.readAt) + ', read ' + JSON.stringify(notice.read));
        check('and the unread badge counts it',
          typeof feed.unread === 'number' && feed.unread >= mine.length,
          'unread ' + JSON.stringify(feed.unread) + ' against ' + mine.length + ' matching notices');
      }
    }
  }

  /* 12. Everything at the root, asked of the server one file at a time.

     server.js keeps source and configuration off the web with a deny-list, and until this
     block existed that list had no test of any kind. It was written by naming files, then
     by naming a shape when naming files proved too narrow, and both times it was correct on
     the day and quietly wrong afterwards. Its own comments say so twice, once about
     deploy.sh and once about launch.sh, each added after the file had already been served.
     Measured here on the build before this ran:

       railway.json           200
       new-dosing-tools.json  200

     So the check is not "are those two denied now". It is "walk the root and account for
     every file in it". Anything that is not plainly a web asset must either be refused or
     be named below with a reason it is public. A new file that is neither fails this, which
     is the only version of this test that is still doing anything next month. */
  const ROOT_DIR = path.join(__dirname, '..', '..');
  const ASSET_EXT = ['.html', '.css', '.js', '.png', '.jpg', '.jpeg', '.webp', '.svg',
    '.ico', '.gif', '.woff', '.woff2', '.avif', '.mp4', '.pdf'];
  /* The only things at the root a stranger is meant to be able to read. robots and the
     sitemap are how the marketing pages get crawled at all; the bare hex .txt is the
     IndexNow key, which is verified by being fetched from the site root; and the google
     one is Search Console doing the same thing. */
  const publicAtRoot = function (name) {
    return name === 'robots.txt' || name === 'sitemap.xml' ||
      /^[0-9a-f]{16,64}\.txt$/i.test(name) || /^google[0-9a-z]+\.html$/i.test(name);
  };

  const servedAnyway = [];
  const refusedWrongly = [];
  for (const name of fs.readdirSync(ROOT_DIR)) {
    let st;
    try { st = fs.statSync(path.join(ROOT_DIR, name)); } catch (e) { continue; }
    if (!st.isFile()) continue;
    const isAsset = ASSET_EXT.indexOf(path.extname(name).toLowerCase()) !== -1;
    // The marketing site is a hundred-odd generated pages at the root and is meant to serve.
    if (isAsset && !publicAtRoot(name)) continue;
    const res = await harnessFetch('/' + encodeURIComponent(name), { method: 'GET' });
    if (publicAtRoot(name)) {
      if (res.status !== 200) refusedWrongly.push(name + ' -> ' + res.status);
    } else if (res.status === 200) {
      servedAnyway.push(name);
    }
  }

  check('nothing at the repository root is readable except the files meant to be',
    servedAnyway.length === 0, servedAnyway.join(', '));
  /* The other direction, and it is not decoration: without it a deny rule widened too far
     passes this section by refusing the entire site, robots.txt included. */
  check('and the files that are meant to be readable still are',
    refusedWrongly.length === 0, refusedWrongly.join(', '));

  /* Below the top level, which the walk above cannot see. Two paths, not the three denied
     prefixes, and the difference is worth writing down because it was measured rather than
     assumed. Each of the three prefixes was removed from the deny list in turn and the suite
     re-run against a restarted server:

       node_modules/   removed  ->  /node_modules/pg/package.json  200, and this section failed
       api/            removed  ->  /api/db.js still refused, and nothing anywhere failed
       seed-data/      no such directory exists in this repository

     The api/ result is not a gap in the guarantee, it is a gap in what a test can honestly
     claim to be testing. /api/* is claimed by the API router before the static handler is
     ever reached, so an unknown path under it comes back as the router's own 404 rather than
     as a refusal by the deny list. server.js says as much in its own words, that this is "an
     accident of ordering rather than a control". So the assertion below is kept and renamed:
     it holds the user-visible guarantee, that the source is not readable, and it says nothing
     about which of the two mechanisms is holding it up on any given day. Naming it "the deny
     list refuses the API source" would have been a sentence this suite cannot support.

     seed-data/ is simply gone. grep finds the string in exactly two places, the deny list and
     this comment. An assertion against a path that does not exist passes whatever the code
     does, which is the most expensive kind of green there is, so it is not written. The stale
     deny entry is noted in server.js rather than removed, since deleting a rule to tidy up is
     how the thing it guarded comes back. */
  const buried = [
    ['/node_modules/pg/package.json', 'nor is a dependency inside node_modules readable'],
    ['/api/db.js', 'nor is the API source readable, by whichever of the two refuses it first']
  ];
  for (const pair of buried) {
    const res = await harnessFetch(pair[0], { method: 'GET' });
    check(pair[1], res.status !== 200, pair[0] + ' -> ' + res.status);
  }

  /* 13. The privacy policy and the Content Security Policy, held against each other.

     These are two files nobody edits on the same day and they drifted apart exactly as you
     would expect. privacy.html told members the tracker "only permits it to connect back to
     our own server"; the header being served named two Google origins for the typeface. The
     sentence was written when it was true and nothing was watching it afterwards.

     So this does not check for today's wording. It reads the header the server is actually
     sending, pulls out every origin that is not us, and requires two things of each one:
     that this test knows about it, and that the policy a member reads names it. A third
     party added to the CSP next month fails here until somebody writes the sentence, which
     is the only version of this that keeps working once we have all forgotten. */
  const cspRes = await harnessFetch('/tracker/', { method: 'GET' });
  const csp = cspRes.headers.get('content-security-policy') || '';
  const policyText = fs.readFileSync(path.join(ROOT_DIR, 'privacy.html'), 'utf8');

  /* Each origin the app may reach, and the words the policy has to be using about it. The
     phrase is deliberately a specific sentence fragment rather than the brand name: "Google"
     already appears in privacy.html in "no Google Analytics", so matching on the brand would
     have gone green while the policy said the opposite of the truth. */
  const DISCLOSED = {
    'fonts.googleapis.com': 'loaded from Google Fonts',
    'fonts.gstatic.com': 'loaded from Google Fonts'
  };

  check('the tracker is served with a content security policy at all', csp.length > 0,
    'no CSP header on /tracker/');

  const externals = (csp.match(/https?:\/\/[^\s;]+/g) || [])
    .map(function (u) { return u.replace(/^https?:\/\//, '').replace(/\/.*$/, ''); })
    .filter(function (h2, i, a) { return a.indexOf(h2) === i; });

  const undisclosed = externals.filter(function (host) { return !DISCLOSED[host]; });
  check('every third party the tracker may reach is one this suite knows about',
    undisclosed.length === 0,
    undisclosed.join(', ') + ' is allowed by the CSP and is not in the DISCLOSED table. '
      + 'Add the origin there and say so in privacy.html before shipping it.');

  const unsaid = externals.filter(function (host) {
    return DISCLOSED[host] && policyText.indexOf(DISCLOSED[host]) === -1;
  });
  check('and the privacy policy names it in words a member would read',
    unsaid.length === 0, unsaid.join(', ') + ' is allowed by the CSP but privacy.html does '
      + 'not say so');

  /* The other direction. The day the fonts are self-hosted this fires, because the policy
     would then be telling members about a request that no longer happens. An out-of-date
     disclosure is a smaller problem than a missing one, but it is still the policy being
     wrong, and nothing else would ever catch it. */
  const overStated = Object.keys(DISCLOSED).filter(function (host) {
    return externals.indexOf(host) === -1 && policyText.indexOf(DISCLOSED[host]) !== -1;
  });
  check('and does not disclose a third party the tracker no longer uses',
    overStated.length === 0, overStated.join(', ') + ' is named in privacy.html but the CSP '
      + 'no longer allows it. Remove the disclosure and restore the stronger sentence.');

  /* The three specific promises that paragraph makes, each read off the header rather than
     off the prose. Scripts, data and images: no origin but ours on any of them. */
  [['script-src', 'run scripts'], ['connect-src', 'send data'], ['img-src', 'load images']]
    .forEach(function (pair) {
      const directive = (csp.split(';').filter(function (d) {
        return d.trim().indexOf(pair[0] + ' ') === 0;
      })[0] || '').trim();
      check('the policy can ' + pair[1] + ' only from our own server, as privacy.html says',
        directive.length > 0 && !/https?:\/\//.test(directive),
        pair[0] + ' is ' + JSON.stringify(directive));
    });

  // And the website is still there, which is the thing none of this is allowed to break.
  const home = await harnessFetch('/', { method: 'GET' });
  check('while the marketing homepage still answers', home.status === 200, 'status ' + home.status);

  report();
}

function report() {
  console.log('');
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  if (failures.length) {
    console.log('');
    failures.forEach(function (f) { console.log('  FAIL  ' + f); });
    console.log('');
    process.exit(1);
  }
  console.log('  UI smoke test clean. This says nothing about how it looks.');
  console.log('');
  process.exit(0);
}

main().catch(function (e) {
  console.error('\nharness crashed:\n' + (e && e.stack || e) + '\n');
  process.exit(3);
});
