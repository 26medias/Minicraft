/**
 * The city planner (the City bot, `city`): a grid of avenues (5 wide: sidewalks, asphalt, a dashed centre line, street
 * lights, bridges over water) graded to one level, one building per block from the middle out, the next district
 * beside the last one joined to it by a road, and a path to each of Noah's builds near the city. Rules only; its rng
 * draws are exactly those of the city bot before the refactor (golden test).
 */
import { LIMITS } from '../../brain2/data/limits.data.js';
import { blueprintOf, def } from '../library/registry.js';
import type { CityStyle, TownStyle } from '../library/styles.data.js';
import type { Ownership } from '../../brain2/ownership.js';
import type { WorldView } from '../../port.js';
import { ck, worldBox, type Box, type Col } from '../engine/geometry.js';
import type { KidBuild } from '../engine/kid-builds.js';
import { avenueOps, lampOps, pavingOps, roadOps, waterTop, type Op } from '../engine/ops.js';
import type { PlacedBuilding, Segment, Town, TownElement, TownPlan } from '../engine/state.js';
import { KidMap, lotProblem, Terrain, type LotLimits } from '../engine/terrain.js';
import { planPath } from '../../village/plan.js';
import { element, type DecideCtx, type ExtrasCtx, type Planner } from './planner.js';

export const CITY_ROAD_HALF = 2;

export const BLOCK = 19;

export const PITCH = BLOCK + 2 * CITY_ROAD_HALF + 1;

export const CITY_LIMITS: LotLimits = { maxCut: 5, maxFill: 6, trees: true };

/** With flattening blasts (the bot clears whole lots in one batch, like a Flattening TNT), hills can be cut much deeper. */
export const BLAST_LIMITS: LotLimits = { maxCut: 12, maxFill: 6, trees: true };

export const BLAST_AVENUE_CUT = 10;

export const MIN_CITY_BUILDINGS = 3;

export const LAMP_SPOTS = [6, 18];

export interface CityGrid { x0: number; z0: number; n: number }

export const span = (n: number) => n * PITCH + 2 * CITY_ROAD_HALF + 1;

/** The ground of a column an avenue may pave (a tree on it is fine: it will be taken down), or why not. */
export function cityGround(t: Terrain, x: number, z: number): number | string {
	const v = t.surface(x, z);
	return v === 'tree' ? t.top(x, z) : v;
}

/** The avenue pieces: horizontal ones (with their crossings) and vertical ones between crossings. */
export function citySegments(g: CityGrid): Segment[] {
	const out: Segment[] = [];
	const full = span(g.n);
	for (let i = 0; i <= g.n; i++) {
		const c = i * PITCH + CITY_ROAD_HALF;
		for (let j = 0; j < g.n; j++) {
			const last = j === g.n - 1;
			out.push({ id: `h${i}-${j}`, start: { x: g.x0 + j * PITCH, z: g.z0 + c }, dir: { x: 1, z: 0 }, len: last ? full - j * PITCH : PITCH, half: CITY_ROAD_HALF });
			out.push({ id: `v${i}-${j}`, start: { x: g.x0 + c, z: g.z0 + j * PITCH + 2 * CITY_ROAD_HALF + 1 }, dir: { x: 0, z: 1 }, len: BLOCK, half: CITY_ROAD_HALF });
		}
	}
	return out;
}

/** Whether (x, z) is in a crossing of two avenues. */
export function inCrossing(g: CityGrid, x: number, z: number): boolean {
	const lx = x - g.x0, lz = z - g.z0;
	const road = (v: number) => v >= 0 && v < span(g.n) && v % PITCH < 2 * CITY_ROAD_HALF + 1;
	return road(lx) && road(lz);
}

/** An avenue piece's cells with their blocks: sidewalks on the edges, asphalt, a dashed centre line (none in crossings). */
export function segmentPaving(s: Segment, g: CityGrid, st: CityStyle): Array<Col & { b: string; edge: boolean }> {
	const p = { x: -s.dir.z, z: s.dir.x };
	const h = s.half ?? CITY_ROAD_HALF;
	const out: Array<Col & { b: string; edge: boolean }> = [];
	for (let k = 0; k < s.len; k++) {
		for (let o = -h; o <= h; o++) {
			const x = s.start.x + s.dir.x * k + p.x * o, z = s.start.z + s.dir.z * k + p.z * o;
			const cross = inCrossing(g, x, z);
			const b = Math.abs(o) === h && !cross ? st.sidewalk : o === 0 && !cross && (x + z) % 4 < 2 ? st.stripe : st.asphalt;
			out.push({ x, z, b, edge: Math.abs(o) === h && !cross });
		}
	}
	return out;
}

