/**
 * BotWorld (spec §6, §12a): the bot's live world model, the same `World` + `ChunkOverlay` pair the game
 * uses, fed by the same code paths (snapshot, `MpSync`'s echo rule, `applyRemoteOps`).
 * - Chunks are generated on first read: about 30 ms for the first chunk, then roughly 2–9 ms per
 *   chunk (synchronous). The whole 1,024-chunk world is about 6.5 s and ~350 MB — about the
 *   server's 6 s silence limit, so never scan the whole world in one synchronous call.
 * - The bot runs no liquid scheduler and no TNT: the kids' clients simulate liquids.
 * - Every public coordinate API floors x, y, z.
 */
import { World } from '../../../src/engine/world/world';
import { ChunkOverlay } from '../../../src/engine/world/overlay';
import { applyRemoteOp, applyRemoteOps } from '../../../src/engine/world/apply-remote';
import { Chunk } from '../../../src/engine/world/chunk';
import { generateChunk } from '../../../src/engine/world/generation';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z, chunkIndex, chunkIndexOrNeg, indexOf, worldToChunk, wrapCx, type WorldHeight } from '../../../src/engine/world/coords';
import { AIR, BLOCKS, BLOCK_BY_NAME, isLiquid as isLiquidId, isSolid as isSolidId } from '../../../src/data/blocks.data';
import { MpSync, type StorageLike } from '../../../src/net/mp-sync';
import { planDenyRestore } from '../../../src/net/deny';
import { decodeSnapshot } from '../../../src/net/snapshot';
import { colorToInt, intToColor, type DenyMsg, type EditOut, type Op, type Welcome } from '../../../src/net/protocol';
import { raycastVoxel as gameRaycast, type VoxelHit } from '../../../src/engine/input/raycast';
import { isItemOnly } from '../../../src/mods/variants';
import { resolveMpSpawn } from '../../../src/game/mp-spawn';
import type { Spawn } from '../../../src/net/protocol';
import { GeotagStore, type GeotagView } from './geotags';

/**
 * A pose. `y` is the FEET (the eye is `y + EYE_HEIGHT`). `yaw` in radians, forward = (−sin yaw, 0, −cos yaw),
 * so facing a target takes `yaw = atan2(−dx, −dz)`. `pitch` in radians, positive looks up, within ±π/2.
 */
export type Pose = { x: number; y: number; z: number; yaw: number; pitch: number };

/** A cell or point in world coordinates. */
export type Vec3 = { x: number; y: number; z: number };

/**
 * `oldId` is null when the chunk wasn't generated yet (the change is kept for when it is). `by` is the
 * author's player id: the bot's own `you` for its own writes.
 */
export type BlockChangeListener = (x: number, y: number, z: number, oldId: number | null, newId: number, by: number) => void;

const LAMP_ID = BLOCK_BY_NAME['lamp'].id;
/** `region` and `findNearest` bound: 32 per side (at most 25 chunks, ≈ 0.25 s of generation). */
const MAX_SIDE = 32;

class MemStorage implements StorageLike {
	private m = new Map<string, string>();
	getItem(k: string): string | null {
		return this.m.get(k) ?? null;
	}
	setItem(k: string, v: string): void {
		this.m.set(k, v);
	}
	removeItem(k: string): void {
		this.m.delete(k);
	}
}

/** A catalog block's name, or null for an unknown id. Retired ids are named `retired_<id>`. */
export function blockName(id: number): string | null {
	return BLOCKS[id]?.name ?? null;
}

/** A catalog block's id, or null for an unknown (or retired) name. */
export function blockId(name: string): number | null {
	return BLOCK_BY_NAME[name]?.id ?? null;
}

/** The highest core block id (the treasure block). A server whose catalog stops here knows no pack block (mod system spec §5). */
export const CORE_CATALOG_MAX = 1009;

/**
 * Every catalog block name a bot may use, except retired ids. `catalogMax` is the server's `welcome.catalogMax`
 * (default: the core max, so a server with no pack lists no pack block): no id above it is listed. A pack row is
 * listed once, by its base item: its facing and empty variants and its item-only drops are hidden.
 */
export function blockNames(catalogMax: number = CORE_CATALOG_MAX): string[] {
	return BLOCKS.filter((b) => !b.retired && b.id <= catalogMax && b.variantOf === undefined && !isItemOnly(b.id)).map((b) => b.name);
}

