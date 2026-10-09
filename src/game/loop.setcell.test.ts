// Mod system S5.4 (spec §7.3, A11): GameLoop.setCell / setCells / beginModTick, the one mod write path.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { makeLoop } from './test-loop';
import { LightRegistry } from '../engine/render/light-registry';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import { chunkIndex } from '../engine/world/coords';
import { MOD_WRITE_CALL_MAX, MOD_WRITE_TICK_MAX, type GameLoop } from './loop';
import { TREASURE_ID } from '../net/kingdom-box';
import type { EditKind } from '../engine/world/world';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const stone = id('stone'), glass = id('glass'), lamp = id('lamp'), tnt = id('tnt'), bedrock = id('bedrock'), water = id('water');
type Lanes = { editLane: Set<number>; bulkLane: Set<number>; shadowOnly: Set<number>; streamSet: Set<number>; primedTnt: Map<string, unknown>; mining: unknown };
const lanes = (loop: GameLoop) => loop as unknown as Lanes;
const hit = (x: number, y: number, z: number) => ({ x, y, z, face: 'py' as const, distance: 0 });
type Ev = [number, number, number, number, number, EditKind];

/** makeLoop's world is a 64-high v1 world with chunk (16,16) cleared (x, z 256..271); player at (260, 40, 260). Neighbour chunks are loaded too. */
function rig(opts: Parameters<typeof makeLoop>[0] = {}) {
	const h = makeLoop(opts);
	if (opts.seed === undefined) for (const cx of [15, 17]) h.world.ensureChunk(cx, 16);
	const events: Ev[] = [];
	h.world.addEditListener((...e) => events.push(e));
	const clear = () => { const l = lanes(h.loop); l.editLane.clear(); l.bulkLane.clear(); l.shadowOnly.clear(); l.streamSet.clear(); };
	clear();
	return { ...h, events, clear };
}
const idx = (cx: number, cz: number) => chunkIndex(cx, cz);
/** 512 distinct cells of chunk (16,16): a 16 x 16 layer at y0 and the one above, clear of the player (y 40..41). */
const block512 = (y0: number, n = MOD_WRITE_CALL_MAX, id = stone) => Array.from({ length: n }, (_, k) => ({ x: 256 + (k & 15), y: y0 + (k >> 8), z: 256 + ((k >> 4) & 15), id }));

describe('setCell: lanes (the anchor chunk is queued on the BULK lane)', () => {
	it('a cell at a chunk edge queues both chunks on the bulk lane and nothing on the edit lane', () => {
		const h = rig();
		expect(h.loop.setCell(256, 40, 264, stone)).toBe(true); // lx = 0 of chunk 16: borders chunk 15
		const l = lanes(h.loop);
		expect([...l.bulkLane].sort((a, b) => a - b)).toEqual([idx(15, 16), idx(16, 16)].sort((a, b) => a - b));
		expect(l.editLane.size).toBe(0);
	});

	it('the east edge does the same', () => {
		const h = rig();
		expect(h.loop.setCell(271, 40, 264, stone)).toBe(true); // lx = 15
		const l = lanes(h.loop);
		expect([...l.bulkLane].sort((a, b) => a - b)).toEqual([idx(16, 16), idx(17, 16)].sort((a, b) => a - b));
		expect(l.editLane.size).toBe(0);
	});

	it('an interior cell queues only its own chunk, on the bulk lane', () => {
		const h = rig();
		h.loop.setCell(264, 40, 264, stone);
		const l = lanes(h.loop);
		expect([...l.bulkLane]).toEqual([idx(16, 16)]);
		expect(l.editLane.size).toBe(0);
	});

	it('setCells routes the anchor chunk on the bulk lane too', () => {
		const h = rig();
		h.loop.setCells([{ x: 256, y: 40, z: 264, id: stone }, { x: 264, y: 41, z: 264, id: stone }]);
		const l = lanes(h.loop);
		expect(l.editLane.size).toBe(0);
		expect(l.bulkLane.has(idx(15, 16)) && l.bulkLane.has(idx(16, 16))).toBe(true);
	});

	it('the player\'s own edit still uses the edit lane (placeBlock is unchanged)', () => {
		const h = rig();
		h.world.setBlock(264, 35, 264, stone);
		h.clear();
		expect(h.loop.placeBlock(hit(264, 35, 264), glass, '#ffffff')).toBe(true);
		expect(lanes(h.loop).editLane.has(idx(16, 16))).toBe(true);
	});
});

