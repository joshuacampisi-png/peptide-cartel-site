#!/usr/bin/env node
// Prove row level security against the real database, as the role the app actually runs as.
//
// The assertions themselves live in api/lib/isolation.js, because they now have two callers.
// This is the manual one: connect with a given connection string and print the result.
// The other is api/startup.js, which runs the identical proof inside the deployed process at
// every boot, against the real production database, before it will serve a single request.
//
// WHY THE PROOF EXISTS AT ALL. Everything else in this project tests the application. The
// isolation story has three layers and only two are testable that way: the repository API
// always takes a user id, and every doc table has a FORCEd policy keyed off app.user_id. The
// second layer is enforced by Postgres, not by Node, so no amount of self-test proves it is
// on. It can be silently off for reasons that leave the app looking perfectly healthy:
// DATABASE_URL pointing at the database owner, a role granted BYPASSRLS, a table added by a
// later migration that nobody remembered to protect. In every one of those cases the app
// works, the screens look right, and User B can read User A's dose log.
//
// SAFE TO RUN AGAINST PRODUCTION. One transaction, rolled back unconditionally.
//
// Usage:
//   DATABASE_URL=<the application url> node api/lib/__rlstest.js
'use strict';

const { verifyIsolation } = require('./isolation');

function sslFor(url) {
  return /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false };
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('\n  DATABASE_URL is not set. Pass the APPLICATION connection string, the\n'
      + '  same one the deployed service uses. Running this as the owner proves nothing.\n');
    process.exit(1);
  }

  const { Client } = require('pg');
  const client = new Client({ connectionString: url, ssl: sslFor(url), connectionTimeoutMillis: 15000 });
  await client.connect();

  let result;
  try {
    const who = await client.query('SELECT current_user AS who');
    console.log('\n  connected as ' + who.rows[0].who + '\n');

    result = await verifyIsolation(client, function (what, ok, detail) {
      console.log((ok ? 'ok    ' : 'FAIL  ') + what + (!ok && detail ? ': ' + detail : ''));
    });
    console.log('\n  transaction rolled back, database untouched');
  } finally {
    await client.end();
  }

  console.log('\n  ' + result.passed + ' passed, ' + result.failures.length + ' failed');
  if (result.failures.length) {
    console.log('\n  Row level security is NOT protecting this database. Do not launch on it.\n');
    process.exit(1);
  }
  console.log('  Isolation is enforced by Postgres, not only by the application.\n');
}

main().catch(function (e) {
  console.error('\n  ' + (e && e.message ? e.message : e) + '\n');
  process.exit(1);
});