/**
 * The SDK-internal world: the read API plus every write path (local writes, remote edits, reset). Never
 * exported from index.ts: bots get the read-only `BotWorld` view, and only `BotClient` writes, through
 * its refusals, edit gap and journal.
 */
export class WorldCore {
	private world!: World;
	private overlay!: ChunkOverlay;
	private sync!: MpSync;
	private you = 0;
	/** Lamp colours (x,y,z → #RRGGBB) of cells the bot knows about; read when an edit is sent. */
	private colors = new Map<string, string>();
	private listeners = new Set<BlockChangeListener>();
	/** The author of the edit being applied (the echo filter's apply callback only carries ops). */
	private applyingBy = 0;
	private readonly storage = new MemStorage();
	/** Cells this bot wrote with localSet since the last reset, per chunk (localSet never touches the overlay). */
	private localEdited = new Map<number, Set<string>>();

	/** The geotag list; lives as long as the core (a reconnect's `reset` re-syncs it in place, never replaces it). */
	readonly geotags = new GeotagStore();
	/** Called with the cid and cells of every edit batch sent on the current connection (the journal ties entries to a `deny`). */
	onSent: ((cid: number, cells: Array<[number, number, number]>) => void) | null = null;

	constructor(private readonly send: (msg: object) => void) {}

	/**
	 * Replaces the world in place (a reconnect): a fresh world model with the snapshot loaded before it is
	 * used, a fresh edit sender (edit ids restart per connection), then one reference swap. Pending writes
	 * are dropped. Listeners stay subscribed. Throws (changing nothing) on a malformed snapshot.
	 */
	reset(welcome: Welcome, snapshot: ArrayBuffer, you: number): void {
		const cells = decodeSnapshot(snapshot).cells;
		const info = welcome.world;
		const world = new World(info.seed, { height: info.height as WorldHeight, genVersion: info.gen, saveVersion: 3 });
		const overlay = new ChunkOverlay();
		overlay.loadSnapshot(cells);
		world.overlay = overlay;
		world.modifiedPins = false;
		const colors = new Map<string, string>();
		for (let k = 0; k + 5 < cells.length; k += 6) {
			const hex = intToColor(cells[k + 5]);
			if (hex && cells[k + 3] === LAMP_ID) colors.set(`${cells[k]},${cells[k + 1]},${cells[k + 2]}`, hex);
		}
		const lights = { getColor: (x: number, y: number, z: number) => this.colors.get(`${x},${y},${z}`) ?? null };
		const sync = new MpSync(world, lights, this.send, () => ({}), this.storage, (ops) => this.applyRemote(ops));
		world.onLocalWrite = sync.record;
		sync.onSent = (cid, cells) => this.onSent?.(cid, cells);
		this.world = world;
		this.overlay = overlay;
		this.sync = sync;
		this.colors = colors;
		this.you = you;
		this.localEdited = new Map();
		// A new welcome starts a new tag list: the pages follow the snapshot, the swap happens at `last`.
		this.geotags.beginSync(welcome.tags !== undefined);
	}

	get seed(): number {
		return this.world.seed;
	}

	/**
	 * The live `World` that `MpSync` watches (spec C C38). The mod host reads and writes it directly: it writes inside
	 * `withKind('mod')`, and `flushWrites()` sends what `world.onLocalWrite` recorded. A `reset` makes a new one, so do not keep it across a reset.
	 */
	get liveWorld(): World {
		return this.world;
	}

	/** The world generator version. */
	get gen(): number {
		return this.world.genVersion;
	}

	/** The world height in blocks (y runs 0 … height − 1). */
	get height(): number {
		return this.world.height;
	}

	/** True on a wrap world (genVersion ≥ 3, planet spec §3): x = 511 is next to x = 0. */
	get wraps(): boolean {
		return this.world.wraps;
	}

	/** A cell's x as stored and sent: floored, and wrapped into 0 … 511 on a wrap world. */
	canonX(x: number): number {
		return this.world.canonX(Math.floor(x));
	}

	/** A position's x (not floored): wrapped into [0, 512) on a wrap world. */
	wrapPos(x: number): number {
		return this.world.canonX(x);
	}

	/** True when the (floored) cell is inside the world; on a wrap world any x is. */
	inBounds(x: number, y: number, z: number): boolean {
		return this.world.resolve(Math.floor(x), Math.floor(y), Math.floor(z)) !== null;
	}

	/** The block id at a cell; the chunk is generated on first read. Out of the world: AIR (0). */
	getBlock(x: number, y: number, z: number): number {
		return this.world.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
	}

