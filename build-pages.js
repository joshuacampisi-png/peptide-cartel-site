/* =====================================================================
   build-pages.js — Peptide Cartel static content pages
   Generates the peptides hub, the locations hub, and the trust pages
   (about, sourcing-and-testing, research-use-only, contact) from
   pages-content.json, using the shared chrome (build-shared) + loc.css.
   Run: node build-pages.js
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');
const { LOCATIONS } = require('./build-locations');

const SITE = 'https://peptidecartelaustralia.com';
const PUBLISH = '2026-06-25';

const GOLD_ACCENT = { ac: '#E8C66B', tint: 'rgba(201,162,39,.08)', border: 'rgba(201,162,39,.25)', soft: 'rgba(201,162,39,.1)' };
const ACCENTS = {
  blue: GOLD_ACCENT,
  green: GOLD_ACCENT,
  teal: GOLD_ACCENT,
  amber: GOLD_ACCENT,
};

// key -> page meta (slug, accent, breadcrumb label, schema type, special block)
const PAGES = {
  'peptides': { slug: 'peptides', accent: 'blue', crumb: 'Peptide guides', type: 'CollectionPage', special: 'guides', og: 'np-assets/glow-kit-v2.jpg' },
  'about': { slug: 'about', accent: 'blue', crumb: 'About', type: 'AboutPage', og: 'np-assets/opt/desktop-hero.jpg' },
  'sourcing-and-testing': { slug: 'sourcing-and-testing', accent: 'teal', crumb: 'Sourcing & testing', type: 'WebPage', special: 'coa', og: 'np-assets/novagen-coa.jpg' },
  'research-use-only': { slug: 'research-use-only', accent: 'amber', crumb: 'Research-use-only', type: 'WebPage', og: 'np-assets/opt/desktop-hero.jpg' },
  'contact': { slug: 'contact', accent: 'green', crumb: 'Contact', type: 'ContactPage', og: 'np-assets/opt/desktop-hero.jpg' },
  'privacy': { slug: 'privacy', accent: 'blue', crumb: 'Privacy & cookies', type: 'WebPage', og: 'np-assets/opt/desktop-hero.jpg' },
  'wholesale': { slug: 'wholesale', accent: 'green', crumb: 'Wholesale', type: 'WebPage', special: 'wholesale', og: 'np-assets/opt/desktop-hero.jpg' },
  'blog': { slug: 'blog', accent: 'blue', crumb: 'Blog', type: 'Blog', special: 'bloglibrary', og: 'np-assets/opt/desktop-hero.jpg' },
};

const GUIDE_CARDS = [
  { href: 'retatrutide-peptide.html', name: 'Retatrutide', tag: 'METABOLIC', ac: '#157a42', tint: '#e7f6ee', img: 'np-assets/rt60-kit-v2.jpg', blurb: 'The GLP-1, GIP and glucagon triple agonist, studied in trials for weight and metabolic outcomes.' },
  { href: 'ghk-cu-copper-peptide.html', name: 'GHK-Cu', tag: 'SKIN & REPAIR', ac: '#1B7A4B', tint: '#E4F4EC', img: 'np-assets/glow-kit-v2.jpg', blurb: 'The copper peptide behind GLOW, studied for skin, collagen, hair and tissue repair.' },
  { href: 'bpc-157-peptide.html', name: 'BPC-157', tag: 'REGENERATIVE', ac: '#0c6b4e', tint: '#e4f4ec', img: 'np-assets/wolverine-kit.jpg', blurb: 'The body protection compound, studied for tendon, gut and tissue repair.' },
  { href: 'tb-500-peptide.html', name: 'TB-500', tag: 'RECOVERY', ac: '#1B7A4B', tint: '#E4F4EC', img: 'np-assets/wolverine-kit.jpg', blurb: 'A Thymosin Beta-4 fragment, studied for cell migration, recovery and flexibility.' },
  { href: 'kpv-peptide.html', name: 'KPV', tag: 'ANTI-INFLAMMATORY', ac: '#8a6a00', tint: '#faf3d6', img: 'np-assets/klow-kit.jpg', blurb: 'An alpha-MSH tripeptide, studied for calming inflammatory pathways in gut and skin research.' },
  { href: 'ss-31-elamipretide.html', name: 'SS-31', tag: 'MITOCHONDRIAL', ac: '#157a5a', tint: '#e6f4ee', img: 'np-assets/ss31-kit.jpg', blurb: 'The mitochondrial peptide elamipretide, studied for cellular energy and oxidative stress.' },
  { href: 'tesamorelin-peptide.html', name: 'Tesamorelin', tag: 'GROWTH HORMONE', ac: '#0c6b4e', tint: '#e4f4ec', img: 'np-assets/whats-in-package-v2.jpg', blurb: 'A stabilised GHRH analogue, studied for visceral fat and the growth-hormone axis.' },
];

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function txt(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function clampMeta(m) { m = String(m || '').trim(); if (m.length <= 160) return m; var c = m.slice(0, 158), sp = c.lastIndexOf(' '); if (sp > 120) c = c.slice(0, sp); return c.replace(/[\s,;:.]+$/, '') + '.'; }
function cleanTitle(t) { return String(t || '').replace(/\s*[|–-]\s*Peptide Cartel\s*$/i, '').trim(); }

const CHECK = '<svg class="li-ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
function block(b) {
  if (b.type === 'p') return '<p>' + txt(b.text) + '</p>';
  if (b.type === 'list') return (b.title ? '<p class="list-h">' + txt(b.title) + '</p>' : '') + '<ul class="blog-list">' + (b.items || []).map(function (i) { return '<li>' + CHECK + '<span>' + txt(i) + '</span></li>'; }).join('') + '</ul>';
  if (b.type === 'callout') return '<div class="blog-callout"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg><p>' + txt(b.text) + '</p></div>';
  if (b.type === 'quote') return '<blockquote class="blog-quote">' + txt(b.text) + '</blockquote>';
  if (b.type === 'stat') { var fig = b.figure || b.title || ''; var lab = b.label || b.text || ''; if (!fig) return ''; return '<div class="blog-stat"><span class="bs-fig">' + txt(fig) + '</span><span class="bs-lab">' + txt(lab) + '</span></div>'; }
  return '';
}
function sections(arr) { return arr.map(function (s) { return '<section class="blog-sec" id="' + esc(s.id) + '"><h2>' + txt(s.h2) + '</h2>' + (s.blocks || []).map(block).join('') + '</section>'; }).join('\n'); }
function faqHtml(faq) { return (faq || []).map(function (f) { return '<details class="faq-item"><summary class="faq-q"><span>' + txt(f.q) + '</span><span class="sign">+</span></summary><div class="faq-a"><p>' + txt(f.a) + '</p></div></details>'; }).join('\n'); }

function guidesGrid() {
  return '<section class="blog-sec" id="all-guides"><h2>Every peptide, explained</h2><div class="hub-grid">' +
    GUIDE_CARDS.map(function (g) {
      return '<a class="hub-card" href="' + g.href + '" style="--c:' + g.ac + ';--t:' + g.tint + '">' +
        '<div class="hub-card-img" style="background:#0f0f0f url(\'' + g.img + '\') center/contain no-repeat"></div>' +
        '<div class="hub-card-body"><span class="hub-tag">' + g.tag + '</span><span class="hub-name">' + g.name + '</span>' +
        '<p>' + txt(g.blurb) + '</p><span class="hub-go">Read the guide &rarr;</span></div></a>';
    }).join('') + '</div></section>';
}

const ARTICLE_LINKS = [
  { href: 'glow-peptide-blend.html', name: 'GLOW peptide blend', desc: 'What the GHK-Cu, BPC-157 and TB-500 blend is studied for.' },
  { href: 'bpc-157-vs-tb-500.html', name: 'BPC-157 vs TB-500', desc: 'How the two recovery research peptides compare.' },
  { href: 'retatrutide-vs-tirzepatide.html', name: 'Retatrutide vs Tirzepatide', desc: 'The GLP-class agonists compared by receptor target.' },
  { href: 'is-bpc-157-legal-australia.html', name: 'Is BPC-157 legal in Australia?', desc: 'The TGA scheduling and research-use-only status, explained.' },
  { href: 'where-to-buy-research-peptides-australia.html', name: 'Where to buy research peptides in Australia', desc: 'How to choose a lab-verified, transparent supplier.' },
  { href: 'retatrutide-australia.html', name: 'Retatrutide in Australia', desc: 'Status, research interest and how it is supplied.' },
  { href: 'bacteriostatic-water-peptides.html', name: 'Bacteriostatic water for peptides', desc: 'What it is and why it is used to reconstitute peptides.' },
  { href: 'how-to-reconstitute-peptides.html', name: 'How to reconstitute peptides', desc: 'The lab process and the concentration maths.' },
  { href: 'peptide-pen-vs-insulin-needle.html', name: 'Peptide pen vs insulin needle', desc: 'Why kits use a reusable pen: sterility, potency and precise dosing.' },
  { href: 'tirzepatide-australia.html', name: 'Tirzepatide in Australia', desc: 'The dual GIP and GLP-1 agonist: research interest, status and supply.' },
  { href: 'semaglutide-australia.html', name: 'Semaglutide in Australia', desc: 'The GLP-1 agonist studied for appetite and metabolic research.' },
  { href: 'eli-lilly-tirzepatide-australia.html', name: 'Eli Lilly vs research tirzepatide', desc: 'Branded Mounjaro versus research-grade tirzepatide, compared honestly.' },
  { href: 'mots-c-australia.html', name: 'MOTS-C in Australia', desc: 'The mitochondrial-derived peptide studied for metabolism and longevity.' },
  { href: 'nad-plus-australia.html', name: 'NAD+ in Australia', desc: 'The coenzyme studied for cellular energy, metabolism and longevity.' },
  { href: 'ipamorelin-australia.html', name: 'Ipamorelin in Australia', desc: 'The selective GH secretagogue studied for clean growth hormone release.' },
  { href: 'cjc-1295-australia.html', name: 'CJC-1295 in Australia', desc: 'The GHRH analogue studied for growth hormone pulse research.' },
  { href: 'semax-australia.html', name: 'Semax in Australia', desc: 'The nootropic peptide studied for focus and neuroprotection.' },
  { href: 'selank-australia.html', name: 'Selank in Australia', desc: 'The anxiolytic peptide studied for stress and calm-cognition research.' },
  { href: 'hgh-australia.html', name: 'HGH in Australia', desc: 'Recombinant growth hormone studied for recovery and body composition.' },
  { href: 'aod-9604-australia.html', name: 'AOD-9604 in Australia', desc: 'The growth hormone fragment studied for fat-metabolism research.' },
  { href: 'melanotan-2-australia.html', name: 'Melanotan 2 in Australia', desc: 'The melanocortin agonist studied for pigmentation research.' },
  { href: 'hcg-australia.html', name: 'HCG in Australia', desc: 'Human chorionic gonadotropin is one of the most closely mapped glycoprotein hormones in the literature, studie' },
  { href: 'l-carnitine-australia.html', name: 'L-Carnitine in Australia', desc: 'L-Carnitine is the amino-acid derivative at the centre of mitochondrial energy research, studied for its oblig' },
  { href: 'lemon-bottle-australia.html', name: 'Lemon Bottle in Australia', desc: 'Lemon Bottle is the multi-ingredient lipolysis solution that has become one of the most talked about compounds' },
  { href: 'dsip-australia.html', name: 'DSIP in Australia', desc: 'Delta sleep-inducing peptide, or DSIP, is a naturally occurring nonapeptide studied for its association with s' },
  { href: 'ara-290-australia.html', name: 'ARA-290 in Australia', desc: 'Inside erythropoietin sits a single active fragment that is studied for tissue repair without driving red bloo' },
  { href: 'vip-australia.html', name: 'VIP in Australia', desc: 'A reference guide to the 28-amino-acid neuropeptide studied for immune modulation, gut physiology and chronic ' },
  { href: 'thymosin-alpha-1-australia.html', name: 'Thymosin Alpha-1 in Australia', desc: 'Thymosin Alpha-1, also written Ta1 and known in the clinical literature as thymalfasin, is one of the most stu' },
  { href: 'cjc-1295-ipamorelin-australia.html', name: 'CJC-1295 + Ipamorelin', desc: 'CJC-1295 (No DAC) and Ipamorelin is the classic GHRH-plus-secretagogue blend studied for pulsatile growth horm' },
  { href: 'ghrp-2-australia.html', name: 'GHRP-2 in Australia', desc: 'A reference guide to GHRP-2, the synthetic growth hormone secretagogue studied for its action at the ghrelin r' },
  { href: 'ghrp-6-australia.html', name: 'GHRP-6 in Australia', desc: 'A plain-English reference on GHRP-6, a first-generation growth hormone secretagogue studied for its action at ' },
  { href: 'sermorelin-australia.html', name: 'Sermorelin in Australia', desc: 'Sermorelin acetate is a synthetic GHRH (1-29) analogue studied for its role in the growth hormone axis.' },
  { href: 'matrixyl-australia.html', name: 'Matrixyl in Australia', desc: 'Matrixyl, the palmitoylated pentapeptide Pal-KTTKS, is the matrikine that put collagen signalling on the map.' },
  { href: 'snap-8-australia.html', name: 'Snap-8 in Australia', desc: 'A reference-grade overview of SNAP-8, the acetylated octapeptide studied for expression-line and neurocosmetic' },
  { href: 'melanotan-1-australia.html', name: 'Melanotan 1 in Australia', desc: 'A plain reference on Melanotan 1 for laboratory audiences in Australia.' },
  { href: 'epithalon-australia.html', name: 'Epithalon in Australia', desc: 'Epithalon, also written Epitalon and known by its amino acid sequence Ala-Glu-Asp-Gly (AEDG), is the tetrapept' },
  { href: '5-amino-1mq-australia.html', name: '5-Amino-1MQ in Australia', desc: 'A plain-English authority guide to 5-Amino-1MQ, the membrane-permeable NNMT inhibitor studied in NAD salvage a' },
  { href: 'semax-selank-australia.html', name: 'Semax + Selank', desc: 'A single reference for how Semax and Selank are studied together in cognitive and stress research, what recept' },
  { href: 'kisspeptin-australia.html', name: 'Kisspeptin in Australia', desc: 'Kisspeptin is the signalling peptide named in study after study as the master switch of the reproductive-hormo' },
  { href: 'b12-australia.html', name: 'B12 in Australia', desc: 'Vitamin B12, studied here as methylcobalamin, is the cobalt-containing cofactor that sits at the centre of how' },
  { href: 'what-is-a-research-peptide.html', name: 'What is a research peptide?', desc: 'The category explained: research use only vs medicines.' },
  { href: 'how-to-read-a-peptide-coa.html', name: 'How to read a peptide COA', desc: 'HPLC, mass spec and verifying a certificate of analysis.' },
  { href: 'ghk-cu-vs-bpc-157.html', name: 'GHK-Cu vs BPC-157', desc: 'How the copper and repair peptides compare.' },
  { href: 'wolverine-stack-guide.html', name: 'Wolverine stack guide', desc: 'BPC-157 + TB-500, what the recovery stack is studied for.' },
  { href: 'klow-blend-guide.html', name: 'KLOW blend guide', desc: 'The four-peptide blend: GHK-Cu, BPC-157, TB-500, KPV.' },
  { href: 'kpv-for-gut-health.html', name: 'KPV for gut health', desc: 'What KPV is studied for in gut research.' },
  { href: 'peptide-storage-and-shelf-life.html', name: 'Peptide storage & shelf life', desc: 'Storing lyophilised and reconstituted research vials.' },
  { href: 'peptide-needles-and-syringes.html', name: 'Peptide needles & syringes', desc: 'The consumables for research reconstitution and handling.' },
];
function articlesSection() {
  return '<section class="blog-sec" id="resources"><h2>Guides, comparisons &amp; resources</h2><div class="res-list">' +
    ARTICLE_LINKS.map(function (a) { return '<a class="res-item" href="' + a.href + '"><span class="res-n">' + esc(a.name) + '</span><span class="res-d">' + esc(a.desc) + '</span></a>'; }).join('') +
    '</div></section>';
}
/* Wholesale enquiry form. No backend: on submit it composes the entered
   details into a WhatsApp message and opens click-to-chat to WA, matching the
   site's WhatsApp-first contact model. The buyer sends it themselves. */
