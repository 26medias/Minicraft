import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames, worldSpawn } from 'minicraft-bot';
import { Ownership } from '../../src/brain2/ownership.js';
import { drive, Slicer } from '../../src/shared/slice.js';
import { anyBlueprint, CITY_KINDS } from '../../src/town/city-blueprints.js';
import { avenueOps, blockBox, citySegments, searchCity, segmentCells, segmentPaving, waterTop } from '../../src/town/city-plan.js';
import { KidMap, Terrain, type TownPlan } from '../../src/town/plan.js';
import { CITY_STYLES, cityStyleBlocks } from '../../src/town/styles.data.js';
import { runTown } from '../../src/town/town.js';
import { FakeBody, FakeWorld, FAKE_GEN, FAKE_SEED } from '../fake-port.js';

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
	});

	it('skyscrapers are really tall', () => {
		const tops = [1, 2, 3, 4, 5, 6].map((seed) => anyBlueprint('skyscraper', CITY_STYLES[0], seed).box.y1);
		expect(Math.min(...tops)).toBeGreaterThanOrEqual(32);
	});
});

describe('city plan', () => {
	it('a grid of avenues, buildings inside their blocks, all at the city level', async () => {
		const world = new FakeWorld();
		const own = new Ownership(world, () => ({}));
		const p = await cityOn(world, own);
		expect(p.grid).toBeTruthy();
		expect(p.buildings.length).toBeGreaterThanOrEqual(3);
		expect(p.buildings.some((b) => b.kind === 'skyscraper')).toBe(true);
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
	});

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
	});
});

describe('city bot', () => {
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
		expect(els.find((e) => e.kind === 'building')!.building!.kind).toBe('skyscraper');
		expect(els.some((e) => e.kind === 'building' && e.placed > 50)).toBe(true);
		expect(log.filter((e) => e.k === 'EDITS-HALTED')).toEqual([]);
	}, 60_000);
});
