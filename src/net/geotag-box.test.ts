import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { boxCentreX, boxContains, boxError, boxOf, boxOverlaps, boxSpanX, splitSeam, type GeoBox } from './geotag-box';

type Vector = { name: string; box: unknown; height: number; err: string | null; spanX?: number };

// The same file server/internal/proto/tags_test.go loads (TestBoxVectors).
const VECTORS = JSON.parse(readFileSync('src/net/geotag-box.vectors.json', 'utf8')) as Vector[];

describe('geotag box vectors (shared with the Go validator)', () => {
	it('has both valid and invalid cases, the seam among them', () => {
		expect(VECTORS.length).toBeGreaterThan(40);
		expect(VECTORS.some((v) => v.err === null)).toBe(true);
		expect(VECTORS.some((v) => v.err === 'bad-box')).toBe(true);
		expect(VECTORS.some((v) => v.name.startsWith('seam 505 -> 6'))).toBe(true);
	});

	for (const v of VECTORS) {
		it(`boxError: ${v.name}`, () => {
			expect(boxError(v.box, v.height)).toBe(v.err);
		});
		if (v.spanX !== undefined) {
			it(`boxSpanX: ${v.name}`, () => {
				expect(boxSpanX(v.box as GeoBox)).toBe(v.spanX);
			});
		}
	}
});

describe('boxError on values JSON cannot carry', () => {
	it('rejects NaN, Infinity and undefined elements', () => {
		expect(boxError([NaN, 0, 0, 5, 10, 10], 256)).toBe('bad-box');
		expect(boxError([0, 0, 0, Infinity, 10, 10], 256)).toBe('bad-box');
		expect(boxError([0, 0, 0, -Infinity, 10, 10], 256)).toBe('bad-box');
		expect(boxError([undefined, 0, 0, 5, 10, 10], 256)).toBe('bad-box');
		expect(boxError(undefined, 256)).toBe('bad-box');
	});

	it('rejects a boxed number and a typed array', () => {
		expect(boxError([new Number(1), 0, 0, 5, 10, 10], 256)).toBe('bad-box');
		expect(boxError(new Int32Array([0, 0, 0, 5, 10, 10]), 256)).toBe('bad-box');
	});
});

describe('boxCentreX', () => {
	it('is the middle of the footprint in block-edge units', () => {
		expect(boxCentreX([10, 0, 0, 20, 5, 5])).toBe(15.5);
		expect(boxCentreX([10, 0, 0, 10, 5, 5])).toBe(10.5);
	});

	it('puts a seam box centre across the seam: 505..6 and 511..0 are centred on 0, 500..40 on 14.5', () => {
		expect(boxCentreX([505, 0, 0, 6, 5, 5])).toBe(0);
		expect(boxCentreX([511, 0, 0, 0, 5, 5])).toBe(0);
		// 500..40 spans 53 blocks: 500 + 26.5 = 526.5, which is 14.5 on the ring.
		expect(boxCentreX([500, 0, 0, 40, 5, 5])).toBe(14.5);
	});

	it('stays in [0, 512)', () => {
		expect(boxCentreX([511, 0, 0, 511, 0, 0])).toBe(511.5);
		for (const v of VECTORS) {
			if (v.err !== null) continue;
			const c = boxCentreX(v.box as GeoBox);
			expect(c).toBeGreaterThanOrEqual(0);
			expect(c).toBeLessThan(512);
		}
	});
});

describe('splitSeam', () => {
	it('is one [from, toExclusive) range for a plain box', () => {
		expect(splitSeam([10, 0, 0, 20, 5, 5])).toEqual([[10, 21]]);
		expect(splitSeam([7, 0, 0, 7, 5, 5])).toEqual([[7, 8]]);
		expect(splitSeam([0, 0, 0, 511, 0, 0] as GeoBox)).toEqual([[0, 512]]);
	});

	it('is two ranges for a seam box: [x0, 512) and [0, x1 + 1)', () => {
		expect(splitSeam([505, 0, 0, 6, 5, 5])).toEqual([
			[505, 512],
			[0, 7],
		]);
		expect(splitSeam([511, 0, 0, 0, 5, 5])).toEqual([
			[511, 512],
			[0, 1],
		]);
	});

	it('the ranges add up to boxSpanX for every valid vector', () => {
		for (const v of VECTORS) {
			if (v.err !== null) continue;
			const b = v.box as GeoBox;
			expect(splitSeam(b).reduce((n, [f, t]) => n + (t - f), 0)).toBe(boxSpanX(b));
		}
	});
});

