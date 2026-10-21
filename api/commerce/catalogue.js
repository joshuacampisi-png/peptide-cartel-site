/* =====================================================================
   api/commerce/catalogue.js: the NovaPeptides product catalogue.
   Single source of truth for the storefront (build scripts render from it),
   the browser cart (a generated public mirror in np-assets/shop-data.js), and
   the order API (POST /api/order reprices against resolveVariant() so a price
   is never trusted from the client).

   MODEL
   -----
   Each product has one or more strength variants. Every variant sells two ways:
     - Single Vial  (price_aud)      the vial on its own
     - Full Kit     (kit_price_aud)  the vial PLUS the complete reconstitution
                                     kit (reusable pen, Bacteriostatic Water,
                                     mixing syringe, needle tips, travel case)
   The Full Kit is the ~$75 upsell. Where an explicit kit price was given it is
   used; otherwise kit_price_aud defaults to price_aud + KIT_UPSELL_AUD.

   PURCHASABLE IDS
   ---------------
   Single: `<slug>-<strengthSlug>`         e.g. retatrutide-10mg
   Kit:    `<slug>-<strengthSlug>-kit`     e.g. retatrutide-10mg-kit
   No-strength products drop the strength segment (lemon-bottle, lemon-bottle-kit,
   bacteriostatic-water-3ml). resolveVariant() maps any of these back to a
   priced, stock-checked record. A kit shares its vial's stock (a kit consumes
   one vial).

   PRICES/STOCK are starting defaults from the current Pepology range (Nova
   products are "by Pepology"), overlaid with Josh's explicit single+kit prices.
   Edit here, rebuild, and every surface updates together.
   ===================================================================== */
'use strict';

const certs = require('./certs');

const KIT_UPSELL_AUD = 75; // default Full Kit upsell where no explicit kit price is set

/* Shared image for the Full Kit purchase option (the complete reconstitution
   kit). Josh is generating the final kit render; drop it at this exact path and
   every card + PDP updates. A placeholder copy of the hero kit ships until then. */
const KIT_IMAGE = 'np-assets/pep/full-kit-penkit.jpg';

/* v: [strength, singlePrice, kitPrice|null, stock]. kitPrice null => single + KIT_UPSELL_AUD. */
// certName is optional and almost always omitted: one certificate normally covers
// a product's whole strength range. Set it only when a single strength is filled
// from its own lot and therefore has its own certificate, which is the case the
// product-level certName cannot express.
function v(strength, price, kit, stock, certName) {
  return {
    strength: strength,
    mg: parseMg(strength),
    price_aud: price,
    kit_price_aud: kit == null ? price + KIT_UPSELL_AUD : kit,
    stock_quantity: stock,
    certName: certName || null,
  };
}
function parseMg(strength) {
  if (!strength) return 0;
  const m = /([\d.]+)\s*mg/i.exec(strength);
  return m ? Number(m[1]) : 0;
}

/* Products in storefront order (featured hero row first). certName is the
   normalised name that resolves in certs.CERTS (shared Pepology batch COA). */
