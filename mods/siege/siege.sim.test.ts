// Treasure Siege B4b: the simulation (spec B section 10.3). The REAL pack and rules (`siegeRules` from rules/index.ts) play whole waves on a
// real generated world patch (7x7 v3 chunks of seed 1, the patch nav.test.ts uses) on the fake host. A bot crafts through the real `applyCraft`
// and `notifyCraft`, puts blocks down the way the game does (`fake.edit(..., 'place')`) and reads only what a player or the save can see: the
// stored director record, the map markers, the live mobs, the inventory, the HUD rows. `fake.step` is the only clock (0.1 s of mod time).
// Only the countdowns and the warning are shortened (storage key `tuning`); every number of the game itself is the shipped one.
// It is named `.test.ts` because it imports the fake host: `mods/_test/pack.test.ts` scans every other `.ts` file under `mods/` for the bundler rules.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { createFakeHost, type FakeHost } from '../../src/mods/host-fake';
import { packRecipes } from '../../src/mods/registry';
import { applyCraft } from '../../src/game/craft-apply';
import { RECIPES } from '../../src/data/recipes.data';
import { BLOCK_BY_NAME } from '../../src/data/blocks.data';
import { variantId } from '../../src/mods/variants';
import type { Cell } from '../../src/mods/types';
import siege from './pack';
import { Navigator } from './rules/nav';
import { SOFT_NOTE } from './rules/mobs-ai';
import { BLAST_WARNING_TEXT, WAITING_TEXT, WON_TEXT } from './rules/director';

vi.setConfig({ testTimeout: 300_000 });

type Facing = 0 | 1 | 2 | 3;
const RECIPE = (id: string) => [...RECIPES, ...packRecipes([siege])].find((r) => r.id === id)!;
const defence = (name: string, facing: Facing = 0): number => variantId(BLOCK_BY_NAME[name].id, facing, false);
const LOST_TEXT = 'Your treasure fell! It is on your bar. Put it down again.';

/** Short countdowns (a wave begins about 20 s after the treasure stands) and a 20 s warning; nothing else differs from the shipped numbers. */
const FAST = { director: { armedMs: [20_000, 20_000], idleMs: [20_000, 20_000], warnMs: 20_000, warnLateMs: 20_000 } };
const fast = (extra: Record<string, unknown> = {}) => ({ ...FAST, ...extra });
const record = (o: { sessions?: number; wave?: number; won?: number; crafted?: boolean } = {}) =>
	({ v: 1, state: 'off', wave: o.wave ?? 0, sessions: o.sessions ?? 0, flags: { won: o.won ?? 0, crafted: o.crafted ?? false, defenceToast: o.crafted ?? false, blastWarned: false } });

// ---- the world ----

/** The ground cell (feet y) of a column that a walker could stand on: dry, not a tree, two free cells above; else null. */
function ground(fake: FakeHost, x: number, z: number): Cell | null {
	const r = fake.reader();
	for (let y = fake.world.height - 3; y > 2; y--) {
		const b = r.block(x, y, z);
		if (b < 0) return null;
		const info = r.blockInfo(b);
		if (info.liquid !== 'none') return null;
		if (!info.solid) continue;
		if (/leaves|log/.test(info.name)) return null;
		const free = (dy: number) => { const i = r.blockInfo(r.block(x, y + dy, z)); return !i.solid && i.liquid === 'none'; };
		return free(1) && free(2) ? { x, y: y + 1, z } : null;
	}
	return null;
}

/** A treasure site near the middle of the patch: the 7x7 square around it is dry, tree free and within 1 block of its height. */
function findSite(fake: FakeHost): Cell {
	for (let ring = 0; ring < 30; ring++) {
		for (let dx = -ring; dx <= ring; dx++) {
			for (let dz = -ring; dz <= ring; dz++) {
				if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
				const c = ground(fake, 264 + dx, 264 + dz);
				if (c === null) continue;
				let ok = true;
				for (let a = -3; a <= 3 && ok; a++) {
					for (let b = -3; b <= 3 && ok; b++) {
						const g = ground(fake, c.x + a, c.z + b);
						ok = g !== null && Math.abs(g.y - c.y) <= 1;
					}
				}
				if (ok) return c;
			}
		}
	}
	throw new Error('no flat dry site near the middle of the patch');
}

// ---- the sim ----

type Dir = { v: 1; state: string; wave: number; sessions: number; flags: { won: number; crafted: boolean; defenceToast: boolean; blastWarned: boolean } };
type Event = { tick: number; state: string; wave: number };
type Placed = { name: string; x: number; y: number; z: number; facing: Facing };

type Sim = {
	fake: FakeHost;
	treasure: Cell;
	ticks(): number;
	/** Every change of the stored director state, in order (the record is written at transitions only). */
	events: Event[];
	/** CPU time (ms) of every step, and whether the navigator spent expansions in it. */
	steps: { ms: number; searched: boolean }[];
	run(n: number): void;
	until(pred: () => boolean, max: number, what: string): number;
	/** The director record as the pack stored it. */
	dir(): Dir;
	/** The gate sites on the map (`siege:gate0..2`). */
	gates(): { x: number; z: number }[];
	/** Crafts through the real `applyCraft`; the host sees it through `notifyCraft` like main.ts does. */
	craft(id: string): boolean;
	/** Adds items to the inventory (what he mined; never a drop). */
	stock(items: Record<string, number>): void;
	/** Puts a block down on the ground of the free column nearest to (x, z); returns what it placed. */
	place(name: string, x: number, z: number, facing?: Facing): Placed;
	/** Digs a placed block up and puts it down again (the refill). */
	replace(p: Placed): void;
	/** He puts his treasure block down again where it stood. */
	putTreasureBack(): void;
	/** The block ids of the cube of radius `r` around the treasure cell, in a fixed order (the treasure cell itself is left out). */
	cube(r: number): number[];
	/** The ticks of wave number `wave`: from its `active` to the next state. */
	waveTicks(wave: number): number;
};

type SimOpts = { tuning?: unknown; director?: unknown };

/** What the navigator spent in the step being run (the sim counts it from outside, by wrapping the prototype). */
let spent = 0;
beforeAll(() => {
	const real = Navigator.prototype.step;
	vi.spyOn(Navigator.prototype, 'step').mockImplementation(function (this: Navigator, budget?: number): number {
		const n = real.call(this, budget);
		spent += n;
		return n;
	});
});
afterAll(() => { vi.restoreAllMocks(); });