	blockName(id: number): string | null {
		return blockName(id);
	}

	blockId(name: string): number | null {
		return blockId(name);
	}

	/** Solid: a full cube you can stand on (leaves and glass included). */
	isSolid(id: number): boolean {
		return isSolidId(id);
	}

	isLiquid(id: number): boolean {
		return isLiquidId(id);
	}

	/**
	 * The feet y of the first standable cell at or below `nearY + 2` in column (x, z): solid below, and two
	 * non-solid cells (air or liquid) for the body. Scans at most 64 down; null when there is none. It does
	 * not land on a leaf canopy or a roof above `nearY + 2`; in water it finds the bed.
	 */
	groundY(x: number, z: number, nearY: number): number | null {
		const fx = Math.floor(x), fz = Math.floor(z);
		const top = Math.min(this.height - 3, Math.floor(nearY) + 2);
		for (let y = top; y >= Math.max(1, top - 64); y--) {
			if (isSolidId(this.getBlock(fx, y - 1, fz)) && !isSolidId(this.getBlock(fx, y, fz)) && !isSolidId(this.getBlock(fx, y + 1, fz))) return y;
		}
		return null;
	}

	/** The y of the topmost non-air, non-liquid block in column (x, z), or −1. */
	surfaceY(x: number, z: number): number {
		const fx = Math.floor(x), fz = Math.floor(z);
		for (let y = this.height - 1; y >= 0; y--) {
			const id = this.getBlock(fx, y, fz);
			if (id !== AIR && !isLiquidId(id)) return y;
		}
		return -1;
	}

