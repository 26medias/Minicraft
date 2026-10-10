// Treasure Siege B4a: the navigator (spec B section 7). Worlds are the fake host's: flat chunks that a test builds on,
// and a 7x7 set of generated v3 chunks for the real-terrain cases.
import { describe, it, expect } from 'vitest';
import { createFakeHost, type FakeHost } from '../../../src/mods/host-fake';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import type { Cell } from '../../../src/mods/types';
import { Navigator, type MoveKind, type NavResult, type Reader } from './nav';

const id = (name: string) => BLOCK_BY_NAME[name].id;
const STONE = id('stone'), GLASS = id('glass'), WATER = id('water'), LAVA = id('lava'), LEAVES = id('oak_leaves'), AIR = 0;

/** Feet y on the flat ground of `loadFlat`: stone up to y 19. */
const G = 20;

type Rig = { fake: FakeHost; reader: Reader };

/** A flat world: chunks cx0..cx1 by cz0..cz1 loaded (a wrap world wraps cx, so 30..33 is 30, 31, 0, 1). */
function flat(opts: { wraps?: boolean; cx?: [number, number]; cz?: [number, number] } = {}): Rig {
	const fake = createFakeHost({ packs: [], wraps: opts.wraps === true });
	const [cx0, cx1] = opts.cx ?? [14, 18], [cz0, cz1] = opts.cz ?? [14, 18];
	for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) fake.loadFlat(cx % 32, cz);
	return { fake, reader: fake.reader() };
}

function fill(r: Rig, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, block: number): void {
	for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) r.fake.world.setBlock(x, y, z, block);
}

const same = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y && a.z === b.z;
const at = (x: number, y: number, z: number): Cell => ({ x, y, z });
const goalIs = (g: Cell) => (c: Cell) => same(c, g);

/** Runs one search to its end, `budget` expansions per step. */
function solve(nav: Navigator, key: string, kind: MoveKind, from: Cell, goal: Cell, body: 1 | 2 = 2, budget = 800, isGoal: (c: Cell) => boolean = goalIs(goal)): NavResult {
	nav.request(key, kind, from, isGoal, goal, body);
	for (let i = 0; i < 100000 && nav.result(key) === undefined; i++) nav.step(budget);
	const res = nav.result(key);
	if (res === undefined) throw new Error('the search never ended');
	return res;
}

/** Every step of a walked path is a legal one: adjacent columns, up at most 1, down at most 3, solid below, free body. */
function expectWalked(r: Reader, path: Cell[], body: 1 | 2): void {
	for (let i = 0; i < path.length; i++) {
		const c = path[i];
		expect(r.isSolid(c.x, c.y - 1, c.z), `cell ${i} stands on something`).toBe(true);
		for (let k = 0; k < body; k++) expect(r.isSolid(c.x, c.y + k, c.z), `cell ${i} is free`).toBe(false);
		if (i === 0) continue;
		const p = path[i - 1];
		expect(Math.abs(r.dx(p.x, c.x)), `step ${i} x`).toBeLessThanOrEqual(1);
		expect(Math.abs(c.z - p.z), `step ${i} z`).toBeLessThanOrEqual(1);
		expect(c.y - p.y, `step ${i} up`).toBeLessThanOrEqual(1);
		expect(p.y - c.y, `step ${i} down`).toBeLessThanOrEqual(3);
	}
}

describe('flat ground', () => {
	it.each<[MoveKind, 1 | 2]>([['walker', 2], ['walker', 1], ['climber', 2], ['climber', 1]])('%s (body %i) finds a straight path', (kind, body) => {
		const w = flat();
		const nav = new Navigator(w.reader);
		const res = solve(nav, 'a', kind, at(240, G, 240), at(260, G, 240), body);
		expect(res.reached).toBe(true);
		expect(res.unreachable).toBe(false);
		expect(res.path[0]).toEqual(at(240, G, 240));
		expect(res.path[res.path.length - 1]).toEqual(at(260, G, 240));
		expect(res.path.length).toBe(21);
		expectWalked(w.reader, res.path, body);
	});

	it('a start that is already the goal ends with one cell and one expansion', () => {
		const w = flat();
		const res = solve(new Navigator(w.reader), 'a', 'walker', at(240, G, 240), at(240, G, 240));
		expect(res).toEqual({ path: [at(240, G, 240)], reached: true, unreachable: false, expansions: 1 });
	});

	it('the heuristic guides the search: a 40-block walk expands a small part of the window', () => {
		const w = flat();
		const res = solve(new Navigator(w.reader), 'a', 'walker', at(230, G, 240), at(270, G, 240));
		expect(res.reached).toBe(true);
		expect(res.expansions).toBeLessThan(120);
	});

	it('diagonals are used where they are free (a 10 by 10 offset is 10 steps)', () => {
		const w = flat();
		const res = solve(new Navigator(w.reader), 'a', 'walker', at(240, G, 240), at(250, G, 250));
		expect(res.path.length).toBe(11);
	});
});

