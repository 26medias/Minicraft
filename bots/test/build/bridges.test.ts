import { describe, expect, it } from 'vitest';
import { PIER_MAX, bayEdges, bridgeOps, chooseBridge, previewBridge, sampleRun, type BridgeKind } from '../../src/build/library/bridges.js';
import { STYLE_FAMILIES } from '../../src/build/library/styles.data.js';
import { HALF, ORIENTS, STYLE, build, columnsOf, defineNarrowTest, defineShapeTests, expectOnlyAirOrWater, makeRun } from './bridge-helpers.js';

/** The real counts at width 5 (a change detector; the spec's estimates are checked separately). */
const COUNTS = { deck8: 56, pier16: 158, pier24: 260 };
/** What previewBridge draws: a side view, `=` deck, `#` rail, `H` pier, `*` light, `|` post, `~` water, `:` bed. */
const GOLDEN = {
	deck8: [
		'########',
		'========',
		'~~~~~~~~',
		'~~~~~~~~',
		'~~~~~~~~',
		'::::::::',
	].join('\n'),
	pier12: [
		'    *  *',
		'    |  |',
		'############',
		'============',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'~~~~H~~H~~~~',
		'::::::::::::',
	].join('\n'),
	pier24: [
		'     *   *    *   *',
		'     |   |    |   |',
		'########################',
		'========================',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'~~~~~H~~~H~~~~H~~~H~~~~~',
		'::::::::::::::::::::::::',
	].join('\n'),
};


describe('chooseBridge', () => {
	// Red on: a range edge moved by one (`<= 8` -> `< 8`, `<= 24` -> `< 24`), a kind swapped, or a span of 0 or less given a kind.
	it('picks deck up to 8, pier 9..24, and nothing else in this wave', () => {
		const pick = (s: number) => chooseBridge(s);
		expect([1, 4, 8].map(pick)).toEqual(['deck', 'deck', 'deck']);
		expect([9, 16, 24].map(pick)).toEqual(['pier', 'pier', 'pier']);
		expect([0, -3, 25, 60, 61, 160, 161].map(pick)).toEqual([null, null, null, null, null, null, null]);
	});
});

defineShapeTests({ kind: 'deck', spans: [2, 4, 7, 8], slots: ['deck', 'rail'], wet: false });
defineShapeTests({ kind: 'pier', spans: [9, 10, 13, 16, 24], slots: ['deck', 'rail', 'pier', 'post', 'light'], wet: true });
describe('deck, narrow', () => defineNarrowTest('deck', 6));
describe('pier, narrow', () => defineNarrowTest('pier', 20));

