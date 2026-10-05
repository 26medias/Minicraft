// The geotag layer (engine/tagging.ts) on the fake port: what it asserts, when, what it sweeps, and that it can never hurt a build.
import { describe, expect, it } from 'vitest';
import { isOpenRoadEnd } from 'minicraft-bot';
import type { GeoTag } from 'minicraft-bot';
import { CITY_TAGS, rimEnds } from '../../src/build/planners/city-tags.js';
import { element } from '../../src/build/planners/planner.js';
import { createTagger, nameKey } from '../../src/build/engine/tagging.js';
import type { Town, TownElement, TownFile } from '../../src/build/engine/state.js';
import { attachTags, FakeBody, FakeTagError, FakeTagServer, FakeWorld, tagErrorCode } from '../fake-port.js';
import { district } from './city-fixture.js';

const NAME = 'Mayor';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function rig(town: Town | null, o: { server?: FakeTagServer; name?: string; pastTowns?: string[]; log?: Array<Record<string, unknown>>; readyTimeoutMs?: number } = {}) {
	const body = new FakeBody();
	const world = new FakeWorld();
	const server = attachTags(body, world, o.name ?? NAME, o.server);
	const file: TownFile = { v: 1, town, past: [], owned: {}, pastTowns: o.pastTowns };
	const log = o.log ?? [];
	const tagger = createTagger({ name: o.name ?? NAME, body, world, file, tags: CITY_TAGS, doorX: () => 4, log: (e) => log.push(e), clock: () => 1, readyTimeoutMs: o.readyTimeoutMs });
	return { body, world, server, file, log, tagger };
}
const el = (t: Town, id: string) => t.elements.find((e) => e.id === id)!;
const tagCalls = (b: FakeBody) => b.calls.filter((c) => c.fn === 'tag').length;

describe('asserting tags', () => {
	it('sync tags every finished element once; a second sync sends nothing', async () => {
		const t = district(2);
		const { body, server, tagger } = rig(t);
		tagger.sync();
		await tagger.idle();
		expect(server.tags.size).toBe(37);
		const calls = tagCalls(body);
		expect(calls).toBe(37);
		tagger.sync();
		await tagger.idle();
		expect(tagCalls(body)).toBe(calls);
		// Red on: a sync that re-sends what it already asserted (no memo): the call count doubles.
	});

	it('tags an element only when it is finished: a later completion adds exactly its own tags', async () => {
		const t = district(2);
		const late = el(t, 'street-h1-1');
		late.status = 'building';
		const { server, tagger } = rig(t);
		tagger.sync();
		await tagger.idle();
		const before = server.tags.size;
		expect([...server.tags.values()].some((x) => x.key.startsWith('tn1/street-h1-1/'))).toBe(false);
		late.status = 'done';
		tagger.sync();
		await tagger.idle();
		expect([...server.tags.values()].filter((x) => x.key.startsWith('tn1/street-h1-1/')).map((x) => x.key.split('/')[2]).sort()).toEqual(['end-e', 'road', 'x1', 'x2']);
		expect(server.tags.size).toBe(before + 4);
		// Red on: tags made at the element's start (the abandoned one would keep its tags), or a sync that only runs once.
	});

	it('an abandoned or partly skipped element is never tagged', async () => {
		const t = district(2);
		el(t, 'street-v0-0').status = 'abandoned';
		el(t, 'street-v1-1').skipped = 3;
		const { server, tagger } = rig(t);
		tagger.sync();
		await tagger.idle();
		const keys = [...server.tags.values()].map((x) => x.key);
		expect(keys).not.toContain('tn1/street-v0-0/road');
		expect(keys).not.toContain('tn1/street-v1-1/road');
		expect(keys).toContain('tn1/street-v0-1/road');
		// Red on: `status === 'done'` alone, or a hook that tags every element it passes.
	});

	it('every tag is invisible and a player (non-bot) client sees none of them', async () => {
		const { server, tagger } = rig(district(2));
		tagger.sync();
		await tagger.idle();
		expect([...server.tags.values()].every((x) => x.visible === false)).toBe(true);
		expect(server.view({ bot: false }).query()).toEqual([]);
		// Red on: a tag made visible (it would draw road boxes on Noah's map).
	});
});

