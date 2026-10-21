// Profile, onboarding, the optional health questionnaire, data export and deletion.
'use strict';

const auth = require('../auth');
const db = require('../db');
const v = require('../lib/validate');
const calc = require('../lib/calc');
const purge = require('../lib/purge');
const notify = require('../notify').notify;

// The questionnaire is optional in the strong sense: every question can be skipped, the
// app works fully without it, and answering costs the user nothing they cannot undo.
// Questions that would collect a clinical diagnosis are deliberately NOT here. Asking
// "do you have diabetes" turns the tracker into something that looks like it is making a
// clinical judgement, and the answer would sit in the database forever as sensitive
// information we have no use for.
const QUESTIONS = [
  /* The only multi-answer question in the set, and it is multi-answer because the single
     answer it used to take was a false choice. Almost nobody running peptides is running
     them for one reason: skin and hair alongside weight loss alongside recovery is the
     ordinary case, not the exotic one. Forcing a pick meant the stored answer was whatever
     the user happened to tap first, which is worse than no answer, because a wrong answer
     gets believed.

     `exclusive` names the option that cannot be combined with the others. It is data
     rather than a rule written into a screen, because two screens ask this question and
     both have to enforce it identically or they will disagree about what they stored. */
  { key: 'primaryGoal', type: 'multi', label: 'What are you mainly tracking for?',
    note: 'Pick as many as apply. Most people have more than one reason.',
    exclusive: 'Prefer not to say',
    options: ['Weight loss', 'Recovery and repair', 'Body composition', 'Skin and hair', 'Energy and sleep', 'Longevity', 'Something else', 'Prefer not to say'] },
  { key: 'experience', type: 'choice', label: 'How familiar are you with peptides?',
    options: ['First time', 'Some experience', 'Very experienced', 'Prefer not to say'] },
  { key: 'trackingStyle', type: 'choice', label: 'How much detail do you want to log?',
    options: ['Just the basics', 'Doses plus how I feel', 'Everything, including measurements'] },
  /* The note is not optional decoration. Answering Yes here records a preference and
     nothing else: there is no push service and no email provider wired into this app, so
     no reminder can be delivered by any route. Asking the question during setup without
     saying so is a promise of a notification that will never arrive, and the person most
     likely to rely on it is the one answering Yes on their first day. The settings screen
     has said this plainly since it was built; the question that creates the expectation
     had not. */
  { key: 'remindersWanted', type: 'choice', label: 'Do you want dose reminders?',
    options: ['Yes', 'No', 'Decide later'],
    note: 'Worth knowing now: nothing can send you a reminder yet. There is no push or email delivery built into this app, so answering Yes records the preference for later rather than switching anything on. Set your own phone alarm if you need prompting today.' },
  { key: 'weeklyCheckin', type: 'choice', label: 'Would a weekly check-in be useful?',
    options: ['Yes', 'No'],
    note: 'The check-in is a screen you visit, not something that chases you.' },
  { key: 'underCare', type: 'choice', label: 'Are you working with a doctor or clinician on this?',
    options: ['Yes', 'No', 'Prefer not to say'],
    // The old note here said this "only changes the wording of reminders", which is a
    // non sequitur on a question about clinical care and left the real reassurance unsaid.
    note: 'Asked so the app can word things sensibly. It is never used to make a recommendation, and it is never shared.' }
];

