import { describe, expect, it } from 'vitest';
import { PIER_MAX, TOWER_BASE_MAX, bayEdges, bridgeOps, chooseBridge, previewBridge, sampleRun, type BridgeRun } from '../../src/build/library/bridges.js';
import { STYLE_FAMILIES } from '../../src/build/library/styles.data.js';
import { HALF, ORIENTS, STYLE, build, columnsOf, defineNarrowTest, defineShapeTests, expectOnlyAirOrWater, makeRun, type Tuple } from './bridge-helpers.js';

defineShapeTests({ kind: 'arch', spans: [25, 26, 31, 36, 49, 60], slots: ['deck', 'rail', 'arch', 'post', 'light'], wet: true });
defineShapeTests({ kind: 'suspension', spans: [61, 62, 72, 100, 160], slots: ['deck', 'rail', 'tower', 'cable', 'post', 'light'], wet: true });
describe('arch, narrow', () => defineNarrowTest('arch', 40));
describe('suspension, narrow', () => defineNarrowTest('suspension', 90));

/** What previewBridge draws for the two big kinds (`A` arch, `T` tower, `c` cable, `=` deck, `#` rail, `H`/`~`/`:` as in the small ones). */
const GOLDEN = {
	arch36: [
		'            *          *',
		'            |          |',
		'####################################',
		'====================================',
		'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
		'AAAA     AAAAAAA    AAAAAAA     AAAA',
		'AAA       AAAA        AAAA       AAA',
		'AA         AAA        AAA         AA',
		'AA         AAA        AAA         AA',
		'AA         AAA        AAA         AA',
		'AA         AAA        AAA         AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'AA~~~~~~~~~AAA~~~~~~~~AAA~~~~~~~~~AA',
		'::::::::::::::::::::::::::::::::::::',
	].join('\n'),
	suspension72: [
		'          cc                                                cc',
		'         cTTcc                                            ccTTc',
		'       cccTT ccc                                        ccc TTccc',
		'      cc  TT   cccc                                  cccc   TT  cc',
		'     cc   TT   c  ccc                              ccc  c   TT   cc',
		'    cc    TT   c   cccccc                      cccccc   c   TT    cc',
		'  ccc     TT   c   c   cccccc              cccccc   c   c   TT     ccc',
		' cc c   * TT   c   c   c   cccccccccccccccccc   c   c   c   TT *   c cc',
		'cc  c   | TT   c   c   c   c   c   cc   c   c   c   c   c   TT |   c  cc',
		'##########TT################################################TT##########',
		'==========TT================================================TT==========',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'          TT                                                TT',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'~~~~~~~~~~TT~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~TT~~~~~~~~~~',
		'::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::',
	].join('\n'),
};
const COUNTS = { arch25: 588, arch36: 840, arch60: 1388, susp61: 927, susp100: 1452, susp160: 2412 };

/** The leg columns of an arch's piers (two at each end, three at an interior pier), per bay edge. */
function archPiers(n: number): Array<{ edge: number; cols: number[] }> {
	const last = n - 1;
	return bayEdges(n, 12, 2).map((e) => {
		const [a, b] = e === 0 ? [0, 1] : e === last ? [last - 1, last] : [e - 1, e + 1];
		return { edge: e, cols: Array.from({ length: b - a + 1 }, (_, k) => a + k) };
	});
}

describe('chooseBridge, all four kinds', () => {
	// Red on: a range edge moved by one for any kind, a kind swapped, or the old wave-1 table (arch and suspension null).
	it('deck up to 8, pier 9..24, arch 25..60, suspension 61..160, nothing beyond', () => {
		expect([1, 4, 8, 9, 16, 24, 25, 40, 60, 61, 100, 160].map(chooseBridge)).toEqual(
			['deck', 'deck', 'deck', 'pier', 'pier', 'pier', 'arch', 'arch', 'arch', 'suspension', 'suspension', 'suspension']);
		expect([0, -1, 161, 1000].map(chooseBridge)).toEqual([null, null, null, null]);
	});
});

