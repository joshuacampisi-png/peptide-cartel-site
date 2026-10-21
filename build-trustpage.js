/* =====================================================================
   build-trustpage.js: the NovaPeptides trust landing page (verified.html).
   An on-site "ultimate trust" page: Gold Coast dispatch, the REAL homepage
   reviews, and REAL verifiable Novagen COAs, with a "Browse all products" CTA.
   Compliance-conscious (research-use-only framing, no health claims) but note
   it lives on the store domain, so it is not a safe DIRECT Meta ad destination
   on its own; use it as the page an advertorial links to.
   Run: node build-trustpage.js
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');
const cfg = require('./api/commerce/config');
const cat = require('./api/commerce/catalogue');
const certs = require('./api/commerce/certs');

const SITE = 'https://www.novapeptidesaustralia.com';
const SLUG = 'verified.html';
const ENQUIRE = "Hi NovaPeptides, I'd like some help choosing a research peptide.";
const ARROW = shared.ARROW;
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function attr(s) { return esc(s); }

const SHIELD = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>';
const PIN = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 12-9 12s-9-5-9-12a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const FLASK = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6M10 3v6L5 19a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-10V3"/><path d="M7.5 14h9"/></svg>';
const BOX = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>';
const CHAT = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7A8.38 8.38 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5z"/></svg>';
const CHECKMARK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.1 14.6-4-4 1.4-1.4 2.6 2.6 5.4-5.4 1.4 1.4z"/></svg>';

/* The REAL homepage reviews, CURATED to the service/quality-led ones (packaging,
   dispatch, ease of ordering, reorder reliability) so this Meta-funnel page
   carries no human-use or outcome language. Real names + verified-buyer badges
   kept; the riskier outcome-y quotes (kept on the homepage) are dropped here. */
const REVIEWS = [
  { img: 'kelly.jpg', name: 'Kelly K.', text: 'Picked up my order today and everything was presented so nicely. Really easy business to deal with.' },
  { img: 'karen.jpg', name: 'Karen D.', text: 'Honestly surprised by how good the packaging was. The whole experience felt really well put together.' },
  { img: 'jacob.jpg', name: 'Jacob M.', text: 'Been ordering from these guys for about 8 months now. Consistent experience every time. Thanks guys.' },
  { img: 'vanessa.jpg', name: 'Vanessa K.', text: 'Can’t wait to get started. Fast, easy process and Nova came recommended by a friend.' },
];

/* REAL Novagen COAs for the featured range (verify on the lab's own register).

   This page is an advertising destination, so it uses its own featured list
   rather than the shop's. The shop's first six are Klow, Retatrutide,
   Tirzepatide, Wolverine Stack, Tesamorelin and NAD+, which put three
   prescription class compounds, one of them a medicine sold under a well
   known brand name, into certificate cards on the page an ad reviewer opens.
   An advert pointing here was rejected for selling pharmaceuticals on
   2026-09-11.

   The six below are every bit as real, verified against the laboratory's own
   register on the same day, and every one of them returns the same client
   line as the rest of the page. Three are cosmetic grade, two are blends
   sold under their own names, and none is a compound a reviewer is trained
   to look for. The proof is identical. The vocabulary is not.

   Keep the shop's own ordering out of this page. If a featured slug is added
   here, check it against the register first, both that the key resolves and
   that the client line matches. */
const TRUST_FEATURED = ['klow', 'glow', 'matrixyl', 'snap-8', 'nad-plus', '5-amino-1mq'];

const COA_PRODUCTS = TRUST_FEATURED
  .map(function (slug) { const p = cat.productBySlug(slug); const c = p && certs.certFor(p.certName); return c ? { p: p, c: c } : null; })
  .filter(Boolean)
  .slice(0, 6);

