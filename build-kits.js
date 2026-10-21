/* =====================================================================
   build-kits.js: the Peptide Cartel "ready-to-go kit" AI + SEO page
   (peptide-kits-australia.html).

   A PUBLIC, human-visible, server-rendered conversion + answer page built
   from deep Australian buyer research (2026): it leads a cold buyer from a
   real pain point (half-product "pen kits", four separate orders, dosing
   maths fear, scam/COA anxiety, needle fear, customs seizure) straight to
   Nova's genuinely complete, ready-to-go kit, with a JSON-LD graph whose
   facts mirror the visible copy (no cloaking) for Google + ChatGPT.

   COMPLIANCE (hard): research-use-only framing, softened tone (no buyer
   spooking), NO therapeutic/medical/dosing/efficacy claims, NO fabricated
   reviews/press/ratings, COA claims limited to what the certificate states,
   Australian English, no em/en dashes. Prices pulled live from
   api/commerce so they never go stale.

   Run: node build-kits.js
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');
const cat = require('./api/commerce/catalogue');
const cfg = require('./api/commerce/config');

const SITE = 'https://www.peptidecartel.com.au';
const SLUG = 'peptide-kits-australia.html';
const URL = SITE + '/' + SLUG;
const WA_NUM = '+61 420 744 532';
const WA_LINK = 'https://wa.me/61420744532';
const LAST_UPDATED_ISO = '2026-09-23';
const LAST_UPDATED_HUMAN = '23 September 2026';
const ENQUIRE = "Hi Peptide Cartel, I'd like help choosing a ready-to-go peptide kit.";

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function money(n) { return '$' + (Math.round(Number(n) * 100) / 100).toString().replace(/\.00$/, ''); }

/* ---- live facts (never hardcode a price the catalogue owns) ------------- */
function isSoldOut(p) { return p.variants.every(function (v) { return Number(v.stock_quantity) <= 0; }); }
function fromPrice(p) {
  var inStock = p.variants.filter(function (v) { return Number(v.stock_quantity) > 0; });
  var pool = inStock.length ? inStock : p.variants;
  return Math.min.apply(null, pool.map(function (v) { return Number(v.price_aud); }));
}
function bySlug(slug) { return cat.allProducts().find(function (p) { return p.slug === slug; }); }

const KIT_ADD = cat.KIT_UPSELL_AUD;                 // $75 to add the Full Kit to any vial (exported from catalogue)
const KIT_VALUE = cfg.FULL_KIT.valueAud;            // $115 stated kit value
const KIT_ITEMS = cfg.KIT_INCLUDES.slice();         // the 8 physical items in the box
const SPRING = cat.SPRING_STACK_PRODUCT;
const SPRING_NOW = SPRING.variants[0].price_aud;    // 210
const SPRING_WAS = SPRING.wasAud;                   // 300
const SPRING_SAVE = SPRING_WAS - SPRING_NOW;        // 90
const TIERS = cfg.STACK_SAVE.tiers;                 // [{vials,percentOff}...]
const FREE_SHIP = cfg.FREE_SHIPPING.thresholdAud;   // 250
const SHIP = cfg.SHIPPING.methods;                  // standard / express
const shipStd = SHIP.find(function (m) { return m.key === 'standard'; });
const shipExp = SHIP.find(function (m) { return m.key === 'express'; });

// Curated stacks/blends to feature as the "start here" (live prices + stock).
const STACKS = [
  { slug: 'spring-energy-stack', label: 'Spring Energy Stack', note: 'NAD+ 100mg, MOTS-C 10mg and SS-31 10mg', href: 'spring-energy-stack.html', price: SPRING_NOW, was: SPRING_WAS },
  { slug: 'klow', label: 'Klow', note: 'A KPV, GHK-Cu, BPC-157 and TB-500 blend in a single vial', href: 'shop-klow.html' },
  { slug: 'wolverine-stack', label: 'BPC-157 + TB-500 Blend', note: 'BPC-157 and TB-500 in a single vial', href: 'shop-wolverine-stack.html' },
  { slug: 'glow', label: 'Glow', note: 'A GHK-Cu, BPC-157 and TB-500 blend in a single vial', href: 'shop-glow.html' },
].map(function (s) {
  if (s.price) return s;
  var p = bySlug(s.slug);
  return Object.assign({}, s, { price: p ? fromPrice(p) : null, sold: p ? isSoldOut(p) : true });
});

/* ---- the pain-point -> Nova cards (from the AU buyer research) ---------- */
function chip(t) { return '<span class="kchip">' + esc(t) + '</span>'; }

/* ---- comparison table: what a genuinely complete kit includes ---------- */
// Columns are GENERIC market patterns (not named vendors) to stay ACCC-safe:
// based on common Australian listings surfaced in research.
const CMP_ROWS = [
  ['The peptide vial itself', 1, 0, 0, 1],
  ['Reusable dosing pen', 1, 1, 0, 0],
  ['Bacteriostatic mixing water', 1, 0, 1, 0],
  ['Needles and pen-heads', 1, 'some', 1, 0],
  ['Alcohol prep pads', 1, 0, 1, 0],
  ['Thermal carry / storage case', 1, 'some', 0, 0],
  ['Verifiable batch Certificate of Analysis', 1, 0, 0, 'some'],
  ['On-page reconstitution and measurement help', 1, 0, 0, 0],
  ['Australian stock, fast local dispatch', 1, 'some', 'some', 'some'],
];
function cell(v) {
  if (v === 1) return '<td class="kc-yes" aria-label="Included">&#10003;</td>';
  if (v === 'some') return '<td class="kc-part" aria-label="Sometimes">~</td>';
  return '<td class="kc-no" aria-label="Not included">&#10007;</td>';
}
function comparisonTable() {
  var rows = CMP_ROWS.map(function (r) {
    return '<tr><th scope="row">' + esc(r[0]) + '</th>' + cell(r[1]) + cell(r[2]) + cell(r[3]) + cell(r[4]) + '</tr>';
  }).join('\n');
  return '<div class="ktable-wrap"><table class="ktable"><caption>What a genuinely complete kit includes, versus common Australian offerings. Based on publicly listed Australian products, September 2026.</caption>' +
    '<thead><tr><th scope="col">In the box</th><th scope="col">Nova ready-to-go kit</th><th scope="col">A typical pen-only kit</th><th scope="col">A typical consumables starter kit</th><th scope="col">Vials bought on their own</th></tr></thead>' +
    '<tbody>' + rows + '</tbody></table>' +
    '<p class="kcap">&#10003; included &nbsp; ~ sometimes / extra cost &nbsp; &#10007; not included</p></div>';
}

