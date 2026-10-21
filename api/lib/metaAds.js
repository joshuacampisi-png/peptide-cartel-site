/* =====================================================================
   api/lib/metaAds.js: read-only Meta Marketing API client for the dashboard.

   Reports ad SPEND, impressions, reach, clicks, CTR, landing page views and
   purchases for one ad account, on the same Brisbane day buckets the
   storefront analytics use (api/lib/analytics.js) so the two panels line up.

   Configuration (Railway env, never in the dashboard page):
     NOVA_META_TOKEN        System User access token with ads_read.
     NOVA_META_AD_ACCOUNT   act_<id> (the act_ prefix is optional).
     NOVA_META_PIXEL_ID     optional, only reported for reference.
     NOVA_META_API_VERSION  optional, defaults to v21.0.

   HARD RULE (the Valar banner lesson): a dead token, a missing token and a
   permission error are NEVER reported as zero spend. Every reply carries an
   explicit status of 'ok', 'not_configured' or 'error', and the dashboard
   shows spend as UNKNOWN, not as $0, unless status is 'ok'.
   ===================================================================== */
'use strict';

const BRISBANE_OFFSET_MS = 10 * 60 * 60 * 1000; // AEST, no daylight saving
const CACHE_TTL_MS = 5 * 60 * 1000;             // live data on demand, 5 min TTL
const GRAPH_TIMEOUT_MS = 12000;

function brisbaneDay(ms) { return new Date(ms + BRISBANE_OFFSET_MS).toISOString().slice(0, 10); }

function config() {
  const token = (process.env.NOVA_META_TOKEN || '').trim();
  let account = (process.env.NOVA_META_AD_ACCOUNT || '').trim();
  if (account && !/^act_/.test(account)) account = 'act_' + account;
  return {
    token: token,
    accountId: account,
    pixelId: (process.env.NOVA_META_PIXEL_ID || '').trim(),
    version: (process.env.NOVA_META_API_VERSION || 'v21.0').trim(),
    configured: !!(token && account),
  };
}

/* ---- Graph fetch ---- */
async function graph(cfg, path, params) {
  const qs = new URLSearchParams(Object.assign({ access_token: cfg.token }, params || {}));
  const url = 'https://graph.facebook.com/' + cfg.version + '/' + path + '?' + qs.toString();
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, GRAPH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    const json = await res.json().catch(function () { return null; });
    if (!json) throw new Error('Meta returned a non-JSON response (HTTP ' + res.status + ').');
    if (json.error) {
      const e = new Error(json.error.message || 'Meta API error');
      e.metaCode = json.error.code;
      e.metaSubcode = json.error.error_subcode;
      e.metaType = json.error.type;
      throw e;
    }
    return json;
  } catch (err) {
    if (err.name === 'AbortError') { const e = new Error('Meta API timed out after ' + GRAPH_TIMEOUT_MS + 'ms.'); e.metaCode = 'timeout'; throw e; }
    throw err;
  } finally { clearTimeout(timer); }
}

/* ---- action helpers ---------------------------------------------------
   Meta returns conversions in an `actions` array keyed by action_type. The
   pixel-backed names differ from the generic ones, so each metric checks a
   list of aliases and takes the first that is present. */
const ACTION_KEYS = {
  landingPageViews: ['landing_page_view'],
  linkClicks: ['link_click'],
  addToCart: ['offsite_conversion.fb_pixel_add_to_cart', 'add_to_cart', 'omni_add_to_cart'],
  checkouts: ['offsite_conversion.fb_pixel_initiate_checkout', 'initiate_checkout', 'omni_initiated_checkout'],
  leads: ['offsite_conversion.fb_pixel_lead', 'lead', 'onsite_conversion.lead_grouped'],
  purchases: ['offsite_conversion.fb_pixel_purchase', 'purchase', 'omni_purchase'],
};

function pick(arr, keys) {
  if (!Array.isArray(arr)) return 0;
  for (const k of keys) {
    const hit = arr.find(function (a) { return a.action_type === k; });
    if (hit) return Number(hit.value) || 0;
  }
  return 0;
}

function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }

