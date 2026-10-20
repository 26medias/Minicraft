import { describe, it, expect } from 'vitest';
import { BLOCKS, BLOCK_BY_NAME } from '../blocks.data';
import { Chunk } from '../../engine/world/chunk';
import { indexOf } from '../../engine/world/coords';
import { addChunkDepths } from './where-measure';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const WATER = id('water');

/** A chunk the test fills cell by cell. */
function chunkWith(build: (set: (x: number, y: number, z: number, name: string) => void) => void): Chunk {
	const c = new Chunk(0, 0, 256);
	build((x, y, z, name) => { c.blocks[indexOf(x, y, z)] = id(name); });
	return c;
}
const histograms = () => BLOCKS.map(() => new Uint32Array(256));

describe('addChunkDepths (the measure behind the where table)', () => {
	it('the depth of a cell is the surface height minus its own height', () => {
		const c = chunkWith((set) => { for (let y = 0; y <= 9; y++) set(0, y, 0, 'stone'); set(0, 10, 0, 'dirt'); });
		const h = histograms();
		addChunkDepths(c, h, WATER);
		expect(h[id('dirt')][0]).toBe(1); // the surface itself
		expect(h[id('stone')][1]).toBe(1); // y 9, one under the surface
		expect(h[id('stone')][10]).toBe(1); // y 0
		expect(h[id('stone')].reduce((a, b) => a + b, 0)).toBe(10);
	});

	it('water is not the surface: a cell under water is measured from the ground', () => {
		const c = chunkWith((set) => { for (let y = 0; y <= 4; y++) set(0, y, 0, 'stone'); set(0, 5, 0, 'sand'); for (let y = 6; y <= 8; y++) set(0, y, 0, 'water'); });
		const h = histograms();
		addChunkDepths(c, h, WATER);
		expect(h[id('sand')][0]).toBe(1); // the sand is the surface (the water above it is skipped), not 3 deep
		expect(h[id('stone')][1]).toBe(1);
		expect(h[id('water')].reduce((a, b) => a + b, 0)).toBe(3); // the water cells are counted too, at depth 0 (never negative)
		expect(h[id('water')][0]).toBe(3);
	});

	it('a tree is surface: the top leaf is depth 0 and the trunk is under it', () => {
		const c = chunkWith((set) => { set(0, 0, 0, 'stone'); set(0, 1, 0, 'grass_block'); set(0, 2, 0, 'oak_log'); set(0, 3, 0, 'oak_log'); set(0, 4, 0, 'oak_leaves'); });
		const h = histograms();
		addChunkDepths(c, h, WATER);
		expect(h[id('oak_leaves')][0]).toBe(1);
		expect(h[id('oak_log')][1]).toBe(1);
		expect(h[id('oak_log')][2]).toBe(1);
		expect(h[id('grass_block')][3]).toBe(1);
	});

	it('air is never counted, and an empty column adds nothing', () => {
		const h = histograms();
		addChunkDepths(new Chunk(0, 0, 256), h, WATER);
		expect(h.every((x) => x.every((v) => v === 0))).toBe(true);
	});
});
