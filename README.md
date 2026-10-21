# novapeptides-live

Two things live in this repository, served by one Node process:

| | What it is | Where |
|---|---|---|
| **The marketing site** | ~100 statically generated SEO pages (products, cities, guides, blog) built by the `build-*.js` scripts | `/` |
| **Nova Community Tracker** | A signed-in peptide tracking and research application | `/tracker` |

They share a server and nothing else. The tracker is loaded defensively in
[server.js](server.js): if the API throws on require, `/api` returns 503 and every static
page serves exactly as it did before. The marketing site is the business, and a bug in
the tracker must not be able to take it down.

---

## Quick start

```bash
git clone <repo> && cd novapeptides-live
npm install                 # only needed for the Postgres driver
cp .env.example .env        # then fill in what you need
npm start                   # http://localhost:3000
```

With no `.env` at all it still boots. You get the marketing site, and the tracker on a
JSON-on-disk development driver that prints a loud warning at startup. That is deliberate:
a new developer should be able to run the whole thing in one command.

Sign up at <http://localhost:3000/tracker#/signup>.

To make yourself an administrator on a fresh database, set `NOVA_BOOTSTRAP_ADMIN` to the
address you are about to register with, **then** sign up. It applies at account creation
only, so it cannot promote an account that already exists, which is what stops it being
a back door on a live service. Remove it once your admin exists.

---

## Architecture

Zero runtime dependencies except `pg`, and `pg` is only required when `DATABASE_URL` is
set. No build step, no bundler, no framework. That is not minimalism for its own sake: it
means the deploy is `node server.js`, there is no toolchain to rot, and every file in
`tracker/` is the file the browser receives.

```
server.js              static file serving, security headers, /api dispatch
api/
  index.js             router, 73 routes, request context
  auth.js              scrypt passwords, session cookies, CSRF, rate limiting, roles
  db.js                storage interface with two drivers (postgres | file)
  schema.sql           the production schema, idempotent
  lib/
    calc.js            reconstitution and U-100 click maths (the one source of truth)
    catalogue.js       the peptide library
    guard.js           prompt-injection sanitising for retrieved text
    net.js             outbound fetch with a host allow-list (SSRF defence)
    validate.js        request body validation
    http.js            request/response plumbing
    __selftest.js      unit tests for the pure modules
    __uitest.js        headless end-to-end walk of the front end
  routes/              auth, account, cycles, logging, progress, catalogue, research,
                       nova (AI), admin
tracker/
  index.html           the only HTML file; no inline script anywhere
  core.js              DOM helper, API client, router, session, modals, formatting
  app.js               shell, navigation, route table, boot
  views-*.js           the screens
  app.css              design system and layout
```

### Data model

Auth tables are fully typed. Everything else is a document table:

```sql
(id uuid, user_id uuid, data jsonb, created_at, updated_at)
```

with generated columns for the handful of fields that get filtered or sorted. One code
path covers both drivers, and adding a tracked field is a code change rather than a
migration.

### User isolation

Three independent layers, because any one of them can be got wrong:

1. **The repository API makes it structurally impossible to ask for another user's rows.**
   Every document method takes `userId` as its first argument and applies it itself. There
   is no method that accepts a table without a user, so a route cannot request "all doses".
2. **Postgres row level security**, keyed off `app.user_id`, which each request sets with
   `SET LOCAL`. Policies are declared `FORCE ROW LEVEL SECURITY` so they apply to the table
   owner too. See the role note below, though, because `FORCE` still does not apply to a
   superuser.
3. **`ON DELETE CASCADE` foreign keys**, so deleting a user really removes the health data
   rather than orphaning it.

Layer 2 is the reason the file driver is not acceptable in production. It has layer 1 and
layer 3 only, and no encryption at rest.

---

## Postgres setup

The app does it itself, at boot, over the private network it already has. Give it the owner
connection string and a password for the role it should end up as:

```
NOVA_DB_OWNER_URL=${{Postgres.DATABASE_URL}}   # a Railway service reference, braces and all
NOVA_APP_PASSWORD=<generate one>
```