describe('reconcile (a start or a reconnect)', () => {
	it('waits for the join to be complete before it reads or writes anything', async () => {
		const t = district(2);
		const { body, server, tagger } = rig(t);
		server.holdReady();
		tagger.reconcile();
		await wait(60);
		expect(tagCalls(body)).toBe(0);
		server.releaseReady();
		await tagger.idle();
		expect(server.tags.size).toBe(37);
		// Red on: a reconcile that does not await `world.geotags.ready` (it would see a partial store and re-create tags that exist).
	});

	it('a restart finds its own tags by key and sends nothing: zero creates', async () => {
		const t = district(2);
		const first = rig(t);
		first.tagger.reconcile();
		await first.tagger.idle();
		const writes = first.server.writes.length;
		expect(writes).toBe(37);
		const second = rig(t, { server: first.server });
		second.tagger.reconcile();
		await second.tagger.idle();
		expect(first.server.writes.length).toBe(writes);
		expect(tagCalls(second.body)).toBe(0);
		expect(first.server.tags.size).toBe(37);
		// Red on: a reconcile that does not prime from the store (it re-sends all 37) or a mapping whose output changes between runs.
	});

	it('re-asserts a done element whose tag is missing or says something else (a stale open flag is corrected by its owner)', async () => {
		const t = district(2);
		const a = rig(t);
		a.tagger.reconcile();
		await a.tagger.idle();
		const end = [...a.server.tags.values()].find((x) => x.key === 'tn1/street-h1-0/end-w')!;
		await a.body.updateTag(end.id, { data: { ...end.data, open: false } }); // someone's stale or wrong edit of OUR tag
		const gone = [...a.server.tags.values()].find((x) => x.key === 'tn1/street-h0-0/road')!;
		a.server.tags.delete(gone.id);
		const b = rig(t, { server: a.server });
		b.tagger.reconcile();
		await b.tagger.idle();
		expect(a.server.tags.size).toBe(37);
		expect([...a.server.tags.values()].find((x) => x.key === 'tn1/street-h1-0/end-w')!.data.open).toBe(true);
		expect(tagCalls(b.body)).toBe(2);
		// Red on: a reconcile that trusts the store (it would leave the wrong flag and the hole).
	});
});

describe('sweep', () => {
	const own = (server: FakeTagServer, key: string, type = 'road', who = NAME) => server.seed(who, { type, key, box: [100, 70, 300, 104, 70, 300], data: {} });

	it("removes this bot's tags of an element the current district no longer has, keeps every other district's, and touches nothing else", async () => {
		const t = district(2);
		const server = new FakeTagServer();
		const goneElement = own(server, 'tn1/street-zzz/road');
		const unknownTown = own(server, 'OLD/street-h0-0/road');
		const pastTown = own(server, 'PAST/street-h0-0/road');
		const others = own(server, 'tn1/street-zzz/road', 'road', 'Baron');
		const handmade = own(server, 'handmade');
		const otherType = own(server, 'tn1/street-zzz/note', 'note');
		const { tagger, server: s, log } = rig(t, { server, pastTowns: ['PAST'] });
		tagger.reconcile();
		await tagger.idle();
		const left = new Set([...s.tags.values()].map((x) => x.id));
		expect(left.has(goneElement.id)).toBe(false);
		expect(left.has(unknownTown.id)).toBe(true); // a district its state does not know is kept, not swept
		expect(left.has(pastTown.id)).toBe(true);
		expect(left.has(others.id)).toBe(true);
		expect(left.has(handmade.id)).toBe(true);
		expect(left.has(otherType.id)).toBe(true);
		expect(log.filter((e) => e.k === 'geotag-swept').map((e) => e.key)).toEqual(['tn1/street-zzz/road']);
		expect(log.filter((e) => e.k === 'geotag-orphan').map((e) => e.key)).toEqual(['OLD/street-h0-0/road']); // the unknown one is reported, a past one is not
		// Red on: a sweep by type alone (it would delete the past districts' tags or another bot's), a sweep of a district the state does not know, or no sweep at all (ghost roads stay).
	});

	it('a state file that lost the district (only a new one in it, no pastTowns) sweeps nothing: the old district keeps its 37 tags', async () => {
		const server = new FakeTagServer();
		const before = rig(district(2, { id: 'OLD' }), { server });
		before.tagger.sync();
		await before.tagger.idle();
		expect(server.tags.size).toBe(37);
		// What a lost or rolled-back file looks like: a district the bot has not built anything of yet, and no memory of OLD.
		const log: Array<Record<string, unknown>> = [];
		const { tagger, server: s } = rig(district(2, { id: 'NEW', status: 'todo' }), { server, log });
		tagger.reconcile();
		await tagger.idle();
		expect(s.tags.size).toBe(37);
		expect(log.filter((e) => e.k === 'geotag-swept')).toEqual([]);
		expect(log.filter((e) => e.k === 'geotag-orphan')).toHaveLength(37);
		// Red on: a sweep that treats every district the state does not list as gone (a lost state file would delete the roads' tags of every finished district: 37 before, 0 after).
	});

	it('with no state at all (a fresh or unreadable file) it sweeps nothing', async () => {
		const server = new FakeTagServer();
		const t1 = own(server, 'OLD/street-h0-0/road');
		const { tagger, server: s } = rig(null, { server });
		tagger.reconcile();
		await tagger.idle();
		expect(s.tags.has(t1.id)).toBe(true);
		// Red on: a sweep that treats "no state" as "everything is gone" (one corrupt state file would wipe every district's tags).
	});
});

