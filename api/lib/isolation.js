// The row level security proof, as a callable check rather than only a script.
//
// WHY THIS MOVED HERE. These assertions used to live inside api/lib/__rlstest.js and could
// only be run from a laptop, against a database reachable from that laptop. That made the
// single most important guarantee in this project conditional on a Railway dashboard toggle
// being switched on, and on somebody remembering to run the command afterwards. The proof
// now also runs inside the deployed process at boot, against the real production database,
// as the real production role, on every single deploy. See api/bootstrap.js.
//
// One implementation, two callers. Two copies of an assertion set drift, and the copy that
// drifts is always the one that is not being read.
//
// SAFE TO RUN AGAINST PRODUCTION. Everything happens inside one transaction that is ROLLED
// BACK unconditionally, including on success. The fixture accounts never exist as far as
// any other connection is concerned, and nothing is left behind to clean up. That is
// deliberate: a proof you are afraid to run against production only tells you about
// staging, and this one has to tell you about production.
'use strict';

const TABLES = [
  'profiles', 'health_answers', 'cycles', 'vials', 'doses', 'checkins', 'measurements',
  'saved_research', 'ai_threads', 'ai_messages', 'achievements', 'reminders', 'notifications'
];

/* Runs the full proof on an already connected pg Client.
   `report` is called as report(name, ok, detail) for each assertion so the caller decides
   how to present it: the CLI prints ok/FAIL lines, the boot path logs only failures.
   Returns { passed, failures } and never throws for a failed assertion, only for a
   connection level problem. */
