// Siege spec B §4 (slice B2h): what the Mod API v2 verbs draw and play in the browser. The engine objects are spies here; main.ts hands the
// real ones over. Pinned: the lazy build (nothing exists with no pack that needs it), the pack-scoped names, `look` resolved from the
// calling pack's rows, a pack stopping takes down only its own mobs, and the whole path from a pack's rules to the spies through the real host.
import { describe, it, expect, vi } from 'vitest';
import { makeLoop } from '../game/test-loop';
import { createBrowserHost, ModsStore, type HostDeps } from './host-browser';
import { createModDrawing, packedName, SOUND_RANGE, type CrackDraw, type FxDraw, type MobDraw, type SoundDraw } from './mod-drawing';
import { fixturePack } from './pack-fixture';
import type { MobModelDef, ModApi, PackDef, SoundDef } from './types';

const model = (name: string): MobModelDef => ({ name, scale: 1, boxes: [{ role: 'body', size: [8, 12, 4], pos: [0, 12, 0], color: 0x40a040 }] });
const sound = (name: string): SoundDef => ({ name, segments: [{ wave: 'noise', f0: 400, dur: 0.1, gain: 0.5 }] });

/** Spies for the engine objects, with every call kept in one list. */
function spies() {
	const calls: unknown[][] = [];
	let nextId = 1, cap = Infinity, alive = 0;
	const mobs: MobDraw = {
		registerModel: (d) => { calls.push(['registerModel', d.name]); },
		spawn: (m, x, y, z, yaw, tint) => { calls.push(tint === undefined ? ['spawn', m, x, y, z, yaw] : ['spawn', m, x, y, z, yaw, tint]); if (alive >= cap) return -1; alive++; return nextId++; },
		move: (...a) => { calls.push(['move', ...a]); },
		hurt: (id) => { calls.push(['hurt', id]); },
		remove: (id, how) => { alive--; calls.push(['remove', id, how]); },
		update: (dt, paused) => { calls.push(['update', dt, paused]); },
		warm: () => { calls.push(['warm']); },
		dispose: () => { calls.push(['dispose']); },
	};
	const particles: FxDraw = {
		spawnPuff: (...a) => { calls.push(['puff', ...a]); },
		spawnBlast: (...a) => { calls.push(['blast', ...a]); },
		spawnShot: (p) => { calls.push(['shot', p]); },
	};
	const cracks: CrackDraw = {
		setGroup: (...a) => { calls.push(['setGroup', ...a]); },
		clearGroup: (k) => { calls.push(['clearGroup', k]); },
		clearPrefix: (p) => { calls.push(['clearPrefix', p]); },
	};
	const audio: SoundDraw = {
		at: (...a) => { calls.push(['at', ...a]); },
		local: (...a) => { calls.push(['local', ...a]); },
		boomNow: (...a) => { calls.push(['boomNow', ...a]); },
		registerSynths: (defs) => { calls.push(['registerSynths', defs.map((d) => d.name)]); },
		clearSynths: () => { calls.push(['clearSynths']); },
	};
	return { calls, mobs, particles, cracks, audio, setCap: (n: number) => { cap = n; } };
}

const mobPack = (name: string, extra: Partial<PackDef> = {}): PackDef => fixturePack({
	name, mobModels: [model('zed'), model('gate')], sounds: [sound('pop'), sound('horn')],
	projectiles: [{ name: 'ball', size: 0.22, color: 0x222222 }, { name: 'berry', size: 0.14, color: 0xcc2222, glow: true }], ...extra,
});
const plainPack = (name: string): PackDef => fixturePack({ name });

function drawing(packs: PackDef[], opts: { audio?: boolean } = {}) {
	const s = spies();
	let built = 0;
	const d = createModDrawing({
		packs,
		makeMobs: () => { built++; s.calls.push(['makeMobs']); return s.mobs; },
		warm: (m) => m.warm(null as never, null as never),
		particles: s.particles,
		cracks: s.cracks,
		audio: () => (opts.audio === false ? null : s.audio),
	});
	return { ...s, d, built: () => built, ports: d.ports };
}
const names = (calls: unknown[][], op: string) => calls.filter((c) => c[0] === op);

