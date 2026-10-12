/**
 * The shared Mod API suite (mod system spec §7.6). `runApiSuite(label, makeRig)` runs the same cases on any host that can
 * build a `SuiteRig`: the fake host (host-fake.ts) and the browser host over a real World and GameLoop (host-browser.ts).
 * It is imported only by tests (it uses vitest); nothing in the game imports it.
 *
 * A rig is one host with ONE pack ("probe", the test pack's rows) whose hooks the suite controls through `rig.hooks`, plus the
 * few engine-side moves a test needs (`edit`, `flow`, `movePlayer`...). Both rigs build the same arena, so one set of numbers works:
 *   chunk (16,16) = x, z 256..271 is loaded: y = 0 bedrock, y 1..19 stone, y >= 20 air. Chunk (0,0) is NOT loaded.
 *   The player stands at (260.5, 20, 260.5). The world is 64 high and flat (no wrap) unless the rig is made with `wraps: true`.
 *
 * Adding a verb to the Mod API changes four places together: HostDeps (host-browser.ts), ModApi (types.ts) with its
 * implementation in api.ts, the fake host (host-fake.ts), and a case here (docs/mods.md has the checklist).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import type { ModApi, ModInstance, ModPlayer, BlockEdit, EditKind, LeaveWhy, MobModelDef, PackDef } from './types';
import type { ModHost } from './host-browser';
import type { HostCore } from './host-core';
import type { HudRowState, PortRecorder, SoundCall } from './port-recorder';

// The Mod API v2 rows every suite pack carries (the rigs add them to the probe pack): two models of 4 and 1 boxes, a look and a sound.
const SUITE_ZED: MobModelDef = {
	name: 'zed', scale: 1,
	boxes: [
		{ role: 'body', size: [8, 12, 4], pos: [0, 12, 0], color: 0x40a040 },
		{ role: 'head', size: [8, 8, 8], pos: [0, 24, 0], color: 0x60c060 },
		{ role: 'legL', size: [4, 12, 4], pos: [-2, 0, 0], color: 0x205020 },
		{ role: 'legR', size: [4, 12, 4], pos: [2, 0, 0], color: 0x205020 },
	],
};
const SUITE_BEAM: MobModelDef = { name: 'beam', scale: 1, fog: false, boxes: [{ role: 'static', size: [2, 384, 2], pos: [0, 0, 0], color: 0x9040d0 }] };
export const SUITE_V2_ROWS: Pick<PackDef, 'mobModels' | 'projectiles' | 'sounds'> = {
	mobModels: [SUITE_ZED, SUITE_BEAM],
	projectiles: [{ name: 'pebble', size: 0.12, color: 0x888888 }],
	sounds: [{ name: 'pop', segments: [{ wave: 'noise', f0: 400, dur: 0.1, gain: 0.5 }] }],
};

export type RigOpts = {
	seed?: number;
	/** The pack's name (default 'probe'): the random stream is seeded from it. */
	packName?: string;
	/** A planet world (256 high, wraps east-west). It has no arena. */
	wraps?: boolean;
	/** Start with the pack switched on (default true). */
	on?: boolean;
	/** The most drawn boxes alive at once (the real renderer's 260, ruling B8). Default 260. */
	boxCap?: number;
};

/**
 * What a host's rig can do for the suite. A case that needs a capability the rig lacks is SKIPPED and counted (never silently): the
 * fake host and the browser host hold all of them; the Node host (no inventory, no aim, no solo treasure, no edit guard) skips the rest.
 * - `inventory`: `setCount` / `setResearch` change what the player holds and has learned.
 * - `aim`: `setAim`. `hotbar`: `setHotbar` / `hotbar()`. `soloTreasure`: `placeTreasure` / `staleTreasure` / `treasureToasts` (the solo engine's treasure).
 * - `guard`: `world.editGuard`. `playerMove`: `movePlayer` moves the one local player.
 */
export type SuiteCap = 'inventory' | 'aim' | 'hotbar' | 'soloTreasure' | 'guard' | 'playerMove';

const ALL_SUITE_CAPS: readonly SuiteCap[] = ['inventory', 'aim', 'hotbar', 'soloTreasure', 'guard', 'playerMove'];

export interface SuiteRig {
	/** Which engine-side moves this rig supports (see `SuiteCap`). */
	readonly caps: ReadonlySet<SuiteCap>;
	readonly host: ModHost;
	readonly core: HostCore;
	/** The API the pack received at its latest init. */
	api(): ModApi;
	readonly height: number;
	/** The pack's hooks. Assign any of them; the rig's instance calls whatever is set at the time. */
	readonly hooks: ModInstance;
	/** How many times the pack's init ran. */
	inits(): number;
	// ---- the engine's side ----
	/** A write the way the loop makes one: inside the kind scope `kind` (null: no scope, as the liquid scheduler's own writes). */
	edit(x: number, y: number, z: number, id: number, kind: EditKind | null): void;
	/** A liquid scheduler flow write (setBlockFlow, no kind). */
	flow(x: number, y: number, z: number, id: number): void;
	get(x: number, y: number, z: number): number;
	/** How many chunks the world holds: a mod read or write must never raise it. */
	chunks(): number;
	/** How many edit listeners are registered right now. */
	listeners(): number;
	movePlayer(x: number, y: number, z: number): void;
	setCount(item: string, n: number): void;
	setResearch(ids: string[]): void;
	setAim(cell: { x: number; y: number; z: number } | null): void;
	/** world.editGuard (multiplayer's backstop): false refuses the write. */
	guard(fn: ((x: number, y: number, z: number) => boolean) | null): void;
	/** The player places his solo treasure at a cell (the engine's place path: the block is written and `treasure()` reports it). */
	placeTreasure(x: number, y: number, z: number): void;
	/** What the engine told the player about the treasure (its own toasts, not the mod's). */
	treasureToasts(): string[];
	/** A STALE treasure: the engine still records the treasure at this cell, but the cell no longer holds it (nothing is written). */
	staleTreasure(x: number, y: number, z: number): void;
	/** The hotbar (block ids, 0 = empty slot) and the selected slot. */
	hotbar(): number[];
	setHotbar(ids: number[], selected?: number): void;
	/** Everything the mod drew, played and showed through the Mod API v2 ports, in call order: the same recorder on both hosts (port-recorder.ts). */
	readonly rec: PortRecorder['rec'];
	readonly liveMobs: PortRecorder['liveMobs'];
	/** The ordered calls a stopping pack makes (port-recorder.ts); a test may add its own entries, such as the hooks it runs. */
	readonly log: string[];
	readonly out: {
		given: { item: string; count: number; hotbar: boolean }[];
		toasts: { text: string; merge?: string }[];
		clearedToasts: string[];
		lines: Map<string, string | null>;
		bars: Map<string, number | null>;
		/** storage.save calls. */
		saves: number;
		/** markDirty calls. */
		dirty: number;
		/** storage.setEnabled calls, in order. */
		enabled: [string, boolean][];
	};
}

const id = (n: string) => BLOCK_BY_NAME[n].id;
const STONE = id('stone'), BEDROCK = id('bedrock'), TREASURE = id('treasure_block');
const SHOOTER = id('probe_shooter'), MINE = id('probe_mine');
const AIR = 0;
const FAR = { x: 264, z: 264 };

/**
 * `opts.expectSkipped`: how many cases this host is expected to skip for lack of a capability. When given, one test asserts the count, so a
 * host that loses a capability (or a case that gains a tag) is a red test, not a silent hole. The fake and the browser host pass 0.
 */
