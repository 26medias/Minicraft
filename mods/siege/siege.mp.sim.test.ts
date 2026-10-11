// Treasure Siege C2b.1: the multiplayer simulation (spec C section 9). The REAL pack and rules (`siegeRules`) run on the fake MULTI host
// with a roster of two or three players. Each player owns a treasure and a wave. The tests read only what a player or the save can see:
// the stored director record of each player (storage scope = his key), the markers, the live mobs, the HUD rows, the toasts, the gives
// and the sounds of each player. `fake.step` is the only clock (0.1 s of mod time).
// The world is FLAT (`loadFlat`): the tests are about owners, not about terrain. The solo sim (siege.sim.test.ts) plays on a real patch.
// Only the countdowns and the warning are shortened (storage key `tuning`). The tuning merge is DEEP per section: a shallow merge of
// `{ director: { awayReleaseMs } }` would drop the fast countdowns, and a default wave would then not start inside the tick limit of `until`.
// It is named `.test.ts` because it imports the fake host (`mods/_test/pack.test.ts` scans every other `.ts` file under `mods/`).
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { createFakeHost, type FakeHost } from '../../src/mods/host-fake';
import { colorForRosterIndex } from '../../src/mods/palette';
import { packRecipes } from '../../src/mods/registry';
import { applyCraft } from '../../src/game/craft-apply';
import { RECIPES } from '../../src/data/recipes.data';
import { BLOCK_BY_NAME } from '../../src/data/blocks.data';
import { variantId } from '../../src/mods/variants';
import type { Cell } from '../../src/mods/types';
import type { LiveMob } from '../../src/mods/port-recorder';
import siege from './pack';
import { Navigator } from './rules/nav';
import { SOUND } from './sounds';
import { BLAST_WARNING_TEXT, OTHER_WAVES_TEXT, WAITING_TEXT, WON_TEXT } from './rules/director';

vi.setConfig({ testTimeout: 300_000 });

const GROUND = 20;
const STONE = BLOCK_BY_NAME['stone'].id;
type Facing = 0 | 1 | 2 | 3;
type Obj = Record<string, unknown>;
const RECIPE = (id: string) => [...RECIPES, ...packRecipes([siege])].find((r) => r.id === id)!;
const block = (name: string, facing: Facing = 0, empty = false): number => variantId(BLOCK_BY_NAME[name].id, facing, empty);

const WAIT_ROW = 'Other waves go first. Yours is next.';
// A short gate ring (20 to 30 blocks) keeps the loaded patch small: building the chunks is the slow part of a sim.
const FAST = { director: { armedMs: [20_000, 20_000], idleMs: [20_000, 20_000], warnMs: 20_000, warnLateMs: 20_000, gateDistance: [20, 30] } };
const record = () => ({ v: 1, state: 'off', wave: 0, sessions: 0, flags: { won: 0, crafted: true, defenceToast: true, blastWarned: false } });

/** The wrapped x delta from a to b (the short way round a 512 world). */
const dxw = (a: number, b: number): number => { const d = (((b - a) % 512) + 512) % 512; return d > 256 ? d - 512 : d; };
const wrapX = (x: number): number => ((x % 512) + 512) % 512;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A deep merge: objects merge key by key, anything else (numbers, arrays) is replaced. */
function merge(base: Obj, over: Obj): Obj {
	const out: Obj = { ...base };
	for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k] as Obj, v) : v;
	return out;
}

type Dir = { v: 1; state: string; wave: number; sessions: number; flags: { won: number; crafted: boolean; defenceToast: boolean; blastWarned: boolean } };
type Placed = { name: string; x: number; y: number; z: number; facing: Facing };

type MpOpts = {
	/** A raw tuning override (storage `tuning`), merged DEEP over the fast countdowns. */
	tuning?: unknown;
	/** Player names in roster order (default noah, ben). Each name is also the player key. */
	players?: string[];
	/** The second player is a friend who helps: he has no treasure and no wave. */
	friendOnly?: boolean;
	/** Players (by key) who own a treasure but have no research: no wave ever starts for them. */
	waveless?: string[];
	/** The research every player with a wave has (default: Shooters, level 1). The three tiers make level 3. */
	research?: string[];
	/** Treasure sites (x, z) in roster order. Default: 60 blocks apart. */
	sites?: [number, number][];
	/** Two players 31 blocks apart on x: their kingdom boxes touch and do not overlap. */
	pair?: boolean;
	/** Blocks of flat ground loaded round each treasure (default 38). */
	margin?: number;
	/** Nobody has crafted a defence yet: the directors start with `crafted: false` and `defenceToast: false` (the default is a world that crafted already). */
	uncrafted?: boolean;
	/** Extra keys of the world storage (the ammo record). */
	storage?: Obj;
	/** A stone ring of this radius (3 high, one gap on the east side) round every treasure: the paths must go round it, so the navigator has real work. */
	walls?: number;
	/** Runs after the roster and the treasures are set and before the pack starts (blocks that must stand when the rules start). */
	setup?: (fake: FakeHost) => void;
};

