/* =====================================================================
   build-howto.js — Peptide Cartel "How to use your kit" video page
   A dedicated, SEO-rich page featuring the two instructional videos:
   Step 1 Reconstituting (YouTube) and Step 2 Filling the pen (self-hosted mp4).
   Uses the shared chrome (build-shared) + loc.css, with its own scoped
   video-card styles and an on-demand play handler (data-video / data-mp4).
   Run: node build-howto.js
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const shared = require('./build-shared');

const SITE = 'https://peptidecartelaustralia.com';
const SLUG = 'how-to-use-my-kit.html';
const URL = SITE + '/' + SLUG;
const PUBLISH = '2026-06-25';
const ENQUIRE = "Hi Peptide Cartel, I'm following the how-to videos and have a question about my kit.";

const TITLE = 'How to Use Your Peptide Kit | Reconstitution & Pen Videos | Peptide Cartel';
const DESC = 'Two short videos show how to reconstitute your Peptide Cartel research kit and fill your dosing pen. Clear, step by step. Research use only.';
const OG_IMG = SITE + '/np-assets/opt/desktop-hero.jpg';

/* ---- structured data: breadcrumb + two videos + FAQ ---- */
const jsonld = [
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": "Home", "item": SITE + '/' },
      { "@type": "ListItem", "position": 2, "name": "How to use your kit", "item": URL }
    ]
  },
  {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    "name": "Reconstituting your peptides with bacteriostatic water",
    "description": "A short guide showing how to reconstitute research peptides by drawing bacteriostatic water and adding it slowly to the vial, then swirling gently. Research use only.",
    "thumbnailUrl": [SITE + '/np-assets/opt/video-thumb.jpg'],
    "uploadDate": PUBLISH,
    "contentUrl": "https://www.youtube.com/watch?v=APpVFoU3GlU",
    "embedUrl": "https://www.youtube.com/embed/APpVFoU3GlU",
    "publisher": { "@type": "Organization", "name": "Peptide Cartel", "logo": { "@type": "ImageObject", "url": SITE + '/np-assets/logo-green.png' } }
  },
  {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    "name": "Filling your peptide pen, step by step",
    "description": "A short guide showing how to load reconstituted research peptide into the dosing pen, ready to dial a dose. Research use only.",
    "thumbnailUrl": [SITE + '/np-assets/opt/video-thumb-pen.jpg'],
    "uploadDate": PUBLISH,
    "duration": "PT2M24S",
    "contentUrl": SITE + '/np-assets/filling-the-pen.mp4',
    "publisher": { "@type": "Organization", "name": "Peptide Cartel", "logo": { "@type": "ImageObject", "url": SITE + '/np-assets/logo-green.png' } }
  },
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "mainEntity": [
      { "@type": "Question", "name": "Do I need any experience to use the kit?", "acceptedAnswer": { "@type": "Answer", "text": "No. The two videos on this page walk you through reconstituting your peptides and filling your pen. If anything is unclear, message us on WhatsApp and we will guide you through it." } },
      { "@type": "Question", "name": "What do I use to mix the peptides?", "acceptedAnswer": { "@type": "Answer", "text": "Bacteriostatic water, which is included in every kit. You draw it with the syringe, add it slowly to the vial and swirl gently, never shake." } },
      { "@type": "Question", "name": "How should I store the kit between uses?", "acceptedAnswer": { "@type": "Answer", "text": "Return the vial to the thermal case and refrigerate at 2 to 8 degrees Celsius between uses." } }
    ]
  }
];

const PLAY_SVG = '<svg width="30" height="30" viewBox="0 0 24 24" fill="#0B0B0B" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
const CHECK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#157a42" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
const ARROW = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg>';

