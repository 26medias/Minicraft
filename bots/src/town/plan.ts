/**
 * The town planner (pure given a world view): where the town goes and what goes where, laid out the way a Minecraft
 * village is. A plaza with a well in the middle; streets (3 wide, following the ground) leaving the plaza on its four
 * sides, some with a side street; buildings along the streets, each facing its street with a short path from its
 * door; lamps along the streets. The ground is never flattened wholesale: each building gets its own floor height
 * (the street's height at its door), with a foundation where the ground is lower and a cut where it is higher.
 *
 * Only natural cells are ever cleared and only air is ever filled; a lot that would cut a tree, touch water, sit on
 * anything a kid or a bot made, or come within 12 of a kid's cell is not used. The executor (town.ts) judges every
 * edit again before it happens.
 */
import type { Ownership } from '../brain2/ownership.js';
import { groundTop } from '../brain2/behaviours/site-search.js';
import { LIMITS } from '../brain2/data/limits.data.js';
import type { WorldView } from '../port.js';
import type { Vec3 } from '../types.js';
import { blueprint, type Blueprint, type BuildingKind } from './blueprints.js';
import type { TownStyle } from './styles.data.js';

export interface Col { x: number; z: number }
export interface Dir { x: number; z: number }
export interface Box { x0: number; x1: number; z0: number; z1: number }

/** A street: centre-line cells `start + dir·k` for k in [0, len), 3 wide. */
export interface Segment { id: string; start: Col; dir: Dir; len: number; /** Cells each side of the centre line (default ROAD_HALF). */ half?: number }
export interface PlacedBuilding { kind: BuildingKind; seed: number; origin: Col; front: Dir; floorY: number; box: Box; street?: string; /** A city building: the avenue pieces around its block. */ streets?: string[] }
export interface TownPlan {
	centre: Col; plazaY: number; style: string;
	segments: Segment[]; buildings: PlacedBuilding[]; lamps: Col[];
	/** The whole town's footprint (for the next town to keep clear of). */
	box: Box;
	/** A city: its grid of blocks (absent for a village). */
	grid?: { x0: number; z0: number; n: number };
}

export const PLAZA_HALF = 5;
export const ROAD_HALF = 1;
/** The front wall stands this far from the street's centre line: a grass strip and the door path between. */
export const SETBACK = 4;
/** Free columns between two lots' boxes (eaves included). */
export const LOT_GAP = 1;
export const MAX_FILL = 4;
export const MAX_CUT = 3;
export const ARM_LEN: readonly [number, number] = [18, 28];
export const BRANCH_LEN: readonly [number, number] = [10, 16];
export const MIN_ARM = 6;
export const LAMP_EVERY = 7;

/** The buildings a town wants, most important first: the first ones get the lots nearest the plaza. */
export const WISHES: readonly BuildingKind[] = [
	'church', 'blacksmith', 'house_big', 'house', 'library', 'farm', 'house', 'stall', 'house_big', 'house', 'farm', 'house', 'stall', 'house',
];
export const MIN_BUILDINGS = 5;

const ck = (x: number, z: number) => `${x},${z}`;
const perpOf = (d: Dir): Dir => ({ x: -d.z, z: d.x });
export const DIRS: readonly Dir[] = [{ x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }, { x: 0, z: -1 }];

/** Local (lx, lz) of a building to world columns: x along `right`, z along `back` (away from the street). */
export function toWorld(p: { origin: Col; front: Dir }, lx: number, lz: number): Col {
	const back = { x: -p.front.x, z: -p.front.z };
	const right = { x: -p.front.z, z: p.front.x };
	return { x: p.origin.x + lx * right.x + lz * back.x, z: p.origin.z + lx * right.z + lz * back.z };
}

export function worldBox(bp: Blueprint, p: { origin: Col; front: Dir }): Box {
	const a = toWorld(p, bp.box.x0, bp.box.z0), b = toWorld(p, bp.box.x1, bp.box.z1);
	return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) };
}

const boxCols = (b: Box): Col[] => {
	const out: Col[] = [];
	for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) out.push({ x, z });
	return out;
};

