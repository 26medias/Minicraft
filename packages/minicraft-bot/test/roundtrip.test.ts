// C4a, the round trip (spec C sections 5, 7.2 and 8): what the Node host SENDS, read by the REAL browser link (`MpModLink`), must equal what the fake host
// DREW for the same calls. A seeded random sequence of 300 calls runs on both hosts. Two players are on the roster (roster ids 1 and 2, server ids 11 and 12, so a
// frame addressed with the wrong id of the two is visible). The frames of the loopback are routed the way the server routes them: a frame with `to` goes to that
// player only, with `to` cut; a frame without `to` goes to everybody. Each player has his own link, over a recorder.
//
// The link applies a move at its time (`anchor + n * 100`), after the other events of its frame. So the test compares the moves apart from the other mob calls:
// each list in call order. The host sends the world frame of a tick first and the frame of each player after it, so the sounds of ONE tick are compared as a set
// (untargeted and targeted sounds keep no order between them); the ticks keep their order.
import { describe, it, expect } from 'vitest';
import { World } from '../../../src/engine/world/world';
import { ChunkOverlay } from '../../../src/engine/world/overlay';
import { createFakeHost } from '../../../src/mods/host-fake';
import { createLoopback } from '../../../src/mods/loopback';
import { createPortRecorder, type PortRecorder } from '../../../src/mods/port-recorder';
import { MpModLink } from '../../../src/mods/mp-link';
import type { ModDrawing } from '../../../src/mods/mod-drawing';
import { packByName } from '../../../src/mods/registry';
import type { ModApi, PackDef } from '../../../src/mods/types';
import type { ModMsg } from '../../../src/net/protocol';
import { createNodeHost } from '../src/node-host';
import { makeFakeSession } from './node-port.helpers';

const siege = packByName('siege');
const MODELS = siege.mobModels.map((m) => m.name);
const SOUNDS = siege.sounds.map((s) => s.name);
/** Roster id to server id: not equal on purpose. */
const SERVER_ID: Record<number, number> = { 1: 11, 2: 12 };

