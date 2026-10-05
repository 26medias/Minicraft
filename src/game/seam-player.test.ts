import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Player, sanitizeSpawn, findSafeSpawn, skyCeilingY, type Keys } from './player';
import { World } from '../engine/world/world';
import { toMap } from '../ui/minimap-model';
import { indexOf, nearImageX, wrapDeltaX } from '../engine/world/coords';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import { resolveMpSpawn } from './mp-spawn';

const FWD = new THREE.Vector3(0, 0, -1);
const RIGHT = new THREE.Vector3(1, 0, 0);
const STONE = BLOCK_BY_NAME['stone'].id;
const left = (): Keys => ({ forward: false, back: false, left: true, right: false, jump: false });
const wrapWorld = () => new World(1, { height: 256, genVersion: 3, saveVersion: 3 });

describe('the player across the seam (spec §A4)', () => {
	// Red on main: sanitizeSpawn clamps x to 0.5 (the invisible wall).
	it('flying west from x = 0.2 comes out at x ≈ 511.x on a wrap world', () => {
		const w = wrapWorld();
		const p = new Player([0.2, 200, 300.5], w.height);
		p.toggleFly();
		for (let i = 0; i < 6; i++) p.update(1 / 20, w, left(), FWD, RIGHT);
		expect(p.position[0]).toBeGreaterThan(505);
		expect(p.position[0]).toBeLessThan(512);
	});
	it('a walled world (v2) still clamps at 0.5', () => {
		const w = new World(1, { height: 256, genVersion: 2 });
		const p = new Player([0.7, 200, 300.5], w.height);
		p.toggleFly();
		for (let i = 0; i < 6; i++) p.update(1 / 20, w, left(), FWD, RIGHT);
		expect(p.position[0]).toBe(0.5);
	});
	// Red on main: the 3rd argument does not exist (x clamps to 0.5 / 511.5, the ceiling is always 312).
	it('sanitizeSpawn wraps x (never 512), clamps z, and honours an explicit ceiling', () => {
		expect(sanitizeSpawn([-0.25, 100, 600], 256, { wraps: true })).toEqual([511.75, 100, 511.5]);
		expect(sanitizeSpawn([512, 100, 5], 256, { wraps: true })[0]).toBe(0);
		expect(sanitizeSpawn([-1e-14, 100, 5], 256, { wraps: true })[0]).toBe(0);
		expect(sanitizeSpawn([-0.25, 100, 5], 256)).toEqual([0.5, 100, 5]);
		expect(sanitizeSpawn([5, 900, 5], 256, { wraps: true, ceiling: 600 })[1]).toBe(600);
		expect(sanitizeSpawn([5, 900, 5], 256, { wraps: true })[1]).toBe(skyCeilingY(256));
	});
	// Red on main: there is no ceiling field, so the clamp drops him to skyCeilingY(256) = 312.
	it('Player.ceiling, when set, is the clamp', () => {
		const w = wrapWorld();
		const p = new Player([100.5, 200, 300.5], w.height); // the constructor clamps to 312: place him after
		p.ceiling = 600;
		p.position = [100.5, 590, 300.5];
		p.toggleFly();
		p.update(1 / 20, w, { forward: true, back: false, left: false, right: false, jump: false }, new THREE.Vector3(0, 1, 0), RIGHT);
		expect(p.position[1]).toBeGreaterThan(590);
		expect(p.position[1]).toBeLessThanOrEqual(600);
	});
	// Columns x 0..5 of chunk 0 (z 288..319) are emptied top to bottom, so the nearest ground to (0.5, 300.5) is
	// across the seam at x = 511. Red on main: the spiral skips nx < 0 and walks east to x = 6.5. Red on a build that
	// forgets canonX in the return: x = -0.5.
	it('findSafeSpawn near the seam finds the ground across it and returns canonical x', () => {
		const w = wrapWorld();
		for (const cz of [18, 19]) {
			const c = w.ensureChunk(0, cz);
			for (let y = 0; y < 256; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx <= 5; lx++) c.blocks[indexOf(lx, y, lz)] = AIR;
		}
		const s = findSafeSpawn(w, [0.5, 255, 300.5]);
		expect(s[0]).toBe(511.5);
		expect(Math.abs(s[2] - 300.5)).toBeLessThanOrEqual(1);
	});
});

describe('multiplayer "near" spawn onto a friend across the seam (header Review Focus #5)', () => {
	// The friend stands at x = 511.8 facing east (+x), on a stone floor that runs across the seam. Red on main:
	// inBounds(514…517) is false for every forward spot, so the kid lands ON the friend (x = 511.8, 0 blocks away).
	it('lands canonical, 3–6 blocks away by wrapped distance, across the seam', () => {
		const w = wrapWorld();
		const CZ = 18, z = CZ * 16 + 8;
		for (const cx of [30, 31, 0, 1]) {
			const c = w.ensureChunk(cx, CZ);
			c.blocks.fill(AIR); c.fluidMeta.clear(); c.liquidFrontier.clear(); c.hasLiquid = false;
			for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) c.blocks[indexOf(lx, 99, lz)] = STONE;
		}
		const r = resolveMpSpawn(w, 1, { mode: 'near', x: 511.8, y: 100, z: z + 0.5, yaw: -Math.PI / 2, pitch: 0 });
		expect(r.pos[0]).toBeGreaterThanOrEqual(0);
		expect(r.pos[0]).toBeLessThan(512);
		expect(r.pos[0]).not.toBe(0.5);
		const d = Math.hypot(wrapDeltaX(r.pos[0] - 511.8), r.pos[2] - (z + 0.5));
		expect(d).toBeGreaterThanOrEqual(3);
		expect(d).toBeLessThanOrEqual(6);
		expect(r.pos[1]).toBe(100);
	});
});

describe('minimap marker across the seam', () => {
	// Pins the helper drawDot uses (`nearImageX(o.x, px, wraps)`); the one-line call in drawDot is checked in review.
	// Red with the raw o.x: a friend 2 blocks east across the seam is pinned to the west rim.
	it('a friend at x = 1 seen from x = 511 is 2 blocks east, not 510 west', () => {
		const px = 511;
		const p = toMap(px, 300, 0, nearImageX(1, px, true), 300, 48, 60);
		expect(p.clamped).toBe(false);
		expect(p.x).toBeGreaterThan(0);
		expect(toMap(px, 300, 0, nearImageX(1, px, false), 300, 48, 60).clamped).toBe(true);
	});
});
