/**
 * The road planner (the Roads bot, `roads`): reads the geotags other bots left, picks the nearest open road end and
 * what it should join (another district's open end, else a door with no link), routes a road between them (road-router:
 * graded ground, tunnels, bridges), walks the plan in the world it will make, and lays it out as elements of at most 60
 * columns. After the build its `finish` walks the real road again; the link tag is written only if that passes
 * (road-tags.ts). It never edits: the engine does, with every rule of a build bot (kid cells and their 12 blocks, the
 * stop signal, water only for a bridge's pier cell, blasts for the tunnels).
 *
 * A plan is one road: its box is one cell (the start), so it walls nobody off; the engine reads kid cells and builds
 * around each element's own columns (`anchor: 'end'`). The route is kept whole in `plan.link.route`; an element only
 * names the columns `[i0, i1)` of it that it builds.
 */
import { blockId, isOpenRoadEnd } from 'minicraft-bot';
import type { GeoTag } from 'minicraft-bot';
import { groundTop } from '../../brain2/behaviours/site-search.js';
import { LIMITS } from '../../brain2/data/limits.data.js';
import type { WorldView } from '../../port.js';
import { ck, type Box } from '../engine/geometry.js';
import { gradedOps, type Op } from '../engine/ops.js';
import type { Backoff, Town, TownElement, TownPlan } from '../engine/state.js';
import { parseTagKey, READY_TIMEOUT_MS } from '../engine/tagging.js';
import { KidMap, Terrain, VILLAGE_LIMITS } from '../engine/terrain.js';
import { bridgeOps, chooseBridge } from '../library/bridges.js';
import { tunnelOps } from '../library/road-tunnel.js';
import type { RoadStyle } from '../library/styles.data.js';
import { element, type Planner, type SearchCtx } from './planner.js';
import { footprint, routeRoad, splitRun, WorldFacts, type Col, type Route, type Run } from './road-router.js';
import { verifyRoute } from './road-verify.js';

/** The longest road, in straight blocks between its two ends. */
export const REACH = 160;
/** An end this close to the world's edge (the seam is at x = 0 / 511) is never routed: the engine has no wrap support yet. */
export const SEAM_MARGIN = 24;
/** The ground the router sees beyond the box of the two ends. */
export const FACT_MARGIN = 24;
/** A run longer than this is built as several elements (kid and build protection are read around each). */
export const ELEMENT_MAX = 60;
/** At most this many ends are routed in one search (the cheapest first); each failure is remembered. */
export const TRIES = 3;
/** The columns are read this many between two looks at the clock. */
const WARM_STEP = 48;
const WORLD = 512;

/** An open road end or an unlinked door: where a road starts or lands. */
export interface Site {
	tag: GeoTag;
	/** `<tagger>/<key>`: the backoff key. */
	ref: string;
	/** `<tagger>:<town>`: two ends of one district are never joined. */
	district: string;
	kind: 'end' | 'door';
	/** The standing cell past the end (or outside the door): the route's first or last column. */
	at: Col;
	/** The road surface there: the block under that standing cell. */
	y: number;
}

export interface RoadCandidate { end: Site; target: Site; route: Route; half: number; elements: TownElement[] }

/** What an element of a road keeps in its `detail`: the columns `[i0, i1)` of the whole route it builds, the width, whether the road's last column is left out. */
export interface RoadDetail { i0: number; i1: number; half: number; skipLast: boolean }

const approachOf = (t: GeoTag): [number, number, number] | null => {
	const a = t.data.approach;
	return Array.isArray(a) && a.length === 3 && a.every((n) => Number.isInteger(n)) ? [a[0], a[1], a[2]] : null;
};

const districtOf = (t: GeoTag): string => `${t.tagger}:${String(t.data.town ?? parseTagKey(t.key)?.town ?? '')}`;

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

const dist = (a: Col, b: Col): number => Math.hypot(a.x - b.x, a.z - b.z);

/** The cost of a pair, for choosing: the straight distance, and a block of height counts twice. */
const costOf = (a: Site, b: Site): number => dist(a.at, b.at) + 2 * Math.abs(a.y - b.y);

