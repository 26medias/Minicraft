/**
 * The Smart City planner (the Smart City bot, `smartcity`): the City bot's grid of avenues and blocks, but Jev makes
 * the choices: **where** (which of up to 3 sites that pass every rule), **the look** (the district's style), **what**
 * (each block's building, among the library's city buildings for that ring that fit the lot) and **when** (which of the
 * next buildings goes up next). Every option is safe before it is offered; every question has the rules' answer as its
 * fallback, so with Jev down the bot still builds (its own rules plan, not the City bot's).
 *
 * Its rng is never shared between choices: each building's seed is a hash of its site and block, so a different
 * answer to one question never changes the options of another.
 */
import { LIBRARY, def, type BuildingDef } from '../library/registry.js';
import type { CityStyle } from '../library/styles.data.js';
import type { Box, Col } from '../engine/geometry.js';
import type { PlacedBuilding, Town, TownElement, TownPlan } from '../engine/state.js';
import { lotProblem } from '../engine/terrain.js';
import type { Choice } from '../selectors/selector.js';
import {
	BLAST_AVENUE_CUT, BLAST_LIMITS, AVENUE_CUT, CITY_LIMITS, CITY_ROAD_HALF, cityElements, cityLevel, cityPlanner, citySegments, inCrossing,
	LAMP_SPOTS, MIN_CITY_BUILDINGS, placeInBlock, segmentCells, span, withConnector, type CityGrid,
} from './city.js';
import type { DecideCtx, OrderCtx, Planner, SearchCtx } from './planner.js';

/** Up to this many sites are found for Jev to choose from. */
export const MAX_SITES = 3;

/** The three rings of a district, from the middle out, and the library tags whose buildings belong in each. */
export const RINGS: ReadonlyArray<{ name: string; tags: readonly string[] }> = [
	{ name: 'in the middle', tags: ['tall'] },
	{ name: 'around the middle', tags: ['civic', 'commercial', 'work'] },
	{ name: 'at the edge', tags: ['home', 'park', 'outskirts'] },
];

/** The city buildings of a ring, in library order (a building added to the library with a ring's tag shows up here). */
export const ringPool = (ring: number): BuildingDef[] =>
	LIBRARY.filter((d) => d.family === 'city' && d.tags.some((t) => RINGS[ring].tags.includes(t)) && (ring === 0 || !d.tags.includes('tall')));

/** A 31-bit hash of the parts: the seed of one building on one block of one site. */
export function seedOf(...parts: Array<string | number>): number {
	let h = 2166136261;
	for (const ch of parts.join('|')) {
		h ^= ch.charCodeAt(0);
		h = Math.imul(h, 16777619);
	}
	return (h >>> 0) % 2 ** 31;
}

interface BlockOptions { bi: number; bj: number; ring: number; fits: PlacedBuilding[] }
interface Site { g: CityGrid; level: number; centre: Col; blocks: BlockOptions[] }
export interface SmartCandidate { sites: Site[] }

/** The blocks of an n × n grid, middle out (ties: block order), each with its ring. */
function rings(n: number): Array<{ bi: number; bj: number; ring: number }> {
	const mid = (n - 1) / 2;
	const all: Array<{ bi: number; bj: number; d: number }> = [];
	for (let bi = 0; bi < n; bi++) for (let bj = 0; bj < n; bj++) all.push({ bi, bj, d: Math.hypot(bi - mid, bj - mid) });
	all.sort((a, b) => a.d - b.d || a.bi - b.bi || a.bj - b.bj);
	const inner = Math.max(1, Math.round(all.length * 0.2)), middle = Math.max(inner + 1, Math.round(all.length * 0.6));
	return all.map((b, i) => ({ bi: b.bi, bj: b.bj, ring: i < inner ? 0 : i < middle ? 1 : 2 }));
}

