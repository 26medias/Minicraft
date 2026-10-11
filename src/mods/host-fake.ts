/**
 * The fake mod host (mod system spec §7.5): the Mod API over an in-memory world, with no GameLoop, no renderer and no
 * DOM. Spec B (the siege) and spec C (the Node host) test mod rules against it; the shared suite (api-suite.ts) runs
 * the same cases on it and on the browser host, so the two cannot drift.
 *
 * It shares everything that is a rule: the lifecycle and the event queue (host-core.ts, edit-queue.ts), the API object
 * (api.ts). What it implements itself is the part that needs the engine: writes (the refusals of GameLoop.setCell, kept in step by the
 * suite), the player, `give`. The world is a real `World` (so listeners, kinds and the tracked index are the real ones) with
 * flat chunks that tests declare loaded; a cell in a chunk never declared reads -1, like an unloaded one.
 *
 *   const fake = createFakeHost({ packs: [myPack] });
 *   fake.loadFlat(16, 16);                        // chunk (16,16): bedrock, stone to y 19, air above
 *   fake.edit(264, 22, 264, id, 'place');          // an engine write with a kind, the way GameLoop makes one
 *   fake.step(0.1);                               // one tick (or fake.clock.advance + step)
 *   fake.out.toasts, fake.out.lines, fake.out.given, fake.mods.get()   // what the mod did
 *   fake.rec.mobs, fake.rec.fx, fake.rec.sounds, fake.rec.markers, fake.rec.hud   // what it drew, played and showed (Mod API v2)
 *   fake.log                                       // the ordered calls a stopping pack makes (see port-recorder.ts)
 *
 * Multiplayer (Mod API v3, `multi: true`): the same host with a roster. `addPlayer` / `removePlayer` / `setAway` / `movePlayer` / `setCount` /
 * `setResearch` drive the players; `hudOf`, `toastsOf`, `givenTo` and `soundsFor` read what each one got. Player ids start at 1 (id 0 is the host
 * itself and is nobody). `treasure(id)` and `zones()` follow the block: when the cell no longer holds the treasure, the record is gone (like the
 * server's `kingdom-gone`). A kingdom outlives its owner's visit: `zones()` still lists it, with `ownerId` null.
 *
 * `fake.step(dt)` is the ONLY thing that advances mod time (`api.now()` is ticks x 100). `fake.clock.advance` moves only the clock that
 * times a tick (the slow-tick warning), never mod time.
 */
import { World } from '../engine/world/world';
import type { EditKind } from '../engine/world/world';
import { BLOCK_BY_NAME, BLOCKS, isSolid } from '../data/blocks.data';
import { nearImageX, worldToChunk } from '../engine/world/coords';
import { cellInBox, playerBox } from '../game/blast-shapes';
import { applyModGive } from '../game/craft-apply';
import { lostText } from '../game/treasure-grant';
import { TREASURE_ID, kingdomBox } from '../net/kingdom-box';
import { MOD_WRITE_CALL_MAX, MOD_WRITE_TICK_MAX, TREASURE_LOSE_MAX } from '../game/loop';
import { clearDrawn, createModApi, createReader, worldReads, type AimCell, type ApiPort } from './api';
import { colorForRosterIndex } from './palette';
import { boxContains } from '../net/geotag-box';
import { createPortRecorder, type HudRowState, type SoundCall } from './port-recorder';
import { HostCore, type WorldBinding } from './host-core';
import { createTrackedIndex, type TrackedIndex } from './tracked';
import { feedFromWorld } from './edit-queue';
import { ModsStore, type ModHost, type ModsState } from './host-browser';
import { ACTIVE_PACKS } from './registry';
import type { Cell, LeaveWhy, ModMarker, ModPlayer, PackDef, Reader, ZoneInfo } from './types';

const BEDROCK = BLOCK_BY_NAME['bedrock'].id, STONE = BLOCK_BY_NAME['stone'].id;
/** The first y above the flat ground (stone up to GROUND - 1). */
const GROUND = 20;

// The recorded call types live in port-recorder.ts; they are re-exported here because tests import them from the fake host.
export type { MobCall, FxCall, SoundCall, HudRowState, LiveMob } from './port-recorder';

