// NovaPeptides — location landing page generator.
// One template, one data table. Each page gets genuinely unique copy
// (intro, shipping times, city list, FAQ) so there is no duplicate-content
// penalty. Run: node build-locations.js
const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const WA = '61420744532';
const SITE = 'https://www.novapeptidesaustralia.com';
const enc = s => encodeURIComponent(s);

// ---- LOCATION DATA -------------------------------------------------------
// kind: 'state' | 'city'.  ship = plain-language delivery-time sentence
// (dispatched from the Gold Coast). intro = unique editorial lead.
const LOCATIONS = [
  {
    slug: 'peptides-new-south-wales', name: 'New South Wales', short: 'NSW', kind: 'state',
    heroSub: 'Retatrutide and GLOW, supplied as complete, ready-to-assemble kits with a verifiable Novagen Certificate of Analysis. Dispatched fast from the Gold Coast to Sydney, Newcastle, Wollongong and right across NSW.',
    intro: 'NovaPeptides supplies New South Wales with premium, third-party-tested research peptides, sent as complete kits rather than a bare vial. Every order includes the reusable pen, bacteriostatic water, needle heads, an extraction syringe and a thermal hard case, so it arrives ready to assemble. We import from the most trusted, lab-tested manufacturers around the world, and every batch carries a verifiable Certificate of Analysis from Novagen. Whether you are in Sydney, the Hunter or a regional town, orders dispatch quickly from the Gold Coast with tracked shipping. Everything is supplied strictly for research and educational use.',
    ship: 'Sydney metro typically lands in 1 to 2 business days, with regional NSW in 2 to 4.',
    cities: ['Sydney','Newcastle','Wollongong','Central Coast','Hunter Valley','Wagga Wagga','Coffs Harbour','Port Macquarie','Albury','Tamworth','Orange','Dubbo'],
  },
  {
    slug: 'peptides-victoria', name: 'Victoria', short: 'VIC', kind: 'state',
    heroSub: 'Retatrutide and GLOW research kits, complete with the pen, bacteriostatic water and a verifiable Novagen COA. Sent fast from the Gold Coast to Melbourne, Geelong, Ballarat and across Victoria.',
    intro: 'Across Victoria, NovaPeptides is the considered choice for researchers who want more than a loose vial. Each kit ships complete, the reusable dosing pen, bacteriostatic water, needle heads, an extraction syringe and a protective thermal case, so there is nothing left to source separately. Our peptides come from the most trusted, lab-tested manufacturers worldwide, and every single batch is backed by an independent Novagen Certificate of Analysis you can read for yourself. From inner Melbourne to the regional centres, your order leaves the Gold Coast on tracked express shipping. Supplied for research and educational purposes only.',
    ship: 'Melbourne metro usually arrives in 2 to 3 business days, with regional Victoria in 3 to 5.',
    cities: ['Melbourne','Geelong','Ballarat','Bendigo','Shepparton','Mildura','Warrnambool','Frankston','Dandenong','Latrobe Valley'],
  },
  {
    slug: 'peptides-queensland', name: 'Queensland', short: 'QLD', kind: 'state',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA. Shipped from our Gold Coast base, often next business day, to Brisbane, Cairns, Townsville and across QLD.',
    intro: 'NovaPeptides is based on the Gold Coast, which makes Queensland our home turf and our fastest-served state. Every kit arrives complete and ready to assemble, the reusable pen, bacteriostatic water, needle heads, an extraction syringe and a thermal hard case all in the box. We source from the most trusted, lab-tested manufacturers in the world and verify every batch with an independent Novagen Certificate of Analysis. From Brisbane and the Gold Coast up to the Sunshine Coast, Cairns and the regional north, dispatch is quick and fully tracked. For research and educational use only.',
    ship: 'Being Gold Coast based, South East Queensland often arrives next business day, with regional and far-north QLD in 2 to 4.',
    cities: ['Brisbane','Gold Coast','Sunshine Coast','Townsville','Cairns','Toowoomba','Mackay','Rockhampton','Bundaberg','Hervey Bay'],
  },
  {
    slug: 'peptides-western-australia', name: 'Western Australia', short: 'WA', kind: 'state',
    heroSub: 'Retatrutide and GLOW research kits, complete and verified by a Novagen COA. Dispatched from the Gold Coast to Perth, Fremantle, Bunbury and across WA with tracked shipping.',
    intro: 'Distance is no barrier for Western Australian researchers, NovaPeptides ships nationwide and packs every order to travel well. Each kit is complete on arrival, with the reusable pen, bacteriostatic water, needle heads, an extraction syringe and an insulated thermal case included as standard. We import only from the most trusted, lab-tested manufacturers globally, and every batch is independently verified with a Novagen Certificate of Analysis. From Perth and Fremantle to the regional southwest and the north, your order leaves the Gold Coast on tracked express freight. Supplied strictly for research and educational use.',
    ship: 'Perth metro typically takes 4 to 6 business days by tracked express, with regional WA a little longer.',
    cities: ['Perth','Fremantle','Mandurah','Bunbury','Geraldton','Kalgoorlie','Albany','Broome','Rockingham','Joondalup'],
  },
  {
    slug: 'peptides-south-australia', name: 'South Australia', short: 'SA', kind: 'state',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA. Shipped from the Gold Coast to Adelaide and across South Australia.',
    intro: 'South Australian researchers get the same complete-kit standard NovaPeptides is known for nationwide. Rather than a bare vial, each order includes the reusable dosing pen, bacteriostatic water, needle heads, an extraction syringe and a thermal hard case, ready to assemble out of the box. Our peptides are sourced from the most trusted, lab-tested manufacturers in the world, and every batch carries an independent Novagen Certificate of Analysis. Whether you are in central Adelaide or regional SA, your order dispatches from the Gold Coast on tracked shipping. Research and educational use only.',
    ship: 'Adelaide metro usually arrives in 2 to 4 business days, with regional SA in 4 to 6.',
    cities: ['Adelaide','Mount Gambier','Whyalla','Murray Bridge','Port Augusta','Port Lincoln','Victor Harbor','Gawler'],
  },
  {
    slug: 'peptides-tasmania', name: 'Tasmania', short: 'TAS', kind: 'state',
    heroSub: 'Retatrutide and GLOW research kits, complete with pen, bacteriostatic water and a verifiable Novagen COA. Sent from the Gold Coast to Hobart, Launceston and across Tasmania.',
    intro: 'Tasmania is well served by NovaPeptides, with every order shipped complete so nothing has to be chased down locally. Inside each kit you will find the reusable pen, bacteriostatic water, needle heads, an extraction syringe and a protective thermal case. We work only with the most trusted, lab-tested manufacturers worldwide, and back every batch with an independent Novagen Certificate of Analysis you can request and read. From Hobart and Launceston to the northwest coast, your order travels from the Gold Coast on tracked express shipping. For research and educational purposes only.',
    ship: 'Hobart and Launceston typically arrive in 3 to 5 business days by tracked express.',
    cities: ['Hobart','Launceston','Devonport','Burnie','Ulverstone','Kingston','Sorell','New Norfolk'],
  },
  {
    slug: 'peptides-northern-territory', name: 'Northern Territory', short: 'NT', kind: 'state',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA. Dispatched from the Gold Coast to Darwin, Alice Springs and across the NT.',
    intro: 'NovaPeptides reaches every corner of the Northern Territory, packing each order to handle the distance and the climate. Every kit arrives complete, the reusable pen, bacteriostatic water, needle heads, an extraction syringe and an insulated thermal case all included. We import exclusively from the most trusted, lab-tested manufacturers around the world and verify each batch with an independent Novagen Certificate of Analysis. From Darwin to Alice Springs and the remote communities between, your order ships from the Gold Coast with full tracking. Supplied strictly for research and educational use.',
    ship: 'Darwin typically takes 4 to 6 business days by tracked express, with remote NT a little longer.',
    cities: ['Darwin','Alice Springs','Palmerston','Katherine','Nhulunbuy','Tennant Creek'],
  },
  {
    slug: 'peptides-act', name: 'Australian Capital Territory', short: 'ACT', kind: 'state',
    heroSub: 'Retatrutide and GLOW research kits, complete and verified by a Novagen COA. Shipped fast from the Gold Coast to Canberra and across the ACT.',
    intro: 'Researchers across the Australian Capital Territory choose NovaPeptides for complete, verified kits delivered fast. Each order arrives with the reusable dosing pen, bacteriostatic water, needle heads, an extraction syringe and a thermal hard case, ready to assemble. Our peptides are sourced from the most trusted, lab-tested manufacturers globally, and every batch is independently checked with a Novagen Certificate of Analysis. Across Canberra and the wider ACT, your order dispatches from the Gold Coast on tracked express shipping. Research and educational use only.',
    ship: 'Canberra typically arrives in 1 to 3 business days by tracked express.',
    cities: ['Canberra','Belconnen','Gungahlin','Tuggeranong','Woden','Civic','Dickson'],
  },

  // ---- CITIES ----
  {
    slug: 'peptides-sydney', name: 'Sydney', short: 'Sydney', kind: 'city', state: 'New South Wales',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA, delivered fast across Sydney, from the CBD and Eastern Suburbs to Parramatta and the Northern Beaches.',
    intro: 'NovaPeptides delivers premium, third-party-tested research peptides right across Sydney. Every kit ships complete, the reusable pen, bacteriostatic water, needle heads, an extraction syringe and a thermal hard case, so it is ready to assemble the moment it arrives. We import from the most trusted, lab-tested manufacturers in the world, and back every batch with a verifiable Novagen Certificate of Analysis. From the CBD and Inner West to the Eastern Suburbs, the North Shore and out to Western Sydney, dispatch is fast and fully tracked from our Gold Coast base. Supplied for research and educational use only.',
    ship: 'Most of greater Sydney receives orders in 1 to 2 business days by tracked express.',
    cities: ['Sydney CBD','Parramatta','Eastern Suburbs','Inner West','North Shore','Northern Beaches','Western Sydney','Sutherland Shire','Bondi','Liverpool'],
  },
  {
    slug: 'peptides-melbourne', name: 'Melbourne', short: 'Melbourne', kind: 'city', state: 'Victoria',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA, delivered across Melbourne, from the CBD to St Kilda, Richmond and the suburbs.',
    intro: 'Melbourne researchers turn to NovaPeptides for complete, lab-verified kits rather than a loose vial. Each order arrives with the reusable dosing pen, bacteriostatic water, needle heads, an extraction syringe and a protective thermal case included. We source only from the most trusted, lab-tested manufacturers worldwide, and every batch is independently verified by Novagen with a Certificate of Analysis you can read. From the CBD and inner suburbs like Carlton and Richmond out to the eastern and western suburbs, your order ships from the Gold Coast on tracked express. For research and educational use only.',
    ship: 'Greater Melbourne typically receives orders in 2 to 3 business days by tracked express.',
    cities: ['Melbourne CBD','St Kilda','Richmond','Carlton','South Yarra','Brunswick','Footscray','Box Hill','Dandenong','Frankston'],
  },
  {
    slug: 'peptides-brisbane', name: 'Brisbane', short: 'Brisbane', kind: 'city', state: 'Queensland',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA, delivered fast across Brisbane, often next business day from our nearby Gold Coast base.',
    intro: 'Brisbane is just up the road from our Gold Coast base, so NovaPeptides serves the city quickly and reliably. Every kit arrives complete, the reusable pen, bacteriostatic water, needle heads, an extraction syringe and a thermal hard case, ready to assemble. We import from the most trusted, lab-tested manufacturers in the world and verify every batch with an independent Novagen Certificate of Analysis. From the CBD and Fortitude Valley to Chermside, Mount Gravatt and the outer suburbs, dispatch is fast and fully tracked. Supplied strictly for research and educational use.',
    ship: 'Being so close to the Gold Coast, most of Brisbane receives orders next business day to 2 days.',
    cities: ['Brisbane CBD','Fortitude Valley','South Brisbane','Chermside','Mount Gravatt','Indooroopilly','North Lakes','Carindale','Ipswich','Logan'],
  },
  {
    slug: 'peptides-perth', name: 'Perth', short: 'Perth', kind: 'city', state: 'Western Australia',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA, shipped to Perth and surrounds with tracked express freight.',
    intro: 'NovaPeptides ships premium research peptides to Perth packed to make the cross-country trip with no fuss. Each kit arrives complete, the reusable pen, bacteriostatic water, needle heads, an extraction syringe and an insulated thermal case all in the box. Our peptides come only from the most trusted, lab-tested manufacturers globally, and every batch is independently verified with a Novagen Certificate of Analysis. From the CBD and Fremantle to Joondalup, Scarborough and the wider metro, your order leaves the Gold Coast on tracked express freight. For research and educational use only.',
    ship: 'Perth metro typically receives orders in 4 to 6 business days by tracked express freight.',
    cities: ['Perth CBD','Fremantle','Joondalup','Scarborough','Subiaco','Cannington','Midland','Rockingham','Mandurah','Armadale'],
  },
  {
    slug: 'peptides-adelaide', name: 'Adelaide', short: 'Adelaide', kind: 'city', state: 'South Australia',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA, delivered across Adelaide from the CBD to Glenelg and the suburbs.',
    intro: 'Adelaide researchers get the full NovaPeptides standard, complete kits, lab-verified, delivered to the door. Every order includes the reusable dosing pen, bacteriostatic water, needle heads, an extraction syringe and a thermal hard case, ready to assemble. We work only with the most trusted, lab-tested manufacturers in the world, and back every batch with an independent Novagen Certificate of Analysis. From the CBD and Glenelg to Norwood, Marion and the northern suburbs, your order dispatches from the Gold Coast on tracked shipping. Research and educational use only.',
    ship: 'Adelaide metro usually receives orders in 2 to 4 business days by tracked express.',
    cities: ['Adelaide CBD','Glenelg','Norwood','Prospect','Marion','Salisbury','Port Adelaide','Modbury','Mawson Lakes','Unley'],
  },
  {
    slug: 'peptides-gold-coast', name: 'Gold Coast', short: 'Gold Coast', kind: 'city', state: 'Queensland', prep: 'on the',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA, delivered same region, often next day, right here on the Gold Coast.',
    intro: 'The Gold Coast is home for NovaPeptides, so local researchers get the fastest service we offer. Every kit is complete and ready to assemble, the reusable pen, bacteriostatic water, needle heads, an extraction syringe and a thermal hard case all included. We import from the most trusted, lab-tested manufacturers worldwide and verify every batch with an independent Novagen Certificate of Analysis. From Surfers Paradise and Broadbeach to Southport, Burleigh and Robina, dispatch is immediate and fully tracked. Supplied for research and educational use only.',
    ship: 'As our home base, the Gold Coast often receives orders next business day.',
    cities: ['Surfers Paradise','Broadbeach','Southport','Burleigh Heads','Robina','Coomera','Palm Beach','Coolangatta','Nerang','Helensvale'],
  },
  {
    slug: 'peptides-canberra', name: 'Canberra', short: 'Canberra', kind: 'city', state: 'the ACT',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA, delivered across Canberra, from Civic to Belconnen, Gungahlin and Tuggeranong.',
    intro: 'Canberra researchers choose NovaPeptides for complete, verified kits delivered fast to the capital. Each order arrives with the reusable dosing pen, bacteriostatic water, needle heads, an extraction syringe and a thermal hard case, ready to assemble. Our peptides are sourced from the most trusted, lab-tested manufacturers globally, and every batch is independently checked with a Novagen Certificate of Analysis. From Civic and Dickson to Belconnen, Gungahlin, Woden and Tuggeranong, your order dispatches from the Gold Coast on tracked express shipping. Research and educational use only.',
    ship: 'Canberra typically receives orders in 1 to 3 business days by tracked express.',
    cities: ['Civic','Belconnen','Gungahlin','Tuggeranong','Woden','Dickson','Braddon','Kingston'],
  },
  {
    slug: 'peptides-hobart', name: 'Hobart', short: 'Hobart', kind: 'city', state: 'Tasmania',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA, delivered across Hobart, from the CBD to Sandy Bay and Glenorchy.',
    intro: 'NovaPeptides delivers premium research peptides across Hobart, every order shipped complete so nothing has to be sourced locally. Inside each kit is the reusable pen, bacteriostatic water, needle heads, an extraction syringe and a protective thermal case. We work only with the most trusted, lab-tested manufacturers in the world, and back every batch with an independent Novagen Certificate of Analysis you can request and read. From the CBD and Sandy Bay to Glenorchy, Kingston and the eastern shore, your order travels from the Gold Coast on tracked express. For research and educational use only.',
    ship: 'Hobart typically receives orders in 3 to 5 business days by tracked express.',
    cities: ['Hobart CBD','Sandy Bay','Glenorchy','Kingston','Battery Point','Bellerive','Moonah','Rosny'],
  },
  {
    slug: 'peptides-darwin', name: 'Darwin', short: 'Darwin', kind: 'city', state: 'the Northern Territory',
    heroSub: 'Retatrutide and GLOW complete research kits with a verifiable Novagen COA, shipped to Darwin and surrounds with tracked express and insulated packing.',
    intro: 'NovaPeptides ships to Darwin packed for the distance and the tropical climate, with an insulated thermal case in every order. Each kit arrives complete, the reusable pen, bacteriostatic water, needle heads, an extraction syringe and the thermal case all included. We import exclusively from the most trusted, lab-tested manufacturers around the world and verify each batch with an independent Novagen Certificate of Analysis. From the CBD to Palmerston, Casuarina and Nightcliff, your order ships from the Gold Coast with full tracking. Supplied strictly for research and educational use.',
    ship: 'Darwin typically receives orders in 4 to 6 business days by tracked express.',
    cities: ['Darwin CBD','Palmerston','Casuarina','Nightcliff','Fannie Bay','Stuart Park','Parap','Coconut Grove'],
  },
];