describe('bridgeOps: deck and pier', () => {
	describe('pier legs', () => {
		/** An uneven bed and a deck that rises one block twice, to prove each leg goes to its own column's floor. */
		const bumpy = (n: number) => {
			const base = sampleRun('pier', n);
			return { ...base, floor: base.floor!.map((f, i) => f - ((i * 7) % 5)), y: base.y.map((y, i) => y + (i >= 5 ? 1 : 0) + (i >= 12 ? 1 : 0)), ground: base.ground.map((g, i) => (i >= 5 ? g + 1 : g) + (i >= 12 ? 1 : 0)) };
		};
		for (const n of [9, 16, 24]) for (const o of ORIENTS) {
			// Red on: a leg that starts above the floor (`floor + 1` -> `floor + 2`), stops short of the deck, or skips a cell; a cross beam missing.
			it(`pier ${n} ${o}: every leg is solid from its column's floor to the deck, with a cross beam`, () => {
				const run = makeRun('pier', n, o, bumpy(n));
				const { tuples, at } = build('pier', run);
				const piers = columnsOf(tuples, STYLE.pier);
				expect(piers.length).toBeGreaterThanOrEqual(1);
				for (const p of piers) {
					for (const s of [-1, 1]) for (let y = run.floor![p] + 1; y <= run.y[p] - 1; y++) expect(at.get(`${p},${s * HALF},${y}`)?.b, `pier ${p} leg ${s} at y ${y}`).toBe(STYLE.pier);
					for (let k = -HALF + 1; k <= HALF - 1; k++) expect(at.get(`${p},${k},${run.y[p] - 1}`)?.b, `pier ${p} beam ${k}`).toBe(STYLE.pier);
					expect(at.has(`${p},${HALF},${run.floor![p]}`)).toBe(false);
				}
				expectOnlyAirOrWater(run, bridgeOps('pier', run, HALF, STYLE) as never, `bumpy ${n}`);
			});
		}

		// Red on: piers more than 7 apart or more than 7 from a bank (`6` -> `12` in bayEdges), a pier at column 0 or n-1, no pier at all for a short span.
		it('piers stand 4 to 7 columns apart (the mirrored layout nearest 6), never at the ends, at least one', () => {
			for (let n = 9; n <= 24; n++) {
				const piers = columnsOf(build('pier', makeRun('pier', n)).tuples, STYLE.pier);
				expect(piers.length, `n=${n}`).toBeGreaterThanOrEqual(1);
				expect(piers[0], `n=${n}`).toBeGreaterThanOrEqual(1);
				expect(piers[0], `n=${n}`).toBeLessThanOrEqual(7);
				expect(n - 1 - piers[piers.length - 1], `n=${n}`).toBeLessThanOrEqual(7);
				for (let k = 1; k < piers.length; k++) expect(piers[k] - piers[k - 1], `n=${n}`).toBeLessThanOrEqual(7);
				expect(piers.map((p) => n - 1 - p).reverse(), `n=${n}`).toEqual(piers);
			}
		});

		// Red on: lamps missing, on one side only, or a light without its post.
		it('a lamp on each rail at every pier: post above the rail, light on top', () => {
			const run = makeRun('pier', 24);
			const { tuples, at } = build('pier', run);
			const piers = columnsOf(tuples, STYLE.pier);
			expect(columnsOf(tuples, STYLE.light)).toEqual(piers);
			for (const p of piers) for (const s of [-1, 1]) {
				expect(at.get(`${p},${s * HALF},${run.y[p] + 2}`)?.b).toBe(STYLE.post);
				expect(at.get(`${p},${s * HALF},${run.y[p] + 3}`)?.b).toBe(STYLE.light);
			}
		});

		// Red on: the cap (PIER_MAX, 20) moved to 21 or removed (a 20-block leg must build, a 21-block one must be an error, not a floating pier).
		it('a leg of 20 blocks builds, one more is an error', () => {
			const deep = (extra: number) => ({ ...sampleRun('pier', 16), floor: sampleRun('pier', 16).y.map((y) => y - 1 - 20 - extra), ground: sampleRun('pier', 16).y.map((y) => y - 1) });
			expect(PIER_MAX).toBe(20);
			expect(Array.isArray(bridgeOps('pier', deep(0), HALF, STYLE))).toBe(true);
			const e = bridgeOps('pier', deep(1), HALF, STYLE);
			expect(Array.isArray(e)).toBe(false);
			expect(e).toMatchObject({ err: expect.stringMatching(/^pier-too-tall/) });
		});
	});

	describe('the deck follows the profile within the grade', () => {
		const sloped = (steps: number[]) => {
			const base = sampleRun('pier', 16);
			let y = 40;
			const ys = base.y.map((_, i) => (y += steps.includes(i) ? 1 : 0));
			return { ...base, y: ys, ground: ys.map((v) => v - 1), floor: ys.map((v) => v - 9) };
		};
		// Red on: the deck drawn flat at y[0] (the profile ignored), or lamps and rails at a fixed height.
		it('a climb of one block every 4 columns is built at the profile', () => {
			const run = sloped([4, 8, 12]);
			const { at } = build('pier', run);
			for (let i = 0; i < 16; i++) {
				expect(at.get(`${i},0,${run.y[i]}`)?.b).toBe(STYLE.deck);
				expect(at.get(`${i},${HALF},${run.y[i] + 1}`)?.b).toBe(STYLE.rail);
			}
			expect(new Set(run.y).size).toBe(4);
		});
		// Red on: the grade check removed or loosened (a step of 2, or two steps within three columns, accepted).
		it('a step of 2, or two steps within three columns, is an error', () => {
			const two = { ...sloped([]), y: sampleRun('pier', 16).y.map((y, i) => y + (i >= 6 ? 2 : 0)) };
			two.ground = two.y.map((y) => y - 1);
			expect(bridgeOps('pier', two, HALF, STYLE)).toMatchObject({ err: expect.stringMatching(/^bridge-grade/) });
			expect(bridgeOps('pier', sloped([4, 6]), HALF, STYLE)).toMatchObject({ err: expect.stringMatching(/^bridge-grade/) });
			expect(Array.isArray(bridgeOps('pier', sloped([4, 7]), HALF, STYLE))).toBe(true);
		});
	});

	describe('shapes it refuses', () => {
		const err = (r: unknown) => (r as { err?: string }).err ?? '';
		// Red on: the span range not checked (a 9-column deck or an 8-column pier accepted), or the wrong range for a kind.
		it('a span outside the kind is an error', () => {
			expect(err(bridgeOps('deck', makeRun('pier', 9), HALF, STYLE))).toMatch(/^bridge-span/);
			expect(err(bridgeOps('pier', makeRun('deck', 8), HALF, STYLE))).toMatch(/^bridge-span/);
			expect(err(bridgeOps('pier', makeRun('pier', 25), HALF, STYLE))).toMatch(/^bridge-span/);
		});
		// Red on: a bent or gapped column list accepted; a one-column run.
		it('a run that is not a straight unit-stepped line is an error', () => {
			const r = makeRun('pier', 12);
			const bent = { ...r, cols: r.cols.map((c, i) => (i === 6 ? { x: c.x, z: c.z + 1 } : c)) };
			const gap = { ...r, cols: r.cols.map((c, i) => (i >= 6 ? { x: c.x + 1, z: c.z } : c)) };
			expect(err(bridgeOps('pier', bent, HALF, STYLE))).toBe('bridge-not-straight');
			expect(err(bridgeOps('pier', gap, HALF, STYLE))).toBe('bridge-not-straight');
			expect(err(bridgeOps('deck', { ...r, cols: r.cols.slice(0, 1), y: [40], ground: [39] }, HALF, STYLE))).toBe('bridge-too-short');
		});
		// Red on: a deck at or below the ground accepted (it would be placed into terrain).
		it('a deck at or below the ground under it is an error', () => {
			const r = makeRun('deck', 6);
			expect(err(bridgeOps('deck', { ...r, ground: r.ground.map((g, i) => (i === 3 ? 40 : g)) }, HALF, STYLE))).toBe('bridge-below-ground at column 3');
		});
		// Red on: arrays of different lengths accepted.
		it('arrays of different lengths are an error', () => {
			const r = makeRun('deck', 6);
			expect(err(bridgeOps('deck', { ...r, y: r.y.slice(1) }, HALF, STYLE))).toBe('bridge-arrays');
		});
		// Red on: a kind with no generator returning ops (wave 2 replaces this test with the real arch and suspension).
		it('arch and suspension are not built yet', () => {
			expect(err(bridgeOps('arch', makeRun('arch', 30), HALF, STYLE))).toMatch(/^bridge-kind-not-built/);
			expect(err(bridgeOps('suspension', makeRun('suspension', 80), HALF, STYLE))).toMatch(/^bridge-kind-not-built/);
		});
	});

	describe('bayEdges', () => {
		// Red on: rounding that is not mirrored (Math.round(k * span / m)), a bay count of the wrong parity, edges not 0 and n-1.
		it('is mirror-symmetric, starts at 0, ends at n-1, and never has a bay wider than 1.7x the target', () => {
			for (const [width, minBays, lo, hi] of [[6, 2, 9, 24], [12, 2, 25, 60]] as const) for (let n = lo; n <= hi; n++) {
				const e = bayEdges(n, width, minBays);
				expect(e[0]).toBe(0);
				expect(e[e.length - 1]).toBe(n - 1);
				expect(e.map((p) => n - 1 - p).reverse(), `${width}/${n}`).toEqual(e);
				for (let k = 1; k < e.length; k++) {
					expect(e[k] - e[k - 1], `${width}/${n}`).toBeGreaterThanOrEqual(2);
					expect(e[k] - e[k - 1], `${width}/${n}`).toBeLessThanOrEqual(Math.ceil(width * 1.7));
				}
			}
		});
	});

	describe('sizes at width 5 (spec estimates: deck about 70, pier about 400)', () => {
		const count = (kind: BridgeKind, n: number) => (bridgeOps(kind, makeRun(kind, n), HALF, STYLE) as unknown[]).length;
		// Red on: any change of what is built (the exact counts are a change detector); the spec's estimates must stay within a factor of 2.
		it('the real counts', () => {
			expect([count('deck', 8), count('pier', 16), count('pier', 24)]).toEqual([COUNTS.deck8, COUNTS.pier16, COUNTS.pier24]);
			expect(count('deck', 8)).toBeGreaterThan(70 / 2);
			expect(count('deck', 8)).toBeLessThan(70 * 2);
			expect(count('pier', 24)).toBeGreaterThan(400 / 2);
			expect(count('pier', 24)).toBeLessThan(400 * 2);
		});
	});
});

