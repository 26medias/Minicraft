import { describe, it, expect } from 'vitest';
import { World } from '../engine/world/world';
import { indexOf } from '../engine/world/coords';
import { BLOCK_BY_NAME, AIR } from '../data/blocks.data';
import { detonate, domeCells, lakeWater, playerBox } from './blast-shapes';
import { placeBlock } from './actions';
import { ChunkOverlay } from '../engine/world/overlay';
import { MpSync } from '../net/mp-sync';

const STONE = BLOCK_BY_NAME['stone'].id;
const CZ = 5;
const wrapWorld = () => new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
/** Chunks 30, 31, 0, 1 at CZ: air, with a stone block from y 90 to 106 over the whole width. */
function slab(w: World): void {
	for (const cx of [30, 31, 0, 1]) {
		const c = w.ensureChunk(cx, CZ);
		c.blocks.fill(AIR); c.fluidMeta.clear(); c.liquidFrontier.clear(); c.hasLiquid = false;
		for (let y = 90; y <= 106; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) c.blocks[indexOf(x, y, z)] = STONE;
	}
}
const inWorld = (c: { x: number }) => c.x >= 0 && c.x < 512;

describe('TNT across the seam (spec §A2, §7 test 7)', () => {
	// Red on main: inBounds drops every cell with raw x >= 512, so nothing at x 0..2 is destroyed.
	it('a sphere at x = 511 destroys canonical cells on both sides', () => {
		const w = wrapWorld(); slab(w);
		const r = detonate(w, 511, 100, 88, () => false, 3);
		expect(r.destroyed.length).toBeGreaterThan(50);
		expect(r.destroyed.every(inWorld)).toBe(true);
		expect(r.destroyed.some((c) => c.x === 0)).toBe(true);
		expect(r.destroyed.some((c) => c.x === 2)).toBe(true);
		expect(r.destroyed.some((c) => c.x === 509)).toBe(true);
	});

	// Red on a build that canonicalises cells but compares them with the player box without the nearest image:
	// the player at x = 511.9 overlaps raw cell 512 (= canonical 0), which must be left out of the dome.
	it('a dome near the seam skips the player box across the seam and includes its neighbours', () => {
		const w = wrapWorld();
		for (const cx of [31, 0]) { const c = w.ensureChunk(cx, CZ); c.blocks.fill(AIR); }
		const player = playerBox([511.9, 103, 88.5]);
		const cells = domeCells(w, 2, 103, 88, 2, player);
		expect(cells.every(inWorld)).toBe(true);
		expect(cells).not.toContainEqual({ x: 0, y: 103, z: 88 });
		expect(cells).toContainEqual({ x: 0, y: 103, z: 89 });
	});

	// Red on main: holds(512, …) is false (inBounds), so the x = 511 / x = 0 candidates erode away.
	it('a lake crater spanning the seam keeps its water on both sides', () => {
		const w = wrapWorld(); slab(w);
		const destroyed: Array<{ x: number; y: number; z: number }> = [];
		for (const x of [510, 511, 0, 1]) for (const z of [87, 88, 89]) for (const y of [99, 100]) destroyed.push({ x, y, z });
		const water = lakeWater(w, 511, 100, 88, destroyed);
		expect(water.some((c) => c.x === 0)).toBe(true);
		expect(water.some((c) => c.x === 511)).toBe(true);
		expect(water.every(inWorld)).toBe(true);
	});
});

