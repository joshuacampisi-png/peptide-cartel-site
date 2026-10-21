/* =====================================================================
   build-springstack.js: the Spring Energy Stack landing page
   (spring-energy-stack.html). A fully custom, spring-themed conversion LP
   for the NAD+ 100mg + MOTS-C 10mg + SS-31 10mg bundle at 30% off ($300 -> $210).

   Compliance: RESEARCH-USE-ONLY throughout. Every compound is described only by
   what it IS and what it is STUDIED for (no benefit-to-a-person claims, no dosing,
   no protocol). Copy from a research + compliance workflow (2026-09-22). Trust is
   real and verifiable (Novagen CoA purity per vial). Australian English, zero
   em/en dashes. The bundle SKU (spring-energy-stack, $210) is defined in
   api/commerce/catalogue.js and added to cart with data-add data-id.

   Run: node build-springstack.js
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const SITE = 'https://www.novapeptidesaustralia.com';
const SLUG = 'spring-energy-stack.html';
const URL = SITE + '/' + SLUG;
const ENQUIRE = "Hi NovaPeptides, I'd like to ask about the Spring Energy Stack.";
const NOW = 210, WAS = 300, SAVE = 90, KIT = 95; // matches the Spring poster ($300 -> $210, 30% off). See note to Josh re: ACCC $300 anchor.
const STACK_ID = 'spring-energy-stack', KIT_ID = 'full-kit-addon';
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

/* Copy from the research + compliance workflow (2026-09-22), SS-31 FDA line softened.
   Research-framed only: what each compound IS and is STUDIED for, no benefit/dosing. */
