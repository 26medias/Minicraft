import { describe, it, expect } from 'vitest';
import { wrapX, wrapCx, wrapDeltaX, chunkDistX, nearImageX, WRAP_X } from './coords';

// Red on main: none of these exist. Red on the single-mod mutant `x < 0 ? x + 512 : x`: wrapX(-1e-14) === 512.
describe('wrap helpers (spec §2, §A1)', () => {
	it('wrapX is the double-mod form: canonical for ints, floats and tiny negatives', () => {
		expect(WRAP_X).toBe(512);
		expect(wrapX(-1e-14)).toBe(0);
		expect(wrapX(-1)).toBe(511);
		expect(wrapX(512)).toBe(0);
		expect(wrapX(1024 + 3)).toBe(3);
		expect(wrapX(-0.25)).toBe(511.75);
		expect(wrapX(511.75)).toBe(511.75);
	});
	it('wrapCx wraps chunk x into 0..31', () => {
		expect(wrapCx(-1)).toBe(31);
		expect(wrapCx(32)).toBe(0);
		expect(wrapCx(5)).toBe(5);
	});
	it('wrapDeltaX gives the shortest signed delta in [-256, 256)', () => {
		expect(wrapDeltaX(511 - 0)).toBe(-1);
		expect(wrapDeltaX(0 - 511)).toBe(1);
		expect(wrapDeltaX(256)).toBe(-256);
		expect(wrapDeltaX(-256)).toBe(-256);
		expect(wrapDeltaX(10.5)).toBe(10.5);
	});
	it('chunkDistX wraps only when asked', () => {
		expect(chunkDistX(31, 0, true)).toBe(1);
		expect(chunkDistX(0, 31, true)).toBe(1);
		expect(chunkDistX(31, 0, false)).toBe(31);
		expect(chunkDistX(10, 4, true)).toBe(6);
	});
	// Red on the float-lossy form `ref + wrapDeltaX(x - ref)`: nearImageX(511, 0.3) = -0.9999999999999545 (gate 2).
	it('nearImageX picks the image of x closest to ref, exactly', () => {
		expect(nearImageX(511, 0.3, true)).toBe(-1);
		expect(nearImageX(0, 511.9, true)).toBe(512);
		expect(nearImageX(511, 0.3, false)).toBe(511);
	});
});
