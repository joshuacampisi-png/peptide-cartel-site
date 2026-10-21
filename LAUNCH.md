# Launch runbook

The tracker shares one Node process with the marketing site. `server.js` loads `./api`
inside a try/catch, so a tracker failure returns 503 on `/api` and leaves the static pages
serving normally. Deploying the tracker cannot take the website down.

## One command

```bash
bash ~/Desktop/novapeptides-live/GO.sh
```

That is the whole launch. It is safe to run again as many times as you like, and it will
not tell you it worked until the live site has answered for itself.

If the Postgres service is not attached yet, do that first and then run the line above:

```bash
cd ~/Desktop/novapeptides-live
railway add --database postgres
```

**There is no dashboard step.** This runbook used to ask you to switch on Public Networking
for the Postgres service. That existed only because the schema was applied from this laptop,
and a laptop cannot resolve `postgres.railway.internal`, so the database had to be exposed
to the internet for a migration that runs once. The app applies its own schema now, over the
private network it already has, so the database should stay unreachable from outside
Railway.

The rest of this file is what that command does and why, for when it stops partway.

---

## The failure this design exists to prevent

Deploying without a database used to look like a success. The app did not crash and did not
refuse to start. It fell back to a JSON-on-disk development driver, printed a warning into
the boot log that nobody reads, and worked perfectly.

That driver writes under the system temp directory, and Railway's filesystem is ephemeral.
So members sign up, log doses for a week, fill in check-ins, and then the container restarts
on Railway's own schedule and all of it is gone. No error, no warning to them, just empty
accounts. It also has no row level security and no encryption at rest, which is the wrong
footing for health data.

The app now refuses. With no database configured it serves the website and answers 503 on
every tracker endpoint, so the failure is loud on the first request instead of silent until
the first restart. The development driver is still there for local work, and only runs if
`NOVA_ALLOW_UNVERIFIED_DB=1` is set deliberately.

---

## What is live right now, before any of this

Measured on 25 August 2026, not assumed:

**`www.novapeptidesaustralia.com` is running a build from before the tracker existed.**
`/tracker/` and `/api/health` both serve the marketing homepage with a 200, and
`/package.json` and `/server.js` return 200 with their contents. Serving the server source
is a real hole and this deploy closes it: the current `server.js` refuses source paths,
dotfiles and the data directory, which is the change that made `.data/doses.json`
unreachable from the web. So the deploy is not only the tracker going live, it is that fix
going live.

**`www.novapeptides.com.au` is a parked registrar page.** It answers with 114 bytes of
JavaScript that sends the browser to a GoDaddy lander. It does not reach this server, so the
redirect in `server.js` for that host is not what is sending people to
novapeptidesaustralia.com, and is not running at all. That domain is the one leaving with
the sale, so a parking page is a reasonable place for it to end up. It is recorded here only
because an older version of this step assumed the redirect was live, and anyone checking the
launch on that address will see a lander rather than the tracker.

---

## What GO.sh sets

Six variables on the `novapeptides` service, plus one it deliberately clears. Only the
first is genuinely required; the two secrets provision themselves when left unset.

| Variable | Unset means |
|---|---|
| `NOVA_DB_OWNER_URL` | No database. The tracker refuses to serve and the website carries on. |
| `NOVA_APP_PASSWORD` | Nothing breaks. The boot generates a strong random password, stores it in the owner-only `boot_secrets` table and reads it back on every later boot. Set it only if you want to choose the value yourself, in which case it must be at least 16 characters or the boot refuses. |
| `SESSION_SECRET` | Nothing breaks, for the same reason: the boot reads or generates a stable value from `boot_secrets`. Members are not signed out either way, because sessions are database rows and do not depend on this secret. It keys the audit log's IP hashes, so the only cost of an unstable value would be that hashes either side of a restart cannot be compared. |
| `TRUSTED_PROXY_HOPS` | Every visitor shares one rate-limit bucket behind Railway's proxy, so ordinary traffic trips the limiter and a sign-in lockout hits everybody at once. |
| `NODE_ENV` | Looser cookie flags. |
| `NOVA_BOOTSTRAP_ADMIN` | No way to create the first admin on an empty database. |

`NOVA_DB_OWNER_URL` is set to the Railway service reference `${{Postgres.DATABASE_URL}}`,
not to a copied secret. Railway resolves it at deploy time, so the owner password is never
read onto this laptop and never lands in a shell history.