describe('the road to an older district', () => {
	function joined() {
		const t = district(2);
		const g = t.plan.grid!;
		const west = rimEnds(g).find((e) => e.owner === 'street-h1-0' && e.role === 'end-w')!;
		// The new district's road leaves its west rim and ends 30 cells away, beside an older district's end.
		const cols = Array.from({ length: 31 }, (_, i) => ({ x: west.approach.x - i, z: west.approach.z }));
		t.elements.push(Object.assign(element('road-to-old', 'road', 'a road to the next district', { cols }), { status: 'done', placed: 3 } as Partial<TownElement>));
		return { t, landing: cols[30] };
	}
	const oldEnd = (server: FakeTagServer, key: string, at: { x: number; z: number }, who = NAME): GeoTag =>
		server.seed(who, { type: 'road-end', key, box: [at.x + 1, 70, at.z, at.x + 1, 70, at.z], data: { segment: 'h1-1', dir: 'e', approach: [at.x, 71, at.z], open: true } });

	it("sets the older district's nearest open end to open: false (once), and leaves the far one, another bot's and the new town's alone", async () => {
		const { t, landing } = joined();
		const server = new FakeTagServer();
		const near = oldEnd(server, 'OLD/street-h1-1/end-e', landing);
		const far = oldEnd(server, 'OLD/street-h2-1/end-e', { x: landing.x, z: landing.z + 20 });
		const theirs = oldEnd(server, 'OLD2/street-h1-1/end-e', landing, 'Baron');
		const { tagger, server: s } = rig(t, { server, pastTowns: ['OLD', 'OLD2'] });
		tagger.reconcile();
		await tagger.idle();
		expect(s.tags.get(near.id)).toMatchObject({ rev: 2, data: { open: false } });
		expect(s.tags.get(far.id)).toMatchObject({ rev: 1, data: { open: true } });
		expect(s.tags.get(theirs.id)).toMatchObject({ rev: 1, data: { open: true } });
		const closed = [...s.tags.values()].filter((x) => x.type === 'road-end' && x.data.open === false).map((x) => x.key).sort();
		expect(closed).toEqual(['OLD/street-h1-1/end-e', 'tn1/street-h1-0/end-w']); // the old end and the new district's own
		const writes = s.writes.length;
		tagger.sync();
		await tagger.idle();
		expect(s.writes.length).toBe(writes);
		// Red on: closing the far end, another bot's end (a not-yours that switches tagging off), or closing again on every sync.
	});

	it('with two open older ends inside CLOSE_RADIUS only the nearest is closed, and no later sync or restart closes the other', async () => {
		const { t, landing } = joined();
		const server = new FakeTagServer();
		const nearest = oldEnd(server, 'OLD/street-h1-1/end-e', landing);
		const second = oldEnd(server, 'OLD/street-h0-1/end-n1', { x: landing.x, z: landing.z + 4 }); // 4 cells away: inside the radius
		const { tagger, server: s } = rig(t, { server, pastTowns: ['OLD'] });
		tagger.reconcile();
		await tagger.idle();
		expect(s.tags.get(nearest.id)).toMatchObject({ rev: 2, data: { open: false } });
		expect(s.tags.get(second.id)).toMatchObject({ rev: 1, data: { open: true } });
		const writes = s.writes.length;
		tagger.sync(); // one runs per finished element
		tagger.sync();
		await tagger.idle();
		const again = rig(t, { server: s, pastTowns: ['OLD'] });
		again.tagger.reconcile();
		await again.tagger.idle();
		expect(s.writes.length).toBe(writes);
		expect(s.tags.get(second.id)).toMatchObject({ rev: 1, data: { open: true } });
		// Red on: choosing among the OPEN ends only (the old `e.data.open === false ||` skip): every sync would close the next-nearest end, and nothing ever reopens it.
	});

	it('an end more than CLOSE_RADIUS from where the road lands is not the one it joined', async () => {
		const { t, landing } = joined();
		const server = new FakeTagServer();
		// Inside the search box (±12 each way) but 12.7 away: too far to be the end this road closed.
		const edge = oldEnd(server, 'OLD/street-h1-1/end-e', { x: landing.x + 9, z: landing.z + 9 });
		const { tagger, server: s } = rig(t, { server, pastTowns: ['OLD'] });
		tagger.reconcile();
		await tagger.idle();
		expect(s.tags.get(edge.id)).toMatchObject({ rev: 1, data: { open: true } });
		// Red on: the distance test dropped AND the query's `near.r` widened (the query's box is the same radius, so dropping one alone changes nothing): a road would close an end it never touched.
	});
});

