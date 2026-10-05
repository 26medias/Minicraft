// Geotags spec §3.5 / §5: the SDK's wire (hello, welcome.tags) and writes (tag, tagMany, removeTag) over a fake socket.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotConnectedError, TagError } from '../src/index';
import type { GeoBox } from '../../../src/net/geotag-box';
import { FakeWS, LIMITS, snapshot, welcome } from './fixtures';
import { ackErr, ackSet, client, flush, joined, reconnect, setupFakes, teardownFakes } from './geotag-helpers';
import { vi } from 'vitest';

beforeEach(setupFakes);
afterEach(teardownFakes);

const BOX: GeoBox = [10, 64, 10, 20, 64, 12];
const keyed = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'road', key: `k${i}`, box: [i, 64, 0, i, 64, 0] as GeoBox }));

describe('hello and welcome.tags', () => {
	it('sends tags: true in the hello, and the connect result carries welcome.tags', async () => {
		const bot = client();
		const p = bot.connect({ world: 'world-1', name: 'Robo', skin: 'enderman' });
		const ws = FakeWS.last;
		ws.open();
		ws.recv(welcome({ tags: LIMITS }));
		ws.recvBin(snapshot());
		const res = await p;
		expect(ws.sent[0]).toMatchObject({ t: 'hello', bot: true, tags: true });
		expect(res.tags).toEqual(LIMITS);
	});
	// Red on: `tags: welcome.tags ?? null` dropped from the connect result. (The hello's `tags: true` is sent by both
	// BotClient.open() and MpClient.onOpen, so this wire assertion pins the combined behaviour only.)

	it('against a welcome without tags: result.tags is null and every write rejects unsupported without sending', async () => {
		const { bot, ws } = await joined({ tags: null });
		await expect(bot.tag({ type: 'road', box: BOX })).rejects.toMatchObject({ name: 'TagError', err: 'unsupported' });
		const many = await bot.tagMany(keyed(2));
		expect(many.map((r) => !r.ok && r.err.err)).toEqual(['unsupported', 'unsupported']);
		await expect(bot.removeTag(5)).rejects.toMatchObject({ err: 'unsupported' });
		expect(ws.of('tag-set')).toEqual([]);
		expect(ws.of('tag-rm')).toEqual([]);
	});
	// Red on: removing the `if (!this.tagLimits)` guard in tagRequest (the frame goes out to a server that drops it
	// silently and the promise would hang to the timeout), or reading `unsupported` from anything but welcome.tags.
});

describe('tag()', () => {
	it('sends one tag-set with a rid and resolves with the stored tag from the ack', async () => {
		const { bot, ws } = await joined();
		const p = bot.tag({ type: 'road', key: 'town1/s1/seg', box: BOX, visible: true, label: 'Main St', data: { segment: 's1' } });
		await flush();
		const [req] = ws.of('tag-set');
		expect(req).toEqual({ t: 'tag-set', rid: expect.any(Number), type: 'road', key: 'town1/s1/seg', box: BOX, visible: true, label: 'Main St', data: { segment: 's1' } });
		const tag = ackSet(ws, req, 77);
		await expect(p).resolves.toEqual(tag);
	});
	// Red on: tagSetBody dropping a field (key, label, data); resolving with the request instead of the ack's tag;
	// the ack's rid not matched (resolving on any ack).

	it('sends only the fields the caller gave (a replace is total, so an omitted field is the server default)', async () => {
		const { bot, ws } = await joined();
		void bot.tag({ type: 'building', box: BOX });
		await flush();
		expect(ws.of('tag-set')[0]).toEqual({ t: 'tag-set', rid: expect.any(Number), type: 'building', box: BOX });
	});
	// Red on: tagSetBody defaulting visible: false / data: {} / key: '' into the frame (S2's "omitted = default" rule
	// is then untested on the wire, and an empty key would be sent as a key).

	it('rejects with a TagError carrying the ack err', async () => {
		const { bot, ws } = await joined();
		const p = bot.tag({ type: 'road', box: BOX });
		const settled = expect(p).rejects.toBeInstanceOf(TagError);
		const settled2 = expect(p).rejects.toMatchObject({ err: 'not-yours', name: 'TagError' });
		await flush();
		ackErr(ws, ws.of('tag-set')[0], 'not-yours');
		await settled;
		await settled2;
	});
	// Red on: rejecting with a plain Error, or with err defaulting to 'bad-msg' regardless of the ack.

	it('an ok ack without a tag rejects bad-msg; an ack for an unknown rid is ignored', async () => {
		const { bot, ws } = await joined();
		const p = bot.tag({ type: 'road', box: BOX });
		const settled = expect(p).rejects.toMatchObject({ err: 'bad-msg' });
		await flush();
		ws.recv({ t: 'tag-ack', rid: 9999, ok: false, err: 'full' });
		ws.recv({ t: 'tag-ack', rid: ws.of('tag-set')[0].rid, ok: true });
		await settled;
	});
	// Red on: resolving undefined as a GeoTag (a bot then reads tag.id of undefined); settling on an unknown rid.

	it('throws NotConnectedError before connect and after close; while reconnecting it rejects closed and sends nothing', async () => {
		expect(() => client().tag({ type: 'road', box: BOX })).toThrow(NotConnectedError);
		const { bot, ws } = await joined();
		ws.serverClose(4003);
		await flush();
		await expect(bot.tag({ type: 'road', box: BOX })).rejects.toMatchObject({ err: 'closed' });
		expect(ws.of('tag-set')).toEqual([]);
		bot.close();
		expect(() => bot.tag({ type: 'road', box: BOX })).toThrow(NotConnectedError);
	});
	// Red on: dropping assertConnected from tag(); or pumpTags ignoring send()'s false (the request would sit in
	// flight until the timeout instead of failing at once).
});

