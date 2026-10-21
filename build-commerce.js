/* =====================================================================
   build-commerce.js — generates the Peptide Cartel shopping experience from the
   single-source catalogue in api/commerce. Run: node build-commerce.js

   Outputs:
     np-assets/shop-data.js   window.NP_SHOP: the client catalogue + config
                              (variants map for the cart, pricing config, bank)
     shop-peptides.html       the shop grid. Each card shows the mg options and,
                              for the chosen strength, both the Single Vial and
                              Full Kit price with images, plus add-to-cart.
     shop/<slug>.html         a full product page per product (image, strength
                              picker, Single vs Full Kit with images, Stack &
                              Save, Bac Water upsell, Novagen COA, FAQ).
     checkout.html            delivery + bank transfer checkout (checkout.js)
     checkout-success.html    order reference + bank details + WhatsApp confirm

   NO prices are hardcoded here; every number comes from api/commerce so the
   storefront, the cart and POST /api/order always agree.
   ===================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');
const cfg = require('./api/commerce/config');
const cat = require('./api/commerce/catalogue');
const certs = require('./api/commerce/certs');

// A strength can carry its own certificate when it is filled from its own lot.
// Everything else falls back to the product's. Used by the card and the PDP so the
// two cannot show different certificates for the same default strength.
function certForVariant(p, variant) {
  return certs.certFor((variant && variant.certName) || p.certName);
}
// Per-product conversion copy (punchy hook + expandable body + blend contents),
// keyed by slug. Generated separately; falls back to the catalogue blurb if a
// product has no entry yet, so the build never breaks on a missing file.
let PDP_COPY = {};
try { PDP_COPY = JSON.parse(fs.readFileSync(path.join(__dirname, 'pdp-copy.json'), 'utf8')); } catch (e) { PDP_COPY = {}; }

const SITE = 'https://www.peptidecartel.com.au';
const NO_KITS = true; // Peptide Cartel: vials only, Full Kit variant removed sitewide.
const WA = '61420744532';
const ENQUIRE = "Hi Peptide Cartel, I'd like some help choosing a research peptide.";

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function attr(s) { return esc(s); }
// $130 when whole, $14.95 otherwise.
function price(n) { const v = Number(n); return Number.isInteger(v) ? '$' + v : '$' + v.toFixed(2); }
function money2(n) { return '$' + Number(n).toFixed(2); }

/* ---------------------------------------------------------------- icons */
const CART_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>';
const CHECK_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
const SHIELD_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>';
const LOCK_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
const TRUCK_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"/><path d="M16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>';
const ARROW = shared.ARROW;

/* Five checkout FAQs (Valar-style) to build trust at the point of sale. */
const CHECKOUT_FAQS = [
  { q: 'How do I pay?', a: 'By PayID or bank transfer. When you place your order you get the PayID and bank details plus a unique reference on screen and by email. PayID is fastest, no BSB needed. Transfer the amount, then confirm on WhatsApp and we dispatch as soon as payment is verified.' },
  { q: 'When will my order arrive?', a: 'Standard tracked shipping is $10 (3 to 7 business days) and Express tracked is $20 (1 to 4 business days), Australia wide. Free Express shipping once your order is over $250. Orders are dispatched the same business day your payment arrives, if it lands before 11am. Payments that arrive later go out the next business morning.' },
  { q: 'How is my order packed, and is my data safe?', a: 'Every order ships in plain, insulated packaging so it travels well, and the checkout is secured with 256-bit SSL encryption. Your details are only ever used to fulfil your order and are never shared or sold.' },
  { q: 'How do I know the products are genuine?', a: 'Every batch is independently tested by Novagen Analytical Labs, and each product links to its own Certificate of Analysis on the lab\'s own register so you can verify purity yourself before you order.' },
  { q: 'What if something goes wrong with my order?', a: 'If your order arrives damaged, incorrect or incomplete, message us on WhatsApp and we will arrange a replacement or a refund. That is our published policy, not a campaign line.' },
];

