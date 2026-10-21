// Reconstitution and pen-dosing arithmetic.
// This module is the SINGLE source of truth for every number the tracker displays.
// Nothing anywhere else may hardcode a click count. The live pen-guide.html had two
// hand-typed click counts drift out of sync with its own engine (Tesamorelin read
// "3 clicks" where the maths gives 5); deriving every number at render time is the
// structural fix for that class of defect.
'use strict';

// A U-100 insulin pen is graduated in units. 100 units = 1 mL, so one click = 0.01 mL.
const ML_PER_CLICK = 0.01;

function isPositiveNumber(n) {
  return typeof n === 'number' && isFinite(n) && n > 0;
}

// mg of peptide delivered by a single click of the pen.
function mgPerClick(vialMg, waterMl) {
  if (!isPositiveNumber(vialMg) || !isPositiveNumber(waterMl)) return null;
  return (vialMg / waterMl) * ML_PER_CLICK;
}

// Concentration in mg per mL. Useful for syringe users who do not have a pen.
function concentrationMgPerMl(vialMg, waterMl) {
  if (!isPositiveNumber(vialMg) || !isPositiveNumber(waterMl)) return null;
  return vialMg / waterMl;
}

// Clicks required for a target dose. Rounded to the nearest whole click because a pen
// cannot be dialled to a fraction. `exactClicks` is returned alongside so the UI can
// warn when rounding moves the delivered dose meaningfully away from the target.
function clicksForDose(vialMg, waterMl, doseMg) {
  const per = mgPerClick(vialMg, waterMl);
  if (per === null || !isPositiveNumber(doseMg)) return null;
  const exact = doseMg / per;
  // Math.round rounds halves away from zero in JavaScript, which matches the pen-guide
  // engine on the live site. Keeping the same rule keeps the two surfaces consistent.
  const clicks = Math.round(exact);
  const deliveredMg = clicks * per;
  const driftPct = doseMg === 0 ? 0 : ((deliveredMg - doseMg) / doseMg) * 100;
  return {
    // Echoed back so the result object is self-describing. doseWarnings() needs the vial
    // to say what the dose is being compared against, and it takes only this object:
    // a warning builder that had to be handed the inputs separately is a warning builder
    // that eventually gets handed the wrong ones.
    vialMg: vialMg,
    waterMl: waterMl,
    mgPerClick: per,
    concentrationMgPerMl: concentrationMgPerMl(vialMg, waterMl),
    targetMg: doseMg,
    exactClicks: exact,
    clicks: clicks,
    deliveredMg: deliveredMg,
    volumeMl: clicks * ML_PER_CLICK,
    driftPct: driftPct,
    // A pen cannot deliver less than one click. Anything under half a click rounds to
    // zero, which would silently render "0 clicks" — call that out rather than show it.
    belowPenResolution: clicks < 1,
    // More than a full 1 mL barrel cannot be given in one go on a standard U-100 pen.
    exceedsSinglePen: clicks > 100,
    /* How much of the vial one dose consumes, and whether it consumes more than the
       vial contains. Neither figure existed here, so nothing anywhere in the app
       compared the dose against the vial it was supposedly drawn from: a milligram
       typed where micrograms were meant produced a serene "40000 clicks at 0.05 mg per
       click", saved with a 201, and emptied the vial ledger in one write while
       adherence still read 100 per cent.

       exceedsVial is not the same test as exceedsSinglePen and neither implies the
       other. A 5 mg vial mixed in 0.5 mL, dosed at 6 mg, comes to 60 clicks: under the
       pen barrel, over the vial. The pen check asks what the syringe can hold; this one
       asks what is actually in the bottle. */
    pctOfVial: (doseMg / vialMg) * 100,
    exceedsVial: doseMg > vialMg
  };
}

/* The plain-English safety notes for a computed dose.

   This lives beside the arithmetic rather than in the route because three surfaces need
   the same sentences: the reconstitution endpoint, the log-dose modal that renders what
   it returns, and the write path that refuses the impossible ones. It used to live only
   in the route, and the modal quietly showed one of the four — it branched on
   belowPenResolution and printed nothing else, so every warning the server had already
   computed was dropped on the floor at the exact screen where a dose gets typed.

   The tone is deliberately flat. This is a tracker, not a prescriber: each line reports
   an arithmetic fact about the numbers the user entered and leaves the decision to them.
   None of them say what to take. */