describe('setCell: refusals (A11)', () => {
	it('writes and reads back, with kind mod and the right old and new id', () => {
		const h = rig();
		expect(h.loop.setCell(264, 40, 264, stone)).toBe(true);
		expect(h.world.getBlock(264, 40, 264)).toBe(stone);
		expect(h.events).toEqual([[264, 40, 264, AIR, stone, 'mod']]);
	});

	it('refuses an unloaded chunk and generates nothing', () => {
		const h = rig();
		const before = h.world.chunkCount;
		expect(h.world.getChunk(6, 6)).toBeUndefined();
		expect(h.loop.setCell(100, 40, 100, stone)).toBe(false);
		expect(h.world.chunkCount).toBe(before);
		expect(h.world.getChunk(6, 6)).toBeUndefined();
	});

	it('a cell at the edge of a loaded chunk next to an unloaded one generates nothing', () => {
		const h = rig();
		const lone = h.world.ensureChunk(5, 5);
		lone.blocks.fill(AIR);
		const before = h.world.chunkCount;
		expect(h.loop.setCell(80, 40, 88, stone)).toBe(true); // lx = 0: the neighbour chunk (4,5) is not loaded
		expect(h.world.chunkCount).toBe(before);
		expect(h.world.getChunk(4, 5)).toBeUndefined();
		expect(lanes(h.loop).bulkLane.has(idx(4, 5))).toBe(false); // a queued index would generate it at the next mount
		expect([...lanes(h.loop).bulkLane]).toEqual([idx(5, 5)]);
		for (let i = 0; i < 20; i++) h.tick(0.05);
		expect(h.world.getChunk(4, 5)).toBeUndefined();
	});

	it('setCells does not queue an unloaded neighbour either', () => {
		const h = rig();
		const lone = h.world.ensureChunk(5, 5);
		lone.blocks.fill(AIR);
		h.clear();
		expect(h.loop.setCells([{ x: 80, y: 40, z: 88, id: stone }, { x: 95, y: 41, z: 88, id: stone }])).toBe(2);
		expect([...lanes(h.loop).bulkLane]).toEqual([idx(5, 5)]);
		expect(h.world.getChunk(4, 5)).toBeUndefined();
		expect(h.world.getChunk(6, 5)).toBeUndefined();
	});

	it('refuses outside the world: below 0, above the height, beyond z', () => {
		const h = rig();
		expect(h.loop.setCell(264, -1, 264, stone)).toBe(false);
		expect(h.loop.setCell(264, h.world.height, 264, stone)).toBe(false);
		expect(h.loop.setCell(264, 40, -3, stone)).toBe(false);
		expect(h.loop.setCell(264, 40, 100000, stone)).toBe(false);
		expect(h.events).toEqual([]);
	});

	it('refuses a non-integer coordinate or id and an unknown id', () => {
		const h = rig();
		expect(h.loop.setCell(264.5, 40, 264, stone)).toBe(false);
		expect(h.loop.setCell(264, 40, 264, Number.NaN)).toBe(false);
		expect(h.loop.setCell(264, 40, 264, 99999)).toBe(false);
		expect(h.loop.setCell(264, 40, 264, -1)).toBe(false);
		expect(h.events).toEqual([]);
	});

	it('refuses the treasure as the new id and as the old id', () => {
		const h = rig();
		expect(h.loop.setCell(264, 40, 264, TREASURE_ID)).toBe(false);
		expect(h.world.getBlock(264, 40, 264)).toBe(AIR);
		h.world.setBlock(265, 40, 264, TREASURE_ID);
		expect(h.loop.setCell(265, 40, 264, AIR)).toBe(false);
		expect(h.loop.setCell(265, 40, 264, stone)).toBe(false);
		expect(h.world.getBlock(265, 40, 264)).toBe(TREASURE_ID);
	});

	it('refuses bedrock as the old id and as the new id', () => {
		const h = rig();
		h.world.setBlock(264, 40, 264, bedrock);
		expect(h.loop.setCell(264, 40, 264, AIR)).toBe(false);
		expect(h.world.getBlock(264, 40, 264)).toBe(bedrock);
		expect(h.loop.setCell(266, 40, 264, bedrock)).toBe(false);
		expect(h.world.getBlock(266, 40, 264)).toBe(AIR);
	});

	it('honours editGuard: a refused cell is false and unchanged', () => {
		const h = rig();
		h.world.editGuard = (x) => x !== 264;
		expect(h.loop.setCell(264, 40, 264, stone)).toBe(false);
		expect(h.world.getBlock(264, 40, 264)).toBe(AIR);
		expect(h.loop.setCell(265, 40, 264, stone)).toBe(true);
	});

	it('refuses a solid block inside the player and allows a non-solid one', () => {
		const h = rig();
		const [px, py, pz] = h.player.position;
		const cx = Math.floor(px), cz = Math.floor(pz);
		expect(h.loop.setCell(cx, Math.floor(py), cz, stone)).toBe(false);
		expect(h.loop.setCell(cx, Math.floor(py) + 1, cz, stone)).toBe(false); // the head
		expect(h.world.getBlock(cx, Math.floor(py), cz)).toBe(AIR);
		expect(h.loop.setCell(cx, Math.floor(py), cz, water)).toBe(true);
		expect(h.loop.setCell(cx + 3, Math.floor(py), cz, stone)).toBe(true);
	});

	it('uses the nearest image of the cell on a wrap world', () => {
		const h = rig({ seed: 1, genVersion: 3, spawn: [100.5, 200, 130.5] });
		h.world.ensureChunk(0, 8);
		h.world.ensureChunk(31, 8);
		h.player.position = [511.9, 200, 130.5];
		// The box spans x 511.6..512.2: it reaches the image of canonical cell 0 at x = 512, which never overlaps the raw x = 0.
		expect(h.world.getBlock(0, 200, 130)).toBe(AIR);
		expect(h.loop.setCell(0, 200, 130, stone)).toBe(false);
		expect(h.loop.setCell(0, 200, 130, water)).toBe(true);
		expect(h.loop.setCell(5, 200, 130, stone)).toBe(true);
	}, 30_000);

	it('canonicalises x on a wrap world', () => {
		const h = rig({ seed: 1, genVersion: 3, spawn: [100.5, 100, 100.5] });
		h.world.ensureChunk(31, 8);
		expect(h.loop.setCell(-1, 150, 130, stone)).toBe(true);
		expect(h.events.at(-1)?.[0]).toBe(h.world.canonX(-1));
		expect(h.world.getBlock(h.world.canonX(-1), 150, 130)).toBe(stone);
	}, 30_000);

	it('writing the id a cell already holds is true, writes nothing and spends no budget', () => {
		const h = rig();
		h.world.setBlock(264, 40, 264, stone);
		h.events.length = 0;
		const mutated = vi.fn();
		h.loop.onWorldMutated = mutated;
		expect(h.loop.setCell(264, 40, 264, stone)).toBe(true);
		expect(h.events).toEqual([]);
		expect(mutated).not.toHaveBeenCalled();
		expect(h.loop.setCells(Array.from({ length: MOD_WRITE_CALL_MAX }, () => ({ x: 264, y: 40, z: 264, id: stone })))).toBe(MOD_WRITE_CALL_MAX);
		for (let i = 0; i < 4; i++) expect(h.loop.setCells(block512(50 + i * 2))).toBe(MOD_WRITE_CALL_MAX); // all four fit: the same-id call spent nothing
		expect(h.loop.setCell(268, 45, 268, stone)).toBe(false); // and now the 2048 are gone
	});
});