type MpSim = {
	fake: FakeHost;
	/** Roster ids (keys 'noah' and 'ben' by default). They change when a player rejoins. */
	readonly a: number; readonly b: number; readonly c: number;
	idOf(key: string): number;
	treasure(id: number): Cell;
	run(n: number): void;
	until(pred: () => boolean, max: number, what: string): number;
	ticks(): number;
	/** The director record of a player (his storage scope). */
	dir(id: number): Dir;
	/** The gate markers `siege:gate:<key>:<n>` of a player. */
	gates(id: number): { x: number; z: number }[];
	/** The live mobs of a player (they wear his palette colour). Gates are not mobs here. */
	mobsOf(id: number): LiveMob[];
	/** Waits for one mob of a player. */
	firstMob(id: number): LiveMob;
	craft(id: number, recipe: string): boolean;
	stock(id: number, items: Record<string, number>): void;
	place(id: number, name: string, x: number, z: number, facing?: Facing): Placed;
	/** Crafts through the real `applyCraft` and `notifyCraft`, waits for his gate, and puts the turret three blocks out on the lane. */
	craftAndPlaceTurret(id: number): Placed;
	/** Leaves the world (exit) and joins again: a new roster id, a new session. His kingdom stays. */
	rejoin(id: number): number;
	/** The block ids of the cube of radius r round his treasure (the treasure cell is left out). */
	cube(id: number, r: number): number[];
	/** The keys of every navigator request since this sim began. */
	navKeys(): string[];
	/** CPU time (ms) of each step, and whether the navigator spent expansions in it. */
	steps: { ms: number; searched: boolean }[];
	/** The wave row of a player's HUD. */
	waveRow(id: number): string | null;
};

/** What the navigator spent in the step being run (counted from outside, by wrapping the prototype). */
let spent = 0;
const requestSpy: { calls: () => string[] } = { calls: () => [] };
beforeAll(() => {
	const real = Navigator.prototype.step;
	vi.spyOn(Navigator.prototype, 'step').mockImplementation(function (this: Navigator, budget?: number): number {
		const n = real.call(this, budget);
		spent += n;
		return n;
	});
	const req = vi.spyOn(Navigator.prototype, 'request');
	requestSpy.calls = () => req.mock.calls.map((c) => c[0] as string);
});
afterAll(() => { vi.restoreAllMocks(); });

const DEFAULT_SITES: [number, number][] = [[234, 270], [284, 270], [259, 320]];
const label = (key: string): string => key[0].toUpperCase() + key.slice(1);