export const segmentCells = (s: Segment): Col[] => {
	const p = { x: -s.dir.z, z: s.dir.x };
	const h = s.half ?? CITY_ROAD_HALF;
	const out: Col[] = [];
	for (let k = 0; k < s.len; k++) for (let o = -h; o <= h; o++) out.push({ x: s.start.x + s.dir.x * k + p.x * o, z: s.start.z + s.dir.z * k + p.z * o });
	return out;
};

/** How far the ground under an avenue may sit below (an embankment) or above (a cut) the city's level. */
export const AVENUE_FILL = 5;

export const AVENUE_CUT = 3;

/**
 * The city's level for grid `g` (the median ground under its avenues), or why the avenues cannot be laid: a cell not
 * pavable (water, a kid's cell near, someone's build), or ground too far below or above that level.
 */
export function cityLevel(t: Terrain, g: CityGrid, cut = AVENUE_CUT): number | string {
	return roadLevel(t, citySegments(g).flatMap(segmentCells), cut);
}

/** One level for a set of road cells (the median ground under them), or why they cannot be laid there (see cityLevel). */
export function roadLevel(t: Terrain, cells: readonly Col[], cut = AVENUE_CUT, fill = AVENUE_FILL): number | string {
	const ys: number[] = [];
	const water: Col[] = [];
	for (const c of cells) {
		const v = cityGround(t, c.x, c.z);
		if (v === 'liquid') {
			water.push(c);
			continue;
		}
		if (typeof v === 'string') return `avenue: ${v}`;
		ys.push(v);
	}
	if (ys.length === 0 || water.length > cells.length * MAX_BRIDGE) return 'avenue: liquid';
	ys.sort((a, b) => a - b);
	const y = ys[Math.floor(ys.length / 2)];
	for (const c of cells) {
		const v = cityGround(t, c.x, c.z);
		if (typeof v === 'number') {
			if (y - v > fill) return 'avenue: too low';
			if (v - y > cut) return 'avenue: too high';
		}
	}
	// Over water: a bridge deck at the city's level, so the water must lie below it (and no kid build near).
	for (const c of water) {
		const top = waterTop(t.c.world, c.x, c.z);
		if (top === null || top >= y) return 'avenue: water too high for a bridge';
		if (t.c.kids.near(c.x, c.z, t.c.kidDist ?? LIMITS.SITE_KID_DIST)) return 'avenue: kid-cells';
		if (t.avoided(c.x, c.z)) return 'avenue: builds';
	}
	return y;
}

/** At most this share of a city's avenues may be bridges. */
export const MAX_BRIDGE = 0.35;

/** The interior box of block (bi, bj). */
export const blockBox = (g: CityGrid, bi: number, bj: number): Box => {
	const x0 = g.x0 + bi * PITCH + 2 * CITY_ROAD_HALF + 1, z0 = g.z0 + bj * PITCH + 2 * CITY_ROAD_HALF + 1;
	return { x0, x1: x0 + BLOCK - 1, z0, z1: z0 + BLOCK - 1 };
};

/** A building in block (bi, bj), centred across, its front 2 in from the avenue it faces (north or south). */
export function placeInBlock(g: CityGrid, bi: number, bj: number, kind: string, seed: number, st: CityStyle, y: number): PlacedBuilding {
	const bp = blueprintOf(kind, st, seed);
	const b = blockBox(g, bi, bj);
	const north = bj * 2 + 1 >= g.n; // the middle and southern rows face north (−z), the northern ones south
	const side = Math.floor((BLOCK - bp.w) / 2);
	const front = north ? { x: 0, z: -1 } : { x: 0, z: 1 };
	const origin = north ? { x: b.x0 + side, z: b.z0 + 2 } : { x: b.x1 - side, z: b.z1 - 2 };
	const pl = { origin, front };
	const box = worldBox(bp, pl);
	const streets = [`h${bj}-${bi}`, `h${bj + 1}-${bi}`, `v${bi}-${bj}`, `v${bi + 1}-${bj}`];
	return { kind, seed, origin, front, floorY: y, box, streets };
}

