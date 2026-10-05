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
- Ceiling 600 on wrap worlds with far land on; 312 (`height + 56`) otherwise. Vertical-only boost, ≈ 12 s from y 140 to 600 at tier 2.
- Graphics row text: "See far away when flying high (slower)". Refusal text: "This world needs a newer version of the game."
- `CLIENT_VERSION = 2`; server `supportedGen = {3, 4}`; gen check in `Registry.Join` before takeover; never refuse a newer hello.
- **Safety:** no `.env.local` in the worktree; every vite/Playwright run uses its own port, a dead local save-API address, and aborts non-localhost requests. Never contact `noah.leap-forward.ca`, `minicraft-server.leap-forward.ca`, the live server, tunnel or `mcbot-*` units. Stop servers with `fuser -k <port>/tcp` only. Headless browsers only.
- **Git:** stage explicit paths only (never `git add -A` / `git add .`); never commit `.claude/agent-memory/` or probe files. In parallel phases implementers do **not** commit — the phase's commit step commits each task's listed files separately with the task's commit message.

## Merge corrections (override the section text where they differ)

1. `isKnownGen` is created in **G1** (knows 1, 2, 3); **G2** extends it to 4. `worldWraps` is in G1. So A-tasks and B2 depend on G1 only.
2. `planet-view.ts` lives at `src/engine/world/planet-view.ts` (engine never imports game), as section C says.
3. **C7b** must construct `new PoseBuffer({ wraps: world.wraps })` in `remote-players.ts` and feed the avatar's render-space x to `player-anim` `step()`; C7b depends on **B3**. Add to C7b's remote-players test: a friend crossing x 511.9 → 0.1 is drawn at render x within 1 block of the previous frame.
4. Spec amendments (applied to the spec in the same commit as this plan): v4 **clips** geodes at the seam instead of removing them (removal changed columns ≥ 16); on save, player x is **wrapped** to canonical instead of refusing the save; remote avatars and labels are bent but **not squashed**.
5. Section A's tasks consume `nearImageX(x, ref, wraps)` from `coords.ts` (A1) — added to the shared interfaces.

## Review Focus

The five inputs most likely to bite a player that no section test pinned (each now has a test in the owning task):