describe('arch', () => {
	/** A sloped deck (one block up every 4 columns) over an uneven bed, the water following the deck down 8. */
	const sloped = (n: number): BridgeRun => {
		const base = sampleRun('arch', n);
		const y = base.y.map((_, i) => 40 + Math.floor(i / 4));
		return { ...base, y, ground: y.map((v) => v - 8), floor: y.map((v, i) => v - 8 - 6 - ((i * 5) % 3)) };
	};
	/** The water only 4 below the deck: little room, so a lower, flatter arch. */
	const low = (n: number): BridgeRun => {
		const base = sampleRun('arch', n);
		return { ...base, ground: base.y.map((v) => v - 4), floor: base.y.map((v) => v - 12) };
	};
	for (const n of [25, 36, 60]) for (const o of ORIENTS) {
		for (const [label, mk] of [
			['flat', (m: number, orient: typeof o) => makeRun('arch', m, orient)],
			['sloped', (m: number, orient: typeof o) => makeRun('arch', m, orient, sloped(m))],
			['low', (m: number, orient: typeof o) => makeRun('arch', m, orient, low(m))],
		] as const) {
			const run = mk(n, o);
			const { ops, tuples, at } = build('arch', run);
			const at0 = (i: number) => tuples.filter((t) => t.i === i && t.o === 0 && t.b === STYLE.arch).map((t) => t.y).sort((a, b) => a - b);

			// Red on: a pier leg that starts above its column's floor (`floor + 1` -> `floor + 2`), stops short of the deck, a missing cross beam or lamp.
			it(`arch ${n} ${o} ${label}: every pier leg is solid from its floor to the deck, with a beam on top and a lamp on each interior pier`, () => {
				for (const { edge, cols } of archPiers(n)) {
					for (const i of cols) {
						for (const s of [-1, 1]) for (let y = run.floor![i] + 1; y <= run.y[i] - 1; y++) expect(at.get(`${i},${s * HALF},${y}`)?.b, `pier ${edge} col ${i} leg ${s} y ${y}`).toBe(STYLE.arch);
						for (let k = -HALF + 1; k <= HALF - 1; k++) expect(at.get(`${i},${k},${run.y[i] - 1}`)?.b).toBe(STYLE.arch);
					}
					if (edge !== 0 && edge !== n - 1) for (const s of [-1, 1]) expect(at.get(`${edge},${s * HALF},${run.y[edge] + 3}`)?.b).toBe(STYLE.light);
				}
			});

			// Red on: a ring that is not one connected curve (the `max(r, neighbours)` joint removed), a crown that stops short of the deck or pokes through it, an opening that is not clear.
			it(`arch ${n} ${o} ${label}: each bay is one connected arch, its crown touches the deck, the opening under it is clear`, () => {
				const piers = archPiers(n);
				for (let k = 0; k + 1 < piers.length; k++) {
					const ra = piers[k].cols[piers[k].cols.length - 1] + 1, rb = piers[k + 1].cols[0] - 1;
					let ymin = Infinity, crown = -Infinity;
					for (let i = ra; i <= rb; i++) {
						ymin = Math.min(ymin, run.y[i]);
						const ring = at0(i);
						expect(ring.length, `bay ${k} col ${i} has a ring`).toBeGreaterThan(0);
						expect(ring[ring.length - 1] - ring[0], `bay ${k} col ${i} ring is contiguous`).toBe(ring.length - 1);
						expect(ring[0], `bay ${k} col ${i}: the arch stands clear of the water`).toBeGreaterThanOrEqual(run.ground[i] + 2);
						crown = Math.max(crown, ring[ring.length - 1]);
						expect(ring[ring.length - 1], `bay ${k} col ${i} stays under the deck`).toBeLessThanOrEqual(run.y[i] - 1);
						// Clear opening: nothing at the centre line between the ground and the ring.
						for (let y = run.ground[i] + 1; y < ring[0]; y++) expect(at.has(`${i},0,${y}`), `bay ${k} col ${i} y ${y} must be open`).toBe(false);
						if (i > ra) {
							const prev = at0(i - 1);
							expect(Math.max(prev[0], ring[0]) <= Math.min(prev[prev.length - 1], ring[ring.length - 1]), `bay ${k} cols ${i - 1}/${i} share a face`).toBe(true);
						}
					}
					expect(crown, `bay ${k} crown touches the deck`).toBe(ymin - 1);
					// The springers: the ring runs one column into each pier, at the height of the first and last column, across the full width.
					for (const [pc, ic] of [[ra - 1, ra], [rb + 1, rb]]) for (let o = -HALF; o <= HALF; o++) expect(at.get(`${pc},${o},${at0(ic)[0]}`)?.b, `bay ${k} springer ${pc},${o}`).toBe(STYLE.arch);
					// The crown is at the middle of the bay, not a corner.
					const mid = Math.floor((ra + rb) / 2);
					expect(at0(mid)[at0(mid).length - 1], `bay ${k} middle`).toBe(crown);
					// Spandrel walls on both edges, hollow in the middle above the ring.
					for (let i = ra; i <= rb; i++) {
						const top = at0(i)[at0(i).length - 1];
						for (let y = top + 1; y <= run.y[i] - 1; y++) {
							for (const s of [-1, 1]) expect(at.get(`${i},${s * HALF},${y}`)?.b, `bay ${k} col ${i} spandrel y ${y}`).toBe(STYLE.arch);
							expect(at.has(`${i},0,${y}`), `bay ${k} col ${i} hollow y ${y}`).toBe(false);
						}
					}
				}
				expectOnlyAirOrWater(run, ops, `arch ${n} ${o} ${label}`);
			});
		}
	}

	// Red on: the arch ignoring how little room there is (a fixed rise): it would build rings into the water, or into terrain.
	it('with the deck only one block above the water it degrades to a flat slab and still touches air and water only', () => {
		for (const n of [25, 40]) {
			const base = sampleRun('pier', n);
			const run: BridgeRun = { ...base, floor: base.floor!.map((f) => f - 2) };
			const ops = bridgeOps('arch', run, HALF, STYLE) as never as Array<{ x: number; y: number; z: number; over?: string }>;
			expect(Array.isArray(ops)).toBe(true);
			expectOnlyAirOrWater(run, ops as never, `shallow arch ${n}`);
		}
	});

	// Red on: terrain cells not skipped (the `y <= floor[i]` check removed): on dry ground one block under the deck the slab's cells would land inside the ground.
	it('over dry ground (flat, and a V-shaped valley) the arch meets the ground and edits only air', () => {
		for (const n of [25, 36]) for (const o of ORIENTS) for (const shape of ['flat', 'valley'] as const) {
			const base = sampleRun('pier', n);
			const g = base.y.map((_, i) => 39 - (shape === 'flat' ? 0 : Math.min(i, n - 1 - i, 6)));
			const run = makeRun('arch', n, o, { ...base, ground: g, floor: g });
			const { ops } = build('arch', run);
			expectOnlyAirOrWater(run, ops, `dry ${shape} ${n} ${o}`);
			expect(ops.some((op) => op.over)).toBe(false);
			expect(ops.length).toBeGreaterThan(100);
		}
	});

	// Red on: the leg cap missing, set to 21, or applied to the piers only and not the abutments.
	it(`a leg of ${PIER_MAX} blocks builds, one more is an error`, () => {
		const deep = (extra: number): BridgeRun => {
			const base = sampleRun('arch', 36);
			return { ...base, floor: base.y.map((y) => y - 1 - 20 - extra), ground: base.y.map((y) => y - 8) };
		};
		expect(PIER_MAX).toBe(20);
		expect(Array.isArray(bridgeOps('arch', deep(0), HALF, STYLE))).toBe(true);
		expect(bridgeOps('arch', deep(1), HALF, STYLE)).toMatchObject({ err: expect.stringMatching(/^pier-too-tall/) });
	});

	// Red on: any change of the shape or the amount built; the spec's estimate (900 at width 5) must stay within 25% at a typical 36 columns.
	it('the real counts at width 5', () => {
		const count = (n: number) => (bridgeOps('arch', makeRun('arch', n), HALF, STYLE) as unknown[]).length;
		expect([count(25), count(36), count(60)]).toEqual([COUNTS.arch25, COUNTS.arch36, COUNTS.arch60]);
		expect(count(36)).toBeGreaterThan(900 * 0.75);
		expect(count(36)).toBeLessThan(900 * 1.25);
	});

	// Red on: any change of shape.
	it('preview, 36 columns', () => {
		expect(previewBridge('arch', 36)).toBe(GOLDEN.arch36);
	});
});

