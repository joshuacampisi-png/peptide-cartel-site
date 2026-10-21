// Cycles and vials.
//
// A "cycle" is one peptide being tracked over a date range at a schedule. A user can run
// several at once; the timeline handles overlap. A "vial" is the physical thing, tied to
// a cycle, holding the reconstitution details and how much is left.
'use strict';

const db = require('../db');
const auth = require('../auth');
const v = require('../lib/validate');
const calc = require('../lib/calc');
const cat = require('../lib/catalogue');
const mix = require('../lib/mix');

const STATUSES = ['planned', 'active', 'paused', 'completed', 'abandoned'];

/* Mirrors COLOURS in tracker/core.js, which carries the note on why there are seven of
   these and not eight. Kept as a named constant rather than inline in the validator so
   that the validator and the auto-assignment below cannot drift apart: if one of them
   ever learns about an eighth colour, both do. Order matters, because it is the
   tie-break when the histogram below is level. */
const COLOURS = ['green', 'teal', 'amber', 'violet', 'rose', 'slate', 'olive'];

/* Which colour a new cycle gets when the client does not ask for one.

   It used to be `'green'`, unconditionally, and the create form pre-selected the first
   swatch, so both ends agreed on the same wrong answer and every cycle in an account came
   out the same colour. On an eight-pen account that was measured as eight greens, while
   the calendar legend on the next screen read "the colour is whichever cycle it belongs
   to, so your marks will not all be green". The app was contradicting its own copy.

   Least-used-wins rather than round-robin on the count, because cycles get deleted: with
   round-robin, deleting the second of three cycles makes the fourth collide with the
   third. Counting what is actually there re-uses the freed colour instead. Ties break by
   palette order, so the assignment is deterministic and the first cycle in a fresh
   account is still green. */
function nextColour(existing) {
  const used = {};
  COLOURS.forEach(function (name) { used[name] = 0; });
  existing.forEach(function (c) {
    if (c && Object.prototype.hasOwnProperty.call(used, c.colour)) used[c.colour] += 1;
  });
  let best = COLOURS[0];
  for (const name of COLOURS) {
    if (used[name] < used[best]) best = name;
  }
  return best;
}

function cycleFromBody(body, existing) {
  const out = existing ? {} : {};

  if (!existing || 'peptideKey' in body) {
    const key = v.str(body.peptideKey, 'peptideKey', { max: 60, optional: !!existing });
    if (key !== null) {
      // A custom entry is allowed, because the user may be tracking something the shop
      // does not sell. It is stored as `custom:<label>` so it is obvious in an export
      // that this row was not matched to the verified library.
      if (key.indexOf('custom:') !== 0 && !cat.get(key)) {
        throw new v.ValidationError('peptideKey', 'That peptide is not in the library. Use a custom entry if you are tracking something else.');
      }
      out.peptideKey = key;
    }
  }

  /* The label is genuinely optional and falls back to the compound's own name. The form
     has always said so ("Optional. Defaults to the compound name.") and only sends the
     field when it is non-empty, but this line used to read `optional: !!existing`, which is
     false on create: leaving the box alone hard-rejected the very first cycle with "label
     is required", pointing at a field the screen labels Optional. That is the main path a
     new user takes, and it failed closed.

     Because it was validated before the five fields below it, its error also masked
     theirs: a missing waterMl or a bad frequency came back as "label is required", naming
     a field that was not the problem. Defaulting here fixes both, since the validator can
     no longer throw on the way past. */
  if (!existing || 'label' in body) {
    const lbl = v.str(body.label, 'label', { max: 80, optional: true });
    if (lbl) out.label = lbl;
    else if (!existing) {
      const p = out.peptideKey && out.peptideKey.indexOf('custom:') !== 0 ? cat.get(out.peptideKey) : null;
      out.label = p ? p.name
        : (out.peptideKey ? String(out.peptideKey).replace(/^custom:/, '').trim() : '') || 'Untitled cycle';
    }
  }
  if (!existing || 'vialMg' in body) out.vialMg = v.num(body.vialMg, 'vialMg', { min: 0.01, max: 100000, optional: !!existing });
  if (!existing || 'waterMl' in body) out.waterMl = v.num(body.waterMl, 'waterMl', { min: 0.1, max: 50, optional: !!existing });
  if (!existing || 'doseMg' in body) out.doseMg = v.num(body.doseMg, 'doseMg', { min: 0.0001, max: 100000, optional: !!existing });
  if (!existing || 'frequency' in body) out.frequency = v.oneOf(body.frequency, 'frequency', Object.keys(calc.FREQUENCIES), { optional: !!existing });
  if (!existing || 'startDate' in body) out.startDate = v.date(body.startDate, 'startDate', { optional: !!existing });

  if ('endDate' in body) out.endDate = v.date(body.endDate, 'endDate', { optional: true });
  if ('daysOn' in body) out.daysOn = v.num(body.daysOn, 'daysOn', { optional: true, min: 0, max: 365, integer: true });
  if ('daysOff' in body) out.daysOff = v.num(body.daysOff, 'daysOff', { optional: true, min: 0, max: 365, integer: true });
  if ('status' in body) out.status = v.oneOf(body.status, 'status', STATUSES);
  if ('notes' in body) out.notes = v.note(body.notes, 'notes', 4000);
  if ('colour' in body) out.colour = v.oneOf(body.colour, 'colour', COLOURS);

  if (out.startDate && out.endDate && calc.daysBetween(out.startDate, out.endDate) < 0) {
    throw new v.ValidationError('endDate', 'The end date cannot be before the start date.');
  }
  return out;
}