Only `NOVA_DB_OWNER_URL` is genuinely required. `NOVA_APP_PASSWORD` and `SESSION_SECRET`
are set by GO.sh because a value chosen on this laptop is one fewer thing to reason about
during a launch, but a deployment that omits both boots identically and provisions its own.
That matters when somebody other than GO.sh is doing the setting: a Railway reference is
not a credential, so it can be pasted into a dashboard field, and the two secrets never
need to be handled by a person at all.

`DATABASE_URL` is cleared so exactly one variable names the database. It is treated the
same way as `NOVA_DB_OWNER_URL` when it is the only one present, which is what makes
Railway's one-click Postgres reference sufficient on its own. `NOVA_DB_OWNER_URL` wins if
both are set.

The secrets are written to `~/.nova-launch-secrets` so a second run reuses them, because
regenerating the database password on a run whose deploy then failed would leave the stored
role and the service variable disagreeing.

## What the app does at boot

`api/startup.js`, before it will serve a single tracker request:

1. Connects as the owner, retrying for up to 90 seconds, because a fresh Postgres service
   is not always accepting connections at the moment the app first asks.
2. Takes a session-level advisory lock, so two containers in a rolling deploy cannot run
   DDL over each other. Without it the loser crash-loops on `tuple concurrently updated`.
3. Applies `api/schema.sql`.
4. Creates the `nova_app` role with `SUPERUSER` and `BYPASSRLS` explicitly stripped, and
   reads the result back from the catalogue rather than assuming the statement worked.
5. Closes the owner connection before anything is served.
6. Reconnects as `nova_app` and proves account isolation against the real database: reading,
   updating and deleting another account's rows across all thirteen user-scoped tables,
   writing a row labelled as someone else's, querying with no identity set, and confirming
   that the application role cannot read the owner-only `boot_secrets` table. All inside a
   transaction that is rolled back unconditionally. Eleven checks in total.

Only then does it answer. If any step fails, `/api/health` reports a fixed reason and every
other endpoint answers 503.

**A line in the log you may see, and which is not a problem:**

```
[startup] database does not offer TLS. Continuing without it: postgres.railway.internal
          is on the private network and is not reachable from the internet.
```

Some Railway Postgres images answer the TLS request with a flat no. The app asks for TLS
first, every time, and drops the requirement only when the server has said outright that it
does not speak it and the host is one that cannot be reached from the internet. A public
hostname is never downgraded; it is allowed to fail instead, because a downgrade there would
put the database password on the wire. Without this the boot would spend its whole retry
budget and then report `connect_failed` against a database that was healthy throughout.

**Why it drops to `nova_app` rather than staying the owner:** RLS does not apply to
superusers and `FORCE` does not save you from one. Running the app as the owner turns every
isolation guarantee off while the app looks completely healthy.

## Verify before telling anyone

`GO.sh` does this itself and refuses to report success unless it passes. By hand:

```bash
curl -s https://www.novapeptidesaustralia.com/api/health
curl -s https://www.novapeptidesaustralia.com/tracker/ | grep -o '<title>[^<]*'
```

Expected:

```
{"ok":true,"storage":"postgres","durable":true,"isolation":"verified", ...,"startup":"ready","reason":null,...}
<title>Tracker · NovaPeptides
```

Read the body, not the status code. This step used to say "both should be 200", and both
were 200 before the tracker had ever been deployed at all: an unknown path on that domain is
answered with the marketing homepage, so `/api/health` returned HTML with a 200 and the
check reported a pass against a build with no tracker in it. That is why both commands read
what came back, and why the second asks for the title rather than the status.

What the wrong answers mean:

| What comes back | What it means |
|---|---|
| HTML, or anything that is not JSON | This build is not deployed. The API router is not answering and the static catch-all took the request. |
| `{"error":"api_unavailable"}` | The tracker failed to load and the website is serving normally, exactly as designed. The reason is in the boot log. |
| `"startup":"pending"` | Still provisioning. Give it a minute; a cold Postgres service can take a while to accept the first connection. |
| `"storage":"file"` | **Stop.** The development driver is live, which on Railway means `NOVA_ALLOW_UNVERIFIED_DB` has been set on the service. Take it off. |
| `"isolation":"failed"` or anything other than `verified` | **Do not invite anyone.** One account could read another's health data. |

The `reason` field is a fixed classification, never an error string, so it can be shown
without leaking the connection string. What each one means:

| `reason` | Fix |
|---|---|
| `unresolved_reference` | Railway could not resolve `${{Postgres.DATABASE_URL}}`, which means the Postgres service is not called `Postgres`. Run `NOVA_PG_SERVICE=<real name> bash GO.sh`. |
| `invalid_owner_url` | The value is not a Postgres URL. |
| `no_owner_password` | `NOVA_APP_PASSWORD` was set but is shorter than 16 characters. Leaving it unset is fine and is the normal case; the boot then provisions its own. |
| `connect_failed` | The app could not reach the database. Check the Postgres service is running. |
| `schema_failed` | The schema did not apply. Detail is in `railway logs`, deliberately not in the response. |
| `role_unsafe` | The `nova_app` role would bypass RLS. Do not launch on that database. |
| `isolation_failed` | The isolation proof failed. Do not launch on that database. |
| `file_driver_refused` | No database is configured at all. |

Then sign in as the bootstrap admin and open `/tracker#/admin/system`, which reports the
same driver from behind an admin session. The two are compared in the test suite for the
obvious reason: a public endpoint that names the driver could name the wrong one.

## Remove the bootstrap admin

Once your admin account exists:

```bash
railway variables --service novapeptides --set "NOVA_BOOTSTRAP_ADMIN="
```

Left set, anyone who signs up with that address becomes an administrator.

## Doing the provisioning by hand

Not needed for launch, and it requires the database to be reachable from wherever you run
it, which on Railway means turning on Public Networking. Both commands run the same code the
boot path uses, so they cannot drift from it.

```bash
DATABASE_URL="<owner url>" NOVA_APP_PASSWORD="<app password>" npm run migrate -- --role
DATABASE_URL="postgres://nova_app:<app password>@<host>:<port>/<db>" npm run test:rls
```

---

## Backup and restore

Read this before the first member signs up, not after.

The database is the only copy of every dose logged, every measurement, every check-in answer
and every note a member has written. None of it exists anywhere else in the business, none of
it can be reconstructed from a Shopify order or a WhatsApp thread, and a member who loses six
months of a cycle log has lost something they cannot re-enter. That makes losing the database
a different kind of incident from losing a website.

Nothing here is automatic. There is no scheduled job in this repo that takes a backup, and
saying so plainly is the point of this section: a runbook that implies a backup exists is
worse than one that admits there is none, because the first one gets believed.

**Railway's own backups are not a plan on their own.** Railway takes volume snapshots on paid
plans. Check which plan the project is actually on before relying on that, and note that a
snapshot restores the whole volume, not one member's rows, so it is the wrong tool for "a
member deleted something by mistake" and the right tool for "the database is gone".

### Take one

Needs Public Networking switched on for the Postgres service, and the public connection
string rather than the internal one. `postgres.railway.internal` is not reachable from here.

```bash
pg_dump "$(railway variables --service Postgres --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).DATABASE_PUBLIC_URL))')" \
  --format=custom --no-owner --no-privileges \
  --file="nova-$(date +%Y%m%d-%H%M).dump"
```

`--no-owner` and `--no-privileges` matter. The dump is taken as the Railway owner role, and
without those flags a restore tries to reassign ownership to a role the target database may
not have, which fails halfway through and leaves a partial schema behind.

The file that comes out is a complete copy of the community's health records in plain form.
Treat it exactly as you would treat the database: encrypted disk, not a shared Drive folder,
not an email attachment, and deleted when it is superseded rather than left in Downloads.

### Put one back

```bash
pg_restore --clean --if-exists --no-owner --no-privileges \
  --dbname="<owner connection string>" nova-20260826-1400.dump
```

Then restart the service. The app re-runs its own provisioning on boot, so the `nova_app`
role, the row level security policies and the FORCE flags are reapplied from `api/schema.sql`
rather than depending on whether the dump carried them.

Two things that are expected after a restore and are not faults. Everyone is signed out,
because the `sessions` table went back to whatever it held at dump time and the tokens in
people's browsers no longer match. And anything written between the dump and the failure is
gone, which is the whole argument for how often you take one.

### The drill

A backup that has never been restored is not a backup, it is a file. Once, before launch and
then after any schema change, restore a dump into a scratch database and boot the app against
it:

```bash
createdb nova_restore_test
pg_restore --clean --if-exists --no-owner --no-privileges --dbname="postgres:///nova_restore_test" nova-*.dump
NOVA_DB_OWNER_URL="postgres:///nova_restore_test" NOVA_APP_PASSWORD="<any 32+ chars>" \
  SESSION_SECRET="<any 64 hex>" PORT=3410 node server.js
```

A good restore prints `[db] postgres driver active as nova_app` and then
`[startup] isolation proved on the live database`. If the second line is missing the data came
back but the isolation did not, and that is a database nobody should be served from. Drop the
scratch database afterwards.

