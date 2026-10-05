import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames, worldSpawn } from 'minicraft-bot';
import { Ownership } from '../../src/brain2/ownership.js';
import { drive, Slicer } from '../../src/shared/slice.js';
import { blueprintOf as anyBlueprint, LIBRARY } from '../../src/build/library/registry.js';
const CITY_KINDS = LIBRARY.filter((d) => d.family === 'city').map((d) => d.kind);
import { avenueOps, roadOps, waterTop } from '../../src/build/engine/ops.js';
import { blockBox, cityWishes, citySegments, connectorPath, ONE_PER_CITY, searchCity, segmentCells, segmentPaving } from '../../src/build/planners/city.js';
import { KidMap, Terrain } from '../../src/build/engine/terrain.js';
import type { TownPlan } from '../../src/build/engine/state.js';
import { CITY_STYLES, cityStyleBlocks } from '../../src/build/library/styles.data.js';
import { BLAST_CLEAR, runBuildBot } from '../../src/build/engine/engine.js';
import { cityBot } from '../../src/build/bots/city.js';
const runTown = (o: Omit<Parameters<typeof runBuildBot>[0], 'def'> & { kind?: string }) => runBuildBot({ ...o, def: cityBot });
import { FakeBody, FakeWorld, FAKE_GEN, FAKE_SEED, id, player } from '../fake-port.js';

const known = new Set(blockNames());
const sp = worldSpawn(FAKE_SEED, FAKE_GEN);
const SPAWN = { x: sp.x, y: 0, z: sp.z };
// A spot on the fake world with room for a city (and a lake its avenues bridge).
const ANCHOR = { x: 120, z: 300 };

