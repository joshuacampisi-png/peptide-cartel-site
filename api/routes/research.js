// Live research retrieval: PubMed, ClinicalTrials.gov and Reddit.
//
// THE RULE THIS FILE EXISTS TO ENFORCE: nothing in here invents anything.
//
// Every record returned carries a real identifier (a PMID, an NCT number, a Reddit
// permalink) that a reader can open and check. If an upstream is unavailable, the
// response says the upstream is unavailable. If Reddit credentials are not configured,
// the response says Reddit is not configured. Under no circumstance does a source list
// get padded with a plausible-looking study, a fabricated quote or an invented username,
// because a fabricated citation in a health context is worse than no citation at all.
//
// The three upstreams are not equal and are not presented as equal:
//   pubmed  — published literature. Study type is read from the record's own
//             PublicationType tags, never inferred from the title.
//   trials  — registered trials. A registration is a statement of intent, not a result,
//             and completed status is not the same as published findings.
//   reddit  — anecdote. Labelled `anecdote`, never counted as evidence, and carried only
//             so a user can see what people are saying and weigh it as exactly that.
'use strict';

const db = require('../db');
const v = require('../lib/validate');
const net = require('../lib/net');
const guard = require('../lib/guard');
const catalogue = require('../lib/catalogue');

const NCBI = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const CTGOV = 'https://clinicaltrials.gov/api/v2/studies';

// -------------------------------------------------------------------- cache
// NCBI throttles anonymous callers hard (three requests a second, and it means it).
// A short in-process cache keeps repeated identical searches off the wire. It is
// per-instance and deliberately small; this is politeness, not a data store.
const cache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 300;

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) { cache.delete(key); return null; }
  return hit.value;
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), value: value });
}

// ------------------------------------------------------------------ helpers

