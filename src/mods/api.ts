/**
 * The Mod API v1 (mod system spec §7.2), built once for both hosts. A host supplies an `ApiPort` (what only it can do:
 * read and write cells, find the player, hand out items) and an `ApiCtx` (what the host core owns per pack: HUD, toast,
 * storage, time, random, the tracked set). `createModApi` then makes the object a pack's `rules().init(api)` receives.
 * Everything that is a rule (what a read returns for an unloaded cell, which gives are refused, how storage is measured)
 * lives here, so the browser host and the fake host cannot disagree about it.
 *
 * Also here, because both hosts need them: the fixed-step `Stepper`, `seededRandom`, `createModStorage`, `resolveGive`,
 * `scanDown`. All of them are pure (no World, no DOM) and tested in api.test.ts.
 *
 * Positions are canonical (x wrapped on a planet world). Solo has one player, id 0. Every per-player verb takes a player id and
 * the PORT answers for it (Mod API v3, spec C section 6): the solo port answers only id 0, so any other id reads as "nobody";
 * the multiplayer host answers for the roster.
 */
import { BLOCKS, BLOCK_BY_NAME, AIR } from '../data/blocks.data';
import { TREASURE_ID } from '../net/kingdom-box';
import { baseIdOf, itemNameOf, isItemOnly, variantId, variantInfo } from './variants';
import { packOf } from './registry';
import { MOD_STORAGE_MAX_BYTES, storageBytes, validStorageKey } from './storage-size';
import { researchLevel } from '../game/research';
import type { World } from '../engine/world/world';
import { WORLD_SIZE_X, WORLD_SIZE_Z, worldToChunk, wrapDeltaX } from '../engine/world/coords';
import type { Cell, HudBarOpts, HudRowOpts, ModApi, ModMarker, ModPlayer, PackDef, Reader, Vec3, ZoneInfo } from './types';

// ---- The fixed step (spec §7.4) --------------------------------------------------------------------------------------

export const STEP_MS = 100;
export const MAX_TICKS_PER_STEP = 5;
/** The tolerance that makes the last tick of a long run fire: 1000/hz ms frames add up to 99.99999999999 ms, not 100. */
const STEP_EPSILON_MS = 1e-6;

/**
 * `acc += dt * 1000; while (acc >= 100 - 1e-6) { acc -= 100; tick }`, at most 5 ticks per call. The renderer clamps a frame to
 * 100 ms, so the game ticks at most once per frame and runs slower than real time below 10 fps; it does not catch up.
 * (Past 5 ticks in one call the rest is dropped, so a long hitch cannot make the next frames tick in a burst.)
 */
export class Stepper {
	private acc = 0;

	constructor(private readonly tick: () => void) {}

	step(dtSeconds: number): void {
		if (!(dtSeconds > 0) || dtSeconds === Infinity) return;
		this.acc += dtSeconds * 1000;
		let n = 0;
		while (this.acc >= STEP_MS - STEP_EPSILON_MS && n < MAX_TICKS_PER_STEP) {
			this.acc -= STEP_MS;
			n++;
			this.tick();
		}
		if (this.acc >= STEP_MS - STEP_EPSILON_MS) this.acc = 0;
	}

	reset(): void {
		this.acc = 0;
	}
}

// ---- random ----------------------------------------------------------------------------------------------------------