const COPY = {
  "heroHeadline": "The Spring Energy Stack: Three Peptides at the Frontier of Cellular-Energy Research",
  "heroSubhead": "NAD+, MOTS-c and SS-31, curated into one research kit built around the mitochondrion, the cell's energy engine. Each batch carries a verified Novagen Certificate of Analysis you can open on the lab's own register. Dispatched from Australia. Save 30% this spring, was $300, now $210. For laboratory and research use only.",
  "whatIsIt": "The Spring Energy Stack brings together three of the most intensely studied compounds in cellular-energy and mitochondrial science, curated into a single research kit. NAD+ is the coenzyme that virtually all of a cell's energy chemistry runs through. MOTS-c is a peptide encoded inside mitochondrial DNA itself, investigated as a signal in the AMPK energy-homeostasis pathway. SS-31 is a mitochondria-targeted tetrapeptide studied for how it associates with cardiolipin, the lipid that shapes the cristae where the cell's energy machinery sits. Three compounds, one shared frontier, assembled so a lab can run these convergent energy pathways side by side. Every vial ships with a verified Novagen Certificate of Analysis and is supplied strictly for research use only.",
  "compounds": [
    {
      "name": "NAD+ 100mg",
      "tagline": "The coenzyme every cell's energy chemistry runs through.",
      "description": "NAD+ (nicotinamide adenine dinucleotide) is a coenzyme present in every living cell and one of the most abundant molecules in biology, documented to take part in over 500 enzymatic reactions. In redox research it is the electron carrier that cycles between NAD+ and NADH, carrying high-energy electrons to the mitochondrial electron transport chain, the machinery cells use to synthesise ATP. It is a molecule with a century of pedigree, first identified in 1906 and tied to the 1929 Nobel Prize in Chemistry. Laboratory studies have observed that NAD+ levels decline with age across multiple tissues, which is the finding that made it a flashpoint in longevity and mitochondrial research.",
      "researchTags": ["Studied in cellular-energy metabolism research", "Investigated as a substrate of sirtuins in longevity research", "Researched for roles in DNA repair and chromatin biology", "Observed to decline with age in laboratory models"]
    },
    {
      "name": "MOTS-c 10mg",
      "tagline": "A peptide written inside mitochondrial DNA itself.",
      "description": "MOTS-c is a 16-amino-acid peptide encoded within the mitochondrial 12S rRNA gene, one of the first of its kind ever identified and a leading example of the class known as mitochondrial-derived peptides. It is one of the most-cited exercise-mimetic peptides in research, because published work observed its levels in muscle rise roughly twelve-fold after exercise. It is studied as a regulator of AMPK, the cell's master metabolic energy sensor, and as a rare retrograde signal, a message the mitochondrial genome sends to the nucleus to coordinate the cell's response to metabolic stress. Its sequence is conserved across 14 species, marking it as an ancient and fundamental signalling molecule.",
      "researchTags": ["Investigated for its role in the AMPK energy pathway", "Studied as an exercise-mimetic in research models", "Researched in glucose and insulin-sensitivity models", "A frontier compound in mitochondrial and longevity research"]
    },
    {
      "name": "SS-31 10mg",
      "tagline": "A tetrapeptide designed to concentrate inside the mitochondrion.",
      "description": "SS-31 (elamipretide) is a synthetic mitochondria-targeted tetrapeptide (D-Arg-Dmt-Lys-Phe) built from alternating charged and aromatic residues, a design studied for how it concentrates strongly at the inner mitochondrial membrane. Its defining research interest is that it selectively associates with cardiolipin, the unusual lipid that shapes the tightly folded cristae where the respiratory complexes sit. It is a central tool in mitochondrial bioenergetics research, investigated for its association with electron transport chain efficiency, ATP synthesis and oxidative-stress biology. Its parent molecule, elamipretide, has been the subject of clinical research, which places SS-31 at the centre of modern mitochondrial science.",
      "researchTags": ["Studied for selective cardiolipin association", "Investigated in mitochondrial bioenergetics research", "Researched in oxidative-stress and redox models", "Studied in longevity and cellular-energy research"]
    }
  ],
  "whyStackTogether": "These three compounds converge on a single subject: the mitochondrion and how the cell makes and manages energy. NAD+ is the coenzyme that carries the electrons feeding ATP synthesis. MOTS-c is a peptide born inside the mitochondrial genome, investigated as a signal in the AMPK pathway that governs how cells sense and manage energy. SS-31 is a tetrapeptide studied for how it targets cardiolipin and the cristae architecture where that energy machinery is housed. Each is researched in a different lane of the same frontier, one at the level of the coenzyme, one at the level of mitochondrial signalling, one at the level of membrane structure, which is precisely why a lab benefits from running them side by side rather than any one alone. That convergence, coenzyme, signal and structure across one energy system, is why the stack is assembled as a single curated research kit.",
  "trustSection": "Every batch in the Spring Energy Stack carries a verified Novagen Certificate of Analysis that can be opened on the lab's own independent register, confirming exact identity and purity for the compound and batch in your kit. Purity is stated on each vial, and the certificate is yours to check before anything else. Dispatched from Australia with real tracked shipping. Supplied strictly for laboratory and research use only.",
  "ctaVariants": ["Claim My Spring Stack, Save 30%", "Secure My Research Kit, Save 30%", "Reserve My Spring Energy Stack", "Add the Kit, Save 30%"]
};

const VIAL_IMG = {
  'NAD+ 100mg': 'np-assets/pep/nad-plus-100mg.jpg',
  'MOTS-c 10mg': 'np-assets/pep/mots-c.jpg',
  'SS-31 10mg': 'np-assets/pep/ss-31-10-0.jpg',
};
const PURITY = { 'NAD+ 100mg': '99.12%', 'MOTS-c 10mg': '98.56%', 'SS-31 10mg': '98.20%' };

const LEAF = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6"/></svg>';
const SHIELD = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>';
const PIN = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 12-9 12s-9-5-9-12a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const CART = shared.CART_ICON || '';
const ARROW = ' <span aria-hidden="true">&rarr;</span>';

// Spring botanical motifs (decorative accents, currentColor so we tint per section)
const SPRIG = '<svg class="bo" viewBox="0 0 100 150" aria-hidden="true"><path d="M50 148 C50 100 50 50 50 6" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/><ellipse cx="33" cy="40" rx="17" ry="8.5" fill="currentColor" transform="rotate(-35 33 40)"/><ellipse cx="67" cy="60" rx="17" ry="8.5" fill="currentColor" transform="rotate(35 67 60)"/><ellipse cx="33" cy="82" rx="16" ry="8" fill="currentColor" transform="rotate(-35 33 82)"/><ellipse cx="66" cy="104" rx="14" ry="7" fill="currentColor" transform="rotate(35 66 104)"/></svg>';
const BLOSSOM = '<svg class="bo" viewBox="0 0 100 100" aria-hidden="true"><g fill="currentColor"><ellipse cx="50" cy="27" rx="12" ry="19"/><ellipse cx="50" cy="73" rx="12" ry="19"/><ellipse cx="27" cy="50" rx="19" ry="12"/><ellipse cx="73" cy="50" rx="19" ry="12"/></g><circle cx="50" cy="50" r="11" fill="#f4c430"/></svg>';
// a small inline leaf-sprig for eyebrows/headings
const SPRIGI = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6"/></svg>';
// eyebrow label above a section heading
function eyebrow(t) { return '<span class="spr-eye">' + SPRIGI + ' ' + esc(t) + '</span>'; }