// Strips control and bidirectional characters for safe display. This is NOT the
// injection defence; that lives in guard.sanitiseRetrieved and is applied when text is
// handed to the model. Doing the full neutralisation here would mangle legitimate
// abstracts, so display gets the light pass and the model gets the strict one.
function clean(text) {
  return String(text == null ? '' : text).replace(guard.INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'" };

function decodeEntities(s) {
  return String(s || '')
    .replace(/&(amp|lt|gt|quot|apos|#39);/g, function (m) { return ENTITIES[m]; })
    .replace(/&#(\d+);/g, function (_, d) {
      const n = Number(d);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    });
}

function stripTags(s) { return String(s || '').replace(/<[^>]*>/g, ' '); }

function truncate(s, max) {
  const t = String(s || '');
  return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + '…' : t;
}

// ------------------------------------------------------------------- pubmed

// PubMed's efetch returns XML. Rather than take a dependency on an XML parser for four
// fields, records are split on the article boundary and read with narrow expressions.
// This is a documented trade-off: PubMed's XML is machine generated and structurally
// stable, and every extraction below degrades to null rather than to a wrong value.
function extractAll(xml, tag) {
  const out = [];
  const rx = new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)</' + tag + '>', 'g');
  let m;
  while ((m = rx.exec(xml)) !== null) out.push(m[1]);
  return out;
}

function extractOne(xml, tag) {
  const all = extractAll(xml, tag);
  return all.length ? all[0] : null;
}

// Study-type labels, in descending order of the weight the literature gives them.
// The label is read from the record's own PublicationType tags. Nothing is inferred.
const TYPE_RANK = [
  { match: /systematic review/i, label: 'Systematic review', tier: 'synthesis' },
  { match: /meta-analysis/i, label: 'Meta-analysis', tier: 'synthesis' },
  { match: /randomized controlled trial/i, label: 'Randomised controlled trial', tier: 'rct' },
  { match: /^clinical trial, phase iii/i, label: 'Phase III trial', tier: 'trial' },
  { match: /^clinical trial/i, label: 'Clinical trial', tier: 'trial' },
  { match: /observational study|cohort stud/i, label: 'Observational study', tier: 'observational' },
  { match: /case reports?/i, label: 'Case report', tier: 'case' },
  { match: /review/i, label: 'Review', tier: 'review' }
];

function classify(publicationTypes) {
  for (const rule of TYPE_RANK) {
    if (publicationTypes.some(function (t) { return rule.match.test(t); })) {
      return { studyType: rule.label, tier: rule.tier };
    }
  }
  return { studyType: publicationTypes[0] || null, tier: 'other' };
}

function parsePubmedArticle(block) {
  const pmid = (block.match(/<PMID\b[^>]*>(\d+)<\/PMID>/) || [])[1];
  if (!pmid) return null;

  const title = clean(decodeEntities(stripTags(extractOne(block, 'ArticleTitle') || '')));

  // Structured abstracts arrive as several labelled AbstractText nodes. Labels are kept
  // because "Results:" and "Conclusions:" carry different weight and flattening them
  // loses that distinction.
  const rx = /<AbstractText\b([^>]*)>([\s\S]*?)<\/AbstractText>/g;
  const parts = [];
  let m;
  while ((m = rx.exec(block)) !== null) {
    const label = (m[1].match(/Label="([^"]+)"/) || [])[1];
    const text = clean(decodeEntities(stripTags(m[2])));
    if (text) parts.push(label ? label + ': ' + text : text);
  }
  const abstract = parts.join(' ');

  const journal = clean(decodeEntities(stripTags(extractOne(block, 'Title') || extractOne(block, 'ISOAbbreviation') || '')));
  const year = (block.match(/<PubDate>[\s\S]*?<Year>(\d{4})<\/Year>/) || block.match(/<Year>(\d{4})<\/Year>/) || [])[1];

  const authorBlocks = extractAll(block, 'Author').slice(0, 3);
  const authors = authorBlocks.map(function (a) {
    const last = clean(stripTags(extractOne(a, 'LastName') || ''));
    const initials = clean(stripTags(extractOne(a, 'Initials') || ''));
    return last ? (last + (initials ? ' ' + initials : '')) : null;
  }).filter(Boolean);

  const pubTypes = extractAll(block, 'PublicationType').map(function (t) { return clean(stripTags(t)); }).filter(Boolean);
  const kind = classify(pubTypes);

  // Species matters enormously and almost every peptide question hits it. If the record
  // is tagged as animal work and not as human work, that is stated up front rather than
  // left for the reader to notice in the methods section.
  const isAnimal = /<MeshHeading>[\s\S]*?<DescriptorName[^>]*>Animals<\/DescriptorName>/.test(block) ||
    /<PublicationType[^>]*>Animal Experimentation<\/PublicationType>/.test(block);
  const isHuman = /<DescriptorName[^>]*>Humans<\/DescriptorName>/.test(block);

  /* The article's own DOI. Without it there is no such thing as a DOI this system
     recognises, so the citation checker flagged EVERY doi in an answer as fabricated,
     including one copied correctly off a paper we ourselves retrieved.

     It has to come from ELocationID, and the reason is the whole difficulty here. efetch
     returns the paper's full reference list inside the same record, and every reference
     carries its own <ArticleId IdType="doi">. One record here holds forty-odd of them.
     Harvesting those would load the known-identifier set with DOIs this paper merely
     cites, and the checker would then wave through a "citation" to any of forty papers
     that were never retrieved and whose abstracts nobody has seen. That is a worse
     failure than the one being fixed. ELocationID appears on the article and nowhere
     else.

     Older records predate ELocationID, so there is a fallback to the ArticleIdList in
     PubmedData, bounded by the start of the reference list. Bounded, not first-match:
     the ordering is a property of the current serialisation, not a guarantee. */
  const beforeRefs = block.split('<ReferenceList>')[0];
  const doi = clean(
    (beforeRefs.match(/<ELocationID[^>]*EIdType="doi"[^>]*>([^<]+)<\/ELocationID>/i) || [])[1] ||
    (beforeRefs.match(/<ArticleId[^>]*IdType="doi"[^>]*>([^<]+)<\/ArticleId>/i) || [])[1] || ''
  ) || null;

  return {
    id: 'pmid:' + pmid,
    source: 'PubMed',
    sourceKind: 'literature',
    title: title || '(no title recorded)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/' + pmid + '/',
    identifier: 'PMID ' + pmid,
    doi: doi,
    year: year ? Number(year) : null,
    venue: journal || null,
    authors: authors,
    authorsTruncated: authorBlocks.length >= 3,
    studyType: kind.studyType,
    evidenceTier: kind.tier,
    subjects: isHuman ? 'human' : (isAnimal ? 'animal' : 'unstated'),
    snippet: abstract ? truncate(abstract, 1400) : null,
    hasAbstract: !!abstract
  };
}

async function searchPubmed(query, limit) {
  const key = 'pubmed:' + limit + ':' + query;
  const hit = cacheGet(key);
  if (hit) return hit;

  const term = encodeURIComponent(query);
  const apiKey = process.env.NCBI_API_KEY ? '&api_key=' + encodeURIComponent(process.env.NCBI_API_KEY) : '';

  const search = await net.getJson(
    NCBI + '/esearch.fcgi?db=pubmed&retmode=json&sort=relevance&retmax=' + limit + '&term=' + term + apiKey
  );
  const ids = (search && search.esearchresult && search.esearchresult.idlist) || [];
  const total = Number((search && search.esearchresult && search.esearchresult.count) || 0);

  if (!ids.length) {
    const empty = { results: [], total: 0 };
    cacheSet(key, empty);
    return empty;
  }

  const xml = await net.getText(
    NCBI + '/efetch.fcgi?db=pubmed&retmode=xml&id=' + ids.join(',') + apiKey,
    { maxBytes: 4 * 1024 * 1024 }
  );

  const results = xml.split('</PubmedArticle>')
    .map(parsePubmedArticle)
    .filter(Boolean);

  // If the split found nothing but esearch returned ids, the XML shape has changed.
  // Say so rather than returning a confident empty list.
  const value = results.length
    ? { results: results, total: total }
    : { results: [], total: total, warning: 'PubMed returned ' + ids.length + ' records that could not be read. The search itself worked; the detail fetch did not.' };

  cacheSet(key, value);
  return value;
}

// --------------------------------------------------------- clinicaltrials.gov

const CT_FIELDS = [
  'protocolSection.identificationModule.nctId',
  'protocolSection.identificationModule.briefTitle',
  'protocolSection.statusModule.overallStatus',
  'protocolSection.statusModule.startDateStruct',
  'protocolSection.statusModule.completionDateStruct',
  'protocolSection.descriptionModule.briefSummary',
  'protocolSection.designModule.phases',
  'protocolSection.designModule.studyType',
  'protocolSection.designModule.enrollmentInfo',
  'protocolSection.sponsorCollaboratorsModule.leadSponsor'
].join('|');

async function searchTrials(query, limit) {
  const key = 'trials:' + limit + ':' + query;
  const hit = cacheGet(key);
  if (hit) return hit;

  const data = await net.getJson(
    CTGOV + '?query.term=' + encodeURIComponent(query) +
    '&pageSize=' + limit + '&countTotal=true&fields=' + encodeURIComponent(CT_FIELDS)
  );

  const studies = (data && data.studies) || [];
  const results = studies.map(function (s) {
    const p = (s && s.protocolSection) || {};
    const ident = p.identificationModule || {};
    const status = p.statusModule || {};
    const design = p.designModule || {};
    const desc = p.descriptionModule || {};
    const sponsor = (p.sponsorCollaboratorsModule || {}).leadSponsor || {};
    const nct = ident.nctId;
    if (!nct) return null;

    const phases = Array.isArray(design.phases) ? design.phases.filter(function (x) { return x && x !== 'NA'; }) : [];
    const startDate = (status.startDateStruct || {}).date || null;

    return {
      id: 'nct:' + nct,
      source: 'ClinicalTrials.gov',
      sourceKind: 'registry',
      title: clean(ident.briefTitle) || '(no title recorded)',
      url: 'https://clinicaltrials.gov/study/' + nct,
      identifier: nct,
      year: startDate ? Number(String(startDate).slice(0, 4)) : null,
      venue: clean(sponsor.name) || null,
      status: clean(status.overallStatus) || null,
      phase: phases.length ? phases.join(', ').replace(/PHASE/g, 'Phase ') : null,
      studyType: clean(design.studyType) || null,
      enrolment: (design.enrollmentInfo || {}).count || null,
      evidenceTier: 'registration',
      subjects: 'human',
      snippet: desc.briefSummary ? truncate(clean(desc.briefSummary), 1400) : null,
      // The single most misread thing on this screen. A registration says a trial was
      // planned. It does not say it finished, and it does not say what it found.
      caveat: 'A trial registration records that a study was planned or run. It is not a result. Findings only exist once they are published.'
    };
  }).filter(Boolean);

  const value = { results: results, total: Number((data && data.totalCount) || results.length) };
  cacheSet(key, value);
  return value;
}

// ------------------------------------------------------------------- reddit

// Reddit needs an application registered at reddit.com/prefs/apps. Without one there is
// nothing to show, and the honest response is to say so. There is no fallback path here
// that generates example posts: the brief forbids it and it would be indefensible.
let redditToken = { value: null, expiresAt: 0 };

function redditConfigured() {
  return !!(process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET);
}

async function redditAccessToken() {
  if (redditToken.value && Date.now() < redditToken.expiresAt - 60000) return redditToken.value;
  const basic = Buffer.from(process.env.REDDIT_CLIENT_ID + ':' + process.env.REDDIT_CLIENT_SECRET).toString('base64');
  const res = await net.request('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    body: 'grant_type=client_credentials',
    headers: {
      'Authorization': 'Basic ' + basic,
      'Content-Type': 'application/x-www-form-urlencoded'
    }
  });
  if (res.status !== 200) throw new net.UpstreamError('reddit_auth_failed', 'http_' + res.status);
  const data = JSON.parse(res.text);
  if (!data.access_token) throw new net.UpstreamError('reddit_auth_failed', 'no token in response');
  redditToken = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in || 3600) * 1000) };
  return redditToken.value;
}

