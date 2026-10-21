#!/usr/bin/env bash
#
#   bash ~/Desktop/novapeptides-live/GO.sh
#
# One command. Safe to run as many times as you like.
#
# It sets four variables on the Railway service, deploys, and then refuses to tell you it
# worked until the live site has answered three questions for itself: is this build the
# tracker, is it on a real database, and can one member read another member's health data.
#
# NONE OF THE FOUR IS A SECRET. This script used to generate a database password and an HMAC
# key, keep them in a file in your home directory, and paste them into Railway. The app now
# generates both itself during boot, while it still holds the owner connection, and stores
# them in an owner-only table that the application role is explicitly revoked from reading.
# Nobody needs to read either value, so nobody should have to handle either value.
#
# THERE IS NO LONGER A DASHBOARD STEP. This used to need Public Networking switched on for
# the Postgres service, because the schema was applied from a laptop and a laptop cannot
# reach postgres.railway.internal. The app applies its own schema now, over the private
# network it already has, and creates the restricted role it then drops to. So nothing here
# needs the database to be reachable from the internet, and it should stay unreachable.
#
# Nothing here deletes anything. The schema step is idempotent. The isolation test runs in a
# transaction that is always rolled back.

set -uo pipefail

REPO="$HOME/Desktop/novapeptides-live"
APP_PROJECT="${NOVA_PROJECT:-novapeptides}"
APP_SERVICE="novapeptides"
PG_SERVICE="${NOVA_PG_SERVICE:-Postgres}"
SITE="https://www.novapeptidesaustralia.com"

cd "$REPO" || { echo "Cannot find $REPO"; exit 1; }

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '   %s\n' "$*"; }
die()  { printf '\n\033[31mSTOPPED: %s\033[0m\n\n' "$*" >&2; exit 1; }

# The exit code is not the check, and that is not a theory. Run from ~/Desktop instead of
# from this repository, the same command answers
#
#     Project:         Desktop
#     Service:         None
#
# and still exits 0. The old line here was exactly that exit code, so it passed. What the
# script does a few steps below is `railway up` with no --service, which pushes whatever is
# in this folder into whatever happens to be linked, and there are nine projects on this
# account. So the names are read, not the exit status.
say "Checking Railway"
STATUS="$(railway status 2>&1)"
case "$STATUS" in
  *'Project:'*) : ;;
  *) die "railway is not linked here. Run:  cd $REPO && railway link" ;;
esac

LINKED_PROJECT="$(printf '%s\n' "$STATUS" | awk -F': *' '/^Project:/ {print $2; exit}')"
# When nothing is linked the CLI prints "    Service:         None" in the slot where the
# service name would otherwise be, so a naive $1 reports the linked service as "Service:".
LINKED_SERVICE="$(printf '%s\n' "$STATUS" | awk '/^Linked service/ {f=1; next}
  f && NF { if ($1 == "Service:") print ""; else print $1; exit }')"

[ "$LINKED_PROJECT" = "$APP_PROJECT" ] || die "this folder is linked to the Railway project
   '$LINKED_PROJECT', not '$APP_PROJECT'. Deploying now would push the peptide tracker into
   a different application. Fix it with:  cd $REPO && railway link"

[ "$LINKED_SERVICE" = "$APP_SERVICE" ] || die "the linked service is '${LINKED_SERVICE:-none}',
   not '$APP_SERVICE'. Fix it with:  cd $REPO && railway service"

# Checked here rather than discovered five minutes from now. NOVA_DB_OWNER_URL is set to the
# reference ${{...}} below, and if no service by that name exists Railway hands the app the
# literal braces. The app is careful enough to report that as unresolved_reference rather
# than to run without a database, but it costs a whole deploy to find out.
case "$STATUS" in
  *"- $PG_SERVICE:"*) : ;;
  *) die "there is no database service called '$PG_SERVICE' in this project, so the
   reference this script is about to set would never resolve. What is actually there:
$(printf '%s\n' "$STATUS" | sed -n '/Databases/,$p' | sed 's/^/  /')
   Run again naming the real one:  NOVA_PG_SERVICE=<name> bash $REPO/GO.sh" ;;
