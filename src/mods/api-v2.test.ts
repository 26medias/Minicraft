// Mod API v2 (spec B §4), slice B0: the verbs over the recording ports of the fake host. The browser host fills the ports in B2h
// (its cases join the shared suite then); here is what the API itself decides: argument checks, canonical x, pack-scoped names and keys,
// the harmless default when a port is absent, and the HUD rows through the host core.
import { describe, it, expect } from 'vitest';
import { createModApi, type ApiCtx, type ApiPort } from './api';
import { createFakeHost, type FakeHost } from './host-fake';
import { fixturePack } from './pack-fixture';
import type { MobModelDef, ModApi, PackDef } from './types';

const humanoid: MobModelDef = {
	name: 'zed', scale: 1,
	boxes: [
		{ role: 'body', size: [8, 12, 4], pos: [0, 12, 0], color: 0x40a040 },
		{ role: 'head', size: [8, 8, 8], pos: [0, 24, 0], color: 0x60c060 },
		{ role: 'legL', size: [4, 12, 4], pos: [-2, 0, 0], color: 0x205020 },
		{ role: 'legR', size: [4, 12, 4], pos: [2, 0, 0], color: 0x205020 },
	],
};
const beam: MobModelDef = { name: 'gate', scale: 1, fog: false, boxes: [{ role: 'static', size: [2, 384, 2], pos: [0, 0, 0], color: 0x9040d0 }] };

/** A fake host with one pack that has the v2 rows; `api()` is the API its rules received. */
function rig(opts: { wraps?: boolean; boxCap?: number; over?: Partial<PackDef> } = {}) {
	let api: ModApi | undefined;
	const pack = fixturePack({
		mobModels: [humanoid, beam],
		projectiles: [{ name: 'pebble', size: 0.12, color: 0x888888 }],
		sounds: [{ name: 'pop', segments: [{ wave: 'noise', f0: 400, dur: 0.1, gain: 0.5 }] }],
		rules: () => ({ init: (a) => { api = a; return {}; } }),
		...opts.over,
	});
	const fake = createFakeHost({ packs: [pack], active: [pack.name], wraps: opts.wraps, boxCap: opts.boxCap });
	if (!opts.wraps) fake.loadFlat(16, 16);
	return { fake, api: () => api!, pack };
}

describe('Mod API v3: players() adds the away flag from the port', () => {
	it('a player the port says is away shows away: true; the others have no `away` key', () => {
		const port: ApiPort = {
			height: 64, canonX: (x) => x, dx: (a, b) => b - a, read: () => 0, isLoaded: () => true, surfaceY: () => 5,
			setCell: () => true, setCells: () => 0, aim: () => null, me: () => ({ id: 0, key: '', name: 'host', x: 0, y: 0, z: 0 }),
			players: () => [{ id: 1, key: 'a', name: 'A', x: 0, y: 0, z: 0 }, { id: 2, key: 'b', name: 'B', x: 0, y: 0, z: 0 }],
			count: () => 0, research: () => new Set(), give: () => true, away: (id) => id === 2, zones: () => [], treasure: () => null, loseTreasure: () => false,
		};
		const api = createModApi(port, {
			pack: fixturePack(), isPackOn: () => true, tracked: () => [], now: () => 0, random: () => 0.5,
			hud: { line: () => undefined, bar: () => undefined, toast: () => undefined },
			storage: { get: () => undefined, set: () => true, keys: () => [], bytes: () => 0 },
			playerStorage: () => ({ get: () => undefined, set: () => true, keys: () => [], bytes: () => 0 }),
		});
		const ps = api.players();
		expect(ps[0]).not.toHaveProperty('away');
		expect(ps[1].away).toBe(true);
		expect(api.me().name).toBe('fix');                       // the host itself (key ''): named after the pack
	});
});