describe('tagMany()', () => {
	it('keeps at most 4 requests in flight and sends them in call order', async () => {
		const { bot, ws } = await joined();
		const p = bot.tagMany(keyed(10));
		await flush();
		let acked = 0;
		const keysSeen = (): string[] => ws.of('tag-set').map((m) => m.key as string);
		expect(keysSeen()).toEqual(['k0', 'k1', 'k2', 'k3']);
		while (acked < 10) {
			const reqs = ws.of('tag-set');
			expect(reqs.length - acked).toBeLessThanOrEqual(4);
			ackSet(ws, reqs[acked], 100 + acked);
			acked++;
			await flush();
			expect(ws.of('tag-set').length).toBe(Math.min(10, acked + 4));
		}
		const res = await p;
		expect(res.every((r) => r.ok)).toBe(true);
		expect(keysSeen()).toEqual(keyed(10).map((k) => k.key));
	});
	// Red on: the cap constant 4 raised or removed in pumpTags (10 frames go out at once; first expect fails);
	// the queue not FIFO (keysSeen out of order); a slot not freed on ack (the 5th frame never leaves).

	it('is capped across callers: ten concurrent tag() calls also keep 4 in flight', async () => {
		const { bot, ws } = await joined();
		const ps = keyed(10).map((k) => bot.tag(k));
		await flush();
		expect(ws.of('tag-set')).toHaveLength(4);
		for (let i = 0; i < 10; i++) {
			ackSet(ws, ws.of('tag-set')[i], 200 + i);
			await flush();
		}
		await Promise.all(ps);
		expect(ws.of('tag-set')).toHaveLength(10);
	});
	// Red on: putting the limiter inside tagMany instead of tagRequest (callers of tag() then bypass the cap).

	it('returns one result per item in input order, even when acks come back reversed or one fails', async () => {
		const { bot, ws } = await joined();
		const p = bot.tagMany(keyed(4));
		await flush();
		const reqs = ws.of('tag-set');
		ackSet(ws, reqs[3], 13);
		ackErr(ws, reqs[1], 'full');
		ackSet(ws, reqs[0], 10);
		ackSet(ws, reqs[2], 12);
		const res = await p;
		expect(res.map((r) => (r.ok ? r.tag.id : r.err.err))).toEqual([10, 'full', 12, 13]);
	});
	// Red on: results pushed in completion order (3, full, 10, 12); tagMany rejecting on the first failure
	// instead of reporting it per item.
});