esac

note "project $LINKED_PROJECT, service $LINKED_SERVICE, database $PG_SERVICE"

# ------------------------------------------------------------------------------- secrets
# There is no secrets step any more, and the absence is the point.
#
# What stood here generated a 48 byte HMAC key and a 24 byte database password, wrote both to
# ~/.nova-launch-secrets, and set them as Railway variables. Every one of those is a
# place a credential can leak from: a file that gets backed up, a shell history, a variables
# screen somebody screenshots while sharing it. The values were never read by a person, so
# none of that exposure bought anything.
#
# The app now generates both during boot, under the same advisory lock it already takes, and
# stores them in boot_secrets. provision.js revokes all access to that table from the
# application role, and isolation.js proves the revoke held on the live database at every
# single boot. If you have an old ~/.nova-launch-secrets file you can delete it.
#
# If a previous run of this script already set NOVA_APP_PASSWORD or SESSION_SECRET, they are
# deliberately left alone rather than cleared. An explicitly set variable still wins over the
# stored value, and both paths are stable across restarts, so there is nothing to fix and
# clearing them mid-deploy would only add a window where the role password and the variable
# disagree.

# ----------------------------------------------------------------------------- variables
# A Railway service reference, not a copied secret. Railway resolves it at deploy time, so
# the owner password is never read onto this laptop, never lands in a shell history, and
# never sits in this script's memory. Single quotes around the braces are load-bearing:
# bash would otherwise treat ${{ as a syntax error rather than as text.
OWNER_REF='${{'"$PG_SERVICE"'.DATABASE_URL}}'

say "Service variables"
note "NOVA_DB_OWNER_URL    -> $OWNER_REF"
note "TRUSTED_PROXY_HOPS   -> so visitors do not share one rate limit bucket behind the proxy"
note "NODE_ENV             -> production"
note "NOVA_BOOTSTRAP_ADMIN -> the first account allowed into the admin screens"

# Positional pairs on the `variable set` subcommand, rather than a repeated --set flag.
#
# Note what this is NOT. It is not the fix for the live service coming up with no database.
# That was tested directly against CLI 5.38.0: repeating --set collects every pair, it does
# not keep only the last one. The real reason the live service had no database is duller.
# This script had never been run against it. The container was still the deliberate
# no-database build from 25 August, and none of these four variables were ever set.
#
# The change is worth keeping anyway, on its own smaller merit: Railway's CLI marks --set as
# legacy and points at `variable set`, so this is the form that will still exist next year.
railway variable set \
  "NOVA_DB_OWNER_URL=$OWNER_REF" \
  "TRUSTED_PROXY_HOPS=1" \
  "NODE_ENV=production" \
  "NOVA_BOOTSTRAP_ADMIN=joshuacampisi@gmail.com" \
  --service "$APP_SERVICE" --skip-deploys >/dev/null \
  || die "could not set the service variables. Nothing has been deployed, so the live site is
   unchanged. Run this to see the error in full:
     cd $REPO && railway variable set NODE_ENV=production --service $APP_SERVICE --skip-deploys"

# DATABASE_URL is cleared rather than left alone. It is no longer a separate code path, since
# the app treats it as an owner connection exactly like NOVA_DB_OWNER_URL and prefers
# NOVA_DB_OWNER_URL when both are present. It is cleared because an old value left lying
# around is a second answer to the question of which database this is, and the day the two
# disagree is the day someone spends an afternoon reading the wrong one.
railway variable set "DATABASE_URL=" --service "$APP_SERVICE" --skip-deploys >/dev/null 2>&1

