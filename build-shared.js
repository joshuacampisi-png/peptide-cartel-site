/* =====================================================================
   build-shared.js — canonical shared chrome for every Peptide Cartel page
   header + mobile drawer + footer + <head> helpers + nav data.
   Used by build-locations.js, build-blogs.js, build-pages.js. Keeps the
   nav/footer identical everywhere (loc.css styles it, site.js powers it).
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const WA = '61420744532';
const COMMUNITY_URL = 'https://chat.whatsapp.com/LoozEf7ZXVABi0ewFsNpep?mode=gi_t';
const USERS_ICON = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
const communityFloat = '<a class="community-float" data-community="' + COMMUNITY_URL + '" href="' + COMMUNITY_URL + '" target="_blank" rel="noopener" aria-label="Join our WhatsApp community group">' + USERS_ICON + '<span class="lbl">Join our community</span></a>\n';

// Top scrolling announcement marquee (free shipping). Two identical seqs so the
// CSS translateX(-50%) loops seamlessly; 10 items per seq keeps it gapless on wide screens.
var _promoMsgs = ['PEPTIDE CARTEL · Science · Performance · Recovery', 'Free Express shipping over $250', 'Same day dispatch before 11am ⚡', 'Australian owned &amp; operated 🇦🇺', 'No limits'];
var _promoSeq = '';
for (var _pi = 0; _pi < 6; _pi++) { for (var _mi = 0; _mi < _promoMsgs.length; _mi++) { _promoSeq += '<span class="promo-item">' + _promoMsgs[_mi] + '</span><span class="promo-sep" aria-hidden="true">·</span>'; } }
const PROMO_MARQUEE = '<div class="promo-marquee"><span class="sr-only">Australian owned and operated. Free Express shipping over $250. Same day dispatch before 11am.</span><div class="promo-track" aria-hidden="true"><div class="promo-seq">' + _promoSeq + '</div><div class="promo-seq">' + _promoSeq + '</div></div></div>\n';

const NAV = {
  /* These eight entries used to name individual compounds, one of them a
     prescription medicine by generic and brand name together. This list is
     rendered three times on every page (desktop dropdown, mobile drawer,
     footer) across all 121 generated pages, so it put that name into the
     served markup of every possible advertising destination. An advert
     pointing at this site was rejected for selling pharmaceuticals on
     2026-09-11, and this was why.

     The individual guide pages still exist and are still reachable from the
     research library at peptides.html, which is what these four entries lead
     to. Nothing was deleted. The navigation stopped enumerating compounds.

     Do not put compound names back here. If a menu of them is wanted, build
     it on peptides.html where a reader has already chosen to go looking,
     rather than in chrome that ships on every page. */
  guides: [
    { href: 'knowledge.html', name: 'Knowledge Centre' },
    { href: 'peptides.html', name: 'Research library' },
    { href: 'peptide-storage-and-shelf-life.html', name: 'How to store peptides' },
    { href: 'coas.html', name: 'Certificates of analysis' },
    /* sourcing-and-testing.html is deliberately NOT linked from here. The
       funnel pages name Novagen Analytical Labs as the testing laboratory,
       17 times on verified.html and 84 on coas.html. That page names a
       different laboratory 29 times and Novagen not once. Putting it one
       click from a page whose entire argument is that you can check who ran
       the test hands a reader two different answers. Relink it once the two
       agree. It is still reachable from the About menu. */
    { href: 'research-use-only.html', name: 'Research use policy' },
  ],
  cities: [
    { href: 'peptides-sydney.html', name: 'Sydney' },
    { href: 'peptides-melbourne.html', name: 'Melbourne' },
    { href: 'peptides-brisbane.html', name: 'Brisbane' },
    { href: 'peptides-perth.html', name: 'Perth' },
    { href: 'peptides-gold-coast.html', name: 'Gold Coast' },
    { href: 'peptides-adelaide.html', name: 'Adelaide' },
  ],
  about: [
    { href: 'about.html', name: 'About Peptide Cartel' },
    { href: 'sourcing-and-testing.html', name: 'Sourcing & testing' },
    { href: 'research-use-only.html', name: 'Research-use-only' },
    { href: 'contact.html', name: 'Contact' },
  ],
};