function makeSim(o: SimOpts = {}): Sim {
	const storage = { siege: { ...(o.tuning === undefined ? {} : { tuning: o.tuning }), ...(o.director === undefined ? {} : { director: o.director }) } };
	const fake = createFakeHost({ packs: [siege], active: ['siege'], mods: { enabled: ['siege'], storage }, seed: 1, wraps: true });
	for (let cx = 13; cx <= 19; cx++) for (let cz = 13; cz <= 19; cz++) fake.world.ensureChunk(cx, cz);
	const treasure = findSite(fake);
	// He stands two blocks east of the treasure, on the ground.
	const stand = ground(fake, treasure.x + 2, treasure.z)!;
	fake.player.x = stand.x + 0.5; fake.player.y = stand.y; fake.player.z = stand.z + 0.5;
	fake.placeTreasure(treasure.x, treasure.y, treasure.z);
	const dir = (): Dir => (fake.mods.get()?.storage['siege']?.['director'] ?? record()) as Dir;
	const events: Event[] = [];
	const steps: { ms: number; searched: boolean }[] = [];
	const taken = new Set<string>();
	let ticks = 0, last = '';
	const step = (): void => {
		spent = 0;
		// CPU time of this process, not wall time: a loaded machine (a parallel full run) stretches the wall clock of a step 2 to 10 times
		// with no change in the work it does (the old wall-clock reading flaked in two gates). A real slowdown still adds CPU time.
		const c0 = process.cpuUsage();
		fake.step(0.1);
		const c1 = process.cpuUsage(c0);
		steps.push({ ms: (c1.user + c1.system) / 1000, searched: spent > 0 });
		ticks++;
		const d = dir(), key = `${d.state}:${d.wave}`;
		if (key !== last) { last = key; events.push({ tick: ticks, state: d.state, wave: d.wave }); }
	};
	step(); // the first tick: the record the load wrote is the first event
	const sim: Sim = {
		fake, treasure, events, steps, dir,
		ticks: () => ticks,
		run: (n) => { for (let i = 0; i < n; i++) step(); },
		until(pred, max, what) {
			for (let i = 0; i < max; i++) {
				if (pred()) return i;
				step();
			}
			if (pred()) return max;
			throw new Error(`${what} did not hold in ${max} ticks (state ${JSON.stringify(dir())})`);
		},
		gates: () => [0, 1, 2].flatMap((i) => { const m = fake.rec.markers.get(`siege:gate${i}`); return m === undefined ? [] : [{ x: m.x, z: m.z }]; }),
		craft(id) {
			const out = applyCraft(fake.player, RECIPE(id), false, () => undefined);
			if (out.ok) fake.notifyCraft(0, id, out.kind);
			return out.ok;
		},
		stock(items) {
			const inv = { ...fake.player.inventory };
			for (const [k, n] of Object.entries(items)) inv[k] = (inv[k] ?? 0) + n;
			fake.player.inventory = inv;
		},
		place(name, x, z, facing = 0) {
			for (let r = 0; r <= 3; r++) {
				for (let dx = -r; dx <= r; dx++) {
					for (let dz = -r; dz <= r; dz++) {
						if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
						const cx = x + dx, cz = z + dz, g = ground(fake, cx, cz);
						if (g === null || taken.has(`${cx},${cz}`) || (cx === treasure.x && cz === treasure.z)) continue;
						taken.add(`${cx},${cz}`);
						fake.edit(g.x, g.y, g.z, defence(name, facing), 'place');
						return { name, x: g.x, y: g.y, z: g.z, facing };
					}
				}
			}
			throw new Error(`no ground to put ${name} near ${x},${z}`);
		},
		replace(p) {
			fake.edit(p.x, p.y, p.z, 0, 'mine');
			fake.edit(p.x, p.y, p.z, defence(p.name, p.facing), 'place');
		},
		putTreasureBack() {
			fake.player.inventory = { ...fake.player.inventory, treasure_block: 0 };
			fake.placeTreasure(treasure.x, treasure.y, treasure.z);
		},
		cube(r) {
			const out: number[] = [];
			for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) {
				if (x === 0 && y === 0 && z === 0) continue;
				out.push(fake.cell(treasure.x + x, treasure.y + y, treasure.z + z));
			}
			return out;
		},
		waveTicks(wave) {
			const a = events.find((e) => e.state === 'active' && e.wave === wave - 1);
			const b = events.find((e) => e.tick > (a?.tick ?? Infinity) && e.state !== 'active');
			if (a === undefined || b === undefined) throw new Error(`wave ${wave} has no start or no end in ${JSON.stringify(events)}`);
			return b.tick - a.tick;
		},
	};
	return sim;
}

/** Runs the wave that is coming to its end (the stored `wave` counts up); returns whether it was won. */
function playWave(s: Sim, max = 12_000): boolean {
	const before = s.dir();
	s.until(() => s.dir().wave > before.wave, max, `wave ${before.wave + 1} to end`);
	return s.dir().flags.won > before.flags.won;
}

/** The lane of the next wave: from the treasure to the first gate (call it in `warn`, when the gate stands). */
function lane(s: Sim): { ux: number; uz: number; bearing: number; card: number; facing: Facing } {
	const T = s.treasure, g = s.gates()[0];
	const bearing = (Math.atan2(g.z - T.z, g.x - T.x) * 180) / Math.PI;
	const card = Math.round(bearing / 90) * 90;
	const len = Math.hypot(g.x - T.x, g.z - T.z);
	// Facing 0, 1, 2, 3 = N (-z), E (+x), S (+z), W (-x); a bearing of 0 degrees is +x.
	const facing = ({ 0: 1, 90: 2, 180: 3, [-180]: 3, [-90]: 0 } as Record<number, Facing>)[card];
	return { ux: (g.x - T.x) / len, uz: (g.z - T.z) / len, bearing, card, facing };
}

/** Crafts the research of tier 1 with ores he "mined" (only the drops of the waves are never given). */
function learnShooters(s: Sim): void {
	s.stock({ iron_ore: 8, stone: 24 });
	expect(s.craft('siege_shooters')).toBe(true);
}

// ---- (a) wave 1 ----