function money(n) { return '$' + n; }
function addBtn(id, label, cls) { return '<button type="button" class="' + cls + '" data-add data-id="' + esc(id) + '">' + label + '</button>'; }

/* ---- compound cards (premium, per-compound spring accent) ---- */
var ACCENTS = [
  { acc: '#2f9e5b', soft: '#e7f6ec', dark: '#1f7a45' }, // NAD+  fresh green
  { acc: '#17a58a', soft: '#e0f5f0', dark: '#0e7a66' }, // MOTS-c teal
  { acc: '#cf9a2b', soft: '#faf1dc', dark: '#8a6612' }, // SS-31  spring gold
];
function compoundCards() {
  return (COPY.compounds || []).map(function (c, i) {
    var img = VIAL_IMG[c.name] || 'np-assets/pep/nad-plus-100mg.jpg';
    var pur = PURITY[c.name];
    var a = ACCENTS[i % 3];
    var vars = '--acc:' + a.acc + ';--accsoft:' + a.soft + ';--accdark:' + a.dark;
    var tags = (c.researchTags || []).map(function (t) { return '<li>' + SPRIGI + '<span>' + esc(t) + '</span></li>'; }).join('');
    return '<article class="spr-compound' + (i % 2 ? ' rev' : '') + '" style="' + vars + '">' +
      '<div class="spr-c-media">' + SPRIG +
        '<img src="' + SITE + '/' + img + '" alt="' + esc(c.name) + ' research peptide vial" width="760" height="990" loading="lazy">' +
        (pur ? '<span class="spr-c-pur">' + SHIELD + ' ' + esc(pur) + ' verified</span>' : '') + '</div>' +
      '<div class="spr-c-body"><span class="spr-c-num">Vial 0' + (i + 1) + '</span>' +
        '<div class="spr-c-n">' + esc(c.name) + '</div>' +
        '<p class="spr-c-tag">' + esc(c.tagline) + '</p>' +
        '<p class="spr-c-desc">' + esc(c.description) + '</p>' +
        '<ul class="spr-c-tags">' + tags + '</ul></div>' +
    '</article>';
  }).join('\n');
}

/* ---- JSON-LD ---- */
const graph = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Product',
      '@id': URL + '#product',
      'name': 'Spring Energy Stack (NAD+, MOTS-C, SS-31)',
      'description': 'The Spring Energy Stack: NAD+ 100mg, MOTS-C 10mg and SS-31 10mg, three research compounds studied in cellular-energy and mitochondrial science, supplied by NovaPeptides for laboratory research use only.',
      'brand': { '@type': 'Brand', 'name': 'NovaPeptides' },
      'category': 'Research peptide stack',
      'image': SITE + '/np-assets/spring-hero.jpg',
      'url': URL,
      'offers': {
        '@type': 'Offer', 'priceCurrency': 'AUD', 'price': String(NOW),
        'availability': 'https://schema.org/InStock', 'priceValidUntil': '2026-12-31',
        'url': URL, 'seller': { '@type': 'Organization', 'name': 'NovaPeptides' }
      }
    },
    {
      '@type': 'BreadcrumbList',
      'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE + '/' },
        { '@type': 'ListItem', 'position': 2, 'name': 'Spring Energy Stack', 'item': URL }
      ]
    }
  ]
};

