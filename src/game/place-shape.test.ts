// Right click with a placing shape: one batch, one count per cell, the cells it may not fill, and the ghost's cells equal the placed cells.
import { describe, it, expect } from 'vitest';
import { makeLoop } from './test-loop';
import { BLOCK_BY_NAME, AIR } from '../data/blocks.data';
import { SHAPES } from '../data/build-shapes.data';
import { BuildTool } from './build-tool';
import { tryPlaceShape } from './place-shape';
import { emptyStats } from './stats';
import type { VoxelHit } from '../engine/input/raycast';

const stone = BLOCK_BY_NAME['stone'].id;
const NORTH = 0;

/** The makeLoop fixture has only chunk (16,16) as air, at x,z 256..271; the floor is the world's edge, so a hit on a stone slab is built first. */
function setup(research: string[] = ['shape_2x4', 'shape_4x4', 'shape_4x10', 'shape_10x10']) {
	const h = makeLoop({ seed: 3 });
	h.player.position = [0.5, 250, 0.5];
	const x0 = 22 * 16, z0 = 12 * 16, y = 120;
	for (let x = x0 - 8; x < x0 + 18; x++) for (let z = z0 - 8; z < z0 + 18; z++) {
		for (let yy = y - 2; yy <= y + 6; yy++) h.world.setBlock(x, yy, z, AIR);
		h.world.setBlock(x, y, z, stone);
	}
	const own = new Set(research);
	const tool = new BuildTool(() => own);
	const hit: VoxelHit = { x: x0, y, z: z0 + 4, face: 'py' } as VoxelHit; // anchor = the cell above it
	const player = h.player as unknown as { hotbar: number[]; selected: number; inventory: Record<string, number> };
	player.hotbar = [stone];
	player.selected = 0;
	return { h, tool, hit, player, y, x0, z0 };
}
const pick = (tool: BuildTool, id: string) => { for (let i = 0; i < SHAPES.length && tool.shape().id !== id; i++) tool.cycle(); };
const args = (s: ReturnType<typeof setup>) => ({ loop: s.h.loop, player: s.h.player, tool: s.tool, hit: s.hit, mustMine: true, lampColor: '#fff', yaw: NORTH });

describe('tryPlaceShape', () => {
	it('places the 4x4 as 16 cells on one level, spends 16 and writes only the shape', () => {
		const s = setup();
		pick(s.tool, '4x4');
		s.player.inventory = { stone: 30 };
		const out = tryPlaceShape(args(s));
		expect(out).toMatchObject({ ok: true, placed: 16 });
		expect(s.player.inventory['stone']).toBe(14);
		let n = 0;
		for (let x = s.x0 - 8; x < s.x0 + 18; x++) for (let z = s.z0 - 8; z < s.z0 + 18; z++) if (s.h.world.getBlock(x, s.y + 1, z) === stone) n++;
		expect(n).toBe(16);
	});

	it('with 5 blocks held a 4x4 fills the 5 nearest cells and leaves 0', () => {
		const s = setup();
		pick(s.tool, '4x4');
		s.player.inventory = { stone: 5 };
		const out = tryPlaceShape(args(s));
		expect(out).toMatchObject({ ok: true, placed: 5 });
		expect(s.player.inventory['stone']).toBe(0);
		expect(s.h.world.getBlock(s.hit.x, s.y + 1, s.hit.z)).toBe(stone); // the anchor cell is the nearest
	});

	it('with none held it is refused as no-count and writes nothing', () => {
		const s = setup();
		pick(s.tool, '2x4');
		s.player.inventory = { stone: 0 };
		expect(tryPlaceShape(args(s))).toMatchObject({ ok: false, reason: 'no-count' });
		expect(s.h.world.getBlock(s.hit.x, s.y + 1, s.hit.z)).toBe(AIR);
	});

	it('skips solid cells and cells in the player, and is blocked when nothing is left', () => {
		const s = setup();
		pick(s.tool, '2x4');
		s.player.inventory = { stone: 50 };
		s.h.world.setBlock(s.hit.x, s.y + 1, s.hit.z, stone); // the anchor is taken
		const out = tryPlaceShape(args(s));
		expect(out.ok).toBe(true);
		expect(out.placed).toBe(7);
		// the player stands in the next shape: all its cells are in his box or solid
		const t = setup();
		pick(t.tool, '2x4');
		t.player.inventory = { stone: 50 };
		(t.h.player as unknown as { position: number[] }).position = [t.hit.x + 0.5, t.y + 1, t.hit.z + 0.5];
		const near = tryPlaceShape(args(t));
		expect(near.placed).toBeLessThan(8); // at least his own cell is skipped
		expect(t.h.world.getBlock(t.hit.x, t.y + 1, t.hit.z)).toBe(AIR);
	});

	it('the ghost cells are the cells that the click then writes', () => {
		const s = setup();
		pick(s.tool, '4x10');
		s.player.inventory = { stone: 99 };
		const { cells, anchor } = s.tool.cells(s.hit, NORTH);
		const ghost = s.h.loop.shapeFillable(cells, anchor, stone, 99).map((c) => `${c.x},${c.y},${c.z}`).sort();
		const out = tryPlaceShape(args(s));
		expect(out.placed).toBe(40);
		const written: string[] = [];
		for (const c of cells) if (s.h.world.getBlock(c.x, c.y, c.z) === stone) written.push(`${c.x},${c.y},${c.z}`);
		expect(written.sort()).toEqual(ghost);
	});

	it('a free block (no count in this world) is never limited by a count', () => {
		const s = setup();
		pick(s.tool, '10x10');
		s.player.inventory = {};
		const out = tryPlaceShape({ ...args(s), mustMine: false });
		expect(out).toMatchObject({ ok: true, placed: 100 });
	});
});

