// Real water in the library (Julien, 2026-10-05): every blueprint's water is walled in, and the engine checks it again.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import { townBot } from '../../src/build/bots/town.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import type { Town } from '../../src/build/engine/state.js';
import { element } from '../../src/build/planners/planner.js';
import { FakeBody, player } from '../fake-port.js';
import { buildingOps, contained, LIQUID_NAMES } from '../../src/build/engine/ops.js';
import { placeFacing } from '../../src/build/planners/estate.js';
import { blueprintOf, LIBRARY } from '../../src/build/library/registry.js';
import { STYLE_FAMILIES, type TownStyle } from '../../src/build/library/styles.data.js';
import { FakeWorld, id } from '../fake-port.js';
void FakeBody;

describe('the library', () => {
	it('every water cell of every building, in every style, is walled in: its four sides and the cell below are blocks or water of the blueprint', () => {
		let pools = 0;
		for (const d of LIBRARY) for (const s of STYLE_FAMILIES[d.family]) for (const seed of [1, 2, 3]) {
			const bp = blueprintOf(d.kind, s, seed);
			for (const [k, b] of bp.cells) {
				expect(b, `${d.kind} ${k}: no lava`).not.toBe('lava');
				if (!LIQUID_NAMES.has(b)) continue;
				pools++;
				const [x, y, z] = k.split(',').map(Number);
				for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(bp.cells.has(`${x + dx},${y},${z + dz}`), `${d.kind} (${s.name}) water at ${k} leaks to ${x + dx},${y},${z + dz}`).toBe(true);
				// The floor layer stands on the ground (the engine lays a foundation under water there); higher up, on the blueprint.
				if (y > 0) expect(bp.cells.has(`${x},${y - 1},${z}`), `${d.kind} (${s.name}) water at ${k} has nothing under it`).toBe(true);
			}
		}
		expect(pools, 'the library does hold real water now').toBeGreaterThan(0);
	}, 120_000);
	it('no style holds a glass or ice stand-in for water', () => {
		for (const fam of Object.values(STYLE_FAMILIES)) for (const s of fam) expect((s as { water?: string }).water ?? 'water', s.name).toBe('water');
	});
});

describe('contained', () => {
	class Box extends FakeWorld {
		private readonly cells = new Map<string, number>();
		override getBlock(x: number, y: number, z: number): number {
			return this.cells.get(`${x},${y},${z}`) ?? 0;
		}
		override set(x: number, y: number, z: number, b: number | string): void {
			this.cells.set(`${x},${y},${z}`, typeof b === 'string' ? id(b) : b);
		}
	}
	it('water stays where every side and the cell below are a block or water; else it would spread', () => {
		const w = new Box();
		w.set(5, 9, 5, 'stone');
		for (const [x, z] of [[4, 5], [6, 5], [5, 4]]) w.set(x, 10, z, 'stone');
		expect(contained(w, 5, 10, 5), 'one side open').toBe(false);
		w.set(5, 10, 6, 'water');
		expect(contained(w, 5, 10, 5), 'the open side is water').toBe(true);
		expect(contained(w, 5, 11, 5), 'nothing around, up there').toBe(false);
		const w2 = new Box();
		for (const [x, z] of [[4, 5], [6, 5], [5, 4], [5, 6]]) w2.set(x, 10, z, 'stone');
		expect(contained(w2, 5, 10, 5), 'nothing below').toBe(false);
		expect(contained(w2, 5, 10, 5, new Set(['5,9,5'])), 'a block placed below in the same batch').toBe(true);
	});
});

