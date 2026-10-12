#!/usr/bin/env bash
# Server side of the multiplayer siege rollout (spec C section 15). Julien runs it by hand, from a clean worktree of the exact merge commit.
# A bare run refuses to touch the real home: pass --live. Tests set ROLLOUT_HOME to a temp folder and ROLLOUT_STUBS to a folder of stub programs.
# --dry-run changes nothing and reads nothing live. --yes skips the prompts. --rotate-token makes a new mod token.
# --rollback undoes the server part: it stops and disables the host, puts the FIRST binary backup back, restarts the server.
set -euo pipefail
LIVE=0; DRY=0; YES=0; ROLLBACK=0; ROTATE=0
for a in "$@"; do case "$a" in
	--live) LIVE=1;; --dry-run) DRY=1;; --yes) YES=1;; --rollback) ROLLBACK=1;; --rotate-token) ROTATE=1;;
	*) echo "unknown option: $a" >&2; exit 2;; esac; done
if [ -n "${ROLLOUT_HOME:-}" ] && [ "$LIVE" = 1 ]; then echo "--live and ROLLOUT_HOME exclude each other" >&2; exit 2; fi
if [ -z "${ROLLOUT_HOME:-}" ] && [ "$LIVE" != 1 ]; then echo "refusing to touch the real home: pass --live" >&2; exit 2; fi
if [ -n "${ROLLOUT_HOME:-}" ]; then
	# Test mode: every program that can reach the live machine must be a stub that lives in ROLLOUT_STUBS.
	[ -n "${ROLLOUT_STUBS:-}" ] && [ -d "$ROLLOUT_STUBS" ] || { echo "test mode needs ROLLOUT_STUBS (a folder of stub programs)" >&2; exit 2; }
	STUBS="$(cd "$ROLLOUT_STUBS" && pwd -P)"
	for c in systemctl journalctl curl sqlite3 go npm npx; do
		p="$(command -v "$c" || true)"
		[ -n "$p" ] || { echo "test mode: $c is not in PATH" >&2; exit 2; }
		[ "$(cd "$(dirname "$p")" && pwd -P)" = "$STUBS" ] || { echo "test mode: $c resolves to $p, not into $STUBS" >&2; exit 2; }
	done
	SERVER_URL="${ROLLOUT_SERVER_URL:-http://127.0.0.1:1}"
else
	unset ROLLOUT_SKIP_CHECKS ROLLOUT_HEARTBEAT_WAIT ROLLOUT_HEALTH_WAIT ROLLOUT_SERVER_URL   # a stray variable in a shell must not change a live run
	SERVER_URL="http://127.0.0.1:8080"
