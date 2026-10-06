// verifyRoute: the walk check, case by case, on a world built to fail one rule at a time.
import { describe, expect, it } from 'vitest';
import { footprint, type Route, type Run } from '../../src/build/planners/road-router.js';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { HeightWorld } from './road-world.js';

/** The reason a walk check gave, or a readable line when it passed (a mutant that lets a bad road through then fails on this, not on a TypeError). */
const why = (v: unknown): string => (v as { why?: string }).why ?? `no reason given: ${JSON.stringify(v)}`;

const run = (x0: number, n: number, y: number | number[], z = 100, kind: Run['kind'] = 'ground'): Run => {
	const ys = Array.from({ length: n }, (_, i) => (typeof y === 'number' ? y : y[i]));
	return { kind, cols: Array.from({ length: n }, (_, i) => ({ x: x0 + i, z })), y: ys, ground: ys.map(() => 40) };
};
const route = (...runs: Run[]): Route => ({ runs, length: runs.reduce((s, r) => s + r.cols.length, 0) });

/** A world with ground far below and a stone floor under every column of the route, at the route's heights. */
function paved(r: Route, half: number): HeightWorld {
	const world = new HeightWorld(() => 40);
	const seq = r.runs.flatMap((u) => u.cols.map((c, i) => ({ ...c, y: u.y[i] })));
	for (const f of footprint(seq, half)) world.set(f.x, seq[f.i].y, f.z, 'stone');
	return world;
}

const flat = route(run(100, 12, 64));
const stepped = route(run(100, 12, [64, 64, 64, 64, 64, 64, 65, 65, 65, 65, 65, 65]));

describe('verifyRoute', () => {
	it('passes a flat road, a road with a step, and two runs end to end', () => {
		expect(verifyRoute(paved(flat, 1), flat, 1)).toEqual({ ok: true });
		expect(verifyRoute(paved(stepped, 1), stepped, 1)).toEqual({ ok: true });
		const two = route(run(100, 6, 64), run(106, 6, 64, 100, 'bridge'));
		expect(verifyRoute(paved(two, 2), two, 2)).toEqual({ ok: true });
	});

	// Red on: a mutant that drops the step check (the failure turns into a headroom one, so the reason differs).
	it('refuses a step of 2', () => {
		const r = route(run(100, 8, [64, 64, 64, 64, 66, 66, 66, 66]));
		const v = verifyRoute(paved(r, 1), r, 1);
		expect(v).toMatchObject({ ok: false, at: { x: 104, z: 100 } });
		expect(why(v)).toMatch(/^step of 2/);
	});

	// Red on: a mutant that checks the lower column only up to L+3, or not at all (the block is at L+4, y 68).
	it('refuses a block in the jump above the lower side of a step', () => {
		const world = paved(stepped, 1);
		world.set(105, 68, 100, 'stone');
		const v = verifyRoute(world, stepped, 1);
		expect(v).toMatchObject({ ok: false });
		expect(why(v)).toMatch(/^headroom at a step/);
	});

	// Red on: a mutant that checks the upper column only to its own two cells (the block is at y 68, its third).
	it('refuses a block above the upper side of a step', () => {
		const world = paved(stepped, 1);
		world.set(106, 68, 100, 'stone');
		const v = verifyRoute(world, stepped, 1);
		expect(v).toMatchObject({ ok: false, at: { x: 106 } });
		expect(why(v)).toMatch(/^headroom at a step/);
	});

	// Red on: a mutant that checks only the first cell above the floor.
	it('refuses a block two above the floor on the flat', () => {
		const world = paved(flat, 1);
		world.set(103, 66, 100, 'stone');
		expect(why(verifyRoute(world, flat, 1))).toMatch(/^headroom: solid at y 66/);
	});

	// Red on: a mutant that ignores liquid in the headroom (a flooded cut).
	it('refuses water in the headroom', () => {
		const world = paved(flat, 1);
		world.set(103, 65, 100, 'water');
		expect(why(verifyRoute(world, flat, 1))).toMatch(/^liquid in the headroom/);
	});

	// Red on: a mutant that treats a liquid floor as no floor (the reason would say gap) or as a floor.
	it('refuses water underfoot and a missing floor, by name', () => {
		const wet = paved(flat, 1);
		wet.set(103, 64, 100, 'water');
		expect(why(verifyRoute(wet, flat, 1))).toMatch(/^liquid underfoot/);
		const side = paved(flat, 1);
		side.set(103, 64, 101, 'water');
		expect(why(verifyRoute(side, flat, 1))).toMatch(/^liquid underfoot at the edge/);
		const hole = paved(flat, 1);
		hole.set(103, 64, 100, 0);
		expect(why(verifyRoute(hole, flat, 1))).toMatch(/^gap: no floor/);
	});

	// Red on: a mutant that does not check that the columns touch (a route with a column missing).
	it('refuses columns that are not next to each other, inside a run and between runs', () => {
		const hole = route({ ...run(100, 6, 64), cols: [...run(100, 3, 64).cols, ...run(104, 3, 64).cols] });
		expect(why(verifyRoute(paved(hole, 1), hole, 1))).toMatch(/^gap: the columns/);
		const apart = route(run(100, 6, 64), run(107, 6, 64));
		expect(why(verifyRoute(paved(apart, 1), apart, 1))).toMatch(/^gap: the columns/);
	});

	// Red on: a mutant that checks the centre line only (a road 5 wide with a missing edge block).
	it('wants a floor under the whole width', () => {
		const r = route(run(100, 8, 64));
		const world = paved(r, 2);
		world.set(103, 64, 102, 0);
		const v = verifyRoute(world, r, 2);
		expect(v).toMatchObject({ ok: false, at: { x: 103, z: 102 } });
		expect(why(v)).toMatch(/edge/);
		expect(verifyRoute(world, r, 0)).toEqual({ ok: true });
	});

	it('an empty route is ok', () => {
		expect(verifyRoute(new HeightWorld(() => 40), { runs: [], length: 0 }, 1)).toEqual({ ok: true });
	});
});
