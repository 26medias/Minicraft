// The pieces together on a world: route it, grade the ground runs, bore the tunnel, then walk it.
import { describe, expect, it } from 'vitest';
import { gradedOps, type GradedCol } from '../../src/build/engine/ops.js';
import { tunnelOps } from '../../src/build/library/road-tunnel.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { footprint, routeRoad, WorldFacts, type Route } from '../../src/build/planners/road-router.js';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { Slicer } from '../../src/shared/slice.js';
import { HeightWorld, applyOps } from './road-world.js';

const style = CITY_STYLES[0];

/** The ops of a route without bridges: graded ground runs and bored tunnels, as the planner will build them. */
function build(world: HeightWorld, facts: WorldFacts, route: Route, half: number) {
	const cols = route.runs.flatMap((r) => r.cols);
	const kindOf: Array<'ground' | 'tunnel'> = [];
	const heights: number[] = [];
	for (const r of route.runs) for (let i = 0; i < r.cols.length; i++) {
		kindOf.push(r.kind as 'ground' | 'tunnel');
		heights.push(r.y[i]);
	}
	const graded: GradedCol[] = footprint(cols, half).filter((f) => kindOf[f.i] === 'ground').map((f) => ({ x: f.x, z: f.z, g: facts.top(f.x, f.z), y: heights[f.i], edge: f.edge }));
	applyOps(world, gradedOps(graded, half, style, { trees: true }));
	for (const r of route.runs.filter((q) => q.kind === 'tunnel')) {
		const o = tunnelOps(r, half, style, world);
		if ('err' in o) throw new Error(o.err);
		applyOps(world, o);
	}
}

describe('route, build, walk', () => {
	// Red on: any seam between the lane's pieces (profile heights the graded ops do not honour, a tunnel not cleared to the walk rule).
	it.each([1, 2])('a bumpy plain with a ridge across it, half %i: routed, built, and the walk check passes', async (half) => {
		const ground = (x: number, z: number) => (x >= 115 && x <= 135 ? 84 : 64 + ((x + 2 * z) % 5 === 0 ? 1 : 0));
		const world = new HeightWorld(ground);
		const facts = new WorldFacts(world);
		await facts.fill({ x0: 70, x1: 180, z0: 60, z1: 140 }, new Slicer());
		const s = { x: 100, z: 100, y: 64 }, e = { x: 150, z: 100, y: 64 };
		const route = routeRoad(facts, s, e, half);
		if ('err' in route) throw new Error(route.err);
		expect(route.runs.some((r) => r.kind === 'tunnel')).toBe(true);
		expect(verifyRoute(world, route, half)).toMatchObject({ ok: false });
		build(world, facts, route, half);
		expect(verifyRoute(world, route, half)).toEqual({ ok: true });
	});
});
