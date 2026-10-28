/* =====================================================================
   build-storageguide.js: the Peptide Cartel "How to Store Peptides" guide
   (rebuilds peptide-storage-and-shelf-life.html as an image-rich, easy-to-read
   guide, replacing the old text article at the same indexed URL).

   Content is sourced from mainstream peptide-manufacturer guidance (GenScript,
   Bachem, Sigma-Aldrich/Merck, Thermo Fisher, AAPPTEC) + USP/CDC handling
   convention, synthesised by a research workflow (2026-09-22). Framed strictly
   as LABORATORY MATERIAL STABILITY / HANDLING for research-use-only reagents:
   no dosing, administration, human-use or therapeutic content. Australian
   English, zero em/en dashes. Remove this slug from build-articles.js REG so
   the old article generator no longer overwrites it.

   Run: node build-storageguide.js
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const SITE = 'https://www.peptidecartelaustralia.com';
const SLUG = 'peptide-storage-and-shelf-life.html';
const URL = SITE + '/' + SLUG;
const LAST_UPDATED_ISO = '2026-09-22';
const LAST_UPDATED_HUMAN = '22 September 2026';
const ENQUIRE = "Hi Peptide Cartel, I have a question about storing research peptides.";
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

/* ---- sourced content (see header) --------------------------------------- */
const SC = {
  "quickTable": [
    { "state": "Powder at room temperature", "temperature": "Room temperature (about 20C to 25C)", "timeframe": "Up to about 7 months", "note": "Fine for a factory-sealed, dry vial kept out of light. Move it to the fridge or freezer for longer storage. Always follow the storage instruction on your product label." },
    { "state": "Powder in the fridge", "temperature": "Refrigerated (2C to 8C)", "timeframe": "About 7 to 12 months", "note": "The step up from room temperature for medium-term storage. Keep the vial sealed, dry and out of light." },
    { "state": "Powder in the freezer", "temperature": "Freezer (-20C, or colder for archival storage)", "timeframe": "1 year or longer", "note": "The long-term option. Cold, dry and dark is safest, and colder slows degradation further." },
    { "state": "Reconstituted liquid", "temperature": "Refrigerated (about 2C to 8C, roughly 4C)", "timeframe": "Up to about 30 to 36 days, then it degrades", "note": "Far less stable than the powder. Keep it refrigerated the whole time, reconstitute with bacteriostatic water for a multi-use vial, and avoid freeze-thaw. Defer to the product label and Certificate of Analysis." }
  ],
  "powder": [
    { "point": "A freeze-dried (lyophilized) peptide is at its most stable as a dry powder, and it lasts by far the longest of any storage state.", "why": "Freeze-drying removes almost all water, and water is the medium in which most degradation reactions (hydrolysis, oxidation, deamidation) run. With little water and little molecular movement, the chemistry that breaks peptides down slows to a crawl. Sigma-Aldrich/Merck: the most effective way to minimise degradation is to store the peptide in lyophilized/powder form at -20C or preferably -80C." },
    { "point": "At room temperature (about 20C to 25C), a factory-sealed, dry vial kept out of light is generally fine for up to about 7 months. Move it to the fridge or freezer for longer storage.", "why": "A well-sealed, dry lyophilized powder holds up at room temperature for months because there is very little water present for degradation reactions to run. Moisture and light are the main risks, so keeping the vial sealed, dry and dark is what protects it. Always follow the storage condition printed on your own product label, which is the authoritative figure for that material." },
    { "point": "For longer storage, colder is better: the fridge (2C to 8C) holds the powder for about 7 to 12 months, and the freezer (-20C) is the choice for 1 year or longer.", "why": "Every degradation reaction runs slower at lower temperature, so each step down in temperature buys more time. The fridge is the medium-term step and the freezer is the long-term option, with colder still (-80C or below) used for the longest archival storage. Keep the vial sealed, dry and dark whichever you choose." },
    { "point": "Keep the vial tightly capped and dry, with desiccant, and minimise how often and how long it is open.", "why": "Moisture is the single biggest lever on powder stability. Sigma/Merck: exposure to moisture greatly decreases long-term stability. GenScript advises storing peptides with hygroscopic residues (Asp, Glu, Lys, Arg, His) in a desiccator in a tightly capped vial. A well-dried lyophilate typically sits below about 3% residual moisture, and every exposure to humid air erodes that." },
    { "point": "Actual shelf life is peptide-specific. Treat the temperature and time figures as general industry consensus, and follow the product's own Certificate of Analysis or vial label for the authoritative storage condition and expiry.", "why": "Manufacturers flag that sequences containing methionine, cysteine or tryptophan are oxidation-prone, and asparagine or glutamine are deamidation-prone, so those peptides degrade faster. Bachem notes peptides with Asn, Gln, Met, Cys or Trp have reduced shelf lives. A defensible expiry comes from the exact lot's documentation, not a blanket number." }
  ],
  "reconstituted": [
    { "point": "Once reconstituted (dissolved into liquid), keep the vial refrigerated at about 2C to 8C the whole time. Refrigerated, a reconstituted peptide is generally usable for up to about 30 to 36 days, after which it starts to degrade.", "why": "Dissolving the powder in water restarts the water-driven degradation reactions (oxidation of Cys, Met and Trp; deamidation of Asn and Gln), so a solution has a much shorter usable life than the powder. Keeping the vial cold the entire time slows both the chemical breakdown and microbial growth, which is what holds the material together across that window. Past roughly 30 to 36 days it degrades, so prepare what you will use." },
    { "point": "Treat reconstituted material as short-lived. Prepare only what will be used soon rather than stockpiling solution.", "why": "The dry powder is the real long-term reservoir. GenScript notes solution shelf-life is very limited and much shorter than that of lyophilized peptides, and Sigma and GenScript both recommend against long-term storage in solution because it slowly degrades even when cold." },
    { "point": "If long-term liquid storage is genuinely unavoidable, split the solution into single-use aliquots and freeze them, and do not repeatedly thaw and refreeze the same vial.", "why": "Aliquoting means each portion is thawed only once, so the rest never sees a second freeze-thaw. Bachem: peptide solutions should be aliquoted and kept frozen below -15C. Thermo Fisher: avoid freeze-thaw by freezing individual aliquots. Even so, manufacturers stress that long-term solution storage is discouraged." },
    { "point": "The diluent matters. Reconstitute with bacteriostatic water for a multi-use vial you can keep refrigerated across the 30 to 36 day window; plain sterile water has no preservative and is intended for immediate single use.", "why": "Bacteriostatic Water contains 0.9% benzyl alcohol as a preservative that holds back microbial growth in a vial that is entered more than once, which is what makes a multi-day refrigerated window practical. Plain Sterile Water has no preservative, so once it is opened it offers no protection. Either way the peptide itself still degrades over time, so keep the vial cold and follow the storage note on your product label." }
  ],
  "handling": [
    { "point": "Let a chilled or frozen vial warm fully to room temperature while still sealed, ideally in a desiccator, before opening the lid to mix or dispense.", "why": "It is the same physics as a cold drink can sweating on a warm day. Open a freezer-cold vial and humidity in the room condenses into water droplets on the cold powder. That introduced moisture is exactly what triggers degradation in a material that was deliberately freeze-dried to be water-free. Sigma-Aldrich: equilibrate to room temperature before removing the lid. Bachem: allow the container to reach ambient temperature in a desiccator prior to opening. The critical point is that it must warm up before the seal is broken, not merely before mixing." },
    { "point": "Minimise freeze-thaw cycles. Take out only what is needed and avoid repeatedly warming and refreezing the same vial. Aliquot where practical.", "why": "As a solution freezes, ice crystals form and squeeze the dissolved molecules into shrinking pockets of unfrozen liquid (cryo-concentration), buffer salts can crystallise unevenly and swing the local pH, and the ice interface exerts shear on the molecules. Each thaw and refreeze repeats this insult, so integrity steps down cycle by cycle. Sigma-Aldrich and Thermo Fisher both say repeated freeze-thaw of powder and solutions should be avoided, and aliquoting is the standard mitigation." },
    { "point": "Keep vials out of direct and bright light, in the original packaging or an opaque or amber container, in a drawer, box or cabinet.", "why": "Light drives photo-oxidation of specific amino acid residues, primarily tryptophan, tyrosine, phenylalanine and cysteine, and tryptophan oxidation in particular is irreversible. GenScript stores peptides away from bright light, and Thermo Fisher recommends amber or dark vials and a dark location. Peptides containing these residues are genuinely light-sensitive, which is why dark storage is standard." },
    { "point": "When handling the powder, work quickly: warm the sealed vial, open and weigh or dispense promptly, then reseal tightly and return to cold storage. Keep desiccant in with it.", "why": "The enemies are oxygen, moisture and time spent warm and open. Minimising exposure limits oxidation and moisture uptake. GenScript advises weighing quickly and resealing. Where a lab has the means, AAPPTEC advises gently purging the container headspace with an inert gas such as nitrogen or argon before resealing, which removes the oxygen that drives oxidation of Met, Cys and Trp." }
  ],
  "faqs": [
    { "q": "How long can I keep the freeze-dried powder at room temperature?", "a": "A factory-sealed, dry vial kept out of light is generally fine at room temperature for up to about 7 months. Moving it to the fridge (2C to 8C) extends that to roughly 7 to 12 months, and the freezer at -20C is the choice for storage of 1 year or longer. Colder is always safer, and you should follow the storage condition printed on your product label." },
    { "q": "Fridge or freezer for long-term storage of the powder?", "a": "The fridge (2C to 8C) is the medium-term step and holds the powder for about 7 to 12 months. The freezer at -20C is the long-term option for storage of 1 year or longer, and colder still (-80C or below) is used for the longest archival storage. Keep the vial sealed, dry and dark whichever you choose." },
    { "q": "Why do I need to let a cold or frozen vial warm up before I open it?", "a": "To stop moisture condensing onto the cold powder. When you open a freezer-cold vial, humidity in the room instantly condenses into tiny water droplets on the cold surface, the same way a cold can sweats on a warm day. That introduced water is exactly what degrades a material that was freeze-dried to be water-free. Let the sealed vial reach room temperature first, ideally in a desiccator, then open it." },
    { "q": "Does it matter which water I use to reconstitute?", "a": "Yes. Bacteriostatic water contains 0.9% benzyl alcohol as a preservative, so it supports a multi-use vial you can keep refrigerated across the roughly 30 to 36 day window. Plain sterile water has no preservative and is intended for immediate single use once opened. Whichever you use, keep the vial refrigerated the whole time, and the reconstituted peptide is generally usable for up to about 30 to 36 days before it degrades. Follow the storage note on your product label." },
    { "q": "Why should I avoid freezing and thawing the same vial repeatedly?", "a": "Freezing is not gentle at the microscopic level. As a solution freezes, ice crystals form and concentrate the dissolved molecules into shrinking pockets of liquid, buffer salts can crystallise unevenly and shift the local pH, and the ice interface physically stresses the molecules. Each thaw and refreeze repeats that insult, so integrity steps down cycle by cycle. Sigma-Aldrich and Thermo Fisher both advise avoiding repeated freeze-thaw of both powder and solutions. If you need long-term liquid storage, freeze single-use aliquots so each portion is thawed only once." },
    { "q": "How long will my specific peptide actually last?", "a": "It depends on the peptide. Real stability varies with the sequence, purity and how dry and airtight it is kept. Peptides containing methionine, cysteine or tryptophan are prone to oxidation, and those with asparagine or glutamine to deamidation, so those sequences have shorter shelf lives. The figures in this guide are general industry consensus. The authoritative storage condition and expiry for your material is whatever is stated on that product's Certificate of Analysis or vial label." }
  ]
};