/** mulberry32 seeded from an FNV-1a hash of the world seed and the mod's name: the same world and mod give the same run. */
export function seededRandom(seed: number, name: string): () => number {
	let h = 0x811c9dc5;
	for (const ch of `${seed}|${name}`) {
		h ^= ch.codePointAt(0)!;
		h = Math.imul(h, 0x01000193);
	}
	let a = h >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// ---- storage (ruling A6) ---------------------------------------------------------------------------------------------

/** `refused`: true once the server refused a write of this scope (the node host knows from a `mod-ack`); `set` then returns false and stores nothing. */
type StorageIO = { get(): Record<string, unknown>; set(next: Record<string, unknown>): void; refused?(): boolean };

function checkKey(key: string): void {
	if (typeof key !== 'string' || !validStorageKey(key)) throw new TypeError(`mod storage: bad key ${JSON.stringify(key)} (use 1 to 64 of A-Z a-z 0-9 _ : . -)`);
}

/**
 * Keyed JSON, at most 64 KiB (UTF-8 bytes of the stringified record). `get` returns a copy; `set` returns false when the
 * record would pass the cap or the scope was refused by the server (not an error), true when it stored the value or the key already held it. `onChange` runs only for a
 * real change. A bad key, and a value JSON cannot hold (a cycle, a BigInt), throw TypeError: both are mod bugs. `undefined` removes the key.
 */
export function createModStorage(io: StorageIO, onChange: () => void): ModApi['storage'] {
	const has = (rec: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(rec, key);
	return {
		get(key) {
			checkKey(key);
			const rec = io.get();
			return has(rec, key) ? JSON.parse(JSON.stringify(rec[key])) : undefined;
		},
		set(key, json) {
			checkKey(key);
			const text = JSON.stringify(json); // throws TypeError for a cycle or a BigInt
			if (io.refused?.() === true) return false;
			const cur = io.get();
			let next: Record<string, unknown>;
			if (text === undefined) {
				if (!has(cur, key)) return true;
				next = { ...cur };
				delete next[key];
			} else {
				if (has(cur, key) && JSON.stringify(cur[key]) === text) return true;
				next = { ...cur, [key]: JSON.parse(text) };
			}
			if (storageBytes(next) > MOD_STORAGE_MAX_BYTES) return false;
			io.set(next);
			onChange();
			return true;
		},
		keys: () => Object.keys(io.get()),
		bytes: () => storageBytes(io.get()),
	};
}

// ---- give (spec §7.2 Items) -----------------------------------------------------------------------------------------

/** The treasure is never given by a mod (it could duplicate the placed one): only the grant and `loseTreasure` create it. */
const TREASURE_NAME = BLOCKS[TREASURE_ID].name;

export type GiveCtx = { isPackOn(pack: string): boolean };

/**
 * What `give` hands to the host, or null for a refusal: an unknown name, air, a count that is not a positive integer, the
 * treasure (always), a block of a compiled pack that is not on in this world. A variant name is mapped to its base item
 * (`turret__e` gives `turret`); `hotbar` defaults to false and is ignored for an itemOnly block.
 */
export function resolveGive(name: unknown, count: unknown, hotbar: boolean | undefined, ctx: GiveCtx): { item: string; hotbar: boolean } | null {
	if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(BLOCK_BY_NAME, name)) return null;
	if (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) return null;
	const id = BLOCK_BY_NAME[name].id;
	if (id === AIR) return null;
	const base = baseIdOf(id), item = itemNameOf(id);
	const pack = packOf(base);
	if (pack !== undefined && !ctx.isPackOn(pack.name)) return null;
	if (item === TREASURE_NAME) return null;
	return { item, hotbar: hotbar === true && !isItemOnly(base) };
}

// ---- surface ---------------------------------------------------------------------------------------------------------

/** The y of the first solid block scanning down from the top of a column (leaves included), -1 when the column has none. `at(y)` reads one cell. */
export function scanDown(at: (y: number) => number, height: number): number {
	for (let y = height - 1; y >= 0; y--) {
		const id = at(y);
		if (id >= 0 && BLOCKS[id]?.solid === true) return y;
	}
	return -1;
}

// ---- the API ---------------------------------------------------------------------------------------------------------

export type AimCell = Cell & { id: number };

/** What only a host can do. `read` takes integer coordinates, x already canonical; it never generates a chunk. */
export interface ApiPort {
	readonly height: number;
	canonX(x: number): number;
	/** The wrapped east-west delta `bx - ax` (the short way round on a planet world). */
	dx(ax: number, bx: number): number;
	/** The block id, or -1 when the chunk is not loaded or the cell is outside the world. */
	read(x: number, y: number, z: number): number;
	isLoaded(x: number, z: number): boolean;
	/** The first solid y scanning down (-1: unloaded or none), done with one chunk fetch. */
	surfaceY(x: number, z: number): number;
	setCell(x: number, y: number, z: number, id: number): boolean;
	setCells(cells: readonly (Cell & { id: number })[]): number;
	/** Mod API v3: every per-player verb takes the player's id. An unknown id answers nobody: 0, an empty set, null, false. */
	aim(playerId: number): AimCell | null;
	/** Solo: the player (id 0, x canonical). Multi: the host itself, `{ id: 0, key: '', name: <mod> }`. */
	me(): ModPlayer;
	/** Solo: [me()]. Multi: the roster (bots never appear). Positions are canonical. */
	players(): ModPlayer[];
	count(playerId: number, item: string): number;
	research(playerId: number): ReadonlySet<string>;
	/** Called after resolveGive accepted: put `count` of the base item `item` in the inventory (and on the bar when `hotbar`). An unknown id: false. */
	give(playerId: number, item: string, count: number, hotbar: boolean): boolean;
	/** True while the player is away from the game (multiplayer; solo and unknown ids: false). */
	away(playerId: number): boolean;
	/** Every kingdom, online or not. Solo: []. */
	zones(): readonly ZoneInfo[];
	/** Spec §7.2 treasure(playerId) / loseTreasure(playerId, cells): S7 fills them; until then null and false. */
	treasure(playerId: number): Cell | null;
	/** `note` (already cut) is added to the engine's lost-treasure toast. */
	loseTreasure(playerId: number, cells: readonly Cell[], note?: string): boolean;
	// ---- Mod API v2 ports (spec B §4). Each is optional: a host without it answers the harmless default (-1, false, nothing). ----
	/** Drawn mobs. `spawn` gives the id, or -1 over the box cap. `model` is a model of the calling pack; x is canonical. */
	mobs?: {
		/** `tint` (`#rrggbb`) is a hint for the colour of the mob (its owner, in multiplayer); absent: the model's own colours. */
		spawn(pack: string, model: string, x: number, y: number, z: number, yaw: number, tint?: string): number;
		move(id: number, x: number, y: number, z: number, yaw: number): void;
		hurt(id: number): void;
		remove(id: number, how: 'puff' | 'silent'): void;
		/** Takes down every mob of `pack` (`mobs.clear()` of that pack, and the host's cleanup when the pack stops). */
		clear(pack: string): void;
	};
	fx?: {
		shot(pack: string, from: Vec3, to: Vec3, opts: { speed: number; look: string; arc?: number }): void;
		puff(x: number, y: number, z: number, opts: { color?: number; n?: number }): void;
		blast(x: number, y: number, z: number, radius: number | undefined): void;
		/** `key` is already `mod:<pack>:<key>`. */
		cracks(key: string, cells: readonly Cell[] | null, stage: number): void;
		/** Takes down every crack group whose key starts with `prefix` (`mod:<pack>:`; the host's cleanup when the pack stops). */
		clearCracks(prefix: string): void;
	};
	/** `pack` resolves the name against that pack's `SoundDef` rows (and `tnt`). */
	sound?: { play(pack: string, name: string, at: Vec3 | null, gain: number | undefined, to?: number): void };
	/** `key` is already `<pack>:<key>`. */
	markers?: { set(key: string, marker: ModMarker | null): void };
}

/** What the host core owns for one pack. */
export interface ApiCtx {
	pack: PackDef;
	isPackOn(name: string): boolean;
	/** This pack's tracked rows. */
	tracked(): Iterable<Cell & { id: number }>;
	now(): number;
	random(): number;
	/** A call for a player who is not on the roster is dropped (solo: only id 0). */
	hud: { line(playerId: number, text: string | null, opts?: HudRowOpts): void; bar(playerId: number, fraction: number | null, opts?: HudBarOpts): void; toast(playerId: number, text: string, merge?: string): void };
	storage: ModApi['storage'];
	/** One player's storage scope (solo, id 0: `storage` itself). An unknown id: a storage that reads empty and refuses writes. */
	playerStorage(playerId: number): ModApi['storage'];
}

/**
 * The read half of an ApiPort over a real World, used by both hosts. It never generates a chunk: it asks `getChunk`, and a cell
 * outside the world (x, z, y) reads -1 like an unloaded one. `x` is canonical.
 */
export function worldReads(world: World): Pick<ApiPort, 'height' | 'canonX' | 'dx' | 'read' | 'isLoaded' | 'surfaceY'> {
	const inside = (x: number, z: number) => x >= 0 && x < WORLD_SIZE_X && z >= 0 && z < WORLD_SIZE_Z;
	return {
		height: world.height,
		canonX: (x) => world.canonX(x),
		dx: (ax, bx) => (world.wraps ? wrapDeltaX(bx - ax) : bx - ax),
		read(x, y, z) {
			if (y < 0 || y >= world.height || !inside(x, z)) return -1;
			const { cx, cz, lx, lz } = worldToChunk(x, z);
			return world.getChunk(cx, cz)?.get(lx, y, lz) ?? -1;
		},
		isLoaded(x, z) {
			if (!inside(x, z)) return false;
			const { cx, cz } = worldToChunk(x, z);
			return world.getChunk(cx, cz) !== undefined;
		},
		surfaceY(x, z) {
			if (!inside(x, z)) return -1;
			const { cx, cz, lx, lz } = worldToChunk(x, z);
			const chunk = world.getChunk(cx, cz);
			return chunk === undefined ? -1 : scanDown((y) => chunk.get(lx, y, lz), world.height);
		},
	};
}

/** The one sound the engine owns that a pack may play without a row (the blast). */
const ENGINE_SOUND = 'tnt';
/** The most cells one crack group may hold (`fx.cracks`): the overlay draws every cell. */
export const CRACK_CELLS_MAX = 4096;

const solidId = (id: number) => id >= 0 && BLOCKS[id]?.solid === true;

/**
 * The read-only part of the API (what the navigator needs, spec B §7): `block` floors and canonicalises x and reads -1 for an
 * unloaded cell. `createModApi` uses it, and `FakeHost.reader()` hands it to tests, so both read the same way.
 */
export function createReader(port: Pick<ApiPort, 'height' | 'canonX' | 'dx' | 'read'>): Reader {
	const block = (x: number, y: number, z: number): number => {
		const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
		if (!Number.isFinite(ix + iy + iz)) return -1;
		return port.read(port.canonX(ix), iy, iz);
	};
	return {
		block,
		isSolid: (x, y, z) => solidId(block(x, y, z)),
		blockInfo: (id) => {
			const b = BLOCKS[id];
			return b === undefined
				? { name: '', hardness: 0, solid: false, liquid: 'none', transparent: false }
				: { name: b.name, hardness: b.hardness, solid: b.solid, liquid: b.liquid, transparent: b.transparent };
		},
		height: port.height,
		dx: (ax, bx) => port.dx(ax, bx),
		canonX: (x) => port.canonX(x),
	};
}

/**
 * The marker port over a Map keyed `<pack>:<key>`, shared by both hosts: the browser host keeps the live markers for the M map
 * (`ModHost.markers()`), the fake host records them. `clear(pack)` drops every marker of one pack (the prefix includes the colon,
 * so pack `fix` never touches pack `fixer`). `onSet` hears every change, `null` for a removal.
 */
export function markerPort(map: Map<string, ModMarker>, onSet?: (key: string, marker: ModMarker | null) => void) {
	const set = (key: string, marker: ModMarker | null): void => {
		if (marker === null) map.delete(key);
		else map.set(key, marker);
		onSet?.(key, marker);
	};
	return {
		set,
		clear(pack: string): void {
			for (const key of [...map.keys()]) if (key.startsWith(`${pack}:`)) set(key, null);
		},
	};
}

/**
 * Takes down what a pack drew, in the order of spec B §4: its mobs, its markers, its `mod:<pack>:` cracks. Both hosts call it when a
 * pack stops (switched off, crashed, or the world ends), after the rules' `onLeave`/`dispose` and before the HUD rows go.
 */
export function clearDrawn(pack: string, ports: Pick<ApiPort, 'mobs' | 'fx'>, markers: { clear(pack: string): void }): void {
	ports.mobs?.clear(pack);
	markers.clear(pack);
	ports.fx?.clearCracks(`mod:${pack}:`);
}

export function createModApi(port: ApiPort, ctx: ApiCtx): ModApi {
	/** Solo: the player. Multi: the host itself (key ''), named after the pack that asks. */
	const me = (): ModPlayer => {
		const p = port.me();
		return p.key === '' ? { ...p, name: ctx.pack.name } : p;
	};
	const reader = createReader(port);
	/** The ids of the mobs this pack spawned and has not removed. */
	const ownMobs = new Set<number>();
	return {
		...reader,
		isLoaded: (x, z) => {
			const ix = Math.floor(x), iz = Math.floor(z);
			return Number.isFinite(ix + iz) && port.isLoaded(port.canonX(ix), iz);
		},
		surfaceY: (x, z) => {
			const ix = Math.floor(x), iz = Math.floor(z);
			return Number.isFinite(ix + iz) ? port.surfaceY(port.canonX(ix), iz) : -1;
		},
		name: (id) => BLOCKS[id]?.name ?? '',
		idOf: (name) => (typeof name === 'string' && Object.prototype.hasOwnProperty.call(BLOCK_BY_NAME, name) ? BLOCK_BY_NAME[name].id : -1),
		variant: (id) => variantInfo(id),
		withVariant: (id, v) => {
			const info = variantInfo(id);
			if (info === null) return id;
			const facing = v.facing ?? info.facing ?? 0;
			if (!Number.isInteger(facing) || facing < 0 || facing > 3) return id; // a facing past 3 would land on another row
			return variantId(info.base, facing as 0 | 1 | 2 | 3, v.empty ?? info.empty);
		},
		setBlock: (x, y, z, id) => port.setCell(x, y, z, id), // a fraction is refused, like setBlocks and GameLoop.setCell
		setBlocks: (cells) => port.setCells(cells),
		tracked: () => ctx.tracked(),
		players: () => port.players().map((p) => (port.away(p.id) ? { ...p, away: true } : p)),
		me,
		count: (playerId, name) => {
			if (typeof playerId !== 'number' || typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(BLOCK_BY_NAME, name)) return 0;
			return port.count(playerId, itemNameOf(BLOCK_BY_NAME[name].id));
		},
		aim: (playerId) => (typeof playerId === 'number' ? port.aim(playerId) : null),
		researchLevel: (playerId) => (typeof playerId === 'number' ? researchLevel(port.research(playerId), ctx.pack.research) : 0),
		hasResearch: (playerId, id) => typeof playerId === 'number' && port.research(playerId).has(id),
		treasure: (playerId) => (typeof playerId === 'number' ? port.treasure(playerId) : null),
		loseTreasure: (playerId, cells, opts) => {
			if (typeof playerId !== 'number') return false;
			const note = typeof opts?.note === 'string' && opts.note !== '' ? opts.note.slice(0, 120) : undefined;
			return note === undefined ? port.loseTreasure(playerId, cells) : port.loseTreasure(playerId, cells, note);
		},
		give: (playerId, name, count, opts) => {
			if (typeof playerId !== 'number') return false;
			const g = resolveGive(name, count, opts?.hotbar, { isPackOn: ctx.isPackOn });
			return g !== null && port.give(playerId, g.item, count, g.hotbar);
		},
		hud: {
			line: (playerId, text, opts) => ctx.hud.line(playerId, typeof text === 'string' && text !== '' ? text : null, rowOpts(opts)),
			bar: (playerId, fraction, opts) => ctx.hud.bar(playerId, typeof fraction === 'number' && fraction === fraction ? Math.min(1, Math.max(0, fraction)) : null, barOpts(opts)),
		},
		toast: (playerId, text, opts) => {
			if (typeof text === 'string' && text !== '') ctx.hud.toast(playerId, text.slice(0, 120), typeof opts?.merge === 'string' && opts.merge !== '' ? opts.merge : undefined);
		},
		storage: ctx.storage,
		playerStorage: (playerId) => ctx.playerStorage(playerId),
		zones: () => port.zones(),
		now: () => ctx.now(),
		random: () => ctx.random(),
		mobs: {
			spawn: (model, x, y, z, opts) => {
				if (port.mobs === undefined || typeof model !== 'string' || !ctx.pack.mobModels.some((m) => m.name === model) || !finite(x, y, z)) return -1;
				const tint = typeof opts?.tint === 'string' && COLOR_PATTERN.test(opts.tint) ? opts.tint : undefined;
				const id = tint === undefined
					? port.mobs.spawn(ctx.pack.name, model, port.canonX(x), y, z, finite(opts?.yaw) ? opts!.yaw! : 0)
					: port.mobs.spawn(ctx.pack.name, model, port.canonX(x), y, z, finite(opts?.yaw) ? opts!.yaw! : 0, tint);
				if (id >= 0) ownMobs.add(id);
				return id;
			},
			// Only a mob THIS pack spawned can be moved, hurt or removed (final review 1): another pack's id, or one never spawned, is ignored.
			move: (id, x, y, z, yaw) => { if (ownMobs.has(id) && finite(x, y, z, yaw)) port.mobs?.move(id, port.canonX(x), y, z, yaw); },
			hurt: (id) => { if (ownMobs.has(id)) port.mobs?.hurt(id); },
			remove: (id, how) => {
				if (!ownMobs.delete(id)) return;
				port.mobs?.remove(id, how === 'silent' ? 'silent' : 'puff');
			},
			clear: () => { ownMobs.clear(); port.mobs?.clear(ctx.pack.name); },
		},
		fx: {
			shot: (from, to, opts) => {
				if (port.fx === undefined || !finite(from?.x, from?.y, from?.z, to?.x, to?.y, to?.z, opts?.speed) || !ctx.pack.projectiles.some((p) => p.name === opts.look)) return;
				port.fx.shot(ctx.pack.name, { x: port.canonX(from.x), y: from.y, z: from.z }, { x: port.canonX(to.x), y: to.y, z: to.z }, opts.arc === undefined || !finite(opts.arc) ? { speed: opts.speed, look: opts.look } : { speed: opts.speed, look: opts.look, arc: opts.arc });
			},
			puff: (x, y, z, opts) => { if (finite(x, y, z)) port.fx?.puff(port.canonX(x), y, z, { ...(finite(opts?.color) ? { color: opts!.color } : {}), ...(finite(opts?.n) ? { n: opts!.n } : {}) }); },
			blast: (x, y, z, opts) => { if (finite(x, y, z)) port.fx?.blast(port.canonX(x), y, z, finite(opts?.radius) ? opts!.radius : undefined); },
			cracks: (key, cells, stage) => {
				if (port.fx === undefined || typeof key !== 'string' || !validStorageKey(key) || !finite(stage)) return;
				if (cells !== null && !Array.isArray(cells)) return; // bad input is dropped, never thrown
				// The first CRACK_CELLS_MAX good cells; an entry that is not a finite cell is skipped.
				const good = cells === null ? null : cells.filter((c) => c !== null && typeof c === 'object' && finite(c.x, c.y, c.z)).slice(0, CRACK_CELLS_MAX).map((c) => ({ x: port.canonX(c.x), y: c.y, z: c.z }));
				port.fx.cracks(`mod:${ctx.pack.name}:${key}`, good, Math.min(9, Math.max(0, Math.floor(stage))));
			},
		},
		sound: {
			play: (name, x, y, z, opts) => {
				if (port.sound === undefined || typeof name !== 'string' || !(name === ENGINE_SOUND || ctx.pack.sounds.some((s) => s.name === name))) return;
				// A position is all three finite numbers, or none (a local sound). A half position is a mistake: the call is dropped, not played at full volume.
				if ((x !== undefined || y !== undefined || z !== undefined) && !finite(x, y, z)) return;
				const at = x === undefined ? null : { x: port.canonX(x), y: y!, z: z! };
				const gain = finite(opts?.gain) ? Math.min(1, Math.max(0, opts!.gain!)) : undefined;
				// `to` is a roster id. A value that is not an integer is a mistake: the call is dropped, not played to everybody.
				if (opts?.to === undefined) port.sound.play(ctx.pack.name, name, at, gain);
				else if (Number.isInteger(opts.to)) port.sound.play(ctx.pack.name, name, at, gain, opts.to);
			},
		},
		markers: {
			set: (key, marker) => {
				if (port.markers === undefined || typeof key !== 'string' || !validStorageKey(key)) return;
				if (marker === null) { port.markers.set(`${ctx.pack.name}:${key}`, null); return; }
				if (!finite(marker.x, marker.z) || typeof marker.label !== 'string' || typeof marker.color !== 'string') return;
				port.markers.set(`${ctx.pack.name}:${key}`, { x: port.canonX(marker.x), z: marker.z, label: marker.label.slice(0, 24), color: COLOR_PATTERN.test(marker.color) ? marker.color : '#ffffff' });
			},
		},
	};
}

/** True when every argument is a finite number. */
function finite(...ns: unknown[]): boolean {
	return ns.every((n) => typeof n === 'number' && Number.isFinite(n));
}

const ROW_PATTERN = /^[A-Za-z0-9_-]{1,24}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** A HUD row key: 'main' by default; a bad key reads as 'main'. */
function rowOf(row: unknown): string {
	return typeof row === 'string' && ROW_PATTERN.test(row) ? row : 'main';
}
function rowOpts(o: HudRowOpts | undefined): HudRowOpts {
	return { row: rowOf(o?.row), ...(typeof o?.color === 'string' && COLOR_PATTERN.test(o.color) ? { color: o.color } : {}), ...(o?.big === true ? { big: true } : {}) };
}
function barOpts(o: HudBarOpts | undefined): HudBarOpts {
	return { row: rowOf(o?.row), ...(typeof o?.color === 'string' && COLOR_PATTERN.test(o.color) ? { color: o.color } : {}) };
}
