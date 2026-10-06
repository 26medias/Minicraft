# Road Builder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax. This plan is executed as a **Workflow**: one implementer agent per task, tasks of a phase in parallel on disjoint files, one review agent per phase.

**Goal:** A new build bot, `roads`, reads the geotags the City bots write, picks the nearest open road end and a target (another district's open end, or a door with no link), routes a road between them with managed slopes, tunnels (tunnel TNT) and bridges, builds it, verifies it by a walk check, and writes a `link` tag.

**Architecture:** A new planner on the existing build engine (`bots/src/build/`). Pure modules (profile DP, A* router, bridge generators, tunnel ops, `verifyRoute`, graded ops) are tested on the fake world; a small set of engine changes (one owner) adds water-pier placement, an end anchor, per-element kid radii, a tunnel blast visual and a link plan field.

**Tech Stack:** TypeScript, vitest, the bots workspace (`bots/`), the SDK (`packages/minicraft-bot`), the geotags feature already on this branch.

**Spec:** `docs/superpowers/specs/2026-10-05-road-builder-design.md` (revised after gate 1; read it before your task; it is the contract).

**Base:** branch `roadbuilder` in worktree `/home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder`, on `geotags` 7465787 (geotags is built and verified there). Locate code by function name, not line number.

## Global Constraints

- Indentation: tabs (1 tab = 4 spaces); match surrounding code, comment density and idiom.
- Bots import only `minicraft-bot`, `node:*` and other `bots/` files (guide Rule 4). No change to game or server behaviour (Rule 5): everything uses SDK exports.
- Kid rules for `roads`: strict (any kid edit is a kid cell; plans keep 13 blocks from the road's footprint, so the engine's 12 from each element's columns, one wider than the road, never abandons a planned road; the stop signal applies). `fastBuild: false`. No seam crossing in v1. At most one roads bot per world. Reach 160 blocks. Grade ≤ 1 block of rise per 3 columns; headroom rule of the spec §2.
- **Safety:** port 8080 and every systemd unit (`minicraft-*`, `mcbot-*`) are LIVE: never contact, list, stop or restart them; every server, vite or browser a task starts uses its own free port and temp database, headless only, stopped by port only (`fuser -k <port>/tcp`); never contact noah.leap-forward.ca or minicraft-server.leap-forward.ca; never create `.env.local`; scratch work in your own `mktemp -d` under /tmp, deleted when done.
- **Git:** stage explicit paths only (never `git add -A` / `.`); never use bare `git stash`; never commit `.claude/agent-memory/` or probe files. In parallel phases implementers do **not** commit: the integrator commits per lane with `git add <paths>` then `git commit -m ... -- <paths>`. Trailers: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9`.
- **Instruments:** every test names the breakage that turns it red ("Red on: …") and the review step re-runs it on a scratch copy; a test with no named red is a plan failure.
- **Dependencies:** the worktree uses the geotags worktree's `node_modules` if none is present: run `npx` from the worktree (it resolves up), or `npm ci --prefer-offline --no-audit --no-fund` once in the worktree (the first task of phase 0 does it).

## Names fixed across tasks (use exactly; the owner of a file defines the details)

- `bots/src/build/library/road-profile.ts`: `gradeProfile(ground: number[], y0: number, y1: number, opts?: { floor?: number }): number[] | null` (null = too steep).
- `bots/src/build/planners/road-router.ts`: `type Col = { x: number; z: number }`; `type RunKind = 'ground' | 'tunnel' | 'bridge'`; `type Run = { kind: RunKind; cols: Col[]; y: number[]; ground: number[]; bridge?: BridgeKind; floor?: number[] }`; `type Route = { runs: Run[]; length: number }`; `interface RoadFacts` (`top(x,z)`, `waterTop(x,z)`, `blocked(x,z)`, `cellAt(x,y,z): 'air' | 'solid' | 'liquid'` etc., defined by P2); `routeRoad(facts, start: Col & { y: number }, goal: Col & { y: number }, half: number): Route | { err: 'unroutable' | 'too-steep' }`.
- `bots/src/build/planners/road-verify.ts`: `verifyRoute(world: ReadWorld, route: Route, half: number): { ok: true } | { ok: false; at: Col; why: string }`.
- `bots/src/build/library/road-tunnel.ts`: `tunnelOps(run: Run, half: number, style: RoadStyle, world: ReadWorld): Op[] | { err: string }`.
- `bots/src/build/library/bridges.ts`: `type BridgeKind = 'deck' | 'pier' | 'arch' | 'suspension'`; `chooseBridge(span: number): BridgeKind | null`; `bridgeOps(kind: BridgeKind, run: Run, half: number, style: RoadStyle): BridgeOp[] | { err: string }` (`BridgeOp` is `Op` with `over?: 'water'`: ops placing into water carry it; `{ err }` is a refusal, as `tunnelOps`'s).
- `bots/src/build/engine/ops.ts`: `gradedOps(cols: Array<{ x: number; z: number; g: number; y: number }>, half: number, style: RoadStyle, opts?: { trees?: boolean }): Op[]`; `Op` gains `over?: 'water'`.
- Engine: `BotDef.anchor` accepts `'end'`; `BotDef.blastFx?: string`; `TownPlan.link?: { endId: number; endKey: string; targetId: number; targetKey: string }`.
- Planner: `bots/src/build/planners/roads.ts` exports `roadPlanner()`; `bots/src/build/planners/road-tags.ts` exports `roadLinkTags`; bot: `bots/src/build/bots/roads.ts` exports `roadsBot`.

## Execution order (Workflow phases)

| Phase | Tasks (parallel unless noted) | File ownership |
|---|---|---|
| 0 | install check | none |
| 1 | P1 profile + gradedOps · P2 router · P3 verifyRoute + tunnel ops · P4 bridges deck + pier · R2 style slots + registry | P1: `library/road-profile.ts`, `engine/ops.ts` (gradedOps only); P2: `planners/road-router.ts`; P3: `planners/road-verify.ts`, `library/road-tunnel.ts`; P4: `library/bridges.ts`; R2: `library/styles.data.ts`, `library/registry.ts` |
| 2 | R1 engine changes (serial, one owner) | `engine/engine.ts`, `engine/state.ts`, `planners/planner.ts`, `brain2/safety.ts`, `bots/bot.ts`; also `engine/ops.ts` (`Op.over`), `engine/tagging.ts` (the context and the watch), `bots/src/brain2/types.ts` (`over` on the `place` action), `bots/src/builder/builder.ts` (`checkPlace`); tests `test/build/road-fixture.ts`, `engine-road.test.ts` |
| 3 | R3 planner + BotDef + panel + link tags (serial) | `planners/roads.ts`, `planners/road-tags.ts`, `bots/roads.ts`, `bots/index.ts`, `bots/panel/lib.ts`; tests `test/build/roads-*.test.ts`, `road-tags.test.ts`, `road-real.ts`, and the edits to `bots.test.ts` and `city-tags.test.ts` |
| 4 | R4 arch + suspension · R5 estate tags · R6 e2e + docs | R4: `library/bridges.ts`; R5: `planners/estate*.ts`, `planners/city-tags.ts` (five exports), `bots/roman.ts`, `bots/mansion.ts` (the planner is shared by both), `test/build/city-tags.test.ts`; R6: `bots/test/e2e-roads.ts`, `bots/test/e2e.ts`, `bots/test/roads-scene.ts`, docs |

`ops.ts` is owned by P1 in phase 1 (`gradedOps`), by R1 in phase 2 (`Op.over`): never in the same phase. Files are relative to `bots/src/build/` unless they start with `bots/` or `test/`.

---
# Lane A: routing (P1 profile and graded ops, P2 router, P3 verifier and tunnel ops)

> Part of the Road Builder plan. Read `00-header.md` and the spec first. Everything in this lane was **built and run on a scratch copy** (`git archive HEAD | tar -x`, then the code blocks below extracted and written verbatim): baseline `cd bots && npx vitest run test/build` was 20 files / 182 tests green; with this lane 26 files / 242 tests green (60 new), `npx tsc --noEmit` and `npx eslint src test` clean, `test/boundary.test.ts` green, and every mutant named below was run (green before, red after).

## Lane rules (read before any task)

- **Order inside the lane: P1, then P2, then P3.** They touch disjoint files, but P2 imports `gradeProfile` (P1) and P3 imports `footprint`, `prismCells`, `tunnelFlaws` and the `Route`/`Run` types (P2). One implementer does the lane in that order, or three implementers run strictly in that order; the three cannot run in parallel and still typecheck. The other phase-1 lanes (P4 bridges, R2 styles) do not import this lane and this lane imports nothing from them: `Run.bridge` is written as the literal union `'deck' | 'pier' | 'arch' | 'suspension'` (identical to `BridgeKind`), and the style types are structural `Pick`s of `TownStyle` (below).
- **Build prerequisite.** The tests import `minicraft-bot`, which resolves to `packages/minicraft-bot/dist` (git-ignored). The roadbuilder worktree has no `dist` today. Phase 0 must produce it (`npm run build:bot` at the repo root; on a scratch copy `cp -r /home/julien/Projects/Minicraft/.claude/worktrees/geotags/packages/minicraft-bot/dist <scratch>/packages/minicraft-bot/`). Without it every `test/build` file fails with "Failed to resolve import minicraft-bot" (that is what the baseline run on a bare `git archive` shows).
- **Scratch verification** (every "Red on" below was run this way): `S=$(mktemp -d /tmp/plan-a.XXXXXX); git archive HEAD | tar -x -C $S; ln -s /home/julien/Projects/Minicraft/.claude/worktrees/geotags/node_modules $S/node_modules; mkdir -p $S/bots/node_modules; ln -s ../../packages/minicraft-bot $S/bots/node_modules/minicraft-bot` plus the `dist` copy above; work in `$S/bots`; `rm -rf $S` at the end. Tests take ~2 minutes for the whole `test/build` directory; run single files while iterating.
- **Style:** tabs; names fixed by the header are used exactly. Types the header uses but nobody defines (`RoadStyle`, `ReadWorld`) are defined structurally here (see "Types this lane defines").
- No commit in the lane; the integrator commits (see the last paragraph).
- `npx eslint ...` run from `bots/` resolves the root `node_modules/.bin`; if `npx` cannot find it, call `../node_modules/.bin/eslint src/build test/build` (the scratch copy needed this).

## Types this lane defines (exact, for the other lanes)

```ts
// bots/src/build/planners/road-router.ts
export type { Col };                                   // { x: number; z: number }, re-exported from engine/geometry.ts
export type RunKind = 'ground' | 'tunnel' | 'bridge';
export type Run = {
	kind: RunKind;
	cols: Col[];                                       // centre-line columns, in order, 4-adjacent
	y: number[];                                       // road SURFACE BLOCK y per column (the cell the road is made of; feet stand at y + 1)
	ground: number[];                                  // groundTop per column (the lake bed / gap bottom under a bridge)
	bridge?: 'deck' | 'pier' | 'arch' | 'suspension';  // set by the planner from chooseBridge(span); the router never sets it
	floor?: number[];                                  // bridge runs only: where the piers stand; the router sets a copy of `ground` (the bed), R3's `fitBridge` replaces it with the highest bed across the width
};
export type Route = { runs: Run[]; length: number };   // runs partition the path column by column; length = total columns
export type RouteErr = { err: 'unroutable' | 'too-steep' };
export type CellKind = 'air' | 'solid' | 'liquid';
export interface RoadFacts {
	top(x: number, z: number): number;                 // groundTop, -1 where none
	waterTop(x: number, z: number): number | null;     // y of the top water cell when the column's top is water
	blocked(x: number, z: number): boolean;            // kid ring, other districts' builds, spawn: never route here
	cellAt(x: number, y: number, z: number): CellKind; // the header names it too (it first said `solidNear`)
}
export const ROAD_COST: {
	NODE_CAP: 40000; MARGIN: 24; GROUND: 1; BRIDGE: 3; ROCK: 2; TURN: 3; TURN_WET: 12; SEAM: 24; MIN_RUN: 4;
	TUNNEL_DEPTH: 3; TUNNEL_COLS: 6; FILL_MAX: 6; PIER_MAX: 20; RETRIES: 4;
};
export function routeRoad(facts: RoadFacts, start: Col & { y: number }, goal: Col & { y: number }, half: number, opts?: { nodeCap?: number }): Route | RouteErr;
export function footprint(cols: readonly Col[], half: number): Array<{ x: number; z: number; i: number; edge: boolean }>;
export function prismCells(cols: readonly Col[], y: readonly number[], half: number): Array<{ x: number; y: number; z: number; i: number; k: number }>;
export function tunnelFlaws(read: Pick<RoadFacts, 'cellAt' | 'top'>, cols: readonly Col[], y: readonly number[], half: number): string | null;
export function splitRun(run: Run, max?: number): Run[];   // max default 60
export class WorldFacts implements RoadFacts {
	constructor(world: WorldView, isBlocked?: (x: number, z: number) => boolean);
	fill(box: Box, slicer: Slicer): Promise<void>;     // the sliced fact filling; cached across the engine's radius retries
	readonly cached: number;
}

// bots/src/build/planners/road-verify.ts
export type ReadWorld = Pick<WorldView, 'getBlock' | 'blockName' | 'isSolid' | 'isLiquid'>;
export type Verdict = { ok: true } | { ok: false; at: Col; why: string };
export function verifyRoute(world: ReadWorld, route: Route, half: number): Verdict;

// bots/src/build/library/road-tunnel.ts
export type TunnelStyle = Pick<TownStyle, 'road' | 'light'> & { sidewalk?: string };   // any CityStyle fits
export function tunnelOps(run: Run, half: number, style: TunnelStyle, world: ReadWorld): Op[] | { err: string };

// bots/src/build/engine/ops.ts (appended)
export type GradedStyle = Pick<TownStyle, 'road' | 'foundation'> & { sidewalk?: string };   // any CityStyle fits
export interface GradedCol { x: number; z: number; g: number; y: number; edge?: boolean }
export function gradedOps(cols: ReadonlyArray<GradedCol>, half: number, style: GradedStyle, opts?: { trees?: boolean }): Op[];

// bots/src/build/library/road-profile.ts
export interface ProfileOpts { floor?: number | number[] }
export function gradeProfile(ground: number[], y0: number, y1: number, opts?: ProfileOpts): number[] | null;
export function gradeOk(y: readonly number[]): boolean;
```

Contract notes the consumers (R3 planner, P4 bridges) must read:

1. **`y` of `start` and `goal` is the road surface block's height** (the tag box's `y` / `plazaY`), one below the standing cell the tags call `approach`. R3 passes `approach.y - 1`.
2. **`gradedOps` takes every column of the road's width** (not the centre line). R3 builds them as `footprint(allCols, half)` over the WHOLE path (never per run: a run's own squares would overlap the next run's), filtered by the kind of run `f.i` falls in, with `g = facts.top(f.x, f.z)` and `y = heights[f.i]`. `footprint` already leaves out the squares' overhang beyond the two end columns (the neighbouring road's cells).
3. **Blocked columns.** The router exempts the columns within `half + 1` of the start and of the goal from `facts.blocked` (an end stands inside its own district's ring). R3's `blocked` must still forbid the other buildings, the kid ring and spawn everywhere else.
4. **Bridge decks are never on a ground cell.** On a bridge column whose centre is dry (a bank the road's width touches water from) the deck is at least `ground + 1`; so a bridge run's deck cell is air or water at plan time ("ops only on air or water" holds for P4). The deck of a bridge is fitted level: the highest of its floors and its two banks. Consequence: a lake whose banks are 64 high and whose water top is 63 gets a deck at 65, not at `waterTop + 1 = 64` as the spec's §3.5 says; this is the price of a deck that never collides with the bank block.
5. A `bridge` run is at least 4 columns, straight (collinear); a `tunnel` run is at least 4 (in practice 6, the rule is "cut deeper than 3 for 6 or more columns") and straight; both are split at bends into separate runs. `Run.bridge` is for the planner: `chooseBridge(run.cols.length)`, `null` → treat the route as `unroutable`.
6. Tunnels are fitted **level between the end heights** (rock costs the same at any height; without this the profile climbs inside the hill). They may still step where the ends differ.
7. The router is synchronous; the sliced part is `WorldFacts.fill(box, slicer)`, which R3 awaits before calling `routeRoad` (box = the search box: the two ends' bounding box grown by `ROAD_COST.MARGIN`, clipped to 0..511).

---

## Task P1: road-profile.ts (`gradeProfile` DP) and `gradedOps` in engine/ops.ts

**Files:**
- Create: `bots/src/build/library/road-profile.ts`
- Modify: `bots/src/build/engine/ops.ts` (one import line and an appended block; `Op` and everything else untouched: R1 changes `Op` in phase 2)
- Create: `bots/test/build/road-world.ts` (test helper, shared by P2 and P3)
- Create: `bots/test/build/road-profile.test.ts`, `bots/test/build/road-graded.test.ts`

**Interfaces:**
- Consumes: `Op` and `snake` (already in `ops.ts`), `ck` (`engine/geometry.ts`), `TownStyle` (`library/styles.data.ts`, type only), `FakeWorld`, `id` (`test/fake-port.ts`).
- Produces: `gradeProfile`, `gradeOk`, `ProfileOpts` (road-profile.ts); `gradedOps`, `GradedCol`, `GradedStyle` (ops.ts); `HeightWorld`, `applyOps` (test helper).

The rules implemented: a profile is the surface block `y` per column; steps are exactly one block and a step is followed by two flat transitions (so at most 1 block per 3 columns, in either direction); ends are exact; the cost is Σ|y − ground|; a `floor` (a number, or one per column) is a lower bound. A DP over (column, height, flat transitions still owed). `gradeOk` is the independent oracle the tests hold the DP to (it hard-codes the 3, it shares no constant with the DP).

`gradedOps` semantics, fixed here: per column, clears from `max(g, y) + 4` (the 4th cell is the jump headroom at a step; `opts.trees` clears up to `max(g, y) + 10`, a whole tree) down to `min(g + 1, y)` (so the ground cell at `y` is cleared before it is paved), then the foundation from `g + 1` to `y - 1` where the road is above ground (it is also every step's riser: each column is solid down to the ground), then the surface at `y` (`style.road`; `style.sidewalk` on `edge` columns when `half >= 2`). All clears first, top down; then places, bottom up in the engine's snake order. A column twice is done once; a column with `g < 1` is skipped. It does not read the world: the engine skips a clear of air and refuses anything not natural.

- [ ] **Step 1: Write the test helper** `bots/test/build/road-world.ts`

<!-- file: bots/test/build/road-world.ts -->
```ts
// Test helpers for the road builder: a world with a height function, facts from plain functions, and an op applier.
import { FakeWorld, id } from '../fake-port.js';
import type { Op } from '../../src/build/engine/ops.js';

/** A world whose ground height (grass over stone) and water surface (null: dry) are functions of the column; writes go to an overlay. */
export class HeightWorld extends FakeWorld {
	private readonly cells = new Map<string, number>();
	constructor(private readonly ground: (x: number, z: number) => number, private readonly water: (x: number, z: number) => number | null = () => null) {
		super();
	}
	override getBlock(x: number, y: number, z: number): number {
		return this.cells.get(`${x},${y},${z}`) ?? this.generatedBlock(x, y, z);
	}
	override generatedBlock(x: number, y: number, z: number): number {
		if (x < 0 || z < 0 || x >= 512 || z >= 512 || y < 0 || y >= 256) return 0;
		const g = this.ground(x, z);
		if (y > g) {
			const w = this.water(x, z);
			return w !== null && y <= w ? id('water') : 0;
		}
		return y === g ? id('grass_block') : id('stone');
	}
	override set(x: number, y: number, z: number, b: number | string): void {
		this.cells.set(`${x},${y},${z}`, typeof b === 'string' ? id(b) : b);
	}
}

/** What the engine does with an op list on a world: a clear empties a cell, a place fills an empty cell only. */
export function applyOps(world: HeightWorld, ops: readonly Op[]): void {
	for (const o of ops) {
		if (o.b === null) world.set(o.x, o.y, o.z, 0);
		else if (world.getBlock(o.x, o.y, o.z) === 0) world.set(o.x, o.y, o.z, o.b);
	}
}
```

- [ ] **Step 2: Write the profile tests** `bots/test/build/road-profile.test.ts`

<!-- file: bots/test/build/road-profile.test.ts -->
```ts
// The road profile DP: the grade rule, exact ends, minimal cut and fill (against brute force), the floor.
import { describe, expect, it } from 'vitest';
import { gradeOk, gradeProfile } from '../../src/build/library/road-profile.js';

/** A tiny seeded generator (mulberry32), so a failing case can be replayed. */
function rng(seed: number): () => number {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const cost = (y: number[], g: number[]) => y.reduce((s, v, i) => s + Math.abs(v - g[i]), 0);

/** The cheapest grade-legal profile in [0, top] by trying every one (the oracle the DP is held to). */
function brute(g: number[], y0: number, y1: number, top: number, floor = -Infinity): number | null {
	let best: number | null = null;
	const y = new Array<number>(g.length).fill(0);
	const go = (i: number) => {
		if (i === g.length) {
			if (y[i - 1] !== y1 || !gradeOk(y)) return;
			const c = cost(y, g);
			if (best === null || c < best) best = c;
			return;
		}
		for (let v = 0; v <= top; v++) {
			if (v < floor || (i === 0 && v !== y0)) continue;
			y[i] = v;
			if (i > 0 && Math.abs(y[i] - y[i - 1]) > 1) continue;
			go(i + 1);
		}
	};
	go(0);
	return best;
}

describe('gradeOk (the oracle)', () => {
	it('accepts one step per three columns and refuses closer steps and steps of 2', () => {
		expect(gradeOk([0, 0, 0, 1, 1, 1, 2])).toBe(true);
		expect(gradeOk([0, 1, 1, 1, 0])).toBe(true);
		expect(gradeOk([0, 1, 1, 2])).toBe(false);
		expect(gradeOk([0, 1, 0])).toBe(false);
		expect(gradeOk([0, 2])).toBe(false);
	});
});

describe('gradeProfile', () => {
	it('flat ground gives the flat profile', () => {
		expect(gradeProfile([64, 64, 64, 64, 64], 64, 64)).toEqual([64, 64, 64, 64, 64]);
	});

	// Red on: a DP that breaks ties or costs wrongly (a mutant using ground[i - 1] in the cost turns it red).
	it('follows ground that already obeys the grade, exactly', () => {
		const g = Array.from({ length: 31 }, (_, i) => 64 + Math.floor(i / 3));
		expect(gradeProfile(g, 64, 74)).toEqual(g);
	});

	// Red on: a mutant that lets a step follow a step after one flat column (FLAT_AFTER_STEP = 1), or allows a step of 2.
	it('always obeys the grade and keeps the ends exact (200 random grounds)', () => {
		const r = rng(7);
		let found = 0;
		for (let t = 0; t < 200; t++) {
			const n = 2 + Math.floor(r() * 30);
			const g: number[] = [];
			let v = 20 + Math.floor(r() * 10);
			for (let i = 0; i < n; i++) g.push((v += Math.floor(r() * 5) - 2));
			const y0 = g[0] + Math.floor(r() * 3) - 1, y1 = g[n - 1] + Math.floor(r() * 3) - 1;
			const y = gradeProfile(g, y0, y1);
			if (!y) continue;
			found++;
			expect(y.length).toBe(n);
			expect(y[0]).toBe(y0);
			expect(y[n - 1]).toBe(y1);
			expect(gradeOk(y)).toBe(true);
		}
		expect(found).toBeGreaterThan(60);
	});

	// Red on: any mutant whose cost or transitions are not optimal (cost of the wrong column, a missing step option).
	it('minimises cut plus fill: equals brute force on 150 small cases', () => {
		const r = rng(11);
		for (let t = 0; t < 150; t++) {
			const n = 2 + Math.floor(r() * 6);
			const g = Array.from({ length: n }, () => Math.floor(r() * 4));
			const y0 = Math.floor(r() * 4), y1 = Math.floor(r() * 4);
			const want = brute(g, y0, y1, 3);
			const y = gradeProfile(g, y0, y1);
			if (want === null) expect(y).toBeNull();
			else {
				expect(y).not.toBeNull();
				expect(cost(y!, g)).toBe(want);
			}
		}
	});

	// Red on: a mutant that allows a step every column (FLAT_AFTER_STEP = 0) returns a profile for the 4-high case.
	it('is too steep when the ends differ by more than one block per three columns', () => {
		const g = new Array(10).fill(64);
		expect(gradeProfile(g, 64, 67)).not.toBeNull();
		expect(gradeProfile(g, 64, 68)).toBeNull();
		expect(gradeProfile(g, 68, 64)).toBeNull();
	});

	// Red on: a profile that ignores the floor (the deck would sink into the water).
	it('never goes below the floor, and refuses an end below it', () => {
		const g = [60, 60, 60, 60, 60, 60, 60];
		expect(gradeProfile(g, 64, 64, { floor: 64 })).toEqual([64, 64, 64, 64, 64, 64, 64]);
		const per = gradeProfile(g, 62, 62, { floor: [62, 63, 63, 63, 63, 63, 62] });
		expect(per).not.toBeNull();
		per!.forEach((v, i) => expect(v).toBeGreaterThanOrEqual([62, 63, 63, 63, 63, 63, 62][i]));
		expect(gradeOk(per!)).toBe(true);
		expect(gradeProfile(g, 63, 64, { floor: 64 })).toBeNull();
	});

	it('handles one column and none', () => {
		expect(gradeProfile([5], 5, 5)).toEqual([5]);
		expect(gradeProfile([5], 5, 6)).toBeNull();
		expect(gradeProfile([], 5, 5)).toEqual([]);
	});
});
```

- [ ] **Step 3: Write the gradedOps tests** `bots/test/build/road-graded.test.ts`

<!-- file: bots/test/build/road-graded.test.ts -->
```ts
// gradedOps: the edits of a graded road, as lists and as applied to a world.
import { describe, expect, it } from 'vitest';
import { blockId } from 'minicraft-bot';
import { gradedOps, type GradedCol } from '../../src/build/engine/ops.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { HeightWorld, applyOps } from './road-world.js';

const style = CITY_STYLES[0];
const id = (n: string) => blockId(n)!;

describe('gradedOps', () => {
	// Red on: clearing from max(g, y) + 3 instead of + 4 (the cell above a step's jump stays), or not at all.
	it('clears from the lower of ground and surface up to four above the higher', () => {
		const ops = gradedOps([{ x: 5, z: 5, g: 10, y: 12 }], 1, style);
		const clears = ops.filter((o) => o.b === null).map((o) => o.y);
		expect(clears).toEqual([16, 15, 14, 13, 12, 11]);
		const cut = gradedOps([{ x: 5, z: 5, g: 14, y: 11 }], 1, style).filter((o) => o.b === null).map((o) => o.y);
		expect(cut).toEqual([18, 17, 16, 15, 14, 13, 12, 11]);
	});

	// Red on: a mutant that skips the foundation (the surface would float) or puts it on the surface cell.
	it('fills the foundation from the ground up to the surface where the road is above ground', () => {
		const places = gradedOps([{ x: 5, z: 5, g: 10, y: 13 }], 1, style).filter((o) => o.b !== null);
		expect(places).toEqual([
			{ x: 5, y: 11, z: 5, b: style.foundation },
			{ x: 5, y: 12, z: 5, b: style.foundation },
			{ x: 5, y: 13, z: 5, b: style.road },
		]);
		expect(gradedOps([{ x: 5, z: 5, g: 10, y: 10 }], 1, style).filter((o) => o.b !== null)).toEqual([{ x: 5, y: 10, z: 5, b: style.road }]);
	});

	// Red on: a mutant that clears only above y (a paved cut would hold the old ground block and the paving be skipped).
	it('clears the ground cell it paves, and all clears come before all places, top down', () => {
		const ops = gradedOps([{ x: 1, z: 1, g: 10, y: 10 }, { x: 2, z: 1, g: 9, y: 10 }], 1, style);
		const firstPlace = ops.findIndex((o) => o.b !== null);
		expect(ops.slice(0, firstPlace).every((o) => o.b === null)).toBe(true);
		expect(ops.slice(firstPlace).every((o) => o.b !== null)).toBe(true);
		expect(ops.some((o) => o.b === null && o.x === 1 && o.y === 10)).toBe(true);
		const ys = ops.slice(0, firstPlace).map((o) => o.y);
		expect(ys).toEqual([...ys].sort((a, b) => b - a));
	});

	// Red on: a mutant without the dedupe (a shared column of two elements placed twice).
	it('does one column once, and skips a column with no ground', () => {
		const c: GradedCol = { x: 1, z: 1, g: 10, y: 10 };
		expect(gradedOps([c, c, { x: 2, z: 2, g: -1, y: 10 }], 1, style).filter((o) => o.b !== null)).toHaveLength(1);
	});

	// Red on: a mutant that ignores `trees` (a trunk 6 high would stay in the road).
	it('clears a whole tree with opts.trees', () => {
		const ys = gradedOps([{ x: 1, z: 1, g: 10, y: 10 }], 1, style, { trees: true }).filter((o) => o.b === null).map((o) => o.y);
		expect(Math.max(...ys)).toBe(20);
	});

	// Red on: a mutant that paves the sidewalk on a 3-wide road, or never.
	it('paves the outer lane with the sidewalk only on a road 5 wide', () => {
		const col = { x: 1, z: 1, g: 10, y: 10, edge: true };
		expect(gradedOps([col], 2, style).find((o) => o.b)!.b).toBe(style.sidewalk);
		expect(gradedOps([col], 1, style).find((o) => o.b)!.b).toBe(style.road);
		expect(gradedOps([{ ...col, edge: false }], 2, style).find((o) => o.b)!.b).toBe(style.road);
	});

	// Red on: any of the above going wrong in the world: a floating surface, a block left in the headroom, a hole in the fill.
	it('on a world: a cut, a flat and a fill column end up as a solid road with 4 free cells above', () => {
		const ground = (x: number) => (x === 10 ? 66 : x === 11 ? 64 : 62);
		const world = new HeightWorld((x) => ground(x));
		world.set(12, 63, 5, 'oak_log');
		world.set(12, 64, 5, 'oak_log');
		const cols: GradedCol[] = [10, 11, 12].map((x) => ({ x, z: 5, g: ground(x), y: 64 }));
		applyOps(world, gradedOps(cols, 1, style));
		for (const c of cols) {
			expect(world.getBlock(c.x, 64, 5)).toBe(id(style.road));
			for (let y = 65; y <= 68; y++) expect(world.getBlock(c.x, y, 5)).toBe(0);
			for (let y = 55; y < 64; y++) expect(world.isSolid(world.getBlock(c.x, y, 5))).toBe(true);
		}
		expect(world.getBlock(12, 63, 5)).toBe(id(style.foundation));
	});
});
```

- [ ] **Step 4: Run them red**

Run: `cd bots && npx vitest run test/build/road-profile.test.ts test/build/road-graded.test.ts`
Expected: both files FAIL to load ("Failed to resolve import ... road-profile.js" and a missing `gradedOps` export).

- [ ] **Step 5: Create `bots/src/build/library/road-profile.ts`**

<!-- file: bots/src/build/library/road-profile.ts -->
```ts
/**
 * Road profiles: the surface height of every column of a run, graded. The grade rule (spec §2): a step is exactly one
 * block, and after a step the next two transitions are flat, so a road rises at most 1 block per 3 columns.
 */

/** The cap on how low the road may go: one height for every column, or one per column (a bridge over water: waterTop + 1). */
export interface ProfileOpts { floor?: number | number[] }

/** Flat transitions that must follow a step. */
const FLAT_AFTER_STEP = 2;

/** Weights: a block of cut or fill dwarfs a step, so steps only break ties. */
const W_BLOCK = 1000;
const W_STEP = 1;

/** Whether `y` obeys the grade rule: steps of at most 1, and at least 3 transitions between two steps (a literal: the DP's oracle must not share its constant). */
export function gradeOk(y: readonly number[]): boolean {
	let lastStep = -Infinity;
	for (let t = 0; t < y.length - 1; t++) {
		const d = Math.abs(y[t + 1] - y[t]);
		if (d > 1) return false;
		if (d === 1) {
			if (t - lastStep < 3) return false;
			lastStep = t;
		}
	}
	return true;
}

/**
 * The height of each column of a run: the grade-legal profile from `y0` (first column) to `y1` (last column) that
 * minimises cut plus fill, Σ|y[i] − ground[i]|, never below `opts.floor`. Null when no legal profile exists (the
 * ends differ by more than the grade allows over the run's length, or an end is below the floor). Ties go to the
 * lower profile with fewer steps; the result is deterministic.
 */
export function gradeProfile(ground: number[], y0: number, y1: number, opts: ProfileOpts = {}): number[] | null {
	const n = ground.length;
	if (n === 0) return [];
	const floorAt = (i: number): number => (typeof opts.floor === 'number' ? opts.floor : opts.floor?.[i] ?? -Infinity);
	if (y0 < floorAt(0) || y1 < floorAt(n - 1)) return null;
	if (n === 1) return y0 === y1 ? [y0] : null;
	let lo = Math.min(y0, y1), hi = Math.max(y0, y1);
	for (let i = 0; i < n; i++) {
		lo = Math.min(lo, ground[i]);
		hi = Math.max(hi, ground[i], Number.isFinite(floorAt(i)) ? floorAt(i) : hi);
	}
	const H = hi - lo + 1, S = FLAT_AFTER_STEP + 1;
	// cost[(i * H + (y - lo)) * S + need]: the cheapest way to stand at height y in column i with `need` flat transitions owed.
	const cost = new Float64Array(n * H * S).fill(Infinity);
	const from = new Int32Array(n * H * S).fill(-1);
	const at = (i: number, y: number, need: number) => (i * H + (y - lo)) * S + need;
	cost[at(0, y0, 0)] = Math.abs(y0 - ground[0]) * W_BLOCK;
	for (let i = 0; i + 1 < n; i++) {
		const f = floorAt(i + 1);
		for (let y = lo; y <= hi; y++) {
			for (let need = 0; need < S; need++) {
				const here = at(i, y, need);
				const c = cost[here];
				if (c === Infinity) continue;
				const relax = (y2: number, need2: number, extra: number) => {
					if (y2 < lo || y2 > hi || y2 < f) return;
					const next = at(i + 1, y2, need2);
					const c2 = c + Math.abs(y2 - ground[i + 1]) * W_BLOCK + extra;
					if (c2 < cost[next]) {
						cost[next] = c2;
						from[next] = here;
					}
				};
				relax(y, Math.max(need - 1, 0), 0);
				if (need === 0) {
					relax(y - 1, FLAT_AFTER_STEP, W_STEP);
					relax(y + 1, FLAT_AFTER_STEP, W_STEP);
				}
			}
		}
	}
	let best = -1;
	for (let need = 0; need < S; need++) {
		const k = at(n - 1, y1, need);
		if (cost[k] < (best < 0 ? Infinity : cost[best])) best = k;
	}
	if (best < 0) return null;
	const out = new Array<number>(n);
	for (let i = n - 1, k = best; i >= 0; i--) {
		out[i] = lo + (Math.floor(k / S) % H);
		k = from[k];
	}
	return out;
}
```

- [ ] **Step 6: Edit `bots/src/build/engine/ops.ts`**: add the type import, then append the block at the end of the file.

<!-- edit: bots/src/build/engine/ops.ts -->
```ts
import type { Blueprint } from '../library/draft.js';
```
```ts
import type { Blueprint } from '../library/draft.js';
import type { TownStyle } from '../library/styles.data.js';
```

Append at the end of `bots/src/build/engine/ops.ts`:

<!-- append: bots/src/build/engine/ops.ts -->
```ts
/** What `gradedOps` reads of a style: the surface, the foundation, and (a 5-wide road) the sidewalk on its outer lane. */
export type GradedStyle = Pick<TownStyle, 'road' | 'foundation'> & { sidewalk?: string };

/** One column of a graded road: its ground height `g`, its surface height `y`, and whether it is an outer lane. */
export interface GradedCol { x: number; z: number; g: number; y: number; edge?: boolean }

/** How far above the road a tree is cleared with `opts.trees` (a trunk and its crown). */
const TREE_CLEAR = 10;

/**
 * A graded road's edits, per column of `cols` (every column of the road's width, each with its own ground `g` and
 * surface `y`): everything between the lower of the two and `max(g, y) + 4` cleared top down (the 4th cell is the
 * jump's headroom at a step; `opts.trees` clears up to `TREE_CLEAR`, a whole tree), then bottom up the foundation under
 * the surface where `y > g` (it is also each step's riser: every column is solid down to the ground) and the surface at
 * `y`. The ground cell at `y` is cleared first, so a paved cut never holds the old block. `half` 2 or more paves the
 * `edge` columns with the sidewalk. Pure: the engine skips a clear of air and refuses anything not natural.
 */
export function gradedOps(cols: ReadonlyArray<GradedCol>, half: number, style: GradedStyle, opts: { trees?: boolean } = {}): Op[] {
	const clears: Op[] = [];
	const places: Op[] = [];
	const seen = new Set<string>();
	for (const c of cols) {
		const k = ck(c.x, c.z);
		if (seen.has(k) || c.g < 1) continue;
		seen.add(k);
		const top = Math.max(c.g, c.y) + (opts.trees ? TREE_CLEAR : 4);
		for (let y = top; y >= Math.min(c.g + 1, c.y); y--) clears.push({ x: c.x, y, z: c.z, b: null });
		for (let y = c.g + 1; y < c.y; y++) places.push({ x: c.x, y, z: c.z, b: style.foundation });
		places.push({ x: c.x, y: c.y, z: c.z, b: c.edge && half >= 2 && style.sidewalk ? style.sidewalk : style.road });
	}
	clears.sort((a, b) => b.y - a.y || a.x - b.x || a.z - b.z);
	places.sort(snake);
	return [...clears, ...places];
}
```

- [ ] **Step 7: Run green, typecheck, lint**

Run: `cd bots && npx vitest run test/build/road-profile.test.ts test/build/road-graded.test.ts && npx tsc --noEmit && npx eslint src/build test/build`
Expected: `Test Files  2 passed (2)`, `Tests  15 passed (15)` (8 profile, 7 graded), tsc and eslint print nothing.

**Red on (per test, each verified by a mutant in step 8):**
- `follows ground that already obeys the grade, exactly`, `minimises cut plus fill (brute force)`: cost of the wrong column (`ground[i]` for `ground[i + 1]`).
- `always obeys the grade ... (200 random grounds)`, `is too steep ...`: `FLAT_AFTER_STEP` 2 to 1 or 0 (steps allowed too close), a step of 2.
- `never goes below the floor`: the floor test removed from the DP.
- gradedOps: `clears from the lower ... four above`: clear top 3; `fills the foundation`: foundation loop empty; `clears the ground cell it paves`: clear range starting above `y`; `does one column once`: dedupe removed; `clears a whole tree`: `trees` ignored; `paves the outer lane`: sidewalk for `half >= 1`; `on a world ...`: any of these, seen as a floating surface or a block left in the headroom.

- [ ] **Step 8: Instrument check** on a scratch copy. Save the mutation helper once as `/tmp/plan-a.mutate.sh` (it is reused by P2 and P3):

```bash
#!/usr/bin/env bash
# usage: mutate.sh <file> <old> <new> <test files...>   (run from the scratch copy's bots/ directory)
# Applies one textual mutant (the old text must occur exactly once), runs the named tests, restores the file.
# Prints RED when at least one test fails (the mutant is caught), GREEN (survived) otherwise.
set -u
file=$1 old=$2 new=$3
shift 3
cp "$file" "$file.orig"
OLD="$old" NEW="$new" python3 - "$file" <<'PY' || { mv "$file.orig" "$file"; echo "NO-MATCH: $old"; exit 2; }
import os, sys
p = sys.argv[1]
s = open(p).read()
old, new = os.environ['OLD'], os.environ['NEW']
if s.count(old) != 1:
    sys.exit(1)
open(p, 'w').write(s.replace(old, new))
PY
if npx vitest run "$@" >/tmp/plan-a.mut.out 2>&1; then echo "SURVIVED (green): $old -> $new"; else echo "RED (caught): $old -> $new"; fi
mv "$file.orig" "$file"
```

Then, from `$S/bots` (all are valid TypeScript; each must print `RED (caught)`; a `SURVIVED` is a plan failure):

```bash
M=/tmp/plan-a.mutate.sh; PR=src/build/library/road-profile.ts; OP=src/build/engine/ops.ts; T=test/build
$M $PR 'const FLAT_AFTER_STEP = 2;' 'const FLAT_AFTER_STEP = 1;' $T/road-profile.test.ts
$M $PR 'const FLAT_AFTER_STEP = 2;' 'const FLAT_AFTER_STEP = 0;' $T/road-profile.test.ts
$M $PR 'Math.abs(y2 - ground[i + 1])' 'Math.abs(y2 - ground[i])' $T/road-profile.test.ts
$M $PR ' || y2 < f) return;' ') return;' $T/road-profile.test.ts
$M $PR 'relax(y + 1, FLAT_AFTER_STEP, W_STEP);' 'relax(y + 2, FLAT_AFTER_STEP, W_STEP);' $T/road-profile.test.ts
$M $OP '(opts.trees ? TREE_CLEAR : 4)' '(opts.trees ? TREE_CLEAR : 3)' $T/road-graded.test.ts
$M $OP '(opts.trees ? TREE_CLEAR : 4)' '4' $T/road-graded.test.ts
$M $OP 'for (let y = c.g + 1; y < c.y; y++) places.push' 'for (let y = c.g + 1; y < c.g + 1; y++) places.push' $T/road-graded.test.ts
$M $OP 'y >= Math.min(c.g + 1, c.y); y--)' 'y >= c.y + 1; y--)' $T/road-graded.test.ts
$M $OP 'if (seen.has(k) || c.g < 1) continue;' 'if (c.g < 1) continue;' $T/road-graded.test.ts
$M $OP 'c.edge && half >= 2 && style.sidewalk' 'c.edge && half >= 1 && style.sidewalk' $T/road-graded.test.ts
```
Expected: 11 lines, all `RED (caught)`. (Run on the scratch: all 11 red; the unmutated tests green before.)

---

## Task P2: road-router.ts (`routeRoad`, `RoadFacts`, A*, run decisions, `splitRun`, `WorldFacts`)

**Files:**
- Create: `bots/src/build/planners/road-router.ts`
- Create: `bots/test/build/road-router.test.ts`

**Interfaces:**
- Consumes: `gradeProfile` (P1); `groundTop` (`brain2/behaviours/site-search.ts`); `waterTop` (`engine/terrain.ts`); `ck`, `Box`, `Col` (`engine/geometry.ts`); `Slicer` (`shared/slice.ts`, type only); `WorldView` (`port.ts`, type only).
- Produces: everything listed under "Types this lane defines" for `road-router.ts`.

**How it decides** (spec §3.3, as built):
- *Search:* A* over columns, 4-connected, state = (column, direction), a reverse is not a move, 40,000 expansions then `unroutable`. A column's cost is the cost of its whole width (the square of radius `half`): impassable if any of those columns is blocked (except within `half + 1` of an end) or has no ground; water anywhere under it makes it a bridge column (3); else 1 + the lateral relief (the mean of the two cross-sections' |g - g_centre|) + the cut below the straight line between the end heights (1 a block, capped at a tunnel's price, 2 × the 4-high prism = 8) + the fill (capped at a bridge column's 3). A turn costs 3, 12 on a wet column (bridges and tunnels are straight). The heuristic is the Manhattan distance (admissible: no column costs less than 1).
- *Ends:* an end within 24 columns of the x seam, or an end that is itself under the deck, is `unroutable`; ends further apart in height than `ceil(manhattan / 3)` are `too-steep` before searching, and a failed profile is `too-steep`.
- *Profile:* `gradeProfile` along the path, fitted to the ground (to `waterTop + 1`, and `ground + 1` on a dry bank the width touches water from, for a deck); bridge stretches are then re-fitted level, tunnel stretches level between the end heights.
- *Kinds:* water under the width, or a dry gap needing more than 6 of fill, is `bridge`; cut deeper than 3 for 6 or more columns is `tunnel`. Stretches are split at bends; a tunnel under 4 columns goes back to `ground`; a bridge under 4 columns takes the next dry column in line (stream one wide); a pier above 20 is `unroutable`.
- *Tunnel refusal:* `tunnelFlaws` (liquid anywhere in the clear volume or its one-cell shell, or more than 12 connected underground air cells touching them) refuses a tunnel; the router blocks that tunnel's columns and searches again (up to 4 times), so it goes round or answers `unroutable`. `tunnelOps` (P3) applies the same function.

- [ ] **Step 1: Write the tests** `bots/test/build/road-router.test.ts`

<!-- file: bots/test/build/road-router.test.ts -->
```ts
// The road router: A* + profile + run decisions, on facts made from functions (no world), plus the world-backed facts.
import { describe, expect, it } from 'vitest';
import { gradeOk } from '../../src/build/library/road-profile.js';
import { footprint, ROAD_COST, routeRoad, splitRun, tunnelFlaws, WorldFacts, type CellKind, type Route, type RoadFacts, type Run } from '../../src/build/planners/road-router.js';
import { Slicer } from '../../src/shared/slice.js';
import { HeightWorld } from './road-world.js';

/** RoadFacts from functions (no world): `cells` overrides single cells ('x,y,z'). */
function fnFacts(o: {
	ground: (x: number, z: number) => number;
	water?: (x: number, z: number) => number | null;
	blocked?: (x: number, z: number) => boolean;
	cells?: Map<string, CellKind>;
}): RoadFacts {
	const water = o.water ?? (() => null);
	return {
		top: (x, z) => o.ground(x, z),
		waterTop: (x, z) => (water(x, z) !== null && water(x, z)! > o.ground(x, z) ? water(x, z) : null),
		blocked: (x, z) => o.blocked?.(x, z) ?? false,
		cellAt: (x, y, z) => {
			const k = o.cells?.get(`${x},${y},${z}`);
			if (k) return k;
			const g = o.ground(x, z), w = water(x, z);
			if (y <= g) return 'solid';
			return w !== null && y <= w ? 'liquid' : 'air';
		},
	};
}

const flat = (g = 64) => () => g;
const isRoute = (r: Route | { err: string }): r is Route => 'runs' in r;

/** The invariants of every route: starts and ends where asked, one column to the next, the runs partition the columns, the grade holds. */
function check(r: Route | { err: string }, s: { x: number; z: number; y: number }, e: { x: number; z: number; y: number }): Route {
	if (!isRoute(r)) throw new Error(`no route: ${r.err}`);
	const cols = r.runs.flatMap((u) => u.cols), ys = r.runs.flatMap((u) => u.y);
	expect(r.length).toBe(cols.length);
	expect(cols[0]).toEqual({ x: s.x, z: s.z });
	expect(cols[cols.length - 1]).toEqual({ x: e.x, z: e.z });
	expect(ys[0]).toBe(s.y);
	expect(ys[ys.length - 1]).toBe(e.y);
	for (let i = 1; i < cols.length; i++) expect(Math.abs(cols[i].x - cols[i - 1].x) + Math.abs(cols[i].z - cols[i - 1].z)).toBe(1);
	expect(gradeOk(ys)).toBe(true);
	for (const u of r.runs) {
		expect(u.y.length).toBe(u.cols.length);
		expect(u.ground.length).toBe(u.cols.length);
		if (u.kind !== 'ground') {
			expect(u.cols.length).toBeGreaterThanOrEqual(4);
			const dx = Math.sign(u.cols[1].x - u.cols[0].x), dz = Math.sign(u.cols[1].z - u.cols[0].z);
			u.cols.forEach((c, i) => expect(c).toEqual({ x: u.cols[0].x + dx * i, z: u.cols[0].z + dz * i }));
		}
	}
	return r;
}

const S = { x: 100, z: 200, y: 64 };
const E = { x: 130, z: 200, y: 64 };

describe('routeRoad: ground', () => {
	// Red on: an A* that does not reach the goal, mis-numbers its columns, or a profile that misses an end.
	it('flat land: the straight road, one ground run, 31 columns at the ends\' height', () => {
		const r = check(routeRoad(fnFacts({ ground: flat() }), S, E, 1), S, E);
		expect(r.runs.map((u) => u.kind)).toEqual(['ground']);
		expect(r.length).toBe(31);
		expect(new Set(r.runs[0].cols.map((c) => c.z))).toEqual(new Set([200]));
		expect(r.runs[0].y.every((v) => v === 64)).toBe(true);
	});

	// Red on: a profile that is not the DP's (a mutant ignoring the ground), or a grade the ground does not obey.
	it('a slope of one block per three columns: the road follows the ground exactly', () => {
		const g = (x: number) => 64 + Math.floor((x - 100) / 3);
		const e = { x: 130, z: 200, y: 74 };
		const r = check(routeRoad(fnFacts({ ground: g }), S, e, 1), S, e);
		expect(r.runs).toHaveLength(1);
		expect(r.runs[0].y).toEqual(r.runs[0].cols.map((c) => g(c.x)));
	});

	// Red on: the early too-steep test (ends further apart in height than ceil(len / 3)) and the DP's null.
	it('ends 30 blocks apart in height over 31 columns: too-steep', () => {
		expect(routeRoad(fnFacts({ ground: flat() }), S, { ...E, y: 94 }, 1)).toEqual({ err: 'too-steep' });
	});

	// Red on: a router that ignores `blocked` (the kid ring): the straight road would go through the disc.
	it('keeps out of blocked columns and their width (a kid ring in the way)', () => {
		const blocked = (x: number, z: number) => Math.hypot(x - 115, z - 200) <= 9;
		const r = check(routeRoad(fnFacts({ ground: flat(), blocked }), S, E, 1), S, E);
		for (const c of r.runs.flatMap((u) => u.cols)) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) expect(blocked(c.x + dx, c.z + dz)).toBe(false);
		expect(r.length).toBeGreaterThan(31);
	});

	// Red on: the end exemption (a blocked ring around the end itself would wall the route in) and the lateral term.
	it('an end that stands inside a blocked area (its own district) can still be left', () => {
		const blocked = (x: number, z: number) => x >= 90 && x <= 101 && z >= 190 && z <= 210;
		check(routeRoad(fnFacts({ ground: flat(), blocked }), S, E, 1), S, E);
	});
});

describe('routeRoad: tunnels, bridges, limits', () => {
	const ridge = (x: number) => (x >= 115 && x <= 135 ? 84 : 64);
	const e = { x: 150, z: 200, y: 64 };

	// Red on: a router that cuts the hill open (no tunnel run), or a tunnel rule that counts fewer than 6 columns.
	it('a ridge across the whole box: a straight tunnel run through it, ground either side', () => {
		const r = check(routeRoad(fnFacts({ ground: ridge }), S, e, 1), S, e);
		const t = r.runs.filter((u) => u.kind === 'tunnel');
		expect(t).toHaveLength(1);
		expect(t[0].cols.length).toBeGreaterThanOrEqual(ROAD_COST.TUNNEL_COLS);
		t[0].cols.forEach((_, i) => expect(t[0].ground[i] - t[0].y[i]).toBeGreaterThan(ROAD_COST.TUNNEL_DEPTH));
		expect(t[0].y.every((v) => v === 64)).toBe(true); // level between the ends, not climbing inside the hill
		expect(r.runs[0].kind).toBe('ground');
		expect(r.runs[r.runs.length - 1].kind).toBe('ground');
	});

	// Red on: a mutant that skips the liquid check in the router: the straight tunnel beside the lake is returned.
	it('a tunnel whose shell touches water is not bored: the router goes round or gives up', () => {
		const cells = new Map<string, CellKind>();
		for (let y = 60; y <= 90; y++) cells.set(`125,${y},202`, 'liquid');
		const facts = fnFacts({ ground: ridge, cells });
		const r = routeRoad(facts, S, e, 1);
		if (isRoute(r)) {
			for (const u of r.runs.filter((q) => q.kind === 'tunnel')) expect(tunnelFlaws(facts, u.cols, u.y, 1)).toBeNull();
		} else expect(r).toEqual({ err: 'unroutable' });
		// And the straight one is exactly what the rule refuses:
		const straight = Array.from({ length: 21 }, (_, i) => ({ x: 115 + i, z: 200 }));
		expect(String(tunnelFlaws(facts, straight, straight.map(() => 66), 1))).toMatch(/^liquid/);
	});

	// Red on: treating water as ground (no bridge run) or a deck not one above the water.
	it('a lake: one flat bridge run, the deck above the water and the banks, the bed as its floor', () => {
		const water = (x: number) => (x >= 112 && x <= 128 ? 63 : null);
		const g = (x: number) => (x >= 112 && x <= 128 ? 58 : 64);
		const r = check(routeRoad(fnFacts({ ground: g, water }), S, E, 1), S, E);
		const b = r.runs.filter((u) => u.kind === 'bridge');
		expect(b).toHaveLength(1);
		expect(b[0].cols.length).toBeGreaterThanOrEqual(17);
		expect(b[0].y.every((v) => v === 65)).toBe(true); // one above the water, and one above the 64-high bank it touches
		expect(b[0].floor).toEqual(b[0].ground);
		expect(b[0].ground).toEqual(b[0].cols.map((c) => g(c.x)));
		expect(b[0].ground.filter((v) => v === 58).length).toBe(17);
	});

	// Red on: a mutant without the end-below-the-deck guard (the error would be the profile's too-steep, which a caller backs off on).
	it('an end whose own columns are under the deck (a shore end below the water + 1) is unroutable, not too-steep', () => {
		const water = (x: number) => (x >= 112 && x <= 128 ? 63 : null);
		const g = (x: number) => (x >= 112 && x <= 128 ? 58 : 64);
		expect(routeRoad(fnFacts({ ground: g, water }), { x: 111, z: 200, y: 64 }, E, 1)).toEqual({ err: 'unroutable' });
	});

	// Red on: a mutant that makes a dry gap ground (fill 20 deep) instead of a bridge.
	it('a dry ravine 12 wide and 20 deep: a bridge run over it', () => {
		const g = (x: number) => (x >= 120 && x <= 131 ? 44 : 64);
		const r = check(routeRoad(fnFacts({ ground: g }), S, E, 1), S, E);
		const b = r.runs.find((u) => u.kind === 'bridge')!;
		expect(b).toBeDefined();
		for (let x = 121; x <= 130; x++) expect(b.cols.some((c) => c.x === x)).toBe(true);
		b.cols.forEach((_, i) => expect(b.y[i] - b.ground[i]).toBeLessThanOrEqual(ROAD_COST.PIER_MAX));
	});

	// Red on: a mutant without the pier cap.
	it('a ravine 30 deep: the piers would pass 20, unroutable', () => {
		const g = (x: number) => (x >= 120 && x <= 131 ? 34 : 64);
		expect(routeRoad(fnFacts({ ground: g }), S, E, 1)).toEqual({ err: 'unroutable' });
	});

	// Red on: a bridge shorter than 4 left as it is (a 1-wide stream).
	it('a stream one column wide: the bridge is padded to 4 columns', () => {
		const water = (x: number) => (x === 120 ? 63 : null);
		const g = (x: number) => (x === 120 ? 58 : 64);
		const r = check(routeRoad(fnFacts({ ground: g, water }), S, E, 1), S, E);
		const b = r.runs.find((u) => u.kind === 'bridge')!;
		expect(b.cols.length).toBeGreaterThanOrEqual(4);
		expect(b.cols.some((c) => c.x === 120)).toBe(true);
	});

	// Red on: a deck (padded or over water) fitted against its centre column only: a bank that rises under a side lane leaves it at or below the ground, and the bridge generator refuses it.
	it('a stream one column wide between banks that rise to the side: the padded deck clears the highest ground across its width', () => {
		const water = (x: number) => (x === 120 ? 63 : null);
		const g = (x: number, z: number) => (x === 120 ? 58 : x >= 116 && x <= 124 && z !== 200 ? 66 : 64);
		const r = check(routeRoad(fnFacts({ ground: g, water }), S, E, 1), S, E);
		const b = r.runs.find((u) => u.kind === 'bridge')!;
		expect(b.cols.length).toBeGreaterThanOrEqual(4);
		b.cols.forEach((c, i) => {
			let hi = -Infinity;
			for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) hi = Math.max(hi, g(c.x + dx, c.z + dz));
			expect(b.y[i], `column ${c.x},${c.z}`).toBeGreaterThan(hi);
		});
	});

	// Red on: a mutant without the seam rule.
	it('an end within 24 columns of the seam is unroutable', () => {
		expect(routeRoad(fnFacts({ ground: flat() }), { x: 10, z: 200, y: 64 }, { x: 40, z: 200, y: 64 }, 1)).toEqual({ err: 'unroutable' });
		expect(routeRoad(fnFacts({ ground: flat() }), { x: 470, z: 200, y: 64 }, { x: 495, z: 200, y: 64 }, 1)).toEqual({ err: 'unroutable' });
		expect(isRoute(routeRoad(fnFacts({ ground: flat() }), { x: 30, z: 200, y: 64 }, { x: 60, z: 200, y: 64 }, 1))).toBe(true);
	});

	// Red on: a mutant that ignores the cap (the capped search would still find the road).
	it('the node cap ends the search: unroutable, and the default cap is 40,000', () => {
		const far = { x: 220, z: 200, y: 64 };
		expect(isRoute(routeRoad(fnFacts({ ground: flat() }), S, far, 1))).toBe(true);
		expect(routeRoad(fnFacts({ ground: flat() }), S, far, 1, { nodeCap: 50 })).toEqual({ err: 'unroutable' });
		expect(ROAD_COST.NODE_CAP).toBe(40000);
	});

	// Red on: a search that does not stop when the goal is walled in (hangs or crashes) and a cap mutant that never fires.
	it('a goal walled in by blocked columns: unroutable, within the cap', () => {
		const wall = (x: number, z: number) => Math.max(Math.abs(x - 130), Math.abs(z - 200)) === 6;
		const t0 = Date.now();
		expect(routeRoad(fnFacts({ ground: flat(), blocked: wall }), S, E, 1)).toEqual({ err: 'unroutable' });
		expect(Date.now() - t0).toBeLessThan(5000);
	});
});

describe('splitRun, footprint, WorldFacts', () => {
	const run = (n: number): Run => ({
		kind: 'bridge', bridge: 'pier', cols: Array.from({ length: n }, (_, i) => ({ x: i, z: 0 })), y: Array.from({ length: n }, (_, i) => i),
		ground: Array.from({ length: n }, (_, i) => i + 100), floor: Array.from({ length: n }, (_, i) => i + 100),
	});

	// Red on: an off-by-one at the boundary (60 columns is one element, 61 is two) or arrays sliced out of step.
	it('splitRun: at most 60 columns an element, in order, arrays aligned, kind kept', () => {
		expect(splitRun(run(60))).toHaveLength(1);
		expect(splitRun(run(61)).map((p) => p.cols.length)).toEqual([30, 31]);
		const parts = splitRun(run(130));
		expect(parts.map((p) => p.cols.length)).toEqual([43, 43, 44]);
		expect(parts.flatMap((p) => p.cols.map((c) => c.x))).toEqual(run(130).cols.map((c) => c.x));
		for (const p of parts) {
			expect(p.kind).toBe('bridge');
			expect(p.bridge).toBe('pier');
			expect(p.y).toEqual(p.cols.map((c) => c.x));
			expect(p.floor).toEqual(p.cols.map((c) => c.x + 100));
			expect(p.ground).toEqual(p.floor);
		}
		const g = run(70);
		delete g.floor;
		expect(splitRun(g).every((p) => !('floor' in p))).toBe(true);
	});

	// Red on: a footprint that is not the full width, keeps the end overhang, or marks the wrong edge.
	it('footprint: a straight road is 2·half+1 wide, the outer lanes are edges only from half 2', () => {
		const cols = Array.from({ length: 5 }, (_, i) => ({ x: 10 + i, z: 20 }));
		expect(footprint(cols, 1)).toHaveLength(15); // the squares' overhang beyond the two end columns is left out
		expect(footprint(cols, 1).some((c) => c.x < 10 || c.x > 14)).toBe(false);
		expect(footprint(cols, 1).some((c) => c.edge)).toBe(false);
		const f2 = footprint(cols, 2);
		expect(f2.filter((c) => c.edge).every((c) => Math.abs(c.z - 20) === 2)).toBe(true);
		expect(f2.find((c) => c.x === 12 && c.z === 22)!.i).toBe(2);
	});

	// Red on: facts that do not agree with groundTop or lose water; a fill that does not yield or does not cache.
	it('WorldFacts: reads ground and water, fills in slices, and does not read a column twice', async () => {
		const world = new HeightWorld((x) => (x < 20 ? 64 : 60), (x) => (x >= 20 ? 62 : null));
		const facts = new WorldFacts(world, (x) => x === 5);
		expect(facts.top(10, 10)).toBe(64);
		expect(facts.top(25, 10)).toBe(60);
		expect(facts.waterTop(25, 10)).toBe(62);
		expect(facts.waterTop(10, 10)).toBeNull();
		expect(facts.blocked(5, 0)).toBe(true);
		expect(facts.cellAt(25, 61, 10)).toBe('liquid');
		expect(facts.cellAt(25, 55, 10)).toBe('solid');
		expect(facts.cellAt(10, 70, 10)).toBe('air');
		let t = 0;
		const slicer = new Slicer(1, () => t++);
		await facts.fill({ x0: 0, x1: 39, z0: 0, z1: 5 }, slicer);
		expect(slicer.yields).toBeGreaterThan(5);
		expect(facts.cached).toBe(40 * 6 + 2); // the box, and the two columns read before it
		let reads = 0;
		const get = world.getBlock.bind(world);
		world.getBlock = (x, y, z) => (reads++, get(x, y, z));
		await facts.fill({ x0: 0, x1: 39, z0: 0, z1: 5 }, slicer);
		expect(reads).toBe(0);
	});

	it('routes over a real world through WorldFacts', async () => {
		const world = new HeightWorld(flat(64));
		const facts = new WorldFacts(world);
		await facts.fill({ x0: 76, x1: 154, z0: 176, z1: 224 }, new Slicer());
		check(routeRoad(facts, S, E, 2), S, E);
	});
});
```

- [ ] **Step 2: Run red**

Run: `cd bots && npx vitest run test/build/road-router.test.ts`
Expected: FAIL to load ("Failed to resolve import ... road-router.js").

- [ ] **Step 3: Create `bots/src/build/planners/road-router.ts`**

<!-- file: bots/src/build/planners/road-router.ts -->
```ts
/**
 * Routing a road between two heights: an A* over columns (4-connected, direction-aware), then a graded profile along
 * the path (road-profile.ts), then the kind of every stretch: `ground` (graded cut and fill), `tunnel` (a deep cut,
 * bored) or `bridge` (water, or a dry gap too deep to fill). Pure given a `RoadFacts`; `WorldFacts` reads a world.
 */
import { groundTop } from '../../brain2/behaviours/site-search.js';
import type { WorldView } from '../../port.js';
import type { Slicer } from '../../shared/slice.js';
import { ck, type Box, type Col } from '../engine/geometry.js';
import { waterTop as waterTopOf } from '../engine/terrain.js';
import { gradeProfile } from '../library/road-profile.js';

export type { Col };

export type RunKind = 'ground' | 'tunnel' | 'bridge';

/** A straight (tunnel, bridge) or bendy (ground) stretch of the route, one profile height per column. */
export type Run = {
	kind: RunKind;
	/** The centre-line columns, in order. */
	cols: Col[];
	/** The road surface block's y per column. */
	y: number[];
	/** The ground's top block y per column (the lake bed or the gap's bottom under a bridge). */
	ground: number[];
	/** A bridge run's architecture (library/bridges.ts `BridgeKind`; the planner sets it from the span). */
	bridge?: 'deck' | 'pier' | 'arch' | 'suspension';
	/** A bridge run's floor under each column, where its piers stand (equal to `ground`). */
	floor?: number[];
};

/** The whole route: runs in order, adjacent columns, `length` columns in all. */
export type Route = { runs: Run[]; length: number };

export type RouteErr = { err: 'unroutable' | 'too-steep' };

export type CellKind = 'air' | 'solid' | 'liquid';

/** What the router asks of the world, column by column. */
export interface RoadFacts {
	/** The y of the topmost solid ground block (looking through trees), or −1 where there is none. */
	top(x: number, z: number): number;
	/** The y of the topmost water cell when a column's top is water, else null. */
	waterTop(x: number, z: number): number | null;
	/** Columns the road must not use: the kid ring, other districts' builds, the spawn area. */
	blocked(x: number, z: number): boolean;
	/** One cell: solid, liquid (water or lava), or air (including plants). */
	cellAt(x: number, y: number, z: number): CellKind;
}

/** The costs and limits of the search and of the run decisions (spec §3.3). */
export const ROAD_COST = {
	/** Search nodes expanded before giving up (`unroutable`). */
	NODE_CAP: 40000,
	/** The box around the two ends the search may use. */
	MARGIN: 24,
	/** A ground column. */
	GROUND: 1,
	/** A bridge column (water under the road's width). */
	BRIDGE: 3,
	/** A block of rock a tunnel removes; a tunnel column is a 4-high prism. */
	ROCK: 2,
	/** A turn (a bend is dearer on a wet column: bridges and tunnels are straight). */
	TURN: 3,
	TURN_WET: 12,
	/** An end within this many columns of the x seam (0 or 511) is `unroutable` (no wrap in v1). */
	SEAM: 24,
	/** A tunnel or bridge run is at least this many columns. */
	MIN_RUN: 4,
	/** A cut deeper than this for TUNNEL_COLS columns or more is a tunnel. */
	TUNNEL_DEPTH: 3,
	TUNNEL_COLS: 6,
	/** A dry gap needing more fill than this is a bridge. */
	FILL_MAX: 6,
	/** The tallest pier. */
	PIER_MAX: 20,
	/** Searches redone after a refused tunnel. */
	RETRIES: 4,
} as const;

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

const WORLD = 512;

/**
 * Every column the road of the whole path covers: within `half` of a centre column, with the centre it follows (the
 * nearest; ties to the earlier) and whether it is an outer lane (`half` 2 or more: a lateral offset of `half`; at a
 * bend, a Chebyshev distance of `half`). Take the footprint of the whole path, never of one run (a run's own squares
 * would overlap the next run's). Columns beyond the path's two end columns (the neighbouring road's) are left out.
 */
export function footprint(cols: readonly Col[], half: number): Array<{ x: number; z: number; i: number; edge: boolean }> {
	const best = new Map<string, { x: number; z: number; i: number; d2: number; dx: number; dz: number }>();
	cols.forEach((c, i) => {
		for (let dx = -half; dx <= half; dx++) {
			for (let dz = -half; dz <= half; dz++) {
				const x = c.x + dx, z = c.z + dz, d2 = dx * dx + dz * dz, k = ck(x, z);
				const prev = best.get(k);
				if (!prev || d2 < prev.d2) best.set(k, { x, z, i, d2, dx, dz });
			}
		}
	});
	const edge = (b: { i: number; dx: number; dz: number }) => {
		if (half < 2) return false;
		const p = cols[Math.max(0, b.i - 1)], q = cols[Math.min(cols.length - 1, b.i + 1)];
		const ax = Math.sign(q.x - p.x), az = Math.sign(q.z - p.z);
		const lateral = az === 0 && ax !== 0 ? b.dz : ax === 0 && az !== 0 ? b.dx : Math.max(Math.abs(b.dx), Math.abs(b.dz));
		return Math.abs(lateral) === half;
	};
	// Beyond an end: the offset points further out than the end column, along the path's first or last step.
	const beyond = (b: { i: number; dx: number; dz: number }) => {
		const n = cols.length;
		if (n < 2 || (b.i !== 0 && b.i !== n - 1)) return false;
		const o = b.i === 0 ? cols[0] : cols[n - 1], p = b.i === 0 ? cols[1] : cols[n - 2];
		return b.dx * Math.sign(o.x - p.x) + b.dz * Math.sign(o.z - p.z) > 0;
	};
	return [...best.values()].filter((b) => !beyond(b)).sort((a, b) => a.i - b.i || a.x - b.x || a.z - b.z).map((b) => ({ x: b.x, z: b.z, i: b.i, edge: edge(b) }));
}

/** The cells a tunnel along straight `cols` removes: per column the width `2·half+1`, from the floor up to the cell 3 above the highest floor of its neighbours (a step's lower side needs the jump's room). */
export function prismCells(cols: readonly Col[], y: readonly number[], half: number): Array<{ x: number; y: number; z: number; i: number; k: number }> {
	const dx = cols.length > 1 ? Math.sign(cols[1].x - cols[0].x) : 1;
	const dz = cols.length > 1 ? Math.sign(cols[1].z - cols[0].z) : 0;
	const out: Array<{ x: number; y: number; z: number; i: number; k: number }> = [];
	for (let i = 0; i < cols.length; i++) {
		const top = Math.max(y[i], y[i - 1] ?? y[i], y[i + 1] ?? y[i]) + 3 + (i === 0 || i === cols.length - 1 ? 1 : 0);
		for (let k = -half; k <= half; k++) for (let yy = y[i]; yy <= top; yy++) out.push({ x: cols[i].x - dz * k, y: yy, z: cols[i].z + dx * k, i, k });
	}
	return out;
}

/** Air cells in the prism's shell that are one connected hollow bigger than this are a cave. */
const CAVE_CELLS = 12;

/**
 * Why a tunnel along straight `cols` at heights `y` must not be bored, or null: a liquid (water or lava) in its clear
 * volume or the one-cell shell around it (the blast would let it in), or a cave: more than 12 connected underground
 * air cells touching the volume or its shell.
 */
export function tunnelFlaws(read: Pick<RoadFacts, 'cellAt' | 'top'>, cols: readonly Col[], y: readonly number[], half: number): string | null {
	const cells = prismCells(cols, y, half);
	const near = new Map<string, { x: number; y: number; z: number }>();
	for (const c of cells) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) {
		const p = { x: c.x + a, y: c.y + b, z: c.z + d };
		near.set(`${p.x},${p.y},${p.z}`, p);
	}
	for (const p of near.values()) if (read.cellAt(p.x, p.y, p.z) === 'liquid') return `liquid at ${p.x},${p.y},${p.z}`;
	const hollow = (x: number, yy: number, z: number) => read.cellAt(x, yy, z) === 'air' && yy < read.top(x, z);
	const seen = new Set<string>();
	for (const [k0, p0] of near) {
		if (seen.has(k0) || !hollow(p0.x, p0.y, p0.z)) continue;
		let n = 0;
		const queue = [p0];
		seen.add(k0);
		while (queue.length && n <= CAVE_CELLS) {
			const p = queue.pop()!;
			n++;
			for (const [a, b, d] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
				const q = { x: p.x + a, y: p.y + b, z: p.z + d }, k = `${q.x},${q.y},${q.z}`;
				if (seen.has(k) || !hollow(q.x, q.y, q.z)) continue;
				seen.add(k);
				queue.push(q);
			}
		}
		if (n > CAVE_CELLS) return `cave pocket at ${p0.x},${p0.y},${p0.z}`;
	}
	return null;
}

/** Facts read from a world, cached (columns stay cached across the engine's radius retries). */
export class WorldFacts implements RoadFacts {
	private readonly tops = new Map<string, number>();
	private readonly waters = new Map<string, number | null>();
	constructor(readonly world: WorldView, private readonly isBlocked: (x: number, z: number) => boolean = () => false) {}

	top(x: number, z: number): number {
		const k = ck(x, z);
		let v = this.tops.get(k);
		if (v === undefined) this.tops.set(k, (v = groundTop(this.world, x, z)));
		return v;
	}

	waterTop(x: number, z: number): number | null {
		const k = ck(x, z);
		let v = this.waters.get(k);
		if (v === undefined) this.waters.set(k, (v = waterTopOf(this.world, x, z)));
		return v;
	}

	blocked(x: number, z: number): boolean {
		return this.isBlocked(x, z);
	}

	cellAt(x: number, y: number, z: number): CellKind {
		const v = this.world.getBlock(x, y, z);
		return this.world.isLiquid(v) ? 'liquid' : this.world.isSolid(v) ? 'solid' : 'air';
	}

	/** The columns cached so far. */
	get cached(): number {
		return this.tops.size;
	}

	/** Reads the ground and water of every column of `box`, yielding to the event loop per the slicer; columns already read are not read again. */
	async fill(box: Box, slicer: Slicer): Promise<void> {
		for (let x = box.x0; x <= box.x1; x++) {
			for (let z = box.z0; z <= box.z1; z++) {
				this.top(x, z);
				this.waterTop(x, z);
			}
			await slicer.due();
		}
	}
}

/** Splits a run into elements of at most `max` columns (even pieces), so the engine's kid and build protection, which reads around an element, stays tight. */
export function splitRun(run: Run, max = 60): Run[] {
	const n = run.cols.length;
	const parts = Math.max(1, Math.ceil(n / max));
	const out: Run[] = [];
	for (let p = 0; p < parts; p++) {
		const a = Math.floor((p * n) / parts), b = Math.floor(((p + 1) * n) / parts);
		out.push({ ...run, cols: run.cols.slice(a, b), y: run.y.slice(a, b), ground: run.ground.slice(a, b), floor: run.floor?.slice(a, b) });
		if (!run.floor) delete out[p].floor;
	}
	return out;
}

class Heap {
	private readonly f: number[] = [];
	private readonly v: number[] = [];
	get size(): number {
		return this.f.length;
	}
	push(f: number, v: number): void {
		let i = this.f.length;
		this.f.push(f);
		this.v.push(v);
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (this.f[p] <= f) break;
			this.f[i] = this.f[p];
			this.v[i] = this.v[p];
			i = p;
		}
		this.f[i] = f;
		this.v[i] = v;
	}
	pop(): number {
		const top = this.v[0], lf = this.f.pop()!, lv = this.v.pop()!;
		const n = this.f.length;
		if (n > 0) {
			let i = 0;
			for (;;) {
				let c = 2 * i + 1;
				if (c >= n) break;
				if (c + 1 < n && this.f[c + 1] < this.f[c]) c++;
				if (this.f[c] >= lf) break;
				this.f[i] = this.f[c];
				this.v[i] = this.v[c];
				i = c;
			}
			this.f[i] = lf;
			this.v[i] = lv;
		}
		return top;
	}
}

type End = Col & { y: number };

/**
 * Routes a road of half-width `half` from `start` to `goal` (their `y` is the road surface block's height: the end
 * roads' block y, one below the standing cell). A bot's 160-block reach and the seam rule are the caller's and this
 * function's: an end within 24 columns of the x seam is `unroutable`. `too-steep`: the ends differ by more than the
 * grade allows. The runs cover the path column by column. `opts.nodeCap` lowers the search cap (tests).
 */
export function routeRoad(facts: RoadFacts, start: End, goal: End, half: number, opts: { nodeCap?: number } = {}): Route | RouteErr {
	const C = ROAD_COST;
	const near = (x: number) => x < C.SEAM || x > WORLD - 1 - C.SEAM;
	if (near(start.x) || near(goal.x)) return { err: 'unroutable' };
	const manhattan = Math.abs(goal.x - start.x) + Math.abs(goal.z - start.z);
	if (Math.abs(goal.y - start.y) > Math.ceil(manhattan / 3)) return { err: 'too-steep' };
	const extra = new Set<string>();
	for (let attempt = 0; attempt <= C.RETRIES; attempt++) {
		const path = search(facts, extra, start, goal, half, opts.nodeCap ?? C.NODE_CAP);
		if (!path) return { err: 'unroutable' };
		const r = shape(facts, path, start, goal, half);
		if ('retry' in r) {
			for (const c of r.retry) extra.add(ck(c.x, c.z));
			continue;
		}
		return r;
	}
	return { err: 'unroutable' };
}

/** The A*: the column path from start to goal, or null (no path, or the node cap). */
function search(facts: RoadFacts, extra: ReadonlySet<string>, start: End, goal: End, half: number, cap: number): Col[] | null {
	const C = ROAD_COST;
	const x0 = Math.max(0, Math.min(start.x, goal.x) - C.MARGIN), x1 = Math.min(WORLD - 1, Math.max(start.x, goal.x) + C.MARGIN);
	const z0 = Math.max(0, Math.min(start.z, goal.z) - C.MARGIN), z1 = Math.min(WORLD - 1, Math.max(start.z, goal.z) + C.MARGIN);
	const W = x1 - x0 + 1, H = z1 - z0 + 1;
	const exempt = (x: number, z: number) => [start, goal].some((e) => Math.abs(x - e.x) <= half + 1 && Math.abs(z - e.z) <= half + 1);
	const blockedAt = (x: number, z: number) => !exempt(x, z) && (extra.has(ck(x, z)) || facts.blocked(x, z));
	const L2 = (goal.x - start.x) ** 2 + (goal.z - start.z) ** 2 || 1;
	const yRef = (x: number, z: number) => {
		const t = Math.min(1, Math.max(0, ((x - start.x) * (goal.x - start.x) + (z - start.z) * (goal.z - start.z)) / L2));
		return start.y + (goal.y - start.y) * t;
	};
	const info = new Map<string, { cost: number; wet: boolean }>();
	const column = (x: number, z: number) => {
		const k = ck(x, z);
		let v = info.get(k);
		if (v) return v;
		v = { cost: Infinity, wet: false };
		info.set(k, v);
		if (x - half < 0 || z - half < 0 || x + half >= WORLD || z + half >= WORLD) return v;
		let wet = false;
		for (let dx = -half; dx <= half; dx++) {
			for (let dz = -half; dz <= half; dz++) {
				if (blockedAt(x + dx, z + dz)) return v;
				const wt = facts.waterTop(x + dx, z + dz);
				if (wt !== null) wet = true;
				else if (facts.top(x + dx, z + dz) < 1) return v;
			}
		}
		if (wet) return Object.assign(v, { cost: C.BRIDGE, wet: true });
		const gc = facts.top(x, z);
		let lateral = 0;
		for (let d = -half; d <= half; d++) lateral += Math.abs(facts.top(x + d, z) - gc) + Math.abs(facts.top(x, z + d) - gc);
		const ref = yRef(x, z);
		// A cut costs a block each, up to a tunnel's price (a 4-high prism of rock); a fill, up to a bridge column's.
		const cut = Math.min(Math.max(0, gc - ref), 4 * C.ROCK), fill = Math.min(Math.max(0, ref - gc), C.BRIDGE);
		return Object.assign(v, { cost: C.GROUND + lateral / 2 + cut + fill });
	};
	const at = (x: number, z: number, d: number) => ((x - x0) * H + (z - z0)) * 5 + d;
	const gScore = new Float64Array(W * H * 5).fill(Infinity);
	const parent = new Int32Array(W * H * 5).fill(-1);
	const closed = new Uint8Array(W * H * 5);
	const heap = new Heap();
	const h = (x: number, z: number) => (Math.abs(goal.x - x) + Math.abs(goal.z - z)) * C.GROUND;
	const s0 = at(start.x, start.z, 4);
	gScore[s0] = 0;
	heap.push(h(start.x, start.z), s0);
	let expanded = 0;
	while (heap.size) {
		const s = heap.pop();
		if (closed[s]) continue;
		closed[s] = 1;
		if (++expanded > cap) return null;
		const d = s % 5, cell = (s - d) / 5, x = x0 + Math.floor(cell / H), z = z0 + (cell % H);
		if (x === goal.x && z === goal.z) {
			const out: Col[] = [];
			for (let k = s; k >= 0; k = parent[k]) {
				const kd = k % 5, kc = (k - kd) / 5;
				out.push({ x: x0 + Math.floor(kc / H), z: z0 + (kc % H) });
			}
			return out.reverse();
		}
		const here = column(x, z);
		for (let nd = 0; nd < 4; nd++) {
			if (d < 4 && nd === (d + 2) % 4) continue;
			const nx = x + DIRS[nd][0], nz = z + DIRS[nd][1];
			if (nx < x0 || nx > x1 || nz < z0 || nz > z1) continue;
			const there = column(nx, nz);
			if (there.cost === Infinity) continue;
			const turn = d < 4 && nd !== d ? (here.wet || there.wet ? C.TURN_WET : C.TURN) : 0;
			const g = gScore[s] + there.cost + turn;
			const n = at(nx, nz, nd);
			if (g < gScore[n]) {
				gScore[n] = g;
				parent[n] = s;
				heap.push(g + h(nx, nz), n);
			}
		}
	}
	return null;
}

/** The profile and the runs of a path; or the columns of a refused tunnel to search around; or an error. */
function shape(facts: RoadFacts, path: Col[], start: End, goal: End, half: number): Route | RouteErr | { retry: Col[] } {
	const C = ROAD_COST;
	const n = path.length;
	const real = path.map((c) => facts.top(c.x, c.z));
	// The highest water under each column's width, and whether its centre is wet.
	const wt = path.map((c) => {
		let m = -Infinity;
		for (let dx = -half; dx <= half; dx++) for (let dz = -half; dz <= half; dz++) m = Math.max(m, facts.waterTop(c.x + dx, c.z + dz) ?? -Infinity);
		return m;
	});
	// The highest ground under each column's whole width: a deck must clear every bank cell its cross-section crosses (R3's `fitBridge` floors a bridge run the same way, so the two agree).
	const hi = path.map((c) => {
		let m = -Infinity;
		for (let dx = -half; dx <= half; dx++) for (let dz = -half; dz <= half; dz++) m = Math.max(m, facts.top(c.x + dx, c.z + dz));
		return m;
	});
	const dir = (i: number) => `${path[i + 1].x - path[i].x},${path[i + 1].z - path[i].z}`;
	// Columns forced to be a bridge to make a short one 4 long.
	const forced = new Set<number>();
	for (let round = 0; round <= 8; round++) {
		const deck = path.map((_, i) => wt[i] > -Infinity || forced.has(i));
		// A deck is one above the water and one above the highest ground under its width (its cell is never the ground's): a diagonal shore or a bank that rises under a side lane must not leave the deck at or below `ground`.
		const floor = path.map((_, i) => (wt[i] > -Infinity ? Math.max(wt[i] + 1, hi[i] + 1) : forced.has(i) ? hi[i] + 1 : 0));
		if (start.y < floor[0] || goal.y < floor[n - 1]) return { err: 'unroutable' };
		const fit1 = path.map((_, i) => (deck[i] ? floor[i] : real[i]));
		const y1 = gradeProfile(fit1, start.y, goal.y, { floor });
		if (!y1) return { err: 'too-steep' };
		// Bridge stretches are fitted level: at the highest of their floors and the two banks, so a deck is flat where it can be.
		const bridgeAt = (y: number[]) => (i: number) => deck[i] || y[i] - real[i] > C.FILL_MAX;
		const fit2 = [...fit1];
		const b1 = bridgeAt(y1);
		for (let a = 0; a < n; a++) {
			if (!b1(a)) continue;
			let b = a;
			while (b + 1 < n && b1(b + 1)) b++;
			let level = Math.max(...floor.slice(a, b + 1), y1[a - 1] ?? -Infinity, y1[b + 1] ?? -Infinity);
			if (!Number.isFinite(level)) level = y1[a];
			for (let i = a; i <= b; i++) fit2[i] = level;
			a = b;
		}
		let y = gradeProfile(fit2, start.y, goal.y, { floor }) ?? y1;
		// The kind of each column: water or a deep gap, a bridge; a deep cut over enough columns, a tunnel.
		const classify = (h: number[]): RunKind[] => {
			const isBridge = bridgeAt(h);
			const k: RunKind[] = path.map((_, i) => (isBridge(i) ? 'bridge' : 'ground'));
			for (let a = 0; a < n; ) {
				if (k[a] === 'bridge' || real[a] - h[a] <= C.TUNNEL_DEPTH) {
					a++;
					continue;
				}
				let b = a;
				while (b + 1 < n && k[b + 1] !== 'bridge' && real[b + 1] - h[b + 1] > C.TUNNEL_DEPTH) b++;
				if (b - a + 1 >= C.TUNNEL_COLS) for (let i = a; i <= b; i++) k[i] = 'tunnel';
				a = b + 1;
			}
			return k;
		};
		let kind = classify(y);
		if (kind.includes('tunnel')) {
			// Rock costs the same at any height: a tunnel is fitted along the straight line between the ends, not up inside the hill.
			const fit3 = [...fit2];
			kind.forEach((k, i) => {
				if (k === 'tunnel') fit3[i] = Math.round(start.y + ((goal.y - start.y) * i) / (n - 1));
			});
			const y3 = gradeProfile(fit3, start.y, goal.y, { floor });
			if (y3) {
				y = y3;
				kind = classify(y3);
			}
		}
		// Tunnels and bridges are straight and at least MIN_RUN long: pieces split at bends; a short tunnel is given back to the ground.
		let pieces: Array<{ kind: RunKind; a: number; b: number }> = [];
		let short: { kind: RunKind; a: number; b: number } | undefined;
		for (;;) {
			pieces = [];
			for (let i = 0; i < n; i++) {
				const last = pieces[pieces.length - 1];
				const joins = last && last.kind === kind[i] && (kind[i] === 'ground' || last.b === last.a || dir(last.b - 1) === dir(last.b));
				if (joins) last.b = i;
				else pieces.push({ kind: kind[i], a: i, b: i });
			}
			short = pieces.find((p) => p.kind !== 'ground' && p.b - p.a + 1 < C.MIN_RUN);
			if (short?.kind !== 'tunnel') break;
			for (let i = short.a; i <= short.b; i++) kind[i] = 'ground';
		}
		if (short) {
			// A short bridge takes the nearest dry column in line with it (its deck is then one above that ground).
			const line = short.b > short.a ? dir(short.a) : null;
			const after = short.b + 1 < n && kind[short.b + 1] === 'ground' && (!line || dir(short.b) === line);
			const before = short.a > 0 && kind[short.a - 1] === 'ground' && (!line || dir(short.a - 1) === line);
			if (after) forced.add(short.b + 1);
			else if (before) forced.add(short.a - 1);
			else return { err: 'unroutable' };
			continue;
		}
		const refused: Col[] = [];
		for (const p of pieces) {
			const cols = path.slice(p.a, p.b + 1);
			if (p.kind === 'bridge' && cols.some((_, j) => y[p.a + j] - real[p.a + j] > C.PIER_MAX)) return { err: 'unroutable' };
			if (p.kind === 'tunnel' && tunnelFlaws(facts, cols, y.slice(p.a, p.b + 1), half)) refused.push(...cols);
		}
		if (refused.length) return { retry: refused };
		const runs: Run[] = pieces.map((p) => {
			const ground = real.slice(p.a, p.b + 1);
			const run: Run = { kind: p.kind, cols: path.slice(p.a, p.b + 1), y: y.slice(p.a, p.b + 1), ground };
			if (p.kind === 'bridge') run.floor = [...ground];
			return run;
		});
		return { runs, length: n };
	}
	return { err: 'unroutable' };
}
```

- [ ] **Step 4: Run green, typecheck, lint**

Run: `cd bots && npx vitest run test/build/road-router.test.ts && npx tsc --noEmit && npx eslint src/build test/build`
Expected: `Tests  20 passed (20)`, nothing from tsc and eslint.

**Red on (per test):**
- `flat land ...`: an A* that misses the goal or a profile that misses an end (checked by `check`: ends, adjacency, grade).
- `a slope of one block per three columns`: a profile that is not the DP's.
- `ends 30 blocks apart ...: too-steep`: the early test and the DP's null both removed (either alone leaves it green: the guard is redundant by design, kept to skip a doomed search; it is not separately mutation-tested).
- `keeps out of blocked columns`: `facts.blocked` ignored.
- `an end that stands inside a blocked area`: the end exemption removed.
- `a ridge across the whole box`: tunnel rule needing 99 columns (no tunnel run) and the level fit removed (the tunnel climbs).
- `a tunnel whose shell touches water`: the router's `tunnelFlaws` call removed (the straight tunnel beside the water is returned, and the assertion that every tunnel run has no flaw fails); also the shell reduced to 0.
- `a lake`: water ignored in the profile (no bridge run), or the bank bump (`ground + 1`) removed (deck 64 instead of 65).
- `a dry ravine`: the 6-block fill rule removed.
- `a ravine 30 deep`: the pier cap removed.
- `a stream one column wide`: the padding of short bridges removed.
- `a stream one column wide between banks that rise to the side`: the deck's floor taken from the centre column only (the `hi` square replaced by the centre cell), or the forced (padded) columns' floor taken from the centre ground.
- `an end whose own columns are under the deck`: the end guard removed (the answer becomes `too-steep`).
- `an end within 24 columns of the seam`: the seam rule removed.
- `the node cap`: the cap check removed (the capped search finds the road).
- `splitRun`: `ceil` to `floor` (61 columns become one element); `footprint`: the end overhang kept, or the edge rule for `half 1`; `WorldFacts`: the column cache removed (the second fill reads the world again).

- [ ] **Step 5: Instrument check** (scratch, with the helper saved in P1 step 8). Each must print `RED (caught)`:

```bash
M=/tmp/plan-a.mutate.sh; RT=src/build/planners/road-router.ts; T=test/build
$M $RT 'if (++expanded > cap) return null;' 'if (false) return null;' $T/road-router.test.ts
$M $RT 'facts.blocked(x, z));' 'false);' $T/road-router.test.ts
$M $RT 'if (near(start.x) || near(goal.x)) return' 'if (false) return' $T/road-router.test.ts
$M $RT "if (b - a + 1 >= C.TUNNEL_COLS)" "if (b - a + 1 >= 99)" $T/road-router.test.ts
$M $RT "if (p.kind === 'tunnel' && tunnelFlaws(facts, cols, y.slice(p.a, p.b + 1), half)) refused.push(...cols);" "" $T/road-router.test.ts
$M $RT "> C.PIER_MAX)) return" "> 999)) return" $T/road-router.test.ts
$M $RT 'm = Math.max(m, facts.waterTop(c.x + dx, c.z + dz) ?? -Infinity);' '' $T/road-router.test.ts
$M $RT "if (kind.includes('tunnel')) {" "if (false) {" $T/road-router.test.ts
$M $RT 'const exempt = (x: number, z: number) => [start, goal].some' 'const exempt = (x: number, z: number) => false && [start, goal].some' $T/road-router.test.ts
$M $RT "if (after) forced.add(short.b + 1);
			else if (before) forced.add(short.a - 1);
			else return { err: 'unroutable' };" "return { err: 'unroutable' };" $T/road-router.test.ts
$M $RT "y[i] - real[i] > C.FILL_MAX" "y[i] - real[i] > 99" $T/road-router.test.ts
$M $RT "Math.max(wt[i] + 1, hi[i] + 1)" "wt[i] + 1" $T/road-router.test.ts
$M $RT ": forced.has(i) ? hi[i] + 1 : 0" ": forced.has(i) ? real[i] + 1 : 0" $T/road-router.test.ts
$M $RT "m = Math.max(m, facts.top(c.x + dx, c.z + dz));" "m = Math.max(m, facts.top(c.x, c.z));" $T/road-router.test.ts
$M $RT "if (start.y < floor[0] || goal.y < floor[n - 1]) return { err: 'unroutable' };" "" $T/road-router.test.ts
$M $RT 'Math.max(1, Math.ceil(n / max))' 'Math.max(1, Math.floor(n / max))' $T/road-router.test.ts
$M $RT 'if (half < 2) return false;' 'if (half < 1) return false;' $T/road-router.test.ts
$M $RT "return b.dx * Math.sign(o.x - p.x) + b.dz * Math.sign(o.z - p.z) > 0;" "return false;" $T/road-router.test.ts
$M $RT 'let v = this.tops.get(k);
		if (v === undefined) this.tops.set(k, (v = groundTop' 'let v: number | undefined;
		if (v === undefined) this.tops.set(k, (v = groundTop' $T/road-router.test.ts
$M $RT 'for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) {' 'for (let a = 0; a <= 0; a++) for (let b = 0; b <= 0; b++) for (let d = 0; d <= 0; d++) {' $T/road-router.test.ts
```
Expected: 20 lines, all `RED (caught)`.

---

## Task P3: road-verify.ts (`verifyRoute`), road-tunnel.ts (`tunnelOps`), and the route-build-walk test

**Files:**
- Create: `bots/src/build/planners/road-verify.ts`
- Create: `bots/src/build/library/road-tunnel.ts`
- Create: `bots/test/build/road-verify.test.ts`, `bots/test/build/road-tunnel.test.ts`, `bots/test/build/road-integration.test.ts`

**Interfaces:**
- Consumes: `footprint`, `prismCells`, `tunnelFlaws`, `Route`, `Run`, `Col` (P2); `groundTop`; `Op` (`engine/ops.ts`); `TownStyle` (type); `WorldView` (type); `routeRoad`, `WorldFacts`, `gradedOps` (integration test only).
- Produces: `verifyRoute`, `ReadWorld`, `Verdict` (road-verify.ts); `tunnelOps`, `TunnelStyle` (road-tunnel.ts).

**The headroom rule as implemented** (spec §2 words "cells s+1 .. s+3 above the lower floor free in both the lower and the upper column" cannot be read literally: with `s` the lower floor block, the upper column's cell `s + 1` is its own floor block). Built from the jump physics (1.33 up, 1.8 tall): every column has two free cells above its floor; at a step of one with the lower floor block at `L`, the lower column's cells `L+1 .. L+4` and the upper column's cells `L+2 .. L+4` are free. "Free" = not solid and not liquid (plants do not stop a player). `tunnelOps` and `gradedOps` clear exactly this much (the ceiling over a step's lower side is one higher).

`verifyRoute` also fails on: a column not 4-adjacent to the last (`gap: the columns...`), a step over 1 either way (`step of N`), a floor that is air (`gap: no floor`) or liquid (`liquid underfoot`), liquid in the headroom, and a missing or liquid floor under any column of the road's width (`... at the edge`, via `footprint`; `at` names that column). The walk is the centre line; the edge columns are checked for a floor only (a bridge's railing sits there).

`tunnelOps` returns `{b: null}` for every solid cell of the prism, in run order (top down per column), then the floor under the width at the profile height (`style.road`, `style.sidewalk` on the outer lane when `half >= 2`), then a lamp (`style.light`) every 8th column on a level stretch, in the side wall at lateral `+half`, two above the floor, never on the centre line. `{ err }` when: not a tunnel run; liquid or a cave per `tunnelFlaws`; a bedrock cell in the prism. Only solid cells become ops, so air and (by the refusal) liquid are never cleared. It does not classify kid-built cells: the planner keeps tunnels away from them (strict kid rules) and the engine's own ownership check skips any it meets.

- [ ] **Step 1: Write the verify tests** `bots/test/build/road-verify.test.ts`

<!-- file: bots/test/build/road-verify.test.ts -->
```ts
// verifyRoute: the walk check, case by case, on a world built to fail one rule at a time.
import { describe, expect, it } from 'vitest';
import { footprint, type Route, type Run } from '../../src/build/planners/road-router.js';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { HeightWorld } from './road-world.js';

/** The reason a walk check gave, or a readable line when it passed (a mutant that lets a bad road through then fails on this, not on a TypeError). */
const why = (v: unknown): string => (v as { why?: string }).why ?? `no reason given: ${JSON.stringify(v)}`;

const run = (x0: number, n: number, y: number | number[], z = 100, kind: Run['kind'] = 'ground'): Run => {
	const ys = Array.from({ length: n }, (_, i) => (typeof y === 'number' ? y : y[i]));
	return { kind, cols: Array.from({ length: n }, (_, i) => ({ x: x0 + i, z })), y: ys, ground: ys.map(() => 40) };
};
const route = (...runs: Run[]): Route => ({ runs, length: runs.reduce((s, r) => s + r.cols.length, 0) });

/** A world with ground far below and a stone floor under every column of the route, at the route's heights. */
function paved(r: Route, half: number): HeightWorld {
	const world = new HeightWorld(() => 40);
	const seq = r.runs.flatMap((u) => u.cols.map((c, i) => ({ ...c, y: u.y[i] })));
	for (const f of footprint(seq, half)) world.set(f.x, seq[f.i].y, f.z, 'stone');
	return world;
}

const flat = route(run(100, 12, 64));
const stepped = route(run(100, 12, [64, 64, 64, 64, 64, 64, 65, 65, 65, 65, 65, 65]));

describe('verifyRoute', () => {
	it('passes a flat road, a road with a step, and two runs end to end', () => {
		expect(verifyRoute(paved(flat, 1), flat, 1)).toEqual({ ok: true });
		expect(verifyRoute(paved(stepped, 1), stepped, 1)).toEqual({ ok: true });
		const two = route(run(100, 6, 64), run(106, 6, 64, 100, 'bridge'));
		expect(verifyRoute(paved(two, 2), two, 2)).toEqual({ ok: true });
	});

	// Red on: a mutant that drops the step check (the failure turns into a headroom one, so the reason differs).
	it('refuses a step of 2', () => {
		const r = route(run(100, 8, [64, 64, 64, 64, 66, 66, 66, 66]));
		const v = verifyRoute(paved(r, 1), r, 1);
		expect(v).toMatchObject({ ok: false, at: { x: 104, z: 100 } });
		expect(why(v)).toMatch(/^step of 2/);
	});

	// Red on: a mutant that checks the lower column only up to L+3, or not at all (the block is at L+4, y 68).
	it('refuses a block in the jump above the lower side of a step', () => {
		const world = paved(stepped, 1);
		world.set(105, 68, 100, 'stone');
		const v = verifyRoute(world, stepped, 1);
		expect(v).toMatchObject({ ok: false });
		expect(why(v)).toMatch(/^headroom at a step/);
	});

	// Red on: a mutant that checks the upper column only to its own two cells (the block is at y 68, its third).
	it('refuses a block above the upper side of a step', () => {
		const world = paved(stepped, 1);
		world.set(106, 68, 100, 'stone');
		const v = verifyRoute(world, stepped, 1);
		expect(v).toMatchObject({ ok: false, at: { x: 106 } });
		expect(why(v)).toMatch(/^headroom at a step/);
	});

	// Red on: a mutant that checks only the first cell above the floor.
	it('refuses a block two above the floor on the flat', () => {
		const world = paved(flat, 1);
		world.set(103, 66, 100, 'stone');
		expect(why(verifyRoute(world, flat, 1))).toMatch(/^headroom: solid at y 66/);
	});

	// Red on: a mutant that ignores liquid in the headroom (a flooded cut).
	it('refuses water in the headroom', () => {
		const world = paved(flat, 1);
		world.set(103, 65, 100, 'water');
		expect(why(verifyRoute(world, flat, 1))).toMatch(/^liquid in the headroom/);
	});

	// Red on: a mutant that treats a liquid floor as no floor (the reason would say gap) or as a floor.
	it('refuses water underfoot and a missing floor, by name', () => {
		const wet = paved(flat, 1);
		wet.set(103, 64, 100, 'water');
		expect(why(verifyRoute(wet, flat, 1))).toMatch(/^liquid underfoot/);
		const hole = paved(flat, 1);
		hole.set(103, 64, 100, 0);
		expect(why(verifyRoute(hole, flat, 1))).toMatch(/^gap: no floor/);
	});

	// Red on: a mutant that does not check that the columns touch (a route with a column missing).
	it('refuses columns that are not next to each other, inside a run and between runs', () => {
		const hole = route({ ...run(100, 6, 64), cols: [...run(100, 3, 64).cols, ...run(104, 3, 64).cols] });
		expect(why(verifyRoute(paved(hole, 1), hole, 1))).toMatch(/^gap: the columns/);
		const apart = route(run(100, 6, 64), run(107, 6, 64));
		expect(why(verifyRoute(paved(apart, 1), apart, 1))).toMatch(/^gap: the columns/);
	});

	// Red on: a mutant that checks the centre line only (a road 5 wide with a missing edge block).
	it('wants a floor under the whole width', () => {
		const r = route(run(100, 8, 64));
		const world = paved(r, 2);
		world.set(103, 64, 102, 0);
		const v = verifyRoute(world, r, 2);
		expect(v).toMatchObject({ ok: false, at: { x: 103, z: 102 } });
		expect(why(v)).toMatch(/edge/);
		expect(verifyRoute(world, r, 0)).toEqual({ ok: true });
	});

	it('an empty route is ok', () => {
		expect(verifyRoute(new HeightWorld(() => 40), { runs: [], length: 0 }, 1)).toEqual({ ok: true });
	});
});
```

- [ ] **Step 2: Write the tunnel tests** `bots/test/build/road-tunnel.test.ts`

<!-- file: bots/test/build/road-tunnel.test.ts -->
```ts
// tunnelOps: the prism, the refusals, the floor and the lamps, and that what it bores can be walked.
import { describe, expect, it } from 'vitest';
import { blockId } from 'minicraft-bot';
import { tunnelOps } from '../../src/build/library/road-tunnel.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { tunnelFlaws, type Route, type Run } from '../../src/build/planners/road-router.js';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { HeightWorld, applyOps } from './road-world.js';

const style = CITY_STYLES[0];
const hill = (x: number) => (x >= 115 && x <= 135 ? 84 : 64);
const tunnel = (y: number | number[] = 64, x0 = 115, n = 21, z = 100): Run => {
	const ys = Array.from({ length: n }, (_, i) => (typeof y === 'number' ? y : y[i]));
	return { kind: 'tunnel', cols: Array.from({ length: n }, (_, i) => ({ x: x0 + i, z })), y: ys, ground: ys.map((_, i) => hill(x0 + i)) };
};
const ops = (r: Run, half = 1, w = new HeightWorld(hill)) => tunnelOps(r, half, style, w);
const list = (o: ReturnType<typeof tunnelOps>) => {
	if ('err' in o) throw new Error(o.err);
	return o;
};
const key = (o: { x: number; y: number; z: number }) => `${o.x},${o.y},${o.z}`;

describe('tunnelOps: the prism', () => {
	// Red on: a prism one block short or wide (the cell sets differ), or cells the ends' headroom needs missing.
	it('clears exactly the prism: width 2·half+1, floor to 3 above, one more at the two ends', () => {
		const got = new Set(list(ops(tunnel())).filter((o) => o.b === null).map(key));
		const want = new Set<string>();
		for (let i = 0; i < 21; i++) for (let z = 99; z <= 101; z++) for (let y = 64; y <= 67 + (i === 0 || i === 20 ? 1 : 0); y++) want.add(`${115 + i},${y},${z}`);
		expect(got).toEqual(want);
	});

	// Red on: a mutant that clears only up to y+3 at a step (the lower side's jump cell stays rock: the walk fails).
	it('at a step the lower side is cleared up to the upper floor + 3', () => {
		const y = [64, 64, 64, 64, 64, 64, 64, 64, 65, 65, 65, 65, 65, 65, 65, 65, 65, 65, 65, 65, 65];
		const got = new Set(list(ops(tunnel(y))).filter((o) => o.b === null).map(key));
		expect(got.has('122,68,100')).toBe(true);
		expect(got.has('123,68,100')).toBe(true);
		expect(got.has('121,68,100')).toBe(false);
	});

	// Red on: any of the above going wrong where it counts: the bored tunnel must pass the walk check, flat and with steps.
	it('what it bores is walkable end to end (the walk check on the bored world)', () => {
		for (const y of [64, [64, 64, 64, 64, 64, 64, 65, 65, 65, 65, 65, 65, 65, 65, 66, 66, 66, 66, 66, 66, 66]] as const) {
			const world = new HeightWorld(hill);
			const r = tunnel(y as number | number[]);
			applyOps(world, list(ops(r, 1, world)));
			const route: Route = { runs: [r], length: 21 };
			expect(verifyRoute(world, route, 1)).toEqual({ ok: true });
		}
	});

	// Red on: a mutant that clears air cells too or skips the solid test (the cell set would include the pocket).
	it('lists only solid cells: a prism cell that is already air is not an op', () => {
		const world = new HeightWorld(hill);
		world.set(125, 65, 100, 0);
		const got = new Set(list(ops(tunnel(), 1, world)).filter((o) => o.b === null).map(key));
		expect(got.has('125,65,100')).toBe(false);
		expect(got.has('125,66,100')).toBe(true);
	});

	// Red on: a mutant that clears bedrock (hardness 0: the blast would not remove it, the plan would stay unfinished).
	it('refuses bedrock in the prism', () => {
		const world = new HeightWorld(hill);
		world.set(125, 65, 100, 'bedrock');
		expect(ops(tunnel(), 1, world)).toMatchObject({ err: expect.stringMatching(/unbreakable/) });
	});

	it('refuses a run that is not a tunnel', () => {
		expect(ops({ ...tunnel(), kind: 'ground' })).toEqual({ err: 'not a tunnel run' });
	});
});

describe('tunnelOps: liquid and caves', () => {
	// Red on: a shell of 0 (only the prism is checked): the water one cell outside it is not seen.
	it('refuses liquid in the clear volume and in the one-cell shell, not two cells away', () => {
		for (const [z, bad] of [[100, true], [102, true], [98, true], [103, false]] as const) {
			const world = new HeightWorld(hill);
			world.set(125, 66, z, 'water');
			const r = ops(tunnel(), 1, world);
			if (bad) expect(r).toMatchObject({ err: expect.stringMatching(/^liquid/) });
			else expect(Array.isArray(r)).toBe(true);
		}
	});

	// Red on: lava not counted as liquid (the catalog's lava is liquid; the rule must not name water only).
	it('refuses lava in the shell too', () => {
		const world = new HeightWorld(hill);
		world.set(125, 66, 102, 'lava');
		expect(ops(tunnel(), 1, world)).toMatchObject({ err: expect.stringMatching(/^liquid/) });
	});

	/** An air cavity of `n` cells in the rock beside the tunnel (touching its shell), x 124.., y 66..67, z 102..103. */
	const cavity = (n: number) => {
		const world = new HeightWorld(hill);
		const cells: Array<[number, number, number]> = [];
		for (let x = 124; x <= 126; x++) for (let y = 66; y <= 67; y++) for (let z = 102; z <= 103; z++) cells.push([x, y, z]);
		cells.push([127, 66, 102]);
		for (const [x, y, z] of cells.slice(0, n)) world.set(x, y, z, 0);
		return world;
	};

	// Red on: no cave rule, or a threshold off by one (12 cells are allowed, 13 are a cave).
	it('refuses a cave of more than 12 air cells beside it, and allows 12', () => {
		expect(ops(tunnel(), 1, cavity(13))).toMatchObject({ err: expect.stringMatching(/^cave/) });
		expect(Array.isArray(ops(tunnel(), 1, cavity(12)))).toBe(true);
	});

	// Red on: counting open air as a cave (the portals would always be refused): the same tunnel in an open valley passes.
	it('is not fooled by open air at its mouths', () => {
		expect(Array.isArray(ops(tunnel()))).toBe(true);
		expect(tunnelFlaws({ cellAt: (x, y, z) => (y <= hill(x) && z >= 0 ? 'solid' : 'air'), top: (x) => hill(x) }, tunnel().cols, tunnel().y, 1)).toBeNull();
	});
});

describe('tunnelOps: floor and lamps', () => {
	// Red on: no floor, a floor at the wrong y, or the wrong width.
	it('lays the road under every column of its width, at the profile height', () => {
		const o = list(ops(tunnel()));
		const floor = o.filter((p) => p.b === style.road);
		expect(floor).toHaveLength(21 * 3);
		expect(floor.every((p) => p.y === 64)).toBe(true);
		expect(new Set(floor.map((p) => p.z))).toEqual(new Set([99, 100, 101]));
		const last = o.findIndex((p) => p.b !== null);
		expect(o.slice(0, last).every((p) => p.b === null)).toBe(true);
	});

	// Red on: lamps on the centre line, every column, or on a step.
	it('puts a lamp every 8 columns on a flat stretch, in the side wall, never on the centre line', () => {
		const lamps = list(ops(tunnel())).filter((p) => p.b === style.light);
		expect(lamps.map((p) => p.x)).toEqual([119, 127]);
		expect(lamps.every((p) => p.z === 101 && p.y === 66)).toBe(true);
		const y = Array.from({ length: 21 }, (_, i) => (i < 4 ? 64 : 65));
		expect(list(ops(tunnel(y))).filter((p) => p.b === style.light).map((p) => p.x)).toEqual([127]);
	});

	it('the blocks are real catalog blocks', () => {
		for (const b of [style.road, style.light]) expect(blockId(b)).not.toBeNull();
	});
});
```

- [ ] **Step 3: Write the integration test** `bots/test/build/road-integration.test.ts`

<!-- file: bots/test/build/road-integration.test.ts -->
```ts
// The pieces together on a world: route it, grade the ground runs, bore the tunnel, then walk it.
import { describe, expect, it } from 'vitest';
import { gradedOps, type GradedCol } from '../../src/build/engine/ops.js';
import { tunnelOps } from '../../src/build/library/road-tunnel.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { footprint, routeRoad, WorldFacts, type Route } from '../../src/build/planners/road-router.js';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { Slicer } from '../../src/shared/slice.js';
import { HeightWorld, applyOps } from './road-world.js';

const style = CITY_STYLES[0];

/** The ops of a route without bridges: graded ground runs and bored tunnels, as the planner will build them. */
function build(world: HeightWorld, facts: WorldFacts, route: Route, half: number) {
	const cols = route.runs.flatMap((r) => r.cols);
	const kindOf: Array<'ground' | 'tunnel'> = [];
	const heights: number[] = [];
	for (const r of route.runs) for (let i = 0; i < r.cols.length; i++) {
		kindOf.push(r.kind as 'ground' | 'tunnel');
		heights.push(r.y[i]);
	}
	const graded: GradedCol[] = footprint(cols, half).filter((f) => kindOf[f.i] === 'ground').map((f) => ({ x: f.x, z: f.z, g: facts.top(f.x, f.z), y: heights[f.i], edge: f.edge }));
	applyOps(world, gradedOps(graded, half, style, { trees: true }));
	for (const r of route.runs.filter((q) => q.kind === 'tunnel')) {
		const o = tunnelOps(r, half, style, world);
		if ('err' in o) throw new Error(o.err);
		applyOps(world, o);
	}
}

describe('route, build, walk', () => {
	// Red on: any seam between the lane's pieces (profile heights the graded ops do not honour, a tunnel not cleared to the walk rule).
	it.each([1, 2])('a bumpy plain with a ridge across it, half %i: routed, built, and the walk check passes', async (half) => {
		const ground = (x: number, z: number) => (x >= 115 && x <= 135 ? 84 : 64 + ((x + 2 * z) % 5 === 0 ? 1 : 0));
		const world = new HeightWorld(ground);
		const facts = new WorldFacts(world);
		await facts.fill({ x0: 70, x1: 180, z0: 60, z1: 140 }, new Slicer());
		const s = { x: 100, z: 100, y: 64 }, e = { x: 150, z: 100, y: 64 };
		const route = routeRoad(facts, s, e, half);
		if ('err' in route) throw new Error(route.err);
		expect(route.runs.some((r) => r.kind === 'tunnel')).toBe(true);
		expect(verifyRoute(world, route, half)).toMatchObject({ ok: false });
		build(world, facts, route, half);
		expect(verifyRoute(world, route, half)).toEqual({ ok: true });
	});
});
```

- [ ] **Step 4: Run red**

Run: `cd bots && npx vitest run test/build/road-verify.test.ts test/build/road-tunnel.test.ts test/build/road-integration.test.ts`
Expected: three files FAIL to load ("Failed to resolve import ... road-verify.js / road-tunnel.js").

- [ ] **Step 5: Create `bots/src/build/planners/road-verify.ts`**

<!-- file: bots/src/build/planners/road-verify.ts -->
```ts
/**
 * The walk check: whether a player can walk a route from end to end (spec §2, §3.3). Pure given a world to read; run on
 * the plan (against the world as it will be) and again after building. It walks the centre line; the width is checked
 * only for a floor under every column of it.
 */
import type { WorldView } from '../../port.js';
import { footprint, type Col, type Route } from './road-router.js';

/** What the checks read of a world (a `WorldView`, or the fake). */
export type ReadWorld = Pick<WorldView, 'getBlock' | 'blockName' | 'isSolid' | 'isLiquid'>;

export type Verdict = { ok: true } | { ok: false; at: Col; why: string };

/**
 * Walks `route` column by column. Fails, at the column, with a reason starting: `gap` (a column not next to the last,
 * or no solid floor), `liquid` (water or lava as the floor, or in the headroom), `step` (a rise or drop of more than
 * 1), `headroom`. Headroom: two free cells above the floor of every column, and at a step of one (the lower floor L)
 * the jump: cells L+1 .. L+4 free above the lower column and L+2 .. L+4 above the upper. "Free" is not solid and
 * not liquid (plants do not stop a player).
 */
export function verifyRoute(world: ReadWorld, route: Route, half: number): Verdict {
	const seq = route.runs.flatMap((r) => r.cols.map((c, i) => ({ ...c, y: r.y[i] })));
	const fail = (at: Col, why: string): Verdict => ({ ok: false, at: { x: at.x, z: at.z }, why });
	const free = (x: number, y: number, z: number): 'free' | 'solid' | 'liquid' => {
		const v = world.getBlock(x, y, z);
		return world.isLiquid(v) ? 'liquid' : world.isSolid(v) ? 'solid' : 'free';
	};
	const room = (c: Col, from: number, to: number): string | null => {
		for (let y = from; y <= to; y++) {
			const f = free(c.x, y, c.z);
			if (f !== 'free') return f === 'liquid' ? `liquid in the headroom at y ${y}` : `headroom: solid at y ${y}`;
		}
		return null;
	};
	for (let i = 0; i < seq.length; i++) {
		const c = seq[i], p = seq[i - 1];
		if (p) {
			if (Math.abs(c.x - p.x) + Math.abs(c.z - p.z) !== 1) return fail(c, 'gap: the columns are not adjacent');
			if (Math.abs(c.y - p.y) > 1) return fail(c, `step of ${Math.abs(c.y - p.y)}`);
		}
		const floor = free(c.x, c.y, c.z);
		if (floor === 'liquid') return fail(c, 'liquid underfoot');
		if (floor === 'free') return fail(c, 'gap: no floor');
		const stand = room(c, c.y + 1, c.y + 2);
		if (stand) return fail(c, stand);
		if (p && p.y !== c.y) {
			const low = Math.min(p.y, c.y);
			const lower = p.y < c.y ? p : c, upper = p.y < c.y ? c : p;
			const jump = room(lower, low + 1, low + 4) ?? room(upper, low + 2, low + 4);
			if (jump) return fail(c, `headroom at a step: ${jump}`);
		}
	}
	// The width: a floor under every column the road covers, at its centre's height.
	const y = seq.map((s) => s.y);
	for (const f of footprint(seq, half)) {
		const v = free(f.x, y[f.i], f.z);
		if (v === 'liquid') return fail(f, 'liquid underfoot at the edge');
		if (v === 'free') return fail(f, 'gap: no floor at the edge');
	}
	return { ok: true };
}
```

- [ ] **Step 6: Create `bots/src/build/library/road-tunnel.ts`**

<!-- file: bots/src/build/library/road-tunnel.ts -->
```ts
/**
 * Tunnel edits: the prism of a `tunnel` run bored out (to be blasted by the engine's batches), then its floor and lamps.
 * Refuses a tunnel that would let liquid in or open into a cave (the engine drops cuts next to liquid silently, so the
 * planner must know up front).
 */
import { groundTop } from '../../brain2/behaviours/site-search.js';
import type { WorldView } from '../../port.js';
import type { Op } from '../engine/ops.js';
import { prismCells, tunnelFlaws, type Run } from '../planners/road-router.js';
import type { ReadWorld } from '../planners/road-verify.js';
import type { TownStyle } from './styles.data.js';

/** What `tunnelOps` reads of a style: the floor, and the lamp. */
export type TunnelStyle = Pick<TownStyle, 'road' | 'light'> & { sidewalk?: string };

/** Blocks a blast never removes (hardness 0). */
const UNBREAKABLE: ReadonlySet<string> = new Set(['bedrock']);

/** A lamp every this many columns, on the wall side of the road. */
const LAMP_EVERY = 8;

/**
 * The edits of a tunnel run: `{b: null}` for every solid cell of the prism (width 2·half+1, from the floor up to 3
 * above the highest floor of the column and its neighbours, one more at the two ends), in run order, then the floor
 * under every column of the road's width and a lamp every 8 columns on a flat stretch, in the wall at the side. Only natural solid cells are cleared (the planner keeps tunnels out of anything a
 * kid built). `{ err }` when the tunnel must not be bored: liquid in or around it, a cave, bedrock.
 */
export function tunnelOps(run: Run, half: number, style: TunnelStyle, world: ReadWorld): Op[] | { err: string } {
	if (run.kind !== 'tunnel') return { err: 'not a tunnel run' };
	const cell = (x: number, y: number, z: number) => {
		const v = world.getBlock(x, y, z);
		return world.isLiquid(v) ? ('liquid' as const) : world.isSolid(v) ? ('solid' as const) : ('air' as const);
	};
	// groundTop reads only getBlock, isSolid and blockName.
	const top = (x: number, z: number) => groundTop(world as WorldView, x, z);
	const flaw = tunnelFlaws({ cellAt: cell, top }, run.cols, run.y, half);
	if (flaw) return { err: flaw };
	const prism = prismCells(run.cols, run.y, half).sort((a, b) => a.i - b.i || a.k - b.k || b.y - a.y);
	const clears: Op[] = [];
	for (const c of prism) {
		if (cell(c.x, c.y, c.z) !== 'solid') continue;
		if (UNBREAKABLE.has(world.blockName(world.getBlock(c.x, c.y, c.z)) ?? '')) return { err: `unbreakable block at ${c.x},${c.y},${c.z}` };
		clears.push({ x: c.x, y: c.y, z: c.z, b: null });
	}
	const places: Op[] = [];
	for (const c of prism) {
		if (c.y !== run.y[c.i]) continue;
		places.push({ x: c.x, y: c.y, z: c.z, b: Math.abs(c.k) === half && half >= 2 && style.sidewalk ? style.sidewalk : style.road });
	}
	// A lamp on the wall side (a column at lateral +half, two above the floor), where the floor is level.
	for (const c of prism) {
		const flat = run.y[c.i - 1] === run.y[c.i] && run.y[c.i + 1] === run.y[c.i];
		if (c.i % LAMP_EVERY === LAMP_EVERY / 2 && flat && c.k === half && c.y === run.y[c.i] + 2) places.push({ x: c.x, y: c.y, z: c.z, b: style.light });
	}
	return [...clears, ...places];
}
```

- [ ] **Step 7: Run green, typecheck, lint, the whole directory**

Run: `cd bots && npx vitest run test/build/road-verify.test.ts test/build/road-tunnel.test.ts test/build/road-integration.test.ts && npx tsc --noEmit && npx eslint src test && npx vitest run test/build test/boundary.test.ts`
Expected: first run `Test Files  3 passed (3)`, `Tests  25 passed (25)` (verify 10, tunnel 13, integration 2); tsc and eslint print nothing; the last run `Test Files  27 passed (27)`, `Tests  243 passed (243)` (test/build is 26 files / 242 tests, plus the boundary test).

**Red on (per test):**
- verify `refuses a step of 2`: the step check removed (the reason becomes a headroom one: the assertion is on the `step of 2` text and column); `refuses a block in the jump above the lower side`: the lower range cut to `L+3`; `refuses a block above the upper side`: the upper range cut to `L+3`; `refuses a block two above the floor`: the stand check cut to one cell; `refuses water in the headroom` and `... underfoot`: liquid treated as free (the reasons become `gap`); `refuses columns not next to each other`: the adjacency check removed; `wants a floor under the whole width`: the footprint check removed.
- tunnel `clears exactly the prism`: ceiling `+2`, or the end cell removed; `at a step the lower side...` and `what it bores is walkable`: the neighbour maximum removed (the jump cell stays rock: the walk check fails); `lists only solid cells`: the solid test removed; `refuses bedrock`: the bedrock set emptied; `refuses liquid in the volume and the one-cell shell`: the shell radius 0; `lava`: liquid recognised by the name `water`; `a cave of more than 12`: the rule removed, the threshold 20 (13 passes) and 11 (12 is refused); `lays the road under every column`: floor loop skipped; `puts a lamp ...`: lamp on the centre line, or on a step column.
- integration: any seam between the lane's pieces (profile heights `gradedOps` does not honour, a tunnel cleared below the walk rule).

- [ ] **Step 8: Instrument check** (scratch; helper from P1 step 8). Each must print `RED (caught)`:

```bash
M=/tmp/plan-a.mutate.sh; RT=src/build/planners/road-router.ts; RV=src/build/planners/road-verify.ts; TN=src/build/library/road-tunnel.ts; T=test/build
$M $RV "if (Math.abs(c.y - p.y) > 1) return fail(c, \`step of" "if (false) return fail(c, \`step of" $T/road-verify.test.ts
$M $RV "room(lower, low + 1, low + 4)" "room(lower, low + 1, low + 3)" $T/road-verify.test.ts
$M $RV "room(upper, low + 2, low + 4)" "room(upper, low + 2, low + 3)" $T/road-verify.test.ts
$M $RV "room(c, c.y + 1, c.y + 2)" "room(c, c.y + 1, c.y + 1)" $T/road-verify.test.ts
$M $RV "return world.isLiquid(v) ? 'liquid' : world.isSolid(v) ? 'solid' : 'free';" "return world.isSolid(v) ? 'solid' : 'free';" $T/road-verify.test.ts
$M $RV "if (Math.abs(c.x - p.x) + Math.abs(c.z - p.z) !== 1) return" "if (false) return" $T/road-verify.test.ts
$M $RV "for (const f of footprint(seq, half)) {" "for (const f of footprint(seq, half).slice(0, 0)) {" $T/road-verify.test.ts
$M $TN "if (UNBREAKABLE.has(world.blockName(world.getBlock(c.x, c.y, c.z)) ?? '')) return" "if (false) return" $T/road-tunnel.test.ts
$M $TN "if (cell(c.x, c.y, c.z) !== 'solid') continue;" "" $T/road-tunnel.test.ts
$M $TN "c.k === half && c.y === run.y[c.i] + 2" "c.k === 0 && c.y === run.y[c.i] + 2" $T/road-tunnel.test.ts
$M $TN "if (c.y !== run.y[c.i]) continue;" "continue;" $T/road-tunnel.test.ts
$M $TN "world.isLiquid(v) ? ('liquid' as const)" "world.blockName(v) === 'water' ? ('liquid' as const)" $T/road-tunnel.test.ts
$M $TN "&& flat && c.k" "&& c.k" $T/road-tunnel.test.ts
$M $RT 'for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) {' 'for (let a = 0; a <= 0; a++) for (let b = 0; b <= 0; b++) for (let d = 0; d <= 0; d++) {' $T/road-tunnel.test.ts
$M $RT 'if (n > CAVE_CELLS) return' 'if (false) return' $T/road-tunnel.test.ts
$M $RT 'const CAVE_CELLS = 12;' 'const CAVE_CELLS = 20;' $T/road-tunnel.test.ts
$M $RT 'const CAVE_CELLS = 12;' 'const CAVE_CELLS = 11;' $T/road-tunnel.test.ts
$M $RT '+ 3 + (i === 0 || i === cols.length - 1 ? 1 : 0)' '+ 2 + (i === 0 || i === cols.length - 1 ? 1 : 0)' $T/road-tunnel.test.ts
$M $RT '+ 3 + (i === 0 || i === cols.length - 1 ? 1 : 0)' '+ 3' $T/road-tunnel.test.ts
$M $RT 'Math.max(y[i], y[i - 1] ?? y[i], y[i + 1] ?? y[i])' 'y[i]' $T/road-tunnel.test.ts
```
Expected: 20 lines, all `RED (caught)`.

---

## Phase 1 commit (integrator), lane A

After the lane is green (`cd bots && npx vitest run test/build && npx tsc --noEmit && npx eslint src test`), stage explicit paths only and commit:

```bash
git add bots/src/build/library/road-profile.ts bots/src/build/engine/ops.ts \
  bots/src/build/planners/road-router.ts bots/src/build/planners/road-verify.ts bots/src/build/library/road-tunnel.ts \
  bots/test/build/road-world.ts bots/test/build/road-profile.test.ts bots/test/build/road-graded.test.ts \
  bots/test/build/road-router.test.ts bots/test/build/road-verify.test.ts bots/test/build/road-tunnel.test.ts \
  bots/test/build/road-integration.test.ts
git commit -m "feat(roads): road profile DP, graded ops, router, walk check, tunnel ops" -m "Pure modules for the road builder (lane A), tested on a height-function world: gradeProfile, gradedOps, routeRoad with WorldFacts, verifyRoute, tunnelOps." \
  -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>" -m "Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9" -- <the same paths>
```
(No probe or scratch files are among these paths; `ops.ts` is the only existing file touched, by an import line and an appended block.)

## Notes for the integrator and later lanes (what the spec or header leave open)

1. `RoadStyle` and `ReadWorld` are used by the header but defined nowhere. This lane uses structural types (`GradedStyle`, `TunnelStyle`, `ReadWorld` in `road-verify.ts`); any `CityStyle` satisfies them, so R2 may define `RoadStyle` as `CityStyle` (or a `Pick`) without touching this lane. P4's `bridgeOps` should take the same structural style or `RoadStyle`.
2. `RoadFacts.cellAt(x, y, z): 'air' | 'solid' | 'liquid'` (the header's first draft said `solidNear`; the tunnel rules need liquid and air as well as solid), and the router's deck floor is one above the highest ground under the road's **whole width** (`hi`), which is what R3's `fitBridge` floors a bridge run at (a floor fitted against the centre column alone left the deck at or below `ground` on a diagonal shore: `bridge-below-ground`).
3. Spec §3.5 puts the deck at `waterTop + 1`; this lane puts it one above any dry bank column the road's width touches water from (contract note 4), so it may be `waterTop + 2`.
4. Spec §3.6 says clear from `max(g, y) + 3`; it is `+ 4` here (the step's jump cell), and the "riser" is the foundation column (contract note 2 and the P1 text).
5. Spec §2's headroom sentence is ambiguous (see P3); the rule implemented is stated there and is what `verifyRoute`, `gradedOps` and `tunnelOps` agree on.
6. `routeRoad`'s optional fifth argument `{ nodeCap }` exists for tests only.
7. A road's reach (160), the kid ring and the other-districts mask are R3's, through `facts.blocked` and its own distance checks; the router only enforces the x-seam rule and the 0..511 box.
# Section B: Bridges (tasks R2, P4, R4)

> Owner of this section: the bridge style slots (R2, phase 1), the bridge generators `deck` and `pier` (P4, phase 1) and `arch` and `suspension` (R4, wave 2). Everything below was built and run on a scratch copy of `roadbuilder` HEAD before it was written down: every code block is the text that was run, and the numbers quoted are the numbers that came out.

Work in `/home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder`; every command starts from its `bots/` directory unless it says otherwise: `cd /home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder/bots`.

## Read first: conventions, and where this section departs from the header and the spec

1. **Run frame (the contract with P2, the router).** `bridges.ts` takes a `BridgeRun = { cols: Col[]; y: number[]; ground: number[]; floor?: number[] }` (structural, so P4 does not import P2's file; a router `Run` is assignable). `cols` is a straight, unit-stepped list (all x or all z changing, either direction). `y[i]` is the deck block's height (a walker stands on `y[i] + 1`). `ground[i]` is the top of what a road would have stood on: **the water surface (`waterTop`) over water**, the terrain top over a dry gap. `floor[i]` is the top solid cell under the column (the bed; default `ground[i]`). Cells `floor[i]+1 .. ground[i]` are water, so an edit there is the only kind that carries `over: 'water'`. **P2 must therefore fill `floor` for every bridge column (the highest bed under the cross-section, so no leg starts inside terrain) and `ground = waterTop` for water columns.** `y[i] > ground[i]` is required.
2. **`bridgeOps` returns `BridgeOp[] | { err: string }`** (the header says so too; its first draft said `Op[]`): the pier-height cap and the shape checks need an error channel (same as `tunnelOps`). Error strings: `bridge-too-short`, `bridge-arrays`, `bridge-not-straight`, `bridge-span: ...`, `bridge-below-ground at column i`, `bridge-grade at column i`, `pier-too-tall at column i: n blocks (max m)`, `bridge-kind-not-built: kind` (wave 1 only). `BridgeOp extends Op { over?: 'water' }` is declared in `bridges.ts` so phase 1 compiles before R1 adds `Op.over`; it is harmless afterwards.
3. **`RoadStyle` is used by the header's signatures but defined nowhere.** R2 defines it in `library/styles.data.ts` (`Pick<TownStyle, 'name' | 'foundation' | 'road' | 'post' | 'light' | 'deck' | 'rail' | 'pier' | 'arch' | 'cable' | 'tower'>`); P1 and P3 should import it from there. `bridges.ts` declares its own structural `BridgeStyle` (the eight blocks it draws with) so P4 does not depend on R2 to compile; a `RoadStyle` and every `TownStyle` satisfy it.
4. **The catalog has no fence, wall, chain or lantern** (all dropped as "not a full cube"). `iron_bars` exists as a full see-through cube and is used for rails and cables. A railing is therefore a one-block-high curb that a player can jump over: it is a look, not a barrier. It also narrows the walkable deck by two (width 5 gives 3 lanes; width 3 gives 1).
5. **"A lamp per pier" is two lamps per pier** (one on each rail) so the look is symmetric.
6. **"Piers every 6 columns" is "the mirror-symmetric layout whose bays are nearest 6"** (4 to 7 apart, 7 at most from a bank). Exact every-6 spacing cannot be mirror-symmetric for every span, and the symmetric look is a test. The same helper gives arch bays nearest 12.
7. **Until R4 lands, `chooseBridge` returns `null` above 24** (the spec's "a longer span is unroutable"); R4 widens it to 160 by one line (`BUILT`).
8. **Pier-height cap:** 20 blocks between the deck and the floor (`y - floor - 1`), for pier legs and arch piers; suspension towers allow 40 (they rise as well). Over the cap `bridgeOps` returns the error; the router must not produce such a run (it should prefer a longer or different crossing).
9. **Environment gap in the header:** the existing tests (and every test importing `minicraft-bot`) need the SDK built and `node_modules` real. In a worktree with no `node_modules`, `npx` resolving up is not enough: `npm run build:bot` (repo root) fails the SDK guard when `node_modules` is a symlink outside the repo, and `bots/node_modules/minicraft-bot` must link to `../../packages/minicraft-bot`. The scratch copy used `cp -al` of the geotags `node_modules`, then `npm run build:bot`, then `ln -s ../../packages/minicraft-bot bots/node_modules/minicraft-bot`. The new bridge tests (`bridges*.test.ts`) import no SDK, only `bridge-styles.test.ts` does.
10. **Reading test output.** The RTK hook rewrites vitest's summary to `PASS (n) FAIL (m)`; the raw line is `Tests  n passed (n)`. Both are quoted where it matters.
11. **Baseline** (scratch copy of HEAD, SDK built): `cd bots && npx vitest run test/build` gives 20 files, 182 tests, all passing, about 140 s. Use the single-file commands below for iteration; run the whole directory once at the end of the phase.

### Mutation runner (used by every instrument-check step)

Write this once to a scratch directory (`SCRATCH=$(mktemp -d /tmp/plan-b-mut.XXXXXX)`; delete it at the end). It replaces the first occurrence of `old` by `new` in a file, runs vitest, prints `RED` (a test caught it) or `GREEN` (the instrument cannot see it: a plan failure), and always restores the file. Before a mutation run, `cp` the file under test into `$SCRATCH` and `diff` it afterwards: the runner restores in a `finally`, but a killed run would not.

<!-- file: $SCRATCH/mut.py -->
```python
#!/usr/bin/env python3
"""Mutation runner. Run from the bots/ directory. `from mut import run`; run(mutants, file, tests):
for each (name, old, new) it replaces the first `old` in `file` by `new`, runs vitest on `tests`, prints RED when
a test failed (the mutant is caught) or GREEN when none did (the instrument cannot see it), and ALWAYS restores the file."""
import os, re, subprocess

def run(mutants, file, tests):
    path = os.path.join(os.getcwd(), file)
    orig = open(path).read()
    try:
        for name, old, new in mutants:
            if orig.count(old) < 1:
                print(f'PATCH-FAILED {name}: anchor not found {old[:60]!r}')
                continue
            open(path, 'w').write(orig.replace(old, new, 1))
            r = subprocess.run(f'npx vitest run {tests} 2>&1', shell=True, capture_output=True, text=True)
            out = r.stdout
            summary = re.search(r'^\s+Tests\s+(.*)$', out, re.M)
            fails = [re.sub(r'.*> ', '', l)[:90] for l in out.splitlines() if l.startswith(' FAIL ')]
            red = bool(fails) or bool(summary and 'failed' in summary.group(1))
            print(f'{"RED  " if red else "GREEN"} {name}: {summary.group(1).strip() if summary else "no summary"} :: {" | ".join(fails[:2])}')
    finally:
        open(path, 'w').write(orig)
```

---

## Task R2: bridge style slots, `RoadStyle`, registry accessor

**Files:**
- Modify: `bots/src/build/library/styles.data.ts` (six slots on `TownStyle`, a value in every style row, `RoadStyle`, `BRIDGE_SLOTS`, `styleBlocks` lists the slots)
- Modify: `bots/src/build/library/registry.ts` (`roadStyleOf`)
- Create: `bots/test/build/bridge-styles.test.ts`

**Interfaces (exact):**
```ts
// styles.data.ts
export interface TownStyle { /* existing fields */ deck: string; rail: string; pier: string; arch: string; cable: string; tower: string }
export type RoadStyle = Pick<TownStyle, 'name' | 'foundation' | 'road' | 'post' | 'light' | 'deck' | 'rail' | 'pier' | 'arch' | 'cable' | 'tower'>;
export const BRIDGE_SLOTS = ['deck', 'rail', 'pier', 'arch', 'cable', 'tower'] as const;
// registry.ts
export function roadStyleOf(family: string, index?: number): RoadStyle; // wraps the index; throws on an unknown family
```
Slot meaning: `deck` the surface, `rail` the edge curb, `pier` the pier legs of the pier bridge, `arch` the arch piers, rings and spandrel walls, `cable` the cables and hangers, `tower` the suspension towers. Values chosen per family (all full catalog blocks, none a liquid, TNT or a falling block): village styles use planks and logs (plains oak deck / oak_log piers, taiga and snowy spruce, desert sandstones, savanna acacia) with stone-brick arches and towers; city styles gray, black or sandstone decks with iron-bar rails, stone piers; the Mansion families inherit the city values; the Roman styles use quartz (marble) or sandstone (travertine).

- [ ] **Step 1: write the test (it must fail first).**

<!-- file: bots/test/build/bridge-styles.test.ts -->
```ts
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { roadStyleOf } from '../../src/build/library/registry.js';
import { BRIDGE_SLOTS, STYLE_FAMILIES, styleBlocksOf } from '../../src/build/library/styles.data.js';

const known = new Set(blockNames());
const everyStyle = Object.entries(STYLE_FAMILIES).flatMap(([family, set]) => set.map((s) => ({ family, s })));

describe('bridge style slots', () => {
	it('every style of every family has all six slots, each a real catalog block', () => {
		expect(everyStyle.length).toBeGreaterThanOrEqual(12);
		for (const { family, s } of everyStyle) for (const k of BRIDGE_SLOTS) {
			const b = s[k];
			expect(typeof b, `${family}/${s.name}.${k}`).toBe('string');
			expect(known.has(b), `${family}/${s.name}.${k} = ${b}`).toBe(true);
		}
	});
	// Red on: a slot set to 'chain', 'fence', 'lantern' or any name the catalog lacks; to a liquid; to TNT or a falling block.
	it('no slot is a liquid, TNT or a block that falls', () => {
		for (const { family, s } of everyStyle) for (const k of BRIDGE_SLOTS) {
			expect(['water', 'lava', 'tnt', 'sand', 'red_sand', 'gravel'].includes(s[k]), `${family}/${s.name}.${k}`).toBe(false);
		}
	});
	// Red on: rail = deck in some style (the railing would vanish into the deck), or a rail equal to the road block.
	it('the railing is a different block from the deck, and the deck is not the lamp', () => {
		for (const { family, s } of everyStyle) {
			expect(s.rail, `${family}/${s.name}`).not.toBe(s.deck);
			expect(s.deck, `${family}/${s.name}`).not.toBe(s.light);
			expect(s.pier, `${family}/${s.name}`).not.toBe(s.light);
		}
	});
	// Red on: BRIDGE_SLOTS dropped from styleBlocks(): the town/large tests would stop checking the new slots.
	it('styleBlocksOf lists the bridge slots, so the existing style tests cover them', () => {
		for (const { s } of everyStyle) {
			const all = new Set(styleBlocksOf(s));
			for (const k of BRIDGE_SLOTS) expect(all.has(s[k]), `${s.name}.${k}`).toBe(true);
		}
	});
	// Red on: roadStyleOf returning STYLE_FAMILIES[family][index] unwrapped (undefined past the end), or not throwing on a typo.
	it('roadStyleOf wraps the index and rejects an unknown family', () => {
		expect(roadStyleOf('village', 0).name).toBe(STYLE_FAMILIES.village[0].name);
		expect(roadStyleOf('city', 4).name).toBe(STYLE_FAMILIES.city[4 % STYLE_FAMILIES.city.length].name);
		expect(roadStyleOf('roman', -1).name).toBe(STYLE_FAMILIES.roman[STYLE_FAMILIES.roman.length - 1].name);
		expect(() => roadStyleOf('moon')).toThrow(/unknown style family/);
	});
});
```

- [ ] **Step 2: run it red.** `npx vitest run test/build/bridge-styles.test.ts`
  Expected: 5 failed (the RTK hook prints `PASS (0) FAIL (5)`, raw vitest `Tests  5 failed (5)`); messages `BRIDGE_SLOTS is not iterable`, `roadStyleOf is not a function`, `expected undefined not to be undefined`.

- [ ] **Step 3: apply the edit script.** Save as `$SCRATCH/r2_apply.py` and run `python3 $SCRATCH/r2_apply.py /home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder`. Every anchor is asserted unique, so a drifted file fails loudly instead of half-applying. It adds the interface fields, `RoadStyle`, `BRIDGE_SLOTS`, one value row per style (5 village, 3 city; the 2 Mansion styles inherit, the 2 Roman styles override), puts the slots into `styleBlocks` (so `town.test.ts` and `large.test.ts` check them too), and appends `roadStyleOf` to the registry.

<!-- file: $SCRATCH/r2_apply.py -->
```python
import sys
# usage: python3 r2_apply.py <worktree root>   (edits bots/src/build/library/styles.data.ts and registry.ts)
root = sys.argv[1]
p = root + '/bots/src/build/library/styles.data.ts'
s = open(p).read()
def rep(old, new, count=1):
    global s
    assert s.count(old) == count, (old, s.count(old))
    s = s.replace(old, new)

# 1. the interface
rep("""	/** Market stall awnings. */
	awnings: readonly string[];
}
""", """	/** Market stall awnings. */
	awnings: readonly string[];
	/** Bridges (library/bridges.ts), full blocks only: the deck, the railing along its edges, the pier legs, the arches, the cables and hangers, the suspension towers. */
	deck: string;
	rail: string;
	pier: string;
	arch: string;
	cable: string;
	tower: string;
}

/** What the road builder needs of a style: the road surface, a foundation, the lamp (a post and a light) and the bridge slots. Every TownStyle satisfies it. */
export type RoadStyle = Pick<TownStyle, 'name' | 'foundation' | 'road' | 'post' | 'light' | 'deck' | 'rail' | 'pier' | 'arch' | 'cable' | 'tower'>;

/** The six bridge slots of a style, in one list (the style tests walk it). */
export const BRIDGE_SLOTS = ['deck', 'rail', 'pier', 'arch', 'cable', 'tower'] as const;
""")

# 2. village rows (append after each awnings: [...] row end)
rows = {
 "awnings: ['red_wool', 'white_wool', 'yellow_wool'],\n\t},": "deck: 'oak_planks', rail: 'spruce_planks', pier: 'oak_log', arch: 'stone_bricks', cable: 'iron_bars', tower: 'stone_bricks',",
 "awnings: ['green_wool', 'brown_wool', 'white_wool'],\n\t},": "deck: 'spruce_planks', rail: 'dark_oak_planks', pier: 'spruce_log', arch: 'mossy_stone_bricks', cable: 'iron_bars', tower: 'mossy_stone_bricks',",
 "awnings: ['light_blue_wool', 'white_wool', 'blue_wool'],\n\t},": "deck: 'spruce_planks', rail: 'iron_bars', pier: 'spruce_log', arch: 'stone_bricks', cable: 'iron_bars', tower: 'stone_bricks',",
 "awnings: ['orange_wool', 'yellow_wool', 'red_wool'],\n\t},": "deck: 'cut_sandstone', rail: 'smooth_sandstone', pier: 'sandstone', arch: 'cut_sandstone', cable: 'iron_bars', tower: 'cut_sandstone',",
 "awnings: ['orange_wool', 'yellow_wool', 'lime_wool'],\n\t},": "deck: 'acacia_planks', rail: 'dark_oak_planks', pier: 'acacia_log', arch: 'stone_bricks', cable: 'iron_bars', tower: 'stone_bricks',",
}
for old, add in rows.items():
    a, b = old.split("\n")
    rep(old, a + "\n\t\t" + add + "\n" + b)

# 3. city base
rep("""	asphalt: 'gray_concrete', stripe: 'yellow_concrete', sidewalk: 'smooth_stone', beacon: 'redstone_lamp', leaves: 'oak_leaves',
};""", """	asphalt: 'gray_concrete', stripe: 'yellow_concrete', sidewalk: 'smooth_stone', beacon: 'redstone_lamp', leaves: 'oak_leaves',
	deck: 'gray_concrete', rail: 'iron_bars', pier: 'stone_bricks', arch: 'stone_bricks', cable: 'iron_bars', tower: 'stone_bricks',
};""")
rep("""		stripe: 'white_concrete', asphalt: 'black_concrete',
	},""", """		stripe: 'white_concrete', asphalt: 'black_concrete', deck: 'black_concrete', pier: 'polished_andesite', tower: 'polished_andesite',
	},""")
rep("""		sidewalk: 'cut_sandstone',
	},""", """		sidewalk: 'cut_sandstone', deck: 'smooth_sandstone', pier: 'cut_sandstone', arch: 'cut_sandstone', tower: 'cut_sandstone',
	},""")
rep("""		trim: 'chiseled_quartz_block', floor: 'polished_diorite', frame: 'dark_oak_planks',
		roofs: ['bricks', 'red_terracotta'], awnings: ['red_wool', 'white_wool'] },""", """		trim: 'chiseled_quartz_block', floor: 'polished_diorite', frame: 'dark_oak_planks',
		roofs: ['bricks', 'red_terracotta'], awnings: ['red_wool', 'white_wool'],
		deck: 'polished_diorite', rail: 'quartz_bricks', pier: 'quartz_block', arch: 'quartz_bricks', tower: 'quartz_block' },""")
rep("""		trim: 'chiseled_sandstone', floor: 'polished_andesite', roofs: ['terracotta', 'bricks'],
		awnings: ['red_wool', 'yellow_wool'] },""", """		trim: 'chiseled_sandstone', floor: 'polished_andesite', roofs: ['terracotta', 'bricks'],
		awnings: ['red_wool', 'yellow_wool'],
		deck: 'cut_sandstone', rail: 'smooth_sandstone', pier: 'sandstone', arch: 'cut_sandstone', tower: 'cut_sandstone' },""")

# 4. styleBlocks
rep("...s.crops, s.water, ...s.awnings, ...Object.values(FURNITURE)];", "...s.crops, s.water, ...s.awnings, ...BRIDGE_SLOTS.map((k) => s[k]), ...Object.values(FURNITURE)];")
open(p, 'w').write(s)

# 5. the registry accessor
p = root + '/bots/src/build/library/registry.ts'
s = open(p).read()
rep("import type { CityStyle, TownStyle } from './styles.data.js';", "import { STYLE_FAMILIES, type CityStyle, type RoadStyle, type TownStyle } from './styles.data.js';")
s = s.rstrip('\n') + """

/** The style of `family` (village, city, mansion, roman) for the road builder: `index` wraps round the family's styles. Throws for an unknown family. */
export function roadStyleOf(family: string, index = 0): RoadStyle {
	const set = STYLE_FAMILIES[family];
	if (!set) throw new Error(`unknown style family "${family}"`);
	return set[((index % set.length) + set.length) % set.length];
}
"""
open(p, 'w').write(s)
```

- [ ] **Step 4: run green.**
  `npx vitest run test/build/bridge-styles.test.ts test/build/town.test.ts test/build/large.test.ts` expect `Tests  34 passed (34)` (5 new + the existing style/blueprint checks that now also walk the slots), then `npx tsc --noEmit` (no output / `No errors found`) and `npx eslint src/build/library test/build/bridge-styles.test.ts` (clean).

- [ ] **Step 5: instrument check.** The mutants below must all print `RED` against `bridge-styles.test.ts`.

<!-- file: $SCRATCH/r2muts.py -->
```python
import os, sys; sys.path.insert(0, os.environ['SCRATCH'])
from mut import run
S = 'src/build/library/styles.data.ts'
T = 'test/build/bridge-styles.test.ts'
run([
 ('R2-M1-chain-not-in-catalog', "cable: 'iron_bars', tower: 'stone_bricks',", "cable: 'chain', tower: 'stone_bricks',"),
 ('R2-M2-rail-equals-deck', "deck: 'oak_planks', rail: 'spruce_planks'", "deck: 'oak_planks', rail: 'oak_planks'"),
 ('R2-M3-slots-not-in-styleBlocks', "...BRIDGE_SLOTS.map((k) => s[k]), ", ""),
 ('R2-M5-falling-block', "arch: 'stone_bricks', cable: 'iron_bars', tower: 'stone_bricks',", "arch: 'gravel', cable: 'iron_bars', tower: 'stone_bricks',"),
 ('R2-M6-liquid-slot', "deck: 'acacia_planks', rail: 'dark_oak_planks'", "deck: 'water', rail: 'dark_oak_planks'"),
], S, T)
run([
 ('R2-M4-index-not-wrapped', "[((index % set.length) + set.length) % set.length]", "[index]"),
 ('R2-M7-unknown-family-silent', "if (!set) throw new Error(`unknown style family \"${family}\"`);", ""),
], 'src/build/library/registry.ts', T)
```
  Run from `bots/`: `cp src/build/library/styles.data.ts src/build/library/registry.ts $SCRATCH/; SCRATCH=$SCRATCH python3 $SCRATCH/r2muts.py; diff $SCRATCH/styles.data.ts src/build/library/styles.data.ts; diff $SCRATCH/registry.ts src/build/library/registry.ts` (both diffs empty). Expected output (7 lines, all `RED`):
```
RED   R2-M1-chain-not-in-catalog: 1 failed | 4 passed (5) :: every style of every family has all six slots, each a real catalog block
RED   R2-M2-rail-equals-deck: 1 failed | 4 passed (5) :: the railing is a different block from the deck, and the deck is not the lamp
RED   R2-M3-slots-not-in-styleBlocks: 1 failed | 4 passed (5) :: styleBlocksOf lists the bridge slots, so the existing style tests cover them
RED   R2-M5-falling-block: 1 failed | 4 passed (5) :: no slot is a liquid, TNT or a block that falls
RED   R2-M6-liquid-slot: 1 failed | 4 passed (5) :: no slot is a liquid, TNT or a block that falls
RED   R2-M4-index-not-wrapped: 1 failed | 4 passed (5) :: roadStyleOf wraps the index and rejects an unknown family
RED   R2-M7-unknown-family-silent: 1 failed | 4 passed (5) :: roadStyleOf wraps the index and rejects an unknown family
```
  **Red on** (per test, in the file): a slot name the catalog lacks (`chain`, `fence`, `lantern`); a liquid, TNT or falling block; `rail == deck` or a slot equal to the lamp; `BRIDGE_SLOTS` dropped from `styleBlocks`; `roadStyleOf` not wrapping the index or not throwing on a typo.

---

## Task P4: `bridges.ts`, kinds `deck` and `pier`, and the shared bridge test kit

**Files:**
- Create: `bots/src/build/library/bridges.ts`
- Create: `bots/test/build/bridge-helpers.ts` (oriented sample runs, a fake lake, frame conversion, the property tests every kind shares)
- Create: `bots/test/build/bridges.test.ts`

**Interfaces (exact; the first three are the header's names):**
```ts
export type BridgeKind = 'deck' | 'pier' | 'arch' | 'suspension';
export function chooseBridge(span: number): BridgeKind | null;   // wave 1: deck 1..8, pier 9..24, else null
export function bridgeOps(kind: BridgeKind, run: BridgeRun, half: number, style: BridgeStyle): BridgeOp[] | { err: string };
// supporting exports (tests and the router may use them)
export interface BridgeOp extends Op { over?: 'water' }
export interface BridgeStyle { deck: string; rail: string; pier: string; arch: string; cable: string; tower: string; post: string; light: string }
export interface BridgeRun { cols: Col[]; y: number[]; ground: number[]; floor?: number[] }
export const BRIDGE_SPANS: Readonly<Record<BridgeKind, readonly [number, number]>>;
export const PIER_MAX = 20;
export function bayEdges(n: number, width: number, minBays: number): number[];  // mirror-symmetric bay edges 0..n-1
export const PREVIEW_STYLE: BridgeStyle;
export function sampleRun(kind: BridgeKind, span: number): BridgeRun;           // the preview/test lake
export function previewBridge(kind: BridgeKind, span: number, half?: number): string; // ASCII side view
```
What it builds, per kind (width `2*half+1`, `half` 1 or 2; rails stand on the two edge columns, so the walkable lanes are `|o| < half`):
- **`deck`** (1..8 columns): the deck at `y[i]` across the full width, a rail at `y[i]+1` on both edge columns. No piers.
- **`pier`** (9..24): the same deck and rails, and at the bay edges nearest every 6 columns (`bayEdges(n, 6, 2)` without the two ends): two legs of the `pier` block under the rails from `floor[p]+1` to `y[p]-1`, a cross beam across the inner offsets at `y[p]-1`, and on each rail a lamp: `post` at `y+2`, `light` at `y+3`.
- Cells at or below `floor[i]` are never edited; cells `floor[i]+1 .. ground[i]` carry `over: 'water'`; ops are sorted bottom up (`y`, then column, then offset), each cell once, deterministic.

**Test kit.** `bridge-helpers.ts` gives `makeRun(kind, span, orient, overrides)` (four orientations: `x+`, `x-`, `z+`, `z-`), a fake lake (`lakeAt`: bed up to `floor`, water up to `ground`, air above, uniform across the width), `expectOnlyAirOrWater` (an op in the bed fails; an op in water without `over: 'water'` fails; `over` on an air cell fails), `expectInFootprint` (the axis-aligned box of the columns widened by `half`), and `defineShapeTests(spec)`, which registers for every span and orientation the tests every kind must pass: continuous full-width deck at the profile, rails on both edges and nowhere else, footprint, air-or-water with exact `over` marks, walking lanes free three blocks above the deck, determinism / no duplicate cell / bottom-up order, mirror symmetry along and across, exactly its style slots, same shape on the four orientations. R4 reuses it for `arch` and `suspension`.

- [ ] **Step 1: write the test kit.**

<!-- file: bots/test/build/bridge-helpers.ts -->
```ts
/** Shared by the bridge tests: oriented sample runs, a fake lake, and the frame (column i, offset o) of an op. */
import { describe, expect, it } from 'vitest';
import { PREVIEW_STYLE, bridgeOps, sampleRun, type BridgeKind, type BridgeOp, type BridgeRun, type BridgeStyle } from '../../src/build/library/bridges.js';

export type Orient = 'x+' | 'x-' | 'z+' | 'z-';
export const ORIENTS: readonly Orient[] = ['x+', 'x-', 'z+', 'z-'];
export const HALF = 2;
export const STYLE: BridgeStyle = PREVIEW_STYLE;

/** The sample run turned to run along +x, -x, +z or -z (columns 100..100+n-1 or the reverse, at z 200 or x 200). */
export function orient(run: BridgeRun, o: Orient): BridgeRun {
	const n = run.cols.length;
	const cols = run.cols.map((c, i) => {
		if (o === 'x+') return c;
		if (o === 'x-') return { x: 100 + n - 1 - i, z: 200 };
		if (o === 'z+') return { x: 200, z: 100 + i };
		return { x: 200, z: 100 + n - 1 - i };
	});
	return { ...run, cols };
}

/** A flat sample bridge, optionally with a different deck profile, floor or ground. */
export function makeRun(kind: BridgeKind, span: number, o: Orient = 'x+', over: Partial<BridgeRun> = {}): BridgeRun {
	return orient({ ...sampleRun(kind, span), ...over }, o);
}

/** The (column, offset) of an op in a run's frame: i along the run, o across (positive to the run's left-hand perpendicular (-dz, dx)). */
export function frameOf(run: BridgeRun): (x: number, z: number) => { i: number; o: number } | null {
	const c0 = run.cols[0], c1 = run.cols[1];
	const dx = c1.x - c0.x, dz = c1.z - c0.z;
	return (x, z) => {
		const i = (x - c0.x) * dx + (z - c0.z) * dz;
		const o = (x - c0.x) * -dz + (z - c0.z) * dx;
		return { i, o };
	};
}

export interface Tuple { i: number; o: number; y: number; b: string }

export function build(kind: BridgeKind, run: BridgeRun, half = HALF): { ops: BridgeOp[]; tuples: Tuple[]; at: Map<string, Tuple> } {
	const ops = bridgeOps(kind, run, half, STYLE);
	if ('err' in ops) throw new Error(`bridgeOps ${kind}: ${ops.err}`);
	const f = frameOf(run);
	const tuples = ops.map((op) => ({ ...f(op.x, op.z)!, y: op.y, b: op.b! }));
	return { ops, tuples, at: new Map(tuples.map((t) => [`${t.i},${t.o},${t.y}`, t])) };
}

/** What the fake lake holds at a cell: bed (solid) up to floor[i], water up to ground[i], air above; air outside the run. Uniform across the width. */
export function lakeAt(run: BridgeRun, x: number, y: number, z: number): 'air' | 'water' | 'solid' {
	const { i } = frameOf(run)(x, z)!;
	if (i < 0 || i >= run.cols.length) return 'air';
	const floor = run.floor ?? run.ground;
	if (y <= floor[i]) return 'solid';
	return y <= run.ground[i] ? 'water' : 'air';
}

/** Every op lands on air, or on water with `over: 'water'`; a water cell without the mark, or a mark on air, fails. */
export function expectOnlyAirOrWater(run: BridgeRun, ops: readonly BridgeOp[], label: string): void {
	for (const op of ops) {
		const w = lakeAt(run, op.x, op.y, op.z);
		expect(w, `${label}: ${op.b} at ${op.x},${op.y},${op.z} is inside the bed`).not.toBe('solid');
		expect(op.over, `${label}: ${op.b} at ${op.x},${op.y},${op.z} over ${w}`).toBe(w === 'water' ? 'water' : undefined);
	}
}

/** The axis-aligned box of the run's columns widened by `half`; every op must lie in it. */
export function expectInFootprint(run: BridgeRun, ops: readonly BridgeOp[], half: number, label: string): void {
	const xs = run.cols.map((c) => c.x), zs = run.cols.map((c) => c.z);
	const x0 = Math.min(...xs) - half, x1 = Math.max(...xs) + half, z0 = Math.min(...zs) - half, z1 = Math.max(...zs) + half;
	for (const op of ops) {
		expect(op.x >= x0 && op.x <= x1 && op.z >= z0 && op.z <= z1, `${label}: ${op.b} at ${op.x},${op.y},${op.z} outside ${x0}..${x1} x ${z0}..${z1}`).toBe(true);
	}
}

/** The columns (indices) where some leg of block `b` stands, sorted. */
export function columnsOf(tuples: readonly Tuple[], b: string): number[] {
	return [...new Set(tuples.filter((t) => t.b === b).map((t) => t.i))].sort((a, c) => a - c);
}

/** The tuples as a sorted list of strings: equal sets mean equal shapes. */
export const shapeOf = (tuples: readonly Tuple[]): string[] => tuples.map((t) => `${t.i},${t.o},${t.y},${t.b}`).sort();

/** The shape mirrored along the run (i -> n-1-i) and across it (o -> -o). */
export function mirrored(tuples: readonly Tuple[], n: number): { along: string[]; across: string[] } {
	return {
		along: shapeOf(tuples.map((t) => ({ ...t, i: n - 1 - t.i }))),
		across: shapeOf(tuples.map((t) => ({ ...t, o: -t.o }))),
	};
}

// ---- the property tests every kind shares -----------------------------------------------------------------------------------

export interface ShapeSpec {
	kind: BridgeKind;
	/** Spans (columns) to test: the edges of the kind's range, an odd and an even length. */
	spans: number[];
	/** The style slots the kind draws with, as block names (the preview style names them after the slot). */
	slots: string[];
	/** Whether the sample lake puts any of it into water (every kind but the deck). */
	wet: boolean;
}

/** Registers the shared tests for one kind over every span and every orientation. Each `it` names what turns it red. */
export function defineShapeTests(spec: ShapeSpec): void {
	const { kind, spans, slots, wet } = spec;
	describe(`${kind}: the shape every bridge has`, () => {
		for (const n of spans) for (const o of ORIENTS) {
			const label = `${kind} ${n} ${o}`;
			const run = makeRun(kind, n, o);
			const { ops, tuples, at } = build(kind, run);

			// Red on: a deck cell skipped (a column or an offset missing, e.g. the loop `o <= half` becoming `o < half`), or placed at the wrong height.
			it(`${label}: the deck is continuous, full width, at the profile`, () => {
				for (let i = 0; i < n; i++) for (let k = -HALF; k <= HALF; k++) {
					// A suspension tower leg stands in the deck's edge cell; everywhere else it is the deck block.
					const b = at.get(`${i},${k},${run.y[i]}`)?.b;
					expect(b === STYLE.deck || (kind === 'suspension' && Math.abs(k) === HALF && b === STYLE.tower), `${label} deck at ${i},${k} is ${b}`).toBe(true);
				}
			});

			// Red on: the railing on one side only, a gap in it, a rail on an inner column, or at the wrong height.
			it(`${label}: railings on both edges along the whole run, nowhere else`, () => {
				const rails = tuples.filter((t) => t.b === STYLE.rail);
				for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
					const t = at.get(`${i},${s * HALF},${run.y[i] + 1}`);
					// A tower leg stands where the rail would (suspension); everywhere else the rail is there.
					expect(t?.b === STYLE.rail || t?.b === STYLE.tower, `${label} rail ${i},${s}`).toBe(true);
				}
				for (const t of rails) expect(Math.abs(t.o)).toBe(HALF);
				expect(rails.length).toBe(2 * n - (kind === 'suspension' ? 8 : 0));
			});

			// Red on: nothing wider than the road (a rail or leg at ±(half+1)), nothing past either end, an offset applied along the run instead of across it.
			it(`${label}: nothing outside the run's footprint box or wider than half`, () => {
				expectInFootprint(run, ops, HALF, label);
				for (const t of tuples) {
					expect(Math.abs(t.o)).toBeLessThanOrEqual(HALF);
					expect(t.i).toBeGreaterThanOrEqual(0);
					expect(t.i).toBeLessThan(n);
				}
			});

			// Red on: a leg or cell inside the bed (a base one too low, a ring cell not clipped), water not marked `over: 'water'`, or the mark on an air cell.
			it(`${label}: ops only on air or water, and exactly the water ones are marked`, () => {
				expectOnlyAirOrWater(run, ops, label);
				expect(ops.some((op) => op.over === 'water')).toBe(wet);
			});

			// Red on: the walking lanes (|o| < half) blocked from the deck up to three above it (a beam or hanger too low, a lamp in the lane).
			it(`${label}: the walking lanes are clear three blocks above the deck`, () => {
				for (const t of tuples) if (Math.abs(t.o) < HALF) expect(t.y <= run.y[t.i] || t.y > run.y[t.i] + 3, `${label}: ${t.b} at ${t.i},${t.o},${t.y}`).toBe(true);
			});

			// Red on: a duplicate cell, an order that is not bottom up, a second call that differs.
			it(`${label}: deterministic, no duplicate cell, bottom up`, () => {
				expect(bridgeOps(kind, run, HALF, STYLE)).toEqual(ops);
				expect(new Set(ops.map((op) => `${op.x},${op.y},${op.z}`)).size).toBe(ops.length);
				for (let k = 1; k < ops.length; k++) expect(ops[k].y).toBeGreaterThanOrEqual(ops[k - 1].y);
			});

			// Red on: any asymmetry: one rail, a lamp on one side, bays or piers placed by plain rounding (Math.round) instead of mirrored positions.
			it(`${label}: the look is symmetric along and across the run`, () => {
				const m = mirrored(tuples, n);
				expect(m.along).toEqual(shapeOf(tuples));
				expect(m.across).toEqual(shapeOf(tuples));
			});

			// Red on: a block from the wrong slot (rail drawn with the deck block, a lamp with the post) or a slot the kind must not use.
			it(`${label}: uses exactly its slots`, () => {
				expect([...new Set(ops.map((op) => op.b))].sort()).toEqual([...slots].sort());
			});
		}

		// Red on: the same shape not coming out on all four orientations (an x-only or z-only code path, a sign error on the offset).
		it('the shape is the same along +x, -x, +z and -z', () => {
			for (const n of spans) {
				const [a, ...rest] = ORIENTS.map((o) => shapeOf(build(kind, makeRun(kind, n, o)).tuples));
				for (const r of rest) expect(r).toEqual(a);
			}
		});
	});
}

/** Registers the width-3 test (half 1) for one kind: the walkable lane is the single middle column, everything else as at width 5. */
export function defineNarrowTest(kind: BridgeKind, span: number): void {
	// Red on: a generator that hard-codes half = 2 (offsets ±2 instead of ±half) or leaves the middle lane blocked.
	it(`${kind} ${span}: at half 1 (width 3) it is symmetric, inside the box, on air or water, with the middle lane free`, () => {
		const run = makeRun(kind, span);
		const { ops, tuples } = build(kind, run, 1);
		expectInFootprint(run, ops, 1, `${kind} ${span} narrow`);
		expectOnlyAirOrWater(run, ops, `${kind} ${span} narrow`);
		const m = mirrored(tuples, span);
		expect(m.along).toEqual(shapeOf(tuples));
		expect(m.across).toEqual(shapeOf(tuples));
		for (const t of tuples) {
			expect(Math.abs(t.o)).toBeLessThanOrEqual(1);
			if (t.o === 0) expect(t.y <= run.y[t.i] || t.y > run.y[t.i] + 3, `${t.b} at ${t.i},${t.y}`).toBe(true);
		}
		expect(tuples.filter((t) => t.b === STYLE.deck).length).toBeGreaterThanOrEqual(3 * span - 8);
	});
}
```

- [ ] **Step 2: write the test file.** The `GOLDEN` previews and the `COUNTS` are the real output of the generator below (they are a change detector, and the golden is the thing a person reads).

<!-- file: bots/test/build/bridges.test.ts -->
```ts
import { describe, expect, it } from 'vitest';
import { PIER_MAX, bayEdges, bridgeOps, chooseBridge, previewBridge, sampleRun, type BridgeKind } from '../../src/build/library/bridges.js';
import { STYLE_FAMILIES } from '../../src/build/library/styles.data.js';
import { HALF, ORIENTS, STYLE, build, columnsOf, defineNarrowTest, defineShapeTests, expectOnlyAirOrWater, makeRun } from './bridge-helpers.js';

/** The real counts at width 5 (a change detector; the spec's estimates are checked separately). */
const COUNTS = { deck8: 56, pier16: 158, pier24: 260 };
/** What previewBridge draws: a side view, `=` deck, `#` rail, `H` pier, `*` light, `|` post, `~` water, `:` bed. */
const GOLDEN = {
	deck8: [
		'########',
		'========',
		'~~~~~~~~',
		'~~~~~~~~',
		'~~~~~~~~',
		'::::::::',
	].join('\n'),
	pier12: [
		'    *  *',
		'    |  |',
		'############',
		'============',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'::::::::::::',
	].join('\n'),
	pier24: [
		'     *   *    *   *',
		'     |   |    |   |',
		'########################',
		'========================',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'::::::::::::::::::::::::',
	].join('\n'),
};


describe('chooseBridge', () => {
	// Red on: a range edge moved by one (`<= 8` -> `< 8`, `<= 24` -> `< 24`), a kind swapped, or a span of 0 or less given a kind.
	it('picks deck up to 8, pier 9..24, and nothing else in this wave', () => {
		const pick = (s: number) => chooseBridge(s);
		expect([1, 4, 8].map(pick)).toEqual(['deck', 'deck', 'deck']);
		expect([9, 16, 24].map(pick)).toEqual(['pier', 'pier', 'pier']);
		expect([0, -3, 25, 60, 61, 160, 161].map(pick)).toEqual([null, null, null, null, null, null, null]);
	});
});

defineShapeTests({ kind: 'deck', spans: [2, 4, 7, 8], slots: ['deck', 'rail'], wet: false });
defineShapeTests({ kind: 'pier', spans: [9, 10, 13, 16, 24], slots: ['deck', 'rail', 'pier', 'post', 'light'], wet: true });
describe('deck, narrow', () => defineNarrowTest('deck', 6));
describe('pier, narrow', () => defineNarrowTest('pier', 20));

describe('bridgeOps: deck and pier', () => {
	describe('pier legs', () => {
		/** An uneven bed and a deck that rises one block twice, to prove each leg goes to its own column's floor. */
		const bumpy = (n: number) => {
			const base = sampleRun('pier', n);
			return { ...base, floor: base.floor!.map((f, i) => f - ((i * 7) % 5)), y: base.y.map((y, i) => y + (i >= 5 ? 1 : 0) + (i >= 12 ? 1 : 0)), ground: base.ground.map((g, i) => (i >= 5 ? g + 1 : g) + (i >= 12 ? 1 : 0)) };
		};
		for (const n of [9, 16, 24]) for (const o of ORIENTS) {
			// Red on: a leg that starts above the floor (`floor + 1` -> `floor + 2`), stops short of the deck, or skips a cell; a cross beam missing.
			it(`pier ${n} ${o}: every leg is solid from its column's floor to the deck, with a cross beam`, () => {
				const run = makeRun('pier', n, o, bumpy(n));
				const { tuples, at } = build('pier', run);
				const piers = columnsOf(tuples, STYLE.pier);
				expect(piers.length).toBeGreaterThanOrEqual(1);
				for (const p of piers) {
					for (const s of [-1, 1]) for (let y = run.floor![p] + 1; y <= run.y[p] - 1; y++) expect(at.get(`${p},${s * HALF},${y}`)?.b, `pier ${p} leg ${s} at y ${y}`).toBe(STYLE.pier);
					for (let k = -HALF + 1; k <= HALF - 1; k++) expect(at.get(`${p},${k},${run.y[p] - 1}`)?.b, `pier ${p} beam ${k}`).toBe(STYLE.pier);
					expect(at.has(`${p},${HALF},${run.floor![p]}`)).toBe(false);
				}
				expectOnlyAirOrWater(run, bridgeOps('pier', run, HALF, STYLE) as never, `bumpy ${n}`);
			});
		}

		// Red on: piers more than 7 apart or more than 7 from a bank (`6` -> `12` in bayEdges), a pier at column 0 or n-1, no pier at all for a short span.
		it('piers stand 4 to 7 columns apart (the mirrored layout nearest 6), never at the ends, at least one', () => {
			for (let n = 9; n <= 24; n++) {
				const piers = columnsOf(build('pier', makeRun('pier', n)).tuples, STYLE.pier);
				expect(piers.length, `n=${n}`).toBeGreaterThanOrEqual(1);
				expect(piers[0], `n=${n}`).toBeGreaterThanOrEqual(1);
				expect(piers[0], `n=${n}`).toBeLessThanOrEqual(7);
				expect(n - 1 - piers[piers.length - 1], `n=${n}`).toBeLessThanOrEqual(7);
				for (let k = 1; k < piers.length; k++) expect(piers[k] - piers[k - 1], `n=${n}`).toBeLessThanOrEqual(7);
				expect(piers.map((p) => n - 1 - p).reverse(), `n=${n}`).toEqual(piers);
			}
		});

		// Red on: lamps missing, on one side only, or a light without its post.
		it('a lamp on each rail at every pier: post above the rail, light on top', () => {
			const run = makeRun('pier', 24);
			const { tuples, at } = build('pier', run);
			const piers = columnsOf(tuples, STYLE.pier);
			expect(columnsOf(tuples, STYLE.light)).toEqual(piers);
			for (const p of piers) for (const s of [-1, 1]) {
				expect(at.get(`${p},${s * HALF},${run.y[p] + 2}`)?.b).toBe(STYLE.post);
				expect(at.get(`${p},${s * HALF},${run.y[p] + 3}`)?.b).toBe(STYLE.light);
			}
		});

		// Red on: the cap (PIER_MAX, 20) moved to 21 or removed (a 20-block leg must build, a 21-block one must be an error, not a floating pier).
		it('a leg of 20 blocks builds, one more is an error', () => {
			const deep = (extra: number) => ({ ...sampleRun('pier', 16), floor: sampleRun('pier', 16).y.map((y) => y - 1 - 20 - extra), ground: sampleRun('pier', 16).y.map((y) => y - 1) });
			expect(PIER_MAX).toBe(20);
			expect(Array.isArray(bridgeOps('pier', deep(0), HALF, STYLE))).toBe(true);
			const e = bridgeOps('pier', deep(1), HALF, STYLE);
			expect(Array.isArray(e)).toBe(false);
			expect(e).toMatchObject({ err: expect.stringMatching(/^pier-too-tall/) });
		});
	});

	describe('the deck follows the profile within the grade', () => {
		const sloped = (steps: number[]) => {
			const base = sampleRun('pier', 16);
			let y = 40;
			const ys = base.y.map((_, i) => (y += steps.includes(i) ? 1 : 0));
			return { ...base, y: ys, ground: ys.map((v) => v - 1), floor: ys.map((v) => v - 9) };
		};
		// Red on: the deck drawn flat at y[0] (the profile ignored), or lamps and rails at a fixed height.
		it('a climb of one block every 4 columns is built at the profile', () => {
			const run = sloped([4, 8, 12]);
			const { at } = build('pier', run);
			for (let i = 0; i < 16; i++) {
				expect(at.get(`${i},0,${run.y[i]}`)?.b).toBe(STYLE.deck);
				expect(at.get(`${i},${HALF},${run.y[i] + 1}`)?.b).toBe(STYLE.rail);
			}
			expect(new Set(run.y).size).toBe(4);
		});
		// Red on: the grade check removed or loosened (a step of 2, or two steps within three columns, accepted).
		it('a step of 2, or two steps within three columns, is an error', () => {
			const two = { ...sloped([]), y: sampleRun('pier', 16).y.map((y, i) => y + (i >= 6 ? 2 : 0)) };
			two.ground = two.y.map((y) => y - 1);
			expect(bridgeOps('pier', two, HALF, STYLE)).toMatchObject({ err: expect.stringMatching(/^bridge-grade/) });
			expect(bridgeOps('pier', sloped([4, 6]), HALF, STYLE)).toMatchObject({ err: expect.stringMatching(/^bridge-grade/) });
			expect(Array.isArray(bridgeOps('pier', sloped([4, 7]), HALF, STYLE))).toBe(true);
		});
	});

	describe('shapes it refuses', () => {
		const err = (r: unknown) => (r as { err?: string }).err ?? '';
		// Red on: the span range not checked (a 9-column deck or an 8-column pier accepted), or the wrong range for a kind.
		it('a span outside the kind is an error', () => {
			expect(err(bridgeOps('deck', makeRun('pier', 9), HALF, STYLE))).toMatch(/^bridge-span/);
			expect(err(bridgeOps('pier', makeRun('deck', 8), HALF, STYLE))).toMatch(/^bridge-span/);
			expect(err(bridgeOps('pier', makeRun('pier', 25), HALF, STYLE))).toMatch(/^bridge-span/);
		});
		// Red on: a bent or gapped column list accepted; a one-column run.
		it('a run that is not a straight unit-stepped line is an error', () => {
			const r = makeRun('pier', 12);
			const bent = { ...r, cols: r.cols.map((c, i) => (i === 6 ? { x: c.x, z: c.z + 1 } : c)) };
			const gap = { ...r, cols: r.cols.map((c, i) => (i >= 6 ? { x: c.x + 1, z: c.z } : c)) };
			expect(err(bridgeOps('pier', bent, HALF, STYLE))).toBe('bridge-not-straight');
			expect(err(bridgeOps('pier', gap, HALF, STYLE))).toBe('bridge-not-straight');
			expect(err(bridgeOps('deck', { ...r, cols: r.cols.slice(0, 1), y: [40], ground: [39] }, HALF, STYLE))).toBe('bridge-too-short');
		});
		// Red on: a deck at or below the ground accepted (it would be placed into terrain).
		it('a deck at or below the ground under it is an error', () => {
			const r = makeRun('deck', 6);
			expect(err(bridgeOps('deck', { ...r, ground: r.ground.map((g, i) => (i === 3 ? 40 : g)) }, HALF, STYLE))).toBe('bridge-below-ground at column 3');
		});
		// Red on: arrays of different lengths accepted.
		it('arrays of different lengths are an error', () => {
			const r = makeRun('deck', 6);
			expect(err(bridgeOps('deck', { ...r, y: r.y.slice(1) }, HALF, STYLE))).toBe('bridge-arrays');
		});
		// Red on: a kind with no generator returning ops (wave 2 replaces this test with the real arch and suspension).
		it('arch and suspension are not built yet', () => {
			expect(err(bridgeOps('arch', makeRun('arch', 30), HALF, STYLE))).toMatch(/^bridge-kind-not-built/);
			expect(err(bridgeOps('suspension', makeRun('suspension', 80), HALF, STYLE))).toMatch(/^bridge-kind-not-built/);
		});
	});

	describe('bayEdges', () => {
		// Red on: rounding that is not mirrored (Math.round(k * span / m)), a bay count of the wrong parity, edges not 0 and n-1.
		it('is mirror-symmetric, starts at 0, ends at n-1, and never has a bay wider than 1.7x the target', () => {
			for (const [width, minBays, lo, hi] of [[6, 2, 9, 24], [12, 2, 25, 60]] as const) for (let n = lo; n <= hi; n++) {
				const e = bayEdges(n, width, minBays);
				expect(e[0]).toBe(0);
				expect(e[e.length - 1]).toBe(n - 1);
				expect(e.map((p) => n - 1 - p).reverse(), `${width}/${n}`).toEqual(e);
				for (let k = 1; k < e.length; k++) {
					expect(e[k] - e[k - 1], `${width}/${n}`).toBeGreaterThanOrEqual(2);
					expect(e[k] - e[k - 1], `${width}/${n}`).toBeLessThanOrEqual(Math.ceil(width * 1.7));
				}
			}
		});
	});

	describe('sizes at width 5 (spec estimates: deck about 70, pier about 400)', () => {
		const count = (kind: BridgeKind, n: number) => (bridgeOps(kind, makeRun(kind, n), HALF, STYLE) as unknown[]).length;
		// Red on: any change of what is built (the exact counts are a change detector); the spec's estimates must stay within a factor of 2.
		it('the real counts', () => {
			expect([count('deck', 8), count('pier', 16), count('pier', 24)]).toEqual([COUNTS.deck8, COUNTS.pier16, COUNTS.pier24]);
			expect(count('deck', 8)).toBeGreaterThan(70 / 2);
			expect(count('deck', 8)).toBeLessThan(70 * 2);
			expect(count('pier', 24)).toBeGreaterThan(400 / 2);
			expect(count('pier', 24)).toBeLessThan(400 * 2);
		});
	});
});

describe('previewBridge (a golden, so a person can see the shape)', () => {
	// Red on: any change of shape; and a preview that disagrees with bridgeOps (it is drawn from the ops).
	it('deck, 8 columns', () => {
		expect(previewBridge('deck', 8)).toBe(GOLDEN.deck8);
	});
	it('pier, 24 columns', () => {
		expect(previewBridge('pier', 24)).toBe(GOLDEN.pier24);
	});
	it('pier, 12 columns', () => {
		expect(previewBridge('pier', 12)).toBe(GOLDEN.pier12);
	});
});

describe('every style family can draw these bridges (needs the bridge slots of styles.data.ts)', () => {
	// Red on: a generator reading a slot that a family's styles do not fill, or drawing a block that is not one of the style's slots.
	it('deck and pier: only blocks of the style, in every style of every family', () => {
		for (const [family, set] of Object.entries(STYLE_FAMILIES)) for (const style of set) {
			const own = new Set([style.deck, style.rail, style.pier, style.arch, style.cable, style.tower, style.post, style.light]);
			for (const [kind, n] of [['deck', 4], ['deck', 8], ['pier', 12], ['pier', 24]] as const) {
				const ops = bridgeOps(kind, makeRun(kind, n), HALF, style);
				expect(Array.isArray(ops), `${family}/${style.name} ${kind}`).toBe(true);
				for (const op of ops as Array<{ b: string | null }>) expect(own.has(op.b!), `${family}/${style.name} ${kind}: ${op.b}`).toBe(true);
			}
		}
	});
});
```

- [ ] **Step 3: run it red.** `npx vitest run test/build/bridges.test.ts`
  Expected: `Test Files  1 failed (1)`, no tests run; `Error: Cannot find module '../../src/build/library/bridges.js' imported from .../bridges.test.ts`.

- [ ] **Step 4: implement `bridges.ts`.**

<!-- file: bots/src/build/library/bridges.ts -->
```ts
/**
 * Bridge generators: pure functions from a run (its columns, the deck height and the ground and floor under each
 * column) to the edits that build a bridge. No world, no I/O. Wave 1: `deck` and `pier`; wave 2 adds `arch` and
 * `suspension` (the kinds are named now so the router and the plan types are final).
 *
 * Frame of a run: column i (0..n-1) along the run, offset o (-half..half) across it, `at(i, o)` the world column.
 * The deck block of column i sits at y[i] (a walker stands on y[i] + 1). Rails stand on the two edge columns
 * (o = ±half) at y[i] + 1. Everything stays inside the run's columns ± half.
 *
 * Under the deck, per column: `ground[i]` is the top of what a road would have stood on (the water surface over water,
 * the terrain over a dry gap) and `floor[i]` the top solid cell under it (the bed; default `ground[i]`). The cells
 * floor[i] + 1 .. ground[i] are water, so an edit there is marked `over: 'water'`; a cell at or below floor[i] is
 * terrain and is never edited.
 */
import type { Op } from '../engine/ops.js';
import type { Col } from '../engine/geometry.js';

export type BridgeKind = 'deck' | 'pier' | 'arch' | 'suspension';

/** An edit; `over: 'water'` marks a placement into water (the engine allows it for bridge cells only). */
export interface BridgeOp extends Op { over?: 'water' }

/** The blocks a bridge uses (the six style slots, a lamp post and its light). A TownStyle / RoadStyle satisfies it. */
export interface BridgeStyle { deck: string; rail: string; pier: string; arch: string; cable: string; tower: string; post: string; light: string }

/** A bridge run: `cols` straight and unit-stepped (all x or all z changing), `y` the deck height per column. A router `Run` satisfies it. */
export interface BridgeRun { cols: Col[]; y: number[]; ground: number[]; floor?: number[] }

export interface BridgeErr { err: string }

/** Inclusive span (columns) each kind is built for. */
export const BRIDGE_SPANS: Readonly<Record<BridgeKind, readonly [number, number]>> = {
	deck: [1, 8],
	pier: [9, 24],
	arch: [25, 60],
	suspension: [61, 160],
};

/** The tallest pier leg (deck to floor, in blocks) a generator will build; a taller one is an error for the router to avoid. */
export const PIER_MAX = 20;

/** The kinds a generator exists for in this build. */
const BUILT: readonly BridgeKind[] = ['deck', 'pier'];

/** The architecture for a span of `span` columns, or null when none is built for it (a longer span is unroutable). */
export function chooseBridge(span: number): BridgeKind | null {
	for (const k of BUILT) if (span >= BRIDGE_SPANS[k][0] && span <= BRIDGE_SPANS[k][1]) return k;
	return null;
}

// ---- the frame and the cell collector --------------------------------------------------------------------------------

interface Frame {
	n: number;
	half: number;
	y: number[];
	ground: number[];
	floor: number[];
	at(i: number, o: number): Col;
}

function frameOf(kind: BridgeKind, run: BridgeRun, half: number): Frame | BridgeErr {
	const { cols, y, ground } = run;
	const n = cols.length;
	if (n < 2) return { err: 'bridge-too-short' };
	if (y.length !== n || ground.length !== n || (run.floor && run.floor.length !== n)) return { err: 'bridge-arrays' };
	const dx = cols[1].x - cols[0].x, dz = cols[1].z - cols[0].z;
	if (Math.abs(dx) + Math.abs(dz) !== 1) return { err: 'bridge-not-straight' };
	for (let i = 1; i < n; i++) if (cols[i].x - cols[i - 1].x !== dx || cols[i].z - cols[i - 1].z !== dz) return { err: 'bridge-not-straight' };
	const [lo, hi] = BRIDGE_SPANS[kind];
	if (n < lo || n > hi) return { err: `bridge-span: ${kind} is for ${lo}..${hi} columns, got ${n}` };
	for (let i = 0; i < n; i++) if (y[i] <= ground[i]) return { err: `bridge-below-ground at column ${i}` };
	// One block of rise per three columns: no two steps within three columns of each other.
	for (let i = 0; i < n; i++) for (let j = i + 1; j <= Math.min(n - 1, i + 3); j++) {
		if (Math.abs(y[j] - y[i]) > 1) return { err: `bridge-grade at column ${i}` };
	}
	const floor = run.floor ? run.floor.map((f, i) => Math.min(f, ground[i])) : ground.slice();
	const px = -dz, pz = dx;
	return { n, half, y, ground, floor, at: (i, o) => ({ x: cols[i].x + px * o, z: cols[i].z + pz * o }) };
}

interface Cell extends BridgeOp { i: number; o: number }

/** Collects the cells of a bridge: a later put on the same cell wins; terrain cells are skipped; the order is bottom up, then along the run. */
class Cells {
	private readonly cells = new Map<string, Cell>();
	constructor(private readonly f: Frame) {}
	put(i: number, o: number, y: number, b: string): void {
		if (i < 0 || i >= this.f.n || y <= this.f.floor[i]) return;
		const c = this.f.at(i, o);
		const cell: Cell = { x: c.x, y, z: c.z, b, i, o };
		if (y <= this.f.ground[i]) cell.over = 'water';
		this.cells.set(`${c.x},${y},${c.z}`, cell);
	}
	ops(): BridgeOp[] {
		return [...this.cells.values()]
			.sort((a, b) => a.y - b.y || a.i - b.i || a.o - b.o)
			.map((c): BridgeOp => c.over ? { x: c.x, y: c.y, z: c.z, b: c.b, over: c.over } : { x: c.x, y: c.y, z: c.z, b: c.b });
	}
}

/** The deck across the full width and a railing on both edge columns, along the whole run. */
function deckAndRails(f: Frame, st: BridgeStyle, c: Cells): void {
	for (let i = 0; i < f.n; i++) {
		for (let o = -f.half; o <= f.half; o++) c.put(i, o, f.y[i], st.deck);
		for (const s of [-1, 1]) c.put(i, s * f.half, f.y[i] + 1, st.rail);
	}
}

/** A lamp on each rail at column i: a post above the rail and the light on top (three cells above the deck). */
function lamps(f: Frame, st: BridgeStyle, c: Cells, i: number): void {
	for (const s of [-1, 1]) {
		c.put(i, s * f.half, f.y[i] + 2, st.post);
		c.put(i, s * f.half, f.y[i] + 3, st.light);
	}
}

/**
 * The m + 1 column indices of m equal bays across columns 0..n-1 (bay width nearest `width`, at least `minBays` bays),
 * mirror-symmetric: the edge k and the edge m - k are mirror images. An odd span (even n) has no centre column, so it
 * needs an odd bay count.
 */
export function bayEdges(n: number, width: number, minBays: number): number[] {
	const span = n - 1;
	let m = -1;
	for (let k = minBays; k <= span; k++) {
		if (span % 2 === 1 && k % 2 === 0) continue;
		if (m < 0 || Math.abs(span / k - width) < Math.abs(span / m - width)) m = k;
	}
	if (m < 0) m = Math.max(1, span);
	const pos = (k: number): number => 2 * k <= m ? Math.floor((2 * k * span + m) / (2 * m)) : span - Math.floor((2 * (m - k) * span + m) / (2 * m));
	return Array.from({ length: m + 1 }, (_, k) => pos(k));
}

/** The error for a leg taller than PIER_MAX at column i, or null. */
function tallLeg(f: Frame, cols: number[]): BridgeErr | null {
	for (const i of cols) if (f.y[i] - f.floor[i] - 1 > PIER_MAX) return { err: `pier-too-tall at column ${i}: ${f.y[i] - f.floor[i] - 1} blocks (max ${PIER_MAX})` };
	return null;
}

// ---- the generators --------------------------------------------------------------------------------------------------

function deckOps(f: Frame, st: BridgeStyle, c: Cells): void {
	deckAndRails(f, st, c);
}

/** Piers about every 6 columns: two legs (under the rails) down to the floor, a cross beam under the deck, a lamp on each rail above. */
function pierOps(f: Frame, st: BridgeStyle, c: Cells): BridgeErr | null {
	const piers = bayEdges(f.n, 6, 2).slice(1, -1);
	const tall = tallLeg(f, piers);
	if (tall) return tall;
	deckAndRails(f, st, c);
	for (const p of piers) {
		const top = f.y[p] - 1;
		for (const s of [-1, 1]) for (let y = f.floor[p] + 1; y <= top; y++) c.put(p, s * f.half, y, st.pier);
		if (top > f.floor[p]) for (let o = -f.half + 1; o <= f.half - 1; o++) c.put(p, o, top, st.pier);
		lamps(f, st, c, p);
	}
	return null;
}

/** The edits of a bridge of `kind` over `run`, bottom up, or an error (a shape the generator cannot build). Pure and deterministic. */
export function bridgeOps(kind: BridgeKind, run: BridgeRun, half: number, style: BridgeStyle): BridgeOp[] | BridgeErr {
	if (!BUILT.includes(kind)) return { err: `bridge-kind-not-built: ${kind}` };
	const f = frameOf(kind, run, half);
	if ('err' in f) return f;
	const c = new Cells(f);
	if (kind === 'deck') deckOps(f, style, c);
	else {
		const e = pierOps(f, style, c);
		if (e) return e;
	}
	return c.ops();
}

// ---- a text view, for the tests and for people --------------------------------------------------------------------------

/** Style names that are their own glyph keys: the preview tells the slots apart without caring which block they are. */
export const PREVIEW_STYLE: BridgeStyle = { deck: 'deck', rail: 'rail', pier: 'pier', arch: 'arch', cable: 'cable', tower: 'tower', post: 'post', light: 'light' };

/** How deep the sample lake is under the deck, per kind. */
const SAMPLE_DEPTH: Readonly<Record<BridgeKind, number>> = { deck: 3, pier: 8, arch: 12, suspension: 22 };

/** A sample run for the preview and the tests: `span` columns along +x from (100, 200), a flat deck at y 40 over a lake (water to y 39, bed below). */
export function sampleRun(kind: BridgeKind, span: number): BridgeRun {
	const cols: Col[] = Array.from({ length: span }, (_, i) => ({ x: 100 + i, z: 200 }));
	return { cols, y: cols.map(() => 40), ground: cols.map(() => 39), floor: cols.map(() => 39 - SAMPLE_DEPTH[kind]) };
}

const GLYPHS: ReadonlyArray<readonly [keyof BridgeStyle, string]> = [
	['light', '*'], ['tower', 'T'], ['cable', 'c'], ['arch', 'A'], ['pier', 'H'], ['post', '|'], ['rail', '#'], ['deck', '='],
];

/**
 * A side view of the sample bridge, top row first: `=` deck, `#` rail, `H` pier, `A` arch, `T` tower, `c` cable,
 * `|` lamp post, `*` light, `~` water, `:` the bed. Columns run left to right; where several offsets share a cell the
 * first glyph in the priority light, tower, cable, arch, pier, post, rail, deck wins.
 */
export function previewBridge(kind: BridgeKind, span: number, half = 2): string {
	const run = sampleRun(kind, span);
	const ops = bridgeOps(kind, run, half, PREVIEW_STYLE);
	if ('err' in ops) return `error: ${ops.err}`;
	const glyphOf = new Map<string, string>(GLYPHS.map(([slot, g]) => [PREVIEW_STYLE[slot], g]));
	const rank = new Map<string, number>(GLYPHS.map(([slot], r) => [PREVIEW_STYLE[slot], r]));
	const best = new Map<string, string>();
	let top = 0;
	for (const op of ops) {
		const i = op.x - run.cols[0].x;
		const k = `${i},${op.y}`;
		const have = best.get(k);
		if (have === undefined || rank.get(op.b!)! < rank.get(have)!) best.set(k, op.b!);
		top = Math.max(top, op.y);
	}
	const bed = run.floor![0];
	const rows: string[] = [];
	for (let y = top; y >= bed; y--) {
		let row = '';
		for (let i = 0; i < span; i++) {
			const b = best.get(`${i},${y}`);
			row += b ? glyphOf.get(b)! : y <= run.floor![i] ? ':' : y <= run.ground[i] ? '~' : ' ';
		}
		rows.push(row.replace(/\s+$/, ''));
	}
	return rows.join('\n');
}
```

- [ ] **Step 5: run green, typecheck, lint.**
  `npx vitest run test/build/bridges.test.ts` expect `Tests  321 passed (321)` (this needs R2 merged: the last `describe` reads the style slots; before R2 it is the only failure and a type error);
  `npx tsc --noEmit` (clean); `npx eslint src/build/library/bridges.ts test/build/bridges.test.ts test/build/bridge-helpers.ts` (clean).

- [ ] **Step 6: instrument check (mutants).** Each of these must print `RED` against `bridges.test.ts` (the command names `bridges-big.test.ts` as well: it does not exist until wave 2 and vitest ignores a filter that matches no file, so the same command works in both waves, and after R4 moved the `chooseBridge` edge test there, M20 is only RED when both files run); the named test is the first that dies. Two mutants are deliberately absent because they are equivalent in wave 1: duplicate cells (`Math.random()` in the cell key) and terrain cells not skipped; nothing in `deck` or `pier` ever writes the same cell twice or below the floor. They are killed in wave 2 (R4 steps), where towers overwrite the deck edge and arch rings meet the ground.

<!-- file: $SCRATCH/p4muts.py -->
```python
import os, sys; sys.path.insert(0, os.environ['SCRATCH'])
from mut import run
M = [
 ('M1-rail-one-side', "for (const s of [-1, 1]) c.put(i, s * f.half, f.y[i] + 1, st.rail);", "for (const s of [1]) c.put(i, s * f.half, f.y[i] + 1, st.rail);"),
 ('M2-deck-narrow', "o <= f.half; o++) c.put(i, o, f.y[i], st.deck)", "o < f.half; o++) c.put(i, o, f.y[i], st.deck)"),
 ('M3-leg-base', "let y = f.floor[p] + 1;", "let y = f.floor[p] + 2;"),
 ('M4-no-over', "if (y <= this.f.ground[i]) cell.over = 'water';", ""),
 ('M5-rail-outside', "c.put(i, s * f.half, f.y[i] + 1, st.rail);", "c.put(i, s * (f.half + 1), f.y[i] + 1, st.rail);"),
 ('M6-cap-21', "PIER_MAX = 20", "PIER_MAX = 21"),
 ('M7-grade-loose', "Math.abs(y[j] - y[i]) > 1", "Math.abs(y[j] - y[i]) > 2"),
 ('M8-no-lamps', "\t\tlamps(f, st, c, p);\n", ""),
 ('M9-round-asym', "Math.floor((2 * k * span + m) / (2 * m)) : span - Math.floor((2 * (m - k) * span + m) / (2 * m))", "Math.round(k * span / m) : Math.round(k * span / m)"),
 ('M10-spacing-12', "bayEdges(f.n, 6, 2).slice(1, -1)", "bayEdges(f.n, 12, 2).slice(1, -1)"),
 ('M11-span-unchecked', "if (n < lo || n > hi)", "if (false)"),
 ('M12-profile-ignored', "c.put(i, o, f.y[i], st.deck)", "c.put(i, o, f.y[0], st.deck)"),
 ('M13-no-beam', "if (top > f.floor[p]) for", "if (false) for"),
 ('M14-lamp-one-side', "\tfor (const s of [-1, 1]) {\n\t\tc.put(i, s * f.half, f.y[i] + 2, st.post);", "\tfor (const s of [1]) {\n\t\tc.put(i, s * f.half, f.y[i] + 2, st.post);"),
 ('M15-order', "a.y - b.y || a.i - b.i || a.o - b.o", "a.i - b.i || a.o - b.o || a.y - b.y"),
 ('M16-perp-wrong', "const px = -dz, pz = dx;", "const px = dx, pz = dz;"),
 ('M17-deck-at-ground', "if (y[i] <= ground[i]) return", "if (y[i] < ground[i]) return"),
 ('M22-over-boundary', "if (y <= this.f.ground[i]) cell.over = 'water';", "if (y < this.f.ground[i]) cell.over = 'water';"),
 ('M20-choose-edge', "span <= BRIDGE_SPANS[k][1]", "span < BRIDGE_SPANS[k][1]"),
 ('M21-tall-unchecked', "const tall = tallLeg(f, piers);", "const tall = null as BridgeErr | null;"),
]
run(M, 'src/build/library/bridges.ts', 'test/build/bridges.test.ts test/build/bridges-big.test.ts')
```
  Run from `bots/`: `cp src/build/library/bridges.ts $SCRATCH/bridges.ts.bak; SCRATCH=$SCRATCH python3 $SCRATCH/p4muts.py; diff $SCRATCH/bridges.ts.bak src/build/library/bridges.ts` (diff empty). Expected (20 lines, all `RED`):
```
RED   M1-rail-one-side: 75 failed | 246 passed (321) :: deck 2 x+: railings on both edges along the whole run, nowhere else | deck 2 x+: the look is symmetric along and across the run
RED   M2-deck-narrow: 75 failed | 246 passed (321) :: deck 2 x+: the deck is continuous, full width, at the profile | deck 2 x+: the look is symmetric along and across the run
RED   M3-leg-base: 15 failed | 306 passed (321) :: pier 9 x+: every leg is solid from its column's floor to the deck, with a cross beam | pier 9 x-: every leg is solid from its column's floor to the deck, with a cross beam
RED   M4-no-over: 33 failed | 288 passed (321) :: pier 9 x+: ops only on air or water, and exactly the water ones are marked | pier 9 x-: ops only on air or water, and exactly the water ones are marked
RED   M5-rail-outside: 75 failed | 246 passed (321) :: deck 2 x+: railings on both edges along the whole run, nowhere else | deck 2 x+: nothing outside the run's footprint box or wider than half
RED   M6-cap-21: 1 failed | 320 passed (321) :: a leg of 20 blocks builds, one more is an error
RED   M7-grade-loose: 1 failed | 320 passed (321) :: a step of 2, or two steps within three columns, is an error
RED   M8-no-lamps: 24 failed | 297 passed (321) :: pier 9 x+: uses exactly its slots | pier 9 x-: uses exactly its slots
RED   M9-round-asym: 2 failed | 319 passed (321) :: piers stand 4 to 7 columns apart (the mirrored layout nearest 6), never at the ends, at le | is mirror-symmetric, starts at 0, ends at n-1, and never has a bay wider than 1.7x the tar
RED   M10-spacing-12: 3 failed | 318 passed (321) :: piers stand 4 to 7 columns apart (the mirrored layout nearest 6), never at the ends, at le | the real counts
RED   M11-span-unchecked: 1 failed | 320 passed (321) :: a span outside the kind is an error
RED   M12-profile-ignored: 1 failed | 320 passed (321) :: a climb of one block every 4 columns is built at the profile
RED   M13-no-beam: 13 failed | 308 passed (321) :: pier 9 x+: every leg is solid from its column's floor to the deck, with a cross beam | pier 9 x-: every leg is solid from its column's floor to the deck, with a cross beam
RED   M14-lamp-one-side: 23 failed | 298 passed (321) :: pier 9 x+: the look is symmetric along and across the run | pier 9 x-: the look is symmetric along and across the run
RED   M15-order: 36 failed | 285 passed (321) :: deck 2 x+: deterministic, no duplicate cell, bottom up | deck 2 x-: deterministic, no duplicate cell, bottom up
RED   M16-perp-wrong: 163 failed | 158 passed (321) :: deck 2 x+: the deck is continuous, full width, at the profile | deck 2 x+: railings on both edges along the whole run, nowhere else
RED   M17-deck-at-ground: 1 failed | 320 passed (321) :: a deck at or below the ground under it is an error
RED   M22-over-boundary: 33 failed | 288 passed (321) :: pier 9 x+: ops only on air or water, and exactly the water ones are marked | pier 9 x-: ops only on air or water, and exactly the water ones are marked
RED   M20-choose-edge: 1 failed | 320 passed (321) :: picks deck up to 8, pier 9..24, and nothing else in this wave
RED   M21-tall-unchecked: 1 failed | 320 passed (321) :: a leg of 20 blocks builds, one more is an error
```
  **Red on**, one line each, in the order above: a rail on one side only (M1); the deck one offset narrow (M2); a leg starting one above the floor (M3); no `over: 'water'` marks (M4); rails outside `half` (M5); the leg cap 21 (M6); a grade check loosened to 2 (M7); no lamps (M8); asymmetric rounding of pier positions (M9); piers 12 apart instead of 6 (M10); the span range unchecked (M11); the profile ignored (deck at `y[0]`) (M12); no cross beam (M13); a lamp on one side (M14); an order that is not bottom up (M15); the perpendicular wrong (offsets along the run) (M16); a deck allowed at the ground height (M17); the `over` boundary off by one (M22); a range edge of `chooseBridge` off by one (M20); the cap check removed (M21).

- [ ] **Step 7: print the pictures** (they are the goldens in the test; a person should look at them once). Save the next block as `bots/test/build/zz-preview.test.ts`, run `npx vitest run test/build/zz-preview.test.ts`, read `$SCRATCH/preview.txt`, and **delete the file** (`rm test/build/zz-preview.test.ts`); it is not part of the commit.

<!-- file: bots/test/build/zz-preview.test.ts -->
```ts
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { previewBridge } from '../../src/build/library/bridges.js';

it('preview', () => {
	let out = '';
	for (const [k, n] of [['deck', 8], ['pier', 12], ['pier', 24]] as const) out += `${k} ${n}\n${previewBridge(k, n)}\n\n`;
	writeFileSync(`${process.env.SCRATCH}/preview.txt`, out);
});
```
  Run it as `SCRATCH=$SCRATCH npx vitest run test/build/zz-preview.test.ts`. The `pier 24` view is:
```
     *   *    *   *
     |   |    |   |
########################
========================
~~~~~H~~~H~~~~H~~~H~~~~~
~~~~~H~~~H~~~~H~~~H~~~~~
~~~~~H~~~H~~~~H~~~H~~~~~
~~~~~H~~~H~~~~H~~~H~~~~~
~~~~~H~~~H~~~~H~~~H~~~~~
~~~~~H~~~H~~~~H~~~H~~~~~
~~~~~H~~~H~~~~H~~~H~~~~~
~~~~~H~~~H~~~~H~~~H~~~~~
::::::::::::::::::::::::
```
  (`=` deck, `#` rail, `H` pier leg and beam, `*` light, `|` lamp post, `~` water, `:` the bed. Rails and legs are drawn by projection, so the beam and the second leg hide behind the first.)

- [ ] **Step 8: whole-directory run.** `npx vitest run test/build` expect 23 files, 182 + 5 (styles) + 321 = 508 tests passing (`bridges-big.test.ts` does not exist yet).

### Phase 1 commit (integrator)

Stage explicit paths only, never `git add -A`:

```
git add bots/src/build/library/styles.data.ts bots/src/build/library/registry.ts bots/src/build/library/bridges.ts \
        bots/test/build/bridge-styles.test.ts bots/test/build/bridge-helpers.ts bots/test/build/bridges.test.ts
git commit -m "feat(roads): bridge style slots, RoadStyle, and the deck and pier bridge generators" -- \
        bots/src/build/library/styles.data.ts bots/src/build/library/registry.ts bots/src/build/library/bridges.ts \
        bots/test/build/bridge-styles.test.ts bots/test/build/bridge-helpers.ts bots/test/build/bridges.test.ts
```
(with the two trailers from the header). `zz-preview.test.ts` is never staged. The lane is R2 and P4 together because `bridges.test.ts` reads the style slots; they touch disjoint source files, so two commits (R2's three paths, then P4's three) work too if R2 goes first.

---

## Wave 2, Task R4: `arch` and `suspension` (same file as P4)

**Files:**
- Modify: `bots/src/build/library/bridges.ts` (the edit script below)
- Modify: `bots/test/build/bridges.test.ts` (wave-1 stand-ins removed: the old `chooseBridge` test and "not built yet")
- Create: `bots/test/build/bridges-big.test.ts`

**Interfaces added (exact):**
```ts
export const TOWER_BASE_MAX = 40;
// chooseBridge now: deck 1..8, pier 9..24, arch 25..60, suspension 61..160, else null.
// bridgeOps('arch' | 'suspension', ...) now builds; its error strings are the same set (a tower foot over 40 is "pier-too-tall ...").
```
What they build (width 5 shown; `half` 1 works too):
- **`arch`** (25..60): `bayEdges(n, 12, 2)` gives the pier edges (both ends included). Each interior pier is 3 columns thick (`e-1..e+1`), each end abutment 2 columns; every pier is two legs of the `arch` block under the rails from `floor+1` to `y-1` plus a cross beam under the deck, and interior piers carry a lamp on each rail. Each bay between piers is a barrel vault of one block: a half-ellipse as high as the room under the deck allows (`rise = min(half the opening, ymin - 3 - gmax)`, 0 when the deck is barely above the water, giving a flat slab), whose crown touches the deck's underside at the bay's lowest deck column; the ring is one connected curve (each column's cells run up to the higher neighbour's) and runs one column into each pier as a springer; the outer edges are filled up to the deck (spandrel walls) and the middle is left hollow. Cells inside the bed are skipped, so an arch in a shallow valley meets the ground.
- **`suspension`** (61..160): towers 2 columns thick a seventh of the way in from each end (`tA = max(3, round(0.14 n))`, mirrored), two legs each under the rails from `floor+1` up to `y + H` with `H = clamp(round(n / 8), 8, 22)`, joined by beams across the inner offsets at the top and at 45 percent of `H` below it (above head height); a main cable over each rail, one block above the tower tops, hanging in a parabola to `max(y) + 3` at the middle; shorter cables from each tower top down to one above the rail at each deck end; hangers of the cable block every 4 columns from the deck rail up to the cable; a lamp on each rail two columns before each tower; the deck follows `y` (flat when the profile is). Where a tower leg stands it replaces the deck and rail cell (8 cells).

- [ ] **Step 1: write the new tests first.** Add `bridges-big.test.ts`. It calls `defineShapeTests` for the two kinds and adds the kind-specific tests: arch piers reach each column's floor on flat, sloped and little-room decks; each bay is one connected arch whose crown touches the deck, whose opening is clear and stands clear of the water, with springers, spandrel walls and a hollow middle; a shallow slab; dry ground (flat and V-shaped valley) edits air only; the leg cap; towers in exactly four mirrored columns with legs to the floor, equal tops and beams; one connected cable per side from deck end to deck end over both towers, sagging to three above the deck at the middle and never below the rail; hangers every 4; lamps; tower height `n/8`; the tower cap; real counts; the two goldens; every style of every family draws only its own blocks; width 3.

<!-- file: bots/test/build/bridges-big.test.ts -->
```ts
import { describe, expect, it } from 'vitest';
import { PIER_MAX, TOWER_BASE_MAX, bayEdges, bridgeOps, chooseBridge, previewBridge, sampleRun, type BridgeRun } from '../../src/build/library/bridges.js';
import { STYLE_FAMILIES } from '../../src/build/library/styles.data.js';
import { HALF, ORIENTS, STYLE, build, columnsOf, defineNarrowTest, defineShapeTests, expectOnlyAirOrWater, makeRun, type Tuple } from './bridge-helpers.js';

defineShapeTests({ kind: 'arch', spans: [25, 26, 31, 36, 49, 60], slots: ['deck', 'rail', 'arch', 'post', 'light'], wet: true });
defineShapeTests({ kind: 'suspension', spans: [61, 62, 72, 100, 160], slots: ['deck', 'rail', 'tower', 'cable', 'post', 'light'], wet: true });
describe('arch, narrow', () => defineNarrowTest('arch', 40));
describe('suspension, narrow', () => defineNarrowTest('suspension', 90));

/** What previewBridge draws for the two big kinds (`A` arch, `T` tower, `c` cable, `=` deck, `#` rail, `H`/`~`/`:` as in the small ones). */
const GOLDEN = {
	arch36: [
		'            *          *',
		'            |          |',
		'####################################',
		'====================================',
		'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
		'AAAA     AAAAAAA    AAAAAAA     AAAA',
		'AAA       AAAA        AAAA       AAA',
		'AA         AAA        AAA         AA',
		'AA         AAA        AAA         AA',
		'AA         AAA        AAA         AA',
		'AA         AAA        AAA         AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'::::::::::::::::::::::::::::::::::::',
	].join('\n'),
	suspension72: [
		'          cc                                                cc',
		'         cTTcc                                            ccTTc',
		'       cccTT ccc                                        ccc TTccc',
		'      cc  TT   cccc                                  cccc   TT  cc',
		'     cc   TT   c  ccc                              ccc  c   TT   cc',
		'    cc    TT   c   cccccc                      cccccc   c   TT    cc',
		'  ccc     TT   c   c   cccccc              cccccc   c   c   TT     ccc',
		' cc c   * TT   c   c   c   cccccccccccccccccc   c   c   c   TT *   c cc',
		'cc  c   | TT   c   c   c   c   c   cc   c   c   c   c   c   TT |   c  cc',
		'##########TT################################################TT##########',
		'==========TT================================================TT==========',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::',
	].join('\n'),
};
const COUNTS = { arch25: 588, arch36: 840, arch60: 1388, susp61: 927, susp100: 1452, susp160: 2412 };

/** The leg columns of an arch's piers (two at each end, three at an interior pier), per bay edge. */
function archPiers(n: number): Array<{ edge: number; cols: number[] }> {
	const last = n - 1;
	return bayEdges(n, 12, 2).map((e) => {
		const [a, b] = e === 0 ? [0, 1] : e === last ? [last - 1, last] : [e - 1, e + 1];
		return { edge: e, cols: Array.from({ length: b - a + 1 }, (_, k) => a + k) };
	});
}

describe('chooseBridge, all four kinds', () => {
	// Red on: a range edge moved by one for any kind, a kind swapped, or the old wave-1 table (arch and suspension null).
	it('deck up to 8, pier 9..24, arch 25..60, suspension 61..160, nothing beyond', () => {
		expect([1, 4, 8, 9, 16, 24, 25, 40, 60, 61, 100, 160].map(chooseBridge)).toEqual(
			['deck', 'deck', 'deck', 'pier', 'pier', 'pier', 'arch', 'arch', 'arch', 'suspension', 'suspension', 'suspension']);
		expect([0, -1, 161, 1000].map(chooseBridge)).toEqual([null, null, null, null]);
	});
});

describe('arch', () => {
	/** A sloped deck (one block up every 4 columns) over an uneven bed, the water following the deck down 8. */
	const sloped = (n: number): BridgeRun => {
		const base = sampleRun('arch', n);
		const y = base.y.map((_, i) => 40 + Math.floor(i / 4));
		return { ...base, y, ground: y.map((v) => v - 8), floor: y.map((v, i) => v - 8 - 6 - ((i * 5) % 3)) };
	};
	/** The water only 4 below the deck: little room, so a lower, flatter arch. */
	const low = (n: number): BridgeRun => {
		const base = sampleRun('arch', n);
		return { ...base, ground: base.y.map((v) => v - 4), floor: base.y.map((v) => v - 12) };
	};
	for (const n of [25, 36, 60]) for (const o of ORIENTS) {
		for (const [label, mk] of [
			['flat', (m: number, orient: typeof o) => makeRun('arch', m, orient)],
			['sloped', (m: number, orient: typeof o) => makeRun('arch', m, orient, sloped(m))],
			['low', (m: number, orient: typeof o) => makeRun('arch', m, orient, low(m))],
		] as const) {
			const run = mk(n, o);
			const { ops, tuples, at } = build('arch', run);
			const at0 = (i: number) => tuples.filter((t) => t.i === i && t.o === 0 && t.b === STYLE.arch).map((t) => t.y).sort((a, b) => a - b);

			// Red on: a pier leg that starts above its column's floor (`floor + 1` -> `floor + 2`), stops short of the deck, a missing cross beam or lamp.
			it(`arch ${n} ${o} ${label}: every pier leg is solid from its floor to the deck, with a beam on top and a lamp on each interior pier`, () => {
				for (const { edge, cols } of archPiers(n)) {
					for (const i of cols) {
						for (const s of [-1, 1]) for (let y = run.floor![i] + 1; y <= run.y[i] - 1; y++) expect(at.get(`${i},${s * HALF},${y}`)?.b, `pier ${edge} col ${i} leg ${s} y ${y}`).toBe(STYLE.arch);
						for (let k = -HALF + 1; k <= HALF - 1; k++) expect(at.get(`${i},${k},${run.y[i] - 1}`)?.b).toBe(STYLE.arch);
					}
					if (edge !== 0 && edge !== n - 1) for (const s of [-1, 1]) expect(at.get(`${edge},${s * HALF},${run.y[edge] + 3}`)?.b).toBe(STYLE.light);
				}
			});

			// Red on: a ring that is not one connected curve (the `max(r, neighbours)` joint removed), a crown that stops short of the deck or pokes through it, an opening that is not clear.
			it(`arch ${n} ${o} ${label}: each bay is one connected arch, its crown touches the deck, the opening under it is clear`, () => {
				const piers = archPiers(n);
				for (let k = 0; k + 1 < piers.length; k++) {
					const ra = piers[k].cols[piers[k].cols.length - 1] + 1, rb = piers[k + 1].cols[0] - 1;
					let ymin = Infinity, crown = -Infinity;
					for (let i = ra; i <= rb; i++) {
						ymin = Math.min(ymin, run.y[i]);
						const ring = at0(i);
						expect(ring.length, `bay ${k} col ${i} has a ring`).toBeGreaterThan(0);
						expect(ring[ring.length - 1] - ring[0], `bay ${k} col ${i} ring is contiguous`).toBe(ring.length - 1);
						expect(ring[0], `bay ${k} col ${i}: the arch stands clear of the water`).toBeGreaterThanOrEqual(run.ground[i] + 2);
						crown = Math.max(crown, ring[ring.length - 1]);
						expect(ring[ring.length - 1], `bay ${k} col ${i} stays under the deck`).toBeLessThanOrEqual(run.y[i] - 1);
						// Clear opening: nothing at the centre line between the ground and the ring.
						for (let y = run.ground[i] + 1; y < ring[0]; y++) expect(at.has(`${i},0,${y}`), `bay ${k} col ${i} y ${y} must be open`).toBe(false);
						if (i > ra) {
							const prev = at0(i - 1);
							expect(Math.max(prev[0], ring[0]) <= Math.min(prev[prev.length - 1], ring[ring.length - 1]), `bay ${k} cols ${i - 1}/${i} share a face`).toBe(true);
						}
					}
					expect(crown, `bay ${k} crown touches the deck`).toBe(ymin - 1);
					// The springers: the ring runs one column into each pier, at the height of the first and last column, across the full width.
					for (const [pc, ic] of [[ra - 1, ra], [rb + 1, rb]]) for (let o = -HALF; o <= HALF; o++) expect(at.get(`${pc},${o},${at0(ic)[0]}`)?.b, `bay ${k} springer ${pc},${o}`).toBe(STYLE.arch);
					// The crown is at the middle of the bay, not a corner.
					const mid = Math.floor((ra + rb) / 2);
					expect(at0(mid)[at0(mid).length - 1], `bay ${k} middle`).toBe(crown);
					// Spandrel walls on both edges, hollow in the middle above the ring.
					for (let i = ra; i <= rb; i++) {
						const top = at0(i)[at0(i).length - 1];
						for (let y = top + 1; y <= run.y[i] - 1; y++) {
							for (const s of [-1, 1]) expect(at.get(`${i},${s * HALF},${y}`)?.b, `bay ${k} col ${i} spandrel y ${y}`).toBe(STYLE.arch);
							expect(at.has(`${i},0,${y}`), `bay ${k} col ${i} hollow y ${y}`).toBe(false);
						}
					}
				}
				expectOnlyAirOrWater(run, ops, `arch ${n} ${o} ${label}`);
			});
		}
	}

	// Red on: the arch ignoring how little room there is (a fixed rise): it would build rings into the water, or into terrain.
	it('with the deck only one block above the water it degrades to a flat slab and still touches air and water only', () => {
		for (const n of [25, 40]) {
			const base = sampleRun('pier', n);
			const run: BridgeRun = { ...base, floor: base.floor!.map((f) => f - 2) };
			const ops = bridgeOps('arch', run, HALF, STYLE) as never as Array<{ x: number; y: number; z: number; over?: string }>;
			expect(Array.isArray(ops)).toBe(true);
			expectOnlyAirOrWater(run, ops as never, `shallow arch ${n}`);
		}
	});

	// Red on: terrain cells not skipped (the `y <= floor[i]` check removed): on dry ground one block under the deck the slab's cells would land inside the ground.
	it('over dry ground (flat, and a V-shaped valley) the arch meets the ground and edits only air', () => {
		for (const n of [25, 36]) for (const o of ORIENTS) for (const shape of ['flat', 'valley'] as const) {
			const base = sampleRun('pier', n);
			const g = base.y.map((_, i) => 39 - (shape === 'flat' ? 0 : Math.min(i, n - 1 - i, 6)));
			const run = makeRun('arch', n, o, { ...base, ground: g, floor: g });
			const { ops } = build('arch', run);
			expectOnlyAirOrWater(run, ops, `dry ${shape} ${n} ${o}`);
			expect(ops.some((op) => op.over)).toBe(false);
			expect(ops.length).toBeGreaterThan(100);
		}
	});

	// Red on: the leg cap missing, set to 21, or applied to the piers only and not the abutments.
	it(`a leg of ${PIER_MAX} blocks builds, one more is an error`, () => {
		const deep = (extra: number): BridgeRun => {
			const base = sampleRun('arch', 36);
			return { ...base, floor: base.y.map((y) => y - 1 - 20 - extra), ground: base.y.map((y) => y - 8) };
		};
		expect(PIER_MAX).toBe(20);
		expect(Array.isArray(bridgeOps('arch', deep(0), HALF, STYLE))).toBe(true);
		expect(bridgeOps('arch', deep(1), HALF, STYLE)).toMatchObject({ err: expect.stringMatching(/^pier-too-tall/) });
	});

	// Red on: any change of the shape or the amount built; the spec's estimate (900 at width 5) must stay within 25% at a typical 36 columns.
	it('the real counts at width 5', () => {
		const count = (n: number) => (bridgeOps('arch', makeRun('arch', n), HALF, STYLE) as unknown[]).length;
		expect([count(25), count(36), count(60)]).toEqual([COUNTS.arch25, COUNTS.arch36, COUNTS.arch60]);
		expect(count(36)).toBeGreaterThan(900 * 0.75);
		expect(count(36)).toBeLessThan(900 * 1.25);
	});

	// Red on: any change of shape.
	it('preview, 36 columns', () => {
		expect(previewBridge('arch', 36)).toBe(GOLDEN.arch36);
	});
});

describe('suspension', () => {
	const lift = (t: Tuple[], i: number, o: number, b: string) => t.filter((x) => x.i === i && x.o === o && x.b === b).map((x) => x.y).sort((a, c) => a - c);
	const towerCols = (n: number) => {
		const tA = Math.max(3, Math.round(n * 0.14));
		return { tA, tB: n - 2 - tA, H: Math.min(22, Math.max(8, Math.round(n / 8))) };
	};
	for (const n of [61, 72, 100, 160]) for (const o of ORIENTS) {
		const run = makeRun('suspension', n, o);
		const { tuples, at } = build('suspension', run);
		const { tA, tB, H } = towerCols(n);

		// Red on: a tower missing or in the wrong column, a leg that does not reach the floor, not the same height at both ends, a missing top beam, or the tower height not growing with the span.
		it(`suspension ${n} ${o}: two towers, legs from the floor to the same top, joined by beams`, () => {
			expect(columnsOf(tuples, STYLE.tower)).toEqual([tA, tA + 1, tB, tB + 1]);
			const top = run.y[0] + H;
			for (const i of [tA, tA + 1, tB, tB + 1]) {
				for (const s of [-1, 1]) for (let y = run.floor![i] + 1; y <= top; y++) expect(at.get(`${i},${s * HALF},${y}`)?.b, `tower col ${i} leg ${s} y ${y}`).toBe(STYLE.tower);
				expect(at.has(`${i},${HALF},${top + 1}`), 'the cable rides above the tower, not inside it').toBe(true);
				for (let k = -HALF + 1; k <= HALF - 1; k++) expect(at.get(`${i},${k},${top}`)?.b, `beam ${i},${k}`).toBe(STYLE.tower);
				expect(lift(tuples, i, 0, STYLE.tower).length, 'two beams per tower column').toBe(2);
			}
		});

		// Red on: a broken cable (a missing fill cell), a cable that does not reach the deck ends or the centre, cable cells in or under the deck, a cable on one side only.
		it(`suspension ${n} ${o}: one connected cable per side from deck end to deck end over both towers, sagging to the middle`, () => {
			for (const s of [-1, 1]) {
				const cells = new Set(tuples.filter((t) => t.o === s * HALF && (t.b === STYLE.cable || t.b === STYLE.tower)).map((t) => `${t.i},${t.y}`));
				const seen = new Set<string>();
				const q = [`0,${run.y[0] + 2}`];
				expect(cells.has(q[0]), 'the cable starts one above the rail at the first column').toBe(true);
				while (q.length) {
					const k = q.pop()!;
					if (seen.has(k) || !cells.has(k)) continue;
					seen.add(k);
					const [i, y] = k.split(',').map(Number);
					q.push(`${i + 1},${y}`, `${i - 1},${y}`, `${i},${y + 1}`, `${i},${y - 1}`);
				}
				expect(seen.has(`${n - 1},${run.y[n - 1] + 2}`), `side ${s}: the strand reaches the far end`).toBe(true);
				expect(cells.size, `side ${s}: nothing of the cable is detached`).toBe(seen.size);
			}
			const cables = tuples.filter((t) => t.b === STYLE.cable);
			for (const t of cables) expect(t.y, 'cable stays above the rail').toBeGreaterThanOrEqual(run.y[t.i] + 2);
			const mid = Math.floor((n - 1) / 2);
			const lowest = Math.max(...lift(tuples, mid, HALF, STYLE.cable));
			expect(lowest, 'the cable itself sags to three above the deck at the middle').toBe(run.y[mid] + 3);
			expect(Math.max(...cables.map((t) => t.y)), 'and rises one above the tower tops').toBe(run.y[0] + H + 1);
		});

		// Red on: hangers missing, not every 4 columns from each tower, not reaching the deck rail or the cable, or on one side.
		it(`suspension ${n} ${o}: hangers every 4 columns from the deck rail up to the cable`, () => {
			let hangers = 0;
			for (let i = tA + 2; i < tB; i++) {
				const dd = Math.min(i - (tA + 1), tB - i);
				if (dd % 4 !== 0) continue;
				hangers++;
				for (const s of [-1, 1]) {
					const ys = lift(tuples, i, s * HALF, STYLE.cable);
					expect(ys[0], `col ${i} hangs from the rail`).toBe(run.y[i] + 2);
					expect(ys[ys.length - 1] - ys[0], `col ${i} is one strand`).toBe(ys.length - 1);
				}
			}
			expect(hangers).toBeGreaterThanOrEqual(Math.floor((tB - tA - 1) / 8));
		});

		// Red on: a lamp missing from either approach or only on one side.
		it(`suspension ${n} ${o}: a lamp each side at both approaches`, () => {
			for (const i of [tA - 2, n - 1 - (tA - 2)]) for (const s of [-1, 1]) {
				expect(at.get(`${i},${s * HALF},${run.y[i] + 2}`)?.b).toBe(STYLE.post);
				expect(at.get(`${i},${s * HALF},${run.y[i] + 3}`)?.b).toBe(STYLE.light);
			}
		});
	}

	// Red on: the tower height not scaling with the span (8 at 61 up to 20 at 160), or leaving the 8..22 range.
	it('towers rise n / 8 above the deck, between 8 and 22', () => {
		const top = (n: number) => Math.max(...build('suspension', makeRun('suspension', n)).tuples.filter((t) => t.b === STYLE.tower).map((t) => t.y)) - 40;
		expect([61, 100, 160].map(top)).toEqual([8, 13, 20]);
	});

	// Red on: the tower cap missing or 41, an err with no message prefix.
	it(`a tower foot of ${TOWER_BASE_MAX} blocks builds, one more is an error`, () => {
		const deep = (extra: number): BridgeRun => {
			const base = sampleRun('suspension', 80);
			return { ...base, floor: base.y.map((y) => y - 1 - TOWER_BASE_MAX - extra), ground: base.y.map((y) => y - 9) };
		};
		expect(TOWER_BASE_MAX).toBe(40);
		expect(Array.isArray(bridgeOps('suspension', deep(0), HALF, STYLE))).toBe(true);
		expect(bridgeOps('suspension', deep(1), HALF, STYLE)).toMatchObject({ err: expect.stringMatching(/^pier-too-tall/) });
	});

	// Red on: any change of what is built; the spec's estimate (2,000 at width 5) holds within a quarter at a long span.
	it('the real counts at width 5', () => {
		const count = (n: number) => (bridgeOps('suspension', makeRun('suspension', n), HALF, STYLE) as unknown[]).length;
		expect([count(61), count(100), count(160)]).toEqual([COUNTS.susp61, COUNTS.susp100, COUNTS.susp160]);
		expect(count(160)).toBeGreaterThan(2000 * 0.75);
		expect(count(160)).toBeLessThan(2000 * 1.25);
	});

	// Red on: any change of shape.
	it('preview, 72 columns', () => {
		expect(previewBridge('suspension', 72)).toBe(GOLDEN.suspension72);
	});
});

describe('every style family can draw the big bridges', () => {
	// Red on: a generator reading a slot that a family's styles do not fill (cable, tower, arch), or drawing a block that is not one of the style's slots.
	it('arch and suspension: only blocks of the style, in every style of every family', () => {
		for (const [family, set] of Object.entries(STYLE_FAMILIES)) for (const style of set) {
			const own = new Set([style.deck, style.rail, style.pier, style.arch, style.cable, style.tower, style.post, style.light]);
			for (const [kind, n] of [['arch', 36], ['suspension', 72]] as const) {
				const ops = bridgeOps(kind, makeRun(kind, n), HALF, style);
				expect(Array.isArray(ops), `${family}/${style.name} ${kind}`).toBe(true);
				for (const op of ops as Array<{ b: string | null }>) expect(own.has(op.b!), `${family}/${style.name} ${kind}: ${op.b}`).toBe(true);
			}
		}
	});
});
```

- [ ] **Step 2: update the wave-1 test file.** The old `chooseBridge` block asserted that spans above 24 are null, and "arch and suspension are not built yet" asserted `bridge-kind-not-built`; both are now wrong. Save as `$SCRATCH/r4_test_edit.py` and run `python3 $SCRATCH/r4_test_edit.py bots/test/build/bridges.test.ts`.

<!-- file: $SCRATCH/r4_test_edit.py -->
```python
# usage: python3 r4_test_edit.py bots/test/build/bridges.test.ts   (wave 2: arch and suspension now exist)
import sys
p = sys.argv[1]
s = open(p).read()
def cut(start, end, keep_end=True):
    global s
    a = s.index(start); b = s.index(end, a)
    s = s[:a] + s[b:]
cut("describe('chooseBridge', () => {", "defineShapeTests({ kind: 'deck'")
cut("\t\t// Red on: a kind with no generator returning ops", "\t});\n\n\tdescribe('bayEdges'")
old = "import { PIER_MAX, bayEdges, bridgeOps, chooseBridge, previewBridge,"
assert old in s
s = s.replace(old, "import { PIER_MAX, bayEdges, bridgeOps, previewBridge,")
open(p, 'w').write(s)
```

- [ ] **Step 3: run red.** `npx vitest run test/build/bridges.test.ts test/build/bridges-big.test.ts`
  Expected: `Test Files  1 failed | 1 passed (2)`, `Tests  319 passed (319)`: `bridges-big.test.ts` fails to load (`Error: bridgeOps arch: bridge-kind-not-built: arch`, thrown while it collects its tests); `bridges.test.ts` still passes (its two wave-1 stand-ins are gone).

- [ ] **Step 4: implement.** Save as `$SCRATCH/r4.py` and run `python3 $SCRATCH/r4.py bots/src/build/library/bridges.ts`. It asserts each anchor is unique, rewrites the header comment, adds `TOWER_BASE_MAX` and the full `BUILT`, generalises `tallLeg(f, cols, max)`, adds `archOps` and `suspensionOps`, turns the dispatch into a four-way choice, makes `deckOps` return `null`, and gives `sampleRun` per-kind room under the deck (`SAMPLE_CLEAR`: 0, 0, 7, 8) and lake depth (`SAMPLE_DEPTH`: 3, 8, 10, 14). The wave-1 `deck` and `pier` results are unchanged (the preview goldens and counts in `bridges.test.ts` still pass).

<!-- file: $SCRATCH/r4.py -->
```python
import sys
p = sys.argv[1]
s = open(p).read()
def rep(old, new):
    global s
    assert s.count(old) == 1, (old[:60], s.count(old))
    s = s.replace(old, new)

rep("""/**
 * Bridge generators: pure functions from a run (its columns, the deck height and the ground and floor under each
 * column) to the edits that build a bridge. No world, no I/O. Wave 1: `deck` and `pier`; wave 2 adds `arch` and
 * `suspension` (the kinds are named now so the router and the plan types are final).
""", """/**
 * Bridge generators: pure functions from a run (its columns, the deck height and the ground and floor under each
 * column) to the edits that build a bridge. No world, no I/O. Four kinds by span: `deck` (flat, no piers), `pier`
 * (legs every 6 columns), `arch` (stone arches between piers every 12) and `suspension` (two towers, hanging cables).
""")

rep("""/** The tallest pier leg (deck to floor, in blocks) a generator will build; a taller one is an error for the router to avoid. */
export const PIER_MAX = 20;

/** The kinds a generator exists for in this build. */
const BUILT: readonly BridgeKind[] = ['deck', 'pier'];
""", """/** The tallest pier leg (deck to floor, in blocks) a generator will build; a taller one is an error for the router to avoid. */
export const PIER_MAX = 20;

/** The same for a suspension tower's foot (its legs also rise above the deck, so the limit is higher). */
export const TOWER_BASE_MAX = 40;

/** The kinds a generator exists for in this build. */
const BUILT: readonly BridgeKind[] = ['deck', 'pier', 'arch', 'suspension'];
""")

rep("""/** The error for a leg taller than PIER_MAX at column i, or null. */
function tallLeg(f: Frame, cols: number[]): BridgeErr | null {
	for (const i of cols) if (f.y[i] - f.floor[i] - 1 > PIER_MAX) return { err: `pier-too-tall at column ${i}: ${f.y[i] - f.floor[i] - 1} blocks (max ${PIER_MAX})` };
	return null;
}
""", """/** The error for a leg taller than `max` (PIER_MAX for piers, TOWER_BASE_MAX for towers) at one of the columns, or null. */
function tallLeg(f: Frame, cols: number[], max = PIER_MAX): BridgeErr | null {
	for (const i of cols) if (f.y[i] - f.floor[i] - 1 > max) return { err: `pier-too-tall at column ${i}: ${f.y[i] - f.floor[i] - 1} blocks (max ${max})` };
	return null;
}
""")

rep("""/** The edits of a bridge of `kind` over `run`""", """/**
 * Stone arches between piers about every 12 columns, a deck on top. The piers (the two ends and the bay edges) are two
 * legs under the rails, 3 columns thick (2 at an end), with a cross beam under the deck and a lamp on each rail. Each bay
 * is a barrel of one stone: a half-ellipse as high as the room under the deck allows, its crown touching the deck's
 * underside at the bay's lowest deck column, with the outer edges filled up to the deck (the spandrel walls) and the
 * middle left hollow. Cells inside the bed are skipped, so an arch standing in a shallow valley meets the ground.
 */
function archOps(f: Frame, st: BridgeStyle, c: Cells): BridgeErr | null {
	const edges = bayEdges(f.n, 12, 2);
	const last = f.n - 1;
	const range = (e: number): [number, number] => e === 0 ? [0, 1] : e === last ? [last - 1, last] : [e - 1, e + 1];
	const legCols = edges.flatMap((e) => { const [a, b] = range(e); return Array.from({ length: b - a + 1 }, (_, k) => a + k); });
	const tall = tallLeg(f, legCols);
	if (tall) return tall;
	deckAndRails(f, st, c);
	for (const e of edges) {
		const [a, b] = range(e);
		for (let i = a; i <= b; i++) {
			const top = f.y[i] - 1;
			for (const s of [-1, 1]) for (let y = f.floor[i] + 1; y <= top; y++) c.put(i, s * f.half, y, st.arch);
			if (top > f.floor[i]) for (let o = -f.half + 1; o <= f.half - 1; o++) c.put(i, o, top, st.arch);
		}
		if (e !== 0 && e !== last) lamps(f, st, c, e);
	}
	for (let k = 0; k + 1 < edges.length; k++) {
		const ra = range(edges[k])[1] + 1, rb = range(edges[k + 1])[0] - 1;
		if (rb < ra) continue;
		let ymin = Infinity, gmax = -Infinity;
		for (let i = ra; i <= rb; i++) {
			ymin = Math.min(ymin, f.y[i]);
			gmax = Math.max(gmax, f.ground[i]);
		}
		const hw = (rb - ra + 2) / 2;
		const rise = Math.max(0, Math.min(Math.floor(hw), ymin - 3 - gmax));
		const ys = ymin - 2 - rise;
		const cc = (ra + rb) / 2;
		// The ring's lowest cell per column: the springing line plus the height of the half-ellipse there.
		const ring = (i: number): number => ys + 1 + (rise > 0 ? Math.round(rise * Math.sqrt(Math.max(0, 1 - ((i - cc) / hw) ** 2)) + 1e-9) : 0);
		for (let i = ra - 1; i <= rb + 1; i++) {
			const inside = i >= ra && i <= rb;
			const r = ring(Math.min(rb, Math.max(ra, i)));
			// Up to the higher neighbour's cell, so the ring is one connected curve; the column beside a pier holds the springer.
			const t = inside ? Math.max(r, ring(Math.max(ra, i - 1)), ring(Math.min(rb, i + 1))) : r;
			for (let y = r; y <= t; y++) for (let o = -f.half; o <= f.half; o++) c.put(i, o, y, st.arch);
			if (inside) for (let y = t + 1; y < f.y[i]; y++) for (const s of [-1, 1]) c.put(i, s * f.half, y, st.arch);
		}
	}
	return null;
}

/**
 * Two towers a seventh of the way in from each end (two columns thick, two legs under the rails, joined by beams across
 * the top and part way down), a main cable over each rail from tower to tower hanging in a parabola, a shorter cable
 * from each tower down to the end of the deck, hangers of the cable block every 4 columns from the deck rail up to the
 * cable, a lamp each side of both approaches, and railings. The towers rise above the deck by n / 8 (8 to 22).
 */
function suspensionOps(f: Frame, st: BridgeStyle, c: Cells): BridgeErr | null {
	const n = f.n;
	const tA = Math.max(3, Math.round(n * 0.14));
	const tB = n - 2 - tA;
	const towerCols = [tA, tA + 1, tB, tB + 1];
	const tall = tallLeg(f, towerCols, TOWER_BASE_MAX);
	if (tall) return tall;
	const H = Math.min(22, Math.max(8, Math.round(n / 8)));
	const topA = Math.max(f.y[tA], f.y[tA + 1]) + H, topB = Math.max(f.y[tB], f.y[tB + 1]) + H;
	deckAndRails(f, st, c);
	// The cable's height per column (the cable block rides one above the tower tops).
	let maxY = -Infinity;
	for (let i = tA + 1; i <= tB; i++) maxY = Math.max(maxY, f.y[i]);
	const low = Math.min(maxY + 3, Math.min(topA, topB) - 2);
	const half = (tB - (tA + 1)) / 2;
	const cable = (i: number): number => {
		const left = i <= (n - 1) / 2;
		const e = left ? i : n - 1 - i;
		const top = (left ? topA : topB) + 1;
		if (e <= tA) {
			const y0 = f.y[left ? 0 : n - 1] + 2;
			return y0 + Math.round(((top - y0) * e) / tA);
		}
		const dd = left ? i - (tA + 1) : tB - i;
		return low + Math.round((top - low) * ((half - dd) / half) ** 2);
	};
	const hung = (i: number): boolean => {
		const e = Math.min(i, n - 1 - i);
		if (e === tA - 2) return false;
		if (e < tA) return e > 0 && e % 4 === 0;
		if (e <= tA + 1) return false;
		return (Math.min(i - (tA + 1), tB - i)) % 4 === 0;
	};
	for (const s of [-1, 1]) for (let i = 0; i < n; i++) {
		const yc = cable(i);
		const lower = [i - 1, i + 1].filter((j) => j >= 0 && j < n).map(cable).reduce((a, b) => Math.min(a, b), yc);
		for (let y = lower; y <= yc; y++) if (y > f.y[i] + 1) c.put(i, s * f.half, y, st.cable);
		if (hung(i)) for (let y = f.y[i] + 2; y < yc; y++) c.put(i, s * f.half, y, st.cable);
	}
	for (const i of [tA - 2, n - 1 - (tA - 2)]) lamps(f, st, c, i);
	for (const [cols, top] of [[[tA, tA + 1], topA], [[tB, tB + 1], topB]] as const) {
		const mid = top - Math.round(H * 0.45);
		for (const i of cols) {
			for (const s of [-1, 1]) for (let y = f.floor[i] + 1; y <= top; y++) c.put(i, s * f.half, y, st.tower);
			for (let o = -f.half + 1; o <= f.half - 1; o++) for (const y of [top, mid]) c.put(i, o, y, st.tower);
		}
	}
	return null;
}

/** The edits of a bridge of `kind` over `run`""")

rep("""	if (kind === 'deck') deckOps(f, style, c);
	else {
		const e = pierOps(f, style, c);
		if (e) return e;
	}
	return c.ops();""", """	const e = kind === 'deck' ? deckOps(f, style, c) : kind === 'pier' ? pierOps(f, style, c) : kind === 'arch' ? archOps(f, style, c) : suspensionOps(f, style, c);
	if (e) return e;
	return c.ops();""")
rep("""function deckOps(f: Frame, st: BridgeStyle, c: Cells): void {
	deckAndRails(f, st, c);
}""", """function deckOps(f: Frame, st: BridgeStyle, c: Cells): null {
	deckAndRails(f, st, c);
	return null;
}""")

rep("""/** How deep the sample lake is under the deck, per kind. */
const SAMPLE_DEPTH: Readonly<Record<BridgeKind, number>> = { deck: 3, pier: 8, arch: 12, suspension: 22 };

/** A sample run for the preview and the tests: `span` columns along +x from (100, 200), a flat deck at y 40 over a lake (water to y 39, bed below). */""", """/** How deep the sample lake is, and how far its surface lies below the deck's underside, per kind (arches and towers need room under the deck). */
const SAMPLE_DEPTH: Readonly<Record<BridgeKind, number>> = { deck: 3, pier: 8, arch: 10, suspension: 14 };
const SAMPLE_CLEAR: Readonly<Record<BridgeKind, number>> = { deck: 0, pier: 0, arch: 7, suspension: 8 };

/** A sample run for the preview and the tests: `span` columns along +x from (100, 200), a flat deck at y 40 over a lake (the surface 39 - clear, the bed below). */""")
rep("""	return { cols, y: cols.map(() => 40), ground: cols.map(() => 39), floor: cols.map(() => 39 - SAMPLE_DEPTH[kind]) };""", """	const water = 39 - SAMPLE_CLEAR[kind];
	return { cols, y: cols.map(() => 40), ground: cols.map(() => water), floor: cols.map(() => water - SAMPLE_DEPTH[kind]) };""")
open(p, 'w').write(s)
```

- [ ] **Step 5: run green, typecheck, lint.**
  `npx vitest run test/build/bridges.test.ts test/build/bridges-big.test.ts` expect `Tests  822 passed (822)`;
  `npx tsc --noEmit` clean; `npx eslint src/build/library/bridges.ts test/build/bridges.test.ts test/build/bridges-big.test.ts test/build/bridge-helpers.ts` clean.

- [ ] **Step 6: instrument check.** Every mutant must print `RED` against the two test files. A1 and A7 die on the connectivity and springer checks, not just the count change-detector; A5 dies only on the "little room" (`low`) variant; A6 only on the dry-ground test; S11 (duplicate cells) is the wave-1 equivalent mutant, alive now because a tower leg overwrites the deck edge cell.

<!-- file: $SCRATCH/r4muts.py -->
```python
import os, sys; sys.path.insert(0, os.environ['SCRATCH'])
from mut import run
M = [
 ('A1-ring-unjoined', "Math.max(r, ring(Math.max(ra, i - 1)), ring(Math.min(rb, i + 1)))", "r"),
 ('A2-crown-short', "const ys = ymin - 2 - rise;", "const ys = ymin - 3 - rise;"),
 ('A3-no-spandrel', "if (inside) for (let y = t + 1; y < f.y[i]; y++) for (const s of [-1, 1]) c.put(i, s * f.half, y, st.arch);", ""),
 ('A4-leg-base', "for (const s of [-1, 1]) for (let y = f.floor[i] + 1; y <= top; y++) c.put(i, s * f.half, y, st.arch);", "for (const s of [-1, 1]) for (let y = f.floor[i] + 2; y <= top; y++) c.put(i, s * f.half, y, st.arch);"),
 ('A5-rise-ignores-room', "ymin - 3 - gmax", "99"),
 ('A6-terrain-not-skipped', "y <= this.f.floor[i]) return;", "false) return;"),
 ('A7-no-springer', "for (let i = ra - 1; i <= rb + 1; i++) {", "for (let i = ra; i <= rb; i++) {"),
 ('A8-arch-tall-unchecked', "const tall = tallLeg(f, legCols);", "const tall = null as BridgeErr | null;"),
 ('A9-hollow-filled', "if (inside) for (let y = t + 1; y < f.y[i]; y++) for (const s of [-1, 1]) c.put(i, s * f.half, y, st.arch);", "if (inside) for (let y = t + 1; y < f.y[i]; y++) for (let o = -f.half; o <= f.half; o++) c.put(i, o, y, st.arch);"),
 ('S1-tower-base', "for (let y = f.floor[i] + 1; y <= top; y++) c.put(i, s * f.half, y, st.tower);", "for (let y = f.floor[i] + 2; y <= top; y++) c.put(i, s * f.half, y, st.tower);"),
 ('S2-no-hangers', "if (hung(i)) for", "if (false) for"),
 ('S3-no-cable-fill', "for (let y = lower; y <= yc; y++)", "for (let y = yc; y <= yc; y++)"),
 ('S4-tower-height-const', "Math.min(22, Math.max(8, Math.round(n / 8)))", "10"),
 ('S5-no-beams', "for (const y of [top, mid])", "for (const y of [] as number[])"),
 ('S6-no-approach-lamps', "for (const i of [tA - 2, n - 1 - (tA - 2)]) lamps(f, st, c, i);", ""),
 ('S7-asym-tower', "topB = Math.max(f.y[tB], f.y[tB + 1]) + H;", "topB = Math.max(f.y[tB], f.y[tB + 1]) + H + 1;"),
 ('S8-tower-cap-41', "TOWER_BASE_MAX = 40", "TOWER_BASE_MAX = 41"),
 ('S9-choose-no-suspension', "['deck', 'pier', 'arch', 'suspension'];", "['deck', 'pier', 'arch'];"),
 ('S10-dispatch-swapped', "kind === 'arch' ? archOps(f, style, c) : suspensionOps(f, style, c)", "kind === 'arch' ? suspensionOps(f, style, c) : archOps(f, style, c)"),
 ('S11-dup-cells', "this.cells.set(`${c.x},${y},${c.z}`, cell);", "this.cells.set(`${c.x},${y},${c.z},${Math.random()}`, cell);"),
 ('S12-over-boundary', "if (y <= this.f.ground[i]) cell.over = 'water';", "if (y < this.f.ground[i]) cell.over = 'water';"),
 ('S13-sag-high', "const low = Math.min(maxY + 3, Math.min(topA, topB) - 2);", "const low = Math.min(maxY + 5, Math.min(topA, topB) - 2);"),
]
run(M, 'src/build/library/bridges.ts', 'test/build/bridges.test.ts test/build/bridges-big.test.ts')
```
  Run from `bots/`: `cp src/build/library/bridges.ts $SCRATCH/bridges.ts.bak; SCRATCH=$SCRATCH python3 $SCRATCH/r4muts.py; diff $SCRATCH/bridges.ts.bak src/build/library/bridges.ts` (diff empty). Expected (22 lines, all `RED`; for S9 and S10 the big test file fails while collecting, which is also red):
```
RED   A1-ring-unjoined: 25 failed | 797 passed (822) :: arch 25 x+ flat: each bay is one connected arch, its crown touches the deck, the opening u | arch 25 x- flat: each bay is one connected arch, its crown touches the deck, the opening u
RED   A2-crown-short: 38 failed | 784 passed (822) :: arch 25 x+ flat: each bay is one connected arch, its crown touches the deck, the opening u | arch 25 x+ sloped: each bay is one connected arch, its crown touches the deck, the opening
RED   A3-no-spandrel: 26 failed | 796 passed (822) :: arch 25 x+ flat: each bay is one connected arch, its crown touches the deck, the opening u | arch 25 x+ sloped: each bay is one connected arch, its crown touches the deck, the opening
RED   A4-leg-base: 38 failed | 784 passed (822) :: arch 25 x+ flat: every pier leg is solid from its floor to the deck, with a beam on top an | arch 25 x- flat: every pier leg is solid from its floor to the deck, with a beam on top an
RED   A5-rise-ignores-room: 12 failed | 810 passed (822) :: arch 25 x+ low: each bay is one connected arch, its crown touches the deck, the opening un | arch 25 x- low: each bay is one connected arch, its crown touches the deck, the opening un
RED   A6-terrain-not-skipped: 1 failed | 821 passed (822) :: over dry ground (flat, and a V-shaped valley) the arch meets the ground and edits only air
RED   A7-no-springer: 25 failed | 797 passed (822) :: arch 25 x+ flat: each bay is one connected arch, its crown touches the deck, the opening u | arch 25 x+ sloped: each bay is one connected arch, its crown touches the deck, the opening
RED   A8-arch-tall-unchecked: 1 failed | 821 passed (822) :: a leg of 20 blocks builds, one more is an error
RED   A9-hollow-filled: 13 failed | 809 passed (822) :: arch 25 x+ sloped: each bay is one connected arch, its crown touches the deck, the opening | arch 25 x- sloped: each bay is one connected arch, its crown touches the deck, the opening
RED   S1-tower-base: 18 failed | 804 passed (822) :: suspension 61 x+: two towers, legs from the floor to the same top, joined by beams | suspension 61 x-: two towers, legs from the floor to the same top, joined by beams
RED   S2-no-hangers: 18 failed | 804 passed (822) :: suspension 61 x+: hangers every 4 columns from the deck rail up to the cable | suspension 61 x-: hangers every 4 columns from the deck rail up to the cable
RED   S3-no-cable-fill: 18 failed | 804 passed (822) :: suspension 61 x+: one connected cable per side from deck end to deck end over both towers, | suspension 61 x-: one connected cable per side from deck end to deck end over both towers,
RED   S4-tower-height-const: 35 failed | 787 passed (822) :: suspension 61 x+: two towers, legs from the floor to the same top, joined by beams | suspension 61 x-: two towers, legs from the floor to the same top, joined by beams
RED   S5-no-beams: 17 failed | 805 passed (822) :: suspension 61 x+: two towers, legs from the floor to the same top, joined by beams | suspension 61 x-: two towers, legs from the floor to the same top, joined by beams
RED   S6-no-approach-lamps: 38 failed | 784 passed (822) :: suspension 61 x+: uses exactly its slots | suspension 61 x-: uses exactly its slots
RED   S7-asym-tower: 56 failed | 766 passed (822) :: suspension 61 x+: the look is symmetric along and across the run | suspension 61 x-: the look is symmetric along and across the run
RED   S8-tower-cap-41: 1 failed | 821 passed (822) :: a tower foot of 41 blocks builds, one more is an error
RED   S9-choose-no-suspension: 319 passed (319) ::  FAIL  test/build/bridges-big.test.ts [ test/build/bridges-big.test.ts ]
RED   S10-dispatch-swapped: 319 passed (319) ::  FAIL  test/build/bridges-big.test.ts [ test/build/bridges-big.test.ts ]
RED   S11-dup-cells: 82 failed | 740 passed (822) :: arch 25 x+: deterministic, no duplicate cell, bottom up | arch 25 x-: deterministic, no duplicate cell, bottom up
RED   S12-over-boundary: 116 failed | 706 passed (822) :: arch 25 x+: ops only on air or water, and exactly the water ones are marked | arch 25 x-: ops only on air or water, and exactly the water ones are marked
RED   S13-sag-high: 18 failed | 804 passed (822) :: suspension 61 x+: one connected cable per side from deck end to deck end over both towers, | suspension 61 x-: one connected cable per side from deck end to deck end over both towers,
```
  **Red on**: A1 an arch ring not joined to its neighbour's cells; A2 the crown one short of the deck; A3 no spandrel walls; A4 an arch pier leg starting above the floor; A5 the rise ignoring the room under the deck; A6 terrain cells not skipped; A7 no springer cell into the pier; A8 the arch pier cap removed; A9 the hollow middle filled; S1 a tower leg starting above the floor; S2 no hangers; S3 the cable not filled between columns (gaps); S4 a fixed tower height; S5 no beams; S6 no approach lamps; S7 one tower taller (asymmetry); S8 the tower cap 41; S9 `chooseBridge` without `suspension`; S10 the arch and suspension dispatch swapped; S11 duplicate cells; S12 the `over` boundary off by one; S13 a shallower sag (the cable would not reach three above the deck).

- [ ] **Step 7: print the goldens.** `previewBridge('arch', 36)` and `previewBridge('suspension', 72)` are in `bridges-big.test.ts` as `GOLDEN`; they are reproduced in the summary of this section.

- [ ] **Step 8: whole-directory run.** `npx vitest run test/build` expect `Test Files  23 passed (23)`, `Tests  1009 passed (1009)` (182 baseline + 5 + 822).

### Wave 2 commit (integrator)

```
git add bots/src/build/library/bridges.ts bots/test/build/bridges.test.ts bots/test/build/bridges-big.test.ts
git commit -m "feat(roads): arch and suspension bridge generators" -- \
        bots/src/build/library/bridges.ts bots/test/build/bridges.test.ts bots/test/build/bridges-big.test.ts
```
(with the two trailers). Phase 1's `bridge-helpers.ts` is unchanged by wave 2.

---

## What the generators build at width 5 (real numbers, flat sample lake)

| Kind | Span | Blocks | Spec estimate |
|---|---|---|---|
| deck | 8 | 56 | about 70 |
| pier | 9 / 16 / 24 | 86 / 158 / 260 | about 400 |
| arch | 25 / 36 / 60 | 588 / 840 / 1,388 | about 900 |
| suspension | 61 / 100 / 160 | 927 / 1,452 / 2,412 | about 2,000 |

The pier bridge is lower than the spec's estimate because the sample lake is 8 deep and the legs are only two thin columns; a deeper crossing or a wider bridge (`half` 2 is the widest) scales it. Counts vary with depth and span.

# Section C: engine and planner (tasks R1 and R3)

> Owner of this section: **R1** (phase 2, the engine changes, one owner) and **R3** (phase 3, the roads planner, its link tag, the `BotDef`, the registration, the panel row and the wiring tests). They are serial: R3 needs R1's `TownPlan.link`, `Planner.anchor/finish`, `TagCtx` and `Op.over`.
>
> **Everything below was built and run before it was written down.** On a scratch copy of `roadbuilder` HEAD (`git archive HEAD | tar -x`, `node_modules` linked, the SDK `dist` linked) I extracted the source files of lane A (`10-routing.md`: P1, P2, P3) and of lane B (`20-bridges.md`: R2, P4) **as those lanes wrote them**, then applied every block of this file mechanically with a small applier (each `old`/`new` pair asserted to match the right number of times, each `file` block written verbatim). Baseline for the directory was 20 files / 182 tests; with the whole of this section and lanes A and B (without their tests) the whole `bots` suite is **92 files, 1025 tests, all green** (about 130 s), `npx tsc --noEmit` and `../node_modules/.bin/eslint src test panel` are clean, and `test/boundary.test.ts` passes. Every mutant named below was run: green before, red after (two named equivalent ones excepted).
>
> The integrator should not need to change a word of a code block. The blocks marked `file=` are whole files; the blocks marked `old=` / `new` are exact-text edits of existing files (the `old` text occurs exactly `count` times: once unless it says so).

## Read first: what this section relies on, and where it departs from the spec and the header

**Environment (same gap as lanes A and B).** Every `bots/test/build` file imports `minicraft-bot`, which resolves to `packages/minicraft-bot/dist` (git-ignored; the roadbuilder worktree has none) through `bots/node_modules/minicraft-bot`. Phase 0 must produce it (`npm run build:bot` at the repo root, or copy the geotags worktree's `dist`) and link `bots/node_modules/minicraft-bot -> ../../packages/minicraft-bot`. Scratch recipe used here: `S=$(mktemp -d /tmp/plan-c.XXXXXX); git archive HEAD | tar -x -C $S; ln -s /home/julien/Projects/Minicraft/.claude/worktrees/geotags/node_modules $S/node_modules; mkdir -p $S/bots/node_modules; ln -s ../../packages/minicraft-bot $S/bots/node_modules/minicraft-bot; ln -s /home/julien/Projects/Minicraft/.claude/worktrees/geotags/packages/minicraft-bot/dist $S/packages/minicraft-bot/dist` (and the same for `packages/minicraft-bot/node_modules`); `rm -rf $S` at the end. `npx eslint` may not resolve from `bots/` in a scratch copy: use `../node_modules/.bin/eslint`. The RTK hook rewrites vitest's summary to `PASS (n) FAIL (m)`; the raw line is `Tests  n passed (n)`.

**What R3 takes from lanes A and B (real signatures, read from their files):**

| From | Name | Used as |
|---|---|---|
| P2 `planners/road-router.ts` | `routeRoad(facts, start, goal, half)`: `Route \| { err: 'unroutable' \| 'too-steep' }`; `Route`, `Run`, `Col`; `WorldFacts(world, isBlocked)` (lazy `top`/`waterTop`/`blocked`/`cellAt`, `cached`); `footprint(cols, half)`; `splitRun(run, 60)` | `y` of `start`/`goal` is the road **surface block** (`approach.y - 1`); `Run.bridge` is **set by the planner** (R3's `fitBridge`) |
| P3 `planners/road-verify.ts`, `library/road-tunnel.ts` | `verifyRoute(world, route, half)`: `{ ok: true } \| { ok: false; at; why }`; `tunnelOps(run, half, style, world)`: `Op[] \| { err }` | the plan is verified in a **planned world** (below); the build is verified in the real one |
| P1 `engine/ops.ts` | `gradedOps(cols: GradedCol[], half, style, { trees })` takes **every column of the road's width**, from `footprint(allCols, half)` over the **whole** path | an element names the columns `[i0, i1)` of the whole route; ops are rebuilt from `plan.link.route` |
| P4 `library/bridges.ts` | `chooseBridge(span)`; `bridgeOps(kind, run, half, style)`: `BridgeOp[] \| { err }`, cells in water carry `over: 'water'` | `ground` must be the **water surface** and `floor` the bed (see departure 7) |
| R2 `library/styles.data.ts` | `RoadStyle`; the six bridge slots on every `TownStyle` | the engine's `TownStyle` is passed straight in |

**Departures from the spec and the header (each one is argued where it appears; the integrator and the reviewer should read this list):**

1. **`anchor: 'end'` needs a planner hook.** The engine cannot know where the nearest open end is, and `world.geotags.ready` can only be awaited in async code, so the engine asks `Planner.anchor(ctx)` (async; awaits `ready`, 30 s at most) before it searches, and searches from the point it names. The search itself then runs on complete tags. (Spec §3.1 put the waiting in `decide`.)
2. **The route is made in `search`, not in `decide`.** `decide` cannot say "no plan"; a search that returns `candidate: null` already gets the engine's radius retries, its log line and its wait with backoff, and leaves no empty district behind. `search` is a sync generator: the columns are read in slices (`warm` yields every 48 columns, the engine's `drive` + `Slicer` give the event loop back); P2's async `WorldFacts.fill` cannot run inside a sync generator, so R3 reads the same lazy `WorldFacts` itself. `routeRoad` stays one synchronous call (quick on the fixtures; the 40,000-node cap bounds it).
3. **The link key is the engine's `<town>/<last element>/link`, not the recipe's `link:<end key>`.** The engine's tag layer parses `<town>/<element>/<role>` (`parseTagKey`): it would read `link:tnA/street-h1-1/end-e` as a town called `link:tnA`, report it as an orphan on every reconnect and never sweep it. With the engine's shape, a link whose road is gone is swept like any other tag, and a restart finds it by key in the same state file.
4. **One link per pair of districts (not in the spec).** Without it, two City districts with 12 open rim ends each get up to 12 roads between them, one per cycle, forever. The link carries `data.districts`; a pair already linked is skipped. One line removes it (`!sites.joined.has(...)`); Julien may prefer more roads.
5. **Hovering inside a road's own element (R1).** A pier's lower cells are up to 20 blocks under the water and a tunnel's floor is inside rock: the engine's `hoverSpot` (dry air, open sky only) finds no spot, so every such edit was `unreachable` and skipped (seen in the first integration run, on stand-in generators: 9 pier cells and 74 tunnel cells skipped). A bot with `anchor: 'end'` may hover in water and under a roof **only in its own element's columns**. This is not in the spec; whether a real bot can fly in water and through a bore is untested on a real server: **R6's e2e leg must check it** (the fake world cannot).
6. **The planner also records failures after the build.** A `finish` hook (new, called once when every element is done or abandoned, before the district is marked done) walks the real road with `verifyRoute`, sets `link.verified`, and backs the end off on failure; the link tag exists only when `verified`.
7. **P2 and P4 disagree on a bridge run's `ground`.** P2 fills `ground` with the bed (and `floor` with a copy); P4 needs `ground` = the water's surface (cells `floor+1 .. ground` are water, the only cells that carry `over: 'water'`). `fitBridge` in R3 sets `bridge` (from `chooseBridge`), `ground` (water surface, or the terrain over a dry gap) and `floor` (the highest bed across the road's width) on each bridge run before anything else reads it. If lane A later fills these itself, `fitBridge` becomes a no-op and can go.
8. **`family: 'city'`, not `'roads'`.** Spec §3.1 says `family 'roads'`; no lane defines such a family and `STYLE_FAMILIES.city` has the asphalt, the bridge slots (R2) and three looks. One word to change if Julien wants a family of its own.
9. **Files outside the header's ownership list.** R1 also touches `bots/src/builder/builder.ts` (`checkPlace` passes `over`), `bots/src/brain2/types.ts` (the `place` action), `bots/src/build/engine/tagging.ts` (`wanted` gets a context; the watch) and `bots/src/build/engine/ops.ts` (`Op.over`, as the header says). R3 also edits `bots/test/build/city-tags.test.ts` (the list of tagging bots now has `roads`).
10. **Other bots' behaviour.** Nothing changes for them except two cheap, idempotent additions in the engine: `tagger?.sync()` at the start of every `once()` (a no-op when nothing differs; the existing "restart makes zero writes" tests still pass) and `backoff` in `SearchCtx`. Every road-specific branch is behind `def.anchor === 'end'` or a hook only the road planner defines.

**Stand-ins.** None are needed: lanes A and B exist. (While writing, before they did, the tests were run against minimal stand-ins; they were then re-run against the real files and every number in this file is from the real run.)

---

## Task R1: engine changes (anchor `'end'`, element look-outs, `Op.over`, `blastFx`, `finish`, watched tags, per-end backoff)

**Files:**
- Modify: `bots/src/build/engine/state.ts` (`TownPlan.link`, `TownElement.detail`, `TownFile.endBackoff`, `Backoff`, `backoffBook`)
- Modify: `bots/src/build/engine/ops.ts` (`Op.over`)
- Modify: `bots/src/build/bots/bot.ts` (`anchor: 'end'`, `blastFx`)
- Modify: `bots/src/brain2/types.ts` (`over` on the `place` action), `bots/src/brain2/safety.ts` (`judgeSafety` accepts a place into water), `bots/src/builder/builder.ts` (`checkPlace` passes `over`)
- Modify: `bots/src/build/planners/planner.ts` (`SearchCtx.backoff`, `AnchorCtx`, `FinishCtx`, `TagCtx`, `Planner.anchor`, `Planner.finish`, `PlannerTags.wanted(…, ctx)` and `watches`)
- Modify: `bots/src/build/engine/tagging.ts` (passes the context to `wanted`; runs `wanted` again when a watched tag is set)
- Modify: `bots/src/build/engine/engine.ts` (everything else)
- Create: `bots/test/build/road-fixture.ts` (shared by R1 and R3: a flat natural stage above the fake world's land, a bot started on it, two City districts' tags with a lake and a hill between them)
- Create: `bots/test/build/engine-road.test.ts`

**Interfaces (exact):**
```ts
// engine/state.ts
interface TownPlan { /* existing */ link?: { endId: number; endKey: string; targetId: number; targetKey: string;
	endBy?: string; targetBy?: string; endRef?: string; start?: [number, number, number]; districts?: [string, string];
	half?: number; route?: unknown; verified?: boolean; why?: string } }
interface TownElement { /* existing */ detail?: Record<string, unknown> }
interface TownFile { /* existing */ endBackoff?: Record<string, EndBackoff> }
interface EndBackoff { n: number; until: number }
interface Backoff { blocked(ref: string): boolean; fail(ref: string, forever?: boolean): void; clear(ref: string): void }   // forever: never tried again (a road left half-built)
const BACKOFF_BASE_MS = 60_000, BACKOFF_MAX_DOUBLINGS = 4;       // waits 1, 2, 4, 8, 16, 16, … minutes
function backoffBook(file: TownFile, clock: () => number): Backoff;
// engine/ops.ts
interface Op { x: number; y: number; z: number; b: string | null; over?: 'water' }
// bots/bot.ts
interface BotDef { /* existing */ anchor: 'kid' | 'last-district' | 'end'; blastFx?: string }
// brain2: Action 'place' gains over?: 'water'; checkPlace(cell, block, { …, over?: 'water' })
// planners/planner.ts
interface SearchCtx { /* existing */ backoff: Backoff }
interface AnchorCtx { world: WorldView; from: Col; spawn: Vec3; backoff: Backoff; clock: () => number }
interface FinishCtx { world: WorldView; backoff: Backoff; log: (o: Record<string, unknown>) => void; clock: () => number; save: () => void }
interface TagCtx { world: WorldView; geo: GeotagView }
interface Planner { /* existing */ anchor?(ctx: AnchorCtx): Promise<Col | null>; finish?(t: Town, ctx: FinishCtx): void }
interface PlannerTags { wanted(t: Town, doorX: …, ctx?: TagCtx): WantedTag[]; readonly watches?: readonly string[] /* existing */ }
// engine/engine.ts
export const ELEMENT_REACH = 24;
```

What each change is, and the rule that keeps it small:

1. **`anchor: 'end'`.** In `plan()` the engine computes `from` (nearest kid, else spawn) as before; for an `'end'` bot it awaits `planner.anchor({ world, from, spawn, backoff, clock })` and uses the point it returns (null: `from`). Every other bot behaves as before (its `anchor` is never asked). A road bot's plan box is one cell, so nothing else needs the box: protection and kid look-outs come from the element's own columns (change 2).
2. **A look-out per element.** `refreshBuilds(t.plan.centre, cityR)` became `refreshAround(t, e, cityR)`: for an `'end'` bot the centre and radius are the bounding box of the element's columns plus `ELEMENT_REACH` (24), cached per element; for every other bot, exactly as before. (Today only lenient bots read it, so the City bot's behaviour is untouched; the test uses a lenient stub because a strict road bot has no builds to look for, and because the roads bot switches to `'lenient'` by one line.) The strict road bot's real look-out is the **kid check at an element's start** (`buildElement`): for an `'end'` bot its `KidMap` is the element's bounding box (centre, half the diagonal, plus the kid distance and one), not 80 blocks from the first column, because an arch or a suspension bridge is one element of up to 160 columns (the spec's "elements of at most 60" holds for ground, tunnels and piers).
3. **`Op.over: 'water'`.** `judgeSafety` accepts a place into a cell that holds **water** (never lava) when the action says `over: 'water'`; `checkPlace` passes it; the engine's `overWater(op, cur, e)` allows it only when the cell holds water **and lies in the element's own columns**; `doOp` and `placeBatches` use it, and `placeBatches` sends the water's id as `expect` so the SDK's `placeMany` (which writes only where the cell still holds what it expects, default air) places it.
4. **Hovering in the element's own columns** (departure 5): `hoverSpot`/`reach` take the element's column set; for an `'end'` bot only, a spot inside it may be in water or under a roof.
5. **`blastFx`.** The prime and the boom of a blast use `o.def.blastFx ?? 'flatten_tnt'`.
6. **Two blast rules** (every bot's blast, one road-only count). A player within 16 holds a blast only when it would really cut something: the check moved after the per-cell judging and reads the cells that passed (`ok`), not the whole batch (a road's headroom over open ground is mostly air, and a kid playing at the rim where a road starts used to hold every ground element, until the 30-minute give-up abandoned the road). And a road bot's cut that the judge drops for liquid beside it (nothing may flood) is counted in `e.skipped`, so the road is not `finished` and the walk check is not the only one to notice the pillar.
7. **`Planner.finish`** (called before the district is marked done; `tagger.sync()` after), **`tagger.sync()` at the start of each cycle**, **`PlannerTags.wanted(…, ctx)`** and **`watches`** (the tagger subscribes to the world's `set` events for those types and runs `wanted` again, one pending job at a time), **`TownFile.endBackoff`** (saved when a search gives up, even with no district; `fail(ref, true)` gives an end up for good).

- [ ] **Step 1: Write the fixture and the tests.**

The fixture is also R3's. It builds on `setNatural`, so what it lays counts as generated land (never a kid's edit). The fake world's real land here is 110 to 170 high, so the stage floats above it at `LEVEL = 200`: a road on it can only go where the test lets it.

```ts file=bots/test/build/road-fixture.ts
// Shared by the road tests: a flat, natural stage on the fake world (so a test knows exactly what is under its feet),
// and a bot started on it. Everything is written with `setNatural`: it counts as generated, never as a kid's edit.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blockNames, worldSpawn } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import type { BotDef } from '../../src/build/bots/bot.js';
import { runBuildBot, type TownHandle } from '../../src/build/engine/engine.js';
import type { Town, TownFile } from '../../src/build/engine/state.js';
import type { TagInput } from 'minicraft-bot';
import { blueprintOf } from '../../src/build/library/registry.js';
import { cityTags } from '../../src/build/planners/city-tags.js';
import type { WantedTag } from '../../src/build/planners/planner.js';
import { FAKE_GEN, FAKE_SEED, FakeBody, FakeTagServer, FakeWorld, attachTags } from '../fake-port.js';
import { district, STYLE } from './city-fixture.js';

export const known = new Set(blockNames());
const sp = worldSpawn(FAKE_SEED, FAKE_GEN);
export const SPAWN = { x: sp.x, y: 0, z: sp.z };

/**
 * The stage's ground: the top block is at y = LEVEL, stone below it, air above it up to LEVEL + 28. The fake world's own
 * land is 110 to 170 high here, so the stage floats above it: a road on it can only go where the test lets it.
 */
export const LEVEL = 200;

export interface StageBox { x0: number; x1: number; z0: number; z1: number }

/**
 * Lays the natural ground over a box: stone from LEVEL − 6 to LEVEL − 1, grass at LEVEL, air to LEVEL + 28. `shape`
 * says how much each column differs from the level: positive raises it (a hill: stone up to LEVEL + h), negative sinks
 * it, and `water` fills a sunk column with water up to LEVEL − 1.
 */
export function stage(world: FakeWorld, b: StageBox, shape: (x: number, z: number) => { h: number; water?: boolean } = () => ({ h: 0 })): void {
	for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) {
		const { h, water } = shape(x, z);
		const top = LEVEL + h;
		for (let y = LEVEL - 6; y < top; y++) world.setNatural(x, y, z, 'stone');
		world.setNatural(x, top, z, water ? 'stone' : 'grass_block');
		if (water) for (let y = top + 1; y < LEVEL; y++) world.setNatural(x, y, z, 'water');
		for (let y = Math.max(top, LEVEL - 1) + 1; y <= LEVEL + 28; y++) world.setNatural(x, y, z, 0);
	}
}

export function tempState(name: string, file?: Partial<TownFile> & { town: Town | null }): string {
	const path = join(mkdtempSync(join(tmpdir(), 'roads-')), `${name}.json`);
	if (file) writeFileSync(path, JSON.stringify({ v: 1, past: [], owned: {}, ...file }));
	return path;
}

export const wait = async (ok: () => boolean, ms: number): Promise<boolean> => {
	const end = Date.now() + ms;
	while (Date.now() < end && !ok()) await new Promise((r) => setTimeout(r, 20));
	return ok();
};

export interface Started { h: TownHandle; body: FakeBody; log: Array<Record<string, unknown>> }

/** A bot on `world` under `def`, with a clock that moves 700 ms per look (so the edit gap never holds it). */
export function start(def: BotDef, world: FakeWorld, path: string, o: {
	server?: FakeTagServer | null; name?: string; at?: { x: number; z: number }; clock?: () => number;
	breakMany?: boolean | NonNullable<Parameters<typeof runBuildBot>[0]['breakMany']>;
	placeMany?: Parameters<typeof runBuildBot>[0]['placeMany']; noEdits?: boolean; setup?: (b: FakeBody) => void;
} = {}): Started {
	const body = new FakeBody();
	o.setup?.(body);
	body.world = world;
	const at = o.at ?? { x: 120, z: 300 };
	body.current = { x: at.x + 0.5, y: LEVEL + 3, z: at.z + 0.5, yaw: 0, pitch: 0 };
	const name = o.name ?? 'Roads';
	if (o.server) attachTags(body, world, name, o.server);
	let t = 1_000_000;
	const log: Array<Record<string, unknown>> = [];
	const breakMany = o.breakMany === true
		? async (cells: ReadonlyArray<{ x: number; y: number; z: number }>) => cells.filter((c) => world.getBlock(c.x, c.y, c.z) !== 0).map((c) => {
			world.set(c.x, c.y, c.z, 0);
			return { x: c.x, y: c.y, z: c.z };
		})
		: o.breakMany || undefined;
	const h = runBuildBot({
		def, name, body, world, spawn: SPAWN, noEdits: o.noEdits ?? false, statePath: path, log: (e) => log.push(e), rng: seededRng(11),
		clock: o.clock ?? (() => (t += 700)), paceMs: 0, known, retryMs: 20, breakMany, placeMany: o.placeMany,
	});
	return { h, body, log };
}

/** Seeds a City district's tags (what the City bot writes once it is built) as `tagger`, and makes sure each road end's block exists. */
export function seedDistrict(world: FakeWorld, server: FakeTagServer, tagger: string, t: Town, keep: (w: WantedTag) => boolean = () => true): void {
	for (const w of cityTags(t, (b) => blueprintOf(b.kind, STYLE, b.seed).doorX).filter(keep)) {
		server.seed(tagger, w as TagInput);
		if (w.type === 'road-end') world.setNatural(w.box[0], w.box[1], w.box[2], 'stone');
	}
}

/** Where the two districts of `roadWorld` are, and what lies between them. */
export const GAP = { aX0: 40, bX0: 170, z0: 296, lake: { x0: 108, x1: 121 }, hill: { x0: 134, x1: 158, peak: 12 } };

/**
 * Two City districts 77 blocks apart on a stage, with a lake (14 wide, 6 deep) and then a hill (24 wide, 12 high) between
 * them, both as wide as the stage so the road cannot go round, and both districts' tags written by two other bots
 * (`mayor` and `baron`). The road bot's ends are the districts' east and west rims.
 */
export function roadWorld(o: { bLevel?: number; lake?: boolean; hill?: boolean; keep?: (w: WantedTag) => boolean } = {}) {
	const world = new FakeWorld();
	const hill = o.hill ?? true, lake = o.lake ?? true;
	stage(world, { x0: 30, x1: 232, z0: 278, z1: 366 }, (x) => {
		if (lake && x >= GAP.lake.x0 && x <= GAP.lake.x1) return { h: -6, water: true };
		return { h: hill ? Math.max(0, GAP.hill.peak - Math.abs(x - 146)) : 0 };
	});
	const server = new FakeTagServer();
	const A = district(2, { x0: GAP.aX0, z0: GAP.z0, y: LEVEL, id: 'tnA' });
	const B = district(2, { x0: GAP.bX0, z0: GAP.z0, y: o.bLevel ?? LEVEL, id: 'tnB' });
	seedDistrict(world, server, 'mayor', A, o.keep);
	seedDistrict(world, server, 'baron', B, o.keep);
	world.geotags = server.view();
	/** The standing cell past A's east rim, middle row: where the road bot stands to start. */
	const at = { x: GAP.aX0 + 53, z: GAP.z0 + 24 + 2 };
	return { world, server, A, B, at };
}
```

```ts file=bots/test/build/engine-road.test.ts
// What a road bot needs of the engine (spec road-builder §3.7), driven through runBuildBot with a stub planner whose
// elements carry their own ops: a pier cell placed into water (and nothing else into water), an anchor the planner names,
// a kid look-out per element, a one-cell plan box, the blast's effect, the planner's finish step and watched tags.
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blockId } from 'minicraft-bot';
import { StopSignal } from '../../src/body/stop-signal.js';
import { Ownership } from '../../src/brain2/ownership.js';
import { judgeSafety } from '../../src/brain2/safety.js';
import { checkPlace } from '../../src/builder/builder.js';
import type { BotDef } from '../../src/build/bots/bot.js';
import type { Col } from '../../src/build/engine/geometry.js';
import type { Op } from '../../src/build/engine/ops.js';
import { backoffBook, loadTownFile, saveTownFile, type Town, type TownElement, type TownFile, type TownPlan } from '../../src/build/engine/state.js';
import { VILLAGE_LIMITS } from '../../src/build/engine/terrain.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { element, type Planner, type SearchCtx } from '../../src/build/planners/planner.js';
import { FakeTagServer, FakeWorld, player } from '../fake-port.js';
import { LEVEL, stage, start, tempState, wait } from './road-fixture.js';

const STYLE = CITY_STYLES[0];
const STUB: BotDef = {
	id: 'stub', title: 'Stub bot', stateDir: 'stub', family: 'city', planner: () => stubPlanner(), selector: 'rules', blasting: false,
	anchor: 'end', cooldownMs: 180_000, what: 'road', restWhere: '',
};

/** A one-cell plan box at `at`: what a road bot's plan has. */
function townOf(at: Col, elements: TownElement[], extra: Partial<TownPlan> = {}): Town {
	const plan: TownPlan = { centre: at, plazaY: LEVEL, style: STYLE.name, segments: [], buildings: [], lamps: [], box: { x0: at.x, x1: at.x + 1, z0: at.z, z1: at.z + 1 }, ...extra };
	return { id: 'rt1', style: STYLE.name, plan, elements, status: 'building', t: 0 };
}

/** An element of the stub's own kind: it draws the ops it carries. */
const piece = (id: string, cols: Col[], ops: Op[]) => element(id, 'piece', 'a piece', { cols, detail: { ops } });

function stubPlanner(o: Partial<Planner> = {}): Planner {
	return {
		id: 'stub', kidRules: 'strict', lotLimits: () => VILLAGE_LIMITS,
		*search() {
			return { candidate: {} };
		},
		async decide() {
			return { plan: townOf({ x: 0, z: 0 }, []).plan, elements: [] };
		},
		ops: (e) => (e.detail?.ops as Op[] | undefined) ?? null,
		...o,
	};
}

const defOf = (p: Planner, over: Partial<BotDef> = {}): BotDef => ({ ...STUB, planner: () => p, ...over });
const stateOf = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as TownFile;
/** What a restart reads back of a state file. */
const loadAfter = (f: TownFile): TownFile => {
	const path = tempState('Roads');
	saveTownFile(path, f);
	return loadTownFile(path);
};
const doneOrAbandoned = (h: { file: TownFile }, i = 0) => ['done', 'abandoned'].includes(h.file.town?.elements[i]?.status ?? '');

describe('placing into water (Op.over)', () => {
	const safetyCtx = (world: FakeWorld) => ({
		world, own: new Ownership(world, () => ({})), kids: [], stop: new StopSignal(600_000), now: 1_000_000, lastEditT: null,
		noEdits: false, inventory: {}, halted: null, helpBuild: false, planOwns: () => true, allowFree: true,
	});

	it('judgeSafety accepts a place into water only when asked, never into lava', () => {
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 160, z0: 290, z1: 310 });
		world.setNatural(150, LEVEL + 1, 300, 'water');
		world.setNatural(152, LEVEL + 1, 300, 'lava');
		const place = (x: number, over?: 'water') => judgeSafety({ kind: 'place', cell: { x, y: LEVEL + 1, z: 300 }, block: 'stone_bricks', free: true, over }, safetyCtx(world));
		expect(place(150, 'water')).toEqual({ ok: true });
		const plain = place(150);
		expect(plain.ok === false && plain.reason).toBe('cell not air');
		const lava = place(152, 'water');
		expect(lava.ok === false && lava.reason).toBe('cell not air');
		expect(place(154, 'water')).toEqual({ ok: true }); // air: as before
		// Red on: judgeSafety that ignores `over` (the second expectation: the water cell is accepted without asking), or one that
		// accepts any liquid (the third: lava), or that accepts only water (the first).
	});

	it('and into water the kid buffer still holds: beside a kid block, and on a water cell a kid placed', () => {
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 170, z0: 290, z1: 310 });
		for (const x of [150, 151, 158]) world.setNatural(x, LEVEL + 1, 300, 'water');
		world.set(152, LEVEL + 1, 300, 'stone'); // a kid's block beside the water at 151
		world.set(161, LEVEL + 1, 300, 'water'); // water a kid placed
		const place = (x: number) => judgeSafety({ kind: 'place', cell: { x, y: LEVEL + 1, z: 300 }, block: 'stone_bricks', free: true, over: 'water' }, safetyCtx(world));
		const why = (x: number) => {
			const v = place(x);
			return v.ok ? 'ok' : v.reason;
		};
		expect([150, 151, 158, 161].map(why)).toEqual(['ok', 'kid cell buffer', 'ok', 'kid cell buffer']);
		// Red on: a judge that lets a place `over` water skip the kid checks (a pier cell beside a kid's block, or over water he placed).
	});

	it('checkPlace passes `over` on to judgeSafety', () => {
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 160, z0: 290, z1: 310 });
		world.setNatural(150, LEVEL + 1, 300, 'water');
		const c = { ...safetyCtx(world), self: undefined };
		expect(checkPlace({ x: 150, y: LEVEL + 1, z: 300 }, 'stone_bricks', { ...c, over: 'water' }).ok).toBe(true);
		expect(checkPlace({ x: 150, y: LEVEL + 1, z: 300 }, 'stone_bricks', c).ok).toBe(false);
		// Red on: checkPlace that drops `over` (the first expectation).
	});

	/** A pool on a flat stage: 150 water (no `over`), 151 water, 152 lava, 155 water outside the element's columns. */
	function pool() {
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 170, z0: 290, z1: 310 });
		for (const x of [150, 151, 155]) world.setNatural(x, LEVEL + 1, x === 155 ? 300 : 301, 'water');
		world.setNatural(152, LEVEL + 1, 301, 'lava');
		const ops: Op[] = [
			{ x: 151, y: LEVEL + 1, z: 301, b: 'stone_bricks', over: 'water' },
			{ x: 152, y: LEVEL + 1, z: 301, b: 'stone_bricks', over: 'water' },
			{ x: 150, y: LEVEL + 1, z: 301, b: 'stone_bricks' },
			{ x: 155, y: LEVEL + 1, z: 300, b: 'stone_bricks', over: 'water' },
		];
		const cols = [150, 151, 152].map((x) => ({ x, z: 301 }));
		const path = tempState('Roads', { town: townOf({ x: 150, z: 301 }, [piece('pier', cols, ops)]) });
		return { world, path };
	}

	it('the engine puts one pier cell into water: not without `over`, not into lava, not outside the element', async () => {
		const { world, path } = pool();
		const { h, body, log } = start(defOf(stubPlanner()), world, path, { at: { x: 150, z: 300 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(log.filter((e) => e.k === 'refused')).toEqual([]); // lava, and water outside the element, never reach the judge
		const placed = body.calls.filter((c) => c.fn === 'place').map((c) => c.args.slice(0, 4));
		expect(placed).toEqual([[151, LEVEL + 1, 301, 'stone_bricks']]);
		expect(world.blockName(world.getBlock(151, LEVEL + 1, 301))).toBe('stone_bricks');
		expect(world.blockName(world.getBlock(150, LEVEL + 1, 301))).toBe('water');
		expect(world.blockName(world.getBlock(152, LEVEL + 1, 301))).toBe('lava');
		expect(world.blockName(world.getBlock(155, LEVEL + 1, 300))).toBe('water');
		expect(h.file.town!.elements[0]).toMatchObject({ status: 'done', placed: 1, skipped: 3 });
		// Red on: an engine without the change (placed = [], the pier cell is 'skip'ped as not air), one that ignores the element's
		// columns (155 gets a block), one that ignores `over` (150 gets one), or one that offers lava to the judge (a 'refused' line;
		// judgeSafety's own refusal is the second wall: a lava cell never gets a block either way).
	}, 60_000);

	it('the fast path (placeMany) sends the same cell, with the water as the block it expects', async () => {
		const { world, path } = pool();
		const sent: Array<{ x: number; y: number; z: number; name: string; expect?: number }> = [];
		const placeMany = async (cells: ReadonlyArray<{ x: number; y: number; z: number; name: string; expect?: number }>) => {
			sent.push(...cells);
			for (const c of cells) world.set(c.x, c.y, c.z, c.name);
			return cells.map((c) => ({ x: c.x, y: c.y, z: c.z, name: c.name }));
		};
		const { h } = start(defOf(stubPlanner(), { fastBuild: true }), world, path, { at: { x: 150, z: 300 }, placeMany });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(sent).toEqual([{ x: 151, y: LEVEL + 1, z: 301, name: 'stone_bricks', expect: blockId('water') }]);
		expect(world.blockName(world.getBlock(152, LEVEL + 1, 301))).toBe('lava');
		// Red on: placeBatches without the change (nothing is sent), or one that does not pass `expect` (the SDK's placeMany
		// would write nothing: a cell only changes where it still holds what it was told to expect, default air).
	}, 60_000);
});

describe('where a road bot may hover', () => {
	const op = (x: number, y: number, z: number): Op => ({ x, y, z, b: 'stone_bricks', over: 'water' });

	it("in the water by its own pier: its bottom cells are 6 blocks under any dry spot", async () => {
		// A lake 6 deep (the bed at LEVEL - 6, the water up to LEVEL - 1).
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 170, z0: 290, z1: 310 }, (x, z) => (x >= 148 && x <= 154 && z >= 298 && z <= 304 ? { h: -6, water: true } : { h: 0 }));
		const pier = [op(151, LEVEL - 5, 301), op(151, LEVEL - 4, 301), op(151, LEVEL - 3, 301)];
		const cols = [149, 150, 151, 152, 153].flatMap((x) => [300, 301, 302].map((z) => ({ x, z })));
		const path = tempState('Roads', { town: townOf({ x: 150, z: 301 }, [piece('pier', cols, pier)]) });
		const { h, body } = start(defOf(stubPlanner()), world, path, { at: { x: 145, z: 301 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(body.calls.filter((c) => c.fn === 'place')).toHaveLength(3);
		expect(h.file.town!.elements[0]).toMatchObject({ status: 'done', skipped: 0 });
		// Red on: a hover that is never allowed in water (the bottom cells are unreachable: skipped).
	}, 60_000);

	/** A hill 20 long with a bore through it (4 high), 10 from either mouth: no open sky anywhere inside; five floor cells to lay in the middle. */
	function bore(cols: Array<{ x: number; z: number }>) {
		const world = new FakeWorld();
		stage(world, { x0: 140, x1: 180, z0: 290, z1: 310 });
		for (let x = 150; x <= 170; x++) for (let y = LEVEL + 1; y <= LEVEL + 6; y++) for (let z = 297; z <= 303; z++) world.setNatural(x, y, z, 'stone');
		for (let x = 150; x <= 170; x++) for (let y = LEVEL + 1; y <= LEVEL + 4; y++) for (let z = 299; z <= 301; z++) world.setNatural(x, y, z, 0);
		const floor = [158, 159, 160, 161, 162].map((x): Op => ({ x, y: LEVEL + 1, z: 300, b: 'gray_concrete' }));
		const path = tempState('Roads', { town: townOf({ x: 150, z: 300 }, [piece('bore', cols, floor)]) });
		return { world, path };
	}

	it('inside the bore of its own element, and not under a roof that is not its own', async () => {
		for (const [name, cols, placed] of [['its own bore', Array.from({ length: 21 }, (_, i) => ({ x: 150 + i, z: 300 })), 5], ['another element\'s', [{ x: 140, z: 290 }], 0]] as const) {
			const { world, path } = bore([...cols]);
			const { h, body } = start(defOf(stubPlanner()), world, path, { at: { x: 145, z: 300 } });
			await wait(() => doneOrAbandoned(h), 30_000);
			await h.stop();
			expect(body.calls.filter((c) => c.fn === 'place'), name).toHaveLength(placed);
		}
		// Red on: a hover that needs open sky everywhere (nothing inside the bore is reachable but its first cells), or one that is allowed
		// everywhere (the second case would be built too: under the roof of anything, where a bot gets shut in).
	}, 60_000);

	it('and every other bot keeps to open sky and dry air', async () => {
		const { world, path } = bore(Array.from({ length: 21 }, (_, i) => ({ x: 150 + i, z: 300 })));
		const { h, body } = start(defOf(stubPlanner(), { anchor: 'kid' }), world, path, { at: { x: 145, z: 300 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(body.calls.filter((c) => c.fn === 'place')).toHaveLength(0);
		// Red on: a loosened hover for every bot (the City bot would hover in the bore of a hill).
	}, 60_000);
});

describe("anchor 'end'", () => {
	const noah = (b: { list: unknown[] }) => {
		b.list = [player({ id: 1, name: 'Noah', x: 120, y: LEVEL + 1, z: 300 })];
	};

	function run(def: BotDef, searched: SearchCtx[]) {
		const planner = def.planner();
		def.planner = () => ({ ...planner, *search(ctx) {
			searched.push(ctx);
			return { candidate: {} };
		}, async decide() {
			return { plan: townOf({ x: 333, z: 222 }, []).plan, elements: [piece('r0', [{ x: 333, z: 222 }], [])] };
		} });
		return start(def, new FakeWorld(), tempState('Roads'), { setup: noah as never });
	}

	it("searches from the point the planner names, and keeps the plan's one-cell box", async () => {
		const searched: SearchCtx[] = [];
		let asked: { from: Col; spawn: unknown } | null = null;
		const hook = async (c: { from: Col; spawn: unknown }) => {
			asked = c;
			return { x: 333, z: 222 };
		};
		const { h } = run(defOf(stubPlanner({ anchor: hook as never })), searched);
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.stop();
		expect(searched[0].anchor).toEqual({ x: 333, z: 222 });
		expect(asked!.from).toEqual({ x: 120, z: 300 }); // the engine's own anchor: the nearest kid
		expect(h.file.town!.plan.box).toEqual({ x0: 333, x1: 334, z0: 222, z1: 223 });
		expect(h.file.town!.status).toBe('done');
		// Red on: an engine that ignores `anchor: 'end'` (the search starts at the kid, 120,300), or that widens the plan box.
	}, 60_000);

	it('a planner that has nothing to name leaves the nearest kid as the anchor; another kind of bot never asks', async () => {
		for (const [anchor, hint] of [['end', null], ['kid', { x: 333, z: 222 }]] as const) {
			const searched: SearchCtx[] = [];
			let asks = 0;
			const { h } = run(defOf(stubPlanner({ anchor: async () => { asks++; return hint; } }), { anchor }), searched);
			await wait(() => h.file.town?.status === 'done', 30_000);
			await h.stop();
			expect(searched[0].anchor, anchor).toEqual({ x: 120, z: 300 });
			expect(asks, anchor).toBe(anchor === 'end' ? 1 : 0);
		}
		// Red on: an engine that asks every bot for an anchor (the 'kid' bot would search from 333,222), or that fails without one.
	}, 90_000);
});

describe('a kid look-out per element', () => {
	/** A plan that starts at 100,300, and an element 100 blocks east of it with a kid's build 3 blocks beyond its end. */
	function farElement() {
		const world = new FakeWorld();
		stage(world, { x0: 190, x1: 220, z0: 290, z1: 310 });
		for (let x = 206; x <= 211; x++) for (let z = 298; z <= 302; z++) world.set(x, LEVEL + 1, z, 'stone'); // a kid's slab: 30 blocks
		const cols = [200, 201, 202, 203, 204].map((x) => ({ x, z: 300 }));
		const ops: Op[] = cols.map((c) => ({ x: c.x, y: LEVEL + 1, z: c.z, b: 'gray_concrete' }));
		// 'trim': the columns near his build drop out of the element (the City bot's lamps), the rest is built.
		const path = tempState('Roads', { town: townOf({ x: 100, z: 300 }, [Object.assign(piece('far', cols, ops), { nearKid: 'trim' as const })]) });
		return { world, path };
	}

	it("sees Noah's build 100 blocks from the plan's start, and keeps its distance from it", async () => {
		const { world, path } = farElement();
		const lenient = defOf(stubPlanner({ kidRules: 'lenient' }));
		const { h, body } = start(lenient, world, path, { at: { x: 200, z: 300 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		const placed = body.calls.filter((c) => c.fn === 'place').map((c) => c.args[0]);
		expect(placed).toEqual([200, 201, 202]);
		expect(h.file.town!.elements[0].skipped).toBe(2);
		// Red on: a look-out centred on the plan's start with the plan box's radius (the build is 106 away: no refresh finds it, all
		// five cells are placed, two of them against his slab), or one whose radius stops short of the element's far end.
	}, 60_000);

	it('a strict bot (a road bot today) abandons an element whose ground is near a kid cell', async () => {
		const { world } = farElement();
		const cols = [200, 201, 202, 203, 204].map((x) => ({ x, z: 300 }));
		const path = tempState('Roads', { town: townOf({ x: 100, z: 300 }, [piece('far', cols, cols.map((c) => ({ x: c.x, y: LEVEL + 1, z: c.z, b: 'gray_concrete' })))]) });
		const { h, body } = start(defOf(stubPlanner()), world, path, { at: { x: 200, z: 300 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(h.file.town!.elements[0]).toMatchObject({ status: 'abandoned', why: 'kid cells near it' });
		expect(body.calls.filter((c) => c.fn === 'place')).toEqual([]);
		// Red on: an element check that reads the plan's box instead of the element's columns.
	}, 60_000);
});

describe('the kid check along a long element', () => {
	it('sees a kid cell by the far half of an element of 150 columns (an arch or a suspension bridge is one element)', async () => {
		const world = new FakeWorld();
		stage(world, { x0: 110, x1: 280, z0: 290, z1: 320 });
		world.set(260, LEVEL + 1, 308, 'stone'); // a kid's block, 8 from the road's column 140 of 150
		const cols = Array.from({ length: 150 }, (_, i) => ({ x: 120 + i, z: 300 }));
		const path = tempState('Roads', { town: townOf({ x: 100, z: 300 }, [piece('long', cols, [{ x: 120, y: LEVEL + 1, z: 300, b: 'gray_concrete' }])]) });
		const { h, body } = start(defOf(stubPlanner()), world, path, { at: { x: 120, z: 300 } });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		expect(h.file.town!.elements[0]).toMatchObject({ status: 'abandoned', why: 'kid cells near it' });
		expect(body.calls.filter((c) => c.fn === 'place')).toEqual([]);
		// Red on: a kid map centred on the element's first column with a radius of 80 (or 40): the far half is never looked at and this element is built.
	}, 60_000);
});

describe('the engine and a one-cell plan', () => {
	it('builds elements 100 blocks from a plan whose box is one cell, and the box goes to `past` as it is', async () => {
		const world = new FakeWorld();
		stage(world, { x0: 190, x1: 220, z0: 290, z1: 310 });
		const cols = [200, 201, 202].map((x) => ({ x, z: 300 }));
		const ops: Op[] = cols.map((c) => ({ x: c.x, y: LEVEL + 1, z: c.z, b: 'gray_concrete' }));
		const path = tempState('Roads', { town: townOf({ x: 100, z: 300 }, [piece('far', cols, ops)]) });
		const { h, body, log } = start(defOf(stubPlanner()), world, path, { at: { x: 200, z: 300 } });
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.stop();
		expect(body.calls.filter((c) => c.fn === 'place')).toHaveLength(3);
		expect(log.filter((e) => e.k === 'error')).toEqual([]);
		// The cooldown is over: the district moves to `past`, its box unchanged.
		const f = stateOf(path);
		f.town!.doneAt = 0;
		writeFileSync(path, JSON.stringify(f));
		const second = start(defOf(stubPlanner({ search: function* () { return { candidate: null, counts: { none: 1 }, tried: 0 }; } })), world, path, { at: { x: 200, z: 300 } });
		await wait(() => (second.h.file.past ?? []).length > 0, 30_000);
		await second.h.stop();
		expect(second.h.file.past).toEqual([{ x0: 100, x1: 101, z0: 300, z1: 301 }]);
		expect(second.log.filter((e) => e.k === 'error')).toEqual([]);
		// Red on: an engine that needs a box with an area (a division or a radius made of the box's size gives NaN or 0 for a one-cell box).
	}, 90_000);
});

describe('blasts show the bot\'s own effect', () => {
	const blastOf = async (blastFx?: string) => {
		const world = new FakeWorld();
		stage(world, { x0: 190, x1: 220, z0: 290, z1: 310 });
		const cols = [{ x: 200, z: 300 }];
		const path = tempState('Roads', { town: townOf({ x: 200, z: 300 }, [piece('cut', cols, [{ x: 200, y: LEVEL, z: 300, b: null }])]) });
		const { h, body } = start(defOf(stubPlanner(), { blasting: true, blastFx }), world, path, { at: { x: 200, z: 300 }, breakMany: true });
		await wait(() => doneOrAbandoned(h), 30_000);
		await h.stop();
		return body.calls.filter((c) => c.fn === 'fx').map((c) => (c.args[0] as { kind: string; tier?: number }));
	};

	it('blastFx names the block of the prime and the boom', async () => {
		const fx = await blastOf('tunnel_tnt');
		expect(fx.filter((f) => f.kind === 'prime' || f.kind === 'boom').map((f) => f.tier)).toEqual([blockId('tunnel_tnt'), blockId('tunnel_tnt')]);
		// Red on: an engine that ignores the option (flatten_tnt's id).
	}, 60_000);

	it('and the flattening TNT stays the default', async () => {
		const fx = await blastOf();
		expect(fx.filter((f) => f.kind === 'prime').map((f) => f.tier)).toEqual([blockId('flatten_tnt')]);
		// Red on: a default that changed.
	}, 60_000);
});

describe('a blast and the world around it', () => {
	/** A cut of five cells on the stage (`air`: five cells above the ground, which are already clear), a player 10 from it, a road bot. */
	async function cut(o: { air: boolean; anchor?: BotDef['anchor']; water?: boolean; wait?: number; player?: boolean }) {
		const world = new FakeWorld();
		stage(world, { x0: 190, x1: 220, z0: 290, z1: 310 });
		if (o.water) world.setNatural(202, LEVEL, 301, 'water'); // beside the middle cell
		const cols = [200, 201, 202, 203, 204].map((x) => ({ x, z: 300 }));
		const ops: Op[] = cols.map((c) => ({ x: c.x, y: o.air ? LEVEL + 3 : LEVEL, z: c.z, b: null }));
		const path = tempState('Roads', { town: townOf({ x: 200, z: 300 }, [piece('cut', cols, ops)]) });
		const noah = (b: { list: unknown[] }) => {
			b.list = [player({ id: 1, name: 'Noah', x: 215.5, y: LEVEL + 1, z: 300.5 })];
		};
		const { h, log } = start(defOf(stubPlanner(), { blasting: true, anchor: o.anchor ?? 'end' }), world, path, { at: { x: 200, z: 300 }, breakMany: true, setup: o.player === false ? undefined : (noah as never) });
		await wait(() => doneOrAbandoned(h), o.wait ?? 20_000);
		await h.stop();
		return { world, el: h.file.town!.elements[0], held: log.some((e) => e.k === 'blast-held') };
	}

	it('cells that are already air do not hold the road for a player nearby', async () => {
		const r = await cut({ air: true });
		expect(r).toMatchObject({ held: false, el: { status: 'done' } });
		// Red on: a hold judged on the whole batch before the cells are judged (a kid playing at the rim where a road starts holds every ground element, and the 30-minute give-up abandons the road).
	}, 60_000);

	it('but a cut that would really remove natural ground still does', async () => {
		const r = await cut({ air: false, wait: 3_000 });
		expect(r.held).toBe(true);
		expect(r.el.status).toBe('building');
		expect(r.world.blockName(r.world.getBlock(202, LEVEL, 300))).toBe('grass_block');
		// Red on: a hold that never happens (the blast goes off 10 blocks from a player).
	}, 60_000);

	it("a road bot counts the cuts the judge drops for liquid beside them; another bot's blast is unchanged", async () => {
		for (const [anchor, skipped] of [['end', 1], ['kid', 0]] as const) {
			const r = await cut({ air: false, anchor, water: true, player: false, wait: 30_000 });
			expect(r.held, anchor).toBe(false);
			expect(r.el, anchor).toMatchObject({ status: 'done', cleared: 4, skipped });
			expect(r.world.blockName(r.world.getBlock(202, LEVEL, 300)), anchor).toBe('grass_block'); // the pillar: nothing floods
			expect(r.world.blockName(r.world.getBlock(203, LEVEL, 300)), anchor).toBe('air');
		}
		// Red on: a drop that is not counted (the road is `finished` with a pillar in its bore, and only the walk check notices), or a count for every bot.
	}, 90_000);
});

describe("the planner's finish step and watched tags", () => {
	/** A planner whose one tag exists only once its `finish` has run, and counts the road ends in the world. */
	function tagged(calls: string[]): Planner {
		return stubPlanner({
			finish(t) {
				calls.push(`finish ${t.status}`);
				t.plan.link = { endId: 1, endKey: 'a', targetId: 2, targetKey: 'b', verified: true };
			},
			tags: {
				types: ['mark'], watches: ['road-end'], joinedAt: () => null,
				wanted: (t, _door, ctx) => (t.plan.link?.verified
					? [{ type: 'mark', key: `${t.id}/${t.elements[0].id}/mark`, box: [10, 70, 10, 10, 70, 10], data: { ends: ctx?.geo.query({ type: 'road-end' }).length ?? -1 } }]
					: []),
			},
		});
	}
	/** One element with one block to place, which takes a moment: the tag queue has gone through its first jobs by the time `finish` runs. */
	const finished = (): Town => townOf({ x: 100, z: 300 }, [piece('r0', [{ x: 100, z: 300 }], [{ x: 100, y: LEVEL + 1, z: 300, b: 'gray_concrete' }])]);
	const slow = (b: { placeImpl: () => Promise<boolean> }) => {
		b.placeImpl = () => new Promise((res) => setTimeout(() => res(true), 80));
	};
	const stageWorld = () => {
		const world = new FakeWorld();
		stage(world, { x0: 90, x1: 110, z0: 290, z1: 310 });
		return world;
	};

	it('runs once, before the district is done, and its result is tagged at once', async () => {
		const calls: string[] = [];
		const server = new FakeTagServer();
		const { h } = start(defOf(tagged(calls)), stageWorld(), tempState('Roads', { town: finished() }), { server, at: { x: 100, z: 300 }, setup: slow as never });
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.tagsIdle();
		await h.stop();
		expect(calls).toEqual(['finish building']);
		expect([...server.tags.values()].map((t) => t.key)).toEqual(['rt1/r0/mark']);
		// Red on: no finish call (no tag), a call after the status flips ('finish done'), a second call per cycle, or no sync after it
		// (the tag would wait for the next cycle, more than a minute away).
	}, 60_000);

	it('a producer setting a watched tag runs `wanted` again, and the tag is re-written', async () => {
		const server = new FakeTagServer();
		const { h } = start(defOf(tagged([])), stageWorld(), tempState('Roads', { town: finished() }), { server, at: { x: 100, z: 300 }, setup: slow as never });
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.tagsIdle();
		const mark = () => [...server.tags.values()].find((t) => t.type === 'mark')!;
		expect(mark().data.ends).toBe(0);
		server.seed('city', { type: 'road-end', key: 'c1/s/end-e', box: [20, 70, 20, 20, 70, 20], data: { segment: 's', dir: 'e', approach: [21, LEVEL + 1, 20], open: true } });
		await wait(() => mark().data.ends === 1, 5_000);
		await h.tagsIdle();
		await h.stop();
		expect(mark().data.ends).toBe(1);
		// Red on: a tagger that does not watch (the data stays 0 until the next cycle).
	}, 60_000);
});

describe('the state file', () => {
	it('keeps a link, an element\'s detail and the ends it gave up on; an older file still loads', () => {
		const path = tempState('Roads');
		const t = townOf({ x: 5, z: 6 }, [piece('r0', [{ x: 5, z: 6 }], [])], { link: { endId: 7, endKey: 'k', targetId: 8, targetKey: 'j', route: { runs: [], length: 0 } } });
		const f: TownFile = { v: 1, town: t, past: [], owned: {}, endBackoff: { 'bot/k': { n: 2, until: 99 } } };
		saveTownFile(path, f);
		expect(loadTownFile(path)).toEqual(f);
		saveTownFile(path, { v: 1, town: null, past: [], owned: {} });
		expect(loadTownFile(path).endBackoff).toBeUndefined();
	});

	it('a search that gives up on an end is remembered in the file, with no district yet', async () => {
		const path = tempState('Roads');
		const planner = stubPlanner({
			*search(ctx) {
				ctx.backoff.fail('bot/k');
				return { candidate: null, counts: { 'too-steep': 1 }, tried: 1 };
			},
		});
		const { h } = start(defOf(planner), new FakeWorld(), path);
		const saved = () => {
			try {
				return stateOf(path).endBackoff?.['bot/k'] ?? null;
			} catch {
				return null;
			}
		};
		const savedAtOnce = await wait(() => saved() !== null, 3_000); // before the bot is stopped (stopping saves too)
		await h.stop();
		expect(savedAtOnce).toBe(true);
		expect(saved()).toMatchObject({ n: expect.any(Number) });
		expect(stateOf(path).town).toBeNull();
		// Red on: an engine that saves only when it has a district (a restart would try the same end at once).
	}, 30_000);

	it('an end that fails waits 1, 2, 4, 8, 16 minutes, then 16 again; a clear forgets it', () => {
		const file: TownFile = { v: 1, town: null, past: [], owned: {} };
		let now = 1_000_000;
		const book = backoffBook(file, () => now);
		const waits: number[] = [];
		for (let i = 0; i < 7; i++) {
			book.fail('a');
			waits.push((file.endBackoff!.a.until - now) / 60_000);
			expect(book.blocked('a')).toBe(true);
			now = file.endBackoff!.a.until;
			expect(book.blocked('a')).toBe(false);
		}
		expect(waits).toEqual([1, 2, 4, 8, 16, 16, 16]);
		expect(book.blocked('b')).toBe(false);
		book.clear('a');
		expect(file.endBackoff).toEqual({});
		// Red on: a schedule that does not double (or doubles without a cap), a `blocked` that stays true at `until`.
	});

	it('an end given up for good (`fail(ref, true)`) is never tried again, and a clear still forgets it', () => {
		const file: TownFile = { v: 1, town: null, past: [], owned: {} };
		let now = 1_000_000;
		const book = backoffBook(file, () => now);
		book.fail('half-built', true);
		book.fail('late');
		now += 365 * 24 * 3_600_000;
		expect(book.blocked('half-built')).toBe(true);
		expect(book.blocked('late')).toBe(false);
		expect(loadAfter(file).endBackoff!['half-built'].until).toBe(Number.MAX_SAFE_INTEGER); // it survives the state file
		book.clear('half-built');
		expect(book.blocked('half-built')).toBe(false);
		// Red on: a `forever` that is ignored (a road with debris is tried again after a minute: a second, mostly parallel road).
	});
});
```

- [ ] **Step 2: Run it red.** (Lanes A and B must already be in the tree; R1's source edits not yet.)

```bash
cd bots && npx vitest run test/build/engine-road.test.ts
```
Expected: the file loads, **14 failed | 5 passed (19)** (`PASS (5) FAIL (14)` through the RTK hook), and `npx tsc --noEmit` complains `has no exported member 'backoffBook'`, `Type '"end"' is not assignable to type '"kid" | "last-district"'`, `'detail' does not exist in type 'Partial<TownElement>'`. The failures named: the judgeSafety/checkPlace tests (`expected { ok: false, tier: 'safety', … } to deeply equal { ok: true }`), the pier test (`expected [] to deeply equal [[151, 201, 301, 'stone_bricks']]`), the placeMany test (`expected [] to deeply equal [{ x: 151, … }]`), the hover tests (`expected [] to have a length of 3`), the anchor tests, the look-out test, blastFx, the finish/watch tests, the state-file tests. The five that pass need nothing new (for example the default blast effect and the strict bot that abandons an element near a kid cell).

- [ ] **Step 3: State, the op, the bot, the action.**

**Edit** `bots/src/build/engine/state.ts`

```ts old=bots/src/build/engine/state.ts count=1
	/** A city: its grid of blocks (absent for a village). */
	grid?: { x0: number; z0: number; n: number };
}
```

```ts new
	/** A city: its grid of blocks (absent for a village). */
	grid?: { x0: number; z0: number; n: number };
	/**
	 * A road bot's plan is one road between two things other bots tagged (its `box` is the start cell, one wide). The ids
	 * are the geotags it joins; the keys find them again when a producer re-creates one with a new id (`endBy`,
	 * `targetBy`: the producers' NameKeys, since a key is only unique per tagger).
	 */
	link?: {
		endId: number; endKey: string; targetId: number; targetKey: string;
		endBy?: string; targetBy?: string;
		/** The backoff key of the end (`Backoff`). */
		endRef?: string;
		/** The standing cell the road starts from, `[x, y, z]`. */
		start?: [number, number, number];
		/** The two districts it joins (their `data.town`, with the tagger): one link per pair. */
		districts?: [string, string];
		/** The road's half-width (1 or 2), for the walk check. */
		half?: number;
		/** The planner's own route (road-router's `Route`), kept so the walk check can run again after the build. */
		route?: unknown;
		/** Set by the planner's `finish`: whether the built road passed its walk check, and why not. */
		verified?: boolean; why?: string;
	};
}
```

**Edit** `bots/src/build/engine/state.ts`

```ts old=bots/src/build/engine/state.ts count=1
	/**
	 * How the element starts when a kid's cell is near its ground: 'abandon' it, 'trim' the columns near (lamps), or
	 * 'allow' it (a path that joins Noah's build). Unset: by kind (lamps trim, link allow, otherwise abandon).
	 */
	nearKid?: 'abandon' | 'trim' | 'allow';
}
```

```ts new
	/**
	 * How the element starts when a kid's cell is near its ground: 'abandon' it, 'trim' the columns near (lamps), or
	 * 'allow' it (a path that joins Noah's build). Unset: by kind (lamps trim, link allow, otherwise abandon).
	 */
	nearKid?: 'abandon' | 'trim' | 'allow';
	/** What the planner that owns this kind needs to draw it again (a road run): plain JSON, the engine never reads it. */
	detail?: Record<string, unknown>;
}
```

**Edit** `bots/src/build/engine/state.ts`

```ts old=bots/src/build/engine/state.ts count=1
	/** The ids of the districts that moved to `past`: their geotags are kept (the sweep only touches the current district's). */
	pastTowns?: string[];
}
```

```ts new
	/** The ids of the districts that moved to `past`: their geotags are kept (the sweep only touches the current district's). */
	pastTowns?: string[];
	/** Road ends (by `Backoff` key) that could not be routed or built: when to try each again (1, 2, 4, 8, 16 min). */
	endBackoff?: Record<string, EndBackoff>;
}

/** How many times an end failed in a row, and until when it is left alone. */
export interface EndBackoff { n: number; until: number }

/** The first wait after a failure; each further failure doubles it, up to 16 minutes. */
export const BACKOFF_BASE_MS = 60_000;
export const BACKOFF_MAX_DOUBLINGS = 4;

/** What a planner may ask about the ends it gave up on (kept in the state file, so a restart remembers). */
export interface Backoff {
	blocked(ref: string): boolean;
	/**
	 * Gives the end up: for the next wait of 1, 2, 4, 8, 16 minutes, or (`forever`) for good. A road left half-built
	 * (blocks placed) is never tried again: its debris is not natural, so a second route would detour round it and
	 * build a mostly parallel road, again and again.
	 */
	fail(ref: string, forever?: boolean): void;
	clear(ref: string): void;
}

export function backoffBook(file: TownFile, clock: () => number): Backoff {
	return {
		blocked: (ref) => (file.endBackoff?.[ref]?.until ?? 0) > clock(),
		fail(ref, forever = false) {
			const book = (file.endBackoff ??= {});
			const n = (book[ref]?.n ?? 0) + 1;
			book[ref] = { n, until: forever ? Number.MAX_SAFE_INTEGER : clock() + BACKOFF_BASE_MS * 2 ** Math.min(n - 1, BACKOFF_MAX_DOUBLINGS) };
		},
		clear(ref) {
			if (file.endBackoff) delete file.endBackoff[ref];
		},
	};
}
```

**Edit** `bots/src/build/engine/ops.ts`

```ts old=bots/src/build/engine/ops.ts count=1
/** One edit: place `b`, or clear the cell when `b` is null. */
export interface Op { x: number; y: number; z: number; b: string | null }
```

```ts new
/**
 * One edit: place `b`, or clear the cell when `b` is null. `over: 'water'` (a bridge generator's, for a pier) lets the
 * place go into a water cell; the engine accepts it only inside the element's own columns, never into lava.
 */
export interface Op { x: number; y: number; z: number; b: string | null; over?: 'water' }
```

**Edit** `bots/src/build/bots/bot.ts`

```ts old=bots/src/build/bots/bot.ts count=1
	/** Where its next search starts: the nearest kid (else spawn), or the middle of its last district. */
	anchor: 'kid' | 'last-district';
```

```ts new
	/**
	 * Where its next search starts: the nearest kid (else spawn), the middle of its last district, or (`'end'`, a road
	 * bot) the point its planner names (`Planner.anchor`: the nearest open road end). A road bot's plan is one road,
	 * so its box is a single cell and the engine reads kid cells and builds around each element instead of the box.
	 */
	anchor: 'kid' | 'last-district' | 'end';
	/** The block whose prime and boom effect shows a blast (default `flatten_tnt`; a road bot's tunnels use `tunnel_tnt`). */
	blastFx?: string;
```

- [ ] **Step 4: The safety layer.**

**Edit** `bots/src/brain2/types.ts`

```ts old=bots/src/brain2/types.ts count=1
	| { kind: 'place'; cell: Vec3; block: string; free?: boolean }
```

```ts new
	| { kind: 'place'; cell: Vec3; block: string; free?: boolean; over?: 'water' }
```

**Edit** `bots/src/brain2/safety.ts`

```ts old=bots/src/brain2/safety.ts count=1
		if (c.world.getBlock(x, y, z) !== 0) return no('cell not air');
```

```ts new
		const cur = c.world.getBlock(x, y, z);
		// A bridge's pier goes into water, never lava, and only where its generator said so (`over: 'water'`).
		const water = (a as { over?: string }).over === 'water' && c.world.isLiquid(cur) && c.world.blockName(cur) === 'water';
		if (cur !== 0 && !water) return no('cell not air');
```

**Edit** `bots/src/builder/builder.ts`

```ts old=bots/src/builder/builder.ts count=1
export function checkPlace(cell: Vec3, block: string, c: {
	world: WorldView; own: Ownership; kids: KidPos[]; stop: StopSignal; now: number; lastEditT: number | null; noEdits: boolean; halted: string | null; self?: Vec3;
}): Verdict {
	const v = judgeSafety({ kind: 'place', cell, block, free: true }, {
```

```ts new
export function checkPlace(cell: Vec3, block: string, c: {
	world: WorldView; own: Ownership; kids: KidPos[]; stop: StopSignal; now: number; lastEditT: number | null; noEdits: boolean; halted: string | null; self?: Vec3;
	/** A pier cell in water (a bridge generator's op): see judgeSafety. */
	over?: 'water';
}): Verdict {
	const v = judgeSafety({ kind: 'place', cell, block, free: true, over: c.over }, {
```

- [ ] **Step 5: The planner contract and the tag layer.**

**Edit** `bots/src/build/planners/planner.ts`

```ts old=bots/src/build/planners/planner.ts count=1
import type { Ownership } from '../../brain2/ownership.js';
import type { WorldView } from '../../port.js';
```

```ts new
import type { Ownership } from '../../brain2/ownership.js';
import type { GeotagView, WorldView } from '../../port.js';
```

**Edit** `bots/src/build/planners/planner.ts`

```ts old=bots/src/build/planners/planner.ts count=1
import type { PlacedBuilding, Town, TownElement, TownPlan } from '../engine/state.js';
```

```ts new
import type { Backoff, PlacedBuilding, Town, TownElement, TownPlan } from '../engine/state.js';
```

**Edit** `bots/src/build/planners/planner.ts`

```ts old=bots/src/build/planners/planner.ts count=1
	/** Kinds built in this bot's earlier districts (for 'once' buildings). */
	pastKinds: readonly string[];
}
```

```ts new
	/** Kinds built in this bot's earlier districts (for 'once' buildings). */
	pastKinds: readonly string[];
	/** The road ends this bot gave up on, and until when (a road bot only; saved in the state file). */
	backoff: Backoff;
}

/** What the engine tells a planner whose bot has `anchor: 'end'`, before its search. */
export interface AnchorCtx {
	world: WorldView;
	/** Where the engine would have looked from: the nearest kid, else the spawn. */
	from: Col;
	spawn: Vec3;
	backoff: Backoff;
	clock: () => number;
}

/** What the engine tells a planner when every element of its district is done or abandoned, before it counts as done. */
export interface FinishCtx {
	world: WorldView;
	backoff: Backoff;
	log: (o: Record<string, unknown>) => void;
	clock: () => number;
	save: () => void;
}

/** What `wanted` may read besides the district's state: the world and its geotags (a road's link finds its ends by key). */
export interface TagCtx { world: WorldView; geo: GeotagView }
```

**Edit** `bots/src/build/planners/planner.ts`

```ts old=bots/src/build/planners/planner.ts count=1
	wanted(t: Town, doorX: (b: PlacedBuilding) => number | null): WantedTag[];
```

```ts new
	wanted(t: Town, doorX: (b: PlacedBuilding) => number | null, ctx?: TagCtx): WantedTag[];
	/** Tag types whose being set by anyone (a producer re-creating a road end) runs `wanted` again: a link keeps its refs current. */
	readonly watches?: readonly string[];
```

**Edit** `bots/src/build/planners/planner.ts`

```ts old=bots/src/build/planners/planner.ts count=1
	/** Before the building at `at` starts: may move another building (and its streets) to `at` (Smart City asks Jev). */
	order?(t: Town, at: number, ctx: OrderCtx): Promise<void>;
```

```ts new
	/** Before the building at `at` starts: may move another building (and its streets) to `at` (Smart City asks Jev). */
	order?(t: Town, at: number, ctx: OrderCtx): Promise<void>;
	/**
	 * Only for a bot with `anchor: 'end'`: where its search starts, from the world's geotags (awaits their join). Null: the
	 * engine's own anchor (the nearest kid, else the spawn).
	 */
	anchor?(ctx: AnchorCtx): Promise<Col | null>;
	/** Once, when every element is done or abandoned and before the district is marked done: check the work, record failures (`ctx.backoff`). */
	finish?(t: Town, ctx: FinishCtx): void;
```

**Edit** `bots/src/build/engine/tagging.ts`

```ts old=bots/src/build/engine/tagging.ts count=1
		for (const w of o.tags.wanted(t, (b) => o.doorX(t, b))) {
```

```ts new
		for (const w of o.tags.wanted(t, (b) => o.doorX(t, b), { world: o.world, geo })) {
```

**Edit** `bots/src/build/engine/tagging.ts`

```ts old=bots/src/build/engine/tagging.ts count=1
	return {
		sync: () => enqueue('sync', syncJob),
		reconcile: () => enqueue('reconcile', reconcileJob),
		close() {
			closed = true;
			wake?.();
		},
```

```ts new
	// A planner that names tag types to watch (a link's ends) runs `wanted` again whenever anyone sets one: a producer that
	// re-creates an end under a new id gets the link's refs re-written. One pending job at a time, so a burst is one run.
	const watched = new Set(o.tags.watches ?? []);
	let kicked = false;
	const unwatch = watched.size
		? geo.on('set', (tag) => {
			if (!watched.has(tag.type) || kicked) return;
			kicked = true;
			enqueue('resync', async () => {
				kicked = false;
				await syncJob();
			});
		})
		: null;

	return {
		sync: () => enqueue('sync', syncJob),
		reconcile: () => enqueue('reconcile', reconcileJob),
		close() {
			closed = true;
			wake?.();
			unwatch?.();
		},
```

- [ ] **Step 6: The engine.** Apply the edits in this order (each `old` is unique unless its `count` says otherwise).

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
import { streetCols, type Box, type Col } from './geometry.js';
```

```ts new
import { ck, streetCols, type Box, type Col } from './geometry.js';
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
import { loadTownFile, nearKidOf, saveTownFile, type Town, type TownElement, type TownFile } from './state.js';
```

```ts new
import { backoffBook, loadTownFile, nearKidOf, saveTownFile, type Town, type TownElement, type TownFile } from './state.js';
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
/** Reach used to decide whether to move: a little under PLACE_MAX. */
const REACH = 4.4;
```

```ts new
/** How far past an element's own columns a road bot (anchor 'end') looks for Noah's builds and kid cells. */
export const ELEMENT_REACH = 24;

/** Reach used to decide whether to move: a little under PLACE_MAX. */
const REACH = 4.4;
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
	const file = loadTownFile(o.statePath);
```

```ts new
	const file = loadTownFile(o.statePath);
	const backoff = backoffBook(file, clock);
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
		kidBuilds = lenient.refresh(o.world, centre, r);
		builtAt = clock();
	};
```

```ts new
		kidBuilds = lenient.refresh(o.world, centre, r);
		builtAt = clock();
	};
	/**
	 * Where an element's look-out for Noah's builds is centred and how far it reaches: the district for most bots; for a
	 * road bot (anchor 'end', whose plan box is one cell, the road may run 160 blocks) the element's own columns and
	 * ELEMENT_REACH around them.
	 */
	const lookOuts = new WeakMap<TownElement, { centre: Col; r: number }>();
	const refreshAround = (t: Town, e: TownElement, cityR: number, force = false) => {
		let s = lookOuts.get(e);
		if (!s) {
			const cols = o.def.anchor === 'end' ? elementCols(e) : [];
			if (cols.length) {
				const x0 = Math.min(...cols.map((c) => c.x)), x1 = Math.max(...cols.map((c) => c.x));
				const z0 = Math.min(...cols.map((c) => c.z)), z1 = Math.max(...cols.map((c) => c.z));
				s = { centre: { x: Math.round((x0 + x1) / 2), z: Math.round((z0 + z1) / 2) }, r: Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2) + ELEMENT_REACH };
				lookOuts.set(e, s);
			}
		}
		refreshBuilds(s?.centre ?? t.plan.centre, s?.r ?? cityR, force);
	};
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
		const anchor = last
			? { x: Math.round((last.x0 + last.x1) / 2), z: Math.round((last.z0 + last.z1) / 2) }
			: kid ? { x: Math.round(kid.x), z: Math.round(kid.z) } : { x: Math.round(o.spawn.x), z: Math.round(o.spawn.z) };
```

```ts new
		const from = kid ? { x: Math.round(kid.x), z: Math.round(kid.z) } : { x: Math.round(o.spawn.x), z: Math.round(o.spawn.z) };
		// A bot whose plan is a line between things already in the world (anchor 'end') lets its planner say where to look from.
		const hinted = o.def.anchor === 'end' ? ((await planner.anchor?.({ world: o.world, from, spawn: o.spawn, backoff, clock })) ?? null) : null;
		if (stopped) return null;
		const anchor = hinted ?? (last ? { x: Math.round((last.x0 + last.x1) / 2), z: Math.round((last.z0 + last.z1) / 2) } : from);
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
rng: o.rng, blasting, pastKinds: file.pastKinds ?? [] };
```

```ts new
rng: o.rng, blasting, pastKinds: file.pastKinds ?? [], backoff };
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
		if (!found || !lastTer) {
			failedPlans++;
			return null;
		}
```

```ts new
		if (!found || !lastTer) {
			failedPlans++;
			// A road bot's search records the ends it gave up on: keep them across a restart.
			if (o.def.anchor === 'end') save();
			return null;
		}
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
		const tnt = blockId('flatten_tnt') ?? 0;
```

```ts new
		const tnt = blockId(o.def.blastFx ?? 'flatten_tnt') ?? 0;
```

The five look-out calls, and the forced one (`blastAway`, `fillWater`, `placeBatches` and `buildElement` read the district's centre today):

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=5
refreshBuilds(t.plan.centre, cityR);
```

```ts new
refreshAround(t, e, cityR);
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
refreshBuilds(t.plan.centre, cityR, true);
```

```ts new
refreshAround(t, e, cityR, true);
```

The kid check at an element's start (its look-out is the element's whole length, not 80 blocks from its first column: an arch or a suspension bridge is one element of up to 160 columns), and the blast's two changes (a player holds a blast only when it would cut something; a cut beside liquid is counted):

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
				const kids = new KidMap(o.world, own, cols[0], 80);
```

```ts new
				// A road bot's element may be long (an arch or a suspension bridge is one of up to 160 columns): look around the whole of it, as `refreshAround` does. Every other bot keeps its first column and 80.
				let at: Col = cols[0], lookR = 80;
				if (o.def.anchor === 'end') {
					const x0 = Math.min(...cols.map((c) => c.x)), x1 = Math.max(...cols.map((c) => c.x));
					const z0 = Math.min(...cols.map((c) => c.z)), z1 = Math.max(...cols.map((c) => c.z));
					at = { x: (x0 + x1) >> 1, z: (z0 + z1) >> 1 };
					lookR = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2) + kidDist + 1;
				}
				const kids = new KidMap(o.world, own, at, lookR);
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
			if (playerNear(batch)) {
				const p = nearestPlayer(batch);
				o.log({ k: 'blast-held', t: clock(), el: e.id, player: p?.name, dist: p ? Math.round(p.d) : null });
				return 'player';
			}
			const ok: Array<{ x: number; y: number; z: number; expect: number }> = [];
```

```ts new
			const ok: Array<{ x: number; y: number; z: number; expect: number }> = [];
			let beside = 0;
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
				else if (verdict.reason === 'kid body buffer') later.push(q);
			}
			if (ok.length) {
```

```ts new
				else if (verdict.reason === 'kid body buffer') later.push(q);
				// A road bot's cut beside liquid is dropped (nothing may flood): a pillar in the bore. Counted, so the road is not `finished` whole.
				else if (verdict.reason === 'touches liquid' && o.def.anchor === 'end') beside++;
			}
			// A player by the cells that would really be cut holds the blast; one by cells that are already air (a road's headroom over open ground) does not.
			if (ok.length && playerNear(ok)) {
				const p = nearestPlayer(ok);
				o.log({ k: 'blast-held', t: clock(), el: e.id, player: p?.name, dist: p ? Math.round(p.d) : null });
				return 'player';
			}
			e.skipped += beside;
			if (ok.length) {
```

The hover and reach (departure 5), then the placement into water (`overWater`, `looseOf` and their column sets):

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
	/** A spot to hover at, within reach of `cell`, clear of the body and of cells still to be placed; nearest first. */
	function hoverSpot(cell: Vec3, pending: ReadonlySet<string>): Vec3 | null {
```

```ts new
	/**
	 * A spot to hover at, within reach of `cell`, clear of the body and of cells still to be placed; nearest first. Only
	 * under open sky and out of the water, except in the `loose` columns (a road bot's own element: a pier's water, a bore).
	 */
	function hoverSpot(cell: Vec3, pending: ReadonlySet<string>, loose: ReadonlySet<string> | null = null): Vec3 | null {
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
				if (o.world.isLiquid(o.world.getBlock(fx, fy, fz)) || o.world.isLiquid(o.world.getBlock(fx, fy + 1, fz))) continue;
```

```ts new
				const inside = loose?.has(ck(fx, fz)) ?? false;
				if (!inside && (o.world.isLiquid(o.world.getBlock(fx, fy, fz)) || o.world.isLiquid(o.world.getBlock(fx, fy + 1, fz)))) continue;
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
				if (!openSky(o.world, fx, fz, fy)) continue;
```

```ts new
				if (!inside && !openSky(o.world, fx, fz, fy)) continue;
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
	async function reach(cell: Vec3, pending: ReadonlySet<string>): Promise<boolean> {
```

```ts new
	async function reach(cell: Vec3, pending: ReadonlySet<string>, loose: ReadonlySet<string> | null = null): Promise<boolean> {
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
		const spot = hoverSpot(cell, pending);
```

```ts new
		const spot = hoverSpot(cell, pending, loose);
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
	/** done / skip (never to be done) / wait (a kid in the way: put off) / pause (stop signal, --no-edits: leave the element as it is) / retry. */
```

```ts new
	/** The cells of each element's columns, for the two rules that name them (a placement into water, where a road bot may hover). */
	const colSets = new WeakMap<TownElement, Set<string>>();
	function colSetOf(e: TownElement): Set<string> {
		let s = colSets.get(e);
		if (!s) {
			s = new Set(elementCols(e).map((c) => ck(c.x, c.z)));
			colSets.set(e, s);
		}
		return s;
	}

	/**
	 * The columns a road bot (anchor 'end') may hover in even where water or a roof is over them: its own element's, the
	 * bore of a tunnel it blasted or the water by a pier it builds. Every other bot keeps to open sky and dry air.
	 */
	const looseOf = (e: TownElement): ReadonlySet<string> | null => (o.def.anchor === 'end' ? colSetOf(e) : null);

	/**
	 * Whether `op` is a placement into water that a bridge generator asked for (`over: 'water'`): the cell holds water
	 * (never lava) and lies in the element's own columns. The only way a build bot may put a block where water is; the
	 * place is still judged as any other (checkPlace with `over`).
	 */
	function overWater(op: Op, cur: number, e: TownElement): boolean {
		if (op.over !== 'water' || op.b === null || cur === 0 || o.world.blockName(cur) !== 'water') return false;
		return colSetOf(e).has(ck(op.x, op.z));
	}

	/** done / skip (never to be done) / wait (a kid in the way: put off) / pause (stop signal, --no-edits: leave the element as it is) / retry. */
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
		const cur = o.world.getBlock(op.x, op.y, op.z);
		const verdict = (): Verdict => op.b === null
```

```ts new
		const cur = o.world.getBlock(op.x, op.y, op.z);
		const wet = overWater(op, cur, e);
		const verdict = (): Verdict => op.b === null
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
			: checkPlace(cell, op.b, { world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT, noEdits: o.noEdits, halted: trip.halted, self: o.body.pose() });
```

```ts new
			: checkPlace(cell, op.b, { world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT, noEdits: o.noEdits, halted: trip.halted, self: o.body.pose(), over: wet ? 'water' : undefined });
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
		if (!(await reach(cell, pending))) {
```

```ts new
		if (!(await reach(cell, pending, looseOf(e)))) {
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
		} else if (cur !== 0) {
			return o.world.blockName(cur) === op.b ? 'done' : 'skip';
		}
```

```ts new
		} else if (cur !== 0 && !wet) {
			return o.world.blockName(cur) === op.b ? 'done' : 'skip';
		}
```

The fast path:

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
			const go: Array<{ x: number; y: number; z: number; name: string }> = [];
			const defer: number[] = [];
```

```ts new
			const go: Array<{ x: number; y: number; z: number; name: string; expect?: number }> = [];
			const defer: number[] = [];
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
				const cur = o.world.getBlock(op.x, op.y, op.z);
				if (cur !== 0) {
					if (o.world.blockName(cur) !== op.b) skipped++;
					continue;
				}
				const cell = { x: op.x, y: op.y, z: op.z };
				const v = checkPlace(cell, op.b, { world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT: null, noEdits: o.noEdits, halted: trip.halted, self: o.body.pose() });
```

```ts new
				const cur = o.world.getBlock(op.x, op.y, op.z);
				const wet = overWater(op, cur, e);
				if (cur !== 0 && !wet) {
					if (o.world.blockName(cur) !== op.b) skipped++;
					continue;
				}
				const cell = { x: op.x, y: op.y, z: op.z };
				const v = checkPlace(cell, op.b, { world: o.world, own, kids: kidsNow(), stop, now: clock(), lastEditT: null, noEdits: o.noEdits, halted: trip.halted, self: o.body.pose(), over: wet ? 'water' : undefined });
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
				cells.add(k);
				go.push({ ...cell, name: op.b });
```

```ts new
				cells.add(k);
				// A pier cell replaces water: placeMany only writes where the cell still holds what it was told to expect.
				go.push({ ...cell, name: op.b, ...(wet ? { expect: cur } : {}) });
```

The cycle: a link's refs follow the ends it joins, and a planner may check its finished work.

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
	async function once(): Promise<void> {
		const prev = file.town;
```

```ts new
	async function once(): Promise<void> {
		// A link's refs follow the ends it joins, which their producers may have re-created since the last cycle.
		tagger?.sync();
		const prev = file.town;
```

**Edit** `bots/src/build/engine/engine.ts`

```ts old=bots/src/build/engine/engine.ts count=1
		if (t.status !== 'done') {
			t.status = 'done';
			t.doneAt = clock();
			save();
```

```ts new
		if (t.status !== 'done') {
			// A planner that checks its finished work (a road's walk check) does it now, before the district counts as done.
			planner.finish?.(t, { world: o.world, backoff, log: o.log, clock, save });
			t.status = 'done';
			t.doneAt = clock();
			save();
			tagger?.sync();
```

- [ ] **Step 7: Typecheck and run it green, then the neighbours.**

```bash
cd bots && npx tsc --noEmit && ../node_modules/.bin/eslint src/build src/brain2 src/builder test/build
npx vitest run test/build/engine-road.test.ts
```
Expected: `TypeScript: No errors found`, eslint silent, `Tests  25 passed (25)` (about 25 s: the two "unreachable" tests wait for the engine's own give-up, and the held-blast test waits 3 s for a hold). Then the directory, which exercises every other bot through the changed engine (city, town, estate, water, hold, golden, engine-tags all unchanged):
```bash
npx vitest run test/build
```
Expected: 21 files, all green (181 existing + 25 new tests; about 2.5 minutes). `test/build/engine-tags.test.ts` is the one to watch: "a restart makes zero creates" must still pass with the new `tagger.sync()` at the start of each cycle.

- [ ] **Step 8: Instrument check.** The tests are only worth what they fail on. Save `mutate.mjs` and `mut-r1.mjs` (below) in your scratch directory (not in the repo), then from the scratch copy's root:

```bash
node $SCRATCH/mutate.mjs "$S" test/build/engine-road.test.ts $SCRATCH/mut-r1.mjs
```
Each line must say `RED`. Every mutant of this table was run on the finished tree and was red (the failing test is named):

| Mutant | What it breaks | Red test(s) |
|---|---|---|
| M1a `safety.ts` ignores `over` | a water cell is accepted without asking | judgeSafety accepts… ; checkPlace passes `over` |
| M1b `safety.ts` accepts any liquid | lava accepted | judgeSafety accepts… |
| M2 `checkPlace` drops `over` | the engine's place is judged as air-only | checkPlace… ; the pier ; the placeMany ; the hover test |
| M3a `overWater` ignores the element's columns | water outside the element gets a block | the pier ; the placeMany |
| M3b `overWater` ignores `op.over` | a plain place into water is allowed | the pier ; the placeMany |
| M3c `overWater` drops the water-name check | lava is offered to the judge (a `refused` line) | the pier (judgeSafety is the second wall: lava never gets a block either way) |
| M4 / M4b `placeBatches` without `expect` / without `wet` | the SDK's `placeMany` would write nothing; the cell is never sent | the placeMany |
| M5 / M5b look-out ignores the element / radius short by 24 | a kid's build 100 blocks away is not found | the kid look-out (dormant for the strict roads bot: `refreshBuilds` returns early for it; the live look-out is M12) |
| M6a / M6b `anchor` never asked / asked of every bot | the search starts at the kid / the City bot is asked | both anchor tests |
| M7 `blastFx` ignored | the blast shows flatten TNT | blastFx |
| M8a / M8c `finish` never called / called after the status flips | no tag / `finish done` | the finish test |
| M9 no watch | the link keeps a dead id | the watched-tag test |
| M10 / M10b backoff linear / uncapped | not 1, 2, 4, 8, 16, 16 | the state-file test |
| M11 no save after a failed search | the ends given up on are lost on restart | the state-file test (it waits for the file **before** stopping the bot, because stopping saves too) |
| M12 / M12b / M12c the element-start kid map's radius is a constant 40 / centred on the first column / for no bot | a kid cell by the far half of a 150-column element is not seen | the long-element test (the plan's earlier `80` to `40` mutant was GREEN: nothing pinned the radius) |
| M13 `judgeSafety` skips the kid checks when `over` is water | a pier cell beside a kid's block, or over water he placed | the kid-buffer-over-water test |
| M14 / M14b the hold judged on the whole batch / never | air cells hold the road for a player nearby / a real cut never does | the two blast-hold tests |
| M15 / M15b a drop beside liquid is not counted / counted for every bot | the pillar goes unnoticed / another bot's skipped count changes | the blast-beside-liquid test |
| M16 `fail(ref, true)` is not for good | a road with debris is tried again after a minute | the state-file `forever` test, and R3's "giving up" test |
| H1–H4 hover never loose / always loose / `looseOf` null / sky check back | water and bore cells unreachable, or any roof allowed | the three hover tests |

Two mutants are **equivalent** and are not claimed: removing the second `tagger?.sync()` (after `finish`) changes nothing visible, because the sync queued when the last element finished reads `wanted` a few microtask hops later, after `finish` has run; it stays as a guard against that hop count changing. (The per-cycle `tagger?.sync()` at the top of `once()` is likewise only observable a minute later; the watch test covers the same need.)

```js
// Instrument check. node mutate.mjs ROOT 'TEST FILES' mutants.mjs [ID,ID]
// ROOT is a scratch copy of the repo; mutants.mjs exports default [{id, file, old, new}] (file relative to ROOT). Each mutant is applied,
// the tests run, the file restored; RED = a test failed (the instrument sees it), GREEN = it survived (a plan failure unless named equivalent).
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
const [root, tests, spec, only] = process.argv.slice(2);
const muts = (await import(spec)).default;
const logFile = `${process.env.TMPDIR ?? '/tmp'}/mutate-${process.pid}.out`;
for (const m of muts) {
	if (only && !only.split(',').includes(m.id)) continue;
	const p = `${root}/${m.file}`;
	const orig = readFileSync(p, 'utf8');
	const n = orig.split(m.old).length - 1;
	if (n < 1) {
		console.log(`${m.id}: NOT APPLICABLE (${n} matches)`);
		continue;
	}
	writeFileSync(p, orig.split(m.old).join(m.new));
	try {
		execSync(`cd ${root}/bots && npx vitest run ${tests} > ${logFile} 2>&1`, { timeout: 1800000 });
	} catch {
		// a failing run exits non-zero: that is the point
	}
	writeFileSync(p, orig);
	const text = readFileSync(logFile, 'utf8');
	const fails = [...text.matchAll(/FAIL\s+(\S+)\s+>\s+(.*)/g)].map((x) => x[2].slice(0, 70));
	const sum = (text.match(/Tests\s+.*$/m) ?? [''])[0];
	console.log(`${m.id}: ${fails.length || /failed/.test(text) ? 'RED' : 'GREEN (mutant survived)'} | ${sum.trim()} | ${[...new Set(fails)].slice(0, 3).join(' ; ')}`);
}
```

```js
const E = 'bots/src/build/engine/engine.ts';
export default [
	{ id: 'M1a', file: 'bots/src/brain2/safety.ts', old: "(a as { over?: string }).over === 'water' &&", new: 'true &&' },
	{ id: 'M1b', file: 'bots/src/brain2/safety.ts', old: " && c.world.blockName(cur) === 'water'", new: '' },
	{ id: 'M2', file: 'bots/src/builder/builder.ts', old: ', over: c.over }', new: ' }' },
	{ id: 'M3a', file: E, old: 'return colSetOf(e).has(ck(op.x, op.z));', new: 'return true;' },
	{ id: 'M3b', file: E, old: "if (op.over !== 'water' || op.b === null", new: 'if (op.b === null' },
	{ id: 'M3c', file: E, old: " || o.world.blockName(cur) !== 'water') return false;", new: ') return false;' },
	{ id: 'M4', file: E, old: '...(wet ? { expect: cur } : {})', new: '' },
	{ id: 'M4b', file: E, old: 'const wet = overWater(op, cur, e);\n\t\t\t\tif (cur !== 0 && !wet) {', new: 'const wet = false;\n\t\t\t\tif (cur !== 0 && !wet) {' },
	{ id: 'M5', file: E, old: "const cols = o.def.anchor === 'end' ? elementCols(e) : [];", new: 'const cols: Col[] = [];' },
	{ id: 'M5b', file: E, old: '+ ELEMENT_REACH }', new: '- ELEMENT_REACH }' },
	{ id: 'M6a', file: E, old: "const hinted = o.def.anchor === 'end' ?", new: 'const hinted = false ?' },
	{ id: 'M6b', file: E, old: "const hinted = o.def.anchor === 'end' ?", new: 'const hinted = true ?' },
	{ id: 'M7', file: E, old: "blockId(o.def.blastFx ?? 'flatten_tnt')", new: "blockId('flatten_tnt')" },
	{ id: 'M8a', file: E, old: 'planner.finish?.(t, { world: o.world, backoff, log: o.log, clock, save });', new: '' },
	{ id: 'M8c', file: E, old: "planner.finish?.(t, { world: o.world, backoff, log: o.log, clock, save });\n\t\t\tt.status = 'done';", new: "t.status = 'done';\n\t\t\tplanner.finish?.(t, { world: o.world, backoff, log: o.log, clock, save });" },
	{ id: 'M9', file: 'bots/src/build/engine/tagging.ts', old: 'const watched = new Set(o.tags.watches ?? []);', new: 'const watched = new Set<string>();' },
	{ id: 'M10', file: 'bots/src/build/engine/state.ts', old: 'BACKOFF_BASE_MS * 2 ** Math.min(n - 1, BACKOFF_MAX_DOUBLINGS)', new: 'BACKOFF_BASE_MS * n' },
	{ id: 'M10b', file: 'bots/src/build/engine/state.ts', old: 'Math.min(n - 1, BACKOFF_MAX_DOUBLINGS)', new: '(n - 1)' },
	{ id: 'M11', file: E, old: "if (o.def.anchor === 'end') save();", new: '' },
	{ id: 'M12', file: E, old: 'lookR = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2) + kidDist + 1;', new: 'lookR = 40;' },
	{ id: 'M12b', file: E, old: 'at = { x: (x0 + x1) >> 1, z: (z0 + z1) >> 1 };', new: 'at = cols[0];' },
	{ id: 'M12c', file: E, old: "if (o.def.anchor === 'end') {\n\t\t\t\t\tconst x0 = Math.min(...cols.map", new: "if (false as boolean) {\n\t\t\t\t\tconst x0 = Math.min(...cols.map" },
	{ id: 'M13', file: 'bots/src/brain2/safety.ts', old: "if (!c.helpBuild && (cls === 'kid' || c.own.kidNeighbour(x, y, z, 1))) return no('kid cell buffer');", new: "if (!c.helpBuild && !water && (cls === 'kid' || c.own.kidNeighbour(x, y, z, 1))) return no('kid cell buffer');" },
	{ id: 'M14', file: E, old: 'if (ok.length && playerNear(ok)) {', new: 'if (playerNear(batch)) {' },
	{ id: 'M14b', file: E, old: 'if (ok.length && playerNear(ok)) {', new: 'if (false) {' },
	{ id: 'M15', file: E, old: "else if (verdict.reason === 'touches liquid' && o.def.anchor === 'end') beside++;", new: '' },
	{ id: 'M15b', file: E, old: "else if (verdict.reason === 'touches liquid' && o.def.anchor === 'end') beside++;", new: "else if (verdict.reason === 'touches liquid') beside++;" },
	{ id: 'M16', file: 'bots/src/build/engine/state.ts', old: 'forever ? Number.MAX_SAFE_INTEGER : ', new: '' },
	{ id: 'H1', file: E, old: 'const inside = loose?.has(ck(fx, fz)) ?? false;', new: 'const inside = false;' },
	{ id: 'H2', file: E, old: 'const inside = loose?.has(ck(fx, fz)) ?? false;', new: 'const inside = true;' },
	{ id: 'H3', file: E, old: "(o.def.anchor === 'end' ? colSetOf(e) : null)", new: 'null' },
	{ id: 'H4', file: E, old: 'if (!inside && !openSky(o.world, fx, fz, fy)) continue;', new: 'if (!openSky(o.world, fx, fz, fy)) continue;' },
];
```

**Phase commit (integrator), R1.** Run from the worktree root with explicit paths (never `git add -A`; no probe or scratch file is in the tree). The commit message starts `feat(engine): road bot support ...`; end it with the two trailers of the header.
```bash
git add bots/src/build/engine/state.ts bots/src/build/engine/ops.ts bots/src/build/engine/engine.ts bots/src/build/engine/tagging.ts \
  bots/src/build/planners/planner.ts bots/src/build/bots/bot.ts bots/src/brain2/types.ts bots/src/brain2/safety.ts bots/src/builder/builder.ts \
  bots/test/build/road-fixture.ts bots/test/build/engine-road.test.ts
git commit -m "feat(engine): anchor 'end', per-element look-outs, Op.over water, blastFx, finish and watched tags" -- <the same paths>
```

---

## Task R3: the roads planner, its link tag, the `roads` bot, the panel row and the wiring tests

**Files:**
- Create: `bots/src/build/planners/roads.ts` (`roadPlanner()` and its pure helpers)
- Create: `bots/src/build/planners/road-tags.ts` (`roadLinkTags` as `ROAD_TAGS`, `linkTags`, `resolveId`, `withRoadTags`)
- Create: `bots/src/build/bots/roads.ts` (`roadsBot`)
- Modify: `bots/src/build/bots/index.ts` (registration), `bots/panel/lib.ts` (`BOT_TYPES` row)
- Create: `bots/test/build/roads-planner.test.ts`, `bots/test/build/road-tags.test.ts`, `bots/test/build/roads-engine.test.ts`, `bots/test/build/roads-plan-walk.test.ts`
- Create: `bots/test/build/road-real.ts` (the planner's pipeline on any world, shared with R6's scene finder), `bots/test/build/roads-real-terrain.test.ts` (the composition on the real generated terrain)
- Modify: `bots/test/build/bots.test.ts` (the generic wiring tests run the roads bot on the road fixture), `bots/test/build/city-tags.test.ts` (the list of tagging bots)

**Interfaces (exact):**
```ts
// planners/roads.ts
export const REACH = 160, SEAM_MARGIN = 24, FACT_MARGIN = 24, ELEMENT_MAX = 60, TRIES = 3;
export interface Site { tag: GeoTag; ref: string; district: string; kind: 'end' | 'door'; at: Col; y: number }
export interface RoadCandidate { end: Site; target: Site; route: Route; half: number; elements: TownElement[] }
export interface RoadDetail { i0: number; i1: number; half: number; skipLast: boolean }   // an element's `detail`
export function roadPlanner(): Planner<RoadCandidate>;
export function sitesOf(ctx: { world: WorldView; backoff: Backoff }): { ends: Site[]; doors: Site[]; joined: Set<string> } | null;
export function pairsOf(sites, from: Col, r: number, counts?: Record<string, number>): Array<{ end: Site; target: Site }>;
export function blockedBy(terrain: Terrain): (x: number, z: number) => boolean;   // WorldFacts' isBlocked
export function warm(facts: WorldFacts, box: Box): Generator<void>;
export function plannedWorld(world: WorldView, ops: readonly Op[]): WorldView;
export function chunkRun(run: Run): Run[];  export function sectionCols(run: Run, half: number): Col[];
export function fitBridge(run: Run, facts: Pick<WorldFacts, 'top' | 'waterTop'>, half: number): Run | null;
export function bridgeRoom(run: Run, half: number): Op[];   // a bridge's deck cell and the 4 above it across the width, clears, top down
export function roadElements(route: Route, half: number, landsOnDoor: boolean): TownElement[];
export function roadOps(e: TownElement, t: Pick<Town, 'plan'>, style: RoadStyle, world: WorldView): Op[] | null;
// planners/road-tags.ts
export function linkTags(t: Town, doorX: unknown, ctx?: TagCtx): WantedTag[];
export function resolveId(geo: GeotagView | undefined, key: string, by: string | undefined, fallback: number): number;
export const ROAD_TAGS: PlannerTags;   // { types: ['link'], watches: ['road-end', 'door'], wanted: linkTags, joinedAt: () => null }
export const withRoadTags: <C>(p: Planner<C>) => Planner<C>;
// bots/roads.ts
export const roadsBot: BotDef;
```

How it works (spec §3.1 to §3.3, §3.8, with the departures above):

- **The cycle.** `anchor` (awaits `ready`, then the nearest open end to the kid or the spawn) → `search` (a sync generator): `sitesOf` lists the open ends (`isOpenRoadEnd`; a valid `approach`; not within 24 of the world's edge; not backed off; **its road block still there**: a tag is a claim) and the unlinked doors; `pairsOf` gives each end within the search radius its nearest **other district's open end within 160**, else the nearest unlinked door of another district, never a pair of districts that already has a link, cheapest first (`distance + 2·|Δy|`); at most 3 are routed per search, each failure is `backoff.fail(end.ref)` and counted by reason (`too-steep`, `unroutable`, `edge`, `bridge span`, `tunnel`, `bridge`, `plan: …`).
- **Routing one pair** (`attempt`): the box of the two standing cells plus 24; a `Terrain` over its own `KidMap` (the engine's is centred on the anchor and the pair may lie 160 away); `WorldFacts(world, blockedBy(terrain))` cached per box across the engine's radius retries and dropped at the next cycle (`anchor` resets it); `warm` reads the columns in slices; `routeRoad`; each bridge run through `fitBridge`; elements; **the plan is walked**: every element's ops are made and applied to a `plannedWorld`, and `verifyRoute` must pass on it. Only then is it a candidate.
- **Elements.** Each run is cut by `splitRun` into pieces of at most 60 columns (an arch or a suspension bridge stays whole), each an element of kind `road-ground | road-tunnel | road-bridge` with `cols` = the piece's centre line and a ring of `half + 1` (so the engine's kid check and its "over water only inside the element" rule see the whole cross-section), `nearKid: 'abandon'`, and `detail = { i0, i1, half, skipLast }`. The route itself is in `plan.link.route`; `roadOps` rebuilds an element's edits from it **when the element starts** (so from the world as it is then): ground via `gradedOps` over the whole path's `footprint`, tunnel via `tunnelOps`, bridge via `bridgeOps`. A generator that refuses (the world changed) gives no edits and the walk check after the build fails the road. When the road lands on a **door**, the last column (the door's own path block, already there) is left out.
- **After the build** `finish` checks that every element is `done` with nothing skipped and runs `verifyRoute` on the real road; `link.verified` and `link.why` say what happened; a failure backs the end off (1, 2, 4, 8, 16 minutes), **for good when the road left blocks behind** (any block placed or cleared: its debris is not natural, so a second route would detour round it and build a mostly parallel road, again and again; only deleting the end's entry from `endBackoff` in the state file frees it); a success forgets it. A tunnel or a bridge the generators refuse when its element starts (the world changed since the plan) abandons the elements after it.
- **The tag** (`road-tags.ts`): one `link`, only when `verified`, keyed `<town>/<last element>/link`, box = the start's standing cell, refs = the **current** ids of the two tags found by key and tagger (so a re-created end is followed; the plan's ids stay when the tag is gone), data `{ ends, by, districts, state: 'done', town, runs, length }` re-sent in full on every change, never throws.

- [ ] **Step 1: Write the tests.** Four files for the planner, its tag, the bot end to end and the plan's walk, and the two edits to existing tests.

```ts file=bots/test/build/roads-planner.test.ts
// The road planner on the fake world: which pair it picks from the geotags, what it plans between two City districts with a
// lake and a hill between them, and how it gives up (a seam end, a stale end, a pair already linked, too steep: 1, 2, 4, 8, 16
// minutes). The router, the walk check and the generators are other tasks' modules; here only what this planner does with them.
import { describe, expect, it } from 'vitest';
import { blockId, isOpenRoadEnd } from 'minicraft-bot';
import { Ownership } from '../../src/brain2/ownership.js';
import { drive, Slicer } from '../../src/shared/slice.js';
import { backoffBook, type Town, type TownFile } from '../../src/build/engine/state.js';
import { KidMap, Terrain } from '../../src/build/engine/terrain.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { rulesSelector } from '../../src/build/selectors/selector.js';
import type { DecideCtx, SearchCtx } from '../../src/build/planners/planner.js';
import { blockedBy, bridgeRoom, chunkRun, pairsOf, plannedWorld, roadElements, roadOps, roadPlanner, sectionCols, sitesOf, warm, type RoadCandidate, type RoadDetail } from '../../src/build/planners/roads.js';
import { WorldFacts, type Route, type Run } from '../../src/build/planners/road-router.js';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { district } from './city-fixture.js';
import { GAP, LEVEL, roadWorld, seedDistrict, SPAWN } from './road-fixture.js';

const STYLE = CITY_STYLES[0];
const ZROW = GAP.z0 + 24 + 2;

/** The context the engine gives a search, on `world`, at `anchor`, with its own backoff book. */
function ctxOf(world: ReturnType<typeof roadWorld>['world'], file: TownFile, clock: () => number, anchor = { x: 93, z: ZROW }, maxR = 160): DecideCtx {
	const own = new Ownership(world, () => ({}));
	const terrain = new Terrain({ world, own, spawn: SPAWN, kids: new KidMap(world, own, anchor, 220), avoid: [] });
	const base: SearchCtx = {
		world, own, spawn: SPAWN, anchor, minR: 0, maxR, terrain, style: STYLE, styleOverride: null, styles: CITY_STYLES, rng: () => 0.5, blasting: true,
		pastKinds: [], backoff: backoffBook(file, clock),
	};
	return { ...base, olderBoxes: [], selector: rulesSelector, log: () => undefined, clock, stopped: () => false };
}

const fileOf = (): TownFile => ({ v: 1, town: null, past: [], owned: {} });

/** What the engine does before and during a search: the planner's anchor, then the search driven in slices. */
async function search(planner: ReturnType<typeof roadPlanner>, ctx: DecideCtx) {
	const hint = await planner.anchor!({ world: ctx.world, from: ctx.anchor, spawn: ctx.spawn, backoff: ctx.backoff, clock: ctx.clock });
	const r = await drive(planner.search(ctx), new Slicer());
	return { hint, r: r! };
}

describe('the pair', () => {
	it("the anchor is the nearest open end, and the pair is two different districts' east and west rims", async () => {
		const { world } = roadWorld();
		const ctx = ctxOf(world, fileOf(), () => 1_000_000, { x: 100, z: 330 });
		const planner = roadPlanner();
		const { hint, r } = await search(planner, ctx);
		expect(hint).toEqual({ x: 93, z: ZROW }); // A's east rim, the row nearest to (100, 330)
		expect(r.candidate, JSON.stringify('counts' in r ? r.counts : {})).toBeTruthy();
		const { end, target } = r.candidate as RoadCandidate;
		expect(end.district).not.toBe(target.district);
		expect([end.tag.key.split('/').at(-1), target.tag.key.split('/').at(-1)].sort()).toEqual(['end-e', 'end-w']);
		expect(Math.abs(end.at.x - target.at.x)).toBe(76);
		expect(end.tag.data.open).toBe(true);
		// Red on: a pair that ignores districts (an end joined to its own district's), or a target that is not the nearest.
	}, 120_000);

	it('pairsOf: another district\'s open end before any door, only a door when no end is left; never beyond 160 blocks', () => {
		const { world, server } = roadWorld();
		const sites = sitesOf({ world, backoff: backoffBook(fileOf(), () => 1) })!;
		const pairs = pairsOf(sites, { x: 93, z: ZROW }, 160);
		expect(pairs.length).toBeGreaterThan(0);
		expect(pairs.every((p) => p.target.kind === 'end')).toBe(true);
		const costs = pairs.map((p) => Math.hypot(p.end.at.x - p.target.at.x, p.end.at.z - p.target.at.z) + 2 * Math.abs(p.end.y - p.target.y));
		expect(costs).toEqual([...costs].sort((a, b) => a - b));
		// Only doors left: the ends of B are closed by a link of someone else's (open = no link references it).
		for (const e of server.view().query({ type: 'road-end' }).filter((t) => t.key.startsWith('tnB/'))) {
			server.seed('someone', { type: 'link', box: e.box, data: { refs: [e.id] } });
		}
		const after = pairsOf(sitesOf({ world, backoff: backoffBook(fileOf(), () => 1) })!, { x: 93, z: ZROW }, 160);
		expect(after.length).toBeGreaterThan(0);
		expect(after.every((p) => p.target.kind === 'door' && p.target.district.endsWith('tnB'))).toBe(true);
		// Red on: a target list that mixes doors in before ends, or one that offers a closed end.
	});

	it('a road is never longer than 160 blocks: a district farther than that from every other has no pair', () => {
		const { world, server } = roadWorld();
		seedDistrict(world, server, 'mayor', district(2, { x0: 400, z0: 296, y: LEVEL, id: 'tnC' }));
		const sites = sitesOf({ world, backoff: backoffBook(fileOf(), () => 1) })!;
		const counts: Record<string, number> = {};
		const pairs = pairsOf(sites, { x: 400, z: 322 }, 160, counts);
		expect(pairs.filter((p) => p.end.tag.key.startsWith('tnC/'))).toEqual([]);
		expect(counts['no target']).toBeGreaterThan(0);
		// Red on: no reach limit (C's rims would be joined to B's, 177 blocks away).
	});

	it('an end within 24 blocks of the world\'s edge (the seam) is never listed', () => {
		const { world, server } = roadWorld();
		// A district hard against the west edge of the world (its west rim is at x = 2).
		seedDistrict(world, server, 'mayor', district(2, { x0: 3, z0: 420, y: LEVEL, id: 'tnW' }));
		const sites = sitesOf({ world, backoff: backoffBook(fileOf(), () => 1) })!;
		const keys = sites.ends.map((s) => s.tag.key);
		expect(keys.filter((k) => k.startsWith('tnW/') && k.endsWith('end-e'))).toHaveLength(3);
		expect(sites.ends.filter((s) => s.tag.key.startsWith('tnW/')).every((s) => s.at.x >= 24)).toBe(true);
		expect(sites.ends.some((s) => s.tag.key.startsWith('tnW/') && s.tag.key.endsWith('end-w'))).toBe(false);
		// Red on: no seam margin (the end-w rims at x = 2 are listed).
	});

	it('a road block that is gone makes its end stale: a claim, not a fact', () => {
		const { world, server } = roadWorld();
		const e = server.view().query({ type: 'road-end' }).find((t) => t.key === 'tnA/street-h1-1/end-e')!;
		const open = (w: typeof world) => sitesOf({ world: w, backoff: backoffBook(fileOf(), () => 1) })!.ends.some((s) => s.tag.id === e.id);
		expect(open(world)).toBe(true);
		world.setNatural(e.box[0], e.box[1], e.box[2], 0);
		expect(open(world)).toBe(false);
		// Red on: no look at the world (the end stays listed).
	});

	it('one link per pair of districts: once joined, their other ends are left alone', async () => {
		const { world, server } = roadWorld();
		const ctx = ctxOf(world, fileOf(), () => 1_000_000);
		const first = await search(roadPlanner(), ctx);
		const { end, target } = first.r.candidate as RoadCandidate;
		server.seed('roads', { type: 'link', box: end.tag.box, data: { refs: [end.tag.id, target.tag.id], districts: [end.district, target.district] } });
		// The two ends are closed now, and so is every other pair of these two districts.
		const again = await search(roadPlanner(), ctxOf(world, fileOf(), () => 1_000_000));
		expect(again.r.candidate).toBeNull();
		expect(isOpenRoadEnd({ geotags: world.geotags! }, world.geotags!.get(end.tag.id)!)).toBe(false);
		// Red on: no district-pair rule (the next end of A is routed to the next end of B: a road for every rim).
	}, 120_000);
});

describe('a plan: two districts, a lake and a hill between them', () => {
	async function plan() {
		const w = roadWorld();
		const file = fileOf();
		const ctx = ctxOf(w.world, file, () => 1_000_000);
		const planner = roadPlanner();
		const { r } = await search(planner, ctx);
		expect(r.candidate, JSON.stringify('counts' in r ? r.counts : {})).toBeTruthy();
		const decided = await planner.decide(r.candidate as RoadCandidate, ctx);
		return { ...w, planner, ctx, c: r.candidate as RoadCandidate, ...decided };
	}

	it('a one-cell box at the start, the two tags it joins, elements of at most 60 columns in order, one of each kind', async () => {
		const { plan: p, elements, c, A, B, server } = await plan();
		const start = c.route.runs[0].cols[0];
		expect(p.box).toEqual({ x0: start.x, x1: start.x + 1, z0: start.z, z1: start.z + 1 });
		expect(p.link).toMatchObject({ endKey: c.end.tag.key, targetKey: c.target.tag.key, endId: c.end.tag.id, targetId: c.target.tag.id, half: 2 });
		expect(p.link!.start).toEqual([c.end.at.x, c.end.y + 1, c.end.at.z]);
		expect(p.link!.districts).toEqual([c.end.district, c.target.district]);
		expect(server.view().get(p.link!.endId)!.key).toBe(p.link!.endKey);
		expect([A.id, B.id]).toContain(c.end.tag.key.split('/')[0]);
		expect(elements.length).toBeGreaterThanOrEqual(3);
		expect(elements.map((e) => e.id)).toEqual(elements.map((_, i) => `r${i}-${(e0(elements, i))}`));
		const kinds = elements.map((e) => e.kind);
		expect(kinds).toContain('road-bridge');
		expect(kinds).toContain('road-tunnel');
		for (const e of elements) {
			expect(e.cols!.length).toBeGreaterThan(0);
			expect(e.nearKid).toBe('abandon');
			const d = e.detail as unknown as RoadDetail;
			expect(d.i1 - d.i0).toBeLessThanOrEqual(60);
		}
		// Elements follow the route end to end: each starts where the last stopped, the first at the start and the last at the end.
		const spans = elements.map((e) => e.detail as unknown as RoadDetail);
		expect(spans[0].i0).toBe(0);
		for (let i = 1; i < spans.length; i++) expect(spans[i].i0).toBe(spans[i - 1].i1);
		expect(spans.at(-1)!.i1).toBe(c.route.length);
		const flat = c.route.runs.flatMap((r) => r.cols);
		expect(flat[0]).toEqual(start);
		for (let i = 1; i < flat.length; i++) expect(Math.abs(flat[i].x - flat[i - 1].x) + Math.abs(flat[i].z - flat[i - 1].z)).toBe(1);
		// Red on: a plan box with an area, elements that skip or repeat a column, or a route with no tunnel or no bridge (the fixture's lake and hill span the whole stage: the road must go through them).
	}, 120_000);

	const e0 = (els: Array<{ kind: string }>, i: number) => els[i].kind.slice('road-'.length);

	it('every element is drawn by the planner, and the whole plan walks in the world it will make (not in the one it starts from)', async () => {
		const { world, elements, c, planner, ctx } = await plan();
		const t = { id: 't', style: STYLE.name, plan: { link: { route: c.route } } } as unknown as Town;
		const all = elements.flatMap((e) => planner.ops!(e, t, STYLE, { world, own: ctx.own, blasting: true }) ?? []);
		expect(all.length).toBeGreaterThan(100);
		expect(verifyRoute(plannedWorld(world, all), c.route, c.half)).toEqual({ ok: true });
		expect(verifyRoute(world, c.route, c.half).ok).toBe(false); // nothing built yet: the lake, the hill
		expect(roadOps({ ...elements[0], kind: 'street' }, t, STYLE, world)).toBeNull(); // not one of mine
		// Water is only ever entered by a pier cell that asks (and those have water under the deck of a bridge): no op places into water without `over`.
		for (const op of all) if (op.b !== null && world.isLiquid(world.getBlock(op.x, op.y, op.z))) expect(op.over, `${op.x},${op.y},${op.z}`).toBe('water');
		// Red on: a plannedWorld that ignores the ops (the second expectation fails), or a planner that returns the ops of another element kind.
	}, 120_000);

	it('the road lands on a door by leaving its last column (the door\'s own path block) out of the build', () => {
		const { world } = roadWorld();
		const cols = Array.from({ length: 10 }, (_, i) => ({ x: 60 + i, z: 290 }));
		const route: Route = { runs: [{ kind: 'ground', cols, y: Array(10).fill(LEVEL), ground: Array(10).fill(LEVEL) }], length: 10 };
		const t = { plan: { link: { route } } } as unknown as Town;
		const reach = (door: boolean) => roadOps(roadElements(route, 1, door)[0], t, STYLE, world)!.reduce((m, o) => Math.max(m, o.x), 0);
		expect(reach(false)).toBe(69);
		expect(reach(true)).toBeLessThan(69);
		// Red on: a trim that is not applied to a door (the engine would refuse the path block as not natural: a skipped edit, an unverified road), or applied to an end.
	});

	it('a tunnel or a bridge the generators refuse when its element starts abandons the elements after it', async () => {
		const { world, elements, c, planner, ctx, plan: p } = await plan();
		const t = { id: 't', style: STYLE.name, plan: p, elements, status: 'building', t: 0 } as unknown as Town;
		const i = elements.findIndex((e) => e.kind === 'road-tunnel');
		const tunnel = c.route.runs.find((r) => r.kind === 'tunnel')!;
		const mid = tunnel.cols[Math.floor(tunnel.cols.length / 2)];
		world.setNatural(mid.x, tunnel.y[Math.floor(tunnel.y.length / 2)] + 2, mid.z, 'lava'); // lava in the bore: the generator refuses it now
		expect(planner.ops!(elements[0], t, STYLE, { world, own: ctx.own, blasting: true })!.length).toBeGreaterThan(0); // the ground before it is drawn
		for (const e of elements.slice(0, i)) e.status = 'done'; // built by now
		const built = elements.slice(0, i).map((e) => e.status);
		expect(planner.ops!(elements[i], t, STYLE, { world, own: ctx.own, blasting: true })).toEqual([]);
		expect(elements.slice(0, i).map((e) => e.status)).toEqual(built); // what was built stays built
		expect(elements[i].status).toBe('todo'); // the refused element itself finishes with nothing to do (the engine marks it)
		expect(elements.slice(i + 1).map((e) => [e.status, e.why])).toEqual(elements.slice(i + 1).map(() => ['abandoned', 'the road cannot be finished']));
		// Red on: a refusal that lets the road go on (the rest is built: a half road with debris), or one that also abandons what came before.
	}, 120_000);
});

describe("a bridge's room", () => {
	const mk = (alongX: boolean): Run => ({
		kind: 'bridge', bridge: 'deck', y: [70, 70, 71, 71], ground: [60, 60, 60, 60], floor: [50, 50, 50, 50],
		cols: Array.from({ length: 4 }, (_, i) => (alongX ? { x: 10 + i, z: 5 } : { x: 5, z: 10 + i })),
	});

	it('is the deck cell and the four above it across the width, cleared top down, along either axis', () => {
		for (const alongX of [true, false]) {
			const ops = bridgeRoom(mk(alongX), 1);
			expect(ops, String(alongX)).toHaveLength(4 * 3 * 5);
			expect(ops.every((o) => o.b === null)).toBe(true);
			expect(ops.map((o) => o.y)).toEqual(ops.map((o) => o.y).sort((a, b) => b - a));
			expect([Math.min(...ops.map((o) => o.y)), Math.max(...ops.map((o) => o.y))]).toEqual([70, 75]);
			const third = ops.filter((o) => (alongX ? o.x === 12 : o.z === 12));
			expect(new Set(third.map((o) => (alongX ? o.z : o.x)))).toEqual(new Set([4, 5, 6]));
			expect(third.filter((o) => o.y === 75)).toHaveLength(3);
		}
		// Red on: a room that clears the centre line only, the deck's own cell only, or fewer than four above it (leaves over a bridge fail the plan walk's headroom).
	});

	it('is part of what a bridge element is asked to do, and the plan walk sees it: leaves over the lake do not refuse the pair', async () => {
		const { world } = roadWorld();
		for (let z = 278; z <= 366; z++) for (let y = LEVEL + 1; y <= LEVEL + 4; y++) world.setNatural(114, y, z, 'spruce_leaves');
		const { r } = await search(roadPlanner(), ctxOf(world, fileOf(), () => 1_000_000));
		const c = r.candidate as RoadCandidate | null;
		expect(c, JSON.stringify('counts' in r ? r.counts : {})).toBeTruthy();
		const el = c!.elements.find((e) => e.kind === 'road-bridge')!;
		const ops = roadOps(el, { plan: { link: { route: c!.route } } } as unknown as Town, STYLE, world)!;
		expect(ops.slice(0, 10).every((o) => o.b === null)).toBe(true); // the clears come first
		expect(ops.some((o) => o.b === null && o.x === 114 && o.y === LEVEL + 3)).toBe(true);
		// Red on: a bridge element that only places (the leaves stay over the deck: the plan walk's headroom refuses every pair, or the built road fails its walk).
	}, 120_000);
});

describe('what the plan keeps clear of', () => {
	it("keeps 12 blocks from a kid's cell: the pair whose road would pass it is not the one planned", async () => {
		const { world } = roadWorld();
		world.set(160, LEVEL + 1, GAP.z0 + 2, 'stone'); // his block, 9 from the first row's west rim
		const { r } = await search(roadPlanner(), ctxOf(world, fileOf(), () => 1_000_000));
		const c = r.candidate as RoadCandidate;
		expect(c, JSON.stringify('counts' in r ? r.counts : {})).toBeTruthy();
		for (const run of c.route.runs) for (const col of run.cols) expect(Math.hypot(col.x - 160, col.z - (GAP.z0 + 2)), `${col.x},${col.z}`).toBeGreaterThan(12);
		// Red on: facts that leave out the kid cells and their 12 blocks (the first pair, on that row, is planned through them).
	}, 120_000);

	it('walks the plan before it is built: a rock the tunnel cannot clear refuses the pair', async () => {
		const { world } = roadWorld();
		// A wall of bedrock across the whole hill (the stage's full width), as high as a tunnel is.
		for (let z = 278; z <= 366; z++) for (let y = LEVEL; y <= LEVEL + 4; y++) world.setNatural(146, y, z, 'bedrock');
		const file = fileOf();
		const { r } = await search(roadPlanner(), ctxOf(world, file, () => 1_000_000));
		expect(r.candidate).toBeNull();
		expect(Object.keys(file.endBackoff ?? {}).length).toBe(3);
		// Red on: a planner that does not walk its plan (it plans a tunnel with a bedrock block in it, and the build would stop at it).
	}, 120_000);

	it("the road is as wide as the narrower of the two roads' tags: 1 or 2", async () => {
		const { world, server } = roadWorld();
		for (const t of server.view().query({ type: 'road' }).filter((x) => x.key.startsWith('tnB/'))) server.seed('baron', { type: 'road', key: t.key, box: t.box, data: { ...t.data, half: 1 } });
		const ctx = ctxOf(world, fileOf(), () => 1_000_000);
		const planner = roadPlanner();
		const { r } = await search(planner, ctx);
		const c = r.candidate as RoadCandidate;
		expect(c.half).toBe(1);
		expect((await planner.decide(c, ctx)).plan.link!.half).toBe(1);
		// Red on: a width taken from one end only, or the wider.
	}, 120_000);
});

describe('the columns the router reads', () => {
	it('what is off limits: a kid\'s cell and its 12 blocks (over water too), anything built, the edge; ground and water are free', () => {
		const { world } = roadWorld();
		world.set(100, LEVEL, 300, 'stone'); // a block the bot placed
		const own = new Ownership(world, () => ({ [`100,${LEVEL},300`]: blockId('stone')! }));
		const blockedNow = () => blockedBy(new Terrain({ world, own, spawn: SPAWN, kids: new KidMap(world, own, { x: 114, z: 300 }, 60), avoid: [] }));
		const plain = blockedNow();
		expect([plain(60, 300), plain(112, 296)]).toEqual([false, false]); // dry ground, and a lake column (water is for the road to cross)
		world.set(118, LEVEL + 1, 300, 'stone'); // a kid's block, over the lake
		const blocked = blockedNow();
		expect(blocked(112, 296)).toBe(true); // the same lake column, 7 from his block
		expect(blocked(106, 300)).toBe(true); // on the bank, 12
		expect(blocked(105, 300)).toBe(true); // 13: the ring is one wider than the engine's 12 (an element's columns reach one past the road)
		expect(blocked(104, 300)).toBe(false); // 14
		expect(blocked(100, 300)).toBe(true); // built by a bot
		expect(blocked(-1, 5)).toBe(true);
		expect(blocked(512, 5)).toBe(true);
		// Red on: a rule that leaves the kid's ring off over water (the second line), that blocks water or trees (a road may not cross a lake), that forgets what the bots built, or a ring of 12 (the 13 and 14 lines: the engine would abandon a road planned at 12 from its start).
	});

	it('gives the clock back every 48 columns while it reads a box, and reads what the router asks', () => {
		const { world } = roadWorld();
		const facts = new WorldFacts(world, () => false);
		expect([...warm(facts, { x0: 60, x1: 70, z0: 310, z1: 319 })]).toHaveLength(2);
		expect(facts.cached).toBe(110);
		expect([facts.top(112, 296), facts.waterTop(112, 296), facts.top(60, 300), facts.waterTop(60, 300)]).toEqual([LEVEL - 6, LEVEL - 1, LEVEL, null]);
		// Red on: a warm-up that never yields (a 40,000-column read would hold the event loop for seconds), or that reads nothing.
	});
});

describe('runs and their elements', () => {
	const ground = (n: number): Run => ({ kind: 'ground', cols: Array.from({ length: n }, (_, i) => ({ x: i, z: 5 })), y: Array.from({ length: n }, (_, i) => i), ground: Array.from({ length: n }, (_, i) => i - 1) });

	it('a run of more than 60 columns is cut evenly into parts of at most 60 that rejoin to the whole', () => {
		for (const n of [60, 61, 120, 121, 159]) {
			const parts = chunkRun(ground(n));
			expect(Math.max(...parts.map((p) => p.cols.length)), String(n)).toBeLessThanOrEqual(60);
			expect(parts.flatMap((p) => p.cols)).toEqual(ground(n).cols);
			expect(parts.flatMap((p) => p.y)).toEqual(ground(n).y);
			expect(parts.flatMap((p) => p.ground)).toEqual(ground(n).ground);
			expect(parts.length, String(n)).toBe(Math.ceil(n / 60));
			expect(Math.max(...parts.map((p) => p.cols.length)) - Math.min(...parts.map((p) => p.cols.length)), String(n)).toBeLessThanOrEqual(1);
		}
		// Red on: a cut that is not even (a 61-column run as 60 + 1: a stub of one column that is its own element), or one that drops or repeats a column.
	});

	it('an arch or a suspension bridge stays one piece: its design spans the whole run', () => {
		const big = { ...ground(100), kind: 'bridge' as const };
		expect(chunkRun({ ...big, bridge: 'arch' })).toHaveLength(1);
		expect(chunkRun({ ...big, bridge: 'suspension' })).toHaveLength(1);
		expect(chunkRun({ ...big, bridge: 'pier' }).length).toBe(2);
		// Red on: chunking every bridge (towers and arches would be cut in two).
	});

	it('an element\'s columns are the run\'s cross-section and a ring of one more', () => {
		const cols = sectionCols(ground(3), 2);
		expect(cols).toHaveLength(9 * 7); // x from -3 to 5, z from 2 to 8
		const set = new Set(cols.map((c) => `${c.x},${c.z}`));
		expect(set.size).toBe(cols.length);
		for (const x of [-3, 5]) for (const z of [2, 8]) expect(set.has(`${x},${z}`)).toBe(true);
		expect(set.has('-4,5')).toBe(false);
		// Red on: columns of the centre line only (the engine's kid check and its rule that a pier cell lies in the element would miss the sides).
	});
});

describe('giving up', () => {
	it('at most 3 ends are routed a search, the cheapest pairs first, and each failure is counted', async () => {
		const { world } = roadWorld({ bLevel: LEVEL + 30 });
		const file = fileOf();
		const r = (await search(roadPlanner(), ctxOf(world, file, () => 1_000_000))).r;
		expect('counts' in r && r.counts['too-steep']).toBe(3);
		expect('counts' in r && r.tried).toBe(3);
		expect(Object.keys(file.endBackoff!)).toEqual(['mayor/tnA/street-h0-1/end-e', 'mayor/tnA/street-h1-1/end-e', 'mayor/tnA/street-h2-1/end-e']);
		// Red on: no cap (every end is routed), or pairs not in order of cost.
	}, 120_000);

	it('a pair that is too steep is left alone for 1, 2, 4, 8, 16 minutes, then 16 again', async () => {
		// One end on each side, so the two are the only candidates: each fails as a start, and neither is a target for the other once it has.
		const middle = (w: { type: string; key: string }) => w.key === 'tnA/street-h1-1/end-e' || w.key === 'tnB/street-h1-0/end-w';
		const { world } = roadWorld({ bLevel: LEVEL + 30, keep: middle });
		const file = fileOf();
		let now = 1_000_000;
		const ctxAt = () => ctxOf(world, file, () => now);
		const first = await search(roadPlanner(), ctxAt());
		expect('counts' in first.r && first.r.counts['too-steep']).toBe(2);
		const refs = Object.keys(file.endBackoff!);
		expect(refs).toHaveLength(2);
		const [e1] = refs;
		const minutes = () => (file.endBackoff![e1].until - now) / 60_000;
		expect([file.endBackoff![e1].n, minutes()]).toEqual([1, 1]);
		// 30 s later neither is tried again.
		now += 30_000;
		const idle = await search(roadPlanner(), ctxAt());
		expect('counts' in idle.r && idle.r.counts).toEqual({ 'no open end': 1 });
		expect(file.endBackoff![e1].n).toBe(1);
		// Then each time the wait is over, the same end fails again and waits twice as long.
		const waits: number[] = [];
		for (let i = 0; i < 6; i++) {
			now = file.endBackoff![e1].until;
			await search(roadPlanner(), ctxAt());
			waits.push(minutes());
		}
		expect(waits).toEqual([2, 4, 8, 16, 16, 16]);
		expect(file.endBackoff![e1].n).toBe(7);
		// Red on: a search that does not record the failure (n stays 0), one that tries a blocked end, or a schedule that does not double.
	}, 300_000);

	it('an end that finally gets through is forgotten (`finish` clears it); a failed walk check remembers it, for good when blocks were left', () => {
		const file = fileOf();
		let now = 1_000_000;
		const backoff = backoffBook(file, () => now);
		const planner = roadPlanner();
		const world = roadWorld().world;
		// A road of three columns on the stage's level ground: it walks.
		const route: Route = { runs: [{ kind: 'ground', cols: [60, 61, 62].map((x) => ({ x, z: 290 })), y: [LEVEL, LEVEL, LEVEL], ground: [LEVEL, LEVEL, LEVEL] }], length: 3 };
		const run = (e: Partial<{ status: 'done' | 'abandoned'; skipped: number; placed: number }>) => {
			const t = {
				id: 't', style: STYLE.name, status: 'building', t: 0,
				plan: { centre: { x: 0, z: 0 }, plazaY: LEVEL, style: STYLE.name, segments: [], buildings: [], lamps: [], box: { x0: 0, x1: 1, z0: 0, z1: 1 }, link: { endId: 1, endKey: 'k', targetId: 2, targetKey: 'j', endRef: 'mayor/k', route, half: 1 } },
				elements: [{ id: 'r0-ground', kind: 'road-ground', label: 'x', status: 'done', next: 0, placed: 1, cleared: 0, skipped: 0, ...e }],
			} as unknown as Town;
			planner.finish!(t, { world, backoff, log: () => undefined, clock: () => now, save: () => undefined });
			return t.plan.link!;
		};
		const bad = run({ status: 'abandoned' });
		expect(bad).toMatchObject({ verified: false });
		expect(bad.why).toContain('r0-ground');
		expect(backoff.blocked('mayor/k')).toBe(true);
		// A road that left blocks behind (placed 1) is given up for good: a second route would detour round the first one's debris.
		now += 24 * 3_600_000;
		expect(backoff.blocked('mayor/k')).toBe(true);
		// One that placed and cleared nothing is an ordinary failure: tried again after the minute.
		backoff.clear('mayor/k');
		const idle = run({ status: 'abandoned', placed: 0 });
		expect(idle.verified).toBe(false);
		expect(backoff.blocked('mayor/k')).toBe(true);
		now += 61_000;
		expect(backoff.blocked('mayor/k')).toBe(false);
		const skipped = run({ skipped: 2 });
		expect(skipped.verified).toBe(false);
		backoff.clear('mayor/k');
		const ok = run({});
		expect(ok.verified).toBe(true);
		expect(backoff.blocked('mayor/k')).toBe(false);
		// And a built road whose floor is gone does not pass: the walk is real.
		world.setNatural(61, LEVEL, 290, 0);
		const holed = run({});
		expect(holed.verified).toBe(false);
		expect(holed.why).toContain('61,290');
		expect(backoff.blocked('mayor/k')).toBe(true);
		// Red on: a finish that trusts the engine's `done` (an abandoned or skipping element still verified), that skips the walk, that does not record the failure, that retries a road with debris after a minute (the 24-hour line), or that gives up for good a road that built nothing (the 61-second line).
	});
});
```

```ts file=bots/test/build/road-tags.test.ts
// The road bot's one tag: a `link` for a finished, verified road, with the ends' current ids (found by key), idempotent, never throwing.
import { describe, expect, it } from 'vitest';
import { isOpenRoadEnd } from 'minicraft-bot';
import { parseTagKey, tagSignature } from '../../src/build/engine/tagging.js';
import type { Town, TownElement } from '../../src/build/engine/state.js';
import { element } from '../../src/build/planners/planner.js';
import { linkTags, ROAD_TAGS, resolveId, withRoadTags } from '../../src/build/planners/road-tags.js';
import type { Route } from '../../src/build/planners/road-router.js';
import { roadPlanner } from '../../src/build/planners/roads.js';
import { FakeTagServer, FakeWorld } from '../fake-port.js';
import { LEVEL } from './road-fixture.js';

const route: Route = {
	runs: [{ kind: 'ground', cols: [{ x: 93, z: 322 }, { x: 94, z: 322 }], y: [LEVEL, LEVEL], ground: [LEVEL, LEVEL] }, { kind: 'bridge', cols: [{ x: 95, z: 322 }], y: [LEVEL], ground: [LEVEL - 1], bridge: 'deck' }],
	length: 3,
};

/** A road that is built and verified: its plan names the two tags it joins. */
function road(o: { verified?: boolean; skipped?: number; status?: TownElement['status']; endId?: number; targetId?: number } = {}): Town {
	const els = [element('r0-ground', 'road-ground', 'x', {}), element('r1-bridge', 'road-bridge', 'x', {})];
	for (const e of els) Object.assign(e, { status: o.status ?? 'done', skipped: o.skipped ?? 0, placed: 4 });
	return {
		id: 'rd1', style: 's', status: 'building', t: 0, elements: els,
		plan: {
			centre: { x: 93, z: 322 }, plazaY: LEVEL, style: 's', segments: [], buildings: [], lamps: [], box: { x0: 93, x1: 94, z0: 322, z1: 323 },
			link: {
				endId: o.endId ?? 11, endKey: 'tnA/street-h1-1/end-e', endBy: 'mayor', targetId: o.targetId ?? 22, targetKey: 'tnB/street-h1-0/end-w', targetBy: 'baron',
				endRef: 'mayor/tnA/street-h1-1/end-e', start: [93, LEVEL + 1, 322], districts: ['mayor:tnA', 'baron:tnB'], half: 2, route, verified: o.verified ?? true,
			},
		},
	};
}

/** The world's two ends, made by two producers, with ids of their own. */
function ends() {
	const server = new FakeTagServer();
	const a = server.seed('mayor', { type: 'road-end', key: 'tnA/street-h1-1/end-e', box: [92, LEVEL, 322, 92, LEVEL, 322], data: { segment: 'h1-1', dir: 'e', approach: [93, LEVEL + 1, 322], open: true } });
	const b = server.seed('baron', { type: 'road-end', key: 'tnB/street-h1-0/end-w', box: [170, LEVEL, 322, 170, LEVEL, 322], data: { segment: 'h1-0', dir: 'w', approach: [169, LEVEL + 1, 322], open: true } });
	return { server, a, b };
}

describe('the link tag', () => {
	it('is written only for a road that is whole and verified', () => {
		const { server } = ends();
		const ctx = { world: new FakeWorld(), geo: server.view() };
		expect(linkTags(road(), null, ctx)).toHaveLength(1);
		expect(linkTags(road({ verified: false }), null, ctx)).toEqual([]);
		const unset = road();
		delete unset.plan.link!.verified;
		expect(linkTags(unset, null, ctx)).toEqual([]);
		expect(linkTags(road({ skipped: 1 }), null, ctx)).toEqual([]);
		expect(linkTags(road({ status: 'abandoned' }), null, ctx)).toEqual([]);
		const bare = road();
		bare.plan.link = undefined;
		expect(linkTags(bare, null, ctx)).toEqual([]);
		expect(linkTags({ ...road(), elements: [] }, null, ctx)).toEqual([]);
		// Red on: a tag for an unverified, skipped, abandoned or empty road (the walk check would not matter).
	});

	it("is keyed the engine's way, so its sweep keeps it and its orphan report ignores it", () => {
		const [t] = linkTags(road(), null);
		expect(t.type).toBe('link');
		expect(t.key).toBe('rd1/r1-bridge/link');
		expect(parseTagKey(t.key)).toEqual({ town: 'rd1', element: 'r1-bridge', role: 'link' });
		expect(t.box).toEqual([93, LEVEL + 1, 322, 93, LEVEL + 1, 322]);
		expect(t.visible ?? false).toBe(false);
		expect(t.data).toMatchObject({ ends: ['tnA/street-h1-1/end-e', 'tnB/street-h1-0/end-w'], state: 'done', length: 3, districts: ['mayor:tnA', 'baron:tnB'], town: 'rd1' });
		expect(t.data.runs).toEqual([['ground', 2], ['bridge', 1]]);
		// Red on: the recipe's `link:<end key>` (the engine's parser reads that as a town named `link:tnA`).
	});

	it("names the ends' ids as the world has them now, whoever made them, and the plan's ids when it cannot find them", () => {
		const { server, a, b } = ends();
		const geo = server.view();
		const ctx = { world: new FakeWorld(), geo };
		expect(linkTags(road({ endId: 1, targetId: 2 }), null, ctx)[0].data.refs).toEqual([a.id, b.id]);
		// No such tag in the world (it was removed): the plan's own ids stay.
		server.tags.delete(b.id);
		expect(linkTags(road({ endId: 1, targetId: 2 }), null, ctx)[0].data.refs).toEqual([a.id, 2]);
		// A tag of the same key by another producer is not the end: the tagger counts.
		server.seed('someoneelse', { type: 'road-end', key: 'tnB/street-h1-0/end-w', box: [1, 1, 1, 1, 1, 1], data: { open: true } });
		expect(resolveId(geo, 'tnB/street-h1-0/end-w', 'baron', 2)).toBe(2);
		expect(resolveId(geo, 'tnB/street-h1-0/end-w', 'someoneelse', 2)).not.toBe(2);
		expect(resolveId(undefined, 'k', 'x', 7)).toBe(7);
		// Red on: refs copied from the plan (the first expectation), or a lookup by key alone (the tagger test).
	});

	it('closes the ends it joins, and a producer re-creating one is followed: the same state gives the same tag until the world changes', () => {
		const { server, a, b } = ends();
		const geo = server.view();
		const view = { geotags: geo };
		const ctx = { world: new FakeWorld(), geo };
		const first = linkTags(road(), null, ctx)[0];
		expect(linkTags(road(), null, ctx).map(tagSignature)).toEqual([first].map(tagSignature));
		const link = server.seed('roads', first);
		expect(isOpenRoadEnd(view, geo.get(a.id)!)).toBe(false);
		expect(isOpenRoadEnd(view, geo.get(b.id)!)).toBe(false);
		// The City bot after a restart: the same end, a new id. The link's refs name a dead tag: the end reads open.
		void server.removeTag('baron', b.id);
		const b2 = server.seed('baron', { type: 'road-end', key: 'tnB/street-h1-0/end-w', box: b.box, data: b.data });
		expect(isOpenRoadEnd(view, geo.get(b2.id)!)).toBe(true);
		const again = linkTags(road(), null, { world: new FakeWorld(), geo })[0];
		expect(again.data.refs).toEqual([a.id, b2.id]);
		expect(tagSignature(again)).not.toBe(tagSignature(first));
		server.seed('roads', again);
		expect(isOpenRoadEnd(view, geo.get(b2.id)!)).toBe(false);
		expect(server.tags.get(link.id)!.data.refs).toEqual([a.id, b2.id]);
		// Red on: a link that keeps the old id (the end stays open: the roads bot would build it again).
	});

	it('never throws: a throw in `wanted` would switch tagging off for the session', () => {
		const bad = road();
		bad.plan.link!.start = [-5, LEVEL, 322];
		expect(linkTags(bad, null)).toEqual([]);
		const noRoute = road();
		noRoute.plan.link!.route = undefined;
		expect(linkTags(noRoute, null)[0].data.runs).toEqual([]);
		const nan = road();
		nan.plan.link!.start = [Number.NaN, 1, 1];
		expect(linkTags(nan, null)).toEqual([]);
		// Red on: a `wanted` without its try/catch (the first expectation throws a RangeError from boxOf).
	});

	it('fits a tag: a road of 160 columns in 40 runs is well under 4 KiB, and the key never depends on the ends\' keys', () => {
		const t = road();
		const runs = Array.from({ length: 40 }, (_, i) => ({ kind: i % 2 ? 'bridge' : 'ground', cols: Array.from({ length: 4 }, (_, k) => ({ x: i * 4 + k, z: 5 })), y: [1, 1, 1, 1], ground: [1, 1, 1, 1] }));
		t.plan.link!.route = { runs, length: 160 } as unknown as Route;
		t.plan.link!.endKey = `${'t'.repeat(30)}/${'e'.repeat(10)}/end-w`;
		const [tag] = linkTags(t, null);
		expect(JSON.stringify(tag.data).length).toBeLessThan(2000);
		expect(tag.key.length).toBeLessThanOrEqual(64);
	});

	it('the planner carries it: a type the sweep may remove, the ends it watches, no joined road end', () => {
		expect(ROAD_TAGS.types).toEqual(['link']);
		expect(ROAD_TAGS.watches).toEqual(['road-end', 'door']);
		expect(ROAD_TAGS.joinedAt(road())).toBeNull();
		expect(withRoadTags(roadPlanner()).tags).toBe(ROAD_TAGS);
		// Red on: a tag type list that omits `link` (the sweep would never remove a stale link) or no watch (refs go stale).
	});
});
```

```ts file=bots/test/build/roads-engine.test.ts
// The Roads bot end to end on the fake world: two City districts' tags, a lake and a hill between them. It picks the pair,
// plans, the engine builds it (blasting the tunnel, a pier bridge over the water), the real road is walked again, one link
// is written, and a restart edits nothing. Then the ways it does not get there: too steep, a kid's cell near the road.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blockId, isOpenRoadEnd } from 'minicraft-bot';
import { roadsBot } from '../../src/build/bots/roads.js';
import type { TownFile } from '../../src/build/engine/state.js';
import type { Route } from '../../src/build/planners/road-router.js';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { player } from '../fake-port.js';
import { LEVEL, roadWorld, start, tempState, wait } from './road-fixture.js';

const stateOf = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as TownFile;
const edits = (b: { calls: Array<{ fn: string }> }) => b.calls.filter((c) => ['place', 'break', 'fx'].includes(c.fn));

describe('the Roads bot', () => {
	it('builds the road between two districts, walks it, writes one link, follows a re-created end, and a restart edits nothing', async () => {
		const { world, server, at } = roadWorld();
		const path = tempState('Roads');
		const a = start(roadsBot, world, path, { server, at, breakMany: true });
		await wait(() => a.h.file.town?.status === 'done', 240_000);
		await a.h.tagsIdle();
		const town = a.h.file.town!;
		const link = town.plan.link!;
		expect(town.status).toBe('done');
		expect(town.elements.map((e) => e.status), a.log.filter((e) => e.k === 'refused').slice(0, 3).map((e) => JSON.stringify(e)).join()).toEqual(town.elements.map(() => 'done'));
		expect(town.elements.every((e) => e.skipped === 0)).toBe(true);
		expect(link.verified, link.why).toBe(true);
		expect(new Set(town.elements.map((e) => e.kind))).toEqual(new Set(['road-ground', 'road-bridge', 'road-tunnel']));
		// The road in the world is walkable, by the check that did not make it.
		expect(verifyRoute(world, link.route as Route, link.half!)).toEqual({ ok: true });
		// A pier stands in the lake: the bot put a block into water, and the engine let it.
		expect(a.body.calls.filter((c) => c.fn === 'place').some((c) => c.args[1] === LEVEL - 3 || c.args[1] === LEVEL - 2)).toBe(true);
		// The tunnel was blasted with Tunnel TNT.
		expect(a.body.calls.filter((c) => c.fn === 'fx').some((c) => (c.args[0] as { tier?: number }).tier === blockId('tunnel_tnt'))).toBe(true);
		// One link, naming the ends it joined, which now read closed; nothing else was written.
		const links = [...server.tags.values()].filter((t) => t.type === 'link');
		expect(links).toHaveLength(1);
		expect(links[0].tagger).toBe('roads');
		expect(links[0].data.refs).toEqual([link.endId, link.targetId]);
		expect(server.changes.filter((w) => w.tagger === 'Roads')).toHaveLength(1);
		const view = { geotags: world.geotags! };
		for (const id of [link.endId, link.targetId]) expect(isOpenRoadEnd(view, world.geotags!.get(id)!)).toBe(false);
		expect(a.log.filter((e) => e.k === 'geotags-off')).toEqual([]);

		// The producer of one end re-creates it (a new id): the link's refs follow, while the bot is running.
		const target = server.tags.get(link.targetId)!;
		await server.removeTag(target.tagger, target.id);
		const fresh = server.seed(target.tagger, { type: target.type, key: target.key, box: target.box, data: target.data });
		expect(isOpenRoadEnd(view, world.geotags!.get(fresh.id)!)).toBe(true);
		await wait(() => (links[0] && server.tags.get(links[0].id)!.data.refs as number[])[1] === fresh.id, 10_000);
		await a.h.tagsIdle();
		expect(server.tags.get(links[0].id)!.data.refs).toEqual([link.endId, fresh.id]);
		expect(isOpenRoadEnd(view, world.geotags!.get(fresh.id)!)).toBe(false);
		await a.h.stop();

		// A restart: the same state, nothing to build, nothing to tag.
		const writes = server.writes.length;
		const b = start(roadsBot, world, path, { server, at, breakMany: true });
		await b.h.tagsIdle();
		await wait(() => false, 300);
		await b.h.tagsIdle();
		await b.h.stop();
		expect(edits(b.body)).toEqual([]);
		expect(server.writes.length).toBe(writes);
		expect(b.body.calls.filter((c) => ['tag', 'updateTag', 'removeTag'].includes(c.fn))).toEqual([]);

		// The cooldown is over: the district moves to the past and the bot looks again. The two districts are joined: no other road.
		const f = stateOf(path);
		f.town!.doneAt = 0;
		const { writeFileSync } = await import('node:fs');
		writeFileSync(path, JSON.stringify(f));
		const c = start(roadsBot, world, path, { server, at, breakMany: true });
		await wait(() => (c.h.file.past ?? []).length === 1, 30_000);
		await wait(() => false, 500);
		await c.h.stop();
		expect(c.h.file.past).toHaveLength(1);
		expect(c.h.file.town).toBeNull();
		expect(edits(c.body)).toEqual([]);
		expect(server.writes.length).toBe(writes);
		// Red on: no link, two links, or refs that are not the ends' ids; a link written before the walk (a road that fails it); a link that does
		// not follow a re-created end; any edit or write on a restart or after the cooldown (a second road between the same two districts).
	}, 480_000);

	it('a pair that is too steep is not built: the end is remembered, and nothing is edited', async () => {
		const middle = (w: { type: string; key: string }) => w.key === 'tnA/street-h1-1/end-e' || w.key === 'tnB/street-h1-0/end-w';
		const { world, server, at } = roadWorld({ bLevel: LEVEL + 30, keep: middle });
		const path = tempState('Roads');
		const a = start(roadsBot, world, path, { server, at, breakMany: true });
		const saved = () => {
			try {
				return Object.keys(stateOf(path).endBackoff ?? {});
			} catch {
				return [];
			}
		};
		expect(await wait(() => saved().length === 2, 10_000)).toBe(true); // saved while running (stopping saves too)
		await wait(() => false, 600); // it plans again and again (the retry wait is 20 ms here): the two ends are left alone
		await a.h.stop();
		expect(Object.values(stateOf(path).endBackoff!).map((b) => b.n)).toEqual([1, 1]);
		expect(saved().sort()).toEqual(['baron/tnB/street-h1-0/end-w', 'mayor/tnA/street-h1-1/end-e']);
		expect(a.h.file.town).toBeNull();
		expect(edits(a.body)).toEqual([]);
		expect(a.log.some((e) => e.k === 'search-failed' && (e.rejections as Record<string, number>)['too-steep'] === 2)).toBe(true);
		// Red on: a bot that plans a road it cannot grade, one that does not save the ends it gave up on (until it stops), or one that tries them again at once.
	}, 120_000);

	it("a kid's cell near the road stops that stretch: the road is not linked, and the end is left alone for a while", async () => {
		const { world, server, at } = roadWorld();
		const path = tempState('Roads');
		const noah = player({ id: 7, name: 'Noah', x: 0, y: 0, z: 0, hasPos: false });
		const a = start(roadsBot, world, path, { server, at, breakMany: true });
		await wait(() => !!a.h.file.town, 60_000);
		// He builds a block just past the road's last stretch (the road was planned a moment ago, 12 blocks clear of it).
		const last = a.h.file.town!.elements.at(-1)!;
		const c = last.cols![Math.floor(last.cols!.length / 2)];
		a.body.kidEdit(world, noah, { x: c.x, y: LEVEL + 1, z: c.z + 9 }, blockId('stone')!);
		await wait(() => a.h.file.town?.status === 'done', 240_000);
		await a.h.tagsIdle();
		await a.h.stop();
		const town = a.h.file.town!;
		expect(town.elements.at(-1)).toMatchObject({ status: 'abandoned', why: 'kid cells near it' });
		expect(town.plan.link).toMatchObject({ verified: false });
		expect(town.plan.link!.why).toContain(last.id);
		expect([...server.tags.values()].filter((t) => t.type === 'link')).toEqual([]);
		expect(Object.keys(stateOf(path).endBackoff ?? {})).toContain(town.plan.link!.endRef);
		// The road left blocks behind (its first elements are built): the end is given up for good, not for a minute.
		expect(stateOf(path).endBackoff![town.plan.link!.endRef!].until).toBe(Number.MAX_SAFE_INTEGER);
		// Red on: a link for a road with an abandoned stretch, no memory of the end (it would be tried again at once), or a wait of a minute for a road with debris (a second, mostly parallel road).
	}, 480_000);
});
```

`roads-plan-walk.test.ts` makes the real router hand back a route no one can walk (a step of two blocks: the generators would draw it faithfully, `verifyRoute` refuses it); it is the only test that can see the planner's own walk of its plan, because the real generators and the real verifier agree on everything else.

```ts file=bots/test/build/roads-plan-walk.test.ts
// The planner walks its own plan before it keeps it: a route whose profile the generators draw faithfully but that no one can
// walk (a step of two blocks) is refused. The router is made to hand back such a route; everything else is the real thing.
import { describe, expect, it, vi } from 'vitest';
import { Ownership } from '../../src/brain2/ownership.js';
import { drive, Slicer } from '../../src/shared/slice.js';
import { backoffBook, type TownFile } from '../../src/build/engine/state.js';
import { KidMap, Terrain } from '../../src/build/engine/terrain.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import type { SearchCtx } from '../../src/build/planners/planner.js';
import { roadPlanner } from '../../src/build/planners/roads.js';
import { GAP, roadWorld, SPAWN } from './road-fixture.js';

vi.mock('../../src/build/planners/road-router.js', async (orig) => {
	const real = await orig<typeof import('../../src/build/planners/road-router.js')>();
	return {
		...real,
		routeRoad: (...a: Parameters<typeof real.routeRoad>) => {
			const r = real.routeRoad(...a);
			if (!('err' in r)) r.runs[0].y[r.runs[0].y.length - 1] += 2; // the last column of the first run, two blocks up
			return r;
		},
	};
});

describe('the plan is walked before it is kept', () => {
	async function plan() {
		const { world } = roadWorld({ hill: false, lake: false });
		const file: TownFile = { v: 1, town: null, past: [], owned: {} };
		const own = new Ownership(world, () => ({}));
		const anchor = { x: 93, z: GAP.z0 + 26 };
		const ctx = {
			world, own, spawn: SPAWN, anchor, minR: 0, maxR: 160, terrain: new Terrain({ world, own, spawn: SPAWN, kids: new KidMap(world, own, anchor, 220), avoid: [] }),
			style: CITY_STYLES[0], styleOverride: null, styles: CITY_STYLES, rng: () => 0.5, blasting: true, pastKinds: [], backoff: backoffBook(file, () => 1_000_000),
		} as SearchCtx;
		const planner = roadPlanner();
		await planner.anchor!({ world, from: anchor, spawn: SPAWN, backoff: ctx.backoff, clock: () => 1_000_000 });
		return { r: (await drive(planner.search(ctx), new Slicer()))!, file };
	}

	it('refuses a route with a step of two, and remembers the end', async () => {
		const { r, file } = await plan();
		expect(r.candidate).toBeNull();
		expect('counts' in r && Object.keys(r.counts).filter((k) => k.startsWith('plan:'))).toHaveLength(1);
		expect(Object.keys(file.endBackoff ?? {})).toHaveLength(3);
		// Red on: a planner that keeps a plan it has not walked (the tampered route is planned and the engine would build a road no one can walk).
	}, 120_000);
});
```

The generic wiring tests run every bot in `BOT_DEFS` through its CLI command, its panel row and a first plan; the roads bot needs a world with tags, so it is given the road fixture:

**Edit** `bots/test/build/bots.test.ts`

```ts old=bots/test/build/bots.test.ts count=1
import { FakeBody, FakeWorld, player } from '../fake-port.js';
```

```ts new
import { attachTags, FakeBody, FakeWorld, player } from '../fake-port.js';
import { roadWorld } from './road-fixture.js';
```

**Edit** `bots/test/build/bots.test.ts`

```ts old=bots/test/build/bots.test.ts count=1
			const world = new FakeWorld();
			const body = new FakeBody();
			body.world = world;
			const cityLike = def.family !== 'village';
			const a = cityLike ? { x: 120, z: 300 } : { x: 296, z: 260 };
```

```ts new
			// The roads bot reads geotags: two districts' tags on a stage, with the kid at the first one's rim.
			const road = def.id === 'roads' ? roadWorld() : null;
			const world = road?.world ?? new FakeWorld();
			const body = new FakeBody();
			body.world = world;
			if (road) attachTags(body, world, 'Roads', road.server);
			const cityLike = def.family !== 'village';
			const a = road ? road.at : cityLike ? { x: 120, z: 300 } : { x: 296, z: 260 };
```

**Edit** `bots/test/build/city-tags.test.ts`

```ts old=bots/test/build/city-tags.test.ts count=1
	it('the City and Smart City bots tag their districts; the others (village, mansion, roman) do not', () => {
		const tagging = BOT_DEFS.filter((d) => d.planner().tags !== undefined).map((d) => d.id).sort();
		expect(tagging).toEqual(['city', 'smartcity']);
		// Red on: a bot whose BotDef forgot `withCityTags` (its roads would never be tagged), or a village that starts tagging unasked.
```

```ts new
	it('the City, Smart City and Roads bots tag; the others (village, mansion, roman) do not', () => {
		const tagging = BOT_DEFS.filter((d) => d.planner().tags !== undefined).map((d) => d.id).sort();
		expect(tagging).toEqual(['city', 'roads', 'smartcity']);
		// Red on: a bot whose BotDef forgot `withCityTags` or `withRoadTags` (its roads or links would never be tagged), or a village that starts tagging unasked.
```

- [ ] **Step 2: Run it red.**
```bash
cd bots && npx vitest run test/build/roads-planner.test.ts test/build/road-tags.test.ts test/build/roads-engine.test.ts test/build/roads-plan-walk.test.ts test/build/city-tags.test.ts
```
Expected: the four new files **fail to load** (`Failed to resolve import "../../src/build/planners/roads.js"` / `…/bots/roads.js` / `…/road-tags.js`), and `city-tags` fails one test: `expected [ 'city', 'smartcity' ] to deeply equal [ 'city', 'roads', 'smartcity' ]`. `npx tsc --noEmit` lists the same missing modules.

- [ ] **Step 3: The link tag.**

```ts file=bots/src/build/planners/road-tags.ts
/**
 * The road bot's geotag (docs/geotags.md, spec road-builder §3.8): one invisible `link` that says "this end and that end
 * (or door) are connected", written when the whole road is built whole and has passed its walk check (`finish`). Pure:
 * the same district state and the same world tags always give the same list, so a restart re-asserts exactly what it
 * asserted before and writes nothing.
 *
 * Its refs are the ids of the two tags it joins, found again by their keys on every call: a producer that re-creates an
 * end (a City bot after a restart) gives it a new id, a link that still named the old one would leave the end open, and
 * `watches` makes the engine call this again when such a tag is set. The key is the engine's own `<town>/<element>/<role>`
 * (the element is the road's last one), not the recipe's `link:<end key>`: the engine's sweep and its orphan report read
 * that shape, and `link:<town>` would read as a district it does not know.
 */
import { boxOf, linkTag } from 'minicraft-bot';
import type { GeotagView } from '../../port.js';
import type { Town, TownElement } from '../engine/state.js';
import { tagKey } from '../engine/tagging.js';
import type { Planner, PlannerTags, TagCtx, WantedTag } from './planner.js';
import type { Route } from './road-router.js';

/** The id of the tag with this key (of this tagger, when known) in the world, else `fallback`. */
export function resolveId(geo: GeotagView | undefined, key: string, by: string | undefined, fallback: number): number {
	if (!geo) return fallback;
	const hit = geo.query({ key, ...(by ? { tagger: by } : {}) }).find((t) => t.key === key);
	return hit ? hit.id : fallback;
}

const whole = (e: TownElement) => e.status === 'done' && e.skipped === 0;

/** The link of a finished, verified road: none until then. Never throws (a throw would switch tagging off for the session). */
export function linkTags(t: Town, _doorX: unknown, ctx?: TagCtx): WantedTag[] {
	try {
		const l = t.plan.link;
		const last = t.elements.at(-1);
		if (!l || !l.start || l.verified !== true || !last || !t.elements.every(whole)) return [];
		const route = l.route as Route | undefined;
		const refs = [resolveId(ctx?.geo, l.endKey, l.endBy, l.endId), resolveId(ctx?.geo, l.targetKey, l.targetBy, l.targetId)];
		const [x, y, z] = l.start;
		const tag = linkTag({
			box: boxOf([[x, y, z]]), key: tagKey(t.id, last.id, 'link'), refs,
			data: {
				ends: [l.endKey, l.targetKey], by: [l.endBy ?? '', l.targetBy ?? ''], districts: l.districts ?? [], state: 'done', town: t.id,
				runs: (route?.runs ?? []).map((r) => [r.kind, r.cols.length]), length: route?.length ?? 0,
			},
		});
		return [{ ...tag, key: tag.key!, data: tag.data ?? {} }];
	} catch {
		return [];
	}
}

export const ROAD_TAGS: PlannerTags = { types: ['link'], watches: ['road-end', 'door'], wanted: linkTags, joinedAt: () => null };

/** The planner with the road bot's geotags (kept out of roads.ts so the planner and its tags stay apart). */
export const withRoadTags = <C>(p: Planner<C>): Planner<C> => ({ ...p, tags: ROAD_TAGS });
```

- [ ] **Step 4: The planner.**

```ts file=bots/src/build/planners/roads.ts
/**
 * The road planner (the Roads bot, `roads`): reads the geotags other bots left, picks the nearest open road end and
 * what it should join (another district's open end, else a door with no link), routes a road between them (road-router:
 * graded ground, tunnels, bridges), walks the plan in the world it will make, and lays it out as elements of at most 60
 * columns. After the build its `finish` walks the real road again; the link tag is written only if that passes
 * (road-tags.ts). It never edits: the engine does, with every rule of a build bot (kid cells and their 12 blocks, the
 * stop signal, water only for a bridge's pier cell, blasts for the tunnels).
 *
 * A plan is one road: its box is one cell (the start), so it walls nobody off; the engine reads kid cells and builds
 * around each element's own columns (`anchor: 'end'`). The route is kept whole in `plan.link.route`; an element only
 * names the columns `[i0, i1)` of it that it builds.
 */
import { blockId, isOpenRoadEnd } from 'minicraft-bot';
import type { GeoTag } from 'minicraft-bot';
import { groundTop } from '../../brain2/behaviours/site-search.js';
import { LIMITS } from '../../brain2/data/limits.data.js';
import type { WorldView } from '../../port.js';
import { ck, type Box } from '../engine/geometry.js';
import { gradedOps, type Op } from '../engine/ops.js';
import type { Backoff, Town, TownElement, TownPlan } from '../engine/state.js';
import { parseTagKey, READY_TIMEOUT_MS } from '../engine/tagging.js';
import { KidMap, Terrain, VILLAGE_LIMITS } from '../engine/terrain.js';
import { bridgeOps, chooseBridge } from '../library/bridges.js';
import { tunnelOps } from '../library/road-tunnel.js';
import type { RoadStyle } from '../library/styles.data.js';
import { element, type Planner, type SearchCtx } from './planner.js';
import { footprint, routeRoad, splitRun, WorldFacts, type Col, type Route, type Run } from './road-router.js';
import { verifyRoute } from './road-verify.js';

/** The longest road, in straight blocks between its two ends. */
export const REACH = 160;
/** An end this close to the world's edge (the seam is at x = 0 / 511) is never routed: the engine has no wrap support yet. */
export const SEAM_MARGIN = 24;
/** The ground the router sees beyond the box of the two ends. */
export const FACT_MARGIN = 24;
/** A run longer than this is built as several elements (kid and build protection are read around each). */
export const ELEMENT_MAX = 60;
/** At most this many ends are routed in one search (the cheapest first); each failure is remembered. */
export const TRIES = 3;
/** The columns are read this many between two looks at the clock. */
const WARM_STEP = 48;
const WORLD = 512;

/** An open road end or an unlinked door: where a road starts or lands. */
export interface Site {
	tag: GeoTag;
	/** `<tagger>/<key>`: the backoff key. */
	ref: string;
	/** `<tagger>:<town>`: two ends of one district are never joined. */
	district: string;
	kind: 'end' | 'door';
	/** The standing cell past the end (or outside the door): the route's first or last column. */
	at: Col;
	/** The road surface there: the block under that standing cell. */
	y: number;
}

export interface RoadCandidate { end: Site; target: Site; route: Route; half: number; elements: TownElement[] }

/** What an element of a road keeps in its `detail`: the columns `[i0, i1)` of the whole route it builds, the width, whether the road's last column is left out. */
export interface RoadDetail { i0: number; i1: number; half: number; skipLast: boolean }

const approachOf = (t: GeoTag): [number, number, number] | null => {
	const a = t.data.approach;
	return Array.isArray(a) && a.length === 3 && a.every((n) => Number.isInteger(n)) ? [a[0], a[1], a[2]] : null;
};

const districtOf = (t: GeoTag): string => `${t.tagger}:${String(t.data.town ?? parseTagKey(t.key)?.town ?? '')}`;

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

const dist = (a: Col, b: Col): number => Math.hypot(a.x - b.x, a.z - b.z);

/** The cost of a pair, for choosing: the straight distance, and a block of height counts twice. */
const costOf = (a: Site, b: Site): number => dist(a.at, b.at) + 2 * Math.abs(a.y - b.y);

const nearSeam = (c: Col): boolean => c.x < SEAM_MARGIN || c.x >= WORLD - SEAM_MARGIN || c.z < SEAM_MARGIN || c.z >= WORLD - SEAM_MARGIN;

function siteOf(world: WorldView, tag: GeoTag, kind: Site['kind']): Site | null {
	const a = approachOf(tag);
	if (!a) return null;
	const at = { x: a[0], z: a[2] };
	if (nearSeam(at)) return null;
	// A tag is a claim at the time it was written (docs/geotags.md): the road block of an end must still be there.
	const [bx, by, bz] = tag.box;
	if (kind === 'end' && (world.getBlock(bx, by, bz) === 0 || world.isLiquid(world.getBlock(bx, by, bz)))) return null;
	return { tag, ref: `${tag.tagger}/${tag.key}`, district: districtOf(tag), kind, at, y: a[1] - 1 };
}

/** Every open end and unlinked door worth routing, and the pairs of districts that already have a link. */
export function sitesOf(ctx: { world: WorldView; backoff: Backoff }): { ends: Site[]; doors: Site[]; joined: Set<string> } | null {
	const geo = ctx.world.geotags;
	if (!geo) return null;
	const view = { geotags: geo };
	const joined = new Set<string>();
	for (const l of geo.query({ type: 'link' })) {
		const d = l.data.districts;
		if (Array.isArray(d) && d.length === 2) joined.add(pairKey(String(d[0]), String(d[1])));
	}
	const ends = geo.query({ type: 'road-end' }).filter((e) => isOpenRoadEnd(view, e))
		.map((e) => siteOf(ctx.world, e, 'end')).filter((s): s is Site => !!s && !ctx.backoff.blocked(s.ref));
	const doors = geo.query({ type: 'door' }).filter((d) => geo.referencing(d.id).every((t) => t.type !== 'link'))
		.map((d) => siteOf(ctx.world, d, 'door')).filter((s): s is Site => !!s);
	return { ends, doors, joined };
}

/** The half-width of the road an end belongs to (its `road` tag, same producer and element), 1 or 2; a door has none. */
function halfOf(geo: NonNullable<WorldView['geotags']>, s: Site): number | null {
	if (s.kind === 'door') return null;
	const k = parseTagKey(s.tag.key);
	const road = k && geo.query({ type: 'road', tagger: s.tag.tagger, key: `${k.town}/${k.element}/road` })[0];
	const h = road ? Number(road.data.half) : NaN;
	return Number.isFinite(h) ? Math.min(2, Math.max(1, Math.round(h))) : 1;
}

/** Each end that may start a road (within `r` of `from`), with the target it prefers, cheapest pair first. */
export function pairsOf(sites: { ends: Site[]; doors: Site[]; joined: Set<string> }, from: Col, r: number, counts: Record<string, number> = {}): Array<{ end: Site; target: Site }> {
	const out: Array<{ end: Site; target: Site; cost: number }> = [];
	for (const end of sites.ends) {
		if (dist(from, end.at) > r) continue;
		const ok = (s: Site) => s.ref !== end.ref && s.district !== end.district && !sites.joined.has(pairKey(end.district, s.district)) && dist(end.at, s.at) <= REACH;
		const best = (list: Site[]) => list.filter(ok).sort((a, b) => costOf(end, a) - costOf(end, b))[0];
		// Another district's open end first; only without one, the nearest door nobody has linked.
		const target = best(sites.ends) ?? best(sites.doors);
		if (!target) {
			counts['no target'] = (counts['no target'] ?? 0) + 1;
			continue;
		}
		out.push({ end, target, cost: costOf(end, target) });
	}
	return out.sort((a, b) => a.cost - b.cost);
}

/**
 * The columns a road may not use, as the router's `isBlocked`: a kid's cell and the 13 blocks round it (over water too),
 * anything built (not natural ground: other districts' buildings, other bots' roads), the spawn, the world's edge.
 * Water and trees are for the road to cross or clear. Other districts are not 'avoided' by box: a road starts at their rim.
 * The ring is 13, one more than the kid rule's 12: the router asks about the road's footprint (`half` from its centre
 * line), but the engine checks each element's columns, which are the footprint and one more (`sectionCols`), at 12
 * (inclusive). A* hugs the boundary, so a road planned at 12 would be one the engine abandons at its start.
 */
export function blockedBy(terrain: Terrain): (x: number, z: number) => boolean {
	const seen = new Map<string, boolean>();
	return (x, z) => {
		const k = ck(x, z);
		let v = seen.get(k);
		if (v === undefined) {
			if (x < 0 || x >= WORLD || z < 0 || z >= WORLD) v = true;
			else {
				const s = terrain.surface(x, z);
				v = terrain.top(x, z) < 1 || terrain.c.kids.near(x, z, (terrain.c.kidDist ?? LIMITS.SITE_KID_DIST) + 1) || (typeof s === 'string' && s !== 'liquid' && s !== 'tree');
			}
			seen.set(k, v);
		}
		return v;
	};
}

/** Reads the ground, the water and the rules of every column of a box, yielding every WARM_STEP of them so the engine's Slicer can give the event loop back. */
export function* warm(facts: WorldFacts, box: Box): Generator<void> {
	let n = 0;
	for (let x = box.x0; x <= box.x1; x++) {
		for (let z = box.z0; z <= box.z1; z++) {
			facts.top(x, z);
			facts.waterTop(x, z);
			facts.blocked(x, z);
			if (++n % WARM_STEP === 0) yield;
		}
	}
}

/** The world as it will be once `ops` are done (for the walk check of a plan): reads see the planned blocks, nothing is written. */
export function plannedWorld(world: WorldView, ops: readonly Op[]): WorldView {
	const cells = new Map<string, number>();
	for (const op of ops) cells.set(`${op.x},${op.y},${op.z}`, op.b === null ? 0 : (blockId(op.b) ?? 0));
	return {
		getBlock: (x, y, z) => cells.get(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`) ?? world.getBlock(x, y, z),
		blockName: (id) => world.blockName(id), isSolid: (id) => world.isSolid(id), isLiquid: (id) => world.isLiquid(id),
		groundY: (x, z, n) => world.groundY(x, z, n), raycast: (o, d, m) => world.raycast(o, d, m), generatedBlock: (x, y, z) => world.generatedBlock(x, y, z),
		isEdited: (x, y, z) => world.isEdited(x, y, z), editedCellsInChunk: (cx, cz) => world.editedCellsInChunk(cx, cz),
		get mustMine() {
			return world.mustMine;
		},
	};
}

/** Cuts a run into pieces of at most ELEMENT_MAX columns, evenly (an arch or a suspension bridge is one piece: its design spans the whole run). */
export function chunkRun(run: Run): Run[] {
	return run.kind === 'bridge' && (run.bridge === 'arch' || run.bridge === 'suspension') ? [run] : splitRun(run, ELEMENT_MAX);
}

/** Every column a run's edits may touch: its centre line and a ring of one more than the half-width. */
export function sectionCols(run: Run, half: number): Col[] {
	const seen = new Set<string>();
	const out: Col[] = [];
	for (const c of run.cols) {
		for (let dx = -half - 1; dx <= half + 1; dx++) for (let dz = -half - 1; dz <= half + 1; dz++) {
			const k = ck(c.x + dx, c.z + dz);
			if (seen.has(k)) continue;
			seen.add(k);
			out.push({ x: c.x + dx, z: c.z + dz });
		}
	}
	return out;
}

/**
 * A bridge run as P4's generators want it: its kind from the span (null: no bridge of that length: the route is not
 * built), `ground` the water's surface over water (the top of the terrain over a dry gap), `floor` the highest bed under
 * the cross-section (where the piers stand). The router fills `ground` with the bed and `floor` with a copy of it.
 */
export function fitBridge(run: Run, facts: Pick<WorldFacts, 'top' | 'waterTop'>, half: number): Run | null {
	const bridge = chooseBridge(run.cols.length);
	if (!bridge) return null;
	const last = run.cols[run.cols.length - 1], first = run.cols[0];
	const alongX = Math.abs(last.x - first.x) >= Math.abs(last.z - first.z);
	const floor = run.cols.map((c) => {
		let f = -1;
		for (let o = -half; o <= half; o++) f = Math.max(f, facts.top(alongX ? c.x : c.x + o, alongX ? c.z + o : c.z));
		return f;
	});
	const ground = run.cols.map((c, i) => facts.waterTop(c.x, c.z) ?? floor[i]);
	return { ...run, bridge, ground, floor };
}

const LABELS: Record<Run['kind'], string> = { ground: 'a stretch of road', tunnel: 'a tunnel', bridge: 'a bridge' };

/**
 * The elements of a route in build order. When the road lands on a door, the last column (the door's own path block,
 * already built) is not drawn again: it would be refused as not natural and leave the road with a skipped edit.
 */
export function roadElements(route: Route, half: number, landsOnDoor: boolean): TownElement[] {
	const out: TownElement[] = [];
	let i = 0;
	for (const run of route.runs) {
		for (const part of chunkRun(run)) {
			const i0 = i, i1 = i + part.cols.length;
			i = i1;
			const detail: RoadDetail = { i0, i1, half, skipLast: landsOnDoor && i1 === route.length };
			out.push(element(`r${out.length}-${part.kind}`, `road-${part.kind}`, LABELS[part.kind], { cols: sectionCols(part, half), nearKid: 'abandon', detail: { ...detail } }));
		}
	}
	return out;
}

/** The part `[i0, i1)` of a route (columns counted over the whole path) as one run: pieces never straddle two runs. */
function pieceOf(route: Route, i0: number, i1: number): Run | null {
	let off = 0;
	for (const r of route.runs) {
		if (i0 >= off && i0 < off + r.cols.length) {
			const a = i0 - off, b = i1 - off;
			return { ...r, cols: r.cols.slice(a, b), y: r.y.slice(a, b), ground: r.ground.slice(a, b), ...(r.floor ? { floor: r.floor.slice(a, b) } : {}) };
		}
		off += r.cols.length;
	}
	return null;
}

/**
 * The edits of a road element (null: not one of mine). A tunnel or a bridge the generators refuse (the world changed since
 * the plan) gives none: the walk check after the build fails the road, and nothing half-made is left standing.
 */
export function roadOps(e: TownElement, t: Pick<Town, 'plan'>, style: RoadStyle, world: WorldView): Op[] | null {
	const d = e.detail as Partial<RoadDetail> | undefined;
	const route = t.plan.link?.route as Route | undefined;
	if (!e.kind.startsWith('road-') || !route || d?.i0 === undefined || d.i1 === undefined || !d.half) return null;
	const { i0, i1, half, skipLast } = d as RoadDetail;
	if (e.kind === 'road-ground') {
		const cols = route.runs.flatMap((r) => r.cols), ys = route.runs.flatMap((r) => r.y);
		// The whole path's footprint, never one run's: a run's own squares would overlap the next run's.
		const squares = footprint(cols, half).filter((f) => f.i >= i0 && f.i < i1 && !(skipLast && f.i === cols.length - 1));
		return gradedOps(squares.map((f) => ({ x: f.x, z: f.z, g: groundTop(world, f.x, f.z), y: ys[f.i], edge: f.edge })), half, style, { trees: true });
	}
	const run = pieceOf(route, i0, i1);
	if (!run) return null;
	const ops = e.kind === 'road-tunnel' ? tunnelOps(run, half, style, world) : run.bridge ? bridgeOps(run.bridge, run, half, style) : [];
	return Array.isArray(ops) ? (run.kind === 'bridge' ? [...bridgeRoom(run, half), ...ops] : ops) : [];
}

/**
 * A bridge's room: its deck cell and the four above it across its width, cleared top down before anything is placed (a
 * tree's leaves over the water, a bank's lip). The generators only place; the engine skips a clear of air and judges the
 * rest as any clear (natural cells only).
 */
export function bridgeRoom(run: Run, half: number): Op[] {
	const out: Op[] = [];
	const alongX = run.cols.length < 2 || run.cols[1].x !== run.cols[0].x;
	run.cols.forEach((c, i) => {
		for (let o = -half; o <= half; o++) for (let y = run.y[i]; y <= run.y[i] + 4; y++) out.push({ x: alongX ? c.x : c.x + o, y, z: alongX ? c.z + o : c.z, b: null });
	});
	return out.sort((a, b) => b.y - a.y || a.x - b.x || a.z - b.z);
}

export function roadPlanner(): Planner<RoadCandidate> {
	/** The columns read for each pair's box, kept across the engine's radius retries and dropped at the next cycle. */
	let cache = new Map<string, WorldFacts>();
	let ready = false;

	return {
		id: 'roads',
		kidRules: 'strict',
		lotLimits: () => VILLAGE_LIMITS,

		async anchor(ctx) {
			cache = new Map();
			const geo = ctx.world.geotags;
			if (!geo) return null;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<false>((res) => {
				timer = setTimeout(() => res(false), READY_TIMEOUT_MS);
			});
			ready = await Promise.race([geo.ready.then(() => true as const), timeout]);
			clearTimeout(timer);
			const sites = ready ? sitesOf(ctx) : null;
			const near = sites?.ends.sort((a, b) => dist(ctx.from, a.at) - dist(ctx.from, b.at))[0];
			return near ? near.at : null;
		},

		*search(ctx) {
			const counts: Record<string, number> = {};
			const count = (k: string) => {
				counts[k] = (counts[k] ?? 0) + 1;
			};
			const sites = ready ? sitesOf(ctx) : null;
			if (!sites) {
				count(ctx.world.geotags ? 'tags not ready' : 'no geotags');
				return { candidate: null, counts, tried: 0 };
			}
			yield;
			const pairs = pairsOf(sites, ctx.anchor, ctx.maxR, counts);
			if (!pairs.length) count('no open end');
			let tried = 0;
			for (const { end, target } of pairs.slice(0, TRIES)) {
				tried++;
				const r = yield* attempt(ctx, end, target, cache);
				if (typeof r !== 'string') return { candidate: r };
				count(r);
				ctx.backoff.fail(end.ref);
			}
			return { candidate: null, counts, tried };
		},

		async decide(c, ctx) {
			const { end, target, route, half } = c;
			const start = route.runs[0].cols[0];
			const plan: TownPlan = {
				centre: start, plazaY: end.y, style: ctx.style.name, segments: [], buildings: [], lamps: [],
				box: { x0: start.x, x1: start.x + 1, z0: start.z, z1: start.z + 1 },
				link: {
					endId: end.tag.id, endKey: end.tag.key, endBy: end.tag.tagger, targetId: target.tag.id, targetKey: target.tag.key, targetBy: target.tag.tagger,
					endRef: end.ref, start: [end.at.x, end.y + 1, end.at.z], districts: [end.district, target.district], half, route,
				},
			};
			ctx.log({ k: 'road-plan', t: ctx.clock(), from: end.at, to: target.at, kind: target.kind, length: route.length, runs: route.runs.map((r) => [r.kind, r.cols.length]), elements: c.elements.length });
			return { plan, elements: c.elements };
		},

		ops(e, t, style, ctx) {
			const made = roadOps(e, t, style as RoadStyle, ctx.world);
			// A tunnel or a bridge the generators refuse now (the world changed since the plan) cannot be built, so the road cannot be finished: the elements after it are not started (they would only add debris that a later route must detour round).
			if (made && !made.length && e.kind !== 'road-ground') {
				for (const o of t.elements ?? []) {
					if (o === e || o.status !== 'todo') continue;
					o.status = 'abandoned';
					o.why = 'the road cannot be finished';
				}
			}
			return made;
		},

		finish(t, ctx) {
			const l = t.plan.link;
			if (!l || l.verified !== undefined) return;
			const bad = t.elements.filter((e) => e.status !== 'done' || e.skipped > 0);
			let why: string | null = bad.length ? `${bad.map((e) => e.id).join(', ')} not built whole` : null;
			if (!why) {
				const v = verifyRoute(ctx.world, l.route as Route, l.half ?? 1);
				if (!v.ok) why = `${v.why} at ${v.at.x},${v.at.z}`;
			}
			l.verified = why === null;
			if (why) l.why = why;
			if (l.endRef) {
				// A road with a block placed or cleared is not tried again: its debris is not natural, so a second route detours round it and builds a mostly parallel road.
				if (why) ctx.backoff.fail(l.endRef, t.elements.some((e) => e.placed + e.cleared > 0));
				else ctx.backoff.clear(l.endRef);
			}
			ctx.log({ k: 'road-verified', t: ctx.clock(), ok: why === null, why });
			ctx.save();
		},
	};
}

/** Routes one pair: a candidate, or the reason it cannot be built (a key of the search's counts). */
function* attempt(ctx: SearchCtx, end: Site, target: Site, cache: Map<string, WorldFacts>): Generator<void, RoadCandidate | string> {
	const geo = ctx.world.geotags!;
	const hs = [halfOf(geo, end), halfOf(geo, target)].filter((h): h is number => h !== null);
	const half = Math.min(...hs, 2);
	const box: Box = {
		x0: Math.min(end.at.x, target.at.x) - FACT_MARGIN, x1: Math.max(end.at.x, target.at.x) + FACT_MARGIN,
		z0: Math.min(end.at.z, target.at.z) - FACT_MARGIN, z1: Math.max(end.at.z, target.at.z) + FACT_MARGIN,
	};
	if (box.x0 < 0 || box.z0 < 0 || box.x1 >= WORLD || box.z1 >= WORLD) return 'edge';
	const key = `${box.x0},${box.x1},${box.z0},${box.z1}`;
	let f = cache.get(key);
	if (!f) {
		const kids = new KidMap(ctx.world, ctx.own, { x: Math.round((box.x0 + box.x1) / 2), z: Math.round((box.z0 + box.z1) / 2) }, Math.ceil(Math.hypot(box.x1 - box.x0, box.z1 - box.z0) / 2) + 12);
		const terrain = new Terrain({ world: ctx.world, own: ctx.own, spawn: ctx.spawn, kids, avoid: [], kidDist: ctx.terrain.c.kidDist });
		f = new WorldFacts(ctx.world, blockedBy(terrain));
		cache.set(key, f);
	}
	yield* warm(f, box);
	const found = routeRoad(f, { ...end.at, y: end.y }, { ...target.at, y: target.y }, half);
	if ('err' in found) return found.err;
	// The planner's part of a bridge run: its architecture by span (none for that length: not built), the frame its piers need.
	const runs: Run[] = [];
	for (const run of found.runs) {
		const r = run.kind === 'bridge' ? fitBridge(run, f, half) : run;
		if (!r) return 'bridge span';
		runs.push(r);
	}
	const route: Route = { runs, length: found.length };
	const style = ctx.style as RoadStyle;
	const elements = roadElements(route, half, target.kind === 'door');
	yield;
	// What the plan will do, walked in the world as it will be: a plan that cannot be walked is not built.
	const t = { plan: { link: { route } } } as unknown as Town;
	const ops: Op[] = [];
	for (const e of elements) {
		// The same edits the engine will ask for (a bridge's room included), from the same function.
		const made = roadOps(e, t, style, ctx.world);
		// A tunnel or a bridge the generators refuse gives no edits (a built one always has some): the pair is not built.
		if (!made || (!made.length && e.kind !== 'road-ground')) return e.kind.slice('road-'.length);
		ops.push(...made);
		yield;
	}
	const v = verifyRoute(plannedWorld(ctx.world, ops), route, half);
	if (!v.ok) return `plan: ${v.why}`;
	return { end, target, route, half, elements };
}
```

- [ ] **Step 5: The bot, its registration and its panel row.** (`blasting: true` so tunnels are blasted; `fastBuild: false`, strict kid rules, one roads bot per world: spec §1. The `blastFx` is the Tunnel TNT's effect.)

```ts file=bots/src/build/bots/roads.ts
/**
 * The Roads bot: reads the geotags the City bots leave, finds an open road end and the nearest thing it should join
 * (another district's open end, else a door nobody linked), and builds the road between them: graded slopes, tunnels
 * blasted with Tunnel TNT, bridges over water and gaps. Strict kid rules (it never enters Noah's towns, and the stop
 * signal holds), built block by block. One roads bot per world: two could link the same end.
 */
import { roadPlanner } from '../planners/roads.js';
import { withRoadTags } from '../planners/road-tags.js';
import type { BotDef } from './bot.js';

export const roadsBot: BotDef = {
	id: 'roads', title: 'Roads bot', stateDir: 'roads', family: 'city', planner: () => withRoadTags(roadPlanner()), selector: 'rules',
	blasting: true, fastBuild: false, anchor: 'end', searchRadius: 160, cooldownMs: 3 * 60_000, what: 'road', restWhere: '', blastFx: 'tunnel_tnt',
};
```

**Edit** `bots/src/build/bots/index.ts`

```ts old=bots/src/build/bots/index.ts count=1
import { romanBot } from './roman.js';
```

```ts new
import { roadsBot } from './roads.js';
import { romanBot } from './roman.js';
```

**Edit** `bots/src/build/bots/index.ts`

```ts old=bots/src/build/bots/index.ts count=1
export const BOT_DEFS: readonly BotDef[] = [townBot, cityBot, smartCityBot, mansionBot, romanBot];
```

```ts new
export const BOT_DEFS: readonly BotDef[] = [townBot, cityBot, smartCityBot, mansionBot, romanBot, roadsBot];
```

**Edit** `bots/panel/lib.ts`

```ts old=bots/panel/lib.ts count=1
	{ id: 'roman', family: 'foreman', brain: false, joinPlan: false },
];
```

```ts new
	{ id: 'roman', family: 'foreman', brain: false, joinPlan: false },
	{ id: 'roads', family: 'foreman', brain: false, joinPlan: false },
];
```

- [ ] **Step 6: Typecheck and run it green.**
```bash
cd bots && npx tsc --noEmit && ../node_modules/.bin/eslint src test panel
npx vitest run test/build/roads-planner.test.ts test/build/road-tags.test.ts test/build/roads-engine.test.ts test/build/roads-plan-walk.test.ts test/build/bots.test.ts test/build/city-tags.test.ts
```
Expected: no type errors, eslint silent; roads-planner 23 tests, road-tags 7, roads-engine 3 (about 14 s: the road is really built, tunnel blast included), roads-plan-walk 1, roads-real-terrain 2, the wiring tests 18 (6 bots × 3; the roads bot's planning leg takes a few seconds), city-tags 20. Then everything: `cd bots && npx vitest run`. Measured on the tree with the plan applied in document order up to here (lanes A and B, R4, R1, R3; the base is 88 files / 973 tests): **103 files, 1924 tests, green**, about 130 s; and `npx vitest run test/boundary.test.ts` (the new files import only `minicraft-bot`, `node:*` and other `bots/` files).

The integration test is the one to read: on a stage with two City districts' tags (written by two other bots), a 14-wide lake and a 24-wide, 12-high hill between them, the bot picks the pair, plans a road of five elements (ground, a bridge over the lake, ground, a tunnel through the hill, ground), builds it element by element (blasting the tunnel with Tunnel TNT effects, putting pier cells into the lake), the real road passes `verifyRoute`, **one** link is written naming the two ends, which then read closed; the target's producer re-creates its end under a new id and the link's refs follow while the bot runs; a restart makes no edit and no tag write; after the cooldown the bot finds the two districts joined and plans nothing.

- [ ] **Step 6a: The router, `fitBridge`, the generators and the plan walk composed, on the real terrain.** Every other fixture has uniform, axis-aligned lakes and stages, and each lane was tested against stand-ins, so none could see two defects that the real generated world shows at once (found by running the composed plan on a real server: the first run of the e2e leg placed nothing in 31 minutes): the router fitted a deck against the **centre** column only while `fitBridge` floors it at the highest ground across the **width**, so on a diagonal shore or a bank that rises under a side lane the deck ended at or below `ground` and `bridgeOps` refused (`bridge-below-ground`; 5 of the 7 routable scenes on the whole map), and the bridge generators only place, so a tree over the water left leaves over the deck and the plan walk failed `headroom`. `FakeWorld` is the server's terrain (seed 12345, gen 3), so this runs without a server. The pipeline is one function (`planRealRoad`), also used by R6's scene finder:

```ts file=bots/test/build/road-real.ts
// The roads planner's own pipeline on any world, with nothing of an engine: the facts, the router, `fitBridge`, the
// generators (a bridge's room included) and the plan's edits. Shared by roads-real-terrain.test.ts and R6's scene finder.
import type { Op } from '../../src/build/engine/ops.js';
import { bridgeOps } from '../../src/build/library/bridges.js';
import { STYLE_FAMILIES, type RoadStyle } from '../../src/build/library/styles.data.js';
import { routeRoad, WorldFacts, type Route, type Run } from '../../src/build/planners/road-router.js';
import { fitBridge, roadElements, roadOps, warm } from '../../src/build/planners/roads.js';
import type { WorldView } from '../../src/port.js';

export interface RoadEnd { x: number; z: number; y: number }

/** The road the planner would make between two standing columns (`y` is the road block), or why it makes none. */
export function planRealRoad(world: WorldView, start: RoadEnd, goal: RoadEnd, half: number): { route: Route; ops: Op[] } | string {
	const f = new WorldFacts(world, () => false);
	const read = warm(f, { x0: Math.min(start.x, goal.x) - 25, x1: Math.max(start.x, goal.x) + 25, z0: Math.min(start.z, goal.z) - 24, z1: Math.max(start.z, goal.z) + 24 });
	while (!read.next().done) { /* the columns, in slices */ }
	const found = routeRoad(f, start, goal, half);
	if ('err' in found) return found.err;
	const runs: Run[] = [];
	for (const run of found.runs) {
		const r = run.kind === 'bridge' ? fitBridge(run, f, half) : run;
		if (!r) return 'bridge span';
		runs.push(r);
	}
	const route: Route = { runs, length: found.length };
	const style = STYLE_FAMILIES.city[0] as RoadStyle;
	// The generators' own reason, when one refuses (what the element's empty list would hide).
	for (const run of runs) {
		const b = run.kind === 'bridge' ? bridgeOps(run.bridge!, run, half, style) : [];
		if (!Array.isArray(b)) return `bridge: ${JSON.stringify(b)}`;
	}
	const ops: Op[] = [];
	for (const e of roadElements(route, half, false)) {
		const made = roadOps(e, { plan: { link: { route } } } as never, style, world);
		if (!made || (!made.length && e.kind !== 'road-ground')) return `${e.id} refused`;
		ops.push(...made);
	}
	return { route, ops };
}
```

```ts file=bots/test/build/roads-real-terrain.test.ts
// The router, fitBridge, the generators and the plan walk composed, on the real generated terrain (FakeWorld is the
// server's terrain: seed 12345, gen 3): irregular shores and trees over the water, which the hand-made stages never have.
import { describe, expect, it } from 'vitest';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { plannedWorld } from '../../src/build/planners/roads.js';
import { FakeWorld } from '../fake-port.js';
import { planRealRoad } from './road-real.js';

/** Level road-end pairs with water between them (found by test/roads-scene.ts findScene on this terrain): x, z, y of the first, x and y of the second. */
const PAIRS: Array<[number, number, number, number, number]> = [[83, 94, 132, 117, 131], [347, 268, 129, 409, 129]];

describe('roads on the real terrain', () => {
	const world = new FakeWorld();
	for (const [ax, z, ay, bx, by] of PAIRS) {
		// Red on: the router fitting a deck against the centre column only (a side column's bank is higher: bridge-below-ground), or a
		// bridge that does not clear the leaves over its deck (the plan walk: headroom).
		it(`${ax},${z} -> ${bx},${z}: every bridge run builds and the planned road walks`, () => {
			const r = planRealRoad(world, { x: ax, z, y: ay }, { x: bx, z, y: by }, 2);
			if (typeof r === 'string') throw new Error(r);
			expect(r.route.runs.some((run) => run.kind === 'bridge')).toBe(true);
			expect(verifyRoute(plannedWorld(world, r.ops), r.route, 2)).toEqual({ ok: true });
		});
	}
});
```

Run: `cd bots && npx vitest run test/build/roads-real-terrain.test.ts`. Expected: `Tests  2 passed (2)`. It was **red on the original router** (2 of 2: `bridge: {"err":"bridge-below-ground at column 0"}`) and **red without `bridgeRoom`** (1 of 2: `plan walk: headroom: solid at y 137`, spruce leaves), checked by the two mutants `Z1` and `Z2` below.

- [ ] **Step 7: Instrument check.** Same tool as R1 (above). Planner and tags (the file list is both unit files and the plan-walk test):
```bash
node $SCRATCH/mutate.mjs "$S" "test/build/roads-planner.test.ts test/build/road-tags.test.ts test/build/roads-plan-walk.test.ts" $SCRATCH/mut-r3.mjs
node $SCRATCH/mutate.mjs "$S" test/build/roads-engine.test.ts $SCRATCH/mut-r3e.mjs
node $SCRATCH/mutate.mjs "$S" "test/build/roads-real-terrain.test.ts test/build/roads-planner.test.ts" $SCRATCH/mut-r3z.mjs
```
All of `mut-r3.mjs` (39 mutants), `mut-r3e.mjs` (10) and `mut-r3z.mjs` (the composition: Z1 the router fitting a deck against the centre column only, Z2 no bridge room, Z3 a room one cell short, Z4 a room on the centre line only; the router's own two mutants, the padded deck and the width, are in P2's list) were run on the finished tree and were red, except `E4` (equivalent: `linkTags` also refuses a road with an abandoned element, which the engine test's mutated road has; the unit mutant `T1` is the one that sees it). What they cover, by kind: the pair (`P1` no district rule, `P2` doors before ends, `P3` no reach, `P4` stale end, `P5` seam, `P6` joined pair, `P14` width, `P15` no cap of 3 tries, `P16` failure not recorded, `P20` anchor, `P23`); the facts (`P13` no kid ring over water, `P22`/`P22b` water or trees blocked, `P25` warm never yields); the plan (`P7`/`P7b` door trim, `P8` element size, `P9` arch kept whole, `P10` cross-section ring, `P11` planned world, `P12` plan not walked, `P24`/`P26` bridge fitting); `finish` (`P17` to `P19`); the tag (`T1` to `T7`: unverified or skipped road tagged, refs from the plan, the recipe's key, a throwing `wanted`, no tagger test, no watch); the bot end to end (`E1` verified always true, `E2` no loose hover, `E3` no watch, `E5` water offered to everyone, `E6` no `finish`, `E7` failure not recorded, `E8` failed end not recorded, `E9` ends not saved while running, `E10` end not blocked).

```js
const R = 'bots/src/build/planners/roads.ts';
const T = 'bots/src/build/planners/road-tags.ts';
export default [
	{ id: 'P1', file: R, old: 's.district !== end.district && ', new: '' },
	{ id: 'P2', file: R, old: 'best(sites.ends) ?? best(sites.doors)', new: 'best(sites.doors) ?? best(sites.ends)' },
	{ id: 'P3', file: R, old: ' && dist(end.at, s.at) <= REACH', new: '' },
	{ id: 'P4', file: R, old: "if (kind === 'end' && (world.getBlock(bx, by, bz) === 0 || world.isLiquid(world.getBlock(bx, by, bz)))) return null;", new: '' },
	{ id: 'P5', file: R, old: 'if (nearSeam(at)) return null;', new: '' },
	{ id: 'P6', file: R, old: '&& !sites.joined.has(pairKey(end.district, s.district))', new: '' },
	{ id: 'P9', file: R, old: "run.kind === 'bridge' && (run.bridge === 'arch' || run.bridge === 'suspension') ? [run] : splitRun(run, ELEMENT_MAX)", new: 'splitRun(run, ELEMENT_MAX)' },
	{ id: 'P11', file: R, old: "cells.get(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`) ?? world.getBlock(x, y, z)", new: 'world.getBlock(x, y, z)' },
	{ id: 'P12', file: R, old: 'if (!v.ok) return `plan: ${v.why}`;', new: '' },
	{ id: 'P14', file: R, old: 'const half = Math.min(...hs, 2);', new: 'const half = Math.max(...hs, 1);' },
	{ id: 'P15', file: R, old: 'for (const { end, target } of pairs.slice(0, TRIES)) {', new: 'for (const { end, target } of pairs) {' },
	{ id: 'P16', file: R, old: '				ctx.backoff.fail(end.ref);\n', new: '' },
	{ id: 'P17', file: R, old: 'if (why) ctx.backoff.fail(l.endRef, t.elements.some((e) => e.placed + e.cleared > 0));', new: 'if (false as boolean) ctx.backoff.fail(l.endRef);' },
	{ id: 'P17b', file: R, old: 'ctx.backoff.fail(l.endRef, t.elements.some((e) => e.placed + e.cleared > 0));', new: 'ctx.backoff.fail(l.endRef);' },
	{ id: 'P17c', file: R, old: 'ctx.backoff.fail(l.endRef, t.elements.some((e) => e.placed + e.cleared > 0));', new: 'ctx.backoff.fail(l.endRef, true);' },
	{ id: 'P27', file: R, old: "if (made && !made.length && e.kind !== 'road-ground') {", new: 'if (false as boolean) {' },
	{ id: 'P27b', file: R, old: "if (o === e || o.status !== 'todo') continue;", new: "if (o === e) continue;" },
	{ id: 'P18', file: R, old: "const bad = t.elements.filter((e) => e.status !== 'done' || e.skipped > 0);", new: 'const bad: typeof t.elements = [];' },
	{ id: 'P19', file: R, old: "const v = verifyRoute(ctx.world, l.route as Route, l.half ?? 1);", new: 'const v = { ok: true } as ReturnType<typeof verifyRoute>;' },
	{ id: 'P20', file: R, old: 'near ? near.at : null', new: 'null' },
	{ id: 'P23', file: R, old: 'if (!pairs.length) count(', new: 'if (false) count(' },
	{ id: 'T1', file: T, old: 'l.verified !== true || ', new: '' },
	{ id: 'T2', file: T, old: "if (!l || !l.start || l.verified !== true || !last || !t.elements.every(whole)) return [];", new: "if (!l || !l.start || l.verified !== true || !last) return [];" },
	{ id: 'T3', file: T, old: 'const refs = [resolveId(ctx?.geo, l.endKey, l.endBy, l.endId), resolveId(ctx?.geo, l.targetKey, l.targetBy, l.targetId)];', new: 'const refs = [l.endId, l.targetId];' },
	{ id: 'T4', file: T, old: 'key: tagKey(t.id, last.id, \'link\')', new: "key: `link:${l.endKey}`" },
	{ id: 'T5', file: T, old: '	} catch {\n		return [];\n	}', new: '	} catch (err) {\n		throw err;\n	}' },
	{ id: 'T6', file: T, old: "...(by ? { tagger: by } : {})", new: '' },
	{ id: 'T7', file: T, old: "types: ['link'], watches: ['road-end', 'door']", new: "types: ['link'], watches: []" },
	{ id: 'P7', file: R, old: 'skipLast: landsOnDoor && i1 === route.length', new: 'skipLast: false' },
	{ id: 'P7b', file: R, old: ' && !(skipLast && f.i === cols.length - 1)', new: '' },
	{ id: 'P8', file: R, old: 'splitRun(run, ELEMENT_MAX)', new: 'splitRun(run, ELEMENT_MAX + 1)' },
	{ id: 'P10', file: R, old: 'dx = -half - 1; dx <= half + 1', new: 'dx = 0; dx <= 0' },
	{ id: 'P13', file: R, old: 'terrain.c.kids.near(x, z, (terrain.c.kidDist ?? LIMITS.SITE_KID_DIST) + 1) || ', new: '' },
	{ id: 'P13b', file: R, old: '(terrain.c.kidDist ?? LIMITS.SITE_KID_DIST) + 1)', new: '(terrain.c.kidDist ?? LIMITS.SITE_KID_DIST))' },
	{ id: 'P22', file: R, old: "(typeof s === 'string' && s !== 'liquid' && s !== 'tree')", new: "(typeof s === 'string' && s !== 'tree')" },
	{ id: 'P22b', file: R, old: "(typeof s === 'string' && s !== 'liquid' && s !== 'tree')", new: "(typeof s === 'string')" },
	{ id: 'P24', file: R, old: "const r = run.kind === 'bridge' ? fitBridge(run, f, half) : run;", new: 'const r = run;' },
	{ id: 'P25', file: R, old: 'if (++n % WARM_STEP === 0) yield;', new: '' },
	{ id: 'P26', file: R, old: 'return { ...run, bridge, ground, floor };', new: 'return { ...run, bridge };' },
];
```

```js
const E = 'bots/src/build/engine/engine.ts';
export default [
	{ id: 'E1', file: 'bots/src/build/planners/roads.ts', old: 'l.verified = why === null;', new: 'l.verified = true;' },
	{ id: 'E2', file: E, old: "(o.def.anchor === 'end' ? colSetOf(e) : null)", new: 'null' },
	{ id: 'E3', file: 'bots/src/build/engine/tagging.ts', old: 'const watched = new Set(o.tags.watches ?? []);', new: 'const watched = new Set<string>();' },
	{ id: 'E4', file: 'bots/src/build/planners/road-tags.ts', old: 'l.verified !== true || ', new: '' },
	{ id: 'E5', file: E, old: "if (op.over !== 'water' || op.b === null", new: "if (op.b === null || true" },
	{ id: 'E6', file: E, old: 'planner.finish?.(t, { world: o.world, backoff, log: o.log, clock, save });', new: '' },
	{ id: 'E7', file: 'bots/src/build/planners/roads.ts', old: 'if (why) ctx.backoff.fail(l.endRef, t.elements.some((e) => e.placed + e.cleared > 0));', new: 'if (false as boolean) ctx.backoff.fail(l.endRef);' },
	{ id: 'E11', file: 'bots/src/build/planners/roads.ts', old: 'ctx.backoff.fail(l.endRef, t.elements.some((e) => e.placed + e.cleared > 0));', new: 'ctx.backoff.fail(l.endRef);' },
	{ id: 'E8', file: 'bots/src/build/planners/roads.ts', old: '			ctx.backoff.fail(end.ref);\n', new: '' },
	{ id: 'E9', file: E, old: "if (o.def.anchor === 'end') save();", new: '' },
	{ id: 'E10', file: 'bots/src/build/engine/state.ts', old: 'blocked: (ref) => (file.endBackoff?.[ref]?.until ?? 0) > clock(),', new: 'blocked: () => false,' },
];
```

```js
const R = 'bots/src/build/planners/roads.ts';
export default [
	{ id: 'Z1', file: 'bots/src/build/planners/road-router.ts', old: 'Math.max(wt[i] + 1, hi[i] + 1)', new: 'wt[i] + 1' },
	{ id: 'Z2', file: R, old: '? [...bridgeRoom(run, half), ...ops] : ops)', new: '? ops : ops)' },
	{ id: 'Z3', file: R, old: 'y <= run.y[i] + 4; y++) out.push', new: 'y <= run.y[i] + 3; y++) out.push' },
	{ id: 'Z4', file: R, old: 'for (let o = -half; o <= half; o++) for (let y = run.y[i]; y <= run.y[i] + 4; y++) out.push', new: 'for (let o = 0; o <= 0; o++) for (let y = run.y[i]; y <= run.y[i] + 4; y++) out.push' },
];
```

**Phase commit (integrator), R3.** Explicit paths again.
```bash
git add bots/src/build/planners/roads.ts bots/src/build/planners/road-tags.ts bots/src/build/bots/roads.ts bots/src/build/bots/index.ts bots/panel/lib.ts \
  bots/test/build/roads-planner.test.ts bots/test/build/road-tags.test.ts bots/test/build/roads-engine.test.ts bots/test/build/roads-plan-walk.test.ts \
  bots/test/build/road-real.ts bots/test/build/roads-real-terrain.test.ts bots/test/build/bots.test.ts bots/test/build/city-tags.test.ts
git commit -m "feat(bots): the Roads bot (planner, link tag, BotDef, panel row)" -- <the same paths>
```

---

## Notes for the integrator and the later lanes

- **R4 (arch, suspension)** widens `chooseBridge`; R3 already keeps those runs whole and `fitBridge` already asks `chooseBridge` for the kind. A route with a span that has no bridge is `bridge span` (backoff), never a half road.
- **R6 (e2e, docs)** must check on a real server what the fake cannot: that a bot **can fly in water and through a freshly blasted bore** (departure 5; the fake's `flyTo` ignores terrain), that `placeMany` into water with `expect` really writes (the SDK says so; this is its first user), and that the tunnel blast with `tunnel_tnt` shows. The docs: `docs/geotags.md` (the linker recipe's key is now `<town>/<element>/link`; the one-link-per-district-pair rule), `docs/bots.md`, `bots/src/build/README.md` (the `anchor: 'end'`, `finish`, `watches` hooks, `Op.over`, the loose hover), the guide's Rule 1 lines.
- **The kid look-out change is dormant today** (strict bot); it is the code a lenient roads bot would need (`kidRules: 'lenient'` is one line in `roadPlanner`), and `engine-road.test.ts` runs it with a lenient stub so it is not dead code.
- **Estate tags (R5)** write `road-end` and `door` tags with `data.town`; `districtOf` falls back to the key's town part when `data.town` is missing, so a producer that omits it still gets a district.
- **Known limits, on purpose:** `routeRoad` is not sliced (one synchronous call); the facts of a 160-block pair read about 40,000 columns (sliced); a road over 160 blocks, across the seam or ending within 24 blocks of the world's edge is never planned; the bot does not join a road mid-segment; **other bots avoid a route only where it is built** (plus the one-cell box of its start): a district planned across the unbuilt part of a route makes that road skip cells and end unverified, which is benign (no link, nothing of anyone's overwritten, and the end is given up for good because blocks were placed). Making `siblingBots`/`otherTowns` also avoid the unbuilt columns of a non-done `anchor: 'end'` plan (with a gap of about 3) would close it; it changes every other bot's avoid list, so it is not done here (gate 2, N2).
# Section D: Estate and Roman tags (R5), the roads e2e leg and docs (R6), the final verification (V1)

Phase 4 tasks R5 and R6 are serial with each other and commit themselves (the integrator does not commit them). V1 runs
after R4, R5 and R6 are all in. Read the spec (§4, §5, §7) and the header's "Names fixed across tasks" first.

**Measured on the scratch copy of `roadbuilder` HEAD (fd61b85), SDK built with `npm run build:bot`:**

| Command | Before | After R5 | After R6 |
|---|---|---|---|
| `cd bots && npx vitest run test/build` | 20 files, 182 tests (about 126 s) | 21 files, 196 tests | 22 files, 205 tests |
| `cd bots && npx vitest run` | 88 files, 973 tests (derived: 89/987 minus R5's 14 tests, measured) | 89 files, 987 tests (about 130 s) | 90 files, 996 tests (about 150 s) |
| `cd bots && npx tsc -p tsconfig.json --noEmit` and `npx eslint .` | clean | clean | clean |
| root `npx tsc -p tsconfig.json --noEmit` | clean | clean | clean |
| `npm run test:bot` | 10 files, 227 tests | same | same |

(These are the numbers with R1 to R4 absent. V1 records the real ones; the counts of R5 and R6 are exact deltas.)

**Setup for either task (a scratch copy is how you check your own work; the worktree has no `node_modules` and no SDK `dist`):**

```bash
S=$(mktemp -d /tmp/plan-d.XXXXXX)
cd /home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder
git archive HEAD | tar -x -C $S                       # committed state only: copy your uncommitted files over it with cp
cp -al /home/julien/Projects/Minicraft/.claude/worktrees/geotags/node_modules $S/node_modules   # hard links: the SDK build's bundle guard rejects a symlink out of the tree
cp -a /home/julien/Projects/Minicraft/.claude/worktrees/geotags/bots/node_modules $S/bots/node_modules
(cd $S && npm run build:bot)                          # writes packages/minicraft-bot/dist (about 1 s); needed once
```

When the work is done: `rm -rf $S`. (In the real worktree, run the same commands in place after `npm ci --prefer-offline
--no-audit --no-fund` or the same `cp -al` of `node_modules`, as phase 0 set up.)

---

## Task R5: Estate and Roman tags

**Why:** the Mansion and Roman bots build the longest roads and the biggest doors in the world and tag none of them, so
the roads bot could never link an estate. The City's mapping (`planners/city-tags.ts`) is the model: pure, by key, done
elements only.

**Reality of the code that differs from the spec text (the spec says "Estate bot"; there is none):** the estate planner
(`planners/estate.ts`, `estatePlanner(layout)`) is shared by exactly two bots, `mansionBot` and `romanBot`. Both are wired.
The boulevard is `plan.segments`, cut by `boulevardPieces` into pieces `m0`, `m1`, … of at most 24 cells (`PIECE`); the
elements are `street-m<i>` (kind `street`, `segment` set), `b<n>-<kind>` (kind `building`) and `street-lamps`. A district
has one boulevard, so its ends are the first cell of piece `m0` and the last cell of the last piece. The road to an older
district (`road-to-old`) starts at the district box's rim, not at a boulevard end, so, as the spec says, `open` is always
true and `joinedAt` is null.

**Files:**
- Create `bots/src/build/planners/estate-tags.ts`
- Create `bots/test/build/estate-fixture.ts`, `bots/test/build/estate-tags.test.ts`
- Modify `bots/src/build/planners/city-tags.ts` (export five helpers: `boxFor`, `point`, `finished`, `roadTag`, `doorTag`; no behaviour change)
- Modify `bots/src/build/bots/roman.ts`, `bots/src/build/bots/mansion.ts` (wire `withEstateTags`; the planner is shared by both, so both are wired; the header's file table lists both)
- Modify `bots/test/build/city-tags.test.ts` (the test "which bots tag"). R3 (phase 3) has already changed that test to add `'roads'`: the edit below is written against R3's text.

**Interfaces (exact):**

```ts
// planners/estate-tags.ts
export function estateTags(t: Town, doorX: (b: PlacedBuilding) => number | null): WantedTag[];
export const ESTATE_TAGS: PlannerTags;                                   // { types: ['road', 'road-end', 'door'], wanted: estateTags, joinedAt: () => null }
export const withEstateTags: <C>(p: Planner<C>) => Planner<C>;
// planners/city-tags.ts (now exported, unchanged)
export function boxFor(cells: ReadonlyArray<readonly [number, number, number]>): GeoBox | null;
export const point: (x: number, y: number, z: number) => [number, number, number];
export const finished: (e: TownElement) => boolean;
export function roadTag(t: Town, e: TownElement, s: Segment): WantedTag | null;
export function doorTag(t: Town, e: TownElement, b: PlacedBuilding, doorX: number): WantedTag | null;
```

Tag keys: `<town>/street-m<i>/road`; `<town>/street-m<first>/end-start`; `<town>/street-m<last>/end-end`; `<town>/b<n>-<kind>/door`.
A one-piece boulevard owns both ends. Heights follow the City's convention: a box is the road block (`plazaY`); an
`approach` is the standing cell one above it (`plazaY + 1` for an end, `floorY + 1` for a door).

- [ ] **Step 1: Baseline (record it).**

```bash
cd $S/bots && npx vitest run test/build
```
Expected: `Test Files  20 passed (20)`, `Tests  182 passed (182)` (about 2 minutes; the city and estate planning tests are slow).

- [ ] **Step 2: Write the fixture and the tests first (they must fail: the module does not exist yet).**

Create `bots/test/build/estate-fixture.ts`:

```ts
// A hand-built estate district for the geotag tests: a real boulevard in pieces and two real Roman villas facing it
// (one a side), with the planner's own element ids (`estateElements`), all `status`. No world needed.
import type { Col, Dir } from '../../src/build/engine/geometry.js';
import type { PlacedBuilding, Segment, Town, TownElement, TownPlan } from '../../src/build/engine/state.js';
import { blueprintOf } from '../../src/build/library/registry.js';
import { STYLE_FAMILIES, type CityStyle } from '../../src/build/library/styles.data.js';
import { BOULEVARD_HALF, boulevardPieces, estateElements, placeFacing } from '../../src/build/planners/estate.js';

export const ESTATE_STYLE = STYLE_FAMILIES.roman[0] as CityStyle;

/** A boulevard of `len` cells from `start` along `dir` (in pieces of 24) and, unless `villas: false`, a villa on each side at 10 along. */
export function estateDistrict(o: { start?: Col; dir?: Dir; len?: number; y?: number; villas?: boolean; status?: TownElement['status']; id?: string } = {}): Town {
	const dir = o.dir ?? { x: 1, z: 0 };
	const y = o.y ?? 70;
	const road: Segment = { id: 'm', start: o.start ?? { x: 100, z: 300 }, dir, len: o.len ?? 60, half: BOULEVARD_HALF };
	const buildings: PlacedBuilding[] = [];
	if (o.villas !== false) {
		const bp = blueprintOf('roman_villa', ESTATE_STYLE, 1);
		buildings.push(placeFacing(bp, 'roman_villa', 1, road, 1, 10, y), placeFacing(bp, 'roman_villa', 1, road, -1, 10, y));
	}
	const segments = boulevardPieces(road);
	const xs = [road.start.x, road.start.x + dir.x * (road.len - 1), ...buildings.flatMap((b) => [b.box.x0, b.box.x1])];
	const zs = [road.start.z, road.start.z + dir.z * (road.len - 1), ...buildings.flatMap((b) => [b.box.z0, b.box.z1])];
	const box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
	const plan: TownPlan = { centre: { x: (box.x0 + box.x1) >> 1, z: (box.z0 + box.z1) >> 1 }, plazaY: y, style: ESTATE_STYLE.name, segments, buildings, lamps: [], box };
	const elements = estateElements(plan);
	for (const e of elements) Object.assign(e, { status: o.status ?? 'done', placed: 5 });
	return { id: o.id ?? 'tn1', style: ESTATE_STYLE.name, plan, elements, status: 'building', t: 0 };
}

/** The villa's real door x. */
export const villaDoorX = (b: PlacedBuilding): number | null => blueprintOf(b.kind, ESTATE_STYLE, b.seed).doorX;
```


Create `bots/test/build/estate-tags.test.ts`:

```ts
// The estate's geotag mapping (planners/estate-tags.ts): pure, so every rule is tested on a hand-built district; then
// once through the engine on the Roman bot (the wiring: a bot whose BotDef forgot `withEstateTags` tags nothing).
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import { BOT_DEFS } from '../../src/build/bots/index.js';
import { mansionBot } from '../../src/build/bots/mansion.js';
import { romanBot } from '../../src/build/bots/roman.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import type { TownFile } from '../../src/build/engine/state.js';
import { parseTagKey } from '../../src/build/engine/tagging.js';
import { estateTags } from '../../src/build/planners/estate-tags.js';
import { attachTags, FakeBody, FakeTagServer, FakeWorld } from '../fake-port.js';
import { estateDistrict, villaDoorX } from './estate-fixture.js';

const tagsOf = (t = estateDistrict()) => estateTags(t, villaDoorX);
const byType = (tags: ReturnType<typeof tagsOf>) => {
	const m: Record<string, number> = {};
	for (const t of tags) m[t.type] = (m[t.type] ?? 0) + 1;
	return m;
};
const keys = (tags: ReturnType<typeof tagsOf>) => tags.map((x) => x.key).sort();

describe('estate tags: what a finished district has', () => {
	it('a 3-piece boulevard with two villas has 3 roads, 2 road ends (one at each end of the whole boulevard) and 2 doors', () => {
		const t = estateDistrict();
		expect(t.plan.segments.map((s) => s.id)).toEqual(['m0', 'm1', 'm2']);
		const tags = tagsOf(t);
		expect(byType(tags)).toEqual({ road: 3, 'road-end': 2, door: 2 });
		expect(keys(tags)).toEqual([
			'tn1/b0-roman_villa/door', 'tn1/b1-roman_villa/door', 'tn1/street-m0/end-start', 'tn1/street-m0/road', 'tn1/street-m1/road', 'tn1/street-m2/end-end', 'tn1/street-m2/road',
		].sort());
		// Red on: a road end per piece (6 ends), an end owned by the wrong piece, or no ends / doors at all.
	});

	it('every tag is invisible, has a valid unique key of at most 64 characters, and a valid box', () => {
		const keySet = new Set<string>();
		for (const t of tagsOf()) {
			expect(t.visible ?? false, t.key).toBe(false);
			expect(t.key, t.key).toMatch(/^[A-Za-z0-9._/:-]{1,64}$/);
			expect(parseTagKey(t.key), t.key).not.toBeNull();
			expect(keySet.has(t.key), `duplicate ${t.key}`).toBe(false);
			keySet.add(t.key);
			const [x0, y0, z0, x1, y1, z1] = t.box;
			expect([x0, x1, z0, z1].every((v) => Number.isInteger(v) && v >= 0 && v <= 511)).toBe(true);
			expect(y0 <= y1 && z0 <= z1).toBe(true);
			expect(JSON.stringify(t.data).length, t.key).toBeLessThan(4096);
		}
		// Red on: a tag that defaults to visible, or a key with a space.
	});

	it('a road tag is its piece: segment id, compass direction, half 2, a box of the piece at the road block', () => {
		const t = estateDistrict();
		const road = (id: string) => tagsOf(t).find((x) => x.key === `tn1/street-${id}/road`)!;
		expect(road('m0').data).toMatchObject({ segment: 'm0', dir: 'e', half: 2, town: 'tn1' });
		expect(road('m0').box).toEqual([100, 70, 298, 123, 70, 302]);
		expect(road('m2').box).toEqual([148, 70, 298, 159, 70, 302]); // the last piece is the 12 cells that remain
		// Red on: a box taken from the whole boulevard, a half of 1, or a y other than the road block (plazaY).
	});

	it('the start end points against the boulevard and the far end along it; the approach is the standing cell one past the road, one above its block', () => {
		const t = estateDistrict();
		const end = (k: string) => tagsOf(t).find((x) => x.key === k)!;
		const a = end('tn1/street-m0/end-start'), b = end('tn1/street-m2/end-end');
		expect(a.data).toMatchObject({ dir: 'w', segment: 'm0', open: true, approach: [99, 71, 300] });
		expect(a.box).toEqual([100, 70, 300, 100, 70, 300]);
		expect(b.data).toMatchObject({ dir: 'e', segment: 'm2', open: true, approach: [160, 71, 300] });
		expect(b.box).toEqual([159, 70, 300, 159, 70, 300]);
		// Red on: an approach on the road cell, at the road block's y (the linker would be one block low), on the wrong side, or an end on a different cell than the boulevard's first and last.
	});

	it('a north-south boulevard: the ends are n (start) and s (far)', () => {
		const t = estateDistrict({ dir: { x: 0, z: 1 }, start: { x: 200, z: 100 }, len: 50 });
		const tags = tagsOf(t);
		expect(tags.find((x) => x.key.endsWith('end-start'))!.data).toMatchObject({ dir: 'n', approach: [200, 71, 99] });
		expect(tags.find((x) => x.key.endsWith('end-end'))!.data).toMatchObject({ dir: 's', approach: [200, 71, 150] });
		expect(tags.find((x) => x.key === 'tn1/street-m0/road')!.data.dir).toBe('s');
		// Red on: compass letters taken east–west only.
	});

	it('a one-piece boulevard owns both ends, and a door is the front wall cell with its approach just outside, facing the boulevard', () => {
		const one = tagsOf(estateDistrict({ len: 20, villas: false }));
		expect(keys(one)).toEqual(['tn1/street-m0/end-end', 'tn1/street-m0/end-start', 'tn1/street-m0/road']);
		const t = estateDistrict();
		const tags = tagsOf(t);
		for (const [i, b] of t.plan.buildings.entries()) {
			const e = t.elements.find((x) => x.building === b)!;
			const d = tags.find((x) => x.key === `tn1/${e.id}/door`)!;
			const f = b.front;
			const a = d.data.approach as number[];
			expect(a[1]).toBe(b.floorY + 1);
			expect(a[0] - d.box[0] === f.x && a[2] - d.box[2] === f.z, `door ${i} approach is one cell along the front`).toBe(true);
			expect(d.data).toMatchObject({ facing: f.z < 0 ? 'n' : 's', building: e.id, kind: 'roman_villa' });
			expect(d.data.facing, `building ${i}`).toBe(i === 0 ? 'n' : 's'); // side +1 (south of an east–west boulevard) faces north
		}
		// Red on: an approach on the wrong side of the door, a door facing away from the boulevard, or a one-piece boulevard that gives only one end.
	});

	it('a building with no door gets no door tag', () => {
		const t = estateDistrict();
		const tags = estateTags(t, (b) => (b === t.plan.buildings[0] ? null : villaDoorX(b)));
		expect(byType(tags).door).toBe(1);
		// Red on: a door tag at doorX null (a NaN box).
	});
});

describe('estate tags: only what was built whole', () => {
	it('an element that is todo, building, abandoned or done with skipped ops gets no tag, and the ends follow their piece', () => {
		const t = estateDistrict();
		const el = (id: string) => t.elements.find((e) => e.id === id)!;
		el('street-m0').status = 'todo';
		el('street-m2').skipped = 1;
		el('b0-roman_villa').status = 'abandoned';
		el('b1-roman_villa').status = 'building';
		expect(keys(tagsOf(t))).toEqual(['tn1/street-m1/road']);
		// Red on: tagging by plan instead of by result, testing `status` and not `skipped`, or an end tagged while its piece is not done.
	});

	it('is deterministic, and a district with no boulevard gives nothing', () => {
		expect(tagsOf(estateDistrict())).toEqual(tagsOf(estateDistrict()));
		const t = estateDistrict();
		t.plan.segments = [];
		t.elements = t.elements.filter((e) => e.kind === 'building');
		expect(byType(tagsOf(t))).toEqual({ door: 2 });
	});

	it("never claims the city's element ids: a street named like a city piece is ignored", () => {
		const t = estateDistrict();
		t.elements[0].id = 'street-h0-0';
		t.elements.forEach((e) => {
			if (e.kind === 'street') e.id = e.id.replace('street-m', 'street-h0-');
		});
		expect(byType(tagsOf(t)).road ?? 0).toBe(0);
		// Red on: no check of the piece id (a lamp row or a city piece in a state file would be tagged as a boulevard).
	});
});

describe('estate tags: the world edge and the seam', () => {
	it('a boulevard across the east–west seam has seam boxes with canonical x, and its start end wraps to x = 511', () => {
		const t = estateDistrict({ start: { x: 500, z: 300 }, len: 30, villas: false });
		const tags = tagsOf(t);
		for (const x of tags) for (const v of [x.box[0], x.box[3]]) expect(v >= 0 && v <= 511, x.key).toBe(true);
		const m0 = tags.find((x) => x.key === 'tn1/street-m0/road')!;
		expect([m0.box[0], m0.box[3]]).toEqual([500, 11]); // 500 … 523 → canonical 500 … 11
		const far = tags.find((x) => x.key === 'tn1/street-m1/end-end')!;
		expect((far.data.approach as number[])[0]).toBe(18); // the cell past the last one: 500 + 30 = 530 → canonical 18
		const west = estateDistrict({ start: { x: 0, z: 300 }, len: 30, villas: false });
		expect(estateTags(west, villaDoorX).find((x) => x.key.endsWith('end-start'))!.data.approach).toEqual([511, 71, 300]);
		// Red on: boxes built with raw x (≥ 512: a bad box that switches the tagging off) or an approach at x = -1.
	});

	it('an end whose approach cell is off the world (north of z = 0) is skipped, never thrown; a box above the world is skipped too', () => {
		const t = estateDistrict({ dir: { x: 0, z: 1 }, start: { x: 200, z: 0 }, len: 30, villas: false });
		expect(keys(tagsOf(t))).toEqual(['tn1/street-m0/road', 'tn1/street-m1/end-end', 'tn1/street-m1/road']);
		expect(() => tagsOf(estateDistrict({ y: 300 }))).not.toThrow();
		expect(tagsOf(estateDistrict({ y: 300 }))).toEqual([]);
		// Red on: an approach at z = −1 (a tag the server accepts but nothing can continue from).
	});
});

describe('estate tags: which bots tag', () => {
	it('the Mansion and Roman bots tag their districts with road, road-end and door only (no crossings), and never close an end', () => {
		for (const def of [mansionBot, romanBot]) {
			const tags = def.planner().tags!;
			expect(tags, def.id).toBeDefined();
			expect([...tags.types].sort()).toEqual(['door', 'road', 'road-end']);
			expect(tags.joinedAt(estateDistrict())).toBeNull();
		}
		expect(BOT_DEFS.find((d) => d.id === 'village')?.planner().tags).toBeUndefined();
		// Red on: a BotDef that forgot `withEstateTags`, or a tags object that lists 'intersection' (the sweep would remove a city's crossings).
	});
});

describe('estate tags: the engine asserts them (Roman bot, fake tag server)', () => {
	it('a restarted bot whose whole district is done tags it: the same keys the pure mapping gives, and nothing off', async () => {
		const t = estateDistrict({ start: { x: 120, z: 300 } });
		const world = new FakeWorld();
		t.plan.plazaY = 70;
		const path = join(mkdtempSync(join(tmpdir(), 'estate-tags-')), 'Caesar.json');
		const file: TownFile = { v: 1, town: t, past: [], owned: {} };
		writeFileSync(path, JSON.stringify(file));
		const server = new FakeTagServer();
		const body = new FakeBody();
		body.world = world;
		body.current = { x: 120.5, y: world.surfaceY(120, 300) + 1, z: 300.5, yaw: 0, pitch: 0 };
		attachTags(body, world, 'Caesar', server);
		const log: Array<Record<string, unknown>> = [];
		let clock = 1_000_000;
		const h = runBuildBot({ def: romanBot, name: 'Caesar', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: false, statePath: path, log: (e) => log.push(e), rng: seededRng(11), clock: () => (clock += 700), paceMs: 0, known: new Set(blockNames()) });
		const want = keys(estateTags(t, villaDoorX));
		const end = Date.now() + 15_000;
		while (Date.now() < end && server.tags.size < want.length) await new Promise((r) => setTimeout(r, 20));
		await h.tagsIdle();
		await h.stop();
		expect([...server.tags.values()].map((x) => x.key).sort()).toEqual(want);
		expect(want.length).toBe(7);
		expect(log.filter((e) => e.k === 'geotags-off')).toEqual([]);
		// Red on: romanBot without `withEstateTags` (the server stays empty), or a planner whose door tags use the city's grid.
	}, 60_000);
});
```


**Red on** (each test names its breakage in its own comment; the table in step 7 runs them): the 3-piece count (`a road end per
piece`), the field and box test (`a box from the whole boulevard`, `half 1`, `wrong y`), the end test (`approach on the road cell`, `at
the road block's y`, `wrong side`), the north-south test (`compass letters east-west only`), the one-piece and door test, the
no-door test, the done-only test (`status without skipped`), the id test (`no check of the piece id`), the seam and edge tests
(`raw x`, `approach at z = -1`), the which-bots test (`a BotDef that forgot withEstateTags`, `'intersection' listed`) and the
engine test (`romanBot without withEstateTags`).

Edit `bots/test/build/city-tags.test.ts`, the last `describe` (R3's text of it, from its Step 1: the title and the list name the roads bot; this adds the two estate bots):

```ts old=bots/test/build/city-tags.test.ts count=1
	it('the City, Smart City and Roads bots tag; the others (village, mansion, roman) do not', () => {
		const tagging = BOT_DEFS.filter((d) => d.planner().tags !== undefined).map((d) => d.id).sort();
		expect(tagging).toEqual(['city', 'roads', 'smartcity']);
		// Red on: a bot whose BotDef forgot `withCityTags` or `withRoadTags` (its roads or links would never be tagged), or a village that starts tagging unasked.
```

```ts new
	it('the City, Smart City, Mansion, Roman and Roads bots tag; the village does not', () => {
		const tagging = BOT_DEFS.filter((d) => d.planner().tags !== undefined).map((d) => d.id).sort();
		expect(tagging).toEqual(['city', 'mansion', 'roads', 'roman', 'smartcity']);
		// Red on: a bot whose BotDef forgot `withCityTags`, `withEstateTags` or `withRoadTags` (its roads or links would never be tagged), or a village that starts tagging unasked. (The estate bots' own mapping is test/build/estate-tags.test.ts.)
```


Run: `cd $S/bots && npx vitest run test/build/estate-tags.test.ts`.
Expected: red, `Failed to resolve import "../../src/build/planners/estate-tags.js"`.

- [ ] **Step 3: Export the City helpers.** In `bots/src/build/planners/city-tags.ts` make exactly these five declarations `export`ed:

```diff
@@ -31,5 +31,5 @@ const TOP = 255;
 
 /** The tight box of cells (canonical x, so one across the seam is a seam box), or null when it would be no valid box. */
-function boxFor(cells: ReadonlyArray<readonly [number, number, number]>): GeoBox | null {
+export function boxFor(cells: ReadonlyArray<readonly [number, number, number]>): GeoBox | null {
 	if (cells.some(([, y, z]) => y < 0 || y > TOP || z < 0 || z >= WORLD)) return null;
 	try {
@@ -40,5 +40,5 @@ function boxFor(cells: ReadonlyArray<readonly [number, number, number]>): GeoBox
 }
 
-const point = (x: number, y: number, z: number): [number, number, number] => [wrapX(x), y, z];
+export const point = (x: number, y: number, z: number): [number, number, number] => [wrapX(x), y, z];
 
 /** The road end a grid has at its rim. `owner` is the element whose cells reach it; `cell` is the road's last cell. */
@@ -63,5 +63,5 @@ export function rimEnds(g: CityGrid): RimEnd[] {
 }
 
-const finished = (e: TownElement) => e.status === 'done' && e.skipped === 0;
+export const finished = (e: TownElement) => e.status === 'done' && e.skipped === 0;
 
 const SEGMENT = /^street-([hv])(\d+)-(\d+)$/;
@@ -83,5 +83,5 @@ function closedEnd(t: Town, g: CityGrid): string | null {
 }
 
-function roadTag(t: Town, e: TownElement, s: Segment): WantedTag | null {
+export function roadTag(t: Town, e: TownElement, s: Segment): WantedTag | null {
 	const h = s.half ?? CITY_ROAD_HALF;
 	const p = { x: -s.dir.z, z: s.dir.x };
@@ -112,5 +112,5 @@ function endTag(t: Town, e: TownElement, end: RimEnd, closed: string | null): Wa
 }
 
-function doorTag(t: Town, e: TownElement, b: PlacedBuilding, doorX: number): WantedTag | null {
+export function doorTag(t: Town, e: TownElement, b: PlacedBuilding, doorX: number): WantedTag | null {
 	const w = toWorld(b, doorX, 0), a = toWorld(b, doorX, -1), y = b.floorY + 1;
 	const box = boxFor([point(w.x, y, w.z), point(w.x, y + 1, w.z)]);
```


- [ ] **Step 4: Create `bots/src/build/planners/estate-tags.ts`.**

```ts
/**
 * The estate planner's geotags (docs/geotags.md, spec §4): for the boulevard of a Mansion or Roman district, one `road`
 * tag per finished piece, one `road-end` tag for each open end of the whole boulevard, and one `door` tag per finished
 * building. Pure, like the city's (`city-tags.ts`, whose box and road/door builders it reuses): the same district state
 * always gives the same list, so a restart re-asserts exactly what it asserted before.
 *
 * What an element owns (an element is `done` only when it was built whole: never an abandoned or partly skipped one):
 * - `street-m<i>`: its `road`; the boulevard's start end (`end-start`, on the piece that holds the boulevard's first
 *   cell) and its far end (`end-end`, on the piece that holds the last cell). A one-piece boulevard owns both.
 * - `b<n>-<kind>`: its `door`, when the blueprint has one.
 * Both ends are always `open: true`: the road to an older district (`road-to-old`) starts at the district's box rim, not
 * at a boulevard end, so nothing here closes an end (`joinedAt` is null and the tagger never closes an older end for us).
 * Heights are the city's: a road-end box is the road block (`plazaY`), its `approach` the standing cell one above it,
 * the cell just past the boulevard's end on its centre line; a door's `approach` is `floorY + 1`.
 */
import { wrapX } from 'minicraft-bot';
import type { Col, Dir } from '../engine/geometry.js';
import type { PlacedBuilding, Segment, Town, TownElement } from '../engine/state.js';
import { tagKey } from '../engine/tagging.js';
import { boxFor, compass, doorTag, finished, point, roadTag } from './city-tags.js';
import type { Planner, PlannerTags, WantedTag } from './planner.js';

const WORLD = 512;
const PIECE = /^street-m\d+$/;

/** The open end of boulevard piece `s`: its first cell (`start`, outward = against the piece's direction) or its last. */
function endTag(t: Town, e: TownElement, s: Segment, which: 'start' | 'end'): WantedTag | null {
	const out: Dir = which === 'start' ? { x: -s.dir.x, z: -s.dir.z } : s.dir;
	const k = which === 'start' ? 0 : s.len - 1;
	const cell: Col = { x: s.start.x + s.dir.x * k, z: s.start.z + s.dir.z * k };
	const approach: Col = { x: cell.x + out.x, z: cell.z + out.z };
	if (approach.z < 0 || approach.z >= WORLD) return null; // the world's edge: nothing could continue there
	const y = t.plan.plazaY;
	const box = boxFor([point(cell.x, y, cell.z)]);
	return box ? { type: 'road-end', key: tagKey(t.id, e.id, `end-${which}`), box, data: { segment: s.id, dir: compass(out), approach: [wrapX(approach.x), y + 1, approach.z], open: true, town: t.id } } : null;
}

/** The tags of every finished element of an estate district (none for a district with no boulevard). */
export function estateTags(t: Town, doorX: (b: PlacedBuilding) => number | null): WantedTag[] {
	const first = t.plan.segments[0], last = t.plan.segments.at(-1);
	const out: WantedTag[] = [];
	const add = (w: WantedTag | null) => {
		if (w) out.push(w);
	};
	for (const e of t.elements) {
		if (!finished(e)) continue;
		if (e.kind === 'building' && e.building) {
			const dx = doorX(e.building);
			if (dx !== null) add(doorTag(t, e, e.building, dx));
			continue;
		}
		if (e.kind !== 'street' || !e.segment || !PIECE.test(e.id)) continue;
		add(roadTag(t, e, e.segment));
		if (e.segment.id === first?.id) add(endTag(t, e, e.segment, 'start'));
		if (e.segment.id === last?.id) add(endTag(t, e, e.segment, 'end'));
	}
	return out;
}

export const ESTATE_TAGS: PlannerTags = { types: ['road', 'road-end', 'door'], wanted: estateTags, joinedAt: () => null };

/** The planner with the estate's geotags (kept out of estate.ts so the planner and its tags stay apart). */
export const withEstateTags = <C>(p: Planner<C>): Planner<C> => ({ ...p, tags: ESTATE_TAGS });
```


- [ ] **Step 5: Wire the two bots.**

`bots/src/build/bots/roman.ts`:

```diff
@@ -1,4 +1,5 @@
 /** The Roman bot: a Roman town on a boulevard (the Colosseum once, a temple, villas, a port), built fast (placeMany). */
 import { estatePlanner, type EstateLayout } from '../planners/estate.js';
+import { withEstateTags } from '../planners/estate-tags.js';
 import type { BotDef } from './bot.js';
 
@@ -24,5 +25,5 @@ export const romanPlanner = estatePlanner(ROMAN_LAYOUT);
 
 export const romanBot: BotDef = {
-	id: 'roman', title: 'Roman bot', stateDir: 'roman', family: 'roman', planner: romanPlanner, selector: 'rules',
+	id: 'roman', title: 'Roman bot', stateDir: 'roman', family: 'roman', planner: () => withEstateTags(romanPlanner()), selector: 'rules',
 	blasting: true, fastBuild: true, packed: true, searchRadius: 150, anchor: 'last-district', cooldownMs: 15 * 60_000, what: 'Roman town', restWhere: '',
 };
```


`bots/src/build/bots/mansion.ts`:

```diff
@@ -1,4 +1,5 @@
 /** The Mansion bot: a boulevard of grand estates and palatial mansions, built fast (placeMany), the city's kid-help rule. */
 import { estatePlanner, type EstateLayout } from '../planners/estate.js';
+import { withEstateTags } from '../planners/estate-tags.js';
 import type { BotDef } from './bot.js';
 
@@ -16,5 +17,5 @@ export const mansionPlanner = estatePlanner(MANSION_LAYOUT);
 
 export const mansionBot: BotDef = {
-	id: 'mansion', title: 'Mansion bot', stateDir: 'mansion', family: 'mansion', planner: mansionPlanner, selector: 'rules',
+	id: 'mansion', title: 'Mansion bot', stateDir: 'mansion', family: 'mansion', planner: () => withEstateTags(mansionPlanner()), selector: 'rules',
 	blasting: true, fastBuild: true, packed: true, searchRadius: 150, anchor: 'last-district', cooldownMs: 15 * 60_000, what: 'mansion row', restWhere: '',
 };
```


(`planner` is a factory in a `BotDef`: `() => Planner`. The wrapper makes a fresh planner each call, like `cityBot`.)

- [ ] **Step 6: Green.**

```bash
cd $S/bots && npx vitest run test/build/estate-tags.test.ts test/build/city-tags.test.ts test/build/bots.test.ts test/build/tagging.test.ts test/build/estate.test.ts
cd $S/bots && npx tsc -p tsconfig.json --noEmit && npx eslint src test
```
Expected: the first command passes (estate-tags 14 tests, city-tags 20, plus the rest), the second prints no error.
Then `npx vitest run test/build`: `Test Files  21 passed (21)`, `Tests  196 passed (196)`.

- [ ] **Step 7: Instrument check (mutants).** The tests are only worth anything if they go red on the breakage they name. On the
scratch copy, apply each mutation, run the two test files, confirm the named tests fail, restore with `cp`, and finish
with a clean run. (`rtk proxy` stops the output filter from hiding the failure lines; plain `npx vitest` works too.)

```bash
cd $S/bots
F=src/build/planners/estate-tags.ts; cp $F /tmp/et.bak; cp src/build/bots/roman.ts /tmp/roman.bak
run(){ echo "== $1"; rtk proxy npx vitest run test/build/estate-tags.test.ts test/build/city-tags.test.ts 2>&1 | grep -E "^ +×|Tests " | cut -c1-140 | head -8; }
sed -i "s/planner: () => withEstateTags(romanPlanner())/planner: romanPlanner/" src/build/bots/roman.ts; run "M1 roman without tags"; cp /tmp/roman.bak src/build/bots/roman.ts
sed -i "s/if (e.segment.id === first?.id) add/add/; s/if (e.segment.id === last?.id) add(endTag(t, e, e.segment, 'end'));/add(endTag(t, e, e.segment, 'end'));/" $F; run "M2 ends on every piece"; cp /tmp/et.bak $F
sed -i "s/\[wrapX(approach.x), y + 1, approach.z\]/[wrapX(approach.x), y, approach.z]/" $F; run "M3 approach at the road block's y"; cp /tmp/et.bak $F
sed -i "s/if (!finished(e)) continue;/if (e.status !== 'done') continue;/" $F; run "M4 skipped ignored"; cp /tmp/et.bak $F
sed -i "s/\[wrapX(approach.x), y + 1/[approach.x, y + 1/" $F; run "M5 raw x"; cp /tmp/et.bak $F
sed -i "s/ || !PIECE.test(e.id)//" $F; run "M6 no piece id check"; cp /tmp/et.bak $F
sed -i "s/if (approach.z < 0 || approach.z >= WORLD) return null;//" $F; run "M7 no edge guard"; cp /tmp/et.bak $F
sed -i "s/const out: Dir = which === 'start' ? { x: -s.dir.x, z: -s.dir.z } : s.dir;/const out: Dir = s.dir;/" $F; run "M8 the start end points along the road"; cp /tmp/et.bak $F
sed -i "s/types: \['road', 'road-end', 'door'\]/types: ['road', 'intersection', 'road-end', 'door']/" $F; run "M9 lists intersection"; cp /tmp/et.bak $F
run "restored"; diff /tmp/et.bak $F && diff /tmp/roman.bak src/build/bots/roman.ts && echo restored
```
Expected (measured): M1 fails the two which-bots tests and the engine test (that one after its 15 s wait); M2 fails the 3-piece
count, the north-south, the done-only, the edge and the engine tests; M3 the end test, the north-south and the seam tests;
M4 the done-only test; M5 the seam test; M6 the id test; M7 the edge test; M8 the end, north-south, seam and edge tests; M9 the
which-bots test; "restored" `Tests  34 passed (34)`. Any mutant that stays green means a test cannot go red: fix the test, not the mutant.

- [ ] **Step 8: Commit (explicit paths).**

```bash
cd /home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder
git status --short            # only the files below (and nothing from .claude/agent-memory)
git add bots/src/build/planners/estate-tags.ts bots/src/build/planners/city-tags.ts bots/src/build/bots/roman.ts bots/src/build/bots/mansion.ts \
	bots/test/build/estate-fixture.ts bots/test/build/estate-tags.test.ts bots/test/build/city-tags.test.ts
git commit -m "feat(geotags): the Mansion and Roman bots tag their boulevard, its ends and their doors" -m "estateTags: road per piece, road-end at both ends of the boulevard (open), door per building; withEstateTags on both estate bots." \
	-m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>" -m "Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9" -- \
	bots/src/build/planners/estate-tags.ts bots/src/build/planners/city-tags.ts bots/src/build/bots/roman.ts bots/src/build/bots/mansion.ts \
	bots/test/build/estate-fixture.ts bots/test/build/estate-tags.test.ts bots/test/build/city-tags.test.ts
```

---

## Task R6: the roads e2e leg and the docs

**Depends on:** R3's files from step 1 (the scene finder's `buildable` runs the planner through `test/build/road-real.ts`), and R1 and R3 as registered for the last two steps (the leg needs `roadsBot` in `BOT_DEFS`, so the CLI command `roads` exists and
a `link` tag is written).

**What the leg assumes about the bot (R3's contract; if R3 differs, change the leg, not the bot, and tell the integrator):**

| Assumption | Where used |
|---|---|
| the CLI command `roads` exists (`BOT_DEFS` entry, id `roads`), flags `--target local --world <uuid> --name Roady` | `run()` |
| it reads `road-end` tags from any tagger and takes the nearest open end of **another** district. The leg gives the two ends different **taggers** (`DistrictA`, `DistrictB`) and different key **town ids** (`tnA/…`, `tnB/…`), so either rule for "another district" holds | scene setup |
| it writes one `link` tag whose `data.refs` holds both end ids, key `<town>/<last element>/link` (R3 departure 3), and that a **bot's** client sees (the server sends invisible tags to bots only: the kid never sees them) | link checks |
| after the link is `done` the district's `town.status` is `'done'` within a minute, and its done elements carry `cols` or `segment` | walk-check footprint |
| a restart with every end linked plans nothing and makes no edit | second run |
| `h.stats` has `placed`, `cleared`, `refused`, `failed`, `current` (it is the build engine's `TownStats`) | progress, second run |

**Files:**
- Create `bots/test/roads-scene.ts`, `bots/test/build/roads-scene.test.ts`, `bots/test/e2e-roads.ts`
- Modify `bots/test/e2e.ts` (register the leg `roads`)
- Modify `bots/README.md`, `docs/bots.md`, `docs/geotags.md`, `bots/src/build/README.md`, `docs/bot-builders-guide.md`

**Why a site is found, not built:** the roads bot never tunnels through or bridges over a bot's or a kid's blocks (only
natural rock; a kid's edit is a kid cell, a bot's block is not natural), so a hill and a lake made with edits would test
nothing. `findScene` therefore scans the real generated terrain (the same on the real server and in `FakeWorld`: seed 12345,
gen 3) for two level road ends 36 to 64 columns apart on one row with a natural hill of at least 6 above the ends and at least 5
water columns between, **and only accepts a scene the roads planner really builds** (`accept`: `buildable` runs the router,
`fitBridge`, the generators and the plan walk on the fake world, which is the server's terrain). The first pick on this world,
ends (300, 122, 360) and (348, 123, 360), is a lake at the foot of a steep hill: the planner finds it `too-steep` (and before the
router fix, `bridge-below-ground`), so the bot never plans and the leg only times out after 30 minutes. The leg searches the one
area that holds a buildable scene, `{ x0: 310, x1: 348, z0: 264, z1: 268 }`: ends (346, 129, 268) and (410, 129, 268) (standing
cells 347 and 409), a hill 7 high over 23 columns, a lake 5 columns wide on the straight line; the road is ground 57 columns, a
pier bridge 10, ground 6 (identical on the real server and the fake, measured). No scene on this terrain makes the router bore:
it goes round the hill (the "inside the hill" count in the walk line is the cut, not a tunnel), so the tunnel is tested by the
fake-world integration (`roads-engine.test.ts`), not by this leg. The two "districts" are one `road-end` tag each, written by two
bots: the leg does not build City districts (that takes 25 minutes each); what the roads bot reads of a City is exactly those tags.

**Interfaces (exact):**

```ts
// test/roads-scene.ts
export interface Col { x: number; z: number }
export interface Cell extends Col { y: number }
export interface World { getBlock(x: number, y: number, z: number): number }
export interface Scene { a: Cell; b: Cell; approachA: Cell; approachB: Cell; wet: number; hill: number; wetCols: Col[]; hillCols: Array<Col & { top: number }> }
export function groundOf(w: World, x: number, z: number): { y: number; wet: boolean };
export function findScene(w: World, o: { avoid: Col; avoidR?: number; area?: { x0: number; x1: number; z0: number; z1: number }; minHill?: number; minWet?: number; accept?: (s: Scene) => boolean }): Scene | null;
export function buildable(world: WorldView, s: Scene, half?: number): boolean;     // the roads planner's router, fitBridge, generators and plan walk build a road between the scene's standing cells
export function standable(w: World, x: number, y: number, z: number): boolean;
export function walkCheck(w: World, footprint: ReadonlySet<string>, from: Cell, to: Cell): Cell[] | null;   // null: no way
export function dilate(cols: Iterable<Col>, r: number): Set<string>;
// test/e2e-roads.ts
export interface RoadsLegCtx { check(ok: boolean, what: string): boolean; info(what: string): void }
export async function roadsLeg(c: RoadsLegCtx, budgetMs?: number): Promise<void>;   // default 1_800_000
```

- [ ] **Step 1: Write the scene helpers and their tests.**

Create `bots/test/roads-scene.ts`:

```ts
/**
 * The roads e2e leg's two pure helpers (test/e2e-roads.ts), kept apart so vitest can test them on the fake world:
 * - `findScene`: two "districts" on the real terrain, 36 to 64 columns apart on one row, with a natural hill and a natural
 *   lake between them, both ends on level ground (the hill and the lake must be natural: the roads bot never tunnels
 *   through, or bridges over, a bot's or a kid's blocks, so a scene built with edits would test nothing);
 * - `walkCheck`: a breadth-first walk over the cells a built link covers, by the rules of spec §2 (each step up or down at
 *   most 1, the cells above the lower floor free in both columns, no liquid underfoot, no gap), on the world as a client
 *   sees it. It is independent of the bot's own `verifyRoute`, and confined to the link's footprint so it cannot go round.
 */
import { blockName, isLiquidId, isSolidId } from 'minicraft-bot';
import { verifyRoute } from '../src/build/planners/road-verify.js';
import { plannedWorld } from '../src/build/planners/roads.js';
import type { WorldView } from '../src/port.js';
import { planRealRoad } from './build/road-real.js';

export interface Col { x: number; z: number }
export interface Cell extends Col { y: number }
export interface World { getBlock(x: number, y: number, z: number): number }

/** A scene: `a` and `b` are the road blocks of the two road ends (ground level), `approachA/B` the standing cells beyond them. */
export interface Scene {
	a: Cell; b: Cell; approachA: Cell; approachB: Cell;
	/** How many columns the line between the approaches is under water, and the tallest hill on it above the ends. */
	wet: number; hill: number;
	/** The columns that are water, and the hill's columns (ground more than 2 above the ends), on the straight line. */
	wetCols: Col[]; hillCols: Array<Col & { top: number }>;
}

const FOLIAGE = /leaves|_log$|^log|wood/;
const TOP = 200;

/** A column's ground: the first solid block from the top that is not a tree, and whether water lies over it. */
export function groundOf(w: World, x: number, z: number): { y: number; wet: boolean } {
	let y = TOP;
	for (; y > 0; y--) {
		const id = w.getBlock(x, y, z);
		if (isLiquidId(id)) {
			let g = y;
			while (g > 0 && (isLiquidId(w.getBlock(x, g, z)) || !isSolidId(w.getBlock(x, g, z)))) g--;
			return { y: g, wet: true };
		}
		if (isSolidId(id) && !FOLIAGE.test(blockName(id) ?? '')) return { y, wet: false };
	}
	return { y: 0, wet: false };
}

export interface FindOpts {
	/** Keep every point of the line at least this far from here (the kid's spawn and his pillar). */
	avoid: Col; avoidR?: number;
	/** The area searched (x0..x1, z0..z1); default 120..340, 150..360. */
	area?: { x0: number; x1: number; z0: number; z1: number };
	minHill?: number; minWet?: number;
	/** Only a scene this accepts is returned (tried only for a scene that would be the best so far): `buildable`, so the leg's bot can plan it. */
	accept?: (s: Scene) => boolean;
}

/** The shortest such scene (ties: the levellest ends, then the lowest z, x), or null. Deterministic for a given world. */
export function findScene(w: World, o: FindOpts): Scene | null {
	const area = o.area ?? { x0: 120, x1: 340, z0: 150, z1: 360 };
	const minHill = o.minHill ?? 6, minWet = o.minWet ?? 5, avoidR = o.avoidR ?? 40;
	const cache = new Map<string, { y: number; wet: boolean }>();
	const col = (x: number, z: number) => {
		const k = `${x},${z}`;
		let c = cache.get(k);
		if (!c) cache.set(k, (c = groundOf(w, x, z)));
		return c;
	};
	let best: { s: Scene; key: number[] } | null = null;
	for (let z = area.z0; z <= area.z1; z += 2) for (let x = area.x0; x <= area.x1; x += 2) for (let d = 36; d <= 64; d += 4) {
		const a = col(x, z), b = col(x + d, z);
		if (a.wet || b.wet || Math.abs(a.y - b.y) > 1) continue;
		// The standing cell beyond each end is on ground as high as the end itself, so the end is a real road end.
		if (col(x + 1, z).y !== a.y || col(x + d - 1, z).y !== b.y || col(x + 1, z).wet || col(x + d - 1, z).wet) continue;
		if ([x, x + d / 2, x + d].some((px) => Math.hypot(px - o.avoid.x, z - o.avoid.z) < avoidR)) continue;
		const lvl = Math.max(a.y, b.y);
		const wetCols: Col[] = [], hillCols: Array<Col & { top: number }> = [];
		let hill = 0;
		for (let i = 8; i < d - 8; i++) {
			const c = col(x + i, z);
			if (c.wet) wetCols.push({ x: x + i, z });
			else {
				hill = Math.max(hill, c.y - lvl);
				if (c.y - lvl > 2) hillCols.push({ x: x + i, z, top: c.y });
			}
		}
		if (hill < minHill || wetCols.length < minWet) continue;
		const key = [d, Math.abs(a.y - b.y), z, x];
		if (best && cmp(key, best.key) >= 0) continue;
		const s: Scene = {
			a: { x, y: a.y, z }, b: { x: x + d, y: b.y, z }, approachA: { x: x + 1, y: a.y + 1, z }, approachB: { x: x + d - 1, y: b.y + 1, z },
			wet: wetCols.length, hill, wetCols, hillCols,
		};
		if (o.accept && !o.accept(s)) continue;
		best = { key, s };
	}
	return best?.s ?? null;
}

/** Whether the roads planner builds a road between the scene's two standing cells on `world` (the router, `fitBridge`, the generators and the plan walk): a scene it cannot build only makes the e2e leg wait out its budget. */
export function buildable(world: WorldView, s: Scene, half = 2): boolean {
	const r = planRealRoad(world, { x: s.approachA.x, z: s.approachA.z, y: s.a.y }, { x: s.approachB.x, z: s.approachB.z, y: s.b.y }, half);
	return typeof r !== 'string' && verifyRoute(plannedWorld(world, r.ops), r.route, half).ok;
}

const cmp = (p: number[], q: number[]): number => {
	for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return p[i] - q[i];
	return 0;
};

const passable = (w: World, x: number, y: number, z: number): boolean => {
	const id = w.getBlock(x, y, z);
	return !isSolidId(id) && !isLiquidId(id);
};

/** A cell a player can stand in: a solid floor under it (water is not solid, so a flooded floor is no floor) and two free, dry cells (feet and head). */
export function standable(w: World, x: number, y: number, z: number): boolean {
	const floor = w.getBlock(x, y - 1, z);
	return isSolidId(floor) && passable(w, x, y, z) && passable(w, x, y + 1, z);
}

/**
 * A walk from `from` to `to` (standing cells) through the columns of `footprint` only, or null. A step moves one column
 * (4 neighbours) and changes the feet height by at most 1; the three cells from the lower feet cell up must be free in
 * both columns (the jump's headroom). Returns the standing cells in order.
 */
export function walkCheck(w: World, footprint: ReadonlySet<string>, from: Cell, to: Cell): Cell[] | null {
	const key = (c: Cell) => `${c.x},${c.y},${c.z}`;
	if (!standable(w, from.x, from.y, from.z) || !standable(w, to.x, to.y, to.z)) return null;
	const prev = new Map<string, Cell | null>([[key(from), null]]);
	const queue: Cell[] = [from];
	for (let i = 0; i < queue.length; i++) {
		const c = queue[i];
		if (c.x === to.x && c.y === to.y && c.z === to.z) {
			const out: Cell[] = [];
			for (let p: Cell | null = c; p; p = prev.get(key(p)) ?? null) out.push(p);
			return out.reverse();
		}
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
			const nx = c.x + dx, nz = c.z + dz;
			if (!footprint.has(`${nx},${nz}`)) continue;
			for (const dy of [0, 1, -1]) {
				const n: Cell = { x: nx, y: c.y + dy, z: nz };
				if (prev.has(key(n)) || !standable(w, n.x, n.y, n.z)) continue;
				const low = Math.min(c.y, n.y);
				if (!passable(w, c.x, low + 2, c.z) || !passable(w, n.x, low + 2, n.z)) continue;
				prev.set(key(n), c);
				queue.push(n);
			}
		}
	}
	return null;
}

/** The columns within `r` of every given column, as `x,z` keys. */
export function dilate(cols: Iterable<Col>, r: number): Set<string> {
	const out = new Set<string>();
	for (const c of cols) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) out.add(`${c.x + dx},${c.z + dz}`);
	return out;
}
```


Create `bots/test/build/roads-scene.test.ts`:

```ts
// The roads e2e leg's helpers (test/roads-scene.ts) on the fake world: the scene it would pick, and the walk check that
// decides whether a built link may be walked. The e2e leg can only run with a real server; these keep its instruments honest.
import { describe, expect, it } from 'vitest';
import { buildable, dilate, findScene, groundOf, standable, walkCheck, type Cell } from '../roads-scene.js';
import { FakeWorld } from '../fake-port.js';

const row = (x0: number, x1: number, z: number) => Array.from({ length: x1 - x0 + 1 }, (_, i) => ({ x: x0 + i, z }));

describe('findScene: a natural hill and a natural lake between two level ends', () => {
	const w = new FakeWorld();
	const s = findScene(w, { avoid: { x: 256, z: 256 } })!;

	it('finds one on the generated world, with the facts the leg relies on', () => {
		expect(s).not.toBeNull();
		const d = s.b.x - s.a.x;
		expect(d).toBeGreaterThanOrEqual(36);
		expect(d).toBeLessThanOrEqual(64);
		expect(s.a.z).toBe(s.b.z);
		expect(Math.abs(s.a.y - s.b.y)).toBeLessThanOrEqual(1);
		expect(s.hill).toBeGreaterThanOrEqual(6);
		expect(s.wet).toBeGreaterThanOrEqual(5);
		// The ends are dry ground, and the standing cell past each is one above ground of the same height.
		for (const [c, ap] of [[s.a, s.approachA], [s.b, s.approachB]] as const) {
			expect(groundOf(w, c.x, c.z)).toEqual({ y: c.y, wet: false });
			expect(groundOf(w, ap.x, ap.z)).toEqual({ y: c.y, wet: false });
			expect(ap.y).toBe(c.y + 1);
		}
		// Red on: a scene whose lake is not water or whose hill is not above the ends (the leg would route over flat ground and prove nothing).
		for (const c of s.wetCols) expect(groundOf(w, c.x, c.z).wet, `${c.x},${c.z}`).toBe(true);
		for (const c of s.hillCols) expect(c.top, `${c.x},${c.z}`).toBeGreaterThan(Math.max(s.a.y, s.b.y) + 2);
	});

	it('is deterministic, and keeps 40 from the kid', () => {
		expect(findScene(w, { avoid: { x: 256, z: 256 } })).toEqual(s);
		for (const px of [s.a.x, (s.a.x + s.b.x) / 2, s.b.x]) expect(Math.hypot(px - 256, s.a.z - 256)).toBeGreaterThanOrEqual(40);
		// Red on: a scene on the kid's pillar (the leg's "nothing within 12 of the pillar" check would fail for the wrong reason).
		const near = findScene(w, { avoid: { x: s.a.x + 20, z: s.a.z }, avoidR: 30 });
		expect(near === null || near.a.x !== s.a.x || near.a.z !== s.a.z).toBe(true);
	});

	it('returns null when the terrain has no such place (demands no hill can meet)', () => {
		expect(findScene(w, { avoid: { x: 256, z: 256 }, minHill: 200 })).toBeNull();
	});
});

describe('findScene with `accept`: only a scene the roads planner builds', () => {
	const w = new FakeWorld();
	const avoid = { x: 256, z: 256 };
	const area = { x0: 310, x1: 348, z0: 264, z1: 268 };

	it("the first pick (a lake at the foot of a steep hill) cannot be built; the leg's scene can, and is what `accept` finds", () => {
		expect(buildable(w, findScene(w, { avoid })!)).toBe(false);
		const s = findScene(w, { avoid, area, accept: (c) => buildable(w, c) })!;
		expect(s).not.toBeNull();
		expect([s.a, s.b]).toEqual([{ x: 346, y: 129, z: 268 }, { x: 410, y: 129, z: 268 }]);
		expect(buildable(w, s)).toBe(true);
		expect(findScene(w, { avoid, area: { x0: 300, x1: 300, z0: 360, z1: 360 }, accept: (c) => buildable(w, c) })).toBeNull();
		// Red on: a finder that ignores `accept` (the lake at the foot of the hill is picked again, and the leg times out after 30 minutes), or a `buildable` that does not run the planner's router, \`fitBridge\`, generators and plan walk (the first pick passes).
	}, 120_000);
});

describe('walkCheck: the leg\'s walk, by the spec\'s rules, on a flat test world', () => {
	// A flat floor of stone at y = 60 with air above it, over x 95..140, z 95..110; the link is the row z = 102 from x = 100 to 130.
	const flat = () => {
		const w = new FakeWorld();
		w.fill({ x: 95, y: 40, z: 95 }, { x: 140, y: 80, z: 110 }, 'air');
		w.fill({ x: 95, y: 40, z: 95 }, { x: 140, y: 60, z: 110 }, 'stone');
		return w;
	};
	const foot = dilate(row(100, 130, 102), 2);
	const A: Cell = { x: 100, y: 61, z: 102 }, B: Cell = { x: 130, y: 61, z: 102 };
	const raise = (w: FakeWorld, x0: number, x1: number, y: number) => w.fill({ x: x0, y, z: 95 }, { x: x1, y, z: 110 }, 'stone');

	it('walks a straight flat road, and returns its cells in order', () => {
		const p = walkCheck(flat(), foot, A, B)!;
		expect(p[0]).toEqual(A);
		expect(p.at(-1)).toEqual(B);
		expect(p).toHaveLength(31);
		// Red on: a search that returns the cells reversed or only the goal.
	});

	it('walks a staircase of one block a step', () => {
		const w = flat();
		raise(w, 110, 140, 61);
		raise(w, 120, 140, 62);
		const p = walkCheck(w, foot, A, { x: 130, y: 63, z: 102 })!;
		expect(p.map((c) => c.y)).toEqual([...Array(10).fill(61), ...Array(10).fill(62), ...Array(11).fill(63)]);
		// Red on: a walk that refuses any rise (null here).
	});

	it('refuses a step of 2', () => {
		const w = flat();
		raise(w, 115, 140, 61);
		raise(w, 115, 140, 62);
		expect(walkCheck(w, foot, A, { x: 130, y: 63, z: 102 })).toBeNull();
		// Red on: a step limit of 2 instead of 1.
	});

	it('refuses a gap, and water underfoot', () => {
		const gap = flat();
		gap.fill({ x: 115, y: 40, z: 95 }, { x: 116, y: 60, z: 110 }, 'air');
		expect(walkCheck(gap, foot, A, B)).toBeNull();
		const wet = flat();
		wet.fill({ x: 115, y: 60, z: 95 }, { x: 116, y: 60, z: 110 }, 'water');
		expect(walkCheck(wet, foot, A, B)).toBeNull();
		const flooded = flat();
		flooded.fill({ x: 115, y: 61, z: 95 }, { x: 116, y: 62, z: 110 }, 'water'); // the road itself under water: feet and head cells are liquid
		expect(walkCheck(flooded, foot, A, B)).toBeNull();
		// Red on: stepping over a hole (a walk that ignores the floor), or wading (liquid counted as free).
	});

	it('refuses a step with no headroom (a ceiling 3 above the lower floor in either column)', () => {
		const w = flat();
		raise(w, 115, 140, 61);
		raise(w, 114, 114, 63); // over the lower side of the step: feet 61, so cells 61 and 62 are free but 63 is not
		expect(walkCheck(w, foot, A, { x: 130, y: 62, z: 102 })).toBeNull();
		const ok = flat();
		raise(ok, 115, 140, 61);
		expect(walkCheck(ok, foot, A, { x: 130, y: 62, z: 102 })).not.toBeNull();
		// Red on: a headroom rule of two cells (the jump up a block needs three).
	});

	it('stays on the link\'s footprint: a gap can be walked round only when the footprint lets it', () => {
		const gap = flat();
		gap.fill({ x: 115, y: 40, z: 98 }, { x: 116, y: 60, z: 106 }, 'air');
		const wide = new Set<string>();
		for (let x = 95; x <= 135; x++) for (let z = 95; z <= 110; z++) wide.add(`${x},${z}`);
		expect(walkCheck(gap, wide, A, B), 'round the gap on a wide footprint').not.toBeNull();
		expect(walkCheck(gap, foot, A, B), 'the same gap on the link\'s own footprint').toBeNull();
		expect(standable(flat(), 100, 61, 102)).toBe(true);
		expect(standable(flat(), 100, 60, 102), 'inside the floor').toBe(false);
		// Red on: a walk that ignores the footprint (the SDK walking round the lake would pass a link that has no bridge).
	});
});
```


- [ ] **Step 2: Run them.**

```bash
cd $S/bots && npx vitest run test/build/roads-scene.test.ts
```
Expected: `Tests  10 passed (10)` (about 10 s: the planner's router runs on each candidate scene).

- [ ] **Step 3: Instrument check (mutants).** The walk check is the leg's verdict: if it cannot refuse a step of 2, a gap, a ceiling or a
bypass, a passing leg proves nothing.

```bash
cd $S/bots
F=test/roads-scene.ts; cp $F /tmp/rs.bak
run(){ echo "== $1"; rtk proxy npx vitest run test/build/roads-scene.test.ts 2>&1 | grep -E "^ +×|Tests " | cut -c1-120 | head -8; }
sed -i "s/for (const dy of \[0, 1, -1\])/for (const dy of [0, 1, 2, -1])/" $F; run "N1 step of 2 allowed"; cp /tmp/rs.bak $F
sed -i "s/\t\t\t\tif (!passable(w, c.x, low + 2, c.z) || !passable(w, n.x, low + 2, n.z)) continue;//" $F; run "N2 no headroom rule"; cp /tmp/rs.bak $F
sed -i "s/if (!footprint.has(\`\${nx},\${nz}\`)) continue;//" $F; run "N3 walk ignores the footprint"; cp /tmp/rs.bak $F
sed -i "s/return !isSolidId(id) \&\& !isLiquidId(id);/return !isSolidId(id);/" $F; run "N4 wading allowed"; cp /tmp/rs.bak $F
sed -i "s/if (hill < minHill || wetCols.length < minWet) continue;/if (hill < 0) continue;/" $F; run "N5 no hill or lake demanded"; cp /tmp/rs.bak $F
sed -i "s/if (a.wet || b.wet || Math.abs(a.y - b.y) > 1) continue;/if (a.wet || b.wet) continue;/" $F; run "N6 uneven ends"; cp /tmp/rs.bak $F
sed -i "s/return out.reverse();/return out;/" $F; run "N7 path not reversed"; cp /tmp/rs.bak $F
sed -i "s/if (o.accept \&\& !o.accept(s)) continue;//" $F; run "N10 accept ignored"; cp /tmp/rs.bak $F
sed -i "s/return typeof r !== 'string' \&\& verifyRoute(plannedWorld(world, r.ops), r.route, half).ok;/return true;/" $F; run "N11 buildable always true"; cp /tmp/rs.bak $F
sed -i "s/ < avoidR)) continue;/ < 0)) continue;/" $F; run "N8 no distance from the kid"; cp /tmp/rs.bak $F
sed -i "s/if (prev.has(key(n)) || !standable(w, n.x, n.y, n.z)) continue;/if (prev.has(key(n))) continue;/" $F; run "N9 no floor test on a step"; cp /tmp/rs.bak $F
run restored; diff /tmp/rs.bak $F && echo restored
```
Expected (measured): N1 fails "refuses a step of 2"; N2 fails "refuses a step with no headroom"; N3 fails "stays on the link's
footprint"; N4 fails "refuses a gap, and water underfoot"; N5 fails the two `findScene` tests that name the hill and the lake; N6
fails the facts test; N7 fails the two path tests; N8 fails "is deterministic, and keeps 40 from the kid"; N9 fails five tests;
N10 and N11 fail the `accept` test; restored `Tests  10 passed (10)`.

- [ ] **Step 4: Write the e2e leg and register it.**

Create `bots/test/e2e-roads.ts`:

```ts
/**
 * The roads e2e leg: our own mcserver on a free port (never 8080), a scripted kid ("Noah") beside a dirt pillar he made,
 * and two "districts" that are only what the roads bot reads of a City: one `road-end` geotag each, written by two bots
 * ("DistrictA", "DistrictB") on level ground about 40 to 64 columns apart, with a natural hill and a natural lake between them
 * (`findScene`, test/roads-scene.ts). The real CLI's `roads` command runs in-process. Within the budget it must route, build
 * and verify the link and write one `link` tag that closes both ends; then
 * - a walk check by the spec's rules, over the link's own footprint, on the world as the kid's client sees it, finds a way from
 *   one end's standing cell to the other's, and a bot walks it;
 * - a second run on the same state (a new CLI process-in-process) makes zero edits and leaves the link tag as it was;
 * - nothing the bot did is within 12 of the kid's pillar, it never halted, and the kid's client sees every edit it recorded.
 *
 *   BOTS_E2E_SCRATCH=<scratch> node_modules/.bin/tsx bots/test/e2e-roads.ts   (this leg alone)
 *   BOTS_E2E_SCRATCH=<scratch> npm --prefix bots run e2e -- --only roads
 *
 * It needs the roads bot (`roadsBot`, id `roads`, in BOT_DEFS) and its `link` tag; it reads the plan only through
 * `town.elements` (their `cols` or `segment`) and `town.status`, and `town.plan.link` as an unchecked field.
 */
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BlockedError, boxOf, BotClient, isOpenRoadEnd, roadEndTag } from 'minicraft-bot';
import type { GeoTag } from 'minicraft-bot';
import { main as cliMain } from '../src/cli.js';
import type { TownHandle } from '../src/build/engine/engine.js';
import { streetCols } from '../src/build/engine/geometry.js';
import type { Town } from '../src/build/engine/state.js';
import type { Vec3 } from '../src/types.js';
import { Kid } from './kid-client.js';
import { removeBuild, scratchRoot, startServer, TOKEN } from './mcserver.js';
import { FakeWorld } from './fake-port.js';
import { buildable, dilate, findScene, groundOf, walkCheck, type Cell, type Col } from './roads-scene.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RoadsLegCtx { check(ok: boolean, what: string): boolean; info(what: string): void }

/** Every column an element of the link covers (a `cols` list, or a segment's cross-section). */
const footprintOf = (t: Town): Col[] => t.elements.filter((e) => e.status === 'done').flatMap((e) => e.cols ?? (e.segment ? streetCols(e.segment) : []));

export async function roadsLeg(c: RoadsLegCtx, budgetMs = 1_800_000): Promise<void> {
	const server = await startServer();
	if (server.port === 8080 || server.port === 18090) throw new Error(`refusing port ${server.port}`);
	c.info(`mcserver pid ${server.pid} on ${server.url}`);
	const stateRoot = mkdtempSync(join(scratchRoot(), 'roads-state-'));
	const clients: BotClient[] = [];
	let kid: Kid | null = null;
	let handle: TownHandle | null = null;
	let cli: BotClient | null = null;
	const run = async (world: string, onTown: (h: TownHandle, cl: BotClient) => void): Promise<string[]> => {
		const lines: string[] = [];
		await cliMain(['roads', '--target', 'local', '--world', world, '--name', 'Roady'], {
			makeClient: (opts) => new BotClient({ ...opts, url: server.url }),
			stateRoot, env: {}, readFile: () => null, print: (l) => lines.push(l), onTown,
		});
		return lines;
	};
	try {
		const world = await server.createWorld('e2e-roads');
		kid = await Kid.connect({ url: server.url, token: TOKEN, world, name: 'Noah' });
		await sleep(500);
		const p = kid.pose();
		const px = Math.floor(p.x) + 2, pz = Math.floor(p.z);
		const g = kid.world.groundY(px + 0.5, pz + 0.5, p.y + 2) ?? Math.floor(p.y);
		const pillar: Vec3[] = [0, 1, 2, 3].map((i) => ({ x: px, y: g + i, z: pz }));
		for (const cell of pillar) c.check(await kid.place(cell, 'dirt'), `the kid placed his pillar cell ${cell.x},${cell.y},${cell.z}`);

		// The scene: two level road ends with a natural hill and a natural lake between them, far from the kid.
		// The area holds the one scene the planner builds on this terrain (the first pick, a lake at the foot of a steep hill, is too steep to route);
		// `buildable` checks it on the fake world, which is the server's terrain (seed 12345, gen 3).
		const fake = new FakeWorld();
		const scene = findScene(kid.world, { avoid: { x: px, z: pz }, area: { x0: 310, x1: 348, z0: 264, z1: 268 }, accept: (s) => buildable(fake, s) });
		if (!c.check(scene !== null, 'a site with a natural hill and lake between two level ends was found')) return;
		const sc = scene!;
		const hillTop = new Map(sc.hillCols.map((q) => [`${q.x},${q.z}`, q.top]));
		const wet = new Set(sc.wetCols.map((q) => `${q.x},${q.z}`));
		c.info(`scene: ends ${sc.a.x},${sc.a.y},${sc.a.z} and ${sc.b.x},${sc.b.y},${sc.b.z}; hill ${sc.hill} high over ${sc.hillCols.length} columns, lake ${sc.wet} columns`);
		const join2 = async (name: string) => {
			const cl = new BotClient({ url: server.url, token: TOKEN });
			clients.push(cl);
			const joined = await cl.connect({ world, name, skin: 'enderman' });
			return { cl, world: joined.world };
		};
		const dA = await join2('DistrictA'), dB = await join2('DistrictB');
		const endTag = (cl: BotClient, key: string, end: Cell, ap: Cell, dir: 'e' | 'w', town: string) =>
			cl.tag(roadEndTag({ box: boxOf([[end.x, end.y, end.z]]), key, segment: 'h0-0', dir, approach: [ap.x, ap.y, ap.z], open: true, data: { town } }));
		const endA = await endTag(dA.cl, 'tnA/street-h0-0/end-e', sc.a, sc.approachA, 'e', 'tnA');
		const endB = await endTag(dB.cl, 'tnB/street-h0-0/end-w', sc.b, sc.approachB, 'w', 'tnB');
		c.check(endA.id !== endB.id && endA.tagger !== endB.tagger, 'two districts, two taggers, one open road end each');

		const lines = await run(world, (h, cl) => {
			handle = h;
			cli = cl;
		});
		const h = handle as TownHandle | null;
		if (!c.check(h !== null, `the CLI started the roads bot: ${lines.join(' | ')}`) || !h) return;
		// Through a bot's client: the server sends invisible tags (every road end and link is one) to bots only, never to the kid.
		const geo = dA.world.geotags;
		await geo.ready;
		const links = () => geo.query({ type: 'link' });
		const t0 = Date.now();
		let lastInfo = 0;
		while (Date.now() - t0 < budgetMs && links().length === 0) {
			await sleep(2000);
			if (Date.now() - lastInfo > 30_000) {
				lastInfo = Date.now();
				c.info(`${Math.round((Date.now() - t0) / 1000)} s: ${h.stats.current}; placed ${h.stats.placed}, cleared ${h.stats.cleared}, refused ${h.stats.refused}, failed ${h.stats.failed}`);
			}
		}
		await h.tagsIdle();
		const secs = Math.round((Date.now() - t0) / 1000);
		// The link tag is written in the completion step: give the district its `done` status a minute to follow.
		for (let i = 0; i < 60 && h.file.town?.status !== 'done'; i++) await sleep(1000);
		const t = h.file.town;
		c.info(`link: ${t ? t.elements.map((e) => `${e.id} ${e.status} ${e.placed}+${e.cleared}/${e.ops?.length ?? '?'}`).join('; ') : 'no plan'}`);
		if (!c.check(!!t, 'a link was planned') || !t) return;
		const link = links();
		c.check(link.length === 1, `exactly one link tag was written, in ${secs} s (${link.length})`);
		const lk: GeoTag | undefined = link[0];
		c.check(!!lk && lk.data.refs instanceof Array && new Set(lk.data.refs as number[]).size === 2 && (lk.data.refs as number[]).includes(endA.id) && (lk.data.refs as number[]).includes(endB.id), `the link joins both ends (refs ${JSON.stringify(lk?.data.refs)})`);
		c.check(!!lk && typeof lk.key === 'string' && lk.key.endsWith('/link'), `its key is <town>/<last element>/link (${lk?.key})`);
		const view = { geotags: geo };
		const fresh = (id: number) => geo.get(id)!;
		c.check(!isOpenRoadEnd(view, fresh(endA.id)) && !isOpenRoadEnd(view, fresh(endB.id)), 'both ends read closed (a link references them)');
		c.check(t.status === 'done', `the link is done (${t.status})`);
		const abandoned = t.elements.filter((e) => e.status === 'abandoned').map((e) => `${e.id}: ${e.why}`);
		c.check(abandoned.length === 0, `nothing abandoned (${abandoned.join('; ')})`);
		c.check(t.elements.every((e) => e.skipped === 0), 'nothing skipped');

		// The walk check: on the world the kid's client sees, by the spec's rules, over the link's own footprint (3 columns of margin).
		await sleep(1500);
		const foot = dilate(footprintOf(t), 3);
		const path = walkCheck(kid.world, foot, sc.approachA, sc.approachB);
		if (c.check(path !== null, 'a walk exists from one end\'s standing cell to the other\'s, by the walk rules, along the link')) {
			const steps = path!;
			const bridge = steps.filter((s) => wet.has(`${s.x},${s.z}`)).length;
			const tunnel = steps.filter((s) => (hillTop.get(`${s.x},${s.z}`) ?? Infinity) - s.y > 2).length;
			c.info(`walk: ${steps.length} cells, highest ${Math.max(...steps.map((s) => s.y))}, ${bridge} over the lake's columns, ${tunnel} inside the hill's columns (below its old top by more than 2)`);
			// A bot walks it, three cells at a time (the SDK walks straight lines and refuses what blocks it).
			const w = await join2('Walker');
			w.cl.move({ x: sc.approachA.x + 0.5, y: sc.approachA.y, z: sc.approachA.z + 0.5, yaw: 0, pitch: 0 });
			await sleep(500);
			let blocked = '';
			for (let i = 3; i < steps.length + 3 && !blocked; i += 3) {
				const s = steps[Math.min(i, steps.length - 1)];
				try {
					await w.cl.walkTo({ x: s.x + 0.5, z: s.z + 0.5 });
				} catch (err) {
					blocked = err instanceof BlockedError ? `blocked before ${s.x},${s.y},${s.z}` : String(err);
				}
			}
			const end = w.cl.pose();
			c.check(blocked === '' && Math.hypot(end.x - (sc.approachB.x + 0.5), end.z - (sc.approachB.z + 0.5)) < 1.5, `a bot walked the link from end to end (${blocked || `at ${end.x.toFixed(1)}, ${end.z.toFixed(1)}`})`);
			const col = groundOf(kid.world, sc.approachB.x, sc.approachB.z);
			c.info(`far end ground ${col.y}`);
		}

		// What it touched.
		const logDir = join(stateRoot, 'logs', 'local', world);
		const log = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), 'utf8')).join('');
		c.check(!log.includes('EDITS-HALTED'), 'the tripwire never halted the bot');
		c.check(!log.includes('"k":"error"'), 'no error');
		c.check(!log.includes('"k":"geotags-off"'), 'tagging was never switched off');
		const cells = Object.entries(h.file.owned).map(([k, v]) => [...k.split(',').map(Number), v] as [number, number, number, number]);
		const nearPillar = cells.filter(([x, , z]) => Math.max(Math.abs(x - px), Math.abs(z - pz)) <= 12);
		c.check(nearPillar.length === 0, `nothing edited within 12 of the kid's pillar (${nearPillar.length} of ${cells.length})`);
		c.check(pillar.every((q) => kid!.world.blockName(kid!.world.getBlock(q.x, q.y, q.z)) === 'dirt'), 'the pillar is intact');
		const seen = cells.filter(([x, y, z, v]) => kid!.world.getBlock(x, y, z) === v).length;
		c.check(seen === cells.length, `the kid's client sees every edit the bot recorded (${seen}/${cells.length})`);

		// A second run on the same state: no new work, the link tag untouched.
		const before = { n: cells.length, id: lk?.id, rev: lk?.rev };
		await Promise.race([h.stop(), sleep(5000)]);
		(cli as BotClient | null)?.close();
		handle = null;
		cli = null;
		await sleep(1000);
		let h2: TownHandle | null = null;
		const lines2 = await run(world, (hh, cl) => {
			h2 = hh;
			cli = cl;
		});
		const second = h2 as TownHandle | null;
		if (c.check(second !== null, `the second run started: ${lines2.join(' | ')}`) && second) {
			handle = second;
			await sleep(90_000);
			await second.tagsIdle();
			c.info(`second run after 90 s: ${second.stats.current}; placed ${second.stats.placed}, cleared ${second.stats.cleared}`);
			c.check(second.stats.placed === 0 && second.stats.cleared === 0, `the second run made zero edits (${second.stats.placed} placed, ${second.stats.cleared} cleared)`);
			c.check(Object.keys(second.file.owned).length === before.n, `its state owns the same cells (${Object.keys(second.file.owned).length}/${before.n})`);
			const again = links();
			c.check(again.length === 1 && again[0].id === before.id && again[0].rev === before.rev, `the link tag is the same tag at the same revision (id ${again[0]?.id}, rev ${again[0]?.rev}; was ${before.id}, ${before.rev})`);
		}
	} finally {
		const h = handle as TownHandle | null;
		if (h) await Promise.race([h.stop(), sleep(5000)]);
		(cli as BotClient | null)?.close();
		for (const cl of clients) cl.close();
		kid?.close();
		await server.stop();
	}
}

// Run alone: `tsx bots/test/e2e-roads.ts`.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	let ok = true;
	const ctx: RoadsLegCtx = {
		check: (v, what) => {
			console.log(`   ${v ? 'ok  ' : 'FAIL'} ${what}`);
			if (!v) ok = false;
			return v;
		},
		info: (what) => console.log(`   info ${what}`),
	};
	roadsLeg(ctx)
		.catch((e: unknown) => {
			ok = false;
			console.error(e);
		})
		.finally(() => {
			removeBuild();
			console.log(ok ? 'PASS roads' : 'FAIL roads');
			process.exit(ok ? 0 : 1);
		});
}
```


Edit `bots/test/e2e.ts` (header list, import, leg line; the leg runs in the default full run too, so add nothing to `--only` defaults):

```diff
@@ -25,4 +25,6 @@
  * - `geotags`: the geotag parity script on two real bots through `realPort` against its own server: the fake port's
  *   transcript (`geotag-script.ts`) must equal the real one; see `e2e-geotags.ts`.
+ * - `roads`: the roads bot's CLI in-process on its own free-port server: two districts' road ends with a natural hill and lake
+ *   between them are linked, the walk check passes, a second run makes zero edits; see `e2e-roads.ts`.
  *
  * Safety: never port 8080, never `~/minicraft-mp`, never the live URL. Servers are ours, stopped by
@@ -60,4 +62,5 @@ import { foremanLeg } from './e2e-foreman.js';
 import { landscaperLeg } from './e2e-landscaper.js';
 import { geotagsLeg } from './e2e-geotags.js';
+import { roadsLeg } from './e2e-roads.js';
 
 /* eslint-disable @typescript-eslint/no-explicit-any */
@@ -804,4 +807,5 @@ async function main(): Promise<void> {
 		if (want('foreman')) await leg('foreman', 'the foreman CLI + a builder --join-plan, engines down: roads done and ≥ 1 lot built, nothing on the kid pillar', () => foremanLeg({ check, info }));
 		if (want('landscaper')) await leg('landscaper', 'the landscaper CLI, engines down: mines, crafts one Flattening TNT, blasts an area flat (±1), nothing within 12 of the kid pillar', () => landscaperLeg({ check, info }));
+		if (want('roads')) await leg('roads', 'the roads CLI: links two districts over a hill and a lake, the walk check passes, a second run makes zero edits, nothing near the kid pillar', () => roadsLeg({ check, info }));
 		if (want('geotags')) await leg('geotags', 'the geotag parity script: the fake port and a real server print the same transcript', () => geotagsLeg({ check, info }));
 	} finally {
```


```bash
cd $S/bots && npx tsc -p tsconfig.json --noEmit && npx eslint test
```
Expected: no output errors. (This compiles without the roads bot's registration: the leg names the command as a string and reads the plan only
through the engine's `Town` types; the scene finder imports R3's planner files for `buildable`.)

- [ ] **Step 5: Dry run without the roads bot (proves the scene, the server and the tags; only on a tree where `roadsBot` is not registered yet, otherwise skip it: step 7 replaces it).**

```bash
E=$(mktemp -d /tmp/plan-d-e2e.XXXXXX)
cd $S/bots && BOTS_E2E_SCRATCH=$E timeout 200 npx tsx test/e2e-roads.ts 2>&1 | tail -15
rm -rf $E
```
Expected (measured): `mcserver pid <n> on http://127.0.0.1:<free port>`, four `ok` pillar lines, `ok a site with a natural hill and lake
between two level ends was found`, `info scene: ends 346,129,268 and 410,129,268; hill 7 high over 23 columns, lake 5 columns`,
`ok two districts, two taggers, one open road end each`, then `ConfigError: unknown bot "roads"` and `FAIL roads`. The server is
stopped by its pid (check: `kill -0 <pid>` says no such process). After R3 this step is replaced by step 7.

- [ ] **Step 6: Docs.** Save the two scripts below (any scratch dir you own), then apply them to the worktree. `apply.py` aborts unless every
`old` text occurs exactly once, so an edit that the text no longer matches is found immediately. It applies 20 edits:
`docs/geotags.md` (the linker recipe now names the real bot; the producers section gains the estate and roads subsections; the limits
and the off-switch sentence), `docs/bots.md` (the `roads` row, the estate tagging, the architecture line, the state dirs),
`bots/README.md` (the `roads` command, the estate tags, a new "The roads bot" section, the e2e `--only` list),
`bots/src/build/README.md` (the Geotags section, a new "The roads bot" section, the water bullet) and
`docs/bot-builders-guide.md` (Rule 1: the bridge-pier exception recorded as approved by Julien's bridge request, and the roads bot's
strict kid rule and no `fastBuild`; the geotags pointers).

`docedits.py` (the fence is `~~~` because the texts hold ``` fences of their own):

<!-- file: $SCRATCH/docedits.py -->
~~~python
# (file, old, new) triples; each `old` must occur exactly once.
EDITS = []
def E(f, old, new): EDITS.append((f, old, new))

# ---- docs/geotags.md
E('docs/geotags.md',
"A bot that connects what others built (the road linker is not shipped; this is the recipe it would follow):",
"A bot that connects what others built (the roads bot, `bots/src/build/bots/roads.ts`, follows this recipe, and adds a route, a walk check, tunnels and bridges on top of it):")
E('docs/geotags.md',
"""## Producers: the City and Smart City bots

Both write invisible tags for what they build (`bots/src/build/planners/city-tags.ts`; the Village, Mansion and
Roman bots write none). Keys are `<town-id>/<element-id>/<role>`: the district id is part of the key because
segment ids repeat across districts.
""",
"""## Producers: the City, Smart City, Mansion and Roman bots, and the roads bot

The City and Smart City bots write invisible tags for what they build (`bots/src/build/planners/city-tags.ts`), the
Mansion and Roman bots those of their boulevard (`estate-tags.ts`, below), and the roads bot a `link` for each road it
builds (below); the Village bot writes none. Keys are `<town-id>/<element-id>/<role>`: the district id is part of the
key because segment ids repeat across districts.
""")
E('docs/geotags.md',
"""## Limits, and what the city bots use
""",
"""### The Mansion and Roman bots

Both use one planner (`planners/estate.ts`) and one mapping (`planners/estate-tags.ts`, `withEstateTags`): the same rules
as the City's (only an element built whole is tagged, by key, a restart makes zero creates, the stale sweep, best-effort).

| Element, when it is **done** | Tags |
|---|---|
| a boulevard piece `street-m<i>` | its `road` (`segment` `m<i>`, `dir`, `half` 2); on the piece that holds the boulevard's first cell its `end-start`, on the piece that holds its last cell its `end-end` (type `road-end`) |
| a building `b<n>-<kind>` | its `door`, when the blueprint has one (`facing`, `approach`, `building`) |

- An end's box is the boulevard's first (or last) centre-line cell, at the road block (`plazaY`); `dir` points away from
  the boulevard; `approach` is the cell just past it on the centre line, one above the road block. An end whose approach
  would be off the world (north of z = 0, south of z = 511) is not tagged.
- Both ends are always `open: true`, and these bots close nothing (`joinedAt` is null): the road to an older district starts
  at the district's box rim, not at a boulevard end, so it joins no end. A boulevard end stays open until a linker (the
  roads bot) links it.
- A district is at most 8 pieces, 2 ends and 4 doors: **14 tags** (`bots/test/build/estate-tags.test.ts`).

### The roads bot

The `roads` bot (`bots/src/build/bots/roads.ts`, planner `planners/roads.ts`) reads `road-end` and `door` tags and writes
one `link` per road it has built and verified. The `link` is written once, when every run of the route is `done`
with nothing skipped and the walk check (`verifyRoute`) passes; an abandoned or too-steep link writes nothing.

- Key `<town>/<last element>/link` (the district's id, the road's last element, then `link`: the shape the engine's tag layer
  parses, so a link whose road is gone is swept like any other tag), `box` the start approach cell, `refs` `[end id, target id]`,
  and in `data`: `ends` (the two producers' keys), `districts` (the two districts it joins), `state: 'done'`, `runs`, `length`.
  Every update re-sends the full `data` (an update replaces it). Only a bot's client sees it (the server sends invisible tags
  to bots only).
- At every cycle, and whenever a `road-end` or `door` tag is set, it re-resolves its own links by `data.ends`: a producer that
  re-created an end has a new id, so the link's `refs` are re-written, and the end never reads open again.
- Its target is the nearest open road end of **another** district, else the nearest door with no `link`. **One link per pair
  of districts**: two districts that already have a link (`data.districts`) are not joined again, however many open ends they
  have (without it two City districts with 12 rim ends each would get a road per end, forever). One roads bot per world: two
  could link the same end, and nothing arbitrates.
- An end whose road failed is left alone for 1, 2, 4, 8, 16 minutes; a road that **left blocks behind** (any placed or cleared) is
  never retried, because its debris is not natural and a second route would detour round it and build a mostly parallel road
  (delete the end's entry from `endBackoff` in the state file to free it).
- Other bots keep clear of a route only where it is built: a district planned across the unbuilt part of a route makes the road
  skip those cells and end unverified (nothing of anyone's is overwritten). A known limit.

## Limits, and what the city bots use
""")
E('docs/geotags.md',
"""Closing an older district's
end is an update of an existing tag, so it never counts against a cap.
""",
"""Closing an older district's
end is an update of an existing tag, so it never counts against a cap. A Mansion or Roman district is at most 14 tags,
and a link is one.
""")
E('docs/geotags.md',
"- **The City bots** have no flag: they switch tagging off by themselves",
"- **The tagging bots** (City, Smart City, Mansion, Roman, roads) have no flag: they switch tagging off by themselves")

# ---- docs/bots.md
E('docs/bots.md',
"joins the other build bots' districts by road. | None. | `--when` |",
"joins the other build bots' districts by road; tags its boulevard, road ends and doors as geotags ([`geotags.md`](geotags.md)). | None. | `--when` |")
E('docs/bots.md',
"| `smartcity` | (its own world) |",
"| `roads` | (City World) | Reads the geotags the City, Mansion and Roman bots write: picks the nearest open road end and the nearest other district's open end (else a door with no link), routes a road between them with managed slopes (at most 1 block of rise per 3 columns), tunnels through hills (tunnel TNT), and bridges over water and gaps (deck, pier; arch and suspension for the long spans), builds it, checks that it can be walked end to end, and writes a `link` tag ([`geotags.md`](geotags.md)). Roads are at most 160 blocks. **Strict kid rules** (it never enters Noah's towns) and no fast building. One roads bot per world. | None. | `--when` |\n| `smartcity` | (its own world) |")
E('docs/bots.md',
"build/                           the build bots (town, city, smartcity, mansion, roman): library, engine, planners, selectors (build/README.md)",
"build/                           the build bots (town, city, smartcity, mansion, roman, roads): library, engine, planners, selectors (build/README.md)")
E('docs/bots.md',
"`smartcity/`, `mansion/`, `roman/`, `helper/`",
"`smartcity/`, `mansion/`, `roman/`, `roads/`, `helper/`")

# ---- bots/README.md
E('bots/README.md',
"`smartcity`, `mansion`, `roman`, `helper`, `architect`, `foreman`, `landscaper`, `revert`.",
"`smartcity`, `mansion`, `roman`, `roads`, `helper`, `architect`, `foreman`, `landscaper`, `revert`.")
E('bots/README.md',
"""batches, every cell judged first. Each district starts beside the other build bots' districts in its world and joins
the nearest by road. State:""",
"""batches, every cell judged first. Each district starts beside the other build bots' districts in its world and joins
the nearest by road. Each finished boulevard piece, its two ends and each building's door are tagged as invisible
geotags (`docs/geotags.md`; at most 14 a district), best-effort like the City's. State:""")
E('bots/README.md',
"## The Smart City bot\n",
"""## The roads bot

`roads` (`bots/src/build/bots/roads.ts`, planner `planners/roads.ts`): reads the geotags the City, Mansion and Roman bots
write (`docs/geotags.md`), picks the nearest open road end and its target (another district's open end, else a door with
no `link`), routes a road between them, builds it and writes a `link` tag. Where the two ends are at different heights it
grades the road (at most 1 block of rise per 3 columns); a hill it bores through with tunnel TNT (only natural rock, never
next to water); water and gaps it crosses on a bridge, by span: a deck (up to 8), piers (9 to 24), arches (25 to 60) or a
suspension bridge (over 60, up to 160). It checks the finished road by a walk (`verifyRoute`) and only then writes the link.

- A road is at most 160 blocks, as wide as the narrower of its two ends (5 or 3), and never crosses the world's seam (an end
  within 24 blocks of it is skipped). A failed or unroutable end is retried after 1, 2, 4, 8, 16 minutes; a road that left blocks
  behind is never retried (its debris would make a second route detour round it): delete the end's entry from `endBackoff` in
  `bots/.state/roads/<target>/<world>/<name>.json` to free it. One link joins two districts, however many open ends they have.
- **Strict kid rules** (any kid edit is a kid cell; plans keep 12 blocks away; the stop signal applies), so it never enters
  Noah's towns, and **no fast building** (`fastBuild` is off: a big bridge takes a while). Bridge piers are the one place
  it builds into water (Julien's bridge request; `docs/bot-builders-guide.md`, rule 1).
- Run **one** roads bot per world: two could link the same end, and nothing arbitrates.
- State: `bots/.state/roads/<target>/<world>/<name>.json`. e2e leg: `roads` (two districts' road ends with a natural hill and
  lake between them: linked, the walk check passes, a second run makes zero edits). How it is built: `bots/src/build/README.md`.

```bash
npm --prefix bots run bot -- roads --target local|live --world <uuid|name> --name <n> [--skin <s>] \\
	[--when always|players] [--no-edits] [--i-deployed-the-server]
```

## The Smart City bot
""")
E('bots/README.md',
"`town`, `smartcity`, `mansion`, `roman`, `architect`,",
"`town`, `smartcity`, `mansion`, `roman`, `roads`, `architect`,")

# ---- bots/src/build/README.md
E('bots/src/build/README.md',
"""Today the City and Smart City bots do (`withCityTags` in `planners/city-tags.ts`,
applied in `bots/city.ts` and `bots/smartcity.ts`); the others leave their districts untagged.""",
"""Today the City and Smart City bots do (`withCityTags` in `planners/city-tags.ts`, applied in `bots/city.ts` and
`bots/smartcity.ts`), and so do the Mansion and Roman bots (`withEstateTags` in `planners/estate-tags.ts`, applied in
`bots/mansion.ts` and `bots/roman.ts`: a `road` per boulevard piece, a `road-end` at each end, a `door` per building);
the roads bot writes `link` tags (`planners/road-tags.ts`); the village and town bots leave their districts untagged.""")
E('bots/src/build/README.md',
"## Add a building\n",
"""## The roads bot

`roads` links what the other bots built. It is a planner like any other (`planners/roads.ts`, `roadPlanner()`), plus a few
engine options only it uses. The pieces, each pure and tested on the fake world:

| Piece | File | Does |
|---|---|---|
| profile | `library/road-profile.ts` `gradeProfile` | the road height per column: at most 1 block of rise per 3 columns, minimal cut and fill, ends exact; `null` is too steep |
| router | `planners/road-router.ts` `routeRoad` | A* over columns (40,000 nodes) into runs: `ground`, `tunnel`, `bridge`; `unroutable` or `too-steep` otherwise |
| walk check | `planners/road-verify.ts` `verifyRoute` | each step up at most 1, headroom, no liquid underfoot, no gap; run on the plan and again after building |
| tunnels | `library/road-tunnel.ts` `tunnelOps` | `null` ops for the prism (width `2·half+1`, 4 high), then floor and lamps; rejected next to liquid or a cave |
| bridges | `library/bridges.ts` `chooseBridge`, `bridgeOps` | `deck`, `pier`, `arch`, `suspension` by span; placements into water carry `over: 'water'` |
| graded paving | `engine/ops.ts` `gradedOps` | clears down to the surface, places it, fills under it, a riser at each step |
| tags | `planners/road-tags.ts` `roadLinkTags` | the `link` tag, written once the whole route is `done` and verified |

What the engine does for it: `BotDef.anchor: 'end'` (the plan's anchor is the nearest open end; its `box` is one cell, so it
walls nobody off, and kid radii come from each element's own columns), `BotDef.blastFx` (`tunnel_tnt`'s prime and boom
instead of `flatten_tnt`), `TownPlan.link` (the end and target ids and keys), and `Op.over: 'water'` (a bridge pier into
water: never lava, only in the link's own columns, each cell still judged by `judgeSafety`). A road bot may also hover in water
and under a roof, **only inside its own element's columns** (a pier's water, a tunnel's bore: otherwise every such edit was
unreachable and skipped); every other bot keeps to open sky and dry air. A kid cell by any part of an element, however long
(an arch or a suspension bridge is one element of up to 160 columns), abandons it before it starts, and a player within 16
holds a blast only when it would really cut something.

The kid rules are the strict ones and `fastBuild` is off (see the guide's rule 1). Run `cd bots && npx vitest run
test/build` for all of it; the e2e leg `roads` (`test/e2e-roads.ts`) links two districts over a natural hill and lake on a
local server.

## Add a building
""")
E('bots/src/build/README.md',
"Docks, piers and bridges are decks one block\n  above the water.",
"Docks, piers and bridges are decks one block\n  above the water (the roads bot's bridge piers are the one placement into water: ops marked `over: 'water'`, guide rule 1).")

E('docs/geotags.md',
"Two linkers can both link one end; nothing arbitrates, and a second link is harmless.",
"Two linkers can both link one end; nothing arbitrates, and a second link is harmless. (The roads bot is built on the build\n   engine, whose tag layer parses `<town>/<element>/<role>`, so it keys its link `<town>/<last element>/link` and keeps the\n   producers' keys in `data.ends`; a linker of your own may key its link as above.)")

# ---- docs/bot-builders-guide.md
E('docs/bot-builders-guide.md',
"""   pools): only into air, always last, and only where the water is walled in on its four sides and below (blocks, or
   the rest of the same pool; `contained`), so it never spreads. Never lava. Each cell goes through `checkPlace` like
   any block.
""",
"""   pools): only into air, always last, and only where the water is walled in on its four sides and below (blocks, or
   the rest of the same pool; `contained`), so it never spreads. Never lava. Each cell goes through `checkPlace` like
   any block.
   **Fourth (Julien, 2026-10-05, his bridge request): the `roads` bot's bridge piers may stand in water.** Only ops a bridge
   generator marks `over: 'water'`, never lava, only inside the link's own columns, and each placement still goes through
   `judgeSafety` and the Tripwire; nothing ever breaks water, and no other bot builds into it.
   **The `roads` bot has the strict kid rule and no fast building.** Julien granted it neither the lenient rule nor
   `fastBuild`: any kid edit is a kid cell, plans keep 12 blocks away, the stop signal applies (it never enters Noah's
   towns), and big bridges are slow. One line each in its `BotDef` (`kidRules`, `fastBuild`) switches them, with his say-so.
""")
E('docs/bot-builders-guide.md',
"""  `docs/geotags.md` ("A linker, step by step").""",
"""  `docs/geotags.md` ("A linker, step by step"); the `roads` bot (`bots/src/build/bots/roads.ts`) is the shipped example.""")
E('docs/bot-builders-guide.md',
"doorX)` that lists the tags of every finished element, and `joinedAt`. See `planners/city-tags.ts`.",
"doorX)` that lists the tags of every finished element, and `joinedAt`. See `planners/city-tags.ts` (a grid) or `planners/estate-tags.ts` (a boulevard).")
~~~


`apply.py` (saved beside `docedits.py`):

<!-- file: $SCRATCH/apply.py -->
```python
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from docedits import EDITS
root=sys.argv[1]
for f,old,new in EDITS:
    p=root+'/'+f
    s=open(p).read()
    n=s.count(old)
    assert n==1,(f,n,old[:70])
    open(p,'w').write(s.replace(old,new))
print(len(EDITS),'edits applied')
```


```bash
python3 $SCRATCH/apply.py /home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder      # expected: 20 edits applied
cd /home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder && git diff --stat -- docs bots/README.md bots/src/build/README.md
```
Expected: five files changed. Then **read the roads sentences against the built bot** (the code wins; fix the doc, in the same commit):

```bash
grep -n "kidRules\|fastBuild\|anchor\|searchRadius\|cooldownMs\|blastFx" bots/src/build/bots/roads.ts
grep -n "key:\|state:\|ends:\|runs\|length\|refs" bots/src/build/planners/road-tags.ts
grep -rn "160\|24" bots/src/build/planners/roads.ts | head
grep -n "roads" bots/panel/lib.ts
```
Check: the key is `<town>/<last element>/link`; `data` has `ends`, `districts`, `state: 'done'`, `runs`, `length`; the reach is 160 and the seam margin 24; the
backoff is 1, 2, 4, 8, 16 minutes; the bot is `kidRules` strict with `fastBuild` false; the bridge kinds and spans match
`chooseBridge` (deck up to 8, pier 9 to 24, arch 25 to 60, suspension over 60 up to 160). Also
`grep -rn "road linker is not shipped" docs bots` must print nothing, and the estate sentences are already tested (14 tags).

- [ ] **Step 7: The real run (after R1 and R3 are committed in the worktree).** Typecheck, then the leg, alone and through the runner.

```bash
cd /home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder
E=$(mktemp -d /tmp/roads-e2e.XXXXXX)
BOTS_E2E_SCRATCH=$E node_modules/.bin/tsx bots/test/e2e-roads.ts 2>&1 | tee /tmp/roads-e2e.log | tail -40       # about 15 to 30 minutes; a route of this size is 1,000+ blocks at 0.6 s each
BOTS_E2E_SCRATCH=$E npm --prefix bots run e2e -- --only roads 2>&1 | tail -15
rm -rf $E
```
(`node_modules/.bin/tsx` exists after phase 0's install; otherwise `npx tsx` from `bots/`.) The server runs on a free port with a temp
database, never 8080; both commands end with it stopped. Expected last lines `PASS roads` and, from the runner, `PASS roads` in `== summary`.
Every `ok` line must be present: one link tag with both refs, both ends read closed, the link done, nothing abandoned or skipped, a
walk exists and a bot walked it, no halt, no error, tagging never off, nothing within 12 of the pillar, the pillar intact, the kid
sees every edit, and the second run: zero edits, the same owned cells, the same link tag id and revision.
If a check fails, read `info` lines first (`link:` lists each element's status and progress; `walk:` says how many walk cells were
over the lake and inside the hill, counted on the straight line between the ends: the route curves, so the lake count is 0 on the
current scene (measured: `walk: 67 cells, highest 137, 0 over the lake's columns, 44 inside the hill's columns`) and the hill's count is the cut,
not a bore, because the router goes round hills on this terrain. The `link:` line is what says a bridge was built: `r0-ground … r1-bridge
… r2-ground` (measured: `r0-ground done 175+190/175; r1-bridge done 100+0/100; r2-ground done 19+18/19`). No `r1-bridge` element means the
road went round the water: allowed, but the scene then tested no bridge; pick another with `findScene(..., { minWet: 7, accept })` and
record the new numbers in step 5's text).
**Unverified until this step runs:** the real bot's behaviour against the real server (the build time, `town.status` becoming `done`,
the link tag's exact shape), the physical walk by the SDK's straight-line `walkTo`, and the second run's idleness.

- [ ] **Step 8: Commit (explicit paths).**

```bash
cd /home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder
git status --short
git add bots/test/roads-scene.ts bots/test/build/roads-scene.test.ts bots/test/e2e-roads.ts bots/test/e2e.ts \
	bots/README.md docs/bots.md docs/geotags.md bots/src/build/README.md docs/bot-builders-guide.md
git commit -m "test(roads): the roads e2e leg and the docs for the roads bot and the estate tags" -m "Leg: two districts' road ends over a natural hill and lake are linked, the walk check passes, a second run makes zero edits. Docs: geotags linker recipe, bots, build README, guide rule 1." \
	-m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>" -m "Claude-Session: https://claude.ai/code/session_01HgT4N3U3TuTpQrtTPUajZ9" -- \
	bots/test/roads-scene.ts bots/test/build/roads-scene.test.ts bots/test/e2e-roads.ts bots/test/e2e.ts \
	bots/README.md docs/bots.md docs/geotags.md bots/src/build/README.md docs/bot-builders-guide.md
```

---

## Task V1: whole-branch verification and the four-lens review

Runs after R1 to R6 are committed. It changes nothing unless a step finds a defect (then: fix, re-run the failing step, and re-gate
the repair with step 4 again, because repairs have repeatedly introduced defects of the kind they fixed).

- [ ] **Step 1: The commands (run from the worktree; record every number).**

```bash
cd /home/julien/Projects/Minicraft/.claude/worktrees/roadbuilder
git status --short                                      # clean (no probe files, nothing under .claude/agent-memory)
npm run build:bot                                       # the SDK dist; the bots import it
(cd bots && npx vitest run)                             # record: Test Files / Tests (measured on the whole composed plan: 105 files / 1948 tests, base 88 / 973; R6's own scratch figure with R1 to R4 absent was 90 / 996)
(cd bots && npx tsc -p tsconfig.json --noEmit)          # bots typecheck: no output
(cd bots && npx eslint .)                               # bots lint: no output
npx tsc -p tsconfig.json --noEmit                       # root typecheck: no output
npm run test:bot                                        # record the numbers (scratch figure: 10 files, 227 tests; R1 to R6 touch no SDK file, so it must not change)
npm run bots:test                                       # the repo's own entry (build:bot + bots tests): same counts as the bots vitest above
E=$(mktemp -d /tmp/roads-e2e.XXXXXX); BOTS_E2E_SCRATCH=$E npm --prefix bots run e2e -- --only roads,geotags,mansion,roman; rm -rf $E
```
Expected: every command exits 0; the e2e prints `PASS` for each leg in `== summary`. `geotags`, `mansion` and `roman` are in the list
because R1 changed the engine all three share (anchors, per-element kid radii, `Op.over`), and the default full e2e would take hours.
Record: the vitest counts (files, tests), the `test:bot` counts, and the e2e leg times. A count that went **down** against the
base (88 files / 973 tests plus the new ones) means a test file was lost: find it.

- [ ] **Step 2: The "did it touch only what it should" checks.**

```bash
git diff --stat 7465787..HEAD -- src server packages        # no game, server or SDK change by the roads branch (empty: Rule 5)
git diff --name-only 7465787..HEAD | grep -v '^bots/\|^docs/' # nothing outside bots/ and docs/
grep -rn "8080\|noah.leap-forward\|minicraft-server.leap\|\.env\.local" bots/test/e2e-roads.ts   # none
grep -rn "kidRules: 'lenient'\|fastBuild: true" bots/src/build/bots/roads.ts                  # none (strict, off)
grep -rn --include='*.ts' "over: 'water'" bots/src | grep -v "bridges.ts\|ops.ts\|engine.ts\|safety.ts"   # none: only the bridge generators set it
```
Expected: the commands print nothing (the `git diff --stat` for `src server packages` must be empty).

- [ ] **Step 3: Collect every "Red on" and the mutation list.**

```bash
grep -rn "Red on:" bots/test | sed 's/^\([^:]*\):\([0-9]*\):.*Red on:/\1:\2  RED ON:/' > /tmp/red-on.txt; wc -l /tmp/red-on.txt
git diff --name-only --diff-filter=A 7465787..HEAD | grep -E 'bots/test/.*\.test\.ts$' | xargs grep -L "Red on:"   # test files the branch ADDED with NO Red on: a plan failure (the existing ones it edited are not listed)
```
Expected: the second command lists nothing. Each reviewer receives `/tmp/red-on.txt` and the list of new test files
(`git diff --name-only 7465787..HEAD | grep test`).

- [ ] **Step 4: The four-lens review (four agents in parallel, one message).** Each is told: you are reviewing the whole `roadbuilder`
branch against `docs/superpowers/specs/2026-10-05-road-builder-design.md`; **you must RUN things, not reason about them**; review the
*instrument* as well as the design: for every `Red on:` in your lens, apply the named breakage on a scratch copy
(`S=$(mktemp -d /tmp/rev-<lens>.XXXXXX)`; `git archive HEAD | tar -x -C $S`; `cp -al` the geotags worktree's `node_modules` and `bots/node_modules`;
`npm run build:bot`; mutate with `sed`/an edit; `cd bots && npx vitest run <file>`), confirm the named test goes red and that a
green run follows the revert; report every test that stays green as a defect. Throwaway files only under your own scratch;
never `git add -A`; never touch port 8080, any systemd unit, or the live site/server; any server you start is your own free port and
temp database, stopped by port (`fuser -k <port>/tcp`). Report as: defects (with the command and its output), unrun claims, and what
you ran (counts).

| Lens | Asks (and must run) |
|---|---|
| **Rigour** | Can each test go red? Mutate the named breakage in profile (`gradeProfile` grade 1:3 to 1:2, ends not exact), router (kid ring ignored, node cap off, seam end accepted), `verifyRoute` (step of 2 accepted, headroom off, liquid ignored), bridges (a pier that stops short of the floor, no railing on one side, a deck 1 block off the grade), tunnels (liquid-shell rejection removed, a hardness-0 cell cleared), `gradedOps` (foundation missing under a fill), engine (`Op.over` ignored: the pier test fails; `anchor: 'end'` box not degenerate; per-element kid radius not used), tags (`link` written before `done`; refs not re-resolved), estate tags (the nine mutants of R5's step 7) and the e2e helpers (the nine of R6's step 3). Also: is every `expect` reachable, and does a test pass on an empty result? |
| **Engine / domain** | Run the fake-world integration (two City districts, a hill and a lake) and read the walk check's verdict on the built world by hand-placing a 2-block step, a hole and a ceiling into the built road and re-running `verifyRoute` (it must say no each time). Run a restart mid-bridge and mid-tunnel (kill the handle after N edits, restart on the state file): no duplicate edit, no skipped cell, the same final world. Try an unroutable and a too-steep pair (a 40-block rise in 20 columns): the backoff doubles 1, 2, 4, 8, 16 and nothing is built. Check blasts never fire with a player within 16, never clear liquid or hardness-0, and the pier test places into water only for `over: 'water'`. |
| **Boundary / sequencing** | Run `git log --oneline 7465787..HEAD` and `git show --stat` of every commit: each commit's files are the task's own (no probe files, no `.claude/agent-memory`). Build **each commit alone** (`git worktree add` is forbidden: use `git archive <sha> | tar -x -C $S`) and run `cd bots && npx tsc -p tsconfig.json --noEmit` plus the files that commit touched: every commit must typecheck and pass its own tests (a task that needs a later task's name is a sequencing defect). Check `bots/test/boundary.test.ts` passes, the import rule (only `minicraft-bot`, `node:*`, `bots/` files), `BOT_DEFS` and the panel row (`bots.test.ts`), and the `Names fixed across tasks` table of the header against the real exports (`grep -n "export" ...`). |
| **Consumer (Julien, Noah, the operator)** | Start the roads bot against its own local server (free port, temp DB; e.g. through `e2e-roads.ts` with `BOTS_E2E_VERBOSE=1`), with a kid editing near the route: the plan keeps 12 blocks away and abandons rather than touches him; stop-signal: the kid breaks one of its blocks and it stops for the rule's time. Read `docs/geotags.md`, `docs/bots.md`, `bots/README.md`, `bots/src/build/README.md` and the guide as a newcomer: run every command they print (`--help`-level ones only: never `--target live`), follow every link, and check every number in the docs against the code (reach 160, seam 24, backoff, spans 8/24/60/160, 14 estate tags). Is `fastBuild` really off, is the pier exception worded as the narrow one the spec says, and does the panel show the bot with its strict-rule note? |

- [ ] **Step 5: Triage and re-gate.** For each defect: fix on the worktree, re-run the one failing command, and then run step 4 again for the
**changed files only** (one reviewer, the lens that found it, plus the rigour lens), because a repair is a first draft. Record
the final numbers of step 1 in the integrator's notes. Do not commit as part of V1 unless a fix was needed; a fix is committed with
explicit paths like R5 and R6.

- [ ] **Step 6: Clean up.** `rm -rf` every scratch directory made (`/tmp/plan-d.*`, `/tmp/rev-*`, `/tmp/roads-e2e.*`), confirm no server is left
(`ss -ltnp | grep -v ':8080 '` shows none of yours; never touch 8080), and that `git status --short` is clean.
