import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { Chunk } from '../chunk';
import { generateChunk, worldProfile } from '../generation';
import { spawnV3 } from './spawn';

/**
 * Generator v3 is FROZEN (planet spec §A5, §7 test 1). v3 worlds store only edited chunks and rebuild every other
 * chunk from the seed, so one changed block here moves terrain under a child's builds. These literals were generated
 * at main bc8e007 (2026-10-04): per seed, SHA-256 over the raw bytes (Uint16Array, little-endian) of all 1024 chunks
 * in the order cx 0..31 outer, cz 0..31 inner, each generated through the `generateChunk` dispatcher with gen 3.
 * NEVER regenerate these values to make the test pass.
 */
const FROZEN: Record<number, string> = {
	1: '69f09ba2b4bcd0bbed43ad8e654c3f921455a83bba6a867e3e10e818c24f82c7',
	2: '84fe603ecc36a2a14c3f9f46066704281b1cf6a2b0960e86675e8ca4870cbabc',
	12345: '4ae4462059356e4caa00071da185630a21cc139ad3b52bd375ee368a0d564fdf',
};
const SPAWN: Record<number, object> = {
	1: { x: 287, z: 344, h: 135, buildable: 0.5264473136193253, ringsSearched: 88, work: 52546, pass: 1 },
	2: { x: 277, z: 281, h: 148, buildable: 0.4785506039150354, ringsSearched: 25, work: 22874, pass: 1 },
	12345: { x: 280, z: 286, h: 130, buildable: 0.5110370678883799, ringsSearched: 30, work: 25656, pass: 1 },
};

describe('generator v3 is frozen', () => {
	for (const seed of [1, 2, 12345]) {
		it(`seed ${seed}: all 1024 chunks and the spawn are byte-identical to main`, () => {
			const h = createHash('sha256');
			for (let cx = 0; cx < 32; cx++) for (let cz = 0; cz < 32; cz++) {
				const c = new Chunk(cx, cz, 256); generateChunk(c, seed, 3);
				h.update(new Uint8Array(c.blocks.buffer, c.blocks.byteOffset, c.blocks.byteLength));
			}
			expect(h.digest('hex')).toBe(FROZEN[seed]);
			expect(spawnV3(seed)).toEqual(SPAWN[seed]);
		}, 60_000);
	}
	it('keeps its 256-high profile', () => expect(worldProfile(3)).toEqual({ height: 256 }));
});