describe('Mod API v3 hints: mobs.spawn tint and sound.play to', () => {
	it('a good tint is kept on the call and on the live mob; a bad tint is dropped and the mob still spawns', () => {
		const { fake, api } = rig();
		const a = api().mobs.spawn('zed', 260.5, 21, 260.5, { tint: '#ff8a00' });
		const b = api().mobs.spawn('zed', 262.5, 21, 260.5, { tint: 'orange' });
		const c = api().mobs.spawn('zed', 264.5, 21, 260.5);
		expect([a, b, c]).toEqual([0, 1, 2]);
		expect(fake.rec.mobs.map((m) => (m.op === 'spawn' ? m.tint : 'x'))).toEqual(['#ff8a00', undefined, undefined]);
		expect(fake.rec.mobs[1]).not.toHaveProperty('tint');
		expect([...fake.liveMobs.values()].map((m) => m.tint)).toEqual(['#ff8a00', null, null]);
	});

	it('`to` limits a sound to one player; a `to` that is not a whole number drops the call; no `to` is for everybody', () => {
		const { fake, api } = rig();
		api().sound.play('pop', undefined, undefined, undefined, { to: 3 });
		api().sound.play('pop', undefined, undefined, undefined, { to: 1.5 });
		api().sound.play('pop');
		expect(fake.rec.sounds).toEqual([
			{ pack: 'fix', name: 'pop', at: null, to: 3 },
			{ pack: 'fix', name: 'pop', at: null },
		]);
		expect(fake.soundsFor(3)).toHaveLength(2);
		expect(fake.soundsFor(4)).toHaveLength(1);
	});
});

describe('api.mobs over the fake host', () => {
	it('spawn returns a fresh id, records the pose, and move/hurt/remove act on that mob', () => {
		const { fake, api } = rig();
		const a = api().mobs.spawn('zed', 260.5, 21, 260.5, { yaw: 1.5 });
		const b = api().mobs.spawn('zed', 262.5, 21, 260.5);
		expect([a, b]).toEqual([0, 1]);
		api().mobs.move(a, 261, 21, 260.5, 3);
		api().mobs.hurt(a);
		api().mobs.remove(b, 'silent');
		expect(fake.rec.mobs).toEqual([
			{ op: 'spawn', id: 0, pack: 'fix', model: 'zed', x: 260.5, y: 21, z: 260.5, yaw: 1.5 },
			{ op: 'spawn', id: 1, pack: 'fix', model: 'zed', x: 262.5, y: 21, z: 260.5, yaw: 0 },
			{ op: 'move', id: 0, x: 261, y: 21, z: 260.5, yaw: 3 },
			{ op: 'hurt', id: 0 },
			{ op: 'remove', id: 1, how: 'silent' },
		]);
		expect([...fake.liveMobs.keys()]).toEqual([0]);
		expect(fake.liveMobs.get(0)).toMatchObject({ x: 261, yaw: 3, hurts: 1 });
	});

	it('an unknown model, a non-finite position and a bad `how` are handled: -1, nothing recorded, and "puff" for any other how', () => {
		const { fake, api } = rig();
		expect(api().mobs.spawn('nope', 1, 2, 3)).toBe(-1);
		expect(api().mobs.spawn('zed', NaN, 2, 3)).toBe(-1);
		expect(api().mobs.spawn('zed', 1, Infinity, 3)).toBe(-1);
		expect(fake.rec.mobs).toEqual([]);
		const id = api().mobs.spawn('zed', 260, 21, 260);
		api().mobs.move(id, 1, NaN, 1, 0); // refused
		api().mobs.remove(id, 'bang' as 'puff');
		expect(fake.rec.mobs.map((c) => c.op)).toEqual(['spawn', 'remove']);
		expect(fake.rec.mobs[1]).toMatchObject({ how: 'puff' });
	});

	it('spawn canonicalises x on a planet world (a mob at x=-3 is at x=WORLD-3), and move does too', () => {
		const { fake, api } = rig({ wraps: true });
		const wrap = fake.world.canonX(-3);
		expect(wrap).toBeGreaterThan(400);
		const id = api().mobs.spawn('zed', -3, 70, 5);
		api().mobs.move(id, -2.5, 70, 5, 0);
		expect(fake.liveMobs.get(id)).toMatchObject({ x: wrap + 0.5 });
		expect(fake.rec.mobs[0]).toMatchObject({ op: 'spawn', x: wrap });
	});

	it('clear removes every mob; spawn is -1 past the box cap and works again after a remove', () => {
		// The cap is in boxes (spec ruling B8): the humanoid has 4, the beam 1. A cap of 9 holds two humanoids and a beam.
		const { fake, api } = rig({ boxCap: 9 });
		const a = api().mobs.spawn('zed', 260, 21, 260), b = api().mobs.spawn('zed', 261, 21, 260), g = api().mobs.spawn('gate', 262, 21, 260);
		expect([a, b, g]).toEqual([0, 1, 2]);
		expect(api().mobs.spawn('zed', 263, 21, 260)).toBe(-1);
		expect(api().mobs.spawn('gate', 263, 21, 260)).toBe(-1);
		api().mobs.remove(a, 'puff');
		expect(api().mobs.spawn('zed', 263, 21, 260)).toBe(3);
		api().mobs.clear();
		expect(fake.liveMobs.size).toBe(0);
		expect(fake.rec.mobs.at(-1)).toEqual({ op: 'clear', pack: 'fix' });
		expect(api().mobs.spawn('zed', 263, 21, 260)).toBe(4);
	});

	it('a model of another pack is not spawnable', () => {
		const { api } = rig({ over: { mobModels: [humanoid] } });
		expect(api().mobs.spawn('gate', 260, 21, 260)).toBe(-1);
	});
});

