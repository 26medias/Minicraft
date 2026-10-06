// The router, fitBridge, the generators and the plan walk composed, on the real generated terrain (FakeWorld is the
// server's terrain: seed 12345, gen 3): irregular shores and trees over the water, which the hand-made stages never have.
import { describe, expect, it } from 'vitest';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { plannedWorld } from '../../src/build/planners/roads.js';
import { FakeWorld } from '../fake-port.js';
import { planRealRoad } from './road-real.js';

/** Road-end pairs (the last three: bridges whose piers stand on a bank higher than the water, found by a 400-pair fuzz) with water between them (found by test/roads-scene.ts findScene on this terrain): x, z, y of the first, x and y of the second. */
const PAIRS: Array<[number, number, number, number, number]> = [[83, 94, 132, 117, 131], [347, 268, 129, 409, 129], [276, 305, 131, 333, 127], [290, 270, 135, 334, 128], [299, 294, 131, 357, 124]];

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
		// Red on: a bridge op onto a solid natural cell (a pier at a side lane on a higher bank): the engine skips it, the element is
		// never built whole and gets no link tag. Engine semantics: place only on air (or on water when `over: 'water'`).
		it(`${ax},${z} -> ${bx},${z}: the engine skips none of the planned edits`, () => {
			const r = planRealRoad(world, { x: ax, z, y: ay }, { x: bx, z, y: by }, 2);
			if (typeof r === 'string') throw new Error(r);
			const now = new Map<string, string>();
			const at = (x: number, y: number, z: number): string => now.get(`${x},${y},${z}`) ?? world.blockName(world.getBlock(x, y, z)) ?? 'air';
			const skipped: string[] = [];
			for (const op of r.ops) {
				const cur = at(op.x, op.y, op.z);
				if (op.b === null) {
					if (cur !== 'air' && cur !== 'water' && cur !== 'lava') now.set(`${op.x},${op.y},${op.z}`, 'air');
				} else if (cur === 'air' || (op.over === 'water' && cur === 'water')) now.set(`${op.x},${op.y},${op.z}`, op.b);
				else if (cur !== op.b) skipped.push(`${op.x},${op.y},${op.z} ${op.b} onto ${cur}`);
			}
			expect(skipped).toEqual([]);
		});
	}
});
