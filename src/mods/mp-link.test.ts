// Spec C section 8 (plan C3a.2): the browser link. These tests run the real createModDrawing over spy engine objects.
import { describe, it, expect } from 'vitest';
import { buildMpLink, MpModLink, type LinkDeps } from './mp-link';
import { createModDrawing, type MobDraw } from './mod-drawing';
import { packByName } from './registry';
import { SLEEPING_TOAST, AWAKE_TOAST, SLEEPING_LINE_FRIEND } from './mp-text';
import type { ModMsg } from '../net/protocol';

const siege = packByName('siege');
const ME = 1;

type RigOpts = { on?: boolean; mods?: string[] | undefined; hosts?: string[] | undefined; research?: string[]; link?: boolean };

/**
 * linkRig(opts) builds an MpModLink over spy ports and a controllable clock. The drawing is the real createModDrawing over spy engine
 * objects, so the id map and the tint reach the renderer port as in the game. `calls` counts every call the link makes on a dependency.
 */
function linkRig(opts: RigOpts = {}) {
	let t = 0;
	let calls = 0;
	let nextId = 100;
	const sent: Record<string, any>[] = [];
	const sentTimes: number[] = [];
	const spawned: { model: string; x: number; y: number; z: number; yaw: number; tint: string | undefined; rid: number }[] = [];
	const moves: { id: number; x: number; atMs: number }[] = [];
	const hurts: number[] = [];
	const removed: { id: number; how: string }[] = [];
	const hudLines: { mod: string; text: string | null; opts: unknown }[] = [];
	const hudBars: { mod: string; f: number | null; opts: unknown }[] = [];
	const hudCleared: string[] = [];
	const toasts: { text: string; merge?: string }[] = [];
	const given: { item: string; count: number; hotbar: boolean }[] = [];
	const cracks: { key: string; cells: unknown; stage: number }[] = [];
	const crackPrefixes: string[] = [];
	const shots: unknown[] = [], puffs: unknown[] = [], blasts: unknown[] = [], sounds: { name: string; gain: number | undefined }[] = [];
	const order: string[] = [];
	const marked: string[] = [];
	let regrants = 0, packOffs = 0, cleared = 0, prepared = 0;
	const tick = <A extends unknown[], R>(f: (...a: A) => R) => (...a: A): R => { calls++; return f(...a); };

	const mobs: MobDraw = {
		registerModel: () => undefined,
		spawn: (model, x, y, z, yaw, tint) => { const rid = nextId++; order.push('spawn'); spawned.push({ model, x, y, z, yaw, tint, rid }); return rid; },
		move: (id, x) => { moves.push({ id, x, atMs: t }); },
		hurt: (id) => { hurts.push(id); },
		remove: (id, how) => { removed.push({ id, how }); },
		update: () => undefined, warm: () => undefined, dispose: () => undefined,
	};
	const drawing = createModDrawing({
		packs: [siege],
		makeMobs: () => mobs,
		warm: () => undefined,
		particles: {
			spawnPuff: (...a) => { puffs.push(a); },
			spawnBlast: (...a) => { blasts.push(a); },
			spawnShot: (p) => { shots.push(p); },
		},
		cracks: {
			setGroup: (key, cells, stage) => { cracks.push({ key, cells, stage }); },
			clearGroup: (key) => { cracks.push({ key, cells: null, stage: 0 }); },
			clearPrefix: (p) => { crackPrefixes.push(p); },
		},
		audio: () => ({
			at: (name, _x, _y, _z, _r, gain) => { sounds.push({ name, gain }); },
			local: (name, gain) => { sounds.push({ name, gain }); },
			boomNow: () => undefined, registerSynths: () => undefined, clearSynths: () => undefined,
		}),
	});
	const realClear = drawing.ports.mobs.clear;
	drawing.ports.mobs.clear = (pack) => { cleared++; realClear(pack); };
	const realPrepare = drawing.prepare;
	drawing.prepare = (names) => { prepared++; order.push('prepare'); realPrepare(names); };

	const deps: LinkDeps = {
		welcome: { you: ME, mods: 'mods' in opts ? opts.mods : ['siege'], hosts: 'hosts' in opts ? opts.hosts : ['siege'] },
		packs: [siege],
		send: tick((msg: object) => { sent.push(msg as Record<string, any>); sentTimes.push(t); return true; }),
		drawing,
		hud: {
			setLine: tick((mod, text, o) => { hudLines.push({ mod, text, opts: o }); }),
			setBar: tick((mod, f, o) => { hudBars.push({ mod, f, opts: o }); }),
			clearMod: tick((mod) => { hudCleared.push(mod); }),
		},
		toast: tick((text, o) => { toasts.push(o === undefined ? { text } : { text, merge: o.merge }); }),
		give: tick((item, count, hotbar) => { given.push({ item, count, hotbar }); return true; }),
		regrantTreasure: tick(() => { regrants++; }),
		onPackOff: tick(() => { packOffs++; }),
		research: tick(() => opts.research ?? []),
		markCrafted: tick((recipe) => { marked.push(recipe); }),
		nowMs: () => t,
	};
	const link = opts.link === false ? (null as unknown as MpModLink) : new MpModLink(deps);
	if (opts.link !== false && opts.on !== undefined) link.setSwitch(opts.on);
	const rig = {
		link, deps, sent, sentTimes, marked, spawned, moves, hurts, removed, hudLines, hudBars, hudCleared, toasts, given, cracks, crackPrefixes, shots, puffs, blasts, sounds, order,
		get regrants() { return regrants; }, get packOffs() { return packOffs; }, get cleared() { return cleared; }, get prepared() { return prepared; },
		advance: (ms: number) => { t += ms; },
		advanceTo: (ms: number) => { t = ms; },
		now: () => t,
		/** How many calls the link made on its dependencies (a listener, a send, a draw, a toast). */
		listeners: () => calls,
		/** The `mod-up state` messages sent so far. */
		states: () => sent.filter((m) => m.kind === 'state'),
	};
	return rig;
}

