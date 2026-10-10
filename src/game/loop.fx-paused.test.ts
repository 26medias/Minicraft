// Siege spec B §4, §10.3: mod effects (puffs, blast sparks, shots) advance only in the unpaused branch of GameLoop.tickBody. The particle
// system's own tests cannot show this (they call tick() themselves); here the real loop is driven with the real ParticleSystem.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { makeLoop } from './test-loop';
import { ParticleSystem } from '../engine/render/particles';
import type { LoadedAtlas } from '../engine/render/atlas';

function rig() {
	const scene = new THREE.Scene();
	const atlas = { uvFor: () => [0, 0, 1, 1] } as unknown as LoadedAtlas;
	const particles = new ParticleSystem(scene, new THREE.MeshBasicMaterial(), atlas);
	const h = makeLoop({ particles });
	const spawn = () => {
		particles.spawnPuff(0, 50, 0, undefined, 3);
		particles.spawnBlast(0, 50, 0, 2);
		particles.spawnShot({ size: 0.12, color: 0xff0000, glow: false, arc: 0, speed: 10, from: { x: 0, y: 50, z: 0 }, to: { x: 10, y: 50, z: 0 } });
	};
	const snapshot = () => JSON.stringify([particles.counts(), scene.children.map((m) => [m.position.x, m.position.y, m.position.z, m.scale.x])]);
	return { h, particles, scene, spawn, snapshot };
}

describe('mod effects and the pause (GameLoop.tickBody)', () => {
	it('puffs, blast sparks, the flash and shots stay exactly where they are while the loop is paused', () => {
		const { h, particles, spawn, snapshot } = rig();
		spawn();
		expect(particles.counts()).toMatchObject({ puffs: 3, shots: 1, flash: true });
		const before = snapshot();
		h.loop.paused = true;
		for (let i = 0; i < 40; i++) h.tick(0.1); // 4 s: every effect would be gone by now
		expect(snapshot()).toBe(before);
	});

	it('the same effects do advance when the loop is not paused, and are gone after their time (a positive control for the test above)', () => {
		const { h, particles, spawn, snapshot } = rig();
		spawn();
		const before = snapshot();
		h.tick(0.1);
		expect(snapshot()).not.toBe(before);
		for (let i = 0; i < 40; i++) h.tick(0.1);
		expect(particles.counts()).toEqual({ puffs: 0, blastSparks: 0, shots: 0, flash: false });
	});

	it('pausing in the middle freezes them there and unpausing carries on from that point', () => {
		const { h, spawn, snapshot } = rig();
		spawn();
		h.tick(0.1);
		h.tick(0.1);
		h.loop.paused = true;
		const frozen = snapshot();
		for (let i = 0; i < 10; i++) h.tick(0.1);
		expect(snapshot()).toBe(frozen);
		h.loop.paused = false;
		h.tick(0.1);
		expect(snapshot()).not.toBe(frozen);
	});
});
