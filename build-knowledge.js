/* =====================================================================
   build-knowledge.js: the NovaPeptides Knowledge Centre (knowledge.html).

   A rebranded, research-use-only knowledge hub adapted to the NovaPeptides
   catalogue and site: a topic library, a reference glossary and a laboratory
   concentration calculator, all cross-linked to the store's existing guides
   for SEO. Every topic card points at a real Nova page.

   COMPLIANCE (hard): research-use-only framing, NO therapeutic/medical/dosing/
   human-use claims, NO fabricated facts, Australian English, no em/en dashes.
   The calculator is laboratory measurement mechanics only.

   Run: node build-knowledge.js
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const SITE = 'https://www.novapeptidesaustralia.com';
const SLUG = 'knowledge.html';
const URL = SITE + '/' + SLUG;
const WA_LINK = 'https://wa.me/61420744532';
const LAST_UPDATED_ISO = '2026-09-23';
const LAST_UPDATED_HUMAN = '23 September 2026';
const ENQUIRE = "Hi NovaPeptides, I have a question from the Knowledge Centre.";

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

/* ---- topic categories, each mapped to a real Nova page ------------------ */
const CATEGORIES = [
  { title: 'Compounds', href: 'peptides.html', blurb: 'Per-peptide research profiles covering what each compound is and how it is studied at the bench.' },
  { title: 'Testing', href: 'sourcing-and-testing.html', blurb: 'What independent laboratory analysis checks, from HPLC and identity confirmation to endotoxin screening.' },
  { title: 'Verification', href: 'verified.html', blurb: 'How to confirm a batch against a public register before it reaches your bench.' },
  { title: 'Purity', href: 'how-to-read-a-peptide-coa.html', blurb: 'What a purity figure on a Certificate of Analysis actually describes and how to read it.' },
  { title: 'Handling', href: 'peptide-storage-and-shelf-life.html', blurb: 'Reconstitution, bacteriostatic water, cold chain and storage practice for laboratory samples.' },
  { title: 'Sourcing', href: 'where-to-buy-research-peptides-australia.html', blurb: 'Buying research peptides in Australia and the trust signals that separate one supplier from another.' },
  { title: 'Kits and stacks', href: 'peptide-kits-australia.html', blurb: 'How compounds are grouped into complete, ready-to-go research kits and value stacks.' },
  { title: 'Guides', href: 'peptides.html', blurb: 'Buyer guides for careful, documentation-led research purchasing.' },
  { title: 'Certificates', href: 'coas.html', blurb: 'The verifiable Novagen Certificates of Analysis for every batch in the range.' },
];

/* ---- research guides: real Nova long-form pages ------------------------- */
const GUIDES = [
  { href: 'what-is-a-research-peptide.html', title: 'What is a research peptide?' },
  { href: 'how-to-reconstitute-peptides.html', title: 'How to reconstitute a research peptide' },
  { href: 'how-to-read-a-peptide-coa.html', title: 'How to read a peptide Certificate of Analysis' },
  { href: 'bacteriostatic-water-peptides.html', title: 'Bacteriostatic water, explained' },
  { href: 'peptide-storage-and-shelf-life.html', title: 'How to store peptides and shelf life' },
  { href: 'peptide-needles-and-syringes.html', title: 'Peptide needles and syringes' },
  { href: 'pen-guide.html', title: 'The reconstitution and pen guide' },
  { href: 'where-to-buy-research-peptides-australia.html', title: 'Where to buy research peptides in Australia' },
];

