/**
 * The port (spec §6): the only surface the companion uses. Unit tests fake it (`test/fake-port.ts`)
 * instead of a socket — the SDK's private `BotWorld` constructor and its test-only `FakeWS` are not
 * reachable from `bots/` (spec §6 ruling). `realPort` is the thin adapter over a connected
 * `BotClient`; it is exercised against a real server in the e2e (Task 7), which is also where the
 * fake `WorldView`'s parity with the real SDK is checked (§12a).
 */
import { generateChunkBlocks, raycastVoxel, worldWraps, wrapX } from 'minicraft-bot';
import type { BotClient, BotPlayer, FxMsg, GeoBox, GeoTag, JournalEntry, PoseInput, TagInput, VoxelHit, WalkResult, WorldListing } from 'minicraft-bot';
import type { EditCell, EditEvent, Pose } from './types.js';

/** Another player as the port sees it: the SDK's `BotPlayer` (`hasPos: false` = no pose yet). */
export type PlayerView = BotPlayer;

export type Tuple3 = [number, number, number];

/** What `world.geotags.query` filters on (spec §5): every field optional, all ANDed; x is wrap-aware. */
export interface GeoQuery {
	type?: string;
	/** The tagger's NameKey (the name, NFC-lowercased), compared exactly: `Robo` finds nothing, `robo` does. */
	tagger?: string;
	visible?: boolean;
	key?: string;
	keyPrefix?: string;
	/** Boxes that overlap this one (a seam box is fine). */
	within?: GeoBox;
	near?: { x: number; y: number; z: number; r: number };
}

/** A tag write's patch: the SDK reads the tag, applies it and sends the whole tag with `expectRev`. */
export type TagPatch = Partial<TagInput>;

/** One `tagMany` result, as the SDK defines it (derived, so the port cannot drift from it). */
export type TagManyResult = Awaited<ReturnType<BotClient['tagMany']>>[number];

/** The geotags the world holds, as this bot may read them. Mirrors `BotWorld.geotags`. */
export interface GeotagView {
	get(id: number): GeoTag | null;
	query(q?: GeoQuery): GeoTag[];
	/** The tags whose `data.refs` contains `id`. */
	referencing(id: number): GeoTag[];
	/** The closest tag by the gap from its box's edges to the cell (floor x, y, z); ties by lowest id; null when none. */
	nearest(point: { x: number; y: number; z: number }, filter?: GeoQuery): GeoTag | null;
	/** Resolves when the join's last `tags` page has arrived; a query before that is partial. */
	readonly ready: Promise<void>;
	/**
	 * `set` (created or changed) and `remove`, for anyone's tags; includes the diff after a reconnect. `set` also gets
	 * the previous tag (`null` when it is new); `remove` gets the removed tag. Returns the unsubscribe.
	 */
	on(event: 'set' | 'remove', cb: (tag: GeoTag, prev?: GeoTag | null) => void): () => void;
}

/** The bot's body: moving, looking, editing and hearing about edits. Mirrors `BotClient`. */
export interface Body {
	/** The bot's own player id in the current connection (it can change on a reconnect). */
	readonly you: number;
	pose(): Pose;
	players(): PlayerView[];
	walkTo(target: { x: number; z: number }, opts?: { speed?: number }): Promise<WalkResult>;
	flyTo(target: { x: number; y: number; z: number }): Promise<WalkResult>;
	move(pose: PoseInput): void;
	lookAt(x: number, y: number, z: number): void;
	place(x: number, y: number, z: number, name: string): Promise<boolean>;
	break(x: number, y: number, z: number): Promise<boolean>;
	mine(x: number, y: number, z: number): Promise<boolean>;
	/** Cancels an in-flight `mine` (a mine-stop fx, no break). A no-op when nothing is mining. */
	stopMining(): void;
	/** Sends a raw cosmetic effect (the SDK's own type: no `t`/`by`, the client and server set those). */
	fx(msg: Omit<FxMsg, 't' | 'by'>): void;
	revert(sinceMs?: number): Promise<number>;
	journal(): JournalEntry[];
	/** Every server-ordered edit (anyone's, the bot's own echoes included). Returns the unsubscribe. */
	onEdit(cb: (edit: EditEvent) => void): () => void;
	onFx(cb: (fx: FxMsg) => void): () => void;
	/** Fires after the SDK reconnects and the world snapshot has been swapped in. Returns the unsubscribe. */
	onReconnect(cb: () => void): () => void;
	/**
	 * Sets a geotag (creates it, or replaces this bot's tag with the same `key`). Rejects with the server's `err`
	 * (`denied`, `full`, `bad-box`…), or `unsupported` against a server that has no tags. Never retried by the SDK.
	 */
	tag(input: TagInput): Promise<GeoTag>;
	/** Pipelined `tag` (at most 4 in flight, order kept): one result per input. */
	tagMany(list: TagInput[]): Promise<TagManyResult[]>;
	/** Changes this bot's own tag `id` (read-modify-write, `expectRev`). */
	updateTag(id: number, patch: TagPatch): Promise<GeoTag>;
	/** Removes this bot's own tag `id`. Resolves when it is already gone (`no-such-tag`): a retried removal is done. */
	removeTag(id: number): Promise<void>;
}