/* ---- style: "Fresh Spring Botanical" theme ---- */
const STYLE = '<style>\n' +
'.spr{--deep:#0f4d2e;--green:#2f9e5b;--leaf:#57bb6f;--ink:#173a29;--mint:#eaf7ee;--mint2:#dcf1e2;--cream:#fbfaf1;--gold:#f4c430;--blossom:#f6a6c1;' +
'color:var(--ink);font-family:Inter,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;line-height:1.62;background:linear-gradient(180deg,#fdfdf6 0%,#f2fbf4 100%)}\n' +
'.spr .wrapx{max-width:1080px;margin:0 auto;padding:0 22px;position:relative;z-index:2}\n' +
'.spr a{color:var(--green);font-weight:600}\n' +
'.spr .bo{position:absolute;z-index:1;pointer-events:none}\n' +
'.spr-eye{display:inline-flex;align-items:center;gap:7px;color:var(--green);font-weight:800;font-size:12px;letter-spacing:.11em;text-transform:uppercase;margin-bottom:10px}\n' +
'.spr h2{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-size:30px;color:var(--deep);margin:0 0 12px;line-height:1.16;letter-spacing:-.01em}\n' +
'.spr .sub{color:#5f7568;font-size:16px;margin:0 0 22px;max-width:720px}\n' +
'.spr .spr-lead{font-size:17px;color:#31463a;max-width:820px;margin:0 0 6px}\n' +
/* poster hero */
'.spr-poster{display:block;width:100%;line-height:0;background:var(--deep)}\n' +
'.spr-poster img{width:100%;height:auto;display:block;max-height:560px;object-fit:cover;object-position:center}\n' +
/* purchase band under the poster */
'.spr-buy{position:relative;overflow:hidden;background:radial-gradient(700px 320px at 8% -20%,#d3f1de 0,rgba(211,241,222,0) 60%),linear-gradient(150deg,#f4fbf6 0%,#e7f6ec 100%);border-bottom:1px solid #d7ecdd}\n' +
'.spr-buy .bo{color:var(--leaf)}\n' +
'.spr-buy-in{max-width:1080px;margin:0 auto;padding:34px 22px 40px;display:grid;grid-template-columns:1.1fr .9fr;gap:30px;align-items:center;position:relative;z-index:2}\n' +
'.spr-h1{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-size:34px;line-height:1.14;margin:6px 0 12px;color:var(--deep);font-weight:800;letter-spacing:-.015em}\n' +
'.spr-hsub{color:#41564a;font-size:15.5px;line-height:1.62;margin:0;max-width:520px}\n' +
'.spr-buy-card{background:#fff;border:1px solid #d7ecdd;border-radius:20px;padding:22px 24px;box-shadow:0 18px 40px rgba(15,77,46,.12)}\n' +
'.spr-price{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin:0 0 4px}\n' +
'.spr-was{color:#9db6a6;text-decoration:line-through;font-size:20px}\n' +
'.spr-now{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-size:44px;font-weight:800;color:var(--deep);line-height:1}\n' +
'.spr-save{background:var(--gold);color:#5a4600;font-weight:800;font-size:12px;padding:5px 10px;border-radius:8px}\n' +
'.spr-hint{color:#6b8073;font-size:13px;margin:8px 0 16px}\n' +
'.spr-cta{display:inline-flex;align-items:center;justify-content:center;gap:9px;width:100%;background:linear-gradient(180deg,#33aa63,#248a4e);color:#fff;border:0;border-radius:14px;padding:16px 24px;font-weight:800;font-size:16.5px;cursor:pointer;box-shadow:0 12px 26px rgba(36,138,78,.32);transition:transform .18s ease,box-shadow .18s ease}\n' +
'.spr-cta:hover{transform:translateY(-2px);box-shadow:0 16px 32px rgba(36,138,78,.4)}\n' +
'.spr-cta.gold{background:linear-gradient(180deg,#ffd968,#f4c430);color:#4a3800;box-shadow:0 12px 26px rgba(244,196,48,.4)}\n' +
'.spr-chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;justify-content:center}\n' +
'.spr-chip{display:inline-flex;align-items:center;gap:6px;background:var(--mint);border:1px solid #cbe8d5;color:#286b46;font-size:11.5px;font-weight:700;padding:6px 11px;border-radius:999px}\n' +
/* offer ribbon */
'.spr-offer{background:var(--deep);color:#dff2e6}\n' +
'.spr-offer .in{max-width:1080px;margin:0 auto;padding:11px 20px;display:flex;gap:8px 22px;flex-wrap:wrap;justify-content:center;align-items:center;font-size:13px;font-weight:600}\n' +
'.spr-offer b{color:var(--gold)}\n' +
/* sections + organic divider */
'.spr-sec{position:relative;padding:52px 0;overflow:hidden}\n' +
'.spr-sec.tint{background:linear-gradient(180deg,#eef8f1,#e6f5ea)}\n' +
'.spr-sec.tint::before{content:"";position:absolute;top:-1px;left:0;right:0;height:34px;background:radial-gradient(60% 34px at 50% 0,transparent 68%,#fdfdf6 70%);}\n' +
/* compound cards (premium) */
'.spr-cards{display:flex;flex-direction:column;gap:22px;margin-top:8px}\n' +
'.spr-compound{position:relative;display:grid;grid-template-columns:270px 1fr;gap:30px;align-items:center;background:#fff;border:1px solid #dcece2;border-radius:22px;padding:26px 28px;box-shadow:0 10px 30px rgba(15,77,46,.07);overflow:hidden}\n' +
'.spr-compound::before{content:"";position:absolute;left:0;top:0;bottom:0;width:6px;background:var(--acc)}\n' +
'.spr-compound.rev{grid-template-columns:1fr 270px}\n' +
'.spr-compound.rev .spr-c-media{order:2}\n' +
'.spr-c-media{position:relative;display:flex;align-items:center;justify-content:center;min-height:230px}\n' +
'.spr-c-media::after{content:"";position:absolute;width:220px;height:220px;border-radius:50%;background:radial-gradient(circle at 50% 40%,var(--accsoft) 0,rgba(255,255,255,0) 68%);z-index:0}\n' +
'.spr-c-media img{width:150px;height:auto;display:block;position:relative;z-index:1;filter:drop-shadow(0 16px 22px rgba(15,77,46,.22))}\n' +
'.spr-c-media .bo{width:110px;height:auto;opacity:.16;top:-6px;right:8px;color:var(--acc)}\n' +
'.spr-c-pur{position:absolute;bottom:8px;left:50%;transform:translateX(-50%);z-index:2;display:inline-flex;align-items:center;gap:5px;background:var(--deep);color:#dff2e6;font-size:11px;font-weight:700;padding:5px 11px;border-radius:999px;white-space:nowrap;box-shadow:0 6px 14px rgba(15,77,46,.22)}\n' +
'.spr-c-num{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-size:13px;font-weight:800;color:var(--acc);letter-spacing:.08em}\n' +
'.spr-c-n{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-size:25px;font-weight:800;color:var(--deep);margin:2px 0 0}\n' +
'.spr-c-tag{font-size:16px;color:var(--acc);font-weight:700;margin:5px 0 11px}\n' +
'.spr-c-desc{font-size:14.5px;color:#43574b;margin:0 0 14px;line-height:1.6}\n' +
'.spr-c-tags{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:7px}\n' +
'.spr-c-tags li{display:inline-flex;align-items:center;gap:6px;background:var(--accsoft);color:var(--accdark);font-size:12px;font-weight:600;padding:5px 11px;border-radius:8px}\n' +
'.spr-c-tags li svg{color:var(--acc)}\n' +
/* science / convergence */
'.spr-converge{display:flex;justify-content:center;gap:14px;flex-wrap:wrap;margin:8px 0 24px}\n' +
'.spr-node{flex:1;min-width:150px;max-width:220px;background:#fff;border:1px solid #dcece2;border-radius:16px;padding:16px;text-align:center;box-shadow:0 8px 22px rgba(15,77,46,.06)}\n' +
'.spr-node .k{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;color:var(--deep);font-size:16px}\n' +
'.spr-node .v{font-size:12.5px;color:#5f7568;margin-top:3px}\n' +
/* trust seals */
'.spr-pur-row{display:flex;gap:14px;flex-wrap:wrap;margin:18px 0 8px}\n' +
'.spr-pur-card{flex:1;min-width:160px;background:#fff;border:1px solid #cfe6d9;border-radius:16px;padding:18px 16px;text-align:center;box-shadow:0 8px 22px rgba(15,77,46,.06)}\n' +
'.spr-pur-ring{width:66px;height:66px;margin:0 auto 8px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:conic-gradient(var(--green) 0 96%,#e3f2e8 0);}\n' +
'.spr-pur-ring span{width:52px;height:52px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;color:var(--deep);font-size:15px}\n' +
'.spr-pur-card small{display:block;font-size:12.5px;color:#5f7568;margin-top:2px}\n' +
/* upsell */
'.spr-upsell{position:relative;display:grid;grid-template-columns:250px 1fr;gap:28px;align-items:center;background:linear-gradient(135deg,#fff,#f0f9f3);border:1px solid #cfe6d9;border-radius:22px;padding:26px;overflow:hidden;box-shadow:0 10px 30px rgba(15,77,46,.08)}\n' +
'.spr-upsell img{width:100%;height:auto;border-radius:14px;display:block}\n' +
'.spr-up-add{display:inline-flex;align-items:center;gap:8px;background:var(--deep);color:#fff;border:0;border-radius:12px;padding:14px 24px;font-weight:800;font-size:15px;cursor:pointer;margin-top:14px;transition:background .18s ease}\n' +
'.spr-up-add:hover{background:#12634a}\n' +
/* closing */
'.spr-close{position:relative;overflow:hidden;background:radial-gradient(700px 300px at 85% -10%,#2fae6a 0,rgba(47,174,106,0) 55%),linear-gradient(155deg,#0f4d2e 0%,#1a7a49 100%);color:#fff;text-align:center;padding:56px 22px}\n' +
'.spr-close .bo{color:#3fbf78;opacity:.5}\n' +
'.spr-close h2{color:#fff;font-size:32px}\n' +
'.spr-close .spr-hsub{color:#cdead9;margin-left:auto;margin-right:auto}\n' +
'.spr-close .spr-price{justify-content:center}\n' +
'.spr-close .spr-was{color:#9fc9b0}.spr-close .spr-now{color:#fff}\n' +
'.spr-note{background:#f1f8f3;border:1px solid #d7ecdd;border-radius:12px;padding:14px 16px;font-size:13px;color:#41544a;margin:18px 0 0}\n' +
'@media(max-width:820px){' +
'.spr-poster img{max-height:none}' +
'.spr-buy-in{grid-template-columns:1fr;gap:20px;padding:26px 18px 32px}' +
'.spr-h1{font-size:27px}.spr h2{font-size:25px}.spr-close h2{font-size:26px}' +
'.spr-compound,.spr-compound.rev{grid-template-columns:1fr;gap:6px;padding:22px 20px;text-align:center}' +
'.spr-compound.rev .spr-c-media{order:0}.spr-c-media{min-height:200px}.spr-c-tags{justify-content:center}' +
'.spr-upsell{grid-template-columns:1fr}' +
'}\n' +
'</style>\n';