describe('wave 1 against one Berry Turret', () => {
	it('is WON, the zombies drop bone, the treasure stands untouched', () => {
		const s = makeSim({ tuning: fast() });
		learnShooters(s);
		s.stock({ moss_block: 6, iron_ore: 4 });
		expect(s.craft('siege_berry_turret')).toBe(true);
		expect(s.fake.player.inventory.berry_turret).toBe(1);
		s.until(() => s.dir().state === 'warn', 1000, 'the warning');
		s.run(5);
		expect(s.gates()).toHaveLength(1);
		const { ux, uz } = lane(s);
		const T = s.treasure;
		// He puts the turret down between the gate and the treasure, three blocks out.
		const turret = s.place('berry_turret', Math.round(T.x + ux * 3), Math.round(T.z + uz * 3));
		// A second turret that is already empty (gray): it does nothing in the wave, and the win fills it.
		const dry = ground(s.fake, T.x - 3, T.z + 3)!;
		s.fake.edit(dry.x, dry.y, dry.z, variantId(BLOCK_BY_NAME['berry_turret'].id, 2, true), 'place');
		expect(s.fake.mods.get()?.storage['siege']?.['ammo']).toBeUndefined();
		expect(playWave(s)).toBe(true);
		expect(s.dir()).toMatchObject({ state: 'idle', wave: 1, flags: { won: 1, crafted: true } });
		expect(s.events.map((e) => e.state)).toEqual(['off', 'armed', 'warn', 'active', 'idle']);
		// Three zombies came out of the gate and all three were beaten; the treasure never fell.
		expect(s.fake.rec.mobs.filter((c) => c.op === 'spawn' && c.model === 'zombie')).toHaveLength(3);
		expect(s.fake.liveMobs.size).toBe(0);
		expect(s.fake.treasureCell).toEqual(T);
		expect(s.fake.treasureToasts).toEqual([]);
		// The drops: one bone each, given by the rules, not on the bar.
		expect(s.fake.player.inventory.bone).toBe(3);
		expect(s.fake.out.given.filter((g) => g.item === 'bone')).toEqual(Array(3).fill({ item: 'bone', count: 1, hotbar: false }));
		// The first win says what a big wave can do from now on, in the same toast, once.
		expect(s.fake.out.toasts.filter((t) => t.text.startsWith(WON_TEXT)).map((t) => t.text)).toEqual([`${WON_TEXT} ${BLAST_WARNING_TEXT}`]);
		// The turret fired, and the won wave filled it again by itself: no entry in the ammo record, the block is the full one.
		const shots = s.fake.rec.fx.filter((f) => f.op === 'shot').length;
		expect(shots).toBeGreaterThan(0);
		expect(s.fake.mods.get()?.storage['siege']?.['ammo']).toBeUndefined();
		expect(s.fake.cell(turret.x, turret.y, turret.z)).toBe(defence('berry_turret', turret.facing));
		expect(s.fake.cell(dry.x, dry.y, dry.z)).toBe(defence('berry_turret', 2));   // the gray one is loaded again, its facing kept
		console.log(`sim (a): wave 1 lasted ${s.waveTicks(1) / 10} s of mod time, ${shots} shots`);
	});
});

// ---- (a2) a defence that runs dry ----

describe('a defence that runs dry (solo, through the real composer)', () => {
	it('the solo player is told how to fill it, once: the owner of a defence in solo is the player 0, not nobody', () => {
		const s = makeSim({ tuning: fast({ defences: { berry_turret: { ammo: 1 } } }) });
		learnShooters(s);
		s.stock({ moss_block: 6, iron_ore: 4 });
		expect(s.craft('siege_berry_turret')).toBe(true);
		s.until(() => s.dir().state === 'warn', 1000, 'the warning');
		s.run(5);
		const { ux, uz } = lane(s);
		const T = s.treasure;
		const turret = s.place('berry_turret', Math.round(T.x + ux * 3), Math.round(T.z + uz * 3));
		const told = () => s.fake.out.toasts.map((t) => t.text).filter((t) => t.includes('is empty'));
		s.until(() => told().length > 0, 3000, 'the one shot is spent');
		s.run(50);
		expect(told()).toEqual(['Berry Turret is empty. Dig it up and put it down again.']);
		expect(s.fake.cell(turret.x, turret.y, turret.z)).toBe(variantId(BLOCK_BY_NAME['berry_turret'].id, turret.facing, true));   // it turned gray
	});
});

// ---- (b) the naive child ----

type Lane = { k: number; delta: number; dy: number };

/** The first-wave lane of sessions 1..200: how far the gate's bearing is from the nearest of N, E, S, W, and its height above the treasure. */
let lanes: Lane[] | null = null, scoutSim: Sim | null = null;
function scoutLanes(): Lane[] {
	if (lanes !== null) return lanes;
	const s = (scoutSim = makeSim({ tuning: fast(), director: record({ crafted: true }) }));
	s.fake.player.research.add('siege_shooters');
	const out: Lane[] = [];
	for (let k = 1; k <= 200; k++) {
		s.until(() => s.dir().state === 'warn', 2000, 'the warning');
		s.run(30);
		const { bearing, card } = lane(s);
		const g = s.gates()[0];
		out.push({ k, delta: bearing - card, dy: ground(s.fake, Math.floor(g.x), Math.floor(g.z))!.y - s.treasure.y });
		// A fresh load: the session count (and with it the seed of wave 1) goes up by one.
		s.fake.setPackEnabled('siege', false);
		s.fake.setPackEnabled('siege', true);
		expect(s.dir().sessions).toBe(k + 1);
	}
	return (lanes = out);
}

/** The session whose first lane is off the nearest cardinal direction by about `delta` degrees (level: the gate is within 4 blocks of the treasure's height). */
function sessionFor(delta: number, level: boolean): Lane {
	const pool = scoutLanes().filter((l) => !level || Math.abs(l.dy) <= 4);
	return pool.reduce((best, l) => (Math.abs(Math.abs(l.delta) - delta) < Math.abs(Math.abs(best.delta) - delta) ? l : best));
}

type Naive = { k: number; delta: number; outcome: 'won' | 'soft' | 'hard'; shots: number };

/**
 * A naive child, spec 10.3: he sees the gate, walks six blocks toward it and puts two Pebble Shooters down side by side, turned the way he
 * looks, which is the nearest of the four directions. He does not aim. `cone` overrides the Pebble Shooter's cone (degrees).
 */
function naive(k: number, cone?: number): Naive {
	const tuning = fast(cone === undefined ? {} : { defences: { pebble_shooter: { coneDeg: cone } } });
	const s = makeSim({ tuning, director: record({ sessions: k - 1 }) });
	learnShooters(s);
	s.stock({ moss_block: 4, iron_ore: 2 });
	expect(s.craft('siege_pebble_shooter')).toBe(true);
	expect(s.fake.player.inventory.pebble_shooter).toBe(2);
	s.until(() => s.dir().state === 'warn', 2000, 'the warning');
	s.run(30);
	const T = s.treasure, { ux, uz, facing, bearing, card } = lane(s);
	for (const side of [-1, 1]) s.place('pebble_shooter', Math.round(T.x + ux * 6 - uz * side * 0.7), Math.round(T.z + uz * 6 + ux * side * 0.7), facing);
	const before = s.cube(3);
	const won = playWave(s);
	const intact = before.every((b, i) => b === s.cube(3)[i]);
	const shots = s.fake.rec.fx.filter((f) => f.op === 'shot').length;
	return { k, delta: Math.round(bearing - card), outcome: won ? 'won' : intact && s.fake.treasureCell === null ? 'soft' : 'hard', shots };
}