// ---- TEMPLATE ------------------------------------------------------------
const wa = msg => `https://wa.me/${WA}?text=${enc(msg)}`;

function faqFor(loc) {
  const inName = loc.kind === 'city' ? loc.name : loc.name;
  const regionalLine = loc.kind === 'city'
    ? `Yes. We deliver right across ${loc.name} and its surrounding suburbs, and we ship Australia-wide.`
    : `Yes. We ship Australia-wide, including the regional centres and towns right across ${loc.name}.`;
  return [
    { q: `Where can I buy research peptides ${loc.prep || 'in'} ${loc.name}?`, a: `You can order research peptides from NovaPeptides for delivery ${loc.prep || 'in'} ${loc.name}. Browse the Retatrutide and GLOW kits, message us on WhatsApp to confirm what you need, and we dispatch quickly from the Gold Coast with tracked shipping. ${loc.ship}` },
    { q: `How fast is shipping to ${inName}?`, a: `We dispatch quickly from the Gold Coast with tracked express shipping. ${loc.ship}` },
    { q: loc.kind === 'city' ? `Do you deliver across all of ${loc.name}?` : `Do you ship to regional ${loc.name}?`, a: regionalLine },
    { q: `What does "research use only" mean?`, a: `It means these products are supplied for laboratory and educational research. We are transparent about this because it is the truth.` },
    { q: `How are your peptides tested?`, a: `Every batch is third-party tested with a verifiable Certificate of Analysis from Novagen, the world's most trusted lab testing partner, which you can request and read.` },
  ];
}

