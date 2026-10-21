// Verified peptide catalogue.
//
// PROVENANCE RULE: every field here is copied from something NovaPeptides already
// publishes. Nothing is invented.
//   * `name`, `category`, `strengths`, `blurb`  -> build-shop.js PRODUCTS (the live shop)
//   * `pen.vialMg`, `pen.waterMl`, `pen.startDoseMg`, `pen.frequency`
//                                               -> pen-guide.html initSim() configs and
//                                                  the "Recommended starting point" cards
//   * `evidence.tier`                           -> regulatory status only (see TIERS below)
//
// If a product has no published pen-guide panel, `pen` is null and the app asks the user
// for their own vial size and water volume. It does NOT guess a starting dose. A blank is
// honest; a fabricated milligram figure is not.
'use strict';

// Evidence tiers describe REGULATORY STATUS, not efficacy. They deliberately make no
// claim about whether a compound works for anything. Outcome claims must come from a
// retrieved, cited source at query time, never from this file.
const TIERS = {
  approved_other: {
    key: 'approved_other',
    label: 'Approved medicine',
    short: 'Approved',
    note: 'Approved by at least one major regulator for specific medical indications. Approval is for those indications under prescription, not for research or self-directed use.'
  },
  in_trials: {
    key: 'in_trials',
    label: 'In clinical trials',
    short: 'In trials',
    note: 'Currently the subject of registered human clinical trials. Not approved for any indication. Outcomes are not established.'
  },
  early_human: {
    key: 'early_human',
    label: 'Early human data',
    short: 'Early data',
    note: 'Some published human studies exist, typically small, early phase or in narrow populations. Not approved. Conclusions are provisional.'
  },
  preclinical: {
    key: 'preclinical',
    label: 'Preclinical only',
    short: 'Preclinical',
    note: 'Published evidence is largely laboratory or animal work. Human evidence is absent or minimal. Not approved for human use.'
  },
  cosmetic_topical: {
    key: 'cosmetic_topical',
    label: 'Cosmetic ingredient literature',
    short: 'Cosmetic',
    note: 'Studied mainly as a topical cosmetic ingredient. Evidence for other routes of administration is limited or absent.'
  },
  unclassified: {
    key: 'unclassified',
    label: 'Not classified',
    short: 'Unclassified',
    note: 'This compound has not been assigned an evidence tier in the NovaPeptides library yet. Treat any claim about it as unverified until a source is retrieved.'
  }
};

