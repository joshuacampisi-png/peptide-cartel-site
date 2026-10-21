#!/usr/bin/env node
// Prove that the row level security proof can actually FAIL.
//
// WHY THIS EXISTS. api/lib/__rlstest.js printed "10 passed, 0 failed" the first time it was
// ever executed against a real Postgres. That is the result you want and it is also exactly
// the result a vacuous test gives you. Every assertion in verifyIsolation is of the form
// "count came back zero", and a query that errors, a table that is empty for an unrelated
// reason, or a fixture that never inserted anything would all produce zero too. A green
// light nobody has seen turn red is a light, not a test.
//
// So this builds a database that is deliberately wrong in one specific way, runs the SAME
// verifyIsolation against it, and fails if it comes back green.
//
// WHY A SEPARATE DATABASE RATHER THAN ALTERing THE REAL ONE. The obvious version of this
// is one ALTER TABLE ... NO FORCE, run the proof, ALTER it back. That is two DDL statements
// away from leaving a production table unprotected if the process dies in the middle, and
// the whole point of the proof is that nobody notices when that happens. Building a throwaway
// database from a modified copy of schema.sql cannot damage anything that matters, and it
// tests the assertions rather than the ALTER.
//
// WHY IT DOES NOT CREATE OR DROP THAT DATABASE ITSELF. An earlier version did both, and a
// file that runs DROP DATABASE is a file that can destroy the wrong one: the name it drops
// comes from a variable, the variable comes from a connection string, and the connection
// string comes from whoever ran it. Creating the fixture is one command an operator can read
// before running it. This script only ever writes to a database that was handed to it, and
// it refuses to touch one that already has data in it.
//
// Usage:
//   createdb nova_rls_mutation_fixture
//   DATABASE_URL=<OWNER url to that fixture> NOVA_APP_PASSWORD=<app password> \
//     node api/lib/__rlsmutation.js
//   dropdb nova_rls_mutation_fixture
'use strict';

const fs = require('fs');
const path = require('path');
const { verifyIsolation } = require('./isolation');
const provision = require('./provision');

const SCHEMA = path.join(__dirname, '..', 'schema.sql');

/* The only database name this will write to. Checked rather than assumed, because the
   fixture it builds is a database with a hole in it, and building that on top of anything
   real would be the worst possible outcome of a test about isolation. */
const MUTANT = 'nova_rls_mutation_fixture';

function sslFor(url) {
  return /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false };
}

function withUser(url, user, password) {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.toString();
}

/* Two independent refusals, because either one alone is defeatable. The name check stops
   this being pointed at `nova` by a copied command line. The emptiness check stops it being
   pointed at a database that happens to carry the right name but has real accounts in it. */
async function refuseUnlessDisposable(client, url) {
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (name !== MUTANT) {
    throw new Error('refusing to run against database "' + name + '".\n'
      + '  This builds a database with row level security deliberately missing from one\n'
      + '  table. It will only do that to a database named ' + MUTANT + '.\n'
      + '  Create one with:  createdb ' + MUTANT);
  }
  const t = await client.query(
    "SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
    + "WHERE n.nspname = 'public' AND c.relkind = 'r'"
  );
  if (t.rows[0].n !== 0) {
    throw new Error('refusing to run: ' + MUTANT + ' already contains ' + t.rows[0].n
      + ' tables.\n  It must be empty, so that what this builds is only ever the fixture.\n'
      + '  Reset it with:  dropdb ' + MUTANT + ' && createdb ' + MUTANT);
  }
}

/* The mutation itself. schema.sql protects every user-scoped table with the same loop, so
   the realistic way this breaks in production is not somebody editing that loop, it is a
   table added by a later migration that the loop never covered. Dropping `doses` out of the
   protected set reproduces that exactly: one table, present and working, everything else
   correct, and nothing about the running application looks any different.

   IT MUST BE THE RIGHT ARRAY. schema.sql contains two lists that both name 'doses': the one
   that CREATEs the tables and the one that applies the policies. Editing the first deletes
   the table, and then the proof fails on "every user-scoped table exists", which is a real
   failure but the wrong one. It would show that a missing table is noticed, not that an
   unprotected table is. So the block is located by its body, not by its shape: the array
   this touches is the last one opened before the first ENABLE ROW LEVEL SECURITY.

   Asserting the edit landed matters more than it looks. If schema.sql is reworded so this
   stops matching, the fixture silently becomes a CORRECT database, the proof correctly
   passes, and this file reports that the mutation test works when what it is really
   reporting is that it no longer mutates anything. */
