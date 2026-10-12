// Mod system S6.2/S6.3 (spec §7.4, §7.6, ruling A2): the browser host over a real World and GameLoop. It runs the shared API suite,
// and pins the GameLoop wiring (ticks unpaused, none paused), A2, the zero-cost rule, and the kind of each real write site.
import { describe, it, expect, vi } from 'vitest';
import { makeLoop } from '../game/test-loop';
import { createBrowserHost, createHostFor, ModsStore, type HostDeps } from './host-browser';
import { runApiSuite, SUITE_V2_ROWS, type RigOpts, type SuiteCap, type SuiteRig } from './api-suite';
import { routeCode } from '../game/cheats';
import { createPortRecorder } from './port-recorder';
import { ACTIVE_PACKS, activePackNames } from './registry';
import { probeCalls, resetProbeCalls } from '../../mods/_test/rules';
import type { BlockEdit, ModApi, ModInstance, PackDef } from './types';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { applyModGive } from '../game/craft-apply';
import { createSoloTreasure } from '../game/treasure-grant';
import { TREASURE_ID } from '../net/kingdom-box';

const probe = ACTIVE_PACKS.find((p) => p.name === 'probe')!;
const STONE = BLOCK_BY_NAME['stone'].id, BEDROCK = BLOCK_BY_NAME['bedrock'].id, GLASS = BLOCK_BY_NAME['glass'].id, SHOOTER = BLOCK_BY_NAME['probe_shooter'].id;

type Harness = ReturnType<typeof makeLoop>;

/** The deps over a harness. `out` records what the host asked of main.ts. */
function depsFor(h: Harness, seed = 1) {
	const out: SuiteRig['out'] = { given: [], toasts: [], clearedToasts: [], lines: new Map(), bars: new Map(), saves: 0, dirty: 0, enabled: [] };
	const clock = { ms: 0 };
	const mods = new ModsStore();
	const deps: HostDeps = {
		world: h.world, loop: h.loop, seed, player: h.player,
		give: (name, count, o) => {
			out.given.push({ item: name, count, hotbar: o.hotbar });
			return applyModGive(h.player, name, count, o.hotbar);
		},
		toast: (text, o) => { out.toasts.push(o?.merge === undefined ? { text } : { text, merge: o.merge }); },
		clearToasts: (m) => { out.clearedToasts.push(m); },
		hud: { setLine: (m, t) => { out.lines.set(m, t); }, setBar: (m, f) => { out.bars.set(m, f); } },
		storage: {
			load: (p) => mods.load(p),
			save: (p, r) => { out.saves++; mods.save(p, r); },
			setEnabled: (p, on) => { out.enabled.push([p, on]); mods.setEnabled(p, on); },
		},
		markDirty: () => { out.dirty++; },
		nowMs: () => clock.ms,
		playerName: 'Player',
	};
	return { deps, out, clock, mods };
}

/** Counts the live edit listeners of a world. */
function countListeners(h: Harness): () => number {
	let live = 0;
	const add = h.world.addEditListener.bind(h.world);
	h.world.addEditListener = (fn) => {
		live++;
		const off = add(fn);
		let done = false;
		return () => { if (!done) { done = true; live--; off(); } };
	};
	return () => live;
}