describe('a naive child (two Pebble Shooters, 6 blocks out toward the gate, turned the nearest of the four ways)', () => {
	// Spec 10.3 asks for "wins or loses softly in >= 3 of 4 facings, and red with the cone set back to 10 degrees". Every first-wave loss is
	// soft by rule (see the crater tests), so "or loses softly" alone cannot make a test go red: this test counts WINS (>= 3 of the 4 facings)
	// and demands that a loss is soft. The four facings are the lane being 0, 10 and 30 degrees off the way he turned (on a level lane) and
	// about 43 degrees off (the worst a nearest-of-four turn can be, on hilly ground: no level lane that far off exists in 200 sessions).
	const picks = () => [sessionFor(0, true), sessionFor(10, true), sessionFor(30, true), sessionFor(43, false)];

	it('wins at 0, 10 and 30 degrees off the lane (inside the cone), and loses softly or wins at the worst facing', () => {
		const ps = picks();
		// The picks really are near the angles the test names, so a changed world cannot turn this into four easy lanes.
		expect(Math.abs(ps[0].delta)).toBeLessThan(6);
		expect(Math.abs(Math.abs(ps[1].delta) - 10)).toBeLessThan(4);
		expect(Math.abs(Math.abs(ps[2].delta) - 30)).toBeLessThan(6);
		expect(Math.abs(ps[3].delta)).toBeGreaterThan(38);
		const runs = ps.map((p) => naive(p.k));
		console.log('sim (b): naive child, shipped cone:', runs.map((r) => `${r.delta} deg ${r.outcome} (${r.shots} shots)`).join('; '));
		expect(runs.filter((r) => r.outcome === 'won').length).toBeGreaterThanOrEqual(3);
		expect(runs.slice(0, 3).map((r) => r.outcome)).toEqual(['won', 'won', 'won']);
		for (const r of runs) expect(r.outcome, `${r.delta} degrees off: a lost first wave is soft`).not.toBe('hard');
	});

	it('the same four placements with the cone set back to 10 degrees win in fewer than 3 facings (the instrument can go red)', () => {
		const runs = picks().map((p) => naive(p.k, 10));
		console.log('sim (b): naive child, cone 10:', runs.map((r) => `${r.delta} deg ${r.outcome} (${r.shots} shots)`).join('; '));
		expect(runs.filter((r) => r.outcome === 'won').length).toBeLessThan(3);
		for (const r of runs) expect(r.outcome).not.toBe('hard');
	});
});

// ---- (b2) a lone Pebble Shooter beside the treasure ----

/**
 * A Pebble Shooter at the treasure's own level on the ground of (x, z): a child builds on a flat spot, and a shooter one block lower than
 * the treasure would look along the ground beside it (the terrain, not the treasure, then blocks the line). Stone fills up to the treasure's level.
 */
function levelShooter(s: Sim, x: number, z: number, facing: Facing): void {
	const g = ground(s.fake, x, z)!, y = Math.max(g.y, s.treasure.y);
	for (let h = g.y; h < y; h++) s.fake.edit(x, h, z, BLOCK_BY_NAME['stone'].id, 'place');
	s.fake.edit(x, y, z, defence('pebble_shooter', facing), 'place');
}

describe('a lone Pebble Shooter two blocks from the treasure, put down any of the four ways', () => {
	// The playtest: a child puts it down as it comes and it did nothing (cone 35). With the wide cone (150 degrees each side) the
	// four ways are lost only when the lane is right behind the way it points, so at least 3 of the 4 facings win. The lane is the
	// gate's bearing; each of the four worlds (sessions 0 to 3) has another one. `side` 1: on the gate side of the treasure; -1: on
	// the far side, with the treasure block between the shooter and the mobs (the line of sight sees through it).
	const wins = (cone: number | undefined, session: number, side: 1 | -1): Facing[] => {
		const won: Facing[] = [];
		for (const f of [0, 1, 2, 3] as Facing[]) {
			const s = makeSim({ tuning: fast(cone === undefined ? {} : { defences: { pebble_shooter: { coneDeg: cone } } }), director: record({ sessions: session }) });
			learnShooters(s);
			s.stock({ moss_block: 4, iron_ore: 2 });
			expect(s.craft('siege_pebble_shooter')).toBe(true);
			s.until(() => s.dir().state === 'warn', 2000, 'the warning');
			s.run(30);
			const T = s.treasure, { ux, uz } = lane(s);
			const x = Math.round(T.x + ux * 2 * side), z = Math.round(T.z + uz * 2 * side);
			if (side === 1) s.place('pebble_shooter', x, z, f);
			else levelShooter(s, x, z, f);
			if (playWave(s)) won.push(f);
		}
		return won;
	};

	it('on the gate side: wins at least 3 of the 4 facings, in each of four worlds', () => {
		const per = [0, 1, 2, 3].map((k) => wins(undefined, k, 1));
		console.log(`sim (b2): lone Pebble Shooter, gate side: facings won per world ${JSON.stringify(per)}`);
		for (const w of per) expect(w.length).toBeGreaterThanOrEqual(3);
	});

	it('on the side AWAY from the gate (the treasure between it and the mobs): wins at least 3 of the 4 facings, in each of four worlds', () => {
		const per = [0, 1, 2, 3].map((k) => wins(undefined, k, -1));
		console.log(`sim (b2): lone Pebble Shooter, far side: facings won per world ${JSON.stringify(per)}`);
		for (const w of per) expect(w.length).toBeGreaterThanOrEqual(3);
	});

	it('with the old cone (35 degrees) the same placements win fewer than 3 of 4 facings in every world (the instrument can go red)', () => {
		const per = [0, 1, 2, 3].map((k) => wins(35, k, 1));
		console.log(`sim (b2): lone Pebble Shooter, cone 35: facings won per world ${JSON.stringify(per)}`);
		expect(per.filter((w) => w.length >= 3)).toHaveLength(0);
	});
});

// ---- (b3) a Berry Turret behind a wall ----

describe('a Berry Turret 6 blocks from the treasure inside a stone bunker (walls three blocks high, a roof)', () => {
	it('still shoots: the berry is lobbed, so the walls hide nothing from it (and it hits the zombies)', () => {
		const s = makeSim({ tuning: fast() });
		learnShooters(s);
		s.stock({ moss_block: 6, iron_ore: 4 });
		expect(s.craft('siege_berry_turret')).toBe(true);
		s.until(() => s.dir().state === 'warn', 2000, 'the warning');
		s.run(5);
		const { ux, uz } = lane(s), T = s.treasure;
		const turret = s.place('berry_turret', Math.round(T.x + ux * 6), Math.round(T.z + uz * 6));
		// A bunker: a ring of stone three high round it (radius 2) and a roof over it. From inside no zombie can be seen in a straight
		// line, on any slope.
		for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
			const edge = Math.max(Math.abs(dx), Math.abs(dz)) === 2;
			for (let h = 0; h <= 3; h++) {
				if (h < 3 && !edge) continue;   // the inside stays open, the roof (h 3) covers it
				s.fake.edit(turret.x + dx, turret.y + h, turret.z + dz, BLOCK_BY_NAME['stone'].id, 'place');
			}
		}
		const shots = () => s.fake.rec.fx.filter((f) => f.op === 'shot').length;
		s.until(() => shots() > 0, 3000, 'the first shot');
		s.run(200);
		console.log(`sim (b3): ${shots()} berries from a walled-in turret`);
		expect(shots()).toBeGreaterThan(3);
		expect(s.fake.rec.mobs.filter((c) => c.op === 'hurt').length).toBeGreaterThan(0);
	});
});