/* ---- reference glossary (research-framed, grouped by tag) --------------- */
const GLOSSARY = [
  { term: 'Peptide', tag: 'Basics', def: 'A short chain of amino acids joined in a defined sequence, shorter than a full protein. In a research setting each peptide is identified by its sequence and studied as a discrete compound.' },
  { term: 'Amino acid', tag: 'Basics', def: 'One of the small building block molecules that link together to form peptides and proteins. The order in which they are arranged gives a peptide its identity.' },
  { term: 'mg versus mcg', tag: 'Basics', def: 'Milligrams and micrograms are units of mass, with one milligram equal to one thousand micrograms. Keeping the two straight avoids thousandfold errors when calculating concentration and volume.' },
  { term: 'Peptide bond', tag: 'Chemistry', def: 'The chemical link that joins one amino acid to the next along a peptide chain. The number and arrangement of these bonds define the length and structure of the molecule.' },
  { term: 'Concentration (mg/mL)', tag: 'Chemistry', def: 'The amount of peptide present in each millilitre of solution, found by dividing the peptide mass by the solvent volume. It is the reference figure for working out how much solution corresponds to a given quantity.' },
  { term: 'Molecular weight', tag: 'Chemistry', def: 'The mass of a single peptide molecule, usually reported in daltons and derived from its amino acid sequence. It is used to relate mass to the number of molecules present in a sample.' },
  { term: 'Lyophilised powder', tag: 'Handling', def: 'A peptide that has been freeze dried into a stable dry solid for storage and transport. It is supplied in this form and brought into solution at the bench before measurement.' },
  { term: 'Reconstitution', tag: 'Handling', def: 'The laboratory step of dissolving a lyophilised powder in a suitable solvent to produce a solution of known concentration. Careful reconstitution is the basis for any accurate volume measurement.' },
  { term: 'Bacteriostatic water', tag: 'Handling', def: 'Sterile water containing a small amount of preservative that limits microbial growth, commonly used as the solvent for reconstituting research peptides. The preservative helps a reconstituted sample stay stable while it is stored between measurements at the bench.' },
  { term: 'Storage and cold chain', tag: 'Handling', def: 'The set of temperature controlled conditions that keep a peptide stable from manufacture through to the bench. Maintaining the cold chain protects the integrity of both the dry powder and any reconstituted solution.' },
  { term: 'Certificate of Analysis', tag: 'Testing', def: 'A document supplied with a batch that records the analytical results confirming a compound\'s identity and measured purity. It is the primary paperwork a careful research buyer reviews before accepting a sample.' },
  { term: 'HPLC purity', tag: 'Testing', def: 'A purity figure produced by high performance liquid chromatography, where the sample is resolved into distinct peaks and the target compound is reported as a percentage of the total signal detected. A higher figure means fewer other peaks were picked up in that run.' },
  { term: 'Identity confirmation', tag: 'Testing', def: 'The step of establishing that a supplied compound matches its stated amino acid sequence, typically through analytical methods such as mass spectrometry. It sits alongside purity as a core documentation check for a research buyer.' },
  { term: 'Endotoxin screening', tag: 'Testing', def: 'A laboratory test that checks a sample for bacterial endotoxins, contaminants that can appear during manufacturing. It is one of the identity and quality checks recorded on supporting documentation.' },
  { term: 'Batch and lot number', tag: 'Testing', def: 'A unique identifier assigned to a specific production run so that a sample can be traced back to its analysis. Matching this number to its paperwork is how a batch is confirmed.' },
  { term: 'Public verification register', tag: 'Testing', def: 'An openly accessible record where a batch identifier can be checked against its published analysis. It lets a research buyer confirm documentation independently of the supplier\'s own claims.' },
];
const TAG_ORDER = ['Basics', 'Chemistry', 'Handling', 'Testing'];

/* ---- JSON-LD: WebPage + Breadcrumb + DefinedTermSet (the glossary) ------ */
const graph = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'Organization', '@id': SITE + '/#organization', 'name': 'NovaPeptides', 'url': SITE + '/' },
    { '@type': 'WebSite', '@id': SITE + '/#website', 'url': SITE + '/', 'name': 'NovaPeptides', 'publisher': { '@id': SITE + '/#organization' } },
    {
      '@type': 'CollectionPage', '@id': URL + '#webpage', 'url': URL,
      'name': 'NovaPeptides Knowledge Centre: research peptide reference, glossary and calculator',
      'isPartOf': { '@id': SITE + '/#website' }, 'inLanguage': 'en-AU',
      'datePublished': LAST_UPDATED_ISO, 'dateModified': LAST_UPDATED_ISO
    },
    {
      '@type': 'BreadcrumbList', 'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE + '/' },
        { '@type': 'ListItem', 'position': 2, 'name': 'Knowledge Centre', 'item': URL }
      ]
    },
    {
      '@type': 'DefinedTermSet', '@id': URL + '#glossary', 'name': 'Research peptide glossary',
      'hasDefinedTerm': GLOSSARY.map(function (g) {
        return { '@type': 'DefinedTerm', 'name': g.term, 'description': g.def, 'inDefinedTermSet': URL + '#glossary' };
      })
    }
  ]
};

