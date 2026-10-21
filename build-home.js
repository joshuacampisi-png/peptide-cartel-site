/* =====================================================================
   build-home.js — generates index.html for Peptide Cartel.
   A short, gold/black "cartel" homepage built from the shared chrome
   (build-shared.js) and loc.css-themed classes. Deliberately lean:
   hero -> trust -> featured range -> why-us -> COA band -> FAQ -> CTA.
   The FEATURED:START/END markers are filled by build-commerce.js with
   the live, add-to-cart product cards (prices/stock stay in sync).
   Run order: node build-home.js && node build-commerce.js
   ===================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const SITE = 'https://peptidecartelaustralia.com';
const TITLE = 'Peptide Cartel — Premium Research Peptides | Science · Performance · Recovery';
const DESC = 'Peptide Cartel (by Pepology): lab-verified Australian research peptides supplied as complete kits with a Novagen Certificate of Analysis on every batch. Same-day dispatch. Research use only.';

const CHECK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
const SHIELD = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>';
const BOX = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96L12 12.01l8.73-5.05"/><path d="M12 22.08V12"/></svg>';
const BOLT = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>';

function chip(txt) { return '<span class="pc-chip">' + CHECK + ' ' + txt + '</span>'; }
function valueCard(icon, h, p) {
  return '<div class="pc-vcard"><span class="pc-vico">' + icon + '</span><h3>' + h + '</h3><p>' + p + '</p></div>';
}
function faqItem(q, a) {
  return '<details class="faq-item"><summary>' + q + '</summary><div class="faq-a"><p>' + a + '</p></div></details>';
}

const head =
'<!doctype html>\n<html lang="en-AU">\n<head>\n' +
'<meta charset="utf-8">\n' +
'<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
'<title>' + TITLE + '</title>\n' +
'<meta name="description" content="' + DESC + '">\n' +
'<link rel="canonical" href="' + SITE + '/">\n' +
'<meta property="og:type" content="website">\n' +
'<meta property="og:site_name" content="Peptide Cartel">\n' +
'<meta property="og:title" content="' + TITLE + '">\n' +
'<meta property="og:description" content="' + DESC + '">\n' +
'<meta property="og:image" content="' + SITE + '/np-assets/brand/og-share.jpg">\n' +
'<meta property="og:image:width" content="1200">\n' +
'<meta property="og:image:height" content="630">\n' +
'<meta property="og:image:alt" content="Peptide Cartel — Science, Performance, Recovery. No Limits.">\n' +
'<meta name="twitter:card" content="summary_large_image">\n' +
'<meta name="twitter:title" content="' + TITLE + '">\n' +
'<meta name="twitter:description" content="' + DESC + '">\n' +
'<meta name="twitter:image" content="' + SITE + '/np-assets/brand/og-share.jpg">\n' +
shared.HEAD_ASSETS +
/* Tiny page-local polish layered on top of the themed loc.css. */
'<style>\n' +
'  .pc-hero{position:relative;overflow:hidden;background:#0B0B0B url(np-assets/brand/hero-bg.png?v=2) center/cover no-repeat}\n' +
'  .pc-hero::before{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at 50% 42%, rgba(11,11,11,.5), rgba(11,11,11,.8) 72%, #0B0B0B);z-index:1}\n' +
'  .pc-hero .pc-hero-inner{position:relative;z-index:2;max-width:1100px;margin:0 auto;padding:72px 24px 68px;text-align:center}\n' +
'  .pc-emblem{width:auto;max-width:min(400px,80vw);max-height:48vh;height:auto;display:block;margin:0 auto 22px;filter:drop-shadow(0 10px 44px rgba(201,162,39,.42))}\n' +
'  @media (max-width:560px){ .pc-emblem{max-width:84vw;max-height:none;margin:0 auto 20px} .pc-hero .pc-hero-inner{padding:52px 20px 56px} }\n' +
'  .pc-hero h1{font-size:clamp(46px,8vw,92px);line-height:.95;margin:0 0 18px}\n' +
'  .pc-hero p.lead{font-size:clamp(16px,2.2vw,20px);line-height:1.6;max-width:640px;margin:0 auto 30px;color:var(--body)}\n' +
'  .pc-cta{display:flex;flex-wrap:wrap;gap:14px;justify-content:center}\n' +
'  .pc-chips{display:flex;flex-wrap:wrap;gap:10px 18px;justify-content:center;margin-top:34px}\n' +
'  .pc-chip{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:600;letter-spacing:.02em;color:var(--muted)}\n' +
'  .pc-chip svg{color:#C9A227}\n' +
'  .pc-vgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px;margin-top:10px}\n' +
'  .pc-vcard{border:1px solid var(--line);border-radius:12px;padding:26px;background:var(--surface)}\n' +
'  .pc-vico{display:inline-flex;align-items:center;justify-content:center;width:46px;height:46px;border-radius:10px;background:linear-gradient(135deg,#E8C66B,#C9A227);color:#0B0B0B;margin-bottom:14px}\n' +
'  .pc-vcard h3{margin:0 0 8px;font-size:19px;color:var(--ink)}\n' +
'  .pc-vcard p{margin:0;font-size:14.5px;line-height:1.6;color:var(--body)}\n' +
'  .pc-band{background:linear-gradient(135deg,#E8C66B,#C9A227);color:#0B0B0B}\n' +
'  .pc-band .wrap{padding:40px 24px;display:flex;flex-wrap:wrap;align-items:center;gap:20px;justify-content:space-between}\n' +
'  .pc-band h2{color:#0B0B0B;margin:0 0 6px}\n' +
'  .pc-band p{color:#1a1403;margin:0;max-width:560px;font-weight:500}\n' +
'  .pc-band .btn-ghost{border-color:rgba(11,11,11,.4);color:#0B0B0B}\n' +
'  .pc-band .btn-ghost:hover{background:rgba(11,11,11,.08)}\n' +
'  .center-head{text-align:center;max-width:720px;margin:0 auto 10px}\n' +
'  /* lifestyle band (real people, branded gear) */\n' +
'  .pc-lifestyle{position:relative;background:linear-gradient(rgba(8,8,8,.74),rgba(8,8,8,.9)),url(np-assets/lifestyle/lifestyle-gym-wide.jpg) center/cover no-repeat;border-top:1px solid rgba(201,162,39,.18);border-bottom:1px solid rgba(201,162,39,.18)}\n' +
'  .pc-lifestyle-inner{max-width:1100px;margin:0 auto;padding:clamp(56px,8vw,104px) 24px;display:grid;grid-template-columns:1fr 1fr;gap:clamp(28px,5vw,60px);align-items:center}\n' +
'  .pc-lifestyle-copy h2{font-size:clamp(40px,6.5vw,76px);line-height:1;margin:10px 0 14px;background:linear-gradient(135deg,#F3D88A,#C9A227);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:transparent}\n' +
'  .pc-lifestyle-copy p{max-width:460px;margin:0 0 26px;color:#D8D2C4;font-size:clamp(16px,2vw,18px);line-height:1.6}\n' +
'  .pc-lifestyle-img{border-radius:16px;overflow:hidden;border:1px solid rgba(201,162,39,.3);aspect-ratio:4/5;box-shadow:0 20px 60px rgba(0,0,0,.55)}\n' +
'  .pc-lifestyle-img img{width:100%;height:100%;object-fit:cover;display:block}\n' +
'  @media(max-width:760px){ .pc-lifestyle-inner{grid-template-columns:1fr;gap:26px} .pc-lifestyle-img{max-width:380px;width:100%;margin:0 auto} .pc-lifestyle-copy{text-align:center} .pc-lifestyle-copy p{margin-left:auto;margin-right:auto} }\n' +
'  /* beach-backed CTA */\n' +
'  .midcta.pc-cta-beach{position:relative;background:linear-gradient(rgba(8,8,8,.74),rgba(8,8,8,.9)),url(np-assets/lifestyle/lifestyle-beach.jpg) center/cover no-repeat;border-top:1px solid rgba(201,162,39,.18)}\n' +
'</style>\n' +
'</head>\n<body>\n';

