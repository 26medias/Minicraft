// Mod API v3 (spec C section 6): what is specific to the fake multi host. The host-independent roster cases are in `runRosterSuite`
// (api-suite.ts), which host-fake.test.ts runs on this host; here is what only the fake promises (its store, its test helpers).
import { describe, it, expect } from 'vitest';
import { createFakeHost } from './host-fake';
import { fixturePack } from './pack-fixture';
import type { ModApi } from './types';

function rig() {
	let api!: ModApi;
	const pack = fixturePack({ rules: () => ({ init: (a) => { api = a; return {}; } }) });
	const fake = createFakeHost({ packs: [pack], active: ['fix'], multi: true, wraps: true, seed: 3 });
	return { fake, api: () => api };
}

describe('the fake multi host', () => {
	it('playerStorage lands in the store as one scope per player key, and survives the leave', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' });
		api().playerStorage(a).set('director', { v: 1 });
		fake.removePlayer(a, 'exit');
		expect(fake.mods.get()?.scopes?.['fix']?.['noah']).toEqual({ director: { v: 1 } });
		expect(fake.mods.get()?.storage ?? {}).toEqual({});
	});

	it('a solo host never writes scopes: a solo save keeps exactly its keys (the save golden)', () => {
		const pack = fixturePack({ rules: () => ({ init: (a) => { a.storage.set('director', { v: 1 }); a.playerStorage(0).set('ammo', { n: 2 }); return {}; } }) });
		const solo = createFakeHost({ packs: [pack], active: ['fix'] });
		solo.step(0.1);
		expect(JSON.stringify(solo.mods.get())).toBe('{"enabled":[],"storage":{"fix":{"director":{"v":1},"ammo":{"n":2}}}}');
		expect(solo.mods.get()).not.toHaveProperty('scopes');
	});

	it('addPlayer needs a multi host; ids start at 1 and the colour follows the join order, wrapping after four', () => {
		const solo = createFakeHost({ packs: [fixturePack()] });
		expect(() => solo.addPlayer({ name: 'Noah' })).toThrow(/multi/);
		const { fake, api } = rig();
		const ids = ['A', 'B', 'C', 'D', 'E'].map((name) => fake.addPlayer({ name }));
		expect(ids).toEqual([1, 2, 3, 4, 5]);
		const colours = api().players().map((p) => p.color);
		expect(colours).toEqual(['#ff8a00', '#3a5bff', '#ff2fd0', '#00e5ff', '#ff8a00']);
	});

	it('a player who leaves has his merge toasts cleared; setAway reaches the host roster', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		fake.setAway(a, true);
		expect(fake.core.roster().map((p) => p.away === true)).toEqual([true, false]);
		fake.removePlayer(a, 'exit');
		expect(fake.clearedPlayerToasts).toEqual([{ mod: 'fix', playerId: a }]);
		expect(fake.core.roster().map((p) => p.id)).toEqual([b]);
		void api;
	});

	it('the main HUD row of a player does not reach the one-line HUD of the mod (that line has no player)', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' });
		api().hud.line(a, 'Wave 1');
		api().hud.bar(a, 0.5);
		expect(fake.hudOf(a).get('fix:main')).toMatchObject({ text: 'Wave 1', bar: 0.5 });
		expect(fake.out.lines.get('fix') ?? null).toBeNull();
		expect(fake.out.bars.get('fix') ?? null).toBeNull();
	});

	it('zonesNow and kingdomGone: the server says the kingdom is gone while the block still stands', () => {
		const { fake } = rig();
		const a = fake.addPlayer({ name: 'Noah' });
		fake.loadFlat(31, 16); fake.loadFlat(0, 16);
		fake.placeTreasure(506, 22, 260, a);
		expect(fake.zonesNow.map((z) => z.ownerKey)).toEqual(['noah']);
		fake.kingdomGone('noah');
		expect(fake.zonesNow).toEqual([]);
	});

	it('a solid block cannot be set inside ANY roster player', () => {
		const { fake, api } = rig();
		fake.loadFlat(16, 16);
		fake.addPlayer({ name: 'Noah', x: 260.5, z: 260.5 });
		const b = fake.addPlayer({ name: 'Ben', x: 270.5, z: 270.5 });
		void b;
		expect(api().setBlock(270, 20, 270, api().idOf('stone'))).toBe(false);
		expect(api().setBlock(265, 20, 265, api().idOf('stone'))).toBe(true);
	});
});