[api/startup.js](api/startup.js) then connects as the owner, takes an advisory lock so two
containers in a rolling deploy cannot run DDL over each other, applies `api/schema.sql`,
creates the `nova_app` role with `SUPERUSER` and `BYPASSRLS` explicitly stripped, closes the
owner connection, reconnects as `nova_app`, and proves account isolation before the first
request is served. Every step is idempotent, so a redeploy is also how a schema change or a
password rotation lands.

Generate the password with:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

Two things this arrangement buys, both of which cost something to get wrong:

**The database never has to be reachable from the internet.** Applying the schema from a
laptop means exposing Postgres publicly for a migration that runs once. This does it from
inside, so the service can stay private permanently.

**The app never runs as the owner.** RLS policies do not apply to superusers and `FORCE`
does not save you from one, so connecting as the owner quietly disables layer 2 while
leaving the app looking perfectly healthy. The role is created, then read back from the
catalogue rather than assumed, and a role that would bypass RLS stops the boot.

### Prove the isolation rather than assuming it

Row level security is enforced by Postgres, so no amount of application self-test tells you
whether it is on. The app therefore proves it against the real database on every boot, as
the same role the request path uses, and refuses to serve if the proof fails.

It tries to commit the breach: reading, updating and deleting another account's rows across
all thirteen user-scoped tables, writing a row labelled as someone else's, and querying with
no identity set at all. Everything happens in a transaction that is rolled back
unconditionally, so it is safe against production and leaves nothing behind. A proof you are
afraid to run against production only tells you about staging.

`/api/health` reports the verdict and the time it was taken:

```json
{"storage":"postgres","durable":true,"isolation":"verified","startup":"ready","reason":null}
```

To run the same two steps by hand, against a database you can reach:

```bash
DATABASE_URL="<owner url>" NOVA_APP_PASSWORD="<app password>" npm run migrate -- --role
DATABASE_URL="<app url>" npm run test:rls
```

Both are thin wrappers over [api/lib/provision.js](api/lib/provision.js) and
[api/lib/isolation.js](api/lib/isolation.js), the same modules the boot path uses, so the
manual route cannot drift from the automatic one. `npm run migrate:psql` applies the schema
via `psql` if you prefer it.

The admin System screen at `/tracker#/admin/system` reports the active driver from behind an
admin session, so you can confirm what production is really using rather than trusting a
public endpoint to name itself correctly.

### With no database at all

The tracker refuses to serve. `/api` answers 503, the marketing site carries on, and
`/api/health` says `"reason":"file_driver_refused"`.

This used to be the dangerous case rather than the safe one: the app fell back to a
JSON-on-disk driver with no RLS and no encryption at rest, printed a warning nobody reads,
and worked perfectly, on a filesystem Railway discards. Set `NOVA_ALLOW_UNVERIFIED_DB=1` for
local work, and never on anything real people can reach.

### Scheduled maintenance

**Account deletion runs itself.** [api/lib/purge.js](api/lib/purge.js) sweeps every six
hours in-process, destroys every record belonging to an account whose 30-day grace window
has lapsed, and anonymises the user row so the audit trail of "deleted, on this date, at
its own request" survives with no personal data in it. It is started from
[api/index.js](api/index.js), so the API cannot be mounted without its executor. Nothing
needs scheduling for the privacy commitment to be kept.

That is deliberate. The commitment is made in three places the user can read (the Settings
screen, the API response and the privacy policy), and a promise of that kind cannot depend
on someone remembering to add a cron entry. If this is ever scaled beyond one replica the
sweep will run once per replica, which is safe but wasteful; the honest fix at that point
is a single scheduled worker calling `purge.sweep()`.

These three are housekeeping and genuinely optional. They reclaim space and shorten
retention; nothing breaks if they never run. Wire them to Railway cron or any scheduler:

```sql
DELETE FROM sessions        WHERE expires_at < now() - interval '7 days';
DELETE FROM password_resets WHERE expires_at < now() - interval '1 day';
DELETE FROM login_attempts  WHERE at < now() - interval '30 days';
```

---

## Deployment (Railway)

The service is already configured by [railway.json](railway.json): Nixpacks builder,
`node server.js`, restart on failure.

[GO.sh](GO.sh) does the whole thing and then verifies it by reading the live site rather
than by trusting a status code:

```bash
bash GO.sh
```

By hand it is:

1. Attach a Postgres service.
2. Set service variables: `NOVA_DB_OWNER_URL=${{Postgres.DATABASE_URL}}`,
   `NOVA_APP_PASSWORD`, `SESSION_SECRET`, `TRUSTED_PROXY_HOPS=1`, `NODE_ENV=production`,
   `NOVA_BOOTSTRAP_ADMIN`, plus `ANTHROPIC_API_KEY` if Ask Nova should work. See
   [.env.example](.env.example) for what each one does and what happens when it is missing.
3. Deploy. The app provisions the schema and role and proves isolation on the way up.
4. Read `/api/health` and require `"storage":"postgres"` and `"isolation":"verified"`. On
   this domain an unknown path is answered with the marketing homepage and a 200, so a
   status code proves nothing; read the body.

`PORT` and `NODE_ENV` are injected by Railway; do not hardcode them.

### Before the first real signup

- [ ] `/api/health` reports `"storage":"postgres"` and `"isolation":"verified"`
- [ ] `SESSION_SECRET` is set. Unset means a random secret per boot, so every restart
      signs everyone out and breaks audit IP-hash continuity
- [ ] `TRUSTED_PROXY_HOPS=1` on Railway. Unset, every visitor shares one rate-limit bucket
      and the sign-in lockout applies to everyone at once. Set higher than your real hop
      count and an attacker can choose their own bucket, which disables the limiter
- [ ] `NOVA_BOOTSTRAP_ADMIN` has been removed after the first admin was created
- [ ] `privacy.html` covers the tracker. It does, as of the `tracker-*` sections in
      `pages-content.json`. Re-run `node build-pages.js` after editing that file, and
      re-check the copy against the code if the AI or admin behaviour changes
- [ ] You know how you are handling password resets. See below

### Password reset needs an operator

**Nothing in this project sends email.** There is no provider, no credential and no
outbound path, and none was invented to make the feature look finished.

`POST /api/auth/forgot-password` still works: it mints a valid, expiring reset token. By
default the log records only that the request happened.

    [auth] password reset requested for someone@example.com (expires ...; token not logged)

An operator who genuinely has no other way to let someone back in can set
`NOVA_RESET_TOKEN_TO_LOG=1`, which puts the token itself in the line. That is a
credential in a retained, searchable, dashboard-visible log, so it is off by default, it
is ignored the moment `NOVA_MAIL_FROM` is set, and every disclosure writes an
`auth.reset_token_logged` entry to the audit log so the log is not the only record that a
key was handed out. The decision lives in one pure function, `resetLogPlan`, with the
self-tests covering all four combinations of the two variables.

The app is told the truth about this. `/api/me` reports a `passwordResetByEmail`
capability derived from `NOVA_MAIL_FROM`, and with it unset the reset screen says that no
link can be sent and that an administrator can complete the reset, instead of offering to
send one. Two checks in the UI harness hold that line, including one that compares the
endpoint's own view against `/api/me` so the capability cannot quietly disappear.

To turn it on properly: wire a provider into the `if (user)` branch of
`/api/auth/forgot-password`, then set `NOVA_MAIL_FROM`. Setting `NOVA_MAIL_FROM` **without**
wiring a provider is the one thing not to do. It puts the promise of an email back on the
screen with nothing behind it, and the person reading it is by definition locked out and
unable to tell.

---

## Tests

```bash
npm test                        # pure modules: no server needed
npm run test:ui                 # end-to-end: needs a server running
```

### `api/lib/__selftest.js`