describe('walls and edges', () => {
	it('a walker goes around a wall', () => {
		const w = flat();
		fill(w, 250, 250, G, G + 4, 230, 250, STONE);
		const res = solve(new Navigator(w.reader), 'a', 'walker', at(240, G, 240), at(260, G, 240));
		expect(res.reached).toBe(true);
		expectWalked(w.reader, res.path, 2);
		expect(res.path.every((c) => c.y === G)).toBe(true);
		expect(res.path.some((c) => c.z < 230 || c.z > 250)).toBe(true);
		expect(res.path.length).toBeGreaterThan(21);
	});

	it.each<1 | 2>([1, 2])('a walker climbs a 1-block step (body %i)', (body) => {
		const w = flat();
		fill(w, 250, 280, G, G, 224, 280, STONE);
		const res = solve(new Navigator(w.reader), 'a', 'walker', at(240, G, 240), at(256, G + 1, 240), body);
		expect(res.reached).toBe(true);
		expectWalked(w.reader, res.path, body);
		expect(res.path.filter((c, i) => i > 0 && c.y > res.path[i - 1].y).length).toBe(1);
	});

	it('a step up needs head room above the start cell', () => {
		const w = flat();
		fill(w, 250, 280, G, G, 224, 280, STONE);
		fill(w, 240, 249, G + 2, G + 2, 224, 280, STONE); // a ceiling over the whole approach, 2 above the feet
		const body2 = solve(new Navigator(w.reader), 'a', 'walker', at(245, G, 240), at(256, G + 1, 240), 2);
		expect(body2.reached).toBe(false);
		expect(body2.unreachable).toBe(true);
		// A body of 1 fits under the ceiling and so jumps.
		const body1 = solve(new Navigator(w.reader), 'a', 'walker', at(245, G, 240), at(256, G + 1, 240), 1);
		expect(body1.reached).toBe(true);
	});

	it('a walker does not climb a 2-block cliff, a climber does', () => {
		const w = flat();
		fill(w, 250, 280, G, G + 1, 224, 280, STONE);
		const walker = solve(new Navigator(w.reader), 'a', 'walker', at(240, G, 240), at(256, G + 2, 240));
		expect(walker.reached).toBe(false);
		expect(walker.unreachable).toBe(true);
		const climber = solve(new Navigator(w.reader), 'a', 'climber', at(240, G, 240), at(256, G + 2, 240));
		expect(climber.reached).toBe(true);
		expect(climber.unreachable).toBe(false);
		expect(climber.path.some((c) => c.y === G + 1)).toBe(true);
	});

	it('a walker drops 3 blocks and not 4', () => {
		const w = flat();
		fill(w, 250, 280, G, G + 2, 224, 280, STONE); // plateau, top at G + 3
		const down3 = solve(new Navigator(w.reader), 'a', 'walker', at(256, G + 3, 240), at(240, G, 240));
		expect(down3.reached).toBe(true);
		expect(down3.path.some((c, i) => i > 0 && down3.path[i - 1].y - c.y === 3)).toBe(true);
		fill(w, 250, 280, G + 3, G + 3, 224, 280, STONE);
		const down4 = solve(new Navigator(w.reader), 'a', 'walker', at(256, G + 4, 240), at(240, G, 240));
		expect(down4.reached).toBe(false);
		expect(down4.unreachable).toBe(true);
	});

	it('a 1-wide hole 3 deep: the walker drops in, and cannot climb out', () => {
		const w = flat();
		fill(w, 250, 250, G - 3, G - 1, 240, 240, AIR);
		const into = solve(new Navigator(w.reader), 'in', 'walker', at(249, G, 240), at(250, G - 3, 240));
		expect(into.reached).toBe(true);
		expect(into.path[into.path.length - 2]).toEqual(at(249, G, 240));
		const out = solve(new Navigator(w.reader), 'out', 'walker', at(250, G - 3, 240), at(249, G, 240));
		expect(out.reached).toBe(false);
		expect(out.unreachable).toBe(true);
		expect(out.expansions).toBe(1);
	});

	it('a hole 4 deep can not be entered by a drop, and a climber gets out of it', () => {
		const w = flat();
		fill(w, 250, 250, G - 4, G - 1, 240, 240, AIR);
		const into = solve(new Navigator(w.reader), 'in', 'walker', at(249, G, 240), at(250, G - 4, 240));
		expect(into.reached).toBe(false);
		expect(into.unreachable).toBe(true);
		const out = solve(new Navigator(w.reader), 'out', 'climber', at(250, G - 4, 240), at(249, G, 240));
		expect(out.reached).toBe(true);
		expect(out.path.map((c) => c.y).slice(0, 5)).toEqual([G - 4, G - 3, G - 2, G - 1, G]);
	});

	it('a climber goes down a shaft 6 deep, where a walker can not enter', () => {
		const w = flat();
		fill(w, 250, 250, G - 6, G - 1, 240, 240, AIR);
		const walker = solve(new Navigator(w.reader), 'w', 'walker', at(249, G, 240), at(250, G - 6, 240));
		expect(walker.reached).toBe(false);
		const climber = solve(new Navigator(w.reader), 'c', 'climber', at(249, G, 240), at(250, G - 6, 240));
		expect(climber.reached).toBe(true);
		expect(climber.path.slice(-6).map((c) => c.y)).toEqual([G - 1, G - 2, G - 3, G - 4, G - 5, G - 6]);
	});

	it.each([['glass', GLASS], ['leaves', LEAVES]])('a climber crosses a 1-thick wall of %s that stops a walker', (_name, block) => {
		const w = flat();
		fill(w, 250, 250, G, G + 4, 224, 280, block);
		const walker = solve(new Navigator(w.reader), 'w', 'walker', at(240, G, 240), at(260, G, 240));
		expect(walker.reached).toBe(false);
		expect(walker.unreachable).toBe(true);
		const climber = solve(new Navigator(w.reader), 'c', 'climber', at(240, G, 240), at(260, G, 240));
		expect(climber.reached).toBe(true);
		expect(Math.max(...climber.path.map((c) => c.y))).toBeGreaterThanOrEqual(G + 5);
		for (const c of climber.path) expect(w.reader.isSolid(c.x, c.y, c.z)).toBe(false);
	});

	it('a climber needs a wall to climb: it does not fly to a cell in open air', () => {
		const w = flat();
		const air = solve(new Navigator(w.reader), 'a', 'climber', at(240, G, 240), at(250, G + 5, 240));
		expect(air.reached).toBe(false);
		expect(air.unreachable).toBe(true);
		fill(w, 251, 251, G, G + 6, 240, 240, STONE);
		const wall = solve(new Navigator(w.reader), 'b', 'climber', at(240, G, 240), at(250, G + 5, 240));
		expect(wall.reached).toBe(true);
	});

	it('a roof stops a climber in a shaft', () => {
		const w = flat();
		fill(w, 250, 250, G - 4, G - 1, 240, 240, AIR);
		fill(w, 250, 250, G, G, 240, 240, STONE);
		const res = solve(new Navigator(w.reader), 'a', 'climber', at(250, G - 4, 240), at(249, G, 240));
		expect(res.reached).toBe(false);
		expect(res.unreachable).toBe(true);
	});

	it('a diagonal needs both orthogonal cells free', () => {
		const w = flat();
		fill(w, 251, 251, G, G + 1, 250, 250, STONE);
		const res = solve(new Navigator(w.reader), 'a', 'walker', at(250, G, 250), at(251, G, 251));
		expect(res.reached).toBe(true);
		expect(res.path).toEqual([at(250, G, 250), at(250, G, 251), at(251, G, 251)]);
	});

	it('the head of a body of 2 blocks a diagonal that a body of 1 passes', () => {
		const w = flat();
		fill(w, 251, 251, G + 1, G + 1, 250, 250, STONE); // a block at head height next to the diagonal
		const one = solve(new Navigator(w.reader), 'a', 'walker', at(250, G, 250), at(251, G, 251), 1);
		expect(one.path.length).toBe(2);
		const two = solve(new Navigator(w.reader), 'b', 'walker', at(250, G, 250), at(251, G, 251), 2);
		expect(two.path.length).toBe(3);
	});

	it('a body of 2 does not pass under a ceiling 2 above the ground, a body of 1 does', () => {
		const w = flat();
		fill(w, 250, 250, G, G + 2, 224, 303, STONE); // a wall across the whole window ...
		fill(w, 250, 250, G, G, 240, 240, AIR); // ... with a gap one block high
		const one = solve(new Navigator(w.reader), 'a', 'walker', at(240, G, 240), at(260, G, 240), 1);
		expect(one.reached).toBe(true);
		expect(one.path.some((c) => c.x === 250 && c.z === 240)).toBe(true);
		const two = solve(new Navigator(w.reader), 'b', 'walker', at(240, G, 240), at(260, G, 240), 2);
		expect(two.reached).toBe(false);
		expect(two.unreachable).toBe(true);
	});
});

