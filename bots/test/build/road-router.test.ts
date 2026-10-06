// The road router: A* + profile + run decisions, on facts made from functions (no world), plus the world-backed facts.
import { describe, expect, it } from 'vitest';
import { gradeOk } from '../../src/build/library/road-profile.js';
import { footprint, ROAD_COST, routeRoad, splitRun, tunnelFlaws, WorldFacts, type CellKind, type Route, type RoadFacts, type Run } from '../../src/build/planners/road-router.js';
import { Slicer } from '../../src/shared/slice.js';
import { id } from '../fake-port.js';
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
		expect(isRoute(r)).toBe(true); // a detour exists inside the margin (z 197 clears the lake column)
		if (isRoute(r)) {
			for (const u of r.runs.filter((q) => q.kind === 'tunnel')) expect(tunnelFlaws(facts, u.cols, u.y, 1)).toBeNull();
		}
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

describe('routeRoad: tunnel threshold and bends over water', () => {
	const kinds = (r: Route | { err: string }) => ('runs' in r ? r.runs.map((u) => u.kind) : [r.err]);

	// Red on: a tunnel threshold below TUNNEL_COLS (a 5-column deep cut would be blasted as a tunnel).
	it('a deep cut 5 columns wide is cut open, 6 columns wide is a tunnel', () => {
		const ridge = (w: number, d: number) => (x: number) => (x >= 115 && x < 115 + w ? 64 + d : 64);
		const e = { x: 150, z: 200, y: 64 };
		expect(kinds(routeRoad(fnFacts({ ground: ridge(5, 8) }), S, e, 1))).not.toContain('tunnel');
		expect(kinds(routeRoad(fnFacts({ ground: ridge(6, 8) }), S, e, 1))).toContain('tunnel');
	});

	// Red on: shape() not refusing the pivot of a bend at a bridge's end (the route is accepted and the plan walk then fails
	// at the footprint corner: road-bend.test.ts, road-bend-plan.test.ts). A bend over water has no straight cross-section
	// to draw, so the only way past the wall is refused; with room to bend on land the route is found, every run straight.
	it('a bend forced over water is refused (unroutable); with room to bend on land the bridge is one straight run', () => {
		const lake = (x: number) => (x >= 110 && x <= 140 ? 64 : null);
		const g = (x: number) => (x >= 110 && x <= 140 ? 50 : 64);
		const e = { x: 150, z: 200, y: 64 };
		const ring = (x: number, z: number) => (x >= 119 && x <= 122 && z >= 160 && z <= 211) || ((x <= 108 || x >= 142) && Math.abs(z - 200) > 4);
		expect(routeRoad(fnFacts({ ground: g, water: lake, blocked: ring }), S, e, 1)).toEqual({ err: 'unroutable' });
		const open = (x: number, z: number) => x >= 119 && x <= 122 && z >= 160 && z <= 211;
		const r = check(routeRoad(fnFacts({ ground: g, water: lake, blocked: open }), S, e, 1), S, e);
		expect(r.runs.filter((u) => u.kind === 'bridge').length).toBeGreaterThanOrEqual(1);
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

	// Red on: WorldFacts.blocked not refusing lava columns (a lava lake would be routed as a bridge, its piers placed into lava).
	it('WorldFacts: a lava lake is never bridged or walked through', () => {
		class LavaWorld extends HeightWorld {
			override generatedBlock(x: number, y: number, z: number): number {
				const b = super.generatedBlock(x, y, z);
				return b === id('water') ? id('lava') : b;
			}
		}
		const box = (x: number, z: number) => x >= 120 && x <= 140 && z > 150 && z < 250;
		const w = new LavaWorld((x, z) => (box(x, z) ? 58 : 64), (x, z) => (box(x, z) ? 64 : null));
		const r = routeRoad(new WorldFacts(w), { x: 100, z: 200, y: 64 }, { x: 160, z: 200, y: 64 }, 1);
		if ('runs' in r) {
			expect(r.runs.some((u) => u.kind === 'bridge')).toBe(false);
			for (const u of r.runs) for (const c of u.cols) expect(w.getBlock(c.x, 64, c.z)).not.toBe(id('lava'));
		}
	});

	it('routes over a real world through WorldFacts', async () => {
		const world = new HeightWorld(flat(64));
		const facts = new WorldFacts(world);
		await facts.fill({ x0: 76, x1: 154, z0: 176, z1: 224 }, new Slicer());
		check(routeRoad(facts, S, E, 2), S, E);
	});
});
