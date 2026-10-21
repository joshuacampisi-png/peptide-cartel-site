/* ===========================================================================
   views-library.js — the peptide library, a product entry, and the
   reconstitution calculator.
   ---------------------------------------------------------------------------
   WHAT AN EVIDENCE TIER IS, AND WHAT IT IS NOT.
   Every entry carries a tier: Approved medicine, In trials, Early human data,
   Preclinical only, Cosmetic ingredient literature, Unclassified. Those
   describe REGULATORY STATUS. None of them says a compound works, and the
   interface must never let one be read that way, which is why the tier is
   always shown with its full note attached rather than as a bare badge, and
   why nothing in this file ranks, scores or sorts products by tier as though
   higher were better.

   Outcome claims only ever come from a retrieved, cited source at query time.
   That is the Research screen's job, not this one's.
   =========================================================================== */
'use strict';

(function (NOVA) {
  const h = NOVA.h, api = NOVA.api, ui = NOVA.ui, fmt = NOVA.fmt;

  const TIER_KIND = {
    approved_other: 'ok',
    in_trials: 'info',
    early_human: 'info',
    preclinical: 'warn',
    cosmetic_topical: '',
    unclassified: ''
  };

  function tierPill(evidence) {
    if (!evidence) return null;
    return ui.pill(evidence.short || evidence.label, TIER_KIND[evidence.key] || '');
  }

  /* ---------------------------------------------------------------- library */

  async function libraryView(ctx) {
    NOVA.shell.busy();
    const cat = await NOVA.session.getCatalogue();

    const head = NOVA.shell.head({
      eyebrow: 'Reference',
      title: 'Peptide library',
      lede: 'The ' + cat.products.length + ' compounds NovaPeptides lists, what each one is, and how it is regulated. Reconstitution figures come from the published panels and are marked with their source.'
    });

    const search = h('input', {
      type: 'search', placeholder: 'Search by name', 'aria-label': 'Search the library',
      value: ctx.query.q || ''
    });

    let category = ctx.query.category || '';
    const results = h('div');

    const catRow = h('div.chip-row', { style: { 'margin-bottom': '16px' } });
    function catButton(label, value) {
      const b = h('button.btn.small' + (category === value ? '.primary' : '.secondary'), {
        type: 'button', text: label, 'aria-pressed': category === value ? 'true' : 'false'
      });
      b.addEventListener('click', function () {
        category = value;
        Array.prototype.forEach.call(catRow.children, function (el) {
          el.className = 'btn small secondary';
          el.setAttribute('aria-pressed', 'false');
        });
        b.className = 'btn small primary';
        b.setAttribute('aria-pressed', 'true');
        draw();
      });
      return b;
    }
    catRow.appendChild(catButton('All', ''));
    (cat.categories || []).forEach(function (c) { catRow.appendChild(catButton(c, c)); });

    function draw() {
      const q = search.value.trim().toLowerCase();
      const matches = cat.products.filter(function (p) {
        if (category && p.category !== category) return false;
        if (!q) return true;
        return (p.name + ' ' + p.family + ' ' + p.blurb).toLowerCase().indexOf(q) !== -1;
      });

      NOVA.clear(results);
      if (!matches.length) {
        results.appendChild(ui.empty('research', 'Nothing matches',
          'No compound in the library matches "' + search.value.trim() + '". The Research screen searches the published literature, which is a much bigger set than this list.'));
        results.appendChild(h('div', { style: { 'text-align': 'center' } },
          h('a.btn.secondary', { href: '#/research?q=' + encodeURIComponent(search.value.trim()), text: 'Search the literature instead' })));
        return;
      }

      results.appendChild(h('p.small.muted', { text: fmt.plural(matches.length, 'compound') + (category ? ' in ' + category : '') + '.' }));

      const grid = h('div.grid.two');
      matches.forEach(function (p) {
        grid.appendChild(h('a.card', {
          href: '#/library/' + encodeURIComponent(p.key),
          style: { display: 'block', 'text-decoration': 'none', color: 'inherit', 'margin-bottom': '0' }
        },
          h('div.row.wrap', {},
            h('div.grow', {}, h('h3', { text: p.name })),
            tierPill(p.evidence)
          ),
          h('p.small', { text: p.blurb, style: { 'margin-top': '8px' } }),
          h('div.chip-row', { style: { 'margin-top': '10px' } },
            ui.pill(p.category),
            // An 'ok' pill on a product whose published vial size is contested reads as a
            // green light on the one figure that is not settled. The card is the first
            // thing a member sees, and it should not be the only surface that stays quiet.
            p.pen && p.pen.disputed ? ui.pill('Panel figures disagree', 'warn')
              : p.pen ? ui.pill('Reconstitution panel', 'ok') : ui.pill('No published panel')
          )
        ));
      });
      results.appendChild(grid);
      NOVA.announce(fmt.plural(matches.length, 'compound') + ' listed');
    }

    let t = null;
    search.addEventListener('input', function () {
      clearTimeout(t);
      t = setTimeout(draw, 120);
    });

    draw();

    NOVA.shell.mount(head,
      h('div.card', {}, h('div.field', { style: { margin: '0' } }, search)),
      catRow, results,
      h('div.notice.info', { style: { 'margin-top': '24px' }, text: cat.disclaimer }),
      ui.complianceNote());
  }

  /* --------------------------------------------------------- product entry */

  async function productView(ctx) {
    NOVA.shell.busy();
    let data;
    try {
      data = await api.get('/api/catalogue/' + encodeURIComponent(ctx.params.key));
    } catch (e) {
      if (e.status === 404) return NOVA.shell.renderNotFound(ctx.path);
      throw e;
    }
    const p = data.product;

    const head = NOVA.shell.head({
      eyebrow: p.category,
      title: p.name,
      back: '#/library',
      actions: h('a.btn.primary.small', { href: '#/cycles/new?peptide=' + encodeURIComponent(p.key), text: 'Track this' })
    });

    /* The tier is never shown alone. A badge reading "In trials" with nothing
       attached is an invitation to read it as a quality rating; the note is
       what stops that. */
    const evidence = h('section.card', {},
      h('div.row.wrap', {}, h('div.grow', {}, h('h2', { text: 'Regulatory status' })), tierPill(p.evidence)),
      h('p', { text: p.evidence.label + '. ' + p.evidence.note, style: { 'margin-top': '8px' } }),
      h('p.small.muted', { text: 'This says nothing about whether the compound works. For that, read the published literature: the Research screen searches PubMed and ClinicalTrials.gov directly and shows you what it actually found.' }),
      h('div.btn-row', {},
        h('a.btn.secondary.small', { href: '#/research?q=' + encodeURIComponent(p.family || p.name), text: 'Search the literature' }),
        h('a.btn.ghost.small', { href: '#/nova?q=' + encodeURIComponent('What does the published research say about ' + (p.family || p.name) + '?'), text: 'Ask Nova' })
      )
    );

    /* Reconstitution. Present only if there is a published panel. If there is
       not, the screen says so rather than filling the gap with a plausible
       number, which is the whole point of the `pen: null` case existing. */
    let recon;
    if (p.pen) {
      /* The panel is still shown when its vial size is disputed, because hiding a figure
         NovaPeptides publishes would not make it stop being published: someone reading the
         live pen guide would find it anyway, with no warning attached. What changes is the
         framing above it and the seed on the calculator link.

         The link is the reason this matters here rather than only on the new-cycle form.
         It carried vialMg=5 into the calculator, and the calculator has no idea the figure
         is contested, so the disputed number would come back out the other side as a click
         count. With a dispute the link goes to a blank calculator instead and the reader
         types what is on their vial. */
      const disputed = p.pen.disputed;
      recon = h('section.card', {},
        h('div.card-head', {}, h('h2', { text: 'Published reconstitution panel' }),
          h('a.small', {
            href: disputed ? '#/calculator'
              : '#/calculator?vialMg=' + encodeURIComponent(p.pen.vialMg) + '&waterMl=' + encodeURIComponent(p.pen.waterMl) + (p.pen.startDoseMg ? '&doseMg=' + encodeURIComponent(p.pen.startDoseMg) : ''),
            text: disputed ? 'Open the calculator' : 'Open in calculator'
          })),
        disputed ? h('div.notice.warn', {}, h('strong', { text: 'These published figures disagree with each other. ' }),
          document.createTextNode(p.pen.disputeReason +
            ' The panel below is reproduced as published. Check the vial in front of you before you use any of it.')) : null,
        ui.scrollBox('Published reconstitution panel', h('table.data', {}, h('tbody', {},
          row('Vial', fmt.mg(p.pen.vialMg)),
          row('Bacteriostatic water', p.pen.waterMl + ' mL'),
          row('One click delivers', p.pen.mgPerClick ? fmt.mg(p.pen.mgPerClick) : 'not published'),
          row('Concentration', p.pen.concentrationMgPerMl ? fmt.mg(p.pen.concentrationMgPerMl) + ' per mL' : 'not published'),
          p.pen.startDoseMg ? row('Panel starting amount', fmt.mg(p.pen.startDoseMg) + (p.pen.clicks ? ' · ' + fmt.plural(p.pen.clicks, 'click') : '')) : null,
          p.pen.maxMg ? row('Panel upper figure', fmt.mg(p.pen.maxMg)) : null,
          p.pen.frequency ? row('Panel schedule', (((NOVA.session.catalogue || {}).frequencies || {})[p.pen.frequency] || {}).label || p.pen.frequency) : null
        ))),
        h('p.small.muted', { style: { 'margin-top': '12px' },
          text: 'Reproduced from the published NovaPeptides panel (' + p.pen.source + '). Every click figure on this page is derived at render time from the vial size and water volume, so it cannot drift away from the calculator. These are the panel\'s figures, not a recommendation for you.' })
      );
    } else {
      recon = h('section.card', {},
        h('h2', { text: 'Reconstitution' }),
        h('p.small', { text: 'There is no published reconstitution panel for this product, so there is nothing to show. Nothing has been estimated in its place.' }),
        h('a.btn.secondary.small', { href: '#/calculator', text: 'Work it out from your own vial' })
      );
    }

    /* Conflicts that are real but do not touch a number in the syringe.

       The high-severity ones are handled above, where they stop a prefill. These are the
       rest: a strength the shop and the price list disagree about, a compound with a
       published panel that is not actually sold. None of them can produce a wrong dose, so
       none of them blocks anything, and for that reason it would have been easy to leave
       them admin-only. But "we know these two published pages contradict each other and
       decided you did not need to know" is not a defensible position on a page whose whole
       job is telling someone what a compound is. Stated quietly, once, without alarm. */
    const otherConflicts = (p.conflicts || []).filter(function (x) { return x.severity !== 'high'; });
    const conflictNote = otherConflicts.length ? h('section.card', {},
      h('h2', { text: 'Where the published pages disagree' }),
      h('p.small.muted', { text: 'NovaPeptides publishes these details in more than one place, and for this compound the versions do not match. They are shown rather than reconciled, because choosing a winner would mean guessing which page is wrong.' }),
      h('ul.small', { style: { 'margin-top': '10px' } },
        otherConflicts.map(function (x) { return h('li', { text: x.detail }); }))
    ) : null;

    NOVA.shell.mount(head,
      h('div.card', {},
        h('p', { text: p.blurb }),
        h('div.chip-row', { style: { 'margin-top': '12px' } },
          ui.pill(p.category),
          p.strengths && p.strengths.length ? ui.pill(p.strengths.join(', '), 'mono') : null
        )
      ),
      evidence, recon, conflictNote,
      ui.complianceNote('This entry describes what the compound is and how it is regulated. It does not tell you to take it, or how much.'));
    NOVA.announce(p.name);

    function row(k, v) {
      if (v === null || v === undefined) return null;
      return h('tr', {}, h('th', { scope: 'row', text: k }), h('td.num', { text: v }));
    }
  }

  /* ------------------------------------------------------------- calculator */

  // Reconstitution maths, done on the server. This screen is a form and a
  // renderer; there is not one arithmetic operation on a dose in it.
  async function calculatorView(ctx) {
    const head = NOVA.shell.head({
      eyebrow: 'Tools',
      title: 'Reconstitution calculator',
      lede: 'How much peptide one click of a U-100 insulin pen delivers, for a given vial and water volume. One click is 0.01 mL; that is fixed by the pen, not by us.'
    });

    const vialMg = ui.field('Vial size', h('input', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', value: ctx.query.vialMg || '' }), 'Milligrams of peptide in the vial.');
    const waterMl = ui.field('Bacteriostatic water', h('input', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', value: ctx.query.waterMl || '' }), 'Millilitres added to the vial.');
    const doseMg = ui.field('Target dose', h('input', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', value: ctx.query.doseMg || '' }), 'Optional. Leave blank for the concentration only.');

    const out = h('div');
    const problem = h('div.notice.err', { hidden: true, role: 'alert' });

    let timer = null;
    function schedule() { clearTimeout(timer); timer = setTimeout(run, 250); }

    async function run() {
      const a = Number(vialMg.input.value), b = Number(waterMl.input.value), d = Number(doseMg.input.value);
      problem.hidden = true;
      if (!(a > 0 && b > 0)) {
        NOVA.clear(out).appendChild(h('div.card', {}, ui.empty('calculator', 'Enter a vial and a water volume',
          'Those two decide the concentration. A dose is optional: without it you get the concentration and what one click delivers.')));
        return;
      }

      let res;
      try {
        res = (await api.post('/api/calc/reconstitution', {
          vialMg: a, waterMl: b, doseMg: d > 0 ? d : null
        })).result;
      } catch (e) {
        problem.textContent = e.message;
        problem.hidden = false;
        return;
      }

      NOVA.clear(out);
      /* Order and wording both matter here, because three of these four tiles are about
         a single injection and one is about the whole vial, and they were interleaved.
         "Clicks in vial 300" sat directly beside "Your dose 10 clicks" in the same
         typeface at the same size, and 300 is a plausible-looking number to dial. The
         per-injection pair now sits together on the first row, the vial total is last,
         and its caption says what it is instead of qualifying the water volume. It is
         also worth naming, since a pen barrel only holds 100 clicks: a vial mixed to
         3 mL is three pen fills, not one. */
      out.appendChild(h('div.grid.metrics', {},
        ui.metric('Per click', fmt.mg(res.mgPerClick), '0.01 mL'),
        res.clicks !== undefined
          ? ui.metric('Your dose', res.belowPenResolution ? 'under 1' : String(res.clicks), res.clicks === 1 ? 'click' : 'clicks')
          : ui.metric('Your dose', 'not set', 'no dose entered'),
        ui.metric('Concentration', fmt.mg(res.concentrationMgPerMl), 'per mL'),
        ui.metric('Clicks in the whole vial', String(res.totalClicksInVial), 'the mixed vial in total, not a dose')
      ));

      (res.warnings || []).forEach(function (w) {
        out.appendChild(h('div.notice.warn', { text: w, style: { 'margin-top': '16px' } }));
      });

      if (res.clicks !== undefined && !res.belowPenResolution) {
        out.appendChild(h('div.card', { style: { 'margin-top': '16px' } },
          h('h3', { text: 'What you would dial' }),
          h('p', {}, h('strong', { text: fmt.plural(res.clicks, 'click') }),
            ' delivers ', h('strong', { text: fmt.mg(res.deliveredMg) }),
            ' in ', h('strong', { text: Number(res.volumeMl).toFixed(2) + ' mL' }), '.'),
          Math.abs(res.driftPct) >= 0.5
            ? h('p.small.muted', { text: 'That is ' + (res.driftPct > 0 ? 'above' : 'below') + ' your ' + fmt.mg(res.targetMg) + ' target by ' + Math.abs(res.driftPct).toFixed(1) + ' per cent, because a pen only moves in whole clicks.' })
            : h('p.small.muted', { text: 'That lands exactly on your target: the dose divides evenly into whole clicks at this concentration.' })
        ));

        // The full ladder. Every row computed by the same engine, because a
        // hand-typed table is exactly how the live pen guide ended up printing
        // "3 clicks" where its own maths gave 5.
        try {
          const table = await api.post('/api/calc/table', { vialMg: a, waterMl: b, maxMg: d, steps: 8 });
          const tb = h('tbody');
          table.rows.forEach(function (r) {
            tb.appendChild(h('tr', {},
              h('td', { text: fmt.mg(r.doseMg) }),
              h('td.num', { text: String(r.clicks) }),
              h('td.num', { text: fmt.mg(r.deliveredMg) }),
              h('td.num', { text: r.volumeMl.toFixed(2) + ' mL' })
            ));
          });
          out.appendChild(h('div.card', {},
            h('h3', { text: 'The ladder up to your dose' }),
            ui.scrollBox('The ladder up to your dose', h('table.data', {},
              h('thead', {}, h('tr', {},
                h('th', { scope: 'col', text: 'Target' }), h('th.num', { scope: 'col', text: 'Clicks' }),
                h('th.num', { scope: 'col', text: 'Delivered' }), h('th.num', { scope: 'col', text: 'Volume' })
              )), tb))
          ));
        } catch (e) { /* the headline figure already rendered; the table is extra */ }
      }
    }

    [vialMg, waterMl, doseMg].forEach(function (f) { f.input.addEventListener('input', schedule); });

    NOVA.shell.mount(head,
      h('div.card', {},
        problem,
        h('div.field-row', {}, vialMg.wrap, waterMl.wrap),
        doseMg.wrap
      ),
      out,
      h('div.notice.info', { text: 'A U-100 insulin pen is graduated in units: 100 units to the millilitre, so one click is 0.01 mL. If you are using a graduated syringe rather than a pen, the volume column is the number to read.' }),
      ui.complianceNote('This works out what a mix delivers. It does not tell you what to mix or what to take.'));

    run();
    NOVA.announce('Reconstitution calculator');
  }

  NOVA.views = NOVA.views || {};
  NOVA.views.library = libraryView;
  NOVA.views.product = productView;
  NOVA.views.calculator = calculatorView;
  NOVA.library = { tierPill: tierPill };

})(window.NOVA);
