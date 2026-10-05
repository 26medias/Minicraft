/**
 * A fake port for unit tests (spec §6, §12a): an in-memory `WorldView` over the real generator
 * (`generateChunkBlocks(12345, 3, cx, cz)`) plus an edit overlay, and a scripted `Body`.
 *
 * - Solidity uses the SDK's own `isSolidId`/`isLiquidId`, so the catalog's rules can't drift.
 * - `groundY` is the SDK README's rule; `raycast` is the same DDA as the game's, max as given.
 * - Parity with the real SDK is proven in the e2e (Task 7), where a real connected world exists.
 */
import { blockId, blockName, boxOverlaps, isLiquidId, isSolidId } from 'minicraft-bot';
import type { BotPlayer, FxMsg, GeoBox, GeoTag, JournalEntry, PoseInput, TagInput, VoxelHit, WalkResult } from 'minicraft-bot';
import { generatedLookup, tagErrorCode } from '../src/port.js';
export { tagErrorCode };
import type { Body, GeoQuery, GeotagView, TagManyResult, TagPatch, Tuple3, WorldView } from '../src/port.js';
import type { EditEvent, Pose, Vec3 } from '../src/types.js';

export const FAKE_SEED = 12345;
export const FAKE_GEN = 3;
/** The world is 512 × 512 (0 … 511) and 256 high. */
const WORLD_SIZE = 512;
const WORLD_HEIGHT = 256;

export const AIR = 0;

/** A block id by name; throws on an unknown name so a typo can't silently become air. */
export function id(name: string): number {
	const v = blockId(name);
	if (v === null) throw new Error(`unknown block ${name}`);
	return v;
}

export class FakeWorld implements WorldView {
	mustMine = false;
	wraps = false;
	/** Set by `attachTags` (or `FakeTagServer.view()`); absent = a world with no geotags. */
	geotags?: GeotagView;
	private readonly generated = generatedLookup(FAKE_SEED, FAKE_GEN);
	private readonly overlay = new Map<string, number>();
	private readonly naturalOverlay = new Map<string, number>();

	private inWorld(x: number, y: number, z: number): boolean {
		return x >= 0 && x < WORLD_SIZE && z >= 0 && z < WORLD_SIZE && y >= 0 && y < WORLD_HEIGHT;
	}

	getBlock(x: number, y: number, z: number): number {
		const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
		if (!this.inWorld(fx, fy, fz)) return AIR;
		const k = `${fx},${fy},${fz}`;
		return this.overlay.get(k) ?? this.naturalOverlay.get(k) ?? this.generated(fx, fy, fz);
	}

	/** Test-only: writes a cell into the overlay. */
	set(x: number, y: number, z: number, blockIdOrName: number | string): void {
		const v = typeof blockIdOrName === 'string' ? id(blockIdOrName) : blockIdOrName;
		this.overlay.set(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`, v);
	}

	/** Test-only: overrides a cell as if the world generator had made it that way — it never counts
	 *  as edited (`isEdited` stays false), for tests that need natural liquid or stone at a chosen cell. */
	setNatural(x: number, y: number, z: number, blockIdOrName: number | string): void {
		const v = typeof blockIdOrName === 'string' ? id(blockIdOrName) : blockIdOrName;
		this.naturalOverlay.set(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`, v);
	}

	/** Test-only: fills an inclusive box. */
	fill(min: Vec3, max: Vec3, blockIdOrName: number | string): void {
		for (let x = min.x; x <= max.x; x++) for (let y = min.y; y <= max.y; y++) for (let z = min.z; z <= max.z; z++) this.set(x, y, z, blockIdOrName);
	}

	blockName(v: number): string | null {
		return blockName(v);
	}

	isSolid(v: number): boolean {
		return isSolidId(v);
	}

	isLiquid(v: number): boolean {
		return isLiquidId(v);
	}

	/** The SDK README's rule: the feet y of the first standable cell at or below `nearY + 2` (solid
	 *  below, two non-solid cells), scanning at most 64 down, else `null`. */
	groundY(x: number, z: number, nearY: number): number | null {
		const fx = Math.floor(x), fz = Math.floor(z);
		const top = Math.min(WORLD_HEIGHT - 3, Math.floor(nearY) + 2);
		for (let y = top; y >= Math.max(1, top - 64); y--) {
			if (isSolidId(this.getBlock(fx, y - 1, fz)) && !isSolidId(this.getBlock(fx, y, fz)) && !isSolidId(this.getBlock(fx, y + 1, fz))) return y;
		}
		return null;
	}