module.exports = function (route) {

  // ---------------------------------------------------------------- profile
  route('GET', '/api/profile', 'user', async function (c) {
    const profile = (await db.docs.list('profiles', c.ctx.id, { limit: 1 }))[0] || null;
    const answers = await db.docs.list('health_answers', c.ctx.id, { limit: 50 });
    // The timezone lives on the user row rather than the profile document, but it belongs
    // on this screen: it decides which day the tracker thinks you are having, so it has to
    // be something the user can see and correct rather than whatever their browser said
    // once at signup. `today` is returned alongside so the setting can be shown with its
    // consequence next to it instead of as an abstract string.
    c.json(200, {
      profile: profile, questions: QUESTIONS, answers: answers,
      timezone: c.ctx.timezone || null, today: c.today
    });
  });

  route('PUT', '/api/profile', 'user', async function (c) {
    const patch = {};
    if ('displayName' in c.body) patch.displayName = v.str(c.body.displayName, 'displayName', { max: 60 });
    /* `unitSystem` used to be accepted here, validated against metric/imperial, and
       written to the profile. Nothing in the codebase ever read it back. Every weight,
       height and waist figure in the app is kg and cm at every layer: the field labels,
       the validation bounds, the charts and the stored records. Setting it to imperial
       changed one row in the database and not one number on any screen.

       The settings screen already tells the user, in the list of things not built, that
       no unit switch is offered. Leaving the field on the API contradicted that in the
       one direction that matters: an endpoint that accepts a preference and returns 200
       has told the caller it was applied. Removed rather than implemented, because
       implementing it means converting at every display site and at every input bound,
       and shipping a half-converted app is worse than an honest kg-only one.

       Not in the allow-list means dropped, not rejected, so an old client sending it
       gets a normal 200 for the rest of its patch. */
    if ('heightCm' in c.body) patch.heightCm = v.num(c.body.heightCm, 'heightCm', { optional: true, min: 60, max: 260 });
    /* c.today, not the server clock. Both this bound and the age gate below used
       new Date().getFullYear(), which is the container's year, and on Railway the
       container is UTC. For the first ten hours of a Brisbane 1 January the container is
       still on 31 December, so the user is computed a year younger than they are: someone
       who turned 18 that day is refused, and the birth year they were born in is rejected
       as being in the future. c.today is already resolved once per request from the
       timezone on their account precisely so date arithmetic does not have to guess. */
    const thisYear = Number(c.today.slice(0, 4));
    if ('birthYear' in c.body) patch.birthYear = v.num(c.body.birthYear, 'birthYear', { optional: true, min: 1900, max: thisYear, integer: true });
    if ('startWeekOn' in c.body) patch.startWeekOn = v.oneOf(c.body.startWeekOn, 'startWeekOn', ['monday', 'sunday']);
    if ('shareProgressPublicly' in c.body) patch.shareProgressPublicly = v.bool(c.body.shareProgressPublicly, 'shareProgressPublicly');

    // Age gate. Under-18 accounts are not accepted: the content is about substances that
    // are prescription-only or unapproved, and a minor cannot meaningfully consent to
    // storing health information.
    if (patch.birthYear && (thisYear - patch.birthYear) < 18) {
      return c.fail(403, 'age_restricted', 'This tracker is for adults only.');
    }

    // Timezone is stored on the user row, not the profile document, because auth and the
    // request context need it before any profile is loaded. Rejected rather than quietly
    // ignored when it is not a zone the runtime knows: a silent fallback here would leave
    // someone believing they had fixed their dates when they had not.
    let timezone = null;
    if ('timezone' in c.body) {
      timezone = v.str(c.body.timezone, 'timezone', { max: 60 });
      if (!calc.isValidTimezone(timezone)) {
        return c.fail(400, 'invalid_timezone', 'That is not a timezone this server recognises.', { field: 'timezone' });
      }
    }

    if (patch.displayName) await auth.updateUser(c.ctx.id, { display_name: patch.displayName });
    if (timezone) await auth.updateUser(c.ctx.id, { timezone: timezone });

    const existing = (await db.docs.list('profiles', c.ctx.id, { limit: 1 }))[0];
    const saved = existing
      ? await db.docs.update('profiles', c.ctx.id, existing.id, patch)
      : await db.docs.insert('profiles', c.ctx.id, Object.assign({ createdAt: new Date().toISOString() }, patch));

    c.json(200, { profile: saved });
  });

  // -------------------------------------------------------------- onboarding
  route('POST', '/api/onboarding', 'user', async function (c) {
    const path = v.oneOf(c.body.path, 'path', ['known', 'explore']);
    const answers = c.body.answers && typeof c.body.answers === 'object' ? c.body.answers : {};

    // Allow-list against the question set. An unrecognised key is dropped, not stored.
    const clean = {};
    QUESTIONS.forEach(function (q) {
      const raw = answers[q.key];
      if (raw === undefined || raw === null || raw === '') return;

      /* A multi question stores a list, and the list is rebuilt here rather than trusted.
         A client that sends one string still works, which is what a client written against
         the old contract does and what the stored answers from before this question went
         multi look like. Unknown options are dropped exactly as they are for a single
         answer, duplicates collapse, and the result is re-sorted into declared order so the
         stored value does not depend on the order somebody tapped.

         The exclusive option is applied last and wins outright. The client already refuses
         to combine it, but a client is not where a rule about what the database may contain
         gets to live. */
      if (q.type === 'multi') {
        const list = Array.isArray(raw) ? raw : [raw];
        if (list.length > q.options.length) return;
        const picked = [];
        list.forEach(function (item) {
          if (typeof item !== 'string') return;
          const val = v.str(item, q.key, { max: 120 });
          if (q.options.indexOf(val) === -1) return;
          if (picked.indexOf(val) === -1) picked.push(val);
        });
        if (!picked.length) return;
        if (q.exclusive && picked.indexOf(q.exclusive) !== -1) { clean[q.key] = [q.exclusive]; return; }
        clean[q.key] = q.options.filter(function (o) { return picked.indexOf(o) !== -1; });
        return;
      }

      const val = v.str(raw, q.key, { max: 120 });
      if (q.options && q.options.indexOf(val) === -1) return;
      clean[q.key] = val;
    });

    for (const key of Object.keys(clean)) {
      await db.docs.upsert('health_answers', c.ctx.id, ['key'], { key: key, value: clean[key], answeredAt: new Date().toISOString() });
    }

    const existing = (await db.docs.list('profiles', c.ctx.id, { limit: 1 }))[0];
    const patch = {
      onboardingPath: path,
      onboardedAt: new Date().toISOString(),
      remindersWanted: clean.remindersWanted === 'Yes',
      weeklyCheckin: clean.weeklyCheckin !== 'No'
    };
    const profile = existing
      ? await db.docs.update('profiles', c.ctx.id, existing.id, patch)
      : await db.docs.insert('profiles', c.ctx.id, patch);

    await auth.audit(c.ctx.id, 'profile.onboarded', 'user', c.ctx.id, { path: path }, c.ipHash);
    c.json(200, { profile: profile, answers: clean });
  });

  route('DELETE', '/api/onboarding/answers/:key', 'user', async function (c) {
    const rows = await db.docs.list('health_answers', c.ctx.id, { where: { key: c.params.key }, limit: 1 });
    if (rows.length) await db.docs.remove('health_answers', c.ctx.id, rows[0].id);
    c.json(200, { status: 'ok' });
  });

  // --------------------------------------------------------------- reminders
  route('GET', '/api/reminders', 'user', async function (c) {
    c.json(200, { reminders: await db.docs.list('reminders', c.ctx.id, { limit: 50 }) });
  });

  route('POST', '/api/reminders', 'user', async function (c) {
    const kind = v.oneOf(c.body.kind, 'kind', ['dose', 'checkin', 'vial_low', 'measurement']);
    const timeLocal = v.str(c.body.timeLocal, 'timeLocal', { pattern: /^([01]\d|2[0-3]):[0-5]\d$/ });
    const cycleId = v.str(c.body.cycleId, 'cycleId', { optional: true, max: 60 });
    const enabled = v.bool(c.body.enabled, 'enabled', { optional: true, default: true });
    const saved = await db.docs.insert('reminders', c.ctx.id, {
      kind: kind, timeLocal: timeLocal, cycleId: cycleId, enabled: enabled
    });
    c.json(201, { reminder: saved });
  });

  route('PATCH', '/api/reminders/:id', 'user', async function (c) {
    const patch = {};
    if ('enabled' in c.body) patch.enabled = v.bool(c.body.enabled, 'enabled');
    if ('timeLocal' in c.body) patch.timeLocal = v.str(c.body.timeLocal, 'timeLocal', { pattern: /^([01]\d|2[0-3]):[0-5]\d$/ });
    const saved = await db.docs.update('reminders', c.ctx.id, c.params.id, patch);
    if (!saved) return c.fail(404, 'not_found', 'No such reminder.');
    c.json(200, { reminder: saved });
  });

  route('DELETE', '/api/reminders/:id', 'user', async function (c) {
    const ok = await db.docs.remove('reminders', c.ctx.id, c.params.id);
    c.json(ok ? 200 : 404, ok ? { status: 'ok' } : { error: 'not_found' });
  });

  // ----------------------------------------------------------- notifications
  route('GET', '/api/notifications', 'user', async function (c) {
    const rows = await db.docs.list('notifications', c.ctx.id, { limit: 100 });
    c.json(200, { notifications: rows, unread: rows.filter(function (n) { return !n.readAt; }).length });
  });

  route('POST', '/api/notifications/read', 'user', async function (c) {
    const rows = await db.docs.list('notifications', c.ctx.id, { limit: 200 });
    const now = new Date().toISOString();
    for (const n of rows) { if (!n.readAt) await db.docs.update('notifications', c.ctx.id, n.id, { readAt: now }); }
    c.json(200, { status: 'ok' });
  });

  // ------------------------------------------------------------ data export
  // Everything the account holds, in one JSON document, on demand. Australian Privacy
  // Principle 12 gives an individual the right to their own personal information; this
  // is that right implemented rather than described in a policy page.
  route('GET', '/api/account/export', 'user', async function (c) {
    const out = { exportedAt: new Date().toISOString(), account: { email: c.ctx.email, displayName: c.ctx.displayName, timezone: c.ctx.timezone, createdAt: c.ctx.createdAt } };
    for (const table of db.DOC_TABLES) {
      /* listAll, not list.

         list() caps at PAGE_MAX (2000) and returns no count, cursor or hasMore, so a
         truncated export was indistinguishable from a complete one — the file simply
         stopped, with the app still calling it "everything stored against the account".
         A user twice-daily for three years crosses 2000 doses, so the people most likely
         to exercise this right are the ones it silently failed. Worse for anyone
         exporting before deleting, since the purge that follows is not capped and does
         take the rest.

         db.js documents this exact hazard and provides listAll as the answer; purge.js
         already pages to completion, so the two halves of the same promise disagreed.
         listAll forces ascending itself, which is the order this wanted anyway. */
      out[table] = await db.docs.listAll(table, c.ctx.id, {});
    }
    await auth.audit(c.ctx.id, 'account.exported', 'user', c.ctx.id, {}, c.ipHash);
    /* The member hears about it too, not just the audit log they cannot read.

       This response is the entire account in one file: every dose, note, measurement,
       check-in and conversation. If a session is ever taken over, this endpoint is how
       the data leaves, and it leaves in a single quiet request. The notice is the only
       trace the owner gets, and it is what makes "someone signed in as me" discoverable
       instead of invisible.

       Counted from `out` rather than guessed, so the notice can say how much went. */
    await notify(c.ctx.id, 'data_exported', {
      records: Object.keys(out).reduce(function (n, k) {
        return n + (Array.isArray(out[k]) ? out[k].length : 0);
      }, 0)
    });
    c.json(200, out, {
      'Content-Disposition': 'attachment; filename="nova-tracker-export-' + c.today + '.json"'
    });
  }, { max: 5, windowMs: 60 * 60000 });

  // ---------------------------------------------------------- account delete
  // Two steps on purpose. The first schedules deletion and signs the user out; the
  // second, only available during the grace window, cancels it. Immediate irreversible
  // destruction of someone's health log on a single click is a worse default than a
  // 30 day window they are told about.
  route('POST', '/api/account/delete', 'user', async function (c) {
    const confirm = v.str(c.body.confirmEmail, 'confirmEmail', { max: 254 });
    if (confirm.toLowerCase() !== String(c.ctx.email).toLowerCase()) {
      return c.fail(400, 'confirm_mismatch', 'Type your email address exactly to confirm.');
    }
    const now = new Date();
    const purge = new Date(now.getTime() + 30 * 86400000);
    await auth.updateUser(c.ctx.id, { deleted_at: now.toISOString(), purge_after: purge.toISOString() });
    await auth.revokeAllSessions(c.ctx.id, null);
    await auth.audit(c.ctx.id, 'account.delete_scheduled', 'user', c.ctx.id, { purgeAfter: purge.toISOString() }, c.ipHash);
    /* Written before the sessions are torn down, so it is waiting in the feed when the
       owner signs back in. That sign-in is exactly how the deletion gets cancelled, and
       an owner who did not ask for this needs the date in front of them at that moment. */
    await notify(c.ctx.id, 'delete_scheduled', { on: purge.toISOString().slice(0, 10) });
    c.json(200, {
      status: 'scheduled',
      purgeAfter: purge.toISOString(),
      message: 'Your account is scheduled for deletion. Sign in again within 30 days to cancel it. After that everything is removed permanently.'
    }, {
      'Set-Cookie': [auth.clearCookie(auth.SESSION_COOKIE, c.req), auth.clearCookie(auth.CSRF_COOKIE, c.req)]
    });
  }, { max: 5, windowMs: 60 * 60000 });

  // Immediate hard delete, for a user who does not want the grace window.
  route('POST', '/api/account/delete-now', 'user', async function (c) {
    const confirm = v.str(c.body.confirmEmail, 'confirmEmail', { max: 254 });
    if (confirm.toLowerCase() !== String(c.ctx.email).toLowerCase()) {
      return c.fail(400, 'confirm_mismatch', 'Type your email address exactly to confirm.');
    }
    const userId = c.ctx.id;
    /* Same code path the scheduled purge uses, so the two cannot drift apart into
       destroying different sets of tables. See api/lib/purge.js.

       purge_after is stamped alongside deleted_at rather than left to purgeUser, and the two
       lines below are the entire reason. If the process dies between them, this account is
       marked deleted with a null purge_after, and the sweeper's query is `deleted_at IS NOT
       NULL AND purge_after IS NOT NULL AND purge_after <= now` (purge.js:41). Null never
       matches, so nothing ever collects it. auth.js:206 reads the same field the other way
       and returns false for a null, so the owner cannot cancel it either.

       The result is the worst of both: the person is locked out and told their data is gone,
       and their health log sits in the database forever with nothing scheduled to remove it.
       Stamping it here means a crash at the wrong moment costs one sweep interval instead of
       being permanent, because the row now looks exactly like a grace period that has already
       expired, which is what it is. */
    const now = new Date().toISOString();
    await auth.updateUser(userId, { deleted_at: now, purge_after: now });
    await purge.purgeUser(userId);
    await auth.audit(null, 'account.deleted_immediately', 'user', userId, {}, c.ipHash);
    c.json(200, { status: 'deleted', message: 'Your account and every record in it have been removed.' }, {
      'Set-Cookie': [auth.clearCookie(auth.SESSION_COOKIE, c.req), auth.clearCookie(auth.CSRF_COOKIE, c.req)]
    });
  }, { max: 3, windowMs: 60 * 60000 });
};

module.exports.QUESTIONS = QUESTIONS;
