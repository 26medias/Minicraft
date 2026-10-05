/**
 * The village planner (the Village bot, `town`): a plaza with a well, streets that follow the ground leaving it on four
 * sides (with side streets), the buildings the village wishes for along them (each facing its street), lamps. Rules
 * only; its rng draws are exactly those of the town bot before the refactor (golden test).
 */
import { def, blueprintOf } from '../library/registry.js';
import type { Blueprint } from '../library/draft.js';
import { styleForLand, type TownStyle } from '../library/styles.data.js';
import { boxCols, ck, toWorld, worldBox, type Box, type Col, type Dir } from '../engine/geometry.js';
import { buildingOps, pavingOps } from '../engine/ops.js';
import type { PlacedBuilding, Segment, TownElement, TownPlan } from '../engine/state.js';
import { landCounts, lotProblem, VILLAGE_LIMITS, type Terrain } from '../engine/terrain.js';
import { element, type Planner } from './planner.js';

export const PLAZA_HALF = 5;

export const ROAD_HALF = 1;

/** The front wall stands this far from the street's centre line: a grass strip and the door path between. */
export const SETBACK = 4;

/** Free columns between two lots' boxes (eaves included). */
export const LOT_GAP = 1;

export const ARM_LEN: readonly [number, number] = [18, 28];

export const BRANCH_LEN: readonly [number, number] = [10, 16];

export const MIN_ARM = 6;

export const LAMP_EVERY = 7;

/** The buildings a town wants, most important first: the first ones get the lots nearest the plaza. */
export const WISHES: readonly string[] = [
	'church', 'blacksmith', 'house_big', 'house', 'library', 'farm', 'house', 'stall', 'house_big', 'house', 'farm', 'house', 'stall', 'house',
];

export const MIN_BUILDINGS = 5;

const perpOf = (d: Dir): Dir => ({ x: -d.z, z: d.x });

export const DIRS: readonly Dir[] = [{ x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }, { x: 0, z: -1 }];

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

/** The placement of building `bp` on `side` (±1) of street `s`, its box starting `t` cells along the street. */
export function placeAlong(bp: Blueprint, kind: string, seed: number, s: Segment, side: 1 | -1, along: number, ter: Terrain): PlacedBuilding | null {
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
export function* placeBuildings(t: Terrain, style: TownStyle, c: Col, segs: readonly Segment[], rng: () => number, wishes: readonly string[] = WISHES): Generator<void, PlacedBuilding[]> {
	const taken = new Set<string>(plazaCols(c).map((q) => ck(q.x, q.z)));
	for (const s of segs) for (const q of segmentCols(s)) taken.add(ck(q.x, q.z));
	const out: PlacedBuilding[] = [];
	for (const kind of wishes) {
		const seed = Math.floor(rng() * 2 ** 31);
		const bp = blueprintOf(kind, style, seed);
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

/**
 * The elements of a plan, in build order: the plaza, the well and the plaza's lamps; then street by street (the one
 * with the most important building first), the street and the buildings along it; the street lamps last.
 */
export function townElements(plan: TownPlan, seed: number): TownElement[] {
	const el = element;
	const out: TownElement[] = [
		// The well's square is left for the well (its water replaces the ground, not the paving).
		el('plaza', 'plaza', 'the plaza', { cols: plazaCols(plan.centre).filter((c) => Math.abs(c.x - plan.centre.x) > 2 || Math.abs(c.z - plan.centre.z) > 2) }),
		el('well', 'well', def('well').name, { building: wellPlacement(plan.centre, plan.plazaY, seed) }),
		el('plaza-lamps', 'lamps', 'the plaza lamps', { cols: plan.lamps.slice(0, 4) }),
	];
	const firstWish = (s: Segment) => {
		const i = plan.buildings.findIndex((b) => b.street === s.id);
		return i < 0 ? Infinity : i;
	};
	const streets = [...plan.segments].sort((a, b) => firstWish(a) - firstWish(b));
	for (const s of streets) {
		out.push(el(`street-${s.id}`, 'street', `the ${s.id.endsWith('side') ? 'side street' : 'main street'}`, { segment: s }));
		plan.buildings.forEach((b, i) => {
			if (b.street === s.id) out.push(el(`b${i}-${b.kind}`, 'building', def(b.kind).name, { building: b }));
		});
	}
	plan.buildings.forEach((b, i) => {
		if (!b.street || !plan.segments.some((s) => s.id === b.street)) out.push(el(`b${i}-${b.kind}`, 'building', def(b.kind).name, { building: b }));
	});
	if (plan.lamps.length > 4) out.push(el('street-lamps', 'lamps', 'the street lamps', { cols: plan.lamps.slice(4) }));
	return out;
}

export const villagePlanner = (): Planner<TownPlan> => ({
	id: 'village',
	kidRules: 'strict',
	lotLimits: () => VILLAGE_LIMITS,
	search: (ctx) => searchTownAt(ctx),
	async decide(plan, ctx) {
		return { plan, elements: townElements(plan, Math.floor(ctx.rng() * 2 ** 31)) };
	},
	ops(e, _t, s, ctx) {
		if (e.kind === 'plaza') return pavingOps(ctx.world, ctx.own, e.cols!, s.plaza);
		if (e.kind === 'street') return pavingOps(ctx.world, ctx.own, segmentCols(e.segment!), s.road);
		// The well: a building drawn on the plaza (no lot check, not counted as a building).
		if (e.kind === 'well') return buildingOps(ctx.world, ctx.own, blueprintOf('well', s, e.building!.seed), e.building!, s.foundation);
		return null;
	},
});

function* searchTownAt(ctx: import('./planner.js').SearchCtx) {
	const pick = (c: Col): TownStyle => ctx.styleOverride ?? styleForLand(landCounts(ctx.world, c));
	const r = yield* searchTown(ctx.terrain, { anchor: ctx.anchor, minR: ctx.minR, maxR: ctx.maxR, step: 6, style: pick, rng: ctx.rng });
	return r.plan ? { candidate: r.plan } : { candidate: null, counts: r.counts, tried: r.tried };
}