	/** A voxel DDA: the first solid cell along `dir` within `max`, as the game's raycast. */
	raycast(origin: Tuple3, dir: Tuple3, max: number): VoxelHit | null {
		const [ox, oy, oz] = origin;
		const len = Math.hypot(dir[0], dir[1], dir[2]);
		if (len === 0) return null;
		const r = [dir[0] / len, dir[1] / len, dir[2] / len];
		const cell = [Math.floor(ox), Math.floor(oy), Math.floor(oz)];
		const o = [ox, oy, oz];
		const step = r.map((v) => (v > 0 ? 1 : v < 0 ? -1 : 0));
		const tDelta = r.map((v, i) => (step[i] !== 0 ? Math.abs(1 / v) : Infinity));
		const tMax = r.map((v, i) => (step[i] !== 0 ? ((step[i] > 0 ? cell[i] + 1 : cell[i]) - o[i]) / v : Infinity));
		const faces: [VoxelHit['face'], VoxelHit['face']][] = [['nx', 'px'], ['ny', 'py'], ['nz', 'pz']];
		let face: VoxelHit['face'] = 'py';
		let t = 0;
		while (t <= max) {
			if (isSolidId(this.getBlock(cell[0], cell[1], cell[2]))) return { x: cell[0], y: cell[1], z: cell[2], face, distance: t };
			const axis = tMax[0] < tMax[1] && tMax[0] < tMax[2] ? 0 : tMax[1] < tMax[2] ? 1 : 2;
			t = tMax[axis];
			cell[axis] += step[axis];
			tMax[axis] += tDelta[axis];
			face = step[axis] > 0 ? faces[axis][0] : faces[axis][1];
		}
		return null;
	}

	generatedBlock(x: number, y: number, z: number): number {
		const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
		return this.inWorld(fx, fy, fz) ? this.generated(fx, fy, fz) : AIR;
	}

