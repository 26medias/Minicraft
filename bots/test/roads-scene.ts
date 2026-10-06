/**
 * The roads e2e leg's two pure helpers (test/e2e-roads.ts), kept apart so vitest can test them on the fake world:
 * - `findScene`: two "districts" on the real terrain, 36 to 64 columns apart on one row, with a natural hill and a natural
 *   lake between them, both ends on level ground (the hill and the lake must be natural: the roads bot never tunnels
 *   through, or bridges over, a bot's or a kid's blocks, so a scene built with edits would test nothing);
 * - `walkCheck`: a breadth-first walk over the cells a built link covers, by the rules of spec §2 (each step up or down at
 *   most 1, the cells above the lower floor free in both columns, no liquid underfoot, no gap), on the world as a client
 *   sees it. It is independent of the bot's own `verifyRoute`, and confined to the link's footprint so it cannot go round.
 */
import { blockName, isLiquidId, isSolidId } from 'minicraft-bot';
import { verifyRoute } from '../src/build/planners/road-verify.js';
import { plannedWorld } from '../src/build/planners/roads.js';
import type { WorldView } from '../src/port.js';
import { planRealRoad } from './build/road-real.js';

export interface Col { x: number; z: number }
export interface Cell extends Col { y: number }
export interface World { getBlock(x: number, y: number, z: number): number }

/** A scene: `a` and `b` are the road blocks of the two road ends (ground level), `approachA/B` the standing cells beyond them. */
export interface Scene {
	a: Cell; b: Cell; approachA: Cell; approachB: Cell;
	/** How many columns the line between the approaches is under water, and the tallest hill on it above the ends. */
	wet: number; hill: number;
	/** The columns that are water, and the hill's columns (ground more than 2 above the ends), on the straight line. */
	wetCols: Col[]; hillCols: Array<Col & { top: number }>;
}

const FOLIAGE = /leaves|_log$|^log|wood/;
const TOP = 200;

/** A column's ground: the first solid block from the top that is not a tree, and whether water lies over it. */
export function groundOf(w: World, x: number, z: number): { y: number; wet: boolean } {
	let y = TOP;
	for (; y > 0; y--) {
		const id = w.getBlock(x, y, z);
		if (isLiquidId(id)) {
			let g = y;
			while (g > 0 && (isLiquidId(w.getBlock(x, g, z)) || !isSolidId(w.getBlock(x, g, z)))) g--;
			return { y: g, wet: true };
		}
		if (isSolidId(id) && !FOLIAGE.test(blockName(id) ?? '')) return { y, wet: false };
	}
	return { y: 0, wet: false };
}

export interface FindOpts {
	/** Keep every point of the line at least this far from here (the kid's spawn and his pillar). */
	avoid: Col; avoidR?: number;
	/** The area searched (x0..x1, z0..z1); default 120..340, 150..360. */
	area?: { x0: number; x1: number; z0: number; z1: number };
	minHill?: number; minWet?: number;
	/** Only a scene this accepts is returned (tried only for a scene that would be the best so far): `buildable`, so the leg's bot can plan it. */
	accept?: (s: Scene) => boolean;
}

