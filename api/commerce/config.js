/* =====================================================================
   api/commerce/config.js: the single money-maths + commerce config for
   Peptide Cartel. Required by the build scripts (to render the storefront),
   by the browser cart (a generated mirror in np-assets), and by the order
   API (POST /api/order reprices with THIS file so a total can never be
   trusted from the client). All money in integer cents.

   Ported from the live Pepology checkout, trimmed to Nova's model:
     - Bank transfer only (no crypto). One flat, verified-by-hand rail.
     - Stack & Save: 10% off once the cart holds 2+ units.
     - Free Express shipping over $250, otherwise $10 Australia wide.

   Lives under api/ so server.js's static handler never serves it (the
   api/ prefix is denied). Build scripts require it as ./api/commerce/config.
   ===================================================================== */
'use strict';

/* Stack & Save: graduated multi-vial incentive. The discount is counted and
   applied on PEPTIDE VIALS ONLY (a single vial or a peptide Full Kit). Bacterio-
   static water, the standalone Full Kit add-on and the whole Equipment range are
   all cat 'Equipment' and never count toward the tier nor get discounted.
   Tiers by vial count: 2 -> 10%, 3 -> 15%, 4+ -> 20% (the cap at maxVials).
   ONE table lives here; the client cart (np-assets/cart.js) mirrors it from the
   shop-data config, so the drawer nudge and the server charge can never drift. */
const STACK_SAVE = {
  enabled: false, // Peptide Cartel: Stack & Save removed per retailer brief. Flat line prices in cart.
  label: 'Stack & Save',
  maxVials: 4, // 4 vials reaches the top tier; more vials stay at the cap
  tiers: [
    { vials: 2, percentOff: 10 },
    { vials: 3, percentOff: 15 },
    { vials: 4, percentOff: 20 },
  ],
};

/* Resolve a peptide-vial count to the active discount and, until the cap, the
   next tier (how many more vials unlock it, and at what percent). The client
   nudge mirrors this exact shape. count < first tier => 0% and next is tier 1. */
function stackTier(vialCount) {
  const n = Math.max(0, Math.floor(Number(vialCount) || 0));
  const tiers = (STACK_SAVE.enabled && STACK_SAVE.tiers) || [];
  let percentOff = 0;
  for (let i = 0; i < tiers.length; i++) { if (n >= tiers[i].vials) percentOff = tiers[i].percentOff; }
  let next = null;
  for (let i = 0; i < tiers.length; i++) {
    if (tiers[i].vials > n) { next = { vials: tiers[i].vials, addVials: tiers[i].vials - n, percentOff: tiers[i].percentOff }; break; }
  }
  return { percentOff: percentOff, next: next, atMax: !next && percentOff > 0 };
}

/* Promo code. ONE code, validated here (server-authoritative) and mirrored by
   the client cart for display. "deevip" gives free Express shipping on any order
   plus an extra 5% on top of whatever Stack & Save tier is active (so 1 vial =>
   5%, 2 => 15%, 3 => 20%, 4+ => 25%). The extra percent only applies when there
   is at least one stackable peptide vial; the free shipping applies to any order. */
