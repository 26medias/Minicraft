// The geotag hook in the engine, driven through runBuildBot on a district whose elements are done except one tiny street
// (already paved, so it finishes at once): the completion step tags it, a restart tags nothing, and no refusal stops the build.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockId, blockNames } from 'minicraft-bot';
import { seededRng } from '../../src/bots/companion.js';
import { cityBot } from '../../src/build/bots/city.js';
import { runBuildBot } from '../../src/build/engine/engine.js';
import type { TownFile } from '../../src/build/engine/state.js';
import { segmentPaving } from '../../src/build/planners/city.js';
import { attachTags, FakeBody, FakeTagServer, FakeWorld } from '../fake-port.js';
import { district, STYLE } from './city-fixture.js';

const known = new Set(blockNames());
const wait = async (ok: () => boolean, ms: number) => {
	const end = Date.now() + ms;
	while (Date.now() < end && !ok()) await new Promise((r) => setTimeout(r, 20));
};

/** A state file: district(2) with every element done except `street-h1-1` (a 1-long piece, paved and owned: no edit left). */
function stateFile(world: FakeWorld, o: { abandon?: string[]; leaveOne?: boolean } = {}): string {
	const t = district(2);
	const e = t.elements.find((x) => x.id === 'street-h1-1')!;
	const s = { ...e.segment!, len: 1 };
	e.segment = s;
	e.status = 'todo';
	e.placed = 0;
	for (const id of o.abandon ?? []) t.elements.find((x) => x.id === id)!.status = 'abandoned';
	const cells = segmentPaving(s, t.plan.grid!, STYLE);
	t.plan.plazaY = Math.max(...cells.map((c) => world.surfaceY(c.x, c.z))) + 3;
	const owned: Record<string, number> = {};
	// With `leaveOne` the middle cell is still to be placed: the element has one real edit left (the test holds it).
	const middle = cells[Math.floor(cells.length / 2)];
	for (const c of cells) {
		if (o.leaveOne && c === middle) continue;
		world.set(c.x, t.plan.plazaY, c.z, c.b);
		owned[`${c.x},${t.plan.plazaY},${c.z}`] = blockId(c.b)!;
	}
	const path = join(mkdtempSync(join(tmpdir(), 'engine-tags-')), 'Mayor.json');
	const f: TownFile = { v: 1, town: t, past: [], owned };
	writeFileSync(path, JSON.stringify(f));
	return path;
}

function start(world: FakeWorld, path: string, server: FakeTagServer | null, log: Array<Record<string, unknown>>, setup?: (b: FakeBody) => void) {
	const body = new FakeBody();
	setup?.(body);
	body.world = world;
	body.current = { x: 120.5, y: world.surfaceY(120, 300) + 1, z: 300.5, yaw: 0, pitch: 0 };
	if (server) attachTags(body, world, 'Mayor', server);
	let t = 1_000_000;
	const h = runBuildBot({ def: cityBot, name: 'Mayor', body, world, spawn: { x: 256, y: 0, z: 256 }, noEdits: false, statePath: path, log: (e) => log.push(e), rng: seededRng(11), clock: () => (t += 700), paceMs: 0, known });
	return { h, body };
}
const state = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as TownFile;

describe('the engine tags what it builds', () => {
	it("tags the finished elements at the start and the district's last street when it completes, and an abandoned one never", async () => {
		const world = new FakeWorld();
		const server = new FakeTagServer();
		const path = stateFile(world, { abandon: ['street-v0-0'] });
		const log: Array<Record<string, unknown>> = [];
		const { h } = start(world, path, server, log);
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.tagsIdle();
		await h.stop();
		expect(h.file.town!.status).toBe('done');
		const keys = [...server.tags.values()].map((x) => x.key);
		expect(keys).toContain('tn1/street-h1-1/road');
		expect(keys).toContain('tn1/street-h1-1/end-e');
		expect(keys).toContain('tn1/street-h0-0/road');
		expect(keys).not.toContain('tn1/street-v0-0/road');
		expect(keys).toHaveLength(37 - 1);
		expect(log.filter((e) => e.k === 'geotags-off')).toEqual([]);
		// Red on: no hook at the completion step (the district's last tags would be missing), or a hook that ignores the element's status.
	}, 60_000);

	it('the completion step tags the element that finishes while the bot runs (after the start-up pass has already run)', async () => {
		const world = new FakeWorld();
		const server = new FakeTagServer();
		const path = stateFile(world, { leaveOne: true });
		const log: Array<Record<string, unknown>> = [];
		let release!: () => void;
		const gate = new Promise<void>((res) => {
			release = res;
		});
		const { h, body } = start(world, path, server, log, (b) => {
			b.placeImpl = () => gate.then(() => true); // the last edit of street-h1-1 waits here
		});
		await wait(() => server.tags.size > 0, 10_000);
		await h.tagsIdle();
		// The start-up pass tagged the 36 finished elements' tags; the street still being built has none.
		expect(server.tags.size).toBe(37 - 4);
		expect([...server.tags.values()].some((x) => x.key.startsWith('tn1/street-h1-1/'))).toBe(false);
		expect(h.file.town!.status).toBe('building');
		release();
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.tagsIdle();
		await h.stop();
		expect(body.calls.some((c) => c.fn === 'place')).toBe(true);
		expect([...server.tags.values()].filter((x) => x.key.startsWith('tn1/street-h1-1/')).map((x) => x.key.split('/')[2]).sort()).toEqual(['end-e', 'road', 'x1', 'x2']);
		expect(server.tags.size).toBe(37);
		// Red on: no `tagger.sync()` in the completion step (the last street's four tags would only appear at the next start).
	}, 60_000);

	it('never waits for the tags: a join that is slow to finish does not hold the build back', async () => {
		const world = new FakeWorld();
		const server = new FakeTagServer();
		server.holdReady();
		const path = stateFile(world);
		const { h } = start(world, path, server, []);
		await wait(() => h.file.town?.status === 'done', 30_000);
		expect(h.file.town!.status).toBe('done');
		expect(server.tags.size).toBe(0); // nothing is written before the join is complete
		server.releaseReady();
		await h.tagsIdle();
		await h.stop();
		expect(server.tags.size).toBe(37);
		// Red on: a build loop that awaits the tag queue (it would never reach 'done' while the join is held).
	}, 60_000);

	it('a reconnect re-asserts what the server lost (the engine wires onReconnect to reconcile)', async () => {
		const world = new FakeWorld();
		const server = new FakeTagServer();
		const path = stateFile(world);
		const { h, body } = start(world, path, server, []);
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.tagsIdle();
		expect(server.tags.size).toBe(37);
		const [gone] = [...server.tags.keys()];
		server.tags.delete(gone);
		body.emitReconnect();
		await h.tagsIdle();
		expect(server.tags.size).toBe(37);
		await h.stop();
		// Red on: an engine that does not call tagger.reconcile() from body.onReconnect.
	}, 60_000);

	it('a restart makes zero creates', async () => {
		const world = new FakeWorld();
		const server = new FakeTagServer();
		const path = stateFile(world);
		const first = start(world, path, server, []);
		await wait(() => first.h.file.town?.status === 'done', 30_000);
		await first.h.tagsIdle();
		await first.h.stop();
		const writes = server.writes.length;
		expect(server.tags.size).toBe(37);
		expect(state(path).town!.status).toBe('done');
		const second = start(world, path, server, []);
		await second.h.tagsIdle();
		await wait(() => false, 150);
		await second.h.tagsIdle();
		await second.h.stop();
		expect(server.writes.length).toBe(writes);
		expect(second.body.calls.filter((c) => c.fn === 'tag' || c.fn === 'updateTag' || c.fn === 'removeTag')).toEqual([]);
		// Red on: a start that re-asserts without reading the store (every tag is re-sent), or tags that differ from run to run.
	}, 90_000);
});