/** Each city has at most one of these. */
export const ONE_PER_CITY: readonly string[] = ['supertall', 'city_hall', 'hospital', 'stadium', 'fire_station', 'school', 'mall'];

/**
 * What each block would like, by its distance from the middle: the tallest towers in the middle third, offices, shops
 * and the civic buildings around them, homes, parks, the stadium and the fire station on the outside (each pool in a
 * random order, landmarks at most once). A smaller kind is tried when the first does not fit the ground.
 */
export function cityWishes(n: number, rng: () => number): Array<{ bi: number; bj: number; kinds: string[] }> {
	const mid = (n - 1) / 2;
	const blocks: Array<{ bi: number; bj: number; d: number }> = [];
	for (let bi = 0; bi < n; bi++) for (let bj = 0; bj < n; bj++) blocks.push({ bi, bj, d: Math.hypot(bi - mid, bj - mid) + rng() * 0.01 });
	blocks.sort((a, b) => a.d - b.d);
	const shuffle = <T>(xs: T[]): T[] => {
		for (let i = xs.length - 1; i > 0; i--) {
			const j = Math.floor(rng() * (i + 1));
			[xs[i], xs[j]] = [xs[j], xs[i]];
		}
		return xs;
	};
	const pools: string[][] = [
		['supertall', ...shuffle<string>(['skyscraper', 'round_tower', 'skyscraper', 'hotel', 'round_tower'])],
		shuffle<string>(['city_hall', 'office', 'hospital', 'mall', 'hotel', 'office', 'school', 'apartment', 'skyscraper']),
		shuffle<string>(['park', 'apartment', 'stadium', 'mansion', 'fire_station', 'apartment', 'park', 'mansion', 'school', 'apartment']),
	];
	const used = new Set<string>();
	const take = (tier: number): string => {
		for (let t = tier; t < pools.length + tier; t++) {
			const pool = pools[t % pools.length];
			const i = pool.findIndex((k) => !(ONE_PER_CITY.includes(k) && used.has(k)));
			if (i >= 0) {
				const k = pool.splice(i, 1)[0];
				pool.push(k);
				used.add(k);
				return k;
			}
		}
		return 'apartment';
	};
	const inner = Math.max(1, Math.round(blocks.length * 0.2)), middle = Math.max(inner + 1, Math.round(blocks.length * 0.6));
	return blocks.map((b, i) => {
		const first = take(i < inner ? 0 : i < middle ? 1 : 2);
		const rest = (['office', 'apartment', 'mansion', 'park'] as string[]).filter((k) => k !== first);
		return { bi: b.bi, bj: b.bj, kinds: [first, ...rest] };
	});
}

export interface CitySearchQ { anchor: Col; minR: number; maxR: number; step: number; style: CityStyle; rng: () => number; sizes?: readonly number[]; /** The bot can blast lots flat. */ blasting?: boolean }

/**
 * The city search, as a generator: grid centres around the anchor (nearest first), 3 × 3 blocks, then 2 × 2; the
 * first grid whose avenues can all be laid and that takes at least MIN_CITY_BUILDINGS buildings.
 */
