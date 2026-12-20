import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
	Player,
	type Keys,
	VOID_FLOOR_Y,
	skyCeilingY,
	sanitizeSpawn,
	findSafeSpawn,
} from './player';
import { World } from '../engine/world/world';
import { wrapDeltaX } from '../engine/world/coords';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';

const stone = BLOCK_BY_NAME['stone'].id;
const FWD = new THREE.Vector3(0, 0, -1);
const RIGHT = new THREE.Vector3(1, 0, 0);

function noKeys(): Keys {
	return {
		forward: false,
		back: false,
		left: false,
		right: false,
		jump: false,
	};
}

describe('Player fly mode', () => {
	it('walking player accumulates downward vy from gravity', () => {
		const w = new World(1);
		const p = new Player([100, 60, 100]);
		const startVy = p.vy;
		p.update(0.1, w, noKeys(), FWD, RIGHT);
		expect(p.vy).toBeLessThan(startVy);
	});

	it('flying player does not accumulate gravity', () => {
		const w = new World(1);
		const p = new Player([100, 60, 100]);
		p.toggleFly();
		p.update(0.1, w, noKeys(), FWD, RIGHT);
		expect(p.vy).toBe(0);
	});

	it('toggleFly zeroes vy on both transitions', () => {
		const p = new Player([100, 60, 100]);
		p.vy = -12;
		p.toggleFly();
		expect(p.vy).toBe(0);
		p.vy = 7;
		p.toggleFly();
		expect(p.vy).toBe(0);
	});

	it('flying horizontal speed equals WALK_SPEED * flySpeedTier', () => {
		const w = new World(1);
		// Ground: walking speed over 1 second. Place a floor so gravity doesn't move us.
		for (let dx = -5; dx <= 5; dx++)
			for (let dz = -5; dz <= 5; dz++) w.setBlock(100 + dx, 59, 100 + dz, stone);
		const pw = new Player([100, 60, 100]);
		pw.update(1.0, w, { ...noKeys(), forward: true }, FWD, RIGHT);
		const walkDz = pw.position[2] - 100;

		const pf = new Player([100, 60, 100]);
		pf.toggleFly();
		pf.update(1.0, w, { ...noKeys(), forward: true }, FWD, RIGHT);
		const flyDzTier2 = pf.position[2] - 100;
		expect(flyDzTier2).toBeCloseTo(walkDz * 2, 3);

		pf.adjustFlySpeed(+3); // tier 2 → 5
		const before = pf.position[2];
		pf.update(1.0, w, { ...noKeys(), forward: true }, FWD, RIGHT);
		const flyDzTier5 = pf.position[2] - before;
		expect(flyDzTier5).toBeCloseTo(walkDz * 5, 3);
	});

	it('adjustFlySpeed clamps to [1, 5] while flying, no-op when not flying', () => {
		const p = new Player([100, 60, 100]);
		p.adjustFlySpeed(+1);
		expect(p.flySpeedTier).toBe(2); // no-op when not flying

		p.toggleFly();
		expect(p.flySpeedTier).toBe(2);
		p.adjustFlySpeed(+5);
		expect(p.flySpeedTier).toBe(5);
		p.adjustFlySpeed(+1);
		expect(p.flySpeedTier).toBe(5);
		p.adjustFlySpeed(-10);
		expect(p.flySpeedTier).toBe(1);
		p.adjustFlySpeed(-1);
		expect(p.flySpeedTier).toBe(1);
	});

	it('flying player still collides with walls (no clipping)', () => {
		const w = new World(1, { height: 64 });
		// Wall at x=102 across a vertical strip.
		for (let dy = 59; dy <= 63; dy++) w.setBlock(102, dy, 100, stone);
		const p = new Player([100, 60, 99.7]);
		p.toggleFly();
		// Push +X hard for 1 second; should stop before x=102.
		p.update(1.0, w, { ...noKeys(), right: true }, FWD, RIGHT);
		expect(p.position[0]).toBeLessThan(102);
	});
});

