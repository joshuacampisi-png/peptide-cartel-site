// Cohort statistics over weekly check-ins.
//
// WHAT THIS IS FOR. The business needs to know whether people using the tracker are
// sleeping better, whether energy dips in week three, whether side effects cluster
// anywhere. Those are questions about a population. They are not questions about Alice,
// and answering them does not require knowing anything about Alice.
//
// WHY IT IS SHAPED LIKE THIS. The app tells every member, on the privacy screen and again
// on the admin break-glass screen, that no staff role can read their check-in answers.
// That sentence has to stay true. So this module is built so that it CANNOT make it false:
//
//   1. It is never given a user id. The caller passes an array of arrays, one inner array
//      per member, and the members arrive in no meaningful order. There is no identifier
//      in the input, so there is no identifier to leak into the output, and no future edit
//      to this file can add one back without changing the signature at the call site.
//   2. Nothing is reported unless enough distinct members contributed to it. A "mean" over
//      one person is that person's answer wearing a hat. See MIN_COHORT.
//   3. Free text never ARRIVES. Not the note, not the side-effect box, not keywords pulled
//      out of either. The caller passes `hasNote` and `hasSideEffects` as booleans and the
//      text itself stays in the route. So this module cannot report a note even by
//      accident, because it has never been shown one. A tally of terms sounds harmless and
//      is not: rare terms are close to unique, and someone who knows what one member is
//      dealing with can pick them out of a keyword list.
//
//      The earlier draft took whole check-in documents and counted `typeof note === 'string'`
//      itself. Same output, weaker guarantee: it relied on nobody ever adding a line that
//      read the string it was holding. Guarantee 3 is now enforced rather than intended,
//      and `assertNoFreeText` below makes a caller that reverts to passing raw documents
//      fail loudly instead of silently counting zero notes forever.
//
// The trade is deliberate. This answers less than a raw feed would, and it answers it
// without anyone having to trust that an admin screen will be used carefully.
'use strict';

/* The smallest number of distinct members a figure may be computed from.

   Five, not two. The failure this prevents is not hypothetical: with a floor of one, a
   "cohort average" for a week that only Alice filled in is Alice's answers, reported to an
   admin as a statistic, on a screen that exists precisely so that could not happen. Two
   and three are barely better, because anyone in the bucket can subtract themselves and
   read the rest.

   It also has to hold PER BUCKET rather than once overall. A cohort of forty members says
   nothing about the week in which only Alice answered, and it is the weekly series that
   makes a thin week easy to miss. Every bucket below is suppressed on its own count. */
const MIN_COHORT = 5;

/* And the floor applied to a figure counted WITHIN a cohort, which is a different question.

   The free-text block cleared the floor by asking whether five members had checked in at
   all, then reported how many of them had ticked the side-effect box. Those are not the same
   test. Five members check in, one of them ticks the box, and the screen prints:

     Side effects   1   check-ins mentioned something
     People         1   distinct members

   A group of five that Josh knows personally, and one of them has just been singled out as
   the one with a problem. Nothing in the payload names them, and it does not need to: the
   pool is five people and the count is one. That is the exact failure MIN_COHORT was written
   to prevent, reintroduced one level down, which is where these things always come back.

   The complement matters as much as the count. Four out of five is one person identified as
   the exception just as surely as one out of five is. So a figure is only shown when the
   group it describes and the group it leaves behind are both at or above the floor.

   Nought and everybody are deliberately allowed through. "Nobody mentioned side effects"
   and "everybody did" single nobody out; they describe the cohort uniformly, which is what
   this screen is for. It is the small minority, in either direction, that is a person. */