const PRODUCTS = [
  // ---- Oral tablets (featured first; no reconstitution kit) ----
  { slug: 'wolverine-stack-oral', name: 'Wolverine Stack Oral Tablets', buyLabel: 'Wolverine Stack Oral', cat: 'Oral Tablets', img: 'wolverine-oral.png', oral: true, noKit: true, tabletStrength: '1mg', certName: 'bpc-157--tb-500-blend',
    blurb: 'The BPC-157 and TB-500 recovery blend as 1mg oral tablets, 25 per pack. No reconstitution, no needles. Research use only.',
    variants: [ v('1 Pack', 170, null, 0), v('2 Pack', 320, null, 0), v('3 Pack', 475, null, 0) ] },
  { slug: 'kpv-oral', name: 'KPV Oral Tablets', buyLabel: 'KPV Oral', cat: 'Oral Tablets', img: 'kpv-oral.png', featured: true, oral: true, noKit: true, tabletStrength: '500mcg', certName: 'kpv',
    blurb: 'The KPV calming peptide as 500mcg oral tablets, 25 per pack. No reconstitution, no needles. Research use only.',
    variants: [ v('1 Pack', 120, null, 40), v('2 Pack', 220, null, 40), v('3 Pack', 300, null, 40) ] },

  // ---- Featured hero row ----
  { slug: 'retatrutide', name: 'Retatrutide', cat: 'Metabolic', img: 'retatrutide-10mg.png', featured: true, certName: 'retatrutide',
    blurb: 'A triple agonist of GLP-1, GIP and glucagon, studied in metabolic and weight research.',
    variants: [ v('10mg', 130, 220, 11, 'retatrutide-10mg'), v('20mg', 200, 250, 79), v('30mg', 290, 330, 54), v('40mg', 350, null, 15), v('50mg', 450, null, 15), v('60mg', 550, null, 15) ] },
  { slug: 'tirzepatide', name: 'Tirzepatide', cat: 'Metabolic', img: 'tirzepatide.png', featured: true, certName: 'tirzepatide',
    blurb: 'A dual GIP and GLP-1 agonist studied in metabolic and weight research.',
    variants: [ v('5mg', 50, 125, 25), v('20mg', 140, null, 15), v('30mg', 200, 275, 20), v('40mg', 250, 310, 0), v('50mg', 300, 370, 0), v('60mg', 350, 420, 0) ] },
  { slug: 'klow', name: 'Klow', cat: 'Recovery', img: 'klow-80-0.png', featured: true, certName: 'klow',
    blurb: 'A KPV, GHK-Cu, BPC-157 and TB-500 blend studied for skin and repair research.',
    variants: [ v('80mg', 175, 250, 18) ] },
  { slug: 'glow', name: 'Glow', cat: 'Dermal', img: 'glow-70-0.png', featured: true, certName: 'glow',
    blurb: 'A GHK-Cu, BPC-157 and TB-500 blend studied for skin and recovery research.',
    variants: [ v('70mg', 149, 210, 10) ] },
  { slug: 'wolverine-stack', name: 'BPC-157 + TB-500 (Wolverine Stack)', buyLabel: 'Wolverine Stack', cat: 'Recovery', img: 'bpc-157-plus-tb-500-blend.png', featured: true, certName: 'wolverine-stack-20mg',
    blurb: 'A recovery blend studied for tissue-repair and flexibility research.',
    variants: [ v('10mg', 100, null, 0), v('20mg', 170, 235, 10), v('30mg', 210, null, 0) ] },
  { slug: 'nad-plus', name: 'NAD+', cat: 'Longevity', img: 'nad-plus-100mg.png', featured: true, certName: 'nad',
    blurb: 'A coenzyme studied for cellular energy, metabolism and longevity research.',
    variants: [ v('100mg', 50, null, 20), v('500mg', 110, 150, 20), v('1000mg', 150, 225, 15) ] },
  { slug: 'semax', name: 'Semax', cat: 'Cognitive', img: 'semax.png', featured: true, certName: 'semax',
    blurb: 'A nootropic peptide studied for focus and neuroprotection research.',
    variants: [ v('10mg', 80, 130, 10), v('30mg', 160, 235, 0) ] },
  { slug: 'selank', name: 'Selank', cat: 'Cognitive', img: 'selank.png', featured: true, certName: 'selank',
    blurb: 'An anxiolytic peptide studied for stress and cognition research.',
    variants: [ v('10mg', 80, 150, 10), v('30mg', 150, 225, 0) ] },
  { slug: 'hgh', name: 'HGH', cat: 'Regenerative', img: 'hgh.png', featured: true, certName: 'hgh',
    blurb: 'Recombinant growth hormone studied for recovery and body-composition research.',
    variants: [ v('10iu', 60, 130, 10), v('24iu', 120, 160, 20), v('36iu', 200, 275, 20) ] },
  { slug: 'hcg', name: 'HCG', cat: 'Regenerative', img: 'hcg.png', featured: true, certName: 'hcg',
    blurb: 'A gonadotropin studied for hormonal-axis research.',
    variants: [ v('5000iu', 80, null, 6), v('10000iu', 100, 175, 10) ] },

  // ---- Metabolic ----
  { slug: 'semaglutide', name: 'Semaglutide', cat: 'Metabolic', img: 'semaglutide.png', certName: 'semaglutide',
    blurb: 'A GLP-1 agonist studied for appetite and metabolic research.',
    variants: [ v('5mg', 50, 130, 10), v('30mg', 200, 275, 10) ] },
  { slug: 'tesamorelin', name: 'Tesamorelin', cat: 'Metabolic', img: 'tesamorelin.png', certName: 'tesamorelin',
    blurb: 'A stabilised GHRH analogue studied for visceral fat and the growth hormone axis.',
    variants: [ v('5mg', 60, null, 10), v('10mg', 110, null, 15), v('20mg', 195, 240, 5) ] },
  { slug: 'aod-9604', name: 'AOD-9604', cat: 'Metabolic', img: 'aod-9604.png', certName: 'aod-9604',
    blurb: 'A growth hormone fragment studied for fat-metabolism research.',
    variants: [ v('5mg', 80, 150, 17), v('10mg', 150, 225, 20) ] },
  { slug: 'l-carnitine', name: 'L-Carnitine', cat: 'Metabolic', img: 'l-carnitine-1200-0.png', certName: 'l-carnitine',
    blurb: 'An amino-acid derivative studied for fatty-acid transport and energy research.',
    variants: [ v('1200mg', 70, null, 10) ] },
  // certName temporarily removed: the live Novagen register has these 3 keys under
  // client "Valar Peptides", not "Pepology Australia" like every other Nova product.
  // Showing a verify link to a Valar-client cert is worse than no badge. Restore the
  // certName once Pepology-Australia COAs are issued for these batches.
  { slug: 'aicar', name: 'AICAR', cat: 'Metabolic', img: 'aicar.png',
    blurb: 'An AMPK activator studied for endurance, cellular energy and metabolic research.',
    variants: [ v('50mg', 100, 175, 20) ] },
  { slug: 'oxytocin', name: 'Oxytocin', cat: 'Cognitive', img: 'oxytocin.png',
    blurb: 'A nonapeptide studied in bonding, mood and social-behaviour research.',
    variants: [ v('10mg', 105, 180, 15) ] },
  { slug: 'pt-141', name: 'PT-141', cat: 'Performance', img: 'pt-141.png',
    blurb: 'A melanocortin peptide studied in pigmentation and melanocortin-pathway research.',
    variants: [ v('10mg', 95, 170, 15) ] },
  { slug: 'lemon-bottle', name: 'Lemon Bottle', cat: 'Metabolic', img: 'lemon-bottle-0.png', certName: 'lemon-bottle',
    blurb: 'A multi-ingredient lipolysis solution studied for localised fat-breakdown research.',
    variants: [ v(null, 60, null, 10) ] },

  // ---- Recovery ----
  { slug: 'bpc-157', name: 'BPC-157', cat: 'Recovery', img: 'bpc-157-10-0.png', certName: 'bpc-157',
    blurb: 'A body-protection compound studied for tendon, gut and tissue-repair research.',
    variants: [ v('10mg', 95, 160, 10) ] },
  { slug: 'tb-500', name: 'TB-500 (Thymosin B4)', buyLabel: 'TB-500', cat: 'Recovery', img: 'tb-500-thymosin-b4-10-0.png', certName: 'tb-500-thymosin-b4',
    blurb: 'A thymosin beta-4 fragment studied for recovery and cell-migration research.',
    variants: [ v('10mg', 110, null, 10) ] },
  { slug: 'kpv', name: 'KPV', cat: 'Recovery', img: 'kpv-10-0.png', certName: 'kpv',
    blurb: 'An alpha-MSH tripeptide studied for calming inflammatory-pathway research.',
    variants: [ v('10mg', 95, 160, 10) ] },
  { slug: 'dsip', name: 'DSIP', cat: 'Recovery', img: 'dsip-10-0.png', certName: 'dsip',
    blurb: 'A delta sleep-inducing peptide studied for sleep and stress research.',
    variants: [ v('10mg', 80, 155, 10) ] },
  { slug: 'ara-290', name: 'ARA-290 (Cibinetide)', buyLabel: 'ARA-290', cat: 'Recovery', img: 'ara-290-cibinetide-10-0.png', certName: 'ara-290-cibinetide',
    blurb: 'An EPO-derived peptide studied for tissue and nerve research.',
    variants: [ v('10mg', 90, null, 10) ] },
  { slug: 'vip', name: 'VIP', cat: 'Recovery', img: 'vip-10-0.png', certName: 'vip',
    blurb: 'A vasoactive intestinal peptide studied for immune and gut research.',
    variants: [ v('10mg', 60, null, 0) ] },
  { slug: 'thymosin-alpha-1', name: 'Thymosin Alpha-1', cat: 'Recovery', img: 'thymosin-10-0.png', certName: 'thymosin',
    blurb: 'A thymic peptide studied for immune-modulation research.',
    variants: [ v('10mg', 80, null, 0) ] },

  // ---- Regenerative ----
  { slug: 'ipamorelin', name: 'Ipamorelin', cat: 'Regenerative', img: 'ipamorelin-10-0.png', certName: 'ipamorelin',
    blurb: 'A selective GH secretagogue studied for growth hormone release research.',
    variants: [ v('10mg', 80, 155, 4) ] },
  { slug: 'cjc-1295-no-dac', name: 'CJC-1295 (No DAC)', buyLabel: 'CJC-1295', cat: 'Regenerative', img: 'cjc-1295-no-dac-5-0.png', certName: 'cjc-1295-no-dac',
    blurb: 'A short-acting GHRH analogue studied for growth hormone pulse research.',
    variants: [ v('5mg', 75, 110, 8) ] },
  { slug: 'cjc-1295-ipamorelin', name: 'CJC-1295 (No DAC) + Ipamorelin Blend', buyLabel: 'CJC-1295 + Ipamorelin', cat: 'Regenerative', img: 'cjc-1295-no-dac-ipamorelin-10-0.png', certName: 'cjc-1295-no-dac--ipamorelin-blend',
    blurb: 'A GHRH and secretagogue blend studied for growth hormone pulse research.',
    variants: [ v('10mg', 130, 165, 10) ] },
  { slug: 'ghrp-2', name: 'GHRP-2', cat: 'Regenerative', img: 'ghrp-2-10-0.png', certName: 'ghrp-2',
    blurb: 'A GH secretagogue studied for growth hormone release research.',
    variants: [ v('10mg', 70, null, 10) ] },
  { slug: 'ghrp-6', name: 'GHRP-6', cat: 'Regenerative', img: 'ghrp-6-10-0.png', certName: 'ghrp-6',
    blurb: 'A GH secretagogue studied for growth hormone release and appetite research.',
    variants: [ v('10mg', 70, null, 10) ] },
  { slug: 'sermorelin', name: 'Sermorelin Acetate', cat: 'Regenerative', img: 'sermorelin-acetate-10-0.png', certName: 'sermorelin-acetate',
    blurb: 'A GHRH analogue studied for growth hormone axis research.',
    variants: [ v('10mg', 110, null, 0) ] },

  // ---- Dermal ----
  { slug: 'botulinum-toxin', name: 'Botulinum Toxin', cat: 'Dermal', img: 'botulinum-toxin.png', certName: null,
    blurb: 'A neurotoxic protein studied in neuromuscular signalling research.',
    variants: [ v('100iu', 120, null, 15) ] },
  { slug: 'ghk-cu', name: 'GHK-Cu', cat: 'Dermal', img: 'ghk-cu-50-0.png', certName: 'ghk-cu',
    blurb: 'A copper peptide studied for skin, collagen, hair and repair research.',
    variants: [ v('50mg', 60, null, 20), v('100mg', 95, 135, 20) ] },
  { slug: 'matrixyl', name: 'Matrixyl', cat: 'Dermal', img: 'matrixyl-10-0.png', certName: 'matrixyl',
    blurb: 'A signal peptide studied for collagen and skin research.',
    variants: [ v('10mg', 60, null, 10) ] },
  { slug: 'snap-8', name: 'Snap-8', cat: 'Dermal', img: 'snap-8-10-0.png', certName: 'snap-8',
    blurb: 'A peptide studied for expression-line and skin research.',
    variants: [ v('10mg', 80, 155, 10) ] },
  { slug: 'melanotan-1', name: 'Melanotan 1 (MT-1)', buyLabel: 'Melanotan 1', cat: 'Dermal', img: 'melanotan-1-mt-1-10-0.png', certName: 'melanotan-1-mt-1',
    blurb: 'A melanocortin analogue studied for pigmentation research.',
    variants: [ v('10mg', 70, null, 30) ] },
  { slug: 'melanotan-2', name: 'Melanotan 2 (MT-2)', buyLabel: 'Melanotan 2', cat: 'Dermal', img: 'melanotan-2-mt-2-10-0.png', certName: 'melanotan-2-mt-2',
    blurb: 'A melanocortin agonist studied for pigmentation research.',
    variants: [ v('10mg', 80, 155, 10) ] },

  // ---- Longevity ----
  { slug: 'mots-c', name: 'MOTS-C', cat: 'Longevity', img: 'mots-c.png', certName: 'mots-c',
    blurb: 'A mitochondrial-derived peptide studied for metabolism and longevity research.',
    variants: [ v('10mg', 95, 130, 6), v('20mg', 130, 200, 10), v('40mg', 200, 275, 10) ] },
  { slug: 'epithalon', name: 'Epithalon', cat: 'Longevity', img: 'epithalon-10-0.png', certName: 'epithalon',
    blurb: 'A tetrapeptide studied for telomerase and ageing research.',
    variants: [ v('10mg', 80, 155, 17) ] },
  { slug: 'ss-31', name: 'SS-31', cat: 'Longevity', img: 'ss-31-10-0.png', certName: 'ss-31',
    blurb: 'A mitochondrial-targeted peptide studied for cellular-energy research.',
    variants: [ v('10mg', 95, 130, 10) ] },
  { slug: '5-amino-1mq', name: '5-Amino-1MQ', cat: 'Longevity', img: '5-amino-1mq.png', certName: '5-amino-1mq',
    blurb: 'A small molecule studied for NNMT and metabolic-ageing research.',
    variants: [ v('10mg', 70, null, 0), v('20mg', 120, null, 0), v('50mg', 110, 190, 15) ] },

  // ---- Cognitive ----
  { slug: 'semax-selank', name: 'Semax + Selank Blend', buyLabel: 'Semax + Selank', cat: 'Cognitive', img: 'semax-plus-selank-blend-10mg.png', certName: 'semax--selank-blend',
    blurb: 'A nootropic blend studied for focus, stress and neuro research.',
    variants: [ v('10mg', 70, null, 10), v('20mg', 130, 205, 10) ] },

  // ---- Performance ----
  { slug: 'kisspeptin', name: 'Kisspeptin', cat: 'Performance', img: 'kisspeptin-10-0.png', certName: 'kisspeptin',
    blurb: 'A signalling peptide studied for reproductive-hormone research.',
    variants: [ v('10mg', 80, 160, 10) ] },
  { slug: 'b12', name: 'B12', cat: 'Performance', img: 'b12-1-0.png', certName: 'b12',
    blurb: 'A vitamin studied for energy-metabolism research.',
    variants: [ v('10mg', 50, null, 20) ] },
];

