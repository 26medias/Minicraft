import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames, worldSpawn } from 'minicraft-bot';
import { Ownership } from '../../src/brain2/ownership.js';
import { drive, Slicer } from '../../src/shared/slice.js';
import { blueprintOf as blueprint } from '../../src/build/library/registry.js';
type BuildingKind = string;
import { buildingOps, pavingOps } from '../../src/build/engine/ops.js';
import { KidMap, lotProblem, Terrain } from '../../src/build/engine/terrain.js';
import { toWorld } from '../../src/build/engine/geometry.js';
import type { TownPlan } from '../../src/build/engine/state.js';
import { plazaCols, searchTown, segmentCols } from '../../src/build/planners/village.js';
import { STYLES, styleBlocks, styleForLand } from '../../src/build/library/styles.data.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import { townBot } from '../../src/build/bots/town.js';
const runTown = (o: Omit<Parameters<typeof runBuildBot>[0], 'def'>) => runBuildBot({ ...o, def: townBot });
import { FakeBody, FakeWorld, FAKE_GEN, FAKE_SEED, player } from '../fake-port.js';

const known = new Set(blockNames());
const KINDS: BuildingKind[] = ['house', 'house_big', 'blacksmith', 'library', 'church', 'farm', 'stall', 'well'];
const sp = worldSpawn(FAKE_SEED, FAKE_GEN);
const SPAWN = { x: sp.x, y: 0, z: sp.z };
const ANCHOR = { x: sp.x + 40, z: sp.z };

