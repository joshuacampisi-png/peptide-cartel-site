// Authentication, sessions and CSRF.
//
// Design notes that matter for review:
//   * Passwords use scrypt from Node's own crypto. No third-party hashing dependency.
//   * The session cookie holds a random 32-byte secret. Only its SHA-256 lands in the
//     database, so a database dump does not yield usable sessions.
//   * CSRF uses the double-submit pattern: a second token is issued per session, sent
//     in a readable cookie, and must be echoed in a header on every state-changing call.
//   * Login is constant-time-ish: an unknown email still pays for a scrypt verification
//     against a dummy hash, so response timing does not reveal which addresses exist.
'use strict';

const crypto = require('crypto');
const db = require('./db');

const SCRYPT_N = 16384;   // ~16 MB of memory per hash. Deliberate cost.
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

const SESSION_COOKIE = 'nova_sid';
const CSRF_COOKIE = 'nova_csrf';
const SESSION_DAYS = 30;
const SESSION_IDLE_DAYS = 14;

// A single secret drives IP address hashing (HMAC pepper). In production it must be
// stable across restarts; without a stable value audit IP hashes from different boots
// cannot be correlated. startup.js provides this from boot_secrets when SESSION_SECRET
// is absent, before the first request is served.
//
// The field is a module-level variable rather than a const so startup.js can call
// setSecret() once, after the owner connection has read or generated the stored value.
// The env-wins contract: if SESSION_SECRET is already in the environment, setSecret is
// never called and the module-load value remains in place.
//
// If neither the env var nor a database is available (file-driver boot), the fallback
// is a random ephemeral value. Requests will be served, but IP-hash continuity across
// restarts is lost. That is stated loudly rather than silently.
/* The source is tracked alongside the value because the operator screen used to infer it
   from process.env, which is now the wrong question to ask. With the secret coming from
   boot_secrets, SESSION_SECRET is absent and the environment check reports NOT SET on a
   deployment whose secret is in fact stable and persisted. An operator reading that would
   go looking for a fault that is not there, or worse, set the variable by hand and be
   handling a credential this design exists to keep away from people. */
let _appSecretSource = 'ephemeral';

let _appSecret = process.env.SESSION_SECRET || null;
if (_appSecret) {
  // Environment wins. Nothing else can override it.
  _appSecretSource = 'environment';
} else {
  // Warn now. startup.js may call setSecret() with a database-backed value before
  // the first request; if it does the ephemeral value is never used. If startup never
  // calls setSecret (file-driver path or no database at all), this ephemeral value
  // is what hashIp will use, and the warning is honest about what that means.
  _appSecret = crypto.randomBytes(32).toString('hex');
  console.warn('[auth] SESSION_SECRET is not set. An ephemeral secret is in use until'
    + ' startup provides a persisted one. If no database is available, IP hash'
    + ' continuity will not survive restarts.');
}

// Set once by startup.js when it has read a persisted secret from boot_secrets. Only
// called when SESSION_SECRET was absent from the environment; the env-wins contract
// means this is never called when the constant is already there.
function setSecret(value) {
  if (typeof value !== 'string' || value.length < 32) {
    throw new Error('setSecret: value must be a string of at least 32 characters');
  }
  _appSecret = value;
  _appSecretSource = 'database';
}

function getSecret() { return _appSecret; }

/* What the operator screen should report, rather than the presence of an env var.

   `stable` is the fact that actually matters: does this secret survive a restart. It is
   true for the environment variable and true for the persisted boot_secrets value, and
   false only when neither was available and a per-boot random value is in use.

   Note what is NOT claimed here. Sessions are database rows with random tokens and are
   not signed with this secret, so losing it does not sign anybody out. The only thing an
   unstable secret costs is that audit IP hashes written before a restart cannot be
   compared with those written after it. The admin screen said otherwise for months. */
function secretStatus() {
  return { stable: _appSecretSource !== 'ephemeral', source: _appSecretSource };
}

// ------------------------------------------------------------------- password