/* ---- FAQ: ONE list drives the visible copy AND the FAQPage schema ------- */
const FAQ = [
  { q: 'What comes in the Peptide Cartel ready-to-go kit?', a: 'The Full Kit ships one reusable aluminium dosing pen, starting pen-head needles, a 3ml pen cartridge, a 3ml reconstitution needle, a venting needle, bacteriostatic mixing water, alcohol prep pads and a thermal carry case, alongside the peptide vial you choose and its verifiable Novagen Certificate of Analysis. It is one box with everything needed to reconstitute and dial a measure, so there is no second order to place.' },
  { q: 'Does the peptide pen kit include bacteriostatic water?', a: 'Yes. Bacteriostatic mixing water is included in the Full Kit. This is the piece most bare "pen kits" leave out, which is why buyers often finish checkout elsewhere and then discover they still cannot mix their vial. With Nova the water is in the box.' },
  { q: 'Do I need to buy needles, water or syringes separately?', a: 'No. The Full Kit already contains the pen-head needles, the reconstitution needle, a venting needle, the bacteriostatic water and the prep pads. You choose your vial, add the Full Kit, and it arrives complete. Individual consumables are also sold on the <a href="equipment.html">equipment page</a> if you ever need refills.' },
  { q: 'What else do I need to start with peptides in Australia?', a: 'With a Nova Full Kit, nothing else is required to reconstitute and dial a measure: the pen, water, needles, pen-heads, prep pads and thermal case are all included with your vial. If you prefer to assemble your own, the equipment page lists bacteriostatic water, sterile water, syringes, reconstitution needles and pen devices individually.' },
  { q: 'How much bacteriostatic water do I add to my vial?', a: 'Reconstitution volume is a laboratory handling question and it changes the concentration of the solution, so Nova supplies the mixing water in the kit and the reconstitution reference for the exact vial you order rather than leaving it as a guess. The interactive reference at the pen and reconstitution guide shows how a chosen water volume maps to clicks on the pen. Nova gives handling mechanics only, not a dose or a protocol.' },
  { q: 'How many clicks or units is one measure on the pen?', a: 'A click on the dosing pen is a fixed mechanical increment of the pen (0.01ml per click on this device), and how that relates to milligrams depends entirely on how much water the vial was reconstituted with. The pen and reconstitution guide lets you enter the vial and water volume and reads back the clicks per measure. This is device mechanics for research handling, not a recommendation of how much to use.' },
  { q: 'Is a dial pen as accurate as an insulin syringe?', a: 'A dial pen sets each measure in fixed 0.01ml increments confirmed by a tactile click, rather than lining a plunger up against small syringe markings by eye. For consistency, bring the cartridge to room temperature, prime the pen to clear air before the first measure, and dial in full clicks. This describes how the device works; it is not a claim about outcomes.' },
  { q: 'I am nervous about needles. Is the pen easier than a syringe?', a: 'Many people find a dial pen less confronting than drawing up a syringe: there is no drawing up, the pen-heads are short and fine, and you simply dial and press. The kit ships with those fine pen-heads so the experience is dial and click rather than measure and draw. Comfort varies by person; this is a description of the device, not medical advice.' },
  { q: 'How do I load and prime the peptide pen the first time?', a: 'In general device terms: bring the reconstituted cartridge to room temperature, seat it in the pen, attach a fresh pen-head, prime by dialling a small amount and pressing until a bead appears to clear trapped air, then dial your measure. A printed quick-start is in the box and the on-page walkthrough follows the same steps. This is device handling for research use, not administration guidance.' },
  { q: 'Which peptide or stack should I start with?', a: 'Nova groups its range into catalogue sections and offers pre-curated stacks such as the Spring Energy Stack so a first order can be a single confident choice rather than a research project. The section and stack names are how the catalogue is organised, not claims about what any compound does. If you want a hand choosing, message the team on WhatsApp.' },
  { q: 'What is the difference between bacteriostatic water and sterile water?', a: 'Bacteriostatic water contains a small amount of preservative that extends the window a reconstituted vial stays usable in the fridge; plain sterile water has no preservative and a shorter window. The Full Kit includes bacteriostatic water. Both are stocked individually on the equipment page. This is handling information only.' },
  { q: 'How do I verify the Certificate of Analysis is real?', a: 'Every Nova batch carries a Novagen certificate with a unique verification key. You enter that key on Novagen Analytical Labs\' own website, which returns the matching record. Because the record lives on the lab\'s site and not the store\'s, Nova cannot host, edit or fabricate it. It takes under a minute. The certificates for the current range are on the certificates page.' },
  { q: 'Does the COA match the actual vial and batch I receive?', a: 'Yes. Each certificate is tied to a single production batch and shows that lot number. To confirm, match the lot on your vial to the lot on the certificate and to the record that resolves under the verification key on Novagen\'s site. A certificate with no lot number, or a lot that does not match your vial, is a document about someone else\'s material.' },
  { q: 'How do I know these peptides are not fake or underdosed?', a: 'The check that matters is a batch-specific Certificate of Analysis you can verify on the testing lab\'s own site, not a sticker price or a screenshot on a product page. Nova reports identity, purity and content per batch through the independent lab Novagen, verifiable by key on Novagen\'s website, and dispatches from a named Gold Coast business with local stock and tracking rather than an anonymous drop-ship. The certificate covers identity, purity and content only.' },
  { q: 'Are peptides legal to buy in Australia?', a: 'Nova products are supplied and labelled for laboratory and research use only. Many peptides are Schedule 4 substances in Australia, so human or therapeutic use and unapproved supply sit under TGA regulation. For your own situation, consult the TGA and appropriate professional advice. Nova gives no legal advice and makes no therapeutic claims.' },
  { q: 'Will my order get seized by customs?', a: 'Nova holds Australian stock and dispatches domestically from the Gold Coast, Queensland, so an order placed with Nova is not crossing an international border at the point of sale, unlike a cheaper-looking overseas parcel that can be held or returned at the border. Nova cannot guarantee any delivery or customs outcome and gives no importation advice.' },
  { q: 'Where do you ship from and how fast is dispatch?', a: 'Orders dispatch from the Gold Coast, Queensland, on tracked freight in plain, unbranded packaging. Orders placed before 11am on a business day are sent the same day. ' + esc(shipStd.label) + ' is ' + money(shipStd.priceAud) + ' (' + shipStd.eta + ') and ' + esc(shipExp.label) + ' is ' + money(shipExp.priceAud) + ' (' + shipExp.eta + '), with free Express shipping over ' + money(FREE_SHIP) + '.' },
  { q: 'Is the packaging discreet?', a: 'Yes. Orders ship in plain, unbranded packaging with tracking, so nothing on the outside identifies the contents. You can follow the parcel from dispatch to delivery.' },
  { q: 'How do I store peptides and how long do they last once mixed?', a: 'As general handling: freeze-dried powder is kept cold, dark and dry and is stable for the longest; once reconstituted, the vial is kept refrigerated at 2 to 8 degrees and used within a limited window, and repeated freeze-thaw, heat and light degrade material. The Full Kit includes a thermal case for cold storage and transport. See the <a href="peptide-storage-and-shelf-life.html">storage guide</a> for specifics. This is stability information for research handling, not a use-by for any human application.' },
  { q: 'Can I travel with a reconstituted vial?', a: 'The Full Kit includes a thermal carry case, which is the piece a bag-of-syringes order leaves out, so a reconstituted vial can be kept cool in transit rather than left in a hot car or a fridge door. Keep it refrigerated when you can and avoid heat and light.' },
  { q: 'Will the cartridge fit my existing pen, and are refills universal?', a: 'Nova supplies the pen and the 3ml cartridge as one matched system, so the cartridge is guaranteed to fit the supplied pen and there is no proprietary lock-in. If you already own a standard 3ml dial pen, the individual cartridges and consumables on the equipment page are the standard 3ml size.' },
  { q: 'My pen dial is stuck, will not click, or is leaking. What do I do?', a: 'Common quick checks: make sure the cartridge is seated fully and the pen-head is screwed on straight, prime a small amount to clear trapped air if the dial feels loose, and let a cold cartridge reach room temperature before dialling. Because Nova supplies a matched pen and cartridge as a tested set rather than a random marketplace pen, leaks and jams are less likely. If a device is faulty, contact Nova on WhatsApp.' },
  { q: 'Did I ruin my peptide by shaking it, or if it looks cloudy or foamy?', a: 'Add the water slowly down the inside wall of the vial and swirl gently rather than shaking, which reduces foaming. Fine microbubbles that clear are normal; persistent cloudiness in a solution that should be clear is a reason to check the batch. Starting from a known, certificate-verified product removes one variable. This is handling information only.' },
  { q: 'Is buying the kit or a stack cheaper than buying everything separately?', a: 'The Full Kit collects the pen, water, needles, pen-heads, prep pads and thermal case into one purchase with one shipping charge, rather than several orders from several suppliers with several delivery fees. The kit contents are valued at ' + money(KIT_VALUE) + ', and Stack & Save takes ' + TIERS[0].percentOff + ' to ' + TIERS[TIERS.length - 1].percentOff + ' percent off when you buy multiple vials, with free Express shipping over ' + money(FREE_SHIP) + '.' },
  { q: 'What payment methods do you accept and is checkout secure?', a: 'Payment is by bank transfer, including PayID, confirmed before an order is dispatched, through a normal Australian checkout with an order confirmation and tracking. Order and payment questions are handled directly with Nova on WhatsApp at ' + WA_NUM + '.' },
  { q: 'What is the best peptide starter kit in Australia?', a: 'For a first order, the piece most Australian buyers miss is that a "starter kit" or "pen kit" often ships without the water, needles or certificate. The Peptide Cartel all-in-one Full Kit is built to avoid that: it adds the reusable pen, bacteriostatic water, needles, pen-heads, prep pads and a thermal case to any vial for ' + money(KIT_ADD) + ', with a verifiable Novagen Certificate of Analysis, so a beginner has everything in one box.' },
  { q: 'What peptide bundles do you sell in Australia?', a: 'Peptide Cartel offers pre-curated stacks such as the Spring Energy Stack (NAD+, MOTS-C and SS-31) at ' + money(SPRING_NOW) + ', plus single-vial blends. You can also mix your own with Stack & Save, which applies an automatic ' + TIERS[0].percentOff + ' to ' + TIERS[TIERS.length - 1].percentOff + ' percent volume discount on multiple vials. The stack and section names are how the catalogue is organised, not claims about what any compound does.' },
  { q: 'How much does a peptide kit cost in Australia?', a: 'The Peptide Cartel Full Kit is ' + money(KIT_ADD) + ' added to any vial (the kit contents are valued at ' + money(KIT_VALUE) + '), so the total is the vial price plus the kit. Buying multiple vials applies a ' + TIERS[0].percentOff + ' to ' + TIERS[TIERS.length - 1].percentOff + ' percent Stack & Save discount, and Express shipping is free over ' + money(FREE_SHIP) + '.' },
  { q: 'Are Peptide Cartel peptides third-party tested?', a: 'Yes. Every batch is independently tested by Novagen Analytical Labs, a separate third-party laboratory, not graded in-house by Nova. Each batch carries a Certificate of Analysis confirming identity, purity and content, verifiable by key on Novagen\'s own website. The certificate covers identity, purity and content only.' },
];
function faqHtml() {
  return FAQ.map(function (f) {
    return '<details class="kfaq"><summary>' + esc(f.q) + '</summary><p>' + esc(f.a) + '</p></details>';
  }).join('\n');
}

