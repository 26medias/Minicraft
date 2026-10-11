/**
 * The seam between a mod host and the network, in memory (spec C section 7, C38). `ModLink` is the exact shape `ModClient` implements and
 * `NodePort` calls. There is ONE edit path: the host writes its local world inside `withKind('mod')`, and the link sends what the world
 * recorded as `edit` frames. There is no raw `edit(ops)` here, so no code can build a second `edit` frame.
 *
 * `createLoopback(world)` is the test double: it keeps every frame the link would send in `server.frames`, and answers a `lose` only when the
 * test says so (`server.ackNext`). With a world it reuses the real `MpSync` for the edit half (record on the world's `onLocalWrite`, one
 * batch of at most 2,000 ops per `edit` frame), so a test sees the frames the real client would send. Without a world, edits stay empty.
 *
 * Imported by tests only; the game never imports it.
 */
import type { World } from '../engine/world/world';
import { MpSync } from '../net/mp-sync';
import type { Op } from '../net/protocol';

export interface ModLink {
	/**
	 * Sends what the world recorded since the last call, as `edit` frames of at most 2,000 ops. In ModClient this is `MpSync.flushFrame()`
	 * (not `MpSync.flush()`, which sends the extras); the writes got there through world.onLocalWrite when NodePort wrote inside withKind('mod').
	 */
	flushEdits(): void;
	/** One `mod` frame: the tick number, the encoded events, and the player they are for (absent: everybody). */
	mod(n: number, ev: unknown[], to?: number): void;
	/** `mod-set`: a storage write. The link allocates the request id. */
	set(scope: string, key: string, value: unknown): void;
	/** `mod-lose`: the treasure of `owner` falls. The link keeps `onAck` until the server answers. */
	lose(owner: string, cells: Array<[number, number, number]>, note: string | undefined, onAck: (r: { ok: boolean; err?: string }) => void): void;
}

export type LoopbackServer = {
	frames: {
		edits: Op[][];
		mods: { n: number; to?: number; ev: unknown[] }[];
		sets: { scope: string; key: string; value: unknown }[];
		loses: { owner: string; cells: Array<[number, number, number]>; note?: string }[];
	};
	/** Answers the oldest open `lose`. Throws when none is open: a test that acks twice has a bug. */
	ackNext(r: { ok: boolean; err?: string }): void;
};

const NO_STORAGE: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

export function createLoopback(world?: World): { link: ModLink; server: LoopbackServer } {
	const frames: LoopbackServer['frames'] = { edits: [], mods: [], sets: [], loses: [] };
	const open: Array<(r: { ok: boolean; err?: string }) => void> = [];
	let sync: MpSync | null = null;
	if (world !== undefined) {
		sync = new MpSync(world, null, (msg) => {
			const m = msg as { t?: string; ops?: Op[] };
			if (m.t === 'edit' && m.ops !== undefined) frames.edits.push(m.ops);
		}, () => ({}), NO_STORAGE);
		world.onLocalWrite = sync.record;
	}
	const link: ModLink = {
		flushEdits: () => { sync?.flushFrame(); },
		mod: (n, ev, to) => { frames.mods.push(to === undefined ? { n, ev } : { n, to, ev }); },
		set: (scope, key, value) => { frames.sets.push({ scope, key, value }); },
		lose: (owner, cells, note, onAck) => {
			frames.loses.push(note === undefined ? { owner, cells } : { owner, cells, note });
			open.push(onAck);
		},
	};
	const server: LoopbackServer = {
		frames,
		ackNext: (r) => {
			const cb = open.shift();
			if (cb === undefined) throw new Error('ackNext: no mod-lose is waiting for an answer');
			cb(r);
		},
	};
	return { link, server };
}