function makeMpSim(o: MpOpts = {}): MpSim {
	const keys = o.players ?? ['noah', 'ben'];
	const sites = o.sites ?? (o.pair === true ? [[234, 270], [265, 270]] as [number, number][] : DEFAULT_SITES).slice(0, keys.length);
	const tuning = merge(FAST, (o.tuning ?? {}) as Obj);
	const storage: Obj = { tuning, ...(o.storage ?? {}) };
	// Every player's director record is preseeded with `crafted: true`: a director stays `off` until a defence is crafted.
	const scopes = Object.fromEntries(keys.map((k) => [k, { director: o.uncrafted === true ? { ...record(), flags: { won: 0, crafted: false, defenceToast: false, blastWarned: false } } : record() }]));
	const fake = createFakeHost({ multi: true, packs: [siege], mods: { enabled: ['siege'], storage: { siege: storage }, scopes: { siege: scopes } }, seed: 1, wraps: true });
	// Flat chunks round every treasure: the gate ring, the lanes and the kingdoms. Only these exist (a chunk costs 20 ms to build).
	const loaded = new Set<string>();
	const margin = o.margin ?? 38;
	for (const [sx, sz] of sites) {
		for (let x = sx - margin; x <= sx + margin + 15; x += 16) {
			for (let z = sz - margin; z <= sz + margin + 15; z += 16) {
				const cx = Math.floor(wrapX(x) / 16), cz = Math.floor(z / 16);
				if (!loaded.has(`${cx},${cz}`)) { loaded.add(`${cx},${cz}`); fake.loadFlat(cx, cz); }
			}
		}
	}
	const ids = new Map<string, number>();
	const stand = (i: number) => ({ x: sites[i][0] + 2.5, y: GROUND, z: sites[i][1] + 0.5 });
	const hasWave = (i: number) => !(o.friendOnly === true && i === 1) && !(o.waveless ?? []).includes(keys[i]);
	const join = (i: number): number => {
		const id = fake.addPlayer({ name: label(keys[i]), key: keys[i], ...stand(i) });
		ids.set(keys[i], id);
		fake.setResearch(id, hasWave(i) ? (o.research ?? ['siege_shooters']) : []);
		return id;
	};
	keys.forEach((_k, i) => {
		const id = join(i);
		if (!(o.friendOnly === true && i === 1)) fake.placeTreasure(sites[i][0], GROUND, sites[i][1], id);
	});
	if (o.walls !== undefined) {
		const R = o.walls;
		for (const [sx, sz] of sites) {
			for (let dx = -R; dx <= R; dx++) {
				for (let dz = -R; dz <= R; dz++) {
					if (Math.max(Math.abs(dx), Math.abs(dz)) !== R || (dx === R && Math.abs(dz) <= 1)) continue;   // the gap is on the east side
					for (let y = GROUND; y < GROUND + 3; y++) fake.edit(wrapX(sx + dx), y, sz + dz, STONE, 'place');
				}
			}
		}
	}
	o.setup?.(fake);
	// The pack starts here: the roster and the blocks are in place before its `init` (a player joins before it; `onJoin` runs after).
	fake.setPackEnabled('siege', true);

	const keyOf = (id: number): string => [...ids].find(([, v]) => v === id)![0];
	const indexOf = (id: number): number => keys.indexOf(keyOf(id));
	const treasure = (id: number): Cell => ({ x: sites[indexOf(id)][0], y: GROUND, z: sites[indexOf(id)][1] });
	const colorOf = (id: number): string | undefined => fake.core.roster().find((p) => p.id === id)?.color;
	const navStart = requestSpy.calls().length;
	const steps: { ms: number; searched: boolean }[] = [];
	let ticks = 0;
	const step = (): void => {
		spent = 0;
		const c0 = process.cpuUsage();   // CPU time, not wall time: a loaded machine stretches the clock with no change in the work
		fake.step(0.1);
		const c1 = process.cpuUsage(c0);
		steps.push({ ms: (c1.user + c1.system) / 1000, searched: spent > 0 });
		ticks++;
	};
	const bags = new Map<number, { inventory: Record<string, number>; tools: { owned: number[]; equipped: number }; hotbar: number[]; selected: number; research: Set<string> }>();
	const bag = (id: number) => {
		let b = bags.get(id);
		if (b === undefined) bags.set(id, (b = { inventory: {}, tools: { owned: [0], equipped: 0 }, hotbar: Array<number>(9).fill(0), selected: 0, research: new Set(['siege_shooters']) }));
		return b;
	};
	const taken = new Set<string>();
	const sim: MpSim = {
		fake,
		get a() { return ids.get(keys[0])!; },
		get b() { return ids.get(keys[1])!; },
		get c() { return ids.get(keys[2])!; },
		idOf: (key) => ids.get(key)!,
		treasure,
		steps,
		ticks: () => ticks,
		run(n) { for (let i = 0; i < n; i++) step(); },
		until(pred, max, what) {
			for (let i = 0; i < max; i++) {
				if (pred()) return i;
				step();
			}
			if (pred()) return max;
			throw new Error(`${what} did not hold in ${max} ticks (a: ${JSON.stringify(sim.dir(sim.a))})`);
		},
		dir: (id) => (fake.mods.get()?.scopes?.['siege']?.[keyOf(id)]?.['director'] ?? record()) as Dir,
		gates: (id) => [0, 1, 2].flatMap((n) => { const m = fake.rec.markers.get(`siege:gate:${keyOf(id)}:${n}`); return m === undefined ? [] : [{ x: m.x, z: m.z }]; }),
		mobsOf: (id) => [...fake.liveMobs.values()].filter((m) => m.model !== 'gate' && m.tint !== null && m.tint === colorOf(id)),
		firstMob(id) {
			sim.until(() => sim.mobsOf(id).length > 0, 3000, `${keyOf(id)} has a mob`);
			return sim.mobsOf(id)[0];
		},
		craft(id, recipe) {
			const out = applyCraft(bag(id), RECIPE(recipe), false, () => undefined);
			if (out.ok) fake.notifyCraft(id, recipe, out.kind);
			return out.ok;
		},
		stock(id, items) {
			const b = bag(id);
			const inv = { ...b.inventory };
			for (const [k, n] of Object.entries(items)) inv[k] = (inv[k] ?? 0) + n;
			b.inventory = inv;
		},
		place(id, name, x, z, facing = 0) {
			const T = treasure(id), me = stand(indexOf(id));
			for (let r = 0; r <= 3; r++) {
				for (let dx = -r; dx <= r; dx++) {
					for (let dz = -r; dz <= r; dz++) {
						if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
						const cx = wrapX(x + dx), cz = z + dz;
						if (taken.has(`${cx},${cz}`) || (cx === T.x && cz === T.z) || (Math.abs(dxw(cx, Math.floor(me.x))) <= 1 && Math.abs(cz - Math.floor(me.z)) <= 1)) continue;
						taken.add(`${cx},${cz}`);
						fake.edit(cx, GROUND, cz, block(name, facing), 'place');
						return { name, x: cx, y: GROUND, z: cz, facing };
					}
				}
			}
			throw new Error(`no ground to put ${name} near ${x},${z}`);
		},
		craftAndPlaceTurret(id) {
			sim.stock(id, { moss_block: 6, iron_ore: 4 });
			expect(sim.craft(id, 'siege_berry_turret')).toBe(true);
			sim.until(() => sim.gates(id).length > 0, 3000, `the gate of ${keyOf(id)} stands`);
			const T = treasure(id), g = sim.gates(id)[0];
			const ex = dxw(T.x + 0.5, g.x), ez = g.z - (T.z + 0.5), len = Math.hypot(ex, ez);
			return sim.place(id, 'berry_turret', Math.round(T.x + (ex / len) * 3), Math.round(T.z + (ez / len) * 3));
		},
		rejoin(id) {
			const i = indexOf(id);
			fake.removePlayer(id, 'exit');
			return join(i);
		},
		cube(id, r) {
			const T = treasure(id), out: number[] = [];
			for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) {
				if (x === 0 && y === 0 && z === 0) continue;
				out.push(fake.cell(wrapX(T.x + x), T.y + y, T.z + z));
			}
			return out;
		},
		navKeys: () => requestSpy.calls().slice(navStart),
		waveRow: (id) => fake.hudOf(id).get('siege:wave')?.text ?? null,
	};
	return sim;
}

/** The latest crack call under a key (a null `cells` is a clear). */
const lastCracks = (s: MpSim, key: string) => s.fake.rec.fx.filter((f) => f.op === 'cracks' && f.key === `mod:siege:${key}`).at(-1) as { cells: Cell[] | null } | undefined;

