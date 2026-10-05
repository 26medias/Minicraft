/**
 * The bot's view of the world's geotags (geotags spec §5). The server sends the whole list as `tags` pages
 * after the snapshot, then live `tag` / `tag-gone` frames. The store keeps the list, answers wrap-aware
 * queries, and on every (re)join swaps the list atomically at the `last` page, firing `set` / `remove` for
 * what changed, so a bot never keeps a ghost. Pure: no sockets, no engine.
 */
import type { GeoTag } from '../../../src/net/protocol';
import { boxOverlaps, splitSeam, type GeoBox } from '../../../src/net/geotag-box';
import type { TagInput } from './geotag-wire';

/** All fields optional and ANDed. `tagger` is the tagger's NameKey (`BotClient.nameKey` for the bot's own). */
export type TagFilter = {
	type?: string;
	tagger?: string;
	visible?: boolean;
	key?: string;
	keyPrefix?: string;
	/** Tags whose box overlaps this box (3D, across the east–west seam too). */
	within?: GeoBox;
	/** Tags whose box is within `r` cells (Euclidean, wrap-aware) of the cell (floor x, floor y, floor z); 0 inside the box. */
	near?: { x: number; y: number; z: number; r: number };
};

/** What `updateTag` changes: any field of a `TagInput`; `data` replaces the stored data. */
export type TagPatch = Partial<TagInput>;

export type GeotagEvents = {
	/** A tag was created or replaced (`prev` null for a new one). On a join, every tag of the first list. */
	set: (tag: GeoTag, prev: GeoTag | null) => void;
	/** A tag is gone (the last known state). */
	remove: (tag: GeoTag) => void;
};

/** `world.geotags`: read-only. Do not mutate the tags it returns. */
export interface GeotagView {
	/** The tag with this id, or null. */
	get(id: number): GeoTag | null;
	/** Matching tags, ascending id. Before `ready` the answer comes from an empty list and the SDK warns once. */
	query(filter?: TagFilter): GeoTag[];
	/** Tags whose `data.refs` contains `id`, ascending id. */
	referencing(id: number): GeoTag[];
	/** The matching tag whose box is closest to the cell (floor x, y, z), ties by lowest id; null when none. */
	nearest(point: { x: number; y: number; z: number }, filter?: TagFilter): GeoTag | null;
	/**
	 * Resolves when the current list is complete (the `last` page). A getter: every reconnect re-arms it, so after
	 * the `'reconnect'` event it waits for the fresh list. Resolves at once when the server has no geotags.
	 */
	readonly ready: Promise<void>;
	/** True once a complete list has been received (or the server has no geotags). */
	readonly loaded: boolean;
	/** False when the server's `welcome` had no `tags` (old server): the list stays empty, writes reject `unsupported`. */
	readonly supported: boolean;
	/** Subscribes; returns the unsubscribe. A listener that throws is logged and does not stop the others. */
	on<K extends keyof GeotagEvents>(event: K, cb: GeotagEvents[K]): () => void;
}

/** Cells between cell coordinate `c` and the cell interval [a, b) on the 512-cell ring (0 inside). */
function ringGap(c: number, a: number, b: number): number {
	let best = Infinity;
	for (const shift of [-512, 0, 512]) {
		const p = c + shift;
		const g = p < a ? a - p : p > b - 1 ? p - (b - 1) : 0;
		if (g < best) best = g;
	}
	return best;
}

function lineGap(c: number, a: number, b: number): number {
	return c < a ? a - c : c > b ? c - b : 0;
}

/** Squared distance in cells from the cell (cx, cy, cz) (cx canonical) to the box. */
function boxDist2(box: GeoBox, cx: number, cy: number, cz: number): number {
	let dx = Infinity;
	for (const [from, to] of splitSeam(box)) dx = Math.min(dx, ringGap(cx, from, to));
	const dy = lineGap(cy, box[1], box[4]);
	const dz = lineGap(cz, box[2], box[5]);
	return dx * dx + dy * dy + dz * dz;
}