/* ---------------------------------------------------------------- shop-data.js */
function buildShopData() {
  const variants = {};
  cat.allProducts().forEach(function (p) {
    p.variants.forEach(function (variant) {
      const baseId = cat.baseVariantId(p.slug, variant.strength);
      // A peptide vial (single or Full Kit) is Stack & Save eligible; equipment,
      // bac water and the standalone kit add-on (all cat 'Equipment') are not.
      // The Spring Stack bundle is already a discounted bundle, so it is NOT
      // Stack & Save eligible (would double-discount) and gets no Full Kit form.
      const isBundle = p.slug === cat.SPRING_STACK_PRODUCT.slug;
      // Oral tablets (p.noKit) have their own pack pricing and are excluded from
      // the peptide Stack & Save, so they never double-discount.
      const stackable = p.cat !== 'Equipment' && !isBundle && !p.noKit;
      variants[baseId] = {
        name: p.name, strength: variant.strength, price: variant.price_aud,
        stock: variant.stock_quantity, img: (p.isEquipment ? 'np-assets/equip-nobg/' : 'np-assets/pep-nobg/') + p.img, isKit: false, slug: p.slug, stackable: stackable, cat: p.cat,
      };
      // A "was" price (only the Spring Stack bundle carries one) drives the
      // strikethrough + savings chip the cart and checkout render on that line.
      if (p.wasAud) variants[baseId].was = p.wasAud;
      // No Full Kit variant for equipment (its own range), the equipment upsells,
      // or oral tablets (p.noKit — nothing to reconstitute, so no kit is offered).
      if (!p.isEquipment && !isBundle && !p.noKit && !NO_KITS && p.slug !== cat.UPSELL_PRODUCT.slug && p.slug !== cat.FULLKIT_PRODUCT.slug) {
        variants[baseId + '-kit'] = {
          name: p.name, strength: variant.strength, price: variant.kit_price_aud,
          stock: variant.stock_quantity, img: cat.KIT_IMAGE, isKit: true, slug: p.slug, stackable: stackable, cat: p.cat,
        };
      }
    });
  });
  // ---- search vocabulary -------------------------------------------------
  // Customers search by what they WANT, not by compound name. This maps each
  // product to intent/benefit/mechanism words so "weight loss", "sleep", "gut",
  // "growth hormone", "tan", "copper peptide" etc. all surface the right vials.
  // Hidden search metadata only (lives in shop-data.js, never rendered on a
  // page). A product can also carry its own `searchTerms` in the catalogue, and
  // every product automatically gets its name aliases + category, so a NEW
  // product is findable by name/category the moment it is added. (Competitor
  // drug brand names are deliberately NOT included here pending sign-off.)
  const SEARCH_SYN = {
    'retatrutide': 'weight loss fat loss fat burner lose weight slimming glp-1 glp1 gip glucagon appetite triple agonist metabolic',
    'tirzepatide': 'weight loss fat loss fat burner lose weight slimming glp-1 glp1 gip appetite dual agonist metabolic',
    'semaglutide': 'weight loss fat loss fat burner lose weight slimming glp-1 glp1 appetite metabolic',
    'tesamorelin': 'visceral fat weight loss growth hormone gh secretagogue ghrh body composition',
    'aod-9604': 'weight loss fat loss fat burner lipolysis metabolic',
    'l-carnitine': 'weight loss fat loss fat burner energy metabolism',
    'lemon-bottle': 'weight loss fat loss fat burner lipolysis cellulite fat dissolving',
    'hgh': 'growth hormone gh muscle recovery body composition igf anti aging',
    'hcg': 'testosterone libido fertility hormone reproductive',
    'ipamorelin': 'growth hormone gh secretagogue muscle recovery body composition',
    'cjc-1295-no-dac': 'growth hormone gh secretagogue muscle recovery ghrh',
    'cjc-1295-ipamorelin': 'growth hormone gh secretagogue muscle recovery body composition',
    'ghrp-2': 'growth hormone gh secretagogue muscle recovery appetite',
    'ghrp-6': 'growth hormone gh secretagogue muscle recovery appetite',
    'sermorelin': 'growth hormone gh secretagogue ghrh sleep recovery',
    'bpc-157': 'injury healing recovery tendon joint gut wound tissue repair inflammation',
    'tb-500': 'injury healing recovery tendon joint muscle wound tissue repair flexibility',
    'wolverine-stack': 'injury healing recovery tendon joint muscle wound tissue repair',
    'wolverine-stack-oral': 'injury healing recovery tendon joint muscle wound tissue repair',
    'klow': 'skin recovery injury gut inflammation anti aging',
    'kpv': 'gut inflammation gut health skin healing',
    'kpv-oral': 'gut inflammation gut health skin healing',
    'vip': 'gut inflammation immune brain fog',
    'dsip': 'sleep insomnia deep sleep stress recovery',
    'selank': 'anxiety stress calm mood focus',
    'semax': 'nootropic focus memory brain cognition neuro motivation',
    'semax-selank': 'nootropic focus memory brain cognition anxiety stress calm',
    'ghk-cu': 'skin anti aging anti ageing wrinkle collagen hair hair loss copper peptide copper',
    'glow': 'skin anti aging anti ageing wrinkle collagen glow',
    'matrixyl': 'skin anti aging anti ageing wrinkle collagen',
    'snap-8': 'skin anti aging anti ageing wrinkle expression lines',
    'melanotan-1': 'tan tanning sunless tan suntan',
    'melanotan-2': 'tan tanning sunless tan suntan libido',
    'nad-plus': 'longevity anti aging energy cellular mitochondria',
    'mots-c': 'longevity anti aging energy metabolism mitochondria exercise',
    'ss-31': 'longevity anti aging energy mitochondria cellular',
    'epithalon': 'longevity anti aging telomere telomerase sleep',
    '5-amino-1mq': 'weight loss fat loss longevity metabolism nnmt',
    'kisspeptin': 'testosterone libido fertility hormone reproductive',
    'b12': 'energy vitamin methylcobalamin b 12 b-12 vitamin b12',
    'thymosin-alpha-1': 'immune immunity',
    'ara-290': 'nerve pain neuropathy recovery inflammation',
  };
  // De-hyphenated + hyphen-as-space aliases so "tb500"/"tb 500"/"ghrp2"/"mots c"
  // all match, automatically, for every current and future compound.
  function nameAliases(name) {
    var n = String(name || '').toLowerCase();
    return n.replace(/-/g, '') + ' ' + n.replace(/-/g, ' ');
  }
  const config = {
    waNumber: WA,
    stackSave: cfg.STACK_SAVE,
    // Community giveaway, so the cart can show live entry "tickets" (1 per vial,
    // 2 per Full Kit) and link to the public wheel page.
    giveaway: cfg.GIVEAWAY ? {
      active: !!cfg.GIVEAWAY.active,
      prizeLabel: cfg.GIVEAWAY.prizeLabel,
      monthLabel: cfg.GIVEAWAY.monthLabel,
      entriesPerVial: cfg.GIVEAWAY.entriesPerVial,
      entriesPerKit: cfg.GIVEAWAY.entriesPerKit,
      entriesPerTablet: cfg.GIVEAWAY.entriesPerTablet,
      bigOrderThresholdCents: cfg.GIVEAWAY.bigOrderThresholdCents,
      bigOrderMultiplier: cfg.GIVEAWAY.bigOrderMultiplier,
    } : null,
    freeBacWaterId: cfg.FREE_BAC_WATER_ID,
    freeReconNeedleId: cfg.FREE_RECON_NEEDLE_ID,
    freeShipping: cfg.FREE_SHIPPING,
    shipping: { defaultMethod: cfg.SHIPPING.defaultMethod, freeThresholdAud: cfg.SHIPPING.freeThresholdAud, methods: cfg.SHIPPING.methods },
    bank: { accountName: cfg.BANK.accountName, bsb: cfg.BANK.bsb, bsbDisplay: cfg.formatBsb(cfg.BANK.bsb), accountNumber: cfg.BANK.accountNumber, bankName: cfg.BANK.bankName, payid: cfg.BANK.payid },
    // Cart upsells, shown when the cart holds a single vial with no kit. Order:
    // Pen Refill Kit (for returning full-kit owners), then Bac Water (cheap
    // solvent), then the standalone Full Kit at $95. Kits carry `includes` (a
    // "what's in the kit" dropdown) and the refill carries a `note`.
    upsells: [
      { id: cat.REFILLKIT_PRODUCT.slug, name: cfg.REFILL_KIT.name, blurb: cfg.REFILL_KIT.blurb, img: 'np-assets/pep-nobg/' + cat.REFILLKIT_PRODUCT.img, price: cat.REFILLKIT_PRODUCT.variants[0].price_aud, includes: cfg.REFILL_INCLUDES, note: cfg.REFILL_KIT.note },
      { id: cat.UPSELL_PRODUCT.slug, name: cfg.UPSELL.name, blurb: cfg.UPSELL.blurb, img: 'np-assets/pep-nobg/' + cat.UPSELL_PRODUCT.img, price: cat.UPSELL_PRODUCT.variants[0].price_aud },
      { id: cat.FULLKIT_PRODUCT.slug, name: cfg.FULL_KIT.name, blurb: cfg.FULL_KIT.blurb, img: 'np-assets/pep-nobg/' + cat.FULLKIT_PRODUCT.img, price: cat.FULLKIT_PRODUCT.variants[0].price_aud, valueAud: cfg.FULL_KIT.valueAud, includes: cfg.KIT_INCLUDES },
    ],
    // The bac water upsell alone, for the PDP inline slot (PDP already offers the
    // per-variant Full Kit option, so it only needs the solvent add-on).
    upsell: { id: cat.UPSELL_PRODUCT.slug, name: cfg.UPSELL.name, blurb: cfg.UPSELL.blurb, img: 'np-assets/pep-nobg/' + cat.UPSELL_PRODUCT.img, price: cat.UPSELL_PRODUCT.variants[0].price_aud },
    kitUpsellAud: cat.KIT_UPSELL_AUD,
    kitImage: cat.KIT_IMAGE,
    kitIncludes: cfg.KIT_INCLUDES,
    upsellIds: [cat.UPSELL_PRODUCT.slug],
    // Featured products (hero order) with a from-price, for the homepage tiles.
    featured: cfg.FEATURED_ORDER.map(function (slug) {
      var p = cat.productBySlug(slug); if (!p) return null;
      return { slug: p.slug, name: p.name, img: 'np-assets/pep-nobg/' + p.img, fromPrice: minPrice(p), multi: p.variants.length > 1, soldOut: isSoldOut(p) };
    }).filter(Boolean),
    // Lightweight product list for the predictive shop search: one entry per
    // product (deduped, sold-out sunk to the bottom). `terms` is the searchable
    // text (full name + short label, lowercased).
    products: shopSorted(cat.PRODUCTS).map(function (p) {
      // Searchable text = full name + short label + CATEGORY (so "recovery",
      // "metabolic", "oral tablets" etc. surface the whole category) + oral
      // tablet synonyms (needle-free searches). New products are picked up
      // automatically because this maps over the live catalogue.
      var syn = p.noKit ? ' oral tablet tablets pill pills needle-free needle free needleless no needle no needles' : '';
      var terms = (p.name + ' ' + (p.buyLabel || '') + ' ' + (p.cat || '') + ' ' + nameAliases(p.name)
        + ' peptide peptides research peptide' + syn
        + ' ' + (SEARCH_SYN[p.slug] || '') + ' ' + (p.searchTerms || '')).toLowerCase().replace(/\s+/g, ' ').trim();
      return { slug: p.slug, name: p.name, label: p.buyLabel || p.name, cat: p.cat, img: 'np-assets/pep-nobg/' + p.img, href: 'shop-' + p.slug + '.html', fromPrice: minPrice(p), soldOut: isSoldOut(p), terms: terms };
    // Equipment range (incl. the reconstitution waters) is searchable too. It has
    // no per-product PDP, so results link to equipment.html. Synonyms let common
    // shopper searches ("bac water", "solvent", "diluent") match.
    }).concat(cat.EQUIPMENT.map(function (p) {
      var strengths = p.variants.map(function (vr) { return vr.strength || ''; }).join(' ');
      // Name-pattern synonyms (robust to slug names, auto-applies to new gear).
      var syn = '';
      if (/bacteriostatic/i.test(p.name)) syn += ' bac water solvent reconstitution diluent';
      if (/acetic/i.test(p.name)) syn += ' acetic solvent reconstitution diluent';
      if (/sterile/i.test(p.name)) syn += ' diluent solvent reconstitution';
      if (/alcohol|prep pad|chlorhexidine/i.test(p.name)) syn += ' alcohol wipe wipes swab swabs prep pad sterilise clean';
      if (/syringe|insulin/i.test(p.name)) syn += ' syringe needle insulin needle draw';
      if (/needle/i.test(p.name)) syn += ' needle needles pin';
      if (/pen/i.test(p.name)) syn += ' pen dosing pen injector';
      if (/cartridge/i.test(p.name)) syn += ' cartridge vial';
      if (/case/i.test(p.name)) syn += ' case carry case storage travel';
      var terms = (p.name + ' ' + strengths + syn + ' ' + (p.cat || '') + ' ' + nameAliases(p.name)).toLowerCase().replace(/\s+/g, ' ').trim();
      return { slug: p.slug, name: p.name, label: p.name, cat: p.cat, img: 'np-assets/equip-nobg/' + p.img, href: 'equipment.html', fromPrice: minPrice(p), soldOut: isSoldOut(p), terms: terms };
    })),
  };
  const body = 'window.NP_SHOP=' + JSON.stringify({ config: config, variants: variants }) + ';\n';
  fs.writeFileSync(path.join(__dirname, 'np-assets', 'shop-data.js'), body);
  return Object.keys(variants).length;
}

/* ---------------------------------------------------------------- stock helpers */
function stockState(stock) {
  const n = Math.floor(Number(stock) || 0);
  if (n < 1) return { key: 'out', label: 'Sold out' };
  if (n <= 5) return { key: 'low', label: 'Low stock, ' + n + ' left' };
  return { key: 'in', label: 'In stock' };
}
function firstInStockIndex(p) {
  for (let i = 0; i < p.variants.length; i++) if (Math.floor(Number(p.variants[i].stock_quantity) || 0) > 0) return i;
  return 0;
}
function isSoldOut(p) { return p.variants.every(function (v) { return Math.floor(Number(v.stock_quantity) || 0) < 1; }); }
function minPrice(p) { return Math.min.apply(null, p.variants.map(function (v) { return Number(v.price_aud); })); }

/* Shop grid order: featured pinned first in FEATURED_ORDER (regardless of stock),
   then the remaining products with sold-out ones sunk to the bottom. */
function shopSorted(products) {
  var order = cfg.FEATURED_ORDER;
  var featured = order.map(function (slug) { return products.find(function (p) { return p.slug === slug; }); }).filter(Boolean);
  var rest = products.filter(function (p) { return order.indexOf(p.slug) === -1; });
  var restIn = rest.filter(function (p) { return !isSoldOut(p); });
  var restOut = rest.filter(function (p) { return isSoldOut(p); });
  return featured.concat(restIn, restOut);
}

/* ---------------------------------------------------------------- product card
   The shop grid card. Strength chips switch which "buy row" is shown. Each row
   is a radio choice of Single Vial / Full Kit (equal, parallel, tap to SELECT,
   never auto-add) followed by one Add-to-cart button that adds the selection. */