describe('Player swim mode', () => {
	const water = BLOCK_BY_NAME['water'].id;

	it('swimming is false by default', () => {
		const p = new Player([100, 60, 100]);
		expect(p.swimming).toBe(false);
	});

	it('swimming activates when eye voxel is water', () => {
		const w = new World(1);
		const p = new Player([100, 60, 100]);
		w.setBlock(100, 61, 100, water);
		p.update(0.01, w, noKeys(), FWD, RIGHT);
		expect(p.swimming).toBe(true);
	});

	it('swimming deactivates when eye leaves water', () => {
		const w = new World(1);
		const p = new Player([100, 60, 100]);
		w.setBlock(100, 61, 100, water);
		p.update(0.01, w, noKeys(), FWD, RIGHT);
		expect(p.swimming).toBe(true);
		w.setBlock(100, 61, 100, 0);
		p.update(0.01, w, noKeys(), FWD, RIGHT);
		expect(p.swimming).toBe(false);
	});

	it('swimming disables gravity accumulation', () => {
		const w = new World(1);
		const p = new Player([100, 60, 100]);
		w.setBlock(100, 61, 100, water);
		p.vy = 0;
		p.update(0.1, w, noKeys(), FWD, RIGHT);
		expect(p.vy).toBe(0);
	});
});

describe('Player jump on ground', () => {
	it('Space on solid ground produces positive vy', () => {
		const w = new World(1);
		// Place a floor so the player is grounded.
		for (let dx = -2; dx <= 2; dx++)
			for (let dz = -2; dz <= 2; dz++) w.setBlock(100 + dx, 59, 100 + dz, stone);
		const p = new Player([100, 60, 100]);
		// Settle onto the floor with one small tick (no jump).
		p.update(0.01, w, noKeys(), FWD, RIGHT);
		expect(p.grounded).toBe(true);
		// Now press Space — vy must become positive.
		p.update(0.01, w, { ...noKeys(), jump: true }, FWD, RIGHT);
		expect(p.vy).toBeGreaterThan(0);
	});
});

describe('Player cursor-directed movement', () => {
	const water = BLOCK_BY_NAME['water'].id;

	it('in fly mode, W uses full 3D camera forward (pitch down → descend)', () => {
		const w = new World(1);
		const p = new Player([100, 60, 100]);
		p.toggleFly();
		const fwd3D = new THREE.Vector3(0, -0.707, -0.707); // 45° down
		p.update(0.1, w, { ...noKeys(), forward: true }, fwd3D, RIGHT);
		expect(p.position[1]).toBeLessThan(60);
		expect(p.position[2]).toBeLessThan(100);
	});

	it('in fly mode, strafe is horizontal (no Y change)', () => {
		const w = new World(1);
		const p = new Player([100, 60, 100]);
		p.toggleFly();
		const fwd3D = new THREE.Vector3(0, -0.707, -0.707);
		const right = new THREE.Vector3(1, 0, 0);
		p.update(0.1, w, { ...noKeys(), right: true }, fwd3D, right);
		expect(p.position[1]).toBeCloseTo(60, 2);
	});

	it('swim speed is 60% of walk speed', () => {
		const w = new World(1, { height: 64 });
		for (let y = 58; y <= 63; y++) w.setBlock(100, y, 100, water);
		const p = new Player([100, 60, 100]);
		p.update(0.01, w, noKeys(), FWD, RIGHT);
		expect(p.swimming).toBe(true);
		const before = p.position[2];
		p.update(1.0, w, { ...noKeys(), forward: true }, FWD, RIGHT);
		const dz = Math.abs(p.position[2] - before);
		// WALK_SPEED = 5, swim = 3.0 over 1 second. Tolerance allows small physics variance.
		expect(dz).toBeGreaterThan(2.5);
		expect(dz).toBeLessThan(3.5);
	});

	it('Space jumps out of shallow water (feet in liquid, eye in air)', () => {
		const w = new World(1);
		const water = BLOCK_BY_NAME['water'].id;
		// Solid floor at y=29; water at y=30; player feet at y=30 (in water), eye at y=31.6 (above water).
		w.setBlock(100, 29, 100, BLOCK_BY_NAME['stone'].id);
		w.setBlock(100, 30, 100, water);
		const p = new Player([100, 30, 100]);
		p.update(0.01, w, noKeys(), FWD, RIGHT);
		expect(p.swimming).toBe(false);
		// Before jump
		expect(p.vy).toBeLessThanOrEqual(0);
		// Press Space — vy should become positive.
		p.update(0.01, w, { ...noKeys(), jump: true }, FWD, RIGHT);
		expect(p.vy).toBeGreaterThan(0);
	});
});