const PROMO = {
  code: 'deevip',
  extraStackPercent: 5,
  freeShipping: true,
  label: 'DEEVIP',
  affiliate: true, // sticky: locks to the customer's email, auto-applies on every reorder (D's commission)
};
// NICKCEO: free Express shipping + ONE free Bacteriostatic Water 3ml. The free bac
// water only applies when the cart holds a qualifying peptide vial or Full Kit
// (freeBacWaterNeedsVial) so nobody can grab a free water on its own.
const PROMO_NICK = {
  code: 'nickceo',
  extraStackPercent: 0,
  freeShipping: true,
  freeBacWater: true,
  freeBacWaterNeedsVial: true,
  label: 'NICKCEO',
  affiliate: true, // sticky: locks to the customer's email, auto-applies on every reorder (Nick's commission)
};
// JOEYVIP: free Express Priority shipping + 5 extra entries into the monthly
// giveaway. The 5 bonus tickets are credited once the order is marked paid (same
// gate as the order's own tickets), via giveaway.grantBonus from the order route.
const PROMO_JOEY = {
  code: 'joeyvip',
  extraStackPercent: 0,
  freeShipping: true,
  giveawayBonusTickets: 5,
  label: 'JOEYVIP',
};
// Every static, reusable promo code lives here. Single-use review/giveaway codes
// are separate (api/lib/reviewCodes.js) and come in as a promoOverride.
// Peptide Cartel: Nova's affiliate/commission codes (DEEVIP/NICKCEO/JOEYVIP)
// removed — they auto-paid Nova's affiliates and must not run on the retailer's
// store. Add the retailer's own codes here if/when wanted.
// VIP20: a public 20%-off-total-cart code (wholeCart => the percent comes off the
// whole merchandise subtotal, works on any product, no vial requirement). Not an
// affiliate code, so it never sticks to an email or pays a commission.
const PROMO_VIP20 = {
  code: 'vip20',
  wholeCart: true,
  extraStackPercent: 20,
  label: 'VIP20',
};
const PROMOS = [PROMO_VIP20];
// The product made free by a freeBacWater promo (the standard 3ml bac water).
const FREE_BAC_WATER_ID = 'bacteriostatic-water-3ml';
// ALWAYS-free gift: one 3ml reconstitution needle per SINGLE peptide vial (never
// Full Kits, which already include reconstitution gear). No promo code required;
// shown in the cart as $10 struck through -> Free.
const FREE_RECON_NEEDLE_ID = '3ml-reconstitution-needle';
function normalizeCode(code) { return String(code || '').trim().toLowerCase(); }
function resolvePromo(code) { const c = normalizeCode(code); return PROMOS.find(function (p) { return p.code === c; }) || null; }
function promoValid(code) { return !!resolvePromo(code); }
// Affiliate/commission codes are the ones that "stick" to a customer (DEEVIP,
// NICKCEO). Resolve/test a code's affiliate status so the order route knows
// which codes to lock to an email and auto-apply on every reorder.
function isAffiliateCode(code) { const p = resolvePromo(code); return !!(p && p.affiliate); }

/* Free shipping incentive, shown as the cart progress bar and the top banner.
   Measured against the POST-discount merchandise total, so the order must reach
   the threshold on what the customer actually pays for the goods. */
const FREE_SHIPPING = {
  enabled: true,
  thresholdAud: 250,
  label: 'Free Express shipping',
};

/* Paid shipping below the free threshold. Nova ships one flat Express rate
   Australia wide; at or above FREE_SHIPPING.thresholdAud it prices to $0, which
   is the "Free Express shipping over $250" promise. Applied server-side in
   /api/order via priceCart, never trusted from the client. */
const SHIPPING = {
  enabled: true,
  freeThresholdAud: FREE_SHIPPING.thresholdAud, // single source of truth
  defaultMethod: 'standard',
  methods: [
    { key: 'standard', label: 'Standard Tracked Shipping', priceAud: 10, eta: '3 to 7 business days' },
    { key: 'express', label: 'Express Tracked Shipping', priceAud: 20, eta: '1 to 4 business days' },
  ],
};

/* Bank transfer account. THE single source of truth for every bank string on
   the site (checkout summary + success screen). Nothing here is a claim about a
   product; changing a bank detail happens here and only here.
   bankName is optional: when empty the "Bank" row is hidden. */
// Peptide Cartel bank account (supplied by Josh 2026-10-28). Single source of
// truth for every bank string on the site (checkout + success screen).
const BANK = {
  accountName: 'Mike T Gar',
  bsb: '923100',
  accountNumber: '321169098',
  bankName: '',
  payid: '0420 744 532',
};

/* Shown under the bank details on the checkout and success screen. */
const VERIFY_NOTE =
  'Orders are processed only after payment is verified. Processing time is 1 to 2 business days.';

/* Cart/PDP upsells. Both ids also exist in the catalogue so the order API can
   reprice them. Shown in the cart when the cart holds a single vial with no kit
   (so the customer has a vial but nothing to reconstitute it with). */
const UPSELL = {
  id: 'bacteriostatic-water-3ml',
  name: 'Bacteriostatic Water 3ml',
  blurb: 'The solvent for reconstituting your peptides.',
  img: 'np-assets/pep/bacteriostatic-water-3ml.png',
};

/* The standalone Full Reconstitution Kit, offered in the cart at a flat $95 for
   anyone who added a single vial without the kit. Contents in KIT_INCLUDES. */