const hero =
'<main id="main">\n' +
'<section class="lhero pc-hero" aria-label="Peptide Cartel">\n' +
'  <span class="glow" aria-hidden="true"></span>\n' +
'  <div class="pc-hero-inner">\n' +
'    <img class="pc-emblem" src="np-assets/brand/logo-emblem.png?v=3" alt="Peptide Cartel — Science, Performance, Recovery. No Limits." width="770" height="942" fetchpriority="high">\n' +
'    <p class="lead">Lab-verified research peptides, Australian supplied, with a Novagen Certificate of Analysis on every single batch. Same-day dispatch, discreet delivery.</p>\n' +
'    <div class="pc-cta">\n' +
'      <a class="btn-enquire" href="shop-peptides.html">Shop the range ' + shared.ARROW + '</a>\n' +
'      <a class="btn-wa" data-wa href="' + shared.waHref('Hi Peptide Cartel, I have a question about your research peptides.') + '" target="_blank" rel="noopener">' + shared.WA_ICON + ' Message us</a>\n' +
'    </div>\n' +
'    <div class="pc-chips">' + chip('Novagen COA on every batch') + chip('99%+ verified purity') + chip('Same-day AU dispatch') + chip('Bank transfer &amp; PayID') + '</div>\n' +
'  </div>\n' +
'</section>\n';

const featured =
'<section id="kits" class="shopall reveal" aria-label="Shop the range">\n' +
'  <div class="wrap">\n' +
'    <div class="center-head">\n' +
'      <div class="eyebrow" style="justify-content:center">THE FULL RANGE</div>\n' +
'      <h2 class="section-title">Shop the range</h2>\n' +
'      <p>Every vial priced, every batch lab-tested. Pick a strength and add to cart.</p>\n' +
'    </div>\n' +
'    <!-- FEATURED:START -->\n      <div class="shopall-grid" id="shopallFeatured"></div>\n      <!-- FEATURED:END -->\n' +
'    <div style="text-align:center;margin-top:34px"><a class="btn-ghost" href="shop-peptides.html">View all peptides ' + shared.ARROW + '</a></div>\n' +
'  </div>\n' +
'</section>\n';

