import { describe, it, expect, vi } from 'vitest';
import { World } from './world';
import { chunkIndex } from './coords';
import { BLOCK_BY_NAME, AIR } from '../../data/blocks.data';
import { raycastVoxel } from '../input/raycast';

const STONE = BLOCK_BY_NAME['stone'].id;
const GLASS = BLOCK_BY_NAME['glass'].id;
const wrapWorld = () => new World(1, { height: 256, genVersion: 3, saveVersion: 3 });

// Spec §7 test 3. Red on main: getBlock(-1) is AIR, setBlock(-1) is ignored, getChunk(-1) is undefined.
describe('wrap core on a wrap world (genVersion 3)', () => {
	it('reads and writes across the seam on non-air cells', () => {
		const w = wrapWorld();
		expect(w.wraps).toBe(true);
		w.setBlock(511, 100, 300, STONE);
		expect(w.getBlock(-1, 100, 300)).toBe(STONE);
		expect(w.getBlock(511 - 512 * 2, 100, 300)).toBe(STONE);
		w.setBlock(-1, 101, 300, GLASS);
		expect(w.getBlock(511, 101, 300)).toBe(GLASS);
		w.setBlock(512 + 3, 102, 300, STONE);
		expect(w.getBlock(3, 102, 300)).toBe(STONE);
	});

	it('calls onLocalWrite with canonical x', () => {
		const w = wrapWorld();
		const hook = vi.fn();
		w.onLocalWrite = hook;
		w.setBlock(-1, 100, 300, STONE);
		expect(hook).toHaveBeenCalledWith(511, 100, 300);
		w.setBlockFlow(512, 101, 300, BLOCK_BY_NAME['water'].id, 1);
		expect(hook).toHaveBeenLastCalledWith(0, 101, 300);
	});

	it('resolves chunks across the seam and keeps inBounds strict', () => {
		const w = wrapWorld();
		const c31 = w.ensureChunk(31, 5);
		expect(w.getChunk(-1, 5)).toBe(c31);
		expect(w.ensureChunk(-1, 5)).toBe(c31);
		expect(w.ensureChunk(32, 5).cx).toBe(0);
		expect(w.chunkInWorld(-1, 5)).toBe(true);
		expect(w.chunkInWorld(5, -1)).toBe(false);
		expect(w.chunkIndexOf(-1, 5)).toBe(chunkIndex(31, 5));
		expect(w.chunkIndexOf(5, 32)).toBe(-1);
		expect(w.resolve(-1, 10, 5)).toEqual({ x: 511, y: 10, z: 5 });
		expect(w.resolve(5, 10, -1)).toBeNull();
		expect(w.resolve(5, 256, 5)).toBeNull();
		expect(w.canonX(-0.5)).toBe(511.5);
		expect(w.inBounds(-1, 10, 5)).toBe(false); // deliberate: strict, canonical-only (spec §A1)
		const n = w.neighbors(w.ensureChunk(0, 5));
		expect(n.nx).toBe(c31);
	});

	it('writeRemote at x = -1 lands at 511 when chunk 31 is loaded', () => {
		const w = wrapWorld();
		w.ensureChunk(31, 2);
		const cur = w.getBlock(511, 40, 40);
		const other = cur === STONE ? AIR : STONE;
		expect(w.writeRemote(-1, 40, 40, other, 0)).toBe(true);
		expect(w.getBlock(511, 40, 40)).toBe(other);
	});

	it('raycast across the seam returns a canonical hit', () => {
		const w = wrapWorld();
		for (let y = 98; y <= 103; y++) for (const x of [0, 1, 509, 510, 511]) w.setBlock(x, y, 300, AIR);
		w.setBlock(510, 100, 300, STONE);
		const hit = raycastVoxel(w, [0.5, 100.5, 300.5], [-1, 0, 0], 6);
		expect(hit).not.toBeNull();
		expect(hit!.x).toBe(510);
		expect(hit!.face).toBe('px');
	});
});

// Regression guards with literal values (spec §A1: v1/v2 unchanged). Red on the mutant `worldWraps = () => true`.
describe('non-wrap worlds keep their walls', () => {
	for (const [label, make] of [
		['v1 (64 high)', () => new World(1)],
		['v2 (256 high)', () => new World(1, { height: 256, genVersion: 2 })],
	] as const) {
		it(`${label}: x = -1 and x = 512 are outside, writes there are ignored`, () => {
			const w = make();
			expect(w.wraps).toBe(false);
			const hook = vi.fn();
			w.onLocalWrite = hook;
			expect(w.getBlock(-1, 30, 30)).toBe(AIR);
			expect(w.getBlock(512, 30, 30)).toBe(AIR);
			const before = w.getBlock(511, 30, 30);
			w.setBlock(-1, 30, 30, GLASS);
			expect(hook).not.toHaveBeenCalled();
			expect(w.getBlock(511, 30, 30)).toBe(before);
			expect(w.getChunk(-1, 5)).toBeUndefined();
			expect(w.chunkInWorld(32, 5)).toBe(false);
			expect(w.chunkIndexOf(-1, 5)).toBe(-1);
			expect(w.resolve(-1, 10, 5)).toBeNull();
			expect(w.canonX(-1)).toBe(-1);
			expect(w.inBounds(0, 10, 0)).toBe(true);
			expect(w.inBounds(511, 10, 511)).toBe(true);
			expect(w.inBounds(512, 10, 0)).toBe(false);
		});
	}
});