/* ---- render helpers ----------------------------------------------------- */
function cards(arr) {
  return '<div class="stg-cards">' + arr.map(function (x) {
    return '<div class="stg-card"><p class="stg-pt">' + esc(x.point) + '</p>' +
      (x.why ? '<p class="stg-why"><span class="stg-why-l">Why</span> ' + esc(x.why) + '</p>' : '') + '</div>';
  }).join('') + '</div>';
}
function quickTableHtml() {
  var rows = SC.quickTable.map(function (r) {
    return '<tr><th scope="row">' + esc(r.state) + '</th><td>' + esc(r.temperature) + '</td><td>' + esc(r.timeframe) + '</td><td>' + esc(r.note) + '</td></tr>';
  }).join('');
  return '<div class="stg-table-wrap"><table class="stg-table"><caption>Peptide storage at a glance. General guidance; always follow your product label and Certificate of Analysis.</caption>' +
    '<thead><tr><th scope="col">State</th><th scope="col">Temperature</th><th scope="col">How long</th><th scope="col">Notes</th></tr></thead>' +
    '<tbody>' + rows + '</tbody></table></div>';
}
function faqHtml() {
  return SC.faqs.map(function (f) {
    return '<details class="stg-faq"><summary>' + esc(f.q) + '<span class="stg-sign" aria-hidden="true">+</span></summary><div class="stg-fa"><p>' + esc(f.a) + '</p></div></details>';
  }).join('\n');
}
function img(src, alt, w, h) {
  return '<img class="stg-img" src="' + src + '" alt="' + esc(alt) + '" width="' + w + '" height="' + h + '" loading="lazy">';
}

