/**
 * NodePort (spec C section 7.1, 7.2): the third `ApiPort`, after the browser's (GameLoop) and the fake host's. `createModApi` builds the same
 * API object over it, so the rules cannot tell the three apart.
 *
 * - **Reads** go through `worldReads`: `getChunk` only. A cell outside every window reads -1 and nothing is ever built here.
 * - **Writes** keep the refusals of `GameLoop.setCell`: loaded, in the world, not bedrock, not the treasure (1009), not inside a player. The caps are
 *   512 cells per call and 2,048 per tick. A kept write goes to the local world inside `withKind('mod')`; the world's `onLocalWrite` is `MpSync.record`,
 *   and `flush` calls `link.flushEdits()` (`MpSync.flushFrame`), which sends the `edit` frames (C38). NodePort builds no `edit` frame and sends no cell twice.
 * - **Events.** The mob, fx, sound and marker ports (and `hud`, `toast`, `give`, which `createNodeHost` calls) append events to an outbox. `flush(n)` sends
 *   `edit` frames, then `mod-set`s, then ONE broadcast `mod` frame and ONE per player (spec section 5). A tick with no events sends nothing.
 *   Broadcast: `ms mm mh mr mc fs fp fb fc fk mk` and an untargeted `sd`. One player (`to` is his SERVER id): `hl hb hc to gv` and a targeted `sd`.
 * - **The fall (C35).** `loseTreasure` checks owner, box and treasure cell on the host, sends `mod-lose` and returns true. Every `fp`, `fb`, `sd` and `to`
 *   event of THAT tick (in any order of emission) waits for the server's answer: `ok` sends them with the next flush; a refusal or a 2 s time-out
 *   sends none of them and logs. Mob, HUD and marker events of the tick are not held.
 * - A mob that does not move (the same pose at 0.01) sends no `mm`.
 */
import type { World } from '../../../src/engine/world/world';
import { BLOCKS, isSolid } from '../../../src/data/blocks.data';
import { nearImageX, worldToChunk } from '../../../src/engine/world/coords';
import { cellInBox, playerBox } from '../../../src/game/blast-shapes';
import { TREASURE_ID, boxContains } from '../../../src/net/kingdom-box';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import { splitEvents, type ModEvent } from '../../../src/net/mod-wire';
import { markerPort, worldReads, type AimCell, type ApiPort } from '../../../src/mods/api';
import type { ModLink } from '../../../src/mods/loopback';
import type { Cell, ModMarker, ModPlayer, PackDef, Vec3, ZoneInfo } from '../../../src/mods/types';
import type { DrawnState } from './drawn-state';

// Copies of the constants of src/game/loop.ts (that module is not in the SDK bundle). node-port.test.ts pins them.
export const NODE_MOD_WRITE_CALL_MAX = 512;
export const NODE_MOD_WRITE_TICK_MAX = 2048;
export const NODE_TREASURE_LOSE_MAX = 4096;
/** The renderer's defaults for a puff that names no colour or count (src/engine/render/particles.ts). node-port.test.ts pins them. */
export const PUFF_COLOUR = 0xd8d8d8;
export const PUFF_DEFAULT_N = 8;
/** The renderer's box cap (ruling B8). */
const BOX_CAP = 260;
/** How long `mod-lose` waits for its answer. */
const LOSE_TIMEOUT_MS = 2000;

const BEDROCK = BLOCK_BY_NAME['bedrock'].id;
/** The events a fall holds until the server's answer (C35). */
const HELD_CODES: ReadonlySet<string> = new Set(['fp', 'fb', 'sd', 'to']);

