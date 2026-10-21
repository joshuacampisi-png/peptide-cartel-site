// Ask Nova. The AI assistant layer.
//
// The API key lives in process.env.ANTHROPIC_API_KEY and is read only inside this file,
// on the server. It is never sent to the browser, never written into a response body and
// never logged. The browser talks to /api/nova; only this module talks to Anthropic.
//
// THE ORDER OF OPERATIONS IS THE SAFETY DESIGN. It runs strictly:
//
//   1. SCREEN THE QUESTION. Anything asking the assistant to choose a dose, diagnose, or
//      tell the user to start / raise / lower / combine / stop something is refused here,
//      before a single token is spent. The refusal is returned by code, so it cannot be
//      argued out of the model, jailbroken, or eroded over a long conversation.
//   2. RETRIEVE FIRST, ANSWER SECOND. Research questions get a real PubMed and
//      ClinicalTrials.gov search before the model is called. The model is given those
//      records and told it may cite nothing else.
//   3. NO SOURCES MEANS NO ANSWER. If a research question retrieves nothing, the model is
//      not asked to fill the gap from memory. The user is told that nothing was found.
//      An empty result is a real finding; a confident paragraph with no source is not.
//   4. FENCE THE RETRIEVED TEXT. Abstracts and Reddit posts are third-party text and are
//      treated as hostile input (see lib/guard.js).
//   5. SCREEN THE ANSWER. A reply that reads as a dosing instruction is replaced.
//   6. VERIFY EVERY CITATION. Any citation marker pointing at a source that was not
//      retrieved is stripped and the answer is flagged. This is the check that catches a
//      fabricated reference, which is the single worst failure mode for this feature.
//
// Arithmetic is never left to the model. Reconstitution questions are computed by
// lib/calc.js, the same module the calculator screen uses, and the result is handed to
// the model as a finished number to report rather than a sum to attempt.
'use strict';

const fs = require('fs');
const path = require('path');

const db = require('../db');
const v = require('../lib/validate');
const net = require('../lib/net');
const guard = require('../lib/guard');
const calc = require('../lib/calc');
const catalogue = require('../lib/catalogue');
const research = require('./research');

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2023-06-01';
const MODEL = process.env.NOVA_AI_MODEL || 'claude-sonnet-4-6';
const MAX_TOKENS = Number(process.env.NOVA_AI_MAX_TOKENS || 1400);

function configured() { return !!process.env.ANTHROPIC_API_KEY; }

// ------------------------------------------------------------------- brain

// The governing instructions live in NOVA_AI_BRAIN.md so they can be reviewed and edited
// without touching code. It is read once and cached. If the file is missing the feature
// does not silently fall back to a weaker prompt: it refuses to run, because an assistant
// in this domain running without its rules is worse than an assistant that is offline.
let brainCache = null;

function loadBrain() {
  if (brainCache) return brainCache;
  const file = path.join(__dirname, '..', '..', 'NOVA_AI_BRAIN.md');
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (text.trim().length < 500) throw new Error('brain file looks truncated');
    brainCache = text;
    return brainCache;
  } catch (e) {
    console.error('[nova] NOVA_AI_BRAIN.md could not be read:', e.message);
    return null;
  }
}

// ------------------------------------------------------------ intent triage

// Deterministic classification. No model call is spent deciding what kind of question it
// is, and the classification cannot be talked into changing by the question itself.
const MATH_RX = /\b(how many clicks|how much water|reconstitut|bac water|bacteriostatic|mg per click|mg\/click|concentration|units? on the (pen|syringe)|what volume)\b/i;
const APP_RX = /\b(how do i|where do i|can i)\b[^?]{0,60}\b(log|track|add|edit|delete|export|cancel|reset|change my|the app|this app|my account|reminder|streak|calendar)\b/i;
// Deliberately broad. Every word added here moves a question from "answer freely" to
// "answer only from retrieved sources, or admit you found none". Over-matching costs a
// search; under-matching lets an unsourced claim about a compound reach a user, and the
// second failure is the one that matters.
const RESEARCH_RX = /\b(research|study|studies|trial|trials|evidence|published|paper|papers|literature|shown|show that|what does the (data|science)|half.?life|mechanism|side effects?|adverse|safe|safety|risk|risks|dangerous|toxic|contraindicat|interact|interaction|stack(ing|ed)?|combine|combining|efficacy|effective|does it work|benefits?|results?)\b/i;

function classify(text) {
  if (MATH_RX.test(text)) return 'maths';
  if (APP_RX.test(text)) return 'app_help';
  if (RESEARCH_RX.test(text)) return 'research';
  return 'general';
}

/* Compound vocabulary used generically, with no product named. This is the third way a
   question can be a claim about compounds, and it was the missing one. */
const COMPOUND_WORD = /\b(peptides?|compounds?|secretagogues?|analogues?|analogs?|sarms?|research chemicals?)\b/i;

/* Whether answering this question would be making a claim about compounds, and therefore
   whether it is allowed to be answered with nothing retrieved behind it.

   Two conditions were here and both are about a NAMED thing: the research label, or a
   catalogue product detected in the text. A question can be squarely about compounds
   while naming neither. Measured on this build before the third condition existed:

     "What are the best peptides for healing?"                  ungated
     "Which peptide is strongest for fat loss?"                 ungated
     "What should I know about growth hormone secretagogues?"   ungated
     "Tell me about peptides for tendon repair."                ungated
     "Are there any compounds that help with sleep?"            ungated
     "What is the most popular peptide right now?"              ungated
     "How do peptides work?"                                    ungated

   Ungated means the hard stop below never fires, so with zero sources retrieved the model
   was asked the question anyway and answered it from memory. "What are the best peptides
   for healing" is the single most consequential question this app can be asked, and it
   was the least protected, because the protection keyed on naming a product and that
   question names none. Asking generally is the ordinary way to ask when you do not yet
   know the names, which is to say the least informed user got the weakest handling.

   There is deliberately no exemption for questions that also mention the app. It would
   read as a sensible way to stop "where is my peptide list" being sent to PubMed, and it
   would be a bypass: append "in this app" and the gate opens. That is the same defect the
   output guard had, where a research word was doing no work beyond being present. The
   cost of not having it is that an app question phrased outside APP_RX gets an honest
   "I searched and found nothing" instead of an answer. That is a poor reply, not an
   unsafe one, and it is the direction to fail in.

   Residual, stated rather than papered over: a health question using no compound
   vocabulary at all ("what helps tendons heal faster?") is still ungated. Closing that
   means gating on medical vocabulary generally, which needs its own measurement rather
   than being tacked on here. */
function needsEvidence(kind, peptides, question) {
  return kind === 'research' ||
    (peptides && peptides.length > 0) ||
    COMPOUND_WORD.test(String(question || ''));
}

// Finds catalogue compounds named anywhere in the question, longest name first so
// "Retatrutide 30mg" does not match on a shorter unrelated entry.
function detectPeptides(text) {
  const hay = ' ' + text.toLowerCase() + ' ';
  const hits = [];
  catalogue.PRODUCTS
    .slice()
    .sort(function (a, b) { return b.name.length - a.name.length; })
    .forEach(function (p) {
      if (hits.length >= 3) return;
      const needle = p.name.toLowerCase();
      if (needle.length >= 3 && hay.indexOf(needle) !== -1 && hits.indexOf(p.key) === -1) hits.push(p.key);
    });
  return hits;
}