function cardBuyRow(p, variant, active) {
  const singleId = cat.baseVariantId(p.slug, variant.strength);
  const st = stockState(variant.stock_quantity);
  const soldOut = st.key === 'out';
  const singleP = price(variant.price_aud);
  // Oral tablets have no Full Kit, so no Single/Kit choice. A clean price row
  // for the selected pack + Add. A hidden .npp-cell.is-sel carries the id/price
  // for cart.js (which adds whatever .npp-cell.is-sel it finds in the row).
  if (p.noKit) {
    var oBase = (p.variants[0] && p.variants[0].price_aud) || variant.price_aud;
    var oN = parseInt(variant.strength, 10) || 1;
    var oSave = oBase > 0 ? Math.round((1 - (variant.price_aud / oN) / oBase) * 100) : 0;
    return (
      '<div class="npp-buyrow npp-buyrow-solo"' + (active ? '' : ' hidden') + ' data-str="' + attr(variant.strength || '_') + '">' +
        '<div class="npp-stock npp-stock-' + st.key + '">' + (st.key === 'in' ? CHECK_ICON : '') + esc(st.label) + '</div>' +
        '<button type="button" class="npp-cell is-sel" data-kind="single" data-id="' + attr(singleId) + '" data-price="' + attr(singleP) + '" hidden aria-hidden="true" tabindex="-1"></button>' +
        '<div class="npp-oralbuy">' +
          '<div class="npp-oralbuy-top"><span class="npp-oralbuy-total">' + singleP + '</span>' + (oSave > 0 ? '<span class="npp-oralbuy-save">Save ' + oSave + '%</span>' : '') + '</div>' +
          '<span class="npp-oralbuy-per">' + (oN > 1 ? price(Math.round(variant.price_aud / oN)) + ' per pack' : 'Single pack') + '</span>' +
        '</div>' +
        '<button type="button" class="npp-add" data-add-row' + (soldOut ? ' disabled' : '') + '>' + CART_ICON + '<span>' + (soldOut ? 'Sold out' : 'Add to cart') + '</span>' + (soldOut ? '' : ' <span class="npp-add-p">' + singleP + '</span>') + '</button>' +
      '</div>'
    );
  }
  // Peptide Cartel: vials only. A clean single-vial price row (no kit choice).
  if (NO_KITS) {
    return (
      '<div class="npp-buyrow npp-buyrow-solo"' + (active ? '' : ' hidden') + ' data-str="' + attr(variant.strength || '_') + '">' +
        '<div class="npp-stock npp-stock-' + st.key + '">' + (st.key === 'in' ? CHECK_ICON : '') + esc(st.label) + '</div>' +
        '<button type="button" class="npp-cell is-sel" data-kind="single" data-id="' + attr(singleId) + '" data-price="' + attr(singleP) + '" hidden aria-hidden="true" tabindex="-1"></button>' +
        '<div class="npp-oralbuy"><div class="npp-oralbuy-top"><span class="npp-oralbuy-total">' + singleP + '</span></div><span class="npp-oralbuy-per">Single research vial</span></div>' +
        '<button type="button" class="npp-add" data-add-row' + (soldOut ? ' disabled' : '') + '>' + CART_ICON + '<span>' + (soldOut ? 'Sold out' : 'Add to cart') + '</span>' + (soldOut ? '' : ' <span class="npp-add-p">' + singleP + '</span>') + '</button>' +
      '</div>'
    );
  }
  const kitId = singleId + '-kit';
  const kitP = price(variant.kit_price_aud);
  return (
    '<div class="npp-buyrow"' + (active ? '' : ' hidden') + ' data-str="' + attr(variant.strength || '_') + '">' +
      '<div class="npp-stock npp-stock-' + st.key + '">' + (st.key === 'in' ? CHECK_ICON : '') + esc(st.label) + '</div>' +
      '<div class="npp-seg" role="radiogroup" aria-label="Choose Single Vial or Full Kit">' +
        '<button type="button" class="npp-cell" data-kind="single" data-id="' + attr(singleId) + '" data-price="' + attr(singleP) + '" role="radio" aria-checked="false"' + (soldOut ? ' disabled' : '') + ' aria-label="' + attr('Single vial ' + singleP) + '">' +
          '<span class="npp-cell-k">Single Vial</span>' +
          '<span class="npp-cell-p">' + singleP + '</span>' +
          '<span class="npp-cell-cap">vial only</span>' +
        '</button>' +
        '<button type="button" class="npp-cell npp-cell-kit is-sel" data-kind="kit" data-id="' + attr(kitId) + '" data-price="' + attr(kitP) + '" role="radio" aria-checked="true"' + (soldOut ? ' disabled' : '') + ' aria-label="' + attr('Full kit ' + kitP) + '">' +
          '<span class="npp-cell-tag">Best value</span>' +
          '<span class="npp-cell-info" data-kitinfo role="button" tabindex="0" aria-label="See what is in the Full Kit">i</span>' +
          '<span class="npp-cell-k">Full Kit</span>' +
          '<span class="npp-cell-p">' + kitP + '</span>' +
          '<span class="npp-cell-cap">vial + full kit</span>' +
        '</button>' +
      '</div>' +
      '<button type="button" class="npp-add" data-add-row' + (soldOut ? ' disabled' : '') + '>' + CART_ICON + '<span>' + (soldOut ? 'Sold out' : 'Add to cart') + '</span>' + (soldOut ? '' : ' <span class="npp-add-p">' + kitP + '</span>') + '</button>' +
    '</div>'
  );
}

/* A fully sold-out product's buy area. Keeps the exact height of a live seg +
   Add row (so the card matches every other card) but offers nothing to buy. */
function cardSoldOutRow() {
  return (
    '<div class="npp-buyrow npp-buyrow-out">' +
      '<div class="npp-stock npp-stock-out">Sold out</div>' +
      '<div class="npp-seg npp-seg-out" aria-hidden="true"><span class="npp-outmsg">Back in stock soon</span></div>' +
      '<button type="button" class="npp-add" disabled>' + CART_ICON + '<span>Sold out</span></button>' +
    '</div>'
  );
}

