// The city's geotag mapping (planners/city-tags.ts): pure, so every rule is tested on a hand-built district.
import { describe, expect, it } from 'vitest';
import { BOT_DEFS } from '../../src/build/bots/index.js';
import { span } from '../../src/build/planners/city.js';
import { cityTags, joinedAt, rimEnds } from '../../src/build/planners/city-tags.js';
import { element } from '../../src/build/planners/planner.js';
import { parseTagKey } from '../../src/build/engine/tagging.js';
import type { Town, TownElement } from '../../src/build/engine/state.js';
import { district } from './city-fixture.js';

const DOOR_X = 4;

const doors = () => DOOR_X;
const byType = (tags: ReturnType<typeof cityTags>) => {
	const m: Record<string, number> = {};
	for (const t of tags) m[t.type] = (m[t.type] ?? 0) + 1;
	return m;
};
const el = (t: Town, id: string) => t.elements.find((e) => e.id === id)!;

describe('city tags: what a finished district has', () => {
	it('counts roads, crossings, road ends and doors: 37 / 65 / 101 tags for 2 / 3 / 4 blocks a side', () => {
		for (const [n, total] of [[2, 37], [3, 65], [4, 101]] as const) {
			const tags = cityTags(district(n), doors);
			expect(byType(tags), `n=${n}`).toEqual({ road: 2 * n * (n + 1), intersection: (n + 1) ** 2, 'road-end': 4 * (n + 1), door: n * n });
			expect(tags.length, `n=${n}`).toBe(total);
		}
		// Red on: a crossing or an end owned by two elements (a count above the formula), or one owned by none (below it).
	});

	it('every tag is invisible, has a valid unique key of at most 64 characters, and a valid box', () => {
		const tags = cityTags(district(4), doors);
		const keys = new Set<string>();
		for (const t of tags) {
			expect(t.visible ?? false, t.key).toBe(false);
			expect(t.key, t.key).toMatch(/^[A-Za-z0-9._/:-]{1,64}$/);
			expect(parseTagKey(t.key), t.key).not.toBeNull();
			expect(keys.has(t.key), `duplicate ${t.key}`).toBe(false);
			keys.add(t.key);
			const [x0, y0, z0, x1, y1, z1] = t.box;
			expect([x0, x1, z0, z1].every((v) => Number.isInteger(v) && v >= 0 && v <= 511)).toBe(true);
			expect(y0 <= y1 && z0 <= z1).toBe(true);
			expect(((x1 - x0 + 512) % 512) + 1, t.key).toBeLessThanOrEqual(256);
			expect(JSON.stringify(t.data).length, t.key).toBeLessThan(4096);
		}
		// Red on: a tag that defaults to visible (Noah would see road boxes on his map), or a key with a space.
	});

	it('gives the standard types their required data (spec §3.8)', () => {
		const tags = cityTags(district(2), doors);
		const one = (type: string) => tags.find((t) => t.type === type)!;
		expect(one('road').data).toMatchObject({ segment: expect.any(String), dir: expect.stringMatching(/^[nsew]$/), half: 2 });
		expect(one('intersection').data.segments).toEqual(expect.any(Array));
		expect(one('road-end').data).toMatchObject({ segment: expect.any(String), dir: expect.stringMatching(/^[nsew]$/), open: true });
		expect((one('road-end').data.approach as number[]).length).toBe(3);
		expect(one('door').data).toMatchObject({ facing: expect.stringMatching(/^[nsew]$/), building: expect.any(String) });
		expect((one('door').data.approach as number[]).length).toBe(3);
		// Red on: a missing required field (the road-linker bot reads exactly these).
	});

	it('an intersection lists the avenue pieces that meet there, and a corner has two', () => {
		const tags = cityTags(district(2), doors);
		const at = (key: string) => tags.find((t) => t.key === key)!;
		expect(at('tn1/street-h0-0/x0').data.segments).toEqual(['h0-0', 'v0-0']); // the north-west corner
		expect(at('tn1/street-h1-1/x1').data.segments).toEqual(['h1-0', 'h1-1', 'v1-0', 'v1-1']); // the middle
		expect(at('tn1/street-h2-1/x2').data.segments).toEqual(['h2-1', 'v2-1']); // the south-east corner
		expect(at('tn1/street-h0-1/x2').data.segments).toEqual(['h0-1', 'v2-0']); // off the diagonal
		expect(at('tn1/street-h2-0/x0').data.segments).toEqual(['h2-0', 'v0-1']);
		// Red on: segments built from the wrong row or column.
	});

	it('a road end points outward from the rim, one cell past the road, and its box is the road cell', () => {
		const t = district(2);
		const tags = cityTags(t, doors);
		const g = t.plan.grid!;
		const end = (role: string, el2: string) => tags.find((x) => x.key === `tn1/${el2}/${role}`)!;
		const w = end('end-w', 'street-h1-0');
		expect(w.data).toMatchObject({ dir: 'w', segment: 'h1-0', open: true });
		expect((w.data.approach as number[])[0]).toBe(g.x0 - 1);
		expect(w.box[0]).toBe(g.x0);
		// y: the box is the road block, the approach is the standing cell above it (a door's approach is `floorY + 1` too).
		expect([w.box[1], w.box[4]]).toEqual([t.plan.plazaY, t.plan.plazaY]);
		expect((w.data.approach as number[])[1]).toBe(t.plan.plazaY + 1);
		const s = end('end-s1', 'street-h2-1');
		expect(s.data).toMatchObject({ dir: 's', segment: 'v1-1' });
		expect((s.data.approach as number[])[2]).toBe(g.z0 + span(2));
		// The far corner's vertical end belongs to the last piece of its row.
		expect(tags.find((x) => x.key === 'tn1/street-h2-1/end-s2')).toBeTruthy();
		// Red on: an approach cell on the road itself (a linker would "connect" to nothing), an approach at the road block's y instead of the standing cell above it (a path from an end to a door would be off by one), or an end owned by the wrong piece.
	});

	it('a door is the cell in the front wall and its approach the cell just outside, facing the street', () => {
		const t = district(2);
		const tags = cityTags(t, doors);
		for (const b of t.plan.buildings) {
			const e = t.elements.find((x) => x.building === b)!;
			const d = tags.find((x) => x.key === `tn1/${e.id}/door`)!;
			const f = b.front;
			const a = d.data.approach as number[];
			expect(a[1]).toBe(b.floorY + 1);
			expect([a[0] - d.box[0], a[2] - d.box[2]]).toEqual([f.x, f.z]);
			expect(d.data.facing).toBe(f.z < 0 ? 'n' : f.z > 0 ? 's' : f.x > 0 ? 'e' : 'w');
			expect([d.box[1], d.box[4]]).toEqual([b.floorY + 1, b.floorY + 2]);
		}
		// Red on: an approach on the wrong side of the door (z = +1 instead of −1 in the building's frame).
	});

	it('a building with no door (a park) gets no door tag', () => {
		const t = district(2);
		const tags = cityTags(t, (b) => (b === t.plan.buildings[0] ? null : DOOR_X));
		expect(byType(tags).door).toBe(3);
		// Red on: a door tag at doorX null (a NaN box).
	});
});