const nearSeam = (c: Col): boolean => c.x < SEAM_MARGIN || c.x >= WORLD - SEAM_MARGIN || c.z < SEAM_MARGIN || c.z >= WORLD - SEAM_MARGIN;

function siteOf(world: WorldView, tag: GeoTag, kind: Site['kind']): Site | null {
	const a = approachOf(tag);
	if (!a) return null;
	const at = { x: a[0], z: a[2] };
	if (nearSeam(at)) return null;
	// A tag is a claim at the time it was written (docs/geotags.md): the road block of an end must still be there.
	const [bx, by, bz] = tag.box;
	if (kind === 'end' && (world.getBlock(bx, by, bz) === 0 || world.isLiquid(world.getBlock(bx, by, bz)))) return null;
	return { tag, ref: `${tag.tagger}/${tag.key}`, district: districtOf(tag), kind, at, y: a[1] - 1 };
}

/** Every open end and unlinked door worth routing, and the pairs of districts that already have a link. */
export function sitesOf(ctx: { world: WorldView; backoff: Backoff }): { ends: Site[]; doors: Site[]; joined: Set<string> } | null {
	const geo = ctx.world.geotags;
	if (!geo) return null;
	const view = { geotags: geo };
	const joined = new Set<string>();
	for (const l of geo.query({ type: 'link' })) {
		const d = l.data.districts;
		if (Array.isArray(d) && d.length === 2) joined.add(pairKey(String(d[0]), String(d[1])));
	}
	const ends = geo.query({ type: 'road-end' }).filter((e) => isOpenRoadEnd(view, e))
		.map((e) => siteOf(ctx.world, e, 'end')).filter((s): s is Site => !!s && !ctx.backoff.blocked(s.ref));
	const doors = geo.query({ type: 'door' }).filter((d) => geo.referencing(d.id).every((t) => t.type !== 'link'))
		.map((d) => siteOf(ctx.world, d, 'door')).filter((s): s is Site => !!s);
	return { ends, doors, joined };
}

/** The half-width of the road an end belongs to (its `road` tag, same producer and element), 1 or 2; a door has none. */
function halfOf(geo: NonNullable<WorldView['geotags']>, s: Site): number | null {
	if (s.kind === 'door') return null;
	const k = parseTagKey(s.tag.key);
	const road = k && geo.query({ type: 'road', tagger: s.tag.tagger, key: `${k.town}/${k.element}/road` })[0];
	const h = road ? Number(road.data.half) : NaN;
	return Number.isFinite(h) ? Math.min(2, Math.max(1, Math.round(h))) : 1;
}

/** Each end that may start a road (within `r` of `from`), with the target it prefers, cheapest pair first. */
export function pairsOf(sites: { ends: Site[]; doors: Site[]; joined: Set<string> }, from: Col, r: number, counts: Record<string, number> = {}): Array<{ end: Site; target: Site }> {
	const out: Array<{ end: Site; target: Site; cost: number }> = [];
	for (const end of sites.ends) {
		if (dist(from, end.at) > r) continue;
		const ok = (s: Site) => s.ref !== end.ref && s.district !== end.district && !sites.joined.has(pairKey(end.district, s.district)) && dist(end.at, s.at) <= REACH;
		const best = (list: Site[]) => list.filter(ok).sort((a, b) => costOf(end, a) - costOf(end, b))[0];
		// Another district's open end first; only without one, the nearest door nobody has linked.
		const target = best(sites.ends) ?? best(sites.doors);
		if (!target) {
			counts['no target'] = (counts['no target'] ?? 0) + 1;
			continue;
		}
		out.push({ end, target, cost: costOf(end, target) });
	}
	return out.sort((a, b) => a.cost - b.cost);
}

/**
 * The columns a road may not use, as the router's `isBlocked`: a kid's cell and the 13.5 blocks round it (over water too),
 * anything built (not natural ground: other districts' buildings, other bots' roads), the spawn, the world's edge.
 * Water and trees are for the road to cross or clear. Other districts are not 'avoided' by box: a road starts at their rim.
 * The ring is 13.5, 1.5 more than the kid rule's 12: the router asks about the road's footprint (`half` from its centre
 * line), but the engine checks each element's columns, which are the footprint and one more (`sectionCols`), at 12
 * (inclusive). At a bend an outer ring cell is sqrt(2) from the nearest footprint cell, so 13.5 (not 13) guarantees the
 * ring's 12. A* hugs the boundary, so a road planned at 12 would be one the engine abandons at its start.
 */