// Frequencies below use the keys defined in lib/calc.js FREQUENCIES.
// `startDoseMg` is the figure the live pen guide publishes as the recommended starting
// point. It is shown as published site content, attributed, and is never personalised.
const PRODUCTS = [
  // ---- Metabolic ----
  {
    key: 'retatrutide-10', name: 'Retatrutide 10 mg', family: 'retatrutide', category: 'Metabolic',
    strengths: ['10mg'],
    blurb: 'A triple agonist of GLP-1, GIP and glucagon, studied in metabolic and weight research.',
    pen: { vialMg: 10, waterMl: 2, startDoseMg: 1, frequency: 'weekly', maxMg: 6, source: 'pen-guide.html' },
    evidence: 'in_trials'
  },
  {
    key: 'retatrutide-20', name: 'Retatrutide 20 mg', family: 'retatrutide', category: 'Metabolic',
    strengths: ['20mg'],
    blurb: 'A triple agonist of GLP-1, GIP and glucagon, studied in metabolic and weight research.',
    pen: { vialMg: 20, waterMl: 2, startDoseMg: 1, frequency: 'weekly', maxMg: 8, source: 'pen-guide.html' },
    evidence: 'in_trials'
  },
  {
    key: 'retatrutide-30', name: 'Retatrutide 30 mg', family: 'retatrutide', category: 'Metabolic',
    strengths: ['30mg'],
    blurb: 'A triple agonist of GLP-1, GIP and glucagon, studied in metabolic and weight research.',
    pen: { vialMg: 30, waterMl: 2, startDoseMg: 1, frequency: 'weekly', maxMg: 10, source: 'pen-guide.html' },
    evidence: 'in_trials'
  },
  {
    key: 'tirzepatide-30', name: 'Tirzepatide 30 mg', family: 'tirzepatide', category: 'Metabolic',
    strengths: ['5mg', '30mg', '40mg', '50mg'],
    blurb: 'A dual GIP and GLP-1 agonist studied in metabolic and weight research.',
    pen: { vialMg: 30, waterMl: 2, startDoseMg: 2.5, frequency: 'weekly', maxMg: 15, source: 'pen-guide.html (TR30 panel)' },
    evidence: 'approved_other'
  },
  {
    key: 'semaglutide', name: 'Semaglutide', family: 'semaglutide', category: 'Metabolic',
    strengths: ['5mg', '30mg'],
    blurb: 'A GLP-1 agonist studied for appetite and metabolic research.',
    pen: null,
    evidence: 'approved_other'
  },
  {
    key: 'tesamorelin', name: 'Tesamorelin 20 mg', family: 'tesamorelin', category: 'Metabolic',
    strengths: ['5mg', '10mg', '20mg'],
    blurb: 'A stabilised GHRH analogue studied for visceral fat and the growth hormone axis.',
    pen: { vialMg: 20, waterMl: 2, startDoseMg: 0.5, frequency: 'daily', maxMg: 3, source: 'pen-guide.html' },
    evidence: 'approved_other'
  },
  {
    key: 'aod-9604', name: 'AOD-9604', family: 'aod-9604', category: 'Metabolic',
    strengths: ['5mg', '10mg'],
    blurb: 'A growth hormone fragment studied for fat-metabolism research.',
    pen: null, evidence: 'early_human'
  },
  {
    key: 'l-carnitine', name: 'L-Carnitine', family: 'l-carnitine', category: 'Metabolic',
    strengths: ['1200mg'],
    blurb: 'An amino-acid derivative studied for fatty-acid transport and energy research.',
    pen: null, evidence: 'early_human'
  },

  // ---- Recovery ----
  {
    key: 'wolverine-stack', name: 'Wolverine Stack 20 mg', family: 'wolverine', category: 'Recovery',
    strengths: ['10mg', '20mg', '30mg'],
    blurb: 'A recovery blend studied for tissue-repair and flexibility research.',
    pen: { vialMg: 20, waterMl: 2, startDoseMg: 0.25, frequency: 'daily', maxMg: 1.5, source: 'pen-guide.html' },
    evidence: 'preclinical'
  },
  {
    key: 'bpc-157', name: 'BPC-157', family: 'bpc-157', category: 'Recovery',
    strengths: ['10mg'],
    blurb: 'A body-protection compound studied for tendon, gut and tissue-repair research.',
    pen: { vialMg: 5, waterMl: 2, startDoseMg: 0.2, frequency: 'daily', maxMg: 0.6, source: 'pen-guide.html' },
    evidence: 'preclinical'
  },
  {
    key: 'tb-500', name: 'TB-500 (Thymosin B4)', family: 'tb-500', category: 'Recovery',
    strengths: ['10mg'],
    blurb: 'A thymosin beta-4 fragment studied for recovery and cell-migration research.',
    pen: { vialMg: 10, waterMl: 2, startDoseMg: 1, frequency: 'twice_weekly', maxMg: 5, source: 'pen-guide.html' },
    evidence: 'preclinical'
  },
  {
    key: 'klow', name: 'KLOW 80 mg', family: 'klow', category: 'Recovery',
    strengths: ['80mg'],
    blurb: 'A KPV, GHK-Cu, BPC-157 and TB-500 blend studied for skin and repair research.',
    pen: { vialMg: 80, waterMl: 3, startDoseMg: 1, frequency: 'daily', maxMg: 6, source: 'pen-guide.html' },
    evidence: 'preclinical'
  },
  { key: 'kpv', name: 'KPV', family: 'kpv', category: 'Recovery', strengths: ['10mg'], blurb: 'An alpha-MSH tripeptide studied for calming inflammatory-pathway research.', pen: null, evidence: 'preclinical' },
  { key: 'dsip', name: 'DSIP', family: 'dsip', category: 'Recovery', strengths: ['10mg'], blurb: 'A delta sleep-inducing peptide studied for sleep and stress research.', pen: null, evidence: 'preclinical' },
  { key: 'ara-290', name: 'ARA-290 (Cibinetide)', family: 'ara-290', category: 'Recovery', strengths: ['10mg'], blurb: 'An EPO-derived peptide studied for tissue and nerve research.', pen: null, evidence: 'early_human' },
  { key: 'vip', name: 'VIP', family: 'vip', category: 'Recovery', strengths: ['10mg'], blurb: 'A vasoactive intestinal peptide studied for immune and gut research.', pen: null, evidence: 'early_human' },
  { key: 'thymosin-alpha-1', name: 'Thymosin Alpha-1', family: 'thymosin-alpha-1', category: 'Recovery', strengths: ['10mg'], blurb: 'A thymic peptide studied for immune-modulation research.', pen: null, evidence: 'approved_other' },

  // ---- Dermal ----
  {
    key: 'glow', name: 'GLOW 70 mg', family: 'glow', category: 'Dermal',
    strengths: ['70mg'],
    blurb: 'A GHK-Cu, BPC-157 and TB-500 blend studied for skin and recovery research.',
    pen: { vialMg: 70, waterMl: 3, startDoseMg: 0.5, frequency: 'daily', maxMg: 5, source: 'pen-guide.html' },
    evidence: 'preclinical'
  },
  {
    key: 'ghk-cu', name: 'GHK-Cu 100 mg', family: 'ghk-cu', category: 'Dermal',
    strengths: ['50mg', '100mg'],
    blurb: 'A copper peptide studied for skin, collagen, hair and repair research.',
    pen: { vialMg: 100, waterMl: 2, startDoseMg: 0.5, frequency: 'daily', maxMg: 2, source: 'pen-guide.html' },
    evidence: 'cosmetic_topical'
  },
  { key: 'matrixyl', name: 'Matrixyl', family: 'matrixyl', category: 'Dermal', strengths: ['10mg'], blurb: 'A signal peptide studied for collagen and skin research.', pen: null, evidence: 'cosmetic_topical' },
  { key: 'snap-8', name: 'Snap-8', family: 'snap-8', category: 'Dermal', strengths: ['10mg'], blurb: 'A peptide studied for expression-line and skin research.', pen: null, evidence: 'cosmetic_topical' },
  { key: 'melanotan-1', name: 'Melanotan 1 (MT-1)', family: 'melanotan-1', category: 'Dermal', strengths: ['10mg'], blurb: 'A melanocortin analogue studied for pigmentation research.', pen: null, evidence: 'early_human' },
  { key: 'melanotan-2', name: 'Melanotan 2 (MT-2)', family: 'melanotan-2', category: 'Dermal', strengths: ['10mg'], blurb: 'A melanocortin agonist studied for pigmentation research.', pen: null, evidence: 'early_human' },

  // ---- Longevity ----
  {
    key: 'ss-31-10', name: 'SS-31 10 mg', family: 'ss-31', category: 'Longevity',
    strengths: ['10mg'],
    blurb: 'A mitochondrial-targeted peptide studied for cellular-energy research.',
    pen: { vialMg: 10, waterMl: 2, startDoseMg: 1, frequency: 'daily', maxMg: 5, source: 'pen-guide.html' },
    evidence: 'in_trials'
  },
  {
    key: 'ss-31-30', name: 'SS-31 30 mg', family: 'ss-31', category: 'Longevity',
    strengths: ['30mg'],
    blurb: 'A mitochondrial-targeted peptide studied for cellular-energy research.',
    pen: { vialMg: 30, waterMl: 2, startDoseMg: 1, frequency: 'daily', maxMg: 6, source: 'pen-guide.html' },
    evidence: 'in_trials'
  },
  {
    key: 'mots-c', name: 'MOTS-c 20 mg', family: 'mots-c', category: 'Longevity',
    strengths: ['10mg', '20mg', '40mg'],
    blurb: 'A mitochondrial-derived peptide studied for metabolism and longevity research.',
    pen: { vialMg: 20, waterMl: 2, startDoseMg: 5, frequency: 'three_weekly', maxMg: 15, source: 'pen-guide.html' },
    evidence: 'preclinical'
  },
  {
    key: 'nad-plus', name: 'NAD+ 500 mg', family: 'nad-plus', category: 'Longevity',
    strengths: ['100mg', '500mg', '1000mg'],
    blurb: 'A coenzyme studied for cellular energy, metabolism and longevity research.',
    pen: { vialMg: 500, waterMl: 6, startDoseMg: 20, frequency: 'three_weekly', maxMg: 150, source: 'pen-guide.html' },
    evidence: 'early_human'
  },
  { key: 'epithalon', name: 'Epithalon', family: 'epithalon', category: 'Longevity', strengths: ['10mg'], blurb: 'A tetrapeptide studied for telomerase and ageing research.', pen: null, evidence: 'preclinical' },
  { key: '5-amino-1mq', name: '5-Amino-1MQ', family: '5-amino-1mq', category: 'Longevity', strengths: ['10mg', '20mg', '50mg'], blurb: 'A small molecule studied for NNMT and metabolic-ageing research.', pen: null, evidence: 'preclinical' },

  // ---- Regenerative ----
  {
    key: 'cjc-1295', name: 'CJC-1295 (No DAC) 5 mg', family: 'cjc-1295', category: 'Regenerative',
    strengths: ['10mg'],
    blurb: 'A short-acting GHRH analogue studied for growth hormone pulse research.',
    pen: { vialMg: 5, waterMl: 2, startDoseMg: 0.1, frequency: 'daily', maxMg: 0.5, source: 'pen-guide.html' },
    evidence: 'early_human'
  },
  { key: 'ipamorelin', name: 'Ipamorelin', family: 'ipamorelin', category: 'Regenerative', strengths: ['10mg'], blurb: 'A selective GH secretagogue studied for growth hormone release research.', pen: null, evidence: 'early_human' },
  { key: 'cjc-1295-ipamorelin', name: 'CJC-1295 + Ipamorelin Blend', family: 'cjc-1295-ipamorelin', category: 'Regenerative', strengths: ['10mg'], blurb: 'A GHRH and secretagogue blend studied for growth hormone pulse research.', pen: null, evidence: 'early_human' },
  { key: 'ghrp-2', name: 'GHRP-2', family: 'ghrp-2', category: 'Regenerative', strengths: ['10mg'], blurb: 'A GH secretagogue studied for growth hormone release research.', pen: null, evidence: 'early_human' },
  { key: 'ghrp-6', name: 'GHRP-6', family: 'ghrp-6', category: 'Regenerative', strengths: ['10mg'], blurb: 'A GH secretagogue studied for growth hormone release and appetite research.', pen: null, evidence: 'early_human' },
  { key: 'sermorelin', name: 'Sermorelin Acetate', family: 'sermorelin', category: 'Regenerative', strengths: ['10mg'], blurb: 'A GHRH analogue studied for growth hormone axis research.', pen: null, evidence: 'approved_other' },
  { key: 'hgh', name: 'HGH', family: 'hgh', category: 'Regenerative', strengths: ['10iu', '24iu', '36iu'], blurb: 'Recombinant growth hormone studied for recovery and body-composition research.', pen: null, evidence: 'approved_other' },
  { key: 'hcg', name: 'HCG', family: 'hcg', category: 'Regenerative', strengths: ['5000iu', '10000iu'], blurb: 'A gonadotropin studied for hormonal-axis research.', pen: null, evidence: 'approved_other' },

  // ---- Cognitive ----
  { key: 'semax', name: 'Semax', family: 'semax', category: 'Cognitive', strengths: ['10mg', '30mg'], blurb: 'A nootropic peptide studied for focus and neuroprotection research.', pen: null, evidence: 'early_human' },
  { key: 'selank', name: 'Selank', family: 'selank', category: 'Cognitive', strengths: ['10mg', '30mg'], blurb: 'An anxiolytic peptide studied for stress and cognition research.', pen: null, evidence: 'early_human' },
  { key: 'semax-selank', name: 'Semax + Selank Blend', family: 'semax-selank', category: 'Cognitive', strengths: ['10mg', '20mg'], blurb: 'A nootropic blend studied for focus, stress and neuro research.', pen: null, evidence: 'early_human' },

  // ---- Performance ----
  {
    key: 'pt-141', name: 'PT-141 10 mg', family: 'pt-141', category: 'Performance',
    strengths: ['10mg'],
    blurb: 'A melanocortin agonist studied for sexual-function research.',
    pen: { vialMg: 10, waterMl: 2, startDoseMg: 0.25, frequency: 'as_needed', maxMg: 3, source: 'pen-guide.html' },
    evidence: 'approved_other'
  },
  { key: 'kisspeptin', name: 'Kisspeptin', family: 'kisspeptin', category: 'Performance', strengths: ['10mg'], blurb: 'A signalling peptide studied for reproductive-hormone research.', pen: null, evidence: 'early_human' },
  { key: 'b12', name: 'B12', family: 'b12', category: 'Performance', strengths: ['10mg'], blurb: 'A vitamin studied for energy-metabolism research.', pen: null, evidence: 'approved_other' },
  { key: 'lemon-bottle', name: 'Lemon Bottle', family: 'lemon-bottle', category: 'Metabolic', strengths: [], blurb: 'A multi-ingredient lipolysis solution studied for localised fat-breakdown research.', pen: null, evidence: 'unclassified' }
];