describe('tryPlaceShape counts the cells in stats.placed (earn plan 6, Task 2)', () => {
	const withStats = (s: ReturnType<typeof setup>) => { (s.h.player as unknown as { stats?: unknown }).stats = emptyStats(); };
	const placedOf = (s: ReturnType<typeof setup>) => (s.h.player as unknown as { stats?: { placed?: number } }).stats?.placed;
	it('a shape that writes 6 cells bumps placed by 6 (not by 1)', () => {
		// Catches: a shape counted as one place.
		const s = setup();
		withStats(s);
		pick(s.tool, '4x4');
		s.player.inventory = { stone: 6 };
		expect(tryPlaceShape(args(s))).toMatchObject({ ok: true, placed: 6 });
		expect(placedOf(s)).toBe(6);
	});
	it('a full shape counts every cell, and a second one adds to it', () => {
		const s = setup();
		withStats(s);
		pick(s.tool, '2x4');
		s.player.inventory = { stone: 50 };
		expect(tryPlaceShape(args(s))).toMatchObject({ placed: 8 });
		expect(placedOf(s)).toBe(8);
		s.hit.z += 8; // another place on the slab, clear of the first shape
		expect(tryPlaceShape(args(s)).ok).toBe(true);
		expect(placedOf(s)).toBe(16);
	});
	it('a refused shape (no count, or nothing to fill) counts 0', () => {
		const s = setup();
		withStats(s);
		pick(s.tool, '2x4');
		s.player.inventory = { stone: 0 };
		expect(tryPlaceShape(args(s))).toMatchObject({ ok: false, reason: 'no-count' });
		expect(placedOf(s)).toBe(0);
	});
	it('a shape with no stats adds no stats key (Review Focus 7)', () => {
		const s = setup();
		pick(s.tool, '2x4');
		s.player.inventory = { stone: 50 };
		expect(tryPlaceShape(args(s)).ok).toBe(true);
		expect((s.h.player as unknown as { stats?: unknown }).stats).toBeUndefined();
	});
});

// ---- what a right click writes besides the cells: the seam, kingdoms, lamps, facing, saving, lanes, the ghost ----
import * as THREE from 'three';
import { LightRegistry } from '../engine/render/light-registry';
import { KingdomStore } from '../net/kingdoms';
import { facingFromYaw, variantId } from '../mods/variants';
import type { FaceHighlight } from '../engine/render/face-highlight';

type Cell = { x: number; y: number; z: number };
const ALL = ['shape_2x4', 'shape_4x4', 'shape_4x10', 'shape_10x10'];

