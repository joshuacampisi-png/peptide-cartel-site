/* =====================================================================
   build-version-sync.js - align EVERY page's commerce-asset + loc.css ?v= to the
   content-hash versions in build-shared.js.

   Why this exists: hand-authored pages (index.html, the *-peptide landing pages,
   what-is-a-research-peptide.html, etc.) hardcode their own ?v= on shop-data.js /
   cart.js. When a new product is added the catalogue hash changes, but those
   pages kept pointing at the OLD shop-data.js, so a returning visitor's browser
   (immutable cache) never refetched it and the new product silently failed to
   appear in that page's search bar and grid. That is exactly the "typed oral,
   nothing came up" bug.

   Run this LAST in the build (after every generator, before shipping). It
   rewrites the ?v= on all live *.html to the current hashes, so a freshly-added
   product propagates to every search bar automatically. Generated pages already
   carry the right hash (via build-shared COMMERCE_JS); this is a harmless no-op
   for them and the real fix for the hand-authored ones.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const V = shared.COMMERCE_V;
const LOC = shared.LOC_V;
// Every versioned commerce asset (shop-data drives the search index + grid).
const ASSETS = ['shop-data', 'cart', 'shop-search', 'presence', 'fomo', 'reviews', 'giveaway-wheel', 'reels'];

const files = fs.readdirSync(__dirname).filter(function (f) {
  return /\.html$/.test(f) && !/backup/i.test(f);
});

let changed = 0;
const stale = [];
files.forEach(function (f) {
  const p = path.join(__dirname, f);
  let h;
  try { h = fs.readFileSync(p, 'utf8'); } catch (e) { return; }
  const before = h;
  ASSETS.forEach(function (a) {
    // Anchor on the leading path/quote char so `cart.js` never matches inside
    // `my-cart.js`, and accept any version format ([A-Za-z0-9._-]) so an odd
    // version is replaced atomically, never partially. Matches legacy numeric
    // (?v=20261035) and hash (?v=c1a2b3...) versions alike.
    h = h.replace(new RegExp('([/"\'])' + a + '\\.js\\?v=[A-Za-z0-9._-]+', 'g'), '$1' + a + '.js?v=' + V);
  });
  h = h.replace(/([/"'])loc\.css\?v=[A-Za-z0-9._-]+/g, '$1loc.css?v=' + LOC);
  if (h !== before) { fs.writeFileSync(p, h, 'utf8'); changed++; stale.push(f); }
});

console.log('build-version-sync: COMMERCE_V=' + V + ' loc.css=' + LOC + ' | aligned ' + changed + ' page(s)'
  + (stale.length ? ': ' + stale.slice(0, 12).join(', ') + (stale.length > 12 ? ' …' : '') : ''));
