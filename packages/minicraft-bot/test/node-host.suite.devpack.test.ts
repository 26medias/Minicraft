// Spec C section 7.2 (C2a.4): the Node host is the third implementation of the Mod API. The shared suite of src/mods/api-suite.ts runs on it, over the
// in-memory loopback link, and reads what the host sent through `decodeFrames` (the browser's decode path). Run by `vitest.devpack.config.ts`: the suite
// uses the test pack's blocks.
//
// The solo suite (`runApiSuite`) has ONE local player with id 0, so its rig builds a SOLO-flavoured HostCore (roster = [me()]) over the real NodePort,
// feed, drawn state and chunk windows. The roster suite (`runRosterSuite`) runs on the real `createNodeHost`.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { World } from '../../../src/engine/world/world';
import { ChunkOverlay } from '../../../src/engine/world/overlay';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import { ACTIVE_PACKS } from '../../../src/mods/registry';
import { runApiSuite, runRosterSuite, SUITE_V2_ROWS, type MultiRig, type RigOpts, type SuiteRig } from '../../../src/mods/api-suite';
import { HostCore, type CoreEnv } from '../../../src/mods/host-core';
import { ModsStore, type ModHost } from '../../../src/mods/host-browser';
import { clearDrawn, createModApi, worldReads } from '../../../src/mods/api';
import { createLoopback } from '../../../src/mods/loopback';
import { decodeFrames } from '../../../src/mods/decode-frames';
import { createPortRecorder } from '../../../src/mods/port-recorder';
import { kingdomBox, TREASURE_ID } from '../../../src/net/kingdom-box';
import type { EditKind, ModApi, ModInstance, ModPlayer, PackDef } from '../../../src/mods/types';
import { ChunkWindows } from '../src/chunk-window';
import { DrawnState } from '../src/drawn-state';
import { createNodeFeed } from '../src/node-feed';
import { createNodeHost } from '../src/node-host';
import { createFakeHost } from '../../../src/mods/host-fake';
import { NodePort } from '../src/node-port';
import { makeFakeSession } from './node-port.helpers';

const probe = ACTIVE_PACKS.find((p) => p.name === 'probe')!;
const STONE = BLOCK_BY_NAME['stone'].id, BEDROCK = BLOCK_BY_NAME['bedrock'].id;
const GROUND = 20;

/** The cases the Node host cannot run: it has no inventory, no aim, no hotbar, no solo treasure bar and no edit guard (spec C section 7.2). */
const SKIPPED = [
	'refuses when the editGuard says no',
	'me() is the one player (id 0, key = name); players() lists him; onJoin ran once with him',
	'count maps a variant name to its item; unknown names and other players read 0',
	'aim, researchLevel and hasResearch',
	'give refuses: unknown name, air, counts that are not positive integers, another player, the treasure (always), a pack that is off',
	'give with hotbar: the first EMPTY slot, never an occupied one; a full bar keeps the inventory count only',
	'treasure() is null until the player places one, then its cell; another player reads null',
	'treasure() hands out a copy',
	'a mod write onto the treasure cell stays refused, old id or new (A11): setBlock and setBlocks',
	'loseTreasure writes ONLY the given cells to air, returns the block to the player, and treasure() is null',
	'loseTreasure is false, and writes nothing, when the treasure is not among the cells, nothing is placed, or the player is not 0',
	'loseTreasure accepts 4096 cells (more than the 2048 of a tick) and refuses 4097 without writing',
	'loseTreasure keeps the other write refusals: bedrock, an unloaded chunk, the edit guard, a malformed cell',
	'loseTreasure with a STALE treasure (the cell no longer holds it) writes nothing, forgets the treasure and returns false',
	'a lost treasure can be placed again: treasure() follows',
	"loseTreasure with a note: the engine's one toast ends with the note (the whole toast is cut at 120 characters); no note, no extra text",
] as const;

function loadFlat(world: World, cx: number, cz: number): void {
	const c = world.ensureChunk(cx, cz);
	c.blocks.fill(0);
	c.blocks.fill(STONE, 256, GROUND * 256);
	c.blocks.fill(BEDROCK, 0, 256);
	c.lights.fill(0);
	c.liquidFrontier.clear();
}