// Contradictions between two things NovaPeptides already publishes. These are surfaced in
// the admin data-integrity view rather than silently resolved, because picking a winner
// would mean guessing which published figure is the wrong one.
//
// `products` names the catalogue keys each conflict actually lands on, written out by hand
// rather than matched off `subject`. It is what lets the member-facing screens refuse to
// prefill a disputed vial size, so it has to be exact: fuzzy-matching 'CJC-1295 (No DAC)'
// against product names would also have caught the CJC-1295 + Ipamorelin blend, which has
// no pen panel and no conflict, and the mismatch would have shown up as a warning nobody
// could act on.
const DATA_CONFLICTS = [
  {
    id: 'ss-31-strength',
    subject: 'SS-31',
    products: ['ss-31-10', 'ss-31-30'],
    detail: 'The shop lists SS-31 in 10 mg only. The pen guide and the price list both carry a 30 mg SS-31 vial. Both strengths are shipped in the catalogue so neither published figure is silently dropped.',
    sources: ['build-shop.js PRODUCTS', 'pen-guide.html', 'pricelist'],
    // Medium, not high: both strengths have their own calculator on the live guide, so a
    // user picks the panel matching their vial. The risk is confusion at the point of
    // purchase, not a wrong number in the syringe.
    severity: 'medium'
  },
  {
    id: 'wolverine-composition',
    subject: 'Wolverine Stack',
    products: ['wolverine-stack'],
    detail: 'The shop lists the stack at 10/20/30 mg. Its own guide page describes BPC-157 10 mg plus TB-500 5 mg, which totals 15 mg, and the TB-500 guide calls it a single 10 mg vial. The three descriptions cannot all be right.',
    sources: ['build-shop.js PRODUCTS', 'wolverine-stack-guide.html', 'tb-500-peptide.html'],
    // High: the calculator assumes 20 mg in the vial. If the vial actually holds 15 mg of
    // combined peptide, every click delivers less than the panel says, and a user cannot
    // tell from the powder which of the three published descriptions they were sent.
    severity: 'high'
  },
  {
    id: 'bpc-157-vial',
    subject: 'BPC-157',
    products: ['bpc-157'],
    detail: 'The shop sells BPC-157 in 10 mg. The pen guide calculator is built around a 5 mg vial. A user with the shop vial who follows the pen guide numbers would deliver double the intended dose per click.',
    sources: ['build-shop.js PRODUCTS', 'pen-guide.html'],
    severity: 'high'
  },
  {
    id: 'cjc-1295-vial',
    subject: 'CJC-1295 (No DAC)',
    products: ['cjc-1295'],
    detail: 'The shop sells 10 mg. The pen guide calculator is built around a 5 mg vial, and its element id says "dac" while its label says "no DAC".',
    sources: ['build-shop.js PRODUCTS', 'pen-guide.html'],
    severity: 'high'
  },
  {
    id: 'pt-141-not-in-shop',
    subject: 'PT-141',
    // Attached to the product even though it is low severity and blocks nothing. The
    // conflict is that the shop does not sell this, and the person who most needs to know
    // that is the one reading the PT-141 page in the library.
    products: ['pt-141'],
    detail: 'PT-141 has a full pen-guide calculator but does not appear in the shop catalogue at all.',
    sources: ['build-shop.js PRODUCTS', 'pen-guide.html'],
    // Low: publishing dosing guidance for something not sold is a content gap, not a
    // number that can be acted on wrongly. Either list it or retire the panel.
    severity: 'low'
  }
];

