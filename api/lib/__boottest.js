#!/usr/bin/env node
// What this process does when its storage is wrong, measured end to end.
//
// api/startup.js decides whether the tracker is allowed to serve. Every branch in it is a
// refusal, and a refusal path that has never been exercised is one you find out about on
// the day it fires. So this starts a real server for each misconfiguration, over real HTTP,
// and reads what actually comes back.
//
// The assertion repeated in every single case is the one that matters most commercially:
// the marketing site still answers 200. The tracker and the hundred-odd static SEO pages
// share one Node process, and the whole point of refusing to serve health data on bad
// storage is lost if the refusal takes the shop down with it.
//
// The postgres cases here stop at the connection. Proving the provisioning path needs a
// real database, which is what api/lib/__rlstest.js and the boot-time proof are for. What
// is provable without one is every branch that decides NOT to dial, and those are the
// branches that protect against a typo in a Railway variable.
//
// Usage: node api/lib/__boottest.js
'use strict';

const { spawn } = require('child_process');
const net = require('net');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const BASE_PORT = 4310;

let passed = 0;
const failures = [];

function check(what, ok, detail) {
  if (ok) { passed += 1; console.log('  ok    ' + what); return; }
  failures.push(what + (detail ? ': ' + detail : ''));
  console.log('  FAIL  ' + what + (detail ? ': ' + detail : ''));
}

const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

function portAnswers(port) {
  return new Promise(function (resolve) {
    const s = net.connect(port, '127.0.0.1');
    s.on('connect', function () { s.destroy(); resolve(true); });
    s.on('error', function () { resolve(false); });
    setTimeout(function () { s.destroy(); resolve(false); }, 500);
  });
}

async function waitForPort(port, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await portAnswers(port)) return true;
    await sleep(100);
  }
  return false;
}

async function get(port, p) {
  try {
    const res = await fetch('http://127.0.0.1:' + port + p, { redirect: 'manual' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* html, which is itself a fact worth having */ }
    return { status: res.status, json: json, text: text };
  } catch (e) {
    return { status: 0, json: null, text: String(e && e.message) };
  }
}

/* Each case gets its own process and its own port. Sharing either would let one case's
   startup state leak into the next, and startup state is exactly what is under test. */
async function runCase(index, name, env, assertions) {
  const port = BASE_PORT + index;
  console.log('\n' + name);

  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      PORT: String(port),
      // Inherited values would silently rescue a case that is supposed to fail.
      DATABASE_URL: '',
      NOVA_DB_OWNER_URL: '',
      NOVA_APP_PASSWORD: '',
      NOVA_ALLOW_UNVERIFIED_DB: '',
      NOVA_DATA_DIR: path.join(require('os').tmpdir(), 'nova-boottest-' + index),
      SESSION_SECRET: 'boot-test-secret-not-a-real-one',
      NOVA_BOOTSTRAP_ADMIN: ''
    }, env),
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let log = '';
  child.stdout.on('data', function (d) { log += d; });
  child.stderr.on('data', function (d) { log += d; });

  try {
    const up = await waitForPort(port, 15000);
    if (!up) {
      check(name + ': the server listens at all', false, 'never opened port ' + port);
      return;
    }
    await assertions(port, function () { return log; });
  } finally {
    child.kill('SIGKILL');
    // Let the port actually free before the next case claims the next one.
    await sleep(150);
  }
}

/* The invariant that is true in every case, passing or failing. It is asserted every time
   rather than once, because "the tracker refused and took the website with it" is a
   different bug in each branch and would only show up in the branch that had it. */
async function marketingStillServes(port, label) {
  const home = await get(port, '/');
  check(label + ': the marketing site still answers 200',
    home.status === 200, 'got ' + home.status);
  check(label + ': and it is the website, not an error page',
    /NovaPeptides/i.test(home.text), 'no NovaPeptides in the body');
}

