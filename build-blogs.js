/* =====================================================================
   build-blogs.js - Peptide Cartel premium peptide-guide generator
   ---------------------------------------------------------------------
   Single source of truth for the per-peptide research guides.
   Content (SEO + sections + FAQ) comes from blog-content.json (produced
   by the content workflow). This file owns the LAYOUT, the registry
   (slugs, kit images, real COAs, cross-links) and the JSON-LD, and
   stamps each guide into a knockout, on-brand, compliant page.
   Run:  node build-blogs.js
   ===================================================================== */

const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const SITE = 'https://www.peptidecartelaustralia.com';
const PUBLISH_DATE = '2026-06-24';
const WA = '61466984705';

/* ---- accent themes (mirror the kit pill colours) ---- */
const ACCENTS = {
  blue:   { ac: '#157a42', tint: '#e7f6ee', border: '#a9dcbe', soft: '#e7f6ee' },
  green:  { ac: '#1B7A4B', tint: '#E7F6EE', border: '#9CD9B6', soft: '#E4F4EC' },
  purple: { ac: '#157a5a', tint: '#e9f6f0', border: '#a9d9c6', soft: '#e6f4ee' },
  amber:  { ac: '#8a6a00', tint: '#fbf5da', border: '#e6cf7a', soft: '#faf3d6' },
  teal:   { ac: '#0c6b4e', tint: '#e4f4ec', border: '#9cd9b6', soft: '#e4f4ec' },
};

/* ---- per-peptide registry: things the layout needs that aren't prose ---- */
const REGISTRY = {
  'retatrutide': {
    slug: 'retatrutide-peptide',
    kitImage: 'np-assets/rt60-kit-v2.jpg', kitName: 'the Retatrutide research kit', kitSpec: 'Retatrutide',
    waMsg: "Hi Peptide Cartel, I'm interested in the Retatrutide kit.",
    coa: { src: 'np-assets/novagen-coa.jpg', alt: 'Novagen Certificate of Analysis for Peptide Cartel Retatrutide, 99.8% purity', stat: '99.8%', sub: 'Verified · batch-tested purity' },
  },
  'bpc-157': {
    slug: 'bpc-157-peptide',
    kitImage: 'np-assets/wolverine-kit.jpg', kitName: 'the Wolverine Stack', kitSpec: 'BPC-157 + TB-500',
    waMsg: "Hi Peptide Cartel, I'm interested in BPC-157 (the Wolverine Stack).",
    coa: { src: 'np-assets/novagen-coa-wolverine.jpg', alt: 'Novagen Certificate of Analysis for the Wolverine Stack, BPC-157 and TB-500', stat: 'Verified', sub: 'Verified · BPC-157 + TB-500 blend' },
  },
  'tb-500': {
    slug: 'tb-500-peptide',
    kitImage: 'np-assets/wolverine-kit.jpg', kitName: 'the Wolverine Stack', kitSpec: 'BPC-157 + TB-500',
    waMsg: "Hi Peptide Cartel, I'm interested in TB-500 (the Wolverine Stack).",
    coa: { src: 'np-assets/novagen-coa-wolverine.jpg', alt: 'Novagen Certificate of Analysis for the Wolverine Stack, BPC-157 and TB-500', stat: 'Verified', sub: 'Verified · BPC-157 + TB-500 blend' },
  },
  'kpv': {
    slug: 'kpv-peptide',
    kitImage: 'np-assets/klow-kit.jpg', kitName: 'the KLOW blend', kitSpec: 'GHK-Cu · BPC-157 · TB-500 · KPV',
    waMsg: "Hi Peptide Cartel, I'm interested in KPV (the KLOW blend).",
    coa: { src: 'np-assets/coa-klow-novagen.jpg', alt: 'Novagen Certificate of Analysis for the KLOW peptide blend', stat: 'Verified', sub: 'Verified · four-peptide blend' },
  },
  'ghk-cu': {
    slug: 'ghk-cu-copper-peptide',
    kitImage: 'np-assets/glow-kit-v2.jpg', kitName: 'the GLOW blend', kitSpec: 'GHK-Cu · BPC-157 · TB-500',
    waMsg: "Hi Peptide Cartel, I'm interested in GHK-Cu (the GLOW blend).",
    coa: { src: 'np-assets/novagen-coa-ghkcu.jpg', alt: 'Novagen Certificate of Analysis for the GLOW blend containing GHK-Cu', stat: 'Verified', sub: 'Verified · GLOW blend' },
  },
  'ss-31': {
    slug: 'ss-31-elamipretide',
    kitImage: 'np-assets/ss31-kit.jpg', kitName: 'the SS-31 research kit', kitSpec: 'Elamipretide 30mg',
    waMsg: "Hi Peptide Cartel, I'm interested in the SS-31 (Elamipretide) kit.",
    coa: { src: 'np-assets/novagen-coa-ss31.jpg', alt: 'Novagen Certificate of Analysis for Peptide Cartel SS-31, 99.7% purity', stat: '99.7%', sub: 'Verified · batch-tested purity' },
  },
  'tesamorelin': {
    slug: 'tesamorelin-peptide',
    kitImage: 'np-assets/whats-in-package-v2.jpg', kitName: 'the Tesamorelin research kit', kitSpec: 'Tesamorelin',
    waMsg: "Hi Peptide Cartel, I'm interested in the Tesamorelin research kit.",
  },
};