// Derived view of a cycle: never stored, always recomputed, so a change to the maths
// cannot leave stale numbers behind in the database.
async function decorate(userId, cycle, todayISO) {
  const product = cycle.peptideKey && cycle.peptideKey.indexOf('custom:') !== 0 ? cat.get(cycle.peptideKey) : null;
  const perWeek = calc.dosesPerWeek(cycle.frequency);

  // listAll: this sum is the "used so far" figure on the cycle panel and it feeds the
  // run-out projection. Capped, it reported LESS drug used than the user had logged, which
  // is the one direction that matters — it makes a vial look fuller than it is. Measured
  // on a 5000-dose cycle: 500.00 mg reported against 1250.00 mg logged.
  const doses = await db.docs.listAll('doses', userId, { where: { cycleId: cycle.id } });
  const taken = doses.filter(function (d) { return d.status === 'taken'; });
  const usedMg = taken.reduce(function (sum, d) { return sum + (Number(d.doseMg) || 0); }, 0);

  const vials = await db.docs.list('vials', userId, { where: { cycleId: cycle.id }, limit: 50 });
  const openVial = vials.find(function (x) { return x.status === 'open'; }) || null;

  // One mix drives the click count, the concentration and the projection. See lib/mix.js
  // for why splitting them across the cycle and the vial is a dosing error, not an
  // inconsistency: the panel shows the vial's volumes, so the clicks must be the vial's too.
  // The third argument says whether a vial has ever existed for this cycle, which is what
  // separates "you have not opened one yet" from "the one you were using is finished" on
  // a screen that is otherwise about to show the planned mix as though it were measured.
  const current = mix.mixOf(cycle, openVial, vials.length > 0);
  const dose = calc.clicksForDose(current.vialMg, current.waterMl, cycle.doseMg);
  const projection = calc.vialProjection(
    current.vialMg, current.waterMl, cycle.doseMg, perWeek,
    openVial ? (openVial.usedMg || 0) : usedMg
  );

  // Adherence is over scheduled DOSES that have already passed, so a cycle that started
  // yesterday does not read as 0 per cent because of days it has not reached yet.
  //
  // Counting scheduled days and matching on distinct dates would score a twice-daily
  // cycle 100 per cent for a user taking one dose a day. The denominator has to be doses,
  // and the numerator has to be the taken rows themselves rather than the set of dates
  // they fall on.
  const nextDose = nextScheduled(cycle, todayISO);
  const scheduledDays = calc.scheduleBetween(cycle, cycle.startDate, todayISO, 2000);
  const slots = calc.slotsFor(cycle.frequency);
  const scheduledSoFar = scheduledDays.length * slots.length;
  const scheduledDaySet = new Set(scheduledDays);
  const hit = taken.filter(function (d) { return scheduledDaySet.has(d.date); }).length;

  return Object.assign({}, cycle, {
    product: product ? { key: product.key, name: product.name, category: product.category, evidence: cat.TIERS[product.evidence] } : null,
    frequencyLabel: (calc.frequency(cycle.frequency) || {}).label || cycle.frequency,
    // The dose slots this schedule has in a day, so the log form can ask which one is
    // being recorded instead of assuming the first and overwriting the other.
    slots: slots.map(function (s) { return { slot: s, label: calc.slotLabel(s) }; }),
    dosesPerWeek: perWeek,
    calc: dose,
    // The mix `calc` and `projection` were computed on. The client renders these
    // volumes rather than picking between cycle and vial itself, so there is no second
    // place where the two can be paired up wrongly.
    mix: current,
    dosesLogged: taken.length,
    usedMg: usedMg,
    vial: openVial,
    projection: projection,
    /* Counted from the next scheduled dose, not from today.

       projection.daysRemaining is the span from the first remaining dose to the last, so
       it has to be laid down starting at the first remaining dose. Anchoring it to today
       loses a day whenever today's dose is already logged and spent, and on an
       every-other-day or weekly schedule it loses the rest of the gap too. Falls back to
       today for a cycle with no next dose (completed, or paused with no end), where the
       run-out date is an estimate about a schedule that is not currently running.

       Withheld once there is nothing left to draw. A vial with no full dose in it was
       reporting "out around" the date of the next scheduled dose, which is a date in the
       future, so an empty vial read as one that lasts until Wednesday. That is the number
       people reorder against and it was pointing the wrong way. There is no honest date to
       give here: the vial did not run out on the day the next dose falls due, it has run
       out already. So the field goes empty and the screens say what is true instead.

       Keyed on dosesRemaining rather than remainingMg, because a remainder too small to
       draw a full dose from is out of doses while still holding liquid, and it is doses
       the person is counting. */
    runsOutOn: projection && projection.daysRemaining !== null && projection.dosesRemaining > 0
      ? calc.addDays(nextDose || todayISO, projection.daysRemaining) : null,
    // Capped at 100. Extra as-and-when doses on a scheduled day are real and are counted
    // elsewhere, but "112 per cent adherent" is not a number that means anything.
    adherence: scheduledSoFar ? Math.min(100, Math.round((hit / scheduledSoFar) * 100)) : null,
    scheduledSoFar: scheduledSoFar,
    nextDose: nextDose
  });
}