function smallGroup(total, counts) {
  if (total < MIN_COHORT) {
    return 'Fewer than ' + MIN_COHORT + ' members have checked in, so nothing is shown.';
  }
  const risky = counts.some(function (n) {
    if (n === 0 || n === total) return false;
    return n < MIN_COHORT || (total - n) < MIN_COHORT;
  });
  return risky
    ? 'One of these figures would describe fewer than ' + MIN_COHORT + ' of the '
      + total + ' members who have checked in, which would point at particular people. '
      + 'The whole block is withheld rather than shown in part.'
    : null;
}

/* The scales a check-in carries, in the order the screens show them. Kept here rather
   than imported from the route so this module stays free of anything request-shaped and
   can be exercised directly by the self-test. A scale absent from a check-in is null, and
   null is not zero: someone who skipped Mood is not someone with a mood of nothing. Nulls
   are dropped from every count below rather than coerced. */
const SCALES = ['energy', 'sleep', 'mood', 'appetite', 'soreness', 'focus'];

/* The boundary check for guarantee 3.

   A caller that hands over whole check-in documents instead of the reduced rows this
   module expects would still get plausible numbers back: the scales would total correctly
   and the free-text counts would come out as zero, forever, because `hasNote` was never
   set. Zero notes across four hundred check-ins is not obviously wrong on a screen, which
   is exactly why it has to fail here instead. */
function assertNoFreeText(rows) {
  const found = rows.some(function (r) {
    return typeof r.note === 'string' || typeof r.sideEffects === 'string';
  });
  if (found) {
    throw new Error('cohort.aggregate was given free text. Pass hasNote and hasSideEffects '
      + 'as booleans and leave the note and side-effect strings in the caller.');
  }
}

function median(sorted) {
  if (!sorted.length) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100;
}

/* One scale, over a set of contributions that already carry which member each came from.

   `contributions` is [{ member, value }]. The member marker is an array index chosen by
   this module, not anything the caller supplied, and it exists only to count distinct
   people. It never reaches the output. */
function summarise(contributions) {
  const members = new Set();
  const values = [];
  contributions.forEach(function (c) {
    if (c.value === null || c.value === undefined) return;
    members.add(c.member);
    values.push(c.value);
  });

  if (members.size < MIN_COHORT) {
    return {
      reported: false,
      // The count is deliberately absent as well. "Suppressed, 2 members" tells a reader
      // how close a bucket is to the floor, which over a series of weeks is itself a
      // signal about who is filling things in.
      reason: 'Fewer than ' + MIN_COHORT + ' members answered this, so no figure is shown.'
    };
  }

  const sorted = values.slice().sort(function (a, b) { return a - b; });
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  values.forEach(function (n) { if (distribution[n] !== undefined) distribution[n] += 1; });

  return {
    reported: true,
    members: members.size,
    responses: values.length,
    mean: Math.round((values.reduce(function (a, b) { return a + b; }, 0) / values.length) * 100) / 100,
    median: median(sorted),
    distribution: distribution
  };
}

function summariseAll(rows) {
  const out = {};
  SCALES.forEach(function (key) {
    out[key] = summarise(rows.map(function (r) {
      return { member: r.member, value: r.checkin[key] };
    }));
  });
  return out;
}

/* members: an array of arrays. One inner array per member, each holding that member's
   reduced check-in rows: the six scales, a `weekStart`, and `hasNote` / `hasSideEffects`
   as booleans. No ids, no emails, no free text, no order that means anything.

   Returns a report that is safe to put in front of an administrator. */