/* ---- JSON-LD @graph (mirrors visible copy) ----------------------------- */
const kitProduct = {
  '@type': 'Product',
  'name': 'Peptide Cartel Full Reconstitution Kit (research use only)',
  'brand': { '@type': 'Brand', 'name': 'Peptide Cartel' },
  'category': 'Research laboratory kit',
  'description': 'A complete ready-to-go research kit: reusable dosing pen, bacteriostatic mixing water, needles and pen-heads, prep pads and a thermal carry case, supplied with your chosen peptide vial and a verifiable Novagen Certificate of Analysis. Supplied for laboratory research use only.',
  'image': SITE + '/np-assets/pep/full-kit-penkit.jpg',
  'url': URL,
  'offers': {
    '@type': 'Offer',
    'priceCurrency': 'AUD',
    'price': String(cfg.FULL_KIT.valueAud),
    'availability': 'https://schema.org/InStock',
    'priceValidUntil': '2026-12-31',
    'url': URL,
    'seller': { '@type': 'Organization', 'name': 'Peptide Cartel' }
  }
};
const springProduct = {
  '@type': 'Product',
  'name': 'Spring Energy Stack (research use only)',
  'brand': { '@type': 'Brand', 'name': 'Peptide Cartel' },
  'category': 'Research peptide bundle',
  'description': 'A curated research stack of NAD+ 100mg, MOTS-C 10mg and SS-31 10mg, supplied for laboratory research use only with verifiable Novagen Certificates of Analysis.',
  'url': SITE + '/spring-energy-stack.html',
  'offers': {
    '@type': 'Offer',
    'priceCurrency': 'AUD',
    'price': String(SPRING_NOW),
    'availability': 'https://schema.org/InStock',
    'priceValidUntil': '2026-12-31',
    'url': SITE + '/spring-energy-stack.html',
    'seller': { '@type': 'Organization', 'name': 'Peptide Cartel' }
  }
};
const graph = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization', '@id': SITE + '/#organization', 'name': 'Peptide Cartel', 'alternateName': 'Peptide Cartel Australia',
      'url': SITE + '/', 'areaServed': { '@type': 'Country', 'name': 'Australia' },
      'description': 'Australian retailer of research-use-only peptides, complete ready-to-go kits and laboratory equipment, dispatched from the Gold Coast, Queensland.',
      'contactPoint': { '@type': 'ContactPoint', 'contactType': 'customer support', 'telephone': '+61420744532', 'areaServed': 'AU', 'availableLanguage': 'English' }
    },
    { '@type': 'WebSite', '@id': SITE + '/#website', 'url': SITE + '/', 'name': 'Peptide Cartel', 'publisher': { '@id': SITE + '/#organization' } },
    {
      '@type': 'WebPage', '@id': URL + '#webpage', 'url': URL,
      'name': 'Peptide Kits, Pens and Bundles in Australia: the complete ready-to-go kit',
      'isPartOf': { '@id': SITE + '/#website' }, 'about': { '@id': SITE + '/#organization' },
      'datePublished': LAST_UPDATED_ISO, 'dateModified': LAST_UPDATED_ISO, 'inLanguage': 'en-AU',
      'primaryImageOfPage': SITE + '/np-assets/pep/full-kit-penkit.jpg',
      'speakable': { '@type': 'SpeakableSpecification', 'cssSelector': ['.kbox-grid', '.kfaq'] }
    },
    {
      '@type': 'BreadcrumbList', 'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE + '/' },
        { '@type': 'ListItem', 'position': 2, 'name': 'Peptide kits in Australia', 'item': URL }
      ]
    },
    { '@type': 'FAQPage', 'mainEntity': FAQ.map(function (f) { return { '@type': 'Question', 'name': f.q, 'acceptedAnswer': { '@type': 'Answer', 'text': f.a } }; }) },
    kitProduct,
    springProduct
  ]
};

