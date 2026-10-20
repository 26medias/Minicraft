import { describe, it, expect } from 'vitest';
import { classifyWhere, medianOf, SURFACE_NEAR, SURFACE_SHARE, UNDER_MEDIAN, RARE_PER_CHUNK, COMMON_PER_CHUNK } from './where';

const stats = (over: Partial<{ cells: number; chunks: number; near: number; median: number }> = {}) => ({ cells: 5000, chunks: 100, near: 0, median: 40, ...over });

describe('classifyWhere (U1: the rule of the where table)', () => {
	it('names the thresholds of the brief', () => {
		expect([SURFACE_NEAR, SURFACE_SHARE, UNDER_MEDIAN, RARE_PER_CHUNK, COMMON_PER_CHUNK]).toEqual([3, 0.5, 30, 2, 3000]);
	});
	it('surface: at least 50 percent of the cells are within 3 of the surface', () => {
		expect(classifyWhere(stats({ near: 2500 })).where).toBe('surface');
		expect(classifyWhere(stats({ near: 2499, median: 10 })).where).toBe('under');
	});
	it('under: the median depth is 30 or less; deep: more than 30', () => {
		expect(classifyWhere(stats({ median: 30 })).where).toBe('under');
		expect(classifyWhere(stats({ median: 31 })).where).toBe('deep');
	});
	it('a surface block that is also deep is still surface (the share is tested first)', () => {
		expect(classifyWhere(stats({ near: 5000, median: 90 })).where).toBe('surface');
	});
	it('rare: fewer than 2 cells per chunk on average', () => {
		expect(classifyWhere(stats({ cells: 199 })).rare).toBe(true);
		expect(classifyWhere(stats({ cells: 200 })).rare).toBe(false);
	});
	it('common: 3000 cells per chunk or more, on average (stone and deepslate)', () => {
		expect(classifyWhere(stats({ cells: 299999 })).common).toBe(false);
		expect(classifyWhere(stats({ cells: 300000 })).common).toBe(true);
		expect(classifyWhere(stats({ cells: 5000 })).common).toBe(false);
	});
	it('a common block is not rare, and a common block keeps its place word', () => {
		const r = classifyWhere(stats({ cells: 900000, median: 45 }));
		expect(r).toEqual({ where: 'deep', rare: false, common: true });
		expect(classifyWhere(stats({ cells: 900000, median: 10 })).where).toBe('under');
		expect(classifyWhere(stats({ cells: 900000, near: 900000 })).where).toBe('surface');
	});
});

describe('medianOf (a depth histogram)', () => {
	it('is the depth where the running total passes half of the cells', () => {
		const h = new Uint32Array(10);
		h[2] = 3; h[7] = 3;
		expect(medianOf(h)).toBe(2);
		h[7] = 4;
		expect(medianOf(h)).toBe(7);
	});
	it('is 0 for an empty histogram', () => {
		expect(medianOf(new Uint32Array(5))).toBe(0);
	});
});