async function searchReddit(query, limit) {
  if (!redditConfigured()) {
    return {
      configured: false,
      results: [],
      total: 0,
      // Shown to the user verbatim. It is a configuration gap, not a search result.
      message: 'Reddit search is not connected. It needs REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET to be set on the server. Nothing is shown here rather than showing made-up posts.'
    };
  }

  const key = 'reddit:' + limit + ':' + query;
  const hit = cacheGet(key);
  if (hit) return hit;

  const token = await redditAccessToken();
  const data = await net.getJson(
    'https://oauth.reddit.com/search?q=' + encodeURIComponent(query) +
    '&limit=' + limit + '&sort=relevance&t=year&type=link&raw_json=1',
    { headers: { 'Authorization': 'Bearer ' + token } }
  );

  const children = (data && data.data && data.data.children) || [];
  const results = children.map(function (c) {
    const d = c && c.data;
    if (!d || !d.permalink) return null;
    return {
      id: 'reddit:' + d.id,
      source: 'Reddit',
      sourceKind: 'anecdote',
      title: clean(d.title) || '(no title)',
      url: 'https://www.reddit.com' + d.permalink,
      identifier: 'r/' + clean(d.subreddit),
      subreddit: clean(d.subreddit),
      author: d.author ? clean(d.author) : null,
      year: d.created_utc ? new Date(d.created_utc * 1000).getUTCFullYear() : null,
      score: typeof d.score === 'number' ? d.score : null,
      comments: typeof d.num_comments === 'number' ? d.num_comments : null,
      evidenceTier: 'anecdote',
      subjects: 'unverified',
      snippet: d.selftext ? truncate(clean(d.selftext), 1000) : null,
      caveat: 'This is an anonymous personal account. It is not evidence of anything, the person is not verified, and what they took cannot be confirmed.'
    };
  }).filter(Boolean);

  const value = { configured: true, results: results, total: results.length };
  cacheSet(key, value);
  return value;
}