	/** True when the cell was written by `set` (the fake's stand-in for the server overlay / local writes). */
	isEdited(x: number, y: number, z: number): boolean {
		return this.overlay.has(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`);
	}

	/** Every `set` cell of chunk (cx, cz), in world coordinates. */
	editedCellsInChunk(cx: number, cz: number): Array<[number, number, number]> {
		const out: Array<[number, number, number]> = [];
		for (const k of this.overlay.keys()) {
			const [x, y, z] = k.split(',').map(Number);
			if (Math.floor(x / 16) === cx && Math.floor(z / 16) === cz) out.push([x, y, z]);
		}
		return out;
	}

	/** Test helper: the topmost solid block's y in a column, or −1. */
	surfaceY(x: number, z: number): number {
		for (let y = WORLD_HEIGHT - 1; y >= 0; y--) if (isSolidId(this.getBlock(x, y, z))) return y;
		return -1;
	}
}

/** The error a tag call rejects with: `code` is the server's `err` (`not-yours`, `bad-box`…) or `unsupported`. */
export class FakeTagError extends Error {
	constructor(readonly code: string) {
		super(`tag refused: ${code}`);
		this.name = 'TagError';
	}
}

/** The server's NameKey: trim, NFC, lower-case, NFC (`proto.NameKey`; the SDK's `BotClient.nameKey`). */
const nameKey = (name: string) => name.trim().normalize('NFC').toLowerCase().normalize('NFC');
const TYPE_RE = /^[a-z0-9-]{1,24}$/;
const KEY_RE = /^[A-Za-z0-9._/:-]{1,64}$/;
const LABEL_RE = /^[\p{L}\p{N} .,:;'#()/&+-]{0,32}$/u;

/** The spec's box rules (§3.2) for the fake: the error code, or null when valid. Height is the fake world's 256. */
export function fakeBoxError(box: unknown): string | null {
	if (!Array.isArray(box) || box.length !== 6 || !box.every((v) => Number.isInteger(v))) return 'bad-box';
	const [x0, y0, z0, x1, y1, z1] = box as number[];
	if (x0 < 0 || x0 > 511 || x1 < 0 || x1 > 511 || z0 < 0 || z0 > 511 || z1 < 0 || z1 > 511) return 'bad-box';
	if (y0 < 0 || y1 > WORLD_HEIGHT - 1 || y0 > y1 || z0 > z1) return 'bad-box';
	if (((x1 - x0 + 512) % 512) + 1 > 256 || y1 - y0 + 1 > 256 || z1 - z0 + 1 > 256) return 'bad-box';
	return null;
}

/**
 * The squared distance in cells from the cell (x, y, z) to the nearest edge of a box (0 inside it), wrap-aware in x:
 * the SDK's rule for `near` (kept when it is at most r²) and for `nearest` (the smallest wins). It is the gap to the
 * box's edges, not to its centre: a wide box beside the point is closer than a small one farther along.
 */
export function boxDist2(box: GeoBox, x: number, y: number, z: number): number {
	const [x0, y0, z0, x1, y1, z1] = box;
	const gap = (v: number, lo: number, hi: number) => (v < lo ? lo - v : v > hi ? v - hi : 0);
	const ranges: Array<[number, number]> = x0 <= x1 ? [[x0, x1]] : [[x0, 511], [0, x1]];
	let dx = Infinity;
	for (const [lo, hi] of ranges) for (const shift of [-512, 0, 512]) dx = Math.min(dx, gap(x + shift, lo, hi));
	const dy = gap(y, y0, y1), dz = gap(z, z0, z1);
	return dx * dx + dy * dy + dz * dz;
}

const canon = (v: unknown): string => {
	if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
	if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`;
	return JSON.stringify(v);
};

/** One write the fake server saw (what the tests count: "the second run makes zero creates"). */
export interface TagWrite { op: 'tag' | 'update' | 'remove'; tagger: string; key?: string; id?: number; ok: boolean; /** A create, an effective replace or a remove (false: refused, or a no-op replace). */ changed: boolean }

/**
 * The geotags of a fake world, shared by every `FakeBody` that is attached to it (two bots see the same tags).
 * It follows the spec and the SDK: the tagger's NameKey (a `tagger` filter is compared exactly), `key` idempotence (a
 * no-op replace changes nothing), total replace, the §3.5 error codes in the server's order, tagger-only edits,
 * `removeTag` of a missing id resolving, `on('set')` passing `(tag, prev)`, and seam-aware queries (the SDK's own
 * `boxOverlaps`, and edge-gap `near` / `nearest`). `rejectAll` makes every write fail (a server that is full, or
 * denies); `supported = false` is an old server.
 */
export class FakeTagServer {
	readonly tags = new Map<number, GeoTag>();
	readonly writes: TagWrite[] = [];
	nextId = 1;
	clockMs = 1_000;
	rejectAll: string | null = null;
	supported = true;
	private readyPromise: Promise<void> = Promise.resolve();
	private openReady: (() => void) | null = null;
	private readonly listeners = new Set<{ event: 'set' | 'remove'; cb: (t: GeoTag, prev?: GeoTag | null) => void }>();

	/** Test-only: `ready` stays pending until `releaseReady()` (a join whose last page has not come yet). */
	holdReady(): void {
		this.readyPromise = new Promise<void>((res) => {
			this.openReady = res;
		});
	}

	releaseReady(): void {
		this.openReady?.();
		this.openReady = null;
	}

	/** Test-only: puts a tag in the store as if some bot had set it (no write is logged). */
	seed(tagger: string, input: TagInput): GeoTag {
		return this.put(tagger, input, null).tag;
	}

	/** `set` gets the previous tag (null for a create), `remove` only the removed one: the SDK's `(tag, prev)`. */
	private fire(event: 'set' | 'remove', tag: GeoTag, prev?: GeoTag | null): void {
		for (const l of [...this.listeners]) {
			if (l.event !== event) continue;
			if (event === 'set') l.cb({ ...tag }, prev ? { ...prev } : null);
			else l.cb({ ...tag });
		}
	}

	/** The server's validation order (spec §8): type, key, box, label, data; `bad-data` before `too-big`. */
	private check(input: TagInput): string | null {
		if (typeof input.type !== 'string' || !TYPE_RE.test(input.type)) return 'bad-type';
		if (input.key !== undefined && (typeof input.key !== 'string' || !KEY_RE.test(input.key))) return 'bad-key';
		const box = fakeBoxError(input.box);
		if (box) return box;
		if (input.label !== undefined && (typeof input.label !== 'string' || !LABEL_RE.test(input.label))) return 'bad-label';
		const d = input.data;
		if (d !== undefined && (d === null || typeof d !== 'object' || Array.isArray(d))) return 'bad-data';
		if (d !== undefined && Buffer.byteLength(JSON.stringify(d)) > 4096) return 'too-big';
		return null;
	}

	/** Stores the tag; `changed` is false for a replace that changes nothing (ignored, no rev bump, no broadcast). */
	private put(tagger: string, input: TagInput, id: number | null): { tag: GeoTag; changed: boolean } {
		const tk = nameKey(tagger);
		const existing = id !== null ? this.tags.get(id) : input.key !== undefined ? [...this.tags.values()].find((t) => t.tagger === tk && t.key === input.key) : undefined;
		const next = {
			type: input.type, key: input.key ?? '', box: [...input.box] as GeoBox, visible: input.visible ?? false,
			label: input.label ?? '', data: JSON.parse(JSON.stringify(input.data ?? {})) as Record<string, unknown>,
		};
		if (existing) {
			const same = canon([existing.type, existing.key, existing.box, existing.visible, existing.label, existing.data]) === canon([next.type, next.key, next.box, next.visible, next.label, next.data]);
			if (same) return { tag: { ...existing }, changed: false };
			const tag: GeoTag = { ...existing, ...next, rev: existing.rev + 1, updated: ++this.clockMs };
			this.tags.set(tag.id, tag);
			this.fire('set', tag, existing);
			return { tag: { ...tag }, changed: true };
		}
		const tag: GeoTag = { id: this.nextId++, ...next, tagger: tk, by: tagger, rev: 1, created: ++this.clockMs, updated: this.clockMs };
		this.tags.set(tag.id, tag);
		this.fire('set', tag, null);
		return { tag: { ...tag }, changed: true };
	}

	private refuse(op: TagWrite['op'], tagger: string, code: string, key?: string, id?: number): Promise<never> {
		this.writes.push({ op, tagger, key, id, ok: false, changed: false });
		return Promise.reject(new FakeTagError(code));
	}

	tag(tagger: string, input: TagInput): Promise<GeoTag> {
		if (!this.supported) return this.refuse('tag', tagger, 'unsupported', input.key);
		if (this.rejectAll) return this.refuse('tag', tagger, this.rejectAll, input.key);
		const bad = this.check(input);
		if (bad) return this.refuse('tag', tagger, bad, input.key);
		const { tag, changed } = this.put(tagger, input, null);
		this.writes.push({ op: 'tag', tagger, key: input.key, id: tag.id, ok: true, changed });
		return Promise.resolve(tag);
	}

	updateTag(tagger: string, id: number, patch: TagPatch): Promise<GeoTag> {
		if (!this.supported) return this.refuse('update', tagger, 'unsupported', undefined, id);
		if (this.rejectAll) return this.refuse('update', tagger, this.rejectAll, undefined, id);
		const cur = this.tags.get(id);
		if (!cur) return this.refuse('update', tagger, 'no-such-tag', undefined, id);
		if (cur.tagger !== nameKey(tagger)) return this.refuse('update', tagger, 'not-yours', cur.key, id);
		const input: TagInput = { type: cur.type, key: cur.key || undefined, box: cur.box, visible: cur.visible, label: cur.label, data: cur.data, ...patch };
		const bad = this.check(input);
		if (bad) return this.refuse('update', tagger, bad, cur.key, id);
		const { tag, changed } = this.put(tagger, input, id);
		this.writes.push({ op: 'update', tagger, key: cur.key, id, ok: true, changed });
		return Promise.resolve(tag);
	}

	removeTag(tagger: string, id: number): Promise<void> {
		if (!this.supported) return this.refuse('remove', tagger, 'unsupported', undefined, id);
		if (this.rejectAll) return this.refuse('remove', tagger, this.rejectAll, undefined, id);
		const cur = this.tags.get(id);
		if (!cur) {
			// The server answers `no-such-tag` and the SDK treats that as done (a retried removal succeeds): so does the port.
			this.writes.push({ op: 'remove', tagger, id, ok: true, changed: false });
			return Promise.resolve();
		}
		if (cur.tagger !== nameKey(tagger)) return this.refuse('remove', tagger, 'not-yours', cur.key, id);
		this.tags.delete(id);
		this.writes.push({ op: 'remove', tagger, key: cur.key, id, ok: true, changed: true });
		this.fire('remove', cur);
		return Promise.resolve();
	}

	/** The creates, effective changes and removals so far (refusals, no-op replaces and removals of a missing id are not counted). */
	get changes(): TagWrite[] {
		return this.writes.filter((w) => w.ok && w.changed);
	}

	/**
	 * What one client reads. `bot: false` is a player: invisible tags are not sent to it (spec §3.4), so it never
	 * sees them. The default is a bot.
	 */
	view(o: { bot?: boolean } = {}): GeotagView {
		const bot = o.bot ?? true;
		const readyOf = () => this.readyPromise;
		const visibleTo = (t: GeoTag) => bot || t.visible;
		const matches = (t: GeoTag, q: GeoQuery): boolean => {
			if (!visibleTo(t)) return false;
			if (q.type !== undefined && t.type !== q.type) return false;
			if (q.tagger !== undefined && t.tagger !== q.tagger) return false; // a NameKey, compared exactly like the SDK
			if (q.visible !== undefined && t.visible !== q.visible) return false;
			if (q.key !== undefined && t.key !== q.key) return false;
			if (q.keyPrefix !== undefined && !t.key.startsWith(q.keyPrefix)) return false;
			if (q.within && !boxOverlaps(t.box, q.within)) return false;
			if (q.near && boxDist2(t.box, Math.floor(q.near.x), Math.floor(q.near.y), Math.floor(q.near.z)) > q.near.r * q.near.r) return false;
			return true;
		};
		const query = (q: GeoQuery = {}) => [...this.tags.values()].filter((t) => matches(t, q)).sort((a, b) => a.id - b.id).map((t) => ({ ...t }));
		return {
			get: (id) => {
				const t = this.tags.get(id);
				return t && visibleTo(t) ? { ...t } : null;
			},
			query,
			referencing: (id) => query().filter((t) => Array.isArray(t.data.refs) && (t.data.refs as unknown[]).includes(id)),
			// Exactly the SDK's rule: the smallest edge gap to the floored cell, scanning in id order with a strict `<`.
			nearest: (p, filter = {}) => {
				const [cx, cy, cz] = [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)];
				let best: GeoTag | null = null, bestD = Infinity;
				for (const t of query(filter)) {
					const d = boxDist2(t.box, cx, cy, cz);
					if (d < bestD) {
						best = t;
						bestD = d;
					}
				}
				return best;
			},
			get ready() {
				return readyOf();
			},
			on: (event, cb) => {
				const l = { event, cb: (t: GeoTag, prev?: GeoTag | null) => { if (visibleTo(t)) cb(t, prev); } };
				this.listeners.add(l);
				return () => {
					this.listeners.delete(l);
				};
			},
		};
	}
}

/** Connects a body and a world to a (new or shared) tag server, as a bot named `tagger`; returns the server. */
export function attachTags(body: FakeBody, world: FakeWorld, tagger: string, server: FakeTagServer = new FakeTagServer()): FakeTagServer {
	body.tags = server;
	body.tagger = tagger;
	world.geotags = server.view();
	return server;
}

/** A player for the fake body's scripted list (a kid with a pose, unless overridden). */
export function player(p: Partial<BotPlayer> & { id: number; name: string }): BotPlayer {
	return { skin: 'steve', bot: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hasPos: true, ...p };
}

/** One recorded body call, for loop tests. */
export type BodyCall = { fn: string; args: unknown[] };

const BEDROCK_ID = id('bedrock');

export class FakeBody implements Body {
	you = 99;
	current: Pose = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 };
	list: BotPlayer[] = [];
	entries: JournalEntry[] = [];
	calls: BodyCall[] = [];
	/** Set to connect this body's writes and motion to a world, as the real SDK's `client.world` does. */
	world?: FakeWorld;
	/** The geotag server this body writes to; null = an old server (every tag call rejects `unsupported`). `attachTags` sets it. */
	tags: FakeTagServer | null = null;
	/** The name this body tags under (its NameKey is the lowercased name). */
	tagger = 'Bot';
	/** What `walkTo`/`flyTo` return; replace for a never-resolving or rejecting walk. */
	walkImpl: (t: { x: number; z: number }) => Promise<WalkResult> = async () => 'arrived';
	flyImpl: (t: { x: number; y: number; z: number }) => Promise<WalkResult> = async () => 'arrived';
	placeImpl: (x: number, y: number, z: number, name: string) => Promise<boolean> = async () => true;
	/** Default, when `world` is set: false for air/bedrock, else `world.set(x, y, z, 0)` and true (the SDK's `break` rule). */
	breakImpl: (x: number, y: number, z: number) => Promise<boolean> = async (x, y, z) => {
		if (!this.world) return true;
		const cur = this.world.getBlock(x, y, z);
		if (cur === AIR || cur === BEDROCK_ID) return false;
		this.world.set(x, y, z, AIR);
		return true;
	};
	/** Default, when `world` is set: false for air/liquid/bedrock, else `world.set(x, y, z, 0)` and true (the SDK's `mine` rule). */
	mineImpl: (x: number, y: number, z: number) => Promise<boolean> = async (x, y, z) => {
		if (!this.world) return true;
		const cur = this.world.getBlock(x, y, z);
		if (cur === AIR || cur === BEDROCK_ID || this.world.isLiquid(cur)) return false;
		this.world.set(x, y, z, AIR);
		return true;
	};
	private readonly editCbs = new Set<(e: EditEvent) => void>();
	private readonly fxCbs = new Set<(fx: FxMsg) => void>();
	private readonly reconnectCbs = new Set<() => void>();
	/** Identifies whichever walk or flight is currently pending (they share one slot, as the SDK). */
	private pendingMotion: { resolve: (r: WalkResult) => void } | null = null;

