// Treasure Siege B4b.4 and C2b.2: the composer (rules/index.ts). The parts have their own tests (director, mob AI, defences, navigator); this file pins
// what only the composer decides: what is built from what, when (a siege is made in `onJoin`, one per player), the order of a tick, the frozen wave
// while he is away, the ammo flush when a wave ends, the one navigator step of a tick, and where each hook goes. `createSiege` and `createDefences`
// are replaced by recorders, so the log IS the wiring. The whole loop together is played in `siege.sim.test.ts` and `siege.mp.sim.test.ts` with the
// real parts. A log line of the player with id 0 (solo) has no suffix; the line of another player ends with `#<id>`.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import type { ModApi, ModInstance, ModPlayer } from '../../../src/mods/types';
import { DEFAULT_TUNING } from '../tuning';
import { MobBook } from './mob-book';
import { Navigator } from './nav';
import { siegeRules } from './index';
import { mobDefs } from '../mobs';

type Snap = { state: string; held: boolean; flags: { won: number } };
const h = vi.hoisted(() => ({
	log: [] as string[],
	/** The state each siege reports, by player id (a missing id: `snap`). */
	snaps: new Map<number, { state: string; held: boolean; flags: { won: number } }>(),
	snap: { state: 'idle', held: false, flags: { won: 0 } } as { state: string; held: boolean; flags: { won: number } },
	won: 0,
	args: {} as { siege?: unknown[]; defences?: unknown[] },
	/** Every createSiege call, in order. */
	sieges: [] as unknown[][],
}));

vi.mock('./siege', () => ({
	createSiege: (...args: unknown[]) => {
		h.args.siege = args;
		h.sieges.push(args);
		const id = (args[4] as { owner?: { id: number } } | undefined)?.owner?.id ?? 0;
		const sfx = id === 0 ? '' : `#${id}`;
		return {
			tick: () => h.log.push(`siege.tick${sfx}`),
			onBlockEdit: (e: unknown) => h.log.push(`siege.onBlockEdit${sfx}:${JSON.stringify(e)}`),
			onCraft: (e: unknown) => h.log.push(`siege.onCraft${sfx}:${JSON.stringify(e)}`),
			flush: () => h.log.push(`siege.flush${sfx}`),
			onLeave: (why?: string) => h.log.push(why === undefined ? `siege.onLeave${sfx}` : `siege.onLeave${sfx}:${why}`),
			dispose: () => h.log.push(`siege.dispose${sfx}`),
			state: () => h.snaps.get(id) ?? h.snap,
			waveSeed: () => 0,
		};
	},
}));
vi.mock('./defence-ai', () => ({
	createDefences: (...args: unknown[]) => {
		h.args.defences = args;
		return {
			tick: () => h.log.push('defences.tick'),
			onBlockEdit: (e: unknown) => h.log.push(`defences.onBlockEdit:${JSON.stringify(e)}`),
			flush: () => h.log.push('defences.flush'),
			refill: (near?: unknown) => h.log.push(near === undefined ? 'defences.refill' : `defences.refill:${JSON.stringify(near)}`),
			onLeave: () => h.log.push('defences.onLeave'),
			dispose: () => h.log.push('defences.dispose'),
		};
	},
}));