describe('city tags: only what was built whole', () => {
	it('an element that is todo, building, abandoned or done with skipped ops gets no tag', () => {
		const t = district(2);
		const all = cityTags(t, doors).length;
		t.elements[0].status = 'abandoned'; // a building
		el(t, 'street-h1-0').status = 'building';
		el(t, 'street-v1-0').skipped = 2;
		el(t, 'street-h0-0').status = 'todo';
		const keys = new Set(cityTags(t, doors).map((x) => x.key));
		expect(keys.has('tn1/b0-apartment/door')).toBe(false);
		expect([...keys].filter((k) => k.startsWith('tn1/street-h1-0/')).length).toBe(0);
		expect(keys.has('tn1/street-v1-0/road')).toBe(false);
		expect([...keys].filter((k) => k.startsWith('tn1/street-h0-0/')).length).toBe(0);
		expect(keys.has('tn1/street-h0-1/road')).toBe(true);
		expect(cityTags(t, doors).length).toBeLessThan(all);
		// Red on: tagging by plan (every element) instead of by result, or testing `status` and not `skipped`.
	});

	it('a vertical piece owns only its road: with only verticals done there are no crossings and no ends', () => {
		const t = district(2);
		for (const e of t.elements) if (e.kind !== 'street' || !e.id.includes('-v')) e.status = 'todo';
		const tags = cityTags(t, doors);
		expect(byType(tags)).toEqual({ road: 6 });
		// Red on: a vertical piece that also claims the crossings (the horizontal piece paves them).
	});

	it('is deterministic: the same state gives the same list', () => {
		expect(cityTags(district(3), doors)).toEqual(cityTags(district(3), doors));
	});

	it('a plan with no grid (a village) gives nothing', () => {
		const t = district(2);
		delete t.plan.grid;
		expect(cityTags(t, doors)).toEqual([]);
	});
});