function aggregate(members, opts) {
  const o = opts || {};
  const list = Array.isArray(members) ? members : [];

  /* Flattened with a member marker attached, so every count below can ask "how many
     distinct people" rather than "how many rows". Those two numbers come apart the moment
     one enthusiastic member files twelve weeks and everyone else files one, which is the
     ordinary shape of a young product rather than an edge case. */
  const rows = [];
  list.forEach(function (theirs, i) {
    (theirs || []).forEach(function (checkin) {
      if (checkin && typeof checkin === 'object') rows.push({ member: i, checkin: checkin });
    });
  });
  assertNoFreeText(rows.map(function (r) { return r.checkin; }));

  const contributing = new Set(rows.map(function (r) { return r.member; }));

  /* Weekly buckets, each suppressed on its own membership. Sorted by week so the series
     reads left to right; the sort is on the ISO date string, which sorts correctly as
     text, so no Date objects are constructed here. */
  const byWeek = {};
  rows.forEach(function (r) {
    const w = r.checkin.weekStart;
    if (!w) return;
    (byWeek[w] = byWeek[w] || []).push(r);
  });
  const weeks = Object.keys(byWeek).sort().map(function (w) {
    const bucket = byWeek[w];
    const distinct = new Set(bucket.map(function (r) { return r.member; }));
    if (distinct.size < MIN_COHORT) {
      return {
        weekStart: w,
        reported: false,
        reason: 'Fewer than ' + MIN_COHORT + ' members checked in this week, so the week is not broken out.'
      };
    }
    return {
      weekStart: w,
      reported: true,
      members: distinct.size,
      checkins: bucket.length,
      scales: summariseAll(bucket)
    };
  });

  /* Free text, counted and never seen.

     Both boxes are counted the same way and neither has been passed in. The side-effect
     count is the one with real operational value: a rise in the proportion of check-ins
     mentioning anything at all is worth knowing about and does not require knowing what
     was said. If it moves, the honest next step is to ask members, not to go and read. */
  const withSideEffects = rows.filter(function (r) { return r.checkin.hasSideEffects === true; });
  const withNote = rows.filter(function (r) { return r.checkin.hasNote === true; });
  const sideEffectMembers = new Set(withSideEffects.map(function (r) { return r.member; })).size;
  const noteMembers = new Set(withNote.map(function (r) { return r.member; })).size;
  const freeTextWithheld = smallGroup(contributing.size, [sideEffectMembers, noteMembers]);

  return {
    minimumCohort: MIN_COHORT,
    generatedFor: o.label || null,
    totals: {
      membersWithCheckins: contributing.size,
      checkins: rows.length,
      weeksCovered: Object.keys(byWeek).length
    },
    scales: summariseAll(rows),
    weeks: weeks,
    freeText: freeTextWithheld
      ? { reported: false, reason: freeTextWithheld }
      : {
        reported: true,
        checkinsMentioningSideEffects: withSideEffects.length,
        membersMentioningSideEffects: sideEffectMembers,
        checkinsWithANote: withNote.length,
        note: 'Counts only. The text of a note or a side-effect box is never passed into this calculation and is not available to any role.'
      },
    /* Said in the payload, not only in the docs, because this object is what a future
       reader of a log or a screen will actually have in front of them. */
    method: 'Aggregated across accounts and attributable to none. No account identifier is '
      + 'passed into this calculation. Any figure drawn from fewer than ' + MIN_COHORT
      + ' members is withheld rather than rounded.'
  };
}

/* The projection from a stored check-in to the row this module accepts.

   It lives here, next to the guarantee it upholds, rather than in the route. A route is a
   place people add fields to; a module whose entire purpose is to not carry certain fields
   is not. Anything not named here is dropped, so a check-in that grows a new free-text box
   next year does not quietly start flowing into cohort statistics because someone extended
   the writer and never thought about the reader. */
function reduce(doc) {
  const row = { weekStart: doc && doc.weekStart ? String(doc.weekStart) : null };
  SCALES.forEach(function (key) {
    const val = doc ? doc[key] : null;
    row[key] = typeof val === 'number' ? val : null;
  });
  row.hasNote = !!(doc && typeof doc.note === 'string' && doc.note.trim() !== '');
  row.hasSideEffects = !!(doc && typeof doc.sideEffects === 'string' && doc.sideEffects.trim() !== '');
  return row;
}

module.exports = { aggregate: aggregate, reduce: reduce, SCALES: SCALES, MIN_COHORT: MIN_COHORT };