function* search(ctx: SearchCtx): Generator<void, { candidate: SmartCandidate } | { candidate: null; counts: Record<string, number>; tried: number }> {
	const t = ctx.terrain;
	const limits = ctx.blasting ? BLAST_LIMITS : CITY_LIMITS;
	const counts: Record<string, number> = {};
	const centres: Col[] = [];
	for (let dx = -ctx.maxR; dx <= ctx.maxR; dx += 10) for (let dz = -ctx.maxR; dz <= ctx.maxR; dz += 10) {
		const r = Math.hypot(dx, dz);
		if (r >= ctx.minR && r <= ctx.maxR) centres.push({ x: Math.round(ctx.anchor.x + dx), z: Math.round(ctx.anchor.z + dz) });
	}
	centres.sort((a, b) => Math.hypot(a.x - ctx.anchor.x, a.z - ctx.anchor.z) - Math.hypot(b.x - ctx.anchor.x, b.z - ctx.anchor.z));
	const sites: Site[] = [];
	const taken: Box[] = [];
	let tried = 0;
	for (const n of [4, 3, 2]) {
		for (const c of centres) {
			if (sites.length >= MAX_SITES) break;
			tried++;
			const g: CityGrid = { x0: c.x - Math.floor(span(n) / 2), z0: c.z - Math.floor(span(n) / 2), n };
			const S = span(n);
			const box: Box = { x0: g.x0, x1: g.x0 + S - 1, z0: g.z0, z1: g.z0 + S - 1 };
			// Sites offered side by side must not overlap.
			if (taken.some((b) => b.x0 <= box.x1 && b.x1 >= box.x0 && b.z0 <= box.z1 && b.z1 >= box.z0)) continue;
			const level = cityLevel(t, g, ctx.blasting ? BLAST_AVENUE_CUT : AVENUE_CUT);
			yield;
			if (typeof level === 'string') {
				counts[level] = (counts[level] ?? 0) + 1;
				continue;
			}
			const roads = new Set(citySegments(g).flatMap(segmentCells).map((q) => `${q.x},${q.z}`));
			const blocks: BlockOptions[] = [];
			for (const b of rings(n)) {
				const fits: PlacedBuilding[] = [];
				for (const d of ringPool(b.ring)) {
					const seed = seedOf(g.x0, g.z0, n, b.bi, b.bj, d.kind);
					const pl = placeInBlock(g, b.bi, b.bj, d.kind, seed, ctx.style as CityStyle, level);
					if (!lotProblem(t, d.generate(ctx.style, seed), pl, roads, limits)) fits.push(pl);
				}
				blocks.push({ ...b, fits });
				yield;
			}
			if (blocks.filter((b) => b.fits.some((f) => !def(f.kind).once)).length < MIN_CITY_BUILDINGS) {
				counts['few lots'] = (counts['few lots'] ?? 0) + 1;
				continue;
			}
			sites.push({ g, level, centre: c, blocks });
			taken.push(box);
		}
	}
	return sites.length ? { candidate: { sites } } : { candidate: null, counts, tried };
}

/** "has a supertall, a hospital; no school, no park": what the city has and still lacks (the state for a question). */
export function cityState(hasAll: readonly string[]): string {
	// Kinds no longer in the library (renamed or removed since they were saved) are left out, never fatal.
	const has = hasAll.filter((k) => LIBRARY.some((d) => d.kind === k));
	const names = (ks: readonly string[]) => [...new Set(ks)].map((k) => def(k).name.replace(/^(a|an|the) /, '')).join(', ');
	const lacks = ['school', 'hospital', 'park', 'fire_station', 'stadium', 'city_hall', 'mall'].filter((k) => !has.includes(k));
	return `The city has ${has.length ? names(has) : 'nothing yet'}.${lacks.length ? ` It has no ${names(lacks.slice(0, 4))}.` : ''}`;
}

