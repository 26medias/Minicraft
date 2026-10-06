// The router, fitBridge, the generators and the plan walk composed, on the real generated terrain (FakeWorld is the
// server's terrain: seed 12345, gen 3): irregular shores and trees over the water, which the hand-made stages never have.
import { describe, expect, it } from 'vitest';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { plannedWorld } from '../../src/build/planners/roads.js';
import { FakeWorld } from '../fake-port.js';
import { planRealRoad } from './road-real.js';

/** Level road-end pairs with water between them (found by test/roads-scene.ts findScene on this terrain): x, z, y of the first, x and y of the second. */
const PAIRS: Array<[number, number, number, number, number]> = [[83, 94, 132, 117, 131], [347, 268, 129, 409, 129]];

describe('roads on the real terrain', () => {
	const world = new FakeWorld();
	for (const [ax, z, ay, bx, by] of PAIRS) {
		// Red on: the router fitting a deck against the centre column only (a side column's bank is higher: bridge-below-ground), or a
		// bridge that does not clear the leaves over its deck (the plan walk: headroom).
		it(`${ax},${z} -> ${bx},${z}: every bridge run builds and the planned road walks`, () => {
			const r = planRealRoad(world, { x: ax, z, y: ay }, { x: bx, z, y: by }, 2);
			if (typeof r === 'string') throw new Error(r);
			expect(r.route.runs.some((run) => run.kind === 'bridge')).toBe(true);
			expect(verifyRoute(plannedWorld(world, r.ops), r.route, 2)).toEqual({ ok: true });
		});
	}
});