export type FakeOpts = {
	/** Storage and the enabled list a world would load with (the mods record of a save). */
	mods?: ModsState;
	/** Drawn boxes the fake allows alive in total (the real renderer's cap, ruling B8). `mobs.spawn` gives -1 past it. Default 260. */
	boxCap?: number;
	/** The compiled packs (default ACTIVE_PACKS). */
	packs?: readonly PackDef[];
	/** Packs on at the start (default: none, like a world that never had a pack). */
	active?: string[];
	seed?: number;
	/** A planet world: 256 high, wraps east-west. Default: a flat 64-high world. */
	wraps?: boolean;
	playerName?: string;
	/** A multiplayer host: a roster (`addPlayer`), per-player HUD, storage scopes, treasures and zones. Default: solo. */
	multi?: boolean;
};

/** What the fake keeps for one player's body: position, bag, research, aim, pickaxes. */
type FakeBody = {
	x: number; y: number; z: number; inventory: Record<string, number>; hotbar: number[]; selected: number;
	research: Set<string>; aim: Cell | null;
	/** Pickaxe tiers, so the real `applyCraft` works on this object (`owned` always holds 0, the hand). */
	tools: { owned: number[]; equipped: number };
};
/** A player of the multiplayer roster. */
type FakeRosterPlayer = FakeBody & { id: number; key: string; name: string; color: string; away: boolean };
const NO_RESEARCH: ReadonlySet<string> = new Set();
const newBody = (x: number, y: number, z: number): FakeBody => ({ x, y, z, inventory: {}, hotbar: Array<number>(9).fill(0), selected: 0, research: new Set<string>(), aim: null, tools: { owned: [0], equipped: 0 } });

export class FakeHost implements ModHost {
	readonly world: World;
	readonly core: HostCore;
	readonly mods: ModsStore;
	readonly clock = { ms: 0, advance: (ms: number) => { this.clock.ms += ms; } };
	/** The one local player. */
	readonly player: FakeBody = newBody(260.5, GROUND, 260.5);
	readonly out = {
		given: [] as { item: string; count: number; hotbar: boolean }[],
		toasts: [] as { text: string; merge?: string }[],
		clearedToasts: [] as string[],
		lines: new Map<string, string | null>(),
		bars: new Map<string, number | null>(),
		saves: 0,
		dirty: 0,
		enabled: [] as [string, boolean][],
	};
	private readonly recorder: ReturnType<typeof createPortRecorder>;
	/** Everything the mod drew, played and showed through the Mod API v2 ports, in call order (tests read it; nothing is drawn or played). */
	readonly rec: ReturnType<typeof createPortRecorder>['rec'];
	/** The mobs alive now, by id. */
	readonly liveMobs: ReturnType<typeof createPortRecorder>['liveMobs'];
	/** The ordered calls a stopping pack makes: the mobs, markers and cracks taken down, the HUD rows and lines (port-recorder.ts). */
	readonly log: string[];
	/** The solo treasure (S7), the way GameLoop keeps it: the placed cell (canonical x), null while it is in the bag. */
	treasureCell: Cell | null = null;
	/** What the engine told the player about the treasure (main.ts shows these as toasts; they are not the mod's). */
	readonly treasureToasts: string[] = [];
	private modWrites = 0;
	private listeners = 0;
	// ---- multiplayer state (empty in solo) ----
	private readonly multi: boolean;
	private readonly roster = new Map<number, FakeRosterPlayer>();
	private nextPlayerId = 1;
	/** The treasure cell of each owner, by key. Outlives the owner's visit; follows the block (see `liveTreasures`). */
	private readonly treasureCells = new Map<string, Cell>();
	private readonly refusedScopes = new Set<string>();
	private readonly givenBy = new Map<number, { item: string; count: number; hotbar: boolean }[]>();
	private readonly toastsBy = new Map<number, { text: string; merge?: string }[]>();
	/** `clearToasts(mod, playerId)` calls: a player left. */
	readonly clearedPlayerToasts: { mod: string; playerId: number }[] = [];
	private offFeed: (() => void) | null = null;
	private index: TrackedIndex | null = null;
	private readonly name: string;

