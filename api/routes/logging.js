// The Today screen and dose logging.
//
// SITE ROTATION, AND WHY THERE IS NO BODY MAP.
// The tracker records a site label the user types themselves and tells them when they
// last used that label. It does not ship an anatomical diagram and it does not offer a
// preset list of body parts. NovaPeptides publishes a compliance line on every page
// saying these compounds are not for human consumption; shipping a "where to inject"
// illustration would contradict the company's own position and would read as
// administration guidance for substances that are prescription-only or unapproved.
// Recording what the user tells us and reminding them to rotate achieves the actual
// goal (avoid repeating the same spot) without the app instructing anyone where to put
// a needle.
'use strict';

const db = require('../db');
const auth = require('../auth');
const v = require('../lib/validate');
const calc = require('../lib/calc');
const cat = require('../lib/catalogue');
const mix = require('../lib/mix');

function todayOf(c) {
  return v.str((c.query && c.query.date) || null, 'date', { optional: true, pattern: /^\d{4}-\d{2}-\d{2}$/ })
    || c.today;
}

module.exports = function (route) {

  // ------------------------------------------------------------------ today
  route('GET', '/api/today', 'user', async function (c) {
    const date = todayOf(c);
    const cycles = await db.docs.list('cycles', c.ctx.id, { limit: 200 });
    const active = cycles.filter(function (x) { return x.status === 'active'; });

    const doses = await db.docs.list('doses', c.ctx.id, { dateKey: 'date', from: date, to: date, limit: 200 });
    // Keyed by slot as well as cycle. Keying on cycle alone meant the second of a
    // twice-daily pair overwrote the first in this index, so the morning entry read as
    // unlogged on the very screen the user had just logged it from.
    const byCycle = {};
    doses.forEach(function (d) { byCycle[d.cycleId + '|' + (d.slot || 'main')] = d; });

    // One query for every open vial, not one per cycle. The click figure on this screen
    // is what the user dials, so it has to describe the vial in their hand rather than
    // the mix the cycle was planned with. See lib/mix.js.
    const vials = await mix.vialsByCycle(c.ctx.id);
    const openVials = vials.open;

    const due = [];
    active.forEach(function (cycle) {
      if (!calc.isDoseDay(cycle, date)) return;
      const current = mix.mixOf(cycle, openVials[cycle.id] || null, vials.everHad[cycle.id]);
      const dose = calc.clicksForDose(current.vialMg, current.waterMl, cycle.doseMg);
      const product = cycle.peptideKey && cycle.peptideKey.indexOf('custom:') !== 0 ? cat.get(cycle.peptideKey) : null;
      const label = cycle.label || (product ? product.name : String(cycle.peptideKey || '').replace('custom:', ''));

      // One row per slot. A twice-daily cycle is two things to do today, so it is two
      // rows: two Log buttons, two logged states, two entries in the count. Showing it
      // as one row is what made the second dose look like an edit of the first.
      const slots = calc.slotsFor(cycle.frequency);
      slots.forEach(function (slot) {
        due.push({
          cycleId: cycle.id,
          slot: slot,
          // Named only when there is more than one, so a once-daily row is not retitled
          // "Dose" for the sake of a field it does not need.
          slotLabel: slots.length > 1 ? calc.slotLabel(slot) : null,
          label: label,
          colour: cycle.colour || 'green',
          doseMg: cycle.doseMg,
          // The mix travels with the row so the log form can ask /api/calc for a
          // live click figure when the user changes the amount. Without it the
          // client would have to do that arithmetic itself, and this application
          // has exactly one place where dosing maths happens. It is the open
          // vial's mix, matching `clicks` below, so a recalculation from this row
          // cannot land on a different concentration than the one displayed.
          vialMg: current.vialMg,
          waterMl: current.waterMl,
          /* Where that mix came from. The click figure above is what the user
             physically dials, so a row computed from the cycle's PLAN rather than from a
             vial in hand has to admit it. `from` existed on the mix object from the
             start and no caller ever read it, which is how finishing a vial came to
             change the number on screen with nothing on screen to mark the change. */
          mixFrom: current.from,
          mixHadVial: !!current.hadVial,
          clicks: dose ? dose.clicks : null,
          mgPerClick: dose ? dose.mgPerClick : null,
          volumeMl: dose ? dose.volumeMl : null,
          belowPenResolution: dose ? dose.belowPenResolution : false,
          /* Both of these were computed and then dropped from the payload, so the Today
             row printed a whole-click figure with no indication of how far that click
             lands from the target. At low concentrations the gap is not cosmetic:
             0.25 mg from a 70 mg vial in 2 mL is 0.714 of a click, rounds to 1, and
             delivers 0.35 mg — forty per cent over — with belowPenResolution false and
             nothing else on the object to hint at it. */
          deliveredMg: dose ? dose.deliveredMg : null,
          driftPct: dose ? dose.driftPct : null,
          frequencyLabel: (calc.frequency(cycle.frequency) || {}).label || cycle.frequency,
          logged: byCycle[cycle.id + '|' + slot] || null
        });
      });
    });

    // As-needed cycles never appear as "due" but must still be loggable.
    const asNeeded = active.filter(function (x) { return x.frequency === 'as_needed'; }).map(function (cycle) {
      const current = mix.mixOf(cycle, openVials[cycle.id] || null, vials.everHad[cycle.id]);
      const dose = calc.clicksForDose(current.vialMg, current.waterMl, cycle.doseMg);
      return {
        cycleId: cycle.id,
        label: cycle.label || cycle.peptideKey,
        colour: cycle.colour || 'green',
        doseMg: cycle.doseMg,
        vialMg: current.vialMg,
        waterMl: current.waterMl,
        mixFrom: current.from,
        mixHadVial: !!current.hadVial,
        clicks: dose ? dose.clicks : null,
        frequencyLabel: (calc.frequency(cycle.frequency) || {}).label || cycle.frequency,
        // As-needed has no schedule, so it has no slot structure: 'main' always.
        slot: 'main',
        slotLabel: null,
        logged: byCycle[cycle.id + '|main'] || null
      };
    });

    const streak = await computeStreak(c.ctx.id, cycles, date);
    const checkin = await currentCheckin(c.ctx.id, date, c.ctx);

    c.json(200, {
      date: date,
      // Ordered here rather than in the client, so the count above the list, the list itself
      // and anything else reading this endpoint all agree on what is still outstanding.
      due: calc.sortDueRows(due),
      asNeeded: asNeeded,
      /* Each entry carries the name and colour of the cycle it belongs to.

         This used to send the raw dose rows, which hold a cycleId and nothing a person can
         read. The Today screen renders anything not on the due list under "Also logged
         today" with a Remove button beside it, so on an account running six pens the
         section read:

           2.5 mg   Right abdomen · 19:45   [Remove]
           2 mg     Left delt · 19:45       [Remove]

         Two different compounds, no way to tell them apart, and a destructive control on
         each row. The amount does not identify anything: two cycles on the same dose are
         ordinary, and this section exists precisely for the entries the rest of the screen
         does not already account for.

         Decorated here rather than joined in the client against `due`, which is the obvious
         shortcut and is wrong. An extra is by definition a dose that is NOT on the due
         list, and the usual reasons are a backdated entry, an as-needed dose, or a cycle
         that has since been paused or completed. A paused cycle is not in `active`, so it
         is not in `due`, so a client-side join would find nothing and leave exactly the
         rows this fixes unlabelled. `cycles` above is the unfiltered read and holds them
         all. */
      loggedToday: doses.map(function (d) {
        const cycle = cycles.find(function (x) { return x.id === d.cycleId; });
        if (!cycle) return d;
        const product = cycle.peptideKey && cycle.peptideKey.indexOf('custom:') !== 0 ? cat.get(cycle.peptideKey) : null;
        return Object.assign({}, d, {
          label: cycle.label || (product ? product.name : String(cycle.peptideKey || '').replace('custom:', '')),
          colour: cycle.colour || 'green',
          cycleStatus: cycle.status
        });
      }),
      streak: streak,
      checkinDue: checkin.due,
      checkinWeekStart: checkin.weekStart,
      activeCycles: active.length
    });
  });

  // ------------------------------------------------------------- log a dose
  route('POST', '/api/doses', 'user', async function (c) {
    const cycleId = v.str(c.body.cycleId, 'cycleId', { max: 60 });
    const cycle = await db.docs.get('cycles', c.ctx.id, cycleId);
    if (!cycle) return c.fail(404, 'not_found', 'No such cycle.');

    const date = v.date(c.body.date, 'date', { optional: true }) || c.today;
    // Backdating is allowed because people log after the fact. Forward dating is not:
    // a dose recorded for next Tuesday is a plan, not a log, and would inflate adherence.
    if (calc.daysBetween(c.today, date) > 0) {
      return c.fail(400, 'future_date', 'You cannot log a dose for a date in the future.');
    }
    if (calc.daysBetween(cycle.startDate, date) < 0) {
      return c.fail(400, 'before_cycle', 'That date is before this cycle started.');
    }
    /* And the same test at the other end, which was missing. A cycle with an end date of
       2026-08-15 accepted a dose dated 2026-08-23 with a 201 — measured on this build.

       It is the same argument as the slot guard a few lines down: the row goes somewhere
       no screen can reach. Adherence is computed over the cycle's own date range, the
       calendar only draws days inside it, and the run-out projection counts scheduled
       days, so a dose outside the range is debited from the vial and then never counted
       towards anything. The user sees the vial drop with no entry to explain it.

       Refused rather than silently accepted, and the message names the fix, because the
       overwhelmingly likely reality is that the person is still on the cycle and the end
       date is stale. Extending it is one field on a form they already have. */
    if (cycle.endDate && calc.daysBetween(cycle.endDate, date) > 0) {
      return c.fail(400, 'after_cycle',
        'That date is after this cycle ended on ' + cycle.endDate +
        '. If the cycle is still running, change its end date and log the dose again.',
        { field: 'date' });
    }

    const status = v.oneOf(c.body.status, 'status', ['taken', 'skipped'], { optional: true, default: 'taken' }) || 'taken';
    // The slot is half the upsert key, so a value outside the cycle's own set would open
    // an unreachable row: written once, never matched by any screen, and never editable.
    // Rejecting it is better than storing something no part of the app can find again.
    const allowedSlots = calc.slotsFor(cycle.frequency);
    const slot = v.oneOf(c.body.slot, 'slot', allowedSlots, { optional: true }) || allowedSlots[0];
    const doseMg = v.num(c.body.doseMg, 'doseMg', { optional: true, min: 0, max: 100000 });
    /* Zero, logged as taken. The validator allowed it because the floor is 0, and an
       explicit 0 is not null, so it also survived the fall-back to the cycle's planned dose
       on the line below. Measured on the build before this check existed:

         POST /api/doses {doseMg: 0, status: 'taken'}   201
         the stored row                                 doseMg 0, clicks 0
         the vial it was charged to                     usedMg unchanged
         adherence                                      counts the day as done

       Which is a skipped day wearing the label of a taken one. The two are already
       different things here: they store differently, they count differently towards
       adherence, and there is a separate button for each. The floor stays at 0 rather than
       moving to a positive minimum, because the validator's job is the range and this is a
       question about the pairing of two fields.

       Refused rather than quietly rewritten to `skipped`, because a zero is far more often
       a half-finished form than a considered statement, and turning somebody's log entry
       into a different kind of entry is not a correction this app gets to make for them.
       Only the pairing is refused: a zero on a skipped day is normal and still accepted,
       and sending no amount at all still falls back to the cycle plan. */
    if (status === 'taken' && doseMg === 0) {
      return c.fail(400, 'zero_dose',
        'A dose of 0 mg is not a dose. If you did not take this one, log it as skipped instead.',
        { field: 'doseMg' });
    }
    const site = v.str(c.body.site, 'site', { optional: true, max: 40 });
    const note = v.note(c.body.note, 'note', 1000);
    const timeLocal = v.str(c.body.timeLocal, 'timeLocal', { optional: true, pattern: /^([01]\d|2[0-3]):[0-5]\d$/ });

    const effectiveDose = status === 'taken' ? (doseMg === null ? cycle.doseMg : doseMg) : 0;
    // The stored click count is a record of what was actually dialled, so it has to be
    // computed on the vial that was actually drawn from. A dose logged against the
    // cycle's planned mix would disagree with the figure the Today screen showed a
    // second earlier, and the export would carry the wrong one forever.
    const current = await mix.currentMix(c.ctx.id, cycle);
    const derived = status === 'taken' ? calc.clicksForDose(current.vialMg, current.waterMl, effectiveDose) : null;

    /* A single dose cannot be larger than the vial it was drawn from, so this is not a
       judgement about the dose — it is a statement that the entry describes something
       that did not happen. Nothing used to stop it. A milligram typed where micrograms
       were meant took a 201, wrote clicks in the tens of thousands into the permanent
       record, drained the vial ledger to zero in one write and left adherence reading
       100 per cent. The export would have carried that number forever.

       Refusing rather than warning is the right call only because the test is arithmetic
       and absolute. Everything softer than this — rounding drift, a dose that eats most
       of the vial — is returned as a warning for the user to weigh, not blocked. This
       app does not tell anyone what to take; it declines to record the impossible. */
    if (derived && derived.exceedsVial) {
      return c.fail(400, 'dose_exceeds_vial', calc.doseWarnings(derived)[0], { field: 'doseMg' });
    }

    const record = {
      cycleId: cycleId, date: date, slot: slot, status: status,
      doseMg: effectiveDose,
      clicks: derived ? derived.clicks : null,
      /* Which vial this entry is charged to. This is now the join key the vial total is
         summed over, not just a breadcrumb for undo, so it decides the arithmetic rather
         than merely describing it.

         Without it, a deletion credited whichever vial happened to be open NOW: verified
         on this build by opening a replacement vial and deleting a dose from twelve days
         earlier, whereupon the old vial kept the charge, the new vial went to -0.25 mg,
         and the clamp rounded that back to 0 so the credit vanished entirely. Both vials
         were then wrong and nothing said so.

         Null when the dose was skipped or when no vial was open. Null is not an error
         here; it is the honest record that this entry is not backed by a vial, and it
         keeps the entry out of every vial's sum rather than landing it on an arbitrary
         one. */
      vialId: (status === 'taken' && current.vialId) ? current.vialId : null,
      site: site, note: note, timeLocal: timeLocal,
      loggedAt: new Date().toISOString()
    };

    /* What this row said before, read before the write, because the vial has to be
       charged the DIFFERENCE and not the amount.

       The upsert below is idempotent — a double tap leaves one row — but the ledger
       debit underneath it was not: it deducted the full dose on every request, so N
       replays of the same POST took N doses out of the vial while exactly one dose row
       existed on disk. Measured on this build: usedMg went 0.5, 0.75, 1.0 across three
       identical requests. The same bug charged twice for an edit, because editing an
       entry comes back through this route.

       Status changes come out right for free. Marking a logged dose as skipped drops it
       out of the sum, so the amount returns to the vial; going the other way charges it.
       Neither used to happen.

       Only `prior.vialId` is still needed from this read now that the vial total is
       recomputed from the ledger rather than adjusted by a delta. It names the OTHER vial
       to bring back into line when an edit moves an entry off the bottle it was first
       charged to. */
    const priorRows = await db.docs.list('doses', c.ctx.id, {
      where: { cycleId: cycleId, date: date, slot: slot }, limit: 1
    });
    const prior = priorRows[0] || null;

    /* Nothing used to stand between a second log and the first one. The upsert below is
       keyed on (cycle, date, slot), so logging "another" dose for a pen on a day it was
       already logged did not add an entry — it overwrote the existing one, taking its
       amount, site, time and note with it, and returned a cheerful 201. Measured on this
       build: log 0.25 mg at 7am with a site and a note, log again from the calendar, and
       the morning entry is simply gone with nothing anywhere to say it ever existed.

       So the answer is a confirmation, and the confirmation has to say the true thing.
       "Are you sure you want to log another?" would be a lie under this storage key,
       because there is no second row at the end of it. What the user is actually being
       asked is whether to replace what is already there.

       Refusing outright would be wrong in the other direction. This app does not police
       what anyone takes (see the header of this file), and a person who genuinely dosed
       twice, or who mistyped the first entry, has to be able to correct the record. So
       this is a 409 the client can retry with `confirmReplace`, not a wall.

       `replaceId` is the edit path saying which row it believes it is editing. That is a
       statement of intent rather than a bypass flag: if the row it names is the row that
       is there, the user opened that entry deliberately and is not being surprised by
       anything, so there is nothing to confirm. If it names a different row, the entry
       moved under them — an edit that changes the date onto an occupied day, say — and
       they get asked after all. */
    const confirmReplace = c.body.confirmReplace === true;
    const replaceId = v.str(c.body.replaceId, 'replaceId', { optional: true, max: 60 });
    if (prior && !confirmReplace && prior.id !== replaceId) {
      const what = allowedSlots.length > 1
        ? 'the ' + calc.slotLabel(slot).toLowerCase() + ' dose'
        : 'a dose';
      return c.fail(409, 'already_logged',
        'You have already logged ' + what + ' for ' + cycle.label + ' on ' + date +
        '. Saving this replaces that entry rather than adding a second one.',
        {
          /* Enough for the client to describe what it is about to overwrite in the
             user's own terms. A confirmation that says "this will replace the existing
             entry" without saying what the existing entry SAYS is asking someone to
             agree to lose something they cannot see. */
          existing: {
            id: prior.id,
            date: prior.date,
            slot: prior.slot,
            slotLabel: calc.slotLabel(prior.slot),
            status: prior.status,
            doseMg: prior.doseMg === undefined ? null : prior.doseMg,
            timeLocal: prior.timeLocal || null,
            site: prior.site || null,
            note: prior.note || null
          },
          cycleLabel: cycle.label,
          multiSlot: allowedSlots.length > 1
        });
    }

    // Upsert on (cycle, date, slot) so a double tap is idempotent rather than a duplicate.
    const saved = await db.docs.upsert('doses', c.ctx.id, ['cycleId', 'date', 'slot'], record);

    /* Bring every vial this entry touches back in line with the ledger — the one it is
       charged to now, and the one it was charged to before if that has changed.

       Recomputing both, rather than netting a difference across them, is what makes an
       edit that moves an entry between bottles come out right: each vial is simply the
       sum of what is charged to it, so neither needs to know about the other. It also
       means this is safe to run twice, which the retry inside recomputeVial relies on. */
    const alsoTouched = prior && prior.vialId && prior.vialId !== current.vialId ? prior.vialId : null;
    if (alsoTouched) await recomputeVial(c.ctx.id, date, alsoTouched, 0);
    const ledger = (current.vialId || effectiveDose > 0)
      ? await recomputeVial(c.ctx.id, date, current.vialId, effectiveDose)
      : null;

    const unlocked = await checkAchievements(c.ctx.id, date);
    const rotation = site ? await rotationHint(c.ctx.id, site, date, saved.id) : null;

    /* A note when the ledger could not fully absorb the entry, rather than silence.
       The dose is still saved either way — the record of what someone did is not
       contingent on the vial bookkeeping agreeing with it — but "no vial is open" and
       "the vial did not have that much left" are both things the user can only fix if
       they are told. Both used to happen with no indication anywhere. */
    c.json(201, {
      dose: saved, unlocked: unlocked, rotationHint: rotation,
      ledgerNote: ledgerNote(ledger)
    });
  });

  route('GET', '/api/doses', 'user', async function (c) {
    const from = v.str((c.query || {}).from, 'from', { optional: true, pattern: /^\d{4}-\d{2}-\d{2}$/ });
    const to = v.str((c.query || {}).to, 'to', { optional: true, pattern: /^\d{4}-\d{2}-\d{2}$/ });
    const rows = await db.docs.list('doses', c.ctx.id, {
      dateKey: 'date', from: from, to: to, orderKey: 'date', limit: 1000
    });
    c.json(200, { doses: rows });
  });

  route('DELETE', '/api/doses/:id', 'user', async function (c) {
    const dose = await db.docs.get('doses', c.ctx.id, c.params.id);
    if (!dose) return c.fail(404, 'not_found', 'No such dose.');
    /* Removed first, then the vial is recomputed from what is left. The order is the
       whole point: the total is a sum over the dose rows, so the row has to be gone
       before the sum is taken or it counts itself back in.

       If the recompute fails after the removal, the vial's cached total is high by this
       dose until the next write to it, which recomputes from the same ledger and corrects
       it. That is the recoverable direction. The other order — recompute, then remove —
       leaves no way back if the removal is what fails, because the credit has already
       been given for a dose that is still on file.

       Only the vial the entry was actually charged to. An entry logged with no vial open
       carries no vialId, and crediting "whatever is open now" is how deleting an old dose
       used to take mg off a bottle it had nothing to do with. */
    const chargedTo = dose.status === 'taken' ? dose.vialId : null;
    await db.docs.remove('doses', c.ctx.id, dose.id);
    const ledger = chargedTo ? await recomputeVial(c.ctx.id, dose.date, chargedTo, -Number(dose.doseMg || 0)) : null;
    c.json(200, { status: 'ok', ledgerNote: ledgerNote(ledger) });
  });

  // Distinct site labels the user has actually used, most recent first. Used to build a
  // suggestion list from their own vocabulary rather than one we impose.
  route('GET', '/api/sites', 'user', async function (c) {
    const rows = await db.docs.list('doses', c.ctx.id, { limit: 400, orderKey: 'date' });
    const seen = new Map();
    rows.forEach(function (d) {
      if (!d.site) return;
      if (!seen.has(d.site) || seen.get(d.site) < d.date) seen.set(d.site, d.date);
    });
    const today = c.today;
    const sites = Array.from(seen.entries())
      .map(function (e) { return { site: e[0], lastUsed: e[1], daysAgo: calc.daysBetween(e[1], today) }; })
      .sort(function (a, b) { return b.daysAgo - a.daysAgo; });
    c.json(200, { sites: sites });
  });

  // ------------------------------------------------------------- calendar
  route('GET', '/api/calendar', 'user', async function (c) {
    const from = v.str((c.query || {}).from, 'from', { pattern: /^\d{4}-\d{2}-\d{2}$/ });
    const to = v.str((c.query || {}).to, 'to', { pattern: /^\d{4}-\d{2}-\d{2}$/ });
    const span = calc.daysBetween(from, to);
    if (span === null || span < 0 || span > 400) {
      return c.fail(400, 'invalid_range', 'Ask for a range between one day and about thirteen months.');
    }

    const cycles = await db.docs.list('cycles', c.ctx.id, { limit: 200 });
    const doses = await db.docs.list('doses', c.ctx.id, { dateKey: 'date', from: from, to: to, limit: 2000 });

    const days = {};
    let cursor = from;
    for (let i = 0; i <= span; i++) { days[cursor] = { date: cursor, scheduled: [], logged: [] }; cursor = calc.addDays(cursor, 1); }

    cycles.forEach(function (cycle) {
      if (cycle.status === 'abandoned') return;
      // One entry per dose, not per dosing day. A twice-a-day cycle owes two doses on a
      // dosing day and each is logged separately, so the calendar has to show both or the
      // second one has nowhere to be logged from and the day reads as done after one.
      const slots = calc.slotsFor(cycle.frequency);
      calc.scheduleBetween(cycle, from, to, 500).forEach(function (d) {
        if (!days[d]) return;
        slots.forEach(function (slot) {
          days[d].scheduled.push({
            cycleId: cycle.id,
            slot: slot,
            slotLabel: slots.length > 1 ? calc.slotLabel(slot) : null,
            label: cycle.label || cycle.peptideKey,
            colour: cycle.colour || 'green'
          });
        });
      });
    });
    /* A logged dose goes out carrying the name and colour of the cycle it belongs to.

       It used to go out as the raw document, which names a cycleId and nothing else, so
       the day panel had no word to print beside an off-schedule entry and fell back to
       the amount on its own. On one pen "2.5 mg" is unambiguous. On eight it is a number
       with no owner, and the screen that was meant to answer "what did I take on Monday"
       could not say which pen it was talking about.

       Resolved here rather than on the client because the client can only learn a colour
       from a scheduled entry, and the entries that need this most are the ones with no
       scheduled day in the window to learn from: an as-needed cycle, or a dose backdated
       into a month the cycle no longer runs in. Those resolve correctly now. The cycles
       are already in memory for the schedule pass above, so this costs a lookup, not a
       read. A dose whose cycle has since been deleted keeps a null label, which is honest:
       the app does not know what it was, and it says so rather than inventing a name. */
    const byId = {};
    cycles.forEach(function (cycle) { byId[cycle.id] = cycle; });
    doses.forEach(function (d) {
      if (!days[d.date]) return;
      const cycle = byId[d.cycleId];
      // A copy, not the stored document: this response must not become a way to write
      // presentation fields back into the ledger.
      days[d.date].logged.push(Object.assign({}, d, {
        label: cycle ? (cycle.label || cycle.peptideKey) : null,
        colour: cycle ? (cycle.colour || 'green') : null
      }));
    });

    c.json(200, { from: from, to: to, days: Object.keys(days).map(function (k) { return days[k]; }) });
  });

  // ----------------------------------------------------------- achievements
  route('GET', '/api/achievements', 'user', async function (c) {
    const earned = await db.docs.list('achievements', c.ctx.id, { limit: 100 });
    const earnedKeys = new Set(earned.map(function (a) { return a.key; }));
    c.json(200, {
      earned: earned,
      all: ACHIEVEMENTS.map(function (a) {
        return { key: a.key, title: a.title, description: a.description, earned: earnedKeys.has(a.key) };
      })
    });
  });
};