/** Copies a freshly decoded recorder into the persistent one the suite holds (the suite reads `rig.rec.x` each time, never a copy). */
function replace<T>(into: T[], from: readonly T[]): void {
	into.length = 0;
	into.push(...from);
}

// ---- the solo-flavoured rig: the lone player has id 0 ----

export function nodeRig(opts: RigOpts = {}): SuiteRig {
	const hooks: ModInstance = {};
	let api: ModApi | undefined, inits = 0;
	const instance: ModInstance = {
		tick: (d) => hooks.tick?.(d), onBlockEdit: (e) => hooks.onBlockEdit?.(e), onTracked: (e) => hooks.onTracked?.(e),
		onCraft: (e) => hooks.onCraft?.(e), onJoin: (p) => hooks.onJoin?.(p), onLeave: (p, why) => hooks.onLeave?.(p, why), dispose: () => hooks.dispose?.(),
	};
	const pack: PackDef = { ...probe, ...SUITE_V2_ROWS, name: opts.packName ?? 'probe', rules: () => ({ init: (a) => { api = a; inits++; return instance; } }) };
	const wraps = opts.wraps === true;
	const seed = opts.seed ?? 1;
	const world = wraps ? new World(seed, { height: 256, genVersion: 3, saveVersion: 3 }) : new World(seed);
	world.overlay = new ChunkOverlay();          // the world model of a joined host always has one (WorldCore); the feed builds its table from it
	if (!wraps) loadFlat(world, 16, 16);
	const { link, server } = createLoopback(world);
	const session = makeFakeSession(world);
	const drawn = new DrawnState();
	const log: string[] = [];
	const clock = { ms: 0 };
	const body = { x: 260.5, y: GROUND, z: 260.5 };
	const me = (): ModPlayer => ({ id: 0, key: 'Player', name: 'Player', x: world.canonX(body.x), y: body.y, z: body.z });
	const port = new NodePort({
		mod: pack.name, packs: [pack], world, link, drawn, roster: () => [me()], state: (id) => (id === 0 ? { research: new Set<string>(), away: false } : null),
		zones: () => [], treasure: () => null, nowMs: () => clock.ms, log: () => {}, boxCap: opts.boxCap ?? 260, me, trace: (l) => log.push(l),
	});

	// What the suite calls with and without an option: the wire carries a value for each, so the rig remembers which calls named one.
	const given = { puff: [] as Array<{ color: boolean; n: boolean }>, blast: [] as boolean[], sound: [] as boolean[] };
	const fx = port.fx!, sound = port.sound!;
	const puff = fx.puff, blast = fx.blast, play = sound.play;
	fx.puff = (x, y, z, o) => { given.puff.push({ color: o.color !== undefined, n: o.n !== undefined }); puff(x, y, z, o); };
	fx.blast = (x, y, z, r) => { given.blast.push(r !== undefined); blast(x, y, z, r); };
	sound.play = (p, name, at, gain, to) => { given.sound.push(gain !== undefined); play(p, name, at, gain, to); };

	const windows = new ChunkWindows(world);
	windows.setAnchors(new Map([['me', { x: 264, z: 264 }]]));           // the arena is inside the window: its edits reach the pack
	const feed = createNodeFeed(session, windows, { ownAuthor: 0 });

	const mods = new ModsStore();
	const store = mods.io;
	const out = { given: [] as { item: string; count: number; hotbar: boolean }[], toasts: [] as { text: string; merge?: string }[], clearedToasts: [] as string[], lines: new Map<string, string | null>(), bars: new Map<string, number | null>(), saves: 0, dirty: 0, enabled: [] as [string, boolean][] };
	const env: CoreEnv = {
		packs: [pack], seed,
		nowMs: () => clock.ms,
		markDirty: () => { out.dirty++; },
		store: {
			load: (p, s) => store.load(p, s),
			save: (p, r, s) => { out.saves++; store.save(p, r, s); },
			setEnabled: (p, on) => { out.enabled.push([p, on]); store.setEnabled(p, on); },
		},
		hud: {
			setLine: (m, t) => { log.push(`hud.setLine:${m}:${t}`); out.lines.set(m, t); },
			setBar: (m, f) => { log.push(`hud.setBar:${m}:${f}`); out.bars.set(m, f); },
			row: {
				line: (_m, row, text, o, pid = 0) => port.hud(pid, { c: 'hl', row, text, color: o.color ?? null, big: o.big === true }),
				bar: (_m, row, f, o, pid = 0) => port.hud(pid, { c: 'hb', row, fraction: f, color: o.color ?? null }),
			},
			clearRows: (m) => { log.push(`hud.clearRows:${m}`); port.hud(0, { c: 'hc' }); },
			clearPlayer: (m, pid) => { log.push(`hud.clearPlayer:${m}:${pid}`); port.hud(pid, { c: 'hc' }); },
		},
		toast: (text, o) => port.toast(0, text, o?.merge),
		clearToasts: (m, pid) => { if (pid === undefined) out.clearedToasts.push(m); },
		clearDrawn: (p) => clearDrawn(p, port, port.markerPort),
		markers: () => port.markerList(),
		beginTick: () => port.beginTick(),
		me,
		world: feed.binding,
		createApi: (ctx) => createModApi(port, ctx),
	};
	const core = new HostCore(env, opts.on === false ? [] : [pack.name]);

	// ---- reading back what the host sent ----
	const recNow = createPortRecorder({ packs: [pack], boxCap: Number.MAX_SAFE_INTEGER });
	const rec = recNow.rec;
	const liveMobs = recNow.liveMobs;
	let tickNo = 0, decodedFrames = -1;
	const sync = (): void => {
		port.flush(++tickNo);
		if (server.frames.mods.length === decodedFrames) return;
		decodedFrames = server.frames.mods.length;
		const d = decodeFrames(server.frames.mods, pack);
		// An option the call did not name is not on the wire as "absent": put it back by the order of the calls.
		let ip = 0, ib = 0, is = 0;
		const fxs = d.rec.fx.map((e) => {
			if (e.op === 'puff') { const g = given.puff[ip++]; const { color, n, ...rest } = e; return { ...rest, ...(g.color ? { color } : {}), ...(g.n ? { n } : {}) }; }
			if (e.op === 'blast') { const g = given.blast[ib++]; const { radius, ...rest } = e; return g ? { ...rest, radius } : rest; }
			return e;
		});
		const sounds = d.rec.sounds.map((s) => { const g = given.sound[is++]; const { gain, ...rest } = s; return g ? { ...rest, gain } : rest; });
		replace(rec.mobs, d.rec.mobs);
		replace(rec.fx, fxs as typeof rec.fx);
		replace(rec.sounds, sounds as typeof rec.sounds);
		rec.markers.clear(); for (const [k, v] of d.rec.markers) rec.markers.set(k, v);
		rec.hud.clear(); for (const [k, v] of d.rec.hud) rec.hud.set(k, v);
		rec.hudBy.clear(); for (const [k, v] of d.rec.hudBy) rec.hudBy.set(k, v);
		liveMobs.clear(); for (const [k, v] of d.liveMobs) liveMobs.set(k, v);
		replace(out.given, d.extras.gives);
		replace(out.toasts, d.extras.toasts);
	};

	let listeners = 0;
	const add = world.addEditListener.bind(world);
	world.addEditListener = (fn) => {
		listeners++;
		const off = add(fn);
		let done = false;
		return () => { if (!done) { done = true; listeners--; off(); } };
	};
	// The listener count is read before the pack starts only when `on` is false; the feed attaches in the HostCore constructor above, so count what is live.
	const host: ModHost = {
		step: (dt) => { core.step(dt); sync(); },
		setPackEnabled: (n, on) => { core.setPackEnabled(n, on); sync(); },
		notifyCraft: (p, r, k) => core.notifyCraft(p, r, k),
		notifyCode: (p, t) => core.notifyCode(p, t),
		dispose: () => { core.dispose(); sync(); },
		enabledPacks: () => core.enabledPacks(),
		markers: () => core.markers(),
		get stats() { return core.stats; },
	};
	const lacking = (what: string) => () => { throw new Error(`the Node host has no ${what}: the suite must skip this case`); };
	return {
		caps: new Set(),
		host, core, api: () => api!, height: world.height, hooks, inits: () => inits,
		// A write of "the engine" (another author). The server would sequence it and the overlay would hold it: the rig does the same.
		edit: (x, y, z, id, kind: EditKind | null) => {
			if (kind === null) world.setBlock(x, y, z, id); else world.withKind(kind, () => world.setBlock(x, y, z, id));
			world.overlay!.set(world.canonX(x), y, z, id, 0, 0);
		},
		flow: (x, y, z, id) => world.setBlockFlow(x, y, z, id, 1),
		get: (x, y, z) => worldReads(world).read(world.canonX(x), y, z),
		chunks: () => [...world.allChunks()].length,
		listeners: () => listeners,
		movePlayer: lacking('player to move'), setCount: lacking('inventory'), setResearch: lacking('research'), setAim: lacking('aim'), guard: lacking('edit guard'),
		placeTreasure: lacking('solo treasure'), treasureToasts: lacking('solo treasure'), staleTreasure: lacking('solo treasure'), hotbar: lacking('hotbar'), setHotbar: lacking('hotbar'),
		get rec() { sync(); return rec; },
		get liveMobs() { sync(); return liveMobs; },
		log,
		get out() { sync(); return out; },
	};
}