describe('liquids', () => {
	it('lava is a wall', () => {
		const w = flat();
		fill(w, 250, 250, G, G, 224, 303, LAVA);
		const res = solve(new Navigator(w.reader), 'a', 'walker', at(240, G, 240), at(260, G, 240));
		expect(res.reached).toBe(false);
		expect(res.unreachable).toBe(true);
		for (const c of res.path) expect(w.reader.block(c.x, c.y, c.z)).not.toBe(LAVA);
	});

	it('lava is a wall for a climber too', () => {
		const w = flat();
		fill(w, 250, 250, G, G, 224, 303, LAVA);
		const res = solve(new Navigator(w.reader), 'a', 'climber', at(240, G, 240), at(260, G, 240));
		expect(res.reached).toBe(false);
	});

	it('shallow water is crossed when it is all there is, and costs 3 times as much', () => {
		const w = flat();
		fill(w, 250, 250, G, G, 224, 303, WATER);
		const across = solve(new Navigator(w.reader), 'a', 'walker', at(240, G, 240), at(260, G, 240));
		expect(across.reached).toBe(true);
		expect(across.path.some((c) => c.x === 250 && w.reader.block(c.x, c.y, c.z) === WATER)).toBe(true);
		// A pond 9 wide and 3 long: the straight line costs 11 + 27, the way round about 22.
		const w2 = flat();
		fill(w2, 245, 253, G, G, 239, 241, WATER);
		const round = solve(new Navigator(w2.reader), 'a', 'walker', at(240, G, 240), at(260, G, 240));
		expect(round.reached).toBe(true);
		expect(round.path.filter((c) => w2.reader.block(c.x, c.y, c.z) === WATER).length).toBe(0);
	});

	it('deep water (the head under) is a wall; a body of 1 can not enter even 1 deep', () => {
		const w = flat();
		fill(w, 250, 250, G, G + 1, 224, 303, WATER);
		const deep = solve(new Navigator(w.reader), 'a', 'walker', at(240, G, 240), at(260, G, 240));
		expect(deep.reached).toBe(false);
		expect(deep.unreachable).toBe(true);
		const w2 = flat();
		fill(w2, 250, 250, G, G, 224, 303, WATER);
		const one = solve(new Navigator(w2.reader), 'a', 'walker', at(240, G, 240), at(260, G, 240), 1);
		expect(one.reached).toBe(false);
		expect(one.unreachable).toBe(true);
		const two = solve(new Navigator(w2.reader), 'b', 'walker', at(240, G, 240), at(260, G, 240), 2);
		expect(two.reached).toBe(true);
	});
});