	pose(): Pose {
		return { ...this.current };
	}

	players(): BotPlayer[] {
		return this.list.map((p) => ({ ...p }));
	}

	/** Resolves a still-pending walk or flight 'cancelled' (a new walkTo/flyTo, a move, as the SDK). */
	private cancelMotion(): void {
		const p = this.pendingMotion;
		this.pendingMotion = null;
		if (p) p.resolve('cancelled');
	}

	walkTo(t: { x: number; z: number }, opts?: { speed?: number }): Promise<WalkResult> {
		this.calls.push({ fn: 'walkTo', args: [t, opts] });
		this.cancelMotion();
		return new Promise<WalkResult>((resolve, reject) => {
			const token = { resolve };
			this.pendingMotion = token;
			this.walkImpl(t).then(
				(r) => {
					if (this.pendingMotion !== token) return; // superseded or already cancelled
					this.pendingMotion = null;
					if (r === 'arrived' && this.world) {
						this.current = { ...this.current, x: t.x, z: t.z, y: this.world.groundY(Math.floor(t.x), Math.floor(t.z), this.current.y) ?? this.current.y };
					}
					resolve(r);
				},
				(err: unknown) => {
					if (this.pendingMotion !== token) return; // superseded or already cancelled: swallow, don't reject a settled promise
					this.pendingMotion = null;
					reject(err);
				},
			);
		});
	}

