/** Edit lists: what to clear and place for a building, a paving, a lamp, an avenue, a road; pure given the world. */
import type { Ownership } from '../../brain2/ownership.js';
import { groundTop } from '../../brain2/behaviours/site-search.js';
import type { WorldView } from '../../port.js';
import type { Blueprint } from '../library/draft.js';
import type { TownStyle } from '../library/styles.data.js';
import { ck, toWorld, type Col } from './geometry.js';
import type { PlacedBuilding } from './state.js';
import { isTree, MAX_FILL, waterTop } from './terrain.js';

export { waterTop };

/**
 * One edit: place `b`, or clear the cell when `b` is null. `over: 'water'` (a bridge generator's, for a pier) lets the
 * place go into a water cell; the engine accepts it only inside the element's own columns, never into lava.
 */
export interface Op { x: number; y: number; z: number; b: string | null; over?: 'water' }

/** The liquids a blueprint may hold: water only (never lava), placed last and only where walled in. */
export const LIQUID_NAMES: ReadonlySet<string> = new Set(['water']);

/**
 * Whether water placed at (x, y, z) stays put: every side and the cell below hold a solid block or water, or are in
 * `alsoFilled` (a block placed in the same batch, or the rest of the same pool still to come). Water in this game spreads
 * sideways into air and falls.
 */
export function contained(world: WorldView, x: number, y: number, z: number, alsoFilled?: ReadonlySet<string>): boolean {
	for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]] as const) {
		const v = world.getBlock(x + dx, y + dy, z + dz);
		if (world.isSolid(v)) continue;
		if (world.isLiquid(v) && world.blockName(v) === 'water') continue;
		if (alsoFilled?.has(`${x + dx},${y + dy},${z + dz}`)) continue;
		return false;
	}
	return true;
}

/** The cells of a placed building, in world coordinates (y absolute). */
export function worldCells(bp: Blueprint, p: PlacedBuilding): Map<string, { x: number; y: number; z: number; b: string }> {
	const out = new Map<string, { x: number; y: number; z: number; b: string }>();
	for (const [k, b] of bp.cells) {
		const [lx, ly, lz] = k.split(',').map(Number);
		const w = toWorld(p, lx, lz);
		const y = p.floorY + ly;
		out.set(`${w.x},${y},${w.z}`, { x: w.x, y, z: w.z, b });
	}
	return out;
}

const snake = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
	a.y - b.y || a.x - b.x || (a.x % 2 === 0 ? a.z - b.z : b.z - a.z);

/**
 * The edits that build `bp` at `p` on the world as it is now: clear every natural cell in the way (top down), then
 * place bottom up (a foundation under the outer ring where the ground is lower, the floor, the walls, the roof).
 * Cells that already hold the right block are left alone; cells that are not natural are never cleared.
 */