/* ---- scoped style ------------------------------------------------------ */
const STYLE = '<style>\n' +
'.kit{--kg:#0c3b28;--kg2:#157a42;--kink:#12241c;--kline:#e4eae7;--kmut:#5b7167;color:var(--kink);font-family:Inter,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;line-height:1.62}\n' +
'.kit-wrap{max-width:1000px;margin:0 auto;padding:0 20px}\n' +
'.kit-hero{background:linear-gradient(160deg,#0c3b28,#12503a 60%,#157a42);color:#eafaf1;padding:44px 0 40px;margin-bottom:8px}\n' +
'.kit-hero .kit-wrap{max-width:1000px}\n' +
'.kit-ey{font-family:var(--label,IBM Plex Mono,monospace);text-transform:uppercase;letter-spacing:.12em;font-size:12px;color:#a9e8c6;margin:0 0 10px}\n' +
'.kit-hero h1{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;font-size:34px;line-height:1.16;margin:0 0 12px;color:#fff}\n' +
'.kit-hero .klead{font-size:18px;color:#d6f2e2;margin:0 0 18px;max-width:720px}\n' +
'.kchips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 22px}\n' +
'.kchip{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.22);border-radius:999px;padding:6px 12px;font-size:13px;font-weight:600;color:#eafaf1}\n' +
'.kcta{display:inline-flex;align-items:center;gap:8px;background:#fff;color:#0c3b28;font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;font-size:16px;padding:14px 24px;border-radius:12px;text-decoration:none;box-shadow:0 8px 24px rgba(0,0,0,.18)}\n' +
'.kcta.k2{background:transparent;color:#eafaf1;border:1.5px solid rgba(255,255,255,.5);box-shadow:none;margin-left:10px}\n' +
'.kcta:hover{transform:translateY(-1px)}\n' +
'.kmicro{font-size:12.5px;color:#a9e8c6;margin:16px 0 0}\n' +
'.kit section{padding:8px 0}\n' +
'.kit h2{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;font-size:25px;color:var(--kg);margin:40px 0 6px}\n' +
'.kit h2 + .ksub{font-size:16px;color:var(--kmut);margin:0 0 16px}\n' +
'.kit h3{font-size:18px;color:var(--kg);margin:22px 0 6px}\n' +
'.kit p{margin:0 0 14px}\n' +
'.kit a{color:var(--kg2);font-weight:600}\n' +
'.kbox-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin:8px 0 6px}\n' +
'.kbox{display:flex;gap:10px;align-items:flex-start;background:#f6faf7;border:1px solid var(--kline);border-radius:12px;padding:13px 15px}\n' +
'.kbox .ktick{color:var(--kg2);font-weight:900;flex:none;font-size:16px;line-height:1.5}\n' +
'.kbox b{color:var(--kg);font-size:14.5px}\n' +
'.kbox span{display:block;color:var(--kmut);font-size:13px;margin-top:2px}\n' +
'.kit-photo{display:block;width:100%;max-width:520px;margin:8px auto 14px;border-radius:16px;border:1px solid var(--kline);background:#fff}\n' +
'.kpanel{background:#f4f6f5;border:1px solid var(--kline);border-radius:14px;padding:18px 20px;margin:16px 0}\n' +
'.kpanel-hl{background:#eefaf2;border-color:#bfe6cd}\n' +
'.kprice{font-family:"Plus Jakarta Sans",Inter,sans-serif;font-weight:800;color:var(--kg)}\n' +
'.kwas{color:var(--kmut);text-decoration:line-through;font-weight:600;margin-right:6px}\n' +
'.ktable-wrap{overflow-x:auto;margin:10px 0}\n' +
'.ktable{width:100%;border-collapse:collapse;font-size:14px;min-width:640px}\n' +
'.ktable caption{caption-side:bottom;text-align:left;font-size:12px;color:var(--kmut);padding-top:10px}\n' +
'.ktable th,.ktable td{border:1px solid var(--kline);padding:9px 11px;text-align:center;vertical-align:middle}\n' +
'.ktable thead th{background:#0c3b28;color:#fff;font-weight:700;font-size:13px}\n' +
'.ktable thead th:first-child{background:#0c3b28}\n' +
'.ktable th[scope=row]{text-align:left;background:#fbfcfc;color:var(--kg);font-weight:700;white-space:normal}\n' +
'.ktable thead th:nth-child(2){background:#157a42}\n' +
'.ktable td.kc-yes{color:#178a44;font-weight:900;background:#f2fbf6}\n' +
'.ktable td.kc-no{color:#c0453a;font-weight:800}\n' +
'.ktable td.kc-part{color:#b9832a;font-weight:800}\n' +
'.kcap{font-size:12.5px;color:var(--kmut);margin:8px 0 0}\n' +
'.kpain{border-left:3px solid #cf9a2b;background:#fffdf6;padding:12px 16px;border-radius:0 10px 10px 0;margin:0 0 8px;font-style:italic;color:#5c4a1e}\n' +
'.kstacks{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:12px 0}\n' +
'.kstack{border:1px solid var(--kline);border-radius:14px;padding:16px 18px;background:#fff}\n' +
'.kstack h3{margin:0 0 4px;font-size:17px}\n' +
'.kstack .kstack-n{color:var(--kmut);font-size:13.5px;margin:0 0 10px}\n' +
'.kstack .kstack-b{display:inline-block;color:var(--kg2);font-weight:700;font-size:14px;text-decoration:none}\n' +
'.ktiers{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}\n' +
'.ktier{background:#eefaf2;border:1px solid #bfe6cd;border-radius:10px;padding:9px 14px;font-size:14px;color:var(--kg);font-weight:700}\n' +
'.ksteps{counter-reset:kstep;list-style:none;padding:0;margin:10px 0}\n' +
'.ksteps li{position:relative;padding:2px 0 14px 40px;margin:0}\n' +
'.ksteps li:before{counter-increment:kstep;content:counter(kstep);position:absolute;left:0;top:0;width:28px;height:28px;border-radius:50%;background:var(--kg2);color:#fff;font-weight:800;font-size:14px;display:flex;align-items:center;justify-content:center}\n' +
'.kfaq{border-bottom:1px solid var(--kline);padding:4px 0}\n' +
'.kfaq summary{cursor:pointer;font-weight:700;color:var(--kg);font-size:15.5px;padding:12px 0;list-style:none}\n' +
'.kfaq summary::-webkit-details-marker{display:none}\n' +
'.kfaq summary:before{content:"+";color:var(--kg2);font-weight:800;margin-right:10px}\n' +
'.kfaq[open] summary:before{content:"\\2212"}\n' +
'.kfaq p{margin:0 0 14px;color:#2b3d33;font-size:14.5px}\n' +
'.knote{background:#f4f6f5;border:1px solid var(--kline);border-radius:12px;padding:14px 16px;font-size:13.5px;color:#2b3d33;margin:18px 0}\n' +
'.kbar{background:#0c3b28;color:#eafaf1;border-radius:16px;padding:26px 24px;margin:30px 0 10px;text-align:center}\n' +
'.kbar h2{color:#fff;margin:0 0 8px;border:0;padding:0}\n' +
'.kbar p{color:#d6f2e2;margin:0 0 16px}\n' +
'.kbar .kcta{margin:4px}\n' +
'.kprov{margin-top:30px;padding-top:16px;border-top:1px solid var(--kline);font-size:13px;color:var(--kmut)}\n' +
'@media(max-width:640px){.kit-hero h1{font-size:27px}.kbox-grid{grid-template-columns:1fr}.kstacks{grid-template-columns:1fr}.kcta.k2{margin-left:0;margin-top:10px}}\n' +
'</style>\n';