function card(p) {
  // The PRODUCT certificate, deliberately, not the first in-stock strength's.
  //
  // A card stands for every strength behind it, so it must not advertise a figure
  // that belongs to one of them. Retatrutide is the case that proves it: the 10mg
  // is filled from its own lot at 99.92% while the rest of the range sits at
  // 99.12%, and letting the card inherit the 10mg put 99.92% on the grid and the
  // homepage for a product whose 30mg is a different batch. A single-strength
  // certificate belongs on the page where that strength is selected and nowhere
  // else.
  const cert = certs.certFor(p.certName);
  // Only IN-STOCK strengths are ever rendered. Out-of-stock milligram variants
  // are removed entirely (no greyed chips), so the customer only sees what they
  // can buy today. A product with nothing in stock shows a clean Sold out state.
  const shown = p.variants.filter(function (v) { return stockState(v.stock_quantity).key !== 'out'; });
  const soldOut = shown.length === 0;
  const hasStrengths = p.variants.length && p.variants[0].strength;
  // Strength picker: always rendered (even empty) so every card is the same
  // height; a single non-wrapping row that scrolls sideways if it overflows.
  const chips = (hasStrengths && !soldOut && shown.length > 1) ? (
    '<div class="npp-strsel-wrap"><span class="npp-strsel-lbl">' + (p.noKit ? 'Pack size' : 'Strength') + '</span>' +
    '<div class="npp-strsel-box"><select class="npp-strsel" aria-label="' + (p.noKit ? 'Choose a pack size' : 'Choose a strength') + '">' +
    shown.map(function (variant, i) {
      return '<option value="' + attr(variant.strength) + '"' + (i === 0 ? ' selected' : '') + '>' + esc(variant.strength) + '</option>';
    }).join('') +
    '</select><svg class="npp-strsel-ic" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></div></div>'
  ) : (hasStrengths && !soldOut ? (
    '<div class="npp-strsel-wrap"><span class="npp-strsel-single">' + esc(shown[0].strength) + '</span></div>'
  ) : '<div class="npp-strsel-wrap" aria-hidden="true"></div>');
  const buyRows = soldOut
    ? cardSoldOutRow()
    : shown.map(function (variant, i) { return cardBuyRow(p, variant, i === 0); }).join('');
  const verify = cert ? (
    '<a class="npp-verify" href="' + attr(certs.certUrl(cert)) + '" target="_blank" rel="noopener" data-coa data-name="' + attr(p.name) + '" data-batch="' + attr(cert.batch) + '" data-purity="' + attr(cert.purity) + '" data-result="' + attr(cert.result) + '" data-cert="' + attr(certs.certUrl(cert)) + '" aria-label="Verify ' + attr(p.name) + ' certificate of analysis with Novagen">' + SHIELD_ICON + ' Verified ' + esc(cert.purity) + ' <span class="npp-verify-ch">&rsaquo;</span></a>'
  ) : '<span class="npp-verify npp-verify-none" aria-hidden="true"></span>';
  return (
    '<article class="npp-card' + (soldOut ? ' npp-card-out' : '') + '" data-slug="' + attr(p.slug) + '" data-cat="' + attr(p.cat) + '">' +
      '<a class="npp-media" data-mode="' + ((p.noKit || NO_KITS) ? 'single' : 'kit') + '"' + ((p.noKit || NO_KITS) ? '' : ' data-has-kit="1"') + ' href="shop-' + attr(p.slug) + '.html" aria-label="' + attr(p.name) + ' details">' +
        '<span class="npp-media-item npp-media-vial"><img src="np-assets/pep-nobg/' + attr(p.img) + '?v=20260928" alt="' + attr(p.name + (p.oral ? ' oral tablets' : ' research vial')) + '" width="' + (p.oral ? '1000' : '760') + '" height="1000" ' + (p.oral ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"') + '></span>' +
        ((p.noKit || NO_KITS) ? '' : '<span class="npp-media-plus" aria-hidden="true">+</span><span class="npp-media-item npp-media-kit"><img src="' + attr(cat.KIT_IMAGE) + '?v=20260928" alt="' + attr(p.name + ' Full Kit') + '" width="1100" height="1100" loading="lazy"></span>') +
      '</a>' +
      '<div class="npp-body">' +
        '<span class="npp-cat">' + esc(p.cat) + '</span>' +
        '<h3 class="npp-name"><a href="shop-' + attr(p.slug) + '.html" title="' + attr(p.name) + '">' + esc(p.name) + '</a></h3>' +
        verify +
        chips +
        '<div class="npp-buyrows">' + buyRows + '</div>' +
        '<a class="npp-details" href="shop-' + attr(p.slug) + '.html">View details &amp; kit ' + ARROW + '</a>' +
      '</div>' +
    '</article>'
  );
}

/* ---------------------------------------------------------------- shop page */
function buildShopPage() {
  const sorted = shopSorted(cat.PRODUCTS);
  const SLUG = 'shop-peptides.html';
  const URL = SITE + '/' + SLUG;
  const TITLE = 'Shop All Research Peptides | Prices, Kits & COAs | Peptide Cartel';
  const DESC = 'Shop the full Pepology research range from Peptide Cartel Australia. Every vial priced, with a verified Novagen Certificate of Analysis on every batch. Add to cart and check out. Research use only.';
  const OG_IMG = SITE + '/np-assets/opt/desktop-hero.jpg';

  const chips = ['All'].concat(cat.CATEGORIES).map(function (c, i) {
    return '<button type="button" class="sp-chip' + (i === 0 ? ' active' : '') + '" data-filter="' + (c === 'All' ? 'all' : esc(c)) + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + esc(c) + '</button>';
  }).join('');

  const jsonld = [
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
      { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE + '/' },
      { '@type': 'ListItem', 'position': 2, 'name': 'Shop all peptides', 'item': URL } ] },
    { '@context': 'https://schema.org', '@type': 'CollectionPage', 'name': 'Shop all research peptides', 'description': DESC, 'url': URL,
      'mainEntity': { '@type': 'ItemList', 'numberOfItems': cat.PRODUCTS.length,
        'itemListElement': sorted.map(function (p, i) { return { '@type': 'ListItem', 'position': i + 1, 'name': p.name, 'url': SITE + '/shop-' + p.slug + '.html' }; }) } },
  ];

  const html =
    '<!doctype html>\n<html lang="en-AU">\n<head>\n' +
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>' + TITLE + '</title>\n' +
    '<meta name="description" content="' + attr(DESC) + '">\n' +
    '<link rel="canonical" href="' + URL + '">\n' +
    '<meta name="robots" content="index, follow, max-image-preview:large">\n' +
    '<meta name="theme-color" content="#0b3b3f">\n' +
    '<meta property="og:type" content="website">\n<meta property="og:site_name" content="Peptide Cartel">\n' +
    '<meta property="og:title" content="Shop all research peptides, priced, with COAs | Peptide Cartel">\n' +
    '<meta property="og:description" content="' + attr(DESC) + '">\n' +
    '<meta property="og:url" content="' + URL + '">\n' +
    '<meta property="og:image" content="' + OG_IMG + '">\n' +
    '<meta name="twitter:card" content="summary_large_image">\n' +
    '<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
    shared.HEAD_ASSETS +
    jsonld.map(function (o) { return '<script type="application/ld+json">' + JSON.stringify(o) + '</script>'; }).join('\n') + '\n' +
    '</head>\n<body>\n' +
    shared.header({ enquireMsg: ENQUIRE }) +
    shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Shop all peptides' }]) +
    '<main id="main">\n' +
    '  <section class="sp-hero">\n    <div class="wrap">\n' +
    '      <div class="sp-eyebrow">The full range</div>\n' +
    '      <h1>Shop all peptides</h1>\n' +
    '      <p class="lead">Every research compound in our range, priced, with a verified Novagen Certificate of Analysis on every batch. Pick a strength, add to cart and check out. Free Express shipping over $' + cfg.FREE_SHIPPING.thresholdAud + '.</p>\n' +
    '      <p class="sp-ruo">Research use only.</p>\n' +
    '    </div>\n  </section>\n\n' +
    '  <div class="sp-filterbar">\n    <div class="sp-filters" role="group" aria-label="Filter products by category">' + chips + '</div>\n  </div>\n\n' +
    '  <section class="sp-wrap">\n' +
    '    <h2 class="sr-only">All research compounds</h2>\n' +
    '    <p class="sr-only" id="spStatus" role="status" aria-live="polite"></p>\n' +
    '    <div class="npp-grid" id="spGrid">\n' +
    sorted.map(card).join('\n') +
    '\n    </div>\n' +
    '    <p class="sp-empty" id="spEmpty" role="status">No products in this category.</p>\n' +
    '  </section>\n\n' +
    '  <section class="sp-help">\n    <div class="wrap" style="max-width:var(--maxw);">\n' +
    '      <div class="sp-help-card">\n' +
    '        <h2>Not sure which one?</h2>\n' +
    '        <p>Message us on WhatsApp and we will help you choose the right research compound, no pressure.</p>\n' +
    '        <a class="sp-help-wa" data-wa data-wa-msg="' + attr(ENQUIRE) + '" href="' + shared.waHref(ENQUIRE) + '" target="_blank" rel="noopener">' + shared.WA_ICON + ' Chat on WhatsApp</a>\n' +
    '      </div>\n    </div>\n  </section>\n' +
    '</main>\n' +
    shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
    shared.SITE_JS +
    '<script>\n(function(){\n' +
    '  var grid=document.getElementById("spGrid"); if(!grid) return;\n' +
    '  var chips=[].slice.call(document.querySelectorAll(".sp-chip"));\n' +
    '  var cards=[].slice.call(grid.querySelectorAll(".npp-card"));\n' +
    '  var empty=document.getElementById("spEmpty"), status=document.getElementById("spStatus");\n' +
    '  chips.forEach(function(chip){ chip.addEventListener("click", function(){\n' +
    '    var f=chip.getAttribute("data-filter");\n' +
    '    chips.forEach(function(c){ c.classList.toggle("active", c===chip); c.setAttribute("aria-pressed", c===chip?"true":"false"); });\n' +
    '    var shown=0;\n' +
    '    cards.forEach(function(card){ var ok=(f==="all"||card.getAttribute("data-cat")===f); card.style.display=ok?"":"none"; if(ok) shown++; });\n' +
    '    if(empty) empty.style.display=shown?"none":"block";\n' +
    '    if(status) status.textContent=shown+" product"+(shown===1?"":"s")+" shown"+(f==="all"?"":" in "+f);\n' +
    '  }); });\n' +
    '  // Deep link: shop-peptides.html?cat=Oral Tablets opens that collection.\n' +
    '  try{ var qc=(new URLSearchParams(location.search)).get("cat"); if(qc){ var hit=chips.filter(function(c){ return c.getAttribute("data-filter")===qc; })[0]; if(hit) hit.click(); } }catch(e){}\n' +
    '  // (strength-chip switching + Single/Kit select + add-to-cart are handled globally by cart.js)\n' +
    '})();\n</script>\n' +
    '</body>\n</html>\n';
  fs.writeFileSync(path.join(__dirname, SLUG), html);
  return html.length;
}

