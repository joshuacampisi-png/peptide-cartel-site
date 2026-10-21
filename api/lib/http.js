// Small HTTP helpers for the zero-dependency API layer.
'use strict';

const querystring = require('querystring');
const MAX_BODY_BYTES = 256 * 1024; // generous for a JSON tracker, small enough to be safe

// Parse an application/x-www-form-urlencoded body into a plain object. Used for
// the review form, which submits NATIVELY (no JS) for maximum reliability, so its
// body is form-encoded rather than JSON. The caller may pass a larger `maxBytes`
// than the default JSON limit because a review can carry a base64 photo (the photo
// pipeline accepts up to 5MB decoded, which is ~7MB once base64 + url-encoded), and
// capping that at 256KB is exactly what made a real customer's photo submit 413 and
// show a broken page. So the review route passes a photo-sized ceiling here.
function readFormBody(req, maxBytes) {
  const cap = maxBytes || MAX_BODY_BYTES;
  return new Promise(function (resolve, reject) {
    let size = 0; const chunks = [];
    req.on('data', function (c) {
      size += c.length;
      if (size > cap) { req.pause(); const e = new Error('payload_too_large'); e.status = 413; return reject(e); }
      chunks.push(c);
    });
    req.on('end', function () {
      try { resolve(querystring.parse(Buffer.concat(chunks).toString('utf8')) || {}); }
      catch (e) { resolve({}); }
    });
    req.on('error', function () { const e = new Error('request_aborted'); e.status = 400; reject(e); });
  });
}

function json(res, status, payload, extraHeaders) {
  const body = JSON.stringify(payload === undefined ? null : payload);
  const headers = Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    // API responses carry personal health data. They must never be cached anywhere.
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    'Pragma': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  }, extraHeaders || {});
  res.writeHead(status, headers);
  res.end(body);
}

// Client-facing errors are deliberately terse. Detail goes to the server log, not to the
// wire, so an attacker cannot use error text to map the system.
function fail(res, status, code, message, extra) {
  json(res, status, Object.assign({ error: code, message: message || code }, extra || {}));
}

function readJsonBody(req) {
  return new Promise(function (resolve, reject) {
    const ct = String(req.headers['content-type'] || '');
    if (ct && ct.indexOf('application/json') === -1) {
      const e = new Error('unsupported_media_type'); e.status = 415; return reject(e);
    }
    let size = 0;
    const chunks = [];
    req.on('data', function (c) {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        /* Paused, not destroyed. `req.destroy()` here tore the socket down before the
           caller had a chance to write the 413, so the limit was enforced but never
           communicated: measured on this build, a 400KB body produced `fetch failed /
           read ECONNRESET` on the client and no status at all. A limit the caller
           cannot see is indistinguishable from the server being broken, and the client
           has no way to know that sending less would work.

           Pausing stops us buying any more of the body while leaving the response side
           of the socket alive. The caller writes the 413 with `Connection: close` and
           tears the request down once that response has actually flushed. */
        req.pause();
        const e = new Error('payload_too_large'); e.status = 413;
        return reject(e);
      }
      chunks.push(c);
    });
    req.on('end', function () {
      if (!chunks.length) return resolve({});
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch (err) {
        const e = new Error('invalid_json'); e.status = 400; return reject(e);
      }
      /* A body of `null`, `5`, `"hello"` or `true` is valid JSON and is not a request
         this API has any way to serve. Every route reads named fields off the body, so
         a scalar reached handler code as `c.body` and died on the first property access.
         Measured before this: all four returned 500 server_error, which says the server
         has a fault when the truth is that the request does not make sense. A 500 also
         gets logged and alerted on as though something needed fixing here.

         Arrays are refused for the same reason and one more: `[]` used to reach a route
         and come back 400 nothing_to_save, an answer about the CONTENT of a body whose
         SHAPE was already wrong, which sends anyone debugging it looking in the wrong
         place. No endpoint in this API takes a top-level array. */
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        const e = new Error('invalid_body'); e.status = 400; return reject(e);
      }
      resolve(parsed);
    });
    req.on('error', function () {
      const e = new Error('request_aborted'); e.status = 400; reject(e);
    });
  });
}

// ---- Rate limiting ----------------------------------------------------------
// In-memory fixed-window counters. Adequate for a single Railway instance, which is
// what this deploys to. If the service is ever scaled to more than one replica this
// must move to a shared store, otherwise the effective limit multiplies by replica
// count. That is a real limitation and it is written down rather than assumed away.
const buckets = new Map();