	constructor(opts: FakeOpts = {}) {
		const { packs = ACTIVE_PACKS, active = [], seed = 1, wraps = false, playerName = 'Player' } = opts;
		this.name = playerName;
		this.multi = opts.multi === true;
		this.recorder = createPortRecorder({ packs, boxCap: opts.boxCap ?? 260 });
		this.rec = this.recorder.rec;
		this.liveMobs = this.recorder.liveMobs;
		this.log = this.recorder.log;
		this.world = wraps ? new World(seed, { height: 256, genVersion: 3, saveVersion: 3 }) : new World(seed);
		// Count the live edit listeners (the zero-cost rule: none while no pack is on).
		const add = this.world.addEditListener.bind(this.world);
		this.world.addEditListener = (fn) => {
			this.listeners++;
			const off = add(fn);
			let done = false;
			return () => { if (!done) { done = true; this.listeners--; off(); } };
		};
		this.mods = new ModsStore(opts.mods);
		const store = this.mods.io;
		const binding: WorldBinding = {
			attach: (queue) => {
				this.offFeed = feedFromWorld(this.world, queue);
				this.index = createTrackedIndex(this.world, queue, []);
			},
			detach: () => {
				this.offFeed?.();
				this.index?.dispose();
				this.offFeed = null;
				this.index = null;
			},
			setRows: (rows) => this.index?.setRows(rows),
			tracked: (rows) => this.index?.tracked(rows) ?? [],
		};
		const port = this.port();
		this.core = new HostCore({
			packs,
			seed,
			nowMs: () => this.clock.ms,
			markDirty: () => { this.out.dirty++; },
			multi: this.multi,
			store: {
				load: (p, scope) => store.load(p, scope),
				save: (p, r, scope) => { this.out.saves++; store.save(p, r, scope); },
				setEnabled: (p, on) => { this.out.enabled.push([p, on]); store.setEnabled(p, on); },
				refused: (_p, scope) => this.refusedScopes.has(scope),
			},
			hud: {
				setLine: (m, t) => { this.log.push(`hud.setLine:${m}:${t}`); this.out.lines.set(m, t); },
				setBar: (m, f) => { this.log.push(`hud.setBar:${m}:${f}`); this.out.bars.set(m, f); },
				...this.recorder.hud,
			},
			toast: (text, o) => {
				const t = o?.merge === undefined ? { text } : { text, merge: o.merge };
				this.out.toasts.push(t);
				const id = o?.playerId ?? 0;
				const mine = this.toastsBy.get(id) ?? [];
				mine.push(t);
				this.toastsBy.set(id, mine);
			},
			clearToasts: (m, playerId) => {
				if (playerId === undefined) this.out.clearedToasts.push(m);
				else this.clearedPlayerToasts.push({ mod: m, playerId });
			},
			clearDrawn: (pack) => clearDrawn(pack, port, this.recorder.markers),
			markers: () => [...this.rec.markers.values()],
			beginTick: () => { this.modWrites = 0; },
			me: () => this.meNow(),
			world: binding,
			createApi: (ctx) => createModApi(port, ctx),
		}, active);
	}

	// ---- ModHost ----
	step(dtSeconds: number): void { this.core.step(dtSeconds); }
	setPackEnabled(name: string, on: boolean): void { this.core.setPackEnabled(name, on); }
	notifyCraft(playerId: number, recipeId: string, kind: 'block' | 'pickaxe' | 'research'): void { this.core.notifyCraft(playerId, recipeId, kind); }
	notifyCode(playerId: number, text: string): string | undefined { return this.core.notifyCode(playerId, text); }
	dispose(): void { this.core.dispose(); }
	enabledPacks(): string[] { return this.core.enabledPacks(); }
	markers(): readonly ModMarker[] { return this.core.markers(); }
	get stats(): { lastTickMs: number } { return this.core.stats; }

	// ---- the roster (multiplayer) ----
	/** A player joins (the roster id from 1; the key defaults to the lowercase name; the colour is by roster order). The host hears `playerJoined`. */
	addPlayer(o: { name: string; key?: string; x?: number; y?: number; z?: number }): number {
		if (!this.multi) throw new Error('addPlayer needs createFakeHost({ multi: true })');
		const id = this.nextPlayerId++;
		const p: FakeRosterPlayer = { ...newBody(o.x ?? 260.5, o.y ?? GROUND, o.z ?? 260.5), id, key: o.key ?? o.name.toLowerCase(), name: o.name, color: colorForRosterIndex(id - 1), away: false };
		this.roster.set(id, p);
		this.core.playerJoined(this.modPlayer(p));
		return id;
	}