describe('a finished district keeps its tags', () => {
	it('records the district as past when the next one starts: its tags stay, and a reconnect reports no orphan', async () => {
		const world = new FakeWorld();
		const server = new FakeTagServer();
		const path = stateFile(world);
		const first = start(world, path, server, []);
		await wait(() => first.h.file.town?.status === 'done', 30_000);
		await first.h.tagsIdle();
		await first.h.stop();
		expect(server.tags.size).toBe(37);
		// The cooldown is over: the district moves to `past` and the bot looks for the next place.
		const f = state(path);
		f.town!.doneAt = 0;
		writeFileSync(path, JSON.stringify(f));
		const log2: Array<Record<string, unknown>> = [];
		const second = start(world, path, server, log2);
		await wait(() => (second.h.file.pastTowns ?? []).includes('tn1'), 30_000);
		expect(second.h.file.pastTowns).toEqual(['tn1']);
		expect(second.h.file.town === null || second.h.file.town.id !== 'tn1').toBe(true);
		await second.h.tagsIdle();
		second.body.emitReconnect(); // reconcile again, now that tn1 is no longer the current town
		await second.h.tagsIdle();
		await second.h.stop();
		expect(server.tags.size).toBe(37);
		expect(state(path).pastTowns).toEqual(['tn1']);
		expect(log2.filter((x) => x.k === 'geotag-swept' || x.k === 'geotag-orphan')).toEqual([]); // known and finished: kept, and not reported
		// Red on: the orphan report not skipping a known past district (`if (!past.has(k.town)) say(` written `if (true) say(`: the orphan assertion above gets 37 lines); `pastTowns` not recorded at all goes red earlier, on the 30 s wait for the file to name 'tn1'.
	}, 90_000);
});

describe('a refusal never stops the build (Review Focus 5)', () => {
	it.each([['a server that rejects every tag call', 'full'], ['a server that has no tags', 'unsupported']])('%s: the district still finishes, with one log line', async (_n, code) => {
		const world = new FakeWorld();
		const server = new FakeTagServer();
		if (code === 'unsupported') server.supported = false;
		else server.rejectAll = code;
		const path = stateFile(world);
		const log: Array<Record<string, unknown>> = [];
		const { h } = start(world, path, server, log);
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.tagsIdle();
		await h.stop();
		expect(h.file.town!.status).toBe('done');
		expect(h.file.town!.elements.find((e) => e.id === 'street-h1-1')!.status).toBe('done');
		expect(log.filter((e) => e.k === 'error')).toEqual([]);
		expect(log.filter((e) => e.k === 'geotags-off')).toHaveLength(1);
		expect(server.tags.size).toBe(0);
		// Red on: a tag call that throws into the loop (the loop's catch logs an `error` and waits 5 s), or one that is awaited by it.
	}, 60_000);

	it('a world view with no geotags at all (an old SDK) builds as before and logs nothing about tags', async () => {
		const world = new FakeWorld();
		const path = stateFile(world);
		const log: Array<Record<string, unknown>> = [];
		const { h } = start(world, path, null, log);
		await wait(() => h.file.town?.status === 'done', 30_000);
		await h.stop();
		expect(h.file.town!.status).toBe('done');
		expect(log.filter((e) => String(e.k).startsWith('geotag'))).toEqual([]);
	}, 60_000);
});