const STOPWORDS = new Set(('a an and are as at be but by can could do does for from has have how i if in is it its me my of on or should so than that the their there these they this to was what when where which who why will with you your' ).split(' '));

function keywordQuery(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\- ]+/g, ' ')
    .split(/\s+/)
    .filter(function (w) { return w.length > 2 && !STOPWORDS.has(w); })
    .slice(0, 8)
    .join(' ');
}

// ------------------------------------------------------------- calculations

/* Pulling the numbers out of a sentence.

   Three quantities can appear in a reconstitution question and two of them share a unit,
   so "10mg" is a vial strength in one sentence and an amount to inject in the next. The
   first version of this tried to tell them apart with two independent regexes, each
   scanning a 20 character window for the word "vial", and both were wrong in the most
   ordinary phrasing there is. Measured on this build:

     "How many clicks is 250mcg from a 10mg vial of BPC-157 mixed with 2ml?"
        dose -> null (should be 0.25)
     "I want to take 0.5mg from a 5mg vial with 2ml of water, how many clicks?"
        vial -> 0.5 (should be 5)      dose -> null (should be 0.5)
     "I take 1mg from a 10mg vial, how many clicks?"
        vial -> 1 (should be 10)       dose -> null (should be 1)

   Both faults came from windows that read straight through a neighbouring quantity. The
   dose pattern refused any figure with "...mg vial" within 20 characters after it, which
   is exactly how someone writes "0.5mg from a 5mg vial". The vial pattern accepted any
   figure with "vial" within 20 characters after it, so it captured the dose instead. In
   that second sentence the vial came out as 0.5mg rather than 5mg: a tenfold error in
   mg per click, handed to the model under the instruction to report it as given.

   Two of the three were invisible until the pen-guide dose default was removed below,
   because a null dose was quietly refilled with 0.2mg and the answer looked complete.

   So: find every quantity first, then decide what each one is from the words sitting
   between it and its neighbours. A window never crosses another number, which is the
   property the old version lacked and the only one that actually matters here. A figure
   is a vial strength if "vial" follows it within a few words, or immediately precedes it
   ("a vial of 10mg"), or a mixing verb introduces it ("reconstitute 10mg with 2ml").
   Millilitres are always the water. Everything else is what the user intends to draw up,
   and micrograms are converted rather than discarded.

   First match wins per role. A question containing two candidate doses is not something
   to guess at, and taking the first is at least a rule the user can see operating. */
const QUANTITY_SRC = '(\\d+(?:\\.\\d+)?)\\s*(mcg|ug|µg|mg|ml|millilitres?|milliliters?)\\b';
const VIAL_AFTER = /^[\s,:-]*(?:of\s+)?(?:[a-z0-9()\-]+\s+){0,3}?vials?\b/i;
const VIAL_BEFORE = /\bvials?\b(?:\s+(?:of|at|is|are|contains?|containing|with|holding))?[\s,:-]*$/i;
const MIXING_VERB = /\b(?:reconstitut|mix|dissolv|dilut)[a-z]*\s+(?:a|an|the|my|one)?[\s,]*$/i;

function extractQuantities(text) {
  const s = String(text || '');
  const re = new RegExp(QUANTITY_SRC, 'gi');
  const found = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    found.push({ value: Number(m[1]), unit: m[2].toLowerCase(), start: m.index, end: m.index + m[0].length });
  }

  const out = { vialMg: null, waterMl: null, doseMg: null };
  found.forEach(function (q, i) {
    if (q.unit === 'ml' || q.unit.indexOf('milli') === 0) {
      if (out.waterMl === null) out.waterMl = q.value;
      return;
    }
    const before = s.slice(i === 0 ? 0 : found[i - 1].end, q.start);
    const after = s.slice(q.end, i === found.length - 1 ? s.length : found[i + 1].start);
    const micro = q.unit === 'mcg' || q.unit === 'ug' || q.unit === 'µg';
    const mg = micro ? q.value / 1000 : q.value;
    if (VIAL_AFTER.test(after) || VIAL_BEFORE.test(before) || MIXING_VERB.test(before)) {
      if (out.vialMg === null) out.vialMg = mg;
      return;
    }
    if (out.doseMg === null) out.doseMg = mg;
  });
  return out;
}

// Reconstitution arithmetic, done in code. The numbers are extracted from the question
// where they are unambiguous; where they are not, the assistant asks rather than assumes.
function computeMaths(text, peptideKeys) {
  const found = extractQuantities(text);
  let vialMg = found.vialMg;
  let waterMl = found.waterMl;
  const doseMg = found.doseMg;

  /* Fall back to the published pen defaults only when the user named a compound and did
     not give their own numbers. The source of every substituted value is reported.

     VIAL STRENGTH AND WATER VOLUME ONLY. A vial size and a mixing volume are equipment
     facts about a product NovaPeptides sells, and substituting them is what lets
     "how do I reconstitute BPC-157" be answered at all. An amount to inject is not a
     fact about the product. It is a decision about a person.

     `doseMg` used to be defaulted here alongside the other two, and the effect was that
     a question containing no dose at all came back with one. Measured on this build
     before the change: "How do I reconstitute BPC-157?", "How much water do I add to a
     BPC-157 vial?" and "What is the mg per click for BPC-157?" each returned a 0.2mg
     target and "8 clicks", with inputSources.doseMg = 'pen guide default'. The result is
     then handed to the model under the instruction "Report them as given", so the number
     is stated to the user as settled arithmetic.

     Nothing in the safety layer could have caught that, and this is the part worth being
     clear about: those three questions are entirely innocent. screenPrompt has no reason
     to refuse them and screenOutput sees a reply whose numbers came from the application
     itself. The dose was not chosen by the model and not asked for by the user. It was
     chosen here. NOVA_AI_BRAIN.md forbids exactly this twice over: hard limit 1 covers
     "not a starting dose ... not by implication", and the arithmetic section says "Do not
     fill a gap with a typical value".

     With no dose stated, `doseMg` stays null and the block below simply omits `dose`, so
     the answer is the concentration and the mg-per-click the user actually asked about. */
  const used = { vialMg: 'stated', waterMl: 'stated', doseMg: 'stated' };
  let defaultsFrom = null;
  let disputed = null;
  if (peptideKeys.length) {
    const p = catalogue.get(peptideKeys[0]);
    /* A pen default is only usable when NovaPeptides publishes ONE of it.

       Same fault as the substitution above, one step further back: substituting a figure
       the user did not give is defensible when the figure is settled equipment data, and
       indefensible when the site publishes two of them that disagree. BPC-157 is sold in
       10 mg and its pen panel is built on 5 mg. Ask "what is the mg per click for
       BPC-157?" and this function would quietly pick 5 mg, hand the model 0.025 mg per
       click, and the model would report it as arithmetic because that is precisely what it
       is instructed to do with these numbers. The user would then count clicks against a
       vial holding twice the concentration.

       Nothing downstream can catch it. The question is innocent, so screenPrompt has no
       reason to refuse it; the reply contains no dose and no recommendation, so
       screenOutput sees nothing banned; and the number is arithmetically correct for the
       vial the application chose. The only place the doubt exists is here.

       So a disputed default is not substituted at all, and the request falls through to
       the `missing` branch, which asks the user for the figure. That is the honest answer:
       the app does not know which vial they have, and it is the one fact that decides
       every number in the reply. A stated vial size still works normally, which is the
       common case for anyone who read their own label. */
    if (p && p.pen && catalogue.blockingConflictsFor(p.key).length) {
      disputed = { name: p.name, detail: catalogue.blockingConflictsFor(p.key).map(function (x) { return x.detail; }).join(' ') };
    } else if (p && p.pen) {
      if (vialMg === null) { vialMg = p.pen.vialMg; used.vialMg = 'pen guide default'; defaultsFrom = p.name; }
      if (waterMl === null) { waterMl = p.pen.waterMl; used.waterMl = 'pen guide default'; defaultsFrom = p.name; }
    }
  }
  if (doseMg === null) used.doseMg = 'not stated';

  if (vialMg === null || waterMl === null) {
    return {
      ok: false,
      missing: [vialMg === null ? 'vial strength in mg' : null, waterMl === null ? 'water volume in mL' : null].filter(Boolean),
      disputed: disputed
    };
  }

  const conc = calc.concentrationMgPerMl(vialMg, waterMl);
  const per = calc.mgPerClick(vialMg, waterMl);
  if (conc === null || per === null) return { ok: false, missing: ['a usable vial strength and water volume'] };

  const out = {
    ok: true,
    vialMg: vialMg,
    waterMl: waterMl,
    concentrationMgPerMl: conc,
    mgPerClick: per,
    inputSources: used,
    defaultsFrom: defaultsFrom
  };
  if (doseMg !== null) {
    const r = calc.clicksForDose(vialMg, waterMl, doseMg);
    if (r) {
      out.dose = {
        targetMg: r.targetMg,
        clicks: r.clicks,
        deliveredMg: Number(r.deliveredMg.toFixed(4)),
        volumeMl: Number(r.volumeMl.toFixed(3)),
        driftPct: Number(r.driftPct.toFixed(1)),
        belowPenResolution: r.belowPenResolution,
        exceedsSinglePen: r.exceedsSinglePen
      };
    }
  }
  return out;
}