// ============================================================ helper functions

/* How many times a vial recompute will re-read and try again before giving up.

   Each losing attempt means another request committed a change to the same vial in the
   window, so the loop only spins while there is genuine contention on one bottle, and one
   person can only log so fast. Five is far past anything a real account produces; the
   bound is there so a pathological case degrades into a stale figure that the next write
   corrects, rather than a request that never returns. */
const VIAL_RECOMPUTE_ATTEMPTS = 5;

/* Bring a vial's recorded usage back in line with the doses charged to it.

   usedMg is DERIVED here, not adjusted. It used to be a running counter maintained by
   read-modify-write — read the vial, add the delta, write it back — and that is not safe
   across concurrent requests, because both can read the same figure before either writes.
   Measured on this build, four concurrent 1 mg debits against one vial:

     usedMg after   1        (expected 4)

   Three doses of drug disappeared out of the ledger. Undercharging is the direction that
   hurts: the vial reads fuller than it is and the run-out projection lands after the day
   it actually runs dry.

   A compare-and-set on the counter alone does NOT fix that, which is worth stating
   because it is the obvious move. Both requests compute the same +1 from the same stale
   zero; the loser retries, re-reads 1, and applies its stale +1 again, arriving at 2 by
   double-charging instead of at 1 by losing an update. It converts one wrong answer into
   a different wrong answer.

   Summing the ledger is what makes the retry safe. The total is a function of the dose
   rows alone, so recomputing it after losing a race produces the right number rather than
   a re-applied delta, and running it twice over an unchanged ledger changes nothing. The
   dose row is written before this is called, so it is already included.

   `vialId` names the vial, and there is deliberately no fallback to "whatever is open for
   this cycle". A dose recorded with no vial was never charged to anything, and letting it
   fall through to the open vial is how deleting an old entry used to credit a brand new
   bottle it had nothing to do with.

   The return value keeps the previous contract so ledgerNote is unchanged: what could not
   be absorbed is reported rather than swallowed. One of its cases has become unreachable
   and that is the point — a credit can no longer exceed recorded usage, because usage is
   now whatever the remaining rows add up to and a sum of doses cannot go below zero. */