function doseWarnings(d) {
  if (!d) return [];
  const out = [];
  // Trailing zeros make these read like instrument output rather than a sentence.
  const mg = function (n) { return String(Number(n.toFixed(4))) + ' mg'; };

  /* Order matters and is depended upon: the vial-capacity line is emitted first so that
     the dose write path, which refuses this one case outright, can take warnings[0] as
     its rejection message rather than keeping a second copy of the sentence. */
  if (d.exceedsVial) {
    // Named plainly, because the overwhelmingly common cause is a unit slip and the
    // ratio is usually a round 1000. Saying so is a factual observation about the two
    // numbers on screen, not a dosing instruction.
    out.push('One dose of ' + mg(d.targetMg) + ' is more than the whole ' + mg(d.vialMg) +
      ' vial holds, so it cannot be drawn from it. If the amount was meant to be micrograms, 1000 mcg is 1 mg.');
  }
  if (d.belowPenResolution) {
    out.push('That dose is smaller than a single click on a U-100 pen. Mixing with less water raises the concentration per click, or a graduated syringe measures smaller volumes than a pen can.');
  }
  /* Both of these are subordinate to the vial line: when the dose is bigger than the
     vial, saying it also overflows the pen barrel, or that it uses 400 per cent of the
     vial, adds nothing to a user who has just been told the first thing. */
  if (!d.exceedsVial) {
    if (d.exceedsSinglePen) {
      out.push('That works out at more than a full 1 mL pen. Check the vial size and the water volume.');
    } else if (d.pctOfVial > 50) {
      out.push('This one dose uses about ' + Math.round(d.pctOfVial) + ' per cent of the vial.');
    }
  }
  if (Math.abs(d.driftPct) >= 5 && !d.belowPenResolution) {
    /* Rounding drift was computed from the first day and shown almost nowhere. It is
       not a rounding nicety at low concentrations: 0.25 mg from a 70 mg vial in 2 mL is
       0.714 of a click, which rounds up to one click and delivers 0.35 mg, forty per
       cent over target, with every other flag on this object false. */
    out.push('Rounding to the nearest whole click puts the delivered amount ' +
      (d.driftPct > 0 ? 'above' : 'below') + ' the target by about ' + Math.abs(d.driftPct).toFixed(1) +
      ' per cent: ' + mg(d.deliveredMg) + ' rather than ' + mg(d.targetMg) + '.');
  }
  return out;
}

/* Whole doses left in what is left of a vial, counted in CLICKS rather than milligrams.

   The obvious Math.floor(remainingMg / doseMg) is wrong in a way that only appears on
   real data. `usedMg` is a running sum of dose amounts read back off the ledger, so three
   0.1 mg doses store as 0.30000000000000004 and a 1 mg vial reports 0.7 left. In binary
   floating point 0.7 / 0.1 is 6.999999999999999, which floors to 6, and the user is told
   six doses remain when seven do. It fires on most real doses, because 0.1, 0.2, 0.3 and
   0.7 are all non-representable, and it errs toward reordering early or abandoning a
   vial with ten per cent still in it.

   The same fault was found and fixed on the client tile in views-track.js by counting in
   clicks. This was the surviving twin, and the two disagreeing is precisely what pairing
   every surface to one engine was supposed to prevent: measured on a 1 mg mix after three
   0.1 mg doses, the tile said 7 and this said 6.

   A U-100 barrel is 100 clicks to the millilitre, so every quantity below is a whole
   number and none of this arithmetic can drift. The mg division survives only as a
   fallback for the cases with no pen resolution to count in: no water volume recorded, or
   a dose finer than a single click. Its quotient is rounded to nine places first so the
   float floor cannot bite there either. */
function dosesLeftInVial(remainingMg, doseMg, per) {
  if (per !== null && per > 0) {
    const clicksPerDose = Math.round(doseMg / per);
    if (clicksPerDose >= 1) return Math.floor(Math.round(remainingMg / per) / clicksPerDose);
  }
  return Math.floor(Number((remainingMg / doseMg).toFixed(9)));
}

