// Storage layer.
//
// Two drivers behind one interface:
//   postgres — used whenever DATABASE_URL is set. This is the production driver.
//   file     — a JSON-on-disk driver for local development so the app boots with no
//              database and no npm install. It is NOT for production and says so loudly
//              at startup.
//
// THE ISOLATION CONTRACT: every document method takes userId as its first argument and
// applies it itself. A route physically cannot ask for "all doses" — there is no method
// that accepts a table without a user. On Postgres this is backed by row level security
// as a second, independent layer (see schema.sql).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DOC_TABLES = [
  'profiles', 'health_answers', 'cycles', 'vials', 'doses', 'checkins', 'measurements',
  'saved_research', 'ai_threads', 'ai_messages', 'achievements', 'reminders', 'notifications'
];

function assertTable(table) {
  // Table names are interpolated into SQL, so they must come from this fixed list and
  // never from anything a request can influence.
  if (DOC_TABLES.indexOf(table) === -1) throw new Error('unknown_table:' + table);
  return table;
}

// The most rows a single list() will return, whatever it is asked for. A ceiling belongs
// here: an unbounded SELECT on a heavy account is a way to take the process down.
const PAGE_MAX = 2000;

/* `rev` is a counter inside every document, bumped by every update, and it exists so that
   a writer can say which version of the row it computed its new value from.

   update() is a blind merge: it writes what it is given over whatever is there now. That
   is right for a patch that does not depend on the current value, and wrong for anything
   that read the row first and computed from it, because between the read and the write
   another request can have changed exactly what was read. Measured on this build, four
   concurrent 1 mg debits against one vial:

     usedMg after   1        (expected 4)

   All four read usedMg 0, all four wrote 1, and three doses of drug vanished from the
   vial ledger. Undercharging is the worse direction of the two: a vial that looks fuller
   than it is projects a run-out date later than the real one, so the first the user hears
   of it is an empty vial on a day the app said they had a week left.

   updateIf() below refuses the write when the row has moved on, and answers null so the
   caller can re-read and recompute. It is a compare-and-set, not a lock: nothing is held
   between the read and the write, so a slow client cannot stall anyone else.

   The counter lives inside `data` rather than being a column, so it needs no migration
   and works identically on both drivers. It rides along into API responses and the data
   export, which is a small amount of noise in return for the write path being provably
   correct; it is also the honest thing for an export to carry, since it says how many
   times a record has been amended.

   updated_at was the obvious alternative and does not work: node-postgres parses
   timestamptz into a JS Date, which is millisecond precision, so the microseconds that
   make now() distinct are gone by the time a caller could echo the value back and every
   comparison would fail. */
const REV_BUMP = "jsonb_build_object('rev', COALESCE((data->>'rev')::bigint, 0) + 1)";
const REV_NOW = "COALESCE((data->>'rev')::bigint, 0)";

/* Every row, by paging, for the callers that are computing a TOTAL rather than showing a
   screenful.

   list() truncates at PAGE_MAX and says nothing about having done so — no cursor, no
   hasMore, no count — so a caller that aggregates over the result cannot tell a complete
   answer from a clipped one. Three did, and each turned into a wrong number rather than a
   missing one, which is the failure mode that never gets reported as a bug:

     the share card    took dates[0] as the first-ever dose, so "days tracking" silently
                       reset to a more recent date once an account passed the cap
     achievements      counted distinct days over a clipped list, so the long-tenure ones
                       became permanently unwinnable at the exact point they were earned
     the cycle panel   summed usedMg over a clipped list and reported LESS drug used than
                       the user had logged

   Twice daily for three years reaches PAGE_MAX, so this is an ordinary heavy user, not a
   hypothetical one.

   Ascending is forced, and that is load-bearing rather than a default. Rows are appended,
   so under ASC a row inserted mid-page-run lands after everything already read: the pages
   already taken stay valid. Under the DESC default a new row lands at position 0 and
   shifts the whole list down by one, so offset paging re-reads a row it has already seen,
   and for a caller that is summing mg that shows up as a dose counted twice. Every
   existing caller aggregates order-independently (Set, filter, reduce), so nothing
   depends on the direction.

   The ceiling is a backstop against an unbounded loop, not a real limit; hitting it is a
   condition to shout about rather than absorb, since past it the numbers go quietly wrong
   again. */
const LIST_ALL_CEILING = 200000;