/** Kid-edited columns near the town area, bucketed by chunk, for the "12 from a kid's cell" rule. */
export class KidMap {
	private readonly buckets = new Map<string, Col[]>();
	constructor(world: WorldView, own: Ownership, centre: Col, r: number) {
		const c0x = Math.floor((centre.x - r) / 16), c1x = Math.floor((centre.x + r) / 16);
		const c0z = Math.floor((centre.z - r) / 16), c1z = Math.floor((centre.z + r) / 16);
		for (let cx = c0x; cx <= c1x; cx++) for (let cz = c0z; cz <= c1z; cz++) {
			for (const [x, y, z] of world.editedCellsInChunk(cx, cz)) {
				if (own.classify(x, y, z) !== 'kid') continue;
				const k = ck(cx, cz);
				const list = this.buckets.get(k) ?? [];
				list.push({ x, z });
				this.buckets.set(k, list);
			}
		}
	}
	near(x: number, z: number, r: number): boolean {
		for (let cx = Math.floor((x - r) / 16); cx <= Math.floor((x + r) / 16); cx++)
			for (let cz = Math.floor((z - r) / 16); cz <= Math.floor((z + r) / 16); cz++)
				for (const c of this.buckets.get(ck(cx, cz)) ?? []) if (Math.hypot(c.x - x, c.z - z) <= r) return true;
		return false;
	}
	get size(): number {
		let n = 0;
		for (const l of this.buckets.values()) n += l.length;
		return n;
	}
}

export interface TerrainCtx {
	world: WorldView; own: Ownership; spawn: Vec3; kids: KidMap;
	/** Boxes to keep off: other bots' builds, the foreman's plan, this bot's earlier towns. */
	avoid: ReadonlyArray<{ min: Vec3; max: Vec3 }>;
	/** How far plans keep from the KidMap's cells (default LIMITS.SITE_KID_DIST, 12; a city keeps KID_BUILD_GAP from protected builds). */
	kidDist?: number;
}

export const isTree = (name: string | null) => !!name && (name.endsWith('_log') || name.endsWith('_wood') || name.endsWith('_stem'));

const isIce = (name: string | null) => name === 'ice' || name === 'packed_ice' || name === 'blue_ice';

/** Cached terrain questions over one world view. */
export class Terrain {
	private readonly tops = new Map<string, number>();
	private readonly surf = new Map<string, number | string>();
	constructor(readonly c: TerrainCtx) {}

	top(x: number, z: number): number {
		const k = ck(x, z);
		let v = this.tops.get(k);
		if (v === undefined) {
			v = groundTop(this.c.world, x, z);
			this.tops.set(k, v);
		}
		return v;
	}

	avoided(x: number, z: number): boolean {
		return this.c.avoid.some((b) => x >= b.min.x - 1 && x <= b.max.x + 1 && z >= b.min.z - 1 && z <= b.max.z + 1);
	}

	/** The ground height of a column a street or a plaza may pave, or why not. */
	surface(x: number, z: number): number | string {
		const k = ck(x, z);
		const hit = this.surf.get(k);
		if (hit !== undefined) return hit;
		const v = this.judgeSurface(x, z);
		this.surf.set(k, v);
		return v;
	}

	private judgeSurface(x: number, z: number): number | string {
		const { world, own } = this.c;
		const g = this.top(x, z);
		if (g < 1) return 'no ground';
		if (Math.hypot(x - this.c.spawn.x, z - this.c.spawn.z) < LIMITS.SITE_SPAWN_DIST) return 'spawn';
		if (this.avoided(x, z)) return 'builds';
		if (own.classify(x, g, z) !== 'natural') return 'not-natural';
		// Ice over a lake is not ground.
		if (isIce(world.blockName(world.getBlock(x, g, z))) || world.isLiquid(world.getBlock(x, g - 1, z))) return 'liquid';
		for (let y = g + 1; y <= g + 3; y++) {
			const b = world.getBlock(x, y, z);
			if (world.isLiquid(b)) return 'liquid';
			if (b !== 0 && own.classify(x, y, z) !== 'natural') return 'not-natural';
			if (isTree(world.blockName(b))) return 'tree';
		}
		if (this.c.kids.near(x, z, this.c.kidDist ?? LIMITS.SITE_KID_DIST)) return 'kid-cells';
		return g;
	}
}

