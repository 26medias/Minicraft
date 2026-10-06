// The road planner on the fake world: which pair it picks from the geotags, what it plans between two City districts with a
// lake and a hill between them, and how it gives up (a seam end, a stale end, a pair already linked, too steep: 1, 2, 4, 8, 16
// minutes). The router, the walk check and the generators are other tasks' modules; here only what this planner does with them.
import { describe, expect, it } from 'vitest';
import { blockId, isOpenRoadEnd } from 'minicraft-bot';
import { Ownership } from '../../src/brain2/ownership.js';
import { drive, Slicer } from '../../src/shared/slice.js';
import { backoffBook, type Town, type TownFile } from '../../src/build/engine/state.js';
import { KidMap, Terrain } from '../../src/build/engine/terrain.js';
import { BRIDGE_SPANS } from '../../src/build/library/bridges.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { rulesSelector } from '../../src/build/selectors/selector.js';
import type { DecideCtx, SearchCtx } from '../../src/build/planners/planner.js';
import { blockedBy, bridgeRoom, fitBridge, chunkRun, pairsOf, plannedWorld, roadElements, roadOps, roadPlanner, sectionCols, sitesOf, warm, type RoadCandidate, type RoadDetail } from '../../src/build/planners/roads.js';
import { footprint, WorldFacts, type Route, type Run } from '../../src/build/planners/road-router.js';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { applyOps, HeightWorld } from './road-world.js';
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
		world.set(128, LEVEL + 1, ZROW + 8, 'stone'); // his block, on the chosen route's row, inside the corridor and outside the end exemption
		const { r } = await search(roadPlanner(), ctxOf(world, fileOf(), () => 1_000_000));
		const c = r.candidate as RoadCandidate;
		expect(c, JSON.stringify('counts' in r ? r.counts : {})).toBeTruthy();
		for (const run of c.route.runs) for (const col of run.cols) expect(Math.hypot(col.x - 128, col.z - (ZROW + 8)), `${col.x},${col.z}`).toBeGreaterThan(12);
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

	it('at a bend the ring still holds: every kid cell the plan accepts is 12 or more from every column the engine checks (a staircase, half 1 and 2)', () => {
		const cols: Array<{ x: number; z: number }> = [{ x: 100, z: 100 }];
		for (let b = 0; b < 6; b++) for (let i = 0; i < 3; i++) { const l = cols[cols.length - 1]; cols.push(b % 2 === 0 ? { x: l.x + 1, z: l.z } : { x: l.x, z: l.z + 1 }); }
		const run: Run = { kind: 'ground', cols, y: cols.map(() => LEVEL), ground: cols.map(() => LEVEL) };
		const own = { classify: () => 'kid' } as unknown as Ownership;
		for (const half of [1, 2]) {
			const fp = footprint(cols, half), sec = sectionCols({ ...run, cols: cols.slice(3, -3) }, half); // the bends, not the two ends (footprint leaves out what lies beyond an end: the neighbouring road's)
			let accepted = 0;
			for (let kx = 80; kx <= 130; kx++) for (let kz = 80; kz <= 130; kz++) {
				const world = { editedCellsInChunk: (cx: number, cz: number) => (Math.floor(kx / 16) === cx && Math.floor(kz / 16) === cz ? [[kx, LEVEL, kz]] : []) } as never;
				const kids = new KidMap(world, own, { x: kx, z: kz }, 1);
				const terrain = { surface: () => LEVEL, top: () => LEVEL, c: { kids, kidDist: undefined } } as unknown as Terrain;
				const blocked = blockedBy(terrain);
				if (fp.some((f) => blocked(f.x, f.z))) continue;
				accepted++;
				expect(sec.some((c) => Math.hypot(c.x - kx, c.z - kz) <= 12), `half ${half}, kid ${kx},${kz}`).toBe(false);
			}
			expect(accepted, `half ${half}`).toBeGreaterThan(100);
		}
		// Red on: a ring of 13 (a kid cell 13.04 from the footprint is 11.66 from an outer-corner ring cell of a bend, and the engine abandons that element half way).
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

	it('a tunnel longer than 60 columns is bored piece by piece: the first piece\'s bore is not a cave to the second', () => {
		const hill = (x: number) => (x >= 100 && x <= 180 ? 84 : 64);
		const world = new HeightWorld(hill);
		const cols = Array.from({ length: 80 }, (_, i) => ({ x: 100 + i, z: 100 }));
		const run: Run = { kind: 'tunnel', cols, y: cols.map(() => 64), ground: cols.map((c) => hill(c.x)) };
		const route: Route = { runs: [run], length: 80 };
		const els = roadElements(route, 1, false);
		expect(els.length).toBe(2);
		for (const e of els) {
			const ops = roadOps(e, { plan: { link: { route } } } as unknown as Town, STYLE, world)!;
			expect(ops.length, e.id).toBeGreaterThan(0);
			applyOps(world, ops);
		}
		expect(verifyRoute(world, route, 1)).toEqual({ ok: true });
		// Red on: roadOps that does not give tunnelOps the route's runs as others (the second piece reads the first's bore as a cave and gives no edits).
	});
});