const FULL_KIT = {
  id: 'full-kit-addon',
  name: 'Full Reconstitution Kit',
  blurb: 'Everything to reconstitute and dose your vial, in one thermal case.',
  img: 'np-assets/pep/full-kit-penkit.jpg',
  // Anchor price: the kit is valued at $115 but sells for $95 as an add-on, to
  // inspire the purchase. The charged price ($95) still lives in the catalogue.
  valueAud: 115,
};

/* Merchandising order for the featured hero row (shop grid top + homepage
   tiles). Pinned first in THIS order regardless of stock; the rest of the grid
   follows with sold-out products sunk to the bottom. */
const FEATURED_ORDER = [
  'kpv-oral',
  'klow', 'retatrutide', 'tirzepatide', 'wolverine-stack',
  'tesamorelin', 'nad-plus', 'glow', 'tb-500', 'bpc-157',
];

/* The Pen Refill Kit: $10 refill consumables for anyone who already owns a Full
   Pen Kit and is refilling for their next round. Contents in REFILL_INCLUDES. */
const REFILL_KIT = {
  id: 'pen-refill-pack',
  name: 'Pen Refill Kit',
  blurb: 'Refill consumables for your next round, if you already have the full pen kit.',
  img: 'np-assets/pep/pen-refill-pack.jpg',
  note: 'Everything you need to reconstitute and prep your next vial in one go: bacteriostatic water, pins and syringes.',
};
const REFILL_INCLUDES = [
  '10 x Pen Needle Heads',
  '1 x 3ml Reconstitution Needle',
  '1 x 3ml Sterile Pen Cartridge',
  '1 x Venting Needle',
];

/* Exactly what ships in the Full Kit (and the standalone kit upsell). */
const KIT_INCLUDES = [
  '1 x Reusable Aluminium Dosing Pen',
  '4 x Starting Needle Heads',
  '1 x 3ml Pen Cartridge',
  '4 x Alcohol Prep Pads',
  '1 x 3ml Reconstitution Needle',
  '1 x 3ml Bacteriostatic Peptide Mixing Water',
  '1 x Venting Needle',
  '1 x Thermal Pen Carry Case',
];

/* Community giveaway. The single source of truth for the prize, the month that
   orders earn entries in (Brisbane year-month), and the draw moment. Entries are
   DERIVED from the order store (1 per order placed this month) plus free-route
   bonus entries; nothing here grants an entry by itself. prizeCents drives the
   fixed-amount coupon minted for the winner at draw time. */
const GIVEAWAY = {
  active: false, // Peptide Cartel: no giveaway feature. Hides cart tickets + checkout banner.
  title: 'Community Giveaway',
  prizeLabel: '$500 store credit',
  prizeCents: 50000,
  // Orders placed within this Brisbane calendar month earn entries.
  monthKey: '2026-10',
  monthLabel: 'October 2026',
  // When the wheel is spun (Brisbane). Shown as a countdown on the page.
  drawAtISO: '2026-10-31T09:00:00+10:00',
  // Entries are earned per peptide vial in an order: a single vial is 1 entry,
  // a Full Kit vial is 2. Equipment, bac water, the standalone kit add-on and
  // oral tablets earn nothing (they are not peptide vials).
  // Tickets only count once the order's payment is VERIFIED (the operator marks
  // it Paid on the dashboard, which is when the WhatsApp confirmation is sent).
  // An order reference is minted at checkout before the bank transfer clears, so
  // without this someone could earn tickets without ever paying.
  requirePaidOrder: true,
  entriesPerVial: 1,
  entriesPerKit: 2,
  entriesPerTablet: 1,
  // Big-order bonus: an order whose peptide subtotal is over this amount earns
  // DOUBLE tickets for that order (the 2x applies to the order's vial/kit tickets,
  // not to free-route bonus entries). Measured on the peptide (stackable) subtotal
  // before discounts, so the Stack & Save discount never drops an order under it.
  bigOrderThresholdCents: 35000,
  bigOrderMultiplier: 2,
  couponTtlDays: 60,
  // Only entrants with a display name appear on the public wheel/board and are
  // drawn (keeps the wheel clean and honest: what you see is what can win). Buyers
  // without a display name are nudged to add one (checkout field or the claim form).
  namedOnly: true,
  // Daily promotional seed entrants so the wheel always looks active. A fresh set
  // of minNames..maxNames names (each minTickets..maxTickets tickets) is chosen
  // deterministically per Brisbane day: it stays stable all day, then rotates the
  // next morning. SAFETY: seeds are automatically switched OFF on the draw day, so
  // the real live draw only contains genuine entrants and no seed can ever win.
  dailySeed: {
    enabled: true,
    // Accumulation starts here with initialNames, then +(minNames..maxNames) each
    // following day. Set startDateKey to "today" to reset the running total.
    startDateKey: '2026-10-07',
    initialNames: 11,
    minNames: 5, maxNames: 5,
    minTickets: 1, maxTickets: 5,
    // Common South American + Australian first names only (not too unusual).
    names: [
      'Mateo', 'Santiago', 'Valentina', 'Camila', 'Diego', 'Sofia', 'Lucas', 'Isabella',
      'Thiago', 'Gabriel', 'Luciana', 'Benicio', 'Martina', 'Joaquin', 'Renata', 'Emilia',
      'Tomas', 'Catalina', 'Nicolas', 'Antonella', 'Bruno', 'Lucia', 'Rafael', 'Julieta',
      'Facundo', 'Florencia', 'Agustin', 'Valeria',
      'Jack', 'Charlotte', 'Oliver', 'Ruby', 'Liam', 'Chloe', 'Noah', 'Ava',
      'Cooper', 'Zoe', 'Lachlan', 'Riley', 'Ella', 'Hudson', 'Grace', 'Harper',
      'Archie', 'Isla', 'Flynn', 'Darcy', 'Hamish', 'Tahlia', 'Macey', 'Billie',
      'Angus', 'Matilda', 'Jett', 'Indi',
    ],
  },
  // The ONLY free, no-purchase entry route: leaving a verified review. It is the
  // only one that can be tracked automatically and fairly (an approved review is
  // tied to a real delivered order and grants exactly +1, once). This keeps the
  // free route genuine and gameable-proof, and satisfies the AU no-purchase rule.
  freeRoutes: [
    'Leave a verified review of a delivered order (+1 ticket, added automatically when the review is approved)',
  ],
};