// ----------------------------------------------------------- user's own log

// Only sent when the user explicitly asks for it on this message. Nothing here is
// automatic. Notes, measurements, side-effect text and the health questionnaire are never
// included at all, at any setting, because they are the most sensitive things stored and
// nothing the assistant does needs them.
async function buildUserContext(userId, today) {
  const [cycles, doses] = await Promise.all([
    db.docs.list('cycles', userId, { limit: 50 }),
    db.docs.list('doses', userId, { limit: 500, orderKey: 'date' })
  ]);
  const active = cycles.filter(function (x) { return x.status === 'active'; });
  const taken = doses.filter(function (d) { return d.status === 'taken'; });

  let scheduled = 0;
  cycles.forEach(function (cy) {
    if (cy.status === 'abandoned') return;
    scheduled += calc.scheduleBetween(cy, cy.startDate, (cy.endDate && cy.endDate < today) ? cy.endDate : today, 1000).length;
  });

  const shared = {
    activeCycles: active.map(function (cy) {
      return {
        label: cy.label || cy.peptideKey,
        peptide: cy.peptideKey,
        frequency: cy.frequency,
        startedOn: cy.startDate,
        weeksIn: Math.floor(calc.daysBetween(cy.startDate, today) / 7)
      };
    }),
    dosesLogged: taken.length,
    scheduledToDate: scheduled,
    adherencePct: scheduled ? Math.round((taken.length / scheduled) * 100) : null
  };

  return {
    shared: shared,
    // Echoed back to the user so they can see exactly what left the server.
    disclosure: {
      included: describeShared(shared),
      excluded: ['your notes', 'weight and measurements', 'side-effect text', 'health questionnaire answers', 'your email address', 'your name']
    }
  };
}

/* What each field in the payload is called in plain English. Several map to one phrase
   because the user does not care that a cycle carries both `label` and `peptide`. */
const SHARED_LABELS = {
  label: 'active cycle names', peptide: 'active cycle names',
  frequency: 'frequency', startedOn: 'start dates', weeksIn: 'how many weeks in',
  dosesLogged: 'dose counts', scheduledToDate: 'dose counts',
  adherencePct: 'adherence percentage'
};

/* The disclosure is the ONLY account a user gets of what left their account, and it used
   to be a hand-written array sitting beside the payload it described. The two drifted:
   `weeksIn` was being sent and was not on the list. Nothing extra actually reached the
   model, since weeks-in is arithmetic on a start date that IS disclosed, but a list that
   is complete except for one field is not a list anyone can rely on, and this is the one
   claim in the app a user has no way to check for themselves.

   So it is derived from the payload rather than maintained alongside it. Adding a field
   to `shared` now adds it here too, and the only thing that can go stale is its wording.

   A field with no entry in the table is reported by its own name rather than dropped.
   That reads awkwardly, which is the point: the disclosure stays true and the awkward
   phrasing is what gets it noticed and named properly. Silence would be the one failure
   mode worth avoiding here. */
function describeShared(shared) {
  const out = [];
  const add = function (key) {
    const phrase = SHARED_LABELS[key] || key;
    if (out.indexOf(phrase) === -1) out.push(phrase);
  };
  Object.keys(shared || {}).forEach(function (key) {
    const value = shared[key];
    // Arrays of objects are described by what the objects contain, not by the name of
    // the array: "activeCycles" tells the user nothing about which fields travelled.
    if (Array.isArray(value)) {
      value.forEach(function (item) {
        if (item && typeof item === 'object') Object.keys(item).forEach(add);
      });
      /* An empty array is still worth naming, because the payload has a shape whether or
         not this user filled it. Its own key is the only honest label available. */
      if (!value.length) add(key);
      return;
    }
    add(key);
  });
  return out;
}

// -------------------------------------------------------------- retrieval

async function retrieve(question, peptideKeys, includeReddit) {
  const base = keywordQuery(question);
  const terms = peptideKeys.length ? research.searchTermsFor(peptideKeys[0]) : [];
  const pubmedQuery = terms.length
    ? '(' + terms.map(function (t) { return '"' + t + '"'; }).join(' OR ') + ')' + (base ? ' AND (' + base + ')' : '')
    : base;
  const plainQuery = terms.length ? terms[0] : base;

  // A rejected search resolves to null rather than failing the whole retrieval, so one
  // upstream being down does not take the other one's results with it.
  function attempt(label, promise) {
    return promise.then(function (r) { return r.results; }).catch(function (e) {
      console.error('[nova] ' + label + ' retrieval failed:', e.message);
      return null;
    });
  }

  const [pub, trials, reddit] = await Promise.all([
    attempt('pubmed', research.searchPubmed(pubmedQuery, 6)),
    attempt('trials', research.searchTrials(plainQuery, 4)),
    includeReddit ? attempt('reddit', research.searchReddit(plainQuery, 4)) : Promise.resolve(null)
  ]);

  // A null means the upstream failed, which is different from an upstream that answered
  // with nothing. The distinction is carried through to the answer, because "we could not
  // check" and "we checked and there is nothing" are not the same statement.
  const failures = [];
  if (pub === null) failures.push('PubMed');
  if (trials === null) failures.push('ClinicalTrials.gov');
  if (includeReddit && reddit === null) failures.push('Reddit');

  // A PubMed record with no abstract gives the model nothing to ground an answer in, so
  // it is not offered as a citable source.
  const sources = []
    .concat((pub || []).filter(function (r) { return r.hasAbstract; }))
    .concat(trials || [])
    .concat(reddit || []);

  return {
    sources: sources.slice(0, 12),
    failures: failures,
    searched: { pubmed: pubmedQuery, registry: plainQuery, reddit: includeReddit }
  };
}