/* ---- scoped style ------------------------------------------------------ */
const STYLE = '<style>\n' +
'.kc{--g:#0c3b28;--g2:#157a42;--ink:#12241c;--line:#e4eae7;--mut:#5b7167;color:var(--ink);font-family:Inter,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;line-height:1.62}\n' +
'.kc-wrap{max-width:1000px;margin:0 auto;padding:0 20px}\n' +
'.kc-hero{background:linear-gradient(160deg,#0c3b28,#12503a 60%,#157a42);color:#eafaf1;padding:44px 0 38px;margin-bottom:6px}\n' +
'.kc-ey{font-family:var(--label,IBM Plex Mono,monospace);text-transform:uppercase;letter-spacing:.12em;font-size:12px;color:#a9e8c6;margin:0 0 10px}\n' +
'.kc-hero h1{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;font-size:33px;line-height:1.16;margin:0 0 12px;color:#fff}\n' +
'.kc-hero p{font-size:18px;color:#d6f2e2;margin:0;max-width:720px}\n' +
'.kc h2{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;font-size:25px;color:var(--g);margin:40px 0 6px}\n' +
'.kc h2 + .kc-sub{font-size:16px;color:var(--mut);margin:0 0 18px}\n' +
'.kc p{margin:0 0 14px}\n' +
'.kc a{color:var(--g2);font-weight:600}\n' +
'.kc-intro{background:#f4f6f5;border:1px solid var(--line);border-radius:14px;padding:16px 18px;font-size:15px;color:#2b3d33;margin:20px 0}\n' +
'.kc-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin:10px 0}\n' +
'.kc-card{display:block;border:1px solid var(--line);border-radius:14px;padding:16px 17px;background:#fff;text-decoration:none;transition:border-color .15s,transform .15s}\n' +
'.kc-card:hover{border-color:#bfe3ce;transform:translateY(-2px)}\n' +
'.kc-badge{width:34px;height:34px;border-radius:9px;background:#eefaf2;color:var(--g2);display:flex;align-items:center;justify-content:center;font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;font-size:16px;margin-bottom:10px}\n' +
'.kc-card h3{font-size:16px;color:var(--g);margin:0 0 5px;font-weight:700}\n' +
'.kc-card span{display:block;font-size:13.5px;color:var(--mut);line-height:1.45}\n' +
'.kc-guides{list-style:none;padding:0;margin:8px 0;display:grid;grid-template-columns:1fr 1fr;gap:8px 20px}\n' +
'.kc-guides li{border-bottom:1px solid var(--line);padding:9px 0}\n' +
'.kc-guides a{font-weight:600;font-size:14.5px}\n' +
/* calculator */
'.kc-calc{border:1px solid var(--line);border-radius:16px;padding:18px 20px;background:#fbfdfc;margin:12px 0}\n' +
'.kc-calc-in{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin:8px 0 14px}\n' +
'.kc-field label{display:block;font-size:13px;font-weight:700;color:var(--g);margin-bottom:5px}\n' +
'.kc-field input{width:100%;height:44px;border:1px solid var(--line);border-radius:10px;padding:0 12px;font-size:15px;font-family:var(--label,monospace)}\n' +
'.kc-field input:focus{outline:none;border-color:var(--g2);box-shadow:0 0 0 3px rgba(21,122,66,.14)}\n' +
'.kc-field small{display:block;font-size:11.5px;color:var(--mut);margin-top:4px;line-height:1.35}\n' +
'.kc-out{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:6px}\n' +
'.kc-o{background:#eefaf2;border:1px solid #bfe3ce;border-radius:12px;padding:13px 14px}\n' +
'.kc-o-l{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#2f7d54;font-weight:700}\n' +
'.kc-o-v{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;font-size:22px;color:var(--g);margin-top:3px}\n' +
'.kc-note{background:#f4f6f5;border:1px solid var(--line);border-radius:12px;padding:13px 15px;font-size:13px;color:#2b3d33;margin:16px 0}\n' +
/* glossary */
'.kc-gtag{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;font-size:15px;color:var(--g);margin:22px 0 8px;padding-top:14px;border-top:1px solid var(--line)}\n' +
'.kc-term{padding:11px 0;border-bottom:1px solid var(--line)}\n' +
'.kc-term dt{font-weight:700;color:var(--g);font-size:15px}\n' +
'.kc-term dd{margin:3px 0 0;font-size:14px;color:#2b3d33}\n' +
'.kc-prov{margin-top:32px;padding-top:16px;border-top:1px solid var(--line);font-size:13px;color:var(--mut)}\n' +
'@media(max-width:720px){.kc-grid{grid-template-columns:1fr 1fr}.kc-calc-in,.kc-out{grid-template-columns:1fr}.kc-guides{grid-template-columns:1fr}}\n' +
'@media(max-width:480px){.kc-hero h1{font-size:26px}.kc-grid{grid-template-columns:1fr}}\n' +
'</style>\n';