/** The plaza's columns (a square of side 2·PLAZA_HALF + 1) and its height, or why it does not fit. */
export function plazaAt(t: Terrain, c: Col): { y: number } | string {
	const ys: number[] = [];
	for (let dx = -PLAZA_HALF; dx <= PLAZA_HALF; dx++) for (let dz = -PLAZA_HALF; dz <= PLAZA_HALF; dz++) {
		const g = t.surface(c.x + dx, c.z + dz);
		if (typeof g === 'string') return `plaza: ${g}`;
		ys.push(g);
	}
	ys.sort((a, b) => a - b);
	if (ys[ys.length - 1] - ys[0] > 2) return 'plaza: not-flat';
	const centre = t.surface(c.x, c.z) as number;
	return { y: centre };
}

/**
 * How far a street can run from `start` along `dir` (at most `max`): every one of its 3 cells across pavable, at most
 * 1 up or down across, at most 1 up or down from the cell before, and never into a taken column.
 */
export function streetLength(t: Terrain, start: Col, dir: Dir, max: number, taken: ReadonlySet<string>, prevY: number | null): number {
	const p = perpOf(dir);
	let prev = prevY;
	for (let k = 0; k < max; k++) {
		const cx = start.x + dir.x * k, cz = start.z + dir.z * k;
		const ys: number[] = [];
		for (let o = -ROAD_HALF; o <= ROAD_HALF; o++) {
			const x = cx + p.x * o, z = cz + p.z * o;
			if (taken.has(ck(x, z))) return k;
			const g = t.surface(x, z);
			if (typeof g === 'string') return k;
			ys.push(g);
		}
		if (Math.max(...ys) - Math.min(...ys) > 1) return k;
		const mid = ys[ROAD_HALF];
		if (prev !== null && Math.abs(mid - prev) > 1) return k;
		prev = mid;
	}
	return max;
}

export const segmentCols = (s: Segment): Col[] => {
	const p = perpOf(s.dir);
	const out: Col[] = [];
	for (let k = 0; k < s.len; k++) for (let o = -ROAD_HALF; o <= ROAD_HALF; o++) out.push({ x: s.start.x + s.dir.x * k + p.x * o, z: s.start.z + s.dir.z * k + p.z * o });
	return out;
};

export const plazaCols = (c: Col): Col[] => boxCols({ x0: c.x - PLAZA_HALF, x1: c.x + PLAZA_HALF, z0: c.z - PLAZA_HALF, z1: c.z + PLAZA_HALF });

/** The well's placement in the plaza's middle. */
export const wellPlacement = (c: Col, y: number, seed: number): PlacedBuilding => ({
	kind: 'well', seed, origin: { x: c.x - 2, z: c.z - 2 }, front: { x: 0, z: -1 }, floorY: y, box: { x0: c.x - 2, x1: c.x + 2, z0: c.z - 2, z1: c.z + 2 },
});

/** The streets for plaza centre `c`: four arms (where the ground lets them run at least MIN_ARM) and their side streets. */
export function layStreets(t: Terrain, c: Col, plazaY: number, rng: () => number): Segment[] {
	const taken = new Set(plazaCols(c).map((q) => ck(q.x, q.z)));
	const segs: Segment[] = [];
	const lenIn = (r: readonly [number, number]) => r[0] + Math.floor(rng() * (r[1] - r[0] + 1));
	DIRS.forEach((d, i) => {
		const start = { x: c.x + d.x * (PLAZA_HALF + 1), z: c.z + d.z * (PLAZA_HALF + 1) };
		const len = streetLength(t, start, d, lenIn(ARM_LEN), taken, plazaY);
		if (len < MIN_ARM) return;
		const s: Segment = { id: `arm${i}`, start, dir: d, len };
		segs.push(s);
		for (const q of segmentCols(s)) taken.add(ck(q.x, q.z));
	});
	for (const arm of [...segs]) {
		if (arm.len < 16) continue;
		const k = 8 + Math.floor(rng() * (arm.len - 13));
		const sides = rng() < 0.5 ? [1, -1] : [-1, 1];
		for (const side of sides) {
			const p = perpOf(arm.dir);
			const d = { x: p.x * side, z: p.z * side };
			const start = { x: arm.start.x + arm.dir.x * k + d.x * (ROAD_HALF + 1), z: arm.start.z + arm.dir.z * k + d.z * (ROAD_HALF + 1) };
			const prevY = t.surface(arm.start.x + arm.dir.x * k, arm.start.z + arm.dir.z * k);
			const len = streetLength(t, start, d, lenIn(BRANCH_LEN), taken, typeof prevY === 'number' ? prevY : null);
			if (len < MIN_ARM) continue;
			const s: Segment = { id: `${arm.id}-side`, start, dir: d, len };
			segs.push(s);
			for (const q of segmentCols(s)) taken.add(ck(q.x, q.z));
			break;
		}
	}
	return segs;
}

