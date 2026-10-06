// Geotags spec §3.5 / §5 through BotClient: pages after the snapshot, live frames, updateTag, reconnect, nameKey.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TagError } from '../src/index';
import type { GeoTag } from '../../../src/net/protocol';
import { FakeWS, geoTag, LIMITS, snapshot, welcome } from './fixtures';
import { ackErr, ackSet, client, flush, joined, reconnect, sendPages, setupFakes, teardownFakes } from './geotag-helpers';

beforeEach(setupFakes);
afterEach(teardownFakes);

const ids = (r: GeoTag[]): number[] => r.map((t) => t.id);

describe('join and live frames', () => {
	it('connect() resolves before the pages; ready resolves on the last page; world.geotags is the same object after', async () => {
		const { bot, ws } = await joined({ pages: null });
		const geotags = bot.world.geotags;
		let ready = false;
		void geotags.ready.then(() => (ready = true));
		sendPages(ws, [[geoTag({ id: 1 })]]);
		await flush();
		expect(ready).toBe(true);
		expect(ids(geotags.query())).toEqual([1]);
		expect(bot.world.geotags).toBe(geotags);
	});
	// Red on: routing `tags` frames nowhere (ready never resolves), or the store created per connection in BotClient.

	it('ready is still pending after a non-last page', async () => {
		const { bot, ws } = await joined({ pages: null });
		let ready = false;
		void bot.world.geotags.ready.then(() => (ready = true));
		ws.recv({ t: 'tags', tags: [geoTag({ id: 1 })], last: false });
		await flush();
		expect(ready).toBe(false);
		ws.recv({ t: 'tags', tags: [], last: true });
		await flush();
		expect(ready).toBe(true);
		expect(ids(bot.world.geotags.query())).toEqual([1]);
	});
	// Red on: resolving ready per page (the client-level twin of the store test: catches a routing layer that
	// passes last: true unconditionally).

	it('a live tag from someone else upserts, a tag-gone removes, and set / remove fire', async () => {
		const { bot, ws } = await joined();
		const log: string[] = [];
		bot.world.geotags.on('set', (t) => log.push(`set ${t.id}`));
		bot.world.geotags.on('remove', (t) => log.push(`remove ${t.id}`));
		ws.recv({ t: 'tag', tag: geoTag({ id: 5, tagger: 'mayor' }) });
		expect(bot.world.geotags.get(5)?.tagger).toBe('mayor');
		ws.recv({ t: 'tag-gone', id: 5 });
		expect(bot.world.geotags.get(5)).toBeNull();
		expect(log).toEqual(['set 5', 'remove 5']);
	});
	// Red on: `tag` or `tag-gone` missing from onServerMessage's switch.

	it('against a server with no tags, ready resolves at once and supported is false', async () => {
		const { bot } = await joined({ tags: null });
		await bot.world.geotags.ready;
		expect(bot.world.geotags.supported).toBe(false);
		expect(bot.world.geotags.query()).toEqual([]);
	});
	// Red on: not calling beginSync(welcome.tags !== undefined) from WorldCore.reset (ready never resolves).
});