describe('Player world bounds', () => {
	function openWorld(): World {
		const w = new World(1);
		const c = w.ensureChunk(16, 16);
		c.blocks.fill(AIR);
		return w;
	}
	const noKeys: Keys = { forward: false, back: false, left: false, right: false, jump: false };
	const fwd = new THREE.Vector3(0, 0, -1);
	const right = new THREE.Vector3(1, 0, 0);

	it('stops falling at the void floor instead of dropping forever', () => {
		const p = new Player([260, 40, 260]);
		const w = openWorld();
		// No ground anywhere: without a floor this falls without limit.
		for (let i = 0; i < 2000; i++) p.update(1 / 60, w, noKeys, fwd, right);
		expect(p.position[1]).toBeGreaterThanOrEqual(VOID_FLOOR_Y);
		expect(Number.isFinite(p.position[1])).toBe(true);
	});

	it('can still see the world from the void floor', () => {
		// The floor must be close enough that the terrain above stays in view.
		expect(VOID_FLOOR_Y).toBeGreaterThan(-64);
		expect(VOID_FLOOR_Y).toBeLessThan(0);
	});

	it('does not let the player fly above the sky ceiling', () => {
		const p = new Player([260, 40, 260]);
		p.flying = true;
		const w = openWorld();
		for (let i = 0; i < 4000; i++) {
			p.vy = 20;
			p.update(1 / 60, w, { ...noKeys, jump: true }, fwd, right);
		}
		expect(p.position[1]).toBeLessThanOrEqual(skyCeilingY(64));
	});

	it('keeps the player inside the horizontal world bounds', () => {
		const p = new Player([600, 40, -30]);
		p.update(1 / 60, openWorld(), noKeys, fwd, right);
		expect(Number.isFinite(p.position[0])).toBe(true);
		expect(p.position[0]).toBeGreaterThanOrEqual(0);
		expect(p.position[0]).toBeLessThanOrEqual(512);
		expect(p.position[2]).toBeGreaterThanOrEqual(0);
		expect(p.position[2]).toBeLessThanOrEqual(512);
	});

	it('repairs a saved position that is already out of bounds', () => {
		// Noah's world was saved at y = -193917 after falling out of the map.
		const p = new Player(sanitizeSpawn([282.3, -193917.6, 512.87]));
		expect(p.position[1]).toBeGreaterThanOrEqual(VOID_FLOOR_Y);
		expect(p.position[1]).toBeLessThanOrEqual(skyCeilingY(64));
		expect(p.position[2]).toBeLessThan(512);
		expect(p.position[2]).toBeGreaterThanOrEqual(0);
	});
});

describe('findSafeSpawn', () => {
	it('drops the player onto the surface of their saved column', () => {
		const w = new World(1);
		const c = w.ensureChunk(16, 16);
		c.blocks.fill(AIR);
		// solid floor at y=20 across the chunk
		for (let x = 0; x < 16; x++)
			for (let z = 0; z < 16; z++) w.setBlock(256 + x, 20, 256 + z, stone);

		const p = findSafeSpawn(w, [260.5, 55, 260.5]);
		expect(p[1]).toBe(21);
		expect(p[0]).toBe(260.5);
		expect(p[2]).toBe(260.5);
	});

	it('rescues a position that has no ground under it', () => {
		const w = new World(1);
		const c = w.ensureChunk(16, 16);
		c.blocks.fill(AIR);
		for (let x = 0; x < 16; x++)
			for (let z = 0; z < 16; z++) w.setBlock(256 + x, 20, 256 + z, stone);

		// Saved far outside the map, below the world — Noah's actual broken save.
		const p = findSafeSpawn(w, [282.3, -193917.6, 512.87]);
		expect(p[1]).toBeGreaterThan(VOID_FLOOR_Y);
		expect(p[1]).toBeLessThanOrEqual(skyCeilingY(64));
		expect(p[0]).toBeLessThanOrEqual(511.5);
		expect(p[2]).toBeLessThanOrEqual(511.5);
	});

	it('finds ground in a neighbouring column when the exact one is empty', () => {
		const w = new World(1);
		const c = w.ensureChunk(16, 16);
		c.blocks.fill(AIR);
		// A single solid block a few columns away.
		w.setBlock(264, 25, 264, stone);

		const p = findSafeSpawn(w, [260.5, 40, 260.5]);
		expect(p[1]).toBe(26);
		expect(Math.abs(p[0] - 264.5)).toBeLessThan(0.01);
		expect(Math.abs(p[2] - 264.5)).toBeLessThan(0.01);
	});
});