function page(loc) {
  const f = faqFor(loc);
  const others = LOCATIONS.filter(l => l.slug !== loc.slug);
  const eyebrow = loc.kind === 'city' ? `RESEARCH PEPTIDES · ${loc.name.toUpperCase()}` : `RESEARCH PEPTIDES · ${loc.name.toUpperCase()}`;
  const where = `${loc.prep || 'in'} ${loc.name}`;
  const breadcrumbName = `Peptides ${loc.name}`;
  const abbr = (loc.kind === 'state' && loc.short && loc.short !== loc.name) ? ` (${loc.short})` : '';
  const citySpans = loc.cities.map(c => `<span>${c}</span>`).join('');
  const faqJson = f.map(x => `{"@type":"Question","name":${JSON.stringify(x.q)},"acceptedAnswer":{"@type":"Answer","text":${JSON.stringify(x.a)}}}`).join(',\n      ');
  const faqHtml = f.map((x, i) => `        <details class="faq-item"${i === 0 ? ' open' : ''}><summary class="faq-q"><span>${x.q}</span><span class="sign">+</span></summary><p class="faq-a">${x.a}</p></details>`).join('\n');
  const otherLinks = others.map(l => `        <a href="${l.slug}.html">${l.short === l.name ? l.name : l.name}</a>`).join('\n');
  const areaServed = loc.kind === 'city'
    ? `{"@type":"City","name":${JSON.stringify(loc.name)}}`
    : `{"@type":"State","name":${JSON.stringify(loc.name)}}`;
  const shipBlurbHeading = loc.kind === 'city' ? `Delivered right across ${loc.name}` : `Shipped right across ${loc.name}`;
  const shipBlurbIntro = loc.kind === 'city'
    ? `We deliver to every part of ${loc.name} with tracked express shipping from the Gold Coast. ${loc.ship} Areas we regularly deliver to include:`
    : `We deliver to metro and regional ${loc.name} with tracked express shipping from the Gold Coast. ${loc.ship} Areas we regularly ship to include:`;

  // peptide x city cross-link block (only for cities that have dedicated peptide pages)
  const CP_CITIES = { 'peptides-sydney': 'sydney', 'peptides-melbourne': 'melbourne', 'peptides-brisbane': 'brisbane', 'peptides-perth': 'perth', 'peptides-gold-coast': 'gold-coast', 'peptides-adelaide': 'adelaide' };
  const CP_PEPTIDES = [['bpc-157', 'BPC-157'], ['retatrutide', 'Retatrutide'], ['tb-500', 'TB-500'], ['ghk-cu', 'GHK-Cu']];
  const cpKey = CP_CITIES[loc.slug];
  const peptideCityBlock = cpKey ? `
  <!-- PEPTIDES IN THIS CITY -->
  <section class="block" style="padding-top:0;">
    <div class="wrap">
      <h2>Specific peptides ${where}</h2>
      <p style="max-width:60ch;margin:0 auto 22px;text-align:center;color:var(--body);">Researching a particular compound in ${loc.name}? Each guide below covers what it is studied for, where it sits in our kits, the Novagen COA and delivery to your door.</p>
      <div class="loclinks-grid">
${CP_PEPTIDES.map(([p, n]) => `        <a href="${p}-${cpKey}.html">${n} ${loc.name}</a>`).join('\n')}
      </div>
    </div>
  </section>
` : '';

  return `<!DOCTYPE html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Peptides ${loc.name}${abbr} | Research Kits &amp; Novagen COA | NovaPeptides</title>
<meta name="description" content="Buy research peptides ${where}. Premium, third-party-tested Retatrutide &amp; GLOW kits with a verifiable Novagen COA, dispatched fast from the Gold Coast. ${loc.ship} Research use only.">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="theme-color" content="#0c3b28">
<link rel="canonical" href="${SITE}/${loc.slug}.html">
<link rel="icon" type="image/png" href="np-assets/mark.png">
<meta property="og:type" content="website">
<meta property="og:title" content="Peptides ${loc.name}${abbr} | NovaPeptides">
<meta property="og:description" content="Premium third-party-tested research peptide kits delivered ${where}. Retatrutide and GLOW, Novagen COA. Research use only.">
<meta property="og:url" content="${SITE}/${loc.slug}.html">
<meta property="og:image" content="${SITE}/np-assets/opt/desktop-hero.jpg">
${shared.HEAD_ASSETS}
<script type="application/ld+json">
{
  "@context":"https://schema.org",
  "@graph":[
    {"@type":"Organization","@id":"${SITE}/#org","name":"NovaPeptides","url":"${SITE}/","logo":"${SITE}/np-assets/logo-trim.png","areaServed":${areaServed},"description":"Premium, third-party-tested research peptides supplied as complete kits, delivered ${where}. Research and educational use only."},
    {"@type":"BreadcrumbList","itemListElement":[
      {"@type":"ListItem","position":1,"name":"Home","item":"${SITE}/"},
      {"@type":"ListItem","position":2,"name":${JSON.stringify(breadcrumbName)},"item":"${SITE}/${loc.slug}.html"}
    ]},
    {"@type":"FAQPage","mainEntity":[
      ${faqJson}
    ]}
  ]
}
</script>
</head>
<body>

${shared.header({ enquireMsg: `Hi NovaPeptides, I'm in ${loc.name} and have a question about your kits.` })}
${shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'Locations', href: 'locations.html' }, { name: `Peptides ${loc.name}` }])}