const CARET = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
const ARROW = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg>';
const WA_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.8 14.04c-.24.68-1.4 1.3-1.93 1.38-.49.07-1.13.1-1.82-.11-.42-.13-.96-.31-1.65-.61-2.9-1.25-4.79-4.17-4.94-4.36-.14-.19-1.18-1.57-1.18-3 0-1.43.75-2.13 1.02-2.42.27-.29.58-.36.78-.36.19 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.83 2.01.9 2.16.07.14.12.31.02.5-.09.19-.14.31-.28.48-.14.17-.29.37-.42.5-.14.14-.28.29-.12.57.16.27.71 1.17 1.53 1.9 1.05.94 1.94 1.23 2.21 1.37.27.14.43.12.59-.07.16-.19.68-.79.86-1.06.18-.27.36-.22.61-.13.25.09 1.6.75 1.87.89.27.14.45.21.52.32.07.12.07.66-.17 1.34z"/></svg>';
const CART_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>';
// Header cart button (count hidden at 0). cart.js wires [data-cart-open] + updates .cart-count.
const CART_BUTTON = '<button class="cart-btn" type="button" data-cart-open aria-label="Open cart"><span class="cart-ico">' + CART_ICON + '</span><span class="cart-count" data-cart-count hidden>0</span></button>';

// ---- PEPTIDE CARTEL brand lockup (gold crown + gradient wordmark + "by pepology")
// Inline-styled on purpose so it renders identically regardless of theme CSS.
// fs = wordmark font-size in px. Bebas Neue is loaded globally by loc.css.
function CROWN(h) {
  return '<svg width="' + h + '" height="' + h + '" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex:none;">' +
    '<defs><linearGradient id="pcg' + h + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F3D88A"/><stop offset="1" stop-color="#C9A227"/></linearGradient></defs>' +
    '<path d="M3 18.2h18l1-10-5 3.4L12 4 7 11.6l-5-3.4 1 10z" fill="url(#pcg' + h + ')"/>' +
    '<rect x="3" y="19.3" width="18" height="2" rx="1" fill="url(#pcg' + h + ')"/></svg>';
}
function brandLockup(fs, cls, noCrown) {
  var crownH = Math.round(fs * 0.92);
  var sub = Math.max(8, Math.round(fs * 0.3));
  return '<a class="brand' + (cls ? ' ' + cls : '') + '" href="/" aria-label="Peptide Cartel by Pepology, home" style="display:inline-flex;align-items:center;gap:9px;text-decoration:none;">' +
    (noCrown ? '' : CROWN(crownH)) +
    '<span style="display:flex;flex-direction:column;line-height:.9;">' +
    '<span style="font-family:\'Bebas Neue\',\'Oswald\',Impact,sans-serif;font-size:' + fs + 'px;letter-spacing:.03em;background:linear-gradient(135deg,#F3D88A,#C9A227);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:transparent;white-space:nowrap;">PEPTIDE CARTEL</span>' +
    '<span style="font-family:\'Inter\',sans-serif;font-size:' + sub + 'px;font-weight:600;letter-spacing:.34em;text-transform:uppercase;color:#9A8F73;margin-top:2px;">by pepology</span>' +
    '</span></a>';
}
// Site-wide predictive search, a second row inside the sticky header so it is on
// every page and always usable. shop-search.js wires it from NP_SHOP.config.products
// (loaded everywhere via COMMERCE_JS) and syncs --header-h to the real height.
const SEARCH_ICON = '<svg class="hsearch-ic" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>';
const SEARCH_BAR =
'  <div class="hsearch-row">\n' +
'    <div class="hsearch" role="search" data-np-search>\n' +
'      ' + SEARCH_ICON + '\n' +
'      <input type="search" class="hsearch-in" id="npSearch" placeholder="Search peptides by name" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="npSearchResults" aria-label="Search peptides by name">\n' +
'      <button type="button" class="hsearch-x" aria-label="Clear search" hidden>&times;</button>\n' +
'      <div class="hsearch-results" id="npSearchResults" role="listbox" aria-label="Matching peptides" hidden></div>\n' +
'    </div>\n' +
'  </div>\n';
// Commerce version + site-wide cart scripts. shop-data.js defines window.NP_SHOP, cart.js consumes it.
// COMMERCE_V is a CONTENT HASH of every commerce input (the product catalogue +
// the cart/search scripts). Add or edit a product in api/commerce/catalogue.js
// and this value changes automatically, so build-version-sync.js propagates the
// new catalogue to every page's search bar and grid on the next build. No manual
// version bump, ever. (Hashes sources only, never the generated shop-data.js, so
// it is independent of build order.)
function _hashFiles(files) {
  var h = crypto.createHash('md5');
  files.forEach(function (f) { try { h.update(fs.readFileSync(path.join(__dirname, f))); } catch (e) { h.update(String(f)); } });
  return h.digest('hex').slice(0, 10);
}
const COMMERCE_V = 'c' + _hashFiles([
  // Everything that determines the generated shop-data.js (the search index +
  // grid): the product data AND the generator that shapes it.
  'api/commerce/catalogue.js', 'api/commerce/config.js', 'build-commerce.js',
  // The client scripts served under this same version.
  'np-assets/cart.js', 'np-assets/shop-search.js',
  'np-assets/presence.js', 'np-assets/reviews.js',
  'np-assets/giveaway-wheel.js', 'np-assets/checkout.js', 'np-assets/reels.js',
]);
// loc.css gets its own hash so a style change busts CSS but not the catalogue.
const LOC_V = 'c' + _hashFiles(['np-assets/loc.css']);
const COMMERCE_JS = '<script src="np-assets/shop-data.js?v=' + COMMERCE_V + '" defer></script>\n<script src="np-assets/cart.js?v=' + COMMERCE_V + '" defer></script>\n<script src="np-assets/shop-search.js?v=' + COMMERCE_V + '" defer></script>\n<script src="np-assets/presence.js?v=' + COMMERCE_V + '" defer></script>\n<script src="np-assets/reviews.js?v=' + COMMERCE_V + '" defer></script>\n';