/* ---------------------------------------------------------------- PDP */
function pdp(p) {
  const cert0 = certs.certFor(p.certName);
  const hasStrengths = p.variants.length && p.variants[0].strength;
  // Only in-stock strengths are offered on the PDP too. Out-of-stock milligram
  // variants are removed, not greyed. A product with nothing in stock still
  // shows its detail but with a disabled Sold out button.
  const shownVariants = p.variants.filter(function (v) { return stockState(v.stock_quantity).key !== 'out'; });
  const productSoldOut = shownVariants.length === 0;
  // The page opens on the first in-stock strength, so the certificate it opens on
  // has to be that strength's, not the product's generic one.
  const cert = (shownVariants.length ? certForVariant(p, shownVariants[0]) : cert0) || cert0;
  // strength -> certificate, for the swap below. Only emitted when the strengths
  // genuinely differ, so a product with one certificate ships no extra script.
  const certByStrength = {};
  shownVariants.forEach(function (vr) {
    const ct = certForVariant(p, vr);
    if (ct && vr.strength) certByStrength[vr.strength] = { r: ct.result, p: ct.purity, b: ct.batch, k: ct.key, u: certs.certUrl(ct) };
  });
  const certKeys = Object.keys(certByStrength).map(function (k) { return certByStrength[k].k; });
  const certsVary = certKeys.length > 1 && certKeys.some(function (k) { return k !== certKeys[0]; });
  const optVariants = productSoldOut ? p.variants.slice(0, 1) : shownVariants;
  const URL = SITE + '/shop-' + p.slug + '.html';
  const TITLE = p.noKit
    ? p.name + ' | Buy oral peptide tablets in Australia, Novagen COA | Peptide Cartel'
    : p.name + ' | Price & Novagen COA | Peptide Cartel';
  const DESC = p.noKit
    ? p.name + ' for research use. ' + p.blurb + ' 25, 50 and 100 tablet packs, no reconstitution and no needles, with a verified Novagen Certificate of Analysis. Research use only.'
    : p.name + ' for research use. ' + p.blurb + ' Supplied as a single research vial, with a verified Novagen Certificate of Analysis. Research use only.';

  // strength options (in-stock only)
  const strChips = (hasStrengths && !productSoldOut) ? (
    '<div class="pdp-strs" role="group" aria-label="Choose a strength">' +
    shownVariants.map(function (variant, i) {
      return '<button type="button" class="pdp-str' + (i === 0 ? ' active' : '') + '" data-str="' + attr(variant.strength) + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + esc(variant.strength) + '</button>';
    }).join('') + '</div>'
  ) : '';

  // per-strength option blocks (single vs kit with images + prices), all but active hidden
  const optBlocks = optVariants.map(function (variant, i) {
    const singleId = cat.baseVariantId(p.slug, variant.strength);
    const st = stockState(variant.stock_quantity);
    const soldOut = st.key === 'out';
    // Oral tablets: no Single/Full Kit choice. Total price, per-pack unit price
    // and the saving vs a single pack, then Add.
    if (p.noKit) {
      var pBase = (p.variants[0] && p.variants[0].price_aud) || variant.price_aud;
      var pN = parseInt(variant.strength, 10) || 1;
      var pSave = pBase > 0 ? Math.round((1 - (variant.price_aud / pN) / pBase) * 100) : 0;
      var pCap = (pN > 1 ? price(Math.round(variant.price_aud / pN)) + ' per pack &middot; ' : '') + (pN * 25) + ' tablets' + (p.tabletStrength ? ', ' + esc(p.tabletStrength) + ' each' : '');
      return (
        '<div class="pdp-optblock"' + (i === 0 ? '' : ' hidden') + ' data-str="' + attr(variant.strength || '_') + '">' +
          '<div class="pdp-stock pdp-stock-' + st.key + '">' + (st.key === 'in' ? CHECK_ICON : '') + esc(st.label) + '</div>' +
          '<div class="pdp-solo">' +
            '<span class="pdp-solo-row"><span class="pdp-solo-p">' + price(variant.price_aud) + '</span>' + (pSave > 0 ? '<span class="pdp-solo-save">Save ' + pSave + '%</span>' : '') + '</span>' +
            '<span class="pdp-solo-cap">' + pCap + '</span>' +
          '</div>' +
          '<button type="button" class="pdp-add" data-add data-single="' + attr(singleId) + '" data-kit="' + attr(singleId) + '"' + (soldOut ? ' disabled' : '') + '>' +
            CART_ICON + ' <span class="pdp-add-t">' + (soldOut ? 'Sold out' : 'Add to cart') + '</span> <span class="pdp-add-p">' + (soldOut ? '' : price(variant.price_aud)) + '</span>' +
          '</button>' +
        '</div>'
      );
    }
    // Peptide Cartel: vials only. Single-vial price block, no Single/Kit choice.
    if (NO_KITS) {
      return (
        '<div class="pdp-optblock"' + (i === 0 ? '' : ' hidden') + ' data-str="' + attr(variant.strength || '_') + '">' +
          '<div class="pdp-stock pdp-stock-' + st.key + '">' + (st.key === 'in' ? CHECK_ICON : '') + esc(st.label) + '</div>' +
          '<div class="pdp-solo">' +
            '<span class="pdp-solo-row"><span class="pdp-solo-p">' + price(variant.price_aud) + '</span></span>' +
            '<span class="pdp-solo-cap">Single research vial · ' + esc(variant.strength) + '</span>' +
          '</div>' +
          '<button type="button" class="pdp-add" data-add data-single="' + attr(singleId) + '" data-kit="' + attr(singleId) + '"' + (soldOut ? ' disabled' : '') + '>' +
            CART_ICON + ' <span class="pdp-add-t">' + (soldOut ? 'Sold out' : 'Add to cart') + '</span> <span class="pdp-add-p">' + (soldOut ? '' : price(variant.price_aud)) + '</span>' +
          '</button>' +
        '</div>'
      );
    }
    const kitId = singleId + '-kit';
    return (
      '<div class="pdp-optblock"' + (i === 0 ? '' : ' hidden') + ' data-str="' + attr(variant.strength || '_') + '">' +
        '<div class="pdp-stock pdp-stock-' + st.key + '">' + (st.key === 'in' ? CHECK_ICON : '') + esc(st.label) + '</div>' +
        '<div class="pdp-choice" role="radiogroup" aria-label="Single vial or Full Kit">' +
          '<button type="button" class="pdp-pick active" data-pick="single" role="radio" aria-checked="true">' +
            '<img src="np-assets/pep-nobg/' + attr(p.img) + '?v=20260928" alt="' + attr(p.name + ' single vial') + '" width="70" height="70" loading="lazy">' +
            '<span class="pdp-pick-k">Single Vial</span>' +
            '<span class="pdp-pick-p">' + price(variant.price_aud) + '</span>' +
            '<span class="pdp-pick-note">The vial on its own</span>' +
          '</button>' +
          '<button type="button" class="pdp-pick pdp-pick-kit" data-pick="kit" role="radio" aria-checked="false">' +
            '<span class="pdp-kitflag">Best value</span>' +
            '<span class="pdp-pick-combo"><img class="pdp-pick-vial" src="np-assets/pep-nobg/' + attr(p.img) + '?v=20260928" alt="" width="70" height="70" loading="lazy"><span class="pdp-pick-plus" aria-hidden="true">+</span><img class="pdp-pick-kitimg" src="' + attr(cat.KIT_IMAGE) + '?v=20260928" alt="' + attr(p.name + ' full kit') + '" width="70" height="70" loading="lazy"></span>' +
            '<span class="pdp-pick-k">Full Kit</span>' +
            '<span class="pdp-pick-p">' + price(variant.kit_price_aud) + '</span>' +
            '<span class="pdp-pick-note">Vial + full reconstitution kit</span>' +
          '</button>' +
        '</div>' +
        '<button type="button" class="pdp-add" data-add data-single="' + attr(singleId) + '" data-kit="' + attr(kitId) + '"' + (soldOut ? ' disabled' : '') + '>' +
          CART_ICON + ' <span class="pdp-add-t">' + (soldOut ? 'Sold out' : 'Add to cart') + '</span> <span class="pdp-add-p">' + (soldOut ? '' : price(variant.price_aud)) + '</span>' +
        '</button>' +
      '</div>'
    );
  }).join('');

  // What's in the Full Kit, rendered as a bordered spec grid (quantity on top,
  // item name below) rather than a bullet list. Last cell spans both columns
  // when the count is odd so there is no empty half-cell.
  const kitItems = ['Your selected research vial'].concat(cfg.KIT_INCLUDES);
  const kitIncludes = '<div class="pdp-kit-grid">' + kitItems.map(function (i, idx) {
    const m = String(i).match(/^\s*(\d+)\s*[x×]\s*(.+)$/i);
    const qty = m ? m[1] : '1';
    const name = m ? m[2] : i;
    const span = (kitItems.length % 2 === 1 && idx === kitItems.length - 1) ? ' pdp-kit-cell-span' : '';
    return '<div class="pdp-kit-cell' + span + '"><span class="k-qty">' + esc(qty) + ' ×</span><span class="k-name">' + esc(name) + '</span></div>';
  }).join('') + '</div>';

  const verifyBlock = cert ? (
    '<div class="pdp-verify">' +
      '<div class="pdp-verify-head">' + SHIELD_ICON + ' <strong>Verified by ' + esc(certs.NOVAGEN_LAB_NAME) + '</strong></div>' +
      '<p>This batch was independently tested. Result <strong data-vb="r">' + esc(cert.result) + '</strong> at <strong data-vb="p">' + esc(cert.purity) + '</strong> purity. Check the certificate yourself on the lab\'s own register.</p>' +
      '<div class="pdp-verify-meta"><span data-vb="b">Batch ' + esc(cert.batch) + '</span><span data-vb="k">Key ' + esc(cert.key) + '</span></div>' +
      '<a class="pdp-verify-btn" data-vb="u" href="' + attr(certs.certUrl(cert)) + '" target="_blank" rel="noopener">View the Certificate of Analysis ' + ARROW + '</a>' +
    '</div>'
  ) : '';

  const faqs = [
    { q: 'Is ' + p.name + ' for human use?', a: 'No. Everything on Peptide Cartel is supplied strictly for laboratory research and educational reference.' },
    (p.noKit
      ? { q: 'Do the tablets need reconstitution or any equipment?', a: 'No. The tablets are ready as they are, with no bacteriostatic water, no mixing and no needles. Each pack is a bottle of 25 tablets' + (p.tabletStrength ? ' at ' + p.tabletStrength + ' each' : '') + ', and you can buy 1, 2 or 3 packs.' }
      : { q: 'How is ' + p.name + ' supplied?', a: 'As a single research vial at your chosen strength. Every batch is independently tested by Novagen with a Certificate of Analysis you can verify before you buy. Reconstitution gear — bacteriostatic water, pins and syringes — is available separately in our Equipment range.' }),
    { q: 'How do I know it is what it says it is?', a: cert ? 'Every batch is tested by ' + certs.NOVAGEN_LAB_NAME + '. This batch passed at ' + cert.purity + ' purity. You can open the certificate on the lab\'s own register from the button above.' : 'Every batch ships with a verifiable Certificate of Analysis.' },
    { q: 'How does shipping work?', a: 'Standard tracked shipping is $' + cfg.SHIPPING.methods[0].priceAud + ' and Express tracked is $' + cfg.SHIPPING.methods[1].priceAud + ' Australia wide, with free Express shipping once your order is over $' + cfg.FREE_SHIPPING.thresholdAud + '.' },
  ];
  const faqJsonLd = { '@context': 'https://schema.org', '@type': 'FAQPage', 'mainEntity': faqs.map(function (f) { return { '@type': 'Question', 'name': f.q, 'acceptedAnswer': { '@type': 'Answer', 'text': f.a } }; }) };
  const breadcrumbJsonLd = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
    { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE + '/' },
    { '@type': 'ListItem', 'position': 2, 'name': 'Shop', 'item': SITE + '/shop-peptides.html' },
    { '@type': 'ListItem', 'position': 3, 'name': p.name, 'item': URL } ] };

  // Product schema: brand, image, description and an AggregateOffer covering the
  // price range (single/kit for vials, pack sizes for oral) so Google can show
  // price + availability. No rating (we never fabricate reviews).
  var _sp = [];
  p.variants.forEach(function (v) { _sp.push(v.price_aud); if (!p.noKit && !NO_KITS) _sp.push(v.kit_price_aud); });
  const productJsonLd = {
    '@context': 'https://schema.org', '@type': 'Product', 'name': p.name,
    'image': [SITE + '/np-assets/pep-nobg/' + p.img],
    'description': DESC,
    'brand': { '@type': 'Brand', 'name': 'Peptide Cartel' },
    'category': p.cat,
    'offers': {
      '@type': 'AggregateOffer', 'priceCurrency': 'AUD',
      'lowPrice': _sp.length ? Math.min.apply(null, _sp) : 0,
      'highPrice': _sp.length ? Math.max.apply(null, _sp) : 0,
      'offerCount': p.variants.length,
      'availability': productSoldOut ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
      'url': URL,
    },
  };

  const faqHtml = faqs.map(function (f) {
    return '<details class="pdp-faq-item"><summary>' + esc(f.q) + '</summary><p>' + esc(f.a) + '</p></details>';
  }).join('');

  // Specifications: an instrument-grade spec table from real product + COA data (no claims, research framing).
  var _strs = p.variants.map(function (v) { return v.strength; }).filter(Boolean);
  const specRows = [
    ['Category', esc(p.cat)],
    ['Format', p.oral ? 'Oral tablets, 25 per pack' : 'Lyophilised research vial'],
    (_strs.length ? [(p.noKit ? 'Pack sizes' : 'Strengths available'), _strs.map(esc).join(', ')] : null),
    (cert ? ['Verified purity', '<span data-vb="p">' + esc(cert.purity) + '</span>'] : null),
    (cert ? ['Independently tested by', esc(certs.NOVAGEN_LAB_NAME)] : null),
    ['Dispatch', 'Same day before 11am AEST'],
    ['Supply', 'Research use only'],
  ].filter(Boolean);
  const specTable = '        <h2>Specifications</h2>\n        <div class="pdp-spec">' +
    specRows.map(function (r) { return '<div class="pdp-spec-row"><span class="pdp-spec-k">' + r[0] + '</span><span class="pdp-spec-v">' + r[1] + '</span></div>'; }).join('') +
    '</div>\n';

  // conversion copy: punchy hook shown first, fuller body behind Read more,
  // blend contents as a subtitle under the name. Falls back to the blurb.
  const copy = PDP_COPY[p.slug] || {};
  const hook = copy.hook || p.blurb;
  const body = copy.body || '';
  // only show the compound chip for blends (a "Contains ..." contents line);
  // single-compound descriptors are too long for the pill.
  const compounds = (copy.compounds && copy.compounds.indexOf('Contains') === 0) ? copy.compounds : '';
  const descHtml =
    (compounds ? '<p class="pdp-compounds">' + esc(compounds) + '</p>\n' : '') +
    '        <div class="pdp-desc"><p class="pdp-hook">' + esc(hook) + '</p>' +
    (body ? '<div class="pdp-more" id="pdpMore" hidden><p>' + esc(body) + '</p></div><button type="button" class="pdp-more-btn" data-pdp-more aria-expanded="false" aria-controls="pdpMore">Read more <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>' : '') +
    '</div>\n';

  // Shown only when Full Kit is selected: spells out exactly what the kit adds so
  // the buyer understands why it costs more. Hidden by default (single vial).
  const kitDescHtml = (p.noKit || NO_KITS) ? '' : (
    '        <div class="pdp-kitdesc" data-kitdesc hidden role="group" aria-live="polite" aria-label="What the Full Kit includes">\n' +
    '          <div class="pdp-kitdesc-h">' + CHECK_ICON + ' Your Full Kit adds everything to reconstitute and dose it</div>\n' +
    '          <ul class="pdp-kitdesc-list">\n' +
    '            <li><span class="kd-q">1 &times;</span> ' + esc(p.name) + ' vial, your chosen strength</li>\n' +
    cfg.KIT_INCLUDES.map(function (i) { var m = String(i).match(/^\s*(\d+)\s*[x×]\s*(.+)$/i); var q = m ? m[1] : '1'; var n = m ? m[2] : i; return '            <li><span class="kd-q">' + esc(q) + ' &times;</span> ' + esc(n) + '</li>\n'; }).join('') +
    '          </ul>\n' +
    '        </div>\n'
  );

  // asset paths from /shop/ need to climb one level
  const A = '';

  // Oral tablets: replace the reconstitution-kit section with what-it-is, an
  // honest oral-vs-injection note, and on-page SEO content (from pdp-copy.json).
  const oral = copy.oral || {};
  function oralBlock(sec) {
    if (!sec) return '';
    return '        <h2>' + esc(sec.title) + '</h2>\n' + (sec.paras || []).map(function (t) { return '        <p>' + esc(t) + '</p>\n'; }).join('');
  }
  // Internal links from the oral page: the injectable form of the same compound,
  // the COAs, the research library and the oral collection. Internal linking is
  // the one thing the content was missing and it helps these pages rank + crawl.
  var injSlug = p.slug.replace(/-oral$/, '');
  var injName = p.name.replace(/ Oral Tablets$/, '');
  var oralRelated = p.oral ? (
    '        <div class="pdp-oral-related">\n' +
    '          <h3>Keep researching</h3>\n' +
    '          <ul>\n' +
    '            <li><a href="shop-' + attr(injSlug) + '.html">' + esc(injName) + ' injectable vials</a></li>\n' +
    '            <li><a href="shop-peptides.html?cat=Oral%20Tablets">All oral peptide tablets</a></li>\n' +
    '            <li><a href="coas.html">Every batch certificate of analysis</a></li>\n' +
    '            <li><a href="peptides.html">The research peptide library</a></li>\n' +
    '          </ul>\n' +
    '        </div>\n'
  ) : '';
  const oralInfoHtml = p.oral ? (
    '        <figure class="pdp-oral-figure"><img src="' + A + 'np-assets/pep-nobg/' + attr(p.img) + '?v=20260928" alt="' + attr(p.name + ', oral peptide tablets') + '" width="1100" height="1100" loading="lazy"></figure>\n' +
    oralBlock(oral.what) +
    oralBlock(oral.bio) +
    ((oral.seo && oral.seo.length) ? ('        <div class="pdp-oral-seo">\n' + (oral.seoTitle ? '          <h2>' + esc(oral.seoTitle) + '</h2>\n' : '') + oral.seo.map(function (s) { var paras = Array.isArray(s.p) ? s.p : [s.p]; return '          <h3>' + esc(s.h) + '</h3>\n' + paras.map(function (t) { return '          <p>' + esc(t) + '</p>\n'; }).join(''); }).join('') + '        </div>\n') : '') +
    oralRelated
  ) : '';

  const html =
    '<!doctype html>\n<html lang="en-AU">\n<head>\n' +
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>' + esc(TITLE) + '</title>\n' +
    '<meta name="description" content="' + attr(DESC) + '">\n' +
    '<link rel="canonical" href="' + URL + '">\n' +
    '<meta name="robots" content="index, follow, max-image-preview:large">\n' +
    '<meta name="theme-color" content="#0b3b3f">\n' +
    '<meta property="og:type" content="product">\n<meta property="og:site_name" content="Peptide Cartel">\n' +
    '<meta property="og:title" content="' + attr(p.name + ' | Peptide Cartel') + '">\n' +
    '<meta property="og:description" content="' + attr(DESC) + '">\n' +
    '<meta property="og:url" content="' + URL + '">\n' +
    '<meta property="og:image" content="' + SITE + '/np-assets/pep-nobg/' + attr(p.img) + '">\n' +
    '<link rel="icon" type="image/png" href="' + A + 'np-assets/mark.png">\n' +
    shared.HEAD_ASSETS +
    '<script type="application/ld+json">' + JSON.stringify(productJsonLd) + '</script>\n' +
    '<script type="application/ld+json">' + JSON.stringify(breadcrumbJsonLd) + '</script>\n' +
    '<script type="application/ld+json">' + JSON.stringify(faqJsonLd) + '</script>\n' +
    '</head>\n<body>\n' +
    shared.header({ enquireMsg: ENQUIRE }) +
    shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Shop', href: 'shop-peptides.html' }, { name: p.name }]) +
    '<main id="main">\n' +
    '  <section class="pdp">\n    <div class="pdp-wrap">\n' +
    '      <div class="pdp-gallery">\n' +
    '        <div class="pdp-hero" data-mode="single"' + ((p.noKit || NO_KITS) ? '' : ' data-has-kit="1"') + '>\n' +
    '          <div class="pdp-hero-item pdp-hero-vial"><img id="pdpHero" src="' + A + 'np-assets/pep-nobg/' + attr(p.img) + '?v=20260928" alt="' + attr(p.name) + ' research vial" width="760" height="1000"></div>\n' +
    ((p.noKit || NO_KITS) ? '' :
    '          <span class="pdp-hero-plus" aria-hidden="true">+</span>\n' +
    '          <div class="pdp-hero-item pdp-hero-kit"><img src="' + A + attr(cat.KIT_IMAGE) + '?v=20260928" alt="' + attr(p.name + ' Full Kit: reusable dosing pen, bacteriostatic water, needles and thermal carry case') + '" width="1100" height="1005" loading="lazy"></div>\n') +
    '        </div>\n' +
    '      </div>\n' +
    '      <div class="pdp-buy" data-slug="' + attr(p.slug) + '">\n' +
    '        <span class="pdp-cat">' + esc(p.cat) + '</span>\n' +
    '        <h1 class="pdp-name">' + esc(p.name) + '</h1>\n' +
    '        <div class="pdp-rating" data-nova-review-strip data-target="#reviews" style="display:none"></div>\n' +
    '        ' + descHtml +
    (cert ? '        <a class="pdp-verify-chip" data-vb="u" href="' + attr(certs.certUrl(cert)) + '" target="_blank" rel="noopener">' + SHIELD_ICON + ' Verified <span data-vb="p">' + esc(cert.purity) + '</span> by ' + esc(certs.NOVAGEN_LAB_NAME) + '</a>\n' : '') +
    (hasStrengths ? '        <div class="pdp-field"><span class="pdp-label">' + (p.noKit ? 'Pack size' : 'Strength') + '</span>' + strChips + '</div>\n' : '') +
    '        <div class="pdp-optblocks">' + optBlocks + '</div>\n' +
    kitDescHtml +
    (p.noKit ? '' : '        <div class="pdp-upsell" data-upsell></div>\n') +
    '        <ul class="pdp-trust">\n' +
    '          <li>' + SHIELD_ICON + ' Batch-tested, verifiable COA</li>\n' +
    '          <li>' + CHECK_ICON + ' Same day dispatch before 11am</li>\n' +
    '          <li>' + CHECK_ICON + ' Free Express shipping over $' + cfg.FREE_SHIPPING.thresholdAud + '</li>\n' +
    (p.noKit
      ? '          <li>' + CHECK_ICON + ' Better price per pack on 2 and 3 packs</li>\n'
      : '          <li>' + CHECK_ICON + ' Independent Novagen lab testing on every batch</li>\n') +
    '        </ul>\n' +
    '        <p class="pdp-ruo">Research use only.</p>\n' +
    '      </div>\n' +
    '    </div>\n' +
    '  </section>\n\n' +
    '  <section class="pdp-info">\n    <div class="pdp-info-wrap">\n' +
    '      <div class="pdp-info-main">\n' +
    specTable +
    (p.oral ? oralInfoHtml : (NO_KITS ? (
    '        <h2>What you get</h2>\n' +
    '        <p>Supplied as a single research vial of ' + esc(p.name) + ' at your chosen strength. Every batch is independently tested by Novagen, with a Certificate of Analysis you can verify before you buy. Reconstitution gear — bacteriostatic water, pins and syringes — is available in <a href="equipment.html">Equipment</a>.</p>\n'
    ) : (
    '        <h2>The Full Kit</h2>\n' +
    '        <figure class="pdp-kit-figure"><img src="' + A + attr(cat.KIT_IMAGE) + '?v=20260928" alt="' + attr(p.name + ' Full Kit contents: reusable dosing pen, bacteriostatic water, needles and thermal carry case') + '" width="1100" height="1100" loading="lazy"></figure>\n' +
    '        <p>Choose the Full Kit and your ' + esc(p.name) + ' arrives ready to reconstitute, with everything you need in one box:</p>\n' +
    '        ' + kitIncludes + '\n'))) +
    verifyBlock + '\n' +
    '        <h2>Frequently asked</h2>\n' +
    '        <div class="pdp-faqs">' + faqHtml + '</div>\n' +
    '      </div>\n' +
    '    </div>\n' +
    '  </section>\n' +
    '  <section class="pdp-info"><div class="pdp-info-wrap"><div class="pdp-info-main">\n' +
    '    <div data-nova-reviews data-hide-empty="false" data-nova-product-name="' + attr(p.name) + '"></div>\n' +
    '  </div></div></section>\n' +
    '  <div class="pdp-sticky" id="pdpSticky" hidden aria-hidden="true">\n' +
    '    <div class="pdp-sticky-in">\n' +
    '      <img id="pdpStickyImg" src="' + A + 'np-assets/pep-nobg/' + attr(p.img) + '?v=20260928" alt="" width="40" height="40">\n' +
    '      <div class="pdp-sticky-t"><b>' + esc(p.name) + '</b><span id="pdpStickySel"></span></div>\n' +
    '      <button type="button" class="pdp-sticky-add" id="pdpStickyAdd">' + CART_ICON + ' Add <span id="pdpStickyP"></span></button>\n' +
    '    </div>\n' +
    '  </div>\n' +
    '</main>\n' +
    shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
    shared.SITE_JS +
    '<script>\n(function(){\n' +
    '  var buy=document.querySelector(".pdp-buy"); if(!buy) return;\n' +
    '  var heroWrap=document.querySelector(".pdp-hero");\n' +
    '  var vialSrc="' + A + 'np-assets/pep-nobg/' + attr(p.img) + '?v=20260928", kitSrc="' + A + attr(cat.KIT_IMAGE) + '?v=20260928";\n' +
    '  var mode="single";\n' +
    // Certificates per strength, present only when they actually differ. A strength
    // filled from its own lot has its own COA, and showing the previous strength's
    // batch and key against it would point a customer at a certificate for material
    // they are not buying.
    '  var CERTS=' + JSON.stringify(certsVary ? certByStrength : {}) + ';\n' +
    '  function swapCert(str){\n' +
    '    var c=CERTS[str]; if(!c) return;\n' +
    '    [].forEach.call(document.querySelectorAll("[data-vb]"), function(el){\n' +
    '      var f=el.getAttribute("data-vb");\n' +
    '      if(f==="r") el.textContent=c.r;\n' +
    '      else if(f==="p") el.textContent=c.p;\n' +
    '      else if(f==="b") el.textContent="Batch "+c.b;\n' +
    '      else if(f==="k") el.textContent="Key "+c.k;\n' +
    '      else if(f==="u") el.setAttribute("href", c.u);\n' +
    '    });\n' +
    '  }\n' +
    '  // single source of truth: apply Single Vial / Full Kit to picks, add target+price, hero composite, kit contents and thumbs together\n' +
    '  function setMode(kind){\n' +
    '    mode = kind==="kit" ? "kit" : "single";\n' +
    '    var block=buy.querySelector(".pdp-optblock:not([hidden])");\n' +
    '    if(block){\n' +
    '      var pick=block.querySelector(".pdp-pick[data-pick=\\""+mode+"\\"]");\n' +
    '      [].forEach.call(block.querySelectorAll(".pdp-pick"), function(b){ var on=b===pick; b.classList.toggle("active",on); b.setAttribute("aria-checked",on?"true":"false"); });\n' +
    '      var add=block.querySelector(".pdp-add");\n' +
    '      if(add){ add.setAttribute("data-kind", mode); var pe=pick&&pick.querySelector(".pdp-pick-p"); var ap=add.querySelector(".pdp-add-p"); if(pe&&ap) ap.textContent=pe.textContent; }\n' +
    '    }\n' +
    '    if(heroWrap&&heroWrap.getAttribute("data-has-kit")) heroWrap.setAttribute("data-mode", mode);\n' +
    '    [].forEach.call(document.querySelectorAll("[data-kitdesc]"), function(k){ k.hidden = mode!=="kit"; });\n' +
    '  }\n' +
    '  // strength -> show matching option block, keep the single/kit choice\n' +
    '  buy.addEventListener("click", function(e){\n' +
    '    var s=e.target.closest && e.target.closest(".pdp-str"); if(!s) return;\n' +
    '    var str=s.getAttribute("data-str");\n' +
    '    [].forEach.call(buy.querySelectorAll(".pdp-str"), function(b){ var on=b===s; b.classList.toggle("active",on); b.setAttribute("aria-pressed",on?"true":"false"); });\n' +
    '    [].forEach.call(buy.querySelectorAll(".pdp-optblock"), function(r){ r.hidden = r.getAttribute("data-str")!==str; });\n' +
    '    setMode(mode); swapCert(str);\n' +
    '  });\n' +
    '  // single vs kit pick\n' +
    '  buy.addEventListener("click", function(e){\n' +
    '    var pick=e.target.closest && e.target.closest(".pdp-pick"); if(!pick) return;\n' +
    '    setMode(pick.getAttribute("data-pick"));\n' +
    '  });\n' +
    '  // sticky mobile add-to-cart bar (mirrors the live selection, reveals when the in-flow Add scrolls away)\n' +
    '  var sticky=document.getElementById("pdpSticky"), sSel=document.getElementById("pdpStickySel"), sP=document.getElementById("pdpStickyP"), sImg=document.getElementById("pdpStickyImg"), sAdd=document.getElementById("pdpStickyAdd");\n' +
    '  function activeBlock(){ return buy.querySelector(".pdp-optblock:not([hidden])"); }\n' +
    '  function syncSticky(){ var b=activeBlock(); if(!b||!sticky) return; var add=b.querySelector(".pdp-add"); var kind=add.getAttribute("data-kind")||"single"; var se=buy.querySelector(".pdp-str.active"); var str=se?se.textContent.trim():""; var pe=add.querySelector(".pdp-add-p"); if(sSel) sSel.textContent=(str?str+" \\u00b7 ":"")+(kind==="kit"?"Full Kit":"Single Vial"); if(sP) sP.textContent=pe?pe.textContent:""; if(sImg) sImg.src=(kind==="kit"?kitSrc:vialSrc); if(sAdd) sAdd.disabled=!!add.disabled; }\n' +
    '  buy.addEventListener("click", function(){ setTimeout(syncSticky,0); });\n' +
    '  if(sAdd) sAdd.addEventListener("click", function(){ var b=activeBlock(); var add=b&&b.querySelector(".pdp-add"); if(add&&!add.disabled) add.click(); });\n' +
    '  function updateSticky(){ if(!sticky) return; var b=activeBlock(); var add=b&&b.querySelector(".pdp-add"); if(!add){ sticky.hidden=true; return; } var rr=add.getBoundingClientRect(); var show=rr.bottom<70; sticky.hidden=!show; sticky.setAttribute("aria-hidden", show?"false":"true"); }\n' +
    '  window.addEventListener("scroll", updateSticky, {passive:true}); window.addEventListener("resize", updateSticky);\n' +
    '  syncSticky(); updateSticky();\n' +
    '  // read more: reveal the fuller description in place\n' +
    '  var moreBtn=document.querySelector("[data-pdp-more]"), moreBox=document.getElementById("pdpMore");\n' +
    '  if(moreBtn&&moreBox){ moreBtn.addEventListener("click", function(){ var open=moreBox.hasAttribute("hidden"); if(open){ moreBox.removeAttribute("hidden"); } else { moreBox.setAttribute("hidden",""); } moreBtn.setAttribute("aria-expanded", open?"true":"false"); moreBtn.classList.toggle("is-open", open); moreBtn.firstChild.textContent = open?"Read less ":"Read more "; }); }\n' +
    '})();\n</script>\n' +
    '</body>\n</html>\n';
  return html;
}

