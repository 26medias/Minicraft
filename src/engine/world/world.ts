import type { BlockId } from '../../data/blocks.data';
import { AIR, isLiquid } from '../../data/blocks.data';
import { Chunk } from './chunk';
import { WORLD_CHUNKS_X, WORLD_CHUNKS_Z, WRAP_X, LEGACY_HEIGHT, blocksPerChunk, inBounds, worldToChunk, indexOf, chunkIndexOrNeg, wrapX, wrapCx, type WorldHeight } from './coords';
import { generateChunk, worldProfile, worldWraps, NEWEST_GEN_VERSION } from './generation';
import { fillChunkLights } from './lighting';
import type { ChunkOverlay } from './overlay';
import type { EditKind } from '../../mods/types';

/** Shared by every bare chunk: zero-length light arrays are accepted by `Chunk.over`, and light writes to them are silent no-ops. */
const EMPTY16 = new Uint16Array(0);
const EMPTY8 = new Uint8Array(0);

// EditKind lives in src/mods/types.ts (one definition); the World re-exports it for the loop and the tests.
export type { EditKind };
/** An edit listener (mod system spec §7.3): called after a labelled write that changed the cell. x is canonical. */
export type EditListener = (x: number, y: number, z: number, oldId: BlockId, newId: BlockId, kind: EditKind) => void;

export type WorldOptions = { height?: WorldHeight; genVersion?: number; saveVersion?: 2 | 3 };

export class World {
	readonly seed: number;
	readonly height: WorldHeight;
	readonly genVersion: number;
	readonly saveVersion: 2 | 3;
	/** Planet spec §A1: worlds with genVersion >= 3 wrap east–west. Derived, never stored. */
	readonly wraps: boolean;
	/** Flat, indexed by exactly cx * WORLD_CHUNKS_Z + cz (spec §3.A). */
	private chunks: (Chunk | undefined)[] = new Array(WORLD_CHUNKS_X * WORLD_CHUNKS_Z);
	private count = 0;
	/** Called with (x,y,z) after every setBlock/setBlockFlow. null in solo. Never called by writeRemote. */
	onLocalWrite: ((x: number, y: number, z: number) => void) | null = null;
	/** Multiplayer overlay: applied to a chunk right after generation, before lighting. null in solo. */
	overlay: ChunkOverlay | null = null;
	/** Multiplayer sets this false: a modified chunk is evictable (generation + overlay rebuild it, spec §6). */
	modifiedPins = true;
	/**
	 * Kingdoms spec §6.2.6, the backstop: false refuses a local write (setBlock, setBlockFlow) to the canonical cell, which
	 * then changes nothing and is not sent. Set only in multiplayer; writeRemote never consults it. Every write path checks
	 * kingdoms explicitly first, so a refusal here is a missed check: logged once per path in dev.
	 */
	editGuard: ((x: number, y: number, z: number) => boolean) | null = null;
	private static guardWarned = new Set<string>();
	/**
	 * The event funnel (mod system spec §7.3). Empty in a world with no pack: setBlock and setBlockFlow then read no old id
	 * and build nothing. Copy-on-write, so a listener may unsubscribe itself while it is called.
	 */
	private editListeners: readonly EditListener[] = [];
	/** The kind of the write in progress, set by withKind. null = no kind: the write is not reported. */
	private editKind: EditKind | null = null;
	/** `editListeners.length !== 0 && editKind !== null`, kept up to date by its three writers: the hot path reads one field. */
	private reporting = false;

	constructor(seed: number, opts: WorldOptions = {}) {
		this.seed = seed;
		this.height = opts.height ?? LEGACY_HEIGHT;
		// Derived, not validated: a loaded record's own height is authoritative (spec §4).
		this.genVersion = opts.genVersion ?? (this.height === 256 ? 2 : 1);
		this.saveVersion = opts.saveVersion ?? 2;
		this.wraps = worldWraps(this.genVersion);
	}

	/** A brand-new world: newest generator, its height, saved as v3. This is the ONE place height and genVersion are checked against each other (spec §4: a stored record's height is authoritative, so the constructor never validates). */
	static create(seed: number): World {
		const { height } = worldProfile(NEWEST_GEN_VERSION);
		return new World(seed, { height, genVersion: NEWEST_GEN_VERSION, saveVersion: 3 });
	}

