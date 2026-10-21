/* =====================================================================
   build-penguide.js — regenerates the peptide selector tabs, the dose
   panels and the initSim() calls inside pen-guide.html so EVERY catalogue
   peptide + strength is in the dose tool, with the same click calculator,
   a grounded research starting point, a strong "starting point only, your
   research from here" disclaimer, and the morelin bac+acetic (2:1) mix rule.

   Sources of truth:
     - api/commerce/catalogue.js  -> which peptides + strengths + vial amount
     - dose-config.json           -> grounded starter dose / range / chips /
                                      reconstitution (bac | bac+acetic) / sources

   It ONLY rewrites the three regions between fixed anchors; the rest of the
   hand-authored page (hero, education, styles, selector JS, initSim function,
   footer) is left untouched. Run: node build-penguide.js
   ===================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const cat = require('./api/commerce/catalogue');

const FILE = path.join(__dirname, 'pen-guide.html');
const cfgArr = JSON.parse(fs.readFileSync(path.join(__dirname, 'dose-config.json'), 'utf8'));
const THIN = '&#8201;';

// catalogue slug -> dose-config slug where they differ
const ALIAS = {
  'wolverine-stack': 'bpc-157-tb-500-wolverine',
  'cjc-1295-ipamorelin': 'cjc-1295-no-dac-ipamorelin',
  'sermorelin': 'sermorelin-acetate',
  'semax-selank': 'semax-selank-blend',
};
const cfgBySlug = {};
cfgArr.forEach(function (c) { cfgBySlug[c.slug] = c; });
function cfgFor(slug) { return cfgBySlug[ALIAS[slug] || slug] || null; }

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function assertNoDash(s, where) { if (/[—–]/.test(s)) throw new Error('em/en dash in ' + where + ': ' + s); }

function amountOf(strength) {
  var m = /([\d.]+)\s*(mg|mcg|iu)/i.exec(strength || '');
  if (!m) return null;
  var n = parseFloat(m[1]); var u = m[2].toLowerCase();
  if (u === 'mcg') { n = n / 1000; u = 'mg'; }
  return { n: n, unit: u };
}
function codeFor(slug, strength) { var c = (slug + '-' + String(strength || '').toLowerCase()).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); return /^[0-9]/.test(c) ? 'x' + c : c; } // a CSS class/selector cannot start with a digit (e.g. 5-amino-1mq), so prefix it
function niceStep(max) { return max <= 1 ? 0.05 : max <= 3 ? 0.05 : max <= 10 ? 0.1 : max <= 30 ? 0.25 : max <= 200 ? 5 : max <= 2000 ? 25 : 250; }
function round2(n) { return Math.round(n * 100) / 100; }
function unitStr(n, unit) { return (Math.round(n * 1000) / 1000) + THIN + (unit === 'iu' ? 'IU' : 'mg'); }

// pull a numeric starting amount (in the product's unit family) from the free-text starter
function starterAmount(text, unit) {
  if (!text) return null;
  var re = /\(?([\d.]+)\s*(mg|mcg|iu)\)?/ig, m, picks = [];
  while ((m = re.exec(text)) !== null) { var n = parseFloat(m[1]), u = m[2].toLowerCase(); if (u === 'mcg') { n = n / 1000; u = 'mg'; } picks.push({ n: n, u: u }); }
  // prefer a value in the product's unit; for mg products prefer a parenthetical mg
  var same = picks.filter(function (p) { return (unit === 'iu') ? p.u === 'iu' : p.u === 'mg'; });
  return (same[0] || null);
}

function mgPerClick(vialAmount, ml) { return (vialAmount / ml) * 0.01; }

// ---- IU-native overrides (never convert IU<->mg for these) ----
const IU = {
  hgh: { max: 6, chips: [1, 2, 3, 4] },
  hcg: { max: 10000, chips: [500, 1000, 1500, 2500] },
};

function build() {
  var prods = cat.allProducts().filter(function (p) { return !p.isEquipment && p.slug !== 'full-kit-addon' && !/bacteriostatic-water/.test(p.slug); });

  var tabs = [], panels = [], sims = [];
  var first = true, count = 0;

  prods.forEach(function (p) {
    var c = cfgFor(p.slug);
    (p.variants || []).forEach(function (v) {
      var amt = amountOf(v.strength);
      if (!amt) return; // volume-dosed products (e.g. Lemon Bottle) are not click-calculable; skipped
      var unit = amt.unit;               // 'mg' | 'iu'
      var vialAmount = amt.n;            // mg or IU in the vial
      var code = codeFor(p.slug, v.strength);
      var name = p.buyLabel || p.name;
      var mgLabel = v.strength;
      var morelin = /morelin/i.test(p.name) || (c && c.reconstitution === 'bac+acetic');

      // dose dial range + chips (IU products use IU-native values)
      var chips, sliderMax;
      if (unit === 'iu' && IU[p.slug]) { chips = IU[p.slug].chips.slice(); sliderMax = IU[p.slug].max; }
      else { chips = (c && c.chipsMg && c.chipsMg.length ? c.chipsMg.slice() : [round2(vialAmount * 0.02), round2(vialAmount * 0.04), round2(vialAmount * 0.06)]); sliderMax = (c && c.sliderMaxMg) || Math.max.apply(null, chips) * 1.5; }
      chips = chips.filter(function (x) { return x > 0 && x <= sliderMax; });
      if (!chips.length) chips = [round2(sliderMax * 0.2), round2(sliderMax * 0.5), round2(sliderMax * 0.8)];
      var step = niceStep(sliderMax);
      var sliderMin = step;
      var mid = round2(sliderMax / 2);

      // reconstitution volumes offered
      // Pre-mixed products (e.g. B12 in a fixed 10 mL vial) have no reconstitution choice.
      var preMixed = !!(c && c.preMixed);
      var fixedMl = (c && c.preMixedMl) || 10;
      // Fixed reconstitution volume: a high-dose compound (e.g. L-Carnitine) that only
      // fits the 60-click pen when mixed concentrated. One set volume, no toggle, so the
      // common dose lands inside the pen's range instead of needing hundreds of clicks.
      var fixedRecon = (c && Number(c.fixedReconMl) > 0) ? Number(c.fixedReconMl) : 0;
      var big = (unit === 'mg' && vialAmount >= 300);
      var mlOpts = preMixed ? [fixedMl] : (fixedRecon ? [fixedRecon] : (big ? [3, 6] : [2, 3]));
      var defaultMl = preMixed ? fixedMl : (fixedRecon ? fixedRecon : (big ? 3 : 2));

      // starting point
      var sText = (c && c.starterDoseText) || 'No widely cited starting point; use the calculator to convert any amount you choose';
      var fText = (c && c.freqText) || '';
      var sAmt = starterAmount(sText, unit);
      var startValue = sAmt ? Math.min(Math.max(sAmt.n, sliderMin), sliderMax) : Math.min(chips[0], sliderMax);
      var startClicks = sAmt ? Math.round(sAmt.n / mgPerClick(vialAmount, defaultMl)) : Math.round(startValue / mgPerClick(vialAmount, defaultMl));
      var ctx = (c && c.researchContext) || (name + ' is supplied strictly for laboratory and research use.');
      var conf = (c && c.confidence) || 'low';
      var srcs = (c && c.sources) || [];

      [sText, fText, ctx, name, mgLabel].forEach(function (t) { assertNoDash(String(t), code); });

      var U = unit === 'iu' ? 'IU' : 'mg';
      var mixWord = morelin ? 'total mix (2 parts BAC water to 1 part acetic acid)' : 'bacteriostatic water';
      var mixLabelJs = morelin ? 'a 2:1 BAC water and acetic acid mix' : 'bacteriostatic water';

      // ---- selector tab ----
      tabs.push(
        '        <button id="tab-' + code + '" class="seltab' + (first ? ' active' : '') + '" type="button" role="tab" aria-selected="' + (first ? 'true' : 'false') + '" aria-controls="dose-' + code + '" data-target="dose-' + code + '" tabindex="' + (first ? '0' : '-1') + '">\n' +
        '          <span class="seltab-name">' + esc(name) + '</span><span class="seltab-sub">' + esc(mgLabel) + (morelin ? ' &middot; bac+acetic' : '') + '</span>\n' +
        '        </button>');

      // ---- morelin reconstitution callout ----
      var moreCallout = morelin ?
        ('<div class="dose-rec" style="background:#fff8ec; border-color:#f0d9a8;">' +
          '<span class="dr-ic" style="background:#c98a1a;"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v6.5L4.5 19a1.5 1.5 0 0 0 1.3 2.3h12.4a1.5 1.5 0 0 0 1.3-2.3L14 9.5V3"/><path d="M7 16h10"/></svg></span>' +
          '<div class="dr-body"><div class="dr-lead">How to reconstitute ' + esc(name) + '</div>' +
          '<p class="dr-main">' + esc(name) + ' is mixed with <b>BAC water and acetic acid at 2 parts BAC to 1 part acetic</b>, on whatever total volume you choose. For a <b>3' + THIN + 'mL</b> total that is <b>2' + THIN + 'mL BAC water + 1' + THIN + 'mL acetic acid</b>; for <b>2' + THIN + 'mL</b> total, about <b>1.3' + THIN + 'mL BAC + 0.7' + THIN + 'mL acetic</b>. The clicks below are worked out on your chosen total volume.</p></div></div>')
        : '';

      // ---- disclaimer (strong, per panel) ----
      var disc = '<div class="dose-disc" style="margin:0 0 4px; padding:12px 14px; background:#fbf3f0; border:1px solid #e7c3b8; border-radius:12px; font-size:13px; line-height:1.5; color:#7a3b2c;">' +
        '<b>Starting point only.</b> These figures are a common research reference, not medical or dosing advice. This is where a protocol may <em>begin</em>; where you take your research from here is entirely your own. Research use only.</div>';

      // ---- starter block ----
      // Pre-mixed products with an explicit protocol show their own low/maintenance
      // guidance instead of the generic reconstitution starter line.
      var starterMain = (preMixed && c && c.protocolLow)
        ? ('<b>Low B12:</b> ' + esc(c.protocolLow) + (c.protocolMaintain ? ('<br><br><b>Maintenance:</b> ' + esc(c.protocolMaintain)) : ''))
        : sAmt
        ? ('Start low at <b>' + esc(sText) + '</b>' + (fText ? ', <b>' + esc(fText) + '</b>' : '') + ', mixed on a <b>' + defaultMl + THIN + 'mL</b> ' + (morelin ? 'total mix' : 'bac water') + ' reconstitution. That is about <b>' + startClicks + (startClicks === 1 ? ' click' : ' clicks') + '</b> on the pen.')
        : ('A widely cited starting point is not well established for ' + esc(name) + '. Dial the amount your research calls for on the tool below and it shows the exact clicks at your mix.');

      // ---- chips + ref rows ----
      var chipBtns = chips.map(function (x) { return '            <button type="button" data-mg="' + x + '">' + unitStr(x, unit) + '</button>'; }).join('\n');
      var refRows = chips.map(function (x) { return '            <tr data-mg="' + x + '"><td>' + unitStr(x, unit) + '</td><td class="c">-</td></tr>'; }).join('\n');
      var srcLine = srcs.length ? ('<p style="font-size:12.5px; color:var(--muted); margin-top:14px;">Reference' + (conf === 'low' ? ' (references vary, treat as indicative)' : '') + ': ' + srcs.slice(0, 2).map(function (u) { return esc(String(u).replace(/^https?:\/\//, '').split('/')[0]); }).join(', ') + '. Research and education use only.</p>') : '';

      // ---- panel ----
      panels.push(
        '    <!-- ' + esc(name) + ' ' + esc(mgLabel) + ' -->\n' +
        '    <div class="dose-panel' + (first ? ' active' : '') + '" id="dose-' + code + '"' + (preMixed ? ' data-premixed="1"' : '') + ' role="tabpanel" aria-labelledby="tab-' + code + '">\n' +
        '      ' + disc + '\n' +
        '      <section class="block">\n' +
        '        <h2>' + esc(name) + ' ' + esc(mgLabel) + ': set your dose, see the clicks</h2>\n' +
        '        <p>' + esc(ctx) + ' ' + (preMixed ? 'It comes pre-mixed in a <b>' + fixedMl + THIN + 'mL</b> vial, so there is no reconstitution to do.' : fixedRecon ? 'It is reconstituted in <b>' + fixedRecon + THIN + 'mL</b> ' + (morelin ? 'total mix' : 'bacteriostatic water') + '.' : 'Pick how much ' + (morelin ? 'total mix' : 'bacteriostatic water') + ' you reconstituted with and the clicks update.') + ' This is a <b>' + esc(mgLabel) + '</b> vial, so ' + (preMixed || fixedRecon ? 'that is about' : 'at your selected mix that is about') + ' <span class="' + code + '-perclick">0.00</span>' + THIN + U + ' per click.</p>\n' +
        (morelin ? '        ' + moreCallout + '\n' : '') +
        '        <div class="dose-rec">\n' +
        '          <span class="dr-ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg></span>\n' +
        '          <div class="dr-body">\n' +
        '            <div class="dr-lead">Common research starting point</div>\n' +
        '            <p class="dr-main">' + starterMain + '</p>\n' +
        (preMixed
          ? '            <p class="dr-lasts" style="font-weight:700; color:#7a3b2c;">Please refer to blood tests before you start B12.</p>\n'
          : '            <p class="dr-lasts">Always start low and step up slowly.</p>\n') +
        '          </div>\n' +
        '        </div>\n' +
        '        <div class="sim">\n' +
        (preMixed
          ? '          <div class="sim-toggle"><span class="st-label">Supplied pre-mixed in a <b>' + fixedMl + THIN + 'mL</b> vial, no reconstitution needed.</span></div>\n'
          : fixedRecon
          ? '          <div class="sim-toggle"><span class="st-label">Reconstitute with <b>' + fixedRecon + THIN + 'mL</b> ' + (morelin ? 'total mix' : 'bacteriostatic water') + ' (about <b>' + Math.round(vialAmount / fixedRecon) + THIN + 'mg/mL</b>) so each dose fits the pen.</span></div>\n'
          : '          <div class="sim-toggle">\n' +
            '            <span class="st-label">How much ' + (morelin ? 'total mix' : 'bac water') + ' did you use?</span>\n' +
            '            <span class="sim-seg" id="' + code + 'Toggle" role="group" aria-label="Reconstitution volume for ' + esc(name) + '">\n' +
            '              <button type="button" data-ml="' + mlOpts[0] + '"' + (defaultMl === mlOpts[0] ? ' class="active"' : '') + '>' + mlOpts[0] + THIN + 'mL</button>\n' +
            '              <button type="button" data-ml="' + mlOpts[1] + '"' + (defaultMl === mlOpts[1] ? ' class="active"' : '') + '>' + mlOpts[1] + THIN + 'mL</button>\n' +
            '            </span>\n' +
            '          </div>\n') +
        '          <div class="sim-basis" id="' + code + 'Basis"></div>\n' +
        '          <img class="sim-penimg" src="np-assets/pen-hero.png" alt="NovaPeptides reusable dosing pen" width="1100" height="208">\n' +
        '          <div class="sim-readout" role="status" aria-live="polite" aria-atomic="true">\n' +
        '            <div class="sim-val sim-dose"><div class="n" id="' + code + 'Dose">' + startValue + '</div><div class="u">' + U + ' dose</div></div>\n' +
        '            <div class="sim-eq">=</div>\n' +
        '            <div class="sim-val sim-clicks"><div class="n" id="' + code + 'Clicks">' + startClicks + '</div><div class="u">pen clicks</div></div>\n' +
        '          </div>\n' +
        '          <div class="sim-meter"><div class="sim-meter-fill" id="' + code + 'Fill"></div></div>\n' +
        '          <input type="range" id="' + code + 'Slider" min="' + sliderMin + '" max="' + sliderMax + '" step="' + step + '" value="' + startValue + '" class="sim-range" aria-label="' + esc(name) + ' dose in ' + U + '">\n' +
        '          <div class="sim-scale"><span>' + unitStr(sliderMin, unit) + '</span><span>' + unitStr(mid, unit) + '</span><span>' + unitStr(sliderMax, unit) + '</span></div>\n' +
        '          <div class="sim-chips" id="' + code + 'Chips">\n' + chipBtns + '\n          </div>\n' +
        '          <p class="sim-note">Dial in whole clicks. NovaPeptides has supplied research peptides to Australians for over 3 years, and every batch ships with a verifiable Novagen Certificate of Analysis.</p>\n' +
        '        </div>\n' +
        '      </section>\n' +
        '      <section class="block">\n' +
        '        <h2>' + esc(name) + ' quick reference</h2>\n' +
        '        <p>Common amounts and the clicks that match them, at about <span class="' + code + '-perclick">0.00</span>' + THIN + U + ' per click for ' + (preMixed ? 'the pre-mixed <b class="' + code + '-mllabel">' + defaultMl + THIN + 'mL</b> vial' : fixedRecon ? 'the <b class="' + code + '-mllabel">' + defaultMl + THIN + 'mL</b> mix' : 'your selected <b class="' + code + '-mllabel">' + defaultMl + THIN + 'mL</b> mix') + ' (nearest whole click).</p>\n' +
        '        <table class="ref"><thead><tr><th>Amount</th><th>Pen clicks</th></tr></thead>\n' +
        '          <tbody id="' + code + 'RefBody">\n' + refRows + '\n          </tbody>\n' +
        '        </table>\n' +
        '        ' + srcLine + '\n' +
        '      </section>\n' +
        '    </div>');

      // ---- initSim call ----
      sims.push(
        "  initSim({ slider:'" + code + "Slider', dose:'" + code + "Dose', clicks:'" + code + "Clicks', fill:'" + code + "Fill', chips:'" + code + "Chips', maxMg:" + sliderMax + ",\n" +
        "            vialMg:" + vialAmount + ", vialName:'" + esc(name).replace(/'/g, "\\'") + ' ' + esc(mgLabel) + "', defaultMl:" + defaultMl + ", mixLabel:'" + mixLabelJs + "', unit:'" + unit + "', preMixed:" + (preMixed ? 'true' : 'false') + ",\n" +
        "            toggle:" + (preMixed || fixedRecon ? "''" : "'" + code + "Toggle'") + ", basis:'" + code + "Basis', tableBody:'" + code + "RefBody', perClick:'." + code + "-perclick', mlLabel:'." + code + "-mllabel' }); // " + name + ' ' + mgLabel);

      first = false; count++;
    });
  });

  // ---- inject into pen-guide.html between anchors ----
  var html = fs.readFileSync(FILE, 'utf8');

  function replaceBetween(open, closeAfter, replacement, label) {
    var i = html.indexOf(open);
    if (i < 0) throw new Error('anchor not found: ' + label + ' open');
    var start = i + open.length;
    var j = html.indexOf(closeAfter, start);
    if (j < 0) throw new Error('anchor not found: ' + label + ' close');
    html = html.slice(0, start) + '\n' + replacement + html.slice(j);
  }

  // 1) selector tabs: between the selector open and its first 6-space </div>
  replaceBetween('aria-label="Choose a peptide kit">', '\n      </div>', tabs.join('\n'), 'tabs');
  // 2) panels: between #panels open and its close comment
  replaceBetween('<div id="panels">', '\n    </div><!-- /#panels -->', panels.join('\n\n'), 'panels');
  // 3) initSim calls: from the first generated call anchor to the IIFE close
  (function () {
    var openA = '  // GENERATED SIMS';
    // find the block of existing initSim calls: from first "  initSim({" to the "})();" that closes that IIFE
    var s = html.indexOf('  initSim({');
    if (s < 0) throw new Error('initSim calls not found');
    var e = html.indexOf('})();', s);
    if (e < 0) throw new Error('initSim IIFE close not found');
    html = html.slice(0, s) + sims.join('\n') + '\n  ' + html.slice(e);
  })();

  fs.writeFileSync(FILE, html);
  console.log('pen-guide.html regenerated: ' + count + ' peptide strengths (tabs+panels+initSim).');
}

build();