/** A read-only view of the world. Mirrors `BotWorld`, plus the generated terrain and `mustMine`. */
export interface WorldView {
	getBlock(x: number, y: number, z: number): number;
	blockName(id: number): string | null;
	isSolid(id: number): boolean;
	isLiquid(id: number): boolean;
	/** The feet y of the first standable cell at or below `nearY + 2`, or `null` (SDK README rule). */
	groundY(x: number, z: number, nearY: number): number | null;
	/** The first solid cell along a ray within `max`, as the game aims, or `null`. */
	raycast(origin: Tuple3, dir: Tuple3, max: number): VoxelHit | null;
	/** The block id at a cell as the world generator made it, before any edit. */
	generatedBlock(x: number, y: number, z: number): number;
	/** True when the cell is in the server overlay, or was written locally by this bot since the last reconnect. */
	isEdited(x: number, y: number, z: number): boolean;
	/** Every edited cell of chunk (cx, cz), in world coordinates. */
	editedCellsInChunk(cx: number, cz: number): Array<[number, number, number]>;
	/** The world's `mustMine` flag, from its `listWorlds()` row. */
	readonly mustMine: boolean;
	/** The world wraps east–west (gen ≥ 3, planet spec §4): x = 511 is next to x = 0. Optional (absent = false) so a hand-built view, such as the town bot's `asAir`, stays valid. */
	readonly wraps?: boolean;
	/** The world's geotags. Optional (absent = this view has none), like `wraps`, so a hand-built view such as `asAir` stays valid. */
	readonly geotags?: GeotagView;
}

export interface Port {
	body: Body;
	world: WorldView;
}

/** The code of whatever a tag call rejected with: the server's `err` (`full`, `not-yours`…) or `unsupported`, else the text. */
export function tagErrorCode(e: unknown): string {
	const o = e as { code?: unknown; err?: unknown; message?: unknown } | null;
	return String(o?.code ?? o?.err ?? o?.message ?? e);
}

const CHUNK = 16;

/**
 * A generated-terrain lookup over `generateChunkBlocks(seed, gen, cx, cz)`, one cached chunk at a
 * time (index `y·256 + z·16 + x`, local x/z). Outside the world (or the chunk's height) it is air (0); on a wrap world x wraps first.
 * Shared by `realPort` and the fake port so both read the generator the same way.
 */
export function generatedLookup(seed: number, gen: number): (x: number, y: number, z: number) => number {
	const cache = new Map<string, Uint16Array>();
	const wraps = worldWraps(gen);
	return (x, y, z) => {
		const fx = wraps ? wrapX(Math.floor(x)) : Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
		const cx = Math.floor(fx / CHUNK), cz = Math.floor(fz / CHUNK);
		const key = `${cx},${cz}`;
		let blocks = cache.get(key);
		if (!blocks) {
			blocks = generateChunkBlocks(seed, gen, cx, cz);
			cache.set(key, blocks);
		}
		const height = blocks.length / (CHUNK * CHUNK);
		if (fy < 0 || fy >= height) return 0;
		return blocks[fy * CHUNK * CHUNK + (fz - cz * CHUNK) * CHUNK + (fx - cx * CHUNK)];
	};
}

