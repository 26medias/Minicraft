# Treasure Siege Multiplayer (spec C) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax. Each task fixes its files, its exact interfaces, its red-first tests and its commit. The implementer writes the code (TDD: show the test red, then green).

**Plan version:** v1 (2026-10-10). It argues from spec C v2 (commit d4f9af8). Gate 2 (four lenses) has not run yet. Run it before wave 0 starts.

**Goal:** Two players in one private multiplayer world each play the Treasure Siege. Each player has a Treasure Block, their own waves, research and HUD. A friend's defences shoot at every mob.

**Architecture:** The rules run in one Node process, the host `mcmod-siege`, built from the SDK package. The Go server relays frames, stores the world switch and the mod storage, and checks the few writes a mod may make. The browsers only draw what the host sends. One wire contract (C0) is frozen first. Four slices then build in parallel against it (Go server, Node host, owner-safe rules, browser link). A smoke test is the first meeting of the real Go server and the real TS client.

**Tech stack:** TypeScript (Vite, vitest, Node 22 or newer for the host), Go 1.25 with SQLite (`modernc.org/sqlite`) and `coder/websocket`, Playwright for e2e (headless, muted).

**Spec:** `docs/superpowers/specs/2026-10-10-siege-multiplayer-design.md` (v2). Parents: `2026-10-09-siege-overview-design.md`, `2026-10-09-mod-system-design.md`, `2026-10-10-siege-mod-design.md`. Plan B (style and gate model): `docs/superpowers/plans/2026-10-10-siege-mod.md`. Section numbers (§) are spec C's unless a task says otherwise.

## Global Constraints

Every task includes these. The values are copied from the spec.

