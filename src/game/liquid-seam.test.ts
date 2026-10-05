import { describe, it, expect } from 'vitest';
import { World } from '../engine/world/world';
import { indexOf } from '../engine/world/coords';
import { BLOCK_BY_NAME, AIR } from '../data/blocks.data';
import { LiquidScheduler } from './liquid-scheduler';

const STONE = BLOCK_BY_NAME['stone'].id;
const WATER = BLOCK_BY_NAME['water'].id;
const CZ = 3; // z 48..63, away from the walls

/** A canal along z 49..62 at y 11, floor y 10, walls z 48/63, in every chunk cx of `cxs`. */
function canal(w: World, cxs: number[], water: boolean): void {
	for (const cx of cxs) {
		const c = w.ensureChunk(cx, CZ);
		c.blocks.fill(AIR); c.fluidMeta.clear(); c.liquidFrontier.clear(); c.hasLiquid = false;
		for (let lx = 0; lx < 16; lx++) {
			for (let lz = 0; lz < 16; lz++) {
				c.blocks[indexOf(lx, 8, lz)] = STONE;
				c.blocks[indexOf(lx, 10, lz)] = STONE;
				if (lz === 0 || lz === 15) for (let y = 10; y <= 13; y++) c.blocks[indexOf(lx, y, lz)] = STONE;
				else if (water) { c.blocks[indexOf(lx, 11, lz)] = WATER; c.hasLiquid = true; }
			}
		}
	}
}
/** Caps reads: a BFS that walks x = 512, 1024, … turns into an assertion instead of a hung suite. */
function capReads(w: World, cap: number): () => number {
	const orig = w.getBlock.bind(w);
	let n = 0;
	w.getBlock = (x, y, z) => { if (++n > cap) throw new Error(`liquid BFS exceeded ${cap} reads (unbounded across the seam?)`); return orig(x, y, z); };
	return () => n;
}

describe('liquids across the seam (spec §A2, §7 test 5)', () => {
	// Red on main: read(512, …) is OUT_OF_WORLD, so the source at x = 511 never spreads to x = 0.
	it('water at x = 511 spreads to x = 0 like across any chunk border', () => {
		const w = new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
		canal(w, [30, 31, 0, 1], false);
		const s = new LiquidScheduler(w, () => {});
		w.setBlock(511, 11, 55, WATER);
		for (let i = 0; i < 20; i++) s.tick(0.5);
		expect(w.getBlock(0, 11, 55)).toBe(WATER);
		expect(w.getBlock(1, 11, 55)).toBe(WATER);
	});

	// Red on a build that wraps read() but keeps raw "x,y,z" keys: the drain BFS walks x = 512, 513, … forever
	// (here: the read cap throws "exceeded 3000000 reads"). Green: the BFS sees ~50 k reads and stops.
	it('an ocean band circling the whole world settles within a bounded number of reads', () => {
		const w = new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
		const all = Array.from({ length: 32 }, (_, i) => i);
		canal(w, all, true);
		const s = new LiquidScheduler(w, () => {});
		for (const c of w.allChunks()) s.seedArrival(c);
		const reads = capReads(w, 3_000_000);
		// A hole in the floor makes a flow cell, which starts the drain step's source-reachability BFS.
		w.setBlock(511, 10, 55, AIR);
		w.setBlock(511, 9, 55, AIR);
		for (let i = 0; i < 4; i++) s.tick(0.5);
		// The trigger (gate 2): frontier sources decay out of the frontier after one tick, so without this re-seed
		// the drain BFS never walks the band and the test cannot go red. seedArrival seeds a chunk that holds a
		// flow cell in full, so the BFS starts from the band that circles the world.
		for (const c of w.allChunks()) s.seedArrival(c);
		for (let i = 0; i < 36; i++) s.tick(0.5);
		expect(w.getBlock(511, 9, 55)).toBe(WATER);
		expect(reads()).toBeLessThan(3_000_000);
	});

	it('emits only canonical chunk coordinates to onChunkDirty', () => {
		const w = new World(1, { height: 256, genVersion: 3, saveVersion: 3 });
		canal(w, [31, 0], false);
		const dirty: Array<[number, number]> = [];
		const s = new LiquidScheduler(w, (cx, cz) => dirty.push([cx, cz]));
		w.setBlock(0, 11, 55, WATER);
		for (let i = 0; i < 6; i++) s.tick(0.5);
		expect(dirty.length).toBeGreaterThan(0);
		for (const [cx] of dirty) { expect(cx).toBeGreaterThanOrEqual(0); expect(cx).toBeLessThan(32); }
		expect(dirty.some(([cx]) => cx === 31)).toBe(true);
	});
});