describe('suspension', () => {
	const lift = (t: Tuple[], i: number, o: number, b: string) => t.filter((x) => x.i === i && x.o === o && x.b === b).map((x) => x.y).sort((a, c) => a - c);
	const towerCols = (n: number) => {
		const tA = Math.max(3, Math.round(n * 0.14));
		return { tA, tB: n - 2 - tA, H: Math.min(22, Math.max(8, Math.round(n / 8))) };
	};
	for (const n of [61, 72, 100, 160]) for (const o of ORIENTS) {
		const run = makeRun('suspension', n, o);
		const { tuples, at } = build('suspension', run);
		const { tA, tB, H } = towerCols(n);

		// Red on: a tower missing or in the wrong column, a leg that does not reach the floor, not the same height at both ends, a missing top beam, or the tower height not growing with the span.
		it(`suspension ${n} ${o}: two towers, legs from the floor to the same top, joined by beams`, () => {
			expect(columnsOf(tuples, STYLE.tower)).toEqual([tA, tA + 1, tB, tB + 1]);
			const top = run.y[0] + H;
			for (const i of [tA, tA + 1, tB, tB + 1]) {
				for (const s of [-1, 1]) for (let y = run.floor![i] + 1; y <= top; y++) expect(at.get(`${i},${s * HALF},${y}`)?.b, `tower col ${i} leg ${s} y ${y}`).toBe(STYLE.tower);
				expect(at.has(`${i},${HALF},${top + 1}`), 'the cable rides above the tower, not inside it').toBe(true);
				for (let k = -HALF + 1; k <= HALF - 1; k++) expect(at.get(`${i},${k},${top}`)?.b, `beam ${i},${k}`).toBe(STYLE.tower);
				expect(lift(tuples, i, 0, STYLE.tower).length, 'two beams per tower column').toBe(2);
			}
		});

		// Red on: a broken cable (a missing fill cell), a cable that does not reach the deck ends or the centre, cable cells in or under the deck, a cable on one side only.
		it(`suspension ${n} ${o}: one connected cable per side from deck end to deck end over both towers, sagging to the middle`, () => {
			for (const s of [-1, 1]) {
				const cells = new Set(tuples.filter((t) => t.o === s * HALF && (t.b === STYLE.cable || t.b === STYLE.tower)).map((t) => `${t.i},${t.y}`));
				const seen = new Set<string>();
				const q = [`0,${run.y[0] + 2}`];
				expect(cells.has(q[0]), 'the cable starts one above the rail at the first column').toBe(true);
				while (q.length) {
					const k = q.pop()!;
					if (seen.has(k) || !cells.has(k)) continue;
					seen.add(k);
					const [i, y] = k.split(',').map(Number);
					q.push(`${i + 1},${y}`, `${i - 1},${y}`, `${i},${y + 1}`, `${i},${y - 1}`);
				}
				expect(seen.has(`${n - 1},${run.y[n - 1] + 2}`), `side ${s}: the strand reaches the far end`).toBe(true);
				expect(cells.size, `side ${s}: nothing of the cable is detached`).toBe(seen.size);
			}
			const cables = tuples.filter((t) => t.b === STYLE.cable);
			for (const t of cables) expect(t.y, 'cable stays above the rail').toBeGreaterThanOrEqual(run.y[t.i] + 2);
			const mid = Math.floor((n - 1) / 2);
			const lowest = Math.max(...lift(tuples, mid, HALF, STYLE.cable));
			expect(lowest, 'the cable itself sags to three above the deck at the middle').toBe(run.y[mid] + 3);
			expect(Math.max(...cables.map((t) => t.y)), 'and rises one above the tower tops').toBe(run.y[0] + H + 1);
		});

		// Red on: hangers missing, not every 4 columns from each tower, not reaching the deck rail or the cable, or on one side.
		it(`suspension ${n} ${o}: hangers every 4 columns from the deck rail up to the cable`, () => {
			let hangers = 0;
			for (let i = tA + 2; i < tB; i++) {
				const dd = Math.min(i - (tA + 1), tB - i);
				if (dd % 4 !== 0) continue;
				hangers++;
				for (const s of [-1, 1]) {
					const ys = lift(tuples, i, s * HALF, STYLE.cable);
					expect(ys[0], `col ${i} hangs from the rail`).toBe(run.y[i] + 2);
					expect(ys[ys.length - 1] - ys[0], `col ${i} is one strand`).toBe(ys.length - 1);
				}
			}
			expect(hangers).toBeGreaterThanOrEqual(Math.floor((tB - tA - 1) / 8));
		});

		// Red on: a lamp missing from either approach or only on one side.
		it(`suspension ${n} ${o}: a lamp each side at both approaches`, () => {
			for (const i of [tA - 2, n - 1 - (tA - 2)]) for (const s of [-1, 1]) {
				expect(at.get(`${i},${s * HALF},${run.y[i] + 2}`)?.b).toBe(STYLE.post);
				expect(at.get(`${i},${s * HALF},${run.y[i] + 3}`)?.b).toBe(STYLE.light);
			}
		});
	}

	// Red on: the tower height not scaling with the span (8 at 61 up to 20 at 160), or leaving the 8..22 range.
	it('towers rise n / 8 above the deck, between 8 and 22', () => {
		const top = (n: number) => Math.max(...build('suspension', makeRun('suspension', n)).tuples.filter((t) => t.b === STYLE.tower).map((t) => t.y)) - 40;
		expect([61, 100, 160].map(top)).toEqual([8, 13, 20]);
	});

	// Red on: the tower cap missing or 41, an err with no message prefix.
	it(`a tower foot of ${TOWER_BASE_MAX} blocks builds, one more is an error`, () => {
		const deep = (extra: number): BridgeRun => {
			const base = sampleRun('suspension', 80);
			return { ...base, floor: base.y.map((y) => y - 1 - TOWER_BASE_MAX - extra), ground: base.y.map((y) => y - 9) };
		};
		expect(TOWER_BASE_MAX).toBe(40);
		expect(Array.isArray(bridgeOps('suspension', deep(0), HALF, STYLE))).toBe(true);
		expect(bridgeOps('suspension', deep(1), HALF, STYLE)).toMatchObject({ err: expect.stringMatching(/^pier-too-tall/) });
	});

	// Red on: any change of what is built; the spec's estimate (2,000 at width 5) holds within a quarter at a long span.
	it('the real counts at width 5', () => {
		const count = (n: number) => (bridgeOps('suspension', makeRun('suspension', n), HALF, STYLE) as unknown[]).length;
		expect([count(61), count(100), count(160)]).toEqual([COUNTS.susp61, COUNTS.susp100, COUNTS.susp160]);
		expect(count(160)).toBeGreaterThan(2000 * 0.75);
		expect(count(160)).toBeLessThan(2000 * 1.25);
	});

	// Red on: any change of shape.
	it('preview, 72 columns', () => {
		expect(previewBridge('suspension', 72)).toBe(GOLDEN.suspension72);
	});
});

describe('every style family can draw the big bridges', () => {
	// Red on: a generator reading a slot that a family's styles do not fill (cable, tower, arch), or drawing a block that is not one of the style's slots.
	it('arch and suspension: only blocks of the style, in every style of every family', () => {
		for (const [family, set] of Object.entries(STYLE_FAMILIES)) for (const style of set) {
			const own = new Set([style.deck, style.rail, style.pier, style.arch, style.cable, style.tower, style.post, style.light]);
			for (const [kind, n] of [['arch', 36], ['suspension', 72]] as const) {
				const ops = bridgeOps(kind, makeRun(kind, n), HALF, style);
				expect(Array.isArray(ops), `${family}/${style.name} ${kind}`).toBe(true);
				for (const op of ops as Array<{ b: string | null }>) expect(own.has(op.b!), `${family}/${style.name} ${kind}: ${op.b}`).toBe(true);
			}
		}
	});
});