// ---- (c) a defence in the bag ----

describe('a crafted defence that is never put down', () => {
	it('the wave is lost SOFTLY within 60 s of the first zombie arriving: the treasure is back on the bar and no block is broken', () => {
		const s = makeSim({ tuning: fast() });
		learnShooters(s);
		s.stock({ moss_block: 6, iron_ore: 4 });
		expect(s.craft('siege_berry_turret')).toBe(true);
		const before = s.cube(3);
		s.until(() => s.dir().state === 'active', 2000, 'the wave');
		const T = s.treasure;
		s.until(() => [...s.fake.liveMobs.values()].some((m) => Math.hypot(m.x - T.x - 0.5, m.z - T.z - 0.5) < 2.5), 3000, 'a zombie at the treasure');
		const tArrive = s.ticks();
		s.until(() => s.dir().state === 'off', 1000, 'the treasure to fall');
		const lostAfter = (s.ticks() - tArrive) / 10;
		console.log(`sim (c): lost ${lostAfter.toFixed(1)} s after the first zombie arrived`);
		expect(lostAfter).toBeLessThanOrEqual(60);
		expect(s.dir()).toMatchObject({ state: 'off', wave: 1, flags: { won: 0 } });
		expect(s.fake.treasureCell).toBeNull();
		expect(s.fake.player.inventory.treasure_block).toBe(1);
		expect(s.fake.treasureToasts).toEqual([LOST_TEXT]);
		expect(s.cube(3)).toEqual(before);
		expect(s.fake.player.inventory.berry_turret).toBe(1);
		expect(s.fake.liveMobs.size).toBe(0);
		// The block put down again arms the siege once more: the loop goes on.
		s.putTreasureBack();
		s.until(() => s.dir().state === 'armed', 100, 'armed again');
	});
});

// ---- (d) the first waves cannot damage the base ----

describe('the crater (spec 7, ruling B9)', () => {
	it('wave < 3 or no won wave: the fall is soft, the cube around the treasure is untouched', () => {
		// Wave 3, but no wave won (two lost before): soft.
		const a = makeSim({ tuning: fast(), director: record({ wave: 2, won: 0, crafted: true }) });
		a.fake.player.research.add('siege_shooters');
		const beforeA = a.cube(3);
		expect(playWave(a)).toBe(false);
		expect(a.cube(3)).toEqual(beforeA);
		expect(a.fake.treasureToasts).toEqual([LOST_TEXT]);
		// A won wave behind him, but wave 1 of the next lot... no: wave 1 itself (wave < 3): soft, and no note (it is told only before a hard one).
		const b = makeSim({ tuning: fast(), director: record({ wave: 0, won: 1, crafted: true }) });
		b.fake.player.research.add('siege_shooters');
		const beforeB = b.cube(3);
		expect(playWave(b)).toBe(false);
		expect(b.cube(3)).toEqual(beforeB);
		expect(b.fake.treasureToasts).toEqual([LOST_TEXT]);
	});

	it('the chain: wave 1 won, wave 2 lost soft WITH the note, wave 3 lost HARD (the base above the ground goes; the ground and an empty turret stay), and the treasure is back each time', () => {
		const s = makeSim({ tuning: fast() });
		learnShooters(s);
		s.stock({ moss_block: 6, iron_ore: 4 });
		expect(s.craft('siege_berry_turret')).toBe(true);
		s.until(() => s.dir().state === 'warn', 2000, 'the warning');
		s.run(5);
		const { ux, uz } = lane(s), T = s.treasure;
		const turret = s.place('berry_turret', Math.round(T.x + ux * 3), Math.round(T.z + uz * 3));
		expect(playWave(s)).toBe(true);
		// Wave 2: he digs the turret up, and loses.
		s.fake.edit(turret.x, turret.y, turret.z, 0, 'mine');
		const before2 = s.cube(3);
		expect(playWave(s)).toBe(false);
		expect(s.cube(3)).toEqual(before2);
		expect(s.fake.treasureToasts).toEqual([`${LOST_TEXT} ${SOFT_NOTE}`]);
		// Wave 3: he has built a stone base near the treasure (two walls, three high, a way in left open) and an EMPTY (gray) Berry Turret
		// stands beside it. Nothing shoots, and he has won a wave: the blast goes.
		s.putTreasureBack();
		const wall = BLOCK_BY_NAME['stone'].id;
		const base: Cell[] = [];
		for (let k = -2; k <= 2; k++) for (let h = 0; h < 3; h++) {
			base.push({ x: T.x - 2, y: T.y + h, z: T.z + k }, { x: T.x + k, y: T.y + h, z: T.z - 2 });
		}
		for (const c of base) s.fake.edit(c.x, c.y, c.z, wall, 'place');
		const gray = variantId(BLOCK_BY_NAME['berry_turret'].id, 1, true);
		const empty: Cell = { x: T.x + 2, y: T.y, z: T.z + 2 };
		s.fake.edit(empty.x, empty.y, empty.z, gray, 'place');
		// A second gray turret perched on top of the wall: the wall block under it must survive the blast (a defence never floats over a hole).
		const perch: Cell = { x: T.x - 2, y: T.y + 3, z: T.z }, support: Cell = { x: perch.x, y: perch.y - 1, z: perch.z };
		s.fake.edit(perch.x, perch.y, perch.z, gray, 'place');
		const read = () => {
			const out = new Map<string, number>();
			for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) for (let z = -3; z <= 3; z++) out.set(`${x},${y},${z}`, s.fake.cell(T.x + x, T.y + y, T.z + z));
			return out;
		};
		const before3 = read();
		const solid3 = [...before3.values()].filter((b) => b > 0).length;
		expect(playWave(s)).toBe(false);
		const after3 = read();
		const gone = [...before3].filter(([k, b]) => after3.get(k) !== b).map(([k]) => k);
		console.log(`sim (d): the wave-3 fall removed ${gone.length} of ${solid3} solid cells in the 7x7x7 cube`);
		// The base above the ground went, all of it that the blast reaches (a wall cell is at most 2.83 blocks from the treasure).
		expect(s.fake.cell(perch.x, perch.y, perch.z)).toBe(gray);
		expect(Math.hypot(support.x - T.x, support.y - T.y, support.z - T.z), 'the support is inside the blast').toBeLessThanOrEqual(3);
		expect(s.fake.cell(support.x, support.y, support.z), 'the block under the perched turret stays').toBe(wall);
		for (const c of base) {
			if (c.x === support.x && c.y === support.y && c.z === support.z) continue;
			const inside = Math.hypot(c.x - T.x, c.y - T.y, c.z - T.z) <= 3;
			expect(s.fake.cell(c.x, c.y, c.z), `base cell ${c.x - T.x},${c.y - T.y},${c.z - T.z}`).toBe(inside ? 0 : wall);   // beyond 3 blocks it stays
		}
		expect(base.filter((c) => Math.hypot(c.x - T.x, c.y - T.y, c.z - T.z) <= 3).length).toBeGreaterThanOrEqual(24);
		expect(gone.length).toBeGreaterThanOrEqual(24);
		expect(solid3 - [...after3.values()].filter((b) => b > 0).length).toBe(gone.length);   // cells only went, none was added
		expect(s.fake.treasureToasts.at(-1)).toBe(LOST_TEXT);
		expect(s.dir().flags.won).toBe(1);
		expect(s.fake.player.inventory.treasure_block).toBe(1);
		// The ground under the treasure stays flat: nothing below the treasure's own level changed (hemisphere), and the empty turret is still there.
		for (const [k, b] of before3) if (Number(k.split(',')[1]) < 0) expect(after3.get(k), `ground cell ${k}`).toBe(b);
		expect(s.fake.cell(empty.x, empty.y, empty.z)).toBe(gray);
		// Nothing farther than 3 blocks from the treasure changed, and nothing below its level.
		for (const k of gone) {
			const [x, y, z] = k.split(',').map(Number);
			expect(Math.hypot(x, y, z), `cell ${k}`).toBeLessThanOrEqual(3 + 1e-9);
			expect(y, `cell ${k}`).toBeGreaterThanOrEqual(0);
		}
	});
});