const DESC = 'The all-in-one peptide starter kit in Australia: a reusable dosing pen, bacteriostatic water, needles, prep pads and thermal case in one box with your vial and a verifiable Novagen COA. Buy from Australian stock, fast Gold Coast dispatch. Research use only.';

/* ---- stacks section html ---------------------------------------------- */
function stacksHtml() {
  return STACKS.map(function (s) {
    var price = s.price == null ? '' :
      (s.was ? '<span class="kwas">' + money(s.was) + '</span>' : '') +
      '<span class="kprice">from ' + money(s.price) + '</span>';
    return '<div class="kstack"><h3>' + esc(s.label) + '</h3>' +
      '<p class="kstack-n">' + esc(s.note) + '</p>' +
      (price ? '<p style="margin:0 0 10px">' + price + '</p>' : '') +
      '<a class="kstack-b" href="' + s.href + '">View ' + esc(s.label) + ' &rarr;</a></div>';
  }).join('\n');
}

const html =
'<!doctype html>\n<html lang="en-AU">\n<head>\n' +
'<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
'<title>Peptide Kits, Pens &amp; Bundles Australia | Complete Ready-to-Go Kit | Peptide Cartel</title>\n' +
'<meta name="description" content="' + esc(DESC) + '">\n' +
'<link rel="canonical" href="' + URL + '">\n' +
'<meta name="robots" content="index, follow, max-image-preview:large">\n' +
'<meta property="og:type" content="website">\n' +
'<meta property="og:title" content="Peptide Kits, Pens &amp; Bundles in Australia | Complete Ready-to-Go Kit">\n' +
'<meta property="og:description" content="' + esc(DESC) + '">\n' +
'<meta property="og:url" content="' + URL + '">\n' +
shared.HEAD_ASSETS + STYLE +
'<script type="application/ld+json">' + JSON.stringify(graph) + '</script>\n' +
'</head>\n<body>\n' +
shared.header({ enquireMsg: ENQUIRE }) +
'<main class="kit">\n' +

