import { describe, it, expect } from 'vitest';
import { Chunk } from '../chunk';
import { generateChunk } from '../generation';
import { generateChunkV4, type Capture } from './generate';
import { V3, isLiquidId } from './blocks';
import { column, columnV4, columnFor, seamDist } from './columns';

const SEEDS = [1, 2, 102, 777, 12345];
/** 0 and 31 hold the band; 1 and 30 are the first chunks wholly ≥ 16 from the seam (where a leak would show); 2, 15, 29 are controls. */
const CXS = [0, 1, 2, 15, 29, 30, 31];

describe('generator v4 — the seam strait (planet spec §A5, §7 test 2)', () => {
	it('equals v3 for every column ≥ 16 from the seam, and is a clean, level strait within 4', () => {
		for (const seed of SEEDS) {
			let farDiff = 0, bandBad = 0, nearChanged = 0;
			for (const cx of CXS) for (let cz = 0; cz < 32; cz++) {
				const a = new Chunk(cx, cz, 256); generateChunk(a, seed, 3);
				const b = new Chunk(cx, cz, 256); generateChunk(b, seed, 4);
				for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
					const d = seamDist(cx * 16 + lx); let colDiff = 0;
					for (let y = 0; y < 256; y++) { const i = y * 256 + lz * 16 + lx; if (a.blocks[i] !== b.blocks[i]) colDiff++; }
					if (d >= 16) farDiff += colDiff; else if (colDiff > 0) nearChanged++;
					if (d >= 4) continue;
					const at = (y: number) => b.blocks[y * 256 + lz * 16 + lx];
					for (let y = 1; y <= 103; y++) if (at(y) === V3.air || isLiquidId(at(y))) { bandBad++; break; } // solid up to the level seabed: no cave, lava, pool or geode air
					for (let y = 104; y <= 120; y++) if (at(y) !== V3.water) { bandBad++; break; } // open water up to the sea surface: no land, no ice
					for (let y = 121; y < 256; y++) if (at(y) !== V3.air) { bandBad++; break; } // nothing above the sea: no land, no leaves
				}
			}
			expect({ seed, farDiff, bandBad }).toEqual({ seed, farDiff: 0, bandBad: 0 });
			expect(nearChanged).toBeGreaterThan(10_000); // the instrument sees the band: plain v3 changes 0 columns here
		}
	}, 60_000);

	it('carves nothing within 4 of the seam (Capture.kind 2 = cave air or cave lava)', () => {
		for (const seed of SEEDS) for (const cx of [0, 31]) for (let cz = 0; cz < 32; cz++) {
			const cap: Capture = {}; generateChunkV4(new Chunk(cx, cz, 256), seed, cap);
			let carved = 0;
			for (let lx = 0; lx < 16; lx++) { if (seamDist(cx * 16 + lx) >= 4) continue; for (let lz = 0; lz < 16; lz++) for (let y = 0; y < 256; y++) if (cap.kind![y * 256 + lz * 16 + lx] === 2) carved++; }
			expect({ seed, cx, cz, carved }).toEqual({ seed, cx, cz, carved: 0 });
		}
	}, 60_000);

	it('sea ice stops on a ragged line, never within 4 of the seam', () => {
		const edges: number[] = [];
		for (let cz = 0; cz < 32; cz++) {
			const c = new Chunk(0, cz, 256); generateChunk(c, 12345, 4);
			for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) if (c.blocks[120 * 256 + lz * 16 + lx] === V3.ice) { edges.push(lx); break; }
		}
		expect(edges.length).toBeGreaterThan(20); // seed 12345 has sea ice along the seam (measured 72 rows)
		expect(Math.min(...edges)).toBeGreaterThanOrEqual(4);
		expect(new Set(edges).size).toBeGreaterThanOrEqual(3); // ragged, not a ruler line (measured x 5..8)
	});

	it('the strait’s banks wander like a natural coast, not a dug canal', () => {
		// Per seed and side: the bank is the first dry column (top block at y ≥ 120, not water/ice) going inland from the
		// seam within 16. pair = share of rows whose bank sits in the busiest two adjacent x values; runs = share of rows
		// inside runs of ≥ 12 consecutive rows with the same bank (a ruler-straight shore). Measured over these 6 seeds:
		// v3 itself 0.368 / 0.358, this v4 0.406 / 0.282, a constant forced-coast end 0.532 / 0.577 (the gate-2 canal).
		let pairSum = 0, runSum = 0, n = 0;
		for (const seed of [1, 2, 42, 102, 777, 12345]) for (const [side, cx] of [['W', 0], ['E', 31]] as const) {
			const counts = new Map<number, number>(); let rows = 0, prev = -2, run = 0, runRows = 0;
			for (let cz = 0; cz < 32; cz++) {
				const c = new Chunk(cx, cz, 256); generateChunk(c, seed, 4);
				for (let lz = 0; lz < 16; lz++) {
					let bank = -1;
					for (let k = 0; k < 16 && bank < 0; k++) {
						const lx = side === 'W' ? k : 15 - k;
						let y = 255; while (y > 0 && c.blocks[y * 256 + lz * 16 + lx] === V3.air) y--;
						const b = c.blocks[y * 256 + lz * 16 + lx];
						if (y >= 120 && b !== V3.water && b !== V3.ice) bank = k;
					}
					if (bank >= 0) { rows++; counts.set(bank, (counts.get(bank) ?? 0) + 1); }
					if (bank >= 0 && bank === prev) run++; else { if (run >= 12) runRows += run; run = bank >= 0 ? 1 : 0; }
					prev = bank;
				}
			}
			if (run >= 12) runRows += run;
			let pair = 0; for (let d = 0; d < 16; d++) pair = Math.max(pair, (counts.get(d) ?? 0) + (counts.get(d + 1) ?? 0));
			pairSum += pair / rows; runSum += runRows / rows; n++;
		}
		expect(pairSum / n).toBeLessThan(0.47);
		expect(runSum / n).toBeLessThan(0.4);
	}, 60_000);

	it('columnFor picks the generator’s column function', () => {
		for (const [x, z] of [[0, 100], [3, 200], [10, 300], [256, 256], [505, 40]]) {
			expect(columnFor(3, 2, x, z)).toEqual(column(2, x, z));
			expect(columnFor(4, 2, x, z)).toEqual(columnV4(2, x, z));
		}
		expect(columnV4(2, 2, 100).h).toBe(103); // the strait's level seabed
		expect(columnV4(2, 300, 100)).toEqual(column(2, 300, 100)); // untouched away from the seam
	});
});
