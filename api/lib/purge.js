// Carrying out scheduled account deletions.
//
// Settings, the API response and the privacy policy all tell the user the same thing:
// everything is kept for thirty days and then removed permanently. Before this module
// existed, purge_after was written down and shown on the admin screen and nothing ever
// read it to act on. The grace window was real, the deletion at the end of it was not, so
// the health log of someone who had asked to be deleted stayed in the database forever.
// A privacy policy that says "removed permanently" has to be executed by something.
//
// This runs in-process on a timer rather than as a separate cron service, because the app
// deploys as a single Railway process and adding a scheduler the deploy does not have
// would be the same failure again: a promise with nothing behind it. If this is ever
// scaled past one replica the sweep will run once per replica; it is written to be safe
// to run concurrently (each purge is keyed on a user row that is then marked done), but
// the honest fix at that point is a single scheduled worker.
'use strict';

const db = require('../db');
const auth = require('../auth');
// Acyclic: startup requires db, lib/provision and lib/isolation, and none of them reach back
// here. api/index.js requires both, so this adds no new edge to the module graph.
const startup = require('../startup');

const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000; // four times a day is ample for a 30 day window

/* The pause between storage becoming ready and the first sweep. It is an environment
   variable for the same reason the connect budget is: at its real value, a test that wants
   to prove the first sweep did not happen would have to sit there for half a minute, and a
   guarantee nobody can afford to test is a guarantee that quietly stops holding. */
function firstSweepDelay() {
  const v = Number(process.env.NOVA_PURGE_FIRST_SWEEP_MS);
  return Number.isFinite(v) && v > 0 ? v : 30000;
}
const isPg = function () { return db.driver === 'postgres'; };

// Accounts whose grace window has run out. Anonymised rows from the immediate-delete path
// are skipped: their data is already gone and their purge_after is in the past forever.
async function dueForPurge(nowISO) {
  if (isPg()) {
    return await db.query(
      "SELECT id, email_lower FROM users WHERE deleted_at IS NOT NULL AND purge_after IS NOT NULL " +
      "AND purge_after <= $1 AND email_lower NOT LIKE 'deleted+%@invalid' LIMIT 200", [nowISO]);
  }
  return db.raw.rowsOf('users').filter(function (u) {
    return u.deleted_at && u.purge_after && u.purge_after <= nowISO &&
      String(u.email_lower || '').indexOf('deleted+') !== 0;
  }).slice(0, 200);
}

// Destroys every document a user owns. Shared with the immediate-delete route so the two
// paths cannot drift into deleting different sets of tables.
async function purgeUserData(userId) {
  let removed = 0;
  for (const table of db.DOC_TABLES) {
    // Re-listed each pass because the list is capped; a heavy account needs more than one.
    for (;;) {
      const rows = await db.docs.list(table, userId, { limit: 2000 });
      if (!rows.length) break;
      for (const r of rows) { await db.docs.remove(table, userId, r.id); removed++; }
      if (rows.length < 2000) break;
    }
  }
  return removed;
}

/* The address on the account, read before anything overwrites it.
   auth.findUserById is deliberately not used here: it filters on deleted_at IS NULL, and
   by the time either delete path reaches this module deleted_at is always set, so it
   returns null for every account this file exists to handle. */
async function emailOf(userId) {
  if (isPg()) {
    const rows = await db.query('SELECT email_lower FROM users WHERE id = $1 LIMIT 1', [userId]);
    return rows[0] ? rows[0].email_lower : null;
  }
  const u = db.raw.rowsOf('users').find(function (r) { return r.id === userId; });
  return u ? u.email_lower : null;
}

/* Sign-in attempts are keyed on the email address, not on a user id, because the lockout
   has to work for an address that has no account. That is why they survived a purge: this
   module walks db.DOC_TABLES, and login_attempts is not a document table, so nothing ever
   looked at it. Measured before this existed, after purging one account:

     login_attempts.json still held { email_lower: 'demo+1787647461066@novapeptides.test' }

   An email address, a hashed source address and a timestamp, for someone who had asked to
   be removed permanently and been told in writing that they were. The rows are of no
   further use either: the account they lock is gone, and if that address ever signs up
   again it should start with a clean count rather than inheriting failures from a previous
   owner of the same mailbox.

   The schema carries a commented-out 30 day cleanup for this table (api/schema.sql:191)
   which nothing runs. That would be a retention policy. This is a deletion request, and
   the two are not the same promise. */