async function decide(c: SmartCandidate, ctx: DecideCtx): Promise<{ plan: TownPlan; elements: TownElement[] }> {
	const sel = ctx.selector;
	const noah = (s: Site) => Math.round(Math.hypot(s.centre.x - ctx.anchor.x, s.centre.z - ctx.anchor.z));
	// Where.
	const site = c.sites.length === 1 ? c.sites[0] : await sel.choose('site',
		'Choosing where to build the next city district. Each place below is safe and flat enough.',
		'Where should the new district go?',
		c.sites.map((s): Choice<Site> => ({ label: `${s.g.n}x${s.g.n} blocks, ${s.blocks.filter((b) => b.fits.length).length} lots, ${noah(s)} blocks from here`, value: s })), 0);
	// The look.
	const styles = ctx.styles as readonly CityStyle[];
	const style = ctx.stopped() ? (ctx.style as CityStyle) : await sel.choose('style',
		`A new city district. ${cityState(ctx.pastKinds)}`,
		'Which look should the new district have?',
		styles.map((s): Choice<CityStyle> => ({ label: `${s.name}: ${s.concrete[0].replace(/_/g, ' ')} and ${s.glass[0].replace(/_/g, ' ')}`, value: s })),
		Math.max(0, styles.findIndex((s) => s.name === ctx.style.name)));
	// What, block by block from the middle out.
	// The least-built kinds come first, so every library building gets offered (only the first 3 are).
	const built = new Map<string, number>();
	for (const k of ctx.pastKinds) built.set(k, (built.get(k) ?? 0) + 1);
	const buildings: PlacedBuilding[] = [];
	for (const b of site.blocks) {
		const allowed = b.fits.filter((f) => !(def(f.kind).once && built.has(f.kind)))
			.sort((x, y) => (built.get(x.kind) ?? 0) - (built.get(y.kind) ?? 0));
		if (!allowed.length) continue;
		const pick = ctx.stopped() || allowed.length === 1 ? allowed[0] : await sel.choose('building',
			`A block ${RINGS[b.ring].name} of the district. ${cityState([...built.keys()])}`,
			'Which building should go on this block?',
			allowed.slice(0, 3).map((f): Choice<PlacedBuilding> => ({ label: def(f.kind).describe, value: f })), 0);
		buildings.push(pick);
		built.set(pick.kind, (built.get(pick.kind) ?? 0) + 1);
	}
	const g = site.g;
	const segs = citySegments(g);
	const lamps: Col[] = [];
	for (const s of segs) {
		if (s.dir.x === 0) continue;
		for (const k of LAMP_SPOTS) for (const o of [-CITY_ROAD_HALF, CITY_ROAD_HALF]) {
			if (k >= s.len) continue;
			if (!inCrossing(g, s.start.x + k, s.start.z + o)) lamps.push({ x: s.start.x + k, z: s.start.z + o });
		}
	}
	const S = span(g.n);
	const plan: TownPlan = {
		centre: site.centre, plazaY: site.level, style: style.name, segments: segs, buildings, lamps,
		box: { x0: g.x0, x1: g.x0 + S - 1, z0: g.z0, z1: g.z0 + S - 1 }, grid: g,
	};
	ctx.log({ k: 'smart-plan', t: ctx.clock(), site: site.centre, n: g.n, style: style.name, buildings: buildings.map((b) => b.kind) });
	return { plan, elements: withConnector(plan, cityElements(plan), ctx) };
}

/**
 * When: before a building starts, which of the next (up to 3) buildings goes up first. The chosen one moves to `at`
 * with its unbuilt avenue pieces just before it, so no building ever stands on a road not yet laid.
 */
async function order(t: Town, at: number, ctx: OrderCtx): Promise<void> {
	const next = t.elements.slice(at).filter((e) => e.kind === 'building' && e.status === 'todo').slice(0, 3);
	if (next.length < 2) return;
	const where = (e: TownElement) => {
		const b = e.building!.box;
		return ctx.kid ? `${Math.round(Math.hypot((b.x0 + b.x1) / 2 - ctx.kid.x, (b.z0 + b.z1) / 2 - ctx.kid.z))} blocks from Noah` : '';
	};
	const done = t.elements.filter((e) => e.kind === 'building' && e.status === 'done').map((e) => e.building!.kind);
	const pick = await ctx.selector.choose('order',
		`Building the city. ${done.length ? `Done: ${[...new Set(done)].map((k) => def(k).name).join(', ')}.` : 'Nothing built yet.'}`,
		'Which building should go up next?',
		next.map((e): Choice<TownElement> => ({ label: `${def(e.building!.kind).describe}${where(e) ? `, ${where(e)}` : ''}`, value: e })), 0);
	if (pick === t.elements[at]) return;
	const streets = (pick.building!.streets ?? []).map((id) => t.elements.findIndex((e) => e.id === `street-${id}` && e.status === 'todo')).filter((i) => i > at);
	const moving = [...streets.map((i) => t.elements[i]), pick];
	t.elements = t.elements.filter((e) => !moving.includes(e));
	t.elements.splice(at, 0, ...moving);
	ctx.log({ k: 'reorder', id: pick.id, streets: streets.length });
	ctx.save();
}

export const smartCityPlanner = (): Planner<SmartCandidate> => {
	const city = cityPlanner();
	return {
		id: 'smart-city',
		kidRules: 'lenient',
		lotLimits: city.lotLimits,
		search,
		decide,
		ops: city.ops,
		extras: city.extras,
		order,
	};
};
