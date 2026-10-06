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

	it('refuses a ceiling at head height over the road (the head cell is part of standing)', () => {
		const w = flat();
		w.fill({ x: 114, y: 62, z: 95 }, { x: 114, y: 62, z: 110 }, 'stone');
		expect(walkCheck(w, foot, A, B)).toBeNull();
		expect(walkCheck(flat(), foot, A, B)).not.toBeNull();
		// Red on: standable without the head cell.
	});

	it('steps down under a low ceiling only with headroom measured from the lower floor', () => {
		const w = flat();
		w.fill({ x: 95, y: 61, z: 95 }, { x: 114, y: 61, z: 110 }, 'stone');
		const from = { x: 100, y: 62, z: 102 }, to = { x: 115, y: 61, z: 102 };
		expect(walkCheck(w, foot, from, to)).not.toBeNull();
		w.fill({ x: 115, y: 63, z: 95 }, { x: 115, y: 63, z: 110 }, 'stone');
		expect(walkCheck(w, foot, from, to)).toBeNull();
		// Red on: headroom measured from the higher floor (Math.max), or low + 1.
	});
});