/** A flat stone slab 24 x 24 around (x0, z0) at level y, air above it. x0 may be 0: the slab then crosses the seam. */
function slab(x0: number, z0: number, y: number, o: { lights?: boolean; highlight?: FaceHighlight | null } = {}) {
	const lights = o.lights ? new LightRegistry(new THREE.Scene()) : null;
	const h = makeLoop({ seed: 3, lights, highlight: o.highlight ?? null });
	h.player.position = [0.5, 250, 0.5];
	for (let dx = -12; dx < 12; dx++) for (let dz = -12; dz < 12; dz++) {
		const x = h.world.canonX(x0 + dx), z = z0 + dz;
		for (let yy = y - 2; yy <= y + 12; yy++) h.world.setBlock(x, yy, z, AIR);
		h.world.setBlock(x, y, z, stone);
	}
	const research = new Set(ALL);
	const tool = new BuildTool(() => research);
	const hit = { x: x0, y, z: z0, face: 'py' } as VoxelHit;
	const player = h.player as unknown as { hotbar: number[]; selected: number; inventory: Record<string, number> };
	player.hotbar = [stone];
	player.selected = 0;
	player.inventory = { stone: 500 };
	return { h, tool, hit, player, lights, y, x0, z0 };
}
type Slab = ReturnType<typeof slab>;
const go = (s: Slab, extra: Record<string, unknown> = {}) => tryPlaceShape({ loop: s.h.loop, player: s.h.player, tool: s.tool, hit: s.hit, mustMine: true, lampColor: '#00ff00', yaw: NORTH, ...extra });
const levelCells = (s: Slab, id: number, level = s.y + 1): Cell[] => {
	const out: Cell[] = [];
	for (let dx = -12; dx < 12; dx++) for (let dz = -12; dz < 12; dz++) {
		const x = s.h.world.canonX(s.x0 + dx), z = s.z0 + dz;
		if (s.h.world.getBlock(x, level, z) === id) out.push({ x, y: level, z });
	}
	return out;
};

describe('tryPlaceShape across the world seam (x 511 -> 0)', () => {
	it('a 10x10 over the seam writes 100 cells, on both sides of it', () => {
		const s = slab(0, 200, 100);
		pick(s.tool, '10x10');
		expect(go(s)).toMatchObject({ ok: true, placed: 100 });
		const xs = new Set(levelCells(s, stone).map((c) => c.x));
		expect(xs.has(0) && xs.has(511)).toBe(true);
	});

	it('a player standing at x 511.9 blocks the cells of both images of his box', () => {
		const s = slab(0, 200, 100);
		pick(s.tool, '4x4');
		(s.h.player as unknown as { position: number[] }).position = [511.9, 101, 200.5];
		const out = go(s);
		expect(out.placed).toBeLessThan(16);
		expect(s.h.world.getBlock(511, 101, 200)).toBe(AIR);
		expect(s.h.world.getBlock(0, 101, 200)).toBe(AIR);
	});
});

describe('tryPlaceShape and a foreign kingdom', () => {
	const foreign = (s: Slab, box: number[]) => {
		const k = new KingdomStore(256);
		k.reset([{ owner: 'other', name: 'X', skin: '', x: s.x0 - 1, y: s.y, z: s.z0, box, created: 0 } as never], 'me');
		s.h.loop.kingdoms = k;
	};

	it('the cells inside it are not filled, and the ghost shows the same cells that get written', () => {
		const s = slab(100, 200, 100);
		pick(s.tool, '4x4');
		foreign(s, [98, 90, 190, 100, 120, 210]); // x 98..100 is foreign: 3 of the 4 columns of the 4x4 (x 99..102 at the anchor 100)
		const { cells, anchor } = s.tool.cells(s.hit, NORTH);
		const ghost = s.h.loop.shapeFillable(cells, anchor, stone, 500);
		const out = go(s);
		expect(out.placed).toBeGreaterThan(0);
		expect(out.placed).toBeLessThan(16);
		expect(out.placed).toBe(ghost.length);
		for (const c of levelCells(s, stone)) expect(c.x).toBeGreaterThan(100);
	});

	it('a shape that lies wholly in it is refused as "kingdom" (the nope sound) and writes nothing', () => {
		const s = slab(100, 200, 100);
		pick(s.tool, '4x4');
		foreign(s, [90, 90, 190, 110, 120, 210]);
		expect(go(s)).toMatchObject({ ok: false, reason: 'kingdom', placed: 0 });
		expect(levelCells(s, stone)).toHaveLength(0);
		expect(s.player.inventory['stone']).toBe(500);
	});
});