export function runApiSuite(label: string, makeRig: (opts?: RigOpts) => SuiteRig, opts: { expectSkipped?: number } = {}): void {
	afterEach(() => vi.restoreAllMocks());
	const have = makeRig().caps;
	const skipped: string[] = [];
	/** A case that needs capabilities: it runs when the rig has them all, else it is skipped and listed. */
	const needs = (caps: readonly SuiteCap[], name: string, fn: () => void): void => {
		if (caps.every((c) => have.has(c))) it(name, fn);
		else { skipped.push(name); it.skip(name, fn); }
	};
	if (opts.expectSkipped !== undefined) {
		describe(`${label}: capabilities`, () => {
			it(`skips exactly ${opts.expectSkipped} case(s), all declared`, () => {
				const lacking = ALL_SUITE_CAPS.filter((c) => !have.has(c));
				expect(skipped, `skipped cases; the rig lacks: ${lacking.join(', ') || 'nothing'}`).toHaveLength(opts.expectSkipped!);
			});
		});
	}
	const frames = (rig: SuiteRig, n: number, dt = 0.1) => { for (let i = 0; i < n; i++) rig.host.step(dt); };
	/** Collects the edits and tracked events the pack hears. */
	const listen = (rig: SuiteRig) => {
		const edits: BlockEdit[] = [], tracked: { x: number; y: number; z: number; id: number; added: boolean }[] = [];
		rig.hooks.onBlockEdit = (e) => { edits.push(e); };
		rig.hooks.onTracked = (e) => { tracked.push(e); };
		return { edits, tracked };
	};

	describe(`${label}: reads`, () => {
		it('block: ids in the arena, -1 for an unloaded chunk, outside the world and non-finite input', () => {
			const rig = makeRig(), api = rig.api();
			expect(api.block(FAR.x, 5, FAR.z)).toBe(STONE);
			expect(api.block(FAR.x, 0, FAR.z)).toBe(BEDROCK);
			expect(api.block(FAR.x, 25, FAR.z)).toBe(AIR);
			expect(api.block(2, 30, 2)).toBe(-1); // chunk (0,0) is not loaded
			expect(api.block(FAR.x, -1, FAR.z)).toBe(-1);
			expect(api.block(FAR.x, rig.height, FAR.z)).toBe(-1);
			expect(api.block(FAR.x, 5, -1)).toBe(-1);
			expect(api.block(NaN, 5, FAR.z)).toBe(-1);
			expect(api.block(FAR.x + 0.9, 5.9, FAR.z + 0.2)).toBe(STONE); // fractions floor to the cell
		});

		it('isLoaded, isSolid and surfaceY', () => {
			const api = makeRig().api();
			expect(api.isLoaded(FAR.x, FAR.z)).toBe(true);
			expect(api.isLoaded(2, 2)).toBe(false);
			expect(api.isSolid(FAR.x, 5, FAR.z)).toBe(true);
			expect(api.isSolid(FAR.x, 25, FAR.z)).toBe(false);
			expect(api.isSolid(2, 5, 2)).toBe(false); // unloaded is not solid
			expect(api.surfaceY(FAR.x, FAR.z)).toBe(19);
			expect(api.surfaceY(2, 2)).toBe(-1);
		});

		it('surfaceY follows what is built, leaves included', () => {
			const rig = makeRig(), api = rig.api();
			rig.edit(FAR.x, 30, FAR.z, id('oak_leaves'), 'mine');
			expect(api.surfaceY(FAR.x, FAR.z)).toBe(30);
		});

		it('blockInfo, name, idOf and height', () => {
			const rig = makeRig(), api = rig.api();
			const water = api.blockInfo(id('water'));
			expect(water.liquid).toBe('water');
			expect(water.solid).toBe(false);
			expect(api.blockInfo(STONE)).toMatchObject({ name: 'stone', solid: true, liquid: 'none' });
			expect(api.blockInfo(65500)).toMatchObject({ name: '', solid: false });
			expect(api.name(STONE)).toBe('stone');
			expect(api.name(65500)).toBe('');
			expect(api.idOf('stone')).toBe(STONE);
			expect(api.idOf('no_such_block')).toBe(-1);
			expect(api.idOf('constructor')).toBe(-1);
			expect(api.height).toBe(rig.height);
		});

		it('a read or a refused write in an unloaded chunk never generates it', () => {
			const rig = makeRig(), api = rig.api();
			const before = rig.chunks();
			api.block(2, 30, 2); api.isSolid(2, 30, 2); api.surfaceY(2, 2); api.isLoaded(2, 2);
			expect(api.setBlock(2, 30, 2, STONE)).toBe(false);
			expect(api.setBlocks([{ x: 2, y: 30, z: 2, id: STONE }, { x: 3, y: 30, z: 2, id: STONE }])).toBe(0);
			expect(rig.chunks()).toBe(before);
		});

		it('variants: variant() and withVariant()', () => {
			const api = makeRig().api();
			expect(api.variant(STONE)).toBeNull();
			expect(api.variant(SHOOTER + 6)).toEqual({ base: SHOOTER, facing: 2, empty: true });
			expect(api.variant(MINE + 1)).toEqual({ base: MINE, facing: null, empty: true });
			expect(api.withVariant(SHOOTER, { facing: 3 })).toBe(SHOOTER + 3);
			expect(api.withVariant(SHOOTER + 2, { empty: true })).toBe(SHOOTER + 6);
			expect(api.withVariant(SHOOTER + 6, { empty: false, facing: 0 })).toBe(SHOOTER);
			expect(api.withVariant(MINE, { facing: 3, empty: true })).toBe(MINE + 1); // empty-only: facing ignored
			expect(api.withVariant(STONE, { facing: 1 })).toBe(STONE);
		});

		it('withVariant returns the id unchanged for a facing that is not 0..3 (it never lands on another row)', () => {
			const api = makeRig().api();
			for (const f of [9, 4, -1, 1.5, NaN, Infinity, '2' as unknown as 0]) {
				expect(api.withVariant(SHOOTER + 2, { facing: f as 0 }), String(f)).toBe(SHOOTER + 2);
				expect(api.withVariant(SHOOTER, { facing: f as 0, empty: true }), String(f)).toBe(SHOOTER);
			}
			expect(api.withVariant(SHOOTER, { facing: 0 })).toBe(SHOOTER);
			expect(api.withVariant(MINE, { facing: 9 as 0 })).toBe(MINE); // empty-only: facing is ignored, so it cannot be wrong
		});
	});

	describe(`${label}: writes`, () => {
		it('setBlock writes and returns true; the same id again is true and changes nothing', () => {
			const rig = makeRig(), api = rig.api();
			expect(api.setBlock(FAR.x, 22, FAR.z, STONE)).toBe(true);
			expect(rig.get(FAR.x, 22, FAR.z)).toBe(STONE);
			expect(api.setBlock(FAR.x, 22, FAR.z, STONE)).toBe(true);
			expect(api.setBlock(FAR.x, 22, FAR.z, AIR)).toBe(true);
			expect(rig.get(FAR.x, 22, FAR.z)).toBe(AIR);
		});

		it('refuses: an unloaded cell, outside the world, bedrock, the treasure (old or new id), an unknown id, a non-integer id', () => {
			const rig = makeRig(), api = rig.api();
			const ref: [string, boolean][] = [
				['unloaded', api.setBlock(2, 30, 2, STONE)],
				['below the world', api.setBlock(FAR.x, -1, FAR.z, STONE)],
				['above the world', api.setBlock(FAR.x, rig.height, FAR.z, STONE)],
				['z outside', api.setBlock(FAR.x, 22, -1, STONE)],
				['onto bedrock', api.setBlock(FAR.x, 0, FAR.z, AIR)],
				['bedrock placed', api.setBlock(FAR.x, 22, FAR.z, BEDROCK)],
				['treasure placed', api.setBlock(FAR.x, 22, FAR.z, TREASURE)],
				['unknown id', api.setBlock(FAR.x, 22, FAR.z, 65500)],
				['fraction id', api.setBlock(FAR.x, 22, FAR.z, 1.5)],
				['NaN cell', api.setBlock(NaN, 22, FAR.z, STONE)],
				['fraction x', api.setBlock(FAR.x + 0.5, 22, FAR.z, STONE)],
				['fraction y', api.setBlock(FAR.x, 22.5, FAR.z, STONE)],
				['fraction z', api.setBlock(FAR.x, 22, FAR.z + 0.5, STONE)],
			];
			for (const [what, ok] of ref) expect(ok, what).toBe(false);
			expect(rig.get(FAR.x, 22, FAR.z)).toBe(AIR);
			expect(rig.get(FAR.x + 1, 22, FAR.z)).toBe(AIR); // a fraction is refused, not floored to a neighbour
			expect(rig.get(FAR.x, 0, FAR.z)).toBe(BEDROCK);
			rig.edit(FAR.x, 23, FAR.z, TREASURE, 'place'); // a treasure already there (the engine put it)
			expect(api.setBlock(FAR.x, 23, FAR.z, AIR)).toBe(false);
			expect(rig.get(FAR.x, 23, FAR.z)).toBe(TREASURE);
		});

		needs(['guard'], 'refuses when the editGuard says no', () => {
			const rig = makeRig(), api = rig.api();
			rig.guard((x) => x !== FAR.x);
			expect(api.setBlock(FAR.x, 22, FAR.z, STONE)).toBe(false);
			expect(api.setBlock(FAR.x + 1, 22, FAR.z, STONE)).toBe(true);
			rig.guard(null);
			expect(api.setBlock(FAR.x, 22, FAR.z, STONE)).toBe(true);
		});

		it('refuses a solid block inside the player, allows a non-solid one and a solid one next to him', () => {
			const rig = makeRig(), api = rig.api();
			expect(api.setBlock(260, 20, 260, STONE)).toBe(false);
			expect(api.setBlock(260, 21, 260, STONE)).toBe(false);
			expect(api.setBlock(260, 20, 260, id('water'))).toBe(true);
			expect(api.setBlock(262, 20, 260, STONE)).toBe(true);
		});

		it('setBlocks returns how many cells hold their id and stops at 512 cells per call', () => {
			const rig = makeRig(), api = rig.api();
			const cells = (n: number, y0: number, blockId: number) => Array.from({ length: n }, (_, k) => ({ x: 256 + (k & 15), y: y0 + (k >> 8), z: 256 + ((k >> 4) & 15), id: blockId }));
			const mixed = [{ x: FAR.x, y: 22, z: FAR.z, id: STONE }, { x: 2, y: 22, z: 2, id: STONE }, { x: FAR.x + 1, y: 22, z: FAR.z, id: BEDROCK }, { x: FAR.x + 2, y: 22, z: FAR.z, id: STONE }];
			expect(api.setBlocks(mixed)).toBe(2);
			expect(api.setBlocks(cells(600, 24, STONE))).toBe(512);
			expect(rig.get(256, 24, 256)).toBe(STONE);
			expect(rig.get(256 + 15, 25, 256 + 15)).toBe(STONE); // the 512th cell (index 511)
			expect(rig.get(256, 26, 256)).toBe(AIR); // the 513th was never tried
		});

		it('at most 2048 written cells per tick; the next tick starts a new budget', () => {
			const rig = makeRig(), api = rig.api();
			const layer = (y: number) => Array.from({ length: 256 }, (_, k) => ({ x: 256 + (k & 15), y, z: 256 + (k >> 4), id: STONE }));
			const batch = (y0: number) => [...layer(y0), ...layer(y0 + 1)]; // 512 cells
			let total = 0;
			for (let k = 0; k < 4; k++) total += api.setBlocks(batch(30 + 2 * k));
			expect(total).toBe(2048);
			expect(api.setBlocks(batch(38))).toBe(0);
			expect(api.setBlock(FAR.x, 22, FAR.z, STONE)).toBe(false);
			rig.host.step(0.1); // a tick: the budget starts again
			expect(api.setBlocks(batch(38))).toBe(512);
		});
	});

	describe(`${label}: items, players, treasure`, () => {
		needs(['playerMove'], 'me() is the one player (id 0, key = name); players() lists him; onJoin ran once with him', () => {
			const rig = makeRig({ on: false });
			const joined: ModPlayer[] = [];
			rig.hooks.onJoin = (p) => { joined.push(p); };
			rig.movePlayer(260.5, 20, 260.5);
			rig.host.setPackEnabled('probe', true);
			const me = rig.api().me();
			expect(me).toMatchObject({ id: 0, x: 260.5, y: 20, z: 260.5 });
			expect(me.key).toBe(me.name);
			expect(rig.api().players()).toEqual([me]);
			expect(joined).toEqual([me]);
			frames(rig, 5);
			expect(joined).toHaveLength(1);
		});

		needs(['inventory'], 'count maps a variant name to its item; unknown names and other players read 0', () => {
			const rig = makeRig(), api = rig.api();
			rig.setCount('probe_shooter', 3);
			expect(api.count(0, 'probe_shooter')).toBe(3);
			expect(api.count(0, 'probe_shooter__w_empty')).toBe(3);
			expect(api.count(0, 'dirt')).toBe(0);
			expect(api.count(0, 'no_such')).toBe(0);
			expect(api.count(1, 'probe_shooter')).toBe(0);
		});

		needs(['inventory', 'aim'], 'aim, researchLevel and hasResearch', () => {
			const rig = makeRig(), api = rig.api();
			expect(api.aim(0)).toBeNull();
			rig.setAim({ x: FAR.x, y: 19, z: FAR.z });
			expect(api.aim(0)).toEqual({ x: FAR.x, y: 19, z: FAR.z, id: STONE });
			expect(api.aim(1)).toBeNull();
			expect(api.researchLevel(0)).toBe(0);
			expect(api.hasResearch(0, 'probe_research')).toBe(false);
			rig.setResearch(['probe_research', 'someone_elses']);
			expect(api.researchLevel(0)).toBe(1);
			expect(api.hasResearch(0, 'probe_research')).toBe(true);
			expect(api.hasResearch(0, 'nope')).toBe(false);
			expect(api.researchLevel(1)).toBe(0);
			expect(api.hasResearch(1, 'probe_research')).toBe(false);
		});

		it('give: a block, a variant name (mapped to the base), hotbar false by default', () => {
			const rig = makeRig(), api = rig.api();
			expect(api.give(0, 'dirt', 3)).toBe(true);
			expect(api.give(0, 'probe_shooter__e', 1, { hotbar: true })).toBe(true);
			expect(api.give(0, 'dirt', 2, { hotbar: true })).toBe(true);
			expect(rig.out.given).toEqual([
				{ item: 'dirt', count: 3, hotbar: false },
				{ item: 'probe_shooter', count: 1, hotbar: true },
				{ item: 'dirt', count: 2, hotbar: true },
			]);
		});

		it('give ignores hotbar for an itemOnly block', () => {
			const rig = makeRig(), api = rig.api();
			expect(api.give(0, 'probe_ingredient', 5, { hotbar: true })).toBe(true);
			expect(rig.out.given).toEqual([{ item: 'probe_ingredient', count: 5, hotbar: false }]);
		});

		needs(['inventory', 'soloTreasure'], 'give refuses: unknown name, air, counts that are not positive integers, another player, the treasure (always), a pack that is off', () => {
			const rig = makeRig(), api = rig.api();
			expect(api.give(0, 'no_such', 1)).toBe(false);
			expect(api.give(0, 'air', 1)).toBe(false);
			for (const c of [0, -2, 1.5, NaN, Infinity]) expect(api.give(0, 'dirt', c), String(c)).toBe(false);
			expect(api.give(1, 'dirt', 1)).toBe(false);
			expect(api.give(0, 'treasure_block', 2)).toBe(false);
			expect(api.give(0, 'treasure_block', 1)).toBe(false); // none in the bag, none placed: still refused (only the grant and loseTreasure make it)
			rig.setCount('treasure_block', 1);
			expect(api.give(0, 'treasure_block', 1)).toBe(false);
			rig.setCount('treasure_block', 0);
			rig.placeTreasure(FAR.x, 22, FAR.z); // the treasure is on the ground and the bag has none: a give would be a duplicate
			rig.setCount('treasure_block', 0);
			expect(api.give(0, 'treasure_block', 1)).toBe(false);
			expect(api.count(0, 'treasure_block')).toBe(0);
			expect(rig.out.given).toEqual([]);
			rig.host.setPackEnabled('probe', false);
			expect(api.give(0, 'probe_shooter', 1)).toBe(false); // a block of a compiled pack that is not on
			expect(api.give(0, 'probe_mine__empty', 1)).toBe(false);
			expect(api.give(0, 'dirt', 1)).toBe(true);
			expect(rig.out.given).toEqual([{ item: 'dirt', count: 1, hotbar: false }]);
		});

		needs(['hotbar'], 'give with hotbar: the first EMPTY slot, never an occupied one; a full bar keeps the inventory count only', () => {
			const rig = makeRig(), api = rig.api();
			const DIRT = id('dirt'), SAND = id('sand');
			rig.setHotbar([STONE, STONE, DIRT, 0, 0, 0, 0, 0, 0], 1);
			expect(api.give(0, 'probe_shooter__e', 1, { hotbar: true })).toBe(true);
			expect(rig.hotbar()).toEqual([STONE, STONE, DIRT, SHOOTER, 0, 0, 0, 0, 0]); // slot 3, the first empty one (not the selected 1)
			expect(api.count(0, 'probe_shooter')).toBe(1);
			expect(api.give(0, 'probe_shooter', 1, { hotbar: true })).toBe(true); // already on the bar: no second slot
			expect(rig.hotbar()).toEqual([STONE, STONE, DIRT, SHOOTER, 0, 0, 0, 0, 0]);
			expect(api.count(0, 'probe_shooter')).toBe(2);
			const full = [STONE, STONE, DIRT, SHOOTER, SAND, SAND, SAND, SAND, SAND];
			rig.setHotbar(full, 4);
			expect(api.give(0, 'oak_log', 3, { hotbar: true })).toBe(true); // true: the items are in the inventory
			expect(rig.hotbar()).toEqual(full); // the held block (slot 4) is NOT replaced
			expect(api.count(0, 'oak_log')).toBe(3);
			expect(api.give(0, 'oak_log', 1)).toBe(true); // without hotbar the bar is never touched
			expect(rig.hotbar()).toEqual(full);
		});
	});

	describe(`${label}: treasure (S7, spec §7.2, A11)`, () => {
		const T = { x: FAR.x, y: 22, z: FAR.z };
		const fill = (rig: SuiteRig, cells: { x: number; y: number; z: number }[]) => { for (const c of cells) rig.edit(c.x, c.y, c.z, STONE, null); };
		/** n cells in the loaded chunk, 256 per layer from y 2 up (the treasure sits at y 22, and is not among them). */
		const cellsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ x: 256 + (i & 15), y: 2 + (i >> 8), z: 256 + ((i >> 4) & 15) }));

		needs(['soloTreasure'], 'treasure() is null until the player places one, then its cell; another player reads null', () => {
			const rig = makeRig(), api = rig.api();
			expect(api.treasure(0)).toBeNull();
			rig.placeTreasure(T.x, T.y, T.z);
			expect(api.treasure(0)).toEqual(T);
			expect(api.treasure(1)).toBeNull();
			expect(rig.get(T.x, T.y, T.z)).toBe(TREASURE);
		});

		needs(['soloTreasure'], 'treasure() hands out a copy', () => {
			const rig = makeRig(), api = rig.api();
			rig.placeTreasure(T.x, T.y, T.z);
			(api.treasure(0) as { x: number }).x = 0;
			expect(api.treasure(0)).toEqual(T);
		});

		needs(['soloTreasure'], 'a mod write onto the treasure cell stays refused, old id or new (A11): setBlock and setBlocks', () => {
			const rig = makeRig(), api = rig.api();
			rig.placeTreasure(T.x, T.y, T.z);
			expect(api.setBlock(T.x, T.y, T.z, AIR)).toBe(false);
			expect(api.setBlock(T.x, T.y, T.z, STONE)).toBe(false);
			expect(api.setBlocks([{ ...T, id: AIR }, { x: T.x + 1, y: T.y, z: T.z, id: TREASURE }])).toBe(0);
			expect(rig.get(T.x, T.y, T.z)).toBe(TREASURE);
			expect(rig.get(T.x + 1, T.y, T.z)).toBe(AIR);
			expect(api.treasure(0)).toEqual(T);
		});

		needs(['soloTreasure'], 'loseTreasure writes ONLY the given cells to air, returns the block to the player, and treasure() is null', () => {
			const rig = makeRig(), api = rig.api();
			rig.placeTreasure(T.x, T.y, T.z);
			const side = { x: T.x + 1, y: T.y, z: T.z }, below = { x: T.x, y: T.y - 1, z: T.z }, other = { x: T.x - 1, y: T.y, z: T.z }, above = { x: T.x, y: T.y + 1, z: T.z };
			fill(rig, [side, other, above]);
			expect(api.loseTreasure(0, [T, side, below])).toBe(true);
			expect(rig.get(T.x, T.y, T.z)).toBe(AIR);
			expect(rig.get(side.x, side.y, side.z)).toBe(AIR);
			expect(rig.get(below.x, below.y, below.z)).toBe(AIR);
			expect(rig.get(other.x, other.y, other.z)).toBe(STONE); // not given: untouched
			expect(rig.get(above.x, above.y, above.z)).toBe(STONE);
			expect(api.treasure(0)).toBeNull();
			expect(api.count(0, 'treasure_block')).toBe(1);
			const toasts = rig.treasureToasts();
			expect(toasts).toHaveLength(1);
			expect(toasts[0]).toBe('Your treasure fell! It is on your bar. Put it down again.');
			expect(rig.out.dirty).toBeGreaterThan(0);
		});

		needs(['soloTreasure'], 'loseTreasure is false, and writes nothing, when the treasure is not among the cells, nothing is placed, or the player is not 0', () => {
			const rig = makeRig(), api = rig.api();
			const side = { x: T.x + 1, y: T.y, z: T.z };
			fill(rig, [side]);
			expect(api.loseTreasure(0, [T, side])).toBe(false); // nothing placed yet
			expect(rig.get(side.x, side.y, side.z)).toBe(STONE);
			rig.placeTreasure(T.x, T.y, T.z);
			expect(api.loseTreasure(0, [side])).toBe(false); // placed, but not listed
			expect(api.loseTreasure(0, [])).toBe(false);
			expect(api.loseTreasure(1, [T, side])).toBe(false); // another player
			expect(rig.get(side.x, side.y, side.z)).toBe(STONE);
			expect(rig.get(T.x, T.y, T.z)).toBe(TREASURE);
			expect(api.treasure(0)).toEqual(T);
			expect(rig.treasureToasts()).toEqual([]);
		});

		needs(['soloTreasure'], 'loseTreasure accepts 4096 cells (more than the 2048 of a tick) and refuses 4097 without writing', () => {
			const rig = makeRig(), api = rig.api();
			rig.placeTreasure(T.x, T.y, T.z);
			const big = cellsOf(4096);
			fill(rig, big);
			expect(api.loseTreasure(0, [...big, T])).toBe(false); // 4096 cells + the treasure = 4097
			expect(big.every((c) => rig.get(c.x, c.y, c.z) === STONE)).toBe(true);
			expect(rig.get(T.x, T.y, T.z)).toBe(TREASURE);
			expect(api.loseTreasure(0, [...big.slice(0, 4095), T])).toBe(true);
			expect(big.slice(0, 4095).every((c) => rig.get(c.x, c.y, c.z) === AIR)).toBe(true);
			expect(rig.get(big[4095].x, big[4095].y, big[4095].z)).toBe(STONE);
		});

		needs(['soloTreasure', 'guard'], 'loseTreasure keeps the other write refusals: bedrock, an unloaded chunk, the edit guard, a malformed cell', () => {
			const rig = makeRig(), api = rig.api();
			rig.placeTreasure(T.x, T.y, T.z);
			const guarded = { x: T.x + 2, y: T.y, z: T.z };
			fill(rig, [guarded]);
			rig.guard((x, y, z) => !(x === guarded.x && y === guarded.y && z === guarded.z));
			const before = rig.chunks();
			const junk = [null, 7, { x: 1.5, y: 2, z: 3 }, { x: 2, y: 30, z: 2 }] as unknown as { x: number; y: number; z: number }[];
			expect(api.loseTreasure(0, [...junk, { x: FAR.x, y: 0, z: FAR.z }, guarded, T])).toBe(true);
			expect(rig.get(FAR.x, 0, FAR.z)).toBe(BEDROCK);
			expect(rig.get(guarded.x, guarded.y, guarded.z)).toBe(STONE);
			expect(rig.get(T.x, T.y, T.z)).toBe(AIR);
			expect(rig.chunks()).toBe(before);
		});

		needs(['soloTreasure'], 'loseTreasure with a STALE treasure (the cell no longer holds it) writes nothing, forgets the treasure and returns false', () => {
			const rig = makeRig(), api = rig.api();
			const DIRT = id('dirt');
			const side = { x: T.x + 1, y: T.y, z: T.z };
			fill(rig, [side]);
			rig.edit(T.x, T.y, T.z, DIRT, 'place'); // something else stands where the engine thinks the treasure is
			rig.staleTreasure(T.x, T.y, T.z);
			expect(api.treasure(0)).toEqual(T);
			expect(api.loseTreasure(0, [T, side])).toBe(false);
			expect(rig.get(T.x, T.y, T.z)).toBe(DIRT); // NOT overwritten with air
			expect(rig.get(side.x, side.y, side.z)).toBe(STONE); // the other listed cell is untouched too
			expect(api.treasure(0)).toBeNull(); // the stale record is dropped
			expect(api.count(0, 'treasure_block')).toBe(0); // nothing is handed back
			expect(rig.treasureToasts()).toEqual([]);
			expect(api.loseTreasure(0, [T])).toBe(false);
		});

		needs(['soloTreasure'], 'a lost treasure can be placed again: treasure() follows', () => {
			const rig = makeRig(), api = rig.api();
			rig.placeTreasure(T.x, T.y, T.z);
			expect(api.loseTreasure(0, [T])).toBe(true);
			expect(api.treasure(0)).toBeNull();
			expect(api.loseTreasure(0, [T])).toBe(false);
			rig.placeTreasure(T.x + 3, T.y, T.z);
			expect(api.treasure(0)).toEqual({ x: T.x + 3, y: T.y, z: T.z });
		});
	});

	describe(`${label}: HUD, toasts`, () => {
		it('one line and one bar per mod, keyed by the pack name; null and empty clear; the bar is clamped', () => {
			const rig = makeRig(), api = rig.api();
			api.hud.line(0, 'Wave 2');
			api.hud.bar(0, 0.4);
			expect(rig.out.lines.get('probe')).toBe('Wave 2');
			expect(rig.out.bars.get('probe')).toBe(0.4);
			api.hud.bar(0, 7);
			expect(rig.out.bars.get('probe')).toBe(1);
			api.hud.bar(0, -3);
			expect(rig.out.bars.get('probe')).toBe(0);
			api.hud.bar(0, NaN);
			expect(rig.out.bars.get('probe')).toBeNull();
			api.hud.line(0, '');
			expect(rig.out.lines.get('probe')).toBeNull();
			api.hud.line(0, 'again');
			api.hud.line(0, null);
			expect(rig.out.lines.get('probe')).toBeNull();
		});

		it('toast passes the text, and a merge key made private to the mod', () => {
			const rig = makeRig(), api = rig.api();
			api.toast(0, 'Hello');
			api.toast(0, '+1 Bone', { merge: 'bone' });
			api.toast(0, '', { merge: 'x' });
			api.toast(0, 'x'.repeat(500));
			expect(rig.out.toasts.map((t) => [t.text.length > 100 ? 'long' : t.text, t.merge])).toEqual([['Hello', undefined], ['+1 Bone', 'probe:bone'], ['long', undefined]]);
			expect(rig.out.toasts[2].text.length).toBe(120);
		});

		it('switching the pack off clears its line, its bar and its merge toasts', () => {
			const rig = makeRig(), api = rig.api();
			api.hud.line(0, 'Wave 2'); api.hud.bar(0, 0.5);
			rig.host.setPackEnabled('probe', false);
			expect(rig.out.lines.get('probe')).toBeNull();
			expect(rig.out.bars.get('probe')).toBeNull();
			expect(rig.out.clearedToasts).toEqual(['probe']);
		});

		it('dispose() clears them too', () => {
			const rig = makeRig();
			rig.api().hud.line(0, 'Wave 2');
			rig.host.dispose();
			expect(rig.out.lines.get('probe')).toBeNull();
			expect(rig.out.clearedToasts).toEqual(['probe']);
		});
	});

	describe(`${label}: storage`, () => {
		it('keyed get/set/keys/bytes, copies on get, undefined for a missing key', () => {
			const st = makeRig().api().storage;
			expect(st.get('a')).toBeUndefined();
			expect(st.set('a', { list: [1, 2] })).toBe(true);
			expect(st.set('b', 'x')).toBe(true);
			const got = st.get('a') as { list: number[] };
			got.list.push(99);
			expect(st.get('a')).toEqual({ list: [1, 2] });
			expect(st.keys()).toEqual(['a', 'b']);
			expect(st.bytes()).toBe(new TextEncoder().encode(JSON.stringify({ a: { list: [1, 2] }, b: 'x' })).length);
		});

		it('a bad key throws TypeError', () => {
			const st = makeRig().api().storage;
			for (const k of ['', 'a b', '__proto__', 'constructor', 'prototype', 'x'.repeat(65), 'é']) {
				expect(() => st.get(k), k).toThrow(TypeError);
				expect(() => st.set(k, 1), k).toThrow(TypeError);
			}
		});

		it('the cap counts UTF-8 bytes: 64 KiB fits, one byte more is false (not an error)', () => {
			const st = makeRig().api().storage;
			expect(st.set('big', 'é'.repeat(40000))).toBe(false);
			expect(st.keys()).toEqual([]);
			const room = 65536 - JSON.stringify({ k: '' }).length;
			expect(st.set('k', 'a'.repeat(room))).toBe(true);
			expect(st.bytes()).toBe(65536);
			expect(st.set('k', 'a'.repeat(room + 1))).toBe(false);
			expect(st.get('k')).toBe('a'.repeat(room));
		});

		it('a set marks the save dirty only when it changes something', () => {
			const rig = makeRig(), st = rig.api().storage;
			const d0 = rig.out.dirty, s0 = rig.out.saves;
			st.set('a', 1);
			expect([rig.out.dirty - d0, rig.out.saves - s0]).toEqual([1, 1]);
			st.set('a', 1);
			expect([rig.out.dirty - d0, rig.out.saves - s0]).toEqual([1, 1]);
			st.set('big', 'é'.repeat(40000)); // refused
			expect([rig.out.dirty - d0, rig.out.saves - s0]).toEqual([1, 1]);
			st.set('a', 2);
			expect([rig.out.dirty - d0, rig.out.saves - s0]).toEqual([2, 2]);
		});

		it('storage survives switching the pack off and on again (one live store)', () => {
			const rig = makeRig();
			rig.api().storage.set('wave', 4);
			rig.host.setPackEnabled('probe', false);
			rig.host.setPackEnabled('probe', true);
			expect(rig.inits()).toBe(2);
			expect(rig.api().storage.get('wave')).toBe(4);
		});
	});

	describe(`${label}: time, random, wrap`, () => {
		for (const hz of [30, 60, 75, 120, 144, 165]) {
			it(`${hz} Hz: float frames of 1000/hz ms give EXACTLY 1000 ticks over 100 s, never more than one per frame`, () => {
				const rig = makeRig();
				let ticks = 0, worst = 0;
				rig.hooks.tick = () => { ticks++; };
				for (let i = 0; i < hz * 100; i++) {
					const before = ticks;
					rig.host.step(1000 / hz / 1000);
					worst = Math.max(worst, ticks - before);
				}
				expect(ticks).toBe(1000);
				expect(worst).toBe(1);
			});
		}

		it('at dt = 100 ms there is exactly one tick per frame, and the tick gets 100', () => {
			const rig = makeRig();
			const dts: number[] = [];
			rig.hooks.tick = (dt) => { dts.push(dt); };
			for (let i = 1; i <= 20; i++) { rig.host.step(0.1); expect(dts.length).toBe(i); }
			expect(new Set(dts)).toEqual(new Set([100]));
		});

		it('a long frame makes at most 5 ticks and nothing is owed afterwards', () => {
			const rig = makeRig();
			let ticks = 0;
			rig.hooks.tick = () => { ticks++; };
			rig.host.step(3);
			expect(ticks).toBe(5);
			rig.host.step(0.01);
			expect(ticks).toBe(5);
		});

		it('now() is mod time: 100 ms per tick, from 0 at the start of the session', () => {
			const rig = makeRig(), api = rig.api();
			expect(api.now()).toBe(0);
			frames(rig, 7);
			expect(api.now()).toBe(700);
			rig.host.step(0.05);
			expect(api.now()).toBe(700);
		});

		it('random() is reproducible from the seed and the mod name, and differs for another seed or name', () => {
			const run = (o: RigOpts) => { const a = makeRig(o).api(); return Array.from({ length: 6 }, () => a.random()); };
			const base = run({ seed: 11 });
			expect(run({ seed: 11 })).toEqual(base);
			expect(base.every((v) => v >= 0 && v < 1)).toBe(true);
			expect(run({ seed: 12 })).not.toEqual(base);
			expect(run({ seed: 11, packName: 'other' })).not.toEqual(base);
		});

		it('dx and canonX across the planet seam', () => {
			const api = makeRig({ wraps: true }).api();
			expect(api.dx(510, 2)).toBe(4);
			expect(api.dx(2, 510)).toBe(-4);
			expect(api.dx(100, 120)).toBe(20);
			expect(api.canonX(-1)).toBe(511);
			expect(api.canonX(513)).toBe(1);
			expect(api.height).toBe(256);
			const flat = makeRig().api();
			expect(flat.dx(510, 2)).toBe(-508);
			expect(flat.canonX(-1)).toBe(-1);
		});
	});

	describe(`${label}: events`, () => {
		it('an edit is delivered once, at the start of the next tick, with its kind and ids', () => {
			const rig = makeRig(), { edits } = listen(rig);
			rig.edit(FAR.x, 22, FAR.z, STONE, 'place');
			expect(edits).toEqual([]); // not synchronous: a mod cannot recurse
			rig.host.step(0.1);
			expect(edits).toEqual([{ x: FAR.x, y: 22, z: FAR.z, oldId: AIR, newId: STONE, kind: 'place' }]);
			frames(rig, 3);
			expect(edits).toHaveLength(1);
		});

		for (const kind of ['place', 'mine', 'replace', 'rotate', 'blast', 'world'] as EditKind[]) {
			it(`kind ${kind} reaches onBlockEdit unchanged`, () => {
				const rig = makeRig(), { edits } = listen(rig);
				rig.edit(FAR.x + 1, 22, FAR.z, STONE, kind);
				rig.host.step(0.1);
				expect(edits.map((e) => e.kind)).toEqual([kind]);
			});
		}

		it('a write with no kind (liquid flow, drain) and a flow write are not delivered; a write that changes nothing neither', () => {
			const rig = makeRig(), { edits } = listen(rig);
			rig.edit(FAR.x, 22, FAR.z, STONE, null);
			rig.flow(FAR.x + 1, 22, FAR.z, id('water'));
			rig.edit(FAR.x + 2, 22, FAR.z, AIR, 'mine'); // already air
			rig.host.step(0.1);
			expect(edits).toEqual([]);
		});

		it("a mod's own writes (kind mod) are not delivered back to it", () => {
			const rig = makeRig(), { edits } = listen(rig);
			expect(rig.api().setBlock(FAR.x, 22, FAR.z, STONE)).toBe(true);
			rig.edit(FAR.x + 1, 22, FAR.z, STONE, 'place');
			rig.host.step(0.1);
			expect(edits.map((e) => e.kind)).toEqual(['place']);
		});

		it('after 4096 queued edits the rest are dropped and exactly one overflow ends the delivery', () => {
			const rig = makeRig(), { edits } = listen(rig);
			for (let i = 0; i < 5000; i++) rig.edit(FAR.x, 22, FAR.z, i % 2 === 0 ? STONE : AIR, 'blast');
			rig.host.step(0.1);
			expect(edits).toHaveLength(4097);
			expect(edits[4096]).toEqual({ kind: 'overflow' });
			expect(edits.slice(0, 4096).every((e) => e.kind === 'blast')).toBe(true);
			rig.host.step(0.1);
			expect(edits).toHaveLength(4097); // the queue is empty and the cut is forgotten
			rig.edit(FAR.x, 22, FAR.z, STONE, 'place');
			rig.host.step(0.1);
			expect(edits).toHaveLength(4098);
		});

		it('edits made while the pack is off are not kept for later', () => {
			const rig = makeRig(), { edits } = listen(rig);
			rig.host.setPackEnabled('probe', false);
			rig.edit(FAR.x, 22, FAR.z, STONE, 'place');
			rig.host.setPackEnabled('probe', true);
			rig.host.step(0.1);
			expect(edits).toEqual([]);
		});
	});

	describe(`${label}: tracked`, () => {
		const cell = { x: FAR.x + 3, y: 22, z: FAR.z + 3 };

		it('a position entering the pack\'s tracked row is added, leaving is removed with its old id; tracked() lists the set', () => {
			const rig = makeRig(), { tracked } = listen(rig);
			expect([...rig.api().tracked()]).toEqual([]);
			rig.edit(cell.x, cell.y, cell.z, SHOOTER + 1, 'place');
			expect([...rig.api().tracked()]).toEqual([{ ...cell, id: SHOOTER + 1 }]); // synchronous
			expect(tracked).toEqual([]); // the event waits for the next tick
			rig.host.step(0.1);
			expect(tracked).toEqual([{ ...cell, id: SHOOTER + 1, added: true }]);
			rig.edit(cell.x, cell.y, cell.z, AIR, 'mine');
			rig.host.step(0.1);
			expect(tracked[1]).toEqual({ ...cell, id: SHOOTER + 1, added: false });
			expect([...rig.api().tracked()]).toEqual([]);
		});

		it('a rotate keeps the position: no add, no remove, the id is updated', () => {
			const rig = makeRig(), { tracked } = listen(rig);
			rig.edit(cell.x, cell.y, cell.z, SHOOTER, 'place');
			rig.host.step(0.1);
			tracked.length = 0;
			rig.edit(cell.x, cell.y, cell.z, SHOOTER + 1, 'rotate');
			rig.host.step(0.1);
			expect(tracked).toEqual([]);
			expect([...rig.api().tracked()]).toEqual([{ ...cell, id: SHOOTER + 1 }]);
		});

		it('rows the pack did not ask for are not tracked', () => {
			const rig = makeRig(), { tracked } = listen(rig);
			rig.edit(cell.x, cell.y, cell.z, MINE, 'place');
			rig.host.step(0.1);
			expect(tracked).toEqual([]);
			expect([...rig.api().tracked()]).toEqual([]);
		});

		it('the set is built from the world when the pack is switched on, not before', () => {
			const rig = makeRig({ on: false });
			rig.edit(cell.x, cell.y, cell.z, SHOOTER + 2, 'place'); // pack off: nobody listens
			rig.host.setPackEnabled('probe', true);
			expect([...rig.api().tracked()]).toEqual([{ ...cell, id: SHOOTER + 2 }]);
		});
	});

	describe(`${label}: lifecycle and zero cost`, () => {
		it('with no pack on: no listener, no queue, no ticks, no hook calls', () => {
			const rig = makeRig({ on: false });
			expect(rig.listeners()).toBe(0);
			expect(rig.core.inspect()).toEqual({ queue: false, running: [] });
			let called = 0;
			rig.hooks.tick = () => { called++; };
			frames(rig, 30);
			rig.edit(FAR.x, 22, FAR.z, STONE, 'place');
			expect(called).toBe(0);
			expect(rig.inits()).toBe(0);
			expect(rig.listeners()).toBe(0);
			expect(rig.host.stats.lastTickMs).toBe(0);
		});

		it('switching on registers the listeners; switching the last pack off removes them all', () => {
			const rig = makeRig({ on: false });
			rig.host.setPackEnabled('probe', true);
			expect(rig.listeners()).toBeGreaterThan(0);
			expect(rig.core.inspect()).toEqual({ queue: true, running: ['probe'] });
			expect(rig.out.enabled).toEqual([['probe', true]]);
			rig.host.setPackEnabled('probe', true); // already on: nothing happens
			expect(rig.inits()).toBe(1);
			rig.host.setPackEnabled('probe', false);
			expect(rig.listeners()).toBe(0);
			expect(rig.core.inspect()).toEqual({ queue: false, running: [] });
			expect(rig.out.enabled).toEqual([['probe', true], ['probe', false]]);
		});

		it('a pack that is not in this build is never started; switching it off is recorded', () => {
			const rig = makeRig({ on: false });
			rig.host.setPackEnabled('ghost', true);
			expect(rig.out.enabled).toEqual([]);
			expect(rig.core.inspect().running).toEqual([]);
			rig.host.setPackEnabled('ghost', false);
			expect(rig.out.enabled).toEqual([['ghost', false]]);
		});

		it('onLeave then dispose run when the pack goes off; the pack can come back (init again)', () => {
			const rig = makeRig();
			const seen: string[] = [];
			rig.hooks.onLeave = () => { seen.push('leave'); };
			rig.hooks.dispose = () => { seen.push('dispose'); };
			rig.host.setPackEnabled('probe', false);
			expect(seen).toEqual(['leave', 'dispose']);
			frames(rig, 5);
			expect(seen).toHaveLength(2);
			rig.host.setPackEnabled('probe', true);
			expect(rig.inits()).toBe(2);
			expect(rig.host.enabledPacks()).toEqual(['probe']);
		});

		it("onLeave is told why: 'exit' for a world exit (host.dispose), 'off' for a switch-off and for a crashed pack", () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const why = (act: (rig: ReturnType<typeof makeRig>) => void, setup?: (rig: ReturnType<typeof makeRig>) => void): unknown[] => {
				const rig = makeRig();
				const seen: unknown[] = [];
				rig.hooks.onLeave = (_p: unknown, w?: unknown) => { seen.push(w); };
				setup?.(rig);
				act(rig);
				return seen;
			};
			expect(why((rig) => rig.host.dispose())).toEqual(['exit']);
			expect(why((rig) => rig.host.setPackEnabled('probe', false))).toEqual(['off']);
			expect(why((rig) => frames(rig, 2), (rig) => { rig.hooks.tick = () => { throw new Error('boom'); }; frames(rig, 6); })).toEqual(['off']);
		});

		it('dispose() ends the pack without touching the enabled list (leaving a world is not a switch-off)', () => {
			const rig = makeRig();
			rig.host.dispose();
			expect(rig.out.enabled).toEqual([]);
			expect(rig.listeners()).toBe(0);
			frames(rig, 5);
			expect(rig.host.stats.lastTickMs).toBe(0);
		});

		it('notifyCraft reaches onCraft at once with the kind', () => {
			const rig = makeRig();
			const got: unknown[] = [];
			rig.hooks.onCraft = (e) => { got.push(e); };
			rig.host.notifyCraft(0, 'probe_research', 'research');
			rig.host.notifyCraft(0, 'pickaxe_2', 'pickaxe');
			expect(got).toEqual([{ playerId: 0, recipeId: 'probe_research', kind: 'research' }, { playerId: 0, recipeId: 'pickaxe_2', kind: 'pickaxe' }]);
		});

		it('lastTickMs is the length of the last tick on the host clock', () => {
			const rig = makeRig();
			rig.host.step(0.1);
			expect(rig.host.stats.lastTickMs).toBeGreaterThanOrEqual(0);
			expect(Number.isFinite(rig.host.stats.lastTickMs)).toBe(true);
		});
	});

	describe(`${label}: a hook that throws`, () => {
		it('is logged once per hook with the pack name; the others keep running', () => {
			const err = vi.spyOn(console, 'error').mockImplementation(() => {});
			const rig = makeRig(), { edits } = listen(rig);
			let ticks = 0;
			rig.hooks.tick = () => { ticks++; throw new Error('boom'); };
			frames(rig, 3);
			expect(ticks).toBe(3);
			expect(err).toHaveBeenCalledTimes(1);
			expect(String(err.mock.calls[0][0])).toContain('probe');
			expect(String(err.mock.calls[0][0])).toContain('tick');
			rig.edit(FAR.x, 22, FAR.z, STONE, 'place');
			frames(rig, 1);
			expect(edits).toHaveLength(1);
			rig.hooks.onBlockEdit = () => { throw new Error('boom2'); };
			rig.edit(FAR.x, 22, FAR.z, AIR, 'place');
			frames(rig, 1);
			expect(err).toHaveBeenCalledTimes(2); // a second hook logs its own first throw
		});

		it('after 5 throws in a row the hook is disabled and the mod HUD line says so; a success in between resets the count', () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const rig = makeRig();
			let calls = 0, fail = true;
			rig.hooks.tick = () => { calls++; if (fail) throw new Error('boom'); };
			frames(rig, 4);
			fail = false;
			frames(rig, 1);
			fail = true;
			frames(rig, 4);
			expect(rig.out.lines.get('probe') ?? null).toBeNull(); // 4 + success + 4: never 5 in a row
			frames(rig, 1);
			expect(calls).toBe(10);
			expect(rig.out.lines.get('probe')).toBe('Probe stopped. Start the world again.');
			frames(rig, 5);
			expect(calls).toBe(10); // disabled
			rig.api().hud.line(0, 'overwrite?');
			expect(rig.out.lines.get('probe')).toBe('Probe stopped. Start the world again.'); // the stopped line is not overwritten
		});

		it('switching the pack off and on again gives the hook a fresh start', () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const rig = makeRig();
			let calls = 0;
			rig.hooks.tick = () => { calls++; throw new Error('boom'); };
			frames(rig, 8);
			expect(calls).toBe(5);
			rig.host.setPackEnabled('probe', false);
			expect(rig.out.lines.get('probe')).toBeNull();
			rig.host.setPackEnabled('probe', true);
			frames(rig, 2);
			expect(calls).toBe(7);
		});

		it('when one hook is disabled EVERY hook of the pack stops (no half-stopped pack); switching off and on starts all of them again', () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const rig = makeRig();
			const { edits, tracked } = listen(rig);
			const crafts: string[] = [], ends: string[] = [];
			let ticks = 0;
			rig.hooks.tick = () => { ticks++; throw new Error('boom'); };
			rig.hooks.onCraft = (e) => { crafts.push(e.recipeId); };
			rig.hooks.onLeave = () => { ends.push('leave'); };
			rig.hooks.dispose = () => { ends.push('dispose'); };
			rig.edit(FAR.x, 22, FAR.z, STONE, 'place');
			rig.host.notifyCraft(0, 'before', 'block');
			frames(rig, 1);
			expect([edits.length, crafts.length]).toEqual([1, 1]); // all hooks live while none is disabled
			frames(rig, 4);
			expect(ticks).toBe(5);
			expect(rig.out.lines.get('probe')).toBe('Probe stopped. Start the world again.');
			const heard = [edits.length, tracked.length];
			rig.edit(FAR.x + 1, 22, FAR.z, SHOOTER, 'place'); // a block edit AND a tracked add, after the stop
			rig.host.notifyCraft(0, 'after', 'block');
			frames(rig, 3);
			expect([edits.length, tracked.length]).toEqual(heard);
			expect(crafts).toEqual(['before']);
			expect(ticks).toBe(5);
			expect(ends).toEqual(['leave', 'dispose']); // a crashed pack flushes at once (spec B §4: onLeave and dispose first, then what it drew is cleared)
			rig.host.setPackEnabled('probe', false);
			expect(ends).toEqual(['leave', 'dispose']); // and switching it off later does not run them a second time
			rig.hooks.tick = () => { ticks++; };
			rig.host.setPackEnabled('probe', true);
			expect(rig.inits()).toBe(2);
			rig.edit(FAR.x + 2, 22, FAR.z, STONE, 'place');
			rig.host.notifyCraft(0, 'again', 'block');
			frames(rig, 1);
			expect(edits.length).toBe(heard[0] + 1);
			expect(crafts).toEqual(['before', 'again']);
			expect(ticks).toBe(6);
		});

		it('a throwing onJoin (it runs inside the switch-on) does not break the host', () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const rig = makeRig({ on: false });
			rig.hooks.onJoin = () => { throw new Error('boom'); };
			expect(() => rig.host.setPackEnabled('probe', true)).not.toThrow();
			expect(() => frames(rig, 3)).not.toThrow();
		});
	});

	describe(`${label}: Mod API v2 (drawn mobs, effects, sound, markers, HUD rows)`, () => {
		const at = { x: 260.5, y: 21, z: 260.5 };

		it('mobs: spawn gives an id and records the pose (yaw defaults to 0); move, hurt and remove act on that mob; clear takes down this pack\'s mobs', () => {
			const rig = makeRig(), api = rig.api();
			const a = api.mobs.spawn('zed', at.x, at.y, at.z, { yaw: 1.5 });
			const b = api.mobs.spawn('zed', at.x + 2, at.y, at.z);
			expect(a).toBeGreaterThanOrEqual(0);
			expect(b).not.toBe(a);
			api.mobs.move(a, at.x + 1, at.y, at.z, 3);
			api.mobs.hurt(a);
			api.mobs.remove(b, 'silent');
			expect(rig.rec.mobs).toEqual([
				{ op: 'spawn', id: a, pack: 'probe', model: 'zed', x: at.x, y: at.y, z: at.z, yaw: 1.5 },
				{ op: 'spawn', id: b, pack: 'probe', model: 'zed', x: at.x + 2, y: at.y, z: at.z, yaw: 0 },
				{ op: 'move', id: a, x: at.x + 1, y: at.y, z: at.z, yaw: 3 },
				{ op: 'hurt', id: a },
				{ op: 'remove', id: b, how: 'silent' },
			]);
			expect([...rig.liveMobs.keys()]).toEqual([a]);
			api.mobs.clear();
			expect(rig.liveMobs.size).toBe(0);
			expect(rig.rec.mobs.at(-1)).toEqual({ op: 'clear', pack: 'probe' });
		});

		it('mobs: an unknown model and a non-finite position give -1 and reach no port; a bad `how` means puff', () => {
			const rig = makeRig(), api = rig.api();
			expect(api.mobs.spawn('nope', at.x, at.y, at.z)).toBe(-1);
			expect(api.mobs.spawn('zed', NaN, at.y, at.z)).toBe(-1);
			expect(rig.rec.mobs).toEqual([]);
			const id = api.mobs.spawn('zed', at.x, at.y, at.z);
			api.mobs.remove(id, 'bang' as 'puff');
			expect(rig.rec.mobs.at(-1)).toEqual({ op: 'remove', id, how: 'puff' });
		});

		it('mobs: spawn is -1 over the box cap and works again after a remove', () => {
			const rig = makeRig({ boxCap: 9 }), api = rig.api(); // zed = 4 boxes, beam = 1: two zeds and a beam fill it
			const a = api.mobs.spawn('zed', at.x, at.y, at.z);
			api.mobs.spawn('zed', at.x + 1, at.y, at.z);
			api.mobs.spawn('beam', at.x + 2, at.y, at.z);
			expect(api.mobs.spawn('zed', at.x + 3, at.y, at.z)).toBe(-1);
			expect(api.mobs.spawn('beam', at.x + 3, at.y, at.z)).toBe(-1);
			api.mobs.remove(a, 'puff');
			expect(api.mobs.spawn('zed', at.x + 3, at.y, at.z)).toBeGreaterThanOrEqual(0);
		});

		it('mobs: on a planet world x is canonical for spawn and move', () => {
			const rig = makeRig({ wraps: true }), api = rig.api();
			const wrapped = api.canonX(-3);
			expect(wrapped).toBeGreaterThan(400);
			const id = api.mobs.spawn('zed', -3, 70, 5);
			api.mobs.move(id, -2.5, 70, 5, 0);
			expect(rig.rec.mobs[0]).toMatchObject({ op: 'spawn', x: wrapped });
			expect(rig.rec.mobs[1]).toMatchObject({ op: 'move', x: wrapped + 0.5 });
		});

		it('fx: shot carries pack, look and speed (arc only when given); a look this pack lacks and a non-finite point are dropped', () => {
			const rig = makeRig(), api = rig.api();
			const a = { x: 1, y: 2, z: 3 }, b = { x: 4, y: 5, z: 6 };
			api.fx.shot(a, b, { speed: 18, look: 'pebble' });
			api.fx.shot(a, b, { speed: 18, look: 'pebble', arc: 4 });
			api.fx.shot(a, b, { speed: 18, look: 'cannonball' });
			api.fx.shot(a, { ...b, y: NaN }, { speed: 18, look: 'pebble' });
			expect(rig.rec.fx).toEqual([
				{ op: 'shot', pack: 'probe', from: a, to: b, speed: 18, look: 'pebble' },
				{ op: 'shot', pack: 'probe', from: a, to: b, speed: 18, look: 'pebble', arc: 4 },
			]);
		});

		it('fx: puff and blast pass their options (color, n, radius only when given); a bad point is dropped', () => {
			const rig = makeRig(), api = rig.api();
			api.fx.puff(5, 30, 5, { color: 0xff0000, n: 6 });
			api.fx.puff(5, 30, 5);
			api.fx.blast(5, 30, 5, { radius: 3 });
			api.fx.blast(5, 30, 5);
			api.fx.blast(NaN, 30, 5);
			expect(rig.rec.fx).toEqual([
				{ op: 'puff', x: 5, y: 30, z: 5, color: 0xff0000, n: 6 },
				{ op: 'puff', x: 5, y: 30, z: 5 },
				{ op: 'blast', x: 5, y: 30, z: 5, radius: 3 },
				{ op: 'blast', x: 5, y: 30, z: 5 },
			]);
		});

		it('fx: cracks are keyed mod:<pack>:<key>, the stage is clamped to 0..9, null clears, a bad key is dropped', () => {
			const rig = makeRig(), api = rig.api();
			api.fx.cracks('treasure', [{ x: 264, y: 22, z: 264 }], 14);
			api.fx.cracks('treasure', [{ x: 264, y: 22, z: 264 }], -2);
			api.fx.cracks('treasure', null, 0);
			api.fx.cracks('bad key!', null, 0);
			expect(rig.rec.fx).toEqual([
				{ op: 'cracks', key: 'mod:probe:treasure', cells: [{ x: 264, y: 22, z: 264 }], stage: 9 },
				{ op: 'cracks', key: 'mod:probe:treasure', cells: [{ x: 264, y: 22, z: 264 }], stage: 0 },
				{ op: 'cracks', key: 'mod:probe:treasure', cells: null, stage: 0 },
			]);
		});

		it('sound: a row of this pack or tnt plays (positional: canonical point, gain clamped to 0..1); any other name is dropped', () => {
			const rig = makeRig(), api = rig.api();
			api.sound.play('pop');
			api.sound.play('pop', 5, 30, 5, { gain: 7 });
			api.sound.play('tnt', 5, 30, 5, { gain: 0.25 });
			api.sound.play('mystery', 5, 30, 5);
			api.sound.play('pop', 5, NaN, 5); // a half position is dropped (final review 1)
			api.sound.play('pop', 5); // so is one with y and z missing
			expect(rig.rec.sounds).toEqual([
				{ pack: 'probe', name: 'pop', at: null },
				{ pack: 'probe', name: 'pop', at: { x: 5, y: 30, z: 5 }, gain: 1 },
				{ pack: 'probe', name: 'tnt', at: { x: 5, y: 30, z: 5 }, gain: 0.25 },
			]);
		});

		it('markers: set keys the marker <pack>:<key> and the host reports it for the map; the label is cut, a bad colour is white, null removes', () => {
			const rig = makeRig({ wraps: true }), api = rig.api();
			api.markers.set('gate0', { x: -1, z: 5, label: 'Gate', color: '#9040d0' });
			api.markers.set('gate1', { x: 7, z: 5, label: 'A very long label that goes on and on', color: 'purple' });
			api.markers.set('bad key', { x: 7, z: 5, label: 'x', color: '#000000' });
			api.markers.set('gate2', { x: NaN, z: 5, label: 'x', color: '#000000' });
			expect([...rig.rec.markers.keys()]).toEqual(['probe:gate0', 'probe:gate1']);
			expect(rig.host.markers()).toEqual([
				{ x: api.canonX(-1), z: 5, label: 'Gate', color: '#9040d0' },
				{ x: 7, z: 5, label: 'A very long label that g', color: '#ffffff' },
			]);
			api.markers.set('gate0', null);
			expect(rig.host.markers().map((m) => m.label)).toEqual(['A very long label that g']);
		});

		it('hud rows: main is the v1 line and bar; another row has its own line, bar, colour and big; a plain call clears the colour; a row with nothing is removed', () => {
			const rig = makeRig(), api = rig.api();
			api.hud.line(0, 'Hello');
			api.hud.bar(0, 0.5);
			api.hud.line(0, 'A wave is coming!', { row: 'wave', big: true, color: '#ff4040' });
			api.hud.bar(0, 2, { row: 'attack', color: '#ff0000' });
			expect(rig.out.lines.get('probe')).toBe('Hello');
			expect(rig.out.bars.get('probe')).toBe(0.5);
			expect(rig.out.lines.has('wave')).toBe(false);
			expect([...rig.rec.hud.entries()]).toEqual([
				['probe:main', { text: 'Hello', bar: 0.5 }],
				['probe:wave', { text: 'A wave is coming!', bar: null, color: '#ff4040', big: true }],
				['probe:attack', { text: null, bar: 1, barColor: '#ff0000' }],
			]);
			api.hud.line(0, 'Wave 1: 3 left', { row: 'wave' });
			expect(rig.rec.hud.get('probe:wave')).toEqual({ text: 'Wave 1: 3 left', bar: null });
			api.hud.line(0, null, { row: 'wave' });
			expect(rig.rec.hud.has('probe:wave')).toBe(false);
		});

		needs(['soloTreasure'], 'loseTreasure with a note: the engine\'s one toast ends with the note (the whole toast is cut at 120 characters); no note, no extra text', () => {
			const rig = makeRig(), api = rig.api();
			const cell = { x: 264, y: 22, z: 264 };
			rig.placeTreasure(cell.x, cell.y, cell.z);
			expect(api.loseTreasure(0, [cell], { note: 'Next time it can break blocks near it.' })).toBe(true);
			expect(rig.treasureToasts().at(-1)).toBe('Your treasure fell! It is on your bar. Put it down again. Next time it can break blocks near it.');
			rig.placeTreasure(cell.x, cell.y, cell.z);
			api.loseTreasure(0, [cell], { note: 'x'.repeat(300) });
			// The note is cut at 120 and the whole toast too (the toast limit): the base text is 57 characters, so 62 of the note fit.
			const base = 'Your treasure fell! It is on your bar. Put it down again.';
			expect(rig.treasureToasts().at(-1)).toBe(`${base} ${'x'.repeat(120 - base.length - 1)}`);
			rig.placeTreasure(cell.x, cell.y, cell.z);
			api.loseTreasure(0, [cell]);
			expect(rig.treasureToasts().at(-1)).toBe('Your treasure fell! It is on your bar. Put it down again.');
		});

		/** A pack that has drawn everything: a mob, a marker, a crack group, a main line and bar and two more rows; the hooks log their calls. */
		const drawEverything = (rig: SuiteRig) => {
			const api = rig.api();
			api.mobs.spawn('zed', at.x, at.y, at.z);
			api.markers.set('gate', { x: 5, z: 6, label: 'Gate', color: '#9040d0' });
			api.fx.cracks('treasure', [{ x: 264, y: 22, z: 264 }], 3);
			api.hud.line(0, 'Hello');
			api.hud.line(0, 'Wave 3: 7 left', { row: 'wave' });
			api.hud.bar(0, 0.5, { row: 'attack' });
			rig.hooks.onLeave = () => { rig.log.push('rules.onLeave'); rig.api().storage.set('flushed', true); };
			rig.hooks.dispose = () => { rig.log.push('rules.dispose'); };
			rig.log.length = 0;
		};
		const nothingLeft = (rig: SuiteRig) => {
			expect(rig.liveMobs.size).toBe(0);
			expect(rig.host.markers()).toEqual([]);
			expect(rig.rec.markers.size).toBe(0);
			expect(rig.rec.fx.at(-1)).toEqual({ op: 'clearCracks', prefix: 'mod:probe:' });
			expect(rig.rec.hud.size).toBe(0);
		};

		it('cleanup, pack switched off: the rules flush first (onLeave, dispose), then mobs, markers, cracks, then every HUD row, then the lines clear', () => {
			const rig = makeRig();
			drawEverything(rig);
			rig.host.setPackEnabled('probe', false);
			expect(rig.log).toEqual([
				'rules.onLeave', 'rules.dispose',
				'mobs.clear:probe', 'markers.remove:probe:gate', 'cracks.clear:mod:probe:',
				'hud.clearRows:probe', 'hud.setLine:probe:null', 'hud.setBar:probe:null',
			]);
			nothingLeft(rig);
		});

		it('cleanup, world ends (host.dispose): the same order, and the pack stays in the enabled list', () => {
			const rig = makeRig();
			drawEverything(rig);
			rig.host.dispose();
			expect(rig.log).toEqual([
				'rules.onLeave', 'rules.dispose',
				'mobs.clear:probe', 'markers.remove:probe:gate', 'cracks.clear:mod:probe:',
				'hud.clearRows:probe', 'hud.setLine:probe:null', 'hud.setBar:probe:null',
			]);
			nothingLeft(rig);
			expect(rig.out.enabled).toEqual([]); // leaving a world is not a switch-off
		});

		it('cleanup, a crashed pack (5 throws): the rules flush first, what it drew goes, all rows go, and the "stopped" line comes LAST; switching it off later clears the lines and does not flush again', () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const rig = makeRig();
			drawEverything(rig);
			rig.hooks.tick = () => { throw new Error('boom'); };
			frames(rig, 5);
			expect(rig.log).toEqual([
				'rules.onLeave', 'rules.dispose',
				'mobs.clear:probe', 'markers.remove:probe:gate', 'cracks.clear:mod:probe:',
				'hud.clearRows:probe', 'hud.setBar:probe:null', 'hud.setLine:probe:Probe stopped. Start the world again.',
			]);
			nothingLeft(rig);
			expect(rig.api().storage.get('flushed')).toBe(true);
			rig.log.length = 0;
			rig.host.setPackEnabled('probe', false);
			expect(rig.log).toEqual(['hud.clearRows:probe', 'hud.setLine:probe:null', 'hud.setBar:probe:null']);
		});
	});
}