function mutate(sql) {
  const anchor = sql.indexOf('ENABLE ROW LEVEL SECURITY');
  if (anchor === -1) {
    throw new Error('schema.sql no longer contains ENABLE ROW LEVEL SECURITY, so this file\n'
      + '  cannot find the block to mutate. Update mutate() before trusting __rlstest.js.');
  }
  const open = sql.lastIndexOf('ARRAY[', anchor);
  const close = sql.indexOf(']', open);
  if (open === -1 || close === -1 || close > anchor) {
    throw new Error('could not find the ARRAY[...] of protected tables ahead of the first\n'
      + '  ENABLE ROW LEVEL SECURITY in schema.sql. Update mutate().');
  }

  const list = sql.slice(open + 'ARRAY['.length, close);
  const stripped = list.replace(/'doses'\s*,\s*|,\s*'doses'/, '');
  if (stripped === list) {
    throw new Error("the protected-table list in schema.sql no longer contains 'doses', so\n"
      + '  the fixture this builds would be a CORRECT database and this test would pass\n'
      + '  without testing anything. Update mutate() to drop a table that IS in the list.');
  }

  return sql.slice(0, open + 'ARRAY['.length) + stripped + sql.slice(close);
}

async function connect(Client, url) {
  const c = new Client({ connectionString: url, ssl: sslFor(url), connectionTimeoutMillis: 15000 });
  await c.connect();
  return c;
}

async function main() {
  const ownerUrl = process.env.DATABASE_URL;
  const appPassword = process.env.NOVA_APP_PASSWORD;
  if (!ownerUrl) {
    console.error('\n  DATABASE_URL is not set. Pass the OWNER connection string.\n');
    process.exit(1);
  }
  if (!appPassword) {
    console.error('\n  NOVA_APP_PASSWORD is not set. The fixture needs the application role\n'
      + '  to connect, because a proof run as the owner proves nothing.\n');
    process.exit(1);
  }

  const { Client } = require('pg');

  let result;
  const owner = await connect(Client, ownerUrl);
  try {
    await refuseUnlessDisposable(owner, ownerUrl);
    console.log('\n  building the broken fixture in ' + MUTANT);
    console.log('  (doses left without row level security, everything else correct)\n');
    await owner.query(mutate(fs.readFileSync(SCHEMA, 'utf8')));
    await provision.provisionRole(owner, appPassword, function () {});
  } finally {
    await owner.end();
  }

  const app = await connect(Client, withUser(ownerUrl, provision.ROLE, appPassword));
  try {
    const who = await app.query('SELECT current_user AS who');
    console.log('  connected as ' + who.rows[0].who + '\n');
    result = await verifyIsolation(app, function (what, ok, detail) {
      console.log((ok ? 'ok    ' : 'FAIL  ') + what + (!ok && detail ? ': ' + detail : ''));
    });
  } finally {
    await app.end();
  }

  console.log('\n  ' + result.passed + ' passed, ' + result.failures.length + ' failed');

  if (result.failures.length === 0) {
    console.log('\n  THE PROOF DID NOT NOTICE. verifyIsolation passed a database with row level\n'
      + '  security missing from doses, which means its green result on the real database\n'
      + '  says nothing. Do not trust __rlstest.js until this is fixed.\n');
    process.exit(1);
  }

  console.log('\n  the proof caught it. Failures reported:');
  result.failures.forEach(function (f) { console.log('    - ' + f); });
  console.log('\n  __rlstest.js can fail, so its passing result on the real database means'
    + '\n  something.\n');
  console.log('  Now throw the fixture away:  dropdb ' + MUTANT + '\n');
}

main().catch(function (e) {
  console.error('\n  ' + (e && e.message ? e.message : e) + '\n');
  process.exit(1);
});
