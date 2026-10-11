// Mod API v3 (spec C section 6): the roster on the fake multi host. C0b.3 moves the host-independent cases into `runRosterSuite`.
import { describe, it, expect } from 'vitest';
import { createFakeHost } from './host-fake';
import { fixturePack } from './pack-fixture';
import type { ModApi, ModInstance } from './types';

function rig() {
	const hooks: ModInstance = {};
	let api!: ModApi;
	const pack = fixturePack({
		sounds: [{ name: 'pop', segments: [{ wave: 'sine', f0: 200, dur: 0.1, gain: 0.2 }] }],
		rules: () => ({ init: (a) => { api = a; return { tick: () => hooks.tick?.(100), onJoin: (p) => hooks.onJoin?.(p), onLeave: (p, w) => hooks.onLeave?.(p, w) }; } }),
	});
	const fake = createFakeHost({ packs: [pack], active: ['fix'], multi: true, wraps: true, seed: 3 });
	return { fake, hooks, api: () => api };
}

describe('roster on the fake multi host', () => {
	it('players() lists the roster, each with a distinct palette colour, and me() is the host itself', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		const ps = api().players();
		expect(ps.map((p) => p.id)).toEqual([a, b]);
		expect(new Set(ps.map((p) => p.color)).size).toBe(2);
		expect(api().me()).toMatchObject({ id: 0, key: '' });
	});
	it("A's HUD line never reaches B", () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		api().hud.line(a, 'Wave 1', { row: 'wave' });
		expect(fake.hudOf(a).get('fix:wave')?.text).toBe('Wave 1');
		expect(fake.hudOf(b).size).toBe(0);
	});
	it('give goes to one inventory; an unknown id is refused', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' });
		expect(api().give(a, 'dirt', 2)).toBe(true);
		expect(fake.givenTo(a)).toEqual([{ item: 'dirt', count: 2, hotbar: false }]);
		expect(api().give(99, 'dirt', 2)).toBe(false);
	});
	it('playerStorage is a separate scope per player and survives a leave', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		api().playerStorage(a).set('director', { v: 1 });
		expect(api().playerStorage(b).get('director')).toBeUndefined();
		expect(api().playerStorage(99).set('x', 1)).toBe(false);
		fake.removePlayer(a, 'exit');
		expect(fake.mods.get()?.scopes?.['fix']?.['noah']).toEqual({ director: { v: 1 } });
	});
	it('storage.set returns false for a refused scope and stores nothing', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' });
		fake.refuseScope('noah');
		expect(api().playerStorage(a).set('x', 1)).toBe(false);
		expect(api().playerStorage(a).get('x')).toBeUndefined();
	});
	it('a solo host never writes scopes: a solo save keeps exactly its keys (the save golden)', () => {
		const pack = fixturePack({ rules: () => ({ init: (a) => { a.storage.set('director', { v: 1 }); a.playerStorage(0).set('ammo', { n: 2 }); return {}; } }) });
		const solo = createFakeHost({ packs: [pack], active: ['fix'] });
		solo.step(0.1);
		expect(JSON.stringify(solo.mods.get())).toBe('{"enabled":[],"storage":{"fix":{"director":{"v":1},"ammo":{"n":2}}}}');
		expect(solo.mods.get()).not.toHaveProperty('scopes');
	});
	it('onJoin and onLeave run once per player, with the reason, and stop() leaves every roster player', () => {
		const { fake, hooks } = rig();
		const log: string[] = [];
		hooks.onJoin = (p) => log.push(`join:${p.name}`);
		hooks.onLeave = (p, why) => log.push(`leave:${p.name}:${why}`);
		const a = fake.addPlayer({ name: 'Noah' });
		fake.addPlayer({ name: 'Ben' });
		fake.removePlayer(a, 'off');
		fake.dispose();                                   // the host stops: every player still on the roster leaves with 'exit'
		expect(log).toEqual(['join:Noah', 'join:Ben', 'leave:Noah:off', 'leave:Ben:exit']);
	});
	it('the roster joins before init: an init-time HUD line of a player already on the roster reaches him', () => {
		const pack = fixturePack({ rules: () => ({ init: (a) => { for (const p of a.players()) a.hud.line(p.id, 'hello', { row: 'main' }); return {}; } }) });
		const fake = createFakeHost({ packs: [pack], multi: true });
		const a = fake.addPlayer({ name: 'Noah' });            // pack not started yet
		fake.setPackEnabled('fix', true);                       // init runs with a on the roster
		expect(fake.hudOf(a).get('fix:main')?.text).toBe('hello');
	});
	it('treasure(id) and zones() follow the block: mined back, they are gone; across the seam the box has x0 > x1', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		fake.loadFlat(31, 16); fake.loadFlat(0, 16);
		fake.placeTreasure(506, 22, 260, a);
		expect(api().treasure(a)).toMatchObject({ x: 506 });
		expect(api().treasure(b)).toBeNull();
		const z = api().zones().find((q) => q.ownerId === a)!;
		expect(z.box[0]).toBeGreaterThan(z.box[3]);
		fake.edit(506, 22, 260, 0, 'mine');                    // the owner digs it up
		expect(api().treasure(a)).toBeNull();
		expect(api().zones().some((q) => q.ownerId === a)).toBe(false);
		fake.placeTreasure(506, 22, 260, a);
		expect(api().loseTreasure(b, [{ x: 506, y: 22, z: 260 }])).toBe(false);
		expect(api().loseTreasure(a, [{ x: 506, y: 22, z: 260 }])).toBe(true);
	});
	it('away shows in players(), and a sound with `to` is recorded for that player only', () => {
		const { fake, api } = rig();
		const a = fake.addPlayer({ name: 'Noah' }), b = fake.addPlayer({ name: 'Ben' });
		fake.setAway(a, true);
		expect(api().players().find((p) => p.id === a)?.away).toBe(true);
		api().sound.play('pop', undefined, undefined, undefined, { to: a });
		expect(fake.soundsFor(a)).toHaveLength(1);
		expect(fake.soundsFor(b)).toHaveLength(0);
	});
});
