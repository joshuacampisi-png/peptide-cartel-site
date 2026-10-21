/* =====================================================================
   build-shop.js — Peptide Cartel "Shop all peptides" full catalogue
   Image-led catalogue of the full Pepology research range. No prices.
   Each card shows the available strengths (mg/iu) and a "Buy <name>"
   WhatsApp CTA. Featured products first, then a category filter.
   Run: node build-shop.js
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const SITE = 'https://www.peptidecartel.com.au';
const SLUG = 'shop-peptides.html';
const URL = SITE + '/' + SLUG;
const ENQUIRE = "Hi Peptide Cartel, I'd like some help choosing a research peptide.";

const TITLE = 'Shop All Research Peptides | Full Pepology Range | Peptide Cartel';
const DESC = 'Browse the full range of Pepology research compounds supplied by Peptide Cartel Australia, with every available strength shown. Tap Buy on any product to order on WhatsApp. Research use only.';
const OG_IMG = SITE + '/np-assets/opt/desktop-hero.jpg';

const CATEGORIES = ['Metabolic', 'Recovery', 'Regenerative', 'Dermal', 'Longevity', 'Cognitive', 'Performance'];

/* Full range. featured:true for the hero row. strengths = the sizes we sell.
   buyLabel shortens the button text for long names (full name stays in the heading + WhatsApp message). */