describe('a well on a dip: the ops', () => {
	it('lay a foundation under its water, place the water last, and every water cell is walled in (with the rest of its pool) when its turn comes', () => {
		// Flat ground at 61, the well's floor at 64: the water would sit over a 2-high cavity without a foundation.
		class Dip extends FakeWorld {
			private readonly cells = new Map<string, number>();
			override getBlock(x: number, y: number, z: number): number {
				return this.cells.get(`${x},${y},${z}`) ?? (y <= 61 && y >= 0 ? id(y === 61 ? 'grass_block' : 'stone') : 0);
			}
			override generatedBlock(_x: number, y: number, _z: number): number {
				return y <= 61 && y >= 0 ? id(y === 61 ? 'grass_block' : 'stone') : 0;
			}
			override set(x: number, y: number, z: number, b: number | string): void {
				this.cells.set(`${x},${y},${z}`, typeof b === 'string' ? id(b) : b);
			}
		}
		const world = new Dip();
		const style = STYLE_FAMILIES.village[0] as TownStyle;
		const bp = blueprintOf('well', style, 1);
		const p = placeFacing(bp, 'well', 1, { id: 'm', start: { x: 100, z: 100 }, dir: { x: 1, z: 0 }, len: 40, half: 1 }, 1, 5, 64);
		const ops = buildingOps(world, { classify: () => 'natural' } as never, bp, p, style.foundation, 6);
		const firstWater = ops.findIndex((o) => o.b !== null && LIQUID_NAMES.has(o.b));
		expect(firstWater, 'the well has water').toBeGreaterThanOrEqual(0);
		expect(ops.slice(firstWater).every((o) => o.b !== null && LIQUID_NAMES.has(o.b)), 'water last').toBe(true);
		// The rest of the pool counts (as the engine judges it): the basin as a whole must be walled in.
		const pool = new Set(ops.slice(firstWater).map((o) => `${o.x},${o.y},${o.z}`));
		for (const o of ops) {
			if (o.b === null) world.set(o.x, o.y, o.z, 0);
			else {
				if (LIQUID_NAMES.has(o.b)) expect(contained(world, o.x, o.y, o.z, pool), `water at ${o.x},${o.y},${o.z} walled in at its turn`).toBe(true);
				world.set(o.x, o.y, o.z, o.b);
			}
		}
	});
});

describe('the engine fills a well with real water', () => {
	for (const fast of [false, true]) it(fast ? 'in placeMany batches' : 'block by block (the Village bots)', async () => {
		class Flat extends FakeWorld {
			private readonly cells = new Map<string, number>();
			override getBlock(x: number, y: number, z: number): number {
				return this.cells.get(`${x},${y},${z}`) ?? this.generatedBlock(x, y, z);
			}
			override generatedBlock(_x: number, y: number, _z: number): number {
				return y === 64 ? id('grass_block') : y < 64 && y >= 0 ? id('stone') : 0;
			}
			override set(x: number, y: number, z: number, b: number | string): void {
				this.cells.set(`${x},${y},${z}`, typeof b === 'string' ? id(b) : b);
			}
		}
		const world = new Flat();
		const style = STYLE_FAMILIES.village[0] as TownStyle;
		const bp = blueprintOf('well', style, 1);
		const pl = placeFacing(bp, 'well', 1, { id: 'm', start: { x: 200, z: 200 }, dir: { x: 1, z: 0 }, len: 40, half: 1 }, 1, 5, 65);
		const body = new FakeBody();
		body.world = world;
		body.current = { x: pl.box.x0 - 3.5, y: 65, z: pl.box.z0 - 3.5, yaw: 0, pitch: 0 };
		body.list = [player({ id: 1, name: 'Noah', x: 20.5, y: 65, z: 20.5 })];
		const town: Town = {
			id: 't', style: style.name, status: 'building', t: 0,
			plan: { centre: { x: 220, z: 200 }, plazaY: 65, style: style.name, segments: [], buildings: [pl], lamps: [], box: pl.box },
			elements: [element('b0-well', 'building', 'the well', { building: pl })],
		};
		const statePath = join(mkdtempSync(join(tmpdir(), 'well-')), 'Mason.json');
		writeFileSync(statePath, JSON.stringify({ v: 1, town, past: [], owned: {}, pastKinds: [] }));
		let t = 1_000_000;
		const h = runBuildBot({
			def: fast ? { ...townBot, fastBuild: true } : townBot, name: 'Mason', body, world, spawn: { x: 0, y: 0, z: 0 }, noEdits: false, statePath, log: () => undefined,
			rng: seededRng(1), clock: () => (t += 700), paceMs: 0, known: new Set(blockNames()),
			placeMany: fast ? async (cells) => {
				for (const c of cells) world.set(c.x, c.y, c.z, c.name);
				return [...cells];
			} : undefined,
		});
		const end = Date.now() + 120_000;
		while (Date.now() < end && h.file.town!.elements[0].status !== 'done') await new Promise((r) => setTimeout(r, 30));
		await h.stop();
		expect(h.file.town!.elements[0].status).toBe('done');
		const water = [...bp.cells.entries()].filter(([, b]) => b === 'water').length;
		let wet = 0;
		for (let x = pl.box.x0; x <= pl.box.x1; x++) for (let z = pl.box.z0; z <= pl.box.z1; z++) if (world.getBlock(x, 65, z) === id('water')) wet++;
		expect(water).toBeGreaterThan(0);
		expect(wet, 'every water cell of the well is real water').toBe(water);
	}, 150_000);
});
