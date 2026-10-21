// Which reconstitution mix a cycle is actually on right now.
//
// A cycle carries the mix the user PLANNED. A vial carries the mix they actually drew
// up, and the two are allowed to diverge: POST /api/vials takes vialMg and waterMl
// fresh every time, and PATCH /api/vials/:id can change waterMl on a vial that is
// already open. So "the cycle's numbers" and "the open vial's numbers" are two
// different concentrations, and only one of them is in the user's hand.
//
// Every figure shown together must come from the SAME object. Deriving clicks from the
// cycle while printing the vial's mg and mL is how a panel headed "This vial" ends up
// reading 10 mg / 1 mL / 20 clicks for a 1 mg dose: each number is arithmetically
// correct, they are answers to two different questions, and dialling what it says
// delivers twice the dose. That is a dosing error on screen, so the mix gets one
// definition here rather than a fallback expression repeated at each call site.
'use strict';

const db = require('../db');

// The open vial for a cycle, or null. At most one is ever open: POST /api/vials closes
// the previous one before inserting.
async function openVial(userId, cycleId) {
  const open = await db.docs.list('vials', userId, { where: { cycleId: cycleId, status: 'open' }, limit: 1 });
  return open.length ? open[0] : null;
}

/* Pure part, so callers that have already loaded the vial do not fetch it twice.

   Falls back to the cycle when no vial is open. That is the right answer for a cycle
   whose first vial has not been opened yet. It is NOT a safe thing to show silently once
   a vial HAS been open, and that distinction is what `hadVial` carries.

   The difference is the whole reason this module exists, restated: a cycle planned at
   10 mg in 2 mL, actually mixed at 10 mg in 3 mL, reads 30 clicks for a 1 mg dose while
   the vial is open. Finish that vial without opening a replacement and the same screen
   quietly says 20 clicks — measured on this build, Today went from "30 clicks, 10 mg /
   3 mL" to "20 clicks, 10 mg / 2 mL" with nothing on screen to mark the change. The user
   is still holding the 3 mL vial. Twenty clicks out of it is two thirds of the intended
   dose, and a divergence the other way is an overdose by the same mechanism.

   The fallback stays, because refusing to show any figure is worse than showing the
   planned one. What changes is that it now says so. `from` was already here and no
   caller ever read it; `hadVial` distinguishes "you have not started a vial yet" from
   "the vial you were using is finished", which are different sentences to a user. */
function mixOf(cycle, vial, hadVial) {
  if (vial) {
    return {
      vialMg: Number(vial.vialMg), waterMl: Number(vial.waterMl),
      from: 'vial', vialId: vial.id, hadVial: true
    };
  }
  return {
    vialMg: Number(cycle.vialMg), waterMl: Number(cycle.waterMl),
    from: 'cycle', vialId: null, hadVial: !!hadVial
  };
}

async function currentMix(userId, cycle) {
  const open = await openVial(userId, cycle.id);
  if (open) return mixOf(cycle, open, true);
  // Only asked when there is no open vial, so the common path still costs one query.
  const any = await db.docs.list('vials', userId, { where: { cycleId: cycle.id }, limit: 1 });
  return mixOf(cycle, null, any.length > 0);
}

// A specific vial by id, scoped to the user like everything else here. The dose ledger
// needs this: an entry is charged to the vial that was open when it was written, and
// crediting it back has to find that same vial even after it has been finished.
async function vialById(userId, vialId) {
  if (!vialId) return null;
  return db.docs.get('vials', userId, vialId);
}

/* Vial state for many cycles in one query. The Today screen needs the mix for every
   active cycle and must not issue one query per cycle to get it.
   Returns { open: { cycleId: vial }, everHad: { cycleId: true } } — the second half is
   what lets a row say "your vial is finished" rather than "no vial yet". */
async function vialsByCycle(userId) {
  const rows = await db.docs.list('vials', userId, { limit: 1000 });
  const open = {}, everHad = {};
  rows.forEach(function (vial) {
    everHad[vial.cycleId] = true;
    if (vial.status === 'open' && !open[vial.cycleId]) open[vial.cycleId] = vial;
  });
  return { open: open, everHad: everHad };
}

// Kept for callers that only want the open ones.
async function openVialsByCycle(userId) {
  return (await vialsByCycle(userId)).open;
}

module.exports = { openVial, vialById, mixOf, currentMix, vialsByCycle, openVialsByCycle };
