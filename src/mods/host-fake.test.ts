// Mod system S6.5 (spec §7.5, §7.6): the fake host runs the shared API suite, and keeps its own promises.
import { describe, it, expect, vi } from 'vitest';
import { createFakeHost, type FakeHost } from './host-fake';
import { runApiSuite, runRosterSuite, SUITE_V2_ROWS, type MultiRig, type RigOpts, type SuiteCap, type SuiteRig } from './api-suite';
import { ACTIVE_PACKS, packByName, packRecipes } from './registry';
import { applyCraft } from '../game/craft-apply';
import { RECIPES } from '../data/recipes.data';
import type { ModApi, ModInstance, PackDef } from './types';
import { BLOCK_BY_NAME } from '../data/blocks.data';

const probe = ACTIVE_PACKS.find((p) => p.name === 'probe')!;

/** A fake host with ONE pack (the probe rows, rules replaced by a delegate the suite controls). */
export function fakeRig(opts: RigOpts = {}): SuiteRig & { fake: FakeHost } {
	const hooks: ModInstance = {};
	let api: ModApi | undefined, inits = 0;
	const instance: ModInstance = {
		tick: (d) => hooks.tick?.(d), onBlockEdit: (e) => hooks.onBlockEdit?.(e), onTracked: (e) => hooks.onTracked?.(e),
		onCraft: (e) => hooks.onCraft?.(e), onJoin: (p) => hooks.onJoin?.(p), onLeave: (p, why) => hooks.onLeave?.(p, why), dispose: () => hooks.dispose?.(),
	};
	const pack: PackDef = { ...probe, ...SUITE_V2_ROWS, name: opts.packName ?? 'probe', rules: () => ({ init: (a) => { api = a; inits++; return instance; } }) };
	const fake = createFakeHost({ packs: [pack], active: opts.on === false ? [] : [pack.name], seed: opts.seed, wraps: opts.wraps, boxCap: opts.boxCap });
	if (!opts.wraps) fake.loadFlat(16, 16);
	return {
		fake,
		caps: ALL_CAPS,
		host: fake,
		core: fake.core,
		api: () => api!,
		height: fake.world.height,
		hooks,
		inits: () => inits,
		edit: (x, y, z, id, kind) => fake.edit(x, y, z, id, kind),
		flow: (x, y, z, id) => fake.flow(x, y, z, id),
		get: (x, y, z) => fake.cell(x, y, z),
		chunks: () => fake.chunkCount(),
		listeners: () => fake.listenerCount(),
		movePlayer: (x, y, z) => { fake.player.x = x; fake.player.y = y; fake.player.z = z; },
		setCount: (item, n) => { fake.player.inventory[item] = n; },
		setResearch: (ids) => { fake.player.research = new Set(ids); },
		setAim: (cell) => { fake.player.aim = cell; },
		guard: (fn) => { fake.world.editGuard = fn; },
		placeTreasure: (x, y, z) => fake.placeTreasure(x, y, z),
		treasureToasts: () => fake.treasureToasts,
		staleTreasure: (x, y, z) => { fake.treasureCell = { x, y, z }; },
		hotbar: () => [...fake.player.hotbar],
		setHotbar: (ids, selected = 0) => { fake.player.hotbar = [...ids]; fake.player.selected = selected; },
		rec: fake.rec,
		liveMobs: fake.liveMobs,
		log: fake.log,
		out: fake.out,
	};
}

/** The fake host holds every capability of the suite: it skips no case. */
const ALL_CAPS: ReadonlySet<SuiteCap> = new Set<SuiteCap>(['inventory', 'aim', 'hotbar', 'soloTreasure', 'guard', 'playerMove']);

runApiSuite('fake host', fakeRig, { expectSkipped: 0 });

// The skipping machinery itself: a rig without `aim` and `guard` skips exactly the cases tagged with them (1 + 2), and the suite counts them.
runApiSuite('fake host without aim and guard', (o) => ({ ...fakeRig(o), caps: new Set<SuiteCap>(['inventory', 'hotbar', 'soloTreasure', 'playerMove']) }), { expectSkipped: 3 });