describe('createModDrawing: the lazy build (spec B §4)', () => {
	it('builds nothing at creation, with no pack, or with a pack that has no models', () => {
		const t = drawing([mobPack('siege'), plainPack('plain')]);
		expect(t.built()).toBe(0);
		t.d.prepare([]);
		t.d.prepare(['plain']);
		expect(t.built()).toBe(0);
		expect(t.d.built()).toBe(false);
		expect(names(t.calls, 'registerModel')).toEqual([]);
		expect(names(t.calls, 'warm')).toEqual([]);
	});

	it('prepare builds the renderer once for a pack with models, registers its models under <pack>:<name>, and warms once', () => {
		const t = drawing([mobPack('siege')]);
		t.d.prepare(['siege']);
		t.d.prepare(['siege']);
		expect(t.built()).toBe(1);
		expect(t.d.built()).toBe(true);
		expect(names(t.calls, 'registerModel').map((c) => c[1])).toEqual(['siege:zed', 'siege:gate', 'siege:zed', 'siege:gate']); // register is idempotent in the renderer
		expect(names(t.calls, 'warm')).toHaveLength(1);
		// Built first, models registered, THEN the warm-up (it draws one probe per model).
		expect(t.calls.map((c) => c[0]).filter((o) => o === 'makeMobs' || o === 'registerModel' || o === 'warm').slice(0, 4)).toEqual(['makeMobs', 'registerModel', 'registerModel', 'warm']);
	});

	it('main.ts calls prepare twice at load: once before the packs start (no audio yet), once after the audio exists. The renderer is built once and the sounds are registered by the second call', () => {
		const s = spies();
		let audio: SoundDraw | null = null;
		let built = 0;
		const d = createModDrawing({ packs: [mobPack('siege')], makeMobs: () => { built++; return s.mobs; }, warm: (m) => m.warm(null as never, null as never), particles: s.particles, cracks: s.cracks, audio: () => audio });
		d.prepare(['siege']); // before the host: a pack's init can spawn now
		expect(d.built()).toBe(true);
		expect(d.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0)).toBeGreaterThanOrEqual(0);
		expect(names(s.calls, 'registerSynths')).toEqual([]);
		audio = s.audio;
		d.prepare(['siege']); // after the audio is built
		expect(built).toBe(1);
		expect(names(s.calls, 'warm')).toHaveLength(1);
		expect(names(s.calls, 'registerSynths')).toEqual([['registerSynths', ['siege:pop', 'siege:horn']]]);
	});

	it('switching a pack off later keeps the renderer (a switch back on needs no new build) and builds no second one', () => {
		const t = drawing([mobPack('siege')]);
		t.d.prepare(['siege']);
		t.d.prepare([]);
		t.d.prepare(['siege']);
		expect(t.built()).toBe(1);
		expect(names(t.calls, 'warm')).toHaveLength(1);
	});

	it('a spawn before prepare is -1 (never builds on the first spawn); after prepare it reaches the renderer with the packed model name', () => {
		const t = drawing([mobPack('siege')]);
		expect(t.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0)).toBe(-1);
		expect(t.built()).toBe(0);
		t.d.prepare(['siege']);
		expect(t.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0.5)).toBeGreaterThan(0);
		expect(names(t.calls, 'spawn')).toEqual([['spawn', 'siege:zed', 1, 2, 3, 0.5]]);
	});

	it('update reaches the renderer only once it exists, with the paused flag as given', () => {
		const t = drawing([mobPack('siege')]);
		t.d.update(16, false, (x) => x);
		expect(names(t.calls, 'update')).toEqual([]);
		t.d.prepare(['siege']);
		t.d.update(16, true, (x) => x);
		t.d.update(17, false, (x) => x);
		expect(names(t.calls, 'update')).toEqual([['update', 16, true], ['update', 17, false]]);
	});

	it('a tint reaches the renderer as the sixth argument; no tint leaves the call as it was (Mod API v3)', () => {
		const t = drawing([mobPack('siege')]);
		t.d.prepare(['siege']);
		t.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0.5, '#3a5bff');
		t.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0.5);
		expect(names(t.calls, 'spawn')).toEqual([['spawn', 'siege:zed', 1, 2, 3, 0.5, '#3a5bff'], ['spawn', 'siege:zed', 1, 2, 3, 0.5]]);
	});

	it('a sound with `to` plays like one without: the link has already chosen the player (Mod API v3)', () => {
		const t = drawing([mobPack('siege')], { audio: true });
		t.d.prepare(['siege']);
		t.ports.sound.play('siege', 'pop', null, 0.5, 2);
		expect(names(t.calls, 'local')).toEqual([['local', 'siege:pop', 0.5]]);
	});

	it('dispose frees the renderer; a spawn after it is -1', () => {
		const t = drawing([mobPack('siege')]);
		t.d.prepare(['siege']);
		t.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0);
		t.d.dispose();
		expect(names(t.calls, 'dispose')).toHaveLength(1);
		expect(t.d.built()).toBe(false);
		expect(t.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0)).toBe(-1);
	});
});