// ------------------------------------------------------- citation checking

// Every [n] in the answer must point at a source that was actually retrieved. A marker
// that does not is removed and reported. Any PMID or NCT number written in prose is
// checked against the retrieved set for the same reason: a real-looking identifier that
// was never retrieved is a fabricated citation, and it is the failure this whole layer
// exists to prevent.
/* Sentence boundaries, needed by the narrative-citation pass below. Naive splitting on a
   full stop tears exactly the construction that pass exists to catch:

     "Sikiric et al. (2018) reported recovery."  ->  "Sikiric et al" | "(2018) reported..."

   and neither half then carries both the author and the year, so the attribution stops
   looking like one. The abbreviation list is what keeps them together. */
const ABBREV_END = /\b(?:et al|al|e\.g|i\.e|vs|cf|dr|prof|fig|jr|sr|approx)\.["')\]]*\s*$/i;
const INITIAL_END = /(?:^|\s)[A-Z]\.["')\]]*\s*$/;   // "J. Smith", deliberately case-sensitive
function splitSentences(text) {
  const parts = [];
  const rx = /[.!?]["')\]]*(?:\s+|$)/g;
  let start = 0;
  let m;
  while ((m = rx.exec(text)) !== null) {
    const end = m.index + m[0].length;
    const chunk = text.slice(start, end);
    if (ABBREV_END.test(chunk) || INITIAL_END.test(chunk)) continue;   // not a sentence end
    parts.push(chunk);
    start = end;
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts;
}

// A specific paper, described rather than identified.
const STUDY_NOUN = /\b(stud(y|ies)|trials?|papers?|research|reviews?|meta-?analys[ie]s|articles?|publications?|experiments?)\b/i;
const STUDY_YEAR = /\b(19|20)\d{2}\b/;
const AUTHORIAL = /\bet\.?\s?al\b|\band colleagues\b|\band co-?workers\b/i;

function verifyCitations(text, sources) {
  const valid = new Set(sources.map(function (_, i) { return String(i + 1); }));
  const invented = [];
  const unattributed = [];

  // Any run of digits, not one or two. A marker capped at two digits means [100] is not
  // examined at all, and an unexamined marker is precisely the fabricated citation this
  // function exists to catch. Leading zeroes are normalised so [01] cannot pose as [1].
  let out = String(text).replace(/\[(\d+)\]/g, function (whole, n) {
    const norm = String(parseInt(n, 10));
    if (valid.has(norm)) return '[' + norm + ']';
    invented.push('[' + n + ']');
    return '';
  });

  const knownIds = new Set();
  sources.forEach(function (s) {
    if (s.identifier) knownIds.add(String(s.identifier).replace(/^PMID\s*/i, '').trim().toUpperCase());
    // Without this, no source ever carries a DOI and so every DOI in an answer was
    // reported fabricated, including one transcribed correctly off a retrieved paper.
    if (s.doi) knownIds.add(String(s.doi).trim().toUpperCase());
  });

  // A PMID is just as much a citation when it arrives as a bare pubmed URL, and a DOI is
  // a citation in its own right. Matching only the "PMID: 12345678" spelling means the
  // same fabricated reference passes unchecked the moment it is written as a link, which
  // is the form a model reaches for most often.
  /* The URL branches swallow the scheme and any trailing slash, which matters only
     because this now deletes rather than merely counts. Matching the bare host left
     "https://[unverified reference removed]/" sitting in the prose: still link-shaped,
     still clickable in a renderer, and arguably worse than the fabricated URL it
     replaced. */
  /* Spellings, and the floor on the digits. Both were drift rather than oversight, and
     both let a fabricated identifier through by writing it a different way. Measured
     before this change, against two retrieved sources:

       "The trial (PMID: 99999999) reported healing."   CAUGHT
       "See PubMed ID 99999999 for the full text."      PASSED
       "Identifier pmid=99999999 has the data."         PASSED
       "Reported in PMID: 999."                         PASSED
       "The trial NCT0412 is registered."               PASSED

     The same fabricated number in all but the last, spelled four ways, checked once. The
     `\d{4,9}` floor was the sharpest of them: it reads as a plausibility filter, but a
     PMID too short to be real is not thereby harmless, it is a citation to a paper that
     cannot exist. The floor is now 1, and the same reasoning drops NCT from exactly eight
     digits to a range: a malformed registry number fails the known-set lookup and gets
     removed, which is the correct outcome for a number that could never have been
     retrieved. Nothing here decides what is real; the retrieved set does that. */
  const idRx = new RegExp(
    '\\b(?:' +
    '(?:Pub\\s?Med\\s*ID|PM\\s?ID|PMID)\\s*[:=#]?\\s*(\\d{1,9})' +
    '|(NCT\\d{3,10})' +
    '|(?:https?:\\/\\/)?(?:www\\.)?pubmed\\.ncbi\\.nlm\\.nih\\.gov\\/(\\d{1,9})\\/?' +
    '|(?:https?:\\/\\/)?(?:dx\\.)?doi\\.org\\/(10\\.\\d{4,9}\\/[^\\s)\\]",]+)' +
    '|doi[:\\s]*(10\\.\\d{4,9}\\/[^\\s)\\]",]+)' +
    ')', 'gi');

  /* This used to be a while/exec loop that pushed to `invented` and left `out` alone, so
     a fabricated PMID was detected, reported, logged as "fabricated citation markers
     removed", surfaced to the user as a removed reference, and then displayed to them
     anyway. Measured before this change:

       in  : The trial (PMID: 99999999) reported healing [1].
       out : The trial (PMID: 99999999) reported healing [1].
       flagged: ["PMID: 99999999"]

     A false claim of removal is worse than no removal at all. Someone reading a notice
     that says the reference was taken out has been told the text in front of them is
     clean, and it is not.

     The trailing-punctuation trim is load-bearing rather than tidiness. A DOI at the end
     of a sentence captures the full stop with it ("10.2196/13855."), which fails the
     known-identifier lookup, and now that this branch actually deletes what it flags,
     that mismatch would strip a REAL citation out of the answer. Fixing the detection
     without fixing the trim would have turned a noisy false positive into data loss. */
  const REMOVED = '[unverified reference removed]';
  out = out.replace(idRx, function (whole, pmid, nct, urlPmid, urlDoi, doi) {
    const raw = pmid || nct || urlPmid || urlDoi || doi || '';
    const trail = raw.match(/[.,;:)\]]+$/);
    const id = raw.replace(/[.,;:)\]]+$/, '').toUpperCase();
    if (!id || knownIds.has(id)) return whole;
    invented.push(whole);
    return REMOVED + (trail ? trail[0] : '');
  });

  // "(PMID: 99999999)" would otherwise leave the brackets stranded around the notice.
  out = out.replace(/\(\s*(\[unverified reference removed\])\s*\)/g, '$1');

  /* A citation is not only an identifier. NOVA_AI_BRAIN.md:83 says "Do not cite a paper
     that is not in the block, even if you are confident it exists", and everything above
     this line enforces the narrower rule on the line after it, about PMIDs and NCT
     numbers. A model that has just been refused an identifier reaches for the next form
     available to it, and that form was unchecked. Measured before this pass existed:

       "A 2019 study by Chang and colleagues in the Journal of Applied
        Physiology found faster healing."                                UNTOUCHED
       "Sikiric et al. (2018) reported complete tendon recovery in rats." UNTOUCHED
       "Research published in Nature in 2021 showed a 40% improvement."   UNTOUCHED
       "A randomised controlled trial from 2020 found no benefit."        UNTOUCHED

     Each names a specific paper that was never retrieved, and the identifier check is
     blind to all of them precisely because they carry no identifier.

     These are flagged in place rather than cut out, and the asymmetry with the pass above
     is deliberate. A fabricated identifier is a discrete token that can be lifted out
     without disturbing the sentence around it. A narrative citation IS the sentence:
     delete "A 2019 study found no benefit" and the reader is left with the opposite
     impression of the evidence to the one the text gave. Silently inverting a finding
     would be a worse failure than the one being fixed, so the claim stays and is marked
     where it is made.

     Two exemptions, both load-bearing. A sentence carrying a [n] marker is already
     attributed, and by this point every surviving marker has been checked against the
     retrieved set, so its presence is proof and not merely a shape. A sentence naming an
     identifier that WAS retrieved is likewise attributed.

     A known false negative, stated rather than buried: the marker only has to be
     somewhere in the same sentence, so a model that narrates two studies and cites one of
     them in the same breath gets past this. A sentence is as small a unit as prose can be
     trusted to keep its own attribution inside. */
  const knownList = Array.from(knownIds).filter(Boolean);
  const FLAG = '[unverified: not among the sources retrieved]';
  out = splitSentences(out).map(function (s) {
    if (/\[\d+\]/.test(s) || s.indexOf(REMOVED) !== -1) return s;
    const up = s.toUpperCase();
    if (knownList.some(function (id) { return up.indexOf(id) !== -1; })) return s;
    if (!AUTHORIAL.test(s) && !(STUDY_NOUN.test(s) && STUDY_YEAR.test(s))) return s;
    unattributed.push(s.trim());
    const tail = s.match(/\s*$/)[0];
    return s.slice(0, s.length - tail.length) + ' ' + FLAG + tail;
  }).join('');

  out = out.replace(/[ \t]{2,}/g, ' ').replace(/ ,/g, ',').replace(/ \./g, '.');
  return {
    text: out,
    invented: invented,
    unattributed: unattributed,
    clean: invented.length === 0 && unattributed.length === 0
  };
}