describe('previewBridge (a golden, so a person can see the shape)', () => {
	// Red on: any change of shape; and a preview that disagrees with bridgeOps (it is drawn from the ops).
	it('deck, 8 columns', () => {
		expect(previewBridge('deck', 8)).toBe(GOLDEN.deck8);
	});
	it('pier, 24 columns', () => {
		expect(previewBridge('pier', 24)).toBe(GOLDEN.pier24);
	});
	it('pier, 12 columns', () => {
		expect(previewBridge('pier', 12)).toBe(GOLDEN.pier12);
	});
});

describe('every style family can draw these bridges (needs the bridge slots of styles.data.ts)', () => {
	// Red on: a generator reading a slot that a family's styles do not fill, or drawing a block that is not one of the style's slots.
	it('deck and pier: only blocks of the style, in every style of every family', () => {
		for (const [family, set] of Object.entries(STYLE_FAMILIES)) for (const style of set) {
			const own = new Set([style.deck, style.rail, style.pier, style.arch, style.cable, style.tower, style.post, style.light]);
			for (const [kind, n] of [['deck', 4], ['deck', 8], ['pier', 12], ['pier', 24]] as const) {
				const ops = bridgeOps(kind, makeRun(kind, n), HALF, style);
				expect(Array.isArray(ops), `${family}/${style.name} ${kind}`).toBe(true);
				for (const op of ops as Array<{ b: string | null }>) expect(own.has(op.b!), `${family}/${style.name} ${kind}: ${op.b}`).toBe(true);
			}
		}
	});
});
