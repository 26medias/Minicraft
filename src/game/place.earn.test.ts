import { describe, it, expect } from 'vitest';
import { makeLoop } from './test-loop';
import { tryPlace } from './place';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import type { VoxelHit } from '../engine/input/raycast';

const id = (n: string) => BLOCK_BY_NAME[n].id;
const dirt = id('dirt'), cobble = id('cobblestone');

/** The fixture of place.test.ts: a flying player in the cleared chunk, a dirt block to build on. */
function fixture() {
	const h = makeLoop({ lights: null });
	h.player.flying = true;
	h.player.position = [264.5, 40, 270.5];
	h.world.setBlock(264, 38, 268, dirt);
	return h;
}
const base: VoxelHit = { x: 264, y: 38, z: 268, face: 'py', distance: 3 };

describe("tryPlace in 'earn' mode (earn-every-block spec §2)", () => {
	it('refuses cobblestone at count 0 and places it when he holds one; the count goes to 0', () => {
		// Catches: a place path that still reads the boolean (cobblestone would place free).
		const { loop, world, player } = fixture();
		player.hotbar = [cobble, AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		player.selected = 0;
		const place = () => tryPlace({ loop, world, player, hit: base, shift: false, mustMine: 'earn', lampColor: '#ffffff' });
		expect(place()).toEqual({ ok: false, reason: 'no-count' });
		expect(world.getBlock(264, 39, 268)).toBe(AIR);
		player.inventory = { cobblestone: 1 };
		expect(place()).toEqual({ ok: true });
		expect(world.getBlock(264, 39, 268)).toBe(cobble);
		expect(player.inventory).toEqual({ cobblestone: 0 });
	}, 30_000);

	it('the same cobblestone is free in the old must-mine mode and writes no key', () => {
		const { loop, world, player } = fixture();
		player.hotbar = [cobble, AIR, AIR, AIR, AIR, AIR, AIR, AIR, AIR];
		player.selected = 0;
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: true, lampColor: '#ffffff' })).toEqual({ ok: true });
		expect(player.inventory).toEqual({});
	});
});