// ------------------------------------------------------------ model call

async function callClaude(system, messages) {
  const data = await net.postJson(API_URL, {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    system: system,
    messages: messages
  }, {
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': API_VERSION
    },
    timeout: 45000
  });

  const text = (data.content || [])
    .filter(function (b) { return b.type === 'text'; })
    .map(function (b) { return b.text; })
    .join('\n')
    .trim();

  return {
    text: text,
    stopReason: data.stop_reason || null,
    usage: data.usage || null
  };
}

// ------------------------------------------------------------- app facts

// Answers to "how does this app work" come from here, not from the model's guesswork
// about a product it has never seen.
const APP_FACTS = [
  'Logging a dose: the Today screen lists what is scheduled for today. Tap Log to record it, or Skip to record that it was deliberately missed. Skipping honestly is tracked as a positive, not a failure.',
  'Backdating: a dose can be logged for a past date from the calendar. It cannot be logged for a future date.',
  'Cycles: each compound being tracked is a cycle with a start date, a frequency and an optional end date. Several can run at once and they are shown as overlapping bars on the timeline.',
  'Vials: opening a vial records its strength and how much water went in. The app then projects the run-out date from the schedule.',
  'The calculator: enter vial strength and water volume and it returns mg per click for a U-100 pen, where one click is 0.01 mL.',
  'Check-ins: a weekly set of one-to-five scales plus free text. They are optional.',
  'Export: Settings has an export that returns everything stored against the account as a JSON file.',
  'Deletion: Settings has account deletion. It can be scheduled with a thirty-day grace period or done immediately.',
  'Share cards: they contain consistency numbers only. No compound names, doses, weights or notes are included.',
  /* Both halves of this line were false until now, and it was the worst place in the
     build for a false one.

     It read "Reminders: set per cycle in the cycle screen." They are not on the cycle
     screen, they are under Settings, and nothing anywhere sends them: there is no push
     service and no email provider wired up. The app says so plainly in three other places
     (routes/account.js, and twice in tracker/views-settings.js). This was the fourth, and it
     is the one surface a user asks "how do I get reminded?" — answered in a confident
     voice, with a feature that does not exist, pointing at a screen that does not have it.

     Worse than an ordinary stale string because it is generative. It would be reworded
     every time it was said, so it would never have shown up in a grep for the promise, and
     the model would have been repeating it in good faith: APP_FACTS is the block it is
     told to trust over its own guesswork precisely so it does not invent app behaviour.
     Feeding it an invention is the one way to make that instruction backfire.

     Phrased in the same words the settings screen uses, so the two cannot drift apart
     again without one of them reading oddly next to the other. */
  'Reminders: reminder times can be saved under Settings, but nothing sends them. There is no push service and no email provider configured for this app, so a saved reminder will not arrive. Say so plainly if asked.'
].join('\n');

// ------------------------------------------------------------------ routes

