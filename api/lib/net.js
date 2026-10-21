// Outbound HTTP for the research and AI layers.
//
// Written against the https module rather than global fetch so the deploy target's Node
// version stops mattering, and so the three things that actually bite an outbound call in
// production are handled explicitly rather than by default:
//
//   1. A HARD TIMEOUT. A hung upstream must not hold a request socket open indefinitely.
//   2. A RESPONSE SIZE CAP. Retrieved text is fed to a language model. An unbounded body
//      is both a memory problem and a prompt-injection surface.
//   3. NO REDIRECT TO A DIFFERENT HOST. Every upstream here is a fixed, known API. A
//      redirect that changes host is treated as a failure, not followed, because that is
//      how an SSRF ends up pointed at a metadata endpoint.
'use strict';

const https = require('https');
const { URL } = require('url');

const DEFAULT_TIMEOUT = 12000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

// Only these hosts may be called. An allow-list rather than a block-list, because the
// research layer never has a legitimate reason to reach an arbitrary URL.
const ALLOWED_HOSTS = new Set([
  'eutils.ncbi.nlm.nih.gov',
  'clinicaltrials.gov',
  'oauth.reddit.com',
  'www.reddit.com',
  'api.anthropic.com'
]);

class UpstreamError extends Error {
  constructor(message, detail) {
    super(message);
    this.name = 'UpstreamError';
    this.detail = detail || null;
  }
}

function request(rawUrl, options) {
  const o = options || {};
  const url = new URL(rawUrl);

  if (url.protocol !== 'https:') {
    return Promise.reject(new UpstreamError('refused_protocol', url.protocol));
  }
  if (!ALLOWED_HOSTS.has(url.hostname)) {
    return Promise.reject(new UpstreamError('refused_host', url.hostname));
  }

  const maxBytes = o.maxBytes || DEFAULT_MAX_BYTES;
  const timeout = o.timeout || DEFAULT_TIMEOUT;
  const body = o.body === undefined ? null : (typeof o.body === 'string' ? o.body : JSON.stringify(o.body));

  const headers = Object.assign({
    // NCBI asks for an identifying agent and will throttle anonymous traffic harder
    // without one. This is a real contact route, not a spoofed browser string.
    'User-Agent': 'NovaPeptidesTracker/1.0 (+https://www.novapeptidesaustralia.com)',
    'Accept': 'application/json'
  }, o.headers || {});
  if (body !== null) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }

  return new Promise(function (resolve, reject) {
    const req = https.request({
      hostname: url.hostname,
      port: 443,
      path: url.pathname + url.search,
      method: o.method || 'GET',
      headers: headers,
      timeout: timeout
    }, function (res) {
      // Redirects are surfaced, never followed. Every endpoint used here is stable and
      // should not be redirecting; if one starts, that is worth seeing in the logs.
      if (res.statusCode >= 300 && res.statusCode < 400) {
        res.resume();
        return reject(new UpstreamError('redirect_refused', String(res.statusCode) + ' -> ' + (res.headers.location || '')));
      }

      const chunks = [];
      let size = 0;
      let aborted = false;

      res.on('data', function (chunk) {
        size += chunk.length;
        if (size > maxBytes) {
          aborted = true;
          req.destroy();
          reject(new UpstreamError('response_too_large', String(size)));
          return;
        }
        chunks.push(chunk);
      });

      res.on('end', function () {
        if (aborted) return;
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, text: text });
      });

      res.on('error', function (e) { if (!aborted) reject(new UpstreamError('response_stream_error', e.message)); });
    });

    req.on('timeout', function () {
      req.destroy();
      reject(new UpstreamError('timeout', String(timeout) + 'ms'));
    });
    req.on('error', function (e) { reject(new UpstreamError('request_failed', e.message)); });

    if (body !== null) req.write(body);
    req.end();
  });
}

async function getJson(url, options) {
  const res = await request(url, options);
  if (res.status < 200 || res.status >= 300) {
    throw new UpstreamError('http_' + res.status, res.text.slice(0, 400));
  }
  try {
    return JSON.parse(res.text);
  } catch (e) {
    throw new UpstreamError('bad_json', res.text.slice(0, 200));
  }
}

async function postJson(url, body, options) {
  return getJson(url, Object.assign({}, options, { method: 'POST', body: body }));
}

async function getText(url, options) {
  const res = await request(url, options);
  if (res.status < 200 || res.status >= 300) {
    throw new UpstreamError('http_' + res.status, res.text.slice(0, 400));
  }
  return res.text;
}

module.exports = { request, getJson, postJson, getText, UpstreamError, ALLOWED_HOSTS };