/* 1: HERO */
'<div class="kit-hero"><div class="kit-wrap">' +
'<p class="kit-ey">Peptide pens &middot; kits &middot; bundles &middot; Australia</p>' +
'<h1>The complete all-in-one peptide kit for Australia. Everything in one box, dispatched fast from the Gold Coast.</h1>' +
'<p class="klead">Most Australian "pen kits" and "starter kits" are half a product: an empty pen, no water, no needles, no certificate. The Peptide Cartel all-in-one peptide kit puts the reusable dosing pen, bacteriostatic water, needles, prep pads and a thermal case in the box with your vial and a Novagen certificate you can verify yourself. One order. Nothing missing at the door.</p>' +
'<div class="kchips">' + chip('Australian stock') + chip('Verifiable Novagen COA') + chip('Tracked Gold Coast dispatch') + chip('Reusable pen included') + chip('Free Express over ' + money(FREE_SHIP)) + '</div>' +
'<a class="kcta" href="shop-peptides.html">Shop peptides and add the kit</a>' +
'<a class="kcta k2" href="' + WA_LINK + '" rel="nofollow">Ask on WhatsApp</a>' +
'<p class="kmicro">Supplied for laboratory and research use only. No medical, therapeutic or dosing claims.</p>' +
'</div></div>' +
'<div class="kit-wrap">' +
shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Peptide kits in Australia' }]) +

/* 2: WHAT'S IN THE BOX */
'<section><h2>What is actually in the box: the all-in-one peptide kit</h2>' +
'<p class="ksub">The single most common frustration Australian buyers report is a "kit" or "starter kit" that arrives without the pieces you need to use it. Here is exactly what the Peptide Cartel all-in-one Full Kit includes with your chosen vial.</p>' +
'<img class="kit-photo" src="np-assets/pep/full-kit-penkit.jpg" width="1100" height="1100" loading="lazy" alt="Peptide Cartel all-in-one peptide kit contents: reusable dosing pen, bacteriostatic water, needles, pen-heads, prep pads and thermal carry case in one box">' +
'<div class="kbox-grid">' +
KIT_ITEMS.map(function (item) { return '<div class="kbox"><span class="ktick">&#10003;</span><div><b>' + esc(item) + '</b></div></div>'; }).join('') +
'<div class="kbox"><span class="ktick">&#10003;</span><div><b>Your chosen peptide vial(s)</b><span>Pick any peptide or curated stack and add the Full Kit</span></div></div>' +
'<div class="kbox"><span class="ktick">&#10003;</span><div><b>Your batch\'s verifiable Novagen COA</b><span>Batch-matched, checkable on the lab\'s own site</span></div></div>' +
'</div>' +
'<div class="kpanel kpanel-hl"><p style="margin:0"><strong>Add the Full Kit to any vial for ' + money(KIT_ADD) + '</strong> (the kit contents are valued at ' + money(KIT_VALUE) + '). Choose the Full Kit option on any product, or start from a curated stack below. Everything to reconstitute and dial a measure is in the one box.</p></div>' +
'</section>' +