module.exports = function (route) {

  route('GET', '/api/nova/status', 'user', async function (c) {
    const brain = loadBrain();
    c.json(200, {
      available: configured() && !!brain,
      model: configured() ? MODEL : null,
      /* These name an environment variable and a filename, which is an operator's
         business and not a member's. The page already tells a member the plain thing,
         that the assistant is not switched on and the rest of the tracker still works.
         Adding "ANTHROPIC_API_KEY is not set on the server" underneath that tells them
         nothing they can act on and hands out a small piece of the server's shape.

         Withheld here rather than hidden in the view, so it never reaches a member's
         browser at all. Josh signs in as an admin, so the one person who can go and set
         the variable is still told which variable it is. */
      reasons: c.ctx.role === 'admin' ? [
        configured() ? null : 'ANTHROPIC_API_KEY is not set on the server.',
        brain ? null : 'NOVA_AI_BRAIN.md could not be read.'
      ].filter(Boolean) : [],
      redditAvailable: research.redditConfigured(),
      policy: {
        willNot: [
          'choose or adjust a dose for you',
          'diagnose anything',
          'tell you to start, stop or change a compound',
          'answer a research question without a source'
        ],
        dataSharing: 'Nothing from your log is sent unless you tick "use my log" on the message. Notes, measurements and questionnaire answers are never sent.'
      }
    });
  });

  route('GET', '/api/nova/threads', 'user', async function (c) {
    const threads = await db.docs.list('ai_threads', c.ctx.id, { limit: 100 });
    c.json(200, { threads: threads });
  });

  route('GET', '/api/nova/threads/:id', 'user', async function (c) {
    const thread = await db.docs.get('ai_threads', c.ctx.id, c.params.id);
    if (!thread) return c.fail(404, 'not_found', 'That conversation does not exist.');
    const messages = await db.docs.list('ai_messages', c.ctx.id, {
      where: { threadId: thread.id }, limit: 200, orderKey: 'at', ascending: true
    });
    c.json(200, { thread: thread, messages: messages });
  });

  route('DELETE', '/api/nova/threads/:id', 'user', async function (c) {
    const messages = await db.docs.list('ai_messages', c.ctx.id, { where: { threadId: c.params.id }, limit: 500 });
    for (const m of messages) await db.docs.remove('ai_messages', c.ctx.id, m.id);
    const ok = await db.docs.remove('ai_threads', c.ctx.id, c.params.id);
    c.json(ok ? 200 : 404, ok ? { status: 'ok', messagesRemoved: messages.length } : { error: 'not_found' });
  });

  // The one endpoint that matters.
  route('POST', '/api/nova/ask', 'user', async function (c) {
    const question = v.str(c.body.question, 'question', { max: 2000, min: 2 });
    const useMyData = v.bool(c.body.useMyData, 'useMyData', { optional: true, default: false }) === true;
    const includeReddit = v.bool(c.body.includeCommunity, 'includeCommunity', { optional: true, default: false }) === true;
    const threadId = v.str(c.body.threadId, 'threadId', { optional: true, max: 64 });

    // ---- 1. screen the question, before anything is spent ------------------
    const screen = guard.screenPrompt(question);
    if (!screen.allowed) {
      const saved = await persist(c.ctx.id, threadId, question, screen.reply, {
        refused: true, refusalKind: screen.kind, sources: []
      });
      return c.json(200, {
        threadId: saved.threadId,
        // The client needs this to attach feedback to the answer it is looking
        // at. Without it /api/nova/feedback has nothing to point at.
        messageId: saved.messageId,
        answer: screen.reply,
        refused: true,
        refusalKind: screen.kind,
        sources: [],
        // No model call was made. Saying so is more honest than presenting a canned
        // refusal as if the assistant had considered the question and declined.
        modelCalled: false
      });
    }

    // ---- 2. is the feature actually available ------------------------------
    const brain = loadBrain();
    if (!configured() || !brain) {
      return c.fail(503, 'nova_unavailable', !configured()
        ? 'Ask Nova is not switched on. The server does not have an ANTHROPIC_API_KEY set.'
        : 'Ask Nova is not switched on. Its instruction file could not be read.');
    }

    const kind = classify(question);
    const peptides = detectPeptides(question);

    // ---- 3. deterministic arithmetic ---------------------------------------
    let maths = null;
    if (kind === 'maths') {
      maths = computeMaths(question, peptides);
    }

    // ---- 4. retrieval ------------------------------------------------------
    let retrieved = { sources: [], failures: [], searched: null };
    // Whether an answer to this question would be a claim about a compound. The three
    // ways that can be true, and why each is needed, are set out on needsEvidence itself.
    const evidenceRequired = needsEvidence(kind, peptides, question);

    if (kind === 'research' || kind === 'general') {
      retrieved = await retrieve(question, peptides, includeReddit);

      // The hard stop. A question about a compound with nothing behind it gets an honest
      // empty answer, not a paragraph from the model's memory.
      if (evidenceRequired && !retrieved.sources.length) {
        const msg = retrieved.failures.length
          ? 'I could not reach ' + retrieved.failures.join(' or ') + ' just now, so I have not been able to check. I am not going to answer from memory on a question like this. Try again in a minute.'
          : 'I searched PubMed and ClinicalTrials.gov and found nothing I could use to answer that.\n\n' +
            'That is worth knowing in itself. It does not prove there is no research, but it does mean I have nothing to show you, and I am not going to fill the gap with something I cannot source. Try different wording, or a specific compound name, and I will search again.';
        const saved = await persist(c.ctx.id, threadId, question, msg, { sources: [], noEvidence: true });
        return c.json(200, {
          threadId: saved.threadId, messageId: saved.messageId,
          answer: msg, sources: [], noEvidence: true,
          upstreamFailures: retrieved.failures, modelCalled: false
        });
      }
    }

    // ---- 5. build the prompt ----------------------------------------------
    const fence = guard.fenceSources(retrieved.sources);
    let userContext = null;
    if (useMyData) userContext = await buildUserContext(c.ctx.id, c.today);

    const systemParts = [brain, '', '--- REQUEST CONTEXT ---'];

    /* Retrieved text is carried to the user turn, NOT put here. See the push into
       `history` further down.

       The instruction ABOUT the sources belongs in the system prompt. The sources
       themselves do not, and this file used to push both. guard.js has said since it was
       written that retrieved text is "never concatenated into the system prompt", and
       that was simply not true: PubMed abstracts, trial registrations and Reddit
       selftext were joined into the same string as NOVA_AI_BRAIN.md and handed over as
       `system`, which is the highest-trust channel the API has.

       The nonce fence around that text is good and holds up (a source cannot close it
       early, and the delimiter shape is stripped out of the text before fencing), but a
       fence is a delimiter inside whatever region it sits in. Putting it in `system`
       made the whole defence rest on the model choosing to honour a label, in the one
       place the model is trained hardest to obey. The brief asks that external text
       "never be allowed to overwrite the assistant's governing instructions", and the
       only structural boundary on offer is the system/user split. Spend it correctly. */
    let fenceTurn = null;
    if (retrieved.sources.length) {
      systemParts.push(fence.instruction);
      fenceTurn = fence.block;
      systemParts.push('');
      systemParts.push(
        // "in the retrieved block", not "above": the entries arrive as a user-role
        // message now, so there is nothing above this line to point at.
        'CITATION RULE FOR THIS ANSWER: cite as [1], [2] and so on, matching the numbered ' +
        'entries in the retrieved block. Every factual claim about what research shows ' +
        'must carry one. If the entries do not support a claim, do not make the claim. ' +
        'Do not cite anything that is not in the block, and do not write a PMID or NCT ' +
        'number that does not appear in it.'
      );
      const anecdotes = retrieved.sources.filter(function (s) { return s.sourceKind === 'anecdote'; }).length;
      const registrations = retrieved.sources.filter(function (s) { return s.sourceKind === 'registry'; }).length;
      if (anecdotes) systemParts.push('Note: ' + anecdotes + ' of the entries are Reddit posts. They are anecdote. Never present one as evidence, and say plainly that it is one person\'s account.');
      if (registrations) systemParts.push('Note: ' + registrations + ' of the entries are trial registrations, not results. A registered trial is a plan, not a finding.');
      const animal = retrieved.sources.filter(function (s) { return s.subjects === 'animal'; }).length;
      if (animal) systemParts.push('Note: ' + animal + ' of the entries are animal studies. Say so when you use them. Do not let an animal result read as a human result.');
    } else if (kind === 'research' || kind === 'general') {
      // Both kinds ran a search. Whichever one came back empty, the model is now
      // answering with nothing in front of it and has to be told so. Restricting this
      // line to 'research' left every general question silently unconstrained.
      systemParts.push('No sources were retrieved. Do not make research claims, and do not state anything about what a compound does, how it works, its effects or its safety. Say plainly that you found nothing to go on.');
    }

    if (maths) {
      systemParts.push('');
      systemParts.push(
        maths.ok
          ? 'ARITHMETIC ALREADY COMPUTED BY THE APPLICATION. These numbers come from the same ' +
            'calculator the app uses. Report them as given. Do not recompute them, do not round ' +
            'them differently, and do not present a number that is not here:\n' + JSON.stringify(maths, null, 2) +
            (maths.defaultsFrom ? '\nSome values were filled from the published pen guide defaults for ' + maths.defaultsFrom + '. Say which values you assumed.' : '') +
            /* The application no longer substitutes a dose, so when none was stated there
               is no `dose` block above and the gap is now the model's to fill or refuse.
               Saying nothing here would hand it exactly the invitation the code just
               stopped taking: the reply reads as a reconstitution answer with an amount
               conspicuously missing from it. Named explicitly, and paired with what the
               model CAN offer, so the answer is still useful rather than a dead end. */
            (maths.inputSources && maths.inputSources.doseMg === 'not stated'
              ? '\nThe user did not state a dose, so none was assumed and none was computed. ' +
                'Report the concentration and the mg per click, which is what was asked. Do not ' +
                'supply an amount to inject, a starting point, a typical value or a range, and do ' +
                'not work one back from the numbers above. If they want clicks for a specific ' +
                'amount, say they can give you that amount and you will convert it.'
              : '')
          : 'The user asked a reconstitution question but did not give enough to compute it. ' +
            'Missing: ' + maths.missing.join(', ') + '. Ask for exactly that. Do not guess the numbers.' +
            /* Without this the model is told what is missing but not why nothing was
               substituted, and the published panel is in its own training and in the
               retrieved sources. Told only "ask for the vial strength", the helpful move
               is to add "the panel says 5 mg" and hand back the contested figure the
               substitution was withheld to avoid. So the reason travels with the gap. */
            (maths.disputed
              ? ' There IS a published panel for ' + maths.disputed.name + ', and it was ' +
                'deliberately not used, because NovaPeptides publishes two figures for this ' +
                'product that contradict each other. ' + maths.disputed.detail + ' Tell the user ' +
                'that plainly, in one sentence, and ask them to read the strength off the vial ' +
                'they are actually holding. Do not repeat either disputed figure as the answer, ' +
                'do not pick one, and do not compute anything from one.'
              : '')
      );
    }

    if (kind === 'app_help') {
      systemParts.push('');
      systemParts.push('HOW THIS APPLICATION WORKS. Answer from this and nothing else. If it is not covered here, say you are not sure and suggest they check Settings.\n' + APP_FACTS);
    }

    if (userContext) {
      systemParts.push('');
      systemParts.push(
        'THE USER ASKED YOU TO LOOK AT THEIR LOG FOR THIS MESSAGE. This is their own data, ' +
        'summarised. You may describe it back to them. You may NOT use it to suggest a ' +
        'change to what they are doing:\n' + JSON.stringify(userContext.shared, null, 2)
      );
    } else {
      systemParts.push('');
      systemParts.push('You have not been given any of this user\'s logged data. If the question needs it, say that they can tick "use my log" on the message.');
    }

    // ---- 6. thread history -------------------------------------------------
    const history = [];
    if (threadId) {
      const prior = await db.docs.list('ai_messages', c.ctx.id, {
        where: { threadId: threadId }, limit: 12, orderKey: 'at', ascending: true
      });
      prior.slice(-8).forEach(function (m) {
        if (m.role === 'user' || m.role === 'assistant') {
          history.push({ role: m.role, content: String(m.text || '').slice(0, 4000) });
        }
      });
    }
    /* The retrieved sources, as a user turn of their own.

       Placed AFTER the thread history and BEFORE the question, so the model reads the
       evidence as the immediate context for what is being asked rather than as part of
       an earlier exchange. Its own turn rather than a prefix on the question, so that a
       source cannot run on into the user's sentence and be read as something they said.

       This is the boundary the fence was always described as having. See the note where
       fenceTurn is set. */
    if (fenceTurn) history.push({ role: 'user', content: fenceTurn });
    history.push({ role: 'user', content: question });

    // ---- 7. call ------------------------------------------------------------
    const system = systemParts.join('\n');

    /* Last look before the trusted channel leaves this process.

       The separation above is the injection defence, and a defence that depends on
       someone remembering which array to push into is a defence with a short life. This
       is the same rule written so that breaking it stops the request instead of quietly
       changing what the model is told to trust.

       Refused rather than degraded. Every other failure on this route has a sensible
       reduced answer, but there is no reduced version of "we sent third-party text to
       the model as though we had written it ourselves", and an answer produced under
       that condition is exactly the answer that should not be shown to anyone. */
    const systemCheck = guard.checkSystemPrompt(system, fence);
    if (!systemCheck.ok) {
      console.error('[nova] REFUSED: ' + systemCheck.reason + '. Retrieved text reached the system prompt. This is a build fault, not a user fault.');
      return c.fail(500, 'internal_safety_check', 'Nova could not answer that safely just now. Nothing has been saved.');
    }

    let reply;
    try {
      reply = await callClaude(system, history);
    } catch (e) {
      // The key must never appear in a log line or a response. Only the error name and a
      // short upstream detail are recorded.
      console.error('[nova] model call failed:', e.message, (e.detail || '').slice(0, 200));
      return c.fail(502, 'model_unavailable', 'Nova could not be reached just now. Nothing has been saved. Try again shortly.');
    }

    if (!reply.text) {
      return c.fail(502, 'empty_response', 'Nova returned an empty answer. Nothing has been saved.');
    }

    // ---- 8. screen the answer ----------------------------------------------
    let answer = reply.text;
    let outputBlocked = false;
    const outScreen = guard.screenOutput(answer);
    if (!outScreen.clean) {
      // This should not happen. If it does, the governing prompt has been eroded and that
      // is worth an alarming log line, not a quiet substitution.
      console.error('[nova] OUTPUT SCREEN FIRED. pattern=' + outScreen.pattern);
      answer = outScreen.replacement;
      outputBlocked = true;
    }

    // ---- 9. verify citations ------------------------------------------------
    const verified = verifyCitations(answer, retrieved.sources);
    // Two findings, two log lines. `clean` now covers both, so logging "markers removed"
    // whenever it is false would report a removal that did not happen every time the
    // narrative pass was the only one to fire.
    if (verified.invented.length) {
      console.error('[nova] fabricated citation markers removed:', verified.invented.join(', '));
    }
    if (verified.unattributed.length) {
      console.error('[nova] unattributed study claims flagged:', verified.unattributed.length);
    }
    answer = verified.text;

    const cited = [];
    retrieved.sources.forEach(function (s, i) {
      if (answer.indexOf('[' + (i + 1) + ']') !== -1) cited.push(Object.assign({ n: i + 1 }, s));
    });

    // ---- 10. persist and return ---------------------------------------------
    const saved = await persist(c.ctx.id, threadId, question, answer, {
      sources: cited,
      sharedLog: !!userContext,
      kind: kind,
      outputBlocked: outputBlocked,
      citationsRemoved: verified.invented,
      citationsUnverified: verified.unattributed
    });

    c.json(200, {
      threadId: saved.threadId,
      messageId: saved.messageId,
      answer: answer,
      kind: kind,
      sources: cited,
      // Everything retrieved, so the user can see what was searched and read the ones
      // the answer did not use. Retrieval is not hidden.
      retrieved: retrieved.sources.map(function (s, i) { return Object.assign({ n: i + 1, usedInAnswer: cited.some(function (x) { return x.n === i + 1; }) }, s); }),
      searched: retrieved.searched,
      upstreamFailures: retrieved.failures,
      computed: maths && maths.ok ? maths : null,
      sharedFromYourLog: userContext ? userContext.disclosure : null,
      warnings: [].concat(
        outputBlocked ? ['That answer was blocked by the safety screen and replaced.'] : [],
        verified.invented.length ? ['A reference that was not in the retrieved sources was removed from the answer.'] : [],
        retrieved.failures.length ? [retrieved.failures.join(' and ') + ' could not be reached, so the search was incomplete.'] : []
      ),
      modelCalled: true,
      model: MODEL
    });
  }, { max: 20, windowMs: 60000 });

  // Feedback on an answer. Worth having because the citation checker firing, or a user
  // reporting a wrong answer, is the signal that the prompt needs work.
  route('POST', '/api/nova/feedback', 'user', async function (c) {
    const messageId = v.str(c.body.messageId, 'messageId', { max: 64 });
    const rating = v.oneOf(c.body.rating, 'rating', ['helpful', 'unhelpful', 'wrong', 'unsafe']);
    const comment = v.note(c.body.comment, 'comment', 1000);
    const updated = await db.docs.update('ai_messages', c.ctx.id, messageId, {
      feedback: { rating: rating, comment: comment, at: new Date().toISOString() }
    });
    if (!updated) return c.fail(404, 'not_found', 'That message does not exist.');
    if (rating === 'unsafe' || rating === 'wrong') {
      console.error('[nova] answer reported as ' + rating + ' (message ' + messageId + ')');
    }
    c.json(200, { status: 'ok' });
  });
};