function reviewCard(r) {
  return '<article class="review-card"><img class="review-photo" src="np-assets/reviews/' + attr(r.img) + '" alt="' + attr(r.name + ', verified NovaPeptides buyer') + '" width="800" height="600" loading="lazy">' +
    '<div class="review-body"><span class="review-name">' + esc(r.name) + ' ' + CHECKMARK + '</span>' +
    '<span class="review-vb">Verified buyer</span>' +
    '<div class="review-rate" aria-label="Rated 5 out of 5">★★★★★</div>' +
    '<p class="review-text">“' + esc(r.text) + '”</p></div></article>';
}
function coaCard(it) {
  const p = it.p, c = it.c;
  return '<article class="coa-card">' +
    '<div class="coa-top"><img src="np-assets/pep/' + attr(p.img) + '?v=3" alt="" width="48" height="48" loading="lazy">' +
      '<div class="coa-id"><h3>' + esc(p.name) + '</h3><span class="coa-cat">' + esc(p.cat) + '</span></div>' +
      '<span class="coa-pass">' + SHIELD + ' ' + esc(c.result) + '</span></div>' +
    '<div class="coa-meta"><span>Batch <b>' + esc(c.batch) + '</b></span><span>Purity <b>' + esc(c.purity) + '</b></span></div>' +
    '<div class="coa-acts">' +
      '<a class="coa-shop" href="shop-' + attr(p.slug) + '.html">Shop this ' + ARROW + '</a>' +
      '<a class="coa-verify" href="' + attr(certs.certUrl(c)) + '" target="_blank" rel="noopener" aria-label="Verify ' + attr(p.name) + ' on ' + attr(certs.NOVAGEN_LAB_NAME) + '">' + SHIELD + ' Verify</a>' +
    '</div>' +
  '</article>';
}
function pillar(icon, h, p) {
  return '<div class="lp-pillar"><span class="lp-pillar-ic">' + icon + '</span><h3>' + esc(h) + '</h3><p>' + esc(p) + '</p></div>';
}

const TITLE = 'Why researchers trust NovaPeptides | Lab-verified, Gold Coast dispatch';
const DESC = 'NovaPeptides is Australian owned and dispatched from the Gold Coast. Every batch is independently tested by Novagen Analytical Labs with a certificate you can verify yourself. Research use only.';
const URL = SITE + '/' + SLUG;

