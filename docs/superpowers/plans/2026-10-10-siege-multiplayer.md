# Treasure Siege Multiplayer (spec C) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax. Each task fixes its files, its exact interfaces, its red-first tests and its commit. The implementer writes the code (TDD: show the test red, then green).

**Plan version:** v2.1 (2026-10-10). It argues from spec C v3.1. v1 was commit 7cedbe6; v2 folded the gate 2 findings (commit 2e15059); v2.1 folds the five blockers and the Major and Minor items of the re-gate (table at the end of the self-review). Gate 2 (rigour, engine, boundary, consumer) is done; this version folds all its findings. A repair pass is a first draft: it gets its own review before wave 0.

**Goal:** Two players in one private multiplayer world each play the Treasure Siege. Each player has a Treasure Block, their own waves, research and HUD. A friend's defences shoot at every mob.

**Architecture:** The rules run in one Node process, the host `mcmod-siege`, built from the SDK package. The Go server relays frames, stores the world switch and the mod storage, and checks the few writes a mod may make. The browsers only draw what the host sends. Two contracts are frozen first (C0a, the wire; C0b, the Mod API). The contract has a wire half (C0a) and an API half (C0b). Four slices then build in parallel against it (Go server after C0a; Node host, owner-safe rules and browser link after C0b). A smoke test is the first meeting of the real Go server and the real TS client.

**Tech stack:** TypeScript (Vite, vitest, Node 22 or newer for the host), Go 1.25 with SQLite (`modernc.org/sqlite`) and `coder/websocket`, Playwright for e2e (headless, muted).

**Spec:** `docs/superpowers/specs/2026-10-10-siege-multiplayer-design.md` (v3.1). Parents: `2026-10-09-siege-overview-design.md`, `2026-10-09-mod-system-design.md`, `2026-10-10-siege-mod-design.md`. Plan B (style and gate model): `docs/superpowers/plans/2026-10-10-siege-mod.md`. Section numbers (§) are spec C's unless a task says otherwise.

## Global Constraints

Every task includes these. The values are copied from the spec.

**Code and process**
- Tabs for indentation (1 tab = 4 spaces). Match the style and comment density of the file you edit.
- Stage explicit paths only. Never run `git add -A` or `git add .`. Run `git branch --show-current` before each commit and check the branch is the slice branch. Commit trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Use `/usr/bin/git` only when the RTK rewrite breaks `git` itself, never to skip a hook.
- Go is at `~/.local/go/bin/go`. Go tests run with `-race -count=1`.
- Words in docs, strings, commit messages and briefs follow ASD-STE100. Player-facing strings: at most 12 words per sentence, and the ban list of `mods/siege/strings.test.ts` and `src/ui/mods-panel.test.ts`.
- A test counts only if it is shown red on a broken build (revert the production line, see red, restore). Each slice appends its mutation table to `/tmp/claude-1000/mods-wave-log.md`.
- Before `npx vitest ...` run `npm run build-atlas` (only `npm test` has the `pretest` hook). A load flake in `eviction.test.ts`, `planet-stream.test.ts` or `bots/test/build/idle.test.ts` passes alone: run that file again before you call it a failure.
- Rules code (`mods/siege/**`) imports only `src/mods/{types,tiles}` and type-only `src/data/*`. It has no clock (spec B13).
- One edit path (C38): `NodePort` writes the local world inside `withKind('mod')`, `MpSync` sends the `edit` frames. No code builds a second `edit` frame.
- Strings a child can read: one lint, `lintKidString` in `src/ui/kid-strings.ts` (at most 12 words per sentence, the ban list). Every owner of a new string calls it.
- The owner palette is fixed: Orange `#ff8a00`, Blue `#3a5bff`, Pink `#ff2fd0`, Cyan `#00e5ff`, by roster order.

**Safety (R6, and the project rules)**
- Never touch `noah.leap-forward.ca`, `minicraft-server.leap-forward.ca`, `bots/.env.live`, `~/minicraft-mp` (not even to read `mod-token` or `token`), or any `minicraft-*` systemd unit. Never run `./deploy.sh`. No push, no deploy. Merges happen only between local slice branches and `mobs`. **Only Julien merges into `staging` or deploys.** A and B are released from the local tag `siege-ab-21bdf8f`, never from the moving `mobs` tip.
- No new unit, script or command uses a `minicraft-*` name or glob, and none uses `pkill` or `killall`. The unit is `mcmod-siege`. Only the runbook and the rollout script name the live units, and only by exact name (`minicraft-server`, `minicraft-tunnel`).
- Every browser a test starts is headless and muted (`--mute-audio`). Every page aborts any request not to localhost, and such a request fails the run. Kill servers by port only (`fuser -k <port>/tcp`), and only on a port the script started (the harness keeps a set of owned ports). Use free ports from `freePort()`. Never use ports 5173-5175, 7777 or 8080. Each Vite run has its own `VITE_CACHE_DIR` per port.
- Every test start of `mcserver` scrubs the environment: delete `MC_GCS_BUCKET`, `MC_TOKEN` and `MC_MIN_CLIENT`, pass `-gcs-bucket ''`, set `MC_MOD_TOKEN` only for the test, and pass the Vite origin to `-origins`.
- Tests start their own `mcserver` on a temp database (`MC_MOD_TOKEN=e2e-mod` and the player token `e2e`). Canary values for `check-dist`: `player-canary` and `mod-canary-7f3a`. Never write the live multiplayer URL or token to `.env.local`.
- After any e2e or devpack run, run `npm run build-atlas` to restore the normal atlas.

**Compatibility and saves (R4, R8)**
- A world whose world switch is off is unchanged: same frames, same server answers, same menu, same saves. The only visible additions are `mods` and `hosts` (empty arrays) in `welcome` and `mods` (empty array) in each `GET /worlds` row.
- All wire changes are additive. `proto` stays 1. `CLIENT_VERSION` becomes 4. In TS, `Welcome.mods`, `Welcome.hosts` and `WorldListing.mods` are optional (an old server omits them); the Go server always sends arrays. `MC_MIN_CLIENT` stays 3. `CatalogMax` stays 1009. One new close code: 4010 (`modOff`). Database changes are `CREATE TABLE IF NOT EXISTS` only (`world_mods`, `mod_store`). No `ALTER`, no changed column, no migration step. `api/` and solo saves do not change. A solo save keeps exactly the storage keys `director` and `ammo`.

**Wire and server limits (exact)**
- `MaxModFrameBytes` 64 KiB per `mod` frame. `MaxModUpBytes` 1 KiB. `MaxModEvents` 512. `MaxModScopeBytes` 96 KiB per (world, mod, scope). `MaxModScopes` 64 per (world, mod). `MaxModLoseCells` 4,096. Mods per world: 8. Edits per batch: 2,000 ops. Mod edit budget: 4,096 ops per second per world.
- `mod` frame rate: at most 256 KiB per second per world, burst 512 KiB. A bigger frame or an over-rate frame closes the host with 1008 and sends `mod-reset`. `mod-up`: at most 4 per second per player, burst 8. `mod-lose`: at most 1 per owner per 5 s. Worst `mod-up` is 620 bytes.
- Event numbers are rounded to 0.01. One `mm` event is at most 40 bytes at legal extremes. At most 512 events per frame. One broadcast frame per tick and one per player. A tick with no events sends nothing.
- Siege id range 1100-1299. A pack has at most 16 research rows with ids of at most 32 characters. The mod edit rule keeps an op only when the old id and the new id both lie in the pack's `[Lo, Hi]`.
- Host timing: poll `GET /mod/worlds` every 3 s. Leave a world 30 s after the last human. Player record lives 15 s after a `left`. A host process is *seen* for 15 s after a poll or a connection. Tick grid 100 ms; a stall over 500 ms is logged and not caught up. Fall ack time-out 2 s. Reserve of a fallen box: 2 minutes. `awayReleaseMs` default 180,000, clamp 30,000-1,800,000.
- Caps: 20 live mobs, 3 gates, `wavesMax` 2 (tuning clamp 1-3). A gate site is rejected inside another owner's kingdom box or within 8 blocks of it. A wave holds beyond 50 blocks from the treasure and resumes within 40 (spec B).
- Window: chunks within 80 blocks of a treasure (about 100 chunks), built without light by `World.ensureChunkBare`. The loader starts another chunk only while the tick used less than 6 ms, and at least one chunk per tick when the window is incomplete. A window drops 60 s after its owner leaves. Tint variants: at most 4 per model.
- Operations: Node 22 or newer (exit code 2 if not, or if `WebSocket` is missing). Exit code 3: a pack stopped (5 throws). Exit code 4: another host runs (3 closes of 4001 in 60 s). `systemd`: `Restart=on-failure`, `RestartSec=5`, `TimeoutStopSec=10`. One heartbeat log line per 60 s. The host never reads a token file without `--token-file`. `--server` is required. `--tuning-file` needs `--test-server` and a server port other than 8080.

**Budgets (exact)**
- Bandwidth: at most 10 KB/s per client with the siege active, at most 1 KB/s idle (7.5 KB/s measured; 767 B per tick). Host tick p95 at most 8 ms with two waves. Host RSS at most 250 MB with two worlds and four windows. One `mod` frame costs at most 0.5 ms to apply in the browser with 20 moves.

## Review Focus

These are failure modes the spec implies and that most likely bite a person. Each one has a pinning test in the named task.

1. **A player with the switch OFF pays nothing.** A child whose player switch is off sees no mob, HUD row, toast (except `lo`), marker or sound, even while a friend's wave runs. With `mods: []` or a welcome with no `mods` field no link object exists. With a listed pack and the switch off, the link exists only to handle `lo`, `mods`, `mod-host` and `mod-reset`; it draws nothing and builds no drawing object. A friend who joins a world that was just switched on starts OFF. Pinned in C3a.2 (`mp-link.test.ts`), C3b.2 (`mp-mods-menu.test.ts`) and e2e M2, M9 and M10 in C4b.
2. **The owner never loses the block, and a friend never loses a build by accident.** Three events must still leave the Treasure Block on the owner's bar: a lost `lo` frame, an owner reload between `mod-lose` and the ack, and a host crash during the fall. The browser re-grants the block on its own `kingdom-gone`. A friend can swap nothing inside the owner's box. The old box stays reserved for 2 minutes. Pinned in C1.5, C2a.4 (`fall-ack.test.ts`), C2b.4 (radius 0), C3b.1 and e2e M3/M4.
3. **The host disappears at the worst moment.** Four events must leave no ghost mob, no stuck HUD row and no held wave cap: SIGKILL, a dropped socket, a pack that stops, and the server unloading the world. Building and mining go on. The "sleeping" toast shows only after the 15 s rule. Pinned in C1.4, C2a.5, C3a.2, e2e M5 and M9 (a parent switches off mid-wave).
4. **Reload, short disconnect, and names.** A reload mid-wave restores mobs and HUD by baseline. A disconnect under 15 s keeps the wave and rebinds the new server id by `key`. A name written with a decomposed accent (`Noe` + U+0301) gets the same key as the composed one. Two tabs of one name do not both count. Pinned in C2a.5, C3a.2, C1.1 and e2e M6 and M11.
5. **The east-west seam and near-neighbour treasures.** On a planet world x wraps. Four cases must behave like the middle of the map: a kingdom box that crosses the seam (`x0 > x1`), a window that crosses it, a gate site near it, and two treasures near each other. Pinned in C0b.2 (`zones()` seam case), C2a.1 (`chunk-window.test.ts` wrap and overlap), C2b.4 (`gate not in b's kingdom` on the seam).

## Process

### Branch, tag and release rule

C stays on `mobs`. The coordinator does task P0 first: it makes a LOCAL annotated tag on the A and B release unit and never pushes it.

```
git -C /home/julien/Projects/Minicraft/.claude/worktrees/mobs tag -a siege-ab-21bdf8f 21bdf8f -m "Treasure Siege A and B release unit (no server step)"
git -C /home/julien/Projects/Minicraft/.claude/worktrees/mobs rev-parse siege-ab-21bdf8f^{commit}   # must print the SHA of 21bdf8f
```

A and B are released from this tag, never from the moving `mobs` tip. The sentence in `docs/siege.md` "a merge ships A and B only: no server step" holds only for the tag (C5.1 says so in the doc). Only Julien merges into `staging` or deploys. Before the last gate the coordinator dry-runs the merge of the final `mobs` into `staging` in a scratch worktree (task C5.3); it never pushes.

### Worktrees

All slices cut from the tip of `mobs` (it holds spec A and B, built and verified). Check `git log --oneline -1` in each new worktree and record the base SHA in the wave log.

```
git -C /home/julien/Projects/Minicraft/.claude/worktrees/mobs worktree add ../mobs-c0a -b mobs-c0a mobs
cd ../mobs-c0a && npm ci && (cd api && npm ci) && npm run build-atlas
```

Each worktree runs `npm ci`, `cd api && npm ci`, and `npm run build-atlas`. A worktree that runs `bots:test` also runs `npm run bots:install` once. A worktree that runs Go tests needs no setup.

| Worktree | Branch | Cut from | Merged by the coordinator |
|---|---|---|---|
| `mobs-c0a` | `mobs-c0a` | `mobs` | first: fast-forward into `mobs` after gate G0a |
| `mobs-c0b` | `mobs-c0b` | `mobs` after C0a | fast-forward after gate G0b |
| `mobs-c1` | `mobs-c1` | `mobs` after C0a | wave 1 (may start while C0b runs) |
| `mobs-c2a` | `mobs-c2a` | `mobs` after C0b | wave 1 |
| `mobs-c2b` | `mobs-c2b` | `mobs` after C0b | wave 1 |
| `mobs-c3a` | `mobs-c3a` | `mobs` after C0b | wave 1 |
| `mobs-c4a` | `mobs-c4a` | `mobs` after wave 1 | the smoke, end of wave 1 |
| `mobs-c3b` | `mobs-c3b` | `mobs` after C4a (it holds C3a) | after the smoke |
| `mobs-c4b` | `mobs-c4b` | `mobs` after C3b | e2e |
| `mobs-c5` | `mobs-c5` | `mobs` after C4b | last |

### Order

```
P0 (coordinator): tag, baselines, wave-gate-c.sh and its self-test
G0a: C0a.1 → C0a.2 → C0a.3 → gate G0a → freeze the wire contract
     ├─ C0b.1 → C0b.2 → C0b.3 → gate G0b → freeze the API contract
     └─ C1.1..C1.7 (Go) can start at once; it needs only the wire contract
W1:  { C1 (Go)  ∥  C2a.1..C2a.6 (host)  ∥  C2b.1..C2b.4 (rules)  ∥  C3a.1..C3a.4 (link) }   (C2a, C2b, C3a start after G0b)
     → W1.M merge + gate G1 → C4a smoke (+ round trip, host simulation)
W2:  C3b.1 → C3b.2 → C3b.3 → gate G2 → playtest 1
W3:  C4b.1 → C4b.2 (e2e) → gate G3 → playtest 2
W4:  C5.1 → C5.2 → C5.3 (dry-run merge into staging, scratch only) → final gate G4 + two fresh reviewers + final sign-off
```

Tasks inside one slice run in order in one worktree (they edit the same files). The wave-1 slices run in parallel in their own worktrees.

### Task index

| Id | Title | Worktree | Group |
|---|---|---|---|
| P0 | Tag, baselines, `wave-gate-c.sh` and its self-test | `mobs` (coordinator) | before G0a |
| C0a.1 | Wire types (optional `mods`/`hosts`), Go structs, goldens, docs, `CLIENT_VERSION` 4 | `mobs-c0a` | G0a, serial |
| C0a.2 | `mod-wire` event codec and the bandwidth fixture | `mobs-c0a` | G0a, serial |
| C0a.3 | `PackDef.multiplayer`, `mods_gen.go`, `BedrockID`, `ValidateOps` predicate | `mobs-c0a` | G0a, serial |
| C0b.1 | Shared helpers: kid-string lint, owner palette, `inferKind` | `mobs-c0b` | G0b, serial |
| C0b.2 | Mod API v3, per-player `ApiPort`, roster `HostCore`, fake multi host | `mobs-c0b` | G0b, serial |
| C0b.3 | Suite caps, `ModLink` and loopback, `decodeFrames`, gate G0b | `mobs-c0b` | G0b, serial |
| C1.1 | Mod role, config, hello, invisibility, tables, mod leave | `mobs-c1` | W1 parallel (Go, after C0a) |
| C1.2 | World switch route, version gate, CORS | `mobs-c1` | W1 parallel (Go) |
| C1.3 | Mod edit rule and budget, unlisted pack ids, relay scope, `mod-up` limits | `mobs-c1` | W1 parallel (Go) |
| C1.4 | `mod` frames, limits, host seen, `mod-reset`, `GET /mod/worlds` | `mobs-c1` | W1 parallel (Go) |
| C1.5 | `mod-lose`, note cut, the reserve | `mobs-c1` | W1 parallel (Go) |
| C1.6 | Mod storage | `mobs-c1` | W1 parallel (Go) |
| C1.7 | Compat script, bandwidth replay, slice review | `mobs-c1` | W1 parallel (Go) |
| C2a.1 | `ensureChunkBare` and the ref-counted chunk windows | `mobs-c2a` | W1 parallel (host) |
| C2a.2 | `ModClient` with the single edit path and token redaction | `mobs-c2a` | W1 parallel (host) |
| C2a.3 | `DrawnState` and `node-feed` (tracked table) | `mobs-c2a` | W1 parallel (host) |
| C2a.4 | `NodePort`, `createNodeHost`, node-host suite, fall ack | `mobs-c2a` | W1 parallel (host) |
| C2a.5 | `HostLoop` and `HostRunner` | `mobs-c2a` | W1 parallel (host) |
| C2a.6 | Runner script, ops, heartbeat, build, guard, unit template | `mobs-c2a` | W1 parallel (host) |
| C2b.1 | Thirteen named multiplayer sim tests, red first | `mobs-c2b` | W1 parallel (rules) |
| C2b.2 | Per-owner composer, keys, mob views | `mobs-c2b` | W1 parallel (rules) |
| C2b.3 | Defence owners, near refill, drops, sound policy | `mobs-c2b` | W1 parallel (rules) |
| C2b.4 | Gate sites, colours, away release, caps, hard fall radius 0 | `mobs-c2b` | W1 parallel (rules) |
| C3a.1 | Owner colour bands in the mob renderer | `mobs-c3a` | W1 parallel (link) |
| C3a.2 | `MpModLink` | `mobs-c3a` | W1 parallel (link) |
| C3a.3 | Catalog filter for the listed packs | `mobs-c3a` | W1 parallel (link) |
| C3a.4 | Browser wiring: packs on, extras, away, oracle | `mobs-c3a` | W1 parallel (link) |
| W1.M | Merge wave 1, gate G1 | `mobs` (coordinator) | after wave 1 |
| C4a | `smoke:modhost`, harness, round trip, host simulation, RSS | `mobs-c4a` | end of W1, serial |
| C3b.1 | Treasure re-grant and lost toast | `mobs-c3b` | W2, serial |
| C3b.2 | Esc panel, host status, switch-off toast | `mobs-c3b` | W2, serial |
| C3b.3 | Parents panel | `mobs-c3b` | W2, serial |
| C4b.1 | e2e harness changes, M1 to M4, M2b | `mobs-c4b` | W3, serial |
| C4b.2 | e2e M5 to M12, gate G3 | `mobs-c4b` | W3, serial |
| C5.1 | Docs, R6 lint, siege.md fix, runbook | `mobs-c5` | W4, serial |
| C5.2 | Canary check in `check-dist` | `mobs-c5` | W4, serial |
| C5.3 | Rollout script, dry-run merge, final verification | `mobs-c5` | W4, serial |

### Contract freeze

Two freezes.
- After gate G0a: `src/net/{protocol,wire-fields,mod-wire}.ts` and `server/internal/proto/**` (and `catalog_gen.go`, `mods_gen.go`).
- After gate G0b: `src/mods/{types,api,host-core,host-fake,port-recorder,api-suite,loopback,decode-frames,palette,infer-kind}.ts` and `src/ui/kid-strings.ts`.

A slice that needs a change in a frozen file stops and writes the request in `/tmp/claude-1000/mods-wave-log.md`. The coordinator fixes it on the owning contract branch (`mobs-c0a` or `mobs-c0b`), re-runs that gate, merges it, and tells the other slices to merge `mobs`. A contract fix is a repair pass.

### Wave gate

The coordinator runs the gate, never a slice agent. It keeps the assembled script in `/tmp/claude-1000/wave-gate-c.sh` (not in the repository). The call is `bash /tmp/claude-1000/wave-gate-c.sh <worktree> <absolute-logfile> [--need modhost,smoke,mp-e2e]`. The script checks its arguments: a missing argument, a relative log path (it would land in the worktree), `--need=modhost`, or an unknown `--need` key prints a usage line or an error and exits 2. The script writes the log and ends with a verdict line (`=== VERDICT: PASS` or `FAIL (n items)`) and exits non-zero on any `--- exit [1-9]`. An optional item runs when its file exists; `--need` makes a missing file a failure. `e2e:mp` listens on port 18080 (its own server): run one gate at a time.

```bash
#!/usr/bin/env bash
# Wave gate for plan C. Usage: wave-gate-c.sh <worktree> <absolute-logfile> [--need a,b,c]   or   wave-gate-c.sh --self-test
usage() { echo "usage: wave-gate-c.sh <worktree> <absolute-logfile> [--need modhost,smoke,mp-e2e]   |   wave-gate-c.sh --self-test" >&2; exit 2; }
if [ "${1:-}" = "--self-test" ]; then
	t="$(mktemp -d)"
	GATE_FAKE=ok  bash "$0" "$t" "$t/ok.log"  >/dev/null 2>&1; a=$?
	GATE_FAKE=bad bash "$0" "$t" "$t/bad.log" >/dev/null 2>&1; b=$?
	GATE_FAKE=ok  bash "$0" "$t" "$t/x.log" --need nonsense >/dev/null 2>&1; c=$?   # an unknown key is an error
	GATE_FAKE=ok  bash "$0" "$t" "$t/y.log" --need=modhost  >/dev/null 2>&1; d=$?   # the = form is an error, not silently ignored
	GATE_FAKE=ok  bash "$0" "$t" "relative.log"             >/dev/null 2>&1; e=$?   # a relative log path is an error
	bash "$0" >/dev/null 2>&1; f=$?                                                    # no arguments: usage
	if [ "$a" = 0 ] && [ "$b" = 1 ] && grep -q 'VERDICT: FAIL' "$t/bad.log" && [ "$c" = 2 ] && [ "$d" = 2 ] && [ "$e" = 2 ] && [ "$f" = 2 ]; then echo "self-test ok"; exit 0; fi
	echo "self-test FAILED (ok=$a bad=$b nonsense-key=$c need-equals=$d relative-log=$e no-args=$f)" >&2; exit 1
fi
[ $# -ge 2 ] || usage
[ -d "$1" ] || usage
case "$2" in /*) ;; *) usage ;; esac
NEED=""
if [ $# -gt 2 ]; then
	[ $# -eq 4 ] && [ "$3" = "--need" ] || usage
	NEED="$4"
fi
for k in ${NEED//,/ }; do
	case "$k" in modhost|smoke|mp-e2e) ;; *) echo "unknown --need key: $k" >&2; exit 2 ;; esac
done
NEED=",$NEED,"
cd "$1" || exit 2
L="$2"; : > "$L"
run() { local label="$1"; shift; echo "=== $label" >> "$L"; "$@" >> "$L" 2>&1; echo "--- exit $?" >> "$L"; }
optional() {   # optional <key> <file> <label> <command...>: runs when the file exists, else notes it (a failure if the key is in --need)
	local key="$1" file="$2" label="$3"; shift 3
	if [ -f "$file" ]; then run "$label" "$@"
	else
		echo "=== $label" >> "$L"; echo "no $file yet" >> "$L"
		if [[ "$NEED" == *",$key,"* ]]; then echo "--- exit 1" >> "$L"; else echo "--- exit 0" >> "$L"; fi
	fi
}
verdict() {
	echo "=== ALL DONE" >> "$L"
	local bad; bad=$(grep -c -- '--- exit [1-9]' "$L")
	if [ "$bad" = 0 ]; then echo "=== VERDICT: PASS" | tee -a "$L"; exit 0; fi
	echo "=== VERDICT: FAIL ($bad items)" | tee -a "$L"; exit 1
}
if [ -n "${GATE_FAKE:-}" ]; then run "fake ok" true; [ "$GATE_FAKE" = bad ] && run "fake bad" false; verdict; fi

run "1 typecheck" npm run typecheck
run "2 npm test" npm test
run "3a api tsc" bash -c 'cd api && npx tsc --noEmit'
run "3b api vitest" bash -c 'cd api && npx vitest run'
run "4a test:bot" npm run test:bot
run "4b bots:test" npm run bots:test
run "5b go vet+race" bash -c 'cd server && ~/.local/go/bin/go vet ./... && ~/.local/go/bin/go test -race -count=1 ./...'
run "5c catalog+mods gen" npx tsx scripts/gen-server-catalog.ts --check
run "6a build" npm run build
optional modhost packages/minicraft-bot/vite.modhost.config.ts "6c modhost" bash -c 'npm run build:modhost && test -s dist-modhost/modhost.mjs'
run "6d check-dist" npx tsx scripts/check-dist.ts   # from C5.2 on, add --canary
run "7 e2e:mods" env MODS_E2E_SCRATCH=/tmp/claude-1000/gate-e2e-mods npm run e2e:mods
run "7b e2e:siege" env MODS_E2E_SCRATCH=/tmp/claude-1000/gate-e2e-siege npm run e2e:siege
run "7c e2e:mp" env MP_E2E_SCRATCH=/tmp/claude-1000/gate-e2e-mp npm run e2e:mp
optional smoke scripts/modhost-smoke.ts "7d smoke:modhost" env MODS_E2E_SCRATCH=/tmp/claude-1000/gate-smoke npm run smoke:modhost
optional mp-e2e scripts/siege-mp-e2e.ts "7e e2e:siege-mp" env MODS_E2E_SCRATCH=/tmp/claude-1000/gate-e2e-mp2 npm run e2e:siege-mp
run "8 atlas" npm run build-atlas
verdict
```

Task P0 step 3 runs `bash /tmp/claude-1000/wave-gate-c.sh --self-test`: it runs the script with a fake passing item (exit 0 expected), a fake failing item (exit 1 and a `VERDICT: FAIL` line expected), an unknown `--need` key, `--need=modhost`, a relative log path and no arguments (each exit 2 expected). A script that masks a failure, or that ignores an argument error, goes red here.

| Gate | After | Items | `--need` |
|---|---|---|---|
| G0a | C0a.3 | by hand: `npm run typecheck`, `npx vitest run src/net`, `npm run test:bot`, `cd server && go vet ./... && go test -race -count=1 ./...`, `gen-server-catalog --check` | none |
| G0b | C0b.3 | all items | none |
| G1 | W1.M (all four slices merged) | all items | `modhost` |
| G1b | C4a merged | all items | `modhost,smoke` |
| G2 | C3b | all items | `modhost,smoke` |
| G3 | C4b | all items | `modhost,smoke,mp-e2e` |
| G4 | C5 | all items on a fresh clone of the final `mobs` tip, e2e ×3 | `modhost,smoke,mp-e2e` |

Baselines at `mobs` f3655ce (re-measure in P0 and write them in the wave log): root 266 files / 3708 passed + 1 skipped; nopack 70; shipped 21; api 147 + 1 skipped; `test:bot` 240; `bots:test` 1986 (older figure). A red gate blocks the next step. No test is deleted or weakened except the named pins: `CLIENT_VERSION` 3 to 4, and the `mods/siege/rules` pins listed in C2b.2.

### Perf and bandwidth checks (by wave)

| When | Check | Limit |
|---|---|---|
| G0a | `mod-bandwidth.test.ts` (TS): the fixture scene and an idle scene | at most 10 KB/s per client active, 1 KB/s idle; `mm` at most 40 bytes |
| G0b | `scripts/funnel-bench.ts` A/B against the `mobs` tip, alternating | no more than 5 % worse. The roster change touches the solo tick path. |
| W1 C1 | `TestModBandwidth`, `TestModOverRate`, a slow-human test | same limits; the world goroutine never blocks on a slow human (that human gets 4002) |
| W1 C2a | `host-loop.test.ts` tick timing, `chunk-window.test.ts` loader | loader starts no chunk after 6 ms; worst slot about 6 + 13 ms |
| W1 C3a | `mp-link.perf.test.ts` (CPU time, not wall time), `tint.test.ts`, headless `perf:bench` | at most 0.5 ms per frame of 20 moves; program count unchanged; bench p95 within +10 % of `/tmp/claude-1000/mods-baselines/perf-bench-baseline.json` |
| C4a | `node-host.sim.test.ts` (real rules, two owners, loopback); smoke RSS with four windows | host tick p95 at most 8 ms with two waves; RSS at most 250 MB (the 400-chunk probe added 117 MB, so the headroom is 60-100 MB) |
| G3 | e2e M2 heartbeat | RSS at most 250 MB |

`perf:bench` runs only headless: `env -u DISPLAY xvfb-run -a -s "-screen 0 1920x1080x24" npm run perf:bench -- --port <free> --gl auto --baseline /tmp/claude-1000/mods-baselines/perf-bench-baseline.json`. Software-GL numbers compare only against that baseline.

### Subagent brief rules

Paste this preamble unchanged at the top of every brief (implementers and reviewers). It repeats the Global Constraints that an agent most often loses.

```
BRIEF PREAMBLE
- Worktree: <path>. Branch: <slice branch>. Run `git branch --show-current` before every commit. It must print the slice branch.
- Stage explicit paths only. Never `git add -A` or `git add .`. Trailer: Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>.
  Use /usr/bin/git only when the RTK rewrite breaks `git` itself. Never use it to skip a hook.
- No push, no merge into staging, no deploy, no tag push. Only the coordinator merges slice branches into `mobs`.
- Ports: take a free port from freePort(). Never use 5173-5175, 7777 or 8080 (8080 is the live server).
  Kill a server only by port (`fuser -k <port>/tcp`), only a port your script started. Never `pkill` or `killall`.
- Environment: every test start of mcserver deletes MC_GCS_BUCKET, MC_TOKEN and MC_MIN_CLIENT, passes `-gcs-bucket ''`,
  sets MC_MOD_TOKEN only for the test, and passes the Vite origin to `-origins`. Each Vite run has its own VITE_CACHE_DIR per port.
- Browsers: headless, `--mute-audio`, abort every request not to localhost.
- Never touch noah.leap-forward.ca, minicraft-server.leap-forward.ca, bots/.env.live, ~/minicraft-mp (not even to read), any minicraft-* unit. Never run systemctl.
- Write probe files under /tmp/claude-1000/<slice>-probe/, never in the tree.
- Append every mutation result to /tmp/claude-1000/mods-wave-log.md.
- Run things. A reviewer who only reads has bought nothing: apply the mutation, see the test red, restore. A repair pass gets its own review and its own gate.
- Write briefs, reports and commit messages in ASD-STE100 English.
```

## File map

Create (C) or modify (M). Each row equals the union of the `Files:` lines of the slice's tasks.

| Slice | Files |
|---|---|
| **C0a** (`mobs-c0a`) | M `src/net/protocol.ts`, `src/net/wire-fields.ts`, `src/net/protocol.test.ts`, `src/net/protocol-docs.test.ts`, `src/net/mp-client.ts` (the `FATAL` line only), `docs/protocol.md`, `packages/minicraft-bot/test/parity.test.ts`; M only if `tsc` flags them: `src/net/mp-client.test.ts`, `src/ui/mp-menu-model.test.ts`, `packages/minicraft-bot/test/fixtures.ts`; C `src/net/mod-wire.ts`, `src/net/mod-wire.test.ts`, `src/net/mod-bandwidth.test.ts`, `src/net/testdata/mod-bandwidth.ndjson`, `scripts/gen-mod-bandwidth.ts`; M `src/mods/types.ts`, `src/mods/check.ts`, `src/mods/check.test.ts`, `mods/siege/pack.ts`, `scripts/gen-server-catalog.ts`; C `src/mods/gen-server-catalog.test.ts`; M `server/internal/proto/{proto.go,validate.go,validate_test.go,messages_test.go,fields_test.go,catalog_gen.go}`, `server/internal/hub/world.go` (one call site); C `server/internal/proto/{mods.go,mods_gen.go,mods_gen_test.go}`, `server/internal/proto/testdata/msg-mod*.json`; M `server/internal/proto/testdata/{fields.json,msg-welcome.json,msg-hello.json,msg-join.json,msg-worlds-row.json}` |
| **C0b** (`mobs-c0b`) | C `src/ui/kid-strings.ts`, `src/ui/kid-strings.test.ts`, `src/mods/palette.ts`, `src/mods/palette.test.ts`, `src/mods/infer-kind.ts`, `src/mods/infer-kind.test.ts`, `src/mods/infer-kind.vectors.json`; M `mods/siege/strings.test.ts` (imports the shared lint); M `src/mods/{types,api,host-core,host-fake,host-browser,port-recorder,mod-drawing,api-suite}.ts` and their tests `api.test.ts`, `api-v2.test.ts`, `host-core.test.ts`, `host-fake.test.ts`, `host-browser.test.ts`, `mod-drawing.test.ts`; C `src/mods/roster.fake.test.ts`, `src/mods/loopback.ts`, `src/mods/loopback.test.ts`, `src/mods/decode-frames.ts`, `src/mods/decode-frames.test.ts` |
| **C1** (`mobs-c1`) | M `server/internal/config/config.go` (+ test), `server/internal/store/store.go` (+ `store_test.go`), `server/internal/hub/world.go`, `server/internal/net/{conn,http,registry}.go`, `server/cmd/mcserver/main.go`; C `server/internal/hub/{mods,modedit,modlose,reserve,modstore}.go`, `server/internal/hub/{mods,modedit,modframe,modlose,modstore}_test.go`, `server/internal/net/hostseen.go`, `server/internal/net/{hostseen,mods,mods_routes,mods_relay,mods_bandwidth}_test.go`, `server/internal/e2e/compat_test.go`, `server/scripts/compat-check.sh`. It never edits `server/internal/proto/**`. |
| **C2a** (`mobs-c2a`) | C `packages/minicraft-bot/src/{mod-client,node-port,chunk-window,drawn-state,node-feed,node-host,host-loop,host-runner,host-ops,modhost}.ts`; C `packages/minicraft-bot/test/{mod-client,node-port,chunk-window,drawn-state,node-feed,host-loop,host-runner,host-ops,restart,fall-ack}.test.ts`, `test/node-host.suite.devpack.test.ts`, `test/node-port.helpers.ts`; M `packages/minicraft-bot/src/{guard-plugin,bot-world}.ts`, `packages/minicraft-bot/test/guard.test.ts`; C `packages/minicraft-bot/{vite.modhost.config.ts,vitest.devpack.config.ts}`, `scripts/modhost.ts`; M root `package.json` (`build:modhost`, `test:bot`), `.gitignore`, `eslint.config.js`, `packages/minicraft-bot/tsconfig.json`; C `server/systemd/mcmod-siege.service`; M `src/engine/world/world.ts`; C `src/engine/world/world.bare.test.ts`. It does not edit `packages/minicraft-bot/src/index.ts`. |
| **C2b** (`mobs-c2b`) | M `mods/siege/rules/*.ts` and their tests, `mods/siege/tuning.ts`, `mods/siege/tuning.test.ts`, `mods/siege/strings.test.ts`; C `mods/siege/siege.mp.sim.test.ts` |
| **C3a** (`mobs-c3a`) | C `src/mods/{mp-link,mp-text,mp-away}.ts`, `src/mods/{mp-link,mp-link.perf,mp-text,mp-away,mp-wiring}.test.ts`, `src/engine/render/tint.test.ts`; M `src/engine/render/mob-renderer.ts` (+ test), `src/net/catalog-filter.ts` (+ test), `src/mods/registry.ts` (+ test), `src/net/mp-sync.ts` (+ test), `src/main.ts`, `src/ui/inventory.ts` (+ test). It does not edit `mp-client.ts` or `mod-drawing.ts`. |
| **C4a** (`mobs-c4a`) | C `scripts/modhost-smoke.ts`, `scripts/lib/mp-harness.ts`, `src/mods/mp-harness.test.ts`, `packages/minicraft-bot/test/{roundtrip,node-host.sim,restart.siege}.test.ts`; M root `package.json` (`smoke:modhost`) |
| **C3b** (`mobs-c3b`) | M `src/ui/{pause-menu,menu,mods-panel}.ts` (+ tests), C `src/ui/menu.test.ts`, `src/net/mp-api.ts` (+ test), `src/game/treasure-grant.ts` (+ test), `src/game/solo-treasure.test.ts`, `src/mods/mp-text.ts`, `src/main.ts`; C `src/ui/mp-mods-menu.test.ts`, `src/game/mp-treasure.test.ts` |
| **C4b** (`mobs-c4b`) | C `scripts/siege-mp-e2e.ts`; M `scripts/lib/mp-harness.ts`, root `package.json` (`e2e:siege-mp`) |
| **C5** (`mobs-c5`) | M `docs/{mods,siege,multiplayer,kingdoms,bots}.md`, `docs/protocol.md` (rollout appendix only), `server/README.md`, project `CLAUDE.md`, `scripts/check-dist.ts`, `src/mods/dist-check.test.ts`; C `server/scripts/siege-mp-rollout.sh`, `src/mods/rollout-script.test.ts`, `src/mods/unit-names.test.ts` |
| P0 and W1.M | none in the repository. The gate script is `/tmp/claude-1000/wave-gate-c.sh`. |

### No-overlap proof

Wave 1:

| Directory | C1 | C2a | C2b | C3a |
|---|---|---|---|---|
| `server/internal/{config,store,hub,net}`, `server/cmd`, `server/scripts`, `server/internal/e2e` | **owns** | no | no | no |
| `server/systemd` | no | **owns** | no | no |
| `packages/minicraft-bot/**`, `scripts/modhost.ts`, `dist-modhost` | no | **owns** | no | no |
| `src/engine/world/world.ts` | no | **owns** | no | no |
| `mods/siege/**` | no | no | **owns** | no |
| `src/mods/mp-*`, `registry.ts`, `src/net/{mp-sync,catalog-filter}.ts`, `src/main.ts`, `src/ui/inventory.ts`, `mob-renderer.ts` | no | no | no | **owns** |
| `package.json`, `.gitignore`, `eslint.config.js` | no | **owns** | no | no |
| C0a and C0b files (frozen) | read-only | read-only | read-only | read-only |

By time, not by wave:
- **C0a and C0b** share `src/mods/types.ts` (C0a adds the flag, C0b the API v3 types). C0b is cut after C0a is merged.
- **C0a and C3a** touch `src/net/mp-client.ts` in no common line: C0a edits the `FATAL` line, and C3a does not edit the file.
- **C0b and C3a** shared `mod-drawing.ts` in v1. In v2 only C0b edits it (the `tint` and `to` pass-through); C3a edits `mob-renderer.ts` only.
- **C0b and C2b** share `mods/siege/strings.test.ts` (C0b swaps the lint copy for the import; C2b adds strings). C2b is cut after C0b.
- **C0a, C1 and C5** share `server/internal/hub/world.go` (C0a one call site, C1 the rest) and `docs/protocol.md` (C0a tables, C5 the appendix). C1 is cut after C0a.
- **C3a, C3b** share `src/main.ts` and `src/mods/mp-text.ts` (C3b is cut after C3a is merged).
- **C2a, C4a, C4b** share root `package.json`; **C4a, C4b** share `scripts/lib/mp-harness.ts`. All three are sequential.

The coordinator checks every branch with `git diff --name-only mobs...<branch>` before the merge. A path outside the rows of its slice blocks the merge.

---

# Task P0: Tag, baselines, gate script (coordinator, before wave 0)

- [ ] **Step 1: Make the local tag** (commands in "Branch, tag and release rule"). Check that `git tag -n1 siege-ab-21bdf8f` prints the message and that nothing was pushed (`git ls-remote --tags origin` is not run: the tag stays local).
- [ ] **Step 2: Write `/tmp/claude-1000/wave-gate-c.sh`** from the script in "Wave gate". It replaces the old `wave-gate.sh` for plan C; do not edit the old file.
- [ ] **Step 3: Self-test the verdict.** Run `bash /tmp/claude-1000/wave-gate-c.sh --self-test`. Expected: `self-test ok`. Then make the script mask a failure on purpose (replace `echo "--- exit $?"` by `echo "--- exit 0"` in `run`), run the self-test again, see `self-test FAILED`, and restore. Write both results in the wave log.
- [ ] **Step 4: Measure the baselines** on the `mobs` tip (`npm test`, `npm run test:bot`, `npm run bots:test`, the Go tests, `perf:bench` and `funnel-bench` headless) and write them in the wave log.
- [ ] **Step 5: Cut `mobs-c0a`.**

---

# Wave 0a: C0a, the wire contract (worktree `mobs-c0a`)

**Worktree:** `../mobs-c0a`, branch `mobs-c0a`. **Files:** the C0a row of the file map. **Group:** serial, critical path. It ends with gate G0a and the first contract freeze. C1 (Go) may start after G0a, while C0b runs.

**Tests of C0a and the build each one is red on**

| Test | Proves | Red on |
|---|---|---|
| `protocol.test.ts` (golden + `CLIENT_VERSION` 4 + `modOff` + optional fields) | TS types match the Go goldens field for field; a welcome with no `mods` compiles | a Go struct with a renamed json tag; `CLIENT_VERSION` 3; `Welcome.mods` required (tsc) |
| `protocol-docs.test.ts` | `docs/protocol.md` tables (frames, events, close codes) match Go and TS | a frame or field only in one place |
| Go `TestGoldenMessages`, `TestMessageFieldNames`, `TestWireFields` | field names; `mods`/`hosts` are `[]`, never null | a field with no json tag |
| `mod-wire.test.ts` | every event round-trips; strict decode; byte pins; rounding | a decoder that accepts NaN; 6 decimals; no 512 cap |
| `mod-bandwidth.test.ts` | an active scene at 10 KB/s or less (broadcast frames plus one client's per-player frames); an idle scene with at most one busy tick per 10 ticks (plus the start) and 1 KB/s or less; the committed fixture equals the recomputed one; importing the generator writes nothing | a fixture file edited by hand; a generator with no main guard; an idle scene that sends every tick |
| Go `TestValidateOpsLegal` | a pack id is legal only when the world lists the pack | a predicate that is `id <= 65535` |
| Go `TestModsGen` | `mods_gen.go` equals the range in `mods/siege/pack.ts` | a range changed in Go only |
| `gen-server-catalog.test.ts` | `--check` fails on a changed pack range or `BedrockID` | a range changed in TS only |
| `check.test.ts` (multiplayer rows) | at most 16 research rows, ids at most 32 characters | no check |

**Mutations for the C0a reviewers** (apply, run the named test, see red, restore):

| # | Mutation | Test that must go red |
|---|---|---|
| MC0a-1 | In `proto.go`, rename `json:"mods"` of `Welcome.Mods` to `json:"mod"` | Go `TestMessageFieldNames`, TS `protocol.test.ts` |
| MC0a-2 | `CLIENT_VERSION = 3` | `protocol.test.ts` |
| MC0a-3 | `round2` uses `* 1e6` | the rounding case of `mod-wire.test.ts` (the byte pin already uses 2-decimal numbers) |
| MC0a-4 | `decodeEvents` drops the `Number.isFinite` check | `mod-wire.test.ts` strict decode |
| MC0a-5 | `LegalIDs` returns `id <= 65535` | `TestValidateOpsLegal` |
| MC0a-6 | `mods_gen.go` range 1100-1298 | Go `TestModsGen` (and the TS `--check`) |
| MC0a-7 | `BedrockID` set to 34 in `catalog_gen.go` | `gen-server-catalog.test.ts` |
| MC0a-8 | remove the main guard from `gen-mod-bandwidth.ts` | `mod-bandwidth.test.ts` (import writes the file) |
| MC0a-9 | the idle scene sends its countdown line every tick | `mod-bandwidth.test.ts` idle case: 100 busy ticks against a limit of 11. The byte bound alone does not catch it (about 928 B/s against the 1,000 limit; the correct scene sends about 110 B/s), so the tick count is the assertion that goes red. |
| MC0a-10 | `Welcome.mods` made required in `protocol.ts` | `npm run typecheck` (the no-`mods` literal) |

---

### Task C0a.1: Wire types, Go structs, goldens, docs, version

**Files:**
- Modify: `src/net/protocol.ts`, `src/net/wire-fields.ts`, `src/net/protocol.test.ts`, `src/net/protocol-docs.test.ts`, `src/net/mp-client.ts` (the `FATAL` set only), `docs/protocol.md`, `packages/minicraft-bot/test/parity.test.ts` (`[3, 100, 5, 1.6]` becomes `[4, 100, 5, 1.6]`)
- Modify only if `tsc` flags them: `src/net/mp-client.test.ts`, `src/ui/mp-menu-model.test.ts`, `packages/minicraft-bot/test/fixtures.ts`. With optional `mods`/`hosts` fields none should break; run `npm run typecheck` (it covers both projects) and write the list of flagged files in the wave log.
- Modify: `server/internal/proto/{proto.go,messages_test.go,fields_test.go}`, `server/internal/proto/testdata/{fields.json,msg-welcome.json,msg-hello.json,msg-join.json,msg-worlds-row.json}`
- Create: `server/internal/proto/mods.go`, `server/internal/proto/testdata/msg-{mod-up,mod-set,mod-lose,mod,mods,mod-host,mod-reset,mod-store,mod-ack}.json`

**Interfaces:**
- Consumes: the existing `Hello`, `Welcome`, `PlayerInfo`, `Join`, `WorldListing`, `ErrorMsg`, `CLOSE`, `ExtrasData`, `fields<T>()`.
- Produces (TS, `src/net/protocol.ts`):

```ts
export const CLIENT_VERSION = 4;
CLOSE.modOff = 4010;                                   // in the CLOSE object and in the FATAL set of mp-client.ts
Hello.mod?: string;                                    // only the host sends it
Welcome.mods?: string[]; Welcome.hosts?: string[];     // OPTIONAL in TS (an old server omits them). The Go server always sends both.
PlayerInfo.key?: string;  Join.key?: string;           // the player's NameKey
WorldListing.mods?: string[];                          // enabled names; optional in TS, always sent by Go
export type ExtrasData = Partial<Pick<PlayerSave, 'inventory' | 'tools' | 'hotbar' | 'selected'>> & { research?: string[]; mods?: { on: string[] } };
export type ModUpState = { on: boolean; away: boolean; research: string[]; fresh: boolean };
export type ModUpCraft = { recipe: string; kind: 'block' | 'pickaxe' | 'research' };
export type ModUpMsg = { t: 'mod-up'; mod: string; kind: 'state' | 'craft'; data: ModUpState | ModUpCraft; by?: number };
export type ModSetMsg = { t: 'mod-set'; mod: string; scope: string; key: string; value: unknown; rid: number };
export type ModLoseMsg = { t: 'mod-lose'; rid: number; owner: string; cells: Array<[number, number, number]>; note?: string };
export type ModMsg = { t: 'mod'; mod: string; n: number; to?: number; ev: unknown[] };
export type ModsMsg = { t: 'mods'; mods: string[] };
export type ModHostMsg = { t: 'mod-host'; mod: string; up: boolean };
export type ModResetMsg = { t: 'mod-reset'; mod: string };
export type ModStoreMsg = { t: 'mod-store'; mod: string; scope: string; data: Record<string, unknown> };
export type ModAckMsg = { t: 'mod-ack'; rid: number; ok: boolean; err?: ModAckErr };
export const MOD_ACK_ERRS = ['no-owner','no-kingdom','outside','no-treasure','bedrock','too-many','rate','scope-full','too-big','bad-scope'] as const;
export type ModAckErr = (typeof MOD_ACK_ERRS)[number];
// ClientMsg gains ModUpMsg | ModSetMsg | ModLoseMsg | ModMsg. ServerMsg gains ModMsg | ModsMsg | ModHostMsg | ModResetMsg | ModStoreMsg | ModAckMsg.
// CLIENT_MSG_TYPES gains 'mod-up','mod-set','mod-lose','mod'. SERVER_MSG_TYPES gains 'mod','mods','mod-host','mod-reset','mod-store','mod-ack'.
```

- Produces (Go, `proto.go` and `mods.go`):

```go
const CloseModOff = 4010
const (TModUp = "mod-up"; TModSet = "mod-set"; TModLose = "mod-lose"; TMod = "mod"; TMods = "mods"; TModHost = "mod-host"; TModReset = "mod-reset"; TModStore = "mod-store"; TModAck = "mod-ack")
type Hello struct { ...; Mod string `json:"mod,omitempty"` }
type Welcome struct { ...; Mods []string `json:"mods"`; Hosts []string `json:"hosts"` }
type PlayerInfo struct { ...; Key string `json:"key,omitempty"` }
type Join struct { ...; Key string `json:"key,omitempty"` }
type WorldListing struct { ...; Mods []string `json:"mods"` }
type ModUp struct { T string `json:"t"`; Mod string `json:"mod"`; Kind string `json:"kind"`; Data json.RawMessage `json:"data"`; By int `json:"by,omitempty"` }
type ModSet struct { T string `json:"t"`; Mod string `json:"mod"`; Scope string `json:"scope"`; Key string `json:"key"`; Value json.RawMessage `json:"value"`; Rid int64 `json:"rid"` }
type ModLose struct { T string `json:"t"`; Rid int64 `json:"rid"`; Owner string `json:"owner"`; Cells [][3]int `json:"cells"`; Note string `json:"note,omitempty"` }
type ModFrame struct { T string `json:"t"`; Mod string `json:"mod"`; N int64 `json:"n"`; To int `json:"to,omitempty"`; Ev json.RawMessage `json:"ev"` }
type Mods struct { T string `json:"t"`; Mods []string `json:"mods"` }
type ModHost struct { T string `json:"t"`; Mod string `json:"mod"`; Up bool `json:"up"` }
type ModReset struct { T string `json:"t"`; Mod string `json:"mod"` }
type ModStore struct { T string `json:"t"`; Mod string `json:"mod"`; Scope string `json:"scope"`; Data json.RawMessage `json:"data"` }
type ModAck struct { T string `json:"t"`; Rid int64 `json:"rid"`; Ok bool `json:"ok"`; Err string `json:"err,omitempty"` }
const (ModErrNoOwner = "no-owner"; ModErrNoKingdom = "no-kingdom"; ModErrOutside = "outside"; ModErrNoTreasure = "no-treasure"; ModErrBedrock = "bedrock"; ModErrTooMany = "too-many"; ModErrRate = "rate"; ModErrScopeFull = "scope-full"; ModErrTooBig = "too-big"; ModErrBadScope = "bad-scope")
const (MaxModFrameBytes = 64 << 10; MaxModUpBytes = 1 << 10; MaxModEvents = 512; MaxModScopeBytes = 96 << 10; MaxModScopes = 64; MaxModLoseCells = 4096; MaxModNote = 120; MaxModsPerWorld = 8; ModEditOpsPerSec = 4096; ModFrameBytesPerSec = 256 << 10; ModFrameBurstBytes = 512 << 10; ModUpPerSec = 4; ModUpBurst = 8; MinClientWithMods = 4)
const (ModLoseGap = 5 * time.Second; ModReserve = 2 * time.Minute; HostSeenFor = 15 * time.Second)
```

- [ ] **Step 1: Write the failing tests.** In `server/internal/proto/messages_test.go` add the nine new samples to `sampleMessages()`, `Mods`/`Hosts`/`Key`/`Mod` to the existing samples, and the new names to the `want` map of `TestMessageFieldNames`. In `fields_test.go` add the nine roots to `wireRoots()`.

```go
// in sampleMessages(): the new frames
"mod-up":    ModUp{T: TModUp, Mod: "siege", Kind: "state", By: 2, Data: json.RawMessage(`{"on":true,"away":false,"research":["siege_shooters"],"fresh":true}`)},
"mod-set":   ModSet{T: TModSet, Mod: "siege", Scope: "noah", Key: "director", Rid: 7, Value: json.RawMessage(`{"v":1}`)},
"mod-lose":  ModLose{T: TModLose, Rid: 8, Owner: "noah", Cells: [][3]int{{505, 64, 100}}, Note: "Next time it can break blocks near it."},
"mod":       ModFrame{T: TMod, Mod: "siege", N: 1234, To: 2, Ev: json.RawMessage(`[["mm",5,12.5,64,30.25,1.57]]`)},
"mods":      Mods{T: TMods, Mods: []string{"siege"}},
"mod-host":  ModHost{T: TModHost, Mod: "siege", Up: true},
"mod-reset": ModReset{T: TModReset, Mod: "siege"},
"mod-store": ModStore{T: TModStore, Mod: "siege", Scope: "", Data: json.RawMessage(`{"ammo":{"v":1}}`)},
"mod-ack":   ModAck{T: TModAck, Rid: 8, Ok: false, Err: ModErrOutside},
```

In `src/net/protocol.test.ts`: add the nine file names to `files`; change the `CLIENT_VERSION` case to 4; add `modOff: 4010` to the `CLOSE` equality.

```ts
describe('mod wire (spec C §5)', () => {
	it('the new golden frames have exactly the TS fields', () => {
		for (const name of ['mod-up', 'mod-set', 'mod-lose', 'mod', 'mods', 'mod-host', 'mod-reset', 'mod-store', 'mod-ack']) {
			expect(keysOf(golden(`msg-${name}.json`)), name).toEqual([...WIRE_FIELDS[name]].sort());
		}
	});
	it('the Go server sends mods and hosts, players and join carry key, worlds-row carries mods, hello may carry mod', () => {
		const w = golden<Welcome>('msg-welcome.json');
		expect(w.mods).toEqual(['siege']);
		expect(w.hosts).toEqual(['siege']);
		expect(w.players[0].key).toBe('emma');
		expect(golden<{ key?: string }>('msg-join.json').key).toBe('léa');
		expect(golden<WorldListing>('msg-worlds-row.json').mods).toEqual(['siege']);
		expect(golden<Hello>('msg-hello.json').mod).toBe('siege');
	});
	it('an old server welcome (no mods, no hosts) is a valid Welcome', () => {
		// Fails `tsc` (and so `npm run typecheck`) if the fields are required.
		const old: Welcome = { t: 'welcome', you: 1, world: { uuid: 'u', name: 'W', seed: 1, gen: 4, height: 256, mustMine: false }, spawn: { mode: 'first', x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, extras: {}, players: [], seq: 0, catalogMax: 1009 };
		expect(old.mods ?? []).toEqual([]);
	});
	it('MOD_ACK_ERRS are exactly the ModErr constants of proto/mods.go', () => {
		const go = readFileSync('server/internal/proto/mods.go', 'utf8');
		const codes = [...go.matchAll(/\bModErr\w+\s*=\s*"([a-z-]+)"/g)].map((m) => m[1]);
		expect(codes).toHaveLength(10);
		expect([...MOD_ACK_ERRS].sort()).toEqual(codes.sort());
	});
});
```

- [ ] **Step 2: Run them red.**
  - `cd server && ~/.local/go/bin/go test ./internal/proto/ -run 'TestGoldenMessages|TestMessageFieldNames|TestWireFields' -count=1` → FAIL: undefined `ModUp`.
  - `npx vitest run src/net/protocol.test.ts` → FAIL: golden files missing, `CLIENT_VERSION` is 3.
- [ ] **Step 3: Write the Go structs and constants (`proto.go`, `mods.go`).** `Welcome.Mods` and `Welcome.Hosts` have no `omitempty`. Run `go test ./internal/proto -run 'TestGoldenMessages|TestWireFields' -update -count=1` to write the goldens. Read each new `testdata/msg-*.json` once.
- [ ] **Step 4: Write the TS types, `wire-fields.ts` rows, `CLIENT_VERSION` 4, `CLOSE.modOff`, the `FATAL` entry.** `wire-fields.ts` keys follow the golden names: `'mod-up'`, `'mod-set'`, `'mod-lose'`, `'mod'`, `'mods'`, `'mod-host'`, `'mod-reset'`, `'mod-store'`, `'mod-ack'`, and the new fields in `hello`, `welcome`, `welcome.players`, `join`, `worlds-row`.
- [ ] **Step 5: Write `docs/protocol.md`.** Add: the nine frame rows in the message tables (fields column uses the existing grammar, `?` for optional), close code 4010 in the close table, `hello.mod`, `welcome.mods/hosts`, `players[].key`, `join.key`, the HTTP rows `GET /mod/worlds?mod=` and `PUT /worlds/{uuid}/mods`, and a "Mod roles" paragraph (the `MC_MOD_TOKEN` role, 4007/1008/4010). Run `npx vitest run src/net/protocol-docs.test.ts`.
- [ ] **Step 6: Run green.** `go test -race -count=1 ./internal/proto/...`; `npx vitest run src/net packages/minicraft-bot/test/parity.test.ts` (after `npm run build:bot`); `npm run typecheck`.
- [ ] **Step 7: Commit.** `feat(siege-mp): wire contract, Go structs, goldens, docs, CLIENT_VERSION 4 (C0a.1)`.

---

### Task C0a.2: `mod-wire.ts`, the event codec, the bandwidth fixture

**Files:**
- Create: `src/net/mod-wire.ts`, `src/net/mod-wire.test.ts`, `src/net/mod-bandwidth.test.ts`, `scripts/gen-mod-bandwidth.ts`, `src/net/testdata/mod-bandwidth.ndjson`
- Modify: `src/net/protocol.test.ts` (add: `MOD_LIMITS` equal the Go constants), `docs/protocol.md` (events table), `src/net/protocol-docs.test.ts` (events table check)

**Interfaces:**
- Consumes: `ModMsg` from C0a.1.
- Produces (`src/net/mod-wire.ts`, imported by the host in Node and by the browser):

```ts
export const MOD_LIMITS = { maxEvents: 512, maxFrameBytes: 65536, maxString: 64, maxCells: 4096, maxToast: 120 } as const;
export const MOD_EVENT_CODES = ['ms','mm','mh','mr','mc','fs','fp','fb','fc','fk','sd','mk','hl','hb','hc','to','gv','lo'] as const;
export type Vec = [number, number, number];
export type ModEvent =
	| { c: 'ms'; id: number; model: string; x: number; y: number; z: number; yaw: number; tint: string | null }
	| { c: 'mm'; id: number; x: number; y: number; z: number; yaw: number }
	| { c: 'mh'; id: number }
	| { c: 'mr'; id: number; how: 0 | 1 }                       // 0 silent, 1 puff
	| { c: 'mc' }
	| { c: 'fs'; look: string; speed: number; arc: number; from: Vec; to: Vec }
	| { c: 'fp'; x: number; y: number; z: number; color: number; n: number }
	| { c: 'fb'; x: number; y: number; z: number; radius: number }
	| { c: 'fc'; key: string; cells: Vec[] | null; stage: number }
	| { c: 'fk'; prefix: string }
	| { c: 'sd'; name: string; at: Vec | null; gain: number }
	| { c: 'mk'; key: string; marker: { x: number; z: number; label: string; color: string } | null }
	| { c: 'hl'; row: string; text: string | null; color: string | null; big: boolean }
	| { c: 'hb'; row: string; fraction: number | null; color: string | null }
	| { c: 'hc' }
	| { c: 'to'; text: string; merge: string | null }
	| { c: 'gv'; item: string; count: number; hotbar: boolean }
	| { c: 'lo'; note: string };
export const BROADCAST_CODES: ReadonlySet<string>;   // ms mm mh mr mc fs fp fb fc fk mk
export const PER_PLAYER_CODES: ReadonlySet<string>;  // hl hb hc to gv lo, and sd (a sd without a target goes to all)
export const round2: (v: number) => number;           // Math.round(v * 100) / 100
export function encodeEvent(e: ModEvent): unknown[];  // first item is the code; numbers rounded to 0.01
export function decodeEvents(raw: unknown): ModEvent[];   // strict: never throws; skips an unknown code or a bad shape; at most 512; strings cut to maxString; cells at most maxCells
export function splitEvents(evs: readonly ModEvent[]): unknown[][];   // encodes and groups so that each group fits one frame under 60,000 bytes; [] for no events. NodePort sends one `link.mod(n, group, to)` per group.
export function encodeFrames(mod: string, n: number, evs: readonly ModEvent[], to?: number): string[];   // JSON `mod` frames built from splitEvents (tests and the fixture); [] for no events
```

- [ ] **Step 1: Write the failing test `src/net/mod-wire.test.ts`.**

```ts
import { describe, it, expect } from 'vitest';
import { decodeEvents, encodeEvent, encodeFrames, MOD_EVENT_CODES, type ModEvent } from './mod-wire';

const SAMPLES: ModEvent[] = [
	{ c: 'ms', id: 3, model: 'zombie', x: 12.5, y: 64, z: 30.25, yaw: 1.57, tint: '#ff8a00' },
	{ c: 'mm', id: 3, x: 12.55, y: 64, z: 30.3, yaw: 1.6 },
	{ c: 'mh', id: 3 },
	{ c: 'mr', id: 3, how: 1 },
	{ c: 'mc' },
	{ c: 'fs', look: 'pebble', speed: 14, arc: 0.5, from: [1, 2, 3], to: [4, 5, 6] },
	{ c: 'fp', x: 1, y: 2, z: 3, color: 0x88aa44, n: 8 },
	{ c: 'fb', x: 1, y: 2, z: 3, radius: 3 },
	{ c: 'fc', key: 'treasure:noah', cells: [[505, 64, 100]], stage: 4 },
	{ c: 'fk', prefix: 'mod:siege:' },
	{ c: 'sd', name: 'pop', at: [1, 2, 3], gain: 0.6 },
	{ c: 'sd', name: 'horn', at: null, gain: 1 },
	{ c: 'mk', key: 'gate:noah:0', marker: { x: 10, z: 20, label: 'Gate', color: '#ff0000' } },
	{ c: 'hl', row: 'wave', text: 'Wave 2: 5 left', color: '#ffffff', big: false },
	{ c: 'hb', row: 'wave', fraction: 0.5, color: null },
	{ c: 'hc' },
	{ c: 'to', text: 'Got a bone!', merge: 'drop' },
	{ c: 'gv', item: 'bone', count: 2, hotbar: false },
	{ c: 'lo', note: 'Your treasure fell!' },
];

describe('mod-wire', () => {
	it('has a sample for every event code', () => {
		expect(SAMPLES.map((e) => e.c).filter((c, i, a) => a.indexOf(c) === i).sort()).toEqual([...MOD_EVENT_CODES].sort());
	});
	it('every event round-trips through JSON', () => {
		for (const e of SAMPLES) expect(decodeEvents(JSON.parse(JSON.stringify([encodeEvent(e)]))), e.c).toEqual([e]);
	});
	it('rounds numbers to 0.01', () => {
		expect(encodeEvent({ c: 'mm', id: 1, x: 1.23456, y: 2, z: 3, yaw: 0.004 })).toEqual(['mm', 1, 1.23, 2, 3, 0]);
	});
	it('an mm event is at most 40 bytes at the largest legal values', () => {
		const worst = JSON.stringify(encodeEvent({ c: 'mm', id: 99999, x: 511.99, y: 255.99, z: 511.99, yaw: -3.14 }));
		expect(worst.length).toBeLessThanOrEqual(40);
	});
	it('decode skips NaN, Infinity, null numbers, long strings, unknown codes and bad shapes, and never throws', () => {
		const raw = JSON.parse('[["mm",1,1e999,0,0,0],["mm",2,null,0,0,0],["zz",1],["mh"],"x",null,["mh",7]]') as unknown[];
		raw.push(['mm', NaN, 0, 0, 0, 0], ['to', 'x'.repeat(5000), null]);
		const got = decodeEvents(raw);
		expect(got.filter((e) => e.c === 'mm')).toEqual([]);
		expect(got.find((e) => e.c === 'mh')).toEqual({ c: 'mh', id: 7 });
		for (const e of got) if (e.c === 'to') expect(e.text.length).toBeLessThanOrEqual(120);
	});
	it('keeps at most 512 events and returns [] for a non-array', () => {
		expect(decodeEvents(Array.from({ length: 513 }, (_, i) => ['mh', i]))).toHaveLength(512);
		expect(decodeEvents({ not: 'an array' })).toEqual([]);
	});
	it('encodeFrames sends nothing for no events and splits a big batch under 60,000 bytes', () => {
		expect(encodeFrames('siege', 1, [])).toEqual([]);
		const cells: [number, number, number][] = Array.from({ length: 4096 }, (_, i) => [i % 400, 64, 100]);
		const frames = encodeFrames('siege', 2, [{ c: 'fc', key: 'a', cells, stage: 1 }, { c: 'fc', key: 'b', cells, stage: 1 }]);
		expect(frames.length).toBeGreaterThan(1);
		for (const f of frames) expect(f.length).toBeLessThanOrEqual(60_000);
	});
});
```

  Add to `protocol.test.ts` a `MOD_LIMITS` parity case that reads `server/internal/proto/mods.go` for `MaxModFrameBytes` and `MaxModEvents`. Add the events table to `docs/protocol.md` (one row per code: `Code | Event | Audience`) and a case in `protocol-docs.test.ts` that the codes in the table equal `MOD_EVENT_CODES`.

- [ ] **Step 2: Run red.** `npx vitest run src/net/mod-wire.test.ts` → FAIL (module missing).
- [ ] **Step 3: Write `mod-wire.ts`.** The decoder validates each tuple by code: arity, `typeof x === 'number' && Number.isFinite(x)`, string length cut to `maxString` (`to` text to 120, `fk` prefix and keys to 64), `hl`/`hb` row names by the HUD row pattern `^[A-Za-z0-9_-]{1,24}$`, colours by `^#[0-9a-fA-F]{6}$` (else `null` or the code is skipped), `how` is 0 or 1, cells at most 4,096 and each an integer triple. `splitEvents` groups before 60,000 bytes; spec §5 says one frame per tick, and a split only happens for a very large crack group.
- [ ] **Step 4: Write the fixture generator and the bandwidth test.** `scripts/gen-mod-bandwidth.ts` exports `buildScene()` and `buildIdleScene()`, uses a fixed integer seed (no `Math.random`), and runs its file-writing code only behind a main guard: `if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { ... }`. Importing it writes nothing. The active scene: 100 ticks (10 s), 20 mobs on a straight walk, 6 of them frozen after tick 20 (a frozen mob sends no event: the scene calls the same `DrawnState`-style rule "unchanged rounded pose, no `mm`", written inline here because `DrawnState` comes later; C2a.3 and C2a.4 test the production rule), 10 shots a second (`fs`), an `mh`/`mr`/`sd` every 5 ticks, a `hl`/`hb` pair to one player every 10 ticks. The idle scene: a `hl` countdown line to **one player** once a second (every 10th tick, in `perPlayer`, because `hl` is a per-player code) and static `mk` markers sent once at the start (in `broadcast`). Both scenes return `ticks: { n: number; broadcast: ModEvent[]; perPlayer: Map<number, ModEvent[]> }[]`; the active scene also sends `hl`/`hb` to player 2 and different rows to player 3, so that one client's count holds only its own rows.

```ts
// src/net/mod-bandwidth.test.ts
import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { buildScene, buildIdleScene } from '../../scripts/gen-mod-bandwidth';
import { encodeFrames } from './mod-wire';

const FILE = 'src/net/testdata/mod-bandwidth.ndjson';
const CLIENT = 2;   // one human; the scene sends other rows to player 3, which this client does not receive
/** Bytes per second that ONE client receives: the broadcast frames plus its own per-player frames (`hl` is per-player). */
const bytesPerSecond = (scene: ReturnType<typeof buildScene>) =>
	scene.ticks
		.flatMap((t) => [...encodeFrames('siege', t.n, t.broadcast), ...encodeFrames('siege', t.n, t.perPlayer.get(CLIENT) ?? [], CLIENT)])
		.reduce((s, f) => s + f.length, 0) / (scene.ticks.length / 10);
/** Ticks in which this client gets any frame. */
const busyTicks = (scene: ReturnType<typeof buildScene>) => scene.ticks.filter((t) => t.broadcast.length > 0 || (t.perPlayer.get(CLIENT) ?? []).length > 0).length;

describe('mod bandwidth (spec §12)', () => {
	it('importing the generator writes nothing (the fixture keeps its mtime)', () => {
		const before = statSync(FILE).mtimeMs;
		return import('../../scripts/gen-mod-bandwidth?again').then(() => expect(statSync(FILE).mtimeMs).toBe(before));
	});
	it('the committed fixture equals the recomputed one, byte for byte', () => {
		expect(readFileSync(FILE, 'utf8')).toBe(buildScene().ndjson());
	});
	it('20 mobs with 6 frozen and 10 shots a second stay at 10 KB/s or less per client', () => {
		expect(bytesPerSecond(buildScene())).toBeLessThanOrEqual(10_000);
	});
	it('an idle siege (a countdown line once a second, static markers) sends at most one busy tick per 10 ticks plus the start, and stays at 1 KB/s or less', () => {
		const idle = buildIdleScene();
		expect(busyTicks(idle)).toBeGreaterThan(0);                                        // the scene is not empty
		expect(busyTicks(idle)).toBeLessThanOrEqual(Math.ceil(idle.ticks.length / 10) + 1);   // 11 for 100 ticks; a line every tick makes 100
		expect(bytesPerSecond(idle)).toBeLessThanOrEqual(1_000);                           // about 110 B/s here. A line every tick is about 928 B/s: under the bound, so the tick count above is the check that catches it.
	});
});
```
  (The `?again` import suffix forces a second evaluation under vitest; if the runner ignores it, the implementer replaces that case by `execFileSync('npx', ['tsx', '-e', "import('./scripts/gen-mod-bandwidth.ts')"])` and the same mtime check.)

- [ ] **Step 5: Run green.** `npx vitest run src/net src/net/protocol-docs.test.ts`; `npx tsx scripts/gen-mod-bandwidth.ts` writes the file (run it once, commit the output); the test then compares it.
- [ ] **Step 6: Commit.** `feat(siege-mp): mod-wire event codec, strict decoder, bandwidth fixture (C0a.2)`.

---

### Task C0a.3: `PackDef.multiplayer`, the generated Go table, `BedrockID`, the `ValidateOps` predicate

**Files:**
- Modify: `src/mods/types.ts` (`PackDef.multiplayer?: boolean`, `definePack` default `false`), `src/mods/check.ts`, `src/mods/check.test.ts`, `mods/siege/pack.ts` (`multiplayer: true`), `scripts/gen-server-catalog.ts`, `server/internal/proto/validate.go`, `server/internal/proto/validate_test.go`, `server/internal/proto/catalog_gen.go` (generated), `server/internal/hub/world.go` (the one `ValidateOps` call site, which passes `proto.LegalIDs(nil)`)
- Create: `src/mods/gen-server-catalog.test.ts`, `server/internal/proto/mods_gen.go`, `server/internal/proto/mods_gen_test.go`

**Interfaces:**
- Consumes: `SHIPPED_ALL` from `src/mods/shipped.ts`, `checkPack`, `defaultContext`, `fixturePack`.
- Produces:

```ts
// types.ts
PackDef.multiplayer?: boolean;                      // default false: the rules are roster-aware
// check.ts
export const MP_RESEARCH_ROWS_MAX = 16;  export const MP_RESEARCH_ID_MAX = 32;   // checkPack adds 2 messages for a multiplayer pack
```
```go
// mods_gen.go (generated; DO NOT EDIT)
type ModPack struct { Name string; Lo, Hi int32 }
var ModPacks = []ModPack{{Name: "siege", Lo: 1100, Hi: 1299}}
// catalog_gen.go (generated) gains: const BedrockID = 33   // read from the bedrock row, never typed
// mods.go (hand-written, C0a.1 file; add here)
func KnownPackOf(id int32) (ModPack, bool)          // the pack whose [Lo,Hi] holds id
func LegalIDs(enabled []string) func(id int32) bool // id <= CatalogMax, or in the range of an enabled known pack
func ValidateOps(ops []Op, height int, legal func(id int32) bool) error   // validate.go: the third parameter was catalogMax int
```
- `scripts/gen-server-catalog.ts` gains `--mods-file <path>` (default `server/internal/proto/mods_gen.go`); `--check` compares both generated files. It reads `BedrockID` from the `bedrock` row, as it reads `TreasureID`.

- [ ] **Step 1: Write the failing tests.**

```go
// validate_test.go
func TestValidateOpsLegal(t *testing.T) {
	op := func(id int32) []Op { return []Op{{1, 2, 3, id, 0, 0}} }
	none, siege := LegalIDs(nil), LegalIDs([]string{"siege"})
	for _, c := range []struct {
		name  string
		legal func(int32) bool
		id    int32
		ok    bool
	}{
		{"core id, no pack", none, 1009, true},
		{"pack id, pack not listed", none, 1100, false},
		{"pack id, pack listed", siege, 1100, true},
		{"top of the siege range", siege, 1299, true},
		{"above the siege range", siege, 1300, false},
		{"gap between the core and the first pack", siege, 1010, false},
		{"unknown pack name lists nothing", LegalIDs([]string{"nope"}), 1100, false},
	} {
		if err := ValidateOps(op(c.id), 256, c.legal); (err == nil) != c.ok {
			t.Errorf("%s: id %d: err = %v, want ok = %v", c.name, c.id, err, c.ok)
		}
	}
}

// mods_gen_test.go: the generated table equals the range written in mods/siege/pack.ts.
func TestModsGen(t *testing.T) {
	src, err := os.ReadFile("../../../mods/siege/pack.ts")
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`idRange:\s*\[(\d+),\s*(\d+)\]`).FindSubmatch(src)
	if m == nil {
		t.Fatal("no idRange in mods/siege/pack.ts")
	}
	lo, _ := strconv.Atoi(string(m[1]))
	hi, _ := strconv.Atoi(string(m[2]))
	p, ok := KnownPackOf(int32(lo))
	if !ok || p.Name != "siege" || int(p.Lo) != lo || int(p.Hi) != hi {
		t.Fatalf("ModPacks = %+v, want siege %d-%d", ModPacks, lo, hi)
	}
	if p.Lo <= CatalogMax {
		t.Fatalf("a pack range must lie above CatalogMax %d", CatalogMax)
	}
	if _, ok := KnownPackOf(CatalogMax + 1); ok {
		t.Fatal("the id after CatalogMax belongs to no pack")
	}
}
```
```ts
// check.test.ts
it('a multiplayer pack has at most 16 research rows with ids of at most 32 characters', () => {
	const ctx = defaultContext();
	const rows = (n: number, id = (i: number) => `r${i}`) => Array.from({ length: n }, (_, i) => ({ id: id(i), label: 'R', tier: 1, needs: [one('dirt', 1)] }));
	const base = fixturePack({ multiplayer: true });
	expect(checkPack({ ...base, research: rows(17) }, ctx, { dev: false }).join('\n')).toMatch(/at most 16 research rows/);
	expect(checkPack({ ...base, research: rows(2, () => 'x'.repeat(33)) }, ctx, { dev: false }).join('\n')).toMatch(/ids of at most 32 characters/);
	expect(checkPack({ ...base, research: rows(17), multiplayer: false }, ctx, { dev: false }).join('\n')).not.toMatch(/at most 16/);
});
```
  `gen-server-catalog.test.ts` runs `--check` through `spawnSync('npx', ['tsx', ...])` on temp copies: a `mods_gen.go` with `Hi: 1298` exits 1; a `catalog_gen.go` with `BedrockID = 34` exits 1; the committed files exit 0.
- [ ] **Step 2: Run red.** `go test ./internal/proto -run 'TestValidateOpsLegal|TestModsGen' -count=1` (compile fail); `npx vitest run src/mods/check.test.ts` (FAIL).
- [ ] **Step 3: Implement.** `LegalIDs` closes over a map of enabled names; `ValidateOps` calls `legal(id)` instead of `id > catalogMax`. Keep the other checks unchanged. The `hub/world.go` call becomes `proto.ValidateOps(c.Ops, w.row.Height, proto.LegalIDs(nil))` (C1.3 replaces `nil` with the world's list). Set `multiplayer: true` in `mods/siege/pack.ts` (inside `buildPack`, as a plain property, to keep the bundler rule).
- [ ] **Step 4: Generate.** `npx tsx scripts/gen-server-catalog.ts` writes both Go files. `npx tsx scripts/gen-server-catalog.ts --check` exits 0.
- [ ] **Step 5: Run green.** `go test -race -count=1 ./...` in `server`; `npx vitest run src/mods` and the `mods/siege` tests (`pack.test.ts`).
- [ ] **Step 6: Commit.** `feat(siege-mp): PackDef.multiplayer, mods_gen.go, BedrockID, ValidateOps predicate (C0a.3)`.
- [ ] **Step 7: Gate G0a.** Run the G0a commands of the gate table, then the mutations MC0a-1 to MC0a-10 by a fresh reviewer (brief preamble). Append results to the wave log. Fix and re-gate if anything is red. The coordinator fast-forwards `mobs` to this tip, records the SHA, and tells C1 it may start.

> Note for the reviewer: the siege flag says "roster-aware". The rules become so in C2b. Until C2b merges, nothing enables the pack in a server, so the flag is safe. Gate G1 runs the multiplayer sim.

---

# Wave 0b: C0b, the Mod API v3 contract (worktree `mobs-c0b`)

**Worktree:** `../mobs-c0b`, branch `mobs-c0b`, cut from `mobs` after G0a. **Files:** the C0b row. **Group:** serial; it blocks C2a, C2b and C3a (C1 does not wait for it). It ends with gate G0b and the second contract freeze. **Each task is green on its own** (the old C0.4 and C0.5 are one task now, C0b.2).

**Tests of C0b and the build each one is red on**

| Test | Proves | Red on |
|---|---|---|
| `kid-strings.test.ts`, `palette.test.ts` | the lint (12 words, ban list, the copied cases of the old `strings.test.ts`); four distinct palette colours that wrap | a lint that never matches; a palette with a repeated colour |
| `infer-kind.test.ts` | the shared vectors: facing change is `rotate`, full to empty is `replace` | the old guess that read a swap as `replace` for a rotation, or a rotation as `replace` |
| `roster.fake.test.ts` and `runRosterSuite('fake host')` | HUD, toasts, gives, storage, treasure, zones, sound, colour per player; roster before `init`; `onLeave` for every roster player at `stop()`; `treasure(id)` and `zones()` follow the block | a host that sends A's HUD to B; a `stop()` that skips `onLeave`; a fake that keeps a mined treasure |
| solo suites (`host-fake.test.ts`, `host-browser.test.ts`, spec B sim, `api-v2.test.ts`) and a solo save golden | solo keeps its meaning; a solo save has no `scopes` key | a `playerId` ignored in `give`; `scopes` always created |
| `loopback.test.ts`, `decode-frames.test.ts` | the in-memory link (no raw `edit`), the frame decoder | a link that reorders frames; a link that double-sends an edit |
| suite caps test | the fake host skips no case; the cap list is explicit | a suite that skips silently |

**Mutations for the C0b reviewers**

| # | Mutation | Test that must go red |
|---|---|---|
| MC0b-1 | `createModApi` `hud.line` ignores `playerId` | `roster.fake.test.ts` HUD case |
| MC0b-2 | `playerStorage(id)` returns `storage` for every id | roster storage case |
| MC0b-3 | `HostCore.stop` skips `onLeave` for a roster player | roster `onLeave` case |
| MC0b-4 | `inferKind` returns `replace` for a same-row facing change | `infer-kind.test.ts` |
| MC0b-5 | the fake `treasure(id)` keeps the cell after a mine | the "treasure follows the block" case |
| MC0b-6 | the roster joins after `init` | the init-time HUD line case |
| MC0b-7 | `ModsStore` always writes `scopes` | the solo save golden |
| MC0b-8 | `colorForRosterIndex(4)` returns Blue | `palette.test.ts` |
| MC0b-9 | the loopback double-sends an edit (hook plus `flushEdits`) | `loopback.test.ts` |
| MC0b-10 | the fake host skips a suite case without declaring it | the caps test |
| MC0b-11 | `createModStorage` ignores `refused` | the refused-scope case |

---

### Task C0b.1: Shared helpers: kid-string lint, owner palette, `inferKind`

**Files:**
- Create: `src/ui/kid-strings.ts`, `src/ui/kid-strings.test.ts`, `src/mods/palette.ts`, `src/mods/palette.test.ts`, `src/mods/infer-kind.ts`, `src/mods/infer-kind.test.ts`, `src/mods/infer-kind.vectors.json`
- Modify: `mods/siege/strings.test.ts` (import the lint; remove its copy)

**Interfaces:**
- Produces:

```ts
// kid-strings.ts (pure; no DOM, no game imports)
export const KID_BANNED: readonly string[];            // ['ammo','mod','mods','damage','health','kill','die','dead','blood','gore']
export const KID_MAX_WORDS = 12;
export function lintKidString(s: string): string[];    // problems: a sentence over 12 words, or a banned word. The body is the `lint` of strings.test.ts, moved.
// palette.ts
export const OWNER_PALETTE: readonly { name: string; hex: string }[];   // Orange #ff8a00, Blue #3a5bff, Pink #ff2fd0, Cyan #00e5ff
export function colorForRosterIndex(i: number): string;                 // hex; wraps; a negative index is safe
// infer-kind.ts
export function inferKind(oldId: number, newId: number): EditKind;
// same base row and same `empty` flag -> 'rotate'; newId is air -> 'mine'; oldId is air -> 'place'; both non-air and different (including full <-> empty) -> 'replace';
// oldId === newId or an id outside BLOCKS -> 'world'.
```

- [ ] **Step 1: Write the failing tests.** `kid-strings.test.ts` holds the lint cases that `strings.test.ts` has today (13-word sentence caught, 12 passes, each banned word caught in upper case, a banned word inside a longer word such as "model" passes). `palette.test.ts`:

```ts
// import siege from '../../mods/siege/pack';   (the test file imports the pack to read the mob colours)
it('no palette colour is near a siege mob colour (the beetle spot 0xffe23a, the zombie, the runner, the gate beam)', () => {
	const near = (hex: string, rgb: number) => Math.hypot(parseInt(hex.slice(1, 3), 16) - (rgb >> 16), parseInt(hex.slice(3, 5), 16) - ((rgb >> 8) & 255), parseInt(hex.slice(5, 7), 16) - (rgb & 255)) < 90;
	const mobColours = siege.mobModels.flatMap((m) => m.boxes.flatMap((b) => [b.color, ...(b.accent !== undefined ? [b.accent] : []), ...(b.marks ?? []).map((k) => k.color)]));
	for (const c of OWNER_PALETTE) for (const rgb of mobColours) expect(near(c.hex, rgb), `${c.name} is near ${rgb.toString(16)}`).toBe(false);
});
it('the first four colours are distinct bright hex values and the fifth wraps to the first', () => {
	const hexes = [0, 1, 2, 3].map(colorForRosterIndex);
	expect(new Set(hexes).size).toBe(4);
	for (const h of hexes) expect(h).toMatch(/^#[0-9a-f]{6}$/);
	expect(colorForRosterIndex(4)).toBe(hexes[0]);
	expect(colorForRosterIndex(-1)).toBe(hexes[3]);
});
```
  `infer-kind.test.ts` reads `infer-kind.vectors.json` (rows `[oldName, newName, kind]` by block name so ids can move). Rows: `["air","stone","place"]`, `["stone","air","mine"]`, `["stone","dirt","replace"]`, `["air","berry_turret","place"]`, `["berry_turret","air","mine"]`, `["berry_turret","berry_turret__e","rotate"]` (1108 to 1109: a facing change of the full turret), `["berry_turret","berry_turret__n_empty","replace"]` (1108 to 1112: the full to empty swap of the host), `["stone","stone","world"]`.

```ts
const id = (n: string) => BLOCK_BY_NAME[n].id;
describe('inferKind', () => {
	it.each(vectors.rows as [string, string, string][])('%s -> %s is %s', (a, b, kind) => expect(inferKind(id(a), id(b))).toBe(kind));
	it('the full to empty swap is a replace, not a rotate (the ammo slot must survive the guess)', () => {
		expect(inferKind(variantId(id('berry_turret'), 0, false), variantId(id('berry_turret'), 0, true))).toBe('replace');
	});
	it('an id outside the catalog is world', () => expect(inferKind(-1, id('stone'))).toBe('world'));
});
```
- [ ] **Step 2: Run red** (modules missing). **Step 3: Implement.** In `strings.test.ts` replace the local `BANNED`, `MAX_WORDS` and `lint` by imports (`grep -rn "const BANNED" src mods` finds no other copy). **Step 4: Run green:** `npx vitest run src/ui src/mods mods/siege/strings.test.ts`. **Step 5: Commit** `feat(siege-mp): shared kid-string lint, owner palette, inferKind (C0b.1)`.

---

### Task C0b.2: Mod API v3, per-player `ApiPort`, roster `HostCore`, fake multi host

This task merges the old C0.4 and C0.5: the port types, the hosts that implement them, and the tests change together, so the task is green at its end.

**Files:**
- Modify: `src/mods/{types,api,host-core,host-fake,host-browser,port-recorder,mod-drawing}.ts`; tests `src/mods/{api,api-v2,host-core,host-fake,host-browser,mod-drawing}.test.ts` (the tests that build `ApiPort`/`ApiCtx` literals or call `player()`; `api-v2.test.ts` builds two such literals with `player:` and a 3-field `hud`, so `tsc` flags it)
- Create: `src/mods/roster.fake.test.ts`

**Interfaces:**
- Consumes: `colorForRosterIndex` (C0b.1), `kingdomBox` (`src/net/kingdom-box`), `GeoBox`.
- Produces:

```ts
// types.ts
export type ModPlayer = { id: number; key: string; name: string; x: number; y: number; z: number; away?: boolean; color?: string };
export type ZoneInfo = { ownerKey: string; ownerId: number | null; box: GeoBox };   // x0 > x1 across the seam
ModApi.zones(): readonly ZoneInfo[];                       // solo: []
ModApi.playerStorage(playerId: number): ModApi['storage']; // solo id 0: the same object as `storage`; unknown id: reads empty, set() returns false
ModApi.mobs.spawn(model, x, y, z, opts?: { yaw?: number; tint?: string }): number;
ModApi.sound.play(name, x?, y?, z?, opts?: { gain?: number; to?: number }): void;
// api.ts
export interface ApiPort {
	me(): ModPlayer;                                        // solo: the player (id 0). Multi: { id: 0, key: '', name: <mod> }
	players(): ModPlayer[];                                 // solo: [me()]. Bots never appear.
	count(playerId: number, item: string): number;          // unknown id: 0
	research(playerId: number): ReadonlySet<string>;        // unknown id: empty set
	aim(playerId: number): AimCell | null;
	give(playerId: number, item: string, count: number, hotbar: boolean): boolean;   // unknown id: false
	away(playerId: number): boolean;
	zones(): readonly ZoneInfo[];
	// the v2 ports keep their shape and gain: mobs.spawn(pack, model, x, y, z, yaw, tint?: string), sound.play(pack, name, at, gain, to?: number)
}
export interface ApiCtx {
	hud: { line(playerId: number, text: string | null, opts?: HudRowOpts): void; bar(playerId: number, f: number | null, opts?: HudBarOpts): void; toast(playerId: number, text: string, merge?: string): void };
	playerStorage(playerId: number): ModApi['storage'];
	// the rest as today
}
// host-core.ts
class HostCore {
	playerJoined(p: ModPlayer): void;                       // adds p to the roster (BEFORE a pack's init runs for packs that start later); onJoin(p) runs on every running pack AFTER its init
	playerLeft(p: ModPlayer, why: LeaveWhy): void;          // onLeave(p, why), then clears that player's HUD rows and merge toasts, then removes p
	setAway(id: number, away: boolean): void;
	roster(): ModPlayer[];
	// solo: the roster holds me() BEFORE init (an init-time HUD line reaches him); onJoin(me) runs after init, as today. stop() calls onLeave(me, why) once.
	// multi: stop() calls onLeave(p, why) for EVERY roster player, then dispose.
}
interface CoreEnv {   // additions, all optional so solo is unchanged
	multi?: boolean;
	store: { load(pack: string, scope?: string): Record<string, unknown>; save(pack: string, rec: Record<string, unknown>, scope?: string): void; setEnabled(pack: string, on: boolean): void;
		refused?(pack: string, scope: string): boolean };   // true after the server refused a write of that scope (the node host sets it on a `mod-ack` refusal): `storage.set` on it returns false from then on
	hud: { /* existing */ clearPlayer?(mod: string, playerId: number): void; row?: { line(mod, row, text, opts, playerId?: number): void; bar(mod, row, f, opts, playerId?: number): void } };
	toast(text: string, opts?: { merge?: string; playerId?: number }): void;
}
// host-fake.ts
type FakeOpts = { multi?: boolean; /* existing */ };
class FakeHost {
	addPlayer(o: { name: string; key?: string; x?: number; y?: number; z?: number }): number;   // roster id from 1; key defaults to the lowercase name; color = colorForRosterIndex(its roster order); calls core.playerJoined
	removePlayer(id: number, why?: LeaveWhy): void;
	refuseScope(scope: string): void;                       // makes env.store.refused answer true for that scope
	setAway(id: number, away: boolean): void;
	movePlayer(id: number, x: number, y: number, z: number): void;
	setCount(id: number, item: string, n: number): void;  setResearch(id: number, ids: string[]): void;
	hudOf(id: number): Map<string, HudRowState>;            // id 0 is the same map as rec.hud
	toastsOf(id: number): { text: string; merge?: string }[];  givenTo(id: number): { item: string; count: number; hotbar: boolean }[];
	soundsFor(id: number): SoundCall[];                      // sounds with `to === id`, plus sounds with no `to`
	placeTreasure(x: number, y: number, z: number, playerId?: number): void;   // writes the block, records that player's treasure cell
	readonly zonesNow: ZoneInfo[];
	// FOLLOW THE BLOCK: treasure(id) returns null and zones() drops the zone as soon as the cell no longer holds the treasure id
	// (an edit listener on the fake world does this, like the server's `kingdom-gone`). A test may also call fake.kingdomGone(ownerKey).
}
// ModsStore (host-browser.ts) gains: scopes?: Record<pack, Record<scope, Record<string, unknown>>>   // created on the FIRST scoped write; a solo save never has the key
// rec (port-recorder.ts): mob spawn calls keep `tint`; LiveMob gains `tint: string | null`; sound calls keep `to`
```

- [ ] **Step 1: Write the failing tests `src/mods/roster.fake.test.ts`** (a pack with rules that call the API; use `fixturePack` plus a hook object like `api-suite.ts` rigs do):

```ts
import { describe, it, expect } from 'vitest';
import { createFakeHost } from './host-fake';
import { fixturePack } from './pack-fixture';
import type { ModApi, ModInstance } from './types';

function rig() {
	const hooks: ModInstance = {};
	let api!: ModApi;
	const pack = fixturePack({ rules: () => ({ init: (a) => { api = a; return { tick: () => hooks.tick?.(100), onJoin: (p) => hooks.onJoin?.(p), onLeave: (p, w) => hooks.onLeave?.(p, w) }; } }) });
	const fake = createFakeHost({ packs: [pack], active: ['fix'], multi: true, wraps: true, seed: 3 });
	return { fake, hooks, api: () => api };
}

describe('roster on the fake multi host', () => {
	it('players() lists the roster, each with a distinct palette colour, and me() is the host itself', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		const ps = api().players();
		expect(ps.map((p) => p.id)).toEqual([a, b]);
		expect(new Set(ps.map((p) => p.color)).size).toBe(2);
		expect(api().me()).toMatchObject({ id: 0, key: '' });
	});
	it("A's HUD line never reaches B", () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		api().hud.line(a, 'Wave 1', { row: 'wave' });
		expect(fake.hudOf(a).get('fix:wave')?.text).toBe('Wave 1');
		expect(fake.hudOf(b).size).toBe(0);
	});
	it('give goes to one inventory; an unknown id is refused', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' });
		expect(api().give(a, 'dirt', 2)).toBe(true);
		expect(fake.givenTo(a)).toEqual([{ item: 'dirt', count: 2, hotbar: false }]);
		expect(api().give(99, 'dirt', 2)).toBe(false);
	});
	it('playerStorage is a separate scope per player and survives a leave', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		api().playerStorage(a).set('director', { v: 1 });
		expect(api().playerStorage(b).get('director')).toBeUndefined();
		expect(api().playerStorage(99).set('x', 1)).toBe(false);
		fake.removePlayer(a, 'exit');
		expect(fake.mods.get()?.scopes?.['fix']?.['noah']).toEqual({ director: { v: 1 } });
	});
	it('storage.set returns false for a refused scope and stores nothing', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' });
		fake.refuseScope('noah');
		expect(api().playerStorage(a).set('x', 1)).toBe(false);
		expect(api().playerStorage(a).get('x')).toBeUndefined();
	});
	it('a solo host never writes scopes', () => {
		const solo = createFakeHost({ packs: [fixturePack()], active: ['fix'] });
		solo.step(0.1);
		expect(solo.mods.get()).not.toHaveProperty('scopes');
	});
	it('onJoin and onLeave run once per player, with the reason, and stop() leaves every roster player', () => {
		const { fake, hooks } = rig();
		const log: string[] = [];
		hooks.onJoin = (p) => log.push(`join:${p.name}`);
		hooks.onLeave = (p, why) => log.push(`leave:${p.name}:${why}`);
		const a = fake.addPlayer({ name: 'Noah' });
		fake.addPlayer({ name: 'Ben' });
		fake.removePlayer(a, 'off');
		fake.dispose();                                   // the host stops: every player still on the roster leaves with 'exit'
		expect(log).toEqual(['join:Noah', 'join:Ben', 'leave:Noah:off', 'leave:Ben:exit']);
	});
	it('the roster joins before init: an init-time HUD line of a player already on the roster reaches him', () => {
		const pack = fixturePack({ rules: () => ({ init: (a) => { for (const p of a.players()) a.hud.line(p.id, 'hello', { row: 'main' }); return {}; } }) });
		const fake = createFakeHost({ packs: [pack], multi: true });
		const a = fake.addPlayer({ name: 'Noah' });            // pack not started yet
		fake.setPackEnabled('fix', true);                       // init runs with a on the roster
		expect(fake.hudOf(a).get('fix:main')?.text).toBe('hello');
	});
	it('treasure(id) and zones() follow the block: mined back, they are gone; across the seam the box has x0 > x1', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		fake.loadFlat(31, 16); fake.loadFlat(0, 16);
		fake.placeTreasure(506, 22, 260, a);
		expect(api().treasure(a)).toMatchObject({ x: 506 });
		expect(api().treasure(b)).toBeNull();
		const z = api().zones().find((q) => q.ownerId === a)!;
		expect(z.box[0]).toBeGreaterThan(z.box[3]);
		fake.edit(506, 22, 260, 0, 'mine');                    // the owner digs it up
		expect(api().treasure(a)).toBeNull();
		expect(api().zones().some((q) => q.ownerId === a)).toBe(false);
		fake.placeTreasure(506, 22, 260, a);
		expect(api().loseTreasure(b, [{ x: 506, y: 22, z: 260 }])).toBe(false);
		expect(api().loseTreasure(a, [{ x: 506, y: 22, z: 260 }])).toBe(true);
	});
	it('away shows in players(), and a sound with `to` is recorded for that player only', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		fake.setAway(a, true);
		expect(api().players().find((p) => p.id === a)?.away).toBe(true);
		api().sound.play('pop', undefined, undefined, undefined, { to: a });
		expect(fake.soundsFor(a)).toHaveLength(1);
		expect(fake.soundsFor(b)).toHaveLength(0);
	});
});
```

  Keep the existing solo tests unchanged: `host-core.test.ts` gets a case "solo: the roster holds me before init; one onJoin after init, one onLeave at stop, none extra". Update `api-v2.test.ts` and the other tests that `tsc` flags to the new port shape (a mechanical edit; their assertions do not change).
- [ ] **Step 2: Run red.** `npx vitest run src/mods/roster.fake.test.ts` → FAIL (`multi` unknown, no `addPlayer`).
- [ ] **Step 3: Implement.** The roster belongs to `HostCore`. The `ctx.hud`/`toast` in `start()` drop a call when the id is not in the roster (solo: roster is `[me]`, set before `init`). `ctx.playerStorage(id)`: id 0 in solo returns `ctx.storage`; a roster id in multi returns a `createModStorage` over `env.store.load(pack, key)`/`save(pack, rec, key)`; any other id returns a storage that reads empty and refuses writes. The fake host keeps one `FakePlayer` per id and builds the port from them; it listens to its world edits to drop a treasure whose cell changed. Check `tsc` for both projects.
- [ ] **Step 4: Run green.** `npx vitest run src/mods mods/siege`, then `npm run typecheck`.
- [ ] **Step 5: Commit.** `feat(siege-mp): Mod API v3, per-player ApiPort, roster HostCore, fake multi host (C0b.2)`.

---

### Task C0b.3: Suite caps, `ModLink` and loopback, `decodeFrames`; gate G0b

**Files:**
- Modify: `src/mods/api-suite.ts` (`caps`, `runRosterSuite`), `src/mods/host-fake.test.ts` (calls the roster suite)
- Create: `src/mods/loopback.ts`, `src/mods/loopback.test.ts`, `src/mods/decode-frames.ts`, `src/mods/decode-frames.test.ts`

**Interfaces:**
- Consumes: C0a.2 `ModEvent`, `decodeEvents`; C0b.2 `FakeHost`; `createPortRecorder`.
- Produces:

```ts
// loopback.ts: the seam between NodePort and the network. ONE edit path (C38): there is no raw `edit(ops)`.
export interface ModLink {
	flushEdits(): void;                                                 // sends what the world recorded since the last call, as `edit` frames of at most 2,000 ops. In ModClient this is `MpSync.flushFrame()` (not `MpSync.flush()`, which sends the extras); the writes got there through world.onLocalWrite when NodePort wrote inside withKind('mod').
	mod(n: number, ev: unknown[], to?: number): void;                   // one `mod` frame
	set(scope: string, key: string, value: unknown): void;              // `mod-set`; the link allocates the rid
	lose(owner: string, cells: Array<[number, number, number]>, note: string | undefined, onAck: (r: { ok: boolean; err?: string }) => void): void;   // `mod-lose`
}
export type LoopbackServer = {
	frames: { edits: Op[][]; mods: { n: number; to?: number; ev: unknown[] }[]; sets: { scope: string; key: string; value: unknown }[]; loses: { owner: string; cells: Array<[number, number, number]>; note?: string }[] };
	ackNext(r: { ok: boolean; err?: string }): void;                    // answers the oldest open `lose`
};
export function createLoopback(world?: World): { link: ModLink; server: LoopbackServer };
// With a world, the loopback sets world.onLocalWrite to collect ops (as MpSync.record does) and emits them at flushEdits. Without one, edits stay empty.
// decode-frames.ts: the browser's decode path with a recorder as the draw target
export function decodeFrames(frames: readonly { n: number; to?: number; ev: unknown[] }[], pack: PackDef, forPlayer?: number): PortRecorder;
// api-suite.ts
export type SuiteCap = 'inventory' | 'aim' | 'hotbar' | 'soloTreasure' | 'guard' | 'playerMove';
SuiteRig.caps: ReadonlySet<SuiteCap>;                                   // the fake host and the browser host hold all of them
export function runApiSuite(label: string, makeRig: (opts?: RigOpts) => SuiteRig, opts?: { expectSkipped?: number }): void;   // a case that needs a cap the rig lacks is skipped and counted; with expectSkipped, a test asserts the count
export interface MultiRig { /* host, core, hooks, api(); addPlayer, removePlayer, setAway, movePlayer, setCount, setResearch, hudOf, toastsOf, givenTo, soundsFor, placeTreasure, rec, log */ }
export function runRosterSuite(label: string, makeRig: () => MultiRig): void;
```
- The suite cases that need `inventory` (31 `setCount`/`hotbar` calls), `aim`, `soloTreasure` (block back on the bar, stale record) and `guard` are tagged. `api-suite.ts` reads `BLOCK_BY_NAME['probe_shooter']` at module scope, so a host that runs it needs the dev-pack define (C2a.6 gives the node host a second vitest config for that).

- [ ] **Step 1: Write the failing tests.** Move the C0b.2 cases that are host-independent into `runRosterSuite` (players, HUD isolation, give, storage scopes, `onJoin/onLeave`, treasure and `zones()`, away, targeted sound, toast per player, "a pack off clears every player's rows in the cleanup order"). `host-fake.test.ts` calls `runRosterSuite('fake host', fakeMultiRig)` and `runApiSuite('fake host', fakeRig, { expectSkipped: 0 })`. `loopback.test.ts`: with a world, a write inside `withKind('mod')` shows in `frames.edits` after one `flushEdits` and never twice; a second `flushEdits` sends nothing; `lose` keeps the callback until `ackNext`; a second `ackNext` with no open `lose` throws. `decode-frames.test.ts`: a frame list built by `encodeFrames` from `[ms, mm, mh, mr]` decodes to a recorder whose `rec.mobs` is `spawn, move, hurt, remove`, and the same list with an `mm` before its `ms` records nothing for that mob; a per-player event whose `to` is not `forPlayer` is ignored.
- [ ] **Step 2: Run red** (`runRosterSuite` and the two modules do not exist). **Step 3: Implement.** `decodeFrames` keeps a map from host mob id to recorder id.
- [ ] **Step 4: Commit.** `feat(siege-mp): suite caps, ModLink and loopback, frame decoder (C0b.3)`.
- [ ] **Step 5: Gate G0b.** Run `bash /tmp/claude-1000/wave-gate-c.sh /home/julien/Projects/Minicraft/.claude/worktrees/mobs-c0b /tmp/claude-1000/g0b.log`, the funnel bench A/B, and the C0b mutations MC0b-1 to MC0b-11 by a fresh reviewer (brief preamble). Append the results to the wave log. Fix and re-gate if anything is red.
- [ ] **Step 6: Freeze.** Record the C0b tip SHA in the wave log. The coordinator fast-forwards `mobs` to it and cuts `mobs-c2a`, `mobs-c2b` and `mobs-c3a` (and `mobs-c1`, if it has not started).

---

# Wave 1, slice C1: the Go server (worktree `mobs-c1`)

**Worktree:** `../mobs-c1`, branch `mobs-c1`, cut from `mobs` after gate G0a. **Group:** wave 1, parallel with C0b, C2a, C2b, C3a. C1 needs only the wire contract (C0a), so it can start while C0b runs. **Files:** the C1 row of the file map. C1 does not edit `server/internal/proto/**`. If C1 needs a change there (for example another constant), it asks the coordinator (contract freeze).

**Test helpers C1 adds** (in `server/internal/net/mods_test.go`, shared by the tests below):

```go
const testModToken = "m"

func humanHello(world, name, bid string) proto.Hello { h := hello(world, name, bid); h.Ver = 4; return h }
func modHello(world, bid string) proto.Hello {
	return proto.Hello{T: proto.THello, World: world, Bid: bid, Proto: proto.Proto, Gen: 3, Ver: 4, Mod: "siege"}
}
func (h *harness) dialToken(tok string) *client { /* dialURL with ?token=tok, then startReader */ }
func (h *harness) dialMod() *client           { return h.dialToken(testModToken) }
func (h *harness) joinHuman(w store.WorldRow, name string) (*client, proto.Welcome) { cl := h.dial(); return cl, cl.join(humanHello(w.UUID, name, "b-"+name)) }
func (h *harness) switchOn(w store.WorldRow)  { /* h.st.SetWorldMods(w.WID, []string{"siege"}) */ }
func frameTypes(cl *client, d time.Duration) []string { /* reads cl.msgs until quiet for d, returns the t of each frame in order */ }
func indexOf(types []string, t string) int                      { /* first index or -1 */ }
func count(types []string, t string) int                        { /* occurrences */ }
func contains(types []string, t string) bool                    { /* membership */ }
func eventually(t *testing.T, what string, cond func() bool)  { /* polls cond for 5 s; the name `waitFor` is taken in this package */ }
func newFakeClock() *fakeClock                                  { /* Now() and Advance(d) */ }
func (h *harness) putMods(uuid string, on bool) int             { /* PUT /worlds/{uuid}/mods with the player token; returns the status */ }
func (h *harness) getModWorlds(tok string) []byte               { /* GET /mod/worlds?mod=siege with the given token */ }
func (h *harness) seedCells(w store.WorldRow, cells []proto.Cell) { /* h.st.Flush(FlushBatch{WID: w.WID, Cells: cells}) before the world loads */ }
func (h *harness) placeTreasure(cl *client, x, y, z int32)      { /* a human edit of id 1009; waits for the echo */ }
func (h *harness) nextCid() int64                               { /* a counter */ }
func (h *harness) seedPackCells(w store.WorldRow, n int)        { /* n cells of id 1108 at y 70 */ }
func (h *harness) packOps(from, n int, newID int32) []proto.Op  { /* ops on seeded cells from..from+n, new id newID */ }
```

**Tests of C1 and the build each is red on** (spec §13.1)

| Test | Proves | Red on |
|---|---|---|
| `TestModRoleAuth`, `TestModRoleOffWithoutToken`, `TestEqualTokensRefuseToStart` | role comes from the token | a build that reads the role from `hello` |
| `TestModHelloRefused` | 4010 for unknown mod, **switch off with the world loaded and a human online**, world not loaded, no human; the hello does not load the world; `welcome.you` is 0 | a build that loads the world for a mod; a build that ignores the world switch |
| `TestModInvisible` | the mod is absent from `players[]`, `join`, `left`, `/worlds`, voice, spawn; `Empty()` and `humanCount` ignore it; world unloads at 60 s; the mod gets 1001 | a mod registered as a player |
| `TestModEditRules` | the table of §4.2: pack-to-pack kept (the full/empty swap 1108 to 1112 and a rotate 1108 to 1109), other ops denied; echo has `by: 0` | the overview's unrestricted kingdom right |
| `TestModEditBudget` | 4,097 ops in one second: the extra op is denied; the budget is back the next second (fake clock). A batch over 2,000 ops closes the host 4003. | no budget |
| `TestModUpLimits` | a `mod-up` over 1 KiB, and one past 4 a second (burst 8), is dropped; the connection stays open | a close, or no limit |
| `TestModSecondHost` | a second host with another `bid` gets 4009; the same `bid` takes over and the old one gets 4001 | a silent second host |
| `TestModWorldsRoute` | `GET /mod/worlds?mod=siege` lists only loaded worlds that list the mod and have a human; the player token gets 401; an unknown mod gives `[]`; a call marks the host seen | the player token accepted |
| `TestModNoteCut` | a `note` over 120 characters reaches the owner cut to 120 | no cut |
| `TestJoinKeyIsNameKey` | `join` and `players[].key` carry the `NameKey`; a decomposed name and its composed twin give one key; two connections with one name and two bids never make two players | a raw name as key |
| `TestUnlistedPackID` | a player edit with an unlisted pack id is denied cell by cell; no kick; an id above every pack still gives 4003 | a 4003 for unlisted ids |
| `TestModRelayScope` | only humans get `mod`; `to` routes to one; the mod never gets `fx`, `voice`, tags; `mod-up` goes with `by`; a bot's `mod-up` is dropped | send to bots or all |
| `TestModOverRate` | a 65 KiB frame and an over-rate burst close the host with 1008 and send `mod-reset` | a silent drop |
| `TestHostSeen` | `hosts` and `mod-host` follow the 15 s rule. Stated rule: the server keeps `seen[mod]`, false at start; every flip sends `mod-host` to the humans of worlds that list the mod, so the first poll after a server start sends `up: true` (a human who joined with `hosts: []` needs it); a gap of 15 s sends `up: false`; `mod-reset` on open, close and takeover | `hosts` from the connection only |
| `TestWorldModsPut`, `TestWorldModsRace`, `TestWorldModsCORS` | validation; rows kept on off; old clients kicked; `mods` sent; off closes the host with 4010; no stale list under a race; `OPTIONS` answers 204 | no version gate; a `PUT` outside `Registry.mu`; a missing route |
| `TestVersionGate` | ver 3 refused in a world with an enabled row; admitted after the switch goes off; a mod with ver below 4 refused | a gate on any past row |
| `TestModLose`, `TestModReserve` | §4.5 checks, order of frames, ack, rate; the 2 minute reserve | no box check; a kept kingdom; a y = 0 cell accepted; no reserve |
| `TestModStore` | scopes, the 96 KiB backstop, scope 65 refused by `mod-ack`, flush in the cell transaction, reload, forced pages | a skipped flush; a silent refusal |
| `TestSchemaCompat` | the pinned old binary opens a post-C database and serves | a trigger on `cells` that raises ABORT; a rebuilt `players` table |
| `TestModBandwidth` | replays the committed fixture to two clients at 10 KB/s or less each, 1 KB/s idle | a relay that adds overhead |
| `TestWelcomeModsNeverNull` | `welcome.mods` and `welcome.hosts` are `[]` in a world with no pack | a nil slice |

**Mutations for the C1 reviewers**

| # | Mutation | Test that must go red |
|---|---|---|
| MC1-1 | `tokenRole` returns `mod` when `h.Mod != ""` | `TestModRoleAuth` |
| MC1-2 | `Registry.JoinMod` calls `getLocked` (loads the world) | `TestModHelloRefused` |
| MC1-3 | the mod registered in `World.players` | `TestModInvisible` |
| MC1-4 | the edit rule checks only the new id | `TestModEditRules` (the air-to-pack and stone-to-pack rows; the pack-to-air row stays denied) |
| MC1-5 | `PUT /worlds/{uuid}/mods` runs without `Registry.mu` | `TestWorldModsRace` (`-race`) |
| MC1-6 | `mod` frames sent to bots | `TestModRelayScope` |
| MC1-7 | over-rate frame dropped, not closed | `TestModOverRate` |
| MC1-8 | `hosts` computed from the connection only | `TestHostSeen` |
| MC1-9 | `mod-lose` accepts a cell with y = 0 | `TestModLose` (the low-treasure row) |
| MC1-10 | `kingdom-gone` sent after the first `edit` | `TestModLose` (frame order) |
| MC1-11 | no reserve map | `TestModReserve` |
| MC1-12 | the store flush skips `mod_store` | `TestModStore` |
| MC1-13 | the version gate checks "any past row" | `TestVersionGate` |
| MC1-14 | add `CREATE TRIGGER ... RAISE(ABORT)` on `cells` | `TestSchemaCompat` |
| MC1-15 | the player-edit path returns 4003 for an unlisted pack id | `TestUnlistedPackID` |
| MC1-16 | no edit budget | `TestModEditBudget` |
| MC1-17 | a `mod-up` over the rate closes the connection | `TestModUpLimits` |
| MC1-18 | the first poll after a server start sends no `up: true` | `TestHostSeen` |
| MC1-19 | rebuild the `players` table in `store.Open` (a column renamed) | `TestSchemaCompat` |
| MC1-20 | the bedrock check reads a wrong constant (`BedrockID` + 1) | `TestModLose` bedrock row |

**Perf:** `TestModBandwidth` and a test that a human with a full send queue is kicked 4002 while the mod keeps its connection (the world goroutine never blocks). Run `go test -race -count=1 ./...` and `go vet ./...`.

---

### Task C1.1: Mod role, config, hello, invisibility, tables, mod leave

**Files:** Modify `server/internal/config/config.go` (+ test), `server/internal/store/store.go` (+ `store_test.go`), `server/internal/net/{conn,http,registry}.go`, `server/internal/hub/world.go`, `server/cmd/mcserver/main.go`. Create `server/internal/hub/mods.go`, `server/internal/net/mods_test.go`, `server/internal/hub/mods_test.go`.

**Interfaces:**
- Consumes: C0a.1 `proto.Hello.Mod`, `proto.CloseModOff`, `proto.ModPacks`, `proto.KnownPackOf`; C0a.3 `LegalIDs`.
- Produces:

```go
// config
type Config struct { ...; ModToken string }          // env MC_MOD_TOKEN only. FromFlags errors when ModToken == Token.
// net
type role int; const (rolePlayer role = iota + 1; roleMod)
func (s *Server) tokenRole(r *http.Request) (role, bool)   // constant-time compare with Token, then ModToken; false when neither
// Registry
func (r *Registry) JoinMod(uuid string, h proto.Hello, s hub.Sender) (*hub.World, error)   // never loads a world
// hub
func (w *World) JoinMod(h proto.Hello, s Sender) error      // 4010 JoinError unless: pack known, world switch on, >= 1 human online. Same bid takes over (old gets 4001). Another bid: 4009.
func (w *World) HasMod(name string) bool
func (w *World) Mods() []string                             // enabled names (never nil). The list lives in an atomic pointer: Registry.Join reads it under Registry.mu while World.SetMods (C1.2) writes it in run().
type CmdModLeave struct{ S Sender }                         // the mod connection ended: remove World.mods[name], send mod-reset to every human
func (c *Conn) serveMod(...)                                // a separate reader loop for the mod role: its route accepts only ping, edit, mod, mod-set, mod-lose. Conn.serve and route assume id > 0 (CmdLeave{ID: 0} would be ignored by current()), so the mod needs its own leave path or mod-reset never fires on close.
hub.WithMods(names []string) Option                         // NewWorld starts with the stored list; the registry passes store.WorldMods
hub.WithClock(now func() time.Time) Option                  // the world's clock (edit budget, reserve, rate rules); the registry passes its own
func (r *Registry) setClock(now func() time.Time)           // tests: set before the world loads
type JoinError struct { Code int; Message string; Min int } // Min is set with the "outdated" refusal (C1.2 uses it)
// store (tables are created here; C1.2 adds the routes, C1.6 the mod_store flush):
//   CREATE TABLE IF NOT EXISTS world_mods(wid INTEGER, mod TEXT, enabled INTEGER, since INTEGER, PRIMARY KEY(wid, mod));
//   CREATE TABLE IF NOT EXISTS mod_store(wid INTEGER, mod TEXT, scope TEXT, key TEXT, value TEXT, PRIMARY KEY(wid, mod, scope, key));
func (s *Store) SetWorldMods(wid int64, enabled []string) error   // rows stay with enabled = 0 when a name leaves the list
func (s *Store) WorldMods(wid int64) ([]string, error)             // enabled names only, sorted, never nil
func (s *Store) DeleteWorld(wid int64) error                       // also deletes world_mods and mod_store rows
// net test accessors:
func (r *Registry) LoadedMods(uuid string) ([]string, bool)
func (r *Registry) HumansOnline(uuid string) int
```
- Rules: a mod join skips the gen check (the host sends the newest `gen`; the listing has no gen). `GET /ws` and `GET /worlds` accept both tokens. `POST /worlds` and (C1.2) `PUT /worlds/{uuid}/mods` accept the player token only. A hello with `mod` on the player token closes 4007. A hello on the mod token without `mod` closes 1008. The mod hello skips the name rule (`name`, `skin`, `bot`, `tags` ignored). The mod lives in `World.mods[name]`, not in `players`. `count`, `humanCount`, `Empty()`, `Online()`, `join`, `left`, voice and spawn targets ignore it. `welcome.you` is 0. When a world unloads, its mod connection gets 1001.

- [ ] **Step 1: Write the failing tests.**

```go
func TestModRoleAuth(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("auth")
	h.switchOn(w)
	h.joinHuman(w, "Noah")

	cl := h.dial() // the player token with hello.mod
	cl.send(modHello(w.UUID, "host-1"))
	if code := cl.closeCode(5 * time.Second); code != proto.CloseBadToken {
		t.Fatalf("player token + hello.mod: close %d, want 4007", code)
	}

	cl = h.dialMod() // the mod token without hello.mod
	nm := modHello(w.UUID, "host-2")
	nm.Mod = ""
	cl.send(nm)
	if code := cl.closeCode(5 * time.Second); code != 1008 {
		t.Fatalf("mod token without hello.mod: close %d, want 1008", code)
	}

	cl = h.dialMod() // the mod token with hello.mod joins
	if wel := cl.join(modHello(w.UUID, "host-3")); wel.You != 0 {
		t.Fatalf("welcome.you = %d, want 0", wel.You)
	}
}

func TestModRoleOffWithoutToken(t *testing.T) { // no MC_MOD_TOKEN: the mod role is off
	h := newHarness(t)
	w := h.world("off")
	cl := h.dialToken("m")
	cl.send(modHello(w.UUID, "host-1"))
	if code := cl.closeCode(5 * time.Second); code != proto.CloseBadToken {
		t.Fatalf("close %d, want 4007", code)
	}
}

func TestEqualTokensRefuseToStart(t *testing.T) {
	t.Setenv("MC_MOD_TOKEN", "same")
	if _, err := config.FromFlags([]string{"-token", "same"}); err == nil {
		t.Fatal("equal tokens must be refused")
	}
}

func TestModHelloRefused(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("refuse")
	try := func(name string, mut func(*proto.Hello)) {
		t.Helper()
		cl := h.dialMod()
		m := modHello(w.UUID, "host-"+name)
		mut(&m)
		cl.send(m)
		if code := cl.closeCode(5 * time.Second); code != proto.CloseModOff {
			t.Errorf("%s: close %d, want 4010", name, code)
		}
	}
	try("world not loaded and switch off", func(*proto.Hello) {})
	if n := h.srv.reg.loads.Load(); n != 0 {
		t.Fatalf("a mod hello loaded the world (%d loads)", n)
	}
	h.switchOn(w)
	try("world switched on but not loaded", func(*proto.Hello) {})
	if n := h.srv.reg.loads.Load(); n != 0 {
		t.Fatalf("a mod hello loaded the world (%d loads)", n)
	}
	human, _ := h.joinHuman(w, "Noah")
	try("unknown mod", func(m *proto.Hello) { m.Mod = "nope" })
	human.c.CloseNow()
	eventually(t, "no human online", func() bool { return h.srv.reg.HumansOnline(w.UUID) == 0 })
	try("no human online", func(*proto.Hello) {})

	w2 := h.world("switch-off") // loaded, a human online, but the world switch stays off
	h.joinHuman(w2, "Ben")
	cl2 := h.dialMod()
	cl2.send(modHello(w2.UUID, "host-sw"))
	if code := cl2.closeCode(5 * time.Second); code != proto.CloseModOff {
		t.Errorf("switch off, world loaded, human online: close %d, want 4010", code)
	}
}
```
  Also `TestJoinKeyIsNameKey` (the `join` frame and `welcome.players[].key` carry the `NameKey`: a name written with a decomposed accent (`Noe` + U+0301) and its composed twin give the same `key`; two connections with one name and two bids never produce two players), and `TestModInvisible` (a hub-level test with `fakeSender`s: join a human and a mod; assert `Online()` has one entry, `Empty()` after the human leaves, the human got no `join` for the mod, the mod's welcome `players` lists the human, and `Stop()` kicks the mod with 1001) and `TestWelcomeModsNeverNull` (raw welcome JSON of a plain world contains `"mods":[]` and `"hosts":[]`).
- [ ] **Step 2: Run red.** `cd server && ~/.local/go/bin/go test ./internal/net ./internal/hub ./internal/config -run 'TestMod|TestEqual|TestWelcomeMods' -count=1` → compile errors, then FAIL.
- [ ] **Step 3: Implement.** The harness helpers first. `tokenOK` stays for player-only routes. `Conn.serve(role)` replaces `serve(token bool)`. In `Conn.hello()`: `h.Mod != ""` with `rolePlayer` → `refuse(CloseBadToken, "bad_token")`; `roleMod` with `h.Mod == ""` → `Kick(1008, "mod hello expected")`; `roleMod` → `Registry.JoinMod`. A mod with `Ver < 4` is refused (`refuseOutdated(4)`).
- [ ] **Step 4: Run green** (`-race`) and the whole `./...`.
- [ ] **Step 5: Commit.** `feat(siege-mp): mod role, hello and invisibility in the Go server (C1.1)`.

---

### Task C1.2: World switch route, version gate, CORS

**Files:** Modify `server/internal/net/{http,registry,conn}.go`, `server/internal/hub/world.go`. Create `server/internal/net/mods_routes_test.go`. (The tables and the store methods came with C1.1.)

**Interfaces:**
- Consumes: C1.1 role, tables, `JoinError.Min`, `World.Mods()`; C0a.1 `proto.Mods`, `proto.ModReset`, `proto.MaxModsPerWorld`, `proto.MinClientWithMods`, `proto.ModPacks`.
- Produces:

```go
// net
func (r *Registry) SetMods(uuid string, names []string) (proto.WorldListing, error)   // runs under Registry.mu
// hub
type Player struct { ...; Ver int }
func (w *World) SetMods(names []string)                               // in the world goroutine: kick Ver < 4 (when a name turned on), send `mods` to every human and the mod; when a name turned off: close the host with 4010, send `mod-reset`
// http: GET /worlds rows gain `mods`. PUT /worlds/{uuid}/mods {"mods":["siege"]} (player token only; body at most 4096 bytes).
//       400 for a bad body, an unknown or non-multiplayer name, or more than 8 names. 404 for an unknown world.
//       OPTIONS /worlds/{uuid}/mods and OPTIONS /mod/worlds answer 204. Access-Control-Allow-Methods becomes "GET, POST, PUT, OPTIONS".
```
- Rules: `Registry.Join` for a human refuses `Ver < MinClientWithMods` in a world whose list is not empty (`JoinError{Code: CloseProto, Message: "outdated", Min: 4}`; `conn.hello` sends `refuseOutdated(je.Min)`). A world whose list is empty admits ver 3 (`MC_MIN_CLIENT` stays 3). The effect order when a name turns on: (1) store the rows, (2) kick online clients with `Ver` below 4, (3) send `mods`. A `PUT` holds `Registry.mu` while it waits for `run()` (at most 5 s), so other joins wait for it. Accepted; a test does not need to pin it.

- [ ] **Step 1: Write the failing tests.**

```go
func TestWorldModsRace(t *testing.T) {
	unloadDelayRestore := unloadDelay
	unloadDelay = 20 * time.Millisecond
	t.Cleanup(func() { unloadDelay = unloadDelayRestore })
	h := newHarness(t)
	w := h.world("race")
	for i := 0; i < 40; i++ {
		on := i%2 == 0
		var wg sync.WaitGroup
		wg.Add(1)
		go func() { // t.Fatal is not allowed here: report with Errorf
			defer wg.Done()
			if code := h.putMods(w.UUID, on); code != http.StatusOK {
				t.Errorf("round %d: PUT answered %d", i, code)
			}
		}()
		cl := h.dial() // the hello runs in this goroutine, at the same time as the PUT
		cl.join(humanHello(w.UUID, fmt.Sprintf("P%d", i), fmt.Sprintf("b%d", i)))
		wg.Wait()
		stored, _ := h.st.WorldMods(w.WID)
		if loaded, ok := h.srv.reg.LoadedMods(w.UUID); ok && !reflect.DeepEqual(loaded, stored) {
			t.Fatalf("round %d: the loaded world lists %v but the store holds %v", i, loaded, stored)
		}
		cl.c.CloseNow()
		eventually(t, "unload", func() bool { _, ok := h.srv.reg.LoadedMods(w.UUID); return !ok })
	}
}

func TestVersionGate(t *testing.T) {
	h := newHarness(t)
	w := h.world("gate")
	old := func() *client { cl := h.dial(); cl.send(hello(w.UUID, "Old", "b-old")); return cl } // Ver 0
	h.switchOn(w)
	if code := old().closeCode(5 * time.Second); code != proto.CloseProto {
		t.Fatalf("ver 0 in a siege world: close %d, want 4004", code)
	}
	h.putMods(w.UUID, false) // the switch goes off: the row stays, the gate lifts
	cl := old()
	if m := cl.until(proto.TWelcome, 5*time.Second, nil); m.t != proto.TWelcome {
		t.Fatal("ver 0 must be admitted after the switch goes off")
	}
}
```
  `TestWorldModsPut` (table: bad body 400; unknown name 400; 9 names 400; unknown world 404; the player token required: mod token gets 401; rows kept with `enabled=0`; turning on kicks a loaded ver-3 client with an "outdated" `error` that holds `min: 4`; every human and the host get `mods`; turning off closes the host with 4010 and sends `mod-reset`), `TestWorldModsCORS` (`OPTIONS` on both routes answers 204 with `PUT` in `Access-Control-Allow-Methods`), and a store test (`TestWorldModsStore`: round trip, `DeleteWorld` removes the rows).
- [ ] **Step 2: Run red.** `go test ./internal/net ./internal/store -run 'TestWorldMods|TestVersionGate' -count=1`.
- [ ] **Step 3: Implement** (schema with `CREATE TABLE IF NOT EXISTS` only; `PUT` handler; `World.SetMods`; gate in `World.Join` beside the gen check; `Player.Ver` set at join and takeover).
- [ ] **Step 4: Run green** with `-race`. Run `TestWorldModsRace` 5 times: `-count=5`.
- [ ] **Step 5: Commit.** `feat(siege-mp): world switch, mod tables, PUT route, version gate (C1.2)`.

---

### Task C1.3: The edit rule and budget, unlisted pack ids, the relay scope, `mod-up` limits

**Files:** Modify `server/internal/hub/world.go`, `server/internal/net/conn.go`. Create `server/internal/hub/modedit.go`, `server/internal/hub/modedit_test.go`, `server/internal/net/mods_relay_test.go`.

**Interfaces:**
- Consumes: C1.1 `World.mods`, C1.2 `World.Mods()`, `Player.Ver`; `proto.ModPacks`, `proto.KnownPackOf`, `proto.BoxContains`, `proto.ModEditOpsPerSec`, `proto.ModUpPerSec`, `proto.ModUpBurst`, `proto.MaxModUpBytes`.
- Produces:

```go
// modedit.go (pure)
func ModEditFilter(cells map[store.CellKey]proto.Cell, pack proto.ModPack, ops []proto.Op) (kept []proto.Op, denied [][3]int)
// keep an op only when the stored old id (an unedited cell is not a pack block) and the new id both lie in [Lo, Hi]
type CmdModEdit struct { S Sender; Cid int64; Ops []proto.Op }
type CmdModUp struct { ID int; S Sender; Raw []byte }          // from a human; the world sets `by` and relays to the mod
// relay (inside the world goroutine)
// player -> mod: edit (all), join, left, tick (human poses every 100 ms while any human is online, also with one human), kingdom, kingdom-gone, mod-up (with `by`). Never fx, voice, vstate, leaving, extras, tags.
// mod -> every client: edit as for any author (by = 0). Denied cells go back to the mod in one `deny`.
// A bot's mod-up is dropped. A human's mod-up over 1 KiB, or over the rate (4/s, burst 8), is dropped (the connection stays open).
```
- Rules: kept mod ops skip the kingdom filter and are sequenced and echoed with `by: 0`. A mod budget of 4,096 ops per second per world (injectable clock); the rest are denied. A batch over 2,000 ops closes the mod with 4003 like a player (spec is silent: see ambiguity A3). A player edit with an id of a known pack that the world does not list is denied cell by cell with `deny` and no kick (it never reaches `ValidateOps`). An id that is neither core nor in a known pack's range still closes 4003.

- [ ] **Step 1: Write the failing tests.**

```go
func TestModEditRules(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("edit")
	h.switchOn(w)
	h.seedCells(w, []proto.Cell{{X: 10, Y: 70, Z: 10, ID: 1108}, {X: 11, Y: 70, Z: 10, ID: 1108}, {X: 12, Y: 70, Z: 10, ID: 1}, {X: 13, Y: 70, Z: 10, ID: 1108}, {X: 14, Y: 70, Z: 10, ID: 1108}})
	human, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	for _, c := range []struct {
		name string
		op   proto.Op
		kept bool
	}{
		{"pack to pack (the full to empty swap, 1108 to 1112)", proto.Op{10, 70, 10, 1112, 0, 0}, true},
		{"pack to pack (a rotate, 1108 to 1109)", proto.Op{14, 70, 10, 1109, 0, 0}, true},
		{"pack to air", proto.Op{11, 70, 10, 0, 0, 0}, false},
		{"air to pack on an unedited cell", proto.Op{20, 70, 20, 1108, 0, 0}, false},
		{"stone to pack", proto.Op{12, 70, 10, 1108, 0, 0}, false},
		{"pack to the treasure id", proto.Op{13, 70, 10, 1009, 0, 0}, false},
		{"pack to an id above the range", proto.Op{13, 70, 10, 1300, 0, 0}, false},
	} {
		cid := h.nextCid()
		host.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{c.op}})
		if c.kept {
			e := host.waitEcho(cid, 3*time.Second)
			if e.By != 0 || len(e.Ops) != 1 {
				t.Errorf("%s: echo by=%d ops=%v, want by 0 and one op", c.name, e.By, e.Ops)
			}
			human.until(proto.TEdit, 3*time.Second, nil) // every client sees it
		} else {
			d := host.until(proto.TDeny, 3*time.Second, nil)
			var dm proto.Deny
			json.Unmarshal(d.data, &dm)
			if dm.Cid != cid || len(dm.Cells) != 1 {
				t.Errorf("%s: deny = %+v, want cid %d and one cell", c.name, dm, cid)
			}
		}
	}
}

func TestUnlistedPackID(t *testing.T) {
	h := newHarness(t)
	w := h.world("unlisted") // the switch stays off
	cl, _ := h.joinHuman(w, "Noah")
	cid := h.nextCid()
	cl.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{{5, 70, 5, 1108, 0, 0}}})
	cl.until(proto.TDeny, 3*time.Second, nil) // denied, not kicked
	cid = h.nextCid()
	cl.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: []proto.Op{{5, 70, 5, 1500, 0, 0}}})
	if code := cl.closeCode(5 * time.Second); code != proto.CloseResync {
		t.Fatalf("an id above every pack: close %d, want 4003", code)
	}
}
```
  The three new tests:

```go
func TestModEditBudget(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	clk := newFakeClock()
	h.srv.reg.setClock(clk.Now)
	w := h.world("budget")
	h.switchOn(w)
	h.seedPackCells(w, 4097+1) // 4,098 cells of id 1108 at y 70
	h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	hasCid := func(m msg, cid int64) bool { return bytes.Contains(m.data, []byte(fmt.Sprintf(`"cid":%d,`, cid))) }
	// batch sends n ops and reads EVERY frame of that cid for 700 ms: the echo (kept ops) and the deny (denied ops).
	// The order of the two frames is not pinned (World.edit sends the echo first today); reading by cid works for both orders and
	// never takes a frame that belongs to an earlier batch.
	batch := func(from, n int) (kept, denied int) {
		cid := h.nextCid()
		host.send(proto.Edit{T: proto.TEdit, Cid: cid, Ops: h.packOps(from, n, 1109)})
		for deadline := time.After(700 * time.Millisecond); ; {
			select {
			case m := <-host.msgs:
				switch {
				case m.t == proto.TEdit && hasCid(m, cid):
					var e proto.EditOut
					json.Unmarshal(m.data, &e)
					kept = len(e.Ops)
				case m.t == proto.TDeny && hasCid(m, cid):
					var d proto.Deny
					json.Unmarshal(m.data, &d)
					denied = len(d.Cells)
				}
				continue
			case <-deadline:
			}
			return
		}
	}
	if k, d := batch(0, 2000); k != 2000 || d != 0 {
		t.Fatalf("first 2,000 ops: kept %d denied %d, want 2000 and 0 (a kept batch gets no deny)", k, d)
	}
	if k, d := batch(2000, 2000); k != 2000 || d != 0 {
		t.Fatalf("second 2,000 ops: kept %d denied %d, want 2000 and 0", k, d)
	}
	if k, d := batch(4000, 97); k != 96 || d != 1 {
		t.Fatalf("the 4,097th op of one second: kept %d denied %d, want 96 and 1", k, d)
	}
	clk.Advance(time.Second)
	if k, d := batch(4096, 1); k != 1 || d != 0 {
		t.Fatalf("the next second: kept %d denied %d, want 1 and 0 (the budget is back)", k, d)
	}
	host.send(proto.Edit{T: proto.TEdit, Cid: h.nextCid(), Ops: h.packOps(0, 2001, 1109)})
	if code := host.closeCode(5 * time.Second); code != proto.CloseResync {
		t.Fatalf("a batch over 2,000 ops: close %d, want 4003", code)
	}
}

func TestModUpLimits(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("upl")
	h.switchOn(w)
	human, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	human.sendRaw([]byte(`{"t":"mod-up","mod":"siege","kind":"state","data":{"pad":"` + strings.Repeat("x", 1100) + `"}}`)) // over 1 KiB
	for i := 0; i < 20; i++ {
		human.send(proto.ModUp{T: proto.TModUp, Mod: "siege", Kind: "state", Data: json.RawMessage(`{"on":true,"away":false,"research":[],"fresh":false}`)})
	}
	got := 0
	for deadline := time.After(700 * time.Millisecond); ; {
		select {
		case m := <-host.msgs:
			if m.t == proto.TModUp {
				got++
				if bytes.Contains(m.data, []byte("xxxx")) {
					t.Fatal("a mod-up over 1 KiB reached the host")
				}
			}
			continue
		case <-deadline:
		}
		break
	}
	if got == 0 || got > proto.ModUpBurst {
		t.Fatalf("host got %d mod-up frames from a burst of 20, want 1..%d", got, proto.ModUpBurst)
	}
	human.send(proto.Ping{T: proto.TPing}) // the human connection stays open
	select {
	case <-human.done:
		t.Fatalf("the human was disconnected: %v", human.err)
	case <-time.After(300 * time.Millisecond):
	}
}

func TestModSecondHost(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("second")
	h.switchOn(w)
	h.joinHuman(w, "Noah")
	first := h.dialMod()
	first.join(modHello(w.UUID, "host-a"))
	other := h.dialMod()
	other.send(modHello(w.UUID, "host-b"))
	if code := other.closeCode(5 * time.Second); code != proto.CloseNameTaken {
		t.Fatalf("another bid: close %d, want 4009", code)
	}
	again := h.dialMod()
	again.join(modHello(w.UUID, "host-a"))
	if code := first.closeCode(5 * time.Second); code != proto.CloseReplaced {
		t.Fatalf("the old connection of a taken-over bid: close %d, want 4001", code)
	}
}
```
  (`h.seedPackCells(w, n)` and `h.packOps(from, n, newID)` are two more small harness helpers: n cells of id 1108 at `y 70`, and n ops on cells `from..from+n`. The tick frame check uses `until(TTick)` only on the human client: the Go test client puts ticks in `cl.ticks` for the **host** side, so read the host's ticks with `host.tickTimes()` in `TestModRelayScope`, never with `until(TTick)`.)

  `TestModRelayScope` (a human, a bot, a host: the host receives `edit`, `join`, `left`, `tick` (counted through `host.tickTimes()`), `kingdom`, `kingdom-gone`, `mod-up` with `by`; it receives no `fx`, `voice`, `vstate`, `leaving`, `extras`; a bot's `mod-up` never arrives; the host-bound `tick` also flows with one human online) and a pure table test `TestModEditFilter` with the six rows above, run without a network.
- [ ] **Step 2: Run red.** `go test ./internal/hub ./internal/net -run 'TestModEdit|TestUnlisted|TestModRelay' -count=1`.
- [ ] **Step 3: Implement.** Replace the `proto.LegalIDs(nil)` that C0a.3 left in `World.edit` with `proto.LegalIDs(w.Mods())` after pre-splitting unlisted-pack ops into `denied`.
- [ ] **Step 4: Run green** (`-race`, whole `./...`).
- [ ] **Step 5: Commit.** `feat(siege-mp): mod edit rule, unlisted pack ids, relay scope (C1.3)`.

---

### Task C1.4: `mod` frames, limits, host seen, `mod-reset`, `GET /mod/worlds`

**Files:** Modify `server/internal/hub/world.go`, `server/internal/net/{conn,http,registry}.go`. Create `server/internal/net/hostseen.go`, `server/internal/net/hostseen_test.go`, `server/internal/hub/modframe_test.go`.

**Interfaces:**
- Consumes: C1.1 to C1.3; `proto.ModFrame`, `proto.MaxModFrameBytes`, `proto.ModFrameBytesPerSec`, `proto.ModFrameBurstBytes`, `proto.HostSeenFor`.
- Produces:

```go
type CmdModFrame struct { S Sender; Raw []byte }                 // from the mod: validated in the world goroutine
type hostSeen struct{ mu sync.Mutex; ... }; func newHostSeen(now func() time.Time) *hostSeen   // its own mutex: the HTTP poll, the 1 s ticker and the world goroutines all touch it
hub.WithHosts(f func() []string) Option                          // World.welcome reads the seen hosts through this injected function (never nil: [] when none)
func (h *hostSeen) mark(mod string); func (h *hostSeen) up(mod string) bool
func (r *Registry) tickHosts()                                    // one pass of the 1 s ticker: sends `mod-host` for each flip (tests call it)
// GET /mod/worlds?mod=siege (mod token only) -> [{"uuid":"...","name":"...","humans":2}] ; marks the host seen
// welcome.hosts = mods whose host is seen; `mod-host {mod, up}` to every human when it flips (a 1 s ticker in the registry)
```
- Rules: a `mod` frame must hold a valid JSON array in `ev`, at most 64 KiB. The world counts bytes in a token bucket (256 KiB/s, burst 512 KiB). A bigger frame or an over-rate frame closes the host with 1008 and sends `mod-reset` to every human. `to` must be a human online, else the frame is dropped. A `mod` frame without `to` goes to every human, never to a bot. `mod-reset` also goes out when the host's connection to a world opens or closes, also on a takeover. The server relays `ev` without reading it (C13).

- [ ] **Step 1: Write the failing tests.**

```go
func TestModOverRate(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	w := h.world("rate")
	h.switchOn(w)
	human, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	human.until(proto.TModReset, 3*time.Second, nil) // the connection opened

	big := `{"t":"mod","mod":"siege","n":1,"ev":[` + strings.Repeat(`["mh",1],`, 8200) + `["mh",1]]}` // over 64 KiB
	host.sendRaw([]byte(big))
	if code := host.closeCode(5 * time.Second); code != 1008 {
		t.Fatalf("a 65 KiB frame: close %d, want 1008", code)
	}
	human.until(proto.TModReset, 3*time.Second, nil) // the connection closed

	host = h.dialMod() // an over-rate burst of valid frames
	host.join(modHello(w.UUID, "host2"))
	frame := `{"t":"mod","mod":"siege","n":1,"ev":[` + strings.Repeat(`["mh",1],`, 4000) + `["mh",1]]}` // about 40 KiB
	for i := 0; i < 40; i++ {
		host.sendRaw([]byte(frame)) // 1.6 MB at once; burst 512 KiB plus 256 KiB/s refill cannot cover it
	}
	if code := host.closeCode(5 * time.Second); code != 1008 {
		t.Fatalf("an over-rate burst: close %d, want 1008", code)
	}
}

func TestHostSeen(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	clk := newFakeClock()
	h.srv.reg.setClock(clk.Now)
	w := h.world("seen")
	h.switchOn(w)
	human, wel := h.joinHuman(w, "Noah")
	if len(wel.Hosts) != 0 {
		t.Fatalf("hosts = %v before any host, want []", wel.Hosts)
	}
	upOf := func(m msg) bool { return bytes.Contains(m.data, []byte(`"up":true`)) }
	h.getModWorlds(testModToken) // the first poll after the server start flips seen false -> true
	h.srv.reg.tickHosts()
	if m := human.until(proto.TModHost, 3*time.Second, nil); !upOf(m) {
		t.Fatal("the first poll must send mod-host up:true (a human who joined with hosts: [] needs it)")
	}
	clk.Advance(14 * time.Second)
	h.srv.reg.tickHosts()
	if m, ok := human.next(300 * time.Millisecond); ok && m.t == proto.TModHost {
		t.Fatal("14 s without a poll must not flip the host")
	}
	clk.Advance(2 * time.Second) // 16 s
	h.srv.reg.tickHosts()
	if m := human.until(proto.TModHost, 3*time.Second, nil); upOf(m) {
		t.Fatal("mod-host must be up:false after 15 s with no poll")
	}
	h.getModWorlds(testModToken)
	h.srv.reg.tickHosts()
	if m := human.until(proto.TModHost, 3*time.Second, nil); !upOf(m) {
		t.Fatal("the next poll must send up:true")
	}
	late, lwel := h.joinHuman(w, "Ben") // a human who joins now sees the host in welcome.hosts
	_ = late
	if len(lwel.Hosts) != 1 || lwel.Hosts[0] != "siege" {
		t.Fatalf("welcome.hosts = %v, want [siege]", lwel.Hosts)
	}
}
```
  `TestModRelayScope` gets the `to` cases; `TestModInvisible` gets "the mod's `mod` frame never reaches a bot". `TestHostSeen` also covers `mod-reset` on a takeover (same `bid`, the old connection gets 4001).
- [ ] **Step 2: Run red.**
- [ ] **Step 3: Implement.** The 1 s host ticker belongs to the registry (stopped in `StopAll`). The bucket uses the injectable clock of the world (`hub.WithClock`).
- [ ] **Step 4: Run green** (`-race -count=3` for the two timing tests).
- [ ] **Step 5: Commit.** `feat(siege-mp): mod frames, rate limits, host seen, mod-reset (C1.4)`.

---

### Task C1.5: `mod-lose`, the note cut, the reserve

**Files:** Modify `server/internal/hub/world.go`. Create `server/internal/hub/modlose.go`, `server/internal/hub/reserve.go`, `server/internal/hub/modlose_test.go`.

**Interfaces:**
- Consumes: `proto.ModLose`, `proto.ModAck`, `proto.MaxModLoseCells`, `proto.ModLoseGap`, `proto.ModReserve`, `proto.KingdomBox`, `proto.BoxContains`, `proto.TreasureID`; the world's `kingdoms` map.
- Produces:

```go
type CmdModLose struct { S Sender; Raw []byte }
// accept only when: the owner is a human online with a kingdom; at most 4,096 cells; every cell inside the owner's box; no cell with y = 0 and no stored `proto.BedrockID`; the cells include the treasure cell; at most 1 per owner per 5 s.
// then, in this order: (1) `kingdom-gone` to everyone, (2) write id 0 to every cell in `edit` frames of at most 2,000 ops (by 0), (3) reserve the old box for the owner for 2 minutes while the owner is online, (4) send the owner a `mod` frame with the event ["lo", note], (5) send the host mod-ack {rid, ok:true}. A refusal is mod-ack {rid, ok:false, err} with err in no-owner, no-kingdom, outside, no-treasure, bedrock, too-many, rate.
// reserve: another player's treasure whose box overlaps a reserved box is denied; the owner's own placement ends the reserve; the reserve ends at the owner's `left`.
```

- [ ] **Step 1: Write the failing tests.**

```go
func TestModLose(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
	clk := newFakeClock()
	h.srv.reg.setClock(clk.Now) // before the world loads: the world takes the registry's clock
	w := h.world("lose")
	h.switchOn(w)
	noah, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	h.placeTreasure(noah, 100, 64, 100) // a human edit of id 1009 makes the kingdom (box x 85-115, y 49-79, z 85-115)
	frameTypes(noah, 300*time.Millisecond) // drain the placement frames

	cells := [][3]int{{100, 64, 100}}
	for x := 90; x <= 110 && len(cells) < 2501; x++ { // 2,501 cells inside the box: the edits must split at 2,000
		for y := 56; y <= 71 && len(cells) < 2501; y++ {
			for z := 90; z <= 97 && len(cells) < 2501; z++ {
				cells = append(cells, [3]int{x, y, z})
			}
		}
	}
	host.send(proto.ModLose{T: proto.TModLose, Rid: 1, Owner: "noah", Cells: cells, Note: "Next time it can break blocks near it."})

	order := frameTypes(noah, 500*time.Millisecond)
	gone, firstEdit := indexOf(order, proto.TKingdomGone), indexOf(order, proto.TEdit)
	if gone < 0 || firstEdit < 0 || gone > firstEdit {
		t.Fatalf("kingdom-gone must come before the first edit; got %v", order)
	}
	if n := count(order, proto.TEdit); n != 2 {
		t.Fatalf("2,501 cells must split into 2 edit frames, got %d", n)
	}
	if !contains(order, proto.TMod) {
		t.Fatalf("the owner must get a mod frame with the lo event; got %v", order)
	}
	ack := host.until(proto.TModAck, 3*time.Second, nil)
	if !bytes.Contains(ack.data, []byte(`"ok":true`)) {
		t.Fatalf("ack = %s", ack.data)
	}
	// Refusals. The rate rule is per owner: Noah puts a new treasure down (his own placement ends the reserve) and the host asks again at once.
	h.placeTreasure(noah, 100, 64, 100)
	ben, _ := h.joinHuman(w, "Ben")
	_ = ben
	frameTypes(noah, 300*time.Millisecond)
	for _, c := range []struct {
		name string
		msg  proto.ModLose
		err  string
	}{
		{"a second call for the same owner inside 5 s (a new treasure stands)", proto.ModLose{Rid: 2, Owner: "noah", Cells: [][3]int{{100, 64, 100}}}, proto.ModErrRate},
		{"an owner online with no kingdom", proto.ModLose{Rid: 3, Owner: "ben", Cells: [][3]int{{1, 1, 1}}}, proto.ModErrNoKingdom},
		{"an owner who is not online", proto.ModLose{Rid: 4, Owner: "nobody", Cells: [][3]int{{1, 1, 1}}}, proto.ModErrNoOwner},
	} {
		c.msg.T = proto.TModLose
		host.send(c.msg)
		a := host.until(proto.TModAck, 3*time.Second, func(m msg) bool { return bytes.Contains(m.data, []byte(fmt.Sprintf(`"rid":%d,`, c.msg.Rid))) })
		if !bytes.Contains(a.data, []byte(`"err":"`+c.err+`"`)) {
			t.Errorf("%s: ack = %s, want err %s", c.name, a.data, c.err)
		}
	}
	clk.Advance(5*time.Second + time.Millisecond) // the gap is over (the rule: a call is refused while less than 5 s have passed since the last accepted one; the test stays off the exact boundary)
	host.send(proto.ModLose{T: proto.TModLose, Rid: 5, Owner: "noah", Cells: [][3]int{{100, 64, 100}}})
	if a := host.until(proto.TModAck, 3*time.Second, func(m msg) bool { return bytes.Contains(m.data, []byte(`"rid":5,`)) }); !bytes.Contains(a.data, []byte(`"ok":true`)) {
		t.Fatalf("after 5 s the call must be accepted; ack = %s", a.data)
	}
}
```
  Further rows (a second table test, each with a fresh world and the fake clock), plus a `note` of 121 characters that reaches the owner as 120 (`TestModNoteCut`): a cell outside the 31³ box (`outside`); a cell with y = 0 (`bedrock`; this row stands the treasure at y 14, so its box reaches y 0: with the treasure at y 64 the box starts at y 49 and the server would answer `outside` first); a stored bedrock id (`bedrock`); the treasure cell missing from `cells` (`no-treasure`); 4,097 cells (`too-many`). `TestModReserve` (fake clock): after the fall, Ben's treasure edit inside the old box is denied; at 2 minutes it is accepted; Noah's own re-place ends the reserve at once; Noah's `left` ends it.
- [ ] **Step 2: Run red.** **Step 3: Implement.** **Step 4: Run green** (`-race`).
- [ ] **Step 5: Commit.** `feat(siege-mp): mod-lose and the 2 minute reserve (C1.5)`.

---

### Task C1.6: Mod storage

**Files:** Modify `server/internal/store/store.go` (+ test), `server/internal/hub/world.go`, `server/internal/net/registry.go`. Create `server/internal/hub/modstore.go`, `server/internal/hub/modstore_test.go`.

**Interfaces:**
- Consumes: C1.1 `mod_store` table, `proto.ModSet`, `proto.ModStore`, `proto.MaxModScopeBytes`, `proto.MaxModScopes`.
- Produces:

```go
func (s *Store) LoadModStore(wid int64) (map[string]map[string]map[string]string, error)   // mod -> scope -> key -> JSON text
type FlushBatch struct { ...; ModSet []ModRow; ModDel []ModKey }                            // written in the same transaction as the cells
type ModRow struct { WID int64; Mod, Scope, Key, Value string }
// hub: the world loads the rows with the world; after the snapshot the mod gets one forced `mod-store {mod, scope, data}` frame per scope.
// mod-set {mod, scope, key, value, rid}: value null deletes. Answered only when refused: mod-ack {rid, ok:false, err: scope-full | too-big | bad-scope}.
// The backstop: 96 KiB of key and value bytes per (wid, mod, scope); 64 scopes per (wid, mod); a scope is "" or a NameKey that matches a known player of the world.
// Durability: in memory at once, on disk within 1 s (the normal flush).
```

- [ ] **Step 1: Write the failing test** `TestModStore`: (a) a `mod-set` for scope `noah`, then a world reload (stop the world, join again): the host's welcome is followed by `mod-store` pages that hold the value; (b) `value: null` deletes; (c) 97 KiB in one scope is refused with `scope-full` and the stored bytes stay at their old value; (d) scope number 65 is refused with `scope-full`; (e) a flush writes `mod_store` in the same transaction as the cells (a failing cell write rolls back both: use a store test with a forced error); (f) a scope that is not `""` and not a known `NameKey` gets `bad-scope`.
- [ ] **Step 2: Run red.** **Step 3: Implement.** **Step 4: Run green** (`-race`).
- [ ] **Step 5: Commit.** `feat(siege-mp): per-world mod storage with caps and forced pages (C1.6)`.

---

### Task C1.7: Schema compat script, bandwidth replay, slice review

**Files:** Create `server/scripts/compat-check.sh`, `server/internal/e2e/compat_test.go`, `server/internal/net/mods_bandwidth_test.go`. (`server/README.md` is a C5 file; C1 does not edit it.)

**Interfaces:**
- Consumes: C0a.2 fixture `../../src/net/testdata/mod-bandwidth.ndjson`; the pinned base commit `ff27317` (`BASE` variable in the script).
- Produces: `bash server/scripts/compat-check.sh <outdir>` builds the base server into `<outdir>/mcserver-old` (via `git archive`) and prints that path. It exits 1 when `git` or `go` is missing (it never skips).

```bash
#!/usr/bin/env bash
# Builds the pre-siege server (commit $BASE) so a test can open a post-C database with it.
set -euo pipefail
BASE="${COMPAT_BASE:-ff27317}"
OUT="${1:?usage: compat-check.sh <outdir>}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
GO="${GO:-$HOME/.local/go/bin/go}"
command -v git >/dev/null 2>&1 || { echo "compat-check: git is missing" >&2; exit 1; }
[ -x "$GO" ] || GO="$(command -v go || true)"
[ -n "$GO" ] || { echo "compat-check: go is missing" >&2; exit 1; }
git -C "$ROOT" cat-file -e "$BASE^{commit}" || { echo "compat-check: commit $BASE is not in this repository" >&2; exit 1; }
mkdir -p "$OUT/base"
git -C "$ROOT" archive "$BASE" server | tar -x -C "$OUT/base"
( cd "$OUT/base/server" && "$GO" build -o "$OUT/mcserver-old" ./cmd/mcserver )
echo "$OUT/mcserver-old"
```

- [ ] **Step 1: Write the failing tests.** `compat_test.go` `TestSchemaCompat`: (1) open a temp database with the new `store.Open`, create a world, set `world_mods`, write `mod_store` rows and pack cells (id 1108); close it. (2) Run `compat-check.sh <tmp>` (the test fails, never skips, on a non-zero exit). (3) Start `mcserver-old` on a free port with `-token t -db <copy>`. (4) Dial it, join the world, send an edit of a core cell, wait for the echo. (5) Send SIGTERM; wait for exit 0. (6) Reopen the database with the new store: the edited cell, the `world_mods` row and the `mod_store` rows are intact. `mods_bandwidth_test.go` `TestModBandwidth`: parse the NDJSON, join two humans and a host, send each line as a `mod` frame without `to`, and count the bytes each human receives per second of fixture time: at most 10,000. An idle run (host sends nothing for 10 s) gives at most 1,000 bytes per second per human (pings and ticks only; the test excludes `tick`, which exists today). The old binary starts with `-addr 127.0.0.1:<free port>`, `-gcs-bucket ''`, `-token t`, and a clean environment (`MC_GCS_BUCKET`, `MC_TOKEN`, `MC_MIN_CLIENT`, `MC_MOD_TOKEN` deleted); it listens on `:8080` by default, which is the live port. The test fails (never skips) when `git` or `go` is missing. Step 6 of the test reads the edited row back, because with an abort trigger on `cells` the old binary still exits 0 and only the missing row shows the loss. The two spec mutations are both run: the abort trigger on `cells` (MC1-14) and the rebuilt `players` table (MC1-19).
- [ ] **Step 2: Run red** (script missing).
- [ ] **Step 3: Write the script and the tests.** The pin: the SHA must exist in this repo (`ff27317` is the `main` tip at the time of the plan).
- [ ] **Step 4: Slice gate.** `cd server && ~/.local/go/bin/go vet ./... && ~/.local/go/bin/go test -race -count=1 ./...`. A fresh reviewer applies MC1-1 to MC1-20, one at a time, and records red in the wave log. MC1-14 (the trigger) must make `TestSchemaCompat` red.
- [ ] **Step 5: Commit.** `feat(siege-mp): compat check against the pinned base, bandwidth replay (C1.7)`.

---

# Wave 1, slice C2a: the Node host and the SDK client (worktree `mobs-c2a`)

**Worktree:** `../mobs-c2a`, branch `mobs-c2a`, cut from `mobs` after gate G0b. **Group:** wave 1, parallel. **Files:** the C2a row of the file map, including one small edit in `packages/minicraft-bot/src/bot-world.ts` (`WorldCore` gets `get liveWorld(): World`, so the host reads and writes the world it feeds; no other slice touches that file). Nothing here is exported from the SDK `index.ts`.

**Tests of C2a and the build each is red on**

| Test (in `packages/minicraft-bot/test/` unless noted) | Proves | Red on |
|---|---|---|
| `src/engine/world/world.bare.test.ts` (root) | `ensureChunkBare` blocks equal `ensureChunk` blocks for the same chunk and overlay; `lights.length === 0`; `setBlock` on it does not throw | a bare chunk that skips the overlay |
| `chunk-window.test.ts` | the loader starts no chunk after 6 ms, and starts one when 7 ms are already gone; -1 outside; wrap across the seam; two overlapping windows share chunks by reference count; drop after 60 s; the chunk count stays flat after rule reads | a loader with no budget; no wrap; a drop that ignores the other window |
| `mod-client.test.ts` | hello fields; welcome (also with no `mods` field), snapshot, echo rule, `deny` restore; player table; `mod-up` states; storage pages; frames sent; one write is sent once by `flushEdits`; a logged error holds no `token=` | a hello with a wrong field; a client that sends an edit twice; a log that holds the token |
| `drawn-state.test.ts` | live mobs, markers, cracks, HUD rows; baseline = `mc`, `fk`, `hc`, then everything; an unchanged rounded pose sends no `mm` | a baseline that omits the HUD rows; a state that sends a frozen mob |
| `node-feed.test.ts` | the feed's own tracked table lists the defences of the snapshot (10 of 10) and queues nothing; other authors are inferred (`1108 to 1109` is `rotate`, `1108 to 1112` is `replace`); own writes are tagged `mod`; ops outside every window are dropped except tracked rows | own writes inferred; snapshot fed as `place`; an index built from `createTrackedIndex` (it sees 0) |
| `node-port.test.ts` | write refusals equal `GameLoop.setCell` (pinned to `MOD_WRITE_*` of `src/game/loop.ts`); caps 512 per call, 2,048 per tick; events go to the right audience; a kept write is sent once (one path) | a write inside a player; no cap; a second sender |
| `fall-ack.test.ts` | every effect event of the fall tick (`fp`, `fb`, `sd`, the friend toast) waits for the ack; a refusal or a 2 s time-out sends none of them and logs; mob events are not held | effects sent at once; a friend toast sent on a refused fall |
| `node-host.suite.devpack.test.ts` (second vitest config, dev-pack define) | `runApiSuite` (explicit skipped list with a pinned count) and `runRosterSuite` on the loopback rig; after a `mod-ack` refusal of `mod-set`, `storage.set` on that scope returns false | a host that sends A's HUD to B |
| `host-loop.test.ts` | fixed 100 ms grid; no catch-up after a 2 s stall | a loop that catches up |
| `host-runner.test.ts` | the action for each close code; 4007 re-reads the token file; poll 404 waits 60 s; after a close the host polls and does not reconnect by itself; leave rule; `onLeave` flushes before the port forgets the scope | a host that reconnects by itself; a leave on an empty roster; a token read once |
| `restart.test.ts` (fixture pack only) | reconnect equals restart: the pack is disposed and built again from storage, clients get the baseline; 15 s grace keeps the record. The siege part (`idle` halved, `armed` kept) is in C4a, because today's rules need C2b. | a reconnect that keeps old mobs |
| `host-ops.test.ts` | no token file read without `--token-file` (the test builds the args with `parseArgs`); `--server` required; `--tuning-file` refused on port 8080 and without `--test-server`; Node below 22 or no `WebSocket`: exit 2; an error text with `/ws?token=SECRET` is logged redacted; the heartbeat shows poll status and the restart count, not a per-process crash | a default token path; a logged token |
| `guard.test.ts` | the allow-list holds `src/game/research.ts`; the modhost build (entry under `packages/minicraft-bot/src`) passes the guard, holds the label and no test-pack name, and inlines no `VITE_` value | an import outside the list; an envPrefix that lets a `VITE_` value in |

**Mutations for the C2a reviewers**

| # | Mutation | Test that must go red |
|---|---|---|
| MC2a-1 | `ensureChunkBare` skips `overlay.applyTo` | `world.bare.test.ts` |
| MC2a-2 | the loader has no 6 ms check | `chunk-window.test.ts` |
| MC2a-3 | hello sends `bot: true` | `mod-client.test.ts` |
| MC2a-4 | the feed tags the host's own swap as `rotate` | `node-feed.test.ts` (the ammo slot case) |
| MC2a-5 | the snapshot is fed to the queue as `place` | `node-feed.test.ts` |
| MC2a-6 | `NodePort` sends `fb` (or the friend toast, or `fp`) at once | `fall-ack.test.ts` |
| MC2a-7 | `NodePort` accepts a write inside a player | `node-port.test.ts` |
| MC2a-8 | the runner reconnects by itself after 4010 | `host-runner.test.ts` |
| MC2a-9 | the runner leaves when the roster is empty | `host-runner.test.ts` |
| MC2a-10 | `parseArgs` defaults `--token-file` to `~/minicraft-mp/mod-token` | `host-ops.test.ts` |
| MC2a-11 | the baseline skips `hc` | `drawn-state.test.ts` |
| MC2a-12 | the guard allow-list loses `src/game/research.ts` | `guard.test.ts` |
| MC2a-13 | the feed builds its table with `createTrackedIndex` | `node-feed.test.ts` (10 of 10) |
| MC2a-14 | `ModClient` sends the edit from the hook and again at `flushEdits` | `mod-client.test.ts` |
| MC2a-15 | a refused scope still lets `storage.set` return true | `node-host.suite.devpack.test.ts` |
| MC2a-16 | the runner reads the token once | `host-runner.test.ts` (4007) |
| MC2a-17 | an error log keeps the URL as it is | `host-ops.test.ts`, `mod-client.test.ts` |
| MC2a-18 | a window drop frees a chunk that the other window needs | `chunk-window.test.ts` (overlap) |
| MC2a-19 | `DrawnState.move` sends an unchanged pose | `drawn-state.test.ts` |

**Perf:** one case of `chunk-window.test.ts` builds 100 chunks with the real generator (seed 741281) and checks p95 under 40 ms. The spec figure is 9 ms p95 on the 28-core desktop; the limit leaves room for a loaded machine. The host tick p95 and RSS are measured in C4a.

---

### Task C2a.1: `World.ensureChunkBare` and the chunk windows

**Files:** Modify `src/engine/world/world.ts`. Create `src/engine/world/world.bare.test.ts`, `packages/minicraft-bot/src/chunk-window.ts`, `packages/minicraft-bot/test/chunk-window.test.ts`.

**Interfaces:**
- Consumes: `World`, `ChunkOverlay`, `wrapDeltaX`, `worldToChunk`.
- Produces:

```ts
// world.ts
ensureChunkBare(cx: number, cz: number): Chunk;   // like ensureChunk: generate, apply the overlay, store; no fillChunkLights. Build it with `Chunk.over(cx, cz, h, blocks, EMPTY16, EMPTY8)`: the empty light arrays are accepted and out-of-range light writes are silent no-ops, so chunk.ts needs no change. `chunk.lights.length === 0` is the test for "no lights".
// chunk-window.ts
export type WindowOpts = { radius?: number /*80*/; budgetMs?: number /*6*/; dropAfterMs?: number /*60_000*/; now?: () => number };
export class ChunkWindows {
	constructor(world: World, opts?: WindowOpts);
	setAnchors(anchors: ReadonlyMap<string, { x: number; z: number }>): void;   // one per owner key; an owner missing for dropAfterMs loses its window. Windows overlap (two treasures near each other): a chunk is dropped only when no remaining window needs it (a reference count per chunk).
	pump(tickStartMs: number): number;     // builds chunks while now() - tickStartMs < budgetMs; when a window is incomplete it builds at least one even if the budget is already gone; returns the count built
	complete(owner: string): boolean;
	dispose(): void;                        // drops every chunk it built
}
```

- [ ] **Step 1: Write the failing tests.**

```ts
// chunk-window.test.ts
import { describe, it, expect, vi } from 'vitest';
import { World } from '../../../src/engine/world/world';
import { ChunkWindows } from '../src/chunk-window';
import { createReader, worldReads } from '../../../src/mods/api';

const world = () => new World(741281, { height: 256, genVersion: 4, saveVersion: 3 });

describe('ChunkWindows', () => {
	it('starts no chunk after the 6 ms budget, and at least one per tick', () => {
		let t = 0;
		const w = world();
		const real = w.ensureChunkBare.bind(w);
		vi.spyOn(w, 'ensureChunkBare').mockImplementation((cx, cz) => { t += 5; return real(cx, cz); });
		const win = new ChunkWindows(w, { now: () => t });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		expect(win.pump(t)).toBe(2);        // 5 ms, then 10 ms >= 6 ms: stop
		t += 100;
		expect(win.pump(t)).toBe(2);
	});
	it('a window crosses the east-west seam', () => {
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9 });
		win.setAnchors(new Map([['noah', { x: 505, z: 256 }]]));
		win.pump(0);
		expect(w.getChunk(31, 16)).toBeDefined();
		expect(w.getChunk(2, 16)).toBeDefined();   // x 32-47, within 80 blocks of 505 across the seam
		expect(w.getChunk(16, 16)).toBeUndefined(); // the far side of the world
	});
	it('builds one chunk even when the budget is already gone', () => {
		const w = world();
		const win = new ChunkWindows(w, { now: () => 7 });          // 7 ms elapsed since the tick started at 0
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		expect(win.pump(0)).toBe(1);
	});
	it('two overlapping windows share chunks: dropping one keeps the shared chunks and frees the rest', () => {
		let t = 0;
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9, now: () => t });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }], ['ben', { x: 280, z: 256 }]]));   // 24 blocks apart
		win.pump(0);
		win.setAnchors(new Map([['ben', { x: 280, z: 256 }]]));                                    // noah leaves
		t = 60_000; win.pump(t);
		expect(w.getChunk(16, 16)).toBeDefined();     // x 256-271: in both windows, ben still needs it
		expect(w.getChunk(11, 16)).toBeUndefined();   // x 176-191: only noah's window reached it
	});
	it('rule reads never build a chunk: the chunk count stays flat', () => {
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9 });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		win.pump(0);
		const n = w.chunkCount;
		const r = createReader(worldReads(w));
		for (let i = 0; i < 500; i++) expect(typeof r.block(100 + (i % 400), 64, 256 + ((i * 7) % 300))).toBe('number');
		expect(w.chunkCount).toBe(n);
	});
	it('drops a window 60 s after its owner leaves, not before', () => {
		let t = 0;
		const w = world();
		const win = new ChunkWindows(w, { budgetMs: 1e9, now: () => t });
		win.setAnchors(new Map([['noah', { x: 256, z: 256 }]]));
		win.pump(0);
		win.setAnchors(new Map());
		t = 59_999; win.pump(t);
		expect(w.getChunk(16, 16)).toBeDefined();
		t = 60_000; win.pump(t);
		expect(w.getChunk(16, 16)).toBeUndefined();
	});
});
```
  `world.bare.test.ts`: same seed and overlay, `ensureChunk` and `ensureChunkBare` give equal `blocks`; the bare chunk has `lights.length === 0`; `setBlock` on a bare chunk does not throw and does not allocate lights; an overlay edit made before the chunk exists shows in the bare chunk.
- [ ] **Step 2: Run red.** `npx vitest run src/engine/world/world.bare.test.ts` and `npm run test:bot -- chunk-window` (or `npx vitest run -c packages/minicraft-bot/vitest.config.ts chunk-window`).
- [ ] **Step 3: Implement.** Use the probe `/tmp/claude-1000/gate1-c2/lf.probe.ts` as the reference for what "no light arrays" means. Check every `World` method that reads `chunk.lights` (`setBlock`, light updates) and make sure it does nothing on a bare chunk. The host must read only through `worldReads`: `getBlock`, `findNearest`, `groundY` or `localSet` on an unbuilt chunk would run a full relight (26 ms).
- [ ] **Step 4: Run green.** Also run the whole `src/engine` folder (light code is hot).
- [ ] **Step 5: Commit.** `feat(siege-mp): World.ensureChunkBare and the light-free chunk windows (C2a.1)`.

---

### Task C2a.2: `ModClient` with the single edit path and token redaction

**Files:** Create `packages/minicraft-bot/src/mod-client.ts`, `packages/minicraft-bot/test/mod-client.test.ts`. Modify `packages/minicraft-bot/src/bot-world.ts` (`liveWorld` accessor).

**Interfaces:**
- Consumes: `MpClient`, `createWorld`, `WorldCore`, `KingdomStore`, `ModLink` (C0b.3), C0a.1 frame types, `CLIENT_VERSION`, `NEWEST_GEN_VERSION`, test fixtures `FakeWS`, `welcome`, `snapshot`.
- Produces:

```ts
export type ModClientOptions = { url: string; token: string; mod: string; bid: string; WebSocket?: WebSocketCtor };
export type ModWorldRow = { uuid: string; name: string; humans: number };
export type PlayerRecord = { serverId: number; key: string; name: string; skin: string; hasPose: boolean; x: number; y: number; z: number; state: ModUpState | null };
export type ModSession = {
	readonly uuid: string; readonly world: World; readonly kingdoms: KingdomStore; readonly seed: number;
	players(): readonly PlayerRecord[];
	storagePages(): ReadonlyMap<string, Record<string, unknown>>;            // scope -> record, from `mod-store`
	on(ev: 'join' | 'left' | 'state' | 'tick' | 'kingdom' | 'edit' | 'reset' | 'close' | 'mods', cb: (...a: any[]) => void): () => void;
	close(): void;
};
export class ModClient implements ModLink {
	constructor(opts: ModClientOptions);
	listWorlds(): Promise<ModWorldRow[]>;                       // GET /mod/worlds?mod=<mod> with the mod token
	connect(uuid: string): Promise<ModSession>;                 // rejects ModRefusedError { code } on a close before the welcome
	// ModLink: flushEdits(), mod(n, ev, to?), set(scope, key, value), lose(owner, cells, note, onAck). There is no raw edit(ops).
}
export function redactToken(text: string): string;   // replaces the value of `token=` (and a bearer token) with `***` in any text the host logs; every error and close text passes through it
export class ModRefusedError extends Error { constructor(readonly code: number); }
```
- Rules: hello is `{t:'hello', world, name: mod, skin: '', bid, proto: PROTO, gen: NEWEST_GEN_VERSION, resume: false, ver: CLIENT_VERSION, mod}` and has no `bot`. The echo rule (`msg.by === you`, `you` is 0) comes from `WorldCore`. A `deny` restores the cell. **One edit path (C38).** `NodePort` writes `session.world` inside `withKind('mod')`; that fires `world.onLocalWrite`, which is `MpSync.record`; `flushEdits()` is `MpSync.flushFrame()` (`MpSync.flush()` sends the extras, not the edits), which owns the cid, the pending map, the echo rule and the `deny` restore. `ModClient` never builds an `edit` frame itself. A welcome with no `mods` or `hosts` field (an old server) is read as empty lists. The `WorldCore` accessor `liveWorld` gives the world that `MpSync` watches. The client keeps `mod-up` states by `by`. It never sends a frame the mod role may not send (`pos`, `fx`, `extras`).

- [ ] **Step 1: Write the failing test.**

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import { CLIENT_VERSION, PROTO } from '../../../src/net/protocol';
import { ModClient, redactToken } from '../src/mod-client';
import { FakeWS, snapshot, welcome } from './fixtures';

beforeEach(() => { FakeWS.all.length = 0; });
const client = () => new ModClient({ url: 'http://127.0.0.1:18080', token: 'mod-t', mod: 'siege', bid: 'modhost:siege:box', WebSocket: FakeWS as never });

async function joined(over = {}) {
	const mc = client();
	const p = mc.connect('world-1');
	const ws = FakeWS.last;
	ws.open();
	ws.recv(welcome({ you: 0, mods: ['siege'], hosts: [], kingdoms: [], youKey: '', ...over }));
	ws.recvBin(snapshot([]));
	return { mc, ws, session: await p };
}

describe('ModClient', () => {
	it('sends a hello with mod and its bid, the newest gen, the build version, and no bot flag', async () => {
		const mc = client();
		void mc.connect('world-1').catch(() => {});
		const ws = FakeWS.last;
		ws.open();
		expect(ws.url).toContain('token=mod-t');
		expect(ws.sent[0]).toMatchObject({ t: 'hello', world: 'world-1', mod: 'siege', bid: 'modhost:siege:box', proto: PROTO, ver: CLIENT_VERSION, resume: false });
		expect(ws.sent[0]).not.toHaveProperty('bot');
	});
	it('keeps the player table from welcome.players, join, left, tick and mod-up', async () => {
		const { ws, session } = await joined({ players: [{ id: 2, key: 'noah', name: 'Noah', skin: 'sky', x: 10, y: 70, z: 10, yaw: 0, pitch: 0, hasPos: true }] });
		expect(session.players().map((p) => p.key)).toEqual(['noah']);
		ws.recv({ t: 'join', id: 3, key: 'ben', name: 'Ben', skin: 'rose' });
		expect(session.players().find((p) => p.key === 'ben')?.hasPose).toBe(false);   // no tick yet: counts as away
		ws.recv({ t: 'tick', poses: [[3, 20, 70, 20, 0, 0]] });
		ws.recv({ t: 'mod-up', mod: 'siege', kind: 'state', by: 3, data: { on: true, away: false, research: ['siege_shooters'], fresh: true } });
		expect(session.players().find((p) => p.key === 'ben')).toMatchObject({ hasPose: true, state: { on: true, fresh: true } });
		ws.recv({ t: 'left', id: 3 });
		expect(session.players().map((p) => p.key)).toEqual(['noah']);
	});
	it('sends mod, mod-set and mod-lose, and gives the ack to the callback', async () => {
		const { mc, ws } = await joined();
		mc.mod(7, [['mh', 1]], 2);
		mc.set('noah', 'director', { v: 1 });
		let got: unknown = null;
		mc.lose('noah', [[1, 2, 3]], 'note', (r) => { got = r; });
		const rid = (ws.sent.find((m) => m.t === 'mod-lose') as { rid: number }).rid;
		ws.recv({ t: 'mod-ack', rid, ok: false, err: 'rate' });
		expect(got).toEqual({ ok: false, err: 'rate' });
		expect(ws.sent.filter((m) => m.t === 'mod' || m.t === 'mod-set')).toHaveLength(2);
	});
	it('sends one write once: a world write inside withKind(mod) goes out at flushEdits, never twice, and its echo with by 0 is not applied again', async () => {
		const { mc, ws, session } = await joined();
		session.world.ensureChunk(16, 16);
		session.world.withKind('mod', () => session.world.setBlock(260, 70, 260, 1109));
		mc.flushEdits();
		mc.flushEdits();                                                         // a second flush has nothing to send
		const edits = ws.sent.filter((m) => m.t === 'edit');
		expect(edits).toHaveLength(1);
		expect((edits[0] as { ops: unknown[] }).ops).toHaveLength(1);
		const cid = (edits[0] as { cid: number }).cid;
		ws.recv({ t: 'edit', seq: 1, by: 0, cid, ops: [[260, 70, 260, 1109, 0, 0]] });
		expect(session.world.getBlock(260, 70, 260)).toBe(1109);                 // applied once
		ws.recv({ t: 'deny', cid: cid + 1, cells: [[260, 70, 260]] });           // a deny of an older batch name changes nothing here
	});
	it('a deny restores the denied cell', async () => {
		const { mc, ws, session } = await joined();
		session.world.ensureChunk(16, 16);
		const before = session.world.getBlock(261, 70, 260);
		session.world.withKind('mod', () => session.world.setBlock(261, 70, 260, 1109));
		mc.flushEdits();
		const cid = (ws.sent.find((m) => m.t === 'edit') as { cid: number }).cid;
		ws.recv({ t: 'deny', cid, cells: [[261, 70, 260]] });
		expect(session.world.getBlock(261, 70, 260)).toBe(before);
	});
	it('redacts the token in logged text and in an error that holds the socket URL', () => {
		expect(redactToken('WebSocket error for ws://127.0.0.1:8080/ws?token=SECRET123&x=1')).not.toContain('SECRET123');
		expect(redactToken('Authorization: Bearer SECRET123')).not.toContain('SECRET123');
	});
	it('reads a welcome with no mods and no hosts field as empty lists', async () => {
		const { session } = await joined({ mods: undefined, hosts: undefined });
		expect(session.uuid).toBe('world-1');
	});
	it('reports a close before the welcome as ModRefusedError with the code', async () => {
		const mc = client();
		const p = mc.connect('world-1');
		FakeWS.last.open();
		FakeWS.last.serverClose(4010);
		await expect(p).rejects.toMatchObject({ code: 4010 });
	});
});
```
  Add cases: a `deny` frame restores the cell in `session.world`; the host's own echo (`by: 0`) is not applied twice; `mod-store` pages fill `storagePages()`; `mod-reset` fires the `reset` event; a socket close after the welcome fires `close` with the code.
- [ ] **Step 2: Run red.** `npx vitest run -c packages/minicraft-bot/vitest.config.ts mod-client`.
- [ ] **Step 3: Implement** on `MpClient` with a `MemStorage` (the same trick as `BotClient.withWebSocket`). `MpClient` adds `tags: true`; the server ignores it for a mod.
- [ ] **Step 4: Run green.** **Step 5: Commit.** `feat(siege-mp): ModClient (C2a.2)`.

---

### Task C2a.3: `DrawnState` and `node-feed`

**Files:** Create `packages/minicraft-bot/src/{drawn-state,node-feed}.ts` and their two tests.

**Interfaces:**
- Consumes: `ModEvent` (C0a.2), `createPortRecorder` live maps (idea only), `EditQueue`, `inferKind` (C0b.1), `WorldBinding` and `HostCore` (C0b.2), `ModSession`. It does NOT consume `createTrackedIndex`: with a bare chunk built from the overlay the index sees 0 defences (`overlay.applyTo` writes `blocks` without marking the chunk modified, and the index scans only modified chunks).
- Produces:

```ts
export class DrawnState {
	spawn(owner: number | null, model: string, x: number, y: number, z: number, yaw: number, tint: string | null): number;   // host mob id, allocated here, from 0
	move(id: number, x: number, y: number, z: number, yaw: number): void;   // an unchanged ROUNDED pose records nothing, so a frozen mob sends no `mm`
	hurt(id: number): void;  remove(id: number, how: 0 | 1): void;  clear(): void;
	setMarker(key: string, m: ModMarker | null): void;  setCracks(key: string, cells: Vec[] | null, stage: number): void;  clearCracks(prefix: string): void;
	setHud(playerId: number, ev: ModEvent): void;                // hl, hb, hc
	baseline(playerId: number): ModEvent[];                      // [mc, fk (every crack prefix), hc, then every live mob (ms), marker (mk), crack group (fc), HUD row of that player]
	liveMobCount(): number;
}
// node-feed.ts
export function createNodeFeed(session: ModSession, windows: ChunkWindows, opts: { ownAuthor: number /* 0 */ }): { binding: WorldBinding; dispose(): void };
// `binding` is the host's `WorldBinding` (attach(queue), detach(), setRows(rows), tracked(rows)). The feed OWNS the tracked table: it builds it from the snapshot cells and keeps it from the session's `edit` events, for every cell of the world (the table does not depend on the windows).
// session 'edit' events: by === 0 => the host's own write: kind 'mod' (the rules skip it); by !== 0 => kind = inferKind(oldId, newId).
// The snapshot builds the tracked table and queues nothing. An op outside every window queues no edit, unless its old or new id is a tracked row (the table still changes).
```
- [ ] **Step 1: Write the failing tests** (`node-feed.test.ts`): (a) a snapshot with 10 defences (in chunks that the overlay builds bare) queues 0 items and `binding.tracked(['berry_turret'])` lists 10 of 10; (b) a remote `edit` from author 3 with `1108 → 1109` (a facing change) queues `{kind: 'rotate'}`, `1108 → 1112` (full to empty) queues `replace`, an air-to-defence queues `place`, and the tracked table follows each; (c) an echo with `by: 0` queues `{kind: 'mod'}` and `host-core` does not deliver it to `onBlockEdit`; (d) 5,000 ops far from every window queue nothing, but a tracked row far away is still tracked; (e) with the swap `full → empty` by the host itself the ammo-slot test (a stub rules object counts `onBlockEdit` calls: 0). `drawn-state.test.ts`: `baseline(1)` equals the exact list `['mc', 'fk…', 'hc', 'ms…', 'mk…', 'fc…', 'hl…']` after a scripted history, and omits another player's HUD rows.
- [ ] **Step 2: Run red. Step 3: Implement. Step 4: Run green.**
- [ ] **Step 5: Commit.** `feat(siege-mp): drawn state and the node feed (C2a.3)`.

---

### Task C2a.4: `NodePort`, `createNodeHost`, the node-host suite, fall ack

**Files:** Create `packages/minicraft-bot/src/{node-port,node-host}.ts`, tests `node-port.test.ts`, `fall-ack.test.ts`, `node-host.suite.devpack.test.ts`, helper `node-port.helpers.ts`.

**Interfaces:**
- Consumes: `ApiPort`, `ApiCtx`, `HostCore`, `createModApi`, `colorForRosterIndex` (C0b.2, C0b.1), `ModLink` and `createLoopback` (C0b.3), `splitEvents` (C0a.2), `DrawnState`, `ChunkWindows`, `createNodeFeed`, `MOD_WRITE_CALL_MAX` / `MOD_WRITE_TICK_MAX` / `TREASURE_LOSE_MAX` (the test reads them from `src/game/loop.ts` to pin the copies).
- Produces:

```ts
export type NodePortDeps = { mod: string; packs: readonly PackDef[]; world: World; link: ModLink; drawn: DrawnState; roster(): ModPlayer[]; state(id: number): { research: ReadonlySet<string>; away: boolean } | null; zones(): readonly ZoneInfo[]; nowMs(): number; log(line: string): void };
export class NodePort implements ApiPort {
	constructor(deps: NodePortDeps);
	beginTick(): void;                         // resets the write counters (512 per call, 2,048 per tick)
	flush(n: number): void;                    // one tick's outbox: `link.flushEdits()` (MpSync sends the `edit` frames; NodePort builds none), `mod-set`s, then one broadcast `mod` frame and one per player (each through `splitEvents` and `link.mod`)
	tick(): void;                              // checks open `mod-lose` acks against the 2 s time-out
}
export function createNodeHost(session: ModSession, link: ModLink, opts: { mod: string; packs: readonly PackDef[]; nowMs(): number; log(line: string): void; tuning?: unknown }): { core: HostCore; port: NodePort; dispose(why: 'exit' | 'off'): void };
```
- Rules: writes keep the `GameLoop.setCell` refusals (loaded, in the world, not bedrock, not 1009, not inside a player); a kept write goes to `session.world` inside `withKind('mod')` and nowhere else (C38: `MpSync` records and sends it; a write is never sent twice). `DrawnState.move` records nothing for an unchanged rounded pose, so a frozen mob sends no `mm`. After a `mod-ack` refusal of a `mod-set` the scope is marked refused and `CoreEnv.store.refused(pack, scope)` answers true, so `storage.set` on it returns false from then on (nothing is lost silently). `loseTreasure(playerId, cells)` checks owner, box and treasure cell on the host, sends `mod-lose`, returns true (false when its own check fails). `NodePort` holds **every effect event of the fall tick** until the ack (time-out 2 s): when a tick contains a `loseTreasure` call, the `fp`, `fb`, `sd` and `to` events of that tick (the puff, the blast, the lost sound, and the friend toast "<Name>'s treasure fell."), in any order of emission, go to a held list. On `ok: true` it sends them in the next flush. On a refusal or a time-out it sends **none of them** and calls `log` (a refused `mod-lose`, for example `no-owner`, must not leave a false toast or puff on a friend's screen). Mob events (`mr`, `mm`), HUD events and markers of the same tick are not held, so a refusal cannot leave a ghost mob. `NodePort.toast(playerId, text, merge?)` is the method that `createNodeHost`'s `CoreEnv.toast` calls. `give` runs `resolveGive` on the host. Events go to the audience of §5: `ms mm mh mr mc fs fp fb fc fk mk` and an untargeted `sd` to all; `hl hb hc to gv lo` and a targeted `sd` to one player.
- [ ] **Step 1: Write the failing tests.**

```ts
// fall-ack.test.ts
import { describe, it, expect } from 'vitest';
import { NodePort } from '../src/node-port';
import { makePortDeps } from './node-port.helpers';   // test helper: a flat world, createLoopback(world), one player "noah" (roster id 1) with a kingdom at 100,64,100; returns { deps, server, world, logged }

describe('the fall effects wait for the ack (C35)', () => {
	const fall = (clock: { t: number }) => {
		const { deps, server } = makePortDeps({ nowMs: () => clock.t });
		const port = new NodePort(deps);
		port.beginTick();
		expect(port.loseTreasure(1, [{ x: 100, y: 64, z: 100 }], 'note')).toBe(true);
		port.mobs!.remove(port.mobs!.spawn('siege', 'zombie', 120, 64, 100, 0), 'puff');   // a mob event of the same tick: NOT held
		port.fx!.puff(100, 64, 100, {});
		port.fx!.blast(100, 64, 100, 3);
		port.sound!.play('siege', 'treasure_lost', { x: 100, y: 64, z: 100 }, 1);
		port.toast(2, "Ben's treasure fell.");                                                // the friend toast (player 2 is the friend)
		port.flush(1);
		return { port, server, deps };
	};
	const codes = (s: ReturnType<typeof fall>['server']) => s.frames.mods.flatMap((f) => f.ev).map((e) => (e as unknown[])[0]);

	it('holds fp, fb, sd and the friend toast until mod-ack ok, then sends all four; the mob events are not held', () => {
		const clock = { t: 0 };
		const { port, server } = fall(clock);
		expect(server.frames.loses).toHaveLength(1);
		expect(codes(server)).toEqual(['ms', 'mr']);                  // the mob spawn and removal of the tick went out at once
		server.ackNext({ ok: true });
		port.beginTick(); port.flush(2);
		expect(codes(server).slice(2)).toEqual(['fp', 'fb', 'sd', 'to']);
	});
	it('sends none of them on a refusal, and logs it', () => {
		const clock = { t: 0 };
		const { port, server, deps } = fall(clock);
		server.ackNext({ ok: false, err: 'no-owner' });
		port.beginTick(); port.flush(2);
		expect(codes(server)).toEqual(['ms', 'mr']);                  // no puff, no blast, no sound, no friend toast
		expect(deps.logged.join('\n')).toMatch(/no-owner/);
	});
	it('sends none of them after the 2 s time-out, and logs it', () => {
		const clock = { t: 0 };
		const { port, server, deps } = fall(clock);
		clock.t = 2_001; port.tick(); port.beginTick(); port.flush(2);
		expect(codes(server)).toEqual(['ms', 'mr']);
		expect(deps.logged.join('\n')).toMatch(/time-out/);
	});
});
```
  `node-port.test.ts`: the refusal table (each row red on a build without that refusal), the caps, `MOD_WRITE_*` equal the constants of `src/game/loop.ts`, audience routing of events, `give` of an unknown item false, a kept write reaches `server.frames.edits` once, a frozen mob (same rounded pose) sends no `mm`, and the owner colours come from `colorForRosterIndex` by roster order (`ModPlayer.color`, with a host test that sets a colour per player). `node-host.suite.devpack.test.ts` (run by `vitest.devpack.config.ts`, which sets the dev-pack define the suite needs, see C2a.6): `runApiSuite('node host', rig, { expectSkipped: SKIPPED.length })` and `runRosterSuite('node host', multiRig)` with a rig over `createLoopback(world)`; `caps` of the node rig hold only what it has (no inventory, aim, hotbar, solo treasure bar or guard), `SKIPPED` is the explicit array of the case names that need the missing caps, and the count assertion makes a new skip visible. The rig advances `HostCore.step` and reads the frames through `decodeFrames` into `rec`. A case: after a `mod-ack` refusal of `mod-set` for a scope, `storage.set` on that scope returns false. A case in the same file: a random call sequence (seeded, 200 calls over mobs, fx, markers, hud, toasts) on the node host, then `decodeFrames(server.frames.mods, pack)` equals the `rec` of the fake host given the same sequence (mob ids normalised).
- [ ] **Step 2: Run red. Step 3: Implement. Step 4: Run green** (`npx vitest run -c packages/minicraft-bot/vitest.config.ts`).
- [ ] **Step 5: Commit.** `feat(siege-mp): NodePort, createNodeHost, loopback suite, fall ack (C2a.4)`.

---

### Task C2a.5: `HostLoop` and `HostRunner`

**Files:** Create `packages/minicraft-bot/src/{host-loop,host-runner}.ts`, tests `host-loop.test.ts`, `host-runner.test.ts`, `restart.test.ts`.

**Interfaces:**
- Consumes: `ModClient`, `ModSession`, `createNodeHost`, `ChunkWindows`, `createNodeFeed`, `DrawnState`, `Stepper`.
- Produces:

```ts
export class HostLoop {
	constructor(opts: { tick(dtSeconds: number, nowMs: number): void; after(): void; nowMs(): number; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void });
	start(): void; stop(): void;      // an absolute 100 ms grid; a stall over 500 ms is logged and the accumulator cleared, no catch-up
}
export type RunnerDeps = { mod: string; server: string; readToken(): string /* called again after a 4007 */; makeClient(token: string): ModClient; makeHost: typeof createNodeHost; nowMs(): number; setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout; log(line: string): void; exit(code: number): void; tuning?: unknown };
export class HostRunner {
	constructor(deps: RunnerDeps);
	start(): void;                    // the poll loop: every 3 s, listWorlds(), connect every listed world not joined
	stop(): Promise<void>;            // SIGTERM path: dispose each world with 'exit', wait up to 2 s for the sends, close 1001
	joined(): string[];
}
```
- Rules (§7.5, §7.6): every roster change logs one line, `roster +<key>` or `roster -<key>` (the e2e waits for it, and the heartbeat counts the roster); a `join` or `welcome.players` entry starts a record `{ rosterId, serverId, key, name, skin, x, y, z, state? }`. A `mod-up state` with `on: true` joins the roster (`playerJoined`); the first state of a session (`fresh`) or an off-to-on change sends that player a baseline. A `left` sets `away` at once and keeps the record 15 s; a `join` with the same `key` in that time rebinds the server id and keeps the wave; after 15 s `playerLeft(p, 'exit')`. A state with `on: false` calls `playerLeft(p, 'off')` at once. A player with no pose counts as away. The host leaves a world 30 s after the last human, then disposes the pack. After any close the host disposes that world's pack and goes back to the poll (it never reconnects by itself). A pack that stops (5 throws) clears what it drew, then `exit(3)`. 4001 three times in 60 s: `exit(4)` with "another host is running".

- [ ] **Step 1: Write the failing tests.**

```ts
// host-runner.test.ts (a scripted client; vi fake timers)
describe.each([
	{ code: 1001, wait: 3_000 }, { code: 4002, wait: 3_000 }, { code: 1008, wait: 3_000 }, { code: 4010, wait: 3_000 },
	{ code: 4001, wait: 10_000 }, { code: 4009, wait: 10_000 }, { code: 4007, wait: 60_000 },
])('close $code', ({ code, wait }) => {
	it(`disposes the pack, then polls again no sooner than ${wait} ms, and never reconnects by itself`, async () => {
		const h = rig({ worlds: [{ uuid: 'w1', name: 'W', humans: 1 }] });
		h.runner.start();
		await vi.advanceTimersByTimeAsync(3_000);
		expect(h.connects).toBe(1);
		h.closeSession('w1', code);
		expect(h.disposed).toEqual(['w1']);                    // the pack is disposed first
		await vi.advanceTimersByTimeAsync(wait - 1);
		expect(h.connects).toBe(1);                             // no reconnect before the wait
		await vi.advanceTimersByTimeAsync(3_100);
		expect(h.connects).toBe(2);                             // the poll lists it again
	});
});
```
  Further cases on the same rig (each its own `it`): three 4001 closes in 60 s call `exit(4)` and log "another host is running"; a poll 404 logs once and polls again after 60 s; the host stays in a world while any human is online and leaves 30 s after the last one, then disposes the pack; a rejoin with the same key within 15 s rebinds the server id and keeps the wave, and after 15 s `playerLeft(p, 'exit')` runs; two server ids with one `key` never make two roster players (the later `join` rebinds); a pack that throws 5 times in a row clears what it drew and calls `exit(3)`; `stop()` calls `dispose('exit')` on every world and closes 1001.
  Two more cases, with the rig holding a token source that changes between reads:

```ts
it('a 4007 makes the host read the token again before the next connect', async () => {
	const h = rig({ worlds: [{ uuid: 'w1', name: 'W', humans: 1 }], tokens: ['old-token', 'rotated-token'] });
	h.runner.start();
	await vi.advanceTimersByTimeAsync(3_000);
	expect(h.tokenReads).toBe(1);
	expect(h.lastTokenUsed).toBe('old-token');
	h.closeSession('w1', 4007);
	await vi.advanceTimersByTimeAsync(60_000 + 3_100);
	expect(h.tokenReads).toBe(2);
	expect(h.lastTokenUsed).toBe('rotated-token');
});

it('onLeave runs and its storage write reaches the link before the port forgets the player scope', async () => {
	const h = rig({ worlds: [{ uuid: 'w1', name: 'W', humans: 1 }], players: [{ key: 'noah', on: true }], rules: { onLeave: (api, p) => api.playerStorage(p.id).set('director', { v: 1 }) } });
	h.runner.start();
	await vi.advanceTimersByTimeAsync(3_000);
	h.humanLeaves('w1', 'noah');
	await vi.advanceTimersByTimeAsync(15_100);                                        // the 15 s grace is over: playerLeft(p, 'exit')
	expect(h.link('w1').frames.sets).toContainEqual({ scope: 'noah', key: 'director', value: { v: 1 } });
});
```

  `host-loop.test.ts`: fixed grid (ticks at 100, 200, ...), a 2 s stall produces one log and then ticks resume on the next grid slot with no burst. `restart.test.ts` (fixture pack only): drop the session socket and reconnect: the old pack is disposed with its ports muted, a new pack is built from the stored storage, and every roster player gets a baseline (`mc` first). The siege part (`warn`/`active`/`won` read as `idle` with the first countdown halved, `armed` stays) needs the owner-safe rules and runs in C4a (`restart.siege.test.ts`).
- [ ] **Step 2: Run red. Step 3: Implement. Step 4: Run green.**
- [ ] **Step 5: Commit.** `feat(siege-mp): host loop, runner, grace, baseline, restart (C2a.5)`.

---

### Task C2a.6: The runner script, ops, build, guard, unit template

**Files:** Create `packages/minicraft-bot/src/{host-ops,modhost}.ts`, `packages/minicraft-bot/vite.modhost.config.ts`, `packages/minicraft-bot/vitest.devpack.config.ts`, `scripts/modhost.ts`, `server/systemd/mcmod-siege.service`, tests `host-ops.test.ts`. Modify `packages/minicraft-bot/src/guard-plugin.ts`, `packages/minicraft-bot/test/guard.test.ts`, root `package.json`, `.gitignore`, the eslint config (ignore `dist-modhost/`).

**Interfaces:**
- Produces:

```ts
// host-ops.ts
export type HostArgs = { mod: string; server: string; tokenFile?: string; tuningFile?: string; testServer: boolean };
export function parseArgs(argv: readonly string[], env: Record<string, string | undefined>): HostArgs | { error: string; code: 2 };
export function readToken(args: HostArgs, env: Record<string, string | undefined>, readFile: (p: string) => string): string;   // MC_MOD_TOKEN, else --token-file; never a default path
export function checkRuntime(nodeVersion: string, hasWebSocket: boolean): { ok: true } | { ok: false; message: string; code: 2 };
// The heartbeat is logged once at start and then every 60 s (the rollout script waits for the first line).
export function heartbeat(s: { node: string; uptimeS: number; poll: string /* 'ok worlds=2' or 'error 401' */; worlds: number; roster: number; waves: string[]; mobs: number; tickP95: number; rssMb: number; restarts: number | null }): string;   // one line; no token
export function readRestarts(env: Record<string, string | undefined>, exec: (cmd: string, args: string[]) => string): number | null;   // runs `systemctl --user show -p NRestarts --value mcmod-siege` only when INVOCATION_ID is set (under systemd); null on any failure. The tests inject `exec`, so no test runs systemctl.
export { redactToken } from './mod-client';   // every logged error and close text passes through it
// package.json: "build:modhost": "vite build -c packages/minicraft-bot/vite.modhost.config.ts"  -> dist-modhost/modhost.mjs; "test:bot" also runs `vitest run -c packages/minicraft-bot/vitest.devpack.config.ts`
```
- `guardPlugin` allow-list gains `src/game/research.ts` (pure; `api.ts` imports it). The build entry is `packages/minicraft-bot/src/modhost.ts` (under the guard's allowed directories; `scripts/modhost.ts` is only a dev runner). `vite.modhost.config.ts` spreads the SDK's `BOT_ENV` (an `envPrefix` that nothing uses, an empty `envDir`), so no `VITE_` value is inlined. The build holds the label "Treasure Siege" and no test-pack name (`probe_`).
- `vitest.devpack.config.ts` includes `test/**/*.devpack.test.ts` and sets the same `__MC_DEVPACK__: 'true'` define as the root `vitest.config.ts`; the package tsconfig includes it. The default SDK config excludes `*.devpack.test.ts`.
- The unit template (`%h` for the home folder, the placeholder `@NODE@` for the Node path, no `After=` and no `Requires`). The rollout script (C5.3) replaces `@NODE@` with `command -v node`. The template never holds a real Node version.

```ini
[Unit]
Description=Treasure Siege rules host
[Service]
ExecStart=@NODE@ %h/minicraft-mp/modhost.mjs --mod siege --server http://127.0.0.1:8080 --token-file %h/minicraft-mp/mod-token
Restart=on-failure
RestartSec=5
TimeoutStopSec=10
[Install]
WantedBy=default.target
```

- [ ] **Step 1: Write the failing tests** (`host-ops.test.ts`): `parseArgs([])` errors (no `--server`); `parseArgs(['--mod','siege','--server','http://127.0.0.1:8080','--tuning-file','t.json'])` errors (needs `--test-server` and a port other than 8080); `readToken` takes the args that `parseArgs` returned (never a hand-built object, or the default-path mutation would stay green): with no env and no `--token-file` it throws and calls `readFile` zero times; `checkRuntime('20.11.0', true)` is `{ok:false, code:2}`; `checkRuntime('22.1.0', false)` likewise; the heartbeat input has no token field, so the real leak path is the socket URL (`/ws?token=`, `src/net/mp-client.ts:86`) inside logged error or close text: a test feeds `new Error('WebSocket failed: ws://127.0.0.1:8080/ws?token=mod-canary-7f3a')` through the host's error logger and checks the output holds no `mod-canary-7f3a`; `heartbeat({...poll: 'error 401', restarts: 2})` starts with the word `heartbeat ` (`expect(line).toMatch(/^heartbeat /)`: rollout step 9 greps for it, so a healthy host must never fail step 9 on a missing word) and shows `poll=error 401` and `restarts=2`; `readRestarts({}, exec)` returns null and never calls `exec`, and with `INVOCATION_ID` set it parses `exec`'s output. `guard.test.ts`: the allow-list holds `src/game/research.ts`; a build of `packages/minicraft-bot/src/modhost.ts` with the guard passes, holds the label, and inlines no `VITE_` value (the test sets `VITE_X=canary-vite` in the build environment and searches the output).
- [ ] **Step 2: Run red. Step 3: Implement.** `scripts/modhost.ts` is a thin entry that imports `packages/minicraft-bot/src/modhost.ts`, sets SIGTERM handling (`runner.stop()`, exit 0), and maps a stopped pack to exit 3. **Step 4: Run green; run `npm run build:modhost`**; check `dist-modhost/modhost.mjs` exists and `grep -c 'probe_'` is 0 (`check-dist` does this in C5.2).
- [ ] **Step 5: Slice review.** A fresh reviewer applies MC2a-1 to MC2a-19. Run `npm run test:bot` and `npm run bots:test` (the SDK is rebuilt). Append results to the wave log.
- [ ] **Step 6: Commit.** `feat(siege-mp): modhost runner, ops flags, build config, unit template (C2a.6)`.

---

# Wave 1, slice C2b: owner-safe siege rules (worktree `mobs-c2b`)

**Worktree:** `../mobs-c2b`, branch `mobs-c2b`, cut from `mobs` after gate G0b. **Group:** wave 1, parallel. **Files:** the C2b row. Solo behaviour does not change: the spec B sim (`mods/siege/siege.sim.test.ts`) and its tests guard it and stay unchanged.

**The first commit holds only tests** (C2b.1). They must be red on today's solo composer, and also red on the **replace-0 build**. Definition of that build (it removes the ambiguity about the shared parts): the composer creates one `Siege` **and one `createDefences` instance** per joined player, and every literal player id `0` in `mods/siege/rules/*.ts` becomes the id of the player that instance serves. The `MobBook`, the `Navigator` and the tuning stay shared, because "only `0` replaced by the player id" does not split them. The coordinator builds it on a throwaway branch `mobs-c2b-replace0`, cut from the tests commit, never merged. The reviewer runs the thirteen tests on both builds and records the red lists with the SHAs in the wave log. A test that is green on the replace-0 build does not count.

**Existing tests that go red by design** (the rewrite of these pins is not a weakening; list the rewritten names in the wave log): in `mods/siege/rules/index.test.ts` "builds its parts at init", the `createSiege` args test, and "has no other hook (onTracked, onJoin)" (the per-owner `Siege` is created in `onJoin`, which runs after `init`); in `director.test.ts` the rig, because `nav.step` moves from the director (`director.ts:407` and `:524`) to the composer, which steps it once per tick.

**Tests (C2b) and the build each is red on** (all in `mods/siege/siege.mp.sim.test.ts` on the fake multi host, unless said)

| Test | Proves | Red on |
|---|---|---|
| `a wins while b's wave runs` | A's won test ignores B's mobs | replace-0: one shared `MobBook` count |
| `a's treasure mined back while b's mobs live` | B's mobs and wave survive | replace-0: `book.clear()` clears all |
| `both treasures attacked at once` | two crack groups; one clear does not touch the other | replace-0: crack key `treasure` shared |
| `nav result is not shared between owners` | B's path goes to B's treasure; the keys carry the exact owner keys | replace-0: keys `gate:0` |
| `a's win refills only near a` | B's far defence keeps its ammo count | replace-0: refill covers all |
| `empty toast goes to the defence's owner` | and `told` is per owner | replace-0: toast to id 0 |
| `gate not in b's kingdom` | the 8-block margin holds, also across the seam | no `zones()` check |
| `away wave releases after 180 s` | mobs puff, caps free, director kept, `wave` does not rise | no release rule |
| `third wave waits` | and shows the new line | no `wavesMax` |
| `b's turret kills a's mob; drop goes to a` | B gets no drop and no toast | drop to the defence's owner |
| `fight sounds: owner full gain, friend 0.5, horn owner-only` | the sound policy of C24 | `sound.play` without `to` |
| `a fall in multiplayer removes only the treasure` | `mp.blastRadius` 0: the cube round the treasure is unchanged, no blast note, no `blast` fx; the friend gets a puff and "<Name>'s treasure fell."; with `mp.blastRadius` 3 the hemisphere goes | the solo radius used in multiplayer |
| `mobs, gates and markers wear the owner's palette colour` | `tint` of A's mobs is A's colour and differs from B's; gate marker colour too | no `tint` |
| existing solo sim + `tuning.test.ts` + `strings.test.ts` | solo keeps its meaning; new tuning keys read and clamped; new strings pass `lintKidString` | `director` moved into a nested map (golden keys `director`, `ammo`) |

**Mutations for the C2b reviewers**

| # | Mutation | Test that must go red |
|---|---|---|
| MC2b-1 | `MobBook.view(owner).count()` returns the world total | `a wins while b's wave runs` |
| MC2b-2 | the navigator key drops the owner (`gate:${n}`) | `nav result is not shared between owners` |
| MC2b-3 | the crack key is `treasure` without the owner | `both treasures attacked at once` |
| MC2b-4 | `refill` ignores `nearDistance` | `a's win refills only near a` |
| MC2b-5 | the drop goes to the player who owns the defence | `b's turret kills a's mob; drop goes to a` |
| MC2b-6 | `Director.pickSite` margin 8 becomes 0 | `gate not in b's kingdom` |
| MC2b-7 | `awayReleaseMs` ignored | `away wave releases after 180 s` |
| MC2b-8 | `wavesMax` read as 99 | `third wave waits` |
| MC2b-9 | the composer calls `nav.step` once per director | the new `index.test.ts` case "nav.step runs once per tick for two sieges" |
| MC2b-10 | `onLeave(p, 'exit')` skips the director flush | the new `index.test.ts` case "flush before the wave ends" |
| MC2b-11 | the wave seed ignores the player key | the new `index.test.ts` case "seeds differ for A and B" |
| MC2b-12 | the horn plays for every roster player | `fight sounds` |
| MC2b-13 | a friend's shot sound has gain 1 | `fight sounds` |
| MC2b-14 | the multiplayer fall uses the solo radius 3 | `a fall in multiplayer removes only the treasure` |
| MC2b-15 | the friend's fall toast is sent to the owner too | the same test |
| MC2b-16 | the mob `tint` is not passed to `mobs.spawn` | `palette colour` |

**Perf:** the sim test measures CPU time per `fake.step` with two waves running and asserts p95 at most 8 ms over the steps that ran a search (same method as the solo sim: process CPU time).

---

### Task C2b.1: The thirteen named tests, red first

**Files:** Create `mods/siege/siege.mp.sim.test.ts`.

**Interfaces:**
- Consumes: `createFakeHost({ multi: true, ... })`, `addPlayer`, `placeTreasure(x, y, z, playerId)`, `movePlayer`, `setCount`, `hudOf`, `toastsOf`, `givenTo`, `soundsFor`, `zonesNow`, `rec.sounds`, `liveMobs` with `tint` (C0b.2), `colorForRosterIndex` (C0b.1); the solo sim helpers (copy `ground` and `findSite` into the file: `.ts` helpers under `mods/` break the bundler scan, and a helper file with no test fails vitest).
- Produces: the helper `makeMpSim(opts)`:

```ts
type MpSim = {
	fake: FakeHost; a: number; b: number;                 // roster ids (keys 'noah' and 'ben')
	treasure(id: number): Cell;
	run(n: number): void; until(pred: () => boolean, max: number, what: string): number;
	dir(id: number): Dir;                                  // the director record in the player's scope
	gates(id: number): { x: number; z: number }[];         // markers `siege:gate:<key>:<n>`
	mobsOf(id: number): LiveMob[];  firstMob(id: number): LiveMob;   // waits for one
	craft(id: number, recipe: string): boolean;  stock(id: number, items: Record<string, number>): void;
	place(id: number, name: string, x: number, z: number, facing?: Facing): Placed;
	craftAndPlaceTurret(id: number): Placed;               // crafts through the real applyCraft + notifyCraft, then places beside the treasure
	navKeys(): string[];                                   // from a spy on Navigator.prototype.request
};
makeMpSim(opts?: { tuning?: unknown; players?: string[]; friendOnly?: boolean })   // friendOnly: the second player has no treasure and no wave
// - FAST tuning as the solo sim (armedMs, idleMs, warnMs 20 s), merged with opts.tuning by a DEEP merge per section (the solo sim merge is shallow: `{ director: { awayReleaseMs } }` would replace the whole `director` section and drop the fast countdowns, and the default 120-240 s armed time plus the 90 s warning would pass the 3,000-tick limit of `until`).
// - Every player's director record is preseeded with `crafted: true`, through `mods.scopes.siege.<key>.director` (a director stays `off` until a defence is crafted).
// - The player stands two blocks from his treasure; the two treasures are 60 blocks apart (outside each other's box and 8-block margin).
```

- [ ] **Step 1: Write the helper and the tests.** The first three in full:

```ts
import { SOUND } from './sounds';

describe('siege in multiplayer (spec C §9)', () => {
	it("a wins while b's wave runs", () => {
		const s = makeMpSim({ tuning: { director: { awayReleaseMs: 1_800_000 } } });   // b stays held for the whole run: the default 180 s release must not end her wave
		s.stock(s.a, { iron_ingot: 10, moss: 10 });
		s.craftAndPlaceTurret(s.a);                                   // a: one Berry Turret beside her treasure
		s.until(() => s.mobsOf(s.b).length > 0, 3000, "b's wave starts");
		const bt = s.treasure(s.b);
		s.fake.movePlayer(s.b, bt.x + 300, bt.y, bt.z);               // b walks away: her wave is held and her mobs stay alive
		s.until(() => s.dir(s.a).flags.won >= 1, 6000, 'a wins');
		expect(s.dir(s.a).flags.won).toBe(1);
		expect(s.dir(s.b).flags.won).toBe(0);
		expect(s.mobsOf(s.b).length).toBeGreaterThan(0);              // a's win test ignored b's mobs
		expect(s.dir(s.b).state).toBe('active');
	});

	it("a's treasure mined back while b's mobs live", () => {
		const s = makeMpSim();
		s.until(() => s.mobsOf(s.b).length > 0 && s.mobsOf(s.a).length > 0, 3000, 'both waves start');
		const bMobs = s.mobsOf(s.b).map((m) => m.id);
		const t = s.treasure(s.a);
		s.fake.edit(t.x, t.y, t.z, 0, 'mine');                        // a digs her treasure back up; the fake host's treasure(a) follows the block
		s.run(5);
		expect(s.dir(s.a).state).toBe('off');
		expect(s.mobsOf(s.a)).toEqual([]);
		expect(s.mobsOf(s.b).map((m) => m.id)).toEqual(bMobs);       // b's mobs and wave survive
		expect(s.dir(s.b).state).toMatch(/warn|active/);
	});

	it('nav result is not shared between owners', () => {
		const s = makeMpSim();
		s.until(() => s.gates(s.a).length > 0 && s.gates(s.b).length > 0, 3000, 'both gates are set');
		for (const o of [s.a, s.b]) {
			const m = s.firstMob(o);
			const t = s.treasure(o);
			const d0 = Math.hypot(m.x - t.x, m.z - t.z);
			s.run(100);
			const m2 = s.fake.liveMobs.get(m.id)!;
			expect(Math.hypot(m2.x - t.x, m2.z - t.z), `owner ${o}: the mob walks to its own treasure`).toBeLessThan(d0);
		}
		const keys = s.navKeys();
		expect(keys.length).toBeGreaterThan(0);
		// Exact owner keys. A loose pattern such as /^(gate|path):[a-z0-9 ]+:/ accepts today's `path:0:walker`, because a gate index looks like an owner key.
		for (const k of keys) expect(k).toMatch(/^(gate|path):(noah|ben):\d/);
		expect(keys.some((k) => k.startsWith('gate:noah:'))).toBe(true);
		expect(keys.some((k) => k.startsWith('gate:ben:'))).toBe(true);
	});

	it('fight sounds: owner full gain, friend 0.5, the horn for the owner only', () => {
		const s = makeMpSim({ friendOnly: true });                     // b is a friend who helps: he has no treasure and no wave
		s.stock(s.a, { iron_ingot: 10, moss: 10 });
		s.craftAndPlaceTurret(s.a);
		s.until(() => s.fake.rec.sounds.some((x) => x.name === SOUND.shot), 4000, 'a shot is fired');   // SOUND from mods/siege/sounds.ts: shot is 'shot', horn is 'siege_horn'
		const shots = s.fake.rec.sounds.filter((x) => x.name === SOUND.shot);
		expect(shots.filter((x) => x.to === s.a).every((x) => x.gain === 1)).toBe(true);
		expect(shots.filter((x) => x.to === s.b).every((x) => x.gain === 0.5)).toBe(true);
		expect(shots.some((x) => x.to === s.b)).toBe(true);
		const horns = s.fake.rec.sounds.filter((x) => x.name === SOUND.horn);
		expect(horns.length).toBeGreaterThan(0);
		expect(horns.every((x) => x.to === s.a)).toBe(true);           // the friend never hears the owner's horn
	});
	it('a partial tuning override keeps the fast countdowns (deep merge per section)', () => {
		const s = makeMpSim({ tuning: { director: { awayReleaseMs: 1_800_000 } } });
		const t = s.fake.mods.get()?.storage.siege?.tuning as { director: { armedMs: number[]; idleMs: number[]; warnMs: number; awayReleaseMs: number } };
		expect(t.director.awayReleaseMs).toBe(1_800_000);
		expect(t.director.armedMs).toEqual([20_000, 20_000]);
		expect(t.director.warnMs).toBe(20_000);
	});
	// The other nine tests of the table follow in the same file. Their setups are in the notes below.
});
```

  Notes for the nine others. `both treasures attacked at once`: read `fake.rec.fx` `cracks` calls: keys `mod:siege:treasure:noah` and `mod:siege:treasure:ben` both appear, and a `cracks(key, null, ..)` for A leaves B's last call non-null. `a's win refills only near a`: B's defence far from A keeps its `ammo` after A wins (read the stored `ammo` record). `empty toast goes to the defence's owner`: empty a defence of B with A's mobs only, `toastsOf(b)` gets one "empty" toast, `toastsOf(a)` gets none; a second empty gives no second toast to B (`told` per owner). `gate not in b's kingdom`: run 30 gate searches with B's box 31 blocks from A's treasure and assert no gate marker lies inside B's box expanded by 8, also with A's treasure at x = 505 (seam). `away wave releases after 180 s`: `setAway(a, true)`; step **up to 1,900 ticks** (the release is at 1,800; do not test the boundary); assert mobs puffed (`rec.mobs` has `remove` with `how: 'puff'`), `dir(a).wave` unchanged, state `idle` with a fresh countdown, and a third director can start (cap freed). `third wave waits`: a third player with a treasure: its row reads "Other waves go first. Yours is next." and it starts when one of the first two ends. `b's turret kills a's mob; drop goes to a`: two-pass site helper `siteOnPathOf(a)` (a probe run for A alone reads A's first gate marker; the wave seed hashes the player key, so the same gate comes back), B's treasure 31 blocks from A toward that gate, B's turret at B's box edge; after the kill `givenTo(a)` holds `bone`, `givenTo(b)` is empty, `toastsOf(b)` is empty. `a fall in multiplayer removes only the treasure`: tuning `director: { blastBreaksFromWave: 1, blastNeedsWin: false }`, no defence, A's wave reaches the treasure; `cube(3)` round the treasure equals the value before; `fake.treasureToasts` holds no "Next time"; `rec.fx` holds no `blast`; `toastsOf(b)` holds "Noah's treasure fell."; `toastsOf(a)` does not; a second run with `mp: { blastRadius: 3 }` changes the cube. `palette colour`: `s.firstMob(a).tint` equals `colorForRosterIndex(0)`, `s.firstMob(b).tint` equals `colorForRosterIndex(1)`, and the gate marker `siege:gate:noah:0` has `color` `colorForRosterIndex(0)`.
- [ ] **Step 2: Run red on today's composer.** `npx vitest run mods/siege/siege.mp.sim.test.ts` → all thirteen red.
- [ ] **Step 3: Build the replace-0 branch and show the same thirteen red.** Record both red lists and the SHAs in the wave log.
- [ ] **Step 4: Commit the tests only.** `test(siege-mp): thirteen named multiplayer sim tests, red first (C2b.1)`.

---

### Task C2b.2: Per-owner composer, storage, shared navigator

**Files:** Modify `mods/siege/rules/{index,siege,mob-book,nav,director,mobs-ai,cells}.ts` and their tests (`index.test.ts`, `mob-book.test.ts`, `director.test.ts`, `mobs-ai.test.ts`).

**Interfaces:**
- Consumes: C0b.2 `ModApi.playerStorage`, `players()`, `onJoin/onLeave`; `Navigator`.
- Produces:

```ts
// index.ts: rules() keeps `const sieges = new Map<number /*roster id*/, Siege>()`.
//   onJoin(p): creates a Siege for p (reads api.playerStorage(p.id).get('director')); onLeave(p, why): siege.onLeave(why), removes it.
//   onCraft(e): goes to sieges.get(e.playerId). tick(): every siege ticks; the composer calls nav.step(pool) ONCE per tick; a director never steps the navigator.
// mob-book.ts
class MobBook { view(owner: number): MobView }     // per-owner count, win test, "N left" (queued mobs count), endWave, held or frozen set; only the 20-mob cap reads the world total
// keys: navigator `gate:<ownerKey>:<n>` and `path:<ownerKey>:<gate>:<kind>`; crack `treasure:<ownerKey>`; markers `treasure:<ownerKey>` and `gate:<ownerKey>:<n>`
// wave seeds hash the player key. Storage `director` goes through playerStorage; a solo save keeps exactly the keys `director` and `ammo` (B12).
```
- New tests in `index.test.ts` (they replace the three pins that go red by design): "nav.step runs once per tick for two sieges" (spy on `Navigator.prototype.step`: one call per tick with two directors, not two); "onLeave('exit') flushes the director before the wave ends"; "seeds differ for A and B" (`waveSeed` of two sieges with different keys and equal wave number differ); "the sieges are created in onJoin and removed in onLeave".
- [ ] **Step 1: Confirm red.** Tests 1 to 4 of C2b.1 are the target; the solo sim must stay green throughout.
- [ ] **Step 2: Implement** in small steps: first the keys, then the `Map`, then `MobBook.view`. After each, run `npx vitest run mods/siege`.
- [ ] **Step 3: Run green:** `a wins while b's wave runs`, `a's treasure mined back while b's mobs live`, `both treasures attacked at once`, `nav result is not shared between owners`; plus the full solo sim and the golden storage keys.
- [ ] **Step 4: Commit.** `feat(siege-mp): per-owner composer, keys and mob views (C2b.2)`.

---

### Task C2b.3: Owner of a defence, refills, drops, toasts, sound policy

**Files:** Modify `mods/siege/rules/{defence-ai,siege,mobs-ai,director}.ts` and tests; create `mods/siege/rules/sound-policy.ts` (+ `sound-policy.test.ts`); `mods/siege/strings.test.ts` if a string changes.

**Interfaces:**
- A defence's owner is the owner of the kingdom whose box holds it (from `api.zones()`); a defence outside every box has none and shows no toast. Drops, their toasts and `give` go to the mob's owner (even if a friend's defence killed it). The "empty" toast and its `told` flag are per owner. A win refills only defences within `nearDistance` (horizontal, wrap-aware through `api.dx`) of the winner's treasure.
- Sound policy (C24), in `sound-policy.ts`:

```ts
export function playFight(api: Pick<ModApi, 'players' | 'sound'>, ownerId: number, name: string, x: number, y: number, z: number): void;   // shot, hit, pop
export function playOwnerOnly(api: Pick<ModApi, 'sound'>, ownerId: number, name: string): void;                                          // horn, fanfare, lost (local sounds)
// When the roster holds only the owner (solo, or a world with one player), both call `sound.play` exactly as today (no `to`), so the solo sim keeps its meaning.
// Otherwise playFight plays once per roster player with `{ to: p.id, gain: p.id === ownerId ? 1 : 0.5 }`, and playOwnerOnly plays `{ to: ownerId }`.
```
- [ ] **Steps:** target tests `a's win refills only near a`, `empty toast goes to the defence's owner`, `b's turret kills a's mob; drop goes to a`, `fight sounds`; a unit test of `sound-policy.ts` with a spy API (solo form, two-player form, owner-only); implement; run the full `mods/siege` folder; commit `feat(siege-mp): defence owners, near refill, drops to the mob's owner, sound policy (C2b.3)`.

---

### Task C2b.4: Gates, colours, away and held release, caps, hard fall radius 0

**Files:** Modify `mods/siege/rules/{director,mobs-ai,cells,siege}.ts`, `mods/siege/tuning.ts`, `mods/siege/tuning.test.ts`, `mods/siege/strings.test.ts` and tests.

**Interfaces:**
- Tuning gains `director.awayReleaseMs` (default 180,000; clamp 30,000-1,800,000), `director.wavesMax` (default 2; clamp 1-3, whole numbers) and `mp.blastRadius` (default 0; clamp 0-3, whole numbers). `resolveTuning` validates and clamps them; `tuning.test.ts` pins each default and clamp.
- `Director.pickSite` (the spec calls it `gateSite`) rejects a cell inside any `zones()` box of another owner, expanded by 8 blocks (wrap-aware). Gate model, markers and mobs get `tint = ModPlayer.color` (the palette colour the host set); `mobs.spawn(..., { tint })`.
- `away` (`ModPlayer.away`) and the distance rule hold a director: countdowns stop, spawning stops, the attack timer holds, its mobs freeze, defences skip frozen mobs. After `awayReleaseMs` away or held, the wave ends: mobs puff, nothing is lost, `wave` does not rise, the state is `idle` with a fresh countdown, the director record stays, the share of the caps is free.
- Caps: 20 live mobs (world total), 3 gates (a second wave gets the free gates, at least one), `wavesMax` waves at once. A third director waits in `idle`; its row reads "Other waves go first. Yours is next."
- Hard fall (C37): a director whose owner id is not 0 takes its blast radius from `mp.blastRadius` (default 0) instead of `director.blastRadius`. With radius 0 the cells of a fall are the treasure cell only, the `blast` fx is not called, and the note "Next time it can break blocks near it." is not added (it would be false). Every other roster player gets `fx.puff` at the treasure and the toast `${name}'s treasure fell.` (the owner gets the engine's lost toast, not this one).
- Strings added in this task: "Other waves go first. Yours is next." and the friend toast `${name}'s treasure fell.`; `strings.test.ts` lints both through `lintKidString` (the toast with a 16-character name).
- [ ] **Steps:** target tests `gate not in b's kingdom`, `away wave releases after 180 s`, `third wave waits`, `a fall in multiplayer removes only the treasure`, `palette colour`; then the whole C2b gate: `npx vitest run mods/siege`, `npm test`, a fresh reviewer applies MC2b-1 to MC2b-16 on the branch and records red; run the CPU timing assertion. Commit `feat(siege-mp): gate sites, owner colours, away release, wave caps, radius 0 (C2b.4)`.

---

# Wave 1, slice C3a: the browser link (worktree `mobs-c3a`)

**Worktree:** `../mobs-c3a`, branch `mobs-c3a`, cut from `mobs` after gate G0b. **Group:** wave 1, parallel. **Files:** the C3a row. `src/main.ts` is edited here and again in C3b (sequential). C3a does not edit `mod-drawing.ts` (C0b did) or `mp-client.ts`.

**Tests (C3a) and the build each is red on**

| Test | Proves | Red on |
|---|---|---|
| `src/engine/render/tint.test.ts` | at most 4 colour-band variants per model; a band, not a multiply (the changed texels are a minority and have the exact palette colour); the shader program count is unchanged; `clone` is never called; the hurt flash keeps the band; a fifth colour draws plain | a multiply of the whole texture; a clone per mob |
| `src/mods/mp-link.test.ts` | ignored with the switch off or an unknown pack; id map; baseline; `mod-reset` clears and re-sends `fresh`; `by: 0` no swing; `lo` handled with the switch off; re-grant on own `kingdom-gone`; `gv` obeys `resolveGive`; moves reach the renderer at 100 ms steps despite 30 ms of arrival jitter; zero cost with `mods: []` and with a welcome with no `mods` field; the pack leaving `mods` clears all drawings, HUD rows, markers and cracks and calls `onPackOff`; `debugState()` counts | a link that draws with the switch off; a link that applies each frame on arrival |
| `src/mods/mp-link.perf.test.ts` | one frame of 20 moves applies in 0.5 ms or less (process CPU time) | a link that rebuilds a map per event |
| `src/net/catalog-filter.test.ts` | with the ranges of the packs the world lists, siege blocks are not retired, a saved bar keeps the turret and the recipes stay; with no listed pack, the old behaviour | a filter that uses `catalogMax` only |
| `src/mods/mp-away.test.ts` | each away trigger: tab hidden, Esc open, play-time freeze, connection lost; none: not away | a trigger left out |
| `src/mods/mp-text.test.ts` | every exported child string passes `lintKidString` | a 13-word string |
| `src/mods/registry.test.ts` | `mpActivePacks(welcome.mods, extras.mods.on)`; `activePackNames(save, true)` stays `[]` for a solo save | packs on for a switch that is off |
| `src/net/mp-sync.test.ts` | extras carry `research` and `mods`; an old stash without them still parses | a stash that drops `research` |
| `src/ui/inventory.test.ts` | `Inventory.setPacks` follows the player's switch | packs from the world list alone |
| `src/mods/mp-wiring.test.ts` | markers go to the M map and not the minimap: no `minimap*` module imports `mp-link`; `main.ts` passes `link.markers()` to `WorldMap.draw` | a minimap that draws mod markers |

**Mutations for the C3a reviewers**

| # | Mutation | Test that must go red |
|---|---|---|
| MC3a-1 | `onFrame` ignores `isOn()` | `mp-link.test.ts` |
| MC3a-2 | `buildMpLink` returns a link for `mods: []` or for a missing `mods` | the zero-cost cases |
| MC3a-3 | `mod-reset` does not send the `fresh` state | `mp-link.test.ts` |
| MC3a-4 | `lo` is dropped when the switch is off | `mp-link.test.ts` |
| MC3a-5 | `gv` bypasses `resolveGive` | `mp-link.test.ts` |
| MC3a-6 | the colour is a multiply of the whole texture | `tint.test.ts` |
| MC3a-7 | `by: 0` plays the swing | `mp-link.test.ts` (edit case) |
| MC3a-8 | the link applies a frame's moves on arrival | `mp-link.test.ts` (jitter case) |
| MC3a-9 | `mpActivePacks` reads `welcome.mods` only | `registry.test.ts` |
| MC3a-10 | an unknown event code throws | `mp-link.test.ts` (unknown code) |
| MC3a-11 | the catalog filter ignores the ranges | `catalog-filter.test.ts` |
| MC3a-12 | `computeAway` leaves out the Esc trigger | `mp-away.test.ts` |
| MC3a-13 | a pack leaving `mods` leaves the cracks drawn | `mp-link.test.ts` (pack off) |
| MC3a-14 | the variant cap is 5 | `tint.test.ts` |

**Perf:** `mp-link.perf.test.ts` (CPU time), the `tint.test.ts` program count, and the headless `perf:bench` within +10 % of the baseline (the join path with `mods: []` must not change). Draw calls: boxes at most 260 (20 mobs × 8 boxes + 3 gates × 9 = 187); colour variants add textures and materials, not draw calls.

---

### Task C3a.1: Owner colour bands in the mob renderer

**Files:** Modify `src/engine/render/mob-renderer.ts` (+ `mob-renderer.test.ts`). Create `src/engine/render/tint.test.ts`.

**Interfaces:**
- Consumes: C0b.2 `MobDraw.spawn(..., tint?)` (already passed through `mod-drawing.ts`), `OWNER_PALETTE`.
- Produces:

```ts
MobRenderer.spawn(model: string, x: number, y: number, z: number, yaw: number, tint?: string): number;   // tint is `#rrggbb`
MobRenderer.variantsOf(model: string): { tint: string | null; texture: THREE.DataTexture; hurtTexture: THREE.DataTexture | null }[];   // test accessor
```
- Rules (spec §8): a variant is built on demand for (model, colour), at most 4 per model. It is its own runtime `DataTexture` (mob textures are not in `atlas.png`, so no atlas tile and no `build-atlas` change): a copy of the model's texture with a band of the exact colour painted over the rows between 40 % and 60 % of the **body** box's faces (the whole first box for a model with no body role, such as the gate beam). Its materials are built by the same factory as the plain ones (`MeshBasicMaterial` + `wirePlanet`), never by `clone()`, so `customProgramCacheKey()` is equal and the program count does not grow. The hurt texture of a variant is the red-shifted copy with the band painted again afterwards, so the flash keeps the owner colour. A fifth colour, or a tint that is not `#rrggbb`, draws with the plain texture. `dispose()` frees the variants.
- The colours are bright and none is a body colour of a siege mob (zombie green `0x5fa04a`, runner red `0xc04a3a`, beetle spot yellow `0xffe23a`, gate beam purple `0x9040d0`): Orange, Blue, Pink, Cyan. `palette.test.ts` pins the distance (C0b.1).

- [ ] **Step 1: Write the failing tests** (`tint.test.ts`, THREE without WebGL like `mob-renderer.test.ts`):

```ts
it('a band, not a multiply: the changed texels are a minority and hold the exact palette colour', () => {
	const r = rendererWithZombie();
	r.spawn('siege:zombie', 0, 64, 0, 0);                       // plain
	r.spawn('siege:zombie', 1, 64, 0, 0, '#ff8a00');            // Orange
	const [plain, band] = r.variantsOf('siege:zombie');
	const a = plain.texture.image.data as Uint8Array, b = band.texture.image.data as Uint8Array;
	let changed = 0;
	for (let i = 0; i < a.length; i += 4) {
		if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) {
			changed++;
			expect([b[i], b[i + 1], b[i + 2]]).toEqual([0xff, 0x8a, 0x00]);   // exact, not a product with the body colour
		}
	}
	expect(changed).toBeGreaterThan(0);
	expect(changed).toBeLessThan((a.length / 4) * 0.35);
});
it('at most 4 variants per model; the fifth colour draws plain; clone is never called', () => {
	const r = rendererWithZombie();
	const cloneSpy = vi.spyOn(THREE.Material.prototype, 'clone');
	for (const c of ['#ff8a00', '#3a5bff', '#ff2fd0', '#00e5ff', '#00ff88']) r.spawn('siege:zombie', 0, 64, 0, 0, c);
	expect(r.variantsOf('siege:zombie').filter((v) => v.tint !== null)).toHaveLength(4);
	expect(cloneSpy).not.toHaveBeenCalled();
});
it('the shader program count equals the untinted count', () => {
	const keys = (r: MobRenderer) => new Set(r.allMaterials().map((m) => m.customProgramCacheKey()));
	const plain = rendererWithZombie(); plain.spawn('siege:zombie', 0, 64, 0, 0);
	const tinted = rendererWithZombie(); for (const c of ['#ff8a00', '#3a5bff', '#ff2fd0']) tinted.spawn('siege:zombie', 0, 64, 0, 0, c);
	expect(keys(tinted).size).toBe(keys(plain).size);
});
```
  (`allMaterials()` is a second test accessor.) Add: the hurt texture of a variant still holds the band colour after the red shift; `dispose()` frees the variant textures; the nopack atlas golden test (`blocks.nopack.test`, `atlas-build.test`) stays green (no atlas change).
- [ ] **Step 2: Run red. Step 3: Implement. Step 4: Run green** (`npx vitest run src/engine/render src/mods`). **Step 5: Commit** `feat(siege-mp): owner colour bands in the mob renderer (C3a.1)`.

---

### Task C3a.2: `MpModLink`

**Files:** Create `src/mods/mp-link.ts`, `src/mods/mp-link.test.ts`, `src/mods/mp-link.perf.test.ts`, `src/mods/mp-text.ts`, `src/mods/mp-text.test.ts`.

**Interfaces:**
- Consumes: `decodeEvents` and `ModEvent` (C0a.2), `createModDrawing` and its ports (`mod-drawing.ts`), `resolveGive`, `ModUpState` (C0a.1), `lintKidString` (C0b.1).
- Produces:

```ts
export type LinkDeps = {
	welcome: Pick<Welcome, 'mods' | 'hosts' | 'you'>;          // mods and hosts may be undefined (an old server)
	packs: readonly PackDef[];
	send(msg: object): boolean;
	drawing: ModDrawing; hud: ModHudSink; toast(text: string, opts?: { merge?: string }): void;
	give(item: string, count: number, hotbar: boolean): boolean;       // main.ts: inventory + hotbar + autosave
	regrantTreasure(): void;                                            // the idempotent treasure grant (C3b.1)
	onPackOff(): void;                                                  // the pack left `mods` (a parent switched it off); C3b shows the toast
	research(): string[]; nowMs(): number;
};
export class MpModLink {
	constructor(deps: LinkDeps);
	setSwitch(on: boolean): void;            // stores it, calls drawing.prepare(...) when it turns on (before the first mobs.spawn), sends `mod-up state` (at most 4 a second), builds or clears the drawings
	setAway(away: boolean): void;
	onMods(mods: string[]): void;            // a pack that left the list: clears every drawing, HUD row, marker and crack of that pack within 2 s, then onPackOff()
	onHost(up: boolean): void;  onReset(): void;
	onFrame(m: ModMsg): void;                // ignored while the switch is off (except `lo`) or the pack is not in welcome.mods; strict decode
	onKingdomGone(owner: string, youKey: string): void;        // re-grants on its own kingdom-gone
	onRemoteEdit(by: number): { swing: boolean; sound: boolean };   // by === 0: false, false
	sendCraft(recipe: string, kind: CraftKind): void;
	update(dtMs: number): void;              // applies the moves that are due (see Timing)
	markers(): ModMarker[];                  // the `mk` markers, for WorldMap.draw (the minimap gets none)
	hostLine(): string | null;               // the Esc panel line (C3b chooses the words by Parents PIN)
	hostSleepingShown(): boolean;            // true after a "sleeping" toast; C3b shows "awake again" only then
	debugState(): { mobs: number; tints: (string | null)[]; hud: string[]; markers: number; cracks: number; on: boolean; hostUp: boolean | null; lastN: number };
	dispose(): void;
}
export function buildMpLink(deps: LinkDeps): MpModLink | null;   // null unless deps.welcome.mods lists a pack in deps.packs; builds nothing otherwise. A missing `mods` field is an empty list.
```
- Timing: the link applies the moves of tick `n` at `anchor + n × 100 ms`, where `anchor` is the arrival time of the first frame plus 100 ms; it sets the anchor again when the drift passes 150 ms. `MobRenderer.move` already slides each move over 100 ms from the drawn pose, so the link adds no second interpolation. Spawns, hurts, removes and per-player events apply on arrival. A snap above 8 blocks stays (spec B).
- Rules: `mk` events feed `markers()`. A broken event is skipped. `hl hb hc to gv lo` apply only to the link's own player (the host sets `to`). With the switch off, only `lo`, `mods`, `mod-host` and `mod-reset` are handled.
- `mp-text.ts` holds the child strings of the link and (added by C3b) the panels: `SLEEPING_TOAST` "The siege is sleeping.", `AWAKE_TOAST` "The siege is awake again.", `SLEEPING_LINE_PARENT` "The siege is sleeping. Ask a parent to wake it up.", `SLEEPING_LINE_FRIEND` "The siege is sleeping. Try again later.", `OFF_TOAST` "The siege is off. Your blocks stay.". `mp-text.test.ts` lints every export with `lintKidString`.

- [ ] **Step 1: Write the failing test.**

```ts
import { describe, it, expect } from 'vitest';
import { buildMpLink } from './mp-link';

// linkRig(opts) is defined at the top of this file: it builds an MpModLink over spy ports and a controllable clock, and returns
// { link, deps, sent, spawned, cleared, toasts, given, regrants, packOffs, moves /* {id,x,atMs} */, advance(ms), listeners() }.
const spawn = (id = 1, n = 1) => ({ t: 'mod' as const, mod: 'siege', n, ev: [['ms', id, 'zombie', 10, 64, 10, 0, null]] });

describe('MpModLink', () => {
	it('draws nothing and keeps no mob while the player switch is off', () => {
		const r = linkRig({ on: false });
		r.link.onFrame(spawn());
		expect(r.spawned).toEqual([]);
		expect(r.link.debugState().mobs).toBe(0);
	});
	it('ignores a pack the world does not list', () => {
		const r = linkRig({ on: true, mods: [] });
		r.link.onFrame(spawn());
		expect(r.spawned).toEqual([]);
	});
	it('a mod-reset clears the drawings and sends the state with fresh: true', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(spawn());
		r.link.onReset();
		expect(r.cleared).toBe(1);
		expect(r.sent.at(-1)).toMatchObject({ t: 'mod-up', mod: 'siege', kind: 'state', data: { on: true, fresh: true } });
	});
	it('handles lo with the switch off, and re-grants on its own kingdom-gone', () => {
		const r = linkRig({ on: false });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 2, to: 1, ev: [['lo', 'Your treasure fell!']] });
		expect(r.toasts).toHaveLength(1);
		r.link.onKingdomGone('noah', 'noah');
		expect(r.regrants).toBe(1);
	});
	it('gv obeys resolveGive: an unknown item is not given', () => {
		const r = linkRig({ on: true });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 3, to: 1, ev: [['gv', 'treasure_block', 1, false], ['gv', 'bone', 2, false]] });
		expect(r.given).toEqual([{ item: 'bone', count: 2, hotbar: false }]);
	});
	it('applies moves at exact 100 ms steps although the frames arrive with 30 ms of jitter', () => {
		const r = linkRig({ on: true });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 0, ev: [['ms', 1, 'zombie', 0, 64, 0, 0, null]] });
		const arrivals = new Map([[0, 1], [130, 2], [190, 3], [330, 4], [400, 5], [520, 6]]);   // arrival ms -> tick n; the host sends one every 100 ms, the network adds up to 30 ms of jitter
		for (let t = 0; t <= 900; t += 10) {
			r.advanceTo(t);
			const n = arrivals.get(t);
			if (n !== undefined) r.link.onFrame({ t: 'mod', mod: 'siege', n, ev: [['mm', 1, n * 2, 64, 0, 0]] });
			r.link.update(0);
		}
		const gaps = r.moves.slice(1).map((m, i) => m.atMs - r.moves[i].atMs);
		expect(gaps.length).toBeGreaterThanOrEqual(5);
		for (const g of gaps) expect(g).toBeGreaterThanOrEqual(90);   // the clock steps in 10 ms; every gap is 100 ms within one step
		for (const g of gaps) expect(g).toBeLessThanOrEqual(110);
	});
	it('a pack that leaves mods clears mobs, HUD rows, markers and cracks, then reports it', () => {
		const r = linkRig({ on: true });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 1, ev: [['ms', 1, 'zombie', 0, 64, 0, 0, null], ['mk', 'gate:noah:0', { x: 1, z: 2, label: 'Gate', color: '#ff8a00' }], ['fc', 'treasure:noah', [[1, 2, 3]], 2]] });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 1, to: 1, ev: [['hl', 'wave', 'Wave 1', null, false]] });
		r.link.onMods([]);
		expect(r.link.debugState()).toMatchObject({ mobs: 0, markers: 0, cracks: 0, hud: [] });
		expect(r.packOffs).toBe(1);
	});
	it('builds nothing when welcome.mods is [] or missing', () => {
		for (const mods of [[], undefined]) {
			const r = linkRig({ on: true, mods });
			expect(buildMpLink(r.deps)).toBeNull();
			expect(r.listeners()).toBe(0);
		}
	});
});
```
  `linkRig` lives in the test file (a helper file with no test fails vitest); the perf test repeats the 20-line rig. Cases to add: an unknown event code and a malformed event do not throw; `by: 0` edit gives no swing and no sound; the `fresh` state is sent after `welcome` and at most 4 a second after changes; `debugState().tints` shows the tint of each live mob (the `ms` tint is passed to the drawing port).
- [ ] **Step 2: Run red. Step 3: Implement. Step 4: Run green** and the perf test: 100 frames of 20 `mm` events cost 0.5 ms or less per frame (process CPU time).
- [ ] **Step 5: Commit.** `feat(siege-mp): MpModLink decode, draw, baseline, timing, pack off (C3a.2)`.

---

### Task C3a.3: Catalog filter for the listed packs

**Files:** Modify `src/net/catalog-filter.ts`, `src/net/catalog-filter.test.ts`, `src/main.ts` (the three call sites: `catalogBlocks`, `catalogHotbar`, `catalogRecipes`).

**Interfaces:**
- Produces:

```ts
export type IdRange = readonly [lo: number, hi: number];
export function listedPackRanges(mods: readonly string[] | undefined, packs: readonly PackDef[]): IdRange[];   // the idRange of each compiled pack that the world lists; [] for an old server (undefined) or an unknown name
export function catalogBlocks(blocks: BlockDef[], catalogMax: number, ranges?: readonly IdRange[]): BlockDef[];       // an id is legal when id <= catalogMax or inside a range
export function catalogHotbar(saved: BlockId[] | undefined, catalogMax: number, ranges?: readonly IdRange[]): BlockId[] | undefined;
export function catalogRecipes(recipes: readonly Recipe[], catalogMax: number, ranges?: readonly IdRange[]): readonly Recipe[];
```
- Why (probe, engine lens): `main.ts:497-498` and `:566` filter with `welcome.catalogMax`, which stays 1009. Today `catalogBlocks(BLOCKS, 1009)[1108].retired` is `true`; `catalogHotbar` strips the turret from a saved bar, and `catalogRecipes` drops the pack recipes. A reload would lose the turret from the bar and `Inventory.setPacks` would get retired pack blocks.
- [ ] **Step 1: Write the failing test.**

```ts
it('a listed pack range keeps its blocks, its hotbar ids and its recipes', () => {
	const ranges = listedPackRanges(['siege'], [siege]);
	expect(ranges).toEqual([[1100, 1299]]);
	expect(catalogBlocks(BLOCKS, 1009, ranges)[1108].retired).not.toBe(true);
	expect(catalogBlocks(BLOCKS, 1009)[1108].retired).toBe(true);             // no pack listed: today's behaviour
	expect(catalogHotbar([1, 2, 1108], 1009, ranges)).toEqual([1, 2, 1108]);
	expect(catalogHotbar([1, 2, 1108], 1009)![2]).not.toBe(1108);
	const turret = packRecipes([siege]).find((r) => r.output.kind === 'block' && r.output.name === 'berry_turret')!;
	expect(catalogRecipes([turret], 1009, ranges)).toHaveLength(1);
	expect(catalogRecipes([turret], 1009)).toHaveLength(0);
	expect(listedPackRanges(undefined, [siege])).toEqual([]);                  // an old server
	expect(listedPackRanges(['nope'], [siege])).toEqual([]);
});
it('an id in the gap above the core and outside every listed range is replaced in a saved bar', () => {
	expect(catalogHotbar([1050], 1009, [[1100, 1299]])![0]).not.toBe(1050);
});
```
- [ ] **Step 2: Run red. Step 3: Implement** (the old two-argument calls keep working). In `main.ts` the three calls pass `listedPackRanges(mp.welcome.mods, ACTIVE_PACKS)`. **Step 4: Run green** (`npx vitest run src/net src/ui`). **Step 5: Commit** `feat(siege-mp): catalog filter keeps the packs the world lists (C3a.3)`.

---

### Task C3a.4: Wiring: packs on, extras, away, status, markers, oracle

**Files:** Create `src/mods/mp-away.ts`, `src/mods/mp-away.test.ts`, `src/mods/mp-wiring.test.ts`. Modify `src/mods/registry.ts` (+ test), `src/net/mp-sync.ts` (+ test), `src/main.ts`, `src/ui/inventory.ts` (+ test).

**Interfaces:**
- Produces:

```ts
// registry.ts
export function mpActivePacks(welcomeMods: readonly string[] | undefined, extrasMods: { on: string[] } | undefined, packs?: readonly PackDef[]): string[];   // packs this client knows, listed by the world, and switched on by the player; [] when welcome.mods is absent (old server)
// mp-away.ts (pure)
export function computeAway(s: { tabHidden: boolean; escOpen: boolean; playTimeFrozen: boolean; connected: boolean }): boolean;   // true when any of the first three is true or connected is false
// mp-sync.ts: the extras the client sends carry `research` (array of ids) and `mods: { on: string[] }`; an old stash without them still parses.
// main.ts (multiplayer only):
//   - build the link when buildMpLink() is non-null; route `mod`, `mods`, `mod-host`, `mod-reset` frames; `Inventory.setPacks(mpActivePacks(...))`;
//   - setAway(computeAway(...)) on visibilitychange, Esc open/close, the play-time freeze, and a lost connection;
//   - `mod-up craft` after applyCraft; remote edits with by === 0 skip the friend-swing animation and sound;
//   - `mpMarkers = () => link.markers()` for WorldMap.draw (the existing `mpMarkers?.()` call at main.ts:1097); the minimap gets none;
//   - DEV only: window.__mc.modLink = { state: () => link.debugState() }.
```
- Zero cost: with `welcome.mods` empty or missing, or no known pack, `main.ts` creates no `MpModLink`, no listener, no DOM node.
- [ ] **Step 1: Write the failing tests:** `registry.test.ts` for `mpActivePacks` (switch off gives `[]`; absent `welcome.mods` gives `[]`; a listed known pack with the switch on gives it); `mp-away.test.ts` (each trigger alone gives true; none gives false; `connected: false` alone gives true); `mp-sync.test.ts` (extras `research` and `mods` round trip, and an old stash parses); `inventory.test.ts` (`setPacks`); `mp-wiring.test.ts` (a source scan: no file under `src/ui/minimap*` or `src/engine/render/minimap*` imports `mp-link`; `main.ts` contains `link.markers()` in the map call).
- [ ] **Step 2: Run red. Step 3: Implement. Step 4: Run green:** `npm test` (all three projects) and `npm run typecheck`; run the headless `perf:bench`.
- [ ] **Step 5: Slice review.** A fresh reviewer applies MC3a-1 to MC3a-14 and records red in the wave log.
- [ ] **Step 6: Commit.** `feat(siege-mp): browser wiring, packs on, extras, away, markers, oracle (C3a.4)`.

---

# Wave 1 merge, the smoke test (worktree `mobs-c4a`)

### Task W1.M: Merge and gate G1 (coordinator, in the `mobs` worktree)

- [ ] **Step 1: Check the no-overlap proof.** For each of `mobs-c1`, `mobs-c2a`, `mobs-c2b`, `mobs-c3a` run `git diff --name-only mobs...<branch>` and compare with the slice's row. A path outside its row blocks the merge. Check that the tag `siege-ab-21bdf8f` still points at 21bdf8f.
- [ ] **Step 2: Check that every slice shows its mutation table** in `/tmp/claude-1000/mods-wave-log.md` (all red) and that no frozen file changed. A contract fix goes through `mobs-c0a` or `mobs-c0b` first.
- [ ] **Step 3: Merge** in this order, one at a time, with `git merge --no-ff <branch>`: `mobs-c1`, `mobs-c2a`, `mobs-c2b`, `mobs-c3a`. Run `npm run typecheck` after each merge.
- [ ] **Step 4: Run gate G1:** `bash /tmp/claude-1000/wave-gate-c.sh /home/julien/Projects/Minicraft/.claude/worktrees/mobs /tmp/claude-1000/g1.log --need modhost`. The verdict line must say PASS. Fix on the slice branch, merge again, run the gate again.
- [ ] **Step 5: Cut `mobs-c4a`** from `mobs`.

### Task C4a: `smoke:modhost`, harness, round trip, host simulation, RSS

**Files:** Create `scripts/modhost-smoke.ts`, `scripts/lib/mp-harness.ts`, `src/mods/mp-harness.test.ts`, `packages/minicraft-bot/test/{roundtrip,node-host.sim,restart.siege}.test.ts`. Modify root `package.json` (`"smoke:modhost": "tsx scripts/modhost-smoke.ts"`). (C4b changes the harness later; C4a creates it because the smoke needs it.)

**Interfaces:**
- Consumes: `ModClient` (C2a.2), `createNodeHost`, `MpModLink` (C3a.2), `decodeFrames`, the built `dist-modhost/modhost.mjs`, the C2b `makeMpSim` idea.
- Produces (`scripts/lib/mp-harness.ts`, also used by C4b and by the playtest agents):

```ts
export function assertSafePort(port: number): void;                       // throws for 8080, 7777, 5173-5175 and anything below 1024
export async function freePort(): Promise<number>;                        // never 5173-5175, 7777, 8080
export function scrubbedEnv(base: NodeJS.ProcessEnv, extra: Record<string, string>): NodeJS.ProcessEnv;   // deletes MC_GCS_BUCKET, MC_TOKEN, MC_MIN_CLIENT, MC_MOD_TOKEN and INVOCATION_ID from base (so a test host never runs `systemctl show`), then adds extra
export function mcserverArgs(o: { port: number; dbDir: string; token: string; origins: string[] }): string[];   // ['-addr','127.0.0.1:<port>','-db',...,'-token',...,'-origins','<comma list>','-gcs-bucket','']
export function buildMcserver(scratch: string): string;                   // go build into scratch; returns the path
export function startMcserver(o: { bin: string; port: number; dbDir: string; token: string; modToken: string; origins: string[]; minClient?: number }): ChildProcess;   // env = scrubbedEnv(process.env, { MC_MOD_TOKEN: modToken, ...(minClient ? { MC_MIN_CLIENT: String(minClient) } : {}) }); registers the port as owned
export function startModhost(o: { bundle: string; server: string; modToken: string; tuningFile?: string; testServer?: boolean }): ChildProcess;
export function stopPort(port: number): void;                             // fuser -k <port>/tcp, ONLY for a port in the owned set (throws otherwise)
export async function startVite(port: number, env: Record<string, string>, scratch: string): Promise<void>;   // --strictPort, own VITE_CACHE_DIR = <scratch>/vite-cache-<port>, API URL blank; registers the port
export function stopChild(c: ChildProcess, signal?: NodeJS.Signals): Promise<void>;   // by handle; SIGTERM unless told
```
  `origins` is the Vite origin (`http://127.0.0.1:<vitePort>` and `http://localhost:<vitePort>`): without it the server's default list holds only `localhost:5173` and `localhost:4173`, and a browser on a random port gets no CORS header and a refused WebSocket. The smoke hides this (a raw Node WebSocket sends no Origin), so `mp-harness.test.ts` pins it.

**Tests (C4a) and the build each is red on**

| Test | Proves | Red on |
|---|---|---|
| `src/mods/mp-harness.test.ts` | `assertSafePort` refuses 8080, 7777, 5173-5175; `stopPort` on a port the harness did not start throws and never calls `fuser`; `scrubbedEnv` removes the five variables even when the base holds them; `mcserverArgs` holds `-origins`, `-gcs-bucket ''` and `127.0.0.1` | a harness that kills an unowned port; an env that leaks `MC_GCS_BUCKET` |
| `roundtrip.test.ts` | host output decoded by the real link equals the fake host's `rec` | an encoder that sends `mm` before its `ms`; a link that drops `sd` with `to` |
| `node-host.sim.test.ts` | two owners play on the node host; separate crack groups; tick p95 at most 8 ms; RSS with four windows at most 250 MB | a `NodePort` that sends A's HUD row without `to`; a window loader that holds more than the budget |
| `restart.siege.test.ts` | after a reconnect `warn`/`active`/`won` read as `idle` with the first countdown halved, `armed` stays | a reconnect that keeps old mobs |
| `smoke:modhost` | the real Go server and the real `ModClient` agree on hello, snapshot, edit rule, `mod`, `mod-lose`, `mod-reset`, 4010; the built bundle joins | a `ModClient` that sends a wrong `hello` field |

**Mutations for the C4a reviewers:** MC4a-1 `ModClient` sends `id` instead of `bid` (smoke step 4); MC4a-2 `splitEvents` reverses event order (round trip); MC4a-3 `NodePort` drops `to` from a `hl` frame (sim and round trip); MC4a-4 the host bundle reads no `MC_MOD_TOKEN` (smoke step 9); MC4a-5 `stopPort` skips the owned-set check (`mp-harness.test.ts`); MC4a-6 `scrubbedEnv` keeps `MC_GCS_BUCKET` (`mp-harness.test.ts`); MC4a-7 `startMcserver` omits `-origins` (`mp-harness.test.ts`).

- [ ] **Step 1: Write the failing tests.**
  - `mp-harness.test.ts`, for example:

```ts
it('stopPort refuses a port that the harness did not start, and never calls fuser', () => {
	const spawn = vi.spyOn(childProcess, 'spawnSync');
	expect(() => stopPort(41999)).toThrow(/not started by this harness/);
	expect(spawn).not.toHaveBeenCalled();
});
it('scrubbedEnv deletes the variables that could reach a real bucket, the live server or systemd', () => {
	const env = scrubbedEnv({ MC_GCS_BUCKET: 'real-bucket', MC_TOKEN: 'live', MC_MIN_CLIENT: '9', MC_MOD_TOKEN: 'live-mod', INVOCATION_ID: 'abc', PATH: '/bin' }, { MC_MOD_TOKEN: 'e2e-mod' });
	expect(env).toEqual({ PATH: '/bin', MC_MOD_TOKEN: 'e2e-mod' });
});
it('mcserverArgs passes the Vite origin, an empty gcs bucket and a loopback address', () => {
	const a = mcserverArgs({ port: 41001, dbDir: '/tmp/x', token: 'e2e', origins: ['http://127.0.0.1:41002'] });
	expect(a).toContain('-origins'); expect(a[a.indexOf('-origins') + 1]).toBe('http://127.0.0.1:41002');
	expect(a[a.indexOf('-gcs-bucket') + 1]).toBe('');
	expect(a[a.indexOf('-addr') + 1]).toBe('127.0.0.1:41001');
});
```
  - `roundtrip.test.ts`: a seeded random sequence of 300 calls (spawn, move, hurt, remove, shot, puff, blast, cracks, marker, hud line and bar, toast, sound, give) runs on the node host over `createLoopback(world)` and on `createFakeHost({ multi: true })`. The frames of the loopback go through the real `MpModLink` whose drawing ports are the recorder ports. The two `rec` objects are equal after mob-id normalisation.
  - `node-host.sim.test.ts`: real siege rules over `createNodeHost` and a scripted server, two owners (the C2b helper idea, with `crafted: true` director records). Both waves run, A's crack group and B's are separate, and the CPU time per `HostCore.tick` has p95 of 8 ms or less over the steps that ran a search. A second case builds four windows (two worlds, two treasures each, bare chunks) and reads `process.memoryUsage().rss`: at most 250 MB (the 400-chunk probe added about 117 MB to an RSS of 119-147 MB).
  - `restart.siege.test.ts`: kill the session socket mid-`active` and reconnect: the new pack reads `active` as `idle` with the first countdown halved; `armed` stays `armed`; every roster player gets the baseline.
- [ ] **Step 2: Run red** (modules missing or the smoke script absent).
- [ ] **Step 3: Write `scripts/modhost-smoke.ts`.** Steps, each an `ok`/`FAIL` line like `siege-e2e.ts` (`check(ok, what)`; exit 1 on a failure):
  1. Build `mcserver` into `$MODS_E2E_SCRATCH`, start it with `startMcserver` (free port, temp database, `-token e2e`, `MC_MOD_TOKEN=e2e-mod`, scrubbed environment).
  2. `POST /worlds` (player token) then `PUT /worlds/{uuid}/mods {"mods":["siege"]}`. Check the row lists `siege`.
  3. A scripted human: a raw Node `WebSocket` with `hello { ver: 4, name: 'Noah' }` (not `BotClient`: a bot gets no `mod` frames). It sends `mod-up state { on: true, away: false, research: [], fresh: true }`.
  4. `ModClient.listWorlds()` lists the world with `humans: 1`. `connect(uuid)`: the welcome has `you: 0`, the snapshot arrives, `welcome.mods` is `['siege']`.
  5. A pack-to-pack edit (the test seeds one cell of id 1108 by a human edit first) is echoed with `by: 0` to the human. A non-pack edit gets a `deny`.
  6. The host sends a `mod` frame with `to` set; the human gets it. Without `to` it also reaches the human.
  7. The human places a Treasure Block; `mod-lose` for it: the human sees `kingdom-gone`, then edits, then a `mod` frame holding `lo`; the host gets `mod-ack { ok: true }`.
  8. The host closes its socket: the human gets `mod-reset`. A second `connect` after the human left gets close 4010.
  9. The built `dist-modhost/modhost.mjs` runs against this server with `MC_MOD_TOKEN=e2e-mod --test-server`: its log shows it joined the world within 10 s and shows a heartbeat line at start (poll `ok`); the human's `mod-up on` shows as a roster line. Stop it with SIGTERM by handle; exit code 0. The log holds no `e2e-mod`.
  The script stops its children by handle and by owned port, runs `npm run build-atlas` at the end, and prints `ALL PASS`.
- [ ] **Step 4: Run green.** `MODS_E2E_SCRATCH=/tmp/claude-1000/smoke-c4a npm run smoke:modhost` (needs `npm run build:modhost` first). It is the first meeting of the real Go server and the real TS client: record every mismatch in the wave log. A mismatch in the contract goes through the contract freeze rule.
- [ ] **Step 5: Mutations.** Apply MC4a-1 to MC4a-7 and record red.
- [ ] **Step 6: Commit and merge.** `feat(siege-mp): smoke:modhost, harness, round trip, host simulation (C4a)`. The coordinator merges `mobs-c4a` into `mobs` and runs gate G1b (`--need modhost,smoke`).

---

# Wave 2: the menus and the first playtest (worktree `mobs-c3b`)

**Worktree:** `../mobs-c3b`, branch `mobs-c3b`, cut from `mobs` after C4a (it holds C3a). **Group:** serial after the smoke. **Files:** the C3b row.

**Every new child string, its owner and its test**

| String | Where | Test |
|---|---|---|
| "The siege is sleeping." / "The siege is awake again." | `mp-text.ts` | `mp-text.test.ts` lint; `mp-mods-menu.test.ts` exact text |
| "The siege is sleeping. Ask a parent to wake it up." (a browser with a Parents PIN) / "The siege is sleeping. Try again later." (any other browser) | `mp-text.ts` | same; one test per browser kind |
| "The siege is off. Your blocks stay." (a parent switched it off; players whose switch is on) | `mp-text.ts` | `mp-mods-menu.test.ts`; e2e M9 |
| `MODS_TEXT.stays`, exactly "Your blocks stay. Monsters stop. Turn it on again any time." (the Esc switch turned off; reused, not copied) | `mods-panel.ts` | `mp-mods-menu.test.ts` compares with `MODS_TEXT.stays`, never a typed copy |
| Parents panel title "Treasure Siege", blurb (the pack blurb), "On", "Off" | `mp-text.ts`, `menu.ts` | `mp-mods-menu.test.ts` exact text + lint |
| "Could not change it. Try again." (the `PUT` failed) | `mp-text.ts` | `mp-mods-menu.test.ts` (the switch reverts and the text shows) |
| "Players reload once when you turn it on." / "Anyone can use this. Set a PIN first." (the Parents panel, the second only when no PIN is set) | `mp-text.ts` | `mp-mods-menu.test.ts` |
| "The multiplayer server is sleeping." (exists) | `menu.ts` | existing test |
| "Other waves go first. Yours is next." / `<Name>'s treasure fell.` | rules (C2b) | `mods/siege/strings.test.ts` |
| Map marker labels "Gate" and "Treasure" (exist) | rules | `mods/siege/strings.test.ts` |

**Tests (C3b) and the build each is red on**

| Test | Proves | Red on |
|---|---|---|
| `src/ui/mp-mods-menu.test.ts` | the Esc entry shows only in a world that lists a known pack; the switch starts OFF and stays OFF for a joiner; the Parents list and switch (also under a plan, which calls `renderPlanParents(true, flash)` so the PIN is not asked again); the host line (with and without "Ask a parent"); the two toasts, "awake again" only after "sleeping"; no host at start shows the line and no toast; a host back in under 15 s gives no toast and the mobs are cleared; the switch-off toast; the multiplayer panel works when `/health` fails; a failed `PUT` reverts the switch and shows the text; a loading state shows while the list loads; the PIN hint shows only without a PIN | a switch that starts ON; a panel that uses the cloud gate |
| `src/net/mp-api.test.ts` | `setWorldMods` sends `PUT /worlds/{uuid}/mods` with the player token and `{mods}`; `listWorlds` rows keep `mods` | a PUT with the mod token |
| `src/game/mp-treasure.test.ts` (+ `solo-treasure.test.ts`) | the re-grant is idempotent; a lost `lo` or a reload costs nothing; the placed toast and the siege hint are one toast | a re-grant that gives a second block |
| `pause-menu.test.ts` (existing) | the solo entry name "Treasure Siege" and the id `pause-mods` stay | a renamed element id |

**Mutations for the C3b reviewers**

| # | Mutation | Test that must go red |
|---|---|---|
| MC3b-1 | `switchDefault` returns true | `mp-mods-menu.test.ts` |
| MC3b-2 | the Esc entry shows for an unknown pack name | `mp-mods-menu.test.ts` |
| MC3b-3 | the sleeping line shows at once (no `hosts` rule) | `mp-mods-menu.test.ts` |
| MC3b-4 | the Parents PUT uses `POST` | `mp-api.test.ts` |
| MC3b-5 | the re-grant adds a block when the bar already holds one | `mp-treasure.test.ts` |
| MC3b-6 | the Parents panel skips the PIN gate | `mp-mods-menu.test.ts` |
| MC3b-7 | a string over 12 words | `mp-text.test.ts` |
| MC3b-8 | "awake again" shows without a "sleeping" toast first | `mp-mods-menu.test.ts` |
| MC3b-9 | the friend line says "Ask a parent" | `mp-mods-menu.test.ts` |
| MC3b-10 | the multiplayer panel reads the cloud `/health` gate | `mp-mods-menu.test.ts` |
| MC3b-11 | a failed PUT leaves the switch flipped | `mp-mods-menu.test.ts` |

### Task C3b.1: Treasure re-grant and the lost toast in multiplayer

**Files:** Modify `src/game/treasure-grant.ts` (+ `solo-treasure.test.ts`), `src/main.ts`. Create `src/game/mp-treasure.test.ts`.
**Interfaces:** the spec calls the function `applyTreasureGrant`; today it is `treasureGrant(inv, store, ownsInFlight)` plus `grantSoloTreasure`. C3b.1 exposes one idempotent entry `applyTreasureGrant(inv: Inventory, store: KingdomStore, ownsInFlight: boolean): { changed: boolean; count: number | null }` (rename or wrapper; keep the old names exported if a test uses them). `main.ts` calls it from `LinkDeps.regrantTreasure` on the `lo` event and on its own `kingdom-gone`. The engine toast carries the note (`lostText(onBar, key, note)`). The treasure-placed toast and the siege hint are one toast.
- [ ] **Steps:** failing test (a call twice leaves exactly one block; an own `kingdom-gone` with the block already on the bar changes nothing; `lo` with a note shows the note once; a reload between `mod-lose` and the ack still ends with one block, from the saved extras plus the re-grant; the owner offline when the fall happens is not possible because the server needs him online); implement; run `npx vitest run src/game src/mods`; commit `feat(siege-mp): idempotent treasure re-grant and the lost toast (C3b.1)`.

### Task C3b.2: The Esc panel, the host status and the switch-off toast

**Files:** Modify `src/ui/pause-menu.ts`, `src/ui/mods-panel.ts` (+ tests), `src/mods/mp-text.ts`, `src/main.ts`. Create `src/ui/mp-mods-menu.test.ts`.
**Interfaces:** the Esc entry is named from the pack label ("Treasure Siege") and shows only in a world whose `welcome.mods` lists a pack this client knows. Its panel has the switch (OFF at first), the blurb and the host line. The panel is built by a multiplayer builder that does not call `packGateAllows` (the solo cloud `/health` gate, which would show "Not ready yet" when the cloud is down). The switch value lives in `extras.mods.on` and is sent by `MpModLink.setSwitch`. Turning it off shows `MODS_TEXT.stays` ("Your blocks stay. Monsters stop. Turn it on again any time."). Host status: `mod-host { up: false }` shows `SLEEPING_TOAST` and sets the line; `up: true` shows `AWAKE_TOAST` only when `link.hostSleepingShown()` is true, and always clears the line. The line is `SLEEPING_LINE_PARENT` when this browser has a Parents PIN set, else `SLEEPING_LINE_FRIEND`. Both toasts go only to players whose switch is on. `LinkDeps.onPackOff` shows `OFF_TOAST` to a player whose switch is on. Every string passes `lintKidString`.
- [ ] **Step 1: Write the failing test.**

```ts
describe('the multiplayer siege entry', () => {
	it('shows only in a world that lists a known pack, and the switch starts OFF', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: {} });
		expect(m.entry()?.textContent).toBe('Treasure Siege');
		expect(m.switchState()).toBe(false);
		expect(mountEsc({ welcomeMods: [], extras: {} }).entry()).toBeNull();
		expect(mountEsc({ welcomeMods: ['unknown_pack'], extras: {} }).entry()).toBeNull();
	});
	it('a friend who joins a world that was just switched on starts OFF', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: { inventory: {}, tools: [], hotbar: [], selected: 0 } });   // no `mods` key
		expect(m.switchState()).toBe(false);
		expect(m.sentStates()).toEqual([]);                       // the link sent no `on: true`
	});
	it('the sleeping line shows after up:false; awake again shows only after a sleeping toast', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: { mods: { on: ['siege'] } }, parentsPin: true });
		expect(m.hostLine()).toBeNull();
		m.hostFrame(true);                                        // up:true with no earlier up:false: the server's first poll
		expect(m.toasts()).toEqual([]);                           // no false "awake again"
		m.hostFrame(false);
		expect(m.hostLine()).toBe('The siege is sleeping. Ask a parent to wake it up.');
		expect(m.toasts()).toEqual(['The siege is sleeping.']);
		m.hostFrame(true);
		expect(m.toasts().at(-1)).toBe('The siege is awake again.');
		expect(m.hostLine()).toBeNull();
	});
	it('a browser with no Parents PIN gets a line without "Ask a parent"', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: [], extras: { mods: { on: ['siege'] } }, parentsPin: false });   // no host was ever seen
		expect(m.hostLine()).toBe('The siege is sleeping. Try again later.');
		expect(m.toasts()).toEqual([]);                           // the line only: no toast at the start
	});
	it('turning the Esc switch off shows MODS_TEXT.stays', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: { mods: { on: ['siege'] } } });
		m.flipSwitch(false);
		expect(m.panelText()).toContain(MODS_TEXT.stays);
	});
	it('a player whose switch is off gets no toast, and one whose switch is on gets the switch-off toast', () => {
		const off = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: {} });
		off.hostFrame(false);
		off.packOff();
		expect(off.toasts()).toEqual([]);
		const on = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: { mods: { on: ['siege'] } } });
		on.packOff();
		expect(on.toasts()).toEqual(['The siege is off. Your blocks stay.']);
	});
	it('a host that is back in under 15 s gives no toast, and the mobs are cleared by mod-reset', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: { mods: { on: ['siege'] } } });
		m.modReset();
		expect(m.toasts()).toEqual([]);
		expect(m.drawnMobs()).toBe(0);
	});
	it('the panel works when the cloud /health gate fails', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: {}, cloudHealth: 'down' });
		expect(m.switchDisabled()).toBe(false);
		expect(m.panelText()).not.toContain('Not ready yet');
	});
});
```
  `mountEsc` is a helper in the test file over the pure parts of `pause-menu.ts`/`mods-panel.ts` and a spy `MpModLink`.
- [ ] **Steps 2-4:** red, implement, green (`npx vitest run src/ui src/mods`). **Step 5:** commit `feat(siege-mp): Esc panel, player switch, host status, switch-off toast (C3b.2)`.

### Task C3b.3: The Parents panel

**Files:** Modify `src/ui/menu.ts` (`renderParentsBody`, `renderPlanParents`), `src/net/mp-api.ts` (+ test), `src/mods/mp-text.ts`. **Create `src/ui/menu.test.ts`** (it does not exist today; the Parents tests need the DOM, so it uses `installFakeDom` and `FakeEl` from `src/ui/fake-dom.test-utils`, as `inventory.test.ts` does).
**Interfaces:**

```ts
// mp-api.ts
class MpApi { setWorldMods(uuid: string, mods: string[], timeoutMs?: number): Promise<MpWorldRow>; }   // PUT /worlds/{uuid}/mods, player token, body {"mods": [...]}; the row it returns holds `mods`
```
The Parents card asks for the PIN when one is set (as today). Its body gets a panel "Treasure Siege": a loading line while `GET /worlds` runs; one switch per world (row `mods`); a change calls `setWorldMods` and shows the state from the answer; a failed `PUT` reverts the switch and shows "Could not change it. Try again."; when the site has no multiplayer address or the server is asleep it shows "The multiplayer server is sleeping." and no list. Under a schedule, `renderPlanParents(true, flash)` shows the same panel, and after a flip it calls `renderPlanParents(true, flash)` again so the PIN is not asked a second time. The panel shows "Players reload once when you turn it on." and, only when no PIN is set, "Anyone can use this. Set a PIN first."
- [ ] **Steps:** failing tests (fetch mock: the list shows the worlds; a switch change sends the exact PUT and updates from the answer; a failing PUT reverts and shows the text; asleep shows the sleeping text and no list; the same under `renderPlanParents` with no second PIN prompt; the PIN gate is unchanged; the PIN hint only without a PIN); implement; `npm test`; commit `feat(siege-mp): Parents panel with the world switch (C3b.3)`.

### Gate G2 and playtest 1

- [ ] **G2:** `bash /tmp/claude-1000/wave-gate-c.sh <mobs> /tmp/claude-1000/g2.log --need modhost,smoke`. A fresh reviewer applies MC3b-1 to MC3b-11.
- [ ] **Playtest 1 (a person reads the screenshots):** the `kid-playtest-lens` agent runs a throwaway headless muted script from `/tmp/claude-1000/pt1/` that reuses `scripts/lib/mp-harness.ts` (own server, own Vite, built host, two browsers, free ports, scrubbed environment). Checklist: (1) owner colours on grass, on stone and at dusk, with two **default-skin** players; (2) a friend joins mid-wave and flips ON; (3) an OFF friend watches a fall; (4) a parent flips the switch off mid-wave: what remains; (5) a host kill under 15 s and over 15 s; (6) the third-wave line; (7) the Esc panel with the host asleep (with and without a PIN); (8) the time from the switch to the first mob on real timers; (9) the friend's turret placement: can the friend help, and does a deny confuse him? Findings that are bugs go back to the owning slice as a repair pass (own review and gate).

---

# Wave 3: e2e (worktree `mobs-c4b`)

**Worktree:** `../mobs-c4b`, branch `mobs-c4b`, cut from `mobs` after G2. **Files:** the C4b row (`scripts/lib/mp-harness.ts` changes only; C4a created it).

**Scenarios and the build each is red on** (spec §13.3). The script `scripts/siege-mp-e2e.ts` picks free ports; starts its own `mcserver` (temp database, `MC_TOKEN=e2e`, `MC_MOD_TOKEN=e2e-mod`, scrubbed environment, `-origins` for its Vite), its own Vite (`VITE_MINICRAFT_MP_URL` and `VITE_MINICRAFT_MP_TOKEN` pointing at that local server, the API URL blank, `VITE_CACHE_DIR` per port), and the built `dist-modhost/modhost.mjs` with `--test-server --tuning-file <json>` (not for M12). It stops its children by handle with SIGTERM (M5 uses SIGKILL on its own test host, by handle). It never uses `pkill` or a port kill on a process it did not start. Two headless Chromium browsers start with `--mute-audio`. Every page aborts any request not to localhost, and such a request fails the run. It needs `MODS_E2E_SCRATCH`. It never reads `~/minicraft-mp`. Oracle: `window.__mc.modLink.state()` (`mobs`, `tints`, `hud`, `markers`, `cracks`, `on`, `hostUp`) and the page's `__soundLog`.

| Scenario | Proves | Red on |
|---|---|---|
| M1 baseline | a world with the switch off: only the empty arrays of R4, no menu entry, no `MpModLink`; the existing `e2e:mp` passes | a server that sends mod content when off |
| M2 two players | both switch on. A places a treasure and a defence; B places none (a friend who helps). Both draw A's mobs; the `tints` of A's mobs equal A's palette colour and differ from the colour of B's player, with two default skins. A gets the drop and toast; B does not. A's HUD has the `wave` row; B's HUD has no row at all. Heartbeat RSS under 250 MB. | HUD broadcast; a missing colour |
| M2b friend's turret | B has a treasure and a turret in B's box, on A's approach path (two-pass site). B's turret hurts A's mob. The drop goes to A, none to B. The page's sound log: A's page has the fight sounds at gain 1, B's page at 0.5; the horn only on A's page. | drop to the defence's owner; the same gain for all |
| M3 soft fall | A with no defence: the block returns to A's bar. The kingdom ends. B can build where the treasure stood. A can re-place. B sees a puff and the toast "<Name>'s treasure fell." | a kept kingdom |
| M4 hard fall | after a won wave (first live version, `mp.blastRadius` 0): only the treasure cell is removed; the hut round it and the defences stay; B sees the puff and the toast. A second run with `mp.blastRadius` 3 in the tuning file removes at most the hemisphere. | a blast in multiplayer |
| M5 host death | SIGKILL the test host. Both browsers clear mobs, HUD rows, markers and cracks in 1 s (the oracle counts are 0). After 15 s both show the sleeping toast. Building works. A restart brings `idle` waves and the awake toast. A clean SIGTERM clears the same way. | stale mobs; a stale crack |
| M6 reload mid-wave | A reloads. The baseline restores mobs and HUD. The wave goes on. | no baseline |
| M7 old client | a raw hello with `ver: 3` is refused 4004 (`error.min` is 4) in a world with the switch on. After the switch goes off it is admitted. | a missing gate |
| M8 caps | two waves at once. A third waits with the new line. 20 mobs in total. | per-player caps |
| M9 Parents | the Parents panel lists the world and flips it; both browsers show or hide the Esc entry; a friend who joins has the switch OFF. **With a live wave, a parent flips the switch off: within 2 s mobs, HUD rows, markers and cracks are 0 on both pages, the players whose switch is on see "The siege is off. Your blocks stay.", and building works.** | a switch that starts ON; a stale drawing; no toast |
| M10 friend joins mid-wave | B joins while A's wave runs, flips ON, and sees A's mobs and not A's HUD. | no baseline on switch-on |
| M11 friend leaves mid-wave | B closes the page. A's wave goes on. After 15 s B's own mobs puff and B's kingdom stays. | a wave tied to the friend |
| M12 real timers | one run on default tuning (no tuning file) for 250 s: the window builds within 15 s, a gate is found, the warning shows before the wave. The wave itself is not awaited. | a loader too slow for the gate search |

**Mutations for the C4b reviewers** (each makes one scenario red; the reviewer runs only that scenario, `--only M<n>`): MC4b-1 server sends `mod` frames to a world with the switch off (M1); MC4b-2 `NodePort` sends `hl` without `to` (M2); MC4b-3 `MpModLink` ignores `mod-reset` (M5); MC4b-4 baseline skipped on `fresh` (M6); MC4b-5 version gate removed (M7); MC4b-6 `wavesMax` read as 99 (M8); MC4b-7 switch default true (M9); MC4b-8 `mod-lose` keeps the kingdom (M3); MC4b-9 the multiplayer fall uses radius 3 (M4); MC4b-10 the colour is not set on `ModPlayer` (M2); MC4b-11 `onPackOff` shows no toast (M9); MC4b-12 `lo`-style fight sounds sent at gain 1 to the friend (M2b).

### Task C4b.1: Harness changes, M1 to M4, M2b

**Files:** Create `scripts/siege-mp-e2e.ts`. Modify `scripts/lib/mp-harness.ts` (only what the browsers need), root `package.json` (`"e2e:siege-mp": "tsx scripts/siege-mp-e2e.ts"`).
- [ ] **Step 1: Write the harness and M1 to M4, M2b.** The script uses `scripts/lib/mp-harness.ts`. Fast `tuning` goes in the file for `--tuning-file`, inside the clamp ranges of `resolveTuning` (same values as `scripts/siege-e2e.ts`, plus `awayReleaseMs: 30000`, `mp: { blastRadius: 0 }`). It prints `ok  ...` / `FAIL ...` lines and exits 0, 1 or 2 (2 = a non-localhost request). Each scenario starts a new must-mine world through `POST /worlds` and switches the siege on through the Parents UI in M9 and through `PUT` elsewhere. M2 assertion excerpt:

```ts
const a = await join(browser1, world, 'Noah'), b = await join(browser2, world, 'Ben');   // both with the default skin
await switchOn(a);
await hostLogLine(/roster \+noah/, 20_000);                                         // wait until the host has A on the roster: Orange goes to A only if A's mod-up reached the host first
await switchOn(b);
await hostLogLine(/roster \+ben/, 20_000);
await placeTreasure(a); await craftAndPlaceTurret(a);                                  // B places nothing
await until(() => state(a).mobs > 0 && state(b).mobs > 0, 90_000, "both pages draw A's mobs");
check(state(b).mobs === state(a).mobs, 'the friend draws the same mobs');
const ta = new Set(state(a).tints), tb = new Set(state(b).tints);
check(ta.size === 1 && [...ta][0] === ORANGE && [...tb][0] === ORANGE, "A's mobs wear A's palette colour on both pages");
check(state(a).hud.some((r) => r.startsWith('wave')), "A's HUD shows the wave");
check(state(b).hud.length === 0, "B's HUD holds no row");
await until(() => dropCount(a, 'bone') > 0, 60_000, "A's mob dies");
check(dropCount(b, 'bone') === 0, 'B gets no drop');
check((await hostRssMb()) < 250, 'host RSS under 250 MB');
```
  `ORANGE` is `#ff8a00` (the first palette colour, A is first in the roster). B's own director never writes a row because B placed no treasure (this is why M2 keeps B treasure-free: with a treasure and the fast tuning B's own `wave` rows would appear, and a check on the row name would go red on a correct build). M2b gives B a treasure and compares **row text**, never row names. `hostLogLine(re, ms)` waits for a line of the host's stdout that matches `re` (the host logs `roster +<key>` on each roster change and a `heartbeat ` line at start). `hostRssMb()` waits for a heartbeat line (the host logs one at start and then every 60 s) and parses `rss=`. `nearOf: a` is defined in the harness as "B's turret on the edge of B's box nearest A's first gate path cell (the two-pass helper)".
- [ ] **Step 2: Run red** (every scenario must fail on its mutation). **Step 3: Run green.** `MODS_E2E_SCRATCH=/tmp/claude-1000/e2e-c4b npm run e2e:siege-mp -- --only M1,M2,M2b,M3,M4`.
- [ ] **Step 4: Commit.** `test(siege-mp): e2e harness and scenarios M1-M4, M2b (C4b.1)`.

### Task C4b.2: M5 to M12, mutations, gate G3, playtest 2

**Files:** Modify `scripts/siege-mp-e2e.ts`.
- [ ] **Step 1: Add M5 to M12.** M5 sequence: SIGKILL the test host by handle; within 1 s `state(x).mobs === 0 && state(x).hud.length === 0 && state(x).markers === 0 && state(x).cracks === 0` on both pages; wait 15 s; both pages show the toast text "The siege is sleeping."; a block placed by B still reaches A; start a new host with the same arguments; both pages show "The siege is awake again."; `director` states read `idle`; then SIGTERM the host and check the same clear. M7 uses a raw Node `WebSocket` with `ver: 3` to check close 4004 and `error.min === 4`. M9 excerpt:

```ts
await until(() => state(a).mobs > 0, 90_000, 'A has a live wave');
await parentsFlip(world, false);                                   // the parent switches the siege off
await until(() => [a, b].every((p) => state(p).mobs === 0 && state(p).hud.length === 0 && state(p).markers === 0 && state(p).cracks === 0), 2_000, 'everything is gone within 2 s on both pages');
check(await toastShown(a, 'The siege is off. Your blocks stay.'), "A sees the switch-off toast");
check(await toastShown(b, 'The siege is off. Your blocks stay.') === state(b).on, 'B sees it only if his switch was on');
check(await canPlaceBlock(a), 'building still works');
```
- [ ] **Step 2: Run the whole script three times** (the three runs must all pass; log the flake rate in the wave log). Run each mutation MC4b-1 to MC4b-12 against its scenario; record red.
- [ ] **Step 3: Gate G3** (`--need modhost,smoke,mp-e2e`, verdict PASS). **Playtest 2:** the `kid-playtest-lens` agent reads screenshots of M2, M3, M5, M9 and M10 (two players, a fight, a fall, a host death, a parent flip, a friend who joins) and the Esc and Parents panels. Findings go back as repair passes.
- [ ] **Step 4: Commit.** `test(siege-mp): e2e scenarios M5-M12 (C4b.2)`.

---

# Wave 4: docs, canary, rollout script (worktree `mobs-c5`)

**Worktree:** `../mobs-c5`, branch `mobs-c5`, cut from `mobs` after G3. **Files:** the C5 row. C5 ships docs and a script. It does not release anything.

**Tests (C5) and the build each is red on**

| Test | Proves | Red on |
|---|---|---|
| `unit-names.test.ts` | R6: no `minicraft-*` glob, `pkill` or `killall` in new files; only the rollout script names a live unit, by exact name | a new file with `minicraft-*` |
| `dist-check.test.ts` (canary) | the mod canary is in no bundle; the player canary is in the site bundle (positive control); fail closed | a source that reads a `VITE_`-prefixed mod token |
| `rollout-script.test.ts` | see C5.3: `ROLLOUT_STUBS` required and checked, a missing stub stops the script before anything runs, stubs for `pkill`/`killall` with an empty log, a temp `ROLLOUT_HOME`, `--live` required, a dry run writes and reads nothing live, backups (the first one kept), `--rollback` restores the pre-run binary after two runs, token handling, restart, final checks that can fail, no token in output or arguments | a script with `pkill`; a script that writes two different tokens; a final check with `|| true` |
| `protocol-docs.test.ts` (existing) | the docs tables still match Go and TS after the runbook edits | a doc edit that breaks a table |

**Mutations for the C5 reviewers:** MC5-1 add `pkill -f modhost` to the rollout script (the stub logs it; the test asserts the stub log is empty; no real `pkill` runs); MC5-2 write a different token to `env`; MC5-3 rename the unit file; MC5-4 make one source file read `import.meta.env.VITE_MINICRAFT_MOD_TOKEN`; MC5-5 end step 9 with `|| true`; MC5-6 drop the `--live` check; MC5-7 wrap the token write in no `write_file` (a dry run then rotates the token); MC5-8 copy the unit with the `@NODE@` placeholder unchanged; MC5-9 `--rollback` restores the newest timestamped backup instead of the first (the double-run test goes red; the reviewer ran this one); MC5-10 remove the stub-folder check (the reviewer runs it only with a decoy folder first in `PATH` and no real `systemctl`, `journalctl` or `curl` reachable, so nothing real runs); MC5-11 a dry run reads `$MP/token` and calls `curl`; MC5-12 the prompt moves back after the build (a "no" then leaves a new binary).

### Task C5.1: Docs, the R6 lint, the siege.md fix, the runbook

**Files:** Modify `docs/mods.md` (Mod API v3, the roster, the host, `playerStorage`, `zones`), `docs/siege.md`, `docs/multiplayer.md`, `docs/kingdoms.md` (`mod-lose`, the 2 minute reserve), `docs/bots.md` (version 4, `OutdatedClientError`, bots never in the roster), `docs/protocol.md` (rollout appendix only), `server/README.md` (runbook), project `CLAUDE.md` (repo layout and status line). Create `src/mods/unit-names.test.ts`.
- `docs/siege.md`: replace the sentence "a merge ships A and B only: no server step" by: A and B are released from the local tag `siege-ab-21bdf8f`; the sentence "no server step" holds only for that tag, never for the moving `mobs` tip; C needs the server steps of the rollout script.
- The runbook (`server/README.md`, in STE) holds: the three-line message for the friend's family ("The page reloads once. Monsters now live in the world. Set a PIN in every browser that can open Parents."); the PIN advice (the PIN is per browser, and the friend's browser has its own store); the question list Q1-Q10 with the defaults, and the statement that without an answer the defaults apply (Q2 and Q3 are fixed behaviour, not switches: a "no" needs new code; Q4: Julien's own switch ON makes him a third player, so his wave waits); the rollback options (a) to (d) and `--rollback`; the log command `journalctl --user -u mcmod-siege -n 20 --no-pager`; what the heartbeat fields mean (`poll=ok worlds=N` against `poll=error 401`, `restarts=N` from systemd); the human checklist for rollout step 11 (two browsers on a real GPU, headphones: owner colours, the level of a friend's fight, a parent flips the switch off mid-wave, a friend joins mid-wave, the friend's device from Q8); and the remark that the Q8-Q10 defaults hold until Julien answers.
- [ ] **Step 1: Write the failing lint test.**

```ts
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

const NEW_FILES = ['server/systemd/mcmod-siege.service', 'server/scripts/siege-mp-rollout.sh', 'server/scripts/compat-check.sh', 'scripts/modhost.ts', 'scripts/modhost-smoke.ts', 'scripts/siege-mp-e2e.ts', 'scripts/lib/mp-harness.ts'];

describe('R6: unit names', () => {
	// New files write "a live unit" in prose; they never write the glob, not even in a comment.
	it('no new file uses a minicraft-* glob, pkill or killall', () => {
		for (const f of NEW_FILES) {
			const text = readFileSync(f, 'utf8');
			expect(text, f).not.toMatch(/minicraft-[*?[]/);
			expect(text, f).not.toMatch(/\b(pkill|killall)\b/);
		}
	});
	it('only the rollout script names a live unit', () => {
		// A unit-name pattern, not the URL text: a safety comment may say minicraft-server.leap-forward.ca (the live host name); it must not name the unit.
		for (const f of NEW_FILES.filter((x) => !x.endsWith('siege-mp-rollout.sh'))) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\bminicraft-(server|tunnel)\b(?!\.leap-forward)/);
	});
	it('the rollout script names a live unit only by exact name', () => {
		const text = readFileSync('server/scripts/siege-mp-rollout.sh', 'utf8');
		for (const m of text.matchAll(/\bminicraft-([a-z]+)\b/g)) expect(['server', 'tunnel', 'mp', 'mp-backups'], m[0]).toContain(m[1]);
	});
	it('the new unit is named mcmod-siege and has no After= or Requires=', () => {
		expect(readdirSync('server/systemd')).toContain('mcmod-siege.service');
		expect(readFileSync('server/systemd/mcmod-siege.service', 'utf8')).not.toMatch(/^(After|Requires)=/m);
	});
});
```
- [ ] **Steps 2-4:** red (the docs and lint targets are missing), write the docs in ASD-STE100 (the standing rule; no automatic STE checker exists, so the final reviewers read the docs for it), green (`npx vitest run src/mods src/net/protocol-docs.test.ts`). **Step 5:** commit `docs(siege-mp): runbook, Mod API v3, R6 lint (C5.1)`.

### Task C5.2: Canary check in `check-dist`

**Files:** Modify `scripts/check-dist.ts` (+ `src/mods/dist-check.test.ts`).
**Interfaces:** `scripts/check-dist.ts --canary` builds the site, the SDK and the host bundle into temp folders with `VITE_MINICRAFT_MP_TOKEN=player-canary` (the one name the site legitimately reads) and with the mod canary `mod-canary-7f3a` exported under **every `VITE_` name a source could use**: `VITE_MC_MOD_TOKEN`, `VITE_MINICRAFT_MOD_TOKEN`, `VITE_MOD_TOKEN`, and under `MC_MOD_TOKEN`. It searches every text file (js, mjs, map, json, html) of the three outputs. The player canary must be found in the site bundle (the positive control: it proves the build inlines values and the search works). The mod canary must be found in none of the three. `dist-modhost/modhost.mjs` must exist, hold the label "Treasure Siege", and hold no `probe_`. The check fails closed: a missing folder is an error. `vite.modhost.config.ts` already spreads `BOT_ENV` (an `envPrefix` that nothing uses), so no `VITE_` value reaches the host bundle; the canary check proves it.
- [ ] **Steps:** failing tests in `dist-check.test.ts` on temp folders (a folder holding `mod-canary-7f3a` reports it; a site folder lacking `player-canary` reports "positive control missing"; a missing `dist-modhost` reports fail-closed); implement; run `npx tsx scripts/check-dist.ts --canary` on the real build; mutation MC5-4: one source line reads `import.meta.env.VITE_MINICRAFT_MOD_TOKEN`: the site bundle then holds the canary and the check goes red. Update the gate script line 6d to add `--canary`. Commit `feat(siege-mp): canary check in check-dist (C5.2)`.

### Task C5.3: The rollout script, the dry-run merge, the final verification

**Files:** Create `server/scripts/siege-mp-rollout.sh`, `src/mods/rollout-script.test.ts`.
The script does spec §15 steps 1 to 9 (here numbered 1 to 9 again: the confirmation is step 3, before anything changes) and prints OK or stops at each. Julien runs it. This plan only writes it and tests it against stubs. A bare run does nothing on the live machine. **Test-mode safety:** with `ROLLOUT_HOME` set the script requires `ROLLOUT_STUBS` and exits 2 unless `systemctl journalctl curl sqlite3 go npm` all resolve inside that folder, so a test that forgets one stub cannot restart the live server; the server URL is `127.0.0.1:8080` only with `--live` (test mode defaults to the unreachable `127.0.0.1:1`); the knobs `ROLLOUT_SKIP_CHECKS`, `ROLLOUT_HEARTBEAT_WAIT`, `ROLLOUT_HEALTH_WAIT` and `ROLLOUT_SERVER_URL` are ignored in a live run. **A dry run** changes nothing and reads nothing live: it does not read `$MP/token` or `$MP/mod-token`, and it calls neither `curl` nor `systemctl`. **A "no" at the prompt** leaves only the backups of step 2 on disk (the prompt is step 3, before the build and the token). **`--rollback`** restores the FIRST backup `mcserver.bak-premods` (the script keeps it on the first run and never overwrites it), stops and disables `mcmod-siege`, and restarts the server last. Secrets reach `curl` through a config on stdin (`-K -`), never in the argument list.

```bash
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
	for c in systemctl journalctl curl sqlite3 go npm; do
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
if [ "${ROLLOUT_SKIP_CHECKS:-0}" != 1 ]; then
	( cd server && run "$GO" test -race -count=1 ./... )
	run npm test; run npm run test:bot; run npm run bots:test
	run npm run e2e:mp; run npm run e2e:siege; run npm run e2e:siege-mp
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
step "6 restart the server by its exact name (MC_MIN_CLIENT stays 3)"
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
step "8 install the unit, then restart it (a running host must read the token again)"
check_node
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
```
- [ ] **Step 1: Write the failing test `src/mods/rollout-script.test.ts`.** It copies `server/scripts/siege-mp-rollout.sh` and `server/systemd/mcmod-siege.service` into a temp repo layout (`<tmp>/repo/server/scripts/`, `<tmp>/repo/server/systemd/`), builds a fake `ROLLOUT_HOME` (`minicraft-mp/mcserver` holding `OLD-BINARY`, `mc.sqlite`, `token`, and an `env` holding `MC_TOKEN=x`), and puts a stub folder first in `PATH`, passed to the script as `ROLLOUT_STUBS`. **`pkill` and `killall` stubs are in the folder in every test run;** each stub appends its arguments to a log file and exits 0. Stubs: `go` (writes `NEW-BINARY-<n>` to the `-o` output), `npm` (creates `dist-modhost/modhost.mjs` in its cwd), `npx`, `sqlite3` (creates the `VACUUM INTO` file), `systemctl`, `journalctl` (prints a line with `heartbeat `), `curl` (logs its arguments, reads stdin when it gets `-K -`, prints the online JSON for `/worlds`, the `CURL_CODE` for the `-w` call, nothing for `/health`), `pkill`, `killall`. The real `node` is used (the machine has Node 22 or newer); a stub `node` that fails the version check is used in one case. Every test runs the script with `ROLLOUT_SKIP_CHECKS=1`, `ROLLOUT_HEARTBEAT_WAIT=3` and `ROLLOUT_HEALTH_WAIT=3`. **Before every run the helper asserts that `systemctl` resolves to the stub** (`which systemctl` equals `<stubs>/systemctl`) and that `ROLLOUT_HOME` starts with `os.tmpdir()`. After every run (`afterEveryRun()`): the `pkill`/`killall` stub log has no line; no output line and no stub-log line holds the mod token or the player token (the tokens reach `curl` on stdin); every `systemctl` line starts with `--user` and names only `minicraft-server` or `mcmod-siege`.

```ts
it('a bare run (no --live, no ROLLOUT_HOME) exits 2 and touches nothing', () => {
	const r = runScript({ env: { HOME: fakeHome }, args: [], withRolloutHome: false });
	expect(r.status).toBe(2);
	expect(existsSync(join(fakeHome, 'minicraft-mp'))).toBe(false);
});
it('a missing stub stops the script before any program runs (it must never reach the real systemctl)', () => {
	const r = runScript({ args: ['--yes'], removeStubs: ['systemctl'] });          // the helper puts a decoy folder, not the real one, first in PATH
	expect(r.status).toBe(2);
	expect(r.stderr).toMatch(/systemctl resolves to .* not into/);
	expect(stubLog('all')).toBe('');                                                 // nothing ran
	expect(readFileSync(`${rolloutHome}/minicraft-mp/mcserver`, 'utf8')).toBe('OLD-BINARY');
});
it('a stub folder that is not given (no ROLLOUT_STUBS) exits 2; --live with ROLLOUT_HOME exits 2', () => {
	expect(runScript({ args: ['--yes'], env: { ROLLOUT_STUBS: '' } }).status).toBe(2);
	expect(runScript({ args: ['--live'] }).status).toBe(2);
});
it('a dry run changes nothing, reads nothing live and calls neither curl nor systemctl', () => {
	const before = treeHash(rolloutHome);
	const r = runScript({ args: ['--dry-run'] });
	expect(r.status).toBe(0);
	expect(treeHash(rolloutHome)).toBe(before);
	expect(stubLog('curl') + stubLog('systemctl')).toBe('');
});
it('a full run: backups, token files equal and mode 600, the unit filled in and restarted, exact unit names', () => {
	const r = runScript({ args: ['--yes'] });
	expect(r.status).toBe(0);
	expect(readdirSync(`${rolloutHome}/minicraft-mp-backups`).some((f) => f.startsWith('mc-preswitch-'))).toBe(true);
	expect(statSync(`${rolloutHome}/minicraft-mp/mod-token`).mode & 0o777).toBe(0o600);
	const token = readFileSync(`${rolloutHome}/minicraft-mp/mod-token`, 'utf8');
	expect(readFileSync(`${rolloutHome}/minicraft-mp/env`, 'utf8')).toContain(`MC_MOD_TOKEN=${token}`);
	expect(readFileSync(`${rolloutHome}/minicraft-mp/env`, 'utf8')).toContain('MC_TOKEN=x');
	const unit = readFileSync(`${rolloutHome}/.config/systemd/user/mcmod-siege.service`, 'utf8');
	expect(unit).not.toContain('@NODE@');
	expect(unit).not.toContain('v22.0.0');
	expect(unit).toMatch(/ExecStart=\S*node /);
	const sc = stubLog('systemctl').split('\n');
	expect(sc.findIndex((l) => l.includes('enable mcmod-siege'))).toBeLessThan(sc.findIndex((l) => l.includes('restart mcmod-siege')));   // restarted, not only enabled
});
it('two runs then --rollback put back the content of the binary from before the first run', () => {
	expect(runScript({ args: ['--yes'] }).status).toBe(0);
	const token1 = readFileSync(`${rolloutHome}/minicraft-mp/mod-token`, 'utf8');
	sleepSeconds(1);                                                               // a second run gets another timestamp
	expect(runScript({ args: ['--yes'] }).status).toBe(0);
	expect(readFileSync(`${rolloutHome}/minicraft-mp/mod-token`, 'utf8')).toBe(token1);          // no rotation without --rotate-token
	expect(readFileSync(`${rolloutHome}/minicraft-mp/mcserver.bak-premods`, 'utf8')).toBe('OLD-BINARY');   // the first backup is kept
	expect(readFileSync(`${rolloutHome}/minicraft-mp/mcserver`, 'utf8')).toMatch(/^NEW-BINARY/);
	expect(runScript({ args: ['--rollback', '--yes'] }).status).toBe(0);
	expect(readFileSync(`${rolloutHome}/minicraft-mp/mcserver`, 'utf8')).toBe('OLD-BINARY');     // not the NEW binary that the first run backed up in the second run
	const sc = stubLog('systemctl');
	expect(sc).toMatch(/stop mcmod-siege/);
	expect(sc).toMatch(/disable mcmod-siege/);
	expect(sc.trimEnd().split('\n').pop()).toMatch(/restart minicraft-server/);
});
it('the final checks can fail: curl 401, is-active 3, no heartbeat, even with a huge journal', () => {
	expect(runScript({ args: ['--yes'], stubs: { curlCode: '401' } }).status).toBe(1);
	expect(runScript({ args: ['--yes'], stubs: { isActive: 3 } }).status).toBe(1);
	const r = runScript({ args: ['--yes'], stubs: { heartbeat: false } });
	expect(r.status).toBe(1);
	expect(r.stderr).toContain('journalctl --user -u mcmod-siege -n 20 --no-pager');
	expect(runScript({ args: ['--yes'], stubs: { journalLines: 3_000_000 } }).status).toBe(0);   // the heartbeat line comes first, then 3 million lines: no SIGPIPE failure
});
it('without --yes and with stdin at EOF the script prints a FAIL line, and a no leaves only the backups', () => {
	const r = runScript({ args: [], stdin: '' });
	expect(r.status).toBe(1);
	expect(r.stderr).toContain('FAIL no answer on stdin');
	expect(readFileSync(`${rolloutHome}/minicraft-mp/mcserver`, 'utf8')).toBe('OLD-BINARY');
	expect(existsSync(`${rolloutHome}/.config`)).toBe(false);
	expect(runScript({ args: [], stdin: 'n\n' }).stderr).toContain('cancelled');
});
it('Node older than 22 stops the script before the unit is written', () => {
	const r = runScript({ args: ['--yes'], stubs: { nodeOld: true } });
	expect(r.status).toBe(1);
	expect(existsSync(`${rolloutHome}/.config/systemd/user/mcmod-siege.service`)).toBe(false);
});
it('two different tokens in the two files stop the script', () => {
	const r = runScript({ args: ['--yes'], mutateScript: (s) => s.replace("printf 'MC_MOD_TOKEN=%s\\n' \"$TOKEN\"", "printf 'MC_MOD_TOKEN=%s\\n' \"x$TOKEN\"") });
	expect(r.status).toBe(1);
	expect(r.stderr).toContain('the token files differ');
});
```
- [ ] **Step 2: Run red** (script missing). **Step 3: Write the script.** **Step 4: Run green.** Run `bash -n server/scripts/siege-mp-rollout.sh`. The real script is never run here.
- [ ] **Step 5: Dry-run merge into `staging` (coordinator, before the last gate; scratch only, never pushed).**

```
git -C /home/julien/Projects/Minicraft/.claude/worktrees/mobs rev-parse staging mobs        # record both SHAs in the wave log
git -C /home/julien/Projects/Minicraft/.claude/worktrees/mobs worktree add --detach /tmp/claude-1000/dry-merge staging
cd /tmp/claude-1000/dry-merge && git merge --no-commit --no-ff mobs; echo "merge exit $?"; git status --short | head -40
git merge --abort; cd - && git worktree remove --force /tmp/claude-1000/dry-merge
```
  Write the result (clean, or the list of conflicting paths) in the wave log. A conflict is reported to Julien; the plan does not resolve it on `staging`. The scratch worktree is detached: the `staging` branch is never moved and nothing is pushed.
- [ ] **Step 6: Final verification (superpowers:verification-before-completion).** On a fresh clone of the final `mobs` tip: `npm ci` (root, `api`, `bots`), `npm run build-atlas`, then gate G4 (`--need modhost,smoke,mp-e2e`, verdict PASS; e2e ×3, `smoke:modhost`, `check-dist --canary`, headless `perf:bench` and `funnel-bench` within limits), `git status` clean. Two fresh independent reviewers (rules and gameplay with the engine view; server, protocol and ops with the rollout view) run the mutations of every slice and the Review Focus list. One fix pass, then gate G4 again. A final `kid-playtest-lens` sign-off with screenshots, using the playtest 1 checklist.
- [ ] **Step 7: Commit.** `feat(siege-mp): rollout script, docs, final verification (C5.3)`.

---

# Release is NOT part of this plan

The plan ends at a verified `mobs` branch that holds:
- all C slices, merged and gated (G4 green on a fresh clone);
- `server/scripts/siege-mp-rollout.sh`, tested against stubs only;
- the docs and the runbook (`server/README.md`, `docs/siege.md`, `docs/protocol.md` appendix);
- the local tag `siege-ab-21bdf8f` (never pushed).

Only Julien merges into `staging`, and only Julien deploys. The rollout of spec §15 needs his go-ahead for each step. No agent does any of these: copy a binary to `~/minicraft-mp`, create or read `mod-token`, restart `minicraft-server`, install or start `mcmod-siege`, deploy the site, run `./deploy.sh`, switch a world on in Parents, back up the family world, tell the friend's family, push, or merge to a remote or to `staging`. A and B ship first, from the tag, by the steps in `docs/siege.md`. Q1 to Q10 of §18 keep their defaults until he answers. Julien runs the script from a clean worktree of the exact merge commit. Rollback order: (a) switch the world off in Parents, (b) stop `mcmod-siege`, then (c) `--rollback` or (d) the old `index.html` with a purge of `/minicraft/`.

---

# Self-review

## Gate 2 findings and where each one went

| Finding | Where |
|---|---|
| Rigour B1 (`TestModLose` rows) | C1.5 (rate row with a new treasure; fake clock) |
| Rigour B2 (`replace` vs `rotate` label) | C0b.1 vectors, C1.3 rows (1108 to 1112 swap, 1108 to 1109 rotate), C2a.3 |
| Rigour B3, Engine NB types (`Welcome.mods` required) | C0a.1 (optional in TS), C3a.2 (welcome with no `mods`) |
| Rigour B4 (bandwidth tests) | C0a.2 (idle scene, main guard), C2a.3/C2a.4 (no `mm` for an unchanged pose) |
| Rigour B5 (restart needs rules) | C2a.5 (fixture pack), C4a (`restart.siege.test.ts`) |
| Rigour B6, Boundary B3/Q6, Consumer B3 (rollout script) | C5.3 (full rewrite and test) |
| Rigour B7 (canary mutation) | C5.2 (every `VITE_` name; impossible `envPrefix` in C2a.6) |
| Rigour B8 (`BedrockID`) | C0a.3 (`catalog_gen.go`) |
| Rigour B9 (M2 HUD check) | C4b.1 (B places no treasure in M2; M2b compares text) |
| Rigour NB (MC0-10 Go test; labels; hello switch-off row; `TestHostSeen` rule; at-least-one chunk; host ops; generator guard; sim weak points; unwritten tests; overlaps; compat conditions; over-rate margin; gate exit code; tickTimes; spec gaps) | C0a.3, C0a.2, C1.1, C1.4, C2a.1, C2a.6, C2b.1/2, file map, C1.7, C1.4, P0, C1.3, C1.3 to C1.5, C2a.4/5, C3a.4 |
| Engine B1 (C0.4 not green) | C0b.2 (merged) |
| Engine B2 (node-host suite) | C0b.3 (caps), C2a.4/C2a.6 (devpack config) |
| Engine B3 (tracked index) | C2a.3 (the feed owns the table) |
| Engine B4 (catalog filter) | C3a.3 |
| Engine B5 (fake `treasure`) | C0b.2 (follows the block) |
| Engine NB (`api-v2.test.ts`, `Chunk.over`, overlap, edit path, guard entry, composer pins, replace-0, roster semantics, Go locks/leave, link timing, `markers()`, `prepare`, tint cost, memory) | C0b.2, C2a.1, C2a.1, C0b.3 + C2a.2, C2a.6, C2b.2, C2b header, C0b.2, C1.1/C1.4, C3a.2, C3a.4, C3a.2, C3a.1, C4a |
| Boundary B1 (gate lines) | P0 (script, self-test, verdict) |
| Boundary B2 (harness) | C4a (harness with `origins`, scrub, owned ports), C4b row |
| Boundary B4 (tag, staging) | P0, "Branch, tag and release rule", C5.3 step 5, "Release is NOT part of this plan" |
| Boundary Q1/Q3/Q4/Q5 (rows, C0 split, briefs) | file map, C0a/C0b, brief preamble |
| Consumer B1 (colour) | C0b.1 palette, C0b.2 host colour, C2b.4, C3a.1, C4b M2, playtest 1 |
| Consumer B2 (parent switch-off) | spec §4.3, C3a.2 (`onPackOff`), C3b.2, C4b M5/M9 |
| Consumer B4 (sound) | C2b.3 sound policy, C4b M2b, runbook checklist |
| Consumer B5 (hard fall) | C2b.4 (`mp.blastRadius` 0), C4b M3/M4, Q9 |
| Consumer NB (strings, lint copies, friend line, awake after sleeping, restarts under 15 s, no host at start, `/health` gate, Parents details, Review Focus 1, first-wave timing, M10-M12, runbook) | C3b table and tests, C0b.1, C3b.2, C3a.2, C3b.2/3, Review Focus, C4b, C5.1 |

**Findings changed or not taken, with the reason**
- *Boundary B2, "move `mp-harness.ts` into the C4b row":* the smoke (C4a) needs the harness first, so C4a creates it with `origins`, the scrub and the owned-port check, and C4b only changes it. Both rows list it.
- *Decision C, "`BedrockID` in `mods_gen.go`":* it is in `catalog_gen.go` beside `TreasureID`, written by the same script, so one `--check` covers it.
- *Boundary B1, "commit `wave-gate-c.sh`":* kept in `/tmp/claude-1000/` as decided; the plan holds its full text and a self-test.
- *Consumer, "an owner label ("Noah's gate") next to the colour":* not taken (C30 keeps the colour; the reason is now in the spec: user text of up to 16 characters crowds the map). It is in the Later list.
- *Consumer, "no rollout of C if the rollback questions stay open":* replaced by decision N (Julien accepted them).
- *Consumer, "a short toast when the host restarts in under 15 s":* not taken; the plan tests the gap (no toast, mobs cleared) because the spec's 15 s rule stays.
- *Consumer, "STE check for the docs":* not taken; no automatic STE checker exists. The final reviewers read the docs for it.
- *Consumer, "frozen mobs for a friend", "friend cannot build inside the box":* kept as accepted limits (spec §16) and as playtest items.
- *Rigour, "TestSchemaCompat second mutation":* taken (MC1-19).

## Re-gate findings (v2.1)

| Finding | Fix |
|---|---|
| Blocker 1: `TestModEditBudget` reads one message | C1.3: the test reads every frame of one cid (`batch` helper); kept ops get an echo and no deny, denied ops get a deny; the order of the two frames is not pinned |
| Blocker 2: the horn is `siege_horn` | C2b.1: `SOUND.horn` and `SOUND.shot` from `mods/siege/sounds.ts` |
| Blocker 3: MC0a-9 cannot go red | C0a.2: at most one busy tick per 10 ticks plus the start, and one client's per-player frames in `bytesPerSecond`. Numbers: the correct idle scene is 10 busy ticks and about 110 B/s; MC0a-9 is 100 busy ticks and about 928 B/s, under the 1,000 byte bound, so the tick count is the assertion that goes red. Spec §13.2 has the same text. |
| Blocker 4: `--rollback` restored the new binary | C5.3 and spec §15 (c): `--rollback` restores the first backup `mcserver.bak-premods`; a test runs the script twice, then `--rollback`, and compares the content (verified against stubs; the newest-backup mutation goes red) |
| Blocker 5: a missing stub reaches the live server | C5.3: `ROLLOUT_STUBS` is required in test mode and `systemctl journalctl curl sqlite3 go npm` must resolve inside it (exit 2 otherwise); the server URL is `127.0.0.1:8080` only with `--live`; the test helper asserts the `systemctl` stub before each run (verified: a missing stub and a decoy folder both exit 2 with no program run) |
| Major: heartbeat word | C2a.6: `heartbeat(...)` starts with `heartbeat ` (`/^heartbeat /`) |
| Major: fall events | C2a.4, C35 in spec: every effect event of the fall tick (`fp`, `fb`, `sd`, the friend toast) is held until the ack; none is sent on a refusal; mob events are not held |
| Major: `makeMpSim` merge | C2b.1: a deep merge per section, with a test that a partial `director` override keeps the fast countdowns |
| Minor: `TestModLose` boundary and y = 0 | C1.5: 5 s + 1 ms (rule stated in spec §4.5); the y = 0 row stands the treasure at y 14 |
| Minor: step 9 SIGPIPE | the script captures the `journalctl` output first (test with 3 million lines) |
| Minor: dry run reads | a dry run reads no token and calls neither `curl` nor `systemctl` (test) |
| Minor: a "no" at the prompt | the prompt is now step 3, before any change; a "no" leaves only the backups (test) |
| Minor: EOF at the prompt | prints `FAIL no answer on stdin` (test) |
| Minor: `--rollback` and the unit | it also disables `mcmod-siege` (test) |
| Minor: token in `argv` | `curl -K -` reads a config on stdin (the stub log is searched for the tokens) |
| Minor: gate script arguments | usage line, absolute log path, unknown `--need` key and `--need=` are errors; the self-test covers each |
| Minor: R6 lint | the pattern excludes `.leap-forward` host names; new files write "a live unit" in prose, never the glob |
| Minor: C3b strings | the Esc line is `MODS_TEXT.stays` in full, compared by reference; the three Parents strings are in spec §4.3 |
| Minor: spec staleness | spec §14 (no `mp-client.ts` for C3a, no `mod-drawing.ts` overlap) and §12 (CPU time) |
| Minor: `flushFrame` | `ModLink.flushEdits()` is `MpSync.flushFrame()`; `MpSync.flush()` sends the extras |
| Minor: `menu.test.ts` | C3b.3 creates it with `fake-dom.test-utils`; it is in the C3b row |
| Minor: palette | Yellow is replaced by Cyan `#00e5ff` and Blue by `#3a5bff`; `palette.test.ts` pins the distance from every siege mob colour |
| Minor: M2 roster order | M2 waits for `roster +noah` before B switches on |
| Minor: `scrubbedEnv` | it also deletes `INVOCATION_ID` |

## Spec coverage

| Spec section | Where it is built or tested |
|---|---|
| §1 Terms | docs C5.1; names in C0a.1 |
| §2 R1 waves per player, only while he plays | C2a.5 (roster, away), C2b.4 (away release), M2 |
| R2 research per player | C0a.1 (`ExtrasData.research`), C3a.4, C2a.5 (state) |
| R3 host down: no wave, building unaffected | C2a.5, C3a.2, M5 |
| R4 switch off: unchanged | C0a.1 (`mods: []`), C1.2, C3a.2/4 (zero cost), M1 |
| R5 mobs never hurt players | unchanged (no new code) |
| R6 `mcmod-siege`, no `minicraft-*` glob | C2a.6, C5.1 lint, C5.3 |
| R7 one rules code base | C0b.3 and C2a.4 suites, C2b, C4a round trip |
| R8 never break saves | C1.1 (tables), C1.7 `TestSchemaCompat`, C0a.1 |
| §2 "In C" and "Not in C" | the file map; no B.2 content, no digger rule, no cloud host |
| §3 C1 rules in host | C2a.4, C1.3 (relay only) |
| C2 roster-aware rules | C0b.2, C2b |
| C3 role from token | C1.1 |
| C4 mod is not a player | C1.1 `TestModInvisible` |
| C5 edit only own pack blocks | C1.3 `TestModEditRules` |
| C6 `mod-lose` | C1.5, C2a.4 |
| C7 storage scopes, `playerStorage` | C0b.2, C1.6 |
| C8 who owns what | C0a.1, C3a.4, C2a.5 |
| C9 two switches | C1.2, C3b.2, C3b.3 |
| C10 version gate on enabled row | C1.2 `TestVersionGate`, M7 |
| C11 additive wire | C0a.1 |
| C12 one `mod` frame per tick, 0.01 rounding | C0a.2, C2a.4 |
| C13 server relays `ev` unread | C1.4 |
| C14 host allocates ids, baseline, `mod-reset` | C2a.3, C2a.5, C1.4, C3a.2 |
| C15 timing against jitter | C3a.2 |
| C16 poll every 3 s, leave 30 s | C2a.5 |
| C17 `127.0.0.1:8080`, built bundle | C2a.6, C5.3 |
| C18 after any close go back to poll | C2a.5 |
| C19 light-free window | C2a.1 |
| C20 `inferKind`, own writes tagged | C0b.1, C2a.3 |
| C21 roster = online humans, switch on | C2a.5 |
| C22 world caps | C2b.4, M8 |
| C23 roster id, 15 s record | C2a.5 |
| C24 audiences and sound gain | C0a.2, C2a.4, C2b.3, C3a.2, M2, M2b |
| C25 exit code 3 | C2a.5, C2a.6 |
| C26 `multiplayer: true` and Go table | C0a.3 |
| C27 SDK holds the host | C2a |
| C28 `--tuning-file` | C2a.6, C4b |
| C29 owner-aware shared parts | C2b.2 |
| C30 gate site, palette colour | C0b.1, C2b.4, C3a.1, M2 |
| C31 Esc counts as away; 180 s release | C3a.4, C2b.4 |
| C32 host seen rule | C1.4, C3b.2 |
| C33 Parents list | C3b.3 |
| C34 reserve | C1.5 |
| C35 effects wait for the ack | C2a.4 |
| C36 operations explicit | C2a.6, C5.3 |
| C37 radius 0 in multiplayer | C2b.4, M3, M4 |
| C38 one edit path | C0b.3, C2a.2, C2a.4 |
| §4.2 Go `mod` role, edit rule, relay table | C1.1, C1.3, C1.4 |
| §4.3 world switch, Parents, player switch, switch-off words | C1.2, C3a.2, C3b.2, C3b.3, M9 |
| §4.4 storage | C1.6, C0b.2, C2a.4/5 |
| §4.5 kingdoms and the treasure | C1.5, C2a.4, C3b.1 |
| §5 wire, back-compat table | C0a.1, C0a.2, C1.2, C3a.2, M7 |
| §6 Mod API v3, palette | C0b.1, C0b.2, C0b.3 |
| §7.1 parts | C2a.1 to C2a.6 |
| §7.2 third implementation | C2a.4 |
| §7.3 tick source | C2a.5 |
| §7.4 window | C2a.1 |
| §7.5 players, grace, baseline | C2a.5 |
| §7.6 runner, restart | C2a.5, C2a.6, C4a |
| §7.7 operations | C2a.6, C5.3 |
| §8 browser | C3a.1 to C3a.4, C3b.1 to C3b.3 |
| §9 rule changes | C2b.1 to C2b.4 |
| §10 persistence | C1.1, C1.6, C1.7 |
| §11 security | C1 tests, C5.2 canary, C2a.2/6 (redaction) |
| §12 budgets | perf table; C0a.2, C1.7, C2a.1, C3a.2, C4a, M2 |
| §13.1, §13.2, §13.3 tests | slice test tables; smoke C4a; e2e C4b |
| §14 slices and order | this plan's waves |
| §15 rollout and rollback | C5.3 script; "Release is NOT part of this plan" |
| §16 accepted limits | docs C5.1 |
| §17 Later | not built (listed as out of scope) |
| §18 Q1 to Q10 | defaults kept; Q7 in C1.2; Q8 to Q10 in the runbook and the checklist |

## Type consistency

- `ModLink` (C0b.3) is the exact shape `ModClient` implements (C2a.2) and `NodePort` calls (C2a.4): `flushEdits`, `mod`, `set`, `lose`. There is no raw `edit`; C1 never sees an `edit` from NodePort.
- `ModEvent`, `splitEvents`, `encodeFrames`, `decodeEvents` (C0a.2) are used by C0b.3 `decodeFrames`, C2a.4 `NodePort`, C3a.2 `MpModLink`.
- `ApiPort` per-player verbs (C0b.2) are implemented by the fake host (C0b.2), `NodePort` (C2a.4) and the browser port (id 0 only).
- `ModPlayer.away`/`color` (C0b.2) are read by C2b.4 and set by `HostCore.setAway` and `colorForRosterIndex` (C0b.1) in the fake host and in `NodePort`'s roster.
- `ZoneInfo` (C0b.2) is produced by the fake host and `NodePort` (from `KingdomStore`), consumed by C2b.3 and C2b.4.
- `CoreEnv.store.refused` (C0b.2) is set by the node host after a `mod-ack` refusal (C2a.4).
- Go: `proto.LegalIDs`, `proto.KnownPackOf`, `proto.ModPacks`, `proto.BedrockID` (C0a.3) are used by C1.1, C1.3, C1.5. `hub.WithClock` and `Registry.setClock` (C1.1) are used by C1.3 to C1.5. `JoinError.Min` (C1.1) is read by `conn.hello` (C1.2).
- `MpModLink.hostLine()`, `hostSleepingShown()`, `onPackOff` and `debugState()` (C3a.2) are read by C3b.2 and by the oracle in C4b; `OFF_TOAST` and the other strings live in `mp-text.ts` (C3a.2, extended in C3b).
- `listedPackRanges` and the three-argument catalog functions (C3a.3) are called in `main.ts` (C3a.3); `mpActivePacks` (C3a.4) uses the same `welcome.mods`.
- Names that appear in more than one task and match: `playerStorage`, `mpActivePacks`, `createNodeHost`, `ChunkWindows`, `DrawnState`, `createLoopback`, `ModSession`, `MultiRig`, `runRosterSuite`, `lintKidString`, `colorForRosterIndex`, `scrubbedEnv`.

## Placeholder scan

No "TBD" or "TODO". Where a task says "the other nine tests", the setups follow in the same task. The Go harness helpers in the C1 list are named with their purpose and used in the tests; their bodies are small and fixed by that purpose. The Node path in the unit template is the placeholder `@NODE@`, filled by the rollout script. The mutation numbers MC0a to MC5 are listed per slice.

## Test rows that cannot go red (check)

Each "red on" row names a mutation that a reviewer applies. Rows checked in this pass: the frozen-mob bandwidth rule (now in `DrawnState`/`NodePort`, not in the scene generator); the idle budget (an idle scene with traffic, asserted non-empty); the `restart` test (fixture pack in C2a, siege in C4a); `TestModsGen` (reads the TS range, so a Go-only change is red); `TestHostSeen` (states the first-poll rule); the C2b nav-key pattern (exact owner keys, not a loose regex); the harness env scrub (a test with a base env that holds the four variables); the rollout script (stub `pkill` log must be empty; a mutated script is run).

## Review Focus check

Each of the five lines has a pinning test in its owning task (see the Review Focus section). Line 5 has no e2e scenario; it is pinned by unit tests in C0b.2, C2a.1 and C2b.4 only.

---

# Spec ambiguities and open points (the plan chose a default; spec v3 records the decisions)

| # | Point | Default in this plan |
|---|---|---|
| A1 | v2 asked for slices from `staging`; A and B are on `mobs`. | Decided (B): C stays on `mobs`; tag `siege-ab-21bdf8f`; only Julien merges to `staging`. |
| A2 | `inferKind`: "else `world`" had no stated case. | `world` when the ids are equal or an id is outside the catalog (now in spec §7.1). |
| A3 | A mod `edit` batch over 2,000 ops: denied or closed? | Close 4003, as for a player (C1.3 test). |
| A4 | An id in a gap (1010-1099, or between packs): denied or 4003? | 4003 (C0a.3 test row). |
| A5 | The 64 KiB cap is per `mod` frame, but §5 says one broadcast frame per tick. | `splitEvents` splits before 60,000 bytes; normal ticks stay one frame. |
| A6 | Files with no owner in §14 (v2). | Assigned in spec v3 §14 and in the file map. |
| A7 | The round-trip test needs C2a and C3a code. | It lives in C4a. |
| A8 | `mod-up` over rate or over 1 KiB: drop or close? | Drop; the connection stays open (C1.3 test). |
| A9 | `applyTreasureGrant` is not in the code. | C3b.1 adds the spec name as the one idempotent entry. |
| A10 | `hello.gen` for a mod. | A mod join skips the gen check. |
| A11 | Does the live `minicraft-server` unit read `~/minicraft-mp/env`? | Taken from `server/README.md`; the rollout step 9 probe (`GET /mod/worlds` must answer 200) proves it on the day. |
| A12 | The `siege` pack gets `multiplayer: true` in C0a, its rules become roster-aware in C2b. | No effect until a server enables the pack; G1 runs the multiplayer sim. |
| A13 | `TestSchemaCompat` pins commit `ff27317`. | `COMPAT_BASE` overrides it; the script fails if the commit is absent. |
| A14 | How does a browser know it is on a "family device" for the sleeping line? | A Parents PIN set in that browser; otherwise the line without "Ask a parent". |
| A15 | Who is the "non-owner" of the host? The client cannot tell a friend from the family. | The PIN rule of A14. |