	/**
	 * The ids of a box, bounds inclusive (floored), at most 32 per side (throws beyond). Index:
	 * `(y − y0)·dx·dz + (z − z0)·dx + (x − x0)`. Generates what it needs.
	 */
	region(min: Vec3, max: Vec3): Uint16Array {
		const x0 = Math.floor(Math.min(min.x, max.x)), x1 = Math.floor(Math.max(min.x, max.x));
		const y0 = Math.floor(Math.min(min.y, max.y)), y1 = Math.floor(Math.max(min.y, max.y));
		const z0 = Math.floor(Math.min(min.z, max.z)), z1 = Math.floor(Math.max(min.z, max.z));
		const dx = x1 - x0 + 1, dy = y1 - y0 + 1, dz = z1 - z0 + 1;
		if (dx > MAX_SIDE || dy > MAX_SIDE || dz > MAX_SIDE) {
			throw new RangeError(`region: at most ${MAX_SIDE} blocks per side, got ${dx} × ${dy} × ${dz}`);
		}
		const out = new Uint16Array(dx * dy * dz);
		for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
			out[(y - y0) * dx * dz + (z - z0) * dx + (x - x0)] = this.world.getBlock(x, y, z);
		}
		return out;
	}

	/**
	 * The nearest cell holding block `name` within `radius` (clamped to 32) of `from`, by Euclidean
	 * distance, ties broken by (y, z, x) order; null when none (or an unknown name). Generates every chunk
	 * in range first (≤ 25 chunks, ≈ 0.25 s the first time), so the answer never depends on what was
	 * read before.
	 */
	findNearest(name: string, from: Vec3, radius: number): Vec3 | null {
		const id = blockId(name);
		if (id === null) return null;
		const r = Math.max(0, Math.min(MAX_SIDE, Math.floor(radius)));
		const fx = Math.floor(from.x), fy = Math.floor(from.y), fz = Math.floor(from.z);
		const cx0 = Math.floor((fx - r) / CHUNK_SIZE_X), cx1 = Math.floor((fx + r) / CHUNK_SIZE_X);
		const cz0 = Math.floor((fz - r) / CHUNK_SIZE_Z), cz1 = Math.floor((fz + r) / CHUNK_SIZE_Z);
		for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
			if (this.world.chunkInWorld(cx, cz)) this.world.ensureChunk(cx, cz);
		}
		let best: Vec3 | null = null;
		let bestD = Infinity;
		const yLo = Math.max(0, fy - r), yHi = Math.min(this.height - 1, fy + r);
		for (let y = yLo; y <= yHi; y++) for (let z = fz - r; z <= fz + r; z++) for (let x = fx - r; x <= fx + r; x++) {
			const d = (x - fx) ** 2 + (y - fy) ** 2 + (z - fz) ** 2;
			if (d > r * r || d >= bestD) continue;
			if (this.world.getBlock(x, y, z) !== id) continue;
			bestD = d;
			best = { x: this.canonX(x), y, z };
		}
		return best;
	}

	/** Subscribes to block changes (remote ops that changed the world, and the bot's own writes). Returns the unsubscribe. */
	onBlockChange(cb: BlockChangeListener): () => void {
		this.listeners.add(cb);
		return () => {
			this.listeners.delete(cb);
		};
	}

	/**
	 * The low-level write: sets the cell and fires onBlockChange with `by = you`. When `flush` is true
	 * (the default), sends the edit now via MpSync's `flushFrame` (one op). Pass `flush: false` for a
	 * batched write (`BotClient.revert`), and call {@link flushWrites} once after the whole batch:
	 * MpSync then sends it in messages of at most MAX_OPS_PER_EDIT ops, not one `edit` per cell.
	 * No refusals, no edit gap, no journal: bots should use `BotClient.place` / `break`. `color`
	 * (`#RRGGBB`) is used, and validated (throws), only for a lamp.
	 */
	localSet(x: number, y: number, z: number, id: number, color?: string, flush = true): void {
		const fx = this.canonX(x), fy = Math.floor(y), fz = Math.floor(z);
		const key = `${fx},${fy},${fz}`;
		if (id === LAMP_ID && color !== undefined) colorToInt(color);
		if (!this.world.inBounds(fx, fy, fz)) return;
		if (id === LAMP_ID && color !== undefined) this.colors.set(key, color);
		else this.colors.delete(key);
		const oldId = this.world.getBlock(fx, fy, fz);
		this.world.setBlock(fx, fy, fz, id);
		const { cx, cz } = worldToChunk(fx, fz);
		const ci = chunkIndex(cx, cz);
		let set = this.localEdited.get(ci);
		if (!set) this.localEdited.set(ci, (set = new Set()));
		set.add(key);
		if (flush) this.sync.flushFrame();
		this.emit(fx, fy, fz, oldId, id, this.you);
	}

	/**
	 * Flushes writes made with `localSet(…, flush: false)`: MpSync sends them in messages of at most
	 * MAX_OPS_PER_EDIT ops. A no-op when there is nothing pending.
	 */
	flushWrites(): void {
		this.sync.flushFrame();
	}

	/** Routes a server `edit` through the echo rule (spec §6), then applies what it keeps. Called by `BotClient`. */
	onServerEdit(msg: EditOut): void {
		this.applyingBy = msg.by;
		this.sync.onEdit(msg, this.you);
	}

	/**
	 * Kingdoms spec §6.3, the bot's copy: puts the server's truth back into the denied cells (`planDenyRestore`: the
	 * overlay's value, else the generated one; a cell written again since, or in a chunk not generated yet, is left).
	 * The remote-apply path without the overlay write, so the generated value never reaches the overlay. A restored
	 * cell fires onBlockChange with `by = you` (it undoes the bot's own refused write) and is no longer this bot's local
	 * edit. Returns the cells restored.
	 */
	restoreDenied(deny: DenyMsg): Array<[number, number, number]> {
		const scratch = new Map<number, Chunk>();
		const generated = (x: number, y: number, z: number): Op => {
			const { cx, cz, lx, lz } = worldToChunk(x, z);
			const ci = chunkIndex(cx, cz);
			let c = scratch.get(ci);
			if (!c) {
				// One scratch chunk per chunk per deny, never ensureChunk (that is the live chunk the bot already has).
				c = new Chunk(cx, cz, this.world.height);
				generateChunk(c, this.world.seed, this.world.genVersion);
				scratch.set(ci, c);
			}
			return [x, y, z, c.get(lx, y, lz), c.fluidMeta.get(indexOf(lx, y, lz)) ?? 0, 0];
		};
		const ops = planDenyRestore(
			deny,
			this.sync,
			(x, y, z) => {
				const v = this.overlay.get(x, y, z);
				return v ? [x, y, z, v[0], v[1], v[2]] : null;
			},
			(x, z) => {
				const { cx, cz } = worldToChunk(this.canonX(x), z);
				return this.world.getChunk(cx, cz) !== undefined;
			},
			generated,
		);
		const out: Array<[number, number, number]> = [];
		for (const op of ops) {
			const [x, y, z, id, , color] = op;
			if (!this.world.inBounds(x, y, z)) continue;
			const key = `${x},${y},${z}`;
			const hex = intToColor(color);
			if (hex && id === LAMP_ID) this.colors.set(key, hex);
			else this.colors.delete(key);
			const { cx, cz } = worldToChunk(x, z);
			this.localEdited.get(chunkIndex(cx, cz))?.delete(key);
			const r = applyRemoteOp(this.world, op);
			if (r.applied) this.emit(x, y, z, r.oldId, id, this.you);
			out.push([x, y, z]);
		}
		return out;
	}

	/** Casts a ray through this world (the game's raycast): the first solid cell within `maxDistance`, or null. */
	raycast(origin: [number, number, number], dir: [number, number, number], maxDistance: number): VoxelHit | null {
		return gameRaycast(this.world, origin, dir, maxDistance);
	}

	/** The lamp colour the bot knows for a cell (#RRGGBB), or null. */
	colorAt(x: number, y: number, z: number): string | null {
		return this.colors.get(`${this.canonX(x)},${Math.floor(y)},${Math.floor(z)}`) ?? null;
	}

	/** True when the cell is in the server overlay, or was written locally by this bot since the last reset. */
	isEdited(x: number, y: number, z: number): boolean {
		const fx = this.canonX(x), fy = Math.floor(y), fz = Math.floor(z);
		if (!this.world.inBounds(fx, fy, fz)) return false; // the overlay aliases out-of-world chunks
		if (this.overlay.get(fx, fy, fz)) return true;
		const { cx, cz } = worldToChunk(fx, fz);
		return this.localEdited.get(chunkIndex(cx, cz))?.has(`${fx},${fy},${fz}`) ?? false;
	}

	/** The union of the server overlay and this bot's own local writes for chunk (cx, cz), in world coordinates. */
	editedCellsInChunk(cx: number, cz: number): Array<[number, number, number]> {
		if (this.wraps) cx = wrapCx(cx);
		const seen = new Set<string>();
		const out: Array<[number, number, number]> = [];
		for (const c of this.overlay.cellsIn(cx, cz)) {
			const k = c.join(',');
			if (!seen.has(k)) { seen.add(k); out.push(c); }
		}
		// chunkIndex has no bounds check and aliases an out-of-world chunk onto a real one (gate 2 fix round 1).
		const ci = chunkIndexOrNeg(cx, cz);
		for (const k of ci === -1 ? [] : (this.localEdited.get(ci) ?? [])) {
			if (seen.has(k)) continue;
			seen.add(k);
			const [x, y, z] = k.split(',').map(Number);
			out.push([x, y, z]);
		}
		return out;
	}

	/** Where the bot stands after a welcome: the game's own `resolveMpSpawn` (spec §7.2) on this world. */
	spawnPose(spawn: Spawn): Pose {
		const s = resolveMpSpawn(this.world, this.world.seed, spawn);
		return { x: s.pos[0], y: s.pos[1], z: s.pos[2], yaw: s.yaw, pitch: s.pitch };
	}

	private applyRemote(ops: Op[]): void {
		const by = this.applyingBy;
		applyRemoteOps(this.world, this.overlay, ops, (op, r) => {
			const [x, y, z, id, , color] = op;
			if (!this.world.inBounds(x, y, z)) return;
			const hex = intToColor(color);
			if (hex && id === LAMP_ID) this.colors.set(`${x},${y},${z}`, hex);
			else this.colors.delete(`${x},${y},${z}`);
			// Applied to a loaded chunk, or kept by the overlay for a chunk not generated yet (oldId null).
			if (r.applied || r.oldId === null) this.emit(x, y, z, r.oldId, id, by);
		});
	}

	private emit(x: number, y: number, z: number, oldId: number | null, newId: number, by: number): void {
		for (const cb of [...this.listeners]) {
			try {
				cb(x, y, z, oldId, newId, by);
			} catch (err) {
				console.error('minicraft-bot: onBlockChange listener threw', err);
			}
		}
	}
}

