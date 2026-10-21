// Schema application and least-privilege role creation, as callable steps.
//
// WHY THIS MOVED HERE. These steps used to exist only inside api/migrate.js, which is a
// command line tool. That meant applying the schema required a database reachable from
// whoever was deploying, which on Railway means turning on a public TCP proxy and exposing
// the database to the internet purely so that a laptop could run one idempotent script.
//
// The app container can already reach the database on the private network. So the same
// steps now also run from api/bootstrap.js at boot, and migrate.js stays as the manual
// path for anyone who wants to run it by hand. One implementation, two callers.
//
// Everything here is idempotent. It is the path a first deploy takes and the path every
// subsequent deploy takes, which is the only way to be confident it works: a step that
// only runs once is a step that is only ever tested once.
'use strict';

const fs = require('fs');
const path = require('path');

const SCHEMA = path.join(__dirname, '..', 'schema.sql');
const ROLE = 'nova_app';

/* Any bigint would do. It is written as a literal rather than hashed from a string at
   runtime so that every process, on every version of this code, competes for exactly the
   same lock. A key computed from something that might change is not a lock. */
const LOCK_KEY = '8410723905117001';

// Single-quoted SQL literal, for identifiers embedded in a DO block body.
function quoteLit(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }

const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

/* Railway runs more than one container during a rolling deploy, so two processes can reach
   this at the same moment on the same database. Concurrent identical DDL does not merge
   politely: CREATE TABLE IF NOT EXISTS racing itself surfaces as "tuple concurrently
   updated" or a deadlock, and the loser of that race is a container that crash loops while
   the site is mid-deploy.

   A session level advisory lock serialises them. The second container waits, then finds
   every step already done and completes in milliseconds, which is exactly the behaviour
   idempotency is for. Session level rather than transaction level on purpose: the schema
   step commits partway through, and a transaction scoped lock would be dropped at that
   COMMIT and leave role provisioning unguarded.

   It waits rather than gives up, because the other holder is doing the work this process
   needs done. The bound exists so a lock left behind by a hard-killed container cannot
   hang a boot forever; Postgres releases advisory locks when the session ends, so that
   window is only as long as the dead connection takes to be reaped. */
async function acquireLock(client, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 60000);
  for (;;) {
    const got = await client.query('SELECT pg_try_advisory_lock($1::bigint) AS ok', [LOCK_KEY]);
    if (got.rows[0].ok === true) return;
    if (Date.now() >= deadline) {
      throw new Error('another process has held the provisioning lock for longer than '
        + Math.round((timeoutMs || 60000) / 1000) + ' seconds');
    }
    await sleep(500);
  }
}

async function releaseLock(client) {
  try { await client.query('SELECT pg_advisory_unlock($1::bigint)', [LOCK_KEY]); } catch (e) { /* the session is ending anyway */ }
}

/* One transaction for the whole file. schema.sql contains DO $$ ... $$ blocks whose BEGIN
   keywords are PL/pgSQL, not transaction control, so nothing in it conflicts with wrapping
   it. Wrapping matters: a schema half-applied because statement 40 of 193 failed is worse
   than one not applied at all, because the app will start against it and fail
   unpredictably later. */
async function applySchema(client, log) {
  const say = log || function () {};
  const sql = fs.readFileSync(SCHEMA, 'utf8');
  say('applying schema.sql (' + sql.split('\n').length + ' lines)');
  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query('COMMIT');
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (e2) { /* connection may be gone */ }
    throw new Error('schema failed and was rolled back, the database is unchanged: ' + e.message);
  }
  say('schema applied');
}