// ---------------------------------------------------------- catalogue terms

// A shop name is not always the name a paper uses. These are the aliases that make a
// literature search find anything at all, and they are limited to the compounds where the
// mapping is unambiguous. Anything not listed falls back to the catalogue name, which is
// safer than guessing a synonym and returning research about a different molecule.
const ALIASES = {
  'bpc-157': ['BPC 157', 'body protection compound 157', 'pentadecapeptide BPC 157'],
  'tb-500': ['TB-500', 'thymosin beta 4', 'thymosin beta-4'],
  'ghk-cu': ['GHK-Cu', 'copper tripeptide-1', 'glycyl-histidyl-lysine'],
  'cjc-1295': ['CJC-1295', 'growth hormone releasing hormone analog'],
  tesamorelin: ['tesamorelin'],
  'mots-c': ['MOTS-c', 'mitochondrial derived peptide'],
  'nad-plus': ['nicotinamide adenine dinucleotide', 'NAD+'],
  'pt-141': ['bremelanotide', 'PT-141'],
  'ss-31-10': ['elamipretide', 'SS-31'],
  'ss-31-30': ['elamipretide', 'SS-31'],
  'tirzepatide-30': ['tirzepatide'],
  'retatrutide-10': ['retatrutide'],
  'retatrutide-20': ['retatrutide'],
  'retatrutide-30': ['retatrutide'],
  semaglutide: ['semaglutide'],
  ipamorelin: ['ipamorelin'],
  'ghrp-2': ['GHRP-2', 'pralmorelin'],
  'ghrp-6': ['GHRP-6'],
  hexarelin: ['hexarelin'],
  sermorelin: ['sermorelin'],
  epitalon: ['epitalon', 'epithalon', 'epithalamin'],
  thymosin: ['thymosin alpha 1', 'thymalfasin'],
  'aod-9604': ['AOD9604'],
  'kisspeptin-10': ['kisspeptin-10', 'kisspeptin'],
  'melanotan-2': ['melanotan II', 'afamelanotide'],
  selank: ['selank'],
  semax: ['semax'],
  dsip: ['delta sleep inducing peptide']
};