**Code and process**
- Tabs for indentation (1 tab = 4 spaces). Match the style and comment density of the file you edit.
- Stage explicit paths only. Never run `git add -A` or `git add .`. Run `git branch --show-current` before each commit and check the branch is the slice branch. Commit trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` (use `/usr/bin/git` if `git` is hook-blocked).
- Go is at `~/.local/go/bin/go`. Go tests run with `-race -count=1`.
- Words in docs, strings, commit messages and briefs follow ASD-STE100. Player-facing strings: at most 12 words per sentence, and the ban list of `mods/siege/strings.test.ts` and `src/ui/mods-panel.test.ts`.
- A test counts only if it is shown red on a broken build (revert the production line, see red, restore). Each slice appends its mutation table to `/tmp/claude-1000/mods-wave-log.md`.
- Before `npx vitest ...` run `npm run build-atlas` (only `npm test` has the `pretest` hook). A load flake in `eviction.test.ts`, `planet-stream.test.ts` or `bots/test/build/idle.test.ts` passes alone: run that file again before you call it a failure.
- Rules code (`mods/siege/**`) imports only `src/mods/{types,tiles}` and type-only `src/data/*`. It has no clock (spec B13).

**Safety (R6, and the project rules)**
- Never touch `noah.leap-forward.ca`, `minicraft-server.leap-forward.ca`, `bots/.env.live`, `~/minicraft-mp` (not even to read `mod-token` or `token`), or any `minicraft-*` systemd unit. Never run `./deploy.sh`. No push, no deploy. Merges happen only between local slice branches and `mobs`.
- No new unit, script or command uses a `minicraft-*` name or glob, and none uses `pkill` or `killall`. The unit is `mcmod-siege`. Only the runbook and the rollout script name the live units, and only by exact name (`minicraft-server`, `minicraft-tunnel`).
- Every browser a test starts is headless and muted (`--mute-audio`). Every page aborts any request not to localhost, and such a request fails the run. Kill servers by port only (`fuser -k <port>/tcp`) and only on a port the script started. Never use ports 5173-5175, 7777 or 8080.
- Tests start their own `mcserver` on a temp database (`MC_MOD_TOKEN=e2e-mod` and the player token `e2e`). Canary values for `check-dist`: `player-canary` and `mod-canary-7f3a`. Never write the live multiplayer URL or token to `.env.local`.
- After any e2e or devpack run, run `npm run build-atlas` to restore the normal atlas.

**Compatibility and saves (R4, R8)**
- A world whose world switch is off is unchanged: same frames, same server answers, same menu, same saves. The only visible additions are `mods` and `hosts` (empty arrays) in `welcome` and `mods` (empty array) in each `GET /worlds` row.
- All wire changes are additive. `proto` stays 1. `CLIENT_VERSION` becomes 4. `MC_MIN_CLIENT` stays 3. `CatalogMax` stays 1009. One new close code: 4010 (`modOff`). Database changes are `CREATE TABLE IF NOT EXISTS` only (`world_mods`, `mod_store`). No `ALTER`, no changed column, no migration step. `api/` and solo saves do not change. A solo save keeps exactly the storage keys `director` and `ammo`.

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

1. **A player with the switch OFF pays nothing.** A child whose player switch is off sees no mob, HUD row, toast, marker or sound, even while a friend's wave runs. He pays no frame cost (`mods: []` and "switch off" build no object). A friend who joins a world that was just switched on starts OFF. Pinned in C3a.2 (`mp-link.test.ts`), C3b.2 (`mp-mods-menu.test.ts`) and e2e M2/M9 in C4b.
2. **The owner never loses the block, and a friend never loses a build by accident.** Three events must still leave the Treasure Block on the owner's bar: a lost `lo` frame, an owner reload between `mod-lose` and the ack, and a host crash during the fall. The browser re-grants the block on its own `kingdom-gone`. A friend can swap nothing inside the owner's box. The old box stays reserved for 2 minutes. Pinned in C1.5, C2a.4 (`fall-ack.test.ts`), C3b.1 and e2e M3/M4.
3. **The host disappears at the worst moment.** Four events must leave no ghost mob, no stuck HUD row and no held wave cap: SIGKILL, a dropped socket, a pack that stops, and the server unloading the world. Building and mining go on. The "sleeping" toast shows only after the 15 s rule. Pinned in C1.4, C2a.5, C3a.2 and e2e M5.
4. **Reload, short disconnect, and names.** A reload mid-wave restores mobs and HUD by baseline. A disconnect under 15 s keeps the wave and rebinds the new server id by `key`. A name written with a decomposed accent (`Noe` + U+0301) gets the same key as the composed one. Two tabs of one name do not both count. Pinned in C2a.5, C3a.2, C1.1 and e2e M6.
5. **The east-west seam and near-neighbour treasures.** On a planet world x wraps. Four cases must behave like the middle of the map: a kingdom box that crosses the seam (`x0 > x1`), a window that crosses it, a gate site near it, and two treasures near each other. Pinned in C0.5 (`zones()` seam case), C2a.1 (`chunk-window.test.ts` wrap), C2b.4 (`gate not in b's kingdom` on the seam).

## Process

### Worktrees and branches

All slices cut from the tip of `mobs` (it holds spec A and B, built and verified). If A and B reach `staging` before wave 0 starts, cut from `staging` instead. The file lists do not change. Check `git log --oneline -1` in the new worktree and record the base SHA in the wave log.

```
git -C /home/julien/Projects/Minicraft/.claude/worktrees/mobs worktree add ../mobs-c0 -b mobs-c0 mobs
cd ../mobs-c0 && npm ci && (cd api && npm ci) && npm run build-atlas
```

Each worktree runs `npm ci`, `cd api && npm ci`, and `npm run build-atlas`. A worktree that runs `bots:test` also runs `npm run bots:install` once. A worktree that runs Go tests needs no setup.

| Worktree | Branch | Cut from | Merged by the coordinator |
|---|---|---|---|
| `mobs-c0` | `mobs-c0` | `mobs` | first, fast-forward into `mobs` after gate G0 |
| `mobs-c1` | `mobs-c1` | `mobs` after C0 | wave 1 |
| `mobs-c2a` | `mobs-c2a` | `mobs` after C0 | wave 1 |
| `mobs-c2b` | `mobs-c2b` | `mobs` after C0 | wave 1 |
| `mobs-c3a` | `mobs-c3a` | `mobs` after C0 | wave 1 |
| `mobs-c4a` | `mobs-c4a` | `mobs` after wave 1 | smoke, end of wave 1 |
| `mobs-c3b` | `mobs-c3b` | `mobs` after C4a (it holds C3a) | after the smoke |
| `mobs-c4b` | `mobs-c4b` | `mobs` after C3b | e2e |
| `mobs-c5` | `mobs-c5` | `mobs` after C4b | last |

### Order

```
G0:  C0.1 → C0.2 → C0.3 → C0.4 → C0.5 → C0.6 → gate G0 → freeze the contract
W1:  { C1.1..C1.7 (Go)  ∥  C2a.1..C2a.6 (host)  ∥  C2b.1..C2b.4 (rules)  ∥  C3a.1..C3a.3 (link) }
     → W1.M merge + gate G1 → C4a smoke (+ round-trip property)
W2:  C3b.1 → C3b.2 → C3b.3 → gate G2 → playtest 1
W3:  C4b.1 → C4b.2 (e2e) → gate G3 → playtest 2
W4:  C5.1 → C5.2 → C5.3 → final gate G4 + two fresh reviewers
```

Tasks inside one slice run in order in one worktree (they edit the same files). The four wave-1 slices run in parallel in four worktrees.

### Task index

| Id | Title | Worktree | Group |
|---|---|---|---|
| C0.1 | Wire types, Go structs, goldens, docs, `CLIENT_VERSION` 4 | `mobs-c0` | G0, serial |
| C0.2 | `mod-wire` event codec and the bandwidth fixture | `mobs-c0` | G0, serial |
| C0.3 | `PackDef.multiplayer`, `mods_gen.go`, `ValidateOps` predicate | `mobs-c0` | G0, serial |
| C0.4 | Mod API v3 types, `inferKind`, per-player `ApiPort` | `mobs-c0` | G0, serial |
| C0.5 | `HostCore` roster and the fake multi host | `mobs-c0` | G0, serial |
| C0.6 | Roster suite, loopback link, `decodeFrames`, gate G0 | `mobs-c0` | G0, serial |
| C1.1 | Mod role, config, hello, invisibility, tables | `mobs-c1` | W1 parallel (Go) |
| C1.2 | World switch route, version gate, CORS | `mobs-c1` | W1 parallel (Go) |
| C1.3 | Mod edit rule, unlisted pack ids, relay scope | `mobs-c1` | W1 parallel (Go) |
| C1.4 | `mod` frames, limits, host seen, `mod-reset` | `mobs-c1` | W1 parallel (Go) |
| C1.5 | `mod-lose` and the reserve | `mobs-c1` | W1 parallel (Go) |
| C1.6 | Mod storage | `mobs-c1` | W1 parallel (Go) |
| C1.7 | Compat script, bandwidth replay, slice review | `mobs-c1` | W1 parallel (Go) |
| C2a.1 | `ensureChunkBare` and the chunk windows | `mobs-c2a` | W1 parallel (host) |
| C2a.2 | `ModClient` | `mobs-c2a` | W1 parallel (host) |
| C2a.3 | `DrawnState` and `node-feed` | `mobs-c2a` | W1 parallel (host) |
| C2a.4 | `NodePort`, `createNodeHost`, loopback suite, fall ack | `mobs-c2a` | W1 parallel (host) |
| C2a.5 | `HostLoop` and `HostRunner` | `mobs-c2a` | W1 parallel (host) |
| C2a.6 | Runner script, ops, build, guard, unit template | `mobs-c2a` | W1 parallel (host) |
| C2b.1 | Ten named multiplayer sim tests, red first | `mobs-c2b` | W1 parallel (rules) |
| C2b.2 | Per-owner composer, keys, mob views | `mobs-c2b` | W1 parallel (rules) |
| C2b.3 | Defence owners, near refill, drops | `mobs-c2b` | W1 parallel (rules) |
| C2b.4 | Gate sites, colours, away release, caps | `mobs-c2b` | W1 parallel (rules) |
| C3a.1 | Tint variants in the mob renderer | `mobs-c3a` | W1 parallel (link) |
| C3a.2 | `MpModLink` | `mobs-c3a` | W1 parallel (link) |
| C3a.3 | Browser wiring: packs on, extras, away, oracle | `mobs-c3a` | W1 parallel (link) |
| W1.M | Merge wave 1, gate G1 | `mobs` | coordinator |
| C4a | `smoke:modhost`, round-trip property, host simulation | `mobs-c4a` | end of W1, serial |
| C3b.1 | Treasure re-grant and lost toast | `mobs-c3b` | W2, serial |
| C3b.2 | Esc panel and host status | `mobs-c3b` | W2, serial |
| C3b.3 | Parents panel | `mobs-c3b` | W2, serial |
| C4b.1 | e2e harness, M1 to M4 | `mobs-c4b` | W3, serial |
| C4b.2 | e2e M5 to M9, gate G3 | `mobs-c4b` | W3, serial |
| C5.1 | Docs, R6 lint, siege.md fix | `mobs-c5` | W4, serial |
| C5.2 | Canary check in `check-dist` | `mobs-c5` | W4, serial |
| C5.3 | Rollout script, final verification | `mobs-c5` | W4, serial |

### Contract freeze

After gate G0 the files of C0 are frozen: `src/net/{protocol,wire-fields,mod-wire}.ts`, `server/internal/proto/**`, `src/mods/{types,api,host-core,host-fake,port-recorder,api-suite,loopback}.ts`. A wave-1 slice that needs a change there stops and writes the request in `/tmp/claude-1000/mods-wave-log.md`. The coordinator fixes it on `mobs-c0`, merges it, and tells the other three slices to merge `mobs`. A contract fix is a repair pass: re-run gate G0 on it.

### Wave gate

Reuse `/tmp/claude-1000/wave-gate.sh <worktree> <logfile>` (the coordinator runs it, never a slice agent; the call looks like `/tmp/claude-1000/wave-gate-c.sh /home/julien/Projects/Minicraft/.claude/worktrees/mobs /tmp/claude-1000/g1.log`). `e2e:mp` listens on port 18080 (its own server): run one gate at a time. The script runs items 1-6 of plan B's gate and `e2e:mods`. Copy it to `/tmp/claude-1000/wave-gate-c.sh` and add these lines. Do not edit the original.

```bash
# --- additions for plan C ---
run "5b go vet+race" bash -c 'cd server && ~/.local/go/bin/go vet ./... && ~/.local/go/bin/go test -race -count=1 ./...'   # replaces item 5 (it had no -race)
run "5c catalog+mods gen" npx tsx scripts/gen-server-catalog.ts --check
run "6c modhost" bash -c '[ -f packages/minicraft-bot/vite.modhost.config.ts ] && npm run build:modhost && test -s dist-modhost/modhost.mjs || echo "no modhost yet (before C2a)"'
run "6d check-dist" npx tsx scripts/check-dist.ts   # from C5.2 on, add --canary to this line
run "7b e2e:siege" env MODS_E2E_SCRATCH=/tmp/claude-1000/gate-e2e-siege npm run e2e:siege
run "7c e2e:mp" env MP_E2E_SCRATCH=/tmp/claude-1000/gate-e2e-mp npm run e2e:mp
run "7d smoke:modhost" bash -c 'grep -q smoke:modhost package.json && env MODS_E2E_SCRATCH=/tmp/claude-1000/gate-smoke npm run smoke:modhost || echo "no smoke yet (before C4a)"'
run "7e e2e:siege-mp" bash -c 'grep -q e2e:siege-mp package.json && env MODS_E2E_SCRATCH=/tmp/claude-1000/gate-e2e-mp2 npm run e2e:siege-mp || echo "no mp e2e yet (before C4b)"'
run "8 atlas" npm run build-atlas
```

Remove item 5 from the copy: item 5b replaces it. A `[ -f ... ] || echo` line turns into a hard check once its task has merged: edit the line to drop the `|| echo` branch at that gate.

Gate by wave:

| Gate | After | Items |
|---|---|---|
| G0 | C0.6 | 1, 2, 3a, 3b, 4a, 4b, 5b, 5c, 6a, 6b, 6d, 7 (`e2e:mods`), 7b, 7c, 8 |
| G1 | W1.M (all four slices merged) | all items, with 6c as a hard check (`TestSchemaCompat` runs inside 5b), then C4a adds 7d |
| G2 | C3b | all items except 7e |
| G3 | C4b | all items, 7e hard |
| G4 | C5 | all items on a fresh clone of the final `mobs` tip, e2e ×3 |

Baselines at `mobs` f3655ce (re-measure at the start of wave 0 and write them in the wave log): root 266 files / 3708 passed + 1 skipped; nopack 70; shipped 21; api 147 + 1 skipped; `test:bot` 240; `bots:test` 1986 (older figure). A red gate blocks the next step. No test is deleted or weakened except the named pins (`CLIENT_VERSION` 3 to 4).

### Perf and bandwidth checks (by wave)

| When | Check | Limit |
|---|---|---|
| G0 | `mod-bandwidth.test.ts` (TS) and the committed fixture | at most 10 KB/s per client active, 1 KB/s idle; `mm` at most 40 bytes |
| G0 | `scripts/funnel-bench.ts` A/B against `mobs` tip, alternating | no more than 5 % worse. The roster change touches the solo tick path. |
| W1 C1 | `TestModBandwidth`, `TestModOverRate`, a slow-human test | same limits; the world goroutine never blocks on a slow human (that human gets 4002) |
| W1 C2a | `host-loop.test.ts` tick timing, `chunk-window.test.ts` loader | loader starts no chunk after 6 ms; worst slot about 6 + 13 ms |
| C4a | `node-host.sim.test.ts` (real rules, two owners, loopback), smoke heartbeat | host tick p95 at most 8 ms with two waves; RSS printed |
| W1 C3a | `mp-link.perf.test.ts` (CPU time, not wall time), `tint.test.ts`, headless `perf:bench` | at most 0.5 ms per frame of 20 moves; program count unchanged; bench p95 within +10 % of `/tmp/claude-1000/mods-baselines/perf-bench-baseline.json` |
| G3 | e2e M2 heartbeat | RSS at most 250 MB; M2 reads the host line |

`perf:bench` runs only headless: `env -u DISPLAY xvfb-run -a -s "-screen 0 1920x1080x24" npm run perf:bench -- --port <free> --gl auto --baseline /tmp/claude-1000/mods-baselines/perf-bench-baseline.json`. Software-GL numbers compare only against that baseline.

### Subagent brief rules (put these lines in every brief)

1. You work only in your worktree. You commit only on your slice branch, with explicit paths. You do not push, merge or deploy.
2. Write probe and scratch files under `/tmp/claude-1000/<slice>-probe/`, never in the tree. A review agent must not leave a file in the tree (the coordinator stages explicit paths anyway).
3. Browsers are headless and muted (`--mute-audio`). Never open a window on Julien's display (`DISPLAY` stays unset; use `xvfb-run` for the perf bench).
4. Kill a server by port only (`fuser -k <port>/tcp`) and only if your script started it. Never `pkill`, never `killall`, never a `minicraft-*` glob.
5. Never touch the live server, its token, its units, `~/minicraft-mp`, `bots/.env.live` or `noah.leap-forward.ca`. Never run `systemctl`. Never read `~/minicraft-mp/mod-token`.
6. Run things. A reviewer who only reads has bought nothing. A reviewer applies each mutation of the slice, runs the named test, sees red, and restores. The result goes in the wave log. A test that cannot go red is not accepted.
7. A repair pass is a first draft: it gets its own review and its own gate.
8. Write briefs and reports in ASD-STE100 English.

## File map

Create (C) or modify (M). `*` = new directory.

| Slice | Files |
|---|---|
| **C0** (`mobs-c0`) | M `src/net/protocol.ts`, `src/net/wire-fields.ts`, `src/net/protocol.test.ts`, `src/net/mp-client.ts` (the `FATAL` set only); C `src/net/mod-wire.ts`, `src/net/mod-wire.test.ts`, `src/net/mod-bandwidth.test.ts`, `src/net/testdata/mod-bandwidth.ndjson`, `scripts/gen-mod-bandwidth.ts`; M `src/mods/{types,api,host-core,host-fake,port-recorder,api-suite,check}.ts` (+ their tests); C `src/mods/infer-kind.ts`, `src/mods/infer-kind.test.ts`, `src/mods/infer-kind.vectors.json`, `src/mods/loopback.ts`, `src/mods/loopback.test.ts`, `src/mods/decode-frames.ts`, `src/mods/decode-frames.test.ts`, `src/mods/roster.fake.test.ts`; M `mods/siege/pack.ts` (flag); M `scripts/gen-server-catalog.ts`; M `server/internal/proto/{proto.go,validate.go,messages_test.go,fields_test.go,validate_test.go}`; C `server/internal/proto/mods_gen.go`, `server/internal/proto/mods.go`, `server/internal/proto/testdata/msg-mod*.json`; M `server/internal/proto/testdata/{fields.json,msg-welcome.json,msg-hello.json,msg-join.json,msg-worlds-row.json}`; M `docs/protocol.md`; M `packages/minicraft-bot/test/parity.test.ts` |
| **C1** (`mobs-c1`) | M `server/internal/config/*`, `server/internal/store/store.go` (+ tests), `server/internal/hub/world.go`, `server/internal/net/{conn,http,registry}.go`, `server/cmd/mcserver/*`; C `server/internal/hub/{mods,modstore,reserve}.go` and `server/internal/net/{mods,hostseen}.go` (+ `_test.go` files); C `server/scripts/compat-check.sh`. It never edits `server/internal/proto/**`. |
| **C2a** (`mobs-c2a`) | C `packages/minicraft-bot/src/{mod-client,node-port,chunk-window,drawn-state,node-feed,node-host,host-loop,host-runner,host-ops,modhost}.ts`; C `packages/minicraft-bot/test/{mod-client,node-port,chunk-window,drawn-state,node-feed,host-loop,host-runner,host-ops,restart,fall-ack,node-host.suite}.test.ts` and `test/node-port.helpers.ts`; C `src/engine/world/world.bare.test.ts`; M `packages/minicraft-bot/src/bot-world.ts` (one accessor); M `packages/minicraft-bot/src/guard-plugin.ts`, `packages/minicraft-bot/test/guard.test.ts`; C `packages/minicraft-bot/vite.modhost.config.ts`, `scripts/modhost.ts`; M root `package.json` (`build:modhost`), `.gitignore`, `eslint.config.*`; C `server/systemd/mcmod-siege.service`; M `src/engine/world/world.ts` (`ensureChunkBare`) and its test. It does not edit `packages/minicraft-bot/src/index.ts`. |
| **C2b** (`mobs-c2b`) | M `mods/siege/rules/*.ts` and tests, `mods/siege/tuning.ts`, `mods/siege/tuning.test.ts`, `mods/siege/strings.test.ts`; C `mods/siege/siege.mp.sim.test.ts`. |
| **C3a** (`mobs-c3a`) | C `src/mods/mp-link.ts`, `src/mods/mp-link.test.ts`, `src/mods/mp-link.perf.test.ts`, `src/mods/mp-text.ts`, `src/engine/render/tint.test.ts`; M `src/mods/registry.ts` (+ test), `src/net/{mp-client,mp-sync}.ts` (+ tests), `src/main.ts`, `src/ui/inventory.ts`, `src/engine/render/mob-renderer.ts` (+ test). |
| **C4a** (`mobs-c4a`) | C `scripts/modhost-smoke.ts`, `scripts/lib/mp-harness.ts`, `packages/minicraft-bot/test/{roundtrip,node-host.sim}.test.ts`; M root `package.json` (`smoke:modhost`). |
| **C3b** (`mobs-c3b`) | M `src/ui/{pause-menu,menu,mods-panel}.ts` (+ tests), `src/net/mp-api.ts` (+ test), `src/game/treasure-grant.ts` (+ test), `src/main.ts` (after C3a); C `src/ui/mp-mods-menu.test.ts`, `src/game/mp-treasure.test.ts`. |
| **C4b** (`mobs-c4b`) | C `scripts/siege-mp-e2e.ts`; M root `package.json` (`e2e:siege-mp`). |
| **C5** (`mobs-c5`) | M `docs/{mods,siege,multiplayer,kingdoms,bots}.md`, `docs/protocol.md` (rollout appendix only), `server/README.md`, `scripts/check-dist.ts` (+ test), `CLAUDE.md`; C `server/scripts/siege-mp-rollout.sh`, `src/mods/rollout-script.test.ts`, `src/mods/unit-names.test.ts`. |

### No-overlap proof for wave 1

| Directory | C1 | C2a | C2b | C3a |
|---|---|---|---|---|
| `server/internal/{config,store,hub,net}`, `server/cmd`, `server/scripts` | **owns** | no | no | no |
| `server/systemd` | no | **owns** | no | no |
| `packages/minicraft-bot/**`, `scripts/modhost.ts`, `dist-modhost` | no | **owns** | no | no |
| `src/engine/world/world.ts` | no | **owns** | no | no |
| `mods/siege/**` | no | no | **owns** | no |
| `src/mods/mp-link*`, `registry.ts`, `src/net/{mp-client,mp-sync}.ts`, `src/main.ts`, `src/ui/inventory.ts`, `mob-renderer.ts` | no | no | no | **owns** |
| `package.json`, `.gitignore`, `eslint.config.*` | no | **owns** | no | no |
| `src/net/{protocol,mod-wire,wire-fields}.ts`, `server/internal/proto/**`, `src/mods/{types,api,host-core,host-fake,...}.ts` | read-only | read-only | read-only | read-only |

The coordinator checks this with `git diff --name-only mobs...<branch>` for each branch before the merge. A path outside the slice's rows blocks the merge. Two files are shared by time, not by wave: `src/main.ts` (C3a in wave 1, C3b in wave 2) and `package.json` (C2a in wave 1, C4a and C4b later).

---

# Wave 0: C0, the contract (serial, worktree `mobs-c0`)

**Worktree:** `../mobs-c0`, branch `mobs-c0`. **Files:** the C0 row of the file map. **Group:** serial, critical path. C0 ends with gate G0 and the contract freeze.

**Why this order.** Wire first (C0.1, C0.2), then the Go side that depends on it (C0.3), then the Mod API v3 (C0.4), then the roster (C0.5, C0.6). Each task is green on its own before the next starts.

**Tests of C0 and the build each one is red on**

| Test | Proves | Red on |
|---|---|---|
| `protocol.test.ts` (golden + `CLIENT_VERSION` 4 + `modOff`) | TS types match the Go goldens field for field | a Go struct with a renamed json tag; `CLIENT_VERSION` 3 |
| `protocol-docs.test.ts` | `docs/protocol.md` tables match Go and TS | a frame or field only in one place |
| Go `TestGoldenMessages`, `TestMessageFieldNames`, `TestWireFields` | field names, `mods`/`hosts` never null | a field with no json tag |
| `mod-wire.test.ts` | every event round-trips; strict decode; byte pins | a decoder that accepts NaN; 6 decimals; no 512 cap |
| `mod-bandwidth.test.ts` | 20 mobs with 6 frozen, 10 shots a second: at most 10 KB/s; frozen mobs send no `mm` | an encoder that sends frozen mobs |
| `validate_test.go` `TestValidateOpsLegal` | a pack id is legal only when the world lists the pack | a predicate that is `id <= 65535` |
| `TestModsGen`, `gen-server-catalog --check` | `mods_gen.go` equals the pack ranges | a changed range with no regeneration |
| `check.test.ts` (multiplayer rows) | a multiplayer pack has at most 16 research rows, ids at most 32 characters | no check |
| `infer-kind.test.ts` | the shared vectors | the old guess that read a swap as `replace` |
| `roster.fake.test.ts` and `runRosterSuite('fake host')` | HUD, toasts, gives, storage, treasure per player | a host that sends A's HUD to B |
| solo suites (`host-fake.test.ts`, `host-browser.test.ts`, spec B sim) | solo keeps its meaning | a `playerId` ignored in `give` |
| `loopback.test.ts`, `decode-frames.test.ts` | the in-memory link and the frame decoder | a link that reorders frames |

**Mutations for the C0 reviewers** (apply, run the named test, see red, restore):

| # | Mutation | Test that must go red |
|---|---|---|
| MC0-1 | In `proto.go`, rename `json:"mods"` of `Welcome.Mods` to `json:"mod"` | Go `TestMessageFieldNames`, TS `protocol.test.ts` |
| MC0-2 | `CLIENT_VERSION = 3` | `protocol.test.ts` |
| MC0-3 | `round2` uses `* 1e6` | `mod-wire.test.ts` byte pin |
| MC0-4 | `decodeEvents` drops the `Number.isFinite` check | `mod-wire.test.ts` strict decode |
| MC0-5 | `LegalIDs` returns `id <= 65535` | `TestValidateOpsLegal` |
| MC0-6 | `createModApi` `hud.line` ignores `playerId` | `roster.fake.test.ts` HUD case |
| MC0-7 | `playerStorage(id)` returns `storage` for every id | roster storage case |
| MC0-8 | `HostCore.playerLeft` skips `onLeave` | roster `onLeave` case |
| MC0-9 | `inferKind` returns `replace` for a same-row swap | `infer-kind.test.ts` |
| MC0-10 | `gen-server-catalog.ts` writes a range 1100-1298 | `--check` and `TestModsGen` |

---

### Task C0.1: Wire types, Go structs, goldens, docs, version

**Files:**
- Modify: `src/net/protocol.ts`, `src/net/wire-fields.ts`, `src/net/protocol.test.ts`, `src/net/mp-client.ts` (the `FATAL` set only), `docs/protocol.md`, `packages/minicraft-bot/test/parity.test.ts` (`[3, 100, 5, 1.6]` becomes `[4, 100, 5, 1.6]`)
- Modify: `server/internal/proto/{proto.go,messages_test.go,fields_test.go}`, `server/internal/proto/testdata/{fields.json,msg-welcome.json,msg-hello.json,msg-join.json,msg-worlds-row.json}`
- Create: `server/internal/proto/mods.go`, `server/internal/proto/testdata/msg-{mod-up,mod-set,mod-lose,mod,mods,mod-host,mod-reset,mod-store,mod-ack}.json`

**Interfaces:**
- Consumes: the existing `Hello`, `Welcome`, `PlayerInfo`, `Join`, `WorldListing`, `ErrorMsg`, `CLOSE`, `ExtrasData`, `fields<T>()`.
- Produces (TS, `src/net/protocol.ts`):

```ts
export const CLIENT_VERSION = 4;
CLOSE.modOff = 4010;                                   // in the CLOSE object and in the FATAL set of mp-client.ts
Hello.mod?: string;                                    // only the host sends it
Welcome.mods: string[]; Welcome.hosts: string[];       // always arrays
PlayerInfo.key?: string;  Join.key?: string;           // the player's NameKey
WorldListing.mods: string[];                           // enabled names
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
const (MaxModFrameBytes = 64 << 10; MaxModUpBytes = 1 << 10; MaxModEvents = 512; MaxModScopeBytes = 96 << 10; MaxModScopes = 64; MaxModLoseCells = 4096; MaxModsPerWorld = 8; ModEditOpsPerSec = 4096; ModFrameBytesPerSec = 256 << 10; ModFrameBurstBytes = 512 << 10; ModUpPerSec = 4; ModUpBurst = 8; MinClientWithMods = 4)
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
	it('welcome carries mods and hosts as arrays, players and join carry key, worlds-row carries mods, hello may carry mod', () => {
		const w = golden<Welcome>('msg-welcome.json');
		expect(w.mods).toEqual(['siege']);
		expect(w.hosts).toEqual(['siege']);
		expect(w.players[0].key).toBe('emma');
		expect(golden<{ key?: string }>('msg-join.json').key).toBe('léa');
		expect(golden<WorldListing>('msg-worlds-row.json').mods).toEqual(['siege']);
		expect(golden<Hello>('msg-hello.json').mod).toBe('siege');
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
- [ ] **Step 3: Write the Go structs and constants (`proto.go`, `mods.go`).** `Welcome.Mods` and `Welcome.Hosts` have no `omitempty`. Run `go test ./internal/proto -run 'TestGoldenMessages|TestWireFields' -update -count=1` to write the goldens. Read each new `testdata/msg-*.json` once. `msg-welcome.json` shows `"mods": ["siege"]` and `"hosts": ["siege"]`.
- [ ] **Step 4: Write the TS types, `wire-fields.ts` rows, `CLIENT_VERSION` 4, `CLOSE.modOff`, the `FATAL` entry.** `wire-fields.ts` keys follow the golden names: `'mod-up'`, `'mod-set'`, `'mod-lose'`, `'mod'`, `'mods'`, `'mod-host'`, `'mod-reset'`, `'mod-store'`, `'mod-ack'`, and the new fields in `hello`, `welcome`, `welcome.players`, `join`, `worlds-row`.
- [ ] **Step 5: Write `docs/protocol.md`.** Add: the nine frame rows in the message tables (fields column uses the existing grammar, `?` for optional), close code 4010 in the close table, `hello.mod`, `welcome.mods/hosts`, `players[].key`, `join.key`, the HTTP rows `GET /mod/worlds?mod=` and `PUT /worlds/{uuid}/mods`, and a "Mod roles" paragraph (the `MC_MOD_TOKEN` role, 4007/1008/4010). Run `npx vitest run src/net/protocol-docs.test.ts`.
- [ ] **Step 6: Run green.** `go test -race -count=1 ./internal/proto/...`; `npx vitest run src/net packages/minicraft-bot/test/parity.test.ts` (after `npm run build:bot`); `npx tsc -p tsconfig.json --noEmit`.
- [ ] **Step 7: Commit.** `git add` the listed paths. Message: `feat(siege-mp): wire contract, Go structs, goldens, docs, CLIENT_VERSION 4 (C0.1)`.

---

### Task C0.2: `mod-wire.ts`, the event codec, the bandwidth fixture

**Files:**
- Create: `src/net/mod-wire.ts`, `src/net/mod-wire.test.ts`, `src/net/mod-bandwidth.test.ts`, `scripts/gen-mod-bandwidth.ts`, `src/net/testdata/mod-bandwidth.ndjson`
- Modify: `src/net/protocol.test.ts` (add: `MOD_LIMITS` equal the Go constants), `docs/protocol.md` (events table), `src/net/protocol-docs.test.ts` (events table check)

**Interfaces:**
- Consumes: `ModMsg` from C0.1.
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
export const BROADCAST_CODES: ReadonlySet<string>;   // ms mm mh mr mc fs fp fb fc fk sd mk
export const PER_PLAYER_CODES: ReadonlySet<string>;  // hl hb hc to gv lo (and a targeted sd)
export const round2: (v: number) => number;           // Math.round(v * 100) / 100
export function encodeEvent(e: ModEvent): unknown[];  // first item is the code; numbers rounded to 0.01
export function decodeEvents(raw: unknown): ModEvent[];   // strict: never throws; skips an unknown code or a bad shape; at most 512; strings cut to maxString; cells at most maxCells
export function splitEvents(evs: readonly ModEvent[]): unknown[][];   // encodes and groups so that each group fits one frame under 60,000 bytes; [] for no events. NodePort sends one `link.mod(n, group, to)` per group.
export function encodeFrames(mod: string, n: number, evs: readonly ModEvent[], to?: number): string[];   // JSON `mod` frames built from splitEvents (used by tests and the fixture); [] for no events
```

- [ ] **Step 1: Write the failing test `src/net/mod-wire.test.ts`.**

```ts
import { describe, it, expect } from 'vitest';
import { decodeEvents, encodeEvent, encodeFrames, MOD_EVENT_CODES, type ModEvent } from './mod-wire';

const SAMPLES: ModEvent[] = [
	{ c: 'ms', id: 3, model: 'zombie', x: 12.5, y: 64, z: 30.25, yaw: 1.57, tint: '#ff8800' },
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
- [ ] **Step 3: Write `mod-wire.ts`.** The decoder validates each tuple by code: arity, `typeof x === 'number' && Number.isFinite(x)`, string length cut to `maxString` (`to` text to 120, `fk` prefix and keys to 64), `hl`/`hb` row names by the HUD row pattern `^[A-Za-z0-9_-]{1,24}$`, colours by `^#[0-9a-fA-F]{6}$` (else `null` or the code is skipped), `how` is 0 or 1, cells at most 4,096 and each an integer triple. `encodeFrames` builds one frame per audience and splits before 60,000 bytes; spec §5 says one frame per tick, and a split only happens for a very large crack group.
- [ ] **Step 4: Write the fixture generator and the bandwidth test.** `scripts/gen-mod-bandwidth.ts` (seeded with a fixed integer, no `Math.random`) writes `src/net/testdata/mod-bandwidth.ndjson`: 100 lines (10 s), one JSON `mod` frame per line. The scene: 20 mobs on a straight walk, 6 of them frozen after tick 20, 10 shots a second (`fs`), a `mh`/`mr`/`sd` every 5 ticks, a `hl`/`hb` pair to one player every 10 ticks.

```ts
// src/net/mod-bandwidth.test.ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildScene } from '../../scripts/gen-mod-bandwidth';
import { encodeFrames } from './mod-wire';

const FILE = 'src/net/testdata/mod-bandwidth.ndjson';

describe('mod bandwidth (spec §12)', () => {
	const scene = buildScene();
	const frames = scene.ticks.flatMap((t) => encodeFrames('siege', t.n, t.broadcast));
	it('the committed fixture equals the recomputed one, byte for byte', () => {
		expect(readFileSync(FILE, 'utf8')).toBe(scene.ndjson());
	});
	it('20 mobs with 6 frozen and 10 shots a second stay at 10 KB/s or less per client', () => {
		const bytes = frames.reduce((s, f) => s + f.length, 0);
		expect(bytes / (scene.ticks.length / 10)).toBeLessThanOrEqual(10_000);
	});
	it('an idle siege stays at 1 KB/s or less', () => {
		const idle = encodeFrames('siege', 1, []).reduce((s, f) => s + f.length, 0) * 10;
		expect(idle).toBeLessThanOrEqual(1_000);
	});
	it('a frozen mob produces no mm event after it froze', () => {
		const late = scene.ticks.slice(25).flatMap((t) => t.broadcast).filter((e) => e.c === 'mm');
		for (const e of late) expect(scene.frozenIds.has((e as { id: number }).id)).toBe(false);
	});
});
```

- [ ] **Step 5: Run green.** `npx vitest run src/net src/net/protocol-docs.test.ts`; `npx tsx scripts/gen-mod-bandwidth.ts` writes the file (run it once, commit the output); the test then compares it.
- [ ] **Step 6: Commit.** `feat(siege-mp): mod-wire event codec, strict decoder, bandwidth fixture (C0.2)`.

---

### Task C0.3: `PackDef.multiplayer`, the generated Go table, the `ValidateOps` predicate

**Files:**
- Modify: `src/mods/types.ts` (`PackDef.multiplayer?: boolean`, `definePack` default `false`), `src/mods/check.ts` (+ `check.test.ts`), `mods/siege/pack.ts` (`multiplayer: true`), `scripts/gen-server-catalog.ts`, `server/internal/proto/validate.go`, `server/internal/proto/validate_test.go`, `server/internal/hub/world.go` (the one `ValidateOps` call site, to keep it compiling: it passes `proto.LegalIDs(nil)`)
- Create: `server/internal/proto/mods_gen.go`, `server/internal/proto/mods_gen_test.go`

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
// mods.go (hand-written, C0.1 file; add here)
func KnownPackOf(id int32) (ModPack, bool)          // the pack whose [Lo,Hi] holds id
func LegalIDs(enabled []string) func(id int32) bool // id <= CatalogMax, or in the range of an enabled known pack
func ValidateOps(ops []Op, height int, legal func(id int32) bool) error   // validate.go: third parameter was catalogMax int
```
- `scripts/gen-server-catalog.ts` gains `--mods-file <path>` (default `server/internal/proto/mods_gen.go`); `--check` compares both files.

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

// mods_gen_test.go: the table equals the TS packs (read through a JSON file the TS side writes is overkill:
// the TS test `gen-server-catalog --check` owns equality; this one pins the shape).
func TestModsGenShape(t *testing.T) {
	for _, p := range ModPacks {
		if p.Name == "" || p.Lo <= CatalogMax || p.Hi < p.Lo {
			t.Errorf("bad pack row %+v", p)
		}
	}
	if p, ok := KnownPackOf(1150); !ok || p.Name != "siege" {
		t.Errorf("KnownPackOf(1150) = %+v, %v", p, ok)
	}
	if _, ok := KnownPackOf(1010); ok {
		t.Error("1010 belongs to no pack")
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
  Add a `gen-server-catalog` test (`scripts/` has none today; add `src/mods/gen-server-catalog.test.ts`) that runs `--check --mods-file <temp copy with Hi 1298>` through `spawnSync('npx', ['tsx', ...])` and expects exit 1.
- [ ] **Step 2: Run red.** `go test ./internal/proto -run 'TestValidateOpsLegal|TestModsGenShape' -count=1` (compile fail); `npx vitest run src/mods/check.test.ts` (FAIL).
- [ ] **Step 3: Implement.** `LegalIDs` closes over a map of enabled names; `ValidateOps` calls `legal(id)` instead of `id > catalogMax`. Keep the other checks in `ValidateOps` unchanged. The `hub/world.go` call becomes `proto.ValidateOps(c.Ops, w.row.Height, proto.LegalIDs(nil))` (C1.3 replaces `nil` with the world's list). Set `multiplayer: true` in `mods/siege/pack.ts` (inside `buildPack`, as a plain property, to keep the bundler rule).
- [ ] **Step 4: Generate.** `npx tsx scripts/gen-server-catalog.ts` writes `mods_gen.go`. `npx tsx scripts/gen-server-catalog.ts --check` exits 0.
- [ ] **Step 5: Run green.** `go test -race -count=1 ./...` in `server`; `npx vitest run src/mods` and the `mods/siege` tests (`pack.test.ts`).
- [ ] **Step 6: Commit.** `feat(siege-mp): PackDef.multiplayer, mods_gen.go, ValidateOps predicate (C0.3)`.

> Note for the reviewer: the siege flag says "roster-aware". The rules become so in C2b. Until C2b merges, nothing enables the pack in a server, so the flag is safe. Gate G1 runs `siege.mp.sim.test.ts`.

---

### Task C0.4: Mod API v3 types, `infer-kind`, per-player `ApiPort` and `createModApi`

**Files:**
- Modify: `src/mods/types.ts`, `src/mods/api.ts`, `src/mods/api.test.ts`, `src/mods/host-browser.ts` (the browser port answers only id 0), `src/mods/port-recorder.ts` (`to`, `tint`), `src/mods/mod-drawing.ts` (pass the new optional args through; they stay unused in solo)
- Create: `src/mods/infer-kind.ts`, `src/mods/infer-kind.test.ts`, `src/mods/infer-kind.vectors.json`

**Interfaces:**
- Consumes: `variantInfo`, `EditKind`, `GeoBox` (`src/net/geotag-box`).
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
// infer-kind.ts
export function inferKind(oldId: number, newId: number): EditKind;
// same base row and same `empty` flag -> 'rotate'; newId is air -> 'mine'; oldId is air -> 'place'; both non-air and different -> 'replace';
// oldId === newId or an id outside BLOCKS -> 'world'.
```

- [ ] **Step 1: Write the failing tests.** `infer-kind.test.ts` reads `infer-kind.vectors.json` (rows `[oldName, newName, kind]` by block name so ids can move):

```ts
import { describe, it, expect } from 'vitest';
import vectors from './infer-kind.vectors.json';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { variantId } from './variants';
import { inferKind } from './infer-kind';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const turret = (facing: 0 | 1 | 2 | 3, empty = false) => variantId(id('berry_turret'), facing, empty);

describe('inferKind', () => {
	it.each(vectors.rows as [string, string, string][])('%s -> %s is %s', (a, b, kind) => {
		expect(inferKind(id(a), id(b))).toBe(kind);
	});
	it('a facing change on the same row is rotate', () => expect(inferKind(turret(0), turret(1))).toBe('rotate'));
	it('the host swap full to empty is a replace, not a rotate (the ammo slot must survive the guess)', () => {
		expect(inferKind(turret(0, false), turret(0, true))).toBe('replace');
	});
	it('the same id and an unknown id are world', () => {
		expect(inferKind(id('stone'), id('stone'))).toBe('world');
		expect(inferKind(-1, id('stone'))).toBe('world');
	});
});
```
  `vectors.json` rows: `["air","stone","place"]`, `["stone","air","mine"]`, `["stone","dirt","replace"]`, `["air","berry_turret","place"]`, `["berry_turret","air","mine"]`.
  Extend `api.test.ts`: a case "solo port: `count(1, item)` is 0, `give(1, …)` is false, `players()` is `[me()]`, `playerStorage(0)` is `storage`" (red on today's `createModApi`, which has no `playerStorage`).
- [ ] **Step 2: Run red.** `npx vitest run src/mods/infer-kind.test.ts src/mods/api.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `createModApi` takes the per-player verbs from the port. `players()` is `port.players()`. `hud.*` and `toast` pass the `playerId` to `ctx.hud`. `loseTreasure`, `treasure`, `give`, `count`, `aim`, `researchLevel`, `hasResearch` pass the id to the port; the browser port (host-browser) answers only id 0 and "nobody" for any other id, so every solo test keeps its meaning. `sound.play` and `mobs.spawn` pass `to` and `tint` (a tint outside `^#[0-9a-fA-F]{6}$` is dropped).
- [ ] **Step 4: Run green.** The whole `src/mods` folder, then `npx vitest run mods/siege` (spec B sim and the solo regression golden: keys `director` and `ammo` only).
- [ ] **Step 5: Commit.** `feat(siege-mp): Mod API v3 types, per-player ApiPort, inferKind (C0.4)`.

---

### Task C0.5: `HostCore` roster and the fake multi host

**Files:**
- Modify: `src/mods/host-core.ts`, `src/mods/host-core.test.ts`, `src/mods/host-fake.ts`, `src/mods/host-fake.test.ts`, `src/mods/host-browser.ts` (solo env: `multi` absent)
- Create: `src/mods/roster.fake.test.ts`

**Interfaces:**
- Consumes: C0.4's `ApiPort`, `ApiCtx`, `ModPlayer`, `ZoneInfo`; `kingdomBox` (`src/net/kingdom-box`).
- Produces:

```ts
// host-core.ts
class HostCore {
	playerJoined(p: ModPlayer): void;                       // adds p to the roster; calls onJoin(p) on every running pack
	playerLeft(p: ModPlayer, why: LeaveWhy): void;          // onLeave(p, why), then clears that player's HUD rows and merge toasts, then removes p
	setAway(id: number, away: boolean): void;               // changes ModPlayer.away (the next players() shows it)
	roster(): ModPlayer[];
	// solo: start() calls playerJoined(env.me()) once; stop() calls playerLeft(me, why) once. A pack that starts later gets onJoin for each roster player.
}
interface CoreEnv {   // additions, all optional so solo is unchanged
	multi?: boolean;                                        // true: no automatic join of me()
	store: { load(pack: string, scope?: string): Record<string, unknown>; save(pack: string, rec: Record<string, unknown>, scope?: string): void; setEnabled(pack: string, on: boolean): void };
	hud: { /* existing */ clearPlayer?(mod: string, playerId: number): void; row?: { line(mod, row, text, opts, playerId?: number): void; bar(mod, row, f, opts, playerId?: number): void } };
	toast(text: string, opts?: { merge?: string; playerId?: number }): void;
}
// host-fake.ts
type FakeOpts = { multi?: boolean; /* existing */ };
class FakeHost {
	addPlayer(o: { name: string; key?: string; x?: number; y?: number; z?: number; color?: string }): number;   // roster id from 1; calls core.playerJoined
	removePlayer(id: number, why?: LeaveWhy): void;
	setAway(id: number, away: boolean): void;
	movePlayer(id: number, x: number, y: number, z: number): void;
	setCount(id: number, item: string, n: number): void;  setResearch(id: number, ids: string[]): void;
	hudOf(id: number): Map<string, HudRowState>;            // id 0 is the same map as rec.hud
	toastsOf(id: number): { text: string; merge?: string }[];  givenTo(id: number): { item: string; count: number; hotbar: boolean }[];
	soundsFor(id: number): SoundCall[];                      // sounds with `to === id`, plus sounds with no `to`
	placeTreasure(x: number, y: number, z: number, playerId?: number): void;   // registers the zone: ownerKey = that player's key, box = kingdomBox
	readonly zonesNow: ZoneInfo[];
}
// ModsState (host-browser.ts) gains: scopes?: Record<pack, Record<scope, Record<string, unknown>>>   // player scopes; `storage[pack]` stays the world scope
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
	it('players() lists the roster and me() is the host itself', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		expect(api().players().map((p) => p.id)).toEqual([a, b]);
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
	it('onJoin and onLeave run once per player, with the reason', () => {
		const { fake, hooks } = rig();
		const log: string[] = [];
		hooks.onJoin = (p) => log.push(`join:${p.name}`);
		hooks.onLeave = (p, why) => log.push(`leave:${p.name}:${why}`);
		const a = fake.addPlayer({ name: 'Noah' });
		fake.removePlayer(a, 'off');
		expect(log).toEqual(['join:Noah', 'leave:Noah:off']);
	});
	it('treasure(id) and loseTreasure(id) work on that player only; zones() lists the box, also across the seam', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		fake.loadFlat(31, 16); fake.loadFlat(0, 16);
		fake.placeTreasure(506, 22, 260, a);
		expect(api().treasure(a)).toMatchObject({ x: 506 });
		expect(api().treasure(b)).toBeNull();
		const z = api().zones().find((q) => q.ownerId === a)!;
		expect(z.box[0]).toBeGreaterThan(z.box[3]);                          // the seam box: x0 > x1
		expect(api().loseTreasure(b, [{ x: 506, y: 22, z: 260 }])).toBe(false);
		expect(api().loseTreasure(a, [{ x: 506, y: 22, z: 260 }])).toBe(true);
	});
	it('away shows in players() and a sound with `to` is recorded for that player only', () => {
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

  Keep the existing solo tests unchanged: `host-core.test.ts` gets a case "solo: one onJoin at start, one onLeave at stop, none extra".
- [ ] **Step 2: Run red.** `npx vitest run src/mods/roster.fake.test.ts` → FAIL (`multi` unknown, no `addPlayer`).
- [ ] **Step 3: Implement.** The roster belongs to `HostCore`. The `ctx.hud`/`toast` in `start()` drop a call when the id is not in the roster (this keeps solo: roster is `[me]`). `ctx.playerStorage(id)`: id 0 in solo returns `ctx.storage`; a roster id in multi returns a `createModStorage` over `env.store.load(pack, key)`/`save(pack, rec, key)`; any other id returns a storage that reads empty and refuses writes. The fake host keeps one `FakePlayer` per id and builds the port from them. `placeTreasure(..., playerId)` writes the block, records the cell for that player, and adds a `ZoneInfo` with `kingdomBox(x, y, z, height)`.
- [ ] **Step 4: Run green.** `npx vitest run src/mods mods/siege`, then `npm run typecheck`.
- [ ] **Step 5: Commit.** `feat(siege-mp): HostCore roster, fake multi host (C0.5)`.

---

### Task C0.6: Shared roster suite, loopback link, `decodeFrames`; gate G0

**Files:**
- Modify: `src/mods/api-suite.ts` (new export `runRosterSuite`), `src/mods/host-fake.test.ts` (calls it), `src/mods/port-recorder.ts` (only if C0.5 left a gap)
- Create: `src/mods/loopback.ts`, `src/mods/loopback.test.ts`, `src/mods/decode-frames.ts`, `src/mods/decode-frames.test.ts`

**Interfaces:**
- Consumes: C0.2 `ModEvent`, `decodeEvents`; C0.5 `FakeHost`; `createPortRecorder`.
- Produces:

```ts
// loopback.ts: the seam between NodePort and the network (ModClient implements ModLink in C2a.2)
export interface ModLink {
	edit(ops: Op[]): void;                                              // sends `edit` frames (the link splits at 2,000 ops)
	mod(n: number, ev: unknown[], to?: number): void;                   // one `mod` frame
	set(scope: string, key: string, value: unknown): void;              // `mod-set`; the link allocates the rid
	lose(owner: string, cells: Array<[number, number, number]>, note: string | undefined, onAck: (r: { ok: boolean; err?: string }) => void): void;   // `mod-lose`
}
export type LoopbackServer = {
	frames: { edits: Op[][]; mods: { n: number; to?: number; ev: unknown[] }[]; sets: { scope: string; key: string; value: unknown }[]; loses: { owner: string; cells: Array<[number, number, number]>; note?: string }[] };
	ackNext(r: { ok: boolean; err?: string }): void;                    // answers the oldest open `lose`
};
export function createLoopback(): { link: ModLink; server: LoopbackServer };
// decode-frames.ts: the browser's decode path with a recorder as the draw target
export function decodeFrames(frames: readonly { n: number; to?: number; ev: unknown[] }[], pack: PackDef, forPlayer?: number): PortRecorder;
// api-suite.ts
export interface MultiRig { /* host, core, hooks, api(); addPlayer, removePlayer, setAway, setCount, setResearch, hudOf, toastsOf, givenTo, soundsFor, placeTreasure, rec, log */ }
export function runRosterSuite(label: string, makeRig: () => MultiRig): void;
```

- [ ] **Step 1: Write the failing tests.** Move the C0.5 cases that are host-independent into `runRosterSuite` (players, HUD isolation, give, storage scopes, `onJoin/onLeave`, treasure and `zones()`, away, targeted sound, toast per player, "a pack off clears every player's rows in the cleanup order"). `host-fake.test.ts` calls `runRosterSuite('fake host', fakeMultiRig)`. `loopback.test.ts`: `link.edit` records ops in order; `lose` keeps the callback until `ackNext`; a second `ackNext` with no open `lose` throws. `decode-frames.test.ts`: a frame list built by `encodeFrames` from `[ms, mm, mh, mr]` decodes to a recorder whose `rec.mobs` is `spawn, move, hurt, remove`, and the same list with an `mm` before its `ms` records nothing for that mob (the unknown-id rule).
- [ ] **Step 2: Run red** (`runRosterSuite` and the two modules do not exist).
- [ ] **Step 3: Implement.** `decodeFrames` keeps a map from host mob id to recorder id; it ignores a per-player event whose `to` is not `forPlayer`.
- [ ] **Step 4: Gate G0.** Run `/tmp/claude-1000/wave-gate-c.sh /home/julien/Projects/Minicraft/.claude/worktrees/mobs-c0 /tmp/claude-1000/g0.log` (items for G0), the funnel bench A/B, and the C0 mutations MC0-1 to MC0-10 by a fresh reviewer (brief rules apply). Append the results to the wave log. Fix and re-gate if anything is red.
- [ ] **Step 5: Freeze.** Record the C0 tip SHA in the wave log. The coordinator fast-forwards `mobs` to it and cuts the four wave-1 worktrees.
- [ ] **Step 6: Commit.** `feat(siege-mp): roster suite, loopback link, frame decoder (C0.6)`.

---

# Wave 1, slice C1: the Go server (worktree `mobs-c1`)

**Worktree:** `../mobs-c1`, branch `mobs-c1`. **Group:** wave 1, parallel with C2a, C2b, C3a. **Files:** the C1 row of the file map. C1 does not edit `server/internal/proto/**`. If C1 needs a change there, it asks the coordinator (contract freeze).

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
```

**Tests of C1 and the build each is red on** (spec §13.1)

| Test | Proves | Red on |
|---|---|---|
| `TestModRoleAuth`, `TestModRoleOffWithoutToken`, `TestEqualTokensRefuseToStart` | role comes from the token | a build that reads the role from `hello` |
| `TestModHelloRefused` | 4010 for unknown mod, switch off, world not loaded, no human; the hello does not load the world; `welcome.you` is 0 | a build that loads the world for a mod |
| `TestModInvisible` | the mod is absent from `players[]`, `join`, `left`, `/worlds`, voice, spawn; `Empty()` and `humanCount` ignore it; world unloads at 60 s; the mod gets 1001 | a mod registered as a player |
| `TestModEditRules` | the table of §4.2: pack-to-pack kept, other ops denied; echo has `by: 0` | the overview's unrestricted kingdom right |
| `TestUnlistedPackID` | a player edit with an unlisted pack id is denied cell by cell; no kick; an id above every pack still gives 4003 | a 4003 for unlisted ids |
| `TestModRelayScope` | only humans get `mod`; `to` routes to one; the mod never gets `fx`, `voice`, tags; `mod-up` goes with `by`; a bot's `mod-up` is dropped | send to bots or all |
| `TestModOverRate` | a 65 KiB frame and an over-rate burst close the host with 1008 and send `mod-reset` | a silent drop |
| `TestHostSeen` | `hosts` and `mod-host` follow the 15 s rule; `mod-reset` on open, close and takeover | `hosts` from the connection only |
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
| MC1-4 | the edit rule checks only the new id | `TestModEditRules` (pack-to-air row) |
| MC1-5 | `PUT /worlds/{uuid}/mods` runs without `Registry.mu` | `TestWorldModsRace` (`-race`) |
| MC1-6 | `mod` frames sent to bots | `TestModRelayScope` |
| MC1-7 | over-rate frame dropped, not closed | `TestModOverRate` |
| MC1-8 | `hosts` computed from the connection only | `TestHostSeen` |
| MC1-9 | `mod-lose` accepts a cell with y = 0 | `TestModLose` |
| MC1-10 | `kingdom-gone` sent after the first `edit` | `TestModLose` (frame order) |
| MC1-11 | no reserve map | `TestModReserve` |
| MC1-12 | the store flush skips `mod_store` | `TestModStore` |
| MC1-13 | the version gate checks "any past row" | `TestVersionGate` |
| MC1-14 | add `CREATE TRIGGER ... RAISE(ABORT)` on `cells` | `TestSchemaCompat` |
| MC1-15 | the player-edit path returns 4003 for an unlisted pack id | `TestUnlistedPackID` |

**Perf:** `TestModBandwidth` and a test that a human with a full send queue is kicked 4002 while the mod keeps its connection (the world goroutine never blocks). Run `go test -race -count=1 ./...` and `go vet ./...`.

---

### Task C1.1: Mod role, config, hello, invisibility

**Files:** Modify `server/internal/config/config.go` (+ test), `server/internal/store/store.go` (+ `store_test.go`), `server/internal/net/{conn,http,registry}.go`, `server/internal/hub/world.go`, `server/cmd/mcserver/main.go`. Create `server/internal/hub/mods.go`, `server/internal/net/mods_test.go`, `server/internal/hub/mods_test.go`.

**Interfaces:**
- Consumes: C0.1 `proto.Hello.Mod`, `proto.CloseModOff`, `proto.ModPacks`, `proto.KnownPackOf`; C0.3 `LegalIDs`.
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
func (w *World) Mods() []string                             // enabled names (never nil)
hub.WithMods(names []string) Option                         // NewWorld starts with the stored list; the registry passes store.WorldMods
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
}
```
  Also `TestJoinKeyIsNameKey` (the `join` frame and `welcome.players[].key` carry the `NameKey`: a name written with a decomposed accent (`Noe` + U+0301) and its composed twin give the same `key`; two connections with one name and two bids never produce two players), and `TestModInvisible` (a hub-level test with `fakeSender`s: join a human and a mod; assert `Online()` has one entry, `Empty()` after the human leaves, the human got no `join` for the mod, the mod's welcome `players` lists the human, and `Stop()` kicks the mod with 1001) and `TestWelcomeModsNeverNull` (raw welcome JSON of a plain world contains `"mods":[]` and `"hosts":[]`).
- [ ] **Step 2: Run red.** `cd server && ~/.local/go/bin/go test ./internal/net ./internal/hub ./internal/config -run 'TestMod|TestEqual|TestWelcomeMods' -count=1` → compile errors, then FAIL.
- [ ] **Step 3: Implement.** The harness helpers first. `tokenOK` stays for player-only routes. `Conn.serve(role)` replaces `serve(token bool)`. In `Conn.hello()`: `h.Mod != ""` with `rolePlayer` → `refuse(CloseBadToken, "bad_token")`; `roleMod` with `h.Mod == ""` → `Kick(1008, "mod hello expected")`; `roleMod` → `Registry.JoinMod`. A mod with `Ver < 4` is refused (`refuseOutdated(4)`).
- [ ] **Step 4: Run green** (`-race`) and the whole `./...`.
- [ ] **Step 5: Commit.** `feat(siege-mp): mod role, hello and invisibility in the Go server (C1.1)`.

---

### Task C1.2: World switch, store tables, routes, version gate, CORS

**Files:** Modify `server/internal/net/{http,registry,conn}.go`, `server/internal/hub/world.go`. Create `server/internal/net/mods_routes_test.go`. (The tables and the store methods came with C1.1.)

**Interfaces:**
- Consumes: C1.1 role, `JoinError.Min`; C0.1 `proto.Mods`, `proto.ModReset`, `proto.MaxModsPerWorld`, `proto.MinClientWithMods`, `proto.ModPacks`.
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
- Rules: `Registry.Join` for a human refuses `Ver < MinClientWithMods` in a world whose list is not empty (`JoinError{Code: CloseProto, Message: "outdated", Min: 4}`; `conn.hello` sends `refuseOutdated(je.Min)`). A world whose list is empty admits ver 3 (`MC_MIN_CLIENT` stays 3). The effect order when a name turns on: (1) store the rows, (2) kick online clients with `Ver` below 4, (3) send `mods`.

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

### Task C1.3: The edit rule, unlisted pack ids, the relay scope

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
	h.seedCells(w, []proto.Cell{{X: 10, Y: 70, Z: 10, ID: 1108}, {X: 11, Y: 70, Z: 10, ID: 1108}, {X: 12, Y: 70, Z: 10, ID: 1}, {X: 13, Y: 70, Z: 10, ID: 1108}})
	human, _ := h.joinHuman(w, "Noah")
	host := h.dialMod()
	host.join(modHello(w.UUID, "host"))
	for _, c := range []struct {
		name string
		op   proto.Op
		kept bool
	}{
		{"pack to pack (the full/empty swap)", proto.Op{10, 70, 10, 1109, 0, 0}, true},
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
  `TestModRelayScope` (a human, a bot, a host: the host receives `edit`, `join`, `left`, `tick`, `kingdom`, `kingdom-gone`, `mod-up` with `by`; it receives no `fx`, `voice`, `vstate`, `leaving`, `extras`; a bot's `mod-up` never arrives; the host-bound `tick` also flows with one human online) and a pure table test `TestModEditFilter` with the six rows above, run without a network.
- [ ] **Step 2: Run red.** `go test ./internal/hub ./internal/net -run 'TestModEdit|TestUnlisted|TestModRelay' -count=1`.
- [ ] **Step 3: Implement.** Replace the `proto.LegalIDs(nil)` that C0.3 left in `World.edit` with `proto.LegalIDs(w.Mods())` after pre-splitting unlisted-pack ops into `denied`.
- [ ] **Step 4: Run green** (`-race`, whole `./...`).
- [ ] **Step 5: Commit.** `feat(siege-mp): mod edit rule, unlisted pack ids, relay scope (C1.3)`.

---

### Task C1.4: `mod` frames, limits, host seen, `mod-reset`

**Files:** Modify `server/internal/hub/world.go`, `server/internal/net/{conn,http,registry}.go`. Create `server/internal/net/hostseen.go`, `server/internal/net/hostseen_test.go`, `server/internal/hub/modframe_test.go`.

**Interfaces:**
- Consumes: C1.1 to C1.3; `proto.ModFrame`, `proto.MaxModFrameBytes`, `proto.ModFrameBytesPerSec`, `proto.ModFrameBurstBytes`, `proto.HostSeenFor`.
- Produces:

```go
type CmdModFrame struct { S Sender; Raw []byte }                 // from the mod: validated in the world goroutine
type hostSeen struct{ ... }; func newHostSeen(now func() time.Time) *hostSeen
func (h *hostSeen) mark(mod string); func (h *hostSeen) up(mod string) bool
func (r *Registry) setClock(now func() time.Time)                // tests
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
	for i := 0; i < 20; i++ {
		host.sendRaw([]byte(frame)) // 800 KiB at once, burst allows 512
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
	h.getModWorlds(testModToken) // a poll marks the host seen
	clk.Advance(14 * time.Second)
	h.srv.reg.tickHosts()
	// still seen: no mod-host frame yet
	clk.Advance(2 * time.Second)
	h.srv.reg.tickHosts()
	m := human.until(proto.TModHost, 3*time.Second, nil)
	var hm proto.ModHost
	json.Unmarshal(m.data, &hm)
	if hm.Up {
		t.Fatal("mod-host up must be false after 15 s with no poll")
	}
	h.getModWorlds(testModToken)
	h.srv.reg.tickHosts()
	human.until(proto.TModHost, 3*time.Second, func(m msg) bool { return bytes.Contains(m.data, []byte(`"up":true`)) })
}
```
  `TestModRelayScope` gets the `to` cases; `TestModInvisible` gets "the mod's `mod` frame never reaches a bot". `TestHostSeen` also covers `mod-reset` on a takeover (same `bid`, the old connection gets 4001).
- [ ] **Step 2: Run red.**
- [ ] **Step 3: Implement.** The 1 s host ticker belongs to the registry (stopped in `StopAll`). The bucket uses the injectable clock of the world (`hub.WithClock`).
- [ ] **Step 4: Run green** (`-race -count=3` for the two timing tests).
- [ ] **Step 5: Commit.** `feat(siege-mp): mod frames, rate limits, host seen, mod-reset (C1.4)`.

---

### Task C1.5: `mod-lose` and the reserve

**Files:** Modify `server/internal/hub/world.go`. Create `server/internal/hub/modlose.go`, `server/internal/hub/reserve.go`, `server/internal/hub/modlose_test.go`.

**Interfaces:**
- Consumes: `proto.ModLose`, `proto.ModAck`, `proto.MaxModLoseCells`, `proto.ModLoseGap`, `proto.ModReserve`, `proto.KingdomBox`, `proto.BoxContains`, `proto.TreasureID`; the world's `kingdoms` map.
- Produces:

```go
type CmdModLose struct { S Sender; Raw []byte }
func (w *World) WithClock(now func() time.Time)  // option form: hub.WithClock(now)
// accept only when: the owner is a human online with a kingdom; at most 4,096 cells; every cell inside the owner's box; no cell with y = 0 and no stored bedrock id; the cells include the treasure cell; at most 1 per owner per 5 s.
// then, in this order: (1) `kingdom-gone` to everyone, (2) write id 0 to every cell in `edit` frames of at most 2,000 ops (by 0), (3) reserve the old box for the owner for 2 minutes while the owner is online, (4) send the owner a `mod` frame with the event ["lo", note], (5) send the host mod-ack {rid, ok:true}. A refusal is mod-ack {rid, ok:false, err} with err in no-owner, no-kingdom, outside, no-treasure, bedrock, too-many, rate.
// reserve: another player's treasure whose box overlaps a reserved box is denied; the owner's own placement ends the reserve; the reserve ends at the owner's `left`.
```

- [ ] **Step 1: Write the failing tests.**

```go
func TestModLose(t *testing.T) {
	h := newHarnessCfg(t, config.Config{ModToken: testModToken})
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
	// every refusal in one table
	for _, c := range []struct{ name string; msg proto.ModLose; err string }{
		{"second call inside 5 s", proto.ModLose{Rid: 2, Owner: "noah", Cells: [][3]int{{100, 64, 100}}}, proto.ModErrRate},
		{"owner has no kingdom now", proto.ModLose{Rid: 3, Owner: "noah", Cells: [][3]int{{100, 64, 100}}}, proto.ModErrNoKingdom},
		{"owner unknown", proto.ModLose{Rid: 4, Owner: "nobody", Cells: [][3]int{{1, 1, 1}}}, proto.ModErrNoOwner},
	} {
		c.msg.T = proto.TModLose
		host.send(c.msg)
		a := host.until(proto.TModAck, 3*time.Second, func(m msg) bool { return bytes.Contains(m.data, []byte(fmt.Sprintf(`"rid":%d,`, c.msg.Rid))) })
		if !bytes.Contains(a.data, []byte(`"err":"`+c.err+`"`)) {
			t.Errorf("%s: ack = %s, want err %s", c.name, a.data, c.err)
		}
	}
}
```
  Further rows (second table, each with a fresh world and a fake clock): a cell outside the 31³ box (`outside`); a cell with y = 0 (`bedrock`); a stored bedrock id (`bedrock`); the treasure cell missing from `cells` (`no-treasure`); 4,097 cells (`too-many`). `TestModReserve` (fake clock): after the fall, Ben's treasure edit inside the old box is denied; at 2 minutes it is accepted; Noah's own re-place ends the reserve at once; Noah's `left` ends it.
- [ ] **Step 2: Run red.** **Step 3: Implement.** **Step 4: Run green** (`-race`).
- [ ] **Step 5: Commit.** `feat(siege-mp): mod-lose and the 2 minute reserve (C1.5)`.

---

### Task C1.6: Mod storage

**Files:** Modify `server/internal/store/store.go` (+ test), `server/internal/hub/world.go`, `server/internal/net/registry.go`. Create `server/internal/hub/modstore.go`, `server/internal/hub/modstore_test.go`.

**Interfaces:**
- Consumes: C1.2 `mod_store` table, `proto.ModSet`, `proto.ModStore`, `proto.MaxModScopeBytes`, `proto.MaxModScopes`.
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

**Files:** Create `server/scripts/compat-check.sh`, `server/internal/e2e/compat_test.go`, `server/internal/net/mods_bandwidth_test.go`. Modify `server/README.md` only for the one-line pointer (C5 writes the rest).

**Interfaces:**
- Consumes: C0.2 fixture `../../src/net/testdata/mod-bandwidth.ndjson`; the pinned base commit `ff27317` (`BASE` variable in the script).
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

- [ ] **Step 1: Write the failing tests.** `compat_test.go` `TestSchemaCompat`: (1) open a temp database with the new `store.Open`, create a world, set `world_mods`, write `mod_store` rows and pack cells (id 1108); close it. (2) Run `compat-check.sh <tmp>` (the test fails, never skips, on a non-zero exit). (3) Start `mcserver-old` on a free port with `-token t -db <copy>`. (4) Dial it, join the world, send an edit of a core cell, wait for the echo. (5) Send SIGTERM; wait for exit 0. (6) Reopen the database with the new store: the edited cell, the `world_mods` row and the `mod_store` rows are intact. `mods_bandwidth_test.go` `TestModBandwidth`: parse the NDJSON, join two humans and a host, send each line as a `mod` frame without `to`, and count the bytes each human receives per second of fixture time: at most 10,000. An idle run (host sends nothing for 10 s) gives at most 1,000 bytes per second per human (pings and ticks only; the test excludes `tick`, which exists today).
- [ ] **Step 2: Run red** (script missing).
- [ ] **Step 3: Write the script and the tests.** The pin: the SHA must exist in this repo (`ff27317` is the `main` tip at the time of the plan).
- [ ] **Step 4: Slice gate.** `cd server && ~/.local/go/bin/go vet ./... && ~/.local/go/bin/go test -race -count=1 ./...`. A fresh reviewer applies MC1-1 to MC1-15, one at a time, and records red in the wave log. MC1-14 (the trigger) must make `TestSchemaCompat` red.
- [ ] **Step 5: Commit.** `feat(siege-mp): compat check against the pinned base, bandwidth replay (C1.7)`.

---

# Wave 1, slice C2a: the Node host and the SDK client (worktree `mobs-c2a`)

**Worktree:** `../mobs-c2a`, branch `mobs-c2a`. **Group:** wave 1, parallel. **Files:** the C2a row of the file map (plus the test helper `packages/minicraft-bot/test/node-port.helpers.ts`), plus one small edit in `packages/minicraft-bot/src/bot-world.ts` (`WorldCore` gets `get liveWorld(): World`, so the host reads the world it feeds; no other slice touches that file). Nothing here is exported from the SDK `index.ts`.

**Tests of C2a and the build each is red on**

| Test (in `packages/minicraft-bot/test/` unless noted) | Proves | Red on |
|---|---|---|
| `src/engine/world/world.bare.test.ts` (root) | `ensureChunkBare` blocks equal `ensureChunk` blocks for the same chunk and overlay; no light arrays; `setBlock` on it does not throw | a bare chunk that skips the overlay |
| `chunk-window.test.ts` | the loader starts no chunk after 6 ms and at least one per tick; -1 outside; wrap across the seam; drop after 60 s | a loader with no budget; no wrap |
| `mod-client.test.ts` | hello fields; welcome, snapshot, echo rule, `deny` restore; player table; `mod-up` states; storage pages; frames sent | a hello with a wrong field; a client that applies its own echo twice |
| `drawn-state.test.ts` | live mobs, markers, cracks, HUD rows; baseline = `mc`, `fk`, `hc`, then everything | a baseline that omits the HUD rows |
| `node-feed.test.ts` | the snapshot builds the index and queues nothing; other authors are inferred; own writes are tagged `mod`; ops outside every window are dropped except tracked rows | own writes inferred; snapshot fed as `place` |
| `node-port.test.ts` | write refusals equal `GameLoop.setCell` (pinned to `MOD_WRITE_*` of `src/game/loop.ts`); caps 512 per call, 2,048 per tick; events go to the right audience | a write inside a player; no cap |
| `fall-ack.test.ts` | fall effects wait for the ack; a refusal or 2 s time-out drops them and logs | effects sent at once |
| `node-host.suite.test.ts` | `runApiSuite` and `runRosterSuite` on the loopback rig | a host that sends A's HUD to B |
| `host-loop.test.ts` | fixed 100 ms grid; no catch-up after a 2 s stall | a loop that catches up |
| `host-runner.test.ts` | the action for each close code; poll 404 waits 60 s; after a close the host polls and does not reconnect by itself; leave rule | a host that reconnects by itself; a leave on an empty roster |
| `restart.test.ts` | reconnect equals restart: `idle` halved, `armed` kept, clients cleared; 15 s grace keeps the wave | a reconnect that keeps old mobs |
| `host-ops.test.ts` | no token file read without `--token-file`; `--server` required; `--tuning-file` refused on port 8080 and without `--test-server`; Node below 22 or no `WebSocket`: exit 2; the heartbeat holds no token | a default token path |
| `guard.test.ts` | the allow-list holds `src/game/research.ts`; the modhost build passes the guard and holds the label, no test-pack name | an import outside the list |

**Mutations for the C2a reviewers**

| # | Mutation | Test that must go red |
|---|---|---|
| MC2a-1 | `ensureChunkBare` skips `overlay.applyTo` | `world.bare.test.ts` |
| MC2a-2 | the loader has no 6 ms check | `chunk-window.test.ts` |
| MC2a-3 | hello sends `bot: true` | `mod-client.test.ts` |
| MC2a-4 | the feed tags the host's own swap as `rotate` | `node-feed.test.ts` (the ammo slot case) |
| MC2a-5 | the snapshot is fed to the queue as `place` | `node-feed.test.ts` |
| MC2a-6 | `NodePort` sends `fb` at once | `fall-ack.test.ts` |
| MC2a-7 | `NodePort` accepts a write inside a player | `node-port.test.ts` |
| MC2a-8 | the runner reconnects by itself after 4010 | `host-runner.test.ts` |
| MC2a-9 | the runner leaves when the roster is empty | `host-runner.test.ts` |
| MC2a-10 | `parseArgs` defaults `--token-file` to `~/minicraft-mp/mod-token` | `host-ops.test.ts` |
| MC2a-11 | the baseline skips `hc` | `drawn-state.test.ts` |
| MC2a-12 | the guard allow-list loses `src/game/research.ts` | `guard.test.ts` |

**Perf:** one case of `chunk-window.test.ts` builds 100 chunks with the real generator (seed 741281) and checks p95 under 40 ms. The spec figure is 9 ms p95 on the 28-core desktop; the limit leaves room for a loaded machine. The host tick p95 and RSS are measured in C4a.

---

### Task C2a.1: `World.ensureChunkBare` and the chunk windows

**Files:** Modify `src/engine/world/world.ts`. Create `src/engine/world/world.bare.test.ts`, `packages/minicraft-bot/src/chunk-window.ts`, `packages/minicraft-bot/test/chunk-window.test.ts`.

**Interfaces:**
- Consumes: `World`, `ChunkOverlay`, `wrapDeltaX`, `worldToChunk`.
- Produces:

```ts
// world.ts
ensureChunkBare(cx: number, cz: number): Chunk;   // like ensureChunk: generate, apply the overlay, store; no light arrays, no fillChunkLights
// chunk-window.ts
export type WindowOpts = { radius?: number /*80*/; budgetMs?: number /*6*/; dropAfterMs?: number /*60_000*/; now?: () => number };
export class ChunkWindows {
	constructor(world: World, opts?: WindowOpts);
	setAnchors(anchors: ReadonlyMap<string, { x: number; z: number }>): void;   // one per owner key; an owner missing for dropAfterMs loses its window
	pump(tickStartMs: number): number;     // builds chunks while now() - tickStartMs < budgetMs (at least one when a window is incomplete); returns the count built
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
  `world.bare.test.ts`: same seed and overlay, `ensureChunk` and `ensureChunkBare` give equal `blocks`; the bare chunk has no `lights` array content; `setBlock` on a bare chunk does not throw and does not allocate lights; an overlay edit made before the chunk exists shows in the bare chunk.
- [ ] **Step 2: Run red.** `npx vitest run src/engine/world/world.bare.test.ts` and `npm run test:bot -- chunk-window` (or `npx vitest run -c packages/minicraft-bot/vitest.config.ts chunk-window`).
- [ ] **Step 3: Implement.** Use the probe `/tmp/claude-1000/gate1-c2/lf.probe.ts` as the reference for what "no light arrays" means. Check every `World` method that reads `chunk.lights` (`setBlock`, light updates) and guard it for a bare chunk.
- [ ] **Step 4: Run green.** Also run the whole `src/engine` folder (light code is hot).
- [ ] **Step 5: Commit.** `feat(siege-mp): World.ensureChunkBare and the light-free chunk windows (C2a.1)`.

---

### Task C2a.2: `ModClient`

**Files:** Create `packages/minicraft-bot/src/mod-client.ts`, `packages/minicraft-bot/test/mod-client.test.ts`. Modify `packages/minicraft-bot/src/bot-world.ts` (`liveWorld` accessor).

**Interfaces:**
- Consumes: `MpClient`, `createWorld`, `WorldCore`, `KingdomStore`, `ModLink` (C0.6), C0.1 frame types, `CLIENT_VERSION`, `NEWEST_GEN_VERSION`, test fixtures `FakeWS`, `welcome`, `snapshot`.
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
	// ModLink: edit(ops), mod(n, ev, to?), set(scope, key, value), lose(owner, cells, note, onAck)
}
export class ModRefusedError extends Error { constructor(readonly code: number); }
```
- Rules: hello is `{t:'hello', world, name: mod, skin: '', bid, proto: PROTO, gen: NEWEST_GEN_VERSION, resume: false, ver: CLIENT_VERSION, mod}` and has no `bot`. The echo rule (`msg.by === you`, `you` is 0) comes from `WorldCore`. A `deny` restores the cell. The client keeps `mod-up` states by `by`. It never sends a frame the mod role may not send (`pos`, `fx`, `extras`).

- [ ] **Step 1: Write the failing test.**

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import { CLIENT_VERSION, PROTO } from '../../../src/net/protocol';
import { ModClient } from '../src/mod-client';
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
- Consumes: `ModEvent` (C0.2), `createPortRecorder` live maps (idea only), `EditQueue`, `inferKind` (C0.4), `createTrackedIndex`, `ModSession`.
- Produces:

```ts
export class DrawnState {
	spawn(owner: number | null, model: string, x: number, y: number, z: number, yaw: number, tint: string | null): number;   // host mob id, allocated here, from 0
	move(id: number, x: number, y: number, z: number, yaw: number): void;  hurt(id: number): void;  remove(id: number, how: 0 | 1): void;  clear(): void;
	setMarker(key: string, m: ModMarker | null): void;  setCracks(key: string, cells: Vec[] | null, stage: number): void;  clearCracks(prefix: string): void;
	setHud(playerId: number, ev: ModEvent): void;                // hl, hb, hc
	baseline(playerId: number): ModEvent[];                      // [mc, fk (every crack prefix), hc, then every live mob (ms), marker (mk), crack group (fc), HUD row of that player]
	liveMobCount(): number;
}
// node-feed.ts
export function createNodeFeed(session: ModSession, queue: EditQueue, windows: ChunkWindows, opts: { trackedRows(): readonly string[]; ownAuthor: number /* 0 */ }): { dispose(): void; markOwnWrite(x: number, y: number, z: number): void };
// session 'edit' events: by === 0 => the host's own write: kind 'mod' (the rules skip it); by !== 0 => kind = inferKind(oldId, newId).
// The snapshot builds the tracked index and queues nothing. An op outside every window is dropped, unless its old or new id is a tracked row.
```
- [ ] **Step 1: Write the failing tests** (`node-feed.test.ts`): (a) a snapshot with 10 defences queues 0 items and `tracked()` lists 10; (b) a remote `edit` from author 3 with `1108 → 1109` queues `{kind: 'replace'}`, an air-to-defence queues `place`; (c) an echo with `by: 0` queues `{kind: 'mod'}` and `host-core` does not deliver it to `onBlockEdit`; (d) 5,000 ops far from every window queue nothing, but a tracked row far away is still tracked; (e) with the swap `full → empty` by the host itself the ammo-slot test (a stub rules object counts `onBlockEdit` calls: 0). `drawn-state.test.ts`: `baseline(1)` equals the exact list `['mc', 'fk…', 'hc', 'ms…', 'mk…', 'fc…', 'hl…']` after a scripted history, and omits another player's HUD rows.
- [ ] **Step 2: Run red. Step 3: Implement. Step 4: Run green.**
- [ ] **Step 5: Commit.** `feat(siege-mp): drawn state and the node feed (C2a.3)`.

---

### Task C2a.4: `NodePort`, `createNodeHost`, the loopback suite, fall-ack

**Files:** Create `packages/minicraft-bot/src/{node-port,node-host}.ts`, tests `node-port.test.ts`, `fall-ack.test.ts`, `node-host.suite.test.ts`.

**Interfaces:**
- Consumes: `ApiPort` (C0.4), `HostCore`, `createModApi`, `ModLink`, `DrawnState`, `ChunkWindows`, `createNodeFeed`, `encodeFrames`, `MOD_WRITE_CALL_MAX` / `MOD_WRITE_TICK_MAX` / `TREASURE_LOSE_MAX` (the test reads them from `src/game/loop.ts` to pin the copies).
- Produces:

```ts
export type NodePortDeps = { mod: string; packs: readonly PackDef[]; world: World; link: ModLink; drawn: DrawnState; roster(): ModPlayer[]; state(id: number): { research: ReadonlySet<string>; away: boolean } | null; zones(): readonly ZoneInfo[]; nowMs(): number; log(line: string): void };
export class NodePort implements ApiPort {
	constructor(deps: NodePortDeps);
	beginTick(): void;                         // resets the write counters (512 per call, 2,048 per tick)
	flush(n: number): void;                    // one tick's outbox: one `edit` (split at 2,000), `mod-set`s, then one broadcast `mod` frame and one per player (each through `splitEvents` and `link.mod`)
	tick(): void;                              // checks open `mod-lose` acks against the 2 s time-out
}
export function createNodeHost(session: ModSession, link: ModLink, opts: { mod: string; packs: readonly PackDef[]; nowMs(): number; log(line: string): void; tuning?: unknown }): { core: HostCore; port: NodePort; dispose(why: 'exit' | 'off'): void };
```
- Rules: writes keep the `GameLoop.setCell` refusals (loaded, in the world, not bedrock, not 1009, not inside a player); a kept write goes to the local world, is tagged `mod`, and queues an `edit`. `loseTreasure(playerId, cells)` checks owner, box and treasure cell on the host, sends `mod-lose`, returns true (false when its own check fails). `NodePort` holds the `fb` event and the lost sound of the same tick until the ack (time-out 2 s). On `ok: true` it sends them. On a refusal or a time-out it drops them and calls `log`. `give` runs `resolveGive` on the host. Events go to the audience of §5: `ms mm mh mr mc fs fp fb fc fk mk` and an untargeted `sd` to all; `hl hb hc to gv lo` and a targeted `sd` to one player.
- [ ] **Step 1: Write the failing tests.**

```ts
// fall-ack.test.ts
import { describe, it, expect } from 'vitest';
import { createLoopback } from '../../../src/mods/loopback';
import { NodePort } from '../src/node-port';
import { makePortDeps } from './node-port.helpers';   // a small test helper in the same folder (flat world, one player "noah" with a kingdom at 100,64,100)

describe('the fall effects wait for the ack (C35)', () => {
	const fall = (clock: { t: number }) => {
		const { link, server } = createLoopback();
		const deps = makePortDeps({ link, nowMs: () => clock.t });
		const port = new NodePort(deps);
		port.beginTick();
		expect(port.loseTreasure(1, [{ x: 100, y: 64, z: 100 }], 'note')).toBe(true);
		port.fx!.blast(100, 64, 100, 3);
		port.sound!.play('siege', 'treasure_lost', { x: 100, y: 64, z: 100 }, 1);
		port.flush(1);
		return { port, server, deps };
	};
	const codes = (s: ReturnType<typeof fall>['server']) => s.frames.mods.flatMap((f) => f.ev).map((e) => (e as unknown[])[0]);

	it('holds fb and sd until mod-ack ok, then sends both', () => {
		const clock = { t: 0 };
		const { port, server } = fall(clock);
		expect(server.frames.loses).toHaveLength(1);
		expect(codes(server)).toEqual([]);
		server.ackNext({ ok: true });
		port.beginTick(); port.flush(2);
		expect(codes(server)).toEqual(['fb', 'sd']);
	});
	it('drops both on a refusal and logs it', () => {
		const clock = { t: 0 };
		const { port, server, deps } = fall(clock);
		server.ackNext({ ok: false, err: 'rate' });
		port.beginTick(); port.flush(2);
		expect(codes(server)).toEqual([]);
		expect(deps.logged.join('\n')).toMatch(/rate/);
	});
	it('drops both after the 2 s time-out and logs it', () => {
		const clock = { t: 0 };
		const { port, server, deps } = fall(clock);
		clock.t = 2_001; port.tick(); port.beginTick(); port.flush(2);
		expect(codes(server)).toEqual([]);
		expect(deps.logged.join('\n')).toMatch(/time-out/);
	});
});
```
  `node-port.test.ts`: the refusal table (each row red on a build without that refusal), the caps, `MOD_WRITE_*` equal the constants of `src/game/loop.ts`, audience routing of events, `give` of an unknown item false. `node-host.suite.test.ts`: `runApiSuite('node host', rig)` and `runRosterSuite('node host', multiRig)` with a rig over `createLoopback()`; the rig advances `HostCore.step` and reads the frames through `decodeFrames` into `rec`. A case in the same file: a random call sequence (seeded, 200 calls over mobs, fx, markers, hud, toasts) on the node host, then `decodeFrames(server.frames.mods, pack)` equals the `rec` of the fake host given the same sequence (mob ids normalised).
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
export type RunnerDeps = { mod: string; server: string; makeClient(): ModClient; makeHost: typeof createNodeHost; nowMs(): number; setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout; log(line: string): void; exit(code: number): void; tuning?: unknown };
export class HostRunner {
	constructor(deps: RunnerDeps);
	start(): void;                    // the poll loop: every 3 s, listWorlds(), connect every listed world not joined
	stop(): Promise<void>;            // SIGTERM path: dispose each world with 'exit', wait up to 2 s for the sends, close 1001
	joined(): string[];
}
```
- Rules (§7.5, §7.6): a `join` or `welcome.players` entry starts a record `{ rosterId, serverId, key, name, skin, x, y, z, state? }`. A `mod-up state` with `on: true` joins the roster (`playerJoined`); the first state of a session (`fresh`) or an off-to-on change sends that player a baseline. A `left` sets `away` at once and keeps the record 15 s; a `join` with the same `key` in that time rebinds the server id and keeps the wave; after 15 s `playerLeft(p, 'exit')`. A state with `on: false` calls `playerLeft(p, 'off')` at once. A player with no pose counts as away. The host leaves a world 30 s after the last human, then disposes the pack. After any close the host disposes that world's pack and goes back to the poll (it never reconnects by itself). A pack that stops (5 throws) clears what it drew, then `exit(3)`. 4001 three times in 60 s: `exit(4)` with "another host is running".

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
  `host-loop.test.ts`: fixed grid (ticks at 100, 200, ...), a 2 s stall produces one log and then ticks resume on the next grid slot with no burst. `restart.test.ts`: kill the session socket mid-wave and reconnect: the new host reads `warn`/`active`/`won` as `idle` with the first countdown halved, `armed` stays, and every client got `mod-reset` semantics (the baseline `mc` first).
- [ ] **Step 2: Run red. Step 3: Implement. Step 4: Run green.**
- [ ] **Step 5: Commit.** `feat(siege-mp): host loop, runner, grace, baseline, restart (C2a.5)`.

---

### Task C2a.6: The runner script, ops, build, guard, unit template

**Files:** Create `packages/minicraft-bot/src/{host-ops,modhost}.ts`, `packages/minicraft-bot/vite.modhost.config.ts`, `scripts/modhost.ts`, `server/systemd/mcmod-siege.service`, tests `host-ops.test.ts`. Modify `packages/minicraft-bot/src/guard-plugin.ts`, `packages/minicraft-bot/test/guard.test.ts`, root `package.json`, `.gitignore`, the eslint config (ignore `dist-modhost/`).

**Interfaces:**
- Produces:

```ts
// host-ops.ts
export type HostArgs = { mod: string; server: string; tokenFile?: string; tuningFile?: string; testServer: boolean };
export function parseArgs(argv: readonly string[], env: Record<string, string | undefined>): HostArgs | { error: string; code: 2 };
export function readToken(args: HostArgs, env: Record<string, string | undefined>, readFile: (p: string) => string): string;   // MC_MOD_TOKEN, else --token-file; never a default path
export function checkRuntime(nodeVersion: string, hasWebSocket: boolean): { ok: true } | { ok: false; message: string; code: 2 };
export function heartbeat(s: { worlds: number; roster: number; waves: string[]; mobs: number; tickP95: number; rssMb: number; lastCrash: string | null; node: string }): string;   // one line; no token
// package.json: "build:modhost": "vite build -c packages/minicraft-bot/vite.modhost.config.ts"  -> dist-modhost/modhost.mjs
```
- `guardPlugin` allow-list gains `src/game/research.ts` (pure; `api.ts` imports it). The build holds the label "Treasure Siege" and no test-pack name (`probe_`).
- The unit template (`%h`, an absolute pinned Node path from nvm, no `After=` and no `Requires`):

```ini
[Unit]
Description=Treasure Siege rules host
[Service]
# The Node path is pinned: /usr/bin/node is v20 and has no global WebSocket. Edit it after a Node upgrade.
ExecStart=%h/.nvm/versions/node/v22.0.0/bin/node %h/minicraft-mp/modhost.mjs --mod siege --server http://127.0.0.1:8080 --token-file %h/minicraft-mp/mod-token
Restart=on-failure
RestartSec=5
TimeoutStopSec=10
[Install]
WantedBy=default.target
```
  (The real Node version in the file is the one `command -v node` shows when Julien installs it. The template carries a placeholder version that C5.3 documents.)

- [ ] **Step 1: Write the failing tests** (`host-ops.test.ts`): `parseArgs([])` errors (no `--server`); `parseArgs(['--mod','siege','--server','http://127.0.0.1:8080','--tuning-file','t.json'])` errors (needs `--test-server` and a port other than 8080); `readToken` with no env and no `--token-file` throws and calls `readFile` zero times; `checkRuntime('20.11.0', true)` is `{ok:false, code:2}`; `checkRuntime('22.1.0', false)` likewise; `heartbeat(...)` of a state built with token `mod-canary-7f3a` in the log context never contains it. `guard.test.ts`: the allow-list holds `src/game/research.ts`; a build of `scripts/modhost.ts` with the guard passes.
- [ ] **Step 2: Run red. Step 3: Implement.** `scripts/modhost.ts` is a thin entry that imports `packages/minicraft-bot/src/modhost.ts`, sets SIGTERM handling (`runner.stop()`, exit 0), and maps a stopped pack to exit 3. **Step 4: Run green; run `npm run build:modhost`**; check `dist-modhost/modhost.mjs` exists and `grep -c 'probe_'` is 0 (`check-dist` does this in C5.2).
- [ ] **Step 5: Slice review.** A fresh reviewer applies MC2a-1 to MC2a-12. Run `npm run test:bot` and `npm run bots:test` (the SDK is rebuilt). Append results to the wave log.
- [ ] **Step 6: Commit.** `feat(siege-mp): modhost runner, ops flags, build config, unit template (C2a.6)`.

---

# Wave 1, slice C2b: owner-safe siege rules (worktree `mobs-c2b`)

**Worktree:** `../mobs-c2b`, branch `mobs-c2b`. **Group:** wave 1, parallel. **Files:** the C2b row. Solo behaviour does not change: the spec B sim (`mods/siege/siege.sim.test.ts`) and all its tests guard it and stay unchanged.

**The first commit holds only tests** (C2b.1). They must be red on today's solo composer, and also red on the **replace-0 build**: the same code where every player-id literal `0` in `mods/siege/rules/*.ts` is replaced by the id of the joined player (one `Siege` per player, shared parts untouched). The coordinator builds the replace-0 build on a throwaway branch `mobs-c2b-replace0`, cut from the tests commit, never merged. The reviewer runs the ten tests on both builds and records the red lists with the SHAs in the wave log. A test that is green on the replace-0 build does not count.

**Tests (C2b) and the build each is red on**

| Test (`mods/siege/siege.mp.sim.test.ts`, fake multi host) | Proves | Red on |
|---|---|---|
| `a wins while b's wave runs` | A's won test ignores B's mobs | replace-0: one shared `MobBook` count |
| `a's treasure mined back while b's mobs live` | B's mobs and wave survive | replace-0: `book.clear()` clears all |
| `both treasures attacked at once` | two crack groups; one clear does not touch the other | replace-0: crack key `treasure` shared |
| `nav result is not shared between owners` | B's path goes to B's treasure; keys carry the owner | replace-0: keys `gate:0` |
| `a's win refills only near a` | B's far defence keeps its ammo count | replace-0: refill covers all |
| `empty toast goes to the defence's owner` | and `told` is per owner | replace-0: toast to id 0 |
| `gate not in b's kingdom` | the 8-block margin holds, also across the seam | no `zones()` check |
| `away wave releases after 180 s` | mobs puff, caps free, director kept, `wave` does not rise | no release rule |
| `third wave waits` | and shows the new line | no `wavesMax` |
| `b's turret kills a's mob; drop goes to a` | B gets no drop and no toast | drop to the defence's owner |
| existing solo sim + `tuning.test.ts` + `strings.test.ts` | solo keeps its meaning; new tuning keys read and clamped; new strings pass the lint | `director` moved into a nested map (golden keys `director`, `ammo`) |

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
| MC2b-9 | the composer calls `nav.step` once per director | the shared 800 expansions test in `index.test.ts` |
| MC2b-10 | `onLeave(p, 'exit')` skips the director flush | an `index.test.ts` case (flush before the wave ends) |
| MC2b-11 | the wave seed ignores the player key | a seed test (A and B differ) |

**Perf:** the sim test measures CPU time per `fake.step` with two waves running and asserts p95 at most 8 ms over the steps that ran a search (same method as the solo sim: process CPU time).

---

### Task C2b.1: The ten named tests, red first

**Files:** Create `mods/siege/siege.mp.sim.test.ts`.

**Interfaces:**
- Consumes: `createFakeHost({ multi: true, ... })`, `addPlayer`, `placeTreasure(x, y, z, playerId)`, `movePlayer`, `setCount`, `hudOf`, `toastsOf`, `givenTo`, `soundsFor`, `zonesNow` (C0.5); the solo sim helpers (copy `ground` and `findSite` into the file: `.ts` helpers under `mods/` break the bundler scan, and a helper file with no test fails vitest).
- Produces: the helper `makeMpSim(opts)`:

```ts
type MpSim = {
	fake: FakeHost; a: number; b: number;                 // roster ids
	treasure(id: number): Cell;
	run(n: number): void; until(pred: () => boolean, max: number, what: string): number;
	dir(id: number): Dir;                                  // the director record in playerStorage(id)
	gates(id: number): { x: number; z: number }[];         // markers `siege:gate:<key>:<n>`
	mobsOf(id: number): LiveMob[];
	craft(id: number, recipe: string): boolean;  stock(id: number, items: Record<string, number>): void;
	place(id: number, name: string, x: number, z: number, facing?: Facing): Placed;
	navKeys(): string[];                                   // from a spy on Navigator.prototype.request
};
```

- [ ] **Step 1: Write the helper and the tests.** The first two and the nav test in full:

```ts
describe('siege in multiplayer (spec C §9)', () => {
	it("a wins while b's wave runs", () => {
		const s = makeMpSim();
		s.stock(s.a, { iron_ingot: 10, moss: 10 });
		s.craftAndPlaceTurret(s.a);                                   // a: one Berry Turret beside her treasure
		s.until(() => s.mobsOf(s.b).length > 0, 3000, "b's wave starts");
		s.fake.movePlayer(s.b, s.treasure(s.b).x + 300, s.treasure(s.b).y, s.treasure(s.b).z);   // b walks away: her wave is held, her mobs stay alive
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
		s.fake.edit(t.x, t.y, t.z, 0, 'mine');                        // a digs her treasure back up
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
			const m = s.mobsOf(o)[0] ?? (s.until(() => s.mobsOf(o).length > 0, 3000, 'a mob'), s.mobsOf(o)[0]);
			const t = s.treasure(o);
			const d0 = Math.hypot(m.x - t.x, m.z - t.z);
			s.run(100);
			const m2 = s.fake.liveMobs.get(m.id)!;
			expect(Math.hypot(m2.x - t.x, m2.z - t.z), `owner ${o} mob walks to its own treasure`).toBeLessThan(d0);
		}
		const keys = s.navKeys();
		expect(keys.length).toBeGreaterThan(0);
		for (const k of keys) expect(k, 'every nav key carries the owner').toMatch(/^(gate|path):[a-z0-9 ]+:/);
	});
	// The other seven tests of the table follow in the same file. Their setups are in the notes below.
});
```
  Notes for the seven others. `both treasures attacked at once`: read `fake.rec.fx` `cracks` calls: keys `mod:siege:treasure:<keyA>` and `...<keyB>` both appear, and a `cracks(key, null, ..)` for A leaves B's last call non-null. `a's win refills only near a`: B's defence far from A keeps `ammo` after A wins (read the stored `ammo` record). `empty toast goes to the defence's owner`: empty a defence of B with A's mobs only, `toastsOf(b)` gets one "empty" toast, `toastsOf(a)` gets none; a second empty gives no second toast to B (`told` per owner). `gate not in b's kingdom`: run 30 gate searches with B's box 31 blocks from A's treasure and assert no gate marker lies inside B's box expanded by 8, also with A's treasure at x = 505 (seam). `away wave releases after 180 s`: `setAway(a, true)`; step 1,800 ticks; assert mobs puffed (`rec.mobs` has `remove` with `how: 'puff'`), `dir(a).wave` unchanged, state `idle` with a fresh countdown, and a third director can start (cap freed). `third wave waits`: a third player with a treasure: its row reads "Other waves go first. Yours is next." and it starts when one of the first two ends. `b's turret kills a's mob; drop goes to a`: two-pass site helper `siteOnPathOf(a)` (probe run for A alone reads A's first gate marker, same seed gives the same gate), B's treasure 31 blocks from A toward that gate, B's turret at B's box edge; after the kill `givenTo(a)` holds `bone`, `givenTo(b)` is empty, `toastsOf(b)` is empty.
- [ ] **Step 2: Run red on today's composer.** `npx vitest run mods/siege/siege.mp.sim.test.ts` → all ten red.
- [ ] **Step 3: Build the replace-0 branch and show the same ten red.** Record both red lists and the SHAs in the wave log.
- [ ] **Step 4: Commit the tests only.** `test(siege-mp): ten named multiplayer sim tests, red first (C2b.1)`.

---

### Task C2b.2: Per-owner composer, storage, shared navigator

**Files:** Modify `mods/siege/rules/{index,siege,mob-book,nav,director,mobs-ai,cells}.ts` and their tests (`index.test.ts`, `mob-book.test.ts`, `director.test.ts`, `mobs-ai.test.ts`).

**Interfaces:**
- Consumes: C0.4 `ModApi.playerStorage`, `players()`, `onJoin/onLeave`; `Navigator`.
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
- [ ] **Step 1: Confirm red.** Tests 1 to 4 of C2b.1 are the target; the solo sim must stay green throughout.
- [ ] **Step 2: Implement** in small commits-in-one: first the keys, then the `Map`, then `MobBook.view`. After each, run `npx vitest run mods/siege`.
- [ ] **Step 3: Run green:** `a wins while b's wave runs`, `a's treasure mined back while b's mobs live`, `both treasures attacked at once`, `nav result is not shared between owners`; plus the full solo sim and the golden storage keys.
- [ ] **Step 4: Commit.** `feat(siege-mp): per-owner composer, keys and mob views (C2b.2)`.

---

### Task C2b.3: Owner of a defence, refills, drops, toasts

**Files:** Modify `mods/siege/rules/{defence-ai,siege,mobs-ai}.ts` and tests; `mods/siege/strings.test.ts` if a string changes.

**Interfaces:** `defence owner = the owner of the kingdom whose box holds it` (from `api.zones()`); a defence outside every box has none and shows no toast. Drops, their toasts and `give` go to the mob's owner (even if a friend's defence killed it). The "empty" toast and its `told` flag are per owner. A win refills only defences within `nearDistance` (horizontal, wrap-aware through `api.dx`) of the winner's treasure.
- [ ] **Step 1:** target tests: `a's win refills only near a`, `empty toast goes to the defence's owner`, `b's turret kills a's mob; drop goes to a`. **Step 2:** implement. **Step 3:** run green plus the full `mods/siege` folder. **Step 4:** commit `feat(siege-mp): defence owners, near refill, drops to the mob's owner (C2b.3)`.

---

### Task C2b.4: Gates, colours, away and held release, caps

**Files:** Modify `mods/siege/rules/{director,mobs-ai,cells,siege}.ts`, `mods/siege/tuning.ts`, `mods/siege/tuning.test.ts`, `mods/siege/strings.test.ts` and tests.

**Interfaces:**
- Tuning gains `director.awayReleaseMs` (default 180,000; clamp 30,000-1,800,000) and `director.wavesMax` (default 2; clamp 1-3, whole numbers). `resolveTuning` validates and clamps them.
- `Director.pickSite` (the spec calls it `gateSite`) rejects a cell inside any `zones()` box of another owner, expanded by 8 blocks (wrap-aware). Gate model, markers and mobs get `tint = ModPlayer.color`.
- `away` (`ModPlayer.away`) and the distance rule hold a director: countdowns stop, spawning stops, the attack timer holds, its mobs freeze, defences skip frozen mobs. After `awayReleaseMs` away or held, the wave ends: mobs puff, nothing is lost, `wave` does not rise, the state is `idle` with a fresh countdown, the director record stays, the share of the caps is free.
- Caps: 20 live mobs (world total), 3 gates (a second wave gets the free gates, at least one), `wavesMax` waves at once. A third director waits in `idle`; its row reads "Other waves go first. Yours is next." (string lint applies).
- [ ] **Steps:** target tests `gate not in b's kingdom`, `away wave releases after 180 s`, `third wave waits`; then the whole C2b gate: `npx vitest run mods/siege`, `npm test`, a fresh reviewer applies MC2b-1 to MC2b-11 on the branch and records red; run the wave-1 style CPU timing assertion. Commit `feat(siege-mp): gate sites, owner colours, away release, wave caps (C2b.4)`.

---

# Wave 1, slice C3a: the browser link (worktree `mobs-c3a`)

**Worktree:** `../mobs-c3a`, branch `mobs-c3a`. **Group:** wave 1, parallel. **Files:** the C3a row. `src/main.ts` is edited here and again in C3b (sequential).

**Tests (C3a) and the build each is red on**

| Test | Proves | Red on |
|---|---|---|
| `src/engine/render/tint.test.ts` | at most 4 tint variants per model; shader program count unchanged; more than 4 draw untinted | a clone per mob |
| `src/mods/mp-link.test.ts` | ignores frames with the switch off or an unknown pack; id map; baseline; `mod-reset` clears and re-sends `fresh`; `by: 0` no swing; `lo` handled with the switch off; re-grant on own `kingdom-gone`; `gv` obeys `resolveGive`; draws one tick behind; zero cost with `mods: []` | a link that draws with the switch off |
| `src/mods/mp-link.perf.test.ts` | one frame of 20 moves applies in 0.5 ms or less (process CPU time) | a link that rebuilds a map per event |
| `src/mods/registry.test.ts` | `mpActivePacks(welcome.mods, extras.mods.on)`; `activePackNames(save, true)` stays `[]` for a solo save | packs on for a switch that is off |
| `src/net/mp-sync.test.ts`, `mp-client.test.ts` | extras carry `research` and `mods`; 4010 is fatal-handled; `by: 0` edits | a stash that drops `research` |
| `src/ui/inventory.test.ts` | `Inventory.setPacks` follows the player's switch | packs from the world list alone |

**Mutations for the C3a reviewers**

| # | Mutation | Test that must go red |
|---|---|---|
| MC3a-1 | `onFrame` ignores `isOn()` | `mp-link.test.ts` |
| MC3a-2 | `buildMpLink` returns a link for `mods: []` | the zero-cost counter case |
| MC3a-3 | `mod-reset` does not send the `fresh` state | `mp-link.test.ts` |
| MC3a-4 | `lo` is dropped when the switch is off | `mp-link.test.ts` |
| MC3a-5 | `gv` bypasses `resolveGive` | `mp-link.test.ts` |
| MC3a-6 | tint creates a material per mob | `tint.test.ts` |
| MC3a-7 | `by: 0` plays the swing | `mp-link.test.ts` (edit case) |
| MC3a-8 | the draw uses the newest tick, not one behind | `mp-link.test.ts` (interpolation) |
| MC3a-9 | `mpActivePacks` reads `welcome.mods` only | `registry.test.ts` |
| MC3a-10 | an unknown event code throws | `mp-link.test.ts` (unknown code) |

**Perf:** `mp-link.perf.test.ts` (CPU time), the `tint.test.ts` program count, and the headless `perf:bench` within +10 % of the baseline (join path with `mods: []` must not change). Draw calls: boxes at most 260; tint variants add materials, not draw calls.

---

### Task C3a.1: Tint variants in the mob renderer

**Files:** Modify `src/engine/render/mob-renderer.ts` (+ test), `src/mods/mod-drawing.ts` (`MobDraw.spawn` takes `tint?`). Create `src/engine/render/tint.test.ts`.

**Interfaces:**
- Produces: `MobRenderer.spawn(model: string, x: number, y: number, z: number, yaw: number, tint?: string): number`. A tint is `#rrggbb`. The renderer builds a variant (a prebuilt wired material pair, normal and hurt, with the tint multiplied in) per (model, tint) on demand, at most 4 per model. A variant shares the base material's `customProgramCacheKey()` (no new shader program). A fifth tint draws untinted. `clone()` is never called.
- [ ] **Step 1: Write the failing tests** (`tint.test.ts`, THREE without WebGL like `mob-renderer.test.ts`): spawn 20 mobs of one model with 6 colours: `materialsOf(model).length` is at most 4 variants; the set of `customProgramCacheKey()` over all materials has the same size as with no tint; the fifth and sixth colours use the untinted material; `clone` spy is never called; `dispose()` frees the variants. **Step 2: red. Step 3: implement. Step 4: green** (`npx vitest run src/engine/render src/mods`). **Step 5: commit** `feat(siege-mp): mob tint variants (C3a.1)`.

---

### Task C3a.2: `MpModLink`

**Files:** Create `src/mods/mp-link.ts`, `src/mods/mp-link.test.ts`, `src/mods/mp-link.perf.test.ts`, `src/mods/mp-text.ts`.

**Interfaces:**
- Consumes: `decodeEvents` and `ModEvent` (C0.2), `createModDrawing` and its ports (`mod-drawing.ts`), `resolveGive`, `ModUpState` (C0.1), `PoseBuffer`-style interpolation idea.
- Produces:

```ts
export type LinkDeps = {
	welcome: Pick<Welcome, 'mods' | 'hosts' | 'you'>; packs: readonly PackDef[];
	send(msg: object): boolean;
	drawing: ModDrawing; hud: ModHudSink; toast(text: string, opts?: { merge?: string }): void;
	give(item: string, count: number, hotbar: boolean): boolean;       // main.ts: inventory + hotbar + autosave
	regrantTreasure(): void;                                            // applyTreasureGrant (idempotent)
	research(): string[]; nowMs(): number;
};
export class MpModLink {
	constructor(deps: LinkDeps);
	setSwitch(on: boolean): void;            // stores it, sends `mod-up state` (at most 4 a second), builds or clears the drawings
	setAway(away: boolean): void;            // tab hidden, Esc open, play-time freeze, or no connection
	onMods(mods: string[]): void;  onHost(up: boolean): void;  onReset(): void;
	onFrame(m: ModMsg): void;                // ignored while the switch is off or the pack is not in welcome.mods; strict decode
	onKingdomGone(owner: string, youKey: string): void;        // re-grants on its own kingdom-gone
	onRemoteEdit(by: number): { swing: boolean; sound: boolean };   // by === 0: false, false
	sendCraft(recipe: string, kind: CraftKind): void;
	update(dtMs: number): void;              // draws one tick behind: interpolates between the two latest ticks (a snap above 8 blocks stays)
	hostLine(): string | null;               // "The siege is sleeping. Ask a parent to wake it up." or null
	debugState(): { mobs: number; hud: string[]; markers: string[]; on: boolean; hostUp: boolean | null; lastN: number };
	dispose(): void;
}
export function buildMpLink(deps: LinkDeps): MpModLink | null;   // null unless deps.welcome.mods lists a pack in deps.packs; builds nothing otherwise
```
- Rules: `n` of a frame stamps the `mm` events; the link keeps the two latest ticks of each mob and draws 100 ms behind. A mob id map host id → renderer id. `mk` events feed `modMarkers` (not the minimap). `hl hb hc to gv lo` apply only to the link's own player (the host sets `to`). A broken event is skipped.
- [ ] **Step 1: Write the failing test.**

```ts
import { describe, it, expect } from 'vitest';
import { MpModLink, buildMpLink } from './mp-link';

const spawn = (id = 1, n = 1) => ({ t: 'mod' as const, mod: 'siege', n, ev: [['ms', id, 'zombie', 10, 64, 10, 0, null]] });

// linkRig(opts) is defined at the top of this file: it builds an MpModLink over spy ports and returns
// { link, deps, sent, spawned, cleared, toasts, given, regrants, poseOf(id), listeners() }.
describe('MpModLink', () => {
	it('draws nothing and keeps no mob while the player switch is off', () => {
		const r = linkRig({ on: false });
		r.link.onFrame(spawn());
		expect(r.spawned).toEqual([]);
		expect(r.link.debugState().mobs).toBe(0);
	});
	it('ignores a pack the world does not list', () => {
		const r = linkRig({ on: true, mods: [] });          // welcome.mods = []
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
	it('draws one tick behind: halfway between ticks 1 and 2 after 100 ms', () => {
		const r = linkRig({ on: true });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 1, ev: [['ms', 1, 'zombie', 0, 64, 0, 0, null]] });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 2, ev: [['mm', 1, 4, 64, 0, 0]] });
		r.link.update(100);
		expect(r.poseOf(1).x).toBeCloseTo(0, 5);     // still at tick 1 (one tick behind)
		r.link.update(50);
		expect(r.poseOf(1).x).toBeCloseTo(2, 1);     // halfway to tick 2
	});
	it('builds nothing when welcome.mods is []', () => {
		const r = linkRig({ on: true, mods: [] });
		expect(buildMpLink(r.deps)).toBeNull();
		expect(r.listeners()).toBe(0);
	});
});
```
  `linkRig` lives in the test file (a helper file with no test fails vitest); the perf test repeats the 20-line rig. Cases to add: unknown event code and a malformed event do not throw; `by: 0` edit gives no swing and no sound; the `fresh` state is sent after `welcome` and at most 4 a second after changes.
- [ ] **Step 2: Run red. Step 3: Implement. Step 4: Run green** and the perf test: 100 frames of 20 `mm` events cost 0.5 ms or less per frame (process CPU time).
- [ ] **Step 5: Commit.** `feat(siege-mp): MpModLink decode, draw, baseline, interpolation (C3a.2)`.

---

### Task C3a.3: Wiring: packs on, extras, away, status, oracle

**Files:** Modify `src/mods/registry.ts` (+ test), `src/net/mp-client.ts` (+ test; the `FATAL` entry came with C0.1), `src/net/mp-sync.ts` (+ test), `src/main.ts`, `src/ui/inventory.ts` (+ test).

**Interfaces:**
- Produces:

```ts
// registry.ts
export function mpActivePacks(welcomeMods: readonly string[] | undefined, extrasMods: { on: string[] } | undefined, packs?: readonly PackDef[]): string[];   // packs this client knows, listed by the world, and switched on by the player; [] when welcome.mods is absent (old server)
// mp-sync.ts: the extras the client sends carry `research` (array of ids) and `mods: { on: string[] }`; an old stash without them still parses.
// main.ts (multiplayer only): build the link when buildMpLink() is non-null; route `mod`, `mods`, `mod-host`, `mod-reset` frames; `Inventory.setPacks(mpActivePacks(...))`; setAway(true) on visibilitychange hidden, Esc open, play-time freeze, connection lost;
//   `mod-up craft` after applyCraft; remote edits with by === 0 skip the friend-swing animation and sound; DEV only: window.__mc.modLink = { state: () => link.debugState() }.
```
- Zero cost: with `welcome.mods` empty or no known pack, `main.ts` creates no `MpModLink`, no listener, no DOM node (a counter test in `mp-link.test.ts` pins it; the e2e M1 checks the page).
- [ ] **Steps:** failing tests first (`registry.test.ts` for `mpActivePacks`, `mp-sync.test.ts` for extras `research`/`mods` round trip and an old stash, `inventory.test.ts` for `setPacks`); implement; run `npm test` (all three projects) and `npm run typecheck`; run the headless `perf:bench`; a fresh reviewer applies MC3a-1 to MC3a-10. Commit `feat(siege-mp): browser wiring, packs on, extras, away, oracle (C3a.3)`.

---

# Wave 1 merge, the smoke test (worktree `mobs-c4a`)

### Task W1.M: Merge and gate G1 (coordinator, in the `mobs` worktree)

- [ ] **Step 1: Check the no-overlap proof.** For each of `mobs-c1`, `mobs-c2a`, `mobs-c2b`, `mobs-c3a` run `git diff --name-only mobs...<branch>` and compare with the slice's rows. A path outside its rows blocks the merge.
- [ ] **Step 2: Check that every slice shows its mutation table** in `/tmp/claude-1000/mods-wave-log.md` (all red) and that no C0 file changed (contract freeze). A contract fix goes through `mobs-c0` first.
- [ ] **Step 3: Merge** in this order, one at a time, with `git merge --no-ff <branch>`: `mobs-c1`, `mobs-c2a`, `mobs-c2b`, `mobs-c3a`. Run `npm run typecheck` after each merge.
- [ ] **Step 4: Run gate G1** (`wave-gate-c.sh`, all items, 6c hard). Fix on the slice branch, merge again, run the gate again.
- [ ] **Step 5: Cut `mobs-c4a`** from `mobs`.

### Task C4a: `smoke:modhost`, the round-trip property, the host simulation

**Files:** Create `scripts/modhost-smoke.ts`, `scripts/lib/mp-harness.ts`, `packages/minicraft-bot/test/roundtrip.test.ts`, `packages/minicraft-bot/test/node-host.sim.test.ts`. Modify root `package.json` (`"smoke:modhost": "tsx scripts/modhost-smoke.ts"`).

**Interfaces:**
- Consumes: `ModClient` (C2a.2), `createNodeHost`, `MpModLink` (C3a.2), `decodeFrames`, the built `dist-modhost/modhost.mjs`, `makeMpSim`-style helpers.
- Produces (`scripts/lib/mp-harness.ts`, also used by C4b and by the playtest agents):

```ts
export function assertSafePort(port: number): void;                       // throws for 8080, 7777, 5173-5175 and anything below 1024
export async function freePort(): Promise<number>;                        // never 5173-5175, 7777, 8080
export function buildMcserver(scratch: string): string;                   // go build into scratch; returns the path
export function startMcserver(o: { bin: string; port: number; dbDir: string; token: string; modToken: string; minClient?: number }): ChildProcess;   // 127.0.0.1 only
export function startModhost(o: { bundle: string; server: string; modToken: string; tuningFile?: string; testServer?: boolean }): ChildProcess;
export function stopPort(port: number): void;                             // fuser -k <port>/tcp, only for a port this process started
export async function startVite(port: number, env: Record<string, string>, scratch: string): Promise<void>;
export function stopChild(c: ChildProcess, signal?: NodeJS.Signals): Promise<void>;   // by handle; SIGTERM unless told
```

**Tests (C4a) and the build each is red on**

| Test | Proves | Red on |
|---|---|---|
| `roundtrip.test.ts` | host output decoded by the real link equals the fake host's `rec` | an encoder that sends `mm` before its `ms`; a link that drops `sd` with `to` |
| `node-host.sim.test.ts` | two owners play on the node host; separate crack groups; tick p95 at most 8 ms | a `NodePort` that sends A's HUD row without `to` |
| `smoke:modhost` | the real Go server and the real `ModClient` agree on hello, snapshot, edit rule, `mod`, `mod-lose`, `mod-reset`, 4010; the built bundle joins | a `ModClient` that sends a wrong `hello` field |

**Mutations for the C4a reviewers:** MC4a-1 `ModClient` sends `id` instead of `bid` (smoke step 4); MC4a-2 `splitEvents` reverses event order (round trip); MC4a-3 `NodePort` drops `to` from a `hl` frame (sim and round trip); MC4a-4 the host bundle reads no `MC_MOD_TOKEN` (smoke step 9).

- [ ] **Step 1: Write the failing tests.**
  - `roundtrip.test.ts`: a seeded random sequence of 300 calls (spawn, move, hurt, remove, shot, puff, blast, cracks, marker, hud line and bar, toast, sound, give) runs on the node host over `createLoopback()` and on `createFakeHost({ multi: true })`. The frames of the loopback go through the real `MpModLink` whose drawing ports are the recorder ports. The two `rec` objects are equal after mob-id normalisation. Red on an encoder that sends `mm` before its `ms`, and on a link that drops `sd` with `to`.
  - `node-host.sim.test.ts`: real siege rules over `createNodeHost` and a scripted server, two owners (the C2b helper idea). Both waves run, A's crack group and B's are separate, and the wall time per `HostCore.tick` has p95 of 8 ms or less over the steps that ran a search (process CPU time).
- [ ] **Step 2: Run red** (modules missing or the smoke script absent).
- [ ] **Step 3: Write `scripts/modhost-smoke.ts`.** Steps, each an `ok`/`FAIL` line like `siege-e2e.ts` (`check(ok, what)`; exit 1 on a failure):
  1. Build `mcserver` into `$MODS_E2E_SCRATCH`, start it on a free port with a temp database, `-token e2e`, and `MC_MOD_TOKEN=e2e-mod` in its environment.
  2. `POST /worlds` (player token) then `PUT /worlds/{uuid}/mods {"mods":["siege"]}`. Check the row lists `siege`.
  3. A scripted human: a raw Node `WebSocket` with `hello { ver: 4, name: 'Noah' }` (not `BotClient`: a bot gets no `mod` frames). It sends `mod-up state { on: true, away: false, research: [], fresh: true }`.
  4. `ModClient.listWorlds()` lists the world with `humans: 1`. `connect(uuid)`: the welcome has `you: 0`, the snapshot arrives, `welcome.mods` is `['siege']`.
  5. A pack-to-pack edit (the test seeds one cell of id 1108 by a human edit first) is echoed with `by: 0` to the human. A non-pack edit gets a `deny`.
  6. The host sends a `mod` frame with `to` set; the human gets it. Without `to` it also reaches the human.
  7. The human places a Treasure Block; `mod-lose` for it: the human sees `kingdom-gone`, then edits, then a `mod` frame holding `lo`; the host gets `mod-ack { ok: true }`.
  8. The host closes its socket: the human gets `mod-reset`. A second `connect` after the human left gets close 4010.
  9. The built `dist-modhost/modhost.mjs` runs against this server with `MC_MOD_TOKEN=e2e-mod --test-server`: its log shows it joined the world within 10 s, and the human's `mod-up on` shows as a roster line. Stop it with SIGTERM by handle; exit code 0.
  The script stops its children by handle and by port, runs `npm run build-atlas` at the end, and prints `ALL PASS`.
- [ ] **Step 4: Run green.** `MODS_E2E_SCRATCH=/tmp/claude-1000/smoke-c4a npm run smoke:modhost` (needs `npm run build:modhost` first). It is the first meeting of the real Go server and the real TS client: record every mismatch in the wave log. A mismatch in the contract goes through the contract freeze rule.
- [ ] **Step 5: Smoke mutation.** Make `ModClient` send `bid` under the name `id` (a wrong hello field): the smoke must go red at step 4. Restore.
- [ ] **Step 6: Commit and merge.** `feat(siege-mp): smoke:modhost, round-trip property, host simulation (C4a)`. The coordinator merges `mobs-c4a` into `mobs` and runs gate G1 once more (item 7d is now hard).

---

# Wave 2: the menus and the first playtest (worktree `mobs-c3b`)

**Worktree:** `../mobs-c3b`, branch `mobs-c3b`, cut from `mobs` after C4a. **Group:** serial after the smoke. **Files:** the C3b row.

**Tests (C3b) and the build each is red on**

| Test | Proves | Red on |
|---|---|---|
| `src/ui/mp-mods-menu.test.ts` | the Esc entry shows only in a world that lists a known pack; the switch starts OFF and stays OFF for a joiner; the Parents list and switch (also under a plan); the host line only after the 15 s rule; the two toasts; string lint (12 words, ban list) | a switch that starts ON |
| `src/net/mp-api.test.ts` | `setWorldMods` sends `PUT /worlds/{uuid}/mods` with the player token and `{mods}`; `listWorlds` rows keep `mods` | a PUT with the mod token |
| `src/game/solo-treasure.test.ts` + a new `mp-treasure.test.ts` | the re-grant is idempotent; a lost `lo` or a reload costs nothing; the placed toast and the siege hint are one toast | a re-grant that gives a second block |
| `pause-menu.test.ts` (existing) | the solo entry name "Treasure Siege" and the id `pause-mods` stay | a renamed element id |

**Mutations for the C3b reviewers**

| # | Mutation | Test that must go red |
|---|---|---|
| MC3b-1 | `switchDefault` returns true | `mp-mods-menu.test.ts` |
| MC3b-2 | the Esc entry shows for an unknown pack name | `mp-mods-menu.test.ts` |
| MC3b-3 | the sleeping line shows at once (no 15 s rule) | `mp-mods-menu.test.ts` |
| MC3b-4 | the Parents PUT uses `POST` | `mp-api.test.ts` |
| MC3b-5 | the re-grant adds a block when the bar already holds one | `mp-treasure.test.ts` |
| MC3b-6 | the Parents panel skips the PIN gate | `mp-mods-menu.test.ts` |
| MC3b-7 | a string over 12 words | the string lint |

### Task C3b.1: Treasure re-grant and the lost toast in multiplayer

**Files:** Modify `src/game/treasure-grant.ts` (+ test), `src/main.ts`. Create `src/game/mp-treasure.test.ts`.
**Interfaces:** the spec calls the function `applyTreasureGrant`; today it is `treasureGrant(inv, store, ownsInFlight)` plus `grantSoloTreasure`. C3b.1 exposes one idempotent entry `applyTreasureGrant(inv: Inventory, store: KingdomStore, ownsInFlight: boolean): { changed: boolean; count: number | null }` (rename or wrapper; keep the old names exported if a test uses them). `main.ts` calls it on the `lo` event and on its own `kingdom-gone`. The engine toast carries the note (`lostText(onBar, key, note)`). The treasure-placed toast and the siege hint are one toast.
- [ ] **Steps:** failing test (a call twice leaves exactly one block; an own `kingdom-gone` with the block already on the bar changes nothing; `lo` with a note shows the note once; a reload between `mod-lose` and the ack still ends with one block, from the saved extras plus the re-grant); implement; run `npx vitest run src/game src/mods`; commit `feat(siege-mp): idempotent treasure re-grant and the lost toast (C3b.1)`.

### Task C3b.2: The Esc panel and the host status toasts

**Files:** Modify `src/ui/pause-menu.ts`, `src/ui/mods-panel.ts` (+ tests), `src/main.ts`. Create `src/ui/mp-mods-menu.test.ts`.
**Interfaces:** the Esc entry is named from the pack label ("Treasure Siege") and shows only in a world whose `welcome.mods` lists a pack this client knows. Its panel has the switch (OFF at first), the blurb and the host line. The switch value lives in `extras.mods.on` and is sent by `MpModLink.setSwitch`. Toasts (strings in `src/mods/mp-text.ts`): `mod-host { up: false }` shows "The siege is sleeping."; `up: true` shows "The siege is awake again."; both go only to players whose switch is on. The panel line (`MpModLink.hostLine()`) reads "The siege is sleeping. Ask a parent to wake it up." and shows only after the 15 s rule (the server's `hosts` and `mod-host` carry the rule; the client shows the line when `hosts` lacks the mod or after `up: false`). Every string has 12 words or fewer and passes the ban list.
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
	it('the sleeping line shows after up:false and not at a session start with a seen host', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: { mods: { on: ['siege'] } } });
		expect(m.hostLine()).toBeNull();
		m.hostFrame(false);
		expect(m.hostLine()).toBe('The siege is sleeping. Ask a parent to wake it up.');
		expect(m.toasts()).toEqual(['The siege is sleeping.']);
		m.hostFrame(true);
		expect(m.toasts().at(-1)).toBe('The siege is awake again.');
	});
	it('a player whose switch is off gets neither toast', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: {} });
		m.hostFrame(false);
		expect(m.toasts()).toEqual([]);
	});
});
```
  `mountEsc` is a helper in the test file over the pure parts of `pause-menu.ts`/`mods-panel.ts` and a spy `MpModLink`.
- [ ] **Steps 2-4:** red, implement, green (`npx vitest run src/ui src/mods`). **Step 5:** commit `feat(siege-mp): Esc panel, player switch, host status (C3b.2)`.

### Task C3b.3: The Parents panel

**Files:** Modify `src/ui/menu.ts` (`renderParentsBody`, `renderPlanParents`) (+ test), `src/net/mp-api.ts` (+ test).
**Interfaces:**

```ts
// mp-api.ts
class MpApi { setWorldMods(uuid: string, mods: string[], timeoutMs?: number): Promise<MpWorldRow>; }   // PUT /worlds/{uuid}/mods, player token, body {"mods": [...]}; the row it returns holds `mods`
```
The Parents card asks for the PIN when one is set (as today). Its body gets a panel "Treasure Siege": one switch per world from `GET /worlds` (row `mods`); a change calls `setWorldMods` and shows the state from the answer; when the site has no multiplayer address or the server is asleep it shows "The multiplayer server is sleeping." and no list. Under a schedule, `renderPlanParents` shows the same panel, so a parent can switch a locked world.
- [ ] **Steps:** failing tests (fetch mock: list shows the worlds; a switch change sends the exact PUT and updates from the answer; asleep shows the sleeping text and no list; the same under `renderPlanParents`; the PIN gate is unchanged); implement; `npm test`; commit `feat(siege-mp): Parents panel with the world switch (C3b.3)`.

### Gate G2 and playtest 1

- [ ] **G2:** run `wave-gate-c.sh` (all items except 7e). A fresh reviewer applies MC3b-1 to MC3b-7.
- [ ] **Playtest 1 (a person reads the screenshots):** the `kid-playtest-lens` agent runs a throwaway headless muted script from `/tmp/claude-1000/pt1/` that reuses `scripts/lib/mp-harness.ts` (own server, own Vite, built host, two browsers). Screenshots: a friend's view of a fight, the owner colours, two gates on the M map, the owner-only HUD, the sleeping line. Findings that are bugs go back to the owning slice as a repair pass (own review and gate).

---

# Wave 3: e2e (worktree `mobs-c4b`)

**Worktree:** `../mobs-c4b`, branch `mobs-c4b`, cut from `mobs` after G2. **Files:** the C4b row.

**Scenarios and the build each is red on** (spec §13.3). The script `scripts/siege-mp-e2e.ts` picks free ports; starts its own `mcserver` (temp database, `MC_TOKEN=e2e`, `MC_MOD_TOKEN=e2e-mod`), its own Vite (`VITE_MINICRAFT_MP_URL` and `VITE_MINICRAFT_MP_TOKEN` pointing at that local server, the API URL blank), and the built `dist-modhost/modhost.mjs` with `--test-server --tuning-file <json>`. It stops its children by handle with SIGTERM (M5 uses SIGKILL on its own test host, by handle). It never uses `pkill` or a port kill on a process it did not start. Two headless Chromium browsers start with `--mute-audio`. Every page aborts any request not to localhost, and such a request fails the run. It needs `MODS_E2E_SCRATCH`. It never reads `~/minicraft-mp`. Oracles: `window.__mc.modLink.state()` (drawn mob count, HUD rows, markers, link state).

| Scenario | Proves | Red on |
|---|---|---|
| M1 baseline | a world with the switch off: only the empty arrays of R4, no menu entry, no `MpModLink`; the existing `e2e:mp` passes | a server that sends mod content when off |
| M2 two players | both switch on, place treasures, craft, place defences; A's wave: both draw the mobs in A's colour; B's turret hurts A's mob; A gets the drop and toast, B does not; A's HUD shows the wave, B's does not; the heartbeat RSS is under 250 MB | HUD broadcast |
| M3 soft fall | A with no defence: the block returns to A's bar; the kingdom ends; B can build in the crater; A can re-place | a kept kingdom |
| M4 hard fall | after a won wave, a hut round the treasure: at most the hemisphere goes; defences stay | a blast that breaks defences |
| M5 host death | SIGKILL the test host: both browsers clear mobs and HUD within 1 s; after 15 s both show the sleeping toast; building works; a restart brings `idle` waves and the awake toast; a clean SIGTERM clears the same way | stale mobs |
| M6 reload mid-wave | A reloads: the baseline restores mobs and HUD; the wave goes on | no baseline |
| M7 old client | a raw hello with `ver: 3` is refused 4004 in a world with the switch on; admitted after the switch goes off | a missing gate |
| M8 caps | two waves at once; a third waits with the new line; 20 mobs in total | per-player caps |
| M9 Parents | the Parents panel lists the world and flips it; both browsers show or hide the Esc entry; a friend who joins has the switch OFF | a switch that starts ON |

**Mutations for the C4b reviewers** (each makes one scenario red; the reviewer runs only that scenario, `--only M<n>`): MC4b-1 server sends `mod` frames to a world with the switch off (M1); MC4b-2 `NodePort` sends `hl` without `to` (M2); MC4b-3 `MpModLink` ignores `mod-reset` (M5); MC4b-4 baseline skipped on `fresh` (M6); MC4b-5 version gate removed (M7); MC4b-6 `wavesMax` read as 99 (M8); MC4b-7 switch default true (M9); MC4b-8 `mod-lose` keeps the kingdom (M3); MC4b-9 blast radius ignores the hemisphere rule (M4).

### Task C4b.1: Harness, M1 to M4

**Files:** Create `scripts/siege-mp-e2e.ts`. Modify `package.json` (`"e2e:siege-mp": "tsx scripts/siege-mp-e2e.ts"`).
- [ ] **Step 1: Write the harness and M1 to M4.** The script reuses `scripts/lib/mp-harness.ts`. Fast `tuning` goes in the file for `--tuning-file`, inside the clamp ranges of `resolveTuning` (same values as `scripts/siege-e2e.ts`, plus `awayReleaseMs: 30000`). It prints `ok  ...` / `FAIL ...` lines and exits 0, 1 or 2 (2 = a non-localhost request). Each scenario starts a new must-mine world through `POST /worlds` and switches the siege on through the Parents UI in M9 and through `PUT` elsewhere. M2 assertion excerpt:

```ts
const a = await join(browser1, world, 'Noah'), b = await join(browser2, world, 'Ben');
await switchOn(a); await switchOn(b);
await placeTreasure(a); await placeTreasure(b);
await craftAndPlaceTurret(a); await craftAndPlaceTurret(b, { nearOf: a });
await until(() => state(a).mobs > 0 && state(b).mobs > 0, 90_000, 'both pages draw A\'s mobs');
check(state(b).mobs === state(a).mobs, 'the friend draws the same mobs');
check(state(a).hud.some((r) => r.startsWith('wave')), "A's HUD shows the wave");
check(!state(b).hud.some((r) => r.startsWith('wave')), "B's HUD does not show A's wave");
await until(() => dropCount(a, 'bone') > 0, 60_000, "A's mob dies");
check(dropCount(b, 'bone') === 0, 'B gets no drop');
check((await hostRssMb()) < 250, 'host RSS under 250 MB');
```
  `hostRssMb()` waits for a heartbeat line (at most 70 s) and parses `rss=`.
- [ ] **Step 2: Run red** (the script prints FAIL lines or exits 1 before the features exist; every scenario must fail on its mutation).
- [ ] **Step 3: Run green.** `MODS_E2E_SCRATCH=/tmp/claude-1000/e2e-c4b npm run e2e:siege-mp -- --only M1,M2,M3,M4`.
- [ ] **Step 4: Commit.** `test(siege-mp): e2e harness and scenarios M1-M4 (C4b.1)`.

### Task C4b.2: M5 to M9, mutations, gate G3, playtest 2

**Files:** Modify `scripts/siege-mp-e2e.ts`.
- [ ] **Step 1: Add M5 to M9.** M5 sequence: SIGKILL the test host by handle; within 1 s `state(a).mobs === 0 && state(a).hud.length === 0` on both pages; wait 15 s; both pages show the toast text "The siege is sleeping."; a block placed by B still reaches A; start a new host with the same arguments; both pages show "The siege is awake again."; `director` states read `idle`; then SIGTERM the host and check the same clear. M7 uses a raw Node `WebSocket` with `ver: 3` to check close 4004 and `error.min === 4`.
- [ ] **Step 2: Run the whole script three times** (the three runs must all pass; log the flake rate in the wave log). Run each mutation MC4b-1 to MC4b-9 against its scenario; record red.
- [ ] **Step 3: Gate G3** (all items, 7e hard). **Playtest 2:** the `kid-playtest-lens` agent reads screenshots of M2 and M5 (two players, a fight, a host death) and the Esc and Parents panels. Findings go back as repair passes.
- [ ] **Step 4: Commit.** `test(siege-mp): e2e scenarios M5-M9 (C4b.2)`.

---

# Wave 4: docs, canary, rollout script (worktree `mobs-c5`)

**Worktree:** `../mobs-c5`, branch `mobs-c5`, cut from `mobs` after G3. **Files:** the C5 row. C5 ships docs and a script. It does not release anything.

**Tests (C5) and the build each is red on**

| Test | Proves | Red on |
|---|---|---|
| `unit-names.test.ts` | R6: no `minicraft-*` glob, `pkill` or `killall` in new files; only the rollout script names a live unit, by exact name | a new file with `minicraft-*` |
| `dist-check.test.ts` (canary) | the mod canary is in no bundle; the player canary is in the site bundle (positive control); fail closed | a source that reads a `VITE_`-prefixed mod token |
| `rollout-script.test.ts` | step order, `cp -n` backup, token files equal and mode 600, exact unit names, no `pkill`, dry run changes nothing | a script that writes two different tokens |
| `protocol-docs.test.ts` (existing) | the docs tables still match Go and TS after the runbook edits | a doc edit that breaks a table |

**Mutations for the C5 reviewers:** MC5-1 add `pkill -f modhost` to the rollout script; MC5-2 write a different token to `env`; MC5-3 rename the unit file; MC5-4 rename the mod token env variable with the `VITE_` prefix in one source file.

### Task C5.1: Docs, the R6 lint, the siege.md fix

**Files:** Modify `docs/mods.md` (Mod API v3, the roster, the host, `playerStorage`, `zones`), `docs/siege.md` (replace the sentence "a merge ships A and B only: no server step" with the order A and B first, then C with the server steps; add multiplayer rules, tuning keys `awayReleaseMs` and `wavesMax`, and rollback), `docs/multiplayer.md`, `docs/kingdoms.md` (`mod-lose`, the 2 minute reserve), `docs/bots.md` (version 4, `OutdatedClientError`, bots never in the roster), `docs/protocol.md` (rollout appendix only), `server/README.md` (runbook: `MC_MOD_TOKEN`, the `mcmod-siege` unit, logs, rollback a to d), project `CLAUDE.md` (repo layout and status line). Create `src/mods/unit-names.test.ts`.
- [ ] **Step 1: Write the failing lint test.**

```ts
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

const NEW_FILES = ['server/systemd/mcmod-siege.service', 'server/scripts/siege-mp-rollout.sh', 'server/scripts/compat-check.sh', 'scripts/modhost.ts', 'scripts/modhost-smoke.ts', 'scripts/siege-mp-e2e.ts', 'scripts/lib/mp-harness.ts'];

describe('R6: unit names', () => {
	it('no new file uses a minicraft-* glob, pkill or killall', () => {
		for (const f of NEW_FILES) {
			const text = readFileSync(f, 'utf8');
			expect(text, f).not.toMatch(/minicraft-[*?[]/);
			expect(text, f).not.toMatch(/\b(pkill|killall)\b/);
		}
	});
	it('only the rollout script names a live unit', () => {
		for (const f of NEW_FILES.filter((x) => !x.endsWith('siege-mp-rollout.sh'))) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\bminicraft-(server|tunnel)\b/);
	});
	it('the rollout script names a live unit only by exact name', () => {
		const text = readFileSync('server/scripts/siege-mp-rollout.sh', 'utf8');
		for (const m of text.matchAll(/\bminicraft-([a-z]+)\b/g)) expect(['server', 'tunnel', 'mp'], m[0]).toContain(m[1]);
	});
	it('the new unit is named mcmod-siege and has no After= or Requires=', () => {
		expect(readdirSync('server/systemd')).toContain('mcmod-siege.service');
		expect(readFileSync('server/systemd/mcmod-siege.service', 'utf8')).not.toMatch(/^(After|Requires)=/m);
	});
});
```
- [ ] **Steps 2-4:** red (files missing the docs/lint targets), write the docs in ASD-STE100, green (`npx vitest run src/mods src/net/protocol-docs.test.ts`). **Step 5:** commit `docs(siege-mp): runbook, Mod API v3, R6 lint (C5.1)`.

### Task C5.2: Canary check in `check-dist`

**Files:** Modify `scripts/check-dist.ts` (+ `src/mods/dist-check.test.ts`).
**Interfaces:** `scripts/check-dist.ts --canary` builds the site and the SDK and the host bundle into temp folders with `VITE_MINICRAFT_MP_TOKEN=player-canary` and `MC_MOD_TOKEN=mod-canary-7f3a` in the environment, then searches every text file (js, mjs, map, json, html) of the three outputs. The player canary must be found in the site bundle (the positive control: it proves the build inlines values and the search works). The mod canary must be found in none of the three. `dist-modhost/modhost.mjs` must exist, hold the label "Treasure Siege", and hold no `probe_`. The check fails closed: a missing folder is an error.
- [ ] **Steps:** failing tests in `dist-check.test.ts` on temp folders (a folder holding `mod-canary-7f3a` reports it; a site folder lacking `player-canary` reports "positive control missing"; a missing `dist-modhost` reports fail-closed); implement; run `npx tsx scripts/check-dist.ts --canary` on the real build; mutation: change one source line to read `import.meta.env.VITE_MINICRAFT_MOD_TOKEN` and rename the env variable with the prefix: the canary check must go red. Commit `feat(siege-mp): canary check in check-dist (C5.2)`.

### Task C5.3: The rollout script, its test, and the final verification

**Files:** Create `server/scripts/siege-mp-rollout.sh`, `src/mods/rollout-script.test.ts`.
The script does spec §15 steps 1 to 9 and prints OK or stops at each. Julien runs it. This plan only writes it and tests it against stubs.

```bash
#!/usr/bin/env bash
# Server side of the multiplayer siege rollout (spec C section 15, steps 1-9). Julien runs it by hand,
# from a clean worktree of the exact merge commit. Tests and agents run it only with ROLLOUT_HOME set to a temp folder
# and stub programs first in PATH. Options: --dry-run prints each command and runs nothing.
set -euo pipefail
HOME_DIR="${ROLLOUT_HOME:-$HOME}"
MP="$HOME_DIR/minicraft-mp"
GO="${GO:-$HOME_DIR/.local/go/bin/go}"
DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1
step() { printf '== %s\n' "$*"; }
ok()   { printf 'OK %s\n' "$*"; }
run()  { if [ "$DRY" = 1 ]; then printf 'DRY %s\n' "$*"; else "$@"; fi; }

step "1 checks"
if [ "${ROLLOUT_SKIP_CHECKS:-0}" != 1 ]; then
	( cd server && run "$GO" test -race ./... )
	run npm test; run npm run test:bot; run npm run bots:test
	run npm run e2e:mp; run npm run e2e:siege; run npm run e2e:siege-mp
	run npx tsx scripts/gen-server-catalog.ts --check
fi
ok checks
step "2 keep the live binary"; run cp -n "$MP/mcserver" "$MP/mcserver.bak-premods"; ok backup
step "3 build the new binary and rename it into place"
( cd server && run "$GO" build -o "$MP/mcserver.new" ./cmd/mcserver ); run mv -f "$MP/mcserver.new" "$MP/mcserver"; ok binary
step "4 make the mod token"
umask 077
TOKEN="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
printf '%s' "$TOKEN" > "$MP/mod-token"
{ grep -v '^MC_MOD_TOKEN=' "$MP/env" 2>/dev/null || true; printf 'MC_MOD_TOKEN=%s\n' "$TOKEN"; } > "$MP/env.new"
mv -f "$MP/env.new" "$MP/env"
step "5 the two files hold the same token"
[ "$(cat "$MP/mod-token")" = "$(sed -n 's/^MC_MOD_TOKEN=//p' "$MP/env")" ] || { echo "FAIL: the token files differ" >&2; exit 1; }
ok "tokens match"
step "6 restart the server by its exact name (MC_MIN_CLIENT stays 3)"; run systemctl --user restart minicraft-server; ok restart
step "7 build the host and copy it"; run npm run build:modhost; run cp dist-modhost/modhost.mjs "$MP/modhost.mjs"; ok modhost
step "8 install and start the unit"
mkdir -p "$HOME_DIR/.config/systemd/user"
run cp server/systemd/mcmod-siege.service "$HOME_DIR/.config/systemd/user/mcmod-siege.service"
run systemctl --user daemon-reload; run systemctl --user enable --now mcmod-siege; ok unit
step "9 status"; run systemctl --user status mcmod-siege --no-pager || true; ok done
```
- [ ] **Step 1: Write the failing test `src/mods/rollout-script.test.ts`.** It copies the script to a temp folder, builds a fake `ROLLOUT_HOME` (with `minicraft-mp/mcserver` and an `env` holding `MC_TOKEN=x`), puts stub `go`, `npm`, `npx`, `systemctl` first in `PATH` (each appends its arguments to a log file and exits 0; the `go` stub creates the `-o` output file), sets `ROLLOUT_SKIP_CHECKS=1`, and runs `bash server/scripts/siege-mp-rollout.sh`. Assertions: exit 0; the log shows the steps in order (backup, build, token, restart of `minicraft-server`, build:modhost, enable of `mcmod-siege`); `mcserver.bak-premods` exists and a second run does not overwrite it (`cp -n`); `mod-token` has mode 600 and equals the `MC_MOD_TOKEN=` line; the `env` file still holds `MC_TOKEN=x`; no stub log line holds `pkill`, `killall` or a glob; `systemctl` was called only with `--user` and the exact names `minicraft-server` and `mcmod-siege`; a mutated script that writes different tokens makes the script exit 1 at step 5 (the test changes one `printf` in a temp copy and expects exit 1). A `--dry-run` case checks that no file under `ROLLOUT_HOME` changes.
- [ ] **Step 2: Run red** (script missing). **Step 3: Write the script.** **Step 4: Run green.** Run `bash -n server/scripts/siege-mp-rollout.sh`. The real script is never run here.
- [ ] **Step 5: Final verification (superpowers:verification-before-completion).** On a fresh clone of the final `mobs` tip: `npm ci` (root, `api`, `bots`), `npm run build-atlas`, then gate G4 (all items, e2e ×3, `smoke:modhost`, `check-dist --canary`, headless `perf:bench` and `funnel-bench` within limits), `git status` clean. Two fresh independent reviewers (rules and gameplay with the engine view; server, protocol and ops with the rollout view) run the mutations of every slice and the review focus list. One fix pass, then gate G4 again. A last `kid-playtest-lens` sign-off with screenshots.
- [ ] **Step 6: Commit.** `feat(siege-mp): rollout script, docs, final verification (C5.3)`.

---

# Release is NOT part of this plan

The plan ends at a verified `mobs` branch (or `staging`, if the coordinator merged `mobs` there) that holds:
- all C slices, merged and gated (G4 green on a fresh clone);
- `server/scripts/siege-mp-rollout.sh`, tested against stubs only;
- the docs and the runbook (`server/README.md`, `docs/siege.md`, `docs/protocol.md` appendix).

The rollout of spec §15 needs Julien's go-ahead for each step. No agent does any of these: copy a binary to `~/minicraft-mp`, create or read `mod-token`, restart `minicraft-server`, install or start `mcmod-siege`, deploy the site, run `./deploy.sh`, switch a world on in Parents, back up the family world, tell the friend's family, push, or merge to a remote. A and B ship first, by the steps in `docs/siege.md`. Q1 to Q7 of §18 keep their defaults until he answers. Julien runs the script from a clean worktree of the exact merge commit. Rollback order: (a) switch the world off in Parents, (b) stop `mcmod-siege`, then (c) the old binary or (d) the old `index.html` with a purge of `/minicraft/`.

---

# Self-review

## Spec coverage

| Spec section | Where it is built or tested |
|---|---|
| §1 Terms | docs C5.1; names in C0.1 |
| §2 R1 waves per player, only while he plays | C2a.5 (roster, away), C2b.4 (away release), M2 |
| R2 research per player | C0.1 (`ExtrasData.research`), C3a.3, C2a.5 (state) |
| R3 host down: no wave, building unaffected | C2a.5, C3a.2, M5 |
| R4 switch off: unchanged | C0.1 (`mods: []`), C1.2, C3a.3 (zero cost), M1 |
| R5 mobs never hurt players | unchanged (no new code) |
| R6 `mcmod-siege`, no `minicraft-*` glob | C2a.6, C5.1 lint, C5.3 |
| R7 one rules code base | C2a.4 suites, C2b, C4a round trip |
| R8 never break saves | C1.2 (tables), C1.7 `TestSchemaCompat`, C0.1 |
| §2 "In C" and "Not in C" | the file map; no B.2 content, no digger rule, no cloud host |
| §3 C1 rules in host | C2a.4, C1.3 (relay only) |
| C2 roster-aware rules | C0.4, C0.5, C2b |
| C3 role from token | C1.1 |
| C4 mod is not a player | C1.1 `TestModInvisible` |
| C5 edit only own pack blocks | C1.3 `TestModEditRules` |
| C6 `mod-lose` | C1.5, C2a.4 |
| C7 storage scopes, `playerStorage` | C0.4, C0.5, C1.6 |
| C8 who owns what | C0.1, C3a.3, C2a.5 |
| C9 two switches | C1.2, C3b.2, C3b.3 |
| C10 version gate on enabled row | C1.2 `TestVersionGate`, M7 |
| C11 additive wire | C0.1 |
| C12 one `mod` frame per tick, 0.01 rounding | C0.2, C2a.4 |
| C13 server relays `ev` unread | C1.4 |
| C14 host allocates ids, baseline, `mod-reset` | C2a.3, C2a.5, C1.4, C3a.2 |
| C15 draw one tick behind | C3a.2 |
| C16 poll every 3 s, leave 30 s | C2a.5 |
| C17 `127.0.0.1:8080`, built bundle | C2a.6, C5.3 |
| C18 after any close go back to poll | C2a.5 |
| C19 light-free window | C2a.1 |
| C20 `inferKind`, own writes tagged | C0.4, C2a.3 |
| C21 roster = online humans, switch on | C2a.5 |
| C22 world caps | C2b.4, M8 |
| C23 roster id, 15 s record | C2a.5 |
| C24 audiences | C0.2, C2a.4, C3a.2, M2 |
| C25 exit code 3 | C2a.5, C2a.6 |
| C26 `multiplayer: true` and Go table | C0.3 |
| C27 SDK holds the host | C2a |
| C28 `--tuning-file` | C2a.6, C4b |
| C29 owner-aware shared parts | C2b.2 |
| C30 gate site, colour | C2b.4, C3a.1 |
| C31 Esc counts as away; 180 s release | C3a.3, C2b.4 |
| C32 host seen rule | C1.4, C3b.2 |
| C33 Parents list | C3b.3 |
| C34 reserve | C1.5 |
| C35 effects wait for the ack | C2a.4 |
| C36 operations explicit | C2a.6 |
| §4.2 Go `mod` role, edit rule, relay table | C1.1, C1.3, C1.4 |
| §4.3 world switch, Parents, player switch | C1.2, C3b.2, C3b.3 |
| §4.4 storage | C1.6, C0.5, C2a.5 (onLeave order) |
| §4.5 kingdoms and the treasure | C1.5, C2a.4, C3b.1 |
| §5 wire, back-compat table | C0.1, C0.2, C1.2, M7 |
| §6 Mod API v3 | C0.4, C0.5, C0.6 |
| §7.1 parts | C2a.1 to C2a.6 |
| §7.2 third implementation | C2a.4 |
| §7.3 tick source | C2a.5 |
| §7.4 window | C2a.1 |
| §7.5 players, grace, baseline | C2a.5 |
| §7.6 runner, restart | C2a.5, C2a.6 |
| §7.7 operations | C2a.6, C5.3 |
| §8 browser | C3a.1 to C3a.3, C3b.1 to C3b.3 |
| §9 rule changes | C2b.1 to C2b.4 |
| §10 persistence | C1.2, C1.6, C1.7 |
| §11 security | C1 tests, C5.2 canary, C2a.6 |
| §12 budgets | perf table; C0.2, C1.7, C2a.1, C3a.2, C4a, M2 |
| §13.1, §13.2, §13.3 tests | slice test tables; smoke C4a; e2e C4b |
| §14 slices and order | this plan's waves |
| §15 rollout and rollback | C5.3 script; "Release is NOT part of this plan" |
| §16 accepted limits | docs C5.1 |
| §17 Later | not built (listed as out of scope) |
| §18 Q1 to Q7 | defaults kept; Q7 in C1.2 |

## Type consistency

- `ModLink` (C0.6) is the exact shape `ModClient` implements (C2a.2) and `NodePort` calls (C2a.4): `edit`, `mod`, `set`, `lose`.
- `ModEvent`, `splitEvents`, `encodeFrames`, `decodeEvents` (C0.2) are used by C0.6 `decodeFrames`, C2a.4 `NodePort`, C3a.2 `MpModLink`.
- `ApiPort` per-player verbs (C0.4) are implemented by the fake host (C0.5), `NodePort` (C2a.4) and the browser port (id 0 only).
- `ModPlayer.away`/`color` (C0.4) are read by C2b.4 and set by `HostCore.setAway` (C0.5) and the host runner (C2a.5).
- `ZoneInfo` (C0.4) is produced by the fake host (C0.5) and `NodePort` (from `KingdomStore`), consumed by C2b.3 and C2b.4.
- Go: `proto.LegalIDs`, `proto.KnownPackOf`, `proto.ModPacks` (C0.3) are used by C1.1 to C1.3. `JoinError.Min` (C1.1) is read by `conn.hello` (C1.2).
- `MpModLink.hostLine()` and `debugState()` (C3a.2) are read by C3b.2 and by the oracle in C4b.
- Names that appear in more than one task and match: `playerStorage`, `mpActivePacks`, `createNodeHost`, `ChunkWindows`, `DrawnState`, `createLoopback`, `ModSession`, `MultiRig`, `runRosterSuite`.

## Placeholder scan

No "TBD" or "TODO". Where a task says "the other seven tests", the setups follow in the same task. The Node version in the unit template is a value Julien fixes at install time; C5.1 documents the command that shows it (`command -v node`). The mutation numbers MC0-MC4b are listed per slice.

## Review Focus check

Each of the five lines has a pinning test in its owning task (see the Review Focus section). Line 5 has no e2e scenario; it is pinned by unit tests in C0.5, C2a.1 and C2b.4 only.

---

# Spec ambiguities found while planning (the plan chose a default; the spec is not changed)

| # | Ambiguity | Default in this plan |
|---|---|---|
| A1 | The spec says C slices cut from `staging` after A and B ship, but A and B are on `mobs` and `staging` has no mod code. | Cut from `mobs`; use `staging` instead if A and B reach it first. |
| A2 | `inferKind`: "else `world`" has no stated case. | `world` when old id equals new id, or an id is outside the catalog. |
| A3 | A mod `edit` batch over 2,000 ops: denied or closed? | Close 4003, as for a player. |
| A4 | An id in a gap (1010-1099, or between packs): "denied" or "4003"? | 4003 (not core, not in a known pack range). |
| A5 | The 64 KiB cap is per `mod` frame, but §5 says one broadcast frame per tick. A big crack group could break both. | `splitEvents` splits before 60,000 bytes; normal ticks stay one frame. |
| A6 | Files with no owner in §14: `src/net/mp-api.ts` (the PUT call), `src/mods/loopback.ts`, `src/mods/decode-frames.ts`, `scripts/gen-mod-bandwidth.ts`, `scripts/lib/mp-harness.ts`, `src/net/mp-client.ts` (FATAL set, owned by C3a but §5 asks C0 to add 4010), `packages/minicraft-bot/src/bot-world.ts` (to expose the world), the oracle in `main.ts`, `bots/test` pins. | Assigned in the file map: C0, C0, C0, C0, C4a, C0 (one line), C2a, C3a, none needed (only `typeof` pins). |
| A7 | The round-trip property test ("decoded by the browser link") needs both C2a and C3a code, which are parallel. | It lives in C4a, after the wave-1 merge. |
| A8 | `mod-up` over rate (4 per second, burst 8) or over 1 KiB: drop or close? | Drop; the connection stays open. |
| A9 | `applyTreasureGrant` is named in §4.5 and §8, but the code has `treasureGrant` and `grantSoloTreasure`. | C3b.1 adds the spec name as the one idempotent entry. |
| A10 | `hello.gen` for a mod: the `GET /mod/worlds` row has no gen, and the server checks `Hello.Gen >= world gen`. | A mod join skips the gen check; the host sends the newest gen. |
| A11 | Does the live `minicraft-server` unit read `~/minicraft-mp/env`? Step 4 of §15 assumes it. `server/README.md` says so. | Taken from the README; not checked on the live machine (no agent reads `~/minicraft-mp`). |
| A12 | The `siege` pack gets `multiplayer: true` in C0, but its rules become roster-aware in C2b. | The flag has no effect until a server enables the pack; gate G1 runs the multiplayer sim. |
| A13 | `TestSchemaCompat` pins commit `ff27317`, the current `main`; it must stay in the repository history. | `COMPAT_BASE` overrides it; the script fails if the commit is absent. |