describe('best effort: a refusal never reaches the build', () => {
	it.each([['full'], ['denied'], ['not-yours']])('the first rejection (%s) is logged once, tagging is off, and nothing throws', async (code) => {
		const t = district(2);
		const { body, server, tagger, log } = rig(t);
		server.rejectAll = code;
		tagger.reconcile();
		tagger.sync();
		tagger.sync();
		await tagger.idle();
		expect(tagger.off).toBe(true);
		expect(log.filter((e) => e.k === 'geotags-off')).toHaveLength(1);
		expect(log.find((e) => e.k === 'geotags-off')).toMatchObject({ err: code });
		expect(tagCalls(body)).toBe(1); // it stopped at the first refusal
		expect(server.tags.size).toBe(0);
		// Red on: a tagger that keeps trying after a refusal (a full world would be hammered), logs every failure, or rethrows.
	});

	it.each([['closed'], ['timeout']])('%s is not sticky: logged as geotags-retry, tagging stays on, and the next reconcile completes the district', async (code) => {
		const t = district(2);
		const { server, tagger, log } = rig(t);
		const real = server.tag.bind(server);
		let n = 0;
		// A reconnect mid-district rejects the request in flight with `closed`; here the 5th tag call does.
		server.tag = (who, input) => (++n === 5 ? Promise.reject(new FakeTagError(code)) : real(who, input));
		tagger.sync();
		await tagger.idle();
		expect(tagger.off).toBe(false);
		expect(server.tags.size).toBe(4); // the job stopped there; what was made is kept
		expect(log.filter((e) => e.k === 'geotags-retry')).toMatchObject([{ err: code }]);
		expect(log.filter((e) => e.k === 'geotags-off')).toEqual([]);
		tagger.reconcile(); // what `onReconnect` does
		await tagger.idle();
		expect(server.tags.size).toBe(37);
		expect(tagger.off).toBe(false);
		expect(n).toBe(5 + 33); // the 33 missing tags only, no duplicates
		// Red on: a `fail` that treats closed/timeout like a refusal (off after the 5th call, and the reconcile leaves 4 tags).
	});

	it('an old server (unsupported) is the same, and a failure half way keeps what was made', async () => {
		const t = district(2);
		const old = rig(t);
		old.body.tags = null;
		old.tagger.sync();
		await old.tagger.idle();
		expect(old.tagger.off).toBe(true);
		expect(old.log.find((e) => e.k === 'geotags-off')).toMatchObject({ err: 'unsupported' });
		const half = rig(t);
		let n = 0;
		const real = half.server.tag.bind(half.server);
		half.server.tag = (who, input) => (++n > 5 ? Promise.reject(Object.assign(new Error('x'), { code: 'full' })) : real(who, input));
		half.tagger.sync();
		await half.tagger.idle();
		expect(half.server.tags.size).toBe(5);
		expect(half.tagger.off).toBe(true);
	});

	it('a ready that never comes switches tagging off after the timeout, and close() ends the wait at once', async () => {
		const slow = rig(district(2), { readyTimeoutMs: 40 });
		slow.server.holdReady();
		slow.tagger.reconcile();
		await slow.tagger.idle();
		expect(slow.tagger.off).toBe(true);
		expect(String(slow.log.find((e) => e.k === 'geotags-off')?.err)).toContain('timeout');
		const closing = rig(district(2));
		closing.server.holdReady();
		closing.tagger.reconcile();
		await new Promise((r) => setTimeout(r, 20)); // let the job reach its wait before closing
		closing.tagger.close();
		await closing.tagger.idle();
		expect(closing.tagger.off).toBe(false);
		expect(closing.log).toEqual([]);
		// Red on: a bot that waits forever on an old server's `ready`, which would hang `stop()`.
	});

	it('a logger that throws does not break the tagger', async () => {
		const t2 = createTagger({ name: NAME, body: new FakeBody(), world: new FakeWorld(), file: { v: 1, town: district(2), past: [], owned: {} }, tags: CITY_TAGS, doorX: () => 4, log: () => { throw new Error('log failed'); }, clock: () => 1 });
		t2.sync(); // this body has no tag server: unsupported, and the logger throws
		await expect(t2.idle()).resolves.toBeUndefined();
		expect(t2.off).toBe(true);
		// Red on: a `fail` that lets the logger's throw escape into the queue (every later sync would then be skipped).
	});
});

