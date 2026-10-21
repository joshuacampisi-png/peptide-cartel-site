// What has to be true before this process is allowed to serve the tracker.
//
// THE PROBLEM THIS SOLVES. With DATABASE_URL unset, this app does not crash. It falls back
// to a JSON-on-disk development driver with no row level security and no encryption at
// rest, prints a warning into a log nobody reads, and then works perfectly. On Railway the
// container filesystem is ephemeral, so every account, pen, dose and check-in disappears at
// the next restart, and Railway restarts on its own schedule. Nobody gets an error. They
// sign in one morning and their history is gone.
//
// That failure is silent, it destroys real data, and no attacker is involved. So the fix is
// not another warning. This module decides, at boot, whether the storage this process ended
// up on is fit to hold member health data, and if it is not, /api refuses to serve at all.
// A tracker that is down is recoverable. A tracker that quietly forgets is not.
//
// IT ALSO REMOVES A HUMAN STEP. Applying the schema used to require a database reachable
// from the machine doing the deploy, which on Railway means exposing Postgres to the public
// internet through a TCP proxy so that a laptop could run one idempotent script. The app
// container can already reach the database on the private network. So when handed an owner
// connection it applies the schema itself, creates the least-privileged role it will then
// run as, drops the owner connection, and proves isolation against the real database as the
// real role before serving a single request. Every deploy, not just the first.
//
// ENVIRONMENT
//   NOVA_DB_OWNER_URL   Owner connection. When set, this process provisions and then drops
//                       to nova_app. On Railway set it to ${{Postgres.DATABASE_URL}} so the
//                       secret is resolved at deploy time and never handled by a person.
//   DATABASE_URL        Treated identically to NOVA_DB_OWNER_URL. Railway adds this variable
//                       with a single click from the Postgres service card, so it is the
//                       only variable most deployments need to set. NOVA_DB_OWNER_URL takes
//                       precedence when both are present.
//   NOVA_APP_PASSWORD   The password for the nova_app role. Optional: when absent the boot
//                       generates a strong random password, persists it in the owner-only
//                       boot_secrets table, and reads it back on every subsequent boot.
//                       When present it is used directly, as today. Must be >= 16 chars if set.
//   SESSION_SECRET      The HMAC key for IP address hashing in audit records. Optional for
//                       the same reason as NOVA_APP_PASSWORD: when absent the boot reads or
//                       generates a stable value from boot_secrets. When present it wins,
//                       identical to today.
//   NOVA_ALLOW_UNVERIFIED_DB=1
//                       Serve even though isolation could not be proved. Development only.
//                       Named to be hard to set by accident and impossible to set by
//                       mistake, because it turns off the check that protects health data.
'use strict';

const db = require('./db');
const provision = require('./lib/provision');
const secrets = require('./lib/secrets');
const { verifyIsolation } = require('./lib/isolation');

/* Failure reasons are a closed set, and what reaches the health endpoint is looked up from
   it rather than built from an error object. A pg connection error carries the host, the
   port, the user and sometimes the password of the database in its message, and /api/health
   is public. The detail goes to the server log; the classification goes to the response. */
const REASONS = {
  no_owner_password: 'NOVA_APP_PASSWORD was set but is shorter than 16 characters.',
  unresolved_reference: 'The database connection setting was not resolved at deploy time.',
  invalid_owner_url: 'The database connection setting is not a valid Postgres URL.',
  connect_failed: 'The database did not accept a connection during startup.',
  schema_failed: 'The database schema could not be applied.',
  role_unsafe: 'The application database role would bypass row level security.',
  isolation_failed: 'Account isolation could not be proved against this database.',
  file_driver_refused: 'This deployment has no database, so it will not serve accounts.'
};

let current = {
  phase: 'pending',
  mode: null,
  isolation: 'unknown',
  verifiedAt: null,
  reason: null,
  message: null
};
let started = null;

function state() { return current; }

function settle(patch) {
  current = Object.assign({}, current, patch);
  if (current.reason && !current.message) current.message = REASONS[current.reason] || null;
  return current;
}

