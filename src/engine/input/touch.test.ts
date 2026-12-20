import { describe, expect, it } from 'vitest';
import { stickAxes } from './touch';

describe('touch stick', () => {
	it('ignores small movements in any direction and ramps up from the dead zone', () => {
		expect(stickAxes(0, 0, 100)).toEqual({ x: 0, y: 0 });
		expect(stickAxes(10, -12, 100)).toEqual({ x: 0, y: 0 });
		expect(stickAxes(0, -59, 100).y).toBeCloseTo(-0.5);
	});

	it('caps diagonal speed and preserves direction outside the ring', () => {
		const { x, y } = stickAxes(-300, 400, 50);
		expect(x).toBeCloseTo(-0.6);
		expect(y).toBeCloseTo(0.8);
	});
});