describe('removeTag()', () => {
	it('sends tag-rm {rid, id} and resolves undefined; a refusal rejects with the err', async () => {
		const { bot, ws } = await joined();
		const p = bot.removeTag(5);
		await flush();
		const req = ws.of('tag-rm')[0];
		expect(req).toEqual({ t: 'tag-rm', rid: expect.any(Number), id: 5 });
		ws.recv({ t: 'tag-ack', rid: req.rid, ok: true });
		await expect(p).resolves.toBeUndefined();
		const q = bot.removeTag(6);
		const settled = expect(q).rejects.toMatchObject({ err: 'not-yours' });
		await flush();
		ackErr(ws, ws.of('tag-rm')[1], 'not-yours');
		await settled;
	});
	// Red on: sending tag-set for a removal, a missing id, or treating an ok ack with no tag as an error (as tag() does).

	it('resolves when the server answers no-such-tag (already gone: a retry after a lost ack lands here); any other refusal rejects', async () => {
		const { bot, ws } = await joined();
		const p = bot.removeTag(5);
		await flush();
		ackErr(ws, ws.of('tag-rm')[0], 'no-such-tag');
		await expect(p).resolves.toBeUndefined();
		const q = bot.removeTag(6);
		const settled = expect(q).rejects.toMatchObject({ err: 'denied' });
		await flush();
		ackErr(ws, ws.of('tag-rm')[1], 'denied');
		await settled;
	});
	// Red on: deleting the no-such-tag branch in removeTag (the first expect fails: the promise rejects), or
	// widening it to every error code (the second expect fails: `denied` resolves). Gate 2 ruling: the spec's
	// "a retrying SDK treats no-such-tag as done" lives here, so a producer's sweep never switches itself off on a retried removal.
});

describe('failure handling', () => {
	it('an ack that never comes rejects timeout, frees the slot, and a late ack is ignored', async () => {
		const { bot, ws } = await joined({ over: { tagTimeoutMs: 3000 } });
		const p = bot.tagMany(keyed(5));
		await flush();
		const first = ws.of('tag-set').slice(0, 4);
		expect(first).toHaveLength(4);
		await vi.advanceTimersByTimeAsync(3000);
		await flush();
		expect(ws.of('tag-set')).toHaveLength(5);
		ackSet(ws, first[0], 9);
		ackSet(ws, ws.of('tag-set')[4], 14);
		const res = await p;
		expect(res.map((r) => (r.ok ? 'ok' : r.err.err))).toEqual(['timeout', 'timeout', 'timeout', 'timeout', 'ok']);
	});
	// Red on: removing the setTimeout in pumpTags (the promise hangs; this test never resolves and times out at
	// 60 s); not calling pumpTags after a timeout (the 5th frame never leaves, length stays 4); a late ack
	// resolving an already-rejected request twice or throwing.

	it('rejects pending and queued requests closed when the socket is lost, and never re-sends them after the reconnect', { timeout: 2000 }, async () => {
		const { bot, ws } = await joined();
		const p = bot.tagMany(keyed(6));
		await flush();
		expect(ws.of('tag-set')).toHaveLength(4);
		const ws2 = await reconnect(ws);
		const res = await p;
		expect(res.map((r) => (r.ok ? 'ok' : r.err.err))).toEqual(['closed', 'closed', 'closed', 'closed', 'closed', 'closed']);
		expect(ws2.of('tag-set')).toEqual([]);
		const again = bot.tag({ type: 'road', box: BOX });
		await flush();
		expect(ws2.of('tag-set')).toHaveLength(1);
		ackSet(ws2, ws2.of('tag-set')[0], 5);
		await expect(again).resolves.toMatchObject({ id: 5 });
	});
	// Red on: not rejecting in-flight entries when the socket is lost (the promises hang, so the 2 s timeout on this test is what turns it red: without it vitest waits its 60 s default; and
	// the in-flight map keeps 4 slots so the new tag() is never sent: the last two expects fail); not clearing
	// the queue (the 2 queued items are sent on ws2); any auto-retry on reconnect (ws2.of('tag-set') not empty).

	it('close() rejects pending requests closed', async () => {
		const { bot, ws } = await joined();
		const p = bot.tag({ type: 'road', box: BOX });
		await flush();
		expect(ws.of('tag-set')).toHaveLength(1);
		const settled = expect(p).rejects.toMatchObject({ err: 'closed' });
		bot.close();
		await settled;
	});
	// Red on: failTags not called from teardown() (finish() leaves the promise pending; this test times out).
});