export function buildingOps(world: WorldView, own: Ownership, bp: Blueprint, p: PlacedBuilding, foundation: string, maxFill = MAX_FILL): Op[] {
	const cells = worldCells(bp, p);
	const top = p.floorY + bp.box.y1 + 1;
	const clears: Op[] = [];
	const places: Op[] = [];
	const nameAt = (x: number, y: number, z: number) => world.blockName(world.getBlock(x, y, z));
	const natural = (x: number, y: number, z: number) => own.classify(x, y, z) === 'natural';
	// Ground-layer columns, and the ones on its outer ring (they get a foundation down to the ground).
	const floorCols = new Set<string>();
	for (const c of cells.values()) if (c.y === p.floorY) floorCols.add(ck(c.x, c.z));
	// Water on the floor layer gets a foundation under it too: never a pool over a cavity.
	const wetCols = new Set<string>();
	for (const c of cells.values()) if (c.y === p.floorY && LIQUID_NAMES.has(c.b)) wetCols.add(ck(c.x, c.z));
	const ring = (x: number, z: number) => wetCols.has(ck(x, z)) || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => !floorCols.has(ck(x + dx, z + dz)));
	for (let x = p.box.x0; x <= p.box.x1; x++) {
		for (let z = p.box.z0; z <= p.box.z1; z++) {
			for (let y = top; y > p.floorY; y--) {
				const v = world.getBlock(x, y, z);
				if (v === 0) continue;
				const want = cells.get(`${x},${y},${z}`)?.b;
				if (want && nameAt(x, y, z) === want) continue;
				if (natural(x, y, z)) clears.push({ x, y, z, b: null });
			}
			if (!floorCols.has(ck(x, z))) continue;
			const g = groundTop(world, x, z);
			const fill: Op[] = [];
			if (g < p.floorY && ring(x, z)) for (let y = Math.max(g + 1, p.floorY - maxFill - 1); y < p.floorY; y++) fill.push({ x, y, z, b: foundation });
			for (const f of fill) {
				// Never into water (a coastal deck stands over it; shallow water is filled first, by waterFillOps).
				if (world.isLiquid(world.getBlock(f.x, f.y, f.z))) continue;
				if (world.getBlock(f.x, f.y, f.z) !== 0) {
					if (nameAt(f.x, f.y, f.z) === foundation || !natural(f.x, f.y, f.z)) continue;
					clears.push({ ...f, b: null });
				}
				places.push(f);
			}
		}
	}
	for (const c of cells.values()) {
		const v = world.getBlock(c.x, c.y, c.z);
		if (v !== 0 && nameAt(c.x, c.y, c.z) === c.b) continue;
		if (v !== 0 && c.y <= p.floorY) {
			if (!natural(c.x, c.y, c.z)) continue;
			clears.push({ x: c.x, y: c.y, z: c.z, b: null });
		}
		places.push({ x: c.x, y: c.y, z: c.z, b: c.b });
	}
	clears.sort((a, b) => b.y - a.y || a.x - b.x || a.z - b.z);
	places.sort(snake);
	// Water last, once its basin stands.
	return [...clears, ...places.filter((o) => !LIQUID_NAMES.has(o.b!)), ...places.filter((o) => LIQUID_NAMES.has(o.b!))];
}

/** The columns of a placed building that have a block on its floor layer. */
export function floorColsOf(bp: Blueprint, p: PlacedBuilding): Set<string> {
	const out = new Set<string>();
	for (const c of worldCells(bp, p).values()) if (c.y === p.floorY) out.add(ck(c.x, c.z));
	return out;
}

/**
 * The water cells over the ground of a building's lot, in columns at most `maxDepth` deep (the shallow water the lot
 * check allowed), bottom up, each to be filled with `foundation` before anything else is built there. Never lava.
 */
export function waterFillOps(world: WorldView, p: PlacedBuilding, foundation: string, maxDepth: number, floorCols?: ReadonlySet<string>): Op[] {
	const out: Op[] = [];
	for (let x = p.box.x0; x <= p.box.x1; x++) for (let z = p.box.z0; z <= p.box.z1; z++) {
		// Only under the building's floor: an open basin (a port) keeps its water.
		if (floorCols && !floorCols.has(ck(x, z))) continue;
		const col: Op[] = [];
		for (let y = groundTop(world, x, z) + 1; y < p.floorY; y++) {
			const v = world.getBlock(x, y, z);
			if (!world.isLiquid(v)) break;
			if (world.blockName(v) === 'water') col.push({ x, y, z, b: foundation });
		}
		// Deeper water stays: a coastal building's deck stands over it.
		if (col.length <= maxDepth) out.push(...col);
	}
	return out.sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z);
}

/**
 * The natural log and leaf cells of a tree standing on column (x, z) above ground g (connected, within 4 across and 20
 * up, at most 300 cells), top down: a street through a wood takes the whole tree, never just its foot.
 */