export function* searchCity(t: Terrain, q: CitySearchQ): Generator<void, { plan: TownPlan | null; counts: Record<string, number>; tried: number }> {
	const counts: Record<string, number> = {};
	const centres: Col[] = [];
	for (let dx = -q.maxR; dx <= q.maxR; dx += q.step) for (let dz = -q.maxR; dz <= q.maxR; dz += q.step) {
		const r = Math.hypot(dx, dz);
		if (r >= q.minR && r <= q.maxR) centres.push({ x: Math.round(q.anchor.x + dx), z: Math.round(q.anchor.z + dz) });
	}
	centres.sort((a, b) => Math.hypot(a.x - q.anchor.x, a.z - q.anchor.z) - Math.hypot(b.x - q.anchor.x, b.z - q.anchor.z));
	let tried = 0;
	for (const n of q.sizes ?? [4, 3, 2]) {
		for (const c of centres) {
			tried++;
			const g: CityGrid = { x0: c.x - Math.floor(span(n) / 2), z0: c.z - Math.floor(span(n) / 2), n };
			const level = cityLevel(t, g, q.blasting ? BLAST_AVENUE_CUT : AVENUE_CUT);
			yield;
			if (typeof level === 'string') {
				counts[level] = (counts[level] ?? 0) + 1;
				continue;
			}
			const taken = new Set(citySegments(g).flatMap(segmentCells).map((q2) => ck(q2.x, q2.z)));
			const buildings: PlacedBuilding[] = [];
			for (const w of cityWishes(n, q.rng)) {
				for (const kind of w.kinds) {
					const pl = placeInBlock(g, w.bi, w.bj, kind, Math.floor(q.rng() * 2 ** 31), q.style, level);
					if (lotProblem(t, blueprintOf(kind, q.style, pl.seed), pl, taken, q.blasting ? BLAST_LIMITS : CITY_LIMITS)) continue;
					buildings.push(pl);
					break;
				}
				yield;
			}
			if (buildings.length < MIN_CITY_BUILDINGS) {
				counts['few lots'] = (counts['few lots'] ?? 0) + 1;
				continue;
			}
			const segs = citySegments(g);
			const lamps: Col[] = [];
			for (const s of segs) {
				if (s.dir.x === 0) continue;
				for (const k of LAMP_SPOTS) for (const o of [-CITY_ROAD_HALF, CITY_ROAD_HALF]) {
					if (k >= s.len) continue;
					const x = s.start.x + k, z = s.start.z + o;
					if (!inCrossing(g, x, z)) lamps.push({ x, z });
				}
			}
			const S = span(n);
			const box: Box = { x0: g.x0, x1: g.x0 + S - 1, z0: g.z0, z1: g.z0 + S - 1 };
			return {
				plan: { centre: c, plazaY: level, style: q.style.name, segments: segs, buildings, lamps, box, grid: g },
				counts, tried,
			};
		}
	}
	return { plan: null, counts, tried };
}

/**
 * A 3-wide path from a kid's build to the nearest avenue (the city takes his build in): from the ring 2 out from the
 * build's box, nearest the city's centre, to a column beside an avenue; never through a building's lot, another build,
 * an avenue or water. Null when there is none within 80 steps. The first column is where its lamp stands.
 */
export function linkPath(plan: TownPlan, build: { box: Box }, others: ReadonlyArray<{ box: Box }>, t: Terrain): Col[] | null {
	const avenue = new Set(plan.segments.flatMap(segmentCells).map((c) => ck(c.x, c.z)));
	const inBox = (b: Box, c: Col, m: number) => c.x >= b.x0 - m && c.x <= b.x1 + m && c.z >= b.z0 - m && c.z <= b.z1 + m;
	const blocked = (c: Col) => avenue.has(ck(c.x, c.z)) || plan.buildings.some((b) => inBox(b.box, c, 0)) || inBox(build.box, c, 1)
		|| others.some((o) => inBox(o.box, c, 1)) || t.top(c.x, c.z) < 1 || waterTop(t.c.world, c.x, c.z) !== null;
	const b = build.box;
	const ring: Col[] = [];
	for (let x = b.x0 - 2; x <= b.x1 + 2; x++) for (let z = b.z0 - 2; z <= b.z1 + 2; z++) if (!inBox(b, { x, z }, 1)) ring.push({ x, z });
	ring.sort((p, q) => Math.hypot(p.x - plan.centre.x, p.z - plan.centre.z) - Math.hypot(q.x - plan.centre.x, q.z - plan.centre.z));
	const from = ring.find((c) => !blocked(c));
	if (!from) return null;
	const nextToAvenue = (c: Col) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => avenue.has(ck(c.x + dx, c.z + dz)));
	const all = [plan.box, b];
	const bounds = { x0: Math.min(...all.map((q) => q.x0)) - 6, x1: Math.max(...all.map((q) => q.x1)) + 6, z0: Math.min(...all.map((q) => q.z0)) - 6, z1: Math.max(...all.map((q) => q.z1)) + 6 };
	const line = planPath(from, nextToAvenue, blocked, bounds, 80);
	if (!line) return null;
	const out: Col[] = [...line];
	const have = new Set(line.map((c) => ck(c.x, c.z)));
	for (const c of line) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
		const n = { x: c.x + dx, z: c.z + dz };
		if (have.has(ck(n.x, n.z)) || blocked(n)) continue;
		have.add(ck(n.x, n.z));
		out.push(n);
	}
	return out;
}

