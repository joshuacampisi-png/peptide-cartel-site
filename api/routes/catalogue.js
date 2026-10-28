// Peptide library and the reconstitution calculator.
//
// The calculator endpoint exists so the front end never has to reimplement the maths.
// One engine, one set of numbers, no chance of the UI and the server disagreeing about
// how many clicks a dose is.
'use strict';

const cat = require('../lib/catalogue');
const calc = require('../lib/calc');
const v = require('../lib/validate');

// The one place the ordering contact lives.
//
// This number is NOT invented and NOT guessed: it is the number the NovaPeptides site
// already publishes on every page, defined once at build-shared.js:7 as `const WA` and
// rendered into index.html, contact.html and every city and compound page. Re-verified
// against that file, because a review flagged it as an unverified hardcode and it is not
// one; the file and line are named here so the next reader can check in one command. It is
// read from the environment so a change does not need a redeploy of this app, and the
// fallback is the published value rather than a placeholder, because a broken contact
// link on a reorder button is worse than no button.
//
// It is served from the API rather than typed into the front end so there is a single
// source. Two hardcoded copies of a number is exactly how the live pen guide ended up
// disagreeing with its own calculator.
const WHATSAPP_NUMBER = process.env.NOVA_WHATSAPP_NUMBER || '61466984705';

module.exports = function (route) {

  route('GET', '/api/catalogue', 'public', function (c) {
    c.json(200, {
      products: cat.list(),
      categories: cat.categories(),
      tiers: cat.TIERS,
      frequencies: calc.FREQUENCIES,
      // Where the number comes from is documented in the comment above, which is where a
      // developer note belongs. It used to ship as a `source` field on this object, which
      // meant every anonymous caller of a public endpoint was served the name of an
      // internal build file and a server-side environment variable. No consumer read it.
      contact: {
        whatsappNumber: WHATSAPP_NUMBER,
        whatsappUrl: 'https://wa.me/' + WHATSAPP_NUMBER
      },
      disclaimer: 'Evidence tiers describe regulatory status only. They are not a statement that a compound works. Everything in this library is supplied for research use.'
    });
  });

  route('GET', '/api/catalogue/:key', 'public', function (c) {
    const p = cat.get(c.params.key);
    if (!p) return c.fail(404, 'not_found', 'No such product in the library.');
    // Decorated through the same function the list endpoint uses, so a product cannot be
    // served with its published-data conflicts attached on one route and stripped on the
    // other. This route used to build its own shape by hand, and the hand-built one had no
    // conflicts on it at all.
    const out = cat.decorate(p);
    if (out.pen) {
      out.pen = Object.assign(out.pen, calc.clicksForDose(p.pen.vialMg, p.pen.waterMl, p.pen.startDoseMg));
    }
    c.json(200, { product: out });
  });

  // Stateless. Takes a vial size, a water volume and a dose, returns every derived
  // number the UI needs. Deliberately public: this is the same arithmetic the live pen
  // guide already publishes, and gating it behind a login helps nobody.
  route('POST', '/api/calc/reconstitution', 'public', function (c) {
    const vialMg = v.num(c.body.vialMg, 'vialMg', { min: 0.01, max: 100000 });
    const waterMl = v.num(c.body.waterMl, 'waterMl', { min: 0.1, max: 50 });
    const doseMg = v.num(c.body.doseMg, 'doseMg', { optional: true, min: 0, max: 100000 });

    const base = {
      vialMg: vialMg,
      waterMl: waterMl,
      mgPerClick: calc.mgPerClick(vialMg, waterMl),
      concentrationMgPerMl: calc.concentrationMgPerMl(vialMg, waterMl),
      mlPerClick: calc.ML_PER_CLICK,
      totalClicksInVial: Math.floor(waterMl / calc.ML_PER_CLICK)
    };

    if (doseMg === null || doseMg === 0) return c.json(200, { result: base });

    // The sentences moved to calc.doseWarnings so this route and the log-dose modal and
    // the dose write path all say the same thing. They were written out longhand here,
    // which is why the vial-capacity case had nowhere to live and why the modal, reading
    // this very response, still only rendered one of them.
    const dose = calc.clicksForDose(vialMg, waterMl, doseMg);
    c.json(200, { result: Object.assign(base, dose, { warnings: calc.doseWarnings(dose) }) });
  });

  // A full dose table for a given vial and water volume, so the UI can render a chart
  // rather than a single figure. Every row is computed, never typed.
  route('POST', '/api/calc/table', 'public', function (c) {
    const vialMg = v.num(c.body.vialMg, 'vialMg', { min: 0.01, max: 100000 });
    const waterMl = v.num(c.body.waterMl, 'waterMl', { min: 0.1, max: 50 });
    const maxMg = v.num(c.body.maxMg, 'maxMg', { min: 0.01, max: 100000 });
    const steps = v.num(c.body.steps, 'steps', { optional: true, default: 8, min: 2, max: 24, integer: true });

    const rows = [];
    for (let i = 1; i <= steps; i++) {
      const dose = (maxMg / steps) * i;
      const r = calc.clicksForDose(vialMg, waterMl, dose);
      rows.push({ doseMg: Number(dose.toFixed(4)), clicks: r.clicks, deliveredMg: Number(r.deliveredMg.toFixed(4)), volumeMl: Number(r.volumeMl.toFixed(3)) });
    }
    c.json(200, { mgPerClick: calc.mgPerClick(vialMg, waterMl), rows: rows });
  });
};