/** The arena the suite expects, on makeLoop's world: chunk (16,16) = x, z 256..271, bedrock, stone to y 19, air above. */
export function browserRig(opts: RigOpts = {}, extra: { pack?: PackDef } = {}) {
	const h = opts.wraps ? makeLoop({ seed: opts.seed ?? 5, genVersion: 3 }) : makeLoop();
	const listeners = countListeners(h);
	if (!opts.wraps) {
		const c = h.world.getChunk(16, 16)!;
		c.blocks.fill(0);
		c.blocks.fill(STONE, 256, 20 * 256);
		c.blocks.fill(BEDROCK, 0, 256);
	}
	h.player.flying = true;
	h.player.position = [260.5, 20, 260.5];
	h.player.hotbar = Array(9).fill(0);
	const { deps, out, clock, mods } = depsFor(h, opts.seed ?? 1);
	const hooks: ModInstance = {};
	let api: ModApi | undefined, inits = 0;
	const instance: ModInstance = {
		tick: (d) => hooks.tick?.(d), onBlockEdit: (e) => hooks.onBlockEdit?.(e), onTracked: (e) => hooks.onTracked?.(e),
		onCraft: (e) => hooks.onCraft?.(e), onJoin: (p) => hooks.onJoin?.(p), onLeave: (p, why) => hooks.onLeave?.(p, why), dispose: () => hooks.dispose?.(),
	};
	const pack: PackDef = extra.pack ?? { ...probe, ...SUITE_V2_ROWS, name: opts.packName ?? 'probe', rules: () => ({ init: (a) => { api = a; inits++; return instance; } }) };
	// The Mod API v2 ports: the recorder the fake host uses too, so the shared suite reads the same `rec` on both hosts. Its HUD rows and
	// the lines main.ts would set are logged in order (the cleanup-order cases read `log`).
	const recorder = createPortRecorder({ packs: [pack], boxCap: opts.boxCap ?? 260 });
	deps.mobs = recorder.ports.mobs;
	deps.fx = recorder.ports.fx;
	deps.sound = recorder.ports.sound;
	deps.markers = { set: (key, m) => recorder.markers.set(key, m) };
	deps.hud = {
		setLine: (m, t) => { recorder.log.push(`hud.setLine:${m}:${t}`); out.lines.set(m, t); },
		setBar: (m, f) => { recorder.log.push(`hud.setBar:${m}:${f}`); out.bars.set(m, f); },
		...recorder.hud,
	};
	const host = createBrowserHost(deps, opts.on === false ? [] : [pack.name], [pack]);
	// The solo treasure, wired the way main.ts wires it (S7): the hooks of HostDeps and the loop's events.
	const treasureToasts: string[] = [];
	const solo = createSoloTreasure({
		player: h.player, enabledPacks: () => host.enabledPacks(), packs: [pack], inventoryKey: () => 'I',
		toast: (t) => { treasureToasts.push(t); }, changed: () => { out.dirty++; }, loseCells: (cells) => h.loop.loseTreasure(cells),
	});
	h.loop.onTreasure = (ev) => solo.onEvent(ev);
	deps.treasure = () => solo.treasure();
	deps.loseTreasure = (_id, cells, note) => solo.lose(cells, note);
	const rig: SuiteRig & { h: Harness; deps: HostDeps; clock: { ms: number }; mods: ModsStore } = {
		h, deps, clock, mods,
		caps: new Set<SuiteCap>(['inventory', 'aim', 'hotbar', 'soloTreasure', 'guard', 'playerMove']),
		host, core: host,
		api: () => api!,
		height: h.world.height,
		hooks,
		inits: () => inits,
		edit: (x, y, z, id, kind) => { if (kind === null) h.world.setBlock(x, y, z, id); else h.world.withKind(kind, () => h.world.setBlock(x, y, z, id)); },
		flow: (x, y, z, id) => h.world.setBlockFlow(x, y, z, id, 1),
		get: (x, y, z) => h.world.getBlock(x, y, z),
		chunks: () => [...h.world.allChunks()].length,
		listeners,
		movePlayer: (x, y, z) => { h.player.position = [x, y, z]; },
		setCount: (item, n) => { h.player.inventory = { ...h.player.inventory, [item]: n }; },
		setResearch: (ids) => { h.player.research = new Set(ids); },
		setAim: (cell) => { (h.loop as unknown as { aim: unknown }).aim = cell === null ? null : { ...cell, face: 'py', distance: 1 }; },
		guard: (fn) => { h.world.editGuard = fn; },
		placeTreasure: (x, y, z) => {
			h.player.treasure ??= null; // granted: the loop refuses a treasure until then
			h.player.inventory = { ...h.player.inventory, treasure_block: 1 };
			if (!h.loop.placeBlock({ x, y: y - 1, z, face: 'py', distance: 1 }, TREASURE_ID, '#ffffff')) throw new Error('the rig could not place the treasure');
			treasureToasts.length = 0; // the "it is here" toast is setup noise: the suite reads the toasts of what the MOD does
		},
		treasureToasts: () => treasureToasts,
		rec: recorder.rec,
		liveMobs: recorder.liveMobs,
		log: recorder.log,
		staleTreasure: (x, y, z) => { h.player.treasure = { x, y, z }; },
		hotbar: () => [...h.player.hotbar],
		setHotbar: (ids, selected = 0) => { h.player.hotbar = [...ids]; h.player.selected = selected; },
		out,
	};
	return rig;
}