describe('the window and the wrap seam', () => {
	it('walks over the seam: gate at x 500, treasure at x 10', () => {
		const w = flat({ wraps: true, cx: [30, 33], cz: [14, 17] });
		const res = solve(new Navigator(w.reader), 'a', 'walker', at(500, G, 240), at(10, G, 240));
		expect(res.reached).toBe(true);
		expect(res.path.length).toBe(23);
		expect(res.path.map((c) => c.x).slice(10, 14)).toEqual([510, 511, 0, 1]);
		expectWalked(w.reader, res.path, 2);
	});

	it('the window is built on unwrapped x: a detour of 11 blocks fits a slot that a 490-wide window would not', () => {
		const w = flat({ wraps: true, cx: [30, 33], cz: [14, 17] });
		fill(w, 5, 5, G, G + 3, 229, 251, STONE);
		const nav = new Navigator(w.reader, { slotCells: 200_000 });
		const res = solve(nav, 'a', 'walker', at(500, G, 240), at(10, G, 240));
		expect(res.reached).toBe(true);
		expect(res.path.some((c) => c.z < 229 || c.z > 251)).toBe(true);
	});

	it('a window bigger than the slot loses margin, never the slot size', () => {
		const w = flat();
		const nav = new Navigator(w.reader, { slotCells: 5000 });
		const res = solve(nav, 'a', 'walker', at(240, G, 240), at(260, G, 240));
		expect(res.reached).toBe(true);
		expect(nav.slotArrays(0)!.g.length).toBe(5000);
		expect(nav.slotArrays(0)!.stamp.length).toBe(5000);
	});

	it('a window that does not fit even with no margin ends at once with an empty path', () => {
		const w = flat();
		const nav = new Navigator(w.reader, { slotCells: 10 });
		const res = solve(nav, 'a', 'walker', at(240, G, 240), at(260, G, 240));
		expect(res).toEqual({ path: [], reached: false, unreachable: false, expansions: 0 });
		expect(nav.inFlight()).toBe(0);
	});

	it('an unloaded cell (-1) is never expanded, and nothing walks through a gap in the world', () => {
		const fake = createFakeHost({ packs: [] });
		for (const cx of [14, 15, 17, 18]) for (const cz of [16]) fake.loadFlat(cx, cz); // chunk 16 (x 256..271) is not loaded
		const reader = fake.reader();
		const seen: Cell[] = [];
		const res = solve(new Navigator(reader), 'a', 'walker', at(250, G, 264), at(280, G, 264), 2, 800, (c) => { seen.push({ ...c }); return false; });
		expect(res.reached).toBe(false);
		expect(res.unreachable).toBe(true);
		expect(seen.length).toBe(res.expansions);
		expect(seen.length).toBeGreaterThan(10);
		for (const c of seen) {
			expect(reader.block(c.x, c.y - 1, c.z), 'ground under an expanded cell').toBeGreaterThanOrEqual(0);
			expect(reader.block(c.x, c.y, c.z), 'an expanded cell').toBeGreaterThanOrEqual(0);
			expect(c.x < 256 || c.x >= 272).toBe(true);
		}
	});
});