async function provisionRole(client, password, log) {
  const say = log || function () {};
  if (!password || String(password).length < 16) {
    throw new Error('NOVA_APP_PASSWORD must be set to at least 16 characters');
  }

  /* WHY THIS IS NEITHER A BOUND PARAMETER NOR A DO BLOCK.

     It used to be both, and it could not have worked. The placeholder sat inside a
     dollar-quoted DO $$ ... $$ body, and to the SQL parser that body is a single string
     literal, so the statement declares zero parameters. Supplying a value for it puts pg
     into the extended protocol and Postgres rejects the Bind outright: "bind message
     supplies 1 parameters, but prepared statement requires 0". A DO block cannot take
     parameters by any route, so no version of that shape would have run.

     It therefore threw on every deploy. startup.js recorded it as schema_failed and every
     tracker endpoint answered 503 for the life of the container while the marketing site
     carried on serving, which is the hardest failure of the lot to spot from outside: the
     domain answers 200 for everything and the tracker is simply dead. It survived this long
     because it can only fail against a real Postgres, and there is none on the machine this
     was written on.

     CREATE ROLE cannot take a bound parameter either. Postgres does not parameterise DDL at
     all, so the password has to reach the server as a literal, and quoteLit doubling the
     quotes is what makes that safe rather than an injection point.

     The cost is the one the old comment named and did not actually avoid, because the DDL
     it built with format(%L) was going to be a literal too: the credential ends up in
     statement text, which Postgres logs if log_statement is on. So logging is suppressed
     around exactly these statements, best effort, in a way that cannot fail the boot when
     the connection is not entitled to change it. */
  say('provisioning role ' + ROLE);

  let quieted = false;
  try {
    await client.query("SET log_statement = 'none'");
    quieted = true;
  } catch (e) {
    say('could not suppress statement logging around the password, continuing without it');
  }

  try {
    const existing = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [ROLE]);
    if (existing.rows.length) {
      await client.query('ALTER ROLE ' + ROLE + ' WITH LOGIN PASSWORD ' + quoteLit(password));
    } else {
      try {
        await client.query('CREATE ROLE ' + ROLE + ' LOGIN PASSWORD ' + quoteLit(password));
      } catch (e) {
        /* 42710 duplicate_object. The advisory lock should make this unreachable, but this
           is a check followed by an act, and closing that is cheaper than reasoning about
           every caller that might one day not hold the lock. */
        if (e && e.code === '42710') {
          await client.query('ALTER ROLE ' + ROLE + ' WITH LOGIN PASSWORD ' + quoteLit(password));
        } else {
          throw e;
        }
      }
    }
  } finally {
    if (quieted) {
      try { await client.query('RESET log_statement'); } catch (e) { /* the session is ending anyway */ }
    }
  }

  /* The whole point of this role. RLS is FORCEd on every table, but a superuser bypasses
     it regardless and BYPASSRLS does the same on a plain role, so both are stripped
     explicitly rather than assumed off. This is the single setting that decides whether
     layer 2 of the isolation story is real or decorative. */
  await client.query('ALTER ROLE ' + ROLE + ' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE');

  await client.query('GRANT USAGE ON SCHEMA public TO ' + ROLE);
  await client.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ' + ROLE);
  await client.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ' + ROLE);

  /* boot_secrets is owner-only. The blanket ON ALL TABLES grant above will have included
     it (schema.sql creates it before provisionRole runs), so it is explicitly revoked
     here. A privilege denial stops nova_app before the executor reaches any policy, which
     is stronger than an RLS policy that a BYPASSRLS role would ignore.

     Checked: the isolation proof in isolation.js asserts nova_app cannot SELECT from
     boot_secrets so a missing revoke would not go undetected. */
  await client.query('REVOKE ALL ON boot_secrets FROM ' + ROLE);

  /* Tables created by a LATER migration would otherwise arrive with no grant, and the
     failure surfaces as a permission error on one endpoint long after the deploy that
     caused it. Default privileges are attached to the role doing the creating, so this
     only covers tables created by the current user, which is the same owner that runs
     this step. */
  await client.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public '
    + 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ' + ROLE);
  await client.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public '
    + 'GRANT USAGE, SELECT ON SEQUENCES TO ' + ROLE);

  say('role provisioned and granted');
}

/* What the database says about the role, rather than what the step above believes it did.
   `safe` is the gate the boot path refuses to start without. */
async function roleStatus(client) {
  const res = await client.query(
    'SELECT rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = $1', [ROLE]
  );
  if (!res.rows.length) return { exists: false, safe: false };
  const r = res.rows[0];
  return {
    exists: true,
    superuser: r.rolsuper,
    bypassrls: r.rolbypassrls,
    login: r.rolcanlogin,
    safe: r.rolsuper === false && r.rolbypassrls === false && r.rolcanlogin === true
  };
}

/* Table by table, read back from the catalogue rather than assumed from the file that was
   just applied. Used by both the boot log and migrate.js --check. */
async function tableStatus(client) {
  const res = await client.query(
    "SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c "
    + "JOIN pg_namespace n ON n.oid = c.relnamespace "
    + "WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname"
  );
  const unprotected = res.rows.filter(function (t) {
    return !t.relrowsecurity || !t.relforcerowsecurity;
  }).map(function (t) { return t.relname; });
  return { total: res.rows.length, unprotected: unprotected };
}

module.exports = {
  ROLE: ROLE,
  SCHEMA: SCHEMA,
  acquireLock: acquireLock,
  releaseLock: releaseLock,
  applySchema: applySchema,
  provisionRole: provisionRole,
  roleStatus: roleStatus,
  tableStatus: tableStatus
};