async function recomputeVial(userId, onDate, vialId, intendedMg) {
  const amount = Number(intendedMg || 0);
  /* A dose logged with no vial open is not counted against anything. That is a fact
     about the record rather than an error, but it has to be visible: it used to mean the
     remaining-mg figure and the run-out date quietly stopped tracking reality, and the
     screen went on presenting both as though they still did. */
  if (!vialId) return { applied: 0, vialId: null, noVial: true, unaccountedMg: amount };

  for (let attempt = 0; attempt < VIAL_RECOMPUTE_ATTEMPTS; attempt++) {
    const vial = await db.docs.get('vials', userId, vialId);
    if (!vial) return { applied: 0, vialId: null, noVial: true, unaccountedMg: amount };

    // listAll rather than list: this is a total, and a capped read of a long-running
    // vial would report less drug used than the user logged. See the note in api/db.js.
    const doses = await db.docs.listAll('doses', userId, { where: { vialId: vialId } });
    const total = doses.reduce(function (sum, d) {
      return d.status === 'taken' ? sum + (Number(d.doseMg) || 0) : sum;
    }, 0);

    const before = Number(vial.usedMg || 0);
    const capacity = Number(vial.vialMg);
    const used = Math.min(total, capacity);
    const patch = { usedMg: used };

    /* An empty vial is marked finished rather than left at zero, so the UI can prompt for
       a new one instead of silently projecting a run-out date in the past.

       Stamped with the date of the dose that emptied it, not with today. A batch of
       backdated entries used to finish a vial with a date days or weeks after the last one
       that touched it — verified here: a vial drained by doses ending 19 August was
       recorded as finished on the 24th — and the vial history then read as though it had
       sat open the whole time. Never earlier than the day it was opened, whatever a
       backdated entry claims.

       Only stamped on the transition into finished. Re-stamping an already-finished vial
       every time this runs would let an unrelated later write drag the date forward, and
       would stop the recompute being a no-op over an unchanged ledger — which is the
       property the retry below depends on. */
    if (total >= capacity) {
      // Only an open vial is finished by the ledger. A vial the user discarded was poured
      // away; the arithmetic reaching its capacity does not un-pour it.
      if (vial.status === 'open') {
        patch.status = 'finished';
        patch.finishedOn = (onDate && vial.openedOn && onDate < vial.openedOn) ? vial.openedOn : onDate;
        // Who decided this vial was done. Read on the way back out, below.
        patch.finishedBy = 'ledger';
      }
    } else if (vial.status === 'finished' && vial.finishedBy === 'ledger') {
      /* The other direction. Finishing a vial was one-way: the credit path patched usedMg
         and left status and finishedOn alone, so taking back the doses that emptied a vial
         returned it to zero used and still marked spent. Measured on this build — log one
         5mg dose against a 5mg vial, then delete it:

           after the dose        {"usedMg":5,"status":"finished","finishedOn":"2026-08-08"}
           after taking it back  {"usedMg":0,"status":"finished","finishedOn":"2026-08-08"}

         The stuck flag is not cosmetic, because vial selection looks for status 'open'.
         The next real dose therefore found nothing to charge and came back with "No vial
         is open for this cycle, so this entry has not been counted" while a full,
         untouched vial sat in front of the user. From there the remaining-mg figure and
         the run-out date stop tracking anything, which is most of what the screen is for.

         finishedOn is cleared with the status rather than left behind, or the vial reads
         as open while still carrying the date it was finished, and whichever of the two a
         later screen believes, one of them is lying.

         Only a vial the LEDGER finished. The app has a "Mark finished" button, and a
         person pressing it is making a statement about the bottle in their hand — they
         used the last of it, it expired, they finished the cycle on it. Reopening that
         because a dose was later deleted would overrule them with arithmetic, and the
         next dose would then be charged to a vial they have already thrown out. Undoing
         a decision is only safe when the app is the one that made it.

         A vial with no finishedBy at all is left alone for the same reason: without a
         record of who finished it, leaving it as the user last saw it is the answer that
         cannot be wrong in the dangerous direction. */
      patch.status = 'open';
      patch.finishedOn = null;
      patch.finishedBy = null;
    }

    const written = await db.docs.updateIf('vials', userId, vial.id, Number(vial.rev || 0), patch);
    if (!written) continue;  // someone else moved the vial; re-read and recompute

    return {
      applied: used - before,
      vialId: vial.id,
      noVial: false,
      // What the vial could not absorb: the part of the ledger that runs past a full vial.
      unaccountedMg: total - used
    };
  }

  /* Out of attempts. The dose rows are correct — they are the record of what the user
     did — and only the cached total on the vial is behind, so this is reported and not
     thrown: refusing the request would discard a real entry to protect a derived figure.
     The next write to this vial recomputes from the same ledger and catches it up. */
  console.error('[logging] vial ' + vialId + ' lost ' + VIAL_RECOMPUTE_ATTEMPTS +
    ' recompute races; its usedMg is stale until the next write');
  return { applied: 0, vialId: vialId, noVial: false, unaccountedMg: 0, stale: true };
}

