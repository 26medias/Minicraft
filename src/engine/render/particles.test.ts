// Toys spec §3.3: ParticleSystem.spawnFirework — a rocket 12 blocks up in 1 s, then a burst; at most 8 big bursts at once.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { BLAST_SPARKS_MAX, EMBER_MAX, FIREWORK_MAX_ACTIVE, FIREWORK_MAX_BURSTS, FIREWORK_RISE, FIREWORK_SPARKS_BIG, FIREWORK_SPARKS_SMALL, PUFF_MAX, ParticleSystem, SHOT_MAX, type ShotParams } from './particles';
import { RENDER_SPACE } from './render-space';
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

// Mod effects (siege spec B §4): puffs, blasts and shots. Every one advances only in tick(), which the loop calls in its unpaused branch.
const shot = (over: Partial<ShotParams> = {}): ShotParams => ({
	size: 0.12, color: 0xff0000, glow: false, arc: 0, speed: 10, from: { x: 0, y: 10, z: 0 }, to: { x: 10, y: 10, z: 0 }, ...over,
});

describe('mod effect caps (siege spec B §4)', () => {
	it('the pinned sizes: 24 puffs, 30 blast sparks, 24 shots (the draw-call budget of the spec)', () => {
		expect([PUFF_MAX, BLAST_SPARKS_MAX, SHOT_MAX]).toEqual([24, 30, 24]);
	});
});

describe('spawnPuff', () => {
	it('caps live puffs at PUFF_MAX across calls, and frees the slots when they expire (catches no cap, a cap per call, a cap that never frees)', () => {
		const { scene, ps } = system();
		ps.spawnPuff(0, 0, 0, undefined, 20);
		ps.spawnPuff(0, 0, 0, undefined, 20);
		expect(scene.children).toHaveLength(PUFF_MAX);
		expect(ps.counts().puffs).toBe(PUFF_MAX);
		ps.tick(1.5);
		expect(scene.children).toHaveLength(0);
		expect(ps.counts().puffs).toBe(0);
		ps.spawnPuff(0, 0, 0, 0xff0000, 3);
		expect(scene.children).toHaveLength(3);
	});

	it('uses the colour it is given, shares one material per colour and one geometry, and shrinks as it ages', () => {
		const { scene, ps } = system();
		ps.spawnPuff(0, 0, 0, 0x336699, 5);
		const meshes = scene.children as THREE.Mesh[];
		expect(new Set(meshes.map((m) => m.material)).size).toBe(1);
		expect(new Set(meshes.map((m) => m.geometry)).size).toBe(1);
		expect((meshes[0].material as THREE.MeshBasicMaterial).color.getHex()).toBe(0x336699);
		expect(meshes[0].scale.x).toBe(1);
		ps.tick(0.3);
		expect(meshes[0].scale.x).toBeLessThan(0.8);
	});
});

describe('spawnBlast', () => {
	it('at most BLAST_SPARKS_MAX sparks live at once, however many blasts, plus ONE flash mesh (catches a cap above 30, a flash per blast)', () => {
		const { scene, ps } = system();
		for (let i = 0; i < 5; i++) ps.spawnBlast(0, 0, 0, 3);
		expect(ps.counts().blastSparks).toBe(BLAST_SPARKS_MAX);
		expect(scene.children).toHaveLength(BLAST_SPARKS_MAX + 1);
		expect(ps.counts().flash).toBe(true);
		ps.tick(1);
		expect(scene.children).toHaveLength(0);
		expect(ps.counts()).toEqual({ puffs: 0, blastSparks: 0, shots: 0, flash: false });
	});

	it('the flash swells and fades (catches a flash that never scales or never fades)', () => {
		const { scene, ps } = system();
		ps.spawnBlast(0, 0, 0, 4);
		const flash = scene.children.find((c) => (c as THREE.Mesh).geometry instanceof THREE.SphereGeometry) as THREE.Mesh;
		const mat = flash.material as THREE.MeshBasicMaterial;
		const s0 = flash.scale.x, o0 = mat.opacity;
		ps.tick(0.15);
		expect(flash.scale.x).toBeGreaterThan(s0);
		expect(flash.scale.x).toBeLessThanOrEqual(4);
		expect(mat.opacity).toBeLessThan(o0);
		ps.tick(0.2);
		expect(scene.children.includes(flash)).toBe(false);
	});

	it('a bigger radius gives a bigger flash', () => {
		const a = system(), b = system();
		a.ps.spawnBlast(0, 0, 0, 1);
		b.ps.spawnBlast(0, 0, 0, 5);
		const size = (s: THREE.Scene) => (s.children.find((c) => (c as THREE.Mesh).geometry instanceof THREE.SphereGeometry) as THREE.Mesh).scale.x;
		expect(size(b.scene)).toBeGreaterThan(size(a.scene));
	});
});

