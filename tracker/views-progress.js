/* ===========================================================================
   views-progress.js — insights, timeline, weekly check-ins, measurements,
   achievements and the share card.
   ---------------------------------------------------------------------------
   THIS IS THE SCREEN WHERE A TRACKER STARTS TO LOOK LIKE EVIDENCE.

   A line that goes down next to a cycle bar that goes across reads as cause
   and effect to almost everyone who looks at it. It is not. A sample of one,
   unblinded, uncontrolled, with the person doing the measuring also doing the
   hoping, cannot establish that anything caused anything. So:

   1. Nothing on these screens is phrased as a result. The server sends every
      insight with a caveat attached and this file never drops it. A card
      without its caveat is a card that has been turned into a claim.

   2. Nothing here is scored. There is no "good week", no green tick for a
      higher number, no progress ring that fills up when a value moves the way
      someone might want it to. Soreness at 5 is not a worse person than
      soreness at 1, it is more soreness, and the scale says exactly that.

   3. Below the server's evidence floor the app says there is not enough data
      yet, rather than drawing a confident-looking chart through three points.

   4. The share card carries consistency numbers only. Someone posting their
      streak must not accidentally publish which compounds they are on.
   =========================================================================== */
'use strict';

(function (NOVA) {
  const h = NOVA.h, api = NOVA.api, ui = NOVA.ui, fmt = NOVA.fmt;

  /* --------------------------------------------------------------- vocabulary */

  // The six weekly scales, each with both poles written out. A bare 1-to-5 row
  // is ambiguous in a way that matters here: without anchors, "soreness 4" could
  // be read as a good score, and next week's 4 might not mean what this week's
  // did. Naming both ends also makes it obvious that these are descriptions,
  // not marks out of five.
  const SCALES = [
    { key: 'energy', label: 'Energy', low: 'Flat', high: 'High' },
    { key: 'sleep', label: 'Sleep', low: 'Slept badly', high: 'Slept well' },
    { key: 'mood', label: 'Mood', low: 'Low', high: 'Good' },
    { key: 'appetite', label: 'Appetite', low: 'None', high: 'Strong' },
    { key: 'soreness', label: 'Soreness', low: 'None', high: 'A lot' },
    { key: 'focus', label: 'Focus', low: 'Scattered', high: 'Sharp' }
  ];

  const MEASURES = [
    { key: 'weightKg', label: 'Weight', unit: 'kg', step: '0.1', min: '20', max: '400' },
    { key: 'waistCm', label: 'Waist', unit: 'cm', step: '0.5', min: '30', max: '250' },
    { key: 'bodyFatPct', label: 'Body fat', unit: '%', step: '0.1', min: '2', max: '70' }
  ];

  function measureFor(key) {
    for (const m of MEASURES) if (m.key === key) return m;
    return { key: key, label: key, unit: '', step: 'any', min: null, max: null };
  }

  /* ------------------------------------------------------------------ charts */

  // h() builds HTML elements, and an <svg> made with createElement is inert.
  // This is the only place in the app that needs the SVG namespace, so the
  // helper lives here rather than in core. It still sets text through
  // textContent only; there is no path back to innerHTML.
  function svgEl(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        if (attrs[k] === null || attrs[k] === undefined) continue;
        if (k === 'text') { el.textContent = String(attrs[k]); continue; }
        el.setAttribute(k, String(attrs[k]));
      }
    }
    return el;
  }

  // A plain line through the user's own numbers. No trend line, no projection,
  // no shaded band: any of those would be the chart making a claim the data
  // cannot support.
  //
  // The viewBox is stretched to the container (preserveAspectRatio="none") so
  // the chart fills the width at any breakpoint; vector-effect keeps the stroke
  // an even 2px instead of smearing with the scale. There are no point markers
  // for the same reason — circles would render as ellipses once stretched.
  function spark(points, measure) {
    if (!points || points.length < 2) return null;

    const values = points.map(function (p) { return Number(p.value); });
    let lo = Math.min.apply(null, values);
    let hi = Math.max.apply(null, values);
    // A flat series has no range to scale against; give it one so the line sits
    // in the middle of the box instead of dividing by zero.
    if (hi - lo < 1e-9) { lo = lo - 1; hi = hi + 1; }

    const W = 320, H = 120, PAD = 8;
    const stepX = (W - PAD * 2) / (points.length - 1);
    const coords = values.map(function (v, i) {
      const x = PAD + i * stepX;
      const y = PAD + (1 - (v - lo) / (hi - lo)) * (H - PAD * 2);
      return x.toFixed(2) + ',' + y.toFixed(2);
    });

    const first = points[0], last = points[points.length - 1];
    const label = measure.label + ' from ' + fmt.date(first.date) + ' to ' + fmt.date(last.date)
      + '. ' + points.length + ' entries, ranging from ' + lo + ' to ' + hi + ' ' + measure.unit
      + '. Latest ' + last.value + ' ' + measure.unit + '.';

    const svg = svgEl('svg', {
      class: 'spark', viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'none',
      role: 'img', 'aria-label': label, focusable: 'false'
    });
    svg.appendChild(svgEl('line', {
      class: 'ax', x1: PAD, y1: H - PAD, x2: W - PAD, y2: H - PAD, 'vector-effect': 'non-scaling-stroke'
    }));
    svg.appendChild(svgEl('polyline', {
      class: 'ln', points: coords.join(' '), 'vector-effect': 'non-scaling-stroke'
    }));

    // The figures under the chart are the accessible version of it, and they
    // are also the honest version: the exact numbers, not a shape.
    return h('div', {},
      svg,
      h('div.row', { style: { 'justify-content': 'space-between', 'margin-top': '6px' } },
        h('span.tiny.muted', { text: fmt.date(first.date) + ' · ' + first.value + ' ' + measure.unit }),
        h('span.tiny.muted', { text: fmt.date(last.date) + ' · ' + last.value + ' ' + measure.unit })
      )
    );
  }

  /* -------------------------------------------------------------- the scale */

  // Returns { wrap, get } where get() is the chosen number or undefined. A
  // second tap on the selected value clears it, because "I would rather not say"
  // has to stay reachable once someone has answered.
  function scaleField(spec, initial) {
    let value = (typeof initial === 'number') ? initial : undefined;
    const legendId = 'sc-' + spec.key;
    const buttons = [];

    const row = h('div.scale', { role: 'group', 'aria-labelledby': legendId });
    for (let n = 1; n <= 5; n++) {
      (function (num) {
        const btn = h('button', {
          type: 'button', text: String(num),
          'aria-pressed': value === num ? 'true' : 'false',
          'aria-label': spec.label + ' ' + num + ' of 5'
            + (num === 1 ? ', ' + spec.low : (num === 5 ? ', ' + spec.high : ''))
        });
        btn.addEventListener('click', function () {
          value = (value === num) ? undefined : num;
          buttons.forEach(function (b, i) {
            b.setAttribute('aria-pressed', value === (i + 1) ? 'true' : 'false');
          });
        });
        buttons.push(btn);
        row.appendChild(btn);
      })(n);
    }

    const wrap = h('div.field', {},
      h('div.field-label', { id: legendId, text: spec.label }),
      row,
      h('div.row', { style: { 'justify-content': 'space-between', 'margin-top': '5px' } },
        h('span.tiny.muted', { text: '1 · ' + spec.low }),
        h('span.tiny.muted', { text: '5 · ' + spec.high })
      )
    );

    return { wrap: wrap, get: function () { return value; } };
  }

  /* ------------------------------------------------------------- insights */

  async function progressView() {
    NOVA.shell.busy();
    const [insights, achievements] = await Promise.all([
      api.get('/api/insights'),
      api.get('/api/achievements')
    ]);

    const head = NOVA.shell.head({
      eyebrow: 'Progress',
      title: 'What your log shows',
      lede: 'Your own numbers, side by side. Nothing on this page is a finding.',
      actions: h('button.btn.secondary.small', {
        type: 'button', text: 'Share card', on: { click: shareCardModal }
      })
    });

    const out = h('div.stack');

    /* The honest floor. The server decides when there is enough to look at;
       this screen says so plainly rather than showing four cards derived from
       two data points and letting them read as a trend. */
    if (!insights.enoughData) {
      out.appendChild(h('div.notice.info', {},
        h('strong', { text: 'Not enough logged yet to say much. ' }),
        'Insights need about four weekly check-ins or four measurements before there is any shape to look at. '
          + 'Anything drawn before that is a line through noise.'
      ));
    }

    if (insights.cards.length) {
      const grid = h('div.grid.two');
      insights.cards.forEach(function (card) { grid.appendChild(insightCard(card)); });
      out.appendChild(grid);
    } else {
      out.appendChild(h('div.card', {}, ui.empty('chart', 'Nothing to compare yet',
        'Insights appear once there are at least two of something: two weigh-ins, or a few weeks of check-ins. '
          + 'Until then this page would only be repeating back what you typed.',
        h('a.btn.primary', { href: '#/checkin', text: 'Do this week’s check-in' })
      )));
    }

    /* Side effects are shown verbatim, dated, and never counted, grouped or
       ranked. Turning free text about how someone felt into a tally would be
       this app inventing a clinical signal out of six sentences. */
    if (insights.sideEffectNotes && insights.sideEffectNotes.length) {
      const list = h('ul.list');
      insights.sideEffectNotes.slice().reverse().forEach(function (n) {
        list.appendChild(h('li', {},
          h('div.tiny.muted', { text: 'Week of ' + fmt.date(n.weekStart) }),
          h('div.small', { text: n.text, style: { 'white-space': 'pre-wrap' } })
        ));
      });
      out.appendChild(h('section.card.flush', {},
        h('div', { style: { padding: '16px 16px 0' } },
          h('h2', { text: 'What you wrote down' }),
          h('p.small.muted', { text: 'Your side-effect notes, exactly as you typed them. Worth reading before a conversation with someone qualified.' })),
        list));
    }

    // Counts, so the caveats above have a size attached to them.
    const dp = insights.dataPoints || {};
    out.appendChild(h('div.grid.metrics', {},
      ui.metric('Check-ins', dp.checkins || 0, 'weeks recorded'),
      ui.metric('Measurements', dp.measurements || 0, 'entries'),
      ui.metric('Dose entries', dp.doses || 0, 'including skips'),
      ui.metric('Badges', (achievements.earned || []).length, 'of ' + (achievements.all || []).length)
    ));

    out.appendChild(h('section.card.flush', {},
      linkRow('Timeline', 'Every cycle laid out against the same dates, overlaps included.', '#/timeline'),
      linkRow('Weekly check-in', 'Six scales on how the week went.', '#/checkin'),
      linkRow('Measurements', 'Weight, waist and body fat over time.', '#/measurements'),
      linkRow('Achievements', 'Consistency only. Nothing here rewards taking more.', '#/achievements')
    ));

    out.appendChild(h('div.notice.warn', { text: insights.disclaimer }));

    NOVA.shell.mount(head, out, ui.complianceNote());
    NOVA.announce('Progress. ' + insights.cards.length + ' observations.');
  }

  function insightCard(card) {
    return h('div.card', {},
      h('div.k.mono.tiny.muted', { text: (card.kind || '').toUpperCase() }),
      h('h3', { text: card.title, style: { 'margin-top': '4px' } }),
      h('div.v', {
        text: String(card.value),
        style: { 'font-family': 'var(--display)', 'font-size': '26px', 'font-weight': '800', 'margin': '4px 0 6px' }
      }),
      card.detail ? h('p.small.muted', { text: card.detail }) : null,
      // The caveat travels with the number it qualifies. Never collapsed behind
      // a tooltip, never dropped when the layout gets tight.
      card.caveat ? h('p.tiny.muted', {
        text: card.caveat,
        style: { 'margin-top': '10px', 'border-top': '1px solid var(--line)', 'padding-top': '8px' }
      }) : null
    );
  }

  function linkRow(title, detail, href) {
    return h('a.link-row', { href: href },
      h('span.grow', {},
        h('span.strong', { text: title }),
        h('span.small.muted', { text: detail, style: { display: 'block' } })
      ),
      h('span.chev', { text: '›', 'aria-hidden': 'true' })
    );
  }

  /* ------------------------------------------------------------ share card */

  // The card is rendered from what the server sends and nothing else. It is
  // deliberately impossible to add a peptide name to it from this screen: the
  // endpoint does not return one.
  function shareCardModal() {
    NOVA.modal('Share card', function (close) {
      const body = h('div', {}, ui.skeleton(3));

      api.get('/api/share-card').then(function (data) {
        const c = data.card;
        const lines = [
          fmt.plural(c.daysTracking, 'day') + ' tracking',
          fmt.plural(c.entriesLogged, 'entry', 'entries') + ' logged',
          fmt.plural(c.checkInWeeks, 'weekly check-in'),
          fmt.plural(c.badges, 'badge')
        ];

        const card = h('div.card', {
          style: {
            background: 'var(--navy)', color: '#fff', 'border-color': 'var(--navy)',
            'text-align': 'center', padding: '28px 20px'
          }
        },
          h('div.mono.tiny', { text: 'NOVAPEPTIDES TRACKER', style: { opacity: '.7', 'letter-spacing': '.14em' } }),
          h('div', {
            text: String(c.daysTracking),
            style: { 'font-family': 'var(--display)', 'font-size': '52px', 'font-weight': '800', 'line-height': '1.1', 'margin-top': '8px' }
          }),
          h('div', { text: c.daysTracking === 1 ? 'day of tracking' : 'days of tracking', style: { opacity: '.85' } }),
          h('div.row', {
            style: { 'justify-content': 'center', 'flex-wrap': 'wrap', gap: '14px', 'margin-top': '18px', opacity: '.9' }
          },
            h('span.small', { text: fmt.plural(c.entriesLogged, 'entry', 'entries') }),
            h('span.small', { text: fmt.plural(c.checkInWeeks, 'check-in') }),
            h('span.small', { text: fmt.plural(c.badges, 'badge') })
          )
        );

        const text = 'My NovaPeptides tracker: ' + lines.join(', ') + '.';

        const actions = h('div.btn-row', { style: { 'margin-top': '16px' } },
          ui.actionButton('Copy text', 'primary', async function () {
            try {
              await navigator.clipboard.writeText(text);
              NOVA.toast('Copied.', 'ok');
            } catch (e) {
              // Clipboard access is refused in plenty of ordinary situations.
              // Say so instead of pretending it worked.
              NOVA.toast('Your browser would not let the app copy that. You can select the text above instead.', 'err', 5000);
            }
          }),
          h('button.btn.secondary', { type: 'button', text: 'Close', on: { click: close } })
        );

        NOVA.clear(body);
        NOVA.append(body, NOVA.frag(
          card,
          h('p.small', { text: text, style: { 'margin-top': '14px', 'user-select': 'all' } }),
          h('div.notice.info', { style: { 'margin-top': '14px' } },
            h('strong', { text: 'Not included: ' }),
            (data.excluded || []).join(', ') + '. ' + (data.note || '')
          ),
          actions
        ));
      }).catch(function (e) {
        NOVA.clear(body);
        body.appendChild(h('div.notice.err', { text: e.message || 'The share card could not be loaded.' }));
      });

      return body;
    });
  }

  /* -------------------------------------------------------------- timeline */

  async function timelineView() {
    NOVA.shell.busy();
    const data = await api.get('/api/timeline');

    const head = NOVA.shell.head({
      eyebrow: 'Progress',
      title: 'Timeline',
      lede: 'Every cycle against the same dates, so overlaps are visible rather than implied.',
      back: '#/progress'
    });

    if (!data.lanes.length) {
      NOVA.shell.mount(head, h('div.card', {}, ui.empty('timeline', 'No cycles to lay out',
        'Once you have a cycle running, this screen shows how they sit against each other over time.',
        h('a.btn.primary', { href: '#/cycles/new', text: 'Add a cycle' })
      )), ui.complianceNote());
      return;
    }

    // Layout arithmetic only. offsetPct and widthPct come from the server; the
    // today marker is a pixel position on the same axis, not a fact about a dose.
    const span = Math.max(1, data.days || 1);
    const todayPct = Math.max(0, Math.min(100, (fmt.daysBetween(data.from, data.today) / span) * 100));

    const track = h('div.card', {});
    track.appendChild(h('div.row', { style: { 'justify-content': 'space-between', 'margin-bottom': '10px' } },
      h('span.tiny.mono.muted', { text: fmt.date(data.from) }),
      h('span.tiny.mono.muted', { text: fmt.date(data.to) })
    ));

    data.lanes.forEach(function (lane) {
      const bar = h('div.tl-bar', {
        class: fmt.colourClass(lane.colour, 'bar-'),
        style: { left: lane.offsetPct + '%', width: Math.max(0.8, lane.widthPct) + '%' },
        title: lane.label + ', ' + fmt.date(lane.startDate) + ' to ' + (lane.endDate ? fmt.date(lane.endDate) : 'ongoing')
      });
      /* The whole rail is decorative, and that is a deliberate choice over labelling it.

         The bar used to carry its description in `title` alone, which is not a text
         equivalent: several screen readers ignore title, and it cannot be reached by
         keyboard or by touch at all. The obvious repair is to move that string into an
         aria-label. It would be the wrong one. The row appended immediately below prints
         the same dates, the doses logged, the skips and the status, so a labelled bar
         would make a screen reader read every lane twice — once as a picture of the
         dates, once as the dates.

         A graphic that restates the text beside it carries no information of its own, and
         marking it decorative says so. `title` stays because a mouse user hovering the
         bar is a real case and loses nothing by it. */
      const rail = h('div.tl-track', { 'aria-hidden': 'true' },
        bar, h('div.tl-today', { style: { left: todayPct + '%' } }));

      track.appendChild(h('div.tl-lane', {},
        h('a.lbl.truncate', {
          href: '#/cycles/' + lane.cycleId, text: lane.label,
          style: { color: 'var(--ink)', 'text-decoration': 'none' }
        }),
        rail
      ));
      track.appendChild(h('div.row.small.muted', {
        style: { 'margin': '-2px 0 12px', 'padding-left': '122px', gap: '10px', 'flex-wrap': 'wrap' }
      },
        h('span.tiny', { text: fmt.date(lane.startDate) + ' → ' + (lane.endDate ? fmt.date(lane.endDate) : 'ongoing') }),
        h('span.tiny', { text: fmt.plural(lane.dosesTaken, 'dose') + ' logged' }),
        lane.dosesSkipped ? h('span.tiny', { text: fmt.plural(lane.dosesSkipped, 'skip') + ' recorded' }) : null,
        ui.pill(lane.status, lane.status === 'active' ? 'ok' : '')
      ));
    });

    track.appendChild(h('p.tiny.muted', {
      style: { 'border-top': '1px solid var(--line)', 'padding-top': '10px', 'margin-top': '4px' },
      text: 'The red line is today. Bars overlapping does not mean anything about how the compounds interact; '
        + 'it only means the dates overlap.'
    }));

    NOVA.shell.mount(head, track, ui.complianceNote());
    NOVA.announce('Timeline, ' + fmt.plural(data.lanes.length, 'cycle') + '.');
  }

  /* --------------------------------------------------------- weekly check-in */

  async function checkinView(ctx) {
    NOVA.shell.busy();
    const data = await api.get('/api/checkins');

    // Which week is being filled in. Defaults to the current one; the picker
    // only offers weeks that have started, matching the server's own rule.
    const weeks = [];
    for (let i = 0; i < 8; i++) weeks.push(fmt.addDays(data.currentWeekStart, -7 * i));
    const wanted = ctx && ctx.query && ctx.query.week;
    let weekStart = weeks.indexOf(wanted) !== -1 ? wanted : data.currentWeekStart;

    const head = NOVA.shell.head({
      eyebrow: 'Progress',
      title: 'Weekly check-in',
      lede: 'How the week went, in your own read of it. This is the only thing the app knows about you beyond what you injected.',
      back: '#/progress'
    });

    /* The week picker is built once, here, and deliberately NOT inside formHost.

       It used to be the first field in the card, and its own change handler ends by
       clearing formHost and rebuilding the card — so choosing a week destroyed the
       control that was doing the choosing, and focus fell to the top of the document.
       On Windows a native select fires change on every arrow key, so walking the list
       with a keyboard tore the form down once per option.

       Re-focusing the replacement would have hidden the symptom while leaving the churn.
       Keeping the element alive removes it: this select is never rebuilt, so there is
       nothing to restore. It reads correctly too. The picker is not part of the answers,
       it chooses WHICH week's answers the form below is for, so it belongs above the
       form rather than inside it. */
    const weekSelect = h('select', { 'aria-label': 'Week' });
    weeks.forEach(function (w) {
      weekSelect.appendChild(h('option', {
        value: w, selected: w === weekStart,
        text: (w === data.currentWeekStart ? 'This week' : 'Week of ' + fmt.date(w))
          + ' (' + fmt.date(w) + ' to ' + fmt.date(fmt.addDays(w, 6)) + ')'
      }));
    });
    weekSelect.addEventListener('change', function () {
      weekStart = weekSelect.value;
      renderForm();
      // The form below has been replaced with a different week's answers, which is not
      // visible to someone who is not looking at it.
      NOVA.announce('Showing the week of ' + fmt.date(weekStart) + '.');
    });
    const weekHost = h('div.card', {}, ui.field('Which week', weekSelect).wrap);

    const formHost = h('div');
    renderForm();

    const history = h('div');
    if (data.checkins.length) {
      const list = h('ul.list');
      data.checkins.slice().sort(function (a, b) { return a.weekStart < b.weekStart ? 1 : -1; })
        .forEach(function (c) {
          const scores = SCALES.filter(function (s) { return typeof c[s.key] === 'number'; })
            .map(function (s) { return s.label + ' ' + c[s.key]; });
          list.appendChild(h('li', {},
            h('div.row', {},
              h('div.grow', {},
                h('div.strong', { text: 'Week of ' + fmt.date(c.weekStart) }),
                h('div.small.muted', { text: scores.length ? scores.join(' · ') : 'No scales recorded' })
              ),
              h('a.btn.ghost.small', { href: '#/checkin?week=' + c.weekStart, text: 'Edit' })
            ),
            c.note ? h('p.small', { text: c.note, style: { 'margin-top': '6px', 'white-space': 'pre-wrap' } }) : null,
            c.sideEffects ? h('p.small', {
              text: 'Side effects: ' + c.sideEffects,
              style: { 'margin-top': '6px', 'white-space': 'pre-wrap', color: 'var(--warn)' }
            }) : null
          ));
        });
      history.appendChild(h('section.card.flush', { style: { 'margin-top': '16px' } },
        h('div', { style: { padding: '16px 16px 0' } }, h('h2', { text: 'Earlier weeks' })),
        list));
    }

    NOVA.shell.mount(head, weekHost, formHost, history, ui.complianceNote(
      'Check-in scores are your own impression of a week. They are not a measurement of anything.'
    ));
    NOVA.announce('Weekly check-in for the week of ' + fmt.date(weekStart));

    function renderForm() {
      const existing = data.checkins.filter(function (c) { return c.weekStart === weekStart; })[0] || null;

      const fields = SCALES.map(function (spec) {
        return { spec: spec, ctl: scaleField(spec, existing ? existing[spec.key] : undefined) };
      });

      const noteField = ui.field('Anything worth remembering about this week',
        h('textarea', { maxlength: '2000', value: existing ? (existing.note || '') : '', placeholder: 'Training, travel, illness, stress, sleep, whatever moved.' }),
        'Optional. Context is what makes a number readable six months from now.');

      /* Free text, not a symptom checklist. A tick-list of side effects primes
         people to find them and starts to look like a clinical instrument,
         which this is not. */
      const sideField = ui.field('Anything you would want a doctor to know',
        h('textarea', { maxlength: '2000', value: existing ? (existing.sideEffects || '') : '', placeholder: 'Nausea, injection-site reaction, headaches, anything unusual.' }),
        'Optional, and written in your words rather than picked off a list. If something is worrying you, this box is not the right place to leave it.');

      const problem = h('div.notice.err', { hidden: true, role: 'alert' });

      const save = ui.actionButton(existing ? 'Update this week' : 'Save check-in', 'primary', async function () {
        problem.hidden = true;
        const body = { weekStart: weekStart };
        let answered = 0;
        fields.forEach(function (f) {
          const v = f.ctl.get();
          /* An explicit null rather than an omitted key. The endpoint replaces the
             week, so absence would work too, but only by accident: it puts the whole
             meaning of "I cleared this" in something that is not on the wire. */
          body[f.spec.key] = typeof v === 'number' ? v : null;
          if (typeof v === 'number') answered++;
        });
        const note = noteField.input.value.trim();
        const side = sideField.input.value.trim();
        body.note = note;
        body.sideEffects = side;

        /* An empty form is a mistake on a new check-in and an instruction on an
           existing one. Blocking both meant a week whose only entry was one scale
           could never be emptied, because clearing that scale left nothing to submit. */
        if (!answered && !note && !side && !existing) {
          problem.textContent = 'Nothing filled in yet. Answer at least one scale, or write a note.';
          problem.hidden = false;
          return;
        }

        try {
          const out = await api.post('/api/checkins', body);
          NOVA.toast('Check-in saved.', 'ok');
          (out.unlocked || []).forEach(function (a) { NOVA.toast('Unlocked: ' + a.title, 'ok', 5200); });
          NOVA.router.go('/progress');
        } catch (err) {
          problem.textContent = err.message;
          problem.hidden = false;
        }
      });

      const card = h('div.card', {},
        problem,
        existing ? h('div.notice.info', { text: 'You already filed this week. Saving again replaces it.' }) : null,
        h('p.small.muted', {
          style: { 'margin-bottom': '16px' },
          text: 'There is no good score here. A 5 for soreness is not better than a 1, it is more soreness. '
            + 'Leave anything blank you would rather not answer.'
        }),
        fields.map(function (f) { return f.ctl.wrap; }),
        noteField.wrap,
        sideField.wrap,
        h('div.btn-row', {}, save,
          h('a.btn.secondary', { href: '#/progress', text: 'Cancel' }))
      );

      NOVA.clear(formHost).appendChild(card);
    }
  }

  /* ---------------------------------------------------------- measurements */

  async function measurementsView() {
    NOVA.shell.busy();
    const data = await api.get('/api/measurements');

    const head = NOVA.shell.head({
      eyebrow: 'Progress',
      title: 'Measurements',
      lede: 'Weight, waist and body fat over time. Recorded, plotted, and left to speak for themselves.',
      back: '#/progress',
      // A plain button, not ui.actionButton: the promise addMeasurement returns
      // does not settle until the modal closes, so a busy-state button would sit
      // there spinning for as long as the form is open.
      actions: h('button.btn.primary.small', {
        type: 'button', text: 'Add entry', on: { click: function () { addMeasurement(data.measurements); } }
      })
    });

    const out = h('div.stack');

    const series = data.series || {};
    const keys = Object.keys(series);

    if (!data.measurements.length) {
      out.appendChild(h('div.card', {}, ui.empty('measurements', 'No measurements yet',
        'One entry is a baseline. Two is the first thing this app can honestly plot.',
        h('button.btn.primary', {
          type: 'button', text: 'Record the first one', on: { click: function () { addMeasurement(data.measurements); } }
        })
      )));
    }

    keys.forEach(function (key) {
      const m = measureFor(key);
      const pts = series[key];
      const last = pts[pts.length - 1];
      const first = pts[0];
      const delta = pts.length > 1 ? (last.value - first.value) : null;

      out.appendChild(h('section.card', {},
        h('div.card-head', {},
          h('h2', { text: m.label }),
          h('span.pill.mono', { text: last.value + ' ' + m.unit })
        ),
        delta === null
          ? h('p.small.muted', { text: 'One entry so far. A second gives you a line.' })
          : h('p.small.muted', {
              text: (delta >= 0 ? '+' : '') + delta.toFixed(1) + ' ' + m.unit + ' across '
                + fmt.plural(pts.length, 'entry', 'entries') + ', '
                + fmt.date(first.date) + ' to ' + fmt.date(last.date) + '.'
            }),
        spark(pts, m),
        // Said once per chart, because a line next to a cycle bar is exactly
        // the thing people over-read.
        h('p.tiny.muted', {
          style: { 'margin-top': '10px' },
          text: 'This is what you weighed and when. It is not evidence that anything you logged caused it.'
        })
      ));
    });

    if (data.measurements.length) {
      const list = h('ul.list');
      data.measurements.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; })
        .forEach(function (row) {
          const bits = MEASURES.filter(function (m) { return typeof row[m.key] === 'number'; })
            .map(function (m) { return m.label + ' ' + row[m.key] + ' ' + m.unit; });
          list.appendChild(h('li', {},
            h('div.row', {},
              h('div.grow', {},
                h('div.strong', { text: fmt.date(row.date) }),
                h('div.small.muted', { text: bits.join(' · ') }),
                row.note ? h('div.small', { text: row.note, style: { 'margin-top': '4px' } }) : null
              ),
              /* The review note that sent me here said these buttons had no accessible
                 name. That was wrong, and measuring it is what showed the smaller real
                 problem. Computing the name the way the platform does, all eight resolve
                 to "Delete" from their contents. So a screen reader listing the buttons
                 on this page reads: Delete, Delete, Delete, Delete, Delete, Delete,
                 Delete, Delete. The name exists; it just does not say which row it ends,
                 and this is the one control here that cannot be undone.

                 The date is the label, because the date is what the row is identified by
                 on screen. Visible text stays "Delete" so the button does not grow. */
              h('button.btn.ghost.small', {
                type: 'button', text: 'Delete',
                'aria-label': 'Delete the entry from ' + fmt.date(row.date),
                on: { click: function () { removeMeasurement(row); } }
              })
            )
          ));
        });
      out.appendChild(h('section.card.flush', {},
        h('div', { style: { padding: '16px 16px 0' } }, h('h2', { text: 'All entries' })),
        list));
    }

    NOVA.shell.mount(head, out, ui.complianceNote());
    NOVA.announce('Measurements, ' + fmt.plural(data.measurements.length, 'entry', 'entries') + '.');
  }

  /* `existing` is every measurement already on file, keyed by date, so the form can show
     what is stored for the day being edited.

     This is the client half of the fix described on POST /api/measurements. One save now
     writes all three measures, so an empty box means "there is no value for this" — which
     is only true if the box was filled in from storage in the first place. Before this
     the form was write-only: it opened blank whatever the date, saving weight in the
     morning and waist in the evening produced two saves that each knew nothing of the
     other, and the merge underneath quietly stitched them together. That hid the bug and
     is exactly what would turn the server-side fix into data loss. */
  function addMeasurement(known) {
    const byDate = {};
    (known || []).forEach(function (r) { byDate[r.date] = r; });

    return new Promise(function (resolve) {
      NOVA.modal('Add measurement', function (close) {
        const problem = h('div.notice.err', { hidden: true, role: 'alert' });

        const dateField = ui.field('Date',
          h('input', { type: 'date', value: fmt.today(), max: fmt.today() }),
          'Backdating is fine. A future date is not, because it would not be a measurement.');

        const inputs = MEASURES.map(function (m) {
          return {
            m: m,
            f: ui.field(m.label + ' (' + m.unit + ')',
              h('input', { type: 'number', step: m.step, min: m.min, max: m.max, inputmode: 'decimal', placeholder: 'Optional' }))
          };
        });

        const noteField = ui.field('Note',
          h('input', { type: 'text', maxlength: '500', placeholder: 'Time of day, scales used, anything that affects the reading' }),
          'Optional. Weighing at a different time of day moves the number more than most things do.');

        // Says so out loud when the chosen day already has an entry, because "Save" is
        // about to replace it rather than add a second one.
        const editing = h('div.notice.info', { hidden: true });

        function loadForDate() {
          const row = byDate[dateField.input.value] || null;
          inputs.forEach(function (x) {
            x.f.setError(null);
            x.f.input.value = row && typeof row[x.m.key] === 'number' ? String(row[x.m.key]) : '';
          });
          noteField.input.value = (row && row.note) || '';
          editing.textContent = row
            ? 'You already have an entry for this day. The boxes show what is saved. Clearing one removes that measurement.'
            : '';
          editing.hidden = !row;
        }
        loadForDate();
        dateField.input.addEventListener('change', loadForDate);

        const save = ui.actionButton('Save', 'primary', async function () {
          problem.hidden = true;
          /* Every measure is sent on every save, blank ones as null, so that clearing a
             box is a change the server can act on. Sending only the filled-in boxes is
             what let a cleared measurement survive. */
          const body = { date: dateField.input.value };
          let any = false;
          inputs.forEach(function (x) {
            x.f.setError(null);
            const raw = x.f.input.value.trim();
            body[x.m.key] = raw ? Number(raw) : null;
            if (raw) any = true;
          });
          if (!any) {
            problem.textContent = 'Enter at least one measurement.';
            problem.hidden = false;
            return;
          }
          body.note = noteField.input.value.trim() || null;

          try {
            const out = await api.post('/api/measurements', body);
            close();
            NOVA.toast('Recorded.', 'ok');
            (out.unlocked || []).forEach(function (a) { NOVA.toast('Unlocked: ' + a.title, 'ok', 5200); });
            resolve(out);
            NOVA.router.render();
          } catch (err) {
            problem.textContent = err.message;
            problem.hidden = false;
            if (err.field === 'date' || err.code === 'future_date') dateField.setError(err.message);
            inputs.forEach(function (x) { if (err.field === x.m.key) x.f.setError(err.message); });
          }
        });

        return NOVA.frag(
          problem,
          h('p.small.muted', { text: 'Every field is optional except the date. Record what you actually measured, not what you meant to.' }),
          dateField.wrap,
          editing,
          inputs.map(function (x) { return x.f.wrap; }),
          noteField.wrap,
          h('div.btn-row', { style: { 'justify-content': 'flex-end' } },
            h('button.btn.secondary', { type: 'button', text: 'Cancel', on: { click: close } }),
            save)
        );
      });

      const host = document.getElementById('modal-host');
      const observer = new MutationObserver(function () {
        if (!host.firstChild) { observer.disconnect(); resolve(null); }
      });
      observer.observe(host, { childList: true });
    });
  }

  async function removeMeasurement(row) {
    const ok = await NOVA.confirm({
      title: 'Delete this measurement?',
      body: 'The entry for ' + fmt.date(row.date) + ' will be removed.',
      consequence: 'Any chart or insight that used it will change. This cannot be undone.',
      confirmLabel: 'Delete', danger: true
    });
    if (!ok) return;
    await api.del('/api/measurements/' + row.id);
    NOVA.toast('Deleted.', 'ok');
    NOVA.router.render();
  }

  /* ---------------------------------------------------------- achievements */

  async function achievementsView() {
    NOVA.shell.busy();
    const data = await api.get('/api/achievements');

    const earnedAt = {};
    (data.earned || []).forEach(function (a) { earnedAt[a.key] = a.onDate || a.earnedAt; });

    const got = data.all.filter(function (a) { return a.earned; });
    const rest = data.all.filter(function (a) { return !a.earned; });

    const head = NOVA.shell.head({
      eyebrow: 'Progress',
      title: 'Achievements',
      lede: got.length + ' of ' + data.all.length + ' earned.',
      back: '#/progress'
    });

    /* Stated up front, not buried. Every badge in this list is for turning up,
       writing something down or reading something. There is deliberately none
       for a higher dose, a longer stack, or an unbroken run of daily
       administration: a badge that rewards more of a substance is the wrong
       incentive to put on a health tracker. */
    const rationale = h('div.notice.info', {},
      h('strong', { text: 'These reward consistency and honesty only. ' }),
      'Nothing here unlocks for taking more, taking it more often, or stacking more compounds. '
        + 'One of them unlocks for recording a skipped dose, because an accurate log beats a perfect-looking one.'
    );

    function badge(a) {
      return h('li', {},
        h('div.row', {},
          h('span', {
            text: a.earned ? '●' : '○', 'aria-hidden': 'true',
            style: { color: a.earned ? 'var(--green)' : 'var(--faint)', 'font-size': '18px' }
          }),
          h('div.grow', {},
            h('div.strong', { text: a.title }),
            h('div.small.muted', { text: a.description })
          ),
          a.earned && earnedAt[a.key]
            ? ui.pill(fmt.date(String(earnedAt[a.key]).slice(0, 10)), 'ok')
            : null
        )
      );
    }

    const out = h('div.stack', {}, rationale);

    if (got.length) {
      const list = h('ul.list');
      got.forEach(function (a) { list.appendChild(badge(a)); });
      out.appendChild(h('section.card.flush', {},
        h('div', { style: { padding: '16px 16px 0' } }, h('h2', { text: 'Earned' })),
        list));
    }

    if (rest.length) {
      const list = h('ul.list');
      rest.forEach(function (a) { list.appendChild(badge(a)); });
      out.appendChild(h('section.card.flush', {},
        h('div', { style: { padding: '16px 16px 0' } },
          h('h2', { text: 'Not yet' }),
          h('p.small.muted', { text: 'Shown so nothing is a surprise. Chasing them is not the point.' })),
        list));
    }

    NOVA.shell.mount(head, out, ui.complianceNote());
    NOVA.announce('Achievements, ' + got.length + ' of ' + data.all.length + ' earned.');
  }

  /* ----------------------------------------------------------------- export */

  NOVA.views = NOVA.views || {};
  NOVA.views.progress = progressView;
  NOVA.views.timeline = timelineView;
  NOVA.views.checkin = checkinView;
  NOVA.views.measurements = measurementsView;
  NOVA.views.achievements = achievementsView;

  NOVA.progress = { spark: spark, scaleField: scaleField, shareCardModal: shareCardModal, SCALES: SCALES, MEASURES: MEASURES };

})(window.NOVA);