/* One sentence for the caller to hand to the user, or null when the ledger balanced.
   Phrased as a description of the record, never as an instruction about the dose. */
function ledgerNote(result) {
  if (!result) return null;
  /* The recompute ran out of attempts. Measured before this branch existed: log a dose
     with every compare-and-set on the vial refused, and the API answers

       201 {"dose":{...},"unlocked":[],"rotationHint":null,"ledgerNote":null}

     which is byte-for-byte the shape of a clean success, while the vial still reads
     0.25 mg used against two logged 0.25 mg doses. The only trace was a console.error on
     the server, and `result.stale` had no reader anywhere in api/ or tracker/. So the one
     case where the remaining-mg figure and the run-out date are known to be wrong was
     also the one case that said nothing at all.

     This has to come before the unaccountedMg test below, which returns null on the zero
     the give-up path reports, and that is what swallowed it.

     No direction is claimed. The recompute sums the whole ledger rather than applying a
     delta, so a stale total is simply the previous total: behind by a dose on the way in,
     ahead by one on the way out. Naming a direction here would be a guess, and it would
     be wrong half the time.

     "the next dose logged or removed against this vial" is meant literally and is the
     whole recovery story — nothing sweeps this in the background. Saying it will "catch
     up" without saying what causes that would be a promise the app does not keep. */
  if (result.stale) {
    return 'This entry is saved. The vial total could not be brought up to date just now, ' +
      'so the amount remaining and the run-out date are behind until the next dose is ' +
      'logged or removed against this vial.';
  }
  if (result.noVial) {
    /* Sign matters in the wording. On the way in, nothing was charged and the user can
       fix that by opening a vial. On the way out there is nothing to give back and no
       action to suggest, so the sentence stops after the fact. */
    return result.unaccountedMg > 0
      ? 'No vial is open for this cycle, so this entry has not been counted against any vial. Opening one keeps the remaining amount and the run-out date accurate.'
      : 'That entry was not charged to any vial, so nothing has been added back.';
  }
  if (!result.unaccountedMg) return null;
  const mg = String(Number(Math.abs(result.unaccountedMg).toFixed(4))) + ' mg';
  /* Only the overflow case survives. A credit larger than the vial's recorded usage was
     the other half of this and can no longer happen: usage is the sum of the doses still
     charged to the vial, and removing rows from a sum of non-negative numbers cannot
     drive it below zero. The branch is kept rather than deleted because unaccountedMg is
     a signed quantity and a future caller could reintroduce the case; leaving it to fall
     through to silence would hide it. */
  return result.unaccountedMg > 0
    ? 'The vial did not have that much left in it: ' + mg + ' of this entry is not accounted for by any vial on record.'
    : 'The vial had less recorded against it than this entry used, so ' + mg + ' could not be credited back.';
}