describe('spawnShot', () => {
	it('flies from `from` to `to` in distance / speed seconds, then is gone (catches a wrong speed, or a shot that never ends)', () => {
		const { scene, ps } = system();
		ps.spawnShot(shot()); // 10 blocks at 10 b/s = 1 s
		const m = scene.children[0];
		expect(m.position.toArray()).toEqual([0, 10, 0]);
		ps.tick(0.5);
		expect(m.position.x).toBeCloseTo(5, 5);
		expect(m.position.y).toBeCloseTo(10, 5);
		ps.tick(0.6);
		expect(scene.children).toHaveLength(0);
		expect(ps.counts().shots).toBe(0);
	});

	it('an arc lifts the middle by `arc` blocks and lands on the target (catches an arc that is ignored or lands high)', () => {
		const { scene, ps } = system();
		ps.spawnShot(shot({ arc: 4 }));
		const m = scene.children[0];
		ps.tick(0.5);
		expect(m.position.y).toBeCloseTo(14, 5);
		ps.tick(0.499);
		expect(m.position.y).toBeCloseTo(10, 1);
	});

	it('is drawn with the size, colour and glow it is given; glow adds light (additive), plain does not', () => {
		const { scene, ps } = system();
		ps.spawnShot(shot({ size: 0.22, color: 0x123456, glow: true }));
		ps.spawnShot(shot({ size: 0.12, color: 0x123456, glow: false }));
		const [g, p] = scene.children as THREE.Mesh[];
		expect(((g.geometry as THREE.BoxGeometry).parameters.width)).toBeCloseTo(0.22);
		expect(((p.geometry as THREE.BoxGeometry).parameters.width)).toBeCloseTo(0.12);
		expect((g.material as THREE.MeshBasicMaterial).color.getHex()).toBe(0x123456);
		expect((g.material as THREE.MeshBasicMaterial).blending).toBe(THREE.AdditiveBlending);
		expect((p.material as THREE.MeshBasicMaterial).blending).toBe(THREE.NormalBlending);
	});

	it('at most SHOT_MAX in flight; the pool reuses its meshes and shares geometry and materials (catches a cap of 25, a mesh per shot)', () => {
		const { scene, ps } = system();
		for (let i = 0; i < SHOT_MAX + 10; i++) ps.spawnShot(shot());
		expect(scene.children).toHaveLength(SHOT_MAX);
		const first = new Set(scene.children);
		expect(new Set((scene.children as THREE.Mesh[]).map((m) => m.geometry)).size).toBe(1);
		expect(new Set((scene.children as THREE.Mesh[]).map((m) => m.material)).size).toBe(1);
		ps.tick(2);
		expect(scene.children).toHaveLength(0);
		for (let i = 0; i < SHOT_MAX; i++) ps.spawnShot(shot());
		for (const m of scene.children) expect(first.has(m)).toBe(true);
	});

	it('takes the short way over the seam on a wrap world (catches a lerp through the middle of the world)', () => {
		RENDER_SPACE.reset(true);
		RENDER_SPACE.track(505, 505);
		try {
			const { scene, ps } = system();
			ps.spawnShot(shot({ from: { x: 510, y: 10, z: 0 }, to: { x: 2, y: 10, z: 0 }, speed: 4 })); // 4 blocks east over the seam: 1 s
			ps.tick(0.5);
			expect(scene.children[0].position.x).toBeCloseTo(512, 5);
		} finally {
			RENDER_SPACE.reset(false);
		}
	});
});

describe('warm', () => {
	it('puts one probe per effect mesh far below the world for `ticks` ticks, then removes them (catches no warm, a probe that stays)', () => {
		const { scene, ps } = system();
		ps.warm(3);
		expect(scene.children.length).toBeGreaterThanOrEqual(4);
		for (const m of scene.children) expect(m.position.y).toBe(-1000);
		ps.tick(0.05); ps.tick(0.05);
		expect(scene.children.length).toBeGreaterThan(0);
		ps.tick(0.05);
		expect(scene.children).toHaveLength(0);
	});
});