function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const slot = Math.floor(now / windowMs);
  const id = key + '|' + slot;
  const hit = (buckets.get(id) || 0) + 1;
  buckets.set(id, hit);
  // Opportunistic sweep so the map cannot grow without bound.
  if (buckets.size > 5000) {
    for (const k of buckets.keys()) {
      const parts = k.split('|');
      if (Number(parts[parts.length - 1]) < slot) buckets.delete(k);
    }
  }
  return {
    ok: hit <= limit,
    remaining: Math.max(0, limit - hit),
    retryAfterSec: Math.ceil(((slot + 1) * windowMs - now) / 1000)
  };
}

// ---- Client address ---------------------------------------------------------
// x-forwarded-for is a list the client starts and every proxy appends to, so the
// LEFTMOST entry is whatever the caller typed and the RIGHTMOST is what the proxy
// nearest us actually saw. Reading the leftmost entry hands the rate limiter's
// bucket key to the attacker: rotating the header gives a fresh bucket per request
// and the login limiter stops existing. Measured before this was changed, 40 wrong
// passwords with a rotating header all reached the password check, while 40 on a
// fixed key were all refused.
//
// So we count hops in from the RIGHT. TRUSTED_PROXY_HOPS is the number of proxies
// between the internet and this process: each one appends exactly one entry, and
// only those entries are ours to believe. Anything further left was written by
// someone we do not trust.
//
// The default is 0, meaning ignore the header entirely and use the socket address.
// That is the only safe default: a wrong non-zero value trusts a forged entry.
// Railway (and any single reverse proxy) needs TRUSTED_PROXY_HOPS=1; the boot check
// in server.js shouts if that is missing in production, because leaving it at 0
// behind a proxy puts every user in one shared bucket instead.
const TRUSTED_PROXY_HOPS = (function () {
  const raw = parseInt(process.env.TRUSTED_PROXY_HOPS, 10);
  return isFinite(raw) && raw > 0 ? raw : 0;
})();

// Accepts IPv4, IPv6 and IPv4-mapped IPv6. Deliberately strict: an entry that is not
// an address is not something a proxy wrote, so it does not get to be a bucket key.
const IP_RX = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{2,45})$/i;

/* Set the first time a request arrives carrying x-forwarded-for while the hop count is 0.
   That combination means this process IS behind a proxy and does not know it, so every
   visitor is sharing one rate limit bucket under the proxy's address.

   WHY IT IS DETECTED HERE RATHER THAN AT BOOT. server.js already warns about this, but it
   decides "am I behind a proxy" by looking for RAILWAY_ENVIRONMENT. That was true of the
   only deployment target at the time and is not true of the next one: the same code now
   also runs on Vercel, where no Railway variable exists, the default vercel.json sets no
   hop count, and the boot warning therefore stays silent about a real collapse. Measured on
   the deployed preview before this was added.

   A list of vendor environment variables is a list that is wrong the day someone deploys
   somewhere new. The arriving header is the evidence itself, and it cannot go stale. */
let sawForwardedForWithoutHops = false;
function proxyMisconfigured() { return sawForwardedForWithoutHops; }

function clientIp(req) {
  const socketIp = (req.socket && req.socket.remoteAddress) || 'unknown';
  if (TRUSTED_PROXY_HOPS === 0) {
    // Once, not per request. This is a configuration fault, and a line repeated on every
    // request is a line that buries the rest of the log rather than one that gets read.
    if (!sawForwardedForWithoutHops && req.headers['x-forwarded-for']) {
      sawForwardedForWithoutHops = true;
      console.warn('[server] a request arrived with x-forwarded-for but TRUSTED_PROXY_HOPS is 0, '
        + 'so this process is behind a proxy it does not know about. Every visitor is being '
        + 'rate limited under the proxy address as one shared bucket, which means ordinary '
        + 'traffic can lock real people out. Set TRUSTED_PROXY_HOPS to the number of proxies '
        + 'in front of this service (1 for Railway, Vercel or a single reverse proxy).');
    }
    return socketIp;
  }

  const parts = String(req.headers['x-forwarded-for'] || '')
    .split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  // The entry the outermost trusted proxy appended. If the list is shorter than the
  // configured hop count the request did not come through those proxies, so there is
  // no trustworthy entry in it and the socket address is the honest answer.
  const idx = parts.length - TRUSTED_PROXY_HOPS;
  if (idx < 0 || idx >= parts.length) return socketIp;

  const candidate = parts[idx];
  return candidate.length < 46 && IP_RX.test(candidate) ? candidate : socketIp;
}

module.exports = {
  json, fail, readJsonBody, readFormBody, rateLimit, clientIp, proxyMisconfigured, MAX_BODY_BYTES
};