function scrypt(password, salt) {
  return new Promise(function (resolve, reject) {
    crypto.scrypt(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 },
      function (err, key) { if (err) reject(err); else resolve(key); });
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
  if (!N || !r || !p) return false;
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  const key = await new Promise(function (resolve, reject) {
    crypto.scrypt(password, salt, expected.length, { N: N, r: r, p: p, maxmem: 64 * 1024 * 1024 },
      function (err, k) { if (err) reject(err); else resolve(k); });
  }).catch(function () { return null; });
  if (!key) return false;
  return crypto.timingSafeEqual(key, expected);
}

// Pre-computed so an unknown email costs the same as a known one.
let DUMMY_HASH = null;
async function dummyVerify(password) {
  if (!DUMMY_HASH) DUMMY_HASH = await hashPassword(crypto.randomBytes(24).toString('hex'));
  await verifyPassword(password, DUMMY_HASH);
  return false;
}

// ---------------------------------------------------------------------- tokens

function newToken() { return crypto.randomBytes(32).toString('base64url'); }
function sha256(v) { return crypto.createHash('sha256').update(String(v)).digest('hex'); }
function hashIp(ip) { return crypto.createHmac('sha256', getSecret()).update(String(ip)).digest('hex').slice(0, 32); }

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// --------------------------------------------------------------------- cookies

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  raw.split(';').forEach(function (pair) {
    const i = pair.indexOf('=');
    if (i === -1) return;
    const k = pair.slice(0, i).trim();
    const v = pair.slice(i + 1).trim();
    if (k) { try { out[k] = decodeURIComponent(v); } catch (e) { out[k] = v; } }
  });
  return out;
}