describe('api.fx, api.sound, api.markers over the fake host', () => {
	it('fx.shot records the look and speed, and drops a look this pack does not have', () => {
		const { fake, api } = rig();
		api().fx.shot({ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }, { speed: 18, look: 'pebble' });
		api().fx.shot({ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }, { speed: 18, look: 'pebble', arc: 4 });
		api().fx.shot({ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }, { speed: 18, look: 'cannonball' });
		api().fx.shot({ x: 1, y: 2, z: 3 }, { x: 4, y: NaN, z: 6 }, { speed: 18, look: 'pebble' });
		expect(fake.rec.fx).toEqual([
			{ op: 'shot', pack: 'fix', from: { x: 1, y: 2, z: 3 }, to: { x: 4, y: 5, z: 6 }, speed: 18, look: 'pebble' },
			{ op: 'shot', pack: 'fix', from: { x: 1, y: 2, z: 3 }, to: { x: 4, y: 5, z: 6 }, speed: 18, look: 'pebble', arc: 4 },
		]);
	});

	it('fx.puff and fx.blast pass their options and canonicalise x; a bad position is dropped', () => {
		const { fake, api } = rig({ wraps: true });
		api().fx.puff(-1, 70, 5, { color: 0xff0000, n: 6 });
		api().fx.puff(5, 70, 5);
		api().fx.blast(5, 70, 5, { radius: 3 });
		api().fx.blast(5, 70, 5);
		api().fx.blast(NaN, 70, 5);
		expect(fake.rec.fx).toEqual([
			{ op: 'puff', x: fake.world.canonX(-1), y: 70, z: 5, color: 0xff0000, n: 6 },
			{ op: 'puff', x: 5, y: 70, z: 5 },
			{ op: 'blast', x: 5, y: 70, z: 5, radius: 3 },
			{ op: 'blast', x: 5, y: 70, z: 5 },
		]);
	});

	it('fx.cracks keys the overlay under mod:<pack>:<key>, clamps the stage to 0..9, canonicalises cells and clears with null', () => {
		const { fake, api } = rig({ wraps: true });
		api().fx.cracks('treasure', [{ x: -1, y: 70, z: 5 }], 14);
		api().fx.cracks('treasure', [{ x: 3, y: 70, z: 5 }], -2);
		api().fx.cracks('treasure', null, 0);
		api().fx.cracks('bad key!', null, 0);
		expect(fake.rec.fx).toEqual([
			{ op: 'cracks', key: 'mod:fix:treasure', cells: [{ x: fake.world.canonX(-1), y: 70, z: 5 }], stage: 9 },
			{ op: 'cracks', key: 'mod:fix:treasure', cells: [{ x: 3, y: 70, z: 5 }], stage: 0 },
			{ op: 'cracks', key: 'mod:fix:treasure', cells: null, stage: 0 },
		]);
	});

	it('sound.play plays a row of this pack or tnt; a positional call carries a canonical position and a clamped gain', () => {
		const { fake, api } = rig({ wraps: true });
		api().sound.play('pop');
		api().sound.play('pop', -1, 70, 5, { gain: 7 });
		api().sound.play('tnt', 5, 70, 5, { gain: 0.25 });
		api().sound.play('mystery', 5, 70, 5);
		api().sound.play('pop', 5, NaN, 5); // a half position is dropped (final review 1)
		expect(fake.rec.sounds).toEqual([
			{ pack: 'fix', name: 'pop', at: null },
			{ pack: 'fix', name: 'pop', at: { x: fake.world.canonX(-1), y: 70, z: 5 }, gain: 1 },
			{ pack: 'fix', name: 'tnt', at: { x: 5, y: 70, z: 5 }, gain: 0.25 },
		]);
	});

	it('markers.set keys the marker under <pack>:<key>, cuts the label, falls back to white for a bad colour, and removes with null', () => {
		const { fake, api } = rig({ wraps: true });
		api().markers.set('gate0', { x: -1, z: 5, label: 'Gate', color: '#9040d0' });
		api().markers.set('gate1', { x: 7, z: 5, label: 'A very long label that goes on and on', color: 'purple' });
		api().markers.set('bad key', { x: 7, z: 5, label: 'x', color: '#000000' });
		api().markers.set('gate2', { x: NaN, z: 5, label: 'x', color: '#000000' });
		expect([...fake.rec.markers.keys()]).toEqual(['fix:gate0', 'fix:gate1']);
		expect(fake.rec.markers.get('fix:gate0')).toEqual({ x: fake.world.canonX(-1), z: 5, label: 'Gate', color: '#9040d0' });
		expect(fake.rec.markers.get('fix:gate1')).toEqual({ x: 7, z: 5, label: 'A very long label that g', color: '#ffffff' });
		api().markers.set('gate0', null);
		expect([...fake.rec.markers.keys()]).toEqual(['fix:gate1']);
	});
});