describe('city tags: the road to an older district', () => {
	const withConnector = (t: Town, cols: Array<{ x: number; z: number }>, status: TownElement['status'] = 'done') => {
		t.elements.push(Object.assign(element('road-to-old', 'road', 'a road to the next district', { cols }), { status, placed: 3 }));
		return t;
	};

	it('closes the end nearest to where the road starts (open: false), and only that one; not before the road is done', () => {
		const t = district(2);
		const g = t.plan.grid!;
		const west = rimEnds(g).find((e) => e.owner === 'street-h1-0' && e.role === 'end-w')!;
		// A road leaving the west rim beside that end, running away to the west.
		const cols = Array.from({ length: 30 }, (_, i) => ({ x: west.approach.x - i, z: west.approach.z }));
		withConnector(t, cols, 'building');
		expect(cityTags(t, doors).filter((x) => x.type === 'road-end' && x.data.open === false)).toEqual([]);
		el(t, 'road-to-old').status = 'done';
		const closed = cityTags(t, doors).filter((x) => x.type === 'road-end' && x.data.open === false);
		expect(closed.map((x) => x.key)).toEqual(['tn1/street-h1-0/end-w']);
		expect(cityTags(t, doors).filter((x) => x.type === 'road-end' && x.data.open === true).length).toBe(11);
		// Red on: closing every end, none, or the farthest; or closing before the road is built. (The nearest-of-two choice is the next test.)
	});

	it('at a grid corner, two ends qualify and only the nearer one (end-w) is closed', () => {
		const t = district(2);
		const g = t.plan.grid!;
		const w = rimEnds(g).find((e) => e.owner === 'street-h0-0' && e.role === 'end-w')!;
		const n = rimEnds(g).find((e) => e.owner === 'street-h0-0' && e.role === 'end-n0')!;
		// The road starts one block inside from end-w's approach: both ends are within the radius, end-w is nearer
		// (and is listed first, so a pick of the last end inside the radius would choose end-n0).
		const from = { x: w.approach.x + 1, z: w.approach.z };
		const dist = (e: typeof w) => Math.hypot(e.approach.x - from.x, e.approach.z - from.z);
		expect(dist(w)).toBeLessThanOrEqual(12);
		expect(dist(w)).toBeLessThan(dist(n));
		expect(dist(n)).toBeLessThanOrEqual(12);
		withConnector(t, [from, { x: from.x, z: from.z - 1 }, { x: from.x, z: from.z - 2 }]);
		const ends = cityTags(t, doors).filter((x) => x.type === 'road-end' && x.key.startsWith('tn1/street-h0-0/'));
		const closed = ends.filter((x) => x.data.open === false).map((x) => x.key);
		expect(closed).toEqual(['tn1/street-h0-0/end-w']);
		expect(ends.find((x) => x.key === 'tn1/street-h0-0/end-n0')!.data.open).toBe(true);
		// Red on: dropping `d < bestD` in closedEnd (the last end inside the radius is closed, not the nearest).
	});

	it('a road that starts far from every end closes none', () => {
		const t = withConnector(district(2), [{ x: 10, z: 10 }, { x: 11, z: 10 }]);
		expect(cityTags(t, doors).some((x) => x.type === 'road-end' && x.data.open === false)).toBe(false);
	});

	it('joinedAt is the road cell farthest from its start, once it is done', () => {
		const t = district(2);
		const cols = [{ x: 50, z: 50 }, { x: 51, z: 50 }, { x: 70, z: 55 }, { x: 52, z: 50 }];
		withConnector(t, cols, 'building');
		expect(joinedAt(t)).toBeNull();
		el(t, 'road-to-old').status = 'done';
		expect(joinedAt(t)).toEqual({ x: 70, z: 55 });
		// Red on: the landing taken from the wrong end of the list (the road's last cell is a widening cell).
	});
});

