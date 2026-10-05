/**
 * The estate planner (the Mansion and Roman bots): one boulevard, 5 wide and graded to one level like a city avenue,
 * with very large buildings on both sides, their fronts facing it. A layout (one per bot) says which kinds go on which
 * lot. Like the city, a district joins the nearest older one (of any build bot) with a road, takes a path to each of
 * Noah's builds near it (the city's kid-help rule), and flattens its lots with blasts. Rules only.
 */
import { blueprintOf, def } from '../library/registry.js';
import type { Blueprint } from '../library/draft.js';
import type { CityStyle } from '../library/styles.data.js';
import { ck, streetCols, toWorld, worldBox, type Box, type Col, type Dir } from '../engine/geometry.js';
import { avenueOps, roadOps } from '../engine/ops.js';
import type { PlacedBuilding, Segment, TownElement, TownPlan } from '../engine/state.js';
import { lotProblem, type LotLimits, type Terrain } from '../engine/terrain.js';
import { AVENUE_CUT, BLAST_AVENUE_CUT, CITY_LIMITS, CITY_ROAD_HALF, linkBuilds, linkOps, roadLevel, withConnector } from './city.js';
import { element, type Planner } from './planner.js';

export interface EstateLayout {
	/** The planner's id (logged). */
	id: string;
	/**
	 * The lots in turn, each a list of kinds to try (the first that fits wins; none fits: the lot stays empty). Lots
	 * alternate sides of the boulevard, +1 then −1, each side filling from the boulevard's start. `pastKinds`: the
	 * kinds this bot already built, for buildings it should have only once.
	 */
	lots(rng: () => number, pastKinds: readonly string[]): string[][];
	/** A site that takes fewer buildings than this is rejected. */
	minBuildings: number;
	/** At most this many of a kind in one district (a lot skips a kind already placed that often). */
	maxPerDistrict?: Readonly<Record<string, number>>;
}

/**
 * Estate lots are huge (up to 81 × 65) and City World is hilly: with blasts they may be cut far deeper than a city
 * block, and filled higher (a temple or a palace on a raised stone terrace).
 */
export const ESTATE_LIMITS: LotLimits = { maxCut: 24, maxFill: 16, trees: true, shallowWater: 3 };

/** How deep a dip under the boulevard may be filled (a city avenue: AVENUE_FILL). */
export const BOULEVARD_FILL = 8;

/** The boulevard's half width (5 wide: sidewalks, asphalt, a dashed centre line). */
export const BOULEVARD_HALF = CITY_ROAD_HALF;
/** The longest boulevard searched (two of the widest buildings a side, with gaps and ends). */
export const MAX_LEN = 180;
/** The short boulevard tried where a long one won't fit: one of the widest buildings a side. */
export const SHORT_LEN = 90;
/** Cells left free at each end of the boulevard. */
export const END = 4;
/** Cells between neighbouring lots on one side. */
export const LOT_GAP = 6;
/** How far a lot slides along the boulevard between tries. */
export const LOT_STEP = 10;
/** The boulevard is built in pieces this long (one element each). */
export const PIECE = 24;
/** A street light every this many cells, alternating sides. */
export const LAMP_EVERY = 12;

const perp = (d: Dir): Dir => ({ x: -d.z, z: d.x });

/**
 * Building `bp` on `side` (±1) of boulevard `s`, its box starting `along` cells from the boulevard's start, its front
 * facing the boulevard, and the near edge of its box (a forecourt, a path) just past the sidewalk.
 */
export function placeFacing(bp: Blueprint, kind: string, seed: number, s: Segment, side: 1 | -1, along: number, y: number): PlacedBuilding {
	const p = perp(s.dir);
	const n = { x: p.x * side, z: p.z * side };
	const front = { x: -n.x, z: -n.z };
	const right = { x: -front.z, z: front.x };
	const rd = right.x * s.dir.x + right.z * s.dir.z;
	const a = rd > 0 ? along - bp.box.x0 : along + bp.box.x1;
	const setback = (s.half ?? 1) + 1 - bp.box.z0;
	const lineN = s.start.x * n.x + s.start.z * n.z;
	const sAlong = s.start.x * s.dir.x + s.start.z * s.dir.z;
	const origin = { x: s.dir.x * (sAlong + a) + n.x * (lineN + setback), z: s.dir.z * (sAlong + a) + n.z * (lineN + setback) };
	const pl = { origin, front };
	return { kind, seed, origin, front, floorY: y, box: worldBox(bp, pl) };
}

/** How far along boulevard `s` column `c` lies. */
const alongOf = (s: Segment, c: Col) => (c.x - s.start.x) * s.dir.x + (c.z - s.start.z) * s.dir.z;

