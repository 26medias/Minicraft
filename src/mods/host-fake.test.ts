// Mod system S6.5 (spec §7.5, §7.6): the fake host runs the shared API suite, and keeps its own promises.
import { describe, it, expect } from 'vitest';
import { createFakeHost, type FakeHost } from './host-fake';
import { runApiSuite, type RigOpts, type SuiteRig } from './api-suite';
import { ACTIVE_PACKS } from './registry';
import type { ModApi, ModInstance, PackDef } from './types';
import { BLOCK_BY_NAME } from '../data/blocks.data';

const probe = ACTIVE_PACKS.find((p) => p.name === 'probe')!;

/** A fake host with ONE pack (the probe rows, rules replaced by a delegate the suite controls). */
export function fakeRig(opts: RigOpts = {}): SuiteRig & { fake: FakeHost } {
	const hooks: ModInstance = {};
	let api: ModApi | undefined, inits = 0;
	const instance: ModInstance = {
		tick: (d) => hooks.tick?.(d), onBlockEdit: (e) => hooks.onBlockEdit?.(e), onTracked: (e) => hooks.onTracked?.(e),
		onCraft: (e) => hooks.onCraft?.(e), onJoin: (p) => hooks.onJoin?.(p), onLeave: (p) => hooks.onLeave?.(p), dispose: () => hooks.dispose?.(),
	};
	const pack: PackDef = { ...probe, name: opts.packName ?? 'probe', rules: () => ({ init: (a) => { api = a; inits++; return instance; } }) };
	const fake = createFakeHost({ packs: [pack], active: opts.on === false ? [] : [pack.name], seed: opts.seed, wraps: opts.wraps });
	if (!opts.wraps) fake.loadFlat(16, 16);
	return {
		fake,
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
		out: fake.out,
	};
}

runApiSuite('fake host', fakeRig);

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