// ---- the roster suite (Mod API v3, spec C section 6) ----------------------------------------------------------------------------------------

/**
 * A multiplayer host with ONE pack ("probe", the suite rows), a planet world (256 high, wraps east-west, nothing loaded), and the pack ON.
 * Players have roster ids from 1; id 0 is the host itself. The fake multi host builds one in host-fake.test.ts; the Node host (C2a.4) builds
 * another, so the same cases run on both.
 */
export interface MultiRig {
	readonly host: ModHost;
	readonly core: HostCore;
	/** The API the pack received at its latest init. */
	api(): ModApi;
	/** The pack's hooks (`onJoin`, `onLeave`, `dispose`, `tick`...): assign any of them. */
	readonly hooks: ModInstance;
	/** Runs inside the pack's `init` with the API, at every init from now on (null: nothing). */
	onInit(fn: ((api: ModApi) => void) | null): void;
	/** Switches the pack on or off, the way the Parents / player switch does (`host.setPackEnabled('probe', on)`). */
	setPackOn(on: boolean): void;
	addPlayer(o: { name: string; key?: string; x?: number; y?: number; z?: number }): number;
	removePlayer(id: number, why?: LeaveWhy): void;
	setAway(id: number, away: boolean): void;
	movePlayer(id: number, x: number, y: number, z: number): void;
	setCount(id: number, item: string, n: number): void;
	setResearch(id: number, ids: string[]): void;
	/** The server refuses writes of this storage scope (a player key) from now on. */
	refuseScope(scope: string): void;
	/** What each player's HUD shows now (rows keyed `probe:<row>`). */
	hudOf(id: number): Map<string, HudRowState>;
	toastsOf(id: number): { text: string; merge?: string }[];
	givenTo(id: number): { item: string; count: number; hotbar: boolean }[];
	/** The sounds that player hears: the ones sent to him and the ones sent to everybody. */
	soundsFor(id: number): SoundCall[];
	loadChunk(cx: number, cz: number): void;
	edit(x: number, y: number, z: number, id: number, kind: EditKind | null): void;
	/** The player puts his treasure down: the block is written and his kingdom exists. */
	placeTreasure(x: number, y: number, z: number, playerId: number): void;
	readonly rec: PortRecorder['rec'];
	/** The ordered calls a stopping pack makes (port-recorder.ts); a test may add its own entries. */
	readonly log: string[];
}