	/** A player leaves. The host hears `playerLeft` (the packs' `onLeave` runs while he is still on the roster). His kingdom stays. */
	removePlayer(id: number, why: LeaveWhy = 'exit'): void {
		const p = this.roster.get(id);
		if (p === undefined) return;
		this.core.playerLeft(this.modPlayer(p), why);
		this.roster.delete(id);
	}

	setAway(id: number, away: boolean): void {
		const p = this.roster.get(id);
		if (p === undefined) return;
		p.away = away;
		this.core.setAway(id, away);
	}

	movePlayer(id: number, x: number, y: number, z: number): void {
		const b = this.bodyOf(id);
		if (b !== undefined) Object.assign(b, { x, y, z });
	}

	setCount(id: number, item: string, n: number): void {
		const b = this.bodyOf(id);
		if (b !== undefined) b.inventory[item] = n;
	}

	setResearch(id: number, ids: string[]): void {
		const b = this.bodyOf(id);
		if (b !== undefined) b.research = new Set(ids);
	}

	/** Makes the server refuse writes of this storage scope (a player key, or '' for the world): `storage.set` returns false from then on. */
	refuseScope(scope: string): void {
		this.refusedScopes.add(scope);
	}

	/** What a player's HUD shows now (id 0, solo and the host: `rec.hud` itself). */
	hudOf(id: number): Map<string, HudRowState> {
		return this.recorder.hudOf(id);
	}

	toastsOf(id: number): { text: string; merge?: string }[] {
		return this.toastsBy.get(id) ?? [];
	}

	givenTo(id: number): { item: string; count: number; hotbar: boolean }[] {
		return this.givenBy.get(id) ?? [];
	}

	/** The sounds this player heard: the ones with `to` set to him, and the ones with no `to`. */
	soundsFor(id: number): SoundCall[] {
		return this.rec.sounds.filter((s) => s.to === undefined || s.to === id);
	}

	/** The kingdoms now (every owner with a standing treasure; `ownerId` is null while the owner is not on the roster). */
	get zonesNow(): ZoneInfo[] {
		return this.zones();
	}

	/** The server says the owner's kingdom is gone (the treasure was mined, or fell): the record goes. */
	kingdomGone(ownerKey: string): void {
		this.treasureCells.delete(ownerKey);
	}

	// ---- the world, as a test sets it up ----
	/** Declares chunk (cx, cz) loaded: bedrock at y 0, stone up to y 19, air above. */
	loadFlat(cx: number, cz: number): void {
		const c = this.world.ensureChunk(cx, cz);
		c.blocks.fill(0);
		c.blocks.fill(STONE, 256, GROUND * 256);
		c.blocks.fill(BEDROCK, 0, 256);
		c.lights.fill(0);
		c.liquidFrontier.clear();
	}

	/** The read-only API over this world (what the navigator takes): the same reads a mod gets. */
	reader(): Reader {
		return createReader(worldReads(this.world));
	}

	/** The block at a cell as the engine sees it (generates nothing: -1 for an unloaded chunk). */
	cell(x: number, y: number, z: number): number {
		return worldReads(this.world).read(this.world.canonX(x), y, z);
	}

	chunkCount(): number {
		return [...this.world.allChunks()].length;
	}

	/** Live edit listeners (feed + tracked index): 0 while no pack is on. */
	listenerCount(): number { return this.listeners; }

	/** An engine write in the kind scope `kind` (null: no scope, an unlabelled write such as a drain). */
	edit(x: number, y: number, z: number, id: number, kind: EditKind | null): void {
		if (kind === null) this.world.setBlock(x, y, z, id);
		else this.world.withKind(kind, () => this.world.setBlock(x, y, z, id));
	}

	/**
	 * The player places his treasure at a cell (what GameLoop.placeBlock does in solo): the block is written and `treasure()` reports it.
	 * Multi: `playerId` names the owner (a roster id); his kingdom is the 31-cell box around the cell.
	 */
	placeTreasure(x: number, y: number, z: number, playerId = 0): void {
		this.edit(x, y, z, TREASURE_ID, 'place');
		const r = this.world.resolve(x, y, z)!;
		if (!this.multi) { this.treasureCell = { x: r.x, y: r.y, z: r.z }; return; }
		const owner = this.roster.get(playerId);
		if (owner === undefined) throw new Error(`placeTreasure: player ${playerId} is not on the roster`);
		this.treasureCells.set(owner.key, { x: r.x, y: r.y, z: r.z });
	}

