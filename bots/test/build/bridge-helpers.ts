/** Shared by the bridge tests: oriented sample runs, a fake lake, and the frame (column i, offset o) of an op. */
import { describe, expect, it } from 'vitest';
import { PREVIEW_STYLE, bridgeOps, sampleRun, type BridgeKind, type BridgeOp, type BridgeRun, type BridgeStyle } from '../../src/build/library/bridges.js';

export type Orient = 'x+' | 'x-' | 'z+' | 'z-';
export const ORIENTS: readonly Orient[] = ['x+', 'x-', 'z+', 'z-'];
export const HALF = 2;
export const STYLE: BridgeStyle = PREVIEW_STYLE;

/** The sample run turned to run along +x, -x, +z or -z (columns 100..100+n-1 or the reverse, at z 200 or x 200). */
export function orient(run: BridgeRun, o: Orient): BridgeRun {
	const n = run.cols.length;
	const cols = run.cols.map((c, i) => {
		if (o === 'x+') return c;
		if (o === 'x-') return { x: 100 + n - 1 - i, z: 200 };
		if (o === 'z+') return { x: 200, z: 100 + i };
		return { x: 200, z: 100 + n - 1 - i };
	});
	return { ...run, cols };
}

/** A flat sample bridge, optionally with a different deck profile, floor or ground. */
export function makeRun(kind: BridgeKind, span: number, o: Orient = 'x+', over: Partial<BridgeRun> = {}): BridgeRun {
	return orient({ ...sampleRun(kind, span), ...over }, o);
}

/** The (column, offset) of an op in a run's frame: i along the run, o across (positive to the run's left-hand perpendicular (-dz, dx)). */
export function frameOf(run: BridgeRun): (x: number, z: number) => { i: number; o: number } | null {
	const c0 = run.cols[0], c1 = run.cols[1];
	const dx = c1.x - c0.x, dz = c1.z - c0.z;
	return (x, z) => {
		const i = (x - c0.x) * dx + (z - c0.z) * dz;
		const o = (x - c0.x) * -dz + (z - c0.z) * dx;
		return { i, o };
	};
}

export interface Tuple { i: number; o: number; y: number; b: string }

export function build(kind: BridgeKind, run: BridgeRun, half = HALF): { ops: BridgeOp[]; tuples: Tuple[]; at: Map<string, Tuple> } {
	const ops = bridgeOps(kind, run, half, STYLE);
	if ('err' in ops) throw new Error(`bridgeOps ${kind}: ${ops.err}`);
	const f = frameOf(run);
	const tuples = ops.map((op) => ({ ...f(op.x, op.z)!, y: op.y, b: op.b! }));
	return { ops, tuples, at: new Map(tuples.map((t) => [`${t.i},${t.o},${t.y}`, t])) };
}

/** What the fake lake holds at a cell: bed (solid) up to floor[i], water up to ground[i], air above; air outside the run. Uniform across the width. */
export function lakeAt(run: BridgeRun, x: number, y: number, z: number): 'air' | 'water' | 'solid' {
	const { i } = frameOf(run)(x, z)!;
	if (i < 0 || i >= run.cols.length) return 'air';
	const floor = run.floor ?? run.ground;
	if (y <= floor[i]) return 'solid';
	return y <= run.ground[i] ? 'water' : 'air';
}

/** Every op lands on air, or on water with `over: 'water'`; a water cell without the mark, or a mark on air, fails. */
export function expectOnlyAirOrWater(run: BridgeRun, ops: readonly BridgeOp[], label: string): void {
	for (const op of ops) {
		const w = lakeAt(run, op.x, op.y, op.z);
		expect(w, `${label}: ${op.b} at ${op.x},${op.y},${op.z} is inside the bed`).not.toBe('solid');
		expect(op.over, `${label}: ${op.b} at ${op.x},${op.y},${op.z} over ${w}`).toBe(w === 'water' ? 'water' : undefined);
	}
}

