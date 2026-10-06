/**
 * The estate planner's geotags (docs/geotags.md, spec §4): for the boulevard of a Mansion or Roman district, one `road`
 * tag per finished piece, one `road-end` tag for each open end of the whole boulevard, and one `door` tag per finished
 * building. Pure, like the city's (`city-tags.ts`, whose box and road/door builders it reuses): the same district state
 * always gives the same list, so a restart re-asserts exactly what it asserted before.
 *
 * What an element owns (an element is `done` only when it was built whole: never an abandoned or partly skipped one):
 * - `street-m<i>`: its `road`; the boulevard's start end (`end-start`, on the piece that holds the boulevard's first
 *   cell) and its far end (`end-end`, on the piece that holds the last cell). A one-piece boulevard owns both.
 * - `b<n>-<kind>`: its `door`, when the blueprint has one.
 * Both ends are always `open: true`: the road to an older district (`road-to-old`) starts at the district's box rim, not
 * at a boulevard end, so nothing here closes an end (`joinedAt` is null and the tagger never closes an older end for us).
 * Heights are the city's: a road-end box is the road block (`plazaY`), its `approach` the standing cell one above it,
 * the cell just past the boulevard's end on its centre line; a door's `approach` is `floorY + 1`.
 */
import { wrapX } from 'minicraft-bot';
import type { Col, Dir } from '../engine/geometry.js';
import type { PlacedBuilding, Segment, Town, TownElement } from '../engine/state.js';
import { tagKey } from '../engine/tagging.js';
import { boxFor, compass, doorTag, finished, point, roadTag } from './city-tags.js';
import type { Planner, PlannerTags, WantedTag } from './planner.js';

const WORLD = 512;
const PIECE = /^street-m\d+$/;

/** The open end of boulevard piece `s`: its first cell (`start`, outward = against the piece's direction) or its last. */
function endTag(t: Town, e: TownElement, s: Segment, which: 'start' | 'end'): WantedTag | null {
	const out: Dir = which === 'start' ? { x: -s.dir.x, z: -s.dir.z } : s.dir;
	const k = which === 'start' ? 0 : s.len - 1;
	const cell: Col = { x: s.start.x + s.dir.x * k, z: s.start.z + s.dir.z * k };
	const approach: Col = { x: cell.x + out.x, z: cell.z + out.z };
	if (approach.z < 0 || approach.z >= WORLD) return null; // the world's edge: nothing could continue there
	const y = t.plan.plazaY;
	const box = boxFor([point(cell.x, y, cell.z)]);
	return box ? { type: 'road-end', key: tagKey(t.id, e.id, `end-${which}`), box, data: { segment: s.id, dir: compass(out), approach: [wrapX(approach.x), y + 1, approach.z], open: true, town: t.id } } : null;
}

/** The tags of every finished element of an estate district (none for a district with no boulevard). */
export function estateTags(t: Town, doorX: (b: PlacedBuilding) => number | null): WantedTag[] {
	const first = t.plan.segments[0], last = t.plan.segments.at(-1);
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
		if (e.kind !== 'street' || !e.segment || !PIECE.test(e.id)) continue;
		add(roadTag(t, e, e.segment));
		if (e.segment.id === first?.id) add(endTag(t, e, e.segment, 'start'));
		if (e.segment.id === last?.id) add(endTag(t, e, e.segment, 'end'));
	}
	return out;
}

export const ESTATE_TAGS: PlannerTags = { types: ['road', 'road-end', 'door'], wanted: estateTags, joinedAt: () => null };

/** The planner with the estate's geotags (kept out of estate.ts so the planner and its tags stay apart). */
export const withEstateTags = <C>(p: Planner<C>): Planner<C> => ({ ...p, tags: ESTATE_TAGS });
