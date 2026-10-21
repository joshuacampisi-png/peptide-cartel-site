/* ===========================================================================
   views-settings.js — profile, the optional questionnaire, security, reminders,
   notifications, privacy, the reorder flow and the admin layer.
   ---------------------------------------------------------------------------
   FOUR POSITIONS THIS FILE TAKES AND KEEPS.

   1. IF NOTHING USES IT, THIS APP DOES NOT ASK FOR IT. The profile endpoint
      accepts height, a unit preference and a week-start preference. Nothing in
      the application currently reads any of them, so there is no field for
      them here. Collecting sensitive information a feature might want one day
      is how a health tracker ends up holding a file on someone for no reason.
      What is not built is listed openly at the bottom of the settings screen
      rather than mocked up as a toggle that does nothing.

   2. NOTHING LEAVES THE ACCOUNT WITHOUT AN EXPLICIT ACT. The reorder flow
      opens WhatsApp with a message the user reads first. Nothing about a
      cycle, a dose, a measurement or a questionnaire answer is included unless
      they tick it themselves, every tick starts off, and the exact text is on
      screen before the link is live.

   3. DESTRUCTIVE THINGS SAY WHAT THEY DESTROY. Deleting an account names the
      grace period, the way back, and what survives. There is no "Are you
      sure?" anywhere in this file.

   4. THE ADMIN LAYER SHOWS ITS OWN LIMITS. Every admin screen states what it
      cannot see, and the one screen that can look at a member's account says,
      before the button, that the member will be told.
   =========================================================================== */
'use strict';

