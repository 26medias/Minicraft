// Shallow water in estate lots (Julien, 2026-10-05): the lot rule, and the engine's fill before the blasts.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockNames } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import { romanBot } from '../../src/build/bots/roman.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import { element, type Planner } from '../../src/build/planners/planner.js';
import type { Town } from '../../src/build/engine/state.js';
import { lotProblem, Terrain, type LotLimits } from '../../src/build/engine/terrain.js';
import { buildingOps, floorColsOf, waterFillOps } from '../../src/build/engine/ops.js';
import { blueprintOf } from '../../src/build/library/registry.js';
import { STYLE_FAMILIES, type CityStyle } from '../../src/build/library/styles.data.js';
import { ESTATE_LIMITS, placeFacing } from '../../src/build/planners/estate.js';
import { FakeBody, FakeWorld, id, player } from '../fake-port.js';

const known = new Set(blockNames());
const GROUND = 64;

/** Flat grass at y = GROUND; `pond` cells hold `depth` of `liquid` over a lowered ground; writes go to an overlay. */
class Pond extends FakeWorld {
	private readonly cells = new Map<string, number>();
	constructor(private readonly inPond: (x: number, z: number) => boolean, private readonly depth: number, private readonly liquid = 'water') {
		super();
	}
	override getBlock(x: number, y: number, z: number): number {
		const k = `${x},${y},${z}`;
		const o = this.cells.get(k);
		if (o !== undefined) return o;
		return this.generatedBlock(x, y, z);
	}
	override generatedBlock(x: number, y: number, z: number): number {
		if (x < 0 || z < 0 || x >= 512 || z >= 512 || y < 0) return 0;
		if (this.inPond(x, z)) {
			const bottom = GROUND - this.depth;
			if (y <= bottom) return id(y === bottom ? 'dirt' : 'stone');
			return y <= GROUND ? id(this.liquid) : 0;
		}
		if (y === GROUND) return id('grass_block');
		return y < GROUND ? id('stone') : 0;
	}
	override set(x: number, y: number, z: number, b: number | string): void {
		this.cells.set(`${x},${y},${z}`, typeof b === 'string' ? id(b) : b);
	}
}

const style = STYLE_FAMILIES.roman[0] as CityStyle;
const road = { id: 'm', start: { x: 150, z: 250 }, dir: { x: 1, z: 0 }, len: 80, half: 2 };
const villa = blueprintOf('roman_villa', style, 1);
const pl = placeFacing(villa, 'roman_villa', 1, road, 1, 10, GROUND + 1);
const pondIn = (x: number, z: number) => x >= pl.box.x0 + 10 && x <= pl.box.x0 + 20 && z >= pl.box.z0 + 15 && z <= pl.box.z0 + 25;
const terrain = (w: FakeWorld) => new Terrain({ world: w, own: { classify: () => 'natural' } as never, spawn: { x: 0, y: 0, z: 0 }, kids: { near: () => false } as never, avoid: [], kidDist: 3 });

describe('the lot rule', () => {
	const rule = (w: FakeWorld, lim: LotLimits, floorY = GROUND + 1) => lotProblem(terrain(w), villa, { ...pl, floorY }, new Set(), lim);
	it('shallow water (≤ 3) below the floor is allowed for an estate lot', () => {
		expect(rule(new Pond(pondIn, 3), ESTATE_LIMITS)).toBeNull();
	});
	it('but not 4 deep, not lava, not water up to the floor, and never for a bot without the option', () => {
		expect(rule(new Pond(pondIn, 4), ESTATE_LIMITS)).toBe('deep water');
		expect(rule(new Pond(pondIn, 2, 'lava'), ESTATE_LIMITS)).toBe('liquid');
		expect(rule(new Pond(pondIn, 2), ESTATE_LIMITS, GROUND)).toBe('liquid');
		expect(rule(new Pond(pondIn, 1), { ...ESTATE_LIMITS, shallowWater: undefined })).toBe('liquid');
	});
	it('a dry lot is judged as before (a lot cut into the ground still passes without the option)', () => {
		expect(rule(new Pond(() => false, 0), { ...ESTATE_LIMITS, shallowWater: undefined }, GROUND - 2)).toBeNull();
	});
});