/* Display helper: a BSB as 3 + 3 with a space (923100 -> "923 100"). */
function formatBsb(bsb) {
  const d = String(bsb || '').replace(/\D/g, '');
  return d.length === 6 ? d.slice(0, 3) + '-' + d.slice(3) : String(bsb || '');
}

/* Shipping cost in cents for a chosen method, given the post-discount order
   total. Free at or above the threshold; otherwise the method's flat rate.
   Unknown method keys fall back to the default, never to free. */
function shippingCents(methodKey, orderTotalCents) {
  if (!SHIPPING.enabled) return 0;
  if (orderTotalCents >= Math.round(SHIPPING.freeThresholdAud * 100)) return 0;
  const method =
    SHIPPING.methods.find(function (m) { return m.key === methodKey; }) ||
    SHIPPING.methods.find(function (m) { return m.key === SHIPPING.defaultMethod; }) ||
    SHIPPING.methods[0];
  return Math.round((method && method.priceAud ? method.priceAud : 0) * 100);
}

/* Price a cart of { id, quantity } rows against the catalogue.
   catalogue is either a resolver (id) => product, or an array of product
   records ({ id, name, strength, price_aud, ... }).
   shippingMethod null (the cart drawer) adds no shipping; the checkout and the
   order route pass a method so totalCents becomes the grand total.
   Throws on unknown ids; callers validate availability first. */