<main id="main">
  <!-- HERO -->
  <section class="lhero">
    <div class="glow"></div>
    <div class="lhero-inner">
      <div class="eyebrow">${eyebrow}</div>
      <h1>Peptides ${loc.name}</h1>
      <p>${loc.heroSub}</p>
      <div class="lhero-cta">
        <a class="btn-wa" href="${wa(`Hi NovaPeptides, I'm in ${loc.name} and have a question about your kits.`)}" target="_blank" rel="noopener">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="#073b1e"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.8 14.04c-.24.68-1.4 1.3-1.93 1.38-.49.07-1.13.1-1.82-.11-.42-.13-.96-.31-1.65-.61-2.9-1.25-4.79-4.17-4.94-4.36-.14-.19-1.18-1.57-1.18-3 0-1.43.75-2.13 1.02-2.42.27-.29.58-.36.78-.36.19 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.83 2.01.9 2.16.07.14.12.31.02.5-.09.19-.14.31-.28.48-.14.17-.29.37-.42.5-.14.14-.28.29-.12.57.16.27.71 1.17 1.53 1.9 1.05.94 1.94 1.23 2.21 1.37.27.14.43.12.59-.07.16-.19.68-.79.86-1.06.18-.27.36-.22.61-.13.25.09 1.6.75 1.87.89.27.14.45.21.52.32.07.12.07.66-.17 1.34z"/></svg>
          Chat with us on WhatsApp
        </a>
        <a class="btn-ghost" href="/#kits">View the kits</a>
      </div>
    </div>
  </section>

  <!-- TRUST -->
  <div class="trust">
    <div class="trust-inner">
      <span class="trust-item"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#157a42" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="9"/></svg> Third-party tested</span>
      <span class="trust-item"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#157a42" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg> Novagen COA every batch</span>
      <span class="trust-item"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#157a42" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/></svg> Complete kit included</span>
      <span class="trust-item"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#157a42" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg> Fast tracked shipping</span>
    </div>
  </div>

  <!-- INTRO EDITORIAL -->
  <section class="block lead-block">
    <div class="wrap">
      <h2>Buy research peptides ${where}${abbr}</h2>
      <p>${loc.intro}</p>
    </div>
  </section>

  <!-- KITS (catalogue, no prices) -->
  <section class="block" id="kits" style="padding-top:0;">
    <div class="wrap">
      <h2>The kits available ${where}</h2>
      <div class="kits-grid">
        <div class="kit">
          <div class="kit-media"><img src="np-assets/rt60-kit-v2.jpg" alt="Retatrutide research peptide kit available ${loc.prep || 'in'} ${loc.name}" width="1000" height="1000" loading="lazy"></div>
          <span class="pill metabolic">METABOLIC</span>
          <h3>Retatrutide <span>Triple-agonist GLP-1, GIP and glucagon</span></h3>
          <p>A next-generation triple-receptor peptide studied for metabolic health, GLP-1, GIP and glucagon. Supplied as a complete kit, research use only.</p>
          <a class="kit-cta" href="${wa(`Hi NovaPeptides, I'm in ${loc.name} and interested in Retatrutide.`)}" target="_blank" rel="noopener">Enquire about Retatrutide</a>
        </div>
        <div class="kit">
          <div class="kit-media"><img src="np-assets/glow-kit-v2.jpg" alt="GLOW GHK-Cu BPC-157 TB-500 research peptide kit available ${loc.prep || 'in'} ${loc.name}" width="1000" height="1000" loading="lazy"></div>
          <span class="pill recovery">RECOVERY &amp; SKIN</span>
          <h3>GLOW <span>GHK-Cu · BPC-157 · TB-500 · 70mg</span></h3>
          <p>A regenerative blend studied for skin firmness, tissue repair and recovery. Supplied as a complete kit, research use only.</p>
          <a class="kit-cta" href="${wa(`Hi NovaPeptides, I'm in ${loc.name} and interested in GLOW.`)}" target="_blank" rel="noopener">Enquire about GLOW</a>
        </div>
      </div>
    </div>
  </section>

  <!-- COA -->
  <section class="coa">
    <div class="coa-inner">
      <img src="np-assets/novagen-coa.jpg" alt="Novagen Laboratories certificate of analysis" width="1024" height="1536" loading="lazy">
      <div class="coa-body">
        <div class="eyebrow">REAL CERTIFICATE OF ANALYSIS · NOVAGEN</div>
        <h2>Every ${loc.name} order is backed by a COA</h2>
        <p>No smoke, no mirrors. Each batch is independently verified by Novagen, the world's most trusted peptide testing lab, for purity, content and identity. Ask us and we will send the report.</p>
      </div>
    </div>
  </section>

  <!-- DELIVERY AREAS -->
  <section class="block">
    <div class="wrap">
      <h2>${shipBlurbHeading}</h2>
      <p>${shipBlurbIntro}</p>
      <div class="cities">
        ${citySpans}
      </div>
    </div>
  </section>