function makeListAll(docs) {
  return async function listAll(table, userId, opts) {
    const o = Object.assign({}, opts || {});
    o.limit = PAGE_MAX;
    o.ascending = true;
    const out = [];
    for (;;) {
      o.offset = out.length;
      const rows = await docs.list(table, userId, o);
      for (let i = 0; i < rows.length; i++) out.push(rows[i]);
      if (rows.length < PAGE_MAX) break;
      if (out.length >= LIST_ALL_CEILING) {
        console.error('[db] listAll hit the ' + LIST_ALL_CEILING + ' row ceiling on ' +
          table + '; totals computed from this are understated');
        break;
      }
    }
    return out;
  };
}

// ============================================================== postgres driver

/* `source` is either a connection string or a pg configuration object.

   The object form exists because api/startup.js builds the application connection from
   parts rather than by editing the owner URL. Swapping credentials inside a URL string
   looked obviously correct and is not: setting .password on a URL percent-encodes what it
   is given but leaves an existing percent sequence alone, so a password containing "%25"
   round trips as "%25" and pg then decodes it to "%". The app authenticates with a
   different password than the role was created with, and the symptom points everywhere
   except the cause. Passing parts through means there is no encoding layer to get wrong. */
function makePgDriver(source) {
  let Pool;
  try {
    Pool = require('pg').Pool;
  } catch (e) {
    throw new Error(
      'A database is configured but the "pg" package is not installed. Run `npm install` ' +
      'before starting, or unset DATABASE_URL to use the local development driver.'
    );
  }

  const base = typeof source === 'string'
    // Railway's managed Postgres terminates TLS with its own certificate chain.
    ? { connectionString: source, ssl: /localhost|127\.0\.0\.1/.test(source) ? false : { rejectUnauthorized: false } }
    : source;

  const pool = new Pool(Object.assign({
    max: Number(process.env.PGPOOL_MAX || 8),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 8000
  }, base));

  pool.on('error', function (err) {
    console.error('[db] idle client error', err.message);
  });

  async function query(text, params) {
    const r = await pool.query(text, params);
    return r.rows;
  }

  // Runs a callback inside a transaction with app.user_id set, which is what activates
  // the row level security policies.
  async function asUser(userId, fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT set_config($1, $2, true)', ['app.user_id', String(userId)]);
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (e) { /* connection already gone */ }
      throw err;
    } finally {
      client.release();
    }
  }

  const docs = {
    async insert(table, userId, data) {
      assertTable(table);
      return asUser(userId, async function (c) {
        const rows = (await c.query(
          'INSERT INTO ' + table + ' (user_id, data) VALUES ($1, $2::jsonb) RETURNING id, data, created_at, updated_at',
          [userId, JSON.stringify(data)]
        )).rows;
        return shape(rows[0]);
      });
    },

    async list(table, userId, opts) {
      assertTable(table);
      const o = opts || {};
      const params = [userId];
      let sql = 'SELECT id, data, created_at, updated_at FROM ' + table + ' WHERE user_id = $1';
      if (o.where) {
        Object.keys(o.where).forEach(function (k) {
          params.push(k); params.push(String(o.where[k]));
          sql += ' AND data->>$' + (params.length - 1) + ' = $' + params.length;
        });
      }
      if (o.dateKey && (o.from || o.to)) {
        if (o.from) { params.push(o.dateKey); params.push(o.from); sql += ' AND data->>$' + (params.length - 1) + ' >= $' + params.length; }
        if (o.to) { params.push(o.dateKey); params.push(o.to); sql += ' AND data->>$' + (params.length - 1) + ' <= $' + params.length; }
      }
      /* `id` closes the ordering. Without it, rows sharing a created_at (a batch import,
         or simply two writes inside the same millisecond) have no defined order, and an
         undefined order is only harmless until something pages: the same row can then be
         returned on two consecutive pages, or on neither. listAll below depends on this
         being total, so it is not decoration. */
      const dir = o.ascending ? 'ASC' : 'DESC';
      if (o.orderKey) {
        params.push(o.orderKey);
        sql += ' ORDER BY data->>$' + params.length + ' ' + dir + ', created_at ' + dir + ', id ' + dir;
      } else {
        sql += ' ORDER BY created_at ' + dir + ', id ' + dir;
      }
      params.push(Math.min(Number(o.limit) || 500, PAGE_MAX));
      sql += ' LIMIT $' + params.length;
      if (o.offset) { params.push(Math.max(0, Number(o.offset) || 0)); sql += ' OFFSET $' + params.length; }
      return asUser(userId, async function (c) {
        return (await c.query(sql, params)).rows.map(shape);
      });
    },

    async get(table, userId, id) {
      assertTable(table);
      if (!isUuid(id)) return null;
      return asUser(userId, async function (c) {
        const rows = (await c.query(
          'SELECT id, data, created_at, updated_at FROM ' + table + ' WHERE user_id = $1 AND id = $2',
          [userId, id]
        )).rows;
        return rows.length ? shape(rows[0]) : null;
      });
    },

    async update(table, userId, id, patch) {
      assertTable(table);
      if (!isUuid(id)) return null;
      return asUser(userId, async function (c) {
        const rows = (await c.query(
          'UPDATE ' + table + ' SET data = data || $3::jsonb || ' + REV_BUMP + ', updated_at = now() ' +
          'WHERE user_id = $1 AND id = $2 RETURNING id, data, created_at, updated_at',
          [userId, id, JSON.stringify(patch)]
        )).rows;
        return rows.length ? shape(rows[0]) : null;
      });
    },

    /* update(), but only if the row is still on the revision the caller read. Answers the
       updated document, or null when someone else got there first — null is "try again
       from a fresh read", not an error.

       `data` on the right of SET is the row as it was before this statement, so the rev
       test and the rev bump both see the old value. The concurrency guarantee comes from
       Postgres itself: under READ COMMITTED a second UPDATE on the same row blocks on the
       first one's lock, and when it wakes it re-checks this WHERE clause against the row
       the first transaction just wrote. So the loser sees the bumped rev and matches
       nothing. It is one statement, so there is no window inside it to lose. */
    async updateIf(table, userId, id, expectRev, patch) {
      assertTable(table);
      if (!isUuid(id)) return null;
      return asUser(userId, async function (c) {
        const rows = (await c.query(
          'UPDATE ' + table + ' SET data = data || $3::jsonb || ' + REV_BUMP + ', updated_at = now() ' +
          'WHERE user_id = $1 AND id = $2 AND ' + REV_NOW + ' = $4::bigint ' +
          'RETURNING id, data, created_at, updated_at',
          [userId, id, JSON.stringify(patch), Number(expectRev) || 0]
        )).rows;
        return rows.length ? shape(rows[0]) : null;
      });
    },

    async remove(table, userId, id) {
      assertTable(table);
      if (!isUuid(id)) return false;
      return asUser(userId, async function (c) {
        const r = await c.query('DELETE FROM ' + table + ' WHERE user_id = $1 AND id = $2', [userId, id]);
        return r.rowCount > 0;
      });
    },

    // Insert or update by a natural key held inside `data`. Used for the one-per-user
    // profile, the one-per-week check-in and the one-per-day dose.
    async upsert(table, userId, matchKeys, data) {
      assertTable(table);
      const where = {};
      matchKeys.forEach(function (k) { where[k] = data[k]; });
      const found = await docs.list(table, userId, { where: where, limit: 1 });
      if (found.length) return docs.update(table, userId, found[0].id, data);
      return docs.insert(table, userId, data);
    }
  };
  docs.listAll = makeListAll(docs);

  return {
    driver: 'postgres',
    query: query,
    asUser: asUser,
    docs: docs,
    async close() { await pool.end(); },
    async health() {
      const r = await query('SELECT 1 AS ok');
      return r.length === 1;
    }
  };
}