/** The shortest such scene (ties: the levellest ends, then the lowest z, x), or null. Deterministic for a given world. */
export function findScene(w: World, o: FindOpts): Scene | null {
	const area = o.area ?? { x0: 120, x1: 340, z0: 150, z1: 360 };
	const minHill = o.minHill ?? 6, minWet = o.minWet ?? 5, avoidR = o.avoidR ?? 40;
	const cache = new Map<string, { y: number; wet: boolean }>();
	const col = (x: number, z: number) => {
		const k = `${x},${z}`;
		let c = cache.get(k);
		if (!c) cache.set(k, (c = groundOf(w, x, z)));
		return c;
	};
	let best: { s: Scene; key: number[] } | null = null;
	for (let z = area.z0; z <= area.z1; z += 2) for (let x = area.x0; x <= area.x1; x += 2) for (let d = 36; d <= 64; d += 4) {
		const a = col(x, z), b = col(x + d, z);
		if (a.wet || b.wet || Math.abs(a.y - b.y) > 1) continue;
		// The standing cell beyond each end is on ground as high as the end itself, so the end is a real road end.
		if (col(x + 1, z).y !== a.y || col(x + d - 1, z).y !== b.y || col(x + 1, z).wet || col(x + d - 1, z).wet) continue;
		if ([x, x + d / 2, x + d].some((px) => Math.hypot(px - o.avoid.x, z - o.avoid.z) < avoidR)) continue;
		const lvl = Math.max(a.y, b.y);
		const wetCols: Col[] = [], hillCols: Array<Col & { top: number }> = [];
		let hill = 0;
		for (let i = 8; i < d - 8; i++) {
			const c = col(x + i, z);
			if (c.wet) wetCols.push({ x: x + i, z });
			else {
				hill = Math.max(hill, c.y - lvl);
				if (c.y - lvl > 2) hillCols.push({ x: x + i, z, top: c.y });
			}
		}
		if (hill < minHill || wetCols.length < minWet) continue;
		const key = [d, Math.abs(a.y - b.y), z, x];
		if (best && cmp(key, best.key) >= 0) continue;
		const s: Scene = {
			a: { x, y: a.y, z }, b: { x: x + d, y: b.y, z }, approachA: { x: x + 1, y: a.y + 1, z }, approachB: { x: x + d - 1, y: b.y + 1, z },
			wet: wetCols.length, hill, wetCols, hillCols,
		};
		if (o.accept && !o.accept(s)) continue;
		best = { key, s };
	}
	return best?.s ?? null;
}

/** Whether the roads planner builds a road between the scene's two standing cells on `world` (the router, `fitBridge`, the generators and the plan walk): a scene it cannot build only makes the e2e leg wait out its budget. */
export function buildable(world: WorldView, s: Scene, half = 2): boolean {
	const r = planRealRoad(world, { x: s.approachA.x, z: s.approachA.z, y: s.a.y }, { x: s.approachB.x, z: s.approachB.z, y: s.b.y }, half);
	return typeof r !== 'string' && verifyRoute(plannedWorld(world, r.ops), r.route, half).ok;
}

const cmp = (p: number[], q: number[]): number => {
	for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return p[i] - q[i];
	return 0;
};

const passable = (w: World, x: number, y: number, z: number): boolean => {
	const id = w.getBlock(x, y, z);
	return !isSolidId(id) && !isLiquidId(id);
};

/** A cell a player can stand in: a solid floor under it (water is not solid, so a flooded floor is no floor) and two free, dry cells (feet and head). */
export function standable(w: World, x: number, y: number, z: number): boolean {
	const floor = w.getBlock(x, y - 1, z);
	return isSolidId(floor) && passable(w, x, y, z) && passable(w, x, y + 1, z);
}

/**
 * A walk from `from` to `to` (standing cells) through the columns of `footprint` only, or null. A step moves one column
 * (4 neighbours) and changes the feet height by at most 1; the three cells from the lower feet cell up must be free in
 * both columns (the jump's headroom). Returns the standing cells in order.
 */
export function walkCheck(w: World, footprint: ReadonlySet<string>, from: Cell, to: Cell): Cell[] | null {
	const key = (c: Cell) => `${c.x},${c.y},${c.z}`;
	if (!standable(w, from.x, from.y, from.z) || !standable(w, to.x, to.y, to.z)) return null;
	const prev = new Map<string, Cell | null>([[key(from), null]]);
	const queue: Cell[] = [from];
	for (let i = 0; i < queue.length; i++) {
		const c = queue[i];
		if (c.x === to.x && c.y === to.y && c.z === to.z) {
			const out: Cell[] = [];
			for (let p: Cell | null = c; p; p = prev.get(key(p)) ?? null) out.push(p);
			return out.reverse();
		}
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
			const nx = c.x + dx, nz = c.z + dz;
			if (!footprint.has(`${nx},${nz}`)) continue;
			for (const dy of [0, 1, -1]) {
				const n: Cell = { x: nx, y: c.y + dy, z: nz };
				if (prev.has(key(n)) || !standable(w, n.x, n.y, n.z)) continue;
				const low = Math.min(c.y, n.y);
				if (!passable(w, c.x, low + 2, c.z) || !passable(w, n.x, low + 2, n.z)) continue;
				prev.set(key(n), c);
				queue.push(n);
			}
		}
	}
	return null;
}

/** The columns within `r` of every given column, as `x,z` keys. */
export function dilate(cols: Iterable<Col>, r: number): Set<string> {
	const out = new Set<string>();
	for (const c of cols) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) out.add(`${c.x + dx},${c.z + dz}`);
	return out;
}