export function runRosterSuite(label: string, makeRig: () => MultiRig): void {
	afterEach(() => vi.restoreAllMocks());
	const T = { x: 506, y: 22, z: 260 };   // 6 blocks from the east edge of a 512 world: its kingdom box crosses the seam
	const two = () => {
		const rig = makeRig();
		return { rig, a: rig.addPlayer({ name: 'Noah' }), b: rig.addPlayer({ name: 'Ben' }) };
	};

	describe(`${label}: roster`, () => {
		it('players() lists the roster in join order, each with a distinct palette colour; me() is the host itself; bots and unknown ids are not there', () => {
			const { rig, a, b } = two();
			const ps = rig.api().players();
			expect(ps.map((p) => p.id)).toEqual([a, b]);
			expect(ps.map((p) => p.name)).toEqual(['Noah', 'Ben']);
			expect(ps.map((p) => p.key)).toEqual(['noah', 'ben']);
			expect(ps.map((p) => p.color)).toEqual(['#ff8a00', '#3a5bff']);
			expect(rig.api().me()).toMatchObject({ id: 0, key: '' });
			expect(ps.map((p) => p.id)).not.toContain(0);
		});

		it('a position is canonical; movePlayer moves one player only', () => {
			const { rig, a, b } = two();
			rig.movePlayer(a, 515.5, 21, 270.5);
			const ps = rig.api().players();
			expect(ps.find((p) => p.id === a)).toMatchObject({ x: 3.5, y: 21, z: 270.5 });
			expect(ps.find((p) => p.id === b)?.x).not.toBe(3.5);
		});

		it('away shows in players() for that player only, and clears', () => {
			const { rig, a, b } = two();
			rig.setAway(a, true);
			expect(rig.api().players().map((p) => p.away === true)).toEqual([true, false]);
			rig.setAway(a, false);
			expect(rig.api().players().some((p) => p.away === true)).toBe(false);
			void b;
		});

		it('onJoin and onLeave run once per player, with the reason, and stop() leaves every player still on the roster', () => {
			const rig = makeRig();
			const log: string[] = [];
			rig.hooks.onJoin = (p) => { log.push(`join:${p.name}`); };
			rig.hooks.onLeave = (p, why) => { log.push(`leave:${p.name}:${why}`); };
			const a = rig.addPlayer({ name: 'Noah' });
			rig.addPlayer({ name: 'Ben' });
			rig.removePlayer(a, 'off');
			rig.host.dispose();                            // the host stops: the players still there leave with 'exit'
			expect(log).toEqual(['join:Noah', 'join:Ben', 'leave:Noah:off', 'leave:Ben:exit']);
		});

		it('a pack switched on later hears onJoin for every player already there, AFTER its init, and an init-time HUD line reaches them (the roster joins first)', () => {
			const rig = makeRig();
			rig.setPackOn(false);
			const a = rig.addPlayer({ name: 'Noah' }), b = rig.addPlayer({ name: 'Ben' });
			const log: string[] = [];
			rig.hooks.onJoin = (p) => { log.push(`join:${p.name}`); };
			rig.onInit((api) => {
				log.push(`init:${api.players().length}`);
				for (const p of api.players()) api.hud.line(p.id, `hello ${p.name}`, { row: 'main' });
			});
			rig.setPackOn(true);
			expect(log).toEqual(['init:2', 'join:Noah', 'join:Ben']);
			expect(rig.hudOf(a).get('probe:main')?.text).toBe('hello Noah');
			expect(rig.hudOf(b).get('probe:main')?.text).toBe('hello Ben');
		});

		it('a player who leaves loses his HUD rows and his merge toasts; the other keeps his', () => {
			const { rig, a, b } = two();
			for (const id of [a, b]) { rig.api().hud.line(id, 'x', { row: 'wave' }); rig.api().toast(id, 'hi', { merge: 'k' }); }
			rig.removePlayer(a, 'exit');
			expect(rig.hudOf(a).size).toBe(0);
			expect(rig.hudOf(b).get('probe:wave')?.text).toBe('x');
			rig.api().hud.line(a, 'late', { row: 'wave' });          // a is not on the roster any more: dropped
			expect(rig.hudOf(a).size).toBe(0);
		});
	});

	describe(`${label}: per-player verbs`, () => {
		it("A's HUD line and bar never reach B, and a HUD call for an id that is not on the roster (0, 99) is dropped", () => {
			const { rig, a, b } = two();
			rig.api().hud.line(a, 'Wave 1', { row: 'wave', color: '#ff8a00' });
			rig.api().hud.bar(a, 0.5, { row: 'wave' });
			expect(rig.hudOf(a).get('probe:wave')).toMatchObject({ text: 'Wave 1', bar: 0.5, color: '#ff8a00' });
			expect(rig.hudOf(b).size).toBe(0);
			rig.api().hud.line(99, 'ghost', { row: 'wave' });
			rig.api().hud.line(0, 'host', { row: 'wave' });
			expect(rig.hudOf(99).size).toBe(0);
			expect(rig.hudOf(0).size).toBe(0);
		});

		it('a toast goes to one player; the merge key is private to the mod', () => {
			const { rig, a, b } = two();
			rig.api().toast(a, 'Hello', { merge: 'w' });
			rig.api().toast(a, 'Plain');
			expect(rig.toastsOf(a)).toEqual([{ text: 'Hello', merge: 'probe:w' }, { text: 'Plain' }]);
			expect(rig.toastsOf(b)).toEqual([]);
		});

		it('give goes to one inventory; an unknown id (and the host, id 0) is refused', () => {
			const { rig, a, b } = two();
			expect(rig.api().give(a, 'dirt', 2)).toBe(true);
			expect(rig.givenTo(a)).toEqual([{ item: 'dirt', count: 2, hotbar: false }]);
			expect(rig.givenTo(b)).toEqual([]);
			expect(rig.api().give(99, 'dirt', 2)).toBe(false);
			expect(rig.api().give(0, 'dirt', 2)).toBe(false);
			expect(rig.api().give(a, 'treasure_block', 1)).toBe(false);   // resolveGive runs on the host
		});

		it('count, research and aim are per player; an unknown id reads 0, nothing and null', () => {
			const { rig, a, b } = two();
			rig.setCount(a, 'dirt', 5);
			rig.setResearch(a, ['probe_research']);
			expect(rig.api().count(a, 'dirt')).toBe(5);
			expect(rig.api().count(b, 'dirt')).toBe(0);
			expect(rig.api().count(99, 'dirt')).toBe(0);
			expect(rig.api().hasResearch(a, 'probe_research')).toBe(true);
			expect(rig.api().hasResearch(b, 'probe_research')).toBe(false);
			expect(rig.api().hasResearch(99, 'probe_research')).toBe(false);
			expect(rig.api().researchLevel(99)).toBe(0);
			expect(rig.api().aim(99)).toBeNull();
		});

		it('sound.play with `to` is heard by that player only; a sound with no `to` by both; a `to` that is not a whole number is dropped', () => {
			const { rig, a, b } = two();
			rig.api().sound.play('pop', undefined, undefined, undefined, { to: a });
			rig.api().sound.play('pop');
			rig.api().sound.play('pop', undefined, undefined, undefined, { to: 1.5 });
			expect(rig.soundsFor(a)).toHaveLength(2);
			expect(rig.soundsFor(b)).toHaveLength(1);
		});
	});

	describe(`${label}: playerStorage`, () => {
		it('is a separate scope per player, never the world storage; an unknown id reads empty and refuses writes', () => {
			const { rig, a, b } = two();
			expect(rig.api().playerStorage(a).set('director', { v: 1 })).toBe(true);
			expect(rig.api().playerStorage(a).get('director')).toEqual({ v: 1 });
			expect(rig.api().playerStorage(b).get('director')).toBeUndefined();
			expect(rig.api().storage.get('director')).toBeUndefined();
			expect(rig.api().playerStorage(99).set('x', 1)).toBe(false);
			expect(rig.api().playerStorage(99).get('x')).toBeUndefined();
			expect(rig.api().playerStorage(0).set('x', 1)).toBe(false);
			expect(() => rig.api().playerStorage(a).set('bad key', 1)).toThrow(TypeError);
		});

		it('survives a leave: the same player comes back (a new roster id) and reads what he wrote; onLeave can still write his scope', () => {
			const rig = makeRig();
			rig.hooks.onLeave = (p) => { rig.api().playerStorage(p.id).set('flushed', true); };
			const a = rig.addPlayer({ name: 'Noah' });
			rig.api().playerStorage(a).set('director', { v: 1 });
			rig.removePlayer(a, 'exit');
			const again = rig.addPlayer({ name: 'Noah' });
			expect(again).not.toBe(a);
			expect(rig.api().playerStorage(again).get('director')).toEqual({ v: 1 });
			expect(rig.api().playerStorage(again).get('flushed')).toBe(true);
		});

		it('set returns false for a refused scope and stores nothing; other scopes and the world storage still work', () => {
			const { rig, a, b } = two();
			rig.refuseScope('noah');
			expect(rig.api().playerStorage(a).set('x', 1)).toBe(false);
			expect(rig.api().playerStorage(a).get('x')).toBeUndefined();
			expect(rig.api().playerStorage(b).set('x', 1)).toBe(true);
			expect(rig.api().storage.set('x', 1)).toBe(true);
		});
	});

	describe(`${label}: treasure and zones`, () => {
		it('treasure(id) and zones() follow the block: mined back they are gone; across the seam the box has x0 > x1', () => {
			const { rig, a, b } = two();
			rig.loadChunk(31, 16); rig.loadChunk(0, 16);
			rig.placeTreasure(T.x, T.y, T.z, a);
			expect(rig.api().treasure(a)).toMatchObject({ x: T.x, y: T.y, z: T.z });
			expect(rig.api().treasure(b)).toBeNull();
			const z = rig.api().zones().find((q) => q.ownerId === a)!;
			expect(z.ownerKey).toBe('noah');
			expect(z.box[0]).toBeGreaterThan(z.box[3]);                 // x0 > x1: the seam box
			rig.edit(T.x, T.y, T.z, 0, 'mine');                        // the owner digs it up
			expect(rig.api().treasure(a)).toBeNull();
			expect(rig.api().zones().some((q) => q.ownerId === a)).toBe(false);
		});

		it('loseTreasure is by player: not the owner or a cell outside his box gives false and writes nothing; the owner gets true', () => {
			const { rig, a, b } = two();
			rig.loadChunk(31, 16); rig.loadChunk(0, 16);
			rig.placeTreasure(T.x, T.y, T.z, a);
			expect(rig.api().loseTreasure(b, [T])).toBe(false);
			expect(rig.api().loseTreasure(a, [T, { x: 100, y: T.y, z: T.z }])).toBe(false);
			expect(rig.api().block(T.x, T.y, T.z)).toBe(TREASURE);
			expect(rig.api().loseTreasure(a, [T])).toBe(true);
		});

		it("a kingdom outlives its owner's visit: zones() still lists it with ownerId null", () => {
			const { rig, a } = two();
			rig.loadChunk(31, 16); rig.loadChunk(0, 16);
			rig.placeTreasure(T.x, T.y, T.z, a);
			rig.removePlayer(a, 'exit');
			const z = rig.api().zones();
			expect(z).toHaveLength(1);
			expect(z[0]).toMatchObject({ ownerKey: 'noah', ownerId: null });
		});
	});

	describe(`${label}: cleanup`, () => {
		it("a pack switched off: every player's onLeave first (join order), then dispose, then what it drew, then every player's HUD rows and the lines clear", () => {
			const { rig, a, b } = two();
			rig.api().hud.line(a, 'A', { row: 'wave' });
			rig.api().hud.line(b, 'B', { row: 'wave' });
			rig.hooks.onLeave = (p, why) => { rig.log.push(`rules.onLeave:${p.name}:${why}`); };
			rig.hooks.dispose = () => { rig.log.push('rules.dispose'); };
			rig.log.length = 0;
			rig.setPackOn(false);
			expect(rig.log).toEqual([
				'rules.onLeave:Noah:off', 'rules.onLeave:Ben:off', 'rules.dispose',
				'mobs.clear:probe', 'cracks.clear:mod:probe:',
				'hud.clearRows:probe', 'hud.setLine:probe:null', 'hud.setBar:probe:null',
			]);
			expect(rig.hudOf(a).size).toBe(0);
			expect(rig.hudOf(b).size).toBe(0);
		});
	});
}