This drill has been run, on 26 August 2026, against a Postgres 16 database holding 45 accounts
and 644 logged doses. Every command above is copied from that run rather than written from
memory. The restored database reported the same 45 accounts and the same 644 doses, and the
app booted against it with both lines present. Two things worth knowing that only showed up by
doing it: `pg_restore` prints nothing at all on success, so silence is the good outcome and
not a sign it did nothing; and the boot reapplied the schema and reprovisioned the role on the
restored database by itself, which is why the restore command does not need to carry roles or
policies.

### On the file driver there is nothing to back up

If `/api/health` says `"storage":"file"` the data lives in JSON files under `NOVA_DATA_DIR`,
and on Vercel that path is `/tmp`, which is per instance and disappears without warning. There
is no backup procedure for that arrangement because there is nothing durable to copy. This is
the same fact the boot gate is built around: the file driver is refused at startup unless
`NOVA_ALLOW_UNVERIFIED_DB=1` is set, and that override exists for demos, not for members.

---

## Known, and deliberately not blocking

**The provisioning path has been proved on a real Postgres.** This paragraph used to say the
opposite, because when it was written there was no local database here. There is now: the
schema step, the role provisioning, the drop to `nova_app` and the isolation proof have all
run end to end against Postgres 16, and the boot log reports `tables: 19, row level security
enabled and FORCEd on 13 of them`, `role nova_app confirmed: not a superuser, cannot bypass
row level security`, and `isolation proved on the live database: 11 checks passed, transaction
rolled back`. The self-provisioning path has been proved the same way, on a database created
empty for the purpose: with only `NOVA_DB_OWNER_URL` set, the boot logs `app password read
from boot_secrets (self-provisioned)` and `session secret read from boot_secrets
(self-provisioned)`, `/api/health` answers `"isolation":"verified"`, and `psql` confirms
`has_table_privilege('nova_app','boot_secrets','SELECT')` is false. The failure branches are
still covered too: seven spawned servers for no database, an unresolved service reference, a
malformed URL, a short password and a dead host, each asserting that the marketing site still
serves and that no part of the connection string reaches the response. `GO.sh` still reads `/api/health` after a
deploy and still refuses to declare a launch without `"storage":"postgres"` and
`"isolation":"verified"`, because proving it here proves the code, not the deployment.

**Password resets send no email.** Nothing in this project is wired to a mail provider.
`/api/auth/forgot-password` mints a valid token and tells the member plainly that no link is
coming, rather than promising an email nobody will send. In a community launch some people
will forget passwords and each one is a manual job for you. `NOVA_RESET_TOKEN_TO_LOG=1`
exists for exactly that, but it writes a live credential into a retained log, so turn it on
deliberately, get the member back in, and turn it off again.

Wiring a provider and setting `NOVA_MAIL_FROM` is the better fix and is the first thing to
do after launch.

**Ask Nova is off.** Without `ANTHROPIC_API_KEY` it reports itself unavailable rather than
inventing answers. Every other feature works.

**Accessibility is partly done, and the rest is written down rather than counted.** The
runbook used to say "six open items", which nobody reading it could check. What is actually
true:

Closed, each with a test that fails if the fix is reverted:

- Focus no longer falls to the top of the page when a dialog closes after saving. It used
  to, because the button that opened the dialog no longer exists by then, and focusing a
  node that is not in the document does nothing and reports nothing.
- A rejected sign-in is now spoken, not only drawn. The error block was built hidden then
  filled then revealed, which is not a live region, and `role="alert"` on it did nothing.
- Controls have a boundary above 3:1. Every text field, secondary button, choice card and
  the composer drew its edge at 1.33:1. The colour rules are now asserted in `npm test`
  rather than described in a comment, which is how the old number stayed wrong.

Open, deliberately:

- **The same hidden-then-revealed pattern is still on about 22 other notices.** The auth
  screens were done because they are the front door and the harness covers them. The rest is
  a mechanical repeat using the `showNotice()` helper in `tracker/views-auth.js`, and it was
  not worth doing to 22 error paths in the hours before a launch.
- **Toasts dismiss themselves after 3.4 seconds and do not pause on hover.** Anyone who
  reads slowly can lose a message. They are announced separately, so nothing is only in the
  toast.

**No real screen-reader testing has been done.** Everything above was verified in code, in
the harness and in a browser. That is not the same as VoiceOver or NVDA, and I am not
claiming it is. This is the honest gap at launch.