const cores = new WeakMap<BotWorld, WorldCore>();

function core(w: BotWorld): WorldCore {
	const c = cores.get(w);
	if (!c) throw new TypeError('not a BotWorld from BotClient.connect()');
	return c;
}

/**
 * The bot's live world model, READ-ONLY (spec §6): bots change the world only through `BotClient`
 * (`place`, `break`, `mine`, `revert`), which apply the refusals, the edit gap and the journal. It stays
 * the same object across reconnects. Every coordinate API floors x, y, z.
 */
export class BotWorld {
	private constructor() {}

	get seed(): number {
		return core(this).seed;
	}

	/** The world generator version. */
	get gen(): number {
		return core(this).gen;
	}

	/** The world height in blocks (y runs 0 … height − 1). */
	get height(): number {
		return core(this).height;
	}

	/** True on a wrap world (genVersion ≥ 3): x = 511 is next to x = 0, and every x is canonical 0 … 511. */
	get wraps(): boolean {
		return core(this).wraps;
	}

	/** True when the (floored) cell is inside the world; on a wrap world any x is (y, z still bounded). */
	inBounds(x: number, y: number, z: number): boolean {
		return core(this).inBounds(x, y, z);
	}

	/** The block id at a cell; the chunk is generated on first read. Out of the world: AIR (0). */
	getBlock(x: number, y: number, z: number): number {
		return core(this).getBlock(x, y, z);
	}

