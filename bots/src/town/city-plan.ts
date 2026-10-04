/**
 * The city planner (pure given a world view): a grid of avenues 5 wide (a sidewalk each side, asphalt, a dashed
 * centre line) around square blocks of 19, one building per block: skyscrapers in the middle, office towers and
 * apartment buildings around them, parks and mansions at the corners. The avenues follow the ground (at most 1 up or
 * down per step, at most 1 across); each building's floor is the avenue's height at its door, with a foundation or a
 * cut (deeper than a village's). Trees in the way of an avenue or a lot are taken down whole. Same rules otherwise
 * as the village planner: only natural cells cleared, nothing within 12 of a kid's cell, never on water.
 */
import type { Ownership } from '../brain2/ownership.js';
import { LIMITS } from '../brain2/data/limits.data.js';
import { groundTop } from '../brain2/behaviours/site-search.js';
import type { WorldView } from '../port.js';
import { anyBlueprint, type CityKind } from './city-blueprints.js';
import { lotProblem, pavingOps, treeCells, worldBox, type Box, type Col, type LotLimits, type Op, type PlacedBuilding, type Segment, type Terrain, type TownPlan } from './plan.js';
import type { CityStyle } from './styles.data.js';
import { planPath } from '../village/plan.js';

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

const ck = (x: number, z: number) => `${x},${z}`;
const span = (n: number) => n * PITCH + 2 * CITY_ROAD_HALF + 1;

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
function inCrossing(g: CityGrid, x: number, z: number): boolean {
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
	const ys: number[] = [];
	const cells = citySegments(g).flatMap(segmentCells);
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
			if (y - v > AVENUE_FILL) return 'avenue: too low';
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

/** The y of the highest liquid (or ice) cell in a column of water, or null when its top is not water. */
export function waterTop(world: WorldView, x: number, z: number): number | null {
	for (let y = 255; y > 0; y--) {
		const v = world.getBlock(x, y, z);
		if (v === 0) continue;
		const n = world.blockName(v);
		return world.isLiquid(v) || n === 'ice' || n === 'packed_ice' || n === 'blue_ice' ? y : null;
	}
	return null;
}

/** The interior box of block (bi, bj). */
export const blockBox = (g: CityGrid, bi: number, bj: number): Box => {
	const x0 = g.x0 + bi * PITCH + 2 * CITY_ROAD_HALF + 1, z0 = g.z0 + bj * PITCH + 2 * CITY_ROAD_HALF + 1;
	return { x0, x1: x0 + BLOCK - 1, z0, z1: z0 + BLOCK - 1 };
};

/** A building in block (bi, bj), centred across, its front 2 in from the avenue it faces (north or south). */
export function placeInBlock(g: CityGrid, bi: number, bj: number, kind: CityKind, seed: number, st: CityStyle, y: number): PlacedBuilding {
	const bp = anyBlueprint(kind, st, seed);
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
export const ONE_PER_CITY: readonly CityKind[] = ['supertall', 'city_hall', 'hospital', 'stadium', 'fire_station', 'school', 'mall'];

/**
 * What each block would like, by its distance from the middle: the tallest towers in the middle third, offices, shops
 * and the civic buildings around them, homes, parks, the stadium and the fire station on the outside (each pool in a
 * random order, landmarks at most once). A smaller kind is tried when the first does not fit the ground.
 */
export function cityWishes(n: number, rng: () => number): Array<{ bi: number; bj: number; kinds: CityKind[] }> {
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
	const pools: CityKind[][] = [
		['supertall', ...shuffle<CityKind>(['skyscraper', 'round_tower', 'skyscraper', 'hotel', 'round_tower'])],
		shuffle<CityKind>(['city_hall', 'office', 'hospital', 'mall', 'hotel', 'office', 'school', 'apartment', 'skyscraper']),
		shuffle<CityKind>(['park', 'apartment', 'stadium', 'mansion', 'fire_station', 'apartment', 'park', 'mansion', 'school', 'apartment']),
	];
	const used = new Set<CityKind>();
	const take = (tier: number): CityKind => {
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
		const rest = (['office', 'apartment', 'mansion', 'park'] as CityKind[]).filter((k) => k !== first);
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
					if (lotProblem(t, anyBlueprint(kind, q.style, pl.seed), pl, taken, q.blasting ? BLAST_LIMITS : CITY_LIMITS)) continue;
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