/** The player records and treasures the fake API answers with (multiplayer cases). */
const world = { players: [] as ModPlayer[], treasures: new Map<number, { x: number; y: number; z: number }>(), zones: [] as { ownerKey: string; ownerId: number | null; box: number[] }[], draws: 0, nextMob: 1 };
const fakeApi = (tuning?: unknown) => ({
	storage: { get: (k: string) => (k === 'tuning' ? tuning : undefined) },
	playerStorage: (id: number) => ({ id }),
	players: () => world.players,
	treasure: (id: number) => world.treasures.get(id) ?? null,
	zones: () => world.zones,
	random: () => { world.draws++; return 0.25; },
	canonX: (x: number) => x,
	mobs: { spawn: () => world.nextMob++, move: () => undefined, hurt: () => undefined, remove: () => undefined, clear: () => undefined },
}) as unknown as ModApi;
const SOLO: ModPlayer = { id: 0, key: 'k', name: 'n', x: 0, y: 0, z: 0 };
const player = (id: number, key: string, name = key): ModPlayer => ({ id, key, name, x: 0, y: 0, z: 0 });
/** The rules, started; the solo player joins (the host calls `onJoin(me())` after `init`). */
const build = (tuning?: unknown): { api: ModApi; inst: ModInstance } => {
	const api = fakeApi(tuning);
	const inst = siegeRules().init(api);
	world.players = [SOLO];
	inst.onJoin!(SOLO);
	return { api, inst };
};
/** The rules, started, with no player yet. */
const buildBare = (tuning?: unknown): { api: ModApi; inst: ModInstance } => {
	const api = fakeApi(tuning);
	world.players = [];
	return { api, inst: siegeRules().init(api) };
};
const setState = (state: string, held = false) => { h.snap = { state, held, flags: { won: h.won } }; };
/** One mod tick in the state the siege is in after it. */
const tick = (inst: ModInstance, state: string, held = false) => { setState(state, held); h.log.length = 0; inst.tick!(100); return [...h.log]; };

beforeEach(() => {
	h.log.length = 0; h.args = {}; h.sieges.length = 0; h.snaps.clear(); h.won = 0; setState('idle');
	world.players = []; world.treasures.clear(); world.zones = []; world.draws = 0; world.nextMob = 1;
});

describe('what is built from what', () => {
	it('the siege and the defences get the api, ONE tuning read from storage `tuning` (clamped), ONE mob book, and the navigator sized by that tuning', () => {
		// Catches a composer that reads the defaults, builds a second book (the defences would hurt mobs the AI does not know), or sizes the navigator by hand.
		const { api } = build({ nav: { pool: 123, cap: 4567 }, director: { attackMs: 1 } });
		const [sApi, sTuning, sBook, sNav] = h.args.siege as [ModApi, typeof DEFAULT_TUNING, ReturnType<MobBook['view']>, Navigator];
		const [dApi, dTuning, dBook] = h.args.defences as [ModApi, typeof DEFAULT_TUNING, MobBook];
		expect(sApi).toBe(api);
		expect(dApi).toBe(api);
		expect(sTuning.nav).toMatchObject({ pool: 123, cap: 4567 });
		expect(sTuning.director.attackMs).toBe(1_000); // clamped to its range (1 s)
		expect(dTuning).toBe(sTuning);
		expect(dBook).toBeInstanceOf(MobBook);
		expect(sNav).toBeInstanceOf(Navigator);
		expect(sNav.pool).toBe(123);
		// The siege gets a VIEW of the defences' book (the same mobs, limited to its owner): a mob it adds is in the book the defences read.
		const mob = sBook.add(mobDefs(DEFAULT_TUNING)[0], 1.5, 20, 1.5, 0, 1, 0)!;
		expect(dBook.get(mob.id)).toBe(mob);
		expect(mob.owner).toBe(0);
	});

	it('with no `tuning` record every number is the shipped one', () => {
		build(undefined);
		expect((h.args.siege as unknown[])[1]).toEqual(DEFAULT_TUNING);
		expect(((h.args.siege as unknown[])[3] as Navigator).pool).toBe(DEFAULT_TUNING.nav.pool);
	});

	it('builds the world parts at init and the siege of a player in onJoin, not before (the module has no top-level call)', () => {
		const rules = siegeRules();
		expect(h.args.siege).toBeUndefined();
		expect(h.args.defences).toBeUndefined();
		const inst = rules.init(fakeApi());
		expect(h.args.defences).toBeDefined();   // the world's defences exist at init
		expect(h.args.siege).toBeUndefined();    // the sieges are made when a player joins, which runs after `init`
		inst.onJoin!(SOLO);
		expect(h.args.siege).toBeDefined();
	});

	it('the solo player (id 0) gets the options of spec B: no tag, no seed (the director draws its own), his own storage scope', () => {
		build();
		const opts = (h.args.siege as unknown[])[4] as { owner: { id: number; tag: string }; storage: unknown; seed?: number };
		expect(opts.owner).toMatchObject({ id: 0, tag: '' });
		expect(opts.storage).toEqual({ id: 0 });
		expect(opts.seed).toBeUndefined();
		expect(world.draws).toBe(0);   // the composer takes no draw in solo: the stream of spec B is the same
	});

	it('the source of index.ts has no top-level statement that runs code (the pack must stay out of a production build while it is pending)', () => {
		const src = readFileSync('mods/siege/rules/index.ts', 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
		const bad = src.split('\n').filter((l) => /^[A-Za-z]/.test(l) && !/^(import|export function|\})/.test(l));
		expect(bad).toEqual([]);
	});
});