/** The fake MULTI host over the probe pack, on a planet world (the seam cases need it); the pack starts on. */
export function fakeMultiRig(): MultiRig {
	const hooks: ModInstance = {};
	let api: ModApi | undefined, onInit: ((a: ModApi) => void) | null = null;
	const instance: ModInstance = {
		tick: (d) => hooks.tick?.(d), onJoin: (p) => hooks.onJoin?.(p), onLeave: (p, why) => hooks.onLeave?.(p, why), dispose: () => hooks.dispose?.(),
	};
	const pack: PackDef = { ...probe, ...SUITE_V2_ROWS, rules: () => ({ init: (a) => { api = a; onInit?.(a); return instance; } }) };
	const fake = createFakeHost({ packs: [pack], active: ['probe'], multi: true, wraps: true, seed: 3 });
	return {
		host: fake,
		core: fake.core,
		api: () => api!,
		hooks,
		onInit: (fn) => { onInit = fn; },
		setPackOn: (on) => fake.setPackEnabled('probe', on),
		addPlayer: (o) => fake.addPlayer(o),
		removePlayer: (id, why) => fake.removePlayer(id, why),
		setAway: (id, away) => fake.setAway(id, away),
		movePlayer: (id, x, y, z) => fake.movePlayer(id, x, y, z),
		setCount: (id, item, n) => fake.setCount(id, item, n),
		setResearch: (id, ids) => fake.setResearch(id, ids),
		refuseScope: (scope) => fake.refuseScope(scope),
		hudOf: (id) => fake.hudOf(id),
		toastsOf: (id) => fake.toastsOf(id),
		givenTo: (id) => fake.givenTo(id),
		soundsFor: (id) => fake.soundsFor(id),
		loadChunk: (cx, cz) => fake.loadFlat(cx, cz),
		edit: (x, y, z, id, kind) => fake.edit(x, y, z, id, kind),
		placeTreasure: (x, y, z, playerId) => fake.placeTreasure(x, y, z, playerId),
		rec: fake.rec,
		log: fake.log,
	};
}

runRosterSuite('fake host', fakeMultiRig);

describe('Mod API onCode: a code that no core cheat matched', () => {
	const withRules = (rules: () => { init(api: ModApi): ModInstance }, name = 'probe') => {
		const fake = createFakeHost({ packs: [{ ...probe, name, rules }], active: [name] });
		fake.loadFlat(16, 16);
		return fake;
	};

	it('reaches the pack on with the text as typed, the folded key and the player id; the answer is returned (catches a key that is not folded, or a lost answer)', () => {
		const heard: { playerId: number; text: string; key: string }[] = [];
		const fake = withRules(() => ({ init: () => ({ onCode: (e) => { heard.push(e); return 'Got it!'; } }) }));
		expect(fake.notifyCode(0, 'Small  Wave!')).toBe('Got it!');
		expect(heard).toEqual([{ playerId: 0, text: 'Small  Wave!', key: 'smallwave' }]);
	});

	it('a blank code is never offered; a pack with no hook, a pack that answers nothing and a pack that throws all answer nothing', () => {
		let calls = 0;
		const fake = withRules(() => ({ init: () => ({ onCode: () => { calls++; } }) }));
		expect(fake.notifyCode(0, '  !! ')).toBeUndefined();
		expect(calls).toBe(0);
		expect(fake.notifyCode(0, 'x')).toBeUndefined();   // asked, answers nothing
		expect(calls).toBe(1);
		expect(withRules(() => ({ init: () => ({}) })).notifyCode(0, 'x')).toBeUndefined();
		const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		expect(withRules(() => ({ init: () => ({ onCode: () => { throw new Error('boom'); } }) })).notifyCode(0, 'x')).toBeUndefined();
		err.mockRestore();
	});

	it('no pack on: nothing; a pack switched off no longer hears it', () => {
		let calls = 0;
		const fake = withRules(() => ({ init: () => ({ onCode: () => { calls++; return 'yes'; } }) }));
		expect(fake.notifyCode(0, 'x')).toBe('yes');
		fake.setPackEnabled('probe', false);
		expect(fake.notifyCode(0, 'x')).toBeUndefined();
		expect(calls).toBe(1);
		expect(createFakeHost({ packs: ACTIVE_PACKS }).notifyCode(0, 'x')).toBeUndefined();
	});
});

