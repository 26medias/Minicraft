/**
 * Every number of the Treasure Siege (spec B sections 2, 3, 5, 6, 7, 8). The rules read them from `resolveTuning(storage.get('tuning'))`,
 * never as literals, so a test (or the e2e run) can make the waves fast. The defaults below are the shipped values.
 *
 * Shape: `director` (waves, timers, distances, the crater), `ai` (stuck and fall rules), `nav` (path search), `combat` (line of sight),
 * `mobs.<name>` and `defences.<block>` (the tables of 5.2 and 5.3), `mp` (multiplayer only). Times are ms of mod time, distances are blocks,
 * speeds blocks/s.
 *
 * `resolveTuning(raw)` validates the override and clamps it to the ranges of ruling B11: a value that is not a finite number (or not
 * a boolean where the default is one) falls back to the default; a number outside the range is clamped; unknown keys are ignored.
 * A range is found by the key's dotted path first (`mp.blastRadius`), then by the leaf key alone (`blastRadius`).
 * A raw object whose `v` is present and not 1 is malformed and reads as the defaults. The record may leave `v` out.
 *
 * Plain literals only, no top-level calls: this module is reached from the pack only through its rules, and a production
 * build must be able to drop it.
 */

export type Pair = readonly [number, number];

export type DirectorTuning = {
	/** First countdown of a world (`armed`): a random time in [lo, hi]. */
	armedMs: Pair;
	/** Countdown after every wave (`idle`). */
	idleMs: Pair;
	/** The first countdown after a load is this much of a fresh one (ruling B6). */
	idleAfterLoadFactor: number;
	/** The warning before a wave: waves 1 to warnLateFromWave - 1, then the late one (ruling B14). */
	warnMs: number;
	warnLateMs: number;
	warnLateFromWave: number;
	/** The big centre-top text lasts this long, then a small row with a draining bar. */
	bigTextMs: number;
	/** `off -> armed` is polled this often. */
	pollMs: number;
	/** Wave size = sizeBase + sizePerLevel * level + floor((wave - 1) / sizeWaveStep), at most liveMax alive. */
	sizeBase: number;
	sizePerLevel: number;
	sizeWaveStep: number;
	liveMax: number;
	/** Gates: gatesLow below gatesHighFromLevel, gatesHigh from it; never more than gateMax. */
	gateMax: number;
	gatesLow: number;
	gatesHigh: number;
	gatesHighFromLevel: number;
	/** The mobs of a wave leave the gates over this long (one per spawnWindowMs / size). */
	spawnWindowMs: number;
	/** A gate stands this far from the treasure (horizontal). */
	gateDistance: Pair;
	gateTriesPerSec: number;
	/** A gate site must have a walker path, or a best node this close to the goal. */
	gateBestNodeRadius: number;
	/** The wave is dropped when no gate is found for this long. */
	gateFallbackMs: number;
	/** A mob whose spawn returned -1 is queued again after this long. */
	respawnRetryMs: number;
	/** A wave starts only within nearDistance of the treasure; a running wave holds beyond it and resumes within resumeDistance (ruling B4). */
	nearDistance: number;
	resumeDistance: number;
	/** The attack on the treasure takes this long, one mob at a time. */
	attackMs: number;
	/** The treasure blast breaks blocks only from this wave, and (blastNeedsWin) only after a won wave (ruling B9). */
	blastBreaksFromWave: number;
	blastNeedsWin: boolean;
	blastRadius: number;
	/** Multiplayer: a wave whose player is away (or held) this long ends with no loss and frees its share of the caps (spec C C31). */
	awayReleaseMs: number;
	/** Multiplayer: waves that run at once in one world. A further wave waits (spec C C22). */
	wavesMax: number;
	/** The test codes for parents (docs/siege.md): "Small wave", "Medium wave" and "Big wave" start a wave of this many mobs now, with this warning. */
	codeWarnMs: number;
	codeSmall: number;
	codeMedium: number;
	codeBig: number;
};

/** Numbers that only a multiplayer world reads (a director whose owner is not the solo player 0). */
export type MpTuning = {
	/** The blast radius of a hard fall in multiplayer. 0: only the treasure goes (spec C C37). Solo keeps `director.blastRadius`. */
	blastRadius: number;
};

export type AiTuning = {
	/** A mob whose distance to the goal does not shrink by stuckProgress in stuckMs of mod time is removed (paused while held). */
	stuckMs: number;
	stuckProgress: number;
	/** A mob with no outgoing edge for this long puffs. */
	noEdgeMs: number;
	/** A mob with no ground under it falls this many cells per tick. */
	fallPerTick: number;
	/** Each tick the next lookAhead cells of a path are read again. */
	lookAhead: number;
};

