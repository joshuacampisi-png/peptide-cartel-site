// Owner-held secret store. Reads a named secret from boot_secrets, generating and
// persisting a fresh one when the key is absent.
//
// WHY THIS EXISTS. Two secrets previously required a human to generate, handle, and set
// as Railway service variables: NOVA_APP_PASSWORD (the nova_app role password) and
// SESSION_SECRET (the HMAC key for IP address hashing). Both are internal: no person
// ever needs to read them, and once generated they should not change. A secret that is
// stable across restarts but never requires a human to handle is better than one that
// does either alone.
//
// boot_secrets is an owner-only table. provision.js explicitly revokes all access from
// nova_app immediately after the blanket GRANT, so the application role cannot read or
// write to it even if it tries. The isolation proof in isolation.js asserts this.
//
// The read/write below runs while the advisory lock is held and while the owner
// connection is still open. Two containers racing on a cold deploy are serialised by
// the lock, so only one generates a secret and the other reads the already-stored value.
'use strict';

const crypto = require('crypto');

// Characters that are safe in Postgres identifiers, quoted literals, and password fields.
// 64 hex characters = 256 bits, the usual size for both a role password and an HMAC key.
// That is an arithmetic claim about the size of the keyspace, not an observation, so it is
// not called measured: in this repository "measured" is reserved for behaviour that was
// actually run and watched.
function newSecret() {
  return crypto.randomBytes(32).toString('hex');
}

// Reads the named key from boot_secrets, inserting a fresh random value if absent.
// Returns the stored value. Must be called on an owner connection while the advisory lock
// is held; never called through the application pool.
async function readOrGenerate(client, key) {
  if (!client || typeof client.query !== 'function') {
    throw new Error('readOrGenerate: a connected pg Client is required');
  }
  if (!key || typeof key !== 'string') {
    throw new Error('readOrGenerate: key must be a non-empty string');
  }

  const existing = await client.query(
    'SELECT value FROM boot_secrets WHERE key = $1',
    [key]
  );
  if (existing.rows.length) {
    return existing.rows[0].value;
  }

  const generated = newSecret();

  // INSERT ... ON CONFLICT DO NOTHING handles the unlikely case where two containers
  // both pass the SELECT empty-check inside the same advisory lock window (e.g. after
  // a lock upgrade). The first writer wins; both then do a second SELECT to read the
  // winner's value.
  await client.query(
    'INSERT INTO boot_secrets (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
    [key, generated]
  );

  const readback = await client.query(
    'SELECT value FROM boot_secrets WHERE key = $1',
    [key]
  );
  // The table exists and the row was just written or was already there; this cannot be empty.
  if (!readback.rows.length) {
    throw new Error('boot_secrets write/readback failed for key: ' + key);
  }
  return readback.rows[0].value;
}

module.exports = { readOrGenerate: readOrGenerate };
