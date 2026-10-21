// Peptide Cartel static server — zero dependencies, Railway-ready.
// Railway sets process.env.PORT; we must listen on it.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

// The tracker API is loaded defensively. The marketing site is 100+ static SEO pages and
// it is the business; a syntax error or a missing environment variable in the tracker
// must not be able to take it down. If the API fails to load, /api returns 503 and every
// other path serves exactly as it did before.
let api = null;
let apiLoadError = null;
try {
  api = require('./api');
  /* Started here rather than on the first request so that the schema is applied, the
     least-privileged role is created, and account isolation is proved against the real
     database while the container is still warming up, instead of during whatever request
     happens to arrive first. It settles into a state rather than throwing, and every /api
     route waits on it, so nothing needs to be handled here. See api/startup.js. */
  api.startup.run();
} catch (e) {
  apiLoadError = e;
  console.error('[server] tracker API failed to load, static site continues:', e && e.stack ? e.stack : e);
}

// Applied to the tracker only. The static site is deliberately left alone: it has inline
// scripts and third-party embeds across a hundred pages, and a blanket policy would break
// them silently. Locking down the app is the part that handles health data.
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  /* Was "'self' data: https:", which allowed an image to be fetched from any host on the
     internet. Nothing used it: the tracker renders no <img> element anywhere, and the only
     url() in app.css is an inline data: SVG for the select arrow. Measured before removing
     it, and it matters because an image is the one thing that can still beacon out under a
     policy this tight. script-src 'self' stops a third-party script being loaded at all,
     but a single <img> pointed at a logging host would have sent the page address and the
     visitor's IP with nothing to stop it, and the privacy policy tells members that cannot
     happen. A permission nothing uses is not free, it is the difference between that
     sentence being true and being nearly true. */
  "img-src 'self' data:",
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'"
].join('; ');

/* Everything under ROOT that is not the website.

   ROOT is the project directory, and the static handler below served all of it: the
   traversal guard stopped a request from climbing ABOVE ROOT and nothing stopped it
   reading anything inside. Measured against a running server before this existed:

     200  /.git/config      200  /.git/HEAD        (source history, reconstructable)
     200  /.env.example     200  /deploy.sh
     200  /package.json     200  /server.js        (server source)
     200  /NOVA_AI_BRAIN.md                        (the assistant's governing rules)
     200  /.data/doses.json                        (see below - the worst one)

   .data is the worst of them. api/db.js:492 defaults the file driver's store to
   `path.join(__dirname,'..','.data')`, which is INSIDE ROOT, and the file driver is what
   runs whenever DATABASE_URL is unset. So a deploy that has simply lost its database URL
   serves every user's dose log, notes and user_id to an unauthenticated stranger with a
   single curl, bypassing sessions, CSRF and row-level security in one step. /api/... did
   not serve only because the API router claims that prefix first, which is an accident of
   ordering rather than a control, so it is named here too.

   A deny-list rather than a public/ allow-list because the website is a hundred-odd
   generated SEO pages that live at the root by design and are referenced by absolute path
   from each other and from Google's index. Moving them is a bigger change with more ways
   to silently 404 a ranking page than this is.

   .well-known is carved out of the dotfile rule: it is a dotfile path by specification and
   is how domain verification and certificate challenges are served. */
const DENY_EXACT = [
  'server.js', 'package.json', 'package-lock.json', 'deploy.sh', 'submit-indexnow.js'
];
/* Only one of these three is carrying weight today, and the other two are written down
   rather than tidied away. Each was removed in turn and the UI suite re-run against a
   restarted server:

     node_modules/   removed  ->  /node_modules/pg/package.json served 200, the suite failed
     api/            removed  ->  /api/db.js still refused, and nothing failed anywhere
     seed-data/      there is no such directory in this repository

   api/ is dead because the API router claims that prefix before the static handler is ever
   reached, which is the accident of ordering the comment above already admits to. It stays,
   because the ordering is the accident and this line is the control: the day a route table
   is reordered or the router is mounted at a different path, this is what is left. It just
   cannot be tested from the outside, and __uitest.js says so where it checks that path.

   seed-data/ guards nothing that exists. Left alone for the same reason, at the cost of one
   dead string: a deny rule deleted for tidiness is how the file it was written for comes
   back. Neither is load-bearing, and neither should be counted as coverage. */
