// Weekly check-ins, measurements, the insight view and share cards.
//
// A NOTE ON WHAT THE INSIGHTS DO AND DO NOT SAY.
// This screen shows the user their own numbers next to each other and describes what
// changed. It never asserts that one caused the other. A tracker with a sample size of
// one, no control and no blinding cannot establish causation, and dressing a correlation
// up as an effect is how people end up increasing a dose on the strength of a coincidence.
// Every comparison is phrased as an observation and carries that caveat.
'use strict';

const db = require('../db');
const v = require('../lib/validate');
const calc = require('../lib/calc');
const logging = require('./logging');

const SCALES = ['energy', 'sleep', 'mood', 'appetite', 'soreness', 'focus'];

module.exports = function (route) {

  // -------------------------------------------------------- weekly check-in
  route('GET', '/api/checkins', 'user', async function (c) {
    const rows = await db.docs.list('checkins', c.ctx.id, { limit: 104, orderKey: 'weekStart' });
    const thisWeek = logging.startOfWeek(c.today, 'monday');
    c.json(200, {
      checkins: rows,
      scales: SCALES,
      currentWeekStart: thisWeek,
      currentDone: rows.some(function (r) { return r.weekStart === thisWeek; })
    });
  });

  route('POST', '/api/checkins', 'user', async function (c) {
    const weekStart = v.date(c.body.weekStart, 'weekStart', { optional: true })
      || logging.startOfWeek(c.today, 'monday');

    // A check-in cannot be filed for a week that has not started.
    if (calc.daysBetween(c.today, weekStart) > 0) {
      return c.fail(400, 'future_week', 'That week has not started yet.');
    }

    // THIS ENDPOINT REPLACES THE WEEK, IT DOES NOT PATCH IT.
    // Every scale is written on every save, including the ones the caller left out, which
    // become null. That is deliberate: db.docs.update merges, so a key that is merely
    // absent keeps whatever it held before. Writing only the keys that arrived meant a
    // user who cleared Energy saw it come back at its old value on the next screen, with
    // no error and nothing to click. A stale 4 out of 5 sitting in someone's health record
    // because they could not delete it is worse than a slightly blunter endpoint.
    const record = { weekStart: weekStart, recordedAt: new Date().toISOString() };
    SCALES.forEach(function (k) {
      record[k] = v.num(c.body[k], k, { optional: true, min: 1, max: 5, integer: true });
    });
    record.note = v.note(c.body.note, 'note', 2000);

    // Side effects are recorded as free text the user writes, not picked from a list of
    // symptoms we suggest. A checklist of side effects primes people to report them and
    // starts to look like a clinical instrument, which this is not.
    record.sideEffects = v.note(c.body.sideEffects, 'sideEffects', 2000);

    const saved = await db.docs.upsert('checkins', c.ctx.id, ['weekStart'], record);
    const unlocked = await logging.checkAchievements(c.ctx.id, c.today);
    c.json(201, { checkin: saved, unlocked: unlocked });
  });

  // --------------------------------------------------------- measurements
  route('GET', '/api/measurements', 'user', async function (c) {
    const rows = await db.docs.list('measurements', c.ctx.id, { limit: 1000, orderKey: 'date', ascending: true });
    c.json(200, { measurements: rows, series: buildSeries(rows) });
  });

  route('POST', '/api/measurements', 'user', async function (c) {
    const date = v.date(c.body.date, 'date', { optional: true }) || c.today;
    if (calc.daysBetween(c.today, date) > 0) {
      return c.fail(400, 'future_date', 'You cannot record a measurement for a future date.');
    }
    /* Every measure is written on every save, present in the body or not.

       This used to build the record only from the keys the request mentioned, and the
       upsert underneath it is a JSONB merge, so an unmentioned key kept whatever was
       already stored for that day. Measured on this build:

         save {weightKg: 90, waistCm: 100}  then  save {weightKg: 80}
         stored: {"weightKg":80,"waistCm":100}

       A waist measurement the user had just cleared stayed on the record, attributed to
       that date, and then went on to draw the trend line. There is no way to correct a
       mistyped measurement downwards to nothing.

       Writing every key is only safe because the form now loads the existing entry for
       the chosen date and fills the boxes with it (see addMeasurement in
       tracker/views-progress.js). Without that, "the box is empty" would mean "I did not
       type anything just now" rather than "there is no value", and this change would
       delete this morning's weight when someone logged their waist in the evening. The
       two halves are one fix and neither is correct alone. */
    const record = {
      date: date,
      recordedAt: new Date().toISOString(),
      // v.num already answers null for an absent optional field, so there is no `|| null`
      // here: that would also turn a real 0 into "not measured", and a validator is the
      // wrong thing to second-guess with a falsy test on a number.
      weightKg: v.num(c.body.weightKg, 'weightKg', { optional: true, min: 20, max: 400 }),
      waistCm: v.num(c.body.waistCm, 'waistCm', { optional: true, min: 30, max: 250 }),
      bodyFatPct: v.num(c.body.bodyFatPct, 'bodyFatPct', { optional: true, min: 2, max: 70 }),
      note: v.note(c.body.note, 'note', 500)
    };

    if (record.weightKg === null && record.waistCm === null && record.bodyFatPct === null) {
      return c.fail(400, 'nothing_to_save', 'Add at least one measurement.');
    }

    const saved = await db.docs.upsert('measurements', c.ctx.id, ['date'], record);
    const unlocked = await logging.checkAchievements(c.ctx.id, date);
    c.json(201, { measurement: saved, unlocked: unlocked });
  });

  route('DELETE', '/api/measurements/:id', 'user', async function (c) {
    const ok = await db.docs.remove('measurements', c.ctx.id, c.params.id);
    c.json(ok ? 200 : 404, ok ? { status: 'ok' } : { error: 'not_found' });
  });

  // -------------------------------------------------------------- timeline
  // Overlapping cycles laid out as bars against a shared date axis.
  route('GET', '/api/timeline', 'user', async function (c) {
    const cycles = await db.docs.list('cycles', c.ctx.id, { limit: 200, orderKey: 'startDate', ascending: true });
    if (!cycles.length) return c.json(200, { from: null, to: null, lanes: [] });

    const today = c.today;
    let from = cycles[0].startDate;
    let to = today;
    cycles.forEach(function (x) {
      if (x.startDate < from) from = x.startDate;
      const end = x.endDate || today;
      if (end > to) to = end;
    });

    const doses = await db.docs.list('doses', c.ctx.id, { limit: 2000, orderKey: 'date' });
    const byCycle = {};
    doses.forEach(function (d) { (byCycle[d.cycleId] = byCycle[d.cycleId] || []).push(d); });

    const span = Math.max(1, calc.daysBetween(from, to));
    const lanes = cycles.map(function (cycle) {
      const end = cycle.endDate || (cycle.status === 'active' ? today : cycle.endDate || today);
      const offset = calc.daysBetween(from, cycle.startDate);
      const length = Math.max(1, calc.daysBetween(cycle.startDate, end));
      const logs = byCycle[cycle.id] || [];
      return {
        cycleId: cycle.id,
        label: cycle.label || cycle.peptideKey,
        colour: cycle.colour || 'green',
        status: cycle.status,
        startDate: cycle.startDate,
        endDate: cycle.endDate,
        offsetPct: (offset / span) * 100,
        widthPct: (length / span) * 100,
        dosesTaken: logs.filter(function (d) { return d.status === 'taken'; }).length,
        dosesSkipped: logs.filter(function (d) { return d.status === 'skipped'; }).length
      };
    });

    c.json(200, { from: from, to: to, days: span, today: today, lanes: lanes });
  });

  // -------------------------------------------------------------- insights
  route('GET', '/api/insights', 'user', async function (c) {
    const [checkins, measurements, cycles] = await Promise.all([
      db.docs.list('checkins', c.ctx.id, { limit: 104, orderKey: 'weekStart', ascending: true }),
      db.docs.list('measurements', c.ctx.id, { limit: 1000, orderKey: 'date', ascending: true }),
      db.docs.list('cycles', c.ctx.id, { limit: 200 })
    ]);

    const cards = [];

    // Weight change over the tracked window.
    const weights = measurements.filter(function (m) { return typeof m.weightKg === 'number'; });
    if (weights.length >= 2) {
      const first = weights[0], last = weights[weights.length - 1];
      const delta = last.weightKg - first.weightKg;
      cards.push({
        kind: 'measurement',
        title: 'Weight',
        value: (delta >= 0 ? '+' : '') + delta.toFixed(1) + ' kg',
        detail: 'Between ' + first.date + ' and ' + last.date + ', across ' + weights.length + ' entries.',
        caveat: 'This is your recorded weight over time. It is not evidence that anything you logged caused the change.'
      });
    } else if (weights.length === 1) {
      cards.push({ kind: 'measurement', title: 'Weight', value: weights[0].weightKg.toFixed(1) + ' kg', detail: 'One entry so far. A second gives you a trend.', caveat: null });
    }

    // Subjective scales, first four weeks against the most recent four.
    SCALES.forEach(function (key) {
      const vals = checkins.filter(function (x) { return typeof x[key] === 'number'; });
      if (vals.length < 4) return;
      const early = vals.slice(0, Math.min(4, Math.floor(vals.length / 2)));
      const late = vals.slice(-Math.min(4, Math.floor(vals.length / 2)));
      const avg = function (arr) { return arr.reduce(function (s, x) { return s + x[key]; }, 0) / arr.length; };
      const change = avg(late) - avg(early);
      if (Math.abs(change) < 0.25) return;
      cards.push({
        kind: 'checkin',
        title: key.charAt(0).toUpperCase() + key.slice(1),
        value: (change > 0 ? 'up ' : 'down ') + Math.abs(change).toFixed(1) + ' of 5',
        detail: 'Comparing your first ' + early.length + ' check-ins with your last ' + late.length + '.',
        caveat: 'Self-reported scores drift for all sorts of reasons. Treat this as something to notice, not a result.'
      });
    });

    /* Adherence, which is the one number a tracker can state without qualification, and
       was therefore the worst place in the app to state a wrong one.

       Both halves of the fraction have to count the same thing. They did not: the
       numerator counted DOSES and the denominator counted DOSING DAYS, so every
       twice-daily cycle contributed twice as many doses as days and inflated the result
       by exactly the factor of its own schedule. Measured on this build, a twice-daily
       cycle whose evening dose was never once taken — ten of twenty scheduled doses
       logged — reported "100%, 10 of 10 scheduled doses logged". A hundred per cent is
       the most reassuring number this screen can print, and it printed it over a schedule
       half of which had never been followed.

       Two further mismatches in the same fraction, both silent and both inflating: doses
       from abandoned cycles counted in the numerator while those cycles were excluded
       from the denominator, and as-needed cycles have no schedule at all, so their doses
       were numerator with nothing underneath. The set of cycles that counts is now
       decided once and both halves are read off it. */
    const today = c.today;
    const adherence = await adherenceFraction(db, c.ctx.id, cycles, today);
    const scheduled = adherence.scheduled;
    if (scheduled > 0 && !adherence.truncated) {
      cards.push({
        kind: 'adherence',
        title: 'Adherence',
        // Capped for the same reason the per-cycle figure is: extra as-and-when doses on
        // a scheduled day are real and counted elsewhere, but "112 per cent adherent" is
        // not a number that means anything.
        value: Math.min(100, Math.round((adherence.taken / scheduled) * 100)) + '%',
        detail: adherence.taken + ' of ' + scheduled + ' scheduled doses logged.',
        /* The only card here that made a claim about the user and then declined to say
           what the claim rested on. Both of its siblings carry one, and the client only
           renders the footer `if (card.caveat)`, so this one shipped as a bare percentage
           with nothing under it: the most judgemental number on the page, presented as
           the most certain.

           Two things it is not. The denominator is the schedule the USER entered, so this
           is adherence to their own plan and not to anybody's clinical advice. And the
           numerator is what was logged, so a dose taken and never recorded is scored here
           as a dose missed. It is a measure of the record, not of the person. */
        caveat: 'This compares your log against the schedule you set yourself. A dose you took but never logged counts as a miss here.'
      });
    }

    const sideEffectNotes = checkins.filter(function (x) { return x.sideEffects && x.sideEffects.trim(); })
      .map(function (x) { return { weekStart: x.weekStart, text: x.sideEffects }; });

    c.json(200, {
      cards: cards,
      sideEffectNotes: sideEffectNotes,
      dataPoints: { checkins: checkins.length, measurements: measurements.length, doses: adherence.doseCount },
      // The honest floor. Below this there is nothing meaningful to show and the app
      // says so rather than drawing a confident-looking chart through three points.
      enoughData: checkins.length >= 4 || measurements.length >= 4,
      disclaimer: 'Everything here is your own logged data. Nothing on this screen is a medical finding, and none of it should be used to decide whether to start, change or stop anything.'
    });
  });

  // ------------------------------------------------------------ share card
  // Returns the DATA for a share card. It contains no health details: consistency and
  // duration only. A user sharing their streak should not accidentally publish which
  // compounds they are on, at what dose, or their weight.
  route('GET', '/api/share-card', 'user', async function (c) {
    // listAll, not list: the card reports how long this person has been tracking, and it
    // reads that off the OLDEST dose. A capped list returns the newest page, so the answer
    // was not merely approximate, it was the wrong end of the history. Measured on a
    // 5000-dose account: first dose reported as 2024-03-19 against a true 2016-01-01.
    const [doses, cycles, achievements] = await Promise.all([
      db.docs.listAll('doses', c.ctx.id, {}),
      db.docs.list('cycles', c.ctx.id, { limit: 200 }),
      db.docs.list('achievements', c.ctx.id, { limit: 100 })
    ]);
    const taken = doses.filter(function (d) { return d.status === 'taken'; });
    const dates = taken.map(function (d) { return d.date; }).sort();
    c.json(200, {
      card: {
        daysTracking: dates.length ? calc.daysBetween(dates[0], c.today) + 1 : 0,
        entriesLogged: taken.length,
        checkInWeeks: (await db.docs.list('checkins', c.ctx.id, { limit: 104 })).length,
        badges: achievements.length,
        activeCycleCount: cycles.filter(function (x) { return x.status === 'active'; }).length
      },
      excluded: ['peptide names', 'doses', 'weight', 'measurements', 'notes'],
      note: 'Share cards carry consistency numbers only. Nothing about what you are tracking is included.'
    });
  });
};