describe('createModDrawing: mobs', () => {
	it('spawn over the renderer cap is -1; move, hurt and remove pass through', () => {
		const t = drawing([mobPack('siege')]);
		t.d.prepare(['siege']);
		t.setCap(1);
		const id = t.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0);
		expect(t.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0)).toBe(-1);
		t.ports.mobs.move(id, 4, 5, 6, 1);
		t.ports.mobs.hurt(id);
		t.ports.mobs.remove(id, 'puff');
		expect(t.calls.filter((c) => ['move', 'hurt', 'remove'].includes(c[0] as string))).toEqual([['move', id, 4, 5, 6, 1], ['hurt', id], ['remove', id, 'puff']]);
	});

	it('clear(pack) removes silently the mobs of THAT pack only, and a mob already removed is not removed again', () => {
		const t = drawing([mobPack('siege'), mobPack('other')]);
		t.d.prepare(['siege', 'other']);
		const a = t.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0), b = t.ports.mobs.spawn('siege', 'zed', 1, 2, 3, 0);
		const c = t.ports.mobs.spawn('other', 'zed', 1, 2, 3, 0);
		t.ports.mobs.remove(b, 'puff');
		t.calls.length = 0;
		t.ports.mobs.clear('siege');
		expect(t.calls).toEqual([['remove', a, 'silent']]);
		t.calls.length = 0;
		t.ports.mobs.clear('siege');
		expect(t.calls).toEqual([]);
		t.ports.mobs.clear('other');
		expect(t.calls).toEqual([['remove', c, 'silent']]);
	});
});

describe('createModDrawing: effects', () => {
	it('a shot takes size, color and glow from the CALLING pack\'s projectile row, and arc 0 when none is given', () => {
		const t = drawing([mobPack('siege'), mobPack('other', { projectiles: [{ name: 'ball', size: 0.5, color: 0x00ff00 }] })]);
		const from = { x: 1, y: 2, z: 3 }, to = { x: 4, y: 5, z: 6 };
		t.ports.fx.shot('siege', from, to, { speed: 18, look: 'ball' });
		t.ports.fx.shot('siege', from, to, { speed: 22, look: 'berry', arc: 4 });
		t.ports.fx.shot('other', from, to, { speed: 18, look: 'ball' });
		t.ports.fx.shot('siege', from, to, { speed: 18, look: 'nothing' });
		t.ports.fx.shot('ghost', from, to, { speed: 18, look: 'ball' });
		expect(names(t.calls, 'shot').map((c) => c[1])).toEqual([
			{ size: 0.22, color: 0x222222, glow: false, arc: 0, speed: 18, from, to },
			{ size: 0.14, color: 0xcc2222, glow: true, arc: 4, speed: 22, from, to },
			{ size: 0.5, color: 0x00ff00, glow: false, arc: 0, speed: 18, from, to },
		]);
	});

	it('puff passes color and n (undefined when not given); blast draws the sparks AND plays the gate-exempt boom, with or without audio', () => {
		const t = drawing([mobPack('siege')]);
		t.ports.fx.puff(1, 2, 3, { color: 0xff0000, n: 6 });
		t.ports.fx.puff(1, 2, 3, {});
		t.ports.fx.blast(4, 5, 6, 3);
		t.ports.fx.blast(4, 5, 6, undefined);
		expect(t.calls).toEqual([
			['puff', 1, 2, 3, 0xff0000, 6], ['puff', 1, 2, 3, undefined, undefined],
			['blast', 4, 5, 6, 3], ['boomNow', 4, 5, 6], ['blast', 4, 5, 6, undefined], ['boomNow', 4, 5, 6],
		]);
		const quiet = drawing([mobPack('siege')], { audio: false });
		quiet.ports.fx.blast(4, 5, 6, 3);
		expect(quiet.calls).toEqual([['blast', 4, 5, 6, 3]]);
	});

	it('cracks: cells set a group under the key, null clears that group, clearCracks clears a prefix', () => {
		const t = drawing([mobPack('siege')]);
		const cells = [{ x: 1, y: 2, z: 3 }];
		t.ports.fx.cracks('mod:siege:treasure', cells, 4);
		t.ports.fx.cracks('mod:siege:treasure', null, 0);
		t.ports.fx.clearCracks('mod:siege:');
		expect(t.calls).toEqual([['setGroup', 'mod:siege:treasure', cells, 4], ['clearGroup', 'mod:siege:treasure'], ['clearPrefix', 'mod:siege:']]);
	});
});