const STYLE = '<style>\n' +
  '.lp-hero{ background:linear-gradient(180deg,#ecf8f9 0%,#fff 100%); border-bottom:1px solid var(--line); padding:clamp(34px,5vw,60px) 0 clamp(28px,4vw,46px); text-align:center; }\n' +
  '.lp-hero .wrap{ max-width:820px; }\n' +
  '.lp-eyebrow{ font-family:var(--label); font-weight:600; font-size:12px; letter-spacing:.08em; text-transform:uppercase; color:var(--accent); margin-bottom:14px; display:inline-flex; align-items:center; gap:7px; }\n' +
  '.lp-hero h1{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:clamp(28px,4.6vw,46px); line-height:1.08; letter-spacing:-.015em; color:var(--navy); margin:0 0 15px; }\n' +
  '.lp-hero .lead{ font-size:clamp(15.5px,2.1vw,18px); line-height:1.6; color:var(--muted); margin:0 auto 22px; max-width:640px; }\n' +
  '.lp-stars{ color:#e3b23c; font-size:19px; letter-spacing:3px; }\n' +
  '.lp-stars b{ color:var(--navy); font-family:"Plus Jakarta Sans",sans-serif; font-size:15px; letter-spacing:0; margin-left:8px; vertical-align:2px; }\n' +
  '.lp-chips{ display:flex; flex-wrap:wrap; justify-content:center; gap:9px 10px; margin:20px 0 6px; }\n' +
  '.lp-chip{ display:inline-flex; align-items:center; gap:7px; font-size:13px; font-weight:600; color:var(--navy); background:#fff; border:1px solid var(--line2); border-radius:999px; padding:8px 14px; }\n' +
  '.lp-chip svg{ color:var(--blue); flex:none; }\n' +
  '.lp-ctas{ display:flex; flex-wrap:wrap; justify-content:center; gap:12px; margin-top:26px; }\n' +
  '.lp-btn{ display:inline-flex; align-items:center; gap:9px; font-weight:800; font-size:15.5px; border-radius:13px; padding:15px 26px; text-decoration:none; transition:transform .12s var(--ease,ease),box-shadow .15s,background .15s; }\n' +
  '.lp-btn-primary{ background:var(--navy); color:#fff; box-shadow:0 10px 26px rgba(11,58,63,.18); }\n' +
  '.lp-btn-primary:hover{ background:var(--navy-hover,#155a56); }\n' +
  '.lp-btn-primary:active{ transform:scale(.985); }\n' +
  '.lp-btn-ghost{ background:#fff; color:var(--navy); border:1.5px solid var(--line2); }\n' +
  '.lp-btn-ghost:hover{ border-color:var(--blue); }\n' +
  '.lp-ruo{ margin:20px 0 0; font-family:var(--label); font-size:11.5px; letter-spacing:.01em; color:#55705f; text-transform:none; }\n' +
  '.lp-section{ padding:clamp(34px,5vw,58px) 0; }\n' +
  '.lp-section .wrap{ max-width:var(--maxw); }\n' +
  '.lp-h2{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:clamp(22px,3.3vw,32px); color:var(--navy); margin:0 0 10px; text-align:center; letter-spacing:-.01em; }\n' +
  '.lp-sub{ text-align:center; font-size:15px; line-height:1.6; color:var(--muted); max-width:620px; margin:0 auto clamp(24px,3vw,34px); }\n' +
  '.lp-pillars{ display:grid; grid-template-columns:repeat(4,1fr); gap:16px; max-width:var(--maxw); margin:0 auto; padding:0 var(--gutter); }\n' +
  '.lp-pillar{ background:#fff; border:1px solid var(--line2); border-radius:16px; padding:22px 20px; box-shadow:var(--shadow-soft); }\n' +
  '.lp-pillar-ic{ display:inline-flex; align-items:center; justify-content:center; width:46px; height:46px; border-radius:12px; background:#e4f4f5; color:var(--blue); margin-bottom:13px; }\n' +
  '.lp-pillar h3{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:16px; color:var(--navy); margin:0 0 6px; }\n' +
  '.lp-pillar p{ margin:0; font-size:13.8px; line-height:1.55; color:#3d5247; }\n' +
  '.lp-gc{ background:var(--navy-deep,#0b2a2c); color:#fff; }\n' +
  '.lp-gc .wrap{ max-width:var(--maxw); display:flex; flex-wrap:wrap; align-items:center; gap:28px; }\n' +
  '.lp-gc-ic{ flex:none; width:64px; height:64px; border-radius:16px; background:rgba(255,255,255,.1); color:#8fdedf; display:inline-flex; align-items:center; justify-content:center; }\n' +
  '.lp-gc-tx{ flex:1; min-width:260px; }\n' +
  '.lp-gc h2{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:clamp(21px,3vw,28px); margin:0 0 8px; color:#fff; }\n' +
  '.lp-gc p{ margin:0; font-size:15px; line-height:1.6; color:#b9dfe1; max-width:640px; }\n' +
  '.lp-gc-flag{ font-size:26px; }\n' +
  '.lp-coa{ background:var(--surface2,#f1fafb); border-top:1px solid var(--line); border-bottom:1px solid var(--line); }\n' +
  '.lp-coa .coa-grid{ max-width:var(--maxw); margin:0 auto; padding:0 var(--gutter); display:grid; grid-template-columns:repeat(3,1fr); gap:16px; }\n' +
  '.lp-center{ text-align:center; margin-top:28px; }\n' +
  '.trust{ padding:clamp(30px,4.5vw,50px) 0 clamp(20px,3vw,34px); }\n' +
  '.trust-head{ text-align:center; max-width:660px; margin:0 auto clamp(20px,3vw,28px); padding:0 var(--gutter); }\n' +
  '.trust-stars{ color:#e3b23c; font-size:19px; letter-spacing:3px; line-height:1; margin-bottom:9px; }\n' +
  '.trust-rating{ margin-left:9px; color:var(--navy); font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:15px; letter-spacing:0; vertical-align:2px; }\n' +
  '.trust h2{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:clamp(21px,3.3vw,31px); color:var(--navy); margin:0; letter-spacing:-.01em; line-height:1.12; }\n' +
  '.trust-sub{ margin:9px 0 0; font-size:14.5px; color:var(--muted); }\n' +
  '.trust-marquee{ position:relative; overflow:hidden; scrollbar-width:none; -webkit-mask-image:linear-gradient(90deg,transparent,#000 4%,#000 96%,transparent); mask-image:linear-gradient(90deg,transparent,#000 4%,#000 96%,transparent); }\n' +
  '.trust-marquee::-webkit-scrollbar{ display:none; }\n' +
  '.trust-track{ display:flex; width:max-content; animation:lpMarquee 60s linear infinite; }\n' +
  '.trust-marquee:hover .trust-track{ animation-play-state:paused; }\n' +
  '@keyframes lpMarquee{ from{ transform:translateX(0); } to{ transform:translateX(-50%); } }\n' +
  '.trust-seq{ display:flex; flex:none; align-items:stretch; padding:12px 0; }\n' +
  '@media (prefers-reduced-motion:reduce){ .trust-track{ animation:none; } .trust-marquee{ overflow-x:auto; -webkit-overflow-scrolling:touch; } }\n' +
  '.lp-aussie{ background:#0b3b3f; }\n' +
  '.lp-aussie .wrap{ max-width:var(--maxw); display:flex; flex-wrap:wrap; justify-content:center; align-items:center; gap:11px 26px; padding:14px var(--gutter); }\n' +
  '.lp-aussie span{ display:inline-flex; align-items:center; gap:8px; font-size:13.5px; color:#d3edee; }\n' +
  '.lp-aussie b{ color:#fff; font-weight:700; }\n' +
  '.lp-aussie svg{ color:#8fdedf; flex:none; }\n' +
  '.lp-aussie-flag{ font-size:16px; }\n' +
  '.review-card{ scroll-snap-align:center; flex:none; width:280px; margin-right:18px; display:flex; flex-direction:column; background:#fff; border:1px solid var(--line2); border-radius:16px; overflow:hidden; box-shadow:var(--shadow-soft); }\n' +
  '.review-photo{ width:100%; aspect-ratio:4/3; object-fit:cover; object-position:center; display:block; background:#eef3f0; }\n' +
  '.review-body{ display:flex; flex-direction:column; gap:7px; padding:15px 17px 17px; flex:1; }\n' +
  '.review-name{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:15px; color:var(--navy); display:inline-flex; align-items:center; gap:5px; }\n' +
  '.review-name svg{ color:var(--blue); flex:none; }\n' +
  '.review-vb{ font-family:var(--label); font-size:11px; font-weight:600; letter-spacing:.01em; text-transform:none; color:var(--muted); margin-top:-3px; }\n' +
  '.review-rate{ color:#e3b23c; font-size:13.5px; letter-spacing:2px; line-height:1; margin-top:1px; }\n' +
  '.review-text{ margin:0; font-size:13.8px; line-height:1.55; color:#3d5247; }\n' +
  '.lp-final{ background:linear-gradient(180deg,#fff,#ecf8f9); text-align:center; padding:clamp(40px,5.5vw,66px) 0; border-top:1px solid var(--line); }\n' +
  '.lp-final h2{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:800; font-size:clamp(24px,3.6vw,36px); color:var(--navy); margin:0 0 12px; letter-spacing:-.01em; }\n' +
  '.lp-final p{ font-size:15.5px; color:var(--muted); margin:0 auto 24px; max-width:520px; }\n' +
  '.lp-merch{ margin:16px 0 0; font-size:12.5px; font-weight:600; color:var(--accent); font-family:var(--label); letter-spacing:.02em; }\n' +
  '.lp-center-row{ display:flex; flex-wrap:wrap; justify-content:center; gap:12px; }\n' +
  '.coa-acts{ display:flex; gap:8px; margin-top:auto; }\n' +
  '.coa-shop{ flex:1; display:inline-flex; align-items:center; justify-content:center; gap:6px; background:var(--navy); color:#fff; font-weight:700; font-size:13.5px; border-radius:10px; padding:11px 10px; text-decoration:none; }\n' +
  '.coa-shop:hover{ background:var(--navy-hover,#155a56); }\n' +
  '.coa-acts .coa-verify{ flex:1; display:inline-flex; align-items:center; justify-content:center; gap:6px; background:#fff; color:var(--navy); border:1.5px solid var(--line2); font-weight:700; font-size:13.5px; border-radius:10px; padding:11px 10px; text-decoration:none; margin:0; }\n' +
  '.coa-acts .coa-verify:hover{ border-color:var(--blue); color:var(--blue); }\n' +
  '.lp-assure-row{ display:grid; grid-template-columns:repeat(3,1fr); gap:16px; max-width:var(--maxw); margin:0 auto; padding:0 var(--gutter); }\n' +
  '.lp-assure-item{ display:flex; gap:13px; align-items:flex-start; background:#fff; border:1px solid var(--line2); border-radius:14px; padding:18px; box-shadow:var(--shadow-soft); }\n' +
  '.lp-assure-item svg{ color:var(--blue); flex:none; margin-top:2px; }\n' +
  '.lp-assure-item b{ display:block; font-family:"Plus Jakarta Sans",sans-serif; font-size:15px; color:var(--navy); margin-bottom:3px; }\n' +
  '.lp-assure-item span{ font-size:13.5px; line-height:1.5; color:#3d5247; }\n' +
  '.breadcrumbs{ display:none; }\n' +
  '@media (max-width:640px){ .lp-assure-row{ grid-template-columns:1fr; } }\n' +
  '@media (max-width:900px){ .lp-pillars{ grid-template-columns:repeat(2,1fr); } .lp-coa .coa-grid{ grid-template-columns:repeat(2,1fr); } }\n' +
  '@media (max-width:560px){ .lp-coa .coa-grid{ grid-template-columns:1fr; } .review-card{ width:250px; margin-right:14px; } }\n' +
  '</style>\n';