const DENY_PREFIX = ['api/', 'node_modules/', 'seed-data/'];
/* .sh rather than another entry beside deploy.sh, which is what the list did and why this
   changed: adding launch.sh to the repository put a shell script describing the deployment,
   the service names and the variable names at a public URL, and it was served with a 200
   until this line existed. Naming each script individually means the list is only correct
   until the next one is written, and the failure is silent. */
const DENY_EXT = ['.md', '.sql', '.sh'];

function isServerSidePath(urlPath) {
  const rel = urlPath.replace(/^\/+/, '');
  if (!rel) return false;

  // Dotfiles and dot-directories at any depth. Covers .git, .env, .env.example, .data,
  // .DS_Store, .gitignore, .railwayignore, .indexnow-key without naming them.
  const segments = rel.split('/');
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (s.charAt(0) === '.' && s !== '.well-known') return true;
  }

  if (DENY_EXACT.indexOf(rel) !== -1) return true;
  for (let i = 0; i < DENY_PREFIX.length; i++) {
    if (rel.indexOf(DENY_PREFIX[i]) === 0) return true;
  }
  // Build scripts and generators, which sit at the root beside the pages they generate.
  if (/^(build|gen)-[^/]+\.js$/.test(rel)) return true;
  /* Every .json at the root, rather than the three named content files this used to match.
     Those are the sources the pages are generated FROM: the generated page is public, its
     source with the drafts and unpublished entries in it is not. But naming a shape is the
     same mistake as naming a file, one step further out. Measured on the build before this
     line, walking the root and asking the server for each file:

       railway.json           200    builder, start command, restart policy
       new-dosing-tools.json  200    the input gen-dosing-tools.js reads

     Neither is a credential and neither is interesting on its own. The point is that the
     rule was correct until somebody added a fourth file, and nothing anywhere said so.

     Checked before widening it: no page on this site fetches a .json from the root. Every
     .json named anywhere in the site's HTML or JavaScript is either a build script's input
     or a path the server reads off disk. Root only, deliberately, so the tracker's own
     assets under tracker/ are untouched. */
  if (/^[^/]+\.json$/.test(rel)) return true;

  const ext = path.extname(rel).toLowerCase();
  // README and NOVA_AI_BRAIN. The brain file is the assistant's rule set, and handing an
  // attacker the exact wording of the guardrails is a head start on getting round them.
  if (DENY_EXT.indexOf(ext) !== -1) return true;

  return false;
}

function baseHeaders(req, isApp) {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  };
  if (String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https') {
    h['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  if (isApp) {
    h['Content-Security-Policy'] = APP_CSP;
    h['X-Frame-Options'] = 'DENY';
    h['Permissions-Policy'] = 'geolocation=(), microphone=(), camera=(), payment=()';
  }
  return h;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg'
};

/* Extensions that are unambiguously an asset rather than a page, so a request for one that
   is not on disk gets a 404 instead of the HTML fallback. Deliberately NOT derived from the
   MIME table above: that table contains .html, and .html has to keep falling back or a
   pretty URL would start 404ing. Two lists that must differ, so they are written out
   separately rather than one filtered from the other, where a later edit to MIME would
   quietly change routing. */
const ASSET_EXT = /\.(css|js|mjs|map|json|xml|txt|webmanifest|png|jpe?g|gif|webp|avif|svg|ico|bmp|woff2?|ttf|otf|eot|mp4|m4v|mov|webm|ogg|mp3|wav|pdf|zip)$/i;