describe('siege in multiplayer (spec C §9)', () => {
	it("a wins while b's wave runs", () => {
		const s = makeMpSim({ tuning: { director: { awayReleaseMs: 1_800_000 } } });   // b stays held for the whole run: the default 180 s release must not end her wave
		s.craftAndPlaceTurret(s.a);                                   // a: one Berry Turret on her lane
		s.until(() => s.mobsOf(s.b).length > 0, 3000, "b's wave starts");
		const bt = s.treasure(s.b);
		s.fake.movePlayer(s.b, bt.x + 300, GROUND, bt.z);             // b walks away: her wave is held and her mobs stay alive
		s.until(() => s.dir(s.a).flags.won >= 1, 6000, 'a wins');
		expect(s.dir(s.a).flags.won).toBe(1);
		expect(s.dir(s.b).flags.won).toBe(0);
		expect(s.mobsOf(s.b).length).toBeGreaterThan(0);              // a's win test must ignore b's mobs
		expect(s.dir(s.b).state).toBe('active');
	});

	it('the win toast warns about big waves only where a fall can break blocks (mp.blastRadius above 0)', () => {
		const winToast = (extra: Obj) => {
			const s = makeMpSim({ tuning: merge({ director: { awayReleaseMs: 1_800_000 } }, extra) });
			s.craftAndPlaceTurret(s.a);
			s.until(() => s.mobsOf(s.b).length > 0, 3000, "b's wave starts");
			const bt = s.treasure(s.b);
			s.fake.movePlayer(s.b, bt.x + 300, GROUND, bt.z);
			s.until(() => s.dir(s.a).flags.won >= 1, 6000, 'a wins');
			return { toasts: s.fake.toastsOf(s.a).map((t) => t.text).filter((t) => t.startsWith(WON_TEXT)), warned: s.dir(s.a).flags.blastWarned };
		};
		const narrow = winToast({});
		expect(narrow.toasts).toEqual([WON_TEXT]);                     // radius 0: the words would be false
		expect(narrow.warned).toBe(false);                             // and the one-time warning stays for a later, wider world
		const wide = winToast({ mp: { blastRadius: 3 } });
		expect(wide.toasts).toEqual([`${WON_TEXT} ${BLAST_WARNING_TEXT}`]);
		expect(wide.warned).toBe(true);
	});

	it("a's treasure mined back while b's mobs live", () => {
		const s = makeMpSim();
		s.until(() => s.mobsOf(s.b).length > 0 && s.mobsOf(s.a).length > 0, 3000, 'both waves start');
		const bMobs = s.mobsOf(s.b).map((m) => m.id);
		const t = s.treasure(s.a);
		s.fake.edit(t.x, t.y, t.z, 0, 'mine');                        // a digs her treasure back up; the host drops the record with the block
		s.run(5);
		expect(s.dir(s.a).state).toBe('off');
		expect(s.mobsOf(s.a)).toEqual([]);
		expect(s.mobsOf(s.b).map((m) => m.id)).toEqual(bMobs);        // b's mobs and wave survive
		expect(s.dir(s.b).state).toMatch(/warn|active/);
	});

	it('both treasures attacked at once', () => {
		const s = makeMpSim({ tuning: { director: { attackMs: 60_000 } } });   // a long attack: the two waves overlap whatever their gate distances
		const cracked = (key: string): boolean => { const c = lastCracks(s, key); return c !== undefined && c.cells !== null; };
		s.until(() => cracked('treasure:noah') && cracked('treasure:ben'), 4000, 'both treasures are cracked');
		const t = s.treasure(s.a);
		s.fake.edit(t.x, t.y, t.z, 0, 'mine');                        // one clear: a's crack group goes
		s.run(5);
		expect(lastCracks(s, 'treasure:noah')?.cells).toBeNull();
		expect(lastCracks(s, 'treasure:ben')?.cells).not.toBeNull();  // b's group is untouched
		expect(lastCracks(s, 'treasure')).toBeUndefined();            // no group without an owner
	});

	it('nav result is not shared between owners', () => {
		const s = makeMpSim();
		s.until(() => s.gates(s.a).length > 0 && s.gates(s.b).length > 0, 3000, 'both gates are set');
		for (const o of [s.a, s.b]) {
			const m = s.firstMob(o);
			const t = s.treasure(o);
			const d0 = Math.hypot(dxw(t.x, m.x), m.z - t.z);
			s.run(100);
			const m2 = s.fake.liveMobs.get(m.id)!;
			expect(Math.hypot(dxw(t.x, m2.x), m2.z - t.z), `owner ${o}: the mob walks to its own treasure`).toBeLessThan(d0);
		}
		const keys = s.navKeys();
		expect(keys.length).toBeGreaterThan(0);
		// Exact owner keys. A loose pattern such as /^(gate|path):[a-z0-9 ]+:/ accepts today's `path:0:walker`, because a gate index looks like an owner key.
		for (const k of keys) expect(k).toMatch(/^(gate|path):(noah|ben):\d/);
		expect(keys.some((k) => k.startsWith('gate:noah:'))).toBe(true);
		expect(keys.some((k) => k.startsWith('gate:ben:'))).toBe(true);
		expect(keys.some((k) => k.startsWith('path:noah:'))).toBe(true);
		expect(keys.some((k) => k.startsWith('path:ben:'))).toBe(true);
	});

	it("a's win refills only near a", () => {
		const far = { x: 300, z: 330 };                               // 89 blocks from a's treasure: beyond nearDistance
		const s = makeMpSim({
			friendOnly: true,
			storage: { ammo: { v: 1, e: [[far.x, GROUND, far.z, 7]] } },
			setup: (fake) => fake.edit(far.x, GROUND, far.z, block('berry_turret'), 'place'),
		});
		s.craftAndPlaceTurret(s.a);
		s.until(() => s.dir(s.a).flags.won >= 1, 6000, 'a wins');
		s.run(2);
		// a's own turret fired and was filled again (its entry is gone). The far defence keeps its 7 shots.
		const ammo = s.fake.mods.get()?.storage['siege']?.['ammo'] as { e: number[][] } | undefined;
		expect(ammo?.e).toEqual([[far.x, GROUND, far.z, 7]]);
	});

	it("empty toast goes to the defence's owner", () => {
		// b's kingdom touches a's. Two Arc Cannons stand at b's west edge, 16 blocks from a's treasure. Their range is raised so that they reach a's mobs; each holds ONE shot.
		const s = makeMpSim({ pair: true, waveless: ['ben'], tuning: { defences: { arc_cannon: { ammo: 1, range: 24 } } } });
		const T = s.treasure(s.a);
		const cannons = [GROUND, GROUND].map((_y, i) => ({ x: T.x + 16, z: T.z + i * 3 }));
		for (const c of cannons) s.fake.edit(c.x, GROUND, c.z, block('arc_cannon'), 'place');
		s.until(() => cannons.every((c) => s.fake.cell(c.x, GROUND, c.z) === block('arc_cannon', 0, true)), 4000, 'both cannons are empty');
		s.run(5);
		const empties = (id: number) => s.fake.toastsOf(id).filter((t) => t.text.includes('is empty'));
		expect(empties(s.b)).toHaveLength(1);                         // told once per owner, not once per cannon
		expect(empties(s.a)).toEqual([]);                             // a's mobs emptied them, but they are not a's
	});

	it("b's turret kills a's mob; drop goes to a", () => {
		// b's kingdom touches a's. b's Arc Cannon stands in b's box, 16 blocks from a's treasure, and shoots a's mobs. b has no wave.
		const s = makeMpSim({ pair: true, waveless: ['ben'], tuning: { defences: { arc_cannon: { range: 24 } } } });
		const T = s.treasure(s.a);
		s.fake.edit(T.x + 16, GROUND, T.z, block('arc_cannon'), 'place');
		s.until(() => s.fake.givenTo(s.a).some((g) => g.item === 'bone'), 4000, 'a gets a bone');
		expect(s.fake.givenTo(s.b)).toEqual([]);                      // b gets no drop for a's mob
		expect(s.fake.toastsOf(s.b)).toEqual([]);                     // and no toast
		expect(s.fake.toastsOf(s.a).some((t) => t.text === '+1 Bone')).toBe(true);
	});

	it("gate not in b's kingdom", () => {
		const SAMPLES = 60;
		const cases: { what: string; sites: [number, number][] }[] = [
			{ what: 'in the middle', sites: [[234, 270], [265, 270]] },
			// b's box crosses the east-west seam (x0 > x1); a's ring reaches across it.
			{ what: 'across the east-west seam', sites: [[484, 300], [3, 300]] },
		];
		// The ring is narrow (30 to 32 blocks) and b's box touches a's: a good part of the ring lies inside b's box + 8, and a part of it in the 8-block band only.
		for (const c of cases) {
			const s = makeMpSim({ sites: c.sites, waveless: ['ben'], tuning: { director: { gateDistance: [30, 32] } } });
			const B = s.treasure(s.b);
			let a = s.a;
			let nearBand = 0;
			for (let k = 0; k < SAMPLES; k++) {
				s.until(() => s.gates(a).length > 0, 600, `a gate stands (sample ${k})`);
				const g = s.gates(a)[0];
				const gx = Math.floor(g.x), gz = Math.floor(g.z);
				const within = (m: number) => Math.abs(dxw(B.x, gx)) <= 15 + m && Math.abs(gz - B.z) <= 15 + m;
				expect(within(8), `${c.what}: gate ${gx},${gz} is inside b's box + 8 (sample ${k})`).toBe(false);
				if (within(8 + 6)) nearBand++;
				a = s.rejoin(a);
			}
			expect(nearBand, `${c.what}: some gates stand just outside the band, so the test saw the margin`).toBeGreaterThan(0);
		}
	});

	it('away wave releases after 180 s', () => {
		const s = makeMpSim({ tuning: { director: { wavesMax: 1 } } });   // one wave at a time: b waits while a's wave holds the slot
		s.until(() => s.mobsOf(s.a).length > 0, 3000, "a's wave starts");
		expect(s.waveRow(s.b)).toBe(WAIT_ROW);
		expect(s.mobsOf(s.b)).toEqual([]);
		const aMobs = s.mobsOf(s.a).map((m) => m.id);
		s.fake.setAway(s.a, true);                                    // a's tab is hidden: her wave is held and frozen
		s.run(500);
		expect(s.dir(s.a).state).toBe('active');                      // not released yet (the release is at 1,800 ticks; the boundary is not tested)
		s.until(() => s.mobsOf(s.a).length === 0, 1400, 'a wave is released');
		expect(aMobs.every((id) => s.fake.rec.mobs.some((c) => c.op === 'remove' && c.id === id && c.how === 'puff'))).toBe(true);
		expect(s.dir(s.a).wave).toBe(0);                              // nothing is lost and the wave number does not rise
		expect(s.dir(s.a).state).toBe('idle');                        // a fresh countdown, the director record is kept
		expect(s.dir(s.a).flags.crafted).toBe(true);
		s.until(() => /warn|active/.test(s.dir(s.b).state), 300, "b's wave takes the free slot");
		s.run(100);
		expect(s.dir(s.a).state).toBe('idle');                        // she is still away: her countdown stands still
	});

	it('third wave waits', () => {
		const s = makeMpSim({ players: ['noah', 'ben', 'cleo'] });
		s.until(() => s.dir(s.a).state === 'warn' && s.dir(s.b).state === 'warn', 1000, 'two waves warn');
		s.run(3);
		expect(s.waveRow(s.c)).toBe(WAIT_ROW);
		expect(s.dir(s.c).state).toBe('armed');
		const t = s.treasure(s.a);
		s.fake.edit(t.x, t.y, t.z, 0, 'mine');                        // a's wave ends
		s.until(() => s.dir(s.c).state === 'warn', 100, "c's wave starts");
		expect(s.waveRow(s.c)).not.toBe(WAIT_ROW);
	});

	it('fight sounds: owner full gain, friend 0.5, the horn for the owner only', () => {
		const s = makeMpSim({ friendOnly: true });                    // b is a friend who helps: he has no treasure and no wave
		s.craftAndPlaceTurret(s.a);
		s.until(() => s.fake.rec.sounds.some((x) => x.name === SOUND.shot), 4000, 'a shot is fired');
		const shots = s.fake.rec.sounds.filter((x) => x.name === SOUND.shot);
		expect(shots.some((x) => x.to === s.a)).toBe(true);
		expect(shots.filter((x) => x.to === s.a).every((x) => x.gain === 1)).toBe(true);
		expect(shots.some((x) => x.to === s.b)).toBe(true);
		expect(shots.filter((x) => x.to === s.b).every((x) => x.gain === 0.5)).toBe(true);
		const horns = s.fake.rec.sounds.filter((x) => x.name === SOUND.horn);
		expect(horns.length).toBeGreaterThan(0);
		expect(horns.every((x) => x.to === s.a)).toBe(true);          // the friend never hears the owner's horn
		expect(s.fake.soundsFor(s.b).some((x) => x.name === SOUND.horn)).toBe(false);
	});

	it('a fall in multiplayer removes only the treasure', () => {
		const run = (extra: Obj) => {
			const s = makeMpSim({ friendOnly: true, tuning: merge({ director: { blastBreaksFromWave: 1, blastNeedsWin: false } }, extra) });
			const T = s.treasure(s.a);
			for (const [dx, dy] of [[-1, 0], [-1, 1], [-2, 0]]) s.fake.edit(T.x + dx, GROUND + dy, T.z, STONE, 'place');   // a small wall the hemisphere could break
			const before = s.cube(s.a, 3);
			s.until(() => s.fake.treasureToasts.length > 0, 5000, "a's treasure falls");
			s.run(3);
			return { s, before, after: s.cube(s.a, 3) };
		};
		const narrow = run({});
		expect(narrow.after).toEqual(narrow.before);                      // radius 0: the cube round the treasure is unchanged
		expect(narrow.s.fake.rec.fx.some((f) => f.op === 'blast')).toBe(false);
		expect(narrow.s.fake.rec.fx.some((f) => f.op === 'puff')).toBe(true);
		expect(narrow.s.fake.treasureToasts.some((t) => t.includes('Next time'))).toBe(false);   // the note would be false
		expect(narrow.s.fake.toastsOf(narrow.s.b).map((t) => t.text)).toEqual(["Noah's treasure fell."]);
		expect(narrow.s.fake.toastsOf(narrow.s.a).some((t) => t.text.includes('treasure fell'))).toBe(false);   // the owner gets the engine's toast only
		expect(narrow.s.fake.soundsFor(narrow.s.a).some((x) => x.name === SOUND.lost)).toBe(true);        // the "lost" sound is the owner's alone
		expect(narrow.s.fake.soundsFor(narrow.s.b).some((x) => x.name === SOUND.lost)).toBe(false);
		// A soft fall right before a hard one says "Next time it can break blocks near it." only where a hard fall can break something.
		const softNote = (extra: Obj) => {
			const s = makeMpSim({ friendOnly: true, tuning: merge({ director: { blastBreaksFromWave: 2, blastNeedsWin: false } }, extra) });
			s.until(() => s.fake.treasureToasts.length > 0, 5000, "a's treasure falls");
			return s.fake.treasureToasts.some((t) => t.includes('Next time'));
		};
		expect(softNote({})).toBe(false);
		expect(softNote({ mp: { blastRadius: 3 } })).toBe(true);
		const wide = run({ mp: { blastRadius: 3 } });
		expect(wide.after).not.toEqual(wide.before);                  // with radius 3 the hemisphere goes
		expect(wide.s.fake.rec.fx.some((f) => f.op === 'blast')).toBe(true);
	});

	it("mobs, gates and markers wear the owner's palette colour", () => {
		const s = makeMpSim();
		const a = s.firstMob(s.a), b = s.firstMob(s.b);
		expect(a.tint).toBe(colorForRosterIndex(0));
		expect(b.tint).toBe(colorForRosterIndex(1));
		expect(a.tint).not.toBe(b.tint);
		const gate = (key: string) => s.fake.rec.markers.get(`siege:gate:${key}:0`);
		expect(gate('noah')?.color).toBe(colorForRosterIndex(0));
		expect(gate('ben')?.color).toBe(colorForRosterIndex(1));
		expect(s.fake.rec.markers.get('siege:treasure:noah')?.color).toBe(colorForRosterIndex(0));   // and so does the treasure on the M map
		expect(s.fake.rec.markers.get('siege:treasure:ben')?.color).toBe(colorForRosterIndex(1));
		const gateTints = s.fake.rec.mobs.flatMap((c) => (c.op === 'spawn' && c.model === 'gate' ? [c.tint] : []));
		expect(gateTints).toContain(colorForRosterIndex(0));          // the gate model wears the colour too
		expect(gateTints).toContain(colorForRosterIndex(1));
	});

	it("a gate may stand inside its owner's own margin: only another player's kingdom keeps gates out", () => {
		const s = makeMpSim({ players: ['noah'], tuning: { director: { gateDistance: [18, 20] } } });   // 3 to 5 blocks outside her box, inside box + 8
		s.until(() => s.gates(s.a).length > 0, 600, 'a gate stands');
	});

	it('a partial tuning override keeps the fast countdowns (deep merge per section)', () => {
		const s = makeMpSim({ tuning: { director: { awayReleaseMs: 1_800_000 } } });
		const t = s.fake.mods.get()?.storage['siege']?.['tuning'] as { director: { armedMs: number[]; idleMs: number[]; warnMs: number; awayReleaseMs: number } };
		expect(t.director.awayReleaseMs).toBe(1_800_000);
		expect(t.director.armedMs).toEqual([20_000, 20_000]);
		expect(t.director.warnMs).toBe(20_000);
	});
});