${peptideCityBlock}
  <!-- FAQ -->
  <section class="block" style="padding-top:0;">
    <div class="wrap" style="max-width:780px;">
      <h2>${loc.name}, questions answered</h2>
      <div class="faq-list">
${faqHtml}
      </div>
    </div>
  </section>

  <!-- CTA -->
  <section class="block" style="padding-top:0;">
    <div class="wrap">
      <div class="cta-panel">
        <h2>Researching peptides ${where}? Talk to us.</h2>
        <p>Reach out and we will walk you through the kits, the COAs, dosing and how it all goes together.</p>
        <div class="cta-actions">
          <a class="btn-wa" href="${wa(`Hi NovaPeptides, I'm in ${loc.name} and have a question.`)}" target="_blank" rel="noopener">Chat with us on WhatsApp</a>
          <a class="btn-ghost" href="pen-guide.html" style="border-color:rgba(255,255,255,.3);">Pen &amp; dosing guide</a>
        </div>
      </div>
    </div>
  </section>

  <!-- OTHER LOCATIONS -->
  <div class="loclinks">
    <div class="loclinks-inner">
      <h2>Research peptides in other locations</h2>
      <div class="loclinks-grid">
${otherLinks}
      </div>
    </div>
  </div>
</main>

${shared.footerAndFloat({ enquireMsg: `Hi NovaPeptides, I'm in ${loc.name} and have a question about your kits.` })}
${shared.SITE_JS}</body>
</html>
`;
}

// ---- WRITE (only when run directly, so require() of this file has no side effects) ----
if (require.main === module) {
const outDir = __dirname;
let count = 0;
for (const loc of LOCATIONS) {
  const html = page(loc);
  fs.writeFileSync(path.join(outDir, `${loc.slug}.html`), html, 'utf8');
  count++;
  console.log(`  ✓ ${loc.slug}.html  (${loc.kind}, ${loc.cities.length} areas)`);
}
console.log(`\nGenerated ${count} location pages.`);

// ---- SITEMAP + ROBOTS ----------------------------------------------------
const LASTMOD = '2026-07-20';
const urls = [
  { loc: `${SITE}/`, pri: '1.0' },
  { loc: `${SITE}/spring-energy-stack.html`, pri: '0.9', lm: '2026-09-22' },
  { loc: `${SITE}/ai.html`, pri: '0.9', lm: '2026-09-22' },
  { loc: `${SITE}/peptide-kits-australia.html`, pri: '0.9', lm: '2026-09-23' },
  { loc: `${SITE}/knowledge.html`, pri: '0.8', lm: '2026-09-23' },
  { loc: `${SITE}/llms.txt`, pri: '0.5', lm: '2026-09-22' },
  { loc: `${SITE}/peptides.html`, pri: '0.9' },
  { loc: `${SITE}/shop-peptides.html`, pri: '0.9' },
  { loc: `${SITE}/shop-wolverine-stack-oral.html`, pri: '0.9', lm: '2026-09-27' },
  { loc: `${SITE}/shop-kpv-oral.html`, pri: '0.9', lm: '2026-09-27' },
  { loc: `${SITE}/retatrutide-peptide.html`, pri: '0.8' },
  { loc: `${SITE}/bpc-157-peptide.html`, pri: '0.8' },
  { loc: `${SITE}/tb-500-peptide.html`, pri: '0.8' },
  { loc: `${SITE}/kpv-peptide.html`, pri: '0.8' },
  { loc: `${SITE}/ghk-cu-copper-peptide.html`, pri: '0.8' },
  { loc: `${SITE}/ss-31-elamipretide.html`, pri: '0.8' },
  { loc: `${SITE}/tesamorelin-peptide.html`, pri: '0.8' },
  { loc: `${SITE}/how-to-use-my-kit.html`, pri: '0.8' },
  { loc: `${SITE}/pen-guide.html`, pri: '0.7' },
  { loc: `${SITE}/glow-peptide-blend.html`, pri: '0.8' },
  { loc: `${SITE}/bpc-157-vs-tb-500.html`, pri: '0.7' },
  { loc: `${SITE}/retatrutide-vs-tirzepatide.html`, pri: '0.7' },
  { loc: `${SITE}/is-bpc-157-legal-australia.html`, pri: '0.7' },
  { loc: `${SITE}/brp-peptide-australia.html`, pri: '0.7' },
  { loc: `${SITE}/peptides-for-longevity-australia.html`, pri: '0.7' },
  { loc: `${SITE}/peptides-for-gut-health-australia.html`, pri: '0.7' },
  { loc: `${SITE}/peptides-for-sleep-australia.html`, pri: '0.7' },
  { loc: `${SITE}/is-pt-141-legal-australia.html`, pri: '0.7' },
  { loc: `${SITE}/is-tb-500-legal-australia.html`, pri: '0.7' },
  { loc: `${SITE}/wegovy-vs-ozempic-australia.html`, pri: '0.7' },
  { loc: `${SITE}/mounjaro-vs-ozempic-australia.html`, pri: '0.7' },
  { loc: `${SITE}/peptides-for-skin-australia.html`, pri: '0.7' },
  { loc: `${SITE}/peptides-vs-sarms-australia.html`, pri: '0.7' },
  { loc: `${SITE}/tirzepatide-vs-semaglutide.html`, pri: '0.7' },
  { loc: `${SITE}/is-semaglutide-legal-australia.html`, pri: '0.7' },
  { loc: `${SITE}/ss-31-australia.html`, pri: '0.7' },
  { loc: `${SITE}/tb-500-australia.html`, pri: '0.7' },
  { loc: `${SITE}/ghk-cu-australia.html`, pri: '0.7' },
  { loc: `${SITE}/vk2735-australia.html`, pri: '0.7' },
  { loc: `${SITE}/pemvidutide-australia.html`, pri: '0.7' },
  { loc: `${SITE}/pt-141-australia.html`, pri: '0.7' },
  { loc: `${SITE}/is-tirzepatide-legal-australia.html`, pri: '0.7' },
  { loc: `${SITE}/mazdutide-australia.html`, pri: '0.7' },
  { loc: `${SITE}/amycretin-australia.html`, pri: '0.7' },
  { loc: `${SITE}/orforglipron-australia.html`, pri: '0.7' },
  { loc: `${SITE}/tga-peptide-rules-australia-2026.html`, pri: '0.7' },
  { loc: `${SITE}/peptide-reconstitution-calculator-australia.html`, pri: '0.7' },
  { loc: `${SITE}/peptide-half-life-explained.html`, pri: '0.7' },
  { loc: `${SITE}/tesamorelin-australia.html`, pri: '0.7' },
  { loc: `${SITE}/cagrilintide-vs-semaglutide.html`, pri: '0.7' },
  { loc: `${SITE}/peptides-for-anti-ageing-australia.html`, pri: '0.7' },
  { loc: `${SITE}/survodutide-australia.html`, pri: '0.7' },
  { loc: `${SITE}/peptides-for-muscle-growth-australia.html`, pri: '0.7' },
  { loc: `${SITE}/cagrilintide-australia.html`, pri: '0.7' },
  { loc: `${SITE}/peptides-for-recovery-australia.html`, pri: '0.7' },
  { loc: `${SITE}/cagrisema-australia.html`, pri: '0.7' },
  { loc: `${SITE}/peptides-for-weight-loss-australia.html`, pri: '0.7' },
  { loc: `${SITE}/retatrutide-vs-semaglutide.html`, pri: '0.7' },
  { loc: `${SITE}/is-retatrutide-legal-australia.html`, pri: '0.7' },
  { loc: `${SITE}/where-to-buy-research-peptides-australia.html`, pri: '0.7' },
  { loc: `${SITE}/retatrutide-australia.html`, pri: '0.7' },
  { loc: `${SITE}/bacteriostatic-water-peptides.html`, pri: '0.6' },
  { loc: `${SITE}/how-to-reconstitute-peptides.html`, pri: '0.6' },
  { loc: `${SITE}/what-is-a-research-peptide.html`, pri: '0.7' },
  { loc: `${SITE}/how-to-read-a-peptide-coa.html`, pri: '0.7' },
  { loc: `${SITE}/ghk-cu-vs-bpc-157.html`, pri: '0.7' },
  { loc: `${SITE}/wolverine-stack-guide.html`, pri: '0.7' },
  { loc: `${SITE}/klow-blend-guide.html`, pri: '0.7' },
  { loc: `${SITE}/kpv-for-gut-health.html`, pri: '0.7' },
  { loc: `${SITE}/peptide-storage-and-shelf-life.html`, pri: '0.6' },
  { loc: `${SITE}/peptide-needles-and-syringes.html`, pri: '0.6' },
  { loc: `${SITE}/peptide-pen-vs-insulin-needle.html`, pri: '0.7' },
  { loc: `${SITE}/tirzepatide-australia.html`, pri: '0.8' },
  { loc: `${SITE}/semaglutide-australia.html`, pri: '0.8' },
  { loc: `${SITE}/mots-c-australia.html`, pri: '0.7' },
  { loc: `${SITE}/nad-plus-australia.html`, pri: '0.7' },
  { loc: `${SITE}/ipamorelin-australia.html`, pri: '0.7' },
  { loc: `${SITE}/cjc-1295-australia.html`, pri: '0.7' },
  { loc: `${SITE}/semax-australia.html`, pri: '0.7' },
  { loc: `${SITE}/selank-australia.html`, pri: '0.7' },
  { loc: `${SITE}/hgh-australia.html`, pri: '0.7' },
  { loc: `${SITE}/aod-9604-australia.html`, pri: '0.7' },
  { loc: `${SITE}/melanotan-2-australia.html`, pri: '0.7' },
  { loc: `${SITE}/eli-lilly-tirzepatide-australia.html`, pri: '0.7' },
  { loc: `${SITE}/wholesale.html`, pri: '0.6' },
  { loc: `${SITE}/blog.html`, pri: '0.8' },
  { loc: `${SITE}/hcg-australia.html`, pri: '0.7' },
  { loc: `${SITE}/l-carnitine-australia.html`, pri: '0.7' },
  { loc: `${SITE}/lemon-bottle-australia.html`, pri: '0.7' },
  { loc: `${SITE}/dsip-australia.html`, pri: '0.7' },
  { loc: `${SITE}/ara-290-australia.html`, pri: '0.7' },
  { loc: `${SITE}/vip-australia.html`, pri: '0.7' },
  { loc: `${SITE}/thymosin-alpha-1-australia.html`, pri: '0.7' },
  { loc: `${SITE}/cjc-1295-ipamorelin-australia.html`, pri: '0.7' },
  { loc: `${SITE}/ghrp-2-australia.html`, pri: '0.7' },
  { loc: `${SITE}/ghrp-6-australia.html`, pri: '0.7' },
  { loc: `${SITE}/sermorelin-australia.html`, pri: '0.7' },
  { loc: `${SITE}/matrixyl-australia.html`, pri: '0.7' },
  { loc: `${SITE}/snap-8-australia.html`, pri: '0.7' },
  { loc: `${SITE}/melanotan-1-australia.html`, pri: '0.7' },
  { loc: `${SITE}/epithalon-australia.html`, pri: '0.7' },
  { loc: `${SITE}/5-amino-1mq-australia.html`, pri: '0.7' },
  { loc: `${SITE}/semax-selank-australia.html`, pri: '0.7' },
  { loc: `${SITE}/kisspeptin-australia.html`, pri: '0.7' },
  { loc: `${SITE}/b12-australia.html`, pri: '0.7' },
  { loc: `${SITE}/sourcing-and-testing.html`, pri: '0.7' },
  { loc: `${SITE}/locations.html`, pri: '0.7' },
  { loc: `${SITE}/about.html`, pri: '0.6' },
  { loc: `${SITE}/contact.html`, pri: '0.5' },
  { loc: `${SITE}/research-use-only.html`, pri: '0.5' },
  { loc: `${SITE}/privacy.html`, pri: '0.3' },
  ...LOCATIONS.map(l => ({ loc: `${SITE}/${l.slug}.html`, pri: '0.8' })),
  // city x peptide programmatic landing pages (built by build-citypeptide.js)
  ...['bpc-157', 'retatrutide', 'tb-500', 'ghk-cu'].flatMap(p =>
    ['sydney', 'melbourne', 'brisbane', 'perth', 'gold-coast', 'adelaide'].map(c =>
      ({ loc: `${SITE}/${p}-${c}.html`, pri: '0.7' }))),
];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${u.lm || LASTMOD}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${u.pri}</priority>\n  </url>`).join('\n')}
</urlset>
`;
fs.writeFileSync(path.join(outDir, 'sitemap.xml'), sitemap, 'utf8');
console.log(`  ✓ sitemap.xml  (${urls.length} urls)`);

// Explicitly welcome the AI search/citation crawlers. Blocking these (even by
// accident under a broad rule) silently removes NovaPeptides from ChatGPT,
// Perplexity and Claude answers. OAI-SearchBot / PerplexityBot / Claude-SearchBot
// govern SEARCH CITATION; GPTBot / ClaudeBot / Google-Extended also allow model
// training. All are allowed here so the store is eligible to be recommended.
const robots = `User-agent: *
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: GPTBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Perplexity-User
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: Claude-User
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: Applebot-Extended
Allow: /

Sitemap: ${SITE}/sitemap.xml
`;
fs.writeFileSync(path.join(outDir, 'robots.txt'), robots, 'utf8');
console.log('  ✓ robots.txt');
}

// Export the slug list so other scripts (homepage links) can reuse it.
module.exports = { LOCATIONS };