function wholesaleForm() {
  var f = '<span class="wf-req">*</span>';
  return '<section class="blog-sec" id="wholesale-form"><h2>Wholesale enquiry</h2>' +
    '<p>Tell us who you are and where you are based and we will come straight back with wholesale pricing and terms. It opens WhatsApp with your details ready to send, no obligation.</p>' +
    '<form id="wfForm" class="wf">' +
    '<div class="wf-row"><label class="wf-lab" for="wf-name">Your name' + f + '</label><input class="wf-in" id="wf-name" type="text" required autocomplete="name"></div>' +
    '<div class="wf-row"><label class="wf-lab" for="wf-biz">Business name</label><input class="wf-in" id="wf-biz" type="text" autocomplete="organization"></div>' +
    '<div class="wf-row"><label class="wf-lab" for="wf-area">Area or region' + f + '</label><input class="wf-in" id="wf-area" type="text" required placeholder="e.g. Gold Coast, QLD"></div>' +
    '<div class="wf-row"><label class="wf-lab" for="wf-contact">Phone or email' + f + '</label><input class="wf-in" id="wf-contact" type="text" required autocomplete="tel"></div>' +
    '<div class="wf-row"><label class="wf-lab" for="wf-interest">What are you after?</label><input class="wf-in" id="wf-interest" type="text" placeholder="Products and rough monthly volume"></div>' +
    '<div class="wf-row"><label class="wf-lab" for="wf-msg">Message</label><textarea class="wf-in wf-ta" id="wf-msg" rows="4"></textarea></div>' +
    '<button type="submit" class="wf-submit">' + shared.WA_ICON + ' Send enquiry on WhatsApp</button>' +
    '<p class="wf-note">Your details go straight to our team on WhatsApp. We reply to wholesale enquiries within one business day.</p>' +
    '</form></section>';
}
var WHOLESALE_SCRIPT = '<script>(function(){var f=document.getElementById("wfForm");if(!f)return;f.addEventListener("submit",function(e){e.preventDefault();function v(id){var el=document.getElementById(id);return el?el.value.trim():"";}var L=["Hi Peptide Cartel, I would like a wholesale enquiry."];L.push("Name: "+v("wf-name"));var b=v("wf-biz");if(b)L.push("Business: "+b);L.push("Area: "+v("wf-area"));L.push("Contact: "+v("wf-contact"));var i=v("wf-interest");if(i)L.push("Interested in: "+i);var m=v("wf-msg");if(m)L.push("Message: "+m);window.open("https://wa.me/' + shared.WA + '?text="+encodeURIComponent(L.join("\\n")),"_blank","noopener");});})();</script>';

