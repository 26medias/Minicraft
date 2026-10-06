// The road bot's one tag: a `link` for a finished, verified road, with the ends' current ids (found by key), idempotent, never throwing.
import { describe, expect, it } from 'vitest';
import { isOpenRoadEnd } from 'minicraft-bot';
import { parseTagKey, tagSignature } from '../../src/build/engine/tagging.js';
import type { Town, TownElement } from '../../src/build/engine/state.js';
import { element } from '../../src/build/planners/planner.js';
import { linkTags, ROAD_TAGS, resolveId, withRoadTags } from '../../src/build/planners/road-tags.js';
import type { Route } from '../../src/build/planners/road-router.js';
import { roadPlanner } from '../../src/build/planners/roads.js';
import { FakeTagServer, FakeWorld } from '../fake-port.js';
import { LEVEL } from './road-fixture.js';

const route: Route = {
	runs: [{ kind: 'ground', cols: [{ x: 93, z: 322 }, { x: 94, z: 322 }], y: [LEVEL, LEVEL], ground: [LEVEL, LEVEL] }, { kind: 'bridge', cols: [{ x: 95, z: 322 }], y: [LEVEL], ground: [LEVEL - 1], bridge: 'deck' }],
	length: 3,
};

/** A road that is built and verified: its plan names the two tags it joins. */
function road(o: { verified?: boolean; skipped?: number; status?: TownElement['status']; endId?: number; targetId?: number } = {}): Town {
	const els = [element('r0-ground', 'road-ground', 'x', {}), element('r1-bridge', 'road-bridge', 'x', {})];
	for (const e of els) Object.assign(e, { status: o.status ?? 'done', skipped: o.skipped ?? 0, placed: 4 });
	return {
		id: 'rd1', style: 's', status: 'building', t: 0, elements: els,
		plan: {
			centre: { x: 93, z: 322 }, plazaY: LEVEL, style: 's', segments: [], buildings: [], lamps: [], box: { x0: 93, x1: 94, z0: 322, z1: 323 },
			link: {
				endId: o.endId ?? 11, endKey: 'tnA/street-h1-1/end-e', endBy: 'mayor', targetId: o.targetId ?? 22, targetKey: 'tnB/street-h1-0/end-w', targetBy: 'baron',
				endRef: 'mayor/tnA/street-h1-1/end-e', start: [93, LEVEL + 1, 322], districts: ['mayor:tnA', 'baron:tnB'], half: 2, route, verified: o.verified ?? true,
			},
		},
	};
}

/** The world's two ends, made by two producers, with ids of their own. */
function ends() {
	const server = new FakeTagServer();
	const a = server.seed('mayor', { type: 'road-end', key: 'tnA/street-h1-1/end-e', box: [92, LEVEL, 322, 92, LEVEL, 322], data: { segment: 'h1-1', dir: 'e', approach: [93, LEVEL + 1, 322], open: true } });
	const b = server.seed('baron', { type: 'road-end', key: 'tnB/street-h1-0/end-w', box: [170, LEVEL, 322, 170, LEVEL, 322], data: { segment: 'h1-0', dir: 'w', approach: [169, LEVEL + 1, 322], open: true } });
	return { server, a, b };
}