// "You used this site 2 days ago" — computed from the user's own log, phrased as an
// observation, never as an instruction.
async function rotationHint(userId, site, date, excludeId) {
  const rows = await db.docs.list('doses', userId, { limit: 200, orderKey: 'date' });
  const prior = rows.filter(function (d) {
    return d.id !== excludeId && d.site === site && d.date <= date;
  });
  if (!prior.length) return { site: site, firstUse: true, message: 'First time you have logged this site.' };
  const last = prior[0];
  const gap = calc.daysBetween(last.date, date);
  if (gap === 0) return { site: site, daysAgo: 0, message: 'You already logged this site today.' };
  return { site: site, daysAgo: gap, message: 'Last logged at this site ' + gap + (gap === 1 ? ' day ago.' : ' days ago.') };
}

/* Streak counts consecutive scheduled days that were fully logged. A day with nothing
   scheduled does not break it, because punishing someone for a rest day their own
   schedule created is nonsense, and neither does a day inside a pause they chose —
   calc.isDoseDay handles both.

   Doses are read in windows walking backwards rather than in one capped fetch. The fetch
   used to be `{ limit: 1000 }`, which is not a limit on how far back the streak looks
   (that is the 365-day loop below) but on how many rows it can see, and the two are not
   the same number. With three daily cycles running, 1000 rows is 333 days of history and
   the streak stopped dead there: measured on this build, 365 unbroken days on three
   cycles reported a 333 day streak, landing exactly on floor(1000/3). Someone's longest
   run would have been silently clipped at whatever their cycle count made it, and it
   would have looked like a broken streak rather than a broken query.

   60 days a window, and the window is what makes the row cap safe rather than arbitrary:
   POST /api/cycles refuses a thirteenth active cycle, and the densest schedule is twice
   daily, so a window can hold at most 60 × 12 × 2 = 1440 rows against a ceiling of 2000.
   The usual case is one window, because the usual streak ends well inside two months. */