// ---- (e) the campaign: reachability, wave length, wall time ----

type Campaign = { s: Sim; tiers: { level: number; wave: number }[]; lost: number[]; log: string[] };
let campaignMemo: Campaign | null = null;

/**
 * Four Berry Turrets round the treasure from wave 1 (never dug up: a won wave fills them again by itself), an Arc Cannon once the Cannons are
 * learned, and a bot that spends ONLY what the waves dropped on the research of tier 2 and 3 (the ores it asks for he "mined").
 */
function campaign(): Campaign {
	if (campaignMemo !== null) return campaignMemo;
	const s = makeSim({ tuning: fast() });
	const T = s.treasure, placed: Placed[] = [];
	const put = (name: string, dx: number, dz: number) => placed.push(s.place(name, T.x + dx, T.z + dz));
	s.stock({ iron_ore: 8 + 16, stone: 24, moss_block: 24 });
	expect(s.craft('siege_shooters')).toBe(true);
	for (let i = 0; i < 4; i++) expect(s.craft('siege_berry_turret')).toBe(true);
	for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) put('berry_turret', dx, dz);
	const tiers = [{ level: 1, wave: 0 }], lost: number[] = [], log: string[] = [];
	const inv = () => s.fake.player.inventory;
	let cannon = false;
	for (let w = 1; w <= 14; w++) {
		const won = playWave(s);
		if (!won) lost.push(w);
		log.push(`wave ${w}: ${won ? 'won' : 'lost'}, ${s.waveTicks(w) / 10} s, bone ${inv().bone ?? 0}, string ${inv().string ?? 0}`);
		if (s.fake.treasureCell === null) s.putTreasureBack();
		if (tiers[tiers.length - 1].level === 1 && (inv().bone ?? 0) >= 6) {
			s.stock({ iron_ore: 16, gold_ore: 4 });
			expect(s.craft('siege_cannons')).toBe(true);
			tiers.push({ level: 2, wave: w });
		}
		if (tiers.length >= 2 && !cannon && (inv().bone ?? 0) >= 2) {
			s.stock({ stone: 16, copper_ore: 6 });
			expect(s.craft('siege_arc_cannon')).toBe(true);
			put('arc_cannon', 4, 4);
			cannon = true;
		}
		if (tiers[tiers.length - 1].level === 2 && (inv().string ?? 0) >= 3) {
			s.stock({ copper_ore: 16, gold_ore: 8 });
			expect(s.craft('siege_big_berries')).toBe(true);
			tiers.push({ level: 3, wave: w });
			break;
		}
	}
	console.log(`sim (e): ${log.join('; ')}; tiers ${JSON.stringify(tiers)}`);
	return (campaignMemo = { s, tiers, lost, log });
}

describe('reachability: level 3 from wave drops only', () => {
	it('a strong defence plays on to level 3, each tier within 4 waves of the one before, and every bone and string came from a beaten mob', () => {
		const { s, tiers, lost } = campaign();
		expect(tiers.map((t) => t.level)).toEqual([1, 2, 3]);
		expect(tiers[1].wave - tiers[0].wave).toBeLessThanOrEqual(4);
		expect(tiers[2].wave - tiers[1].wave).toBeLessThanOrEqual(4);
		expect(lost).toEqual([]);
		// The warning about the blast was said once, with the first win, and never again in the many wins after it.
		expect(s.fake.out.toasts.filter((t) => t.text.includes(BLAST_WARNING_TEXT))).toHaveLength(1);
		expect(s.fake.out.toasts.filter((t) => t.text.startsWith(WON_TEXT)).length).toBeGreaterThanOrEqual(5);
		// The bot never put a bone or a string into the bag: everything it spent was given by the rules, one per beaten mob.
		const given = (item: string) => s.fake.out.given.filter((g) => g.item === item).reduce((n, g) => n + g.count, 0);
		expect(given('bone')).toBeGreaterThanOrEqual(6 + 2);
		expect(given('string')).toBeGreaterThanOrEqual(3);
		expect(s.fake.player.research.has('siege_big_berries')).toBe(true);
		// Crawlers (level 2) are what drop string.
		expect(s.fake.rec.mobs.some((c) => c.op === 'spawn' && c.model === 'crawler')).toBe(true);
	});
});

// ---- (f) no wave is longer than 6 minutes ----

describe('how long a wave lasts', () => {
	const SIX_MIN = 360 * 10;

	it('no wave of the campaign lasts over 6 minutes of mod time', () => {
		const { s, log } = campaign();
		const waves = [...new Set(s.events.filter((e) => e.state === 'active').map((e) => e.wave + 1))];
		const lengths = waves.map((w) => s.waveTicks(w));
		console.log(`sim (f): campaign waves lasted ${lengths.map((t) => t / 10).join(', ')} s (${log.length} waves)`);
		expect(lengths.length).toBeGreaterThanOrEqual(5);
		for (const t of lengths) expect(t).toBeLessThanOrEqual(SIX_MIN);
	});

	it('the worst case, a treasure the mobs cannot reach (five stone blocks round it), still ends within 6 minutes', () => {
		const s = makeSim({ tuning: fast() });
		learnShooters(s);
		const T = s.treasure;
		for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]]) s.fake.edit(T.x + dx, T.y + dy, T.z + dz, BLOCK_BY_NAME['stone'].id, 'place');
		s.fake.notifyCraft(0, 'siege_berry_turret', 'block'); // crafted: the siege arms
		playWave(s, 20_000);
		const t = s.waveTicks(1);
		console.log(`sim (f): a sealed treasure: the wave lasted ${t / 10} s, state ${JSON.stringify(s.dir())}`);
		expect(t).toBeLessThanOrEqual(SIX_MIN);
		// The stuck limit is 75 s: with the old 240 s this wave lasted about 290 s.
		expect(t).toBeLessThanOrEqual(180 * 10);
		// The stuck mobs were removed (counted as beaten, no drop), so the treasure still stands and no bone was dropped.
		expect(s.fake.treasureCell).toEqual(T);
		expect(s.fake.player.inventory.bone ?? 0).toBe(0);
	});
});