	inBounds(x: number, y: number, z: number): boolean {
		return inBounds(x, y, z, this.height);
	}

	/** Canonical x on a wrap world (fast path for in-range x); x itself otherwise. */
	canonX(x: number): number {
		return this.wraps && (x < 0 || x >= WRAP_X) ? wrapX(x) : x;
	}

	/** Planet spec §A1: the canonical cell (x wrapped on a wrap world, y/z checked), or null. Non-wrap: today's bounds check. */
	resolve(x: number, y: number, z: number): { x: number; y: number; z: number } | null {
		const cx = this.canonX(x);
		return inBounds(cx, y, z, this.height) ? { x: cx, y, z } : null;
	}

	private canonCx(cx: number): number {
		return this.wraps && (cx < 0 || cx >= WORLD_CHUNKS_X) ? wrapCx(cx) : cx;
	}

	/** Flat chunk index, or -1 outside the world. Wraps cx on a wrap world (the loop's only index source). */
	chunkIndexOf(cx: number, cz: number): number {
		return chunkIndexOrNeg(this.canonCx(cx), cz);
	}

	/** Bounds-checked: hot paths call this with out-of-range coordinates (DDA steps, neighbour scans). */
	getChunk(cx: number, cz: number): Chunk | undefined {
		cx = this.canonCx(cx);
		if (cx < 0 || cx >= WORLD_CHUNKS_X || cz < 0 || cz >= WORLD_CHUNKS_Z) return undefined;
		return this.chunks[cx * WORLD_CHUNKS_Z + cz];
	}

	getChunkByIndex(i: number): Chunk | undefined {
		return i < 0 || i >= this.chunks.length ? undefined : this.chunks[i];
	}

	ensureChunk(cx: number, cz: number): Chunk {
		cx = this.canonCx(cx);
		// Unchecked index on purpose: every caller passes chunkInWorld. The guard below is
		// live under vitest (import.meta.env.DEV === true) — an assertion, not dead code.
		if (import.meta.env?.DEV && (cx < 0 || cx >= WORLD_CHUNKS_X || cz < 0 || cz >= WORLD_CHUNKS_Z)) {
			throw new RangeError(`ensureChunk(${cx},${cz}) is outside the world`);
		}
		const i = cx * WORLD_CHUNKS_Z + cz;
		let c = this.chunks[i];
		if (!c) {
			c = new Chunk(cx, cz, this.height);
			generateChunk(c, this.seed, this.genVersion);
			// Before lighting (spec §6, G1: an overlay applied after fillChunkLights left a dug shaft at sky 0).
			if (this.overlay) this.overlay.applyTo(c);
			this.chunks[i] = c;
			this.count++;
			fillChunkLights(this, c);
		}
		return c;
	}

	/**
	 * Like `ensureChunk` (generate, apply the overlay, store), without light: no `fillChunkLights` and no light arrays
	 * (`chunk.lights.length === 0`). For the Node mod host (spec C C19): 132 KB and 3.6 ms per chunk against 320 KB and 28 ms. A bare
	 * chunk must be read through `getChunk` only; anything that reads its light (the renderer, `getBlock` on its neighbours' relight) must not see it.
	 */
	ensureChunkBare(cx: number, cz: number): Chunk {
		cx = this.canonCx(cx);
		if (import.meta.env?.DEV && (cx < 0 || cx >= WORLD_CHUNKS_X || cz < 0 || cz >= WORLD_CHUNKS_Z)) {
			throw new RangeError(`ensureChunkBare(${cx}, ${cz}) is outside the world`);
		}
		const i = cx * WORLD_CHUNKS_Z + cz;
		let c = this.chunks[i];
		if (!c) {
			c = Chunk.over(cx, cz, this.height, new Uint16Array(blocksPerChunk(this.height)), EMPTY16, EMPTY8);
			generateChunk(c, this.seed, this.genVersion);
			if (this.overlay) this.overlay.applyTo(c);
			this.chunks[i] = c;
			this.count++;
		}
		return c;
	}

