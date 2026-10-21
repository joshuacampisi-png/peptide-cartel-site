#!/usr/bin/env bash
#
#   npm run test:go
#
# GO.sh decides, from one JSON body, whether this is a launch or a problem and which
# problem it is. That decision is the launch: get it wrong and you either invite a
# community onto a broken build or spend an evening looking in the wrong place.
#
# It cannot be run end to end here, because it deploys. So the two case blocks that make
# the decision are EXTRACTED FROM GO.sh and replayed against real health bodies. Extracted
# rather than retyped on purpose: a copy would keep passing after GO.sh changed, which is
# the failure mode this exists to avoid.
set -uo pipefail

GO="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/GO.sh}"
[ -f "$GO" ] || { echo "cannot find GO.sh at $GO"; exit 1; }

POLL="$(awk '/^  case "\$HEALTH" in$/,/^  esac$/' "$GO")"
GUARD="$(awk '/^# Still pending after five minutes/,/^esac$/' "$GO")"

[ -n "$POLL" ]  || { echo "FAIL  could not extract the poll case from GO.sh"; exit 1; }
[ -n "$GUARD" ] || { echo "FAIL  could not extract the pending guard from GO.sh"; exit 1; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "  ok    $1"; else
  fail=$((fail+1)); echo "  FAIL  $1"; echo "          expected: [$3]"; echo "          got:      [$2]"; fi; }
yes() { pass=$((pass+1)); echo "  ok    $1"; }
no()  { fail=$((fail+1)); echo "  FAIL  $1"; [ -n "${2:-}" ] && echo "          got: [$2]"; }

echo ""
echo "  What the wait prints, for five minutes, while nothing is confirmed yet"

# The block ends in `break`, so it is replayed inside a loop the way GO.sh runs it.
poll() { HEALTH="$1"; for _ in 1; do eval "$POLL"; done; }

check "a pending answer prints a dot" \
  "$(poll '{"startup":"pending","storage":"starting"}')" "."
# This used to read "an empty answer, which is what curl -f leaves behind on a 503", which
# wrote a defect down as though it were the design. -f discarded the body of every 503, so a
# failed boot never reached the arm that breaks out of this loop and never reached any of the
# named reasons below. The fetch no longer uses it, and an empty answer now means what it
# says: nothing answered at all.
check "a host that has not started answering yet still prints" \
  "$(poll '')" "?"
check "marketing HTML from the old container during a rolling deploy still prints" \
  "$(poll '<!doctype html><title>NovaPeptides</title>')" "?"
check "an api_unavailable body still prints" \
  "$(poll '{"error":"api_unavailable"}')" "?"
check "a ready answer prints nothing and leaves the loop" \
  "$(poll '{"startup":"ready","storage":"postgres"}')" ""
check "a failed answer prints nothing and leaves the loop" \
  "$(poll '{"startup":"failed","reason":"schema_failed"}')" ""

echo ""
echo "  Where a boot that never finished sends you to look"

# die() exits, so each body is judged in a subshell with stderr folded in.
guard() {
  ( die() { printf 'STOPPED: %s\n' "$*" >&2; exit 1; }
    HEALTH="$1"; eval "$GUARD"; echo "CONTINUED" ) 2>&1
}

out="$(guard '{"ok":false,"storage":"starting","startup":"pending","reason":null}')"
case "$out" in
  *"still starting"*) yes "a timed-out pending boot is named as a boot problem" ;;
  *) no "a timed-out pending boot is named as a boot problem" "$out" ;;
esac
case "$out" in
  *"railway logs"*) yes "and points at the log, where the reason actually is" ;;
  *) no "and points at the log, where the reason actually is" "$out" ;;
esac
# The one that matters. Without the guard, "storage":"starting" falls through to the
# storage check's wildcard and a crash loop is reported as a storage misconfiguration.
case "$out" in
  *Postgres*|*storage*) no "and does not blame the storage configuration" "$out" ;;
  *) yes "and does not blame the storage configuration" ;;
esac

check "a ready answer walks straight past the guard" \
  "$(guard '{"ok":true,"storage":"postgres","startup":"ready","isolation":"verified"}')" "CONTINUED"
check "and so does a failed one, which the checks above it have already handled" \
  "$(guard '{"ok":false,"startup":"failed","reason":"connect_failed"}')" "CONTINUED"

echo ""
echo "  Whether the body survives the fetch at all"