const STREAK_WINDOW_DAYS = 60;

async function computeStreak(userId, cycles, todayISO) {
  const active = cycles.filter(function (x) { return x.status === 'active' && x.frequency !== 'as_needed'; });
  if (!active.length) return { days: 0, scheduledDays: 0 };

  /* Keyed by slot as well as by cycle and date. Without the slot, one dose stood in for
     the whole day: a twice-daily cycle where the evening was never once taken reported a
     ten day streak on ten half-missed days — verified on this build. The Today screen had
     the same fault in its own index and was fixed there; this is the same key, and it has
     to be the same key, or the screen and the streak disagree about the same day. */
  const taken = new Set();
  /* Every slot the user has given an answer for, whether the answer was yes or no.

     The streak used to be built from `taken` alone, which made a day logged as SKIPPED
     byte-for-byte identical to a day the user never opened the app on: both simply were
     not in the set, and both ended the run. Measured on this build before the change —
     ten scheduled days with one honest skip in the middle, and ten scheduled days with
     one day left blank, both reported `days: 4`.

     That is the app paying the user to lie. It tells them a skip is the honest thing to
     record ("Kept the record honest. Counts as a miss, not a gap."), gives an achievement
     for doing it, and prints "an accurate log beats a perfect-looking one" at the top of
     the achievements page — and then charges them ten days of visible progress on the
     first screen they open for taking it at its word. The cheapest way to protect the
     number was to log a dose that never went in, which corrupts the one record here that
     is meant to be true: what actually entered someone's body.

     So the streak now measures what it can honestly claim to measure — that the log is
     complete and up to date — and a skip keeps it alive. A day with NO entry still breaks
     it, because that is a genuine hole in the record and nothing has been claimed about
     it either way. `taken` stays, because adherence still has to be the harder number and
     the skips still have to be visible rather than laundered into the streak. */
  const resolved = new Set();
  let loadedTo = null;   // oldest date currently covered by the sets
  async function ensureLoaded(dateISO) {
    if (loadedTo && calc.daysBetween(loadedTo, dateISO) >= 0) return;
    const to = loadedTo ? calc.addDays(loadedTo, -1) : todayISO;
    const from = calc.addDays(to, -(STREAK_WINDOW_DAYS - 1));
    const rows = await db.docs.list('doses', userId, {
      dateKey: 'date', from: from, to: to, orderKey: 'date', limit: 2000
    });
    rows.forEach(function (d) {
      const key = d.cycleId + '|' + d.date + '|' + (d.slot || 'main');
      if (d.status === 'taken') { taken.add(key); resolved.add(key); }
      else if (d.status === 'skipped') resolved.add(key);
    });
    loadedTo = from;
  }

  let streak = 0;
  let scheduledDays = 0;
  let daysWithSkips = 0;
  let cursor = todayISO;
  for (let i = 0; i < 365; i++) {
    await ensureLoaded(cursor);
    const due = active.filter(function (cycle) { return calc.isDoseDay(cycle, cursor); });
    if (due.length) {
      // Every slot of every cycle due that day, not one dose somewhere on it.
      const allLogged = due.every(function (cycle) {
        return calc.slotsFor(cycle.frequency).every(function (slot) {
          return resolved.has(cycle.id + '|' + cursor + '|' + slot);
        });
      });
      // Today is not counted as a miss yet: the day is not over.
      if (!allLogged) { if (cursor !== todayISO) break; }
      else {
        streak++;
        /* Counted separately so the screen can say how many of the days in the run were
           skips. A streak that quietly folds skips in would be the same flattery in a
           different place; naming them keeps the number honest about what it is. */
        const anySkipped = due.some(function (cycle) {
          return calc.slotsFor(cycle.frequency).some(function (slot) {
            return !taken.has(cycle.id + '|' + cursor + '|' + slot);
          });
        });
        if (anySkipped) daysWithSkips++;
      }
      scheduledDays++;
    }
    cursor = calc.addDays(cursor, -1);
  }
  return { days: streak, scheduledDays: scheduledDays, daysWithSkips: daysWithSkips };
}