describe('boxContains', () => {
	const seam: GeoBox = [505, 60, 100, 6, 70, 110];

	it('includes both ends of a plain box and nothing outside', () => {
		const b: GeoBox = [10, 0, 20, 12, 5, 22];
		expect(boxContains(b, 10, 0, 20)).toBe(true);
		expect(boxContains(b, 12, 5, 22)).toBe(true);
		expect(boxContains(b, 9, 0, 20)).toBe(false);
		expect(boxContains(b, 13, 0, 20)).toBe(false);
		expect(boxContains(b, 11, 6, 20)).toBe(false);
		expect(boxContains(b, 11, 0, 23)).toBe(false);
	});

	it('a seam box contains x on both sides of the seam and not the middle of the world', () => {
		expect(boxContains(seam, 505, 65, 105)).toBe(true);
		expect(boxContains(seam, 511, 65, 105)).toBe(true);
		expect(boxContains(seam, 0, 65, 105)).toBe(true);
		expect(boxContains(seam, 6, 65, 105)).toBe(true);
		expect(boxContains(seam, 7, 65, 105)).toBe(false);
		expect(boxContains(seam, 504, 65, 105)).toBe(false);
		expect(boxContains(seam, 256, 65, 105)).toBe(false);
	});

	it('y and z are checked on a seam box too', () => {
		expect(boxContains(seam, 2, 59, 105)).toBe(false);
		expect(boxContains(seam, 2, 71, 105)).toBe(false);
		expect(boxContains(seam, 2, 65, 99)).toBe(false);
		expect(boxContains(seam, 2, 65, 111)).toBe(false);
	});
});

describe('boxOverlaps', () => {
	const seam: GeoBox = [505, 60, 100, 6, 70, 110];

	it('two plain boxes: touching blocks overlap, adjacent blocks do not', () => {
		expect(boxOverlaps([0, 0, 0, 10, 5, 5], [10, 0, 0, 20, 5, 5])).toBe(true);
		expect(boxOverlaps([0, 0, 0, 10, 5, 5], [11, 0, 0, 20, 5, 5])).toBe(false);
	});

	it('a seam box overlaps a box on either side of the seam', () => {
		expect(boxOverlaps(seam, [0, 60, 100, 2, 70, 110])).toBe(true);
		expect(boxOverlaps([0, 60, 100, 2, 70, 110], seam)).toBe(true);
		expect(boxOverlaps(seam, [508, 60, 100, 509, 70, 110])).toBe(true);
		expect(boxOverlaps(seam, [6, 60, 100, 9, 70, 110])).toBe(true);
	});

	it('a seam box does not overlap the gap between its two halves', () => {
		expect(boxOverlaps(seam, [7, 60, 100, 504, 70, 110])).toBe(false);
		expect(boxOverlaps(seam, [7, 60, 100, 250, 70, 110])).toBe(false);
	});

	it('two seam boxes overlap exactly when their halves meet', () => {
		expect(boxOverlaps(seam, [509, 60, 100, 2, 70, 110])).toBe(true);
		expect(boxOverlaps([511, 0, 0, 0, 5, 5], [500, 0, 0, 1, 5, 5])).toBe(true);
		expect(boxOverlaps([505, 0, 0, 506, 5, 5], [100, 0, 0, 105, 5, 5])).toBe(false);
	});

	it('y and z must overlap too', () => {
		expect(boxOverlaps(seam, [0, 71, 100, 2, 80, 110])).toBe(false);
		expect(boxOverlaps(seam, [0, 60, 111, 2, 70, 120])).toBe(false);
		expect(boxOverlaps(seam, [0, 70, 110, 2, 80, 120])).toBe(true);
	});

	it('is symmetric over every pair of valid vectors', () => {
		const ok = VECTORS.filter((v) => v.err === null).map((v) => v.box as GeoBox);
		for (const a of ok) for (const b of ok) expect(boxOverlaps(a, b)).toBe(boxOverlaps(b, a));
	});
});

