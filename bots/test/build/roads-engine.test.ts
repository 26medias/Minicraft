// The Roads bot end to end on the fake world: two City districts' tags, a lake and a hill between them. It picks the pair,
// plans, the engine builds it (blasting the tunnel, a pier bridge over the water), the real road is walked again, one link
// is written, and a restart edits nothing. Then the ways it does not get there: too steep, a kid's cell near the road.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blockId, isOpenRoadEnd } from 'minicraft-bot';
import { roadsBot } from '../../src/build/bots/roads.js';
import type { TownFile } from '../../src/build/engine/state.js';
import type { Route } from '../../src/build/planners/road-router.js';
import { verifyRoute } from '../../src/build/planners/road-verify.js';
import { player } from '../fake-port.js';
import { LEVEL, roadWorld, start, tempState, wait } from './road-fixture.js';

const stateOf = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as TownFile;
const edits = (b: { calls: Array<{ fn: string }> }) => b.calls.filter((c) => ['place', 'break', 'fx'].includes(c.fn));

describe('the Roads bot', () => {
	it('builds the road between two districts, walks it, writes one link, follows a re-created end, and a restart edits nothing', async () => {
		const { world, server, at } = roadWorld();
		const path = tempState('Roads');
		const a = start(roadsBot, world, path, { server, at, breakMany: true });
		await wait(() => a.h.file.town?.status === 'done', 240_000);
		await a.h.tagsIdle();
		const town = a.h.file.town!;
		const link = town.plan.link!;
		expect(town.status).toBe('done');
		expect(town.elements.map((e) => e.status), a.log.filter((e) => e.k === 'refused').slice(0, 3).map((e) => JSON.stringify(e)).join()).toEqual(town.elements.map(() => 'done'));
		expect(town.elements.every((e) => e.skipped === 0)).toBe(true);
		expect(link.verified, link.why).toBe(true);
		expect(new Set(town.elements.map((e) => e.kind))).toEqual(new Set(['road-ground', 'road-bridge', 'road-tunnel']));
		// The road in the world is walkable, by the check that did not make it.
		expect(verifyRoute(world, link.route as Route, link.half!)).toEqual({ ok: true });
		// A pier stands in the lake: the bot put a block into water, and the engine let it.
		expect(a.body.calls.filter((c) => c.fn === 'place').some((c) => c.args[1] === LEVEL - 3 || c.args[1] === LEVEL - 2)).toBe(true);
		// The tunnel was blasted with Tunnel TNT.
		expect(a.body.calls.filter((c) => c.fn === 'fx').some((c) => (c.args[0] as { tier?: number }).tier === blockId('tunnel_tnt'))).toBe(true);
		// One link, naming the ends it joined, which now read closed; nothing else was written.
		const links = [...server.tags.values()].filter((t) => t.type === 'link');
		expect(links).toHaveLength(1);
		expect(links[0].tagger).toBe('roads');
		expect(links[0].data.refs).toEqual([link.endId, link.targetId]);
		expect(server.changes.filter((w) => w.tagger === 'Roads')).toHaveLength(1);
		const view = { geotags: world.geotags! };
		for (const id of [link.endId, link.targetId]) expect(isOpenRoadEnd(view, world.geotags!.get(id)!)).toBe(false);
		expect(a.log.filter((e) => e.k === 'geotags-off')).toEqual([]);

		// The producer of one end re-creates it (a new id): the link's refs follow, while the bot is running.
		const target = server.tags.get(link.targetId)!;
		await server.removeTag(target.tagger, target.id);
		const fresh = server.seed(target.tagger, { type: target.type, key: target.key, box: target.box, data: target.data });
		expect(isOpenRoadEnd(view, world.geotags!.get(fresh.id)!)).toBe(true);
		await wait(() => (links[0] && server.tags.get(links[0].id)!.data.refs as number[])[1] === fresh.id, 10_000);
		await a.h.tagsIdle();
		expect(server.tags.get(links[0].id)!.data.refs).toEqual([link.endId, fresh.id]);
		expect(isOpenRoadEnd(view, world.geotags!.get(fresh.id)!)).toBe(false);
		await a.h.stop();

		// A restart: the same state, nothing to build, nothing to tag.
		const writes = server.writes.length;
		const b = start(roadsBot, world, path, { server, at, breakMany: true });
		await b.h.tagsIdle();
		await wait(() => false, 300);
		await b.h.tagsIdle();
		await b.h.stop();
		expect(edits(b.body)).toEqual([]);
		expect(server.writes.length).toBe(writes);
		expect(b.body.calls.filter((c) => ['tag', 'updateTag', 'removeTag'].includes(c.fn))).toEqual([]);

		// The cooldown is over: the district moves to the past and the bot looks again. The two districts are joined: no other road.
		const f = stateOf(path);
		f.town!.doneAt = 0;
		const { writeFileSync } = await import('node:fs');
		writeFileSync(path, JSON.stringify(f));
		const c = start(roadsBot, world, path, { server, at, breakMany: true });
		await wait(() => (c.h.file.past ?? []).length === 1, 30_000);
		await wait(() => false, 500);
		await c.h.stop();
		expect(c.h.file.past).toHaveLength(1);
		expect(c.h.file.town).toBeNull();
		expect(edits(c.body)).toEqual([]);
		expect(server.writes.length).toBe(writes);
		// Red on: no link, two links, or refs that are not the ends' ids; a link written before the walk (a road that fails it); a link that does
		// not follow a re-created end; any edit or write on a restart or after the cooldown (a second road between the same two districts).
	}, 480_000);

	it('a pair that is too steep is not built: the end is remembered, and nothing is edited', async () => {
		const middle = (w: { type: string; key: string }) => w.key === 'tnA/street-h1-1/end-e' || w.key === 'tnB/street-h1-0/end-w';
		const { world, server, at } = roadWorld({ bLevel: LEVEL + 30, keep: middle });
		const path = tempState('Roads');
		const a = start(roadsBot, world, path, { server, at, breakMany: true });
		const saved = () => {
			try {
				return Object.keys(stateOf(path).endBackoff ?? {});
			} catch {
				return [];
			}
		};
		expect(await wait(() => saved().length === 2, 10_000)).toBe(true); // saved while running (stopping saves too)
		await wait(() => false, 600); // it plans again and again (the retry wait is 20 ms here): the two ends are left alone
		await a.h.stop();
		expect(Object.values(stateOf(path).endBackoff!).map((b) => b.n)).toEqual([1, 1]);
		expect(saved().sort()).toEqual(['baron/tnB/street-h1-0/end-w', 'mayor/tnA/street-h1-1/end-e']);
		expect(a.h.file.town).toBeNull();
		expect(edits(a.body)).toEqual([]);
		expect(a.log.some((e) => e.k === 'search-failed' && (e.rejections as Record<string, number>)['too-steep'] === 2)).toBe(true);
		// Red on: a bot that plans a road it cannot grade, one that does not save the ends it gave up on (until it stops), or one that tries them again at once.
	}, 120_000);

	it("a kid's cell near the road stops that stretch: the road is not linked, and the end is left alone for a while", async () => {
		const { world, server, at } = roadWorld();
		const path = tempState('Roads');
		const noah = player({ id: 7, name: 'Noah', x: 0, y: 0, z: 0, hasPos: false });
		const a = start(roadsBot, world, path, { server, at, breakMany: true });
		await wait(() => !!a.h.file.town, 60_000);
		// He builds a block just past the road's last stretch (the road was planned a moment ago, 12 blocks clear of it).
		const last = a.h.file.town!.elements.at(-1)!;
		const c = last.cols![Math.floor(last.cols!.length / 2)];
		a.body.kidEdit(world, noah, { x: c.x, y: LEVEL + 1, z: c.z + 9 }, blockId('stone')!);
		await wait(() => a.h.file.town?.status === 'done', 240_000);
		await a.h.tagsIdle();
		await a.h.stop();
		const town = a.h.file.town!;
		expect(town.elements.at(-1)).toMatchObject({ status: 'abandoned', why: 'kid cells near it' });
		expect(town.plan.link).toMatchObject({ verified: false });
		expect(town.plan.link!.why).toContain(last.id);
		expect([...server.tags.values()].filter((t) => t.type === 'link')).toEqual([]);
		expect(Object.keys(stateOf(path).endBackoff ?? {})).toContain(town.plan.link!.endRef);
		// The road left blocks behind (its first elements are built): the end is given up for good, not for a minute.
		expect(stateOf(path).endBackoff![town.plan.link!.endRef!].until).toBe(Number.MAX_SAFE_INTEGER);
		// Red on: a link for a road with an abandoned stretch, no memory of the end (it would be tried again at once), or a wait of a minute for a road with debris (a second, mostly parallel road).
	}, 480_000);
});