describe('Player at height 256', () => {
	it('ceiling scales with world height', () => {
		expect(skyCeilingY(64)).toBe(120);
		expect(skyCeilingY(256)).toBe(312);
	});
	it('sanitizeSpawn clamps y to the ceiling for the given height', () => {
		expect(sanitizeSpawn([10, 1000, 10], 256)[1]).toBe(312);
		expect(sanitizeSpawn([10, 1000, 10])[1]).toBe(120);
	});
	it('a flying player in a tall world is stopped at 312, not 120', () => {
		const w = new World(1, { height: 256 });
		const c = w.ensureChunk(16, 16); c.blocks.fill(AIR); c.lights.fill(0); c.liquidFrontier.clear();
		const p = new Player([260, 200, 260], 256);
		p.toggleFly();
		// Fly mode is cursor-driven: look straight up and hold forward to ascend.
		const keys = noKeys();
		keys.forward = true;
		const up = new THREE.Vector3(0, 1, 0);
		for (let i = 0; i < 400; i++) p.update(0.05, w, keys, up, RIGHT);
		expect(p.position[1]).toBeGreaterThan(200);
		expect(p.position[1]).toBeLessThanOrEqual(skyCeilingY(256));
		expect(p.position[1]).toBe(skyCeilingY(256));
	});
	it('findSafeSpawn searches the whole 256 column and lands on a platform at y=200', () => {
		const w = new World(1, { height: 256 });
		const c = w.ensureChunk(16, 16); c.blocks.fill(AIR); c.lights.fill(0); c.liquidFrontier.clear();
		w.setBlock(260, 200, 260, stone);
		expect(findSafeSpawn(w, [260.5, 250, 260.5])).toEqual([260.5, 201, 260.5]);
		// From below the platform with nothing under: search from the top of the column finds it too.
		expect(findSafeSpawn(w, [260.5, 5, 260.5])[1]).toBe(201);
	});
	it('spawn on a fresh v2 world lands on the generated surface, not y=60', () => {
		// pinned to genVersion 2: this test is about v2 terrain, not the newest generator
		const w = new World(99, { height: 256, genVersion: 2 });
		const [, y] = findSafeSpawn(w, [256.5, w.height - 1, 256.5]);
		expect(y).toBeGreaterThanOrEqual(115);
		expect(y).toBeLessThanOrEqual(131);
	});
});

describe('below the world floor (Noah #1 ended up under the bedrock)', () => {
	it('in a tall world (unbreakable bedrock at y 0) a player below y 0 is moved back to the surface of his column', () => {
		const w = new World(1, { height: 256 });
		const p = new Player([300.5, 60, 300.5]);
		p.position = [300.5, -10, 300.5];
		p.update(0.05, w, noKeys(), FWD, RIGHT);
		expect(p.position[1]).toBeGreaterThan(100); // the tall placeholder generator's surface is 114..130
		expect(w.getBlock(300, Math.floor(p.position[1]) - 1, 300)).not.toBe(AIR); // standing on ground
	});

	it('in an old 64-high world the void below y 0 is unchanged (he flies back up through the hole he dug)', () => {
		const w = new World(1, { height: 64 });
		const p = new Player([300.5, 40, 300.5]);
		p.position = [300.5, -10, 300.5];
		p.update(0.05, w, noKeys(), FWD, RIGHT);
		expect(p.position[1]).toBeLessThan(0);
	});
});