describe('writes and the store', () => {
	it('the tag is in the store when tag() resolves, whichever order the server sent the broadcast and the ack', async () => {
		const { bot, ws } = await joined();
		const events: number[] = [];
		bot.world.geotags.on('set', (t) => events.push(t.rev));
		const p1 = bot.tag({ type: 'road', key: 'a', box: [1, 64, 1, 2, 64, 1] });
		await flush();
		ackSet(ws, ws.of('tag-set')[0], 10, 1, true);
		await expect(p1.then(() => bot.world.geotags.get(10)?.key)).resolves.toBe('a');
		const p2 = bot.tag({ type: 'road', key: 'b', box: [1, 64, 3, 2, 64, 3] });
		await flush();
		const req = ws.of('tag-set')[1];
		const tag = ackSet(ws, req, 11, 1, false);
		await expect(p2.then(() => bot.world.geotags.get(11))).resolves.toEqual(tag);
		ws.recv({ t: 'tag', tag });
		expect(events).toEqual([1, 1]);
	});
	// Red on: not applying the ack's tag (get(11) is null when p2 resolves); no (id, rev) dedupe (the late broadcast
	// fires a third set); the broadcast not routed to the store (get(10) null).

	it('removeTag removes from the store on the ack even if tag-gone never came, and the late tag-gone is silent', async () => {
		const { bot, ws } = await joined({ pages: [[geoTag({ id: 5 })]] });
		const removed: number[] = [];
		bot.world.geotags.on('remove', (t) => removed.push(t.id));
		const p = bot.removeTag(5);
		await flush();
		ws.recv({ t: 'tag-ack', rid: ws.of('tag-rm')[0].rid, ok: true });
		await p;
		expect(bot.world.geotags.get(5)).toBeNull();
		ws.recv({ t: 'tag-gone', id: 5 });
		expect(removed).toEqual([5]);
	});
	// Red on: the ack path not calling store.gone (get(5) is still there); remove firing twice.

	it('removeTag of an id the server no longer has resolves and drops it from the store (no ghost)', async () => {
		const { bot, ws } = await joined({ pages: [[geoTag({ id: 5 })]] });
		const removed: number[] = [];
		bot.world.geotags.on('remove', (t) => removed.push(t.id));
		const p = bot.removeTag(5);
		await flush();
		ackErr(ws, ws.of('tag-rm')[0], 'no-such-tag');
		await expect(p).resolves.toBeUndefined();
		expect(bot.world.geotags.get(5)).toBeNull();
		expect(removed).toEqual([5]);
	});
	// Red on: the failure branch of onTagAck not calling store.gone for a tag-rm (get(5) is still there: the SDK says
	// "gone" and its own store disagrees); K1's no-such-tag branch in removeTag deleted (the promise rejects).

	it('updateTag sends the whole stored tag with the patch merged, and expectRev', async () => {
		const stored = geoTag({ id: 5, rev: 3, type: 'road-end', key: 't/e1/end', box: [1, 64, 1, 1, 64, 1], visible: true, label: 'End', data: { open: true, segment: 's1', stale: 1 } });
		const { bot, ws } = await joined({ pages: [[stored]] });
		const p = bot.updateTag(5, { data: { open: false, segment: 's1' } });
		await flush();
		const req = ws.of('tag-set')[0];
		expect(req).toEqual({
			t: 'tag-set', rid: expect.any(Number), id: 5, type: 'road-end', key: 't/e1/end', box: [1, 64, 1, 1, 64, 1],
			visible: true, label: 'End', data: { open: false, segment: 's1' }, expectRev: 3,
		});
		const tag = ackSet(ws, req, 5, 4);
		await expect(p).resolves.toEqual(tag);
		expect(bot.world.geotags.get(5)?.rev).toBe(4);
	});
	// Red on: expectRev omitted or read from a stale copy; visible / label / key not carried over (a total replace
	// would silently reset them to defaults); data merged instead of replaced; id missing.

	it('updateTag rejects stale without retrying, and no-such-tag without sending', async () => {
		const { bot, ws } = await joined({ pages: [[geoTag({ id: 5, rev: 3 })]] });
		const p = bot.updateTag(5, { label: 'x' });
		const settled = expect(p).rejects.toMatchObject({ err: 'stale' });
		await flush();
		ackErr(ws, ws.of('tag-set')[0], 'stale');
		await settled;
		await vi.advanceTimersByTimeAsync(100);
		expect(ws.of('tag-set')).toHaveLength(1);
		await expect(bot.updateTag(404, { label: 'x' })).rejects.toBeInstanceOf(TagError);
		await expect(bot.updateTag(404, { label: 'x' })).rejects.toMatchObject({ err: 'no-such-tag' });
		expect(ws.of('tag-set')).toHaveLength(1);
	});
	// Red on: an automatic retry after stale (second tag-set); reading the server for an unknown id.

	it('nameKey is the NFC, trimmed, lower-cased join name (the Go proto.NameKey rule)', async () => {
		const bot = client();
		const p = bot.connect({ world: 'world-1', name: '  ÉCOLE Bot ', skin: 'enderman' });
		expect(bot.nameKey).toBe('école bot');
		p.catch(() => {});
		bot.close();
	});
	// Red on: no normalize('NFC') at all (the test's name is decomposed: the accent stays a combining mark and never
	// matches the server's tagger), no trim, no toLowerCase. Removing just ONE of the two normalize calls is not
	// caught (the other still composes it); see the K2 instrument check.
});