/**
 * A road from a new district to an older one (`old`: its box, whose edges are its outer avenues): from the new box's
 * edge nearest the old one, round anything in the way, onto the old box's edge. 3 wide (asphalt, a dashed centre
 * line), following the ground; null when there is none within 300 steps.
 */
export function connectorPath(plan: TownPlan, old: Box, t: Terrain, st: CityStyle): Array<Col & { b: string }> | null {
	const nb = plan.box;
	const inBox = (b: Box, c: Col) => c.x >= b.x0 && c.x <= b.x1 && c.z >= b.z0 && c.z <= b.z1;
	const oc = { x: (old.x0 + old.x1) / 2, z: (old.z0 + old.z1) / 2 };
	const rim: Col[] = [];
	for (let x = nb.x0; x <= nb.x1; x++) for (const z of [nb.z0, nb.z1]) rim.push({ x, z });
	for (let z = nb.z0; z <= nb.z1; z++) for (const x of [nb.x0, nb.x1]) rim.push({ x, z });
	rim.sort((a, b) => Math.hypot(a.x - oc.x, a.z - oc.z) - Math.hypot(b.x - oc.x, b.z - oc.z));
	const from = rim[0];
	// Water is crossed on a bridge (roadOps); only the world's edge and the new district itself are in the way.
	const blocked = (c: Col) => (inBox(nb, c) && !(c.x === from.x && c.z === from.z)) || t.top(c.x, c.z) < 1;
	const bounds = { x0: Math.min(nb.x0, old.x0) - 20, x1: Math.max(nb.x1, old.x1) + 20, z0: Math.min(nb.z0, old.z0) - 20, z1: Math.max(nb.z1, old.z1) + 20 };
	const line = planPath(from, (c) => inBox(old, c), blocked, bounds, 300);
	if (!line) return null;
	const out: Array<Col & { b: string }> = line.map((c, i) => ({ ...c, b: i % 4 < 2 ? st.stripe : st.asphalt }));
	const have = new Set(line.map((c) => ck(c.x, c.z)));
	for (const c of line) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
		const n2 = { x: c.x + dx, z: c.z + dz };
		if (have.has(ck(n2.x, n2.z)) || blocked(n2) || inBox(old, n2)) continue;
		have.add(ck(n2.x, n2.z));
		out.push({ ...n2, b: st.asphalt });
	}
	return out;
}

/**
 * A city's elements, in build order: building by building from the middle out (the skyscraper first), each after the
 * avenue pieces around its block; then the other avenues, then the lamps.
 */
export function cityElements(plan: TownPlan): TownElement[] {
	const el = element;
	const out: TownElement[] = [];
	const done = new Set<string>();
	const street = (s: Segment) => {
		if (done.has(s.id)) return;
		done.add(s.id);
		out.push(el(`street-${s.id}`, 'street', 'an avenue', { segment: s }));
	};
	const c = plan.centre;
	const order = plan.buildings.map((b, i) => ({ b, i })).sort((p, q) => Math.hypot((p.b.box.x0 + p.b.box.x1) / 2 - c.x, (p.b.box.z0 + p.b.box.z1) / 2 - c.z) - Math.hypot((q.b.box.x0 + q.b.box.x1) / 2 - c.x, (q.b.box.z0 + q.b.box.z1) / 2 - c.z));
	for (const { b, i } of order) {
		for (const id of b.streets ?? []) {
			const s = plan.segments.find((x) => x.id === id);
			if (s) street(s);
		}
		out.push(el(`b${i}-${b.kind}`, 'building', def(b.kind).name, { building: b }));
	}
	for (const s of plan.segments) street(s);
	if (plan.lamps.length) out.push(el('street-lamps', 'lamps', 'the street lights', { cols: plan.lamps }));
	return out;
}

/** The elements with the road to the nearest older district inserted right after the first building (if any). */
export function withConnector(plan: TownPlan, elements: TownElement[], ctx: DecideCtx): TownElement[] {
	if (!ctx.olderBoxes.length) return elements;
	const c = plan.centre;
	const old = [...ctx.olderBoxes].sort((a, b) => Math.hypot((a.x0 + a.x1) / 2 - c.x, (a.z0 + a.z1) / 2 - c.z) - Math.hypot((b.x0 + b.x1) / 2 - c.x, (b.z0 + b.z1) / 2 - c.z))[0];
	const road = connectorPath(plan, old, ctx.terrain, ctx.styles.find((s) => s.name === plan.style) as CityStyle);
	ctx.log({ k: 'connector', t: ctx.clock(), to: old, cells: road?.length ?? null });
	if (road) elements.splice(elements.findIndex((e) => e.kind === 'building') + 1, 0, element('road-to-old', 'road', 'a road to the next district', { cols: road }));
	return elements;
}