function cellOf(p: { x: number; y: number; z: number }): [number, number, number] {
	return [(((Math.floor(p.x) % 512) + 512) % 512), Math.floor(p.y), Math.floor(p.z)];
}

/** The ids in `data.refs` (only integers; anything else is ignored). */
function refsOf(tag: GeoTag | null): number[] {
	const r = tag?.data?.refs;
	return Array.isArray(r) ? r.filter((v): v is number => Number.isInteger(v)) : [];
}

export class GeotagStore {
	private tags = new Map<number, GeoTag>();
	/** id → ids of the tags whose data.refs contains it. */
	private refIndex = new Map<number, Set<number>>();
	/** The list being assembled from pages (a sync in progress), else null. */
	private incoming: Map<number, GeoTag> | null = null;
	private readyPromise!: Promise<void>;
	/** Non-null while the current ready promise is unresolved. */
	private readyResolve: (() => void) | null = null;
	private isLoaded = false;
	private isSupported = false;
	private warned = false;
	private readonly listeners: { [K in keyof GeotagEvents]: Set<GeotagEvents[K]> } = { set: new Set(), remove: new Set() };
	readonly view: GeotagView;

	constructor() {
		this.armReady();
		// Arrow functions keep `this` (an `const self = this` alias fails the repo's no-this-alias lint); the three live
		// properties are getters over the store, added with defineProperties.
		const view = {
			get: (id: number) => this.read(() => this.tags.get(id) ?? null),
			query: (f: TagFilter = {}) => this.read(() => this.select(f)),
			referencing: (id: number) => this.read(() => [...(this.refIndex.get(id) ?? [])].sort((a, b) => a - b).map((i) => this.tags.get(i)!)),
			nearest: (p: { x: number; y: number; z: number }, f: TagFilter = {}) => this.read(() => this.closest(p, f)),
			on: <K extends keyof GeotagEvents>(event: K, cb: GeotagEvents[K]) => {
				const set = this.listeners[event] as Set<unknown>;
				set.add(cb);
				return () => {
					set.delete(cb);
				};
			},
		};
		this.view = Object.defineProperties(view, {
			ready: { get: () => this.readyPromise, enumerable: true },
			loaded: { get: () => this.isLoaded, enumerable: true },
			supported: { get: () => this.isSupported, enumerable: true },
		}) as GeotagView;
	}

	/** A new connection's welcome: start assembling the list. `supported` false: the server has no geotags. */
	beginSync(supported: boolean): void {
		this.isSupported = supported;
		if (!supported) {
			this.incoming = null;
			this.commit(new Map());
			return;
		}
		this.incoming = new Map();
		if (this.readyResolve === null) this.armReady();
	}

	/** The socket was lost before the last page: drop what was buffered; the old list stays. */
	abortSync(): void {
		this.incoming = null;
	}

	/** A `tags` page. Ignored when no sync is open. The list is swapped in at `last`. */
	page(tags: GeoTag[], last: boolean): void {
		if (!this.incoming) return;
		for (const t of tags) this.incoming.set(t.id, t);
		if (!last) return;
		const next = this.incoming;
		this.incoming = null;
		this.commit(next);
	}

	/** A live `tag` (or an ok ack): applied when it is newer than what the store holds ((id, rev) dedupe). */
	upsert(tag: GeoTag): void {
		if (this.incoming) {
			const o = this.incoming.get(tag.id);
			if (!o || tag.rev > o.rev) this.incoming.set(tag.id, tag);
			return;
		}
		const old = this.tags.get(tag.id) ?? null;
		if (old && tag.rev <= old.rev) return;
		this.tags.set(tag.id, tag);
		this.unindex(old);
		this.index(tag);
		this.emit('set', tag, old);
	}

	/** A live `tag-gone` (or an ok `tag-rm` ack). */
	gone(id: number): void {
		if (this.incoming) {
			this.incoming.delete(id);
			return;
		}
		const old = this.tags.get(id);
		if (!old) return;
		this.tags.delete(id);
		this.unindex(old);
		this.emit('remove', old);
	}