describe('placement across the seam', () => {
	// Red on main AND on a build without the nearest image: target 0 is compared with the player at 511.9 in a
	// different frame, so a block is placed inside the player.
	it('refuses a block placed into the player across the seam', () => {
		const w = wrapWorld();
		for (const cx of [31, 0]) { const c = w.ensureChunk(cx, CZ); c.blocks.fill(AIR); }
		w.setBlock(1, 100, 88, STONE);
		const ok = placeBlock(w, { x: 1, y: 100, z: 88, face: 'nx', distance: 1 }, STONE, { position: [511.9, 100, 88.5], size: [0.6, 1.8, 0.6] });
		expect(ok).toBe(false);
		expect(w.getBlock(0, 100, 88)).toBe(AIR);
	});
	// Header Review Focus #4. The player stands ON the seam at x = 0.1 (box x −0.2..0.4, i.e. it covers raw cell −1 =
	// canonical 511). Red on a build without the nearest image in placeBlock: 511 is compared with the box at 0.1
	// and the block is placed inside the player.
	it('a player straddling the seam at x = 0.1 blocks placement at x = 511 but not at x = 510', () => {
		const w = wrapWorld();
		for (const cx of [31, 0]) { const c = w.ensureChunk(cx, CZ); c.blocks.fill(AIR); }
		const box = { position: [0.1, 100, 88.5] as [number, number, number], size: [0.6, 1.8, 0.6] as [number, number, number] };
		w.setBlock(510, 100, 88, STONE);
		expect(placeBlock(w, { x: 510, y: 100, z: 88, face: 'px', distance: 1 }, STONE, box)).toBe(false);
		expect(w.getBlock(511, 100, 88)).toBe(AIR);
		w.setBlock(509, 100, 88, STONE);
		w.setBlock(510, 100, 88, AIR);
		expect(placeBlock(w, { x: 509, y: 100, z: 88, face: 'px', distance: 1 }, STONE, box)).toBe(true);
		expect(w.getBlock(510, 100, 88)).toBe(STONE);
	});
	it('places across the seam when the player is elsewhere, at the canonical cell', () => {
		const w = wrapWorld();
		for (const cx of [31, 0]) { const c = w.ensureChunk(cx, CZ); c.blocks.fill(AIR); }
		w.setBlock(0, 100, 88, STONE);
		expect(placeBlock(w, { x: 0, y: 100, z: 88, face: 'nx', distance: 1 }, STONE, { position: [5.5, 100, 88.5], size: [0.6, 1.8, 0.6] })).toBe(true);
		expect(w.getBlock(511, 100, 88)).toBe(STONE);
	});
});

describe('overlay and multiplayer recording', () => {
	// Red on main: chunkIndex(1, -1) === chunkIndex(0, 31), so the out-of-world write aliases onto a real cell.
	it('ChunkOverlay ignores cells outside the world instead of aliasing them', () => {
		const o = new ChunkOverlay();
		o.set(16, 40, -1, STONE, 0, 0);
		expect(o.get(0, 40, 511)).toBeUndefined();
		o.set(-1, 40, 5, STONE, 0, 0);
		expect(o.get(-1, 40, 5)).toBeUndefined();
		o.set(511, 40, 5, STONE, 0, 0);
		expect(o.get(511, 40, 5)).toEqual([STONE, 0, 0]);
	});

	// Section review focus: a chunk evicted between the write and the flush. MpSync falls back to the snapshot it
	// recorded under the canonical key. Red on main: setBlock(-1) is ignored, so nothing is sent.
	it('a write at x = -1 whose chunk is dropped before the flush is still sent at x = 511', () => {
		const w = wrapWorld();
		w.modifiedPins = false; // multiplayer: modified chunks are evictable
		w.ensureChunk(31, CZ);
		const sent: Array<{ t: string; ops?: number[][] }> = [];
		const store = new Map<string, string>();
		const sync = new MpSync(w, null, (m) => sent.push(m as { t: string; ops?: number[][] }), () => ({}),
			{ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) });
		w.onLocalWrite = sync.record;
		w.setBlock(-1, 100, 88, STONE);
		expect(w.dropChunk(31, CZ)).toBe(true);
		sync.flushFrame();
		const ops = sent.filter((m) => m.t === 'edit').flatMap((m) => m.ops!);
		expect(ops.some((op) => op[0] === 511 && op[1] === 100 && op[2] === 88 && op[3] === STONE)).toBe(true);
		expect(ops.every((op) => op[0] >= 0 && op[0] < 512)).toBe(true);
	});

	// Red on main: setBlock(-1) is ignored, so no op is sent at all.
	it('a write at x = -1 is sent as an op at x = 511', () => {
		const w = wrapWorld();
		w.ensureChunk(31, CZ);
		const sent: Array<{ t: string; ops?: number[][] }> = [];
		const store = new Map<string, string>();
		const sync = new MpSync(w, null, (m) => sent.push(m as { t: string; ops?: number[][] }), () => ({}),
			{ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) });
		w.onLocalWrite = sync.record;
		w.setBlock(-1, 100, 88, STONE);
		sync.flushFrame();
		const ops = sent.filter((m) => m.t === 'edit').flatMap((m) => m.ops!);
		expect(ops.length).toBeGreaterThan(0);
		expect(ops.some((op) => op[0] === 511 && op[1] === 100 && op[2] === 88)).toBe(true);
		expect(ops.every((op) => op[0] >= 0 && op[0] < 512)).toBe(true);
	});
});