function isSecureRequest(req) {
  if (String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https') return true;
  const host = String(req.headers.host || '');
  return !(/^localhost|^127\.0\.0\.1|^\[::1\]/.test(host));
}

function cookie(name, value, req, opts) {
  const o = opts || {};
  const bits = [name + '=' + encodeURIComponent(value), 'Path=/', 'SameSite=Lax'];
  if (o.httpOnly !== false) bits.push('HttpOnly');
  if (isSecureRequest(req)) bits.push('Secure');
  if (o.maxAge !== undefined) bits.push('Max-Age=' + o.maxAge);
  return bits.join('; ');
}

function clearCookie(name, req) {
  return cookie(name, '', req, { maxAge: 0 });
}

// ============================================================= user + session IO
// Both drivers are served by one set of functions so no route needs to know which is
// active. The Postgres path uses parameterised SQL; the file path manipulates arrays.

const isPg = function () { return db.driver === 'postgres'; };

async function findUserByEmail(emailLower) {
  if (isPg()) {
    const rows = await db.query(
      'SELECT * FROM users WHERE email_lower = $1 AND deleted_at IS NULL LIMIT 1', [emailLower]);
    return rows[0] || null;
  }
  return db.raw.rowsOf('users').find(function (u) { return u.email_lower === emailLower && !u.deleted_at; }) || null;
}

// Includes accounts inside the deletion grace window. Only sign-in uses this, and only
// so it can offer the cancellation the user was promised. Everything else must keep using
// findUserByEmail: a scheduled account is gone as far as the rest of the app is concerned.
async function findUserByEmailEvenIfScheduled(emailLower) {
  if (isPg()) {
    const rows = await db.query('SELECT * FROM users WHERE email_lower = $1 LIMIT 1', [emailLower]);
    return rows[0] || null;
  }
  return db.raw.rowsOf('users').find(function (u) { return u.email_lower === emailLower; }) || null;
}

// A scheduled deletion is only cancellable until its purge date. Past that the data is due
// to be destroyed and signing in must not resurrect it.
function withinGraceWindow(user) {
  if (!user || !user.deleted_at) return false;
  if (!user.purge_after) return false;
  return new Date(user.purge_after).getTime() > Date.now();
}

async function cancelScheduledDeletion(userId) {
  await updateUser(userId, { deleted_at: null, purge_after: null });
}

async function findUserById(id) {
  if (isPg()) {
    const rows = await db.query('SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL LIMIT 1', [id]);
    return rows[0] || null;
  }
  return db.raw.rowsOf('users').find(function (u) { return u.id === id && !u.deleted_at; }) || null;
}

// Bootstrapping the first admin. Without this there is no way to get an admin account
// except by hand-editing the database, which on a managed host means opening a psql
// session against production. Set NOVA_BOOTSTRAP_ADMIN to one email address, sign up with
// it, then unset it. It only ever applies at account creation, so leaving it set cannot
// silently re-promote a demoted account.
function bootstrapRole(emailLower) {
  const configured = String(process.env.NOVA_BOOTSTRAP_ADMIN || '').trim().toLowerCase();
  if (!configured || configured !== emailLower) return null;
  console.warn('[auth] NOVA_BOOTSTRAP_ADMIN matched ' + emailLower + '. Creating this account as an admin. Unset the variable now.');
  return 'admin';
}

async function createUser(fields) {
  fields = Object.assign({}, fields, { role: bootstrapRole(fields.emailLower) || fields.role || 'member' });
  if (isPg()) {
    const rows = await db.query(
      'INSERT INTO users (email, email_lower, password_hash, display_name, timezone, role) ' +
      'VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [fields.email, fields.emailLower, fields.passwordHash, fields.displayName, fields.timezone, fields.role || 'member']);
    return rows[0];
  }
  const rows = db.raw.rowsOf('users');
  const now = new Date().toISOString();
  const u = {
    id: crypto.randomUUID(), email: fields.email, email_lower: fields.emailLower,
    password_hash: fields.passwordHash, display_name: fields.displayName,
    timezone: fields.timezone, role: fields.role || 'member', email_verified: false,
    created_at: now, updated_at: now, last_login_at: null, deleted_at: null, purge_after: null
  };
  rows.push(u);
  await db.raw.persist('users');
  return u;
}

async function updateUser(id, patch) {
  if (isPg()) {
    const cols = Object.keys(patch);
    if (!cols.length) return findUserById(id);
    const sets = cols.map(function (c, i) { return c + ' = $' + (i + 2); });
    sets.push('updated_at = now()');
    const rows = await db.query(
      'UPDATE users SET ' + sets.join(', ') + ' WHERE id = $1 RETURNING *',
      [id].concat(cols.map(function (c) { return patch[c]; })));
    return rows[0] || null;
  }
  const u = db.raw.rowsOf('users').find(function (x) { return x.id === id; });
  if (!u) return null;
  Object.assign(u, patch, { updated_at: new Date().toISOString() });
  await db.raw.persist('users');
  return u;
}

async function createSession(userId, req) {
  const token = newToken();
  const csrf = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  const ipH = hashIp(require('./lib/http').clientIp(req));
  if (isPg()) {
    await db.query(
      'INSERT INTO sessions (user_id, token_hash, csrf_hash, user_agent, ip_hash, expires_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [userId, sha256(token), sha256(csrf), ua, ipH, expires]);
  } else {
    const rows = db.raw.rowsOf('sessions');
    const now = new Date().toISOString();
    rows.push({
      id: crypto.randomUUID(), user_id: userId, token_hash: sha256(token), csrf_hash: sha256(csrf),
      user_agent: ua, ip_hash: ipH, created_at: now, last_seen_at: now,
      expires_at: expires.toISOString(), revoked_at: null
    });
    await db.raw.persist('sessions');
  }
  return { token: token, csrf: csrf, expires: expires };
}

async function findSession(token) {
  const h = sha256(token);
  if (isPg()) {
    const rows = await db.query(
      'SELECT * FROM sessions WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() LIMIT 1', [h]);
    return rows[0] || null;
  }
  const now = Date.now();
  return db.raw.rowsOf('sessions').find(function (s) {
    return s.token_hash === h && !s.revoked_at && new Date(s.expires_at).getTime() > now;
  }) || null;
}

async function touchSession(id) {
  if (isPg()) {
    await db.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [id]);
    return;
  }
  const s = db.raw.rowsOf('sessions').find(function (x) { return x.id === id; });
  if (s) { s.last_seen_at = new Date().toISOString(); await db.raw.persist('sessions'); }
}

async function revokeSession(id) {
  if (isPg()) { await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [id]); return; }
  const s = db.raw.rowsOf('sessions').find(function (x) { return x.id === id; });
  if (s) { s.revoked_at = new Date().toISOString(); await db.raw.persist('sessions'); }
}

async function revokeAllSessions(userId, exceptId) {
  if (isPg()) {
    await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id <> $2)',
      [userId, exceptId || null]);
    return;
  }
  db.raw.rowsOf('sessions').forEach(function (s) {
    if (s.user_id === userId && !s.revoked_at && s.id !== exceptId) s.revoked_at = new Date().toISOString();
  });
  await db.raw.persist('sessions');
}