/* The Bacteriostatic Water add-on (the small cart/PDP upsell). Sold single only,
   no Full Kit. Kept OUT of PRODUCTS so it never appears as a shop tile, but
   resolvable so the order API can price it. Its id matches config.UPSELL.id. */
const UPSELL_PRODUCT = {
  slug: 'bacteriostatic-water-3ml', name: 'Bacteriostatic Water 3ml', cat: 'Equipment',
  img: 'bacteriostatic-water-3ml.png', certName: null,
  blurb: 'The solvent for reconstituting your peptides.',
  variants: [ v(null, 14.95, 14.95, 100) ], // kit === single: it has no kit form
};

/* The standalone Full Reconstitution Kit sold as an $95 cart upsell (pen, water,
   needles, prep pads, case). Resolvable so the order API can price it; kept out
   of PRODUCTS so it is never a shop tile. */
// slug must NOT end in "-kit" (that suffix is reserved for the single/kit id
// convention; resolveVariant would mis-strip it and fail to price the order).
const FULLKIT_PRODUCT = {
  slug: 'full-kit-addon', name: 'Full Reconstitution Kit', cat: 'Equipment',
  img: 'full-kit-penkit.png', certName: null,
  blurb: 'Everything to reconstitute and dose your vial, in one thermal case.',
  variants: [ v(null, 95, 95, 999) ],
};

