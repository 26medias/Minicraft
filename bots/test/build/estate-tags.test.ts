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