describe('boxOf', () => {
	it('is the tight box of plain cells', () => {
		expect(
			boxOf([
				[10, 5, 20],
				[12, 7, 18],
				[11, 6, 19],
			]),
		).toEqual([10, 5, 18, 12, 7, 20]);
	});

	it('one cell is a 1x1x1 box', () => {
		expect(boxOf([[3, 4, 5]])).toEqual([3, 4, 5, 3, 4, 5]);
	});

	it('cells on both sides of the seam give a seam box (511 and 0)', () => {
		expect(
			boxOf([
				[511, 64, 7],
				[0, 64, 7],
			]),
		).toEqual([511, 64, 7, 0, 64, 7]);
	});

	it('picks the smaller cover: 505..511 and 0..6 is a 14-block seam box, not a 512-wide plain one', () => {
		const cells: Array<[number, number, number]> = [];
		for (let x = 505; x <= 511; x++) cells.push([x, 60, 100]);
		for (let x = 0; x <= 6; x++) cells.push([x, 70, 110]);
		expect(boxOf(cells)).toEqual([505, 60, 100, 6, 70, 110]);
	});

	it('does not wrap around the middle: cells at 2 and 500 are a seam box of 15 blocks', () => {
		expect(
			boxOf([
				[2, 0, 0],
				[500, 0, 0],
			]),
		).toEqual([500, 0, 0, 2, 0, 0]);
	});

	it('every box it returns is valid for height 256', () => {
		expect(boxError(boxOf([[505, 60, 100], [6, 70, 110]]), 256)).toBeNull();
		expect(boxError(boxOf([[0, 0, 0], [255, 255, 255]]), 256)).toBeNull();
	});

	it('span 256 is fine, 257 throws, in x (plain and seam), y and z', () => {
		expect(boxOf([[0, 0, 0], [255, 0, 0]])).toEqual([0, 0, 0, 255, 0, 0]);
		expect(() => boxOf([[0, 0, 0], [256, 0, 0]])).toThrow(RangeError);
		expect(boxOf([[300, 0, 0], [43, 0, 0]])).toEqual([300, 0, 0, 43, 0, 0]);
		expect(() => boxOf([[300, 0, 0], [44, 0, 0]])).toThrow(RangeError);
		expect(() => boxOf([[0, 0, 0], [0, 256, 0]])).toThrow(RangeError);
		expect(() => boxOf([[0, 0, 0], [0, 0, 256]])).toThrow(RangeError);
		expect(boxOf([[0, 0, 0], [0, 255, 255]])).toEqual([0, 0, 0, 0, 255, 255]);
	});

	it('throws on no cells and on a cell that is not canonical', () => {
		expect(() => boxOf([])).toThrow(RangeError);
		expect(() => boxOf([[512, 0, 0]])).toThrow(RangeError);
		expect(() => boxOf([[-1, 0, 0]])).toThrow(RangeError);
		expect(() => boxOf([[0, 0, 512]])).toThrow(RangeError);
		expect(() => boxOf([[0, -1, 0]])).toThrow(RangeError);
		expect(() => boxOf([[1.5, 0, 0]])).toThrow(RangeError);
	});

	it('contains every cell it was given, for a seam cluster', () => {
		const cells: Array<[number, number, number]> = [
			[509, 3, 4],
			[511, 9, 8],
			[1, 5, 6],
			[3, 4, 7],
		];
		const b = boxOf(cells);
		for (const [x, y, z] of cells) expect(boxContains(b, x, y, z)).toBe(true);
	});
});