describe('unloaded cells', () => {
	it('a cell that reads -1 above loaded ground is not walkable, and is never expanded', () => {
		const w = flat();
		const reader: Reader = { ...w.reader, block: (x, y, z) => (x >= 250 && x <= 252 && y >= G ? -1 : w.reader.block(x, y, z)) };
		const seen: Cell[] = [];
		const res = solve(new Navigator(reader), 'a', 'walker', at(240, G, 240), at(260, G, 240), 2, 800, (c) => { seen.push({ ...c }); return false; });
		expect(res.reached).toBe(false);
		expect(res.unreachable).toBe(true);
		expect(seen.length).toBeGreaterThan(50);
		expect(seen.every((c) => c.x < 250 || c.x > 252)).toBe(true);
	});

	it('the roof of the world reads -1: a body of 2 under it does not stand, a body of 1 does', () => {
		const fake = createFakeHost({ packs: [] }); // 64 high
		for (let cx = 14; cx <= 18; cx++) for (let cz = 14; cz <= 18; cz++) fake.loadFlat(cx, cz);
		const w: Rig = { fake, reader: fake.reader() };
		fill(w, 250, 260, G, 62, 224, 303, STONE); // a plateau whose top is feet y 63: the head cell would be y 64
		const one = solve(new Navigator(w.reader), 'a', 'walker', at(256, 63, 240), at(258, 63, 245), 1);
		expect(one.reached).toBe(true);
		const two = solve(new Navigator(w.reader), 'b', 'walker', at(256, 63, 240), at(258, 63, 245), 2);
		expect(two.reached).toBe(false);
	});
});

describe('end of a search', () => {
	it('the cap ends a search with its best cell, not reached and not unreachable', () => {
		const w = flat();
		const nav = new Navigator(w.reader, { cap: 60 });
		const seen: Cell[] = [];
		const goal = at(300, G, 240);
		const res = solve(nav, 'a', 'walker', at(230, G, 240), goal, 2, 800, (c) => { seen.push({ ...c }); return false; });
		expect(res.expansions).toBe(60);
		expect(res.reached).toBe(false);
		expect(res.unreachable).toBe(false);
		const h = (c: Cell) => {
			const d = [Math.abs(c.x - goal.x), Math.abs(c.y - goal.y), Math.abs(c.z - goal.z)].sort((a, b) => b - a);
			return d[0] - d[1] + (d[1] - d[2]) * Math.SQRT2 + d[2] * Math.sqrt(3);
		};
		const best = Math.min(...seen.map(h));
		const end = res.path[res.path.length - 1];
		expect(res.path[0]).toEqual(at(230, G, 240));
		expect(h(end)).toBeCloseTo(best, 6);
		expect(seen.some((c) => same(c, end))).toBe(true);
		expectWalked(w.reader, res.path, 2);
	});

	it('expands each cell at most once', () => {
		const w = flat();
		fill(w, 255, 255, G, G + 3, 224, 262, STONE);
		const seen: string[] = [];
		const res = solve(new Navigator(w.reader), 'a', 'walker', at(240, G, 240), at(270, G, 240), 2, 800, (c) => { seen.push(`${c.x},${c.y},${c.z}`); return false; });
		expect(res.unreachable).toBe(true); // nothing is a goal, so the whole window is searched
		expect(res.expansions).toBe(seen.length);
		expect(new Set(seen).size).toBe(seen.length);
	});

	it('a drop never goes through lava or water to a cavity below', () => {
		const w = flat();
		fill(w, 250, 250, G - 2, G - 1, 240, 240, AIR);
		fill(w, 250, 250, G - 1, G - 1, 240, 240, LAVA);
		const one = solve(new Navigator(w.reader), 'a', 'walker', at(249, G, 240), at(250, G - 2, 240), 1);
		expect(one.reached).toBe(false);
		expect(one.unreachable).toBe(true);
	});

	it('a full open list ends the search like the cap does', () => {
		const w = flat();
		const nav = new Navigator(w.reader, { heap: 64 });
		const res = solve(nav, 'a', 'walker', at(240, G, 240), at(300, G, 240), 2, 800, () => false);
		expect(res.reached).toBe(false);
		expect(res.unreachable).toBe(false);
		expect(res.expansions).toBeLessThan(500);
		expect(res.path.length).toBeGreaterThan(1);
		expectWalked(w.reader, res.path, 2);
	});

	it.each<MoveKind>(['walker', 'climber'])('a sealed goal ends as unreachable after the search runs out of cells (%s)', (kind) => {
		const w = flat();
		fill(w, 259, 261, G, G + 1, 239, 241, STONE);
		fill(w, 260, 260, G, G + 1, 240, 240, AIR); // the goal cell, walled on all sides ...
		fill(w, 260, 260, G + 2, G + 2, 240, 240, STONE); // ... and roofed
		const res = solve(new Navigator(w.reader), 'a', kind, at(240, G, 240), at(260, G, 240));
		expect(res.reached).toBe(false);
		expect(res.unreachable).toBe(true);
		expect(res.expansions).toBeGreaterThan(100);
		expect(res.expansions).toBeLessThan(20000);
		expect(res.path.length).toBeGreaterThan(1); // the way to the nearest cell it could reach
	});
});