async function listSessions(userId) {
  if (isPg()) {
    return db.query('SELECT id, user_agent, created_at, last_seen_at, expires_at FROM sessions ' +
      'WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY last_seen_at DESC', [userId]);
  }
  const now = Date.now();
  return db.raw.rowsOf('sessions')
    .filter(function (s) { return s.user_id === userId && !s.revoked_at && new Date(s.expires_at).getTime() > now; })
    .map(function (s) { return { id: s.id, user_agent: s.user_agent, created_at: s.created_at, last_seen_at: s.last_seen_at, expires_at: s.expires_at }; });
}

// ---------------------------------------------------------- lockout accounting

async function recordLoginAttempt(emailLower, ipHash, ok) {
  if (isPg()) {
    await db.query('INSERT INTO login_attempts (email_lower, ip_hash, ok) VALUES ($1,$2,$3)', [emailLower, ipHash, ok]);
    return;
  }
  const rows = db.raw.rowsOf('login_attempts');
  rows.push({ id: rows.length + 1, email_lower: emailLower, ip_hash: ipHash, ok: ok, at: new Date().toISOString() });
  if (rows.length > 5000) rows.splice(0, rows.length - 5000);
  await db.raw.persist('login_attempts');
}

// Failures since the last success, within the window. A correct password clears the
// count, so a user who simply mistypes twice then gets it right is not penalised later.
//
// Counted two ways, because counting on the email alone turns the lockout into a weapon
// against the account holder: anyone who knows an address can post eight wrong passwords
// and lock the real owner out, from anywhere, for as long as they care to keep going.
// The lock has to fall on the source doing the guessing, not on the name being guessed.
//
//   fromSource - failures from this client address. This is the one that locks. A guesser
//                is stopped after a handful of tries and the owner, arriving from their
//                own address with an untouched count, signs in normally.
//   fromAnyone - failures against this address from everywhere. Deliberately a much
//                higher bar, because tripping it does deny the real owner. It exists so a
//                genuinely distributed attack still meets a wall; reaching it needs many
//                addresses, each already held to the per-address limit.
async function recentFailures(emailLower, windowMinutes, ipHash) {
  const cutoffISO = new Date(Date.now() - windowMinutes * 60000).toISOString();
  let rows;
  if (isPg()) {
    rows = await db.query(
      'SELECT ok, at, ip_hash FROM login_attempts WHERE email_lower = $1 AND at > $2 ORDER BY at DESC LIMIT 300',
      [emailLower, cutoffISO]);
  } else {
    rows = db.raw.rowsOf('login_attempts')
      .filter(function (r) { return r.email_lower === emailLower && r.at > cutoffISO; })
      .sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 300);
  }

  // Rows are newest first, so leading failures are the ones since the last success.
  function leadingFailures(list) {
    let n = 0;
    for (const r of list) { if (r.ok) break; n++; }
    return n;
  }

  return {
    fromSource: ipHash
      ? leadingFailures(rows.filter(function (r) { return r.ip_hash === ipHash; }))
      : 0,
    fromAnyone: leadingFailures(rows)
  };
}

// -------------------------------------------------------------- password reset

async function createReset(userId) {
  const token = newToken();
  const expires = new Date(Date.now() + 45 * 60000);
  if (isPg()) {
    await db.query('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2,$3)',
      [userId, sha256(token), expires]);
  } else {
    const rows = db.raw.rowsOf('password_resets');
    rows.push({ id: crypto.randomUUID(), user_id: userId, token_hash: sha256(token), created_at: new Date().toISOString(), expires_at: expires.toISOString(), used_at: null });
    await db.raw.persist('password_resets');
  }
  return { token: token, expires: expires };
}

async function consumeReset(token) {
  const h = sha256(token);
  if (isPg()) {
    const rows = await db.query(
      'UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id', [h]);
    return rows[0] ? rows[0].user_id : null;
  }
  const r = db.raw.rowsOf('password_resets').find(function (x) {
    return x.token_hash === h && !x.used_at && new Date(x.expires_at).getTime() > Date.now();
  });
  if (!r) return null;
  r.used_at = new Date().toISOString();
  await db.raw.persist('password_resets');
  return r.user_id;
}

// ----------------------------------------------------------------- audit trail