function log(msg) { console.log('[startup] ' + msg); }

const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

/* How long to keep retrying a database that is not answering yet. Ninety seconds is right
   for a cold Railway deploy, where the app container routinely wins the race against
   Postgres. It is an environment variable because ninety seconds is also long enough that
   the failure branch could not otherwise be exercised by a test, and an untested refusal
   path is one you find out about on the day it fires. */
function connectBudget(fallback) {
  const v = Number(process.env.NOVA_DB_CONNECT_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

function sslFor(host) {
  return /^(localhost|127\.0\.0\.1|::1)$/.test(String(host)) ? false : { rejectUnauthorized: false };
}

/* Whether a host is unreachable from the internet. It decides one thing only: whether the
   TLS requirement below may be dropped. So it errs towards "no". An address it does not
   recognise is treated as public and keeps its TLS requirement, because the cost of being
   wrong in that direction is a failed boot, and the cost of being wrong in the other is a
   database password in clear on a public network. */
function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  return /^(localhost|127\.0\.0\.1|::1)$/.test(h)
    || /\.railway\.internal$/.test(h)
    || /^10\./.test(h)
    || /^192\.168\./.test(h)
    || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(h)
    || /^f[cd][0-9a-f]{2}:/.test(h);
}

// pg's own wording when the server answers its SSLRequest with a flat no.
function refusedTls(e) { return /does not support SSL/i.test(String((e && e.message) || '')); }

function hostOf(config) {
  if (config && config.host) return config.host;
  try { return new URL(config.connectionString).hostname; } catch (e) { return ''; }
}

/* Railway's own template syntax, arriving verbatim. This happens when a variable is set to
   ${{Postgres.DATABASE_URL}} and the service it names does not exist or was renamed, and it
   is worth its own branch: without it the value is a non-empty string that fails to parse,
   which reads as "bad URL" and sends whoever is debugging it looking at the URL rather than
   at the service name that is actually wrong. */
function looksUnresolved(v) { return /\$\{\{|\$\{/.test(String(v)); }

/* Postgres may not be accepting connections yet. On a cold deploy both containers start at
   once and the app is frequently ready first, so a single attempt turns an ordinary startup
   ordering into a failed deploy. */
async function connectWithRetry(Client, config, label, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 60000);
  let attempt = 0;
  let last = null;
  for (;;) {
    attempt += 1;
    const client = new Client(Object.assign({ connectionTimeoutMillis: 8000 }, config));
    try {
      await client.connect();
      if (attempt > 1) log(label + ' connected on attempt ' + attempt);
      return client;
    } catch (e) {
      last = e;
      try { await client.end(); } catch (e2) { /* never connected */ }

      /* Railway's private network carries no TLS on some Postgres images:
         postgres.railway.internal answers the SSLRequest with a flat no, and pg turns that
         into a connection error like any other. Demanding TLS there costs the full retry
         budget and then reports connect_failed, which sends whoever is debugging it to go
         and look at a database that was healthy the entire time.

         So the requirement is dropped exactly once, only on a host that is not reachable
         from the internet, only when the server has said outright that it does not speak
         TLS, and it is said out loud rather than done quietly. A public host keeps the
         requirement and is allowed to fail, because a downgrade there would put a database
         password on the wire. Retried immediately: the server answered, so this is not the
         cold-start case the budget exists for, and spending it here would be wrong. */
      if (config.ssl && refusedTls(e) && isPrivateHost(hostOf(config))) {
        config.ssl = false;
        log(label + ' does not offer TLS. Continuing without it: ' + hostOf(config)
          + ' is on the private network and is not reachable from the internet.');
        continue;
      }

      if (Date.now() >= deadline) break;
      // Logged, not returned. See REASONS above.
      log(label + ' not ready yet (attempt ' + attempt + '): ' + (e && e.code ? e.code : 'error'));
      await sleep(Math.min(5000, 500 * attempt));
    }
  }
  const err = new Error('could not connect');
  err.cause = last;
  throw err;
}

/* Proves isolation on its own dedicated connection rather than borrowing one from the
   application pool. The proof sets transaction-local configuration and opens a transaction
   it rolls back, and a pooled connection handed back mid-experiment to serve a real request
   is not a risk worth taking to save one socket. */
async function proveIsolation(Client, config) {
  const client = await connectWithRetry(Client, config, 'isolation check', connectBudget(30000));
  try {
    const result = await verifyIsolation(client, function (what, ok, detail) {
      if (!ok) console.error('[startup] ISOLATION FAILED: ' + what + (detail ? ': ' + detail : ''));
    });
    return result;
  } finally {
    try { await client.end(); } catch (e) { /* already closed */ }
  }
}

async function run() {
  if (started) return started;
  started = (async function () {
    const allowUnverified = process.env.NOVA_ALLOW_UNVERIFIED_DB === '1';
    // NOVA_DB_OWNER_URL takes precedence; DATABASE_URL is treated as an owner URL when
    // NOVA_DB_OWNER_URL is absent. Both variables point at a connection that may be the
    // database owner or the superuser. The provisioning and isolation gates run in either
    // case. See ENVIRONMENT comment above for rationale.
    const owner = (process.env.NOVA_DB_OWNER_URL || process.env.DATABASE_URL || '').trim();

    let Client = null;
    if (owner) {
      try {
        Client = require('pg').Client;
      } catch (e) {
        console.error('[startup] the "pg" package is not installed but a database was configured');
        return settle({ phase: 'failed', mode: 'none', isolation: 'unknown', reason: 'connect_failed' });
      }
    }

    // ---------------------------------------------------------------- no database at all
    if (!owner) {
      if (!allowUnverified) {
        console.error(
          '\n[startup] ==============================================================\n' +
          '[startup]  NO DATABASE CONFIGURED. The tracker will not serve.\n' +
          '[startup]  The development driver keeps plain JSON on a filesystem that\n' +
          '[startup]  Railway discards at every restart, so accounts created here\n' +
          '[startup]  would be lost without anyone being told.\n' +
          '[startup]  Set NOVA_DB_OWNER_URL or DATABASE_URL, or set\n' +
          '[startup]  NOVA_ALLOW_UNVERIFIED_DB=1 for local work.\n' +
          '[startup] ==============================================================\n'
        );
        return settle({ phase: 'failed', mode: 'file', isolation: 'not-applicable', reason: 'file_driver_refused' });
      }
      db.init();
      log('development file driver, explicitly allowed. Not for real accounts.');
      return settle({ phase: 'ready', mode: 'file', isolation: 'not-applicable' });
    }

    // -------------------------------------------- provision from an owner/database url
    if (looksUnresolved(owner)) {
      const varName = process.env.NOVA_DB_OWNER_URL ? 'NOVA_DB_OWNER_URL' : 'DATABASE_URL';
      console.error('[startup] ' + varName + ' still contains a Railway template. Check the '
        + 'service name in the reference; it must match the Postgres service exactly.');
      return settle({ phase: 'failed', mode: 'provisioned', isolation: 'unknown', reason: 'unresolved_reference' });
    }

    let parsed;
    try {
      parsed = new URL(owner);
      if (!/^postgres(ql)?:$/.test(parsed.protocol)) throw new Error('scheme ' + parsed.protocol);
    } catch (e) {
      const varName = process.env.NOVA_DB_OWNER_URL ? 'NOVA_DB_OWNER_URL' : 'DATABASE_URL';
      console.error('[startup] ' + varName + ' did not parse as a Postgres URL');
      return settle({ phase: 'failed', mode: 'provisioned', isolation: 'unknown', reason: 'invalid_owner_url' });
    }

    /* NOVA_APP_PASSWORD is optional. When set, it is used directly (env wins, identical
       to previous behaviour). When absent, the boot reads or generates a strong random
       password from the boot_secrets table and uses that. A present-but-short value is
       still refused: it came from a human who made a choice, and a 15-char password is
       not an accident worth working around. */
    const envPassword = (process.env.NOVA_APP_PASSWORD || '').trim();
    if (envPassword && envPassword.length < 16) {
      console.error('[startup] NOVA_APP_PASSWORD is set but shorter than 16 characters');
      return settle({ phase: 'failed', mode: 'provisioned', isolation: 'unknown', reason: 'no_owner_password' });
    }

    /* Built as a configuration object, not by editing the owner URL string.

       Swapping credentials inside a URL looked obviously correct and is not. Measured on
       this Node version: setting .password on a URL percent-encodes what it is given,
       EXCEPT that it leaves an existing percent sequence alone, so a password containing
       "%25" survives the round trip as "%25" and pg then decodes it to "%". The app would
       authenticate with a different password than the one the role was created with, and
       the symptom is an authentication failure that points at everything except the real
       cause. An object has no encoding layer to get wrong. */

    // appPassword is resolved after the owner connection opens and secrets are read.
    // Declared here so the finally block that closes ownerClient can see the variable
    // in scope, even if provisioning fails before the value is assigned.
    let appPassword = null;

    let appConfig = null;

    log('owner connection present, provisioning ' + parsed.hostname + '/'
      + decodeURIComponent(parsed.pathname.replace(/^\//, '')));

    // The owner URL is handed to pg untouched. It is the one string here that must not
    // be reassembled, because reassembling a credential is how you change it.
    const ownerConfig = { connectionString: owner, ssl: sslFor(parsed.hostname) };

    let ownerClient;
    try {
      ownerClient = await connectWithRetry(Client, ownerConfig, 'database', connectBudget(90000));
    } catch (e) {
      console.error('[startup] could not connect as owner:', e.cause && e.cause.code ? e.cause.code : e.message);
      return settle({ phase: 'failed', mode: 'provisioned', isolation: 'unknown', reason: 'connect_failed' });
    }

    try {
      await provision.acquireLock(ownerClient, 60000);
      try {
        await provision.applySchema(ownerClient, log);

        /* Read or generate the app password while the advisory lock is held and the
           schema (including boot_secrets) is already in place. Two containers racing
           on a cold deploy are serialised by the lock, so only one writes the row. */
        if (envPassword) {
          appPassword = envPassword;
          log('using NOVA_APP_PASSWORD from environment');
        } else {
          appPassword = await secrets.readOrGenerate(ownerClient, 'app_password');
          log('app password read from boot_secrets (self-provisioned)');
        }

        await provision.provisionRole(ownerClient, appPassword, log);

        /* Read or generate the session secret while the lock is still held, for the
           same race-safety reason as the app password above. Only injected into auth
           when SESSION_SECRET is absent; the env-wins contract requires that the env
           var is never overwritten. */
        if (!process.env.SESSION_SECRET) {
          const sessionSecret = await secrets.readOrGenerate(ownerClient, 'session_secret');
          require('./auth').setSecret(sessionSecret);
          log('session secret read from boot_secrets (self-provisioned)');
        }

        const tables = await provision.tableStatus(ownerClient);
        log('tables: ' + tables.total + ', row level security enabled and FORCEd on '
          + (tables.total - tables.unprotected.length) + ' of them');
        if (tables.unprotected.length) log('without both: ' + tables.unprotected.join(', '));

        /* Read back, rather than trusting the ALTER above. This one flag decides whether
           every policy in schema.sql is enforced or ignored, so it is the one thing this
           process refuses to start without. */
        const role = await provision.roleStatus(ownerClient);
        if (!role.safe) {
          console.error('[startup] role ' + provision.ROLE + ' is superuser=' + role.superuser
            + ' bypassrls=' + role.bypassrls + ' login=' + role.login);
          return settle({ phase: 'failed', mode: 'provisioned', isolation: 'unknown', reason: 'role_unsafe' });
        }
        log('role ' + provision.ROLE + ' confirmed: not a superuser, cannot bypass row level security');
      } finally {
        await provision.releaseLock(ownerClient);
      }
    } catch (e) {
      console.error('[startup] provisioning failed:', e && e.message);
      /* One specific misconfiguration is worth naming, because the generic message sends
         somebody looking in the wrong place. DATABASE_URL used to mean "an already
         provisioned application connection" and now means "an owner connection". A
         deployment carrying the old kind of value fails here, on the first DDL statement,
         with a bare permission error that says nothing about which variable is at fault.
         It fails closed, which is the right direction, but a person still has to work out
         why, so the reason is spelled out rather than left to be inferred. */
      if (/permission denied|must be owner|insufficient privilege/i.test(String(e && e.message))) {
        console.error('[startup] the connection was accepted but is not allowed to create'
          + ' schema objects. This variable must point at the database OWNER, not at the'
          + ' ' + provision.ROLE + ' application role. On Railway use the Postgres service'
          + ' reference. The application role is created by this process; it is not'
          + ' something to configure by hand.');
      }
      return settle({ phase: 'failed', mode: 'provisioned', isolation: 'unknown', reason: 'schema_failed' });
    } finally {
      /* Closed before anything is served, and this is the point of the whole sequence.
         The owner bypasses row level security by definition, so the window in which this
         process holds owner credentials is bounded to startup rather than lasting as long
         as the container does. Nothing in the request path can reach a connection that
         ignores policies, because no such connection is open. */
      try { await ownerClient.end(); } catch (e) { /* already closed */ }
      log('owner connection closed');
    }

    // appPassword is guaranteed non-null here: the provisioning block either assigned it
    // or threw and settled a failure before reaching this point.
    appConfig = {
      host: parsed.hostname,
      port: Number(parsed.port || 5432),
      database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
      user: provision.ROLE,
      password: appPassword,
      ssl: ownerConfig.ssl === false ? false : sslFor(parsed.hostname)
    };

    db.init({ config: appConfig });

    // ------------------------------------------------------------------ prove it, or stop
    let result;
    try {
      result = await proveIsolation(Client, appConfig);
    } catch (e) {
      console.error('[startup] could not run the isolation proof:', e && e.message);
      if (!allowUnverified) {
        return settle({ phase: 'failed', mode: 'provisioned', isolation: 'unknown', reason: 'connect_failed' });
      }
      return settle({ phase: 'ready', mode: 'provisioned', isolation: 'unknown' });
    }

    if (result.failures.length) {
      console.error(
        '\n[startup] ==============================================================\n' +
        '[startup]  ROW LEVEL SECURITY IS NOT PROTECTING THIS DATABASE.\n' +
        '[startup]  ' + result.failures.length + ' of ' + (result.passed + result.failures.length) + ' checks failed. The detail is above.\n' +
        '[startup]  One account could read another account\'s health data.\n' +
        '[startup] ==============================================================\n'
      );
      if (!allowUnverified) {
        return settle({ phase: 'failed', mode: 'provisioned', isolation: 'failed', reason: 'isolation_failed' });
      }
      log('serving anyway because NOVA_ALLOW_UNVERIFIED_DB=1. Do not do this with real accounts.');
      return settle({ phase: 'ready', mode: 'provisioned', isolation: 'failed' });
    }

    log('isolation proved on the live database: ' + result.passed + ' checks passed, transaction rolled back');
    return settle({
      phase: 'ready',
      mode: 'provisioned',
      isolation: 'verified',
      verifiedAt: new Date().toISOString()
    });
  })().catch(function (e) {
    // A rejection here would leave every request waiting forever on a promise that never
    // settles, so the top level is caught and turned into a refusal like any other.
    console.error('[startup] unexpected failure:', e && e.stack ? e.stack : e);
    return settle({ phase: 'failed', mode: current.mode, isolation: 'unknown', reason: 'connect_failed' });
  });
  return started;
}

/* Exported for api/lib/__selftest.js. The integration around them cannot be exercised here
   (it needs a Postgres that refuses TLS, and this machine has no Postgres at all), so the
   decision they encode is tested directly instead. Which of the two is riskier to get wrong
   is not close: isPrivateHost returning true for a public host is how a database password
   ends up in clear on the internet. */
module.exports = {
  run: run,
  state: state,
  REASONS: REASONS,
  __testables: { isPrivateHost: isPrivateHost, refusedTls: refusedTls, hostOf: hostOf, sslFor: sslFor }
};