/** The boulevard's cells with their blocks: sidewalks on the edges, a dashed centre line, asphalt. */
export function boulevardPaving(s: Segment, st: CityStyle): Array<Col & { b: string; edge: boolean }> {
	const p = perp(s.dir);
	const h = s.half ?? BOULEVARD_HALF;
	const out: Array<Col & { b: string; edge: boolean }> = [];
	for (let k = 0; k < s.len; k++) for (let o = -h; o <= h; o++) {
		const x = s.start.x + s.dir.x * k + p.x * o, z = s.start.z + s.dir.z * k + p.z * o;
		const edge = Math.abs(o) === h;
		out.push({ x, z, b: edge ? st.sidewalk : o === 0 && (x + z) % 4 < 2 ? st.stripe : st.asphalt, edge });
	}
	return out;
}

/** The boulevard cut into pieces of PIECE cells: ids m0, m1, … */
export function boulevardPieces(s: Segment): Segment[] {
	const out: Segment[] = [];
	for (let k = 0, i = 0; k < s.len; k += PIECE, i++) {
		out.push({ id: `m${i}`, start: { x: s.start.x + s.dir.x * k, z: s.start.z + s.dir.z * k }, dir: s.dir, len: Math.min(PIECE, s.len - k), half: s.half });
	}
	return out;
}

export interface EstateSearchQ {
	anchor: Col; minR: number; maxR: number; step: number; style: CityStyle; rng: () => number; blasting: boolean;
	layout: EstateLayout; pastKinds: readonly string[];
}

/**
 * The estate search, as a generator: centres around the anchor (nearest first), the boulevard east–west then
 * north–south, long (two buildings a side) and then, where nothing fits, short (one a side); the first whose boulevard can be laid at one level and whose lots take at least `minBuildings`.
 */
export function* searchEstate(t: Terrain, q: EstateSearchQ): Generator<void, { plan: TownPlan | null; counts: Record<string, number>; tried: number }> {
	const counts: Record<string, number> = {};
	const count = (why: string) => (counts[why] = (counts[why] ?? 0) + 1);
	const centres: Col[] = [];
	for (let dx = -q.maxR; dx <= q.maxR; dx += q.step) for (let dz = -q.maxR; dz <= q.maxR; dz += q.step) {
		const r = Math.hypot(dx, dz);
		if (r >= q.minR && r <= q.maxR) centres.push({ x: Math.round(q.anchor.x + dx), z: Math.round(q.anchor.z + dz) });
	}
	centres.sort((a, b) => Math.hypot(a.x - q.anchor.x, a.z - q.anchor.z) - Math.hypot(b.x - q.anchor.x, b.z - q.anchor.z));
	const limits = q.blasting ? ESTATE_LIMITS : CITY_LIMITS;
	let tried = 0;
	for (const L of [MAX_LEN, SHORT_LEN]) for (const c of centres) for (const dir of [{ x: 1, z: 0 }, { x: 0, z: 1 }]) {
		tried++;
		const full: Segment = { id: 'm', start: { x: c.x - dir.x * Math.floor(L / 2), z: c.z - dir.z * Math.floor(L / 2) }, dir, len: L, half: BOULEVARD_HALF };
		const level = roadLevel(t, streetCols(full), q.blasting ? BLAST_AVENUE_CUT : AVENUE_CUT, BOULEVARD_FILL);
		yield;
		if (typeof level === 'string') {
			count(level);
			continue;
		}
		const taken = new Set(streetCols(full).map((p) => ck(p.x, p.z)));
		const cursor = { 1: END, [-1]: END } as Record<1 | -1, number>;
		const buildings: PlacedBuilding[] = [];
		const doors: number[] = [];
		for (const [i, kinds] of q.layout.lots(q.rng, q.pastKinds).entries()) {
			const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
			lot: for (const kind of kinds) {
				const cap = q.layout.maxPerDistrict?.[kind];
				if (cap !== undefined && buildings.filter((b) => b.kind === kind).length >= cap) continue;
				const seed = Math.floor(q.rng() * 2 ** 31);
				const bp = blueprintOf(kind, q.style, seed);
				const w = bp.box.x1 - bp.box.x0 + 1;
				// The lot slides along the boulevard until the ground takes it (a pond, a hill, a build in the way).
				for (let at = cursor[side]; at + w <= L - END; at += LOT_STEP) {
					const pl = placeFacing(bp, kind, seed, full, side, at, level);
					const why = lotProblem(t, bp, pl, taken, limits);
					if (why) {
						count(`lot: ${why.replace(/[0-9-]+/g, '#')}`);
						yield; // a lot of up to 81 × 65 columns: let the bot answer the server between tries
						continue;
					}
					buildings.push(pl);
					if (bp.doorX !== null) doors.push(alongOf(full, toWorld(pl, bp.doorX, 0)));
					cursor[side] = at + w + LOT_GAP;
					for (let x = pl.box.x0 - 1; x <= pl.box.x1 + 1; x++) for (let z = pl.box.z0 - 1; z <= pl.box.z1 + 1; z++) taken.add(ck(x, z));
					break lot;
				}
			}
			yield;
		}
		if (buildings.length < q.layout.minBuildings) {
			count('few lots');
			continue;
		}
		// The boulevard runs as far as its furthest lot, and a little beyond.
		const len = Math.max(cursor[1], cursor[-1]) - LOT_GAP + END;
		const road: Segment = { ...full, len };
		const p = perp(dir);
		const lamps: Col[] = [];
		for (let k = LAMP_EVERY / 2, i = 0; k < len; k += LAMP_EVERY, i++) {
			if (doors.some((d) => Math.abs(d - k) <= 3)) continue;
			const o = i % 2 === 0 ? BOULEVARD_HALF : -BOULEVARD_HALF;
			lamps.push({ x: road.start.x + dir.x * k + p.x * o, z: road.start.z + dir.z * k + p.z * o });
		}
		const boxes: Box[] = [...buildings.map((b) => b.box), boxOf(streetCols(road))];
		const box: Box = { x0: Math.min(...boxes.map((b) => b.x0)), x1: Math.max(...boxes.map((b) => b.x1)), z0: Math.min(...boxes.map((b) => b.z0)), z1: Math.max(...boxes.map((b) => b.z1)) };
		const centre = { x: road.start.x + dir.x * Math.floor(len / 2), z: road.start.z + dir.z * Math.floor(len / 2) };
		return { plan: { centre, plazaY: level, style: q.style.name, segments: boulevardPieces(road), buildings, lamps, box }, counts, tried };
	}
	return { plan: null, counts, tried };
}