	/** A liquid flow write (setBlockFlow, never labelled). */
	flow(x: number, y: number, z: number, id: number): void {
		this.world.setBlockFlow(x, y, z, id, 1);
	}

	// ---- the port: what the engine does for the API ----
	private port(): ApiPort {
		const world = this.world;
		return {
			...worldReads(world),
			setCell: (x, y, z, id) => this.writeMany([{ x, y, z, id }]) > 0,
			setCells: (cells) => this.writeMany(cells.slice(0, MOD_WRITE_CALL_MAX)),
			aim: (playerId) => {
				const aim = this.bodyOf(playerId)?.aim;
				return aim === undefined || aim === null ? null : ({ ...aim, id: this.cell(aim.x, aim.y, aim.z) } satisfies AimCell);
			},
			me: () => this.meNow(),
			players: () => (this.multi ? [...this.roster.values()].map((p) => this.modPlayer(p)) : [this.meNow()]),
			count: (playerId, item) => this.bodyOf(playerId)?.inventory[item] ?? 0,
			research: (playerId) => this.bodyOf(playerId)?.research ?? NO_RESEARCH,
			give: (playerId, item, count, hotbar) => {
				const body = this.bodyOf(playerId);
				if (body === undefined) return false;
				const entry = { item, count, hotbar };
				this.out.given.push(entry);
				const mine = this.givenBy.get(playerId) ?? [];
				mine.push(entry);
				this.givenBy.set(playerId, mine);
				return applyModGive(body, item, count, hotbar);
			},
			away: (playerId) => this.roster.get(playerId)?.away === true,
			zones: () => this.zones(),
			treasure: (playerId) => {
				const t = this.treasureOf(playerId);
				return t === null ? null : { ...t };
			},
			loseTreasure: (playerId, cells, note) => this.loseCells(playerId, cells, note),
			...this.recorder.ports,
			markers: this.recorder.markers,
		};
	}

	/** The body of a player: solo, id 0 only; multi, a roster id. Undefined for nobody (the host itself, an unknown id). */
	private bodyOf(playerId: number): FakeBody | undefined {
		return this.multi ? this.roster.get(playerId) : playerId === 0 ? this.player : undefined;
	}

	/** Every body that blocks a cell (solo: the one player; multi: the roster). */
	private bodies(): FakeBody[] {
		return this.multi ? [...this.roster.values()] : [this.player];
	}

	/** Solo: the player (id 0). Multi: the host itself, `{ id: 0, key: '', name: <mod> }`. */
	private meNow(): ModPlayer {
		if (this.multi) return { id: 0, key: '', name: 'mod', x: 0, y: 0, z: 0 };
		return { id: 0, key: this.name, name: this.name, x: this.world.canonX(this.player.x), y: this.player.y, z: this.player.z };
	}

	private modPlayer(p: FakeRosterPlayer): ModPlayer {
		return { id: p.id, key: p.key, name: p.name, x: this.world.canonX(p.x), y: p.y, z: p.z, color: p.color, ...(p.away ? { away: true } : {}) };
	}

	/**
	 * The treasure records that still hold: a record whose chunk is loaded and whose cell is no longer the treasure block is dropped (the
	 * server's `kingdom-gone`). Reading is where the check runs, so every write path counts: `edit`, `flow`, a mod's `setBlock`, the world itself.
	 */
	private liveTreasures(): Map<string, Cell> {
		for (const [key, c] of [...this.treasureCells]) {
			const id = this.cell(c.x, c.y, c.z);
			if (id !== -1 && id !== TREASURE_ID) this.treasureCells.delete(key);
		}
		return this.treasureCells;
	}

	/** The treasure cell of a player now, or null. Solo: the one record (it may be stale, like GameLoop's, until a lose clears it). */
	private treasureOf(playerId: number): Cell | null {
		if (!this.multi) return playerId === 0 ? this.treasureCell : null;
		const p = this.roster.get(playerId);
		return p === undefined ? null : this.liveTreasures().get(p.key) ?? null;
	}

	private zones(): ZoneInfo[] {
		if (!this.multi) return [];
		const online = new Map([...this.roster.values()].map((p) => [p.key, p.id] as const));
		return [...this.liveTreasures()].map(([ownerKey, c]) => ({ ownerKey, ownerId: online.get(ownerKey) ?? null, box: kingdomBox(c.x, c.y, c.z, this.world.height) }));
	}