# The fetch line is taken out of GO.sh rather than retyped, so that putting -f back on it
# fails here rather than on launch night. Everything below this line in GO.sh reads $HEALTH,
# and -f made $HEALTH empty for every status except 200. The app answers 503 for every phase
# except ready, so that was every answer worth reading.
FETCH="$(grep -E '^[[:space:]]*HEALTH="\$\(curl' "$GO")"
if [ -z "$FETCH" ]; then
  no "the health fetch line can be found in GO.sh"
else
  PORTFILE="$(mktemp)"
  # It answers once and then stands down on its own. Killing it instead made bash announce
  # the termination and print the whole stub back into the middle of the results.
  node -e '
    const fs = require("fs");
    const s = require("http").createServer(function (q, r) {
      r.writeHead(503, { "content-type": "application/json" });
      r.end(JSON.stringify({ ok: false, storage: "unavailable", isolation: "failed",
        startup: "failed", reason: "isolation_failed" }));
      s.close(function () { process.exit(0); });
    });
    s.listen(0, "127.0.0.1", function () {
      fs.writeFileSync(process.argv[1], String(s.address().port));
    });
    // So a fetch that never arrives cannot leave this running behind the suite.
    setTimeout(function () { process.exit(0); }, 20000);
  ' "$PORTFILE" &
  SRV=$!
  for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$PORTFILE" ] && break; sleep 0.3; done
  PORT="$(cat "$PORTFILE" 2>/dev/null || true)"
  if [ -z "$PORT" ]; then
    no "a 503 arrives carrying the reason it was refused" "the stub server did not start"
  else
    SITE="http://127.0.0.1:$PORT"
    HEALTH=""
    eval "$FETCH"
    case "$HEALTH" in
      *'"reason":"isolation_failed"'*) yes "a 503 arrives carrying the reason it was refused" ;;
      '') no "a 503 arrives carrying the reason it was refused" \
            "empty. The fetch threw the body away, so every named reason below is unreachable." ;;
      *)  no "a 503 arrives carrying the reason it was refused" "$HEALTH" ;;
    esac
  fi
  wait "$SRV" 2>/dev/null || true
  rm -f "$PORTFILE"
fi

echo ""
echo "  Which problem it tells you that you have"

# The first `case "$HEALTH" in` at column zero, which is the block that names the reason.
# The poll block above it is indented, so it is not the one this matches.
REASON="$(awk '/^case "\$HEALTH" in$/{f=1} f{print} f&&/^esac$/{exit}' "$GO")"
[ -n "$REASON" ] || { echo "FAIL  could not extract the reason case from GO.sh"; exit 1; }

# The die messages interpolate three of GO.sh's own variables, so they are given values here
# rather than left unbound under set -u.
reason() {
  ( die() { printf 'STOPPED: %s\n' "$*" >&2; exit 1; }
    OWNER_REF='${{Postgres.DATABASE_URL}}'; PG_SERVICE='Postgres'; REPO='/repo'
    HEALTH="$1"; eval "$REASON"; echo "CONTINUED" ) 2>&1
}
says() {
  out="$(reason "$2")"
  case "$out" in *"$3"*) yes "$1" ;; *) no "$1" "$out" ;; esac
}

says "an isolation failure is named, rather than reported as no answer" \
  '{"ok":false,"startup":"failed","reason":"isolation_failed"}' "read another account"
says "a role that would bypass row level security is named" \
  '{"ok":false,"startup":"failed","reason":"role_unsafe"}' "bypass row level security"
says "an unresolved service reference names the setting to change" \
  '{"ok":false,"startup":"failed","reason":"unresolved_reference"}' "NOVA_PG_SERVICE"
says "a database it could not reach is not blamed on the app" \
  '{"ok":false,"startup":"failed","reason":"connect_failed"}' "could not reach the database"
says "any other refusal to serve still stops the launch" \
  '{"ok":false,"startup":"failed","reason":"schema_failed"}' "refused to serve"
says "nothing at all is still nothing at all" \
  '' "no answer from the health endpoint"
# Without its own arm this fell through to the storage check, which would have called a
# container that never started a Postgres problem and sent you to the wrong service.
says "an edge error page is named as one rather than blamed on the database" \
  '<html><title>Application failed to respond</title></html>' "not this app"

check "a ready answer walks straight through" \
  "$(reason '{"ok":true,"storage":"postgres","startup":"ready","isolation":"verified"}')" "CONTINUED"