/* ---- the four assembly steps (two are captured on video) ---- */
const STEPS = [
  { n: '01', img: 'np-assets/step-recon-v2.jpg', alt: 'Reconstitute: adding bacteriostatic water to the peptide vial with a syringe', h: 'Reconstitute', p: 'Draw bacteriostatic water with the syringe and add it slowly to the peptide vial. Swirl gently, never shake.', video: 'Video 1' },
  { n: '02', img: 'np-assets/step-draw-v2.jpg', alt: 'Draw your dose: measuring the reconstituted peptide into the syringe', h: 'Draw your dose', p: 'Use the extraction syringe to measure your starting amount accurately from the reconstituted vial.', video: '' },
  { n: '03', img: 'np-assets/step-load-v2.jpg', alt: 'Load the pen: twisting a fresh needle head onto the aluminium peptide pen', h: 'Load the pen', p: 'Transfer into the aluminium pen and twist on a fresh needle head, ready for a clean, precise dose.', video: 'Video 2' },
  { n: '04', img: 'np-assets/step-store-v2.jpg', alt: 'Dose and store: dialling the dose on the pen, then refrigerating the kit', h: 'Dose & store', p: 'Dial your amount on the pen, then return the vial to the case and refrigerate at 2 to 8&#8201;°C between uses.', video: '' }
];

function stepCard(s) {
  return (
'          <div class="ht-step">\n' +
'            <div class="ht-step-media"><img src="' + s.img + '" alt="' + s.alt + '" width="1000" height="1000" loading="lazy">' +
(s.video ? '<span class="ht-step-vtag">' + s.video + '</span>' : '') + '</div>\n' +
'            <span class="ht-step-n"><b>STEP</b> ' + s.n + '</span>\n' +
'            <h3>' + s.h + '</h3>\n' +
'            <p>' + s.p + '</p>\n' +
'          </div>\n'
  );
}

/* ---- one video card (frame + thumbnail + caption) ---- */
function videoCard(o) {
  var frameAttr = o.mp4 ? ('data-mp4="' + o.mp4 + '"') : ('data-video="' + o.youtube + '"');
  return (
'        <div class="video-card" id="' + o.id + '">\n' +
'          <div class="frame" ' + frameAttr + ' data-title="' + o.title + '">\n' +
'            <button class="play" type="button" aria-label="Play: ' + o.title + '">\n' +
'              <img src="' + o.thumb + '" alt="' + o.thumbAlt + '" width="1672" height="941" loading="lazy">\n' +
'              <span class="scrim"></span>\n' +
'              <span class="playbtn">' + PLAY_SVG + '</span>\n' +
'              <span class="vlabel"><b>' + o.step + '</b> ' + o.label + '</span>\n' +
'            </button>\n' +
'          </div>\n' +
'          <div class="cap">\n' +
'            <h3>' + o.capH + '</h3>\n' +
'            <p>' + o.capP + '</p>\n' +
'          </div>\n' +
'        </div>\n'
  );
}

const videoCards =
  videoCard({
    id: 'reconstitute', youtube: 'APpVFoU3GlU',
    title: 'Reconstituting your peptides with bacteriostatic water',
    thumb: 'np-assets/opt/video-thumb.jpg',
    thumbAlt: 'How to reconstitute your peptides with bacteriostatic water, video thumbnail',
    step: 'Video 1', label: 'Reconstituting',
    capH: 'Reconstituting your peptides',
    capP: 'How to mix bacteriostatic water into your vial, the right way.'
  }) +
  videoCard({
    id: 'fill', mp4: 'np-assets/filling-the-pen.mp4',
    title: 'Filling your peptide pen, step by step',
    thumb: 'np-assets/opt/video-thumb-pen.jpg',
    thumbAlt: 'How to fill your peptide pen, step by step, video thumbnail',
    step: 'Video 2', label: 'Filling the pen',
    capH: 'Filling your peptide pen',
    capP: 'Loading your reconstituted peptide into the pen, ready to dose.'
  });