function searchTermsFor(key) {
  if (Object.prototype.hasOwnProperty.call(ALIASES, key)) return ALIASES[key];
  const p = catalogue.get(key);
  if (!p) return [];
  // Blends and stacks have no single literature term. Searching the marketing name would
  // return nothing and look like an absence of evidence, so the caller is told to search
  // the components instead.
  if (/stack|blend/i.test(p.name) || (p.key !== p.family && ALIASES[p.family])) {
    return ALIASES[p.family] || [];
  }
  return [p.name];
}

// ------------------------------------------------------------------- routes

const SOURCES = ['pubmed', 'trials', 'reddit'];

module.exports = function (route) {

  // One search, all upstreams, each reported on independently. A failure in one does not
  // fail the request and does not silently vanish: it comes back as a named error on that
  // source so the interface can say "PubMed timed out" rather than "no results".
  route('GET', '/api/research', 'user', async function (c) {
    const q = v.str(c.query.q, 'q', { max: 200 });
    const limit = Math.min(Math.max(Number(c.query.limit) || 8, 1), 20);
    const wanted = String(c.query.sources || SOURCES.join(','))
      .split(',').map(function (s) { return s.trim(); })
      .filter(function (s) { return SOURCES.indexOf(s) !== -1; });
    const use = wanted.length ? wanted : SOURCES;

    // A peptide key can be passed instead of typing a term, in which case the search
    // string comes from the catalogue's own search terms rather than the display name.
    const peptideKey = v.str(c.query.peptide, 'peptide', { optional: true, max: 60 });
    let effective = q;
    if (peptideKey) {
      const terms = searchTermsFor(peptideKey);
      if (terms.length) {
        effective = '(' + terms.map(function (t) { return '"' + t + '"'; }).join(' OR ') + ') AND (' + q + ')';
      }
    }

    const jobs = use.map(async function (source) {
      try {
        if (source === 'pubmed') return { source: source, ok: true, data: await searchPubmed(effective, limit) };
        // ClinicalTrials.gov does not understand PubMed's boolean syntax, so it gets the
        // plain term rather than the expanded one.
        if (source === 'trials') {
          const terms = peptideKey ? searchTermsFor(peptideKey) : [];
          return { source: source, ok: true, data: await searchTrials(terms.length ? terms[0] : q, limit) };
        }
        return { source: source, ok: true, data: await searchReddit(q, limit) };
      } catch (e) {
        console.error('[research] ' + source + ' failed:', e.message, e.detail || '');
        return {
          source: source,
          ok: false,
          error: e.message,
          message: source === 'pubmed' ? 'PubMed did not respond. Nothing is being shown for it rather than showing something unverified.'
            : source === 'trials' ? 'ClinicalTrials.gov did not respond. Nothing is being shown for it.'
              : 'Reddit search failed. Nothing is being shown for it.'
        };
      }
    });

    const settled = await Promise.all(jobs);
    const byPart = {};
    let all = [];
    settled.forEach(function (r) {
      byPart[r.source] = r.ok
        ? Object.assign({ ok: true }, r.data)
        : { ok: false, results: [], error: r.error, message: r.message };
      if (r.ok && r.data.results) all = all.concat(r.data.results);
    });

    c.json(200, {
      query: q,
      effectiveQuery: effective !== q ? effective : undefined,
      sources: byPart,
      results: all,
      counts: {
        pubmed: (byPart.pubmed && byPart.pubmed.results || []).length,
        trials: (byPart.trials && byPart.trials.results || []).length,
        reddit: (byPart.reddit && byPart.reddit.results || []).length
      },
      note: 'Every item here links to its own source. Registrations are not results, and Reddit posts are not evidence.'
    });
  }, { max: 30, windowMs: 60000 });

  // Single-source endpoints, for the interface to refresh one panel without re-running
  // the others and burning rate limit on upstreams that already answered.
  route('GET', '/api/research/pubmed', 'user', async function (c) {
    const q = v.str(c.query.q, 'q', { max: 200 });
    const limit = Math.min(Math.max(Number(c.query.limit) || 10, 1), 20);
    try {
      c.json(200, Object.assign({ ok: true, query: q }, await searchPubmed(q, limit)));
    } catch (e) {
      console.error('[research] pubmed failed:', e.message, e.detail || '');
      c.json(502, { ok: false, error: 'upstream_unavailable', message: 'PubMed did not respond. No results are being shown rather than unverified ones.' });
    }
  }, { max: 30, windowMs: 60000 });

  route('GET', '/api/research/trials', 'user', async function (c) {
    const q = v.str(c.query.q, 'q', { max: 200 });
    const limit = Math.min(Math.max(Number(c.query.limit) || 10, 1), 20);
    try {
      c.json(200, Object.assign({ ok: true, query: q }, await searchTrials(q, limit)));
    } catch (e) {
      console.error('[research] trials failed:', e.message, e.detail || '');
      c.json(502, { ok: false, error: 'upstream_unavailable', message: 'ClinicalTrials.gov did not respond.' });
    }
  }, { max: 30, windowMs: 60000 });

  route('GET', '/api/research/reddit', 'user', async function (c) {
    const q = v.str(c.query.q, 'q', { max: 200 });
    const limit = Math.min(Math.max(Number(c.query.limit) || 10, 1), 20);
    try {
      c.json(200, Object.assign({ ok: true, query: q }, await searchReddit(q, limit)));
    } catch (e) {
      console.error('[research] reddit failed:', e.message, e.detail || '');
      c.json(502, { ok: false, error: 'upstream_unavailable', message: 'Reddit search failed. No posts are being shown rather than invented ones.' });
    }
  }, { max: 30, windowMs: 60000 });

  route('GET', '/api/research/status', 'user', async function (c) {
    c.json(200, {
      pubmed: { configured: true, keyed: !!process.env.NCBI_API_KEY, note: 'Works without a key. NCBI_API_KEY raises the rate limit.' },
      trials: { configured: true, note: 'ClinicalTrials.gov v2 needs no key.' },
      reddit: { configured: redditConfigured(), note: redditConfigured() ? 'Connected.' : 'Set REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET to enable.' }
    });
  });

  // ------------------------------------------------------------- saved items
  route('GET', '/api/saved-research', 'user', async function (c) {
    const rows = await db.docs.list('saved_research', c.ctx.id, { limit: 500 });
    c.json(200, { saved: rows });
  });

  route('POST', '/api/saved-research', 'user', async function (c) {
    // Saving stores the identifier and the user's own note. The snippet is stored as
    // retrieved so a saved item still shows something if the upstream later 404s, but the
    // link is always the authority.
    const record = {
      sourceId: v.str(c.body.sourceId, 'sourceId', { max: 120 }),
      source: v.oneOf(c.body.source, 'source', ['PubMed', 'ClinicalTrials.gov', 'Reddit']),
      title: v.str(c.body.title, 'title', { max: 500 }),
      url: v.str(c.body.url, 'url', { max: 600, pattern: /^https:\/\/(pubmed\.ncbi\.nlm\.nih\.gov|clinicaltrials\.gov|www\.reddit\.com)\// }),
      identifier: v.str(c.body.identifier, 'identifier', { optional: true, max: 120 }),
      year: v.num(c.body.year, 'year', { optional: true, min: 1800, max: 2200, integer: true }),
      evidenceTier: v.str(c.body.evidenceTier, 'evidenceTier', { optional: true, max: 40 }),
      snippet: v.note(c.body.snippet, 'snippet', 2000),
      userNote: v.note(c.body.userNote, 'userNote', 2000),
      peptideKey: v.str(c.body.peptideKey, 'peptideKey', { optional: true, max: 60 }),
      savedAt: new Date().toISOString()
    };
    const saved = await db.docs.upsert('saved_research', c.ctx.id, ['sourceId'], record);
    c.json(201, { saved: saved });
  });

  route('PUT', '/api/saved-research/:id', 'user', async function (c) {
    const patch = { userNote: v.note(c.body.userNote, 'userNote', 2000) };
    const updated = await db.docs.update('saved_research', c.ctx.id, c.params.id, patch);
    if (!updated) return c.fail(404, 'not_found', 'That saved item does not exist.');
    c.json(200, { saved: updated });
  });

  route('DELETE', '/api/saved-research/:id', 'user', async function (c) {
    const ok = await db.docs.remove('saved_research', c.ctx.id, c.params.id);
    c.json(ok ? 200 : 404, ok ? { status: 'ok' } : { error: 'not_found' });
  });
};

// Exported so the AI layer retrieves through exactly the same code path the research
// screen uses. If the two ever diverge, a citation shown in a chat answer could point at
// something the research screen would never have returned.
module.exports.searchPubmed = searchPubmed;
module.exports.searchTrials = searchTrials;
module.exports.searchReddit = searchReddit;
module.exports.redditConfigured = redditConfigured;
module.exports.searchTermsFor = searchTermsFor;
module.exports.parsePubmedArticle = parsePubmedArticle;