/* ---- JSON-LD ------------------------------------------------------------- */
const HERO_IMG = SITE + '/np-assets/whats-in-package-v2.jpg';
const graph = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Article',
      '@id': URL + '#article',
      'headline': 'How to Store Peptides: Powder and Reconstituted (Lab Storage Guide)',
      'description': 'How to store research peptides to keep the material stable, as freeze-dried powder before mixing and as liquid once reconstituted. Temperatures, timeframes and handling, sourced from peptide manufacturers. Research use only.',
      'image': HERO_IMG,
      'datePublished': LAST_UPDATED_ISO,
      'dateModified': LAST_UPDATED_ISO,
      'inLanguage': 'en-AU',
      'author': { '@type': 'Organization', 'name': 'Peptide Cartel', 'url': SITE + '/' },
      'publisher': { '@type': 'Organization', 'name': 'Peptide Cartel', 'url': SITE + '/' },
      'mainEntityOfPage': { '@type': 'WebPage', '@id': URL }
    },
    {
      '@type': 'FAQPage',
      'mainEntity': SC.faqs.map(function (f) { return { '@type': 'Question', 'name': f.q, 'acceptedAnswer': { '@type': 'Answer', 'text': f.a } }; })
    },
    {
      '@type': 'BreadcrumbList',
      'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE + '/' },
        { '@type': 'ListItem', 'position': 2, 'name': 'Guides', 'item': SITE + '/peptides.html' },
        { '@type': 'ListItem', 'position': 3, 'name': 'How to store peptides', 'item': URL }
      ]
    }
  ]
};