describe('fake host: its own promises', () => {
	it('loseTreasure writes nothing when the treasure\'s own chunk is not loaded (the loop\'s rule)', () => {
		const fake = createFakeHost({ packs: ACTIVE_PACKS });
		fake.loadFlat(16, 16);
		fake.edit(264, 22, 264, BLOCK_BY_NAME['stone'].id, null);
		fake.treasureCell = { x: 2, y: 30, z: 2 }; // chunk (0,0) is not loaded
		// The suite reaches the port through a pack's API; this case needs a treasure the rigs cannot place (an unloaded chunk), so it asks the port.
		const port = (fake as unknown as { port(): { loseTreasure(p: number, c: { x: number; y: number; z: number }[]): boolean } }).port();
		expect(port.loseTreasure(0, [{ x: 264, y: 22, z: 264 }, { x: 2, y: 30, z: 2 }])).toBe(false);
		expect(fake.cell(264, 22, 264)).toBe(BLOCK_BY_NAME['stone'].id);
		expect(fake.treasureCell).toEqual({ x: 2, y: 30, z: 2 });
	});

	it('a world that never had a pack keeps no mods record', () => {
		const fake = createFakeHost({ packs: ACTIVE_PACKS });
		expect(fake.mods.get()).toBeUndefined();
		fake.step(5);
		expect(fake.mods.get()).toBeUndefined();
	});

	it('switching a pack on records it; off keeps `{ enabled: [], storage }` (not undefined)', () => {
		const fake = createFakeHost({ packs: ACTIVE_PACKS });
		fake.loadFlat(16, 16);
		fake.setPackEnabled('probe', true);
		expect(fake.mods.get()).toEqual({ enabled: ['probe'], storage: {} });
		fake.setPackEnabled('probe', false);
		expect(fake.mods.get()).toEqual({ enabled: [], storage: {} });
	});

	it('the probe pack\'s own rules run on the fake host: researching gives 8 ingredients', () => {
		const fake = createFakeHost({ packs: ACTIVE_PACKS, active: ['probe'] });
		fake.notifyCraft(0, 'probe_research', 'research');
		expect(fake.out.given).toEqual([{ item: 'probe_ingredient', count: 8, hotbar: false }]);
		expect(fake.player.inventory['probe_ingredient']).toBe(8);
	});

	it('a mod write is labelled `mod` for the world\'s own listeners (GameLoop.setCell does the same)', () => {
		const heard: string[] = [];
		const probePack: PackDef = { ...probe, rules: () => ({ init: (a) => { a.setBlock(264, 22, 264, BLOCK_BY_NAME['stone'].id); return {}; } }) };
		const f2 = createFakeHost({ packs: [probePack], active: ['probe'] });
		f2.loadFlat(16, 16);
		f2.world.addEditListener((_x, _y, _z, _o, _n, kind) => heard.push(kind));
		f2.setPackEnabled('probe', false);
		f2.setPackEnabled('probe', true); // init writes now that the chunk is loaded
		expect(heard).toEqual(['mod']);
	});

	it('cells of a chunk never declared loaded read -1, declared ones are flat', () => {
		const fake = createFakeHost({ packs: [] });
		expect(fake.cell(264, 5, 264)).toBe(-1);
		fake.loadFlat(16, 16);
		expect(fake.cell(264, 5, 264)).toBe(BLOCK_BY_NAME['stone'].id);
		expect(fake.cell(264, 20, 264)).toBe(0);
	});
});