/* The Pen Refill Kit: the consumables to refill a pen kit for the next round,
   for anyone who already owns a Full Pen Kit. $10 cart/equipment upsell. Slug
   must NOT end in "-kit" (resolveVariant would mis-strip it), so it is
   "pen-refill-pack". Contents in config.REFILL_INCLUDES. */
const REFILLKIT_PRODUCT = {
  slug: 'pen-refill-pack', name: 'Pen Refill Kit', cat: 'Equipment',
  img: 'pen-refill-pack.png', certName: null,
  blurb: 'Refill consumables for your next round, if you already have the full pen kit.',
  variants: [ v(null, 15, 15, 999) ],
};

/* Spring Energy Stack bundle: NAD+ 100mg + MOTS-C + SS-31 at a 30% sale price
   ($300 -> $210). A single addable SKU (mirrors FULLKIT_PRODUCT): resolvable so
   the order API prices it, kept OUT of PRODUCTS so it is never a shop tile/PDP.
   Sold via the spring-energy-stack.html landing page. FULFILMENT: one "Spring
   Energy Stack" line = ship NAD+ 100mg + MOTS-C 10mg + SS-31 10mg. Slug must NOT
   end in -kit. */
const SPRING_STACK_PRODUCT = {
  // cat 'Equipment' so BOTH the client mirror and the server priceCart treat the
  // bundle as non-stackable (already discounted; must not also Stack & Save).
  // wasAud drives the was/now strikethrough in the cart + checkout (300 -> 210).
  slug: 'spring-energy-stack', name: 'Spring Energy Stack', cat: 'Equipment',
  img: 'spring-stack-vials.png', certName: null, wasAud: 300,
  blurb: 'NAD+ 100mg, MOTS-C 10mg and SS-31 10mg, the Spring Energy Stack.',
  variants: [ v(null, 210, 210, 999) ],
};