/* ---- scoped style ------------------------------------------------------- */
const STYLE = '<style>\n' +
'.stg{max-width:900px;margin:0 auto;padding:24px 20px 64px;color:#12241c;font-family:Inter,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;line-height:1.62}\n' +
'.stg .stg-up{font-size:13px;color:#5b7167;margin:0 0 10px}\n' +
'.stg h1{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-size:31px;line-height:1.18;color:#0c3b28;margin:4px 0 12px}\n' +
'.stg .stg-lead{font-size:18px;color:#22352b;margin:0 0 18px}\n' +
'.stg .stg-hero{width:100%;height:auto;border-radius:16px;border:1px solid #e4eae7;margin:6px 0 22px;display:block}\n' +
'.stg h2{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-size:24px;color:#0c3b28;margin:40px 0 6px;padding-top:22px;border-top:1px solid #e4eae7}\n' +
'.stg .stg-sub{color:#5b7167;font-size:15px;margin:0 0 16px}\n' +
'.stg p{margin:0 0 14px}\n' +
'.stg a{color:#157a42;font-weight:600}\n' +
'.stg .stg-note{background:#f4f6f5;border:1px solid #e4eae7;border-radius:12px;padding:14px 16px;font-size:14px;color:#2b3d33;margin:16px 0}\n' +
'.stg .stg-flag{background:#eef7f1;border:1px solid #bfe3cd;border-left:4px solid #157a42;border-radius:10px;padding:12px 15px;font-size:14.5px;color:#12402a;margin:16px 0}\n' +
'.stg .stg-table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;margin:10px 0 8px;border-radius:8px}\n' +
'.stg .stg-table{width:100%;min-width:520px;border-collapse:collapse;font-size:14.5px}\n' +
'.stg .stg-table caption{caption-side:bottom;text-align:left;font-size:12.5px;color:#5b7167;padding-top:8px}\n' +
'.stg .stg-table th,.stg .stg-table td{border:1px solid #e4eae7;padding:10px 12px;text-align:left;vertical-align:top}\n' +
'.stg .stg-table thead th{background:#0c3b28;color:#fff;font-weight:700;font-size:13px}\n' +
'.stg .stg-table th[scope=row]{background:#f4f6f5;color:#0c3b28;font-weight:800;white-space:nowrap}\n' +
'.stg .stg-row{display:grid;grid-template-columns:300px 1fr;gap:26px;align-items:start;margin:6px 0 8px}\n' +
'.stg .stg-row.rev{grid-template-columns:1fr 300px}\n' +
'.stg .stg-row.rev .stg-media{order:2}\n' +
'.stg .stg-media img{width:100%;height:auto;border-radius:14px;border:1px solid #e4eae7;display:block}\n' +
'.stg .stg-media .cap{font-size:12px;color:#5b7167;margin-top:7px;text-align:center}\n' +
'.stg .stg-two-img{display:grid;grid-template-columns:1fr 1fr;gap:10px}\n' +
'.stg .stg-cards{display:flex;flex-direction:column;gap:12px}\n' +
'.stg .stg-card{background:#fff;border:1px solid #e4eae7;border-radius:12px;padding:14px 16px}\n' +
'.stg .stg-pt{font-weight:700;color:#0c3b28;margin:0 0 6px;font-size:15.5px}\n' +
'.stg .stg-why{margin:0;font-size:14px;color:#4a5b52;line-height:1.55}\n' +
'.stg .stg-why-l{display:inline-block;font-size:11px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:#157a42;background:#e7f6ee;border-radius:5px;padding:1px 6px;margin-right:6px}\n' +
'.stg .stg-faq{border:1px solid #e4eae7;border-radius:12px;margin:0 0 10px;overflow:hidden;background:#fff}\n' +
'.stg .stg-faq summary{cursor:pointer;list-style:none;padding:14px 16px;font-weight:700;color:#0c3b28;display:flex;justify-content:space-between;gap:12px;font-size:15.5px}\n' +
'.stg .stg-faq summary::-webkit-details-marker{display:none}\n' +
'.stg .stg-faq .stg-sign{color:#157a42;font-weight:800}\n' +
'.stg .stg-faq[open] .stg-sign{transform:rotate(45deg)}\n' +
'.stg .stg-fa{padding:0 16px 15px;font-size:14.5px;color:#2b3d33}\n' +
'.stg .stg-cta{display:flex;gap:12px;flex-wrap:wrap;margin:22px 0 4px}\n' +
'.stg .stg-btn{display:inline-block;background:#157a42;color:#fff;text-decoration:none;font-weight:800;font-size:15px;padding:13px 26px;border-radius:12px}\n' +
'.stg .stg-btn.ghost{background:#fff;color:#0c3b28;border:1px solid #cfe0d6}\n' +
'@media(max-width:640px){.stg{padding:20px 16px 56px}.stg h1{font-size:24px}.stg .stg-lead{font-size:16px}.stg .stg-row,.stg .stg-row.rev{grid-template-columns:1fr;gap:14px}.stg .stg-row.rev .stg-media{order:0}.stg .stg-media img{max-width:230px;margin-left:auto;margin-right:auto}.stg .stg-media .cap{max-width:230px;margin-left:auto;margin-right:auto}.stg .stg-table{font-size:13px}.stg .stg-table th,.stg .stg-table td{padding:8px 9px}.stg .stg-cta{flex-direction:column}.stg .stg-btn{text-align:center}}\n' +
'</style>\n';

