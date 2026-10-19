import { Chunk } from '../../engine/world/chunk';
import { generateChunkV3 } from '../../engine/world/v3/generate';
import { BLOCKS } from '../blocks.data';

/** The sample the spec measured: 3 seeds x 576 chunks (24 x 24). The four never-written ores were absent from all of it. */
export const SAMPLE_SEEDS = [1, 2, 3];
export const SAMPLE_CHUNKS = 24;

let cache: ReadonlySet<string> | null = null;

/** The names of every block worldgen v3 really writes in the sample (air, water, lava and bedrock included). Cached for the test process. */
export function generatedBlockNames(): ReadonlySet<string> {
	if (cache) return cache;
	const seen = new Uint8Array(BLOCKS.length);
	for (const seed of SAMPLE_SEEDS) {
		for (let cx = 0; cx < SAMPLE_CHUNKS; cx++) {
			for (let cz = 0; cz < SAMPLE_CHUNKS; cz++) {
				const c = new Chunk(cx, cz, 256);
				generateChunkV3(c, seed);
				for (let i = 0; i < c.blocks.length; i++) seen[c.blocks[i]] = 1;
			}
		}
	}
	const names = new Set<string>();
	for (let id = 0; id < seen.length; id++) if (seen[id]) names.add(BLOCKS[id].name);
	cache = names;
	return names;
}