// How much of the vial is left, and when it runs out at the current schedule.
// dosesPerWeek is derived from the cycle frequency, not guessed.
function vialProjection(vialMg, waterMl, doseMg, dosesPerWeek, usedMg) {
  if (!isPositiveNumber(vialMg) || !isPositiveNumber(doseMg)) return null;
  const used = typeof usedMg === 'number' && usedMg > 0 ? usedMg : 0;
  const remainingMg = Math.max(0, vialMg - used);
  const per = mgPerClick(vialMg, waterMl);
  const dosesRemaining = dosesLeftInVial(remainingMg, doseMg, per);
  /* Days from the NEXT dose to the LAST one, which is a count of the gaps between them
     and therefore one fewer than the number of doses.

     This used to be dosesRemaining / dosesPerWeek * 7, which prices the final dose as
     though it consumed a whole interval after itself. On a daily schedule that is one day
     out and the word "about" in the label covers it. On a weekly schedule it is a whole
     week: three weekly doses land on days 0, 7 and 14, and the card said the vial runs out
     in 21 days. It overstates supply, so it errs toward not reordering in time, which is
     the wrong direction for the one number a user plans a reorder from.

     The caller anchors this to the next scheduled dose rather than to today, because
     today's dose may already be logged and spent. See runsOutOn in routes/cycles.js.

     Still an approximation in one respect, and deliberately not papered over: it assumes
     the schedule keeps running at its stated rate. A pause scheduled to start before the
     vial empties would push the real date later than this. Anything that pauses a cycle
     invalidates the run-out estimate generally, and the label says "about". */
  let daysRemaining = null;
  if (isPositiveNumber(dosesPerWeek)) {
    daysRemaining = dosesRemaining > 0
      ? Math.floor(((dosesRemaining - 1) / dosesPerWeek) * 7)
      : 0;
  }
  return {
    vialMg: vialMg,
    usedMg: used,
    remainingMg: remainingMg,
    remainingPct: (remainingMg / vialMg) * 100,
    remainingMl: per === null ? null : (remainingMg / (vialMg / waterMl)),
    dosesRemaining: dosesRemaining,
    daysRemaining: daysRemaining
  };
}

// Frequency strings are stored as structured data, never free text, so the schedule
// engine and the vial projection cannot disagree about what "twice a week" means.
const FREQUENCIES = {
  daily: { label: 'Once a day', perWeek: 7, everyNDays: 1 },
  twice_daily: { label: 'Twice a day', perWeek: 14, everyNDays: 1, perDay: 2 },
  every_other_day: { label: 'Every other day', perWeek: 3.5, everyNDays: 2 },
  twice_weekly: { label: 'Twice a week', perWeek: 2, weekdays: [1, 4] },
  three_weekly: { label: 'Three times a week', perWeek: 3, weekdays: [1, 3, 5] },
  weekly: { label: 'Once a week', perWeek: 1, everyNDays: 7 },
  five_on_two_off: { label: '5 days on, 2 days off', perWeek: 5, weekdays: [1, 2, 3, 4, 5] },
  as_needed: { label: 'As needed', perWeek: null }
};

function frequency(key) {
  return Object.prototype.hasOwnProperty.call(FREQUENCIES, key) ? FREQUENCIES[key] : null;
}

function dosesPerWeek(freqKey) {
  const f = frequency(freqKey);
  return f ? f.perWeek : null;
}

// A dose row is unique on (cycle, date, slot). Every frequency except twice a day has
// one dose per dosing day, so its single slot is called "main". Twice a day has two, and
// they need distinct slot names or the second dose of the day upserts over the first and
// the morning entry disappears without a word: the record is gone, the site and note with
// it, while the vial has still been debited twice. Silently discarding something a user
// logged is worse than refusing to log it.
const SLOTS = {
  main: 'Dose',
  morning: 'Morning',
  evening: 'Evening'
};

function slotsFor(freqKey) {
  const f = frequency(freqKey);
  return f && f.perDay === 2 ? ['morning', 'evening'] : ['main'];
}

function slotLabel(slot) {
  return Object.prototype.hasOwnProperty.call(SLOTS, slot) ? SLOTS[slot] : 'Dose';
}

function dosesPerDay(freqKey) {
  return slotsFor(freqKey).length;
}

