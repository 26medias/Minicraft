import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { KINGDOM_RADIUS, TREASURE_ID, boxContains, boxOverlaps, kingdomBox } from './kingdom-box';
import type { GeoBox } from './geotag-box';

type BoxVector = { name: string; centre: [number, number, number]; height: number; box: GeoBox };
type OverlapVector = { name: string; a: GeoBox; b: GeoBox; overlap: boolean };

// The same file the Go side loads (server/internal/hub kingdom tests), so the two box functions cannot drift.
const VECTORS = JSON.parse(readFileSync('src/net/kingdom-box.vectors.json', 'utf8')) as { boxes: BoxVector[]; overlaps: OverlapVector[] };

describe('kingdom box vectors (kingdoms spec §4.1, shared with Go)', () => {
	it('has box and overlap cases, the seam, the clamps and touching-across-the-seam among them', () => {
		// Catches an emptied or renamed section: every loop below would then check nothing.
		expect(VECTORS.boxes.length).toBeGreaterThan(0);
		expect(VECTORS.overlaps.length).toBeGreaterThan(0);
		expect(VECTORS.boxes.some((v) => v.box[0] > v.box[3])).toBe(true);
		expect(VECTORS.boxes.some((v) => v.box[1] === 0)).toBe(true);
		expect(VECTORS.boxes.some((v) => v.box[4] === v.height - 1)).toBe(true);
		expect(VECTORS.boxes.some((v) => v.box[2] === 0)).toBe(true);
		expect(VECTORS.boxes.some((v) => v.box[5] === 511)).toBe(true);
		expect(VECTORS.overlaps.some((v) => v.overlap)).toBe(true);
		expect(VECTORS.overlaps.some((v) => !v.overlap && v.name.startsWith('touching across the seam'))).toBe(true);
	});

	for (const v of VECTORS.boxes) {
		it(`kingdomBox: ${v.name}`, () => {
			expect(kingdomBox(v.centre[0], v.centre[1], v.centre[2], v.height)).toEqual(v.box);
		});
	}

	for (const v of VECTORS.overlaps) {
		it(`boxOverlaps: ${v.name}`, () => {
			expect(boxOverlaps(v.a, v.b)).toBe(v.overlap);
			expect(boxOverlaps(v.b, v.a)).toBe(v.overlap);
		});
	}
});

describe('kingdomBox', () => {
	it('is 31 cells a side around the treasure, the treasure included', () => {
		expect(TREASURE_ID).toBe(1009);
		expect(KINGDOM_RADIUS).toBe(15);
		const b = kingdomBox(200, 100, 300, 256);
		expect(b[3] - b[0] + 1).toBe(31);
		expect(b[4] - b[1] + 1).toBe(31);
		expect(b[5] - b[2] + 1).toBe(31);
		expect(boxContains(b, 200, 100, 300)).toBe(true);
	});

	it('wraps an off-range x itself: 515 and -9 give the boxes of 3 and 503', () => {
		// Catches a caller that passes an unwrapped x (the area cells, the highlight) getting a box with x0 < 0 or x1 > 511.
		expect(kingdomBox(515, 64, 100, 256)).toEqual(kingdomBox(3, 64, 100, 256));
		expect(kingdomBox(-9, 64, 100, 256)).toEqual(kingdomBox(503, 64, 100, 256));
	});

	it('the seam box centred at 505 protects x=3 and x=8 but not x=9 or x=489 (review focus 2)', () => {
		const b = kingdomBox(505, 64, 100, 256);
		expect(boxContains(b, 3, 64, 100)).toBe(true);
		expect(boxContains(b, 8, 64, 100)).toBe(true);
		expect(boxContains(b, 490, 64, 100)).toBe(true);
		expect(boxContains(b, 9, 64, 100)).toBe(false);
		expect(boxContains(b, 489, 64, 100)).toBe(false);
	});
});
