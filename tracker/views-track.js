/* ===========================================================================
   views-track.js — the tracker itself: Today, cycles, the log, the calendar,
   and vials.
   ---------------------------------------------------------------------------
   TWO RULES RUN THROUGH THIS WHOLE FILE.

   1. NO NUMBER IS COMPUTED HERE. Clicks, concentrations, run-out dates,
      adherence and schedules all arrive from the server, which derives them
      from api/lib/calc.js. The live pen-guide page drifted out of sync with
      its own engine precisely because a second surface typed its own numbers.
      This surface displays; it does not calculate. The one exception is the
      preview in the new-cycle form, and even that asks /api/calc rather than
      doing the arithmetic locally.

   2. NOTHING HERE RECOMMENDS. The app can say "your log shows 5 clicks for the
      dose you entered". It cannot say what dose to enter. Every default in the
      new-cycle form that came from a published source says so and names the
      source; every field is editable; nothing is pre-selected that the user
      did not choose except values they can see and change.
   =========================================================================== */
'use strict';

(function (NOVA) {
  const h = NOVA.h, api = NOVA.api, ui = NOVA.ui, fmt = NOVA.fmt;

  /* ------------------------------------------------------------- fragments */

  function dot(colour) {
    return h('span.dot-colour', { class: fmt.colourClass(colour), 'aria-hidden': 'true' });
  }

  // A proportion bar. Given a colour it tints to match its cycle, so the bar and
  // the dot beside the title are obviously the same thing.
  function meter(pct, colour) {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    return h('div.meter', {},
      h('i', {
        class: colour ? fmt.colourClass(colour, 'bar-') : null,
        style: { width: clamped + '%' }
      })
    );
  }

  // "5 clicks · 0.05 mL" — the two ways someone might be measuring. Returns null
  // when the server could not derive it, rather than inventing a dash.
  function clickLine(calc) {
    if (!calc || calc.clicks === null || calc.clicks === undefined) return null;
    if (calc.belowPenResolution) {
      return h('span.pill.warn', { text: 'Under one pen click' });
    }
    const bits = [fmt.plural(calc.clicks, 'click'), 'on a U-100 pen'];
    if (calc.volumeMl) bits.push('· ' + Number(calc.volumeMl).toFixed(2) + ' mL');
    const pill = h('span.pill.mono', { text: bits.join(' ') });

    /* A whole-click figure on its own can be materially off target and there was nothing
       here that said so. The pen cannot be dialled to a fraction, so at low
       concentrations the nearest click is sometimes a long way from what the cycle asks
       for; five per cent is the same threshold the reconstitution endpoint uses. This is
       a statement of what the pen will deliver, not a suggestion to change anything. */
    if (typeof calc.driftPct === 'number' && Math.abs(calc.driftPct) >= 5 && calc.deliveredMg) {
      return NOVA.frag(pill, h('span.pill.warn', {
        style: { 'margin-left': '6px' },
        /* One decimal place, and the sign written out, because the cycle card further
           down this file states the same drift as "a difference of 6.7 per cent" and a
           whole number here rounded it to 7. Two numbers for one dose, on two screens a
           member reaches in the same session, and neither screen says which is rounded.
           The one that carries less precision is the one that moves. */
        text: fmt.mg(calc.deliveredMg) + ' delivered, ' +
          (calc.driftPct > 0 ? '+' : '-') + Math.abs(calc.driftPct).toFixed(1) + '%'
      }));
    }
    return pill;
  }

  function statusPill(status) {
    const map = {
      active: ['Active', 'ok'], planned: ['Planned', 'info'], paused: ['Paused', 'warn'],
      completed: ['Completed', ''], abandoned: ['Stopped', '']
    };
    const m = map[status] || [status, ''];
    return ui.pill(m[0], m[1]);
  }

  /* --------------------------------------------------------- the log modal */

  // Used from Today, from a cycle, and from a calendar day. One implementation,
  // because three copies of the dose form is three places for the site field to
  // quietly stop saving.
  //
  // `entry` is { cycleId, label, colour, doseMg, calc } — whatever the caller has.
  async function logDose(entry, opts) {
    const options = opts || {};
    const existing = options.existing || null;
    const defaultDate = options.date || fmt.today();

    // Fetched before the modal opens so the site suggestions are there on first
    // paint rather than popping in under the user's thumb.
    let sites = [];
    try { sites = (await api.get('/api/sites')).sites || []; } catch (e) { sites = []; }

    return new Promise(function (resolve) {
      let saved = false;

      NOVA.modal(existing ? 'Edit this entry' : 'Log ' + (entry.label || 'a dose'), function (close) {
        const problem = h('div.notice.err', { hidden: true, role: 'alert' });

        /* status: taken or skipped. Skipped is a first-class option and sits
           beside taken, not hidden behind a menu. A tracker that only records
           successes produces an adherence figure that means nothing. */
        let status = (existing && existing.status) || 'taken';
        const takenBtn = h('button.choice', { type: 'button', 'aria-pressed': status === 'taken' ? 'true' : 'false' },
          h('div', {}, h('div.t', { text: 'Taken' }), h('div.d', { text: 'Record it against the schedule.' })));
        const skipBtn = h('button.choice', { type: 'button', 'aria-pressed': status === 'skipped' ? 'true' : 'false' },
          h('div', {}, h('div.t', { text: 'Skipped' }), h('div.d', { text: 'Kept the record honest. Counts as a miss, not a gap.' })));

        const doseField = ui.field('Amount',
          h('input', { type: 'number', step: 'any', min: '0', inputmode: 'decimal',
            value: existing ? existing.doseMg : (entry.doseMg === undefined || entry.doseMg === null ? '' : entry.doseMg) }),
          'Milligrams. Prefilled from the cycle; change it if this one was different.');

        /* A polite live region, declared empty at construction so the reader registers it
           before anything is written into it. The click figure and its warnings appear in
           response to typing in the field above rather than to a press, so without this
           they are sighted-only feedback: a screen reader user could enter a dose ten
           times the vial and hear nothing at all. Polite rather than assertive because it
           re-renders on a 250ms debounce and must not interrupt the user mid-word. */
        const derived = h('div.small.muted', {
          role: 'status', 'aria-live': 'polite',
          style: { 'margin-top': '-8px', 'margin-bottom': '16px' }
        });

        /* `spoken` is false when this runs to set the modal's opening state, and true when
           the user pressed one of the buttons. Choosing Skipped removes three fields from
           the form, which is plain enough if you can see it happen and completely silent
           otherwise: aria-pressed changing says which button is on, not that the rest of
           the form just changed shape. Someone who did not hear the amount field go is
           left looking for a field that is no longer there. */
        function setStatus(next, spoken) {
          status = next;
          takenBtn.setAttribute('aria-pressed', next === 'taken' ? 'true' : 'false');
          skipBtn.setAttribute('aria-pressed', next === 'skipped' ? 'true' : 'false');
          // A skipped dose has no amount, no site and no time. Hiding them is
          // clearer than leaving fields that will be thrown away.
          doseField.wrap.hidden = next === 'skipped';
          derived.hidden = next === 'skipped';
          siteWrap.hidden = next === 'skipped';
          timeField.wrap.hidden = next === 'skipped';
          if (!spoken) return;
          NOVA.announce(next === 'skipped'
            ? 'Skipped. The amount, site and time fields have been removed, since a skipped dose has none.'
            : 'Taken. The amount, site and time fields are back.');
        }
        takenBtn.addEventListener('click', function () { setStatus('taken', true); });
        skipBtn.addEventListener('click', function () { setStatus('skipped', true); });

        const dateField = ui.field('Date',
          h('input', { type: 'date', value: existing ? existing.date : defaultDate, max: fmt.today() }),
          'You can backdate. You cannot log a dose that has not happened yet.');

        /* Which of the day's doses this is. Only rendered for a schedule that has
           more than one, which today means twice a day. Opening the form from a
           cycle or a calendar day gives no slot to inherit, and picking one
           silently would file the evening dose as the morning one and overwrite
           whatever was already there. Asking is a single tap; guessing loses an
           entry. Editing never shows it: the row's slot is part of its identity. */
        const slotChoices = (!existing && Array.isArray(entry.slots) && entry.slots.length > 1) ? entry.slots : null;
        let slotField = null;
        if (slotChoices) {
          const sel = h('select', {});
          slotChoices.forEach(function (s) {
            sel.appendChild(h('option', { value: s.slot, text: s.label, selected: s.slot === entry.slot }));
          });
          slotField = ui.field('Which dose', sel, 'This schedule has more than one dose a day. Each is logged separately.');
        }

        const timeField = ui.field('Time', h('input', { type: 'time', value: (existing && existing.timeLocal) || '' }), 'Optional.');

        /* Site. A free-text label the user invents, plus quick picks drawn from
           what they have used before with how long ago. There is no body
           diagram and no preset anatomical list anywhere in this app; see the
           note at the top of api/routes/logging.js for why. */
        const siteInput = h('input', {
          type: 'text', maxlength: '40', list: 'nova-sites',
          value: (existing && existing.site) || '', placeholder: 'However you label it'
        });
        const dl = h('datalist', { id: 'nova-sites' });
        sites.forEach(function (s) { dl.appendChild(h('option', { value: s.site })); });

        const quick = h('div.chip-row', { style: { 'margin-top': '8px' } });
        sites.slice(0, 6).forEach(function (s) {
          quick.appendChild(h('button.btn.small.secondary', {
            type: 'button',
            text: s.site + (s.daysAgo === 0 ? ' · today' : ' · ' + fmt.plural(s.daysAgo, 'day') + ' ago'),
            on: { click: function () { siteInput.value = s.site; siteInput.focus(); } }
          }));
        });

        const siteField = ui.field('Site', siteInput, 'Optional. Whatever you type here is what the rotation reminder tracks.');
        siteField.wrap.appendChild(dl);
        if (sites.length) siteField.wrap.appendChild(quick);
        const siteWrap = siteField.wrap;

        const noteField = ui.field('Note',
          h('textarea', { maxlength: '1000', rows: '3', text: (existing && existing.note) || '' }),
          'Anything you want to remember about this one. Private to your account.');

        /* The click figure updates as the amount changes, and it comes from the
           server. Debounced so a keystroke does not mean a request. */
        let timer = null;
        function refreshDerived() {
          clearTimeout(timer);
          timer = setTimeout(async function () {
            const mg = Number(doseField.input.value);
            if (!options.vialMg || !options.waterMl || !isFinite(mg) || mg <= 0) { derived.textContent = ''; return; }
            try {
              const out = await api.post('/api/calc/reconstitution', {
                vialMg: options.vialMg, waterMl: options.waterMl, doseMg: mg
              });
              const r = out.result;
              /* Every warning the server computed, not just the first branch of them.
                 This block used to be a single ternary on belowPenResolution, which
                 meant the response's own `warnings` array — vial capacity, pen
                 overflow, rounding drift — was fetched over the network and thrown
                 away at the one screen where a dose is actually typed. A 1000x unit
                 slip rendered as "40000 clicks at 0.05 mg per click." in exactly the
                 same calm grey as a correct figure. */
              derived.textContent = '';
              if (!r.belowPenResolution) {
                derived.appendChild(h('div', {
                  text: fmt.plural(r.clicks, 'click') + ' at ' + fmt.mg(r.mgPerClick) + ' per click.'
                }));
              }
              (r.warnings || []).forEach(function (w) {
                derived.appendChild(h('div.notice.warn', { text: w, style: { 'margin-top': '8px' } }));
              });
            } catch (e) { derived.textContent = ''; }
          }, 250);
        }
        doseField.input.addEventListener('input', refreshDerived);
        refreshDerived();

        /* The "you have already logged one of these" step, and the row of buttons it
           replaces while it is up.

           It lives INSIDE the modal rather than being a NOVA.confirm() on top of it,
           and that is not a style preference. modal() closes whatever is already open
           before it opens anything, so a confirm raised from in here would destroy the
           form behind it: answer "no" and the amount, site, time and note the user had
           just typed are gone, with no way back to them. A step within the form keeps
           every one of those fields exactly where they were, which is the whole point of
           offering "no" at all. */
        const dupBox = h('div.notice.warn', { hidden: true, tabindex: '-1' });
        const actionRow = h('div.btn-row', { style: { 'justify-content': 'flex-end' } },
          h('button.btn.secondary', { type: 'button', text: 'Cancel', on: { click: close } }));

        // Reads back what is already stored, in the same terms the form uses. A
        // confirmation that says "this replaces the existing entry" without saying what
        // the existing entry SAYS is asking somebody to agree to lose something they
        // cannot see.
        function describeExisting(ex) {
          if (!ex) return '';
          if (ex.status === 'skipped') return 'Already recorded: skipped.';
          const parts = [];
          if (ex.doseMg !== null && ex.doseMg !== undefined) parts.push(fmt.mg(ex.doseMg));
          if (ex.timeLocal) parts.push('at ' + ex.timeLocal);
          if (ex.site) parts.push('site ' + ex.site);
          if (ex.note) parts.push('with a note');
          return parts.length
            ? 'Already recorded: ' + parts.join(', ') + '.'
            : 'Already recorded as taken.';
        }

        function showDuplicate(err) {
          const info = err.extra || {};
          const ex = info.existing || null;
          const which = info.multiSlot && ex && ex.slotLabel
            ? 'the ' + ex.slotLabel.toLowerCase() + ' dose'
            : 'a dose';

          NOVA.clear(dupBox);
          NOVA.append(dupBox, [
            h('p', { style: { 'margin': '0 0 6px' } },
              h('strong', { text: 'You have already logged ' + which + ' for that day.' })),
            ex ? h('p.small', { style: { margin: '0 0 6px' }, text: describeExisting(ex) }) : null,
            /* Says replace, not "log another", because replace is what the storage
               actually does. One entry per pen per slot per day is the key the calendar,
               the adherence figure and the vial ledger are all built on. Telling somebody
               they are adding a second entry and then quietly overwriting the first would
               be the same silent loss this step exists to stop, with a dialog in front
               of it. */
            h('p.small', { style: { margin: '0 0 12px' },
              text: 'Saving replaces that entry rather than adding a second one. What you have typed here takes its place, including the amount, time, site and note.' }),
            h('div.btn-row', { style: { 'justify-content': 'flex-end' } },
              h('button.btn.secondary', {
                type: 'button', text: 'Keep the existing entry',
                on: { click: function () {
                  dupBox.hidden = true;
                  actionRow.hidden = false;
                  // Back to the field most likely to be the actual mistake: the right
                  // dose logged against the wrong day.
                  dateField.input.focus();
                  NOVA.announce('Kept the existing entry. Nothing has been saved.');
                } }
              }),
              ui.actionButton('Replace that entry', 'primary', async function () {
                await submit({ confirmReplace: true });
              })
            )
          ]);

          actionRow.hidden = true;
          dupBox.hidden = false;
          /* Focus moves into the block, and the block is not a live region. Announcing it
             politely from somewhere else on the page would leave a keyboard user's focus
             on a Save button that no longer does what its label says, and an assertive
             announcement would talk over a screen reader mid-sentence. Moving focus says
             what happened and puts the two answers under the user's hands at once. */
          dupBox.focus();
        }

        function buildBody() {
          const body = {
            cycleId: entry.cycleId,
            date: dateField.input.value,
            status: status,
            // Editing keeps the row's own slot. Creating uses the picker if one was
            // shown, otherwise the slot of the row that was tapped. This is what keeps
            // a twice-daily evening dose from upserting over the morning one.
            slot: (existing && existing.slot) || (slotField && slotField.input.value) || entry.slot || 'main'
          };
          /* Editing an entry is not a collision with itself, so it says which row it
             came from and the server lets it through unasked. Without this, every single
             edit would open with "you have already logged one of these", which trains
             people to tap past the one warning that matters. */
          if (existing && existing.id) body.replaceId = existing.id;
          if (status === 'taken') {
            const mg = Number(doseField.input.value);
            if (doseField.input.value !== '' && (!isFinite(mg) || mg <= 0)) {
              doseField.setError('Enter an amount greater than zero, or leave it blank to use the cycle amount.');
              return null;
            }
            if (doseField.input.value !== '') body.doseMg = mg;
            if (siteInput.value.trim()) body.site = siteInput.value.trim();
            if (timeField.input.value) body.timeLocal = timeField.input.value;
          }
          const note = noteField.input.value.trim();
          if (note) body.note = note;
          return body;
        }

        // One submit path for both the first press and the confirmed retry, so the
        // retry cannot drift into sending a different dose from the one that was
        // described in the confirmation.
        async function submit(extra) {
          problem.hidden = true;
          const body = buildBody();
          if (!body) return;
          if (extra) Object.keys(extra).forEach(function (k) { body[k] = extra[k]; });

          try {
            const out = await api.post('/api/doses', body);
            saved = true;
            close();
            NOVA.toast(status === 'skipped' ? 'Recorded as skipped.'
              : (extra && extra.confirmReplace ? 'Replaced.' : 'Logged.'), 'ok');
            /* The vial bookkeeping did not add up, so say so. The entry is saved either
               way — what someone did is not contingent on the ledger agreeing — but "no
               vial is open" used to be entirely silent while the remaining-mg figure and
               the run-out date quietly stopped tracking anything. Held longer than the
               confirmation because it is the one thing here that needs acting on. */
            if (out.ledgerNote) NOVA.toast(out.ledgerNote, 'warn', 7000);
            if (out.rotationHint && out.rotationHint.message && !out.rotationHint.firstUse) {
              NOVA.toast(out.rotationHint.message, null, 5000);
            }
            (out.unlocked || []).forEach(function (a) {
              NOVA.toast('Unlocked: ' + a.title, 'ok', 5200);
            });
            resolve(out);
          } catch (err) {
            if (err.code === 'already_logged') { showDuplicate(err); return; }
            problem.textContent = err.message;
            problem.hidden = false;
            if (err.field === 'date' || err.code === 'future_date' ||
                err.code === 'before_cycle' || err.code === 'after_cycle') {
              dateField.setError(err.message);
            }
            // A refused amount has to point at the amount. Without this the server's
            // explanation appeared only in the banner at the top of the modal, above the
            // fold on a phone, while the field that caused it sat unmarked.
            if (err.field === 'doseMg' || err.code === 'dose_exceeds_vial') {
              doseField.setError(err.message);
              doseField.input.focus();
            }
          }
        }

        const save = ui.actionButton(existing ? 'Save changes' : 'Log it', 'primary', async function () {
          await submit(null);
        });
        actionRow.appendChild(save);

        setStatus(status);

        return NOVA.frag(
          problem,
          /* The chip rather than the dot, and this is the one place it matters most. This
             is the confirmation step before a dose is written, and the question it has to
             answer at eight pens is "is this the right one". A 10px circle answered that
             with a colour; the chip answers it with the compound's own letters. */
          entry.label ? h('div.row', { style: { 'margin-bottom': '16px' } }, ui.penChip(entry.label, entry.colour), h('strong', { text: entry.label })) : null,
          /* One labelled choice, not two loose toggles. Read on their own, the two
             buttons announce as unrelated switches with nothing to say what is being
             decided; grouped and named, the question comes first and the two answers
             follow it. Same shape as scaleField in views-progress.js. The label is
             visible rather than an aria-label, because a sighted user arriving at two
             buttons captioned Taken and Skipped has the same question. */
          h('div.field', { style: { 'margin-bottom': '16px' } },
            h('div.field-label', { id: 'log-status-label', text: 'Did this dose happen?' }),
            h('div.choice-list', { role: 'group', 'aria-labelledby': 'log-status-label' },
              takenBtn, skipBtn)),
          dateField.wrap,
          slotField ? slotField.wrap : null,
          doseField.wrap,
          derived,
          timeField.wrap,
          siteField.wrap,
          noteField.wrap,
          dupBox,
          actionRow
        );
      // Dismissing without saving resolves to null so callers can tell the difference
      // between "logged" and "changed their mind".
      //
      // This used to watch the modal host with a MutationObserver and resolve when it
      // emptied. That never fired when one modal displaced another, because the host
      // still had a child, so the promise hung and the caller's await never returned.
      // The close hook runs on every dismissal, which is the actual condition.
      }, { onClose: function () { if (!saved) resolve(null); } });
    });
  }

  /* ------------------------------------------------------------------ today */

  async function todayView(ctx) {
    NOVA.shell.busy();
    const date = ctx.query.date || fmt.today();
    const data = await api.get('/api/today' + api.qs({ date: date === fmt.today() ? null : date }));

    const name = (NOVA.session.user && NOVA.session.user.displayName) || '';
    const isToday = data.date === fmt.today();

    const head = NOVA.shell.head({
      eyebrow: fmt.date(data.date, 'long'),
      title: isToday ? (name ? 'Hello, ' + name : 'Today') : fmt.relDate(data.date),
      actions: h('a.btn.secondary.small', { href: '#/calendar', text: 'Calendar' })
    });

    /* Metrics. Streak is deliberately first and deliberately worded around
       consistency, not quantity. There is no "total mg" headline anywhere in
       this app: making a cumulative dose figure the hero number would turn the
       tracker into a scoreboard for taking more. */
    const metrics = h('div.grid.metrics', {},
      /* "Logged" and not "taken", because a skip keeps this running (see computeStreak).
         The old caption said "scheduled days in a row", which read as a run of doses
         taken and would now be a straightforward lie on any streak containing a skip.
         What the number actually measures is that the log has no holes in it.

         The skip count rides in the sub-caption rather than being netted off the number.
         A user with 10 and 2 skips can see both; a user who wants a clean run can still
         chase one, but not by falsifying an entry. */
      ui.metric('Streak', data.streak.days,
        (data.streak.days === 1 ? 'day logged in a row' : 'days logged in a row')
        + (data.streak.daysWithSkips ? ', ' + data.streak.daysWithSkips + ' with a skip' : '')),
      ui.metric('Due today', data.due.length, data.due.filter(function (d) { return d.logged; }).length + ' logged'),
      ui.metric('Active cycles', data.activeCycles, data.activeCycles === 1 ? 'being tracked' : 'being tracked'),
      ui.metric('Entries today', (data.loggedToday || []).length, 'including skips')
    );

    const body = h('div');

    if (!data.activeCycles) {
      body.appendChild(h('div.card', {}, ui.empty('cycles', 'Nothing being tracked yet',
        'Add a cycle and this screen becomes the one you open each day: what is due, what you have logged, and how much is left in the vial.',
        h('a.btn.primary', { href: '#/cycles/new', text: 'Add your first cycle' })
      )));
    } else if (!data.due.length && !data.asNeeded.length) {
      body.appendChild(h('div.card', {}, ui.empty('calendar', 'Nothing scheduled for this day',
        'Your schedule has nothing falling on ' + fmt.date(data.date) + '. Rest days are part of the schedule you set, so this does not break a streak.')));
    }

    if (data.due.length) {
      const list = h('ul.list');
      data.due.forEach(function (d) { list.appendChild(dueRow(d, data.date)); });
      body.appendChild(h('section.card.flush', {},
        h('div', { style: { padding: '16px 16px 0' } }, h('h2', { text: 'Due' })),
        list
      ));
    }

    if (data.asNeeded.length) {
      const list = h('ul.list');
      data.asNeeded.forEach(function (d) { list.appendChild(dueRow(d, data.date, true)); });
      body.appendChild(h('section.card.flush', {},
        h('div', { style: { padding: '16px 16px 0' } },
          h('h2', { text: 'As needed' }),
          h('p.small.muted', { text: 'Not on a schedule, so these never show as missed.' })),
        list
      ));
    }

    if (data.checkinDue && data.activeCycles) {
      body.appendChild(h('div.card', {},
        h('h3', { text: 'Weekly check-in' }),
        h('p.small.muted', { text: 'Six quick scales on how the week felt. It takes about thirty seconds and it is the only way this app has of noticing anything beyond what you injected.' }),
        h('a.btn.primary.small', { href: '#/checkin', text: 'Do this week' })
      ));
    }

    // Anything logged today that is not on the due list: backdated entries,
    // as-needed doses, edits. Without this the day looks emptier than it is.
    const extras = (data.loggedToday || []).filter(function (dose) {
      return !data.due.some(function (d) { return d.logged && d.logged.id === dose.id; })
        && !data.asNeeded.some(function (d) { return d.logged && d.logged.id === dose.id; });
    });
    if (extras.length) {
      const list = h('ul.list');
      extras.forEach(function (dose) {
        /* The compound name leads the row, and it is not decoration. Every other list in
           the app identifies a pen before it states an amount; this one showed the amount
           alone, so at six concurrent cycles the section was two lines reading "2.5 mg" and
           "2 mg" with a Remove button beside each and nothing to say which was which.
           Removing the wrong entry is the easiest mistake in the app to make and the
           hardest to notice afterwards, because the dose it deletes is credited back to a
           vial the user was not looking at.

           The paused note is here for the same reason. An entry can outlive the cycle's
           active status, and a row that appears under today with no explanation reads as a
           bug until it says why it is there. */
        const label = dose.label || 'Unnamed cycle';
        list.appendChild(h('li', {}, h('div.row', {},
          ui.penChip(label, dose.colour),
          h('div.grow', {},
            h('div', { text: label }),
            h('div.small.muted', {
              text: [
                dose.status === 'skipped' ? 'Skipped' : fmt.mg(dose.doseMg),
                dose.site, dose.timeLocal,
                dose.cycleStatus && dose.cycleStatus !== 'active' ? 'cycle ' + dose.cycleStatus : null
              ].filter(Boolean).join(' · ')
            })
          ),
          h('button.btn.ghost.small', {
            type: 'button', text: 'Remove',
            // The name goes in the accessible label because "Remove" repeated four times
            // is four identical buttons to anyone navigating by control rather than by eye.
            'aria-label': 'Remove ' + label + ' entry',
            on: { click: function () { removeDose(dose); } }
          })
        )));
      });
      body.appendChild(h('section.card.flush', {},
        h('div', { style: { padding: '16px 16px 0' } }, h('h2', { text: 'Also logged today' })),
        list));
    }

    NOVA.shell.mount(head, metrics, h('div', { style: { height: '16px' } }), body, ui.complianceNote());
    NOVA.announce('Today, ' + fmt.date(data.date, 'long'));

    function dueRow(d, forDate, asNeeded) {
      const logged = d.logged;
      const li = h('li');
      const right = logged
        ? h('div.row', {},
            ui.pill(logged.status === 'skipped' ? 'Skipped' : 'Logged', logged.status === 'skipped' ? 'warn' : 'ok'),
            h('button.btn.ghost.small', {
              type: 'button', text: 'Edit',
              on: { click: async function () {
                const out = await logDose(d, { existing: logged, date: forDate, vialMg: d.vialMg, waterMl: d.waterMl });
                if (out) NOVA.router.render();
              } }
            })
          )
        : h('button.btn.primary.small', {
            type: 'button', text: asNeeded ? 'Log a dose' : 'Log',
            on: { click: async function () {
              const out = await logDose(d, { date: forDate, vialMg: d.vialMg, waterMl: d.waterMl });
              if (out) NOVA.router.render();
            } }
          });

      li.appendChild(h('div.row', {},
        ui.penChip(d.label, d.colour),
        h('div.grow', {},
          h('a', { href: '#/cycles/' + encodeURIComponent(d.cycleId), text: d.label,
            style: { color: 'inherit', 'text-decoration': 'none', 'font-weight': '600' } }),
          /* A twice-a-day schedule puts two rows on this screen for the same
             compound. Without the slot name they read as duplicates and there is
             no way to tell which one a Log button is about to fill in. */
          h('div.small.muted', {
            text: (d.slotLabel ? d.slotLabel + ' · ' : '') + fmt.mg(d.doseMg) + ' · ' + d.frequencyLabel
          })
        ),
        right
      ));

      /* 36px, not 22px: these two lines hang under the row above and line up with the
         text in it, so the indent is the identifier's width plus the row's 12px gap. The
         identifier grew from a 10px dot to a 24px chip, and an indent left at 22px would
         have tucked the click count back under the chip instead of under the compound
         name it belongs to. */
      const cl = clickLine(d);
      if (cl && !logged) li.appendChild(h('div', { style: { 'margin-top': '6px', 'padding-left': '36px' } }, cl));

      /* When the click figure came from the cycle's PLANNED mix rather than from a vial
         in the user's hand, say which. The fallback itself is right — a planned figure
         beats no figure — but it used to be indistinguishable from a measured one, and
         the two are different numbers. Verified on this build: a cycle planned at 10 mg
         in 2 mL and actually mixed at 10 mg in 3 mL read "30 clicks" while its vial was
         open, then silently read "20 clicks" for the same dose once that vial was
         finished, with nothing on screen to mark the change. The user is still holding
         the 3 mL vial. Twenty clicks out of it is two thirds of the dose.

         Only on unlogged rows, beside the figure it qualifies. A finished vial and a
         cycle that has never had one are different sentences because they need different
         things done about them. */
      if (cl && !logged && d.mixFrom === 'cycle') {
        li.appendChild(h('div.small.warn', {
          style: { 'margin-top': '4px', 'padding-left': '36px' },
          text: d.mixHadVial
            ? 'From the cycle plan: no vial is open, so this is not the mix you last measured. Open the new vial to get its real click count.'
            : 'From the cycle plan. Open a vial to base this on what you actually mixed.'
        }));
      }
      return li;
    }
  }

  /* What to call one dose entry when asking whether to delete it.

     A confirmation reading "Remove this entry?" only restates the button that opened it. It
     cannot catch the mistake it exists to catch, which is pressing Remove on the wrong line
     of a list where the rows look alike, because the wrong line and the right line produce
     identical text.

     Both callers are lists, and they are disambiguated by different things, so this uses
     whichever it is given rather than a fixed format. "Also logged today" is several
     compounds on one date, and it sends a label. A cycle's own History is one compound
     across many dates, and it sends none, so the date carries it. Today's date is left off,
     since "today" is what the screen already says at the top and repeating it in the dialog
     just makes the sentence longer without making it more specific. */
  function describeDose(dose) {
    const parts = [
      dose.label || null,
      dose.status === 'skipped' ? 'skipped' : fmt.mg(dose.doseMg)
    ].filter(Boolean);
    const stamp = dose.date && dose.date !== fmt.today() ? fmt.date(dose.date) : null;
    if (!parts.length) return 'this entry';
    return parts.join(', ') + (stamp ? ' on ' + stamp : '');
  }

  async function removeDose(dose) {
    const ok = await NOVA.confirm({
      title: 'Remove ' + describeDose(dose) + '?',
      // Not "the open vial": the amount goes back to the vial this entry was charged to,
      // which after a vial change is not the one open now. The wording followed the bug.
      body: 'The entry is deleted and any amount it used is credited back to the vial it was recorded against.',
      confirmLabel: 'Remove', danger: true
    });
    if (!ok) return;
    try {
      const out = await api.del('/api/doses/' + encodeURIComponent(dose.id));
      NOVA.toast('Entry removed.', 'ok');
      if (out && out.ledgerNote) NOVA.toast(out.ledgerNote, 'warn', 7000);
      NOVA.router.render();
    } catch (e) { NOVA.toast(e.message, 'err'); }
  }

  /* ----------------------------------------------------------------- cycles */

  async function cyclesView() {
    NOVA.shell.busy();
    const data = await api.get('/api/cycles');

    const head = NOVA.shell.head({
      eyebrow: 'Tracking',
      title: 'Cycles',
      lede: 'Each cycle is one compound at one schedule. Several can run at once; the timeline shows how they overlap.',
      actions: h('a.btn.primary.small', { href: '#/cycles/new', text: 'New cycle' })
    });

    if (!data.cycles.length) {
      NOVA.shell.mount(head, h('div.card', {}, ui.empty('cycles', 'No cycles yet',
        'A cycle records what you are tracking, how much, how often and from when. Everything else in the app is built on it.',
        h('a.btn.primary', { href: '#/cycles/new', text: 'Add a cycle' })
      )), ui.complianceNote());
      return;
    }

    const order = ['active', 'planned', 'paused', 'completed', 'abandoned'];
    const groups = {};
    data.cycles.forEach(function (c) { (groups[c.status] = groups[c.status] || []).push(c); });

    const out = h('div');
    order.forEach(function (status) {
      const rows = groups[status];
      if (!rows || !rows.length) return;
      const titles = { active: 'Active', planned: 'Planned', paused: 'Paused', completed: 'Completed', abandoned: 'Stopped' };
      out.appendChild(h('h2', { text: titles[status], style: { margin: '24px 0 12px' } }));
      rows.forEach(function (c) { out.appendChild(cycleCard(c, data.today)); });
    });

    NOVA.shell.mount(head, out, ui.complianceNote());
    NOVA.announce('Cycles');
  }

  /* One cycle as a row on the index. Deliberately much shorter than it was.

     It used to be a small dashboard: four metric tiles at 28px numerals, an evidence
     pill, a meter and a two-clause projection sentence. That is a good card when a person
     has one or two cycles. Measured on an eight-pen account at 390 x 844 it came to
     4,072px of scrolling, so finding the pen you wanted meant paging through nearly five
     phone screens of cards that all looked the same. The tiles were the bulk of it, and
     they were showing review-level facts (entries logged, adherence against schedule) on
     the screen whose job is "which one is which".

     Nothing was deleted. Every number that came off this card is still on the cycle's own
     screen, one tap away, which is where you go when you have already found the pen. What
     stays here is what tells one row from another and what is actionable without opening
     it: who it is, what schedule, when the next one is due, and how much is left in the
     vial, which is the only one of them with a deadline attached.

     Adherence rides along on the schedule line rather than in a tile of its own, because
     at that size it costs no extra height. The vial percentage is a line below it and
     both are labelled ("adherence", "left"), since two bare percentages stacked on one
     card is exactly the kind of thing that reads fine at one cycle and badly at eight. */
  function cycleCard(c, todayISO) {
    const proj = c.projection;
    const adherence = c.adherence;

    /* No status pill in the active group. The rows are already grouped under a heading
       that says "Active", so a pill on every card repeats the heading eight times and
       spends the width that the compound name needs. On the other groups it stays,
       because a paused cycle scrolled away from its heading is worth marking. */
    const pill = c.status === 'active' ? null : statusPill(c.status);

    const sched = [c.frequencyLabel];
    if (c.nextDose) sched.push('next ' + fmt.relDate(c.nextDose).toLowerCase());
    if (adherence !== null && adherence !== undefined) sched.push(adherence + '% adherence');

    return h('a.card.tight', {
      href: '#/cycles/' + encodeURIComponent(c.id),
      style: { display: 'block', 'text-decoration': 'none', color: 'inherit' }
    },
      h('div.row', {},
        ui.penChip(c.label || (c.product ? c.product.name : c.peptideKey), c.colour),
        h('div.grow', {},
          h('h3', {
            text: c.label || (c.product ? c.product.name : String(c.peptideKey || '').replace('custom:', '')),
            style: { margin: '0', 'font-size': '16px' }
          }),
          h('div.tiny.muted', { text: fmt.mg(c.doseMg) + ' · ' + sched.join(' · ') })
        ),
        pill
      ),
      /* The meter keeps its own line rather than sharing one with the text beside it. A
         bar that has to give up width to a caption stops being comparable between rows,
         and comparing them down a column is the only reason it is on this screen. */
      proj ? h('div', { style: { 'margin-top': '10px' } },
        meter(proj.remainingPct, c.colour),
        /* An exhausted vial says so in words rather than leaving a reader to work it out
           from "0 doses". The server withholds runsOutOn in this state, so there is no
           date to contradict, and the sentence stops at the fact: what is in the vial. It
           does not tell anyone to mix another one. Whether to carry on is their call, and
           a tracker that nudges towards the next vial is selling rather than counting. */
        h('div.tiny.muted', {
          style: { 'margin-top': '5px' },
          text: proj.dosesRemaining > 0
            ? Math.round(proj.remainingPct) + '% of the vial left · ' + fmt.plural(proj.dosesRemaining, 'dose')
              + (c.runsOutOn ? ' · out around ' + fmt.date(c.runsOutOn) : '')
            : (proj.remainingPct > 0
              ? Math.round(proj.remainingPct) + '% of the vial left, which is under one full dose'
              : 'Nothing left in this vial')
        })
      ) : h('div.tiny.muted', { style: { 'margin-top': '8px' }, text: 'No vial open.' })
    );
  }

  /* ---------------------------------------------------------- cycle detail */

  async function cycleDetailView(ctx) {
    NOVA.shell.busy();
    let data;
    try {
      data = await api.get('/api/cycles/' + encodeURIComponent(ctx.params.id));
    } catch (e) {
      if (e.status === 404) return NOVA.shell.renderNotFound(ctx.path);
      throw e;
    }
    const c = data.cycle;
    const title = c.label || (c.product ? c.product.name : String(c.peptideKey || '').replace('custom:', ''));

    const head = NOVA.shell.head({
      eyebrow: 'Cycle',
      title: title,
      back: '#/cycles',
      actions: h('div.btn-row', {},
        h('button.btn.secondary.small', { type: 'button', text: 'Edit', on: { click: function () { editCycle(c); } } }),
        h('button.btn.primary.small', {
          type: 'button', text: 'Log a dose',
          on: { click: async function () {
            const out = await logDose(
              /* slots comes along so a twice-a-day cycle asks which dose this is.
                 Without it the server falls back to the first slot, which files
                 every evening entry as that morning's and overwrites it. */
              { cycleId: c.id, label: title, colour: c.colour, doseMg: c.doseMg, slots: c.slots },
              { vialMg: (c.mix || c).vialMg, waterMl: (c.mix || c).waterMl }
            );
            if (out) NOVA.router.render();
          } }
        })
      )
    });

    const proj = c.projection;

    const summary = h('div.grid.metrics', {},
      ui.metric('Dose', fmt.mg(c.doseMg), c.frequencyLabel),
      ui.metric('Per click', c.calc ? fmt.mg(c.calc.mgPerClick) : 'not set', c.calc && !c.calc.belowPenResolution ? fmt.plural(c.calc.clicks, 'click') + ' per dose' : 'under one click'),
      // Doses, not days. Same denominator as the cycle card above: see the note there.
      ui.metric('Adherence', c.adherence === null ? 'none yet' : c.adherence + '%', 'of scheduled doses so far'),
      ui.metric('Entries', c.dosesLogged, 'doses taken')
    );

    /* The reconstitution panel. Every figure is the server's, including which mix
       to show: `c.mix` is the exact mix `c.calc` and `c.projection` were computed
       on. The client must not choose between the vial and the cycle itself, or the
       volumes on this table can end up describing a different concentration than
       the click count sitting two rows below them. */
    const source = c.mix || c;
    /* A panel headed "This vial" that is in fact showing the cycle's PLANNED numbers is
       the specific failure lib/mix.js exists to prevent, one level up: every figure in
       the table is internally consistent, and the heading is what makes them a claim
       about a bottle the user is holding. When there is no open vial they are a claim
       about a form field. Heading and figures have to agree about which. */
    const fromPlan = source.from === 'cycle';
    const panelTitle = fromPlan ? 'Planned mix' : 'This vial';
    const recon = h('section.card', {},
      h('div.card-head', {}, h('h2', { text: panelTitle }),
        h('a.small', { href: '#/vials', text: 'All vials' })),
      fromPlan ? h('div.notice.warn', { style: { 'margin-bottom': '12px' },
        text: source.hadVial
          ? 'No vial is open, so these are the numbers from the cycle plan rather than from the vial you last mixed. If you have mixed a new one, open it here so the clicks and the run-out date describe what is actually in your hand.'
          : 'These are the numbers from the cycle plan. Nothing has been mixed against this cycle yet, so open a vial once you have.' }) : null,
      ui.scrollBox(panelTitle, h('table.data', {},
        h('tbody', {},
          tr('Vial', fmt.mg(source.vialMg)),
          tr('Bacteriostatic water', Number(source.waterMl) + ' mL'),
          tr('Concentration', c.calc ? fmt.mg(c.calc.concentrationMgPerMl) + ' per mL' : 'not set'),
          tr('One click delivers', c.calc ? fmt.mg(c.calc.mgPerClick) : 'not set'),
          tr('Your dose', c.calc && !c.calc.belowPenResolution ? fmt.plural(c.calc.clicks, 'click') + ' (' + fmt.mg(c.calc.deliveredMg) + ')' : 'Under one click at this concentration'),
          proj ? tr('Remaining', fmt.mg(proj.remainingMg) + ' · ' + fmt.plural(proj.dosesRemaining, 'dose')) : null,
          c.runsOutOn ? tr('Runs out around', fmt.date(c.runsOutOn)) : null
        )
      )),
      c.calc && Math.abs(c.calc.driftPct) >= 5 ? h('div.notice.warn', { style: { 'margin-top': '12px' },
        text: 'Rounding to the nearest whole click delivers ' + fmt.mg(c.calc.deliveredMg) + ' rather than ' + fmt.mg(c.doseMg) + ', a difference of ' + Math.abs(c.calc.driftPct).toFixed(1) + ' per cent. A different water volume would land closer.' }) : null,
      c.calc && c.calc.exceedsSinglePen ? h('div.notice.warn', { style: { 'margin-top': '12px' },
        text: 'That is more than 100 clicks, which is more than a standard U-100 pen holds in one go.' }) : null,
      h('div.btn-row', { style: { 'margin-top': '12px' } },
        h('button.btn.secondary.small', { type: 'button', text: 'Open a new vial', on: { click: function () { newVial(c); } } }),
        h('a.btn.ghost.small', { href: '#/calculator?vialMg=' + encodeURIComponent(source.vialMg) + '&waterMl=' + encodeURIComponent(source.waterMl) + '&doseMg=' + encodeURIComponent(c.doseMg), text: 'Open in calculator' })
      )
    );

    /* History. Newest first, with the site and note as written. */
    const history = h('section.card.flush', {},
      h('div', { style: { padding: '16px 16px 0' } }, h('h2', { text: 'History' })));

    if (!data.doses.length) {
      history.appendChild(h('div', { style: { padding: '0 16px 16px' } },
        ui.empty('timeline', 'Nothing logged yet', 'Entries appear here as you log them, including skipped days.')));
    } else {
      const list = h('ul.list');
      data.doses.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; }).forEach(function (d) {
        list.appendChild(h('li', {},
          h('div.row', {},
            h('div.grow', {},
              h('div', {}, h('strong', { text: fmt.date(d.date) }), d.timeLocal ? h('span.small.muted', { text: ' · ' + d.timeLocal }) : null),
              h('div.small.muted', {
                text: (d.status === 'skipped' ? 'Skipped' : fmt.mg(d.doseMg) + (d.clicks ? ' · ' + fmt.plural(d.clicks, 'click') : ''))
                  + (d.site ? ' · ' + d.site : '')
              })
            ),
            h('button.btn.ghost.small', {
              type: 'button', text: 'Remove',
              // Every row's button says "Remove", so by voice or by control list they are
              // one indistinguishable run of buttons over a destructive action.
              'aria-label': 'Remove ' + describeDose(d),
              on: { click: function () { removeDose(d); } }
            })
          ),
          d.note ? h('p.small', { text: d.note, style: { 'margin-top': '6px' } }) : null
        ));
      });
      history.appendChild(list);
    }

    const notes = c.notes ? h('section.card', {}, h('h2', { text: 'Your notes' }), h('p', { text: c.notes })) : null;

    const evidence = c.product && c.product.evidence ? h('section.card', {},
      h('div.card-head', {}, h('h2', { text: c.product.evidence.label }),
        h('a.small', { href: '#/library/' + encodeURIComponent(c.product.key), text: 'Library entry' })),
      h('p.small', { text: c.product.evidence.note }),
      h('p.small.muted', { text: 'This describes regulatory status. It is not a statement that the compound works, or does not work, for anything.' })
    ) : null;

    const danger = h('section.card', {},
      h('h2', { text: 'Remove this cycle' }),
      h('p.small.muted', { text: 'Deleting a cycle also deletes its ' + fmt.plural(data.doses.length, 'logged entry', 'logged entries') + ' and its ' + fmt.plural(data.vials.length, 'vial') + '. It cannot be undone. If you have stopped rather than made a mistake, set the status to Completed or Stopped instead so the history stays.' }),
      h('div.btn-row', {},
        ui.actionButton('Delete cycle', 'danger', async function () {
          const ok = await NOVA.confirm({
            title: 'Delete ' + title + '?',
            body: 'Everything logged against this cycle goes with it.',
            consequence: fmt.plural(data.doses.length, 'entry', 'entries') + ' and ' + fmt.plural(data.vials.length, 'vial') + ' will be permanently deleted.',
            confirmLabel: 'Delete', danger: true
          });
          if (!ok) return;
          await api.del('/api/cycles/' + encodeURIComponent(c.id));
          NOVA.toast('Cycle deleted.', 'ok');
          NOVA.router.go('/cycles');
        })
      )
    );

    NOVA.shell.mount(head,
      h('div.row.wrap', { style: { 'margin-bottom': '16px' } }, statusPill(c.status),
        ui.pill(c.frequencyLabel), c.nextDose ? ui.pill('Next ' + fmt.relDate(c.nextDose).toLowerCase(), 'info') : null),
      summary, h('div', { style: { height: '16px' } }),
      recon, evidence, notes, history, danger, ui.complianceNote());
    NOVA.announce(title);

    function tr(k, v) {
      if (v === null || v === undefined) return null;
      return h('tr', {}, h('th', { scope: 'row', text: k }), h('td.num', { text: v }));
    }
  }

  // Edit is a modal rather than a page because it is a handful of fields on a
  // record the user is already looking at, and a page swap loses their place.
  function editCycle(c) {
    NOVA.modal('Edit cycle', function (close) {
      const problem = h('div.notice.err', { hidden: true, role: 'alert' });
      const label = ui.field('Label', h('input', { type: 'text', maxlength: '80', value: c.label || '' }), 'What you call it in your own log.');

      const statusSel = h('select');
      [['active', 'Active'], ['planned', 'Planned'], ['paused', 'Paused'], ['completed', 'Completed'], ['abandoned', 'Stopped']]
        .forEach(function (s) { statusSel.appendChild(h('option', { value: s[0], text: s[1], selected: c.status === s[0] })); });
      const status = ui.field('Status', statusSel, 'Paused stops it appearing on Today without deleting anything.');

      const dose = ui.field('Dose', h('input', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', value: c.doseMg }), 'Milligrams per administration.');

      const freqSel = h('select');
      const freqs = (NOVA.session.catalogue && NOVA.session.catalogue.frequencies) || {};
      Object.keys(freqs).forEach(function (k) {
        freqSel.appendChild(h('option', { value: k, text: freqs[k].label, selected: c.frequency === k }));
      });
      if (!Object.keys(freqs).length) freqSel.appendChild(h('option', { value: c.frequency, text: c.frequencyLabel, selected: true }));
      const freq = ui.field('Schedule', freqSel);

      const start = ui.field('Start date', h('input', { type: 'date', value: c.startDate }));
      const end = ui.field('End date', h('input', { type: 'date', value: c.endDate || '' }), 'Optional. Leave blank for open-ended.');

      const colourWrap = h('div.chip-row');
      let colour = c.colour || 'green';
      fmt.COLOURS.forEach(function (name) {
        const b = h('button.btn.small.secondary', {
          type: 'button', 'aria-pressed': colour === name ? 'true' : 'false', 'aria-label': 'Colour ' + name
        }, dot(name), h('span', { text: name }));
        b.addEventListener('click', function () {
          colour = name;
          Array.prototype.forEach.call(colourWrap.children, function (el) { el.setAttribute('aria-pressed', 'false'); });
          b.setAttribute('aria-pressed', 'true');
        });
        colourWrap.appendChild(b);
      });

      const notes = ui.field('Notes', h('textarea', { maxlength: '4000', rows: '4', text: c.notes || '' }));

      return NOVA.frag(problem, label.wrap, status.wrap, dose.wrap, freq.wrap,
        h('div.field-row', {}, start.wrap, end.wrap),
        h('div.field', {}, h('span.field-label', { text: 'Colour' }), colourWrap,
          /* The old hint here read "The six are distinguishable in greyscale." There are
             seven now, and the claim was not true in the way that matters. Simulating
             dichromacy over this palette collapses pairs that look obviously different to
             most people: green and rose land 19 units apart under deuteranopia, which is
             roughly one man in twelve. Rather than restate the claim with a bigger number,
             it now points at the channel that does hold up, which is the letters. */
          h('div.hint', { text: 'Tints this cycle on the calendar and the timeline. The badge beside the name carries the first two letters of the compound, which is the part that still works if two colours look the same to you.' })),
        notes.wrap,
        h('div.btn-row', { style: { 'justify-content': 'flex-end' } },
          h('button.btn.secondary', { type: 'button', text: 'Cancel', on: { click: close } }),
          ui.actionButton('Save', 'primary', async function () {
            problem.hidden = true;
            const body = {
              label: label.input.value.trim() || null,
              status: statusSel.value,
              doseMg: Number(dose.input.value),
              frequency: freqSel.value,
              startDate: start.input.value,
              endDate: end.input.value || null,
              colour: colour,
              notes: notes.input.value.trim() || null
            };
            try {
              await api.patch('/api/cycles/' + encodeURIComponent(c.id), body);
              close();
              NOVA.toast('Saved.', 'ok');
              NOVA.router.render();
            } catch (err) {
              problem.textContent = err.message;
              problem.hidden = false;
            }
          })
        )
      );
    });
  }

  function newVial(c) {
    NOVA.modal('Open a new vial', function (close) {
      const problem = h('div.notice.err', { hidden: true, role: 'alert' });
      // Both fields prefill from the same mix. Taking the size from the cycle and the
      // water from the last vial would offer a starting pair that was never actually
      // mixed, and the preview underneath would price a concentration nobody has used.
      const prefill = c.mix || c;
      const vialMg = ui.field('Vial size', h('input', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', value: prefill.vialMg }), 'Milligrams of peptide in the vial.');
      const waterMl = ui.field('Bacteriostatic water', h('input', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', value: prefill.waterMl }), 'Millilitres added. Changing this changes what one click delivers.');
      const openedOn = ui.field('Opened', h('input', { type: 'date', value: fmt.today() }));
      const preview = h('div.notice.info', { hidden: true });

      let timer = null;
      function refresh() {
        clearTimeout(timer);
        timer = setTimeout(async function () {
          const a = Number(vialMg.input.value), b = Number(waterMl.input.value);
          if (!(a > 0 && b > 0)) { preview.hidden = true; return; }
          try {
            const out = await api.post('/api/calc/reconstitution', { vialMg: a, waterMl: b, doseMg: c.doseMg });
            const r = out.result;
            preview.textContent = 'At this mix one click delivers ' + fmt.mg(r.mgPerClick) + ', so your ' + fmt.mg(c.doseMg) + ' dose is '
              + (r.belowPenResolution ? 'less than one click.' : fmt.plural(r.clicks, 'click') + '.');
            preview.hidden = false;
          } catch (e) { preview.hidden = true; }
        }, 250);
      }
      vialMg.input.addEventListener('input', refresh);
      waterMl.input.addEventListener('input', refresh);
      refresh();

      return NOVA.frag(problem,
        h('p.small.muted', { text: 'Opening a new vial closes the current one, so the run-out projection has a single vial to work from.' }),
        vialMg.wrap, waterMl.wrap, openedOn.wrap, preview,
        h('div.btn-row', { style: { 'justify-content': 'flex-end', 'margin-top': '16px' } },
          h('button.btn.secondary', { type: 'button', text: 'Cancel', on: { click: close } }),
          ui.actionButton('Open vial', 'primary', async function () {
            problem.hidden = true;
            try {
              await api.post('/api/vials', {
                cycleId: c.id, vialMg: Number(vialMg.input.value),
                waterMl: Number(waterMl.input.value), openedOn: openedOn.input.value
              });
              close();
              NOVA.toast('New vial opened.', 'ok');
              NOVA.router.render();
            } catch (err) { problem.textContent = err.message; problem.hidden = false; }
          })
        )
      );
    });
  }

  /* -------------------------------------------------------------- new cycle */

  async function newCycleView(ctx) {
    NOVA.shell.busy();
    const cat = await NOVA.session.getCatalogue();

    const head = NOVA.shell.head({
      eyebrow: 'Tracking',
      title: 'New cycle',
      back: '#/cycles',
      lede: 'What you are tracking, how it is mixed, how much and how often. Everything here is yours to set; nothing is recommended to you.'
    });

    const problem = h('div.notice.err', { hidden: true, role: 'alert' });

    /* Product picker. A searchable select rather than a grid of cards, because
       there are 44 products and the person filling this in usually already
       knows which one. "Something else" is a first-class option: people track
       compounds this shop does not sell, and forcing them into the nearest
       wrong entry would corrupt their own record. */
    const sel = h('select', { id: 'peptide' });
    sel.appendChild(h('option', { value: '', text: 'Choose a compound' }));
    const byCat = {};
    cat.products.forEach(function (p) { (byCat[p.category] = byCat[p.category] || []).push(p); });
    (cat.categories || Object.keys(byCat)).forEach(function (category) {
      const list = byCat[category];
      if (!list) return;
      const g = h('optgroup', { label: category });
      list.forEach(function (p) { g.appendChild(h('option', { value: p.key, text: p.name })); });
      sel.appendChild(g);
    });
    sel.appendChild(h('optgroup', { label: 'Not in the library' }, h('option', { value: '__custom', text: 'Something else' })));

    const product = ui.field('Compound', sel, 'Prefilled from the query if you arrived from the library.');

    const customName = ui.field('What is it called?', h('input', { type: 'text', maxlength: '70' }),
      'Stored as a custom entry, so it is obvious in an export that it was not matched to the verified library.');
    customName.wrap.hidden = true;

    const evidenceNote = h('div.notice.info', { hidden: true });
    const sourceNote = h('p.small.muted', { hidden: true });

    const vialMg = ui.field('Vial size', h('input', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', required: true }), 'Milligrams in the vial, as supplied.');
    const waterMl = ui.field('Bacteriostatic water', h('input', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', required: true }), 'Millilitres you added. This is what sets the concentration.');
    const doseMg = ui.field('Dose', h('input', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', required: true }), 'Milligrams per administration.');

    const freqSel = h('select');
    Object.keys(cat.frequencies || {}).forEach(function (k) {
      freqSel.appendChild(h('option', { value: k, text: cat.frequencies[k].label, selected: k === 'weekly' }));
    });
    const freq = ui.field('Schedule', freqSel);

    const startDate = ui.field('Start date', h('input', { type: 'date', value: fmt.today() }));
    const endDate = ui.field('End date', h('input', { type: 'date' }), 'Optional.');
    const label = ui.field('Label', h('input', { type: 'text', maxlength: '80' }), 'Optional. Defaults to the compound name.');

    /* Nothing is pre-selected, and `colour` starts null rather than 'green'.

       It used to start at 'green' with the first swatch shown as pressed, so a user who
       never touched this field sent green, and the server, which also defaulted to green,
       agreed. Every cycle in an account therefore came out the same colour. Measured on
       an eight-pen account: eight greens, on a build whose calendar legend reads "the
       colour is whichever cycle it belongs to, so your marks will not all be green".

       Now the server picks the least-used colour when the field is absent, and this form
       says so instead of pretending a choice was made. That also brings it in line with
       rule 2 at the top of this file: nothing is pre-selected that the user did not
       choose. Picking a swatch still overrides it, and the choice sticks. */
    const colourWrap = h('div.chip-row');
    let colour = null;
    fmt.COLOURS.forEach(function (name) {
      const b = h('button.btn.small.secondary', { type: 'button', 'aria-pressed': 'false', 'aria-label': 'Colour ' + name },
        dot(name), h('span', { text: name }));
      b.addEventListener('click', function () {
        colour = name;
        Array.prototype.forEach.call(colourWrap.children, function (el) { el.setAttribute('aria-pressed', 'false'); });
        b.setAttribute('aria-pressed', 'true');
      });
      colourWrap.appendChild(b);
    });

    const preview = h('div.card', { style: { background: 'var(--surface)' } },
      h('h3', { text: 'What the pen will read' }),
      h('p.small.muted', { text: 'Fill in the vial, water and dose and this fills itself in. The arithmetic is done on the server by the same engine the calculator uses.' })
    );

    /* Live preview, debounced, server-computed. */
    let timer = null;
    function refreshPreview() {
      clearTimeout(timer);
      timer = setTimeout(async function () {
        const a = Number(vialMg.input.value), b = Number(waterMl.input.value), d = Number(doseMg.input.value);
        NOVA.clear(preview).appendChild(h('h3', { text: 'What the pen will read' }));
        if (!(a > 0 && b > 0 && d > 0)) {
          preview.appendChild(h('p.small.muted', { text: 'Fill in the vial, water and dose and this fills itself in. The arithmetic is done on the server by the same engine the calculator uses.' }));
          return;
        }
        try {
          const out = await api.post('/api/calc/reconstitution', { vialMg: a, waterMl: b, doseMg: d });
          const r = out.result;
          preview.appendChild(h('div.grid.metrics', {},
            ui.metric('Per click', fmt.mg(r.mgPerClick)),
            ui.metric('Your dose', r.belowPenResolution ? 'under 1' : String(r.clicks), r.belowPenResolution ? 'click' : (r.clicks === 1 ? 'click' : 'clicks')),
            ui.metric('Concentration', fmt.mg(r.concentrationMgPerMl), 'per mL'),
            /* Divided out of what the SERVER said the pen delivers, not out of the two
               numbers still sitting in the form.

               It used to be Math.floor(a / d): the vial as typed over the dose as typed.
               That is the dose the user asked for, and the pen gives the dose it can
               round to. At 10 mg in 2 mL a 0.07 mg dose is one click, which is 0.05 mg,
               so the vial holds 200 of them and the tile said 142. Worse at the bottom
               of the range, where clicks round to zero: the rest of this card says the
               pen cannot deliver the dose at all and the tile cheerfully counted 500 of
               them.

               The header on this file says the arithmetic is done on the server by the
               same engine the calculator uses, and the card underneath repeats it to the
               user. This tile was the one place that was not true. */
            ui.metric('Doses in vial',
              r.belowPenResolution ? 'none'
                /* Counted in clicks, which are whole numbers, rather than by dividing the
                   vial by deliveredMg. deliveredMg is a float and comes back as things
                   like 0.30000000000000004, which floors a whole dose off the answer
                   whenever the true result lands on an integer. A U-100 barrel is
                   100 clicks to the mL, so the mix holds waterMl * 100 of them. */
                : String(Math.floor(Math.round(r.waterMl * 100) / r.clicks)),
              r.belowPenResolution ? 'pen cannot deliver this dose'
                : 'at ' + fmt.plural(r.clicks, 'click') + ' each')
          ));
          (r.warnings || []).forEach(function (w) {
            preview.appendChild(h('div.notice.warn', { text: w, style: { 'margin-top': '12px', 'margin-bottom': '0' } }));
          });
        } catch (e) {
          preview.appendChild(h('p.small.muted', { text: 'Could not work that out: ' + e.message }));
        }
      }, 250);
    }
    [vialMg, waterMl, doseMg].forEach(function (f) { f.input.addEventListener('input', refreshPreview); });

    function applyProduct(key) {
      const p = cat.products.filter(function (x) { return x.key === key; })[0];
      customName.wrap.hidden = key !== '__custom';
      if (!p) {
        evidenceNote.hidden = true;
        sourceNote.hidden = true;
        return;
      }
      if (p.evidence) {
        NOVA.clear(evidenceNote);
        evidenceNote.appendChild(h('strong', { text: p.evidence.label + '. ' }));
        evidenceNote.appendChild(document.createTextNode(p.evidence.note));
        evidenceNote.hidden = false;
      }
      /* Prefill only from a published panel, and say where it came from. If a
         product has no pen panel the fields stay blank: a blank is honest, an
         invented starting dose is not.

         And if the panel's own vial size is DISPUTED, blank is the only honest answer
         available, so nothing is prefilled at all. This is the one place in the app where
         a published contradiction stops being a documentation problem and becomes a
         number in a syringe: BPC-157 and CJC-1295 are both sold in 10 mg and both have a
         pen panel built on 5 mg, so a member who accepted the prefill was told 8 clicks
         delivered 0.2 mg when their vial made it 0.4 mg. Exactly double, on the compound
         they are holding, with no way to tell from the powder which figure they got.

         The conflict was already known, already triaged as high severity, and already on
         an admin dashboard. It just was not on the screen where it could be acted on.
         Filling in a number we know is contested and captioning it "change anything that
         does not match" puts the burden on the person with the least information. So the
         fields stay empty, the panel figures are quoted as what they are (two published
         claims that disagree) and the user reads their own vial. */
      const disputed = p.pen && p.pen.disputed;
      if (disputed) {
        if (p.pen.frequency) freqSel.value = p.pen.frequency;
        NOVA.clear(sourceNote);
        sourceNote.appendChild(h('strong', { text: 'Nothing has been prefilled for this product. ' }));
        sourceNote.appendChild(document.createTextNode(
          p.pen.disputeReason + ' Because the published figures disagree, filling one of them in ' +
          'for you would be a guess about which vial you are holding. Read the vial size and ' +
          'the water volume off what you actually have in front of you and enter those.'));
        sourceNote.hidden = false;
      } else if (p.pen) {
        if (!vialMg.input.value) vialMg.input.value = p.pen.vialMg;
        if (!waterMl.input.value) waterMl.input.value = p.pen.waterMl;
        if (!doseMg.input.value && p.pen.startDoseMg) doseMg.input.value = p.pen.startDoseMg;
        if (p.pen.frequency) freqSel.value = p.pen.frequency;
        sourceNote.textContent = 'These figures are prefilled from the published NovaPeptides reconstitution panel for this product (' + p.pen.source + '). They are a starting point that someone else wrote down, not a recommendation for you. Change anything that does not match what you actually have.';
        sourceNote.hidden = false;
      } else {
        sourceNote.textContent = 'There is no published reconstitution panel for this product, so nothing has been prefilled. Enter what is actually on your vial.';
        sourceNote.hidden = false;
      }
      refreshPreview();
    }

    sel.addEventListener('change', function () { applyProduct(sel.value); });
    if (ctx.query.peptide) { sel.value = ctx.query.peptide; applyProduct(sel.value); }

    const form = h('form', { novalidate: true },
      problem,
      product.wrap, customName.wrap, evidenceNote, sourceNote,
      h('hr.divider'),
      h('div.field-row', {}, vialMg.wrap, waterMl.wrap),
      doseMg.wrap,
      preview,
      h('hr.divider'),
      freq.wrap,
      h('div.field-row', {}, startDate.wrap, endDate.wrap),
      label.wrap,
      h('div.field', {}, h('span.field-label', { text: 'Colour' }), colourWrap,
        h('div.hint', { text: 'Optional. Leave it and you get whichever colour you are using least, so no two cycles look alike. It tints this cycle on the calendar and the timeline. The badge beside the name carries the first two letters of the compound, which is the part that still works if two colours look the same to you.' })),
      h('div.btn-row', { style: { 'margin-top': '8px' } },
        h('button.btn.primary', { type: 'submit', text: 'Start tracking' }),
        h('a.btn.ghost', { href: '#/cycles', text: 'Cancel' })
      )
    );

    let busy = false;
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (busy) return;
      problem.hidden = true;
      [product, customName, vialMg, waterMl, doseMg, startDate].forEach(function (f) { f.setError(null); });

      let key = sel.value;
      if (!key) { product.setError('Choose a compound, or "Something else" if it is not listed.'); sel.focus(); return; }
      if (key === '__custom') {
        const name = customName.input.value.trim();
        if (!name) { customName.setError('Give it a name so you can tell it apart later.'); customName.input.focus(); return; }
        key = 'custom:' + name;
      }

      const body = {
        peptideKey: key,
        vialMg: Number(vialMg.input.value),
        waterMl: Number(waterMl.input.value),
        doseMg: Number(doseMg.input.value),
        frequency: freqSel.value,
        startDate: startDate.input.value
      };
      /* Omitted, not sent as null. The field is validated with `'colour' in body`, so a
         null would be a stated choice of nothing and get rejected, where leaving the key
         off is the request that asks the server to choose. */
      if (colour) body.colour = colour;
      if (endDate.input.value) body.endDate = endDate.input.value;
      if (label.input.value.trim()) body.label = label.input.value.trim();

      const missing = ['vialMg', 'waterMl', 'doseMg'].filter(function (k) { return !(body[k] > 0); });
      if (missing.length) {
        const f = { vialMg: vialMg, waterMl: waterMl, doseMg: doseMg }[missing[0]];
        f.setError('Enter a number greater than zero.');
        f.input.focus();
        return;
      }

      const submit = form.querySelector('button[type="submit"]');
      busy = true; ui.setBusy(submit, true, 'Saving');
      try {
        const out = await api.post('/api/cycles', body);
        NOVA.toast('Cycle started. A vial has been opened for it.', 'ok');
        NOVA.router.go('/cycles/' + out.cycle.id);
      } catch (err) {
        problem.textContent = err.message;
        problem.hidden = false;
        const fields = { vialMg: vialMg, waterMl: waterMl, doseMg: doseMg, startDate: startDate, endDate: endDate, peptideKey: product };
        if (err.field && fields[err.field]) fields[err.field].setError(err.message);
      } finally {
        busy = false; ui.setBusy(submit, false, 'Start tracking');
      }
    });

    NOVA.shell.mount(head, form, ui.complianceNote('The library records what a compound is and how it is regulated, never what it will do for you or how much to take.'));
    NOVA.announce('New cycle');
  }

  /* --------------------------------------------------------------- calendar */

  async function calendarView(ctx) {
    NOVA.shell.busy();

    // Month is a URL parameter so a particular month is linkable and the back
    // button steps through the months you looked at.
    const monthParam = /^\d{4}-\d{2}$/.test(ctx.query.m || '') ? ctx.query.m : fmt.today().slice(0, 7);
    const first = monthParam + '-01';
    const firstDate = fmt.parseDate(first);
    const daysInMonth = new Date(firstDate.getFullYear(), firstDate.getMonth() + 1, 0).getDate();
    const last = monthParam + '-' + (daysInMonth < 10 ? '0' : '') + daysInMonth;

    const startWeekOn = (NOVA.session.profile && NOVA.session.profile.startWeekOn) || 'monday';
    const offset = startWeekOn === 'sunday' ? firstDate.getDay() : (firstDate.getDay() === 0 ? 6 : firstDate.getDay() - 1);

    const data = await api.get('/api/calendar' + api.qs({ from: fmt.addDays(first, -offset), to: last }));
    const byDate = {};
    data.days.forEach(function (d) { byDate[d.date] = d; });

    function shiftMonth(n) {
      const d = new Date(firstDate.getFullYear(), firstDate.getMonth() + n, 1);
      const p = function (x) { return (x < 10 ? '0' : '') + x; };
      return d.getFullYear() + '-' + p(d.getMonth() + 1);
    }

    const head = NOVA.shell.head({
      eyebrow: 'Tracking',
      title: fmt.date(first, 'month'),
      actions: h('div.btn-row', {},
        h('a.btn.secondary.small', { href: '#/calendar?m=' + shiftMonth(-1), text: '‹ Previous', 'aria-label': 'Previous month' }),
        h('a.btn.secondary.small', { href: '#/calendar?m=' + fmt.today().slice(0, 7), text: 'This month' }),
        h('a.btn.secondary.small', { href: '#/calendar?m=' + shiftMonth(1), text: 'Next ›', 'aria-label': 'Next month' })
      )
    });

    const dayNames = startWeekOn === 'sunday' ? fmt.DAYS : fmt.DAYS.slice(1).concat(fmt.DAYS[0]);
    /* The day names are a row of the grid, not a caption above it. As a sibling div of
       seven bare spans they were invisible to the grid: nothing inside carried
       role="columnheader", so arrowing onto a cell announced no column. They keep their
       three-letter form on screen and carry the full day name as their accessible name,
       which is what the `title` was already trying to do for mouse users only. */
    const headRow = h('div.cal-head', { role: 'row' }, dayNames.map(function (d) {
      return h('span', { role: 'columnheader', 'aria-label': d, text: d.slice(0, 3) });
    }));

    const grid = h('div.cal-grid', { role: 'grid', 'aria-label': 'Month of ' + fmt.date(first, 'month') });
    grid.appendChild(headRow);
    const detail = h('div.card', { hidden: true });
    let selected = null;

    /* A grid owns rows, and rows own cells. This used to put 31 gridcells straight
       inside the grid with nothing in between, which is not a structure ARIA
       defines: the cells are not owned by anything the grid recognises, and screen
       readers report the month as an empty grid.

       The second half of the promise is the keyboard. role="grid" tells assistive
       technology that arrow keys move between cells and that the whole thing is one
       tab stop. Neither was true here. Every day was its own tab stop, so passing
       the calendar to reach the panel underneath took thirty-one presses of Tab,
       and the arrow keys did nothing at all. Both are implemented below. */
    const cells = [];        // by position in the month layout; null where a day is blank
    let currentRow = null;
    let placed = 0;          // counted here rather than read back off the DOM
    function place(el) {
      if (placed % 7 === 0) {
        currentRow = h('div.cal-row', { role: 'row' });
        grid.appendChild(currentRow);
      }
      currentRow.appendChild(el);
      placed++;
    }

    // Empty cells rather than hidden ones: a row of a grid has to have its full
    // count of cells, and aria-hidden would leave the first week reporting five.
    for (let i = 0; i < offset; i++) {
      place(h('div.cal-day.out', { role: 'gridcell' }));
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = monthParam + '-' + (day < 10 ? '0' : '') + day;
      const info = byDate[iso] || { date: iso, scheduled: [], logged: [] };
      const isToday = iso === fmt.today();

      const marks = h('div.marks', { 'aria-hidden': 'true' });
      // Keyed on the dose, not the cycle. On a twice-a-day cycle a morning entry must not
      // fill in the evening's mark as well, or the day looks complete when half of it is.
      const loggedCycles = {};
      info.logged.forEach(function (l) { loggedCycles[l.cycleId + '|' + (l.slot || 'main')] = l; });
      info.scheduled.forEach(function (s) {
        const done = loggedCycles[s.cycleId + '|' + (s.slot || 'main')];
        // A hollow ring is scheduled-but-not-logged, a filled dot is logged. The
        // ring is drawn with currentColor, so the cycle colour has to be set as
        // the text colour rather than the background.
        marks.appendChild(h('i', {
          class: fmt.colourClass(s.colour) + (done ? '' : ' hollow'),
          style: done ? null : { color: 'var(--' + fmt.colourClass(s.colour) + ')' }
        }));
      });
      /* Anything logged that was not scheduled still deserves a mark.

         This used to be a fixed `c-slate` dot, and the legend underneath duly announced
         that a slate dot means "logged off-schedule". But slate is one of the six
         colours a user can pick for a cycle (core.js:661, and the API validates the same
         six in cycles.js:64). So anyone whose cycle is slate saw slate filled dots for
         every perfectly on-schedule dose, with a legend telling them those doses were
         off-schedule. On this grid the hue has only ever meant "which cycle" and the
         fill has meant "logged"; the legend was the only thing claiming otherwise.

         So the mark keeps the cycle's own colour, which also says something the slate
         dot could not (which cycle the stray dose belongs to), and carries its
         off-schedule-ness in its shape instead: a square, which does not collide with
         anything the palette can produce. */
      info.logged.forEach(function (l) {
        if (info.scheduled.some(function (s) { return s.cycleId === l.cycleId; })) return;
        /* The colour arrives on the entry now, resolved server-side against the cycle
           itself. It used to be looked up in a map the client assembled from scheduled
           entries, which meant a cycle with no scheduled day anywhere in the window had
           no colour to find and drew neutral: precisely the as-needed and backdated
           entries that land here. Those carry their own colour now. Null means the cycle
           was deleted, which is the one case that genuinely has no colour to show. */
        marks.appendChild(h('i', { class: (l.colour ? fmt.colourClass(l.colour) : 'c-unassigned') + ' loose' }));
      });

      const parts = [];
      if (info.scheduled.length) parts.push(fmt.plural(info.scheduled.length, 'dose') + ' scheduled');
      if (info.logged.length) parts.push(fmt.plural(info.logged.length, 'entry', 'entries') + ' logged');

      const position = offset + day - 1;
      const cell = h('button.cal-day' + (isToday ? '.today' : ''), {
        type: 'button', role: 'gridcell', tabindex: '-1', 'aria-selected': 'false',
        'aria-label': fmt.date(iso, 'long') + (parts.length ? ', ' + parts.join(', ') : ', nothing scheduled')
      },
        h('span', { text: String(day) }),
        marks
      );
      cell.addEventListener('click', function () {
        if (selected) { selected.classList.remove('sel'); selected.setAttribute('aria-selected', 'false'); }
        selected = cell;
        cell.classList.add('sel');
        cell.setAttribute('aria-selected', 'true');
        // Clicking is also a way of moving the cursor. If the roving tab stop stayed
        // where it was, the next Tab into the calendar would land somewhere other
        // than the day the user is plainly looking at.
        setTabStop(position);
        showDay(info);
      });
      place(cell);
      cells.push(cell);
    }
    // Fill the last week out to seven so the final row is not short.
    while (placed % 7 !== 0) {
      place(h('div.cal-day.out', { role: 'gridcell' }));
      cells.push(null);
    }

    /* Roving tabindex: exactly one day is in the tab order at a time, and the arrow
       keys move it. Opening on today rather than on the 1st, because today is the
       day someone came here to look at. */
    let tabStop = offset;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] && cells[i].classList.contains('today')) { tabStop = i; break; }
    }
    if (cells[tabStop]) cells[tabStop].setAttribute('tabindex', '0');

    function setTabStop(to) {
      if (to === tabStop || !cells[to]) return;
      if (cells[tabStop]) cells[tabStop].setAttribute('tabindex', '-1');
      tabStop = to;
      cells[to].setAttribute('tabindex', '0');
    }

    const STEP = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    grid.addEventListener('keydown', function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      let to = null;
      if (STEP[e.key] !== undefined) {
        to = tabStop + STEP[e.key];
      } else if (e.key === 'Home' || e.key === 'End') {
        // Start of the week and end of the week, stepping over the blanks that pad
        // the first and last rows rather than parking the cursor on one of them.
        const rowStart = tabStop - (tabStop % 7);
        to = e.key === 'Home' ? rowStart : rowStart + 6;
        while (to >= rowStart && to <= rowStart + 6 && !cells[to]) to += (e.key === 'Home' ? 1 : -1);
      } else {
        return;
      }
      // Off the end of the month, or onto a padding cell: stay put. Moving into the
      // next month would mean re-rendering the screen under the user's cursor.
      if (to < 0 || to >= cells.length || !cells[to]) { e.preventDefault(); return; }
      e.preventDefault();
      setTabStop(to);
      cells[to].focus();
    });

    function showDay(info) {
      NOVA.clear(detail);
      detail.hidden = false;
      detail.appendChild(h('div.card-head', {}, h('h2', { text: fmt.date(info.date, 'long') })));

      if (!info.scheduled.length && !info.logged.length) {
        detail.appendChild(h('p.small.muted', { text: 'Nothing scheduled and nothing logged on this day.' }));
      }

      const logged = {};
      info.logged.forEach(function (l) { logged[l.cycleId + '|' + (l.slot || 'main')] = l; });

      if (info.scheduled.length) {
        const list = h('ul.list');
        // Computed once for the whole day rather than twice per row.
        const isFuture = fmt.daysBetween(fmt.today(), info.date) > 0;
        info.scheduled.forEach(function (s) {
          const done = logged[s.cycleId + '|' + (s.slot || 'main')];
          list.appendChild(h('li', {}, h('div.row', {},
            ui.penChip(s.label, s.colour),
            h('div.grow', {},
              h('a', { href: '#/cycles/' + encodeURIComponent(s.cycleId), text: s.label, style: { color: 'inherit' } }),
              s.slotLabel ? h('span.small.muted', { text: ' · ' + s.slotLabel }) : null
            ),
            done
              ? ui.pill(done.status === 'skipped' ? 'Skipped' : 'Logged', done.status === 'skipped' ? 'warn' : 'ok')
              /* aria-disabled rather than disabled, and here that is not a style
                 preference. This panel is built by showDay(), which the calendar cell
                 calls on click, and a calendar cell is activated by Enter or Space with
                 focus sitting on it. So arrowing to a future date and pressing Enter used
                 to insert a `disabled` button into the panel the user had just summoned:
                 out of the tab order, out of the accessibility tree, and therefore unable
                 to say why it could not be used. "Not yet" was on the screen and nowhere
                 else. aria-disabled keeps the control reachable and announced; the guard
                 in the handler is what actually refuses the write. */
              : h('button.btn.secondary.small', {
                  type: 'button', text: isFuture ? 'Not yet' : 'Log',
                  'aria-disabled': isFuture ? 'true' : null,
                  title: isFuture ? 'This day has not arrived yet. A dose can be logged on or after its own date.' : null,
                  on: { click: async function () {
                    if (isFuture) return;
                    /* The slot travels with the row rather than being asked for: this
                       button already names which of the day's doses it belongs to. */
                    const out = await logDose(
                      { cycleId: s.cycleId, label: s.label, colour: s.colour, slot: s.slot || 'main' },
                      { date: info.date }
                    );
                    if (out) NOVA.router.render();
                  } }
                })
          )));
        });
        detail.appendChild(list);
      }

      const unscheduled = info.logged.filter(function (l) {
        return !info.scheduled.some(function (s) { return s.cycleId === l.cycleId; });
      });
      if (unscheduled.length) {
        detail.appendChild(h('h3', { text: 'Logged outside the schedule', style: { 'margin-top': '12px' } }));
        /* These rows are built like the scheduled ones above, chip and name first, because
           they are the same kind of fact and a reader should not have to work out why one
           list names its pens and the one underneath it does not. They used to print the
           amount alone, which is readable at one pen and unattributable at eight: "2.5 mg"
           on a day with five entries names nothing. The amount moves to the end of the
           line, where it qualifies a pen the reader has already identified.

           A dose whose cycle has been deleted has no name to print. It keeps its amount
           and says the cycle is gone, rather than borrowing a neighbour's name or quietly
           disappearing from a day it really happened on. */
        const list = h('ul.list');
        unscheduled.forEach(function (l) {
          const detailText = (l.status === 'skipped' ? 'Skipped' : fmt.mg(l.doseMg)) + (l.site ? ' · ' + l.site : '');
          list.appendChild(h('li', {}, h('div.row', {},
            l.label ? ui.penChip(l.label, l.colour) : null,
            h('div.grow', {},
              l.label
                ? h('a', { href: '#/cycles/' + encodeURIComponent(l.cycleId), text: l.label, style: { color: 'inherit' } })
                : h('span', { text: 'Deleted cycle' }),
              h('span.small.muted', { text: ' · ' + detailText })
            )
          )));
        });
        detail.appendChild(list);
      }
      NOVA.announce(fmt.date(info.date, 'long') + ' selected');
    }

    /* The legend has to teach the encoding the grid actually uses, which is two
       independent channels: the shape says what happened to the dose, the colour says
       which cycle it belongs to. Showing three green-and-slate swatches taught colour as
       the status channel, which is not what the grid does and is not something a user
       could reconcile once their own cycle was teal. Saying so in a line of text costs
       one sentence and is the only part of this that a colour-blind user can rely on. */
    const swatch = function (extra, css) {
      const style = { display: 'inline-block', 'margin-right': '6px', 'vertical-align': '-1px' };
      for (const k of Object.keys(css || {})) style[k] = css[k];
      return h('i', { class: 'dot-colour ' + extra, style: style });
    };
    const legend = h('div.card.tight', {},
      h('div.row.wrap', { style: { gap: '16px' } },
        h('span.small.muted', {}, swatch('c-green'), 'Logged'),
        h('span.small.muted', {}, swatch('c-green hollow',
          { background: 'transparent', 'box-shadow': 'inset 0 0 0 1.5px var(--c-green)' }), 'Scheduled, not logged'),
        h('span.small.muted', {}, swatch('c-green loose'), 'Logged off-schedule')
      ),
      h('p.small.muted', { style: { 'margin-top': '10px', 'margin-bottom': '0' },
        text: 'The shape is what happened to the dose. The colour is whichever cycle it belongs to, so your marks will not all be green.' })
    );

    NOVA.shell.mount(head,
      h('div.card', {}, grid),
      legend,
      detail,
      ui.complianceNote());
    NOVA.announce('Calendar, ' + fmt.date(first, 'month'));
  }

  /* ------------------------------------------------------------------ vials */

  async function vialsView() {
    NOVA.shell.busy();
    const data = await api.get('/api/vials');

    const head = NOVA.shell.head({
      eyebrow: 'Tracking',
      title: 'Vials',
      lede: 'What is mixed, what is left, and roughly when it runs out at your current schedule. Amounts come down as you log doses, so this tracks what you actually did rather than what you planned.'
    });

    if (!data.vials.length) {
      NOVA.shell.mount(head, h('div.card', {}, ui.empty('vial', 'No vials yet',
        'A vial is opened automatically when you start a cycle.',
        h('a.btn.primary', { href: '#/cycles/new', text: 'Start a cycle' }))), ui.complianceNote());
      return;
    }

    const open = data.vials.filter(function (v) { return v.status === 'open'; });
    const closed = data.vials.filter(function (v) { return v.status !== 'open'; });

    const out = h('div');
    if (open.length) {
      out.appendChild(h('h2', { text: 'Open', style: { margin: '0 0 12px' } }));
      open.forEach(function (v) { out.appendChild(vialCard(v)); });
    }
    if (closed.length) {
      out.appendChild(h('h2', { text: 'Finished', style: { margin: '24px 0 12px' } }));
      closed.forEach(function (v) { out.appendChild(vialCard(v)); });
    }

    NOVA.shell.mount(head, out, ui.complianceNote());
    NOVA.announce('Vials');
  }

  function vialCard(v) {
    const p = v.projection;
    const low = p && p.remainingPct <= 20;

    return h('div.card', {},
      h('div.row.wrap', {},
        h('div.grow', {},
          h('h3', { text: v.cycleLabel || 'Vial' }),
          h('div.small.muted', { text: fmt.mg(v.vialMg) + ' in ' + v.waterMl + ' mL · opened ' + fmt.date(v.openedOn) })
        ),
        v.status === 'open' ? ui.pill(low ? 'Running low' : 'Open', low ? 'warn' : 'ok') : ui.pill(v.status === 'discarded' ? 'Discarded' : 'Finished')
      ),
      p ? h('div', { style: { 'margin-top': '12px' } },
        meter(p.remainingPct),
        h('div.row', { style: { 'margin-top': '8px', 'justify-content': 'space-between' } },
          h('span.small.muted', { text: fmt.mg(p.remainingMg) + ' left of ' + fmt.mg(p.vialMg) }),
          h('span.small.muted', { text: fmt.plural(p.dosesRemaining, 'dose') + ' remaining' })
        )
      ) : null,
      h('div', { style: { 'margin-top': '12px' } }, ui.scrollBox('Dose maths', h('table.data', {}, h('tbody', {},
        h('tr', {}, h('th', { scope: 'row', text: 'One click delivers' }), h('td.num', { text: v.mgPerClick ? fmt.mg(v.mgPerClick) : 'not set' })),
        p && p.daysRemaining !== null
          ? h('tr', {}, h('th', { scope: 'row', text: 'Runs out in about' }), h('td.num', { text: fmt.plural(p.daysRemaining, 'day') }))
          : null
      )))),
      v.status === 'open' ? h('div.btn-row', { style: { 'margin-top': '12px' } },
        ui.actionButton('Mark finished', 'secondary', async function () {
          await api.patch('/api/vials/' + encodeURIComponent(v.id), { status: 'finished' });
          NOVA.toast('Vial marked finished.', 'ok');
          NOVA.router.render();
        }),
        ui.actionButton('Discard', 'ghost', async function () {
          const ok = await NOVA.confirm({
            title: 'Discard this vial?',
            body: 'It stops counting toward your remaining amount and stays in your history as discarded.',
            confirmLabel: 'Discard'
          });
          if (!ok) return;
          await api.patch('/api/vials/' + encodeURIComponent(v.id), { status: 'discarded' });
          NOVA.toast('Vial discarded.', 'ok');
          NOVA.router.render();
        })
      ) : null
    );
  }

  NOVA.views = NOVA.views || {};
  NOVA.views.today = todayView;
  NOVA.views.cycles = cyclesView;
  NOVA.views.cycleDetail = cycleDetailView;
  NOVA.views.newCycle = newCycleView;
  NOVA.views.calendar = calendarView;
  NOVA.views.vials = vialsView;

  // Shared with the calendar, the cycle screen and Today. Exported so the
  // progress views can offer a log action without importing the whole file.
  NOVA.track = { logDose: logDose, dot: dot, meter: meter, statusPill: statusPill, clickLine: clickLine };

})(window.NOVA);