describe('a tick', () => {
	it('runs the siege first, then the defences', () => {
		const { inst } = build();
		expect(tick(inst, 'active')).toEqual(['siege.tick', 'defences.tick']);
	});

	it('runs the defences in every state while the wave is not held (a shot may still be in the air when the wave ends)', () => {
		const { inst } = build();
		for (const st of ['off', 'armed', 'idle', 'warn', 'active']) expect(tick(inst, st), st).toContain('defences.tick');
	});

	it('a HELD wave freezes the defences, and they run again the tick the wave resumes', () => {
		const { inst } = build();
		expect(tick(inst, 'active', true)).toEqual(['siege.tick']);
		expect(tick(inst, 'active', true)).toEqual(['siege.tick']);
		expect(tick(inst, 'active', false)).toEqual(['siege.tick', 'defences.tick']);
	});
});

describe('the ammo flush at the end of a wave', () => {
	it('flushes once when a wave ends (won, lost, treasure taken back, wave dropped), and not before', () => {
		const { inst } = build();
		const flushes = (states: string[]) => states.map((s) => tick(inst, s).filter((l) => l.endsWith('.flush')));
		// A won wave: idle -> warn -> active (no flush) -> idle (flush).
		expect(flushes(['idle', 'warn', 'active', 'active'])).toEqual([[], [], [], []]);
		expect(flushes(['idle'])).toEqual([['defences.flush']]);
		// A lost wave: active -> off.
		expect(flushes(['warn', 'active'])).toEqual([[], []]);
		expect(flushes(['off'])).toEqual([['defences.flush']]);
		// A dropped wave: warn -> idle (no gate was found), and the treasure taken back in the warning: warn -> off.
		expect(flushes(['warn'])).toEqual([[]]);
		expect(flushes(['idle'])).toEqual([['defences.flush']]);
		expect(flushes(['warn', 'off'])).toEqual([[], ['defences.flush']]);
		// A quiet game flushes nothing.
		expect(flushes(['off', 'armed', 'idle', 'idle', 'idle'])).toEqual([[], [], [], [], []]);
	});

	it('flushes after the siege and the defences of that tick (the last shot of the wave is counted)', () => {
		const { inst } = build();
		tick(inst, 'active');
		expect(tick(inst, 'idle')).toEqual(['siege.tick', 'defences.tick', 'defences.flush']);
	});

	it('does not flush on a held tick of a running wave', () => {
		const { inst } = build();
		tick(inst, 'active');
		expect(tick(inst, 'active', true)).toEqual(['siege.tick']);
	});
});