fi
HOME_DIR="${ROLLOUT_HOME:-$HOME}"
MP="$HOME_DIR/minicraft-mp"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO"
TS="$(date +%Y%m%d-%H%M%S)"
step() { printf '== %s\n' "$*"; }
ok()   { printf 'OK %s\n' "$*"; }
die()  { printf 'FAIL %s\n' "$*" >&2; exit 1; }
run()  { if [ "$DRY" = 1 ]; then printf 'DRY %s\n' "$*"; else "$@"; fi; }
write_file() { if [ "$DRY" = 1 ]; then printf 'DRY write %s\n' "$1"; cat > /dev/null; else (umask 077; cat > "$1"); fi; }
confirm() {
	[ "$YES" = 1 ] && return 0
	[ "$DRY" = 1 ] && return 0
	printf '%s [y/N] ' "$*"
	read -r ans || die "no answer on stdin (pass --yes to run without a prompt)"
	[ "$ans" = y ] || die "cancelled"
}
# A secret goes to curl through a config on stdin, never through the argument list (ps shows arguments).
bearer() { local token="$1"; shift; curl -s -K - "$@" <<< "header = \"Authorization: Bearer ${token}\""; }
GO="$(command -v go || true)"; [ -n "$GO" ] || GO="$HOME_DIR/.local/go/bin/go"
NODE="$(command -v node || true)"
check_node() { [ -n "$NODE" ] || die "node is missing"; "$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 && typeof WebSocket === "function" ? 0 : 1)' || die "$NODE is not Node 22 or newer with WebSocket"; }

if [ "$ROLLBACK" = 1 ]; then
	step "rollback: stop and disable the host, put the FIRST binary backup back, restart the server"
	BAK="$MP/mcserver.bak-premods"
	[ -s "$BAK" ] || [ "$DRY" = 1 ] || die "the first backup $BAK is missing (the script keeps it on the first run)"
	confirm "stop and disable mcmod-siege, restore $BAK and restart minicraft-server (every connected player drops)"
	run systemctl --user stop mcmod-siege
	run systemctl --user disable mcmod-siege
	run cp "$BAK" "$MP/mcserver.new"; run mv -f "$MP/mcserver.new" "$MP/mcserver"
	run systemctl --user restart minicraft-server
	ok rollback; exit 0
fi

step "1 checks"
# The script must run from a clean worktree of the exact merge commit. `--no-optional-locks`: this read never writes the index (`git diff` would). Untracked files (a build folder) do not count.
DIRTY="$(git --no-optional-locks status --porcelain --untracked-files=no)" || die "this is not a git worktree. Run the script from a clean worktree of the exact merge commit"
[ -z "$DIRTY" ] || die "the git worktree is not clean (commit or stash first). Run the script from a clean worktree of the exact merge commit"
check_node   # first, so a wrong Node stops the run before anything changes (step 8 needs it for the unit)
if [ "${ROLLOUT_SKIP_CHECKS:-0}" != 1 ]; then
	( cd server && run "$GO" test -race -count=1 ./... )
	run npm test; run npm run test:bot; run npm run bots:test
	# The siege e2e scripts (e2e:siege, e2e:siege-mp) were written for the old switches (2026-10-12); the proof script replaces them.
	run npm run e2e:mp; MODS_E2E_SCRATCH="$(mktemp -d)" run npx tsx scripts/siege-noswitch-proof.ts
	run npx tsx scripts/gen-server-catalog.ts --check
fi
ok checks
step "2 back up the database and the binary"
command -v sqlite3 > /dev/null || die "sqlite3 is missing"
run mkdir -p "$HOME_DIR/minicraft-mp-backups"
run sqlite3 "$MP/mc.sqlite" "VACUUM INTO '$HOME_DIR/minicraft-mp-backups/mc-preswitch-$TS.sqlite'"
[ -e "$MP/mcserver.bak-premods" ] || run cp "$MP/mcserver" "$MP/mcserver.bak-premods"   # the FIRST backup is kept: --rollback restores it (cp -n warns on new coreutils)
run cp "$MP/mcserver" "$MP/mcserver.bak-premods-$TS"
ok backup
step "3 ask before anything changes (a no here leaves only the backups)"
if [ "$DRY" = 1 ]; then
	echo "DRY would list who is online (a dry run reads no token and calls no server)"
else
	PLAYER_TOKEN="$(cat "$MP/token" 2> /dev/null || true)"
	ONLINE="$(bearer "$PLAYER_TOKEN" "$SERVER_URL/worlds" | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).flatMap(w=>w.online.map(p=>p.name)).join(", ")||"nobody")}catch{console.log("unknown")}})' || echo unknown)"
	echo "Online now: $ONLINE"
fi
confirm "go on: build, restart minicraft-server (this drops every connected player) and start mcmod-siege"
ok confirmed
step "4 build the new binary and rename it into place"
( cd server && run "$GO" build -o "$MP/mcserver.new" ./cmd/mcserver )
run mv -f "$MP/mcserver.new" "$MP/mcserver"
ok binary
step "5 mod token (an existing one is kept unless --rotate-token)"
if [ "$DRY" = 1 ]; then
	echo "DRY would keep the mod token or make one, and write mod-token and env (a dry run reads neither)"
else
	if [ ! -s "$MP/mod-token" ] || [ "$ROTATE" = 1 ]; then TOKEN="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"; else TOKEN="$(cat "$MP/mod-token")"; fi
	printf '%s' "$TOKEN" | write_file "$MP/mod-token"
	{ grep -v '^MC_MOD_TOKEN=' "$MP/env" 2> /dev/null || true; printf 'MC_MOD_TOKEN=%s\n' "$TOKEN"; } | write_file "$MP/env.new"
	mv -f "$MP/env.new" "$MP/env"
	[ "$(cat "$MP/mod-token")" = "$(sed -n 's/^MC_MOD_TOKEN=//p' "$MP/env")" ] || die "the token files differ"
fi
ok "tokens match"
step "6 restart the server by its exact name (MC_MIN_CLIENT=4 is set by hand in ~/minicraft-mp/env before this step: server/README.md; the script never touches it)"
run systemctl --user restart minicraft-server
if [ "$DRY" != 1 ]; then
	deadline=$((SECONDS + ${ROLLOUT_HEALTH_WAIT:-30})); up=0
	while [ "$SECONDS" -lt "$deadline" ]; do if curl -sf "$SERVER_URL/health" > /dev/null; then up=1; break; fi; sleep 1; done
	[ "$up" = 1 ] || die "the server did not answer /health in time. Run: journalctl --user -u minicraft-server -n 20 --no-pager"
fi
ok restart
step "7 build the host and copy it"
run npm run build:modhost
run cp dist-modhost/modhost.mjs "$MP/modhost.mjs"
ok modhost
step "8 install the unit, then restart it (a running host must read the token again; check_node ran in step 1)"
run mkdir -p "$HOME_DIR/.config/systemd/user"
sed "s|@NODE@|$NODE|g" server/systemd/mcmod-siege.service | write_file "$HOME_DIR/.config/systemd/user/mcmod-siege.service"
run systemctl --user daemon-reload
run systemctl --user enable mcmod-siege
run systemctl --user restart mcmod-siege
ok unit
step "9 checks (a heartbeat line, is-active, the poll route)"
if [ "$DRY" != 1 ]; then
	deadline=$((SECONDS + ${ROLLOUT_HEARTBEAT_WAIT:-65})); seen=0
	while [ "$SECONDS" -lt "$deadline" ]; do
		out="$(journalctl --user -u mcmod-siege --since "-3min" --no-pager 2> /dev/null || true)"   # captured first: no pipeline, so grep -q cannot SIGPIPE journalctl under pipefail
		if grep -q 'heartbeat ' <<< "$out"; then seen=1; break; fi
		sleep 2
	done
	[ "$seen" = 1 ] || die "no heartbeat line in time. Run: journalctl --user -u mcmod-siege -n 20 --no-pager"
	systemctl --user is-active --quiet mcmod-siege || die "mcmod-siege is not active. Run: journalctl --user -u mcmod-siege -n 20 --no-pager"
	code="$(bearer "$(cat "$MP/mod-token")" -o /dev/null -w '%{http_code}' "$SERVER_URL/mod/worlds?mod=siege")"
	[ "$code" = 200 ] || die "GET /mod/worlds answered $code (want 200). Does the server unit read $MP/env?"
fi
ok "final checks"
echo "Look at the log: journalctl --user -u mcmod-siege -n 20 --no-pager"
