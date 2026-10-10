import { describe, it, expect } from 'vitest';
import { newMobAnim, stepMobAnim, limbAngle, bodyBob, FULL_SWING_SPEED, MAX_STEP_BLOCKS, type MobAnim } from './mob-anim';

/** Walks `seconds` at `speed` blocks/s in 100 ms steps. */
function walk(speed: number, seconds: number, s: MobAnim = newMobAnim()): MobAnim {
	for (let i = 0; i < seconds * 10; i++) stepMobAnim(s, speed * 0.1, 0.1);
	return s;
}

describe('mob role animation', () => {
	it('a mob that does not move stands: every limb at 0, no dip', () => {
		const s = walk(0, 3);
		for (const role of ['legL', 'legR', 'armL', 'armR', 'leg0', 'leg3', 'body', 'head', 'static'] as const) {
			expect(Math.abs(limbAngle(role, s)), role).toBe(0);
			expect(Math.abs(bodyBob(role, s)), role).toBe(0);
		}
	});

	it('legs swing in opposition, and each arm swings against the leg on its side', () => {
		const s = walk(1.4, 2);
		expect(s.amount).toBeGreaterThan(0.3);
		let seen = 0;
		for (let i = 0; i < 40; i++) {
			stepMobAnim(s, 0.14, 0.1);
			const lL = limbAngle('legL', s), lR = limbAngle('legR', s), aL = limbAngle('armL', s), aR = limbAngle('armR', s);
			expect(lL).toBeCloseTo(-lR, 9);
			expect(aL).toBeCloseTo(-aR, 9);
			expect(aL).toBeCloseTo(-lL * (0.7 / 0.9), 9);
			if (Math.abs(lL) > 0.2) seen++;
		}
		expect(seen).toBeGreaterThan(5); // it really swings
	});

	it('leg0..leg5 are two alternating tripods: even together, odd against them', () => {
		const s = walk(2, 2);
		for (let i = 0; i < 30; i++) {
			stepMobAnim(s, 0.2, 0.1);
			const a = [0, 1, 2, 3, 4, 5].map((n) => limbAngle(`leg${n}` as 'leg0', s));
			expect(a[2]).toBeCloseTo(a[0], 9);
			expect(a[4]).toBeCloseTo(a[0], 9);
			expect(a[1]).toBeCloseTo(-a[0], 9);
			expect(a[3]).toBeCloseTo(-a[0], 9);
			expect(a[5]).toBeCloseTo(-a[0], 9);
		}
	});

	it('swing size follows speed: a runner swings wider than a zombie, and it is capped', () => {
		expect(walk(2.4, 3).amount).toBeGreaterThan(walk(1.4, 3).amount);
		expect(walk(1.4, 3).amount).toBeCloseTo(1.4 / FULL_SWING_SPEED, 1);
		expect(walk(6, 3).amount).toBeLessThanOrEqual(1);
	});

	it('the stride follows the distance walked, not the time', () => {
		const slow = walk(1, 2), fast = walk(2, 1);
		expect(slow.phase).toBeCloseTo(fast.phase, 9);
	});

	it('stopping settles the limbs; a teleport does not walk', () => {
		const s = walk(2, 2);
		expect(s.amount).toBeGreaterThan(0.5);
		walk(0, 3, s);
		expect(Math.abs(limbAngle('legL', s))).toBeLessThan(0.01);
		const t = walk(1, 1);
		const before = { ...t };
		stepMobAnim(t, MAX_STEP_BLOCKS + 0.1, 0.1);
		expect(t.phase).toBe(before.phase);
		expect(t.amount).toBe(0);
		stepMobAnim(t, 1, 0); // no time passed
		expect(t.phase).toBe(before.phase);
	});

	it('only the body and head dip, and only downward', () => {
		const s = walk(2, 2);
		let dipped = false;
		for (let i = 0; i < 20; i++) {
			stepMobAnim(s, 0.2, 0.1);
			expect(bodyBob('body', s)).toBeLessThanOrEqual(0);
			expect(bodyBob('head', s)).toBe(bodyBob('body', s));
			expect(bodyBob('legL', s)).toBe(0);
			expect(bodyBob('static', s)).toBe(0);
			if (bodyBob('body', s) < -0.005) dipped = true;
		}
		expect(dipped).toBe(true);
	});

	it('a role that is not a limb has no swing: body, head, static', () => {
		const s = walk(2, 2);
		expect(limbAngle('body', s)).toBe(0);
		expect(limbAngle('head', s)).toBe(0);
		expect(limbAngle('static', s)).toBe(0);
	});
});
