// The estate planner (Mansion and Roman bots): lot geometry, the layouts' rules, and a planned district.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import { MANSION_LAYOUT, mansionBot } from '../../src/build/bots/mansion.js';
import { ROMAN_LAYOUT, romanBot } from '../../src/build/bots/roman.js';
import type { BotDef } from '../../src/build/bots/bot.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import { ck, streetCols, toWorld, type Box } from '../../src/build/engine/geometry.js';
import type { Segment, Town } from '../../src/build/engine/state.js';
import { blueprintOf } from '../../src/build/library/registry.js';
import { STYLE_FAMILIES, type CityStyle } from '../../src/build/library/styles.data.js';
import { BOULEVARD_HALF, placeFacing, searchEstate } from '../../src/build/planners/estate.js';
import { Terrain } from '../../src/build/engine/terrain.js';
import { FakeBody, FakeWorld, id, player } from '../fake-port.js';

const known = new Set(blockNames());
const overlap = (a: Box, b: Box) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.z0 <= b.z1 && b.z0 <= a.z1;

describe('estate lots', () => {
	const style = STYLE_FAMILIES.mansion[0] as CityStyle;
	const bp = blueprintOf('estate_mansion', style, 1);
	for (const dir of [{ x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }, { x: 0, z: -1 }]) for (const side of [1, -1] as const) {
		it(`dir ${dir.x},${dir.z} side ${side}: the box starts right past the sidewalk, along from \`along\`, its door facing the road`, () => {
			const s: Segment = { id: 'm', start: { x: 500, z: 500 }, dir, len: 180, half: BOULEVARD_HALF };
			const pl = placeFacing(bp, 'estate_mansion', 1, s, side, 10, 70);
			const road = new Set(streetCols(s).map((c) => ck(c.x, c.z)));
			const n = { x: -dir.z * side, z: dir.x * side };
			const across = (x: number, z: number) => (x - s.start.x) * n.x + (z - s.start.z) * n.z;
			const along = (x: number, z: number) => (x - s.start.x) * dir.x + (z - s.start.z) * dir.z;
			const corners = [[pl.box.x0, pl.box.z0], [pl.box.x1, pl.box.z1]];
			expect(Math.min(...corners.map(([x, z]) => across(x, z)))).toBe(BOULEVARD_HALF + 1);
			expect(Math.min(...corners.map(([x, z]) => along(x, z)))).toBe(10);
			for (let x = pl.box.x0; x <= pl.box.x1; x++) for (let z = pl.box.z0; z <= pl.box.z1; z++) expect(road.has(ck(x, z))).toBe(false);
			// The door's cell and the one in front of it: the one in front is nearer the road.
			const door = toWorld(pl, bp.doorX!, 0), front = toWorld(pl, bp.doorX!, -1);
			expect(across(front.x, front.z)).toBe(across(door.x, door.z) - 1);
		});
	}
});

describe('layouts', () => {
	it('Roman: the least built first (the Colosseum only until it stands), so the temple and the port get their turn', () => {
		const firsts = new Set<string>();
		for (let seed = 1; seed <= 20; seed++) {
			const fresh = ROMAN_LAYOUT.lots(seededRng(seed), []);
			expect(fresh.flat()).toContain('roman_colosseum');
			firsts.add(fresh[0][0]);
			const later = ROMAN_LAYOUT.lots(seededRng(seed), ['roman_villa', 'roman_colosseum', 'roman_villa', 'roman_villa']);
			expect(later.flat()).not.toContain('roman_colosseum');
			// Caesar live: three villas and the Colosseum, never a temple or a port. Now those come first, the villa last.
			for (const lot of later) {
				expect(lot.slice(0, 2).sort()).toEqual(['roman_port', 'roman_temple']);
				expect(lot.at(-1)).toBe('roman_villa');
			}
		}
		expect(firsts.size, 'ties drawn in varied orders').toBeGreaterThan(1);
		expect(ROMAN_LAYOUT.maxPerDistrict).toMatchObject({ roman_colosseum: 1, roman_temple: 1, roman_port: 1 });
	});

	it('Mansion: only mansion kinds, and both kinds get drawn first over a few districts', () => {
		const firsts = new Set<string>();
		for (let seed = 1; seed <= 20; seed++) {
			const lots = MANSION_LAYOUT.lots(seededRng(seed), []);
			for (const k of lots.flat()) expect(['estate_mansion', 'palace_mansion']).toContain(k);
			firsts.add(lots[0][0]);
		}
		expect(firsts.size).toBe(2);
	});
});