/* Blog library: image-card grid of every research guide, built from
   articles-content.json. Each card uses the blog's generated fal.ai hero art
   (art-<key>.jpg). Peptide "in Australia" guides lead, then the rest. */
function blogLibrary() {
  var arts = [];
  try { arts = JSON.parse(fs.readFileSync(path.join(__dirname, 'articles-content.json'), 'utf8')); } catch (e) { arts = []; }
  function card(a) {
    var key = a.key, d = a.data || {};
    var title = cleanTitle((d.seo && d.seo.title) || key);
    var ex = (d.hero && d.hero.dek) ? d.hero.dek : ((d.seo && d.seo.metaDescription) || '');
    var tag = /-australia$/.test(key) ? 'RESEARCH GUIDE' : (/-vs-/.test(key) ? 'COMPARISON' : 'GUIDE');
    var img = 'np-assets/art-' + key + '.jpg';
    var hasImg = fs.existsSync(path.join(__dirname, img));
    var style = hasImg
      ? "background-image:linear-gradient(180deg,rgba(8,8,8,.15),rgba(8,8,8,.62)),url('" + img + "?v=20261018');"
      : "background:linear-gradient(135deg,#141414,#0f0f0f);";
    return '<a class="blog-card" href="' + key + '.html"><div class="blog-card-img" style="' + style + '"><span class="blog-card-tag">' + tag + '</span></div>' +
      '<div class="blog-card-body"><h3 class="blog-card-title">' + txt(title) + '</h3><p class="blog-card-ex">' + txt(ex) + '</p><span class="blog-card-go">Read the guide &rarr;</span></div></a>';
  }
  var au = arts.filter(function (a) { return /-australia$/.test(a.key); });
  var rest = arts.filter(function (a) { return !/-australia$/.test(a.key); });
  var out = '';
  if (au.length) out += '<section class="blog-sec" id="peptide-guides"><h2>Peptide research guides</h2><div class="blog-lib">' + au.map(card).join('') + '</div></section>';
  if (rest.length) out += '<section class="blog-sec" id="more-guides"><h2>Comparisons, how-tos and resources</h2><div class="blog-lib">' + rest.map(card).join('') + '</div></section>';
  return out;
}