const DESC = 'How to store research peptides in Australia, as freeze-dried powder before mixing and as liquid once reconstituted. Temperatures, timeframes and handling backed by peptide manufacturers. Research use only.';

const html =
'<!doctype html>\n<html lang="en-AU">\n<head>\n' +
'<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
'<title>How to Store Peptides: Powder &amp; Reconstituted | Peptide Cartel Guide</title>\n' +
'<meta name="description" content="' + esc(DESC) + '">\n' +
'<link rel="canonical" href="' + URL + '">\n' +
'<meta name="robots" content="index, follow, max-image-preview:large">\n' +
'<meta property="og:type" content="article">\n' +
'<meta property="og:title" content="How to Store Peptides: Powder and Reconstituted">\n' +
'<meta property="og:description" content="' + esc(DESC) + '">\n' +
'<meta property="og:url" content="' + URL + '">\n' +
'<meta property="og:image" content="' + HERO_IMG + '">\n' +
shared.HEAD_ASSETS + STYLE +
'<script type="application/ld+json">' + JSON.stringify(graph) + '</script>\n' +
'</head>\n<body>\n' +
shared.header({ enquireMsg: ENQUIRE }) +
'<main class="stg">\n' +
shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Guides', href: 'shop-peptides.html' }, { name: 'How to store peptides' }]) +

