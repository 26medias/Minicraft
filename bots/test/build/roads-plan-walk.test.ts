// The planner walks its own plan before it keeps it: a route whose profile the generators draw faithfully but that no one can
// walk (a step of two blocks) is refused. The router is made to hand back such a route; everything else is the real thing.
import { describe, expect, it, vi } from 'vitest';
import { Ownership } from '../../src/brain2/ownership.js';
import { drive, Slicer } from '../../src/shared/slice.js';
import { backoffBook, type TownFile } from '../../src/build/engine/state.js';
import { KidMap, Terrain } from '../../src/build/engine/terrain.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import type { SearchCtx } from '../../src/build/planners/planner.js';
import { roadPlanner } from '../../src/build/planners/roads.js';
import { GAP, roadWorld, SPAWN } from './road-fixture.js';

vi.mock('../../src/build/planners/road-router.js', async (orig) => {
	const real = await orig<typeof import('../../src/build/planners/road-router.js')>();
	return {
		...real,
		routeRoad: (...a: Parameters<typeof real.routeRoad>) => {
			const r = real.routeRoad(...a);
			if (!('err' in r)) r.runs[0].y[r.runs[0].y.length - 1] += 2; // the last column of the first run, two blocks up
			return r;
		},
	};
});

describe('the plan is walked before it is kept', () => {
	async function plan() {
		const { world } = roadWorld({ hill: false, lake: false });
		const file: TownFile = { v: 1, town: null, past: [], owned: {} };
		const own = new Ownership(world, () => ({}));
		const anchor = { x: 93, z: GAP.z0 + 26 };
		const ctx = {
			world, own, spawn: SPAWN, anchor, minR: 0, maxR: 160, terrain: new Terrain({ world, own, spawn: SPAWN, kids: new KidMap(world, own, anchor, 220), avoid: [] }),
			style: CITY_STYLES[0], styleOverride: null, styles: CITY_STYLES, rng: () => 0.5, blasting: true, pastKinds: [], backoff: backoffBook(file, () => 1_000_000),
		} as SearchCtx;
		const planner = roadPlanner();
		await planner.anchor!({ world, from: anchor, spawn: SPAWN, backoff: ctx.backoff, clock: () => 1_000_000 });
		return { r: (await drive(planner.search(ctx), new Slicer()))!, file };
	}

	it('refuses a route with a step of two, and remembers the end', async () => {
		const { r, file } = await plan();
		expect(r.candidate).toBeNull();
		expect('counts' in r && Object.keys(r.counts).filter((k) => k.startsWith('plan:'))).toHaveLength(1);
		expect(Object.keys(file.endBackoff ?? {})).toHaveLength(3);
		// Red on: a planner that keeps a plan it has not walked (the tampered route is planned and the engine would build a road no one can walk).
	}, 120_000);
});