/** Why a building cannot stand at this placement (null: it can). */
/** How much a lot's ground may differ from its floor, and whether trees in it may be cut (cities) or refuse it (villages). */
export interface LotLimits { maxCut: number; maxFill: number; trees: boolean }
export const VILLAGE_LIMITS: LotLimits = { maxCut: MAX_CUT, maxFill: MAX_FILL, trees: false };

export function lotProblem(t: Terrain, bp: Blueprint, p: PlacedBuilding, taken: ReadonlySet<string>, lim: LotLimits = VILLAGE_LIMITS): string | null {
	const { world, own } = t.c;
	const b = p.box;
	for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) if (taken.has(ck(x, z))) return 'taken';
	const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
	if (Math.hypot(cx - t.c.spawn.x, cz - t.c.spawn.z) < LIMITS.SITE_SPAWN_DIST + (b.x1 - b.x0) / 2) return 'spawn';
	if (t.c.kids.near(cx, cz, (t.c.kidDist ?? LIMITS.SITE_KID_DIST) + Math.max(b.x1 - b.x0, b.z1 - b.z0) / 2)) return 'kid-cells';
	const top = p.floorY + bp.box.y1 + 1;
	if (top > 252) return 'too tall';
	for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) {
		if (t.avoided(x, z)) return 'builds';
		const g = t.top(x, z);
		if (g < 0) return 'no ground';
		if (isIce(world.blockName(world.getBlock(x, g, z))) || world.isLiquid(world.getBlock(x, g - 1, z))) return 'liquid';
		if (g - p.floorY > lim.maxCut) return 'too steep (cut)';
		if (p.floorY - g > lim.maxFill) return 'too steep (fill)';
		for (let y = Math.min(g, p.floorY); y <= top; y++) {
			const v = world.getBlock(x, y, z);
			if (world.isLiquid(v)) return 'liquid';
			if (v === 0) continue;
			if (own.classify(x, y, z) !== 'natural') return 'not-natural';
			if (y > g && !lim.trees && isTree(world.blockName(v))) return 'tree';
		}
	}
	return null;
}

/** The placement of building `bp` on `side` (±1) of street `s`, its box starting `t` cells along the street. */
export function placeAlong(bp: Blueprint, kind: BuildingKind, seed: number, s: Segment, side: 1 | -1, along: number, ter: Terrain): PlacedBuilding | null {
	const p = perpOf(s.dir);
	const n = { x: p.x * side, z: p.z * side };
	const front = { x: -n.x, z: -n.z };
	const right = { x: -front.z, z: front.x };
	const rd = right.x * s.dir.x + right.z * s.dir.z; // ±1
	// Along the street: the box's near end at `along`; across: the front wall SETBACK from the centre line.
	const a = rd > 0 ? along - bp.box.x0 : along + bp.box.x1;
	const lineN = s.start.x * n.x + s.start.z * n.z;
	const b = lineN + SETBACK;
	const sAlong = s.start.x * s.dir.x + s.start.z * s.dir.z;
	// dir and n are perpendicular unit axes: each world axis comes from exactly one of them.
	const origin = { x: s.dir.x * (sAlong + a) + n.x * b, z: s.dir.z * (sAlong + a) + n.z * b };
	const pl = { origin, front };
	const box = worldBox(bp, pl);
	// The floor: the street's height in front of the door (or the front's middle).
	const lx = bp.doorX ?? Math.floor(bp.w / 2);
	const doorCol = toWorld(pl, lx, 0);
	const k = (doorCol.x - s.start.x) * s.dir.x + (doorCol.z - s.start.z) * s.dir.z;
	if (k < 0 || k >= s.len) return null;
	const roadY = ter.surface(s.start.x + s.dir.x * k, s.start.z + s.dir.z * k);
	if (typeof roadY !== 'number') return null;
	return { kind, seed, origin, front, floorY: roadY, box };
}

