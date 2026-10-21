-- Nova Community Tracker — Postgres schema
--
-- Run once against the DATABASE_URL database:
--   psql "$DATABASE_URL" -f api/schema.sql
-- It is idempotent, so re-running it is safe.
--
-- SHAPE: auth tables are fully typed because auth queries them by column. Everything
-- else is a document table (id, user_id, created_at, updated_at, data jsonb) with
-- generated columns for the few fields we filter or sort on. That keeps one code path
-- across the Postgres and the local dev driver, and it means adding a tracked field is
-- a code change rather than a migration.
--
-- ISOLATION: user_id scoping is enforced in THREE independent places.
--   1. Every repository method takes userId as its first argument and injects it.
--   2. Row level security policies below, keyed off the app.user_id session setting.
--   3. A foreign key with ON DELETE CASCADE so deleting a user really removes the rows.
-- Any one of those failing still leaves two more. That is the point.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------- users / auth

CREATE TABLE IF NOT EXISTS users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email           text NOT NULL,
  email_lower     text NOT NULL,
  password_hash   text NOT NULL,          -- scrypt, format: scrypt$N$r$p$salt$hash
  display_name    text,
  role            text NOT NULL DEFAULT 'member',   -- member | support | admin
  timezone        text NOT NULL DEFAULT 'Australia/Brisbane',
  email_verified  boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  last_login_at   timestamptz,
  -- Soft delete is a 30 day grace window. The hard delete job below removes the row,
  -- and the cascades remove every piece of health data with it.
  deleted_at      timestamptz,
  purge_after     timestamptz
);

-- Case-insensitive uniqueness, and only among live accounts so a deleted address can
-- be reused after the grace window.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_live_idx
  ON users (email_lower) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Only the SHA-256 of the session secret is stored. A database dump does not hand
  -- the attacker a set of live sessions.
  token_hash   text NOT NULL UNIQUE,
  csrf_hash    text NOT NULL,
  user_agent   text,
  ip_hash      text,                      -- salted hash, never the raw address
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS password_resets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX IF NOT EXISTS password_resets_user_idx ON password_resets (user_id);

-- Failed login tracking, so lockout survives a process restart.
CREATE TABLE IF NOT EXISTS login_attempts (
  id          bigserial PRIMARY KEY,
  email_lower text NOT NULL,
  ip_hash     text,
  ok          boolean NOT NULL,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_email_idx ON login_attempts (email_lower, at DESC);

-- ------------------------------------------------------------ document tables

-- Every collection has the same shape. `data` holds the record; generated columns
-- expose the handful of fields that need an index.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles',        -- one per user: goals, experience, consent
    'health_answers',  -- optional questionnaire responses
    'cycles',          -- a peptide being tracked over a date range
    'vials',           -- physical vial: reconstitution + remaining amount
    'doses',           -- a single logged administration
    'checkins',        -- weekly subjective check-in
    'measurements',    -- weight / waist / other objective numbers
    'saved_research',  -- bookmarked citations
    'ai_threads',      -- Ask Nova conversations
    'ai_messages',
    'achievements',
    'reminders',
    'notifications'
  ]
  LOOP
    EXECUTE format($f$
      CREATE TABLE IF NOT EXISTS %I (
        id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        data       jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    $f$, t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (user_id, created_at DESC);', t || '_user_idx', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I USING gin (data jsonb_path_ops);', t || '_data_idx', t);
  END LOOP;
END $$;

-- One profile per user, enforced rather than assumed.
CREATE UNIQUE INDEX IF NOT EXISTS profiles_one_per_user ON profiles (user_id);

-- A dose belongs to a calendar day for a cycle. The unique index is what makes double
-- logging impossible even if two devices submit at the same moment.
CREATE UNIQUE INDEX IF NOT EXISTS doses_unique_day
  ON doses (user_id, (data->>'cycleId'), (data->>'date'), (data->>'slot'));
CREATE INDEX IF NOT EXISTS doses_date_idx ON doses (user_id, (data->>'date') DESC);
CREATE INDEX IF NOT EXISTS measurements_date_idx ON measurements (user_id, (data->>'date') DESC);
CREATE UNIQUE INDEX IF NOT EXISTS checkins_unique_week ON checkins (user_id, (data->>'weekStart'));
CREATE UNIQUE INDEX IF NOT EXISTS achievements_unique ON achievements (user_id, (data->>'key'));
CREATE INDEX IF NOT EXISTS cycles_status_idx ON cycles (user_id, (data->>'status'));
CREATE INDEX IF NOT EXISTS ai_messages_thread_idx ON ai_messages (user_id, (data->>'threadId'), created_at);

-- ----------------------------------------------------------- boot secrets

-- Self-provisioned secrets (app password, session secret). The owner writes these
-- during boot; the application role is explicitly denied all access after the blanket
-- GRANT in provision.js. See api/lib/secrets.js for the read/write logic.
--
-- One row per key: 'app_password' and 'session_secret'. The value is the secret
-- itself; secrets.js generates a fresh crypto-random value when the key is absent.
--
-- This table intentionally has no RLS and no foreign key. It is owner-only by
-- privilege denial, not by policy.
CREATE TABLE IF NOT EXISTS boot_secrets (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- audit trail

-- Admin access to member data is logged. This table is append only by convention and
-- is NOT user-scoped, because it records who looked at whom.
CREATE TABLE IF NOT EXISTS audit_log (
  id            bigserial PRIMARY KEY,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action        text NOT NULL,
  target_type   text,
  target_id     text,
  meta          jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_hash       text,
  at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_log_actor_idx ON audit_log (actor_user_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_log_target_idx ON audit_log (target_type, target_id, at DESC);

-- ------------------------------------------------------------ row level security

-- The application connects as a role that is NOT the table owner and NOT superuser, so
-- these policies actually bite. Create it once:
--
--   CREATE ROLE nova_app LOGIN PASSWORD '...';
--   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nova_app;
--   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nova_app;
--
-- and point DATABASE_URL at it. Every request sets `SET LOCAL app.user_id = '<uuid>'`
-- inside its transaction, so a query that forgets its WHERE clause returns nothing
-- rather than everything.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles','health_answers','cycles','vials','doses','checkins','measurements',
    'saved_research','ai_threads','ai_messages','achievements','reminders','notifications'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I;', t || '_owner', t);
    EXECUTE format($p$
      CREATE POLICY %I ON %I
        USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
        WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
    $p$, t || '_owner', t);
  END LOOP;
END $$;

-- Sessions are read during authentication, before app.user_id can be known, so they are
-- protected by the token hash lookup rather than by RLS.

-- ------------------------------------------------------------------ maintenance

-- Run on a schedule (Railway cron or an external scheduler):
--   DELETE FROM sessions WHERE expires_at < now() - interval '7 days';
--   DELETE FROM password_resets WHERE expires_at < now() - interval '1 day';
--   DELETE FROM login_attempts WHERE at < now() - interval '30 days';
--   DELETE FROM users WHERE purge_after IS NOT NULL AND purge_after < now();
-- The last one is the hard delete. Cascades take every health record with it.