function shape(row) {
  return Object.assign({ id: row.id, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) }, row.data || {});
}
function iso(v) { return v instanceof Date ? v.toISOString() : v; }
function isUuid(v) {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

// =================================================================== file driver

function makeFileDriver(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const cache = new Map();
  let writeChain = Promise.resolve();

  function fileFor(name) { return path.join(dir, name + '.json'); }

  function load(name) {
    if (cache.has(name)) return cache.get(name);
    let value = [];
    try {
      value = JSON.parse(fs.readFileSync(fileFor(name), 'utf8'));
      if (!Array.isArray(value)) value = [];
    } catch (e) { value = []; }
    cache.set(name, value);
    return value;
  }

  /* Serialised through a promise chain so two concurrent requests cannot interleave a
     read-modify-write and lose one of the updates.

     A failed write has to reach the caller. This used to end in .catch(log), which meant
     the rejection died here and the insert resolved normally. Measured on this build with
     the data directory made read-only:

       insert resolved  -> {"id":true,"weightKg":80}     201 to the client
       list() sees      -> ["2026-08-02","2026-08-01"]
       actually on disk -> ["2026-08-01"]

     So the API confirmed a saved measurement, and because the in-memory cache had already
     been mutated by the caller, every subsequent read agreed with it. The row only ceased
     to exist on restart, at which point the user's data had silently rolled back to
     whenever the disk last worked. A user told "Recorded." has stopped keeping their own
     notes; that is the whole point of them trusting it.

     The cache entry is dropped on failure as well as rethrowing, because it is now known
     to disagree with the disk. The next read reloads the last state that actually
     persisted, so the app is wrong-but-consistent rather than confidently wrong.

     writeChain itself is kept resolved. Chaining the rejection would mean one bad write
     rejects every later save forever, turning a transient ENOSPC into a permanently dead
     process. The caller gets `done`, which rejects; the chain gets the swallowed copy,
     which only sequences. */
  function save(name) {
    const done = writeChain.then(function () {
      const tmp = fileFor(name) + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(cache.get(name) || [], null, 2), { mode: 0o600 });
      fs.renameSync(tmp, fileFor(name));
    }).catch(function (e) {
      console.error('[db:file] write failed', name, e.message);
      cache.delete(name);
      throw new Error('storage write failed for ' + name + ': ' + e.message);
    });
    writeChain = done.catch(function () {});
    return done;
  }

  function matches(row, where) {
    if (!where) return true;
    return Object.keys(where).every(function (k) { return String(row.data[k]) === String(where[k]); });
  }

  // The shared body of update and updateIf. `expectRev` null means an unconditional
  // write; a number means only write if the row is still on that revision.
  async function applyPatch(table, userId, id, patch, expectRev) {
    const row = load(table).find(function (r) { return r.user_id === userId && r.id === id; });
    if (!row) return null;
    const rev = Number(row.data.rev || 0);
    if (expectRev !== null && rev !== expectRev) return null;
    Object.assign(row.data, patch);
    // After the patch, so a caller cannot pin or rewind rev by putting it in the patch.
    row.data.rev = rev + 1;
    row.updated_at = new Date().toISOString();
    await save(table);
    return shape(row);
  }

  const docs = {
    async insert(table, userId, data) {
      assertTable(table);
      const rows = load(table);
      const now = new Date().toISOString();
      const row = { id: crypto.randomUUID(), user_id: userId, data: data, created_at: now, updated_at: now };
      rows.push(row);
      await save(table);
      return shape(row);
    },

    async list(table, userId, opts) {
      assertTable(table);
      const o = opts || {};
      let rows = load(table).filter(function (r) { return r.user_id === userId && matches(r, o.where); });
      if (o.dateKey && o.from) rows = rows.filter(function (r) { return String(r.data[o.dateKey]) >= o.from; });
      if (o.dateKey && o.to) rows = rows.filter(function (r) { return String(r.data[o.dateKey]) <= o.to; });
      // Same total ordering as the pg driver, and for the same reason: paging over a
      // partial order can repeat a row or drop one. See the ORDER BY note above.
      const key = o.orderKey;
      rows.sort(function (a, b) {
        const av = key ? String(a.data[key] || '') : a.created_at;
        const bv = key ? String(b.data[key] || '') : b.created_at;
        if (av !== bv) return av < bv ? -1 : 1;
        if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
        return a.id < b.id ? -1 : 1;
      });
      if (!o.ascending) rows.reverse();
      const from = Math.max(0, Number(o.offset) || 0);
      return rows.slice(from, from + Math.min(Number(o.limit) || 500, PAGE_MAX)).map(shape);
    },

    async get(table, userId, id) {
      assertTable(table);
      const row = load(table).find(function (r) { return r.user_id === userId && r.id === id; });
      return row ? shape(row) : null;
    },

    async update(table, userId, id, patch) {
      assertTable(table);
      return applyPatch(table, userId, id, patch, null);
    },

    // See the note on the pg driver's updateIf. The compare and the mutation below both
    // happen before the first await, so on one thread they are atomic with respect to
    // each other: a losing writer cannot slip in between them. That means this driver
    // reproduces the guarantee rather than merely accepting the same arguments, which
    // matters because the file driver is what the tests run against.
    async updateIf(table, userId, id, expectRev, patch) {
      assertTable(table);
      return applyPatch(table, userId, id, patch, Number(expectRev) || 0);
    },

    async remove(table, userId, id) {
      assertTable(table);
      const rows = load(table);
      const i = rows.findIndex(function (r) { return r.user_id === userId && r.id === id; });
      if (i === -1) return false;
      rows.splice(i, 1);
      await save(table);
      return true;
    },

    async upsert(table, userId, matchKeys, data) {
      const where = {};
      matchKeys.forEach(function (k) { where[k] = data[k]; });
      const found = await docs.list(table, userId, { where: where, limit: 1 });
      if (found.length) return docs.update(table, userId, found[0].id, data);
      return docs.insert(table, userId, data);
    }
  };
  docs.listAll = makeListAll(docs);

  // Minimal SQL-shaped shim so the auth module can share one code path. Only the exact
  // statements auth issues are understood; anything else throws rather than silently
  // returning an empty result, which would read as "no such user" and fail open.
  const tables = {
    users: 'users', sessions: 'sessions', password_resets: 'password_resets',
    login_attempts: 'login_attempts', audit_log: 'audit_log'
  };

  function rowsOf(name) { return load(name); }
  function persist(name) { return save(name); }

  return {
    driver: 'file',
    docs: docs,
    raw: { rowsOf: rowsOf, persist: persist, tables: tables },
    async close() { await writeChain; },
    async health() { return true; }
  };
}