describe('planet ceiling and vertical boost', () => {
	const up = new THREE.Vector3(0, 1, 0);
	const fwdKeys = (): Keys => ({ ...noKeys(), forward: true });

	it('flies straight up to 600 in about 12 s at the default tier on a planet world, and stops there', () => {
		const world = World.create(3); // a gen >= 3 world: wraps
		const p = new Player([256.5, 140, 256.5], world.height);
		p.flying = true;
		p.ceiling = 600;
		p.planetBoost = true;
		let t = 0;
		while (p.position[1] < 599.9 && t < 30) { p.update(1 / 60, world, fwdKeys(), up, RIGHT); t += 1 / 60; }
		expect(t).toBeGreaterThan(10);
		expect(t).toBeLessThan(13.5);
		for (let i = 0; i < 60; i++) p.update(1 / 60, world, fwdKeys(), up, RIGHT);
		expect(p.position[1]).toBe(600);
	});

	it('keeps today\u2019s 312 ceiling and plain speed without the planet flags', () => {
		const world = World.create(3);
		const p = new Player([256.5, 300, 256.5], world.height);
		p.flying = true;
		for (let i = 0; i < 120; i++) p.update(1 / 60, world, fwdKeys(), up, RIGHT);
		expect(p.position[1]).toBe(312);
	});

	it('never boosts sideways', () => {
		const world = World.create(3);
		const p = new Player([256.5, 140, 256.5], world.height);
		p.flying = true; p.ceiling = 600; p.planetBoost = true;
		p.position = [256.5, 500, 256.5]; // after the ceiling: the constructor clamps a spawn to today's 312
		const x0 = p.position[0];
		p.update(0.1, world, fwdKeys(), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1));
		expect(p.position[0] - x0).toBeCloseTo(1.0, 5); // 10 b/s x 0.1 s, no boost
	});

	it('a diagonal goes where he aims: a 20 degree glide from y 600 reaches y 260 within 15 % of the aimed distance', () => {
		const world = World.create(3);
		const p = new Player([256.5, 140, 256.5], world.height);
		p.flying = true; p.ceiling = 600; p.planetBoost = true;
		p.position = [256.5, 600, 256.5]; // after the ceiling: the constructor clamps a spawn to today's 312
		const a = (20 * Math.PI) / 180, aim = new THREE.Vector3(Math.cos(a), -Math.sin(a), 0);
		let travelled = 0, prev = p.position[0], t = 0;
		// Above y 256 there is only air, so nothing but the boost shapes the path (x wraps round the world on the way).
		while (p.position[1] > 260 && t < 200) {
			p.update(1 / 60, world, fwdKeys(), aim, new THREE.Vector3(0, 0, 1));
			travelled += wrapDeltaX(p.position[0] - prev);
			prev = p.position[0];
			t += 1 / 60;
		}
		const aimed = (600 - 260) / Math.tan(a);
		expect(travelled / aimed).toBeGreaterThan(0.85);
	});

	it('switching far land off while above 312 brings him down to 312 at once, still flying (Review Focus #2)', () => {
		const world = World.create(3);
		const p = new Player([256.5, 140, 256.5], world.height);
		p.flying = true; p.ceiling = 600; p.planetBoost = true;
		p.position = [256.5, 500, 256.5];
		p.update(1 / 60, world, noKeys(), up, RIGHT);
		expect(p.position[1]).toBe(500); // up there with the switch on
		p.ceiling = null; p.planetBoost = false; // what main's applyPlanet does when the switch goes off
		p.update(1 / 60, world, noKeys(), up, RIGHT);
		expect(p.position[1]).toBe(312);
		expect(p.flying).toBe(true);
		for (let i = 0; i < 60; i++) p.update(1 / 60, world, { ...fwdKeys(), jump: true }, up, RIGHT);
		expect(p.position[1]).toBe(312);
	});

	it('a save made at y 450, opened with the switch off, loads at 312 (Review Focus #3)', () => {
		expect(sanitizeSpawn([100, 450, 100], 256, { wraps: true, ceiling: 312 })[1]).toBe(312);
		expect(sanitizeSpawn([100, 450, 100], 256, { wraps: true })[1]).toBe(312);
	});
});

describe('Touch movement', () => {
	it('walks at half speed on a half deflection, even when looking down', () => {
		const world = new World(1);
		const player = new Player([100, 60, 100]);
		const touch = { stick: { x: 0, y: -0.5 }, jump: false, jumpPressed: false, sneak: false };
		const down = new THREE.Vector3(0, -0.8, -0.6);
		player.update(0.1, world, { ...noKeys(), touch }, down, RIGHT);
		expect(player.position[2]).toBeCloseTo(99.75);
	});

	it('uses the full look direction for analog flight', () => {
		const player = new Player([100, 60, 100]);
		player.toggleFly();
		const touch = { stick: { x: 0, y: -0.5 }, jump: false, jumpPressed: false, sneak: false };
		player.update(0.1, new World(1), { ...noKeys(), touch }, new THREE.Vector3(0, 0.8, -0.6), RIGHT);
		expect(player.position[1]).toBeCloseTo(60.4);
		expect(player.position[2]).toBeCloseTo(99.7);
	});

	it('consumes a short tap once even if released before the next frame', () => {
		const player = new Player([100, 60, 100]);
		player.grounded = true;
		const touch = { stick: { x: 0, y: 0 }, jump: false, jumpPressed: true, sneak: false };
		player.update(0.05, new World(1), { ...noKeys(), touch }, FWD, RIGHT);
		expect(player.vy).toBeGreaterThan(0);
		expect(touch.jumpPressed).toBe(false);
	});
});