runApiSuite('browser host', browserRig, { expectSkipped: 0 });

describe('browser host: the GameLoop wiring (S6.3)', () => {
	function wired(on = true) {
		const rig = browserRig({ on });
		rig.h.loop.modHost = rig.host;
		let ticks = 0;
		rig.hooks.tick = () => { ticks++; };
		return { rig, ticks: () => ticks };
	}

	it('ticks once per 100 ms frame while the game runs', () => {
		const { rig, ticks } = wired();
		for (let i = 0; i < 10; i++) rig.h.tick(0.1);
		expect(ticks()).toBe(10);
	});

	it('does not tick while the loop is paused (the inventory, the Esc menu and the map set loop.paused)', () => {
		const { rig, ticks } = wired();
		rig.h.loop.paused = true;
		for (let i = 0; i < 10; i++) rig.h.tick(0.1);
		expect(ticks()).toBe(0);
		rig.h.loop.paused = false;
		rig.h.tick(0.1);
		expect(ticks()).toBe(1);
	});

	it('simulate() is where it runs: after the liquids and TNT of the same tick', () => {
		const { rig } = wired();
		const order: string[] = [];
		const loop = rig.h.loop as unknown as { scheduler: { tick(dt: number): boolean } };
		const tick = loop.scheduler.tick.bind(loop.scheduler);
		loop.scheduler.tick = (dt) => { order.push('liquids'); return tick(dt); };
		rig.hooks.tick = () => { order.push('mods'); };
		rig.h.loop.simulate(0.1);
		expect(order).toEqual(['liquids', 'mods']);
	});

	it('with no host (null, as in multiplayer and with no pack) the loop simply simulates', () => {
		const h = makeLoop();
		expect(h.loop.modHost).toBeNull();
		expect(() => h.tick(0.1)).not.toThrow();
	});

	it('aimedCell() reports the aimed block, and nothing while paused or with nothing aimed', () => {
		const { rig } = wired();
		const loop = rig.h.loop;
		expect(loop.aimedCell()).toBeNull();
		rig.setAim({ x: 264, y: 19, z: 264 });
		expect(loop.aimedCell()).toEqual({ x: 264, y: 19, z: 264, id: STONE });
		loop.paused = true; // while paused the aim is the last live tick's: a mod must not see it
		expect(loop.aimedCell()).toBeNull();
	});

	it('a mod write made inside the tick marks the autosave dirty', () => {
		const { rig } = wired();
		let mutated = 0;
		rig.h.loop.onWorldMutated = () => { mutated++; };
		rig.hooks.tick = () => { rig.api().setBlock(264, 22, 264, STONE); };
		rig.h.loop.simulate(0.1);
		expect(mutated).toBeGreaterThan(0);
		expect(rig.get(264, 22, 264)).toBe(STONE);
	});

	it('the mod write budget starts again at every tick (beginModTick)', () => {
		const { rig } = wired();
		const layer = (y: number) => Array.from({ length: 256 }, (_, k) => ({ x: 256 + (k & 15), y, z: 256 + (k >> 4), id: STONE }));
		const writes: number[] = [];
		let y = 30;
		rig.hooks.tick = () => { let n = 0; for (let k = 0; k < 5; k++) { n += rig.api().setBlocks([...layer(y), ...layer(y + 1)]); y += 2; } writes.push(n); };
		rig.h.loop.simulate(0.1);
		rig.h.loop.simulate(0.1);
		expect(writes).toEqual([2048, 2048]);
	});
});

describe('browser host: the solo treasure through the Mod API (S7)', () => {
	it('pack on, place, pack off, mine back, pack on: treasure() is right at every step (spec §7.3)', () => {
		const rig = browserRig();
		const at = { x: 260, y: 21, z: 257 }; // the ray from the player's eye runs -z along x 260 at y 21
		expect(rig.api().treasure(0)).toBeNull();
		rig.placeTreasure(at.x, at.y, at.z);
		expect(rig.api().treasure(0)).toEqual(at);
		rig.host.setPackEnabled('probe', false); // no host listener now: the loop's own hooks keep the position
		expect(rig.h.player.treasure).toEqual(at);
		rig.h.loop.setLeftMouseDown(true);
		for (let i = 0; i < 400 && rig.get(at.x, at.y, at.z) !== 0; i++) rig.h.tick(0.05);
		rig.h.loop.setLeftMouseDown(false);
		expect(rig.get(at.x, at.y, at.z)).toBe(0);
		expect(rig.h.player.treasure).toBeNull();
		rig.host.setPackEnabled('probe', true);
		expect(rig.api().treasure(0)).toBeNull();
		rig.placeTreasure(at.x, at.y, at.z); // put it down again
		expect(rig.api().treasure(0)).toEqual(at);
	}, 30_000);
});