/* ---- EQUIPMENT range (the "Equipment" shop section, like Pepology) ----
   Injecting + reconstitution gear, sold as-is (no Full Kit form: kit_price ===
   price). Pack-size variants use the variant `strength` field ("5 Pack",
   "10 Pack", "20 Pack"): add tiers to a product's variants[] and the equipment
   card shows selectable pack chips automatically. Images: np-assets/equip/<slug>.jpg.
   isEquipment marks them so the shop-data mirror uses the equip image dir and
   skips the -kit variant, and so they stay out of the peptide grid/PDPs/search. */
function eq(slug, name, blurb, variants) {
  return { slug: slug, name: name, cat: 'Equipment', img: slug + '.png', isEquipment: true, certName: null, blurb: blurb, variants: variants };
}
const EQUIPMENT = [
  eq('bacteriostatic-water', 'Bacteriostatic Water', 'A sterile solution of water for injection with 0.9 percent benzyl alcohol as a preservative, the standard solvent for reconstituting research peptides. For laboratory research use only.', [ v('3ml', 14.95, 14.95, 100), v('10ml', 25.95, 25.95, 100), v('30ml', 55, 55, 100) ]),
  eq('acetic-acid-water', 'Acetic Acid Water', 'A dilute acetic acid solution that helps dissolve peptides which are difficult to reconstitute in plain water. For laboratory research use only.', [ v('3ml', 14.95, 14.95, 100) ]),
  eq('sterile-water', 'Sterile Water', 'Purified sterile water used as a laboratory diluent for reconstituting and diluting research compounds. For laboratory research use only.', [ v('10ml', 25, 25, 100) ]),
  eq('v3-medical-pen', 'V3 Medical Pen (Reusable)', 'A reusable aluminium dosing pen for accurate, repeatable measuring.', [ v(null, 50, 50, 100) ]),
  eq('medical-pen-case', 'Medical Thermal Peptide Pen Case', 'An insulated thermal case that protects and stores your pen and vials.', [ v(null, 20, 20, 100) ]),
  eq('pen-cartridge-3ml', '3ml Sterile Empty Cartridge', 'A sterile 3ml cartridge for the reusable dosing pen.', [ v(null, 10, 10, 100) ]),
  eq('insulin-syringe-31g', '1ml Insulin Syringe (31g, 8mm)', 'A 1ml / 100 unit insulin syringe with a fine 31g, 8mm needle.', [ v(null, 10, 10, 100) ]),
  eq('3ml-reconstitution-needle', '3ml Reconstitution Needle', 'A 3ml reconstitution syringe with a safety needle, for drawing and mixing.', [ v(null, 10, 10, 100) ]),
  eq('venting-needle', 'Venting Needle', 'A vented needle that equalises pressure when drawing from a cartridge or vial.', [ v(null, 2, 2, 100) ]),
  eq('alcohol-prep-pads', 'Alcohol & Chlorhexidine Prep Pads', '70% alcohol and 2% chlorhexidine prep pads for clean handling.', [ v('20 Pack', 5, 5, 100) ]),
  eq('pen-needle-heads', '5mm 29g Disposable Pen Needle Heads', 'Fine 5mm, 29g disposable pen needle heads that screw straight onto the reusable dosing pen. Single use, 30 per pack.', [ v('30 Pack', 10, 10, 100) ]),
];