const DESC = 'The Spring Energy Stack: NAD+ 100mg, MOTS-C and SS-31, three research compounds studied in cellular-energy and mitochondrial science, 30% off this spring. Independently Novagen verified. Research use only.';

const html =
'<!doctype html>\n<html lang="en-AU">\n<head>\n' +
'<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
'<title>Spring Energy Stack | NAD+, MOTS-C &amp; SS-31 | 30% Off | NovaPeptides</title>\n' +
'<meta name="description" content="' + esc(DESC) + '">\n' +
'<link rel="canonical" href="' + URL + '">\n' +
'<meta name="robots" content="index, follow, max-image-preview:large">\n' +
'<meta property="og:type" content="product">\n' +
'<meta property="og:title" content="Spring Energy Stack | 30% Off | NovaPeptides">\n' +
'<meta property="og:description" content="' + esc(DESC) + '">\n' +
'<meta property="og:url" content="' + URL + '">\n' +
'<meta property="og:image" content="' + SITE + '/np-assets/spring-hero.jpg">\n' +
shared.HEAD_ASSETS + STYLE +
'<script type="application/ld+json">' + JSON.stringify(graph) + '</script>\n' +
'</head>\n<body>\n' +
shared.header({ enquireMsg: ENQUIRE }) +
'<main class="spr">\n' +

