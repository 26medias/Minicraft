/**
 * The light-free chunk windows of the Node mod host (spec C section 7.4, C19).
 *
 * A window is every chunk within `radius` blocks (default 80, wrap-aware) of an owner's anchor (his treasure): about 100 chunks. The
 * host builds them with `World.ensureChunkBare` (no light, 132 KB and 3.6 ms a chunk) so the rules can read the ground around a
 * treasure through `worldReads`. Rules code never builds a chunk: a cell outside every window reads -1.
 *
 * - `pump(tickStartMs)` is the loader. It starts another chunk only while the tick has used less than `budgetMs` (default 6 ms), and it
 *   starts at least one chunk per call when a window is incomplete. The worst slot is then about 6 + 13 ms.
 * - Windows overlap (two treasures near each other). A chunk has a reference count and is dropped only when no window needs it.
 * - A window is dropped `dropAfterMs` (default 60 s) after its owner left `setAnchors`. A treasure that moves frees the old place at once.
 * - Only chunks this class built are dropped. A chunk that was already in the world stays.
 */
import type { World } from '../../../src/engine/world/world';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z, WORLD_CHUNKS_X, WORLD_CHUNKS_Z, wrapCx } from '../../../src/engine/world/coords';

export type WindowOpts = { radius?: number /*80*/; budgetMs?: number /*6*/; dropAfterMs?: number /*60_000*/; now?: () => number };

type Anchor = { x: number; z: number };
type Win = {
	anchor: Anchor;
	/** The in-world chunks of the window as [cx, cz] (cx canonical), nearest to the anchor first. */
	chunks: Array<[number, number]>;
	/** The first chunk of `chunks` that is not known built yet. */
	next: number;
	/** `now()` at the first `setAnchors` that lacked this owner, or null while he is present. */
	missingSince: number | null;
};

const idx = (cx: number, cz: number): number => cx * WORLD_CHUNKS_Z + cz;

/** The distance from `a` to the closed interval [lo, hi]; 0 inside it. */
const gap = (a: number, lo: number, hi: number): number => (a < lo ? lo - a : a > hi ? a - hi : 0);

export class ChunkWindows {
	private readonly radius: number;
	private readonly budgetMs: number;
	private readonly dropAfterMs: number;
	private readonly now: () => number;
	private readonly windows = new Map<string, Win>();
	/** Chunk index -> number of windows that need it. */
	private readonly refs = new Map<number, number>();
	/** The chunks this class built (the only ones it may drop). */
	private readonly built = new Set<number>();
	private turn = 0;

	constructor(private readonly world: World, opts: WindowOpts = {}) {
		this.radius = opts.radius ?? 80;
		this.budgetMs = opts.budgetMs ?? 6;
		this.dropAfterMs = opts.dropAfterMs ?? 60_000;
		this.now = opts.now ?? (() => performance.now());
	}

	/**
	 * One anchor per owner key. An owner that is missing now starts the drop clock; one that is back stops it. An owner whose anchor moved
	 * gets a new window, and the chunks of the old one that the new one does not need are freed now.
	 */
	setAnchors(anchors: ReadonlyMap<string, Anchor>): void {
		for (const [owner, a] of anchors) {
			const x = this.world.canonX(Math.floor(a.x)), z = Math.floor(a.z);
			const have = this.windows.get(owner);
			if (have !== undefined && have.anchor.x === x && have.anchor.z === z) {
				have.missingSince = null;
				continue;
			}
			const next = this.makeWindow({ x, z });
			for (const [cx, cz] of next.chunks) this.refs.set(idx(cx, cz), (this.refs.get(idx(cx, cz)) ?? 0) + 1);
			if (have !== undefined) this.release(have);
			this.windows.set(owner, next);
		}
		const t = this.now();
		for (const [owner, w] of this.windows) {
			if (!anchors.has(owner) && w.missingSince === null) w.missingSince = t;
		}
	}