const DESC = 'The NovaPeptides Knowledge Centre: research peptide topic guides, a plain-English glossary, and a laboratory reconstitution and concentration calculator. Research use only.';

function catBadge(t) { return esc(t.trim().charAt(0)); }

const html =
'<!doctype html>\n<html lang="en-AU">\n<head>\n' +
'<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
'<title>Peptide Knowledge Centre | Research Peptide Guides, Glossary &amp; Calculator | NovaPeptides</title>\n' +
'<meta name="description" content="' + esc(DESC) + '">\n' +
'<link rel="canonical" href="' + URL + '">\n' +
'<meta name="robots" content="index, follow, max-image-preview:large">\n' +
'<meta property="og:type" content="website">\n' +
'<meta property="og:title" content="NovaPeptides Knowledge Centre">\n' +
'<meta property="og:description" content="' + esc(DESC) + '">\n' +
'<meta property="og:url" content="' + URL + '">\n' +
shared.HEAD_ASSETS + STYLE +
'<script type="application/ld+json">' + JSON.stringify(graph) + '</script>\n' +
'</head>\n<body>\n' +
shared.header({ enquireMsg: ENQUIRE }) +
'<main class="kc">\n' +

/* HERO */
'<div class="kc-hero"><div class="kc-wrap">' +
'<p class="kc-ey">Knowledge Centre</p>' +
'<h1>Understand research peptides before they reach your bench</h1>' +
'<p>A reference library, topic guides and laboratory tools written for researchers who want to know exactly what they are handling. Research use only.</p>' +
'</div></div>' +
'<div class="kc-wrap">' +
shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Knowledge Centre' }]) +
'<div class="kc-intro">The NovaPeptides Knowledge Centre gathers our research peptide reference profiles, topic guides and laboratory calculators in one place. Everything here is written for laboratory and research use only, with a focus on identity, documentation and careful bench practice.</div>' +

/* LABORATORY TOOLS: concentration calculator */
'<section><h2>Laboratory tools</h2>' +
'<p class="kc-sub">A reconstitution and concentration calculator that turns peptide mass and solvent volume into the working figures you need for measurement at the bench.</p>' +
'<div class="kc-calc">' +
'<div class="kc-calc-in">' +
'<div class="kc-field"><label for="kcMass">Peptide mass (mg)</label><input id="kcMass" type="number" inputmode="decimal" min="0" step="any" placeholder="e.g. 10"><small>Total lyophilised peptide in the vial, from the certificate or vial label.</small></div>' +
'<div class="kc-field"><label for="kcWater">Bacteriostatic water (mL)</label><input id="kcWater" type="number" inputmode="decimal" min="0" step="any" placeholder="e.g. 2"><small>Volume of bacteriostatic water added to reconstitute the powder.</small></div>' +
'<div class="kc-field"><label for="kcTarget">Target quantity (mcg, optional)</label><input id="kcTarget" type="number" inputmode="decimal" min="0" step="any" placeholder="optional"><small>An amount to isolate for measurement. Leave blank for concentration only.</small></div>' +
'</div>' +
'<div class="kc-out">' +
'<div class="kc-o"><div class="kc-o-l">Concentration (mg/mL)</div><div class="kc-o-v" id="kcOutMg">&middot;</div></div>' +
'<div class="kc-o"><div class="kc-o-l">Concentration (mcg/mL)</div><div class="kc-o-v" id="kcOutMcg">&middot;</div></div>' +
'<div class="kc-o"><div class="kc-o-l">Volume for target (mL)</div><div class="kc-o-v" id="kcOutVol">&middot;</div></div>' +
'</div>' +
'<div class="kc-note">For laboratory and research use only. This tool computes concentration and volume for measurement purposes and is not a guide for use in humans or animals.</div>' +
'</div></section>' +