/* Both halves of the adherence fraction, read and counted by ONE function.

   THE FAULT THIS EXISTS TO PREVENT is not an arithmetic error. It is the two halves being
   read to different depths. The numerator used to be a single list() capped at 2000 rows
   across every cycle the user has; the denominator is a per-cycle loop, each pass allowed
   its own cap. With one cycle the two clip together and cancel, which is why it survived
   every earlier review. With several cycles the denominator scales and the numerator
   cannot. Measured on this build: three daily cycles running three years, the user
   perfectly adherent, every dose logged, and the card read

       "61%   2000 of 3291 scheduled doses logged."

   Someone who had not missed a single dose was told they had missed nearly 1300.
   Adherence is described two screens away as the one number a tracker can state without
   qualification, which makes it the worst number in the app to get wrong, and this failure
   is silent, plausible and reads as the user's fault rather than the software's.

   So the read moved in here with the arithmetic. Neither half can be shortened now without
   the other being visibly shortened beside it, and the suite seeds a history past a single
   page and checks the fraction that comes back. A test over the arithmetic alone would
   have passed throughout: the arithmetic was never wrong.

   Takes `db` as an argument rather than closing over the module import purely so the suite
   drives the same function the route does, against the same driver, rather than a copy. */
async function adherenceFraction(db, userId, cycles, today) {
  const counted = cycles.filter(function (cycle) {
    return cycle.status !== 'abandoned' && calc.dosesPerWeek(cycle.frequency);
  });
  const countedIds = new Set(counted.map(function (cycle) { return cycle.id; }));

  // listAll, as share-card and checkAchievements already do. The caveat printed under this
  // card calls it a measure of the record rather than of the person; a record has to be
  // read in full before it can be measured.
  const doses = await db.docs.listAll('doses', userId, { orderKey: 'date' });
  const taken = doses.filter(function (d) {
    return d.status === 'taken' && countedIds.has(d.cycleId);
  }).length;

  /* High enough that no real cycle reaches it, and the card withheld rather than the
     shortfall absorbed if one somehow does.

     This cap was 2000 days, which a cycle passes after five and a half years. Past it the
     denominator stops growing while the numerator keeps counting, so adherence drifts
     upward toward a flattering 100 per cent. That is the more dangerous of the two
     directions: a truncated denominator does not look broken, it looks like praise. */
  const SCHEDULE_CAP = 20000;
  let scheduled = 0;
  let truncated = false;
  counted.forEach(function (cycle) {
    const upTo = cycle.endDate && cycle.endDate < today ? cycle.endDate : today;
    const days = calc.scheduleBetween(cycle, cycle.startDate, upTo, SCHEDULE_CAP);
    if (days.length >= SCHEDULE_CAP) {
      truncated = true;
      console.error('[insights] cycle ' + cycle.id + ' hit the ' + SCHEDULE_CAP +
        '-day schedule cap; adherence withheld rather than published understated');
    }
    // Dosing days times slots per day, because it is doses being counted above.
    scheduled += days.length * calc.slotsFor(cycle.frequency).length;
  });

  return { taken: taken, scheduled: scheduled, truncated: truncated, doseCount: doses.length };
}

function buildSeries(rows) {
  const keys = ['weightKg', 'waistCm', 'bodyFatPct'];
  const out = {};
  keys.forEach(function (k) {
    const pts = rows.filter(function (r) { return typeof r[k] === 'number'; })
      .map(function (r) { return { date: r.date, value: r[k] }; });
    if (pts.length) out[k] = pts;
  });
  return out;
}

module.exports.SCALES = SCALES;
module.exports.adherenceFraction = adherenceFraction;