describe('fitBridge', () => {
	const bridgeRun = (alongX: boolean, n = 5): Run => {
		const cols = Array.from({ length: n }, (_, i) => (alongX ? { x: 10 + i, z: 5 } : { x: 5, z: 10 + i }));
		return { kind: 'bridge', cols, y: cols.map(() => 70), ground: cols.map(() => 0) };
	};
	// A column is higher the further it is from the centre line, and differently per column, so the max is not the centre's.
	const topOf = (alongX: boolean) => (x: number, z: number) => {
		const along = alongX ? x : z, across = alongX ? z : x;
		return 40 + (along % 3) + (across === 5 ? 0 : Math.abs(across - 5) * 3);
	};

	it('the floor is the highest bed over the whole cross-section, on either axis; the ground is the water surface when wet, the floor when dry', () => {
		for (const alongX of [true, false]) {
			const run = bridgeRun(alongX), top = topOf(alongX);
			const wet = (x: number, z: number) => ((alongX ? x : z) % 2 === 0 ? 60 : null);
			const fit = fitBridge(run, { top, waterTop: wet }, 2)!;
			const expected = run.cols.map((c) => {
				let m = -1;
				for (let o = -2; o <= 2; o++) m = Math.max(m, top(alongX ? c.x : c.x + o, alongX ? c.z + o : c.z));
				return m;
			});
			expect(fit.floor, String(alongX)).toEqual(expected);
			expect(expected[0]).toBeGreaterThan(top(run.cols[0].x, run.cols[0].z)); // the sides are higher than the centre
			fit.cols.forEach((c, i) => expect(fit.ground![i], `${alongX} ${i}`).toBe(wet(c.x, c.z) ?? expected[i]));
			expect(fit.ground.some((g, i) => g === expected[i])).toBe(true);
			expect(fit.ground.some((g) => g === 60)).toBe(true);
			expect(fit.bridge).toBe('deck');
		}
		// Red on: a floor read from the centre column only (the o loop cut to o = 0); a flipped cross-axis (alongX inverted); a ground that is always the floor or always the water.
	});

	it('a span no bridge is built for gives null', () => {
		expect(fitBridge(bridgeRun(true, BRIDGE_SPANS.suspension[1] + 1), { top: () => 40, waterTop: () => null }, 2)).toBeNull();
		// Red on: a fit that gives a run a kind chooseBridge rejects (one column past the longest built span).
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
		const run = (e: Partial<{ status: 'done' | 'abandoned'; skipped: number; placed: number; cleared: number }>) => {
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
		expect(backoff.blocked('mayor/k')).toBe(true);
		// A road that only cleared (placed 0, cleared 3) left blocks too: given up for good.
		backoff.clear('mayor/k');
		run({ status: 'abandoned', placed: 0, cleared: 3 });
		now += 24 * 3_600_000;
		expect(backoff.blocked('mayor/k')).toBe(true);
		// A success forgets the end: no manual clear before it.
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