describe('the class cache', () => {
	it('asks blockInfo at most once per id, over many searches', () => {
		const w = flat();
		fill(w, 250, 250, G, G + 4, 230, 250, GLASS);
		fill(w, 255, 256, G, G, 235, 245, WATER);
		const calls = new Map<number, number>();
		const reader: Reader = { ...w.reader, blockInfo: (b) => { calls.set(b, (calls.get(b) ?? 0) + 1); return w.reader.blockInfo(b); } };
		const nav = new Navigator(reader);
		for (let i = 0; i < 20; i++) solve(nav, `k${i}`, i % 2 === 0 ? 'walker' : 'climber', at(240, G, 240 + i), at(262, G, 240 - i));
		expect(calls.size).toBeGreaterThanOrEqual(3);
		for (const [b, n] of calls) expect(n, `blockInfo(${b})`).toBe(1);
	});
});

describe('pooled arrays', () => {
	it('allocates nothing per search: the same arrays, the stamp counter moves, nothing is cleared', () => {
		const w = flat();
		const nav = new Navigator(w.reader);
		expect(nav.slotArrays(0)).toBeNull();
		solve(nav, 'first', 'walker', at(230, G, 240), at(270, G, 240));
		const first = nav.slotArrays(0)!;
		const oldStamped = first.stamp.reduce((n, s) => n + (s === first.gen ? 1 : 0), 0);
		expect(oldStamped).toBeGreaterThan(20);
		for (let i = 0; i < 50; i++) solve(nav, `k${i}`, i % 2 ? 'walker' : 'climber', at(240, G, 240), at(244 + (i % 5), G, 240));
		const now = nav.slotArrays(0)!;
		for (const k of ['g', 'parent', 'stamp', 'hf', 'hn'] as const) expect(now[k], k).toBe(first[k]);
		expect(now.gen).toBe(first.gen + 100);
		expect(nav.slotArrays(1)).toBeNull(); // one search at a time never touches the second slot
		// The first search's stamps are still there: a stamp is told apart by its number, the array is never wiped.
		expect(now.stamp.reduce((n, s) => n + (s === first.gen ? 1 : 0), 0)).toBeGreaterThan(0);
	});

	it('two searches in flight use two slots, and the second slot is also allocated once', () => {
		const w = flat();
		const nav = new Navigator(w.reader);
		nav.request('a', 'walker', at(230, G, 240), () => false, at(300, G, 240), 2);
		nav.request('b', 'walker', at(230, G, 241), () => false, at(300, G, 241), 2);
		nav.request('c', 'walker', at(230, G, 242), () => false, at(300, G, 242), 2);
		nav.step(10);
		expect(nav.inFlight()).toBe(2);
		expect(nav.queued()).toBe(1);
		const s0 = nav.slotArrays(0)!, s1 = nav.slotArrays(1)!;
		expect(s0.g).not.toBe(s1.g);
		for (let i = 0; i < 100 && nav.result('c') === undefined; i++) nav.step(800);
		expect(nav.slotArrays(0)!.g).toBe(s0.g);
		expect(nav.slotArrays(1)!.g).toBe(s1.g);
	});
});

