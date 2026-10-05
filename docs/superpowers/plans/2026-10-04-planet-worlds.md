# Planet Worlds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. This plan is executed as a **Workflow** (Anvil step 4): one implementer agent per task, tasks of a phase in parallel on disjoint files, one review agent per phase.

**Goal:** Worlds with `genVersion >= 3` wrap east–west and look like a small planet when flying high; new worlds use generator v4 with a clean ocean strait at the seam; nothing about existing saves changes.

**Architecture:** Game space stays flat and canonical (x ∈ [0,512)); the wrap lives in `World` (`resolve`, wrap-aware chunk lookups) and every coordinate that leaves the engine is canonical. The renderer works in an unwrapped render space (lap counter, nearest image) and bends every world-space vertex onto a sphere whose radius follows camera height above sea level; a far-land clipmap fed by a whole-world map shows the planet beyond the chunk ring. Generator v4 is v3 plus lattice-aligned seam-band changes; v3 is frozen by a committed fingerprint.

**Tech Stack:** TypeScript, Three.js 0.164.1, Vite, vitest, Playwright (headless), Go 1.x + SQLite (`server/`), Cloud Function (`api/`), bot SDK (`packages/minicraft-bot`), bots (`bots/`).

**Spec:** `docs/superpowers/specs/2026-10-04-planet-worlds-design.md` (revised after gate 1; read it before your task).

**Base:** branch `planet` in worktree `/home/julien/Projects/Minicraft/.claude/worktrees/planet`, rebased on `staging` c4ed8d3 (= `main` bc8e007 + play-log + no-delete, i.e. what is live). The task sections were drafted against bc8e007: in files that staging changed (`src/main.ts`, `src/ui/menu.ts`, `src/net/mp-api.ts`, `server/internal/net/{http.go,net_test.go}`, `api/src/handlers{,.test}.ts`, `scripts/menu-smoke.ts`, `src/ui/mp-menu-model.test.ts`) locate code by function name, not line number. **Never reintroduce a delete path** (world DELETE in site, API or mcserver).

## Global Constraints

- Indentation: tabs, 1 tab = 4 spaces; match surrounding code, comment density and idiom.
- Wrap worlds: `genVersion >= 3` (`worldWraps`). v1/v2 worlds: behaviour byte-for-byte unchanged.
- `wrapX(x) = ((x % 512) + 512) % 512`; `wrapX(-1e-14) === 0`.
- `World.inBounds` stays strict canonical (0 ≤ x < 512) in every world.
- v3 generator output, `spawnV3`, `worldProfile(3)` frozen (G1 fingerprint).
- v4 invariant: v4 == v3 for dSeam ≥ 16; within dSeam < 4: water surface, no ice, level seabed, no `Capture.kind === 2` cells.
- Bend uniforms: `uCurve = 1/R`, `uSquash = 1 − v`, 0 = identity; stable form only; L = 230 (≥ 205); reach error < 0.05 block.
- Ceiling 600 on wrap worlds with far land on; 312 (`height + 56`) otherwise. Vertical boost scaled by how steeply he flies: `1 + (verticalBoost(y) − 1)·iy⁴` (iy⁴ measured: iy² lands a 20° glide at 67 % of the aimed distance); ≈ 12 s straight climb from y 140 to 600 at tier 2; horizontal speed unchanged.
- Graphics row text: "See far away when flying high (slower)". Refusal text: "This world needs a newer game. Ask a grown-up to reload."
- `CLIENT_VERSION = 2`; server `supportedGen = {3, 4}`; gen check in `Registry.Join` before takeover; never refuse a newer hello.
- **Safety:** no `.env.local` in the worktree; every vite/Playwright run uses its own port, a dead local save-API address, and aborts non-localhost requests. Never contact `noah.leap-forward.ca`, `minicraft-server.leap-forward.ca`, the live server, tunnel or `mcbot-*` units. Stop servers with `fuser -k <port>/tcp` only. Headless browsers only.
- **Git:** stage explicit paths only (never `git add -A` / `git add .`); never commit `.claude/agent-memory/` or probe files. In parallel phases implementers do **not** commit — the phase's commit step commits each task's listed files separately with the task's commit message.

## Merge corrections (override the section text where they differ)

1. `isKnownGen` is created in **G1** (knows 1, 2, 3); **G2** extends it to 4 (no second declaration). `worldWraps` is in G1. So A-tasks and B2 depend on G1 only. `NEWEST_GEN_VERSION` stays **3 until G3** (phase 8): no earlier task may assert or hard-code gen 4 for new worlds.
2. `planet-view.ts` lives at `src/engine/world/planet-view.ts` (engine never imports game), as section C says.
3. **C7b** must construct `new PoseBuffer({ wraps: world.wraps })` in `remote-players.ts` and feed the avatar's render-space x to `player-anim` `step()`; C7b depends on **B3**. Add to C7b's remote-players test: a friend crossing x 511.9 → 0.1 is drawn at render x within 1 block of the previous frame.
4. Spec amendments (applied to the spec): v4 **clips** geodes at the seam instead of removing them; on save, player x is **wrapped**; remote avatars and labels are bent but **not squashed**; (gate 2) the strait banks **wander** along z; the vertical boost is scaled by `iy⁴` so diagonals follow his aim; out-of-world **ice tiles draw at every height** (while "See far away" is on); saved/edited chunks are patched into the world map at load so **old builds show from orbit**; new chunk enqueues **pause above eye y ≈ 450 while he is not descending** (a dive streams at once); refusal text changed; the old bundle for test 9 is the **live commit c4ed8d3**.
6. The multiplayer unknown-gen refusal lives **only** in B2 (`MpClient`, fatal 4005 screen); A7 does not edit `main.ts`.
5. `nearImageX(x, ref, wraps)` (A1, `coords.ts`) is `wraps ? x + WRAP_X * Math.round((ref - x) / WRAP_X) : x` (exact); consumed by A-tasks, C3 and C7b.

## Review Focus

The five inputs most likely to bite a player that no section test pinned (each now has a test in the owning task):

1. **Leaving a planet world for a v2 world in the same session** (Quit to Menu → open an old world): the bend must be exactly off (`uCurve = 0`, fog 40/88, far land hidden, ceiling 312). Owner **C7a**: test that `PlanetFrame.setWorld(false, 64)` after a wrap world at y 500 yields `uCurve === 0 && uSquash === 0 && fog.far === 88 && !farLandVisible`.
2. **Switching "See far away…" off while above y 312**: the player must end at y ≤ 312, not stuck in the clamp nor inside a block, and flying keeps working. Owner **C7c**: Player test at y 500 → set ceiling 312 → one update → `y === 312`, `flying` unchanged; the next update with jump held does not exceed 312.
3. **A save made at y 450 opened on a device with the switch off** (ceiling 312): load must place the player at ≤ 312 in air. Owner **C7c**: `sanitizeSpawn([100, 450, 100], 256, { wraps: true, ceiling: 312 })[1] === 312`.
4. **Placing a block while standing on the seam** (player box straddling x = 0): the placement-overlap check must see the player across the seam (no block placed inside the player at x = 511). Owner **A4** (as test code): player at x = 0.1 (box −0.2..0.4), place at x = 511, y = feet → refused; place at x = 510 → allowed.
5. **Multiplayer "near" spawn onto a friend standing across the seam** (friend at x = 511.8, kid's chunk at 0): spawn lands canonical within 3 blocks of the friend (wrapped distance), never at x = 0.5 by clamp. Owner **A6** (`resolveNear` test).

## Execution order (Workflow phases)

Tasks in one phase run in parallel and own disjoint files. A phase starts when every task it depends on is committed. After each phase: one review agent runs the phase's tests, re-runs each task's named "red" breakage on a scratch copy to confirm the instrument fails, reviews the diff against the spec, and reports Critical/Important issues only; fixes loop only on those.

| Phase | Tasks (parallel) | Shared-file notes |
|---|---|---|
| 0 | A0, G1, B1, C1 | B1 = Go server only; C1 = new pure file |
| 1 | A1, G2, A8, C2 | A1: coords/world/raycast; G2: v3/* + generation.ts; A8: api/ |
| 2 | A2, A3, A4, B2, B3, C3, C4, C5 | A4 owns `blast-shapes.ts`, `actions.ts`, `overlay.ts`, `net/mp-sync.ts`; B2 owns `net/protocol.ts`, `net/mp-client.ts` |
| 3 | A5, A6, C6, B4 | A5 (needs A4) owns `loop.ts`, `chunk-scheduler.ts`, `test-loop.ts`; A6 owns `player.ts`, `safe-spawn.ts`, `mp-spawn.ts`, `main.ts` (Minimap call only) |
| 4 | A7, C7a, B5 | A7 owns persistence + `continue-policy.ts`, `apply-save.ts` (no `main.ts`); C7a owns `renderer.ts`, `camera.ts`, `loop.ts` (`tickBody` and the altitude enqueue pause) |
| 5 | C7b, A9 | |
| 6 | C7c | owns `main.ts`, `player.ts`, `renderer.ts` (farLand line), graphics settings (reuses A6's ceiling clamp; no `safe-spawn.ts` edit) |
| 7 | B6, C8 | B6 owns `scripts/mp-e2e.ts`, `scripts/menu-smoke.ts`; C8 owns `main.ts` (`__mc.planetProbe`, `__mc.saveNow`), `scripts/perf-bench.ts`, `package.json` |
| 8 | G3 | switch-on: `NEWEST_GEN_VERSION = 4` — only after A1, A7, B1, B6 |
| 9 | B7, A10 + final verification | B7: `docs/planet.md` (new), `protocol.md`, `multiplayer.md`, `bots.md`, `persistence.md`, `movement.md`, `performance.md`, `server/README.md`; A10: repo-wide raw-coordinate grep audit; then full `npx vitest run`, `npx tsc --noEmit`, `go test ./...` in server/, bots tests, mp e2e incl. E14 re-run on a gen-4 world, picture tests, perf bench; whole-branch review |

`package.json` is touched by A9 (phase 5) and C8 (phase 7) — never in the same phase.

---

# Section A


Covers spec §A1–A4, §A6, §A7 and §7 tests 3–7, 9–11. All paths are relative to the worktree
`/home/julien/Projects/Minicraft/.claude/worktrees/planet`. Tabs for indentation (1 tab = 4 spaces).

**Repaired after gate 2 (2026-10-04).** Every test and every named mutant below was re-run in a throwaway worktree of
`planet` (b32f7b2, on staging c4ed8d3) with G1 stubbed and A1–A7 applied: the full `npx vitest run` (1582 tests,
157 files, api excluded) and `npx tsc --noEmit` were green, and each "Red on …" mutant named in a test comment was
applied and seen to fail. A9 was run headless against the live bundle (c4ed8d3) and the branch.

**Shell note:** this machine's command hook rewrites `grep` to ripgrep, where `\|` and `(` mean something else. The
grep checks in this section are written as `grep -nE 'a|b\('` (valid in both) or use `/usr/bin/grep`.

**Section-wide rules**
- The wrap lives in `World` (and three small helpers in `coords.ts`). Consumers never wrap by hand except where they
  build keys, compare with the player box, or measure distance — each such site is listed in a task below.
- `World.inBounds` stays strict and canonical-only in every world (spec §A1). Sites that must reach across the seam
  switch to `World.resolve`.
- Every test must be able to go red. Each test below names the build that turns it red. Run each new test against the
  unmodified code first (Step "verify red") and paste the failure into the commit message body.
- Stage explicit paths only (`git add <paths>`), never `-A`: reviewers leave probe files in the tree.

**File ownership inside section A** (no two A-tasks edit the same source file, except as noted):

| File | Task |
|---|---|
| `src/engine/world/coords.ts`, `src/engine/world/world.ts`, `src/engine/input/raycast.ts` | A1 |
| `src/engine/world/lighting.ts` | A2 |
| `src/game/liquid-scheduler.ts` | A3 |
| `src/game/blast-shapes.ts`, `src/game/actions.ts`, `src/engine/world/overlay.ts`, `src/net/mp-sync.ts` | A4 |
| `src/game/chunk-scheduler.ts`, `src/game/loop.ts`, `src/game/test-loop.ts` | A5 |
| `src/game/safe-spawn.ts`, `src/game/player.ts`, `src/game/mp-spawn.ts`, `src/audio/game-audio.ts`, `src/ui/minimap.ts`, `src/main.ts` (only the `new Minimap(…)` call, ≈ line 950) | A6 |
| `src/persistence/*` (new `gen-guard.ts`, `save-guard.ts`; `errors.ts`, `dual.ts`, `localStorage.ts`), `src/game/continue-policy.ts`, `src/game/apply-save.ts` | A7 |
| `api/src/handlers.ts` | A8 |
| `scripts/lib/local-only.ts` | A0 |
| `scripts/planet-gen-guard.ts`, `package.json` (one script line) | A9 |
| `src/engine/world/coord-audit.test.ts` | A10 |

`src/main.ts` is touched in section A **only by A6** (the `new Minimap(…)` call). A7 no longer edits it (gate 2: the
multiplayer refusal lives in B2's `MpClient` alone — one path, the fatal 4005 screen).

**Phases (from the plan header, as repaired):** A0 phase 0; A1, A8 phase 1; A2, A3, A4 phase 2; **A5 phase 3, after
A4** (gate 2: its TNT test needs A4's `detonate`; in phase 2 its implementer would have to edit A4's file); A6 phase 3;
A7 phase 4; A9 phase 5; A10 phase 9 (after every section, so its allowlist covers the final tree).

**Shared with other sections:** `src/game/loop.ts` and `src/main.ts` are also edited by section C (render space,
ceiling). A5 and A6 must land before any section-C task that edits those files. `src/game/player.ts` is edited by A6;
section C only *sets* `player.ceiling` (from `main.ts`), it does not edit `player.ts`.

**Produces (for other sections):**
- `coords.ts`: `WRAP_X`, `wrapX`, `wrapCx`, `wrapDeltaX`, `chunkDistX`, `nearImageX(x, ref, wraps)` (new, not in
  INTERFACES.md: the nearest image of `x` to `ref`; section C may use it for render-space placement).
- `World`: `wraps`, `resolve`, `canonX`, `chunkIndexOf(cx, cz): number` (−1 outside; wraps cx on wrap worlds).
- `Player.ceiling: number | null` (null = `skyCeilingY(height)`); `sanitizeSpawn(pos, height, opts?: { wraps?: boolean; ceiling?: number })`.
- `makeLoop` options `genVersion?: number` and `spawn?: [number, number, number]` in `src/game/test-loop.ts`.
- `persistence/gen-guard.ts`: `NEWER_GAME_MESSAGE` (= `'This world needs a newer game. Ask a grown-up to reload.'`),
  `unknownGen(meta)`; `persistence/errors.ts`: `SaveTooNew`; `persistence/save-guard.ts`: `checkSnapshot(save, wraps)`,
  `canonicalPlayer(save, wraps)`.
- `scripts/lib/local-only.ts`: `DEAD_API`, `guardLocalOnly(page, ports)`, `portBusy(port)`, `freePort()`.

**Consumes from section G:** `worldWraps(genVersion: number): boolean` and `isKnownGen(g: unknown)` from
`src/engine/world/generation.ts`. **G1 creates both** (`isKnownGen` knows 1, 2, 3); **G2 extends `isKnownGen` to 4**.
Every A-task except A0 and A8 depends on G1; A7 also depends on G2 (its "a known generator (4) still loads" test).

---

### Task A0: Worktree safety and test prerequisites

**Files:**
- Create: `scripts/lib/local-only.ts`
- Generated (gitignored, never committed): `public/atlas.json`, `public/atlas.png`

**Interfaces:**
- Produces: `export const DEAD_API = 'http://127.0.0.1:9099'`;
  `export async function guardLocalOnly(page: Page, ports: number[]): Promise<string[]>` (aborts every request that is
  not `localhost`/`127.0.0.1` **on one of `ports`** — the script's own vite and mock API — and returns the live list
  of aborted URLs; gate 2: "any localhost" let the page reach the LIVE mcserver on 127.0.0.1:8080);
  `export function portBusy(port: number): Promise<boolean>`; `export function freePort(): Promise<number>`.
- Consumes: nothing.

**Depends on:** nothing. Must run first in the whole plan.

- [ ] **Step 1: Verify the worktree cannot reach production**

```bash
cd /home/julien/Projects/Minicraft/.claude/worktrees/planet
test ! -e .env.local && echo "OK: no .env.local" || { echo "STOP: .env.local exists in the planet worktree"; exit 1; }
git check-ignore -q .env.local && echo "OK: .env.local is ignored"
```
Expected: both `OK` lines. If `.env.local` exists, STOP and tell the coordinator (it points the dev server at Noah's cloud saves).

- [ ] **Step 2: Build the atlas and install the API's dependencies**

```bash
npm run build-atlas            # needed by the worker/mesher tests and every headless run
ls -la public/atlas.json public/atlas.png
git status --short public/     # expected: empty (both files are gitignored)
npm --prefix api ci --no-audit --no-fund   # api/node_modules: A8's test imports supertest, sessions.test.ts maxmind
npx vitest run api/src/handlers.test.ts    # expected: PASS (50 tests on staging) — an import error here is NOT a red
```
(`bots/` dependencies are installed by B5's `npm run bots:install`, not here.)

- [ ] **Step 3: Write the shared local-only helper**

`scripts/lib/local-only.ts`:
```ts
// Shared by the planet scripts: a headless page may reach only the ports this script started (its own vite and
// its own mock save API). "Any localhost" is not safe: the LIVE mcserver listens on 127.0.0.1:8080 (gate 2).
import type { Page } from 'playwright';
import net from 'node:net';

/** A port nothing listens on: the save API address for runs that need no API at all. */
export const DEAD_API = 'http://127.0.0.1:9099';

/** Aborts every request that is not localhost/127.0.0.1 on one of `ports`. Returns the (live) list of aborted URLs. */
export async function guardLocalOnly(page: Page, ports: number[]): Promise<string[]> {
	const aborted: string[] = [];
	const allowed = new Set(ports.map(String));
	await page.route('**/*', (route) => {
		const u = new URL(route.request().url());
		const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
		const port = u.port || (u.protocol === 'https:' ? '443' : '80');
		if (!local || !allowed.has(port)) {
			aborted.push(route.request().url());
			return route.abort();
		}
		return route.continue();
	});
	return aborted;
}

/** True when something already accepts connections on 127.0.0.1:port (a leftover server from another run). */
export function portBusy(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const s = net.connect({ host: '127.0.0.1', port });
		s.once('connect', () => { s.destroy(); resolve(true); });
		s.once('error', () => resolve(false));
	});
}

/** A port the OS says is free right now (listen on 0, read it, close). */
export function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.once('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const port = (srv.address() as net.AddressInfo).port;
			srv.close(() => resolve(port));
		});
	});
}
```

- [ ] **Step 4: Typecheck and commit**

```bash
npx tsx -e "import('./scripts/lib/local-only.ts').then(async (m) => console.log(m.DEAD_API, await m.freePort() > 0, await m.portBusy(1)))"
# expected: http://127.0.0.1:9099 true false
git add scripts/lib/local-only.ts
git commit -m "chore(planet): local-only helper for headless scripts"
```

---

### Task A1: Wrap core — coords helpers, `World.resolve`, wrap-aware `World`, canonical raycast hits

**Files:**
- Modify: `src/engine/world/coords.ts` (append helpers)
- Modify: `src/engine/world/world.ts` (constructor, `inBounds` unchanged, new `resolve`/`canonX`/`chunkIndexOf`,
  `getChunk`, `ensureChunk`, `dropChunk`, `chunkInWorld`, `getBlock`, `setBlock`, `setBlockFlow`, `writeRemote`,
  `markLiquidFrontier`)
- Modify: `src/engine/input/raycast.ts` (return canonical hit)
- Modify: `src/engine/world/world-remote.test.ts:136-142` (the "out-of-bounds setBlock" test now needs a non-wrap world)
- Test: `src/engine/world/coords.wrap.test.ts` (new), `src/engine/world/world.wrap.test.ts` (new)

**Interfaces:**
- Consumes: `worldWraps(genVersion)` from `generation.ts` (G1).
- Produces:
  ```ts
  // coords.ts
  export const WRAP_X = 512;
  export function wrapX(x: number): number;                 // ((x % 512) + 512) % 512
  export function wrapCx(cx: number): number;               // ((cx % 32) + 32) % 32
  export function wrapDeltaX(dx: number): number;           // shortest signed delta, in [-256, 256)
  export function chunkDistX(a: number, b: number, wraps: boolean): number;
  export function nearImageX(x: number, ref: number, wraps: boolean): number;
  // World
  readonly wraps: boolean;
  resolve(x: number, y: number, z: number): { x: number; y: number; z: number } | null;
  canonX(x: number): number;
  chunkIndexOf(cx: number, cz: number): number;              // -1 outside; wraps cx on wrap worlds
  ```
  and: `raycastVoxel` returns `x` canonical on wrap worlds; `World.onLocalWrite` is always called with canonical x.

**Depends on:** G1.

- [ ] **Step 1: Write the failing coords test**

`src/engine/world/coords.wrap.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { wrapX, wrapCx, wrapDeltaX, chunkDistX, nearImageX, WRAP_X } from './coords';

// Red on main: none of these exist. Red on the single-mod mutant `x < 0 ? x + 512 : x`: wrapX(-1e-14) === 512.
describe('wrap helpers (spec §2, §A1)', () => {
	it('wrapX is the double-mod form: canonical for ints, floats and tiny negatives', () => {
		expect(WRAP_X).toBe(512);
		expect(wrapX(-1e-14)).toBe(0);
		expect(wrapX(-1)).toBe(511);
		expect(wrapX(512)).toBe(0);
		expect(wrapX(1024 + 3)).toBe(3);
		expect(wrapX(-0.25)).toBe(511.75);
		expect(wrapX(511.75)).toBe(511.75);
	});
	it('wrapCx wraps chunk x into 0..31', () => {
		expect(wrapCx(-1)).toBe(31);
		expect(wrapCx(32)).toBe(0);
		expect(wrapCx(5)).toBe(5);
	});
	it('wrapDeltaX gives the shortest signed delta in [-256, 256)', () => {
		expect(wrapDeltaX(511 - 0)).toBe(-1);
		expect(wrapDeltaX(0 - 511)).toBe(1);
		expect(wrapDeltaX(256)).toBe(-256);
		expect(wrapDeltaX(-256)).toBe(-256);
		expect(wrapDeltaX(10.5)).toBe(10.5);
	});
	it('chunkDistX wraps only when asked', () => {
		expect(chunkDistX(31, 0, true)).toBe(1);
		expect(chunkDistX(0, 31, true)).toBe(1);
		expect(chunkDistX(31, 0, false)).toBe(31);
		expect(chunkDistX(10, 4, true)).toBe(6);
	});
	// Red on the float-lossy form `ref + wrapDeltaX(x - ref)`: nearImageX(511, 0.3) = -0.9999999999999545 (gate 2).
	it('nearImageX picks the image of x closest to ref, exactly', () => {
		expect(nearImageX(511, 0.3, true)).toBe(-1);
		expect(nearImageX(0, 511.9, true)).toBe(512);
		expect(nearImageX(511, 0.3, false)).toBe(511);
	});
});
```

- [ ] **Step 2: Write the failing World test**

`src/engine/world/world.wrap.test.ts`:
```ts
import { describe, it, expect, vi } from 'vitest';
import { World } from './world';
import { chunkIndex } from './coords';
import { BLOCK_BY_NAME, AIR } from '../../data/blocks.data';
import { raycastVoxel } from '../input/raycast';

const STONE = BLOCK_BY_NAME['stone'].id;
const GLASS = BLOCK_BY_NAME['glass'].id;
const wrapWorld = () => new World(1, { height: 256, genVersion: 3, saveVersion: 3 });

// Spec §7 test 3. Red on main: getBlock(-1) is AIR, setBlock(-1) is ignored, getChunk(-1) is undefined.
describe('wrap core on a wrap world (genVersion 3)', () => {
	it('reads and writes across the seam on non-air cells', () => {
		const w = wrapWorld();
		expect(w.wraps).toBe(true);
		w.setBlock(511, 100, 300, STONE);
		expect(w.getBlock(-1, 100, 300)).toBe(STONE);
		expect(w.getBlock(511 - 512 * 2, 100, 300)).toBe(STONE);
		w.setBlock(-1, 101, 300, GLASS);
		expect(w.getBlock(511, 101, 300)).toBe(GLASS);
		w.setBlock(512 + 3, 102, 300, STONE);
		expect(w.getBlock(3, 102, 300)).toBe(STONE);
	});

	it('calls onLocalWrite with canonical x', () => {
		const w = wrapWorld();
		const hook = vi.fn();
		w.onLocalWrite = hook;
		w.setBlock(-1, 100, 300, STONE);
		expect(hook).toHaveBeenCalledWith(511, 100, 300);
		w.setBlockFlow(512, 101, 300, BLOCK_BY_NAME['water'].id, 1);
		expect(hook).toHaveBeenLastCalledWith(0, 101, 300);
	});

	it('resolves chunks across the seam and keeps inBounds strict', () => {
		const w = wrapWorld();
		const c31 = w.ensureChunk(31, 5);
		expect(w.getChunk(-1, 5)).toBe(c31);
		expect(w.ensureChunk(-1, 5)).toBe(c31);
		expect(w.ensureChunk(32, 5).cx).toBe(0);
		expect(w.chunkInWorld(-1, 5)).toBe(true);
		expect(w.chunkInWorld(5, -1)).toBe(false);
		expect(w.chunkIndexOf(-1, 5)).toBe(chunkIndex(31, 5));
		expect(w.chunkIndexOf(5, 32)).toBe(-1);
		expect(w.resolve(-1, 10, 5)).toEqual({ x: 511, y: 10, z: 5 });
		expect(w.resolve(5, 10, -1)).toBeNull();
		expect(w.resolve(5, 256, 5)).toBeNull();
		expect(w.canonX(-0.5)).toBe(511.5);
		expect(w.inBounds(-1, 10, 5)).toBe(false); // deliberate: strict, canonical-only (spec §A1)
		const n = w.neighbors(w.ensureChunk(0, 5));
		expect(n.nx).toBe(c31);
	});

	it('writeRemote at x = -1 lands at 511 when chunk 31 is loaded', () => {
		const w = wrapWorld();
		w.ensureChunk(31, 2);
		const cur = w.getBlock(511, 40, 40);
		const other = cur === STONE ? AIR : STONE;
		expect(w.writeRemote(-1, 40, 40, other, 0)).toBe(true);
		expect(w.getBlock(511, 40, 40)).toBe(other);
	});

	it('raycast across the seam returns a canonical hit', () => {
		const w = wrapWorld();
		for (let y = 98; y <= 103; y++) for (let x of [0, 1, 509, 510, 511]) w.setBlock(x, y, 300, AIR);
		w.setBlock(510, 100, 300, STONE);
		const hit = raycastVoxel(w, [0.5, 100.5, 300.5], [-1, 0, 0], 6);
		expect(hit).not.toBeNull();
		expect(hit!.x).toBe(510);
		expect(hit!.face).toBe('px');
	});
});

// Regression guards with literal values (spec §A1: v1/v2 unchanged). Red on the mutant `worldWraps = () => true`.
describe('non-wrap worlds keep their walls', () => {
	for (const [label, make] of [
		['v1 (64 high)', () => new World(1)],
		['v2 (256 high)', () => new World(1, { height: 256, genVersion: 2 })],
	] as const) {
		it(`${label}: x = -1 and x = 512 are outside, writes there are ignored`, () => {
			const w = make();
			expect(w.wraps).toBe(false);
			const hook = vi.fn();
			w.onLocalWrite = hook;
			expect(w.getBlock(-1, 30, 30)).toBe(AIR);
			expect(w.getBlock(512, 30, 30)).toBe(AIR);
			const before = w.getBlock(511, 30, 30);
			w.setBlock(-1, 30, 30, GLASS);
			expect(hook).not.toHaveBeenCalled();
			expect(w.getBlock(511, 30, 30)).toBe(before);
			expect(w.getChunk(-1, 5)).toBeUndefined();
			expect(w.chunkInWorld(32, 5)).toBe(false);
			expect(w.chunkIndexOf(-1, 5)).toBe(-1);
			expect(w.resolve(-1, 10, 5)).toBeNull();
			expect(w.canonX(-1)).toBe(-1);
			expect(w.inBounds(0, 10, 0)).toBe(true);
			expect(w.inBounds(511, 10, 511)).toBe(true);
			expect(w.inBounds(512, 10, 0)).toBe(false);
		});
	}
});
```

- [ ] **Step 3: Run both to verify red**

Run: `npx vitest run src/engine/world/coords.wrap.test.ts src/engine/world/world.wrap.test.ts`
Expected: FAIL — `wrapX is not a function` / `w.resolve is not a function`, and `expected 0 to be 'stone'` style
failures. Record the first lines for the commit body.

- [ ] **Step 4: Implement the coords helpers**

Append to `src/engine/world/coords.ts`:
```ts
/** East–west period of a wrap world (planet spec §2). Equal to WORLD_SIZE_X. */
export const WRAP_X = WORLD_SIZE_X;

/** Canonical x in [0, 512). The double-mod form: never returns 512, even for -1e-14 (gate 1). */
export function wrapX(x: number): number {
	return ((x % WRAP_X) + WRAP_X) % WRAP_X;
}

/** Canonical chunk x in [0, 32). */
export function wrapCx(cx: number): number {
	return ((cx % WORLD_CHUNKS_X) + WORLD_CHUNKS_X) % WORLD_CHUNKS_X;
}

/** Shortest signed x delta on a wrap world, in [-256, 256). */
export function wrapDeltaX(dx: number): number {
	return wrapX(dx + WRAP_X / 2) - WRAP_X / 2;
}

/** |a − b| in chunks; on a wrap world the shorter way round. */
export function chunkDistX(a: number, b: number, wraps: boolean): number {
	if (!wraps) return Math.abs(a - b);
	return Math.abs(wrapCx(a - b + WORLD_CHUNKS_X / 2) - WORLD_CHUNKS_X / 2);
}

/** The image x + 512·k closest to `ref` (wrap worlds); `x` itself otherwise. Exact: x plus a whole number of laps. */
export function nearImageX(x: number, ref: number, wraps: boolean): number {
	return wraps ? x + WRAP_X * Math.round((ref - x) / WRAP_X) : x;
}
```
(`WORLD_SIZE_X` and `WORLD_CHUNKS_X` are defined above in the same file; keep the new block after them.
`nearImageX` adds a whole multiple of 512 to `x` rather than going through `ref`: the `ref + delta` form loses the
last bits and gave −0.9999999999999545 for −1, and section C places meshes and avatars with it.)

- [ ] **Step 5: Implement the World changes**

In `src/engine/world/world.ts`:

1. Imports:
```ts
import { WORLD_CHUNKS_X, WORLD_CHUNKS_Z, WRAP_X, LEGACY_HEIGHT, inBounds, worldToChunk, indexOf, chunkIndexOrNeg, wrapX, wrapCx, type WorldHeight } from './coords';
import { generateChunk, worldProfile, worldWraps, NEWEST_GEN_VERSION } from './generation';
```
2. Field + constructor (after `this.saveVersion = …`):
```ts
	/** Planet spec §A1: worlds with genVersion >= 3 wrap east–west. Derived, never stored. */
	readonly wraps: boolean;
	…
		this.wraps = worldWraps(this.genVersion);
```
3. New methods (after `inBounds`, which is left exactly as it is):
```ts
	/** Canonical x on a wrap world (fast path for in-range x); x itself otherwise. */
	canonX(x: number): number {
		return this.wraps && (x < 0 || x >= WRAP_X) ? wrapX(x) : x;
	}

	/** Planet spec §A1: the canonical cell (x wrapped on a wrap world, y/z checked), or null. Non-wrap: today's bounds check. */
	resolve(x: number, y: number, z: number): { x: number; y: number; z: number } | null {
		const cx = this.canonX(x);
		return inBounds(cx, y, z, this.height) ? { x: cx, y, z } : null;
	}

	private canonCx(cx: number): number {
		return this.wraps && (cx < 0 || cx >= WORLD_CHUNKS_X) ? wrapCx(cx) : cx;
	}

	/** Flat chunk index, or -1 outside the world. Wraps cx on a wrap world (the loop's only index source). */
	chunkIndexOf(cx: number, cz: number): number {
		return chunkIndexOrNeg(this.canonCx(cx), cz);
	}
```
4. First line of each of `getChunk`, `ensureChunk`, `dropChunk`, `chunkInWorld`: `cx = this.canonCx(cx);`
   (`ensureChunk`'s DEV assertion then still fires for z outside the world and for x outside on non-wrap worlds).
5. First line of each of `getBlock`, `setBlock`, `setBlockFlow`, `writeRemote`, `markLiquidFrontier`:
   `x = this.canonX(x);` — every later use in the method (including `onLocalWrite?.(x, y, z)` and the
   `markLiquidFrontier(x ± 1, …)` calls, which canonicalise again) is then canonical.

`neighbors()` needs no change: `chunkInWorld`/`ensureChunk` wrap.

- [ ] **Step 6: Canonical raycast hits**

In `src/engine/input/raycast.ts`, replace the hit return:
```ts
		if (isSolid(world.getBlock(x, y, z))) {
			// Planet spec §A2: the DDA walks unwrapped x; the hit leaves canonical.
			return { x: world.canonX(x), y, z, face, distance: t };
		}
```

- [ ] **Step 7: Fix the one existing test that assumed a wall on a gen-3+ world**

`src/engine/world/world-remote.test.ts`, the test `'an out-of-bounds setBlock does not call the hook'` (≈ line 136):
replace `const w = World.create(SEED);` with `const w = new World(SEED); // a v1 world: still walled (wrap worlds call the hook with 511, world.wrap.test.ts)`.
The `'returns false out of bounds…'` test at ≈ line 48 keeps passing (chunk 31 is not loaded, so `writeRemote(-1…)`
still returns false); add a one-line comment saying so.

- [ ] **Step 8: Run to verify green, then the neighbours**

Run: `npx vitest run src/engine/world/`
Expected: PASS (all world tests, including the existing mesher/lighting/shadow/chunk-jobs suites).

- [ ] **Step 9: Commit**

```bash
git add src/engine/world/coords.ts src/engine/world/world.ts src/engine/input/raycast.ts src/engine/world/coords.wrap.test.ts src/engine/world/world.wrap.test.ts src/engine/world/world-remote.test.ts
git commit -m "feat(world): east-west wrap core for genVersion >= 3 (resolve, canonX, wrap-aware chunks and blocks)"
```

---

### Task A2: Lighting across the seam (and proof that shadows/meshing/worker already follow)

**Files:**
- Modify: `src/engine/world/lighting.ts` — `propagateSkylight` (≈ line 97), `propagateBlockLight` (≈ 228),
  `updateLightsForBlockChange` (≈ 259), `removeAndReflood` (≈ 360), `refloodFromNeighbors` (≈ 425)
- Test: `src/engine/world/seam-light.test.ts` (new)
- Read-only: `src/engine/world/shadows.ts`, `src/engine/world/chunk.worker.ts`, `src/engine/world/chunk-jobs.ts`
  (they must NOT change: the wrap lives in `World`, spec §A1)

**Interfaces:**
- Consumes: `World.canonX`, wrap-aware `World.getChunk`/`chunkInWorld` (A1); `buildUvTable`/`uvFromTable`
  (`src/engine/render/uv-table.ts`); `handleMessage` (`chunk.worker.ts`); `snapshotFor` (`chunk-jobs.ts`).
- Produces: light BFS queues carry canonical x; `updateLightsForBlockChange(world, x, …)` accepts any x.

**Depends on:** A1, A0 (atlas for the worker test).

- [ ] **Step 1: Write the failing tests**

`src/engine/world/seam-light.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { World } from './world';
import { Chunk } from './chunk';
import { indexOf } from './coords';
import { BLOCK_BY_NAME, AIR } from '../../data/blocks.data';
import { fillChunkLights, updateLightsForBlockChange } from './lighting';
import { computeChunkShadows } from './shadows';
import { meshChunk } from './mesher';
import { snapshotFor } from './chunk-jobs';
import { handleMessage } from './chunk.worker';
import { buildUvTable, uvFromTable, type AtlasJson } from '../render/uv-table';

const STONE = BLOCK_BY_NAME['stone'].id;
const LAMP = BLOCK_BY_NAME['lamp'].id;
const CZ = 5; // well away from the z walls
const wrapWorld = () => new World(1, { height: 256, genVersion: 3, saveVersion: 3 });

/** Clears a chunk to air with a stone floor at y = 60, then relights it. */
function flat(w: World, cx: number, cz: number): Chunk {
	const c = w.ensureChunk(cx, cz);
	c.blocks.fill(AIR);
	for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) c.blocks[indexOf(x, 60, z)] = STONE;
	c.fluidMeta.clear(); c.liquidFrontier.clear(); c.hasLiquid = false;
	return c;
}
function relight(w: World, cs: Chunk[]) { for (const c of cs) { c.lights.fill(0); fillChunkLights(w, c); } }

describe('lighting across the seam (spec §A2, §7 test 4)', () => {
	// Red on main: chunkAtWorld(512 / -1) is undefined, so the lamp never reaches x = 0.
	it('a lamp at x = 511 lights x = 0 exactly as far as it lights x = 510; removing it clears both', () => {
		const w = wrapWorld();
		const a = flat(w, 31, CZ), b = flat(w, 0, CZ);
		relight(w, [a, b]);
		const z = CZ * 16 + 8;
		w.setBlock(511, 70, z, LAMP);
		updateLightsForBlockChange(w, 511, 70, z);
		const west = a.getBlockR(14, 70, 8);  // x = 510
		const east = b.getBlockR(0, 70, 8);   // x = 0 (across the seam)
		expect(west).toBeGreaterThan(0);
		expect(east).toBe(west);
		expect(b.getBlockR(3, 70, 8)).toBe(a.getBlockR(11, 70, 8)); // 4 blocks either side
		// Red on a build that wraps propagation but not removal: x = 0 keeps stale light.
		w.setBlock(511, 70, z, AIR);
		updateLightsForBlockChange(w, 511, 70, z);
		expect(b.getBlockR(0, 70, 8)).toBe(0);
		expect(a.getBlockR(14, 70, 8)).toBe(0);
	});
});

describe('sun shadows and meshing across the seam (spec §A2, §7 test 4)', () => {
	/** A 3×3 of flat chunks around (cx, CZ), with a stone pillar on the east edge (local x 15) of chunk cx-1. */
	function scene(w: World, cx: number): Chunk {
		for (let dx = -2; dx <= 2; dx++) for (let dz = -1; dz <= 1; dz++) flat(w, cx + dx, CZ + dz);
		const west = w.getChunk(cx - 1, CZ)!;
		for (let y = 61; y <= 90; y++) west.blocks[indexOf(15, y, 8)] = STONE;
		const all: Chunk[] = [];
		for (let dx = -2; dx <= 2; dx++) for (let dz = -1; dz <= 1; dz++) all.push(w.getChunk(cx + dx, CZ + dz)!);
		relight(w, all);
		return w.getChunk(cx, CZ)!;
	}

	// Shadows fall toward +x (the sun is at -x, -z: SUN_DIR_RAW). The seam chunk 0 must be shaded by chunk 31
	// exactly as interior chunk 16 is shaded by chunk 15. Red on main: getChunk(-1) is undefined → chunk 0 all sunlit.
	it('chunk 0 is shaded by a pillar in chunk 31 exactly like chunk 16 by a pillar in chunk 15 (main thread)', () => {
		const w = wrapWorld();
		const seam = scene(w, 0);
		const interior = scene(w, 16);
		computeChunkShadows(w, seam);
		computeChunkShadows(w, interior);
		let shaded = 0;
		for (let i = 0; i < seam.sunlit.length; i++) if (seam.sunlit[i] === 0 && seam.blocks[i] === AIR && ((seam.lights[i] >> 12) & 0xf) > 0) shaded++;
		expect(shaded).toBeGreaterThan(0);
		expect(Buffer.from(seam.sunlit).equals(Buffer.from(interior.sunlit))).toBe(true);
	});

	// Red on a build that puts the wrap in shadows.ts (getChunk(wrapCx(...))): the worker's relative `at()` then
	// returns undefined for cx 31 and the worker path is all sunlit (gate 1, engine N3).
	it('the worker path gives the same sunlit for chunk 0 as the main thread', () => {
		const w = wrapWorld();
		const seam = scene(w, 0);
		computeChunkShadows(w, seam);
		const reference = seam.sunlit.slice();
		const atlas = JSON.parse(readFileSync('public/atlas.json', 'utf8')) as AtlasJson;
		handleMessage({ uvTable: buildUvTable(atlas) }, () => {});
		const { payload } = snapshotFor(w, seam);
		let got: Uint8Array | null = null;
		handleMessage(structuredClone(payload), (reply) => { got = reply.sunlit; });
		expect(got).not.toBeNull();
		expect(Buffer.from(got!).equals(Buffer.from(reference))).toBe(true);
	});

	// Red on main: neighbors(chunk 0).nx is undefined, so the face toward x = -1 is drawn whatever chunk 31 holds.
	it('meshing chunk 0 culls its west faces against a solid chunk 31', () => {
		const atlas = JSON.parse(readFileSync('public/atlas.json', 'utf8')) as AtlasJson;
		const uvFor = uvFromTable(buildUvTable(atlas));
		const w = wrapWorld();
		const c0 = flat(w, 0, CZ), c31 = flat(w, 31, CZ);
		for (let z = 0; z < 16; z++) for (let y = 61; y <= 70; y++) c0.blocks[indexOf(0, y, z)] = STONE;
		relight(w, [c0, c31]);
		const open = meshChunk(c0, w.neighbors(c0), uvFor).opaque!.indices.length;
		for (let z = 0; z < 16; z++) for (let y = 61; y <= 70; y++) c31.blocks[indexOf(15, y, z)] = STONE;
		const closed = meshChunk(c0, w.neighbors(c0), uvFor).opaque!.indices.length;
		expect(closed).toBeLessThan(open);
		expect(open - closed).toBe(16 * 10 * 6); // 160 west faces × 2 triangles × 3 indices
	});
});
```
(If `meshChunk`'s result shape differs — e.g. `opaque` is `null` when empty, or indices are 4 per quad — adjust the
last assertion to the mesher's real quad encoding after reading `src/engine/world/mesher.ts`; keep the
`closed < open` assertion.)

- [ ] **Step 2: Run to verify red**

Run: `npx vitest run src/engine/world/seam-light.test.ts`
Expected after A1 alone: the lighting test FAILS (`expected 0 to be …` at `east`); the shadow and mesh tests PASS
already, because A1 wrapped `World.getChunk`. Record that: the shadow/mesh tests are red against `main` (verify with
`git stash`-free method: `git worktree add /tmp/claude-1000/-home-julien-Projects-Minicraft/c0c05026-3142-4679-8301-faf01906ca5d/scratchpad/main-bc8e007 bc8e007`,
copy the test file there with the `wraps`-free parts, or simply note "red on main: World(…, genVersion 3).getChunk(-1)
is undefined" — the A1 world test already proves that line).

- [ ] **Step 3: Implement — canonical neighbours in every light BFS**

In `src/engine/world/lighting.ts`:
1. In `propagateSkylight`, `propagateBlockLight`, `removeAndReflood` and `refloodFromNeighbors`, replace each
   ```ts
   const nx = x + dx,
   ```
   with
   ```ts
   const nx = world.canonX(x + dx),
   ```
   (4 sites; `ny`, `nz` unchanged).
2. At the top of `updateLightsForBlockChange`, before `chunkAtWorld`:
   ```ts
   	x = world.canonX(x); // planet spec §A2: every queue entry and lx below is canonical
   ```
`chunkAtWorld` itself needs no change (it calls the wrap-aware `chunkInWorld`/`getChunk`); with canonical x the
`x - chunk.cx * CHUNK_SIZE_X` lines are correct. `shadows.ts`, `chunk.worker.ts`, `chunk-jobs.ts` are NOT edited.

- [ ] **Step 4: Run to verify green**

Run: `npx vitest run src/engine/world/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/world/lighting.ts src/engine/world/seam-light.test.ts
git commit -m "feat(world): light flows across the seam; seam shadow/mesh/worker tests"
```

---

### Task A3: Liquids across the seam with canonical keys

**Files:**
- Modify: `src/game/liquid-scheduler.ts` — `read` (≈ 81), absorb offsets (≈ 178), sponge BFS (≈ 201), spread
  (≈ 262), lava pairs (≈ 291, 302), drain A BFS (≈ 377), drain B BFS (≈ 405), drain neighbour reads (≈ 493-494),
  `markDirty` (≈ 555)
- Test: `src/game/liquid-seam.test.ts` (new)

**Interfaces:**
- Consumes: `World.canonX`, `World.resolve`, `wrapCx` (A1).
- Produces: every key, queue entry and `onBlockChanged`/`onChunkDirty` argument from the scheduler is canonical.

**Depends on:** A1.

- [ ] **Step 1: Write the failing tests**

`src/game/liquid-seam.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { World } from '../engine/world/world';
import { indexOf } from '../engine/world/coords';
import { BLOCK_BY_NAME, AIR } from '../data/blocks.data';
import { LiquidScheduler } from './liquid-scheduler';

const STONE = BLOCK_BY_NAME['stone'].id;
const WATER = BLOCK_BY_NAME['water'].id;
const CZ = 3; // z 48..63, away from the walls

/** A canal along z 49..62 at y 11, floor y 10, walls z 48/63, in every chunk cx of `cxs`. */
function canal(w: World, cxs: number[], water: boolean): void {
	for (const cx of cxs) {
		const c = w.ensureChunk(cx, CZ);
		c.blocks.fill(AIR); c.fluidMeta.clear(); c.liquidFrontier.clear(); c.hasLiquid = false;
		for (let lx = 0; lx < 16; lx++) {
			for (let lz = 0; lz < 16; lz++) {
				c.blocks[indexOf(lx, 8, lz)] = STONE;
				c.blocks[indexOf(lx, 10, lz)] = STONE;
				if (lz === 0 || lz === 15) for (let y = 10; y <= 13; y++) c.blocks[indexOf(lx, y, lz)] = STONE;
				else if (water) { c.blocks[indexOf(lx, 11, lz)] = WATER; c.hasLiquid = true; }
			}
		}
	}
}
/** Caps reads: a BFS that walks x = 512, 1024, … turns into an assertion instead of a hung suite. */
function capReads(w: World, cap: number): () => number {
	const orig = w.getBlock.bind(w);
	let n = 0;
	w.getBlock = (x, y, z) => { if (++n > cap) throw new Error(`liquid BFS exceeded ${cap} reads (unbounded across the seam?)`); return orig(x, y, z); };
	return () => n;
}

describe('liquids across the seam (spec §A2, §7 test 5)', () => {
	// Red on main: read(512, …) is OUT_OF_WORLD, so the source at x = 511 never spreads to x = 0.
	it('water at x = 511 spreads to x = 0 like across any chunk border', () => {
		const w = new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
		canal(w, [30, 31, 0, 1], false);
		const s = new LiquidScheduler(w, () => {});
		w.setBlock(511, 11, 55, WATER);
		for (let i = 0; i < 20; i++) s.tick(0.5);
		expect(w.getBlock(0, 11, 55)).toBe(WATER);
		expect(w.getBlock(1, 11, 55)).toBe(WATER);
	});

	// Red on a build that wraps read() but keeps raw "x,y,z" keys: the drain BFS walks x = 512, 513, … forever
	// (here: the read cap throws "exceeded 3000000 reads"). Green: the BFS sees ~50 k reads and stops.
	it('an ocean band circling the whole world settles within a bounded number of reads', () => {
		const w = new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
		const all = Array.from({ length: 32 }, (_, i) => i);
		canal(w, all, true);
		const s = new LiquidScheduler(w, () => {});
		for (const c of w.allChunks()) s.seedArrival(c);
		const reads = capReads(w, 3_000_000);
		// A hole in the floor makes a flow cell, which starts the drain step's source-reachability BFS.
		w.setBlock(511, 10, 55, AIR);
		w.setBlock(511, 9, 55, AIR);
		for (let i = 0; i < 4; i++) s.tick(0.5);
		// The trigger (gate 2): frontier sources decay out of the frontier after one tick, so without this re-seed
		// the drain BFS never walks the band and the test cannot go red. seedArrival seeds a chunk that holds a
		// flow cell in full, so the BFS starts from the band that circles the world.
		for (const c of w.allChunks()) s.seedArrival(c);
		for (let i = 0; i < 36; i++) s.tick(0.5);
		expect(w.getBlock(511, 9, 55)).toBe(WATER);
		expect(reads()).toBeLessThan(3_000_000);
	});

	it('emits only canonical chunk coordinates to onChunkDirty', () => {
		const w = new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
		canal(w, [31, 0], false);
		const dirty: Array<[number, number]> = [];
		const s = new LiquidScheduler(w, (cx, cz) => dirty.push([cx, cz]));
		w.setBlock(0, 11, 55, WATER);
		for (let i = 0; i < 6; i++) s.tick(0.5);
		expect(dirty.length).toBeGreaterThan(0);
		for (const [cx] of dirty) { expect(cx).toBeGreaterThanOrEqual(0); expect(cx).toBeLessThan(32); }
		expect(dirty.some(([cx]) => cx === 31)).toBe(true);
	});
});
```
(Use the tick size the existing `liquid-scheduler.test.ts` uses if `0.5` is not a multiple of the tick interval;
the loops only need "enough ticks".)

- [ ] **Step 2: Run to verify red**

Run: `npx vitest run src/game/liquid-seam.test.ts`
Expected: FAIL — first test `expected 0 to be 17` (water id), third test `dirty.some(cx === 31)` false or a `cx = -1`.

After Step 3, prove the ocean-band instrument (gate 2: without the re-seed it passed on the very mutant it names):
in a scratch copy, replace every `this.world.canonX(` in `liquid-scheduler.ts` by `(` (keep `read()`'s `resolve`)
and run `npx vitest run src/game/liquid-seam.test.ts -t "ocean band"` — expected: FAIL with
`liquid BFS exceeded 3000000 reads (unbounded across the seam?)`. Restore the file.

- [ ] **Step 3: Implement**

In `src/game/liquid-scheduler.ts`:
1. Import `wrapCx` from `'../engine/world/coords'` (keep `CHUNK_SIZE_X, CHUNK_SIZE_Z, worldToChunk`).
2. `read`:
```ts
	private read(x: number, y: number, z: number): number {
		// Planet spec §A2: resolve, never inBounds — on a wrap world x = 512 is x = 0.
		const r = this.world.resolve(x, y, z);
		if (!r) return OUT_OF_WORLD;
		x = r.x;
		if (this.withinData(x, z)) return this.world.getBlock(x, y, z);
		…unchanged…
```
3. Every neighbour coordinate becomes canonical at creation (so every key built from it is canonical):
   - ≈178: `const x = this.world.canonX(t.x + dx), y = t.y + dy, z = t.z + dz;`
   - ≈201: `const nx = this.world.canonX(n.x + dx), ny = n.y + dy, nz = n.z + dz;`
   - ≈262: `const nx = this.world.canonX(x + dx), nz = z + dz;`
   - ≈291: `const x = this.world.canonX(t.x + dx), y = t.y + dy, z = t.z + dz;`
   - ≈302: `const wx = this.world.canonX(x + ddx), wy = y + ddy, wz = z + ddz;`
   - ≈377: `const nx = this.world.canonX(n.x + dx), ny = n.y + dy, nz = n.z + dz;`
   - ≈405: `const nx = this.world.canonX(n.x + dx), ny = n.y + dy, nz = n.z + dz;`
   - ≈493-494: `this.read(this.world.canonX(x + 1), y, z), this.read(this.world.canonX(x - 1), y, z),`
   - `seedArrival`'s `at()` reads through `read()`, which now resolves — no change needed there.
   - Grep afterwards: `grep -nE 'x \+ d|x \+ 1|x - 1|\+ ddx' src/game/liquid-scheduler.ts` must show only wrapped forms
     (and the in-chunk `at(lx ± 1, …)` calls, which are local indices).
4. `markDirty` emits canonical chunk x:
```ts
	private markDirty(touched: Set<string>, x: number, z: number): void {
		const cx = Math.floor(x / CHUNK_SIZE_X);
		const cz = Math.floor(z / CHUNK_SIZE_Z);
		const lx = x - cx * CHUNK_SIZE_X;
		const lz = z - cz * CHUNK_SIZE_Z;
		const ex = (c: number) => (this.world.wraps ? wrapCx(c) : c);
		touched.add(`${cx},${cz}`);
		if (lx === 0) touched.add(`${ex(cx - 1)},${cz}`);
		else if (lx === CHUNK_SIZE_X - 1) touched.add(`${ex(cx + 1)},${cz}`);
		if (lz === 0) touched.add(`${cx},${cz - 1}`);
		else if (lz === CHUNK_SIZE_Z - 1) touched.add(`${cx},${cz + 1}`);
	}
```
5. The apply loop's `if (!this.world.inBounds(x, y, z)) continue;` (≈536) stays: keys are canonical now.

- [ ] **Step 4: Run to verify green**

Run: `npx vitest run src/game/liquid-seam.test.ts src/game/liquid-scheduler.test.ts src/game/mp-liquid.test.ts src/game/spread-remesh.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/game/liquid-scheduler.ts src/game/liquid-seam.test.ts
git commit -m "feat(liquids): flow across the seam with canonical keys (bounded BFS round the world)"
```

---

### Task A4: TNT, placement, overlay and multiplayer recording across the seam

**Files:**
- Modify: `src/game/blast-shapes.ts` — `domeCells` (≈ 91), `lakeWater` (≈ 118), `detonate` (≈ 175)
- Modify: `src/game/actions.ts` — `placeBlock` (≈ 23)
- Modify: `src/engine/world/overlay.ts` — `set`, `get`, `applyTo`, `colorsIn`
- Modify: `src/net/mp-sync.ts` — `record`
- Modify: `src/engine/world/apply-remote.test.ts:78` (overlay no longer stores out-of-world cells)
- Test: `src/game/seam-edits.test.ts` (new)

**Interfaces:**
- Consumes: `World.resolve`, `World.canonX`, `World.wraps`, `wrapDeltaX`, `nearImageX`, `chunkIndexOrNeg` (A1).
- Produces: `detonate(...)` returns canonical `destroyed`/`primed`/`build`/`water` cells; `ChunkOverlay` ignores
  cells outside the world (never aliases); `MpSync.record` keys are canonical.

**Depends on:** A1.

- [ ] **Step 1: Write the failing tests**

`src/game/seam-edits.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { World } from '../engine/world/world';
import { indexOf } from '../engine/world/coords';
import { BLOCK_BY_NAME, AIR } from '../data/blocks.data';
import { detonate, domeCells, lakeWater, playerBox } from './blast-shapes';
import { placeBlock } from './actions';
import { ChunkOverlay } from '../engine/world/overlay';
import { MpSync } from '../net/mp-sync';

const STONE = BLOCK_BY_NAME['stone'].id;
const CZ = 5;
const wrapWorld = () => new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
/** Chunks 30, 31, 0, 1 at CZ: air, with a stone block from y 90 to 106 over the whole width. */
function slab(w: World): void {
	for (const cx of [30, 31, 0, 1]) {
		const c = w.ensureChunk(cx, CZ);
		c.blocks.fill(AIR); c.fluidMeta.clear(); c.liquidFrontier.clear(); c.hasLiquid = false;
		for (let y = 90; y <= 106; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) c.blocks[indexOf(x, y, z)] = STONE;
	}
}
const inWorld = (c: { x: number }) => c.x >= 0 && c.x < 512;

describe('TNT across the seam (spec §A2, §7 test 7)', () => {
	// Red on main: inBounds drops every cell with raw x >= 512, so nothing at x 0..2 is destroyed.
	it('a sphere at x = 511 destroys canonical cells on both sides', () => {
		const w = wrapWorld(); slab(w);
		const r = detonate(w, 511, 100, 88, () => false, 3);
		expect(r.destroyed.length).toBeGreaterThan(50);
		expect(r.destroyed.every(inWorld)).toBe(true);
		expect(r.destroyed.some((c) => c.x === 0)).toBe(true);
		expect(r.destroyed.some((c) => c.x === 2)).toBe(true);
		expect(r.destroyed.some((c) => c.x === 509)).toBe(true);
	});

	// Red on a build that canonicalises cells but compares them with the player box without the nearest image:
	// the player at x = 511.9 overlaps raw cell 512 (= canonical 0), which must be left out of the dome.
	it('a dome near the seam skips the player box across the seam and includes its neighbours', () => {
		const w = wrapWorld();
		for (const cx of [31, 0]) { const c = w.ensureChunk(cx, CZ); c.blocks.fill(AIR); }
		const player = playerBox([511.9, 103, 88.5]);
		const cells = domeCells(w, 2, 103, 88, 2, player);
		expect(cells.every(inWorld)).toBe(true);
		expect(cells).not.toContainEqual({ x: 0, y: 103, z: 88 });
		expect(cells).toContainEqual({ x: 0, y: 103, z: 89 });
	});

	// Red on main: holds(512, …) is false (inBounds), so the x = 511 / x = 0 candidates erode away.
	it('a lake crater spanning the seam keeps its water on both sides', () => {
		const w = wrapWorld(); slab(w);
		const destroyed: Array<{ x: number; y: number; z: number }> = [];
		for (const x of [510, 511, 0, 1]) for (const z of [87, 88, 89]) for (const y of [99, 100]) destroyed.push({ x, y, z });
		const water = lakeWater(w, 511, 100, 88, destroyed);
		expect(water.some((c) => c.x === 0)).toBe(true);
		expect(water.some((c) => c.x === 511)).toBe(true);
		expect(water.every(inWorld)).toBe(true);
	});
});

describe('placement across the seam', () => {
	// Red on main AND on a build without the nearest image: target 0 is compared with the player at 511.9 in a
	// different frame, so a block is placed inside the player.
	it('refuses a block placed into the player across the seam', () => {
		const w = wrapWorld();
		for (const cx of [31, 0]) { const c = w.ensureChunk(cx, CZ); c.blocks.fill(AIR); }
		w.setBlock(1, 100, 88, STONE);
		const ok = placeBlock(w, { x: 1, y: 100, z: 88, face: 'nx', distance: 1 }, STONE, { position: [511.9, 100, 88.5], size: [0.6, 1.8, 0.6] });
		expect(ok).toBe(false);
		expect(w.getBlock(0, 100, 88)).toBe(AIR);
	});
	// Header Review Focus #4. The player stands ON the seam at x = 0.1 (box x −0.2..0.4, i.e. it covers raw cell −1 =
	// canonical 511). Red on a build without the nearest image in placeBlock: 511 is compared with the box at 0.1
	// and the block is placed inside the player.
	it('a player straddling the seam at x = 0.1 blocks placement at x = 511 but not at x = 510', () => {
		const w = wrapWorld();
		for (const cx of [31, 0]) { const c = w.ensureChunk(cx, CZ); c.blocks.fill(AIR); }
		const box = { position: [0.1, 100, 88.5] as [number, number, number], size: [0.6, 1.8, 0.6] as [number, number, number] };
		w.setBlock(510, 100, 88, STONE);
		expect(placeBlock(w, { x: 510, y: 100, z: 88, face: 'px', distance: 1 }, STONE, box)).toBe(false);
		expect(w.getBlock(511, 100, 88)).toBe(AIR);
		w.setBlock(509, 100, 88, STONE);
		w.setBlock(510, 100, 88, AIR);
		expect(placeBlock(w, { x: 509, y: 100, z: 88, face: 'px', distance: 1 }, STONE, box)).toBe(true);
		expect(w.getBlock(510, 100, 88)).toBe(STONE);
	});
	it('places across the seam when the player is elsewhere, at the canonical cell', () => {
		const w = wrapWorld();
		for (const cx of [31, 0]) { const c = w.ensureChunk(cx, CZ); c.blocks.fill(AIR); }
		w.setBlock(0, 100, 88, STONE);
		expect(placeBlock(w, { x: 0, y: 100, z: 88, face: 'nx', distance: 1 }, STONE, { position: [5.5, 100, 88.5], size: [0.6, 1.8, 0.6] })).toBe(true);
		expect(w.getBlock(511, 100, 88)).toBe(STONE);
	});
});

describe('overlay and multiplayer recording', () => {
	// Red on main: chunkIndex(1, -1) === chunkIndex(0, 31), so the out-of-world write aliases onto a real cell.
	it('ChunkOverlay ignores cells outside the world instead of aliasing them', () => {
		const o = new ChunkOverlay();
		o.set(16, 40, -1, STONE, 0, 0);
		expect(o.get(0, 40, 511)).toBeUndefined();
		o.set(-1, 40, 5, STONE, 0, 0);
		expect(o.get(-1, 40, 5)).toBeUndefined();
		o.set(511, 40, 5, STONE, 0, 0);
		expect(o.get(511, 40, 5)).toEqual([STONE, 0, 0]);
	});

	// Section review focus: a chunk evicted between the write and the flush. MpSync falls back to the snapshot it
	// recorded under the canonical key. Red on main: setBlock(-1) is ignored, so nothing is sent.
	it('a write at x = -1 whose chunk is dropped before the flush is still sent at x = 511', () => {
		const w = wrapWorld();
		w.modifiedPins = false; // multiplayer: modified chunks are evictable
		w.ensureChunk(31, CZ);
		const sent: Array<{ t: string; ops?: number[][] }> = [];
		const store = new Map<string, string>();
		const sync = new MpSync(w, null, (m) => sent.push(m as { t: string; ops?: number[][] }), () => ({}),
			{ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) });
		w.onLocalWrite = sync.record;
		w.setBlock(-1, 100, 88, STONE);
		expect(w.dropChunk(31, CZ)).toBe(true);
		sync.flushFrame();
		const ops = sent.filter((m) => m.t === 'edit').flatMap((m) => m.ops!);
		expect(ops.some((op) => op[0] === 511 && op[1] === 100 && op[2] === 88 && op[3] === STONE)).toBe(true);
		expect(ops.every((op) => op[0] >= 0 && op[0] < 512)).toBe(true);
	});

	// Red on main: setBlock(-1) is ignored, so no op is sent at all.
	it('a write at x = -1 is sent as an op at x = 511', () => {
		const w = wrapWorld();
		w.ensureChunk(31, CZ);
		const sent: Array<{ t: string; ops?: number[][] }> = [];
		const store = new Map<string, string>();
		const sync = new MpSync(w, null, (m) => sent.push(m as { t: string; ops?: number[][] }), () => ({}),
			{ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) });
		w.onLocalWrite = sync.record;
		w.setBlock(-1, 100, 88, STONE);
		sync.flushFrame();
		const ops = sent.filter((m) => m.t === 'edit').flatMap((m) => m.ops!);
		expect(ops.length).toBeGreaterThan(0);
		expect(ops.some((op) => op[0] === 511 && op[1] === 100 && op[2] === 88)).toBe(true);
		expect(ops.every((op) => op[0] >= 0 && op[0] < 512)).toBe(true);
	});
});
```

- [ ] **Step 2: Run to verify red**

Run: `npx vitest run src/game/seam-edits.test.ts`
Expected: FAIL on the sphere, dome, lake, both "refuses" placement tests and the overlay test (the two MpSync tests
are already green after A1, because `World` now canonicalises — they are red on `main`; note this in the commit body).

After Step 4, prove the straddle instrument (header Review Focus #4): in a scratch copy, change `placeBlock`'s check
back to `intersectsAabb(tx, ty, tz, playerAabb)` — expected: 2 tests FAIL ("refuses a block placed into the player
across the seam" and "a player straddling the seam at x = 0.1 …"). Restore.

- [ ] **Step 3: Implement `blast-shapes.ts`**

Imports: add `import { wrapDeltaX, nearImageX } from '../engine/world/coords';`.

`domeCells` loop body:
```ts
				const rx = ox + dx, y = oy + dy, z = oz + dz;
				const r = world.resolve(rx, y, z);
				if (!r || world.getBlock(r.x, y, z) !== AIR) continue;
				// Planet spec §A2: compare with the player box in the player's frame (nearest image).
				if (player && cellInBox(nearImageX(r.x, (player.min[0] + player.max[0]) / 2, world.wraps), y, z, player)) continue;
				out.push({ x: r.x, y, z });
```

`lakeWater`:
```ts
	const dxw = (a: number, b: number) => (world.wraps ? wrapDeltaX(a - b) : a - b);
	…rim scan: replace `if (!world.inBounds(ox + dx, y, oz + dz)) break;` with
				if (!world.resolve(ox + dx, y, oz + dz)) break;
	…`const key = (x, y, z) => \`${world.canonX(x)},${y},${z}\`;`
	…TNT scan: replace `|| !world.inBounds(x, y, z)) continue;` with `|| !world.resolve(x, y, z)) continue;`
	   and `Math.hypot(c.x - x, c.y - y, c.z - z)` with `Math.hypot(dxw(c.x, x), c.y - y, c.z - z)`
	…holds:
	const holds = (x: number, y: number, z: number): boolean => {
		const k = key(x, y, z);
		if (cand.has(k)) return true;
		return world.resolve(x, y, z) !== null && !gone.has(k) && isSolid(world.getBlock(x, y, z));
	};
```
(`cand`/`gone` are keyed through `key`, so they are canonical; the `destroyed` input is canonical from `detonate`.)

`detonate`: origin line keeps `world.inBounds(ox, oy, oz)` (the origin is a canonical TNT cell). Cell loop:
```ts
	for (const { x: rx, y, z } of cells) {
		if (rx === ox && y === oy && z === oz) continue;
		const r = world.resolve(rx, y, z);
		if (!r) continue;
		const x = r.x;
		const id = world.getBlock(x, y, z);
		const spec = BLOCKS[id]?.tnt;
		if (spec) {
			if (alreadyPrimed(x, y, z)) continue;
			const p: BlastResult['primed'][number] = { x, y, z, radius: spec.radius, blockId: id };
			if (spec.shape === 'tunnel') p.dir = chainDir(rx - ox, z - oz); // raw delta: direction, not position
			primed.push(p);
		} else if (isSolid(id) && (BLOCKS[id]?.hardness ?? 0) > 0) {
			destroyed.push({ x, y, z });
		}
	}
```

- [ ] **Step 4: Implement `actions.ts` `placeBlock`**

```ts
	const tx = hit.x + nx;
	…
	if (isSolid(world.getBlock(tx, ty, tz))) return false;
	// Planet spec §A2: the player box is in the player's frame; test the target's nearest image to it.
	if (intersectsAabb(nearImageX(tx, playerAabb.position[0], world.wraps), ty, tz, playerAabb)) return false;
	world.setBlock(tx, ty, tz, block); // World canonicalises tx
```
Import `nearImageX` from `'../engine/world/coords'`.

- [ ] **Step 5: Implement `overlay.ts`**

Every method that turns (x, z) or (cx, cz) into a chunk index uses `chunkIndexOrNeg` and bails on −1:
```ts
	set(x: number, y: number, z: number, id: BlockId, fluid: number, color: number): void {
		const { cx, cz, lx, lz } = worldToChunk(x, z);
		const ci = chunkIndexOrNeg(cx, cz);
		if (ci < 0) return; // planet spec §A2: never alias an out-of-world cell onto a real chunk
		…unchanged from `let cells = …`
	}
	get(x: number, y: number, z: number): OverlayCell | undefined {
		const { cx, cz, lx, lz } = worldToChunk(x, z);
		const ci = chunkIndexOrNeg(cx, cz);
		return ci < 0 ? undefined : this.chunks.get(ci)?.get(indexOf(lx, y, lz));
	}
```
`applyTo(c)` keeps `chunkIndex(c.cx, c.cz)` (a real chunk is canonical); `colorsIn(cx, cz)` switches to
`chunkIndexOrNeg` with an early `return out` on −1. Drop the `chunkIndex` import only if nothing else uses it.

Update `src/engine/world/apply-remote.test.ts:78`: `expect(overlay.get(-1, 40, 0)).toBeUndefined(); // out of the world: never stored (planet §A2)`.

- [ ] **Step 6: Implement `mp-sync.ts` `record` (defence in depth)**

```ts
	record = (x: number, y: number, z: number): void => {
		x = this.world.canonX(x); // World already passes canonical x; a stray caller must never reach the server (4003)
		…unchanged…
	};
```

- [ ] **Step 7: Run to verify green**

Run: `npx vitest run src/game/seam-edits.test.ts src/game/blast-shapes.test.ts src/game/tnt.test.ts src/game/tnt-tiers.test.ts src/game/toys-loop.test.ts src/game/place.test.ts src/game/actions.test.ts src/engine/world/overlay.test.ts src/engine/world/apply-remote.test.ts src/net/`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/game/blast-shapes.ts src/game/actions.ts src/engine/world/overlay.ts src/net/mp-sync.ts src/game/seam-edits.test.ts src/engine/world/apply-remote.test.ts
git commit -m "feat(game): TNT, placement, overlay and mp recording across the seam (canonical cells)"
```

---

### Task A5: The loop and the chunk scheduler — wrapped distances, canonical edits, both enqueue paths

**Files:**
- Modify: `src/game/chunk-scheduler.ts` — `chebyshev`, `orderStream`, `FrameInput`, `planFrame`
- Modify: `src/game/loop.ts` — imports; `isRemovable`; `removableCells`; constructor `withinData` predicate;
  `peek`; `wanted`; `setGraphics` (unchanged, uses canonical indices); `markChunkDirty`; `markChunkBulk`;
  `applyLightUpdate`; `markChunkDirtyAround`; `removeBlocks`; `placeBlocks`; `batchCell`; `routeBatch`;
  `placeBlock`; `boxHitsSolid`; `evict`; `loadNearbyChunks`; `flushDirtyChunks` (the `planFrame` input).
  Nothing else in `loop.ts`.
- Modify: `src/game/test-loop.ts` — `MakeLoopOpts` gains `genVersion?: number` and `spawn?: [number, number, number]`
- Test: `src/game/seam-loop.test.ts` (new); extend `src/game/chunk-scheduler.test.ts`

**Interfaces:**
- Consumes: `World.chunkIndexOf`, `World.resolve`, `World.canonX`, `World.wraps`, `chunkDistX`, `nearImageX` (A1);
  canonical `detonate` output (A4).
- Produces: `chebyshev(index, pcx, pcz, wraps = false)`, `orderStream(stream, pcx, pcz, wraps = false)`,
  `FrameInput.wraps?: boolean`; `makeLoop({ seed, genVersion, spawn })`.

**Depends on:** A1, A4 — **phase 3, after A4 is committed** (gate 2: the TNT test needs A4's canonical `detonate`;
scheduled beside A4 its implementer would fail Step 6 or edit `blast-shapes.ts`, which A4 owns). **Runs before** any
section-C task that edits `loop.ts`.

- [ ] **Step 1: Extend the test harness**

In `src/game/test-loop.ts`:
```ts
export type MakeLoopOpts = { lights?: LightRegistry | null; highlight?: FaceHighlight | null; seed?: number; jobs?: ChunkJobs | null; particles?: ParticleSystem | null; uvFor?: UvFn; genVersion?: number; spawn?: [number, number, number] };
…
	const { lights = null, highlight = null, seed, jobs = null, particles = null, uvFor = () => [0, 0, 1, 1], genVersion, spawn } = opts;
	// genVersion given → that generator (3 = a wrap world without waiting for v4); else today's rule.
	const world = seed === undefined ? new World(1) : genVersion !== undefined ? new World(seed, { height: 256, genVersion, saveVersion: 3 }) : World.create(seed);
	…
	// Height only when a spawn is given: existing seeded tests rely on today's Player(…) default (64 → y clamped to 120).
	const player = spawn ? new Player(spawn, world.height) : new Player(seed === undefined ? [260, 40, 260] : [256.5, 200, 256.5]);
```

- [ ] **Step 2: Write the failing tests**

Append to `src/game/chunk-scheduler.test.ts`:
```ts
describe('wrapped distances (planet spec §A3)', () => {
	const I = (cx: number, cz: number) => cx * 32 + cz;
	// Red on main: chebyshev(I(0, 5), 31, 5) is 31 and there is no wraps parameter.
	it('chunk 0 is one chunk from chunk 31 on a wrap world and 31 on a walled one', () => {
		expect(chebyshev(I(0, 5), 31, 5, true)).toBe(1);
		expect(chebyshev(I(0, 5), 31, 5, false)).toBe(31);
		expect(chebyshev(I(0, 5), 31, 5)).toBe(31);
		expect(orderStream(new Set([I(25, 5), I(0, 5)]), 31, 5, true)).toEqual([I(0, 5), I(25, 5)]);
	});
});
```

`src/game/seam-loop.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync, existsSync } from 'node:fs';
import { makeLoop } from './test-loop';
import { chunkIndex } from '../engine/world/coords';
import { BLOCK_BY_NAME, AIR } from '../data/blocks.data';
import { MpSync } from '../net/mp-sync';
import { LightRegistry } from '../engine/render/light-registry';
import { ChunkJobs } from '../engine/world/chunk-jobs';
import { inlineWorkerFactory } from '../engine/world/chunk-jobs.test-utils';
import { buildUvTable, uvFromTable, type AtlasJson } from '../engine/render/uv-table';
import type { World } from '../engine/world/world';

const STONE = BLOCK_BY_NAME['stone'].id;
const TNT = BLOCK_BY_NAME['tnt'].id;
const LAMP = BLOCK_BY_NAME['lamp'].id;
const CZ = 18;
if (!existsSync('public/atlas.json')) throw new Error('public/atlas.json missing: run npm run build-atlas (it is gitignored)');
const table = buildUvTable(JSON.parse(readFileSync('public/atlas.json', 'utf8')) as AtlasJson);
const flush = () => new Promise((r) => setTimeout(r, 0));

function opsOf(world: World) {
	const sent: Array<{ t: string; ops?: number[][] }> = [];
	const store = new Map<string, string>();
	const sync = new MpSync(world, null, (m) => sent.push(m as { t: string; ops?: number[][] }), () => ({}),
		{ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) });
	world.onLocalWrite = sync.record;
	return () => { sync.flushFrame(); return sent.filter((m) => m.t === 'edit').flatMap((m) => m.ops!); };
}
function clear(world: World, cxs: number[]) {
	for (const cx of cxs) { const c = world.ensureChunk(cx, CZ); c.blocks.fill(AIR); c.liquidFrontier.clear(); c.fluidMeta.clear(); c.hasLiquid = false; }
}

describe('the loop across the seam (spec §A3, §7 tests 6 and 7)', () => {
	// Red on main: loadNearbyChunks uses chunkIndexOrNeg(32, …) = -1 and evict() measures 31 chunks, so chunk 0
	// is never enqueued from chunk 31 (and would be evicted at once).
	// Red on the mutant "evict's UNMOUNT chebyshev without wraps": chunk 0 is unmounted and remounted every frame,
	// so the mesh object changes (the identity assertion).
	it('a player in chunk 31 streams, meshes and keeps chunk 0 (synchronous path)', { timeout: 120_000 }, () => {
		const { world, tick, meshes } = makeLoop({ seed: 3, genVersion: 3, spawn: [504.5, 200, CZ * 16 + 8.5] });
		expect(world.wraps).toBe(true);
		const want = chunkIndex(0, CZ);
		let mountedAt = -1;
		for (let i = 0; i < 600 && mountedAt < 0; i++) { tick(1 / 60); if (meshes().has(want)) mountedAt = i; }
		expect(mountedAt).toBeGreaterThanOrEqual(0);
		for (let i = 0; i < 600; i++) tick(1 / 60); // let the whole ring settle
		const m0 = meshes().get(want);
		expect(m0).toBeDefined(); // mounted at the end of a tick (an unwrapped evict unmounts it every tick)
		for (let i = 0; i < 120; i++) { tick(1 / 60); expect(meshes().get(want)).toBe(m0); } // never unmounted and remounted
		expect(world.getChunk(0, CZ)).toBeDefined();
	});

	// The real game streams through the worker. Red on the mutant "wanted() without wraps": the worker reply for
	// chunk 0 is discarded as unwanted and the stream starves (nothing mounts); red on "planFrame without wraps":
	// chunk 0 is ordered as 31 chunks away and mounts after chunk 27.
	it('through the worker, chunk 0 mounts no later than chunk 27 for a player in chunk 31', { timeout: 120_000 }, async () => {
		const h = makeLoop({ seed: 3, genVersion: 3, spawn: [504.5, 200, CZ * 16 + 8.5], uvFor: uvFromTable(table), jobs: new ChunkJobs(inlineWorkerFactory(), table, 2) });
		const order: number[] = [];
		const seen = new Set<number>();
		const near = chunkIndex(0, CZ), far = chunkIndex(27, CZ);
		for (let i = 0; i < 3000 && !(seen.has(near) && seen.has(far)); i++) {
			h.tick(1 / 60);
			await flush();
			for (const k of h.meshes().keys()) if (!seen.has(k)) { seen.add(k); order.push(k); }
		}
		expect(seen.has(near)).toBe(true);
		expect(seen.has(far)).toBe(true);
		expect(order.indexOf(near)).toBeLessThan(order.indexOf(far));
	});

	// Red on main: removeBlocks / placeBlocks skip x = -1 and 512 (inBounds), so the op sets are empty.
	it('remove and place across the seam produce canonical ops including the across-seam cell', () => {
		const { loop, world, player } = makeLoop({ seed: 3, genVersion: 3, spawn: [256.5, 200, 256.5] });
		clear(world, [31, 0]);
		player.position = [5.5, 100, CZ * 16 + 8.5];
		world.setBlock(511, 100, CZ * 16 + 2, STONE);
		const flushOps = opsOf(world);
		const z = CZ * 16 + 2;
		const { removed } = loop.removeBlocks([{ x: -1, y: 100, z }], { x: -1, y: 100, z });
		expect(removed).toEqual([{ x: 511, y: 100, z, blockId: STONE }]);
		const { placed } = loop.placeBlocks([{ x: 512, y: 101, z }], STONE, { x: 512, y: 101, z });
		expect(placed).toEqual([{ x: 0, y: 101, z }]);
		const ops = flushOps();
		expect(ops.some((o) => o[0] === 511 && o[1] === 100)).toBe(true);
		expect(ops.some((o) => o[0] === 0 && o[1] === 101)).toBe(true);
		expect(ops.every((o) => o[0] >= 0 && o[0] < 512)).toBe(true);
	});

	// Red on main: the blast is cut at the seam, so no op with x in 0..2 is produced.
	it('a TNT at x = 511 blasts both sides and every op is canonical', () => {
		const { loop, world, player } = makeLoop({ seed: 3, genVersion: 3, spawn: [256.5, 200, 256.5] });
		clear(world, [30, 31, 0, 1]);
		player.position = [256.5, 200, 256.5];
		const z = CZ * 16 + 8;
		for (let x = 506; x <= 517; x++) for (let y = 96; y <= 104; y++) for (let dz = -4; dz <= 4; dz++) world.setBlock(x, y, z + dz, STONE);
		world.setBlock(511, 100, z, TNT);
		const flushOps = opsOf(world);
		expect(loop.ignite({ x: 511, y: 100, z, face: 'py', distance: 1 }, 0)).toBe(true);
		loop.simulate(3.5);
		const ops = flushOps();
		expect(ops.some((o) => o[0] >= 0 && o[0] <= 2)).toBe(true);
		expect(ops.some((o) => o[0] >= 509 && o[0] <= 511)).toBe(true);
		expect(ops.every((o) => o[0] >= 0 && o[0] < 512)).toBe(true);
	});

	// Red on main: boxHitsSolid uses inBounds(-1) → false, so a remote block across the seam inside the player
	// never lifts him.
	it('a remote block at x = 511 inside a player standing at x = 0.1 lifts him', () => {
		const { loop, world, player } = makeLoop({ seed: 3, genVersion: 3, spawn: [256.5, 200, 256.5] });
		clear(world, [31, 0]);
		const z = CZ * 16 + 8;
		player.position = [0.1, 100, z + 0.5];
		loop.enqueueRemote([[511, 100, z, STONE, 0, 0], [511, 101, z, STONE, 0, 0]]);
		loop.drainRemote();
		expect(player.position[1]).toBeGreaterThanOrEqual(102);
	});

	// Section review focus: lamp colours are keyed by canonical x. Red on the mutant "GameLoop.placeBlock without
	// canonX": the lamp registers under x = -1, getColor(511, …) is null and the relight reads a white lamp.
	it('a lamp placed across the seam registers its colour at x = 511 and lights red', () => {
		const lights = new LightRegistry(new THREE.Scene());
		const { loop, world, player } = makeLoop({ seed: 3, genVersion: 3, spawn: [256.5, 200, 256.5], lights });
		clear(world, [31, 0]);
		const z = CZ * 16 + 8;
		player.position = [5.5, 100, z + 0.5];
		world.setBlock(0, 100, z, STONE);
		expect(loop.placeBlock({ x: 0, y: 100, z, face: 'nx', distance: 1 }, LAMP, '#ff0000')).toBe(true);
		expect(world.getBlock(511, 100, z)).toBe(LAMP);
		expect(lights.getColor(511, 100, z)).toBe('#ff0000');
		const c31 = world.getChunk(31, CZ)!;
		expect(c31.getBlockR(14, 100, 8)).toBeGreaterThan(c31.getBlockB(14, 100, 8));
	});
});
```

- [ ] **Step 3: Run to verify red**

Run: `npx vitest run src/game/chunk-scheduler.test.ts src/game/seam-loop.test.ts`
Expected: FAIL — scheduler `expected 31 to be 1`; streaming `mountedAt` stays −1 and the worker test never sees
chunk 0; ops tests `removed` is `[]`; lift test `y` stays 100; lamp test: no block at 511.

- [ ] **Step 4: Implement `chunk-scheduler.ts`**

```ts
import { WORLD_CHUNKS_Z, chunkDistX } from '../engine/world/coords';
…
/** Chebyshev distance in chunks from a flat chunk index to the player's chunk; x wraps on a wrap world. */
export function chebyshev(index: number, playerCx: number, playerCz: number, wraps = false): number {
	const cx = Math.floor(index / WORLD_CHUNKS_Z),
		cz = index % WORLD_CHUNKS_Z;
	return Math.max(chunkDistX(cx, playerCx, wraps), Math.abs(cz - playerCz));
}

export function orderStream(stream: Iterable<number>, playerCx: number, playerCz: number, wraps = false): number[] {
	…for (const i of stream) items.push({ i, d: chebyshev(i, playerCx, playerCz, wraps), k: k++ });…
}
```
`FrameInput` gains `/** Planet spec §A3: wrap x distances. */ wraps?: boolean;` and both `orderStream` calls in
`planFrame` pass `input.wraps ?? false`.

- [ ] **Step 5: Implement `loop.ts`** (only these functions)

1. Imports: `import { chunkIndex, WORLD_CHUNKS_Z, chunkDistX, nearImageX } from '../engine/world/coords';`
   (remove `chunkIndexOrNeg`).
2. `isRemovable`:
```ts
export function isRemovable(world: World, x: number, y: number, z: number): boolean {
	const r = world.resolve(x, y, z);
	if (!r) return false;
	return isRemovableId(world.getBlock(r.x, y, z));
}
```
   `removableCells`: `(x, y, z) => (world.resolve(x, y, z) ? world.getBlock(x, y, z) : -1)`.
3. Constructor `withinData` predicate:
```ts
			(x, z) => {
				const pcx = Math.floor(this.player.position[0] / 16), pcz = Math.floor(this.player.position[2] / 16);
				return Math.max(chunkDistX(Math.floor(x / 16), pcx, this.world.wraps), Math.abs(Math.floor(z / 16) - pcz)) <= DATA_RADIUS;
			},
```
4. `peek`: first line `x = this.world.canonX(x);` (after the y check).
5. `wanted(i)`: pass `this.world.wraps` as the 4th `chebyshev` argument.
6. `markChunkDirty` and `markChunkBulk`: `const i = this.world.chunkIndexOf(cx, cz);`.
7. `applyLightUpdate`: first line `x = this.world.canonX(x);`.
8. `markChunkDirtyAround`: first line `wx = this.world.canonX(wx);` (the `cx ± 1` calls then wrap through
   `chunkIndexOf` inside `markChunkDirty`).
9. `removeBlocks` loop:
```ts
		for (const cell of cells) {
			const r = this.world.resolve(cell.x, cell.y, cell.z);
			if (!r || !isRemovable(this.world, r.x, r.y, r.z)) continue;
			const { x, y, z } = r;
			…unchanged body (getBlock, clearBlockEffects, setBlock(AIR), removed.push, batchCell)…
		}
```
10. `placeBlocks` loop:
```ts
		const px = this.player.position[0];
		for (const cell of cells) {
			const r = this.world.resolve(cell.x, cell.y, cell.z);
			if (!r) continue;
			const { x, y, z } = r;
			if (this.world.getBlock(x, y, z) !== AIR || cellInBox(nearImageX(x, px, this.world.wraps), y, z, box)) continue;
			…unchanged…
		}
```
11. `batchCell`: the edge loop uses `const i = on ? this.world.chunkIndexOf(ex, ez) : -1;` (x is canonical here;
    `this.world.getChunk(cx + 1, …)` already wraps).
12. `routeBatch`: `const a = this.world.chunkIndexOf(Math.floor(this.world.canonX(anchor.x) / 16), Math.floor(anchor.z / 16));`
13. `placeBlock` (the GameLoop method): `const x = this.world.canonX(hit.x + dx), y = hit.y + dy, z = hit.z + dz;`
14. `boxHitsSolid`: replace `this.world.inBounds(bx, by, bz)` with `this.world.resolve(bx, by, bz) !== null`
    (`getBlock` with the raw `bx` wraps).
15. `evict`: the three `chebyshev(i, pcx, pcz)` calls and the UNMOUNT one get `this.world.wraps`; the DATA ring:
    `Math.max(chunkDistX(c.cx, pcx, this.world.wraps), Math.abs(c.cz - pcz)) > DATA_RADIUS`.
16. `loadNearbyChunks`: both `chunkIndexOrNeg(…)` become `this.world.chunkIndexOf(…)`.
17. `flushDirtyChunks`: add `wraps: this.world.wraps,` to the `planFrame` input object.
18. Two comments name the old helper: the doc comment on the chunk-index sets (≈ line 82, "only ever filled through
    chunkIndexOrNeg") and the one in `prepareChunk` (≈ 988, "Indices only ever come from chunkIndexOrNeg"). Both now
    say `World.chunkIndexOf`.

After editing: `grep -nE 'chunkIndexOrNeg|inBounds\(' src/game/loop.ts` must print nothing (comments included).

- [ ] **Step 6: Run to verify green, the named mutants, and the whole loop suite**

Run: `npx vitest run src/game/chunk-scheduler.test.ts src/game/seam-loop.test.ts` — expected: PASS (≈ 20 s).

Then each mutant, one at a time in `loop.ts`, restoring after each (measured at gate-2 repair, every one red):

| Mutant (in `loop.ts`) | Expected failing test |
|---|---|
| `evict`: `chebyshev(i, pcx, pcz) > UNMOUNT_RADIUS` (no `wraps`) | sync: `expected undefined to be defined`; worker test too |
| `wanted()`: no `this.world.wraps` argument | worker: chunk 0 never mounts |
| `flushDirtyChunks`: drop `wraps: this.world.wraps` from the `planFrame` input | worker: chunk 0 mounts after chunk 27 |
| `placeBlock`: `const x = hit.x + dx` (no `canonX`) | lamp: colour not at 511 |

Run: `npx vitest run src/game/`
Expected: PASS (existing loop/eviction/toys/remote-batch suites use the default v1 world and are unaffected).

- [ ] **Step 7: Commit**

```bash
git add src/game/chunk-scheduler.ts src/game/loop.ts src/game/test-loop.ts src/game/chunk-scheduler.test.ts src/game/seam-loop.test.ts
git commit -m "feat(loop): wrapped ring distances, canonical edits and both enqueue paths across the seam"
```

---

### Task A6: The player wraps instead of hitting the wall; spawn search, audio and minimap

**Files:**
- Modify: `src/game/safe-spawn.ts` — `sanitizeSpawn`, `findSafeSpawn`
- Modify: `src/game/player.ts` — new `ceiling` field; `update` (the sanitize call ≈ 197)
- Modify: `src/game/mp-spawn.ts` — `resolveNear`
- Modify: `src/audio/game-audio.ts` — `dist`
- Modify: `src/ui/minimap.ts` — `drawDot` (other-player marker)
- Test: `src/game/seam-player.test.ts` (new)

**Interfaces:**
- Consumes: `wrapX`, `wrapDeltaX`, `World.wraps`, `World.resolve`, `World.canonX` (A1).
- Produces: `sanitizeSpawn(pos, height = 64, opts: { wraps?: boolean; ceiling?: number } = {})`;
  `Player.ceiling: number | null = null` (null → `skyCeilingY(height)`; section C sets it to 600 on wrap worlds with
  far land on); `findSafeSpawn` returns canonical x on wrap worlds.

**Depends on:** A1.

- [ ] **Step 1: Write the failing tests**

`src/game/seam-player.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Player, sanitizeSpawn, findSafeSpawn, skyCeilingY, type Keys } from './player';
import { World } from '../engine/world/world';
import { toMap } from '../ui/minimap-model';
import { indexOf, nearImageX, wrapDeltaX } from '../engine/world/coords';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import { resolveMpSpawn } from './mp-spawn';

const FWD = new THREE.Vector3(0, 0, -1);
const RIGHT = new THREE.Vector3(1, 0, 0);
const STONE = BLOCK_BY_NAME['stone'].id;
const left = (): Keys => ({ forward: false, back: false, left: true, right: false, jump: false });
const wrapWorld = () => new World(1, { height: 256, genVersion: 3, saveVersion: 3 });

describe('the player across the seam (spec §A4)', () => {
	// Red on main: sanitizeSpawn clamps x to 0.5 (the invisible wall).
	it('flying west from x = 0.2 comes out at x ≈ 511.x on a wrap world', () => {
		const w = wrapWorld();
		const p = new Player([0.2, 200, 300.5], w.height);
		p.toggleFly();
		for (let i = 0; i < 6; i++) p.update(1 / 20, w, left(), FWD, RIGHT);
		expect(p.position[0]).toBeGreaterThan(505);
		expect(p.position[0]).toBeLessThan(512);
	});
	it('a walled world (v2) still clamps at 0.5', () => {
		const w = new World(1, { height: 256, genVersion: 2 });
		const p = new Player([0.7, 200, 300.5], w.height);
		p.toggleFly();
		for (let i = 0; i < 6; i++) p.update(1 / 20, w, left(), FWD, RIGHT);
		expect(p.position[0]).toBe(0.5);
	});
	// Red on main: the 3rd argument does not exist (x clamps to 0.5 / 511.5, the ceiling is always 312).
	it('sanitizeSpawn wraps x (never 512), clamps z, and honours an explicit ceiling', () => {
		expect(sanitizeSpawn([-0.25, 100, 600], 256, { wraps: true })).toEqual([511.75, 100, 511.5]);
		expect(sanitizeSpawn([512, 100, 5], 256, { wraps: true })[0]).toBe(0);
		expect(sanitizeSpawn([-1e-14, 100, 5], 256, { wraps: true })[0]).toBe(0);
		expect(sanitizeSpawn([-0.25, 100, 5], 256)).toEqual([0.5, 100, 5]);
		expect(sanitizeSpawn([5, 900, 5], 256, { wraps: true, ceiling: 600 })[1]).toBe(600);
		expect(sanitizeSpawn([5, 900, 5], 256, { wraps: true })[1]).toBe(skyCeilingY(256));
	});
	// Red on main: there is no ceiling field, so the clamp drops him to skyCeilingY(256) = 312.
	it('Player.ceiling, when set, is the clamp', () => {
		const w = wrapWorld();
		const p = new Player([100.5, 200, 300.5], w.height); // the constructor clamps to 312: place him after
		p.ceiling = 600;
		p.position = [100.5, 590, 300.5];
		p.toggleFly();
		p.update(1 / 20, w, { forward: true, back: false, left: false, right: false, jump: false }, new THREE.Vector3(0, 1, 0), RIGHT);
		expect(p.position[1]).toBeGreaterThan(590);
		expect(p.position[1]).toBeLessThanOrEqual(600);
	});
	// Columns x 0..5 of chunk 0 (z 288..319) are emptied top to bottom, so the nearest ground to (0.5, 300.5) is
	// across the seam at x = 511. Red on main: the spiral skips nx < 0 and walks east to x = 6.5. Red on a build that
	// forgets canonX in the return: x = -0.5.
	it('findSafeSpawn near the seam finds the ground across it and returns canonical x', () => {
		const w = wrapWorld();
		for (const cz of [18, 19]) {
			const c = w.ensureChunk(0, cz);
			for (let y = 0; y < 256; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx <= 5; lx++) c.blocks[indexOf(lx, y, lz)] = AIR;
		}
		const s = findSafeSpawn(w, [0.5, 255, 300.5]);
		expect(s[0]).toBe(511.5);
		expect(Math.abs(s[2] - 300.5)).toBeLessThanOrEqual(1);
	});
});

describe('multiplayer "near" spawn onto a friend across the seam (header Review Focus #5)', () => {
	// The friend stands at x = 511.8 facing east (+x), on a stone floor that runs across the seam. Red on main:
	// inBounds(514…517) is false for every forward spot, so the kid lands ON the friend (x = 511.8, 0 blocks away).
	it('lands canonical, 3–6 blocks away by wrapped distance, across the seam', () => {
		const w = wrapWorld();
		const CZ = 18, z = CZ * 16 + 8;
		for (const cx of [30, 31, 0, 1]) {
			const c = w.ensureChunk(cx, CZ);
			c.blocks.fill(AIR); c.fluidMeta.clear(); c.liquidFrontier.clear(); c.hasLiquid = false;
			for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) c.blocks[indexOf(lx, 99, lz)] = STONE;
		}
		const r = resolveMpSpawn(w, 1, { mode: 'near', x: 511.8, y: 100, z: z + 0.5, yaw: -Math.PI / 2, pitch: 0 });
		expect(r.pos[0]).toBeGreaterThanOrEqual(0);
		expect(r.pos[0]).toBeLessThan(512);
		expect(r.pos[0]).not.toBe(0.5);
		const d = Math.hypot(wrapDeltaX(r.pos[0] - 511.8), r.pos[2] - (z + 0.5));
		expect(d).toBeGreaterThanOrEqual(3);
		expect(d).toBeLessThanOrEqual(6);
		expect(r.pos[1]).toBe(100);
	});
});

describe('minimap marker across the seam', () => {
	// Pins the helper drawDot uses (`nearImageX(o.x, px, wraps)`); the one-line call in drawDot is checked in review.
	// Red with the raw o.x: a friend 2 blocks east across the seam is pinned to the west rim.
	it('a friend at x = 1 seen from x = 511 is 2 blocks east, not 510 west', () => {
		const px = 511;
		const p = toMap(px, 300, 0, nearImageX(1, px, true), 300, 48, 60);
		expect(p.clamped).toBe(false);
		expect(p.x).toBeGreaterThan(0);
		expect(toMap(px, 300, 0, nearImageX(1, px, false), 300, 48, 60).clamped).toBe(true);
	});
});
```
(The minimap test pins the helper `drawDot` uses, `nearImageX`; the one-line call in `drawDot` is checked in review —
`drawDot` is private canvas drawing and is exercised end to end by B6's two-client run.)

- [ ] **Step 2: Run to verify red**

Run: `npx vitest run src/game/seam-player.test.ts`
Expected: FAIL — `expected 0.5 to be greater than 505`; `sanitizeSpawn` 3rd argument ignored; `p.ceiling` clamp at
312; `findSafeSpawn` returns `6.5` (it walks east instead of across the seam); the near spawn returns the friend's
own spot `511.8` (0 blocks away).

After Steps 3–5, the named mutants (each restored after): `findSafeSpawn` with today's `nx < 0 || nx > 511` skip →
the seam spawn test FAILS; returning `nx + 0.5` without `canonX` → FAILS (`-0.5`); `resolveNear` with today's
`inBounds(bx, 0, bz)` → the near-spawn test FAILS.

- [ ] **Step 3: Implement `safe-spawn.ts`**

```ts
import type { World } from '../engine/world/world';
import { wrapX } from '../engine/world/coords';
…
export type SpawnOpts = { wraps?: boolean; ceiling?: number };

/** Brings a saved spawn back into the world, repairing already-broken saves. Wrap worlds wrap x (planet §A4). */
export function sanitizeSpawn(pos: [number, number, number], height = 64, opts: SpawnOpts = {}): [number, number, number] {
	const x = opts.wraps ? (Number.isFinite(pos[0]) ? wrapX(pos[0]) : 256) : clamp(pos[0], WORLD_MIN_XZ, WORLD_MAX_XZ);
	return [
		x,
		clamp(pos[1], VOID_FLOOR_Y, opts.ceiling ?? skyCeilingY(height)),
		clamp(pos[2], WORLD_MIN_XZ, WORLD_MAX_XZ),
	];
}
```
`findSafeSpawn`:
```ts
	const [dx, dy, dz] = sanitizeSpawn(desired, world.height, { wraps: world.wraps });
	…spiral:
				const nx = Math.floor(dx) + ox;
				const nz = Math.floor(dz) + oz;
				if ((!world.wraps && (nx < 0 || nx > 511)) || nz < 0 || nz > 511) continue;
				const g = groundAt(nx + 0.5, nz + 0.5, top);
				if (g !== null) return [world.canonX(nx) + 0.5, g, nz + 0.5];
```
(`safe-spawn.ts` stays three-free: `coords.ts` imports nothing heavy.)

- [ ] **Step 4: Implement `player.ts`**

Field, next to `launchedFrom`:
```ts
	/** Planet spec §C4: the y clamp; null = skyCeilingY(height). Set by main.ts on wrap worlds with far land on. */
	ceiling: number | null = null;
```
In `update`, the clamp:
```ts
		const [cx, cy, cz] = sanitizeSpawn(this.position, world.height, { wraps: world.wraps, ceiling: this.ceiling ?? undefined });
```
(The comment above it changes to: "Keep the player inside the world: z and y are clamped; on a wrap world x wraps.")

- [ ] **Step 5: Implement `mp-spawn.ts` `resolveNear`**

```ts
			const bx = Math.floor(t.x + dirX * d), bz = Math.floor(t.z + dirZ * d);
			const key = world.canonX(bx) * 4096 + bz;
			…
			const cx = bx + 0.5, cz = bz + 0.5; // raw: distance and yaw are measured in the target's frame
			const dist = Math.hypot(cx - t.x, cz - t.z);
			if (dist < NEAR_MIN || dist > NEAR_MAX) continue;
			const r = world.resolve(bx, 0, bz);
			if (!r) continue;
			const g = groundAt(world, r.x, bz, feetY);
			if (g === null) continue;
			return { pos: [r.x + 0.5, g + 1, cz], yaw: yawToward(cx, cz, t.x, t.z), pitch: 0 };
```
`groundAt` keeps `world.inBounds(x, y, z)` (x is canonical now).

- [ ] **Step 6: Implement `game-audio.ts` `dist` and `minimap.ts` `drawDot`**

`game-audio.ts`:
```ts
	private dist(x: number, y: number, z: number): number {
		const [ex, ey, ez] = this.player.eyePosition();
		const dx = x + 0.5 - ex;
		return Math.hypot(this.world.wraps ? wrapDeltaX(dx) : dx, y + 0.5 - ey, z + 0.5 - ez);
	}
```
(import `wrapDeltaX` next to `worldToChunk`; the samplers need no change — `worldToChunk` gives a positive `lx` and
`World.getChunk` wraps.)

`minimap.ts` `drawDot`: the minimap needs to know the world wraps. It is constructed once, at `src/main.ts:950`
(`new Minimap(app, colorTableFromAtlas(atlas))`), without the world: add a third constructor parameter
`private readonly wraps = false` and pass `world.wraps` there (this is the only `main.ts` edit in A6).
```ts
		const ox = nearImageX(o.x, px, this.wraps); // planet §A3: a friend across the seam is near, not 510 blocks away
		const p = toMap(px, pz, yaw, ox, o.z, MAP_RADIUS_BLOCKS, RADIUS);
```
(import `nearImageX` from `'../engine/world/coords'`.)

- [ ] **Step 7: Run to verify green**

Run: `npx vitest run src/game/seam-player.test.ts src/game/player.test.ts src/game/mp-spawn.test.ts src/game/pads.test.ts src/game/pads.loop.test.ts src/ui/`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/game/safe-spawn.ts src/game/player.ts src/game/mp-spawn.ts src/audio/game-audio.ts src/ui/minimap.ts src/main.ts src/game/seam-player.test.ts
git commit -m "feat(player): wrap x on wrap worlds; ceiling field; seam-aware spawn search, audio and minimap"
```

---

### Task A7: Unknown generators fail closed; saves refuse non-canonical chunks

**Files:**
- Create: `src/persistence/gen-guard.ts`, `src/persistence/save-guard.ts`
- Modify: `src/persistence/errors.ts` (add `SaveTooNew`)
- Modify: `src/persistence/dual.ts` — `loadWorld` (gen checks), `saveWorld` (snapshot guard)
- Modify: `src/persistence/localStorage.ts` — `saveLocalSync` (snapshot guard), `saveWorld` (map the new error)
- Modify: `src/game/continue-policy.ts` (`SaveTooNew` → the child-friendly message)
- Modify: `src/game/apply-save.ts` — `worldFromSave` (defence in depth)
- Test: `src/persistence/gen-guard.test.ts`, `src/persistence/save-guard.test.ts` (new)
- **Not** `src/main.ts` (gate 2): the multiplayer welcome refusal is B2's `MpClient` check alone (fatal 4005 → the
  "updated" screen). A second check in `onSnapshot` was dead code with a different message.

**Interfaces:**
- Consumes: `isKnownGen`, `worldWraps` (G1); `wrapX` (A1).
- Produces:
  ```ts
  // gen-guard.ts
  export const NEWER_GAME_MESSAGE = 'This world needs a newer game. Ask a grown-up to reload.';
  export function unknownGen(meta: { genVersion?: unknown } | null | undefined): boolean;
  // errors.ts
  export class SaveTooNew extends Error {}            // name 'SaveTooNew'
  // save-guard.ts
  export function checkSnapshot(save: WorldSave, wraps: boolean): string | null;   // null = ok
  export function canonicalPlayer(save: WorldSave, wraps: boolean): WorldSave;     // player.x wrapped on wrap worlds
  ```

**Depends on:** G1, G2 (the "known generator (4)" test needs `isKnownGen(4)`), A1. Phase 4.

**Spec §A7 (amended after gate 2):** player x is *normalised* (wrapped) on save, never a reason to refuse; a bad
chunk refuses the whole snapshot. Kept as "refuse whole" (gate 2 left it open): remapping a stray chunk could
overwrite the real chunk it aliases, and dropping it silently loses that chunk's edits; refusing keeps the previous
copy intact and reports "Saved on this device: error", the same pattern as the existing shrink guard.

- [ ] **Step 1: Write the failing tests**

`src/persistence/gen-guard.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { DualAdapter } from './dual';
import { LocalStorageAdapter } from './localStorage';
import type { CloudAdapter } from './cloud';
import type { WorldSave } from './adapter';
import { SaveTooNew } from './errors';
import { NEWER_GAME_MESSAGE } from './gen-guard';
import { resolveContinue } from '../game/continue-policy';

const ID = '22222222-2222-4222-8222-222222222222';
class MemStorage {
	store = new Map<string, string>();
	getItem(k: string) { return this.store.get(k) ?? null; }
	setItem(k: string, v: string) { this.store.set(k, v); }
	removeItem(k: string) { this.store.delete(k); }
	key(i: number) { return [...this.store.keys()][i] ?? null; }
	get length() { return this.store.size; }
}
function v3(gen: number, over: Partial<WorldSave> = {}): WorldSave {
	const blocks = new Uint16Array(16 * 256 * 16); blocks[0] = 3;
	return { version: 3, height: 256, genVersion: gen, id: ID, seed: 1, name: 'Planet', createdAt: 1, updatedAt: 2000,
		player: { x: 260.5, y: 200, z: 260.5, yaw: 0, pitch: 0, hotbar: [1], selected: 0 }, chunks: [{ cx: 16, cz: 16, blocks }], ...over };
}
/** A cloud leg that records every write. */
function recordingCloud(copy: WorldSave | null, writes: string[]): CloudAdapter {
	return {
		loadWorld: async () => copy,
		saveWorld: async (s: WorldSave) => { writes.push(`PUT ${s.id}`); return { local: 'ok', cloud: 'ok' }; },
		listWorlds: async () => [],
		markUnsynced: () => {}, generationFor: () => '9',
		encode: (s: WorldSave) => new LocalStorageAdapter(new MemStorage() as unknown as Storage).encode(s),
	} as unknown as CloudAdapter;
}

// Spec §A6 / §7 test 10. Red on main: gen 99 is returned as a loadable world (the RangeError only comes later, in
// the game), and the diverging fixture forks (a new local world + a PUT) first. Red on the mutant "refuse after
// arbitration": the diverging and the cloud-stamped fixtures write before the refusal.
describe('unknown generator versions fail closed before anything is written', () => {
	const cases: Array<{ name: string; local: WorldSave | null; cloud: WorldSave | null }> = [
		{ name: 'local only', local: v3(99), cloud: null },
		{ name: 'cloud only', local: null, cloud: v3(99) },
		{ name: 'both, same chunks', local: v3(99), cloud: v3(99, { updatedAt: 1000 }) },
		// Gate 2: DualAdapter.adopt stamps the local copy only when the cloud copy carries a generation. Red on the
		// mutant "refuse after arbitration": the stamp changes the local meta key before the refusal.
		{ name: 'both, same chunks, cloud stamped', local: v3(99), cloud: v3(99, { updatedAt: 1000, lastSyncedGeneration: '7' }) },
		{ name: 'both, diverging, no stamp', local: v3(99, { chunks: [{ cx: 16, cz: 16, blocks: new Uint16Array(65536).fill(1) }] }), cloud: v3(99, { lastSyncedGeneration: '7' }) },
		{ name: 'zero chunks local', local: v3(99, { chunks: [] }), cloud: null },
		{ name: 'zero chunks cloud', local: null, cloud: v3(99, { chunks: [] }) },
	];
	for (const c of cases) {
		it(c.name, async () => {
			const storage = new MemStorage();
			const local = new LocalStorageAdapter(storage as unknown as Storage);
			if (c.local) local.saveLocalSync(c.local);
			const before = new Map(storage.store);
			const writes: string[] = [];
			const dual = new DualAdapter(local, recordingCloud(c.cloud, writes));
			await expect(dual.loadWorld(ID)).rejects.toBeInstanceOf(SaveTooNew);
			expect(writes).toEqual([]);
			expect(new Map(storage.store)).toEqual(before);
		});
	}
	it('a known generator (4) still loads', async () => {
		const local = new LocalStorageAdapter(new MemStorage() as unknown as Storage);
		local.saveLocalSync(v3(4));
		const dual = new DualAdapter(local, recordingCloud(null, []));
		expect((await dual.loadWorld(ID))?.genVersion).toBe(4);
	});
	it('the menu shows the one-sentence message', () => {
		const d = resolveContinue({ error: new SaveTooNew('gen 99') }, 'Planet');
		expect(d).toEqual({ ok: false, notice: NEWER_GAME_MESSAGE });
	});
});
```

`src/persistence/save-guard.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { LocalStorageAdapter } from './localStorage';
import { DualAdapter } from './dual';
import type { CloudAdapter } from './cloud';
import type { WorldSave } from './adapter';
import { checkSnapshot, canonicalPlayer } from './save-guard';

const ID = '33333333-3333-4333-8333-333333333333';
class MemStorage {
	store = new Map<string, string>();
	getItem(k: string) { return this.store.get(k) ?? null; }
	setItem(k: string, v: string) { this.store.set(k, v); }
	removeItem(k: string) { this.store.delete(k); }
	key(i: number) { return [...this.store.keys()][i] ?? null; }
	get length() { return this.store.size; }
}
const chunk = (cx: number, cz: number) => ({ cx, cz, blocks: new Uint16Array(16 * 256 * 16).fill(1) });
function save(chunks = [chunk(16, 16)], x = 260.5): WorldSave {
	return { version: 3, height: 256, genVersion: 4, id: ID, seed: 1, name: 'P', createdAt: 1, updatedAt: 2,
		player: { x, y: 200, z: 260.5, yaw: 0, pitch: 0, hotbar: [1], selected: 0 }, chunks };
}

// Spec §A7 / §7 test 11. Red on main: saveLocalSync writes ":chunk:32:16", after which applySave refuses the
// whole world (SaveCorrupt) — a local-only world is bricked.
describe('saves refuse non-canonical chunks', () => {
	it('checkSnapshot names the bad chunk', () => {
		expect(checkSnapshot(save(), true)).toBeNull();
		expect(checkSnapshot(save([chunk(32, 16)]), true)).toMatch(/32,16/);
		expect(checkSnapshot(save([chunk(-1, 16)]), true)).toMatch(/-1,16/);
		expect(checkSnapshot(save([{ cx: 1, cz: 1, blocks: new Uint16Array(10) }]), true)).toMatch(/length/);
	});
	for (const bad of [32, -1]) {
		it(`saveLocalSync refuses a cx = ${bad} chunk and leaves every key untouched`, () => {
			const storage = new MemStorage();
			const local = new LocalStorageAdapter(storage as unknown as Storage);
			local.saveLocalSync(save());
			const before = new Map(storage.store);
			expect(() => local.saveLocalSync(save([chunk(16, 16), chunk(bad, 16)]))).toThrow('NON_CANONICAL_SNAPSHOT');
			expect(new Map(storage.store)).toEqual(before);
		});
	}
	it('DualAdapter.saveWorld reports an error, writes neither leg', async () => {
		const storage = new MemStorage();
		const local = new LocalStorageAdapter(storage as unknown as Storage);
		local.saveLocalSync(save());
		const before = new Map(storage.store);
		let puts = 0;
		const cloud = { saveWorld: async () => { puts++; }, generationFor: () => undefined, markUnsynced: () => {},
			encode: (s: WorldSave) => local.encode(s) } as unknown as CloudAdapter;
		const r = await new DualAdapter(local, cloud).saveWorld(save([chunk(32, 16)]));
		expect(r).toEqual({ local: 'error', cloud: 'skipped' });
		expect(puts).toBe(0);
		expect(new Map(storage.store)).toEqual(before);
	});
	it('canonicalPlayer wraps x on wrap worlds only (deviation: normalise, never refuse)', () => {
		expect(canonicalPlayer(save(undefined, 512.25), true).player.x).toBe(0.25);
		expect(canonicalPlayer(save(undefined, 512.25), false).player.x).toBe(512.25);
	});
});
```

- [ ] **Step 2: Run to verify red**

Run: `npx vitest run src/persistence/gen-guard.test.ts src/persistence/save-guard.test.ts`
Expected: FAIL — `Cannot find module './gen-guard'` / `'./save-guard'`. Against `main` with the modules stubbed, the
"diverging" case shows `writes = ['PUT …']` and a new local key — that is the red the commit body records.

After Steps 3–6, the named mutants (each restored after; measured at the gate-2 repair):
- "refuse after arbitration": delete the two `refuseUnknownGen(…)` calls from `loadWorld`, rename it
  `loadWorldInner`, and add `async loadWorld(id) { const r = await this.loadWorldInner(id); refuseUnknownGen(r, 'local'); return r; }`
  → `gen-guard.test.ts` FAILS on "both, same chunks, cloud stamped" and "both, diverging, no stamp".
- no guard in `saveLocalSync` (delete the `if (bad) { … throw … }` block) → `save-guard.test.ts` FAILS on both
  "saveLocalSync refuses a cx = …" tests.

- [ ] **Step 3: Implement the guards**

`src/persistence/errors.ts` (append):
```ts
/** A world made by a newer game (unknown genVersion). Refused before any write (planet spec §A6). */
export class SaveTooNew extends Error {
	constructor(msg: string) {
		super(msg);
		this.name = 'SaveTooNew';
	}
}
```

`src/persistence/gen-guard.ts`:
```ts
import { isKnownGen } from '../engine/world/generation';

/** One short message a child can hand to a parent (planet spec §A6; wording from the gate-2 player review). */
export const NEWER_GAME_MESSAGE = 'This world needs a newer game. Ask a grown-up to reload.';

/** True when a loaded record names a generator this bundle does not have. */
export function unknownGen(meta: { genVersion?: unknown } | null | undefined): boolean {
	return !!meta && !isKnownGen(meta.genVersion);
}
```

`src/persistence/save-guard.ts`:
```ts
import type { WorldSave } from './adapter';
import { WORLD_CHUNKS_X, WORLD_CHUNKS_Z, blocksPerChunk, wrapX } from '../engine/world/coords';

/**
 * Planet spec §A7: every chunk of a snapshot is in the world and the right length, or the whole save is refused
 * (a stray cx = 32 written to localStorage makes applySave refuse the world on the next load). null = ok.
 */
export function checkSnapshot(save: WorldSave, _wraps: boolean): string | null {
	const len = blocksPerChunk(save.height);
	for (const c of save.chunks) {
		if (!Number.isInteger(c.cx) || !Number.isInteger(c.cz) || c.cx < 0 || c.cx >= WORLD_CHUNKS_X || c.cz < 0 || c.cz >= WORLD_CHUNKS_Z) {
			return `chunk ${String(c.cx)},${String(c.cz)} is outside the world`;
		}
		if (c.blocks.length !== len) return `chunk ${c.cx},${c.cz} has length ${c.blocks.length}, needs ${len}`;
	}
	return null;
}

/** Wrap worlds: the saved player x is canonical (normalised, never a reason to refuse — see the plan's deviation note). */
export function canonicalPlayer(save: WorldSave, wraps: boolean): WorldSave {
	if (!wraps || !save.player || !Number.isFinite(save.player.x)) return save;
	const x = wrapX(save.player.x);
	return x === save.player.x ? save : { ...save, player: { ...save.player, x } };
}
```

- [ ] **Step 4: Wire the gen check into `DualAdapter.loadWorld`**

```ts
import { SaveCorrupt, SaveMismatch, SaveTooNew } from './errors';
import { unknownGen } from './gen-guard';
…
/** Planet spec §A6: checked on each copy as soon as it is read, before any arbitration, adoption, fork or stamp. */
function refuseUnknownGen(copy: WorldSave | null, leg: 'local' | 'cloud'): void {
	if (unknownGen(copy)) throw new SaveTooNew(`${leg} copy of ${copy!.id} has genVersion ${String(copy!.genVersion)}`);
}
```
In `loadWorld`: right after the `try { localCopy = await this.local.loadWorld(id); } catch …` block, add
`refuseUnknownGen(localCopy, 'local');`. Right after the successful `cloudCopy = await this.cloud.loadWorld(id);`
(inside the `try`, as its next statement), add `refuseUnknownGen(cloudCopy, 'cloud');` — and make the `catch` rethrow a
`SaveTooNew` unchanged: first line of the catch `if (err instanceof SaveTooNew) throw err;`.

- [ ] **Step 5: Wire the snapshot guard into both save paths**

`LocalStorageAdapter.saveLocalSync`, after the legacy-id check:
```ts
		const bad = checkSnapshot(save, worldWraps(save.genVersion));
		if (bad) {
			console.error('saveLocalSync refused a non-canonical snapshot:', bad);
			throw new Error('NON_CANONICAL_SNAPSHOT');
		}
		save = canonicalPlayer(save, worldWraps(save.genVersion));
```
(`save` is a parameter; reassigning it is fine. Imports: `checkSnapshot, canonicalPlayer` from `./save-guard`,
`worldWraps` from `'../engine/world/generation'`.) `LocalStorageAdapter.saveWorld`: map it like the shrink —
`if ((err as Error).message === 'SUSPICIOUS_SHRINK' || (err as Error).message === 'NON_CANONICAL_SNAPSHOT') return { local: 'error', cloud: 'skipped' };`

`DualAdapter.saveWorld`, first lines:
```ts
		const wraps = worldWraps(save.genVersion);
		const bad = checkSnapshot(save, wraps);
		if (bad) {
			console.error('saveWorld refused a non-canonical snapshot:', bad);
			return { local: 'error', cloud: 'skipped' };
		}
		save = canonicalPlayer(save, wraps);
```
`forkLocalCopy` calls `this.local.saveLocalSync` and is covered by the same guard.

- [ ] **Step 6: The menu message and the defence in depth**

`src/game/continue-policy.ts`:
```ts
import { SaveMismatch, SaveTooNew } from '../persistence/errors';
import { NEWER_GAME_MESSAGE } from '../persistence/gen-guard';
…
		if (err instanceof SaveTooNew) return { ok: false, notice: NEWER_GAME_MESSAGE };
```
(placed before the `SaveMismatch` branch).

`src/game/apply-save.ts` `worldFromSave`:
```ts
export function worldFromSave(save: WorldSave): World {
	if (!isKnownGen(save.genVersion)) throw new SaveTooNew(`genVersion ${String(save.genVersion)}`);
	return new World(save.seed, { height: save.height, genVersion: save.genVersion, saveVersion: save.version });
}
```

- [ ] **Step 7: Run to verify green**

Run: `npx vitest run src/persistence/ src/game/continue-policy.test.ts src/game/apply-save.test.ts`
Expected: PASS. Then `npx tsc -p tsconfig.json --noEmit` — expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add src/persistence/gen-guard.ts src/persistence/save-guard.ts src/persistence/errors.ts src/persistence/dual.ts src/persistence/localStorage.ts src/persistence/gen-guard.test.ts src/persistence/save-guard.test.ts src/game/continue-policy.ts src/game/apply-save.ts
git commit -m "feat(persistence): refuse unknown generators before any write; refuse non-canonical chunk snapshots"
```

---

### Task A8: The save API refuses a PUT that changes a world's height or generator

**Files:**
- Modify: `api/src/handlers.ts` — `StoredWorld` type (≈ 389), the PUT handler after `shrinkGuard` (≈ 318), new
  `identityGuard`
- Test: `api/src/handlers.test.ts` (append inside the existing `/v3/worlds` describe block, after ≈ line 255)

**Interfaces:** Produces `400 { code: 'IDENTITY_CHANGED' }` for a `/v3/worlds` PUT whose `height` or `genVersion`
differs from the stored record's. Consumes nothing from other tasks.

**Depends on:** nothing (can run in parallel with everything). Deploying the API is Julien's call.

- [ ] **Step 1: Write the failing test**

Insert into the `describe('worlds API v3', …)` block of `api/src/handlers.test.ts`, just before
`it('applies the shrink guard on /v3', …)`. The block's PUT helper is `put3(w, headers)` (on staging c4ed8d3):
```ts
	// Planet spec §A7: "v3 is frozen" insurance. Red on main: the 4 → 3 PUT answers 200 and relabels the world.
	it('refuses a PUT that changes an existing world’s genVersion', async () => {
		const w = validWireV3({ genVersion: 4 });
		const first = await put3(w).expect(200);
		const gen = String(first.body.generation);
		const relabel = await put3({ ...w, genVersion: 3, updatedAt: w.updatedAt + 1 }, { 'If-Match': gen }).expect(400);
		expect(relabel.body.code).toBe('IDENTITY_CHANGED');
		const stored = await request(app).get(`/v3/worlds/${w.id}`).expect(200);
		expect(stored.body.genVersion).toBe(4);
		await put3({ ...w, updatedAt: w.updatedAt + 2 }, { 'If-Match': gen }).expect(200);
	});

	// Red on main and on a guard that only compares genVersion: the 256 → 64 PUT (no chunks, so BAD_CHUNK cannot
	// answer first) is accepted and the world's height is relabelled.
	it('refuses a PUT that changes an existing world’s height', async () => {
		const w = validWireV3({ genVersion: 4 });
		const first = await put3(w).expect(200);
		const gen = String(first.body.generation);
		const shrunk = await put3({ ...w, height: 64, chunks: [], updatedAt: w.updatedAt + 1 }, { 'If-Match': gen }).expect(400);
		expect(shrunk.body.code).toBe('IDENTITY_CHANGED');
		const stored = await request(app).get(`/v3/worlds/${w.id}`).expect(200);
		expect(stored.body.height).toBe(256);
	});
```

- [ ] **Step 2: Run to verify red**

Run: `npx vitest run api/src/handlers.test.ts` (needs `api/node_modules` from A0 Step 2 — a `Cannot find package
'supertest'` error is an environment problem, not the red)
Expected: FAIL — both new tests, `expected 400 "Bad Request", got 200 "OK"` (final repair measured: 2 red on
staging's handlers, 52/52 green after).

- [ ] **Step 3: Implement**

```ts
type StoredWorld = { chunks?: unknown; player?: { inventory?: unknown; tools?: unknown }; mustMine?: unknown; height?: unknown; genVersion?: unknown };

/** A world's height and generator are fixed for life (planet spec §A7). Only compared when both sides carry them. */
function identityGuard(stored: StoredWorld | null, incoming: WireBase): string | null {
	if (!stored) return null;
	const inc = incoming as WireBase & { height?: unknown; genVersion?: unknown };
	for (const k of ['height', 'genVersion'] as const) {
		if (typeof stored[k] === 'number' && typeof inc[k] === 'number' && stored[k] !== inc[k]) {
			return `${k} is ${String(stored[k])} in the stored world, ${String(inc[k])} in this save`;
		}
	}
	return null;
}
```
In the PUT handler, right after the `shrink` check:
```ts
			const ident = identityGuard(stored, world);
			if (ident) {
				fail(res, 400, 'IDENTITY_CHANGED', ident);
				return;
			}
```

- [ ] **Step 4: Run to verify green; typecheck the API**

Run: `npx vitest run api/src/ && (cd api && npx tsc --noEmit)`
Expected: PASS, no type errors.

Red check (then revert): make the guard loop over `['genVersion'] as const` only. The height test fails
(`expected 400 "Bad Request", got 200 "OK"`); the genVersion test stays green — measured.

- [ ] **Step 5: Commit**

```bash
git add api/src/handlers.ts api/src/handlers.test.ts
git commit -m "feat(api): refuse a PUT that changes a world's height or generator"
```

---

### Task A9: Browser check — the live and the new bundle meeting gen-4 / gen-99 worlds (spec §7 tests 9, 10)

**Files:**
- Create: `scripts/planet-gen-guard.ts`
- Modify: `package.json` (script `"check:gen-guard": "tsx scripts/planet-gen-guard.ts"`)

**Interfaces:** Consumes `guardLocalOnly`, `portBusy`, `freePort` (`scripts/lib/local-only.ts`, A0), `encodeChunk`
(`src/persistence/codec.ts`), `NEWER_GAME_MESSAGE`'s exact text (A7). CLI: `--root <dir>` (the checkout whose bundle
to run; default `.`), `--gen <n>`, `--expect old|new`, `--port <n>` (default: a fresh free port per run).

**Depends on:** A0, A7. Phase 5.

What it asserts (8 fixtures: local only, cloud only, both equal, both same chunks with a stamped cloud copy, local
newer, diverging with no stamp, zero chunks local, zero chunks cloud):
- `--expect old` (spec test 9, run against the **live** bundle c4ed8d3 with `--gen 4`): no chunk key of the world
  changes or disappears, and nothing is written to the world's id (forks and stamps are allowed).
- `--expect new` (spec test 10, this branch with `--gen 99`): the message `This world needs a newer game. Ask a grown-up
  to reload.` is shown, **no** localStorage key changes except `minicraft:v1:menu` (the only key the staging menu
  writes while selecting and opening a world — measured on c4ed8d3: every other fixture changed nothing), and the
  mock API receives no write to `/worlds`.
- Both: every request outside the script's own two ports is aborted and is a failure.

Gate-2 repairs carried here: the world is opened with `#single-play` (a row click only selects it — the old script
"passed" without ever leaving the menu); the "old bundle" is the live c4ed8d3, not bc8e007; the script refuses a busy
port, runs vite from the root's own binary, fails if its vite exits, and stops its own process group (a leaked vite
once made the next run test the wrong checkout); the red mutation for `--expect old` sits right after
`adapter.loadWorld(worldId)`, where the old bundle really is (one placed after `applySave` was dead code).

- [ ] **Step 1: A checkout of the live bundle, outside the repo tree**

```bash
LIVECO=/tmp/claude-1000/-home-julien-Projects-Minicraft/c0c05026-3142-4679-8301-faf01906ca5d/scratchpad/live-c4ed8d3
git worktree add --detach "$LIVECO" c4ed8d3
ln -s /home/julien/Projects/Minicraft/.claude/worktrees/planet/node_modules "$LIVECO/node_modules"
cp public/atlas.json public/atlas.png "$LIVECO/public/"
test ! -e "$LIVECO/.env.local" && echo "OK: no .env.local in the live checkout"
```

- [ ] **Step 2: Write the script**

`scripts/planet-gen-guard.ts`:
```ts
// Planet spec §7 tests 9 and 10: a bundle opening worlds made by a generator it may not know.
// Starts its OWN vite (--root) on a fresh port with the save API on a local mock, drives HEADLESS Chromium, and
// aborts every request that is not to those two ports. Never touches production. Usage:
//   npx tsx scripts/planet-gen-guard.ts --root <live checkout> --gen 4  --expect old   (test 9: the live bundle)
//   npx tsx scripts/planet-gen-guard.ts --root .               --gen 99 --expect new   (test 10: this branch)
import { chromium, type Page } from 'playwright';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { encodeChunk } from '../src/persistence/codec';
import { guardLocalOnly, portBusy, freePort } from './lib/local-only';

const { values } = parseArgs({ options: { root: { type: 'string', default: '.' }, gen: { type: 'string', default: '99' }, expect: { type: 'string', default: 'new' }, port: { type: 'string' } } });
const ROOT = resolve(values.root!), GEN = Number(values.gen), EXPECT = values.expect as 'old' | 'new';
if (EXPECT !== 'old' && EXPECT !== 'new') throw new Error('--expect must be old or new');
const PORT = values.port ? Number(values.port) : await freePort();
const BASE = `http://localhost:${PORT}/`;
const ID = '11111111-2222-4333-8444-555555555555';
const MESSAGE = 'This world needs a newer game. Ask a grown-up to reload.';
/** Keys the menu itself writes while the kid selects and opens a world (verified on the live bundle c4ed8d3). */
const MENU_KEYS = new Set(['minicraft:v1:menu']);

const LEN = 16 * 256 * 16;
const blocks = (fill: number) => encodeChunk(new Uint16Array(LEN).fill(fill), LEN);
const C0 = blocks(1), C1 = blocks(3);
const player = { x: 260.5, y: 200, z: 260.5, yaw: 0, pitch: 0, hotbar: [1, 2, 3], selected: 0 };
const meta = (updatedAt: number, stamp: string | null) => ({ version: 3, id: ID, seed: 12345, name: 'Gen World', createdAt: 1, updatedAt, player, lights: [], mustMine: false, lastSyncedGeneration: stamp, height: 256, genVersion: GEN });
const wire = (chunk: string | null, updatedAt: number) => ({ version: 3, height: 256, genVersion: GEN, id: ID, seed: 12345, name: 'Gen World', createdAt: 1, updatedAt, player, chunks: chunk ? [{ cx: 16, cz: 16, blocks: chunk }] : [], lights: [], mustMine: false, generation: '7' });
const lk = (k: string) => `minicraft:v3:world:${ID}:${k}`;
type Fixture = { name: string; local: Record<string, string>; cloud: ReturnType<typeof wire> | null };
const FIXTURES: Fixture[] = [
	{ name: 'local only', local: { [lk('meta')]: JSON.stringify(meta(1000, null)), [lk('chunk:16:16')]: JSON.stringify({ blocks: C0 }) }, cloud: null },
	{ name: 'cloud only', local: {}, cloud: wire(C0, 1000) },
	{ name: 'both equal', local: { [lk('meta')]: JSON.stringify(meta(1000, '7')), [lk('chunk:16:16')]: JSON.stringify({ blocks: C0 }) }, cloud: wire(C0, 1000) },
	{ name: 'both, same chunks, cloud stamped', local: { [lk('meta')]: JSON.stringify(meta(1000, null)), [lk('chunk:16:16')]: JSON.stringify({ blocks: C0 }) }, cloud: { ...wire(C0, 900), lastSyncedGeneration: '7' } as ReturnType<typeof wire> },
	{ name: 'local newer, same chunks', local: { [lk('meta')]: JSON.stringify({ ...meta(2000, null), player: { ...player, x: 261.5 } }), [lk('chunk:16:16')]: JSON.stringify({ blocks: C0 }) }, cloud: wire(C0, 1000) },
	{ name: 'diverging, no stamp', local: { [lk('meta')]: JSON.stringify(meta(2000, null)), [lk('chunk:16:16')]: JSON.stringify({ blocks: C1 }) }, cloud: wire(C0, 1000) },
	{ name: 'zero chunks local', local: { [lk('meta')]: JSON.stringify(meta(1000, null)) }, cloud: null },
	{ name: 'zero chunks cloud', local: {}, cloud: wire(null, 1000) },
];

let cloud: ReturnType<typeof wire> | null = null;
let writes: string[] = [];
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': 'X-Generation' };
const api = http.createServer((req, res) => {
	let body = '';
	req.on('data', (d) => (body += d));
	req.on('end', () => {
		const u = req.url!;
		if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
		if (req.method === 'GET' && (u === '/v3/worlds' || u === '/worlds')) {
			const rows = u === '/v3/worlds' && cloud ? [{ id: cloud.id, seed: cloud.seed, name: cloud.name, createdAt: cloud.createdAt, updatedAt: cloud.updatedAt, height: 256, genVersion: GEN, generation: '7' }] : [];
			res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' }); return res.end(JSON.stringify(rows));
		}
		const m = u.match(/^\/(v3\/)?worlds\/([^/]+)$/);
		if (m && req.method === 'GET') {
			if (!m[1] || !cloud || m[2] !== cloud.id) { res.writeHead(404, CORS); return res.end(); }
			res.writeHead(200, { ...CORS, 'Content-Type': 'application/json', 'X-Generation': '7' }); return res.end(JSON.stringify(cloud));
		}
		if (m || req.method !== 'GET') { // any write, to any path (play-log POSTs included): recorded, answered 200
			writes.push(`${req.method} ${u}`);
			res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ generation: '999', updatedAt: 1 }));
		}
		res.writeHead(404, CORS); res.end();
	});
});

const dump = (p: Page) => p.evaluate(() => { const o: Record<string, string> = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; o[k] = localStorage.getItem(k)!; } return o; });
const failures: string[] = [];

// Gate 2: a leftover vite on the same port made a run silently test ANOTHER checkout. Refuse a busy port, run vite
// from the root's own binary (no npx wrapper), and fail if our vite exits before we are done.
if (await portBusy(PORT)) throw new Error(`port ${PORT} is already in use (a leftover server?): stop it with fuser -k ${PORT}/tcp`);
const viteBin = join(ROOT, 'node_modules/.bin/vite');
if (!existsSync(viteBin)) throw new Error(`${viteBin} missing (symlink node_modules into the checkout)`);
await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
const API_PORT = (api.address() as import('node:net').AddressInfo).port;
const dev = spawn(viteBin, ['--port', String(PORT), '--strictPort'], { cwd: ROOT, env: { ...process.env, VITE_MINICRAFT_API_URL: `http://127.0.0.1:${API_PORT}`, VITE_MINICRAFT_MP_URL: '', VITE_MINICRAFT_MP_TOKEN: '' }, stdio: 'ignore', detached: true });
let devExited = false;
dev.on('exit', () => { devExited = true; });
const stop = async () => {
	if (!devExited) {
		try { process.kill(-dev.pid!, 'SIGTERM'); } catch { /* gone */ }
		for (let i = 0; i < 50 && !devExited; i++) await new Promise((r) => setTimeout(r, 100));
		if (!devExited) try { process.kill(-dev.pid!, 'SIGKILL'); } catch { /* gone */ } // our own vite only
	}
	api.close();
	if (await portBusy(PORT)) console.error(`WARNING: port ${PORT} still busy after stop`);
};
try {
	for (let i = 0; i < 120; i++) {
		if (devExited) throw new Error('our vite exited before serving (port taken? bad root?)');
		try { if ((await fetch(BASE)).ok) break; } catch { /* not yet */ }
		await new Promise((r) => setTimeout(r, 500));
	}
	const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
	for (const f of FIXTURES) {
		if (devExited) throw new Error('our vite exited mid-run');
		cloud = f.cloud; writes = [];
		const ctx = await browser.newContext();
		const page = await ctx.newPage();
		const offhost = await guardLocalOnly(page, [PORT, API_PORT]);
		await page.goto(BASE);
		await page.evaluate((l) => { localStorage.clear(); for (const [k, v] of Object.entries(l)) localStorage.setItem(k, v); }, f.local);
		await page.reload();
		await page.waitForSelector('#home-single', { timeout: 60_000 });
		const before = await dump(page);
		// Open the world from the Single Player list: a row click only SELECTS (menu.ts row.onclick); Play opens.
		await page.click('#home-single');
		await page.getByText('Gen World').first().click();
		await page.click('#single-play');
		await page.waitForTimeout(6000);
		const after = await dump(page);
		const text = await page.evaluate(() => document.body.innerText);
		const changed = Object.keys({ ...before, ...after }).filter((k) => !MENU_KEYS.has(k) && before[k] !== after[k]);
		const ownChunkChanged = changed.filter((k) => k.startsWith(`minicraft:v3:world:${ID}:chunk:`));
		const ownWrites = writes.filter((w) => w.includes(ID));
		if (offhost.length) failures.push(`${f.name}: blocked requests ${offhost.join(', ')}`);
		if (EXPECT === 'old') {
			// Spec test 9: the live bundle may fork or stamp, never touch this world's chunks or PUT to its id.
			if (ownChunkChanged.length) failures.push(`${f.name}: chunk keys changed: ${ownChunkChanged.join(', ')}`);
			if (ownWrites.length) failures.push(`${f.name}: wrote to the world's id: ${ownWrites.join(', ')}`);
		} else {
			if (!text.includes(MESSAGE)) failures.push(`${f.name}: message not shown`);
			if (changed.length) failures.push(`${f.name}: localStorage changed: ${changed.join(', ')}`);
			const worldWrites = writes.filter((w) => w.includes('/worlds'));
			if (worldWrites.length) failures.push(`${f.name}: API world writes: ${worldWrites.join(', ')}`);
		}
		console.log(`${f.name}: changed=[${changed.join(' ')}] writes=[${writes.join(' ')}] message=${text.includes(MESSAGE)}`);
		await ctx.close();
	}
	await browser.close();
} finally {
	await stop();
}
if (failures.length) { console.error('FAIL\n' + failures.join('\n')); process.exit(1); }
console.log('PASS');
```
Add to `package.json` `"scripts"`: `"check:gen-guard": "tsx scripts/planet-gen-guard.ts"`.

- [ ] **Step 3: The three red demonstrations, then the two real checks (record all five in the commit body)**

```bash
LIVECO=/tmp/claude-1000/-home-julien-Projects-Minicraft/c0c05026-3142-4679-8301-faf01906ca5d/scratchpad/live-c4ed8d3
# Red 1 — the live bundle does not know the message and forks the diverging fixture:
npx tsx scripts/planet-gen-guard.ts --root "$LIVECO" --gen 99 --expect new   # expected: FAIL ("message not shown" ×8)
# Red 2 — a live bundle that saves right after loading must be caught:
sed -i 's|^\(\t*\)const loaded = await adapter.loadWorld(worldId);$|&\n\1if (loaded \&\& loaded.chunks.length) { loaded.chunks[0].blocks.fill(0); await adapter.saveWorld(loaded); } // RED DEMO|' "$LIVECO/src/main.ts"
grep -n "RED DEMO" "$LIVECO/src/main.ts"                                    # expected: one line
npx tsx scripts/planet-gen-guard.ts --root "$LIVECO" --gen 4 --expect old    # expected: FAIL ("chunk keys changed", "wrote to the world's id")
git -C "$LIVECO" checkout -- src/main.ts
# Red 1b — this branch with A7's refusal moved after arbitration (the two early checks deleted; only the late
# worldFromSave guard is left): the `--expect new` key/write checks must catch the stamp and the fork, not just the
# missing message.
sed -i "/refuseUnknownGen(localCopy, 'local');/d; /refuseUnknownGen(cloudCopy, 'cloud');/d" src/persistence/dual.ts
grep -c "refuseUnknownGen(" src/persistence/dual.ts                          # expected: 1 (the definition only)
npx tsx scripts/planet-gen-guard.ts --root . --gen 99 --expect new           # expected: FAIL on "both, same chunks, cloud stamped" and "diverging" (localStorage changed / API writes)
git checkout -- src/persistence/dual.ts
# Spec test 9 — the live bundle:
npx tsx scripts/planet-gen-guard.ts --root "$LIVECO" --gen 4 --expect old    # expected: PASS
# Spec test 10 — this branch:
npx tsx scripts/planet-gen-guard.ts --root . --gen 99 --expect new           # expected: PASS
```
Measured at the gate-2 repair: test 9 PASS (the stamped and diverging fixtures change only the meta stamp and a fork's
own keys, plus one PUT to the fork's id); test 10 PASS (8/8 message shown, nothing changed, no writes); Reds 1 and 2
FAIL. Red 1b was added at the final plan repair (re-gate rigour N-A9) and **not run there** (it needs the branch with
A7 built in a browser): the implementer runs it and records which fixtures fail and on which check. It must fail on
the cloud-stamped and diverging fixtures through the key/write checks — if it fails only on "message not shown", the
key/write checks are not proven and that is a finding.
The script stops its own vite; check with `ss -ltnp | grep vite` (expected: nothing). If something is left, stop it by
port only: `fuser -k <port>/tcp` (never `pkill`).

- [ ] **Step 4: Commit and clean up**

```bash
git add scripts/planet-gen-guard.ts package.json
git commit -m "test(planet): browser check for unknown/newer generators against the live and the new bundle"
git worktree remove --force /tmp/claude-1000/-home-julien-Projects-Minicraft/c0c05026-3142-4679-8301-faf01906ca5d/scratchpad/live-c4ed8d3
```

---

### Task A10: The raw-coordinate audit (spec §A2 "re-verify by grep that the list is complete")

**Files:**
- Create: `src/engine/world/coord-audit.test.ts`

**Interfaces:** none (a test over the source tree).

**Depends on:** every other task of every section (phase 9): its allowlist must describe the final tree.

The audit is a test, not a one-off grep, so it stays true. It scans every non-test `.ts` under `src/` (the generator
`src/engine/world/v3/` and `src/dev/` excepted; comment lines skipped) for the shapes that turn an x into a key, a
chunk-local offset, a chunk index or a distance:
- the gate-2 shapes: `- chunk.cx`, `cx * 16`, `` `${x}, ``, `x / 16` / `x / CHUNK_SIZE_X`, `% 512`, `Math.abs(…cx`;
- the re-gate shapes (the bug classes this project actually hit): `.inBounds(` (a guard that should be `resolve()`),
  `chunkIndex(` / `chunkIndexOrNeg(` (unwrapped index), `chebyshev(` (must pass `wraps`), `* 4096` (numeric keys),
  `Math.hypot(…x -` (the long way round).

Each `ALLOWED` row is **the exact trimmed line**, **how many times it occurs in that file**, and **why its x is
canonical** (naming the function that canonicalises it). The test fails on (a) any matching line that is not listed,
(b) a listed line that now occurs more often (a copy-pasted raw key), (c) a **stale** row — a listed line that occurs
fewer times or not at all (the site changed or moved: re-review it), and (d) an empty `why`.

The rows below were generated and reviewed at the final plan repair on a tree with A1 (`World`), A3, A4, A5 (incl.
C7a's stream guard) and A6 applied; `lighting.ts` (A2), `renderer.ts` (C7a), `player-anim.ts` (C7b) and anything
sections B and C add will differ on the final tree. **Step 3 regenerates the list on the final tree** and every row's
`why` is reviewed then — a row whose reason does not name a canonicalising function is a review finding.

- [ ] **Step 1: Write the test**

`src/engine/world/coord-audit.test.ts`:
```ts
// Planet spec §A2: "the plan must re-verify by grep that the list is complete". This test IS that grep, kept
// forever: every source line that turns an x into a key, a chunk-local offset, a chunk index or a distance must be
// listed below — exact trimmed text, how many times it appears in that file, and the reason its x is canonical (or
// wrapped). A new raw-coordinate site fails here until it is wrapped or listed; a listed line that changed or went
// away fails too, so the list cannot go stale.
// Regenerate candidates with: AUDIT_PRINT=1 npx vitest run src/engine/world/coord-audit.test.ts
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The shapes that turn a coordinate into a key, an offset, a chunk index or a distance (gate-2 + re-gate audit list). */
const PATTERNS: RegExp[] = [
	/- chunk\.cx\b/, // chunk-local offset from a world x
	/\bcx \* 16\b/, // chunk origin
	/`\$\{x\},/, // "x,y,z" keys
	/[xX]\)? \/ (16|CHUNK_SIZE_X)\b/, // world x → chunk x
	/% 512\b/, // hand-rolled wrap
	/Math\.abs\([^)]*cx/, // unwrapped chunk distance
	/\.inBounds\(/, // strict canonical guard: a caller that should resolve() instead treats the seam as a wall
	/\bchunkIndex(OrNeg)?\(/, // unwrapped chunk index: −1 / aliasing across the seam
	/\bchebyshev\(/, // ring distance: must pass `wraps`
	/\* 4096\b/, // numeric x·4096 + z keys
	/Math\.hypot\([^)]*\.x -/, // straight-line x distance: the long way round across the seam
];

/** Not audited: the generator works on canonical chunk coordinates in its own frame; dev tools never ship. */
const SKIP_DIRS = ['src/engine/world/v3/', 'src/dev/'];

/** One row per distinct trimmed line per file: exact text, how many times it occurs there, and why x is canonical. */
const ALLOWED: Array<{ file: string; line: string; count: number; why: string }> = [
	{ file: "src/engine/render/light-registry.ts", line: "return `${x},${y},${z}`;", count: 1, why: "key of canonical x: loop.placeBlock/replaceBlock canonX first, remote ops are canonical" },
	{ file: "src/engine/render/player-anim.ts", line: "const dist = Math.hypot(inp.x - lastX, inp.z - lastZ);", count: 1, why: "walk-cycle step length from render-space x (C7b feeds nearest-image x), not a world distance" },
	{ file: "src/engine/render/renderer.ts", line: "m.position.set(chunk.cx * 16, 0, chunk.cz * 16);", count: 3, why: "chunk origin before C7a places it at its nearest image (C7a replaces this line; regenerate)" },
	{ file: "src/engine/world/apply-remote.ts", line: "if (!world.inBounds(x, y, z)) return { applied: false, oldId: null };", count: 1, why: "remote ops are canonical (server ValidateOps 0 ≤ x < 512): strict guard is correct" },
	{ file: "src/engine/world/coords.ts", line: "const cx = Math.floor(x / CHUNK_SIZE_X);", count: 1, why: "definitions: worldToChunk (positive modulo) / chunkIndex / chunkIndexOrNeg themselves" },
	{ file: "src/engine/world/coords.ts", line: "export function chunkIndex(cx: number, cz: number): number {", count: 1, why: "definitions: worldToChunk (positive modulo) / chunkIndex / chunkIndexOrNeg themselves" },
	{ file: "src/engine/world/coords.ts", line: "export function chunkIndexOrNeg(cx: number, cz: number): number {", count: 1, why: "definitions: worldToChunk (positive modulo) / chunkIndex / chunkIndexOrNeg themselves" },
	{ file: "src/engine/world/lighting.ts", line: "const lx = x - chunk.cx * CHUNK_SIZE_X;", count: 4, why: "A2: chunkAtWorld and every queue entry carry canonX-ed x (regenerate after A2)" },
	{ file: "src/engine/world/lighting.ts", line: "const cx = Math.floor(x / CHUNK_SIZE_X);", count: 1, why: "A2: chunkAtWorld and every queue entry carry canonX-ed x (regenerate after A2)" },
	{ file: "src/engine/world/lighting.ts", line: "const lx = wx - chunk.cx * CHUNK_SIZE_X;", count: 1, why: "A2: chunkAtWorld and every queue entry carry canonX-ed x (regenerate after A2)" },
	{ file: "src/engine/world/overlay.ts", line: "const ci = chunkIndexOrNeg(cx, cz);", count: 3, why: "A4: set/get/applyTo/colorsIn canonX x before computing cx; cx canonical" },
	{ file: "src/engine/world/overlay.ts", line: "const cells = this.chunks.get(chunkIndex(c.cx, c.cz));", count: 1, why: "A4: set/get/applyTo/colorsIn canonX x before computing cx; cx canonical" },
	{ file: "src/engine/world/overlay.ts", line: "const cells = this.chunks.get(chunkIndex(cx, cz));", count: 1, why: "A4: set/get/applyTo/colorsIn canonX x before computing cx; cx canonical" },
	{ file: "src/engine/world/shadows.brute.ts", line: "const cx = Math.floor(ix / CHUNK_SIZE_X);", count: 1, why: "test oracle, interior chunks only" },
	{ file: "src/engine/world/world.ts", line: "return chunkIndexOrNeg(this.canonCx(cx), cz);", count: 1, why: "A1: chunkIndexOf wraps cx first" },
	{ file: "src/engine/world/world.ts", line: "const i = chunkIndexOrNeg(cx, cz);", count: 1, why: "A1: getChunk/ensureChunk/dropChunk wrap cx (canonCx) first" },
	{ file: "src/engine/world/world.ts", line: "if (!this.inBounds(x, y, z)) return AIR;", count: 1, why: "A1: x = this.canonX(x) is the first line of the method, so inBounds sees canonical x" },
	{ file: "src/engine/world/world.ts", line: "if (!this.inBounds(x, y, z)) return;", count: 3, why: "A1: x = this.canonX(x) is the first line of the method, so inBounds sees canonical x" },
	{ file: "src/engine/world/world.ts", line: "if (!this.inBounds(x, y, z)) return false;", count: 1, why: "A1: x = this.canonX(x) is the first line of the method, so inBounds sees canonical x" },
	{ file: "src/game/blast-shapes.ts", line: "if (world.inBounds(ox, oy, oz) && isSolid(world.getBlock(ox, oy, oz))) destroyed.push({ x: ox, y: oy, z: oz });", count: 1, why: "A4: the blast origin comes from a canonical tntKey; the rest of the shape resolves" },
	{ file: "src/game/chunk-scheduler.ts", line: "export function chebyshev(index: number, playerCx: number, playerCz: number, wraps = false): number {", count: 1, why: "chebyshev definition / call with wraps (A5)" },
	{ file: "src/game/chunk-scheduler.ts", line: "for (const i of stream) items.push({ i, d: chebyshev(i, playerCx, playerCz, wraps), k: k++ });", count: 1, why: "chebyshev definition / call with wraps (A5)" },
	{ file: "src/game/liquid-scheduler.ts", line: "const k = `${x},${y},${z}`;", count: 2, why: "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical" },
	{ file: "src/game/liquid-scheduler.ts", line: "if (this.orphansThisTick.has(`${x},${y},${z}`)) continue;", count: 1, why: "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical" },
	{ file: "src/game/liquid-scheduler.ts", line: "if (below === AIR && !drainedThisTick.has(`${x},${y - 1},${z}`)) {", count: 1, why: "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical" },
	{ file: "src/game/liquid-scheduler.ts", line: "flowSet.add(`${x},${y},${z}`);", count: 1, why: "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical" },
	{ file: "src/game/liquid-scheduler.ts", line: "const cx = Math.floor(fc.x / CHUNK_SIZE_X);", count: 1, why: "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical" },
	{ file: "src/game/liquid-scheduler.ts", line: "if (!this.world.inBounds(x, y, z)) continue; // defence in depth: nothing lives outside the map", count: 1, why: "A3: defence in depth on canonical frontier cells" },
	{ file: "src/game/liquid-scheduler.ts", line: "const cx = Math.floor(x / CHUNK_SIZE_X);", count: 3, why: "A3: every neighbour x is canonX-ed at creation, so keys and chunk x are canonical" },
	{ file: "src/game/loop.ts", line: "const cx = Math.floor(x / 16), cz = Math.floor(z / 16);", count: 2, why: "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first" },
	{ file: "src/game/loop.ts", line: "return this.world.getChunk(cx, cz)?.get(x - cx * 16, y, z - cz * 16) ?? 0;", count: 1, why: "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first" },
	{ file: "src/game/loop.ts", line: "return Math.max(chunkDistX(Math.floor(x / 16), pcx, this.world.wraps), Math.abs(Math.floor(z / 16) - pcz)) <= DATA_RADIUS;", count: 1, why: "A5: wrapped ring distance (passes this.world.wraps)" },
	{ file: "src/game/loop.ts", line: "return chebyshev(i, Math.floor(this.player.position[0] / 16), Math.floor(this.player.position[2] / 16), this.world.wraps) <= MESH_RADIUS;", count: 1, why: "A5: wrapped ring distance (passes this.world.wraps)" },
	{ file: "src/game/loop.ts", line: "const idx = chunkIndex(c.cx, c.cz);", count: 1, why: "index of an existing Chunk object (c.cx/n.cx are canonical) or of a resolved cell" },
	{ file: "src/game/loop.ts", line: "if (n && this.mountedChunks.has(chunkIndex(n.cx, n.cz))) {", count: 1, why: "index of an existing Chunk object (c.cx/n.cx are canonical) or of a resolved cell" },
	{ file: "src/game/loop.ts", line: "const idx = chunkIndex(cx, cz);", count: 1, why: "index of an existing Chunk object (c.cx/n.cx are canonical) or of a resolved cell" },
	{ file: "src/game/loop.ts", line: "const edited = this.world.getChunk(Math.floor(x / 16), Math.floor(z / 16));", count: 1, why: "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first" },
	{ file: "src/game/loop.ts", line: "const cx = Math.floor(wx / 16);", count: 1, why: "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first" },
	{ file: "src/game/loop.ts", line: "const lx = wx - cx * 16,", count: 1, why: "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first" },
	{ file: "src/game/loop.ts", line: "dirty.add(chunkIndex(c.cx, c.cz));", count: 1, why: "index of an existing Chunk object (c.cx/n.cx are canonical) or of a resolved cell" },
	{ file: "src/game/loop.ts", line: "const lx = x - cx * 16, lz = z - cz * 16;", count: 1, why: "A5: peek / markChunkDirtyAround / batchCell / applyLightUpdate canonX x first" },
	{ file: "src/game/loop.ts", line: "dirty.add(chunkIndex(cx, cz));", count: 1, why: "index of an existing Chunk object (c.cx/n.cx are canonical) or of a resolved cell" },
	{ file: "src/game/loop.ts", line: "shadow.set(chunkIndex(n.cx, n.cz), n);", count: 1, why: "index of an existing Chunk object (c.cx/n.cx are canonical) or of a resolved cell" },
	{ file: "src/game/loop.ts", line: "const a = this.world.chunkIndexOf(Math.floor(this.world.canonX(anchor.x) / 16), Math.floor(anchor.z / 16));", count: 1, why: "A5: routeBatch canonX + chunkIndexOf" },
	{ file: "src/game/loop.ts", line: "if (chebyshev(i, pcx, pcz, this.world.wraps) > UNMOUNT_RADIUS) {", count: 1, why: "A5: wrapped ring distance (passes this.world.wraps)" },
	{ file: "src/game/loop.ts", line: "for (const i of this.streamSet) if (chebyshev(i, pcx, pcz, this.world.wraps) > MESH_RADIUS) this.streamSet.delete(i);", count: 1, why: "A5: wrapped ring distance (passes this.world.wraps)" },
	{ file: "src/game/loop.ts", line: "for (const i of this.shadowOnly) if (chebyshev(i, pcx, pcz, this.world.wraps) > MESH_RADIUS) this.shadowOnly.delete(i);", count: 1, why: "A5: wrapped ring distance (passes this.world.wraps)" },
	{ file: "src/game/loop.ts", line: "for (const i of this.bulkLane) if (chebyshev(i, pcx, pcz, this.world.wraps) > MESH_RADIUS) this.bulkLane.delete(i);", count: 1, why: "A5: wrapped ring distance (passes this.world.wraps)" },
	{ file: "src/game/loop.ts", line: "const i = chunkIndex(c.cx, c.cz);", count: 2, why: "index of an existing Chunk object (c.cx/n.cx are canonical) or of a resolved cell" },
	{ file: "src/game/mp-spawn.ts", line: "const key = world.canonX(bx) * 4096 + bz;", count: 1, why: "A6: key of canonX(bx)" },
	{ file: "src/game/mp-spawn.ts", line: "if (!world.inBounds(x, y, z)) continue;", count: 1, why: "A6: the cell was resolved (canonical) before this guard" },
	{ file: "src/game/tnt.ts", line: "return `${x},${y},${z}`;", count: 1, why: "tntKey: detonate output and ignite hits are canonical (A1 raycast, A4)" },
	{ file: "src/main.ts", line: "world.getChunk(Math.floor(x / 16), Math.floor(z / 16)) ? world.getBlock(x, y, z) : -1;", count: 1, why: "loadedBlock: getChunk/getBlock wrap (A1)" },
	{ file: "src/net/mp-sync.ts", line: "this.touched.set(`${x},${y},${z}`, snap);", count: 1, why: "A4: record canonX-es first" },
	{ file: "src/ui/minimap-model.ts", line: "const pcx = px / CHUNK_SIZE_X - 0.5;", count: 1, why: "window origin / lookup; getChunk wraps (A1), lx from a positive modulo" },
	{ file: "src/ui/minimap-model.ts", line: "const cx = Math.floor(wx / CHUNK_SIZE_X);", count: 1, why: "window origin / lookup; getChunk wraps (A1), lx from a positive modulo" },
];

function sources(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) sources(p, out);
		else if (p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.endsWith('.d.ts') && !p.includes('test-utils') && !p.endsWith('test-loop.ts')) out.push(p);
	}
	return out;
}

/** file → (trimmed line → occurrences) for every non-comment line matching a pattern. */
function scan(): Map<string, Map<string, number>> {
	const found = new Map<string, Map<string, number>>();
	for (const file of sources('src')) {
		if (SKIP_DIRS.some((d) => file.startsWith(d))) continue;
		for (const text of readFileSync(file, 'utf8').split('\n')) {
			if (!PATTERNS.some((re) => re.test(text))) continue;
			if (/^\s*(\/\/|\*|\/\*)/.test(text)) continue; // comments
			const line = text.trim();
			let m = found.get(file);
			if (!m) found.set(file, (m = new Map()));
			m.set(line, (m.get(line) ?? 0) + 1);
		}
	}
	return found;
}

describe('raw-coordinate audit (planet spec §A2)', () => {
	it('every key / offset / chunk-index / distance site is wrapped or listed with its reason, and no row is stale', () => {
		const found = scan();
		if (process.env.AUDIT_PRINT) {
			for (const [file, m] of found) for (const [line, count] of m) console.log(JSON.stringify({ file, line, count, why: '' }) + ',');
		}
		const allowed = new Map(ALLOWED.map((a) => [`${a.file}\u0000${a.line}`, a]));
		const unlisted: string[] = [];
		for (const [file, m] of found) {
			for (const [line, count] of m) {
				const a = allowed.get(`${file}\u0000${line}`);
				if (!a) unlisted.push(`${file}: ${line}`);
				else if (count > a.count) unlisted.push(`${file}: ${line} (×${count}, listed ×${a.count})`);
			}
		}
		const stale = ALLOWED.filter((a) => (found.get(a.file)?.get(a.line) ?? 0) < a.count).map(
			(a) => `${a.file}: ${a.line} (listed ×${a.count}, found ×${found.get(a.file)?.get(a.line) ?? 0})`,
		);
		expect(ALLOWED.every((a) => a.why.trim().length > 0)).toBe(true);
		expect(unlisted).toEqual([]);
		expect(stale).toEqual([]);
	});
});
```

- [ ] **Step 2: Prove it can go red** (each probe applied, run, then reverted; all measured at the final repair on the
  tree described above):

| Probe | Fails with |
|---|---|
| `boxHitsSolid` back on `this.world.inBounds(bx, by, bz)` | unlisted `src/game/loop.ts: if (cellInBox(bx, by, bz, box) && this.world.inBounds(…` |
| `loadNearbyChunks` with `const i = chunkIndex(pcx + dx, pcz + dz);` | unlisted `src/game/loop.ts: const i = chunkIndex(pcx + dx, pcz + dz);` |
| evict's UNMOUNT check as `chebyshev(i, pcx, pcz)` (no `wraps`) | unlisted `…if (chebyshev(i, pcx, pcz) > UNMOUNT_RADIUS) {` |
| a function with ``const k = `${x},${y},${z}`;`` appended to `liquid-scheduler.ts` | ``…const k = `${x},${y},${z}`; (×3, listed ×2)`` |
| new file with `Math.hypot(a.x - b.x, …)` and `x * 4096 + z` | both lines unlisted |
| `light-registry.ts` key rewritten as `[x, y, z].join(',')` | stale row (listed ×1, found ×0) |

```bash
mkdir -p src/zz && printf 'export const key = (x: number, z: number) => x * 4096 + z;\n' > src/zz/raw.ts
npx vitest run src/engine/world/coord-audit.test.ts   # expected: FAIL listing "src/zz/raw.ts: export const key = …"
rm -r src/zz
```

- [ ] **Step 3: Regenerate on the final tree; wrap or list every site**

Run: `AUDIT_PRINT=1 rtk proxy npx vitest run src/engine/world/coord-audit.test.ts 2>&1 | grep '^{"file"'` (the raw
`console.log` output; `rtk proxy` stops the output filter from hiding it). It prints one JSON row per distinct
matching line with its count. For each line: make the x canonical at that site (preferred), or keep/add an `ALLOWED`
row with a real `why`. Delete rows the run no longer prints. Then
`npx vitest run src/engine/world/coord-audit.test.ts` — Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/engine/world/coord-audit.test.ts
git commit -m "test(world): raw-coordinate audit keeps every key, chunk offset and distance canonical"
```

---

## Section-A review focus (inputs no section test pinned before gate 2 — now each has a test)

1. **A position exactly on the seam** (`x = 512`, `-1e-14`): now asserted in A6 (`sanitizeSpawn(...)[0] === 0`) and A1
   (`wrapX(-1e-14) === 0`).
2. **A chunk evicted between a write and the flush**, at the seam: now an A4 test (write at −1, `dropChunk(31)`,
   flush → op at 511).
3. **Lamp colours across the seam** (`LightRegistry` keys): now an A5 test (lamp placed at −1 registers and lights
   red at 511; red on `placeBlock` without `canonX`).
4. **Placing a block while straddling the seam** (header Review Focus #4) and **"near" spawn onto a friend across the
   seam** (header #5): A4 and A6 tests.
5. **v1/v2 worlds unchanged** after A1–A7: the full existing suite is the guard (`npx vitest run` — 1582 green at the
   gate-2 repair with A1–A7 applied) plus `npx tsc -p tsconfig.json --noEmit` clean; A1's literal-value test is red on
   the `worldWraps = () => true` mutant.
6. **An area-mining crack across the seam**: area cells reach `removeBlocks` raw; A5's remove test covers −1 / 512.

# Section G


Spec: `docs/superpowers/specs/2026-10-04-planet-worlds-design.md` §A5, §A6 (isKnownGen), §7 tests 1–2.
Worktree: `/home/julien/Projects/Minicraft/.claude/worktrees/planet`. Tabs (1 tab = 4 spaces). Tests: `npx vitest run <path>`.

## What was measured before writing this section (prototype in scratchpad `plan/g-probes/proto`, never in the repo)

- **v3 fingerprint** computed at the current tree (src identical to `main` bc8e007): seeds 1, 2, 12345, all 1024 chunks
  through `generateChunk(c, seed, 3)`. The literals below come from that run. Runtime is 10.2–10.7 s for 3 seeds in
  one process. Red: changing `LAVA_Y = 10` → `11` changes seed 2's hash to `768186486f5c…`.
- **v4 prototype**, exactly the code given in G2 (repaired after gate 2: the forced coast's end wanders along z). The
  invariant (v4 == v3 for every column with dSeam ≥ 16; within dSeam < 4 solid to y 103, water y 104–120 with no
  ice, air above) **passes on 14 seeds** with the final code: 1, 2, 3, 4, 5, 42, 99, 102, 256, 777, 2024, 12345,
  31337 and 424242 (the pre-repair code passed on 24).
  - For those runs: `farDiff = 0`, `bandBad = 0`, and gen 3 through the edited code was byte-identical to the
    original v3 on every sampled chunk.
  - About 13,300–14,500 of the 15,872 band columns change per seed.
- **Red checks (all measured with the final code):**
  - Cave offset driven by column-centre distance (`min(wx + 0.5, 511.5 − wx)`): `farDiff` 1,281 on seed 1 (the
    test stops at the first seed).
  - Gen 4 dispatching plain v3: `bandBad` 4,514 on seed 1.
  - A constant forced-coast end (`seamForceEnd` returning `SEAM_FORCE`, i.e. the gate-2 build): the bank-wander
    test fails, mean busiest-pair share 0.532 against the 0.47 limit.
- **The strait's banks (gate-2 kid finding: "a dug canal").** Measured per seed and side (seeds 1, 2, 42, 102, 777,
  12345, chunks 0 and 31): the *bank* is the first dry column going inland from the seam within 16.
  - *pair* = share of rows whose bank sits in the busiest two adjacent x values; *runs* = share of rows inside runs of
    ≥ 12 consecutive rows with the same bank (a ruler-straight shore).
  - v3 itself: pair mean 0.368, runs mean 0.358. Constant end (gate-2 code): 0.532 / 0.577, worst side 0.76 / 0.78
    (seed 42 east is the reviewer's x 9–10 canal). Final v4 (end wanders 8..12): 0.406 / 0.282 — as irregular as v3's
    own coasts.
  - The forced coast can only wander inside dSeam 8..12: from 12 out a column's read reach (5) would touch columns at
    dSeam ≥ 16. Where a seed's v3 coast is already straight (v3's own ocean ring, `dEdge` in `columns.ts`, runs
    parallel to the edge 12–20 out), v4 keeps that look; it is v3 terrain and frozen.
  - Images: `scratchpad/plan/g-probes/wander/seam-top-s{2,42}.png` (left v3, right v4).
- **Ice edge:** with v4, the first sea ice in chunk 0 sits at x ∈ {5, 6, 7, 8} (seeds 102, 12345) and {7, 8} (seed 1).
  It is never below 4, and it is ragged rather than a ruler line.
- **Coast slope:** steepest step between adjacent generated surfaces (leaves and logs excluded) inside the band, v4
  vs v3: seeds 1, 2, 42, 777, 12345 equal (26, 49, 73, 20, 15 — v3's own cliffs); seed 102 42 against 26. The
  forced coast falls from its end (dSeam 8..12) to the seabed at 4, over 4–8 columns. Minimum end 6 gave 57 on seed
  102 and 7 gave 49, hence 8. Accepted: cosmetic, only on shores facing the strait.
- **Widths, derived from the generator's read reach:**
  - A column reads columns up to 5 away (padded 3×3 `wn` minimum + `ampCell` corners at `x & ~3` and `+4`), and
    lattice nodes sit at multiples of 4.
  - So forcing terrain only at dSeam < 12 can never reach a column at dSeam ≥ 16. Column 496, for example, reads
    no further than x 500, which is dSeam 12 and unforced.
  - Trees keep their v3 column checks; any tree whose trunk is at dSeam < 12 is dropped. Canopies reach 3, so any
    change stays below dSeam 15.
  - The cave offset is applied at lattice nodes and is 0 for every node at dSeam ≥ 16. Geode writes are clipped at
    dSeam < 4.
- **Whole `src/engine/world/` suite in the prototype with the final code:** 202 tests pass, 72 s. One file
  (`chunk-jobs.test.ts`) does not load without `public/atlas.json` (`npm run build-atlas`, A0's prerequisite), which is unrelated
  to the generator.

Constants chosen: `SEAM_FLAT = 4` (level seabed, full cave offset), `SEAM_FORCE_MIN = 8` and `SEAM_FORCE = 12` (the
forced coast ends somewhere in 8..12, wandering along z, each side its own noise), `SEAM_CAVE = 16` (cave offset
ends), `SEAM_ICE = 8` (ragged ice edge between 4 and 8), `SEABED_HRAW = 104`. The top solid block is y = 103, so the
strait is 17 blocks deep. Trees keep the conservative rule "no trunk within `SEAM_FORCE` (12)": a column reads 5
around it, so a trunk between the wandering end and 12 may stand on ground the band changed.

**One deviation from the spec wording, inside its intent.** §A5.4 says air-making features reaching dSeam < 4 are
"suppressed". Suppressing a whole geode whose footprint also reaches dSeam ≥ 16 (radius up to 8) would break the
equality invariant. G2 therefore **clips** geode writes at dSeam < 4: no geode voxel is written in the 4 columns
nearest the seam, so no geode is ever cut by the seam and its air stays enclosed by solid band rock. Pools and
cave decoration need cave air and so never occur within dSeam < 4 (the test checks this).

---

### Task G1: Freeze v3 with a whole-world fingerprint, and add `worldWraps` and `isKnownGen`

Lands **first**, before any other generator change. It is the safety net for everything that follows.

**Files:**
- Create: `src/engine/world/v3/frozen.test.ts`
- Modify: `src/engine/world/generation.ts` (add `worldWraps` and `isKnownGen`)
- Modify: `src/engine/world/generation.test.ts` (add the `worldWraps` and `isKnownGen` tests)

**Interfaces:**
- Consumes: nothing new.
- Produces, in `src/engine/world/generation.ts`:
  - `export function worldWraps(genVersion: number): boolean` (`genVersion >= 3`). Consumed by section A (A1:
    `World.wraps`).
  - `export function isKnownGen(g: unknown): g is 1 | 2 | 3` — the generators this build can run. Consumed by
    section A (A7 fail-closed guards) and section B (MP welcome, bot SDK). **G2 extends it to 4** (it does not
    declare it again).

**Depends on:** nothing.

- [ ] **Step 1: Write the fingerprint test (a characterisation of main; it passes on an unchanged tree)**

Create `src/engine/world/v3/frozen.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { Chunk } from '../chunk';
import { generateChunk, worldProfile } from '../generation';
import { spawnV3 } from './spawn';

/**
 * Generator v3 is FROZEN (planet spec §A5, §7 test 1). v3 worlds store only edited chunks and rebuild every other
 * chunk from the seed, so one changed block here moves terrain under a child's builds. These literals were generated
 * at main bc8e007 (2026-10-04): per seed, SHA-256 over the raw bytes (Uint16Array, little-endian) of all 1024 chunks
 * in the order cx 0..31 outer, cz 0..31 inner, each generated through the `generateChunk` dispatcher with gen 3.
 * NEVER regenerate these values to make the test pass.
 */
const FROZEN: Record<number, string> = {
	1: '69f09ba2b4bcd0bbed43ad8e654c3f921455a83bba6a867e3e10e818c24f82c7',
	2: '84fe603ecc36a2a14c3f9f46066704281b1cf6a2b0960e86675e8ca4870cbabc',
	12345: '4ae4462059356e4caa00071da185630a21cc139ad3b52bd375ee368a0d564fdf',
};
const SPAWN: Record<number, object> = {
	1: { x: 287, z: 344, h: 135, buildable: 0.5264473136193253, ringsSearched: 88, work: 52546, pass: 1 },
	2: { x: 277, z: 281, h: 148, buildable: 0.4785506039150354, ringsSearched: 25, work: 22874, pass: 1 },
	12345: { x: 280, z: 286, h: 130, buildable: 0.5110370678883799, ringsSearched: 30, work: 25656, pass: 1 },
};

describe('generator v3 is frozen', () => {
	for (const seed of [1, 2, 12345]) {
		it(`seed ${seed}: all 1024 chunks and the spawn are byte-identical to main`, () => {
			const h = createHash('sha256');
			for (let cx = 0; cx < 32; cx++) for (let cz = 0; cz < 32; cz++) {
				const c = new Chunk(cx, cz, 256); generateChunk(c, seed, 3);
				h.update(new Uint8Array(c.blocks.buffer, c.blocks.byteOffset, c.blocks.byteLength));
			}
			expect(h.digest('hex')).toBe(FROZEN[seed]);
			expect(spawnV3(seed)).toEqual(SPAWN[seed]);
		}, 60_000);
	}
	it('keeps its 256-high profile', () => expect(worldProfile(3)).toEqual({ height: 256 }));
});
```

- [ ] **Step 2: Run it and see it pass on the unchanged tree**

Run: `npx vitest run src/engine/world/v3/frozen.test.ts`
Expected: 4 passed, about 4 s per seed. A mismatch here means the tree is not `main`'s generator. Stop and
investigate; never edit the literals.

- [ ] **Step 3: Prove the instrument goes red**

Temporarily change `LAVA_Y = 10` to `LAVA_Y = 11` in `src/engine/world/v3/columns.ts` (line 6). Run the same
command.
Expected: FAIL on seeds 1, 2 and 12345. Seed 2's hash becomes `768186486f5c996c…`.
Revert the edit (`git diff src/engine/world/v3/columns.ts` must be empty) and re-run: PASS.

- [ ] **Step 4: Write the failing `worldWraps` and `isKnownGen` tests**

In `src/engine/world/generation.test.ts`, change the import line to:

```ts
import { generateChunk, worldProfile, NEWEST_GEN_VERSION, worldWraps, isKnownGen } from './generation';
```

and add inside `describe('world profile', …)`:

```ts
	it('wraps v3 worlds and newer only', () => {
		expect([1, 2, 3].map(worldWraps)).toEqual([false, false, true]);
	});
	it('knows exactly generators 1–3', () => {
		for (const g of [1, 2, 3]) expect(isKnownGen(g)).toBe(true);
		for (const g of [0, 4, 99, -1, 2.5, '3', undefined, null, NaN]) expect(isKnownGen(g)).toBe(false);
	});
```

Run: `npx vitest run src/engine/world/generation.test.ts`
Expected: FAIL. `worldWraps` and `isKnownGen` are not exported.

- [ ] **Step 5: Implement**

In `src/engine/world/generation.ts`, after `export const NEWEST_GEN_VERSION = 3;` add:

```ts

/** Planet worlds (spec §A1): worlds from generator 3 on wrap east–west; v1/v2 worlds keep their edge walls. Derived, never stored. */
export function worldWraps(genVersion: number): boolean {
	return genVersion >= 3;
}

/** The generators this build can run. A world with any other `genVersion` is refused before anything is written (planet spec §A6). */
export function isKnownGen(g: unknown): g is 1 | 2 | 3 {
	return g === 1 || g === 2 || g === 3;
}
```

(`isKnownGen` must not call `worldProfile`: it is a pure membership test, and `worldProfile` throws.)

- [ ] **Step 6: Run both test files**

Run: `npx vitest run src/engine/world/generation.test.ts src/engine/world/v3/frozen.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/engine/world/v3/frozen.test.ts src/engine/world/generation.ts src/engine/world/generation.test.ts
git commit -m "test(worldgen): freeze v3 with a whole-world fingerprint; add worldWraps and isKnownGen"
```

---

### Task G2: Generator v4: the seam strait

**Files:**
- Modify: `src/engine/world/v3/columns.ts` (Col gets `noIce?`; add the v4 block at the end of the file)
- Modify: `src/engine/world/v3/generate.ts` (shared `generateTall(…, gen)`; export `generateChunkV4`)
- Modify: `src/engine/world/v3/features.ts` (`geode` seam clip; `stage5` takes `gen`)
- Modify: `src/engine/world/v3/trees.ts` (`stage6` takes `gen`)
- Modify: `src/engine/world/generation.ts` (`worldProfile(4)`, dispatch, extend `isKnownGen` to 4)
- Modify: `src/engine/world/generation.test.ts`
- Create: `src/engine/world/v3/seam-v4.test.ts`
- Modify: `docs/worldgen.md` (generator-versions table plus a v4 paragraph)

**Interfaces:**
- Consumes: G1 (the frozen fingerprint must stay green).
- Produces:
  - `isKnownGen` (created in G1) now also accepts 4: `g is 1 | 2 | 3 | 4`. Its consumers (A7, B2, B4) need no
    change.
  - `export function generateChunkV4(chunk: Chunk, seed: number, capture?: Capture): void` (v3/generate.ts).
  - `export function columnV4(seed: number, wx: number, wz: number): Col` and
    `export const columnFor = (gen: 3 | 4, seed: number, wx: number, wz: number): Col` (v3/columns.ts). The world
    map (section C) uses `columnFor`.
    Caveat for C: `Col.h` is the pre-shape surface height. It ignores the 3-D mountain shape (±22) and trees, so
    the map should prefer real top blocks when a chunk is loaded.
  - `export const seamDist = (wx: number) => Math.min(wx, 512 - wx)`,
    `SEAM_FLAT = 4, SEAM_FORCE = 12, SEAM_CAVE = 16, SEAM_ICE = 8, SEABED_HRAW = 104, SEAM_FORCE_MIN = 8`,
    `seamForceEnd(seed, wx, wz)` and `seamWeight(seed, wx, wz)` (v3/columns.ts).
  - `NEWEST_GEN_VERSION` stays **3** in this task. New worlds switch to 4 in G3.

**Depends on:** G1.

- [ ] **Step 1: Write the failing tests**

Create `src/engine/world/v3/seam-v4.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { Chunk } from '../chunk';
import { generateChunk } from '../generation';
import { generateChunkV4, type Capture } from './generate';
import { V3, isLiquidId } from './blocks';
import { column, columnV4, columnFor, seamDist } from './columns';

const SEEDS = [1, 2, 102, 777, 12345];
/** 0 and 31 hold the band; 1 and 30 are the first chunks wholly ≥ 16 from the seam (where a leak would show); 2, 15, 29 are controls. */
const CXS = [0, 1, 2, 15, 29, 30, 31];

describe('generator v4 — the seam strait (planet spec §A5, §7 test 2)', () => {
	it('equals v3 for every column ≥ 16 from the seam, and is a clean, level strait within 4', () => {
		for (const seed of SEEDS) {
			let farDiff = 0, bandBad = 0, nearChanged = 0;
			for (const cx of CXS) for (let cz = 0; cz < 32; cz++) {
				const a = new Chunk(cx, cz, 256); generateChunk(a, seed, 3);
				const b = new Chunk(cx, cz, 256); generateChunk(b, seed, 4);
				for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
					const d = seamDist(cx * 16 + lx); let colDiff = 0;
					for (let y = 0; y < 256; y++) { const i = y * 256 + lz * 16 + lx; if (a.blocks[i] !== b.blocks[i]) colDiff++; }
					if (d >= 16) farDiff += colDiff; else if (colDiff > 0) nearChanged++;
					if (d >= 4) continue;
					const at = (y: number) => b.blocks[y * 256 + lz * 16 + lx];
					for (let y = 1; y <= 103; y++) if (at(y) === V3.air || isLiquidId(at(y))) { bandBad++; break; } // solid up to the level seabed: no cave, lava, pool or geode air
					for (let y = 104; y <= 120; y++) if (at(y) !== V3.water) { bandBad++; break; } // open water up to the sea surface: no land, no ice
					for (let y = 121; y < 256; y++) if (at(y) !== V3.air) { bandBad++; break; } // nothing above the sea: no land, no leaves
				}
			}
			expect({ seed, farDiff, bandBad }).toEqual({ seed, farDiff: 0, bandBad: 0 });
			expect(nearChanged).toBeGreaterThan(10_000); // the instrument sees the band: plain v3 changes 0 columns here
		}
	}, 60_000);

	it('carves nothing within 4 of the seam (Capture.kind 2 = cave air or cave lava)', () => {
		for (const seed of SEEDS) for (const cx of [0, 31]) for (let cz = 0; cz < 32; cz++) {
			const cap: Capture = {}; generateChunkV4(new Chunk(cx, cz, 256), seed, cap);
			let carved = 0;
			for (let lx = 0; lx < 16; lx++) { if (seamDist(cx * 16 + lx) >= 4) continue; for (let lz = 0; lz < 16; lz++) for (let y = 0; y < 256; y++) if (cap.kind![y * 256 + lz * 16 + lx] === 2) carved++; }
			expect({ seed, cx, cz, carved }).toEqual({ seed, cx, cz, carved: 0 });
		}
	}, 60_000);

	it('sea ice stops on a ragged line, never within 4 of the seam', () => {
		const edges: number[] = [];
		for (let cz = 0; cz < 32; cz++) {
			const c = new Chunk(0, cz, 256); generateChunk(c, 12345, 4);
			for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) if (c.blocks[120 * 256 + lz * 16 + lx] === V3.ice) { edges.push(lx); break; }
		}
		expect(edges.length).toBeGreaterThan(20); // seed 12345 has sea ice along the seam (measured 72 rows)
		expect(Math.min(...edges)).toBeGreaterThanOrEqual(4);
		expect(new Set(edges).size).toBeGreaterThanOrEqual(3); // ragged, not a ruler line (measured x 5..8)
	});

	it('the strait’s banks wander like a natural coast, not a dug canal', () => {
		// Per seed and side: the bank is the first dry column (top block at y ≥ 120, not water/ice) going inland from the
		// seam within 16. pair = share of rows whose bank sits in the busiest two adjacent x values; runs = share of rows
		// inside runs of ≥ 12 consecutive rows with the same bank (a ruler-straight shore). Measured over these 6 seeds:
		// v3 itself 0.368 / 0.358, this v4 0.406 / 0.282, a constant forced-coast end 0.532 / 0.577 (the gate-2 canal).
		let pairSum = 0, runSum = 0, n = 0;
		for (const seed of [1, 2, 42, 102, 777, 12345]) for (const [side, cx] of [['W', 0], ['E', 31]] as const) {
			const counts = new Map<number, number>(); let rows = 0, prev = -2, run = 0, runRows = 0;
			for (let cz = 0; cz < 32; cz++) {
				const c = new Chunk(cx, cz, 256); generateChunk(c, seed, 4);
				for (let lz = 0; lz < 16; lz++) {
					let bank = -1;
					for (let k = 0; k < 16 && bank < 0; k++) {
						const lx = side === 'W' ? k : 15 - k;
						let y = 255; while (y > 0 && c.blocks[y * 256 + lz * 16 + lx] === V3.air) y--;
						const b = c.blocks[y * 256 + lz * 16 + lx];
						if (y >= 120 && b !== V3.water && b !== V3.ice) bank = k;
					}
					if (bank >= 0) { rows++; counts.set(bank, (counts.get(bank) ?? 0) + 1); }
					if (bank >= 0 && bank === prev) run++; else { if (run >= 12) runRows += run; run = bank >= 0 ? 1 : 0; }
					prev = bank;
				}
			}
			if (run >= 12) runRows += run;
			let pair = 0; for (let d = 0; d < 16; d++) pair = Math.max(pair, (counts.get(d) ?? 0) + (counts.get(d + 1) ?? 0));
			pairSum += pair / rows; runSum += runRows / rows; n++;
		}
		expect(pairSum / n).toBeLessThan(0.47);
		expect(runSum / n).toBeLessThan(0.4);
	}, 60_000);

	it('columnFor picks the generator’s column function', () => {
		for (const [x, z] of [[0, 100], [3, 200], [10, 300], [256, 256], [505, 40]]) {
			expect(columnFor(3, 2, x, z)).toEqual(column(2, x, z));
			expect(columnFor(4, 2, x, z)).toEqual(columnV4(2, x, z));
		}
		expect(columnV4(2, 2, 100).h).toBe(103); // the strait's level seabed
		expect(columnV4(2, 300, 100)).toEqual(column(2, 300, 100)); // untouched away from the seam
	});
});
```

In `src/engine/world/generation.test.ts`:
- Change the import line to

  ```ts
  import { generateChunk, worldProfile, NEWEST_GEN_VERSION, isKnownGen, worldWraps } from './generation';
  ```

- Replace the body of `it('maps generator versions to heights and rejects unknown ones', …)` with:

```ts
		expect(worldProfile(1)).toEqual({ height: 64 });
		expect(worldProfile(2)).toEqual({ height: 256 });
		expect(worldProfile(3)).toEqual({ height: 256 });
		expect(worldProfile(4)).toEqual({ height: 256 });
		expect(NEWEST_GEN_VERSION).toBe(3);
		expect(() => worldProfile(5)).toThrow(RangeError);
		expect(() => generateChunk(new Chunk(0, 0, 256), 1, 5)).toThrow(RangeError);
```

and replace G1's `wraps v3 worlds and newer only` and `knows exactly generators 1–3` tests with:

```ts
	it('knows exactly generators 1–4', () => {
		for (const g of [1, 2, 3, 4]) expect(isKnownGen(g)).toBe(true);
		for (const g of [0, 5, 99, -1, 3.5, '4', undefined, null, NaN]) expect(isKnownGen(g)).toBe(false);
	});
	it('wraps v3 and v4 worlds only', () => {
		expect([1, 2, 3, 4].map(worldWraps)).toEqual([false, false, true, true]);
	});
	it('runs v4 through the dispatcher: v3 away from the seam, different at it', () => {
		const a = new Chunk(16, 16, 256), b = new Chunk(16, 16, 256); generateChunk(a, 2, 3); generateChunk(b, 2, 4);
		expect(b.blocks).toEqual(a.blocks);
		const c = new Chunk(0, 5, 256), d = new Chunk(0, 5, 256); generateChunk(c, 2, 3); generateChunk(d, 2, 4);
		expect(d.blocks).not.toEqual(c.blocks);
	});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/engine/world/v3/seam-v4.test.ts src/engine/world/generation.test.ts`
Expected: FAIL. `generateChunkV4`, `columnV4`, `columnFor` and `seamDist` are not exported, `isKnownGen(4)` is
false, and `worldProfile(4)` throws.

- [ ] **Step 3: `columns.ts`: the v4 column**

Replace the `Col` type line with:

```ts
export type Col = { h: number; hRaw: number; biome: number; land: number; amp: number; ent: number; river: number; T: number; Hu: number; ravW: number; ravDepth: number; M: number; noIce?: boolean /* v4 seam band only */ };
```

Append at the end of the file:

```ts

// ---- Generator v4: the seam strait (planet worlds, spec §A5). v3 never calls anything below.
/** Distance to the x seam on the lattice: node 0 and node 512 are the seam. Negative outside the world (padding). */
export const seamDist = (wx: number) => Math.min(wx, 512 - wx);
/** v4 band widths, chosen from measurement (plan §G): terrain forced within SEAM_FORCE, level seabed within SEAM_FLAT. */
export const SEAM_FLAT = 4, SEAM_FORCE = 12, SEAM_CAVE = 16, SEAM_ICE = 8;
/** Level seabed at the seam: hRaw 104 → top solid block y = 103, 17 blocks of water under the sea surface (y 120). */
export const SEABED_HRAW = 104;
/** The forced coast ends between SEAM_FORCE_MIN and SEAM_FORCE, wandering along z (each side its own noise), so the strait's banks are not ruler-straight. Never beyond SEAM_FORCE: a column reads 5 around it, so 12 is the most that keeps dSeam ≥ 16 untouched. */
export const SEAM_FORCE_MIN = 8;
export const seamForceEnd = (seed: number, wx: number, wz: number) => SEAM_FORCE_MIN + (SEAM_FORCE - SEAM_FORCE_MIN) * clamp(0.5 + 1.1 * fields(seed).PATCH(wz / 16, wx < 256 ? 377.75 : 517.25), 0, 1);
/** Weight of the seam strait for a column: 1 within SEAM_FLAT, 0 from the (wandering) forced-coast end out. */
export const seamWeight = (seed: number, wx: number, wz: number) => { const e = seamForceEnd(seed, wx, wz); const d = seamDist(wx); return d >= e ? 0 : 1 - smooth((d - SEAM_FLAT) / (e - SEAM_FLAT)); };
/** Cave-density offset at a lattice node (blocks): 64 within SEAM_FLAT, 0 from SEAM_CAVE out (node-aligned, spec §A5.3). */
export const seamCaveOffset = (wx: number) => 64 * (1 - smooth((seamDist(wx) - SEAM_FLAT) / (SEAM_CAVE - SEAM_FLAT)));
/** v4 column: v3's column, pulled down to a level seabed near the seam, ravines narrowed, sea ice cut on a ragged line. */
export function columnV4(seed: number, wx: number, wz: number): Col {
	const c = column(seed, wx, wz); const d = seamDist(wx);
	if (d >= SEAM_FORCE) return c;
	const w = seamWeight(seed, wx, wz);
	if (w === 0 && d >= SEAM_ICE) return c;
	const hRaw = c.hRaw + (SEABED_HRAW - c.hRaw) * w;
	const h = Math.ceil(hRaw) - 1;
	const biome = h < SEA - 2 ? BIOME.ocean : c.land;
	const amp = h > SEA + 6 ? 22 * smooth((c.M - 0.4) / 0.35) * smooth((h - SEA - 6) / 20) : 0;
	const ravW = h > SEA + 8 && amp < 6 ? c.ravW * (1 - w) : 0;
	const iceEdge = SEAM_FLAT + (SEAM_ICE - SEAM_FLAT) * 0.5 * (fields(seed).PATCH(wz / 21, 913.5) + 1); // ragged line, dSeam 4..8
	const noIce = c.land === BIOME.snowy && d < iceEdge;
	return { ...c, h, hRaw, biome, amp, ravW, noIce };
}
/** The column function a generator version uses (the world map's source). */
export const columnFor = (gen: 3 | 4, seed: number, wx: number, wz: number): Col => (gen === 4 ? columnV4(seed, wx, wz) : column(seed, wx, wz));
```

(`fields`, `clamp`, `smooth`, `SEA` and `BIOME` are already imported or defined in `columns.ts`. `1.1 * PATCH` is
`2.2 × 0.5 × PATCH`: simplex values cluster near 0, so the gain spreads the end over the whole 8..12 range.)

- [ ] **Step 4: `generate.ts`: one body for v3 and v4**

Replace the import from `./columns` with:

```ts
import { column, columnV4, seamCaveOffset, type Col, BIOME, SEA, ENT_T, DEEPSLATE_Y, DEEP_BLEND, LAVA_Y, SURF_MARGIN, RAVINE_FLOOR, cheeseDensity, tunnelDensity, isBeach, snowLine } from './columns';
```

Replace

```ts
export function generateChunkV3(chunk: Chunk, seed: number, capture?: Capture): void {
	if (chunk.height !== H) throw new RangeError('generator v3 needs a 256-high chunk');
```

with

```ts
export function generateChunkV3(chunk: Chunk, seed: number, capture?: Capture): void { generateTall(chunk, seed, 3, capture); }
/** Generator v4 (planet worlds, spec §A5): v3 plus the seam strait. Identical to v3 for every column with seamDist ≥ 16. */
export function generateChunkV4(chunk: Chunk, seed: number, capture?: Capture): void { generateTall(chunk, seed, 4, capture); }

function generateTall(chunk: Chunk, seed: number, gen: 3 | 4, capture?: Capture): void {
	if (chunk.height !== H) throw new RangeError(`generator v${gen} needs a 256-high chunk`);
	const colOf = gen === 4 ? columnV4 : column;
```

Then make these four edits inside the body:
1. Stage 1: `const c = column(seed, bx + px - PAD, bz + pz - PAD);` → `const c = colOf(seed, bx + px - PAD, bz + pz - PAD);`
2. Stage 2: immediately after `Dtn[k] = tunnelDensity(f, wx, y, wz, c.h, boost);` add

   ```ts
   			if (gen === 4) { const o = seamCaveOffset(wx); Dch[k] -= o; Dtn[k] -= o; } // node-aligned (spec §A5.3): 0 for every node ≥ 16 from the seam
   ```

3. Stage 4: `blocks[i] = y === SEA && c.land === BIOME.snowy ? V3.ice : V3.water;` →
   `blocks[i] = y === SEA && c.land === BIOME.snowy && !c.noIce ? V3.ice : V3.water;`
4. The two stage calls become
   `stage5(ctx, seed, cx, cz, col, wn, caveCeil, kind, yTop, f, gen);` and `stage6(ctx, seed, cx, cz, gen);`.

- [ ] **Step 5: `features.ts`: geodes never cut by the seam**

Import: `import { column, type Col, chunkMaxH, BIOME, SEA, MOUNTAIN_GATE, seamDist, SEAM_FLAT } from './columns';`

`geode` signature and loop head:

```ts
/** `seamClip` (v4 only): no write in columns with seamDist < seamClip, so no geode is ever cut by the seam (its air stays enclosed). */
export function geode(c: Ctx, g: GeodeInst, seamClip = 0): void {
```

and in its loop, `const x = g.x + dx, y = g.y + dy, z = g.z + dz; const d = dist(x, y, z); let v: number;` becomes

```ts
		const x = g.x + dx, y = g.y + dy, z = g.z + dz; if (seamDist(x) < seamClip) continue; const d = dist(x, y, z); let v: number;
```

(With `seamClip = 0` this never skips inside the world, since `seamDist(x) ≥ 0` for x in 0..512, so v3 is
unchanged.)

`stage5` gains a last parameter `gen: 3 | 4 = 3`, and its geode line becomes

```ts
		W.replays++; for (const g of geodesOf(seed, ncx, ncz)) { W.instances++; geode(ctx, g, gen === 4 ? SEAM_FLAT : 0); }
```

- [ ] **Step 6: `trees.ts`: no tree where v4 moved the ground**

Import: `import { column, BIOME, SEA, ENT_T, isBeach, snowLine, flatCell, inRavineChannel, tunnelFree, seamDist, SEAM_FORCE } from './columns';`

```ts
export function stage6(ctx: Ctx, seed: number, cx: number, cz: number, gen: 3 | 4 = 3): void {
	const { bx, bz } = ctx;
	for (let ncz = cz - 1; ncz <= cz + 1; ncz++) for (let ncx = cx - 1; ncx <= cx + 1; ncx++) {
		if (ncx < 0 || ncz < 0 || ncx > 31 || ncz > 31) continue;
		W.replays++; for (const t of treesOf(seed, ncx, ncz)) { if (gen === 4 && seamDist(t.x) < SEAM_FORCE) continue; // v4: trees are placed from v3 columns, so none where v4 moved the ground
			if (t.x + 4 >= bx && t.x - 4 <= bx + 15 && t.z + 4 >= bz && t.z - 4 <= bz + 15) W.instances++; t.sp.draw(ctx, t); }
	}
}
```

Do **not** touch `treesOf`, `tunnelFree`, `inRavineChannel`, `column` or `spawnV3`. Gate 1 measured that fading
inside them flips about 120 tree candidates and leaks canopies outside the band. v4 spawns with `spawnV3`, which is
near the centre (x 128–384), far from the band.

- [ ] **Step 7: `generation.ts`: know and dispatch v4**

```ts
import { generateChunkV3, generateChunkV4 } from './v3/generate';
```

Extend G1's `isKnownGen` in place (do not add a second declaration):

```ts
export function isKnownGen(g: unknown): g is 1 | 2 | 3 | 4 {
	return g === 1 || g === 2 || g === 3 || g === 4;
}
```

In `worldProfile`, after the `genVersion === 3` line, add `if (genVersion === 4) return { height: 256 };`.
In `generateChunk`, replace `else generateChunkV3(chunk, seed);` with

```ts
	else if (genVersion === 3) generateChunkV3(chunk, seed);
	else generateChunkV4(chunk, seed);
```

(`worldProfile` has already thrown for anything that isn't 1–4.) Leave `NEWEST_GEN_VERSION = 3`.

- [ ] **Step 8: Run the new tests**

Run: `npx vitest run src/engine/world/v3/seam-v4.test.ts src/engine/world/generation.test.ts src/engine/world/v3/frozen.test.ts`
Expected: PASS (measured: 3 files, 30 tests, ~12 s wall with 2 workers).

- [ ] **Step 9: Prove the v4 instrument goes red, three times, then restore**

1. In `seamCaveOffset` replace `seamDist(wx)` with `Math.min(wx + 0.5, 511.5 - wx)`, which is the column-centre
   distance gate 1 warned about. Run `npx vitest run src/engine/world/v3/seam-v4.test.ts`.
   Expected: FAIL on the first test, `farDiff: 1281` on seed 1 (measured). Revert.
2. In `generateChunk` temporarily dispatch gen 4 to `generateChunkV3`. Run the same file.
   Expected: FAIL with `bandBad: 4514` on seed 1 (measured). Revert.
3. Make the forced coast straight again: `export const seamForceEnd = (_seed: number, _wx: number, _wz: number) => SEAM_FORCE;`.
   Run the same file with `-t wander`.
   Expected: FAIL, `expected 0.5325… to be less than 0.47` (measured). Revert.

`git diff` must then show only this task's intended edits.

- [ ] **Step 10: Run the whole v3 suite (regression, including frozen)**

Run: `npx vitest run src/engine/world/`
Expected: all pass (about 75 s on a fast machine; `maxWorkers: 2`). `chunk-jobs.test.ts` needs `public/atlas.json`
(A0 builds it); a missing atlas is an environment error, not a red.

- [ ] **Step 11: Docs**

In `docs/worldgen.md` § "Generator versions":
- Add the table row `| 4 | v3/generate.ts generateChunkV4 — v3 plus the seam strait (planet worlds) | 256 | built; "New world" switches to it in G3 |`.
- Change the v3 row's status to `frozen (whole-world fingerprint: v3/frozen.test.ts)`.
- Add one paragraph:

> **v4 (planet worlds).** Worlds from v3 on wrap east–west (x = 511 next to x = 0, see `docs/planet.md`). v3 terrain
> was never meant to meet itself, so v4 adds a *seam strait*. The distance used is `seamDist(wx) = min(wx, 512 − wx)`,
> measured on lattice nodes.
> - Within 12 columns of the seam, terrain is pulled down to a level seabed (top block y 103) that is reached
>   within 4. Where the forced coast ends wanders along z between 8 and 12 (`seamForceEnd`), so the strait's banks
>   are as irregular as v3's own coasts (measured, `v3/seam-v4.test.ts`).
> - Sea ice stops on a ragged line 4–8 from the seam.
> - Cave and tunnel densities get a lattice-node offset that is 0 from 16 out. Ravines narrow.
> - Geodes are clipped within 4. Trees whose trunk is within 12 are dropped.
>
> v4 equals v3 block-for-block for every column ≥ 16 from the seam. `v3/seam-v4.test.ts` checks this on 5 seeds;
> the plan measured 14. Never move the cave fade into `column()`, `tunnelFree` or `inRavineChannel`: those also
> decide tree placement, and the change would leak outside the band.

- [ ] **Step 12: Commit**

```bash
git add src/engine/world/v3/columns.ts src/engine/world/v3/generate.ts src/engine/world/v3/features.ts src/engine/world/v3/trees.ts src/engine/world/generation.ts src/engine/world/generation.test.ts src/engine/world/v3/seam-v4.test.ts docs/worldgen.md
git commit -m "feat(worldgen): generator v4 — v3 plus a clean seam strait for planet worlds"
```

---

### Task G3: New worlds use generator v4 (the switch-on)

Small, but it must land **last** among the gen-related tasks. The moment `NEWEST_GEN_VERSION` is 4:
- `World.create` makes gen-4 worlds;
- `mp-api` posts `gen: 4`;
- `main.ts` and the bot SDK send `hello.gen = 4`, which today's server refuses on **every** world (4005).

**Files:**
- Modify: `src/engine/world/generation.ts` (`NEWEST_GEN_VERSION = 4`)
- Modify: `src/engine/world/generation.test.ts` (`expect(NEWEST_GEN_VERSION).toBe(4)`)
- Modify: `src/engine/world/world.test.ts:195` (`genVersion: 4`)
- Modify: `src/ui/mp-menu-model.test.ts` (the `createWorld posts name, seed, mustMine and the generator version`
  test pins `gen: 4`)
- Create: `src/net/mp-api.newest.test.ts` (new multiplayer worlds post `gen: 4`; un-mocked, unlike B2's
  `mp-api.test.ts`, which mocks `NEWEST_GEN_VERSION` to 99 to prove `mp-api.ts` follows the constant)
- Modify: `docs/worldgen.md` (v3 row "frozen", v4 row "current", `NEWEST_GEN_VERSION = 4` sentence)

**Interfaces:**
- Consumes: G2, plus these tasks from the other sections, which must be merged first:
  - A1, the wrap core: new gen-4 worlds wrap.
  - A7, the fail-closed `isKnownGen` guards in `DualAdapter.loadWorld` (and the save guard).
  - B1, the server: `supportedGen {3,4}`, `genHeight[4] = 256`, and the hello rule in `Registry.Join`.
  - B2, the client protocol: `CLIENT_VERSION = 2`, the MP welcome refuses unknown gens, `mp-api.ts` follows
    `NEWEST_GEN_VERSION`.
  - B4, the bot SDK: welcome-path refusal and canonical edits.
  - B6, the scripts: gen-3 hard-codes in `scripts/menu-smoke.ts`, `scripts/mp-e2e.ts` and the bot test helpers
    accept 3 and 4.
- Produces: `NEWEST_GEN_VERSION === 4`.

**Depends on:** G2, A1, A7, B1, B2, B4, B6.

- [ ] **Step 1: Update the expectations first (failing)**

`generation.test.ts`: `expect(NEWEST_GEN_VERSION).toBe(4);`.
`world.test.ts:195`: `expect(w).toMatchObject({ height: 256, genVersion: 4, saveVersion: 3 });`.
`mp-menu-model.test.ts`, in `createWorld posts name, seed, mustMine and the generator version` (line ~186 on staging):
`expect(body).toEqual({ name: 'Castle', seed: 42, mustMine: true, gen: 4 });`.

Create `src/net/mp-api.newest.test.ts`:

```ts
// Planet spec §4: new multiplayer worlds are created with generator v4. B2's mp-api.test.ts mocks NEWEST_GEN_VERSION
// to prove mp-api.ts follows the constant; this file is un-mocked and pins the value the server receives.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MpApi } from './mp-api';

afterEach(() => vi.unstubAllGlobals());

describe('MpApi.createWorld (switch-on)', () => {
	it('creates new multiplayer worlds with generator 4', async () => {
		const bodies: unknown[] = [];
		vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
			bodies.push(JSON.parse(String(init.body)));
			return { ok: true, status: 200, json: async () => ({ uuid: 'u', name: 'P', mustMine: false, createdAt: 1, online: [] }) } as Response;
		}));
		await new MpApi('http://127.0.0.1:1/', 'tok').createWorld('P', 7, false);
		expect(bodies).toEqual([{ name: 'P', seed: 7, mustMine: false, gen: 4 }]);
	});
});
```

Run: `npx vitest run src/engine/world/generation.test.ts src/engine/world/world.test.ts src/ui/mp-menu-model.test.ts src/net/mp-api.newest.test.ts`
Expected: 4 failures (each got 3).

- [ ] **Step 2: Switch**

`src/engine/world/generation.ts`: `export const NEWEST_GEN_VERSION = 4;`

- [ ] **Step 3: Run the full suite and the multiplayer e2e**

Run, in order (each must pass; every one uses its own local servers, never the live server or production):
1. `npx vitest run`
2. `npm run e2e:mp` (the mp e2e incl. E14, on a local `mcserver` with a temp DB; new worlds are now gen 4)
3. `npm run smoke:menu` (B6's menu-smoke edit follows `NEWEST_GEN_VERSION`: this is where it is first seen green on
   gen 4)
4. `npm run test:bot` (rebuilds the SDK; its welcome fixture is now gen 4)
5. `npm run bots:test` (needs `npm run bots:install` once, B5)

Expected: all pass. Any failure that names gen 3 is a hard-code section B missed: fix it in that file, don't
loosen the test.

- [ ] **Step 4: Docs and commit**

`docs/worldgen.md`: v3 status "frozen", v4 status "current", and "`NEWEST_GEN_VERSION = 4` is what "New world"
uses".

```bash
git add src/engine/world/generation.ts src/engine/world/generation.test.ts src/engine/world/world.test.ts src/ui/mp-menu-model.test.ts src/net/mp-api.newest.test.ts docs/worldgen.md
git commit -m "feat(worldgen): new worlds use generator v4"
```

## Cross-section notes (for the merge)

- **G1 → A1, A7, B2, B4:** `worldWraps` and `isKnownGen` (1–3) land in G1 so nothing waits on the generator. G2
  extends `isKnownGen` to 4; until G3 every new world is still gen 3.
- **G2 → C:** the world map uses `columnFor(gen, seed, wx, wz)`. Its `h` excludes the 3-D mountain shape (±22) and
  trees, so the map prefers real top blocks for loaded chunks.
- **G3 is the switch-on and depends on A1, A7, B1, B2, B4 and B6.** Until then the branch can be tested end to end on gen-3
  worlds (which wrap per A1) and on hand-made gen-4 worlds.
- Spawn: v4 uses `spawnV3` (`main.ts` already branches `genVersion >= 3`) and `mp-spawn`. No change is needed.
  Sea level for v4 in `game-audio.ts` is `genVersion === 1 ? … : SEA_LEVEL_V2` = 120, which is correct.
- `src/engine/world/v3/mapcheck.ts` stays v3-only, by design.

# Section B


Spec: `docs/superpowers/specs/2026-10-04-planet-worlds-design.md` §4, §7 tests 7–8 (mp parts), §8.
Interfaces: `scratchpad/plan/INTERFACES.md` (binding).

Working rules for every task in this section (spec §8):
- The worktree has **no `.env.local`**. Never point anything at the production site, save API, live server
  (`minicraft-server.leap-forward.ca`), the tunnel or live bots. Multiplayer tests start their own
  `mcserver` on a temp DB (the Go harness, `scripts/mp-e2e.ts`, `bots/test/mcserver.ts`).
- Stage explicit paths only (`git add <paths>`), never `git add -A`: review agents leave files in
  `.claude/agent-memory/`.
- Go is at `~/.local/go/bin/go`. Root vitest: `npx vitest run <path>`. SDK tests need the bundle:
  `npm run build:bot` (the worktree has a real `npm ci` install, not a symlinked `node_modules`, so the
  build guard passes; if it ever fails with the symlink guard, run `npm ci` in the worktree).
  `bots/` has no `node_modules` yet: the first bots task runs `npm run bots:install` once.
- Tabs for indentation (1 tab = 4 spaces), match the surrounding code.

Cross-section dependencies used here:
- **A1** (`coords.ts`): `wrapX`, `wrapCx`, `wrapDeltaX`; `World.wraps`, `World.resolve`, `World.canonX`
  (float-safe: `wraps ? wrapX(x) : x`, **no floor**).
- **G1** (`generation.ts`): `isKnownGen` (knows 1, 2, 3; **G2** extends it to 4), `worldWraps(g) = g >= 3`.
  ⚠ **`NEWEST_GEN_VERSION` stays 3 until G3 (phase 8).** Nothing in section B may assume it is 4 before then, and
  nothing may hard-code a literal gen (3 or 4) where `NEWEST_GEN_VERSION` belongs. Because `worldWraps(3)` is
  true, every gen-3 world (the e2e world, the SDK test fixture) already wraps once A1 lands: section B's wrap
  tests run on gen 3 and do not wait for G3.
- **A2/A4** (canonical edits through `mp-sync`, raycast/removal canonical, `Player.update` wraps x) and
  **C (render space: remote avatars at their nearest image, `RemotePlayers` builds `new PoseBuffer({ wraps })`)**
  are needed only by the end-to-end task B6.

Produced for other sections:
- `PoseBuffer` constructor `new PoseBuffer(opts?: { wraps?: boolean })` (B3). **Section C's remote-players task
  must construct it as `new PoseBuffer({ wraps: <world>.wraps })`** (remote-players.ts:96 today calls
  `new PoseBuffer()`), and feed the avatar's **render-space** x (nearest image) to `player-anim` `step()` so the
  walk cycle does not see a 512-block jump at the seam.
- `MpClient` refuses a `welcome` whose `world.gen` is unknown (fatal 4005) — this is spec §A6's multiplayer
  welcome path **and** the bot SDK's welcome path (BotClient uses MpClient). It is the **only** multiplayer
  unknown-gen refusal: A7 does not touch `main.ts` (`startMultiplayer`/`onSnapshot`), so there is one path and one
  screen (the existing "updated" screen, mp-exit.ts).

---

### Task B1: Server — gen 4 hosted, gen check before takeover, never refuse a newer client

**Depends on:** nothing (Go only). **Must land before any bot or site rollout (spec §4 step 1).**

**Files:**
- Modify: `server/internal/net/http.go:22-26` (`supportedGen`, `genHeight`)
- Modify: `server/internal/net/conn.go:278-281` (remove the hello-time gen check)
- Modify: `server/internal/net/registry.go:141-156` (`Registry.Join`: the new gen rule)
- Modify: `server/internal/hub/world.go` (add `func (w *World) Gen() int` next to `Empty()`, ~line 357)
- Test: `server/internal/net/net_test.go` (`TestRefusals` case "gen 4", `TestG13Worlds` gen-4 POST,
  new `TestPlanetGenRules`, new `TestPlanetStaleTabRefusedBeforeTakeover`)

**Interfaces:**
- Produces: `(*hub.World).Gen() int` (the world row's gen; `row` is immutable after `NewWorld`).
- Produces (wire behaviour): `POST /worlds {gen: 4}` → 200 with height 256; `hello` is refused with
  4005 `gen_unsupported` iff `hello.gen < world.gen` or the world's gen is not in `supportedGen`; a hello with
  a gen newer than the server knows is **never** refused for its gen.

- [ ] **Step 1: Write the failing tests.** In `server/internal/net/net_test.go`:

  (a) In `TestRefusals` (`net_test.go:1069`), replace the `"gen 4"` case (it now means "a newer client", which
  must be admitted) with an old-client case:

```go
		{"gen 2", func() proto.Hello { x := hello(w.UUID, "Noah", "b"); x.Gen = 2; return x }(), proto.CloseGenUnsupported},
```

  (b) In `TestG13Worlds` (`net_test.go:758-760`), replace the gen-4 refusal with:

```go
	res4, b4 := h.do(http.MethodPost, "/worlds", map[string]any{"name": "planet", "seed": 1, "gen": 4})
	if res4.StatusCode != http.StatusOK {
		t.Fatalf("POST gen 4 = %d %s, want 200", res4.StatusCode, b4)
	}
	if res, _ := h.do(http.MethodPost, "/worlds", map[string]any{"name": "future", "seed": 1, "gen": 5}); res.StatusCode != http.StatusBadRequest {
		t.Fatalf("POST gen 5 = %d, want 400", res.StatusCode)
	}
```

  The "planet" world is created after "three", so it is the newest unoccupied world and lists right after the
  occupied one. In the same test, change exactly this assertion (verified against staging c4ed8d3's
  `net_test.go`, ~line 779):

```go
	if strings.Join(order, ",") != "one,planet,three,two" {
		t.Fatalf("order %v, want one,planet,three,two (occupied first, then newest)", order)
	}
```

  Nothing else in `TestG13Worlds` changes: `rows[0]` is still "one" (occupied), `rows[1]` ("planet") still has
  `online: []`, and the no-delete block (`DELETE` → 405, world still listed) stays exactly as it is — it is the
  regression check that this branch never brings a delete path back.

  (c) Append two new tests:

```go
// ── planet worlds: generator rules (planet spec §4) ──

// The shared client helpers fail through cl.t, which h.dial() sets to the parent test; each subtest rebinds
// cl.t = t so a failure fails that subtest only and every failing case is reported.
//
// Red builds: today's conn.hello() check (`!supportedGen[h.Gen]`) refuses the gen-4 and gen-9 hellos on
// the gen-3 world; a rule that only checks supportedGen admits the gen-3 hello into the gen-4 world.
func TestPlanetGenRules(t *testing.T) {
	h := newHarness(t)
	w3 := h.world("three")
	w4, err := h.st.CreateWorld("four", 42, 4, 256, false)
	if err != nil {
		t.Fatal(err)
	}
	w5, err := h.st.CreateWorld("five", 42, 5, 256, false)
	if err != nil {
		t.Fatal(err)
	}
	withGen := func(world, name string, gen int) proto.Hello {
		x := hello(world, name, "b-"+name)
		x.Gen = gen
		return x
	}
	joins := []struct {
		name    string
		h       proto.Hello
		wantGen int
	}{
		{"gen-3 hello into a gen-3 world", withGen(w3.UUID, "Ana", 3), 3},
		{"gen-4 hello into a gen-3 world (a newer client)", withGen(w3.UUID, "Bo", 4), 3},
		{"gen-9 hello into a gen-3 world (never refuse a newer client)", withGen(w3.UUID, "Cy", 9), 3},
		{"gen-4 hello into a gen-4 world", withGen(w4.UUID, "Di", 4), 4},
	}
	for _, c := range joins {
		t.Run(c.name, func(t *testing.T) {
			cl := h.dial()
			cl.t = t // fail this subtest, not the parent: every failing case prints
			wel := cl.join(c.h)
			if wel.World.Gen != c.wantGen || wel.World.Height != 256 {
				t.Fatalf("welcome gen %d height %d, want gen %d height 256", wel.World.Gen, wel.World.Height, c.wantGen)
			}
		})
	}
	refusals := []struct {
		name string
		h    proto.Hello
	}{
		{"gen-3 hello into a gen-4 world (an old client)", withGen(w4.UUID, "Ed", 3)},
		{"gen-2 hello into a gen-3 world", withGen(w3.UUID, "Flo", 2)},
		{"any hello into a world whose gen this server cannot host", withGen(w5.UUID, "Gus", 9)},
	}
	for _, c := range refusals {
		t.Run(c.name, func(t *testing.T) {
			cl := h.dial()
			cl.t = t
			cl.send(c.h)
			m := cl.until(proto.TError, 3*time.Second, nil)
			var e proto.ErrorMsg
			json.Unmarshal(m.data, &e)
			if e.Code != proto.CloseGenUnsupported || e.Message != "gen_unsupported" {
				t.Fatalf("error %d %q, want 4005 gen_unsupported", e.Code, e.Message)
			}
			if code := cl.closeCode(3 * time.Second); code != proto.CloseGenUnsupported {
				t.Fatalf("close %v, want 4005", code)
			}
		})
	}
}

// Red builds: (1) today's server, which refuses the live gen-4 hello itself (conn.hello's supportedGen check);
// (2) the new gen check placed after e.w.Join, so a stale old-gen tab with the kid's name and browser id first
// kicks his live session (4001), then is refused.
func TestPlanetStaleTabRefusedBeforeTakeover(t *testing.T) {
	h := newHarness(t)
	kicks := h.logKicks()
	w4, err := h.st.CreateWorld("four", 42, 4, 256, false)
	if err != nil {
		t.Fatal(err)
	}
	live := h.dial()
	live.keepalive()
	lh := hello(w4.UUID, "Noah", "X")
	lh.Gen = 4
	live.join(lh)

	stale := h.dial()
	sh := hello(w4.UUID, "Noah", "X")
	sh.Gen = 3
	stale.send(sh)
	if code := stale.closeCode(3 * time.Second); code != proto.CloseGenUnsupported {
		t.Fatalf("stale tab close %v, want 4005", code)
	}
	for _, c := range kicks.of("noah") {
		if c == proto.CloseReplaced {
			t.Fatalf("the live session was taken over (kicks %v)", kicks.of("noah"))
		}
	}
	live.send(proto.Edit{T: proto.TEdit, Cid: 1, Ops: editOps(1, 1)})
	live.waitEcho(1, 3*time.Second)
}
```

- [ ] **Step 2: Run them and see them fail.**

  Run: `cd server && ~/.local/go/bin/go test ./internal/net/ -run 'TestPlanet|TestRefusals|TestG13Worlds' -count=1`
  Expected FAIL (measured on staging c4ed8d3 at gate 2):
  - `TestG13Worlds`: `POST gen 4 = 400 unsupported gen`.
  - `TestPlanetGenRules`: the three "…hello into a gen-3/gen-4 world" join subtests for gens 4 and 9 each print
    `connection ended waiting for "welcome": … StatusCode(4005) … "gen_unsupported"`, and "gen-3 hello into a gen-4
    world (an old client)" prints `no "error" within 3s` (it is admitted: the rollback hazard gate 1 measured).
  - `TestPlanetStaleTabRefusedBeforeTakeover`: **fails on today's build too** — the live session's own gen-4
    hello is refused (`connection ended waiting for "welcome" … 4005`).
  `TestRefusals/gen_2` passes today (gen 2 is not in `supportedGen`) and must still pass after Step 3.

- [ ] **Step 3: Implement.**

  `server/internal/net/http.go:22-26`:

```go
// supportedGen is the set of generator versions the server hosts, with each one's world height
// (src/engine/world/generation.ts worldProfile). A hello is refused only when its gen is older than the
// world's, or the world's gen is not hosted here (Registry.Join): a newer client is never refused (planet
// spec §4).
var supportedGen = map[int]bool{3: true, 4: true}

var genHeight = map[int]int{3: 256, 4: 256}
```

  `server/internal/net/conn.go:278-281`: delete the block

```go
	if !supportedGen[h.Gen] {
		c.refuse(proto.CloseGenUnsupported, "gen_unsupported")
		return nil, 0, false
	}
```

  (the `errors.As(err, &je)` branch at `conn.go:296` already turns a `*hub.JoinError` into `c.refuse(je.Code,
  je.Message)`).

  `server/internal/hub/world.go`, after `func (w *World) Empty() bool` (~line 357):

```go
// Gen is the world's generator version (its row never changes after NewWorld).
func (w *World) Gen() int { return w.row.Gen }
```

  `server/internal/net/registry.go`, in `Join`, between `getLocked` and `e.w.Join` (the check needs the world's
  gen, and must run before the hub's takeover of a same-name session — gate 1 M4):

```go
	e, err := r.getLocked(uuid)
	if err != nil {
		return nil, hub.JoinResult{}, err
	}
	// Planet spec §4: an older client must not open a newer world (it would crash on its generator), and a
	// world this server can't host is refused to everyone. Checked before e.w.Join, so a stale tab never
	// takes over the kid's live session first. A newer client is never refused for its gen.
	if g := e.w.Gen(); !supportedGen[g] || h.Gen < g {
		return nil, hub.JoinResult{}, &hub.JoinError{Code: proto.CloseGenUnsupported, Message: "gen_unsupported"}
	}
	if r.afterGetBeforeJoin != nil {
		r.afterGetBeforeJoin()
	}
```

- [ ] **Step 4: Run the whole server suite.**

  Run: `cd server && ~/.local/go/bin/go vet ./... && ~/.local/go/bin/go test -race ./... -count=1`
  Expected: PASS (all packages; measured at gate 2: cmd/mcserver, backup, config, e2e, hub, net, proto, store).

  **Red check for the stale-tab guard (do it, then revert):** move the `if g := e.w.Gen(); …` block from before
  `if r.afterGetBeforeJoin != nil` to just after `res, err := e.w.Join(h, s)`'s error check. Run
  `go test ./internal/net/ -run TestPlanetStaleTab -count=1` → FAIL `the live session was taken over (kicks [4001
  4005])` (measured). Move it back; it passes.

- [ ] **Step 5: Commit.**

```bash
git add server/internal/net/http.go server/internal/net/conn.go server/internal/net/registry.go server/internal/hub/world.go server/internal/net/net_test.go
git commit -m "feat(server): host gen 4; refuse only older clients, before takeover

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9"
```

---

### Task B2: Client protocol — CLIENT_VERSION 2, new worlds follow NEWEST_GEN_VERSION, unknown-gen welcome is fatal

**Depends on:** G1 (`isKnownGen`). Not on G3: `NEWEST_GEN_VERSION` is still 3 in this phase, and this task must not
change that or hard-code a gen anywhere (the "new worlds are gen 4" assertion belongs to G3).

**Files:**
- Modify: `src/net/protocol.ts:17` (`CLIENT_VERSION = 2`)
- Modify: `src/net/mp-client.ts` (welcome branch of `onData`, ~line 127)
- Modify: `src/net/protocol.test.ts:100-103`
- Create: `src/net/mp-api.test.ts`
- Test: `src/net/mp-client.test.ts`

**Interfaces:**
- Consumes: `isKnownGen(g: unknown)` from `src/engine/world/generation.ts` (G1: knows 1, 2, 3; G2 adds 4);
  `NEWEST_GEN_VERSION` (3 until G3).
- Produces: `CLIENT_VERSION = 2`. `MpClient` reports `onState('fatal', 4005, {t:'error', code:4005,
  message:'gen_unsupported'})` and never calls `onWelcome`/`onSnapshot` for a welcome whose `world.gen` is unknown.
  The game's `onFatalClose` then shows the existing "updated" screen (mp-exit.ts:64); `BotClient.connect()`
  rejects with `ServerRefusedError(4005, 'gen_unsupported')` (bot-client.ts `refusalError`).

- [ ] **Step 1: Write the failing tests.**

  `src/net/protocol.test.ts:100-103` becomes:

```ts
	it('CLIENT_VERSION is 2 and POS_EVERY_MS is 100', () => {
		// 2: planet worlds (gen 4, east–west wrap). The server's MC_MIN_CLIENT is raised to 2 with the site deploy (planet spec §4).
		expect(CLIENT_VERSION).toBe(2);
		expect(POS_EVERY_MS).toBe(100);
	});
```

  In `src/net/mp-client.test.ts`, inside `describe('MpClient transport', …)` after "routes welcome, the binary
  snapshot and other messages":

```ts
	it('a welcome for a generator this build does not know is a fatal 4005, before anything is built (planet spec §A6)', () => {
		const { ws, states, errors, welcomes, snaps } = make();
		ws.open();
		ws.recv({ ...welcome, world: { ...welcome.world, gen: 99 } });
		ws.recv(new ArrayBuffer(8));
		expect(welcomes).toHaveLength(0);
		expect(snaps).toHaveLength(0);
		expect(states.at(-1)).toEqual(['fatal', 4005]);
		expect(errors.at(-1)).toEqual({ t: 'error', code: 4005, message: 'gen_unsupported' });
		expect(ws.closedWith).toBe(1000);
	});

	it('a welcome for a known generator (gen 3) is accepted', () => {
		const { ws, states, welcomes } = make();
		ws.open();
		ws.recv({ ...welcome, world: { ...welcome.world, gen: 3, height: 256 } });
		expect(welcomes).toHaveLength(1);
		expect(states.at(-1)).toEqual(['open', undefined]);
	});
```

  Create `src/net/mp-api.test.ts`. It pins that `createWorld` **follows** `NEWEST_GEN_VERSION` (mocked to 99), so the
  tempting phase-2 "fix" of writing `gen: 4` into `mp-api.ts` is red. It passes on today's build by design (mp-api.ts
  already posts `NEWEST_GEN_VERSION`); its red build is a literal gen in `mp-api.ts` (measured at gate 2: `gen: 4`
  → `expected { …gen: 4 } to deeply equal { …gen: 99 }`). G3 owns the assertion that the newest generator is 4.

```ts
// Planet spec §4: new multiplayer worlds are created with the newest generator. mp-api.ts must follow
// NEWEST_GEN_VERSION (4 after task G3), never a literal: the generation module is mocked to 99 here, so a
// hard-coded `gen: 3` or `gen: 4` in mp-api.ts is red. The "new worlds are gen 4" assertion lives in G3.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../engine/world/generation', async (importOriginal) => ({
	...(await importOriginal<typeof import('../engine/world/generation')>()),
	NEWEST_GEN_VERSION: 99,
}));

import { MpApi } from './mp-api';

afterEach(() => vi.unstubAllGlobals());

describe('MpApi.createWorld', () => {
	it('POSTs NEWEST_GEN_VERSION (not a literal) with the bearer token', async () => {
		const calls: Array<{ url: string; init: RequestInit }> = [];
		vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
			calls.push({ url, init });
			return { ok: true, status: 200, json: async () => ({ uuid: 'u', name: 'P', mustMine: false, createdAt: 1, online: [] }) } as Response;
		}));
		await new MpApi('http://127.0.0.1:1/', 'tok').createWorld('P', 7, false);
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe('http://127.0.0.1:1/worlds');
		expect(JSON.parse(String(calls[0].init.body))).toEqual({ name: 'P', seed: 7, mustMine: false, gen: 99 });
		expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
	});
});
```

- [ ] **Step 2: Run them and see them fail.**

  Run: `npx vitest run src/net/protocol.test.ts src/net/mp-client.test.ts src/net/mp-api.test.ts`
  Expected FAIL (measured at gate 2 with G1 stubbed): exactly 2 of 57 — `expected 1 to be 2` (CLIENT_VERSION) and
  `expected [ { t: 'welcome', … } ] to have a length of +0 but got 1` (the gen-99 welcome reaches `onWelcome`).
  `mp-api.test.ts` passes (see above); show its red once: replace `gen: NEWEST_GEN_VERSION` in `mp-api.ts` with
  `gen: 4`, run it, see it fail, revert.

- [ ] **Step 3: Implement.**

  `src/net/protocol.ts:17`: `export const CLIENT_VERSION = 2;`

  `src/net/mp-client.ts`: add the import and the welcome guard.

```ts
import { CLOSE, type ErrorMsg, type Hello, type ServerMsg, type Welcome } from './protocol';
import type { StorageLike } from './mp-sync';
import { isKnownGen } from '../engine/world/generation';
```

```ts
		if (m.t === 'welcome') {
			if (!isKnownGen(m.world.gen)) {
				// A world from a newer game (planet spec §A6): refused like the server's own 4005, before the
				// caller builds a World it cannot generate. The snapshot frame that follows is ignored (done).
				const err: ErrorMsg = { t: 'error', code: CLOSE.genUnsupported, message: 'gen_unsupported' };
				this.finish();
				this.ws.close(1000);
				this.handlers.onState('fatal', CLOSE.genUnsupported, err);
				return;
			}
			this.you = m.you;
			this.handlers.onWelcome(m);
			return;
		}
```

- [ ] **Step 4: Run the net suite and the typecheck.**

  Run: `npx vitest run src/net && npx tsc -p tsconfig.json --noEmit`
  Expected: PASS (measured at gate 2: 9 files, 123 tests; `tsc` clean). Other `CLIENT_VERSION` pins:
  `packages/minicraft-bot/test/parity.test.ts:70` (B4 updates it); `scripts/mp-e2e.ts` and the SDK's outdated test
  use the constant, not a literal.

- [ ] **Step 5: Commit.**

```bash
git add src/net/protocol.ts src/net/mp-client.ts src/net/protocol.test.ts src/net/mp-client.test.ts src/net/mp-api.test.ts
git commit -m "feat(net): client version 2; refuse a welcome for an unknown generator

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9"
```

---

### Task B3: PoseBuffer — a friend crossing the seam glides

**Depends on:** A1 (`wrapX`, `wrapDeltaX`).

**Files:**
- Modify: `src/game/pose-buffer.ts`
- Test: `src/game/pose-buffer.test.ts`

**Interfaces:**
- Consumes: `wrapX(x: number): number`, `wrapDeltaX(dx: number): number` from `src/engine/world/coords.ts`.
- Produces: `export type PoseBufferOptions = { wraps?: boolean }`; `new PoseBuffer(opts?: PoseBufferOptions)`.
  With `wraps: true`, interpolation uses the short x delta across the seam and the returned `x` is canonical
  (`[0, 512)`). Default (`{}` / no argument) is today's behaviour, byte for byte. **Consumer: section C's
  remote-players task passes `{ wraps: world.wraps }`.**

- [ ] **Step 1: Write the failing test.** Append to `src/game/pose-buffer.test.ts` (add `INTERP_DELAY_MS` to its
  import from `./pose-buffer` if it is not imported yet):

```ts
describe('PoseBuffer on a wrap world (planet spec §4)', () => {
	const p = (x: number) => ({ x, y: 140, z: 256, yaw: 0, pitch: 0 });

	it('glides east across the seam instead of holding then snapping', () => {
		const b = new PoseBuffer({ wraps: true });
		b.push(0, p(511.5));
		b.push(100, p(0.5));
		expect(b.sample(50 + INTERP_DELAY_MS)!.x).toBeCloseTo(0, 9); // halfway: 511.5 → 512 ≡ 0
		expect(b.sample(75 + INTERP_DELAY_MS)!.x).toBeCloseTo(0.25, 9);
		expect(b.sample(25 + INTERP_DELAY_MS)!.x).toBeCloseTo(511.75, 9);
	});

	it('glides west across the seam', () => {
		const b = new PoseBuffer({ wraps: true });
		b.push(0, p(0.5));
		b.push(100, p(511.5));
		expect(b.sample(75 + INTERP_DELAY_MS)!.x).toBeCloseTo(511.75, 9);
	});

	it('every sampled x is canonical', () => {
		const b = new PoseBuffer({ wraps: true });
		b.push(0, p(511.9));
		b.push(100, p(0.3));
		for (let t = 0; t <= 100; t += 5) {
			const x = b.sample(t + INTERP_DELAY_MS)!.x;
			expect(x).toBeGreaterThanOrEqual(0);
			expect(x).toBeLessThan(512);
		}
	});

	it('still snaps a real teleport (200 blocks the short way)', () => {
		const b = new PoseBuffer({ wraps: true });
		b.push(0, p(100));
		b.push(100, p(300));
		expect(b.sample(50 + INTERP_DELAY_MS)!.x).toBe(100);
	});

	it('a buffer without wraps keeps today’s behaviour at the seam (holds the old pose)', () => {
		const b = new PoseBuffer();
		b.push(0, p(511.5));
		b.push(100, p(0.5));
		expect(b.sample(50 + INTERP_DELAY_MS)!.x).toBe(511.5);
	});
});
```

- [ ] **Step 2: Run it and see it fail.**

  Run: `npx vitest run src/game/pose-buffer.test.ts`
  Expected FAIL (measured at gate 2 with A1 stubbed): 2 of 12 — "glides east…" and "glides west…" (today the
  511-block step exceeds `SNAP_DISTANCE`, so the old pose is held). vitest does not typecheck, so the extra
  constructor argument only shows in `npx tsc --noEmit` (`Expected 0 arguments`). "Every sampled x is canonical",
  "still snaps a real teleport" and "without wraps" pass today by design; their red builds are, respectively, the
  Step 3 code without the final `wrapX` (returns 512.1), `SNAP_DISTANCE` ignored on wrap worlds, and `wraps`
  defaulting to true.

- [ ] **Step 3: Implement** in `src/game/pose-buffer.ts`:

```ts
import { wrapDeltaX, wrapX } from '../engine/world/coords';
```

```ts
/** `wraps`: the world wraps east–west (planet spec §4): x = 511 is next to x = 0. */
export type PoseBufferOptions = { wraps?: boolean };

export class PoseBuffer {
	private samples: Sample[] = [];
	private readonly wraps: boolean;

	constructor(opts: PoseBufferOptions = {}) {
		this.wraps = opts.wraps ?? false;
	}
```

  In `sample()`, replace the `dx` line and the returned `x`:

```ts
		const dx = this.wraps ? wrapDeltaX(b.p.x - a.p.x) : b.p.x - a.p.x;
```

```ts
		const x = a.p.x + dx * f;
		return {
			x: this.wraps ? wrapX(x) : x,
			y: a.p.y + dy * f,
			z: a.p.z + dz * f,
			yaw: lerpAngle(a.p.yaw, b.p.yaw, f),
			pitch: a.p.pitch + (b.p.pitch - a.p.pitch) * f,
		};
```

  Update the file header comment's last sentence: "…the avatar holds the older pose and then jumps, instead of
  sliding across the map. On a wrap world the distance is measured the short way round the seam."

- [ ] **Step 4: Run.** `npx vitest run src/game/pose-buffer.test.ts src/engine/render/remote-players.test.ts && npx tsc --noEmit`
  Expected: PASS (measured: 2 files, 32 tests; `tsc` clean). remote-players still constructs `new PoseBuffer()`;
  C7b switches it to `{ wraps: world.wraps }`.

- [ ] **Step 5: Commit.**

```bash
git add src/game/pose-buffer.ts src/game/pose-buffer.test.ts
git commit -m "feat(mp): remote poses glide across the east-west seam

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9"
```

---

### Task B4: Bot SDK — canonical edits, steering the short way, wrap helpers exported

**Depends on:** A1 (`World.wraps`, `World.resolve`, `World.canonX`, `wrapX`, `wrapCx`, `wrapDeltaX`), G1
(`isKnownGen`, `worldWraps`), B2 (MpClient unknown-gen refusal; this task's test proves it reaches bots).
`NEWEST_GEN_VERSION` is still 3 here (G3 is phase 8); the SDK re-exports the constant, never a literal.

**Files:**
- Modify: `packages/minicraft-bot/src/index.ts` (exports)
- Modify: `packages/minicraft-bot/src/bot-world.ts` (`WorldCore`: `wraps`, `canonX`, `wrapPos`, `inBounds`,
  `localSet`, `isEdited`, `colorAt`, `editedCellsInChunk`, `findNearest`; `BotWorld.wraps`)
- Modify: `packages/minicraft-bot/src/bot-client.ts` (`move`, `walkTo`, `flyTo`, `place`, `break`, `breakMany`,
  `stepWalk`, `stepFly`, `face`, `insideKid`)
- Modify: `packages/minicraft-bot/test/parity.test.ts:70` (CLIENT_VERSION 2)
- Modify: `packages/minicraft-bot/README.md` (wrap section; "512 × 512" line ~165)
- Test: `packages/minicraft-bot/test/bot-client.test.ts` (new `describe('planet worlds (wrap)')`)

**Interfaces:**
- Consumes: as above. `World.canonX(x)` is float-safe (`wraps ? wrapX(x) : x`, no floor).
- Produces (SDK public API, used by B5): `export { wrapX, wrapDeltaX } from coords`, `export { worldWraps,
  isKnownGen, NEWEST_GEN_VERSION } from generation`; `BotWorld.wraps: boolean` (getter). On a wrap world:
  `BotWorld.inBounds(x, y, z)` is true for any x with y/z in range; `place`/`break`/`breakMany` accept any x and
  write the canonical cell; `walkTo`/`flyTo` go the short way round the seam; `pose().x` is always canonical;
  `findNearest` returns canonical x. On a non-wrap world everything is unchanged.

- [ ] **Step 1: Write the failing tests.** Append to `packages/minicraft-bot/test/bot-client.test.ts`. The shared
  `welcome()` fixture uses `gen: NEWEST_GEN_VERSION`, which is **3** in this phase; gen 3 already wraps
  (`worldWraps(3)` is true), so `connected()` gives a wrap world now and still does after G3 makes it 4. The
  `assertAir` guard checks the fixture seed's terrain at the seam (land there is possible on a v3 world: gate 1
  measured steps up to 43 blocks on some seeds) and fails the setup loudly rather than the assertion:

```ts
describe('planet worlds: the east–west seam (planet spec §4)', () => {
	const Y = 200, Z = 256;
	/** The flight path at the seam must be open air in the oracle (gen 3 now, gen 4 after G3; checked, not assumed). */
	function assertAir(x0: number, x1: number): void {
		for (let x = x0; x <= x1; x++) for (let y = Y; y <= Y + 2; y++) {
			const wx = ((x % 512) + 512) % 512;
			if (oracle.getBlock(wx, y, Z) !== AIR) throw new Error(`test setup: (${wx}, ${y}, ${Z}) is not air`);
		}
	}

	it('BotWorld.wraps is true on a wrap world (gen ≥ 3)', async () => {
		const { res } = await connected();
		expect(res.world.wraps).toBe(true);
	});

	it('flyTo across the seam goes the short way and every pose x is canonical', async () => {
		assertAir(505, 517);
		const { bot, ws } = await connected({ spawn: { x: 510.5, y: Y, z: Z + 0.5 } });
		const before = ws.of('pos').length;
		const done = bot.flyTo({ x: 1.5, y: Y, z: Z + 0.5 });
		await vi.advanceTimersByTimeAsync(POS_EVERY_MS * 30);
		await expect(done).resolves.toBe('arrived');
		const xs = ws.of('pos').slice(before).map((m) => m.x as number);
		expect(xs.length).toBeLessThan(15); // 3 blocks, not 509
		for (const x of xs) {
			expect(x).toBeGreaterThanOrEqual(0);
			expect(x).toBeLessThan(512);
		}
		expect(bot.pose().x).toBeCloseTo(1.5, 9);
	});

	it('walkTo across the seam takes the short way (the target given past the seam)', async () => {
		assertAir(505, 517);
		const { bot } = await connected({ spawn: { x: 510.5, y: Y, z: Z + 0.5 } });
		// A stone path at Y-1 across the seam, built with the bot's own world writes.
		for (let x = 505; x <= 517; x++) coreOf(bot.world).localSet(x, Y - 1, Z, STONE);
		const done = bot.walkTo({ x: 514.5, z: Z + 0.5 }); // = 2.5 on the far side
		await vi.advanceTimersByTimeAsync(POS_EVERY_MS * 30);
		await expect(done).resolves.toBe('arrived');
		expect(bot.pose().x).toBeCloseTo(2.5, 9);
	});

	it('place at x = 512 writes and sends cell 0', async () => {
		assertAir(511, 512);
		const { bot, ws } = await connected({ spawn: { x: 509.5, y: Y, z: Z + 0.5 } });
		await expect(bot.place(512, Y, Z, 'stone')).resolves.toBe(true);
		const ops = ws.of('edit').at(-1)!.ops as number[][];
		expect(ops.map((o) => o.slice(0, 4))).toEqual([[0, Y, Z, STONE]]);
		expect(bot.world.getBlock(0, Y, Z)).toBe(STONE);
		expect(bot.world.isEdited(512, Y, Z)).toBe(true);
	});

	it('break at x = -1 removes cell 511', async () => {
		assertAir(511, 511);
		const { bot, ws } = await connected({ spawn: { x: 2.5, y: Y, z: Z + 0.5 } });
		coreOf(bot.world).localSet(511, Y, Z, STONE);
		await expect(bot.break(-1, Y, Z)).resolves.toBe(true);
		const ops = ws.of('edit').at(-1)!.ops as number[][];
		expect(ops.map((o) => o.slice(0, 4))).toEqual([[511, Y, Z, AIR]]);
	});

	it('a gen-2 world does not wrap: x = 512 is outside the world', async () => {
		const bot = client();
		const p = bot.connect({ world: 'world-1', name: 'Robo', skin: 'enderman' });
		const ws = FakeWS.last;
		ws.open();
		ws.recv(welcome({ world: { uuid: 'world-1', name: 'Old', seed: SEED, gen: 2, height: 256, mustMine: false } }));
		ws.recvBin(snapshot([]));
		const res = await p;
		expect(res.world.wraps).toBe(false);
		expect(res.world.inBounds(512, Y, Z)).toBe(false);
		await expect(bot.place(512, Y, Z, 'stone')).resolves.toBe(false);
	});

	it('a welcome for an unknown generator rejects connect() with ServerRefusedError 4005', async () => {
		const bot = client();
		const p = bot.connect({ world: 'world-1', name: 'Robo', skin: 'enderman' });
		const ws = FakeWS.last;
		ws.open();
		ws.recv(welcome({ world: { uuid: 'world-1', name: 'Future', seed: SEED, gen: 99, height: 256, mustMine: false } }));
		ws.recvBin(snapshot([]));
		await expect(p).rejects.toMatchObject({ name: 'ServerRefusedError', code: 4005, message: 'gen_unsupported' });
	});
});
```

  `packages/minicraft-bot/test/parity.test.ts:70`: `toEqual([2, 100, 5, 1.6])`.

- [ ] **Step 2: Run them and see them fail.**

  Run: `npm run build:bot && npx vitest run -c packages/minicraft-bot/vitest.config.ts packages/minicraft-bot/test/bot-client.test.ts -t 'planet worlds'`
  Expected FAIL: `res.world.wraps` is undefined; flyTo to 1.5 heads west (hundreds of poses, test times out the
  30-tick budget → still in flight, not 'arrived'); `place(512…)` resolves false (today's `inBounds`); `break(-1…)`
  resolves false. The unknown-gen test fails only if B2 has not landed (it is the cross-check that B2's MpClient
  guard reaches bots).

- [ ] **Step 3: Implement.**

  `packages/minicraft-bot/src/index.ts`, after the `CLIENT_VERSION` export:

```ts
/** Planet worlds (gen ≥ 3) wrap east–west: x = 511 is next to x = 0. Canonical x is 0 … 511. */
export { wrapX, wrapDeltaX } from '../../../src/engine/world/coords';
export { worldWraps, isKnownGen, NEWEST_GEN_VERSION } from '../../../src/engine/world/generation';
```

  `packages/minicraft-bot/src/bot-world.ts` — import `wrapCx` from coords, then in `WorldCore`:

```ts
	/** True on a wrap world (genVersion ≥ 3, planet spec §3): x = 511 is next to x = 0. */
	get wraps(): boolean {
		return this.world.wraps;
	}

	/** A cell's x as stored and sent: floored, and wrapped into 0 … 511 on a wrap world. */
	canonX(x: number): number {
		return this.world.canonX(Math.floor(x));
	}

	/** A position's x (not floored): wrapped into [0, 512) on a wrap world. */
	wrapPos(x: number): number {
		return this.world.canonX(x);
	}

	/** True when the (floored) cell is inside the world; on a wrap world any x is. */
	inBounds(x: number, y: number, z: number): boolean {
		return this.world.resolve(Math.floor(x), Math.floor(y), Math.floor(z)) !== null;
	}
```

  (replacing the old `inBounds`). In `localSet`, `isEdited`, `colorAt`: compute `fx` as `this.canonX(x)` instead of
  `Math.floor(x)` (the rest of each body is unchanged; keys and ops are then canonical). In `editedCellsInChunk`,
  first line: `if (this.wraps) cx = wrapCx(cx);`. In `findNearest`, `best = { x: this.canonX(x), y, z };`.

  `BotWorld` (the public view), after `get height()`:

```ts
	/** True on a wrap world (genVersion ≥ 3): x = 511 is next to x = 0, and every x is canonical 0 … 511. */
	get wraps(): boolean {
		return core(this).wraps;
	}
```

  `packages/minicraft-bot/src/bot-client.ts` — import `wrapDeltaX` from `'../../../src/engine/world/coords'`. Add the
  helper next to `face()`:

```ts
	/** x − fromX, the short way round the seam on a wrap world (planet spec §4). */
	private dX(x: number, fromX: number): number {
		const d = x - fromX;
		return this.core!.wraps ? wrapDeltaX(d) : d;
	}
```

  Then, exactly:
  - `move()`: `this.cur = { x: this.core!.wrapPos(pose.x), y: pose.y, … }`.
  - `walkTo()`: `this.motion = { kind: 'walk', tx: this.core!.wrapPos(target.x), tz: target.z, … }`.
  - `flyTo()`: `const tx = w.wrapPos(target.x);` right after `const w = this.core!;`, use `tx` in the `inBounds`
    check, in `d0` (`Math.hypot(this.dX(tx, c.x), …)`) and in `tx: tx` of the motion.
  - `stepWalk()`: `const dx = this.dX(w.tx, cur.x), dz = w.tz - cur.z;` · `cur.x = world.wrapPos(nx);` · the final
    arrive check `Math.hypot(this.dX(w.tx, cur.x), w.tz - nz) <= ARRIVE`.
  - `stepFly()`: `const dx = this.dX(f.tx, cur.x), …`; every `Object.assign(cur, { x: nx, … })` /
    `{ x: hx, … }` writes `x: this.core!.wrapPos(nx)` / `wrapPos(hx)` (the target assignment `x: f.tx` is already
    canonical).
  - `face()`: `const dx = this.dX(x, this.cur.x), …`.
  - `place()`: `const fx = this.core!.canonX(x), fy = Math.floor(y), fz = Math.floor(z);` (after
    `assertConnected`). `break()`: the same. `breakMany()`: `const x = w.canonX(c.x), …`.
  - `insideKid(x, y, z)` (x is canonical):

```ts
	private insideKid(x: number, y: number, z: number): boolean {
		const wraps = this.core?.wraps ?? false;
		for (const p of this.others.values()) {
			if (p.bot || !p.hasPos) continue;
			const x0 = Math.floor(p.x - 0.3), x1 = Math.floor(p.x + 0.3);
			const inX = (cx: number) => cx >= x0 && cx <= x1;
			if (!(inX(x) || (wraps && (inX(x + 512) || inX(x - 512))))) continue;
			if (z < Math.floor(p.z - 0.3) || z > Math.floor(p.z + 0.3)) continue;
			if (y < Math.floor(p.y) || y > Math.floor(p.y + 1.8)) continue;
			return true;
		}
		return false;
	}
```

  `packages/minicraft-bot/README.md`: replace the "512 × 512" sentence (~line 165) with: "The world is 512 × 512
  blocks. Worlds with `gen` ≥ 3 wrap east–west (`world.wraps`): x = 511 is next to x = 0, every x the SDK returns
  or sends is canonical (0 … 511), `place`/`break` accept any x, and `walkTo`/`flyTo` go the short way round. Use
  `wrapDeltaX(a − b)` for distances along x (exported). Older worlds keep their edges." Also list `wrapX`,
  `wrapDeltaX`, `worldWraps`, `isKnownGen`, `NEWEST_GEN_VERSION` in the exports section.

- [ ] **Step 4: Run the SDK suite, the consumer typecheck and the root typecheck.**

  Run: `npm run test:bot && npm run typecheck`
  Expected: PASS (the whole SDK suite, including `parity.test.ts` with CLIENT_VERSION 2, and every pre-existing
  test: the old ones run at x ≈ 100, far from the seam).

- [ ] **Step 5: Commit.**

```bash
git add packages/minicraft-bot/src/index.ts packages/minicraft-bot/src/bot-world.ts packages/minicraft-bot/src/bot-client.ts packages/minicraft-bot/test/bot-client.test.ts packages/minicraft-bot/test/parity.test.ts packages/minicraft-bot/README.md
git commit -m "feat(bot-sdk): wrap worlds — canonical edits, short-way steering, wrap helpers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9"
```

  (`packages/minicraft-bot/dist/` is build output; do not commit it unless `git status` shows it tracked — check
  `git ls-files packages/minicraft-bot/dist | head -1` first; if it is tracked, add it explicitly.)

---

### Task B5: Bots — follow across the seam, natural-terrain lookup wraps

**Depends on:** B4 (SDK exports `wrapX`, `wrapDeltaX`, `worldWraps`; `BotWorld.wraps`).

**Files:**
- Modify: `bots/src/port.ts` (`WorldView.wraps`, `generatedLookup`, `realPort` view)
- Modify: `bots/src/body/act.ts` (`hdist`, `dist3`, `followTarget`, `wetWalk`, `hopCell`, `followTick`)
- Modify: `bots/src/body/perceive.ts` (`hdist`, `velocityOver` exported, `updateKid`, `byDistance`, `selectTarget`)
- Modify: `bots/test/fake-port.ts` (`FakeWorld.wraps = false`)
- Create: `bots/test/planet-seam.test.ts`

**Interfaces:**
- Consumes: `wrapX`, `wrapDeltaX`, `worldWraps` from `'minicraft-bot'`; `BotWorld.wraps`.
- Produces: `WorldView.wraps: boolean` (readonly). `followTarget(kid, bot, followDist, wraps = false)` returns a
  canonical x on a wrap world. `export function velocityOver(samples, now, windowMs, wraps = false)`.
  Explore, landscaper, town-bot site search and brain2 expression gestures keep plain distances (documented in
  `docs/bots.md`, Task B7).

- [ ] **Step 1: One-time setup and the failing test.**

  Run once: `npm run bots:install` (builds the SDK and installs `bots/node_modules`).

  Create `bots/test/planet-seam.test.ts`:

```ts
// Planet spec §4: a bot follows a kid across the east–west seam the short way, and natural terrain is looked up
// the way the game generates it (x = -1 is column 511).
import { describe, expect, it } from 'vitest';
import { followTarget } from '../src/body/act.js';
import { velocityOver } from '../src/body/perceive.js';
import { generatedLookup } from '../src/port.js';
import type { KidInfo } from '../src/types.js';

const kid = (x: number, vx = 0) => ({ name: 'Noah', pose: { x, y: 140, z: 256, yaw: 0, pitch: 0 }, velocity: { x: vx, y: 0, z: 0 } }) as unknown as KidInfo;

describe('follow across the seam', () => {
	it('targets the near side of the kid, the short way, as a canonical x', () => {
		const t = followTarget(kid(1), { x: 509, y: 140, z: 256 }, 3, true);
		expect(t.x).toBeCloseTo(510, 9);
		expect(t.z).toBeCloseTo(256, 9);
	});

	it('a non-wrap world keeps the old target (the long way)', () => {
		expect(followTarget(kid(1), { x: 509, y: 140, z: 256 }, 3, false).x).toBeCloseTo(4, 9);
	});

	it("a kid's velocity across the seam is his real speed, not 511 b/s", () => {
		const v = velocityOver([{ t: 0, x: 511.5, y: 140, z: 256 }, { t: 1000, x: 0.5, y: 140, z: 256 }], 1000, 1000, true);
		expect(v.x).toBeCloseTo(1, 9);
	});
});

describe('generatedLookup on a wrap world', () => {
	it('x = -1 reads column 511 and x = 512 reads column 0', () => {
		const look = generatedLookup(12345, 4);
		for (let y = 0; y < 256; y++) {
			expect(look(-1, y, 300)).toBe(look(511, y, 300));
			expect(look(512, y, 300)).toBe(look(0, y, 300));
		}
	});
});
```

- [ ] **Step 2: Run it and see it fail.**

  Run: `npm --prefix bots test -- planet-seam`
  Expected FAIL: `followTarget` ignores the 4th argument → x ≈ 4; `velocityOver` is not exported (import error);
  the lookup reads generated chunk −1/32 (a different column; if by chance a column matches on every y the
  assertion would pass — confirm it fails on this build before implementing; if it passes, change z to 200).

- [ ] **Step 3: Implement.**

  `bots/src/port.ts`:

```ts
import { generateChunkBlocks, raycastVoxel, worldWraps, wrapX } from 'minicraft-bot';
```

  In `interface WorldView`, after `mustMine`:

```ts
	/** The world wraps east–west (gen ≥ 3, planet spec §4): x = 511 is next to x = 0. */
	readonly wraps: boolean;
```

  `generatedLookup`:

```ts
export function generatedLookup(seed: number, gen: number): (x: number, y: number, z: number) => number {
	const cache = new Map<string, Uint16Array>();
	const wraps = worldWraps(gen);
	return (x, y, z) => {
		const fx = wraps ? wrapX(Math.floor(x)) : Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
```

  (rest unchanged). In `realPort`'s `view`: `wraps: world.wraps,`. Update the doc comment of `generatedLookup`:
  "…Outside the world (or the chunk's height) it is air (0); on a wrap world x wraps first."

  `bots/test/fake-port.ts`, in `FakeWorld`: `wraps = false;` next to `mustMine = false;`.

  `bots/src/body/act.ts`:

```ts
import { wrapDeltaX, wrapX } from 'minicraft-bot';
```

```ts
/** a.x − b.x, the short way round the seam on a wrap world (planet spec §4). */
function dxOf(ax: number, bx: number, wraps: boolean): number {
	return wraps ? wrapDeltaX(ax - bx) : ax - bx;
}

function hdist(a: { x: number; z: number }, b: { x: number; z: number }, wraps = false): number {
	return Math.hypot(dxOf(a.x, b.x, wraps), a.z - b.z);
}

function dist3(a: Vec3, b: Vec3, wraps = false): number {
	return Math.hypot(dxOf(a.x, b.x, wraps), a.y - b.y, a.z - b.z);
}
```

  `followTarget(kid, bot, followDist, wraps = false)`: `const dx = dxOf(kid.pose.x, bot.x, wraps), dz = …`; at the
  end `return { x: wraps ? wrapX(tx) : tx, z: tz };` (the `MIN_TARGET_GAP` block keeps using unwrapped `tx` relative
  to `kid.pose.x`, so its arithmetic is unchanged). Update its doc comment: "On a wrap world the direction is the
  short way round the seam and x is canonical."

  `wetWalk(world, bot, t)`: `const d = Math.min(hdist(bot, t, world.wraps), WET_CHECK_MAX); const len = hdist(bot, t,
  world.wraps);` and the step `const x = bot.x + dxOf(t.x, bot.x, world.wraps) * f, z = …` (the SDK's `groundY`
  wraps x itself).

  `hopCell(world, bot, kid, kids)`: every `hdist(…)` / `dist3(…)` call gets `world.wraps` as the last argument.

  `followTick`: every `hdist(…)` / `dist3(…)` call gets `world.wraps`; `followTarget(kid, bot, followDist,
  world.wraps)`.

  `bots/src/body/perceive.ts`: import `wrapDeltaX` from `'minicraft-bot'`;

```ts
/** Horizontal distance (the short way round the seam on a wrap world). */
function hdist(a: { x: number; z: number }, b: { x: number; z: number }, wraps = false): number {
	return Math.hypot(wraps ? wrapDeltaX(a.x - b.x) : a.x - b.x, a.z - b.z);
}
```

```ts
export function velocityOver(samples: readonly Sample[], now: number, windowMs: number, wraps = false): Vec3 {
	const ref = reference(samples, now, windowMs);
	const last = samples[samples.length - 1];
	if (!ref || !last || last.t - ref.t <= 0) return { x: 0, y: 0, z: 0 };
	const dt = (last.t - ref.t) / 1000;
	const dx = wraps ? wrapDeltaX(last.x - ref.x) : last.x - ref.x;
	return { x: dx / dt, y: (last.y - ref.y) / dt, z: (last.z - ref.z) / dt };
}
```

  (`Sample` must be exported too if the test file needs the type; the test passes object literals, so only the
  function is exported.) In `updateKid`: `velocityOver(tr.samples, now, 1000, world.wraps)` and
  `velocityOver(tr.samples, now, 300, world.wraps)`. `byDistance(bot, wraps)` uses `hdist(…, wraps)`;
  `selectTarget` gets a `wraps: boolean` parameter passed from `perceive(state, body, world, nowMs)` as
  `world.wraps`, and forwards it to `byDistance` and to any `hdist` it calls.

- [ ] **Step 4: Run the bots suite and its typecheck.**

  Run: `npm run bots:test && npm --prefix bots run typecheck`
  Expected: PASS (every existing bots test; FakeWorld does not wrap, so their numbers are unchanged).

- [ ] **Step 5: Commit.**

```bash
git add bots/src/port.ts bots/src/body/act.ts bots/src/body/perceive.ts bots/test/fake-port.ts bots/test/planet-seam.test.ts
git commit -m "feat(bots): follow a kid across the east-west seam; natural lookup wraps

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9"
```

  ⚠ Rollout: this branch must not be merged into `bot-brain` before the server (B1) is live — the live bot
  units run from that worktree's source (Task B7 runbook).

---

### Task B6: Scripts — gen 4 in the smokes, and the two-client seam e2e (E14)

**Depends on:** B1, B2, B3, A1–A6 (canonical edits through raycast/removal/`mp-sync`; A6: `Player.update` wraps
x), and **C7b** (remote avatars at the nearest image of the camera, `new PoseBuffer({ wraps: world.wraps })`). Run
this task after all of them; it is a verification task (phase 7). `NEWEST_GEN_VERSION` is still **3** here: E14 runs
on a gen-3 world (which wraps). It is **re-run on a gen-4 world in phase 9**, after G3, as part of the final
verification.

**Files:**
- Modify: `scripts/menu-smoke.ts:106` (POST check)
- Modify: `scripts/mp-e2e.ts` (header comment, world creation ~line 567, `needMp` list ~line 580, new E14
  scenario before the cleanup)

**Interfaces:**
- Consumes: `NEWEST_GEN_VERSION` (G1); dev oracles `window.__mc.{player, cam, world, loop, mp.remote.avatars,
  mp.log}` (existing); `place()`, `pos()`, `loadBlocks()`, `check()`, `scenario()` helpers in `mp-e2e.ts`.

- [ ] **Step 1: menu-smoke follows the newest generator.** In `scripts/menu-smoke.ts` import
  `NEWEST_GEN_VERSION` from `'../src/engine/world/generation'` and change the POST check (staging line 106, today
  `if (b.gen !== 3 || …`) to:

```ts
		if (b.gen !== NEWEST_GEN_VERSION || typeof b.seed !== 'number') return route.fulfill({ status: 400, headers: CORS });
```

  Run: `npm run smoke:menu`. Expected: PASS. This passes before the edit too while `NEWEST_GEN_VERSION` is 3; the
  edit is what keeps it passing after G3 (with the literal 3 left in, the smoke goes red the moment G3 lands — that
  is its red build, and G3's Step "run the smokes" exercises it).

- [ ] **Step 2: mp-e2e creates a world with the newest generator.** In `scripts/mp-e2e.ts`: add
  `import { NEWEST_GEN_VERSION } from '../src/engine/world/generation';` and change the world creation body (staging
  ~line 569, today `gen: 3`) to `JSON.stringify({ name: 'E2E', seed: SEED, mustMine: false, gen: NEWEST_GEN_VERSION })`
  — gen 3 in phase 7, gen 4 for the phase-9 re-run. Add to the header comment
  after the E13 sentence: "E14 (planet worlds: a friend crossing the east–west seam glides on the other screen,
  and a block placed and mined across the seam is canonical and accepted, with no resync)." Add `'E14'` to the
  `needMp` array (~line 580) and to the `['E3', 'E5', 'E6', 'E13', '4009']` list at ~line 1094 if E14 needs A and B
  both joined there (it does).

- [ ] **Step 3: Write E14** (insert before the run's cleanup/`finally`, after the E13 block):

```ts
		// ------------------------------------------------------------------ E14 (planet seam)
		if (want('E14') && A && B) {
			const a = A, b = B;
			await scenario('E14', 'planet seam: a friend glides across x = 511 → 0; place and mine across the seam are canonical and accepted', async () => {
				await loadBlocks(a);
				// SEED 7 (mp-e2e's seed), measured at gate 2 on the v3 generator: every column x 500…511, 0…6 at z 256
				// and z 262 tops out at y 120 with water (the seam is open sea there), so y 150–153 is clear air for
				// both watchers and the crossing. v4 (the phase-9 re-run) forces the strait, so it stays clear.
				const Z = 256, Y = 150; // above sea level (120), below the old ceiling
				const wrapD = (d: number) => ((((d + 256) % 512) + 512) % 512) - 256;
				await a.evaluate(() => { (window as any).__marker = 14; });
				// B watches from 6 blocks west of the seam, so A's nearest image never flips during the crossing.
				await place(b, [505.5, Y, Z + 6.5], -Math.PI / 2);
				await place(a, [506.5, Y, Z + 0.5], -Math.PI / 2);
				await sleep(800);

				// 1. A flies east 12 blocks across the seam (10 b/s); B samples A's avatar every frame.
				const sampling = b.evaluate(async ([name, ms]) => {
					const mc = (window as any).__mc;
					const out: Array<{ pose: number; render: number }> = [];
					const t = performance.now();
					while (performance.now() - t < ms) {
						let av: any = null;
						for (const v of mc.mp.remote.avatars.values()) if (v.name === name) av = v;
						if (av?.pose) out.push({ pose: av.pose.x, render: av.group.position.x });
						await new Promise((r) => requestAnimationFrame(() => r(null)));
					}
					return out;
				}, [A_WHO.name, 3_000] as const);
				await a.evaluate(async () => {
					const mc = (window as any).__mc;
					for (let i = 0; i < 48; i++) {
						const p = mc.player.position;
						mc.player.position = [p[0] + 0.25, p[1], p[2]];
						await new Promise((r) => setTimeout(r, 25));
					}
				});
				const s = await sampling;
				const ax = (await pos(a))[0];
				check(ax > 1 && ax < 4, `A's own x is canonical after the crossing (${ax.toFixed(2)}, expected ≈ 2.5)`);
				check(s.length > 60, `B sampled A's avatar (${s.length} frames)`);
				const poseJump = Math.max(0, ...s.slice(1).map((q, i) => Math.abs(wrapD(q.pose - s[i].pose))));
				check(poseJump < 2, `B's interpolated pose of A never jumps (max ${poseJump.toFixed(2)} per frame)`);
				let held = 0, maxHeld = 0;
				for (let i = 1; i < s.length; i++) {
					const nearSeam = Math.abs(wrapD(s[i].pose)) < 5;
					held = nearSeam && s[i].pose === s[i - 1].pose ? held + 1 : 0;
					maxHeld = Math.max(maxHeld, held);
				}
				check(maxHeld < 4, `no hold-then-snap near the seam (longest still run ${maxHeld} frames)`);
				const renderJump = Math.max(0, ...s.slice(1).map((q, i) => Math.abs(q.render - s[i].render)));
				check(renderJump < 2, `A's avatar never jumps on B's screen (max ${renderJump.toFixed(2)} render units per frame)`);

				// 2. Place across the seam: A at x 511.5 facing +x writes x = 512 (cell 0) at eye height.
				const DIRT = await a.evaluate(() => (window as any).__blocks.BLOCK_BY_NAME.dirt.id as number);
				await place(a, [511.5, Y, Z + 0.5], -Math.PI / 2);
				await sleep(300);
				const logStart = await a.evaluate(() => (window as any).__mc.mp.log.length as number);
				await a.evaluate(([y, z, id]) => (window as any).__mc.world.setBlock(512, y, z, id), [Y + 1, Z, DIRT] as const);
				check(await a.evaluate(([y, z]) => (window as any).__mc.world.getBlock(0, y, z), [Y + 1, Z] as const) === DIRT, 'A: setBlock(512) landed in cell 0');
				const placed = await b.waitForFunction(([y, z, id]) => (window as any).__mc.world.getBlock(0, y, z) === id, [Y + 1, Z, DIRT] as const, { timeout: 5_000 }).then(() => true, () => false);
				check(placed, 'B sees the block at cell 0');

				// 3. A mines it through the seam (the raycast hits x = 512; the removal must send cell 0).
				await a.evaluate(() => (window as any).__mc.loop.setLeftMouseDown(true));
				const minedA = await a.waitForFunction(([y, z]) => (window as any).__mc.world.getBlock(0, y, z) === 0, [Y + 1, Z] as const, { timeout: 8_000 }).then(() => true, () => false);
				await a.evaluate(() => (window as any).__mc.loop.setLeftMouseDown(false));
				check(minedA, 'A mined the block across the seam');
				const minedB = await b.waitForFunction(([y, z]) => (window as any).__mc.world.getBlock(0, y, z) === 0, [Y + 1, Z] as const, { timeout: 5_000 }).then(() => true, () => false);
				check(minedB, 'B sees cell 0 mined');

				// 4. No refusal: no error message, no reconnect, no reload (a non-canonical op is a 4003 resync).
				const errs = await a.evaluate((from) => (window as any).__mc.mp.log.slice(from).filter((m: any) => m.t === 'error').length as number, logStart);
				check(errs === 0, `A received no error message (${errs})`);
				check(await a.evaluate(() => (window as any).__marker === 14 && (window as any).__mc.mp != null && !document.querySelector('#mp-reconnecting')), 'A was never dropped (no resync, no reload, no Reconnecting)');
			});
		}
```

- [ ] **Step 4: Run it on the full build, and show it red on a broken one.**

  Run: `MP_E2E_SCRATCH=/tmp/claude-1000/-home-julien-Projects-Minicraft/c0c05026-3142-4679-8301-faf01906ca5d/scratchpad/mp-e2e npx tsx scripts/mp-e2e.ts --only E14`
  Expected: `PASS E14`.

  Red check (do it, then revert): change `PoseBuffer`'s construction in `remote-players.ts` back to
  `new PoseBuffer()` → E14 FAILs "no hold-then-snap…" and/or "A's avatar never jumps" (avatar held then 511-block
  jump). Second red check: make `mp-sync`'s `record` use the raw x (revert A2's canonicalisation there) → E14 FAILs
  "A was never dropped" (the server's `ValidateOps` refuses x = 512 with 4003). Record both in the commit message.

  Then run the whole suite once: `MP_E2E_SCRATCH=… npx tsx scripts/mp-e2e.ts` — every scenario PASS (E1–E13 run on
  the gen-3 wrap world now; their spots are near spawn, ≥ 170 blocks from the seam).

  **Phase 9 (after G3):** run `MP_E2E_SCRATCH=… npx tsx scripts/mp-e2e.ts` again — the world is now gen 4; every
  scenario including E14 must PASS (E1–E13's spots are ≥ 170 blocks from the seam, where v4 equals v3).

- [ ] **Step 5: Commit.**

```bash
git add scripts/menu-smoke.ts scripts/mp-e2e.ts
git commit -m "test(mp): gen-4 worlds in the smokes; E14 seam crossing and seam edits

Red checks: PoseBuffer without wraps → E14 'avatar never jumps' fails;
raw x in mp-sync → E14 'never dropped' fails (4003).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9"
```

---

### Task B7: Docs and the rollout runbook

**Depends on:** every other task (phase 9, after G3): it documents what A, G, B and C built, with their final
numbers. No code. Before writing, re-read the numbers it quotes against the merged branch (constants in
`src/engine/world/planet-view.ts`, `NEWER_GAME_MESSAGE` in `src/persistence/gen-guard.ts`) and fix the doc text, not
the code, if a later fix moved one.

**Files:**
- Modify: `server/README.md` (new section "Planet worlds rollout (gen 4, client 2)" after "Forcing a client update")
- Create: `docs/planet.md`
- Modify: `docs/protocol.md` (op bounds, 4005 row, `supportedGen`, world bounds, POST /worlds, Versioning)
- Modify: `docs/multiplayer.md` (a "Planet worlds" subsection under "Consistency model")
- Modify: `docs/bots.md` (a "Wrap worlds" subsection under "Architecture"; a "Planet rollout" note under "Operations")
- Modify: `docs/persistence.md` (a "Generator 4 and the save guards" subsection under "Storage formats")
- Modify: `docs/movement.md` (a "Planet worlds: the seam and the sky" section before "Code map")
- Modify: `docs/performance.md` (a "Planet worlds" section before "Out of scope")

- [ ] **Step 1: `server/README.md`** — insert after the "Forcing a client update" section:

````markdown
### Planet worlds rollout (gen 4, client 2)

Planet worlds (`docs/planet.md`) add generator 4 and make every world with gen ≥ 3 wrap east–west. Old and new
clients must **never share a wrap world**: an old client treats the seam as a wall and drains the water a new
client spreads across it, about twice a second, and the server stores every round (planet gate 1, measured). Do
the three steps in order, in one sitting. Everything below is run by Julien by hand.

**Which commit.** Build everything from the exact planet merge commit, never from whatever the shared checkout
`~/Projects/Minicraft` happens to have checked out (other sessions switch its branch). Note the commit first:

```bash
git -C ~/Projects/Minicraft rev-parse <planet-merge-ref>      # the commit you are shipping, e.g. staging after the merge
git -C ~/Projects/Minicraft worktree add /tmp/mc-ship <that-commit>
```

The planet branch sits on staging c4ed8d3, so it **includes** the 2026-09-30 "no delete anywhere" change: the
server has no `DELETE /worlds/{uuid}` route. `TestG13Worlds` asserts that (`DELETE` → 405, world still listed); it
runs as part of `go test` below, so a build that brought deletion back fails before it is installed.

1. **Server first.**

   ```bash
   cp ~/minicraft-mp/mcserver ~/minicraft-mp/mcserver.bak-preplanet   # FIRST: the live binary, for the rollback
   cd /tmp/mc-ship/server
   ~/.local/go/bin/go test -race ./...
   ~/.local/go/bin/go build -o ~/minicraft-mp/mcserver.new ./cmd/mcserver
   mv -f ~/minicraft-mp/mcserver.new ~/minicraft-mp/mcserver   # rename into place: cp onto a running binary fails ("Text file busy")
   systemctl --user restart minicraft-server
   journalctl --user -u minicraft-server -n 20
   ```

   The backup line comes first on purpose: taken after the build, `.bak-preplanet` would hold the planet binary and
   a rollback would restore the same bug. It now hosts gen {3, 4}, refuses only a client older than the world
   (4005, checked before any takeover), and never refuses a newer client. Old clients keep playing gen-3 worlds;
   nothing else changes yet.

2. **Bots second** — only after step 1 is running. The live `mcbot-*` units are transient units started by the bot
   panel (`systemd-run`, `Restart=on-failure`, `RestartSec=60`, at most 5 starts an hour); they run `npm --prefix
   bots run bot` from the `bot-brain` worktree's source, so **merging into `bot-brain` is a live deploy** at the
   next restart, and a restart between the merge and the rebuild crash-loops on the new SDK imports.
   1. In the panel (http://127.0.0.1:7777) press **Stop** on each running bot. Note which ones ran. (The panel
      stops each unit by its exact name and clears its failed state. Never use a `minicraft-*` or `mcbot-*` glob
      by hand: `minicraft-*` matches the live server and tunnel.)
   2. In the `bot-brain` worktree, note `git rev-parse HEAD` (the rollback resets to it), then merge the planet
      branch. Expect conflicts in `docs/bots.md` and
      `bots/src/brain2/runner.ts`: `bot-brain` has 15 town-bot commits that are not on `main`. Keep both sides.
   3. `npm run bots:install` (rebuilds the SDK into `packages/minicraft-bot/dist` and installs `bots/`).
   4. `npm run bots:test` — must pass before anything starts.
   5. In the panel press **Start** on the bots you noted. (A stopped transient unit is unloaded, so
      `systemctl --user start mcbot-<name>` cannot bring it back; the panel's Start recreates it with the same
      arguments.)

   New-SDK bots send `hello.gen 4` and `ver 2`; the step-1 server admits them everywhere. Old-bundle kids and
   new bots can share a world: the SDK runs no liquid simulation, so there is no ping-pong.

3. **Site and `MC_MIN_CLIENT=2` together.** Build the site in `/tmp/mc-ship`. A fresh worktree has no
   `node_modules` and no `.env.local`, and the cloud-save address lives only in the main checkout's `.env.local` —
   built without it the site would ship **local-only** (no cloud saves, cloud-only worlds missing on other devices,
   no play log). Pass it on the command line with the multiplayer variables; **never copy `.env.local` into a
   worktree** (that points its dev server at the production save API):

   ```bash
   cd /tmp/mc-ship
   npm ci
   API_URL=$(grep '^VITE_MINICRAFT_API_URL=' ~/Projects/Minicraft/.env.local | cut -d= -f2-)
   test -n "$API_URL" || { echo "no VITE_MINICRAFT_API_URL in ~/Projects/Minicraft/.env.local"; exit 1; }
   VITE_MINICRAFT_API_URL=$API_URL \
   VITE_MINICRAFT_MP_URL=https://minicraft-server.leap-forward.ca \
   VITE_MINICRAFT_MP_TOKEN=$(cat ~/minicraft-mp/token) npm run build
   grep -l minicraft-server.leap-forward.ca dist/assets/index-*.js                      # must print the bundle
   grep -l "$(echo "$API_URL" | sed -E 's#^https?://([^/]+).*#\1#')" dist/assets/index-*.js   # must print the bundle too
   ```

   Then upload as in "Building and deploying the site for it" (assets first, `index.html` last), check that the
   bare `/minicraft/` URL serves the new bundle hash ("Forcing a client update", step 3; purge `/minicraft/` in
   Cloudflare if not), then add `MC_MIN_CLIENT=2` to `~/minicraft-mp/env` and
   `systemctl --user restart minicraft-server`. Open tabs on the old bundle get 4004 and reload once into the new
   one. From here on, new worlds are gen 4, and every gen-3 and gen-4 world wraps.

Then `git -C ~/Projects/Minicraft worktree remove /tmp/mc-ship`.

**Rollback — site and server together, and `MC_MIN_CLIENT` with them.** An old server admits an old client into a
gen-4 world (which then crashes on its generator), and a new site on an old server is refused on every world. So:

1. In the panel, **Stop** every bot by its exact unit (new-SDK bots would be refused 4005 by the old server on every
   world, hit the 5-starts-an-hour limit and stay failed).
2. Remove the `MC_MIN_CLIENT=2` line from `~/minicraft-mp/env` (or set `MC_MIN_CLIENT=1`). The old binary honours
   it too: left at 2, every old-bundle tab is refused 4004, reloads into the same old bundle and lands on the
   click-to-reload screen — multiplayer would be dead for the kids.
3. Restore the old binary by renaming a copy into place (a plain `cp` onto the running binary fails with "Text file
   busy", and with `&&` the restart would then be skipped, leaving the planet server running):

   ```bash
   cp ~/minicraft-mp/mcserver.bak-preplanet ~/minicraft-mp/mcserver.new \
     && mv -f ~/minicraft-mp/mcserver.new ~/minicraft-mp/mcserver \
     && systemctl --user restart minicraft-server
   journalctl --user -u minicraft-server -n 20
   ```
4. Redeploy the previous site bundle (its `index.html`, assets first, as for any release).
5. Undo the planet merge in `bot-brain`, `npm run bots:install`, `npm run bots:test`, then **Start** the bots in the
   panel. `bot-brain` is local-only (never pushed), so prefer `git reset --hard <the commit before the merge>` (note
   it before merging). If you use `git revert -m 1 <merge>` instead, remember that re-merging planet later brings
   **nothing** back until that revert is itself reverted.

What the rolled-back stack does with gen-4 worlds (they are **not damaged**: planet test 9 shows the old bundle
writes nothing to them; re-deploying planet opens them again):
- multiplayer: the old server admits an old client into a gen-4 world, and the client then crashes on its generator
  ("Unknown generator version 4") — tell the kids not to open gen-4 multiplayer worlds until planet is back;
- solo: the old bundle shows "Couldn't open <world> (RangeError). Nothing was changed.", and a gen-4 world with no
  saved chunks opens to a blank screen (nothing written). Rolling back the site alone (server untouched) is safe for solo
saves, but in multiplayer the old bundle meets `MC_MIN_CLIENT=2` and is refused 4004 — so for multiplayer always do
steps 2–4 together.
````

- [ ] **Step 2: Create `docs/planet.md`:**

````markdown
# Planet worlds

Worlds made with generator 3 or 4 wrap east–west and look like a small planet when you fly high. It is a fake:
the game stays flat and axis-aligned; only the picture curves. Design: `docs/superpowers/specs/2026-10-04-planet-worlds-design.md`.

## Which worlds

- **Wrap worlds** are worlds whose `genVersion >= 3` (`worldWraps` in `src/engine/world/generation.ts`). x = 511 is
  next to x = 0; z still ends at walls (0 and 511). Nothing is stored: wrapping is derived from the generator.
- **v1/v2 worlds** (64-high and the placeholder tall generator) keep their four edge walls and none of this.
- **Generator 4** (new worlds, solo and multiplayer) is generator 3 plus a seam band: within 16 columns of x = 0
  the terrain is pushed under the sea with a level floor at the seam, sea ice fades out raggedly, caves, ravines
  and air pockets fade out, and geodes are clipped. The banks wander along z, so the strait reads as natural
  water. Outside the band v4 is v3 block for block.
- **Generator 3 is frozen.** A committed fingerprint (`src/engine/world/v3/frozen.test.ts`) fails on any change to
  a v3 block, `spawnV3` or `worldProfile(3)`. Saves store only edited chunks; everything else is regenerated from
  the seed, so a drifting v3 would move Noah's builds onto different ground.

## Existing (gen-3) worlds and their seam

Their blocks don't change. Where the two edges meet there may be an ocean strait, or a land step (up to 43
blocks on the worst of 200 seeds measured), sea ice ending in a straight line, seabed steps, or caves ending in
flat walls if dug under the seam. Light and sun shadows flow across the seam. Water touching a cut cave under the
seabed floods it the first time that area loads (harmless; a change in that world, accepted).

## Game space and render space

- **Game space** is canonical: block x in 0…511, chunk cx in 0…31, player x in [0, 512). Everything stored, sent,
  used as a key or compared is canonical. `World` wraps lookups (`resolve`, `getBlock`, `getChunk`); `inBounds`
  stays strict (canonical only) so unconverted code treats the seam as a wall instead of corrupting data.
- **Render space** is unwrapped around the camera: the camera's render x = player x + 512 · lap, and every object
  is drawn at its nearest image. Crossing the seam never makes anything jump.
- Saves refuse a snapshot with a chunk outside 0…31 (it would make the world unopenable); player x is wrapped on
  save. See `docs/persistence.md`.

## The picture

- **Curvature** starts from sea level (y 120): the radius is the one whose horizon is 230 blocks from the camera's
  height, so the ground looks flat when walking (≈ 3 blocks of drop at the 88-block fog), hills show a gentle
  curve, and from y 600 the world is a small globe. Long builds seen from high up droop a little (accepted).
  Within reach (6 blocks) the bend moves nothing by more than 0.05 block, so aiming is unchanged.
- **Far land**: beyond the chunk ring, a low-detail land built from the whole-world map (one texel per column) shows
  the rest of the planet. Edited chunks, including ones saved in earlier sessions, are drawn in their real colours,
  so builds show from orbit. Beyond the z walls the map draws polar ice at every height (while the switch below is
  on), so the wall reads as an ice edge.
- **Going up**: on a wrap world with "See far away when flying high (slower)" on (Graphics), the ceiling is y 600
  (otherwise 312). Vertical fly speed gets an altitude boost (straight up from y 140 to 600 in about 12 s at the
  default fly speed); it is scaled by how steeply you fly, so a diagonal flight still lands where you aim.

## Multiplayer and bots

- The server hosts gen {3, 4} and refuses (4005) only a client older than the world, before any takeover. It never
  wraps: clients send canonical coordinates, and anything else is a 4003 resync.
- A friend crossing the seam glides (pose interpolation goes the short way round).
- **Old and new clients never share a wrap world** (they would fight over water at the seam). The rollout is in
  `server/README.md`, "Planet worlds rollout": server, then bots, then site with `MC_MIN_CLIENT=2`; rollback resets
  `MC_MIN_CLIENT` and rolls site and server back together.
- Bots: the SDK wraps edits and steering; brain2 follow and perception measure the short way. Explore, the
  landscaper, the town bot's site search and brain2 gestures still use plain distances.

## Known limits

- Gen-3 worlds keep their imperfect seam (above).
- Clouds are sampled in render space: after laps around the world, two players no longer see identical clouds.
- Bots other than brain2 follow may walk the long way round near the seam.
- Render x grows by 512 per lap; float32 precision costs about 0.001 block at ~20 laps and 0.004 at ~100, so it only matters after hundreds of laps in one session (a fresh world load resets the lap).
- An old (pre-planet) bundle that opens a gen-4 world shows "Couldn't open … Nothing was changed", or a blank screen
  for a world with no saved chunks; it never changes or deletes that world's saved chunks (it may make a "copy from
  this device" fork). Fixed by reloading into the new bundle.
````

- [ ] **Step 3: `docs/protocol.md`.**
  - Op bounds paragraph (~line 117): append "Coordinates are canonical: on a wrap world (gen ≥ 3) the client wraps x
    into `0 … 511` before sending; the server never wraps and refuses anything else with 4003."
  - 4005 row (~line 144): "`hello.gen` is older than the world's generator, or the world's gen is not one this server
    hosts (`supportedGen`). Checked in `Registry.Join`, before any takeover. A newer `hello.gen` is never refused. The
    client also treats a `welcome` whose `world.gen` it doesn't know as 4005." — same screen column.
  - `supportedGen` line (~169): "`supportedGen`, currently `{3, 4}`; `genHeight[3] = genHeight[4] = 256`. Worlds with
    gen ≥ 3 wrap east–west (`docs/planet.md`)."
  - World bounds (~183): "`0 ≤ x, z < 512` (`WorldSize`); on a wrap world x = 511 is next to x = 0 (positions in `pos`
    are canonical too)."
  - POST /worlds (~197): "`gen` must be in `supportedGen` (the game sends `NEWEST_GEN_VERSION`, 4)."
  - Versioning (§6): add "`CLIENT_VERSION` 2 (planet worlds): see `server/README.md`, *Planet worlds rollout*."

  Run: `npx vitest run src/net/protocol-docs.test.ts` — Expected: PASS (the field tables are unchanged).

- [ ] **Step 4: `docs/multiplayer.md`** — add under "Consistency model":

```markdown
### Planet worlds

Worlds with gen ≥ 3 wrap east–west (`docs/planet.md`). Every coordinate on the wire is canonical (x in 0…511):
the client wraps before sending, the server never wraps and refuses anything else (4003). A friend crossing the
seam glides: `PoseBuffer({ wraps })` interpolates the short way and avatars are drawn at their nearest image. Old
and new clients must never share a wrap world — the liquid rule at the seam differs and they would fight over the
water — so the rollout raises `MC_MIN_CLIENT` to 2 together with the site (`server/README.md`, *Planet worlds
rollout*).
```

- [ ] **Step 5: `docs/bots.md`** — add under "Architecture", after "SDK additions":

```markdown
### Wrap worlds

Worlds with gen ≥ 3 wrap east–west (`docs/planet.md`). The SDK handles it: `world.wraps`; `place`/`break` accept
any x and write the canonical cell; `walkTo`/`flyTo` go the short way; poses and `findNearest` return canonical x;
`wrapX`/`wrapDeltaX` are exported for distances along x. brain2 follow and perception (kid velocity, distances,
target choice) measure the short way; `generatedLookup` wraps x. **Known limit:** explore, the landscaper, the town
bot's site search and brain2 gestures still use plain distances, so near the seam a bot may take the long way
round (the seam is open sea in gen-4 worlds; gen-3 worlds may have land there).
```

  And under "Operations", after "Running live": "**Planet rollout.** Merging planet into `bot-brain` is a live bot
  deploy: follow `server/README.md`, *Planet worlds rollout*, step 2 (Stop in the panel → merge → `npm run
  bots:install` → `npm run bots:test` → Start in the panel), and only after the server step."

- [ ] **Step 6: `docs/persistence.md`** — add under "Storage formats", after "v3 (tall worlds)":

```markdown
### Generator 4 and the save guards (planet worlds)

Generator 4 worlds use the v3 storage namespace and format unchanged (`genVersion: 4`, `height: 256`); the API
stores and returns them like any v3 world and refuses a PUT that changes an existing record's `genVersion` or
`height`.

- **Unknown generators fail closed, before anything is written.** `DualAdapter.loadWorld` checks both copies'
  `genVersion` (`unknownGen` in `src/persistence/gen-guard.ts`) before arbitration, adoption, forking or stamping,
  zero-chunk worlds included; the menu shows `NEWER_GAME_MESSAGE` and nothing is written. Multiplayer refuses an
  unknown `welcome.world.gen` in `MpClient` (fatal 4005).
- **Saves refuse non-canonical chunks.** `checkSnapshot` (`src/persistence/save-guard.ts`) runs before any key is
  touched in `saveWorld`, `saveLocalSync` and `forkLocalCopy`: a chunk with `cx`/`cz` outside 0…31 or the wrong
  length refuses the whole snapshot (status `error`, the previous copy intact, logged). One such chunk would
  otherwise make the world unopenable (`applySave` throws `SaveCorrupt`). On a wrap world the player's x is wrapped
  to canonical on save rather than refused.
- An old (pre-planet) bundle meeting a gen-4 world never changes or deletes that world's chunks; it may fork a
  "copy from this device" when the copies diverge (checked by `scripts/planet-gen-guard.ts`).
```

- [ ] **Step 7: `docs/movement.md`** — add before "Code map":

```markdown
## Planet worlds: the seam and the sky

On a wrap world (gen ≥ 3, `docs/planet.md`) walking, swimming or flying east past x = 511 continues at x = 0;
`Player.update` wraps x (canonical) and still clamps z to the walls at 0.5 and 511.5. Collision sees the blocks
across the seam, so the crossing is seamless.

The ceiling is y 600 on a wrap world with "See far away when flying high (slower)" on, otherwise `height + 56`
(312). Turning the switch off while above 312 brings the player down to 312 on the next update; a save made high
up loads at or below the current ceiling.

Vertical fly speed gets an altitude boost: ×1 up to y 150, then +1 per 40 blocks, at most ×8 (`verticalBoost` in
`src/engine/world/planet-view.ts`). It is scaled by how steeply you fly — `1 + (verticalBoost(y) − 1) · iy²`, where
`iy` is the vertical part of the look direction — so straight up or down climbs from y 140 to 600 in about 12 s at
the default tier (2), while a shallow glide keeps its heading and lands where you aim. Horizontal speed is never
boosted.
```

- [ ] **Step 8: `docs/performance.md`** — add before "Out of scope":

```markdown
## Planet worlds

- **Bend**: one global vertex patch with two uniforms (0 = identity, and an exact `modelViewMatrix` path when both
  are 0, so flat worlds render pixel-identical). No per-vertex cost on the CPU.
- **Far land**: a two-level clipmap of map tiles, the cells under meshed chunks removed from its index buffer.
  Measured on seed 3 with the 13 × 13 mesh ring excluded: 74.7 k triangles at y 140, 48.0 k at y 256, 15.6 k at
  y 600 (today's chunk ring is ~0.9 M). It is hidden whenever the fog ends inside the mesh frontier, so walking at
  ground level pays nothing. Its shaders are precompiled with the chunk materials (no first-climb hitch).
- **World map**: the whole-world estimate is built in a worker from the column function (236 ms on a fast desktop;
  expect 3–5× on Noah's laptop), then patched with real top blocks for loaded and saved chunks.
- **Streaming at altitude**: above eye y ≈ 450, new chunk enqueues pause while he is not descending — the far land
  covers what the chunk ring would show, and fast flight at the ceiling would otherwise keep the mesher saturated.
  As soon as he dives, streaming resumes; after a long flight in orbit the ring is refilled during the dive
  (`refillSeconds` in the `dive` bench phase; record the measured value here). Collision is always real
  (`getBlock` generates), so at worst holes show at the edge of view for a moment.
- Bench phases (`scripts/perf-bench.ts`): ground walking on a v3 world (within 5 % of the pre-planet build), the
  climb from the ground to 600 at tier 2, 10 s of horizontal flight at the ceiling at tier 5, and a dive from the
  ceiling to the ground at tier 5 after that flight.
```

- [ ] **Step 9: Check.**

  Run: `npx vitest run src/net/protocol-docs.test.ts && command grep -n -E "cut from .main|lacks no-delete|DELETE /worlds/\{uuid\} stays" server/README.md docs/planet.md docs/bots.md docs/multiplayer.md`
  Expected: the test PASSes; the grep prints nothing (no stale "planet is cut from main / lacks no-delete" wording).

- [ ] **Step 10: Commit.**

```bash
git add server/README.md docs/planet.md docs/protocol.md docs/multiplayer.md docs/bots.md docs/persistence.md docs/movement.md docs/performance.md
git commit -m "docs: planet worlds — model, rollout and rollback runbook, protocol, saves, movement, perf

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9"
```

---

## Section B — dependency summary

| Task | Depends on | Files owned (no other task edits them concurrently) |
|---|---|---|
| B1 | — | server/internal/net/{http,conn,registry,net_test}.go, server/internal/hub/world.go |
| B2 | G1 | src/net/{protocol,mp-client}.ts, src/net/{protocol,mp-client,mp-api}.test.ts |
| B3 | A1 | src/game/pose-buffer.ts, src/game/pose-buffer.test.ts |
| B4 | A1, G1, B2 | packages/minicraft-bot/src/{index,bot-world,bot-client}.ts, packages/minicraft-bot/test/{bot-client,parity}.test.ts, packages/minicraft-bot/README.md |
| B5 | B4 | bots/src/port.ts, bots/src/body/{act,perceive}.ts, bots/test/{fake-port,planet-seam.test}.ts |
| B6 | B1, B2, B3, A1–A6, C7b | scripts/menu-smoke.ts, scripts/mp-e2e.ts |
| B7 | all tasks (phase 9, after G3) | server/README.md, docs/{planet,protocol,multiplayer,bots,persistence,movement,performance}.md |

Notes for the merger:
- The planet branch is on **staging c4ed8d3** (main bc8e007 + play-log + no-delete = what is live), so it already has
  the server-side no-delete change: `TestG13Worlds` asserts `DELETE /worlds/{uuid}` → 405 and B1 leaves that block
  untouched. No task in this section adds a delete path.
- `NEWEST_GEN_VERSION` stays 3 until G3 (phase 8). B2, B4 and B6 never hard-code a gen; G3 owns "new worlds are gen
  4" (its generation test, and `npm run smoke:menu` + the phase-9 e2e re-run exercise B6's edits on gen 4).
- `src/main.ts` is **not** touched by section B: the unknown-gen welcome is refused inside `MpClient` (B2) — the only
  multiplayer refusal path, used by the game and the bot SDK; `main.ts` already sends `gen: NEWEST_GEN_VERSION` in
  `hello` and creates worlds through `MpApi`.
- C7b must construct `new PoseBuffer({ wraps: world.wraps })` and place avatars at their nearest image; E14 (B6) is
  the instrument that goes red without it.
- Verified at gate 2 in a throwaway worktree on staging c4ed8d3: B1 red → green (full `go test ./...`), stale-tab
  guard red with the check after `e.w.Join`; B2 and B3 red → green with G1/A1 stubbed, `tsc` clean.

# Section C


Implements spec §C1–C4 and §7 tests 12–14. Every number below was measured by a probe in
`scratchpad/plan/c-probes/` (run from the worktree with `./node_modules/.bin/tsx <file>`):

| Probe | Result |
|---|---|
| `check-view.ts` | R(h): 2653 at h 10, 693 at 40, 274 at 136, 177 at 480. Climb 140 → 600 at tier 2 (10 b/s) with `BOOST_SCALE = 40`: **11.5 s** (tier 1: 22.9 s, tier 5: 4.6 s). The spec draft's ×1→×6 from 256 takes 24 s. |
| `check-bend.ts` | Stable twin, emulated float32, 3–6 e−6 block error at every h. The literal `C + (R+hp)(sinθ, cosθ)` form: **2.5 e−2 at h = 0.05**, 3.3 e−3 at h = 0.2. Reach invariant with `squashFor`: worst **0.0439** at eye y 256. |
| `check-edge.ts` | Far-land vertices at arc 240–256 flattened to y 121: **0** visible above the limb for camera y 130–600 and raw heights up to 256. Without flattening: 4845 visible. |
| `check-tiles.ts` | Far land, seed 3, mounted ring 13 × 13 excluded: **74.7 k** triangles at y 140, 63.7 k at y 200, 48.0 k at y 256, 15.6 k at y 600. All ~590 tiles build in ≤ 20 ms (once; cached after). |
| `check-map.ts` | Whole-world estimate from `column()`: 236 ms on this machine. Estimated vs real top y over 12 chunks: mean \|Δ\| **1.87** blocks; 10 % of columns off by more than 6. |
| `check-glsl.ts` | With the declaration in `logdepthbuf_pars_vertex`, `planetBend` is declared exactly once before `main` in the basic, points, lambert, standard and depth vertex shaders, and never in a fragment shader. `batching_pars_vertex` is **not** in the points shader, so it cannot hold the declaration. |

**Deviation from INTERFACES.md:** `planet-view.ts` lives at `src/engine/world/planet-view.ts`, not `src/game/`.
The renderer needs it, and `src/engine/world/radii.ts` states the rule "engine never imports game". The file is
three-free, so `src/game/player.ts` imports it without pulling three into anything new. Its exports are as listed in
INTERFACES.md, plus `PLANET_REACH`, `FLATTEN_FROM`, `FLATTEN_TO`, `FOG_GROUND`, `limbDistance`, `limbAngle`,
`farPlaneFor`, `nearPlaneFor`, `spaceFor`, `smoothHeight`, `BOOST_*`.

**Second deviation:** the world map is **not** a GPU texture. The far land is built on the CPU from the map (blocky
cells with skirts, spec §C3), so the map is a plain `Uint8Array` and edits never upload a texture.

**Squash per material family (design decision, recorded here):** terrain-attached materials are squashed (chunks,
far land, clouds, particles, highlight/glow, crack and primed overlays). Avatars and their labels are **bent but not
squashed**. Otherwise a friend flying beside Noah at y 400 would be drawn 80 blocks below him. The cost is that a
friend standing on a mountain, seen from orbit, floats above the squashed mountain. At that distance they are 2–3
pixels.

## Gate-2 repair (2026-10-04) — what changed in this section

Applied from the gate-2 engine and kid reviews, every change run in a throwaway worktree with A1/G2/A6/B3 stand-ins
(`scratchpad/repair-C/`):

- **C1:** `flyBoost(y, iy)` (a diagonal glide is barely boosted, so he lands where he aims) and
  `STREAM_PAUSE_EYE_Y = 450`. The weighting is **iy⁴, not iy²**. Measured from y 600, a 20° glide lands at 94 % of
  the aimed distance with iy⁴ and at 67 % with iy², which fails the 15 % target. The straight climb is unchanged
  (11.46 s).
- **C2:** exact identity when both uniforms are 0, i.e. three's own `modelViewMatrix` line (gate 2 measured 1–2 px of
  262 k differing). Shader-text assertions on the GLSL that ships. The reach test's red is now the linear ramp from
  height + 2, measured at 1.187. The old named red, the start alone, stays green.
- **C3:** `renderX` is A1's `nearImageX`.
- **C5:** `raiseCell` (multiplayer overlay cells raise the map).
- **C6:** fixes:
  - **tsc:** unused `ux`/`uz` removed.
  - **Edits at start:** `setWorld(…, edits)` draws saved edited chunks and multiplayer overlay cells at once and keeps
    them when the estimate arrives, so old builds show from orbit.
  - **Ice:** the ice shelf is drawn at every height.
  - **`setSeaColor`:** folded into the class.
  - **New test:** `far-land.test.ts` (shader text, orbit smoke, ice at ground, old build, friend's build).
- **C7a:**
  - **Precompile:** far land joins `precompileChunkMaterials`.
  - **Review Focus #1:** test added.
  - **`PlanetFrame.forceFlat`:** for C8's ground diff.
  - **Stream pause:** in `loadNearbyChunks`, with a test.
- **C7b:** `new PoseBuffer({ wraps })`; the walk animation reads render-space x. The test is real code now (it was a
  placeholder).
- **C7c:** consumes A6's `Player.ceiling` and `sanitizeSpawn` options, so **no `safe-spawn.ts` edit** and no
  re-declared field. Adds `planetBoost` with `flyBoost` and the diagonal test. Review Focus #2/#3 are code. The
  tests set the position **after** the ceiling: the constructor clamps a spawn to 312, which made an earlier draft
  pass for the wrong reason.
- **C8:**
  - **GPU probe reds:** replaced with pixel-moving ones.
  - **New picture checks:** look-across vs an interior control, per-frame crossing samples, and the ground look vs
    flat.
  - **Perf baseline:** c4ed8d3.

Verified: the C1, C2, C3, C5, C6, C7a, C7b and C7c tests plus `src/engine/render` and `src/game` give 726 tests, all
green. The one exception is C5's v4-seam case, red only because the G2 stand-in is plain v3 (the intended red). Every
named red below was run and fails as stated. `tsc --noEmit` is clean except `makeLoop({ genVersion })`, which A5
adds. Every program compiled and linked on real WebGL2 (headless Chromium, SwiftShader) with the uniforms at 0 and
on, with no errors:
- the three chunk materials;
- far land;
- clouds, sky and sun;
- the wired spark, crack, instanced glow and rig;
- Points, Sprite, Lambert, Standard, depth and line.

That makes 19 programs, and a deliberately broken program is caught.

## Cross-section dependencies

- **A1** (`coords.ts` `wrapX`, `wrapCx`; `World.wraps`): C3, C5, C6, C7a.
- **G2** (`columnFor(gen, seed, wx, wz)` in `src/engine/world/v3/columns.ts`): C5.
- **A1** `nearImageX(x, ref, wraps)` (exact: `x + WRAP_X · round((ref − x) / WRAP_X)`): C3.
- **A5** `makeLoop({ seed, genVersion })` (test-loop.ts): C7a's stream-pause test. A5 owns `loop.ts`; C7a only adds
  one guard line in `loadNearbyChunks`.
- **A6** (`Player.ceiling: number | null`, the clamp passing it, and
  `sanitizeSpawn(pos, height, opts: { wraps?, ceiling? })`): C7c **consumes** them and does not touch `safe-spawn.ts`.
- **B3** (`new PoseBuffer({ wraps })`): C7b.
- `src/game/loop.ts` and `src/main.ts` are shared files:
  - C edits `GameLoop.tickBody` (2 lines + 1 line on the paused path) and adds one guard line to `loadNearbyChunks`,
    both in C7a.
  - C edits `main.ts` only inside C7c (after `renderer.setCloudAltitude(...)`, next to `loop.setGraphics(...)`, and in
    the `__mc` literal) and C8 (`__mc.planetProbe`).

## Task order inside C

C1 → C2 → C3 → C4 → C5 → C6 → C7a → C7b → C7c → C8.

C1–C2 have no dependencies on other sections and can start at once. C3 waits for A1, C5 for G2, C7a for A1 and A5,
C7b for B3, and C7c for A6.

---

### Task C1: planet-view — the pure numbers

**Files:**
- Create: `src/engine/world/planet-view.ts`
- Test: `src/engine/world/planet-view.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces (all exported):
  - Constants: `SEA_Y = 120`, `PLANET_L = 230`, `PLANET_CEILING = 600`, `PLANET_REACH = 6`, `FLATTEN_FROM = 190`,
    `FLATTEN_TO = 240`, `FOG_GROUND = { near: 40, far: 88 }`, `BOOST_FROM = 150`, `BOOST_SCALE = 40`,
    `BOOST_MAX = 8`, `STREAM_PAUSE_EYE_Y = 450`.
  - Functions: `radiusFor(h)`, `curveFor(h)`, `squashFor(eyeY, worldHeight)`, `smoothHeight(prev, y, dt)`,
    `limbDistance(h)`, `limbAngle(h)`, `fogFor(h)`, `farPlaneFor(h)`, `nearPlaneFor(eyeY, worldHeight)`,
    `spaceFor(eyeY)`, `ceilingFor(wraps, farLand, height)`, `verticalBoost(y)`, `flyBoost(y, iy)`.

- [ ] **Step 1: Write the failing test** — `src/engine/world/planet-view.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import {
	BOOST_FROM, FOG_GROUND, PLANET_CEILING, ceilingFor, curveFor, farPlaneFor, flyBoost, fogFor, limbAngle,
	limbDistance, nearPlaneFor, radiusFor, smoothHeight, spaceFor, squashFor, verticalBoost,
} from './planet-view';

describe('planet-view', () => {
	it('R(h) puts the horizon arc at 230 blocks (spec §C2 table)', () => {
		expect(radiusFor(10)).toBeCloseTo(2653.3, 0);
		expect(radiusFor(40)).toBeCloseTo(693.0, 0);
		expect(radiusFor(136)).toBeCloseTo(274.3, 0);
		for (const h of [1, 10, 40, 136, 480]) {
			const R = radiusFor(h);
			expect(R * Math.acos(R / (R + h))).toBeCloseTo(230, 3);
		}
	});

	it('no curve at or below sea level (caves, underwater): curve 0, never NaN', () => {
		for (const h of [0, -0.001, -50, Number.NaN]) {
			expect(radiusFor(h)).toBe(Infinity);
			expect(curveFor(h)).toBe(0);
		}
		expect(curveFor(1e-9)).toBeGreaterThanOrEqual(0);
	});

	it('squash is 0 while a block can be within reach (eye ≤ 264 on a 256 world), 0.75 at the ceiling eye', () => {
		expect(squashFor(256, 256)).toBe(0);
		expect(squashFor(264, 256)).toBe(0);
		expect(squashFor(264.5, 256)).toBeGreaterThan(0);
		expect(squashFor(PLANET_CEILING + 1.6, 256)).toBeCloseTo(0.75, 6);
	});

	it('fog stays today’s 40/88 up to h = 40, then reaches past the limb by h = 120', () => {
		expect(fogFor(0)).toEqual(FOG_GROUND);
		expect(fogFor(40)).toEqual(FOG_GROUND);
		expect(fogFor(120).far).toBeGreaterThan(limbDistance(120));
		expect(fogFor(480).near).toBeGreaterThan(470); // the sub-camera point (480 below) is clear in orbit
		expect(farPlaneFor(480)).toBeGreaterThan(fogFor(480).far);
		expect(farPlaneFor(0)).toBe(500);
	});

	it('the climb 140 → 600 at the default fly speed (10 b/s) takes about 12 s, straight up', () => {
		let y = 140, t = 0;
		const dt = 1 / 120;
		while (y < 600) { y += 10 * verticalBoost(y) * dt; t += dt; }
		expect(t).toBeGreaterThan(10.5);
		expect(t).toBeLessThan(13);
		expect(verticalBoost(BOOST_FROM)).toBe(1);
		expect(verticalBoost(100)).toBe(1);
	});

	it('a diagonal flight is barely boosted: a 20° glide from y 600 lands within 15 % of where he aims', () => {
		expect(flyBoost(600, 1)).toBe(verticalBoost(600));
		expect(flyBoost(600, -1)).toBe(verticalBoost(600));
		expect(flyBoost(600, 0)).toBe(1);
		expect(flyBoost(100, -1)).toBe(1);
		const a = (20 * Math.PI) / 180, iy = -Math.sin(a), ih = Math.cos(a);
		let y = 600, x = 0;
		const dt = 1 / 120;
		while (y > 140) { y += iy * 10 * flyBoost(y, iy) * dt; x += ih * 10 * dt; }
		const aimed = (600 - 140) / Math.tan(a);
		expect(x / aimed).toBeGreaterThan(0.85); // measured 0.94 (iy² weighting: 0.67)
	});

	it('the ceiling is 600 only on a wrap world with far land on', () => {
		expect(ceilingFor(true, true, 256)).toBe(600);
		expect(ceilingFor(true, false, 256)).toBe(312);
		expect(ceilingFor(false, true, 256)).toBe(312);
		expect(ceilingFor(false, true, 64)).toBe(120);
	});

	it('height smoothing low-passes small moves and snaps on teleports', () => {
		expect(smoothHeight(Number.NaN, 130, 0.016)).toBe(130);
		const s = smoothHeight(130, 131.25, 0.016);
		expect(s).toBeGreaterThan(130);
		expect(s).toBeLessThan(130.1);
		expect(smoothHeight(130, 400, 0.016)).toBe(400);
	});

	it('planes, space and limb', () => {
		expect(nearPlaneFor(264, 256)).toBe(0.1);
		expect(nearPlaneFor(300, 256)).toBe(0.5);
		expect(spaceFor(256)).toBe(0);
		expect(spaceFor(600)).toBe(1);
		expect(limbAngle(0)).toBeCloseTo(Math.PI / 2, 9);
		expect(limbAngle(480)).toBeCloseTo(Math.asin(radiusFor(480) / (radiusFor(480) + 480)), 9);
	});
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/engine/world/planet-view.test.ts`
Expected: FAIL, `Failed to resolve import "./planet-view"`.

- [ ] **Step 3: Implement** — `src/engine/world/planet-view.ts`

```ts
/**
 * Planet worlds (docs/planet.md, spec §C): the numbers behind the picture. Pure and three-free, so the
 * renderer, the player and the tests share one definition. Gameplay never reads these except the
 * ceiling and the vertical fly boost.
 */

/** Sea level of every wrap world (gens 3 and 4). */
export const SEA_Y = 120;
/** Horizon budget: from any height the visible arc is at most this many blocks (< 256, half the world). ≥ 205 keeps the reach invariant. */
export const PLANET_L = 230;
/** Feet ceiling on a wrap world with far land on (otherwise height + 56). */
export const PLANET_CEILING = 600;
/** Mining reach from the eye (loop.ts REACH). Squash waits until nothing is within it. */
export const PLANET_REACH = 6;
/** The far land flattens to the sea top between these horizontal distances, so its edge never shows above the limb. */
export const FLATTEN_FROM = PLANET_L - 40;
export const FLATTEN_TO = 240;
/** Fog at walking height: today's values (renderer.ts FOG_NEAR / FOG_FAR). */
export const FOG_GROUND = { near: 40, far: 88 } as const;
/** Vertical fly boost: ×1 up to BOOST_FROM, then +1 per BOOST_SCALE blocks, at most BOOST_MAX. */
export const BOOST_FROM = 150;
export const BOOST_SCALE = 40;
export const BOOST_MAX = 8;
/** Above this eye height a wrap world stops enqueuing new chunks: the far land covers the ground (gate-2 engine N4). */
export const STREAM_PAUSE_EYE_Y = 450;

const smooth = (a: number, b: number, x: number) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

/** The radius whose horizon arc from height h above sea is PLANET_L: R·acos(R/(R+h)) = L. Infinity at or below sea level. */
export function radiusFor(h: number): number {
	if (!(h > 0)) return Infinity;
	// The arc grows with R (→ √(2Rh) for large R), so bisect on a log scale.
	const f = (R: number) => R * Math.acos(R / (R + h)) - PLANET_L;
	let lo = 1e-3, hi = 1e12;
	if (f(hi) < 0) return Infinity;
	for (let i = 0; i < 100; i++) {
		const m = Math.sqrt(lo * hi);
		if (f(m) > 0) hi = m;
		else lo = m;
	}
	return hi;
}

/** 1/R: the bend's uniform. 0 means flat (spec §C2: 0 is the identity). */
export function curveFor(h: number): number {
	const R = radiusFor(h);
	return Number.isFinite(R) ? 1 / R : 0;
}

/** 1 − v: 0 while any block (y < height) can be within reach of the eye, rising smoothly to 0.75 at the ceiling eye. */
export function squashFor(eyeY: number, worldHeight: number): number {
	const start = worldHeight + PLANET_REACH + 2;
	if (!(eyeY > start)) return 0;
	const t = Math.min(1, (eyeY - start) / (PLANET_CEILING + 1.6 - start));
	return 0.75 * t * t * (3 - 2 * t);
}

/** Low-pass of the camera height (τ 0.5 s) so a jump does not make the horizon breathe; a move of more than 32 blocks snaps. */
export function smoothHeight(prev: number, y: number, dt: number): number {
	if (!Number.isFinite(prev) || Math.abs(y - prev) > 32) return y;
	return prev + (y - prev) * (1 - Math.exp(-dt / 0.5));
}

/** Straight-line distance from height h to the sea-level limb. Infinity when flat. */
export function limbDistance(h: number): number {
	const R = radiusFor(h);
	return Number.isFinite(R) ? Math.sqrt((R + h) * (R + h) - R * R) : Infinity;
}

/** Angle between straight down and the limb (the planet's apparent radius); π/2 when flat. */
export function limbAngle(h: number): number {
	const R = radiusFor(h);
	return Number.isFinite(R) ? Math.asin(R / (R + h)) : Math.PI / 2;
}

/**
 * The pinned fog curve (spec §C3): today's 40/88 up to h = 40 (y 160). By h = 120, near is 0.75 × and far is
 * 1.5 × the limb distance + 64, so the globe is clear and only its rim hazes.
 */
export function fogFor(h: number): { near: number; far: number } {
	const t = smooth(40, 120, h);
	if (t === 0) return { near: FOG_GROUND.near, far: FOG_GROUND.far };
	const limb = limbDistance(h);
	return {
		near: FOG_GROUND.near + (0.75 * limb - FOG_GROUND.near) * t,
		far: FOG_GROUND.far + (1.5 * limb + 64 - FOG_GROUND.far) * t,
	};
}

/** Camera far plane: today's 500, or just past the fog when that is further. */
export function farPlaneFor(h: number): number {
	return Math.max(500, fogFor(h).far * 1.15);
}

/** Camera near plane: 0.1 while anything can be within reach, 0.5 above (better depth precision for the globe). */
export function nearPlaneFor(eyeY: number, worldHeight: number): number {
	return eyeY > worldHeight + PLANET_REACH + 2 ? 0.5 : 0.1;
}

/** 0 = sky, 1 = space: the sky fades between y 270 and 520. */
export function spaceFor(eyeY: number): number {
	return smooth(270, 520, eyeY);
}

/** Feet ceiling: PLANET_CEILING on a wrap world with far land on, else today's height + 56. */
export function ceilingFor(wraps: boolean, farLand: boolean, height: number): number {
	return wraps && farLand ? PLANET_CEILING : height + 56;
}

/** Vertical fly-speed multiplier on planet worlds, flying straight up or down (horizontal speed is never boosted). */
export function verticalBoost(y: number): number {
	if (!(y > BOOST_FROM)) return 1;
	return Math.min(BOOST_MAX, 1 + (y - BOOST_FROM) / BOOST_SCALE);
}

/**
 * The boost for a flight direction whose (unit) vertical part is `iy`: all of verticalBoost straight up or down,
 * almost none on a shallow glide (weighted by iy⁴), so a diagonal flight lands where he aims (gate-2 kid N2).
 * Measured from y 600 at tier 2 to the ground (y 140): a 20° glide lands at 94 % of the aimed distance (iy² gave
 * 67 %); straight up still takes 11.5 s.
 */
export function flyBoost(y: number, iy: number): number {
	const b = verticalBoost(y);
	if (b === 1) return 1;
	const s = iy * iy;
	return 1 + (b - 1) * s * s;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/engine/world/planet-view.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 5: Prove the instruments can go red.**
  - Temporarily set `BOOST_FROM = 256` and `BOOST_SCALE = 68` (the spec draft's ×1→×6 linear from the world top).
    The climb test fails at ~24 s. Revert.
  - Temporarily make `flyBoost` weight by `iy²` (`return 1 + (b - 1) * s;`). The diagonal test fails at 0.67 (run:
    "expected 0.6696… to be greater than 0.85"). Revert.

- [ ] **Step 6: Commit**

```bash
git add src/engine/world/planet-view.ts src/engine/world/planet-view.test.ts
git commit -m "feat(planet): planet-view numbers — radius, squash, fog, ceiling, vertical and diagonal boost"
```

---

### Task C2: planet-bend — the shader patch, its uniforms and its TS twin

**Files:**
- Create: `src/engine/render/planet-bend.ts`
- Test: `src/engine/render/planet-bend.test.ts`

**Interfaces:**
- Consumes: `SEA_Y`, `curveFor`, `squashFor` from C1.
- Produces:
  - `PLANET_UNIFORMS = { uCurve, uSquash, uSpace, uLimb }` (`{ value: number }` each; uLimb defaults to π/2).
  - `PLANET_BEND_GLSL: string`: uniform declarations `uCurve`, `uSquash` and `vec3 planetBend(vec3 w)`, for
    ShaderMaterials (clouds).
  - `installPlanetBend(): void`: idempotent global patch. With both uniforms 0 it runs three's own
    `mvPosition = modelViewMatrix * mvPosition;`, so an unwired material and every v1/v2 world draw exactly as
    today.
  - `wirePlanet(m: THREE.Material, opts: { squash: boolean }): void`.
  - `bendPoint(p, cam, curve, squash, out, fr?)`.
  - `bendMargin(dist: number, curve: number, squash: number): number`: how far the bend can move a vertex
    `dist` from the camera, used to inflate bounding spheres.

- [ ] **Step 1: Write the failing test** — `src/engine/render/planet-bend.test.ts`

```ts
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PLANET_BEND_GLSL, PLANET_UNIFORMS, bendMargin, bendPoint, installPlanetBend, wirePlanet } from './planet-bend';
import { curveFor, squashFor } from '../world/planet-view';

const f32 = Math.fround;
const o = () => ({ x: 0, y: 0, z: 0 });

/** The form spec §C2 forbids, evaluated in float32: C + (R + hp)(sinθ·ô, cosθ). */
function literal(p: { x: number; y: number; z: number }, cam: { x: number; y: number; z: number }, curve: number) {
	const R = f32(1 / curve), ox = f32(p.x - cam.x), oz = f32(p.z - cam.z), d = f32(Math.sqrt(f32(ox * ox + oz * oz)));
	const r = f32(R + f32(p.y - 120)), th = f32(d / r), k = d === 0 ? 0 : f32(f32(r * f32(Math.sin(th))) / d);
	return { x: f32(cam.x + f32(ox * k)), y: f32(f32(120 - R) + f32(r * f32(Math.cos(th)))), z: f32(cam.z + f32(oz * k)) };
}

const resolve = (s: string): string =>
	s.replace(/^[ \t]*#include +<([\w./]+)>/gm, (_, n: string) => resolve((THREE.ShaderChunk as unknown as Record<string, string>)[n]));

describe('planetBend twin', () => {
	it('is exactly the identity when curve and squash are 0', () => {
		expect(bendPoint({ x: 10.25, y: 50.5, z: 7 }, { x: 0, y: 130, z: 0 }, 0, 0, o())).toEqual({ x: 10.25, y: 50.5, z: 7 });
	});

	it('stays exact in float32 just above sea level, where the literal formula cancels (low-h case)', () => {
		const h = 0.05, cam = { x: 300.5, y: 120 + h, z: 200.5 }, k = curveFor(h);
		for (const [dx, dy, dz] of [[3, -1, 0], [5, -2, 3], [6, -1.2, 0]]) {
			const p = { x: cam.x + dx, y: cam.y + dy, z: cam.z + dz };
			const exact = bendPoint(p, cam, k, 0, o());
			const f = bendPoint(p, cam, k, 0, o(), f32);
			expect(Math.hypot(f.x - exact.x, f.y - exact.y, f.z - exact.z)).toBeLessThan(0.001);
		}
		// The instrument goes red on the forbidden form: 2.5e-2 block at h = 0.05.
		const p = { x: cam.x + 3, y: cam.y - 1, z: cam.z };
		const e = bendPoint(p, cam, k, 0, o()), l = literal(p, cam, k);
		expect(Math.hypot(l.x - e.x, l.y - e.y, l.z - e.z)).toBeGreaterThan(0.001);
	});

	it('moves nothing within reach (6 blocks) by 0.05 block or more, at any eye height 121–601', () => {
		let worst = 0;
		for (let ey = 121; ey <= 601; ey += 1) {
			const k = curveFor(ey - 120), sq = squashFor(ey, 256), cam = { x: 0, y: ey, z: 0 };
			for (let dx = -6; dx <= 6; dx += 0.5) for (let dy = -6; dy <= 6; dy += 0.5) for (let dz = -6; dz <= 6; dz += 0.5) {
				if (Math.hypot(dx, dy, dz) > 6) continue;
				const y = ey + dy;
				if (y < 0 || y > 256) continue; // only cells that can hold a block
				const q = bendPoint({ x: dx, y, z: dz }, cam, k, sq, o());
				worst = Math.max(worst, Math.hypot(q.x - dx, q.y - y, q.z - dz));
			}
		}
		expect(worst).toBeLessThan(0.05); // measured 0.0439 at eye y 256
	});

	it('reduces to y − d²/2R for a large radius', () => {
		const k = curveFor(10), q = bendPoint({ x: 88, y: 120, z: 0 }, { x: 0, y: 130, z: 0 }, k, 0, o());
		expect(120 - q.y).toBeCloseTo((88 * 88 * k) / 2, 2);
	});

	it('bendMargin bounds the displacement at a distance', () => {
		const k = curveFor(480), sq = squashFor(601.6, 256), cam = { x: 0, y: 601.6, z: 0 };
		for (const d of [50, 150, 240]) for (const y of [0, 120, 256]) {
			const q = bendPoint({ x: d, y, z: 0 }, cam, k, sq, o());
			expect(Math.hypot(q.x - d, q.y - y)).toBeLessThanOrEqual(bendMargin(d, k, sq) + 1e-9);
		}
		expect(bendMargin(100, 0, 0)).toBe(0);
	});
});

describe('PLANET_BEND_GLSL (the shader that ships; the twin cannot see it)', () => {
	it('is the stable form: no cos, the 2r·sin²(θ/2) drop, the small-angle series', () => {
		expect(PLANET_BEND_GLSL).not.toContain('cos(');
		expect(PLANET_BEND_GLSL).toContain('2.0 * rk / uCurve * s * s');
		expect(PLANET_BEND_GLSL).toContain('th < 0.1');
	});
});

describe('installPlanetBend', () => {
	it('declares planetBend once, before main, in every built-in vertex shader, never in a fragment shader', () => {
		installPlanetBend();
		installPlanetBend(); // idempotent
		for (const name of ['basic', 'points', 'lambert', 'standard', 'depth'] as const) {
			const lib = (THREE.ShaderLib as unknown as Record<string, { vertexShader: string; fragmentShader: string }>)[name];
			const v = resolve(lib.vertexShader), frag = resolve(lib.fragmentShader);
			expect(v.split('vec3 planetBend(').length - 1).toBe(1);
			expect(v.indexOf('vec3 planetBend(')).toBeLessThan(v.indexOf('void main()'));
			expect(v).toContain('planetBend( ( modelMatrix * mvPosition ).xyz )');
			expect(v).toContain('if ( uCurve == 0.0 && uSquash == 0.0 ) mvPosition = modelViewMatrix * mvPosition;');
			expect(v).toContain('mvPosition = instanceMatrix * mvPosition'); // instancing branch kept (area glow)
			expect(frag).not.toContain('uCurve');
		}
	});
});

describe('wirePlanet', () => {
	it('chains after an existing hook and hands the shared uniforms over; squash false gets its own zero', () => {
		const m = new THREE.MeshBasicMaterial();
		let prevRan = false;
		m.onBeforeCompile = () => { prevRan = true; };
		wirePlanet(m, { squash: false });
		const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '', fragmentShader: '' };
		m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
		expect(prevRan).toBe(true);
		expect(shader.uniforms.uCurve).toBe(PLANET_UNIFORMS.uCurve);
		expect(shader.uniforms.uSpace).toBe(PLANET_UNIFORMS.uSpace);
		expect(shader.uniforms.uLimb).toBe(PLANET_UNIFORMS.uLimb);
		expect(shader.uniforms.uSquash).not.toBe(PLANET_UNIFORMS.uSquash);
		expect(shader.uniforms.uSquash.value).toBe(0);
		const t = new THREE.MeshBasicMaterial();
		wirePlanet(t, { squash: true });
		const s2 = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '', fragmentShader: '' };
		t.onBeforeCompile(s2 as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
		expect(s2.uniforms.uSquash).toBe(PLANET_UNIFORMS.uSquash);
	});
});
```

(If `THREE.WebGLProgramParametersWithUniforms` is not exported by `@types/three` 0.164, type the cast as
`Parameters<THREE.Material['onBeforeCompile']>[0]`, as `motion.ts` does.)

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/engine/render/planet-bend.test.ts`
Expected: FAIL, `Failed to resolve import "./planet-bend"`.

- [ ] **Step 3: Implement** — `src/engine/render/planet-bend.ts`

```ts
import * as THREE from 'three';
import { SEA_Y } from '../world/planet-view';

/**
 * Planet curvature (spec §C2). One global patch of three's project_vertex bends every built-in material's
 * vertices around the camera onto a sphere, between the model and the view matrix. Its uniforms are 0 =
 * identity: a material that is not wired (the sun quad), and every non-wrap world, stays flat. Wired
 * materials share these objects, so one write per frame (PlanetFrame) moves them all.
 */
export const PLANET_UNIFORMS = {
	/** 1/R (spec §C2); 0 = flat. */
	uCurve: { value: 0 },
	/** 1 − v, the vertical squash of heights above sea; 0 = none. */
	uSquash: { value: 0 },
	/** 0 = sky, 1 = space (sky.ts skyColor). */
	uSpace: { value: 0 },
	/** The planet's apparent radius seen from the camera, in radians from straight down (sky.ts halo). */
	uLimb: { value: Math.PI / 2 },
};

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/**
 * `planetBend(w)`: world position → bent world position. Stable form (spec §C2): the vertical drop is
 * 2r·sin²(θ/2) and the horizontal scale sinθ/θ, with series below θ = 0.1 (a GPU sin is not exact near 0),
 * so nothing cancels near sea level. `bendPoint` below is its twin; keep the two in step.
 */
export const PLANET_BEND_GLSL = /* glsl */ `
uniform float uCurve;
uniform float uSquash;
vec3 planetBend( vec3 w ) {
	float hRaw = w.y - ${SEA_Y.toFixed(1)};
	float y = w.y - hRaw * uSquash;
	if ( uCurve <= 0.0 ) return vec3( w.x, y, w.z );
	vec2 o = w.xz - cameraPosition.xz;
	float rk = max( 0.05, 1.0 + hRaw * ( 1.0 - uSquash ) * uCurve );
	float th = length( o ) * uCurve / rk;
	float s, sinc;
	if ( th < 0.1 ) {
		float x = 0.5 * th, x2 = x * x;
		s = x * ( 1.0 - x2 / 6.0 + x2 * x2 / 120.0 );
		float t2 = th * th;
		sinc = 1.0 - t2 / 6.0 + t2 * t2 / 120.0;
	} else {
		s = sin( 0.5 * th );
		sinc = sin( th ) / th;
	}
	y -= 2.0 * rk / uCurve * s * s;
	return vec3( cameraPosition.x + o.x * sinc, y, cameraPosition.z + o.y * sinc );
}
`;

const MARK = '// planet-bend';

/**
 * Patches the shared shader chunks; call before any material compiles (renderer.ts does, at import).
 * The declarations go in logdepthbuf_pars_vertex: it is in every built-in vertex shader (points too,
 * which has no batching chunk) and in no fragment shader. Idempotent.
 */
export function installPlanetBend(): void {
	const C = THREE.ShaderChunk as unknown as Record<string, string>;
	if (C.project_vertex.includes(MARK)) return;
	const old = 'mvPosition = modelViewMatrix * mvPosition;';
	if (!C.project_vertex.includes(old)) throw new Error('installPlanetBend: three’s project_vertex changed');
	C.logdepthbuf_pars_vertex += `\n${MARK}\n${PLANET_BEND_GLSL}`;
	// Uniforms at 0 (every unwired material, every non-wrap world) keep three's own line exactly: viewMatrix ·
	// (modelMatrix · p) is not bit-identical to modelViewMatrix · p (gate 2 measured 1–2 px of 262 k).
	C.project_vertex = C.project_vertex.replace(old, `${MARK}
	if ( uCurve == 0.0 && uSquash == 0.0 ) mvPosition = modelViewMatrix * mvPosition;
	else mvPosition = viewMatrix * vec4( planetBend( ( modelMatrix * mvPosition ).xyz ), 1.0 );`);
}

/** A squash uniform that stays 0, for materials that bend but are not squashed (avatars). */
const NO_SQUASH = { value: 0 };

/**
 * Give a material the planet uniforms, after whatever onBeforeCompile it already has. `squash: false` for
 * things that are not attached to terrain (avatars), so a friend flying beside you is not drawn far below
 * you. Leaves customProgramCacheKey alone (chunk materials set their own; the GLSL is the same for all).
 */
export function wirePlanet(m: THREE.Material, opts: { squash: boolean }): void {
	const prev = m.onBeforeCompile;
	m.onBeforeCompile = (shader: Shader, renderer: THREE.WebGLRenderer) => {
		prev.call(m, shader, renderer);
		shader.uniforms.uCurve = PLANET_UNIFORMS.uCurve;
		shader.uniforms.uSquash = opts.squash ? PLANET_UNIFORMS.uSquash : NO_SQUASH;
		shader.uniforms.uSpace = PLANET_UNIFORMS.uSpace;
		shader.uniforms.uLimb = PLANET_UNIFORMS.uLimb;
	};
}

export type V3 = { x: number; y: number; z: number };

/** TS twin of planetBend, same branches. `fr` = Math.fround emulates the GPU's float32 (tests). Writes and returns `out`. */
export function bendPoint(p: V3, cam: V3, curve: number, squash: number, out: V3, fr: (n: number) => number = (n) => n): V3 {
	const hRaw = fr(p.y - SEA_Y);
	let y = fr(p.y - fr(hRaw * squash));
	if (!(curve > 0)) { out.x = p.x; out.y = y; out.z = p.z; return out; }
	const ox = fr(p.x - cam.x), oz = fr(p.z - cam.z);
	const rk = Math.max(0.05, fr(1 + fr(fr(hRaw * fr(1 - squash)) * curve)));
	const th = fr(fr(fr(Math.sqrt(fr(fr(ox * ox) + fr(oz * oz)))) * curve) / rk);
	let s: number, sinc: number;
	if (th < 0.1) {
		const x = fr(0.5 * th), x2 = fr(x * x);
		s = fr(x * fr(1 - fr(x2 / 6) + fr(fr(x2 * x2) / 120)));
		const t2 = fr(th * th);
		sinc = fr(1 - fr(t2 / 6) + fr(fr(t2 * t2) / 120));
	} else {
		s = fr(Math.sin(fr(0.5 * th)));
		sinc = fr(fr(Math.sin(th)) / th);
	}
	y = fr(y - fr(fr(fr(2 * rk) / curve) * fr(s * s)));
	out.x = fr(cam.x + fr(ox * sinc));
	out.y = y;
	out.z = fr(cam.z + fr(oz * sinc));
	return out;
}

/** Upper bound of how far the bend moves a vertex `dist` blocks (horizontally) from the camera: drop + shrink + squash of the tallest column. */
export function bendMargin(dist: number, curve: number, squash: number): number {
	const squashPart = squash * 136; // y 256 is 136 above sea
	if (!(curve > 0)) return squashPart;
	// The deepest vertex (y 0) bends most: its sphere radius is R − 120·(1 − squash). Drop ≤ d²/2r, shrink ≤ d·θ²/6.
	const rMin = Math.max(0.05 / curve, 1 / curve - 120 * (1 - squash));
	const drop = (dist * dist) / (2 * rMin);
	const shrink = dist * Math.min(1, (dist / rMin) ** 2 / 6);
	return drop + shrink + squashPart + 1;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/engine/render/planet-bend.test.ts`
Expected: PASS (8 tests). `bendMargin` was checked by probe (`c-probes/check-margin.ts`): the worst displacement/margin
ratio over camera y 130–600, d 10–260 and y 0–256 is 0.989. A margin from R alone (ignoring y 0's smaller radius)
under-bounds by up to 46 % and fails this test.

- [ ] **Step 5: Prove the instruments can go red** (each run, then reverted):
  - In `squashFor` (C1), start the ramp at `worldHeight + 2` **and** make it linear (`return 0.75 * t;`). The reach
    test fails with "expected 1.1874… to be less than 0.05". (Moving only the start keeps the smoothstep's slow
    beginning under reach and stays green: measured 0.0439. Do not use it as the red.)
  - In `PLANET_BEND_GLSL`, change `th < 0.1` to `th < 0.0`, or replace the drop line with the literal
    `cos( th )` form. The shader-text test fails. The twin cannot see the GLSL, so this is the only CI check on it.
  - Remove the `if ( uCurve == 0.0 && uSquash == 0.0 )` line from `installPlanetBend`. The install test fails.
  - In `installPlanetBend`, temporarily append to `C.common`. The fragment assertion fails.

- [ ] **Step 6: Commit**

```bash
git add src/engine/render/planet-bend.ts src/engine/render/planet-bend.test.ts
git commit -m "feat(planet): stable curvature patch, exact identity at 0, and a TS twin"
```

---

### Task C3: render space — laps and nearest images

**Files:**
- Create: `src/engine/render/render-space.ts`
- Test: `src/engine/render/render-space.test.ts`

**Interfaces:**
- Consumes: `WRAP_X`, `nearImageX(x, ref, wraps)` from A1 (`coords.ts`).
- Produces: `RENDER_SPACE` (a singleton, like `MOTION_UNIFORMS`) of class `RenderSpace` with:
  - `wraps: boolean`, `lap: number`, `camX: number`;
  - `reset(wraps: boolean): void`;
  - `track(prevX: number, nextX: number): void`;
  - `offset(): number`;
  - `renderX(gameX: number): number`;
  - `chunkX(cx: number): number`.

- [ ] **Step 1: Write the failing test** — `src/engine/render/render-space.test.ts`

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { RENDER_SPACE } from './render-space';

describe('RenderSpace', () => {
	beforeEach(() => RENDER_SPACE.reset(true));

	it('counts a lap when the player crosses the seam, so the camera never jumps', () => {
		RENDER_SPACE.track(511.5, 511.9);
		const before = 511.9 + RENDER_SPACE.offset();
		RENDER_SPACE.track(511.9, 0.1); // walked east across x = 0
		const after = 0.1 + RENDER_SPACE.offset();
		expect(RENDER_SPACE.lap).toBe(1);
		expect(Math.abs(after - before)).toBeLessThan(0.5);
		RENDER_SPACE.track(0.1, 511.8); // and back west
		expect(RENDER_SPACE.lap).toBe(0);
	});

	it('draws a game-space x at the image nearest the camera', () => {
		RENDER_SPACE.track(511.5, 511.5);
		expect(RENDER_SPACE.renderX(0)).toBe(512); // chunk 0 seen from x 511.5 is just east
		expect(RENDER_SPACE.renderX(500)).toBe(500);
		expect(RENDER_SPACE.chunkX(0)).toBe(512);
		expect(RENDER_SPACE.chunkX(31)).toBe(496);
		RENDER_SPACE.track(511.5, 0.5); // crossed: lap 1, camera render x 512.5
		expect(RENDER_SPACE.renderX(0)).toBe(512);
		expect(RENDER_SPACE.renderX(511)).toBe(511);
	});

	it('is the identity on a non-wrap world, even across a 300-block teleport', () => {
		RENDER_SPACE.reset(false);
		RENDER_SPACE.track(400, 100);
		expect(RENDER_SPACE.lap).toBe(0);
		expect(RENDER_SPACE.offset()).toBe(0);
		expect(RENDER_SPACE.renderX(0)).toBe(0);
		expect(RENDER_SPACE.chunkX(31)).toBe(496);
	});
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/engine/render/render-space.test.ts`
Expected: FAIL, `Failed to resolve import "./render-space"`.

- [ ] **Step 3: Implement** — `src/engine/render/render-space.ts`

```ts
import { WRAP_X, nearImageX } from '../world/coords';

/**
 * Render space (spec §C1): the renderer's continuous, unwrapped x. The player's x is canonical (0..512) and wraps at
 * the seam; the camera's render x is that plus 512 × lap, and the lap changes as the player crosses, so the camera
 * never jumps and clouds never pop. Everything placed in the world is drawn at its image nearest the camera.
 * On a non-wrap world it is the identity.
 */
export class RenderSpace {
	wraps = false;
	lap = 0;
	/** The camera's render x, as of the last track(). */
	camX = 0;

	/** A new world: no laps yet. */
	reset(wraps: boolean): void {
		this.wraps = wraps;
		this.lap = 0;
		this.camX = 0;
	}

	/** After the player's canonical x went from `prevX` to `nextX` in one tick: a jump of more than half the world is a seam crossing. */
	track(prevX: number, nextX: number): void {
		if (this.wraps) {
			const d = nextX - prevX;
			if (d < -WRAP_X / 2) this.lap++;
			else if (d > WRAP_X / 2) this.lap--;
		}
		this.camX = nextX + this.offset();
	}

	offset(): number {
		return this.lap * WRAP_X;
	}

	/** Where a game-space x is drawn: its image closest to the camera. */
	renderX(gameX: number): number {
		return nearImageX(gameX, this.camX, this.wraps); // A1: x + WRAP_X · round((ref − x) / WRAP_X), exact
	}

	/** Render x of chunk `cx`'s west edge, the image chosen by the chunk's centre. */
	chunkX(cx: number): number {
		return this.renderX(cx * 16 + 8) - 8;
	}
}

/** The one render space (the renderer, the overlays and the loop share it, like MOTION_UNIFORMS). */
export const RENDER_SPACE = new RenderSpace();
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/engine/render/render-space.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Prove it can go red.** Make `track` ignore crossings (comment out the two lap lines). The first test
  fails with a ~511-block camera jump. Revert.

- [ ] **Step 6: Commit**

```bash
git add src/engine/render/render-space.ts src/engine/render/render-space.test.ts
git commit -m "feat(planet): render space — laps and nearest images across the seam"
```

---

### Task C4: sky to space, clouds bent

**Files:**
- Modify: `src/engine/render/sky.ts` (`SKY_GLSL`, `SkyDome` constructor)
- Modify: `src/engine/render/clouds.ts` (export `CLOUD_SHADOW_GLSL`; `Clouds` vertex shader and uniforms)
- Test: `src/engine/render/sky.test.ts`, `src/engine/render/clouds.test.ts` (add cases)

**Interfaces:**
- Consumes: `PLANET_UNIFORMS`, `PLANET_BEND_GLSL` (C2).
- Produces: `SKY_GLSL` now declares `uniform float uSpace; uniform float uLimb;` and fades to space. `clouds.ts`
  exports `CLOUD_SHADOW_GLSL`, which far land uses in C6.

- [ ] **Step 1: Write the failing tests** (append to the existing files)

`src/engine/render/sky.test.ts`:

```ts
import { SKY_GLSL, SkyDome } from './sky';
import { PLANET_UNIFORMS } from './planet-bend';
import * as THREE from 'three';

describe('space (planet worlds)', () => {
	it('skyColor fades to space with uSpace and keeps today’s sky at 0', () => {
		expect(SKY_GLSL).toContain('uniform float uSpace;');
		expect(SKY_GLSL).toContain('uniform float uLimb;');
		expect(SKY_GLSL).toMatch(/if \( uSpace > 0\.0 \)/);
	});

	it('the dome shares the planet uniforms', () => {
		const dome = new SkyDome(new THREE.Scene());
		const u = (dome.mesh.material as THREE.ShaderMaterial).uniforms;
		expect(u.uSpace).toBe(PLANET_UNIFORMS.uSpace);
		expect(u.uLimb).toBe(PLANET_UNIFORMS.uLimb);
	});
});
```

`src/engine/render/clouds.test.ts`:

```ts
import { CLOUD_SHADOW_GLSL, Clouds } from './clouds';
import { PLANET_UNIFORMS } from './planet-bend';
import * as THREE from 'three';

describe('clouds on a planet', () => {
	it('bend and squash like terrain, and fade to the space sky', () => {
		const c = new Clouds(new THREE.Scene());
		const m = c.mesh.material as THREE.ShaderMaterial;
		expect(m.vertexShader).toContain('planetBend(');
		expect(m.uniforms.uCurve).toBe(PLANET_UNIFORMS.uCurve);
		expect(m.uniforms.uSquash).toBe(PLANET_UNIFORMS.uSquash);
		expect(m.uniforms.uSpace).toBe(PLANET_UNIFORMS.uSpace);
		expect(CLOUD_SHADOW_GLSL).toContain('float cloudShadow( vec3 p )');
	});
});
```

(Merge the imports with the ones the files already have; do not duplicate `describe`/`it`/`expect` imports.)

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/engine/render/sky.test.ts src/engine/render/clouds.test.ts`
Expected: FAIL. `SKY_GLSL` has no `uSpace`, `CLOUD_SHADOW_GLSL` is not exported, and the clouds have no
`planetBend`.

- [ ] **Step 3: Implement**

In `sky.ts`, add the space colours after `SKY_SUN_GLOW`:

```ts
/** Space (planet worlds, spec §C3): deep purple overhead, lighter at the horizon, and a pale blue atmosphere at the planet's rim. */
export const SPACE_ZENITH = 0x0e0b2e;
export const SPACE_HORIZON = 0x2c2468;
export const SPACE_ATMOSPHERE = 0x8fc4ff;
```

Replace `SKY_GLSL` with this text. The body is unchanged up to the final return, plus the uniforms and the space
block:

```ts
export const SKY_GLSL = /* glsl */ `
uniform float uSpace;
uniform float uLimb;
vec3 skyColor( vec3 dir ) {
	const vec3 SKY_SUN = vec3( ${sun.x}, ${sun.y}, ${sun.z} );
	const vec2 SKY_SUN_FLAT = vec2( ${sunFlat.x}, ${sunFlat.y} );
	float up = clamp( dir.y, 0.0, 1.0 );
	vec3 col = mix( ${hex(SKY_HORIZON)}, ${hex(SKY_ZENITH)}, pow( up, 0.6 ) );
	// Warm haze low in the sky on the sun's side of the horizon.
	float side = max( dot( normalize( dir.xz + vec2( 1e-5 ) ), SKY_SUN_FLAT ), 0.0 );
	col = mix( col, ${hex(SKY_SUN_HAZE)}, 0.5 * pow( side, 3.0 ) * pow( 1.0 - up, 2.5 ) );
	// Space (planet worlds): purple above, a pale atmosphere band hugging the planet's rim (uLimb from straight down).
	// 0 for every material not wired to the planet uniforms, and on every non-wrap world: today's sky.
	if ( uSpace > 0.0 ) {
		float fromDown = acos( clamp( -dir.y, -1.0, 1.0 ) );
		vec3 space = mix( ${hex(SPACE_HORIZON)}, ${hex(SPACE_ZENITH)}, pow( up, 0.5 ) );
		space = mix( space, ${hex(SPACE_ATMOSPHERE)}, smoothstep( uLimb + 0.22, uLimb, fromDown ) );
		col = mix( col, space, uSpace );
	}
	// Broad glow around the sun itself (the Sun quad draws the disc).
	float toSun = max( dot( dir, SKY_SUN ), 0.0 );
	col += ${hex(SKY_SUN_GLOW)} * ( 0.35 * pow( toSun, 12.0 ) );
	return min( col, vec3( 1.0 ) );
}
`;
```

In `SkyDome`'s constructor, give the material the shared uniforms:

```ts
		const material = new THREE.ShaderMaterial({
			uniforms: { uSpace: PLANET_UNIFORMS.uSpace, uLimb: PLANET_UNIFORMS.uLimb },
			vertexShader: /* glsl */ `
```

Add `import { PLANET_UNIFORMS } from './planet-bend';` at the top of `sky.ts`. `installSkyFog` already puts
`SKY_GLSL` into `fog_pars_fragment`, so every fogged material declares `uSpace`/`uLimb`. Wired materials receive them
(`wirePlanet`); unwired ones read 0 and keep today's fog colour.

In `clouds.ts`:
- change `const CLOUD_SHADOW_GLSL = ` to `export const CLOUD_SHADOW_GLSL = `;
- add `import { PLANET_BEND_GLSL, PLANET_UNIFORMS } from './planet-bend';`;
- replace the material's `uniforms` and `vertexShader`:

```ts
		this.material = new THREE.ShaderMaterial({
			uniforms: {
				cloudFadeEnd: { value: VIEW_CELLS * CLOUD_CELL },
				uCurve: PLANET_UNIFORMS.uCurve,
				uSquash: PLANET_UNIFORMS.uSquash,
				uSpace: PLANET_UNIFORMS.uSpace,
				uLimb: PLANET_UNIFORMS.uLimb,
			},
			vertexShader: /* glsl */ `
				attribute vec3 tint;
				varying vec3 vTint;
				varying vec3 vWorld;
				${PLANET_BEND_GLSL}
				void main() {
					vTint = tint;
					vec4 w = modelMatrix * vec4( position, 1.0 );
					vWorld = w.xyz;
					gl_Position = projectionMatrix * viewMatrix * vec4( planetBend( w.xyz ), 1.0 );
				}`,
```

The fragment shader is unchanged. `vWorld` stays unbent, so the fade still measures true distance. Its `SKY_GLSL`
now declares `uSpace`/`uLimb`, which the uniforms above feed.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/engine/render/sky.test.ts src/engine/render/clouds.test.ts src/engine/render/radial-fog.test.ts`
Expected: PASS. If an existing assertion pins the exact old `SKY_GLSL` text, update it to the new text (the
behaviour at `uSpace = 0` is identical by construction).

- [ ] **Step 5: Commit**

```bash
git add src/engine/render/sky.ts src/engine/render/clouds.ts src/engine/render/sky.test.ts src/engine/render/clouds.test.ts
git commit -m "feat(planet): sky fades to space with an atmosphere rim; clouds bend with the terrain"
```

---

### Task C5: the world map (estimate in a worker, live patches)

**Files:**
- Create: `src/engine/world/world-map.ts`
- Create: `src/engine/world/world-map.worker.ts`
- Test: `src/engine/world/world-map.test.ts`

**Interfaces:**
- Consumes:
  - G2: `columnFor(gen: 3 | 4, seed, wx, wz): Col` from `src/engine/world/v3/columns.ts`.
  - Existing: `isBeach`, `snowLine`, `SEA`, `BIOME`, `type Col` (columns.ts); `V3` (v3/blocks.ts); `AIR`
    (blocks.data).
- Produces:
  - Types and constants: `MAP_SIZE = 512`, `type WorldMapData = { rgba: Uint8Array; rev: Uint32Array }`.
  - Functions: `emptyMap()`, `estimateTop(c: Col)`, `buildEstimate(seed, table, col)`,
    `patchChunk(m, chunk, table): boolean`, `raiseCell(m, x, y, z, id, table): boolean` (multiplayer overlay cells;
    a placed block at or above the top raises the column, a removal never lowers it).
  - Worker message protocol:
    - in: `{ token: number; seed: number; gen: 3 | 4; table: Uint8Array }`;
    - out: `{ token: number; rgba: Uint8Array }` (buffer transferred).
  - The map's `rev` is indexed `cx * 32 + cz`, the same as `chunkIndex`.

- [ ] **Step 1: Write the failing test** — `src/engine/world/world-map.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { buildEstimate, emptyMap, patchChunk, raiseCell, MAP_SIZE } from './world-map';
import { Chunk } from './chunk';
import { generateChunk } from './generation';
import { BLOCKS, BLOCK_BY_NAME } from '../../data/blocks.data';
import { column, columnFor } from './v3/columns';

// A colour table where every id is distinct in its red channel (id & 255) — enough to read ids back.
const table = new Uint8Array(BLOCKS.length * 3);
for (let id = 0; id < BLOCKS.length; id++) { table[id * 3] = id & 255; table[id * 3 + 1] = (id >> 8) & 255; table[id * 3 + 2] = 7; }
const texelY = (m: { rgba: Uint8Array }, x: number, z: number) => m.rgba[(z * MAP_SIZE + x) * 4 + 3];

describe('world map', () => {
	it('the column estimate is within ~2 blocks of the real top on average (seed 3)', { timeout: 30_000 }, () => {
		const m = buildEstimate(3, table, (s, x, z) => columnFor(3, s, x, z));
		let n = 0, sum = 0;
		for (const [cx, cz] of [[16, 16], [10, 20], [20, 10], [5, 5], [25, 25], [12, 12], [18, 22], [22, 18]]) {
			const est = m.rgba.slice();
			const c = new Chunk(cx, cz, 256);
			generateChunk(c, 3, 3);
			patchChunk(m, c, table);
			for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
				const o = ((cz * 16 + lz) * MAP_SIZE + cx * 16 + lx) * 4;
				sum += Math.abs(est[o + 3] - m.rgba[o + 3]);
				n++;
			}
		}
		expect(sum / n).toBeLessThan(3); // measured 1.87
	});

	it('a patch writes the real top block and bumps the tile rev only when a texel changed', () => {
		const m = emptyMap();
		const c = new Chunk(4, 7, 256);
		const stone = BLOCK_BY_NAME['stone'].id;
		for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) for (let y = 0; y <= 130; y++) c.blocks[y * 256 + lz * 16 + lx] = stone;
		c.blocks[200 * 256 + 3 * 16 + 5] = stone; // a pillar top at (5, 200, 3)
		expect(patchChunk(m, c, table)).toBe(true);
		expect(m.rev[4 * 32 + 7]).toBe(1);
		expect(texelY(m, 4 * 16 + 5, 7 * 16 + 3)).toBe(200);
		expect(texelY(m, 4 * 16, 7 * 16)).toBe(130);
		expect(m.rgba[((7 * 16) * MAP_SIZE + 4 * 16) * 4]).toBe(stone & 255);
		expect(patchChunk(m, c, table)).toBe(false);
		expect(m.rev[4 * 32 + 7]).toBe(1);
	});

	it('an overlay cell raises a column (a friend’s build) but never lowers it', () => {
		const m = emptyMap();
		const stone = BLOCK_BY_NAME['stone'].id;
		m.rgba[(100 * MAP_SIZE + 90) * 4 + 3] = 130;
		expect(raiseCell(m, 90, 170, 100, stone, table)).toBe(true);
		expect(texelY(m, 90, 100)).toBe(170);
		expect(m.rev[(90 >> 4) * 32 + (100 >> 4)]).toBe(1);
		expect(raiseCell(m, 90, 150, 100, stone, table)).toBe(false); // below the top: no change
		expect(raiseCell(m, 90, 180, 100, 0, table)).toBe(false); // AIR (a removal) never lowers or raises
		expect(texelY(m, 90, 100)).toBe(170);
	});

	it('a v4 map shows open sea at the seam where v3 has land (seed 102, z 429)', { timeout: 30_000 }, () => {
		// gate 1 (rigour B1): seed 102 has land at x = 0, z = 429 (h 140) under v3.
		expect(column(102, 0, 429).h).toBeGreaterThanOrEqual(120);
		const m4 = buildEstimate(102, table, (s, x, z) => columnFor(4, s, x, z));
		const water = BLOCK_BY_NAME['water'].id, ice = BLOCK_BY_NAME['ice'].id;
		for (const x of [0, 1, 2, 3, 508, 509, 510, 511]) {
			const id = m4.rgba[(429 * MAP_SIZE + x) * 4] | (m4.rgba[(429 * MAP_SIZE + x) * 4 + 1] << 8);
			expect([water, ice]).toContain(id);
		}
	});
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/engine/world/world-map.test.ts`
Expected: FAIL, `Failed to resolve import "./world-map"`. The third case also needs G2's `columnFor`. If G2 has not
landed, this task waits for it.

- [ ] **Step 3: Implement** — `src/engine/world/world-map.ts`

```ts
// The world map (spec §C3): per column, the top block's colour and height, for the far land and the globe.
// Pure: no three, no DOM. The whole-world estimate is built in world-map.worker.ts; loaded chunks patch it.
import { isBeach, snowLine, SEA, BIOME, type Col } from './v3/columns';
import { V3 } from './v3/blocks';
import { AIR } from '../../data/blocks.data';
import type { Chunk } from './chunk';

export const MAP_SIZE = 512;
/** rgba: per column (row-major, z * 512 + x) the top block's sRGB colour and its y. rev: per chunk tile (cx * 32 + cz), bumped on change. */
export type WorldMapData = { rgba: Uint8Array; rev: Uint32Array };

export function emptyMap(): WorldMapData {
	return { rgba: new Uint8Array(MAP_SIZE * MAP_SIZE * 4), rev: new Uint32Array(32 * 32) };
}

/** The top block a column will have, from the 2-D column stack alone: the surface rules' precedence, trees as a leaf canopy. */
export function estimateTop(c: Col): { id: number; y: number } {
	if (c.h < SEA) return { id: c.land === BIOME.snowy ? V3.ice : V3.water, y: SEA };
	if (isBeach(c) || c.river > 0.6) return { id: c.land === BIOME.snowy || c.land === BIOME.taiga ? V3.gravel : V3.sand, y: c.h };
	if (c.land !== BIOME.snowy && c.h >= snowLine(c)) return { id: V3.snow_block, y: c.h };
	if (c.amp > 8) return { id: V3.stone, y: c.h };
	switch (c.land) {
		case BIOME.snowy: return { id: V3.snow_block, y: c.h };
		case BIOME.desert: return { id: V3.sand, y: c.h };
		case BIOME.badlands: return { id: c.h <= SEA + 8 ? V3.red_sand : V3.terracotta, y: c.h };
		case BIOME.forest: return { id: V3.oak_leaves, y: c.h + 5 };
		case BIOME.cherry: return { id: V3.cherry_leaves, y: c.h + 5 };
		case BIOME.taiga: return { id: V3.spruce_leaves, y: c.h + 6 };
		default: return { id: V3.grass_block, y: c.h };
	}
}

function put(m: WorldMapData, x: number, z: number, id: number, y: number, table: Uint8Array): void {
	const o = (z * MAP_SIZE + x) * 4;
	m.rgba[o] = table[id * 3];
	m.rgba[o + 1] = table[id * 3 + 1];
	m.rgba[o + 2] = table[id * 3 + 2];
	m.rgba[o + 3] = Math.max(0, Math.min(255, y));
}

/** The whole map from the column function (~1 µs a column; the worker runs it). `table`: buildColorTable's [r, g, b] per id. */
export function buildEstimate(seed: number, table: Uint8Array, col: (seed: number, wx: number, wz: number) => Col): WorldMapData {
	const m = emptyMap();
	for (let z = 0; z < MAP_SIZE; z++) for (let x = 0; x < MAP_SIZE; x++) {
		const t = estimateTop(col(seed, x, z));
		put(m, x, z, t.id, t.y, table);
	}
	return m;
}

/** Writes a chunk's 256 columns from its real blocks (what Noah built shows on the globe). True, and the tile's rev bumped, when a texel changed. */
export function patchChunk(m: WorldMapData, chunk: Chunk, table: Uint8Array): boolean {
	let changed = false;
	const bx = chunk.cx * 16, bz = chunk.cz * 16;
	for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
		let y = chunk.height - 1;
		while (y > 0 && chunk.get(lx, y, lz) === AIR) y--;
		const id = chunk.get(lx, y, lz);
		const o = ((bz + lz) * MAP_SIZE + bx + lx) * 4;
		const r = table[id * 3], g = table[id * 3 + 1], b = table[id * 3 + 2];
		if (m.rgba[o] !== r || m.rgba[o + 1] !== g || m.rgba[o + 2] !== b || m.rgba[o + 3] !== y) {
			m.rgba[o] = r;
			m.rgba[o + 1] = g;
			m.rgba[o + 2] = b;
			m.rgba[o + 3] = y;
			changed = true;
		}
	}
	if (changed) m.rev[chunk.cx * 32 + chunk.cz]++;
	return changed;
}

/**
 * Multiplayer: an edited cell from the server's overlay, for a chunk that is not generated yet. A block placed at or
 * above the column's current top raises it, so a friend's house shows from orbit; a removed block cannot lower an
 * estimate (that waits for the real chunk). True, and the tile's rev bumped, when the texel changed.
 */
export function raiseCell(m: WorldMapData, x: number, y: number, z: number, id: number, table: Uint8Array): boolean {
	if (id === AIR || x < 0 || x >= MAP_SIZE || z < 0 || z >= MAP_SIZE) return false;
	const o = (z * MAP_SIZE + x) * 4;
	if (y < m.rgba[o + 3]) return false;
	put(m, x, z, id, y, table);
	m.rev[(x >> 4) * 32 + (z >> 4)]++;
	return true;
}
```

`src/engine/world/world-map.worker.ts`:

```ts
// Builds the whole-world map estimate off the main thread (spec §C3). One message in, one out (buffer transferred).
import { buildEstimate } from './world-map';
import { columnFor } from './v3/columns';

type In = { token: number; seed: number; gen: 3 | 4; table: Uint8Array };

self.onmessage = (e: MessageEvent<In>) => {
	const { token, seed, gen, table } = e.data;
	const m = buildEstimate(seed, table, (s, x, z) => columnFor(gen, s, x, z));
	(self as unknown as Worker).postMessage({ token, rgba: m.rgba }, [m.rgba.buffer]);
};
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/engine/world/world-map.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Prove the seam case can go red.** Build the v4 map with `column` (v3) in place of `columnFor(4, …)`.
  The seam assertion fails at x = 0 (land): "expected [ 17, 174 ] to include 316" (water/ice ids vs grass). Revert.

- [ ] **Step 6: Commit**

```bash
git add src/engine/world/world-map.ts src/engine/world/world-map.worker.ts src/engine/world/world-map.test.ts
git commit -m "feat(planet): world map — column estimate in a worker, real tops patched in"
```

---

### Task C6: far land — tiles, selection, and the three.js layer

**Files:**
- Create: `src/engine/render/far-land-tiles.ts` (pure)
- Create: `src/engine/render/far-land.ts` (three)
- Test: `src/engine/render/far-land-tiles.test.ts`, `src/engine/render/far-land.test.ts`

**Interfaces:**
- Consumes:
  - `WorldMapData`, `MAP_SIZE`, `emptyMap`, `patchChunk`, `buildEstimate`, `raiseCell` (C5);
  - `ChunkOverlay` (`cellsIn`, `get`; overlay.ts);
  - `SEA_Y`, `FLATTEN_FROM`, `FLATTEN_TO`, `curveFor`, `squashFor`, `radiusFor` (C1);
  - `bendPoint`, `wirePlanet`, `PLANET_UNIFORMS` (C2);
  - `CLOUD_UNIFORMS`, `CLOUD_SHADOW_GLSL` (C4);
  - `gradeFragment` (sky.ts);
  - `columnFor` (G2).
- Produces:
  - `far-land-tiles.ts`: `SKIRT`, `ICE_Y`, `DISC = 248`, `type TileGeometry`, `buildTile(m, tx, tz, step)`,
    `lodFor(dist)`, `type TilePick = { tx: number; tz: number; ox: number; step: 2 | 4 | 8 }`,
    `selectTiles(camX, camY, camZ, isMounted): TilePick[]`.
  - `far-land.ts`:
    - `type FarLandEdits = { chunks?: Iterable<Chunk>; cells?: Array<[number, number, number, number]> }`;
    - `overlayEditCells(o: ChunkOverlay | null): Array<[x, y, z, id]>`;
    - `class FarLand` with:
      - `readonly group: THREE.Group`, `readonly material: THREE.MeshBasicMaterial`;
      - `setWorld(w: { seed: number; gen: 3 | 4 } | null, table: Uint8Array, edits?: FarLandEdits): void`;
      - `setSeaColor(rgbSrgb: [number, number, number]): void`;
      - `patch(chunk: Chunk): void`;
      - `update(cam: THREE.Vector3, isMounted: (i: number) => boolean, mountedVersion: number, visible: boolean, iceOn = true): void`
        (`iceOn` false: the "See far away" switch is off, so nothing at all is drawn, ice included).
        `visible` = the fog has opened up. The ice shelf beyond the z walls is drawn whatever `visible` says.
      - `stats(): { tiles: number; iceTiles: number; triangles: number; ready: boolean }`;
      - `get mapData(): WorldMapData` (test seam).

- [ ] **Step 1: Write the failing test** — `src/engine/render/far-land-tiles.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { DISC, ICE_Y, SKIRT, buildTile, lodFor, selectTiles } from './far-land-tiles';
import { buildEstimate, emptyMap, MAP_SIZE } from '../world/world-map';
import { columnFor } from '../world/v3/columns';
import { BLOCKS } from '../../data/blocks.data';
import { bendPoint } from './planet-bend';
import { FLATTEN_FROM, FLATTEN_TO, curveFor, radiusFor, squashFor } from '../world/planet-view';

const table = new Uint8Array(BLOCKS.length * 3).fill(100);
const flatMap = (y: number) => { const m = emptyMap(); for (let i = 0; i < MAP_SIZE * MAP_SIZE; i++) m.rgba[i * 4 + 3] = y; return m; };
const ringMounted = (pcx: number, pcz: number, r: number) => (i: number) => {
	const cx = Math.floor(i / 32), cz = i % 32;
	const dx = Math.min(Math.abs(cx - pcx), 32 - Math.abs(cx - pcx));
	return dx <= r && Math.abs(cz - pcz) <= r;
};

describe('far-land tiles', () => {
	it('a flat tile (open sea) is one top quad and four deep skirts', () => {
		const g = buildTile(flatMap(120), 3, 5, 2);
		expect(g.indices.length / 3).toBe(2 + 4 * 2);
		let minY = Infinity;
		for (let i = 1; i < g.positions.length; i += 3) minY = Math.min(minY, g.positions[i]);
		expect(minY).toBe(121 - SKIRT);
	});

	it('tiles beyond the z walls are the ice shelf, a few blocks above sea', () => {
		const g = buildTile(flatMap(120), 3, -1, 4);
		let maxY = -Infinity;
		for (let i = 1; i < g.positions.length; i += 3) maxY = Math.max(maxY, g.positions[i]);
		expect(maxY).toBe(ICE_Y + 1);
	});

	it('selection: every tile inside the disc, at one image only, never under a mounted chunk', () => {
		for (const cam of [[511.5, 140, 256], [0.5, 600, 256], [256, 300, 2]] as const) {
			const pcx = Math.floor(((cam[0] % 512) + 512) % 512 / 16), pcz = Math.floor(cam[2] / 16);
			const mounted = ringMounted(pcx, pcz, 6);
			const picks = selectTiles(cam[0], cam[1], cam[2], mounted);
			const seen = new Set<string>();
			for (const p of picks) {
				const key = `${p.tx},${p.tz}`;
				expect(seen.has(key)).toBe(false); // never two images of one tile
				seen.add(key);
				expect(Math.hypot(p.ox + 8 - cam[0], p.tz * 16 + 8 - cam[2])).toBeLessThanOrEqual(DISC);
				expect(p.tx).toBeGreaterThanOrEqual(0);
				expect(p.tx).toBeLessThan(32);
				if (p.tz >= 0 && p.tz < 32) expect(mounted(p.tx * 32 + p.tz)).toBe(false);
			}
		}
	});

	it('looking out from z = 2 the ice shelf is selected', () => {
		const picks = selectTiles(256, 140, 2, () => false);
		expect(picks.some((p) => p.tz < 0)).toBe(true);
	});

	it('stays under 100 k triangles at every height on a real map (seed 3)', { timeout: 30_000 }, () => {
		const m = buildEstimate(3, table, (s, x, z) => columnFor(3, s, x, z));
		for (const y of [141.6, 201.6, 257.6, 601.6]) {
			const picks = selectTiles(300, y, 280, ringMounted(18, 17, 6));
			let tris = 0;
			for (const p of picks) tris += buildTile(m, p.tx, p.tz, p.step).indices.length / 3;
			expect(tris).toBeLessThan(100_000); // measured 74.7 k at y 140, 15.6 k at y 600
		}
	});

	it('LOD by distance', () => {
		expect(lodFor(100)).toBe(2);
		expect(lodFor(200)).toBe(4);
		expect(lodFor(500)).toBe(8);
	});

	it('the disc edge never shows above the limb: flattened heights at arc ≥ 240 are behind the planet (camera y 130–600)', () => {
		const flat = (d: number) => { const t = Math.min(1, Math.max(0, (d - FLATTEN_FROM) / (FLATTEN_TO - FLATTEN_FROM))); return t * t * (3 - 2 * t); };
		const hidden = (C: { x: number; y: number; z: number }, Q: { x: number; y: number; z: number }, R: number, sq: number) => {
			const cy = 120 - R, rad = R + (1 - sq) - 1e-6;
			const dx = Q.x - C.x, dy = Q.y - C.y, dz = Q.z - C.z, L = Math.hypot(dx, dy, dz);
			const uy = dy / L, oy = C.y - cy;
			const b = oy * uy, c = oy * oy - rad * rad, disc = b * b - c;
			if (disc < 0) return false;
			const t = -b - Math.sqrt(disc);
			return t > 0 && t < L - 1e-3;
		};
		let visible = 0;
		for (let ey = 130; ey <= 601; ey += 5) {
			const k = curveFor(ey - 120), R = radiusFor(ey - 120), sq = squashFor(ey, 256), C = { x: 0, y: ey, z: 0 };
			for (let d = 240; d <= 256; d++) for (const raw of [121, 140, 200, 256]) {
				const y = raw + (121 - raw) * flat(d);
				if (!hidden(C, bendPoint({ x: d, y, z: 0 }, C, k, sq, { x: 0, y: 0, z: 0 }), R, sq)) visible++;
			}
		}
		expect(visible).toBe(0); // without flattening: 4845 visible (c-probes/check-edge.ts)
	});
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/engine/render/far-land-tiles.test.ts`
Expected: FAIL, `Failed to resolve import "./far-land-tiles"`.

- [ ] **Step 3: Implement** — `src/engine/render/far-land-tiles.ts`

```ts
// Far land (spec §C3), pure part: chunk-sized tiles built from the world map, and which tiles to draw.
import { MAP_SIZE, type WorldMapData } from '../world/world-map';
import { SEA_Y } from '../world/planet-view';

/** Ice shelf beyond the z walls (picture only): a few blocks above sea, starting right at the wall. */
export const ICE_Y = SEA_Y + 3;
const ICE_RGB = [222, 238, 250] as const;
/** Skirts hang this far below a tile's edge cells, so a real chunk beside a lower or higher tile never shows a slit. */
export const SKIRT = 48;
/** Tiles are drawn out to this horizontal distance (< 256: one image per column). */
export const DISC = 248;

export type TileGeometry = { positions: Float32Array; colors: Float32Array; indices: Uint32Array };

/** sRGB byte → linear, for the vertex colours (the renderer outputs sRGB like the atlas-mapped chunks). */
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
	const c = i / 255;
	return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

type Cell = { y: number; r: number; g: number; b: number };

/** Cell (i, j) at step s: the highest column of its s × s square and that column's colour; the ice shelf outside 0 ≤ tz < 32. */
function cell(m: WorldMapData, tx: number, tz: number, s: number, i: number, j: number): Cell {
	if (tz < 0 || tz >= 32) return { y: ICE_Y, r: ICE_RGB[0], g: ICE_RGB[1], b: ICE_RGB[2] };
	let best = -1, bo = 0;
	for (let dz = 0; dz < s; dz++) for (let dx = 0; dx < s; dx++) {
		const o = ((tz * 16 + j * s + dz) * MAP_SIZE + tx * 16 + i * s + dx) * 4;
		if (m.rgba[o + 3] > best) { best = m.rgba[o + 3]; bo = o; }
	}
	return { y: best, r: m.rgba[bo], g: m.rgba[bo + 1], b: m.rgba[bo + 2] };
}

/**
 * One chunk tile in tile-local x/z (0..16) and world y: a block-top quad per cell, a wall wherever the next cell is
 * lower, a SKIRT-deep skirt round the tile. All cells one height and colour (open sea, ice shelf): one quad + 4 skirts.
 * `tx` is canonical (0..31); `tz` may be outside 0..31 (the ice shelf).
 */
export function buildTile(m: WorldMapData, tx: number, tz: number, s: 2 | 4 | 8): TileGeometry {
	const n = 16 / s;
	const cells: Cell[] = [];
	for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) cells.push(cell(m, tx, tz, s, i, j));
	const c0 = cells[0];
	const flat = cells.every((c) => c.y === c0.y && c.r === c0.r && c.g === c0.g && c.b === c0.b);
	const g = flat ? 1 : n, size = flat ? 16 : s;
	const at = (i: number, j: number) => (flat ? c0 : cells[j * n + i]);
	const pos: number[] = [], col: number[] = [], idx: number[] = [];
	const quad = (a: number[], b: number[], c: number[], d: number[], k: Cell, shade: number) => {
		const v = pos.length / 3;
		pos.push(...a, ...b, ...c, ...d);
		for (let q = 0; q < 4; q++) col.push(LINEAR[k.r] * shade, LINEAR[k.g] * shade, LINEAR[k.b] * shade);
		idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
	};
	for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) {
		const c = at(i, j), x0 = i * size, x1 = x0 + size, z0 = j * size, z1 = z0 + size, top = c.y + 1;
		quad([x0, top, z0], [x0, top, z1], [x1, top, z1], [x1, top, z0], c, 1); // top, CCW from +y
		const w = i > 0 ? at(i - 1, j).y + 1 : top - SKIRT;
		if (w < top) quad([x0, top, z0], [x0, w, z0], [x0, w, z1], [x0, top, z1], c, 0.8);
		const e = i < g - 1 ? at(i + 1, j).y + 1 : top - SKIRT;
		if (e < top) quad([x1, top, z1], [x1, e, z1], [x1, e, z0], [x1, top, z0], c, 0.8);
		const nn = j > 0 ? at(i, j - 1).y + 1 : top - SKIRT;
		if (nn < top) quad([x1, top, z0], [x1, nn, z0], [x0, nn, z0], [x0, top, z0], c, 0.7);
		const ss = j < g - 1 ? at(i, j + 1).y + 1 : top - SKIRT;
		if (ss < top) quad([x0, top, z1], [x0, ss, z1], [x1, ss, z1], [x1, top, z1], c, 0.7);
	}
	return { positions: new Float32Array(pos), colors: new Float32Array(col), indices: new Uint32Array(idx) };
}

/** LOD step for a tile `dist` blocks (3-D) from the camera. */
export function lodFor(dist: number): 2 | 4 | 8 {
	return dist < 160 ? 2 : dist < 320 ? 4 : 8;
}

export type TilePick = { tx: number; tz: number; ox: number; step: 2 | 4 | 8 };

/**
 * The tiles to draw around a camera at render x `camX`: chunk columns −16..16 from the camera's (render) chunk, z rows
 * −16..47 (the ice shelf reaches 256 past each wall), centre within DISC, not under a mounted chunk. `ox` is the
 * tile's render-space west edge (the image within the disc; two images of a column are ≥ 512 apart, so at most one is).
 */
export function selectTiles(camX: number, camY: number, camZ: number, isMounted: (chunkIndex: number) => boolean): TilePick[] {
	const out: TilePick[] = [];
	const pcx = Math.floor(camX / 16);
	for (let tz = -16; tz < 48; tz++) for (let k = -16; k <= 16; k++) {
		const rcx = pcx + k;
		const ox = rcx * 16;
		const dist = Math.hypot(ox + 8 - camX, tz * 16 + 8 - camZ);
		if (dist > DISC) continue;
		const tx = ((rcx % 32) + 32) % 32;
		if (tz >= 0 && tz < 32 && isMounted(tx * 32 + tz)) continue;
		out.push({ tx, tz, ox, step: lodFor(Math.hypot(dist, camY - 130)) });
	}
	return out;
}
```

`src/engine/render/far-land.ts`:

```ts
import * as THREE from 'three';
import type { Chunk } from '../world/chunk';
import type { ChunkOverlay } from '../world/overlay';
import { buildEstimate, emptyMap, patchChunk, raiseCell, type WorldMapData } from '../world/world-map';
import { columnFor } from '../world/v3/columns';
import { FLATTEN_FROM, FLATTEN_TO, SEA_Y } from '../world/planet-view';
import { buildTile, selectTiles, type TileGeometry, type TilePick } from './far-land-tiles';
import { wirePlanet } from './planet-bend';
import { CLOUD_SHADOW_GLSL, CLOUD_UNIFORMS } from './clouds';
import { gradeFragment } from './sky';

/** Regions group 4 × 4 tiles into one mesh (≈ 60 draw calls for the whole disc). */
const REGION = 4;
/** Region rebuilds per frame: the newly mounted/unmounted area first, then the rest. */
const REBUILDS_PER_FRAME = 4;

type Region = { mesh: THREE.Mesh; sig: string };

/** What a world already holds when it starts: solo's saved edited chunks, multiplayer's overlay cells [x, y, z, id]. */
export type FarLandEdits = { chunks?: Iterable<Chunk>; cells?: Array<[number, number, number, number]> };

/** Every edited cell of a multiplayer overlay, [x, y, z, id] (main passes these to setPlanetWorld). */
export function overlayEditCells(o: ChunkOverlay | null): Array<[number, number, number, number]> {
	const out: Array<[number, number, number, number]> = [];
	if (!o) return out;
	for (let cx = 0; cx < 32; cx++) for (let cz = 0; cz < 32; cz++) {
		for (const [x, y, z] of o.cellsIn(cx, cz)) out.push([x, y, z, o.get(x, y, z)![0]]);
	}
	return out;
}

/**
 * Far land (spec §C3): the world beyond the meshed chunks, built from the world map as blocky column tops with
 * skirts, bent with the terrain, flattened to the sea top toward the disc edge (so the edge stays behind the limb),
 * with cloud shadows. Never drawn under a mounted chunk. Built only on wrap worlds; invisible while the fog is inside
 * the mesh ring (ground level), so walking pays nothing.
 */
export class FarLand {
	readonly group = new THREE.Group();
	readonly material: THREE.MeshBasicMaterial;
	private map: WorldMapData = emptyMap();
	private table: Uint8Array = new Uint8Array(0);
	private ready = false;
	private active = false;
	/** Tiles patched from real chunks: the estimate never overwrites them. */
	private patched = new Uint8Array(32 * 32);
	private token = 0;
	private mapVersion = 0;
	private tileCache = new Map<string, TileGeometry>();
	private regions = new Map<string, Region>();
	private lastKey = '';
	private worker: Worker | null = null;
	private last = { tiles: 0, iceTiles: 0, triangles: 0 };

	/** `makeWorker` null builds the estimate on this thread (tests, or no Worker). */
	constructor(private readonly makeWorker: (() => Worker) | null) {
		this.material = new THREE.MeshBasicMaterial({ vertexColors: true });
		this.material.onBeforeCompile = (shader) => {
			Object.assign(shader.uniforms, CLOUD_UNIFORMS);
			shader.vertexShader = shader.vertexShader
				.replace('#include <common>', '#include <common>\nvarying vec3 vCloudPos;\nvarying float vFlat;')
				.replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
	{
		vec3 fw = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
		vFlat = smoothstep( ${FLATTEN_FROM.toFixed(1)}, ${FLATTEN_TO.toFixed(1)}, length( fw.xz - cameraPosition.xz ) );
		transformed.y = mix( transformed.y, ${(SEA_Y + 1).toFixed(1)}, vFlat );
		vCloudPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
	}`);
			shader.fragmentShader = gradeFragment(shader.fragmentShader
				.replace('#include <common>', `#include <common>\nvarying vec3 vCloudPos;\nvarying float vFlat;\nuniform vec3 uSeaColor;\n${CLOUD_SHADOW_GLSL}`)
				.replace('#include <color_fragment>', 'diffuseColor.rgb *= mix( vColor, uSeaColor, vFlat ) * ( 1.0 - 0.6 * cloudShadow( vCloudPos ) );'));
			shader.uniforms.uSeaColor = this.seaColor;
		};
		this.material.customProgramCacheKey = () => 'far-land';
		wirePlanet(this.material, { squash: true });
		this.group.visible = false;
	}

	private seaColor = { value: new THREE.Color(0.1, 0.25, 0.6) };

	/** The far-flattened rim takes the water's colour (the renderer passes the atlas table's water entry, sRGB bytes). */
	setSeaColor(rgbSrgb: [number, number, number]): void {
		this.seaColor.value.setRGB(rgbSrgb[0] / 255, rgbSrgb[1] / 255, rgbSrgb[2] / 255, THREE.SRGBColorSpace);
	}

	/**
	 * A new world: a wrap world's seed and generator, or null (nothing drawn). `table`: buildColorTable's per-id colours.
	 * `edits`: what the world already holds, drawn at once and kept when the estimate arrives, so Noah's builds from
	 * earlier sessions (and a friend's, in multiplayer) show from orbit without being visited first (gate-2 kid B1).
	 */
	setWorld(w: { seed: number; gen: 3 | 4 } | null, table: Uint8Array, edits: FarLandEdits = {}): void {
		this.clearRegions();
		this.tileCache.clear();
		this.map = emptyMap();
		this.patched.fill(0);
		this.raised = [];
		this.ready = false;
		this.active = w !== null;
		this.table = table;
		this.lastKey = '';
		const token = ++this.token;
		if (!w) return;
		for (const c of edits.chunks ?? []) this.patch(c);
		this.raised = edits.cells ?? [];
		this.raise();
		if (this.makeWorker) {
			this.worker ??= this.makeWorker();
			this.worker.onmessage = (e: MessageEvent<{ token: number; rgba: Uint8Array }>) => {
				if (e.data.token !== this.token) return; // a later world superseded it
				this.adoptEstimate(e.data.rgba);
			};
			this.worker.postMessage({ token, seed: w.seed, gen: w.gen, table: table.slice() });
		} else {
			this.adoptEstimate(buildEstimate(w.seed, table, (s, x, z) => columnFor(w.gen, s, x, z)).rgba);
		}
	}

	/** The estimate arrived: keep every tile already patched from a real chunk. */
	private adoptEstimate(rgba: Uint8Array): void {
		for (let cz = 0; cz < 32; cz++) for (let cx = 0; cx < 32; cx++) {
			if (this.patched[cx * 32 + cz]) continue;
			for (let lz = 0; lz < 16; lz++) {
				const o = ((cz * 16 + lz) * 512 + cx * 16) * 4;
				this.map.rgba.set(rgba.subarray(o, o + 64), o);
			}
			this.map.rev[cx * 32 + cz]++;
		}
		this.raise();
		this.ready = true;
		this.mapVersion++;
	}

	/** Multiplayer overlay cells over every tile not patched from a real chunk (the real chunk already has them). */
	private raised: Array<[number, number, number, number]> = [];
	private raise(): void {
		for (const [x, y, z, id] of this.raised) {
			if (this.patched[(x >> 4) * 32 + (z >> 4)]) continue;
			if (raiseCell(this.map, x, y, z, id, this.table)) this.mapVersion++;
		}
	}

	/** Test seam: the world map as drawn. */
	get mapData(): WorldMapData {
		return this.map;
	}

	/** A chunk was (re)meshed: its real tops replace the estimate. */
	patch(chunk: Chunk): void {
		if (!this.active) return;
		this.patched[chunk.cx * 32 + chunk.cz] = 1;
		if (patchChunk(this.map, chunk, this.table)) this.mapVersion++;
	}

	/**
	 * Once per frame. `cam` is the render-space camera; `isMounted(cx * 32 + cz)` says a real chunk mesh is there.
	 * Rebuilds at most REBUILDS_PER_FRAME regions, nearest first.
	 */
	update(cam: THREE.Vector3, isMounted: (i: number) => boolean, mountedVersion: number, visible: boolean, iceOn = true): void {
		if (!this.active) { this.group.visible = false; return; }
		// The ice shelf beyond the z walls is drawn at every height (walking at z = 2 he sees the ice edge, spec §C3)
		// while "See far away" is on (`iceOn`); the land only when the fog opens up (`visible`) and the map exists.
		const land = visible && this.ready;
		const key = `${land ? 1 : 0},${iceOn ? 1 : 0},${Math.floor(cam.x / 4)},${Math.floor(cam.z / 4)},${Math.floor(cam.y / 8)},${mountedVersion},${this.mapVersion}`;
		if (key === this.lastKey && !this.pending) return;
		this.lastKey = key;
		let picks = selectTiles(cam.x, cam.y, cam.z, isMounted);
		if (!land) picks = iceOn ? picks.filter((p) => p.tz < 0 || p.tz >= 32) : [];
		this.group.visible = picks.length > 0;
		const byRegion = new Map<string, TilePick[]>();
		for (const p of picks) {
			const rk = `${Math.floor(p.ox / (16 * REGION))},${Math.floor(p.tz / REGION)}`;
			let list = byRegion.get(rk);
			if (!list) byRegion.set(rk, (list = []));
			list.push(p);
		}
		for (const [rk, r] of this.regions) if (!byRegion.has(rk)) { this.disposeRegion(r); this.regions.delete(rk); }
		const dirty: { rk: string; list: TilePick[]; sig: string; dist: number }[] = [];
		for (const [rk, list] of byRegion) {
			const sig = list.map((p) => `${p.tx},${p.tz},${p.ox},${p.step},${this.revOf(p)}`).join('|');
			if (this.regions.get(rk)?.sig === sig) continue;
			const p0 = list[0];
			dirty.push({ rk, list, sig, dist: Math.hypot(p0.ox - cam.x, p0.tz * 16 - cam.z) });
		}
		dirty.sort((a, b) => a.dist - b.dist);
		for (const d of dirty.slice(0, REBUILDS_PER_FRAME)) this.buildRegion(d.rk, d.list, d.sig);
		this.pending = dirty.length > REBUILDS_PER_FRAME;
		this.last = {
			tiles: picks.length,
			iceTiles: picks.filter((p) => p.tz < 0 || p.tz >= 32).length,
			triangles: [...this.regions.values()].reduce((n, r) => n + (r.mesh.geometry.index?.count ?? 0) / 3, 0),
		};
	}

	private pending = false;

	stats(): { tiles: number; iceTiles: number; triangles: number; ready: boolean } {
		return { ...this.last, ready: this.ready };
	}

	private revOf(p: TilePick): number {
		return p.tz >= 0 && p.tz < 32 ? this.map.rev[p.tx * 32 + p.tz] : 0;
	}

	private tile(p: TilePick): TileGeometry {
		const k = `${p.tx},${p.tz},${p.step},${this.revOf(p)}`;
		let g = this.tileCache.get(k);
		if (!g) {
			if (this.tileCache.size > 4000) this.tileCache.clear();
			this.tileCache.set(k, (g = buildTile(this.map, p.tx, p.tz, p.step)));
		}
		return g;
	}

	private buildRegion(rk: string, list: TilePick[], sig: string): void {
		const parts = list.map((p) => ({ p, g: this.tile(p) }));
		let nv = 0, ni = 0;
		for (const { g } of parts) { nv += g.positions.length; ni += g.indices.length; }
		const pos = new Float32Array(nv), col = new Float32Array(nv), idx = new Uint32Array(ni);
		let vo = 0, io = 0;
		for (const { p, g } of parts) {
			const base = vo / 3;
			for (let i = 0; i < g.positions.length; i += 3) {
				pos[vo + i] = g.positions[i] + p.ox;
				pos[vo + i + 1] = g.positions[i + 1];
				pos[vo + i + 2] = g.positions[i + 2] + p.tz * 16;
			}
			col.set(g.colors, vo);
			for (let i = 0; i < g.indices.length; i++) idx[io + i] = g.indices[i] + base;
			vo += g.positions.length;
			io += g.indices.length;
		}
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
		geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
		geo.setIndex(new THREE.BufferAttribute(idx, 1));
		const old = this.regions.get(rk);
		if (old) { old.mesh.geometry.dispose(); old.mesh.geometry = geo; old.sig = sig; return; }
		const mesh = new THREE.Mesh(geo, this.material);
		mesh.frustumCulled = false; // bent far from its unbent bounds; ~60 draws at most
		this.group.add(mesh);
		this.regions.set(rk, { mesh, sig });
	}

	private disposeRegion(r: Region): void {
		this.group.remove(r.mesh);
		r.mesh.geometry.dispose();
	}

	private clearRegions(): void {
		for (const r of this.regions.values()) this.disposeRegion(r);
		this.regions.clear();
	}
}
```

`src/engine/render/far-land.test.ts`:

```ts
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FarLand, overlayEditCells } from './far-land';
import { buildTile, selectTiles } from './far-land-tiles';
import { BLOCKS, BLOCK_BY_NAME } from '../../data/blocks.data';
import { Chunk } from '../world/chunk';
import { generateChunk } from '../world/generation';
import { ChunkOverlay } from '../world/overlay';
import { MAP_SIZE } from '../world/world-map';

const table = new Uint8Array(BLOCKS.length * 3).fill(100);
const ring = (pcx: number, pcz: number, r: number) => (i: number) => {
	const cx = Math.floor(i / 32), cz = i % 32;
	const dx = Math.min(Math.abs(cx - pcx), 32 - Math.abs(cx - pcx));
	return dx <= r && Math.abs(cz - pcz) <= r;
};
const texelY = (f: FarLand, x: number, z: number) => f.mapData.rgba[(z * MAP_SIZE + x) * 4 + 3];
type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

describe('FarLand', () => {
	it('patches its shader: flattens toward the disc edge (vertex), fades to the sea colour (fragment), wired to the planet', () => {
		const f = new FarLand(null);
		const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader };
		f.material.onBeforeCompile(shader as unknown as Shader, {} as THREE.WebGLRenderer);
		expect(shader.vertexShader).toContain('smoothstep( 190.0, 240.0');
		expect(shader.vertexShader).toContain('transformed.y = mix( transformed.y,');
		expect(shader.fragmentShader).toContain('mix( vColor, uSeaColor, vFlat )');
		expect(shader.uniforms.uCurve).toBeDefined();
		expect(shader.uniforms.uSeaColor).toBeDefined();
	});

	it('in orbit it draws the land (seed 3), under 100 k triangles', { timeout: 30_000 }, () => {
		const f = new FarLand(null);
		f.setWorld({ seed: 3, gen: 3 }, table);
		f.update(new THREE.Vector3(300, 601.6, 280), ring(18, 17, 6), 1, true);
		const s = f.stats();
		expect(s.ready).toBe(true);
		expect(f.group.visible).toBe(true);
		expect(s.tiles).toBeGreaterThan(s.iceTiles);
		expect(s.triangles).toBeGreaterThan(0);
		expect(s.triangles).toBeLessThan(100_000);
	});

	it('at walking height it draws only the ice shelf: some by the z wall, nothing in the middle of the world', { timeout: 30_000 }, () => {
		const f = new FarLand(null);
		f.setWorld({ seed: 3, gen: 3 }, table);
		f.update(new THREE.Vector3(256, 141.6, 2), ring(16, 0, 6), 1, false);
		const wall = f.stats();
		expect(wall.iceTiles).toBeGreaterThan(0);
		expect(wall.tiles).toBe(wall.iceTiles);
		expect(wall.triangles).toBeGreaterThan(0);
		expect(f.group.visible).toBe(true);
		f.update(new THREE.Vector3(256, 141.6, 256), ring(16, 16, 6), 2, false);
		expect(f.stats().triangles).toBe(0);
		expect(f.group.visible).toBe(false);
		// "See far away" off: no ice either (the switch means off).
		f.update(new THREE.Vector3(256, 141.6, 2), ring(16, 0, 6), 3, false, false);
		expect(f.stats().iceTiles).toBe(0);
		expect(f.group.visible).toBe(false);
	});

	it('an old build shows from orbit without being visited this session (seed 3, a 10×10 roof at y 230 in chunk (5,5))', { timeout: 30_000 }, () => {
		const c = new Chunk(5, 5, 256);
		generateChunk(c, 3, 3); // its hill tops out at y 221
		const stone = BLOCK_BY_NAME['stone'].id;
		for (let lz = 0; lz < 10; lz++) for (let lx = 0; lx < 10; lx++) c.set(lx, 230, lz, stone);
		c.modified = true;
		const f = new FarLand(null);
		f.setWorld({ seed: 3, gen: 3 }, table, { chunks: [c] });
		expect(texelY(f, 85, 85)).toBe(230); // kept when the estimate arrived
		const picks = selectTiles(88, 601.6, 88, () => false);
		expect(picks.some((p) => p.tx === 5 && p.tz === 5)).toBe(true);
		const g = buildTile(f.mapData, 5, 5, 8);
		let maxY = -Infinity;
		for (let i = 1; i < g.positions.length; i += 3) maxY = Math.max(maxY, g.positions[i]);
		expect(maxY).toBe(231);
	});

	it('a friend’s build from the multiplayer overlay shows too, and survives the estimate', { timeout: 30_000 }, () => {
		const o = new ChunkOverlay();
		const stone = BLOCK_BY_NAME['stone'].id;
		for (let x = 300; x < 304; x++) o.set(x, 240, 200, stone, 0, 0);
		o.set(310, 100, 200, 0, 0, 0); // a dug cell: never lowers the map
		const cells = overlayEditCells(o);
		expect(cells).toHaveLength(5);
		const f = new FarLand(null);
		f.setWorld({ seed: 3, gen: 3 }, table, { cells });
		expect(texelY(f, 301, 200)).toBe(240);
		expect(texelY(f, 310, 200)).not.toBe(100);
	});
});
```

The old-build case uses y 230: seed 3's chunk (5, 5) has a hill up to y 221 (measured), so a slab at y 160 would be
underground and never the top.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/engine/render/far-land-tiles.test.ts src/engine/render/far-land.test.ts && npx tsc -p tsconfig.json --noEmit`
Expected: PASS (7 + 5 tests) and tsc clean for these files.

- [ ] **Step 5: Prove the instruments go red** (each run, then reverted):
  - Set `DISC = 300`. The selection test fails (two images of a tile).
  - Set `FLATTEN_TO = 256` in C1. The disc-edge test reports visible vertices.
  - Make the far-land `begin_vertex` replace a no-op (`'#include <begin_vertex>XX'`). The shader-text test fails.
  - In `update`, replace the ice filter with `if (!land) picks = [];` (today's "hide at ground"). The
    walking-height test fails.
  - Ignore `iceOn` (`if (!land) picks = picks.filter(…)` unconditionally). The walking-height test fails on the
    switch-off lines ("expected N to be +0").
  - Delete `for (const c of edits.chunks ?? []) this.patch(c);`. The old-build test fails: the estimate's hill
    shows instead of the roof.
  - Delete the `this.raise();` in `adoptEstimate`. The friend's-build test fails: the estimate overwrites it.

- [ ] **Step 6: Commit**

```bash
git add src/engine/render/far-land-tiles.ts src/engine/render/far-land-tiles.test.ts src/engine/render/far-land.ts src/engine/render/far-land.test.ts
git commit -m "feat(planet): far land — blocky map tiles with skirts, one image per column, flattened rim, ice at the walls, old builds"
```

---

### Task C7a: renderer integration, the per-frame planet, the camera across the seam

**Files:**
- Create: `src/engine/render/planet-frame.ts`
- Test: `src/engine/render/planet-frame.test.ts`
- Modify: `src/engine/render/renderer.ts`
- Modify: `src/engine/render/camera.ts` (`FpCamera.sync`)
- Modify: `src/game/loop.ts` (`tickBody`, both `cam.sync` calls; one guard line in `loadNearbyChunks`)
- Test: `src/game/planet-stream.test.ts` (new)

**Depends on:** A1, A5 (owns `loop.ts`; provides `makeLoop({ genVersion })`), A6 (`Player.ceiling`), C1–C3, C6.

**Interfaces:**
- Consumes: C1 (incl. `STREAM_PAUSE_EYE_Y`), C2, C3, C6 (`FarLand`, `FarLandEdits`); `colorTableFromAtlas`
  (block-colors.ts); `MESH_RADIUS` (radii.ts); `BLOCK_BY_NAME`.
- Produces:
  - `class PlanetFrame` with `active`, `farLandOn`, `forceFlat` (DEV: bend nothing, keep fog), `fog`,
    `farLandVisible`, `setWorld(wraps, height)` and `update(dt, camera, submerged, fog)`.
  - `Renderer` gains:
    - `readonly farLand: FarLand`;
    - `readonly planet: PlanetFrame`;
    - `setPlanetWorld(w: { seed: number; gen: number; height: number } | null, edits?: FarLandEdits): void`;
    - `isMounted(i): boolean`.

    `applyGraphics` reads `s.farLand`.
  - `FpCamera.sync(camera, dx = 0)`.

- [ ] **Step 1: Write the failing test** — `src/engine/render/planet-frame.test.ts`

```ts
import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanetFrame } from './planet-frame';
import { PLANET_UNIFORMS } from './planet-bend';
import { FOG_GROUND, curveFor, fogFor, squashFor } from '../world/planet-view';

const cam = (y: number) => { const c = new THREE.PerspectiveCamera(75, 1, 0.1, 500); c.position.set(300, y, 280); return c; };

describe('PlanetFrame', () => {
	let fog: THREE.Fog;
	beforeEach(() => { fog = new THREE.Fog(0, 40, 88); });

	it('inactive (v1/v2 worlds): every uniform 0, today’s fog and planes', () => {
		const p = new PlanetFrame();
		p.setWorld(false, 64);
		const c = cam(600);
		p.update(0.016, c, false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBe(0);
		expect(PLANET_UNIFORMS.uSquash.value).toBe(0);
		expect(PLANET_UNIFORMS.uSpace.value).toBe(0);
		expect([fog.near, fog.far]).toEqual([FOG_GROUND.near, FOG_GROUND.far]);
		expect([c.near, c.far]).toEqual([0.1, 500]);
		expect(p.farLandVisible).toBe(false);
	});

	it('leaving a planet world for a v1/v2 world in the same session: bend exactly off (Review Focus #1)', () => {
		const p = new PlanetFrame();
		p.setWorld(true, 256);
		p.update(0.016, cam(500), false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBeGreaterThan(0);
		expect(PLANET_UNIFORMS.uSquash.value).toBeGreaterThan(0);
		p.setWorld(false, 64);
		const c = cam(140);
		p.update(0.016, c, false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBe(0);
		expect(PLANET_UNIFORMS.uSquash.value).toBe(0);
		expect(PLANET_UNIFORMS.uSpace.value).toBe(0);
		expect(fog.far).toBe(88);
		expect(p.farLandVisible).toBe(false);
		expect([c.near, c.far]).toEqual([0.1, 500]);
	});

	it('forceFlat bends nothing but keeps the altitude fog (the ground-look diff)', () => {
		const p = new PlanetFrame();
		p.setWorld(true, 256);
		p.forceFlat = true;
		p.update(0.016, cam(400), false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBe(0);
		expect(PLANET_UNIFORMS.uSquash.value).toBe(0);
		expect(fog.far).toBeCloseTo(fogFor(280).far, 6);
		p.forceFlat = false;
		p.update(0.016, cam(400), false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBeGreaterThan(0);
	});

	it('in orbit: bent, squashed, space, fog past the limb, far plane beyond the fog, far land on', () => {
		const p = new PlanetFrame();
		p.setWorld(true, 256);
		const c = cam(601.6);
		p.update(0.016, c, false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBeCloseTo(curveFor(481.6), 9);
		expect(PLANET_UNIFORMS.uSquash.value).toBeCloseTo(squashFor(601.6, 256), 9);
		expect(PLANET_UNIFORMS.uSpace.value).toBe(1);
		expect(fog.far).toBeCloseTo(fogFor(481.6).far, 6);
		expect(c.far).toBeGreaterThan(fog.far);
		expect(c.near).toBe(0.5);
		expect(p.farLandVisible).toBe(true);
	});

	it('the curve never exceeds the curve of the actual height (reach invariant while descending fast)', () => {
		const p = new PlanetFrame();
		p.setWorld(true, 256);
		p.update(0.016, cam(150), false, fog); // smoothed height starts at 150
		p.update(0.016, cam(131), false, fog); // dropped 19 in one frame: smoothing lags, the curve must not
		expect(PLANET_UNIFORMS.uCurve.value).toBeLessThanOrEqual(curveFor(11) + 1e-15);
	});

	it('under water the fog is left to setSubmerged; far land off keeps the ground fog', () => {
		const p = new PlanetFrame();
		p.setWorld(true, 256);
		fog.near = 1; fog.far = 20;
		p.update(0.016, cam(300), true, fog);
		expect([fog.near, fog.far]).toEqual([1, 20]);
		p.farLandOn = false;
		p.update(0.016, cam(300), false, fog);
		expect([fog.near, fog.far]).toEqual([FOG_GROUND.near, FOG_GROUND.far]);
		expect(p.farLandVisible).toBe(false);
	});
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/engine/render/planet-frame.test.ts`
Expected: FAIL, `Failed to resolve import "./planet-frame"`.

- [ ] **Step 3: Implement `planet-frame.ts`**

```ts
import type * as THREE from 'three';
import { PLANET_UNIFORMS } from './planet-bend';
import { MESH_RADIUS } from '../world/radii';
import {
	FOG_GROUND, SEA_Y, curveFor, farPlaneFor, fogFor, limbAngle, nearPlaneFor, smoothHeight, spaceFor, squashFor,
} from '../world/planet-view';

/**
 * The planet, once per frame (spec §C2–C3): the bend's uniforms, the sky's fade to space, the fog and the camera's
 * planes, all from the camera's height. Inactive on non-wrap worlds: every uniform 0 and today's fog and planes.
 */
export class PlanetFrame {
	active = false;
	/** Graphics "See far away when flying high": off keeps the ground fog (and the 312 ceiling, set by main). */
	farLandOn = true;
	/** The fog the world should have when the camera is not submerged (setSubmerged restores this). */
	fog: { near: number; far: number } = { near: FOG_GROUND.near, far: FOG_GROUND.far };
	farLandVisible = false;
	/** DEV (planet-shots, spec §7 test 12c): bend nothing at any height, keeping fog and planes, for the "ground looks like today" diff. */
	forceFlat = false;
	private height = 256;
	private ySmooth = Number.NaN;

	setWorld(wraps: boolean, height: number): void {
		this.active = wraps;
		this.height = height;
		this.ySmooth = Number.NaN;
	}

	update(dt: number, camera: THREE.PerspectiveCamera, submerged: boolean, fog: THREE.Fog): void {
		const U = PLANET_UNIFORMS;
		const y = camera.position.y;
		let far = 500, near = 0.1;
		if (!this.active) {
			U.uCurve.value = 0; U.uSquash.value = 0; U.uSpace.value = 0; U.uLimb.value = Math.PI / 2;
			this.fog = { near: FOG_GROUND.near, far: FOG_GROUND.far };
			this.farLandVisible = false;
		} else {
			this.ySmooth = smoothHeight(this.ySmooth, y, dt);
			// The lower of the smoothed and the actual height: smoothing may calm the horizon, never bend more than the rule.
			const h = Math.min(this.ySmooth, y) - SEA_Y;
			U.uCurve.value = this.forceFlat ? 0 : curveFor(h);
			U.uSquash.value = this.forceFlat ? 0 : squashFor(y, this.height);
			U.uSpace.value = spaceFor(y);
			U.uLimb.value = limbAngle(h);
			this.fog = this.farLandOn ? fogFor(y - SEA_Y) : { near: FOG_GROUND.near, far: FOG_GROUND.far };
			this.farLandVisible = this.farLandOn && this.fog.far > MESH_RADIUS * 16;
			if (this.farLandOn) far = farPlaneFor(y - SEA_Y);
			near = nearPlaneFor(y, this.height);
		}
		if (!submerged) { fog.near = this.fog.near; fog.far = this.fog.far; }
		if (camera.far !== far || camera.near !== near) {
			camera.far = far;
			camera.near = near;
			camera.updateProjectionMatrix();
		}
	}
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npx vitest run src/engine/render/planet-frame.test.ts`
Expected: PASS (6 tests).

Reds (each run, then reverted):
- Delete the inactive branch's `U.uCurve.value = 0; …` line. The Review Focus #1 test fails.
- Ignore `forceFlat` in the `uCurve` line. The forceFlat test fails.
- Use `this.ySmooth` without the `Math.min`. The "never exceeds" test fails.

- [ ] **Step 5: Wire the renderer** — `src/engine/render/renderer.ts`

1. Imports and install, next to the other installs (before any material compiles):

```ts
import { PLANET_UNIFORMS, bendMargin, installPlanetBend, wirePlanet } from './planet-bend';
import { RENDER_SPACE } from './render-space';
import { PlanetFrame } from './planet-frame';
import { FarLand, type FarLandEdits } from './far-land';
import { colorTableFromAtlas } from './block-colors';
```

```ts
installRadialFog();
installSkyFog();
installFogTint();
installPlanetBend();
```

2. Fields:

```ts
	readonly planet = new PlanetFrame();
	readonly farLand: FarLand;
	/** Mounted chunks (cx * 32 + cz): the far land is never drawn under them. */
	private mounted = new Set<number>();
	private mountedVersion = 0;
	private colorTable: Uint8Array | null = null;
	private atlas: LoadedAtlas;
```

3. Constructor:
   - set `this.atlas = atlas;` first;
   - after `applyMotionUniforms(this.translucentMaterial);`, add:

```ts
		for (const m of [this.material, this.liquidMaterial, this.translucentMaterial]) wirePlanet(m, { squash: true });
		this.farLand = new FarLand(
			() => new Worker(new URL('../world/world-map.worker.ts', import.meta.url), { type: 'module' }),
		);
		this.scene.add(this.farLand.group);
```

   - in `precompileChunkMaterials`, compile the far land with the chunks (its program would otherwise compile the
     first time he climbs — the one-off ~35 ms hitch the precompile exists to avoid):

```ts
		// The far land too: its program would otherwise compile the first time he climbs (a one-off hitch, gate 2).
		const probes = [this.material, this.liquidMaterial, this.translucentMaterial, this.farLand.material].map((m) => new THREE.Mesh(geo, m));
```

   (`precompileChunkMaterials` runs at the end of the constructor, after `this.farLand` exists.)

4. New methods:

```ts
	/**
	 * A world starts: a wrap world (gens 3+) gets the planet; v1/v2 worlds get today's flat picture. `edits`: the
	 * world's saved edited chunks (solo) or overlay cells (multiplayer), so old builds show on the globe at once.
	 */
	setPlanetWorld(w: { seed: number; gen: number; height: number } | null, edits: FarLandEdits = {}): void {
		RENDER_SPACE.reset(w !== null);
		this.planet.setWorld(w !== null, w?.height ?? 64);
		this.colorTable ??= colorTableFromAtlas(this.atlas);
		const water = BLOCK_BY_NAME['water'].id;
		this.farLand.setSeaColor([this.colorTable[water * 3], this.colorTable[water * 3 + 1], this.colorTable[water * 3 + 2]]);
		this.farLand.setWorld(w ? { seed: w.seed, gen: w.gen === 4 ? 4 : 3 } : null, this.colorTable, edits);
	}

	isMounted(i: number): boolean {
		return this.mounted.has(i);
	}

	/**
	 * Every frame: each chunk mesh at its image nearest the camera (cheap, and a teleport needs nothing special), and
	 * its bounding sphere grown by how far the bend can move it, so frustum culling never drops a bent chunk.
	 */
	private reimage(): void {
		const k = PLANET_UNIFORMS.uCurve.value, sq = PLANET_UNIFORMS.uSquash.value, cam = this.camera.position;
		for (const map of [this.chunkMeshes, this.liquidMeshes, this.translucentMeshes]) {
			for (const m of map.values()) {
				m.position.x = RENDER_SPACE.chunkX(m.userData.cx as number);
				const s = m.geometry.boundingSphere;
				if (!s) continue;
				const base = m.userData.baseRadius as number;
				const d = Math.hypot(m.position.x + s.center.x - cam.x, m.position.z + s.center.z - cam.z) + base;
				s.radius = base + bendMargin(d, k, sq);
			}
		}
	}
```

5. In `mountChunkMesh`, at the end of each of the three `if (… indices.length > 0) { … }` blocks, right after
   `const m = new THREE.Mesh(…)`, add:

```ts
			m.userData.cx = chunk.cx;
			m.userData.baseRadius = m.geometry.boundingSphere?.radius ?? 0;
```

   Change each `m.position.set(chunk.cx * 16, 0, chunk.cz * 16)` to
   `m.position.set(RENDER_SPACE.chunkX(chunk.cx), 0, chunk.cz * 16)`. Then add at the very end of `mountChunkMesh`:

```ts
		const i = chunk.cx * 32 + chunk.cz;
		if (!this.mounted.has(i)) { this.mounted.add(i); this.mountedVersion++; }
		this.farLand.patch(chunk);
```

   And at the end of `unmountChunk`:

```ts
		if (this.mounted.delete(cx * 32 + cz)) this.mountedVersion++;
```

6. `setSubmerged`'s `else` branch restores the planet's fog, not the constants:

```ts
			fog.near = this.planet.fog.near;
			fog.far = this.planet.fog.far;
```

7. `applyGraphics` adds:

```ts
		this.planet.farLandOn = s.farLand;
```

8. `frame`: after `this.tickFn?.(dt);`:

```ts
		this.planet.update(dt, this.camera, this.submerged !== null, this.scene.fog as THREE.Fog);
		this.reimage();
		this.farLand.update(this.camera.position, (i) => this.mounted.has(i), this.mountedVersion, this.planet.farLandVisible, this.planet.farLandOn);
```

(`GraphicsSettings.farLand` is added in C7c. Until then, keep C7a's `applyGraphics` line as
`this.planet.farLandOn = (s as { farLand?: boolean }).farLand ?? true;` and C7c tightens it.)

- [ ] **Step 6: Camera and loop** — `src/engine/render/camera.ts`

```ts
	/** `dx`: the render-space offset (RENDER_SPACE.offset(), 512 × laps on a wrap world). */
	sync(camera: THREE.PerspectiveCamera, dx = 0) {
		camera.position.copy(this.position);
		camera.position.x += dx;
```

(The rest of `sync` is unchanged.) In `src/game/loop.ts`, add `import { RENDER_SPACE } from '../engine/render/render-space';`
and change `tickBody`:

```ts
		const fwd = this.cam.getLookDir();
		const right = this.cam.getRight();
		const prevX = this.player.position[0];
		this.player.update(dt, this.world, this.keys, fwd, right);
		// Render space (spec §C1): a seam crossing becomes a lap, in the same tick as the wrap, before the camera sync and any mount.
		RENDER_SPACE.track(prevX, this.player.position[0]);
		const eye = this.player.eyePosition();
		this.cam.position.set(eye[0], eye[1], eye[2]);
		this.cam.sync(this.renderer.camera, RENDER_SPACE.offset());
```

The paused path becomes `this.cam.sync(this.renderer.camera, RENDER_SPACE.offset());`. Every other use of
`eye`/`player.position` stays in game space (raycast, mining, physics).

In `loadNearbyChunks` (A5's version), right after `this.lastPlayerChunk = pc;`, add the stream pause (gate-2
engine N4: at y 600 the full ring would keep streaming and meshing under the far land), and import
`STREAM_PAUSE_EYE_Y` from `../engine/world/planet-view`:

```ts
		// Planet worlds (gate-2 engine N4): high above the world the far land covers the ground, so nothing new is
		// streamed or meshed under it; mounted chunks stay until evict() drops them. Not while he is coming down
		// (re-gate kid N1): a dive from orbit starts refilling the ring at once, ~2 s earlier than waiting for 450.
		if (this.world.wraps && this.player.eyePosition()[1] > STREAM_PAUSE_EYE_Y && this.player.vy >= 0) return;
```

The eye only gets above 450 on a wrap world with far land on (otherwise the ceiling is 312), so v1/v2 worlds and the
switch-off case are untouched. Its test, `src/game/planet-stream.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { makeLoop } from './test-loop';
import { STREAM_PAUSE_EYE_Y } from '../engine/world/planet-view';

describe('streaming on a planet world', () => {
	it('enqueues no new chunk while the eye is above STREAM_PAUSE_EYE_Y, and resumes below it', () => {
		const { player, tick, mounts } = makeLoop({ seed: 3, genVersion: 3 });
		player.flying = true;
		player.ceiling = 600;
		player.position = [256.5, 500, 256.5]; // before the first tick: nothing is mounted yet
		for (let i = 0; i < 60; i++) tick(1 / 60);
		expect(player.eyePosition()[1]).toBeGreaterThan(STREAM_PAUSE_EYE_Y);
		expect(mounts()).toBe(0);
		player.position = [256.5, 140, 256.5];
		for (let i = 0; i < 60; i++) tick(1 / 60);
		expect(mounts()).toBeGreaterThan(0);
	});

	it('streams again as soon as he dives, while the eye is still above STREAM_PAUSE_EYE_Y', () => {
		const { player, cam, keys, tick, mounts } = makeLoop({ seed: 3, genVersion: 3 });
		player.flying = true;
		player.ceiling = 600;
		player.position = [256.5, 500, 256.5];
		for (let i = 0; i < 30; i++) tick(1 / 60); // hovering: paused
		expect(mounts()).toBe(0);
		cam.pitch = -Math.PI / 2 + 0.02; // straight down
		keys.forward = true;
		for (let i = 0; i < 60; i++) tick(1 / 60);
		expect(player.vy).toBeLessThan(0);
		expect(player.eyePosition()[1]).toBeGreaterThan(STREAM_PAUSE_EYE_Y);
		expect(mounts()).toBeGreaterThan(0);
	});
});
```

Reds (each run, then reverted):
- Delete the guard line. Both tests fail on their hover assertion ("expected 10 to be +0": 10–12 chunks mount at
  y 500, measured 10 at the final repair, 11–12 by earlier reviewers).
- Drop `&& this.player.vy >= 0`. Only the dive test fails ("expected 0 to be greater than 0"): nothing streams until
  the eye is below 450 (measured at the final repair).

- [ ] **Step 7: Run the suites that touch these files**

Run: `npx vitest run src/engine/render src/game && npx tsc -p tsconfig.json --noEmit` (needs `public/atlas.json`: `npm run build-atlas` once, A0)
Expected: PASS, and tsc clean. Tests that build a `Renderer` stub or `FpCamera` keep working because `dx`
defaults to 0.

- [ ] **Step 8: Commit**

```bash
git add src/engine/render/planet-frame.ts src/engine/render/planet-frame.test.ts src/engine/render/renderer.ts src/engine/render/camera.ts src/game/loop.ts src/game/planet-stream.test.ts
git commit -m "feat(planet): renderer drives the planet per frame; chunks at their nearest image; camera laps across the seam"
```

---

### Task C7b: everything else in the world — nearest image, bend, labels

**Files:**
- Modify: `src/engine/render/particles.ts` (`spawnBreak`, `spawnFirework`, `spawnEmber`, `sparkMaterial`)
- Modify: `src/engine/render/face-highlight.ts` (constructor materials, `setCells`, `show`)
- Modify: `src/engine/render/crack-overlay.ts` (constructor materials, `set`)
- Modify: `src/engine/render/primed-overlay.ts` (constructor material, `add`, plus a per-frame re-image in `tick`)
- Modify: `src/engine/render/remote-players.ts` (`update`; label bend)
- Modify: `src/engine/render/player-rig.ts` (`material`)
- Test: `src/engine/render/remote-players.test.ts`, `src/engine/render/crack-overlay.test.ts` (add cases)

**Depends on:** C7a, B3 (`new PoseBuffer({ wraps })`).

**Interfaces:**
- Consumes: `RENDER_SPACE` (C3), `wirePlanet`, `bendPoint`, `PLANET_UNIFORMS` (C2), `PoseBuffer({ wraps })` (B3).
- Produces: no new API. Every world object is drawn at its nearest image, and terrain-attached ones are squashed.

- [ ] **Step 1: Write the failing tests** (append; merge imports)

`src/engine/render/crack-overlay.test.ts`:

```ts
import { RENDER_SPACE } from './render-space';

describe('crack overlay on a wrap world', () => {
	it('draws a crack across the seam at its image next to the camera', () => {
		RENDER_SPACE.reset(true);
		RENDER_SPACE.track(511.5, 511.5); // camera at render x 511.5
		const scene = new THREE.Scene();
		const o = new CrackOverlay(scene, () => new THREE.Texture());
		o.set('local', 0, 100, 5, 3); // block x 0 is one block east of the camera, across the seam
		const mesh = scene.children.find((c) => c instanceof THREE.Mesh) as THREE.Mesh;
		expect(mesh.position.x).toBe(512.5);
		RENDER_SPACE.reset(false);
	});
});
```

`src/engine/render/remote-players.test.ts`: change the vitest import to `import { afterEach, describe, it, expect } from 'vitest';`,
the module import to `import { RemotePlayers, LABEL_MIN_PX, LABEL_Y } from './remote-players';`, add
`import { RENDER_SPACE } from './render-space';` and `import { PLANET_UNIFORMS } from './planet-bend';`, and append
(it uses the file's own `pose`, `fakeTextures` and `findSprite`):

```ts
describe('remote players on a wrap world', () => {
	afterEach(() => { PLANET_UNIFORMS.uCurve.value = 0; RENDER_SPACE.reset(false); });

	it('a friend crossing the seam glides at its image next to the camera: no step between frames', () => {
		RENDER_SPACE.reset(true);
		RENDER_SPACE.track(510, 510); // the camera at render x 510
		const scene = new THREE.Scene();
		const rp = new RemotePlayers(scene, { textures: fakeTextures() });
		rp.upsert(7, 'Léa', 'jj');
		rp.pushPose(7, 0, pose(511.6, 140, 100));
		rp.pushPose(7, 100, pose(511.9, 140, 100)); // walking east at 3 b/s…
		rp.pushPose(7, 200, pose(0.2, 140, 100)); // …across x = 0
		rp.pushPose(7, 300, pose(0.5, 140, 100));
		const camera = new THREE.PerspectiveCamera();
		camera.position.set(510, 141.6, 100);
		const g = scene.children[0] as THREE.Group;
		let prev: number | null = null, worst = 0;
		for (let t = 200; t <= 520; t += 16) {
			rp.update(t, camera);
			if (prev !== null) worst = Math.max(worst, Math.abs(g.position.x - prev));
			prev = g.position.x;
		}
		expect(worst).toBeLessThan(0.1); // 3 b/s is 0.05 a frame; a held-then-snapped pose steps 0.3, an unwrapped one 511
		expect(g.position.x).toBeCloseTo(512.5, 6); // canonical 0.5, drawn just east of the camera
	});

	it('the label follows the bend (sprites skip the vertex patch)', () => {
		RENDER_SPACE.reset(true);
		RENDER_SPACE.track(250, 250);
		const scene = new THREE.Scene();
		const rp = new RemotePlayers(scene, { textures: fakeTextures() });
		rp.upsert(7, 'Léa', 'jj');
		rp.pushPose(7, 0, pose(290, 140, 100));
		const camera = new THREE.PerspectiveCamera();
		camera.position.set(250, 141.6, 100);
		PLANET_UNIFORMS.uCurve.value = 1 / 300;
		rp.update(300, camera);
		expect(findSprite(scene.children[0]).position.y).toBeLessThan(LABEL_Y); // 40 blocks away: bent down ~2.7
	});
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/engine/render/crack-overlay.test.ts src/engine/render/remote-players.test.ts`
Expected: FAIL:
- the crack is at x 0.5;
- the avatar's per-frame step is 511.95 (drawn at canonical x, not its image);
- `LABEL_Y` is not exported.

- [ ] **Step 3: Implement**

`crack-overlay.ts`:
- add `import { RENDER_SPACE } from './render-space'; import { wirePlanet } from './planet-bend';`;
- after each `this.materials.push(new THREE.MeshBasicMaterial({...}))`, call
  `wirePlanet(this.materials[this.materials.length - 1], { squash: true });`;
- in `set`: `mesh.position.set(RENDER_SPACE.renderX(x + 0.5), y + 0.5, z + 0.5);`.

`face-highlight.ts`:
- import both;
- wire each `MeshBasicMaterial` it creates (the helper at line ~41 returns `m` — call `wirePlanet(m, { squash: true })`
  before returning it; and the glow material, `squash: true`);
- in `setCells`: `m.makeTranslation(RENDER_SPACE.renderX(cells[i].x + 0.5), cells[i].y + 0.5, cells[i].z + 0.5);`
  and make the cache key include the image: `key += \`${RENDER_SPACE.renderX(cells[i].x)},…\``;
- in `show`: `this.group.position.set(RENDER_SPACE.renderX(x + offset[0]), y + offset[1], z + offset[2]);`.

`primed-overlay.ts`:
- import both;
- `wirePlanet(this.material, { squash: true });` in the constructor;
- in `add`: `mesh.position.set(RENDER_SPACE.renderX(x + 0.5), y + 0.5, z + 0.5); mesh.userData.x = x + 0.5;`;
- at the end of `tick`: `for (const m of this.meshes.values()) m.position.x = RENDER_SPACE.renderX(m.userData.x as number);`
  (a fuse can outlive a seam crossing).

`particles.ts`:
- import both;
- in `sparkMaterial` after creating `m`: `wirePlanet(m, { squash: true });`;
- first line of `spawnBreak`: `x = RENDER_SPACE.renderX(x);` (block x → its image; the chips then live in render space);
- same first line in `spawnFirework` and `spawnEmber`.

(The break chips use the chunk material, which is already wired.)

`player-rig.ts` `material()`: after the `m = layer === 'base' ? … : …;` line, add `wirePlanet(m, { squash: false });`
and import it.

`remote-players.ts`:
- import `RENDER_SPACE`, `PLANET_UNIFORMS`, `bendPoint`;
- export `LABEL_Y` (`export const LABEL_Y = BOX_H + 0.4;`);
- in `upsert`, the avatar's buffer becomes
  `buffer: new PoseBuffer({ wraps: RENDER_SPACE.wraps }),`. Poses then glide the short way across the seam (B3).
  `RENDER_SPACE.wraps` is set by `renderer.setPlanetWorld` when the world starts, before any avatar is added (C7c
  calls it right after the World exists; Quit to Menu reloads the page);
- in `update`, draw at the nearest image and feed that same x to the walk animation, so a seam crossing is a step
  and not a 511-block "teleport" that freezes the legs:

```ts
			// Canonical x from the buffer, drawn at its image next to the camera (spec §C1). The walk animation reads the
			// render-space x too, so a seam crossing is a step, not a 511-block teleport that freezes the legs.
			const rx = RENDER_SPACE.renderX(p.x);
			a.group.position.set(rx, p.y, p.z);
			a.group.rotation.set(0, p.yaw, 0);
			const inp = { now, x: rx, z: p.z, pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, p.pitch)), mining: miners.has(a.id) };
```

- after `this.scaleLabel(a, camera);` add `this.bendLabel(a, camera);`;
- add:

```ts
	private bendTmp = { x: 0, y: 0, z: 0 };
	/** Sprites skip the vertex bend (no project_vertex), so the label is moved on the CPU to where the bent body is (spec §C2). Avatars are not squashed. */
	private bendLabel(a: Avatar, camera: THREE.Camera): void {
		const k = PLANET_UNIFORMS.uCurve.value;
		a.label.position.set(0, LABEL_Y, 0);
		if (!(k > 0)) return;
		const g = a.group.position;
		const q = bendPoint({ x: g.x, y: g.y + LABEL_Y, z: g.z }, camera.position, k, 0, this.bendTmp);
		// The group is rotated by yaw about y: rotate the world offset back into the group's frame.
		const dx = q.x - g.x, dz = q.z - g.z, c = Math.cos(-a.group.rotation.y), s = Math.sin(-a.group.rotation.y);
		a.label.position.set(dx * c + dz * s, q.y - g.y, -dx * s + dz * c);
	}
```

(`scaleLabel` sets scale only, so it is unaffected.)

- [ ] **Step 4: Run them**

Run: `npx vitest run src/engine/render`
Expected: PASS.

Reds (each run, then reverted):
- `new PoseBuffer()` without `wraps`: the glide test fails at 0.324 (the pose is held, then snaps).
- `const rx = p.x;`: the glide test fails at 511.95.
- Drop the `this.bendLabel(a, camera);` call: the label test fails ("expected 2.2 to be less than 2.2").

- [ ] **Step 5: Commit**

```bash
git add src/engine/render/particles.ts src/engine/render/face-highlight.ts src/engine/render/crack-overlay.ts src/engine/render/primed-overlay.ts src/engine/render/remote-players.ts src/engine/render/player-rig.ts src/engine/render/crack-overlay.test.ts src/engine/render/remote-players.test.ts
git commit -m "feat(planet): overlays, particles and avatars at their nearest image, bent with the world"
```

---

### Task C7c: the switch, the ceiling, the vertical boost, and main.ts

**Depends on:** A6 (`Player.ceiling`, the clamp passing it, `sanitizeSpawn` options), A7 (owns `main.ts` before
this phase), C7a.

**Files:**
- Modify: `src/persistence/graphics-settings.ts` (type, defaults, `SWITCHES`)
- Modify: `src/ui/graphics-panel.ts` (`ROWS`)
- Modify: `src/game/player.ts` (`planetBoost` field; the flying vertical line only. A6 owns `ceiling` and the clamp)
- Modify: `src/main.ts` (after `renderer.setCloudAltitude(...)`; next to `loop.setGraphics(...)`; `__mc`)
- Modify: `src/engine/render/renderer.ts` (tighten the C7a `farLand` line)
- Test: `src/persistence/graphics-settings.test.ts`, `src/game/player.test.ts` (append; the file exists)

**Interfaces:**
- Consumes: `ceilingFor`, `flyBoost` (C1); `overlayEditCells` (C6); A6's `Player.ceiling: number | null` and
  `sanitizeSpawn(pos, height, opts: { wraps?, ceiling? })`.
- Produces:
  - `GraphicsSettings.farLand: boolean` (default true).
  - `Player.planetBoost: boolean`.
  - `__mc.renderer` (incl. `planet.forceFlat`, `isMounted`, `farLand`), `__mc.planetUniforms`, `__mc.renderSpace`.

- [ ] **Step 1: Write the failing tests**

`src/persistence/graphics-settings.test.ts` (append):

```ts
it('far land is a switch, on by default, saved like the others', () => {
	expect(GRAPHICS_DEFAULTS.farLand).toBe(true);
	localStorage.setItem('minicraft:v1:graphics', JSON.stringify({ farLand: false }));
	expect(loadGraphicsSettings().farLand).toBe(false);
});
```

`src/game/player.test.ts`: add `import { wrapDeltaX } from '../engine/world/coords';` to the imports and append (it
uses the file's own `Player`, `Keys`, `sanitizeSpawn`, `World`, `noKeys` and `RIGHT`). The tests set the position
**after** the ceiling: `new Player()` clamps a spawn to today's 312, which made an earlier draft of the diagonal and
Review Focus #2 tests start at 312 and pass for the wrong reason.

```ts
describe('planet ceiling and vertical boost', () => {
	const up = new THREE.Vector3(0, 1, 0);
	const fwdKeys = (): Keys => ({ ...noKeys(), forward: true });

	it('flies straight up to 600 in about 12 s at the default tier on a planet world, and stops there', () => {
		const world = World.create(3); // a gen ≥ 3 world: wraps
		const p = new Player([256.5, 140, 256.5], world.height);
		p.flying = true;
		p.ceiling = 600;
		p.planetBoost = true;
		let t = 0;
		while (p.position[1] < 599.9 && t < 30) { p.update(1 / 60, world, fwdKeys(), up, RIGHT); t += 1 / 60; }
		expect(t).toBeGreaterThan(10);
		expect(t).toBeLessThan(13.5);
		for (let i = 0; i < 60; i++) p.update(1 / 60, world, fwdKeys(), up, RIGHT);
		expect(p.position[1]).toBe(600);
	});

	it('keeps today’s 312 ceiling and plain speed without the planet flags', () => {
		const world = World.create(3);
		const p = new Player([256.5, 300, 256.5], world.height);
		p.flying = true;
		for (let i = 0; i < 120; i++) p.update(1 / 60, world, fwdKeys(), up, RIGHT);
		expect(p.position[1]).toBe(312);
	});

	it('never boosts sideways', () => {
		const world = World.create(3);
		const p = new Player([256.5, 140, 256.5], world.height);
		p.flying = true; p.ceiling = 600; p.planetBoost = true;
		p.position = [256.5, 500, 256.5]; // after the ceiling: the constructor clamps a spawn to today's 312
		const x0 = p.position[0];
		p.update(0.1, world, fwdKeys(), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1));
		expect(p.position[0] - x0).toBeCloseTo(1.0, 5); // 10 b/s × 0.1 s, no boost
	});

	it('a diagonal goes where he aims: a 20° glide from y 600 reaches y 260 within 15 % of the aimed distance', () => {
		const world = World.create(3);
		const p = new Player([256.5, 140, 256.5], world.height);
		p.flying = true; p.ceiling = 600; p.planetBoost = true;
		p.position = [256.5, 600, 256.5]; // after the ceiling: the constructor clamps a spawn to today's 312
		const a = (20 * Math.PI) / 180, aim = new THREE.Vector3(Math.cos(a), -Math.sin(a), 0);
		let travelled = 0, prev = p.position[0], t = 0;
		// Above y 256 there is only air, so nothing but the boost shapes the path (x wraps round the world on the way).
		while (p.position[1] > 260 && t < 200) {
			p.update(1 / 60, world, fwdKeys(), aim, new THREE.Vector3(0, 0, 1));
			travelled += wrapDeltaX(p.position[0] - prev);
			prev = p.position[0];
			t += 1 / 60;
		}
		const aimed = (600 - 260) / Math.tan(a);
		expect(travelled / aimed).toBeGreaterThan(0.85);
	});

	it('switching far land off while above 312 brings him down to 312 at once, still flying (Review Focus #2)', () => {
		const world = World.create(3);
		const p = new Player([256.5, 140, 256.5], world.height);
		p.flying = true; p.ceiling = 600; p.planetBoost = true;
		p.position = [256.5, 500, 256.5];
		p.update(1 / 60, world, noKeys(), up, RIGHT);
		expect(p.position[1]).toBe(500); // up there with the switch on
		p.ceiling = null; p.planetBoost = false; // what main's applyPlanet does when the switch goes off
		p.update(1 / 60, world, noKeys(), up, RIGHT);
		expect(p.position[1]).toBe(312);
		expect(p.flying).toBe(true);
		for (let i = 0; i < 60; i++) p.update(1 / 60, world, { ...fwdKeys(), jump: true }, up, RIGHT);
		expect(p.position[1]).toBe(312);
	});

	it('a save made at y 450, opened with the switch off, loads at 312 (Review Focus #3)', () => {
		expect(sanitizeSpawn([100, 450, 100], 256, { wraps: true, ceiling: 312 })[1]).toBe(312);
		expect(sanitizeSpawn([100, 450, 100], 256, { wraps: true })[1]).toBe(312);
	});
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/persistence/graphics-settings.test.ts src/game/player.test.ts`
Expected: FAIL:
- `farLand` is undefined;
- `planetBoost` does not exist;
- the climb test runs into its 30 s cap: with no boost, 140 → 600 takes 46 s.

The two Review Focus tests already pass (A6 built the clamp). They pin the behaviour C7c's `applyPlanet` relies
on.

- [ ] **Step 3: Implement**

`graphics-settings.ts`:
- add `farLand: boolean;` to the type, with the doc comment `/** Planet worlds: far land, fog that opens up and the 600 ceiling when flying high. */`;
- add `farLand: true,` to `GRAPHICS_DEFAULTS`;
- `SWITCHES = ['tufts', 'sway', 'liquidMotion', 'sparkle', 'embers', 'clouds', 'farLand'] as const;`.

`graphics-panel.ts` `ROWS`: add `{ key: 'farLand', label: 'See far away when flying high (slower)' },` after
`clouds`.

`player.ts` (A6 already has `ceiling: number | null` and passes it to the clamp; do not re-declare either):
- `import { flyBoost } from '../engine/world/planet-view';` and add, next to A6's `ceiling`:

```ts
	/** Planet worlds with far land on: flying up and down is boosted with altitude, a shallow glide barely (never sideways). */
	planetBoost = false;
```

- in `update`, the flying/swimming vertical line becomes:

```ts
			this.vy = iy * speed * (this.flying && this.planetBoost ? flyBoost(this.position[1], iy) : 1); // cursor-driven vertical; no gravity
```

`renderer.ts` (C7a's line): `this.planet.farLandOn = s.farLand;`.

`main.ts`:
1. **After** the whole `if (save) { … applySave(world, save); … }` block (i.e. immediately before the
   `// Multiplayer: the extras the player comes back with.` comment), never next to `setCloudAltitude`: in solo,
   `worldFromSave(save)` is an empty `World`; the saved chunks (and their `modified` flags) only enter it in
   `applySave`. Called earlier, `world.modifiedChunks()` is always empty and old builds never reach the globe
   (gate-2 re-gate N-B2). Multiplayer is unaffected by the move: `world.overlay` is set at world creation.

```ts
		// Planet worlds (spec §C): wrap worlds bend, open up when high and show the globe; v1/v2 worlds stay flat. The
		// edits put Noah's saved builds (solo: after applySave, so the chunks are in) and the server's edited cells
		// (multiplayer) on the globe at once.
		renderer.setPlanetWorld(
			world.wraps ? { seed: world.seed, gen: world.genVersion, height: world.height } : null,
			{ chunks: world.modifiedChunks(), cells: overlayEditCells(world.overlay) },
		);
```

   The far-land export is `overlayEditCells`, not `overlayCells`: `main.ts` already imports `overlayCells` from
   `./dev/mp-oracle` (used by `mpDebug`), and a second import of that name fails tsc with TS2300.

2. Next to `loop.setGraphics(getGraphicsSettings()); onGraphicsSettings((g) => loop.setGraphics(g));`:

```ts
		const applyPlanet = (g: GraphicsSettings) => {
			player.ceiling = ceilingFor(world.wraps, g.farLand, world.height);
			player.planetBoost = world.wraps && g.farLand;
		};
		applyPlanet(getGraphicsSettings());
		onGraphicsSettings(applyPlanet);
```

   (import `ceilingFor` from `./engine/world/planet-view`, `overlayEditCells` from `./engine/render/far-land` and
   `type GraphicsSettings` from `./persistence/graphics-settings`). `applyPlanet` sets
   `player.ceiling = ceilingFor(...)`, a number. A6's clamp reads it. Setting it back to `null` (switch off) would
   also give 312; the explicit number keeps one rule.
3. In the DEV `__mc` literal add `renderer, planetUniforms: PLANET_UNIFORMS, renderSpace: RENDER_SPACE,` (import both).

- [ ] **Step 4: Run them**

Run: `npx vitest run src/persistence/graphics-settings.test.ts src/game/player.test.ts src/game && npx tsc -p tsconfig.json --noEmit`
Expected: PASS, and tsc clean.

- [ ] **Step 5: Prove it can go red** (each run, then reverted):
  - Drop the boost from the vertical line. The climb test fails ("expected 30.01… to be less than 13.5").
  - Make `flyBoost` weight by `iy²`. The diagonal test fails ("expected 0.596… to be greater than 0.85"; measured
    0.925 with iy⁴).
  - Drop `ceiling: this.ceiling ?? undefined` from A6's clamp. The climb, diagonal and Review Focus #2 tests fail.

- [ ] **Step 6: Commit**

```bash
git add src/persistence/graphics-settings.ts src/persistence/graphics-settings.test.ts src/ui/graphics-panel.ts src/game/player.ts src/game/player.test.ts src/main.ts src/engine/render/renderer.ts
git commit -m "feat(planet): fly up to 600 with a vertical boost; 'See far away when flying high' switch"
```

---

### Task C8: picture tests, bend probe on the GPU, perf phases (spec §7 tests 12–14)

**Files:**
- Create: `src/dev/planet-probe.ts`
- Create: `scripts/planet-shots.ts`
- Modify: `src/main.ts` (`__mc.planetProbe` and `__mc.saveNow` only)
- Modify: `scripts/perf-bench.ts` (phases `climb`, `orbit`, `dive`; `--baseline`)
- Modify: `package.json` (`"smoke:planet": "tsx scripts/planet-shots.ts"`)

**Interfaces:**
- Consumes: everything above; `__mc` (`world`, `player`, `loop`, `cam`, `keys`, `renderer`, `planetUniforms`,
  `renderSpace`).
- Produces: `npm run smoke:planet` (exit 0 = every assertion passed; screenshots in `planet-shots-out/`, which is
  gitignored — add it to `.gitignore`), and `npm run perf:bench -- --phases climb,orbit,dive`.

- [ ] **Step 1: The GPU twin check** — `src/dev/planet-probe.ts`

```ts
import * as THREE from 'three';
import type { Renderer } from '../engine/render/renderer';
import { PLANET_UNIFORMS, bendPoint, wirePlanet } from '../engine/render/planet-bend';

/**
 * DEV only (spec §7 test 13): renders one wired 1-px point per world position with the live camera and uniforms, and
 * returns where the GPU drew it next to where the TS twin says it should be (both in pixels of a 256² target).
 */
export function planetProbe(renderer: Renderer, points: Array<[number, number, number]>): Array<{ gpu: [number, number] | null; ts: [number, number] }> {
	const size = 256;
	const target = new THREE.WebGLRenderTarget(size, size);
	const cam = renderer.camera.clone();
	cam.aspect = 1;
	cam.updateProjectionMatrix();
	cam.updateMatrixWorld();
	const material = new THREE.PointsMaterial({ color: 0xffffff, size: 1, sizeAttenuation: false, fog: false });
	wirePlanet(material, { squash: true });
	const out: Array<{ gpu: [number, number] | null; ts: [number, number] }> = [];
	const buf = new Uint8Array(size * size * 4);
	for (const p of points) {
		const scene = new THREE.Scene();
		scene.background = new THREE.Color(0);
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
		scene.add(new THREE.Points(geo, material));
		renderer.gl.setRenderTarget(target);
		renderer.gl.render(scene, cam);
		renderer.gl.readRenderTargetPixels(target, 0, 0, size, size, buf);
		renderer.gl.setRenderTarget(null);
		let best = -1, bx = 0, by = 0;
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
			const v = buf[(y * size + x) * 4];
			if (v > best) { best = v; bx = x; by = y; }
		}
		const q = bendPoint({ x: p[0], y: p[1], z: p[2] }, cam.position, PLANET_UNIFORMS.uCurve.value, PLANET_UNIFORMS.uSquash.value, { x: 0, y: 0, z: 0 });
		const v = new THREE.Vector3(q.x, q.y, q.z).project(cam);
		out.push({ gpu: best > 0 ? [bx + 0.5, by + 0.5] : null, ts: [((v.x + 1) / 2) * size, ((v.y + 1) / 2) * size] });
		geo.dispose();
	}
	material.dispose();
	target.dispose();
	return out;
}
```

`main.ts` `__mc`: add `planetProbe: (pts: Array<[number, number, number]>) => planetProbe(renderer, pts),` (import
from `./dev/planet-probe`; DEV-only, so it is tree-shaken from the build) and
`saveNow: async () => { autosave.markDirty(); await autosave.flush(); },` (the old-build check saves, reloads and
looks from orbit; `autosave` is declared well above the `__mc` literal).

- [ ] **Step 2: The picture script** — `scripts/planet-shots.ts`

It reuses perf-bench's safety pattern: own vite, dead API, abort anything not localhost, `__name` stub.

```ts
// npm run smoke:planet — headless picture checks for planet worlds (spec §7 test 12–13). Never touches production:
// its own vite on PORT with the save API pointed at a dead local address, and every non-localhost request aborts the run.
import { chromium, type Page } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import sharp from 'sharp';

const PORT = 5197, OUT = 'planet-shots-out', DEAD_API = 'http://127.0.0.1:9099';
const failures: string[] = [];
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

type Mc = {
	world: { getBlock(x: number, y: number, z: number): number; wraps: boolean };
	player: { position: [number, number, number]; flying: boolean; flySpeedTier: number; vy: number };
	cam: { yaw: number; pitch: number };
	keys: { forward: boolean };
	loop: { stats: { streamQueue: number; mounted: number } };
	renderer: {
		camera: { position: { x: number; z: number }; far: number };
		scene: { fog: { near: number; far: number } };
		farLand: { group: { visible: boolean }; stats(): { tiles: number; iceTiles: number; triangles: number; ready: boolean }; mapData: { rgba: Uint8Array } };
		planet: { forceFlat: boolean };
		isMounted(i: number): boolean;
		/** private in TS, readable at runtime: the mounted opaque chunk meshes. */
		chunkMeshes: Map<string, { position: { x: number; z: number } }>;
	};
	planetUniforms: { uCurve: { value: number }; uSquash: { value: number }; uSpace: { value: number } };
	renderSpace: { lap: number; wraps: boolean };
	planetProbe(p: Array<[number, number, number]>): Array<{ gpu: [number, number] | null; ts: [number, number] }>;
	saveNow(): Promise<void>;
};

async function main() {
	mkdirSync(OUT, { recursive: true });
	if (!existsSync('public/atlas.png')) spawnSync('npm', ['run', 'build-atlas'], { stdio: 'inherit' });
	const dev = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { env: { ...process.env, VITE_MINICRAFT_API_URL: DEAD_API }, stdio: 'ignore' });
	const stop = () => { spawnSync('fuser', ['-k', `${PORT}/tcp`], { stdio: 'ignore' }); dev.kill(); };
	process.on('exit', stop);
	for (let i = 0; i < 60; i++) { try { await fetch(`http://localhost:${PORT}/`); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
		await page.route('**/*', (route) => {
			const u = new URL(route.request().url());
			if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.origin !== DEAD_API) return route.continue();
			if (u.origin === DEAD_API) return route.abort(); // the dead save API: refused, like an outage
			console.error(`planet-shots: ABORT — the page tried to reach ${u.href}`);
			stop();
			process.exit(2);
		});
		await page.addInitScript('window.__name = (f) => f;');
		// Clouds off: they are not lap-invariant by design (spec §C1), so the seam-crossing diff must not see them.
		await page.addInitScript(() => localStorage.setItem('minicraft:v1:graphics', JSON.stringify({ clouds: false })));
		await page.goto(`http://localhost:${PORT}/`);
		await page.click('#home-single');
		await page.click('#single-new');
		await page.fill('#w-seed', '3');
		await page.click('#w-create');
		await page.click('#single-play');
		await page.waitForFunction(() => (window as unknown as { __mc?: unknown }).__mc !== undefined, null, { timeout: 90_000 });
		await settle(page);
		check(await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.world.wraps), 'a new world wraps');

		// --- seam crossing vs interior crossing (test 12a) ---
		const crossDiff = async (x0: number, x1: number) => {
			const y = await surfaceY(page, x0, 256) + 25;
			await pose(page, x0, y, 256, -Math.PI / 2, -0.25);
			await settle(page);
			const a = await page.screenshot();
			const lapBefore = await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.renderSpace.lap);
			const camBefore = await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.renderer.camera.position.x);
			// Every frame of the crossing (gate-2 kid N3b): a one-frame pop would hide between two screenshots.
			await page.evaluate(() => {
				const w = window as unknown as { __mc: Mc; __cross?: { maxJump: number; maxMean: number; maxFar: number; frames: number; stop: boolean } };
				const m = w.__mc, rec = { maxJump: 0, maxMean: 0, maxFar: 0, frames: 0, stop: false };
				w.__cross = rec;
				let prev = m.renderer.camera.position.x;
				const step = () => {
					if (rec.stop) return;
					const cx = m.renderer.camera.position.x, cz = m.renderer.camera.position.z;
					rec.maxJump = Math.max(rec.maxJump, Math.abs(cx - prev));
					prev = cx;
					let sum = 0, n = 0;
					for (const mesh of m.renderer.chunkMeshes.values()) {
						const d = Math.hypot(mesh.position.x + 8 - cx, mesh.position.z + 8 - cz);
						sum += d; n++;
						rec.maxFar = Math.max(rec.maxFar, d);
					}
					if (n) rec.maxMean = Math.max(rec.maxMean, sum / n);
					rec.frames++;
					requestAnimationFrame(step);
				};
				requestAnimationFrame(step);
			});
			// Real movement (not a teleport): fly east at tier 1 until x passes x1.
			await page.evaluate(() => { const m = (window as unknown as { __mc: Mc }).__mc; m.player.flySpeedTier = 1; m.keys.forward = true; });
			await page.waitForFunction(([x1, x0]) => { const p = (window as unknown as { __mc: Mc }).__mc.player.position[0]; return x1 < x0 ? p >= x1 && p < 256 : p >= x1; }, [x1, x0] as const, { timeout: 10_000 });
			await page.evaluate(() => { (window as unknown as { __mc: Mc }).__mc.keys.forward = false; });
			await page.waitForTimeout(300);
			const b = await page.screenshot();
			const lapAfter = await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.renderSpace.lap);
			const camAfter = await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.renderer.camera.position.x);
			const frames = await page.evaluate(() => { const w = window as unknown as { __cross: { maxJump: number; maxMean: number; maxFar: number; frames: number; stop: boolean } }; w.__cross.stop = true; return w.__cross; });
			return { diff: await meanAbsDiff(a, b), laps: lapAfter - lapBefore, camJump: Math.abs(camAfter - camBefore), frames };
		};
		const interior = await crossDiff(255.6, 256.2);
		const seam = await crossDiff(511.6, 0.2);
		console.log(`interior diff ${interior.diff.toFixed(2)}, seam diff ${seam.diff.toFixed(2)}`, JSON.stringify(seam.frames));
		check(seam.laps === 1, 'crossing the seam counts one lap');
		check(seam.camJump < 3, `the camera moves continuously across the seam (moved ${seam.camJump.toFixed(2)})`);
		check(seam.diff <= interior.diff * 1.5 + 2, 'crossing the seam changes the picture no more than an interior crossing');
		check(seam.frames.frames > 10 && seam.frames.maxJump < 1, `no frame jumps at the seam (${seam.frames.frames} frames, worst ${seam.frames.maxJump.toFixed(3)})`);
		check(seam.frames.maxMean < 160 && seam.frames.maxFar < 200, `every mounted chunk stays at its image next to the camera (mean ≤ ${seam.frames.maxMean.toFixed(0)}, farthest ${seam.frames.maxFar.toFixed(0)})`);

		// --- looking across the seam vs an interior control (gate-2 kid N3a): a void, a wall or missing chunks across
		// x = 0 shows in BOTH frames of the crossing diff, so compare with a view that has no seam in it ---
		const lookAcross = async (x: number) => {
			const y = (await surfaceY(page, x, 256)) + 25;
			await pose(page, x, y, 256, -Math.PI / 2, -0.25);
			await settle(page);
			return skyFractionLowerHalf(await page.screenshot({ path: `${OUT}/across-${x}.png` }));
		};
		const across = await lookAcross(500);
		const acrossMounted = await page.evaluate(() => { const r = (window as unknown as { __mc: Mc }).__mc.renderer; return r.isMounted(0 * 32 + 16) && r.isMounted(1 * 32 + 16); });
		const control = await lookAcross(244);
		check(acrossMounted, 'at x 500 the chunks across the seam (cx 0 and 1, row 16) are mounted');
		check(Math.abs(across - control) <= 0.05, `looking across the seam shows ground like an interior view (sky in the lower half: ${(across * 100).toFixed(1)} % vs ${(control * 100).toFixed(1)} %)`);

		// --- ground level looks like today (gate-2 kid N3c): where he plays 95 % of the time ---
		await pose(page, 256, Math.max(140, await surfaceY(page, 256, 256)), 256, 0.3, -0.1);
		await settle(page);
		const ground = await page.evaluate(() => { const m = (window as unknown as { __mc: Mc }).__mc; return { k: m.planetUniforms.uCurve.value, vis: m.renderer.farLand.group.visible, tris: m.renderer.farLand.stats().triangles }; });
		check(ground.k < 1e-3, `ground: the curve is gentle (uCurve ${ground.k.toExponential(2)})`);
		check(!ground.vis || ground.tris === 0, 'ground: no far land drawn in the middle of the world');
		const bent = await page.screenshot({ path: `${OUT}/ground-bent.png` });
		await page.evaluate(() => { (window as unknown as { __mc: Mc }).__mc.renderer.planet.forceFlat = true; });
		await page.waitForTimeout(300);
		const flat = await page.screenshot({ path: `${OUT}/ground-flat.png` });
		await page.evaluate(() => { (window as unknown as { __mc: Mc }).__mc.renderer.planet.forceFlat = false; });
		const groundDiff = await meanAbsDiff(bent, flat);
		check(groundDiff < 3, `ground: the bent picture is today's picture (mean diff vs flat ${groundDiff.toFixed(2)})`);

		// --- the GPU draws the bend where the TS twin says (test 13) ---
		await pose(page, 256, 400, 256, 0, -1.0);
		await page.waitForTimeout(500);
		const probe = await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.planetProbe([[256, 120, 150], [300, 150, 120], [200, 130, 100], [256, 200, 60], [330, 121, 200]]));
		for (const [i, r] of probe.entries()) {
			const d = r.gpu ? Math.hypot(r.gpu[0] - r.ts[0], r.gpu[1] - r.ts[1]) : Infinity;
			check(d <= 1.5, `probe ${i}: GPU within 1.5 px of the TS twin (${d.toFixed(2)})`);
		}

		// --- altitude series (test 12b) ---
		for (const y of [140, 256, 400, 600]) {
			await pose(page, 256, y, 256, 0, -1.45);
			await settle(page);
			await page.waitForFunction(() => (window as unknown as { __mc: Mc }).__mc.renderer.farLand.stats().ready || true);
			await page.waitForTimeout(800);
			const png = await page.screenshot({ path: `${OUT}/alt-${y}.png` });
			const u = await page.evaluate(() => { const m = (window as unknown as { __mc: Mc }).__mc; return { k: m.planetUniforms.uCurve.value, s: m.planetUniforms.uSquash.value, fog: m.renderer.scene.fog.far, far: m.renderer.camera.far, fl: m.renderer.farLand.stats() }; });
			console.log(`y ${y}`, JSON.stringify(u));
			if (y === 140) check(u.fog === 88, 'y 140: today’s fog');
			if (y === 600) {
				check(u.s > 0.7 && u.k > 0, 'y 600: bent and squashed');
				check(u.fl.ready && u.fl.triangles > 0 && u.fl.triangles < 100_000, `y 600: far land drawn, ${u.fl.triangles} triangles`);
				const { corners, centre } = await globeShape(png);
				check(corners < 40 && centre > 60, `y 600: space in the corners (${corners.toFixed(0)}), planet in the middle (${centre.toFixed(0)})`);
			}
		}

		// --- the z wall reads as ice (test 12c) ---
		const sy = await surfaceY(page, 256, 2);
		await pose(page, 256, Math.max(sy, 121) + 3, 2, 0, -0.05); // yaw 0 looks toward −z, out of the world
		await settle(page);
		await page.screenshot({ path: `${OUT}/zwall-ground.png` });
		await pose(page, 256, 600, 2, 0, -0.6);
		await settle(page);
		await page.waitForTimeout(800);
		await page.screenshot({ path: `${OUT}/zwall-orbit.png` });
		const ice = await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.renderer.farLand.stats().iceTiles);
		check(ice > 0, `flying at the z wall shows the ice shelf (${ice} ice tiles)`);
		await page.evaluate(() => { const m = (window as unknown as { __mc: Mc }).__mc; m.cam.pitch = 0; m.keys.forward = true; });
		await page.waitForTimeout(1500);
		await page.evaluate(() => { (window as unknown as { __mc: Mc }).__mc.keys.forward = false; });
		const z = await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.player.position[2]);
		check(z >= 0.5, `the z wall still stops him (z ${z.toFixed(2)})`);

		// --- an old build shows on the globe after a reload (re-gate engine N-B2) ---
		// A 10×10 stone roof at y 230 in chunk (5, 5) (seed 3's hill there tops out at y 221), saved while he is at
		// (256, ~600, ~1) by the z wall: 11 chunks away, so after the reload the chunk is in the save but never mounted.
		// Only setPlanetWorld's edits (called after applySave) can put it on the map.
		await page.evaluate(async () => {
			const m = (window as unknown as { __mc: Mc & { world: { setBlock(x: number, y: number, z: number, id: number): void } } }).__mc;
			for (let x = 80; x < 90; x++) for (let z = 80; z < 90; z++) m.world.setBlock(x, 230, z, 3); // 3 = stone
			await m.saveNow();
		});
		await page.reload();
		await page.click('#home-single');
		await page.locator('.world-row').first().click();
		await page.click('#single-play');
		await page.waitForFunction(() => (window as unknown as { __mc?: unknown }).__mc !== undefined, null, { timeout: 90_000 });
		await page.waitForFunction(() => (window as unknown as { __mc: Mc }).__mc.renderer.farLand.stats().ready, null, { timeout: 60_000 });
		const old = await page.evaluate(() => {
			const m = (window as unknown as { __mc: Mc }).__mc;
			return { y: m.renderer.farLand.mapData.rgba[(85 * 512 + 85) * 4 + 3], mounted: m.renderer.isMounted(5 * 32 + 5), py: m.player.position[1] };
		});
		// findSafeSpawn may set him down on the ground by the z wall; chunk (5,5) is 11 chunks away either way.
		check(!old.mounted, `after the reload chunk (5,5) is not mounted (player y ${old.py.toFixed(0)})`);
		check(old.y === 230, `an old build is on the globe after a reload (map y at (85,85): ${old.y}, roof 230)`);
	} finally {
		await browser.close();
		stop();
	}
	if (failures.length) { console.error(`${failures.length} planet check(s) failed`); process.exit(1); }
	console.log('planet: all checks passed');
}

async function settle(page: Page) {
	await page.waitForFunction(() => { const m = (window as unknown as { __mc: Mc }).__mc; return m.loop.stats.streamQueue === 0 && m.loop.stats.mounted >= 40; }, null, { timeout: 120_000 });
}
async function pose(page: Page, x: number, y: number, z: number, yaw: number, pitch: number) {
	await page.evaluate(([x, y, z, yaw, pitch]) => { const m = (window as unknown as { __mc: Mc }).__mc; m.player.flying = true; m.player.vy = 0; m.player.position = [x, y, z]; m.cam.yaw = yaw; m.cam.pitch = pitch; }, [x, y, z, yaw, pitch] as const);
	await page.waitForTimeout(400);
}
async function surfaceY(page: Page, x: number, z: number): Promise<number> {
	return page.evaluate(([x, z]) => { const w = (window as unknown as { __mc: Mc }).__mc.world; for (let y = 255; y > 0; y--) if (w.getBlock(Math.floor(x), y, Math.floor(z)) !== 0) return y + 1; return 121; }, [x, z] as const);
}
async function meanAbsDiff(a: Buffer, b: Buffer): Promise<number> {
	const A = await sharp(a).raw().toBuffer(), B = await sharp(b).raw().toBuffer();
	let s = 0;
	for (let i = 0; i < A.length; i++) s += Math.abs(A[i] - B[i]);
	return s / A.length;
}
/** Fraction of the lower half's pixels within 40 of the sky's colour (the mean of the top 5 % of rows: the camera looks 0.25 rad down, so the top is sky). */
async function skyFractionLowerHalf(png: Buffer): Promise<number> {
	const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
	const W = info.width, H = info.height, C = info.channels;
	let r = 0, g = 0, b = 0, n = 0;
	for (let y = 0; y < Math.floor(H * 0.05); y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * C; r += data[o]; g += data[o + 1]; b += data[o + 2]; n++; }
	r /= n; g /= n; b /= n;
	let sky = 0, m = 0;
	for (let y = Math.floor(H / 2); y < H; y++) for (let x = 0; x < W; x++) {
		const o = (y * W + x) * C;
		if (Math.hypot(data[o] - r, data[o + 1] - g, data[o + 2] - b) < 40) sky++;
		m++;
	}
	return sky / m;
}

/** Mean distance from the space colour in the four corner patches, and in the centre patch. */
async function globeShape(png: Buffer): Promise<{ corners: number; centre: number }> {
	const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
	const space = [0x2c, 0x24, 0x68];
	const patch = (cx: number, cy: number) => {
		let s = 0, n = 0;
		for (let y = cy - 10; y < cy + 10; y++) for (let x = cx - 10; x < cx + 10; x++) {
			const o = (y * info.width + x) * info.channels;
			s += Math.hypot(data[o] - space[0], data[o + 1] - space[1], data[o + 2] - space[2]);
			n++;
		}
		return s / n;
	};
	const W = info.width, H = info.height;
	return { corners: (patch(15, 15) + patch(W - 15, 15) + patch(15, H - 15) + patch(W - 15, H - 15)) / 4, centre: patch(W / 2, H / 2) };
}

main().catch((e) => { console.error(e); process.exit(1); });
```

The thresholds `corners < 40` and `centre > 60` are the spec's "space in the corners, planet in the middle". Before
committing, run the script once and read `alt-600.png`. If the corner colour is lighter (the zenith/horizon mix), set
`space` to the measured corner mean, and record the number in the commit message. The thresholds must stay far
apart. The red case below must still fail.

The same goes for two more numbers: the ground diff threshold (3) and the ±5 % look-across band. Record the
measured values (`ground-bent/flat`, `across-500/244`) in the commit message. If the honest ground diff is above 3,
the bend shows where he plays, and that is a finding for Julien, not a threshold to raise.

- [ ] **Step 3: Run it and show it can go red**

Run: `npm run smoke:planet`
Expected: `planet: all checks passed`, exit 0. Screenshots are in `planet-shots-out/`.

Red checks (each one temporary, then revert):
- `RENDER_SPACE.track` ignores crossings: "crossing the seam counts one lap", the camera-continuity check and the
  per-frame jump check fail.
- Mount chunks at `chunk.cx * 16` and skip `reimage()`: the "every mounted chunk stays at its image" check fails
  (chunk 0 drawn ~512 away).
- `loadNearbyChunks` back to the unwrapped `chunkIndexOrNeg` (A5 regressed): the look-across mounted check fails,
  and the lower half shows sky.
- The GPU probe, at y 400 where the bend moves points by 11–77 px. Gate 2 measured that the literal form and a
  `th < 0.0` series move nothing there (both agree with the twin to ~1e−5 block), so they cannot be the reds.
  - In `PLANET_BEND_GLSL` drop `- hRaw * uSquash` from the `y` line: probe offsets grow far past 1.5 px.
  - Or set `sinc = 1.0` in both branches: the same.
- `PLANET_L = 60` (C1; the curve ~15× at the ground): the ground-diff check fails.
- `selectTiles` skips `tz < 0`: the ice check fails.
- `ceilingFor` returns `height + 56` always: the y 600 checks fail (the player stops at 312).
- Move `renderer.setPlanetWorld(…)` in `main.ts` back next to `setCloudAltitude` (before `applySave`): the old-build
  check fails ("map y at (85,85): 221" or lower — the estimate, not the roof).

- [ ] **Step 4: Perf phases** — `scripts/perf-bench.ts`

Add to `PHASES`' default list after `fly`: `climb,orbit,dive`. Add to `GATES`: `climbSeconds: 14, orbitOver50: 5,
diveOver50: 5`. Add the phases next to `fly` in the runner loop:

```ts
					if (phase === 'climb') runs.push(await climb(page));
					if (phase === 'orbit') runs.push(await move(page, 'orbit', dir.dirX, dir.dirZ, 25, 10));
					if (phase === 'dive') runs.push(await dive(page, dir.dirX, dir.dirZ));
```

and these functions:

```ts
/** Planet worlds: fly straight up at the default tier with real input (physics + boost), from the ground to the ceiling. */
async function climb(page: Page): Promise<PhaseResult & { seconds: number }> {
	const r = await page.evaluate(async () => {
		const mc = (window as unknown as { __mc: { player: { position: number[]; flying: boolean; flySpeedTier: number }; cam: { pitch: number }; keys: { forward: boolean } } }).__mc;
		const b = (window as unknown as { __bench: { reset(): void; take(): Raw } }).__bench;
		mc.player.flying = true; mc.player.flySpeedTier = 2; mc.cam.pitch = Math.PI / 2 - 0.02;
		b.reset();
		const t0 = performance.now();
		mc.keys.forward = true;
		await new Promise<void>((done) => { const step = () => (mc.player.position[1] >= 599 || performance.now() - t0 > 30_000 ? done() : requestAnimationFrame(step)); requestAnimationFrame(step); });
		mc.keys.forward = false;
		const t1 = performance.now();
		return { raw: b.take(), t0, t1 };
	});
	return { ...summarise(r.raw, r.t0, r.t1), seconds: (r.t1 - r.t0) / 1000 };
}

/**
 * Planet worlds (re-gate kid N1 / engine): orbit at tier 5 for 10 s toward a far spot (the ring behind is evicted, the
 * pause keeps the new ground unstreamed), then straight down at tier 5 to the ground. Records the dive's frame
 * health and `refillSeconds`: from the start of the dive until the mounted count reaches the full ring (13 × 13).
 */
async function dive(page: Page, dirX: number, dirZ: number): Promise<PhaseResult & { refillSeconds: number }> {
	await move(page, 'orbit', dirX, dirZ, 25, 10);
	const r = await page.evaluate(async () => {
		const mc = (window as unknown as { __mc: { player: { position: number[]; flying: boolean; flySpeedTier: number }; cam: { pitch: number }; keys: { forward: boolean }; loop: { stats: { mounted: number } } } }).__mc;
		const b = (window as unknown as { __bench: { reset(): void; take(): Raw } }).__bench;
		mc.player.flying = true; mc.player.flySpeedTier = 5; mc.cam.pitch = -Math.PI / 2 + 0.02;
		b.reset();
		const t0 = performance.now();
		let full = -1;
		mc.keys.forward = true;
		await new Promise<void>((done) => {
			const step = () => {
				const now = performance.now();
				if (full < 0 && mc.loop.stats.mounted >= 169) full = now;
				const landed = mc.player.position[1] <= 150;
				if (landed) mc.keys.forward = false;
				if ((landed && full >= 0) || now - t0 > 30_000) return done();
				requestAnimationFrame(step);
			};
			requestAnimationFrame(step);
		});
		mc.keys.forward = false;
		const t1 = performance.now();
		return { raw: b.take(), t0, t1, full };
	});
	return { ...summarise(r.raw, r.t0, r.t1), refillSeconds: r.full < 0 ? Infinity : (r.full - r.t0) / 1000 };
}
```

In `move`, accept the mode `'orbit'`: it is `fly` with `mc.player.position[1] = 600` and tier 5. Its signature type
becomes `'still' | 'walk' | 'fly' | 'orbit'`, and `if (mode === 'fly' || mode === 'orbit') { mc.player.flying = true;
mc.player.flySpeedTier = 5; mc.player.position[1] = mode === 'orbit' ? 600 : 140; }`.

Report rows:

```ts
	if (out.climb) rows.push(`| climb ground → 600, tier 2 (${med('climb', 'seconds').toFixed(1)} s) | ${med('climb', 'longTaskMs').toFixed(0)} | ${med('climb', 'over50')} | ${med('climb', 'fps').toFixed(1)} | ${med('climb', 'p95').toFixed(1)} | ${gate(med('climb', 'seconds') <= GATES.climbSeconds && med('climb', 'over50') <= GATES.flyOver50)} |`);
	if (out.orbit) rows.push(`| orbit y 600, tier 5, 10 s | ${med('orbit', 'longTaskMs').toFixed(0)} | ${med('orbit', 'over50')} | ${med('orbit', 'fps').toFixed(1)} | ${med('orbit', 'p95').toFixed(1)} | ${gate(med('orbit', 'over50') <= GATES.orbitOver50 && med('orbit', 'longTaskMs') <= GATES.flyLongTaskMs)} |`);
	if (out.dive) rows.push(`| dive 600 → ground, tier 5 (ring full after ${med('dive', 'refillSeconds').toFixed(1)} s) | ${med('dive', 'longTaskMs').toFixed(0)} | ${med('dive', 'over50')} | ${med('dive', 'fps').toFixed(1)} | ${med('dive', 'p95').toFixed(1)} | ${gate(med('dive', 'over50') <= GATES.diveOver50)} |`);
```

`--baseline <bench-out/…json>` compares ground level with `main` (spec §7 test 14, "within 5 %"). After the table:

```ts
	const baseline = arg('--baseline', '');
	if (baseline) {
		const base = JSON.parse(readFileSync(baseline, 'utf8')) as Record<string, Array<Record<string, number>>>;
		for (const phase of ['still', 'walk']) {
			if (!out[phase] || !base[phase]) continue;
			const fpsNow = med(phase, 'fps'), fpsBase = median(base[phase].map((r) => r.fps));
			const ok = fpsNow >= fpsBase * 0.95 && med(phase, 'over50') <= median(base[phase].map((r) => r.over50));
			rows.push(`| ${phase} vs baseline | — | — | ${fpsNow.toFixed(1)} vs ${fpsBase.toFixed(1)} | — | ${gate(ok)} |`);
		}
	}
```

(import `readFileSync` from `node:fs`.)

Procedure, documented at the top of `perf-bench.ts`:
1. In a checkout of **c4ed8d3** (`staging`, what is live: `git worktree add <tmp> c4ed8d3`), run
   `xvfb-run -a npm run perf:bench -- --phases still,walk --port 5174`.
2. In `planet`, run `xvfb-run -a npm run perf:bench -- --phases still,walk,fly,climb,orbit,dive --baseline <c4ed8d3's bench-out json>`.

Both use seed 3, which is a wrap world on `planet` (gen 4) and a flat v3 world on c4ed8d3.

- [ ] **Step 5: Run the bench**

Run (planet worktree): `xvfb-run -a npm run perf:bench -- --phases still,walk,fly,climb,orbit,dive --reps 4 --baseline <path>`
Expected:
- every row `ok`;
- `climb` ≈ 12 s (gate 14 s);
- `dive`: `over50` within the gate; `refillSeconds` is a **recorded number, not a gate** — write it in the commit
  message and in `docs/performance.md`. It is how long, after a dive from orbit, holes may show at the edge of view
  (collision is always real: `getBlock` generates). If it exceeds the dive's own duration by more than 3 s, that is a
  finding for Julien;
- `still`/`walk` within 5 % fps of c4ed8d3. Far land is hidden at ground level away from the z walls, so the only
  per-frame cost is `reimage` plus the uniform writes. `orbit` streams no new chunks above `STREAM_PAUSE_EYE_Y`.

If `orbit` fails `over50`, lower `REBUILDS_PER_FRAME` to 2 in `far-land.ts` and re-run. Report both results.

Red check: set `BOOST_SCALE = 400` (C1). The `climb` row fails (> 14 s). Revert.

- [ ] **Step 6: Commit**

```bash
git add src/dev/planet-probe.ts scripts/planet-shots.ts scripts/perf-bench.ts src/main.ts package.json .gitignore
git commit -m "test(planet): headless seam/altitude/ice checks, GPU bend probe, climb and orbit perf phases"
```

---

## Review Focus (section C)

1. **Teleports and respawns in a wrap world** (the bed or MP "near" spawn moves the player more than 256 blocks):
   - `track` reads the jump as a crossing and changes the lap;
   - `reimage` puts every mounted chunk at its image next to the new camera every frame;
   - nothing is drawn 512 blocks away.

   Covered by `reimage` running every frame, and by C8's per-frame crossing check: every mounted chunk stays within
   200 of the camera, mean under 160.
2. **Descending fast from orbit to a build:** the curvature must already be at most the ground value when blocks come
   within reach. Covered by the C7a "never exceeds the curve of the actual height" test.
3. **A friend flying beside you at y 400:** avatars are not squashed, so the friend is drawn beside you, not 80
   blocks below. Covered by `wirePlanet(…, { squash: false })` in player-rig and the remote-players label test.
4. **mp-e2e projects avatar mesh points with the render camera** (scripts/mp-e2e.ts ~497). With the bend on, a
   projected point is off by the bend at that distance, under 0.05 block within 6 blocks. Its avatars stand a few
   blocks away. If an mp-e2e click lands off by a pixel on `planet`, project `bendPoint(p)` there instead.
5. **Graphics switch toggled while above 312:**
   - the player is clamped down to 312 on the next tick;
   - fog drops back to 40/88, which at y 312 is all fog.

   That is acceptable (the switch is in the Esc menu). C7c's Review Focus #2 test pins it: one update brings him to
   312, still flying, and a held jump never exceeds it.