/* The order the Today list is drawn in.

   There was no order. Rows came out in whatever sequence the cycles happened to be stored
   in, and logging one left it exactly where it was. On one or two pens that is invisible.
   On eight it is the whole screen. Measured on the 8-pen account the stress harness builds,
   after logging the second row:

     1. [to do]  GLOW blend for skin and hair
     2. [done]   TB-500
     3. [to do]  Morning  BPC-157
     4. [to do]  Evening  BPC-157

   A finished row sitting between two unfinished ones, and nothing but the pill on the right
   to say so. The question this screen exists to answer is "what have I still got left", and
   answering it meant reading every row and checking each one. That is the failure Josh
   named: it can hold five to eight pens without being confusing.

   Done rows are kept rather than hidden, because a person wants to see that they logged the
   morning BPC-157 and they want to be able to correct it. They just do not want it in the
   way. A skip counts as done: it has been dealt with, which is the distinction that matters
   here rather than whether the dose was taken.

   Within each group the day runs in the order it is lived, morning then unslotted then
   evening, and ties break on the label so the list is stable between two loads with nothing
   changed. A screen that reshuffles itself on refresh is its own kind of confusing. */
const SLOT_ORDER = { morning: 0, main: 1, evening: 2 };

function sortDueRows(rows) {
  return rows.slice().sort(function (a, b) {
    const aDone = a.logged ? 1 : 0;
    const bDone = b.logged ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
    const aSlot = Object.prototype.hasOwnProperty.call(SLOT_ORDER, a.slot) ? SLOT_ORDER[a.slot] : 1;
    const bSlot = Object.prototype.hasOwnProperty.call(SLOT_ORDER, b.slot) ? SLOT_ORDER[b.slot] : 1;
    if (aSlot !== bSlot) return aSlot - bSlot;
    const aLabel = String(a.label || '');
    const bLabel = String(b.label || '');
    if (aLabel !== bLabel) return aLabel.localeCompare(bLabel);
    return String(a.cycleId || '').localeCompare(String(b.cycleId || ''));
  });
}

// ---- Date helpers -----------------------------------------------------------
// All scheduling is done in plain YYYY-MM-DD local dates. Storing an instant and
// re-deriving the day in a different timezone is how "13 of 30 orders landed on the
// wrong day" happens; a logged dose belongs to a calendar day, not a moment.

function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

// The day the USER is having, which is not the day the server is having.
//
// toISODate(new Date()) reads the server's local clock. Railway runs its containers in
// UTC and this app's users are in Brisbane, ten hours ahead, so from Brisbane midnight
// until 10am the server is still on yesterday. Measured against a server deliberately put
// behind the user: the Today screen showed the wrong date, and logging that day's dose or
// weight was REFUSED with "you cannot log a dose for a date in the future". Ten hours out
// of every twenty-four, the app told its users their own morning had not happened yet.
//
// The timezone is captured at signup for precisely this and was being stored and ignored.
const TZ_FORMATTERS = new Map();
function dayFormatter(timezone) {
  if (TZ_FORMATTERS.has(timezone)) return TZ_FORMATTERS.get(timezone);
  let f = null;
  try {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit'
    });
  } catch (e) {
    f = null;  // Not a real zone. Fall back rather than throw: a bad string in one
  }            // account's profile must not 500 every request that account makes.
  // Bounded, because the key comes from a user-supplied profile field and an unbounded
  // cache keyed on user input is a slow memory leak.
  if (TZ_FORMATTERS.size < 500) TZ_FORMATTERS.set(timezone, f);
  return f;
}

function isValidTimezone(timezone) {
  return typeof timezone === 'string' && timezone !== '' && !!dayFormatter(timezone);
}

function todayIn(timezone, now) {
  const at = now || new Date();
  const f = timezone ? dayFormatter(timezone) : null;
  if (!f) return toISODate(at);
  const parts = {};
  f.formatToParts(at).forEach(function (p) { parts[p.type] = p.value; });
  if (!parts.year || !parts.month || !parts.day) return toISODate(at);
  return parts.year + '-' + parts.month + '-' + parts.day;
}

function parseISODate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const parts = s.split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (d.getFullYear() !== parts[0] || d.getMonth() !== parts[1] - 1 || d.getDate() !== parts[2]) return null;
  return d;
}