describe('the caps of the world (spec C C22)', () => {
	it('20 live mobs is a cap on the whole world: two waves share it', () => {
		const s = makeMpSim({ tuning: { director: { liveMax: 4, spawnWindowMs: 2_000 } } });
		const live = (): number => [...s.fake.liveMobs.values()].filter((m) => m.model !== 'gate').length;
		s.until(() => live() > 0, 3000, 'a wave runs');
		let most = 0;
		for (let i = 0; i < 100; i++) {   // 10 s: both waves want 3 mobs, the world allows 4
			s.run(1);
			most = Math.max(most, live());
		}
		expect(most).toBe(4);   // a view that counted only its own mobs would let 6 live
	});

	it('a second wave gets the gates that are free, and at least one', () => {
		const tiers = ['siege_shooters', 'siege_cannons', 'siege_big_berries'];
		const gatesOf = (extra: Obj) => {
			const s = makeMpSim({ research: tiers, tuning: { director: extra } });
			s.until(() => s.dir(s.a).state === 'warn' && s.dir(s.b).state === 'warn', 1000, 'both warn');
			s.run(150);
			return [s.gates(s.a).length, s.gates(s.b).length];
		};
		expect(gatesOf({})).toEqual([2, 1]);                          // level 3: two gates; the second wave gets the one that is left
		expect(gatesOf({ gatesHigh: 3 })).toEqual([3, 1]);            // a first wave that holds all three: the second still gets one
		expect(gatesOf({ gateMax: 2 })).toEqual([2, 1]);
	});
});