'<p class="stg-up">Storage guide &middot; Last updated ' + LAST_UPDATED_HUMAN + '</p>\n' +
'<h1>How to Store Peptides: Powder and Reconstituted</h1>\n' +
'<p class="stg-lead">A plain-language guide to keeping research peptides stable, both as a freeze-dried powder before mixing and as a liquid once reconstituted, using the storage conditions peptide manufacturers actually recommend.</p>\n' +
img(SITE + '/np-assets/whats-in-package-v2.jpg', 'A Peptide Cartel research peptide kit with vials, bacteriostatic water and handling equipment', 1200, 675).replace('class="stg-img"', 'class="stg-hero"') +
'<div class="stg-flag"><strong>The short version.</strong> Keep the powder dry and out of light. A sealed vial is fine at room temperature for up to about 7 months; the fridge (2C to 8C) extends it to about 7 to 12 months, and the freezer at -20C is for 1 year or longer. Once mixed into liquid, keep it refrigerated and use it soon. Let a cold or frozen vial warm to room temperature before you open it, and keep everything out of direct light.</div>\n' +
'<p class="stg-note">This is laboratory material-handling and stability information for products supplied strictly for laboratory research use only, not for human or veterinary use. It contains no dosing, administration or usage guidance. The temperatures and timeframes below are general guidance; storage times vary by compound and conditions, so the authoritative storage condition and expiry for any product is the one printed on its <a href="coas.html">Certificate of Analysis</a> or vial label.</p>\n' +

/* Quick table */
'<h2>Peptide storage at a glance</h2>\n' +
'<p class="stg-sub">The quick-reference table. Detail and the reasoning are in the sections below.</p>\n' +
quickTableHtml() + '\n' +