async function verifyIsolation(client, report) {
  const note = typeof report === 'function' ? report : function () {};
  let passed = 0;
  const failures = [];

  function check(what, ok, detail) {
    if (ok) { passed += 1; note(what, true, null); return; }
    failures.push(what + (detail ? ': ' + detail : ''));
    note(what, false, detail || null);
  }

  try {
    /* Layer 0. Neither of these is row level security, but either one turns every
       assertion below into theatre: a superuser ignores policies outright, and BYPASSRLS
       does the same on an ordinary role. Checked first so a failure here is not mistaken
       for the policies working. */
    const me = await client.query(
      'SELECT current_user AS who, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user'
    );
    const r = me.rows[0];
    check('the application role is not a superuser', r.rolsuper === false, 'rolsuper=' + r.rolsuper);
    check('and cannot bypass row level security', r.rolbypassrls === false, 'rolbypassrls=' + r.rolbypassrls);

    /* Every doc table carries a policy AND has it FORCEd. ENABLE alone still exempts the
       table owner, and on a small deployment the owner and the app role are the same
       account often enough that the distinction decides the outcome. */
    const cat = await client.query(
      "SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, "
      + "(SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies "
      + "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
      + "WHERE n.nspname = 'public' AND c.relname = ANY($1)", [TABLES]
    );
    const byName = {};
    cat.rows.forEach(function (row) { byName[row.relname] = row; });
    const missing = TABLES.filter(function (t) { return !byName[t]; });
    check('every user-scoped table exists', missing.length === 0, missing.join(', '));
    const unforced = TABLES.filter(function (t) {
      const row = byName[t];
      return row && (!row.relrowsecurity || !row.relforcerowsecurity || Number(row.policies) === 0);
    });
    check('every one of them has row level security enabled, FORCEd, and a policy',
      unforced.length === 0, unforced.join(', '));

    await client.query('BEGIN');

    /* Two real accounts, created through the same table the app writes to, because a
       fixture that skipped the foreign key would not exercise the policy the same way.
       The scrypt-shaped hash is a literal, not a real credential: these rows are rolled
       back and never become sign-in-able accounts.

       The .invalid domain is reserved by RFC 2606 precisely so it can never be a real
       address, which matters more now that this runs on production: if a rollback were
       ever to fail, the residue is two accounts nobody can receive mail for. */
    const mk = 'INSERT INTO users (email, email_lower, password_hash, display_name) '
      + "VALUES ($1, lower($1), 'scrypt$rolled$back$never$a$credential', $2) RETURNING id";
    const a = (await client.query(mk, ['rls-a@rollback.invalid', 'A'])).rows[0].id;
    const b = (await client.query(mk, ['rls-b@rollback.invalid', 'B'])).rows[0].id;

    async function beUser(id) {
      await client.query('SELECT set_config($1, $2, true)', ['app.user_id', String(id)]);
    }
    async function beNobody() {
      await client.query('SELECT set_config($1, $2, true)', ['app.user_id', '']);
    }

    // A writes one row into every table, as A.
    await beUser(a);
    for (const t of TABLES) {
      await client.query('INSERT INTO ' + t + ' (user_id, data) VALUES ($1, $2)',
        [a, JSON.stringify({ secret: 'belongs-to-a', table: t })]);
    }
    const ownRead = await client.query('SELECT count(*)::int AS n FROM doses');
    check('an account can read its own rows', ownRead.rows[0].n === 1, 'saw ' + ownRead.rows[0].n);

    /* The assertion the whole layer exists for, run against all thirteen rather than a
       representative one. A table protected by hand rather than by the loop in schema.sql
       is exactly the kind of thing that gets missed, and it would be missed by a spot
       check too. */
    await beUser(b);
    const leaked = [];
    for (const t of TABLES) {
      const res = await client.query('SELECT count(*)::int AS n FROM ' + t);
      if (res.rows[0].n !== 0) leaked.push(t + '=' + res.rows[0].n);
    }
    check('another account reads none of them', leaked.length === 0, leaked.join(', '));

    // Reading is the headline, but a policy that only filtered SELECT would still let B
    // destroy or rewrite A's history without ever seeing it.
    const upd = await client.query(
      "UPDATE doses SET data = data || '{\"tampered\":true}'::jsonb WHERE user_id = $1", [a]);
    check('and cannot update them', upd.rowCount === 0, 'updated ' + upd.rowCount);
    const del = await client.query('DELETE FROM doses WHERE user_id = $1', [a]);
    check('and cannot delete them', del.rowCount === 0, 'deleted ' + del.rowCount);

    /* WITH CHECK, the half people forget. Without it B could write rows labelled as A's,
       which is not a read breach but is worse in one specific way: it puts entries into
       someone else's dose history, and a tracker whose history can be forged by another
       account is telling the user something false about their own body. */
    let denied = false;
    try {
      await client.query('SAVEPOINT wc');
      await client.query('INSERT INTO doses (user_id, data) VALUES ($1, $2)',
        [a, JSON.stringify({ forged: true })]);
      await client.query('ROLLBACK TO SAVEPOINT wc');
    } catch (e) {
      denied = true;
      await client.query('ROLLBACK TO SAVEPOINT wc');
    }
    check('and cannot write a row labelled as theirs', denied, 'the insert was accepted');

    /* The failure mode this is really guarding: a code path that opens a connection and
       forgets to set app.user_id. The policy compares against NULL, which matches nothing,
       so the query returns empty rather than returning everything. Empty is the safe
       direction and it is worth pinning, because the obvious alternative implementation
       fails open. */
    await beNobody();
    const anon = [];
    for (const t of TABLES) {
      const res = await client.query('SELECT count(*)::int AS n FROM ' + t);
      if (res.rows[0].n !== 0) anon.push(t + '=' + res.rows[0].n);
    }
    check('a connection that never says who it is reads nothing at all',
      anon.length === 0, anon.join(', '));

    /* boot_secrets holds self-provisioned app password and session secret. It is protected
       by a privilege denial (REVOKE ALL in provisionRole), not by an RLS policy, because
       an RLS policy only filters rows and is bypassed by roles with BYPASSRLS. A missing
       REVOKE would not be caught by the 13 doc-table assertions above, so it has its own
       check here.

       The SAVEPOINT pattern is identical to the WITH CHECK test above: the query is
       expected to throw, and if it does not, the connection is rolled back to the savepoint
       so the outer ROLLBACK below still works cleanly. */
    let secretsDenied = false;
    try {
      await client.query('SAVEPOINT bs');
      await client.query('SELECT 1 FROM boot_secrets LIMIT 1');
      await client.query('ROLLBACK TO SAVEPOINT bs');
    } catch (e) {
      secretsDenied = true;
      try { await client.query('ROLLBACK TO SAVEPOINT bs'); } catch (e2) { /* already rolled back */ }
    }
    check('nova_app cannot read the owner-only boot_secrets table', secretsDenied,
      'SELECT was accepted; the REVOKE in provisionRole may be missing');

    await client.query('ROLLBACK');
  } finally {
    // Unconditional, and second. If the body threw between BEGIN and ROLLBACK the
    // transaction is still open on this connection, and this is what closes it.
    try { await client.query('ROLLBACK'); } catch (e) { /* already rolled back */ }
  }

  return { passed: passed, failures: failures };
}

module.exports = { verifyIsolation: verifyIsolation, TABLES: TABLES };