function lcg(seed: number): () => number {
	let s = seed;
	return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

async function cityOn(world: FakeWorld, own: Ownership): Promise<TownPlan> {
	const ter = new Terrain({ world, own, spawn: SPAWN, kids: new KidMap(world, own, ANCHOR, 220), avoid: [] });
	const r = await drive(searchCity(ter, { anchor: ANCHOR, minR: 20, maxR: 150, step: 10, style: CITY_STYLES[0], rng: lcg(7) }), new Slicer());
	expect(r?.plan, JSON.stringify(r?.counts)).toBeTruthy();
	return r!.plan!;
}

describe('city blueprints', () => {
	it('use real catalog blocks, never a liquid or TNT, and have a walkable entrance', () => {
		for (const s of CITY_STYLES) {
			for (const b of cityStyleBlocks(s)) expect(known.has(b), `${s.name}: ${b}`).toBe(true);
			for (const kind of CITY_KINDS) for (const seed of [1, 2, 3, 4]) {
				const bp = anyBlueprint(kind, s, seed);
				for (const b of bp.cells.values()) {
					expect(known.has(b), `${kind} ${b}`).toBe(true);
					expect(['water', 'lava', 'tnt', 'sand', 'gravel'].includes(b) && kind !== 'park', `${kind} ${b}`).toBe(false);
				}
				if (bp.doorX === null) continue;
				expect(bp.cells.has(`${bp.doorX},1,0`), `${kind} door`).toBe(false);
				expect(bp.cells.has(`${bp.doorX},2,0`), `${kind} door`).toBe(false);
				expect(bp.cells.has(`${bp.doorX},0,-1`), `${kind} path`).toBe(true);
			}
		}
	}, 60_000);

	it('skyscrapers are really tall', () => {
		const tops = [1, 2, 3, 4, 5, 6].map((seed) => anyBlueprint('skyscraper', CITY_STYLES[0], seed).box.y1);
		expect(Math.min(...tops)).toBeGreaterThanOrEqual(32);
	});
});

describe('city plan', () => {
	it('a 4 x 4 city mixes kinds, the tallest in the middle, each landmark at most once', () => {
		for (const seed of [1, 2, 3, 4, 5]) {
			const w = cityWishes(4, lcg(seed));
			const firsts = w.map((x) => x.kinds[0]);
			expect(firsts[0], `seed ${seed}`).toBe('supertall');
			for (const k of ONE_PER_CITY) expect(firsts.filter((x) => x === k).length, `${k} seed ${seed}`).toBeLessThanOrEqual(1);
			expect(new Set(firsts).size, `seed ${seed}`).toBeGreaterThanOrEqual(8);
		}
	});

	it('a road joins a new district to an older one', async () => {
		const world = new FakeWorld();
		const own = new Ownership(world, () => ({}));
		const p = await cityOn(world, own);
		// An older district 30 out to the west.
		const span = p.box.x1 - p.box.x0;
		const old = { x0: p.box.x0 - 30 - span, x1: p.box.x0 - 30, z0: p.box.z0, z1: p.box.z1 };
		const ter = new Terrain({ world, own, spawn: SPAWN, kids: new KidMap(world, own, ANCHOR, 220), avoid: [] });
		const road = connectorPath(p, old, ter, CITY_STYLES[0]);
		expect(road).toBeTruthy();
		const inBox = (b: typeof old, c: { x: number; z: number }) => c.x >= b.x0 && c.x <= b.x1 && c.z >= b.z0 && c.z <= b.z1;
		expect(road!.some((c) => inBox(old, c))).toBe(true);
		expect(road!.some((c) => inBox(p.box, c))).toBe(true);
		// Over water it is a bridge: one deck block above the water, nothing into it.
		for (const op of roadOps(world, own, road!, 'gray_concrete')) {
			expect(world.isLiquid(world.getBlock(op.x, op.y, op.z)), `${op.x},${op.y},${op.z}`).toBe(false);
			const wt = waterTop(world, op.x, op.z);
			if (wt !== null) expect(op.y).toBe(wt + 1);
		}
	}, 60_000);

	it('a grid of avenues, buildings inside their blocks, all at the city level', async () => {
		const world = new FakeWorld();
		const own = new Ownership(world, () => ({}));
		const p = await cityOn(world, own);
		expect(p.grid).toBeTruthy();
		expect(p.buildings.length).toBeGreaterThanOrEqual(3);
		expect(p.buildings.some((b) => ['skyscraper', 'supertall', 'round_tower', 'hotel'].includes(b.kind)), p.buildings.map((b) => b.kind).join()).toBe(true);
		const road = new Set(citySegments(p.grid!).flatMap(segmentCells).map((c) => `${c.x},${c.z}`));
		for (const b of p.buildings) {
			expect(b.floorY).toBe(p.plazaY);
			for (let x = b.box.x0; x <= b.box.x1; x++) for (let z = b.box.z0; z <= b.box.z1; z++) expect(road.has(`${x},${z}`), `${b.kind} on an avenue`).toBe(false);
		}
		// Each building is inside one block.
		for (const b of p.buildings) {
			let inside = 0;
			for (let bi = 0; bi < p.grid!.n; bi++) for (let bj = 0; bj < p.grid!.n; bj++) {
				const k = blockBox(p.grid!, bi, bj);
				if (b.box.x0 >= k.x0 && b.box.x1 <= k.x1 && b.box.z0 >= k.z0 && b.box.z1 <= k.z1) inside++;
			}
			expect(inside, b.kind).toBe(1);
		}
	}, 60_000);

	it('avenue edits never touch water or a cell that is not natural, and bridges have nothing under them', async () => {
		const world = new FakeWorld();
		const own = new Ownership(world, () => ({}));
		const p = await cityOn(world, own);
		const style = CITY_STYLES[0];
		let bridges = 0;
		for (const s of p.segments) {
			const cells = segmentPaving(s, p.grid!, style);
			const ops = avenueOps(world, own, cells, p.plazaY, style.foundation);
			for (const o of ops) {
				const v = world.getBlock(o.x, o.y, o.z);
				if (o.b === null) {
					expect(world.isLiquid(v), `clear of water at ${o.x},${o.y},${o.z}`).toBe(false);
					expect(own.classify(o.x, o.y, o.z)).toBe('natural');
				}
				if (waterTop(world, o.x, o.z) !== null) {
					bridges++;
					expect(o.y, 'only the deck over water').toBe(p.plazaY);
				}
			}
		}
		expect(bridges).toBeGreaterThan(0);
	}, 60_000);
});

/** BotClient.breakMany on the fake world: every cell still holding `expect` becomes air. */
function fakeBreakMany(world: FakeWorld, calls: Array<Array<{ x: number; y: number; z: number }>>) {
	return async (cells: ReadonlyArray<{ x: number; y: number; z: number; expect?: number }>) => {
		const out = cells.filter((c) => c.expect === undefined || world.getBlock(c.x, c.y, c.z) === c.expect).map((c) => ({ x: c.x, y: c.y, z: c.z }));
		for (const c of out) world.set(c.x, c.y, c.z, 0);
		calls.push(out);
		return out;
	};
}

function startCity(world: FakeWorld, body: FakeBody, log: Array<Record<string, unknown>>, calls: Array<Array<{ x: number; y: number; z: number }>>, statePath = join(mkdtempSync(join(tmpdir(), 'city-')), 'Mayor.json'), step = 700) {
	body.world = world;
	body.current = { x: ANCHOR.x + 0.5, y: world.surfaceY(ANCHOR.x, ANCHOR.z) + 1, z: ANCHOR.z + 0.5, yaw: 0, pitch: 0 };
	let t = 1_000_000;
	return runTown({
		name: 'Mayor', body, world, spawn: SPAWN, noEdits: false, statePath, log: (e) => log.push(e), rng: lcg(3), clock: () => (t += step), paceMs: 0,
		known, kind: 'city', style: 'glass city', maxRadius: 150, breakMany: fakeBreakMany(world, calls),
	});
}
const waitFor = async (ok: () => boolean, ms: number) => {
	const end = Date.now() + ms;
	while (Date.now() < end && !ok()) await new Promise((r) => setTimeout(r, 50));
};

describe('city bot', () => {
	it("flattens with blasts: never water, never Noah's real build (25+ blocks), but his few stray blocks may go", async () => {
		const world = new FakeWorld();
		const body = new FakeBody();
		const log: Array<Record<string, unknown>> = [];
		const calls: Array<Array<{ x: number; y: number; z: number }>> = [];
		const statePath = join(mkdtempSync(join(tmpdir(), 'city-')), 'Mayor.json');
		const h1 = startCity(world, body, log, calls, statePath);
		await waitFor(() => (h1.file.town?.elements.find((e) => (e.blast?.length ?? 0) > 200) !== undefined), 40_000);
		await h1.stop();
		const el = h1.file.town!.elements.find((e) => (e.blast?.length ?? 0) > 200)!;
		// Noah's build: every cell still to be blasted within 3 of one of them (a solid lump of 25+).
		const q0 = el.blast![Math.floor(el.blast!.length / 2)];
		const build = el.blast!.filter((q) => Math.max(Math.abs(q.x - q0.x), Math.abs(q.y - q0.y), Math.abs(q.z - q0.z)) <= 2);
		expect(build.length).toBeGreaterThanOrEqual(25);
		for (const q of build) world.set(q.x, q.y, q.z, 'red_wool');
		// And three stray blocks of his, far from the lump and from each other.
		const far = (q: { x: number; y: number; z: number }) => Math.max(Math.abs(q.x - q0.x), Math.abs(q.z - q0.z)) > 8;
		const strays: Array<{ x: number; y: number; z: number }> = [];
		for (const q of el.blast!) if (far(q) && strays.every((p) => Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y), Math.abs(p.z - q.z)) > 4) && strays.length < 3) strays.push(q);
		for (const q of strays) world.set(q.x, q.y, q.z, 'yellow_wool');
		// Water where the blasts will come (as a lake's edge would be).
		const taken = new Set([...build, ...strays].map((q) => `${q.x},${q.y},${q.z}`));
		for (const q of el.blast!.filter((c) => !taken.has(`${c.x},${c.y},${c.z}`)).slice(-3)) world.setNatural(q.x, q.y, q.z, 'water');
		const water = el.blast!.filter((q) => world.isLiquid(world.getBlock(q.x, q.y, q.z)));
		expect(water.length).toBeGreaterThan(0);
		const h2 = startCity(world, new FakeBody(), log, calls, statePath);
		await waitFor(() => !h2.file.town!.elements.some((e) => e.id === el.id && (e.blast?.length ?? 0) > 0), 40_000);
		// The next piece of the city starts by looking for his builds.
		await waitFor(() => log.some((e) => e.k === 'kid-build'), 40_000);
		await h2.stop();
		expect(log.some((e) => e.k === 'blast')).toBe(true);
		for (const q of build) expect(world.blockName(world.getBlock(q.x, q.y, q.z)), 'his build').toBe('red_wool');
		expect(strays.filter((q) => world.getBlock(q.x, q.y, q.z) === 0).length, 'his stray blocks').toBe(strays.length);
		for (const q of water) expect(world.isLiquid(world.getBlock(q.x, q.y, q.z))).toBe(true);
		expect(log.filter((e) => e.k === 'EDITS-HALTED')).toEqual([]);
		// His build is joined to the city by a path.
		expect(log.some((e) => e.k === 'kid-build')).toBe(true);
	}, 90_000);

	it("paves a path from the nearest avenue to Noah's build beside the city", async () => {
		const world = new FakeWorld();
		const log: Array<Record<string, unknown>> = [];
		const calls: Array<Array<{ x: number; y: number; z: number }>> = [];
		const statePath = join(mkdtempSync(join(tmpdir(), 'city-')), 'Mayor.json');
		const h1 = startCity(world, new FakeBody(), log, calls, statePath);
		await waitFor(() => !!h1.file.town, 40_000);
		await h1.stop();
		const p = h1.file.town!.plan;
		// A 3 x 3 x 4 tower of his (36 blocks), 8 out from the city's box on dry ground.
		let tower: { x: number; z: number } | null = null;
		for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
			const c = dx === 0 ? { x: Math.round((p.box.x0 + p.box.x1) / 2), z: dz < 0 ? p.box.z0 - 9 : p.box.z1 + 9 } : { x: dx < 0 ? p.box.x0 - 9 : p.box.x1 + 9, z: Math.round((p.box.z0 + p.box.z1) / 2) };
			let dry = true;
			for (let x = c.x - 3; x <= c.x + 3; x++) for (let z = c.z - 3; z <= c.z + 3; z++) {
				const g = world.surfaceY(x, z);
				if (world.isLiquid(world.getBlock(x, g, z)) || world.isLiquid(world.getBlock(x, g + 1, z))) dry = false;
			}
			if (dry) {
				tower = c;
				break;
			}
		}
		expect(tower).toBeTruthy();
		const g = world.surfaceY(tower!.x, tower!.z);
		for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) for (let y = 1; y <= 4; y++) world.set(tower!.x + x, g + y, tower!.z + z, 'red_wool');
		const h2 = startCity(world, new FakeBody(), log, calls, statePath);
		await waitFor(() => h2.file.town!.elements.some((e) => e.kind === 'link' && e.status === 'done'), 60_000);
		await h2.stop();
		const link = h2.file.town!.elements.find((e) => e.kind === 'link');
		expect(link, JSON.stringify(log.filter((e) => e.k === 'kid-build'))).toBeTruthy();
		expect(link!.status).toBe('done');
		// It starts 2 from his tower and ends beside an avenue; his tower is untouched.
		const first = link!.cols![0];
		expect(Math.max(Math.abs(first.x - tower!.x), Math.abs(first.z - tower!.z))).toBeLessThanOrEqual(4);
		for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) for (let y = 1; y <= 4; y++) expect(world.blockName(world.getBlock(tower!.x + x, g + y, tower!.z + z))).toBe('red_wool');
	}, 120_000);

	// The review's race: builds are looked at once a minute; a lump that reaches 25 blocks between two looks must
	// still never be blasted. Red without the look after each player edit and after each fuse.
	it("a lump of Noah's that reaches 25 blocks between two looks is never blasted", async () => {
		const world = new FakeWorld();
		const log: Array<Record<string, unknown>> = [];
		const calls: Array<Array<{ x: number; y: number; z: number }>> = [];
		const statePath = join(mkdtempSync(join(tmpdir(), 'city-')), 'Mayor.json');
		const h1 = startCity(world, new FakeBody(), log, calls, statePath);
		const big = () => h1.file.town?.elements.find((e) => (e.blast?.length ?? 0) > 520);
		await waitFor(() => big() !== undefined, 120_000);
		await h1.stop();
		const el = big()!;
		// 24 blocks of his among the cells after the first blast (not a build yet), and the cell for his 25th.
		const tail = el.blast!.slice(420);
		const q0 = tail[Math.floor(tail.length / 2)];
		const lump = tail.filter((q) => Math.max(Math.abs(q.x - q0.x), Math.abs(q.y - q0.y), Math.abs(q.z - q0.z)) <= 2).slice(0, 25);
		expect(lump.length).toBe(25);
		for (const q of lump.slice(0, 24)) world.set(q.x, q.y, q.z, 'red_wool');
		// A slow clock: the once-a-minute look never comes round on its own during this test.
		const body = new FakeBody();
		const h2 = startCity(world, body, log, calls, statePath, 5);
		const before = log.filter((e) => e.k === 'blast').length;
		await waitFor(() => log.filter((e) => e.k === 'blast').length > before, 30_000);
		// Between two blasts, he places his 25th block (and walks away: nobody is in the player list).
		body.kidEdit(world, player({ id: 1, name: 'Noah' }), lump[24], id('red_wool'));
		await waitFor(() => !h2.file.town!.elements.some((e) => e.id === el.id && (e.blast?.length ?? 0) > 0), 60_000);
		await h2.stop();
		for (const q of lump) expect(world.blockName(world.getBlock(q.x, q.y, q.z)), `${q.x},${q.y},${q.z}`).toBe('red_wool');
	}, 240_000);

	it('never blasts with a player close by', async () => {
		const world = new FakeWorld();
		const body = new FakeBody();
		const log: Array<Record<string, unknown>> = [];
		const calls: Array<Array<{ x: number; y: number; z: number }>> = [];
		const h = startCity(world, body, log, calls);
		await waitFor(() => (h.file.town?.elements.some((e) => (e.blast?.length ?? 0) > 0) ?? false), 40_000);
		// Noah stands in the middle of what is about to be blasted.
		const el = h.file.town!.elements.find((e) => (e.blast?.length ?? 0) > 0)!;
		const q = el.blast![0];
		body.list = [player({ id: 1, name: 'Noah', x: q.x + 0.5, y: q.y + 1, z: q.z + 0.5 })];
		const before = calls.length;
		await new Promise((r) => setTimeout(r, 2500));
		await h.stop();
		const near = calls.slice(before).flat().filter((c) => Math.hypot(c.x + 0.5 - (q.x + 0.5), c.z + 0.5 - (q.z + 0.5)) < BLAST_CLEAR);
		expect(near).toEqual([]);
	}, 60_000);

	it('lays an avenue then builds, on the fake port', async () => {
		const world = new FakeWorld();
		const body = new FakeBody();
		body.world = world;
		body.current = { x: ANCHOR.x + 0.5, y: world.surfaceY(ANCHOR.x, ANCHOR.z) + 1, z: ANCHOR.z + 0.5, yaw: 0, pitch: 0 };
		let t = 1_000_000;
		const log: Array<Record<string, unknown>> = [];
		const h = runTown({
			name: 'Mayor', body, world, spawn: SPAWN, noEdits: false, statePath: join(mkdtempSync(join(tmpdir(), 'city-')), 'Mayor.json'),
			log: (e) => log.push(e), rng: lcg(3), clock: () => (t += 700), paceMs: 0, known, kind: 'city', style: 'glass city', maxRadius: 150,
		});
		const end = Date.now() + 40_000;
		while (Date.now() < end && !(h.file.town?.elements.some((e) => e.kind === 'building' && e.placed > 50))) await new Promise((r) => setTimeout(r, 50));
		await h.stop();
		const els = h.file.town!.elements;
		expect(els[0].kind).toBe('street');
		// The first building is the one nearest the middle.
		const c = h.file.town!.plan.centre;
		const dist = (b: { box: { x0: number; x1: number; z0: number; z1: number } }) => Math.hypot((b.box.x0 + b.box.x1) / 2 - c.x, (b.box.z0 + b.box.z1) / 2 - c.z);
		const first = els.find((e) => e.kind === 'building')!.building!;
		expect(dist(first)).toBe(Math.min(...h.file.town!.plan.buildings.map(dist)));
		expect(els.some((e) => e.kind === 'building' && e.placed > 50)).toBe(true);
		expect(log.filter((e) => e.k === 'EDITS-HALTED')).toEqual([]);
	}, 60_000);
});