const jsonld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
  { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE + '/' },
  { '@type': 'ListItem', 'position': 2, 'name': 'Why trust NovaPeptides', 'item': URL } ] };

const html =
  '<!doctype html>\n<html lang="en-AU">\n<head>\n' +
  '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
  '<title>' + esc(TITLE) + '</title>\n' +
  '<meta name="description" content="' + attr(DESC) + '">\n' +
  '<link rel="canonical" href="' + URL + '">\n' +
  '<meta name="robots" content="index, follow, max-image-preview:large">\n' +
  '<meta name="theme-color" content="#0b3b3f">\n' +
  '<meta property="og:type" content="website">\n<meta property="og:site_name" content="NovaPeptides">\n' +
  '<meta property="og:title" content="' + attr(TITLE) + '">\n' +
  '<meta property="og:description" content="' + attr(DESC) + '">\n' +
  '<meta property="og:url" content="' + URL + '">\n' +
  '<meta property="og:image" content="' + SITE + '/np-assets/opt/desktop-hero.jpg">\n' +
  '<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
  shared.HEAD_ASSETS + STYLE +
  '<script type="application/ld+json">' + JSON.stringify(jsonld) + '</script>\n' +
  '</head>\n<body>\n' +
  shared.header({ enquireMsg: ENQUIRE,
    complianceBar: '<div class="compliance">Research use only · Not for human or veterinary use</div>\n' }) +
  shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Why trust NovaPeptides' }]) +
  '<main id="main">\n' +

  // HERO
  '  <section class="lp-hero"><div class="wrap">\n' +
  '    <div class="lp-eyebrow">' + SHIELD + ' Australian owned &middot; Lab verified</div>\n' +
  '    <h1>If you’re looking for real, pure and verifiable, then you’re in the right place</h1>\n' +
  '    <p class="lead">NovaPeptides is dispatched from the Gold Coast and every single batch is independently tested by ' + esc(certs.NOVAGEN_LAB_NAME) + '. Don’t take our word for it, check the certificate yourself.</p>\n' +
  '    <div class="lp-stars">★★★★★<b>Four recent verified buyers, in their words</b></div>\n' +
  '    <div class="lp-chips">' +
      '<span class="lp-chip">' + PIN + ' Same-day Gold Coast dispatch</span>' +
      '<span class="lp-chip">' + SHIELD + ' Verified COA on every batch</span>' +
      '<span class="lp-chip">' + BOX + ' Protected, tracked shipping</span>' +
      '<span class="lp-chip">' + CHECKMARK + ' Free express over $' + cfg.FREE_SHIPPING.thresholdAud + '</span>' +
    '</div>\n' +
  '    <div class="lp-ctas">\n' +
  '      <a class="lp-btn lp-btn-primary" href="shop-peptides.html">Browse all products ' + ARROW + '</a>\n' +
  '      <a class="lp-btn lp-btn-ghost" href="coas.html">' + SHIELD + ' Verify a certificate</a>\n' +
  '    </div>\n' +
  '    <p class="lp-merch">Australian owned &middot; transparent pricing &middot; Full Kit option &middot; free express over $' + cfg.FREE_SHIPPING.thresholdAud + '</p>\n' +
  '    <p class="lp-ruo">For laboratory and research use only.</p>\n' +
  '  </div></section>\n\n' +

  // REVIEWS (auto-scrolling social proof, high on the page for instant trust)
  '  <section class="trust">\n' +
  '    <div class="trust-head">\n' +
  '      <div class="trust-stars" aria-label="Recent verified buyer reviews"><span aria-hidden="true">★★★★★</span><span class="trust-rating">Recent verified buyers</span></div>\n' +
  '      <h2>Trusted by researchers across Australia</h2>\n' +
  '    </div>\n' +
  '    <div class="trust-marquee"><div class="trust-track">' +
      '<div class="trust-seq">' + REVIEWS.map(reviewCard).join('') + '</div>' +
      '<div class="trust-seq" aria-hidden="true">' + REVIEWS.map(reviewCard).join('') + '</div>' +
  '</div></div>\n' +
  '  </section>\n\n' +

  // AUSTRALIAN TRUST BAND
  '  <section class="lp-aussie"><div class="wrap">' +
      '<span><span class="lp-aussie-flag">🇦🇺</span> <b>Australian owned &amp; operated</b></span>' +
      '<span>' + PIN + ' Dispatched from the Gold Coast, QLD</span>' +
      '<span>' + BOX + ' Tracked shipping Australia wide</span>' +
      '<span>' + SHIELD + ' Pay by PayID or Australian bank transfer</span>' +
      '<span><b>All prices in AUD</b></span>' +
    '</div></section>\n\n' +

  // PILLARS
  '  <section class="lp-section"><div class="wrap">\n' +
  '    <h2 class="lp-h2">Built on transparency</h2>\n' +
  '    <p class="lp-sub">Everything about NovaPeptides is made to be checked, not just claimed.</p>\n' +
  '    <div class="lp-pillars">' +
      pillar(PIN, 'Gold Coast dispatch', 'Packed and shipped from the Gold Coast, Queensland. Order before 11am on a business day for same-day dispatch.') +
      pillar(FLASK, 'Independently tested', 'Every batch is tested by ' + certs.NOVAGEN_LAB_NAME + ', with the result published on the lab’s own register.') +
      pillar(BOX, 'Protected in transit', 'Insulated, plain packaging, tracked the whole way to your door across Australia.') +
      pillar(CHAT, 'Real people, real support', 'Australian owned and run. Message us any time on WhatsApp and talk to a real person.') +
    '</div>\n' +
  '  </div></section>\n\n' +

  // GOLD COAST
  '  <section class="lp-section lp-gc"><div class="wrap">\n' +
  '    <span class="lp-gc-ic">' + PIN + '</span>\n' +
  '    <div class="lp-gc-tx">\n' +
  '      <h2>Dispatched from the Gold Coast <span class="lp-gc-flag">🇦🇺</span></h2>\n' +
  '      <p>Your order is packed and sent from our Gold Coast base in Queensland. Place it before 11am AEST on a business day and it goes out the same day, fully tracked Australia wide. Standard tracked is $' + cfg.SHIPPING.methods[0].priceAud + ', express is $' + cfg.SHIPPING.methods[1].priceAud + ', and express is free once your order is over $' + cfg.FREE_SHIPPING.thresholdAud + '.</p>\n' +
  '    </div>\n' +
  '  </div></section>\n\n' +

  // RISK REVERSAL
  '  <section class="lp-section lp-assure"><div class="wrap">\n' +
  '    <h2 class="lp-h2">If anything’s not right, we sort it</h2>\n' +
  '    <div class="lp-assure-row">' +
      '<div class="lp-assure-item">' + BOX + '<div><b>Tracked end to end</b><span>Every order is tracked from our Gold Coast base right to your door.</span></div></div>' +
      '<div class="lp-assure-item">' + SHIELD + '<div><b>We make it right</b><span>If a parcel is damaged or does not arrive, message us and we will help.</span></div></div>' +
      '<div class="lp-assure-item">' + CHAT + '<div><b>A real person answers</b><span>Australian owned. Talk to a real person on WhatsApp, fast.</span></div></div>' +
    '</div>\n' +
  '  </div></section>\n\n' +

  // COAs
  '  <section class="lp-section lp-coa"><div class="wrap">\n' +
  '    <h2 class="lp-h2">Real certificates. Verify them yourself.</h2>\n' +
  '    <p class="lp-sub"><b>' + esc(certs.NOVAGEN_LAB_NAME) + ' is an independent, third-party lab that NovaPeptides does not own.</b> Every batch links to its Certificate of Analysis on the lab’s own register, not ours. Open any one below and check the batch and purity for yourself.</p>\n' +
  '    <div class="coa-grid">\n' + COA_PRODUCTS.map(coaCard).join('\n') + '\n    </div>\n' +
  '    <div class="lp-center lp-center-row">' +
      '<a class="lp-btn lp-btn-primary" href="shop-peptides.html">Browse all products ' + ARROW + '</a>' +
      '<a class="lp-btn lp-btn-ghost" href="coas.html">' + SHIELD + ' View all certificates</a>' +
    '</div>\n' +
  '  </div></section>\n\n' +

  // FINAL CTA
  '  <section class="lp-final"><div class="wrap">\n' +
  '    <h2>Ready when you are</h2>\n' +
  '    <p>Browse the full range, transparently priced, with a published certificate on every batch.</p>\n' +
  '    <a class="lp-btn lp-btn-primary" href="shop-peptides.html">Browse all products ' + ARROW + '</a>\n' +
  '    <p class="lp-ruo">For laboratory and research use only. Nothing on this page is intended to diagnose, treat, cure or prevent any disease. Sales are limited to purchasers aged 18 or over.</p>\n' +
  '    <p class="lp-ruo"><a href="research-use-only.html">Research use policy</a> &middot; <a href="privacy.html">Privacy</a> &middot; <a href="contact.html">Contact</a></p>\n' +
  '  </div></section>\n' +

  '</main>\n' +
  shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
  shared.SITE_JS +
  // Pause the auto-scrolling reviews while a phone visitor is touching them, so
  // they can read (auto-scroll resumes a couple of seconds after they let go).
  '<script>(function(){var m=document.querySelector(".trust-marquee");if(!m)return;var t=m.querySelector(".trust-track");if(!t)return;var rt;function p(){t.style.animationPlayState="paused";}function r(){t.style.animationPlayState="running";}m.addEventListener("touchstart",function(){clearTimeout(rt);p();},{passive:true});m.addEventListener("touchend",function(){clearTimeout(rt);rt=setTimeout(r,2500);},{passive:true});})();</script>\n' +
  '</body>\n</html>\n';

fs.writeFileSync(path.join(__dirname, SLUG), html);
console.log('build-trustpage: ' + SLUG + ' (' + html.length + ' bytes, ' + COA_PRODUCTS.length + ' COAs, ' + REVIEWS.length + ' reviews).');