async function currentCheckin(userId, date, ctx) {
  const weekStart = startOfWeek(date, 'monday');
  const rows = await db.docs.list('checkins', userId, { where: { weekStart: weekStart }, limit: 1 });
  return { due: rows.length === 0, weekStart: weekStart, existing: rows[0] || null };
}

function startOfWeek(iso, mode) {
  const d = calc.parseISODate(iso);
  if (!d) return iso;
  const day = d.getDay();
  const back = mode === 'sunday' ? day : (day === 0 ? 6 : day - 1);
  return calc.addDays(iso, -back);
}

// Achievements reward CONSISTENCY AND REFLECTION ONLY.
// There is deliberately no achievement for a higher dose, a bigger stack, more products
// or a longer unbroken run of daily administration. Gamifying any of those would push a
// user toward more of a substance to earn a badge, which is exactly the wrong incentive
// on a health tracker.
const ACHIEVEMENTS = [
  { key: 'first_log', title: 'First entry', description: 'You logged your first dose.', test: function (s) { return s.totalLogs >= 1; } },
  { key: 'week_one', title: 'One week in', description: 'Seven days of tracking.', test: function (s) { return s.distinctDays >= 7; } },
  { key: 'month_one', title: 'One month in', description: 'Thirty days of tracking.', test: function (s) { return s.distinctDays >= 30; } },
  { key: 'first_checkin', title: 'Checked in', description: 'You completed your first weekly check-in.', test: function (s) { return s.checkins >= 1; } },
  { key: 'four_checkins', title: 'Four weeks of check-ins', description: 'You have a month of subjective data to look back on.', test: function (s) { return s.checkins >= 4; } },
  { key: 'first_measurement', title: 'Baseline set', description: 'You recorded your first measurement.', test: function (s) { return s.measurements >= 1; } },
  { key: 'honest_skip', title: 'Honest log', description: 'You recorded a skipped dose instead of leaving a gap. Accurate beats perfect.', test: function (s) { return s.skips >= 1; } },
  { key: 'rotation', title: 'Rotating well', description: 'You have logged four different sites.', test: function (s) { return s.distinctSites >= 4; } },
  { key: 'cycle_completed', title: 'Cycle finished', description: 'You saw a cycle through to its end date.', test: function (s) { return s.completedCycles >= 1; } },
  { key: 'researcher', title: 'Reader', description: 'You saved five pieces of research.', test: function (s) { return s.savedResearch >= 5; } }
];