	/** GameLoop.loseTreasure's rules (the suite pins both): the placed treasure must be among the cells; only they are written. Multi: every cell must lie in the owner's box. */
	private loseCells(playerId: number, cells: readonly Cell[], note?: string): boolean {
		const body = this.bodyOf(playerId);
		const t = this.treasureOf(playerId);
		if (body === undefined || t === null || !Array.isArray(cells) || cells.length > TREASURE_LOSE_MAX) return false;
		if (this.multi) {
			const box = kingdomBox(t.x, t.y, t.z, this.world.height);
			const inside = (c: Cell | null) => c !== null && typeof c === 'object' && Number.isInteger(c.x) && Number.isInteger(c.y) && Number.isInteger(c.z) && boxContains(box, this.world.canonX(c.x), c.y, c.z);
			if (!cells.every(inside)) return false;
		}
		const listed = (c: Cell | null): boolean => {
			if (c === null || typeof c !== 'object' || !Number.isInteger(c.x) || !Number.isInteger(c.y) || !Number.isInteger(c.z)) return false;
			const r = this.world.resolve(c.x, c.y, c.z);
			return r !== null && r.x === t.x && r.y === t.y && r.z === t.z;
		};
		if (!cells.some(listed)) return false;
		const held = this.world.resolve(t.x, t.y, t.z);
		if (held !== null) {
			const { cx, cz, lx, lz } = worldToChunk(held.x, held.z);
			const chunk = this.world.getChunk(cx, cz);
			if (chunk !== undefined && chunk.get(lx, held.y, lz) !== TREASURE_ID) { // a stale record: nothing is written over whatever stands there
				this.dropTreasure(playerId);
				return false;
			}
		}
		if (this.writeOne(t.x, t.y, t.z, 0, t) === 'refused') return false;
		for (const c of cells) if (c !== null && typeof c === 'object') this.writeOne(c.x, c.y, c.z, 0, t);
		this.dropTreasure(playerId);
		body.inventory.treasure_block = 1;
		this.treasureToasts.push(lostText(true, '', note)); // the fake has no bar to run out of: the block is simply back
		this.out.dirty++;
		return true;
	}

	private dropTreasure(playerId: number): void {
		if (!this.multi) { this.treasureCell = null; return; }
		const p = this.roster.get(playerId);
		if (p !== undefined) this.treasureCells.delete(p.key);
	}

	/** GameLoop.setCells' rules: how many cells now hold their id. The suite pins both to the same answers. */
	private writeMany(cells: readonly { x: number; y: number; z: number; id: number }[]): number {
		let ok = 0;
		for (const c of cells) if (this.writeOne(c.x, c.y, c.z, c.id) !== 'refused') ok++;
		return ok;
	}

	/** `lose`: loseTreasure's treasure cell (an old 1009 may go there only; the write has no per-tick budget). */
	private writeOne(x: number, y: number, z: number, id: number, lose?: Cell): 'written' | 'same' | 'refused' {
		const world = this.world;
		if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || !Number.isInteger(id) || BLOCKS[id] === undefined) return 'refused';
		const r = world.resolve(x, y, z);
		if (!r) return 'refused';
		const { cx, cz, lx, lz } = worldToChunk(r.x, r.z);
		const chunk = world.getChunk(cx, cz);
		if (!chunk) return 'refused';
		const oldId = chunk.get(lx, r.y, lz);
		const treasureCell = lose !== undefined && r.x === lose.x && r.y === lose.y && r.z === lose.z;
		if (id === TREASURE_ID || (oldId === TREASURE_ID && !treasureCell) || id === BEDROCK || oldId === BEDROCK) return 'refused';
		if (world.editGuard && !world.editGuard(r.x, r.y, r.z)) return 'refused';
		if (isSolid(id) && this.bodies().some((b) => cellInBox(nearImageX(r.x, b.x, world.wraps), r.y, r.z, playerBox([b.x, b.y, b.z])))) return 'refused';
		if (oldId === id) return 'same';
		if (lose === undefined) {
			if (this.modWrites >= MOD_WRITE_TICK_MAX) return 'refused';
			this.modWrites++;
		}
		world.withKind('mod', () => world.setBlock(r.x, r.y, r.z, id));
		return 'written';
	}
}

export function createFakeHost(opts: FakeOpts = {}): FakeHost {
	return new FakeHost(opts);
}