export function blockedBy(terrain: Terrain): (x: number, z: number) => boolean {
	const seen = new Map<string, boolean>();
	return (x, z) => {
		const k = ck(x, z);
		let v = seen.get(k);
		if (v === undefined) {
			if (x < 0 || x >= WORLD || z < 0 || z >= WORLD) v = true;
			else {
				const s = terrain.surface(x, z);
				v = terrain.top(x, z) < 1 || terrain.c.kids.near(x, z, (terrain.c.kidDist ?? LIMITS.SITE_KID_DIST) + 1.5) || (typeof s === 'string' && s !== 'liquid' && s !== 'tree');
			}
			seen.set(k, v);
		}
		return v;
	};
}

/** Reads the ground, the water and the rules of every column of a box, yielding every WARM_STEP of them so the engine's Slicer can give the event loop back. */
export function* warm(facts: WorldFacts, box: Box): Generator<void> {
	let n = 0;
	for (let x = box.x0; x <= box.x1; x++) {
		for (let z = box.z0; z <= box.z1; z++) {
			facts.top(x, z);
			facts.waterTop(x, z);
			facts.blocked(x, z);
			if (++n % WARM_STEP === 0) yield;
		}
	}
}

/** The world as it will be once `ops` are done (for the walk check of a plan): reads see the planned blocks, nothing is written. */
export function plannedWorld(world: WorldView, ops: readonly Op[]): WorldView {
	const cells = new Map<string, number>();
	for (const op of ops) cells.set(`${op.x},${op.y},${op.z}`, op.b === null ? 0 : (blockId(op.b) ?? 0));
	return {
		getBlock: (x, y, z) => cells.get(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`) ?? world.getBlock(x, y, z),
		blockName: (id) => world.blockName(id), isSolid: (id) => world.isSolid(id), isLiquid: (id) => world.isLiquid(id),
		groundY: (x, z, n) => world.groundY(x, z, n), raycast: (o, d, m) => world.raycast(o, d, m), generatedBlock: (x, y, z) => world.generatedBlock(x, y, z),
		isEdited: (x, y, z) => world.isEdited(x, y, z), editedCellsInChunk: (cx, cz) => world.editedCellsInChunk(cx, cz),
		get mustMine() {
			return world.mustMine;
		},
	};
}

/** Cuts a run into pieces of at most ELEMENT_MAX columns, evenly (an arch or a suspension bridge is one piece: its design spans the whole run). */
export function chunkRun(run: Run): Run[] {
	return run.kind === 'bridge' && (run.bridge === 'arch' || run.bridge === 'suspension') ? [run] : splitRun(run, ELEMENT_MAX);
}

/** Every column a run's edits may touch: its centre line and a ring of one more than the half-width. */
export function sectionCols(run: Run, half: number): Col[] {
	const seen = new Set<string>();
	const out: Col[] = [];
	for (const c of run.cols) {
		for (let dx = -half - 1; dx <= half + 1; dx++) for (let dz = -half - 1; dz <= half + 1; dz++) {
			const k = ck(c.x + dx, c.z + dz);
			if (seen.has(k)) continue;
			seen.add(k);
			out.push({ x: c.x + dx, z: c.z + dz });
		}
	}
	return out;
}

/**
 * A bridge run as P4's generators want it: its kind from the span (null: no bridge of that length: the route is not
 * built), `ground` the water's surface over water (the top of the terrain over a dry gap), `floor` the highest bed under
 * the cross-section (where the piers stand). The router fills `ground` with the bed and `floor` with a copy of it.
 */
export function fitBridge(run: Run, facts: Pick<WorldFacts, 'top' | 'waterTop'>, half: number): Run | null {
	const bridge = chooseBridge(run.cols.length);
	if (!bridge) return null;
	const last = run.cols[run.cols.length - 1], first = run.cols[0];
	const alongX = Math.abs(last.x - first.x) >= Math.abs(last.z - first.z);
	const floor = run.cols.map((c) => {
		let f = -1;
		for (let o = -half; o <= half; o++) f = Math.max(f, facts.top(alongX ? c.x : c.x + o, alongX ? c.z + o : c.z));
		return f;
	});
	const ground = run.cols.map((c, i) => facts.waterTop(c.x, c.z) ?? floor[i]);
	return { ...run, bridge, ground, floor };
}

const LABELS: Record<Run['kind'], string> = { ground: 'a stretch of road', tunnel: 'a tunnel', bridge: 'a bridge' };

/**
 * The elements of a route in build order. When the road lands on a door, the last column (the door's own path block,
 * already built) is not drawn again: it would be refused as not natural and leave the road with a skipped edit.
 */
export function roadElements(route: Route, half: number, landsOnDoor: boolean): TownElement[] {
	const out: TownElement[] = [];
	let i = 0;
	for (const run of route.runs) {
		for (const part of chunkRun(run)) {
			const i0 = i, i1 = i + part.cols.length;
			i = i1;
			const detail: RoadDetail = { i0, i1, half, skipLast: landsOnDoor && i1 === route.length };
			out.push(element(`r${out.length}-${part.kind}`, `road-${part.kind}`, LABELS[part.kind], { cols: sectionCols(part, half), nearKid: 'abandon', detail: { ...detail } }));
		}
	}
	return out;
}

/** The part `[i0, i1)` of a route (columns counted over the whole path) as one run: pieces never straddle two runs. */
function pieceOf(route: Route, i0: number, i1: number): Run | null {
	let off = 0;
	for (const r of route.runs) {
		if (i0 >= off && i0 < off + r.cols.length) {
			const a = i0 - off, b = i1 - off;
			return { ...r, cols: r.cols.slice(a, b), y: r.y.slice(a, b), ground: r.ground.slice(a, b), ...(r.floor ? { floor: r.floor.slice(a, b) } : {}) };
		}
		off += r.cols.length;
	}
	return null;
}

/**
 * The edits of a road element (null: not one of mine). A tunnel or a bridge the generators refuse (the world changed since
 * the plan) gives none: the walk check after the build fails the road, and nothing half-made is left standing.
 */
export function roadOps(e: TownElement, t: Pick<Town, 'plan'>, style: RoadStyle, world: WorldView): Op[] | null {
	const d = e.detail as Partial<RoadDetail> | undefined;
	const route = t.plan.link?.route as Route | undefined;
	if (!e.kind.startsWith('road-') || !route || d?.i0 === undefined || d.i1 === undefined || !d.half) return null;
	const { i0, i1, half, skipLast } = d as RoadDetail;
	if (e.kind === 'road-ground') {
		const cols = route.runs.flatMap((r) => r.cols), ys = route.runs.flatMap((r) => r.y);
		// The whole path's footprint, never one run's: a run's own squares would overlap the next run's.
		const squares = footprint(cols, half).filter((f) => f.i >= i0 && f.i < i1 && !(skipLast && f.i === cols.length - 1));
		return gradedOps(squares.map((f) => ({ x: f.x, z: f.z, g: groundTop(world, f.x, f.z), y: ys[f.i], edge: f.edge })), half, style, { trees: true });
	}
	const run = pieceOf(route, i0, i1);
	if (!run) return null;
	const ops = e.kind === 'road-tunnel' ? tunnelOps(run, half, style, world, route.runs) : run.bridge ? bridgeOps(run.bridge, run, half, style) : [];
	if (!Array.isArray(ops)) return [];
	if (run.kind !== 'bridge') return ops;
	// A pier or leg at a side lane stands on a bank higher than the water at the centre: the engine skips a place onto a solid
	// natural cell (and the element is then never "built whole"), so only the cells the room clears or that are not solid stay.
	const room = bridgeRoom(run, half);
	const cleared = new Set(room.map((o) => `${o.x},${o.y},${o.z}`));
	return [...room, ...ops.filter((o) => cleared.has(`${o.x},${o.y},${o.z}`) || !world.isSolid(world.getBlock(o.x, o.y, o.z)))];
}

/**
 * A bridge's room: its deck cell and the four above it across its width, cleared top down before anything is placed (a
 * tree's leaves over the water, a bank's lip). The generators only place; the engine skips a clear of air and judges the
 * rest as any clear (natural cells only).
 */
export function bridgeRoom(run: Run, half: number): Op[] {
	const out: Op[] = [];
	const alongX = run.cols.length < 2 || run.cols[1].x !== run.cols[0].x;
	run.cols.forEach((c, i) => {
		for (let o = -half; o <= half; o++) for (let y = run.y[i]; y <= run.y[i] + 4; y++) out.push({ x: alongX ? c.x : c.x + o, y, z: alongX ? c.z + o : c.z, b: null });
	});
	return out.sort((a, b) => b.y - a.y || a.x - b.x || a.z - b.z);
}

export function roadPlanner(): Planner<RoadCandidate> {
	/** The columns read for each pair's box, kept across the engine's radius retries and dropped at the next cycle. */
	let cache = new Map<string, WorldFacts>();
	let ready = false;

	return {
		id: 'roads',
		kidRules: 'strict',
		lotLimits: () => VILLAGE_LIMITS,

		async anchor(ctx) {
			cache = new Map();
			const geo = ctx.world.geotags;
			if (!geo) return null;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<false>((res) => {
				timer = setTimeout(() => res(false), READY_TIMEOUT_MS);
			});
			ready = await Promise.race([geo.ready.then(() => true as const), timeout]);
			clearTimeout(timer);
			const sites = ready ? sitesOf(ctx) : null;
			const near = sites?.ends.sort((a, b) => dist(ctx.from, a.at) - dist(ctx.from, b.at))[0];
			return near ? near.at : null;
		},

		*search(ctx) {
			const counts: Record<string, number> = {};
			const count = (k: string) => {
				counts[k] = (counts[k] ?? 0) + 1;
			};
			const sites = ready ? sitesOf(ctx) : null;
			if (!sites) {
				count(ctx.world.geotags ? 'tags not ready' : 'no geotags');
				return { candidate: null, counts, tried: 0 };
			}
			yield;
			const pairs = pairsOf(sites, ctx.anchor, ctx.maxR, counts);
			if (!pairs.length) count('no open end');
			let tried = 0;
			for (const { end, target } of pairs.slice(0, TRIES)) {
				tried++;
				const r = yield* attempt(ctx, end, target, cache);
				if (typeof r !== 'string') return { candidate: r };
				count(r);
				ctx.backoff.fail(end.ref);
			}
			return { candidate: null, counts, tried };
		},

		async decide(c, ctx) {
			const { end, target, route, half } = c;
			const start = route.runs[0].cols[0];
			const plan: TownPlan = {
				centre: start, plazaY: end.y, style: ctx.style.name, segments: [], buildings: [], lamps: [],
				box: { x0: start.x, x1: start.x + 1, z0: start.z, z1: start.z + 1 },
				link: {
					endId: end.tag.id, endKey: end.tag.key, endBy: end.tag.tagger, targetId: target.tag.id, targetKey: target.tag.key, targetBy: target.tag.tagger,
					endRef: end.ref, start: [end.at.x, end.y + 1, end.at.z], districts: [end.district, target.district], half, route,
				},
			};
			ctx.log({ k: 'road-plan', t: ctx.clock(), from: end.at, to: target.at, kind: target.kind, length: route.length, runs: route.runs.map((r) => [r.kind, r.cols.length]), elements: c.elements.length });
			return { plan, elements: c.elements };
		},

		ops(e, t, style, ctx) {
			const made = roadOps(e, t, style as RoadStyle, ctx.world);
			// A tunnel or a bridge the generators refuse now (the world changed since the plan) cannot be built, so the road cannot be finished: the elements after it are not started (they would only add debris that a later route must detour round).
			if (made && !made.length && e.kind !== 'road-ground') {
				for (const o of t.elements ?? []) {
					if (o === e || o.status !== 'todo') continue;
					o.status = 'abandoned';
					o.why = 'the road cannot be finished';
				}
			}
			return made;
		},

		finish(t, ctx) {
			const l = t.plan.link;
			if (!l || l.verified !== undefined) return;
			const bad = t.elements.filter((e) => e.status !== 'done' || e.skipped > 0);
			let why: string | null = bad.length ? `${bad.map((e) => e.id).join(', ')} not built whole` : null;
			if (!why) {
				const v = verifyRoute(ctx.world, l.route as Route, l.half ?? 1);
				if (!v.ok) why = `${v.why} at ${v.at.x},${v.at.z}`;
			}
			l.verified = why === null;
			if (why) l.why = why;
			if (l.endRef) {
				// A road with a block placed or cleared is not tried again: its debris is not natural, so a second route detours round it and builds a mostly parallel road.
				if (why) ctx.backoff.fail(l.endRef, t.elements.some((e) => e.placed + e.cleared > 0));
				else ctx.backoff.clear(l.endRef);
			}
			ctx.log({ k: 'road-verified', t: ctx.clock(), ok: why === null, why });
			ctx.save();
		},
	};
}

/** Routes one pair: a candidate, or the reason it cannot be built (a key of the search's counts). */
function* attempt(ctx: SearchCtx, end: Site, target: Site, cache: Map<string, WorldFacts>): Generator<void, RoadCandidate | string> {
	const geo = ctx.world.geotags!;
	const hs = [halfOf(geo, end), halfOf(geo, target)].filter((h): h is number => h !== null);
	const half = Math.min(...hs, 2);
	const box: Box = {
		x0: Math.min(end.at.x, target.at.x) - FACT_MARGIN, x1: Math.max(end.at.x, target.at.x) + FACT_MARGIN,
		z0: Math.min(end.at.z, target.at.z) - FACT_MARGIN, z1: Math.max(end.at.z, target.at.z) + FACT_MARGIN,
	};
	if (box.x0 < 0 || box.z0 < 0 || box.x1 >= WORLD || box.z1 >= WORLD) return 'edge';
	const key = `${box.x0},${box.x1},${box.z0},${box.z1}`;
	let f = cache.get(key);
	if (!f) {
		const kids = new KidMap(ctx.world, ctx.own, { x: Math.round((box.x0 + box.x1) / 2), z: Math.round((box.z0 + box.z1) / 2) }, Math.ceil(Math.hypot(box.x1 - box.x0, box.z1 - box.z0) / 2) + 12);
		const terrain = new Terrain({ world: ctx.world, own: ctx.own, spawn: ctx.spawn, kids, avoid: [], kidDist: ctx.terrain.c.kidDist });
		f = new WorldFacts(ctx.world, blockedBy(terrain));
		cache.set(key, f);
	}
	yield* warm(f, box);
	const found = routeRoad(f, { ...end.at, y: end.y }, { ...target.at, y: target.y }, half);
	if ('err' in found) return found.err;
	// The planner's part of a bridge run: its architecture by span (none for that length: not built), the frame its piers need.
	const runs: Run[] = [];
	for (const run of found.runs) {
		const r = run.kind === 'bridge' ? fitBridge(run, f, half) : run;
		if (!r) return 'bridge span';
		runs.push(r);
	}
	const route: Route = { runs, length: found.length };
	const style = ctx.style as RoadStyle;
	const elements = roadElements(route, half, target.kind === 'door');
	yield;
	// What the plan will do, walked in the world as it will be: a plan that cannot be walked is not built.
	const t = { plan: { link: { route } } } as unknown as Town;
	const ops: Op[] = [];
	for (const e of elements) {
		// The same edits the engine will ask for (a bridge's room included), from the same function.
		const made = roadOps(e, t, style, ctx.world);
		// A tunnel or a bridge the generators refuse gives no edits (a built one always has some): the pair is not built.
		if (!made || (!made.length && e.kind !== 'road-ground')) return e.kind.slice('road-'.length);
		ops.push(...made);
		yield;
	}
	const v = verifyRoute(plannedWorld(ctx.world, ops), route, half);
	if (!v.ok) return `plan: ${v.why}`;
	return { end, target, route, half, elements };
}