describe('browser host: ruling A2 and the zero-cost rule', () => {
	it('activePackNames is [] in multiplayer even with a pack on in the save, and no host is created', () => {
		const save = { mods: { enabled: ['probe'] } };
		expect(activePackNames(save, true)).toEqual([]);
		// No switches (2026-10-12): the shipped packs are on in every solo world, and the save adds the dev pack it names.
		expect(activePackNames(save, false)).toEqual(['siege', 'probe']);
		const h = makeLoop();
		expect(createHostFor(depsFor(h).deps, save, true)).toBeNull();
		const host = createHostFor(depsFor(h).deps, save, false);
		expect(host).not.toBeNull();
		expect(host!.enabledPacks()).toEqual(['siege', 'probe']);
		host!.dispose();
	});

	it('a code for the packs (onCode) is answered in single player and never reaches a pack in multiplayer', () => {
		const answering: PackDef = { ...probe, rules: () => ({ init: () => ({ onCode: () => 'heard' }) }) };
		const save = { mods: { enabled: ['probe'] } };
		const h = makeLoop();
		const solo = createHostFor(depsFor(h).deps, save, false, [answering]);
		expect(solo).not.toBeNull();
		expect(routeCode('Small wave', solo)).toEqual({ kind: 'mod', message: 'heard' });
		solo!.dispose();
		const mp = createHostFor(depsFor(h).deps, save, true, [answering]);
		expect(mp).toBeNull();
		expect(routeCode('Small wave', mp)).toBeNull();
	});

	it('no host at all when no pack is compiled in (production today)', () => {
		const h = makeLoop();
		expect(createHostFor(depsFor(h).deps, { mods: { enabled: ['probe'] } }, false, [])).toBeNull();
	});

	it('a save that names a pack this build lacks starts only the shipped packs and does not throw', () => {
		const h = makeLoop();
		const host = createHostFor(depsFor(h).deps, { mods: { enabled: ['ghost'] } }, false)!;
		expect(host.enabledPacks()).toEqual(['siege']);
		expect(() => host.step(1)).not.toThrow();
	});

	it('a host with no pack on registers no listener, builds no queue or index, and does no work per frame', () => {
		const h = makeLoop();
		const live = countListeners(h);
		const { deps } = depsFor(h);
		const host = createHostFor(deps, {}, false, [probe])!; // only the test pack is compiled here, and it is not shipped: nothing is on
		h.loop.modHost = host;
		const begin = vi.spyOn(h.loop, 'beginModTick');
		for (let i = 0; i < 50; i++) h.tick(0.1);
		expect(live()).toBe(0);
		expect(host.inspect()).toEqual({ queue: false, running: [] });
		expect(begin).not.toHaveBeenCalled();
		h.world.withKind('place', () => h.world.setBlock(264, 30, 264, STONE));
		host.setPackEnabled('probe', true);
		expect(live()).toBeGreaterThan(0);
		host.setPackEnabled('probe', false);
		expect(live()).toBe(0);
	});

	it('a toggle changes only the pack that changed, keeps the enabled list and never re-reads the load-time record', () => {
		const h = makeLoop();
		const { deps, mods } = depsFor(h);
		const host = createBrowserHost(deps, [], [probe]);
		expect(mods.get()).toBeUndefined();
		host.setPackEnabled('probe', true);
		expect(mods.get()).toEqual({ enabled: ['probe'], storage: {} });
		host.setPackEnabled('probe', false);
		expect(mods.get()).toEqual({ enabled: [], storage: {} });
	});
});

