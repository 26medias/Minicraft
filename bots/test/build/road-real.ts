// The roads planner's own pipeline on any world, with nothing of an engine: the facts, the router, `fitBridge`, the
// generators (a bridge's room included) and the plan's edits. Shared by roads-real-terrain.test.ts and R6's scene finder.
import type { Op } from '../../src/build/engine/ops.js';
import { bridgeOps } from '../../src/build/library/bridges.js';
import { STYLE_FAMILIES, type RoadStyle } from '../../src/build/library/styles.data.js';
import { routeRoad, WorldFacts, type Route, type Run } from '../../src/build/planners/road-router.js';
import { fitBridge, roadElements, roadOps, warm } from '../../src/build/planners/roads.js';
import type { WorldView } from '../../src/port.js';

export interface RoadEnd { x: number; z: number; y: number }

/** The road the planner would make between two standing columns (`y` is the road block), or why it makes none. */
export function planRealRoad(world: WorldView, start: RoadEnd, goal: RoadEnd, half: number, blocked: (x: number, z: number) => boolean = () => false): { route: Route; ops: Op[] } | string {
	const f = new WorldFacts(world, blocked);
	const read = warm(f, { x0: Math.min(start.x, goal.x) - 25, x1: Math.max(start.x, goal.x) + 25, z0: Math.min(start.z, goal.z) - 24, z1: Math.max(start.z, goal.z) + 24 });
	while (!read.next().done) { /* the columns, in slices */ }
	const found = routeRoad(f, start, goal, half);
	if ('err' in found) return found.err;
	const runs: Run[] = [];
	for (const run of found.runs) {
		const r = run.kind === 'bridge' ? fitBridge(run, f, half) : run;
		if (!r) return 'bridge span';
		runs.push(r);
	}
	const route: Route = { runs, length: found.length };
	const style = STYLE_FAMILIES.city[0] as RoadStyle;
	// The generators' own reason, when one refuses (what the element's empty list would hide).
	for (const run of runs) {
		const b = run.kind === 'bridge' ? bridgeOps(run.bridge!, run, half, style) : [];
		if (!Array.isArray(b)) return `bridge: ${JSON.stringify(b)}`;
	}
	const ops: Op[] = [];
	for (const e of roadElements(route, half, false)) {
		const made = roadOps(e, { plan: { link: { route } } } as never, style, world);
		if (!made || (!made.length && e.kind !== 'road-ground')) return `${e.id} refused`;
		ops.push(...made);
	}
	return { route, ops };
}