function buildPdps() {
  let n = 0;
  cat.PRODUCTS.forEach(function (p) {
    fs.writeFileSync(path.join(__dirname, 'shop-' + p.slug + '.html'), pdp(p));
    n++;
  });
  return n;
}

/* ---------------------------------------------------------------- checkout + success (shells filled by checkout.js) */
function buildCheckout() {
  const URL = SITE + '/checkout.html';
  const html =
    '<!doctype html>\n<html lang="en-AU">\n<head>\n' +
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>Checkout | Peptide Cartel</title>\n' +
    '<meta name="description" content="Complete your Peptide Cartel research order.">\n' +
    '<link rel="canonical" href="' + URL + '">\n' +
    '<meta name="robots" content="noindex, nofollow">\n' +
    '<meta name="theme-color" content="#0b3b3f">\n' +
    '<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
    shared.HEAD_ASSETS +
    '</head>\n<body>\n' +
    shared.header({ enquireMsg: ENQUIRE }) +
    '<main id="main">\n' +
    '  <section class="co">\n    <div class="co-wrap">\n' +
    '      <h1 class="co-h1">Checkout</h1>\n' +
    (cfg.GIVEAWAY && cfg.GIVEAWAY.active ?
    '      <a class="gw-join" href="giveaway.html" style="margin:0 0 20px"><span class="gw-join-in"><span class="ic"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8"/><path d="M2 7h20v5H2z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7Z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7Z"/></svg></span><span class="tx"><strong>You are in our monthly ' + (cfg.GIVEAWAY.prizeLabel || '$500') + ' giveaway</strong><span>Every peptide in this order earns tickets, 1 per vial and 2 per Full Kit. Watch the live wheel and join the community.</span></span><span class="go">See the wheel</span></span></a>\n' : '') +
    '      <div class="co-grid">\n' +
    '        <form id="coForm" class="co-form" novalidate>\n' +
    '          <section class="co-sec">\n' +
    '            <h2>Delivery details</h2>\n' +
    '            <div class="co-fields">\n' +
    '              <div class="co-f co-f-2"><label for="co-name">Full name *</label><input id="co-name" name="name" autocomplete="name" required></div>\n' +
    '              <div class="co-f"><label for="co-email">Email *</label><input id="co-email" name="email" type="email" autocomplete="email" required></div>\n' +
    '              <div class="co-f"><label for="co-phone">Phone (for WhatsApp updates)</label><input id="co-phone" name="phone" type="tel" autocomplete="tel"></div>\n' +
    '              <div class="co-f co-f-2"><label for="co-address">Street address *</label><input id="co-address" name="address" autocomplete="street-address" required></div>\n' +
    '              <div class="co-f"><label for="co-suburb">Suburb *</label><input id="co-suburb" name="suburb" autocomplete="address-level2" required></div>\n' +
    '              <div class="co-f co-f-split"><div><label for="co-state">State *</label><select id="co-state" name="state" required><option value="">Select</option><option>NSW</option><option>VIC</option><option>QLD</option><option>WA</option><option>SA</option><option>TAS</option><option>ACT</option><option>NT</option></select></div>' +
    '<div><label for="co-postcode">Postcode *</label><input id="co-postcode" name="postcode" inputmode="numeric" autocomplete="postal-code" required></div></div>\n' +
    (cfg.GIVEAWAY && cfg.GIVEAWAY.active ?
    '              <div class="co-f co-f-2"><label for="co-gwhandle">Giveaway display name (optional)</label><input id="co-gwhandle" name="giveawayHandle" maxlength="24" placeholder="Shown on the live giveaway wheel, e.g. AlphaWolf"></div>\n' : '') +
    '            </div>\n' +
    '          </section>\n' +
    '          <section class="co-sec">\n' +
    '            <h2>Shipping</h2>\n' +
    '            <div id="coShip" class="co-ship"></div>\n' +
    '          </section>\n' +
    '          <section class="co-sec">\n' +
    '            <h2>Payment</h2>\n' +
    '            <div class="co-pay">\n' +
    '              <div class="co-pay-head">' + '<span class="co-pay-badge">PayID or bank transfer</span>' + '<span>PayID is fastest, no BSB needed. Verified before dispatch.</span></div>\n' +
    '              <div class="co-why"><strong>Why bank transfer?</strong> PayID takes about thirty seconds and needs no BSB. There are no processing fees, which keeps our prices lower, and your order is reserved the moment you place it and dispatched the same business day the payment lands.</div>\n' +
    '              <div id="coBank" class="co-bank"></div>\n' +
    '              <p class="co-note">Placing your order does not charge you. You get the bank details and a reference to complete the transfer, then confirm on WhatsApp so we dispatch right away.</p>\n' +
    '            </div>\n' +
    '          </section>\n' +
    '          <div class="co-trust">' +
    '<span class="co-trust-i">' + LOCK_ICON + ' Secure SSL checkout</span>' +
    '<span class="co-trust-i">' + SHIELD_ICON + ' Novagen lab-verified</span>' +
    '<span class="co-trust-i">' + TRUCK_ICON + ' Same day dispatch before 11am</span>' +
    '<span class="co-trust-i">' + CHECK_ICON + ' Lost or damaged, we replace it</span>' +
    '<span class="co-trust-i">' + TRUCK_ICON + ' Plain, insulated packaging</span>' +
    '<span class="co-trust-i">🇦🇺 Australian owned</span>' +
    '</div>\n' +
    '          <p id="coError" class="co-error" role="alert" hidden></p>\n' +
    '          <button type="submit" id="coSubmit" class="co-submit">Place order &middot; <span id="coSubmitTotal"></span></button>\n' +
    '          <p class="co-secure">' + LOCK_ICON + ' Secured with 256-bit SSL encryption. Your details are never shared.</p>\n' +
    '        </form>\n' +
    '        <aside class="co-summary" id="coSummary" aria-label="Order summary"></aside>\n' +
    '      </div>\n' +
    '      <section class="co-faqs">\n' +
    '        <h2>Frequently asked</h2>\n' +
    '        <div class="co-faqs-list">' +
    CHECKOUT_FAQS.map(function (f) { return '<details class="co-faq-item"><summary>' + esc(f.q) + '</summary><p>' + esc(f.a) + '</p></details>'; }).join('') +
    '</div>\n' +
    '      </section>\n' +
    '    </div>\n  </section>\n' +
    '</main>\n' +
    shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
    '<script src="np-assets/checkout.js?v=' + shared.COMMERCE_V + '" defer></script>\n' +
    shared.SITE_JS +
    '</body>\n</html>\n';
  fs.writeFileSync(path.join(__dirname, 'checkout.html'), html);

  const success =
    '<!doctype html>\n<html lang="en-AU">\n<head>\n' +
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>Order received | Peptide Cartel</title>\n' +
    '<meta name="robots" content="noindex, nofollow">\n' +
    '<meta name="theme-color" content="#0b3b3f">\n' +
    '<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
    shared.HEAD_ASSETS +
    '</head>\n<body>\n' +
    shared.header({ enquireMsg: ENQUIRE }) +
    '<main id="main">\n  <section class="cos">\n    <div id="cosCard" class="cos-card"></div>\n  </section>\n</main>\n' +
    shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
    '<script src="np-assets/checkout.js?v=' + shared.COMMERCE_V + '" defer></script>\n' +
    shared.SITE_JS +
    '</body>\n</html>\n';
  fs.writeFileSync(path.join(__dirname, 'checkout-success.html'), success);
  return 2;
}