/**
 * The real adapter over a connected `BotClient`. `listing` is the `listWorlds()` row that `--world`
 * resolved: `mustMine` comes from it, since `connect()` doesn't return it (§12a).
 *
 * Edits: the SDK applies a server edit to the world (firing `onBlockChange` per changed cell, with
 * the cell's old id) and only then emits `edit` with the whole message. The adapter collects the
 * block changes of the edit being applied and hands both out together as one `EditEvent`, so the
 * stop signal sees each cell's old id and perception sees the op count.
 */
export function realPort(client: BotClient, listing: WorldListing): Port {
	const world = client.world;
	const generated = generatedLookup(world.seed, world.gen);
	const editListeners = new Set<(edit: EditEvent) => void>();
	let pending = new Map<string, number | null>();

	world.onBlockChange((x, y, z, oldId, _newId, by) => {
		// The bot's own local writes fire here too, outside any server edit: they are not part of the
		// next remote edit, and its echo (same author) never matters to perception or the stop signal.
		if (by === client.you) return;
		pending.set(`${x},${y},${z}`, oldId);
	});
	client.on('edit', (msg) => {
		const changed = pending;
		pending = new Map();
		const author = client.players().find((p) => p.id === msg.by);
		const isSelf = msg.by === client.you;
		const cells: EditCell[] = msg.ops.map(([x, y, z, id]) => ({ x, y, z, oldId: changed.get(`${x},${y},${z}`) ?? null, newId: id }));
		const event: EditEvent = {
			by: msg.by,
			byName: isSelf ? null : (author?.name ?? null),
			byBot: isSelf || (author?.bot ?? false),
			opCount: msg.ops.length,
			cells,
		};
		for (const cb of [...editListeners]) cb(event);
	});

	const body: Body = {
		get you() {
			return client.you;
		},
		pose: () => client.pose(),
		players: () => client.players(),
		walkTo: (t, opts) => client.walkTo(t, opts),
		flyTo: (t) => client.flyTo(t),
		move: (p) => client.move(p),
		lookAt: (x, y, z) => client.lookAt(x, y, z),
		place: (x, y, z, name) => client.place(x, y, z, name),
		break: (x, y, z) => client.break(x, y, z),
		mine: (x, y, z) => client.mine(x, y, z),
		// A cancel with no SDK change: BotClient.mine calls its private cancelMine() first (sending
		// mine-stop for a mine in flight), then resolves false for the out-of-world cell (gate 2).
		// mine() throws synchronously (assertConnected) when idle/connecting/closed; a disconnected
		// client has nothing to stop, so swallow that (gate 2 fix round 1).
		stopMining: () => {
			try {
				void client.mine(0, -10, 0);
			} catch {
				/* not connected: nothing to stop */
			}
		},
		fx: (msg) => client.fx(msg),
		revert: (sinceMs) => client.revert(sinceMs),
		journal: () => client.journal(),
		onEdit(cb) {
			editListeners.add(cb);
			return () => {
				editListeners.delete(cb);
			};
		},
		onFx: (cb) => client.on('fx', cb),
		onReconnect: (cb) => client.on('reconnect', () => cb()),
		tag: (input) => client.tag(input),
		tagMany: (list) => client.tagMany(list),
		updateTag: (id, patch) => client.updateTag(id, patch),
		removeTag: async (id) => {
			await client.removeTag(id);
		},
	};

	const tags = world.geotags;
	const geotags: GeotagView = {
		get: (id) => tags.get(id),
		query: (q) => tags.query(q),
		referencing: (id) => tags.referencing(id),
		nearest: (point, filter) => tags.nearest(point, filter),
		// A getter that settles to void, so a reconnect that makes the SDK swap its `ready` is followed.
		get ready() {
			return world.geotags.ready.then(() => undefined);
		},
		on: (event, cb) => tags.on(event, cb),
	};

	const view: WorldView = {
		getBlock: (x, y, z) => world.getBlock(x, y, z),
		blockName: (id) => world.blockName(id),
		isSolid: (id) => world.isSolid(id),
		isLiquid: (id) => world.isLiquid(id),
		groundY: (x, z, nearY) => world.groundY(x, z, nearY),
		raycast: (origin, dir, max) => raycastVoxel(world, origin, dir, max),
		generatedBlock: generated,
		isEdited: (x, y, z) => world.isEdited(x, y, z),
		editedCellsInChunk: (cx, cz) => world.editedCellsInChunk(cx, cz),
		mustMine: listing.mustMine,
		wraps: world.wraps,
		geotags,
	};

	return { body, world: view };
}