const STYLE = `
  .ht-hero{ background:linear-gradient(180deg,#0f0f0f 0%, #0B0B0B 100%); border-bottom:1px solid rgba(201,162,39,.18); padding:clamp(40px,6vw,72px) 0 clamp(36px,5vw,60px); }
  .ht-hero .wrap{ max-width:820px; text-align:center; }
  .ht-eyebrow{ font-family:var(--label); font-weight:600; font-size:12px; letter-spacing:.08em; text-transform:uppercase; color:var(--accent); margin-bottom:14px; }
  .ht-hero h1{ font-family:'Plus Jakarta Sans',sans-serif; font-weight:800; font-size:clamp(30px,5vw,46px); line-height:1.08; color:var(--navy); margin:0 0 16px; letter-spacing:-.01em; }
  .ht-hero .lead{ font-size:clamp(16px,2.2vw,19px); line-height:1.6; color:var(--muted); margin:0 auto 24px; max-width:640px; }
  .ht-actions{ display:flex; flex-wrap:wrap; gap:12px; justify-content:center; }
  .ht-btn{ display:inline-flex; align-items:center; gap:9px; font-weight:700; font-size:15.5px; border-radius:12px; padding:14px 22px; text-decoration:none; transition:transform .15s, background .15s, box-shadow .15s; }
  .ht-btn-primary{ background:linear-gradient(135deg,#E8C66B,#C9A227); color:#0B0B0B; box-shadow:0 8px 22px rgba(201,162,39,.28); }
  .ht-btn-primary:hover{ filter:brightness(1.07); transform:translateY(-1px); }
  .ht-btn-ghost{ background:transparent; color:#E8C66B; border:1.5px solid rgba(201,162,39,.4); }
  .ht-btn-ghost:hover{ border-color:#C9A227; background:rgba(201,162,39,.08); }
  .ht-ruo{ margin:22px 0 0; font-family:var(--label); font-size:12px; letter-spacing:.01em; color:#8E887A; text-transform:none; }

  .ht-sec{ padding:clamp(48px,6vw,84px) 0; }
  .ht-sec.tint{ background:var(--surface2); border-top:1px solid var(--line); border-bottom:1px solid var(--line); }
  .ht-head{ text-align:center; max-width:680px; margin:0 auto clamp(30px,4vw,48px); }
  .ht-head .ht-eyebrow{ margin-bottom:11px; }
  .ht-head h2{ font-family:'Plus Jakarta Sans',sans-serif; font-weight:800; font-size:clamp(24px,3.6vw,34px); line-height:1.15; color:var(--navy); margin:0 0 12px; letter-spacing:-.01em; }
  .ht-head p{ font-size:16px; line-height:1.6; color:var(--muted); margin:0; }

  /* four-step strip */
  .ht-steps{ display:grid; grid-template-columns:repeat(4,1fr); gap:20px; max-width:var(--maxw); margin:0 auto; }
  .ht-step{ text-align:left; }
  .ht-step-media{ position:relative; border-radius:16px; overflow:hidden; border:1px solid rgba(201,162,39,.16); aspect-ratio:1/1; background:#0f0f0f; box-shadow:var(--shadow-soft); }
  .ht-step-media img{ width:100%; height:100%; object-fit:cover; display:block; }
  .ht-step-vtag{ position:absolute; top:12px; left:12px; font-family:var(--label); font-size:11px; font-weight:700; letter-spacing:.02em; color:#0B0B0B; background:linear-gradient(135deg,#E8C66B,#C9A227); padding:5px 10px; border-radius:999px; }
  .ht-step-n{ display:inline-block; font-family:var(--label); font-size:12px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:var(--accent); margin:14px 0 4px; }
  .ht-step-n b{ color:var(--blue-light2); font-weight:800; }
  .ht-step h3{ font-weight:700; font-size:17px; color:var(--navy); margin:0 0 6px; }
  .ht-step p{ margin:0; font-size:14px; line-height:1.55; color:var(--muted); }

  /* video cards (self-contained, mirrors homepage) */
  .videos{ display:flex; flex-wrap:wrap; justify-content:center; gap:24px; max-width:var(--maxw); margin:0 auto; }
  .video-card{ flex:1 1 380px; max-width:540px; scroll-margin-top:90px; }
  .video-card .frame{ position:relative; border-radius:20px; overflow:hidden; border:1px solid var(--line2); box-shadow:var(--shadow-soft); aspect-ratio:16/9; background:var(--navy); }
  .video-card .frame button.play{ position:absolute; inset:0; width:100%; height:100%; padding:0; border:0; background:none; cursor:pointer; display:block; }
  .video-card .frame img{ position:absolute; inset:0; width:100%; height:100%; object-fit:cover; display:block; }
  .video-card .frame .scrim{ position:absolute; inset:0; background:linear-gradient(180deg, rgba(8,8,8,0) 55%, rgba(8,8,8,.45)); }
  .video-card .frame .playbtn{ position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); width:76px; height:76px; border-radius:50%; background:rgba(255,255,255,.95); display:flex; align-items:center; justify-content:center; box-shadow:0 16px 40px rgba(0,0,0,.35); transition:transform .15s, background .15s; }
  .video-card .frame button.play:hover .playbtn{ transform:translate(-50%,-50%) scale(1.07); background:#fff; }
  .video-card .frame .vlabel{ position:absolute; left:18px; bottom:16px; display:inline-flex; align-items:center; gap:7px; font-size:12.5px; font-weight:600; color:#F3EEE3; background:rgba(8,8,8,.82); border:1px solid rgba(201,162,39,.25); padding:7px 13px; border-radius:999px; }
  .video-card .frame .vlabel b{ font-weight:800; color:#E8C66B; }
  .video-card .frame iframe, .video-card .frame video{ position:absolute; inset:0; width:100%; height:100%; border:0; background:#000; }
  .video-card .cap{ margin-top:16px; }
  .video-card .cap h3{ font-weight:700; font-size:19px; color:var(--navy); margin:0 0 4px; }
  .video-card .cap p{ margin:0; font-size:14.5px; line-height:1.55; color:var(--muted); }

  /* before you start + next steps */
  .ht-grid{ display:grid; grid-template-columns:1fr 1fr; gap:24px; max-width:var(--maxw); margin:0 auto; }
  .ht-panel{ background:#141414; border:1px solid rgba(201,162,39,.16); border-radius:20px; padding:28px; box-shadow:var(--shadow-soft); }
  .ht-panel h3{ font-family:'Plus Jakarta Sans',sans-serif; font-weight:800; font-size:20px; color:var(--navy); margin:0 0 16px; }
  .ht-list{ list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:12px; }
  .ht-list li{ display:flex; gap:11px; align-items:flex-start; font-size:15px; line-height:1.5; color:var(--navy); }
  .ht-list li svg{ flex:none; margin-top:2px; }
  .ht-nextlinks{ display:flex; flex-direction:column; gap:12px; margin-top:4px; }
  .ht-nextlink{ display:flex; align-items:center; justify-content:space-between; gap:14px; padding:16px 18px; border:1px solid var(--line2); border-radius:14px; text-decoration:none; color:var(--navy); font-weight:700; font-size:15.5px; transition:border-color .15s, background .15s, transform .15s; }
  .ht-nextlink:hover{ border-color:#C9A227; background:rgba(201,162,39,.08); transform:translateY(-1px); }
  .ht-nextlink small{ display:block; font-weight:500; font-size:13px; color:var(--muted); margin-top:3px; }
  .ht-nextlink .ht-nl-ic{ color:var(--blue); flex:none; }

  /* help CTA */
  .ht-help{ text-align:center; }
  .ht-help .ht-help-card{ max-width:760px; margin:0 auto; background:linear-gradient(180deg,#141414,#0f0f0f); border:1px solid rgba(201,162,39,.25); border-radius:24px; padding:clamp(34px,5vw,52px); color:#F3EEE3; }
  .ht-help-card h2{ font-family:'Plus Jakarta Sans',sans-serif; font-weight:800; font-size:clamp(24px,3.4vw,32px); color:#F3EEE3; margin:0 0 12px; }
  .ht-help-card p{ font-size:16px; line-height:1.6; color:#C9C3B6; margin:0 auto 24px; max-width:520px; }
  .ht-wa{ display:inline-flex; align-items:center; gap:10px; background:#25D366; color:#073b1e; font-weight:800; font-size:16px; border-radius:14px; padding:15px 26px; text-decoration:none; box-shadow:0 10px 30px rgba(37,211,102,.35); transition:transform .15s; }
  .ht-wa:hover{ transform:translateY(-2px); }

  /* FAQ */
  .ht-faq-wrap{ max-width:760px; margin:0 auto; }
  .ht-faq{ border:1px solid rgba(201,162,39,.16); border-radius:16px; background:#141414; margin-bottom:12px; overflow:hidden; box-shadow:var(--shadow-soft); }
  .ht-faq summary{ list-style:none; cursor:pointer; padding:20px 22px; font-family:'Plus Jakarta Sans',sans-serif; font-weight:700; font-size:17px; color:var(--navy); display:flex; align-items:center; justify-content:space-between; gap:14px; }
  .ht-faq summary::-webkit-details-marker{ display:none; }
  .ht-faq summary .sign{ flex:none; width:26px; height:26px; border-radius:50%; background:rgba(201,162,39,.14); color:#E8C66B; font-weight:800; font-size:18px; display:flex; align-items:center; justify-content:center; transition:transform .2s; }
  .ht-faq[open] summary .sign{ transform:rotate(45deg); }
  .ht-faq .ht-faq-a{ padding:0 22px 20px; font-size:15.5px; line-height:1.6; color:var(--muted); }

  @media (max-width:860px){
    .ht-steps{ grid-template-columns:repeat(2,1fr); gap:16px; }
    .ht-grid{ grid-template-columns:1fr; }
  }
  @media (max-width:520px){
    .ht-steps{ grid-template-columns:1fr 1fr; }
    .ht-btn{ width:100%; justify-content:center; }
  }
`;