describe('away, held and leaving (spec C C31)', () => {
	it('away stops the countdown: nothing warns while he is away, and the warning comes after his return', () => {
		const s = makeMpSim({ players: ['noah'] });
		s.fake.setAway(s.a, true);
		s.run(600);                                                   // 60 s: three countdowns
		expect(s.dir(s.a).state).toBe('armed');
		s.run(100);
		expect(s.dir(s.a).state).toBe('armed');
		s.fake.setAway(s.a, false);
		s.until(() => s.dir(s.a).state === 'warn', 300, 'the warning starts after he is back');
	});

	it('away stops the warning too, with its gates up, and the wave goes on from where it stood', () => {
		const s = makeMpSim({ players: ['noah'] });
		s.until(() => s.dir(s.a).state === 'warn', 600, 'the warning');
		s.until(() => s.gates(s.a).length > 0, 100, 'the gate');
		s.fake.setAway(s.a, true);
		s.run(600);                                                   // three warnings long
		expect(s.dir(s.a).state).toBe('warn');
		expect(s.gates(s.a)).toHaveLength(1);
		s.fake.setAway(s.a, false);
		s.until(() => s.dir(s.a).state === 'active', 300, 'the wave starts after he is back');
	});

	it('a wave held by distance (not away) ends after awayReleaseMs as well, and its mobs puff', () => {
		const s = makeMpSim({ tuning: { director: { awayReleaseMs: 30_000 } } });
		s.firstMob(s.a);
		const mobs = s.mobsOf(s.a).map((m) => m.id);
		const t = s.treasure(s.a);
		s.fake.movePlayer(s.a, t.x + 200, GROUND, t.z);               // far: held, but the tab is not hidden
		s.run(250);
		expect(s.dir(s.a).state).toBe('active');
		s.until(() => s.dir(s.a).state === 'idle', 100, 'the held wave is released');
		expect(s.mobsOf(s.a)).toEqual([]);
		expect(mobs.every((id) => s.fake.rec.mobs.some((c) => c.op === 'remove' && c.id === id && c.how === 'puff'))).toBe(true);
		expect(s.dir(s.a).wave).toBe(0);
		expect(s.gates(s.a)).toEqual([]);
	});

	it('a wave away in the warning ends after awayReleaseMs, with its gate gone', () => {
		const s = makeMpSim({ tuning: { director: { awayReleaseMs: 30_000 } } });
		s.until(() => s.gates(s.a).length > 0, 600, 'the gate');
		s.fake.setAway(s.a, true);
		s.run(250);
		expect(s.dir(s.a).state).toBe('warn');
		s.until(() => s.dir(s.a).state === 'idle', 100, 'released');
		expect(s.gates(s.a)).toEqual([]);
		expect(s.waveRow(s.a)).toBeNull();
	});

	it('a player who is far away at the end of his warning keeps the wave waiting only for awayReleaseMs, then his slot goes to the friend', () => {
		const s = makeMpSim({ tuning: { director: { awayReleaseMs: 30_000, wavesMax: 1 } } });
		s.until(() => s.gates(s.a).length > 0, 600, 'the gate of a');
		expect(s.waveRow(s.b)).toBe(OTHER_WAVES_TEXT);                // one slot: a has it, b is next
		const t = s.treasure(s.a);
		s.fake.movePlayer(s.a, t.x + 200, GROUND, t.z);               // far, with the tab open (not away): only the distance holds the wave
		s.until(() => s.waveRow(s.a) === WAITING_TEXT, 400, 'the warning ends and the wave waits for him');
		s.run(250);                                                   // 25 s of 30
		expect(s.dir(s.a).state).toBe('warn');
		expect(s.waveRow(s.b)).toBe(OTHER_WAVES_TEXT);                // a still holds the slot
		s.until(() => s.dir(s.a).state === 'idle', 100, 'the waiting wave is released');
		expect(s.dir(s.a).wave).toBe(0);                              // nothing was finished: no loss
		expect(s.gates(s.a)).toEqual([]);
		s.until(() => /warn|active/.test(s.dir(s.b).state), 100, "b's wave takes the slot");
	});

	it('the first-defence toast goes to the player who crafted, and to nobody else (not to the solo player 0)', () => {
		const s = makeMpSim({ uncrafted: true });
		s.run(30);
		expect(s.dir(s.a).state).toBe('off');
		expect(s.dir(s.b).state).toBe('off');
		s.fake.notifyCraft(s.b, 'siege_berry_turret', 'block');
		const first = (id: number) => s.fake.toastsOf(id).map((t) => t.text).filter((t) => t.startsWith('Waves are coming'));
		expect(first(s.b)).toEqual(['Waves are coming! Put your Berry Turret next to your treasure.']);
		expect(first(s.a)).toEqual([]);
		expect(s.fake.toastsOf(0)).toEqual([]);
		expect(s.dir(s.b).flags).toMatchObject({ crafted: true, defenceToast: true });
		expect(s.dir(s.a).flags).toMatchObject({ crafted: false, defenceToast: false });   // his craft did not arm his friend
		s.until(() => s.dir(s.b).state === 'armed', 30, 'b armed');
		s.run(100);
		expect(s.dir(s.a).state).toBe('off');
	});

	it('a short absence does not add up: the hold clock starts again when he is back', () => {
		const s = makeMpSim({ tuning: { director: { awayReleaseMs: 30_000 } } });
		s.firstMob(s.a);
		for (let i = 0; i < 3; i++) {
			s.fake.setAway(s.a, true);
			s.run(200);                                               // 20 s of 30
			s.fake.setAway(s.a, false);
			s.run(10);
			expect(s.dir(s.a).state).toBe('active');
		}
		expect(s.mobsOf(s.a).length).toBeGreaterThan(0);
	});

	it('a released wave starts again after a fresh countdown, once he is back', () => {
		const s = makeMpSim({ tuning: { director: { awayReleaseMs: 30_000 } } });
		s.firstMob(s.a);
		s.fake.setAway(s.a, true);
		s.until(() => s.dir(s.a).state === 'idle', 400, 'released');
		s.run(300);
		expect(s.dir(s.a).state).toBe('idle');                        // still away: no countdown runs
		s.fake.setAway(s.a, false);
		s.until(() => s.dir(s.a).state === 'warn', 300, 'a new wave');
		expect(s.dir(s.a).wave).toBe(0);                              // it is still wave 1 (nothing was finished)
	});

	it('a player who leaves takes his wave down and not his friend\'s; he joins again to a fresh countdown', () => {
		const s = makeMpSim();
		s.until(() => s.mobsOf(s.a).length > 0 && s.mobsOf(s.b).length > 0, 3000, 'both waves run');
		const bMobs = s.mobsOf(s.b).map((m) => m.id);
		const a = s.a;
		s.fake.removePlayer(a, 'exit');
		s.run(3);
		expect([...s.fake.liveMobs.values()].filter((m) => m.model !== 'gate').map((m) => m.id).filter((id) => bMobs.includes(id))).toEqual(bMobs);
		expect(s.fake.rec.markers.has('siege:gate:noah:0')).toBe(false);
		expect(s.fake.rec.markers.has('siege:treasure:noah')).toBe(false);
		expect(s.dir(a).state).toBe('active');                        // a world exit keeps the saved state: the next load plays the reload rule
		const again = s.rejoin(a);
		s.run(2);
		expect(s.dir(again).state).toBe('idle');
		expect(s.dir(again).sessions).toBe(2);
		expect(s.mobsOf(again)).toEqual([]);
	});
});