check "and so does a pending one, which the guard after it catches" \
  "$(reason '{"ok":false,"storage":"starting","startup":"pending","reason":null}')" "CONTINUED"

echo ""
echo "  Whether it is pointed at the right place before it changes anything"

# The three fixtures below are the real output of `railway status`, captured on 26 Aug 2026,
# not something written to make a test pass. RIGHT and WRONG were taken one directory apart:
# from the repository, and from ~/Desktop. That is the whole point of this section. The old
# check in GO.sh was the exit status of that command, and WRONG exits 0.
#
#   $ cd ~/Desktop && railway status >/dev/null 2>&1; echo $?
#   0
#
# The script then runs `railway up` with no --service, which pushes whatever is in the folder
# into whatever happens to be linked. There are nine projects on this account.
#
# NO_DB is the only derived one: it is RIGHT with the two Databases lines deleted, because
# there is no way to make a real project stop having its database for the length of a test.
STATUS_RIGHT='
Workspace:       joshuacampisi-png'"'"'s Projects

Project:         novapeptides
Project ID:      f785a230-5e14-48f7-b77e-7133e4643835

Environment:     production

Linked service

novapeptides
    status:        ● Online
    url:           https://www.novapeptides.com.au

────────────────────────────────────────────────

All resources

    Services
      - novapeptides: ● Online · https://www.novapeptides.com.au
    Databases
      - Postgres: ● Online · postgres-volume
'

STATUS_WRONG='
Workspace:       joshuacampisi-png'"'"'s Projects

Project:         Desktop
Project ID:      c7db9471-58c6-47f8-89e4-6182444be635

Environment:     production

Linked service

    Service:         None

────────────────────────────────────────────────

All resources

'

STATUS_NO_DB="$(printf '%s\n' "$STATUS_RIGHT" | grep -v 'Databases' | grep -v '  - Postgres:')"

# Also derived, and it took a failing test to notice it was needed: STATUS_WRONG has the
# wrong project AND no linked service, and the project check fires first, so it can never
# reach the service check. This is the right project with the real "Service: None" block
# from STATUS_WRONG spliced in, which is what you get after `railway link` without
# `railway service`.
STATUS_NO_SERVICE='
Project:         novapeptides

Linked service

    Service:         None

All resources

    Services
      - novapeptides: ● Online
    Databases
      - Postgres: ● Online · postgres-volume
'

# Everything after the status is fetched, up to and including the line that reports what it
# found. Extracted from GO.sh rather than copied, so this cannot drift away from the script.
PRE="$(awk '/^STATUS="\$\(railway status/{f=1;next} f{print} f&&/^note "project /{exit}' "$GO")"
[ -n "$PRE" ] || { echo "FAIL  could not extract the precondition block from GO.sh"; exit 1; }

precheck() {
  ( die()  { printf 'STOPPED: %s\n' "$*" >&2; exit 1; }
    note() { printf 'CONTINUED %s\n' "$*"; }
    REPO='/repo'; APP_PROJECT='novapeptides'; APP_SERVICE='novapeptides'; PG_SERVICE='Postgres'
    STATUS="$1"; eval "$PRE" ) 2>&1
}
saw() {
  out="$(precheck "$2")"
  case "$out" in *"$3"*) yes "$1" ;; *) no "$1" "$out" ;; esac
}

saw "the real linked repository is allowed through" \
  "$STATUS_RIGHT" "CONTINUED project novapeptides, service novapeptides"
saw "a link to a different project is refused by name, not by exit code" \
  "$STATUS_WRONG" "linked to the Railway project"
saw "and it says which project it found, so the message is actionable" \
  "$STATUS_WRONG" "'Desktop'"
saw "a project with no database service is caught before the deploy, not after it" \
  "$STATUS_NO_DB" "no database service called 'Postgres'"
saw "and that message names the setting to change" \
  "$STATUS_NO_DB" "NOVA_PG_SERVICE"
saw "an unlinked folder is told to link, rather than told nothing" \
  "nothing that looks like railway output at all" "railway link"

# Not cosmetic. Without the special case for the "Service: None" line, the first field of it
# is the string "Service:", and the script reports that as the name of the linked service.
saw "the right project with nothing linked in it is still refused" \
  "$STATUS_NO_SERVICE" "the linked service is"
saw "an unlinked service is reported as none rather than as a service called 'Service:'" \
  "$STATUS_NO_SERVICE" "the linked service is 'none'"

echo ""
printf '  %s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