function markBox(taken: Set<string>, b: Box, m: number): void {
	for (let x = b.x0 - m; x <= b.x1 + m; x++) for (let z = b.z0 - m; z <= b.z1 + m; z++) taken.add(ck(x, z));
}

/**
 * The buildings along the streets: each wish in turn takes the free lot nearest the plaza that fits it (a building
 * that fits nowhere is left out). Yields between wishes.
 */
export function* placeBuildings(t: Terrain, style: TownStyle, c: Col, segs: readonly Segment[], rng: () => number, wishes: readonly BuildingKind[] = WISHES): Generator<void, PlacedBuilding[]> {
	const taken = new Set<string>(plazaCols(c).map((q) => ck(q.x, q.z)));
	for (const s of segs) for (const q of segmentCols(s)) taken.add(ck(q.x, q.z));
	const out: PlacedBuilding[] = [];
	for (const kind of wishes) {
		const seed = Math.floor(rng() * 2 ** 31);
		const bp = blueprint(kind, style, seed);
		const cands: Array<{ s: Segment; side: 1 | -1; along: number; d: number }> = [];
		for (const s of segs) {
			for (const side of [1, -1] as const) {
				for (let k = 0; k < s.len; k++) {
					const x = s.start.x + s.dir.x * k, z = s.start.z + s.dir.z * k;
					cands.push({ s, side, along: s.start.x * s.dir.x + s.start.z * s.dir.z + k, d: Math.hypot(x - c.x, z - c.z) });
				}
			}
		}
		cands.sort((a, b) => a.d - b.d);
		for (const cd of cands) {
			const sAlong = cd.s.start.x * cd.s.dir.x + cd.s.start.z * cd.s.dir.z;
			const pl = placeAlong(bp, kind, seed, cd.s, cd.side, cd.along - sAlong, t);
			if (!pl) continue;
			if (lotProblem(t, bp, pl, taken)) continue;
			out.push({ ...pl, street: cd.s.id });
			markBox(taken, pl.box, LOT_GAP);
			break;
		}
		yield;
	}
	return out;
}

/** Lamp columns: every LAMP_EVERY along each street, on alternate sides just off the paving, plus the plaza's corners. */
export function placeLamps(t: Terrain, c: Col, segs: readonly Segment[], buildings: readonly PlacedBuilding[]): Col[] {
	const taken = new Set<string>();
	for (const s of segs) for (const q of segmentCols(s)) taken.add(ck(q.x, q.z));
	for (const b of buildings) markBox(taken, b.box, 0);
	const out: Col[] = [];
	for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) out.push({ x: c.x + dx * (PLAZA_HALF - 1), z: c.z + dz * (PLAZA_HALF - 1) });
	for (const s of segs) {
		const p = perpOf(s.dir);
		let side = 1;
		for (let k = 3; k < s.len; k += LAMP_EVERY) {
			for (const sd of [side, -side]) {
				const q = { x: s.start.x + s.dir.x * k + p.x * sd * (ROAD_HALF + 1), z: s.start.z + s.dir.z * k + p.z * sd * (ROAD_HALF + 1) };
				if (taken.has(ck(q.x, q.z)) || typeof t.surface(q.x, q.z) !== 'number') continue;
				out.push(q);
				taken.add(ck(q.x, q.z));
				break;
			}
			side = -side;
		}
	}
	return out;
}

export function townBox(c: Col, segs: readonly Segment[], buildings: readonly PlacedBuilding[]): Box {
	const b: Box = { x0: c.x - PLAZA_HALF, x1: c.x + PLAZA_HALF, z0: c.z - PLAZA_HALF, z1: c.z + PLAZA_HALF };
	for (const q of segs.flatMap(segmentCols)) {
		b.x0 = Math.min(b.x0, q.x); b.x1 = Math.max(b.x1, q.x); b.z0 = Math.min(b.z0, q.z); b.z1 = Math.max(b.z1, q.z);
	}
	for (const x of buildings) {
		b.x0 = Math.min(b.x0, x.box.x0); b.x1 = Math.max(b.x1, x.box.x1); b.z0 = Math.min(b.z0, x.box.z0); b.z1 = Math.max(b.z1, x.box.z1);
	}
	return b;
}