describe('wall time', () => {
	/** Plays `waves` waves of every player with a wave (each treasure is put down again after it fell) and measures the CPU time of each step. */
	function measure(o: MpOpts, waves: number): { phase: number[]; searched: number[] } {
		const s = makeMpSim(o);
		const ids = [s.a, s.b].filter((id) => id === s.a || o.friendOnly !== true);
		s.until(() => ids.every((id) => s.mobsOf(id).length > 0), 3000, 'the waves run');
		const from = s.steps.length;
		for (let k = 1; k <= waves; k++) {
			s.until(() => ids.every((id) => s.dir(id).wave >= k), 6000, `wave ${k} ends`);
			if (k === waves) break;
			for (const id of ids) { const t = s.treasure(id); s.fake.placeTreasure(t.x, t.y, t.z, id); }
		}
		return { phase: s.steps.slice(from).map((x) => x.ms), searched: s.steps.filter((x) => x.searched).map((x) => x.ms) };
	}
	const p95 = (xs: number[]): number => [...xs].sort((x, y) => x - y)[Math.floor(xs.length * 0.95)];
	const p50 = (xs: number[]): number => [...xs].sort((x, y) => x - y)[Math.floor(xs.length * 0.5)];

	it('a fake.step with two waves running takes under 8 ms of CPU at p95, and a step that ran a search under 8 ms at the median', () => {
		// Two stone rings (radius 6) make the paths go round, so the navigator has real work. The 800 expansions of a tick are shared by the
		// sieges; the host tick budget is 8 ms at p95 with two waves. Most steps run no search (the p95 of ALL steps stays near 0.02 ms and
		// would not see a slow navigator), so the steps that ran a search are held to the same bound at the median. Only 32 of them run, so their
		// p95 is the second-largest value and moved between 4 and 7 ms on a quiet machine; the median does not.
		// One stall of a busy machine moves a p95 by 2 ms or more, so this is the best of three runs (as in node-host.sim.test.ts): the test
		// fails only when no run met both bounds. A real slowdown fails all three.
		let bestPhase = Infinity, bestSearched = Infinity;
		for (let attempt = 0; attempt < 3 && !(bestPhase < 8 && bestSearched < 8); attempt++) {
			const two = measure({ walls: 6 }, 8);
			console.log(`sim (mp): two waves ${two.phase.length} steps p95 ${p95(two.phase).toFixed(2)} ms, ${two.searched.length} searched p50 ${p50(two.searched).toFixed(2)} ms p95 ${p95(two.searched).toFixed(2)} ms (run ${attempt + 1})`);
			expect(two.phase.length).toBeGreaterThan(1000);
			expect(two.searched.length).toBeGreaterThan(20);
			bestPhase = Math.min(bestPhase, p95(two.phase));
			bestSearched = Math.min(bestSearched, p50(two.searched));
		}
		expect(bestPhase).toBeLessThan(8);
		expect(bestSearched).toBeLessThan(8);
	});
});
