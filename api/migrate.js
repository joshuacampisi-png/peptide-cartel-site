#!/usr/bin/env node
// Apply api/schema.sql by hand, and optionally provision the least-privileged role.
//
// THIS IS NO LONGER THE ONLY PATH, AND NO LONGER THE NORMAL ONE. api/startup.js runs the
// same steps inside the deployed process at boot, using the private network connection the
// app already has. That removed the requirement to expose Postgres to the public internet
// through a TCP proxy purely so a laptop could run one idempotent script.
//
// This remains for the times you want to do it deliberately and watch it happen: applying a
// schema change ahead of a deploy, rotating the application password, or answering "what
// does the database actually look like right now" with --check.
//
// The steps themselves live in api/lib/provision.js so that this and the boot path cannot
// drift apart. Two copies of a migration are two migrations.
//
// It is idempotent in every mode.
//
// Usage:
//   DATABASE_URL=<owner url> node api/migrate.js
//   DATABASE_URL=<owner url> NOVA_APP_PASSWORD=<secret> node api/migrate.js --role
//   DATABASE_URL=<any url>   node api/migrate.js --check
//
// The URL passed here is the OWNER connection, because creating tables and roles needs
// privileges the application must never hold.
'use strict';

const path = require('path');
const provision = require('./lib/provision');

function fail(msg) {
  console.error('\n  ' + msg + '\n');
  process.exit(1);
}

/* Railway terminates TLS with its own certificate chain, so the same rule the application
   applies in api/db.js is applied here. Kept deliberately identical: a migrator that could
   connect where the app could not, or vice versa, turns a connection problem into a
   confusing one. */
function sslFor(url) {
  return /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false };
}

function say(msg) { console.log('  ' + msg); }

async function main() {
  const args = process.argv.slice(2);
  const wantRole = args.indexOf('--role') !== -1;
  const checkOnly = args.indexOf('--check') !== -1;

  const url = process.env.DATABASE_URL;
  if (!url) {
    fail('DATABASE_URL is not set. Pass the OWNER connection string, not the application one.\n'
      + '  On Railway: railway variables --service Postgres');
  }

  let Client;
  try {
    Client = require('pg').Client;
  } catch (e) {
    fail('The "pg" package is not installed. Run `npm install` first.');
  }

  const client = new Client({ connectionString: url, ssl: sslFor(url), connectionTimeoutMillis: 15000 });
  await client.connect();

  try {
    const who = await client.query('SELECT current_user, current_database(), version()');
    console.log('\n  connected as ' + who.rows[0].current_user
      + ' to ' + who.rows[0].current_database);
    console.log('  ' + String(who.rows[0].version).split(',')[0]);

    if (checkOnly) {
      await report(client);
      return;
    }

    /* The same advisory lock the boot path takes, for the same reason and on the same key.
       Running this by hand during a deploy is exactly when two processes would otherwise
       apply DDL to one database at the same moment. */
    await provision.acquireLock(client, 60000);
    try {
      console.log('\n  applying ' + path.relative(process.cwd(), provision.SCHEMA));
      await provision.applySchema(client, say);
      if (wantRole) {
        const pw = process.env.NOVA_APP_PASSWORD;
        if (!pw || pw.length < 16) {
          fail('--role needs NOVA_APP_PASSWORD set to at least 16 characters.\n'
            + '  Generate one with: node -e "console.log(require(\'crypto\').randomBytes(24).toString(\'hex\'))"');
        }
        console.log('');
        await provision.provisionRole(client, pw, say);
      }
    } finally {
      await provision.releaseLock(client);
    }

    await report(client);
  } finally {
    await client.end();
  }
}

/* What the database actually looks like now, rather than what the script believes it did.
   Every number here is read back from the catalogue. */
async function report(client) {
  const tables = await provision.tableStatus(client);
  console.log('\n  tables: ' + tables.total);
  console.log('  row level security enabled and FORCEd on: '
    + (tables.total - tables.unprotected.length) + ' of ' + tables.total);
  if (tables.unprotected.length) {
    // Named rather than counted. Some tables legitimately hold no per-user rows, and the
    // only way to tell that from an oversight is to see which ones they are.
    console.log('  without both: ' + tables.unprotected.join(', '));
  }

  const role = await provision.roleStatus(client);
  if (!role.exists) {
    console.log('\n  role ' + provision.ROLE + ': does not exist yet. Run with --role.');
  } else {
    console.log('\n  role ' + provision.ROLE + ': superuser=' + role.superuser
      + ' bypassrls=' + role.bypassrls + ' login=' + role.login
      + (role.safe ? '  OK' : '  NOT SAFE TO USE'));
    if (!role.safe && (role.superuser || role.bypassrls)) {
      console.log('  This role would bypass row level security. Do not point DATABASE_URL at it.');
    }
  }
  console.log('');
}

main().catch(function (e) {
  console.error('\n  ' + (e && e.message ? e.message : e) + '\n');
  process.exit(1);
});
