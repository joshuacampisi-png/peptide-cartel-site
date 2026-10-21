// API router. Mounted by server.js at /api.
//
// Everything here is deliberately explicit: a flat route table, one handler per entry,
// no dynamic dispatch on user input. Auth and CSRF are enforced by the router, not by
// each handler remembering to call a guard, because "the handler forgot" is the single
// most common way an endpoint ends up unprotected.
'use strict';

const db = require('./db');
const startup = require('./startup');
const auth = require('./auth');
const calc = require('./lib/calc');
const { json, fail, readJsonBody, readFormBody, rateLimit, clientIp, MAX_BODY_BYTES } = require('./lib/http');
const { ValidationError } = require('./lib/validate');

const routes = [];

// access: 'public' | 'user' | 'admin'
function route(method, pattern, access, handler, limit) {
  const keys = [];
  const rx = new RegExp('^' + pattern.replace(/:[A-Za-z0-9_]+/g, function (m) {
    keys.push(m.slice(1));
    return '([^/]+)';
  }) + '$');
  routes.push({ method: method, rx: rx, keys: keys, access: access, handler: handler, limit: limit, pattern: pattern });
}

require('./routes/health')(route);
require('./routes/auth')(route);
require('./routes/account')(route);
require('./routes/catalogue')(route);
require('./routes/cycles')(route);
require('./routes/logging')(route);
require('./routes/progress')(route);
require('./routes/research')(route);
require('./routes/nova')(route);
require('./routes/commerce')(route);
require('./routes/giveaway')(route);
require('./routes/reviews')(route);
require('./routes/presence')(route);
require('./routes/searchconsole')(route);
require('./routes/meta')(route);
require('./routes/admin')(route);

// Scheduled deletions are only real if something carries them out. Started here rather
// than in server.js so it cannot be mounted without its executor. See api/lib/purge.js.
require('./lib/purge').start();

// Auto-mark orders Delivered from Starshippit tracking (clears them off the board).
require('./lib/starshippit').start();

// Auto-send review invites 14 days after delivery (quiet no-op until email is wired).
require('./lib/reviews').start();