async function main() {
  console.log('\nboot behaviour, measured over HTTP\n' + '='.repeat(60));

  // ---------------------------------------------------------------------------
  await runCase(0, 'no database configured at all', {}, async function (port) {
    const h = await get(port, '/api/health');
    check('health refuses with 503', h.status === 503, 'got ' + h.status);
    check('and says startup failed', h.json && h.json.startup === 'failed',
      h.json ? h.json.startup : 'no json');
    check('and names the reason', h.json && h.json.reason === 'file_driver_refused',
      h.json ? String(h.json.reason) : 'no json');
    check('and does not claim to be durable', h.json && h.json.durable === false,
      h.json ? String(h.json.durable) : 'no json');

    // The real point: no other endpoint will touch storage.
    const cat = await get(port, '/api/catalogue');
    check('a normal endpoint refuses too', cat.status === 503, 'got ' + cat.status);
    check('with a storage reason rather than a generic error',
      !!(cat.json && cat.json.error === 'storage_unavailable'),
      cat.json ? String(cat.json.error) : 'no json');

    await marketingStillServes(port, 'no database');
  });

  // ---------------------------------------------------------------------------
  await runCase(1, 'no database, explicitly allowed for local work',
    { NOVA_ALLOW_UNVERIFIED_DB: '1' }, async function (port) {
      const h = await get(port, '/api/health');
      check('health answers 200', h.status === 200, 'got ' + h.status);
      check('and is honest that storage is the file driver',
        h.json && h.json.storage === 'file', h.json ? String(h.json.storage) : 'no json');
      check('and honest that it is not durable',
        h.json && h.json.durable === false, h.json ? String(h.json.durable) : 'no json');
      check('and does not claim isolation was verified',
        h.json && h.json.isolation === 'not-applicable',
        h.json ? String(h.json.isolation) : 'no json');

      const cat = await get(port, '/api/catalogue');
      check('normal endpoints serve', cat.status === 200, 'got ' + cat.status);

      await marketingStillServes(port, 'allowed file driver');
    });

  // ---------------------------------------------------------------------------
  /* The typo this exists for. A Railway variable set to ${{Postgres.DATABASE_URL}} against
     a service that has been renamed arrives as the literal template. Without its own branch
     it reads as a malformed URL and sends whoever is debugging it to look at the URL rather
     than at the service name that is actually wrong. */
  await runCase(2, 'a Railway service reference that never resolved',
    { NOVA_DB_OWNER_URL: '${{Postgres.DATABASE_URL}}', NOVA_APP_PASSWORD: 'a'.repeat(48) },
    async function (port, getLog) {
      const h = await get(port, '/api/health');
      check('health refuses with 503', h.status === 503, 'got ' + h.status);
      check('and names the unresolved reference specifically',
        h.json && h.json.reason === 'unresolved_reference',
        h.json ? String(h.json.reason) : 'no json');
      check('and the log points at the service name',
        /service name/i.test(getLog()), 'log did not mention the service name');
      await marketingStillServes(port, 'unresolved reference');
    });

  // ---------------------------------------------------------------------------
  await runCase(3, 'an owner URL that is not a Postgres URL',
    { NOVA_DB_OWNER_URL: 'https://example.invalid/not-a-database', NOVA_APP_PASSWORD: 'a'.repeat(48) },
    async function (port) {
      const h = await get(port, '/api/health');
      check('health refuses with 503', h.status === 503, 'got ' + h.status);
      check('and names it as an invalid URL',
        h.json && h.json.reason === 'invalid_owner_url',
        h.json ? String(h.json.reason) : 'no json');
      await marketingStillServes(port, 'invalid owner url');
    });

  // ---------------------------------------------------------------------------
  /* NOVA_APP_PASSWORD absent is no longer a boot failure on its own: the boot tries to
     self-provision it from boot_secrets. An unreachable database is still a failure,
     so this case now tests connect_failed (the outcome is the same, the path changed).
     NOVA_DB_CONNECT_TIMEOUT_MS is set so the test does not wait 90 seconds. */
  await runCase(4, 'an owner URL with no application password tries to connect and fails',
    { NOVA_DB_OWNER_URL: 'postgres://owner:pw@127.0.0.1:5432/railway',
      NOVA_DB_CONNECT_TIMEOUT_MS: '1200' },
    async function (port) {
      await sleep(3000); // wait past the connect timeout
      const h = await get(port, '/api/health');
      check('health refuses with 503', h.status === 503, 'got ' + h.status);
      check('and names a connection failure',
        h.json && h.json.reason === 'connect_failed',
        h.json ? String(h.json.reason) : 'no json');
      await marketingStillServes(port, 'no app password');
    });

  // ---------------------------------------------------------------------------
  /* A short password is refused for the same reason a missing one is. The role would be
     created with it, so it is a real credential on a database holding health data. */
  await runCase(5, 'an application password too short to be one',
    { NOVA_DB_OWNER_URL: 'postgres://owner:pw@127.0.0.1:5432/railway', NOVA_APP_PASSWORD: 'short' },
    async function (port) {
      const h = await get(port, '/api/health');
      check('health refuses with 503', h.status === 503, 'got ' + h.status);
      check('and names the password',
        h.json && h.json.reason === 'no_owner_password',
        h.json ? String(h.json.reason) : 'no json');
      await marketingStillServes(port, 'short password');
    });

  // ---------------------------------------------------------------------------
  /* Port 1 refuses instantly, so this measures the retry giving up rather than a hang.
     The budget is turned down from ninety seconds purely so the branch is reachable. */
  await runCase(6, 'a database that never answers',
    {
      NOVA_DB_OWNER_URL: 'postgres://owner:pw@127.0.0.1:1/railway',
      NOVA_APP_PASSWORD: 'a'.repeat(48),
      NOVA_DB_CONNECT_TIMEOUT_MS: '1200'
    },
    async function (port) {
      // Health answers immediately while the connection is still being retried, which is
      // the behaviour that makes it useful during a failing boot rather than after one.
      const early = await get(port, '/api/health');
      check('health answers during the retries rather than hanging',
        early.status === 503, 'got ' + early.status);
      check('and reports itself as still starting',
        early.json && early.json.startup === 'pending',
        early.json ? String(early.json.startup) : 'no json');

      await sleep(3000);
      const h = await get(port, '/api/health');
      check('then settles into a refusal', h.json && h.json.startup === 'failed',
        h.json ? String(h.json.startup) : 'no json');
      check('naming the connection', h.json && h.json.reason === 'connect_failed',
        h.json ? String(h.json.reason) : 'no json');

      /* The one thing a public endpoint must never do with a connection error: repeat it.
         pg puts the host, the port and the user into these messages, and sometimes the
         password. */
      const blob = JSON.stringify(h.json || {});
      check('and leaking none of the connection string',
        !/owner|127\.0\.0\.1|railway|:1\b/.test(blob), blob.slice(0, 200));

      await marketingStillServes(port, 'dead database');
    });

  /* ---------------------------------------------------------------------------
     The deletion sweep must not touch storage while startup is still deciding what
     storage is.

     This is the shape of the bug it guards. The sweep used to be scheduled off process
     start, not off readiness, and provisioning is allowed far longer than the sweep used
     to wait, because a cold deploy routinely has the app up before Postgres accepts a
     connection. The sweep reads db.driver to choose its query, and db.driver is a lazy
     getter: reading it before startup has chosen creates the development file driver. The
     postgres configuration offered a moment later is then refused, because a driver
     already exists, and the boot fails against a database that was healthy all along.

     The connect budget here is longer than the sweep delay on purpose, so the sweep would
     land mid-provision. The first assertion is taken while provisioning is still running,
     which is the only window in which the old behaviour is visible. */
  await runCase(7, 'the deletion sweep waits for storage rather than for the clock',
    {
      NOVA_DB_OWNER_URL: 'postgres://owner:pw@127.0.0.1:1/railway',
      NOVA_APP_PASSWORD: 'a'.repeat(48),
      NOVA_DB_CONNECT_TIMEOUT_MS: '2500',
      NOVA_PURGE_FIRST_SWEEP_MS: '200'
    },
    async function (port, log) {
      await sleep(1200); // past the sweep delay, well inside the connect budget

      check('no driver was created behind startup\'s back',
        !/DEVELOPMENT DRIVER ACTIVE/.test(log()),
        'the file driver was initialised while provisioning was still running');

      const mid = await get(port, '/api/health');
      check('and health does not report file storage mid-provision',
        !(mid.json && mid.json.storage === 'file'),
        mid.json ? String(mid.json.storage) : 'no json');

      await sleep(2600); // let startup settle its refusal

      check('the sweep then declines to schedule, and says so',
        /\[purge\] storage is not ready/.test(log()),
        'no purge refusal in the log');

      await marketingStillServes(port, 'purge race');
    });

  console.log('\n' + '='.repeat(60));
  console.log(passed + ' passed, ' + failures.length + ' failed\n');
  if (failures.length) {
    failures.forEach(function (f) { console.log('  ' + f); });
    console.log('');
    process.exit(1);
  }
}

main().catch(function (e) {
  console.error('\n' + (e && e.stack ? e.stack : e) + '\n');
  process.exit(1);
});