describe('api.hud rows', () => {
	it('the main row is the v1 line and bar; another row is its own line and bar with colour and big', () => {
		const { fake, api } = rig();
		api().hud.line(0, 'Hello');
		api().hud.bar(0, 0.5);
		api().hud.line(0, 'A wave is coming!', { row: 'wave', big: true, color: '#ff4040' });
		api().hud.bar(0, 2, { row: 'attack', color: '#ff0000' });
		expect(fake.out.lines.get('fix')).toBe('Hello');   // v1 consumers still see the main row
		expect(fake.out.bars.get('fix')).toBe(0.5);
		expect([...fake.rec.hud.entries()]).toEqual([
			['fix:main', { text: 'Hello', bar: 0.5 }],
			['fix:wave', { text: 'A wave is coming!', bar: null, color: '#ff4040', big: true }],
			['fix:attack', { text: null, bar: 1, barColor: '#ff0000' }],
		]);
		expect(fake.out.lines.has('wave')).toBe(false);
	});

	it('a row with no text and no bar is removed; a bad row key or colour reads as the main row / no colour', () => {
		const { fake, api } = rig();
		api().hud.line(0, 'x', { row: 'wave' });
		api().hud.bar(0, 0.2, { row: 'wave' });
		api().hud.line(0, null, { row: 'wave' });
		expect(fake.rec.hud.get('fix:wave')).toEqual({ text: null, bar: 0.2 });
		api().hud.bar(0, null, { row: 'wave' });
		expect(fake.rec.hud.has('fix:wave')).toBe(false);
		api().hud.line(0, 'y', { row: 'bad row!', color: 'red' });
		expect(fake.rec.hud.get('fix:main')).toEqual({ text: 'y', bar: null });
	});

	it('switching the pack off clears every row (and the main line), so nothing stays frozen on screen', () => {
		const { fake, api } = rig();
		api().hud.line(0, 'Hello');
		api().hud.line(0, 'Wave 3', { row: 'wave' });
		api().hud.bar(0, 0.5, { row: 'attack' });
		expect(fake.rec.hud.size).toBe(3);
		fake.setPackEnabled('fix', false);
		expect(fake.rec.hud.size).toBe(0);
		expect(fake.out.lines.get('fix')).toBeNull();
	});

	it('a plain call clears the colour and the big flag of the row (a row is what the last call said)', () => {
		const { fake, api } = rig();
		api().hud.line(0, 'A wave is coming!', { row: 'wave', big: true, color: '#ff4040' });
		api().hud.line(0, 'Wave 1: 3 left', { row: 'wave' });
		expect(fake.rec.hud.get('fix:wave')).toEqual({ text: 'Wave 1: 3 left', bar: null });
		api().hud.bar(0, 0.5, { row: 'wave', color: '#00ff00' });
		api().hud.bar(0, 0.4, { row: 'wave' });
		expect(fake.rec.hud.get('fix:wave')).toEqual({ text: 'Wave 1: 3 left', bar: 0.4 });
	});

	it('switching one pack off clears its rows only: a pack whose name starts with the same letters keeps its own', () => {
		// Catches clearRows matching a name prefix: pack "fix" would wipe the rows of pack "fixer".
		const apis: Record<string, ModApi> = {};
		const mk = (name: string) => fixturePack({ name, rules: () => ({ init: (a) => { apis[name] = a; return {}; } }) });
		const fake = createFakeHost({ packs: [mk('fix'), mk('fixer')], active: ['fix', 'fixer'] });
		apis.fix.hud.line(0, 'a', { row: 'wave' });
		apis.fixer.hud.line(0, 'b', { row: 'wave' });
		fake.setPackEnabled('fix', false);
		expect([...fake.rec.hud.keys()]).toEqual(['fixer:wave']);
	});

	it('a stopped pack (init threw five hooks in a row) loses its rows too', () => {
		let api: ModApi | undefined, n = 0;
		const pack = fixturePack({ rules: () => ({ init: (a) => { api = a; return { tick: () => { n++; throw new Error('boom'); } }; } }) });
		const fake = createFakeHost({ packs: [pack], active: ['fix'] });
		fake.loadFlat(16, 16);
		api!.hud.line(0, 'Wave 3', { row: 'wave' });
		for (let i = 0; i < 5; i++) fake.step(0.1);
		expect(n).toBe(5);
		expect(fake.rec.hud.has('fix:wave')).toBe(false);
		expect(fake.out.lines.get('fix')).toMatch(/stopped/);
	});
});