/* Text files regenerated on every deploy by build-locations.js (sitemap.xml, robots.txt)
   and build-ai.js (llms.txt). They carry no content hash, so the immutable branch below
   would let a browser, proxy, or crawler hold a stale copy for up to a year, e.g. Google
   reading an outdated sitemap. They get the same no-cache treatment as .html instead.
   sitemap[\w-]*\.xml also covers future split sitemaps (sitemap-index.xml, etc). The regex
   is intentionally exact so it never catches the static Search Console verification token
   (a random-hash .txt), which never changes and is fine to immutable-cache. */
const DYNAMIC_TEXT = /^\/(sitemap[\w-]*\.xml|robots\.txt|llms\.txt)$/i;

/* Named and exported rather than inlined into createServer, so the same handler can be
   driven by a host that owns the listening socket itself. Nothing about the request
   handling changes: createServer is handed this function immediately below, so the
   Railway path is byte for byte the behaviour it had before. */
function requestHandler(req, res) {
  try {
    var host = String(req.headers.host || '').toLowerCase().split(':')[0];
    if (host === 'novapeptides.com.au' || host === 'www.novapeptides.com.au') {
      res.writeHead(301, { Location: 'https://peptidecartelaustralia.com' + req.url, 'Cache-Control': 'public, max-age=3600' });
      res.end();
      return;
    }
    // Strip query string, decode, and normalise to prevent path traversal.
    const rawUrl = req.url;
    const queryString = rawUrl.indexOf('?') === -1 ? '' : rawUrl.slice(rawUrl.indexOf('?') + 1);
    let urlPath = decodeURIComponent(rawUrl.split('?')[0]);
    if (urlPath === '/' || urlPath === '') urlPath = '/index.html';

    // ---- tracker API, mounted ahead of the static handler --------------------
    // It has to come first: otherwise a file that happened to be named api/... on disk
    // would shadow an endpoint.
    if (urlPath === '/api' || urlPath.indexOf('/api/') === 0) {
      if (!api) {
        res.writeHead(503, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, baseHeaders(req, true)));
        res.end(JSON.stringify({ error: 'api_unavailable', message: 'The tracker is temporarily unavailable.' }));
        return;
      }
      const query = {};
      new URLSearchParams(queryString).forEach(function (value, key) {
        // First value wins. Duplicate keys are how a validator gets handed an array it
        // was not expecting.
        if (!Object.prototype.hasOwnProperty.call(query, key)) query[key] = value;
      });
      Object.keys(baseHeaders(req, true)).forEach(function (k) { res.setHeader(k, baseHeaders(req, true)[k]); });
      api.handle(req, res, urlPath, query).catch(function (e) {
        console.error('[server] unhandled API rejection:', e && e.stack ? e.stack : e);
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: 'server_error' }));
        }
      });
      return;
    }

    // ---- the tracker app -----------------------------------------------------
    /* The app was built at /user and moved here. The old path is redirected rather than
       dropped because of what the catch-all below does: an unknown path outside the app
       serves the marketing index.html with a 200, so a stale /user link would not 404,
       it would quietly land a signed-in member on the shop homepage with no sign that
       anything went wrong. A 301 also carries the hash, which is the route, so
       /user/#/today arrives at /tracker/#/today rather than at the front door. */
    if (urlPath === '/user' || urlPath.indexOf('/user/') === 0) {
      res.writeHead(301, { Location: '/tracker' + urlPath.slice('/user'.length), 'Cache-Control': 'no-cache' });
      res.end();
      return;
    }

    const isApp = urlPath === '/tracker' || urlPath.indexOf('/tracker/') === 0;
    if (urlPath === '/tracker' || urlPath === '/tracker/') urlPath = '/tracker/index.html';

    // The operator dashboard is a directory; serve its index for the bare path so
    // /dashboard and /dashboard/ work instead of falling through to the homepage.
    if (urlPath === '/dashboard' || urlPath === '/dashboard/') urlPath = '/dashboard/index.html';

    if (isServerSidePath(urlPath)) {
      // 404 rather than 403: a 403 confirms the file is there, which is a free hint to
      // anyone probing. The static handler already 404s unknown paths, so this looks
      // identical to a path that was never on disk.
      res.writeHead(404); res.end('Not found'); return;
    }

    let filePath = path.normalize(path.join(ROOT, urlPath));
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403); res.end('Forbidden'); return;
    }

    fs.stat(filePath, (err, stat) => {
      if (err || stat.isDirectory()) {
        /* A MISSING ASSET MUST 404, NOT FALL BACK TO HTML.

           The fallback below exists for routes: an unknown path is a page request and gets
           index.html so that pretty URLs and the app's own client-side routes work. Applied
           to an asset it is actively harmful. A missing stylesheet came back as the
           marketing homepage with a 200 and Content-Type: text/html, so the browser
           discarded it as CSS and drew the page naked, with no failed request in the
           network tab and nothing in the console to point at. That is the single hardest
           rendering failure to diagnose, because every signal says success.

           Only unambiguous asset extensions are caught. Extensionless paths and .html keep
           the fallback, so no marketing URL changes behaviour. Measured across all 79 pages
           and 73 local asset references before this shipped: exactly one was missing, the
           tracker's favicon, and it is fixed in the same commit. Blast radius zero. */
        if (ASSET_EXT.test(urlPath)) {
          res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-cache' });
          res.end('Not found');
          return;
        }
        // An unknown path under /tracker belongs to the app, not to the marketing site.
        // Serving the marketing index.html there would 200 a broken page.
        filePath = path.join(ROOT, isApp ? 'tracker/index.html' : 'index.html');
        try { stat = fs.statSync(filePath); } catch (e) { res.writeHead(404); res.end('Not found'); return; }
      }
      const ext = path.extname(filePath).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      // Long cache for static assets, short for html. The app's own assets are excluded
      // from the immutable cache because they ship without content hashes and a stale
      // app.js against a changed API is a bug that is very hard to see.
      const cache = (ext === '.html' || DYNAMIC_TEXT.test(urlPath))
        ? 'no-store, no-cache, must-revalidate'
        : (isApp ? 'public, max-age=300' : 'public, max-age=31536000, immutable');
      const extra = baseHeaders(req, isApp);

      // Honour HTTP Range requests (required for video seeking + Safari/iOS playback).
      const total = stat.size;
      const range = req.headers.range;
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (m) {
          let start = m[1] === '' ? null : parseInt(m[1], 10);
          let end = m[2] === '' ? null : parseInt(m[2], 10);
          if (start === null) { start = total - end; end = total - 1; }   // suffix range
          else if (end === null || end >= total) { end = total - 1; }
          if (isNaN(start) || isNaN(end) || start > end || start < 0) {
            res.writeHead(416, { 'Content-Range': 'bytes */' + total });
            res.end(); return;
          }
          res.writeHead(206, Object.assign({
            'Content-Type': type,
            'Content-Range': 'bytes ' + start + '-' + end + '/' + total,
            'Accept-Ranges': 'bytes',
            'Content-Length': (end - start + 1),
            'Cache-Control': cache
          }, extra));
          fs.createReadStream(filePath, { start: start, end: end })
            .on('error', () => { res.writeHead(500); res.end('Server error'); }).pipe(res);
          return;
        }
      }

      res.writeHead(200, Object.assign({
        'Content-Type': type,
        'Cache-Control': cache,
        'Accept-Ranges': 'bytes',
        'Content-Length': total
      }, extra));
      fs.createReadStream(filePath).on('error', () => { res.writeHead(500); res.end('Server error'); }).pipe(res);
    });
  } catch (e) {
    res.writeHead(500); res.end('Server error');
  }
}