	flyTo(t: { x: number; y: number; z: number }): Promise<WalkResult> {
		this.calls.push({ fn: 'flyTo', args: [t] });
		this.cancelMotion();
		return new Promise<WalkResult>((resolve, reject) => {
			const token = { resolve };
			this.pendingMotion = token;
			this.flyImpl(t).then(
				(r) => {
					if (this.pendingMotion !== token) return; // superseded or already cancelled
					this.pendingMotion = null;
					// Not otherwise: an existing companion test relies on the fake not moving.
					if (r === 'arrived' && this.world) this.current = { ...this.current, x: t.x, y: t.y, z: t.z };
					resolve(r);
				},
				(err: unknown) => {
					if (this.pendingMotion !== token) return; // superseded or already cancelled: swallow, don't reject a settled promise
					this.pendingMotion = null;
					reject(err);
				},
			);
		});
	}

	move(p: PoseInput): void {
		this.calls.push({ fn: 'move', args: [p] });
		this.cancelMotion();
		this.current = { ...this.current, ...p };
	}

	lookAt(x: number, y: number, z: number): void {
		this.calls.push({ fn: 'lookAt', args: [x, y, z] });
	}

	place(x: number, y: number, z: number, name: string): Promise<boolean> {
		this.calls.push({ fn: 'place', args: [x, y, z, name] });
		return this.placeImpl(x, y, z, name).then((ok) => {
			if (ok && this.world) this.world.set(x, y, z, name);
			return ok;
		});
	}