1. **Leaving a planet world for a v2 world in the same session** (Quit to Menu → open an old world): the bend must be exactly off (`uCurve = 0`, fog 40/88, far land hidden, ceiling 312). Owner **C7a**: test that `PlanetFrame.setWorld(false, 64)` after a wrap world at y 500 yields `uCurve === 0 && uSquash === 0 && fog.far === 88 && !farLandVisible`.
2. **Switching "See far away…" off while above y 312**: the player must end at y ≤ 312, not stuck in the clamp nor inside a block, and flying keeps working. Owner **C7c**: Player test at y 500 → set ceiling 312 → one update → `y === 312`, `flying` unchanged; the next update with jump held does not exceed 312.
3. **A save made at y 450 opened on a device with the switch off** (ceiling 312): load must place the player at ≤ 312 in air. Owner **C7c**: `sanitizeSpawn([100, 450, 100], 256, { wraps: true, ceiling: 312 })[1] === 312`.
4. **Placing a block while standing on the seam** (player box straddling x = 0): the placement-overlap check must see the player across the seam (no block placed inside the player at x = 511). Owner **A4**: player at x = 0.1 (box −0.2..0.4), place at x = 511, y = feet → refused; place at x = 510 → allowed.
5. **Multiplayer "near" spawn onto a friend standing across the seam** (friend at x = 511.8, kid's chunk at 0): spawn lands canonical within 3 blocks of the friend (wrapped distance), never at x = 0.5 by clamp. Owner **A6** (`resolveNear` test).

## Execution order (Workflow phases)

Tasks in one phase run in parallel and own disjoint files. A phase starts when every task it depends on is committed. After each phase: one review agent runs the phase's tests, re-runs each task's named "red" breakage on a scratch copy to confirm the instrument fails, reviews the diff against the spec, and reports Critical/Important issues only; fixes loop only on those.

| Phase | Tasks (parallel) | Shared-file notes |
|---|---|---|
| 0 | A0, G1, B1, C1 | B1 = Go server only; C1 = new pure file |
| 1 | A1, G2, A8, C2 | A1: coords/world/raycast; G2: v3/* + generation.ts; A8: api/ |
| 2 | A2, A3, A4, A5, B2, B3, C3, C4, C5 | A5 owns `loop.ts`; A4 owns `net/mp-sync.ts`; B2 owns `net/protocol.ts`, `net/mp-client.ts` |
| 3 | A6, C6, B4 | A6 owns `player.ts`, `safe-spawn.ts`, `main.ts` (Minimap call only) |
| 4 | A7, C7a, B5 | A7 owns `main.ts` (`startMultiplayer`/`onSnapshot`); C7a owns `renderer.ts`, `camera.ts`, `loop.ts` (`tickBody`) |
| 5 | C7b, A9 | |
| 6 | C7c | owns `main.ts`, `player.ts`, `safe-spawn.ts`, `renderer.ts` (farLand line), graphics settings |
| 7 | B6, C8 | B6 owns `scripts/mp-e2e.ts`, `scripts/menu-smoke.ts`; C8 owns `main.ts` (`__mc.planetProbe`), `scripts/perf-bench.ts`, `package.json` |
| 8 | G3 | switch-on: `NEWEST_GEN_VERSION = 4` — only after A1, A7, B1, B6 |
| 9 | B7 + final verification | docs/runbook; full `npx vitest run`, `go test ./...` in server/, bots tests, mp e2e, picture tests, perf bench; whole-branch review |

`package.json` is touched by A9 (phase 5) and C8 (phase 7) — never in the same phase.

---

# Section A


Covers spec §A1–A4, §A6, §A7 and §7 tests 3–7, 9–11. All paths are relative to the worktree
`/home/julien/Projects/Minicraft/.claude/worktrees/planet`. Tabs for indentation (1 tab = 4 spaces).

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
| `src/persistence/*` (new `gen-guard.ts`, `save-guard.ts`; `errors.ts`, `dual.ts`, `localStorage.ts`), `src/game/continue-policy.ts`, `src/game/apply-save.ts`, `src/main.ts` (only `startMultiplayer`'s `onSnapshot`) | A7 |

`src/main.ts` is touched by A6 and A7 (one line / one handler each): run A6 before A7, or serialise them.
| `api/src/handlers.ts` | A8 |
| `scripts/planet-gen-guard.ts`, `scripts/lib/local-only.ts` | A0 (lib), A9 (script) |

**Shared with other sections:** `src/game/loop.ts` and `src/main.ts` are also edited by section C (render space,
ceiling). A5 and A7 must land before any section-C task that edits those files. `src/game/player.ts` is edited by A6;
section C only *sets* `player.ceiling` (from `main.ts`), it does not edit `player.ts`.

**Produces (for other sections):**
- `coords.ts`: `WRAP_X`, `wrapX`, `wrapCx`, `wrapDeltaX`, `chunkDistX`, `nearImageX(x, ref, wraps)` (new, not in
  INTERFACES.md: the nearest image of `x` to `ref`; section C may use it for render-space placement).
- `World`: `wraps`, `resolve`, `canonX`, `chunkIndexOf(cx, cz): number` (−1 outside; wraps cx on wrap worlds).
- `Player.ceiling: number | null` (null = `skyCeilingY(height)`); `sanitizeSpawn(pos, height, opts?: { wraps?: boolean; ceiling?: number })`.
- `makeLoop` options `genVersion?: number` and `spawn?: [number, number, number]` in `src/game/test-loop.ts`.
- `persistence/gen-guard.ts`: `NEWER_GAME_MESSAGE`, `unknownGen(meta)`; `persistence/errors.ts`: `SaveTooNew`.
- `scripts/lib/local-only.ts`: `DEAD_API`, `guardLocalOnly(page)`.

**Consumes from section G:** `worldWraps(genVersion: number): boolean` and `isKnownGen(g: unknown): g is 1|2|3|4`
from `src/engine/world/generation.ts` (task G1). Every A-task except A0 and A8 depends on G1.

---

### Task A0: Worktree safety and test prerequisites

**Files:**
- Create: `scripts/lib/local-only.ts`
- Generated (gitignored, never committed): `public/atlas.json`, `public/atlas.png`

**Interfaces:**
- Produces: `export const DEAD_API = 'http://127.0.0.1:9099'`; `export async function guardLocalOnly(page: Page): Promise<string[]>`
  (aborts every request whose host is not `localhost`/`127.0.0.1` and returns the live list of aborted URLs).
- Consumes: nothing.

**Depends on:** nothing. Must run first in the whole plan.

- [ ] **Step 1: Verify the worktree cannot reach production**

```bash
cd /home/julien/Projects/Minicraft/.claude/worktrees/planet
test ! -e .env.local && echo "OK: no .env.local" || { echo "STOP: .env.local exists in the planet worktree"; exit 1; }
git check-ignore -q .env.local && echo "OK: .env.local is ignored"
```
Expected: both `OK` lines. If `.env.local` exists, STOP and tell the coordinator (it points the dev server at Noah's cloud saves).

- [ ] **Step 2: Build the atlas (needed by the worker/mesher tests and every headless run)**

```bash
npm run build-atlas
ls -la public/atlas.json public/atlas.png
git status --short public/   # expected: empty (both files are gitignored)
```

- [ ] **Step 3: Write the shared local-only helper**

`scripts/lib/local-only.ts`:
```ts
// Shared by the planet scripts: never let a headless page reach anything but this machine.
// The save API is pointed at a dead local port (vite env), and every non-local request is aborted.
import type { Page } from 'playwright';

export const DEAD_API = 'http://127.0.0.1:9099';

/** Aborts every request whose host is not localhost/127.0.0.1. Returns the (live) list of aborted URLs. */
export async function guardLocalOnly(page: Page): Promise<string[]> {
	const aborted: string[] = [];
	await page.route('**/*', (route) => {
		const host = new URL(route.request().url()).hostname;
		if (host !== 'localhost' && host !== '127.0.0.1') {
			aborted.push(route.request().url());
			return route.abort();
		}
		return route.continue();
	});
	return aborted;
}
```

- [ ] **Step 4: Typecheck and commit**

```bash
npx tsc --noEmit -p tsconfig.json 2>&1 | grep -c "scripts/lib/local-only" || true   # expected 0 (scripts may be outside the project; then run: npx tsx -e "import('./scripts/lib/local-only.ts').then(m=>console.log(m.DEAD_API))")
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
	it('nearImageX picks the image of x closest to ref', () => {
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

/** The image x + 512·k closest to `ref` (wrap worlds); `x` itself otherwise. */
export function nearImageX(x: number, ref: number, wraps: boolean): number {
	return wraps ? ref + wrapDeltaX(x - ref) : x;
}
```
(`WORLD_SIZE_X` and `WORLD_CHUNKS_X` are defined above in the same file; keep the new block after them.)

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
	// (here: the read cap throws). Green: the BFS sees ~7 k canonical cells and stops.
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
		for (let i = 0; i < 40; i++) s.tick(0.5);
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
   - Grep afterwards: `grep -nE "x \+ d|x \+ 1|x - 1|\+ ddx" src/game/liquid-scheduler.ts` must show only wrapped forms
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
Expected: FAIL on the sphere, dome, lake, placement and overlay tests (the MpSync test is already green after A1,
because `World` now canonicalises — it is red on `main`; note this in the commit body).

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

**Depends on:** A1, A4. **Runs before** any section-C task that edits `loop.ts`.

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
import { makeLoop } from './test-loop';
import { chunkIndex, indexOf } from '../engine/world/coords';
import { BLOCK_BY_NAME, AIR } from '../data/blocks.data';
import { MpSync } from '../net/mp-sync';
import type { World } from '../engine/world/world';

const STONE = BLOCK_BY_NAME['stone'].id;
const TNT = BLOCK_BY_NAME['tnt'].id;
const CZ = 18;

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
	it('a player in chunk 31 streams, meshes and keeps chunk 0', { timeout: 120_000 }, () => {
		const { world, tick, meshes } = makeLoop({ seed: 3, genVersion: 3, spawn: [504.5, 200, CZ * 16 + 8.5] });
		expect(world.wraps).toBe(true);
		const want = chunkIndex(0, CZ);
		let mountedAt = -1;
		for (let i = 0; i < 600 && mountedAt < 0; i++) { tick(1 / 60); if (meshes().has(want)) mountedAt = i; }
		expect(mountedAt).toBeGreaterThanOrEqual(0);
		for (let i = 0; i < 120; i++) tick(1 / 60);
		expect(meshes().has(want)).toBe(true);
		expect(world.getChunk(0, CZ)).toBeDefined();
	});

	// Red on main: removeBlocks / placeBlocks skip x = -1 and 512 (inBounds), so the op sets are empty.
	it('remove and place across the seam produce canonical ops including the across-seam cell', () => {
		const { loop, world, player } = makeLoop({ seed: 3, genVersion: 3, spawn: [256.5, 200, 256.5] });
		clear(world, [31, 0]);
		player.position = [5.5, 100, CZ * 16 + 8.5];
		world.setBlock(511, 100, CZ * 16 + 2, STONE);
		const flush = opsOf(world);
		const z = CZ * 16 + 2;
		const { removed } = loop.removeBlocks([{ x: -1, y: 100, z }], { x: -1, y: 100, z });
		expect(removed).toEqual([{ x: 511, y: 100, z, blockId: STONE }]);
		const { placed } = loop.placeBlocks([{ x: 512, y: 101, z }], STONE, { x: 512, y: 101, z });
		expect(placed).toEqual([{ x: 0, y: 101, z }]);
		const ops = flush();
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
		const flush = opsOf(world);
		expect(loop.ignite({ x: 511, y: 100, z, face: 'py', distance: 1 }, 0)).toBe(true);
		loop.simulate(3.5);
		const ops = flush();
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
});
```

- [ ] **Step 3: Run to verify red**

Run: `npx vitest run src/game/chunk-scheduler.test.ts src/game/seam-loop.test.ts`
Expected: FAIL — scheduler `expected 31 to be 1`; streaming `mountedAt` stays −1; ops tests `removed` is `[]`;
lift test `y` stays 100.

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

After editing: `grep -n "chunkIndexOrNeg\|inBounds(" src/game/loop.ts` must print nothing.

- [ ] **Step 6: Run to verify green, and the whole loop suite**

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
import { wrapDeltaX } from '../engine/world/coords';

const FWD = new THREE.Vector3(0, 0, -1);
const RIGHT = new THREE.Vector3(1, 0, 0);
const left = (): Keys => ({ forward: false, back: false, left: true, right: false, jump: false });

describe('the player across the seam (spec §A4)', () => {
	// Red on main: sanitizeSpawn clamps x to 0.5 (the invisible wall).
	it('flying west from x = 0.2 comes out at x ≈ 511.x on a wrap world', () => {
		const w = new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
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
	it('sanitizeSpawn wraps x, clamps z, and honours an explicit ceiling', () => {
		expect(sanitizeSpawn([-0.25, 100, 600], 256, { wraps: true })).toEqual([511.75, 100, 511.5]);
		expect(sanitizeSpawn([-0.25, 100, 5], 256)).toEqual([0.5, 100, 5]);
		expect(sanitizeSpawn([5, 900, 5], 256, { wraps: true, ceiling: 600 })[1]).toBe(600);
		expect(sanitizeSpawn([5, 900, 5], 256, { wraps: true })[1]).toBe(skyCeilingY(256));
	});
	it('Player.ceiling, when set, is the clamp', () => {
		const w = new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
		const p = new Player([100.5, 590, 300.5], w.height);
		p.ceiling = 600;
		p.toggleFly();
		p.update(1 / 20, w, { forward: true, back: false, left: false, right: false, jump: false }, new THREE.Vector3(0, 1, 0), RIGHT);
		expect(p.position[1]).toBeGreaterThan(590);
		expect(p.position[1]).toBeLessThanOrEqual(600);
	});
	// Red on main: findSafeSpawn's spiral skips nx < 0 and returns raw x.
	it('findSafeSpawn near the seam returns canonical x', () => {
		const w = new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
		const s = findSafeSpawn(w, [-0.5, 255, 300.5]);
		expect(s[0]).toBeGreaterThanOrEqual(0);
		expect(s[0]).toBeLessThan(512);
	});
});

describe('minimap marker across the seam', () => {
	// Red on main (drawDot passes raw o.x): a friend 2 blocks east across the seam is pinned to the west rim.
	it('a friend at x = 1 seen from x = 511 is 2 blocks east, not 510 west', () => {
		const px = 511, ox = 1;
		const p = toMap(px, 300, 0, px + wrapDeltaX(ox - px), 300, 48, 60);
		expect(p.clamped).toBe(false);
		expect(p.x).toBeGreaterThan(0);
	});
});
```
(The minimap test pins the formula `drawDot` must use; the `drawDot` change itself is a one-liner checked in review.)

- [ ] **Step 2: Run to verify red**

Run: `npx vitest run src/game/seam-player.test.ts`
Expected: FAIL — `expected 0.5 to be greater than 505`, `sanitizeSpawn` 3rd argument ignored, `p.ceiling` clamp at 312.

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
		const ox = this.wraps ? px + wrapDeltaX(o.x - px) : o.x;
		const p = toMap(px, pz, yaw, ox, o.z, MAP_RADIUS_BLOCKS, RADIUS);
```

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
- Modify: `src/main.ts` — inside `startMultiplayer`, the `onSnapshot` handler only
- Test: `src/persistence/gen-guard.test.ts`, `src/persistence/save-guard.test.ts` (new)

**Interfaces:**
- Consumes: `isKnownGen`, `worldWraps` (G1); `wrapX` (A1).
- Produces:
  ```ts
  // gen-guard.ts
  export const NEWER_GAME_MESSAGE = 'This world needs a newer version of the game.';
  export function unknownGen(meta: { genVersion?: unknown } | null | undefined): boolean;
  // errors.ts
  export class SaveTooNew extends Error {}            // name 'SaveTooNew'
  // save-guard.ts
  export function checkSnapshot(save: WorldSave, wraps: boolean): string | null;   // null = ok
  export function canonicalPlayer(save: WorldSave, wraps: boolean): WorldSave;     // player.x wrapped on wrap worlds
  ```

**Depends on:** G1, A1.

**Spec deviation to flag at gate 2:** spec §A7 says the save guard refuses a snapshot whose player x is not canonical.
This plan *normalises* player x instead (wraps it) and refuses only for bad chunks. Reason: a refused save loses every
edit of the session, while a non-canonical player x is harmless (loading sanitises it) — refusing would turn a
cosmetic bug into data loss. Chunks are still refused, because a stray chunk coordinate bricks a local world.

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
		listWorlds: async () => [], deleteWorld: async () => { writes.push('DELETE'); },
		markUnsynced: () => {}, generationFor: () => '9',
		encode: (s: WorldSave) => new LocalStorageAdapter(new MemStorage() as unknown as Storage).encode(s),
	} as unknown as CloudAdapter;
}

// Spec §A6 / §7 test 10. Red on main: the diverging fixture forks (a new local world + a PUT) and stamps, and
// gen 99 is returned as a loadable world (the RangeError only comes later, in the game).
describe('unknown generator versions fail closed before anything is written', () => {
	const cases: Array<{ name: string; local: WorldSave | null; cloud: WorldSave | null }> = [
		{ name: 'local only', local: v3(99), cloud: null },
		{ name: 'cloud only', local: null, cloud: v3(99) },
		{ name: 'both, same chunks', local: v3(99), cloud: v3(99, { updatedAt: 1000 }) },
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

/** One sentence a child can hand to a parent (planet spec §A6). */
export const NEWER_GAME_MESSAGE = 'This world needs a newer version of the game.';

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

- [ ] **Step 7: Multiplayer welcome (the only `main.ts` edit in section A)**

In `startMultiplayer`, inside `onSnapshot`, immediately after `if (settled || !welcome) return;`:
```ts
				// Planet spec §A6: a world from a newer generator is refused here, before any World is built.
				if (!isKnownGen(welcome.world.gen)) {
					settled = true;
					clearTimeout(timer);
					client.close();
					showMenu(NEWER_GAME_MESSAGE);
					return;
				}
```
Imports in `main.ts`: `isKnownGen` (next to `NEWEST_GEN_VERSION`), `NEWER_GAME_MESSAGE` from
`./persistence/gen-guard`. (The bot SDK's welcome path, `packages/minicraft-bot/src/bot-world.ts`, is section B.)

- [ ] **Step 8: Run to verify green**

Run: `npx vitest run src/persistence/ src/game/continue-policy.test.ts src/game/apply-save.test.ts`
Expected: PASS. Then `npx tsc -p tsconfig.json --noEmit` — expected: no errors.

- [ ] **Step 9: Commit**

```bash
git add src/persistence/gen-guard.ts src/persistence/save-guard.ts src/persistence/errors.ts src/persistence/dual.ts src/persistence/localStorage.ts src/persistence/gen-guard.test.ts src/persistence/save-guard.test.ts src/game/continue-policy.ts src/game/apply-save.ts src/main.ts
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

Append to the `/v3` describe block of `api/src/handlers.test.ts` (it already has a `putV3(w, headers)` helper at
≈ line 202 — use whatever that helper is named there):
```ts
	// Planet spec §A7: "v3 is frozen" insurance. Red on main: the 4 → 3 PUT answers 200 and relabels the world.
	it('refuses a PUT that changes an existing world’s genVersion or height', async () => {
		const w = validWireV3({ genVersion: 4 });
		const first = await putV3(w).expect(200);
		const gen = String(first.body.generation);
		const relabel = await putV3({ ...w, genVersion: 3, updatedAt: w.updatedAt + 1 }, { 'If-Match': gen }).expect(400);
		expect(relabel.body.code).toBe('IDENTITY_CHANGED');
		const stored = await request(app).get(`/v3/worlds/${w.id}`).expect(200);
		expect(stored.body.genVersion).toBe(4);
		await putV3({ ...w, updatedAt: w.updatedAt + 2 }, { 'If-Match': gen }).expect(200);
	});
```

- [ ] **Step 2: Run to verify red**

Run: `npx vitest run api/src/handlers.test.ts`
Expected: FAIL — `expected 400 "Bad Request", got 200 "OK"`.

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

- [ ] **Step 5: Commit**

```bash
git add api/src/handlers.ts api/src/handlers.test.ts
git commit -m "feat(api): refuse a PUT that changes a world's height or generator"
```

---

### Task A9: Browser check — old and new bundles meeting gen-4 / gen-99 worlds (spec §7 tests 9, 10)

**Files:**
- Create: `scripts/planet-gen-guard.ts`
- Modify: `package.json` (script `"check:gen-guard": "tsx scripts/planet-gen-guard.ts"`)

**Interfaces:** Consumes `DEAD_API`-style isolation (`scripts/lib/local-only.ts`, A0), `encodeChunk`
(`src/persistence/codec.ts`). CLI: `--root <dir>` (the checkout whose bundle to run; default the worktree),
`--gen <n>` (genVersion of the fixtures), `--expect old|new`, `--port <n>`.

**Depends on:** A0, A7.

What it asserts:
- `--expect old` (run against a `main` checkout with `--gen 4`, spec test 9): for every fixture, no chunk key of the
  world changes or disappears, and no PUT/DELETE targets the world's id (forks and stamps are allowed).
- `--expect new` (run against this branch with `--gen 99`, spec test 10): for every fixture, the menu shows
  `This world needs a newer version of the game.`, no localStorage key changes at all (apart from `minicraft:v1:menu`),
  and the mock API receives no PUT/DELETE.
- Both: zero non-localhost requests (the page is guarded) — any is a failure.

**Red demonstrations (record both in the commit body):**
- `--root <main checkout> --gen 99 --expect new` FAILS on the "diverging" fixture (main forks and PUTs a copy).
- For `--expect old`: make a scratch copy of the main checkout, add `void autosave.saveNow?.()` (or the real autosave
  entry point found by `grep -n "markDirty\|saveNow" src/main.ts`) right after `applySave(world, save)` in
  `startGame`; the script must FAIL on it ("chunk keys changed").

- [ ] **Step 1: Create a `main` checkout to run against (outside the repo tree)**

```bash
MAINCO=/tmp/claude-1000/-home-julien-Projects-Minicraft/c0c05026-3142-4679-8301-faf01906ca5d/scratchpad/main-bc8e007
git worktree add --detach "$MAINCO" bc8e007
ln -s /home/julien/Projects/Minicraft/.claude/worktrees/planet/node_modules "$MAINCO/node_modules"
cp public/atlas.json public/atlas.png "$MAINCO/public/"
```

- [ ] **Step 2: Write the script**

`scripts/planet-gen-guard.ts`:
```ts
// Planet spec §7 tests 9 and 10: a bundle opening worlds made by a generator it may not know.
// Starts its OWN vite (--root) with the save API on a local mock, drives HEADLESS Chromium, and blocks every
// non-local request. Never touches production. Usage:
//   npx tsx scripts/planet-gen-guard.ts --root <checkout> --gen 4  --expect old   (test 9, run against main)
//   npx tsx scripts/planet-gen-guard.ts --root .          --gen 99 --expect new   (test 10, this branch)
import { chromium, type Page } from 'playwright';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { parseArgs } from 'node:util';
import { encodeChunk } from '../src/persistence/codec';
import { guardLocalOnly } from './lib/local-only';

const { values } = parseArgs({ options: { root: { type: 'string', default: '.' }, gen: { type: 'string', default: '99' }, expect: { type: 'string', default: 'new' }, port: { type: 'string', default: '5197' }, 'api-port': { type: 'string', default: '9312' } } });
const ROOT = values.root!, GEN = Number(values.gen), EXPECT = values.expect as 'old' | 'new';
const PORT = Number(values.port), API_PORT = Number(values['api-port']);
const BASE = `http://localhost:${PORT}/`;
const ID = '11111111-2222-4333-8444-555555555555';
const MESSAGE = 'This world needs a newer version of the game.';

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
		if (m) {
			writes.push(`${req.method} ${m[2]}`);
			res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ generation: '999', updatedAt: 1 }));
		}
		res.writeHead(404, CORS); res.end();
	});
});

