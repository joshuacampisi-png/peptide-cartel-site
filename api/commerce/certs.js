/* =====================================================================
   api/commerce/certs.js — Novagen Analytical Labs certificate register.
   The single source of truth for the "Verify with Novagen" links shown on
   product cards and product pages.

   The proof deliberately lives on the lab's own domain: a customer clicks
   through to novagenlaboratories.com/certificate/<key> and the lab renders its
   own verdict for that exact batch. That is both more credible and avoids the
   register's CORS/rate-limit traps.

   These are the SAME batches supplied by Pepology (Nova products are "by
   Pepology"), so the certificates carry client_name "Pepology Australia" on the
   register and every key below was verified against the live register on
   2026-09-07 (found:true, result PASS, /certificate/<key> HTTP 200).

   HARD RULE: never add or change a key here without first confirming it resolves
   on the live register with the correct client. A single wrong character makes a
   real customer see "not in our register", which reads as a forged certificate.
   Re-verify before go-live.
   ===================================================================== */
'use strict';

const NOVAGEN_CERT_BASE = 'https://www.novagenlaboratories.com/certificate/';
const NOVAGEN_VERIFY_API = 'https://www.novagenlaboratories.com/api/verify?task=';
const NOVAGEN_LAB_NAME = 'Novagen Analytical Labs';
const NOVAGEN_HOST = 'novagenlaboratories.com';

/* Keyed by normalised product name so every strength variant shares its batch
   certificate (GHK-Cu 50mg and 100mg both map to the one CU78245 COA). */