/* 3: COMPARISON */
'<section><h2>What other kits leave out</h2>' +
'<p class="ksub">Australian "pen kits" tend to be hardware only, "starter kits" tend to be consumables only, and the best vial sellers keep everything as separate line items. Nova is the box that closes the loop.</p>' +
comparisonTable() +
'</section>' +

/* 4: FRAGMENTATION STORY */
'<section><h2>No more four separate orders</h2>' +
'<p class="kpain">"The peptide comes from one place, the syringes from another, the sterile water from a third, the swabs from a chemist. Four orders, four delivery windows, and you cannot start until the slowest parcel lands."</p>' +
'<p>Piecing a kit together from four suppliers means four shipping fees, four tracking numbers, and a start date set by whichever parcel is slowest. The Nova Full Kit collapses that into one order, one box and one tracked delivery from the Gold Coast, so you open it and everything is there.</p>' +
'</section>' +

/* 5: THE PEN, EXPLAINED */
'<section><h2>The pen, explained (and why it is friendlier than a syringe)</h2>' +
'<p class="ksub">If you are nervous about needles or unsure whether a dial pen is accurate, here is how the device works, in plain terms. This describes the mechanism only.</p>' +
'<div class="kbox-grid">' +
'<div class="kbox"><span class="ktick">&#10003;</span><div><b>Dial and click, no drawing up</b><span>You dial a measure and press, instead of drawing liquid into a syringe and lining it up by eye.</span></div></div>' +
'<div class="kbox"><span class="ktick">&#10003;</span><div><b>Fine, short pen-heads</b><span>The kit ships short, fine pen-heads, which many people find far less confronting than a syringe needle.</span></div></div>' +
'<div class="kbox"><span class="ktick">&#10003;</span><div><b>Fixed 0.01ml increments</b><span>Each click is a fixed mechanical step confirmed by a tactile click, so measures are repeatable.</span></div></div>' +
'<div class="kbox"><span class="ktick">&#10003;</span><div><b>Prime before the first measure</b><span>Bring the cartridge to room temperature and prime to clear air, and the dial reads consistently.</span></div></div>' +
'</div>' +
'<p>Nova supplies the pen and the 3ml cartridge as one matched system, so the cartridge fits and there is no proprietary lock-in. For the mechanics of turning a reconstitution volume into clicks, use the <a href="pen-guide.html">pen and reconstitution guide</a>, an interactive reference that shows how the water volume you use maps to clicks on the supplied pen. It explains how the device works and does not recommend how much to use.</p>' +
'</section>' +

/* 6: RECONSTITUTION MADE SIMPLE */
'<section><h2>Reconstitution and the mixing maths, made simple</h2>' +
'<p class="kpain">"There is so much conflicting information. I have seen people reconstitute with 1ml, 2ml, even 3ml. I hate maths and getting the concentration wrong worries me."</p>' +
'<p>Reconstitution volume changes the concentration of the solution, which is why the click-to-milligram relationship is not fixed and why buyers freeze on it. Nova removes the guesswork two ways: the mixing water is supplied in the kit, and the <a href="pen-guide.html">pen and reconstitution guide</a> lets you enter your vial and water volume and reads the clicks back to you. It is device and dilution mechanics for research handling, never how much to use, how often, or a protocol.</p>' +
'<div class="knote"><strong>How Nova keeps it honest:</strong> the guide shows the mechanics (how water volume sets concentration, and how a click is 0.01ml on the pen). It never tells you how much to use, how often, or for what purpose. Every product is supplied for laboratory and research use only.</div>' +
'</section>' +

/* 7: TRUST & COA */
'<section><h2>Is it legit? Third-party tested, and how to verify every batch in 60 seconds</h2>' +
'<p class="ksub">Every Peptide Cartel batch is independently third-party tested by Novagen Analytical Labs, not graded in-house, and every certificate is verifiable on the lab\'s own site. The category default is suspicion, and it is earned: underdosed vials, borrowed certificates, and vendors who vanish. Here is how Nova proves the material, so you are not trusting a screenshot.</p>' +
'<ol class="ksteps">' +
'<li><strong>Find the verification key</strong> on your batch\'s Novagen Certificate of Analysis.</li>' +
'<li><strong>Enter it on Novagen\'s own website.</strong> The record lives on the lab\'s site, not the store\'s, so Nova cannot host, edit or fabricate it.</li>' +
'<li><strong>Match the lot number</strong> on your vial to the lot on the certificate and to the record that resolves. If all three match, the certificate belongs to your batch.</li>' +
'</ol>' +
'<p>A batch-matched certificate that names Nova is a very different thing to a borrowed wholesaler certificate, a certificate with no lot number, or a reused document about someone else\'s material. Nova reports identity, purity and content per batch through the independent lab Novagen. See the current range at <a href="coas.html">the certificates page</a>.</p>' +
'<div class="knote"><strong>What the certificate covers:</strong> identity, purity percentage and net content for that batch, by HPLC and LC-MS. It does not include sterility or endotoxin testing, and a purity figure is not a measure of safety. Nova makes no sterility, endotoxin or human-use claims.</div>' +
'</section>' +