const dump = (p: Page) => p.evaluate(() => { const o: Record<string, string> = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; o[k] = localStorage.getItem(k)!; } return o; });
const failures: string[] = [];
api.listen(API_PORT, '127.0.0.1');
const dev = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: ROOT, env: { ...process.env, VITE_MINICRAFT_API_URL: `http://127.0.0.1:${API_PORT}`, VITE_MINICRAFT_MP_URL: '', VITE_MINICRAFT_MP_TOKEN: '' }, stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-dev.pid!, 'SIGTERM'); } catch { /* gone */ } api.close(); };
try {
	for (let i = 0; i < 60; i++) { try { await fetch(BASE); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
	const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
	for (const f of FIXTURES) {
		cloud = f.cloud; writes = [];
		const ctx = await browser.newContext();
		const page = await ctx.newPage();
		const offhost = await guardLocalOnly(page);
		await page.goto(BASE);
		await page.evaluate((l) => { localStorage.clear(); for (const [k, v] of Object.entries(l)) localStorage.setItem(k, v); }, f.local);
		await page.reload();
		await page.waitForSelector('#home-single', { timeout: 60_000 });
		const before = await dump(page);
		// Open the world from the Single Player list (the same clicks the kid makes).
		await page.click('#home-single');
		await page.getByText('Gen World').first().click();
		await page.waitForTimeout(6000);
		const after = await dump(page);
		const text = await page.evaluate(() => document.body.innerText);
		const changed = Object.keys({ ...before, ...after }).filter((k) => k !== 'minicraft:v1:menu' && before[k] !== after[k]);
		const ownChunkChanged = changed.filter((k) => k.startsWith(`minicraft:v3:world:${ID}:chunk:`));
		const ownWrites = writes.filter((w) => w.endsWith(ID));
		if (offhost.length) failures.push(`${f.name}: non-local requests ${offhost.join(', ')}`);
		if (EXPECT === 'old') {
			if (ownChunkChanged.length) failures.push(`${f.name}: chunk keys changed: ${ownChunkChanged.join(', ')}`);
			if (ownWrites.length) failures.push(`${f.name}: wrote to the world's id: ${ownWrites.join(', ')}`);
		} else {
			if (!text.includes(MESSAGE)) failures.push(`${f.name}: message not shown`);
			if (changed.length) failures.push(`${f.name}: localStorage changed: ${changed.join(', ')}`);
			if (writes.length) failures.push(`${f.name}: API writes: ${writes.join(', ')}`);
		}
		console.log(`${f.name}: changed=${changed.length} writes=${writes.length}`);
		await ctx.close();
	}
	await browser.close();
} finally {
	stop();
}
if (failures.length) { console.error('FAIL\n' + failures.join('\n')); process.exit(1); }
console.log('PASS');
```
(The selectors `#home-single` and the world-row click are taken from `scripts/menu-smoke.ts`; if the Single Player
list needs a different click path, copy it from there.)

- [ ] **Step 3: Run the red demonstrations, then the real checks**

```bash
MAINCO=/tmp/claude-1000/-home-julien-Projects-Minicraft/c0c05026-3142-4679-8301-faf01906ca5d/scratchpad/main-bc8e007
npx tsx scripts/planet-gen-guard.ts --root "$MAINCO" --gen 99 --expect new   # expected: FAIL (diverging fixture forks)
npx tsx scripts/planet-gen-guard.ts --root "$MAINCO" --gen 4  --expect old   # expected: PASS (spec test 9)
npx tsx scripts/planet-gen-guard.ts --root .          --gen 99 --expect new   # expected: PASS (spec test 10)
```
Stop any leftover server by port only: `fuser -k 5197/tcp 9312/tcp` (never `pkill`).

- [ ] **Step 4: Commit and clean up**

```bash
git add scripts/planet-gen-guard.ts package.json
git commit -m "test(planet): browser check for unknown/newer generators against old and new bundles"
git worktree remove --force /tmp/claude-1000/-home-julien-Projects-Minicraft/c0c05026-3142-4679-8301-faf01906ca5d/scratchpad/main-bc8e007
```

---

## Section-A review focus (inputs no task's tests exercise directly)

1. **A position exactly on the seam** (`x = 0.0` or `511.999…`, from a save or a remote pose): `sanitizeSpawn`,
   `findSafeSpawn` and `Player.update` must keep it canonical, never 512. Covered by `wrapX(-1e-14)` and the
   `sanitizeSpawn` test; add `expect(sanitizeSpawn([512, 100, 5], 256, { wraps: true })[0]).toBe(0)` to
   `seam-player.test.ts` (A6).
2. **A chunk evicted between a write and the flush**, at the seam: `MpSync.flushFrame` falls back to the snapshot by
   canonical key. Add to `seam-edits.test.ts` (A4): write at x = −1, `world.dropChunk(31, CZ)`, flush, assert op x = 511.
3. **Lamp colours across the seam** (`LightRegistry` keys): a lamp placed at x = −1 via `loop.placeBlock` must register
   under 511 so `applyLightUpdate` reads the colour back. Add to `seam-loop.test.ts` (A5): place a lamp with colour
   `#ff0000` across the seam using a `makeLoop({ lights })` registry, then assert `lights.getColor(511, …) === '#ff0000'`.
4. **v1/v2 worlds are byte-for-byte unchanged** after A1–A6: the full existing suite (`npx vitest run`) is the guard;
   the A-section finish line is the whole suite green plus `npx tsc -p tsconfig.json --noEmit` clean.
5. **An area-mining (multi-block tool) crack across the seam**: the area cells come from `hit` + offsets and reach
   `removeBlocks` raw; the A5 remove test covers the path with raw −1 / 512 cells.

# Section G


Spec: `docs/superpowers/specs/2026-10-04-planet-worlds-design.md` §A5, §A6 (isKnownGen), §7 tests 1–2.
Worktree: `/home/julien/Projects/Minicraft/.claude/worktrees/planet`. Tabs (1 tab = 4 spaces). Tests: `npx vitest run <path>`.

## What was measured before writing this section (prototype in scratchpad `plan/g-probes/proto`, never in the repo)

- **v3 fingerprint** computed at the current tree (src identical to `main` bc8e007): seeds 1, 2, 12345, all 1024 chunks
  through `generateChunk(c, seed, 3)`. The literals below come from that run. Runtime is 10.2–10.7 s for 3 seeds in
  one process. Red: changing `LAVA_Y = 10` → `11` changes seed 2's hash to `768186486f5c…`.
- **v4 prototype**, exactly the code given in G2. The invariant (v4 == v3 for every column with dSeam ≥ 16; within
  dSeam < 4 solid to y 103, water y 104–120 with no ice, air above) **passes on 24 seeds**:
  1, 2, 3, 4–11, 42, 99, 102, 123, 256, 777, 1000, 2024, 12345, 31337, 65535, 424242 and 999999.
  - For those runs: `farDiff = 0`, `bandBad = 0`, and gen 3 through the edited code was byte-identical to the
    original v3 on every sampled chunk.
  - About 14,600–14,800 of the 15,872 band columns change per seed.
- **Red checks (both measured):**
  - Cave offset driven by column-centre distance (`min(wx + 0.5, 511.5 − wx)`): 722–759 columns change at
    dSeam ≥ 16 per seed (seeds 1, 2, 102).
  - Gen 4 dispatching plain v3: 4,514 / 6,181 bad band columns, and 86 / 406 of them ice (seeds 1, 2).
- **Ice edge:** with v4, the first sea ice in chunk 0 sits at x ∈ {5, 6, 7, 8} (seeds 102, 12345) and {7, 8} (seed 1).
  It is never below 4, and it is ragged rather than a ruler line.
- **Coast slope:** the steepest step between adjacent columns inside the band is 14–29 blocks in v4, against 14–25
  in v3 over the same columns. The forced coast falls into the strait over 8 columns (dSeam 12 → 4), so a few seeds
  get a slightly steeper shore cliff there. Accepted: it is cosmetic and only on shores facing the strait.
- **Widths, derived from the generator's read reach:**
  - A column reads columns up to 5 away (padded 3×3 `wn` minimum + `ampCell` corners at `x & ~3` and `+4`), and
    lattice nodes sit at multiples of 4.
  - So forcing terrain only at dSeam < 12 can never reach a column at dSeam ≥ 16. Column 496, for example, reads
    no further than x 500, which is dSeam 12 and unforced.
  - Trees keep their v3 column checks; any tree whose trunk is at dSeam < 12 is dropped. Canopies reach 3, so any
    change stays below dSeam 15.
  - The cave offset is applied at lattice nodes and is 0 for every node at dSeam ≥ 16. Geode writes are clipped at
    dSeam < 4.
- **Whole v3 suite plus the new tests in the prototype:** 12 files, 76 tests, all pass, 75 s.

Constants chosen: `SEAM_FLAT = 4` (level seabed, full cave offset), `SEAM_FORCE = 12` (terrain forcing ends),
`SEAM_CAVE = 16` (cave offset ends), `SEAM_ICE = 8` (ragged ice edge between 4 and 8), `SEABED_HRAW = 104`. The top
solid block is y = 103, so the strait is 17 blocks deep.

**One deviation from the spec wording, inside its intent.** §A5.4 says air-making features reaching dSeam < 4 are
"suppressed". Suppressing a whole geode whose footprint also reaches dSeam ≥ 16 (radius up to 8) would break the
equality invariant. G2 therefore **clips** geode writes at dSeam < 4: no geode voxel is written in the 4 columns
nearest the seam, so no geode is ever cut by the seam and its air stays enclosed by solid band rock. Pools and
cave decoration need cave air and so never occur within dSeam < 4 (the test checks this).

---

### Task G1: Freeze v3 with a whole-world fingerprint, and add `worldWraps`

Lands **first**, before any other generator change. It is the safety net for everything that follows.

**Files:**
- Create: `src/engine/world/v3/frozen.test.ts`
- Modify: `src/engine/world/generation.ts` (add `worldWraps`)
- Modify: `src/engine/world/generation.test.ts` (add the `worldWraps` test)

**Interfaces:**
- Consumes: nothing new.
- Produces: `export function worldWraps(genVersion: number): boolean` in `src/engine/world/generation.ts`
  (`genVersion >= 3`). Consumed by section A (task A1: `World.wraps`).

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

- [ ] **Step 4: Write the failing `worldWraps` test**

In `src/engine/world/generation.test.ts`, change the import line to:

```ts
import { generateChunk, worldProfile, NEWEST_GEN_VERSION, worldWraps } from './generation';
```

and add inside `describe('world profile', …)`:

```ts
	it('wraps v3 worlds and newer only', () => {
		expect([1, 2, 3].map(worldWraps)).toEqual([false, false, true]);
	});
```

Run: `npx vitest run src/engine/world/generation.test.ts`
Expected: FAIL. `worldWraps` is not exported.

- [ ] **Step 5: Implement**

In `src/engine/world/generation.ts`, after `export const NEWEST_GEN_VERSION = 3;` add:

```ts

/** Planet worlds (spec §A1): worlds from generator 3 on wrap east–west; v1/v2 worlds keep their edge walls. Derived, never stored. */
export function worldWraps(genVersion: number): boolean {
	return genVersion >= 3;
}
```

- [ ] **Step 6: Run both test files**

Run: `npx vitest run src/engine/world/generation.test.ts src/engine/world/v3/frozen.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/engine/world/v3/frozen.test.ts src/engine/world/generation.ts src/engine/world/generation.test.ts
git commit -m "test(worldgen): freeze v3 with a whole-world fingerprint; add worldWraps"
```

---

### Task G2: Generator v4: the seam strait

**Files:**
- Modify: `src/engine/world/v3/columns.ts` (Col gets `noIce?`; add the v4 block at the end of the file)
- Modify: `src/engine/world/v3/generate.ts` (shared `generateTall(…, gen)`; export `generateChunkV4`)
- Modify: `src/engine/world/v3/features.ts` (`geode` seam clip; `stage5` takes `gen`)
- Modify: `src/engine/world/v3/trees.ts` (`stage6` takes `gen`)
- Modify: `src/engine/world/generation.ts` (`worldProfile(4)`, dispatch, `isKnownGen`)
- Modify: `src/engine/world/generation.test.ts`
- Create: `src/engine/world/v3/seam-v4.test.ts`
- Modify: `docs/worldgen.md` (generator-versions table plus a v4 paragraph)

**Interfaces:**
- Consumes: G1 (the frozen fingerprint must stay green).
- Produces:
  - `export function isKnownGen(g: unknown): g is 1 | 2 | 3 | 4` (generation.ts). Consumed by section A (A6
    fail-closed guards), section B (MP welcome, bot SDK) and section C (none).
  - `export function generateChunkV4(chunk: Chunk, seed: number, capture?: Capture): void` (v3/generate.ts).
  - `export function columnV4(seed: number, wx: number, wz: number): Col` and
    `export const columnFor = (gen: 3 | 4, seed: number, wx: number, wz: number): Col` (v3/columns.ts). The world
    map (section C) uses `columnFor`.
    Caveat for C: `Col.h` is the pre-shape surface height. It ignores the 3-D mountain shape (±22) and trees, so
    the map should prefer real top blocks when a chunk is loaded.
  - `export const seamDist = (wx: number) => Math.min(wx, 512 - wx)` and
    `SEAM_FLAT = 4, SEAM_FORCE = 12, SEAM_CAVE = 16, SEAM_ICE = 8, SEABED_HRAW = 104` (v3/columns.ts).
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

and replace G1's `wraps v3 worlds and newer only` test with:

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
Expected: FAIL. `generateChunkV4`, `columnV4`, `columnFor`, `seamDist` and `isKnownGen` are not exported, and
`worldProfile(4)` throws.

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
/** Weight of the seam strait for a column: 1 within SEAM_FLAT, 0 from SEAM_FORCE out. */
export const seamWeight = (wx: number) => 1 - smooth((seamDist(wx) - SEAM_FLAT) / (SEAM_FORCE - SEAM_FLAT));
/** Cave-density offset at a lattice node (blocks): 64 within SEAM_FLAT, 0 from SEAM_CAVE out (node-aligned, spec §A5.3). */
export const seamCaveOffset = (wx: number) => 64 * (1 - smooth((seamDist(wx) - SEAM_FLAT) / (SEAM_CAVE - SEAM_FLAT)));
/** v4 column: v3's column, pulled down to a level seabed near the seam, ravines narrowed, sea ice cut on a ragged line. */
export function columnV4(seed: number, wx: number, wz: number): Col {
	const c = column(seed, wx, wz); const d = seamDist(wx);
	if (d >= SEAM_FORCE) return c;
	const w = seamWeight(wx);
	const hRaw = c.hRaw + (SEABED_HRAW - c.hRaw) * w;
	const h = Math.ceil(hRaw) - 1;
	const biome = h < SEA - 2 ? BIOME.ocean : c.land;
	const amp = h > SEA + 6 ? 22 * smooth((c.M - 0.4) / 0.35) * smooth((h - SEA - 6) / 20) : 0;
	const ravW = h > SEA + 8 && amp < 6 ? c.ravW * smooth((d - SEAM_FLAT) / (SEAM_FORCE - SEAM_FLAT)) : 0;
	const iceEdge = SEAM_FLAT + (SEAM_ICE - SEAM_FLAT) * 0.5 * (fields(seed).PATCH(wz / 21, 913.5) + 1); // ragged line, dSeam 4..8
	const noIce = c.land === BIOME.snowy && d < iceEdge;
	return { ...c, h, hRaw, biome, amp, ravW, noIce };
}
/** The column function a generator version uses (the world map's source). */
export const columnFor = (gen: 3 | 4, seed: number, wx: number, wz: number): Col => (gen === 4 ? columnV4(seed, wx, wz) : column(seed, wx, wz));
```

(`fields`, `smooth`, `SEA` and `BIOME` are already imported or defined in `columns.ts`.)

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

After `worldWraps` (from G1) add:

```ts

/** The generators this build can run. A world with any other `genVersion` is refused before anything is written (planet spec §A6). */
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
Expected: PASS. seam-v4 takes about 15 s and frozen about 11 s.

- [ ] **Step 9: Prove the v4 instrument goes red, twice, then restore**

1. In `seamCaveOffset` replace `seamDist(wx)` with `Math.min(wx + 0.5, 511.5 - wx)`, which is the column-centre
   distance gate 1 warned about. Run `npx vitest run src/engine/world/v3/seam-v4.test.ts`.
   Expected: FAIL on the first test with `farDiff` in the hundreds (measured 722–759 per seed). Revert.
2. In `generateChunk` temporarily dispatch gen 4 to `generateChunkV3`. Run the same file.
   Expected: FAIL with `bandBad` in the thousands (measured 4,514 on seed 1) and `nearChanged` 0. Revert.

`git diff` must then show only this task's intended edits.

- [ ] **Step 10: Run the whole v3 suite (regression, including frozen)**

Run: `npx vitest run src/engine/world/`
Expected: all pass (about 75 s for v3 alone on a fast machine; `maxWorkers: 2`).

- [ ] **Step 11: Docs**

In `docs/worldgen.md` § "Generator versions":
- Add the table row `| 4 | v3/generate.ts generateChunkV4 — v3 plus the seam strait (planet worlds) | 256 | built; "New world" switches to it in G3 |`.
- Change the v3 row's status to `frozen (whole-world fingerprint: v3/frozen.test.ts)`.
- Add one paragraph:

> **v4 (planet worlds).** Worlds from v3 on wrap east–west (x = 511 next to x = 0, see `docs/planet.md`). v3 terrain
> was never meant to meet itself, so v4 adds a *seam strait*. The distance used is `seamDist(wx) = min(wx, 512 − wx)`,
> measured on lattice nodes.
> - Within 12 columns of the seam, terrain is pulled down to a level seabed (top block y 103) that is reached
>   within 4.
> - Sea ice stops on a ragged line 4–8 from the seam.
> - Cave and tunnel densities get a lattice-node offset that is 0 from 16 out. Ravines narrow.
> - Geodes are clipped within 4. Trees whose trunk is within 12 are dropped.
>
> v4 equals v3 block-for-block for every column ≥ 16 from the seam. `v3/seam-v4.test.ts` checks this on 5 seeds;
> the plan measured 24. Never move the cave fade into `column()`, `tunnelFree` or `inRavineChannel`: those also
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
- Modify: `src/ui/mp-menu-model.test.ts:186` (`gen: 4`)
- Modify: `docs/worldgen.md` (v3 row "frozen", v4 row "current", `NEWEST_GEN_VERSION = 4` sentence)

**Interfaces:**
- Consumes: G2, plus these tasks from the other sections, which must be merged first:
  - A1, the wrap core: new gen-4 worlds wrap.
  - A6, the fail-closed `isKnownGen` guards in `DualAdapter.loadWorld`, the MP welcome and the bot SDK welcome.
  - B's server task: `supportedGen {3,4}`, `genHeight[4] = 256`, and the hello rule in `Registry.Join`.
  - B's task that updates gen-3 hard-codes in `scripts/menu-smoke.ts`, `scripts/mp-e2e.ts`,
    `src/net/mp-client.test.ts`, `packages/minicraft-bot/test/*` and `bots/test/*`.
- Produces: `NEWEST_GEN_VERSION === 4`.

**Depends on:** G2, A1, A6, B-server, B-scripts (exact task ids are assigned by the plan merge).

- [ ] **Step 1: Update the expectations first (failing)**

`generation.test.ts`: `expect(NEWEST_GEN_VERSION).toBe(4);`.
`world.test.ts:195`: `expect(w).toMatchObject({ height: 256, genVersion: 4, saveVersion: 3 });`.
`mp-menu-model.test.ts:186`: `expect(body).toEqual({ name: 'Castle', seed: 42, mustMine: true, gen: 4 });`.
Run: `npx vitest run src/engine/world/generation.test.ts src/engine/world/world.test.ts src/ui/mp-menu-model.test.ts`
Expected: 3 failures (got 3).

- [ ] **Step 2: Switch**

`src/engine/world/generation.ts`: `export const NEWEST_GEN_VERSION = 4;`

- [ ] **Step 3: Run the full suite and the multiplayer e2e**

Run: `npx vitest run`, then the mp e2e as section B's runbook describes. It uses a local `mcserver` on a temp DB
and never the live server.
Expected: all pass. Any failure that names gen 3 is a hard-code section B missed: fix it in that file, don't
loosen the test.

- [ ] **Step 4: Docs and commit**

`docs/worldgen.md`: v3 status "frozen", v4 status "current", and "`NEWEST_GEN_VERSION = 4` is what "New world"
uses".

```bash
git add src/engine/world/generation.ts src/engine/world/generation.test.ts src/engine/world/world.test.ts src/ui/mp-menu-model.test.ts docs/worldgen.md
git commit -m "feat(worldgen): new worlds use generator v4"
```

## Cross-section notes (for the merge)

- **G1 → A1:** `worldWraps` lands in G1 so the wrap core does not wait on the generator.
- **G2 → A6 / B:** `isKnownGen` is exported by G2. Guards that use it can land before G3; until G3 every new world
  is still gen 3.
- **G2 → C:** the world map uses `columnFor(gen, seed, wx, wz)`. Its `h` excludes the 3-D mountain shape (±22) and
  trees, so the map prefers real top blocks for loaded chunks.
- **G3 is the switch-on and depends on A1, A6 and B.** Until then the branch can be tested end to end on gen-3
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
- **G1** (`generation.ts`): `NEWEST_GEN_VERSION = 4`, `isKnownGen`, `worldWraps`.
- **A2/A4** (canonical edits through `mp-sync`, raycast/removal canonical, `Player.update` wraps x) and
  **C (render space: remote avatars at their nearest image, `RemotePlayers` builds `new PoseBuffer({ wraps })`)**
  are needed only by the end-to-end task B6.

Produced for other sections:
- `PoseBuffer` constructor `new PoseBuffer(opts?: { wraps?: boolean })` (B3). **Section C's remote-players task
  must construct it as `new PoseBuffer({ wraps: <world>.wraps })`** (remote-players.ts:96 today calls
  `new PoseBuffer()`), and feed the avatar's **render-space** x (nearest image) to `player-anim` `step()` so the
  walk cycle does not see a 512-block jump at the seam.
- `MpClient` refuses a `welcome` whose `world.gen` is unknown (fatal 4005) — this is spec §A6's multiplayer
  welcome path **and** the bot SDK's welcome path (BotClient uses MpClient). Section A's A6 task does not
  need to touch `main.ts`'s multiplayer join for this.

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

  Then, further down `TestG13Worlds`, wherever the test counts the rows of `GET /worlds` or indexes `made[]`
  by position, account for the extra "planet" row (read the test body: if it asserts `len(rows) == 3`, make it
  4 and keep the "oldest first" assertion on `made[0]`). Do not change what the test otherwise checks.

  (c) Append two new tests:

```go
// ── planet worlds: generator rules (planet spec §4) ──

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

// Red build: a gen check placed after e.w.Join (or still in conn.hello() but after the takeover), so a stale
// old-gen tab with the kid's name and browser id first kicks his live session (4001), then is refused.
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
  Expected FAIL: `TestG13Worlds` "POST gen 4 = 400 … want 200"; `TestPlanetGenRules/gen-4_hello_into_a_gen-3_world`
  gets an error instead of a welcome (today's 4005); `…gen-3_hello_into_a_gen-4_world` gets a welcome instead
  of 4005 (the rollback hazard gate 1 measured). `TestPlanetStaleTabRefusedBeforeTakeover` passes on today's
  build (the hello-time check refuses before Join) — that is expected: it is the guard that goes red if Step 3
  puts the new check after `e.w.Join`. Prove it once: temporarily put the Step 3 check *after* `e.w.Join(h, s)`,
  run it, see "the live session was taken over", then move it back.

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

  Run: `cd server && ~/.local/go/bin/go vet ./... && ~/.local/go/bin/go test ./... -count=1`
  Expected: PASS (all packages).

- [ ] **Step 5: Commit.**

```bash
git add server/internal/net/http.go server/internal/net/conn.go server/internal/net/registry.go server/internal/hub/world.go server/internal/net/net_test.go
git commit -m "feat(server): host gen 4; refuse only older clients, before takeover

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9"
```

---

### Task B2: Client protocol — CLIENT_VERSION 2, gen-4 worlds, unknown-gen welcome is fatal

**Depends on:** G1 (`NEWEST_GEN_VERSION = 4`, `isKnownGen`).

**Files:**
- Modify: `src/net/protocol.ts:17` (`CLIENT_VERSION = 2`)
- Modify: `src/net/mp-client.ts` (welcome branch of `onData`, ~line 127)
- Modify: `src/net/protocol.test.ts:100-103`
- Create: `src/net/mp-api.test.ts`
- Test: `src/net/mp-client.test.ts`

**Interfaces:**
- Consumes: `isKnownGen(g: unknown): g is 1 | 2 | 3 | 4`, `NEWEST_GEN_VERSION` from `src/engine/world/generation.ts`.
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

	it('a welcome for gen 4 is accepted', () => {
		const { ws, states, welcomes } = make();
		ws.open();
		ws.recv({ ...welcome, world: { ...welcome.world, gen: 4, height: 256 } });
		expect(welcomes).toHaveLength(1);
		expect(states.at(-1)).toEqual(['open', undefined]);
	});
```

  Create `src/net/mp-api.test.ts`:

```ts
// Planet spec §4: new multiplayer worlds are created with the newest generator (gen 4, which wraps east–west).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MpApi } from './mp-api';

afterEach(() => vi.unstubAllGlobals());

describe('MpApi.createWorld', () => {
	it('POSTs gen 4 with the bearer token', async () => {
		const calls: Array<{ url: string; init: RequestInit }> = [];
		vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
			calls.push({ url, init });
			return { ok: true, status: 200, json: async () => ({ uuid: 'u', name: 'P', mustMine: false, createdAt: 1, online: [] }) } as Response;
		}));
		await new MpApi('http://127.0.0.1:1/', 'tok').createWorld('P', 7, false);
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe('http://127.0.0.1:1/worlds');
		expect(JSON.parse(String(calls[0].init.body))).toEqual({ name: 'P', seed: 7, mustMine: false, gen: 4 });
		expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
	});
});
```

- [ ] **Step 2: Run them and see them fail.**

  Run: `npx vitest run src/net/protocol.test.ts src/net/mp-client.test.ts src/net/mp-api.test.ts`
  Expected FAIL: `CLIENT_VERSION` 1 ≠ 2; the gen-99 welcome reaches `onWelcome` (welcomes length 1). If G1 has
  not landed yet, mp-api fails with `gen: 3` — G1 is a hard dependency, run this task after it.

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
  Expected: PASS. (`protocol-docs.test.ts` does not pin `CLIENT_VERSION`; if it does after all, update the docs
  line it reads in Task B7, not the test.)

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
  Expected FAIL: "glides east…" gets 511.5 (today the 511-block step exceeds `SNAP_DISTANCE`, so the old pose is
  held), and TypeScript reports `Expected 0 arguments` for `new PoseBuffer({ wraps: true })`.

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

- [ ] **Step 4: Run.** `npx vitest run src/game/pose-buffer.test.ts src/engine/render/remote-players.test.ts`
  Expected: PASS (remote-players still constructs `new PoseBuffer()`; section C switches it to `{ wraps }`).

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
(`isKnownGen`, `worldWraps`, `NEWEST_GEN_VERSION = 4`), B2 (MpClient unknown-gen refusal; this task's test proves it
reaches bots).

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

- [ ] **Step 1: Write the failing tests.** Append to `packages/minicraft-bot/test/bot-client.test.ts` (the shared
  `welcome()` fixture already uses `gen: NEWEST_GEN_VERSION`, which is 4 after G1, so `connected()` gives a wrap
  world):

```ts
describe('planet worlds: the east–west seam (planet spec §4)', () => {
	const Y = 200, Z = 256;
	/** The flight path at the seam must be open air in the oracle (v4 puts an ocean strait there). */
	function assertAir(x0: number, x1: number): void {
		for (let x = x0; x <= x1; x++) for (let y = Y; y <= Y + 2; y++) {
			const wx = ((x % 512) + 512) % 512;
			if (oracle.getBlock(wx, y, Z) !== AIR) throw new Error(`test setup: (${wx}, ${y}, ${Z}) is not air`);
		}
	}

	it('BotWorld.wraps is true on a gen-4 world', async () => {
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

**Depends on:** B1, B2, B3, A1, A2 (canonical edits through raycast/removal/`mp-sync`), A4 (`Player.update` wraps
x), and **section C's render-space task for remote avatars** (avatar `group.position` at the nearest image of the
camera, `new PoseBuffer({ wraps })`). Run this task after all of them; it is a verification task.

**Files:**
- Modify: `scripts/menu-smoke.ts:106` (POST check)
- Modify: `scripts/mp-e2e.ts` (header comment, world creation ~line 567, `needMp` list ~line 580, new E14
  scenario before the cleanup)

**Interfaces:**
- Consumes: `NEWEST_GEN_VERSION` (G1); dev oracles `window.__mc.{player, cam, world, loop, mp.remote.avatars,
  mp.log}` (existing); `place()`, `pos()`, `loadBlocks()`, `check()`, `scenario()` helpers in `mp-e2e.ts`.

- [ ] **Step 1: menu-smoke accepts the newest generator.** In `scripts/menu-smoke.ts` import
  `NEWEST_GEN_VERSION` from `'../src/engine/world/generation'` and change line 106 to:

```ts
		if (b.gen !== NEWEST_GEN_VERSION || typeof b.seed !== 'number') return route.fulfill({ status: 400, headers: CORS });
```

  Run: `npm run smoke:menu`. Expected: PASS (it fails before this edit once G1 is in: the client posts gen 4).

- [ ] **Step 2: mp-e2e creates a gen-4 world.** In `scripts/mp-e2e.ts`: add
  `import { NEWEST_GEN_VERSION } from '../src/engine/world/generation';` and change the world creation body to
  `JSON.stringify({ name: 'E2E', seed: SEED, mustMine: false, gen: NEWEST_GEN_VERSION })`. Add to the header comment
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
  the gen-4 world now; their spots are near spawn, ≥ 170 blocks from the seam, where v4 equals v3).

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

**Depends on:** B1–B6 (documents what they do). No code.

**Files:**
- Modify: `server/README.md` (new section "Planet worlds rollout (gen 4, client 2)" after "Forcing a client update")
- Modify: `docs/protocol.md` (lines ~117, 144, 169, 183, 197)
- Modify: `docs/multiplayer.md` (a "Planet worlds" paragraph)
- Modify: `docs/bots.md` (~line 66 and a "Wrap worlds" paragraph)

- [ ] **Step 1: `server/README.md`** — insert after the "Forcing a client update" section:

```markdown
### Planet worlds rollout (gen 4, client 2)

Planet worlds (`docs/planet.md`) add generator 4 and make every world with gen ≥ 3 wrap east–west. Old and
new clients must **never share a wrap world**: an old client treats the seam as a wall and drains the water a
new client spreads across it, about twice a second, and the server stores every round (gate 1, measured). The
order matters; do it in one sitting.

1. **Server first.** Build `mcserver` from the planet branch **merged with whatever the live server runs
   today** (the 2026-09-30 "no delete anywhere" change disabled world deletion on the live server; the planet
   branch is cut from `main` bc8e007, so check that `DELETE /worlds/{uuid}` stays disabled in the binary you
   ship), then `systemctl --user restart minicraft-server`. It hosts gen {3, 4}, refuses only a client older than the world (4005, before any
   takeover), and never refuses a newer client. Old clients keep playing gen-3 worlds.
2. **Bots second.** Merge the planet branch into `bot-brain` **only after step 1** — the live `mcbot-*` units run
   from that worktree's source, so the merge is a live deploy at the next restart. Then `npm run bots:install`
   in that worktree and restart each unit by its exact name (`systemctl --user restart mcbot-<name>`; never a
   `minicraft-*` or `mcbot-*` glob). A bot left on the old SDK after step 3 gets `OutdatedClientError` and
   systemd retries it every 60 s: noisy, harmless.
3. **Site and `MC_MIN_CLIENT=2` together.** Deploy the site bundle, check the bare `/minicraft/` URL serves the
   new hash (see "Forcing a client update", step 3), then set `MC_MIN_CLIENT=2` in `~/minicraft-mp/env` and
   restart `minicraft-server`. Open tabs on the old bundle reload once into the new one.

**Rollback:** roll the site and the server back **together**. An old server admits an old client into a gen-4
world (which then crashes on its generator); a new site on an old server is refused everywhere. After a
rollback, gen-4 worlds are refused, not damaged. Rolling back the site alone is safe for solo saves.
```

- [ ] **Step 2: `docs/protocol.md`.**
  - Line ~117 (op bounds): append "Coordinates are canonical: on a wrap world (gen ≥ 3) the client wraps x into
    `0 … 511` before sending; the server never wraps and refuses anything else with 4003."
  - Line ~144 (4005 row): "`hello.gen` is older than the world's generator, or the world's gen is not one this
    server hosts (`supportedGen`). Checked in `Registry.Join`, before any takeover. A newer `hello.gen` is never
    refused. The client also treats a `welcome` whose `world.gen` it doesn't know as 4005." — same screen column.
  - Line ~169: "`supportedGen`, currently `{3, 4}`; `genHeight[3] = genHeight[4] = 256`. Worlds with gen ≥ 3 wrap
    east–west (`docs/planet.md`)."
  - Line ~183: "`0 ≤ x, z < 512` (`WorldSize`); on a wrap world x = 511 is next to x = 0 (positions in `pos` are
    canonical too)."
  - Line ~197: "`gen` must be in `supportedGen` (the game sends `NEWEST_GEN_VERSION`, 4)."
  - In the Versioning section (§6), add: "`CLIENT_VERSION` 2 (planet worlds): see `server/README.md`, *Planet
    worlds rollout*."

  Run: `npx vitest run src/net/protocol-docs.test.ts` — Expected: PASS (the doc's field tables are unchanged).

- [ ] **Step 3: `docs/multiplayer.md`** — add a short "Planet worlds" paragraph: worlds with gen ≥ 3 wrap
  east–west; a friend crossing the seam glides (pose interpolation the short way); every coordinate on the wire
  is canonical; old and new clients never share a wrap world (rollout in `server/README.md`).

- [ ] **Step 4: `docs/bots.md`** — at ~line 66 replace any "512 × 512 world with edges" wording with the wrap
  rule, and add "Wrap worlds": the SDK wraps edits and steering (`world.wraps`, `wrapDeltaX`); brain2 follow and
  perception measure along x the short way; **known limit:** explore, the landscaper, the town bot's site search and
  brain2 gestures still use plain distances (the seam is open ocean in gen-4 worlds; in gen-3 worlds a bot may take
  the long way round near it); `generatedLookup` wraps x. Rollout: merge into `bot-brain` only after the server.

- [ ] **Step 5: Commit.**

```bash
git add server/README.md docs/protocol.md docs/multiplayer.md docs/bots.md
git commit -m "docs: planet worlds rollout, protocol gen rules, wrap in multiplayer and bots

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
| B6 | B1, B2, B3, A1, A2, A4, C (remote avatars in render space) | scripts/menu-smoke.ts, scripts/mp-e2e.ts |
| B7 | B1–B6 | server/README.md, docs/{protocol,multiplayer,bots}.md |

Notes for the merger:
- ⚠ The live `mcserver` had world deletion disabled on 2026-09-30 ("no delete anywhere"); that change is **not** in
  `main` bc8e007 (the `no-delete` branch only carries the UI part; `main..no-delete` touches no `server/` file). B1
  keeps `TestG13Worlds`'s DELETE assertions as they are on this base; the rollout runbook (B7 step 1) tells Julien
  to ship the server built from planet merged with what the live server runs. Flag this to Julien at handoff.
- `src/main.ts` is **not** touched by section B: the unknown-gen welcome is refused inside `MpClient` (B2), which the
  game's join path and the bot SDK both use; `main.ts` already sends `gen: NEWEST_GEN_VERSION` in `hello` and creates
  worlds through `MpApi`.
- Section C's remote-players task must construct `new PoseBuffer({ wraps: world.wraps })` and place avatars at their
  nearest image; E14 (B6) is the instrument that goes red without it.
- `docs/planet.md` (owned by whichever section writes it) should link to `server/README.md` "Planet worlds rollout".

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

## Cross-section dependencies

- **A1** (`coords.ts` `wrapX`, `wrapCx`; `World.wraps`): C3, C5, C6, C7a.
- **G2** (`columnFor(gen, seed, wx, wz)` in `src/engine/world/v3/columns.ts`): C5.
- **A's player task** (wraps x in `Player.update`; changes `sanitizeSpawn`): C7c. `sanitizeSpawn` gets **one**
  signature, `sanitizeSpawn(pos, height, opts: { wraps?: boolean; ceiling?: number } = {})`. If A lands first with
  a positional `wraps`, C7c folds it into `opts` and updates A's call sites in the same commit.
- **B** (pose buffer wraps x deltas): no code dependency. Remote avatars render at `RENDER_SPACE.renderX(p.x)`,
  whatever x the buffer returns.
- `src/game/loop.ts` and `src/main.ts` are shared files:
  - C edits only `GameLoop.tickBody` (2 lines + 1 line on the paused path) in C7a.
  - C edits `main.ts` only inside C7c: after `renderer.setCloudAltitude(...)`, next to `loop.setGraphics(...)`, and in
    the `__mc` literal.

## Task order inside C

C1 → C2 → C3 → C4 → C5 → C6 → C7a → C7b → C7c → C8.

C1–C3 have no dependencies on other sections and can start at once. C5 waits for G2, C7a for A1, and C7c for A's
player task.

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
    `BOOST_MAX = 8`.
  - Functions: `radiusFor(h)`, `curveFor(h)`, `squashFor(eyeY, worldHeight)`, `smoothHeight(prev, y, dt)`,
    `limbDistance(h)`, `limbAngle(h)`, `fogFor(h)`, `farPlaneFor(h)`, `nearPlaneFor(eyeY, worldHeight)`,
    `spaceFor(eyeY)`, `ceilingFor(wraps, farLand, height)`, `verticalBoost(y)`.

- [ ] **Step 1: Write the failing test** — `src/engine/world/planet-view.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import {
	BOOST_FROM, FOG_GROUND, PLANET_CEILING, ceilingFor, curveFor, farPlaneFor, fogFor, limbAngle, limbDistance,
	nearPlaneFor, radiusFor, smoothHeight, spaceFor, squashFor, verticalBoost,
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

/** Vertical fly-speed multiplier on planet worlds (horizontal speed is never boosted). */
export function verticalBoost(y: number): number {
	if (!(y > BOOST_FROM)) return 1;
	return Math.min(BOOST_MAX, 1 + (y - BOOST_FROM) / BOOST_SCALE);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/engine/world/planet-view.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Prove the instrument can go red.** Temporarily set `BOOST_FROM = 256` and `BOOST_SCALE = 68` (the
  spec draft's ×1→×6 linear from the world top). The climb test fails at ~24 s. Revert.

- [ ] **Step 6: Commit**

```bash
git add src/engine/world/planet-view.ts src/engine/world/planet-view.test.ts
git commit -m "feat(planet): planet-view numbers — radius, squash, fog, ceiling, vertical boost"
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
  - `installPlanetBend(): void`: idempotent global patch.
  - `wirePlanet(m: THREE.Material, opts: { squash: boolean }): void`.
  - `bendPoint(p, cam, curve, squash, out, fr?)`.
  - `bendMargin(dist: number, curve: number, squash: number): number`: how far the bend can move a vertex
    `dist` from the camera, used to inflate bounding spheres.

- [ ] **Step 1: Write the failing test** — `src/engine/render/planet-bend.test.ts`

```ts
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PLANET_UNIFORMS, bendMargin, bendPoint, installPlanetBend, wirePlanet } from './planet-bend';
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
	C.project_vertex = C.project_vertex.replace(old, `${MARK}\n\tmvPosition = viewMatrix * vec4( planetBend( ( modelMatrix * mvPosition ).xyz ), 1.0 );`);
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
Expected: PASS (7 tests). `bendMargin` was checked by probe (`c-probes/check-margin.ts`): the worst displacement/margin
ratio over camera y 130–600, d 10–260 and y 0–256 is 0.989. A margin from R alone (ignoring y 0's smaller radius)
under-bounds by up to 46 % and fails this test.

- [ ] **Step 5: Prove the instruments can go red.**
  - In `squashFor` (C1), temporarily change `PLANET_REACH + 2` to `2` (the spec draft's "world top + 2"). The reach
    test fails at about 1.19 blocks. Revert.
  - In `installPlanetBend`, temporarily append to `C.common`. The fragment assertion fails. Revert.

- [ ] **Step 6: Commit**

```bash
git add src/engine/render/planet-bend.ts src/engine/render/planet-bend.test.ts
git commit -m "feat(planet): stable curvature patch with 0-is-identity uniforms and a TS twin"
```

---

### Task C3: render space — laps and nearest images

**Files:**
- Create: `src/engine/render/render-space.ts`
- Test: `src/engine/render/render-space.test.ts`

**Interfaces:**
- Consumes: `WRAP_X` from A1 (`coords.ts`). Until A1 lands, the literal 512 is equivalent.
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
import { WRAP_X } from '../world/coords';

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
		if (!this.wraps) return gameX;
		return gameX + WRAP_X * Math.round((this.camX - gameX) / WRAP_X);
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
    `patchChunk(m, chunk, table): boolean`.
  - Worker message protocol:
    - in: `{ token: number; seed: number; gen: 3 | 4; table: Uint8Array }`;
    - out: `{ token: number; rgba: Uint8Array }` (buffer transferred).
  - The map's `rev` is indexed `cx * 32 + cz`, the same as `chunkIndex`.

- [ ] **Step 1: Write the failing test** — `src/engine/world/world-map.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { buildEstimate, emptyMap, patchChunk, MAP_SIZE } from './world-map';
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
Expected: PASS (3 tests).

- [ ] **Step 5: Prove the third case can go red.** Build the v4 map with `column` (v3) in place of `columnFor(4, …)`.
  The seam assertion fails at x = 0 (land). Revert.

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
- Test: `src/engine/render/far-land-tiles.test.ts`

**Interfaces:**
- Consumes:
  - `WorldMapData`, `MAP_SIZE`, `emptyMap`, `patchChunk`, `buildEstimate` (C5);
  - `SEA_Y`, `FLATTEN_FROM`, `FLATTEN_TO`, `curveFor`, `squashFor`, `radiusFor` (C1);
  - `bendPoint`, `wirePlanet`, `PLANET_UNIFORMS` (C2);
  - `CLOUD_UNIFORMS`, `CLOUD_SHADOW_GLSL` (C4);
  - `gradeFragment` (sky.ts);
  - `columnFor` (G2).
- Produces:
  - `far-land-tiles.ts`: `SKIRT`, `ICE_Y`, `DISC = 248`, `type TileGeometry`, `buildTile(m, tx, tz, step)`,
    `lodFor(dist)`, `type TilePick = { tx: number; tz: number; ox: number; step: 2 | 4 | 8 }`,
    `selectTiles(camX, camY, camZ, isMounted): TilePick[]`.
  - `far-land.ts`: `class FarLand` with:
    - `readonly group: THREE.Group`, `readonly material: THREE.MeshBasicMaterial`;
    - `setWorld(w: { seed: number; gen: 3 | 4 } | null, table: Uint8Array): void`;
    - `patch(chunk: Chunk): void`;
    - `update(cam: THREE.Vector3, isMounted: (i: number) => boolean, mountedVersion: number, visible: boolean): void`;
    - `stats(): { tiles: number; iceTiles: number; triangles: number; ready: boolean }`.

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
			const ux = dx / L, uy = dy / L, uz = dz / L, oy = C.y - cy;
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
import { buildEstimate, emptyMap, patchChunk, type WorldMapData } from '../world/world-map';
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

	/** A new world: a wrap world's seed and generator, or null (nothing drawn). `table`: buildColorTable's per-id colours. */
	setWorld(w: { seed: number; gen: 3 | 4 } | null, table: Uint8Array): void {
		this.clearRegions();
		this.tileCache.clear();
		this.map = emptyMap();
		this.patched.fill(0);
		this.ready = false;
		this.active = w !== null;
		this.table = table;
		this.lastKey = '';
		const token = ++this.token;
		if (!w) return;
		const water = 6 * 3; // V3 'water' resolves through the table; the sea colour is read once the estimate exists
		void water;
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
		this.ready = true;
		this.mapVersion++;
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
	update(cam: THREE.Vector3, isMounted: (i: number) => boolean, mountedVersion: number, visible: boolean): void {
		this.group.visible = visible && this.active && this.ready;
		if (!this.group.visible) return;
		const key = `${Math.floor(cam.x / 4)},${Math.floor(cam.z / 4)},${Math.floor(cam.y / 8)},${mountedVersion},${this.mapVersion}`;
		if (key === this.lastKey && !this.pending) return;
		this.lastKey = key;
		const picks = selectTiles(cam.x, cam.y, cam.z, isMounted);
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

The sea colour above stays at its default blue unless C7a sets it. The renderer sets
`farLand.setSeaColor(table)` after building the table (see C7a). Add this method next to `setWorld`:

```ts
	/** The far-flattened rim takes the water's colour (linear). */
	setSeaColor(rgbSrgb: [number, number, number]): void {
		this.seaColor.value.setRGB(rgbSrgb[0] / 255, rgbSrgb[1] / 255, rgbSrgb[2] / 255, THREE.SRGBColorSpace);
	}
```

Also delete the two `water` placeholder lines in `setWorld` (`const water = …; void water;`). They are not needed.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/engine/render/far-land-tiles.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Prove two instruments go red.**
  - Set `DISC = 300`. The selection test fails (two images of a tile).
  - Set `FLATTEN_TO = 256` in C1. The disc-edge test reports visible vertices.

  Revert both.

- [ ] **Step 6: Commit**

```bash
git add src/engine/render/far-land-tiles.ts src/engine/render/far-land-tiles.test.ts src/engine/render/far-land.ts
git commit -m "feat(planet): far land — blocky map tiles with skirts, one image per column, flattened rim"
```

---

### Task C7a: renderer integration, the per-frame planet, the camera across the seam

**Files:**
- Create: `src/engine/render/planet-frame.ts`
- Test: `src/engine/render/planet-frame.test.ts`
- Modify: `src/engine/render/renderer.ts`
- Modify: `src/engine/render/camera.ts` (`FpCamera.sync`)
- Modify: `src/game/loop.ts` (`tickBody`, both `cam.sync` calls)

**Interfaces:**
- Consumes: C1, C2, C3, C6; `colorTableFromAtlas` (block-colors.ts); `MESH_RADIUS` (radii.ts); `BLOCK_BY_NAME`.
- Produces:
  - `class PlanetFrame` with `active`, `farLandOn`, `fog`, `farLandVisible`, `setWorld(wraps, height)` and
    `update(dt, camera, submerged, fog)`.
  - `Renderer` gains:
    - `readonly farLand: FarLand`;
    - `readonly planet: PlanetFrame`;
    - `setPlanetWorld(w: { seed: number; gen: number; height: number } | null): void`;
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
			U.uCurve.value = curveFor(h);
			U.uSquash.value = squashFor(y, this.height);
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
Expected: PASS (4 tests).

- [ ] **Step 5: Wire the renderer** — `src/engine/render/renderer.ts`

1. Imports and install, next to the other installs (before any material compiles):

```ts
import { PLANET_UNIFORMS, bendMargin, installPlanetBend, wirePlanet } from './planet-bend';
import { RENDER_SPACE } from './render-space';
import { PlanetFrame } from './planet-frame';
import { FarLand } from './far-land';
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

4. New methods:

```ts
	/** A world starts: a wrap world (gens 3+) gets the planet; v1/v2 worlds get today's flat picture. */
	setPlanetWorld(w: { seed: number; gen: number; height: number } | null): void {
		RENDER_SPACE.reset(w !== null);
		this.planet.setWorld(w !== null, w?.height ?? 64);
		this.colorTable ??= colorTableFromAtlas(this.atlas);
		const water = BLOCK_BY_NAME['water'].id;
		this.farLand.setSeaColor([this.colorTable[water * 3], this.colorTable[water * 3 + 1], this.colorTable[water * 3 + 2]]);
		this.farLand.setWorld(w ? { seed: w.seed, gen: w.gen === 4 ? 4 : 3 } : null, this.colorTable);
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
		this.farLand.update(this.camera.position, (i) => this.mounted.has(i), this.mountedVersion, this.planet.farLandVisible);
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

- [ ] **Step 7: Run the suites that touch these files**

Run: `npx vitest run src/engine/render src/game/loop.test.ts src/game/loop` (whichever loop test files exist) `&& npx tsc -p tsconfig.json --noEmit`
Expected: PASS, and tsc clean. Tests that build a `Renderer` stub or `FpCamera` keep working because `dx`
defaults to 0.

- [ ] **Step 8: Commit**

```bash
git add src/engine/render/planet-frame.ts src/engine/render/planet-frame.test.ts src/engine/render/renderer.ts src/engine/render/camera.ts src/game/loop.ts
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

**Interfaces:**
- Consumes: `RENDER_SPACE` (C3), `wirePlanet`, `bendPoint`, `PLANET_UNIFORMS` (C2).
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

`src/engine/render/remote-players.test.ts` (use the file's existing helpers to add an avatar and push a pose; the
lines below assume its `addAvatar`/`pushPose` flow):

```ts
import { RENDER_SPACE } from './render-space';
import { PLANET_UNIFORMS } from './planet-bend';

describe('remote players on a wrap world', () => {
	it('stand at their nearest image, and their label follows the bend', () => {
		RENDER_SPACE.reset(true);
		RENDER_SPACE.track(510, 510);
		// … add avatar id 7 and push a pose at x 2.5, y 140, z 100 exactly as the existing tests do …
		PLANET_UNIFORMS.uCurve.value = 1 / 300;
		remote.update(now, camera);
		const g = remote.groupOf(7)!;
		expect(g.position.x).toBe(514.5);
		expect(remote.labelOf(7)!.position.y).toBeLessThan(LABEL_Y); // bent down a little at 4.5 blocks
		PLANET_UNIFORMS.uCurve.value = 0;
		RENDER_SPACE.reset(false);
	});
});
```

If `RemotePlayers` has no `groupOf`/`labelOf` test accessors, add them in Step 3 as small `/** test seam */` methods
returning `this.avatars.get(id)?.group` and `?.label`. Export `LABEL_Y` from the module if it is not already.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/engine/render/crack-overlay.test.ts src/engine/render/remote-players.test.ts`
Expected: FAIL. The crack is at x 0.5 and the avatar at 2.5.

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
- in `update`, replace `a.group.position.set(p.x, p.y, p.z);` with
  `a.group.position.set(RENDER_SPACE.renderX(p.x), p.y, p.z);`;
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

- [ ] **Step 5: Commit**

```bash
git add src/engine/render/particles.ts src/engine/render/face-highlight.ts src/engine/render/crack-overlay.ts src/engine/render/primed-overlay.ts src/engine/render/remote-players.ts src/engine/render/player-rig.ts src/engine/render/crack-overlay.test.ts src/engine/render/remote-players.test.ts
git commit -m "feat(planet): overlays, particles and avatars at their nearest image, bent with the world"
```

---

### Task C7c: the switch, the ceiling, the vertical boost, and main.ts

**Depends on:** A's player task (x wrap in `Player.update`), C7a.

**Files:**
- Modify: `src/persistence/graphics-settings.ts` (type, defaults, `SWITCHES`)
- Modify: `src/ui/graphics-panel.ts` (`ROWS`)
- Modify: `src/game/safe-spawn.ts` (`sanitizeSpawn` options)
- Modify: `src/game/player.ts` (`ceiling`, `planetBoost`, vertical boost, clamp)
- Modify: `src/main.ts` (after `renderer.setCloudAltitude(...)`; next to `loop.setGraphics(...)`; `__mc`)
- Modify: `src/engine/render/renderer.ts` (tighten the C7a `farLand` line)
- Test: `src/persistence/graphics-settings.test.ts`, `src/game/player.test.ts` (add cases; create `player.test.ts` if absent)

**Interfaces:**
- Consumes: `ceilingFor`, `verticalBoost` (C1); A's `sanitizeSpawn` wrap behaviour.
- Produces:
  - `GraphicsSettings.farLand: boolean` (default true).
  - `Player.ceiling: number`, `Player.planetBoost: boolean`.
  - `sanitizeSpawn(pos, height, opts: { wraps?: boolean; ceiling?: number } = {})`.
  - `__mc.renderer`, `__mc.planetUniforms`, `__mc.renderSpace`.

- [ ] **Step 1: Write the failing tests**

`src/persistence/graphics-settings.test.ts` (append):

```ts
it('far land is a switch, on by default, saved like the others', () => {
	expect(GRAPHICS_DEFAULTS.farLand).toBe(true);
	localStorage.setItem('minicraft:v1:graphics', JSON.stringify({ farLand: false }));
	expect(loadGraphicsSettings().farLand).toBe(false);
});
```

`src/game/player.test.ts` (append, or create with these imports):

```ts
import { describe, expect, it } from 'vitest';
import { Player } from './player';
import { World } from '../engine/world/world';

const up = { x: 0, y: 1, z: 0 } as unknown as import('three').Vector3;
const right = { x: 1, y: 0, z: 0 } as unknown as import('three').Vector3;
const keys = { forward: true, back: false, left: false, right: false, jump: false };

describe('planet ceiling and vertical boost', () => {
	it('flies straight up to 600 in about 12 s at the default tier on a planet world, and stops there', () => {
		const world = World.create(3); // newest generator: a wrap world
		const p = new Player([256.5, 140, 256.5], world.height);
		p.flying = true;
		p.ceiling = 600;
		p.planetBoost = true;
		let t = 0;
		while (p.position[1] < 599.9 && t < 30) { p.update(1 / 60, world, keys, up, right); t += 1 / 60; }
		expect(t).toBeGreaterThan(10);
		expect(t).toBeLessThan(13.5);
		for (let i = 0; i < 60; i++) p.update(1 / 60, world, keys, up, right);
		expect(p.position[1]).toBe(600);
	});

	it('keeps today’s 312 ceiling and plain speed without the planet flags', () => {
		const world = World.create(3);
		const p = new Player([256.5, 300, 256.5], world.height);
		p.flying = true;
		for (let i = 0; i < 120; i++) p.update(1 / 60, world, keys, up, right);
		expect(p.position[1]).toBe(312);
	});

	it('never boosts sideways', () => {
		const world = World.create(3);
		const p = new Player([256.5, 500, 256.5], world.height);
		p.flying = true; p.ceiling = 600; p.planetBoost = true;
		const fwd = { x: 1, y: 0, z: 0 } as unknown as import('three').Vector3;
		const side = { x: 0, y: 0, z: 1 } as unknown as import('three').Vector3;
		const x0 = p.position[0];
		p.update(0.1, world, keys, fwd, side);
		expect(p.position[0] - x0).toBeCloseTo(1.0, 5); // 10 b/s × 0.1 s, no boost
	});
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/persistence/graphics-settings.test.ts src/game/player.test.ts`
Expected: FAIL. `farLand` is undefined, and `ceiling`/`planetBoost` do not exist (the climb stops at 312).

- [ ] **Step 3: Implement**

`graphics-settings.ts`:
- add `farLand: boolean;` to the type, with the doc comment `/** Planet worlds: far land, fog that opens up and the 600 ceiling when flying high. */`;
- add `farLand: true,` to `GRAPHICS_DEFAULTS`;
- `SWITCHES = ['tufts', 'sway', 'liquidMotion', 'sparkle', 'embers', 'clouds', 'farLand'] as const;`.

`graphics-panel.ts` `ROWS`: add `{ key: 'farLand', label: 'See far away when flying high (slower)' },` after
`clouds`.

`safe-spawn.ts`:

```ts
/** Brings a saved spawn back into the world, repairing already-broken saves. `ceiling`: the feet ceiling (planet worlds: 600). */
export function sanitizeSpawn(
	pos: [number, number, number],
	height = 64,
	opts: { wraps?: boolean; ceiling?: number } = {},
): [number, number, number] {
	return [
		/* A's x rule here: opts.wraps ? wrapped x : clamp(pos[0], WORLD_MIN_XZ, WORLD_MAX_XZ) */,
		clamp(pos[1], VOID_FLOOR_Y, opts.ceiling ?? skyCeilingY(height)),
		clamp(pos[2], WORLD_MIN_XZ, WORLD_MAX_XZ),
	];
}
```

The x line is A's. If A has landed, keep its expression verbatim. If A used a positional `wraps` argument, move it
into `opts.wraps` and update A's call sites in this commit.

`player.ts`:
- `import { verticalBoost } from '../engine/world/planet-view';` and add the fields:

```ts
	/** Feet ceiling (main sets it: 600 on a planet world with far land on, else height + 56). */
	ceiling: number;
	/** Planet worlds with far land on: flying up and down is boosted with altitude (never sideways). */
	planetBoost = false;
```

- constructor: `this.ceiling = skyCeilingY(height);` before the `sanitizeSpawn` call (import `skyCeilingY` from
  `./safe-spawn`);
- in `update`, the flying/swimming vertical line becomes:

```ts
			this.vy = iy * speed * (this.flying && this.planetBoost ? verticalBoost(this.position[1]) : 1); // cursor-driven vertical; no gravity
```

- the clamp call becomes `sanitizeSpawn(this.position, world.height, { wraps: world.wraps, ceiling: this.ceiling })`.
  Keep A's `wraps` argument as A wrote it, inside `opts`.

`renderer.ts` (C7a's line): `this.planet.farLandOn = s.farLand;`.

`main.ts`:
1. Right after `renderer.setCloudAltitude(cloudAltitude(world.height));`:

```ts
		// Planet worlds (spec §C): wrap worlds bend, open up when high and show the globe; v1/v2 worlds stay flat.
		renderer.setPlanetWorld(world.wraps ? { seed: world.seed, gen: world.genVersion, height: world.height } : null);
```

2. Next to `loop.setGraphics(getGraphicsSettings()); onGraphicsSettings((g) => loop.setGraphics(g));`:

```ts
		const applyPlanet = (g: GraphicsSettings) => {
			player.ceiling = ceilingFor(world.wraps, g.farLand, world.height);
			player.planetBoost = world.wraps && g.farLand;
		};
		applyPlanet(getGraphicsSettings());
		onGraphicsSettings(applyPlanet);
```

   (import `ceilingFor` from `./engine/world/planet-view` and `type GraphicsSettings` from
   `./persistence/graphics-settings`).
3. In the DEV `__mc` literal add `renderer, planetUniforms: PLANET_UNIFORMS, renderSpace: RENDER_SPACE,` (import both).

- [ ] **Step 4: Run them**

Run: `npx vitest run src/persistence/graphics-settings.test.ts src/game/player.test.ts src/game && npx tsc -p tsconfig.json --noEmit`
Expected: PASS, and tsc clean.

- [ ] **Step 5: Prove it can go red.** Drop `planetBoost` from the vertical line. The climb test fails at about 46 s
  (capped by the test at 30 s, so `t < 13.5` fails). Revert.

- [ ] **Step 6: Commit**

```bash
git add src/persistence/graphics-settings.ts src/persistence/graphics-settings.test.ts src/ui/graphics-panel.ts src/game/safe-spawn.ts src/game/player.ts src/game/player.test.ts src/main.ts src/engine/render/renderer.ts
git commit -m "feat(planet): fly up to 600 with a vertical boost; 'See far away when flying high' switch"
```

---

### Task C8: picture tests, bend probe on the GPU, perf phases (spec §7 tests 12–14)

**Files:**
- Create: `src/dev/planet-probe.ts`
- Create: `scripts/planet-shots.ts`
- Modify: `src/main.ts` (`__mc.planetProbe` only)
- Modify: `scripts/perf-bench.ts` (phases `climb`, `orbit`; `--baseline`)
- Modify: `package.json` (`"smoke:planet": "tsx scripts/planet-shots.ts"`)

**Interfaces:**
- Consumes: everything above; `__mc` (`world`, `player`, `loop`, `cam`, `keys`, `renderer`, `planetUniforms`,
  `renderSpace`).
- Produces: `npm run smoke:planet` (exit 0 = every assertion passed; screenshots in `planet-shots-out/`, which is
  gitignored — add it to `.gitignore`), and `npm run perf:bench -- --phases climb,orbit`.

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
from `./dev/planet-probe`; DEV-only, so it is tree-shaken from the build).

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
	renderer: { camera: { position: { x: number }; far: number }; scene: { fog: { near: number; far: number } }; farLand: { stats(): { tiles: number; iceTiles: number; triangles: number; ready: boolean } } };
	planetUniforms: { uCurve: { value: number }; uSquash: { value: number }; uSpace: { value: number } };
	renderSpace: { lap: number; wraps: boolean };
	planetProbe(p: Array<[number, number, number]>): Array<{ gpu: [number, number] | null; ts: [number, number] }>;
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
			// Real movement (not a teleport): fly east at tier 1 until x passes x1.
			await page.evaluate(() => { const m = (window as unknown as { __mc: Mc }).__mc; m.player.flySpeedTier = 1; m.keys.forward = true; });
			await page.waitForFunction(([x1, x0]) => { const p = (window as unknown as { __mc: Mc }).__mc.player.position[0]; return x1 < x0 ? p >= x1 && p < 256 : p >= x1; }, [x1, x0] as const, { timeout: 10_000 });
			await page.evaluate(() => { (window as unknown as { __mc: Mc }).__mc.keys.forward = false; });
			await page.waitForTimeout(300);
			const b = await page.screenshot();
			const lapAfter = await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.renderSpace.lap);
			const camAfter = await page.evaluate(() => (window as unknown as { __mc: Mc }).__mc.renderer.camera.position.x);
			return { diff: await meanAbsDiff(a, b), laps: lapAfter - lapBefore, camJump: Math.abs(camAfter - camBefore) };
		};
		const interior = await crossDiff(255.6, 256.2);
		const seam = await crossDiff(511.6, 0.2);
		console.log(`interior diff ${interior.diff.toFixed(2)}, seam diff ${seam.diff.toFixed(2)}`);
		check(seam.laps === 1, 'crossing the seam counts one lap');
		check(seam.camJump < 3, `the camera moves continuously across the seam (moved ${seam.camJump.toFixed(2)})`);
		check(seam.diff <= interior.diff * 1.5 + 2, 'crossing the seam changes the picture no more than an interior crossing');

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

- [ ] **Step 3: Run it and show it can go red**

Run: `npm run smoke:planet`
Expected: `planet: all checks passed`, exit 0. Screenshots are in `planet-shots-out/`.

Red checks (each one temporary, then revert):
- `RENDER_SPACE.track` ignores crossings: "crossing the seam counts one lap" and the camera-continuity check fail.
- `installPlanetBend` uses the literal `C + (R+hp)(sinθ, cosθ)` form, or the twin's `th < 0.1` series is changed to
  `th < 0.0`: probe offsets grow, measured at y 400.
- `selectTiles` skips `tz < 0`: the ice check fails.
- `ceilingFor` returns `height + 56` always: the y 600 checks fail (the player stops at 312).

- [ ] **Step 4: Perf phases** — `scripts/perf-bench.ts`

Add to `PHASES`' default list after `fly`: `climb,orbit`. Add to `GATES`: `climbSeconds: 14, orbitOver50: 5`. Add the
phases next to `fly` in the runner loop:

```ts
					if (phase === 'climb') runs.push(await climb(page));
					if (phase === 'orbit') runs.push(await move(page, 'orbit', dir.dirX, dir.dirZ, 25, 10));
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
```

In `move`, accept the mode `'orbit'`: it is `fly` with `mc.player.position[1] = 600` and tier 5. Its signature type
becomes `'still' | 'walk' | 'fly' | 'orbit'`, and `if (mode === 'fly' || mode === 'orbit') { mc.player.flying = true;
mc.player.flySpeedTier = 5; mc.player.position[1] = mode === 'orbit' ? 600 : 140; }`.

Report rows:

```ts
	if (out.climb) rows.push(`| climb ground → 600, tier 2 (${med('climb', 'seconds').toFixed(1)} s) | ${med('climb', 'longTaskMs').toFixed(0)} | ${med('climb', 'over50')} | ${med('climb', 'fps').toFixed(1)} | ${med('climb', 'p95').toFixed(1)} | ${gate(med('climb', 'seconds') <= GATES.climbSeconds && med('climb', 'over50') <= GATES.flyOver50)} |`);
	if (out.orbit) rows.push(`| orbit y 600, tier 5, 10 s | ${med('orbit', 'longTaskMs').toFixed(0)} | ${med('orbit', 'over50')} | ${med('orbit', 'fps').toFixed(1)} | ${med('orbit', 'p95').toFixed(1)} | ${gate(med('orbit', 'over50') <= GATES.orbitOver50 && med('orbit', 'longTaskMs') <= GATES.flyLongTaskMs)} |`);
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
1. In a `main` checkout, run `xvfb-run -a npm run perf:bench -- --phases still,walk --port 5174`.
2. In `planet`, run `xvfb-run -a npm run perf:bench -- --phases still,walk,fly,climb,orbit --baseline <main's bench-out json>`.

Both use seed 3, which is a wrap world on `planet` (gen 4) and a flat v3 world on `main`.

- [ ] **Step 5: Run the bench**

Run (planet worktree): `xvfb-run -a npm run perf:bench -- --phases still,walk,fly,climb,orbit --reps 4 --baseline <path>`
Expected:
- every row `ok`;
- `climb` ≈ 12 s (gate 14 s);
- `still`/`walk` within 5 % fps of `main` (far land is hidden at ground level, so the only per-frame cost is
  `reimage` plus the uniform writes).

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

   Covered by `reimage` running every frame. A planet-shots step could teleport 400 blocks and check that the
   mounted chunks' mean distance to the camera stays under 160.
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

   That is acceptable (the switch is in the Esc menu), and C7c's ceiling test pins the 312 clamp.
