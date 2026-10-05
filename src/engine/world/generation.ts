import type { Chunk } from './chunk';
import { isLiquid } from '../../data/blocks.data';
import type { WorldHeight } from './coords';
import { generateChunkV1, SEA_LEVEL_V1 } from './generation.v1';
import { generateChunkV2 } from './generation.v2';
import { generateChunkV3, generateChunkV4 } from './v3/generate';

/** Kept for callers of the old name; v1 sea level. */
export const SEA_LEVEL = SEA_LEVEL_V1;

export const NEWEST_GEN_VERSION = 3;

/** Planet worlds (spec §A1): worlds from generator 3 on wrap east–west; v1/v2 worlds keep their edge walls. Derived, never stored. */
export function worldWraps(genVersion: number): boolean {
	return genVersion >= 3;
}

/** The generators this build can run. A world with any other `genVersion` is refused before anything is written (planet spec §A6). */
export function isKnownGen(g: unknown): g is 1 | 2 | 3 | 4 {
	return g === 1 || g === 2 || g === 3 || g === 4;
}

/** Consulted ONLY at world creation. A stored record's own `height` is authoritative afterwards. */
export function worldProfile(genVersion: number): { height: WorldHeight } {
	if (genVersion === 1) return { height: 64 };
	if (genVersion === 2) return { height: 256 };
	if (genVersion === 3) return { height: 256 };
	if (genVersion === 4) return { height: 256 };
	throw new RangeError(`Unknown generator version ${genVersion}`);
}

export function generateChunk(chunk: Chunk, seed: number, genVersion = 1): void {
	const { height } = worldProfile(genVersion);
	if (chunk.height !== height) throw new RangeError(`generator v${genVersion} needs a ${height}-high chunk, got ${chunk.height}`);
	if (genVersion === 1) generateChunkV1(chunk, seed);
	else if (genVersion === 2) generateChunkV2(chunk, seed);
	else if (genVersion === 3) generateChunkV3(chunk, seed);
	else generateChunkV4(chunk, seed);
	chunk.hasLiquid = anyLiquid(chunk.blocks);
}

/** One pass over the chunk (≈ 0.1 ms); the flag gates the liquid-frontier rescan (spec §3.E). */
export function anyLiquid(blocks: Uint16Array): boolean {
	for (let i = 0; i < blocks.length; i++) if (isLiquid(blocks[i])) return true;
	return false;
}