describe('a second client reads the tags and finds the road gaps', () => {
	/** An end is open iff its owner says so and no `link` tag references it (spec §3.7): the SDK's own `isOpenRoadEnd`. */
	const openEnds = (view: ReturnType<FakeTagServer['view']>) => view.query({ type: 'road-end' }).filter((e) => isOpenRoadEnd({ geotags: view }, e));

	it("a bot that has not built the district finds its open ends and the doors; a link from anyone closes one", async () => {
		const t = district(2);
		const { server, tagger } = rig(t);
		tagger.sync();
		await tagger.idle();
		const reader = new FakeBody();
		attachTags(reader, new FakeWorld(), 'Linker', server);
		const view = server.view({ bot: true });
		expect(openEnds(view)).toHaveLength(12);
		expect(view.query({ type: 'door' })).toHaveLength(4);
		expect(view.query({ type: 'door' })[0].data.approach).toHaveLength(3);
		const gap = openEnds(view)[0];
		await reader.tag({ type: 'link', key: 'link/1', box: [gap.box[0], gap.box[1], gap.box[2], gap.box[3], gap.box[4], gap.box[5]], data: { refs: [gap.id] } });
		expect(openEnds(view)).toHaveLength(11);
		// The linker never edits the producer's tag: it is refused.
		expect(await reader.updateTag(gap.id, { data: { ...gap.data, open: false } }).then(() => 'ok', tagErrorCode)).toBe('not-yours');
		expect(view.nearest({ x: gap.box[0], y: gap.box[1], z: gap.box[2] }, { type: 'road-end' })?.id).toBe(gap.id);
		// Red on: tags a second client cannot read (a store per body), or ends that are all closed/open regardless of the link.
	});

	it('a viewer that is not a bot sees nothing of it', async () => {
		const { server, tagger } = rig(district(2));
		tagger.sync();
		await tagger.idle();
		expect(server.view({ bot: false }).query({ type: 'road-end' })).toEqual([]);
		expect(nameKey('Mayor')).toBe('mayor');
	});
});
