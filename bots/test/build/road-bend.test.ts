// A bend at the end of a bridge or tunnel: the generators draw only their straight cross-section, so the pivot column's
// footprint corner has no floor ("gap: no floor at the edge" in the plan walk). The router must not accept such a route.
import { describe, expect, it } from 'vitest';
import { routeRoad, type Route, type RoadFacts, type CellKind } from '../../src/build/planners/road-router.js';

function facts(ground: (x: number, z: number) => number, water: (x: number, z: number) => number | null, blocked: (x: number, z: number) => boolean): RoadFacts {
	return {
		top: (x, z) => ground(x, z),
		waterTop: (x, z) => (water(x, z) !== null && water(x, z)! > ground(x, z) ? water(x, z) : null),
		blocked,
		cellAt: (x, y, z): CellKind => {
			const g = ground(x, z), w = water(x, z);
			if (y <= g) return 'solid';
			return w !== null && y <= w ? 'liquid' : 'air';
		},
	};
}

/** Bends at the first or last column of a bridge or tunnel run (a run of more than one column): the pivot's footprint corner has no floor. */
function bendsAtBridgeEnds(r: Route): number {
	let n = 0, at = 0;
	const cols = r.runs.flatMap((u) => u.cols);
	for (const u of r.runs) {
		const first = at, last = at + u.cols.length - 1;
		at += u.cols.length;
		if (u.kind === 'ground' || u.cols.length < 2) continue;
		const bendAt = (i: number) => i > 0 && i + 1 < cols.length && cols[i].x - cols[i - 1].x !== cols[i + 1].x - cols[i].x;
		if (bendAt(first)) n++;
		if (bendAt(last)) n++;
	}
	return n;
}

describe('routeRoad: a bend at a bridge end', () => {
	const S = { x: 100, z: 200, y: 64 }, E = { x: 150, z: 200, y: 64 };
	const lake = (x: number) => (x >= 110 && x <= 140 ? 64 : null);
	const g = (x: number) => (x >= 110 && x <= 140 ? 50 : 64);

	// Red on: the pivot columns of a bridge or tunnel run not being refused in shape() (the wet bend is priced and
	// accepted, the bridge runs meet at a bend, and the plan walk then fails at the footprint corner).
	it('a lake with a wall across it forcing a wet bend: no route bends at the end of a bridge', () => {
		const blocked = (x: number, z: number) => (x >= 119 && x <= 122 && z >= 160 && z <= 211) || ((x <= 108 || x >= 142) && Math.abs(z - 200) > 4);
		const r = routeRoad(facts((x) => g(x), (x) => lake(x), blocked), S, E, 1);
		if ('runs' in r) expect(bendsAtBridgeEnds(r)).toBe(0);
		else expect(r.err).toBe('unroutable');
	});

	// Not red on its own (the router goes round on land); the lake case above is the red one, and road-bend-plan.test.ts runs the plan walk.
	it('a dry ravine with a wall across it: no route bends at the end of a bridge', () => {
		const blocked = (x: number, z: number) => (x >= 119 && x <= 122 && z >= 160 && z <= 211) || ((x <= 108 || x >= 142) && Math.abs(z - 200) > 4);
		const r = routeRoad(facts((x) => (x >= 110 && x <= 140 ? 44 : 64), () => null, blocked), S, E, 1);
		if ('runs' in r) expect(bendsAtBridgeEnds(r)).toBe(0);
		else expect(r.err).toBe('unroutable');
	});
});