function addDays(iso, n) {
  const d = parseISODate(iso);
  if (!d) return null;
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

function daysBetween(fromISO, toISO) {
  const a = parseISODate(fromISO);
  const b = parseISODate(toISO);
  if (!a || !b) return null;
  return Math.round((b - a) / 86400000);
}

/* Was this cycle paused on this date?

   `cycle.pauses` is an append-only list of {from, to} stretches, written by the cycle
   PATCH route as the status moves in and out of `paused`. Half open: `from` is the first
   day not owed, `to` is the day dosing resumed and IS owed again. An open stretch has
   `to: null` and runs to the end of time.

   A list rather than a single `pausedOn` field, because people pause more than once and
   one field forgets every stretch but the last: a cycle paused in June, resumed in July
   and paused again in August would silently reinstate June's missed doses as debt the
   moment it was paused the second time. The history is the only shape that survives
   that, and it stays small — a handful of entries over a cycle's life.

   Costs nothing for the overwhelming majority of cycles, which have no pauses at all and
   leave on the first line. */
function isPausedOn(cycle, iso) {
  const list = cycle && cycle.pauses;
  if (!Array.isArray(list) || !list.length) return false;
  for (let i = 0; i < list.length; i++) {
    const p = list[i] || {};
    if (!p.from) continue;
    if (daysBetween(p.from, iso) < 0) continue;   // the date is before this stretch began
    if (!p.to) return true;                       // still paused, no resume date yet
    if (daysBetween(p.to, iso) < 0) return true;  // inside a closed stretch
  }
  return false;
}

/* Is a given date a dosing day for this cycle? Handles on/off cycling (e.g. 5 on 2 off,
   or 8 weeks on 4 weeks off) layered on top of the weekly frequency.

   This one function is what every "was a dose owed on that day" question in the app
   resolves to: adherence, the calendar, the streak, the run-out projection. Which is why
   the pause check belongs here rather than in any of them. It used to be in none of
   them, so pausing a cycle stopped it appearing on Today (which filters on status) while
   the calendar went on drawing it as due and adherence went on counting the doses as
   owed. Measured on this build: a cycle paused after ten faithful days of a twenty-one
   day span read 48 per cent, having accrued eleven doses of debt across a break the user
   had deliberately taken. Marking someone down for a pause they chose, on a screen whose
   only job is to reflect their consistency back at them, is the opposite of what the
   number is for. */
function isDoseDay(cycle, iso) {
  const start = cycle.startDate;
  const offset = daysBetween(start, iso);
  if (offset === null || offset < 0) return false;
  if (cycle.endDate) {
    const past = daysBetween(cycle.endDate, iso);
    if (past !== null && past > 0) return false;
  }
  if (isPausedOn(cycle, iso)) return false;

  // Optional on/off block cycling, expressed in days.
  const on = Number(cycle.daysOn) || 0;
  const off = Number(cycle.daysOff) || 0;
  if (on > 0 && off > 0) {
    const pos = offset % (on + off);
    if (pos >= on) return false;
  }

  const f = frequency(cycle.frequency);
  if (!f) return false;
  if (f.perWeek === null) return false; // as-needed has no schedule
  if (f.weekdays) {
    const d = parseISODate(iso);
    return f.weekdays.indexOf(d.getDay()) !== -1;
  }
  if (f.everyNDays) {
    // Count from the cycle start so "every other day" stays in phase across months.
    const phaseOffset = on > 0 && off > 0 ? offset % (on + off) : offset;
    return phaseOffset % f.everyNDays === 0;
  }
  return false;
}

// Every scheduled dose day in a window, capped so a malformed cycle cannot spin.
function scheduleBetween(cycle, fromISO, toISO, cap) {
  const limit = typeof cap === 'number' ? cap : 400;
  const out = [];
  let cursor = fromISO;
  const span = daysBetween(fromISO, toISO);
  if (span === null || span < 0) return out;
  for (let i = 0; i <= span && out.length < limit; i++) {
    if (isDoseDay(cycle, cursor)) out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

module.exports = {
  ML_PER_CLICK,
  mgPerClick,
  concentrationMgPerMl,
  clicksForDose,
  doseWarnings,
  vialProjection,
  FREQUENCIES,
  frequency,
  dosesPerWeek,
  SLOTS,
  slotsFor,
  slotLabel,
  dosesPerDay,
  sortDueRows,
  toISODate,
  todayIn,
  isValidTimezone,
  parseISODate,
  addDays,
  daysBetween,
  isDoseDay,
  isPausedOn,
  scheduleBetween
};