describe('browser host: the kind of each real write site reaches the mod (S6.6)', () => {
	/** Chunk (16,16) cleared air; the player flies at (264.5, 40, 270.5) looking -z, as in loop.kinds.test.ts. */
	function rigAt() {
		const rig = browserRig();
		const c = rig.h.world.getChunk(16, 16)!;
		c.blocks.fill(0);
		rig.h.player.position = [264.5, 40, 270.5];
		const seen: BlockEdit[] = [];
		rig.hooks.onBlockEdit = (e) => { seen.push(e); };
		return { rig, seen };
	}
	const kinds = (seen: BlockEdit[]) => seen.map((e) => ('kind' in e ? e.kind : ''));
	const hit = (x: number, y: number, z: number) => ({ x, y, z, face: 'py' as const, distance: 0 });

	it('placeBlock is place', () => {
		const { rig, seen } = rigAt();
		rig.h.world.setBlock(262, 35, 262, STONE);
		expect(rig.h.loop.placeBlock(hit(262, 35, 262), GLASS, '#ffffff')).toBe(true);
		rig.host.step(0.1);
		expect(seen).toEqual([{ x: 262, y: 36, z: 262, oldId: 0, newId: GLASS, kind: 'place' }]);
	});

	it('replaceBlock is replace', () => {
		const { rig, seen } = rigAt();
		rig.h.world.setBlock(262, 35, 262, STONE);
		expect(rig.h.loop.replaceBlock(hit(262, 35, 262), GLASS, '#ffffff')).toBe(true);
		rig.host.step(0.1);
		expect(kinds(seen)).toEqual(['replace']);
	});

	it('removeBlocks is blast by default and mine for an area tool', () => {
		const { rig, seen } = rigAt();
		for (let x = 260; x <= 262; x++) rig.h.world.setBlock(x, 40, 260, STONE);
		rig.h.loop.removeBlocks([{ x: 260, y: 40, z: 260 }], { x: 260, y: 40, z: 260 });
		rig.h.loop.removeBlocks([{ x: 261, y: 40, z: 260 }], { x: 261, y: 40, z: 260 }, 'mine');
		rig.host.step(0.1);
		expect(kinds(seen)).toEqual(['blast', 'mine']);
	});

	it('mining by hand is mine', () => {
		const { rig, seen } = rigAt();
		rig.h.world.setBlock(264, 41, 267, GLASS);
		rig.h.loop.modHost = rig.host;
		rig.h.loop.setLeftMouseDown(true);
		for (let i = 0; i < 80 && rig.h.world.getBlock(264, 41, 267) !== 0; i++) rig.h.tick(0.05);
		expect(rig.h.world.getBlock(264, 41, 267)).toBe(0);
		rig.host.step(0.1); // the mod hears it at the start of its next tick
		expect(kinds(seen)).toEqual(['mine']);
	}, 30_000);

	it('R (rotateAimed) is rotate, and a tracked shooter keeps its position', () => {
		const { rig, seen } = rigAt();
		const tracked: unknown[] = [];
		rig.hooks.onTracked = (e) => { tracked.push(e); };
		rig.h.world.withKind('place', () => rig.h.world.setBlock(264, 41, 267, SHOOTER));
		rig.host.step(0.1);
		seen.length = 0; tracked.length = 0;
		rig.setAim({ x: 264, y: 41, z: 267 });
		expect(rig.h.loop.rotateAimed()).toBe(true);
		rig.host.step(0.1);
		expect(kinds(seen)).toEqual(['rotate']);
		expect(tracked).toEqual([]);
	});

	it('setCell (a mod write) is kind mod: the world hears it, the mod does not', () => {
		const { rig, seen } = rigAt();
		const world: string[] = [];
		rig.h.world.addEditListener((_x, _y, _z, _o, _n, kind) => world.push(kind));
		expect(rig.h.loop.setCell(264, 30, 264, STONE)).toBe(true);
		rig.host.step(0.1);
		expect(world).toEqual(['mod']);
		expect(seen).toEqual([]);
	});
});