function boxOf(cols: readonly Col[]): Box {
	return { x0: Math.min(...cols.map((c) => c.x)), x1: Math.max(...cols.map((c) => c.x)), z0: Math.min(...cols.map((c) => c.z)), z1: Math.max(...cols.map((c) => c.z)) };
}

/** The elements in build order: each building after the boulevard pieces in front of it, then the rest, then lamps. */
export function estateElements(plan: TownPlan): TownElement[] {
	const out: TownElement[] = [];
	const done = new Set<string>();
	const piece = (s: Segment) => {
		if (done.has(s.id)) return;
		done.add(s.id);
		out.push(element(`street-${s.id}`, 'street', 'the boulevard', { segment: s }));
	};
	const first = plan.segments[0];
	for (const [i, b] of plan.buildings.entries()) {
		const a = [alongOf(first, { x: b.box.x0, z: b.box.z0 }), alongOf(first, { x: b.box.x1, z: b.box.z1 })];
		const lo = Math.min(...a), hi = Math.max(...a);
		for (const s of plan.segments) {
			const k0 = alongOf(first, s.start);
			if (k0 <= hi && k0 + s.len - 1 >= lo) piece(s);
		}
		out.push(element(`b${i}-${b.kind}`, 'building', def(b.kind).name, { building: b }));
	}
	for (const s of plan.segments) piece(s);
	if (plan.lamps.length) out.push(element('street-lamps', 'lamps', 'the street lights', { cols: plan.lamps }));
	return out;
}

/** An estate planner for one layout. */
export const estatePlanner = (layout: EstateLayout) => (): Planner<TownPlan> => ({
	id: layout.id,
	kidRules: 'lenient',
	lotLimits: (blasting) => (blasting ? ESTATE_LIMITS : CITY_LIMITS),
	*search(ctx) {
		const r = yield* searchEstate(ctx.terrain, {
			anchor: ctx.anchor, minR: ctx.minR, maxR: ctx.maxR, step: 10, style: ctx.style as CityStyle, rng: ctx.rng, blasting: ctx.blasting,
			layout, pastKinds: ctx.pastKinds,
		});
		return r.plan ? { candidate: r.plan } : { candidate: null, counts: r.counts, tried: r.tried };
	},
	async decide(plan, ctx) {
		return { plan, elements: withConnector(plan, estateElements(plan), ctx) };
	},
	ops(e, t, s, ctx) {
		if (e.kind === 'street') return avenueOps(ctx.world, ctx.own, boulevardPaving(e.segment!, s as CityStyle), t.plan.plazaY, s.foundation);
		if (e.kind === 'road') return roadOps(ctx.world, ctx.own, e.cols!, s.road);
		// Paths to Noah's builds: linkBuilds (extras, below) inserts them, as in a city.
		if (e.kind === 'link') return linkOps(e, s, ctx);
		return null;
	},
	extras: linkBuilds,
});
