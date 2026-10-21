/* =====================================================================
   build-citypeptide.js — programmatic {peptide} in {city} landing pages.
   Reads citypeptide-content.json (unique AI-written content per combo).
   Shared chrome + loc.css. Hero reuses the peptide guide's art image.
   Cross-links the peptide guide + the city location page (hub-and-spoke).
   Run: node build-citypeptide.js
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const SITE = 'https://www.novapeptidesaustralia.com';
const PUBLISH = '2026-06-26';

const ACCENTS = {
  blue: { ac: '#157a42', tint: '#e7f6ee', border: '#a9dcbe', soft: '#e7f6ee' },
  green: { ac: '#1B7A4B', tint: '#E7F6EE', border: '#9CD9B6', soft: '#E4F4EC' },
  teal: { ac: '#0c6b4e', tint: '#e4f4ec', border: '#9cd9b6', soft: '#e4f4ec' },
};
const PEPTIDE_ART = { 'bpc-157': 'art-bpc-157-peptide.jpg', 'retatrutide': 'art-retatrutide-peptide.jpg', 'tb-500': 'art-tb-500-peptide.jpg', 'ghk-cu': 'art-ghk-cu-copper-peptide.jpg' };
const PEPTIDE_NAME = { 'bpc-157': 'BPC-157', 'retatrutide': 'Retatrutide', 'tb-500': 'TB-500', 'ghk-cu': 'GHK-Cu' };
const CITY_NAME = { sydney: 'Sydney', melbourne: 'Melbourne', brisbane: 'Brisbane', perth: 'Perth', 'gold-coast': 'Gold Coast', adelaide: 'Adelaide' };

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function txt(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function clampMeta(m) { m = String(m || '').trim(); if (m.length <= 160) return m; var c = m.slice(0, 158), sp = c.lastIndexOf(' '); if (sp > 120) c = c.slice(0, sp); return c.replace(/[\s,;:.]+$/, '') + '.'; }
function cleanTitle(t) { return String(t || '').replace(/\s*[|–-]\s*NovaPeptides\s*$/i, '').trim(); }
const CHECK = '<svg class="li-ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
function block(b) {
  if (b.type === 'p') return '<p>' + txt(b.text) + '</p>';
  if (b.type === 'list') return (b.title ? '<p class="list-h">' + txt(b.title) + '</p>' : '') + '<ul class="blog-list">' + (b.items || []).map(function (i) { return '<li>' + CHECK + '<span>' + txt(i) + '</span></li>'; }).join('') + '</ul>';
  if (b.type === 'callout') return '<div class="blog-callout"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg><p>' + txt(b.text) + '</p></div>';
  return '';
}
function sections(arr) { return arr.map(function (s) { return '<section class="blog-sec" id="' + esc(s.id) + '"><h2>' + txt(s.h2) + '</h2>' + (s.blocks || []).map(block).join('') + '</section>'; }).join('\n'); }
function faqHtml(faq) { return (faq || []).map(function (f) { return '<details class="faq-item"><summary class="faq-q"><span>' + txt(f.q) + '</span><span class="sign">+</span></summary><div class="faq-a"><p>' + txt(f.a) + '</p></div></details>'; }).join('\n'); }

function STYLE(t) {
  return [
    ':root{ --ac:' + t.ac + '; --ac-tint:' + t.tint + '; --ac-border:' + t.border + '; --ac-soft:' + t.soft + '; }',
    '.blog-hero{ position:relative; background:linear-gradient(135deg,#0c3b28,#1a6144); color:#fff; overflow:hidden; }',
    '.bh-glow{ position:absolute; top:-140px; right:-100px; width:520px; height:520px; border-radius:50%; background:radial-gradient(circle, rgba(70,179,122,.30), rgba(70,179,122,0) 66%); }',
    '.bh-inner{ position:relative; z-index:2; max-width:880px; margin:0 auto; padding:50px 24px 46px; }',
    '.bh-eyebrow{ display:inline-block; font-size:12px; font-weight:800; letter-spacing:.14em; color:#f0dd9e; background:rgba(230,200,90,.18); border:1px solid rgba(230,200,90,.40); padding:6px 13px; border-radius:999px; margin-bottom:16px; }',
    '.blog-hero h1{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:clamp(30px,4.8vw,44px); line-height:1.08; letter-spacing:-.02em; margin:0 0 14px; max-width:20ch; text-wrap:balance; }',
    '.bh-dek{ font-size:18px; line-height:1.6; color:#d3ecdd; margin:0; max-width:58ch; }',
    '.page-body{ max-width:760px; margin:0 auto; padding:44px 24px 8px; }',
    '.blog-sec{ scroll-margin-top:120px; }',
    '.page-body h2{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:clamp(22px,2.8vw,29px); color:var(--navy); margin:36px 0 14px; }',
    '.page-body p{ font-size:16.5px; line-height:1.72; color:#3a4d43; margin:0 0 18px; } .page-body strong{ color:var(--navy); font-weight:700; }',
    '.list-h{ font-weight:700; color:var(--navy)!important; margin-bottom:10px!important; }',
    '.blog-list{ list-style:none; margin:0 0 22px; padding:0; display:flex; flex-direction:column; gap:11px; }',
    '.blog-list li{ display:flex; gap:11px; align-items:flex-start; font-size:16px; line-height:1.6; color:#3a4d43; } .blog-list .li-ic{ flex:none; margin-top:3px; color:var(--ac); }',
    '.blog-callout{ display:flex; gap:14px; align-items:flex-start; background:var(--ac-tint); border:1px solid var(--ac-border); border-radius:16px; padding:18px 20px; margin:6px 0 24px; }',
    '.blog-callout svg{ flex:none; margin-top:1px; color:var(--ac); } .blog-callout p{ margin:0!important; font-size:15.5px!important; color:var(--navy)!important; }',
    '.faq-list{ margin-top:8px; } .faq-a p{ font-size:15.5px!important; line-height:1.65!important; color:var(--body)!important; margin:0!important; }',
    '.xlink{ display:flex; flex-wrap:wrap; gap:12px; margin:8px 0 4px; }',
    '.xlink a{ flex:1 1 220px; background:#fff; border:1px solid var(--line2); border-radius:14px; padding:15px 18px; text-decoration:none; box-shadow:var(--shadow-card); transition:transform var(--dur) var(--ease), box-shadow var(--dur) var(--ease); }',
    '.xlink a:hover{ transform:translateY(-2px); box-shadow:var(--shadow-soft); }',
    '.xlink .k{ display:block; font-size:10.5px; font-weight:800; letter-spacing:.1em; color:var(--ac); margin-bottom:3px; } .xlink .n{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:16px; color:var(--navy); }',
    '.page-cta{ text-align:center; background:linear-gradient(135deg,var(--ac-soft),#fff); border:1px solid var(--ac-border); border-radius:22px; padding:38px 24px; margin:30px 0 10px; }',
    '.page-cta h2{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:25px; color:var(--navy); margin:0 0 10px; }',
    '.page-cta p{ font-size:16px; line-height:1.6; color:var(--body); margin:0 auto 20px; max-width:46ch; }',
    '.btn-wa{ display:inline-flex; align-items:center; gap:9px; background:var(--wa); color:#073b1e; text-decoration:none; font-weight:700; font-size:16px; padding:14px 26px; border-radius:12px; box-shadow:0 8px 22px rgba(37,211,102,.35); } .btn-wa:hover{ transform:translateY(-2px); }',
    '@media(max-width:760px){ .page-body{ padding:30px 20px 8px; } }',
  ].join('\n');
}

function pageHtml(rec) {
  var pName = PEPTIDE_NAME[rec.peptide] || rec.peptide;
  var cName = CITY_NAME[rec.city] || rec.city;
  var t = ACCENTS[rec.accent] || ACCENTS.teal;
  var c = rec.data;
  var url = SITE + '/' + rec.key + '.html';
  var title = cleanTitle(c.seo.title);
  var desc = clampMeta(c.seo.metaDescription);
  var artImg = 'np-assets/' + (PEPTIDE_ART[rec.peptide] || '');
  var hasImg = PEPTIDE_ART[rec.peptide] && fs.existsSync(path.join(__dirname, artImg));
  var og = SITE + '/' + (hasImg ? artImg : 'np-assets/opt/desktop-hero.jpg');
  var heroStyle = hasImg ? ' style="background-image:linear-gradient(120deg, rgba(12,59,40,.95) 0%, rgba(12,59,40,.78) 52%, rgba(26,97,68,.6) 100%), url(\'' + artImg + '\'); background-size:cover; background-position:center;"' : '';
  var enquireMsg = 'Hi NovaPeptides, I am in ' + cName + ' and interested in ' + pName + '.';

  var graph = [
    { '@type': 'Organization', '@id': SITE + '/#org', name: 'NovaPeptides', url: SITE + '/', logo: SITE + '/np-assets/logo-trim.png' },
    { '@type': 'Article', headline: title, description: desc, image: og, datePublished: PUBLISH, dateModified: PUBLISH, author: { '@type': 'Organization', name: 'NovaPeptides Research Team' }, publisher: { '@id': SITE + '/#org' }, mainEntityOfPage: url },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
      { '@type': 'ListItem', position: 2, name: 'Peptides ' + cName, item: SITE + '/' + rec.locpage },
      { '@type': 'ListItem', position: 3, name: pName + ' ' + cName, item: url },
    ] },
  ];
  if (c.faq && c.faq.length) graph.push({ '@type': 'FAQPage', mainEntity: c.faq.map(function (f) { return { '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } }; }) });

  var xlinks = '<div class="xlink">' +
    '<a href="' + rec.guide + '"><span class="k">RESEARCH GUIDE</span><span class="n">' + esc(pName) + ': the complete guide</span></a>' +
    '<a href="' + rec.locpage + '"><span class="k">DELIVERY</span><span class="n">All peptides in ' + esc(cName) + '</span></a></div>';

  return '<!DOCTYPE html>\n<html lang="en-AU">\n<head>\n' +
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>' + esc(title) + ' | NovaPeptides</title>\n<meta name="description" content="' + esc(desc) + '">\n' +
    '<meta name="keywords" content="' + esc((c.seo.keywords || []).join(', ')) + '">\n' +
    '<meta name="robots" content="index, follow, max-image-preview:large">\n<meta name="theme-color" content="#0c3b28">\n' +
    '<link rel="canonical" href="' + url + '">\n<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
    '<meta property="og:type" content="article">\n<meta property="og:title" content="' + esc(title) + '">\n' +
    '<meta property="og:description" content="' + esc(desc) + '">\n<meta property="og:url" content="' + url + '">\n<meta property="og:image" content="' + og + '">\n' +
    shared.HEAD_ASSETS + '<style>\n' + STYLE(t) + '\n</style>\n' +
    '<script type="application/ld+json">' + JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }) + '</script>\n' +
    '</head>\n<body>\n\n' +
    shared.header({ enquireMsg: enquireMsg }) +
    shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Peptides ' + cName, href: rec.locpage }, { name: pName + ' ' + cName }]) +
    '\n<main id="main">\n' +
    '  <div class="blog-hero"' + heroStyle + '><div class="bh-glow"></div>\n' +
    '    <div class="bh-inner"><div class="bh-eyebrow">' + txt(c.hero.eyebrow || ('RESEARCH PEPTIDES · ' + cName.toUpperCase())) + '</div><h1>' + txt(c.hero.h1) + '</h1><p class="bh-dek">' + txt(c.hero.dek) + '</p></div>\n  </div>\n' +
    '  <div class="page-body">\n' + sections(c.sections) + '\n' +
    '<section class="blog-sec" id="more"><h2>Keep exploring</h2>' + xlinks + '</section>\n' +
    (c.faq && c.faq.length ? '<section class="blog-sec" id="faq"><h2>Frequently asked questions</h2><div class="faq-list">' + faqHtml(c.faq) + '</div></section>\n' : '') +
    '<section class="page-cta"><h2>Researching ' + esc(pName) + ' in ' + esc(cName) + '?</h2><p>Message us on WhatsApp and we will confirm the kit, the COA, delivery to ' + esc(cName) + ' and reconstitution.</p>' +
    '<a class="btn-wa" data-wa data-wa-msg="' + esc(enquireMsg) + '" href="' + esc(shared.waHref(enquireMsg)) + '" target="_blank" rel="noopener">' + shared.WA_ICON + ' Chat with us on WhatsApp</a></section>\n' +
    '  </div>\n</main>\n\n' + shared.footerAndFloat({ enquireMsg: enquireMsg }) + shared.SITE_JS + '\n</body>\n</html>\n';
}

function build() {
  var arr = JSON.parse(fs.readFileSync(path.join(__dirname, 'citypeptide-content.json'), 'utf8'));
  var n = 0;
  arr.forEach(function (rec) { fs.writeFileSync(path.join(__dirname, rec.key + '.html'), pageHtml(rec)); n++; });
  console.log('Generated ' + n + ' peptide x city pages. (sitemap owned by build-locations.js)');
  return arr.map(function (r) { return r.key; });
}
if (require.main === module) build();
module.exports = { build };