/* HERO: your poster, then a themed purchase band */
'<a class="spr-poster" href="#buy" aria-label="Spring Energy Stack, shop now"><img src="' + SITE + '/np-assets/spring-hero.jpg" alt="Spring Energy Stack: MOTS-C, SS-31 and NAD+. 30% off, was $300 now $210." width="1672" height="941" fetchpriority="high"></a>\n' +

'<section class="spr-buy" id="buy">' +
'<span class="bo" style="width:160px;top:-34px;left:-34px;opacity:.16;transform:rotate(18deg)">' + SPRIG + '</span>' +
'<span class="bo" style="width:88px;bottom:10px;right:30px;opacity:.55;color:#f6a6c1">' + BLOSSOM + '</span>' +
'<div class="spr-buy-in">' +
'<div class="spr-buy-copy">' + eyebrow('Limited spring release') +
'<h1 class="spr-h1">' + esc(COPY.heroHeadline || 'The Spring Energy Stack') + '</h1>' +
'<p class="spr-hsub">' + esc(COPY.heroSubhead || '') + '</p>' +
'<div class="spr-chips" style="justify-content:flex-start;margin-top:18px"><span class="spr-chip">' + SHIELD + ' Novagen verified CoA</span><span class="spr-chip">' + PIN + ' Gold Coast dispatch</span><span class="spr-chip">' + SPRIGI + ' Research use only</span></div>' +
'</div>' +
'<div class="spr-buy-card">' +
'<div class="spr-price"><span class="spr-was">' + money(WAS) + '</span><span class="spr-now">' + money(NOW) + '</span><span class="spr-save">Save ' + money(SAVE) + ' (30%)</span></div>' +
'<p class="spr-hint">NAD+ 100mg + MOTS-C 10mg + SS-31 10mg, one curated research kit. AUD.</p>' +
addBtn(STACK_ID, CART + ' ' + esc(COPY.ctaVariants ? COPY.ctaVariants[0] : 'Add the Stack') + ' &middot; ' + money(NOW), 'spr-cta') +
'<p style="text-align:center;font-size:12px;color:#8aa093;margin:12px 0 0">In stock &middot; ships tracked from Australia</p>' +
'</div>' +
'</div></section>\n' +