describe('api.loseTreasure with a note', () => {
	it('passes the note (the whole toast is cut at 120 characters) to the port; no note, no extra argument', () => {
		const { fake, api } = rig();
		fake.placeTreasure(264, 22, 264);
		expect(api().loseTreasure(0, [{ x: 264, y: 22, z: 264 }], { note: 'Next time it can break blocks near it.' })).toBe(true);
		expect(fake.treasureToasts.at(-1)).toBe('Your treasure fell! It is on your bar. Put it down again. Next time it can break blocks near it.');
		fake.placeTreasure(264, 22, 264);
		api().loseTreasure(0, [{ x: 264, y: 22, z: 264 }], { note: 'x'.repeat(300) });
		// The note is cut at 120, and so is the whole toast (the toast limit): the 57-character base leaves 62 for the note.
		expect(fake.treasureToasts.at(-1)).toBe(`Your treasure fell! It is on your bar. Put it down again. ${'x'.repeat(62)}`);
		fake.placeTreasure(264, 22, 264);
		api().loseTreasure(0, [{ x: 264, y: 22, z: 264 }]);
		expect(fake.treasureToasts.at(-1)).toBe('Your treasure fell! It is on your bar. Put it down again.');
		fake.placeTreasure(264, 22, 264);
		api().loseTreasure(0, [{ x: 264, y: 22, z: 264 }], { note: '' });
		expect(fake.treasureToasts.at(-1)).toBe('Your treasure fell! It is on your bar. Put it down again.');
	});

	it('another player id is still refused', () => {
		const { fake, api } = rig();
		fake.placeTreasure(264, 22, 264);
		expect(api().loseTreasure(1, [{ x: 264, y: 22, z: 264 }], { note: 'x' })).toBe(false);
	});
});