describe('a won wave fills the defences again', () => {
	it('refills once, in the tick the won counter goes up: after the defences tick and before the flush', () => {
		const { inst } = build();
		tick(inst, 'active');
		h.won = 1;
		expect(tick(inst, 'idle')).toEqual(['siege.tick', 'defences.tick', 'defences.refill', 'defences.flush']);
		// the next ticks of the idle game do not refill again
		expect(tick(inst, 'idle')).toEqual(['siege.tick', 'defences.tick']);
		expect(tick(inst, 'idle')).toEqual(['siege.tick', 'defences.tick']);
	});

	it('a lost wave, a dropped wave and a taken-back treasure refill nothing', () => {
		const { inst } = build();
		for (const end of ['off', 'idle']) {
			tick(inst, 'warn');
			tick(inst, 'active');
			expect(tick(inst, end)).not.toContain('defences.refill');
		}
	});

	it('a game loaded with wins already counted does not refill at its first tick', () => {
		h.won = 4;
		setState('idle');
		const { inst } = build();
		expect(tick(inst, 'idle')).toEqual(['siege.tick', 'defences.tick']);
		h.won = 5;
		expect(tick(inst, 'idle')).toContain('defences.refill');
	});
});

describe('the hooks', () => {
	it('onBlockEdit goes to both parts, with the same edit', () => {
		const { inst } = build();
		h.log.length = 0;
		inst.onBlockEdit!({ kind: 'place', x: 1, y: 2, z: 3, oldId: 0, newId: 5 } as never);
		const e = JSON.stringify({ kind: 'place', x: 1, y: 2, z: 3, oldId: 0, newId: 5 });
		expect(h.log).toEqual([`siege.onBlockEdit:${e}`, `defences.onBlockEdit:${e}`]);
	});

	it('onCraft goes to the siege only (craft-before-place arms it)', () => {
		const { inst } = build();
		h.log.length = 0;
		inst.onCraft!({ playerId: 0, recipeId: 'siege_berry_turret', kind: 'block' });
		expect(h.log).toEqual([`siege.onCraft:${JSON.stringify({ playerId: 0, recipeId: 'siege_berry_turret', kind: 'block' })}`]);
	});

	it('onLeave flushes the director, then takes the siege down, then writes the ammo; dispose goes to both', () => {
		const { inst } = build();
		h.log.length = 0;
		inst.onLeave!(SOLO);
		expect(h.log).toEqual(['siege.flush', 'siege.onLeave', 'defences.onLeave']);
		const again = build();
		h.log.length = 0;
		again.inst.dispose!();
		expect(h.log).toEqual(['siege.dispose', 'defences.dispose']);
	});

	it("onLeave tells the siege why: a world exit ('exit') keeps the saved state, a switch-off (nothing) does not", () => {
		const { inst } = build();
		h.log.length = 0;
		inst.onLeave!(SOLO, 'exit');
		expect(h.log).toEqual(['siege.flush', 'siege.onLeave:exit', 'defences.onLeave']);
	});

	it("onLeave('exit') flushes the director before the wave ends", () => {
		// The flush comes first: a wave that is taken down must not lose the record of the state it was in (nor the write that failed before).
		const { inst } = build();
		h.log.length = 0;
		inst.onLeave!(SOLO, 'exit');
		const flush = h.log.indexOf('siege.flush'), leave = h.log.indexOf('siege.onLeave:exit');
		expect(flush).toBeGreaterThanOrEqual(0);
		expect(flush).toBeLessThan(leave);
	});

	it('has no other hook (onTracked): the defences read the tracked index themselves; onCode is the test codes for parents', () => {
		const { inst } = build();
		expect(Object.keys(inst).sort()).toEqual(['dispose', 'onBlockEdit', 'onCode', 'onCraft', 'onJoin', 'onLeave', 'tick']);
	});
});

