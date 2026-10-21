// GET /api/health — the check the launch runbook is built on.
//
// It exists because the runbook told the operator to curl this path and expect 200, and
// there was no such route. On www.novapeptidesaustralia.com the static handler answers an
// unknown path with the marketing index.html and a 200, so the check passed, in HTML,
// against a build that did not contain the tracker at all. A verification step that cannot
// fail is worse than no verification step, because it is reported as a pass.
//
// So this answers three questions that a status code cannot:
//
//   is this build the tracker      any JSON at all means the API router is mounted and
//                                  answered. Marketing HTML means it is not this build.
//   is the data durable            `storage` names the live driver. The file driver keeps
//                                  plain JSON under a temp directory on an ephemeral
//                                  filesystem, so every account is lost at the next
//                                  restart, and nothing else about a deploy on it looks
//                                  wrong. This is the one fact worth an unauthenticated
//                                  endpoint.
//   is the database actually there `ok` comes from a query, not from configuration.
//                                  DATABASE_URL being set is not evidence that anything
//                                  answers on the other end of it.
//
// Naming the driver publicly is a deliberate trade. It tells a stranger whether row level
// security is in force, which is a real if small hint. Against that: the misconfiguration
// it catches destroys every member's data with no attacker involved at all, and a check
// that requires signing in as an admin first is a check that gets skipped. /api/admin/system
// still holds the detail. This holds the one bit you need before you tell anyone to sign up.
//
// Nothing here is read from a secret. `storage` is a driver name, `commit` is whatever
// Railway put in the environment, and the failure message is a fixed sentence: a connection
// error can carry the host, the port, the user and sometimes the password of the database,
// so it is logged and never returned.
'use strict';

const db = require('../db');
const startup = require('../startup');

module.exports = function (route) {

  route('GET', '/api/health', 'public', async function (c) {
    /* Read, never await. This is the one route the router lets through while startup is
       still running, precisely so that it can answer during a boot and after a failed one.
       Awaiting startup here would make the endpoint you check when the tracker is refusing
       requests hang for exactly as long as the thing you are trying to diagnose.

       It also must not touch db. Reading db.driver initialises storage, and doing that
       before startup.js has chosen a configuration would create the development file driver
       and permanently win the race against the postgres one. A health check that caused the
       outage it reports would be a poor health check. */
    const boot = startup.state();

    let storage = null;
    let ok = false;
    if (boot.phase === 'ready') {
      try {
        storage = db.driver;
        ok = await db.health();
      } catch (e) {
        ok = false;
        console.error('[health] storage check failed:', e && e.message);
      }
    }

    const healthy = boot.phase === 'ready' && ok;

    let message = null;
    if (boot.phase === 'pending') message = 'Starting up. The schema and the isolation check run before the tracker accepts requests.';
    else if (boot.phase === 'failed') message = boot.message || 'The tracker is not serving.';
    else if (!ok) message = 'The storage layer did not answer. The detail is in the server log, not here.';

    // 503 rather than 200-with-ok-false. Anything watching this from outside reads the
    // status first, and a monitor that has to parse the body to notice an outage is the
    // same mistake as a runbook that reads the status and stops.
    c.json(healthy ? 200 : 503, {
      ok: healthy,
      storage: storage || (boot.phase === 'pending' ? 'starting' : 'unavailable'),
      durable: storage === 'postgres',
      /* The two facts a deploy needs and could not previously get from anywhere: whether
         account isolation was proved on THIS database by THIS build, and when. 'verified'
         means the proof in api/lib/isolation.js ran against the live database as the live
         application role during this boot and every assertion held. Anything else means it
         did not, and the tracker is refusing requests unless somebody overrode that. */
      isolation: boot.isolation,
      isolationVerifiedAt: boot.verifiedAt,
      startup: boot.phase,
      // A fixed classification from a closed set, never an error string. Connection errors
      // carry the host, the user and sometimes the password, and this endpoint is public.
      reason: boot.reason || null,
      // Which build is answering. Establishing that took probing for files that should not
      // have been served at all; this is one field instead.
      commit: (process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7) || null,
      message: message
    });
  }, { max: 60, windowMs: 60000 });

};
