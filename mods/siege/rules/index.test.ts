// Treasure Siege B4b.4: the composer (rules/index.ts). The parts have their own tests (director, mob AI, defences, navigator); this file pins what
// only the composer decides: what is built from what, the order of a tick, the frozen wave while he is away, the ammo flush when a wave ends, and
// where each hook goes. `createSiege` and `createDefences` are replaced by recorders, so the log IS the wiring. The whole loop together is played
// in `siege.sim.test.ts` with the real parts.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import type { ModApi, ModInstance } from '../../../src/mods/types';
import { DEFAULT_TUNING } from '../tuning';
import { MobBook } from './mob-book';
import { Navigator } from './nav';
import { siegeRules } from './index';

const h = vi.hoisted(() => ({
	log: [] as string[],
	snap: { state: 'idle', held: false, flags: { won: 0 } } as { state: string; held: boolean; flags: { won: number } },
	won: 0,
	args: {} as { siege?: unknown[]; defences?: unknown[] },
}));

vi.mock('./siege', () => ({
	createSiege: (...args: unknown[]) => {
		h.args.siege = args;
		return {
			tick: () => h.log.push('siege.tick'),
			onBlockEdit: (e: unknown) => h.log.push(`siege.onBlockEdit:${JSON.stringify(e)}`),
			onCraft: (e: unknown) => h.log.push(`siege.onCraft:${JSON.stringify(e)}`),
			flush: () => h.log.push('siege.flush'),
			onLeave: (why?: string) => h.log.push(why === undefined ? 'siege.onLeave' : `siege.onLeave:${why}`),
			dispose: () => h.log.push('siege.dispose'),
			state: () => h.snap,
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
			refill: () => h.log.push('defences.refill'),
			onLeave: () => h.log.push('defences.onLeave'),
			dispose: () => h.log.push('defences.dispose'),
		};
	},
}));

const fakeApi = (tuning?: unknown) => ({ storage: { get: (k: string) => (k === 'tuning' ? tuning : undefined) } }) as unknown as ModApi;
const build = (tuning?: unknown): { api: ModApi; inst: ModInstance } => {
	const api = fakeApi(tuning);
	return { api, inst: siegeRules().init(api) };
};
const setState = (state: string, held = false) => { h.snap = { state, held, flags: { won: h.won } }; };
/** One mod tick in the state the siege is in after it. */
const tick = (inst: ModInstance, state: string, held = false) => { setState(state, held); h.log.length = 0; inst.tick!(100); return [...h.log]; };

beforeEach(() => { h.log.length = 0; h.args = {}; h.won = 0; setState('idle'); });

describe('what is built from what', () => {
	it('the siege and the defences get the api, ONE tuning read from storage `tuning` (clamped), ONE mob book, and the navigator sized by that tuning', () => {
		// Catches a composer that reads the defaults, builds a second book (the defences would hurt mobs the AI does not know), or sizes the navigator by hand.
		const { api } = build({ nav: { pool: 123, cap: 4567 }, director: { attackMs: 1 } });
		const [sApi, sTuning, sBook, sNav] = h.args.siege as [ModApi, typeof DEFAULT_TUNING, MobBook, Navigator];
		const [dApi, dTuning, dBook] = h.args.defences as [ModApi, typeof DEFAULT_TUNING, MobBook];
		expect(sApi).toBe(api);
		expect(dApi).toBe(api);
		expect(sTuning.nav).toMatchObject({ pool: 123, cap: 4567 });
		expect(sTuning.director.attackMs).toBe(1_000); // clamped to its range (1 s)
		expect(dTuning).toBe(sTuning);
		expect(sBook).toBeInstanceOf(MobBook);
		expect(dBook).toBe(sBook);
		expect(sNav).toBeInstanceOf(Navigator);
		expect(sNav.pool).toBe(123);
	});

	it('with no `tuning` record every number is the shipped one', () => {
		build(undefined);
		expect((h.args.siege as unknown[])[1]).toEqual(DEFAULT_TUNING);
		expect(((h.args.siege as unknown[])[3] as Navigator).pool).toBe(DEFAULT_TUNING.nav.pool);
	});

	it('builds its parts at init, not before (the module has no top-level call)', () => {
		const rules = siegeRules();
		expect(h.args.siege).toBeUndefined();
		rules.init(fakeApi());
		expect(h.args.siege).toBeDefined();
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

	it('onLeave and dispose go to both, the siege first (it takes the wave down, then the ammo is written)', () => {
		const { inst } = build();
		h.log.length = 0;
		inst.onLeave!({ id: 0, key: 'k', name: 'n', x: 0, y: 0, z: 0 });
		expect(h.log).toEqual(['siege.onLeave', 'defences.onLeave']);
		h.log.length = 0;
		inst.dispose!();
		expect(h.log).toEqual(['siege.dispose', 'defences.dispose']);
	});

	it("onLeave tells the siege why: a world exit ('exit') keeps the saved state, a switch-off (nothing) does not", () => {
		const { inst } = build();
		h.log.length = 0;
		inst.onLeave!({ id: 0, key: 'k', name: 'n', x: 0, y: 0, z: 0 }, 'exit');
		expect(h.log).toEqual(['siege.onLeave:exit', 'defences.onLeave']);
	});

	it('has no other hook (onTracked, onJoin): the defences read the tracked index themselves', () => {
		const { inst } = build();
		expect(Object.keys(inst).sort()).toEqual(['dispose', 'onBlockEdit', 'onCraft', 'onLeave', 'tick']);
	});
});