// ---- (g) wall time ----

let heavyMemo: Sim | null = null;
/**
 * The worst load on the navigator: level 3 (two gates), a wave of 13 to 20 mobs of all three kinds, and a sealed treasure, so every path
 * search runs to its cap and is asked again after the backoff for the whole wave.
 */
function heavy(): Sim {
	if (heavyMemo !== null) return heavyMemo;
	const s = makeSim({ tuning: fast({ director: { ...FAST.director, sizeBase: 10 } }) });
	for (const r of ['siege_shooters', 'siege_cannons', 'siege_big_berries']) s.fake.player.research.add(r);
	const T = s.treasure;
	for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]]) s.fake.edit(T.x + dx, T.y + dy, T.z + dz, BLOCK_BY_NAME['stone'].id, 'place');
	s.fake.notifyCraft(0, 'siege_berry_turret', 'block');
	playWave(s, 20_000);
	expect(s.fake.rec.mobs.filter((c) => c.op === 'spawn' && c.model !== 'gate').length).toBeGreaterThanOrEqual(13);
	expect(s.gates().length + s.fake.rec.mobs.filter((c) => c.op === 'spawn' && c.model === 'gate').length).toBeGreaterThanOrEqual(2);
	return (heavyMemo = s);
}

describe('wall time', () => {
	it('a fake.step that ran a search takes under 8 ms at p95', () => {
		// The waves of the campaign, the 200 gate hunts of the lane scout and the worst case (13+ mobs, two gates, a sealed treasure).
		// One stall of a busy machine moves the p95 of a run by 2 ms (it measured 9.7 and 10.3 at load 20). The best of three runs stays
		// above the limit only when the work itself is slow, so a run that fails is built again from fresh sims, at most twice.
		const q = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor(xs.length * p))];
		const measure = (): { p95: number; n: number } => {
			scoutLanes();
			const sims = [campaign().s, scoutSim!, heavy()];
			const per = sims.map((x) => x.steps.filter((st) => st.searched).map((st) => st.ms).sort((a, b) => a - b));
			const searched = per.flat().sort((a, b) => a - b);
			const all = sims.flatMap((x) => x.steps.map((st) => st.ms)).sort((a, b) => a - b);
			console.log(`sim (g): ${searched.length} steps that ran a search (of ${all.length}): p50 ${q(searched, 0.5).toFixed(2)} ms, p95 ${q(searched, 0.95).toFixed(2)} ms, max ${q(searched, 1).toFixed(2)} ms; per sim p95 ${per.map((xs) => (xs.length === 0 ? 'none' : `${q(xs, 0.95).toFixed(2)} (${xs.length})`)).join(', ')}`);
			return { p95: q(searched, 0.95), n: searched.length };
		};
		const saved = { lanes, scoutSim, campaignMemo, heavyMemo };
		let best = Infinity;
		try {
			for (let attempt = 0; attempt < 3 && !(best < 8); attempt++) {
				if (attempt > 0) { lanes = null; scoutSim = null; campaignMemo = null; heavyMemo = null; }
				const r = measure();
				expect(r.n).toBeGreaterThanOrEqual(500);
				best = Math.min(best, r.p95);
			}
		} finally {
			({ lanes, scoutSim, campaignMemo, heavyMemo } = saved);
		}
		expect(best).toBeLessThan(8);
	});
});

// ---- (h) idle ----

describe('idle play writes nothing', () => {
	const TEN_MIN = 6000;
	const stored = (s: Sim) => JSON.stringify(s.fake.mods.get()?.storage ?? null);

	it('10 minutes with the pack on and nothing crafted: the one sessions write, then nothing', () => {
		const s = makeSim({});
		const dirty = s.fake.out.dirty, saves = s.fake.out.saves, record0 = stored(s);
		expect(dirty).toBe(1); // the sessions write of the load
		s.run(TEN_MIN);
		expect(s.fake.out.dirty).toBe(dirty);
		expect(s.fake.out.saves).toBe(saves);
		expect(stored(s)).toBe(record0);
		expect(s.events.map((e) => e.state)).toEqual(['off']);
		expect(s.fake.rec.mobs).toEqual([]);
	});

	it('10 minutes armed at level 0 (a defence crafted and the treasure down, no research): the arming write, then nothing', () => {
		const s = makeSim({ director: record({ crafted: true }) });
		expect(s.dir().state).toBe('armed'); // the first poll armed it
		const dirty = s.fake.out.dirty, record0 = stored(s);
		expect(dirty).toBe(2); // the sessions write and off -> armed
		// The shipped countdown (2 to 4 minutes) runs out inside these 10 minutes; at level 0 nothing starts and nothing is written.
		s.run(TEN_MIN);
		expect(s.fake.out.dirty).toBe(dirty);
		expect(stored(s)).toBe(record0);
		expect(s.dir().state).toBe('armed');
		expect(s.fake.rec.mobs).toEqual([]);
	});
});

// ---- (j) he walks away ----

describe('a wave while he walks away (spec 6, ruling B4)', () => {
	it('holds beyond 50 blocks: the mobs stand still AND the turret does not shoot; it goes on when he is back within 40 and is won', () => {
		const s = makeSim({ tuning: fast() });
		learnShooters(s);
		s.stock({ moss_block: 6, iron_ore: 4 });
		expect(s.craft('siege_berry_turret')).toBe(true);
		s.until(() => s.dir().state === 'warn', 2000, 'the warning');
		s.run(5);
		const { ux, uz } = lane(s), T = s.treasure;
		s.place('berry_turret', Math.round(T.x + ux * 3), Math.round(T.z + uz * 3));
		const shots = () => s.fake.rec.fx.filter((f) => f.op === 'shot').length;
		const moves = () => s.fake.rec.mobs.filter((c) => c.op === 'move').length;
		s.until(() => shots() > 0, 3000, 'the first shot');
		const home = s.fake.player.x;
		// 60 blocks east of the treasure, level with it: held.
		s.fake.player.x = T.x + 0.5 + 60;
		s.run(5);
		expect(s.fake.rec.hud.get('siege:wave')?.text).toBe(WAITING_TEXT);
		const pos = JSON.stringify([...s.fake.liveMobs.values()].map((m) => [m.x, m.y, m.z])), n = shots(), mv = moves();
		expect(s.fake.liveMobs.size).toBeGreaterThan(0);
		s.run(300);
		expect(JSON.stringify([...s.fake.liveMobs.values()].map((m) => [m.x, m.y, m.z]))).toBe(pos);
		expect(shots()).toBe(n);
		expect(moves()).toBe(mv);
		// 45 blocks: still held (it resumes only within 40).
		s.fake.player.x = T.x + 0.5 + 45;
		s.run(50);
		expect(shots()).toBe(n);
		expect(moves()).toBe(mv);
		// Back home: the wave goes on and he wins it.
		s.fake.player.x = home;
		expect(playWave(s)).toBe(true);
		expect(shots()).toBeGreaterThan(n);
		expect(s.fake.treasureCell).toEqual(T);
		expect(s.dir()).toMatchObject({ state: 'idle', wave: 1, flags: { won: 1 } });
	});
});