/* Powder */
'<h2>Before mixing: storing the powder</h2>\n' +
'<p class="stg-sub">A freeze-dried peptide is at its most stable as a dry powder. This is the state you can store the longest.</p>\n' +
'<div class="stg-row">' +
'<div class="stg-media">' + img(SITE + '/np-assets/pep/klow-80-0.jpg', 'A freeze-dried research peptide vial', 760, 990) + '<div class="cap">A freeze-dried peptide vial. Keep it cold, dry and dark.</div></div>' +
'<div>' + cards(SC.powder) + '</div>' +
'</div>\n' +

/* Reconstituted */
'<h2>Once mixed: storing the liquid</h2>\n' +
'<p class="stg-sub">Reconstituted peptide is much less stable than the powder. Keep it cold and treat it as short-lived.</p>\n' +
'<div class="stg-row rev">' +
'<div>' + cards(SC.reconstituted) + '</div>' +
'<div class="stg-media">' + img(SITE + '/np-assets/pep/bpc-157-10-0.jpg', 'A research peptide vial, kept refrigerated once reconstituted', 760, 990) + '<div class="cap">Once mixed, keep the vial refrigerated and use it soon.</div></div>' +
'</div>\n' +

/* Handling */
'<h2>Handling essentials</h2>\n' +
'<p class="stg-sub">A few small habits protect stability more than anything else: warm before opening, avoid freeze-thaw, and keep out of light.</p>\n' +
'<div class="stg-row">' +
'<div class="stg-media">' + img(SITE + '/np-assets/equip/medical-pen-case.jpg', 'An insulated thermal case for storing peptide vials cold and dark', 900, 900) + '<div class="cap">An insulated case keeps vials cold and out of light.</div></div>' +
'<div>' + cards(SC.handling) + '</div>' +
'</div>\n' +

/* Defer to CoA */
'<h2>Always follow your product\'s Certificate of Analysis</h2>\n' +
'<div class="stg-row rev">' +
'<div><p>Real shelf life is peptide-specific. Sequences with methionine, cysteine or tryptophan oxidise faster, and asparagine or glutamine deamidate, so no single number fits every compound. The figures in this guide are the general industry consensus for a well-kept vial. The condition and expiry that actually apply to your material are the ones printed on that batch\'s certificate.</p>' +
'<p>Every Peptide Cartel batch is matched to an independent <a href="coas.html">Certificate of Analysis</a> from Novagen Analytical Labs, verifiable by key on the lab\'s own website.</p></div>' +
'<div class="stg-media">' + img(SITE + '/np-assets/novagen-coa.jpg', 'A Novagen Analytical Labs Certificate of Analysis for a Peptide Cartel batch', 900, 1160) + '<div class="cap">The batch certificate is the authoritative source for storage and expiry.</div></div>' +
'</div>\n' +

/* FAQ */
'<h2>Frequently asked questions</h2>\n' +
faqHtml() + '\n' +

/* CTA */
'<div class="stg-cta"><a class="stg-btn" href="equipment.html">Shop storage &amp; reconstitution equipment</a><a class="stg-btn ghost" href="shop-peptides.html">Browse the research range</a></div>\n' +
'<p class="stg-note">General peptide storage guidance. Storage times vary by compound and conditions, so always follow the storage condition and expiry printed on your product&rsquo;s Certificate of Analysis or vial label. Peptide Cartel products are supplied for laboratory research use only, not for human or veterinary consumption.</p>\n' +

'</main>\n' +
shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
shared.SITE_JS +
'</body>\n</html>\n';

fs.writeFileSync(path.join(__dirname, SLUG), html, 'utf8');
console.log('build-storageguide: ' + SLUG + ' (' + html.length + ' bytes, ' + SC.faqs.length + ' FAQs, ' + (SC.powder.length + SC.reconstituted.length + SC.handling.length) + ' points)');