describe('browser host: the test pack\'s own rules', () => {
	it('research gives 8 ingredients through deps.give (not on the bar); onJoin runs once; the calls are recorded', () => {
		const h = makeLoop();
		resetProbeCalls();
		const { deps, out } = depsFor(h);
		const host = createBrowserHost(deps, ['probe'], ACTIVE_PACKS);
		expect(probeCalls.map((c) => c.hook)).toEqual(['init', 'onJoin']);
		host.notifyCraft(0, 'probe_research', 'research');
		expect(out.given).toEqual([{ item: 'probe_ingredient', count: 8, hotbar: false }]);
		host.notifyCraft(0, 'probe_shooter', 'block');
		expect(out.given).toHaveLength(1);
		host.step(0.1);
		expect(probeCalls.some((c) => c.hook === 'tick' && c.args[0] === 100)).toBe(true);
		host.dispose();
		expect(probeCalls.slice(-2).map((c) => c.hook)).toEqual(['onLeave', 'dispose']);
	});
});

describe('ModsStore', () => {
	it('is undefined until a pack has ever been on, so a world with no pack saves no key', () => {
		expect(new ModsStore().get()).toBeUndefined();
		expect(new ModsStore().enabled()).toEqual([]);
		expect(new ModsStore().load('probe')).toEqual({});
	});

	it('keeps the save\'s record, names of packs this build lacks, and storage of packs that are off', () => {
		const s = new ModsStore({ enabled: ['probe', 'ghost'], storage: { probe: { wave: 3 }, ghost: { x: 1 } } });
		expect(s.get()).toEqual({ enabled: ['probe', 'ghost'], storage: { probe: { wave: 3 }, ghost: { x: 1 } } });
		s.setEnabled('probe', false);
		expect(s.get()).toEqual({ enabled: ['ghost'], storage: { probe: { wave: 3 }, ghost: { x: 1 } } });
		s.setEnabled('probe', true);
		s.setEnabled('probe', true);
		expect(s.enabled()).toEqual(['ghost', 'probe']);
	});

	it('after the last pack goes off it is `{ enabled: [], storage }`, never undefined (the old value must be replaced)', () => {
		const s = new ModsStore();
		s.setEnabled('probe', true);
		s.save('probe', { a: 1 });
		s.setEnabled('probe', false);
		expect(s.get()).toEqual({ enabled: [], storage: { probe: { a: 1 } } });
	});

	it('does not alias the record it was given or the one it hands out', () => {
		const init = { enabled: ['probe'], storage: { probe: { list: [1] } } };
		const s = new ModsStore(init);
		init.storage.probe.list.push(2);
		const loaded = s.load('probe') as { list: number[] };
		loaded.list.push(3);
		expect(s.get()!.storage.probe).toEqual({ list: [1] });
	});

	it('io is the HostDeps.storage object', () => {
		const s = new ModsStore();
		s.io.setEnabled('probe', true);
		s.io.save('probe', { k: 1 });
		expect(s.io.load('probe')).toEqual({ k: 1 });
		expect(s.get()).toEqual({ enabled: ['probe'], storage: { probe: { k: 1 } } });
	});
});

describe('ModsStore scopes (Mod API v3)', () => {
	it('a solo save has no `scopes` key, byte for byte: world storage and the enabled list only', () => {
		const s = new ModsStore();
		s.setEnabled('siege', true);
		s.save('siege', { director: { wave: 2 }, ammo: { a: 1 } });
		s.io.save('siege', { director: { wave: 3 } }, '');
		expect(JSON.stringify(s.get())).toBe('{"enabled":["siege"],"storage":{"siege":{"director":{"wave":3}}}}');
	});

	it('the first scoped write creates `scopes`; a scope loads back as a copy; the world storage is a different record', () => {
		const s = new ModsStore({ enabled: ['siege'], storage: { siege: { ammo: { a: 1 } } } });
		s.save('siege', { director: { wave: 1 } }, 'noah');
		expect(s.get()).toEqual({ enabled: ['siege'], storage: { siege: { ammo: { a: 1 } } }, scopes: { siege: { noah: { director: { wave: 1 } } } } });
		const got = s.load('siege', 'noah') as { director: { wave: number } };
		got.director.wave = 9;
		expect(s.load('siege', 'noah')).toEqual({ director: { wave: 1 } });
		expect(s.load('siege')).toEqual({ ammo: { a: 1 } });
		expect(s.load('siege', 'ben')).toEqual({});
		expect(new ModsStore(s.get()).load('siege', 'noah')).toEqual({ director: { wave: 1 } });
	});
});