	break(x: number, y: number, z: number): Promise<boolean> {
		this.calls.push({ fn: 'break', args: [x, y, z] });
		return this.breakImpl(x, y, z);
	}

	mine(x: number, y: number, z: number): Promise<boolean> {
		this.calls.push({ fn: 'mine', args: [x, y, z] });
		return this.mineImpl(x, y, z);
	}

	stopMining(): void {
		this.calls.push({ fn: 'stopMining', args: [] });
	}

	fx(msg: Omit<FxMsg, 't' | 'by'>): void {
		this.calls.push({ fn: 'fx', args: [msg] });
	}

	async revert(sinceMs?: number): Promise<number> {
		this.calls.push({ fn: 'revert', args: [sinceMs] });
		return 0;
	}

	journal(): JournalEntry[] {
		return this.entries.map((e) => ({ ...e }));
	}

	onEdit(cb: (e: EditEvent) => void): () => void {
		this.editCbs.add(cb);
		return () => {
			this.editCbs.delete(cb);
		};
	}

	onFx(cb: (fx: FxMsg) => void): () => void {
		this.fxCbs.add(cb);
		return () => {
			this.fxCbs.delete(cb);
		};
	}

	onReconnect(cb: () => void): () => void {
		this.reconnectCbs.add(cb);
		return () => {
			this.reconnectCbs.delete(cb);
		};
	}