export type NodePortDeps = {
	mod: string; packs: readonly PackDef[]; world: World; link: ModLink; drawn: DrawnState;
	/** The roster: the players with a mod switch ON, with their LIVE position, colour and roster id. */
	roster(): ModPlayer[];
	state(id: number): { research: ReadonlySet<string>; away: boolean } | null;
	zones(): readonly ZoneInfo[];
	nowMs(): number;
	log(line: string): void;
	/** The treasure cell of the kingdom whose owner has this key (the `KingdomStore`), or null. */
	treasure(ownerKey: string): Cell | null;
	/** The SERVER id of a roster player (the `to` of a frame), or null while he is gone (his record lives 15 s). Default: the roster id. */
	serverId?(rosterId: number): number | null;
	/** Every body a solid block must not land in. Default: the roster. */
	bodies?(): ReadonlyArray<{ x: number; y: number; z: number }>;
	/** The box cap of the renderer (default 260). */
	boxCap?: number;
	/** `me()`: the host itself by default (id 0, key ''). A test rig may give its one local player. */
	me?(): ModPlayer;
	/** What a player holds (default 0: the siege does not use it; the loopback suite gives the roster cases an inventory). */
	count?(playerId: number, item: string): number;
	/** Test seam: the ordered calls of a stopping pack, in the recorder's words (`mobs.clear:<pack>`, `markers.remove:<key>`, `cracks.clear:<prefix>`). Default: none. */
	trace?(line: string): void;
};

type Held = { player: number | null; ev: ModEvent };
/** One `mod-lose` call. */
type Fall = { sentAt: number; state: 'open' | 'ok' | 'bad'; owner: string };
/** The falls of one tick and the effect events they hold. All of them must be `ok` for the events to go out; one refusal or time-out drops them. */
type FallGroup = { members: Fall[]; events: Held[] };

export class NodePort implements ApiPort {
	readonly height: number;
	canonX: ApiPort['canonX'];
	dx: ApiPort['dx'];
	read: ApiPort['read'];
	isLoaded: ApiPort['isLoaded'];
	surfaceY: ApiPort['surfaceY'];

	private modWrites = 0;
	private outbox: Held[] = [];
	private sets = new Map<string, { scope: string; key: string; value: unknown }>();
	private n = 0;
	private muted = false;
	private tickFall: FallGroup | null = null;
	private groups: FallGroup[] = [];
	private readonly pendingLose = new Set<string>();
	private readonly liveBoxes = new Map<number, number>();
	private readonly markerMap = new Map<string, ModMarker>();
	readonly markerPort: ReturnType<typeof markerPort>;

	constructor(private readonly deps: NodePortDeps) {
		const reads = worldReads(deps.world);
		this.height = reads.height;
		this.canonX = reads.canonX; this.dx = reads.dx; this.read = reads.read; this.isLoaded = reads.isLoaded; this.surfaceY = reads.surfaceY;
		this.markerPort = markerPort(this.markerMap, (key, m) => {
			this.deps.trace?.(`${m === null ? 'markers.remove' : 'markers.set'}:${key}`);
			const rel = this.strip(key, `${deps.mod}:`);
			const marker = m === null ? null : { x: m.x, z: m.z, label: m.label, color: m.color };
			deps.drawn.setMarker(rel, marker); // the baseline of a late or reloaded player holds the live markers
			this.emit({ c: 'mk', key: rel, marker });
		});
		this.markers = this.markerPort;
	}

	// ---- the tick ----

	/** The write counters start again (512 per call, 2,048 per tick). */
	beginTick(): void {
		this.modWrites = 0;
	}

	/** Checks the open `mod-lose` calls against the 2 s time-out. */
	tick(): void {
		const now = this.deps.nowMs();
		for (const g of [...this.groups, ...(this.tickFall === null ? [] : [this.tickFall])]) {
			for (const f of g.members) {
				if (f.state !== 'open' || now - f.sentAt < LOSE_TIMEOUT_MS) continue;
				f.state = 'bad';
				this.pendingLose.delete(f.owner);
				this.deps.log(`mod-lose for ${f.owner}: time-out after ${LOSE_TIMEOUT_MS} ms; its effects are dropped`);
			}
		}
	}

	/**
	 * One tick's outbox. `n` is the host tick number. The edits go first (`link.flushEdits()`), then the `mod-set`s, then the `mod` frames. Muted: nothing
	 * is sent and the outbox is dropped.
	 */
	flush(n: number): void {
		this.n = n;
		if (this.muted) {
			this.outbox = [];
			this.sets.clear();
			this.tickFall = null;
			this.groups = [];
			return;
		}
		const group = this.tickFall;
		this.tickFall = null;
		let out = this.outbox;
		this.outbox = [];
		if (group !== null) {
			// Every effect event of the fall tick waits, whatever the order of emission.
			const held: Held[] = [], kept: Held[] = [];
			for (const h of out) (HELD_CODES.has(h.ev.c) ? held : kept).push(h);
			group.events.push(...held);
			out = kept;
			this.groups.push(group);
		}
		const released: Held[] = [];
		const open: FallGroup[] = [];
		for (const g of this.groups) {
			if (g.members.some((f) => f.state === 'bad')) continue;                       // a refusal or a time-out: none of its events go out
			if (g.members.every((f) => f.state === 'ok')) released.push(...g.events);
			else open.push(g);
		}
		this.groups = open;
		out = [...released, ...out];
		this.deps.link.flushEdits();
		this.flushSets();
		this.send(out, n);
	}