describe('the link tag', () => {
	it('is written only for a road that is whole and verified', () => {
		const { server } = ends();
		const ctx = { world: new FakeWorld(), geo: server.view() };
		expect(linkTags(road(), null, ctx)).toHaveLength(1);
		expect(linkTags(road({ verified: false }), null, ctx)).toEqual([]);
		const unset = road();
		delete unset.plan.link!.verified;
		expect(linkTags(unset, null, ctx)).toEqual([]);
		expect(linkTags(road({ skipped: 1 }), null, ctx)).toEqual([]);
		expect(linkTags(road({ status: 'abandoned' }), null, ctx)).toEqual([]);
		const bare = road();
		bare.plan.link = undefined;
		expect(linkTags(bare, null, ctx)).toEqual([]);
		expect(linkTags({ ...road(), elements: [] }, null, ctx)).toEqual([]);
		// Red on: a tag for an unverified, skipped, abandoned or empty road (the walk check would not matter).
	});

	it("is keyed the engine's way, so its sweep keeps it and its orphan report ignores it", () => {
		const [t] = linkTags(road(), null);
		expect(t.type).toBe('link');
		expect(t.key).toBe('rd1/r1-bridge/link');
		expect(parseTagKey(t.key)).toEqual({ town: 'rd1', element: 'r1-bridge', role: 'link' });
		expect(t.box).toEqual([93, LEVEL + 1, 322, 93, LEVEL + 1, 322]);
		expect(t.visible ?? false).toBe(false);
		expect(t.data).toMatchObject({ ends: ['tnA/street-h1-1/end-e', 'tnB/street-h1-0/end-w'], state: 'done', length: 3, districts: ['mayor:tnA', 'baron:tnB'], town: 'rd1' });
		expect(t.data.runs).toEqual([['ground', 2], ['bridge', 1]]);
		// Red on: the recipe's `link:<end key>` (the engine's parser reads that as a town named `link:tnA`).
	});

	it("names the ends' ids as the world has them now, whoever made them, and the plan's ids when it cannot find them", () => {
		const { server, a, b } = ends();
		const geo = server.view();
		const ctx = { world: new FakeWorld(), geo };
		expect(linkTags(road({ endId: 1, targetId: 2 }), null, ctx)[0].data.refs).toEqual([a.id, b.id]);
		// No such tag in the world (it was removed): the plan's own ids stay.
		server.tags.delete(b.id);
		expect(linkTags(road({ endId: 1, targetId: 2 }), null, ctx)[0].data.refs).toEqual([a.id, 2]);
		// A tag of the same key by another producer is not the end: the tagger counts.
		server.seed('someoneelse', { type: 'road-end', key: 'tnB/street-h1-0/end-w', box: [1, 1, 1, 1, 1, 1], data: { open: true } });
		expect(resolveId(geo, 'tnB/street-h1-0/end-w', 'baron', 2)).toBe(2);
		expect(resolveId(geo, 'tnB/street-h1-0/end-w', 'someoneelse', 2)).not.toBe(2);
		expect(resolveId(undefined, 'k', 'x', 7)).toBe(7);
		// Red on: refs copied from the plan (the first expectation), or a lookup by key alone (the tagger test).
	});

	it('closes the ends it joins, and a producer re-creating one is followed: the same state gives the same tag until the world changes', () => {
		const { server, a, b } = ends();
		const geo = server.view();
		const view = { geotags: geo };
		const ctx = { world: new FakeWorld(), geo };
		const first = linkTags(road(), null, ctx)[0];
		expect(linkTags(road(), null, ctx).map(tagSignature)).toEqual([first].map(tagSignature));
		const link = server.seed('roads', first);
		expect(isOpenRoadEnd(view, geo.get(a.id)!)).toBe(false);
		expect(isOpenRoadEnd(view, geo.get(b.id)!)).toBe(false);
		// The City bot after a restart: the same end, a new id. The link's refs name a dead tag: the end reads open.
		void server.removeTag('baron', b.id);
		const b2 = server.seed('baron', { type: 'road-end', key: 'tnB/street-h1-0/end-w', box: b.box, data: b.data });
		expect(isOpenRoadEnd(view, geo.get(b2.id)!)).toBe(true);
		const again = linkTags(road(), null, { world: new FakeWorld(), geo })[0];
		expect(again.data.refs).toEqual([a.id, b2.id]);
		expect(tagSignature(again)).not.toBe(tagSignature(first));
		server.seed('roads', again);
		expect(isOpenRoadEnd(view, geo.get(b2.id)!)).toBe(false);
		expect(server.tags.get(link.id)!.data.refs).toEqual([a.id, b2.id]);
		// Red on: a link that keeps the old id (the end stays open: the roads bot would build it again).
	});

	it('never throws: a throw in `wanted` would switch tagging off for the session', () => {
		const bad = road();
		bad.plan.link!.start = [-5, LEVEL, 322];
		expect(linkTags(bad, null)).toEqual([]);
		const noRoute = road();
		noRoute.plan.link!.route = undefined;
		expect(linkTags(noRoute, null)[0].data.runs).toEqual([]);
		const nan = road();
		nan.plan.link!.start = [Number.NaN, 1, 1];
		expect(linkTags(nan, null)).toEqual([]);
		// Red on: a `wanted` without its try/catch (the first expectation throws a RangeError from boxOf).
	});

	it('fits a tag: a road of 160 columns in 40 runs is well under 4 KiB, and the key never depends on the ends\' keys', () => {
		const t = road();
		const runs = Array.from({ length: 40 }, (_, i) => ({ kind: i % 2 ? 'bridge' : 'ground', cols: Array.from({ length: 4 }, (_, k) => ({ x: i * 4 + k, z: 5 })), y: [1, 1, 1, 1], ground: [1, 1, 1, 1] }));
		t.plan.link!.route = { runs, length: 160 } as unknown as Route;
		t.plan.link!.endKey = `${'t'.repeat(30)}/${'e'.repeat(10)}/end-w`;
		const [tag] = linkTags(t, null);
		expect(JSON.stringify(tag.data).length).toBeLessThan(2000);
		expect(tag.key.length).toBeLessThanOrEqual(64);
	});

	it('the planner carries it: a type the sweep may remove, the ends it watches, no joined road end', () => {
		expect(ROAD_TAGS.types).toEqual(['link']);
		expect(ROAD_TAGS.watches).toEqual(['road-end', 'door']);
		expect(ROAD_TAGS.joinedAt(road())).toBeNull();
		expect(withRoadTags(roadPlanner()).tags).toBe(ROAD_TAGS);
		// Red on: a tag type list that omits `link` (the sweep would never remove a stale link) or no watch (refs go stale).
	});
});