describe('Mod API v2 before the ports are wired (slice B0; the shared suite gets its cases in B2h)', () => {
	const v2Pack = (grab: (a: ModApi) => void): PackDef => ({
		...probe,
		mobModels: [{ name: 'zed', scale: 1, boxes: [{ role: 'body', size: [8, 12, 4], pos: [0, 12, 0], color: 0x40a040 }] }],
		rules: () => ({ init: (a) => { grab(a); return {}; } }),
	});

	it('with no v2 port in the deps the verbs answer the defaults, and a HUD row other than main never touches the main line', () => {
		// Catches a row call falling through to setLine: the siege's "wave" row would overwrite the pack's own main line in the browser.
		let api: ModApi | undefined;
		const h = makeLoop();
		const { deps, out } = depsFor(h);
		const host = createBrowserHost(deps, ['probe'], [v2Pack((a) => { api = a; })]);
		api!.hud.line(0, 'main text');
		api!.hud.line(0, 'Wave 1', { row: 'wave', big: true });
		api!.hud.bar(0, 0.4, { row: 'attack' });
		expect(out.lines.get('probe')).toBe('main text');
		expect(out.bars.has('probe')).toBe(false);
		expect(api!.mobs.spawn('zed', 1, 2, 3)).toBe(-1);
		expect(() => { api!.fx.puff(1, 2, 3); api!.sound.play('tnt'); api!.markers.set('g', { x: 1, z: 2, label: 'Gate', color: '#ffffff' }); api!.mobs.clear(); }).not.toThrow();
		host.dispose();
	});

	it('a port that main.ts or a test fills AFTER the host is built still counts (the ports are read at call time)', () => {
		let api: ModApi | undefined;
		const h = makeLoop();
		const { deps } = depsFor(h);
		const host = createBrowserHost(deps, ['probe'], [v2Pack((a) => { api = a; })]);
		expect(api!.mobs.spawn('zed', 260.5, 21, 260.5)).toBe(-1);
		const seen: string[] = [];
		deps.mobs = { spawn: () => 7, move: () => undefined, hurt: () => undefined, remove: () => undefined, clear: (pack) => { seen.push(`clear:${pack}`); } };
		deps.fx = { shot: () => undefined, puff: () => { seen.push('puff'); }, blast: () => undefined, cracks: () => undefined, clearCracks: (p) => { seen.push(`cracks:${p}`); } };
		deps.sound = { play: (pack, name) => { seen.push(`sound:${pack}:${name}`); } };
		expect(api!.mobs.spawn('zed', 260.5, 21, 260.5)).toBe(7);
		api!.fx.puff(1, 2, 3);
		api!.sound.play('tnt');
		host.setPackEnabled('probe', false);
		expect(seen).toEqual(['puff', 'sound:probe:tnt', 'clear:probe', 'cracks:mod:probe:']);
	});

	it('ports given in the deps are used: spawn gives the port\'s id, the pack name is the caller\'s, x is canonical, and loseTreasure forwards the note', () => {
		let api: ModApi | undefined;
		const h = makeLoop();
		const { deps } = depsFor(h);
		const calls: unknown[][] = [];
		deps.mobs = { spawn: (...a) => { calls.push(['spawn', ...a]); return 41; }, move: () => undefined, hurt: () => undefined, remove: () => undefined, clear: () => undefined };
		deps.markers = { set: (...a) => { calls.push(['marker', ...a]); } };
		deps.loseTreasure = (_p, cells, note) => { calls.push(['lose', cells.length, note]); return true; };
		const host = createBrowserHost(deps, ['probe'], [v2Pack((a) => { api = a; })]);
		expect(api!.mobs.spawn('zed', 260.5, 21, 260.5, { yaw: 2 })).toBe(41);
		api!.markers.set('g', { x: 5, z: 6, label: 'Gate', color: '#9040d0' });
		expect(api!.loseTreasure(0, [{ x: 1, y: 2, z: 3 }], { note: 'Careful.' })).toBe(true);
		expect(api!.loseTreasure(0, [{ x: 1, y: 2, z: 3 }])).toBe(true);
		expect(calls).toEqual([
			['spawn', 'probe', 'zed', 260.5, 21, 260.5, 2],
			['marker', 'probe:g', { x: 5, z: 6, label: 'Gate', color: '#9040d0' }],
			['lose', 1, 'Careful.'],
			['lose', 1, undefined],
		]);
		host.dispose();
	});
});