describe('city tags: the world edge and the seam', () => {
	it('a district across the east–west seam has seam boxes with canonical x, and the same count', () => {
		const t = district(2, { x0: 490 });
		const tags = cityTags(t, doors);
		expect(tags.length).toBe(37);
		// x = 490 … 542: only the first piece of each row (x 490 … 513) straddles the seam; the rest lie wholly past it (canonical x 2 …).
		expect(tags.filter((x) => x.box[0] > x.box[3]).map((x) => x.key)).toEqual(['tn1/street-h0-0/road', 'tn1/street-h1-0/road', 'tn1/street-h2-0/road']);
		for (const x of tags) for (const v of [x.box[0], x.box[3]]) expect(v >= 0 && v <= 511, x.key).toBe(true);
		const road = tags.find((x) => x.key === 'tn1/street-h1-0/road')!;
		expect([road.box[0], road.box[3]]).toEqual([490, 1]);
		const far = tags.find((x) => x.key === 'tn1/street-h1-1/road')!;
		expect(far.box[0]).toBeLessThan(far.box[3]);
		// Red on: boxes built with raw x (≥ 512: a bad-box that switches the tagging off), or a seam box built the long way round (span > 256).
	});

	it('an end whose approach cell is off the world (north of z = 0) is skipped, never thrown', () => {
		const t = district(2, { z0: 0 });
		const tags = cityTags(t, doors);
		expect(byType(tags)['road-end']).toBe(12 - 3);
		expect(tags.every((x) => x.box[2] >= 0)).toBe(true);
		// Red on: an approach at z = −1 (a tag the server accepts but nothing can continue from).
	});

	it('a box that cannot exist (y above the world) is skipped, never thrown', () => {
		expect(() => cityTags(district(2, { y: 300 }), doors)).not.toThrow();
		expect(cityTags(district(2, { y: 300 }), doors)).toEqual([]);
	});
});

describe('city tags: the numbers the docs quote', () => {
	it('measures the biggest city: tags and bytes of `data` per district and per bot', () => {
		const tags = cityTags(district(4), doors);
		const bytes = tags.map((x) => Buffer.byteLength(JSON.stringify(x.data)));
		const total = bytes.reduce((a, b) => a + b, 0), max = Math.max(...bytes);
		console.log(`geotags: 4 x 4 district = ${tags.length} tags, data ${total} B total, ${max} B largest (cap 4096 each, 1 MiB per tagger)`);
		expect(tags.length).toBe(101);
		expect(max).toBeLessThan(512);
		expect(total).toBeLessThan(40_000);
		// Red on: a district that grows past the numbers docs/geotags.md quotes (update them together).
	});
});

describe('city tags: which bots tag', () => {
	it('the City, Smart City, Mansion, Roman and Roads bots tag; the village does not', () => {
		const tagging = BOT_DEFS.filter((d) => d.planner().tags !== undefined).map((d) => d.id).sort();
		expect(tagging).toEqual(['city', 'mansion', 'roads', 'roman', 'smartcity']);
		// Red on: a bot whose BotDef forgot `withCityTags`, `withEstateTags` or `withRoadTags` (its roads or links would never be tagged), or a village that starts tagging unasked.
	});
});
