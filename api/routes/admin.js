// Admin and support layer.
//
// THE GOVERNING PRINCIPLE: an administrator of a health tracker should not be able to
// read what a member logged, and should certainly not be able to do it casually. Nothing
// here returns a member's notes, measurements, side-effect text, questionnaire answers or
// conversations with the assistant. Those endpoints do not exist, so they cannot be
// misused, and no role in the system grants them.
//
// ONE THING IS COUNTED ACROSS ACCOUNTS. /api/admin/checkins/aggregate reports population
// statistics over weekly check-ins: medians per scale, a weekly series, how many check-ins
// mentioned a side effect. It reads across accounts and returns nothing attributable to
// one. The distinction is not a matter of care taken at the screen: the check-ins are
// stripped of their account and reduced to numbers before lib/cohort.js sees them, that
// module is never given an id, and anything drawn from fewer than five distinct members is
// withheld. Reading in aggregate inside the process is not the same act as returning, and
// this is the only place the codebase does the former.
//
// What an admin can see is the operational shape of the system: how many accounts, how
// many active cycles, which upstreams are configured, what the audit trail says. That is
// enough to run the thing.
//
// There is one deliberate exception, and it is built to be uncomfortable to use. When a
// member asks for help and the only way to help is to look at the state of their account,
// /api/admin/users/:id/inspect returns COUNTS ONLY, requires a written reason, writes an
// audit row, and drops a notification into the member's own feed telling them it happened
// and who did it. An access the member can see is an access that stays honest.
//
// Two roles:
//   admin   — everything here, including role changes.
//   support — read-only operational views and the inspect path. No role changes, no
//             ability to grant themselves anything.
'use strict';

const db = require('../db');
const auth = require('../auth');
const v = require('../lib/validate');
const calc = require('../lib/calc');
const catalogue = require('../lib/catalogue');
const cohort = require('../lib/cohort');
const research = require('./research');
const http = require('../lib/http');

function isPg() { return db.driver === 'postgres'; }

// Shapes a user row for admin display. The password hash and every token-shaped column
// are dropped here rather than at the route, so no future endpoint can leak one by
// forgetting to strip it.
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name || null,
    role: u.role,
    emailVerified: !!u.email_verified,
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at || null,
    deletedAt: u.deleted_at || null,
    purgeAfter: u.purge_after || null
  };
}

async function allUsers() {
  if (isPg()) return db.query('SELECT * FROM users ORDER BY created_at DESC LIMIT 1000', []);
  return db.raw.rowsOf('users').slice().sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; });
}

async function userById(id) {
  if (isPg()) {
    const rows = await db.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
    return rows[0] || null;
  }
  return db.raw.rowsOf('users').find(function (u) { return u.id === id; }) || null;
}

async function auditRows(limit, filters) {
  const f = filters || {};
  if (isPg()) {
    const params = [];
    let sql = 'SELECT * FROM audit_log WHERE 1=1';
    if (f.action) { params.push(f.action); sql += ' AND action = $' + params.length; }
    if (f.actor) { params.push(f.actor); sql += ' AND actor_user_id = $' + params.length; }
    params.push(limit);
    sql += ' ORDER BY at DESC LIMIT $' + params.length;
    return db.query(sql, params);
  }
  return db.raw.rowsOf('audit_log')
    .filter(function (r) { return (!f.action || r.action === f.action) && (!f.actor || r.actor_user_id === f.actor); })
    .slice().sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, limit);
}