	/** Builds chunks while `now() - tickStartMs < budgetMs`, at least one when a window is incomplete. Drops the windows that are due. Returns the count built. */
	pump(tickStartMs: number): number {
		const t = this.now();
		for (const [owner, w] of [...this.windows]) {
			if (w.missingSince !== null && t - w.missingSince >= this.dropAfterMs) {
				this.windows.delete(owner);
				this.release(w);
			}
		}
		const list = [...this.windows.values()];
		let built = 0;
		if (list.length === 0) return 0;
		for (;;) {
			let progressed = false;
			for (let k = 0; k < list.length; k++) {
				const w = list[(this.turn + k) % list.length];
				if (!this.advance(w)) continue;
				if (built >= 1 && this.now() - tickStartMs >= this.budgetMs) {
					this.turn++;
					return built;
				}
				const [cx, cz] = w.chunks[w.next++];
				if (this.world.getChunk(cx, cz) === undefined) {
					this.world.ensureChunkBare(cx, cz);
					this.built.add(idx(cx, cz));
					built++;
				}
				progressed = true;
				break;
			}
			if (!progressed) break;
		}
		this.turn++;
		return built;
	}

	/** True when the chunk that holds the cell is in some window (built or not yet). `x` is canonical. */
	covers(x: number, z: number): boolean {
		return this.refs.has(idx(Math.floor(x / CHUNK_SIZE_X), Math.floor(z / CHUNK_SIZE_Z)));
	}

	/** True when every in-world chunk of the owner's window is built. False for an unknown owner. */
	complete(owner: string): boolean {
		const w = this.windows.get(owner);
		return w !== undefined && !this.advance(w);
	}

	/** Drops every chunk this class built. */
	dispose(): void {
		for (const i of this.built) this.world.dropChunk(Math.floor(i / WORLD_CHUNKS_Z), i % WORLD_CHUNKS_Z);
		this.built.clear();
		this.refs.clear();
		this.windows.clear();
	}

	/** Skips chunks that exist already; true while the window still has a chunk to build. */
	private advance(w: Win): boolean {
		while (w.next < w.chunks.length && this.world.getChunk(w.chunks[w.next][0], w.chunks[w.next][1]) !== undefined) w.next++;
		return w.next < w.chunks.length;
	}

	private makeWindow(anchor: Anchor): Win {
		const r = this.radius, wraps = this.world.wraps;
		const cx0 = Math.floor((anchor.x - r) / CHUNK_SIZE_X), cx1 = Math.floor((anchor.x + r) / CHUNK_SIZE_X);
		const cz0 = Math.floor((anchor.z - r) / CHUNK_SIZE_Z), cz1 = Math.floor((anchor.z + r) / CHUNK_SIZE_Z);
		const found: Array<{ cx: number; cz: number; near: number; d: number }> = [];
		for (let ux = cx0; ux <= cx1; ux++) {
			if (!wraps && (ux < 0 || ux >= WORLD_CHUNKS_X)) continue;
			for (let cz = cz0; cz <= cz1; cz++) {
				if (cz < 0 || cz >= WORLD_CHUNKS_Z) continue;
				// The distance to the nearest cell of the chunk, with the unwrapped cx, so a window crosses the seam.
				const dx = gap(anchor.x, ux * CHUNK_SIZE_X, ux * CHUNK_SIZE_X + CHUNK_SIZE_X - 1);
				const dz = gap(anchor.z, cz * CHUNK_SIZE_Z, cz * CHUNK_SIZE_Z + CHUNK_SIZE_Z - 1);
				if (dx * dx + dz * dz > r * r) continue;
				const mx = ux * CHUNK_SIZE_X + CHUNK_SIZE_X / 2 - anchor.x, mz = cz * CHUNK_SIZE_Z + CHUNK_SIZE_Z / 2 - anchor.z;
				found.push({ cx: wraps ? wrapCx(ux) : ux, cz, near: dx * dx + dz * dz, d: mx * mx + mz * mz });
			}
		}
		found.sort((a, b) => a.near - b.near || a.d - b.d); // the chunk that holds the anchor first
		return { anchor, chunks: found.map((f) => [f.cx, f.cz] as [number, number]), next: 0, missingSince: null };
	}

	/** One window gives up its chunks: a chunk nobody needs any more, and that this class built, is dropped. */
	private release(w: Win): void {
		for (const [cx, cz] of w.chunks) {
			const i = idx(cx, cz);
			const n = (this.refs.get(i) ?? 0) - 1;
			if (n > 0) { this.refs.set(i, n); continue; }
			this.refs.delete(i);
			if (this.built.delete(i)) this.world.dropChunk(cx, cz);
		}
	}
}