/* OFFER RIBBON */
'<div class="spr-offer"><div class="in"><span>' + SPRIGI + ' <b>Spring sale</b></span><span>Was <s>' + money(WAS) + '</s> &middot; Now <b>' + money(NOW) + '</b></span><span>You save <b>' + money(SAVE) + '</b> (30%)</span><span>Independently verified</span><span>Research use only</span></div></div>\n' +

/* WHAT IS IT */
'<section class="spr-sec tint"><div class="wrapx">' +
'<span class="bo" style="width:120px;top:22px;right:-18px;opacity:.13;color:#2f9e5b;transform:rotate(-18deg)">' + SPRIG + '</span>' +
eyebrow('The stack') +
'<h2>What is the Spring Energy Stack?</h2>' +
'<p class="spr-lead">' + esc(COPY.whatIsIt || '') + '</p>' +
'</div></section>\n' +

/* COMPOUNDS */
'<section class="spr-sec"><div class="wrapx">' +
eyebrow('What is in the kit') +
'<h2>Three compounds, one energy frontier</h2>' +
'<p class="sub">Each vial is independently Novagen verified. Here is what each compound is, and what researchers study it for.</p>' +
'<div class="spr-cards">' + compoundCards() + '</div>' +
'</div></section>\n' +

/* SCIENCE */
'<section class="spr-sec tint"><div class="wrapx">' +
'<span class="bo" style="width:96px;bottom:18px;left:-14px;opacity:.5;color:#f6a6c1">' + BLOSSOM + '</span>' +
eyebrow('The science') +
'<h2>Why these three belong together</h2>' +
'<div class="spr-converge">' +
'<div class="spr-node"><div class="k">NAD+</div><div class="v">The coenzyme carrying the electrons</div></div>' +
'<div class="spr-node"><div class="k">MOTS-c</div><div class="v">The mitochondrial signal</div></div>' +
'<div class="spr-node"><div class="k">SS-31</div><div class="v">The membrane structure</div></div>' +
'</div>' +
'<p class="spr-lead">' + esc(COPY.whyStackTogether || '') + '</p>' +
'</div></section>\n' +