function locationsGrid() {
  var states = LOCATIONS.filter(function (l) { return l.kind === 'state'; });
  var cities = LOCATIONS.filter(function (l) { return l.kind === 'city'; });
  function pill(l) { return '<a href="' + l.slug + '.html">' + l.name + '</a>'; }
  return '<section class="blog-sec" id="states"><h2>By state &amp; territory</h2><div class="loc-grid">' + states.map(pill).join('') + '</div></section>' +
    '<section class="blog-sec" id="cities"><h2>By city</h2><div class="loc-grid">' + cities.map(pill).join('') + '</div></section>';
}

function STYLE(t) {
  return [
    ':root{ --ac:' + t.ac + '; --ac-tint:' + t.tint + '; --ac-border:' + t.border + '; --ac-soft:' + t.soft + '; }',
    '.blog-hero{ position:relative; background:linear-gradient(180deg,#0f0f0f 0%,#0B0B0B 100%); border-bottom:1px solid rgba(201,162,39,.18); color:#F3EEE3; overflow:hidden; }',
    '.bh-glow{ position:absolute; top:-140px; right:-100px; width:520px; height:520px; border-radius:50%; background:radial-gradient(circle, rgba(201,162,39,.16), rgba(201,162,39,0) 66%); pointer-events:none; }',
    '.bh-net{ position:absolute; inset:0; width:100%; height:100%; opacity:.5; pointer-events:none; }',
    '.bh-net line{ stroke:#C9A227; stroke-width:1; opacity:.18; } .bh-net circle{ fill:#E8C66B; opacity:.35; }',
    '.bh-inner{ position:relative; z-index:2; max-width:880px; margin:0 auto; padding:54px 24px 52px; }',
    '.bh-eyebrow{ display:inline-block; font-family:var(--label); font-size:12px; font-weight:700; letter-spacing:.1em; text-transform:uppercase; color:#E8C66B; background:rgba(201,162,39,.12); border:1px solid rgba(201,162,39,.40); padding:6px 13px; border-radius:999px; margin-bottom:18px; }',
    '.blog-hero h1{ font-family:var(--font-display),"Bebas Neue",sans-serif; font-weight:400; font-size:clamp(40px,6vw,66px); line-height:1.02; letter-spacing:.012em; text-transform:uppercase; color:#F3EEE3; margin:0 0 16px; max-width:20ch; text-wrap:balance; }',
    '.bh-dek{ font-size:18.5px; line-height:1.6; color:#C9C3B6; margin:0; max-width:60ch; }',
    '.page-body{ max-width:760px; margin:0 auto; padding:46px 24px 8px; }',
    '.blog-sec{ scroll-margin-top:120px; }',
    '.page-body h2{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:clamp(23px,3vw,31px); line-height:1.16; letter-spacing:-.02em; color:var(--navy); margin:38px 0 14px; }',
    '.page-body p{ font-size:17px; line-height:1.75; color:#C9C3B6; margin:0 0 18px; }',
    '.page-body strong{ color:var(--navy); font-weight:700; }',
    '.page-body a.inl{ color:var(--ac); font-weight:600; text-decoration:none; border-bottom:1px solid var(--ac-border); }',
    '.list-h{ font-weight:700; color:var(--navy)!important; margin-bottom:10px!important; }',
    '.blog-list{ list-style:none; margin:0 0 22px; padding:0; display:flex; flex-direction:column; gap:11px; }',
    '.blog-list li{ display:flex; gap:11px; align-items:flex-start; font-size:16px; line-height:1.6; color:#C9C3B6; }',
    '.blog-list .li-ic{ flex:none; margin-top:3px; color:var(--ac); }',
    '.blog-callout{ display:flex; gap:14px; align-items:flex-start; background:var(--ac-tint); border:1px solid var(--ac-border); border-radius:16px; padding:18px 20px; margin:6px 0 24px; }',
    '.blog-callout svg{ flex:none; margin-top:1px; color:var(--ac); } .blog-callout p{ margin:0!important; font-size:15.5px!important; color:var(--navy)!important; }',
    '.blog-quote{ margin:14px 0 26px; padding:6px 0 6px 26px; border-left:4px solid var(--ac); font-family:"Plus Jakarta Sans",sans-serif; font-weight:700; font-size:21px; line-height:1.4; color:var(--navy); }',
    '.blog-stat{ display:flex; flex-direction:column; gap:4px; background:#141414; border:1px solid rgba(201,162,39,.25); border-radius:18px; padding:22px 24px; margin:6px 0 24px; }',
    '.bs-fig{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:36px; line-height:1; color:var(--ac); } .bs-lab{ font-size:13.5px; font-weight:600; color:var(--muted); }',
    '.faq-list{ margin-top:8px; } .faq-a p{ font-size:15.5px!important; line-height:1.65!important; color:var(--body)!important; margin:0!important; }',
    // hub guide grid
    '.hub-grid{ display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); gap:18px; margin-top:6px; }',
    '.hub-card{ display:flex; flex-direction:column; background:#141414; border:1px solid rgba(201,162,39,.16); border-radius:18px; overflow:hidden; text-decoration:none; box-shadow:var(--shadow-card); transition:transform var(--dur) var(--ease), border-color var(--dur) var(--ease), box-shadow var(--dur) var(--ease); }',
    '.hub-card:hover{ transform:translateY(-3px); border-color:rgba(201,162,39,.42); box-shadow:var(--shadow-soft); }',
    '.hub-card-img{ height:140px; border-bottom:1px solid rgba(255,255,255,.06); }',
    '.hub-card-body{ padding:16px 18px 18px; display:flex; flex-direction:column; flex:1; }',
    '.hub-tag{ align-self:flex-start; font-size:10px; font-weight:800; letter-spacing:.08em; color:var(--c); background:var(--t); padding:4px 9px; border-radius:999px; margin-bottom:9px; }',
    '.hub-name{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:19px; color:var(--navy); }',
    '.hub-card-body p{ font-size:13.5px!important; line-height:1.55!important; color:var(--body)!important; margin:6px 0 13px!important; flex:1; }',
    '.hub-go{ font-size:13.5px; font-weight:700; color:var(--c); }',
    // locations grid
    '.loc-grid{ display:flex; flex-wrap:wrap; gap:10px; margin-top:6px; }',
    '.loc-grid a{ background:var(--surface); border:1px solid var(--line2); border-radius:10px; padding:10px 16px; font-size:14px; font-weight:600; color:var(--navy); text-decoration:none; transition:border-color var(--dur) var(--ease), color var(--dur) var(--ease); }',
    '.loc-grid a:hover{ border-color:var(--ac); color:var(--ac); }',
    // CTA
    '.page-cta{ text-align:center; background:linear-gradient(180deg,#141414,#0f0f0f); border:1px solid rgba(201,162,39,.25); border-radius:22px; padding:40px 24px; margin:34px 0 10px; }',
    '.page-cta h2{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:26px; color:var(--navy); margin:0 0 10px; }',
    '.page-cta p{ font-size:16px; line-height:1.6; color:var(--body); margin:0 auto 20px; max-width:48ch; }',
    '.btn-wa{ display:inline-flex; align-items:center; gap:9px; background:var(--wa); color:#073b1e; text-decoration:none; font-weight:700; font-size:16px; padding:14px 26px; border-radius:12px; box-shadow:0 8px 22px rgba(37,211,102,.35); }',
    '.btn-wa:hover{ transform:translateY(-2px); }',
    // wholesale form
    '.wf{ display:flex; flex-direction:column; gap:16px; background:#141414; border:1px solid rgba(201,162,39,.16); border-radius:20px; padding:26px 24px; margin-top:8px; box-shadow:var(--shadow-card); }',
    '.wf-row{ display:flex; flex-direction:column; gap:7px; }',
    '.wf-lab{ font-size:13.5px; font-weight:700; color:var(--navy); }',
    '.wf-req{ color:var(--ac); margin-left:2px; }',
    '.wf-in{ width:100%; box-sizing:border-box; font-size:16px; color:#F3EEE3; background:#1A1A1A; border:1.5px solid rgba(201,162,39,.2); border-radius:12px; padding:13px 14px; outline:none; transition:border-color .15s, box-shadow .15s, background .15s; font-family:inherit; }',
    '.wf-in:focus{ background:#1A1A1A; border-color:#C9A227; box-shadow:0 0 0 3px rgba(201,162,39,.25); }',
    '.wf-in::placeholder{ color:#8E887A; }',
    '.wf-ta{ resize:vertical; min-height:96px; line-height:1.55; }',
    '.wf-submit{ display:inline-flex; align-items:center; justify-content:center; gap:9px; margin-top:4px; background:var(--wa); color:#073b1e; border:0; cursor:pointer; font-weight:800; font-size:16px; padding:15px 24px; border-radius:12px; box-shadow:0 8px 22px rgba(37,211,102,.35); transition:transform .15s; font-family:inherit; }',
    '.wf-submit:hover{ transform:translateY(-2px); }',
    '.wf-note{ font-size:13px!important; color:var(--muted)!important; text-align:center; margin:2px 0 0!important; }',
    // blog library card grid
    '.blog-lib{ display:grid; grid-template-columns:repeat(auto-fill,minmax(288px,1fr)); gap:22px; margin-top:10px; }',
    '.blog-card{ display:flex; flex-direction:column; background:#141414; border:1px solid rgba(201,162,39,.16); border-radius:18px; overflow:hidden; text-decoration:none; box-shadow:var(--shadow-card); transition:transform .18s ease, border-color .18s ease, box-shadow .18s ease; }',
    '.blog-card:hover{ transform:translateY(-4px); border-color:rgba(201,162,39,.42); box-shadow:var(--shadow-soft); }',
    '.blog-card-img{ aspect-ratio:16/10; background-size:cover; background-position:center; position:relative; }',
    '.blog-card-tag{ position:absolute; top:12px; left:12px; font-size:10px; font-weight:800; letter-spacing:.08em; color:#0B0B0B; background:linear-gradient(135deg,#E8C66B,#C9A227); padding:5px 11px; border-radius:999px; }',
    '.blog-card-body{ padding:16px 18px 18px; display:flex; flex-direction:column; flex:1; }',
    '.blog-card-title{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:17px; line-height:1.25; color:var(--navy); margin:0 0 8px; }',
    '.blog-card-ex{ font-size:13.5px!important; line-height:1.55!important; color:var(--body)!important; margin:0 0 12px!important; flex:1; }',
    '.blog-card-go{ font-size:13px; font-weight:700; color:var(--ac); }',
    '@media(max-width:760px){ .page-body{ padding:30px 20px 8px; } .wf{ padding:22px 18px; } }',
  ].join('\n');
}

