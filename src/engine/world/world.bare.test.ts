// Spec C section 7.4 (C19): a light-free chunk for the Node mod host. Same blocks as ensureChunk, no light arrays.
import { describe, it, expect } from 'vitest';
import { World } from './world';
import { ChunkOverlay } from './overlay';
import { BLOCK_BY_NAME } from '../../data/blocks.data';

const STONE = BLOCK_BY_NAME['stone'].id, DIRT = BLOCK_BY_NAME['dirt'].id;
const make = (withOverlay: boolean) => {
	const w = new World(741281, { height: 256, genVersion: 4, saveVersion: 3 });
	if (withOverlay) {
		const o = new ChunkOverlay();
		o.set(264, 150, 264, STONE, 0, 0);
		o.set(265, 151, 264, DIRT, 0, 0);
		w.overlay = o;
		w.modifiedPins = false;
	}
	return w;
};

describe('World.ensureChunkBare', () => {
	it('gives the same blocks as ensureChunk for the same chunk and overlay', () => {
		const lit = make(true).ensureChunk(16, 16);
		const bare = make(true).ensureChunkBare(16, 16);
		expect(bare.blocks).toEqual(lit.blocks);
		expect(bare.fluidMeta).toEqual(lit.fluidMeta);
	});

	it('applies an overlay edit made before the chunk exists', () => {
		const w = make(true);
		const bare = w.ensureChunkBare(16, 16);
		expect(bare.get(8, 150, 8)).toBe(STONE);
		expect(bare.get(9, 151, 8)).toBe(DIRT);
		expect(w.getChunk(16, 16)).toBe(bare);
		expect(w.chunkCount).toBe(1);
	});

	it('has no light arrays', () => {
		const bare = make(false).ensureChunkBare(16, 16);
		expect(bare.lights.length).toBe(0);
		expect(bare.sunlit.length).toBe(0);
	});

	it('is idempotent: a second call returns the stored chunk', () => {
		const w = make(false);
		const a = w.ensureChunkBare(3, 4);
		expect(w.ensureChunkBare(3, 4)).toBe(a);
		expect(w.chunkCount).toBe(1);
	});

	it('wraps cx on a planet world', () => {
		const w = make(false);
		const c = w.ensureChunkBare(-1, 5);
		expect(c.cx).toBe(31);
		expect(w.getChunk(31, 5)).toBe(c);
	});

	it('setBlock on a bare chunk does not throw and does not allocate lights', () => {
		const w = make(false);
		const bare = w.ensureChunkBare(16, 16);
		expect(() => w.setBlock(260, 100, 260, STONE)).not.toThrow();
		expect(w.getChunk(16, 16)!.get(4, 100, 4)).toBe(STONE);
		expect(bare.lights.length).toBe(0);
		expect(w.chunkCount).toBe(1);
	});

	it('a write inside withKind still reaches the edit listeners from a bare chunk', () => {
		const w = make(false);
		w.ensureChunkBare(16, 16);
		const seen: number[][] = [];
		w.addEditListener((x, y, z, o, n) => { seen.push([x, y, z, o, n]); });
		w.withKind('mod', () => w.setBlock(260, 250, 260, STONE));
		expect(seen).toEqual([[260, 250, 260, 0, STONE]]);
	});
});