/* TRUST */
'<section class="spr-sec"><div class="wrapx">' +
eyebrow('Proof, not promises') +
'<h2>Independently verified, every batch</h2>' +
'<p class="spr-lead">' + esc(COPY.trustSection || '') + '</p>' +
'<div class="spr-pur-row">' +
'<div class="spr-pur-card"><div class="spr-pur-ring" style="background:conic-gradient(#2f9e5b 0 99.12%,#e3f2e8 0)"><span>99.1%</span></div><b>NAD+</b><small>Novagen verified purity</small></div>' +
'<div class="spr-pur-card"><div class="spr-pur-ring" style="background:conic-gradient(#17a58a 0 98.56%,#e3f2e8 0)"><span>98.6%</span></div><b>MOTS-C</b><small>Novagen verified purity</small></div>' +
'<div class="spr-pur-card"><div class="spr-pur-ring" style="background:conic-gradient(#cf9a2b 0 98.20%,#e3f2e8 0)"><span>98.2%</span></div><b>SS-31</b><small>Novagen verified purity</small></div>' +
'</div>' +
'<p><a href="coas.html">View the certificates of analysis' + ARROW + '</a></p>' +
'</div></section>\n' +

/* HANDLING */
'<section class="spr-sec tint"><div class="wrapx">' +
eyebrow('Care') +
'<h2>Handling and storage</h2>' +
'<p class="spr-lead">Each compound ships as a freeze-dried vial. As laboratory material, keep the powder cold, dry and out of light, and follow the storage condition printed on each vial and its Certificate of Analysis. Full storage guidance for powder and reconstituted material is in our <a href="peptide-storage-and-shelf-life.html">peptide storage guide</a>. This is research handling information only, with no dosing or usage guidance.</p>' +
'</div></section>\n' +

/* UPSELL */
'<section class="spr-sec"><div class="wrapx">' +
eyebrow('Optional add-on') +
'<h2>Upgrade to the full kit</h2>' +
'<p class="sub">Add our Full Reconstitution Kit and get everything to reconstitute and handle your vials in one insulated thermal case.</p>' +
'<div class="spr-upsell">' +
'<span class="bo" style="width:80px;top:-14px;right:-8px;opacity:.4;color:#f6a6c1">' + BLOSSOM + '</span>' +
'<img src="' + SITE + '/np-assets/pep/full-kit-penkit.jpg" alt="NovaPeptides Full Reconstitution Kit: reusable pen, bacteriostatic water, needle heads, extraction syringe and thermal case" width="900" height="900" loading="lazy">' +
'<div><p style="margin:0 0 4px;font-size:15px;color:#31463a"><strong>Full Reconstitution Kit</strong>: reusable aluminium pen, bacteriostatic water, needle heads, extraction syringe, prep pads and an insulated thermal hard case. Everything to reconstitute and store your vials, in one case.</p>' +
addBtn(KIT_ID, 'Add the Full Kit &middot; ' + money(KIT), 'spr-up-add') +
'</div></div>' +
'</div></section>\n' +

/* CLOSING CTA */
'<section class="spr-close">' +
'<span class="bo" style="width:150px;top:-24px;left:22px;transform:rotate(-15deg)">' + SPRIG + '</span>' +
'<span class="bo" style="width:120px;bottom:-14px;right:26px;transform:rotate(160deg)">' + SPRIG + '</span>' +
'<div class="wrapx">' +
'<h2>Claim the Spring Energy Stack</h2>' +
'<p class="spr-hsub" style="margin:0 auto 6px">NAD+ 100mg + MOTS-C 10mg + SS-31 10mg, three verified research compounds at 30% off this spring.</p>' +
'<div class="spr-price" style="margin-top:16px"><span class="spr-was">' + money(WAS) + '</span><span class="spr-now">' + money(NOW) + '</span><span class="spr-save">Save ' + money(SAVE) + '</span></div>' +
'<div style="max-width:400px;margin:18px auto 0">' + addBtn(STACK_ID, CART + ' ' + esc(COPY.ctaVariants ? COPY.ctaVariants[1] : 'Add the Stack') + ' &middot; ' + money(NOW), 'spr-cta gold') + '</div>' +
'<p class="spr-note" style="max-width:560px;margin:20px auto 0;background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.22);color:#cdead9">Supplied strictly for laboratory research use only, not for human or veterinary consumption. NovaPeptides makes no medical, therapeutic or dosing claims.</p>' +
'</div></section>\n' +

'</main>\n' +
shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
shared.SITE_JS +
'</body>\n</html>\n';

fs.writeFileSync(path.join(__dirname, SLUG), html, 'utf8');
console.log('build-springstack: ' + SLUG + ' (' + html.length + ' bytes, ' + (COPY.compounds || []).length + ' compounds)');