describe('one siege per player (spec C section 9)', () => {
	const A = player(1, 'noah', 'Noah'), B = player(2, 'ben', 'Ben');

	it('the sieges are created in onJoin and removed in onLeave', () => {
		const { inst } = buildBare();
		expect(h.sieges).toHaveLength(0);
		world.players = [A, B];
		inst.onJoin!(A);
		inst.onJoin!(B);
		expect(h.sieges).toHaveLength(2);
		inst.onJoin!(A);   // the same player again: no second siege
		expect(h.sieges).toHaveLength(2);
		h.log.length = 0;
		inst.onLeave!(A, 'exit');
		expect(h.log).toEqual(['siege.flush#1', 'siege.onLeave#1:exit', 'defences.onLeave']);
		// B is still served; A's siege no longer ticks, takes no craft and no dispose.
		h.log.length = 0;
		inst.tick!(100);
		expect(h.log.filter((l) => l.startsWith('siege.tick'))).toEqual(['siege.tick#2']);
		h.log.length = 0;
		inst.onCraft!({ playerId: 1, recipeId: 'siege_berry_turret', kind: 'block' });
		expect(h.log).toEqual([]);
		inst.onCraft!({ playerId: 2, recipeId: 'siege_berry_turret', kind: 'block' });
		expect(h.log).toHaveLength(1);
		expect(h.log[0]).toContain('siege.onCraft#2');
		h.log.length = 0;
		inst.dispose!();
		expect(h.log).toEqual(['siege.dispose#2', 'defences.dispose']);
	});

	it('every player gets his tag, his storage scope and the shared caps; his book is a view of his own mobs', () => {
		const { inst } = buildBare();
		world.players = [A, player(3, 'Zoë Ana', 'Zoë Ana')];
		inst.onJoin!(A);
		inst.onJoin!(world.players[1]);
		const [a, z] = h.sieges.map((args) => ({ book: args[2] as ReturnType<MobBook['view']>, opts: args[4] as { owner: { id: number; key: string; tag: string }; storage: unknown; caps: unknown; seed: number } }));
		expect(a.opts.owner).toMatchObject({ id: 1, key: 'noah', tag: 'noah' });
		expect(a.opts.storage).toEqual({ id: 1 });
		expect(z.opts.storage).toEqual({ id: 3 });
		expect(z.opts.owner.tag).toMatch(/^_[0-9a-f]{16}$/);   // a key with a space and an accent is not a legal marker key: it is hashed
		expect(a.opts.caps).toBe(z.opts.caps);
		const def = mobDefs(DEFAULT_TUNING)[0];
		const ma = a.book.add(def, 1, 20, 1, 0, 1, 0)!, mz = z.book.add(def, 2, 20, 2, 0, 1, 0)!;
		expect([ma.owner, mz.owner]).toEqual([1, 3]);
		expect(a.book.count()).toBe(1);
		expect(a.book.worldCount()).toBe(2);
		expect(a.book.get(mz.id)).toBeUndefined();
	});

	it('seeds differ for A and B, and the same player gets the same seed whoever joined first', () => {
		const seedsOf = (order: ModPlayer[]): Map<string, number> => {
			h.sieges.length = 0;
			const { inst } = buildBare();
			world.players = order;
			for (const p of order) inst.onJoin!(p);
			return new Map(h.sieges.map((args) => [(args[4] as { owner: { key: string } }).owner.key, (args[4] as { seed: number }).seed]));
		};
		const ab = seedsOf([A, B]), ba = seedsOf([B, A]);
		expect(ab.get('noah')).not.toBe(ab.get('ben'));   // a seed that ignores the player key is the same for both
		expect(ba.get('noah')).toBe(ab.get('noah'));      // and it does not depend on the join order
		expect(ba.get('ben')).toBe(ab.get('ben'));
		expect(Number.isInteger(ab.get('noah'))).toBe(true);
	});

	it('takes ONE draw of api.random() for the whole world, at the first multiplayer join', () => {
		const { inst } = buildBare();
		world.players = [A, B];
		inst.onJoin!(A);
		inst.onJoin!(B);
		expect(world.draws).toBe(1);
	});

	it('nav.step runs once per tick for two sieges', () => {
		const step = vi.spyOn(Navigator.prototype, 'step');
		try {
			const { inst } = buildBare();
			world.players = [A, B];
			inst.onJoin!(A);
			inst.onJoin!(B);
			step.mockClear();
			inst.tick!(100);
			expect(step).toHaveBeenCalledTimes(1);   // the 800 expansions are shared: one call, not one per siege
			inst.tick!(100);
			expect(step).toHaveBeenCalledTimes(2);
			expect(step.mock.calls[0][0]).toBe(DEFAULT_TUNING.nav.pool);
		} finally {
			step.mockRestore();
		}
	});

	it('the tick order is: every siege, then the defences; the defences skip a tick only when EVERY wave is held', () => {
		const { inst } = buildBare();
		world.players = [A, B];
		inst.onJoin!(A);
		inst.onJoin!(B);
		const run = (a: Snap, b: Snap) => { h.snaps.set(1, a); h.snaps.set(2, b); h.log.length = 0; inst.tick!(100); return [...h.log]; };
		const live: Snap = { state: 'active', held: false, flags: { won: 0 } }, held: Snap = { state: 'active', held: true, flags: { won: 0 } };
		expect(run(live, live)).toEqual(['siege.tick#1', 'siege.tick#2', 'defences.tick']);
		expect(run(held, live)).toEqual(['siege.tick#1', 'siege.tick#2', 'defences.tick']);   // b's wave runs: the defences tick (and skip a's frozen mobs)
		expect(run(held, held)).toEqual(['siege.tick#1', 'siege.tick#2']);
	});

	it('the defences know which owners are frozen, and who owns a cell', () => {
		const { inst } = buildBare();
		world.players = [A, B];
		inst.onJoin!(A);
		inst.onJoin!(B);
		const owners = (h.args.defences as unknown[])[4] as { ownerAt(x: number, y: number, z: number): number | null; frozen(m: { owner: number }): boolean };
		h.snaps.set(1, { state: 'active', held: true, flags: { won: 0 } });
		h.snaps.set(2, { state: 'active', held: false, flags: { won: 0 } });
		inst.tick!(100);
		expect(owners.frozen({ owner: 1 })).toBe(true);
		expect(owners.frozen({ owner: 2 })).toBe(false);
		// b's wave resumes, a's is held again: the set follows the tick, it does not keep an old owner.
		h.snaps.set(1, { state: 'active', held: false, flags: { won: 0 } });
		inst.tick!(100);
		expect(owners.frozen({ owner: 1 })).toBe(false);
		// Kingdoms: a cell inside a's box is a's (online), inside an offline owner's box it is nobody's, outside every box nobody's.
		world.zones = [
			{ ownerKey: 'noah', ownerId: 1, box: [10, 0, 10, 40, 40, 40] },
			{ ownerKey: 'zed', ownerId: null, box: [100, 0, 10, 130, 40, 40] },
		];
		expect(owners.ownerAt(20, 20, 20)).toBe(1);
		expect(owners.ownerAt(110, 20, 20)).toBeNull();
		expect(owners.ownerAt(300, 20, 20)).toBeNull();
	});

	it('a won wave refills near the winner\'s treasure only (multiplayer); solo refills every defence', () => {
		const { inst } = buildBare();
		world.players = [A, B];
		inst.onJoin!(A);
		inst.onJoin!(B);
		world.treasures.set(2, { x: 300, y: 20, z: 270 });
		h.snaps.set(1, { state: 'active', held: false, flags: { won: 0 } });
		h.snaps.set(2, { state: 'active', held: false, flags: { won: 0 } });
		inst.tick!(100);
		h.snaps.set(2, { state: 'idle', held: false, flags: { won: 1 } });
		h.log.length = 0;
		inst.tick!(100);
		expect(h.log).toContain(`defences.refill:${JSON.stringify({ x: 300, z: 270, distance: DEFAULT_TUNING.director.nearDistance })}`);
		expect(h.log.filter((l) => l.startsWith('defences.refill'))).toHaveLength(1);
		// Solo: no argument (every defence).
		h.log.length = 0;
		const solo = build();
		h.snaps.set(0, { state: 'active', held: false, flags: { won: 0 } });
		solo.inst.tick!(100);
		h.snaps.set(0, { state: 'idle', held: false, flags: { won: 1 } });
		h.log.length = 0;
		solo.inst.tick!(100);
		expect(h.log).toContain('defences.refill');
	});
});