describe('fake host: what slice B (the siege simulation) leans on', () => {
	it('the real applyCraft works on fake.player: a research, a gated block, a core pickaxe, and the host sees them', () => {
		// Catches a fake player without `tools` (applyCraft would throw), or one whose research set the API cannot see after a craft.
		const siege = packByName('siege');
		const fake = createFakeHost({ packs: [siege], active: ['siege'] });
		const recipes = [...RECIPES, ...packRecipes([siege])];
		const R = (id: string) => recipes.find((r) => r.id === id)!;
		let dirty = 0;
		const mark = () => { dirty++; };
		expect(fake.player.tools).toEqual({ owned: [0], equipped: 0 });
		fake.player.inventory = { iron_ore: 12, stone: 24, moss_block: 6, oak_log: 8 };
		// A gated recipe is refused until the research is owned.
		expect(applyCraft(fake.player, R('siege_berry_turret'), false, mark)).toEqual({ ok: false });
		const learned = applyCraft(fake.player, R('siege_shooters'), false, mark);
		expect(learned).toMatchObject({ ok: true, kind: 'research', id: 'siege_shooters' });
		fake.notifyCraft(0, 'siege_shooters', 'research');
		expect(fake.player.inventory).toMatchObject({ iron_ore: 4, stone: 0 });
		expect(fake.core.enabledPacks()).toEqual(['siege']);
		const made = applyCraft(fake.player, R('siege_berry_turret'), false, mark);
		expect(made).toMatchObject({ ok: true, kind: 'block' });
		expect(fake.player.hotbar).toContain(BLOCK_BY_NAME['berry_turret'].id);
		expect(fake.player.inventory).toMatchObject({ moss_block: 0, iron_ore: 0 });
		const pick = applyCraft(fake.player, R('wood_pickaxe'), false, mark);
		expect(pick).toEqual({ ok: true, kind: 'pickaxe', tier: 1 });
		expect(fake.player.tools).toEqual({ owned: [0, 1], equipped: 1 });
		expect(dirty).toBe(3);
	});

	it('the mod sees the research the craft added, through the API (the player\'s research set is replaced, not mutated)', () => {
		let api: ModApi | undefined;
		const siege = { ...packByName('siege'), rules: () => ({ init: (a: ModApi) => { api = a; return {}; } }) } as PackDef;
		const fake = createFakeHost({ packs: [siege], active: ['siege'] });
		fake.player.inventory = { iron_ore: 8, stone: 24 };
		expect(api!.hasResearch(0, 'siege_shooters')).toBe(false);
		expect(api!.researchLevel(0)).toBe(0);
		applyCraft(fake.player, packRecipes([siege]).find((r) => r.id === 'siege_shooters')!, false, () => undefined);
		expect(api!.hasResearch(0, 'siege_shooters')).toBe(true);
		expect(api!.researchLevel(0)).toBe(1);
	});

	it('FakeOpts.mods preloads the world\'s mods record: enabled packs start, storage is readable, and a save writes back to it', () => {
		let api: ModApi | undefined;
		const pack: PackDef = { ...probe, rules: () => ({ init: (a) => { api = a; return {}; } }) };
		const fake = createFakeHost({ packs: [pack], active: ['probe'], mods: { enabled: ['probe'], storage: { probe: { director: { v: 1, wave: 4 } } } } });
		expect(api!.storage.get('director')).toEqual({ v: 1, wave: 4 });
		expect(fake.mods.enabled()).toEqual(['probe']);
		expect(api!.storage.set('director', { v: 1, wave: 5 })).toBe(true);
		expect(fake.mods.get()!.storage.probe.director).toEqual({ v: 1, wave: 5 });
		// The record the opts held is not shared (the fake clones it).
		const opts = { enabled: ['probe'], storage: { probe: { a: 1 } } };
		const f2 = createFakeHost({ packs: [pack], mods: opts });
		f2.mods.save('probe', { a: 2 });
		expect(opts.storage.probe.a).toBe(1);
	});

	it('mod time moves only with fake.step: clock.advance does not move api.now()', () => {
		let api: ModApi | undefined;
		const pack: PackDef = { ...probe, rules: () => ({ init: (a) => { api = a; return {}; } }) };
		const fake = createFakeHost({ packs: [pack], active: ['probe'] });
		expect(api!.now()).toBe(0);
		fake.clock.advance(60_000);
		expect(api!.now()).toBe(0);
		fake.step(0.1);
		expect(api!.now()).toBe(100);
		fake.step(0.1);
		expect(api!.now()).toBe(200);
		fake.step(0.05);
		expect(api!.now()).toBe(200);   // half a tick: not yet
		fake.step(1);
		expect(api!.now()).toBe(700);   // five ticks at most per call
	});
});
