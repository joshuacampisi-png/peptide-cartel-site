/* =====================================================================
   build-equipment.js: the Peptide Cartel Equipment shop section (equipment.html).
   A clean grid of injecting + reconstitution gear (like Pepology), wired to the
   site cart. Pack-size products render selectable pack chips; single items show
   a price + Add to cart. Images live in np-assets/equip-nobg/<slug>.jpg.
   Run: node build-equipment.js
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');
const cfg = require('./api/commerce/config');
const cat = require('./api/commerce/catalogue');

const SITE = 'https://www.peptidecartel.com.au';
const SLUG = 'equipment.html';
const URL = SITE + '/' + SLUG;
const ENQUIRE = "Hi Peptide Cartel, I'd like some help with equipment.";
const IMGV = shared.COMMERCE_V;
const ARROW = shared.ARROW;
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function attr(s) { return esc(s); }
function price(n) { const v = Number(n); return Number.isInteger(v) ? '$' + v : '$' + v.toFixed(2); }

const CART = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>';
const CHECK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
const PIN = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 12-9 12s-9-5-9-12a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';

function eqCard(p) {
  const multi = p.variants.length > 1;
  const first = p.variants[0];
  const firstId = cat.baseVariantId(p.slug, first.strength);
  const packChips = multi ? (
    '<div class="eq-packs" role="group" aria-label="Pack size">' +
    p.variants.map(function (vr, i) {
      const id = cat.baseVariantId(p.slug, vr.strength);
      return '<button type="button" class="eq-pack' + (i === 0 ? ' active' : '') + '" data-id="' + attr(id) + '" data-price="' + attr(price(vr.price_aud)) + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + esc(vr.strength) + '</button>';
    }).join('') + '</div>'
  ) : '';
  const packTag = (!multi && first.strength) ? ' <span class="eq-tag">' + esc(first.strength) + '</span>' : '';
  return (
    '<article class="eq-card" data-slug="' + attr(p.slug) + '">' +
      '<div class="eq-media"><img src="np-assets/equip-nobg/' + attr(p.img) + '?v=' + IMGV + '" alt="' + attr(p.name) + '" width="760" height="760" loading="lazy"></div>' +
      '<div class="eq-body">' +
        '<span class="eq-cat">Equipment</span>' +
        '<h3 class="eq-name">' + esc(p.name) + packTag + '</h3>' +
        packChips +
        '<div class="eq-stock eq-stock-in">' + CHECK + ' In stock</div>' +
        '<div class="eq-loc">' + PIN + ' Ships from the Gold Coast</div>' +
        '<div class="eq-buy">' +
          '<span class="eq-price" data-eq-price>' + price(first.price_aud) + '</span>' +
          '<button type="button" class="eq-add" data-add-eq data-id="' + attr(firstId) + '">' + CART + ' Add to cart</button>' +
        '</div>' +
      '</div>' +
    '</article>'
  );
}

// The Full Reconstitution Kit, featured FIRST with a Best value badge, an
// anchor price ($115 value, buy for $95) and a "what's included" dropdown.
function eqKitCard() {
  const id = cat.FULLKIT_PRODUCT.slug;
  const p = cat.FULLKIT_PRODUCT.variants[0].price_aud;
  const was = cfg.FULL_KIT.valueAud;
  const items = cfg.KIT_INCLUDES.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('');
  return (
    '<article class="eq-card eq-card-kit" data-slug="' + attr(id) + '">' +
      '<span class="eq-best">Best value</span>' +
      '<div class="eq-media"><img src="np-assets/pep-nobg/' + attr(cat.FULLKIT_PRODUCT.img) + '?v=' + IMGV + '" alt="Full Reconstitution Kit" width="760" height="760" loading="lazy"></div>' +
      '<div class="eq-body">' +
        '<span class="eq-cat">Equipment</span>' +
        '<h3 class="eq-name">Full Reconstitution Kit</h3>' +
        '<details class="eq-kitwhat"><summary>What’s included (' + cfg.KIT_INCLUDES.length + ' items)</summary><ul class="eq-kitlist">' + items + '</ul></details>' +
        '<div class="eq-stock eq-stock-in">' + CHECK + ' In stock</div>' +
        '<div class="eq-loc">' + PIN + ' Ships from the Gold Coast</div>' +
        '<div class="eq-buy">' +
          '<span class="eq-price"><s class="eq-was">' + price(was) + '</s> <span data-eq-price>' + price(p) + '</span></span>' +
          '<button type="button" class="eq-add" data-add-eq data-id="' + attr(id) + '">' + CART + ' Add to cart</button>' +
        '</div>' +
      '</div>' +
    '</article>'
  );
}

// The Pen Refill Kit, placed right after the Full Kit. Carries a note at the top
// (it is for returning full-kit owners refilling) and a "What's in the kit"
// dropdown. Flat $10, no anchor price.
function eqRefillCard() {
  const id = cat.REFILLKIT_PRODUCT.slug;
  const p = cat.REFILLKIT_PRODUCT.variants[0].price_aud;
  const items = cfg.REFILL_INCLUDES.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('');
  return (
    '<article class="eq-card eq-card-kit eq-card-refill" data-slug="' + attr(id) + '">' +
      '<span class="eq-best eq-best-refill">Refill</span>' +
      '<div class="eq-media"><img src="np-assets/pep-nobg/' + attr(cat.REFILLKIT_PRODUCT.img) + '?v=' + IMGV + '" alt="Pen Refill Kit" width="760" height="760" loading="lazy"></div>' +
      '<div class="eq-body">' +
        '<span class="eq-cat">Equipment</span>' +
        '<h3 class="eq-name">Pen Refill Kit</h3>' +
        '<p class="eq-refill-note">' + esc(cfg.REFILL_KIT.note) + '</p>' +
        '<details class="eq-kitwhat"><summary>What’s in the kit (' + cfg.REFILL_INCLUDES.length + ' items)</summary><ul class="eq-kitlist">' + items + '</ul></details>' +
        '<div class="eq-stock eq-stock-in">' + CHECK + ' In stock</div>' +
        '<div class="eq-loc">' + PIN + ' Ships from the Gold Coast</div>' +
        '<div class="eq-buy">' +
          '<span class="eq-price"><span data-eq-price>' + price(p) + '</span></span>' +
          '<button type="button" class="eq-add" data-add-eq data-id="' + attr(id) + '">' + CART + ' Add to cart</button>' +
        '</div>' +
      '</div>' +
    '</article>'
  );
}

const TITLE = 'Equipment | Pens, needles, syringes & prep | Peptide Cartel';
const DESC = 'Everything you need to reconstitute and dose your research peptides: reusable pens, cartridges, syringes, needles, prep pads and cases. Dispatched same day from the Gold Coast. Research use only.';

const STYLE = '<style>\n' +
  '.eq-hero{ background:linear-gradient(180deg,#0f0f0f 0%,#0B0B0B 100%); border-bottom:1px solid rgba(201,162,39,.18); padding:clamp(34px,5vw,60px) 0 clamp(26px,3.5vw,42px); text-align:center; }\n' +
  '.eq-hero .wrap{ max-width:760px; }\n' +
  '.eq-eyebrow{ font-family:var(--label); font-weight:700; font-size:12px; letter-spacing:.1em; text-transform:uppercase; color:#C9A227; margin-bottom:12px; }\n' +
  '.eq-hero h1{ font-family:var(--font-display),"Bebas Neue",sans-serif; font-weight:400; font-size:clamp(42px,7vw,72px); line-height:1; letter-spacing:.012em; color:#F3EEE3; margin:0 0 14px; text-transform:uppercase; }\n' +
  '.eq-hero .lead{ font-size:clamp(15px,2vw,17px); line-height:1.6; color:#C9C3B6; margin:0 auto; max-width:600px; }\n' +
  '.eq-wrap{ max-width:var(--maxw,1100px); margin:0 auto; padding:clamp(30px,4.5vw,52px) var(--gutter,24px); }\n' +
  '.eq-grid{ display:grid; grid-template-columns:repeat(4,1fr); gap:20px; }\n' +
  '.eq-card{ display:flex; flex-direction:column; background:#141414; border:1px solid rgba(201,162,39,.16); border-radius:16px; overflow:hidden; transition:transform .18s ease,border-color .18s,box-shadow .18s; }\n' +
  '.eq-card:hover{ transform:translateY(-3px); border-color:rgba(201,162,39,.42); box-shadow:0 14px 34px rgba(0,0,0,.5); }\n' +
  '.eq-media{ background:#0f0f0f; border-bottom:1px solid rgba(255,255,255,.06); aspect-ratio:1/1; display:flex; align-items:center; justify-content:center; padding:16px; }\n' +
  '.eq-media img{ width:100%; height:100%; object-fit:contain; }\n' +
  '.eq-body{ display:flex; flex-direction:column; gap:10px; padding:16px 16px 18px; flex:1; }\n' +
  '.eq-cat{ align-self:flex-start; font-family:var(--label); font-size:11px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:#E8C66B; background:rgba(201,162,39,.12); border-radius:6px; padding:3px 9px; }\n' +
  '.eq-name{ font-family:"Plus Jakarta Sans",sans-serif; font-weight:700; font-size:16px; line-height:1.25; color:#F3EEE3; margin:0; min-height:40px; }\n' +
  '.eq-tag{ font-family:var(--label); font-size:11px; font-weight:600; color:#E8C66B; background:rgba(201,162,39,.12); border:0; border-radius:999px; padding:3px 9px; white-space:nowrap; }\n' +
  '.eq-packs{ display:flex; flex-wrap:wrap; gap:6px; }\n' +
  '.eq-pack{ font-family:var(--mono); font-size:12px; font-weight:600; color:#F3EEE3; background:#1a1a1a; border:1px solid rgba(201,162,39,.2); border-radius:8px; padding:5px 10px; cursor:pointer; transition:border-color .15s,background .15s,color .15s; }\n' +
  '.eq-pack:hover{ border-color:#C9A227; }\n' +
  '.eq-pack.active{ background:linear-gradient(135deg,#E8C66B,#C9A227); color:#0B0B0B; border-color:#C9A227; }\n' +
  '.eq-stock{ display:inline-flex; align-items:center; gap:5px; font-size:12px; font-weight:600; }\n' +
  '.eq-stock-in{ color:#C9A227; }\n' +
  '.eq-stock svg{ flex:none; }\n' +
  '.eq-loc{ display:inline-flex; align-items:center; gap:6px; font-size:12px; color:#8E887A; }\n' +
  '.eq-loc svg{ color:#C9A227; flex:none; }\n' +
  '.eq-buy{ display:flex; align-items:center; flex-wrap:wrap; gap:10px; margin-top:auto; padding-top:10px; }\n' +
  '.eq-price{ font-family:var(--mono); font-weight:600; font-size:19px; color:#F3EEE3; font-variant-numeric:tabular-nums; }\n' +
  '.eq-add{ flex:1 1 132px; min-width:132px; white-space:nowrap; display:inline-flex; align-items:center; justify-content:center; gap:7px; background:linear-gradient(135deg,#E8C66B,#C9A227); color:#0B0B0B; font-weight:800; font-size:13.5px; border:0; border-radius:11px; padding:13px 14px; cursor:pointer; transition:filter .15s,transform .12s,box-shadow .15s; }\n' +
  '.eq-add:hover{ filter:brightness(1.07); box-shadow:0 8px 22px rgba(201,162,39,.3); }\n' +
  '.eq-add:active{ transform:scale(.98); }\n' +
  '.eq-add.is-added{ filter:none; background:#C9A227 !important; }\n' +
  '.eq-add svg{ flex:none; }\n' +
  '.eq-card-kit{ position:relative; border:1.5px solid rgba(201,162,39,.5); }\n' +
  '.eq-best{ position:absolute; top:10px; left:10px; z-index:2; background:linear-gradient(135deg,#E8C66B,#C9A227); color:#0B0B0B; font-family:var(--label); font-size:10px; font-weight:800; letter-spacing:.06em; text-transform:uppercase; padding:4px 11px; border-radius:999px; }\n' +
  '.eq-card-refill{ border-color:rgba(201,162,39,.5); }\n' +
  '.eq-best-refill{ background:linear-gradient(135deg,#E8C66B,#C9A227); }\n' +
  '.eq-refill-note{ margin:0; font-size:12.5px; line-height:1.5; color:#C9C3B6; background:rgba(201,162,39,.08); border:1px solid rgba(201,162,39,.25); border-radius:10px; padding:10px 12px; }\n' +
  '.eq-was{ color:#8E887A; text-decoration:line-through; font-weight:700; font-size:14px; margin-right:3px; }\n' +
  '.eq-kitwhat{ border:1px solid rgba(255,255,255,.08); border-radius:10px; background:#101010; }\n' +
  '.eq-kitwhat summary{ cursor:pointer; list-style:none; padding:11px 12px; font-size:12.5px; font-weight:700; color:#F3EEE3; display:flex; align-items:center; justify-content:space-between; }\n' +
  '.eq-kitwhat summary::-webkit-details-marker{ display:none; }\n' +
  '.eq-kitwhat summary::after{ content:"\\203a"; font-size:17px; line-height:1; color:#C9A227; transform:rotate(90deg); transition:transform .2s; }\n' +
  '.eq-kitwhat[open] summary::after{ transform:rotate(-90deg); }\n' +
  '.eq-kitlist{ margin:0; padding:0 14px 12px 30px; }\n' +
  '.eq-kitlist li{ font-size:12.5px; line-height:1.6; color:#C9C3B6; }\n' +
  '.eq-foot{ text-align:center; margin-top:clamp(28px,4vw,44px); }\n' +
  '.eq-foot a{ display:inline-flex; align-items:center; gap:8px; font-weight:700; font-size:15px; color:#E8C66B; background:transparent; border:1.5px solid rgba(201,162,39,.4); border-radius:12px; padding:14px 26px; text-decoration:none; transition:background .15s,border-color .15s; }\n' +
  '.eq-foot a:hover{ border-color:#C9A227; background:rgba(201,162,39,.08); }\n' +
  '.eq-ruo{ text-align:center; font-family:var(--label); font-size:11.5px; letter-spacing:.02em; color:#8E887A; margin:24px 0 0; }\n' +
  '@media (max-width:1000px){ .eq-grid{ grid-template-columns:repeat(3,1fr); } }\n' +
  '@media (max-width:760px){ .eq-grid{ grid-template-columns:repeat(2,1fr); gap:16px; } }\n' +
  '@media (max-width:560px){ .eq-grid{ grid-template-columns:repeat(2,1fr); gap:12px; } .eq-card-kit{ grid-column:1 / -1; } .eq-media{ padding:12px; } .eq-body{ padding:13px 13px 14px; gap:9px; } .eq-cat{ font-size:10px; padding:3px 8px; } .eq-name{ min-height:0; font-size:14.5px; line-height:1.25; } .eq-pack{ font-size:11px; padding:4px 8px; } .eq-buy{ flex-direction:column; align-items:stretch; gap:9px; } .eq-price{ font-size:18px; } .eq-add{ flex:none; width:100%; min-width:0; padding:12px 10px; font-size:13.5px; } .eq-card-kit .eq-buy{ flex-direction:row; align-items:center; flex-wrap:wrap; } .eq-card-kit .eq-add{ flex:1 1 132px; width:auto; min-width:132px; } }\n' +
  '</style>\n';

const jsonld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
  { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE + '/' },
  { '@type': 'ListItem', 'position': 2, 'name': 'Equipment', 'item': URL } ] };

const html =
  '<!doctype html>\n<html lang="en-AU">\n<head>\n' +
  '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
  '<title>' + esc(TITLE) + '</title>\n' +
  '<meta name="description" content="' + attr(DESC) + '">\n' +
  '<link rel="canonical" href="' + URL + '">\n' +
  '<meta name="robots" content="index, follow, max-image-preview:large">\n' +
  '<meta name="theme-color" content="#0B0B0B">\n' +
  '<meta property="og:type" content="website">\n<meta property="og:site_name" content="Peptide Cartel">\n' +
  '<meta property="og:title" content="' + attr(TITLE) + '">\n' +
  '<meta property="og:description" content="' + attr(DESC) + '">\n' +
  '<meta property="og:url" content="' + URL + '">\n' +
  '<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
  shared.HEAD_ASSETS + STYLE +
  '<script type="application/ld+json">' + JSON.stringify(jsonld) + '</script>\n' +
  '</head>\n<body>\n' +
  shared.header({ enquireMsg: ENQUIRE }) +
  shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Equipment' }]) +
  '<main id="main">\n' +
  '  <section class="eq-hero"><div class="wrap">\n' +
  '    <div class="eq-eyebrow">Injecting &amp; reconstitution gear</div>\n' +
  '    <h1>Equipment</h1>\n' +
  '    <p class="lead">Everything you need to reconstitute and dose, dispatched same day from the Gold Coast. Add equipment to any peptide order.</p>\n' +
  '  </div></section>\n\n' +
  '  <section class="eq-wrap">\n' +
  '    <div class="eq-grid">\n' + [eqRefillCard()].concat(cat.EQUIPMENT.map(eqCard)).join('\n') + '\n    </div>\n' +
  '    <div class="eq-foot"><a href="shop-peptides.html">' + ARROW + ' Back to all peptides</a></div>\n' +
  '    <p class="eq-ruo">For laboratory and research use only.</p>\n' +
  '  </section>\n' +
  '</main>\n' +
  shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
  shared.SITE_JS +
  '</body>\n</html>\n';

fs.writeFileSync(path.join(__dirname, SLUG), html);
console.log('build-equipment: ' + SLUG + ' (' + html.length + ' bytes, ' + cat.EQUIPMENT.length + ' items).');