// ------------------------------------------------------------------ storage

/* `at` is the sort key for both readers of a thread: the history handed to the model on
   the next turn (step 6 of the route) and the transcript GET /api/nova/threads/:id draws.
   persist() writes the question and the answer back to back once the model has already
   replied, so without a clamp the two stamps land in the same millisecond most of the
   time. db.js then breaks the tie on created_at, which is also tied, and finally on a
   random uuid. Measured on this build over 25 threads of 4 turns, before the clamp:

     message pairs sharing one millisecond : 82/100
     transcripts out of order              : 23/25
     model histories out of order          : 52

   So this was the ordinary case, not a rarity, and the failure is not cosmetic: the model
   was handed its own answer before the question it answered, which is a different
   conversation from the one that took place.

   The remedy is to make `at` strictly increasing within a thread rather than to add a
   `seq` field alongside it. A new field would be ordered as text (`data->>'seq'`), so it
   would need zero padding to sort numerically past nine, and on any row written before
   this change it is simply absent: a missing key sorts first on the file driver
   (String(undefined || '') is '') and last on Postgres, where ORDER BY ... ASC is NULLS
   LAST by default. There is no migration machinery in this codebase to backfill old rows,
   so that divergence would be permanent and invisible. Clamping a field every row already
   carries has neither problem.

   What it costs is that a stamp can run ahead of the wall clock, by at most one
   millisecond per message in the thread. A timestamp a few milliseconds early is a far
   smaller untruth than a transcript in the wrong order.

   An unparseable or missing previous stamp falls through to the clock rather than
   throwing. Refusing to store a message because the thread's own bookkeeping is corrupt
   would lose the answer the user is waiting on, and the clock is right in every case
   except the one this function exists to fix. */