const CATEGORIES = ['Oral Tablets', 'Metabolic', 'Recovery', 'Regenerative', 'Dermal', 'Longevity', 'Cognitive', 'Performance'];

function strengthSlug(strength) {
  return String(strength || '').toLowerCase().replace(/[^a-z0-9.]+/g, '');
}
function baseVariantId(slug, strength) {
  return strength ? slug + '-' + strengthSlug(strength) : slug;
}

/* Every purchasable option (single + kit) as a flat list. Used by the build to
   emit the client catalogue and to iterate PDPs. */
function allProducts() {
  return PRODUCTS.concat(EQUIPMENT, [UPSELL_PRODUCT, FULLKIT_PRODUCT, REFILLKIT_PRODUCT, SPRING_STACK_PRODUCT]);
}
function productBySlug(slug) {
  return allProducts().find(function (p) { return p.slug === slug; }) || null;
}

/* Resolve any purchasable id (single or `-kit`) to a priced record for pricing
   and stock checks. Returns null for unknown ids. */
// Legacy id remaps so a cart saved before a slug rename still prices server-side.
// NOTE: 'bacteriostatic-water-10ml' is now a REAL variant of the bacteriostatic-water
// equipment product ($25.95), so it must NOT be remapped to the 3ml SKU here.
const LEGACY_IDS = { 'cjc-1295-no-dac-10mg': 'cjc-1295-no-dac-5mg', 'syringe-lock-luer-10ml': '3ml-reconstitution-needle', 'safety-hypodermic-needle': '3ml-reconstitution-needle' };
function resolveVariant(id) {
  if (!id) return null;
  let raw = String(id);
  if (LEGACY_IDS[raw]) raw = LEGACY_IDS[raw];
  const isKit = /-kit$/.test(raw);
  let coreId = isKit ? raw.replace(/-kit$/, '') : raw;
  if (LEGACY_IDS[coreId]) coreId = LEGACY_IDS[coreId];
  for (const p of allProducts()) {
    for (const variant of p.variants) {
      if (baseVariantId(p.slug, variant.strength) !== coreId) continue;
      const price = isKit ? variant.kit_price_aud : variant.price_aud;
      return {
        id: raw,
        coreId: coreId,
        slug: p.slug,
        name: p.name,
        strength: variant.strength,
        isKit: isKit,
        price_aud: price,
        stock_quantity: variant.stock_quantity, // kit shares the vial's stock
        img: p.img,
        cat: p.cat,
      };
    }
  }
  return null;
}