	blockName(id: number): string | null {
		return blockName(id);
	}

	blockId(name: string): number | null {
		return blockId(name);
	}

	/** Solid: a full cube you can stand on (leaves and glass included). */
	isSolid(id: number): boolean {
		return isSolidId(id);
	}

	isLiquid(id: number): boolean {
		return isLiquidId(id);
	}

	/**
	 * The feet y of the first standable cell at or below `nearY + 2` in column (x, z): solid below, and two
	 * non-solid cells (air or liquid) for the body. Scans at most 64 down; null when there is none. It does
	 * not land on a leaf canopy or a roof above `nearY + 2`; in water it finds the bed.
	 */
	groundY(x: number, z: number, nearY: number): number | null {
		return core(this).groundY(x, z, nearY);
	}

	/** The y of the topmost non-air, non-liquid block in column (x, z), or −1. */
	surfaceY(x: number, z: number): number {
		return core(this).surfaceY(x, z);
	}

	/**
	 * The ids of a box, bounds inclusive (floored), at most 32 per side (throws beyond). Index:
	 * `(y − y0)·dx·dz + (z − z0)·dx + (x − x0)`. Generates what it needs.
	 */
	region(min: Vec3, max: Vec3): Uint16Array {
		return core(this).region(min, max);
	}

	/**
	 * The nearest cell holding block `name` within `radius` (clamped to 32) of `from`, by Euclidean
	 * distance, ties broken by (y, z, x) order; null when none (or an unknown name). Generates every chunk
	 * in range first (≤ 25 chunks, ≈ 0.25 s the first time), so the answer never depends on what was read.
	 */
	findNearest(name: string, from: Vec3, radius: number): Vec3 | null {
		return core(this).findNearest(name, from, radius);
	}

	/** Subscribes to block changes (remote edits that changed the world, and the bot's own writes). Returns the unsubscribe. */
	onBlockChange(cb: BlockChangeListener): () => void {
		return core(this).onBlockChange(cb);
	}

	/** The world's geotags (multiplayer): `get`, `query`, `referencing`, `nearest`, `ready`, `on`. Same object across reconnects. */
	get geotags(): GeotagView {
		return core(this).geotags.view;
	}

	/** True when the cell was edited by anyone (the server overlay) or by this bot since the last reconnect. */
	isEdited(x: number, y: number, z: number): boolean {
		return core(this).isEdited(x, y, z);
	}

	/** Every edited cell of chunk (cx, cz), in world coordinates. */
	editedCellsInChunk(cx: number, cz: number): Array<[number, number, number]> {
		return core(this).editedCellsInChunk(cx, cz);
	}
}

/** SDK-internal: a new read-only view and its writable core. `send` sends one client message. */
export function createWorld(welcome: Welcome, snapshot: ArrayBuffer, send: (msg: object) => void, you: number): { view: BotWorld; core: WorldCore } {
	const c = new WorldCore(send);
	c.reset(welcome, snapshot, you);
	const view = Object.create(BotWorld.prototype) as BotWorld;
	cores.set(view, c);
	return { view, core: c };
}

/** SDK-internal (and tests): the writable core behind a view. Not exported from index.ts. */
export function coreOf(view: BotWorld): WorldCore {
	return core(view);
}

/** The game's voxel raycast over a BotWorld: the first solid cell along `dir` within `maxDistance`, or null. */
export function raycastVoxel(world: BotWorld, origin: [number, number, number], dir: [number, number, number], maxDistance: number): VoxelHit | null {
	return core(world).raycast(origin, dir, maxDistance);
}