const html =
'<!doctype html>\n' +
'<html lang="en-AU">\n' +
'<head>\n' +
'<meta charset="utf-8">\n' +
'<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
'<title>' + TITLE + '</title>\n' +
'<meta name="description" content="' + DESC + '">\n' +
'<link rel="canonical" href="' + URL + '">\n' +
'<meta name="robots" content="index, follow, max-image-preview:large">\n' +
'<meta name="theme-color" content="#0B0B0B">\n' +
'<meta property="og:type" content="website">\n' +
'<meta property="og:site_name" content="Peptide Cartel">\n' +
'<meta property="og:title" content="How to use your peptide kit, in two short videos">\n' +
'<meta property="og:description" content="' + DESC + '">\n' +
'<meta property="og:url" content="' + URL + '">\n' +
'<meta property="og:image" content="' + OG_IMG + '">\n' +
'<meta property="og:image:width" content="1200">\n' +
'<meta property="og:image:height" content="630">\n' +
'<meta name="twitter:card" content="summary_large_image">\n' +
'<meta name="twitter:title" content="How to use your peptide kit, in two short videos">\n' +
'<meta name="twitter:description" content="' + DESC + '">\n' +
'<meta name="twitter:image" content="' + OG_IMG + '">\n' +
'<link rel="icon" type="image/png" href="np-assets/mark.png">\n' +
shared.HEAD_ASSETS +
'<style>' + STYLE + '</style>\n' +
jsonld.map(function (o) { return '<script type="application/ld+json">' + JSON.stringify(o) + '</script>'; }).join('\n') + '\n' +
'</head>\n' +
'<body>\n' +
shared.header({ enquireMsg: ENQUIRE }) +
shared.breadcrumb([{ name: 'Home', href: '/' }, { name: 'How to use your kit' }]) +
'<main id="main">\n' +