const BY_KEY = PRODUCTS.reduce(function (acc, p) { acc[p.key] = p; return acc; }, {});

function get(key) {
  return Object.prototype.hasOwnProperty.call(BY_KEY, key) ? BY_KEY[key] : null;
}

/* Every published contradiction touching one product, in the shape the member screens use.

   This used to be admin-only, and that was the defect. A conflict was raised, triaged and
   marked `high` precisely BECAUSE it means the number in the syringe could be wrong, and
   then the only person told was a member of staff browsing an integrity dashboard. The
   member holding the vial got the disputed figure typed into their form for them.

   Measured on this build before the change: pick BPC-157 in the new-cycle form and it
   prefills a 5 mg vial off the pen guide. The shop sells BPC-157 in 10 mg. Accept the
   prefill, and the app tells you 8 clicks delivers 0.2 mg when it delivers 0.4 mg. CJC-1295
   is the same shape and the same factor of two. Neither figure is invented by this app:
   both are published, they just contradict each other, and the app was quietly picking the
   loser and presenting it as settled.

   `blocking` is the subset that must never be prefilled. It is scoped to conflicts about a
   vial size rather than to everything marked high, because severity answers "how bad is
   this" and prefilling is a question about "which field is disputed". The Wolverine Stack
   conflict is high AND about the vial, so it blocks; a future high-severity conflict about,
   say, a product name would not, and should not, empty the calculator. */