/** The axis-aligned box of the run's columns widened by `half`; every op must lie in it. */
export function expectInFootprint(run: BridgeRun, ops: readonly BridgeOp[], half: number, label: string): void {
	const xs = run.cols.map((c) => c.x), zs = run.cols.map((c) => c.z);
	const x0 = Math.min(...xs) - half, x1 = Math.max(...xs) + half, z0 = Math.min(...zs) - half, z1 = Math.max(...zs) + half;
	for (const op of ops) {
		expect(op.x >= x0 && op.x <= x1 && op.z >= z0 && op.z <= z1, `${label}: ${op.b} at ${op.x},${op.y},${op.z} outside ${x0}..${x1} x ${z0}..${z1}`).toBe(true);
	}
}

/** The columns (indices) where some leg of block `b` stands, sorted. */
export function columnsOf(tuples: readonly Tuple[], b: string): number[] {
	return [...new Set(tuples.filter((t) => t.b === b).map((t) => t.i))].sort((a, c) => a - c);
}

/** The tuples as a sorted list of strings: equal sets mean equal shapes. */
export const shapeOf = (tuples: readonly Tuple[]): string[] => tuples.map((t) => `${t.i},${t.o},${t.y},${t.b}`).sort();

/** The shape mirrored along the run (i -> n-1-i) and across it (o -> -o). */
export function mirrored(tuples: readonly Tuple[], n: number): { along: string[]; across: string[] } {
	return {
		along: shapeOf(tuples.map((t) => ({ ...t, i: n - 1 - t.i }))),
		across: shapeOf(tuples.map((t) => ({ ...t, o: -t.o }))),
	};
}

// ---- the property tests every kind shares -----------------------------------------------------------------------------------

export interface ShapeSpec {
	kind: BridgeKind;
	/** Spans (columns) to test: the edges of the kind's range, an odd and an even length. */
	spans: number[];
	/** The style slots the kind draws with, as block names (the preview style names them after the slot). */
	slots: string[];
	/** Whether the sample lake puts any of it into water (every kind but the deck). */
	wet: boolean;
}