const NET = '<g>' + (function () {
  var n = [[60, 80], [160, 40], [250, 110], [120, 180], [330, 70], [420, 140], [360, 220], [480, 80], [520, 200], [300, 300], [180, 320], [440, 300], [540, 120]];
  var e = [[0, 1], [1, 2], [0, 3], [1, 4], [4, 5], [5, 6], [4, 7], [7, 8], [5, 11], [3, 10], [9, 11], [7, 12]];
  return e.map(function (p) { var a = n[p[0]], b = n[p[1]]; return '<line x1="' + a[0] + '" y1="' + a[1] + '" x2="' + b[0] + '" y2="' + b[1] + '"/>'; }).join('') + n.map(function (a) { return '<circle cx="' + a[0] + '" cy="' + a[1] + '" r="2.4"/>'; }).join('');
})() + '</g>';

function pageHtml(key, data, opts) {
  var meta = PAGES[key];
  var t = ACCENTS[meta.accent];
  var url = SITE + '/' + meta.slug + '.html';
  var title = cleanTitle(data.seo.title);
  var desc = clampMeta(data.seo.metaDescription);
  var og = SITE + '/' + meta.og;
  var enquireMsg = opts.enquireMsg || 'Hi Peptide Cartel, I have a question.';
  var hasFaq = data.faq && data.faq.length;

  var graph = [
    { '@type': 'Organization', '@id': SITE + '/#org', name: 'Peptide Cartel', url: SITE + '/', logo: SITE + '/np-assets/logo-trim.png' },
    { '@type': meta.type, name: title, description: desc, url: url, isPartOf: { '@id': SITE + '/#org' }, dateModified: PUBLISH },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
      { '@type': 'ListItem', position: 2, name: meta.crumb, item: url },
    ] },
  ];
  if (hasFaq) graph.push({ '@type': 'FAQPage', mainEntity: data.faq.map(function (f) { return { '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } }; }) });
  var jsonld = { '@context': 'https://schema.org', '@graph': graph };

  var special = '';
  if (meta.special === 'guides') special = guidesGrid() + articlesSection();
  else if (meta.special === 'locations') special = locationsGrid();
  else if (meta.special === 'wholesale') special = wholesaleForm();
  else if (meta.special === 'bloglibrary') special = blogLibrary();

  return '<!DOCTYPE html>\n<html lang="en-AU">\n<head>\n' +
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>' + esc(title) + ' | Peptide Cartel</title>\n' +
    '<meta name="description" content="' + esc(desc) + '">\n' +
    '<meta name="keywords" content="' + esc((data.seo.keywords || []).join(', ')) + '">\n' +
    '<meta name="robots" content="index, follow, max-image-preview:large">\n<meta name="theme-color" content="#0B0B0B">\n' +
    '<link rel="canonical" href="' + url + '">\n<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
    '<meta property="og:type" content="website">\n<meta property="og:title" content="' + esc(title) + '">\n' +
    '<meta property="og:description" content="' + esc(desc) + '">\n<meta property="og:url" content="' + url + '">\n' +
    '<meta property="og:image" content="' + og + '">\n<meta name="twitter:card" content="summary_large_image">\n' +
    shared.HEAD_ASSETS +
    '<style>\n' + STYLE(t) + '\n</style>\n' +
    '<script type="application/ld+json">' + JSON.stringify(jsonld) + '</script>\n' +
    '</head>\n<body>\n\n' +
    shared.header({ enquireMsg: enquireMsg }) +
    shared.breadcrumb([{ name: 'Home', href: '/' }, { name: meta.crumb }]) +
    '\n<main id="main">\n' +
    '  <div class="blog-hero"><div class="bh-glow"></div><svg class="bh-net" viewBox="0 0 600 360" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + NET + '</svg>\n' +
    '    <div class="bh-inner"><div class="bh-eyebrow">' + txt(data.hero.eyebrow) + '</div><h1>' + txt(data.hero.h1) + '</h1><p class="bh-dek">' + txt(data.hero.dek) + '</p></div>\n  </div>\n' +
    '  <div class="page-body">\n' +
    sections(data.sections) + '\n' +
    special + '\n' +
    (hasFaq ? '<section class="blog-sec" id="faq"><h2>Frequently asked questions</h2><div class="faq-list">' + faqHtml(data.faq) + '</div></section>\n' : '') +
    (meta.special === 'wholesale' ? '' :
      '<section class="page-cta"><h2>Questions? Talk to us.</h2><p>Message us on WhatsApp and we will walk you through the kits, the COAs, reconstitution and the dose tool.</p>' +
      '<a class="btn-wa" data-wa data-wa-msg="' + esc(enquireMsg) + '" href="' + esc(shared.waHref(enquireMsg)) + '" target="_blank" rel="noopener">' + shared.WA_ICON + ' Chat with us on WhatsApp</a></section>\n') +
    '  </div>\n</main>\n\n' +
    shared.footerAndFloat({ enquireMsg: enquireMsg }) + shared.SITE_JS +
    (meta.special === 'wholesale' ? '\n' + WHOLESALE_SCRIPT : '') + '\n</body>\n</html>\n';
}

/* locations hub content (not in pages-content.json) */
const LOCATIONS_PAGE = {
  seo: { title: 'Research Peptides Australia: Locations We Deliver To', metaDescription: 'Peptide Cartel ships research-use-only peptide kits Australia-wide from the Gold Coast. Find your state or city for delivery times and local information.', keywords: ['peptides australia', 'research peptides delivery', 'peptides by location'] },
  hero: { eyebrow: 'DELIVERY ACROSS AUSTRALIA', h1: 'Research peptides, delivered Australia-wide', dek: 'Peptide Cartel dispatches complete, lab-tested research kits from the Gold Coast to every state and territory. Find your location for local delivery times and details.' },
  sections: [
    { id: 'intro', h2: 'Find your location', blocks: [
      { type: 'p', text: 'Every Peptide Cartel order ships complete and fully tracked from our Gold Coast base, with a verifiable Novagen Laboratories Certificate of Analysis on every batch. Choose your state or city below for delivery times and local information. Everything is supplied strictly for research and educational use.' },
    ] },
  ],
};

function build() {
  var pages = JSON.parse(fs.readFileSync(path.join(__dirname, 'pages-content.json'), 'utf8'));
  var byKey = {}; pages.forEach(function (p) { byKey[p.key] = p.data; });
  var written = [];
  var enquireMsgs = {
    'peptides': 'Hi Peptide Cartel, I have a question about your peptide guides.',
    'about': 'Hi Peptide Cartel, I have a question about your company.',
    'sourcing-and-testing': 'Hi Peptide Cartel, I have a question about sourcing and testing.',
    'research-use-only': 'Hi Peptide Cartel, I have a question about research-use-only.',
    'contact': 'Hi Peptide Cartel, I have a question.',
    'privacy': 'Hi Peptide Cartel, I have a question about privacy.',
    'wholesale': 'Hi Peptide Cartel, I would like a wholesale enquiry.',
    'blog': 'Hi Peptide Cartel, I have a question about your research guides.',
  };
  Object.keys(PAGES).forEach(function (key) {
    var data = byKey[key];
    if (!data) { console.warn('No content for', key, '- skipping'); return; }
    fs.writeFileSync(path.join(__dirname, PAGES[key].slug + '.html'), pageHtml(key, data, { enquireMsg: enquireMsgs[key] }));
    written.push(PAGES[key].slug + '.html');
  });
  // locations hub
  PAGES['locations'] = { slug: 'locations', accent: 'blue', crumb: 'Locations', type: 'CollectionPage', special: 'locations', og: 'np-assets/opt/desktop-hero.jpg' };
  fs.writeFileSync(path.join(__dirname, 'locations.html'), pageHtml('locations', LOCATIONS_PAGE, { enquireMsg: 'Hi Peptide Cartel, I have a question about delivery to my area.' }));
  written.push('locations.html');

  written.forEach(function (f) { console.log('  wrote', f); });
  console.log('\nGenerated ' + written.length + ' pages.');
}

if (require.main === module) build();
module.exports = { pageHtml, PAGES };