async function handle(req, res, urlPath, query) {
  // ---- match ---------------------------------------------------------------
  const method = String(req.method || 'GET').toUpperCase();
  let match = null;
  let pathExists = false;
  const allowed = [];
  for (const r of routes) {
    const m = r.rx.exec(urlPath);
    if (!m) continue;
    pathExists = true;
    if (r.method !== method) {
      if (allowed.indexOf(r.method) === -1) allowed.push(r.method);
      continue;
    }
    match = { route: r, params: {} };
    r.keys.forEach(function (k, i) { match.params[k] = decodeURIComponent(m[i + 1]); });
    break;
  }
  if (!match) {
    if (!pathExists) return fail(res, 404, 'not_found', 'No such endpoint');
    /* RFC 9110 section 15.5.6 requires a 405 to name the methods the path does accept, and
       the loop above already knows them because it kept matching the path after the method
       failed. The body carried that information in prose and the header carried nothing, so
       a client checking the standard field learned nothing at all. `fail` merges its last
       argument into the body rather than the headers, so this one goes through `json`. */
    return json(res, 405,
      { error: 'method_not_allowed', message: 'That endpoint does not accept ' + method },
      { Allow: allowed.join(', ') });
  }

  const ip = clientIp(req);
  const r = match.route;

  // ---- rate limit, part one: the flood guard -------------------------------
  /* Applied before any database work so a flood cannot be turned into database load.
     Deliberately coarse. Every limit in this file used to be keyed on the client address
     alone, which quietly means "per building" rather than "per person": people behind one
     office router, one household, or one mobile carrier's NAT all count as the same
     visitor. Australian mobile traffic is largely carrier-NATed, so for a community
     invited to join on the same evening that is not a corner case, it is the normal case.

     Measured on this build before the split below: the UI harness, run twice from one
     machine inside an hour, was refused its own data export with a 429. That is the
     export-my-data feature the whole privacy design turns on, refused to a legitimate
     caller because somebody at the same address had already used it.

     So the address-keyed limit keeps only the job an address is the right key for, which
     is absorbing a flood, and the per-route numbers move to a key that identifies a
     person. */
  const FLOOD = { max: 300, windowMs: 60000 };
  const DEFAULT_LIMIT = { max: 240, windowMs: 60000 };
  // A public route has no account behind it, so the address is the only key there is.
  const byAddress = r.access === 'public' ? (r.limit || DEFAULT_LIMIT) : FLOOD;
  const rl = rateLimit(method + ' ' + r.pattern + ' ' + ip, byAddress.max, byAddress.windowMs);
  if (!rl.ok) {
    return fail(res, 429, 'rate_limited', 'Too many requests, please slow down.',
      { retryAfter: rl.retryAfterSec });
  }

  // ---- storage must be fit to hold health data -----------------------------
  /* Nothing touches the database until api/startup.js has said the storage this process
     ended up on is one that keeps data and isolates accounts. See that file for why: with
     no DATABASE_URL this app does not crash, it silently serves from a JSON file on a
     filesystem Railway discards, and members lose their history with no error anywhere.

     Awaited rather than polled, so requests arriving during a boot are held for the second
     or two it takes rather than being told the tracker is down. The promise is memoised, so
     this costs one already-resolved await per request afterwards.

     /api/health is exempt and reads the state without waiting, because it is the thing you
     ask when you want to know why the rest is refusing, and a health check that hangs
     during a failed boot is a health check that tells you nothing.

     The storefront commerce routes (/api/order, /api/orders) are exempt too: they use
     their own encrypted file store (api/lib/orderStore.js), never the tracker database, so
     a checkout must not fail and a sale must not be lost because the community tracker's
     Postgres is unavailable. They touch no db, so running before startup is settled is
     safe. */
  const DB_INDEPENDENT = { '/api/health': 1, '/api/order': 1, '/api/orders': 1, '/api/retention': 1, '/api/retention/unsub': 1, '/api/reviews': 1, '/api/reviews/public': 1, '/api/review': 1, '/api/review/photo': 1, '/api/promo/validate': 1, '/api/affiliate/lookup': 1, '/api/giveaway': 1, '/api/giveaway/claim': 1, '/api/giveaway/spin': 1, '/api/giveaway/clear': 1, '/api/giveaway/grant': 1, '/api/session-ping': 1, '/api/sessions': 1, '/api/track': 1, '/api/meta': 1, '/api/search-console': 1 };
  if (!DB_INDEPENDENT[r.pattern]) {
    const boot = await startup.run();
    if (boot.phase !== 'ready') {
      return fail(res, 503, 'storage_unavailable',
        'The tracker is not accepting requests. This is a problem at our end, not with your account.',
        { detail: boot.reason || null });
    }
  }

  // ---- authenticate --------------------------------------------------------
  /* "Could not check who this is" and "this is nobody" are different answers and used to
     produce the same one. The catch left ctx null and fell through to the 401 below, so a
     signed-in user hitting a transient database fault was told "Please sign in." Now the
     same sentence as an expired session, and with the same effect: they go and type their
     password into a login form that is talking to a database that is down, get another
     failure, and reasonably conclude their account is gone.

     401 also invites the client to clear its session, which throws away a session that
     was almost certainly still valid. 503 says the server is the problem, is the honest
     status for a dependency being unavailable, and is one a client can retry. */
  let ctx = null;
  let authFailed = false;
  try {
    ctx = await auth.currentUser(req);
  } catch (e) {
    authFailed = true;
    console.error('[api] auth resolution failed', e.message);
  }

  if (r.access !== 'public') {
    if (authFailed) {
      return fail(res, 503, 'auth_unavailable',
        'We could not verify your session just now. This is a problem at our end, not with your account. Try again in a moment.');
    }
    if (!ctx) return fail(res, 401, 'unauthenticated', 'Please sign in.');
    if (r.access === 'admin' && ctx.role !== 'admin') {
      await auth.audit(ctx.id, 'admin.access_denied', 'route', r.pattern, { method: method }, auth.hashIp(ip));
      return fail(res, 403, 'forbidden', 'You do not have access to that.');
    }
    if (r.access === 'support' && ctx.role !== 'admin' && ctx.role !== 'support') {
      return fail(res, 403, 'forbidden', 'You do not have access to that.');
    }

    /* ---- rate limit, part two: the one that means what it says --------------
       Now that the session has been resolved there is a key that identifies a person
       rather than a network, so the route's own limit is applied against that. "Five
       exports an hour" was always meant to be five per account; keyed on the address it
       read as five per household, and the sixth member of a share house exporting their
       own health record was refused.

       This runs after the access checks rather than before, so a request that was never
       going to be served does not consume the owner's budget. It costs one session lookup
       to get here, which the flood guard above has already bounded. */
    const perAccount = r.limit || DEFAULT_LIMIT;
    const rl2 = rateLimit(method + ' ' + r.pattern + ' u:' + ctx.id,
      perAccount.max, perAccount.windowMs);
    if (!rl2.ok) {
      return fail(res, 429, 'rate_limited', 'Too many requests, please slow down.',
        { retryAfter: rl2.retryAfterSec });
    }
  }

  // ---- CSRF ----------------------------------------------------------------
  // Login and signup are exempt because there is no session yet; they are protected by
  // rate limiting and by the fact that a forged one grants the attacker nothing.
  const csrfExempt = r.access === 'public';
  if (!csrfExempt && !auth.checkCsrf(req, ctx)) {
    return fail(res, 403, 'csrf_failed', 'Your session token did not match. Refresh the page and try again.');
  }

  // ---- body ----------------------------------------------------------------
  let body = {};
  if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
    try {
      // The review form submits NATIVELY (application/x-www-form-urlencoded) for
      // maximum reliability on mobile browsers, so parse that shape for its route.
      const ct = String(req.headers['content-type'] || '');
      const isForm = ct.indexOf('application/x-www-form-urlencoded') !== -1;
      // A review photo is a base64 image (up to 5MB decoded ~= 7MB encoded). The photo
      // is uploaded on its OWN request (POST /api/review/photo); the review submit
      // (POST /api/review) only carries a short id. Both get a 10MB form ceiling so a
      // photo can never trip the tight JSON limit. Every other route keeps 256KB.
      const REVIEW_MAX_BYTES = 16 * 1024 * 1024;
      const bigForm = isForm && (r.pattern === '/api/review' || r.pattern === '/api/review/photo');
      body = bigForm ? await readFormBody(req, REVIEW_MAX_BYTES) : await readJsonBody(req);
    } catch (e) {
      const status = e.status || 400;
      const code = e.message || 'bad_request';
      /* Each of these says which of the three things was wrong, because "Could not read
         the request body" covered all of them and distinguished none: too big, wrong
         content type, and malformed all arrived as the same sentence. */
      const MESSAGES = {
        payload_too_large: 'That request was too large. The limit is ' +
          Math.round(MAX_BODY_BYTES / 1024) + ' KB.',
        unsupported_media_type: 'This endpoint only accepts application/json.',
        invalid_json: 'The request body was not valid JSON.',
        invalid_body: 'The request body must be a JSON object.'
      };

      /* The oversized case needs the connection closed after the reply. The request
         stream was paused rather than destroyed precisely so this response could be
         written; tearing it down here, before the bytes have left, is the bug that made
         the 413 invisible in the first place. So the teardown waits for `finish`, which
         fires once the response has been handed to the socket. */
      if (status === 413) {
        res.setHeader('Connection', 'close');
        res.on('finish', function () { req.destroy(); });
      }
      return fail(res, status, code, MESSAGES[code] || 'Could not read the request body.');
    }
  }

  // ---- dispatch ------------------------------------------------------------
  try {
    await r.handler({
      req: req, res: res, ctx: ctx, body: body, query: query, params: match.params,
      ip: ip, ipHash: auth.hashIp(ip),
      // Only ever true on a public route; a non-public one has already been refused above.
      // GET /api/me is the one that matters: it is public, so it would otherwise answer
      // the honest-looking "authenticated: false" while the truth is that nobody asked.
      authUnavailable: authFailed,
      // The day THIS USER is having, resolved once per request from the timezone on
      // their account. Handlers must use this rather than the server clock: on Railway
      // the container is UTC and a Brisbane account is ten hours ahead of it, so for the
      // first ten hours of their day the server's own date is yesterday's. Put on the
      // context rather than left to each handler because "the handler forgot" is how
      // the other half of this file's guarantees would be lost too.
      today: calc.todayIn(ctx && ctx.timezone),
      json: function (status, payload, headers) { json(res, status, payload, headers); },
      fail: function (status, code, message, extra) { fail(res, status, code, message, extra); }
    });
  } catch (e) {
    if (e instanceof ValidationError) {
      return fail(res, 400, 'invalid_input', e.message, { field: e.field });
    }
    if (e && e.status && e.expose) {
      return fail(res, e.status, e.code || 'error', e.message);
    }
    // Anything unexpected: log the detail server side, return nothing useful to the
    // caller. Health data endpoints must not leak stack traces or SQL text.
    console.error('[api] ' + method + ' ' + urlPath + ' failed:', e && e.stack ? e.stack : e);
    if (!res.headersSent) fail(res, 500, 'server_error', 'Something went wrong on our side.');
  }
}

module.exports = { handle: handle, routes: routes, db: db, startup: startup };