// ---- (i) pack off in the middle of a wave ----

describe('the pack switched off in the middle of a wave', () => {
	it('takes down mobs, gates, markers, cracks and every HUD row, in the order the host defined', () => {
		const s = makeSim({ tuning: fast() });
		learnShooters(s);
		s.stock({ moss_block: 6, iron_ore: 4 });
		expect(s.craft('siege_berry_turret')).toBe(true);
		// No turret is put down: the attack on the treasure begins (cracks and the red bar), then he switches the pack off.
		s.until(() => s.fake.rec.fx.some((f) => f.op === 'cracks' && f.cells !== null), 3000, 'the attack');
		expect(s.fake.liveMobs.size).toBeGreaterThan(0);
		expect([...s.fake.rec.hud.keys()].sort()).toEqual(expect.arrayContaining(['siege:attack', 'siege:wave']));
		expect(s.fake.rec.markers.size).toBeGreaterThan(1); // the treasure and a gate
		s.fake.log.length = 0;
		s.fake.setPackEnabled('siege', false);
		console.log('sim (i): host log', JSON.stringify(s.fake.log));
		const log = s.fake.log.filter((l) => !l.startsWith('markers.remove'));
		expect(log).toEqual(['mobs.clear:siege', 'cracks.clear:mod:siege:', 'hud.clearRows:siege', 'hud.setLine:siege:null', 'hud.setBar:siege:null']);
		expect(s.fake.liveMobs.size).toBe(0);
		expect(s.fake.rec.markers.size).toBe(0);
		expect(s.fake.markers()).toEqual([]);
		expect(s.fake.rec.hud.size).toBe(0);
		expect(s.fake.rec.fx.at(-1)).toEqual({ op: 'clearCracks', prefix: 'mod:siege:' });
		expect(s.dir()).toMatchObject({ state: 'off' });
		// The treasure was not lost by this: it still stands.
		expect(s.fake.treasureCell).toEqual(s.treasure);
		// And the game goes on: ticks with the pack off draw nothing.
		const calls = s.fake.rec.mobs.length;
		s.run(100);
		expect(s.fake.rec.mobs.length).toBe(calls);
	});

	it('flushes the ammo first: the turret that fired has its partial ammo in the save', () => {
		const s = makeSim({ tuning: fast() });
		learnShooters(s);
		s.stock({ moss_block: 6, iron_ore: 4 });
		expect(s.craft('siege_berry_turret')).toBe(true);
		s.until(() => s.dir().state === 'warn', 2000, 'the warning');
		s.run(5);
		const { ux, uz } = lane(s), T = s.treasure;
		const turret = s.place('berry_turret', Math.round(T.x + ux * 3), Math.round(T.z + uz * 3));
		s.until(() => s.fake.rec.fx.some((f) => f.op === 'shot'), 3000, 'the first shot');
		expect(s.fake.liveMobs.size).toBeGreaterThan(0);
		const ammo = () => s.fake.mods.get()?.storage['siege']?.['ammo'];
		expect(ammo()).toBeUndefined(); // a wave in progress writes no ammo
		s.fake.setPackEnabled('siege', false);
		expect(ammo()).toMatchObject({ v: 1, e: [[turret.x, turret.y, turret.z, expect.any(Number)]] });
	});
});


// ---- the test codes for parents (docs/siege.md): a whole code wave on the generated world ----

describe('a wave started by a test code', () => {
	it('"Small wave": 3 zombies after a 5 s warning, won against one Berry Turret, and the normal schedule goes on after it', () => {
		const s = makeSim({ tuning: fast() });   // the shipped warning is 20 s here; the code's is 5 s
		learnShooters(s);
		s.stock({ moss_block: 6, iron_ore: 4 });
		expect(s.craft('siege_berry_turret')).toBe(true);
		s.run(20);
		expect(s.dir().state).toBe('armed');
		const sizeBefore = s.fake.rec.mobs.length;
		expect(s.fake.notifyCode(0, 'small wave!')).toBe('A small wave is coming!');
		expect(s.dir().state).toBe('warn');
		const warnAt = s.ticks();
		s.until(() => s.gates().length === 1, 200, 'the gate');
		const { ux, uz } = lane(s);
		const T = s.treasure;
		s.place('berry_turret', Math.round(T.x + ux * 3), Math.round(T.z + uz * 3));
		s.until(() => s.dir().state === 'active', 300, 'the wave to begin');
		expect(s.ticks() - warnAt).toBeLessThan(120);   // about 5 s, not the 20 s of a normal warning
		expect(s.ticks() - warnAt).toBeGreaterThanOrEqual(49);
		expect(playWave(s)).toBe(true);
		expect(s.fake.rec.mobs.slice(sizeBefore).filter((c) => c.op === 'spawn' && c.model === 'zombie')).toHaveLength(3);
		expect(s.dir()).toMatchObject({ state: 'idle', wave: 1, flags: { won: 1, crafted: true } });
		// The normal schedule: a 20 s idle countdown, then a normal warning of 20 s (400 ticks of the code's 50) for wave 2.
		const idleAt = s.ticks();
		s.until(() => s.dir().state === 'warn', 400, 'wave 2 to warn');
		expect(s.ticks() - idleAt).toBeGreaterThanOrEqual(190);
		const warn2 = s.ticks();
		s.until(() => s.dir().state === 'active', 600, 'wave 2 to begin');
		expect(s.ticks() - warn2).toBeGreaterThanOrEqual(190);
		expect(s.events.map((e) => e.state)).toEqual(['off', 'armed', 'warn', 'active', 'idle', 'warn', 'active']);
	});

	it('a code while the wave runs does nothing: the record and the mobs are untouched', () => {
		const s = makeSim({ tuning: fast() });
		learnShooters(s);
		s.stock({ moss_block: 6, iron_ore: 4 });
		expect(s.craft('siege_berry_turret')).toBe(true);
		s.run(20);
		expect(s.fake.notifyCode(0, 'Big wave')).toBe('A big wave is coming!');
		s.until(() => s.dir().state === 'active', 400, 'the wave to begin');
		s.until(() => s.fake.liveMobs.size >= 5, 400, 'five mobs out');
		const before = JSON.stringify(s.fake.mods.get());
		const calls = s.fake.rec.mobs.length;
		expect(s.fake.notifyCode(0, 'Small wave')).toBe('A wave is already coming!');
		expect(JSON.stringify(s.fake.mods.get())).toBe(before);
		expect(s.fake.rec.mobs.length).toBe(calls);
	});
});