/* HERO */
'  <section class="ht-hero">\n' +
'    <div class="wrap">\n' +
'      <div class="ht-eyebrow">Get started</div>\n' +
'      <h1>How to use your peptide kit</h1>\n' +
'      <p class="lead">Two short videos show you exactly how to reconstitute your peptides and fill your dosing pen. No experience needed, just follow along.</p>\n' +
'      <div class="ht-actions">\n' +
'        <a class="ht-btn ht-btn-primary" href="#videos">Watch the videos ' + ARROW + '</a>\n' +
'        <a class="ht-btn ht-btn-ghost" href="pen-guide.html">Open the dosing tool</a>\n' +
'      </div>\n' +
'      <p class="ht-ruo">Research use only.</p>\n' +
'    </div>\n' +
'  </section>\n\n' +

/* FOUR STEPS */
'  <section class="ht-sec">\n' +
'    <div class="wrap" style="max-width:var(--maxw);">\n' +
'      <div class="ht-head">\n' +
'        <div class="ht-eyebrow">The full picture</div>\n' +
'        <h2>Your kit goes together in four steps</h2>\n' +
'        <p>Everything you need is in the box. Two of these steps, mixing and loading, are covered in the videos below.</p>\n' +
'      </div>\n' +
'      <div class="ht-steps">\n' +
STEPS.map(stepCard).join('') +
'      </div>\n' +
'    </div>\n' +
'  </section>\n\n' +