async function checkAchievements(userId, date) {
  /* Every one of these feeds a threshold test, so a capped read does not make an
     achievement slightly late, it makes it unwinnable: distinctDays counted over the
     newest page stops climbing at the cap, which is roughly the point the long-tenure
     ones would have been earned. The counts are small for almost everyone and the paging
     costs one query; the exception is exactly the user who has earned the most. */
  const [doses, checkins, measurements, cycles, saved, earnedRows] = await Promise.all([
    db.docs.listAll('doses', userId, {}),
    db.docs.listAll('checkins', userId, {}),
    db.docs.listAll('measurements', userId, {}),
    db.docs.listAll('cycles', userId, {}),
    db.docs.listAll('saved_research', userId, {}),
    db.docs.listAll('achievements', userId, {})
  ]);

  const stats = {
    totalLogs: doses.filter(function (d) { return d.status === 'taken'; }).length,
    distinctDays: new Set(doses.map(function (d) { return d.date; })).size,
    skips: doses.filter(function (d) { return d.status === 'skipped'; }).length,
    distinctSites: new Set(doses.map(function (d) { return d.site; }).filter(Boolean)).size,
    checkins: checkins.length,
    measurements: measurements.length,
    completedCycles: cycles.filter(function (x) { return x.status === 'completed'; }).length,
    savedResearch: saved.length
  };

  const have = new Set(earnedRows.map(function (a) { return a.key; }));
  const unlocked = [];
  for (const a of ACHIEVEMENTS) {
    if (have.has(a.key)) continue;
    let passes = false;
    try { passes = !!a.test(stats); } catch (e) { passes = false; }
    if (!passes) continue;
    await db.docs.insert('achievements', userId, { key: a.key, earnedAt: new Date().toISOString(), onDate: date });
    unlocked.push({ key: a.key, title: a.title, description: a.description });
  }
  return unlocked;
}

module.exports.ACHIEVEMENTS = ACHIEVEMENTS;
module.exports.checkAchievements = checkAchievements;
module.exports.startOfWeek = startOfWeek;
// Exported so the self-test can exercise the function that actually ships. A test that
// restates the algorithm alongside it passes just as happily when the shipped copy is
// the one that is wrong, which is the failure this whole phase has been about.
module.exports.recomputeVial = recomputeVial;
// Same reason. The one case this function has to get right is the one the API cannot be
// asked for over HTTP without starving the vial's compare-and-set five times in a row.
module.exports.ledgerNote = ledgerNote;
