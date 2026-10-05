// Planet spec §4: a bot follows a kid across the east–west seam the short way, and natural terrain is looked up
// the way the game generates it (x = -1 is column 511).
import { describe, expect, it } from 'vitest';
import { followTarget } from '../src/body/act.js';
import { velocityOver } from '../src/body/perceive.js';
import { generatedLookup } from '../src/port.js';
import type { KidInfo } from '../src/types.js';

const kid = (x: number, vx = 0) => ({ name: 'Noah', pose: { x, y: 140, z: 256, yaw: 0, pitch: 0 }, velocity: { x: vx, y: 0, z: 0 } }) as unknown as KidInfo;

describe('follow across the seam', () => {
	it('targets the near side of the kid, the short way, as a canonical x', () => {
		const t = followTarget(kid(1), { x: 509, y: 140, z: 256 }, 3, true);
		expect(t.x).toBeCloseTo(510, 9);
		expect(t.z).toBeCloseTo(256, 9);
	});

	it('a non-wrap world keeps the old target (the long way)', () => {
		expect(followTarget(kid(1), { x: 509, y: 140, z: 256 }, 3, false).x).toBeCloseTo(4, 9);
	});

	it("a kid's velocity across the seam is his real speed, not 511 b/s", () => {
		const v = velocityOver([{ t: 0, x: 511.5, y: 140, z: 256 }, { t: 1000, x: 0.5, y: 140, z: 256 }], 1000, 1000, true);
		expect(v.x).toBeCloseTo(1, 9);
	});
});

describe('generatedLookup on a wrap world', () => {
	it('x = -1 reads column 511 and x = 512 reads column 0', () => {
		const look = generatedLookup(12345, 4);
		for (let y = 0; y < 256; y++) {
			expect(look(-1, y, 300)).toBe(look(511, y, 300));
			expect(look(512, y, 300)).toBe(look(0, y, 300));
		}
	});
});
