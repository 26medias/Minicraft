import { describe, expect, it } from 'vitest';
import { findKidBuilds, KID_BUILD_MIN, LenientOwnership } from '../../src/build/engine/kid-builds.js';
import { FakeWorld } from '../fake-port.js';

const X = 200, Z = 200;

describe("Noah's builds", () => {
	it(`a lump of ${KID_BUILD_MIN} placed blocks is a build; one block fewer is not`, () => {
		for (const n of [KID_BUILD_MIN - 1, KID_BUILD_MIN]) {
			const world = new FakeWorld();
			const y = world.surfaceY(X, Z) + 1;
			for (let i = 0; i < n; i++) world.set(X + (i % 5), y + Math.floor(i / 25), Z + Math.floor(i / 5) % 5, 'red_wool');
			const own = new LenientOwnership(world, () => ({}));
			const builds = own.refresh(world, { x: X, z: Z }, 30);
			expect(builds.length, `n=${n}`).toBe(n >= KID_BUILD_MIN ? 1 : 0);
			// A lump's cells are kid cells; stray ones count as natural ground.
			expect(own.classify(X, y, Z), `n=${n}`).toBe(n >= KID_BUILD_MIN ? 'kid' : 'natural');
			expect(own.strict(X, y, Z)).toBe('kid');
		}
	});

	it('blocks within 2 of each other belong together; a gap of 3 splits them', () => {
		const world = new FakeWorld();
		const y = world.surfaceY(X, Z) + 1;
		// Two rows of 15, 2 apart (joined): 30, a build.
		for (let i = 0; i < 15; i++) {
			world.set(X + i, y, Z, 'red_wool');
			world.set(X + i, y, Z + 2, 'red_wool');
		}
		// Two rows of 15, 3 apart (not joined): two clusters of 15, no build.
		for (let i = 0; i < 15; i++) {
			world.set(X + 40 + i, y, Z, 'red_wool');
			world.set(X + 40 + i, y, Z + 3, 'red_wool');
		}
		const own = new LenientOwnership(world, () => ({}));
		const { builds } = findKidBuilds(world, (x, yy, z) => own.strict(x, yy, z) === 'kid', { x: X + 20, z: Z }, 60);
		expect(builds.map((b) => b.cells)).toEqual([30]);
	});

	it('dug cells (air) never make a build', () => {
		const world = new FakeWorld();
		const y = world.surfaceY(X, Z);
		for (let dx = 0; dx < 6; dx++) for (let dz = 0; dz < 6; dz++) world.set(X + dx, y, Z + dz, 0);
		const own = new LenientOwnership(world, () => ({}));
		expect(own.refresh(world, { x: X, z: Z }, 30)).toEqual([]);
		expect(own.classify(X, y, Z)).toBe('natural');
	});
});