export type NavTuning = {
	/** Expansions spent per tick. */
	pool: number;
	/** Expansions per search before it returns its best node. */
	cap: number;
	/** A goal with no path is left alone this long. */
	unreachableMs: number;
	/** After a failed or best-node result a mob waits this long. */
	backoffMs: number;
};

export type CombatTuning = {
	/** Line of sight steps along the segment this far. */
	losStep: number;
};

export type MobTuning = {
	hp: number;
	speed: number;
	fromLevel: number;
	weight: number;
	/** Cells of head room the mob needs. */
	height: number;
};

export type ShooterTuning = { range: number; coneDeg: number; vertical: number; damage: number; shotSpeed: number; rate: number; ammo: number };
export type TurretTuning = { range: number; damage: number; shotSpeed: number; rate: number; ammo: number };
export type MineTuning = { radius: number; damage: number; ammo: number };
export type CannonTuning = { range: number; damage: number; splash: number; arc: number; shotSpeed: number; rate: number; ammo: number };

export type Tuning = {
	director: DirectorTuning;
	ai: AiTuning;
	nav: NavTuning;
	combat: CombatTuning;
	mp: MpTuning;
	mobs: { zombie: MobTuning; runner: MobTuning; crawler: MobTuning };
	defences: {
		pebble_shooter: ShooterTuning;
		berry_turret: TurretTuning;
		pop_mine: MineTuning;
		arc_cannon: CannonTuning;
		big_berry_turret: TurretTuning;
	};
};

export const DEFAULT_TUNING: Tuning = {
	director: {
		armedMs: [120_000, 240_000],
		idleMs: [360_000, 720_000],
		idleAfterLoadFactor: 0.5,
		warnMs: 90_000,
		warnLateMs: 45_000,
		warnLateFromWave: 4,
		bigTextMs: 5_000,
		pollMs: 1_000,
		sizeBase: 2,
		sizePerLevel: 1,
		sizeWaveStep: 2,
		liveMax: 20,
		gateMax: 3,
		gatesLow: 1,
		gatesHigh: 2,
		gatesHighFromLevel: 3,
		spawnWindowMs: 20_000,
		gateDistance: [35, 50],
		gateTriesPerSec: 12,
		gateBestNodeRadius: 10,
		gateFallbackMs: 30_000,
		respawnRetryMs: 1_000,
		nearDistance: 50,
		resumeDistance: 40,
		attackMs: 10_000,
		blastBreaksFromWave: 3,
		blastNeedsWin: true,
		blastRadius: 3,
		awayReleaseMs: 180_000,
		wavesMax: 2,
		codeWarnMs: 5_000,
		codeSmall: 3,
		codeMedium: 8,
		codeBig: 20,
	},
	ai: {
		stuckMs: 75_000,
		stuckProgress: 0.5,
		noEdgeMs: 5_000,
		fallPerTick: 3,
		lookAhead: 3,
	},
	nav: {
		pool: 800,
		cap: 20_000,
		unreachableMs: 6_000,
		backoffMs: 6_000,
	},
	combat: {
		losStep: 0.5,
	},
	mp: {
		blastRadius: 0,
	},
	mobs: {
		zombie: { hp: 10, speed: 1.4, fromLevel: 1, weight: 10, height: 2 },
		runner: { hp: 8, speed: 2.4, fromLevel: 2, weight: 6, height: 2 },
		crawler: { hp: 12, speed: 2.0, fromLevel: 2, weight: 5, height: 1 },
	},
	defences: {
		pebble_shooter: { range: 12, coneDeg: 150, vertical: 2, damage: 3, shotSpeed: 13.5, rate: 60, ammo: 120 },
		berry_turret: { range: 10, damage: 2, shotSpeed: 16.5, rate: 50, ammo: 100 },
		pop_mine: { radius: 2.5, damage: 20, ammo: 1 },
		arc_cannon: { range: 16, damage: 6, splash: 2, arc: 4, shotSpeed: 10.5, rate: 15, ammo: 40 },
		big_berry_turret: { range: 12, damage: 4, shotSpeed: 18, rate: 90, ammo: 200 },
	},
};

/** [lo, hi, whole numbers only]. Ruling B11 gives the ranges named there; the others are sane bounds. */
export type Range = readonly [number, number, boolean];

