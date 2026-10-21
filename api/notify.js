/* notify.js — the member-facing half of the audit log.

   The audit log records what happened to an account. Only staff can read it. This puts
   the handful of events that a member has a right to hear about into their own feed,
   where they will actually see them.

   Until this existed, the only writer to `notifications` was admin.js: the notice that a
   staff member had looked at your account. Everything else about the feed was aspiration.
   The empty state on the screen says "Account changes, and any time a staff member looks
   at your account, land in this feed" — the second half was true and the first half was
   not, so the app was describing a safety net it had not built.

   WHAT GOES IN HERE. Only events where a member finding out late is a problem: their
   password changed, every device was signed out, a full copy of their health data was
   downloaded, their account was scheduled for erasure, sign-in was frozen after repeated
   failures. Each one is either the fingerprint of somebody else in the account or an
   irreversible thing happening to it.

   WHAT DOES NOT. Ordinary use. Logging a dose, finishing a cycle, hitting a streak. A
   feed that pings on things the member just did trains them to ignore it, and the one
   message that matters then arrives in a column of noise. The brief also rules out
   nudging anyone towards more product or more frequent dosing, and a notification feed is
   exactly where that pressure would end up if it were allowed in at all.

   Never throws. A notification is a courtesy attached to an operation that has already
   succeeded, so a failure to write one must not turn a completed password change into a
   500 and send the user round to try it again. It is logged loudly instead. */
'use strict';

const db = require('./db');

/* The security notices, written once here rather than at each call site so that the
   wording of "someone may be in your account" is reviewed in one place.

   `body` is a function of the detail object so a notice can name the specific thing that
   happened. Keep them plain and non-alarming: most of the time this is the member
   themselves, and a message that reads like a breach alert every time is a message that
   gets muted. Say what happened, say what to do if it was not them. */
const KINDS = {
  password_changed: {
    severity: 'warn',
    title: 'Your password was changed',
    body: function () {
      return 'The password on this account was changed, and every other signed-in device was signed out. ' +
        'If that was not you, reset your password now and then sign out of all devices from Settings.';
    }
  },
  password_reset: {
    severity: 'warn',
    title: 'Your password was reset',
    body: function () {
      return 'Your password was reset using a reset link, and every signed-in device was signed out. ' +
        'If that was not you, reset your password again straight away and contact us.';
    }
  },
  sessions_revoked: {
    severity: 'info',
    title: 'You were signed out of your other devices',
    body: function () {
      return 'Every device except the one you were using has been signed out. ' +
        'If that was not you, change your password now.';
    }
  },
  /* The export is the whole account in one file: every dose, note, measurement and
     check-in. If a session is ever taken over, this is the way the data leaves, and it
     leaves quietly. Telling the member is the only trace they get. */
  data_exported: {
    severity: 'warn',
    title: 'A copy of your data was downloaded',
    body: function (d) {
      return 'Someone signed in to this account downloaded the full data export: everything the tracker ' +
        'holds about you, including your dose log, notes, measurements and check-ins' +
        (d && d.records ? ' (' + d.records + ' records)' : '') + '. ' +
        'If that was not you, change your password now.';
    }
  },
  delete_scheduled: {
    severity: 'warn',
    title: 'Your account is scheduled for deletion',
    body: function (d) {
      return 'This account and everything in it will be permanently erased' +
        (d && d.on ? ' on ' + d.on : ' shortly') + '. ' +
        'You can stop that at any time before then from Settings. If you did not ask for this, cancel it and change your password.';
    }
  },
  delete_cancelled: {
    severity: 'info',
    title: 'Your account deletion was cancelled',
    body: function () {
      return 'The scheduled deletion of this account has been called off. Nothing was erased.';
    }
  },
  /* Written when the account itself is frozen, not on each failed attempt. The member is
     the one person who can tell us whether it was them mistyping or somebody else
     guessing, and they cannot tell us if nobody says it happened. */
  signin_locked: {
    severity: 'warn',
    title: 'Sign-in to your account was temporarily blocked',
    body: function () {
      return 'There were enough failed sign-in attempts on this account for us to block sign-in for a short ' +
        'while. If none of them were you, change your password once you can get back in.';
    }
  }
};

/* Drop a notice into a member's feed.

   `kind` must be one of KINDS. An unknown kind is a programming error and is logged
   rather than written, because a notification with no wording is worse than none. */
async function notify(userId, kind, detail) {
  const spec = KINDS[kind];
  if (!spec) {
    console.error('[notify] unknown notification kind: ' + kind);
    return null;
  }
  if (!userId) return null;
  try {
    return await db.docs.insert('notifications', userId, {
      kind: kind,
      title: spec.title,
      body: spec.body(detail || {}),
      severity: spec.severity,
      at: new Date().toISOString(),
      /* Unread is the ABSENCE of readAt, which is what GET /api/notifications and the
         screen both test. Set explicitly so the field exists from the start and a reader
         is never distinguishing "not yet read" from "written by an older build". */
      readAt: null
    });
  } catch (e) {
    // Loud, but not fatal. See the note at the top of the file.
    console.error('[notify] could not write a ' + kind + ' notice for ' + userId + ': ' + e.message);
    return null;
  }
}

module.exports = { notify: notify, KINDS: KINDS };