const server = http.createServer(requestHandler);

/* Refuse to start rather than serve with account-takeover tokens switched on.

   NOVA_UNSAFE_DEV_TOKENS=1 makes forgot-password return a password reset token in the HTTP
   response body (see devResetTokensEnabled in api/routes/auth.js). That is only tolerable on
   a developer's own machine, and only because they asked for it by name.

   This is a hard exit, not a warning, and it runs before listen so nothing is ever served.
   A warning is the wrong tool: the failure it prevents is silent, unauthenticated and total,
   and a line in a startup log on a hosted platform is read by nobody. Nothing in any deploy
   path sets this variable, so a correct deployment cannot trip over it. Someone had to type
   it, which means an exit here is telling them something they can act on immediately.

   Note the asymmetry with warnAboutProxyConfig below, which only warns. Getting
   TRUSTED_PROXY_HOPS wrong degrades rate limiting. Refusing to boot over it would take the
   79 static marketing pages down with the tracker, which trades a degradation for an outage.
   This variable has no such excuse: it is off unless deliberately set. */
if (String(process.env.NOVA_UNSAFE_DEV_TOKENS || '') === '1' && process.env.NODE_ENV !== 'development') {
  console.error('[server] refusing to start: NOVA_UNSAFE_DEV_TOKENS=1 is set but NODE_ENV is ' +
    (process.env.NODE_ENV ? '"' + process.env.NODE_ENV + '"' : 'unset') + '.');
  console.error('[server] that combination would hand password reset tokens to unauthenticated ' +
    'callers. Unset NOVA_UNSAFE_DEV_TOKENS, or set NODE_ENV=development if this is your own machine.');
  process.exit(1);
}