describe('a host without the v2 ports answers the harmless defaults', () => {
	/** The v1 port only: what the browser host builds today (main.ts fills the v2 ports in B2h). */
	const v1Port = (): ApiPort => ({
		height: 64, canonX: (x) => x, dx: (a, b) => b - a, read: () => 0, isLoaded: () => true, surfaceY: () => 5,
		setCell: () => true, setCells: () => 0, aim: () => null, me: () => ({ id: 0, key: 'N', name: 'N', x: 1, y: 2, z: 3 }), players: () => [], count: () => 0,
		research: () => new Set(), give: () => true, away: () => false, zones: () => [], treasure: () => null, loseTreasure: () => false,
	});
	const ctx = (): ApiCtx => ({
		pack: fixturePack({ mobModels: [humanoid], projectiles: [{ name: 'pebble', size: 0.1, color: 1 }], sounds: [{ name: 'pop', segments: [{ wave: 'sine', f0: 200, dur: 0.1, gain: 0.2 }] }] }),
		isPackOn: () => true, tracked: () => [], now: () => 0, random: () => 0.5,
		hud: { line: () => undefined, bar: () => undefined, toast: () => undefined },
		storage: { get: () => undefined, set: () => true, keys: () => [], bytes: () => 0 },
		playerStorage: () => ({ get: () => undefined, set: () => true, keys: () => [], bytes: () => 0 }),
	});

	it('spawn gives -1 and every other verb does nothing and throws nothing', () => {
		const api = createModApi(v1Port(), ctx());
		expect(api.mobs.spawn('zed', 1, 2, 3)).toBe(-1);
		expect(() => {
			api.mobs.move(0, 1, 2, 3, 0); api.mobs.hurt(0); api.mobs.remove(0, 'puff'); api.mobs.clear();
			api.fx.shot({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, { speed: 1, look: 'pebble' }); api.fx.puff(0, 0, 0); api.fx.blast(0, 0, 0); api.fx.cracks('k', null, 0);
			api.sound.play('pop', 1, 2, 3); api.markers.set('m', { x: 0, z: 0, label: 'l', color: '#ffffff' });
		}).not.toThrow();
		expect(api.loseTreasure(0, [])).toBe(false);
	});
});

describe('the reader the navigator takes', () => {
	it('reads like a mod: floors, canonical x, -1 for an unloaded cell, solid and liquid facts', () => {
		const fake: FakeHost = createFakeHost({ packs: [] });
		fake.loadFlat(16, 16);
		const r = fake.reader();
		expect(Object.keys(r).sort()).toEqual(['block', 'blockInfo', 'canonX', 'dx', 'height', 'isSolid']);
		expect(r.block(260.9, 19.5, 260.2)).toBe(r.block(260, 19, 260));
		expect(r.isSolid(260, 5, 260)).toBe(true);
		expect(r.isSolid(260, 25, 260)).toBe(false);
		expect(r.block(0, 5, 0)).toBe(-1);       // chunk (0,0) was never declared
		expect(r.isSolid(0, 5, 0)).toBe(false);
		expect(r.blockInfo(r.block(260, 5, 260))).toMatchObject({ name: 'stone', solid: true, liquid: 'none' });
		expect(r.blockInfo(-5)).toEqual({ name: '', hardness: 0, solid: false, liquid: 'none', transparent: false });
		expect(r.height).toBe(fake.world.height);
	});

	it('sees an edit at once (it reads the live world), and wraps x on a planet world', () => {
		const fake = createFakeHost({ packs: [], wraps: true });
		const r = fake.reader();
		expect(r.block(-1, 5, 5)).toBe(-1);
		expect(r.canonX(-1)).toBe(fake.world.canonX(-1));
		expect(r.dx(500, 10)).toBe(22);     // the short way round the seam of a 512-wide world
		expect(r.dx(10, 500)).toBe(-22);
		fake.loadFlat(0, 0);
		expect(r.isSolid(3, 5, 3)).toBe(true);
		fake.edit(3, 5, 3, 0, null);
		expect(r.isSolid(3, 5, 3)).toBe(false);
	});
});

describe('argument checks of the v2 verbs (final review 1, finding 5)', () => {
	it('fx.cracks drops a cells argument that is not an array, drops bad entries, and caps the group at 4096 cells', () => {
		const { fake, api } = rig();
		expect(() => api().fx.cracks('k', 'abc' as never, 3)).not.toThrow();
		expect(() => api().fx.cracks('k', 7 as never, 3)).not.toThrow();
		expect(() => api().fx.cracks('k', [null, { x: 1, y: 2 }, { x: NaN, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }] as never, 3)).not.toThrow();
		expect(fake.rec.fx).toEqual([{ op: 'cracks', key: 'mod:fix:k', cells: [{ x: 4, y: 5, z: 6 }], stage: 3 }]);
		fake.rec.fx.length = 0;
		api().fx.cracks('big', Array.from({ length: 5000 }, (_, i) => ({ x: 260 + (i % 100), y: 22, z: 260 + Math.floor(i / 100) })), 2);
		const call = fake.rec.fx[0] as unknown as { cells: { x: number }[] };
		expect(call.cells).toHaveLength(4096);
		expect(call.cells[0]).toEqual({ x: 260, y: 22, z: 260 }); // the first 4096 are kept, in order
	});

	it('sound.play with only some of x, y, z (or one that is not finite) is dropped, not played at full volume; none of them is a local sound', () => {
		const { fake, api } = rig();
		api().sound.play('pop', 5);
		api().sound.play('pop', 5, 70);
		api().sound.play('pop', undefined, 70, 5);
		api().sound.play('pop', 5, NaN, 5);
		api().sound.play('pop', 5, 70, Infinity);
		expect(fake.rec.sounds).toEqual([]);
		api().sound.play('pop');
		api().sound.play('pop', 5, 70, 5);
		expect(fake.rec.sounds).toEqual([{ pack: 'fix', name: 'pop', at: null }, { pack: 'fix', name: 'pop', at: { x: 5, y: 70, z: 5 } }]);
	});

	it('mobs.move, hurt and remove act only on a mob this pack spawned: another pack\'s id (and an id never spawned) is ignored', () => {
		const calls: string[] = [];
		let next = 0;
		const port = (): ApiPort => ({
			height: 64, canonX: (x) => x, dx: (a, b) => b - a, read: () => 0, isLoaded: () => true, surfaceY: () => 5,
			setCell: () => true, setCells: () => 0, aim: () => null, me: () => ({ id: 0, key: 'N', name: 'N', x: 1, y: 2, z: 3 }), players: () => [], count: () => 0,
			research: () => new Set(), give: () => true, away: () => false, zones: () => [], treasure: () => null, loseTreasure: () => false,
			mobs: {
				spawn: () => next++,
				move: (id) => { calls.push(`move:${id}`); },
				hurt: (id) => { calls.push(`hurt:${id}`); },
				remove: (id) => { calls.push(`remove:${id}`); },
				clear: () => undefined,
			},
		});
		const ctx = (name: string): ApiCtx => ({
			pack: fixturePack({ name, mobModels: [humanoid] }),
			isPackOn: () => true, tracked: () => [], now: () => 0, random: () => 0.5,
			hud: { line: () => undefined, bar: () => undefined, toast: () => undefined },
			storage: { get: () => undefined, set: () => true, keys: () => [], bytes: () => 0 },
			playerStorage: () => ({ get: () => undefined, set: () => true, keys: () => [], bytes: () => 0 }),
		});
		const a = createModApi(port(), ctx('fix')), b = createModApi(port(), ctx('fixb'));
		const idA = a.mobs.spawn('zed', 1, 2, 3), idB = b.mobs.spawn('zed', 1, 2, 3);
		expect([idA, idB]).toEqual([0, 1]);
		b.mobs.move(idA, 1, 2, 3, 0); b.mobs.hurt(idA); b.mobs.remove(idA, 'puff');
		a.mobs.move(99, 1, 2, 3, 0); a.mobs.hurt(99); a.mobs.remove(99, 'silent');
		expect(calls).toEqual([]);
		a.mobs.move(idA, 1, 2, 3, 0); a.mobs.hurt(idA); a.mobs.remove(idA, 'puff');
		expect(calls).toEqual(['move:0', 'hurt:0', 'remove:0']);
		a.mobs.hurt(idA); // gone: not again
		expect(calls).toHaveLength(3);
	});
});