/** The range of every leaf, by the leaf's key. A test pins that every leaf of the defaults has one and that every default is inside it. */
export const TUNING_RANGES: Readonly<Record<string, Range>> = {
	// director: countdowns (B11: first 20 s - 600 s, between waves 20 s - 1800 s, warning 5 s - 300 s)
	armedMs: [20_000, 600_000, true],
	idleMs: [20_000, 1_800_000, true],
	idleAfterLoadFactor: [0.1, 1, false],
	warnMs: [5_000, 300_000, true],
	warnLateMs: [5_000, 300_000, true],
	warnLateFromWave: [1, 99, true],
	bigTextMs: [1_000, 30_000, true],
	pollMs: [250, 10_000, true],
	// wave size terms 1-10, caps (mobs 1-20, gates 1-3)
	sizeBase: [1, 10, true],
	sizePerLevel: [1, 10, true],
	sizeWaveStep: [1, 10, true],
	liveMax: [1, 20, true],
	gateMax: [1, 3, true],
	gatesLow: [1, 3, true],
	gatesHigh: [1, 3, true],
	gatesHighFromLevel: [1, 3, true],
	spawnWindowMs: [2_000, 120_000, true],
	gateDistance: [10, 60, false],
	gateTriesPerSec: [1, 60, true],
	gateBestNodeRadius: [1, 30, false],
	gateFallbackMs: [1_000, 300_000, true],
	respawnRetryMs: [100, 30_000, true],
	// near and resume distances 10-100 (resume < near)
	nearDistance: [10, 100, false],
	resumeDistance: [10, 100, false],
	attackMs: [1_000, 120_000, true],
	blastBreaksFromWave: [1, 99, true],
	blastRadius: [1, 6, false],
	// multiplayer: away release 30 s - 30 min, 1 - 3 waves at once, a hard fall of radius 0 - 3 (whole numbers)
	awayReleaseMs: [30_000, 1_800_000, true],
	wavesMax: [1, 3, true],
	'mp.blastRadius': [0, 3, true],
	// test codes: a warning of 5 s - 300 s like warnMs, a wave of 1 - 20 mobs (20 is liveMax)
	codeWarnMs: [5_000, 300_000, true],
	codeSmall: [1, 20, true],
	codeMedium: [1, 20, true],
	codeBig: [1, 20, true],
	// ai
	stuckMs: [10_000, 1_800_000, true],
	stuckProgress: [0.1, 4, false],
	noEdgeMs: [1_000, 60_000, true],
	fallPerTick: [1, 8, true],
	lookAhead: [1, 8, true],
	// nav (pool 100-3000 expansions)
	pool: [100, 3_000, true],
	cap: [1_000, 100_000, true],
	unreachableMs: [1_000, 60_000, true],
	backoffMs: [1_000, 60_000, true],
	// combat
	losStep: [0.1, 1, false],
	// mobs (speeds 0.2-6 blocks/s, hit points 1-100)
	hp: [1, 100, true],
	speed: [0.2, 6, false],
	fromLevel: [1, 3, true],
	weight: [1, 100, true],
	height: [1, 3, true],
	// defences
	range: [1, 64, false],
	coneDeg: [5, 180, false],
	vertical: [0, 8, false],
	damage: [1, 100, true],
	shotSpeed: [4, 60, false],
	rate: [0, 600, true],
	ammo: [0, 10_000, true],
	radius: [0.5, 8, false],
	splash: [0.5, 6, false],
	arc: [0, 10, false],
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (o: Obj, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

function clampNumber(path: string, key: string, def: number, raw: unknown): number {
	const r = TUNING_RANGES[path] ?? TUNING_RANGES[key];
	if (typeof raw !== 'number' || !Number.isFinite(raw)) return def;
	const n = r[2] ? Math.round(raw) : raw;
	return Math.min(r[1], Math.max(r[0], n));
}

function resolveGroup(def: Obj, raw: unknown, prefix = ''): Obj {
	const src: Obj = isObj(raw) ? raw : {};
	const out: Obj = {};
	for (const key of Object.keys(def)) {
		const d = def[key], r = own(src, key), path = `${prefix}${key}`;
		if (Array.isArray(d)) {
			const lo = Array.isArray(r) && r.length === 2 ? clampNumber(path, key, d[0] as number, r[0]) : (d[0] as number);
			const hi = Array.isArray(r) && r.length === 2 ? clampNumber(path, key, d[1] as number, r[1]) : (d[1] as number);
			out[key] = lo <= hi ? [lo, hi] : [d[0], d[1]];
		} else if (isObj(d)) out[key] = resolveGroup(d, r, `${path}.`);
		else if (typeof d === 'boolean') out[key] = typeof r === 'boolean' ? r : d;
		else out[key] = clampNumber(path, key, d as number, r);
	}
	return out;
}

/** A fresh, validated copy of the defaults with the override applied. Never throws; never shares an object with the defaults or the raw value. */
export function resolveTuning(raw: unknown): Tuning {
	const bad = isObj(raw) && raw.v !== undefined && raw.v !== 1;
	const t = resolveGroup(DEFAULT_TUNING as unknown as Obj, bad ? undefined : raw) as unknown as Tuning;
	const d = t.director;
	// Resume must lie below the hold distance: first the default resume, then the default hold.
	if (!(d.resumeDistance < d.nearDistance)) d.resumeDistance = DEFAULT_TUNING.director.resumeDistance;
	if (!(d.resumeDistance < d.nearDistance)) d.nearDistance = DEFAULT_TUNING.director.nearDistance;
	return t;
}