/** A path to one of Noah's builds (the 'link' elements linkBuilds inserts): paving, and a lamp where it starts. */
export function linkOps(e: TownElement, s: TownStyle, ctx: { world: WorldView; own: Ownership }): Op[] {
	return [...pavingOps(ctx.world, ctx.own, e.cols!, (s as CityStyle).sidewalk ?? s.road, { trees: true }), ...lampOps(ctx.world, e.cols![0], s.post, s.light)];
}

/** How far from the city's box one of Noah's builds gets a path. */
export const LINK_RANGE = 40;

export const cityPlanner = (): Planner<TownPlan> => ({
	id: 'city',
	kidRules: 'lenient',
	lotLimits: (blasting) => (blasting ? BLAST_LIMITS : CITY_LIMITS),
	*search(ctx) {
		const r = yield* searchCity(ctx.terrain, { anchor: ctx.anchor, minR: ctx.minR, maxR: ctx.maxR, step: 10, style: ctx.style as CityStyle, rng: ctx.rng, blasting: ctx.blasting });
		return r.plan ? { candidate: r.plan } : { candidate: null, counts: r.counts, tried: r.tried };
	},
	async decide(plan, ctx) {
		return { plan, elements: withConnector(plan, cityElements(plan), ctx) };
	},
	ops(e, t, s, ctx) {
		if (e.kind === 'street') return avenueOps(ctx.world, ctx.own, segmentPaving(e.segment!, t.plan.grid!, s as CityStyle), t.plan.plazaY, s.foundation);
		if (e.kind === 'road') return roadOps(ctx.world, ctx.own, e.cols!, s.road);
		if (e.kind === 'link') return linkOps(e, s, ctx);
		return null;
	},
	extras: linkBuilds,
});

/**
 * Noah's builds near the city that have no path yet: a path from the nearest avenue to each, built next (inserted
 * at `at`). Builds with no route are remembered too, so they are not routed again.
 */
export function linkBuilds(t: Town, at: number, ctx: ExtrasCtx): void {
	const b = t.plan.box;
	const r = Math.max(b.x1 - b.x0, b.z1 - b.z0) / 2 + LINK_RANGE + 20;
	ctx.refreshBuilds(t.plan.centre, r);
	t.linked ??= [];
	const near = (k: KidBuild) => k.box.x1 >= b.x0 - LINK_RANGE && k.box.x0 <= b.x1 + LINK_RANGE && k.box.z1 >= b.z0 - LINK_RANGE && k.box.z0 <= b.z1 + LINK_RANGE;
	const ter = new Terrain({ world: ctx.world, own: ctx.own, spawn: ctx.spawn, kids: new KidMap(ctx.world, ctx.own, t.plan.centre, r), avoid: [], kidDist: ctx.kidDist });
	t.linkedBoxes ??= [];
	const overlaps = (a: Box, q: Box) => a.x0 <= q.x1 + 2 && a.x1 >= q.x0 - 2 && a.z0 <= q.z1 + 2 && a.z1 >= q.z0 - 2;
	const builds = ctx.kidBuilds();
	for (const k of builds) {
		// One path per build, even as he makes it bigger (its box grows, its key moves).
		if (t.linked.includes(k.key) || t.linkedBoxes.some((q) => overlaps(q, k.box)) || !near(k)) continue;
		t.linked.push(k.key);
		t.linkedBoxes.push({ x0: k.box.x0, x1: k.box.x1, z0: k.box.z0, z1: k.box.z1 });
		const path = linkPath(t.plan, k, builds.filter((x) => x !== k), ter);
		ctx.log({ k: 'kid-build', t: ctx.clock(), key: k.key, cells: k.cells, box: k.box, path: path?.length ?? null });
		if (!path) continue;
		t.elements.splice(at, 0, element(`link-${k.key}`, 'link', "a path to Noah's build", { cols: path }));
	}
	ctx.save();
}