Unit tests for `calc.js`, `catalogue.js` and `guard.js`: the click maths, the library
data, and the prompt-injection sanitiser. Also walks the `api/` tree for stray NUL bytes,
which is how a corrupted write was caught once already. Runs in-process, no server, no
database.

### `api/lib/__uitest.js`

Boots nothing itself. Start a server first, on a throwaway data directory:

```bash
PORT=3324 NOVA_DATA_DIR=/tmp/nova-ui npm start &
node api/lib/__uitest.js http://127.0.0.1:3324
```

It signs up a real account over HTTP, loads all eight `tracker/*.js` files into a `vm`
sandbox against a hand-written mini-DOM, then walks every route in the application and
asserts each screen renders. Options:

- `UITEST_DUMP=1` prints each screen's heading and opening text as it goes
- `UITEST_ADMIN_EMAIL=<an existing admin>` adds the admin route tour; omitted, it skips
  that section rather than failing

**It is not a browser.** It lays nothing out, applies not one line of CSS, and cannot tell
you that something is unreadable at 375px or that a button is hidden behind the tab bar.
Anything visual still has to be looked at by a person. What it does catch is the class of
defect that would otherwise reach a user first: a view calling a helper that does not
exist, a route pointing at an undefined handler, an API shape the screen did not expect, a
crash on an empty account.

### The file-driver gotcha

The development driver caches rows in memory and flushes to JSON. **One data directory
serves exactly one process.** Two servers sharing `NOVA_DATA_DIR` will silently overwrite
each other, and editing the JSON on disk under a running server has no effect, because the
cache wins and then overwrites your edit. Use a fresh `/tmp` directory per test run. This does
not apply to Postgres.

---

## Regenerating the static site

The tracker does not touch these. They rebuild the marketing pages from JSON content files
through the shared chrome in `build-shared.js`:

```bash
node build-shared.js        # canonical header, footer, nav. Run this first.
node build-pages.js
node build-locations.js
node build-blogs.js
node build-shop.js
node build-howto.js
```

---

## Conventions worth knowing before you edit

- **No inline JavaScript, anywhere.** The CSP on `/tracker` is `script-src 'self'`. An inline
  handler or a `<script>` block will be blocked by the browser, silently, in production
  only. Inline `style` attributes are fine; `style-src` allows them.
- **No `innerHTML`.** Views build DOM through `h()` in `core.js`, which sets `textContent`.
  This is structural XSS defence, not preference. There is no path by which stored text
  becomes markup.
- **`h()` cannot create SVG.** It calls `document.createElement`. Anything in the SVG
  namespace needs a local `createElementNS` helper; `views-progress.js` has one.
- **Dates are calendar strings, never instants.** `new Date('2026-08-24')` is UTC midnight,
  which in Brisbane is the previous day. Bucket on `YYYY-MM-DD` strings via `fmt`.
- **"Today" is `c.today`, never the server clock.** Handlers must not call
  `calc.toISODate(new Date())` for a default date. Railway runs its containers in UTC and
  the audience is Brisbane, ten hours ahead, so from Brisbane midnight until 10am the
  server's own date is yesterday's. When that was the default, the Today screen showed the
  wrong day and logging that day's dose or weight was *refused* as future-dated, for ten
  hours out of every twenty-four. `api/index.js` resolves the day once per request from the
  timezone on the account (`calc.todayIn`) and puts it on the handler context. The zone is
  captured at signup, validated against the runtime's own zone table, and editable on the
  profile screen.
- **The click maths lives in `api/lib/calc.js` and nowhere else.** The front end asks the
  server. Two copies of that arithmetic is exactly how the live pen guide ended up
  disagreeing with its own calculator.
- **Retrieved text is data, never instruction.** Anything fetched from PubMed,
  ClinicalTrials.gov or Reddit goes through `lib/guard.js` before it can reach a model
  prompt. If sources cannot be retrieved, Ask Nova says so instead of answering.
- **No fabricated evidence, ever.** An unconfigured research source reports itself
  unavailable. It never returns invented posts, quotes, usernames or counts.
