import { describe, expect, it } from 'vitest';
import {
	BOOST_FROM, FOG_GROUND, PLANET_CEILING, ceilingFor, curveFor, farPlaneFor, flyBoost, fogFor, limbAngle,
	limbDistance, nearPlaneFor, radiusFor, smoothHeight, spaceFor, squashFor, verticalBoost,
} from './planet-view';

describe('planet-view', () => {
	it('R(h) puts the horizon arc at 230 blocks (spec §C2 table)', () => {
		expect(radiusFor(10)).toBeCloseTo(2653.3, 0);
		expect(radiusFor(40)).toBeCloseTo(693.0, 0);
		expect(radiusFor(136)).toBeCloseTo(274.3, 0);
		for (const h of [1, 10, 40, 136, 480]) {
			const R = radiusFor(h);
			expect(R * Math.acos(R / (R + h))).toBeCloseTo(230, 3);
		}
	});

	it('no curve at or below sea level (caves, underwater): curve 0, never NaN', () => {
		for (const h of [0, -0.001, -50, Number.NaN]) {
			expect(radiusFor(h)).toBe(Infinity);
			expect(curveFor(h)).toBe(0);
		}
		expect(curveFor(1e-9)).toBeGreaterThanOrEqual(0);
	});

	it('squash is 0 while a block can be within reach (eye ≤ 264 on a 256 world), 0.75 at the ceiling eye', () => {
		expect(squashFor(256, 256)).toBe(0);
		expect(squashFor(264, 256)).toBe(0);
		expect(squashFor(264.5, 256)).toBeGreaterThan(0);
		expect(squashFor(PLANET_CEILING + 1.6, 256)).toBeCloseTo(0.75, 6);
	});

	it('fog stays today’s 40/88 up to h = 40, then reaches past the limb by h = 120', () => {
		expect(fogFor(0)).toEqual(FOG_GROUND);
		expect(fogFor(40)).toEqual(FOG_GROUND);
		expect(fogFor(120).far).toBeGreaterThan(limbDistance(120));
		expect(fogFor(480).near).toBeGreaterThan(470); // the sub-camera point (480 below) is clear in orbit
		expect(farPlaneFor(480)).toBeGreaterThan(fogFor(480).far);
		expect(farPlaneFor(0)).toBe(500);
	});

	it('the climb 140 → 600 at the default fly speed (10 b/s) takes about 12 s, straight up', () => {
		let y = 140, t = 0;
		const dt = 1 / 120;
		while (y < 600) { y += 10 * verticalBoost(y) * dt; t += dt; }
		expect(t).toBeGreaterThan(10.5);
		expect(t).toBeLessThan(13);
		expect(verticalBoost(BOOST_FROM)).toBe(1);
		expect(verticalBoost(100)).toBe(1);
	});

	it('a diagonal flight is barely boosted: a 20° glide from y 600 lands within 15 % of where he aims', () => {
		expect(flyBoost(600, 1)).toBe(verticalBoost(600));
		expect(flyBoost(600, -1)).toBe(verticalBoost(600));
		expect(flyBoost(600, 0)).toBe(1);
		expect(flyBoost(100, -1)).toBe(1);
		const a = (20 * Math.PI) / 180, iy = -Math.sin(a), ih = Math.cos(a);
		let y = 600, x = 0;
		const dt = 1 / 120;
		while (y > 140) { y += iy * 10 * flyBoost(y, iy) * dt; x += ih * 10 * dt; }
		const aimed = (600 - 140) / Math.tan(a);
		expect(x / aimed).toBeGreaterThan(0.85); // measured 0.94 (iy² weighting: 0.67)
	});

	it('the ceiling is 600 only on a wrap world with far land on', () => {
		expect(ceilingFor(true, true, 256)).toBe(600);
		expect(ceilingFor(true, false, 256)).toBe(312);
		expect(ceilingFor(false, true, 256)).toBe(312);
		expect(ceilingFor(false, true, 64)).toBe(120);
	});

	it('height smoothing low-passes small moves and snaps on teleports', () => {
		expect(smoothHeight(Number.NaN, 130, 0.016)).toBe(130);
		const s = smoothHeight(130, 131.25, 0.016);
		expect(s).toBeGreaterThan(130);
		expect(s).toBeLessThan(130.1);
		expect(smoothHeight(130, 400, 0.016)).toBe(400);
	});

	it('planes, space and limb', () => {
		expect(nearPlaneFor(264, 256)).toBe(0.1);
		expect(nearPlaneFor(300, 256)).toBe(0.5);
		expect(spaceFor(256)).toBe(0);
		expect(spaceFor(600)).toBe(1);
		expect(limbAngle(0)).toBeCloseTo(Math.PI / 2, 9);
		expect(limbAngle(480)).toBeCloseTo(Math.asin(radiusFor(480) / (radiusFor(480) + 480)), 9);
	});
});