export function treeCells(world: WorldView, own: Ownership, x: number, g: number, z: number): Op[] {
	const leafy = (n: string | null) => isTree(n) || (!!n && n.endsWith('_leaves'));
	const seen = new Set<string>();
	const out: Op[] = [];
	const queue: Array<[number, number, number]> = [];
	for (let y = g + 1; y <= g + 3; y++) if (isTree(world.blockName(world.getBlock(x, y, z)))) queue.push([x, y, z]);
	while (queue.length && out.length < 300) {
		const [cx, cy, cz] = queue.shift()!;
		const k = `${cx},${cy},${cz}`;
		if (seen.has(k)) continue;
		seen.add(k);
		if (Math.abs(cx - x) > 4 || Math.abs(cz - z) > 4 || cy <= g || cy > g + 20) continue;
		if (!leafy(world.blockName(world.getBlock(cx, cy, cz))) || own.classify(cx, cy, cz) !== 'natural') continue;
		out.push({ x: cx, y: cy, z: cz, b: null });
		for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) queue.push([cx + dx, cy + dy, cz + dz]);
	}
	return out.sort((a, b) => b.y - a.y);
}

/**
 * Paving: each column's top ground block replaced by its block (`c.b`, else `block`), plants and leaves on it
 * cleared (never a trunk; with `trees`, a tree standing on it is taken down whole first).
 */
export function pavingOps(world: WorldView, own: Ownership, cols: ReadonlyArray<Col & { b?: string }>, block: string, opts: { trees?: boolean } = {}): Op[] {
	const out: Op[] = [];
	const done = new Set<string>();
	for (const c of cols) {
		const g = groundTop(world, c.x, c.z);
		if (g < 1) continue;
		const want = c.b ?? block;
		if (opts.trees) for (const t of treeCells(world, own, c.x, g, c.z)) {
			const k = `${t.x},${t.y},${t.z}`;
			if (!done.has(k)) {
				done.add(k);
				out.push(t);
			}
		}
		for (let y = g + 2; y > g; y--) {
			const v = world.getBlock(c.x, y, c.z);
			if (v === 0 || done.has(`${c.x},${y},${c.z}`)) continue;
			if (isTree(world.blockName(v)) || own.classify(c.x, y, c.z) !== 'natural') continue;
			out.push({ x: c.x, y, z: c.z, b: null });
		}
		if (world.blockName(world.getBlock(c.x, g, c.z)) === want) continue;
		if (own.classify(c.x, g, c.z) !== 'natural') continue;
		// Column by column: clear then pave, so the street never has a hole for long.
		out.push({ x: c.x, y: g, z: c.z, b: null }, { x: c.x, y: g, z: c.z, b: want });
	}
	return out;
}

/** A lamp post: two posts and a light on top of the ground (or the paving). */
export function lampOps(world: WorldView, c: Col, post: string, light: string): Op[] {
	const g = groundTop(world, c.x, c.z);
	if (g < 1) return [];
	// Only on clear ground: a plant or anything else in the way would leave the light floating.
	for (let y = g + 1; y <= g + 3; y++) if (world.getBlock(c.x, y, c.z) !== 0) return [];
	return [{ x: c.x, y: g + 1, z: c.z, b: post }, { x: c.x, y: g + 2, z: c.z, b: post }, { x: c.x, y: g + 3, z: c.z, b: light }];
}


/**
 * An avenue's edits at the city's level `y`: per column, natural cells above the level cleared (a whole tree first),
 * the cell at the level replaced by its block, and where the ground is lower, a foundation under the outer edge only
 * (`edge`): an embankment, hollow inside where nobody can see.
 */
