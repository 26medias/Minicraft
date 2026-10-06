/**
 * The road bot's geotag (docs/geotags.md, spec road-builder §3.8): one invisible `link` that says "this end and that end
 * (or door) are connected", written when the whole road is built whole and has passed its walk check (`finish`). Pure:
 * the same district state and the same world tags always give the same list, so a restart re-asserts exactly what it
 * asserted before and writes nothing.
 *
 * Its refs are the ids of the two tags it joins, found again by their keys on every call: a producer that re-creates an
 * end (a City bot after a restart) gives it a new id, a link that still named the old one would leave the end open, and
 * `watches` makes the engine call this again when such a tag is set. The key is the engine's own `<town>/<element>/<role>`
 * (the element is the road's last one), not the recipe's `link:<end key>`: the engine's sweep and its orphan report read
 * that shape, and `link:<town>` would read as a district it does not know.
 */
import { boxOf, linkTag } from 'minicraft-bot';
import type { GeotagView } from '../../port.js';
import type { Town, TownElement } from '../engine/state.js';
import { tagKey } from '../engine/tagging.js';
import type { Planner, PlannerTags, TagCtx, WantedTag } from './planner.js';
import type { Route } from './road-router.js';

/** The id of the tag with this key (of this tagger, when known) in the world, else `fallback`. */
export function resolveId(geo: GeotagView | undefined, key: string, by: string | undefined, fallback: number): number {
	if (!geo) return fallback;
	const hit = geo.query({ key, ...(by ? { tagger: by } : {}) }).find((t) => t.key === key);
	return hit ? hit.id : fallback;
}

const whole = (e: TownElement) => e.status === 'done' && e.skipped === 0;

/** The link of a finished, verified road: none until then. Never throws (a throw would switch tagging off for the session). */
export function linkTags(t: Town, _doorX: unknown, ctx?: TagCtx): WantedTag[] {
	try {
		const l = t.plan.link;
		const last = t.elements.at(-1);
		if (!l || !l.start || l.verified !== true || !last || !t.elements.every(whole)) return [];
		const route = l.route as Route | undefined;
		const refs = [resolveId(ctx?.geo, l.endKey, l.endBy, l.endId), resolveId(ctx?.geo, l.targetKey, l.targetBy, l.targetId)];
		const [x, y, z] = l.start;
		const tag = linkTag({
			box: boxOf([[x, y, z]]), key: tagKey(t.id, last.id, 'link'), refs,
			data: {
				ends: [l.endKey, l.targetKey], by: [l.endBy ?? '', l.targetBy ?? ''], districts: l.districts ?? [], state: 'done', town: t.id,
				runs: (route?.runs ?? []).map((r) => [r.kind, r.cols.length]), length: route?.length ?? 0,
			},
		});
		return [{ ...tag, key: tag.key!, data: tag.data ?? {} }];
	} catch {
		return [];
	}
}

export const ROAD_TAGS: PlannerTags = { types: ['link'], watches: ['road-end', 'door'], wanted: linkTags, joinedAt: () => null };

/** The planner with the road bot's geotags (kept out of roads.ts so the planner and its tags stay apart). */
export const withRoadTags = <C>(p: Planner<C>): Planner<C> => ({ ...p, tags: ROAD_TAGS });
