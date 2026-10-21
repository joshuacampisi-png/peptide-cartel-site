/* =====================================================================
   api/lib/searchConsole.js - pull the REAL organic search queries from Google
   Search Console (what people actually typed to find the store) and expose them
   to the dashboard. Zero dependencies: the service-account JWT is signed with
   node crypto and exchanged for an access token manually.

   Why this exists: Google strips the search query from the organic referrer
   ("not provided"), so the session tracker can only see that a visit came FROM
   google.com, never the term. Search Console is the one place Google hands the
   queries back (aggregated), so this is the only truthful source for them.

   SETUP (operator, one time):
     1. Google Cloud Console -> create (or pick) a project -> enable the
        "Google Search Console API".
     2. Create a Service Account -> create a JSON key -> download it.
     3. In Search Console (the novapeptidesaustralia.com property) ->
        Settings -> Users and permissions -> add the service account's email
        (xxx@yyy.iam.gserviceaccount.com) as a Full or Restricted user.
     4. Set Railway env vars on the store service:
          GSC_SA_KEY     = the full service-account JSON (paste as-is), or base64 of it
          GSC_PROPERTY   = the property, e.g. https://www.novapeptidesaustralia.com/
                           (for a URL-prefix property) OR sc-domain:novapeptidesaustralia.com
                           (for a Domain property). Defaults to the https URL.
   ===================================================================== */
'use strict';

const crypto = require('crypto');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const CACHE_MS = 6 * 60 * 60 * 1000; // 6h; GSC data only updates ~daily anyway

let _cache = { at: 0, data: null };
let _token = { value: null, exp: 0 };

function base64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/* The service-account key, from GSC_SA_KEY (raw JSON or base64 of it). */
function serviceAccount() {
  let raw = (process.env.GSC_SA_KEY || '').trim();
  if (!raw) return null;
  if (raw[0] !== '{') {
    try { raw = Buffer.from(raw, 'base64').toString('utf8').trim(); } catch (e) { return null; }
  }
  try {
    const sa = JSON.parse(raw);
    if (sa.client_email && sa.private_key) return sa;
  } catch (e) {}
  return null;
}

function property() {
  const p = (process.env.GSC_PROPERTY || '').trim();
  return p || 'https://www.novapeptidesaustralia.com/';
}

function isConfigured() { return !!serviceAccount(); }

/* Mint (and cache) an OAuth access token from the service account via a signed
   JWT assertion. Returns the token string or throws. */
async function accessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (_token.value && _token.exp - 60 > now) return _token.value;
  const sa = serviceAccount();
  if (!sa) throw new Error('no_service_account');

  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({
    iss: sa.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  }));
  const signingInput = header + '.' + claims;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  const signature = base64url(signer.sign(sa.private_key));
  const assertion = signingInput + '.' + signature;

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + encodeURIComponent(assertion),
  });
  const j = await res.json().catch(function () { return {}; });
  if (!res.ok || !j.access_token) {
    throw new Error('token_failed: ' + (j.error_description || j.error || res.status));
  }
  _token = { value: j.access_token, exp: now + (Number(j.expires_in) || 3600) };
  return _token.value;
}

/* ISO yyyy-mm-dd, n days ago (UTC). GSC lags ~2 days so we end a couple back. */
function dayISO(daysAgo) {
  const d = new Date(Date.now() - daysAgo * 86400000);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}

/* Fetch the top organic search queries for the property. Returns a normalised
   shape the dashboard can render directly. Cached for CACHE_MS. */
async function topQueries(opts) {
  opts = opts || {};
  const force = !!opts.force;
  if (!force && _cache.data && (Date.now() - _cache.at) < CACHE_MS) return _cache.data;

  if (!isConfigured()) {
    const out = { configured: false, queries: [], property: property() };
    _cache = { at: Date.now(), data: out };
    return out;
  }

  const startDate = dayISO(30);
  const endDate = dayISO(2);
  try {
    const token = await accessToken();
    const site = property();
    const url = 'https://searchconsole.googleapis.com/webmasters/v3/sites/' +
      encodeURIComponent(site) + '/searchAnalytics/query';
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        startDate: startDate,
        endDate: endDate,
        dimensions: ['query'],
        rowLimit: Math.max(1, Math.min(100, Number(opts.limit) || 50)),
        dataState: 'final',
      }),
    });
    const j = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      const msg = (j.error && j.error.message) || ('http_' + res.status);
      const out = { configured: true, error: msg, queries: [], property: site, startDate: startDate, endDate: endDate };
      // Do not cache hard errors for long (maybe the SA was just added).
      _cache = { at: Date.now() - (CACHE_MS - 5 * 60 * 1000), data: out };
      return out;
    }
    const rows = (j.rows || []).map(function (r) {
      return {
        query: (r.keys && r.keys[0]) || '',
        clicks: Math.round(r.clicks || 0),
        impressions: Math.round(r.impressions || 0),
        ctr: r.ctr || 0,                       // 0..1
        position: Math.round((r.position || 0) * 10) / 10,
      };
    }).filter(function (r) { return r.query; });
    // Sort by clicks desc, then impressions desc (API already sorts by clicks).
    rows.sort(function (a, b) { return (b.clicks - a.clicks) || (b.impressions - a.impressions); });
    const totals = rows.reduce(function (t, r) { t.clicks += r.clicks; t.impressions += r.impressions; return t; }, { clicks: 0, impressions: 0 });
    const out = {
      configured: true,
      property: site,
      startDate: startDate,
      endDate: endDate,
      totals: totals,
      queries: rows,
    };
    _cache = { at: Date.now(), data: out };
    return out;
  } catch (e) {
    const out = { configured: true, error: String(e && e.message || e), queries: [], property: property() };
    _cache = { at: Date.now() - (CACHE_MS - 5 * 60 * 1000), data: out };
    return out;
  }
}

module.exports = { isConfigured: isConfigured, topQueries: topQueries, property: property };