// ======================================================================= facade

let impl = null;
// How the live driver came to exist: 'explicit', 'DATABASE_URL' or 'file'. Used only to
// make the guard in init() able to say which one it is refusing to overwrite.
let implSource = null;

/* `opts.config` is a pg configuration object supplied by the caller, used by
   api/startup.js after it has provisioned the least-privileged role and worked out how to
   connect as it. Without it the behaviour is unchanged: DATABASE_URL, or the development
   driver. First call wins, as before, so whoever initialises first decides. That is
   startup.js, which runs before the server accepts a request. */
function init(opts) {
  const explicit = opts && opts.config;
  if (impl) {
    /* An explicit configuration arriving after a driver already exists means something
       initialised storage before startup.js had finished deciding what storage should be,
       and first-call-wins would silently discard the configuration that was chosen.

       That is not hypothetical. Reading db.driver initialises the driver, so a single
       request touching it during the seconds startup.js spends provisioning would create
       the development file driver, and the postgres configuration handed over a moment
       later would be dropped on the floor. The process would then serve every account from
       a JSON file on an ephemeral disk while startup.js correctly reported that it had
       provisioned Postgres and proved isolation on it, because it had: on a connection the
       request path was no longer using.

       Throwing is the point. startup.js turns this into a refusal to serve. */
    if (explicit && implSource !== 'explicit') {
      throw new Error('db.init received an explicit configuration after the ' + implSource +
        ' driver was already created. Storage was initialised before startup finished.');
    }
    return impl;
  }
  const url = process.env.DATABASE_URL;
  implSource = explicit ? 'explicit' : (url ? 'DATABASE_URL' : 'file');
  if (explicit) {
    impl = makePgDriver(explicit);
    console.log('[db] postgres driver active as ' + (explicit.user || 'the configured role'));
  } else if (url) {
    impl = makePgDriver(url);
    console.log('[db] postgres driver active');
  } else {
    /* Outside the project directory, deliberately.

       This used to default to `<project>/.data`, which is inside the directory server.js
       serves as its web root. The store is plain JSON health data — doses, notes, user
       ids — so any deploy running on this driver was one `GET /.data/doses.json` away
       from handing the lot to an unauthenticated stranger, with sessions, CSRF and RLS
       all bypassed at once because none of them are in the static file path.

       server.js now refuses to serve dotfiles, which closes that. This is the second
       lock: a store that is not under the web root cannot be served by a future change to
       the static handler, by a CDN or reverse proxy configured to serve the directory
       directly, or by a deploy that copies the tree somewhere with a plainer file server
       in front of it. It also stops the store being swept up by a deploy that packages
       the project directory.

       NOVA_DATA_DIR still wins, so an operator who wants it somewhere specific says so. */
    const dir = process.env.NOVA_DATA_DIR || path.join(os.tmpdir(), 'nova-tracker-data');
    impl = makeFileDriver(dir);
    console.warn(
      '\n[db] ================================================================\n' +
      '[db]  DEVELOPMENT DRIVER ACTIVE. Data is plain JSON on disk at\n' +
      '[db]  ' + dir + '\n' +
      '[db]  There is no row level security and no encryption at rest.\n' +
      '[db]  Set DATABASE_URL before serving real accounts.\n' +
      '[db] ================================================================\n'
    );
  }
  return impl;
}

function get() { return impl || init(); }

module.exports = {
  init: init,
  get driver() { return get().driver; },
  get docs() { return get().docs; },
  get raw() { return get().raw; },
  query: function (t, p) { return get().query(t, p); },
  asUser: function (u, f) { return get().asUser(u, f); },
  health: function () { return get().health(); },
  close: function () { return get().close(); },
  DOC_TABLES: DOC_TABLES,
  isUuid: isUuid
};