(function (NOVA) {
  const h = NOVA.h, api = NOVA.api, ui = NOVA.ui, fmt = NOVA.fmt;

  /* Features the brief describes that are not wired up. Kept in one list and
     rendered on the settings screen, because a user is better served by an
     honest gap than by a switch that silently does nothing. */
  const NOT_BUILT = [
    { title: 'Reminder delivery', detail: 'Reminder times can be saved, but nothing sends them. There is no push service and no email provider configured for this app.' },
    { title: 'Password reset emails', detail: 'A reset link is generated and written to the server log. Until a transactional email provider is configured, an operator has to pass it on.' },
    { title: 'Imperial units', detail: 'Everything is recorded and shown in kilograms and centimetres. There is no conversion layer yet, so no unit switch is offered.' },
    { title: 'Public profiles', detail: 'There is no public side to this app. Nothing you log is visible to another account, and there is no setting that would make it so.' }
  ];

  function backHead(title, lede) {
    return NOVA.shell.head({ eyebrow: 'Settings', title: title, lede: lede, back: '#/settings' });
  }

  function linkRow(title, detail, href, trailing) {
    return h('a.link-row', { href: href },
      h('span.grow', {},
        h('span.strong', { text: title }),
        h('span.small.muted', { text: detail, style: { display: 'block' } })
      ),
      trailing || null,
      h('span.chev', { text: '›', 'aria-hidden': 'true' })
    );
  }

  /* ------------------------------------------------------------- settings hub */

  async function settingsView() {
    NOVA.shell.busy();
    const notes = await api.get('/api/notifications');
    const user = NOVA.session.user || {};

    const head = NOVA.shell.head({ eyebrow: 'Account', title: 'Settings' });

    const account = h('div.card', {},
      h('div.k.mono.tiny.muted', { text: 'SIGNED IN AS' }),
      h('div.strong', { text: user.displayName || user.email, style: { 'margin-top': '4px', 'font-size': '17px' } }),
      h('div.small.muted', { text: user.email }),
      user.role && user.role !== 'member'
        ? h('div', { style: { 'margin-top': '8px' } }, ui.pill(user.role, 'info'))
        : null
    );

    const rows = h('section.card.flush', {},
      linkRow('Profile', 'Your name and the age confirmation.', '#/settings/profile'),
      linkRow('About you', 'The optional questionnaire. Every answer can be removed.', '#/settings/health'),
      linkRow('Notifications', 'Anything the app or the team needed to tell you.', '#/notifications',
        notes.unread ? ui.pill(String(notes.unread), 'ok') : null),
      linkRow('Reminders', 'Times you want to be prompted. Delivery is not built yet.', '#/settings/reminders'),
      linkRow('Security', 'Password and the devices you are signed in on.', '#/settings/security'),
      linkRow('Your data', 'Export everything, or delete the account.', '#/settings/privacy'),
      linkRow('Reorder', 'Start a WhatsApp message. You choose what it says.', '#/reorder')
    );

    const admin = NOVA.session.isAdmin()
      ? h('section.card.flush', { style: { 'margin-top': '16px' } },
          h('div', { style: { padding: '16px 16px 0' } }, h('h2', { text: 'Staff' })),
          linkRow('Admin', 'Operational counts, audit trail and published-data conflicts.', '#/admin'))
      : null;

    const gaps = h('details.card', { style: { 'margin-top': '16px' } },
      h('summary', { text: 'Not built yet (' + NOT_BUILT.length + ')', style: { cursor: 'pointer', 'font-weight': '600' } }),
      h('p.small.muted', { style: { margin: '10px 0' }, text: 'Listed rather than mocked up. A switch that does nothing is worse than a missing one.' }),
      h('ul.list', {}, NOT_BUILT.map(function (x) {
        return h('li', {}, h('div.strong.small', { text: x.title }), h('div.small.muted', { text: x.detail }));
      }))
    );

    const signOut = ui.actionButton('Sign out', 'secondary', async function () {
      await api.post('/api/auth/logout');
      NOVA.session.user = null;
      NOVA.session.profile = null;
      NOVA.session.onboarded = false;
      NOVA.router.go('/signin', true);
    });

    NOVA.shell.mount(head, account, h('div', { style: { height: '16px' } }), rows, admin, gaps,
      h('div.btn-row', { style: { 'margin-top': '20px' } }, signOut),
      ui.complianceNote());
  }

  /* ------------------------------------------------------------------ profile */

  async function profileView() {
    NOVA.shell.busy();
    const data = await api.get('/api/profile');
    const profile = data.profile || {};
    const user = NOVA.session.user || {};

    const head = backHead('Profile', 'The short version. This app deliberately does not ask for much.');

    const problem = h('div.notice.err', { hidden: true, role: 'alert' });

    const nameField = ui.field('Display name',
      h('input', { type: 'text', maxlength: '60', value: user.displayName || '' }),
      'Used on the Today screen and nowhere else. It is never shown to anyone but you.');

    /* The age gate. The server refuses an account under 18 and says why; asking
       here rather than at signup keeps the signup form to two fields, and the
       year alone is less than a date of birth. */
    const yearField = ui.field('Year of birth',
      h('input', { type: 'number', min: '1900', max: String(new Date().getFullYear()), inputmode: 'numeric', value: profile.birthYear || '' }),
      'Optional, and stored as a year rather than a date. This tracker is for adults only, so a year that works out under 18 is refused.');

    /* This one is not a preference, it is what the app means by "today". Everything
       dated defaults to the current day in this zone, so a wrong value moves every
       dose, check-in and weight onto the wrong day. It is offered as a text field
       rather than a list of four hundred zones, with the browser's own answer one
       button away, because a list that long is worse to use than a correction. */
    const tzField = ui.field('Time zone',
      h('input', { type: 'text', maxlength: '60', value: data.timezone || '', placeholder: 'Australia/Brisbane', autocapitalize: 'off', spellcheck: 'false' }),
      'Decides which day the tracker counts as today. Right now that is ' + fmt.date(data.today) + '.');

    const detected = (function () {
      try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; }
    })();
    if (detected && detected !== data.timezone) {
      tzField.wrap.appendChild(h('button.btn.secondary.small', {
        type: 'button',
        text: 'Use this device: ' + detected,
        style: { 'margin-top': '8px' },
        on: { click: function () { tzField.input.value = detected; tzField.setError(null); } }
      }));
    }

    const save = ui.actionButton('Save', 'primary', async function () {
      problem.hidden = true;
      nameField.setError(null);
      yearField.setError(null);
      tzField.setError(null);
      const body = { displayName: nameField.input.value.trim() };
      const y = yearField.input.value.trim();
      if (y) body.birthYear = Number(y);
      const tz = tzField.input.value.trim();
      if (tz) body.timezone = tz;

      if (!body.displayName) { nameField.setError('Give yourself a name to be greeted by.'); return; }

      try {
        await api.put('/api/profile', body);
        await NOVA.session.refresh();
        NOVA.toast('Saved.', 'ok');
        NOVA.shell.renderNav();
        NOVA.router.go('/settings');
      } catch (err) {
        if (err.code === 'age_restricted') { yearField.setError(err.message); return; }
        if (err.field === 'birthYear') { yearField.setError(err.message); return; }
        if (err.field === 'timezone' || err.code === 'invalid_timezone') { tzField.setError(err.message); return; }
        problem.textContent = err.message;
        problem.hidden = false;
      }
    });

    const readOnly = h('div.card', {},
      h('div.k.mono.tiny.muted', { text: 'EMAIL' }),
      h('div', { text: user.email, style: { 'margin-top': '3px' } }),
      h('p.small.muted', { style: { 'margin-top': '10px' } },
        'Changing the email on an account is not supported yet. It would need a verified round trip to both addresses to be done safely, and doing it without one is how an account gets taken over.')
    );

    NOVA.shell.mount(head,
      h('div.card', {}, problem, nameField.wrap, yearField.wrap, tzField.wrap,
        h('div.btn-row', {}, save, h('a.btn.secondary', { href: '#/settings', text: 'Cancel' }))),
      readOnly,
      ui.complianceNote());
  }

  /* ----------------------------------------------------- health questionnaire */

  async function healthView() {
    NOVA.shell.busy();
    const data = await api.get('/api/profile');
    const answers = {};
    (data.answers || []).forEach(function (a) { answers[a.key] = a.value; });
    const path = (data.profile && data.profile.onboardingPath) || 'known';

    const head = backHead('About you',
      'Every question here is optional, every answer is editable, and every one can be deleted outright.');

    /* Said before the first question, not after the last. The point is that the
       user knows what this is for before they answer, including the fact that
       none of it drives a recommendation, because nothing in this app makes
       recommendations. */
    const preamble = h('div.notice.info', {},
      h('strong', { text: 'What these are for. ' }),
      'They change the wording of a few screens and nothing else. No answer here is used to suggest a compound, '
        + 'a dose or a change to one. There are deliberately no questions about diagnoses or medications: this app '
        + 'has no use for them, and holding them would be collecting a clinical record it has no business keeping.'
    );

    const state = {};
    Object.keys(answers).forEach(function (k) { state[k] = answers[k]; });

    const list = h('div.stack');
    (data.questions || []).forEach(function (q) {
      const card = h('div.card');
      card.appendChild(h('h3', { text: q.label }));
      if (q.note) card.appendChild(h('p.small.muted', { text: q.note, style: { 'margin-bottom': '10px' } }));

      /* Same builder the onboarding questions use. Both screens write to the same stored
         field, so the rule about which options can be combined has to come from one place;
         two copies of it is two chances for this screen to save something onboarding
         cannot show back. allowClear keeps the behaviour this screen has always had for a
         single answer: tapping the chosen one again clears it, because "I answered that
         and I would rather not have" needs to stay reachable without a delete dialog. */
      const group = ui.choiceGroup(q, {
        selected: state[q.key],
        allowClear: true,
        onChange: function (value) { state[q.key] = value; }
      });
      group.el.style.marginTop = '10px';
      card.appendChild(group.el);

      if (answers[q.key]) {
        card.appendChild(h('div.btn-row', { style: { 'margin-top': '10px' } },
          h('button.btn.ghost.small', {
            type: 'button', text: 'Delete this answer',
            on: { click: async function () {
              const ok = await NOVA.confirm({
                title: 'Delete this answer?',
                body: 'Your answer to "' + q.label + '" will be removed from the account.',
                confirmLabel: 'Delete', danger: true
              });
              if (!ok) return;
              await api.del('/api/onboarding/answers/' + encodeURIComponent(q.key));
              /* Names the answer, because the page is a column of near-identical rows
                 and the row it refers to has just been taken off the screen. toast()
                 pipes its message through announce(), so this is the whole of what a
                 screen reader hears back: a bare "Removed." leaves the user with no way
                 to tell a successful delete from a delete of the wrong thing. */
              NOVA.toast('Removed your answer to "' + q.label + '".', 'ok');
              NOVA.router.render();
            } }
          })));
      }

      list.appendChild(card);
    });

    const problem = h('div.notice.err', { hidden: true, role: 'alert' });
    const save = ui.actionButton('Save answers', 'primary', async function () {
      problem.hidden = true;
      const payload = {};
      Object.keys(state).forEach(function (k) {
        // An empty array is truthy, so a multi-answer question that the user has just
        // emptied would otherwise be posted as [] and saved as "answered with nothing".
        const val = state[k];
        const has = Array.isArray(val) ? val.length > 0 : !!val;
        if (has) payload[k] = val;
      });
      try {
        await api.post('/api/onboarding', { path: path, answers: payload });
        NOVA.toast('Saved.', 'ok');
        NOVA.router.go('/settings');
      } catch (err) {
        problem.textContent = err.message;
        problem.hidden = false;
      }
    });

    NOVA.shell.mount(head, preamble, list, problem,
      h('div.btn-row', { style: { 'margin-top': '16px' } }, save,
        h('a.btn.secondary', { href: '#/settings', text: 'Cancel' })),
      // Clearing an answer in the form is not the same as deleting it from the
      // database, and pretending otherwise would be the sort of quiet lie that
      // makes a privacy screen worthless.
      h('p.small.muted', { style: { 'margin-top': '12px' } },
        'Unselecting an answer and saving leaves the previous one stored. Use "Delete this answer" to remove it from the account.'),
      ui.complianceNote());
  }

  /* ----------------------------------------------------------------- security */

  async function securityView() {
    NOVA.shell.busy();
    const sessions = await api.get('/api/auth/sessions');

    const head = backHead('Security', 'Your password and every device holding a live session.');

    const problem = h('div.notice.err', { hidden: true, role: 'alert' });
    const currentField = ui.field('Current password', h('input', { type: 'password', autocomplete: 'current-password' }));
    const nextField = ui.field('New password', h('input', { type: 'password', autocomplete: 'new-password' }),
      ui.passwordHint);
    const repeatField = ui.field('New password again', h('input', { type: 'password', autocomplete: 'new-password' }));

    const change = ui.actionButton('Change password', 'primary', async function () {
      problem.hidden = true;
      [currentField, nextField, repeatField].forEach(function (f) { f.setError(null); });

      if (nextField.input.value !== repeatField.input.value) {
        repeatField.setError('These two do not match.');
        return;
      }
      try {
        const out = await api.post('/api/auth/change-password', {
          currentPassword: currentField.input.value,
          newPassword: nextField.input.value
        });
        NOVA.toast(out.message || 'Password changed.', 'ok', 5000);
        NOVA.router.render();
      } catch (err) {
        if (err.code === 'invalid_credentials') { currentField.setError(err.message); return; }
        if (err.field === 'newPassword') { nextField.setError(err.message); return; }
        problem.textContent = err.message;
        problem.hidden = false;
      }
    });

    const passwordCard = h('section.card', {},
      h('h2', { text: 'Password' }),
      h('p.small.muted', { style: { 'margin-bottom': '14px' } },
        'Changing it signs out every other device. If the reason you are changing it is that someone else got in, '
          + 'leaving their session alive would defeat the exercise.'),
      problem, currentField.wrap, nextField.wrap, repeatField.wrap,
      h('div.btn-row', {}, change)
    );

    const list = h('ul.list');
    sessions.sessions.forEach(function (s) {
      list.appendChild(h('li', {},
        h('div.row', {},
          h('div.grow', {},
            h('div.strong', { text: s.device + (s.current ? ' · this device' : '') }),
            h('div.small.muted', {
              text: 'Signed in ' + fmt.dateTime(s.createdAt)
                + (s.lastSeenAt ? ' · last seen ' + fmt.dateTime(s.lastSeenAt) : '')
            })
          ),
          s.current ? ui.pill('Current', 'ok') : null
        )));
    });

    const others = sessions.sessions.filter(function (s) { return !s.current; }).length;
    const sessionCard = h('section.card.flush', {},
      h('div', { style: { padding: '16px 16px 0' } },
        h('h2', { text: 'Signed in on ' + fmt.plural(sessions.sessions.length, 'device') }),
        h('p.small.muted', {
          text: 'Devices are described coarsely on purpose. "iOS · Safari" is enough to recognise your own phone '
            + 'and not enough to be a fingerprint kept on file.'
        })),
      list,
      h('div', { style: { padding: '0 16px 16px' } },
        others
          ? ui.actionButton('Sign out the other ' + fmt.plural(others, 'device'), 'danger', async function () {
              const ok = await NOVA.confirm({
                title: 'Sign out everywhere else?',
                body: 'Every session except this one ends immediately.',
                consequence: 'Anyone using this account on another device will have to sign in again.',
                confirmLabel: 'Sign them out', danger: true
              });
              if (!ok) return;
              const out = await api.post('/api/auth/sessions/revoke-others');
              NOVA.toast(out.message || 'Done.', 'ok');
              NOVA.router.render();
            })
          : h('p.small.muted', { text: 'This is the only device with a live session.' })
      )
    );

    NOVA.shell.mount(head, passwordCard, sessionCard, ui.complianceNote());
  }

  /* ---------------------------------------------------------------- reminders */

  const REMINDER_KINDS = [
    { key: 'dose', label: 'Dose', detail: 'A prompt at the time you usually log.' },
    { key: 'checkin', label: 'Weekly check-in', detail: 'Once a week, on the day you pick it.' },
    { key: 'vial_low', label: 'Vial running low', detail: 'When a vial is close to empty.' },
    { key: 'measurement', label: 'Measurement', detail: 'A nudge to weigh in.' }
  ];

  function kindLabel(key) {
    for (const k of REMINDER_KINDS) if (k.key === key) return k.label;
    return key;
  }

  async function remindersView() {
    NOVA.shell.busy();
    const [data, cycles] = await Promise.all([
      api.get('/api/reminders'),
      api.get('/api/cycles').catch(function () { return { cycles: [] }; })
    ]);

    const head = backHead('Reminders', 'Times you want prompting.');

    /* The most important thing on the screen. Saving a reminder that never
       arrives, and not saying so, is worse than having no reminders at all:
       someone would rely on it. */
    const honesty = h('div.notice.warn', {},
      h('strong', { text: 'Nothing sends these yet. ' }),
      'There is no push service and no email provider wired into this app, so a reminder you save here is a '
        + 'recorded preference, not a notification that will arrive. Do not rely on it to remember a dose.'
    );

    const list = h('ul.list');
    (data.reminders || []).forEach(function (r) {
      const cycle = (cycles.cycles || []).filter(function (c) { return c.id === r.cycleId; })[0];

      /* The reminder's identity, repeated into the controls that act on it.

         The toggle used to be labelled "Enabled" and the button "Delete", on every row.
         The words that say WHICH reminder live in a sibling div, which a sighted user
         reads for free from the layout and a screen reader user never reaches from the
         control itself: the list read as four identical switches and four identical
         Delete buttons. Getting the wrong one turns off a reminder they were not looking
         at, and nothing on screen says so.

         Same three facts as the visible row, deliberately. This is not extra information
         for one class of user, it is the information already on screen, attached to the
         control so it travels with it. */
      const scope = cycle ? (cycle.label || cycle.peptideKey) : 'all cycles';
      const name = kindLabel(r.kind) + ' reminder at ' + r.timeLocal + ', ' + scope;

      const toggle = h('input', { type: 'checkbox', checked: r.enabled !== false, 'aria-label': name });
      toggle.addEventListener('change', async function () {
        try {
          await api.patch('/api/reminders/' + r.id, { enabled: toggle.checked });
        } catch (e) {
          toggle.checked = !toggle.checked;
          NOVA.toast(e.message, 'err');
        }
      });

      list.appendChild(h('li', {},
        h('div.row', {},
          h('div.grow', {},
            h('div.strong', { text: kindLabel(r.kind) + ' · ' + r.timeLocal }),
            h('div.small.muted', { text: cycle ? (cycle.label || cycle.peptideKey) : 'All cycles' })
          ),
          h('label.switch', {}, toggle, h('span.track', { 'aria-hidden': 'true' })),
          h('button.btn.ghost.small', {
            // Visible text stays "Delete"; the accessible name says what goes.
            type: 'button', text: 'Delete', 'aria-label': 'Delete ' + name,
            on: { click: async function () {
              await api.del('/api/reminders/' + r.id);
              // Same string that names the button, so what is confirmed back matches
              // what was pressed. See the note on `name` above.
              NOVA.toast('Removed the ' + name + '.', 'ok');
              NOVA.router.render();
            } }
          })
        )));
    });

    const problem = h('div.notice.err', { hidden: true, role: 'alert' });

    const kindSelect = h('select', { 'aria-label': 'Reminder type' });
    REMINDER_KINDS.forEach(function (k) { kindSelect.appendChild(h('option', { value: k.key, text: k.label })); });

    const timeInput = h('input', { type: 'time', value: '09:00' });

    const cycleSelect = h('select', { 'aria-label': 'Cycle' });
    cycleSelect.appendChild(h('option', { value: '', text: 'All cycles' }));
    (cycles.cycles || []).filter(function (c) { return c.status === 'active'; })
      .forEach(function (c) { cycleSelect.appendChild(h('option', { value: c.id, text: c.label || c.peptideKey })); });

    const add = ui.actionButton('Add reminder', 'primary', async function () {
      problem.hidden = true;
      try {
        await api.post('/api/reminders', {
          kind: kindSelect.value,
          timeLocal: timeInput.value,
          cycleId: cycleSelect.value || undefined
        });
        NOVA.toast('Saved. Nothing will send it yet.', 'ok', 4500);
        NOVA.router.render();
      } catch (err) {
        problem.textContent = err.message;
        problem.hidden = false;
      }
    });

    const form = h('section.card', {},
      h('h2', { text: 'Add a reminder' }),
      problem,
      ui.field('Type', kindSelect).wrap,
      ui.field('Time', timeInput, 'Your local time. The app does not convert it.').wrap,
      ui.field('Cycle', cycleSelect, 'Optional. Leave on "All cycles" for a general prompt.').wrap,
      h('div.btn-row', {}, add)
    );

    NOVA.shell.mount(head, honesty,
      (data.reminders || []).length
        ? h('section.card.flush', {}, h('div', { style: { padding: '16px 16px 0' } }, h('h2', { text: 'Saved' })), list)
        : h('div.card', {}, ui.empty('notifications', 'No reminders saved', 'Add one below and it will be recorded against your account.')),
      form, ui.complianceNote());
  }

  /* ------------------------------------------------------------ notifications */

  async function notificationsView() {
    NOVA.shell.busy();
    const data = await api.get('/api/notifications');

    const head = NOVA.shell.head({
      eyebrow: 'Account', title: 'Notifications',
      lede: data.unread ? fmt.plural(data.unread, 'unread message') : 'Nothing unread.',
      back: '#/settings',
      actions: data.unread
        ? ui.actionButton('Mark all read', 'secondary small', async function () {
            const cleared = data.unread;
            await api.post('/api/notifications/read');
            NOVA.session.notifications = 0;
            NOVA.shell.renderNav();
            NOVA.router.render();
            /* The only action in settings that reported nothing at all: no toast, so
               nothing reached announce() either. Everything it changes is a visual
               difference — the badge in the nav clears, the unread pips go, and the
               button that was just pressed disappears because the head is rebuilt
               without it. Someone who cannot see the screen pressed a button and got
               silence back, with the button gone if they went looking for it again.

               Counted before the POST, since data.unread is the figure the screen was
               showing when the user decided to press it. */
            NOVA.toast(fmt.plural(cleared, 'message') + ' marked as read.', 'ok');
          })
        : null
    });

    if (!data.notifications.length) {
      /* Names the actual events, because "account changes" was doing too much work.

         When this string was written, admin.js was the only thing that ever wrote to
         this feed, so the second half was true and the first half was a description of
         something nobody had built. api/notify.js closes that. What is left is the
         narrower risk: "account changes" reads as though editing a display name or a
         reminder would show up here, and it does not, so an empty feed could still be
         mistaken for a broken one.

         The last sentence is the important one. A feed that stayed quiet for a month is
         the normal case and has to look like the normal case, or the first notice that
         does arrive gets read as a glitch. */
      NOVA.shell.mount(head, h('div.card', {}, ui.empty('inbox', 'Nothing here',
        'Security events land here: a password change, a data export, a scheduled deletion, ' +
        'a sign-in blocked after repeated failures, and any time a staff member looks at your ' +
        'account. Day to day tracking does not, so an empty feed is a good sign.')),
        ui.complianceNote());
      return;
    }

    const list = h('ul.list');
    data.notifications.slice().sort(function (a, b) { return String(a.at) < String(b.at) ? 1 : -1; })
      .forEach(function (n) {
        const unread = !n.readAt;
        list.appendChild(h('li', {
          style: unread ? { 'border-left': '3px solid var(--green)' } : null
        },
          h('div.row', {},
            h('div.grow', {},
              h('div.strong', { text: n.title || 'Notice' }),
              h('div.small', { text: n.body || '', style: { 'margin-top': '3px', 'white-space': 'pre-wrap' } }),
              h('div.tiny.muted', { text: fmt.dateTime(n.at), style: { 'margin-top': '5px' } })
            ),
            // An admin looking at an account is flagged differently from a
            // routine notice. That access is the one a member most needs to see.
            n.kind === 'admin_access' ? ui.pill('Staff access', 'warn') : (unread ? ui.pill('New', 'ok') : null)
          )));
      });

    NOVA.shell.mount(head, h('section.card.flush', {}, list), ui.complianceNote());
  }

  /* --------------------------------------------------------------- your data */

  async function privacyView() {
    NOVA.shell.busy();
    const user = NOVA.session.user || {};

    const head = backHead('Your data', 'What is held, how to take a copy, and how to remove it.');

    const whatWeHold = h('section.card', {},
      h('h2', { text: 'What this account holds' }),
      h('ul.list.compact', {},
        h('li', { text: 'Your email, display name and password hash.' }),
        h('li', { text: 'The cycles, vials, doses, sites and notes you have entered.' }),
        h('li', { text: 'Weekly check-in scores, your side-effect notes and any measurements.' }),
        h('li', { text: 'Research you have saved and your conversations with the assistant.' }),
        h('li', { text: 'A coarse device description per session, and a keyed hash of your IP address in the audit log.' })
      ),
      h('p.small.muted', { style: { 'margin-top': '12px' } },
        'Most of that is health information, which Australian privacy law treats as sensitive. The raw IP address '
          + 'is never written down, only a hash of it, so it cannot be recovered from our records by anyone including us.'),
      h('p.small.muted', {
        text: 'There is no public side to this app. Nothing you log is visible to another account, and no staff role '
          + 'can read your notes, measurements, check-in answers or conversations. If a staff member views the summary '
          + 'counts on your account, a message about it appears in your notifications.'
      }),
      /* Added when the cohort screen was built. The paragraph above was true and stayed
         true, but on its own it would have left a reader with a picture of the system that
         was slightly better than the system: your check-in scores do get looked at, just
         never as yours. Saying so plainly costs nothing and is the difference between a
         promise and a promise with a footnote nobody was shown. */
      h('p.small.muted', {
        text: 'One thing does get counted across everyone. Your weekly scores, and whether you wrote anything in the '
          + 'side-effect box, go into population statistics: how the average member is sleeping this month, how many '
          + 'check-ins mentioned a side effect. Your account is not attached, no figure is ever produced from fewer '
          + 'than five people, and the words you wrote are counted without being read.'
      })
    );

    const exportCard = h('section.card', {},
      h('h2', { text: 'Export everything' }),
      h('p.small.muted', { style: { 'margin-bottom': '14px' } },
        'One JSON file with every record this account holds. Australian Privacy Principle 12 gives you the right '
          + 'to your own information; this is that right as a button rather than a paragraph in a policy.'),
      // A plain link. The endpoint sets Content-Disposition, so the browser
      // saves it; no blob, no clipboard, nothing for a script to mishandle.
      h('a.btn.primary', { href: '/api/account/export', download: 'nova-tracker-export.json', text: 'Download my data' }),
      h('p.tiny.muted', { style: { 'margin-top': '10px' }, text: 'Limited to five exports an hour.' })
    );

    const dangerCard = h('section.card', { style: { 'border-color': '#f2c9c9' } },
      h('h2', { text: 'Delete this account' }),
      h('p.small', { style: { 'margin-bottom': '10px' } },
        'Two ways, and they are genuinely different.'),
      h('ul.list.compact', {},
        h('li', {},
          h('div.strong.small', { text: 'Schedule it (30 days)' }),
          h('div.small.muted', { text: 'You are signed out immediately. Signing in again inside 30 days cancels it. After that everything is removed permanently.' })),
        h('li', {},
          h('div.strong.small', { text: 'Delete it now' }),
          h('div.small.muted', { text: 'Every record is destroyed straight away. There is no way back and no copy kept.' }))
      ),
      h('p.small.muted', { style: { margin: '12px 0' } },
        'Either way, one row survives: a record that an account with this id was deleted, on this date, at its own '
          + 'request. It holds nothing you logged. Removing it would remove the evidence that we did what you asked.'),
      h('div.btn-row', {},
        h('button.btn.danger', {
          type: 'button', text: 'Schedule deletion',
          on: { click: function () { deleteModal(user, false); } }
        }),
        h('button.btn.ghost', {
          type: 'button', text: 'Delete immediately',
          style: { color: 'var(--err)' },
          on: { click: function () { deleteModal(user, true); } }
        }))
    );

    NOVA.shell.mount(head, whatWeHold, exportCard, dangerCard, ui.complianceNote());
  }

  function deleteModal(user, immediate) {
    NOVA.modal(immediate ? 'Delete immediately' : 'Schedule deletion', function (close) {
      const problem = h('div.notice.err', { hidden: true, role: 'alert' });
      const confirmField = ui.field('Type your email address to confirm',
        h('input', { type: 'email', autocomplete: 'off', placeholder: user.email }),
        'Exactly as it appears on the account.');

      const go = ui.actionButton(immediate ? 'Delete everything now' : 'Schedule deletion', 'danger', async function () {
        problem.hidden = true;
        confirmField.setError(null);
        try {
          const out = await api.post(immediate ? '/api/account/delete-now' : '/api/account/delete',
            { confirmEmail: confirmField.input.value.trim() });
          close();
          NOVA.session.user = null;
          NOVA.session.profile = null;
          // The message comes from the server rather than being restated here,
          // so the deadline the user is told about is the one that was set.
          NOVA.toast(out.message, 'ok', 9000);
          NOVA.router.go('/signin', true);
        } catch (err) {
          if (err.code === 'confirm_mismatch') { confirmField.setError(err.message); return; }
          problem.textContent = err.message;
          problem.hidden = false;
        }
      });

      return NOVA.frag(
        problem,
        h('div.notice.err', {},
          immediate
            ? 'Every cycle, dose, measurement, note, saved article and conversation is destroyed as soon as you confirm. There is no grace period and no backup to restore from.'
            : 'You will be signed out now. Everything is kept for 30 days and removed permanently after that. Signing in again before then cancels the deletion.'
        ),
        confirmField.wrap,
        h('div.btn-row', { style: { 'justify-content': 'flex-end' } },
          h('button.btn.secondary', { type: 'button', text: 'Keep my account', on: { click: close } }),
          go)
      );
    });
  }

  /* ----------------------------------------------------------- reorder flow */

  // Opens WhatsApp with a message the user has read. Nothing about what they
  // are tracking is in it unless they tick it, every tick starts off, and the
  // exact text is on screen and updating live before the link becomes usable.
  async function reorderView() {
    NOVA.shell.busy();
    const [cat, cycles] = await Promise.all([
      NOVA.session.getCatalogue(),
      api.get('/api/cycles').catch(function () { return { cycles: [] }; })
    ]);

    const head = backHead('Reorder', 'Start a WhatsApp message to the NovaPeptides team.');

    const contact = cat.contact || {};
    if (!contact.whatsappNumber) {
      // No invented fallback. A wrong number on a reorder button sends someone's
      // message to a stranger.
      NOVA.shell.mount(head, h('div.card', {}, ui.empty('reorder', 'No contact number configured',
        'The server has not been given a WhatsApp number, so this screen has nothing to link to. '
          + 'Set NOVA_WHATSAPP_NUMBER and it will appear here.')), ui.complianceNote());
      return;
    }

    const active = (cycles.cycles || []).filter(function (c) { return c.status === 'active'; });
    const picked = {};

    const preview = h('div.msg', {}, h('div.bubble', { text: '' }));
    const bubble = preview.querySelector('.bubble');
    const link = h('a.btn.primary', {
      target: '_blank', rel: 'noopener noreferrer', text: 'Open WhatsApp'
    });

    const noteInput = h('textarea', { maxlength: '400', placeholder: 'Anything you want to add' });
    noteInput.addEventListener('input', rebuild);

    function rebuild() {
      const names = active.filter(function (c) { return picked[c.id]; })
        .map(function (c) { return c.product ? c.product.name : (c.label || c.peptideKey); });
      const bits = ['Hi NovaPeptides, I would like to reorder.'];
      if (names.length) bits.push('I am after: ' + names.join(', ') + '.');
      const extra = noteInput.value.trim();
      if (extra) bits.push(extra);
      const text = bits.join(' ');
      bubble.textContent = text;
      link.href = contact.whatsappUrl + '?text=' + encodeURIComponent(text);
    }

    const choices = h('div.choice-list');
    if (!active.length) {
      choices.appendChild(h('p.small.muted', { text: 'You have no active cycles, so there is nothing to list. The message will just say you would like to reorder.' }));
    }
    active.forEach(function (c) {
      const name = c.product ? c.product.name : (c.label || c.peptideKey);
      const btn = h('button.choice', { type: 'button', 'aria-pressed': 'false' },
        h('span', {}, h('span.t', { text: name }), h('span.d', { text: 'Include this name in the message' })));
      btn.addEventListener('click', function () {
        picked[c.id] = !picked[c.id];
        btn.setAttribute('aria-pressed', picked[c.id] ? 'true' : 'false');
        rebuild();
      });
      choices.appendChild(btn);
    });

    rebuild();

    const guard = h('div.notice.info', {},
      h('strong', { text: 'Nothing is sent until you tap the button. ' }),
      'Your doses, schedule, measurements, notes and check-ins are never included, and cannot be. '
        + 'The only thing that can go in is a product name, and only if you tick it. '
        + 'WhatsApp messages sit on your phone and on theirs, so treat the text below as public to both.'
    );

    NOVA.shell.mount(head, guard,
      h('section.card', {},
        h('h2', { text: 'What to mention' }),
        h('p.small.muted', { style: { 'margin-bottom': '12px' }, text: 'All off by default.' }),
        choices,
        ui.field('Add a note', noteInput).wrap
      ),
      h('section.card', {},
        h('h2', { text: 'The exact message' }),
        h('div.chat', { style: { margin: '12px 0' } }, preview),
        h('div.btn-row', {}, link, h('a.btn.secondary', { href: '#/settings', text: 'Cancel' })),
        h('p.tiny.muted', { style: { 'margin-top': '10px' },
          text: 'Opens WhatsApp with the text above already typed. You still have to press send there.' })
      ),
      ui.complianceNote());
  }

  /* ================================================================== admin */

  function adminNote(text) {
    return h('p.tiny.muted', {
      style: { 'border-top': '1px solid var(--line)', 'padding-top': '10px', 'margin-top': '12px' },
      text: text
    });
  }

  async function adminView() {
    NOVA.shell.busy();
    const data = await api.get('/api/admin/overview');

    const head = NOVA.shell.head({
      eyebrow: 'Staff', title: 'Admin',
      lede: 'Operational shape only.',
      back: '#/settings'
    });

    const a = data.accounts, c = data.catalogue;

    const rows = h('section.card.flush', {},
      linkRow('Accounts', 'Search the account list. Records only, nothing logged.', '#/admin/users'),
      linkRow('Published data conflicts', c.openDataConflicts + ' open, ' + c.highSeverityConflicts + ' high severity.', '#/admin/conflicts',
        c.highSeverityConflicts ? ui.pill(String(c.highSeverityConflicts), 'err') : null),
      NOVA.session.isFullAdmin() ? linkRow('Check-in statistics', 'How the population is going. Nobody is named and nobody can be.', '#/admin/checkins') : null,
      NOVA.session.isFullAdmin() ? linkRow('Audit trail', 'Every action taken, including by staff.', '#/admin/audit') : null,
      NOVA.session.isFullAdmin() ? linkRow('System', 'Driver, integrations and whether the secrets are set.', '#/admin/system') : null
    );

    NOVA.shell.mount(head,
      h('div.grid.metrics', {},
        ui.metric('Accounts', a.total, 'not deleted'),
        ui.metric('Active 7d', a.activeLast7Days, 'signed in'),
        ui.metric('Active 30d', a.activeLast30Days, 'signed in'),
        ui.metric('Pending deletion', a.pendingDeletion, 'in the grace window')
      ),
      h('div', { style: { height: '16px' } }),
      rows,
      h('div.card', { style: { 'margin-top': '16px' } },
        h('h3', { text: 'Library' }),
        h('p.small.muted', { text: c.products + ' products, ' + c.withPenData + ' with a published reconstitution panel.' }),
        // Restated on the admin landing screen because this is the constraint
        // an operator is most likely to try to work around.
        adminNote(data.notShown)
      ),
      !NOVA.session.isFullAdmin()
        ? h('div.notice.info', { text: 'You are signed in with the support role. The audit trail, the system screen and role changes need a full admin.' })
        : null
    );
  }

  async function adminUsersView(ctx) {
    NOVA.shell.busy();
    const q = (ctx && ctx.query && ctx.query.q) || '';
    const data = await api.get('/api/admin/users' + api.qs({ q: q }));

    const search = h('input', { type: 'search', value: q, placeholder: 'Email or name', 'aria-label': 'Search accounts' });
    let timer = null;
    search.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        NOVA.router.go('/admin/users' + api.qs({ q: search.value.trim() }));
      }, 320);
    });

    const head = NOVA.shell.head({
      eyebrow: 'Staff', title: 'Accounts',
      lede: data.total + ' matching' + (data.total > data.users.length ? ', showing the first ' + data.users.length : ''),
      back: '#/admin'
    });

    const list = h('ul.list');
    data.users.forEach(function (u) {
      list.appendChild(h('li', {},
        h('a.link-row', { href: '#/admin/users/' + u.id },
          h('span.grow', {},
            h('span.strong', { text: u.email }),
            h('span.small.muted', {
              text: (u.displayName || 'No name') + ' · joined ' + fmt.dateTime(u.createdAt)
                + (u.lastLoginAt ? ' · last in ' + fmt.dateTime(u.lastLoginAt) : ' · never signed in'),
              style: { display: 'block' }
            })
          ),
          u.deletedAt ? ui.pill('Deleting', 'err') : (u.role !== 'member' ? ui.pill(u.role, 'info') : null),
          h('span.chev', { text: '›', 'aria-hidden': 'true' })
        )));
    });

    NOVA.shell.mount(head,
      h('div.card', {}, ui.field('Search', search).wrap,
        h('p.tiny.muted', { text: data.note })),
      data.users.length ? h('section.card.flush', {}, list)
        : h('div.card', {}, ui.empty('research', 'No accounts matched', 'Try a different search.')));
  }

  async function adminUserView(ctx) {
    NOVA.shell.busy();
    const data = await api.get('/api/admin/users/' + encodeURIComponent(ctx.params.id));
    const u = data.user;

    const head = NOVA.shell.head({
      eyebrow: 'Staff', title: u.email,
      lede: (u.displayName || 'No display name') + ' · ' + u.role,
      back: '#/admin/users'
    });

    const facts = h('section.card', {},
      h('h2', { text: 'Account record' }),
      ui.scrollBox('Account record', h('table.data', {}, h('tbody', {},
        factRow('Account id', u.id),
        factRow('Role', u.role),
        /* Not "no". The column is written false at signup and there is nothing anywhere in
           this application that can ever set it true, because there is no way to send mail
           from here. Printed as a status it reads as something this member failed to do,
           and it is not about this member at all. */
        factRow('Email address', u.emailVerified ? 'confirmed' : 'never confirmed, this app cannot send email'),
        factRow('Created', fmt.dateTime(u.createdAt)),
        factRow('Last signed in', u.lastLoginAt ? fmt.dateTime(u.lastLoginAt) : 'never'),
        factRow('Live sessions', String(data.activeSessions)),
        factRow('Deletion', u.deletedAt ? ('scheduled ' + fmt.dateTime(u.deletedAt) + ', purge after ' + fmt.dateTime(u.purgeAfter)) : 'not scheduled')
      ))),
      adminNote(data.healthData.reason)
    );

    const inspectHost = h('div');
    const reason = h('textarea', { maxlength: '500', placeholder: 'Why you need to look, in a sentence. This is recorded and shown to the member.' });
    const reasonField = ui.field('Reason', reason, 'At least 15 characters. It is written to the audit log and quoted verbatim in the member\'s notifications.');
    const problem = h('div.notice.err', { hidden: true, role: 'alert' });

    const inspect = ui.actionButton('Look at the counts', 'danger', async function () {
      problem.hidden = true;
      reasonField.setError(null);
      try {
        const out = await api.post('/api/admin/users/' + encodeURIComponent(u.id) + '/inspect', { reason: reason.value.trim() });
        NOVA.clear(inspectHost).appendChild(inspectResult(out));
        NOVA.toast('Recorded. The member has been notified.', 'ok', 6000);
      } catch (err) {
        if (err.field === 'reason') { reasonField.setError(err.message); return; }
        problem.textContent = err.message;
        problem.hidden = false;
      }
    });

    const breakGlass = h('section.card', { style: { 'border-color': '#f2c9c9' } },
      h('h2', { text: 'Break glass' }),
      /* Said before the form, not after the click. The friction is the feature:
         an access a member can see is an access that stays honest. */
      h('div.notice.warn', {},
        h('strong', { text: 'The member will be told. ' }),
        'This returns counts only. Their cycle labels, peptide names, doses, notes, measurements, check-in answers '
          + 'and assistant conversations cannot be tied to this person by any endpoint, at any role. Using this writes an '
          + 'audit row and drops a message into their own notification feed quoting your reason.'
      ),
      problem, reasonField.wrap, h('div.btn-row', {}, inspect), inspectHost
    );

    const roleCard = NOVA.session.isFullAdmin() ? roleChangeCard(u) : null;

    NOVA.shell.mount(head, facts, breakGlass, roleCard);
  }

  function factRow(k, v) {
    return h('tr', {}, h('th', { text: k, scope: 'row' }), h('td', { text: v }));
  }

  function inspectResult(out) {
    const counts = out.counts || {};
    const table = h('table.data', {}, h('tbody', {},
      Object.keys(counts).map(function (k) { return factRow(k.replace(/_/g, ' '), String(counts[k])); })
    ));
    return h('div', { style: { 'margin-top': '16px' } },
      h('h3', { text: 'Counts' }),
      ui.scrollBox('Counts', table),
      h('p.small.muted', { style: { 'margin-top': '10px' },
        text: 'Cycle statuses: ' + Object.keys(out.cycleStatus || {}).map(function (k) { return k + ' ' + out.cycleStatus[k]; }).join(', ')
          + '. Last dose logged: ' + (out.lastDoseDate ? fmt.date(out.lastDoseDate) : 'none')
          + '. Account age: ' + fmt.plural(out.accountAgeDays || 0, 'day') + '.' }),
      h('p.tiny.muted', { text: 'Withheld: ' + (out.withheld || []).join(', ') + '.' }),
      h('p.tiny.muted', { text: out.recorded })
    );
  }

  function roleChangeCard(u) {
    const select = h('select', { 'aria-label': 'Role' });
    ['member', 'support', 'admin'].forEach(function (r) {
      select.appendChild(h('option', { value: r, selected: r === u.role, text: r }));
    });
    const reason = h('input', { type: 'text', maxlength: '300', placeholder: 'Why this is changing' });
    const reasonField = ui.field('Reason', reason, 'At least 10 characters, recorded in the audit log.');
    const problem = h('div.notice.err', { hidden: true, role: 'alert' });

    const apply = ui.actionButton('Change role', 'danger', async function () {
      problem.hidden = true;
      reasonField.setError(null);
      if (select.value === u.role) { problem.textContent = 'That is already their role.'; problem.hidden = false; return; }
      const ok = await NOVA.confirm({
        title: 'Change role to ' + select.value + '?',
        body: u.email + ' becomes a ' + select.value + '.',
        consequence: 'Every session they hold ends immediately and they are told about the change.',
        confirmLabel: 'Change it', danger: true
      });
      if (!ok) return;
      try {
        const out = await api.post('/api/admin/users/' + encodeURIComponent(u.id) + '/role',
          { role: select.value, reason: reason.value.trim() });
        NOVA.toast('Role changed from ' + out.from + ' to ' + out.to + '.', 'ok', 5000);
        NOVA.router.render();
      } catch (err) {
        if (err.field === 'reason') { reasonField.setError(err.message); return; }
        problem.textContent = err.message;
        problem.hidden = false;
      }
    });

    return h('section.card', {},
      h('h2', { text: 'Role' }),
      h('p.small.muted', { style: { 'margin-bottom': '12px' } },
        'You cannot change your own role in either direction, and the last admin cannot be demoted. '
          + 'Promoting yourself would defeat the point of having roles; demoting yourself is how everyone gets locked out.'),
      problem, ui.field('New role', select).wrap, reasonField.wrap, h('div.btn-row', {}, apply)
    );
  }

  async function adminAuditView(ctx) {
    NOVA.shell.busy();
    const action = (ctx && ctx.query && ctx.query.action) || '';
    const [audit, access] = await Promise.all([
      api.get('/api/admin/audit' + api.qs({ limit: 200, action: action })),
      api.get('/api/admin/audit/access')
    ]);

    const head = NOVA.shell.head({
      eyebrow: 'Staff', title: 'Audit trail',
      lede: audit.entries.length + ' entries shown.',
      back: '#/admin'
    });

    const filter = h('input', { type: 'search', value: action, placeholder: 'e.g. admin.user_inspect', 'aria-label': 'Filter by action' });
    let timer = null;
    filter.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        NOVA.router.go('/admin/audit' + api.qs({ action: filter.value.trim() }));
      }, 320);
    });

    const rows = h('tbody');
    audit.entries.forEach(function (e) {
      rows.appendChild(h('tr', {},
        h('td', { text: fmt.dateTime(e.at) }),
        h('td', { text: e.action }),
        h('td', { text: e.actorUserId || 'system' }),
        h('td', { text: e.targetId || '' }),
        h('td', { text: e.meta ? JSON.stringify(e.meta) : '' })
      ));
    });

    NOVA.shell.mount(head,
      h('div.grid.metrics', {},
        ui.metric('Staff actions', access.count, 'in the last 200'),
        ui.metric('Inspections', access.inspections, 'break-glass uses'),
        ui.metric('Denials', access.denials, 'refused attempts'),
        ui.metric('Shown', audit.entries.length, 'entries')
      ),
      h('div', { style: { height: '16px' } }),
      h('div.card', {}, ui.field('Filter by action', filter).wrap,
        h('p.tiny.muted', { text: audit.note })),
      h('section.card.flush', {},
        ui.scrollBox('Audit log',
          h('table.data', {},
            h('thead', {}, h('tr', {},
              // Five columns of dense data: the header association is the only thing that
              // makes a row navigable cell by cell.
              h('th', { scope: 'col', text: 'When' }), h('th', { scope: 'col', text: 'Action' }),
              h('th', { scope: 'col', text: 'Actor' }),
              h('th', { scope: 'col', text: 'Target' }), h('th', { scope: 'col', text: 'Detail' }))),
            rows))));
  }

  async function adminConflictsView() {
    NOVA.shell.busy();
    const data = await api.get('/api/admin/data-conflicts');

    const head = NOVA.shell.head({
      eyebrow: 'Staff', title: 'Published data conflicts',
      lede: data.conflicts.length + ' open, ' + data.high + ' where the number in the syringe would differ.',
      back: '#/admin'
    });

    /* These are not bugs in this app and not opinions. They are two live
       NovaPeptides pages disagreeing about a vial strength, which is how
       someone ends up drawing twice what they meant to. */
    const intro = h('div.notice.warn', {},
      h('strong', { text: 'These need a ruling, not a fix in code. ' }),
      data.resolution
    );

    const list = h('div.stack');
    data.conflicts.forEach(function (x) {
      list.appendChild(h('section.card', {},
        h('div.row', { style: { 'justify-content': 'space-between', 'margin-bottom': '6px' } },
          h('h2', { text: x.subject }),
          ui.pill(x.severity, x.severity === 'high' ? 'err' : (x.severity === 'medium' ? 'warn' : ''))
        ),
        h('p.small', { text: x.detail }),
        h('p.small.strong', { style: { 'margin-top': '10px' }, text: x.consequence }),
        h('p.tiny.muted', { style: { 'margin-top': '10px' }, text: 'Sources: ' + (x.sources || []).join(' · ') }),
        h('p.tiny.mono.muted', { text: x.id })
      ));
    });

    NOVA.shell.mount(head, intro, list);
  }

  /* The one staff screen built from what members wrote down, and the only one where the
     absence of a figure is as informative as its presence. A withheld row is drawn as a
     row, with its reason, rather than hidden: a table that silently skips the thin weeks
     reads as a complete series with a suspicious shape, and someone will eventually go
     looking for the missing data instead of understanding that it was never offered. */
  function scaleTable(scales) {
    const body = h('tbody');
    /* The same vocabulary the member answered against, poles and all, rather than a
       capitalised key. Without the anchors, "Soreness 4" reads as a good score to anyone
       who has not filled the form in themselves, and the person reading this screen is by
       definition not the person who filled it in. */
    NOVA.progress.SCALES.forEach(function (def) {
      const s = scales[def.key] || { reported: false, reason: 'Not calculated.' };
      const name = h('th', { scope: 'row' },
        h('span', { text: def.label }),
        h('span.scale-poles.muted', { text: '1 ' + def.low.toLowerCase() + ', 5 ' + def.high.toLowerCase() })
      );
      if (!s.reported) {
        body.appendChild(h('tr', {}, name,
          h('td', { colspan: '4' }, h('span.small.muted', { text: s.reason }))
        ));
        return;
      }
      body.appendChild(h('tr', {}, name,
        h('td', { text: String(s.median) }),
        h('td', { text: String(s.mean) }),
        h('td', { text: String(s.responses) }),
        h('td', { text: String(s.members) })
      ));
    });
    return h('table.data', {},
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col', text: 'Scale' }),
        h('th', { scope: 'col', text: 'Median' }),
        h('th', { scope: 'col', text: 'Mean' }),
        h('th', { scope: 'col', text: 'Answers' }),
        h('th', { scope: 'col', text: 'Members' })
      )),
      body);
  }

  function cohortCard(title, report, lede) {
    const card = h('section.card', {}, h('h2', { text: title }));
    if (lede) card.appendChild(h('p.small.muted', { text: lede }));
    card.appendChild(h('p.small.muted', {
      text: fmt.plural(report.totals.membersWithCheckins, 'member') + ' · '
        + fmt.plural(report.totals.checkins, 'check-in') + ' · '
        + fmt.plural(report.totals.weeksCovered, 'week')
    }));
    card.appendChild(ui.scrollBox(title + ' scales', scaleTable(report.scales)));
    return card;
  }

  async function adminCohortView() {
    NOVA.shell.busy();
    const data = await api.get('/api/admin/checkins/aggregate');
    const overall = data.overall;

    const head = NOVA.shell.head({
      eyebrow: 'Staff', title: 'Check-in statistics',
      lede: 'Counted across accounts and attributable to none.',
      back: '#/admin'
    });

    /* Said at the top of the screen rather than at the bottom, because the reason someone
       opens this page is to find something out, and the shape of the answer they are about
       to get changes what they should conclude from it. */
    const intro = h('div.notice.info', {},
      h('strong', { text: 'Nobody is named here, and nobody can be. ' }),
      'Check-ins are stripped of the account they came from before any of this is worked out. '
        + 'Anything drawn from fewer than ' + overall.minimumCohort
        + ' members is withheld rather than rounded, and the notes and side-effect boxes are counted without being read.'
    );

    const metrics = h('div.grid.metrics', {},
      ui.metric('Members', overall.totals.membersWithCheckins, 'have checked in'),
      ui.metric('Check-ins', overall.totals.checkins, 'all time'),
      ui.metric('Weeks', overall.totals.weeksCovered, 'with any answer')
    );

    const weekBody = h('tbody');
    overall.weeks.slice(-12).reverse().forEach(function (w) {
      weekBody.appendChild(h('tr', {},
        h('th', { scope: 'row', text: fmt.date(w.weekStart) }),
        w.reported
          ? h('td', { text: fmt.plural(w.members, 'member') + ' · ' + fmt.plural(w.checkins, 'check-in') })
          : h('td', {}, h('span.small.muted', { text: w.reason })),
        w.reported && w.scales.energy.reported
          ? h('td', { text: 'Energy ' + w.scales.energy.median + ' · Sleep ' + w.scales.sleep.median + ' · Mood ' + w.scales.mood.median })
          : h('td', {}, h('span.small.muted', { text: 'Withheld' }))
      ));
    });

    const weeks = h('section.card', {},
      h('h2', { text: 'By week' }),
      h('p.small.muted', { text: 'Most recent twelve weeks that have any answers at all, newest first.' }),
      overall.weeks.length
        ? ui.scrollBox('Weekly medians', h('table.data', {},
          h('thead', {}, h('tr', {},
            h('th', { scope: 'col', text: 'Week' }),
            h('th', { scope: 'col', text: 'Volume' }),
            h('th', { scope: 'col', text: 'Medians' })
          )), weekBody))
        : ui.empty('progress', 'No weeks yet', 'Nobody has filled in a check-in.')
    );

    const ft = overall.freeText;
    const freeText = h('section.card', {},
      h('h2', { text: 'Notes and side effects' }),
      ft.reported
        ? h('div.grid.metrics', {},
          ui.metric('Side effects', ft.checkinsMentioningSideEffects, 'check-ins mentioned something'),
          ui.metric('People', ft.membersMentioningSideEffects, 'distinct members'),
          ui.metric('Notes', ft.checkinsWithANote, 'check-ins had a note')
        )
        : h('p.small.muted', { text: ft.reason }),
      adminNote(ft.reported ? ft.note : 'The text of a note or a side-effect box is never available to any role.')
    );

    const goals = h('div.stack');
    (data.byGoal || []).forEach(function (g) {
      goals.appendChild(cohortCard(g.goal, g,
        'Members who picked this as one of the things they are tracking for.'));
    });

    /* The heading and its rule are shown whether or not any goal cleared the floor. If the
       whole section vanished when nothing qualified, the screen would read as though
       nobody had picked a goal, which is a claim this endpoint is in no position to make
       and the opposite of what is usually true early on. */
    const goalHead = h('section.card', {},
      h('h2', { text: 'By what people are tracking for' }),
      h('p.small.muted', { text: data.byGoalNote }),
      (data.byGoal || []).length ? null
        : h('p.small.muted', { text: 'No goal has reached that yet, so none is named below.' })
    );

    NOVA.shell.mount(head, intro, metrics,
      h('div', { style: { height: '16px' } }),
      cohortCard('All members', overall, null),
      weeks, freeText,
      goalHead,
      goals,
      h('section.card', {},
        h('p.small.muted', { text: 'Withheld from this screen: ' + data.withheld.join(', ') + '.' }),
        data.coverage.truncated ? h('div.notice.warn', { text: data.coverage.truncated }) : null,
        adminNote(data.recorded)
      )
    );
  }

  async function adminSystemView() {
    NOVA.shell.busy();
    const s = await api.get('/api/admin/system');

    const head = NOVA.shell.head({ eyebrow: 'Staff', title: 'System', back: '#/admin' });

    const out = h('div.stack');

    /* The single most important thing on this screen. The file driver has no
       row level security and no encryption at rest. If it is live with real
       accounts on it, that is an incident, not a note. */
    if (s.database.warning) {
      out.appendChild(h('div.notice.err', {}, h('strong', { text: 'Development driver active. ' }), s.database.warning));
    }

    out.appendChild(h('section.card', {},
      h('h2', { text: 'Database' }),
      ui.scrollBox('Database', h('table.data', {}, h('tbody', {},
        factRow('Driver', s.database.driver),
        factRow('Healthy', s.database.healthy ? 'yes' : 'no')
      )))));

    const integ = h('tbody');
    Object.keys(s.integrations).forEach(function (k) {
      const v = s.integrations[k];
      integ.appendChild(h('tr', {},
        h('th', { text: k, scope: 'row' }),
        h('td', {}, ui.pill(v.configured ? 'configured' : 'not configured', v.configured ? 'ok' : 'warn')),
        h('td', { text: v.model || (v.keyed === true ? 'API key set' : (v.keyed === false ? 'no API key, rate limited' : '')) })
      ));
    });

    out.appendChild(h('section.card', {},
      h('h2', { text: 'Integrations' }),
      ui.scrollBox('Integrations', h('table.data', {}, integ)),
      adminNote('An upstream that is not configured is reported as unavailable to the user rather than quietly returning nothing.')
    ));

    // Only variables something in the codebase actually reads are listed. A status row
    // for a variable no code path consults tells an operator they have configured
    // something when they have configured nothing, which is worse than no row at all.
    const envCard = h('section.card', {},
      h('h2', { text: 'Environment' }),
      ui.scrollBox('Environment', h('table.data', {}, h('tbody', {},
        factRow('NODE_ENV', s.environment.nodeEnv),
        /* Labelled by what it is rather than by the variable that may or may not carry
           it. On a self-provisioning deployment the secret is stable and stored in the
           database while SESSION_SECRET is deliberately absent, so a row headed
           SESSION_SECRET reading NOT SET described a fault that did not exist. The
           source is shown beside it so an operator can see where the value came from. */
        factRow('Session secret', s.environment.sessionSecretSet
          ? ('stable, from the ' + (s.environment.sessionSecretSource === 'database'
              ? 'database' : 'environment'))
          : 'NOT STABLE, regenerated each boot'),
        factRow('Uptime', fmt.plural(Math.round(s.process.uptimeSeconds / 60), 'minute')),
        factRow('Node', s.process.nodeVersion),
        factRow('Memory', s.process.memoryMb + ' MB')
      ))));
    if (s.environment.sessionSecretWarning) {
      /* The heading used to read "Sessions will not survive a restart", which was simply
         untrue: sessions are database rows and do not depend on this secret at all. The
         heading now names the thing that genuinely degrades. */
      envCard.appendChild(h('div.notice.warn', {}, h('strong', { text: 'Audit IP hashes will not match across a restart. ' }), s.environment.sessionSecretWarning));
    }
    envCard.appendChild(adminNote(s.environment.note));
    out.appendChild(envCard);

    NOVA.shell.mount(head, out);
  }

  /* ----------------------------------------------------------------- export */

  NOVA.views = NOVA.views || {};
  NOVA.views.settings = settingsView;
  NOVA.views.profile = profileView;
  NOVA.views.health = healthView;
  NOVA.views.security = securityView;
  NOVA.views.reminders = remindersView;
  NOVA.views.notifications = notificationsView;
  NOVA.views.privacy = privacyView;
  NOVA.views.reorder = reorderView;
  NOVA.views.admin = adminView;
  NOVA.views.adminUsers = adminUsersView;
  NOVA.views.adminUser = adminUserView;
  NOVA.views.adminAudit = adminAuditView;
  NOVA.views.adminConflicts = adminConflictsView;
  NOVA.views.adminCohort = adminCohortView;
  NOVA.views.adminSystem = adminSystemView;

  NOVA.settings = { NOT_BUILT: NOT_BUILT, linkRow: linkRow };

})(window.NOVA);