/** mulberry32: the same stream for both hosts. */
function stream(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
/** A multiple of 0.01: the wire rounds to 0.01, so equal inputs give equal records. */
const cent = (r: () => number, lo: number, hi: number): number => Math.round((lo + r() * (hi - lo)) * 100) / 100;

/** The calls of one tick, `calls` of them, on any host. A pose always changes (the node host sends no `mm` for a frozen mob). Options are always given (the wire has no "absent"). */
function driveTick(api: ModApi, r: () => number, state: { live: number[]; pose: Map<number, number>; cracked: boolean }, calls: number, tick: number): void {
	// The link applies a move at its time, after the other events of the frame. A mob that is removed (or cleared) in the tick of its move never shows that move:
	// by design (a mob that is gone needs no last step). So the sequence does not do both in one tick.
	const moved = new Set<number>();
	const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
	for (let i = 0; i < calls; i++) {
		const roll = r();
		const who = r() < 0.5 ? 1 : 2;
		if (roll < 0.13) {
			const id = api.mobs.spawn(pick(MODELS), cent(r, 250, 270), cent(r, 20, 30), cent(r, 250, 270), { yaw: cent(r, -3, 3), ...(r() < 0.6 ? { tint: pick(['#ff8a00', '#3a5bff']) } : {}) });
			if (id >= 0) { state.live.push(id); state.pose.set(id, 0); }
		} else if (roll < 0.28 && state.live.length > 0) {
			const id = pick(state.live);
			const k = (state.pose.get(id) ?? 0) + 1;
			state.pose.set(id, k);
			moved.add(id);
			api.mobs.move(id, 250 + k * 0.01, 22, 255 + (tick % 7), cent(r, -3, 3));
		} else if (roll < 0.32 && state.live.length > 0) api.mobs.hurt(pick(state.live));
		else if (roll < 0.38 && state.live.some((m) => !moved.has(m))) {
			const id = pick(state.live.filter((m) => !moved.has(m)));
			state.live.splice(state.live.indexOf(id), 1);
			api.mobs.remove(id, r() < 0.5 ? 'puff' : 'silent');
		} else if (roll < 0.395 && moved.size === 0) { api.mobs.clear(); state.live.length = 0; }
		else if (roll < 0.45) api.fx.shot({ x: cent(r, 250, 270), y: 22, z: 255 }, { x: cent(r, 250, 270), y: 22, z: 260 }, { speed: cent(r, 5, 30), look: 'pebble', arc: r() < 0.5 ? cent(r, 1, 6) : 0.5 });
		else if (roll < 0.5) api.fx.puff(cent(r, 250, 270), 22, 255, { color: Math.floor(r() * 0xffffff), n: 1 + Math.floor(r() * 12) });
		else if (roll < 0.53) api.fx.blast(cent(r, 250, 270), 22, 255, { radius: cent(r, 1, 5) });
		else if (roll < 0.58) {
			if (state.cracked && r() < 0.4) { api.fx.cracks('treasure', null, 0); state.cracked = false; }
			else { api.fx.cracks('treasure', [{ x: Math.floor(r() * 16) + 256, y: 22, z: 256 + tick }, { x: 257, y: 23, z: 256 + tick + i }], Math.floor(r() * 10)); state.cracked = true; }
		} else if (roll < 0.64) {
			const opts: { gain: number; to?: number } = { gain: cent(r, 0.1, 1) };
			if (r() < 0.4) opts.to = who;
			if (r() < 0.5) api.sound.play(pick(SOUNDS), undefined, undefined, undefined, opts);
			else api.sound.play(pick(SOUNDS), cent(r, 250, 270), 22, 255, opts);
		} else if (roll < 0.70) api.markers.set(pick(['gate0', 'gate1', 'gate2']), r() < 0.3 ? null : { x: cent(r, 0, 500), z: cent(r, 0, 500), label: `Gate ${tick}`, color: pick(['#9040d0', '#ff8a00']) });
		else if (roll < 0.81) api.hud.line(who, r() < 0.2 ? null : `P${who} wave ${tick}.${i}`, { row: pick(['main', 'wave', 'extra']), ...(r() < 0.3 ? { color: '#ff4040' } : {}), ...(r() < 0.3 ? { big: true } : {}) });
		else if (roll < 0.88) api.hud.bar(who, r() < 0.2 ? null : cent(r, 0, 1), { row: pick(['main', 'wave']), ...(r() < 0.3 ? { color: '#40ff40' } : {}) });
		else if (roll < 0.96) api.toast(who, `P${who} toast ${tick}.${i}`, r() < 0.5 ? undefined : { merge: pick(['a', 'b']) });
		else api.give(who, pick(['bone', 'string']), 1 + Math.floor(r() * 5), { hotbar: r() < 0.5 });
	}
}

type Seen = {
	nonMoves: unknown[]; moves: unknown[]; fx: unknown[]; sounds: unknown[][]; markers: unknown[];
	hud: [string, unknown][]; toasts: unknown[]; gives: unknown[]; live: [number, unknown][];
};

/** What one viewer's recorder holds, in a shape both hosts can fill. */
function view(rec: PackRecorder['rec'], markers: unknown[], live: Map<number, unknown>, hud: Map<string, unknown>, toasts: unknown[], gives: unknown[], sounds: unknown[][]): Seen {
	return {
		nonMoves: rec.mobs.filter((c) => c.op !== 'move'), moves: rec.mobs.filter((c) => c.op === 'move'), fx: rec.fx, sounds,
		markers, hud: [...hud.entries()], toasts, gives, live: [...live.entries()],
	};
}
type PackRecorder = PortRecorder;

/** The list cut at the given end positions, each piece sorted by its JSON text (a set per tick), in tick order. */
function perTickSets(list: readonly unknown[], ends: readonly number[]): unknown[][] {
	const out: unknown[][] = [];
	let from = 0;
	for (const e of ends) {
		out.push(list.slice(from, e).map((x) => JSON.stringify(x)).sort().map((x) => JSON.parse(x)));
		from = e;
	}
	return out;
}

/** The Node host side: the real host over the loopback, and one real link per viewer. */
function nodeSide(seed: number, ticks: number, perTick: number): Record<number, Seen> {
	const world = new World(3, { height: 256, genVersion: 3, saveVersion: 3 });
	world.overlay = new ChunkOverlay();
	const { link, server } = createLoopback(world);
	const session = makeFakeSession(world);
	let api!: ModApi;
	const pack: PackDef = { ...siege, rules: () => ({ init: (a) => { api = a; return {}; } }) };
	const host = createNodeHost(session, link, { mod: 'siege', packs: [pack], nowMs: () => 0, log: () => {} });
	for (const id of [1, 2]) host.join({ id, key: `p${id}`, name: `P${id}`, x: 260.5, y: 40, z: 260.5, research: [], away: false, serverId: SERVER_ID[id] });
	host.step(0.1);
	host.after(0);
	// one link per viewer
	const viewers = [1, 2].map((id) => {
		const rec = createPortRecorder({ packs: [siege], boxCap: 260 });
		let now = 0;
		const toasts: unknown[] = [], gives: unknown[] = [];
		const drawing = { ports: rec.ports, prepare: () => undefined } as unknown as ModDrawing;
		const l = new MpModLink({
			welcome: { you: SERVER_ID[id], mods: ['siege'], hosts: ['siege'] }, packs: [siege], send: () => true, drawing,
			hud: {
				setLine: (mod, text, o) => rec.hud.row!.line(mod, o?.row ?? 'main', text, { ...(o?.color !== undefined ? { color: o.color } : {}), ...(o?.big === true ? { big: true } : {}) }, 0),
				setBar: (mod, f, o) => rec.hud.row!.bar(mod, o?.row ?? 'main', f, { ...(o?.color !== undefined ? { color: o.color } : {}) }, 0),
				clearMod: (mod) => rec.hud.clearRows!(mod),
			},
			toast: (text, o) => { toasts.push(o === undefined ? { text } : { text, merge: o.merge }); },
			give: (item, count, hotbar) => { gives.push({ item, count, hotbar }); return true; },
			regrantTreasure: () => undefined, onPackOff: () => undefined, research: () => [], nowMs: () => now,
		});
		l.setSwitch(true);
		return { id, rec, l, toasts, gives, tick: (t: number) => { now = t; }, update: () => l.update(0) };
	});
	let cursor = 0;
	const deliver = (n: number): void => {
		for (; cursor < server.frames.mods.length; cursor++) {
			const f = server.frames.mods[cursor];
			for (const v of viewers) {
				if (f.to !== undefined && f.to !== SERVER_ID[v.id]) continue;      // the server routes a frame with `to` to that player only
				const msg: ModMsg = { t: 'mod', mod: 'siege', n: f.n, ev: f.ev };   // ... and cuts `to`
				v.l.onFrame(msg);
			}
		}
		void n;
	};
	const r = stream(seed);
	const state = { live: [] as number[], pose: new Map<number, number>(), cracked: false };
	const soundEnds: Record<number, number[]> = { 1: [], 2: [] };
	for (let t = 1; t <= ticks; t++) {
		for (const v of viewers) v.tick(t * 100);
		driveTick(api, r, state, perTick, t);
		host.step(0.1);
		host.after(0);
		deliver(t);
		for (const v of viewers) { v.tick(t * 100 + 100); v.update(); soundEnds[v.id].push(v.rec.rec.sounds.length); }          // a move is due 100 ms after its frame
	}
	const out: Record<number, Seen> = {};
	for (const v of viewers) {
		const all = v.rec.rec.sounds.map((s) => ({ pack: s.pack, name: s.name, at: s.at, gain: s.gain }));
		out[v.id] = view(v.rec.rec, v.l.markers(), v.rec.liveMobs, v.rec.hudOf(0) as Map<string, unknown>, v.toasts, v.gives, perTickSets(all, soundEnds[v.id]));
	}
	return out;
}

/** The fake host side: the same calls, no wire. */
function fakeSide(seed: number, ticks: number, perTick: number): Record<number, Seen> {
	let api!: ModApi;
	const pack: PackDef = { ...siege, rules: () => ({ init: (a) => { api = a; return {}; } }) };
	const fake = createFakeHost({ packs: [pack], active: ['siege'], multi: true, boxCap: 260 });
	fake.addPlayer({ name: 'P1', key: 'p1' });
	fake.addPlayer({ name: 'P2', key: 'p2' });
	fake.step(0.1);
	const r = stream(seed);
	const state = { live: [] as number[], pose: new Map<number, number>(), cracked: false };
	const ends: number[] = [];
	for (let t = 1; t <= ticks; t++) {
		driveTick(api, r, state, perTick, t);
		fake.step(0.1);
		ends.push(fake.rec.sounds.length);
	}
	const out: Record<number, Seen> = {};
	for (const id of [1, 2]) {
		// the sounds this player heard, per tick: map the tick ends of ALL sounds to his own count
		const mine = fake.rec.sounds.map((s) => s.to === undefined || s.to === id);
		const heard = fake.rec.sounds.filter((_, i) => mine[i]).map((s) => ({ pack: s.pack, name: s.name, at: s.at, gain: s.gain }));
		const heardEnds = ends.map((e) => mine.slice(0, e).filter(Boolean).length);
		out[id] = view(fake.rec, [...fake.rec.markers.values()], fake.liveMobs, fake.hudOf(id), fake.toastsOf(id), fake.givenTo(id), perTickSets(heard, heardEnds));
	}
	return out;
}

/**
 * KNOWN DEFECT (found by C4a, reported, not fixed here: the fix is a contract choice across two slices). HostCore makes the toast merge key `<pack>:<key>`;
 * NodeHost puts that key on the wire as it is; MpModLink adds `<pack>:` again. The browser gets `siege:siege:b`. It is harmless today (`clearMod` matches by
 * the prefix `siege:`), but the two ends disagree on who adds the pack. `STRIP_DOUBLE` makes the round trip compare everything else; the test below states
 * the defect and is `it.fails`, so it turns red (and must be removed) on the day the ends agree.
 */
const STRIP_DOUBLE = (toasts: unknown[]): unknown[] => toasts.map((t) => {
	const x = t as { text: string; merge?: string };
	return x.merge === undefined ? x : { ...x, merge: x.merge.replace(/^siege:siege:/, 'siege:') };
});

describe('round trip: the Node host through the real MpModLink equals the fake host', () => {
	for (const seed of [1, 7, 99, 20261011]) {
		it(`seed ${seed}: 300 calls in 30 ticks, for both players (mobs, moves, fx, sounds, markers, HUD, toasts, gives)`, () => {
			const node = nodeSide(seed, 30, 10);
			const fake = fakeSide(seed, 30, 10);
			for (const id of [1, 2]) {
				expect(node[id].nonMoves, `player ${id}: mob calls`).toEqual(fake[id].nonMoves);
				expect(node[id].moves, `player ${id}: moves`).toEqual(fake[id].moves);
				expect(node[id].fx, `player ${id}: fx`).toEqual(fake[id].fx);
				expect(node[id].sounds, `player ${id}: sounds`).toEqual(fake[id].sounds);
				expect(node[id].markers, `player ${id}: markers`).toEqual(fake[id].markers);
				expect(node[id].hud, `player ${id}: HUD rows`).toEqual(fake[id].hud);
				expect(STRIP_DOUBLE(node[id].toasts), `player ${id}: toasts`).toEqual(fake[id].toasts);
				expect(node[id].gives, `player ${id}: gives`).toEqual(fake[id].gives);
				expect(node[id].live, `player ${id}: live mobs`).toEqual(fake[id].live);
			}
			// The sequence did draw things, for each player, and each had HUD rows and toasts of his own.
			expect(node[1].nonMoves.length).toBeGreaterThan(15);
			expect(node[1].moves.length).toBeGreaterThan(5);
			expect(node[1].hud.length).toBeGreaterThan(0);
			expect(node[2].hud.length).toBeGreaterThan(0);
			expect(node[1].toasts.length).toBeGreaterThan(2);
			expect(node[2].gives.length + node[1].gives.length).toBeGreaterThan(0);
		});
	}

	it('the two players got different HUD rows and toasts (the test can see a frame sent to the wrong player)', () => {
		const node = nodeSide(7, 30, 10);
		expect(JSON.stringify(node[1].hud)).not.toBe(JSON.stringify(node[2].hud));
		expect(node[1].toasts.every((t) => String((t as { text: string }).text).startsWith('P1'))).toBe(true);
		expect(node[2].toasts.every((t) => String((t as { text: string }).text).startsWith('P2'))).toBe(true);
	});
});

describe('round trip: known defect, the toast merge key is prefixed twice', () => {
	it.fails('the merge key of a toast reaches the toast sink as the host core made it (one prefix)', () => {
		const node = nodeSide(7, 30, 10);
		const fake = fakeSide(7, 30, 10);
		expect(node[1].toasts).toEqual(fake[1].toasts);
	});
});