function priceCart(items, catalogue, shippingMethod, code, promoOverride) {
  if (shippingMethod === undefined) shippingMethod = null;
  // The active promo is EITHER a server-resolved override (a single-use review
  // "thank you" code, validated against the code store by the order route) OR
  // the one static deevip promo. The override wins if both are somehow present.
  // Shape: { extraStackPercent, freeShipping, label }.
  const promo = promoOverride && promoOverride.valid ? promoOverride : resolvePromo(code);
  const codeOk = !!promo;
  const resolve =
    typeof catalogue === 'function'
      ? catalogue
      : function (id) { return (catalogue || []).find(function (p) { return p.id === id; }) || null; };

  const lines = (items || []).map(function (item) {
    const product = resolve(item.id);
    if (!product) throw new Error('Product not found: ' + item.id);
    const quantity = Math.max(1, Math.floor(Number(item.quantity) || 0));
    const unitCents = Math.round(Number(product.price_aud) * 100);
    // A peptide vial (single or Full Kit) is stackable; equipment, bac water and
    // the standalone kit add-on (all cat 'Equipment') are not. Oral tablets have
    // their own pack pricing and are excluded from the peptide Stack & Save too.
    const stackable = String(product.cat || '') !== 'Equipment' && String(product.cat || '') !== 'Oral Tablets';
    return {
      id: product.id,
      name: product.name,
      strength: product.strength || null,
      isKit: !!product.isKit,
      stackable: stackable,
      cat: product.cat || null,
      quantity: quantity,
      unitCents: unitCents,
      lineCents: unitCents * quantity,
    };
  });

  // Free 3ml reconstitution needle: ALWAYS (no code), ONE free per SINGLE peptide
  // vial. Full Kits are excluded (isKit) because they already ship with the full
  // reconstitution kit. The client auto-adds the needle; here we ZERO the free
  // portion of the needle line (it simply costs nothing) and flag it as a gift, so
  // it shows as $10 struck through -> Free and never inflates the subtotal.
  const singleVialCount = lines.reduce(function (s, l) { return s + ((l.stackable && !l.isKit) ? l.quantity : 0); }, 0);
  let freeReconNeedleUnits = 0, freeReconNeedleCents = 0;
  if (singleVialCount >= 1) {
    const nd = lines.find(function (l) { return l.id === FREE_RECON_NEEDLE_ID; });
    if (nd) {
      freeReconNeedleUnits = Math.min(nd.quantity, singleVialCount);
      freeReconNeedleCents = nd.unitCents * freeReconNeedleUnits;
      nd.freeGift = true;
      nd.giftUnitCents = nd.unitCents;                                   // the $10 struck through
      nd.lineCents = nd.unitCents * (nd.quantity - freeReconNeedleUnits); // free units removed
    }
  }

  const subtotalCents = lines.reduce(function (s, l) { return s + l.lineCents; }, 0);
  const count = lines.reduce(function (s, l) { return s + l.quantity; }, 0);

  // Stack & Save: count and discount PEPTIDE VIALS ONLY. The tier is driven by
  // how many vials (single or Full Kit) are in the cart; the percent comes off
  // the vial subtotal, never off water/equipment/kit-add-on lines.
  const vialCount = lines.reduce(function (s, l) { return s + (l.stackable ? l.quantity : 0); }, 0);
  const stackableSubtotalCents = lines.reduce(function (s, l) { return s + (l.stackable ? l.lineCents : 0); }, 0);
  const tier = stackTier(vialCount);
  // deevip adds 5% on top of the active tier, but only when there is at least
  // one stackable vial to discount (equipment-only orders still get free ship).
  // A review "thank you" code (promo.wholeCart) takes its percent off the WHOLE
  // merchandise subtotal, so it works even on an oral-tablet-only or equipment
  // order, and stacks on top of any Stack & Save. The deevip promo (no wholeCart
  // flag) keeps its original behaviour: an extra percent on the vial subtotal.
  const isWholeCartCode = codeOk && !!promo.wholeCart;
  const vialExtra = (codeOk && !isWholeCartCode && vialCount >= 1) ? (Number(promo.extraStackPercent) || 0) : 0;
  const effectivePercent = tier.percentOff + vialExtra; // the Stack & Save % on vials
  let discountCents = 0;
  let discountLabel = null;
  if (effectivePercent > 0) {
    discountCents = Math.round((stackableSubtotalCents * effectivePercent) / 100);
    discountLabel = STACK_SAVE.label + ' (' + effectivePercent + '%)';
  }
  // Free bac water (NICKCEO): ONE 3ml Bacteriostatic Water free PER vial/kit, but
  // only when the cart holds a qualifying peptide vial/kit, so it can never be
  // taken on its own. Buy 3 vials + 3 bac waters => all 3 bac waters free.
  let freeBacWaterCents = 0, freeBacWaterUnits = 0;
  if (codeOk && promo.freeBacWater && (!promo.freeBacWaterNeedsVial || vialCount >= 1)) {
    const bw = lines.find(function (l) { return l.id === FREE_BAC_WATER_ID; });
    if (bw) {
      freeBacWaterUnits = Math.min(bw.quantity, vialCount); // one per vial
      freeBacWaterCents = bw.unitCents * freeBacWaterUnits;
      if (freeBacWaterCents > 0) {
        discountCents += freeBacWaterCents;
        const bwLabel = 'Free bac water' + (freeBacWaterUnits > 1 ? ' x' + freeBacWaterUnits : '');
        discountLabel = discountLabel ? (discountLabel + ' + ' + bwLabel) : bwLabel;
      }
    }
  }

  // Whole-cart review code discount, added on top.
  let codeWholePercent = 0, codeWholeCents = 0;
  if (isWholeCartCode) {
    codeWholePercent = Number(promo.extraStackPercent) || 0;
    if (codeWholePercent > 0) {
      codeWholeCents = Math.round((subtotalCents * codeWholePercent) / 100);
      discountCents += codeWholeCents;
      discountLabel = discountLabel
        ? (discountLabel + ' + ' + promo.label + ' ' + codeWholePercent + '%')
        : (promo.label + ' (' + codeWholePercent + '%)');
    }
  }

  // Fixed-amount store-credit coupon (e.g. the $500 giveaway prize). Applied
  // AFTER any percentage discount and CAPPED to the remaining merchandise total,
  // so the order can never go negative and the coupon never pays out cash change.
  // Single-use + expiry are enforced by the code store; here we only ever reduce.
  let fixedCreditCents = 0;
  if (codeOk && promo.fixedCents) {
    const remaining = Math.max(0, subtotalCents - discountCents);
    fixedCreditCents = Math.max(0, Math.min(Math.round(Number(promo.fixedCents) || 0), remaining));
    if (fixedCreditCents > 0) {
      discountCents += fixedCreditCents;
      discountLabel = discountLabel ? (discountLabel + ' + ' + promo.label) : promo.label;
    }
  }

  // Merchandise total (post-discount, before shipping). What the cart shows and
  // what the free-shipping threshold is measured against.
  const itemsTotalCents = subtotalCents - discountCents;

  // deevip makes Express free on any order; otherwise the usual threshold rule.
  const codeFreeShip = codeOk && !!promo.freeShipping;
  const freeShipping =
    codeFreeShip ||
    (FREE_SHIPPING.enabled && itemsTotalCents >= Math.round(FREE_SHIPPING.thresholdAud * 100));

  const shipCents = shippingMethod
    ? (codeFreeShip ? 0 : shippingCents(shippingMethod, itemsTotalCents))
    : 0;
  const totalCents = itemsTotalCents + shipCents;

  return {
    lines: lines,
    subtotalCents: subtotalCents,
    discountCents: discountCents,
    discountLabel: discountLabel,
    discountPercent: effectivePercent,
    tierPercent: tier.percentOff,
    vialCount: vialCount,
    itemsTotalCents: itemsTotalCents,
    shippingMethod: shippingMethod || null,
    shippingCents: shipCents,
    totalCents: totalCents,
    count: count,
    freeShipping: freeShipping,
    code: codeOk ? promo.label : null,
    codeExtraPercent: isWholeCartCode ? codeWholePercent : vialExtra,
    codeWholeCart: isWholeCartCode,
    codeFreeShip: codeFreeShip,
    fixedCreditCents: fixedCreditCents,
    codeFreeBacWater: codeOk && !!promo.freeBacWater,
    freeBacWaterCents: freeBacWaterCents,
    freeBacWaterUnits: freeBacWaterUnits,
    freeReconNeedleCents: freeReconNeedleCents,
    freeReconNeedleUnits: freeReconNeedleUnits,
    freeReconNeedleEligible: singleVialCount >= 1,
  };
}

module.exports = {
  STACK_SAVE: STACK_SAVE,
  stackTier: stackTier,
  PROMO: PROMO,
  PROMOS: PROMOS,
  resolvePromo: resolvePromo,
  promoValid: promoValid,
  isAffiliateCode: isAffiliateCode,
  FREE_BAC_WATER_ID: FREE_BAC_WATER_ID,
  FREE_RECON_NEEDLE_ID: FREE_RECON_NEEDLE_ID,
  FREE_SHIPPING: FREE_SHIPPING,
  SHIPPING: SHIPPING,
  BANK: BANK,
  VERIFY_NOTE: VERIFY_NOTE,
  UPSELL: UPSELL,
  GIVEAWAY: GIVEAWAY,
  FULL_KIT: FULL_KIT,
  REFILL_KIT: REFILL_KIT,
  REFILL_INCLUDES: REFILL_INCLUDES,
  FEATURED_ORDER: FEATURED_ORDER,
  KIT_INCLUDES: KIT_INCLUDES,
  formatBsb: formatBsb,
  shippingCents: shippingCents,
  priceCart: priceCart,
};