	tag(input: TagInput): Promise<GeoTag> {
		this.calls.push({ fn: 'tag', args: [input] });
		return this.tags ? this.tags.tag(this.tagger, input) : Promise.reject(new FakeTagError('unsupported'));
	}

	async tagMany(list: TagInput[]): Promise<TagManyResult[]> {
		this.calls.push({ fn: 'tagMany', args: [list] });
		const out: unknown[] = [];
		for (const input of list) out.push(await this.tag(input).then((tag) => ({ ok: true, tag }), (err: unknown) => ({ ok: false, err })));
		return out as TagManyResult[];
	}

	updateTag(id: number, patch: TagPatch): Promise<GeoTag> {
		this.calls.push({ fn: 'updateTag', args: [id, patch] });
		return this.tags ? this.tags.updateTag(this.tagger, id, patch) : Promise.reject(new FakeTagError('unsupported'));
	}

	removeTag(id: number): Promise<void> {
		this.calls.push({ fn: 'removeTag', args: [id] });
		return this.tags ? this.tags.removeTag(this.tagger, id) : Promise.reject(new FakeTagError('unsupported'));
	}

	/** Test-only: delivers an edit to every `onEdit` subscriber. */
	emitEdit(e: EditEvent): void {
		for (const cb of [...this.editCbs]) cb(e);
	}

	/** Test-only: delivers an fx to every `onFx` subscriber. */
	emitFx(fx: FxMsg): void {
		for (const cb of [...this.fxCbs]) cb(fx);
	}

	/** Test-only: delivers a reconnect to every `onReconnect` subscriber. */
	emitReconnect(): void {
		for (const cb of [...this.reconnectCbs]) cb();
	}

	/** Test-only: a kid's single-op edit of one cell, applied to `world` (old id read from it). */
	kidEdit(world: FakeWorld, by: BotPlayer, cell: Vec3, newId: number, opCount = 1): void {
		const oldId = world.getBlock(cell.x, cell.y, cell.z);
		world.set(cell.x, cell.y, cell.z, newId);
		this.emitEdit({ by: by.id, byName: by.name, byBot: by.bot, opCount, cells: [{ ...cell, oldId: oldId === newId ? null : oldId, newId }] });
	}
}