async function forgetLoginAttempts(emailLower) {
  /* Saves a pointless round-trip, and that is all it does. Deleting this line changes no
     behaviour on either driver, since both compare against null and match no row; the
     mutation that removes it was measured going unnoticed by the suite. It stays so that a
     later refactor towards a LIKE or an IN has to think about the empty case deliberately. */
  if (!emailLower) return 0;
  if (isPg()) {
    const rows = await db.query('DELETE FROM login_attempts WHERE email_lower = $1 RETURNING id', [emailLower]);
    return rows.length;
  }
  const rows = db.raw.rowsOf('login_attempts');
  let n = 0;
  // Backwards, so removing one row cannot make the loop step over the next.
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].email_lower === emailLower) { rows.splice(i, 1); n++; }
  }
  if (n) await db.raw.persist('login_attempts');
  return n;
}

// The user row is anonymised rather than dropped, so "this account was deleted, on this
// date, at its own request" survives an audit. What is left holds no health data and no
// contact detail: no email, no name, and a password hash that cannot match anything.
async function anonymiseUser(userId) {
  await auth.updateUser(userId, {
    email: 'deleted+' + userId + '@invalid',
    email_lower: 'deleted+' + userId + '@invalid',
    display_name: null,
    password_hash: 'scrypt$0$0$0$deleted$deleted',
    purge_after: new Date().toISOString()
  });
}

async function purgeUser(userId) {
  /* Read first. anonymiseUser overwrites email_lower, and after that there is nothing left
     to match the sign-in attempts against. */
  const emailLower = await emailOf(userId);
  const removed = await purgeUserData(userId);
  await auth.revokeAllSessions(userId, null);
  const attempts = await forgetLoginAttempts(emailLower);
  /* Last, and that ordering is load-bearing rather than tidy. Anonymising sets email_lower
     to deleted+<id>@invalid and purge_after to now, which is exactly what dueForPurge
     filters out. So an account anonymised before its rows are gone is never selected again,
     and whatever remains is stranded. Anything that can throw runs above this line, where
     the sweep's catch leaves the account still due and it is simply retried. */
  await anonymiseUser(userId);
  await auth.audit(null, 'account.purged', 'user', userId,
    { records: removed, loginAttempts: attempts }, null);
  return removed;
}

async function sweep() {
  const due = await dueForPurge(new Date().toISOString());
  if (!due.length) return { purged: 0, records: 0 };
  let records = 0;
  for (const u of due) {
    try {
      records += await purgeUser(u.id);
    } catch (e) {
      // One bad row must not stop the rest. It stays due and is retried next sweep.
      console.error('[purge] failed for user ' + u.id + ': ' + e.message);
    }
  }
  console.log('[purge] removed ' + due.length + ' account(s) past their grace window, ' +
    records + ' record(s) destroyed');
  return { purged: due.length, records: records };
}

let timer = null;
let scheduled = false;

function runSweep() {
  sweep().catch(function (e) { console.error('[purge] sweep failed: ' + e.message); });
}

/* Waits for api/startup.js to finish rather than for a fixed delay off process start, and
   that is a correctness requirement rather than tidiness.

   This used to sweep thirty seconds after boot. Provisioning is allowed ninety, because a
   cold Railway deploy routinely has the app container running before Postgres will accept
   its first connection. So on exactly the deploy the retry budget exists to survive, the
   sweep landed in the middle of provisioning. It reads db.driver to choose which query to
   run, and db.driver is a lazy getter: reading it before startup has chosen a driver CREATES
   the development file driver. startup then offers its postgres configuration to db.init,
   which correctly refuses to overwrite a driver that already exists and throws, and the boot
   settles as connect_failed against a database that was reachable and healthy throughout.

   The second reason matters more than the first. A sweep destroys health records and
   anonymises accounts. Running it before the isolation proof has passed means deleting rows
   over a connection whose row level security was never verified, inside a process that may
   be about to refuse to serve precisely because that verification failed. Deletion is the
   last thing that should run ahead of the check. */
function start() {
  if (scheduled) return;
  scheduled = true;
  startup.run().then(function (boot) {
    if (boot.phase !== 'ready') {
      console.log('[purge] storage is not ready (' + (boot.reason || boot.phase)
        + '), so no deletion sweeps are scheduled');
      return;
    }
    if (timer) return;
    // Shortly after readiness rather than immediately, so it never competes with the first
    // requests, and never on the request path.
    setTimeout(runSweep, firstSweepDelay()).unref();
    timer = setInterval(runSweep, SWEEP_INTERVAL_MS);
    timer.unref(); // never hold the process open on this alone
  }).catch(function (e) {
    // startup.run() resolves rather than rejects by design. Caught anyway: a future change
    // that broke that must not take deletion down silently.
    console.error('[purge] could not read startup state, no sweeps scheduled: ' + e.message);
  });
}

module.exports = {
  start, sweep, purgeUser, purgeUserData, forgetLoginAttempts, SWEEP_INTERVAL_MS
};
