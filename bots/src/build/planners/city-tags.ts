/**
 * The City planner's geotags (docs/geotags.md, spec §3.8): for every avenue piece, crossing, road end and building door
 * of a finished element, one invisible tag. Pure: the same district state always gives the same list, so a restart
 * re-asserts exactly what it asserted before. Used by the City and Smart City bots (`withCityTags`).
 *
 * What an element owns (an element is `done` only when it was built whole: never an abandoned or partly skipped one):
 * - `street-h<i>-<j>`: its `road`; the crossings its cells cover (`x<a>`); the road ends at the grid's rim that its
 *   cells reach (`end-w`, `end-e`, and for the first and last row the north and south ends of the vertical avenues
 *   that cross it: `end-n<a>`, `end-s<a>`). The vertical pieces `street-v<i>-<j>` own only their `road`: the crossings
 *   are paved by the horizontal pieces, so that is who owns them.
 * - `b<n>-<kind>`: its `door`, when the blueprint has one.
 * A grid of n × n blocks has 2n(n+1) roads, (n+1)² crossings, 4(n+1) road ends and at most n² doors: 101 at n = 4.
 * Heights: a road, crossing or road-end box is the road block (`plazaY`); an `approach` cell is the cell a walker stands
 * on, one above it (`plazaY + 1` for a road end, `floorY + 1` for a door), so the two kinds agree on y.
 */
import { boxOf, wrapX } from 'minicraft-bot';
import type { GeoBox } from 'minicraft-bot';
import { toWorld, type Col, type Dir } from '../engine/geometry.js';
import type { PlacedBuilding, Segment, Town, TownElement } from '../engine/state.js';
import { CLOSE_RADIUS, tagKey } from '../engine/tagging.js';
import { CITY_ROAD_HALF, PITCH, span, type CityGrid } from './city.js';
import type { Planner, PlannerTags, WantedTag } from './planner.js';

type Compass = 'n' | 's' | 'e' | 'w';

/** The compass letter of a direction: north is −z (the planners' convention). */
export const compass = (d: Dir): Compass => (d.z < 0 ? 'n' : d.z > 0 ? 's' : d.x > 0 ? 'e' : 'w');

const WORLD = 512;
const TOP = 255;

/** The tight box of cells (canonical x, so one across the seam is a seam box), or null when it would be no valid box. */
export function boxFor(cells: ReadonlyArray<readonly [number, number, number]>): GeoBox | null {
	if (cells.some(([, y, z]) => y < 0 || y > TOP || z < 0 || z >= WORLD)) return null;
	try {
		return boxOf(cells.map(([x, y, z]) => [wrapX(x), y, z]));
	} catch {
		return null;
	}
}

export const point = (x: number, y: number, z: number): [number, number, number] => [wrapX(x), y, z];

/** The road end a grid has at its rim. `owner` is the element whose cells reach it; `cell` is the road's last cell. */
interface RimEnd { owner: string; role: string; cell: Col; approach: Col; dir: Compass; segment: string }

/** Every road end of the grid, built or not (the order is fixed: west, east, then north and south by column). */
export function rimEnds(g: CityGrid): RimEnd[] {
	const n = g.n, S = span(n), h = CITY_ROAD_HALF;
	const out: RimEnd[] = [];
	for (let i = 0; i <= n; i++) {
		const z = g.z0 + i * PITCH + h;
		out.push({ owner: `street-h${i}-0`, role: 'end-w', cell: { x: g.x0, z }, approach: { x: g.x0 - 1, z }, dir: 'w', segment: `h${i}-0` });
		out.push({ owner: `street-h${i}-${n - 1}`, role: 'end-e', cell: { x: g.x0 + S - 1, z }, approach: { x: g.x0 + S, z }, dir: 'e', segment: `h${i}-${n - 1}` });
	}
	for (let a = 0; a <= n; a++) {
		const x = g.x0 + a * PITCH + h;
		// The crossing of vertical avenue a with the first (last) horizontal one is paved by that row's piece j = min(a, n − 1).
		out.push({ owner: `street-h0-${Math.min(a, n - 1)}`, role: `end-n${a}`, cell: { x, z: g.z0 }, approach: { x, z: g.z0 - 1 }, dir: 'n', segment: `v${a}-0` });
		out.push({ owner: `street-h${n}-${Math.min(a, n - 1)}`, role: `end-s${a}`, cell: { x, z: g.z0 + S - 1 }, approach: { x, z: g.z0 + S }, dir: 's', segment: `v${a}-${n - 1}` });
	}
	return out;
}

export const finished = (e: TownElement) => e.status === 'done' && e.skipped === 0;

const SEGMENT = /^street-([hv])(\d+)-(\d+)$/;

/** The key of the end the district's own road closes: the grid's end nearest to where the road starts (within CLOSE_RADIUS), else null. */
function closedEnd(t: Town, g: CityGrid): string | null {
	const c = t.elements.find((e) => e.id === 'road-to-old' && finished(e));
	const from = c?.cols?.[0];
	if (!from) return null;
	let best: RimEnd | null = null, bestD = Infinity;
	for (const e of rimEnds(g)) {
		const d = Math.hypot(e.approach.x - from.x, e.approach.z - from.z);
		if (d <= CLOSE_RADIUS && d < bestD) {
			best = e;
			bestD = d;
		}
	}
	return best ? tagKey(t.id, best.owner, best.role) : null;
}