const spawn = (id = 1, n = 1): ModMsg => ({ t: 'mod', mod: 'siege', n, ev: [['ms', id, 'zombie', 10, 64, 10, 0, null]] });
const frame = (n: number, ev: unknown[], to?: number): ModMsg => (to === undefined ? { t: 'mod', mod: 'siege', n, ev } : { t: 'mod', mod: 'siege', n, to, ev });

describe('MpModLink', () => {
	it('draws nothing and keeps no mob while the player switch is off', () => {
		const r = linkRig({ on: false });
		r.deps.drawing.prepare(['siege']);                          // the renderer exists (another path built it): the link itself must still draw nothing
		r.link.onFrame(spawn());
		expect(r.spawned).toEqual([]);
		expect(r.link.debugState().mobs).toBe(0);
	});

	it('ignores a pack the world does not list', () => {
		const r = linkRig({ on: true, mods: [] });
		r.deps.drawing.prepare(['siege']);
		r.link.onFrame(spawn());
		expect(r.spawned).toEqual([]);
	});

	it('ignores a frame of another mod', () => {
		const r = linkRig({ on: true });
		r.link.onFrame({ ...spawn(), mod: 'other' });
		expect(r.spawned).toEqual([]);
	});

	it('a mod-reset clears the drawings and sends the state with fresh: true', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(spawn());
		r.link.onReset();
		expect(r.cleared).toBe(1);
		expect(r.link.debugState().mobs).toBe(0);
		expect(r.sent.at(-1)).toMatchObject({ t: 'mod-up', mod: 'siege', kind: 'state', data: { on: true, fresh: true } });
	});

	it('a mod-reset sends fresh: true also with the switch off, and the state after it is not fresh', () => {
		const r = linkRig({ on: false });
		r.link.onReset();
		expect(r.sent.at(-1)).toMatchObject({ kind: 'state', data: { on: false, fresh: true } });
		r.advance(1000);
		r.link.setAway(true);
		expect(r.sent.at(-1)).toMatchObject({ kind: 'state', data: { away: true, fresh: false } });
	});

	it('re-grants on its own kingdom-gone, with the switch off', () => {
		const r = linkRig({ on: false });
		r.link.onKingdomGone('noah', 'noah');
		expect(r.regrants).toBe(1);
		r.link.onKingdomGone('friend', 'noah');                        // someone else's kingdom: no grant
		expect(r.regrants).toBe(1);
	});

	it('a lo event shows no toast in the link, with the switch on or off: main.ts takes it out and the treasure glue shows the one toast', () => {
		for (const on of [false, true]) {
			const r = linkRig({ on });
			r.link.onFrame({ t: 'mod', mod: 'siege', n: 2, to: 1, ev: [['lo', 'Your treasure fell!']] });
			r.link.onFrame(frame(3, [['lo', 'Yours']]));
			expect(r.toasts).toEqual([]);
		}
	});

	it('with the switch off every frame is dropped: toast, give, hud and sound frames are dropped', () => {
		const r = linkRig({ on: false });
		r.link.onFrame(frame(1, [['to', 'Hi', null], ['gv', 'bone', 2, false], ['hl', 'wave', 'Wave 1', null, false], ['hb', 'wave', 0.5, null], ['sd', 'pop', null, 1]], ME));
		r.link.onFrame(frame(2, [['sd', 'pop', null, 1], ['mk', 'g', [1, 2, 'Gate', '#ff8a00']], ['fc', 'k', [[1, 2, 3]], 1], ['fb', 1, 2, 3, 4]]));
		expect(r.toasts).toEqual([]);
		expect(r.given).toEqual([]);
		expect(r.hudLines).toEqual([]);
		expect(r.hudBars).toEqual([]);
		expect(r.sounds).toEqual([]);
		expect(r.cracks).toEqual([]);
		expect(r.blasts).toEqual([]);
		expect(r.link.debugState()).toMatchObject({ markers: 0, cracks: 0 });
	});

	it('gv obeys resolveGive: an unknown item is not given', () => {
		const r = linkRig({ on: true });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 3, to: 1, ev: [['gv', 'treasure_block', 1, false], ['gv', 'bone', 2, false], ['gv', 'no_such_block', 1, true], ['gv', 'bone', 0, false]] });
		expect(r.given).toEqual([{ item: 'bone', count: 2, hotbar: false }]);
	});

	it('the server cuts `to` before the relay: HUD, toast and give events in a frame with no `to` are for this player and apply', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(1, [['hl', 'wave', 'W', null, false], ['to', 'Hi', null], ['gv', 'bone', 2, false]]));   // no `to`: as the real relay sends it
		r.link.onFrame(frame(2, [['ms', 5, 'zombie', 1, 2, 3, 0, null], ['mk', 'g', [1, 2, 'Gate', '#ff8a00']]], ME));   // a `to` that is mine still works
		expect(r.hudLines).toHaveLength(1);
		expect(r.toasts).toEqual([{ text: 'Hi' }]);
		expect(r.given).toEqual([{ item: 'bone', count: 2, hotbar: false }]);
		expect(r.spawned).toHaveLength(1);
		expect(r.link.debugState().markers).toBe(1);
	});

	it('a frame for another player is dropped whole', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(1, [['to', 'Not for me', null], ['gv', 'bone', 2, false], ['hl', 'wave', 'W', null, false]], 2));
		expect(r.toasts).toEqual([]);
		expect(r.given).toEqual([]);
		expect(r.hudLines).toEqual([]);
	});

	it('applies moves at exact 100 ms steps although the frames arrive with 30 ms of jitter', () => {
		const r = linkRig({ on: true });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 0, ev: [['ms', 1, 'zombie', 0, 64, 0, 0, null]] });
		const arrivals = new Map([[0, 1], [130, 2], [190, 3], [330, 4], [400, 5], [520, 6]]);   // arrival ms -> tick n; the host sends one every 100 ms, the network adds up to 30 ms of jitter
		for (let t = 0; t <= 900; t += 10) {
			r.advanceTo(t);
			const n = arrivals.get(t);
			if (n !== undefined) r.link.onFrame({ t: 'mod', mod: 'siege', n, ev: [['mm', 1, n * 2, 64, 0, 0]] });
			r.link.update(0);
		}
		const gaps = r.moves.slice(1).map((m, i) => m.atMs - r.moves[i].atMs);
		expect(gaps.length).toBeGreaterThanOrEqual(5);
		for (const g of gaps) expect(g).toBeGreaterThanOrEqual(90);   // the clock steps in 10 ms; every gap is 100 ms within one step
		for (const g of gaps) expect(g).toBeLessThanOrEqual(110);
		expect(r.moves.map((m) => m.x)).toEqual([2, 4, 6, 8, 10, 12]);   // in tick order
	});

	it('a move is not applied on arrival: it waits for its time', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(0, [['ms', 1, 'zombie', 0, 64, 0, 0, null]]));
		r.link.onFrame(frame(1, [['mm', 1, 5, 64, 0, 0]]));
		r.link.update(0);
		expect(r.moves).toEqual([]);
		r.advanceTo(99);
		r.link.update(0);
		expect(r.moves).toEqual([]);
		r.advanceTo(200);   // anchor = 0 + 100 - 0 = 100; tick 1 is due at 200
		r.link.update(0);
		expect(r.moves).toHaveLength(1);
	});

	it('a frame far from its nominal time sets the anchor again: the next ticks keep 100 ms steps from there', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(0, [['ms', 1, 'zombie', 0, 64, 0, 0, null]]));
		r.advanceTo(2000);                                          // 2 s of silence (a stall), then tick 1 arrives
		r.link.onFrame(frame(1, [['mm', 1, 1, 64, 0, 0]]));
		r.link.update(0);
		expect(r.moves).toEqual([]);                                // due at 2000 + 100
		r.advanceTo(2100);
		r.link.update(0);
		r.link.onFrame(frame(2, [['mm', 1, 2, 64, 0, 0]]));
		r.advanceTo(2200);
		r.link.update(0);
		expect(r.moves.map((m) => m.atMs)).toEqual([2100, 2200]);
	});

	it('a late frame (after its time but within the drift) is applied at once, and the next one keeps its own time', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(0, [['ms', 1, 'zombie', 0, 64, 0, 0, null]]));   // anchor 100: tick 1 is due at 200, tick 2 at 300
		r.advanceTo(240);                                                       // tick 1 is 40 ms late and tick 2 is 40 ms early
		r.link.onFrame(frame(1, [['mm', 1, 1, 64, 0, 0]]));
		r.link.onFrame(frame(2, [['mm', 1, 2, 64, 0, 0]]));
		r.link.update(0);
		expect(r.moves.map((m) => [m.x, m.atMs])).toEqual([[1, 240]]);          // tick 1 at once, tick 2 not yet
		r.advanceTo(300);
		r.link.update(0);
		expect(r.moves.map((m) => [m.x, m.atMs])).toEqual([[1, 240], [2, 300]]);
	});

	it('a pack that leaves mods clears mobs, HUD rows, markers and cracks, then reports it', () => {
		const r = linkRig({ on: true });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 1, ev: [['ms', 1, 'zombie', 0, 64, 0, 0, null], ['mk', 'gate:noah:0', [1, 2, 'Gate', '#ff8a00']], ['fc', 'treasure:noah', [[1, 2, 3]], 2]] });
		r.link.onFrame({ t: 'mod', mod: 'siege', n: 1, to: 1, ev: [['hl', 'wave', 'Wave 1', null, false]] });
		expect(r.link.debugState()).toMatchObject({ mobs: 1, markers: 1, cracks: 1, hud: ['wave'] });
		r.link.onMods([]);
		expect(r.link.debugState()).toMatchObject({ mobs: 0, markers: 0, cracks: 0, hud: [] });
		expect(r.link.markers()).toEqual([]);
		expect(r.crackPrefixes).toContain('mod:siege:');            // the cracks are really taken down, not only forgotten
		expect(r.hudCleared).toEqual(['siege']);
		expect(r.removed.map((x) => x.how)).toEqual(['silent']);
		expect(r.packOffs).toBe(1);
		r.link.onFrame(spawn(2, 2));                                // and the pack is no longer served
		expect(r.spawned).toHaveLength(1);
	});

	it('a pack that leaves mods while the switch is off clears quietly and does not report', () => {
		const r = linkRig({ on: false });
		r.link.onMods([]);
		expect(r.packOffs).toBe(0);
		expect(r.toasts).toEqual([]);
	});

	it('the same list again changes nothing; the pack coming back is prepared and reported to the host', () => {
		const r = linkRig({ on: true });
		const before = r.sent.length;
		r.link.onMods(['siege']);
		expect(r.sent).toHaveLength(before);
		expect(r.packOffs).toBe(0);
		r.link.onMods([]);
		r.link.onMods(['siege']);
		expect(r.sent.at(-1)).toMatchObject({ kind: 'state', data: { on: true, fresh: true } });
		r.link.onFrame(spawn());
		expect(r.spawned).toHaveLength(1);
	});

	it('builds nothing when welcome.mods is [] or missing, or lists only a pack this build does not know', () => {
		for (const mods of [[], undefined, ['unknown']]) {
			const r = linkRig({ on: true, mods, link: false });
			expect(buildMpLink(r.deps)).toBeNull();
			expect(r.listeners()).toBe(0);
		}
		const ok = linkRig({ mods: ['siege'], link: false });
		const link = buildMpLink(ok.deps);
		expect(link).not.toBeNull();
		expect(ok.listeners()).toBe(0);                             // building makes no call either
		expect(ok.sent).toEqual([]);
	});

	it('with the switch off the link builds no drawing object: prepare runs only when the switch turns on, before the first spawn', () => {
		const r = linkRig({ on: false });
		expect(r.prepared).toBe(0);
		r.link.onFrame(spawn());
		expect(r.prepared).toBe(0);
		r.link.setSwitch(true);
		expect(r.prepared).toBe(1);
		r.link.onFrame(spawn());
		expect(r.order).toEqual(['prepare', 'spawn']);
	});

	it('turning the switch off takes down what was drawn and stops drawing', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(spawn());
		r.link.onFrame(frame(1, [['mk', 'g', [1, 2, 'Gate', '#ff8a00']]]));
		r.link.setSwitch(false);
		expect(r.link.debugState()).toMatchObject({ mobs: 0, markers: 0, on: false });
		expect(r.sent.at(-1)).toMatchObject({ kind: 'state', data: { on: false } });
		r.link.onFrame(spawn(2, 2));
		expect(r.spawned).toHaveLength(1);
	});

	it('an unknown event code and a malformed event do not throw, and the events after them still apply', () => {
		const r = linkRig({ on: true });
		const ev: unknown[] = [['zz', 1, 2], ['ms', 'x'], 'junk', 7, null, [], ['mm', 1], ['ms', 3, 'zombie', 1, 2, 3, 0, null]];
		expect(() => r.link.onFrame(frame(1, ev))).not.toThrow();
		expect(r.link.debugState().mobs).toBe(1);
		expect(() => r.link.onFrame({ t: 'mod', mod: 'siege', n: 2, ev: 'not an array' as unknown as unknown[] })).not.toThrow();
		expect(() => r.link.onFrame({ t: 'mod', mod: 'siege', n: -1, ev: [] })).not.toThrow();
		expect(() => r.link.onFrame({ t: 'mod', mod: 'siege', n: 1.5, ev: [] })).not.toThrow();
		expect(() => r.link.onFrame(null as unknown as ModMsg)).not.toThrow();
	});

	it('a remote edit by 0 (the host) gives no swing and no sound; another player gives both', () => {
		const r = linkRig({ on: true });
		expect(r.link.onRemoteEdit(0)).toEqual({ swing: false, sound: false });
		expect(r.link.onRemoteEdit(2)).toEqual({ swing: true, sound: true });
	});

	it('the first setSwitch sends the state with fresh: true; the next changes are not fresh, and carry research and away', () => {
		const r = linkRig({ research: ['siege_shooters'], on: true });
		expect(r.states()).toHaveLength(1);
		expect(r.states()[0]).toEqual({ t: 'mod-up', mod: 'siege', kind: 'state', data: { on: true, away: false, research: ['siege_shooters'], fresh: true } });
		r.advance(500);
		r.link.setAway(true);
		expect(r.states().at(-1)!.data).toEqual({ on: true, away: true, research: ['siege_shooters'], fresh: false });
		r.link.setAway(true);                                       // no change, no message
		expect(r.states()).toHaveLength(2);
	});

	it('state messages are at most 4 a second after the first; a coalesced change is sent by update, with the last value', () => {
		const r = linkRig({ on: true });
		for (let i = 0; i < 300; i++) { r.link.setAway(i % 2 === 0); r.advance(10); r.link.update(0); }   // 300 changes in 3 s
		const times = r.sentTimes.slice(1);                         // the first state (fresh) is not rate limited
		expect(times.length).toBeGreaterThanOrEqual(8);             // the rate limit lets changes through, it does not block them
		for (let from = 0; from <= 3000; from += 10) expect(times.filter((x) => x >= from && x < from + 1000).length).toBeLessThanOrEqual(4);
		// the last change is not lost: it waits, and update sends it
		r.link.setAway(false);
		r.link.setAway(true);
		r.link.setAway(false);
		r.advanceTo(r.now() + 1500);
		r.link.update(0);
		expect(r.states().at(-1)!.data.away).toBe(false);
		const n = r.states().length;
		r.link.update(0);
		expect(r.states()).toHaveLength(n);                         // nothing more is pending
	});

	it('research in the state is cut to 16 ids of 32 characters', () => {
		const long = 'x'.repeat(50);
		const r = linkRig({ research: Array.from({ length: 40 }, (_, i) => `${long}${i}`), on: true });
		const data = r.states()[0].data;
		expect(data.research).toHaveLength(16);
		for (const id of data.research) expect(id.length).toBeLessThanOrEqual(32);
		expect(JSON.stringify(r.states()[0]).length).toBeLessThan(1024);
	});

	it('a core research in the player\'s list is not in the state, and takes no place in the 16 of the host', () => {
		// Red on: the state sending every id (a pack with 13 or more entries would lose its newest ids once the 4 shapes are learned).
		const pack = Array.from({ length: 16 }, (_, i) => `pack_research_${i}`);
		const r = linkRig({ research: ['shape_2x4', 'shape_4x4', 'shape_4x10', 'shape_10x10', ...pack], on: true });
		expect(r.states()[0].data.research).toEqual(pack);
	});

	it('sendCraft sends mod-up craft; a research craft also sends the state; nothing is sent with the switch off', () => {
		const r = linkRig({ on: true });
		r.advance(2000);
		r.link.sendCraft('siege_pebble_shooter', 'block');
		expect(r.sent.at(-1)).toEqual({ t: 'mod-up', mod: 'siege', kind: 'craft', data: { recipe: 'siege_pebble_shooter', kind: 'block' } });
		const n = r.sent.length;
		r.advance(2000);
		r.link.sendCraft('siege_shooters', 'research');
		expect(r.sent.slice(n).map((m) => m.kind)).toEqual(['craft', 'state']);
		const off = linkRig({ on: false });
		const m = off.sent.length;
		off.link.sendCraft('siege_pebble_shooter', 'block');
		expect(off.sent).toHaveLength(m);
	});

	it('a core research (the Build tab) is the browser\'s own: it is not sent to the host, while a core block craft still is (as before)', () => {
		// Red on: sendCraft sending every research (the siege host would be told a recipe it does not know), or dropping every core craft.
		const r = linkRig({ on: true });
		r.advance(2000);
		const n = r.sent.length;
		r.link.sendCraft('shape_2x4', 'research');
		expect(r.sent).toHaveLength(n);
		r.advance(2000);
		r.link.sendCraft('tnt', 'block');
		expect(r.sent.at(-1)).toEqual({ t: 'mod-up', mod: 'siege', kind: 'craft', data: { recipe: 'tnt', kind: 'block' } });
	});

	it('sendCode sends mod-up code for a code of the pack and takes the text; any other text is not sent and not taken', () => {
		// Red on: sendCode sending every text (an ordinary search would be swallowed), or never sending (the host never hears the code).
		const r = linkRig({ on: true });
		r.advance(2000);
		expect(r.link.sendCode('Small wave')).toBe(true);
		expect(r.sent.at(-1)).toEqual({ t: 'mod-up', mod: 'siege', kind: 'code', data: { text: 'Small wave' } });
		const n = r.sent.length;
		expect(r.link.sendCode('  BIG-wave!! ')).toBe(true);               // the fold: case, spaces and punctuation do not matter
		expect(r.sent).toHaveLength(n + 1);
		expect(r.link.sendCode('stone')).toBe(false);
		expect(r.link.sendCode('')).toBe(false);
		expect(r.link.sendCode('wave')).toBe(false);
		expect(r.sent).toHaveLength(n + 1);
		expect(r.toasts).toEqual([]);
	});

	it('sendCode cuts the text at 40 characters', () => {
		const r = linkRig({ on: true });
		r.link.sendCode(`Wave now${' '.repeat(100)}`);
		expect((r.sent.at(-1) as { data: { text: string } }).data.text.length).toBe(40);
	});

	it('sendCode with the host down says "The siege is sleeping." and sends nothing', () => {
		// Red on: the code being sent to a server that drops it (the child would see nothing happen).
		const r = linkRig({ on: true, hosts: [] });
		const n = r.sent.length;
		expect(r.link.sendCode('Wave now')).toBe(true);
		expect(r.sent).toHaveLength(n);
		expect(r.toasts).toEqual([{ text: SLEEPING_TOAST }]);
	});

	it('sendCode does nothing for a world that lists no pack of this build, and after dispose', () => {
		const r = linkRig({ on: true, mods: [] });
		expect(r.link.sendCode('Small wave')).toBe(false);
		const d = linkRig({ on: true });
		d.link.dispose();
		expect(d.link.sendCode('Small wave')).toBe(false);
	});

	it('a block craft of a pack recipe leaves the craft mark; a research craft, a recipe of no pack, or a switch that is off leaves none', () => {
		const r = linkRig({ on: true });
		r.advance(2000);
		r.link.sendCraft('siege_berry_turret', 'block');
		expect(r.marked).toEqual(['siege_berry_turret']);
		r.link.sendCraft('siege_shooters', 'research');
		r.link.sendCraft('siege_berry_turret', 'research');        // a recipe of the pack, but not a block craft
		r.link.sendCraft('siege_berry_turret', 'pickaxe');
		r.link.sendCraft('tnt', 'block');                         // a core recipe: the host has no use for it
		r.link.sendCraft('siege_nothing', 'block');
		expect(r.marked).toEqual(['siege_berry_turret']);
		const off = linkRig({ on: false });
		off.link.sendCraft('siege_berry_turret', 'block');
		expect(off.marked).toEqual([]);
	});

	it('the craft mark rides in the research of every state: a state after a reset carries it, so a host that comes up later learns it', () => {
		const research = ['siege_shooters'];
		const r = linkRig({ on: true, research });
		r.advance(2000);
		r.link.sendCraft('siege_berry_turret', 'block');         // the host is down: the server drops this frame
		research.push(...r.marked);                                // main.ts adds the mark to player.research
		r.advance(2000);
		r.link.onReset();                                          // the host's connection opened: the page reports with fresh: true
		expect((r.states().at(-1) as { data: { research: string[]; fresh: boolean } }).data).toMatchObject({ research: ['siege_shooters', 'siege_berry_turret'], fresh: true });
	});

	it('the tint of an ms reaches the drawing port and debugState; a null tint is no tint', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(1, [['ms', 1, 'zombie', 0, 64, 0, 0, '#ff8a00'], ['ms', 2, 'runner', 1, 64, 1, 0, null], ['ms', 3, 'crawler', 1, 64, 1, 0, 'not a colour']]));
		expect(r.spawned.map((s) => s.tint)).toEqual(['#ff8a00', undefined, undefined]);
		expect(r.link.debugState().tints).toEqual(['#ff8a00', null, null]);
	});

	it('mob events map the host id to the renderer id: hurt, remove, clear; a respawn of the same host id replaces the mob', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(1, [['ms', 7, 'zombie', 0, 64, 0, 0, null], ['ms', 8, 'zombie', 0, 64, 0, 0, null], ['mh', 7], ['mh', 99], ['mr', 8, 1], ['mr', 99, 1]]));
		const [a, b] = r.spawned;
		expect(r.hurts).toEqual([a.rid]);
		expect(r.removed).toEqual([{ id: b.rid, how: 'puff' }]);
		r.link.onFrame(frame(2, [['ms', 7, 'zombie', 5, 64, 5, 0, null]]));
		expect(r.removed.at(-1)).toEqual({ id: a.rid, how: 'silent' });
		expect(r.link.debugState().mobs).toBe(1);
		r.link.onFrame(frame(3, [['mc']]));
		expect(r.link.debugState().mobs).toBe(0);
		expect(r.cleared).toBe(1);
	});

	it('mk events feed markers() and a null removes; markers() is the same array until it changes', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(1, [['mk', 'gate:noah:0', [1, 2, 'Gate', '#ff8a00']], ['mk', 'gate:noah:1', [3, 4, 'Gate', '#3a5bff']]]));
		expect(r.link.markers()).toEqual([{ x: 1, z: 2, label: 'Gate', color: '#ff8a00' }, { x: 3, z: 4, label: 'Gate', color: '#3a5bff' }]);
		expect(r.link.markers()).toBe(r.link.markers());
		r.link.onFrame(frame(2, [['mk', 'gate:noah:0', null]]));
		expect(r.link.markers()).toEqual([{ x: 3, z: 4, label: 'Gate', color: '#3a5bff' }]);
	});

	it('effects: cracks use the mod:<pack>: prefix, fk clears a prefix, shots, puffs, blasts and sounds reach the engine', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(1, [['fc', 'treasure:noah', [[1, 2, 3], [4, 5, 6]], 2], ['fs', 'pebble', 12, 0, [0, 0, 0], [1, 1, 1]], ['fp', 1, 2, 3, 255, 4], ['fb', 1, 2, 3, 5], ['sd', 'pop', [1, 2, 3], 0.5]]));
		expect(r.cracks).toEqual([{ key: 'mod:siege:treasure:noah', cells: [{ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }], stage: 2 }]);
		expect(r.shots).toHaveLength(1);
		expect(r.puffs).toHaveLength(1);
		expect(r.blasts).toHaveLength(1);
		expect(r.sounds).toEqual([{ name: 'siege:pop', gain: 0.5 }]);
		expect(r.link.debugState().cracks).toBe(1);
		r.link.onFrame(frame(2, [['fk', 'treasure:']]));
		expect(r.crackPrefixes).toEqual(['mod:siege:treasure:']);
		expect(r.link.debugState().cracks).toBe(0);
		r.link.onFrame(frame(3, [['fc', 'a', [[1, 1, 1]], 1], ['fc', 'a', null, 0]]));
		expect(r.link.debugState().cracks).toBe(0);
	});

	it('HUD rows and toasts reach the sinks for this player; hc clears the mod rows', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(1, [['hl', 'wave', 'Wave 1', '#ff8a00', true], ['hb', 'wave', 0.5, null], ['hl', 'info', 'Hi', null, false], ['to', 'Wave 1!', 'siege:wave'], ['to', 'Plain', null]], ME));
		expect(r.hudLines).toEqual([
			{ mod: 'siege', text: 'Wave 1', opts: { row: 'wave', color: '#ff8a00', big: true } },
			{ mod: 'siege', text: 'Hi', opts: { row: 'info' } },
		]);
		expect(r.hudBars).toEqual([{ mod: 'siege', f: 0.5, opts: { row: 'wave' } }]);
		expect(r.toasts).toEqual([{ text: 'Wave 1!', merge: 'siege:wave' }, { text: 'Plain' }]);   // the wire key carries the pack, as the host core makes it; the link adds nothing
		expect(r.link.debugState().hud.sort()).toEqual(['info', 'wave']);
		r.link.onFrame(frame(2, [['hl', 'info', null, null, false]], ME));
		expect(r.link.debugState().hud).toEqual(['wave']);
		r.link.onFrame(frame(3, [['hc']], ME));
		expect(r.link.debugState().hud).toEqual([]);
		expect(r.hudCleared).toEqual(['siege']);
	});

	it('the host going down: one sleeping toast for a player whose switch is on, the line, and awake only after sleeping', () => {
		const r = linkRig({ on: true });
		expect(r.link.hostLine()).toBeNull();
		expect(r.link.debugState().hostUp).toBe(true);
		r.link.onFrame(spawn());
		r.link.onHost(false);
		r.link.onHost(false);
		expect(r.toasts.map((x) => x.text)).toEqual([SLEEPING_TOAST]);
		expect(r.link.hostSleepingShown()).toBe(true);
		expect(r.link.hostLine()).toBe(SLEEPING_LINE_FRIEND);
		expect(r.link.debugState()).toMatchObject({ hostUp: false, mobs: 0 });   // no ghost mob
		r.link.onHost(true);
		expect(r.toasts.map((x) => x.text)).toEqual([SLEEPING_TOAST, AWAKE_TOAST]);
		expect(r.link.hostSleepingShown()).toBe(false);
		expect(r.link.hostLine()).toBeNull();
		r.link.onHost(true);
		expect(r.toasts).toHaveLength(2);                           // awake again only after a sleeping toast
	});

	it('the host going down shows no toast with the switch off, but the line still shows; welcome.hosts without the mod starts asleep', () => {
		const r = linkRig({ on: false });
		r.link.onHost(false);
		r.link.onHost(true);
		expect(r.toasts).toEqual([]);
		const asleep = linkRig({ on: true, hosts: [] });
		expect(asleep.link.debugState().hostUp).toBe(false);
		expect(asleep.link.hostLine()).toBe(SLEEPING_LINE_FRIEND);
		const old = linkRig({ on: true, hosts: undefined });
		expect(old.link.debugState().hostUp).toBeNull();
		expect(old.link.hostLine()).toBeNull();
	});

	it('dispose clears what was drawn and ignores later frames and calls', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(spawn());
		r.link.dispose();
		expect(r.link.debugState().mobs).toBe(0);
		const n = r.sent.length;
		r.link.onFrame(spawn(2, 2));
		r.link.setAway(true);
		r.link.onReset();
		r.link.dispose();
		expect(r.spawned).toHaveLength(1);
		expect(r.sent).toHaveLength(n);
	});

	it('lastN follows the frames', () => {
		const r = linkRig({ on: true });
		r.link.onFrame(frame(41, []));
		expect(r.link.debugState().lastN).toBe(41);
	});
});