/* ---- name -> href for "related guides" cross-links ---- */
const LINKS = {
  'GHK-Cu': 'ghk-cu-copper-peptide.html',
  'GHK-CU': 'ghk-cu-copper-peptide.html',
  'SS-31': 'ss-31-elamipretide.html',
  'Elamipretide': 'ss-31-elamipretide.html',
  'Retatrutide': 'retatrutide-peptide.html',
  'BPC-157': 'bpc-157-peptide.html',
  'TB-500': 'tb-500-peptide.html',
  'Tesamorelin': 'tesamorelin-peptide.html',
  'KPV': 'kpv-peptide.html',
  'GLOW': '/#kits', 'KLOW': '/#kits', 'Wolverine Stack': '/#kits', 'Wolverine': '/#kits',
};

/* ---- helpers ---- */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
// keep apostrophes/quotes readable in prose, only escape angle brackets + amp
function txt(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function waLink(msg) { return 'https://wa.me/' + WA + '?text=' + encodeURIComponent(msg); }
// SEO titles sometimes already carry "| Peptide Cartel"; strip it so we don't double-brand.
function cleanTitle(t) { return String(t || '').replace(/\s*[|-]\s*Peptide Cartel\s*$/i, '').trim(); }
// Keep meta descriptions inside Google's ~160-char display window, trimmed on a word boundary.
function clampMeta(m) {
  m = String(m || '').trim();
  if (m.length <= 160) return m;
  var cut = m.slice(0, 158);
  var sp = cut.lastIndexOf(' ');
  if (sp > 120) cut = cut.slice(0, sp);
  return cut.replace(/[\s,;:.]+$/, '') + '.';
}

const CHECK = '<svg class="li-ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

function renderBlock(b) {
  if (b.type === 'p') return '<p>' + txt(b.text) + '</p>';
  if (b.type === 'list') {
    var head = b.title ? '<p class="list-h">' + txt(b.title) + '</p>' : '';
    var lis = (b.items || []).map(function (i) { return '<li>' + CHECK + '<span>' + txt(i) + '</span></li>'; }).join('');
    return head + '<ul class="blog-list">' + lis + '</ul>';
  }
  if (b.type === 'callout') {
    return '<div class="blog-callout"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg><p>' + txt(b.text) + '</p></div>';
  }
  if (b.type === 'quote') return '<blockquote class="blog-quote">' + txt(b.text) + '</blockquote>';
  if (b.type === 'stat') { var fig = b.figure || b.title || ''; if (!fig) return (b.text ? '<p>' + txt(b.text) + '</p>' : ''); return '<div class="blog-stat"><span class="bs-fig">' + txt(fig) + '</span><span class="bs-lab">' + txt(b.label || b.text || '') + '</span></div>'; }
  if (b.type === 'table') {
    var thead = '<thead><tr>' + (b.headers || []).map(function (h) { return '<th>' + txt(h) + '</th>'; }).join('') + '</tr></thead>';
    var tbody = '<tbody>' + (b.rows || []).map(function (r) { return '<tr>' + r.map(function (c, i) { return i === 0 ? '<th scope="row">' + txt(c) + '</th>' : '<td>' + txt(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody>';
    return (b.title ? '<p class="list-h">' + txt(b.title) + '</p>' : '') + '<div class="tbl-wrap"><table class="cmp-tbl">' + thead + tbody + '</table></div>';
  }
  return '';
}

function renderSections(sections) {
  return sections.map(function (s) {
    return '<section class="blog-sec" id="' + esc(s.id) + '">\n<h2>' + txt(s.h2) + '</h2>\n' +
      (s.blocks || []).map(renderBlock).join('\n') + '\n</section>';
  }).join('\n\n');
}

function renderTOC(sections) {
  var items = sections.map(function (s) {
    return '<a href="#' + esc(s.id) + '" class="toc-link">' + txt(s.h2) + '</a>';
  }).join('');
  return items;
}

function renderFacts(facts) {
  return facts.map(function (f) {
    return '<div class="fact"><span class="fact-l">' + txt(f.label) + '</span><span class="fact-v">' + txt(f.value) + '</span></div>';
  }).join('');
}

function renderFAQ(faq) {
  return faq.map(function (f) {
    return '<details class="faq-item"><summary class="faq-q"><span>' + txt(f.q) + '</span><span class="sign">+</span></summary><div class="faq-a"><p>' + txt(f.a) + '</p></div></details>';
  }).join('\n');
}

function renderRelated(related) {
  var seen = {};
  var cards = (related || []).map(function (name) {
    var href = LINKS[name] || LINKS[name.toUpperCase()];
    if (!href || seen[href]) return '';
    seen[href] = 1;
    return '<a class="rel-card" href="' + esc(href) + '"><span class="rel-k">RESEARCH GUIDE</span><span class="rel-n">' + txt(name) + '</span><span class="rel-go">Read the guide &rarr;</span></a>';
  }).filter(Boolean).join('');
  return cards;
}

function faqJsonLd(faq) {
  return {
    '@type': 'FAQPage',
    mainEntity: faq.map(function (f) {
      return { '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } };
    }),
  };
}

function page(blog) {
  var reg = REGISTRY[blog.key];
  var c = blog.content;
  var seo = blog.seo;
  var theme = ACCENTS[blog.accent] || ACCENTS.blue;
  var url = SITE + '/' + reg.slug + '.html';
  var ogImg = SITE + '/' + reg.kitImage;
  var heroName = c.peptideName;
  var pageTitle = cleanTitle(seo.title);
  var metaDesc = clampMeta(seo.metaDescription);
  var heroArt = 'np-assets/art-' + reg.slug + '.jpg';
  var hasArt = fs.existsSync(path.join(__dirname, heroArt));
  var heroStyle = hasArt ? ' style="background-image:linear-gradient(120deg, rgba(12,59,40,.94) 0%, rgba(12,59,40,.74) 52%, rgba(26,97,68,.55) 100%), url(\'' + heroArt + '\'); background-size:cover; background-position:center;"' : '';

  var jsonld = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': SITE + '/#org', name: 'Peptide Cartel', url: SITE + '/', logo: SITE + '/np-assets/logo-trim.png' },
      {
        '@type': 'Article', headline: pageTitle,
        description: metaDesc, image: ogImg,
        datePublished: PUBLISH_DATE, dateModified: PUBLISH_DATE,
        author: { '@type': 'Organization', name: 'Peptide Cartel' },
        publisher: { '@id': SITE + '/#org' },
        mainEntityOfPage: url,
        about: (seo.keywords || []).slice(0, 6),
      },
      faqJsonLd(c.faq),
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
          { '@type': 'ListItem', position: 2, name: 'Guides', item: SITE + '/#guides' },
          { '@type': 'ListItem', position: 3, name: c.peptideName + ' guide', item: url },
        ],
      },
    ],
  };

  var coaBlock =
    '<section class="blog-sec" id="coa-report">\n<h2>Verified by Novagen Laboratories</h2>\n' +
    '<p>Every Peptide Cartel batch, including the ' + txt(c.peptideName) + ' in ' + txt(reg.kitName) + ', ships with a verifiable <strong>Novagen Laboratories</strong> Certificate of Analysis covering identity, content and purity. Each certificate carries a unique key so you can confirm it is genuine yourself.</p>\n' +
    '<div class="coa">\n<div class="coa-inner">\n' +
    '<img src="np-assets/novagen-coa.jpg" alt="Example Novagen Laboratories Certificate of Analysis for a Peptide Cartel research batch" width="1024" height="1536" loading="lazy">\n' +
    '<div class="coa-body">\n<div class="eyebrow">REAL CERTIFICATE OF ANALYSIS · NOVAGEN LABORATORIES</div>\n' +
    '<h2>Verify any batch yourself</h2>\n' +
    '<p>No smoke, no mirrors. Copy the unique key printed on the COA, enter it at Novagen Laboratories, and the certificate is confirmed as genuine. Ask us on WhatsApp and we will send the report for your current batch.</p>\n' +
    '<a class="coa-verify" href="https://www.novagenlaboratories.com" target="_blank" rel="noopener">Verify at novagenlaboratories.com ' + '&rarr;</a>\n' +
    '</div>\n</div>\n</div>\n</section>';

  var kitBlock =
    '<section class="blog-sec" id="get-the-kit">\n<h2>How to research ' + txt(c.peptideName) + ' with Peptide Cartel</h2>\n' +
    '<p>At Peptide Cartel, ' + txt(c.peptideName) + ' is supplied within ' + txt(reg.kitName) + ' as a complete, ready-to-assemble research kit rather than a loose vial, with the reusable dosing pen, bacteriostatic water, needle heads, an extraction syringe and a thermal hard case, plus a verifiable Novagen Laboratories Certificate of Analysis. Because the right concentration depends on how much bacteriostatic water you reconstitute with, we keep the click-by-click method on a U-100 pen in one place.</p>\n' +
    '<div class="kit-promo">\n' +
    '<img src="' + esc(reg.kitImage) + '" alt="' + esc(c.peptideName + ' research kit from Peptide Cartel') + '" width="600" height="600" loading="lazy">\n' +
    '<div class="kp-body">\n<span class="kp-pill">' + txt(c.category) + '</span>\n' +
    '<h3>' + txt(reg.kitName.replace(/^the /, '').replace(/\b\w/, function (m) { return m.toUpperCase(); })) + '</h3>\n' +
    '<p>Contains ' + txt(c.peptideName) + ', supplied as a complete, ready-to-assemble research kit. Research use only.</p>\n' +
    '<a class="kit-cta" href="' + esc(waLink(reg.waMsg)) + '" target="_blank" rel="noopener">Enquire about ' + txt(c.peptideName) + '</a>\n' +
    '</div>\n</div>\n' +
    '<div class="callout-strong"><p>New to reconstitution? Our <a class="inl" href="pen-guide.html">interactive pen and dosing guide</a> shows how clicks convert to milligrams on a U-100 pen, with a switch for 2mL or 3mL of bacteriostatic water. It is provided for research reference only and is not a recommendation for human use. The dose you target is a decision for a qualified professional, not advice from us.</p></div>\n</section>';

  var relatedHtml = renderRelated(c.related);

  return '<!DOCTYPE html>\n<html lang="en-AU">\n<head>\n' +
'<meta charset="utf-8">\n' +
'<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
'<title>' + esc(pageTitle) + ' | Peptide Cartel</title>\n' +
'<meta name="description" content="' + esc(metaDesc) + '">\n' +
'<meta name="keywords" content="' + esc((seo.keywords || []).join(', ')) + '">\n' +
'<meta name="robots" content="index, follow, max-image-preview:large">\n' +
'<meta name="theme-color" content="#0c3b28">\n' +
'<link rel="canonical" href="' + url + '">\n' +
'<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
'<meta property="og:type" content="article">\n' +
'<meta property="og:title" content="' + esc(pageTitle) + '">\n' +
'<meta property="og:description" content="' + esc(metaDesc) + '">\n' +
'<meta property="og:url" content="' + url + '">\n' +
'<meta property="og:image" content="' + ogImg + '">\n' +
'<meta name="twitter:card" content="summary_large_image">\n' +
'<link rel="preconnect" href="https://fonts.googleapis.com">\n' +
'<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
'<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">\n' +
'<link rel="stylesheet" href="np-assets/loc.css?v=' + shared.COMMERCE_V + '">\n' +
'<style>\n' + STYLE(theme) + '\n</style>\n' +
'<script type="application/ld+json">' + JSON.stringify(jsonld) + '</script>\n' +
'</head>\n<body class="blogpage">\n\n' +
shared.header({ enquireMsg: 'Hi Peptide Cartel, I have a question about ' + c.peptideName + '.' }) +
shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Peptide guides', href: 'shop-peptides.html' }, { name: c.peptideName }]) +
'\n<main id="main">\n' +
// HERO
'  <div class="blog-hero"' + heroStyle + '>\n    <div class="bh-glow"></div>\n    ' + (hasArt ? '' : '<svg class="bh-net" viewBox="0 0 600 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + NET_SVG + '</svg>') + '\n' +
'    <div class="bh-inner">\n' +
'      <div class="bh-eyebrow">' + txt(c.hero.eyebrow || ('RESEARCH GUIDE · ' + c.category)) + '</div>\n' +
'      <h1>' + txt(c.hero.h1) + '</h1>\n' +
'      <p class="bh-dek">' + txt(c.hero.dek) + '</p>\n' +
'      <div class="bh-facts">' + renderFacts(c.keyFacts) + '</div>\n' +
'    </div>\n  </div>\n\n' +
// BODY: TOC + article
'  <div class="blog-wrap">\n' +
'    <aside class="toc" aria-label="On this page">\n      <details class="toc-mobile">\n        <summary>On this page</summary>\n        <nav class="toc-nav">' + renderTOC(c.sections) + '<a href="#faq" class="toc-link">FAQ</a></nav>\n      </details>\n      <nav class="toc-desktop toc-nav" aria-label="Contents">' + renderTOC(c.sections) + '<a href="#faq" class="toc-link">Frequently asked questions</a></nav>\n    </aside>\n' +
'    <article class="blog-body">\n' +
renderSections(c.sections) + '\n\n' +
coaBlock + '\n\n' +
kitBlock + '\n\n' +
// FAQ
'<section class="blog-sec" id="faq">\n<h2>Frequently asked questions</h2>\n<div class="faq-list">\n' + renderFAQ(c.faq) + '\n</div>\n</section>\n\n' +
// RELATED
(relatedHtml ? ('<section class="blog-sec" id="related">\n<h2>Related research guides</h2>\n<div class="rel-grid">' + relatedHtml + '</div>\n</section>\n\n') : '') +
// CTA
'<section class="blog-cta">\n<h2>Researching ' + txt(c.peptideName) + '?</h2>\n<p>Message us and we will walk you through ' + txt(c.peptideName) + ', the COA, reconstitution and how the kit goes together.</p>\n' +
'<a class="btn-wa" href="' + esc(waLink(reg.waMsg)) + '" target="_blank" rel="noopener"><svg width="20" height="20" viewBox="0 0 24 24" fill="#073b1e"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.8 14.04c-.24.68-1.4 1.3-1.93 1.38-.49.07-1.13.1-1.82-.11-.42-.13-.96-.31-1.65-.61-2.9-1.25-4.79-4.17-4.94-4.36-.14-.19-1.18-1.57-1.18-3 0-1.43.75-2.13 1.02-2.42.27-.29.58-.36.78-.36.19 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.83 2.01.9 2.16.07.14.12.31.02.5-.09.19-.14.31-.28.48-.14.17-.29.37-.42.5-.14.14-.28.29-.12.57.16.27.71 1.17 1.53 1.9 1.05.94 1.94 1.23 2.21 1.37.27.14.43.12.59-.07.16-.19.68-.79.86-1.06.18-.27.36-.22.61-.13.25.09 1.6.75 1.87.89.27.14.45.21.52.32.07.12.07.66-.17 1.34z"/></svg> Chat with us on WhatsApp</a>\n</section>\n' +
'    </article>\n  </div>\n</main>\n\n' +
shared.footerAndFloat({ enquireMsg: reg.waMsg }) +
shared.SITE_JS +
SCRIPT +
'\n</body>\n</html>\n';
}

/* ---- decorative molecular network for the hero (static, lightweight) ---- */
const NET_SVG = (function () {
  var nodes = [[60,80],[160,40],[250,110],[120,180],[210,230],[330,70],[420,140],[360,220],[480,80],[520,200],[300,300],[180,320],[440,300],[90,260],[540,120]];
  var edges = [[0,1],[1,2],[0,3],[3,4],[2,4],[1,5],[5,6],[6,7],[4,7],[5,8],[8,9],[6,9],[4,10],[10,12],[7,12],[3,13],[11,13],[4,11],[9,14],[8,14]];
  var e = edges.map(function (p) { var a=nodes[p[0]],b=nodes[p[1]]; return '<line x1="'+a[0]+'" y1="'+a[1]+'" x2="'+b[0]+'" y2="'+b[1]+'"/>'; }).join('');
  var n = nodes.map(function (a,i) { return '<circle cx="'+a[0]+'" cy="'+a[1]+'" r="'+(i%4===0?3.4:2.1)+'"/>'; }).join('');
  return '<g class="net-e">'+e+'</g><g class="net-n">'+n+'</g>';
})();

/* ---- premium inline styles (per-accent via theme) ---- */
function STYLE(t) {
  return [
  ':root{ --ac:'+t.ac+'; --ac-tint:'+t.tint+'; --ac-border:'+t.border+'; --ac-soft:'+t.soft+'; }',
  '.blogpage{ background:#fff; }',
  '.blogpage main{ overflow:hidden; }',
  // hero
  '.blog-hero{ position:relative; background:linear-gradient(135deg,#0c3b28,#1a6144); color:#fff; overflow:hidden; }',
  '.bh-glow{ position:absolute; top:-140px; right:-100px; width:520px; height:520px; border-radius:50%; background:radial-gradient(circle, rgba(70,179,122,.30), rgba(70,179,122,0) 66%); pointer-events:none; }',
  '.bh-net{ position:absolute; inset:0; width:100%; height:100%; opacity:.5; pointer-events:none; }',
  '.bh-net .net-e line{ stroke:#46b37a; stroke-width:1; opacity:.30; }',
  '.bh-net .net-n circle{ fill:#7fcba0; opacity:.55; }',
  '.bh-inner{ position:relative; z-index:2; max-width:1000px; margin:0 auto; padding:46px 24px 44px; }',
  '.crumb{ font-size:13px; color:#a6c9b3; margin-bottom:18px; }',
  '.crumb a{ color:#a6c9b3; text-decoration:none; } .crumb a:hover{ color:#fff; }',
  '.bh-eyebrow{ display:inline-block; font-size:12px; font-weight:800; letter-spacing:.14em; color:#f0dd9e; background:rgba(230,200,90,.18); border:1px solid rgba(230,200,90,.40); padding:6px 13px; border-radius:999px; margin-bottom:18px; }',
  '.blog-hero h1{ font-family:var(--font-display); font-weight:500; font-size:clamp(31px,5vw,50px); line-height:1.06; letter-spacing:-.02em; margin:0 0 18px; max-width:18ch; text-wrap:balance; }',
  '.bh-dek{ font-size:18.5px; line-height:1.6; color:#d3ecdd; margin:0; max-width:60ch; }',
  '.bh-facts{ display:flex; flex-wrap:wrap; gap:12px; margin-top:30px; }',
  '.fact{ display:flex; flex-direction:column; gap:3px; background:rgba(255,255,255,.07); border:1px solid rgba(255,255,255,.15); border-radius:13px; padding:12px 16px; min-width:140px; backdrop-filter:blur(4px); }',
  '.fact-l{ font-size:10.5px; font-weight:700; letter-spacing:.1em; text-transform:uppercase; color:#8fd6ac; }',
  '.fact-v{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:15px; color:#fff; line-height:1.2; }',
  // layout
  '.blog-wrap{ max-width:1000px; margin:0 auto; padding:0 24px; display:grid; grid-template-columns:232px minmax(0,1fr); gap:48px; align-items:start; }',
  '.toc{ position:sticky; top:84px; align-self:start; padding-top:44px; }',
  '.toc-mobile{ display:none; }',
  '.toc-nav{ display:flex; flex-direction:column; gap:2px; border-left:2px solid var(--line2); }',
  '.toc-link{ font-size:13.5px; line-height:1.4; color:var(--muted); text-decoration:none; padding:7px 0 7px 16px; margin-left:-2px; border-left:2px solid transparent; transition:color .15s, border-color .15s; }',
  '.toc-link:hover{ color:var(--ac); }',
  '.toc-link.active{ color:var(--ac); border-left-color:var(--ac); font-weight:600; }',
  // article body
  '.blog-body{ max-width:720px; padding:44px 0 8px; min-width:0; }',
  '.blog-sec{ scroll-margin-top:84px; margin-bottom:8px; }',
  '.blog-body h2{ font-family:var(--font-display); font-weight:500; font-size:clamp(23px,3vw,31px); line-height:1.16; letter-spacing:-.02em; color:var(--navy); margin:38px 0 14px; }',
  '.blog-body p{ font-size:17px; line-height:1.75; color:#3a4d43; margin:0 0 18px; }',
  '.blog-body strong{ color:var(--navy); font-weight:700; }',
  '.blog-body a.inl{ color:var(--ac); font-weight:600; text-decoration:none; border-bottom:1px solid var(--ac-border); }',
  '.list-h{ font-weight:700; color:var(--navy)!important; margin-bottom:10px!important; }',
  '.blog-list{ list-style:none; margin:0 0 22px; padding:0; display:flex; flex-direction:column; gap:11px; }',
  '.blog-list li{ display:flex; gap:11px; align-items:flex-start; font-size:16px; line-height:1.6; color:#3a4d43; }',
  '.blog-list .li-ic{ flex:none; margin-top:3px; color:var(--ac); }',
  '.blog-callout{ display:flex; gap:14px; align-items:flex-start; background:var(--ac-tint); border:1px solid var(--ac-border); border-radius:16px; padding:18px 20px; margin:6px 0 24px; }',
  '.blog-callout svg{ flex:none; margin-top:1px; color:var(--ac); }',
  '.blog-callout p{ margin:0!important; font-size:15.5px!important; line-height:1.65!important; color:var(--navy)!important; }',
  '.blog-quote{ position:relative; margin:14px 0 26px; padding:6px 0 6px 26px; border-left:4px solid var(--ac); font-family:"Plus Jakarta Sans",sans-serif; font-weight:700; font-size:21px; line-height:1.4; color:var(--navy); }',
  '.blog-stat{ display:flex; flex-direction:column; gap:4px; background:linear-gradient(135deg,var(--ac-soft),#fff); border:1px solid var(--ac-border); border-radius:18px; padding:22px 24px; margin:6px 0 24px; }',
  '.bs-fig{ font-family:var(--mono); font-variant-numeric:tabular-nums; font-weight:800; font-size:40px; line-height:1; color:var(--ac); }',
  '.bs-lab{ font-size:13.5px; font-weight:600; color:var(--muted); letter-spacing:.02em; }',
  // comparison table
  '.tbl-wrap{ overflow-x:auto; margin:6px 0 26px; }',
  '.cmp-tbl{ width:100%; border-collapse:collapse; font-size:14.5px; border:1px solid var(--line2); border-radius:14px; overflow:hidden; }',
  '.cmp-tbl th,.cmp-tbl td{ text-align:left; padding:12px 15px; border-bottom:1px solid var(--line2); vertical-align:top; }',
  '.cmp-tbl thead th{ background:var(--ac-soft); color:var(--navy); font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:13px; }',
  '.cmp-tbl tbody th{ color:var(--navy); font-weight:700; background:var(--surface); width:30%; }',
  '.cmp-tbl td{ color:#3a4d43; } .cmp-tbl tr:last-child th,.cmp-tbl tr:last-child td{ border-bottom:0; }',
  // COA stat add-on
  '.coa-stat{ display:flex; flex-direction:column; gap:2px; margin-top:16px; }',
  '.coa-stat .cs-fig{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:30px; color:#fff; line-height:1; }',
  '.coa-stat .cs-sub{ font-size:12.5px; color:#a3c2ad; }',
  '.coa-verify{ display:inline-flex; align-items:center; gap:8px; margin-top:18px; background:#fff; color:var(--navy); font-weight:700; font-size:14px; padding:11px 18px; border-radius:11px; text-decoration:none; transition:transform .15s; }',
  '.coa-verify:hover{ transform:translateY(-1px); }',
  // kit promo
  '.kit-promo{ display:flex; flex-wrap:wrap; gap:20px; align-items:center; background:var(--surface2); border:1px solid var(--line2); border-radius:20px; padding:20px; margin:8px 0 18px; }',
  '.kit-promo img{ width:188px; max-width:40%; aspect-ratio:1/1; object-fit:contain; background:#fff; border:1px solid var(--line2); border-radius:14px; padding:8px; }',
  '.kp-body{ flex:1 1 260px; }',
  '.kp-pill{ display:inline-block; font-size:10.5px; font-weight:800; letter-spacing:.1em; color:var(--ac); background:var(--ac-tint); border:1px solid var(--ac-border); padding:4px 11px; border-radius:999px; margin-bottom:11px; }',
  '.kp-body h3{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:22px; color:var(--navy); margin:0 0 8px; }',
  '.kp-body p{ font-size:14.5px!important; line-height:1.55!important; color:var(--body)!important; margin:0 0 14px!important; }',
  '.kit-cta{ display:inline-flex; align-items:center; justify-content:center; background:var(--navy); color:#fff; font-weight:700; font-size:14.5px; padding:12px 22px; border-radius:12px; text-decoration:none; transition:transform .15s; }',
  '.kit-cta:hover{ transform:translateY(-1px); }',
  '.callout-strong{ background:var(--surface); border:1px dashed var(--line); border-radius:14px; padding:16px 18px; margin-top:16px; }',
  '.callout-strong p{ margin:0!important; font-size:14.5px!important; line-height:1.6!important; color:var(--body)!important; }',
  // FAQ (extends loc.css faq-item)
  '.faq-list{ margin-top:8px; }',
  '.faq-a p{ font-size:15.5px!important; line-height:1.65!important; color:var(--body)!important; margin:0!important; }',
  // related
  '.rel-grid{ display:flex; flex-wrap:wrap; gap:14px; margin-top:8px; }',
  '.rel-card{ display:flex; flex-direction:column; gap:6px; flex:1 1 200px; background:#fff; border:1px solid var(--line2); border-radius:16px; padding:18px 20px; text-decoration:none; box-shadow:0 6px 18px rgba(12,59,40,.06); transition:transform .15s, box-shadow .15s; }',
  '.rel-card:hover{ transform:translateY(-3px); box-shadow:0 14px 34px rgba(12,59,40,.12); }',
  '.rel-k{ font-size:10.5px; font-weight:800; letter-spacing:.1em; color:var(--ac); }',
  '.rel-n{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:18px; color:var(--navy); }',
  '.rel-go{ font-size:13.5px; font-weight:700; color:var(--ac); }',
  // CTA
  '.blog-cta{ text-align:center; background:linear-gradient(135deg,var(--ac-soft),#fff); border:1px solid var(--ac-border); border-radius:22px; padding:40px 24px; margin:34px 0 10px; }',
  '.blog-cta h2{ font-family:var(--font-display); font-weight:500; font-size:26px; color:var(--navy); margin:0 0 10px; }',
  '.blog-cta p{ font-size:16px; line-height:1.6; color:var(--body); margin:0 auto 20px; max-width:48ch; }',
  '.btn-wa{ display:inline-flex; align-items:center; gap:9px; background:var(--wa); color:#073b1e; text-decoration:none; font-weight:700; font-size:16px; padding:14px 26px; border-radius:12px; box-shadow:0 8px 22px rgba(37,211,102,.35); }',
  '.btn-wa:hover{ transform:translateY(-2px); }',
  // responsive
  '@media (max-width:880px){',
  '  .blog-wrap{ grid-template-columns:1fr; gap:0; }',
  '  .toc{ position:static; padding-top:26px; }',
  '  .toc-desktop{ display:none; }',
  '  .toc-mobile{ display:block; border:1px solid var(--line2); border-radius:14px; background:var(--surface2); }',
  '  .toc-mobile summary{ list-style:none; cursor:pointer; padding:14px 18px; font-weight:700; color:var(--navy); font-size:15px; }',
  '  .toc-mobile summary::-webkit-details-marker{ display:none; }',
  '  .toc-mobile summary::after{ content:"+"; float:right; color:var(--ac); font-weight:800; }',
  '  .toc-mobile[open] summary::after{ content:"\\2212"; }',
  '  .toc-mobile .toc-nav{ border-left:0; padding:0 18px 14px; }',
  '  .blog-body{ padding:24px 0 8px; }',
  '}',
  '@media (prefers-reduced-motion: reduce){ .rel-card, .kit-cta, .btn-wa{ transition:none; } }',
  ].join('\n');
}

/* ---- scrollspy + smooth anchor offset ---- */
const SCRIPT = '<script>\n' +
'(function(){\n' +
'  var links=[].slice.call(document.querySelectorAll(".toc-desktop .toc-link"));\n' +
'  var secs=links.map(function(l){ return document.getElementById(l.getAttribute("href").slice(1)); }).filter(Boolean);\n' +
'  if("IntersectionObserver" in window && secs.length){\n' +
'    var io=new IntersectionObserver(function(es){\n' +
'      es.forEach(function(e){ if(e.isIntersecting){ var id=e.target.id; links.forEach(function(l){ l.classList.toggle("active", l.getAttribute("href")==="#"+id); }); } });\n' +
'    }, { rootMargin:"-80px 0px -70% 0px", threshold:0 });\n' +
'    secs.forEach(function(s){ io.observe(s); });\n' +
'  }\n' +
'  // close mobile TOC after picking a section\n' +
'  var md=document.querySelector(".toc-mobile");\n' +
'  if(md){ md.addEventListener("click", function(e){ if(e.target.closest(".toc-link")) md.removeAttribute("open"); }); }\n' +
'})();\n' +
'</script>';

/* ===================== build ===================== */
function build() {
  var dataPath = path.join(__dirname, 'blog-content.json');
  if (!fs.existsSync(dataPath)) {
    console.error('blog-content.json not found, run the content workflow first.');
    process.exit(1);
  }
  var blogs = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  var written = [];
  blogs.forEach(function (blog) {
    var reg = REGISTRY[blog.key];
    if (!reg) { console.warn('No registry entry for', blog.key, 'skipping'); return; }
    var file = path.join(__dirname, reg.slug + '.html');
    fs.writeFileSync(file, page(blog));
    written.push(reg.slug + '.html');
    console.log('wrote', reg.slug + '.html');
  });

  // NOTE: sitemap.xml is owned by build-locations.js (single source of truth), run it last.
  console.log('\nDone. Wrote ' + written.length + ' guides:\n  ' + written.join('\n  '));
}

function updateSitemap(blogs) {
  var smPath = path.join(__dirname, 'sitemap.xml');
  if (!fs.existsSync(smPath)) { console.warn('sitemap.xml not found, skipping'); return; }
  var sm = fs.readFileSync(smPath, 'utf8');
  blogs.forEach(function (blog) {
    var reg = REGISTRY[blog.key];
    var loc = SITE + '/' + reg.slug + '.html';
    if (sm.indexOf(loc) === -1) {
      var entry = '  <url>\n    <loc>' + loc + '</loc>\n    <lastmod>' + PUBLISH_DATE + '</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.8</priority>\n  </url>\n';
      sm = sm.replace('</urlset>', entry + '</urlset>');
    }
  });
  fs.writeFileSync(smPath, sm);
  console.log('updated sitemap.xml');
}

if (require.main === module) build();

module.exports = { page, REGISTRY, ACCENTS };