	// ── internals ──

	private armReady(): void {
		this.readyPromise = new Promise<void>((resolve) => {
			this.readyResolve = resolve;
		});
	}

	/** Swaps in a complete list and reports the difference, then resolves ready. */
	private commit(next: Map<number, GeoTag>): void {
		const prev = this.tags;
		const changed: Array<[GeoTag, GeoTag | null]> = [];
		for (const [id, t] of next) {
			const o = prev.get(id) ?? null;
			if (o && o.rev === t.rev && o.updated === t.updated) next.set(id, o);
			else changed.push([t, o]);
		}
		const removed = [...prev.values()].filter((t) => !next.has(t.id));
		this.tags = next;
		this.refIndex = new Map();
		for (const t of next.values()) this.index(t);
		this.isLoaded = true;
		removed.sort((a, b) => a.id - b.id);
		changed.sort((a, b) => a[0].id - b[0].id);
		for (const t of removed) this.emit('remove', t);
		for (const [t, o] of changed) this.emit('set', t, o);
		const done = this.readyResolve;
		this.readyResolve = null;
		done?.();
	}

	private index(tag: GeoTag | null): void {
		if (!tag) return;
		for (const r of refsOf(tag)) {
			let s = this.refIndex.get(r);
			if (!s) this.refIndex.set(r, (s = new Set()));
			s.add(tag.id);
		}
	}

	private unindex(tag: GeoTag | null): void {
		if (!tag) return;
		for (const r of refsOf(tag)) {
			const s = this.refIndex.get(r);
			s?.delete(tag.id);
			if (s && s.size === 0) this.refIndex.delete(r);
		}
	}

	/** Wraps a read: before the first complete list, say once that the answer is partial. */
	private read<T>(fn: () => T): T {
		if (!this.isLoaded && !this.warned) {
			this.warned = true;
			console.warn('minicraft-bot: world.geotags was read before world.geotags.ready: the list is still loading, so this answer is partial. await world.geotags.ready first.');
		}
		return fn();
	}

	private matches(t: GeoTag, f: TagFilter): boolean {
		if (f.type !== undefined && t.type !== f.type) return false;
		if (f.tagger !== undefined && t.tagger !== f.tagger) return false;
		if (f.visible !== undefined && t.visible !== f.visible) return false;
		if (f.key !== undefined && t.key !== f.key) return false;
		if (f.keyPrefix !== undefined && !t.key.startsWith(f.keyPrefix)) return false;
		if (f.within !== undefined && !boxOverlaps(t.box, f.within)) return false;
		if (f.near !== undefined) {
			const [cx, cy, cz] = cellOf(f.near);
			if (boxDist2(t.box, cx, cy, cz) > f.near.r * f.near.r) return false;
		}
		return true;
	}

	private select(f: TagFilter): GeoTag[] {
		const out: GeoTag[] = [];
		for (const t of this.tags.values()) if (this.matches(t, f)) out.push(t);
		return out.sort((a, b) => a.id - b.id);
	}

	private closest(p: { x: number; y: number; z: number }, f: TagFilter): GeoTag | null {
		const [cx, cy, cz] = cellOf(p);
		let best: GeoTag | null = null;
		let bestD = Infinity;
		for (const t of this.select(f)) {
			const d = boxDist2(t.box, cx, cy, cz);
			if (d < bestD) {
				best = t;
				bestD = d;
			}
		}
		return best;
	}

	private emit<K extends keyof GeotagEvents>(event: K, ...args: Parameters<GeotagEvents[K]>): void {
		for (const cb of [...this.listeners[event]] as Array<(...a: Parameters<GeotagEvents[K]>) => void>) {
			try {
				cb(...args);
			} catch (err) {
				console.error(`minicraft-bot: a geotags '${event}' listener threw`, err);
			}
		}
	}
}