runApiSuite('node host', nodeRig, { expectSkipped: SKIPPED.length });

describe('node host: the skipped cases are exactly the ones that need a capability it lacks', () => {
	it('every name in SKIPPED is a case of the suite, written in a `needs([...])` call', () => {
		const src = readFileSync(join(__dirname, '../../../src/mods/api-suite.ts'), 'utf8');
		const named = [...src.matchAll(/needs\(\[[^\]]*\], (['"`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2].replace(/\\'/g, "'"));
		expect([...named].sort()).toEqual([...SKIPPED].sort());
	});
});

// ---- the roster suite, on the real createNodeHost ----

export function nodeMultiRig(): MultiRig {
	const hooks: ModInstance = {};
	let api: ModApi | undefined, onInit: ((a: ModApi) => void) | null = null;
	const instance: ModInstance = {
		tick: (d) => hooks.tick?.(d), onJoin: (p) => hooks.onJoin?.(p), onLeave: (p, why) => hooks.onLeave?.(p, why), dispose: () => hooks.dispose?.(),
	};
	const pack: PackDef = { ...probe, ...SUITE_V2_ROWS, rules: () => ({ init: (a) => { api = a; onInit?.(a); return instance; } }) };
	const world = new World(3, { height: 256, genVersion: 3, saveVersion: 3 });
	world.overlay = new ChunkOverlay();
	const { link, server } = createLoopback(world);
	const session = makeFakeSession(world);
	const log: string[] = [];
	const inventory = new Map<number, Record<string, number>>();
	const who = new Map<number, { key: string; name: string }>();
	const host = createNodeHost(session, link, {
		mod: 'probe', packs: [pack], nowMs: () => 0, log: () => {}, trace: (l) => log.push(l),
		count: (id, item) => inventory.get(id)?.[item] ?? 0,
	});
	let next = 1, n = 0, decoded = -1;
	const rec = createPortRecorder({ packs: [pack], boxCap: Number.MAX_SAFE_INTEGER });
	const sync = (): void => {
		host.port.flush(++n);
		if (server.frames.mods.length === decoded) return;
		decoded = server.frames.mods.length;
		const d = decodeFrames(server.frames.mods, pack);
		replace(rec.rec.mobs, d.rec.mobs); replace(rec.rec.fx, d.rec.fx); replace(rec.rec.sounds, d.rec.sounds);
		rec.rec.markers.clear(); for (const [k, v] of d.rec.markers) rec.rec.markers.set(k, v);
		rec.rec.hud.clear(); for (const [k, v] of d.rec.hud) rec.rec.hud.set(k, v);
	};
	const edit = (x: number, y: number, z: number, id: number, kind: EditKind | null): void => {
		if (kind === null) world.setBlock(x, y, z, id); else world.withKind(kind, () => world.setBlock(x, y, z, id));
		world.overlay!.set(world.canonX(x), y, z, id, 0, 0);
		// The server plays its part: a kingdom ends when its treasure cell stops being a treasure.
		if (id !== TREASURE_ID) for (const k of session.kingdoms.all()) if (k.x === world.canonX(x) && k.y === y && k.z === z) { session.kingdoms.remove(k.owner); session.emit('kingdom'); }
	};
	return {
		host: host.core, core: host.core, api: () => api!, hooks,
		onInit: (fn) => { onInit = fn; },
		setPackOn: (on) => host.core.setPackEnabled('probe', on),
		addPlayer: (o) => {
			const id = next++;
			who.set(id, { key: o.key ?? o.name.toLowerCase(), name: o.name });
			host.join({ id, key: who.get(id)!.key, name: o.name, x: o.x ?? 260.5, y: o.y ?? GROUND, z: o.z ?? 260.5, research: [], away: false, serverId: id });
			return id;
		},
		removePlayer: (id, why) => host.leave(id, why ?? 'exit'),
		setAway: (id, away) => host.update(id, { away }),
		movePlayer: (id, x, y, z) => host.update(id, { x, y, z }),
		setCount: (id, item, count) => { inventory.set(id, { ...(inventory.get(id) ?? {}), [item]: count }); },
		setResearch: (id, ids) => host.update(id, { research: ids }),
		refuseScope: (scope) => session.emit('refused', scope, 'x', 'scope-full'),
		hudOf: (id) => { sync(); return decodeFrames(server.frames.mods, pack, id).hudOf(0); },
		toastsOf: (id) => { sync(); return decodeFrames(server.frames.mods, pack, id).extras.toasts; },
		givenTo: (id) => { sync(); return decodeFrames(server.frames.mods, pack, id).extras.gives; },
		soundsFor: (id) => { sync(); return decodeFrames(server.frames.mods, pack, id).rec.sounds; },
		loadChunk: (cx, cz) => loadFlat(world, cx, cz),
		edit,
		placeTreasure: (x, y, z, playerId) => {
			edit(x, y, z, TREASURE_ID, 'place');
			const p = who.get(playerId)!;
			const cx = world.canonX(x);
			session.kingdoms.upsert({ owner: p.key, name: p.name, skin: '', x: cx, y, z, box: kingdomBox(cx, y, z, world.height), created: 0 });
		},
		get rec() { sync(); return rec.rec; },
		log,
	};
}

runRosterSuite('node host', nodeMultiRig);

// ---- the same calls, the same drawing: the Node host against the fake host ----

describe('node host: a seeded random call sequence draws what the fake host draws', () => {
	/** mulberry32: the same stream for both hosts. */
	const stream = (seed: number) => {
		let a = seed >>> 0;
		return () => {
			a = (a + 0x6d2b79f5) >>> 0;
			let t = a;
			t = Math.imul(t ^ (t >>> 15), t | 1);
			t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
	};
	/** A multiple of 0.01: the wire rounds to 0.01, so equal inputs give equal records. */
	const cent = (r: () => number, lo: number, hi: number) => Math.round((lo + r() * (hi - lo)) * 100) / 100;

	/** 200 calls over mobs, fx, markers, HUD and toasts. A pose always changes (the node host sends no `mm` for a frozen mob), and a cleared thing is not cleared twice. */
	function drive(api: ModApi, seed: number): void {
		const r = stream(seed);
		const live: number[] = [];
		const pose = new Map<number, number>();
		let cracked = false;
		const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
		for (let i = 0; i < 200; i++) {
			const roll = r();
			if (roll < 0.14) {
				const id = api.mobs.spawn(pick(['zed', 'beam']), cent(r, 250, 270), cent(r, 20, 30), cent(r, 250, 270), r() < 0.5 ? { yaw: cent(r, -3, 3), ...(r() < 0.5 ? { tint: pick(['#ff8a00', '#3a5bff']) } : {}) } : undefined);
				if (id >= 0) { live.push(id); pose.set(id, 0); }
			} else if (roll < 0.30 && live.length > 0) {
				const id = pick(live);
				const k = (pose.get(id) ?? 0) + 1;
				pose.set(id, k);
				api.mobs.move(id, 250 + k * 0.01, 22, 255, cent(r, -3, 3));
			} else if (roll < 0.34 && live.length > 0) api.mobs.hurt(pick(live));
			else if (roll < 0.40 && live.length > 0) {
				const id = pick(live);
				live.splice(live.indexOf(id), 1);
				api.mobs.remove(id, r() < 0.5 ? 'puff' : 'silent');
			} else if (roll < 0.41) { api.mobs.clear(); live.length = 0; }
			else if (roll < 0.47) api.fx.shot({ x: cent(r, 250, 270), y: 22, z: 255 }, { x: cent(r, 250, 270), y: 22, z: 260 }, { speed: cent(r, 5, 30), look: 'pebble', ...(r() < 0.5 ? { arc: cent(r, 1, 6) } : {}) });
			else if (roll < 0.53) api.fx.puff(cent(r, 250, 270), 22, 255, r() < 0.5 ? {} : { color: Math.floor(r() * 0xffffff), n: 1 + Math.floor(r() * 12) });
			else if (roll < 0.57) api.fx.blast(cent(r, 250, 270), 22, 255, r() < 0.5 ? undefined : { radius: cent(r, 1, 5) });
			else if (roll < 0.63) {
				if (cracked && r() < 0.4) { api.fx.cracks('treasure', null, 0); cracked = false; }
				else { api.fx.cracks('treasure', [{ x: Math.floor(r() * 16) + 256, y: 22, z: 256 + i }], Math.floor(r() * 10) + (i % 2) * 0); cracked = true; }
			} else if (roll < 0.68) {
				const gain = r() < 0.5 ? undefined : { gain: cent(r, 0, 1) };
				if (r() < 0.5) api.sound.play(pick(['pop', 'tnt']), undefined, undefined, undefined, gain);
				else api.sound.play(pick(['pop', 'tnt']), cent(r, 250, 270), 22, 255, gain);
			}
			else if (roll < 0.74) api.markers.set(pick(['gate0', 'gate1', 'gate2']), r() < 0.3 ? null : { x: cent(r, 0, 500), z: cent(r, 0, 500), label: 'Gate ' + i, color: pick(['#9040d0', '#ff8a00']) });
			else if (roll < 0.84) api.hud.line(0, r() < 0.2 ? null : `Wave ${i}`, { row: pick(['main', 'wave', 'extra']), ...(r() < 0.3 ? { color: '#ff4040' } : {}), ...(r() < 0.3 ? { big: true } : {}) });
			else if (roll < 0.92) api.hud.bar(0, r() < 0.2 ? null : cent(r, 0, 1), { row: pick(['main', 'wave']), ...(r() < 0.3 ? { color: '#40ff40' } : {}) });
			else api.toast(0, `toast ${i}`, r() < 0.5 ? undefined : { merge: pick(['a', 'b']) });
		}
	}

	for (const seed of [1, 7, 20261011]) {
		it(`seed ${seed}: the decoded records are equal (mobs, fx, sounds, markers, HUD rows, toasts)`, () => {
			const node = nodeRig();
			drive(node.api(), seed);
			const pack: PackDef = { ...probe, ...SUITE_V2_ROWS, rules: () => ({ init: () => ({}) }) };
			let fakeApi!: ModApi;
			const fakePack: PackDef = { ...pack, rules: () => ({ init: (a) => { fakeApi = a; return {}; } }) };
			const fake = createFakeHost({ packs: [fakePack], active: ['probe'] });
			fake.loadFlat(16, 16);
			drive(fakeApi, seed);
			expect(node.rec.mobs).toEqual(fake.rec.mobs);
			expect(node.rec.fx).toEqual(fake.rec.fx);
			expect(node.rec.sounds).toEqual(fake.rec.sounds);
			expect([...node.rec.markers]).toEqual([...fake.rec.markers]);
			expect([...node.rec.hud]).toEqual([...fake.rec.hud]);
			expect(node.out.toasts).toEqual(fake.out.toasts);
			expect([...node.liveMobs.keys()]).toEqual([...fake.liveMobs.keys()]);
			expect(node.rec.mobs.length).toBeGreaterThan(20);              // the sequence did draw things
		});
	}
});