describe('setCell: effects of the old and the new block', () => {
	it('clears a primed TNT: it never detonates', () => {
		const h = rig();
		h.world.setBlock(264, 40, 264, tnt);
		h.world.setBlock(265, 40, 264, stone);
		expect(h.loop.ignite(hit(264, 40, 264), 0)).toBe(true);
		expect(lanes(h.loop).primedTnt.size).toBe(1);
		expect(h.loop.setCell(264, 40, 264, glass)).toBe(true);
		expect(lanes(h.loop).primedTnt.size).toBe(0);
		h.loop.simulate(5);
		expect(h.world.getBlock(265, 40, 264)).toBe(stone);
	});

	it('registers the light of a new lamp, lights the neighbours, and unregisters it when the lamp goes', () => {
		const lights = new LightRegistry(new THREE.Scene());
		const h = rig({ lights });
		expect(h.loop.setCell(264, 40, 264, lamp)).toBe(true);
		expect(lights.getColor(264, 40, 264)).not.toBeNull();
		const c = h.world.getChunk(16, 16)!;
		expect(c.getBlockR(8 + 1, 40, 8)).toBeGreaterThan(0); // the next cell is lit: the light update ran
		expect(c.getBlockB(8 + 1, 40, 8)).toBeLessThan(c.getBlockR(8 + 1, 40, 8)); // in the registered warm white: the colour was there before the update
		expect(h.loop.setCell(264, 40, 264, stone)).toBe(true);
		expect(lights.getColor(264, 40, 264)).toBeNull();
	});

	it('cancels a mine on the cell: no dupe and no break event when the cell is changed under it', () => {
		const h = rig();
		h.player.flying = true;
		h.player.position = [264.5, 40, 270.5];
		h.world.setBlock(264, 41, 267, glass);
		const broken = vi.fn();
		h.loop.onBlockBroken = broken;
		h.loop.setLeftMouseDown(true);
		h.tick(0.01);
		h.tick(0.05);
		expect(lanes(h.loop).mining).not.toBeNull();
		expect(h.loop.setCell(264, 41, 267, AIR)).toBe(true);
		expect(lanes(h.loop).mining).toBeNull();
		for (let i = 0; i < 40; i++) h.tick(0.05);
		expect(broken).not.toHaveBeenCalled();
		expect(h.events).toEqual([[264, 41, 267, glass, AIR, 'mod']]);
	}, 30_000);

	it('a mine on another cell goes on', () => {
		const h = rig();
		h.player.flying = true;
		h.player.position = [264.5, 40, 270.5];
		h.world.setBlock(264, 41, 267, glass);
		h.loop.setLeftMouseDown(true);
		h.tick(0.01);
		h.tick(0.05);
		h.loop.setCell(270, 41, 258, stone);
		expect(lanes(h.loop).mining).not.toBeNull();
	}, 30_000);

	it('gives no count and takes none: no removed, broken or placed hook', () => {
		const h = rig();
		const removed = vi.fn(), broken = vi.fn();
		h.loop.onBlocksRemoved = removed;
		h.loop.onBlockBroken = broken;
		h.world.setBlock(264, 40, 264, stone);
		h.loop.setCell(264, 40, 264, AIR);
		h.loop.setCell(265, 40, 264, stone);
		h.loop.setCells([{ x: 266, y: 40, z: 264, id: stone }, { x: 264, y: 40, z: 264, id: stone }]);
		expect(removed).not.toHaveBeenCalled();
		expect(broken).not.toHaveBeenCalled();
	});

	it('marks the autosave dirty: onWorldMutated once per call that wrote, never for a refusal', () => {
		const h = rig();
		const mutated = vi.fn();
		h.loop.onWorldMutated = mutated;
		h.loop.setCell(264, 40, 264, stone);
		expect(mutated).toHaveBeenCalledTimes(1);
		h.loop.setCells([{ x: 265, y: 40, z: 264, id: stone }, { x: 266, y: 40, z: 264, id: stone }]);
		expect(mutated).toHaveBeenCalledTimes(2);
		h.loop.setCell(264, -5, 264, stone);
		h.loop.setCells([{ x: 264, y: 40, z: 264, id: TREASURE_ID }]);
		expect(mutated).toHaveBeenCalledTimes(2);
	});

	it('marks the autosave dirty when called inside simulate (a mod tick)', () => {
		const h = rig();
		const mutated = vi.fn();
		h.loop.onWorldMutated = mutated;
		// simulate() reports liquid and TNT changes; a mod write made while it runs must still be reported by itself.
		h.loop.simulate(0.01);
		expect(mutated).not.toHaveBeenCalled();
		h.loop.setCell(264, 40, 264, stone);
		expect(mutated).toHaveBeenCalledTimes(1);
	});
});