/* BROWSE BY TOPIC */
'<section><h2>Browse by topic</h2>' +
'<p class="kc-sub">Move through the library by subject area, from compound profiles and testing methods to handling, sourcing and verification.</p>' +
'<div class="kc-grid">' +
CATEGORIES.map(function (c) {
  return '<a class="kc-card" href="' + c.href + '"><div class="kc-badge">' + catBadge(c.title) + '</div>' +
    '<h3>' + esc(c.title) + '</h3><span>' + esc(c.blurb) + '</span></a>';
}).join('') +
'</div></section>' +

/* RESEARCH GUIDES */
'<section><h2>Research guides</h2>' +
'<p class="kc-sub">Long form articles covering how individual compounds are studied and how to purchase research peptides with the right documentation.</p>' +
'<ul class="kc-guides">' +
GUIDES.map(function (g) { return '<li><a href="' + g.href + '">' + esc(g.title) + '</a></li>'; }).join('') +
'</ul></section>' +

/* GLOSSARY */
'<section><h2 id="glossary">Reference glossary</h2>' +
'<p class="kc-sub">Plain, research-framed definitions of the terms a careful buyer meets on a Certificate of Analysis and around the laboratory bench.</p>' +
TAG_ORDER.map(function (tag) {
  var terms = GLOSSARY.filter(function (g) { return g.tag === tag; });
  if (!terms.length) return '';
  return '<div class="kc-gtag">' + esc(tag) + '</div><dl>' +
    terms.map(function (g) { return '<div class="kc-term"><dt>' + esc(g.term) + '</dt><dd>' + esc(g.def) + '</dd></div>'; }).join('') +
    '</dl>';
}).join('') +
'</section>' +

'<div class="kc-prov"><p>Maintained by NovaPeptides and accurate as of ' + LAST_UPDATED_HUMAN + '. Every product referenced is supplied for laboratory and research use only. Questions? Message the team on <a href="' + WA_LINK + '" rel="nofollow">WhatsApp</a> or browse the full range in <a href="shop-peptides.html">the shop</a>.</p></div>' +

'</div>\n</main>\n' +
shared.footerAndFloat({ enquireMsg: ENQUIRE }) +

/* calculator script (laboratory measurement only) */
'<script>\n' +
'(function(){\n' +
'  var m=document.getElementById("kcMass"),w=document.getElementById("kcWater"),t=document.getElementById("kcTarget");\n' +
'  var oMg=document.getElementById("kcOutMg"),oMcg=document.getElementById("kcOutMcg"),oVol=document.getElementById("kcOutVol");\n' +
'  function fmt(n,d){ if(!isFinite(n)) return "\\u00b7"; return n.toLocaleString("en-AU",{maximumFractionDigits:d,minimumFractionDigits:0}); }\n' +
'  function calc(){\n' +
'    var mass=parseFloat(m.value), water=parseFloat(w.value), tgt=parseFloat(t.value);\n' +
'    if(!(mass>0)||!(water>0)){ oMg.innerHTML=oMcg.innerHTML=oVol.innerHTML="\\u00b7"; return; }\n' +
'    var mgml=mass/water, mcgml=mgml*1000;\n' +
'    oMg.textContent=fmt(mgml,3)+" mg/mL";\n' +
'    oMcg.textContent=fmt(mcgml,1)+" mcg/mL";\n' +
'    if(tgt>0){ oVol.textContent=fmt(tgt/mcgml,3)+" mL"; } else { oVol.innerHTML="\\u00b7"; }\n' +
'  }\n' +
'  [m,w,t].forEach(function(el){ el.addEventListener("input",calc); });\n' +
'})();\n' +
'</script>\n' +
shared.SITE_JS +
'</body>\n</html>\n';

fs.writeFileSync(path.join(__dirname, SLUG), html, 'utf8');
console.log('build-knowledge: ' + SLUG + ' (' + html.length + ' bytes, ' + CATEGORIES.length + ' topics, ' + GUIDES.length + ' guides, ' + GLOSSARY.length + ' glossary terms)');