	/** Eviction (spec §3.E). Returns false when nothing was there. */
	dropChunk(cx: number, cz: number): boolean {
		cx = this.canonCx(cx);
		const i = chunkIndexOrNeg(cx, cz);
		if (i < 0 || !this.chunks[i]) return false;
		this.chunks[i] = undefined;
		this.count--;
		// A dropped neighbour makes every retained chunk's shadows stale (spec §3.C.1 / §3.E): the caster
		// walks the 3×3, so re-dirty them and bump rev so an in-flight worker reply is discarded.
		for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
			const n = this.getChunk(cx + dx, cz + dz);
			if (n) { n.shadowsDirty = true; n.rev++; }
		}
		return true;
	}

	get chunkCount(): number {
		return this.count;
	}

	chunkInWorld(cx: number, cz: number): boolean {
		cx = this.canonCx(cx);
		return cx >= 0 && cx < WORLD_CHUNKS_X && cz >= 0 && cz < WORLD_CHUNKS_Z;
	}

	/** Hear every labelled block write that changes a cell (setBlock and setBlockFlow, never writeRemote). Returns the unsubscribe function. */
	addEditListener(fn: EditListener): () => void {
		this.editListeners = [...this.editListeners, fn];
		this.reporting = this.editKind !== null;
		return () => {
			this.editListeners = this.editListeners.filter((l) => l !== fn);
			this.reporting = this.editListeners.length !== 0 && this.editKind !== null;
		};
	}

	/**
	 * Run `fn` with writes labelled `kind`. Saves and restores the previous kind (try/finally), so a nested scope does
	 * not drop the outer kind from later writes. A write made outside every scope has no kind and is not reported.
	 */
	withKind<T>(kind: EditKind, fn: () => T): T {
		const prev = this.editKind;
		this.editKind = kind;
		this.reporting = this.editListeners.length !== 0;
		try {
			return fn();
		} finally {
			this.editKind = prev;
			this.reporting = prev !== null && this.editListeners.length !== 0;
		}
	}

	private emitEdit(x: number, y: number, z: number, oldId: BlockId, newId: BlockId): void {
		const kind = this.editKind!;
		for (const l of this.editListeners) {
			try {
				l(x, y, z, oldId, newId, kind);
			} catch (e) {
				console.error('World edit listener threw', e);
			}
		}
	}

	getBlock(x: number, y: number, z: number): BlockId {
		x = this.canonX(x);
		if (!this.inBounds(x, y, z)) return AIR;
		const { cx, cz, lx, lz } = worldToChunk(x, z);
		const c = this.ensureChunk(cx, cz);
		return c.get(lx, y, lz);
	}

	setBlock(x: number, y: number, z: number, id: BlockId): void {
		x = this.canonX(x);
		if (!this.inBounds(x, y, z)) return;
		if (this.editGuard && !this.editGuard(x, y, z)) return this.guardRefused('setBlock');
		const { cx, cz, lx, lz } = worldToChunk(x, z);
		const c = this.ensureChunk(cx, cz);
		// The funnel's only cost without a listener: this one field read. The old id is read only when someone will hear it.
		const report = this.reporting;
		const oldId = report ? c.get(lx, y, lz) : AIR;
		c.set(lx, y, lz, id);
		if (isLiquid(id)) c.hasLiquid = true;
		// Regular writes (player placement, world-gen, scheduler-AIR) carry no flow state:
		// any stale entry must go so the cell is treated as a source / non-liquid next tick.
		c.clearFluidMeta(lx, y, lz);
		// World-level writes represent game actions — mark modified even when the block
		// happens to match generation, so the save system persists the intent. Chunk.set
		// separately keeps `dirty` clean on true no-ops, so meshing cost isn't paid.
		c.modified = true;

		this.markLiquidFrontier(x, y, z);
		this.markLiquidFrontier(x + 1, y, z);
		this.markLiquidFrontier(x - 1, y, z);
		this.markLiquidFrontier(x, y + 1, z);
		this.markLiquidFrontier(x, y - 1, z);
		this.markLiquidFrontier(x, y, z + 1);
		this.markLiquidFrontier(x, y, z - 1);
		this.onLocalWrite?.(x, y, z);
		if (report && oldId !== id) this.emitEdit(x, y, z, oldId, id);
	}

	/** Scheduler-only: write a liquid voxel as flow with the given distance from source. */
	setBlockFlow(x: number, y: number, z: number, id: BlockId, distance: number): void {
		x = this.canonX(x);
		if (!this.inBounds(x, y, z)) return;
		if (this.editGuard && !this.editGuard(x, y, z)) return this.guardRefused('setBlockFlow');
		const { cx, cz, lx, lz } = worldToChunk(x, z);
		const c = this.ensureChunk(cx, cz);
		const report = this.reporting;
		const oldId = report ? c.get(lx, y, lz) : AIR;
		c.set(lx, y, lz, id);
		if (isLiquid(id)) c.hasLiquid = true;
		c.setFluidMeta(lx, y, lz, distance);
		c.modified = true;

		this.markLiquidFrontier(x, y, z);
		this.markLiquidFrontier(x + 1, y, z);
		this.markLiquidFrontier(x - 1, y, z);
		this.markLiquidFrontier(x, y + 1, z);
		this.markLiquidFrontier(x, y - 1, z);
		this.markLiquidFrontier(x, y, z + 1);
		this.markLiquidFrontier(x, y, z - 1);
		this.onLocalWrite?.(x, y, z);
		if (report && oldId !== id) this.emitEdit(x, y, z, oldId, id);
	}

	private guardRefused(path: string): void {
		if (!import.meta.env?.DEV || World.guardWarned.has(path)) return;
		World.guardWarned.add(path);
		console.warn(`World.${path}: editGuard refused a local write (a kingdom check is missing upstream)`);
	}

	/**
	 * Remote (server-sequenced) write: setBlock/setBlockFlow semantics — liquid frontier wake included (spec §6,
	 * G1: without the wake water froze when its simulating client left) — but never the onLocalWrite hook.
	 * Returns false when the chunk isn't loaded (the caller already updated the overlay) or nothing changed.
	 * Never calls ensureChunk (G1: 27–51 ms per chunk, and the chunk would be pinned).
	 */
	writeRemote(x: number, y: number, z: number, id: BlockId, fluid: number): boolean {
		x = this.canonX(x);
		if (!this.inBounds(x, y, z)) return false;
		const { cx, cz, lx, lz } = worldToChunk(x, z);
		const c = this.getChunk(cx, cz);
		if (!c) return false;
		const i = indexOf(lx, y, lz);
		const oldFluid = c.fluidMeta.get(i) ?? 0;
		if (c.blocks[i] === id && oldFluid === fluid) return false;
		c.set(lx, y, lz, id);
		if (isLiquid(id)) c.hasLiquid = true;
		if (fluid === 0) c.fluidMeta.delete(i);
		else c.fluidMeta.set(i, fluid);
		// Spec §6: a meta-only change (same id, new flow distance) must still remesh.
		if (oldFluid !== fluid) {
			c.dirty = true;
			c.rev++;
		}
		c.modified = true;

		this.markLiquidFrontier(x, y, z);
		this.markLiquidFrontier(x + 1, y, z);
		this.markLiquidFrontier(x - 1, y, z);
		this.markLiquidFrontier(x, y + 1, z);
		this.markLiquidFrontier(x, y - 1, z);
		this.markLiquidFrontier(x, y, z + 1);
		this.markLiquidFrontier(x, y, z - 1);
		return true;
	}

	markLiquidFrontier(x: number, y: number, z: number): void {
		x = this.canonX(x);
		if (!this.inBounds(x, y, z)) return;
		const { cx, cz, lx, lz } = worldToChunk(x, z);
		const c = this.getChunk(cx, cz);
		if (!c) return;
		const id = c.get(lx, y, lz);
		if (isLiquid(id)) {
			c.liquidFrontier.add(indexOf(lx, y, lz));
		}
	}

	*allChunks(): Iterable<Chunk> {
		for (const c of this.chunks) if (c) yield c;
	}

	modifiedChunks(): Chunk[] {
		const out: Chunk[] = [];
		for (const c of this.chunks) if (c && c.modified) out.push(c);
		return out;
	}

	neighbors(c: Chunk): { px?: Chunk; nx?: Chunk; pz?: Chunk; nz?: Chunk } {
		return {
			px: this.chunkInWorld(c.cx + 1, c.cz) ? this.ensureChunk(c.cx + 1, c.cz) : undefined,
			nx: this.chunkInWorld(c.cx - 1, c.cz) ? this.ensureChunk(c.cx - 1, c.cz) : undefined,
			pz: this.chunkInWorld(c.cx, c.cz + 1) ? this.ensureChunk(c.cx, c.cz + 1) : undefined,
			nz: this.chunkInWorld(c.cx, c.cz - 1) ? this.ensureChunk(c.cx, c.cz - 1) : undefined,
		};
	}
}