module.exports = function (route) {

  // ------------------------------------------------------------- overview
  // Aggregates only. Counted across accounts, attributable to none.
  route('GET', '/api/admin/overview', 'support', async function (c) {
    const users = await allUsers();
    const now = Date.now();
    const active7 = users.filter(function (u) {
      return u.last_login_at && (now - new Date(u.last_login_at).getTime()) < 7 * 86400000;
    }).length;
    const active30 = users.filter(function (u) {
      return u.last_login_at && (now - new Date(u.last_login_at).getTime()) < 30 * 86400000;
    }).length;

    c.json(200, {
      accounts: {
        total: users.filter(function (u) { return !u.deleted_at; }).length,
        pendingDeletion: users.filter(function (u) { return !!u.deleted_at; }).length,
        /* There was a "verified" count here. It was structurally zero: email_verified is
           written false at signup and no code path sets it true, because the application
           has no way to send mail. A metric that can only ever report zero is worse than
           no metric, because a reader assumes it means nobody has verified rather than
           that nobody can. Removed rather than fixed: the fix is an email sender, and
           until there is one this number has nothing to say. Nothing rendered it. */
        activeLast7Days: active7,
        activeLast30Days: active30,
        byRole: users.reduce(function (acc, u) { acc[u.role] = (acc[u.role] || 0) + 1; return acc; }, {})
      },
      catalogue: {
        products: catalogue.PRODUCTS.length,
        withPenData: catalogue.PRODUCTS.filter(function (p) { return !!p.pen; }).length,
        openDataConflicts: catalogue.DATA_CONFLICTS.length,
        highSeverityConflicts: catalogue.DATA_CONFLICTS.filter(function (x) { return x.severity === 'high'; }).length
      },
      // Deliberately absent from this payload: anything about what anyone is tracking.
      // The sentence used to read "no member health data is available through any admin
      // endpoint", which stopped being true the day the cohort endpoint was added. It said
      // more than the system does, which is the one direction a privacy claim must never
      // be wrong in, so it now says exactly what holds: nothing per account, statistics
      // over the population, and a floor under those.
      notShown: 'No per-account health data is readable from this interface. Check-in answers are counted across all accounts as population statistics, with anything drawn from fewer than five members withheld, and are never shown against a person.'
    });
  });

  // ----------------------------------------------------- check-in cohort stats
  /* The one place staff can learn anything from what members have written down, and it is
     built so that it cannot become a way to read a person.

     The question this answers is a population question: is energy dipping in week three,
     are side-effect mentions rising, does the weight-loss cohort report worse sleep than
     the recovery cohort. None of those need a name attached, so no name is attached. Every
     member's check-ins are reduced to numbers and two booleans, stripped of the account
     they came from, and handed to lib/cohort.js as an unlabelled array. That module has
     never been given a user id, so there is no identifier in it to leak, and anything
     computed from fewer than five distinct members is withheld rather than shown.

     Deliberately NOT support-level. /api/admin/overview is 'support' because knowing how
     many accounts exist is operational. This is a different kind of thing even in
     aggregate, so it is behind the narrower role and it writes an audit row like any other
     admin access to member-derived data. There is no member to notify, which is the point
     of the shape: nobody's account was opened. */
  const COHORT_ACCOUNT_CAP = 1000;
  route('GET', '/api/admin/checkins/aggregate', 'admin', async function (c) {
    const users = (await allUsers()).filter(function (u) { return !u.deleted_at; });
    const read = users.slice(0, COHORT_ACCOUNT_CAP);

    /* Two parallel arrays, both indexed by position in `read` and neither carrying an id.
       The goal list is used only to decide which bucket a member's rows go into; it is
       never reported per member, and a goal bucket is suppressed on the same five-member
       floor as everything else. */
    const perMember = [];
    const goalsPerMember = [];
    for (const u of read) {
      const rows = await db.docs.listAll('checkins', u.id, {});
      perMember.push(rows.map(cohort.reduce));

      const answers = await db.docs.list('health_answers', u.id, { limit: 50 });
      const goalAnswer = answers.find(function (a) { return a.key === 'primaryGoal'; });
      const value = goalAnswer ? goalAnswer.value : null;
      goalsPerMember.push(Array.isArray(value) ? value : (typeof value === 'string' ? [value] : []));
    }

    /* Only goals that clear the floor are named.

       An earlier draft listed every goal anybody had picked and let each thin bucket come
       back suppressed, on the reasoning that a goal missing from the list reads as "nobody
       chose it". On the screen that turned out to be the leak. A card headed "Longevity, 0
       members, 0 check-ins" says that at least one account picked Longevity, and one is
       fewer than five. The list of goals is itself an answer drawn from health questions,
       so it gets the same floor as every number on the page. What replaces it is a plain
       sentence saying goals below the floor are not broken out, which makes the absence
       explicit without turning it back into a disclosure. */
    const goals = [];
    goalsPerMember.forEach(function (list) {
      list.forEach(function (g) { if (goals.indexOf(g) === -1) goals.push(g); });
    });

    const byGoal = goals.sort().map(function (goal) {
      const subset = perMember.filter(function (_, i) { return goalsPerMember[i].indexOf(goal) !== -1; });
      return Object.assign({ goal: goal }, cohort.aggregate(subset, { label: goal }));
    }).filter(function (r) { return r.totals.membersWithCheckins >= cohort.MIN_COHORT; });

    await auth.audit(c.ctx.id, 'admin.cohort_stats', 'cohort', null, {
      role: c.ctx.role, accountsRead: read.length, returned: 'aggregates_only'
    }, c.ipHash);

    c.json(200, {
      overall: cohort.aggregate(perMember, { label: 'All members' }),
      byGoal: byGoal,
      // Said rather than left to be worked out from a short list. Deliberately not a count
      // of how many were left out: that number is drawn from the same answers the floor is
      // there to protect.
      byGoalNote: 'A goal is only broken out once at least ' + cohort.MIN_COHORT
        + ' members who picked it have checked in. Goals below that are not named here at all.',
      coverage: {
        accounts: users.length,
        accountsRead: read.length,
        // Said out loud rather than left to be inferred from two numbers being equal.
        truncated: users.length > read.length
          ? 'Only the first ' + COHORT_ACCOUNT_CAP + ' accounts were read, so these figures understate the population.'
          : null
      },
      withheld: ['account identifiers', 'note text', 'side-effect text', 'anything drawn from fewer than ' + cohort.MIN_COHORT + ' members'],
      recorded: 'This access has been written to the audit log. No individual account was opened, so no member notification is raised.'
    });
  }, { max: 20, windowMs: 60000 });

  // --------------------------------------------------------------- system
  route('GET', '/api/admin/system', 'admin', async function (c) {
    let dbOk = false;
    try { dbOk = await db.health(); } catch (e) { dbOk = false; }

    c.json(200, {
      database: {
        driver: db.driver,
        healthy: dbOk,
        // The single most important thing on this screen. The file driver has no row
        // level security and no encryption at rest; if it is live in production that is
        // an incident, not a note.
        warning: db.driver === 'file'
          ? 'THE DEVELOPMENT FILE DRIVER IS ACTIVE. Data is plain JSON on disk with no row level security. Set DATABASE_URL before serving real accounts.'
          : null
      },
      integrations: {
        anthropic: { configured: !!process.env.ANTHROPIC_API_KEY, model: process.env.NOVA_AI_MODEL || 'claude-sonnet-4-6' },
        reddit: { configured: research.redditConfigured() },
        ncbi: { configured: true, keyed: !!process.env.NCBI_API_KEY },
        clinicalTrials: { configured: true }
      },
      environment: {
        nodeEnv: process.env.NODE_ENV || 'development',
        /* Reported from auth, not from process.env, and reported as the fact that matters.

           Two things were wrong here. The first is that it asked the wrong question: a
           deployment that self-provisions its secret into boot_secrets has no
           SESSION_SECRET variable and was told NOT SET while its secret was in fact
           stable and persisted. The second is worse, because it was false in every
           configuration: the warning said a restart "signs every user out". It does not.
           Sessions are database rows keyed by a random token and are not signed with this
           secret, so it can change without ending a single session. The only real cost of
           an unstable secret is that audit IP hashes written either side of a restart
           cannot be compared with each other. Overstating a consequence is the same
           species of error as hiding one. */
        sessionSecretSet: auth.secretStatus().stable,
        sessionSecretSource: auth.secretStatus().source,
        sessionSecretWarning: auth.secretStatus().stable
          ? null
          : 'No stable secret is available, so a new random one is generated at every boot. Signed-in members are not affected, because sessions do not depend on it. What breaks is the audit trail: IP hashes recorded before a restart cannot be matched against those recorded after it.',
        trustedProxyHops: parseInt(process.env.TRUSTED_PROXY_HOPS, 10) > 0
          ? parseInt(process.env.TRUSTED_PROXY_HOPS, 10) : 0,
        /* Reported from what has actually arrived on the socket, not from guessing the
           host. Rate limits bucket by client address, so a process that is behind a proxy
           without knowing it treats every member as the same caller: ordinary launch-day
           traffic then trips the limiter and real people are told to slow down when they
           have done nothing. Silent in both correct configurations, and it can only turn
           on once a forwarded request has genuinely been seen. */
        proxyWarning: http.proxyMisconfigured()
          ? 'Requests are arriving through a proxy but TRUSTED_PROXY_HOPS is 0, so every visitor shares one rate limit bucket. Set TRUSTED_PROXY_HOPS=1.'
          : null,
        // Values are never echoed. Only whether they exist.
        note: 'Secret values are never returned by this endpoint, only whether they are present.'
      },
      process: {
        uptimeSeconds: Math.round(process.uptime()),
        nodeVersion: process.version,
        memoryMb: Math.round(process.memoryUsage().rss / 1048576)
      }
    });
  });

  // ---------------------------------------------------------------- users
  route('GET', '/api/admin/users', 'support', async function (c) {
    const q = v.str(c.query.q, 'q', { optional: true, max: 120 });
    let users = await allUsers();
    if (q) {
      const needle = q.toLowerCase();
      users = users.filter(function (u) {
        return String(u.email_lower || '').indexOf(needle) !== -1 ||
          String(u.display_name || '').toLowerCase().indexOf(needle) !== -1;
      });
    }
    c.json(200, {
      users: users.slice(0, 200).map(publicUser),
      total: users.length,
      note: 'Account records only. Nothing a member has logged is included.'
    });
  });

  route('GET', '/api/admin/users/:id', 'support', async function (c) {
    const u = await userById(c.params.id);
    if (!u) return c.fail(404, 'not_found', 'No such account.');
    const sessions = await auth.listSessions(u.id).catch(function () { return []; });
    c.json(200, {
      user: publicUser(u),
      activeSessions: sessions.length,
      healthData: {
        accessible: false,
        reason: 'Member health data is not readable from the admin interface. If a member has asked for help with their account, use the inspect endpoint, which returns counts only, requires a reason, and notifies them.'
      }
    });
  });

  // ------------------------------------------------------------- inspect
  // The break-glass path. Counts only, reason required, audited, and the member is told.
  route('POST', '/api/admin/users/:id/inspect', 'support', async function (c) {
    const reason = v.str(c.body.reason, 'reason', { min: 15, max: 500 });
    const target = await userById(c.params.id);
    if (!target) return c.fail(404, 'not_found', 'No such account.');
    if (target.id === c.ctx.id) return c.fail(400, 'self_inspect', 'Use your own account screens for your own data.');

    const tables = ['cycles', 'vials', 'doses', 'checkins', 'measurements', 'saved_research', 'ai_threads', 'reminders'];
    const counts = {};
    for (const t of tables) {
      const rows = await db.docs.list(t, target.id, { limit: 2000 });
      counts[t] = rows.length;
    }

    // Cycle status distribution helps a support case ("they say their cycle vanished")
    // without revealing what the cycle is. Labels and peptide keys are NOT returned.
    const cycles = await db.docs.list('cycles', target.id, { limit: 500 });
    const cycleStatus = cycles.reduce(function (acc, x) { acc[x.status] = (acc[x.status] || 0) + 1; return acc; }, {});
    const lastDose = (await db.docs.list('doses', target.id, { limit: 1, orderKey: 'date' }))[0];

    await auth.audit(c.ctx.id, 'admin.user_inspect', 'user', target.id, {
      reason: reason, role: c.ctx.role, returned: 'counts_only'
    }, c.ipHash);

    /* The member finds out. This is the part that keeps the endpoint honest.

       Written straight to the store rather than through notify(), on purpose, for two
       reasons. The body has to quote this particular reason back to the member, and the
       wording in notify.js is templated per kind with no room for that. And notify()
       swallows a failed write and logs it, which is right for a password-change notice and
       wrong here: this notice is the only thing the member ever sees about a staff member
       reading their account, so if it cannot be written the request must fail and the
       counts below must not be returned. Because this line is above the response and is
       not caught, that is exactly what happens.

       The reason text is a member-visible string supplied by staff. It reaches the screen
       through h({text}), which sets textContent, so it renders as characters and not as
       markup. Checked rather than assumed: tracker/core.js:47.

       readAt rather than read, because unread is the absence of readAt everywhere that
       reads this table (api/routes/account.js:234 and :240, and the feed itself). */
    await db.docs.insert('notifications', target.id, {
      kind: 'admin_access',
      title: 'Someone on the Nova team looked at your account',
      body: 'A staff member viewed the summary counts on your account. They could not see your notes, ' +
        'measurements, check-in answers or conversations. Reason given: "' + reason + '"',
      at: new Date().toISOString(),
      readAt: null,
      severity: 'info'
    });

    c.json(200, {
      user: publicUser(target),
      counts: counts,
      cycleStatus: cycleStatus,
      lastDoseDate: lastDose ? lastDose.date : null,
      accountAgeDays: calc.daysBetween(String(target.created_at).slice(0, 10), c.today),
      withheld: ['cycle labels', 'peptide names', 'doses', 'notes', 'measurements', 'check-in answers', 'side-effect text', 'assistant conversations', 'health questionnaire answers'],
      recorded: 'This access has been written to the audit log and the member has been notified in their own notification feed.'
    });
  }, { max: 10, windowMs: 60000 });

  // ------------------------------------------------------------ role change
  route('POST', '/api/admin/users/:id/role', 'admin', async function (c) {
    const role = v.oneOf(c.body.role, 'role', ['member', 'support', 'admin']);
    const reason = v.str(c.body.reason, 'reason', { min: 10, max: 300 });
    const target = await userById(c.params.id);
    if (!target) return c.fail(404, 'not_found', 'No such account.');

    // No self-service on your own role, in either direction. Promoting yourself defeats
    // the point of having roles; demoting yourself is the classic way to lock everyone
    // out of the admin interface at two in the morning.
    if (target.id === c.ctx.id) {
      return c.fail(400, 'self_role_change', 'You cannot change your own role. Ask another admin.');
    }

    // Never leave the system with no admin.
    if (target.role === 'admin' && role !== 'admin') {
      const users = await allUsers();
      const admins = users.filter(function (u) { return u.role === 'admin' && !u.deleted_at; });
      if (admins.length <= 1) {
        return c.fail(409, 'last_admin', 'That is the only admin account left. Promote someone else first.');
      }
    }

    const before = target.role;
    await auth.updateUser(target.id, { role: role });
    await auth.audit(c.ctx.id, 'admin.role_change', 'user', target.id, { from: before, to: role, reason: reason }, c.ipHash);

    // A role change invalidates every session the target holds, so a demotion takes
    // effect immediately rather than at the end of their current session.
    await auth.revokeAllSessions(target.id, null);

    // Direct rather than through notify() for the same reason as the inspect notice above:
    // the body names the two roles involved, and a role change the member is never told
    // about should fail the request rather than be logged and forgotten.
    await db.docs.insert('notifications', target.id, {
      kind: 'account',
      title: 'Your account permissions changed',
      body: 'Your role was changed from ' + before + ' to ' + role + '. You have been signed out of all devices.',
      at: new Date().toISOString(),
      readAt: null,
      severity: 'info'
    });

    c.json(200, { user: publicUser(await userById(target.id)), from: before, to: role });
  }, { max: 10, windowMs: 60000 });

  // ---------------------------------------------------------------- audit
  route('GET', '/api/admin/audit', 'admin', async function (c) {
    const limit = Math.min(Math.max(Number(c.query.limit) || 100, 1), 500);
    const action = v.str(c.query.action, 'action', { optional: true, max: 60 });
    const actor = v.str(c.query.actor, 'actor', { optional: true, max: 64 });
    const rows = await auditRows(limit, { action: action, actor: actor });

    c.json(200, {
      entries: rows.map(function (r) {
        return {
          id: r.id,
          at: r.at,
          actorUserId: r.actor_user_id,
          action: r.action,
          targetType: r.target_type,
          targetId: r.target_id,
          meta: r.meta,
          // Only the hash is stored. The raw address is never written to disk, so it
          // cannot be recovered from here, by anyone, including us.
          ipHash: r.ip_hash
        };
      }),
      note: 'IP addresses are stored only as a keyed hash. The originals are never written down.'
    });
  });

  // Everything an admin has done to member accounts, as one view. Separated out because
  // it is the view that matters most and should not need filtering to find.
  route('GET', '/api/admin/audit/access', 'admin', async function (c) {
    const rows = await auditRows(200, {});
    const accesses = rows.filter(function (r) {
      return String(r.action || '').indexOf('admin.') === 0;
    });
    c.json(200, {
      entries: accesses,
      count: accesses.length,
      inspections: accesses.filter(function (r) { return r.action === 'admin.user_inspect'; }).length,
      denials: accesses.filter(function (r) { return r.action === 'admin.access_denied'; }).length
    });
  });

  // ------------------------------------------------------- data conflicts
  // Contradictions between things the NovaPeptides site already publishes. These are not
  // opinions and they are not bugs in this app: they are two live pages disagreeing about
  // a vial strength, which is how someone ends up drawing twice what they meant to.
  route('GET', '/api/admin/data-conflicts', 'support', async function (c) {
    const conflicts = catalogue.DATA_CONFLICTS.map(function (x) {
      return Object.assign({}, x, {
        // Spelled out so the severity is not just a word. A high-severity conflict here
        // means a user following one published page and calculating from another gets a
        // different amount in the syringe.
        consequence: x.severity === 'high'
          ? 'A user reading one published page and calculating from the other would draw a different amount.'
          : x.severity === 'medium'
            ? 'A user could buy the wrong strength, though the calculator would still be right for the vial they have.'
            : 'Published information is inconsistent. No dosing number is affected.'
      });
    });
    c.json(200, {
      conflicts: conflicts,
      high: conflicts.filter(function (x) { return x.severity === 'high'; }).length,
      resolution: 'Each of these needs a ruling on which published figure is correct. Until then the app uses the pen guide figure for calculations, because that is the number the calculator on the live site already produces.'
    });
  });
};
