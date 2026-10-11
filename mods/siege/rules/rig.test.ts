/**
 * Test rig for the director and the mob AI (slice B4b A): the real `siege` pack content on a fake host, with the rules replaced by a
 * hook that builds what the test asks for (the whole `createSiege`, or only the parts, so a test can drive the AI by hand).
 * It is named `.test.ts` on purpose: `mods/_test/pack.test.ts` scans every other `.ts` file under `mods/` for the bundler import rules,
 * and a rig must import the fake host. Nothing but tests import it; the one test below is its own sanity check.
 */
import { describe, it, expect } from 'vitest';
import { createFakeHost, type FakeHost } from '../../../src/mods/host-fake';
import type { BlockEdit, Cell, ModApi, ModInstance, PackDef } from '../../../src/mods/types';
import siege from '../pack';
import { resolveTuning, type Tuning } from '../tuning';
import { Cells } from './cells';
import { MobBook } from './mob-book';
import { MobAi } from './mobs-ai';
import { Navigator } from './nav';
import { createSiege, type Siege } from './siege';

export type RigOpts = {
	/** A raw tuning override (what `storage.tuning` would hold), clamped by `resolveTuning`. */
	tuning?: unknown;
	seed?: number;
	wraps?: boolean;
	/** The `director` record the world loads with. */
	director?: unknown;
	/** Research ids he owns. Default: Shooters (level 1). */
	research?: string[];
	/** Flat chunks loaded: `ring` = 13..19 around the treasure (49 chunks, about 0.5 s), `near` = 3x3 around the treasure, `none`. Default ring. */
	chunks?: 'ring' | 'near' | 'none';
	boxCap?: number;
	/** Build the whole `createSiege` (default) or only the parts (`false`: the test calls `ai` and `nav` itself). */
	siege?: boolean;
	/** Place the treasure at the start: a cell, or null. Default [264, 20, 264] (on the flat ground). */
	treasure?: [number, number, number] | null;
	player?: { x?: number; y?: number; z?: number };
	/** Called with the fake host after the chunk set is loaded and before the treasure is placed (extra chunks, terrain). */
	load?: (fake: FakeHost) => void;
	/** Run the pack as it ships (`pack.rules()` from rules/index.ts), not the rig's own hook wrapper. Then `siege`, `ai`, `nav` and `api` are null: read the stored record. */
	real?: boolean;
};

export type Rig = {
	fake: FakeHost;
	api: ModApi;
	tuning: Tuning;
	book: MobBook;
	nav: Navigator;
	cells: Cells;
	ai: MobAi;
	siege: Siege | null;
	hooks: { edits: BlockEdit[] };
	/** Runs `n` mod ticks (0.1 s each). */
	run(n: number): void;
	/** Runs ticks until `pred()` or `max` ticks; returns the ticks run (throws when it never holds). */
	until(pred: () => boolean, max: number, what?: string): number;
	id(name: string): number;
};

export const T0: Cell = { x: 264, y: 20, z: 264 };