/* ---------------------------------------------------------------- View All COAs page */
function buildCoasPage() {
  const SLUG = 'coas.html';
  const URL = SITE + '/' + SLUG;
  const TITLE = 'View All Certificates of Analysis | Novagen Verified | Peptide Cartel';
  const DESC = 'Every Peptide Cartel batch is independently tested by Novagen Analytical Labs. Browse and verify the Certificate of Analysis for every research compound on the lab\'s own register.';
  const items = cat.PRODUCTS.map(function (p) { const c = certs.certFor(p.certName); return c ? { p: p, c: c } : null; }).filter(Boolean);
  const cards = items.map(function (it) {
    const p = it.p, c = it.c;
    return '<article class="coa-card">' +
      '<div class="coa-top"><img src="np-assets/pep-nobg/' + attr(p.img) + '?v=20260928" alt="" width="48" height="48" loading="lazy">' +
        '<div class="coa-id"><h3>' + esc(p.name) + '</h3><span class="coa-cat">' + esc(p.cat) + '</span></div>' +
        '<span class="coa-pass">' + SHIELD_ICON + ' ' + esc(c.result) + '</span></div>' +
      '<div class="coa-meta"><span>Batch <b>' + esc(c.batch) + '</b></span><span>Purity <b>' + esc(c.purity) + '</b></span></div>' +
      '<div class="coa-keyrow"><code class="coa-key">' + esc(c.key) + '</code><button type="button" class="coa-copy" data-key="' + attr(c.key) + '">Copy key</button></div>' +
      '<a class="coa-verify" href="' + attr(certs.certUrl(c)) + '" target="_blank" rel="noopener">View certificate on Novagen ' + ARROW + '</a>' +
    '</article>';
  }).join('\n');
  const jsonld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
    { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE + '/' },
    { '@type': 'ListItem', 'position': 2, 'name': 'View All COAs', 'item': URL } ] };
  const html =
    '<!doctype html>\n<html lang="en-AU">\n<head>\n' +
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>' + esc(TITLE) + '</title>\n' +
    '<meta name="description" content="' + attr(DESC) + '">\n' +
    '<link rel="canonical" href="' + URL + '">\n' +
    '<meta name="robots" content="index, follow, max-image-preview:large">\n' +
    '<meta name="theme-color" content="#0b3b3f">\n' +
    '<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
    shared.HEAD_ASSETS +
    '<script type="application/ld+json">' + JSON.stringify(jsonld) + '</script>\n' +
    '</head>\n<body>\n' +
    shared.header({ enquireMsg: ENQUIRE }) +
    shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'View All COAs' }]) +
    '<main id="main">\n' +
    '  <section class="coa-hero"><div class="wrap">\n' +
    '    <div class="sp-eyebrow">' + SHIELD_ICON + ' Novagen verified</div>\n' +
    '    <h1>Every batch, independently tested</h1>\n' +
    '    <p class="lead">We do not ask you to take our word for it. Every research compound we supply is tested by <b>' + esc(certs.NOVAGEN_LAB_NAME) + '</b>, and the proof lives on the lab\'s own register, not ours. Copy any key below and check it yourself, or open the certificate directly.</p>\n' +
    '  </div></section>\n\n' +
    '  <section class="coa-wrap"><div class="coa-grid">\n' + cards + '\n  </div></section>\n\n' +
    '  <section class="sp-help"><div class="wrap" style="max-width:var(--maxw);"><div class="sp-help-card">\n' +
    '    <h2>Ready when you are</h2>\n' +
    '    <p>Every product in the shop links to its own certificate. Browse the range and add to cart.</p>\n' +
    '    <a class="sp-help-wa" href="shop-peptides.html" style="background:#fff;color:var(--navy);">Shop all peptides ' + ARROW + '</a>\n' +
    '  </div></div></section>\n' +
    '</main>\n' +
    shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
    shared.SITE_JS +
    '</body>\n</html>\n';
  fs.writeFileSync(path.join(__dirname, SLUG), html);
  return items.length;
}