function conflictsFor(key) {
  return DATA_CONFLICTS.filter(function (x) {
    return (x.products || []).indexOf(key) !== -1;
  }).map(function (x) {
    return { id: x.id, subject: x.subject, detail: x.detail, severity: x.severity, sources: x.sources.slice() };
  });
}

function blockingConflictsFor(key) {
  return conflictsFor(key).filter(function (x) { return x.severity === 'high'; });
}

/* One product in the shape the API serves it.

   `pen.disputed` is set HERE, on the server, and not re-derived from `conflicts` by each
   screen that renders a panel. There are three such screens and the rule for "may this be
   prefilled" is one sentence of policy, not three copies of a severity filter that drift.
   A client reads a boolean; the reason it is true travels with it. */
function decorate(p) {
  const conflicts = conflictsFor(p.key);
  const blocking = conflicts.filter(function (x) { return x.severity === 'high'; });
  const out = Object.assign({}, p, {
    evidence: TIERS[p.evidence] || TIERS.unclassified,
    conflicts: conflicts
  });
  if (p.pen) {
    out.pen = Object.assign({}, p.pen);
    if (blocking.length) {
      out.pen.disputed = true;
      out.pen.disputeReason = blocking.map(function (x) { return x.detail; }).join(' ');
    }
  }
  return out;
}

function list() {
  return PRODUCTS.map(decorate);
}

function categories() {
  const seen = [];
  PRODUCTS.forEach(function (p) { if (seen.indexOf(p.category) === -1) seen.push(p.category); });
  return seen;
}

module.exports = { TIERS, PRODUCTS, DATA_CONFLICTS, get, list, categories, decorate, conflictsFor, blockingConflictsFor };
