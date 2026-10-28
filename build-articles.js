/* =====================================================================
   build-articles.js - Peptide Cartel authority/resource pages (SEO blogs
   targeting keyword gaps: legality, comparisons, buying guides, how-tos).
   Reads articles-content.json. Shared chrome (build-shared) + loc.css.
   Run: node build-articles.js
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const SITE = 'https://www.peptidecartelaustralia.com';
const PUBLISH = '2026-06-25';

const ACCENTS = {
  blue: { ac: '#157a42', tint: '#e7f6ee', border: '#a9dcbe', soft: '#e7f6ee' },
  green: { ac: '#1B7A4B', tint: '#E7F6EE', border: '#9CD9B6', soft: '#E4F4EC' },
  teal: { ac: '#0c6b4e', tint: '#e4f4ec', border: '#9cd9b6', soft: '#e4f4ec' },
  amber: { ac: '#8a6a00', tint: '#fbf5da', border: '#e6cf7a', soft: '#faf3d6' },
  purple: { ac: '#157a5a', tint: '#e9f6f0', border: '#a9d9c6', soft: '#e6f4ee' },
};

// key -> {slug, crumb (short breadcrumb label), og image}
const REG = {
  'brp-peptide-australia': { crumb: 'BRP peptide', og: 'np-assets/art-brp-peptide-australia.jpg' },
  'peptides-for-longevity-australia': { crumb: 'Peptides for longevity', og: 'np-assets/art-peptides-for-longevity-australia.jpg' },
  'peptides-for-gut-health-australia': { crumb: 'Peptides for gut health', og: 'np-assets/art-peptides-for-gut-health-australia.jpg' },
  'peptides-for-sleep-australia': { crumb: 'Peptides for sleep', og: 'np-assets/art-peptides-for-sleep-australia.jpg' },
  'is-pt-141-legal-australia': { crumb: 'Is PT-141 Legal?', og: 'np-assets/art-is-pt-141-legal-australia.jpg' },
  'is-tb-500-legal-australia': { crumb: 'Is TB-500 Legal?', og: 'np-assets/art-is-tb-500-legal-australia.jpg' },
  'wegovy-vs-ozempic-australia': { crumb: 'Wegovy vs Ozempic', og: 'np-assets/art-wegovy-vs-ozempic-australia.jpg' },
  'mounjaro-vs-ozempic-australia': { crumb: 'Mounjaro vs Ozempic', og: 'np-assets/art-mounjaro-vs-ozempic-australia.jpg' },
  'peptides-for-skin-australia': { crumb: 'Peptides for skin', og: 'np-assets/art-peptides-for-skin-australia.jpg' },
  'peptides-vs-sarms-australia': { crumb: 'Peptides vs SARMs', og: 'np-assets/art-peptides-vs-sarms-australia.jpg' },
  'tirzepatide-vs-semaglutide': { crumb: 'Tirzepatide vs Semaglutide', og: 'np-assets/art-tirzepatide-vs-semaglutide.jpg' },
  'is-semaglutide-legal-australia': { crumb: 'Semaglutide legal', og: 'np-assets/art-is-semaglutide-legal-australia.jpg' },
  'ss-31-australia': { crumb: 'SS-31', og: 'np-assets/art-ss-31-australia.jpg' },
  'tb-500-australia': { crumb: 'TB-500', og: 'np-assets/art-tb-500-australia.jpg' },
  'ghk-cu-australia': { crumb: 'GHK-Cu', og: 'np-assets/art-ghk-cu-australia.jpg' },
  'vk2735-australia': { crumb: 'VK2735', og: 'np-assets/art-vk2735-australia.jpg' },
  'pemvidutide-australia': { crumb: 'Pemvidutide', og: 'np-assets/art-pemvidutide-australia.jpg' },
  'pt-141-australia': { crumb: 'PT-141', og: 'np-assets/art-pt-141-australia.jpg' },
  'is-tirzepatide-legal-australia': { crumb: 'Tirzepatide legal', og: 'np-assets/art-is-tirzepatide-legal-australia.jpg' },
  'mazdutide-australia': { crumb: 'Mazdutide', og: 'np-assets/art-mazdutide-australia.jpg' },
  'amycretin-australia': { crumb: 'Amycretin', og: 'np-assets/art-amycretin-australia.jpg' },
  'orforglipron-australia': { crumb: 'Orforglipron', og: 'np-assets/art-orforglipron-australia.jpg' },
  'tga-peptide-rules-australia-2026': { crumb: 'TGA peptide rules', og: 'np-assets/art-tga-peptide-rules-australia-2026.jpg' },
  'peptide-reconstitution-calculator-australia': { crumb: 'Reconstitution calculator', og: 'np-assets/art-peptide-reconstitution-calculator-australia.jpg' },
  'peptide-half-life-explained': { crumb: 'Peptide half-life', og: 'np-assets/art-peptide-half-life-explained.jpg' },
  'tesamorelin-australia': { crumb: 'Tesamorelin', og: 'np-assets/art-tesamorelin-australia.jpg' },
  'cagrilintide-vs-semaglutide': { crumb: 'Cagrilintide vs Semaglutide', og: 'np-assets/art-cagrilintide-vs-semaglutide.jpg' },
  'peptides-for-anti-ageing-australia': { crumb: 'Anti-ageing peptides', og: 'np-assets/art-peptides-for-anti-ageing-australia.jpg' },
  'survodutide-australia': { crumb: 'Survodutide', og: 'np-assets/art-survodutide-australia.jpg' },
  'peptides-for-muscle-growth-australia': { crumb: 'Muscle-growth peptides', og: 'np-assets/art-peptides-for-muscle-growth-australia.jpg' },
  'cagrilintide-australia': { crumb: 'Cagrilintide in Australia', og: 'np-assets/art-cagrilintide-australia.jpg' },
  'peptides-for-recovery-australia': { crumb: 'Recovery peptides', og: 'np-assets/art-peptides-for-recovery-australia.jpg' },
  'cagrisema-australia': { crumb: 'CagriSema in Australia', og: 'np-assets/art-cagrisema-australia.jpg' },
  'peptides-for-weight-loss-australia': { crumb: 'Weight-loss peptides', og: 'np-assets/art-peptides-for-weight-loss-australia.jpg' },
  'retatrutide-vs-semaglutide': { crumb: 'Retatrutide vs Semaglutide', og: 'np-assets/art-retatrutide-vs-semaglutide.jpg' },
  'is-retatrutide-legal-australia': { crumb: 'Retatrutide legality', og: 'np-assets/art-is-retatrutide-legal-australia.jpg' },
  'hcg-australia': { crumb: 'HCG in Australia', og: 'np-assets/art-hcg-australia.jpg' },
  'l-carnitine-australia': { crumb: 'L-Carnitine in Australia', og: 'np-assets/art-l-carnitine-australia.jpg' },
  'lemon-bottle-australia': { crumb: 'Lemon Bottle in Australia', og: 'np-assets/art-lemon-bottle-australia.jpg' },
  'dsip-australia': { crumb: 'DSIP in Australia', og: 'np-assets/art-dsip-australia.jpg' },
  'ara-290-australia': { crumb: 'ARA-290 in Australia', og: 'np-assets/art-ara-290-australia.jpg' },
  'vip-australia': { crumb: 'VIP in Australia', og: 'np-assets/art-vip-australia.jpg' },
  'thymosin-alpha-1-australia': { crumb: 'Thymosin Alpha-1 in Australia', og: 'np-assets/art-thymosin-alpha-1-australia.jpg' },
  'cjc-1295-ipamorelin-australia': { crumb: 'CJC-1295 + Ipamorelin', og: 'np-assets/art-cjc-1295-ipamorelin-australia.jpg' },
  'ghrp-2-australia': { crumb: 'GHRP-2 in Australia', og: 'np-assets/art-ghrp-2-australia.jpg' },
  'ghrp-6-australia': { crumb: 'GHRP-6 in Australia', og: 'np-assets/art-ghrp-6-australia.jpg' },
  'sermorelin-australia': { crumb: 'Sermorelin in Australia', og: 'np-assets/art-sermorelin-australia.jpg' },
  'matrixyl-australia': { crumb: 'Matrixyl in Australia', og: 'np-assets/art-matrixyl-australia.jpg' },
  'snap-8-australia': { crumb: 'Snap-8 in Australia', og: 'np-assets/art-snap-8-australia.jpg' },
  'melanotan-1-australia': { crumb: 'Melanotan 1 in Australia', og: 'np-assets/art-melanotan-1-australia.jpg' },
  'epithalon-australia': { crumb: 'Epithalon in Australia', og: 'np-assets/art-epithalon-australia.jpg' },
  '5-amino-1mq-australia': { crumb: '5-Amino-1MQ in Australia', og: 'np-assets/art-5-amino-1mq-australia.jpg' },
  'semax-selank-australia': { crumb: 'Semax + Selank', og: 'np-assets/art-semax-selank-australia.jpg' },
  'kisspeptin-australia': { crumb: 'Kisspeptin in Australia', og: 'np-assets/art-kisspeptin-australia.jpg' },
  'b12-australia': { crumb: 'B12 in Australia', og: 'np-assets/art-b12-australia.jpg' },
  'tirzepatide-australia': { crumb: 'Tirzepatide in Australia', og: 'np-assets/art-tirzepatide-australia.jpg' },
  'semaglutide-australia': { crumb: 'Semaglutide in Australia', og: 'np-assets/art-semaglutide-australia.jpg' },
  'mots-c-australia': { crumb: 'MOTS-C in Australia', og: 'np-assets/art-mots-c-australia.jpg' },
  'nad-plus-australia': { crumb: 'NAD+ in Australia', og: 'np-assets/art-nad-plus-australia.jpg' },
  'ipamorelin-australia': { crumb: 'Ipamorelin in Australia', og: 'np-assets/art-ipamorelin-australia.jpg' },
  'cjc-1295-australia': { crumb: 'CJC-1295 in Australia', og: 'np-assets/art-cjc-1295-australia.jpg' },
  'semax-australia': { crumb: 'Semax in Australia', og: 'np-assets/art-semax-australia.jpg' },
  'selank-australia': { crumb: 'Selank in Australia', og: 'np-assets/art-selank-australia.jpg' },
  'hgh-australia': { crumb: 'HGH in Australia', og: 'np-assets/art-hgh-australia.jpg' },
  'aod-9604-australia': { crumb: 'AOD-9604 in Australia', og: 'np-assets/art-aod-9604-australia.jpg' },
  'melanotan-2-australia': { crumb: 'Melanotan 2 in Australia', og: 'np-assets/art-melanotan-2-australia.jpg' },
  'eli-lilly-tirzepatide-australia': { crumb: 'Eli Lilly vs research tirzepatide', og: 'np-assets/art-eli-lilly-tirzepatide-australia.jpg' },
  'is-bpc-157-legal-australia': { crumb: 'Is BPC-157 legal in Australia?', og: 'np-assets/wolverine-kit.jpg' },
  'where-to-buy-research-peptides-australia': { crumb: 'Where to buy research peptides', og: 'np-assets/opt/desktop-hero.jpg' },
  'bpc-157-vs-tb-500': { crumb: 'BPC-157 vs TB-500', og: 'np-assets/wolverine-kit.jpg' },
  'retatrutide-vs-tirzepatide': { crumb: 'Retatrutide vs Tirzepatide', og: 'np-assets/rt60-kit-v2.jpg' },
  'retatrutide-australia': { crumb: 'Retatrutide in Australia', og: 'np-assets/rt60-kit-v2.jpg' },
  'glow-peptide-blend': { crumb: 'GLOW peptide blend', og: 'np-assets/glow-kit-v2.jpg' },
  'bacteriostatic-water-peptides': { crumb: 'Bacteriostatic water', og: 'np-assets/whats-in-package-v2.jpg' },
  'how-to-reconstitute-peptides': { crumb: 'How to reconstitute peptides', og: 'np-assets/pen-hero.png' },
  'what-is-a-research-peptide': { crumb: 'What is a research peptide?', og: 'np-assets/whats-in-package-v2.jpg' },
  'how-to-read-a-peptide-coa': { crumb: 'How to read a peptide COA', og: 'np-assets/novagen-coa.jpg' },
  'ghk-cu-vs-bpc-157': { crumb: 'GHK-Cu vs BPC-157', og: 'np-assets/glow-kit-v2.jpg' },
  'wolverine-stack-guide': { crumb: 'Wolverine stack guide', og: 'np-assets/wolverine-kit.jpg' },
  'klow-blend-guide': { crumb: 'KLOW blend guide', og: 'np-assets/klow-kit.jpg' },
  'kpv-for-gut-health': { crumb: 'KPV for gut health', og: 'np-assets/klow-kit.jpg' },
  /* peptide-storage-and-shelf-life is now the richer image guide built by
     build-storageguide.js at the same URL; intentionally not generated here. */
  'peptide-needles-and-syringes': { crumb: 'Peptide needles & syringes', og: 'np-assets/whats-in-package-v2.jpg' },
  'peptide-pen-vs-insulin-needle': { crumb: 'Peptide pen vs insulin needle', og: 'np-assets/pen-hero.png' },
};