describe('setCells and the budgets', () => {
	it('returns how many were applied; a refused cell in the middle does not stop the rest', () => {
		const h = rig();
		const n = h.loop.setCells([
			{ x: 264, y: 40, z: 264, id: stone },
			{ x: 265, y: 40, z: 264, id: TREASURE_ID },
			{ x: 266, y: 40, z: 264, id: stone },
			{ x: 100, y: 40, z: 100, id: stone },
		]);
		expect(n).toBe(2);
		expect(h.world.getBlock(264, 40, 264)).toBe(stone);
		expect(h.world.getBlock(266, 40, 264)).toBe(stone);
		expect(h.events.map((e) => e[5])).toEqual(['mod', 'mod']);
	});

	it('takes at most 512 cells per call', () => {
		const h = rig();
		const cells = block512(50, 600);
		expect(h.loop.setCells(cells)).toBe(MOD_WRITE_CALL_MAX);
		expect(h.events).toHaveLength(MOD_WRITE_CALL_MAX);
		expect(h.world.getBlock(cells[511].x, cells[511].y, cells[511].z)).toBe(stone);
		expect(h.world.getBlock(cells[512].x, cells[512].y, cells[512].z)).toBe(AIR); // the 513th entry was not taken
	});

	it('stops at 2048 written cells per tick and beginModTick starts the budget again', () => {
		const h = rig();
		let total = 0;
		for (let call = 0; call < 4; call++) total += h.loop.setCells(block512(1 + call * 2));
		expect(total).toBe(MOD_WRITE_TICK_MAX);
		expect(h.loop.setCells(block512(20))).toBe(0);
		expect(h.loop.setCell(264, 30, 264, stone)).toBe(false);
		expect(h.world.getBlock(264, 30, 264)).toBe(AIR);
		h.loop.beginModTick();
		expect(h.loop.setCell(264, 30, 264, stone)).toBe(true);
		expect(h.loop.setCells(block512(20))).toBe(MOD_WRITE_CALL_MAX);
	});

	it('a partial budget lets the call finish what fits', () => {
		const h = rig();
		for (let call = 0; call < 3; call++) h.loop.setCells(block512(1 + call * 2));
		for (const c of block512(10, 500, glass)) h.loop.setCell(c.x, c.y, c.z, c.id);
		// 1536 + 500 written: 12 cells of budget left.
		expect(h.loop.setCells(block512(20))).toBe(MOD_WRITE_TICK_MAX - 1536 - 500);
	});
});
