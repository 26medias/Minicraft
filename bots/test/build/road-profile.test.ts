// The road profile DP: the grade rule, exact ends, minimal cut and fill (against brute force), the floor.
import { describe, expect, it } from 'vitest';
import { gradeOk, gradeProfile } from '../../src/build/library/road-profile.js';

/** A tiny seeded generator (mulberry32), so a failing case can be replayed. */
function rng(seed: number): () => number {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const cost = (y: number[], g: number[]) => y.reduce((s, v, i) => s + Math.abs(v - g[i]), 0);

/** The cheapest grade-legal profile in [0, top] by trying every one (the oracle the DP is held to). */
function brute(g: number[], y0: number, y1: number, top: number, floor = -Infinity): number | null {
	let best: number | null = null;
	const y = new Array<number>(g.length).fill(0);
	const go = (i: number) => {
		if (i === g.length) {
			if (y[i - 1] !== y1 || !gradeOk(y)) return;
			const c = cost(y, g);
			if (best === null || c < best) best = c;
			return;
		}
		for (let v = 0; v <= top; v++) {
			if (v < floor || (i === 0 && v !== y0)) continue;
			y[i] = v;
			if (i > 0 && Math.abs(y[i] - y[i - 1]) > 1) continue;
			go(i + 1);
		}
	};
	go(0);
	return best;
}

describe('gradeOk (the oracle)', () => {
	it('accepts one step per three columns and refuses closer steps and steps of 2', () => {
		expect(gradeOk([0, 0, 0, 1, 1, 1, 2])).toBe(true);
		expect(gradeOk([0, 1, 1, 1, 0])).toBe(true);
		expect(gradeOk([0, 1, 1, 2])).toBe(false);
		expect(gradeOk([0, 1, 0])).toBe(false);
		expect(gradeOk([0, 2])).toBe(false);
	});
});

describe('gradeProfile', () => {
	it('flat ground gives the flat profile', () => {
		expect(gradeProfile([64, 64, 64, 64, 64], 64, 64)).toEqual([64, 64, 64, 64, 64]);
	});

	// Red on: a DP that breaks ties or costs wrongly (a mutant using ground[i - 1] in the cost turns it red).
	it('follows ground that already obeys the grade, exactly', () => {
		const g = Array.from({ length: 31 }, (_, i) => 64 + Math.floor(i / 3));
		expect(gradeProfile(g, 64, 74)).toEqual(g);
	});

	// Red on: a mutant that lets a step follow a step after one flat column (FLAT_AFTER_STEP = 1), or allows a step of 2.
	it('always obeys the grade and keeps the ends exact (200 random grounds)', () => {
		const r = rng(7);
		let found = 0;
		for (let t = 0; t < 200; t++) {
			const n = 2 + Math.floor(r() * 30);
			const g: number[] = [];
			let v = 20 + Math.floor(r() * 10);
			for (let i = 0; i < n; i++) g.push((v += Math.floor(r() * 5) - 2));
			const y0 = g[0] + Math.floor(r() * 3) - 1, y1 = g[n - 1] + Math.floor(r() * 3) - 1;
			const y = gradeProfile(g, y0, y1);
			if (!y) continue;
			found++;
			expect(y.length).toBe(n);
			expect(y[0]).toBe(y0);
			expect(y[n - 1]).toBe(y1);
			expect(gradeOk(y)).toBe(true);
		}
		expect(found).toBeGreaterThan(60);
	});

	// Red on: any mutant whose cost or transitions are not optimal (cost of the wrong column, a missing step option).
	it('minimises cut plus fill: equals brute force on 150 small cases', () => {
		const r = rng(11);
		for (let t = 0; t < 150; t++) {
			const n = 2 + Math.floor(r() * 6);
			const g = Array.from({ length: n }, () => Math.floor(r() * 4));
			const y0 = Math.floor(r() * 4), y1 = Math.floor(r() * 4);
			const want = brute(g, y0, y1, 3);
			const y = gradeProfile(g, y0, y1);
			if (want === null) expect(y).toBeNull();
			else {
				expect(y).not.toBeNull();
				expect(cost(y!, g)).toBe(want);
			}
		}
	});

	// Red on: a mutant that allows a step every column (FLAT_AFTER_STEP = 0) returns a profile for the 4-high case.
	it('is too steep when the ends differ by more than one block per three columns', () => {
		const g = new Array(10).fill(64);
		expect(gradeProfile(g, 64, 67)).not.toBeNull();
		expect(gradeProfile(g, 64, 68)).toBeNull();
		expect(gradeProfile(g, 68, 64)).toBeNull();
	});

	// Red on: a profile that ignores the floor (the deck would sink into the water).
	it('never goes below the floor, and refuses an end below it', () => {
		const g = [60, 60, 60, 60, 60, 60, 60];
		expect(gradeProfile(g, 64, 64, { floor: 64 })).toEqual([64, 64, 64, 64, 64, 64, 64]);
		const per = gradeProfile(g, 62, 62, { floor: [62, 63, 63, 63, 63, 63, 62] });
		expect(per).not.toBeNull();
		per!.forEach((v, i) => expect(v).toBeGreaterThanOrEqual([62, 63, 63, 63, 63, 63, 62][i]));
		expect(gradeOk(per!)).toBe(true);
		expect(gradeProfile(g, 63, 64, { floor: 64 })).toBeNull();
	});

	it('handles one column and none', () => {
		expect(gradeProfile([5], 5, 5)).toEqual([5]);
		expect(gradeProfile([5], 5, 6)).toBeNull();
		expect(gradeProfile([], 5, 5)).toEqual([]);
	});
});