/* Public catalogue for the browser (window.NP_SHOP). Only public fields: prices
   and stock are on the site anyway. The server still reprices from resolveVariant,
   so a tampered client value cannot change what an order is charged. */
function publicCatalogue() {
  return PRODUCTS.map(function (p) {
    const cert = certs.certFor(p.certName);
    return {
      slug: p.slug,
      name: p.name,
      buyLabel: p.buyLabel || null,
      cat: p.cat,
      img: 'np-assets/pep/' + p.img,
      featured: !!p.featured,
      blurb: p.blurb,
      cert: cert ? { key: cert.key, batch: cert.batch, purity: cert.purity, result: cert.result, url: certs.certUrl(cert) } : null,
      variants: p.variants.map(function (variant) {
        return {
          strength: variant.strength,
          id: baseVariantId(p.slug, variant.strength),
          kitId: baseVariantId(p.slug, variant.strength) + '-kit',
          price_aud: variant.price_aud,
          kit_price_aud: variant.kit_price_aud,
          stock_quantity: variant.stock_quantity,
        };
      }),
    };
  });
}

module.exports = {
  KIT_UPSELL_AUD: KIT_UPSELL_AUD,
  KIT_IMAGE: KIT_IMAGE,
  PRODUCTS: PRODUCTS,
  EQUIPMENT: EQUIPMENT,
  UPSELL_PRODUCT: UPSELL_PRODUCT,
  FULLKIT_PRODUCT: FULLKIT_PRODUCT,
  REFILLKIT_PRODUCT: REFILLKIT_PRODUCT,
  SPRING_STACK_PRODUCT: SPRING_STACK_PRODUCT,
  CATEGORIES: CATEGORIES,
  strengthSlug: strengthSlug,
  baseVariantId: baseVariantId,
  allProducts: allProducts,
  productBySlug: productBySlug,
  resolveVariant: resolveVariant,
  publicCatalogue: publicCatalogue,
};