export function roadTag(t: Town, e: TownElement, s: Segment): WantedTag | null {
	const h = s.half ?? CITY_ROAD_HALF;
	const p = { x: -s.dir.z, z: s.dir.x };
	const y = t.plan.plazaY;
	const corners = [0, s.len - 1].flatMap((k) => [-h, h].map((o) => point(s.start.x + s.dir.x * k + p.x * o, y, s.start.z + s.dir.z * k + p.z * o)));
	const box = boxFor(corners);
	return box ? { type: 'road', key: tagKey(t.id, e.id, 'road'), box, data: { segment: s.id, dir: compass(s.dir), half: h, town: t.id } } : null;
}

function crossingTag(t: Town, g: CityGrid, e: TownElement, a: number, b: number): WantedTag | null {
	const x = g.x0 + a * PITCH, z = g.z0 + b * PITCH, y = t.plan.plazaY, w = 2 * CITY_ROAD_HALF;
	const box = boxFor([point(x, y, z), point(x + w, y, z + w)]);
	const segments: string[] = [];
	if (a >= 1) segments.push(`h${b}-${a - 1}`);
	if (a < g.n) segments.push(`h${b}-${a}`);
	if (b >= 1) segments.push(`v${a}-${b - 1}`);
	if (b < g.n) segments.push(`v${a}-${b}`);
	return box ? { type: 'intersection', key: tagKey(t.id, e.id, `x${a}`), box, data: { segments, town: t.id } } : null;
}

function endTag(t: Town, e: TownElement, end: RimEnd, closed: string | null): WantedTag | null {
	const y = t.plan.plazaY;
	if (end.approach.z < 0 || end.approach.z >= WORLD) return null; // the world's edge: nothing could continue there
	const box = boxFor([point(end.cell.x, y, end.cell.z)]);
	const key = tagKey(t.id, e.id, end.role);
	// The box is the road block (y = plazaY); `approach` is the cell a walker stands on past the end (plazaY + 1), the same convention as a door's.
	return box ? { type: 'road-end', key, box, data: { segment: end.segment, dir: end.dir, approach: [wrapX(end.approach.x), y + 1, end.approach.z], open: key !== closed, town: t.id } } : null;
}

export function doorTag(t: Town, e: TownElement, b: PlacedBuilding, doorX: number): WantedTag | null {
	const w = toWorld(b, doorX, 0), a = toWorld(b, doorX, -1), y = b.floorY + 1;
	const box = boxFor([point(w.x, y, w.z), point(w.x, y + 1, w.z)]);
	return box ? { type: 'door', key: tagKey(t.id, e.id, 'door'), box, data: { facing: compass(b.front), approach: [wrapX(a.x), y, a.z], building: e.id, kind: b.kind, town: t.id } } : null;
}

/** The tags of every finished element of a city district (none for a district without a grid). */
export function cityTags(t: Town, doorX: (b: PlacedBuilding) => number | null): WantedTag[] {
	const g = t.plan.grid;
	if (!g) return [];
	const closed = closedEnd(t, g);
	const ends = rimEnds(g);
	const out: WantedTag[] = [];
	const add = (w: WantedTag | null) => {
		if (w) out.push(w);
	};
	for (const e of t.elements) {
		if (!finished(e)) continue;
		if (e.kind === 'building' && e.building) {
			const dx = doorX(e.building);
			if (dx !== null) add(doorTag(t, e, e.building, dx));
			continue;
		}
		const m = e.kind === 'street' && e.segment ? SEGMENT.exec(e.id) : null;
		if (!m || !e.segment) continue;
		add(roadTag(t, e, e.segment));
		if (m[1] === 'h') {
			const i = Number(m[2]), j = Number(m[3]);
			// This piece paves the crossings at columns j and (the last piece) n.
			for (const a of j === g.n - 1 ? [j, g.n] : [j]) add(crossingTag(t, g, e, a, i));
		}
		for (const end of ends) if (end.owner === e.id) add(endTag(t, e, end, closed));
	}
	return out;
}

/** Where the district's road to an older district lands on it: the road's cell farthest from where it starts (once it is built). */
export function joinedAt(t: Town): Col | null {
	const c = t.elements.find((e) => e.id === 'road-to-old' && finished(e));
	const cols = c?.cols;
	if (!cols?.length) return null;
	const from = cols[0];
	return cols.reduce((far, q) => (Math.hypot(q.x - from.x, q.z - from.z) > Math.hypot(far.x - from.x, far.z - from.z) ? q : far), from);
}

export const CITY_TAGS: PlannerTags = { types: ['road', 'intersection', 'road-end', 'door'], wanted: cityTags, joinedAt };

/** The planner with the city's geotags (kept out of city.ts so the planner and its tags stay apart). */
export const withCityTags = <C>(p: Planner<C>): Planner<C> => ({ ...p, tags: CITY_TAGS });