/* ---------------------------------------------------------------- homepage featured
   Inject the real, interactive product cards (top 8) between the markers in
   index.html so the homepage uses the SAME cards as the shop (cart.js drives
   them). Runs each build so prices/stock stay in sync. */
function buildHomepageFeatured() {
  const slugs = cfg.FEATURED_ORDER.slice(0, 8);
  const cards = slugs.map(function (slug) { const p = cat.productBySlug(slug); return p ? card(p) : ''; }).filter(Boolean).join('\n');
  const idx = path.join(__dirname, 'index.html');
  let html;
  try { html = fs.readFileSync(idx, 'utf8'); } catch (e) { return 0; }
  const START = '<!-- FEATURED:START -->', END = '<!-- FEATURED:END -->';
  const i = html.indexOf(START), j = html.indexOf(END);
  if (i < 0 || j < 0 || j < i) return 0;
  const replacement = START + '\n      <div class="shopall-grid" id="shopallFeatured">\n' + cards + '\n      </div>\n      ' + END;
  html = html.slice(0, i) + replacement + html.slice(j + END.length);
  fs.writeFileSync(idx, html);
  return slugs.length;
}

/* ---------------------------------------------------------------- run */
const vCount = buildShopData();
const shopLen = buildShopPage();
const pdpCount = buildPdps();
const coCount = buildCheckout();
const coaCount = buildCoasPage();
const featCount = buildHomepageFeatured();
console.log('build-commerce: shop-data.js (' + vCount + ' variants), shop-peptides.html (' + shopLen + ' bytes), ' + pdpCount + ' PDPs, ' + coCount + ' checkout pages, coas.html (' + coaCount + ' COAs), homepage featured (' + featCount + ' cards).');