describe('step(budget)', () => {
	function lcg(seed: number): () => number {
		let s = seed >>> 0;
		return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
	}

	it('never spends more than the budget, never runs more than 2 searches, and spends all of it while work remains', () => {
		const w = flat();
		const rnd = lcg(7);
		for (let round = 0; round < 8; round++) {
			const nav = new Navigator(w.reader);
			const calls = new Map<string, number>();
			const count = (key: string) => (c: Cell) => { void c; calls.set(key, (calls.get(key) ?? 0) + 1); return false; };
			const n = 3 + Math.floor(rnd() * 3);
			for (let i = 0; i < n; i++) nav.request(`s${i}`, i % 2 ? 'climber' : 'walker', at(230, G, 230 + i * 3), count(`s${i}`), at(290, G, 230 + i * 3), 2);
			let guard = 0;
			while ([...Array(n).keys()].some((i) => nav.result(`s${i}`) === undefined) && guard++ < 5000) {
				const budget = Math.floor(rnd() * 300);
				const before = [...calls.values()].reduce((a, b) => a + b, 0);
				const spent = nav.step(budget);
				const after = [...calls.values()].reduce((a, b) => a + b, 0);
				expect(after - before).toBe(spent);
				expect(spent).toBeLessThanOrEqual(budget);
				expect(nav.inFlight()).toBeLessThanOrEqual(2);
				if (nav.inFlight() > 0) expect(spent, 'work remains, so the budget is used up').toBe(budget);
			}
			expect(guard).toBeLessThan(5000);
		}
	});

	it('a budget of 0, a negative budget and NaN spend nothing', () => {
		const w = flat();
		const nav = new Navigator(w.reader);
		nav.request('a', 'walker', at(230, G, 240), () => false, at(300, G, 240), 2);
		expect(nav.step(0)).toBe(0);
		expect(nav.step(-5)).toBe(0);
		expect(nav.step(NaN)).toBe(0);
		expect(nav.result('a')).toBeUndefined();
	});

	it('is resumable: many small steps give the exact result of one big step, even with another search interleaved', () => {
		const w = flat();
		fill(w, 255, 255, G, G + 3, 224, 262, STONE);
		const goal = at(280, G, 240);
		const solo = solve(new Navigator(w.reader), 'a', 'walker', at(230, G, 240), goal, 2, 100000);
		expect(solo.reached).toBe(true);
		expect(solo.expansions).toBeGreaterThan(200);
		const one = solve(new Navigator(w.reader), 'a', 'walker', at(230, G, 240), goal, 2, 7);
		expect(one).toEqual(solo);
		const nav = new Navigator(w.reader);
		nav.request('other', 'climber', at(231, G, 250), () => false, at(300, G, 250), 2);
		nav.request('a', 'walker', at(230, G, 240), goalIs(goal), goal, 2);
		for (let i = 0; i < 5000 && nav.result('a') === undefined; i++) nav.step(13);
		expect(nav.result('a')).toEqual(solo);
	});
});

describe('requests', () => {
	/** A goal that is walled in and roofed: the search ends only by running out of cells. */
	function sealed(): Rig {
		const w = flat();
		fill(w, 259, 261, G, G + 1, 239, 241, STONE);
		fill(w, 260, 260, G, G + 1, 240, 240, AIR);
		fill(w, 260, 260, G + 2, G + 2, 240, 240, STONE);
		return w;
	}

	it('ten requests with one key are one search', () => {
		const w = sealed();
		const nav = new Navigator(w.reader);
		const calls = Array<number>(10).fill(0);
		for (let i = 0; i < 10; i++) nav.request('gate:0', 'walker', at(240, G, 240), (c) => { void c; calls[i]++; return false; }, at(260, G, 240), 2);
		expect(nav.queued()).toBe(1);
		let steps = 0;
		while (nav.result('gate:0') === undefined && steps < 100) { nav.step(800); steps++; }
		const res = nav.result('gate:0')!;
		expect(res.unreachable).toBe(true);
		expect(calls[0]).toBe(res.expansions);
		expect(calls.slice(1).every((n) => n === 0)).toBe(true);
		// The queue latency bound: one search, so the result is there after ceil(expansions / 800) steps.
		expect(steps).toBe(Math.ceil(res.expansions / 800));
		// A finished key stays answered until invalidated.
		nav.request('gate:0', 'walker', at(240, G, 240), () => { throw new Error('ran again'); }, at(260, G, 240), 2);
		expect(nav.queued()).toBe(0);
		expect(nav.step(800)).toBe(0);
	});

	it('ten sealed searches under different keys: two at a time, all finished within the budget they need', () => {
		const w = sealed();
		const nav = new Navigator(w.reader);
		for (let i = 0; i < 10; i++) nav.request(`path:${i}:walker`, 'walker', at(240, G, 240), () => false, at(260, G, 240), 2);
		let steps = 0, spent = 0;
		while (nav.queued() + nav.inFlight() > 0 && steps < 1000) {
			spent += nav.step(800);
			steps++;
			expect(nav.inFlight()).toBeLessThanOrEqual(2);
		}
		const per = nav.result('path:0:walker')!.expansions;
		for (let i = 0; i < 10; i++) expect(nav.result(`path:${i}:walker`)!.expansions).toBe(per);
		expect(spent).toBe(per * 10);
		expect(steps).toBe(Math.ceil((per * 10) / 800)); // searches finished per step: no budget is wasted waiting
	});

	it('invalidate drops a result, cancels running searches and frees their slots', () => {
		const w = flat();
		const nav = new Navigator(w.reader);
		nav.request('a', 'walker', at(230, G, 240), () => false, at(300, G, 240), 2);
		nav.request('b', 'walker', at(230, G, 241), () => false, at(300, G, 241), 2);
		nav.request('q', 'walker', at(230, G, 242), () => false, at(300, G, 242), 2);
		nav.step(20);
		expect(nav.inFlight()).toBe(2);
		expect(nav.queued()).toBe(1);
		nav.invalidate('a');
		nav.invalidate('b');
		nav.invalidate('q');
		expect(nav.inFlight() + nav.queued()).toBe(0);
		expect(nav.step(100)).toBe(0);
		const res = solve(nav, 'a', 'walker', at(240, G, 240), at(250, G, 240));
		expect(res.reached).toBe(true);
		nav.invalidate('a');
		expect(nav.result('a')).toBeUndefined();
		const again = solve(nav, 'a', 'walker', at(240, G, 240), at(244, G, 240));
		expect(again.path.length).toBe(5);
	});

	it('uses pool as the default budget of step()', () => {
		const w = flat();
		const nav = new Navigator(w.reader, { pool: 25 });
		nav.request('a', 'walker', at(230, G, 240), () => false, at(300, G, 240), 2);
		expect(nav.step()).toBe(25);
		expect(new Navigator(w.reader).pool).toBe(800);
	});
});