/* Every dose and vial belonging to a cycle, removed and then CONFIRMED removed.

   Split out of the route so the suite can drive it over a history longer than one page,
   which is the only size at which the original was wrong. Returns rather than throws, so
   the route decides what a partial sweep means; it means the parent stays. */
async function sweepChildren(userId, cycleId) {
  for (const table of ['doses', 'vials']) {
    const rows = await db.docs.listAll(table, userId, { where: { cycleId: cycleId } });
    for (const r of rows) await db.docs.remove(table, userId, r.id);
    const left = await db.docs.list(table, userId, { where: { cycleId: cycleId }, limit: 1 });
    if (left.length) return { ok: false, table: table, left: left.length };
  }
  return { ok: true };
}

function nextScheduled(cycle, todayISO) {
  if (cycle.status !== 'active' && cycle.status !== 'planned') return null;
  let cursor = todayISO;
  for (let i = 0; i < 120; i++) {
    if (calc.isDoseDay(cycle, cursor)) return cursor;
    cursor = calc.addDays(cursor, 1);
  }
  return null;
}

function today(c) {
  return v.str((c.query && c.query.today) || null, 'today', { optional: true, pattern: /^\d{4}-\d{2}-\d{2}$/ })
    || c.today;
}

/* A stopped cycle is described by two fields that have to agree: `status`, which says the
   cycle is stopped, and `pauses`, which says from what day. Only the pair is meaningful.
   `paused` with no open stretch owes a dose every single day it is stopped; `active` with
   an open stretch owes none, ever again.

   This used to read the row, decide from `existing.status` whether the status was really
   changing, and write both fields back with the blind-merge update(). Between that read
   and that write another request can land, and then the two fields are computed against
   two different versions of the row and stop agreeing. Measured on this build, ten cycles
   per row, every one of them:

     active,  pause racing a stale "active"    10/10   active + one OPEN stretch
     paused,  resume racing a stale "paused"   10/10   paused + nothing open

   Both are worse than losing a write outright. The first is a running cycle the calendar
   draws nothing for and adherence has no denominator for, so the user's numbers freeze and
   the app stops asking for doses it still believes it is tracking. The second is the exact
   decaying-adherence bug the pause history was added to fix, reintroduced by a second tab.

   It does not need two people. A phone with the cycle screen open and a laptop with the
   same screen open is enough: whichever was loaded first is holding the stale status.

   Worth saying plainly why the first probe of this came back clean, because the clean run
   was the measurement being wrong rather than the code being right. Over HTTP against the
   file driver it is unreproducible: that driver's reads and writes are synchronous
   underneath (a Map lookup, writeFileSync), so an async function awaiting them resolves on
   a microtask and the handler runs start to finish without ever yielding — two requests
   physically cannot overlap. Postgres is a socket round-trip per call and yields on every
   one. The numbers above were taken with each db.docs call yielding once through
   setImmediate first, which is what an awaited network call costs and nothing more.

   So: compare-and-set on the revision the decision was made from, and on a refusal read
   again and decide again against what is actually there now. The retry is the fix, not the
   guard — an attempt that re-reads sees the fresh status and gets the transition right,
   which is why the loser of a pause/resume race now produces the same history it would
   have produced had the two arrived in that order. Nothing is held between the read and
   the write, so a slow client stalls no one. */
