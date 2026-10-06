// The whole pipeline (router, fitBridge, generators, plan walk) on noise worlds with lakes: a route the router
// returns must walk. A bend at the end of a bridge or tunnel used to be accepted by the router and refused by the
// plan walk ("gap: no floor at the edge"), the same route again after every retry.
import { describe, expect, it } from 'vitest';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { plannedWorld } from '../../src/build/planners/roads.js';
import { HeightWorld } from './road-world.js';
import { planRealRoad } from './road-real.js';

function rng(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 4294967296;
	};
}

/** Smooth value-noise ground with water where it dips under 62. */
function scene(seed: number, half: number): HeightWorld {
	const r = rng(seed * 7 + half);
	const cell = 4 + Math.floor(r() * 7), amp = 3 + r() * 9, lvl = r() * 3;
	const g = Array.from({ length: 100 * 100 }, () => r());
	const v = (i: number, j: number) => g[(((i % 100) + 100) % 100) * 100 + (((j % 100) + 100) % 100)];
	const noise = (x: number, z: number) => {
		const fx = x / cell, fz = z / cell, i = Math.floor(fx), j = Math.floor(fz), a = fx - i, b = fz - j;
		return (v(i, j) * (1 - a) + v(i + 1, j) * a) * (1 - b) + (v(i, j + 1) * (1 - a) + v(i + 1, j + 1) * a) * b;
	};
	const ground = (x: number, z: number) => 64 + Math.round(amp * (noise(x, z) - 0.5) - lvl);
	return new HeightWorld(ground, (x, z) => (ground(x, z) < 62 ? 62 : null));
}

describe('roads: routes that cross lakes walk', () => {
	for (const half of [1, 2]) {
		// Red on: shape() accepting a route that bends at the end of a bridge or tunnel (plan walk: gap, no floor at the edge).
		it(`half ${half}: every planned route passes the plan walk`, () => {
			let planned = 0, bridged = 0;
			for (let seed = 1; seed <= 400; seed++) {
				const world = scene(seed, half);
				const top = (x: number, z: number) => {
					let h = 255;
					while (h > 0 && world.generatedBlock(x, h, z) === 0) h--;
					return h;
				};
				const s = { x: 100, z: 200, y: top(100, 200) }, e = { x: 135 + (seed % 10), z: 200 + (seed % 13) - 6, y: 0 };
				e.y = top(e.x, e.z);
				if (s.y < 62 || e.y < 62) continue;
				const r = planRealRoad(world, s, e, half);
				if (typeof r === 'string') continue;
				planned++;
				if (r.route.runs.some((u) => u.kind === 'bridge')) bridged++;
				expect(verifyRoute(plannedWorld(world, r.ops), r.route, half), `seed ${seed}`).toEqual({ ok: true });
			}
			expect(planned).toBeGreaterThan(30);
			expect(bridged).toBeGreaterThan(10);
		}, 300_000);
	}
});