describe('real terrain (7x7 generated v3 chunks)', () => {
	// ~1.3 s: the one generated world of this file.
	const fake = createFakeHost({ packs: [], wraps: true, seed: 1 });
	for (let cx = 13; cx <= 19; cx++) for (let cz = 13; cz <= 19; cz++) fake.world.ensureChunk(cx, cz);
	const reader = fake.reader();

	/** The cell a walker would stand on at the surface of a column (not on a tree, not in water), or null. */
	function ground(x: number, z: number): Cell | null {
		for (let y = fake.world.height - 3; y > 2; y--) {
			const b = reader.block(x, y, z);
			if (b < 0) return null;
			const info = reader.blockInfo(b);
			if (info.liquid !== 'none') return null;
			if (!info.solid) continue;
			if (/leaves/.test(info.name)) return null;
			const free = (dy: number) => { const i = reader.blockInfo(reader.block(x, y + dy, z)); return !i.solid && i.liquid === 'none'; };
			return free(1) && free(2) ? { x, y: y + 1, z } : null;
		}
		return null;
	}

	function pairs(n: number): [Cell, Cell][] {
		let s = 12345;
		const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
		const out: [Cell, Cell][] = [];
		for (let tries = 0; out.length < n && tries < 5000; tries++) {
			const a = ground(248 + Math.floor(rnd() * 50), 248 + Math.floor(rnd() * 50));
			const ang = rnd() * Math.PI * 2, d = 35 + rnd() * 15;
			const b = a === null ? null : ground(Math.round(a.x + Math.cos(ang) * d), Math.round(a.z + Math.sin(ang) * d));
			if (a !== null && b !== null) out.push([a, b]);
		}
		expect(out.length).toBe(n);
		return out;
	}

	it('finds legal paths on rolling hills; a climber reaches at least what a walker reaches', () => {
		const nav = new Navigator(reader);
		let walked = 0, climbed = 0;
		const ps = pairs(30);
		ps.forEach(([a, b], i) => {
			const w = solve(nav, `w${i}`, 'walker', a, b);
			const c = solve(nav, `c${i}`, 'climber', a, b);
			if (w.reached) {
				walked++;
				expect(w.path[0]).toEqual(a);
				expect(w.path[w.path.length - 1]).toEqual(b);
				expectWalked(reader, w.path, 2);
				expect(w.path.length).toBeLessThan(140);
			}
			if (c.reached) {
				climbed++;
				expect(c.path[c.path.length - 1]).toEqual(b);
				for (const p of c.path) expect(reader.isSolid(p.x, p.y, p.z)).toBe(false);
			}
			if (w.reached) expect(c.reached, `pair ${i}: the climber has every walker edge`).toBe(true);
			nav.invalidate(`w${i}`); nav.invalidate(`c${i}`);
		});
		expect(walked).toBeGreaterThanOrEqual(26);
		expect(climbed).toBeGreaterThanOrEqual(Math.max(walked, 28));
	});

	it('is deterministic and the same for a resumed run', () => {
		const [a, b] = pairs(1)[0];
		const first = solve(new Navigator(reader), 'a', 'walker', a, b, 2, 100000);
		const resumed = solve(new Navigator(reader), 'a', 'walker', a, b, 2, 9);
		expect(resumed).toEqual(first);
	});
});