/* The audit log is read back verbatim by GET /api/admin/audit, so anything put in
   `meta` is visible to every admin without the reason, the notification or the
   count-only discipline that the member-inspection endpoint enforces. It is therefore
   the wrong place for anything about a member's health, and it got used that way once:
   cycle.created carried the peptideKey, which let an admin read off what each member
   was taking.

   Stripping at the write is the check that survives someone adding the eighth audit
   call without having read this. It drops rather than refuses, because an audit entry
   that never gets written because of a stray key is a worse outcome than one written
   without it, and the drop is logged so it is not silent.

   Names, not a shape test. A value-sniffing rule would have to guess, and guessing here
   means either dropping legitimate fields or keeping health data because it did not
   look like health data. */
const META_FORBIDDEN = [
  'peptideKey', 'peptide', 'compound', 'doseMg', 'dose', 'notes', 'note',
  'sideEffects', 'weightKg', 'weight', 'measurements', 'questionnaire', 'answers'
];

function scrubMeta(action, meta) {
  const src = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
  const out = {};
  const dropped = [];
  for (const k of Object.keys(src)) {
    if (META_FORBIDDEN.indexOf(k) !== -1) { dropped.push(k); continue; }
    out[k] = src[k];
  }
  if (dropped.length) {
    console.error('[audit] dropped health fields from ' + action + ' meta: ' + dropped.join(', ') +
      ' (the audit log is admin-readable; see scrubMeta)');
  }
  return out;
}

async function audit(actorUserId, action, targetType, targetId, meta, ipHash) {
  const payload = scrubMeta(action, meta);
  try {
    if (isPg()) {
      await db.query(
        'INSERT INTO audit_log (actor_user_id, action, target_type, target_id, meta, ip_hash) VALUES ($1,$2,$3,$4,$5::jsonb,$6)',
        [actorUserId, action, targetType || null, targetId || null, JSON.stringify(payload), ipHash || null]);
    } else {
      const rows = db.raw.rowsOf('audit_log');
      rows.push({ id: rows.length + 1, actor_user_id: actorUserId, action: action, target_type: targetType || null, target_id: targetId || null, meta: payload, ip_hash: ipHash || null, at: new Date().toISOString() });
      await db.raw.persist('audit_log');
    }
  } catch (e) {
    // An audit write must never break the user's request, but a silent failure would
    // defeat the purpose, so it is loud in the log.
    console.error('[audit] FAILED to record', action, e.message);
  }
}

// =============================================================== request context

// Resolves the caller. Returns null for anonymous. Never throws.
async function currentUser(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  let session;
  try { session = await findSession(token); } catch (e) { console.error('[auth] session lookup failed', e.message); return null; }
  if (!session) return null;

  // Idle timeout on top of absolute expiry.
  const idleMs = Date.now() - new Date(session.last_seen_at).getTime();
  if (idleMs > SESSION_IDLE_DAYS * 86400000) {
    await revokeSession(session.id);
    return null;
  }

  const user = await findUserById(session.user_id);
  if (!user) return null;

  // Only touch once a minute so every request does not become a write.
  if (idleMs > 60000) touchSession(session.id).catch(function () {});

  return {
    id: user.id,
    email: user.email,
    role: user.role,
    displayName: user.display_name,
    timezone: user.timezone,
    emailVerified: user.email_verified,
    createdAt: user.created_at,
    session: { id: session.id, csrfHash: session.csrf_hash, createdAt: session.created_at }
  };
}

// Double-submit CSRF. Required on every method that changes state.
function checkCsrf(req, ctx) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (!ctx) return false;
  const header = req.headers['x-nova-csrf'];
  if (!header || typeof header !== 'string') return false;
  return safeEqual(sha256(header), ctx.session.csrfHash);
}

module.exports = {
  SESSION_COOKIE, CSRF_COOKIE, SESSION_DAYS,
  hashPassword, verifyPassword, dummyVerify,
  newToken, sha256, hashIp, safeEqual, scrubMeta,
  parseCookies, cookie, clearCookie, isSecureRequest,
  findUserByEmail, findUserById, createUser, updateUser,
  findUserByEmailEvenIfScheduled, withinGraceWindow, cancelScheduledDeletion,
  createSession, findSession, revokeSession, revokeAllSessions, listSessions,
  recordLoginAttempt, recentFailures,
  createReset, consumeReset,
  audit, currentUser, checkCsrf,
  // Called once by startup.js when SESSION_SECRET was absent and a database-backed
  // value has been read or generated. Never called when SESSION_SECRET is present.
  setSecret: setSecret,
  // Read by the admin environment panel so it reports whether the secret is stable
  // rather than whether one particular environment variable happens to be set.
  secretStatus: secretStatus
};