export function avenueOps(world: WorldView, own: Ownership, cells: ReadonlyArray<Col & { b: string; edge?: boolean }>, y: number, foundation: string): Op[] {
	const out: Op[] = [];
	const done = new Set<string>();
	const push = (o: Op) => {
		const k = `${o.x},${o.y},${o.z},${o.b}`;
		if (!done.has(k)) {
			done.add(k);
			out.push(o);
		}
	};
	const natural = (x: number, yy: number, z: number) => own.classify(x, yy, z) === 'natural';
	for (const c of cells) {
		const g = groundTop(world, c.x, c.z);
		if (g < 1) continue;
		for (const t of treeCells(world, own, c.x, g, c.z)) push(t);
		for (let yy = Math.max(g, y) + 2; yy > y; yy--) {
			const v = world.getBlock(c.x, yy, c.z);
			if (v !== 0 && !world.isLiquid(v) && natural(c.x, yy, c.z)) push({ x: c.x, y: yy, z: c.z, b: null });
		}
		// Over water the deck is a bridge: nothing under it.
		const wet = waterTop(world, c.x, c.z) !== null;
		if (c.edge && g < y && !wet) for (let yy = g + 1; yy < y; yy++) {
			const v = world.getBlock(c.x, yy, c.z);
			if (v !== 0 && world.blockName(v) === foundation) continue;
			if (v !== 0) {
				if (!natural(c.x, yy, c.z)) continue;
				push({ x: c.x, y: yy, z: c.z, b: null });
			}
			push({ x: c.x, y: yy, z: c.z, b: foundation });
		}
		const top = world.getBlock(c.x, y, c.z);
		if (world.isLiquid(top)) continue;
		if (top !== 0 && world.blockName(top) === c.b) continue;
		if (top !== 0) {
			if (!natural(c.x, y, c.z)) continue;
			push({ x: c.x, y, z: c.z, b: null });
		}
		push({ x: c.x, y, z: c.z, b: c.b });
	}
	return out;
}

/** A road's edits: paving on the ground, and over water a deck one above the water (a bridge), never into it. */
export function roadOps(world: WorldView, own: Ownership, cols: ReadonlyArray<Col & { b?: string }>, block: string): Op[] {
	const out: Op[] = [];
	for (const c of cols) {
		const wt = waterTop(world, c.x, c.z);
		if (wt === null) {
			out.push(...pavingOps(world, own, [c], block, { trees: true }));
			continue;
		}
		if (world.getBlock(c.x, wt + 1, c.z) === 0) out.push({ x: c.x, y: wt + 1, z: c.z, b: c.b ?? block });
	}
	return out;
}

/** What `gradedOps` reads of a style: the surface, the foundation, and (a 5-wide road) the sidewalk on its outer lane. */
export type GradedStyle = Pick<TownStyle, 'road' | 'foundation'> & { sidewalk?: string };

/** One column of a graded road: its ground height `g`, its surface height `y`, and whether it is an outer lane. */
export interface GradedCol { x: number; z: number; g: number; y: number; edge?: boolean }

/** How far above the road a tree is cleared with `opts.trees` (a trunk and its crown). */
const TREE_CLEAR = 10;

/**
 * A graded road's edits, per column of `cols` (every column of the road's width, each with its own ground `g` and
 * surface `y`): everything between the lower of the two and `max(g, y) + 4` cleared top down (the 4th cell is the
 * jump's headroom at a step; `opts.trees` clears up to `TREE_CLEAR`, a whole tree), then bottom up the foundation under
 * the surface where `y > g` (it is also each step's riser: every column is solid down to the ground) and the surface at
 * `y`. The ground cell at `y` is cleared first, so a paved cut never holds the old block. `half` 2 or more paves the
 * `edge` columns with the sidewalk. Pure: the engine skips a clear of air and refuses anything not natural.
 */
export function gradedOps(cols: ReadonlyArray<GradedCol>, half: number, style: GradedStyle, opts: { trees?: boolean } = {}): Op[] {
	const clears: Op[] = [];
	const places: Op[] = [];
	const seen = new Set<string>();
	for (const c of cols) {
		const k = ck(c.x, c.z);
		if (seen.has(k) || c.g < 1) continue;
		seen.add(k);
		const top = Math.max(c.g, c.y) + (opts.trees ? TREE_CLEAR : 4);
		for (let y = top; y >= Math.min(c.g + 1, c.y); y--) clears.push({ x: c.x, y, z: c.z, b: null });
		for (let y = c.g + 1; y < c.y; y++) places.push({ x: c.x, y, z: c.z, b: style.foundation });
		places.push({ x: c.x, y: c.y, z: c.z, b: c.edge && half >= 2 && style.sidewalk ? style.sidewalk : style.road });
	}
	clears.sort((a, b) => b.y - a.y || a.x - b.x || a.z - b.z);
	places.sort(snake);
	return [...clears, ...places];
}
