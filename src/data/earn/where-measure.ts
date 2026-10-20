/**
 * Measures where each block lies in the real worldgen: the numbers behind `where.data.ts`. Used by scripts/earn-where.ts (writes the data)
 * and by where.data.test.ts (checks the data still matches worldgen). It imports the engine, so nothing in the game bundle may import it.
 *
 * For each column the surface is the highest cell that is not air and not water; a cell's depth is surfaceY - y. A water cell above the
 * surface would be negative, so it counts as 0 (water is never in the where table; every other cell is at or below the surface).
 */
import { AIR, BLOCKS, BLOCK_BY_NAME } from '../blocks.data';
import { Chunk } from '../../engine/world/chunk';
import { generateChunkV3 } from '../../engine/world/v3/generate';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z, indexOf } from '../../engine/world/coords';
import { SURFACE_NEAR, medianOf, type WhereStats } from './where';

const HEIGHT = 256;

/** Adds the depth of every non-air cell of one chunk to `hist` (one histogram per block id, index = depth). */
export function addChunkDepths(c: Chunk, hist: Uint32Array[], water: number): void {
	for (let x = 0; x < CHUNK_SIZE_X; x++) {
		for (let z = 0; z < CHUNK_SIZE_Z; z++) {
			let top = -1;
			for (let y = HEIGHT - 1; y >= 0; y--) {
				const id = c.blocks[indexOf(x, y, z)];
				if (id !== AIR && id !== water) { top = y; break; }
			}
			if (top < 0) continue;
			for (let y = 0; y < HEIGHT; y++) {
				const id = c.blocks[indexOf(x, y, z)];
				if (id !== AIR) hist[id][Math.max(0, top - y)]++;
			}
		}
	}
}

/** Stats for every block name that appears (air is never counted; water is), over `seeds` x `size` x `size` chunks. */
export function measureWhere(seeds: readonly number[], size: number): { chunks: number; stats: Map<string, WhereStats> } {
	const water = BLOCK_BY_NAME['water'].id;
	const hist: Uint32Array[] = BLOCKS.map(() => new Uint32Array(HEIGHT));
	let chunks = 0;
	for (const seed of seeds) {
		for (let cx = 0; cx < size; cx++) {
			for (let cz = 0; cz < size; cz++) {
				const c = new Chunk(cx, cz, HEIGHT);
				generateChunkV3(c, seed);
				chunks++;
				addChunkDepths(c, hist, water);
			}
		}
	}
	const stats = new Map<string, WhereStats>();
	for (const b of BLOCKS) {
		if (b === undefined) continue;
		const h = hist[b.id];
		let cells = 0;
		let near = 0;
		for (let d = 0; d < HEIGHT; d++) { cells += h[d]; if (d <= SURFACE_NEAR) near += h[d]; }
		if (cells > 0) stats.set(b.name, { cells, chunks, near, median: medianOf(h) });
	}
	return { chunks, stats };
}
