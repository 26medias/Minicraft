import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanetFrame } from './planet-frame';
import { PLANET_UNIFORMS } from './planet-bend';
import { FOG_GROUND, curveFor, fogFor, squashFor } from '../world/planet-view';

const cam = (y: number) => { const c = new THREE.PerspectiveCamera(75, 1, 0.1, 500); c.position.set(300, y, 280); return c; };

describe('PlanetFrame', () => {
	let fog: THREE.Fog;
	beforeEach(() => { fog = new THREE.Fog(0, 40, 88); });

	it('inactive (v1/v2 worlds): every uniform 0, today’s fog and planes', () => {
		const p = new PlanetFrame();
		p.setWorld(false, 64);
		const c = cam(600);
		p.update(0.016, c, false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBe(0);
		expect(PLANET_UNIFORMS.uSquash.value).toBe(0);
		expect(PLANET_UNIFORMS.uSpace.value).toBe(0);
		expect([fog.near, fog.far]).toEqual([FOG_GROUND.near, FOG_GROUND.far]);
		expect([c.near, c.far]).toEqual([0.1, 500]);
		expect(p.farLandVisible).toBe(false);
	});

	it('leaving a planet world for a v1/v2 world in the same session: bend exactly off (Review Focus #1)', () => {
		const p = new PlanetFrame();
		p.setWorld(true, 256);
		p.update(0.016, cam(500), false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBeGreaterThan(0);
		expect(PLANET_UNIFORMS.uSquash.value).toBeGreaterThan(0);
		p.setWorld(false, 64);
		const c = cam(140);
		p.update(0.016, c, false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBe(0);
		expect(PLANET_UNIFORMS.uSquash.value).toBe(0);
		expect(PLANET_UNIFORMS.uSpace.value).toBe(0);
		expect(fog.far).toBe(88);
		expect(p.farLandVisible).toBe(false);
		expect([c.near, c.far]).toEqual([0.1, 500]);
	});

	it('forceFlat bends nothing but keeps the altitude fog (the ground-look diff)', () => {
		const p = new PlanetFrame();
		p.setWorld(true, 256);
		p.forceFlat = true;
		p.update(0.016, cam(400), false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBe(0);
		expect(PLANET_UNIFORMS.uSquash.value).toBe(0);
		expect(fog.far).toBeCloseTo(fogFor(280).far, 6);
		p.forceFlat = false;
		p.update(0.016, cam(400), false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBeGreaterThan(0);
	});

	it('in orbit: bent, squashed, space, fog past the limb, far plane beyond the fog, far land on', () => {
		const p = new PlanetFrame();
		p.setWorld(true, 256);
		const c = cam(601.6);
		p.update(0.016, c, false, fog);
		expect(PLANET_UNIFORMS.uCurve.value).toBeCloseTo(curveFor(481.6), 9);
		expect(PLANET_UNIFORMS.uSquash.value).toBeCloseTo(squashFor(601.6, 256), 9);
		expect(PLANET_UNIFORMS.uSpace.value).toBe(1);
		expect(fog.far).toBeCloseTo(fogFor(481.6).far, 6);
		expect(c.far).toBeGreaterThan(fog.far);
		expect(c.near).toBe(0.5);
		expect(p.farLandVisible).toBe(true);
	});

	it('the curve never exceeds the curve of the actual height (reach invariant while descending fast)', () => {
		const p = new PlanetFrame();
		p.setWorld(true, 256);
		p.update(0.016, cam(150), false, fog); // smoothed height starts at 150
		p.update(0.016, cam(131), false, fog); // dropped 19 in one frame: smoothing lags, the curve must not
		expect(PLANET_UNIFORMS.uCurve.value).toBeLessThanOrEqual(curveFor(11) + 1e-15);
	});

	it('under water the fog is left to setSubmerged; far land off keeps the ground fog', () => {
		const p = new PlanetFrame();
		p.setWorld(true, 256);
		fog.near = 1; fog.far = 20;
		p.update(0.016, cam(300), true, fog);
		expect([fog.near, fog.far]).toEqual([1, 20]);
		p.farLandOn = false;
		p.update(0.016, cam(300), false, fog);
		expect([fog.near, fog.far]).toEqual([FOG_GROUND.near, FOG_GROUND.far]);
		expect(p.farLandVisible).toBe(false);
	});
});