/* VIDEOS */
'  <section class="ht-sec tint" id="videos">\n' +
'    <div class="wrap" style="max-width:var(--maxw);">\n' +
'      <div class="ht-head">\n' +
'        <div class="ht-eyebrow">Watch it done</div>\n' +
'        <h2>The two key steps, on video</h2>\n' +
'        <p>Never done this before? These short, clear walkthroughs take you from a sealed vial to a loaded pen.</p>\n' +
'      </div>\n' +
'      <div class="videos">\n' +
videoCards +
'      </div>\n' +
'    </div>\n' +
'  </section>\n\n' +

/* BEFORE YOU START + NEXT STEPS */
'  <section class="ht-sec">\n' +
'    <div class="wrap" style="max-width:var(--maxw);">\n' +
'      <div class="ht-grid">\n' +
'        <div class="ht-panel">\n' +
'          <h3>Before you start</h3>\n' +
'          <ul class="ht-list">\n' +
'            <li>' + CHECK + '<span>Have your kit on a clean, flat surface with good light.</span></li>\n' +
'            <li>' + CHECK + '<span>Check the kit contains your peptide vial, bacteriostatic water, the pen, needle heads, an extraction syringe and the thermal case.</span></li>\n' +
'            <li>' + CHECK + '<span>Wash your hands and wipe the vial tops before you begin.</span></li>\n' +
'            <li>' + CHECK + '<span>Swirl gently to mix, never shake the vial.</span></li>\n' +
'            <li>' + CHECK + '<span>Refrigerate at 2 to 8&#8201;°C between uses.</span></li>\n' +
'          </ul>\n' +
'        </div>\n' +
'        <div class="ht-panel">\n' +
'          <h3>Once your pen is loaded</h3>\n' +
'          <div class="ht-nextlinks">\n' +
'            <a class="ht-nextlink" href="pen-guide.html"><span>Pen &amp; dosing tool<small>Turn your amount into exact pen clicks, no maths.</small></span><span class="ht-nl-ic">' + ARROW + '</span></a>\n' +
'            <a class="ht-nextlink" href="how-to-reconstitute-peptides.html"><span>Reconstitution guide<small>The full written walkthrough and mixing ratios.</small></span><span class="ht-nl-ic">' + ARROW + '</span></a>\n' +
'            <a class="ht-nextlink" href="peptides.html"><span>Peptide research library<small>Read the science behind each peptide in your kit.</small></span><span class="ht-nl-ic">' + ARROW + '</span></a>\n' +
'          </div>\n' +
'        </div>\n' +
'      </div>\n' +
'    </div>\n' +
'  </section>\n\n' +