/** Registers the shared tests for one kind over every span and every orientation. Each `it` names what turns it red. */
export function defineShapeTests(spec: ShapeSpec): void {
	const { kind, spans, slots, wet } = spec;
	describe(`${kind}: the shape every bridge has`, () => {
		for (const n of spans) for (const o of ORIENTS) {
			const label = `${kind} ${n} ${o}`;
			const run = makeRun(kind, n, o);
			const { ops, tuples, at } = build(kind, run);

			// Red on: a deck cell skipped (a column or an offset missing, e.g. the loop `o <= half` becoming `o < half`), or placed at the wrong height.
			it(`${label}: the deck is continuous, full width, at the profile`, () => {
				for (let i = 0; i < n; i++) for (let k = -HALF; k <= HALF; k++) {
					// A suspension tower leg stands in the deck's edge cell; everywhere else it is the deck block.
					const b = at.get(`${i},${k},${run.y[i]}`)?.b;
					expect(b === STYLE.deck || (kind === 'suspension' && Math.abs(k) === HALF && b === STYLE.tower), `${label} deck at ${i},${k} is ${b}`).toBe(true);
				}
			});

			// Red on: the railing on one side only, a gap in it, a rail on an inner column, or at the wrong height.
			it(`${label}: railings on both edges along the whole run, nowhere else`, () => {
				const rails = tuples.filter((t) => t.b === STYLE.rail);
				for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
					const t = at.get(`${i},${s * HALF},${run.y[i] + 1}`);
					// A tower leg stands where the rail would (suspension); everywhere else the rail is there.
					expect(t?.b === STYLE.rail || t?.b === STYLE.tower, `${label} rail ${i},${s}`).toBe(true);
				}
				for (const t of rails) expect(Math.abs(t.o)).toBe(HALF);
				expect(rails.length).toBe(2 * n - (kind === 'suspension' ? 8 : 0));
			});

			// Red on: nothing wider than the road (a rail or leg at ±(half+1)), nothing past either end, an offset applied along the run instead of across it.
			it(`${label}: nothing outside the run's footprint box or wider than half`, () => {
				expectInFootprint(run, ops, HALF, label);
				for (const t of tuples) {
					expect(Math.abs(t.o)).toBeLessThanOrEqual(HALF);
					expect(t.i).toBeGreaterThanOrEqual(0);
					expect(t.i).toBeLessThan(n);
				}
			});

			// Red on: a leg or cell inside the bed (a base one too low, a ring cell not clipped), water not marked `over: 'water'`, or the mark on an air cell.
			it(`${label}: ops only on air or water, and exactly the water ones are marked`, () => {
				expectOnlyAirOrWater(run, ops, label);
				expect(ops.some((op) => op.over === 'water')).toBe(wet);
			});

			// Red on: the walking lanes (|o| < half) blocked from the deck up to three above it (a beam or hanger too low, a lamp in the lane).
			it(`${label}: the walking lanes are clear three blocks above the deck`, () => {
				for (const t of tuples) if (Math.abs(t.o) < HALF) expect(t.y <= run.y[t.i] || t.y > run.y[t.i] + 3, `${label}: ${t.b} at ${t.i},${t.o},${t.y}`).toBe(true);
			});

			// Red on: a duplicate cell, an order that is not bottom up, a second call that differs.
			it(`${label}: deterministic, no duplicate cell, bottom up`, () => {
				expect(bridgeOps(kind, run, HALF, STYLE)).toEqual(ops);
				expect(new Set(ops.map((op) => `${op.x},${op.y},${op.z}`)).size).toBe(ops.length);
				for (let k = 1; k < ops.length; k++) expect(ops[k].y).toBeGreaterThanOrEqual(ops[k - 1].y);
			});

			// Red on: any asymmetry: one rail, a lamp on one side, bays or piers placed by plain rounding (Math.round) instead of mirrored positions.
			it(`${label}: the look is symmetric along and across the run`, () => {
				const m = mirrored(tuples, n);
				expect(m.along).toEqual(shapeOf(tuples));
				expect(m.across).toEqual(shapeOf(tuples));
			});

			// Red on: a block from the wrong slot (rail drawn with the deck block, a lamp with the post) or a slot the kind must not use.
			it(`${label}: uses exactly its slots`, () => {
				expect([...new Set(ops.map((op) => op.b))].sort()).toEqual([...slots].sort());
			});
		}

		// Red on: the same shape not coming out on all four orientations (an x-only or z-only code path, a sign error on the offset).
		it('the shape is the same along +x, -x, +z and -z', () => {
			for (const n of spans) {
				const [a, ...rest] = ORIENTS.map((o) => shapeOf(build(kind, makeRun(kind, n, o)).tuples));
				for (const r of rest) expect(r).toEqual(a);
			}
		});
	});
}

/** Registers the width-3 test (half 1) for one kind: the walkable lane is the single middle column, everything else as at width 5. */
export function defineNarrowTest(kind: BridgeKind, span: number): void {
	// Red on: a generator that hard-codes half = 2 (offsets ±2 instead of ±half) or leaves the middle lane blocked.
	it(`${kind} ${span}: at half 1 (width 3) it is symmetric, inside the box, on air or water, with the middle lane free`, () => {
		const run = makeRun(kind, span);
		const { ops, tuples } = build(kind, run, 1);
		expectInFootprint(run, ops, 1, `${kind} ${span} narrow`);
		expectOnlyAirOrWater(run, ops, `${kind} ${span} narrow`);
		const m = mirrored(tuples, span);
		expect(m.along).toEqual(shapeOf(tuples));
		expect(m.across).toEqual(shapeOf(tuples));
		for (const t of tuples) {
			expect(Math.abs(t.o)).toBeLessThanOrEqual(1);
			if (t.o === 0) expect(t.y <= run.y[t.i] || t.y > run.y[t.i] + 3, `${t.b} at ${t.i},${t.y}`).toBe(true);
		}
		expect(tuples.filter((t) => t.b === STYLE.deck).length).toBeGreaterThanOrEqual(3 * span - 8);
	});
}
