// Toys spec §3.3: ParticleSystem.spawnFirework — a rocket 12 blocks up in 1 s, then a burst; at most 8 big bursts at once.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { EMBER_MAX, FIREWORK_MAX_ACTIVE, FIREWORK_MAX_BURSTS, FIREWORK_RISE, FIREWORK_SPARKS_BIG, FIREWORK_SPARKS_SMALL, ParticleSystem } from './particles';
import type { LoadedAtlas } from './atlas';

function system() {
	const scene = new THREE.Scene();
	const atlas = { uvFor: () => [0, 0, 1, 1] } as unknown as LoadedAtlas;
	return { scene, ps: new ParticleSystem(scene, new THREE.MeshBasicMaterial(), atlas) };
}
const meanY = (scene: THREE.Scene) => scene.children.reduce((s, m) => s + m.position.y, 0) / scene.children.length;

describe('spawnFirework (toys spec §3.3)', () => {
	it('the pinned sizes: 12 blocks, 60 and 20 sparkles, 8 bursts', () => {
		expect([FIREWORK_RISE, FIREWORK_SPARKS_BIG, FIREWORK_SPARKS_SMALL, FIREWORK_MAX_BURSTS]).toEqual([12, 60, 20, 8]);
	});

	it('a rocket rises 12 blocks in 1 s, then bursts into 60 sparkles around the top (catches a burst at the launch cell, or no rocket)', () => {
		const { scene, ps } = system();
		ps.spawnFirework(10.5, 40.5, 10.5, true);
		expect(scene.children).toHaveLength(1);
		ps.tick(0.5);
		expect(scene.children).toHaveLength(1);
		expect(scene.children[0].position.y).toBeCloseTo(46.5, 5);
		ps.tick(0.5);
		expect(scene.children).toHaveLength(FIREWORK_SPARKS_BIG);
		expect(meanY(scene)).toBeGreaterThan(51.5);
		expect(meanY(scene)).toBeLessThan(53.5);
		expect(new Set(scene.children.map((m) => ((m as THREE.Mesh).material as THREE.MeshBasicMaterial).color.getHex())).size).toBeLessThanOrEqual(3);
	});

	it('at most 8 big bursts at once: 10 together give 8 × 60 + 2 × 20 sparkles; once they are gone a new one is big again (catches no cap, or a cap that never frees)', () => {
		const { scene, ps } = system();
		for (let i = 0; i < 10; i++) ps.spawnFirework(i, 40, 0, true);
		ps.tick(1);
		expect(scene.children).toHaveLength(8 * FIREWORK_SPARKS_BIG + 2 * FIREWORK_SPARKS_SMALL);
		for (let i = 0; i < 10; i++) ps.tick(0.5);
		expect(scene.children).toHaveLength(0);
		ps.spawnFirework(0, 40, 0, true);
		ps.tick(1);
		expect(scene.children).toHaveLength(FIREWORK_SPARKS_BIG);
	});

	it('200 fireworks at once never exceed FIREWORK_MAX_ACTIVE bursts: extra ones are dropped (final review: 200 gave 4,320 live meshes in one frame; catches a cap on burst size only)', () => {
		const { scene, ps } = system();
		for (let i = 0; i < 200; i++) ps.spawnFirework(i, 40, 0, true);
		expect(scene.children).toHaveLength(FIREWORK_MAX_ACTIVE); // rockets
		ps.tick(1);
		const cap = FIREWORK_MAX_BURSTS * FIREWORK_SPARKS_BIG + (FIREWORK_MAX_ACTIVE - FIREWORK_MAX_BURSTS) * FIREWORK_SPARKS_SMALL;
		expect(scene.children.length).toBeLessThanOrEqual(cap);
		expect(cap).toBeLessThanOrEqual(640);
	});

	it('big = false is always the small burst (catches the flag ignored)', () => {
		const { scene, ps } = system();
		ps.spawnFirework(0, 40, 0, false);
		ps.tick(1);
		expect(scene.children).toHaveLength(FIREWORK_SPARKS_SMALL);
	});
});

describe('spawnBreak chips are lit, not black', () => {
	it('every chip carries a white vertex colour: the shared chunk material has vertexColors on, and a missing colour attribute renders black', () => {
		const { scene, ps } = system();
		ps.spawnBreak(0, 0, 0, 1);
		expect(scene.children.length).toBeGreaterThan(0);
		for (const m of scene.children) {
			const color = (m as THREE.Mesh).geometry.getAttribute('color');
			expect(color, 'chip has a color attribute').toBeDefined();
			expect(color.count).toBe((m as THREE.Mesh).geometry.getAttribute('position').count);
			for (let i = 0; i < color.count; i++) expect([color.getX(i), color.getY(i), color.getZ(i)]).toEqual([1, 1, 1]);
		}
	});
});

describe('spawnBreak chips carry the chunk shader\'s shade attribute', () => {
	it('every chip has shade = [sun 0, AO 1]: the chunk material multiplies by AO, and a missing attribute reads 0 (black chips)', () => {
		const { scene, ps } = system();
		ps.spawnBreak(0, 0, 0, 1);
		expect(scene.children.length).toBeGreaterThan(0);
		for (const m of scene.children) {
			const g = (m as THREE.Mesh).geometry;
			const shade = g.getAttribute('shade');
			expect(shade, 'chip has a shade attribute').toBeDefined();
			expect(shade.count).toBe(g.getAttribute('position').count);
			for (let i = 0; i < shade.count; i++) expect([shade.getX(i), shade.getY(i)]).toEqual([0, 1]);
		}
	});
});


describe('spawnEmber', () => {
	it('caps live embers at EMBER_MAX and frees the slot when one expires', () => {
		const { scene, ps } = system();
		for (let i = 0; i < EMBER_MAX + 10; i++) ps.spawnEmber(0, 0, 0);
		expect(scene.children).toHaveLength(EMBER_MAX);
		ps.tick(2);
		expect(scene.children).toHaveLength(0);
		ps.spawnEmber(0, 0, 0);
		expect(scene.children).toHaveLength(1);
	});
});