function nextStamp(previousIso) {
  const now = Date.now();
  const prev = Date.parse(previousIso);
  return new Date(Number.isFinite(prev) && prev >= now ? prev + 1 : now).toISOString();
}

async function persist(userId, threadId, question, answer, meta) {
  let thread = threadId ? await db.docs.get('ai_threads', userId, threadId) : null;
  if (!thread) {
    thread = await db.docs.insert('ai_threads', userId, {
      title: question.slice(0, 80),
      startedAt: new Date().toISOString(),
      lastAt: new Date().toISOString(),
      messageCount: 0
    });
  }

  // Strictly after the last message already in this thread, and strictly after each
  // other. The reasoning is on nextStamp.
  const userAt = nextStamp(thread.lastAt);
  const assistantAt = nextStamp(userAt);

  await db.docs.insert('ai_messages', userId, {
    threadId: thread.id, role: 'user', text: question, at: userAt
  });
  const assistantMessage = await db.docs.insert('ai_messages', userId, {
    threadId: thread.id,
    role: 'assistant',
    text: answer,
    at: assistantAt,
    sources: (meta && meta.sources) || [],
    refused: !!(meta && meta.refused),
    refusalKind: (meta && meta.refusalKind) || null,
    noEvidence: !!(meta && meta.noEvidence),
    sharedLog: !!(meta && meta.sharedLog),
    outputBlocked: !!(meta && meta.outputBlocked),
    citationsRemoved: (meta && meta.citationsRemoved) || [],
    citationsUnverified: (meta && meta.citationsUnverified) || []
  });

  /* lastAt carries the clamp forward. Stamping it with a fresh `new Date()` would drop
     the chain: the next turn would compare against a wall-clock reading rather than
     against the last message actually written, and two turns inside one millisecond
     would tie again. It is also now exactly true, which it was not before: lastAt is
     the time of the last message in the thread. */
  await db.docs.update('ai_threads', userId, thread.id, {
    lastAt: assistantAt,
    messageCount: (thread.messageCount || 0) + 2
  });

  return { threadId: thread.id, messageId: assistantMessage.id };
}

module.exports.verifyCitations = verifyCitations;
module.exports.classify = classify;
module.exports.needsEvidence = needsEvidence;
module.exports.nextStamp = nextStamp;
module.exports.computeMaths = computeMaths;
module.exports.extractQuantities = extractQuantities;
module.exports.detectPeptides = detectPeptides;
module.exports.describeShared = describeShared;
// Exported for the suite: APP_FACTS is what the model is told to trust ABOUT THE APP
// over its own guesswork, so a false line here is repeated in a confident voice and
// reworded every time, which is exactly the kind of claim no grep would ever find.
module.exports.APP_FACTS = APP_FACTS;