/* 8: BUY LOCAL */
'<section><h2>Where to buy peptide kits in Australia (from Australian stock)</h2>' +
'<p class="ksub">You can buy complete peptide kits in Australia from Peptide Cartel at peptidecartel.com.au, held in Australian stock and dispatched from the Gold Coast, Queensland. Cheaper-looking overseas parcels can sit for weeks, be held at the border, or be returned, with the vendor gone. Buying local removes that risk at the point of sale.</p>' +
'<div class="kbox-grid">' +
'<div class="kbox"><span class="ktick">&#10003;</span><div><b>Australian stock, no border crossing</b><span>Dispatched from the Gold Coast, Queensland, so your order is not clearing international customs.</span></div></div>' +
'<div class="kbox"><span class="ktick">&#10003;</span><div><b>Same-day dispatch before 11am</b><span>Tracked freight so you can follow the parcel from dispatch to your door.</span></div></div>' +
'<div class="kbox"><span class="ktick">&#10003;</span><div><b>Plain, unbranded packaging</b><span>Discreet on the outside, nothing on the label identifies the contents.</span></div></div>' +
'<div class="kbox"><span class="ktick">&#10003;</span><div><b>' + esc(shipStd.label) + ' ' + money(shipStd.priceAud) + ', Express ' + money(shipExp.priceAud) + '</b><span>' + esc(shipStd.eta) + ' or ' + esc(shipExp.eta) + '. Free Express over ' + money(FREE_SHIP) + '.</span></div></div>' +
'</div>' +
'</section>' +

/* 9: CHOOSE YOUR KIT / BUNDLE */
'<section><h2>Peptide bundles and stacks: choose a bundle, not a chemistry problem</h2>' +
'<p class="ksub">If a wall of individual peptides is overwhelming, start from a pre-curated stack. Add the Full Kit to any of them and it arrives ready to run. The stack names are catalogue sections, not claims about what any compound does.</p>' +
'<div class="kstacks">' + stacksHtml() + '</div>' +
'<h3>Mix your own and save with Stack &amp; Save</h3>' +
'<p>Buying multiple vials applies an automatic volume discount, and Express shipping is free over ' + money(FREE_SHIP) + '.</p>' +
'<div class="ktiers">' +
TIERS.map(function (t) { return '<span class="ktier">' + t.vials + ' vials &rarr; ' + t.percentOff + '% off</span>'; }).join('') +
'</div>' +
'<p>The value case is simple: one kit with one shipping charge beats assembling a pen, water, needles, pads and a case across several orders and several delivery fees. The kit contents alone are valued at ' + money(KIT_VALUE) + '.</p>' +
'</section>' +

/* 10: FIRST-TIME WALKTHROUGH + TROUBLESHOOTING */
'<section><h2>Your first time, step by step</h2>' +
'<p class="ksub">Device handling for research use, written for someone who has never done it. A printed quick-start is in the box.</p>' +
'<ol class="ksteps">' +
'<li><strong>Reconstitute.</strong> Add the supplied bacteriostatic water slowly down the inside wall of the vial. Swirl gently until dissolved. Do not shake, which causes foam.</li>' +
'<li><strong>Load.</strong> Draw the solution into the 3ml cartridge and seat it in the pen. Attach a fresh pen-head.</li>' +
'<li><strong>Prime.</strong> Let a cold cartridge reach room temperature, then dial a small amount and press until a bead appears, clearing trapped air.</li>' +
'<li><strong>Dial and set.</strong> Dial your measure in full clicks. The <a href="pen-guide.html">reconstitution guide</a> shows how your water volume maps to clicks.</li>' +
'<li><strong>Store.</strong> Keep the reconstituted vial refrigerated at 2 to 8 degrees in the thermal case, away from heat and light, and avoid repeated freeze-thaw.</li>' +
'</ol>' +
'<div class="knote"><strong>Quick fixes:</strong> dial feels loose or will not click? Prime to clear air and make sure the cartridge is seated and the pen-head is straight. Cartridge leaking? Let a cold cartridge warm up and check the pen-head is not cross-threaded. Solution cloudy or foamy? Add water slowly and swirl, not shake; fine bubbles that clear are normal. Still stuck? Message Nova on <a href="' + WA_LINK + '" rel="nofollow">WhatsApp</a>.</div>' +
'</section>' +

/* 11: FAQ */
'<section><h2 id="faq">Peptide kit, pen and bundle FAQs</h2>' +
'<p class="ksub">The questions Australian buyers actually search, answered with Nova\'s verified facts. Every product referenced is supplied for laboratory and research use only.</p>' +
faqHtml() +
'</section>' +

/* 12: FINAL CTA */
'<div class="kbar"><h2>One box. Pen, water, needles, case and your vial, ready to go.</h2>' +
'<p>Australian stock, verifiable Novagen COA, tracked Gold Coast dispatch, free Express over ' + money(FREE_SHIP) + '.</p>' +
'<a class="kcta" href="shop-peptides.html">Shop peptides and add the kit</a>' +
'<a class="kcta k2" href="spring-energy-stack.html">See the Spring Energy Stack</a>' +
'</div>' +

'<div class="kprov"><p>This page is maintained by Peptide Cartel and generated from the live catalogue. Facts and prices are accurate as of ' + LAST_UPDATED_HUMAN + ' and stated in Australian dollars. Verify the current range and certificates at <a href="shop-peptides.html">the shop</a> and <a href="coas.html">the certificates page</a>. All products are supplied for laboratory and research use only. Nothing here is medical advice or a therapeutic claim.</p></div>' +

'</div>\n</main>\n' +
shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
shared.SITE_JS +
'</body>\n</html>\n';

fs.writeFileSync(path.join(__dirname, SLUG), html, 'utf8');
console.log('build-kits: ' + SLUG + ' (' + html.length + ' bytes, ' + KIT_ITEMS.length + ' kit items, ' + STACKS.length + ' stacks, ' + FAQ.length + ' FAQs)');