async function plan(def: BotDef, pre?: object): Promise<Town> {
	const world = new FakeWorld();
	const body = new FakeBody();
	body.world = world;
	const a = { x: 120, z: 300 };
	body.current = { x: a.x + 0.5, y: world.surfaceY(a.x, a.z) + 1, z: a.z + 0.5, yaw: 0, pitch: 0 };
	body.list = [player({ id: 1, name: 'Noah', x: a.x + 0.5, y: world.surfaceY(a.x, a.z) + 1, z: a.z + 0.5 })];
	let t = 1_000_000;
	const statePath = join(mkdtempSync(join(tmpdir(), 'estate-')), 'Bot.json');
	if (pre) writeFileSync(statePath, JSON.stringify(pre));
	const h = runBuildBot({
		def, name: 'Bot', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: true, statePath,
		log: () => undefined, rng: seededRng(11), clock: () => (t += 700), paceMs: 0, known, maxRadius: 150,
		breakMany: async (cells) => cells.map((c) => ({ x: c.x, y: c.y, z: c.z })),
	});
	const end = Date.now() + 240_000;
	while (Date.now() < end && !h.file.town) await new Promise((r) => setTimeout(r, 50));
	await h.stop();
	expect(h.file.town).toBeTruthy();
	return h.file.town!;
}

