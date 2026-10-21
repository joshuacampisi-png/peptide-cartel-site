/* =====================================================================
   build-reels.js - pre-render the UGC reel cards into index.html so the strip
   paints INSTANTLY with the page (posters eager-loaded) instead of popping in
   after reels.js runs. reels.js then only enhances these cards with behaviour.

   Keep REELS in sync with np-assets/reels.js (same slugs/captions/stats). This
   file is the markup source of truth for the homepage; reels.js keeps its own
   copy only as a no-JS-build fallback.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const AVATAR = 'np-assets/reels/nova-avatar.png';

const REELS = [
  { slug: 'novapeps', cap: 'Why half of Australia quietly switched to Nova.', stats: { views: '612K', likes: '24K', comments: '1,837', shares: '16K', saves: '7,800' } },
  { slug: 'expensive', cap: 'I stopped paying pharmacy prices for peptides.', stats: { views: '438K', likes: '18K', comments: '1,316', shares: '12K', saves: '5,900' } },
  { slug: 'gatekeep', cap: 'The peptide source Aussies keep gatekeeping.', stats: { views: '724K', likes: '29K', comments: '2,174', shares: '19K', saves: '9,100' } },
  { slug: 'klow', cap: 'Three weeks on the glow protocol. Australia.', stats: { views: '351K', likes: '16K', comments: '1,054', shares: '11K', saves: '5,200' } },
  { slug: 'mt2', cap: 'My MT2 progress, Aussie summer ready.', stats: { views: '489K', likes: '21K', comments: '1,468', shares: '14K', saves: '6,900' } }
];

const SVG = {
  verified: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.4 1.8 3-.2 .9 2.9 2.5 1.7-1 2.9 1 2.9-2.5 1.7-.9 2.9-3-.2L12 22l-2.4-1.8-3 .2-.9-2.9L3.2 16l1-2.9-1-2.9 2.5-1.7 .9-2.9 3 .2L12 2z"/><path d="M10.6 14.6l-2.2-2.2-1.1 1.1 3.3 3.3 5.6-5.6-1.1-1.1z" fill="#fff"/></svg>',
  eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>',
  comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.9-.9L3 20l1-3.1A8.4 8.4 0 1 1 21 11.5z"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>',
  save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
  soundOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>'
};

function card(reel, i, clone) {
  // First two real cards buffer their video; all REAL posters load eagerly so the
  // strip is fully painted on arrival. Clones (the duplicate loop copy, far off
  // to the right) load lazily and reuse the originals' cached files.
  const preload = (!clone && i < 2) ? 'auto' : 'metadata';
  const posterLoad = clone ? 'lazy' : 'eager';
  const posterPr = (!clone && i < 2) ? ' fetchpriority="high"' : '';
  return '' +
    '<div class="rl-card is-paused"' + (clone ? ' aria-hidden="true"' : '') + '>' +
      '<video class="rl-video" src="np-assets/reels/' + reel.slug + '.mp4" poster="np-assets/reels/' + reel.slug + '.jpg"' +
        ' muted loop playsinline webkit-playsinline preload="' + preload + '"></video>' +
      '<div class="rl-grad"></div>' +
      '<div class="rl-handle"><img class="rl-ava" src="' + AVATAR + '" alt="NovaPeptides" width="30" height="30" loading="' + posterLoad + '"' + posterPr + '><span class="rl-name">novapeptides ' + SVG.verified + '</span></div>' +
      '<span class="rl-views">' + SVG.eye + ' ' + reel.stats.views + '</span>' +
      '<div class="rl-rail">' +
        '<div class="rl-act" data-act="like"><button class="rl-act-btn" type="button" aria-label="Like">' + SVG.heart + '</button><span class="rl-act-n">' + reel.stats.likes + '</span></div>' +
        '<div class="rl-comment">' + SVG.comment + '<span>' + reel.stats.comments + '</span></div>' +
        '<div class="rl-act" data-act="share"><button class="rl-act-btn" type="button" aria-label="Copy share link">' + SVG.send + '</button><span class="rl-act-n">' + reel.stats.shares + '</span></div>' +
        '<div class="rl-act" data-act="save"><button class="rl-act-btn" type="button" aria-label="Save">' + SVG.save + '</button><span class="rl-act-n">' + reel.stats.saves + '</span></div>' +
      '</div>' +
      '<button class="rl-sound" type="button" aria-label="Unmute reel">' + SVG.soundOff + '</button>' +
      '<p class="rl-cap">' + reel.cap + '</p>' +
      '<div class="rl-play"><i>' + SVG.play + '</i></div>' +
    '</div>';
}

// real set + one aria-hidden clone set = seamless wrap in either direction
let html = '';
REELS.forEach(function (r, i) { html += card(r, i, false); });
REELS.forEach(function (r, i) { html += card(r, i, true); });

const INDEX = path.join(__dirname, 'index.html');
let page = fs.readFileSync(INDEX, 'utf8');
const START = '<!-- REELS:START -->';
const END = '<!-- REELS:END -->';
const s = page.indexOf(START);
const e = page.indexOf(END);
if (s === -1 || e === -1 || e < s) {
  console.error('build-reels: markers not found in index.html, nothing written');
  process.exit(1);
}
const before = page.slice(0, s + START.length);
const after = page.slice(e);
const next = before + html + after;
if (next !== page) {
  fs.writeFileSync(INDEX, next, 'utf8');
  console.log('build-reels: injected ' + (REELS.length * 2) + ' reel cards (' + REELS.length + ' + clones) into index.html');
} else {
  console.log('build-reels: cards already current, no change');
}
