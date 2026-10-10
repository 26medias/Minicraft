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
 */
import { World } from '../engine/world/world';
import type { EditKind } from '../engine/world/world';
import { BLOCK_BY_NAME, BLOCKS, isSolid } from '../data/blocks.data';
import { nearImageX, worldToChunk } from '../engine/world/coords';
import { cellInBox, playerBox } from '../game/blast-shapes';
import { applyModGive } from '../game/craft-apply';
import { TREASURE_ID } from '../net/kingdom-box';
import { MOD_WRITE_CALL_MAX, MOD_WRITE_TICK_MAX, TREASURE_LOSE_MAX } from '../game/loop';
import { createModApi, worldReads, type ApiPort } from './api';
import { HostCore, type WorldBinding } from './host-core';
import { createTrackedIndex, type TrackedIndex } from './tracked';
import { feedFromWorld } from './edit-queue';
import { ModsStore, type ModHost } from './host-browser';
import { ACTIVE_PACKS } from './registry';
import type { Cell, PackDef } from './types';

const BEDROCK = BLOCK_BY_NAME['bedrock'].id, STONE = BLOCK_BY_NAME['stone'].id;
/** The first y above the flat ground (stone up to GROUND - 1). */
const GROUND = 20;

export type FakeOpts = {
	/** The compiled packs (default ACTIVE_PACKS). */
	packs?: readonly PackDef[];
	/** Packs on at the start (default: none, like a world that never had a pack). */
	active?: string[];
	seed?: number;
	/** A planet world: 256 high, wraps east-west. Default: a flat 64-high world. */
	wraps?: boolean;
	playerName?: string;
};

export class FakeHost implements ModHost {
	readonly world: World;
	readonly core: HostCore;
	readonly mods: ModsStore;
	readonly clock = { ms: 0, advance: (ms: number) => { this.clock.ms += ms; } };
	/** The one local player. */
	readonly player = { x: 260.5, y: GROUND, z: 260.5, inventory: {} as Record<string, number>, hotbar: Array<number>(9).fill(0), selected: 0, research: new Set<string>(), aim: null as Cell | null };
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
	/** The solo treasure (S7), the way GameLoop keeps it: the placed cell (canonical x), null while it is in the bag. */
	treasureCell: Cell | null = null;
	/** What the engine told the player about the treasure (main.ts shows these as toasts; they are not the mod's). */
	readonly treasureToasts: string[] = [];
	private modWrites = 0;
	private listeners = 0;
	private offFeed: (() => void) | null = null;
	private index: TrackedIndex | null = null;
	private readonly name: string;

	constructor(opts: FakeOpts = {}) {
		const { packs = ACTIVE_PACKS, active = [], seed = 1, wraps = false, playerName = 'Player' } = opts;
		this.name = playerName;
		this.world = wraps ? new World(seed, { height: 256, genVersion: 3, saveVersion: 3 }) : new World(seed);
		// Count the live edit listeners (the zero-cost rule: none while no pack is on).
		const add = this.world.addEditListener.bind(this.world);
		this.world.addEditListener = (fn) => {
			this.listeners++;
			const off = add(fn);
			let done = false;
			return () => { if (!done) { done = true; this.listeners--; off(); } };
		};
		this.mods = new ModsStore();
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
			store: {
				load: (p) => store.load(p),
				save: (p, r) => { this.out.saves++; store.save(p, r); },
				setEnabled: (p, on) => { this.out.enabled.push([p, on]); store.setEnabled(p, on); },
			},
			hud: {
				setLine: (m, t) => { this.out.lines.set(m, t); },
				setBar: (m, f) => { this.out.bars.set(m, f); },
			},
			toast: (text, o) => { this.out.toasts.push(o?.merge === undefined ? { text } : { text, merge: o.merge }); },
			clearToasts: (m) => { this.out.clearedToasts.push(m); },
			beginTick: () => { this.modWrites = 0; },
			me: () => ({ id: 0, key: this.name, name: this.name, x: this.world.canonX(this.player.x), y: this.player.y, z: this.player.z }),
			world: binding,
			createApi: (ctx) => createModApi(port, ctx),
		}, active);
	}

	// ---- ModHost ----
	step(dtSeconds: number): void { this.core.step(dtSeconds); }
	setPackEnabled(name: string, on: boolean): void { this.core.setPackEnabled(name, on); }
	notifyCraft(playerId: number, recipeId: string, kind: 'block' | 'pickaxe' | 'research'): void { this.core.notifyCraft(playerId, recipeId, kind); }
	dispose(): void { this.core.dispose(); }
	enabledPacks(): string[] { return this.core.enabledPacks(); }
	get stats(): { lastTickMs: number } { return this.core.stats; }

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

	/** The block at a cell as the engine sees it (generates nothing: -1 for an unloaded chunk). */
	cell(x: number, y: number, z: number): number {
		return worldReads(this.world).read(this.world.canonX(x), y, z);
	}

	chunkCount(): number {
		let n = 0;
		for (const _ of this.world.allChunks()) n++;
		return n;
	}

	/** Live edit listeners (feed + tracked index): 0 while no pack is on. */
	listenerCount(): number { return this.listeners; }

	/** An engine write in the kind scope `kind` (null: no scope, an unlabelled write such as a drain). */
	edit(x: number, y: number, z: number, id: number, kind: EditKind | null): void {
		if (kind === null) this.world.setBlock(x, y, z, id);
		else this.world.withKind(kind, () => this.world.setBlock(x, y, z, id));
	}

	/** The player places his treasure at a cell (what GameLoop.placeBlock does in solo): the block is written and `treasure()` reports it. */
	placeTreasure(x: number, y: number, z: number): void {
		this.edit(x, y, z, TREASURE_ID, 'place');
		const r = this.world.resolve(x, y, z)!;
		this.treasureCell = { x: r.x, y: r.y, z: r.z };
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
			aim: () => (this.player.aim === null ? null : { ...this.player.aim, id: this.cell(this.player.aim.x, this.player.aim.y, this.player.aim.z) }),
			player: () => ({ name: this.name, x: this.player.x, y: this.player.y, z: this.player.z }),
			count: (item) => this.player.inventory[item] ?? 0,
			research: () => this.player.research,
			give: (item, count, hotbar) => {
				this.out.given.push({ item, count, hotbar });
				return applyModGive(this.player, item, count, hotbar);
			},
			treasure: () => (this.treasureCell === null ? null : { ...this.treasureCell }),
			loseTreasure: (_playerId, cells) => this.loseCells(cells),
		};
	}

	/** GameLoop.loseTreasure's rules (the suite pins both): the placed treasure must be among the cells; only they are written. */
	private loseCells(cells: readonly Cell[]): boolean {
		const t = this.treasureCell;
		if (t === null || !Array.isArray(cells) || cells.length > TREASURE_LOSE_MAX) return false;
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
				this.treasureCell = null;
				return false;
			}
		}
		if (this.writeOne(t.x, t.y, t.z, 0, t) === 'refused') return false;
		for (const c of cells) if (c !== null && typeof c === 'object') this.writeOne(c.x, c.y, c.z, 0, t);
		this.treasureCell = null;
		this.player.inventory.treasure_block = 1;
		this.treasureToasts.push('Your treasure was lost. It is back with you.');
		this.out.dirty++;
		return true;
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
		if (isSolid(id) && cellInBox(nearImageX(r.x, this.player.x, world.wraps), r.y, r.z, playerBox([this.player.x, this.player.y, this.player.z]))) return 'refused';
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