// name -> href for related cross-links
const LINKS = {
  'GHK-Cu': 'ghk-cu-copper-peptide.html', 'SS-31': 'ss-31-elamipretide.html', 'Retatrutide': 'retatrutide-peptide.html',
  'BPC-157': 'bpc-157-peptide.html', 'TB-500': 'tb-500-peptide.html', 'KPV': 'kpv-peptide.html',
  'GLOW': 'glow-peptide-blend.html', 'GLOW blend': 'glow-peptide-blend.html', 'GLOW peptide blend': 'glow-peptide-blend.html',
  'Pen guide': 'pen-guide.html', 'Dose tool': 'pen-guide.html', 'Pen & dosing guide': 'pen-guide.html',
  'Peptide guides': 'shop-peptides.html', 'All guides': 'shop-peptides.html',
  'BPC-157 vs TB-500': 'bpc-157-vs-tb-500.html', 'Retatrutide vs Tirzepatide': 'retatrutide-vs-tirzepatide.html',
  'Bacteriostatic water': 'bacteriostatic-water-peptides.html', 'How to reconstitute peptides': 'how-to-reconstitute-peptides.html',
  'Where to buy research peptides in Australia': 'where-to-buy-research-peptides-australia.html',
  'Is BPC-157 legal in Australia': 'is-bpc-157-legal-australia.html', 'Retatrutide in Australia': 'retatrutide-australia.html',
  'Sourcing & testing': 'research-use-only.html', 'Research-use-only': 'research-use-only.html',
  'What is a research peptide': 'what-is-a-research-peptide.html', 'What is a research peptide?': 'what-is-a-research-peptide.html',
  'How to read a peptide COA': 'how-to-read-a-peptide-coa.html', 'Certificate of Analysis': 'how-to-read-a-peptide-coa.html',
  'GHK-Cu vs BPC-157': 'ghk-cu-vs-bpc-157.html', 'Wolverine stack': 'wolverine-stack-guide.html', 'Wolverine Stack': 'wolverine-stack-guide.html',
  'KLOW': 'klow-blend-guide.html', 'KLOW blend': 'klow-blend-guide.html', 'KPV for gut health': 'kpv-for-gut-health.html',
  'KPV': 'kpv-peptide.html', 'Tesamorelin': 'tesamorelin-peptide.html', 'GHK-Cu': 'ghk-cu-copper-peptide.html',
  'Peptide pen vs insulin needle': 'peptide-pen-vs-insulin-needle.html', 'Peptide pen': 'peptide-pen-vs-insulin-needle.html',
  'Peptide storage': 'peptide-storage-and-shelf-life.html', 'Peptide needles': 'peptide-needles-and-syringes.html', 'Peptide needles and syringes': 'peptide-needles-and-syringes.html',
};

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function txt(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function clampMeta(m) { m = String(m || '').trim(); if (m.length <= 160) return m; var c = m.slice(0, 158), sp = c.lastIndexOf(' '); if (sp > 120) c = c.slice(0, sp); return c.replace(/[\s,;:.]+$/, '') + '.'; }
function cleanTitle(t) { return String(t || '').replace(/\s*[|-]\s*Peptide Cartel\s*$/i, '').trim(); }

const CHECK = '<svg class="li-ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
function block(b) {
  if (b.type === 'p') return '<p>' + txt(b.text) + '</p>';
  if (b.type === 'list') return (b.title ? '<p class="list-h">' + txt(b.title) + '</p>' : '') + '<ul class="blog-list">' + (b.items || []).map(function (i) { return '<li>' + CHECK + '<span>' + txt(i) + '</span></li>'; }).join('') + '</ul>';
  if (b.type === 'callout') return '<div class="blog-callout"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg><p>' + txt(b.text) + '</p></div>';
  if (b.type === 'quote') return '<blockquote class="blog-quote">' + txt(b.text) + '</blockquote>';
  if (b.type === 'stat') { var fig = b.figure || b.title || ''; if (!fig) return b.text ? '<p>' + txt(b.text) + '</p>' : ''; return '<div class="blog-stat"><span class="bs-fig">' + txt(fig) + '</span><span class="bs-lab">' + txt(b.label || b.text || '') + '</span></div>'; }
  if (b.type === 'table') {
    var head = '<thead><tr>' + (b.headers || []).map(function (h) { return '<th>' + txt(h) + '</th>'; }).join('') + '</tr></thead>';
    var body = '<tbody>' + (b.rows || []).map(function (r) { return '<tr>' + r.map(function (c, i) { return i === 0 ? '<th scope="row">' + txt(c) + '</th>' : '<td>' + txt(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody>';
    return (b.title ? '<p class="list-h">' + txt(b.title) + '</p>' : '') + '<div class="tbl-wrap"><table class="cmp-tbl">' + head + body + '</table></div>';
  }
  return '';
}
function sections(arr) { return arr.map(function (s) { return '<section class="blog-sec" id="' + esc(s.id) + '"><h2>' + txt(s.h2) + '</h2>' + (s.blocks || []).map(block).join('') + '</section>'; }).join('\n'); }
function facts(arr) { return (arr || []).map(function (f) { return '<div class="fact"><span class="fact-l">' + txt(f.label) + '</span><span class="fact-v">' + txt(f.value) + '</span></div>'; }).join(''); }
function faqHtml(faq) { return (faq || []).map(function (f) { return '<details class="faq-item"><summary class="faq-q"><span>' + txt(f.q) + '</span><span class="sign">+</span></summary><div class="faq-a"><p>' + txt(f.a) + '</p></div></details>'; }).join('\n'); }
function related(arr) {
  var seen = {};
  return (arr || []).map(function (n) { var h = LINKS[n]; if (!h || seen[h]) return ''; seen[h] = 1; return '<a class="rel-card" href="' + h + '"><span class="rel-k">RESEARCH GUIDE</span><span class="rel-n">' + txt(n) + '</span><span class="rel-go">Read &rarr;</span></a>'; }).filter(Boolean).join('');
}

const NET = (function () {
  var n = [[60, 80], [160, 40], [250, 110], [120, 180], [330, 70], [420, 140], [360, 220], [480, 80], [520, 200], [300, 300], [180, 320], [440, 300], [540, 120]];
  var e = [[0, 1], [1, 2], [0, 3], [1, 4], [4, 5], [5, 6], [4, 7], [7, 8], [5, 11], [3, 10], [9, 11], [7, 12]];
  return '<g>' + e.map(function (p) { var a = n[p[0]], b = n[p[1]]; return '<line x1="' + a[0] + '" y1="' + a[1] + '" x2="' + b[0] + '" y2="' + b[1] + '"/>'; }).join('') + n.map(function (a) { return '<circle cx="' + a[0] + '" cy="' + a[1] + '" r="2.4"/>'; }).join('') + '</g>';
})();

function STYLE(t) {
  return [
    ':root{ --ac:' + t.ac + '; --ac-tint:' + t.tint + '; --ac-border:' + t.border + '; --ac-soft:' + t.soft + '; }',
    '.blog-hero{ position:relative; background:linear-gradient(135deg,#0c3b28,#1a6144); color:#fff; overflow:hidden; }',
    '.bh-glow{ position:absolute; top:-140px; right:-100px; width:520px; height:520px; border-radius:50%; background:radial-gradient(circle, rgba(70,179,122,.30), rgba(70,179,122,0) 66%); }',
    '.bh-net{ position:absolute; inset:0; width:100%; height:100%; opacity:.5; } .bh-net line{ stroke:#46b37a; stroke-width:1; opacity:.30; } .bh-net circle{ fill:#7fcba0; opacity:.55; }',
    '.bh-inner{ position:relative; z-index:2; max-width:880px; margin:0 auto; padding:50px 24px 48px; }',
    '.bh-eyebrow{ display:inline-block; font-size:12px; font-weight:800; letter-spacing:.14em; color:#f0dd9e; background:rgba(230,200,90,.18); border:1px solid rgba(230,200,90,.40); padding:6px 13px; border-radius:999px; margin-bottom:18px; }',
    '.blog-hero h1{ font-family:var(--font-display); font-weight:500; font-size:clamp(30px,4.8vw,46px); line-height:1.07; letter-spacing:-.02em; margin:0 0 16px; max-width:20ch; text-wrap:balance; }',
    '.bh-dek{ font-size:18px; line-height:1.6; color:#d3ecdd; margin:0; max-width:60ch; }',
    '.bh-facts{ display:flex; flex-wrap:wrap; gap:12px; margin-top:28px; }',
    '.fact{ display:flex; flex-direction:column; gap:3px; background:rgba(255,255,255,.07); border:1px solid rgba(255,255,255,.15); border-radius:13px; padding:11px 15px; min-width:140px; }',
    '.fact-l{ font-size:10.5px; font-weight:700; letter-spacing:.1em; text-transform:uppercase; color:#8fd6ac; } .fact-v{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:14.5px; color:#fff; line-height:1.2; }',
    '.page-body{ max-width:760px; margin:0 auto; padding:46px 24px 8px; }',
    '.blog-sec{ scroll-margin-top:120px; }',
    '.page-body h2{ font-family:var(--font-display); font-weight:500; font-size:clamp(23px,3vw,31px); line-height:1.16; color:var(--navy); margin:38px 0 14px; }',
    '.page-body p{ font-size:17px; line-height:1.75; color:#3a4d43; margin:0 0 18px; } .page-body strong{ color:var(--navy); font-weight:700; }',
    '.page-body a.inl{ color:var(--ac); font-weight:600; text-decoration:none; border-bottom:1px solid var(--ac-border); }',
    '.list-h{ font-weight:700; color:var(--navy)!important; margin-bottom:10px!important; }',
    '.blog-list{ list-style:none; margin:0 0 22px; padding:0; display:flex; flex-direction:column; gap:11px; }',
    '.blog-list li{ display:flex; gap:11px; align-items:flex-start; font-size:16px; line-height:1.6; color:#3a4d43; } .blog-list .li-ic{ flex:none; margin-top:3px; color:var(--ac); }',
    '.blog-callout{ display:flex; gap:14px; align-items:flex-start; background:var(--ac-tint); border:1px solid var(--ac-border); border-radius:16px; padding:18px 20px; margin:6px 0 24px; }',
    '.blog-callout svg{ flex:none; margin-top:1px; color:var(--ac); } .blog-callout p{ margin:0!important; font-size:15.5px!important; color:var(--navy)!important; }',
    '.blog-quote{ margin:14px 0 26px; padding:6px 0 6px 26px; border-left:4px solid var(--ac); font-family:"Plus Jakarta Sans",sans-serif; font-weight:700; font-size:21px; line-height:1.4; color:var(--navy); }',
    '.blog-stat{ display:flex; flex-direction:column; gap:4px; background:linear-gradient(135deg,var(--ac-soft),#fff); border:1px solid var(--ac-border); border-radius:18px; padding:22px 24px; margin:6px 0 24px; }',
    '.bs-fig{ font-family:var(--mono); font-variant-numeric:tabular-nums; font-weight:800; font-size:34px; line-height:1; color:var(--ac); } .bs-lab{ font-size:13.5px; font-weight:600; color:var(--muted); }',
    // comparison table
    '.tbl-wrap{ overflow-x:auto; margin:6px 0 26px; }',
    '.cmp-tbl{ width:100%; border-collapse:collapse; font-size:14.5px; border:1px solid var(--line2); border-radius:14px; overflow:hidden; }',
    '.cmp-tbl th,.cmp-tbl td{ text-align:left; padding:12px 15px; border-bottom:1px solid var(--line2); vertical-align:top; }',
    '.cmp-tbl thead th{ background:var(--ac-soft); color:var(--navy); font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:13px; }',
    '.cmp-tbl tbody th{ color:var(--navy); font-weight:700; background:var(--surface); width:30%; }',
    '.cmp-tbl td{ color:#3a4d43; } .cmp-tbl tr:last-child th,.cmp-tbl tr:last-child td{ border-bottom:0; }',
    // faq + related + cta
    '.faq-list{ margin-top:8px; } .faq-a p{ font-size:15.5px!important; line-height:1.65!important; color:var(--body)!important; margin:0!important; }',
    '.rel-grid{ display:flex; flex-wrap:wrap; gap:14px; margin-top:8px; }',
    '.rel-card{ display:flex; flex-direction:column; gap:6px; flex:1 1 200px; background:#fff; border:1px solid var(--line2); border-radius:16px; padding:18px 20px; text-decoration:none; box-shadow:var(--shadow-card); transition:transform var(--dur) var(--ease), box-shadow var(--dur) var(--ease); }',
    '.rel-card:hover{ transform:translateY(-3px); box-shadow:var(--shadow-soft); }',
    '.rel-k{ font-size:10.5px; font-weight:800; letter-spacing:.1em; color:var(--ac); } .rel-n{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:17px; color:var(--navy); } .rel-go{ font-size:13.5px; font-weight:700; color:var(--ac); }',
    '.page-cta{ text-align:center; background:linear-gradient(135deg,var(--ac-soft),#fff); border:1px solid var(--ac-border); border-radius:22px; padding:40px 24px; margin:34px 0 10px; }',
    '.page-cta h2{ font-family:var(--font-display); font-weight:500; font-size:26px; color:var(--navy); margin:0 0 10px; }',
    '.page-cta p{ font-size:16px; line-height:1.6; color:var(--body); margin:0 auto 20px; max-width:48ch; }',
    '.btn-wa{ display:inline-flex; align-items:center; gap:9px; background:var(--wa); color:#073b1e; text-decoration:none; font-weight:700; font-size:16px; padding:14px 26px; border-radius:12px; box-shadow:0 8px 22px rgba(37,211,102,.35); } .btn-wa:hover{ transform:translateY(-2px); }',
    '@media(max-width:760px){ .page-body{ padding:30px 20px 8px; } }',
  ].join('\n');
}

function pageHtml(rec) {
  var meta = REG[rec.key];
  var t = ACCENTS[rec.accent] || ACCENTS.blue;
  var c = rec.data;
  var url = SITE + '/' + rec.key + '.html';
  var title = cleanTitle(c.seo.title);
  var desc = clampMeta(c.seo.metaDescription);
  var og = SITE + '/' + meta.og;
  var enquireMsg = 'Hi Peptide Cartel, I have a question about ' + meta.crumb + '.';
  var hasFaq = c.faq && c.faq.length;

  var graph = [
    { '@type': 'Organization', '@id': SITE + '/#org', name: 'Peptide Cartel', url: SITE + '/', logo: SITE + '/np-assets/logo-trim.png' },
    { '@type': 'Article', headline: title, description: desc, image: og, datePublished: PUBLISH, dateModified: PUBLISH, author: { '@type': 'Organization', name: 'Peptide Cartel Research Team' }, publisher: { '@id': SITE + '/#org' }, mainEntityOfPage: url, about: (c.seo.keywords || []).slice(0, 6) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
      { '@type': 'ListItem', position: 2, name: 'Peptide guides', item: SITE + '/shop-peptides.html' },
      { '@type': 'ListItem', position: 3, name: meta.crumb, item: url },
    ] },
  ];
  if (hasFaq) graph.push({ '@type': 'FAQPage', mainEntity: c.faq.map(function (f) { return { '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } }; }) });

  var relHtml = related(c.related);
  var heroImg = 'np-assets/art-' + rec.key + '.jpg';
  var hasImg = fs.existsSync(path.join(__dirname, heroImg));
  var heroStyle = hasImg ? ' style="background-image:linear-gradient(120deg, rgba(12,59,40,.94) 0%, rgba(12,59,40,.74) 52%, rgba(26,97,68,.55) 100%), url(\'' + heroImg + '?v=20261018\'); background-size:cover; background-position:center;"' : '';
  return '<!DOCTYPE html>\n<html lang="en-AU">\n<head>\n' +
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>' + esc(title) + ' | Peptide Cartel</title>\n<meta name="description" content="' + esc(desc) + '">\n' +
    '<meta name="keywords" content="' + esc((c.seo.keywords || []).join(', ')) + '">\n' +
    '<meta name="robots" content="index, follow, max-image-preview:large">\n<meta name="theme-color" content="#0c3b28">\n' +
    '<link rel="canonical" href="' + url + '">\n<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
    '<meta property="og:type" content="article">\n<meta property="og:title" content="' + esc(title) + '">\n' +
    '<meta property="og:description" content="' + esc(desc) + '">\n<meta property="og:url" content="' + url + '">\n' +
    '<meta property="og:image" content="' + og + '">\n<meta name="twitter:card" content="summary_large_image">\n' +
    shared.HEAD_ASSETS + '<style>\n' + STYLE(t) + '\n</style>\n' +
    '<script type="application/ld+json">' + JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }) + '</script>\n' +
    '</head>\n<body>\n\n' +
    shared.header({ enquireMsg: enquireMsg }) +
    shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Peptide guides', href: 'shop-peptides.html' }, { name: meta.crumb }]) +
    '\n<main id="main">\n' +
    '  <div class="blog-hero"' + heroStyle + '><div class="bh-glow"></div>' + (hasImg ? '' : '<svg class="bh-net" viewBox="0 0 600 360" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + NET + '</svg>') + '\n' +
    '    <div class="bh-inner"><div class="bh-eyebrow">' + txt(c.hero.eyebrow) + '</div><h1>' + txt(c.hero.h1) + '</h1><p class="bh-dek">' + txt(c.hero.dek) + '</p>' +
    (c.keyFacts && c.keyFacts.length ? '<div class="bh-facts">' + facts(c.keyFacts) + '</div>' : '') + '</div>\n  </div>\n' +
    '  <div class="page-body">\n' + sections(c.sections) + '\n' +
    (hasFaq ? '<section class="blog-sec" id="faq"><h2>Frequently asked questions</h2><div class="faq-list">' + faqHtml(c.faq) + '</div></section>\n' : '') +
    (relHtml ? '<section class="blog-sec" id="related"><h2>Related guides</h2><div class="rel-grid">' + relHtml + '</div></section>\n' : '') +
    '<section class="page-cta"><h2>Questions? Talk to us.</h2><p>Message us on WhatsApp and we will walk you through the kits, the COAs, reconstitution and the dose tool.</p>' +
    '<a class="btn-wa" data-wa data-wa-msg="' + esc(enquireMsg) + '" href="' + esc(shared.waHref(enquireMsg)) + '" target="_blank" rel="noopener">' + shared.WA_ICON + ' Chat with us on WhatsApp</a></section>\n' +
    '  </div>\n</main>\n\n' + shared.footerAndFloat({ enquireMsg: enquireMsg }) + shared.SITE_JS + '\n</body>\n</html>\n';
}

function build() {
  var arts = JSON.parse(fs.readFileSync(path.join(__dirname, 'articles-content.json'), 'utf8'));
  var written = [];
  arts.forEach(function (rec) {
    if (!REG[rec.key]) { console.warn('No registry for', rec.key); return; }
    fs.writeFileSync(path.join(__dirname, rec.key + '.html'), pageHtml(rec));
    written.push(rec.key + '.html');
    console.log('  wrote', rec.key + '.html');
  });
  console.log('\nGenerated ' + written.length + ' authority pages. (sitemap is owned by build-locations.js, run it last)');
  return written;
}

if (require.main === module) build();
module.exports = { build, REG };