function waHref(msg) { return 'https://wa.me/' + WA + '?text=' + encodeURIComponent(msg || "Hi Peptide Cartel, I'd like to ask about your research peptides."); }
function links(arr) { return arr.map(function (l) { return '<a href="' + l.href + '">' + l.name + '</a>'; }).join(''); }

/* opts.enquireMsg lets a page set the Enquire WhatsApp message */
function header(opts) {
  opts = opts || {};
  var msg = opts.enquireMsg || 'Hi Peptide Cartel, I have a question about your research peptide kits.';
  opts.complianceBar = opts.complianceBar ||
    '<div class="compliance">Australian owned &amp; operated</div>\n';
  return (
'<a class="skip-link" href="#main">Skip to content</a>\n' +
'<div class="scroll-progress" id="scrollProgress"></div>\n' +
PROMO_MARQUEE +
/* The compliance bar is overridable per page. Default is unchanged for the
   whole site. verified.html passes its own, because that page carries a
   cart, twelve shop links and eighteen prices, and a bar telling a reader
   the site is catalogue and education only is contradicted by the page it
   sits on. A disclaimer the page disproves makes a reviewer read the rest
   of them sceptically. */
opts.complianceBar +
'<header class="site" id="siteHeader">\n' +
'  <div class="header-inner">\n' +
'    ' + brandLockup(26) + '\n' +
'    <nav class="hnav" aria-label="Primary">\n' +
'      <a href="shop-peptides.html">Shop</a>\n' +
'      <a href="shop-peptides.html?cat=Oral%20Tablets">Oral Tablets</a>\n' +
'      <a href="equipment.html">Equipment</a>\n' +
'      <a href="pen-guide.html">Pen Guide</a>\n' +
'      <a href="coas.html" class="hnav-verify">COAs</a>\n' +
'      <a href="blog.html">Blog</a>\n' +
'      <a href="contact.html">Contact</a>\n' +
'    </nav>\n' +
'    ' + CART_BUTTON + '\n' +
'    <a class="btn-enquire" data-wa data-wa-msg="' + msg.replace(/"/g, '&quot;') + '" href="' + waHref(msg) + '" target="_blank" rel="noopener">Enquire</a>\n' +
'    <button class="nav-toggle" aria-label="Open menu" aria-expanded="false" aria-controls="mobileDrawer"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 6h18M3 12h18M3 18h18"/></svg></button>\n' +
'  </div>\n' +
SEARCH_BAR +
'</header>\n' +
drawer(msg)
  );
}

function drawer(msg) {
  function subLinks(arr) { return arr.map(function (l) { return '<a href="' + l.href + '">' + l.name + '</a>'; }).join(''); }
  return (
'<div class="mobile-drawer" id="mobileDrawer" aria-hidden="true">\n' +
'  <div class="md-backdrop"></div>\n' +
'  <div class="md-panel" role="dialog" aria-modal="true" aria-label="Menu">\n' +
'    <div class="md-top">' + brandLockup(24) + '<button class="md-close" type="button" aria-label="Close menu">&times;</button></div>\n' +
'    <a href="shop-peptides.html">Shop</a>\n' +
'    <a href="shop-peptides.html?cat=Oral%20Tablets">Oral Tablets</a>\n' +
'    <a href="equipment.html">Equipment</a>\n' +
'    <a href="pen-guide.html">Pen Guide &amp; dose tool</a>\n' +
'    <a href="coas.html" class="md-verify"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg> View All COAs</a>\n' +
'    <a href="blog.html">Blog &amp; guides</a>\n' +
'    <a href="contact.html">Contact us</a>\n' +
'    <a class="btn-wa md-cta" data-wa data-wa-msg="' + msg.replace(/"/g, '&quot;') + '" href="' + waHref(msg) + '" target="_blank" rel="noopener">' + WA_ICON + ' Chat on WhatsApp</a>\n' +
'  </div>\n' +
'</div>\n'
  );
}

function footerAndFloat(opts) {
  opts = opts || {};
  var floatMsg = opts.enquireMsg || 'Hi Peptide Cartel, I have a question.';
  return (
'<footer class="site">\n  <div class="wrap">\n' +
'    <div class="foot-grid">\n' +
'      <div class="foot-brand">\n' +
'        ' + brandLockup(26, 'foot-logo', true) + '\n' +
'        <p>Australian supplied research peptides, as complete kits with a verifiable Certificate of Analysis on every batch. Science · Performance · Recovery.</p>\n' +
'      </div>\n' +
'      <div class="foot-col"><div class="h">Catalogue</div><div class="links"><a href="shop-peptides.html">Shop all peptides</a><a href="shop-peptides.html?cat=Oral%20Tablets">Oral tablets</a><a href="equipment.html">Equipment</a><a href="coas.html">Certificates of analysis</a></div></div>\n' +
'      <div class="foot-col"><div class="h">Learn</div><div class="links"><a href="pen-guide.html">Pen guide &amp; dose tool</a><a href="how-to-use-my-kit.html">How to use my kit</a><a href="blog.html">Blog &amp; guides</a></div></div>\n' +
'      <div class="foot-col"><div class="h">Company</div><div class="links"><a href="about.html">About</a><a href="contact.html">Contact</a><a href="coas.html">Lab testing</a></div></div>\n' +
'    </div>\n' +
'    <p class="legal"><strong>Important:</strong> This site is a catalogue and educational resource supplied strictly for research and educational reference. It is not medical advice, a prescription, or a claim to diagnose, treat, cure or prevent any condition. Peptides referenced are investigational and not approved for human consumption. Always consult a qualified healthcare professional. © 2026 Peptide Cartel (by Pepology). All rights reserved.</p>\n' +
'    <p class="legal-flag">Research use only · Not for human consumption</p>\n' +
'  </div>\n</footer>\n' +
'<a class="wa-float" data-wa data-wa-msg="' + floatMsg.replace(/"/g, '&quot;') + '" href="' + waHref(floatMsg) + '" target="_blank" rel="noopener" aria-label="Chat with us on WhatsApp">' + WA_ICON + '<span class="lbl">Chat with us</span></a>\n' +
'<button class="back-to-top" id="backToTop" type="button" aria-label="Back to top"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg></button>\n' +
COMMERCE_JS
  );
}

/* visible breadcrumb (loc.css .breadcrumbs) — trail = [{name,href}], last item current */
function breadcrumb(trail) {
  var items = trail.map(function (t, i) {
    var last = i === trail.length - 1;
    if (last || !t.href) return '<li aria-current="page">' + t.name + '</li>';
    return '<li><a href="' + t.href + '">' + t.name + '</a></li>';
  }).join('');
  return '<nav class="breadcrumbs" aria-label="Breadcrumb"><ol>' + items + '</ol></nav>';
}

/* fonts + shared stylesheet + deferred behaviour — drop into <head>/end of body */
const HEAD_ASSETS =
'<link rel="preconnect" href="https://fonts.googleapis.com">\n' +
'<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
'<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">\n' +
'<link rel="stylesheet" href="np-assets/loc.css?v=' + LOC_V + '">\n';
const SITE_JS = '<script src="np-assets/site.js?v=20260923" defer></script>\n';

module.exports = { WA, NAV, waHref, header, drawer, footerAndFloat, breadcrumb, HEAD_ASSETS, SITE_JS, ARROW, WA_ICON, CART_ICON, links, PROMO_MARQUEE, COMMERCE_JS, COMMERCE_V, LOC_V, SEARCH_BAR };