/* Listen only when this file IS the program.

   Railway starts it with `node server.js` (railway.json deploy.startCommand, and the start
   script in package.json say so), so require.main is this module and the socket is opened
   exactly as before. A host that imports the file instead owns the socket itself and must
   not have a second listener fighting for the port.

   This is the one line in the change that could take the marketing site down if it were
   wrong, so it is stated rather than assumed: if require.main were ever not this module
   under Railway, nothing would listen and all 77 pages would go dark. __boottest.js starts
   the real server and waits for the port, which is what proves it. */
if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log('Peptide Cartel site running on port ' + PORT);
    if (api) {
      console.log('[server] tracker API mounted at /api (' + api.routes.length + ' routes), app at /tracker');
      warnAboutProxyConfig();
    } else {
      console.error('[server] tracker API NOT mounted: ' + (apiLoadError && apiLoadError.message));
    }
  });
}

// The request handler, for a host that provides its own server. Everything above is
// unchanged for the `node server.js` path.
module.exports = requestHandler;
module.exports.requestHandler = requestHandler;

/* Rate limiting buckets by client address, and behind a reverse proxy the socket
   address is the proxy for everyone. Getting TRUSTED_PROXY_HOPS wrong fails in one
   of two directions and neither announces itself, so say so at boot rather than
   letting it be discovered in an incident:
     too low  -> every user shares one bucket, so ordinary traffic trips the limiter
     too high -> a forged header entry is believed, so the limiter can be bypassed
   The default of 0 is the safe one. It just needs raising to 1 on Railway. */
function warnAboutProxyConfig() {
  const hops = parseInt(process.env.TRUSTED_PROXY_HOPS, 10);
  const configured = isFinite(hops) && hops > 0;
  const behindProxy = !!(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID);
  if (behindProxy && !configured) {
    console.warn('[server] TRUSTED_PROXY_HOPS is not set but this looks like a proxied deploy. ' +
      'Rate limits will bucket every visitor together under the proxy address. Set TRUSTED_PROXY_HOPS=1.');
  } else if (configured) {
    console.log('[server] trusting the last ' + hops + ' x-forwarded-for entr' +
      (hops === 1 ? 'y' : 'ies') + ' for client address');
  }
}