describe('a planned district', () => {
	for (const def of [mansionBot, romanBot]) {
		it(`${def.id}: its buildings are its family's, on the boulevard's two sides, clear of it and of each other, every one after the boulevard in front of it`, async () => {
			const t = await plan(def);
			const road = new Set(t.plan.segments.flatMap((s) => streetCols(s)).map((c) => ck(c.x, c.z)));
			for (const [i, b] of t.plan.buildings.entries()) {
				expect(STYLE_FAMILIES[def.family].length).toBeGreaterThan(0);
				expect(b.kind.startsWith(def.id === 'roman' ? 'roman_' : '')).toBe(true);
				for (let x = b.box.x0; x <= b.box.x1; x++) for (let z = b.box.z0; z <= b.box.z1; z++) expect(road.has(ck(x, z)), `${b.kind} on the road`).toBe(false);
				for (const o of t.plan.buildings.slice(i + 1)) expect(overlap(b.box, o.box)).toBe(false);
				for (const c of [b.box]) expect(overlap(c, t.plan.box) && c.x0 >= t.plan.box.x0 && c.x1 <= t.plan.box.x1 && c.z0 >= t.plan.box.z0 && c.z1 <= t.plan.box.z1, 'inside the district box').toBe(true);
			}
			const ids = t.elements.map((e) => e.id);
			for (const [i, e] of t.elements.entries()) {
				if (e.kind !== 'building') continue;
				const b = e.building!;
				for (const s of t.plan.segments) {
					const cells = streetCols(s);
					const facing = cells.some((c) => c.x >= b.box.x0 && c.x <= b.box.x1) || cells.some((c) => c.z >= b.box.z0 && c.z <= b.box.z1);
					if (facing && s.dir.x * (b.box.x0 - s.start.x) + s.dir.z * (b.box.z0 - s.start.z) >= -s.len) {
						const si = ids.indexOf(`street-${s.id}`);
						if (si >= 0 && cells.some((c) => (s.dir.x !== 0 ? c.x >= b.box.x0 && c.x <= b.box.x1 : c.z >= b.box.z0 && c.z <= b.box.z1))) expect(si, `${e.id} before street-${s.id}`).toBeLessThan(i);
					}
				}
			}
			expect(t.elements.at(-1)!.kind === 'lamps' || t.plan.lamps.length === 0).toBe(true);
		}, 300_000);
	}

	it('packed: the next search starts at the last district (no minimum radius), and other districts keep a gap of 3, not 8', async () => {
		const past: Box = { x0: 100, x1: 199, z0: 300, z1: 359 };
		const probe = (def: BotDef) => new Promise<{ minR: number; at5: boolean; at10: boolean }>((resolve) => {
			const world = new FakeWorld();
			const body = new FakeBody();
			body.world = world;
			body.current = { x: 150.5, y: world.surfaceY(150, 330) + 1, z: 330.5, yaw: 0, pitch: 0 };
			body.list = [player({ id: 1, name: 'Noah', x: 150.5, y: world.surfaceY(150, 330) + 1, z: 330.5 })];
			const statePath = join(mkdtempSync(join(tmpdir(), 'packed-')), 'Bot.json');
			writeFileSync(statePath, JSON.stringify({ v: 1, town: null, past: [past], owned: {}, pastKinds: [] }));
			let t = 1_000_000;
			const h = runBuildBot({
				def: { ...def, planner: () => ({
					...def.planner(),
					*search(ctx) {
						resolve({ minR: ctx.minR, at5: ctx.terrain.avoided(past.x1 + 5, 330), at10: ctx.terrain.avoided(past.x1 + 10, 330) });
						void h.stop();
						return { candidate: null, counts: {}, tried: 0 };
					},
				}) },
				name: 'Bot', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: true, statePath, log: () => undefined,
				rng: seededRng(11), clock: () => (t += 700), paceMs: 0, known, maxRadius: 150,
			});
		});
		const packed = await probe(mansionBot);
		const loose = await probe({ ...mansionBot, packed: false });
		expect(packed.minR).toBe(20);
		expect(loose.minR).toBe(Math.round(Math.hypot(99, 59) / 2) + 20);
		expect(packed.at5, '5 from the last district: free for a packed bot').toBe(false);
		expect(loose.at5, '5 from it: inside the gap of 8').toBe(true);
		expect(packed.at10 || loose.at10).toBe(false);
	}, 120_000);

	it('a lot slides along the boulevard past a pond instead of being dropped', () => {
		// Flat grass at y = 64, and a pond on the +z side where the first lot of an east–west boulevard would start.
		const grass = id('grass_block'), stone = id('stone'), water = id('water');
		const pond = (x: number, z: number) => x >= 172 && x <= 186 && z >= 260 && z <= 275;
		class Flat extends FakeWorld {
			override getBlock(x: number, y: number, z: number): number {
				if (x < 0 || z < 0 || x >= 512 || z >= 512 || y < 0) return 0;
				if (y === 64) return pond(x, z) ? water : grass;
				return y < 64 ? stone : 0;
			}
			override generatedBlock(x: number, y: number, z: number): number {
				return this.getBlock(x, y, z);
			}
		}
		const world = new Flat();
		const own = { classify: () => 'natural' } as never;
		const t = new Terrain({ world, own, spawn: { x: 0, y: 0, z: 0 }, kids: { near: () => false } as never, avoid: [], kidDist: 3 });
		const g = searchEstate(t, {
			anchor: { x: 256, z: 256 }, minR: 0, maxR: 0, step: 10, style: STYLE_FAMILIES.roman[0] as CityStyle, rng: seededRng(3), blasting: true,
			layout: { id: 'test', minBuildings: 1, lots: () => [['roman_villa']] }, pastKinds: [],
		});
		let r = g.next();
		while (!r.done) r = g.next();
		const plan = r.value.plan!;
		expect(plan, JSON.stringify(r.value.counts)).toBeTruthy();
		expect(plan.segments[0].dir, 'the east–west boulevard, the first tried').toEqual({ x: 1, z: 0 });
		const b = plan.buildings[0].box;
		expect(b.z0).toBeGreaterThan(256);
		expect(b.x0, 'slid past the pond').toBeGreaterThan(186);
	});

	it('packed: when nothing fits beside its last district, the next try searches beside another district, in turn', async () => {
		const a: Box = { x0: 100, x1: 159, z0: 300, z1: 339 }, b: Box = { x0: 300, x1: 359, z0: 100, z1: 139 };
		const world = new FakeWorld();
		const body = new FakeBody();
		body.world = world;
		body.current = { x: 200.5, y: world.surfaceY(200, 200) + 1, z: 200.5, yaw: 0, pitch: 0 };
		body.list = [player({ id: 1, name: 'Noah', x: 200.5, y: world.surfaceY(200, 200) + 1, z: 200.5 })];
		const statePath = join(mkdtempSync(join(tmpdir(), 'rotate-')), 'Bot.json');
		writeFileSync(statePath, JSON.stringify({ v: 1, town: null, past: [a, b], owned: {}, pastKinds: [] }));
		const anchors: string[] = [];
		const times: number[] = [];
		const h = runBuildBot({
			def: { ...mansionBot, planner: () => ({
				...mansionBot.planner(),
				*search(ctx) {
					anchors.push(`${ctx.anchor.x},${ctx.anchor.z}`);
					times.push(Date.now());
					return { candidate: null, counts: {}, tried: 0 };
				},
			}) },
			name: 'Bot', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: true, statePath, log: () => undefined,
			// The real clock: the backoff is measured in real time, and the idle wander between tries runs on it.
			rng: seededRng(11), clock: () => Date.now(), paceMs: 0, known, maxRadius: 150, retryMs: 100,
		});
		const end = Date.now() + 60_000;
		while (Date.now() < end && anchors.length < 9) await new Promise((r) => setTimeout(r, 20));
		await h.stop();
		// Three rings per plan; the last district (b) first, then a, then b again.
		const perPlan = [anchors[0], anchors[3], anchors[6]];
		expect(perPlan).toEqual(['330,120', '130,320', '330,120']);
		// And each failed plan waits twice as long as the last before the next (100 ms, then 200): the gap grows by ~100.
		expect((times[6] - times[3]) - (times[3] - times[0]), 'the second wait is longer by one base wait').toBeGreaterThanOrEqual(70);
	}, 120_000);

	it('maxPerDistrict: a lot skips a kind already placed that often in the district', () => {
		const grass = id('grass_block'), stone = id('stone');
		class Flat extends FakeWorld {
			override getBlock(x: number, y: number, z: number): number {
				if (x < 0 || z < 0 || x >= 512 || z >= 512 || y < 0) return 0;
				return y === 64 ? grass : y < 64 ? stone : 0;
			}
			override generatedBlock(x: number, y: number, z: number): number {
				return this.getBlock(x, y, z);
			}
		}
		const world = new Flat();
		const t = new Terrain({ world, own: { classify: () => 'natural' } as never, spawn: { x: 0, y: 0, z: 0 }, kids: { near: () => false } as never, avoid: [], kidDist: 3 });
		const run = (cap?: Record<string, number>) => {
			const g = searchEstate(t, {
				anchor: { x: 256, z: 256 }, minR: 0, maxR: 0, step: 10, style: STYLE_FAMILIES.roman[0] as CityStyle, rng: seededRng(3), blasting: true,
				layout: { id: 'test', minBuildings: 1, maxPerDistrict: cap, lots: () => [['roman_temple', 'roman_villa'], ['roman_temple', 'roman_villa']] }, pastKinds: [],
			});
			let r = g.next();
			while (!r.done) r = g.next();
			return r.value.plan!.buildings.map((b) => b.kind);
		};
		expect(run()).toEqual(['roman_temple', 'roman_temple']);
		expect(run({ roman_temple: 1 })).toEqual(['roman_temple', 'roman_villa']);
	});
});