describe('the fill', () => {
	it('fills the pond with the foundation before any blast or block, never the cell a kid stands in, and does not wait for him', async () => {
		const world = new Pond(pondIn, 2);
		const pondCells: Array<{ x: number; y: number; z: number }> = [];
		for (let x = pl.box.x0; x <= pl.box.x1; x++) for (let z = pl.box.z0; z <= pl.box.z1; z++) if (pondIn(x, z)) for (let y = GROUND - 1; y <= GROUND; y++) pondCells.push({ x, y, z });
		const kidCell = { x: pl.box.x0 + 15, z: pl.box.z0 + 20 };
		const body = new FakeBody();
		body.world = world;
		body.current = { x: pl.box.x0 - 5.5, y: GROUND + 1, z: pl.box.z0 - 5.5, yaw: 0, pitch: 0 };
		body.list = [player({ id: 1, name: 'Noah', x: kidCell.x + 0.5, y: GROUND, z: kidCell.z + 0.5 })];
		const town: Town = {
			id: 't', style: style.name, status: 'building', t: 0,
			plan: { centre: { x: 190, z: 250 }, plazaY: GROUND + 1, style: style.name, segments: [], buildings: [pl], lamps: [], box: pl.box },
			elements: [element('b0-roman_villa', 'building', 'a Roman villa', { building: pl })],
		};
		const statePath = join(mkdtempSync(join(tmpdir(), 'water-')), 'Caesar.json');
		writeFileSync(statePath, JSON.stringify({ v: 1, town, past: [], owned: {}, pastKinds: [] }));
		const log: Array<Record<string, unknown>> = [];
		let t = 1_000_000;
		const lenientOff: Planner = { ...romanBot.planner(), kidRules: 'strict' };
		const h = runBuildBot({
			def: { ...romanBot, planner: () => lenientOff }, name: 'Caesar', body, world, spawn: { x: 0, y: 0, z: 0 }, noEdits: false, statePath, log: (e) => log.push(e),
			rng: seededRng(1), clock: () => (t += 700), paceMs: 0, known, maxRadius: 150,
			breakMany: async (cells) => {
				for (const c of cells) world.set(c.x, c.y, c.z, 0);
				return cells.map((c) => ({ x: c.x, y: c.y, z: c.z }));
			},
			placeMany: async (cells) => {
				const out = [];
				for (const c of cells) {
					if (world.getBlock(c.x, c.y, c.z) !== (c.expect ?? 0)) continue;
					world.set(c.x, c.y, c.z, c.name);
					out.push(c);
				}
				return out;
			},
		});
		const end = Date.now() + 120_000;
		while (Date.now() < end && !log.some((e) => e.k === 'place-batch')) await new Promise((r) => setTimeout(r, 30));
		await h.stop();
		const firstFill = log.findIndex((e) => e.k === 'water-fill'), firstBuild = log.findIndex((e) => e.k === 'place-batch' || e.k === 'blast');
		expect(firstFill, 'a water fill').toBeGreaterThanOrEqual(0);
		expect(firstBuild, 'then the blasts and the building').toBeGreaterThan(firstFill);
		expect(log.some((e) => e.k === 'water-left'), 'his cell left as water').toBe(true);
		const water = id('water');
		const near = (c: { x: number; z: number }) => Math.abs(c.x - kidCell.x) <= 2 && Math.abs(c.z - kidCell.z) <= 2;
		for (const c of pondCells) {
			const v = world.getBlock(c.x, c.y, c.z);
			if (c.x === kidCell.x && c.z === kidCell.z) expect(v, 'the kid stands there').toBe(water);
			else if (!near(c)) expect(v, `${c.x},${c.y},${c.z} filled`).toBe(id(style.foundation));
		}
	}, 180_000);
});

describe('a coastal building (the port): its front on land, the rest a deck over the water', () => {
	const port = blueprintOf('roman_port', style, 1);
	const pp = placeFacing(port, 'roman_port', 1, road, 1, 10, GROUND + 1);
	// The sea: everything more than 20 back from the road side of the lot, 8 deep.
	const sea = (x: number, z: number) => x >= pp.box.x0 - 5 && x <= pp.box.x1 + 5 && z >= pp.box.z0 + 20 && z <= pp.box.z1 + 5;
	const rule = (w: FakeWorld, kindBp = port, p = pp) => lotProblem(terrain(w), kindBp, p, new Set(), ESTATE_LIMITS);
	it('stands over deep water (8), though no other building may', () => {
		expect(rule(new Pond(sea, 8))).toBeNull();
		const villaHere = placeFacing(villa, 'roman_villa', 1, road, 1, 10, GROUND + 1);
		expect(rule(new Pond(sea, 8), villa, villaHere)).toBe('deep water');
	});
	it('needs the shore: on dry land it does not fit', () => {
		expect(rule(new Pond(() => false, 0))).toBe('not by the water');
	});
	it('never over lava, and never with the water up to its floor', () => {
		expect(rule(new Pond(sea, 8, 'lava'))).toBe('liquid');
		expect(rule(new Pond(sea, 8), port, { ...pp, floorY: GROUND })).toBe('liquid');
	});
	it('its basin is open to the real sea: no glass standing in for water, no floor there', () => {
		for (const st of STYLE_FAMILIES.roman as readonly CityStyle[]) {
			const bp = blueprintOf('roman_port', st, 1);
			expect([...bp.cells.values()], 'no stand-in water block').not.toContain(st.water);
			for (let x = 10; x <= 70; x += 6) for (let z = 14; z <= 53; z += 6) expect(bp.cells.has(`${x},0,${z}`), `${x},0,${z}`).toBe(false);
		}
	});
	it('on a shallow shore, the fill goes under its floor only: the basin keeps its water', () => {
		const shallow = new Pond(sea, 2);
		const fill = waterFillOps(shallow, pp, style.foundation, 3, floorColsOf(port, pp));
		expect(fill.length, 'the shallow water under the quay and the sheds is filled').toBeGreaterThan(0);
		const floor = floorColsOf(port, pp);
		for (const o of fill) expect(floor.has(`${o.x},${o.z}`)).toBe(true);
		const basinCols = [...Array(10).keys()].map((i) => `${pp.box.x0 + 20 + i},${pp.box.z0 + 30}`).filter((k) => !floor.has(k));
		expect(basinCols.length, 'basin columns over the sea').toBeGreaterThan(0);
	});
	it('its ops never place into the water', () => {
		const w = new Pond(sea, 8);
		const ops = buildingOps(w, { classify: () => 'natural' } as never, port, pp, style.foundation, ESTATE_LIMITS.maxFill);
		const into = ops.filter((o) => w.isLiquid(w.getBlock(o.x, o.y, o.z)));
		expect(into).toEqual([]);
		expect(waterFillOps(w, pp, style.foundation, 3)).toEqual([]);
	});
});
