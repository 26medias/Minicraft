/**
 * The walk check: whether a player can walk a route from end to end (spec §2, §3.3). Pure given a world to read; run on
 * the plan (against the world as it will be) and again after building. It walks the centre line; the width is checked
 * only for a floor under every column of it.
 */
import type { WorldView } from '../../port.js';
import { footprint, type Col, type Route } from './road-router.js';

/** What the checks read of a world (a `WorldView`, or the fake). */
export type ReadWorld = Pick<WorldView, 'getBlock' | 'blockName' | 'isSolid' | 'isLiquid'>;

export type Verdict = { ok: true } | { ok: false; at: Col; why: string };

/**
 * Walks `route` column by column. Fails, at the column, with a reason starting: `gap` (a column not next to the last,
 * or no solid floor), `liquid` (water or lava as the floor, or in the headroom), `step` (a rise or drop of more than
 * 1), `headroom`. Headroom: two free cells above the floor of every column, and at a step of one (the lower floor L)
 * the jump: cells L+1 .. L+4 free above the lower column and L+2 .. L+4 above the upper. "Free" is not solid and
 * not liquid (plants do not stop a player).
 */
export function verifyRoute(world: ReadWorld, route: Route, half: number): Verdict {
	const seq = route.runs.flatMap((r) => r.cols.map((c, i) => ({ ...c, y: r.y[i] })));
	const fail = (at: Col, why: string): Verdict => ({ ok: false, at: { x: at.x, z: at.z }, why });
	const free = (x: number, y: number, z: number): 'free' | 'solid' | 'liquid' => {
		const v = world.getBlock(x, y, z);
		return world.isLiquid(v) ? 'liquid' : world.isSolid(v) ? 'solid' : 'free';
	};
	const room = (c: Col, from: number, to: number): string | null => {
		for (let y = from; y <= to; y++) {
			const f = free(c.x, y, c.z);
			if (f !== 'free') return f === 'liquid' ? `liquid in the headroom at y ${y}` : `headroom: solid at y ${y}`;
		}
		return null;
	};
	for (let i = 0; i < seq.length; i++) {
		const c = seq[i], p = seq[i - 1];
		if (p) {
			if (Math.abs(c.x - p.x) + Math.abs(c.z - p.z) !== 1) return fail(c, 'gap: the columns are not adjacent');
			if (Math.abs(c.y - p.y) > 1) return fail(c, `step of ${Math.abs(c.y - p.y)}`);
		}
		const floor = free(c.x, c.y, c.z);
		if (floor === 'liquid') return fail(c, 'liquid underfoot');
		if (floor === 'free') return fail(c, 'gap: no floor');
		const stand = room(c, c.y + 1, c.y + 2);
		if (stand) return fail(c, stand);
		if (p && p.y !== c.y) {
			const low = Math.min(p.y, c.y);
			const lower = p.y < c.y ? p : c, upper = p.y < c.y ? c : p;
			const jump = room(lower, low + 1, low + 4) ?? room(upper, low + 2, low + 4);
			if (jump) return fail(c, `headroom at a step: ${jump}`);
		}
	}
	// The width: a floor under every column the road covers, at its centre's height.
	const y = seq.map((s) => s.y);
	for (const f of footprint(seq, half)) {
		const v = free(f.x, y[f.i], f.z);
		if (v === 'liquid') return fail(f, 'liquid underfoot at the edge');
		if (v === 'free') return fail(f, 'gap: no floor at the edge');
	}
	return { ok: true };
}