const PRODUCTS = [
  // ---- Featured (shown first, in the owner's order) ----
  { name: 'Retatrutide', cat: 'Metabolic', img: 'retatrutide-10mg.jpg', strengths: ['10mg', '20mg', '30mg'], featured: true, blurb: 'A triple agonist of GLP-1, GIP and glucagon, studied in metabolic and weight research.' },
  { name: 'Tirzepatide', cat: 'Metabolic', img: 'tirzepatide.jpg', strengths: ['5mg', '30mg', '40mg', '50mg'], featured: true, blurb: 'A dual GIP and GLP-1 agonist studied in metabolic and weight research.' },
  { name: 'Klow', cat: 'Recovery', img: 'klow-80-0.jpg', strengths: ['80mg'], featured: true, blurb: 'A KPV, GHK-Cu, BPC-157 and TB-500 blend studied for skin and repair research.' },
  { name: 'Glow', cat: 'Dermal', img: 'glow-70-0.jpg', strengths: ['70mg'], featured: true, blurb: 'A GHK-Cu, BPC-157 and TB-500 blend studied for skin and recovery research.' },
  { name: 'BPC-157 + TB-500 (Wolverine Stack)', buyLabel: 'Wolverine Stack', cat: 'Recovery', img: 'bpc-157-plus-tb-500-blend.jpg', strengths: ['10mg', '20mg', '30mg'], featured: true, blurb: 'A recovery blend studied for tissue-repair and flexibility research.' },
  { name: 'NAD+', cat: 'Longevity', img: 'nad-plus-100mg.jpg', strengths: ['100mg', '500mg', '1000mg'], featured: true, blurb: 'A coenzyme studied for cellular energy, metabolism and longevity research.' },
  { name: 'Semax', cat: 'Cognitive', img: 'semax.jpg', strengths: ['10mg', '30mg'], featured: true, blurb: 'A nootropic peptide studied for focus and neuroprotection research.' },
  { name: 'Selank', cat: 'Cognitive', img: 'selank.jpg', strengths: ['10mg', '30mg'], featured: true, blurb: 'An anxiolytic peptide studied for stress and cognition research.' },
  { name: 'HGH', cat: 'Regenerative', img: 'hgh.jpg', strengths: ['10iu', '24iu', '36iu'], featured: true, blurb: 'Recombinant growth hormone studied for recovery and body-composition research.' },
  { name: 'HCG', cat: 'Regenerative', img: 'hcg.jpg', strengths: ['5000iu', '10000iu'], featured: true, blurb: 'A gonadotropin studied for hormonal-axis research.' },
  // ---- Metabolic ----
  { name: 'Semaglutide', cat: 'Metabolic', img: 'semaglutide.jpg', strengths: ['5mg', '30mg'], blurb: 'A GLP-1 agonist studied for appetite and metabolic research.' },
  { name: 'Tesamorelin', cat: 'Metabolic', img: 'tesamorelin.jpg', strengths: ['5mg', '10mg', '20mg'], blurb: 'A stabilised GHRH analogue studied for visceral fat and the growth hormone axis.' },
  { name: 'AOD-9604', cat: 'Metabolic', img: 'aod-9604.jpg', strengths: ['5mg', '10mg'], blurb: 'A growth hormone fragment studied for fat-metabolism research.' },
  { name: 'L-Carnitine', cat: 'Metabolic', img: 'l-carnitine-1200-0.jpg', strengths: ['1200mg'], blurb: 'An amino-acid derivative studied for fatty-acid transport and energy research.' },
  { name: 'Lemon Bottle', cat: 'Metabolic', img: 'lemon-bottle-0.jpg', strengths: [], blurb: 'A multi-ingredient lipolysis solution studied for localised fat-breakdown research.' },
  // ---- Recovery ----
  { name: 'BPC-157', cat: 'Recovery', img: 'bpc-157-10-0.jpg', strengths: ['10mg'], blurb: 'A body-protection compound studied for tendon, gut and tissue-repair research.' },
  { name: 'TB-500 (Thymosin B4)', buyLabel: 'TB-500', cat: 'Recovery', img: 'tb-500-thymosin-b4-10-0.jpg', strengths: ['10mg'], blurb: 'A thymosin beta-4 fragment studied for recovery and cell-migration research.' },
  { name: 'KPV', cat: 'Recovery', img: 'kpv-10-0.jpg', strengths: ['10mg'], blurb: 'An alpha-MSH tripeptide studied for calming inflammatory-pathway research.' },
  { name: 'DSIP', cat: 'Recovery', img: 'dsip-10-0.jpg', strengths: ['10mg'], blurb: 'A delta sleep-inducing peptide studied for sleep and stress research.' },
  { name: 'ARA-290 (Cibinetide)', buyLabel: 'ARA-290', cat: 'Recovery', img: 'ara-290-cibinetide-10-0.jpg', strengths: ['10mg'], blurb: 'An EPO-derived peptide studied for tissue and nerve research.' },
  { name: 'VIP', cat: 'Recovery', img: 'vip-10-0.jpg', strengths: ['10mg'], blurb: 'A vasoactive intestinal peptide studied for immune and gut research.' },
  { name: 'Thymosin Alpha-1', cat: 'Recovery', img: 'thymosin-10-0.jpg', strengths: ['10mg'], blurb: 'A thymic peptide studied for immune-modulation research.' },
  // ---- Regenerative ----
  { name: 'Ipamorelin', cat: 'Regenerative', img: 'ipamorelin-10-0.jpg', strengths: ['10mg'], blurb: 'A selective GH secretagogue studied for growth hormone release research.' },
  { name: 'CJC-1295 (No DAC)', buyLabel: 'CJC-1295', cat: 'Regenerative', img: 'cjc-1295-no-dac-10-0.jpg', strengths: ['10mg'], blurb: 'A short-acting GHRH analogue studied for growth hormone pulse research.' },
  { name: 'CJC-1295 (No DAC) + Ipamorelin Blend', buyLabel: 'CJC-1295 + Ipamorelin', cat: 'Regenerative', img: 'cjc-1295-no-dac-ipamorelin-10-0.jpg', strengths: ['10mg'], blurb: 'A GHRH and secretagogue blend studied for growth hormone pulse research.' },
  { name: 'GHRP-2', cat: 'Regenerative', img: 'ghrp-2-10-0.jpg', strengths: ['10mg'], blurb: 'A GH secretagogue studied for growth hormone release research.' },
  { name: 'GHRP-6', cat: 'Regenerative', img: 'ghrp-6-10-0.jpg', strengths: ['10mg'], blurb: 'A GH secretagogue studied for growth hormone release and appetite research.' },
  { name: 'Sermorelin Acetate', cat: 'Regenerative', img: 'sermorelin-acetate-10-0.jpg', strengths: ['10mg'], blurb: 'A GHRH analogue studied for growth hormone axis research.' },
  // ---- Dermal ----
  { name: 'GHK-Cu', cat: 'Dermal', img: 'ghk-cu-50-0.jpg', strengths: ['50mg', '100mg'], blurb: 'A copper peptide studied for skin, collagen, hair and repair research.' },
  { name: 'Matrixyl', cat: 'Dermal', img: 'matrixyl-10-0.jpg', strengths: ['10mg'], blurb: 'A signal peptide studied for collagen and skin research.' },
  { name: 'Snap-8', cat: 'Dermal', img: 'snap-8-10-0.jpg', strengths: ['10mg'], blurb: 'A peptide studied for expression-line and skin research.' },
  { name: 'Melanotan 1 (MT-1)', buyLabel: 'Melanotan 1', cat: 'Dermal', img: 'melanotan-1-mt-1-10-0.jpg', strengths: ['10mg'], blurb: 'A melanocortin analogue studied for pigmentation research.' },
  { name: 'Melanotan 2 (MT-2)', buyLabel: 'Melanotan 2', cat: 'Dermal', img: 'melanotan-2-mt-2-10-0.jpg', strengths: ['10mg'], blurb: 'A melanocortin agonist studied for pigmentation research.' },
  // ---- Longevity ----
  { name: 'MOTS-C', cat: 'Longevity', img: 'mots-c.jpg', strengths: ['10mg', '20mg', '40mg'], blurb: 'A mitochondrial-derived peptide studied for metabolism and longevity research.' },
  { name: 'Epithalon', cat: 'Longevity', img: 'epithalon-10-0.jpg', strengths: ['10mg'], blurb: 'A tetrapeptide studied for telomerase and ageing research.' },
  { name: 'SS-31', cat: 'Longevity', img: 'ss-31-10-0.jpg', strengths: ['10mg'], blurb: 'A mitochondrial-targeted peptide studied for cellular-energy research.' },
  { name: '5-Amino-1MQ', cat: 'Longevity', img: '5-amino-1mq.jpg', strengths: ['10mg', '20mg', '50mg'], blurb: 'A small molecule studied for NNMT and metabolic-ageing research.' },
  // ---- Cognitive ----
  { name: 'Semax + Selank Blend', buyLabel: 'Semax + Selank', cat: 'Cognitive', img: 'semax-plus-selank-blend-10mg.jpg', strengths: ['10mg', '20mg'], blurb: 'A nootropic blend studied for focus, stress and neuro research.' },
  // ---- Performance ----
  { name: 'Kisspeptin', cat: 'Performance', img: 'kisspeptin-10-0.jpg', strengths: ['10mg'], blurb: 'A signalling peptide studied for reproductive-hormone research.' },
  { name: 'B12', cat: 'Performance', img: 'b12-1-0.jpg', strengths: ['10mg'], blurb: 'A vitamin studied for energy-metabolism research.' },
];

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function slugify(s) { return String(s).toLowerCase().replace(/\+/g, ' plus ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
const WA_GLYPH = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2z"/></svg>';

function card(p) {
  var id = slugify(p.name);
  var buyMsg = "Hi Peptide Cartel, I'd like to order " + p.name + (p.strengths.length ? ' (' + p.strengths.join(', ') + ')' : '') + '. Is it available?';
  var doses = p.strengths.length ? '            <div class="sp-doses" aria-label="Available sizes">' + p.strengths.map(function (s) { return '<span class="sp-dose">' + esc(s) + '</span>'; }).join('') + '</div>\n' : '';
  return (
'        <article class="sp-card" id="' + id + '" data-cat="' + esc(p.cat) + '">\n' +
'          <div class="sp-media"><img src="np-assets/pep/' + p.img + '?v=2" alt="' + esc(p.name) + ' research vial by Pepology" width="760" height="1000" loading="lazy"></div>\n' +
'          <div class="sp-body">\n' +
'            <span class="sp-cat">' + esc(p.cat) + '</span>\n' +
'            <h3 class="sp-name">' + esc(p.name) + '</h3>\n' +
doses +
'            <p class="sp-blurb">' + esc(p.blurb) + '</p>\n' +
'            <a class="sp-buy" data-wa data-wa-msg="' + esc(buyMsg) + '" href="' + shared.waHref(buyMsg) + '" target="_blank" rel="noopener" aria-label="Buy ' + esc(p.name) + ' on WhatsApp">' + WA_GLYPH + ' Buy ' + esc(p.buyLabel || p.name) + '</a>\n' +
'          </div>\n' +
'        </article>\n'
  );
}

const chips = ['All'].concat(CATEGORIES).map(function (c, i) {
  return '<button type="button" class="sp-chip' + (i === 0 ? ' active' : '') + '" data-filter="' + (c === 'All' ? 'all' : esc(c)) + '" aria-controls="spGrid" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + esc(c) + '</button>';
}).join('');

const jsonld = [
  { "@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
    { "@type": "ListItem", "position": 1, "name": "Home", "item": SITE + '/' },
    { "@type": "ListItem", "position": 2, "name": "Shop all peptides", "item": URL } ] },
  { "@context": "https://schema.org", "@type": "CollectionPage", "name": "Shop all research peptides", "description": DESC, "url": URL,
    "isPartOf": { "@id": SITE + '/#website' },
    "mainEntity": { "@type": "ItemList", "numberOfItems": PRODUCTS.length,
      "itemListElement": PRODUCTS.map(function (p, i) { return { "@type": "ListItem", "position": i + 1, "name": p.name, "url": URL + '#' + slugify(p.name), "image": SITE + '/np-assets/pep/' + p.img }; }) } }
];

const STYLE = `
  .sp-hero{ background:linear-gradient(180deg,#effaf2 0%, #ffffff 100%); border-bottom:1px solid var(--line); padding:clamp(38px,6vw,64px) 0 clamp(30px,4vw,44px); }
  .sp-hero .wrap{ max-width:860px; text-align:center; }
  .sp-eyebrow{ font-family:var(--label); font-weight:600; font-size:12px; letter-spacing:.08em; text-transform:uppercase; color:var(--accent); margin-bottom:13px; }
  .sp-hero h1{ font-family:'Plus Jakarta Sans',sans-serif; font-weight:800; font-size:clamp(30px,5vw,46px); line-height:1.08; color:var(--navy); margin:0 0 15px; letter-spacing:-.01em; }
  .sp-hero .lead{ font-size:clamp(16px,2.2vw,18.5px); line-height:1.6; color:var(--muted); margin:0 auto 8px; max-width:640px; }
  .sp-ruo{ margin:18px 0 0; font-family:var(--label); font-size:11.5px; letter-spacing:.01em; color:#55705f; text-transform:none; }

  .sp-filterbar{ position:sticky; top:var(--header-h,60px); z-index:30; background:rgba(255,255,255,.94); backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px); border-bottom:1px solid var(--line); }
  .sp-filters{ max-width:var(--maxw); margin:0 auto; padding:12px var(--gutter); display:flex; gap:8px; overflow-x:auto; scrollbar-width:none; }
  .sp-filters::-webkit-scrollbar{ display:none; }
  .sp-chip{ flex:none; font-family:var(--label); font-size:13px; font-weight:600; letter-spacing:0; text-transform:none; color:var(--navy); background:#f2f8f6; border:1px solid transparent; border-radius:999px; padding:9px 16px; cursor:pointer; transition:background .15s, color .15s, border-color .15s; }
  .sp-chip:hover{ border-color:var(--blue); color:var(--blue); }
  .sp-chip.active{ background:var(--navy); color:#fff; border-color:var(--navy); }

  .sp-wrap{ padding:clamp(28px,4vw,48px) 0 clamp(48px,6vw,80px); }
  .sp-grid{ max-width:var(--maxw); margin:0 auto; padding:0 var(--gutter); display:grid; grid-template-columns:repeat(4,1fr); gap:20px; align-items:stretch; }
  .sp-card{ display:flex; flex-direction:column; background:#fff; border:1px solid var(--line2); border-radius:18px; overflow:hidden; box-shadow:var(--shadow-soft); transition:transform .18s var(--ease,ease), box-shadow .18s var(--ease,ease), border-color .18s; }
  .sp-card:hover{ transform:translateY(-3px); box-shadow:0 14px 34px rgba(12,59,40,.12); border-color:#cfe6d8; }
  .sp-media{ background:#fff; border-bottom:1px solid var(--line); aspect-ratio:1/1; display:flex; align-items:center; justify-content:center; padding:12px; }
  .sp-media img{ width:100%; height:100%; object-fit:contain; display:block; }
  .sp-body{ display:flex; flex-direction:column; gap:8px; padding:15px 16px 16px; flex:1; }
  .sp-cat{ align-self:flex-start; font-family:var(--label); font-size:11px; font-weight:600; letter-spacing:.02em; text-transform:none; color:var(--chip-ink); background:var(--chip-fill); border-radius:6px; padding:3px 9px; }
  .sp-name{ font-family:'Plus Jakarta Sans',sans-serif; font-weight:800; font-size:16px; line-height:1.22; color:var(--navy); margin:0; overflow-wrap:break-word; }
  .sp-doses{ display:flex; flex-wrap:wrap; gap:5px; margin:0 0 1px; }
  .sp-dose{ font-family:var(--label); font-variant-numeric:tabular-nums; font-size:11px; font-weight:600; letter-spacing:.02em; color:var(--navy); background:#f1f7f3; border:1px solid var(--line2); border-radius:6px; padding:2px 7px; }
  .sp-blurb{ margin:0 0 4px; font-size:13.5px; line-height:1.5; color:var(--muted); flex:1; }
  .sp-buy{ margin-top:auto; display:inline-flex; align-items:center; justify-content:center; gap:8px; text-align:center; background:var(--navy); color:#fff; font-weight:700; font-size:14.5px; text-decoration:none; padding:12px 14px; border-radius:12px; overflow-wrap:break-word; transition:background .15s, transform .15s; }
  .sp-buy:hover{ background:var(--navy-hover); transform:translateY(-1px); }
  .sp-buy svg{ flex:none; }

  .sp-empty{ display:none; max-width:var(--maxw); margin:20px auto 0; padding:0 var(--gutter); text-align:center; color:var(--muted); font-size:15px; }

  .sp-help{ padding:0 0 clamp(48px,6vw,80px); }
  .sp-help-card{ max-width:820px; margin:0 auto; background:var(--navy); border-radius:24px; padding:clamp(32px,5vw,48px); text-align:center; color:#fff; }
  .sp-help-card h2{ font-family:'Plus Jakarta Sans',sans-serif; font-weight:800; font-size:clamp(23px,3.2vw,30px); margin:0 0 12px; }
  .sp-help-card p{ font-size:16px; line-height:1.6; color:#bfe0cd; margin:0 auto 22px; max-width:520px; }
  .sp-help-wa{ display:inline-flex; align-items:center; gap:10px; background:#25D366; color:#0a2e1e; font-weight:800; font-size:16px; border-radius:14px; padding:15px 26px; text-decoration:none; box-shadow:0 10px 30px rgba(37,211,102,.35); transition:transform .15s; }
  .sp-help-wa:hover{ transform:translateY(-2px); }

  @media (max-width:1000px){ .sp-grid{ grid-template-columns:repeat(3,1fr); } }
  @media (max-width:720px){ .sp-grid{ grid-template-columns:repeat(2,1fr); gap:14px; padding-left:var(--gutter-mobile,20px); padding-right:var(--gutter-mobile,20px); } .sp-filters{ padding-left:var(--gutter-mobile,20px); padding-right:var(--gutter-mobile,20px); } }
  @media (max-width:440px){ .sp-name{ font-size:15px; } .sp-blurb{ font-size:13px; } }
`;

const html =
'<!doctype html>\n<html lang="en-AU">\n<head>\n' +
'<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
'<title>' + TITLE + '</title>\n' +
'<meta name="description" content="' + DESC + '">\n' +
'<link rel="canonical" href="' + URL + '">\n' +
'<meta name="robots" content="index, follow, max-image-preview:large">\n' +
'<meta name="theme-color" content="#0c3b28">\n' +
'<meta property="og:type" content="website">\n<meta property="og:site_name" content="Peptide Cartel">\n' +
'<meta property="og:title" content="Shop all research peptides, the full Pepology range | Peptide Cartel">\n' +
'<meta property="og:description" content="' + DESC + '">\n' +
'<meta property="og:url" content="' + URL + '">\n' +
'<meta property="og:image" content="' + OG_IMG + '">\n' +
'<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n' +
'<meta property="og:image:alt" content="The full Pepology research peptide range">\n' +
'<meta name="twitter:card" content="summary_large_image">\n' +
'<meta name="twitter:title" content="Shop all research peptides, the full Pepology range | Peptide Cartel">\n' +
'<meta name="twitter:description" content="' + DESC + '">\n<meta name="twitter:image" content="' + OG_IMG + '">\n' +
'<meta name="twitter:image:alt" content="The full Pepology research peptide range">\n' +
'<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
shared.HEAD_ASSETS +
'<style>' + STYLE + '</style>\n' +
jsonld.map(function (o) { return '<script type="application/ld+json">' + JSON.stringify(o) + '</script>'; }).join('\n') + '\n' +
'</head>\n<body>\n' +
shared.header({ enquireMsg: ENQUIRE }) +
shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Shop all peptides' }]) +
'<main id="main">\n' +

'  <section class="sp-hero">\n    <div class="wrap">\n' +
'      <div class="sp-eyebrow">The full range</div>\n' +
'      <h1>Shop all peptides</h1>\n' +
'      <p class="lead">Every research compound in the Pepology range, ' + PRODUCTS.length + ' products across metabolic, recovery, longevity, skin and more, with all the strengths we stock. Tap <b>Buy</b> on any product and it opens WhatsApp so we can sort your order.</p>\n' +
'      <p class="sp-ruo">Research use only. Not for human consumption.</p>\n' +
'    </div>\n  </section>\n\n' +

'  <div class="sp-filterbar">\n    <div class="sp-filters" role="group" aria-label="Filter products by category">' + chips + '</div>\n  </div>\n\n' +

'  <section class="sp-wrap">\n' +
'    <h2 class="sr-only">All research compounds</h2>\n' +
'    <p class="sr-only" id="spStatus" role="status" aria-live="polite"></p>\n' +
'    <div class="sp-grid" id="spGrid">\n' +
PRODUCTS.map(card).join('') +
'    </div>\n' +
'    <p class="sp-empty" id="spEmpty" role="status">No products in this category.</p>\n' +
'  </section>\n\n' +

'  <section class="sp-help">\n    <div class="wrap" style="max-width:var(--maxw);">\n' +
'      <div class="sp-help-card">\n' +
'        <h2>Not sure which one?</h2>\n' +
'        <p>Message us on WhatsApp and we will help you choose the right research compound and sort your order, no pressure.</p>\n' +
'        <a class="sp-help-wa" data-wa data-wa-msg="' + esc(ENQUIRE) + '" href="' + shared.waHref(ENQUIRE) + '" target="_blank" rel="noopener">' + shared.WA_ICON + ' Chat on WhatsApp</a>\n' +
'      </div>\n    </div>\n  </section>\n' +

'</main>\n' +
shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
shared.SITE_JS +
'<script>\n(function(){\n' +
'  var grid=document.getElementById("spGrid"); if(!grid) return;\n' +
'  var chips=[].slice.call(document.querySelectorAll(".sp-chip"));\n' +
'  var cards=[].slice.call(grid.querySelectorAll(".sp-card"));\n' +
'  var empty=document.getElementById("spEmpty");\n' +
'  var status=document.getElementById("spStatus");\n' +
'  chips.forEach(function(chip){\n' +
'    chip.addEventListener("click", function(){\n' +
'      var f=chip.getAttribute("data-filter");\n' +
'      chips.forEach(function(c){ c.classList.toggle("active", c===chip); c.setAttribute("aria-pressed", c===chip?"true":"false"); });\n' +
'      var shown=0;\n' +
'      cards.forEach(function(card){ var ok=(f==="all"||card.getAttribute("data-cat")===f); card.style.display=ok?"":"none"; if(ok) shown++; });\n' +
'      if(empty) empty.style.display=shown?"none":"block";\n' +
'      if(status) status.textContent=shown+" product"+(shown===1?"":"s")+" shown"+(f==="all"?"":" in "+f);\n' +
'    });\n' +
'  });\n' +
'})();\n</script>\n' +
'</body>\n</html>\n';

fs.writeFileSync(path.join(__dirname, SLUG), html);
console.log('wrote ' + SLUG + ' (' + html.length + ' bytes, ' + PRODUCTS.length + ' products, ' + PRODUCTS.filter(function (p) { return p.featured; }).length + ' featured)');