# Read the variables back rather than trusting an exit code. This is the check that would have
# caught the failure described above at the moment it happened, rather than five minutes later
# at the health endpoint, wearing a message about the database that sends you to the database.
#
# Only key NAMES are ever printed. Never the values. The resolved owner URL carries the
# database password, and this runs in a terminal whose scrollback long outlives the launch.
#
# It fails OPEN on anything it cannot parse. A future change to the CLI's JSON shape should not
# be able to block a launch that is otherwise fine, and the health check downstream is the real
# gate. This step exists to turn a silent partial failure into a named one, not to add a gate.
MISSING="$(railway variable list --service "$APP_SERVICE" --json 2>/dev/null | node -e '
  let s = "";
  process.stdin.on("data", function (d) { s += d; });
  process.stdin.on("end", function () {
    let keys;
    try {
      const parsed = JSON.parse(s);
      keys = Array.isArray(parsed)
        ? parsed.map(function (v) { return v && (v.name || v.key); })
        : Object.keys(parsed || {});
    } catch (e) {
      process.exit(0);
    }
    const want = ["NOVA_DB_OWNER_URL", "TRUSTED_PROXY_HOPS", "NODE_ENV", "NOVA_BOOTSTRAP_ADMIN"];
    console.log(want.filter(function (k) { return keys.indexOf(k) === -1; }).join(" "));
  });
')"
if [ -n "${MISSING:-}" ]; then
  die "the set command reported success but these variables are not on the service:
     $MISSING
   Nothing has been deployed, so the live site is unchanged. This usually means the CLI
   accepted the call and applied only some of it. Set the missing ones one at a time:
     cd $REPO && railway variable set <NAME>=<value> --service $APP_SERVICE --skip-deploys"
fi
note "set, and read back from the service"

# -------------------------------------------------------------------------------- deploy
# Rebuild the catalogue-driven pages + shop-data.js (the search index) and align
# every page's asset ?v= to the current content hash. Without this, a `railway up`
# after a catalogue edit ships a new shop-data.js while pages still point at the
# old ?v=, and immutable caching hides the new product from every search bar.
say "Rebuilding catalogue + aligning asset versions"
node build-commerce.js || die "build-commerce failed."
node build-version-sync.js || die "build-version-sync failed."

say "Deploying. This is the slow part."
railway up || die "the deploy failed. The build log is above."

# ------------------------------------------------------- verify by reading, not by status
# The app applies the schema, creates the role and proves isolation before it serves, so
# this waits for it to stop saying "pending" rather than for the container to be up.
say "Waiting for the app to provision the database and prove isolation"
HEALTH=""
for i in $(seq 1 60); do
  # No -f, and that one letter is the difference between a diagnosis and a shrug.
  #
  # /api/health answers 503 for every phase except ready, which is correct: a monitor should
  # not have to read a body to notice an outage. But -f makes curl throw away the body of
  # any error status, so every one of those 503s arrived here as an empty string. Measured
  # against a health document reporting reason isolation_failed:
  #
  #   curl -fsS  ->  HEALTH=""       this script then says "no answer, try railway logs"
  #   curl -sS   ->  the document    this script then names what it found
  #
  # So the app could detect that one account was able to read another account's health data,
  # refuse to serve over it, and say exactly that in the body, and the launch script would
  # drop the sentence and send you to grep a log. Every named reason below was unreachable
  # for the same one letter, and a failed boot sat in this loop for the full five minutes
  # instead of breaking on the first answer.
  HEALTH="$(curl -sS --max-time 10 "$SITE/api/health" 2>/dev/null)"
  case "$HEALTH" in
    *'"startup":"ready"'*|*'"startup":"failed"'*) break ;;
    *'"startup":"pending"'*) printf '.' ;;
    # Anything else, including nothing at all: the host not answering yet, or the marketing
    # HTML the old container serves during a rolling deploy. Without this arm those minutes
    # print absolutely nothing, which reads as a hang rather than as work in progress.
    *) printf '?' ;;
  esac
  sleep 5
done
printf '\n'
note "$SITE/api/health"
note "${HEALTH:-no answer}"

