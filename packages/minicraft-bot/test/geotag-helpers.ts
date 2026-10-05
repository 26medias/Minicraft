/** Shared helpers for the geotag tests: a joined bot over the fake socket, pages, acks, a reconnect. */
import { vi } from 'vitest';
import { BotClient, type BotClientOptions } from '../src/index';
import type { GeoTag, TagLimits } from '../../../src/net/protocol';
import type { GeoBox } from '../../../src/net/geotag-box';
import { FakeWS, LIMITS, geoTag, snapshot, welcome } from './fixtures';

export type Sent = Record<string, unknown>;

/** Call from `beforeEach`. */
export function setupFakes(): void {
	FakeWS.all = [];
	vi.useFakeTimers();
	// MpApi.listWorlds (the reconnect probe): a minimal answer, no real Response streams under fake timers.
	vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })));
}

/** Call from `afterEach`. */
export function teardownFakes(): void {
	vi.useRealTimers();
	vi.unstubAllGlobals();
}

export function client(over: Partial<BotClientOptions> = {}): BotClient {
	return new BotClient({ url: 'http://127.0.0.1:18080', token: 'e2e', WebSocket: FakeWS as never, editGapMs: 0, ...over });
}

/** Lets queued promise callbacks run. */
export async function flush(): Promise<void> {
	for (let i = 0; i < 20; i++) await Promise.resolve();
}

/** Sends the pages of a join: the last one carries `last: true`. */
export function sendPages(ws: FakeWS, pages: GeoTag[][]): void {
	pages.forEach((tags, i) => ws.recv({ t: 'tags', tags, last: i === pages.length - 1 }));
}

/**
 * Connects a bot: open, welcome, snapshot, then the tag pages. `tags` defaults to LIMITS (pass `null` for a
 * server without tags: no `welcome.tags`, no pages); `pages` defaults to one empty last page (pass `null` to
 * send none, e.g. to test the state before `last`).
 */
export async function joined(o: { over?: Partial<BotClientOptions>; tags?: TagLimits | null; pages?: GeoTag[][] | null } = {}): Promise<{ bot: BotClient; ws: FakeWS }> {
	const bot = client(o.over);
	const p = bot.connect({ world: 'world-1', name: 'Robo', skin: 'enderman' });
	const ws = FakeWS.last;
	const tags = o.tags === undefined ? LIMITS : o.tags;
	ws.open();
	ws.recv(welcome(tags ? { tags } : {}));
	ws.recvBin(snapshot());
	await p;
	if (tags && o.pages !== null) sendPages(ws, o.pages ?? [[]]);
	await flush();
	return { bot, ws };
}

/** The stored tag a server would build from a `tag-set` request. */
export function stored(req: Sent, id: number, rev = 1): GeoTag {
	return geoTag({
		id,
		rev,
		type: req.type as string,
		key: (req.key as string | undefined) ?? '',
		box: req.box as GeoBox,
		visible: (req.visible as boolean | undefined) ?? false,
		label: (req.label as string | undefined) ?? '',
		data: (req.data as Record<string, unknown> | undefined) ?? {},
	});
}

/** Acks a `tag-set` ok. `broadcast` first sends the `tag` frame the way the server does (before the ack). */
export function ackSet(ws: FakeWS, req: Sent, id: number, rev = 1, broadcast = true): GeoTag {
	const tag = stored(req, id, rev);
	if (broadcast) ws.recv({ t: 'tag', tag });
	ws.recv({ t: 'tag-ack', rid: req.rid, ok: true, tag });
	return tag;
}

/** Acks a request with an error code. */
export function ackErr(ws: FakeWS, req: Sent, err: string): void {
	ws.recv({ t: 'tag-ack', rid: req.rid, ok: false, err });
}

/**
 * A transient close (4003), the 1 s reconnect probe, then the new socket's welcome (`you: 2`, with `tags: LIMITS`
 * unless `over` says otherwise, e.g. `{ tags: undefined }`), the snapshot and the pages. `pages: null` sends none.
 * Never call it twice in one test without an edit echo in between: two 4003 closes in a row are the fatal 4004
 * (spec §5) and the bot goes `closed`. To lose a connection again in the same test, close with
 * `ws.serverClose(1006)`.
 */
export async function reconnect(ws: FakeWS, over: Parameters<typeof welcome>[0] = {}, pages: GeoTag[][] | null = [[]]): Promise<FakeWS> {
	ws.serverClose(4003);
	await vi.advanceTimersByTimeAsync(1000);
	await flush();
	const ws2 = FakeWS.last;
	ws2.open();
	ws2.recv(welcome({ you: 2, tags: LIMITS, ...over }));
	ws2.recvBin(snapshot());
	if (pages) sendPages(ws2, pages);
	await flush();
	return ws2;
}
