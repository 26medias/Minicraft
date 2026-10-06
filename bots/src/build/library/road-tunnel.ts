/**
 * Tunnel edits: the prism of a `tunnel` run bored out (to be blasted by the engine's batches), then its floor and lamps.
 * Refuses a tunnel that would let liquid in or open into a cave (the engine drops cuts next to liquid silently, so the
 * planner must know up front).
 */
import { groundTop } from '../../brain2/behaviours/site-search.js';
import type { WorldView } from '../../port.js';
import type { Op } from '../engine/ops.js';
import { prismCells, tunnelFlaws, type Run } from '../planners/road-router.js';
import type { ReadWorld } from '../planners/road-verify.js';
import type { TownStyle } from './styles.data.js';

/** What `tunnelOps` reads of a style: the floor, and the lamp. */
export type TunnelStyle = Pick<TownStyle, 'road' | 'light'> & { sidewalk?: string };

/** Blocks a blast never removes (hardness 0). */
const UNBREAKABLE: ReadonlySet<string> = new Set(['bedrock']);

/** A lamp every this many columns, on the wall side of the road. */
const LAMP_EVERY = 8;

/**
 * The edits of a tunnel run: `{b: null}` for every solid cell of the prism (width 2·half+1, from the floor up to 3
 * above the highest floor of the column and its neighbours, one more at the two ends), in run order, then the floor
 * under every column of the road's width and a lamp every 8 columns on a flat stretch, in the wall at the side. Only natural solid cells are cleared (the planner keeps tunnels out of anything a
 * kid built). `others` are the route's other tunnel pieces: their bore is the road's own, not a cave. `{ err }` when the tunnel must not be bored: liquid in or around it, a cave, bedrock.
 */
export function tunnelOps(run: Run, half: number, style: TunnelStyle, world: ReadWorld, others: readonly Run[] = []): Op[] | { err: string } {
	if (run.kind !== 'tunnel') return { err: 'not a tunnel run' };
	const cell = (x: number, y: number, z: number) => {
		const v = world.getBlock(x, y, z);
		return world.isLiquid(v) ? ('liquid' as const) : world.isSolid(v) ? ('solid' as const) : ('air' as const);
	};
	// groundTop reads only getBlock, isSolid and blockName.
	const top = (x: number, z: number) => groundTop(world as WorldView, x, z);
	const own = new Set<string>();
	for (const o of others) if (o.kind === 'tunnel') for (const c of prismCells(o.cols, o.y, half)) own.add(`${c.x},${c.y},${c.z}`);
	const flaw = tunnelFlaws({ cellAt: cell, top }, run.cols, run.y, half, own);
	if (flaw) return { err: flaw };
	const prism = prismCells(run.cols, run.y, half).sort((a, b) => a.i - b.i || a.k - b.k || b.y - a.y);
	const clears: Op[] = [];
	for (const c of prism) {
		if (cell(c.x, c.y, c.z) !== 'solid') continue;
		if (UNBREAKABLE.has(world.blockName(world.getBlock(c.x, c.y, c.z)) ?? '')) return { err: `unbreakable block at ${c.x},${c.y},${c.z}` };
		clears.push({ x: c.x, y: c.y, z: c.z, b: null });
	}
	const places: Op[] = [];
	for (const c of prism) {
		if (c.y !== run.y[c.i]) continue;
		places.push({ x: c.x, y: c.y, z: c.z, b: Math.abs(c.k) === half && half >= 2 && style.sidewalk ? style.sidewalk : style.road });
	}
	// A lamp on the wall side (a column at lateral +half, two above the floor), where the floor is level.
	for (const c of prism) {
		const flat = run.y[c.i - 1] === run.y[c.i] && run.y[c.i + 1] === run.y[c.i];
		if (c.i % LAMP_EVERY === LAMP_EVERY / 2 && flat && c.k === half && c.y === run.y[c.i] + 2) places.push({ x: c.x, y: c.y, z: c.z, b: style.light });
	}
	return [...clears, ...places];
}