	/** Sends the queued `mod-set`s now (the runner calls it after `onLeave`, before the port forgets the scope). */
	flushSets(): void {
		if (this.muted) return;
		for (const s of this.sets.values()) this.deps.link.set(s.scope, s.key, s.value);
		this.sets.clear();
	}

	/** A storage write: the last value per (scope, key) in one tick is sent. `null` deletes. */
	queueSet(scope: string, key: string, value: unknown): void {
		const k = `${scope}\u0000${key}`;
		this.sets.delete(k);
		this.sets.set(k, { scope, key, value });
	}

	/** After this the port drops everything it would send (the socket is gone). */
	mute(): void {
		this.muted = true;
	}

	// ---- reads and writes ----

	setCell(x: number, y: number, z: number, id: number): boolean {
		return this.write(x, y, z, id) !== 'refused';
	}

	setCells(cells: readonly (Cell & { id: number })[]): number {
		let ok = 0;
		for (const c of cells.slice(0, NODE_MOD_WRITE_CALL_MAX)) if (this.write(c.x, c.y, c.z, c.id) !== 'refused') ok++;
		return ok;
	}

	/** GameLoop.writeModCell's rules (the suite pins both). A kept write goes to the world inside `withKind('mod')`; MpSync records it. */
	private write(x: number, y: number, z: number, id: number): 'written' | 'same' | 'refused' {
		const world = this.deps.world;
		if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || !Number.isInteger(id) || BLOCKS[id] === undefined) return 'refused';
		const r = world.resolve(x, y, z);
		if (!r) return 'refused';
		const { cx, cz, lx, lz } = worldToChunk(r.x, r.z);
		const chunk = world.getChunk(cx, cz);
		if (!chunk) return 'refused';
		const oldId = chunk.get(lx, r.y, lz);
		if (id === TREASURE_ID || oldId === TREASURE_ID || id === BEDROCK || oldId === BEDROCK) return 'refused';
		if (isSolid(id) && this.bodies().some((b) => cellInBox(nearImageX(r.x, b.x, world.wraps), r.y, r.z, playerBox([b.x, b.y, b.z])))) return 'refused';
		if (oldId === id) return 'same';
		if (this.modWrites >= NODE_MOD_WRITE_TICK_MAX) return 'refused';
		this.modWrites++;
		world.withKind('mod', () => world.setBlock(r.x, r.y, r.z, id));
		return 'written';
	}

	private bodies(): ReadonlyArray<{ x: number; y: number; z: number }> {
		return this.deps.bodies?.() ?? this.deps.roster();
	}

	// ---- players ----

	aim(_playerId: number): AimCell | null {
		return null;
	}

	me(): ModPlayer {
		return this.deps.me?.() ?? { id: 0, key: '', name: this.deps.mod, x: 0, y: 0, z: 0 };
	}

	players(): ModPlayer[] {
		return this.deps.roster().map((p) => ({ ...p, x: this.deps.world.canonX(p.x) }));
	}

	count(playerId: number, item: string): number {
		return this.deps.count?.(playerId, item) ?? 0;
	}

	research(playerId: number): ReadonlySet<string> {
		return this.deps.state(playerId)?.research ?? new Set<string>();
	}

	/** The browser applies the give (`gv`) after its own `resolveGive`. False for a player who is not on the roster. */
	give(playerId: number, item: string, count: number, hotbar: boolean): boolean {
		if (!this.onRoster(playerId)) return false;
		this.emitTo(playerId, { c: 'gv', item, count, hotbar });
		return true;
	}

	away(playerId: number): boolean {
		return this.deps.state(playerId)?.away === true;
	}

	zones(): readonly ZoneInfo[] {
		return this.deps.zones();
	}

	/** The treasure cell of the player's kingdom. Null while his `mod-lose` is open (the store catches up when the server answers). */
	treasure(playerId: number): Cell | null {
		const p = this.deps.roster().find((q) => q.id === playerId);
		if (p === undefined || this.pendingLose.has(p.key)) return null;
		const t = this.deps.treasure(p.key);
		return t === null ? null : { x: t.x, y: t.y, z: t.z };
	}

	/**
	 * Checks owner, box and treasure cell on the host, sends `mod-lose` and returns true. False when the host's own check fails (nothing is sent).
	 * The server writes the air and sends the edits back; this port writes no cell.
	 */
	loseTreasure(playerId: number, cells: readonly Cell[], note?: string): boolean {
		const p = this.deps.roster().find((q) => q.id === playerId);
		if (p === undefined || this.pendingLose.has(p.key) || !Array.isArray(cells) || cells.length === 0 || cells.length > NODE_TREASURE_LOSE_MAX) return false;
		const t = this.deps.treasure(p.key);
		const zone = this.deps.zones().find((z) => z.ownerKey === p.key);
		if (t === null || zone === undefined) return false;
		const world = this.deps.world;
		const send: Array<[number, number, number]> = [];
		const seen = new Set<string>();
		let listed = false;
		for (const c of cells) {
			if (c === null || typeof c !== 'object' || !Number.isInteger(c.x) || !Number.isInteger(c.y) || !Number.isInteger(c.z)) return false;
			const x = world.canonX(c.x);
			if (!boxContains(zone.box, x, c.y, c.z)) return false;
			if (x === t.x && c.y === t.y && c.z === t.z) listed = true;
			const key = `${x},${c.y},${c.z}`;
			if (seen.has(key)) continue;
			seen.add(key);
			if (c.y <= 0) continue;                                                     // the server refuses y 0 and bedrock for the whole call
			const { cx, cz, lx, lz } = worldToChunk(x, c.z);
			if (world.getChunk(cx, cz)?.get(lx, c.y, lz) === BEDROCK) continue;
			send.push([x, c.y, c.z]);
		}
		if (!listed) return false;
		const fall: Fall = { sentAt: this.deps.nowMs(), state: 'open', owner: p.key };
		this.pendingLose.add(p.key);
		(this.tickFall ??= { members: [], events: [] }).members.push(fall);              // the falls of one tick share one held list
		this.deps.link.lose(p.key, send, note, (r) => {
			if (fall.state !== 'open') return;                                          // late: the time-out has already dropped the effects
			this.pendingLose.delete(p.key);
			if (r.ok) { fall.state = 'ok'; return; }
			fall.state = 'bad';
			this.deps.log(`mod-lose for ${p.key} was refused: ${r.err ?? 'no reason'}; its effects are dropped`);
		});
		return true;
	}

	// ---- the drawing ports (Mod API v2) ----

	mobs: NonNullable<ApiPort['mobs']> = {
		spawn: (pack, model, x, y, z, yaw, tint) => {
			const boxes = this.deps.packs.find((p) => p.name === pack)?.mobModels.find((m) => m.name === model)?.boxes.length ?? 0;
			let live = 0;
			for (const b of this.liveBoxes.values()) live += b;
			if (live + boxes > (this.deps.boxCap ?? BOX_CAP)) return -1;
			const owner = tint === undefined ? null : this.deps.roster().find((p) => p.color === tint)?.id ?? null;
			const id = this.deps.drawn.spawn(owner, model, x, y, z, yaw, tint ?? null);
			this.liveBoxes.set(id, boxes);
			this.emit({ c: 'ms', id, model, x, y, z, yaw, tint: tint ?? null });
			return id;
		},
		move: (id, x, y, z, yaw) => {
			if (this.deps.drawn.move(id, x, y, z, yaw)) this.emit({ c: 'mm', id, x, y, z, yaw });
		},
		hurt: (id) => {
			if (!this.liveBoxes.has(id)) return;
			this.deps.drawn.hurt(id);
			this.emit({ c: 'mh', id });
		},
		remove: (id, how) => {
			if (!this.liveBoxes.delete(id)) return;
			this.deps.drawn.remove(id, how === 'puff' ? 1 : 0);
			this.emit({ c: 'mr', id, how: how === 'puff' ? 1 : 0 });
		},
		clear: (pack) => {
			this.deps.trace?.(`mobs.clear:${pack}`);
			this.liveBoxes.clear();
			this.deps.drawn.clear();
			this.emit({ c: 'mc' });
		},
	};

	fx: NonNullable<ApiPort['fx']> = {
		shot: (_pack, from, to, o) => {
			this.emit({ c: 'fs', look: o.look, speed: o.speed, arc: o.arc ?? 0, from: [from.x, from.y, from.z], to: [to.x, to.y, to.z] });
		},
		puff: (x, y, z, o) => {
			this.emit({ c: 'fp', x, y, z, color: Math.trunc(o.color ?? PUFF_COLOUR), n: Math.round(o.n ?? PUFF_DEFAULT_N) });
		},
		blast: (x, y, z, radius) => {
			this.emit({ c: 'fb', x, y, z, radius: radius ?? 3 });
		},
		cracks: (key, cells, stage) => {
			const rel = this.strip(key, `mod:${this.deps.mod}:`);
			if (this.deps.drawn.setCracks(rel, cells, stage)) this.emit({ c: 'fc', key: rel, cells: cells === null ? null : cells.map((c) => [c.x, c.y, c.z] as [number, number, number]), stage });
		},
		clearCracks: (prefix) => {
			this.deps.trace?.(`cracks.clear:${prefix}`);
			const rel = this.strip(prefix, `mod:${this.deps.mod}:`);
			this.deps.drawn.clearCracks(rel);
			this.emit({ c: 'fk', prefix: rel });
		},
	};

	sound: NonNullable<ApiPort['sound']> = {
		play: (_pack, name, at, gain, to) => {
			const ev: ModEvent = { c: 'sd', name, at: at === null ? null : [at.x, at.y, at.z], gain: gain ?? 1 };
			if (to === undefined) this.emit(ev);
			else if (this.onRoster(to)) this.emitTo(to, ev);
		},
	};

	markers: NonNullable<ApiPort['markers']>;

	/** The live map markers (`ModHost.markers()`). */
	markerList(): readonly ModMarker[] {
		return [...this.markerMap.values()];
	}

	// ---- what createNodeHost's CoreEnv calls ----

	/** One HUD event for one player (`hl`, `hb` or `hc`). It also updates the drawn state, so a late player gets it in his baseline. */
	hud(playerId: number, ev: ModEvent): void {
		this.deps.drawn.setHud(playerId, ev);
		this.emitTo(playerId, ev);
	}

	toast(playerId: number, text: string, merge?: string): void {
		this.emitTo(playerId, { c: 'to', text, merge: merge ?? null });
	}

	/** The drawn state of the world as one frame for one player, sent at once (the outbox is empty between ticks). It starts with `mc`, `fk`, `hc`. */
	sendBaseline(playerId: number): void {
		const sid = this.serverId(playerId);
		if (this.muted || sid === null) return;
		for (const group of splitEvents(this.deps.drawn.baseline(playerId))) this.deps.link.mod(this.n, group, sid);
	}

	// ---- internals ----

	private strip(key: string, prefix: string): string {
		return key.startsWith(prefix) ? key.slice(prefix.length) : key;
	}

	private onRoster(id: number): boolean {
		return this.deps.roster().some((p) => p.id === id);
	}

	private serverId(rosterId: number): number | null {
		return this.deps.serverId === undefined ? rosterId : this.deps.serverId(rosterId);
	}

	private emit(ev: ModEvent): void {
		this.outbox.push({ player: null, ev });
	}

	private emitTo(playerId: number, ev: ModEvent): void {
		this.outbox.push({ player: playerId, ev });
	}

	private send(out: readonly Held[], n: number): void {
		const broadcast: ModEvent[] = [];
		const per = new Map<number, ModEvent[]>();
		for (const h of out) {
			if (h.player === null) broadcast.push(h.ev);
			else {
				let list = per.get(h.player);
				if (list === undefined) per.set(h.player, (list = []));
				list.push(h.ev);
			}
		}
		for (const group of splitEvents(broadcast)) this.deps.link.mod(n, group);
		for (const [player, evs] of per) {
			const sid = this.serverId(player);
			if (sid === null) continue;
			for (const group of splitEvents(evs)) this.deps.link.mod(n, group, sid);
		}
	}
}

export type { Vec3 };