/* Normalise one insights row into the shape the dashboard renders. */
function shape(row) {
  const spend = num(row.spend);
  const impressions = num(row.impressions);
  const clicks = num(row.clicks);
  const actions = row.actions || [];
  const lpv = pick(actions, ACTION_KEYS.landingPageViews);
  const linkClicks = num(row.inline_link_clicks) || pick(actions, ACTION_KEYS.linkClicks);
  const purchases = pick(actions, ACTION_KEYS.purchases);
  const revenue = pick(row.action_values || [], ACTION_KEYS.purchases);
  return {
    spend: spend,
    impressions: impressions,
    reach: num(row.reach),
    frequency: num(row.frequency),
    clicks: clicks,
    linkClicks: linkClicks,
    ctr: num(row.ctr),                              // all clicks, percent
    linkCtr: num(row.inline_link_click_ctr),        // link clicks, percent
    cpc: num(row.cpc),
    cpm: num(row.cpm),
    landingPageViews: lpv,
    /* Share of link clicks that actually loaded the page. Below ~70 percent
       usually means a slow page or a broken destination, not a bad audience. */
    lpvRate: linkClicks ? (lpv / linkClicks) * 100 : 0,
    costPerLandingPageView: lpv ? spend / lpv : 0,
    addToCart: pick(actions, ACTION_KEYS.addToCart),
    checkouts: pick(actions, ACTION_KEYS.checkouts),
    leads: pick(actions, ACTION_KEYS.leads),
    purchases: purchases,
    revenue: revenue,
    roas: spend ? revenue / spend : 0,
    costPerPurchase: purchases ? spend / purchases : 0,
    /* True when Meta reported no pixel-backed signal at all for this row. A
       zero here means "nothing is measuring", not "the ads sold nothing", so
       the dashboard prints n/a rather than 0.00x. */
    noPixelSignal: !(lpv || purchases || pick(actions, ACTION_KEYS.addToCart) || pick(actions, ACTION_KEYS.checkouts) || pick(actions, ACTION_KEYS.leads)),
  };
}

const INSIGHT_FIELDS = [
  'spend', 'impressions', 'reach', 'frequency', 'clicks', 'inline_link_clicks',
  'ctr', 'inline_link_click_ctr', 'cpc', 'cpm', 'actions', 'action_values',
].join(',');

/* Ranges mirror api/lib/analytics.js exactly, on Brisbane days. */
function timeRange(rangeKey, now) {
  const today = brisbaneDay(now);
  const back = function (d) { return brisbaneDay(now - d * 86400000); };
  if (rangeKey === 'today') return { since: today, until: today };
  if (rangeKey === 'yesterday') return { since: back(1), until: back(1) };
  if (rangeKey === 'd7') return { since: back(6), until: today };
  return { since: back(29), until: today };
}

const RANGE_KEYS = ['today', 'yesterday', 'd7', 'd30'];

async function fetchRange(cfg, rangeKey, now) {
  const tr = JSON.stringify(timeRange(rangeKey, now));
  const [acct, camp, adsRes] = await Promise.all([
    graph(cfg, cfg.accountId + '/insights', { fields: INSIGHT_FIELDS, time_range: tr, level: 'account' }),
    graph(cfg, cfg.accountId + '/insights', { fields: 'campaign_id,campaign_name,' + INSIGHT_FIELDS, time_range: tr, level: 'campaign', limit: '50' }),
    // Per-ad breakdown (name + clicks per ad). Wrapped so a failure here never
    // takes down the account/campaign numbers people rely on.
    graph(cfg, cfg.accountId + '/insights', { fields: 'ad_id,ad_name,campaign_name,' + INSIGHT_FIELDS, time_range: tr, level: 'ad', limit: '200' }).catch(function () { return { data: [] }; }),
  ]);
  const row = (acct.data && acct.data[0]) || {};
  const totals = shape(row);
  const campaigns = (camp.data || []).map(function (c) {
    return Object.assign({ id: c.campaign_id, name: c.campaign_name }, shape(c));
  }).sort(function (a, b) { return b.spend - a.spend; });
  const ads = (adsRes.data || []).map(function (a) {
    return Object.assign({ id: a.ad_id, name: a.ad_name, campaign: a.campaign_name }, shape(a));
  }).sort(function (a, b) { return b.linkClicks - a.linkClicks || b.spend - a.spend; });
  return { totals: totals, campaigns: campaigns, ads: ads, since: timeRange(rangeKey, now).since, until: timeRange(rangeKey, now).until };
}