describe('reconnect', () => {
	it('diffs the fresh list against the old one: no ghost, set for changes, remove for the vanished, a fresh ready', async () => {
		const t1 = geoTag({ id: 1, rev: 1, updated: 10 });
		const t2 = geoTag({ id: 2, rev: 1, updated: 10 });
		const t3 = geoTag({ id: 3, rev: 1, updated: 10 });
		const { bot, ws } = await joined({ pages: [[t1, t2, t3]] });
		const geotags = bot.world.geotags;
		const log: string[] = [];
		geotags.on('set', (t) => log.push(`set ${t.id} r${t.rev}`));
		geotags.on('remove', (t) => log.push(`remove ${t.id}`));
		const old = geotags.ready;
		const ws2 = await reconnect(ws, {}, null);
		ws2.recv({ t: 'tags', tags: [geoTag({ id: 1, rev: 1, updated: 10 }), geoTag({ id: 2, rev: 2, updated: 20 })], last: false });
		expect(geotags.ready).not.toBe(old);
		let ready = false;
		void geotags.ready.then(() => (ready = true));
		await flush();
		expect(ready).toBe(false);
		expect(ids(geotags.query())).toEqual([1, 2, 3]);
		ws2.recv({ t: 'tags', tags: [geoTag({ id: 4, rev: 1, updated: 30 })], last: true });
		await flush();
		expect(ready).toBe(true);
		expect(log).toEqual(['remove 3', 'set 2 r2', 'set 4 r1']);
		expect(ids(geotags.query())).toEqual([1, 2, 4]);
		expect(bot.world.geotags).toBe(geotags);
	});
	// Red on: the store not re-armed or not diffed on reconnect (id 3 stays: a ghost a road-linker would "fix");
	// beginSync not called from reset() on the second welcome; ready reused from the first sync (resolved too early).

	it('a connection lost between two pages keeps the old list and the next join completes it', async () => {
		const { bot, ws } = await joined({ pages: [[geoTag({ id: 1 })]] });
		const ws2 = await reconnect(ws, {}, null);
		ws2.recv({ t: 'tags', tags: [geoTag({ id: 9 })], last: false });
		// 1006, not 4003: `reconnect()` just closed with 4003, and two 4003 closes in a row are the fatal 4004 (spec §5).
		ws2.serverClose(1006);
		await vi.advanceTimersByTimeAsync(1000);
		await flush();
		expect(ids(bot.world.geotags.query())).toEqual([1]);
		// The second half: the next join completes the list (the 1006 close started a reconnect, whose socket is the last one).
		const ws3 = FakeWS.last;
		ws3.open();
		ws3.recv(welcome({ you: 3, tags: LIMITS }));
		ws3.recvBin(snapshot());
		ws3.recv({ t: 'tags', tags: [geoTag({ id: 1 }), geoTag({ id: 9 })], last: true });
		await flush();
		expect(ids(bot.world.geotags.query())).toEqual([1, 9]);
	});
	// Red on: the first-page tags applied eagerly (id 9 visible after the loss); a store that is not replaced by the next
	// complete list (the second expect: still [1]). The `abortSync()` call in
	// BotClient.onSocketState is NOT pinned here: the next welcome's `beginSync` starts a fresh buffer anyway, so
	// deleting that call changes nothing this test can see. `abortSync` itself is pinned by the store test "a sync
	// that is aborted before its last page…" (red when abortSync leaves the buffer in place).

	it('a reconnect to a server that dropped tags support empties the store and ready resolves', async () => {
		const { bot, ws } = await joined({ pages: [[geoTag({ id: 1 })]] });
		await reconnect(ws, { tags: undefined }, null);
		await bot.world.geotags.ready;
		expect(bot.world.geotags.supported).toBe(false);
		expect(bot.world.geotags.query()).toEqual([]);
		await expect(bot.tag({ type: 'road', box: [1, 64, 1, 1, 64, 1] })).rejects.toMatchObject({ err: 'unsupported' });
	});
	// Red on: tagLimits kept from the first welcome (writes go to a server that drops them) or the old list kept.
});