function lcg(seed: number): () => number {
	let s = seed;
	return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

async function planOn(world: FakeWorld, own: Ownership): Promise<TownPlan> {
	const ter = new Terrain({ world, own, spawn: SPAWN, kids: new KidMap(world, own, ANCHOR, 150), avoid: [] });
	const r = await drive(searchTown(ter, { anchor: ANCHOR, minR: 20, maxR: 90, step: 6, style: () => STYLES[0], rng: lcg(7) }), new Slicer());
	expect(r?.plan, JSON.stringify(r?.counts)).toBeTruthy();
	return r!.plan!;
}

describe('town styles and blueprints', () => {
	it('every style uses real catalog blocks, never a liquid or TNT', () => {
		for (const s of STYLES) for (const b of styleBlocks(s)) {
			expect(known.has(b), `${s.name}: ${b}`).toBe(true);
			expect(['water', 'lava', 'tnt', 'sand', 'red_sand'].includes(b), `${s.name}: ${b}`).toBe(false);
		}
	});

	it('every blueprint uses known blocks, has a walkable door and a path to the street', () => {
		for (const s of STYLES) for (const kind of KINDS) for (const seed of [1, 2, 3]) {
			const bp = blueprint(kind, s, seed);
			for (const b of bp.cells.values()) expect(known.has(b), `${kind} ${b}`).toBe(true);
			if (bp.doorX === null) continue;
			expect(bp.cells.has(`${bp.doorX},1,0`), `${kind} door bottom`).toBe(false);
			expect(bp.cells.has(`${bp.doorX},2,0`), `${kind} door top`).toBe(false);
			expect(bp.cells.has(`${bp.doorX},1,1`), `${kind} inside the door`).toBe(false);
			expect(bp.cells.get(`${bp.doorX},0,-1`)).toBe(s.road);
			expect(bp.cells.get(`${bp.doorX},0,-2`)).toBe(s.road);
		}
	});

	it('the same seed draws the same building, another seed may differ', () => {
		const a = blueprint('house', STYLES[0], 5), b = blueprint('house', STYLES[0], 5);
		expect([...a.cells]).toEqual([...b.cells]);
	});

	it('picks the style from the land', () => {
		expect(styleForLand({ sand: 50, grass_block: 10 }).name).toBe('desert');
		expect(styleForLand({ snow_block: 40, grass_block: 20 }).name).toBe('snowy');
		expect(styleForLand({ grass_block: 50, spruce_log: 8, oak_log: 1 }).name).toBe('taiga');
		expect(styleForLand({ grass_block: 50, acacia_log: 5 }).name).toBe('savanna');
		expect(styleForLand({ grass_block: 50, oak_log: 5 }).name).toBe('plains');
	});
});

describe('town plan', () => {
	it('lays a real village: a plaza, streets, at least 5 buildings facing a street, nothing overlapping', async () => {
		const world = new FakeWorld();
		const own = new Ownership(world, () => ({}));
		const p = await planOn(world, own);
		expect(p.buildings.length).toBeGreaterThanOrEqual(5);
		expect(new Set(p.buildings.map((b) => b.kind)).size).toBeGreaterThanOrEqual(4);
		const road = new Set([...plazaCols(p.centre), ...p.segments.flatMap(segmentCols)].map((c) => `${c.x},${c.z}`));
		const seen = new Set<string>();
		for (const b of p.buildings) {
			const bp = blueprint(b.kind, STYLES[0], b.seed);
			for (let x = b.box.x0; x <= b.box.x1; x++) for (let z = b.box.z0; z <= b.box.z1; z++) {
				expect(road.has(`${x},${z}`), `${b.kind} on the street`).toBe(false);
				expect(seen.has(`${x},${z}`), `${b.kind} overlaps`).toBe(false);
				seen.add(`${x},${z}`);
			}
			// The cell past the door path is street: the door faces it.
			const lx = bp.doorX ?? Math.floor(bp.w / 2);
			const c = toWorld(b, lx, -3);
			expect(road.has(`${c.x},${c.z}`), `${b.kind} faces its street`).toBe(true);
		}
	});

	it('never plans a lot within 12 of a kid cell, and refuses a lot holding one', async () => {
		const world = new FakeWorld();
		const own = new Ownership(world, () => ({}));
		const p = await planOn(world, own);
		const b = p.buildings[0];
		const bp = blueprint(b.kind, STYLES[0], b.seed);
		const kx = b.box.x0 + 1, kz = b.box.z0 + 1;
		world.set(kx, b.floorY + 3, kz, 'dirt'); // an edited cell nobody owns: a kid's
		const kids = new KidMap(world, own, { x: kx, z: kz }, 40);
		const ter = new Terrain({ world, own, spawn: SPAWN, kids, avoid: [] });
		expect(lotProblem(ter, bp, b, new Set())).toBe('kid-cells');
		const p2 = await planOn(world, own);
		for (const q of p2.buildings) {
			const cx = (q.box.x0 + q.box.x1) / 2, cz = (q.box.z0 + q.box.z1) / 2;
			expect(Math.hypot(cx - kx, cz - kz)).toBeGreaterThan(12);
		}
		for (const c of p2.segments.flatMap(segmentCols)) expect(Math.hypot(c.x - kx, c.z - kz)).toBeGreaterThan(12);
	});

	it('edits never clear a cell that is not natural', async () => {
		const world = new FakeWorld();
		const own = new Ownership(world, () => ({}));
		const p = await planOn(world, own);
		const b = p.buildings[0];
		const bp = blueprint(b.kind, STYLES[0], b.seed);
		const c = toWorld(b, 2, 2);
		world.set(c.x, b.floorY + 2, c.z, 'dirt'); // someone else's block inside the house
		const ops = buildingOps(world, own, bp, b, STYLES[0].foundation);
		expect(ops.some((o) => o.b === null && o.x === c.x && o.y === b.floorY + 2 && o.z === c.z)).toBe(false);
		const cols = segmentCols(p.segments[0]);
		const k = cols[4];
		const g = world.surfaceY(k.x, k.z);
		world.set(k.x, g, k.z, 'dirt'); // a kid's block as the street's top
		const street = pavingOps(world, own, cols, 'gravel');
		expect(street.some((o) => o.x === k.x && o.z === k.z && o.y === g)).toBe(false);
		for (const o of street.filter((q) => q.b === null)) expect(own.classify(o.x, o.y, o.z)).toBe('natural');
	});
});

function startBot(world: FakeWorld, statePath: string, log: Array<Record<string, unknown>>, noEdits = false, body = new FakeBody()) {
	body.world = world;
	body.current = { x: ANCHOR.x + 0.5, y: world.surfaceY(ANCHOR.x, ANCHOR.z) + 1, z: ANCHOR.z + 0.5, yaw: 0, pitch: 0 };
	let t = 1_000_000;
	return runTown({
		name: 'Mason', body, world, spawn: SPAWN, noEdits, statePath, log: (e) => log.push(e), rng: lcg(3), clock: () => (t += 700), paceMs: 0, known, style: 'plains',
	});
}
const until = async (ok: () => boolean, ms: number) => {
	const end = Date.now() + ms;
	while (Date.now() < end && !ok()) await new Promise((r) => setTimeout(r, 50));
};

describe('town bot', () => {
	it('a kid standing in the way: it builds around him, then the rest, without tripping the tripwire', async () => {
		const world = new FakeWorld();
		const body = new FakeBody();
		const log: Array<Record<string, unknown>> = [];
		const statePath = join(mkdtempSync(join(tmpdir(), 'town-')), 'Mason.json');
		const h = startBot(world, statePath, log, false, body);
		await until(() => (h.file.town?.elements[0].ops?.length ?? 0) > 0, 20_000);
		// Noah stands on the plaza, on a cell still to be paved.
		const plaza = h.file.town!.elements[0];
		const op = plaza.ops![plaza.ops!.length - 1];
		body.list = [player({ id: 1, name: 'Noah', x: op.x + 0.5, y: op.y + 1, z: op.z + 0.5 })];
		await until(() => (h.file.town!.elements[0].deferred?.length ?? 0) > 0, 20_000);
		body.list = [];
		await until(() => h.file.town!.elements[0].status === 'done', 20_000);
		await h.stop();
		expect(log.filter((e) => e.k === 'EDITS-HALTED')).toEqual([]);
		expect(h.file.town!.elements[0].status).toBe('done');
		const about = log.filter((e) => { const c = e.cell as { x: number; y: number; z: number } | undefined; return c && c.x === op.x && c.z === op.z; });
		expect(world.blockName(world.getBlock(op.x, op.y, op.z)), JSON.stringify({ op, about, deferred: h.file.town!.elements[0].deferred })).toBe(op.b ?? 'air');
	}, 60_000);

	it('keeps clear of the town another town bot in the same world planned', async () => {
		const world = new FakeWorld();
		const dir = mkdtempSync(join(tmpdir(), 'town-'));
		const log: Array<Record<string, unknown>> = [];
		const a = startBot(world, join(dir, 'Mason.json'), log);
		await until(() => !!a.file.town, 20_000);
		await a.stop();
		const b = startBot(world, join(dir, 'Bricks.json'), log);
		await until(() => !!b.file.town, 30_000);
		await b.stop();
		const A = a.file.town!.plan.box, B = b.file.town!.plan.box;
		const apart = B.x0 > A.x1 + 8 || B.x1 < A.x0 - 8 || B.z0 > A.z1 + 8 || B.z1 < A.z0 - 8;
		expect(apart, `${JSON.stringify(A)} vs ${JSON.stringify(B)}`).toBe(true);
	}, 60_000);

	it('when other towns fill the land near the kid, it looks farther out', async () => {
		const world = new FakeWorld();
		const dir = mkdtempSync(join(tmpdir(), 'town-'));
		// Another town bot's town covers everything within 95 of the anchor.
		const big = { x0: ANCHOR.x - 95, x1: ANCHOR.x + 95, z0: ANCHOR.z - 95, z1: ANCHOR.z + 95 };
		writeFileSync(join(dir, 'Other.json'), JSON.stringify({ v: 1, town: null, past: [big], owned: {} }));
		const log: Array<Record<string, unknown>> = [];
		const h = startBot(world, join(dir, 'Mason.json'), log);
		await until(() => !!h.file.town || log.filter((e) => e.k === 'search-failed').length >= 3, 50_000);
		await h.stop();
		expect(h.file.town, JSON.stringify(log.filter((e) => e.k === 'search-failed').map((e) => e.radius))).toBeTruthy();
		const B = h.file.town!.plan.box;
		expect(B.x0 > big.x1 + 8 || B.x1 < big.x0 - 8 || B.z0 > big.z1 + 8 || B.z1 < big.z0 - 8).toBe(true);
	}, 70_000);

	it('never places a block over its own head (how it shut itself in under a roof live)', async () => {
		const world = new FakeWorld();
		const body = new FakeBody();
		const over: string[] = [];
		const place = body.place.bind(body);
		body.place = (x, y, z, name) => {
			const p = body.pose();
			if (y >= Math.floor(p.y) && Math.abs(x + 0.5 - p.x) < 0.8 && Math.abs(z + 0.5 - p.z) < 0.8) over.push(`${x},${y},${z}`);
			return place(x, y, z, name);
		};
		const log: Array<Record<string, unknown>> = [];
		const h = startBot(world, join(mkdtempSync(join(tmpdir(), 'town-')), 'Mason.json'), log, false, body);
		await until(() => h.stats.placed >= 600, 25_000);
		await h.stop();
		expect(h.stats.placed).toBeGreaterThanOrEqual(600);
		expect(over).toEqual([]);
	}, 40_000);

	it('shut in a pocket it cannot fly out of, it gets itself out and keeps building', async () => {
		const world = new FakeWorld();
		const body = new FakeBody();
		let shut = true;
		const blocked = async (): Promise<'arrived'> => {
			if (shut) throw Object.assign(new Error('flyTo blocked (wall)'), { name: 'BlockedError', kind: 'wall' });
			return 'arrived';
		};
		body.flyImpl = blocked;
		body.walkImpl = blocked;
		const move = body.move.bind(body);
		body.move = (p) => {
			shut = false;
			move(p);
		};
		const log: Array<Record<string, unknown>> = [];
		const h = startBot(world, join(mkdtempSync(join(tmpdir(), 'town-')), 'Mason.json'), log, false, body);
		await until(() => h.stats.placed >= 30, 25_000);
		await h.stop();
		expect(log.some((e) => e.k === 'unstick')).toBe(true);
		expect(h.stats.placed).toBeGreaterThanOrEqual(30);
		expect(h.file.town!.elements.filter((e) => e.status === 'abandoned')).toEqual([]);
	}, 40_000);

	it('judges every edit again when it happens: a kid block that appears after the plan is never broken', async () => {
		const world = new FakeWorld();
		const statePath = join(mkdtempSync(join(tmpdir(), 'town-')), 'Mason.json');
		const log: Array<Record<string, unknown>> = [];
		const h1 = startBot(world, statePath, log);
		await until(() => (h1.file.town?.elements[0].ops?.length ?? 0) > 0, 20_000);
		await h1.stop();
		const plaza = h1.file.town!.elements[0];
		// The plaza's remaining clears: a kid puts his own block in each of those cells.
		const later = plaza.ops!.slice(plaza.next + 2).filter((o) => o.b === null).slice(0, 15);
		expect(later.length).toBeGreaterThan(5);
		for (const o of later) world.set(o.x, o.y, o.z, 'red_wool');
		const h2 = startBot(world, statePath, log);
		await until(() => h2.file.town?.elements[0].status !== 'building', 20_000);
		await h2.stop();
		expect(h2.file.town!.elements[0].status).toBe('done');
		for (const o of later) expect(world.blockName(world.getBlock(o.x, o.y, o.z))).toBe('red_wool');
	}, 45_000);

	it('with --no-edits it waits: nothing is skipped, abandoned or marked done', async () => {
		const world = new FakeWorld();
		const log: Array<Record<string, unknown>> = [];
		const h = startBot(world, join(mkdtempSync(join(tmpdir(), 'town-')), 'Mason.json'), log, true);
		await until(() => (h.file.town?.elements[0].ops?.length ?? 0) > 0, 20_000);
		await new Promise((r) => setTimeout(r, 1500));
		await h.stop();
		const els = h.file.town!.elements;
		expect(els[0].next).toBe(0);
		expect(els.every((e) => e.status === 'todo' || e.status === 'building')).toBe(true);
		expect(h.stats.placed + h.stats.cleared).toBe(0);
	}, 30_000);

	it('plans and builds on the fake port, owning what it places and clears', async () => {
		const world = new FakeWorld();
		const body = new FakeBody();
		body.world = world;
		body.current = { x: ANCHOR.x + 0.5, y: world.surfaceY(ANCHOR.x, ANCHOR.z) + 1, z: ANCHOR.z + 0.5, yaw: 0, pitch: 0 };
		let t = 1_000_000;
		const log: Array<Record<string, unknown>> = [];
		const h = runTown({
			name: 'Mason', body, world, spawn: SPAWN, noEdits: false, statePath: join(mkdtempSync(join(tmpdir(), 'town-')), 'Mason.json'),
			log: (e) => log.push(e), rng: lcg(3), clock: () => (t += 700), paceMs: 0, known, style: 'plains',
		});
		const until = Date.now() + 20_000;
		while (Date.now() < until && h.stats.placed < 150) await new Promise((r) => setTimeout(r, 50));
		await h.stop();
		expect(log.find((e) => e.k === 'village')).toBeTruthy();
		expect(h.stats.placed).toBeGreaterThanOrEqual(150);
		expect(log.filter((e) => e.k === 'EDITS-HALTED')).toEqual([]);
		// Everything it wrote is recorded as its own (so no bot takes it for a kid's).
		for (const e of log.filter((q) => (q.k === 'place' || q.k === 'clear') && q.ok)) {
			const c = e.cell as { x: number; y: number; z: number };
			expect(h.file.owned[`${c.x},${c.y},${c.z}`]).toBeDefined();
		}
		// The plaza was paved first.
		const plaza = h.file.town!.elements[0];
		expect(plaza.kind).toBe('plaza');
		expect(plaza.status).toBe('done');
	}, 30_000);
});