/** A quick score for a plaza centre: whether the plaza fits, and how much street the ground allows. */
export function quickScore(t: Terrain, c: Col): number {
	const pz = plazaAt(t, c);
	if (typeof pz === 'string') return -1;
	const taken = new Set(plazaCols(c).map((q) => ck(q.x, q.z)));
	let total = 0;
	for (const d of DIRS) {
		const start = { x: c.x + d.x * (PLAZA_HALF + 1), z: c.z + d.z * (PLAZA_HALF + 1) };
		const len = streetLength(t, start, d, ARM_LEN[1], taken, pz.y);
		if (len >= MIN_ARM) total += len;
	}
	return total;
}

export interface TownSearchQ { anchor: Col; minR: number; maxR: number; step: number; style: (c: Col) => TownStyle; rng: () => number; keep?: number }

/**
 * The town search, as a generator to drive in slices: plaza centres around the anchor (MIN..MAX radius) by their
 * quick score, then a full layout of the best few; the plan with the most buildings (at least MIN_BUILDINGS), or the
 * best rejection counts when none qualifies.
 */
export function* searchTown(t: Terrain, q: TownSearchQ): Generator<void, { plan: TownPlan | null; counts: Record<string, number>; tried: number }> {
	const counts: Record<string, number> = {};
	const scored: Array<{ c: Col; s: number }> = [];
	let tried = 0;
	for (let dx = -q.maxR; dx <= q.maxR; dx += q.step) {
		for (let dz = -q.maxR; dz <= q.maxR; dz += q.step) {
			const r = Math.hypot(dx, dz);
			if (r < q.minR || r > q.maxR) continue;
			const c = { x: Math.round(q.anchor.x + dx), z: Math.round(q.anchor.z + dz) };
			tried++;
			const pz = plazaAt(t, c);
			if (typeof pz === 'string') {
				counts[pz] = (counts[pz] ?? 0) + 1;
			} else {
				const s = quickScore(t, c);
				if (s >= MIN_ARM * 2) scored.push({ c, s: s - r * 0.15 });
				else counts['short streets'] = (counts['short streets'] ?? 0) + 1;
			}
			yield;
		}
	}
	scored.sort((a, b) => b.s - a.s);
	let best: TownPlan | null = null;
	for (const { c } of scored.slice(0, q.keep ?? 4)) {
		const plazaY = (plazaAt(t, c) as { y: number }).y;
		const style = q.style(c);
		const segs = layStreets(t, c, plazaY, q.rng);
		const buildings: PlacedBuilding[] = yield* placeBuildings(t, style, c, segs, q.rng);
		const plan: TownPlan = { centre: c, plazaY, style: style.name, segments: segs, buildings, lamps: placeLamps(t, c, segs, buildings), box: townBox(c, segs, buildings) };
		if (buildings.length < MIN_BUILDINGS) {
			counts['few lots'] = (counts['few lots'] ?? 0) + 1;
			continue;
		}
		if (!best || buildings.length > best.buildings.length) best = plan;
	}
	return { plan: best, counts, tried };
}

/** What lies around a centre (ground blocks and tree logs), for the style. */
export function landCounts(world: WorldView, c: Col, r = 20): Record<string, number> {
	const out: Record<string, number> = {};
	for (let dx = -r; dx <= r; dx += 2) for (let dz = -r; dz <= r; dz += 2) {
		const x = c.x + dx, z = c.z + dz;
		const g = groundTop(world, x, z);
		if (g < 0) continue;
		const name = world.blockName(world.getBlock(x, g, z));
		if (name) out[name] = (out[name] ?? 0) + 1;
		for (let y = g + 1; y <= g + 8; y++) {
			const n = world.blockName(world.getBlock(x, y, z));
			if (n && n.endsWith('_log')) {
				out[n] = (out[n] ?? 0) + 1;
				break;
			}
		}
	}
	return out;
}

// ---- the edits ----------------------------------------------------------------------------------------------------

/** One edit: place `b`, or clear the cell when `b` is null. */
export interface Op { x: number; y: number; z: number; b: string | null }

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
	const ring = (x: number, z: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => !floorCols.has(ck(x + dx, z + dz)));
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
	return [...clears, ...places];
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