case "$HEALTH" in
  '') die "no answer from the health endpoint. Try: railway logs" ;;
  *'"reason":"unresolved_reference"'*)
    die "Railway could not resolve $OWNER_REF.
   The Postgres service is not named '$PG_SERVICE'. Check the name in the Railway
   dashboard and run:  NOVA_PG_SERVICE=<the real name> bash $REPO/GO.sh" ;;
  *'"reason":"connect_failed"'*)
    die "the app could not reach the database. Check the Postgres service is running." ;;
  # Named rather than left to the generic "refused to serve" arm below, because this one
  # reason points at this script rather than at the app. It means the container came up
  # carrying no database URL of any kind, so NOVA_DB_OWNER_URL did not reach the service
  # even though the step above thought it had. The app is behaving correctly by refusing.
  *'"reason":"file_driver_refused"'*)
    die "the app started with no database configured at all, so it refused to serve accounts.
   That is the correct behaviour, and it means NOVA_DB_OWNER_URL never reached the service.
   Check what is actually on the service, then set the missing variable by hand:
     cd $REPO && railway variable list --service $APP_SERVICE" ;;
  *'"reason":"role_unsafe"'*)
    die "the nova_app role would bypass row level security. Do not invite anyone. See: railway logs" ;;
  *'"reason":"isolation_failed"'*)
    die "one account could read another account's health data. Do not invite anyone. See: railway logs" ;;
  *'"startup":"failed"'*)
    die "the app refused to serve. The reason is in the answer above and the detail is in: railway logs" ;;
  # This app answered and none of the arms above objected, so let the checks below judge it.
  *'"startup":'*) : ;;
  # Something answered, but it was not this app. A Railway edge error page, or the marketing
  # HTML the old container serves during a rolling deploy. Named here rather than left to
  # fall through, because the storage check further down would otherwise report a container
  # that never started as "this is not running on Postgres" and send you to the database.
  *) die "the health endpoint answered with something that is not this app's health document:
   $(printf '%.120s' "$HEALTH")
   That usually means the new container never came up. Check:  railway logs" ;;
esac

# Still pending after five minutes is its own answer, and it has to be caught before the
# storage check below. A pending app reports "storage":"starting", which that check does not
# recognise, so it would fall through to its wildcard and blame the storage configuration for
# what is actually a container that never finished booting. That sends you to look in the
# wrong place.
case "$HEALTH" in
  *'"startup":"pending"'*)
    die "the app was still starting after five minutes.
   That is longer than the boot path is allowed to take, so it is probably restarting
   rather than waiting. Check for a crash loop:  railway logs" ;;
esac

# Belt and braces on the two facts that decide whether this is a launch or a demo.
case "$HEALTH" in
  *'"storage":"postgres"'*) note "durable storage confirmed" ;;
  *) die "this is not running on Postgres. Accounts would be lost at the next restart." ;;
esac
case "$HEALTH" in
  *'"isolation":"verified"'*) note "account isolation proved on the live database, this build, this boot" ;;
  *) die "account isolation was not proved. Do not invite anyone." ;;
esac

# The marketing homepage answers 200 on every unknown path, so a status code proves nothing
# here. The title is the only thing that separates the tracker from that catch all.
TITLE="$(curl -fsS --max-time 10 "$SITE/tracker/" | grep -o '<title>[^<]*')"
note "$SITE/tracker/ -> ${TITLE:-nothing}"
case "$TITLE" in
  *Tracker*) : ;;
  *) die "the tracker is not being served there yet." ;;
esac

# The shop shares this process. Shipping a tracker that took the website down would be a far
# worse outcome than a late launch, so it is checked rather than assumed.
HOME_TITLE="$(curl -fsS --max-time 10 "$SITE/" | grep -o '<title>[^<]*')"
note "$SITE/ -> ${HOME_TITLE:-nothing}"
case "$HOME_TITLE" in
  *NovaPeptides*) : ;;
  *) die "the marketing homepage is not serving correctly after the deploy." ;;
esac

# This build refuses source paths. The build it replaces served them at 200.
for p in /server.js /package.json /GO.sh; do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$SITE$p")"
  note "$p -> $CODE"
  [ "$CODE" = "404" ] || die "$p is still readable from the web."
done

say "Done. This one is safe to share."
note "$SITE/tracker/"
note "Sign in with joshuacampisi@gmail.com to claim the admin account."
note ""
note "Once that account exists, take the bootstrap setting away, or anyone signing up"
note "with that address becomes an admin:"
note "  cd $REPO && railway variable set \"NOVA_BOOTSTRAP_ADMIN=\" --service $APP_SERVICE --skip-deploys"
printf '\n'