/* ---- cache ---- */
let _cache = null; // { at, payload }

function describeError(err) {
  const code = err.metaCode;
  const sub = err.metaSubcode;
  let hint = '';
  if (code === 190 && (sub === 459 || sub === 463 || sub === 467)) {
    hint = 'The access token is dead. It belongs to a Facebook profile that is checkpointed, logged out or disabled. Replace it with a System User token from the business portfolio that owns this ad account.';
  } else if (code === 190) {
    hint = 'The access token is invalid or expired. Generate a new System User token with ads_read.';
  } else if (code === 200 || code === 10) {
    hint = 'The token is valid but has no ads_read access to this ad account. Assign the ad account to the System User with at least Analyst access.';
  } else if (code === 100) {
    hint = 'Meta rejected the request. Check that NOVA_META_AD_ACCOUNT is the right act_ id.';
  } else if (code === 17 || code === 613) {
    hint = 'Meta rate limited this token. The dashboard will retry on the next refresh.';
  } else if (code === 'timeout') {
    hint = 'Meta did not respond in time. The dashboard will retry on the next refresh.';
  }
  return { code: code == null ? null : code, subcode: sub == null ? null : sub, message: err.message || 'Meta API error', hint: hint };
}

async function report(opts) {
  const now = (opts && opts.now) || Date.now();
  const force = !!(opts && opts.force);
  if (!force && _cache && (now - _cache.at) < CACHE_TTL_MS) {
    return Object.assign({}, _cache.payload, { cached: true, cacheAgeSec: Math.round((now - _cache.at) / 1000) });
  }
  const cfg = config();
  const base = {
    dataFetchedAt: new Date(now).toISOString(),
    timezone: 'Australia/Brisbane',
    cached: false,
    cacheAgeSec: 0,
    accountId: cfg.accountId || null,
    pixelId: cfg.pixelId || null,
  };
  if (!cfg.configured) {
    return Object.assign(base, {
      status: 'not_configured',
      missing: [!cfg.token && 'NOVA_META_TOKEN', !cfg.accountId && 'NOVA_META_AD_ACCOUNT'].filter(Boolean),
      error: null, account: null, ranges: null,
    });
  }
  try {
    const account = await graph(cfg, cfg.accountId, { fields: 'id,name,account_status,currency,timezone_name,amount_spent,balance' });
    const rows = await Promise.all(RANGE_KEYS.map(function (k) { return fetchRange(cfg, k, now); }));
    const out = {};
    RANGE_KEYS.forEach(function (k, i) { out[k] = rows[i]; });
    const payload = Object.assign(base, {
      status: 'ok',
      error: null,
      account: {
        id: account.id,
        name: account.name,
        currency: account.currency,
        timezone: account.timezone_name,
        /* 1 active, 2 disabled, 3 unsettled, 7 pending review, 9 grace, 101 closed */
        statusCode: account.account_status,
        statusLabel: ACCOUNT_STATUS[account.account_status] || ('status ' + account.account_status),
        lifetimeSpend: num(account.amount_spent) / 100,
      },
      ranges: out,
    });
    _cache = { at: now, payload: payload };
    return payload;
  } catch (err) {
    /* Do not cache failures: a wrong token must clear the moment it is fixed. */
    return Object.assign(base, { status: 'error', error: describeError(err), account: null, ranges: null });
  }
}

const ACCOUNT_STATUS = {
  1: 'Active', 2: 'Disabled', 3: 'Unsettled', 7: 'Pending review',
  8: 'Pending closure', 9: 'In grace period', 100: 'Pending closure', 101: 'Closed', 201: 'Any active', 202: 'Any closed',
};

module.exports = {
  config: config,
  report: report,
  brisbaneDay: brisbaneDay,
  _shape: shape,
  _timeRange: timeRange,
  _describeError: describeError,
};