/* FAQ (visible, matches the FAQPage JSON-LD verbatim) */
'  <section class="ht-sec tint">\n' +
'    <div class="wrap" style="max-width:var(--maxw);">\n' +
'      <div class="ht-head">\n' +
'        <div class="ht-eyebrow">Good to know</div>\n' +
'        <h2>Common questions</h2>\n' +
'      </div>\n' +
'      <div class="ht-faq-wrap">\n' +
jsonld[3].mainEntity.map(function (q) {
  return '        <details class="ht-faq">\n' +
    '          <summary>' + q.name + '<span class="sign" aria-hidden="true">+</span></summary>\n' +
    '          <div class="ht-faq-a">' + q.acceptedAnswer.text + '</div>\n' +
    '        </details>\n';
}).join('') +
'      </div>\n' +
'    </div>\n' +
'  </section>\n\n' +

/* HELP CTA */
'  <section class="ht-sec ht-help">\n' +
'    <div class="wrap" style="max-width:var(--maxw);">\n' +
'      <div class="ht-help-card">\n' +
'        <h2>Stuck on any step?</h2>\n' +
'        <p>Message us on WhatsApp and a real person will walk you through reconstitution, the pen and dosing, so nothing is guesswork.</p>\n' +
'        <a class="ht-wa" data-wa data-wa-msg="' + ENQUIRE.replace(/"/g, '&quot;') + '" href="' + shared.waHref(ENQUIRE) + '" target="_blank" rel="noopener">' + shared.WA_ICON + ' Chat on WhatsApp</a>\n' +
'      </div>\n' +
'    </div>\n' +
'  </section>\n' +

'</main>\n' +
shared.footerAndFloat({ enquireMsg: ENQUIRE }) +
shared.SITE_JS +
/* on-demand play handler: mounts a local <video> (data-mp4) or a YouTube iframe (data-video) */
'<script>\n' +
'(function(){\n' +
'  var frames = document.querySelectorAll(".video-card .frame");\n' +
'  for (var i=0;i<frames.length;i++){ (function(frame){\n' +
'    var btn = frame.querySelector("button.play"); if(!btn) return;\n' +
'    btn.addEventListener("click", function(){\n' +
'      var title = frame.getAttribute("data-title") || "Video";\n' +
'      var mp4 = frame.getAttribute("data-mp4"); var media;\n' +
'      if (mp4){\n' +
'        media = document.createElement("video");\n' +
'        media.setAttribute("src", mp4); media.setAttribute("controls","");\n' +
'        media.setAttribute("autoplay",""); media.setAttribute("playsinline","");\n' +
'        media.setAttribute("preload","metadata"); media.setAttribute("title", title);\n' +
'      } else {\n' +
'        var id = frame.getAttribute("data-video");\n' +
'        media = document.createElement("iframe");\n' +
'        media.setAttribute("src","https://www.youtube.com/embed/"+id+"?autoplay=1&rel=0&modestbranding=1&playsinline=1");\n' +
'        media.setAttribute("title", title);\n' +
'        media.setAttribute("allow","accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share");\n' +
'        media.setAttribute("allowfullscreen","true");\n' +
'      }\n' +
'      media.setAttribute("tabindex","-1");\n' +
'      frame.innerHTML = ""; frame.appendChild(media);\n' +
'      try { media.focus(); } catch(e){}\n' +
'    });\n' +
'  })(frames[i]); }\n' +
'})();\n' +
'</script>\n' +
'</body>\n</html>\n';

fs.writeFileSync(path.join(__dirname, SLUG), html);
console.log('wrote ' + SLUG + ' (' + html.length + ' bytes)');