const CERTS = {
  'ghk-cu': { key: 'NGL-2026-G17KFJ', batch: 'CU78245', purity: '98.23%', result: 'PASS' },
  'glow': { key: 'NGL-2026-810YFZ', batch: 'GLOW7264', purity: '99.89%', result: 'PASS' },
  'klow': { key: 'NGL-2026-LLRHQL', batch: 'KLOW6542', purity: '99.72%', result: 'PASS' },
  'kisspeptin': { key: 'NGL-2026-UFZ6VA', batch: 'KSPT892', purity: '98.78%', result: 'PASS' },
  'retatrutide': { key: 'NGL-2026-2K0VS9', batch: 'RET7899', purity: '99.12%', result: 'PASS' },
  // The 10mg is filled from its own lot and has its own certificate. The product
  // entry above stays as the default for the other strengths: it is scoped "10-30mg"
  // on the register, so it genuinely covers 20mg and 30mg.
  //
  // KNOWN GAP, pre-existing and not introduced here: 40mg, 50mg and 60mg are in stock
  // and still fall back to that 10-30mg certificate, which does not cover them. They
  // need their own lots certified.
  //
  // Verified 17 Oct 2026 on the live register: found:true, status issued, PASS,
  // client "Nova Peptides Pepology (Australia)", batch RET672665, HTTP 200.
  'retatrutide-10mg': { key: 'NGL-2026-AR4NG0', batch: 'RET672665', purity: '99.92%', result: 'PASS' },
  'bpc-157': { key: 'NGL-2026-PVGU1G', batch: 'BPC3634', purity: '99.98%', result: 'PASS' },
  'ipamorelin': { key: 'NGL-2026-MP4JE2', batch: 'IPA63473', purity: '99.67%', result: 'PASS' },
  'epithalon': { key: 'NGL-2026-3USDAE', batch: 'EPI8465', purity: '99.56%', result: 'PASS' },
  'dsip': { key: 'NGL-2026-119F82', batch: 'DSIP5345', purity: '99.35%', result: 'PASS' },
  'b12': { key: 'NGL-2026-KWA44D', batch: 'B125564', purity: '98.33%', result: 'PASS' },
  'ara-290-cibinetide': { key: 'NGL-2026-FHJR4A', batch: 'ARA653', purity: '98.98%', result: 'PASS' },
  'melanotan-2-mt-2': { key: 'NGL-2026-GZV05H', batch: 'MEL3234643', purity: '99.12%', result: 'PASS' },
  'snap-8': { key: 'NGL-2026-T87GVP', batch: 'SNAP75773', purity: '98.45%', result: 'PASS' },
  '5-amino-1mq': { key: 'NGL-2026-N4XPYV', batch: 'AMI789665', purity: '98.23%', result: 'PASS' },
  'aod-9604': { key: 'NGL-2026-SAL49H', batch: 'AOD789665', purity: '99.54%', result: 'PASS' },
  'aicar': { key: 'NGL-2026-0817J2', batch: 'AICA45602', purity: '98.36%', result: 'PASS' },
  'oxytocin': { key: 'NGL-2026-WYVY3P', batch: 'OXYT77055', purity: '99.04%', result: 'PASS' },
  'pt-141': { key: 'NGL-2026-5WX6LC', batch: 'PT1488156', purity: '98.44%', result: 'PASS' },
  'bpc-157--tb-500-blend': { key: 'NGL-2026-QESWGG', batch: 'BPC789665', purity: '98.99%', result: 'PASS' },
  // The injectable Wolverine Stack is filled from its own lot and no longer shares
  // the blend's range certificate. It gets its own key rather than overwriting the
  // entry above, because 'bpc-157--tb-500-blend' is also the certName on the oral
  // tablet product, which is a different dose form and must keep pointing at the
  // certificate that was actually issued for it.
  //
  // Only the 20mg is in stock, and out-of-stock strengths are stripped from the
  // card and the PDP entirely, so this is the only Wolverine a customer can see or
  // buy. If 10mg or 30mg come back on sale they are a different lot (BPC789665) and
  // this becomes a per-variant lookup rather than a per-product one.
  //
  // Nova and Pepology now hold SEPARATE certificates for this batch rather than
  // sharing one. Nova's is issued to "Nova Peptides Pepology (Australia)", so a
  // customer who verifies from this site sees this site's name on the lab's page.
  // Pepology keeps NGL-2026-PMCE5E, issued to "Pepology Australia". Do not point
  // one site at the other's key: the register prints the client name beside a
  // warning to check it matches, and a mismatch reads as a reused certificate.
  //
  // Verified 17 Oct 2026 on the live register: found:true, status issued, PASS,
  // client "Nova Peptides Pepology (Australia)", batch 67492, and
  // /certificate/<key> returned HTTP 200.
  'wolverine-stack-20mg': { key: 'NGL-2026-SPKEAD', batch: '67492', purity: '99.26%', result: 'PASS' },
  'cjc-1295-no-dac': { key: 'NGL-2026-V1Q4UW', batch: 'CJC789665', purity: '98.67%', result: 'PASS' },
  'cjc-1295-no-dac--ipamorelin-blend': { key: 'NGL-2026-H7M948', batch: 'CJCI789665', purity: '99.21%', result: 'PASS' },
  'ghrp-2': { key: 'NGL-2026-R79AT4', batch: 'GHRP2789665', purity: '99.45%', result: 'PASS' },
  'ghrp-6': { key: 'NGL-2026-HTDASH', batch: 'GHRP6789665', purity: '99.24%', result: 'PASS' },
  'hcg': { key: 'NGL-2026-CC9WGM', batch: 'HCG789665', purity: '98.88%', result: 'PASS' },
  'hgh': { key: 'NGL-2026-Q35X2A', batch: 'HGH789665', purity: '99.78%', result: 'PASS' },
  'kpv': { key: 'NGL-2026-NQXF9M', batch: 'KPV789665', purity: '99.21%', result: 'PASS' },
  'l-carnitine': { key: 'NGL-2026-NY8WSN', batch: 'LCA789665', purity: '99.21%', result: 'PASS' },
  'lemon-bottle': { key: 'NGL-2026-CJ9XXK', batch: 'LEM789665', purity: '98.92%', result: 'PASS' },
  'melanotan-1-mt-1': { key: 'NGL-2026-6E4G3E', batch: 'MEL789665', purity: '99.21%', result: 'PASS' },
  'mots-c': { key: 'NGL-2026-5LQUYE', batch: 'MOT789665', purity: '98.56%', result: 'PASS' },
  'nad': { key: 'NGL-2026-LXLLYU', batch: 'NAD789665', purity: '99.12%', result: 'PASS' },
  'selank': { key: 'NGL-2026-U6KAHD', batch: 'SEL789665', purity: '99.12%', result: 'PASS' },
  'semaglutide': { key: 'NGL-2026-4RFAY7', batch: 'SEMAG789665', purity: '98.89%', result: 'PASS' },
  'semax': { key: 'NGL-2026-47HJLR', batch: 'SEMAX789665', purity: '99.12%', result: 'PASS' },
  'semax--selank-blend': { key: 'NGL-2026-FWLQ2M', batch: 'SEMAXS789665', purity: '98.12%', result: 'PASS' },
  'sermorelin-acetate': { key: 'NGL-2026-AG14CV', batch: 'SER789665', purity: '98.45%', result: 'PASS' },
  'ss-31': { key: 'NGL-2026-H3DNHS', batch: 'SS3789665', purity: '98.20%', result: 'PASS' },
  'tb-500-thymosin-b4': { key: 'NGL-2026-WFDART', batch: 'TB5789665', purity: '99.09%', result: 'PASS' },
  'tesamorelin': { key: 'NGL-2026-WQL9DV', batch: 'TES789665', purity: '98.43%', result: 'PASS' },
  'thymosin': { key: 'NGL-2026-9CZ40V', batch: 'THY789665', purity: '98.12%', result: 'PASS' },
  'tirzepatide': { key: 'NGL-2026-URTQAC', batch: 'TIR789665', purity: '99.54%', result: 'PASS' },
  'matrixyl': { key: 'NGL-2026-1ADMCP', batch: 'MAT789665', purity: '98.26%', result: 'PASS' },
  'vip': { key: 'NGL-2026-23D952', batch: 'VIP789665', purity: '99.84%', result: 'PASS' },
};

/* Collapse whitespace/punctuation to the normalised key form used above. */
function normalise(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\+/g, ' ') // "A + B" -> "a  b" -> "a--b" after the hyphen pass
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/* Look up a certificate. Accepts an explicit certKey (preferred, set per product
   in the catalogue) or falls back to the normalised name. Returns null when no
   certificate is on file, so a product with no COA simply shows no verify block
   rather than a broken link. */
function certFor(certKeyOrName) {
  if (!certKeyOrName) return null;
  const direct = CERTS[certKeyOrName];
  if (direct) return direct;
  const norm = CERTS[normalise(certKeyOrName)];
  return norm || null;
}

function certUrl(cert) {
  if (!cert) return null;
  return NOVAGEN_CERT_BASE + cert.key;
}

module.exports = {
  NOVAGEN_CERT_BASE: NOVAGEN_CERT_BASE,
  NOVAGEN_VERIFY_API: NOVAGEN_VERIFY_API,
  NOVAGEN_LAB_NAME: NOVAGEN_LAB_NAME,
  NOVAGEN_HOST: NOVAGEN_HOST,
  CERTS: CERTS,
  normalise: normalise,
  certFor: certFor,
  certUrl: certUrl,
};