describe('createModDrawing: sound', () => {
	it('a pack sound plays as <pack>:<name>, tnt keeps its name; positional goes through `at` with range 32, no position through `local`', () => {
		const t = drawing([mobPack('siege')]);
		t.ports.sound.play('siege', 'pop', { x: 1, y: 2, z: 3 }, 0.5);
		t.ports.sound.play('siege', 'pop', null, undefined);
		t.ports.sound.play('siege', 'tnt', { x: 1, y: 2, z: 3 }, undefined);
		expect(SOUND_RANGE).toBe(32);
		expect(t.calls).toEqual([['at', 'siege:pop', 1, 2, 3, 32, 0.5], ['local', 'siege:pop', undefined], ['at', 'tnt', 1, 2, 3, 32, undefined]]);
	});

	it('with no audio yet a sound is silently dropped', () => {
		const t = drawing([mobPack('siege')], { audio: false });
		expect(() => { t.ports.sound.play('siege', 'pop', null, undefined); t.ports.sound.play('siege', 'pop', { x: 1, y: 2, z: 3 }, 1); }).not.toThrow();
		expect(t.calls).toEqual([]);
	});

	it('prepare registers the sounds of the packs that are on, namespaced, after forgetting the old ones; two packs may both have a `pop`', () => {
		const t = drawing([mobPack('siege'), mobPack('other'), plainPack('plain')]);
		t.d.prepare(['siege', 'other', 'plain']);
		expect(t.calls.filter((c) => c[0] === 'clearSynths' || c[0] === 'registerSynths')).toEqual([
			['clearSynths'], ['registerSynths', ['siege:pop', 'siege:horn']], ['registerSynths', ['other:pop', 'other:horn']],
		]);
		t.calls.length = 0;
		t.d.prepare(['other']);
		expect(t.calls.filter((c) => c[0] === 'clearSynths' || c[0] === 'registerSynths')).toEqual([['clearSynths'], ['registerSynths', ['other:pop', 'other:horn']]]);
		t.calls.length = 0;
		t.d.prepare([]);
		expect(t.calls).toEqual([['clearSynths']]);
	});

	it('packedName is <pack>:<name>', () => {
		expect(packedName('siege', 'pop')).toBe('siege:pop');
	});
});