const why =
'<section class="block reveal" aria-label="Why Peptide Cartel">\n' +
'  <div class="wrap">\n' +
'    <div class="center-head"><div class="eyebrow" style="justify-content:center">WHY RUN WITH US</div><h2 class="section-title">Built for people who don\'t cut corners</h2></div>\n' +
'    <div class="pc-vgrid">\n' +
'      ' + valueCard(SHIELD, 'Verified, not promised', 'Independent Novagen lab testing on every batch. Scan the COA before you ever open the box — purity, identity and result, all public.') + '\n' +
'      ' + valueCard(BOX, 'Lab-tested vials', 'Every compound ships as a sealed research vial at your chosen strength, with its own published Certificate of Analysis. Reconstitution gear available separately.') + '\n' +
'      ' + valueCard(BOLT, 'Fast &amp; discreet', 'Order before 11am and it ships the same day, plain packaging, tracked Australia-wide. Free Express over $250.') + '\n' +
'    </div>\n' +
'  </div>\n' +
'</section>\n';

const lifestyleBand =
'<section class="pc-lifestyle reveal" aria-label="The Peptide Cartel">\n' +
'  <div class="pc-lifestyle-inner">\n' +
'    <div class="pc-lifestyle-copy">\n' +
'      <div class="eyebrow">THE CARTEL</div>\n' +
'      <h2>Run with<br>the Cartel.</h2>\n' +
'      <p>Built for people who train hard and recover harder. Real compounds, independently lab-verified, no shortcuts and no limits.</p>\n' +
'      <a class="btn-enquire" href="shop-peptides.html">Shop the range ' + shared.ARROW + '</a>\n' +
'    </div>\n' +
'    <div class="pc-lifestyle-img"><img src="np-assets/lifestyle/lifestyle-gym-portrait.jpg" alt="Two people in Peptide Cartel training gear at the gym" width="1122" height="1402" loading="lazy"></div>\n' +
'  </div>\n' +
'</section>\n';

const coaBand =
'<section class="pc-band" aria-label="Certificates of analysis">\n' +
'  <div class="wrap">\n' +
'    <div><h2>Every batch, lab-verified.</h2><p>We publish the Novagen Certificate of Analysis for every batch we sell. Check the purity yourself before you buy.</p></div>\n' +
'    <a class="btn-ghost" href="coas.html">View all COAs ' + shared.ARROW + '</a>\n' +
'  </div>\n' +
'</section>\n';

const faq =
'<section class="faq block reveal" aria-label="Frequently asked questions">\n' +
'  <div class="wrap">\n' +
'    <div class="center-head"><div class="eyebrow" style="justify-content:center">QUESTIONS</div><h2 class="section-title">Good to know</h2></div>\n' +
'    <div class="faq-list">\n' +
'      ' + faqItem('Is everything lab-tested?', 'Yes. Every batch is tested by Novagen and the Certificate of Analysis is published on our COAs page. You can verify purity, identity and result before you order.') + '\n' +
'      ' + faqItem('How do I pay?', 'Bank transfer or PayID at checkout. Orders are dispatched once payment is verified, usually within 1 to 2 business days.') + '\n' +
'      ' + faqItem('How fast is shipping?', 'Same-day dispatch on orders placed before 11am, tracked Australia-wide. Free Express shipping on orders over $250.') + '\n' +
'      ' + faqItem('How is it supplied?', 'As a single research vial at your chosen strength, each batch independently tested with a published Novagen COA. Reconstitution gear is available in our Equipment range.') + '\n' +
'    </div>\n' +
'  </div>\n' +
'</section>\n';

const cta =
'<section class="midcta block pc-cta-beach" aria-label="Talk to us">\n' +
'  <div class="wrap" style="text-align:center">\n' +
'    <div class="eyebrow" style="justify-content:center">NO LIMITS</div>\n' +
'    <h2 class="section-title">Ready when you are.</h2>\n' +
'    <p style="max-width:560px;margin:0 auto 26px">Questions on a compound, a dose or an order? Message us directly and we\'ll sort you out.</p>\n' +
'    <div class="pc-cta">\n' +
'      <a class="btn-enquire" href="shop-peptides.html">Shop now ' + shared.ARROW + '</a>\n' +
'      <a class="btn-wa" data-wa href="' + shared.waHref('Hi Peptide Cartel, I have a question.') + '" target="_blank" rel="noopener">' + shared.WA_ICON + ' Chat on WhatsApp</a>\n' +
'    </div>\n' +
'  </div>\n' +
'</section>\n</main>\n';

const html =
head +
shared.header({ enquireMsg: 'Hi Peptide Cartel, I have a question about your research peptides.' }) +
hero + featured + why + lifestyleBand + coaBand + faq + cta +
shared.footerAndFloat({ enquireMsg: 'Hi Peptide Cartel, I have a question.' }) +
shared.SITE_JS +
'</body>\n</html>\n';

fs.writeFileSync(path.join(__dirname, 'index.html'), html);
console.log('build-home: index.html written (' + html.length + ' bytes).');