export function makeRig(o: RigOpts = {}): Rig {
	let captured: ModApi | null = null;
	const parts: { tuning: Tuning; book: MobBook; nav: Navigator; cells: Cells; ai: MobAi; siege: Siege | null } = {} as never;
	const hooks = { edits: [] as BlockEdit[] };
	const testPack: PackDef = {
		...siege,
		rules: () => ({
			init(api: ModApi): ModInstance {
				captured = api;
				const tuning = resolveTuning(o.tuning);
				const book = new MobBook(api);
				const nav = new Navigator(api, { pool: tuning.nav.pool, cap: tuning.nav.cap });
				const cells = new Cells(api);
				const ai = new MobAi(api, tuning, book, nav, cells);
				Object.assign(parts, { tuning, book, nav, cells, ai, siege: null });
				if (o.siege === false) return {};
				const s = createSiege(api, tuning, book, nav);
				parts.siege = s;
				return {
					tick: () => { s.tick(); nav.step(tuning.nav.pool); },   // the composer steps the navigator once a tick (no siege does)
					onBlockEdit: (e) => { hooks.edits.push(e); s.onBlockEdit(e); },
					onCraft: (e) => s.onCraft(e),
					onCode: (e) => s.code(e.key),
					onLeave: (_p, why) => s.onLeave(why),
					dispose: () => s.dispose(),
				};
			},
		}),
	};
	const stored: Record<string, unknown> = {};
	if (o.director !== undefined) stored['director'] = o.director;
	if (o.real === true && o.tuning !== undefined) stored['tuning'] = o.tuning; // the real rules read the override from storage
	const mods = { enabled: ['siege'], storage: { siege: stored } };
	const fake = createFakeHost({ packs: [o.real === true ? siege : testPack], active: ['siege'], mods, seed: o.seed ?? 1, wraps: o.wraps === true, boxCap: o.boxCap });
	const t = o.treasure === undefined ? ([T0.x, T0.y, T0.z] as [number, number, number]) : o.treasure;
	const mode = o.chunks ?? 'ring';
	if (mode === 'ring') for (let cx = 13; cx <= 19; cx++) for (let cz = 13; cz <= 19; cz++) fake.loadFlat(cx, cz);
	else if (mode === 'near') for (let cx = 15; cx <= 17; cx++) for (let cz = 15; cz <= 17; cz++) fake.loadFlat(cx, cz);
	o.load?.(fake);
	for (const r of o.research ?? ['siege_shooters']) fake.player.research.add(r);
	if (o.player?.x !== undefined) fake.player.x = o.player.x;
	if (o.player?.y !== undefined) fake.player.y = o.player.y;
	fake.player.z = o.player?.z ?? T0.z + 0.5; // level with the treasure: distances along x are then exact
	if (t !== null) fake.placeTreasure(t[0], t[1], t[2]);
	const run = (n: number): void => { for (let i = 0; i < n; i++) fake.step(0.1); };
	return {
		fake,
		api: captured!,
		...parts,
		hooks,
		run,
		until(pred, max, what = 'the condition') {
			for (let i = 0; i < max; i++) {
				if (pred()) return i;
				fake.step(0.1);
			}
			if (pred()) return max;
			throw new Error(`${what} did not hold in ${max} ticks`);
		},
		id: (name) => captured!.idOf(name),
	};
}

/** Kills every live mob the way a defence would (hp to 0 through the book). */
export function killAll(r: Rig): number {
	let n = 0;
	for (const m of [...r.book.all()]) {
		r.book.hurt(m.id, 9999);
		n++;
	}
	return n;
}

/** A tuning override with short timers (all inside the clamp ranges): the wave begins about 20 s after the treasure is armed. */
export function fastTuning(extra: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		director: {
			armedMs: [20_000, 20_000], idleMs: [20_000, 20_000], warnMs: 5_000, warnLateMs: 5_000, spawnWindowMs: 2_000,
			...((extra.director as Record<string, unknown> | undefined) ?? {}),
		},
		...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'director')),
	};
}

/** A `director` record for a world that already crafted a defence (so the siege arms as soon as the treasure stands). */
export function armedRecord(state: string = 'off', extra: Record<string, unknown> = {}): Record<string, unknown> {
	return { v: 1, state, wave: 0, sessions: 0, flags: { won: 0, crafted: true, defenceToast: true }, ...extra };
}

describe('the rig', () => {
	it('builds the parts and the whole siege on the fake host, and a tick moves mod time', () => {
		const r = makeRig({ chunks: 'none', treasure: null });
		expect(r.siege).not.toBeNull();
		expect(r.fake.enabledPacks()).toEqual(['siege']);
		r.run(3);
		expect(r.api.now()).toBe(300);
		const parts = makeRig({ siege: false, chunks: 'none', treasure: null });
		expect(parts.siege).toBeNull();
		expect(parts.ai.live()).toBe(0);
	});
});