describe('the whole path: a pack\'s rules, the real browser host, the drawing ports, the spies', () => {
	function wired(packs: PackDef[], apis: Record<string, ModApi>) {
		const t = drawing(packs);
		const h = makeLoop();
		const mods = new ModsStore();
		const order: string[] = [];
		const deps: HostDeps = {
			world: h.world, loop: h.loop, seed: 1, player: h.player,
			give: () => true, toast: () => undefined, clearToasts: () => undefined,
			hud: { setLine: () => undefined, setBar: () => undefined },
			storage: mods.io, markDirty: () => undefined, nowMs: () => 0, playerName: 'Player',
			mobs: t.ports.mobs, fx: t.ports.fx, sound: t.ports.sound,
		};
		const withRules = packs.map((p) => ({ ...p, rules: () => ({ init: (a: ModApi) => { apis[p.name] = a; return { onLeave: () => { order.push('onLeave'); } }; } }) }));
		return { ...t, order, host: createBrowserHost(deps, [], withRules), packs: withRules };
	}

	it('switching a pack off takes down ITS mobs and cracks and no other pack\'s; the markers go from the host\'s list', () => {
		const apis: Record<string, ModApi> = {};
		// `siegefort` starts with the letters of `siege`: a clear that matched a name prefix, with no colon, would take its markers too.
		const w = wired([mobPack('siege'), mobPack('siegefort')], apis);
		w.d.prepare(['siege', 'siegefort']);
		w.host.setPackEnabled('siege', true);
		w.host.setPackEnabled('siegefort', true);
		const mine = apis.siege.mobs.spawn('zed', 1, 2, 3), theirs = apis.siegefort.mobs.spawn('zed', 1, 2, 3);
		expect([mine, theirs].every((id) => id > 0)).toBe(true);
		apis.siege.fx.cracks('treasure', [{ x: 1, y: 2, z: 3 }], 2);
		apis.siege.markers.set('gate', { x: 1, z: 2, label: 'Gate', color: '#9040d0' });
		apis.siegefort.markers.set('gate', { x: 3, z: 4, label: 'Other', color: '#9040d0' });
		w.calls.length = 0;
		w.host.setPackEnabled('siege', false);
		expect(w.calls).toEqual([['remove', mine, 'silent'], ['clearPrefix', 'mod:siege:']]);
		expect(w.host.markers().map((m) => m.label)).toEqual(['Other']);
		// A prefix without the colon would take `mod:siege` from a pack named `siegefort`: the prefix ends with the colon.
		expect(names(w.calls, 'clearPrefix')[0][1]).toMatch(/:$/);
	});

	it('every verb reaches the spies with the packed names (mobs.spawn, fx.shot with the pack\'s look, sound.play, fx.blast)', () => {
		const apis: Record<string, ModApi> = {};
		const w = wired([mobPack('siege')], apis);
		w.d.prepare(['siege']);
		w.host.setPackEnabled('siege', true);
		const a = apis.siege;
		w.calls.length = 0;
		const id = a.mobs.spawn('zed', 260.5, 21, 260.5, { yaw: 1 });
		a.fx.shot({ x: 0, y: 1, z: 2 }, { x: 3, y: 4, z: 5 }, { speed: 20, look: 'berry' });
		a.sound.play('horn', 5, 6, 7);
		a.fx.blast(1, 2, 3, { radius: 2 });
		expect(w.calls).toEqual([
			['spawn', 'siege:zed', 260.5, 21, 260.5, 1],
			['shot', { size: 0.14, color: 0xcc2222, glow: true, arc: 0, speed: 20, from: { x: 0, y: 1, z: 2 }, to: { x: 3, y: 4, z: 5 } }],
			['at', 'siege:horn', 5, 6, 7, 32, undefined],
			['blast', 1, 2, 3, 2], ['boomNow', 1, 2, 3],
		]);
		expect(id).toBeGreaterThan(0);
	});

	it('dispose of the host (the world ends) clears the pack\'s mobs after its onLeave ran', () => {
		const apis: Record<string, ModApi> = {};
		const w = wired([mobPack('siege')], apis);
		w.d.prepare(['siege']);
		w.host.setPackEnabled('siege', true);
		apis.siege.mobs.spawn('zed', 1, 2, 3);
		const spy = vi.fn(() => w.order.push(`mobs:${w.calls.filter((c) => c[0] === 'remove').length}`));
		w.mobs.remove = ((orig) => (id, how) => { spy(); orig(id, how); })(w.mobs.remove);
		w.host.dispose();
		expect(w.order).toEqual(['onLeave', 'mobs:0']); // the rules flush first; then the mob is taken down
	});
});

describe('zero cost with the pack off (spec B §10.3 counter test)', () => {
	it('a world with no pack on: no renderer built, no edit listener, no tracked index, no marker; then on and off again returns to the same', async () => {
		const { createFakeHost } = await import('./host-fake');
		const t = drawing([mobPack('siege')]);
		const fake = createFakeHost({ packs: [mobPack('siege')] });
		fake.loadFlat(16, 16);
		t.d.prepare(fake.enabledPacks());
		expect([t.built(), fake.listenerCount(), fake.core.inspect().queue, fake.markers().length]).toEqual([0, 0, false, 0]);
		fake.step(1);
		expect([t.built(), fake.listenerCount(), fake.core.inspect().queue]).toEqual([0, 0, false]);
		fake.setPackEnabled('siege', true);
		expect(fake.listenerCount()).toBeGreaterThan(0);
		fake.setPackEnabled('siege', false);
		expect([fake.listenerCount(), fake.core.inspect().queue, fake.markers().length]).toEqual([0, false, 0]);
	});
});
