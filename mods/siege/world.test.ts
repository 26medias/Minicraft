import { describe, it, expect } from 'vitest';
import pack from './pack';
import { Chunk } from '../../src/engine/world/chunk';
import { V3 } from '../../src/engine/world/v3/blocks';
import { generateChunkV3 } from '../../src/engine/world/v3/generate';
import { spawnV3 } from '../../src/engine/world/v3/spawn';

/**
 * The first defence needs moss and iron, and a child at spawn must be able to find them (spec B section 10.3): on the CI seeds
 * moss is within 64 blocks of spawn and iron ore within 45. Distance is the straight line from the spawn point (3D, so a cave
 * below counts as far as it really is). The chunks are the 9 x 9 around spawn: 4 chunks reach 64 blocks on every side.
 */
const CI_SEEDS = [1, 2, 3, 5, 8, 13, 21, 34];
const MOSS_MAX = 64, IRON_MAX = 45;
const IRON = new Set<number>([V3.iron_ore, V3.deepslate_iron_ore]);

function nearest(seed: number): { moss: number; iron: number } {
	const s = spawnV3(seed);
	let moss = Infinity, iron = Infinity;
	for (let cz = (s.z >> 4) - 4; cz <= (s.z >> 4) + 4; cz++) for (let cx = (s.x >> 4) - 4; cx <= (s.x >> 4) + 4; cx++) {
		if (cx < 0 || cz < 0 || cx > 31 || cz > 31) continue;
		// A chunk whose nearest column is farther than the biggest radius cannot hold a hit.
		const gx = Math.max(cx * 16 - s.x, 0, s.x - (cx * 16 + 15)), gz = Math.max(cz * 16 - s.z, 0, s.z - (cz * 16 + 15));
		if (Math.hypot(gx, gz) > MOSS_MAX) continue;
		const c = new Chunk(cx, cz, 256);
		generateChunkV3(c, seed);
		for (let y = 0; y < 256; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
			const v = c.blocks[y * 256 + lz * 16 + lx];
			if (v !== V3.moss_block && !IRON.has(v)) continue;
			const d = Math.hypot(cx * 16 + lx - s.x, y - s.h, cz * 16 + lz - s.z);
			if (v === V3.moss_block) moss = Math.min(moss, d);
			else iron = Math.min(iron, d);
		}
	}
	return { moss, iron };
}

describe('the first defence is within reach of spawn (CI seeds)', () => {
	it('the recipes ask for the blocks the world has', () => {
		// Ties this test to the pack: if the first defence stops using moss and iron, the world numbers below stop being the right ones.
		const turret = pack.recipes.find((r) => r.id === 'siege_berry_turret')!;
		expect(turret.needs.flatMap((n) => n.anyOf)).toEqual(['moss_block', 'iron_ore', 'deepslate_iron_ore']);
	});

	it(`moss within ${MOSS_MAX} blocks and iron ore within ${IRON_MAX} of spawn on seeds ${CI_SEEDS.join(', ')}`, () => {
		const rows = CI_SEEDS.map((seed) => ({ seed, ...nearest(seed) }));
		console.log('nearest moss / iron from spawn:', rows.map((r) => `${r.seed}: ${r.moss.toFixed(1)} / ${r.iron.toFixed(1)}`).join('; '));
		for (const r of rows) {
			expect(r.moss, `seed ${r.seed} moss`).toBeLessThanOrEqual(MOSS_MAX);
			expect(r.iron, `seed ${r.seed} iron`).toBeLessThanOrEqual(IRON_MAX);
		}
	}, 60_000);
});