const PATCH_ATTEMPTS = 5;
const STOPPED = ['paused', 'completed'];

async function applyCyclePatch(userId, cycleId, body, day) {
  for (let attempt = 0; attempt < PATCH_ATTEMPTS; attempt++) {
    const existing = await db.docs.get('cycles', userId, cycleId);
    if (!existing) return { code: 'not_found' };

    const patch = cycleFromBody(body, existing);
    const merged = Object.assign({}, existing, patch);
    if (merged.startDate && merged.endDate && calc.daysBetween(merged.startDate, merged.endDate) < 0) {
      return { code: 'bad_dates' };
    }

    /* Record a stretch where doses stopped being owed, dated, rather than just a status.

       `status` says what the cycle is doing NOW; it carries no information about when it
       started doing it, so every screen that looks backwards had nothing to go on. The
       result was that a stopped cycle went on owing doses indefinitely: the calendar drew
       them and adherence counted them, and the longer it stayed stopped the worse the
       user's own numbers looked. Writing the date here is what lets calc.isPausedOn
       answer the question everywhere else.

       Both `paused` and `completed` open a stretch, because both mean the same thing to
       every screen that counts: no dose is owed from this day on. `completed` was the
       worse of the two, because nothing on the form makes you set an end date and a
       finished course therefore had no end at all. Measured on this build: a ten day
       course with every dose taken, marked completed, was still drawn as due on all
       seven of the following seven days, and five days later its adherence read 63% over
       16 scheduled doses. A perfect course, decaying about four points a day, forever.

       `abandoned` is deliberately not here. It is already excluded outright by the
       calendar, the insights denominator and the streak, so a stretch would be dead
       weight, and leaving it out keeps this list to the cycles that are still counted.

       Built off `existing.pauses` rather than anything the client sent. Pauses are not in
       the allow-list cycleFromBody accepts, so this history cannot be posted over: a
       request cannot rewrite when it says it was stopped, only when it actually was. */
    if (patch.status && patch.status !== existing.status) {
      /* Copied stretch by stretch rather than sliced. The file driver hands back the
         objects it is storing rather than copies of them, so the `openStretch.to = day`
         below wrote straight into the live row — before anything had been written, and on
         an attempt that may still be refused. An attempt that loses has to leave nothing
         behind, or the retry recomputes from a row it has already half-edited. */
      const history = (Array.isArray(existing.pauses) ? existing.pauses : [])
        .map(function (x) { return Object.assign({}, x); });
      const openStretch = history.length && !history[history.length - 1].to
        ? history[history.length - 1] : null;
      if (STOPPED.indexOf(patch.status) !== -1) {
        /* The stretch opens on the first day genuinely not owed, which is not always
           today. If a dose has already been logged against this cycle today then today
           was owed — the user dosed and then marked the cycle finished, which is the
           ordinary way a course ends — and starting the stretch today would delete a day
           they actually completed. That produced "10 of 9 scheduled doses logged" on the
           insights card, a fraction that cannot be read as anything.

           If nothing is logged today, today is the right day to start: someone pausing
           before they have dosed should not be charged with missing the day they stopped.
           One extra read, only on a status change, and it is the only way to tell those
           two cases apart. */
        const loggedToday = await db.docs.list('doses', userId, {
          dateKey: 'date', from: day, to: day, where: { cycleId: cycleId }, limit: 20
        });
        const stopFrom = loggedToday.length ? calc.addDays(day, 1) : day;
        /* Already-open stretch left alone, so a repeated PATCH to paused is idempotent
           rather than stacking a second stretch on top of the first, and so is going
           straight from paused to completed: the cycle stopped owing doses on the day it
           was paused, and marking it finished later does not move that day. */
        if (!openStretch) history.push({ from: stopFrom, to: null });
      } else if (openStretch) {
        /* Closed on the day dosing resumed, and that day is owed again: the stretch is
           [from, to). Never earlier than the day it opened, so that a clock difference or
           a same-day pause-and-resume closes to a zero-length stretch instead of an
           inverted one that would read as "paused for minus one day". */
        openStretch.to = calc.daysBetween(openStretch.from, day) < 0 ? openStretch.from : day;
      }
      if (history.length) patch.pauses = history;
    }

    const saved = await db.docs.updateIf('cycles', userId, cycleId, Number(existing.rev || 0), patch);
    if (saved) return { cycle: saved };
  }
  return { code: 'conflict' };
}