describe('tryPlaceShape: what the click must also do', () => {
	it('marks the save dirty once, labels every write "place" and sends the chunks to be re-meshed', () => {
		const s = slab(100, 200, 100);
		pick(s.tool, '4x4');
		let dirty = 0;
		s.h.loop.onWorldMutated = () => { dirty++; };
		const kinds = new Set<string>();
		s.h.world.addEditListener((_x, _y, _z, _o, _n, kind) => { kinds.add(kind); });
		const lanes = s.h.loop as unknown as { editLane: Set<number>; bulkLane: Set<number> };
		lanes.editLane.clear(); lanes.bulkLane.clear();
		go(s);
		expect(dirty).toBe(1);
		expect([...kinds]).toEqual(['place']);
		expect(lanes.editLane.size + lanes.bulkLane.size).toBeGreaterThan(0);
	});

	it('every lamp of a shape gets the light colour', () => {
		const s = slab(100, 200, 100, { lights: true });
		const lamp = BLOCK_BY_NAME['lamp'].id;
		s.player.hotbar = [lamp];
		s.player.inventory = { lamp: 50 };
		pick(s.tool, '4x4');
		expect(go(s)).toMatchObject({ ok: true, placed: 16 });
		const lit = levelCells(s, lamp);
		expect(lit).toHaveLength(16);
		for (const c of lit) expect(s.lights!.getColor(c.x, c.y, c.z)).toBe('#00ff00');
	});

	it('a facing block is written as the variant that faces away from the player, and charged on its base name', () => {
		const s = slab(100, 200, 100);
		const shooter = BLOCK_BY_NAME['pebble_shooter'];
		s.player.hotbar = [shooter.id];
		s.player.inventory = { pebble_shooter: 20 };
		pick(s.tool, '4x4');
		const yaw = Math.PI / 2;
		const want = variantId(shooter.id, facingFromYaw(yaw), false);
		expect(want).not.toBe(shooter.id);
		expect(go(s, { yaw })).toMatchObject({ ok: true, placed: 16 });
		expect(levelCells(s, want)).toHaveLength(16);
		expect(s.player.inventory['pebble_shooter']).toBe(4);
	});

	it('an item that is never placed (a mob drop) cannot be placed in a shape', () => {
		const tool = new BuildTool(() => new Set());
		expect(tool.canShape(65010)).toBe(false); // probe_ingredient: itemOnly
	});
});

describe('the ghost (loop tick with a shape chosen)', () => {
	const spy = () => {
		const calls: Array<{ n: number; multi: boolean }> = [];
		const stub = { show: () => undefined, hide: () => undefined, setDenied: () => undefined, setCells: (c: readonly Cell[], multi: boolean) => { calls.push({ n: c.length, multi }); } };
		return { stub: stub as unknown as FaceHighlight, calls };
	};
	const look = (s: Slab) => {
		const p = s.h.player as unknown as { position: number[]; flying: boolean; vy: number };
		p.flying = true; p.vy = 0;
		p.position = [s.x0 + 0.5, s.y + 4, s.z0 + 0.5];
		s.h.cam.yaw = 0; s.h.cam.pitch = -Math.PI / 2 + 0.01;
	};

	it('glows on the cells of the shape, only as many as the blocks held, and plain again when no shape is chosen', () => {
		const { stub, calls } = spy();
		const s = slab(100, 200, 100, { highlight: stub });
		look(s);
		pick(s.tool, '4x4');
		let limit = 500;
		s.h.loop.shapeProbe = () => (s.tool.active() ? { tool: s.tool, id: stone, limit } : null);
		s.h.tick(0.05);
		expect(calls.at(-1)).toEqual({ n: 16, multi: true });
		limit = 5;
		s.h.tick(0.05);
		expect(calls.at(-1)).toEqual({ n: 5, multi: true });
		s.h.loop.shapeProbe = () => null;
		s.h.tick(0.05);
		expect(calls.at(-1)).toEqual({ n: 0, multi: false });
	});
});