module.exports = function (route) {

  route('GET', '/api/cycles', 'user', async function (c) {
    const t = today(c);
    const rows = await db.docs.list('cycles', c.ctx.id, { limit: 200, orderKey: 'startDate' });
    const out = [];
    for (const row of rows) out.push(await decorate(c.ctx.id, row, t));
    c.json(200, { cycles: out, today: t });
  });

  route('POST', '/api/cycles', 'user', async function (c) {
    const data = cycleFromBody(c.body, null);
    data.status = data.status || 'active';
    data.createdAt = new Date().toISOString();

    const open = await db.docs.list('cycles', c.ctx.id, { where: { status: 'active' }, limit: 100 });
    if (open.length >= 12) {
      return c.fail(400, 'too_many_cycles', 'You already have 12 active cycles. Complete or pause one before adding another.');
    }

    /* A second read rather than filtering the one above, and the difference is not
       cosmetic. list() defaults to created_at DESC, so a single unfiltered read capped at
       200 returns the 200 newest cycles: an account with a long tail of completed ones
       could push a genuinely active cycle out of the window and quietly under-count the
       guard, letting a thirteenth through. The guard is a real limit, so it keeps its own
       exact query and the histogram gets its own.

       Truncation is harmless here, though, which is why this one is allowed to be a
       bounded read: the worst case is that a very old cycle is missed from the count and
       a colour repeats somewhere far down the list. Paused and completed cycles do count,
       on purpose, because they are still drawn on the timeline and the calendar, so
       re-using their colour would put two identical marks on one screen. */
    const all = await db.docs.list('cycles', c.ctx.id, { limit: 200 });
    data.colour = data.colour || nextColour(all);

    const cycle = await db.docs.insert('cycles', c.ctx.id, data);

    // Opening the first vial alongside the cycle saves a step, and means the run-out
    // projection has something to work from immediately.
    await db.docs.insert('vials', c.ctx.id, {
      cycleId: cycle.id, peptideKey: cycle.peptideKey, vialMg: cycle.vialMg, waterMl: cycle.waterMl,
      status: 'open', usedMg: 0, openedOn: cycle.startDate,
      reconstitutedAt: new Date().toISOString()
    });

    /* No peptideKey here, deliberately. GET /api/admin/audit returns `meta` verbatim,
       so putting the compound in it would let an admin read off what every member is
       taking, keyed to the cycle id and the actor. That is the same class of
       information the admin layer goes out of its way not to expose: the inspect
       endpoint returns counts only, names peptide names in its list of what it
       withholds, demands a written reason and notifies the member. A line in the audit
       log would have walked straight past all four of those.

       The cycle id in targetId is what an audit trail actually needs: it identifies
       the row, and anyone entitled to the contents can go through the endpoint that
       records the fact they looked. */
    await auth.audit(c.ctx.id, 'cycle.created', 'cycle', cycle.id, {}, c.ipHash);
    c.json(201, { cycle: await decorate(c.ctx.id, cycle, today(c)) });
  });

  route('GET', '/api/cycles/:id', 'user', async function (c) {
    const cycle = await db.docs.get('cycles', c.ctx.id, c.params.id);
    if (!cycle) return c.fail(404, 'not_found', 'No such cycle.');
    const t = today(c);
    const doses = await db.docs.list('doses', c.ctx.id, { where: { cycleId: cycle.id }, limit: 1000, orderKey: 'date' });
    const vials = await db.docs.list('vials', c.ctx.id, { where: { cycleId: cycle.id }, limit: 50 });
    c.json(200, { cycle: await decorate(c.ctx.id, cycle, t), doses: doses, vials: vials });
  });

  route('PATCH', '/api/cycles/:id', 'user', async function (c) {
    const t = today(c);
    const r = await applyCyclePatch(c.ctx.id, c.params.id, c.body, t);
    if (r.code === 'not_found') return c.fail(404, 'not_found', 'No such cycle.');
    if (r.code === 'bad_dates') {
      return c.fail(400, 'invalid_input', 'The end date cannot be before the start date.');
    }
    if (r.code === 'conflict') {
      /* Refusing is the honest answer. The alternative is to write anyway, and what that
         wrote was a cycle whose status and whose pause history described two different
         things — see the note on applyCyclePatch. A 409 asks the user to do something
         they can actually do; a divergent record asks nothing and is never noticed. */
      return c.fail(409, 'conflict',
        'This cycle was changed somewhere else while you were saving. Open it again and make the change once more.');
    }
    c.json(200, { cycle: await decorate(c.ctx.id, r.cycle, t) });
  });

  route('DELETE', '/api/cycles/:id', 'user', async function (c) {
    const cycle = await db.docs.get('cycles', c.ctx.id, c.params.id);
    if (!cycle) return c.fail(404, 'not_found', 'No such cycle.');
    /* Deleting a cycle deletes its doses and vials. Orphaned dose rows pointing at a cycle
       that no longer exists would quietly corrupt every future total.

       That was the stated intent and it was not what the code did. The read was a single
       list() capped at 2000 with no loop and no re-check, so a cycle with more doses than
       that had the first 2000 removed, its parent deleted anyway, and the route answered
       200 {"status":"ok"}. Measured: 2500 doses in, 500 left behind, success reported.
       The survivors are unreachable — no screen can show a dose whose cycle is gone — but
       they still count in checkAchievements and still appear in the export, so the record
       the user downloads disagrees with the app they downloaded it from, permanently, with
       no way to reach the rows and clear them.

       listAll pages to completion. The parent is removed only after both child tables have
       come back empty on a second read, so the failure mode is now a 500 with the cycle
       still standing and its children still reachable, rather than a cheerful 200 over a
       half-finished delete. A cascade that reports success it did not achieve is worse
       than one that fails: the second can be retried, and the first is never noticed. */
    const swept = await sweepChildren(c.ctx.id, cycle.id);
    if (!swept.ok) {
      console.error('[cycles] cascade delete left ' + swept.table + ' rows on cycle ' +
        cycle.id + '; the cycle has NOT been deleted');
      return c.fail(500, 'delete_incomplete',
        'Some of this cycle could not be removed, so nothing was deleted. Please try again.');
    }
    await db.docs.remove('cycles', c.ctx.id, cycle.id);
    await auth.audit(c.ctx.id, 'cycle.deleted', 'cycle', cycle.id, {}, c.ipHash);
    c.json(200, { status: 'ok' });
  });

  // ------------------------------------------------------------------- vials
  route('GET', '/api/vials', 'user', async function (c) {
    const rows = await db.docs.list('vials', c.ctx.id, { limit: 200 });
    const t = today(c);
    const cycles = await db.docs.list('cycles', c.ctx.id, { limit: 200 });
    const byId = {};
    cycles.forEach(function (x) { byId[x.id] = x; });
    c.json(200, {
      vials: rows.map(function (vial) {
        const cycle = byId[vial.cycleId];
        const perWeek = cycle ? calc.dosesPerWeek(cycle.frequency) : null;
        const doseMg = cycle ? cycle.doseMg : null;
        return Object.assign({}, vial, {
          cycleLabel: cycle ? (cycle.label || cycle.peptideKey) : null,
          projection: doseMg ? calc.vialProjection(vial.vialMg, vial.waterMl, doseMg, perWeek, vial.usedMg || 0) : null,
          mgPerClick: calc.mgPerClick(vial.vialMg, vial.waterMl)
        });
      }),
      today: t
    });
  });

  route('POST', '/api/vials', 'user', async function (c) {
    const cycleId = v.str(c.body.cycleId, 'cycleId', { max: 60 });
    const cycle = await db.docs.get('cycles', c.ctx.id, cycleId);
    if (!cycle) return c.fail(404, 'not_found', 'No such cycle.');

    const vialMg = v.num(c.body.vialMg, 'vialMg', { min: 0.01, max: 100000 });
    const waterMl = v.num(c.body.waterMl, 'waterMl', { min: 0.1, max: 50 });
    const openedOn = v.date(c.body.openedOn, 'openedOn', { optional: true }) || c.today;

    /* Opening a new vial closes the previous one. Two open vials on one cycle makes the
       run-out projection ambiguous.

       Closed as what, though, depends on whether it was ever used. This used to mark every
       prior vial 'finished' with finishedOn set to the NEW vial's opening date, regardless
       of usedMg, so a vial nothing had been drawn from was recorded as finishing on a day
       that nothing finished. The auto-opened vial a cycle starts with hits this the moment
       someone mixes their real one, which is the ordinary path, not an edge case:

         vial opened 2026-08-01  ->  {"usedMg":0,"status":"finished","finishedOn":"2026-08-20"}

       'discarded' already exists for exactly this and the UI already renders it, with the
       wording "stops counting toward your remaining amount and stays in your history as
       discarded". That is the true statement. 'finished' claims a vial was used up, and
       the vial history is the one place a user goes to answer how fast they are getting
       through them.

       finishedBy is 'user' on both branches, and that is load-bearing rather than
       bookkeeping. The dose ledger reopens a vial IT finished when the doses that emptied
       it are taken back; a vial closed because the user mixed a replacement must not do
       that, or deleting one old entry would leave two vials open on the cycle at once and
       the run-out projection would have two answers. The person opening a new bottle is
       the one who decided this one was done. */
    const open = await db.docs.list('vials', c.ctx.id, { where: { cycleId: cycleId, status: 'open' }, limit: 20 });
    for (const o of open) {
      await db.docs.update('vials', c.ctx.id, o.id, Number(o.usedMg || 0) > 0
        ? { status: 'finished', finishedOn: openedOn, finishedBy: 'user' }
        : { status: 'discarded', finishedOn: null, finishedBy: 'user' });
    }

    const vial = await db.docs.insert('vials', c.ctx.id, {
      cycleId: cycleId, peptideKey: cycle.peptideKey, vialMg: vialMg, waterMl: waterMl,
      status: 'open', usedMg: 0, openedOn: openedOn, reconstitutedAt: new Date().toISOString()
    });
    c.json(201, { vial: vial });
  });

  route('PATCH', '/api/vials/:id', 'user', async function (c) {
    const patch = {};
    if ('status' in c.body) {
      patch.status = v.oneOf(c.body.status, 'status', ['open', 'finished', 'discarded']);
      /* Recorded as the user's decision so the dose ledger will not overturn it. The
         ledger reopens a vial it finished itself when the doses that emptied it are taken
         back, which is right for its own arithmetic and wrong for a person who pressed
         "Mark finished" about the bottle in their hand. Without this the two are
         indistinguishable and the app quietly reopens a vial the user has thrown out.

         finishedOn is stamped here because nothing else will: the ledger path stamps the
         date of the dose that emptied the vial, and there is no such dose in this case.
         c.today is the user's day, not the container's. */
      if (patch.status === 'finished' || patch.status === 'discarded') {
        patch.finishedBy = 'user';
        patch.finishedOn = patch.status === 'finished' ? c.today : null;
      } else {
        patch.finishedBy = null;
        patch.finishedOn = null;
      }
    }
    /* usedMg is no longer settable. It is derived from the doses charged to this vial
       (see recomputeVial in api/routes/logging.js), so a value written here would survive
       only until the next dose was logged or deleted and then silently revert to the sum.
       Accepting a write that quietly undoes itself is worse than not accepting it: the
       screen would confirm the correction and the number would come back later with
       nothing to explain it. A usage figure that is wrong means a dose entry is wrong,
       and that is where it gets fixed. */
    if ('notes' in c.body) patch.notes = v.note(c.body.notes, 'notes', 1000);
    const saved = await db.docs.update('vials', c.ctx.id, c.params.id, patch);
    if (!saved) return c.fail(404, 'not_found', 'No such vial.');
    c.json(200, { vial: saved });
  });
};

module.exports.decorate = decorate;
module.exports.STATUSES = STATUSES;
module.exports.COLOURS = COLOURS;
module.exports.nextColour = nextColour;
module.exports.sweepChildren = sweepChildren;
module.exports.applyCyclePatch = applyCyclePatch;
