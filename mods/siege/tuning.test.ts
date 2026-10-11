import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_TUNING, resolveTuning, TUNING_RANGES, type Tuning } from './tuning';

type Obj = Record<string, unknown>;
/** Every leaf of the defaults as [path, key, value]. */
function leaves(o: Obj, path: string[] = []): [string[], string, unknown][] {
	return Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null && !Array.isArray(v) ? leaves(v as Obj, [...path, k]) : [[[...path, k], k, v] as [string[], string, unknown]]));
}
/** A raw override with one leaf set. */
function withLeaf(path: string[], value: unknown): Obj {
	const root: Obj = {};
	let cur = root;
	path.slice(0, -1).forEach((k) => { cur = (cur[k] = {}) as Obj; });
	cur[path[path.length - 1]] = value;
	return root;
}
const get = (t: unknown, path: string[]): unknown => path.reduce((o, k) => (o as Obj)[k], t);
/** The range of a leaf: its dotted path first (`mp.blastRadius`), then its key alone, as `resolveTuning` finds it. */
const rangeOf = (path: string[], key: string) => TUNING_RANGES[path.join('.')] ?? TUNING_RANGES[key];

describe('DEFAULT_TUNING holds every number of the spec', () => {
	it('director: countdowns, warnings, sizes, caps, gates, distances, the crater', () => {
		// Catches a default that drifted from the spec (rulings B4, B6, B9, B14 and section 6).
		expect(DEFAULT_TUNING.director).toEqual({
			armedMs: [120_000, 240_000], idleMs: [360_000, 720_000], idleAfterLoadFactor: 0.5,
			warnMs: 90_000, warnLateMs: 45_000, warnLateFromWave: 4, bigTextMs: 5_000, pollMs: 1_000,
			sizeBase: 2, sizePerLevel: 1, sizeWaveStep: 2, liveMax: 20,
			gateMax: 3, gatesLow: 1, gatesHigh: 2, gatesHighFromLevel: 3, spawnWindowMs: 20_000,
			gateDistance: [35, 50], gateTriesPerSec: 12, gateBestNodeRadius: 10, gateFallbackMs: 30_000, respawnRetryMs: 1_000,
			nearDistance: 50, resumeDistance: 40, attackMs: 10_000,
			blastBreaksFromWave: 3, blastNeedsWin: true, blastRadius: 3,
			awayReleaseMs: 180_000, wavesMax: 2,
			codeWarnMs: 5_000, codeSmall: 3, codeMedium: 8, codeBig: 20,   // the test codes for parents (docs/siege.md)
		});
		// Multiplayer only (spec C C37): a hard fall breaks nothing but the treasure until a tuning key raises it.
		expect(DEFAULT_TUNING.mp).toEqual({ blastRadius: 0 });
	});

	it('ai, nav and combat: stuck rules, the pool of 800, the cap of 20000', () => {
		expect(DEFAULT_TUNING.ai).toEqual({ stuckMs: 75_000, stuckProgress: 0.5, noEdgeMs: 5_000, fallPerTick: 3, lookAhead: 3 });
		expect(DEFAULT_TUNING.nav).toEqual({ pool: 800, cap: 20_000, unreachableMs: 6_000, backoffMs: 6_000 });
		expect(DEFAULT_TUNING.combat).toEqual({ losStep: 0.5 });
	});

	it('mobs and defences: the tables of 5.3 and 5.2', () => {
		expect(DEFAULT_TUNING.mobs).toEqual({
			zombie: { hp: 10, speed: 1.4, fromLevel: 1, weight: 10, height: 2 },
			runner: { hp: 8, speed: 2.4, fromLevel: 2, weight: 6, height: 2 },
			crawler: { hp: 12, speed: 2.0, fromLevel: 2, weight: 5, height: 1 },
		});
		expect(DEFAULT_TUNING.defences).toEqual({
			pebble_shooter: { range: 12, coneDeg: 150, vertical: 2, damage: 3, shotSpeed: 13.5, rate: 60, ammo: 120 },
			berry_turret: { range: 10, damage: 2, shotSpeed: 16.5, rate: 50, ammo: 100 },
			pop_mine: { radius: 2.5, damage: 20, ammo: 1 },
			arc_cannon: { range: 16, damage: 6, splash: 2, arc: 4, shotSpeed: 10.5, rate: 15, ammo: 40 },
			big_berry_turret: { range: 12, damage: 4, shotSpeed: 18, rate: 90, ammo: 200 },
		});
	});

	it('every number has a range, every range is used, and every default is inside its range', () => {
		// Catches a new key with no clamp (it would be unvalidated) and a default the clamp would move.
		const keys = new Set<string>();
		for (const [path, key, v] of leaves(DEFAULT_TUNING as unknown as Obj)) {
			if (typeof v === 'boolean') continue;
			keys.add(key);
			keys.add(path.join('.'));
			const r = rangeOf(path, key);
			expect(r, `range for ${key}`).toBeDefined();
			for (const n of Array.isArray(v) ? (v as number[]) : [v as number]) {
				expect(n, key).toBeGreaterThanOrEqual(r[0]);
				expect(n, key).toBeLessThanOrEqual(r[1]);
				if (r[2]) expect(Number.isInteger(n), key).toBe(true);
			}
		}
		expect(Object.keys(TUNING_RANGES).filter((k) => !keys.has(k))).toEqual([]);
		expect(resolveTuning(undefined)).toEqual(DEFAULT_TUNING);
	});

	it('the ranges of ruling B11', () => {
		const r = TUNING_RANGES;
		expect([r.armedMs[0], r.armedMs[1]]).toEqual([20_000, 600_000]);
		expect([r.idleMs[0], r.idleMs[1]]).toEqual([20_000, 1_800_000]);
		expect([r.warnMs[0], r.warnMs[1]]).toEqual([5_000, 300_000]);
		expect([r.sizeBase[0], r.sizeBase[1], r.sizePerLevel[1], r.sizeWaveStep[1]]).toEqual([1, 10, 10, 10]);
		expect([r.liveMax[1], r.gateMax[1]]).toEqual([20, 3]);
		expect([r.speed[0], r.speed[1]]).toEqual([0.2, 6]);
		expect([r.hp[0], r.hp[1]]).toEqual([1, 100]);
		expect([r.blastBreaksFromWave[0], r.blastBreaksFromWave[1]]).toEqual([1, 99]);
		expect([r.idleAfterLoadFactor[0], r.idleAfterLoadFactor[1]]).toEqual([0.1, 1]);
		expect([r.nearDistance[0], r.nearDistance[1], r.resumeDistance[0], r.resumeDistance[1]]).toEqual([10, 100, 10, 100]);
		expect([r.pool[0], r.pool[1]]).toEqual([100, 3000]);
	});
});

describe('the multiplayer keys (spec C section 9)', () => {
	it('awayReleaseMs: 180 s by default, 30 s to 30 min, whole milliseconds', () => {
		const d = (v: unknown) => resolveTuning({ director: { awayReleaseMs: v } }).director.awayReleaseMs;
		expect(d(undefined)).toBe(180_000);
		expect(d(1)).toBe(30_000);
		expect(d(1e12)).toBe(1_800_000);
		expect(d(60_000.4)).toBe(60_000);
		expect(d('x')).toBe(180_000);
	});

	it('wavesMax: 2 by default, 1 to 3, whole numbers', () => {
		const d = (v: unknown) => resolveTuning({ director: { wavesMax: v } }).director.wavesMax;
		expect(d(undefined)).toBe(2);
		expect(d(0)).toBe(1);
		expect(d(99)).toBe(3);
		expect(d(2.4)).toBe(2);
		expect(d(NaN)).toBe(2);
	});

	it('mp.blastRadius: 0 by default, 0 to 3, whole numbers; the solo director.blastRadius keeps its own range (1 to 6)', () => {
		// Both keys end in `blastRadius`: the range is found by the dotted path first, or the solo range (minimum 1) would stop the 0.
		const mp = (v: unknown) => resolveTuning({ mp: { blastRadius: v } }).mp.blastRadius;
		expect(mp(undefined)).toBe(0);
		expect(mp(0)).toBe(0);
		expect(mp(-4)).toBe(0);
		expect(mp(9)).toBe(3);
		expect(mp(1.6)).toBe(2);
		expect(mp('3')).toBe(0);
		expect(resolveTuning({ director: { blastRadius: 0 } }).director.blastRadius).toBe(1);
		expect(resolveTuning({ director: { blastRadius: 9 } }).director.blastRadius).toBe(6);
		expect(resolveTuning({ mp: { blastRadius: 2 } }).director.blastRadius).toBe(3);   // the groups do not leak into each other
	});
});

describe('resolveTuning clamps every class of value', () => {
	it('an out-of-range number is clamped to the range, whole numbers are rounded', () => {
		// Catches a clamp that returns the default instead, or one that lets 1e9 ms through.
		expect(resolveTuning({ director: { armedMs: [1, 9e9] } }).director.armedMs).toEqual([20_000, 600_000]);
		expect(resolveTuning({ director: { warnMs: 1 } }).director.warnMs).toBe(5_000);
		expect(resolveTuning({ director: { warnMs: 1e9 } }).director.warnMs).toBe(300_000);
		expect(resolveTuning({ director: { sizeBase: 99 } }).director.sizeBase).toBe(10);
		expect(resolveTuning({ director: { sizeBase: 0 } }).director.sizeBase).toBe(1);
		expect(resolveTuning({ director: { sizeBase: 3.6 } }).director.sizeBase).toBe(4);
		expect(resolveTuning({ director: { liveMax: 500 } }).director.liveMax).toBe(20);
		// The test codes: a warning of 5 s - 300 s, a wave of 1 - 20 mobs.
		expect(resolveTuning({ director: { codeWarnMs: 1 } }).director.codeWarnMs).toBe(5_000);
		expect(resolveTuning({ director: { codeWarnMs: 1e9 } }).director.codeWarnMs).toBe(300_000);
		expect(resolveTuning({ director: { codeSmall: 0 } }).director.codeSmall).toBe(1);
		expect(resolveTuning({ director: { codeMedium: 4.4 } }).director.codeMedium).toBe(4);
		expect(resolveTuning({ director: { codeBig: 99 } }).director.codeBig).toBe(20);
		expect(resolveTuning({ director: { gateMax: 9 } }).director.gateMax).toBe(3);
		expect(resolveTuning({ mobs: { zombie: { speed: 100 } } }).mobs.zombie.speed).toBe(6);
		expect(resolveTuning({ mobs: { zombie: { speed: 0 } } }).mobs.zombie.speed).toBe(0.2);
		expect(resolveTuning({ mobs: { runner: { hp: 5000 } } }).mobs.runner.hp).toBe(100);
		expect(resolveTuning({ director: { blastBreaksFromWave: 0 } }).director.blastBreaksFromWave).toBe(1);
		expect(resolveTuning({ director: { idleAfterLoadFactor: 5 } }).director.idleAfterLoadFactor).toBe(1);
		expect(resolveTuning({ nav: { pool: 1 } }).nav.pool).toBe(100);
		expect(resolveTuning({ nav: { pool: 1e6 } }).nav.pool).toBe(3000);
		expect(resolveTuning({ defences: { pop_mine: { radius: 1.25 } } }).defences.pop_mine.radius).toBe(1.25);
	});

	it('a bad value falls back to the default: NaN, Infinity, strings, null, objects, wrong-length pairs, a boolean for a number', () => {
		for (const bad of [NaN, Infinity, -Infinity, '5', null, {}, [], true, undefined]) {
			expect(resolveTuning({ director: { warnMs: bad } }).director.warnMs, String(bad)).toBe(90_000);
			expect(resolveTuning({ mobs: { crawler: { hp: bad } } }).mobs.crawler.hp, String(bad)).toBe(12);
		}
		for (const bad of [1, 'ab', [1], [1, 2, 3], null, [NaN, NaN]]) expect(resolveTuning({ director: { armedMs: bad } }).director.armedMs, JSON.stringify(bad)).toEqual([120_000, 240_000]);
		// The boolean flag: only a boolean counts.
		expect(resolveTuning({ director: { blastNeedsWin: 0 } }).director.blastNeedsWin).toBe(true);
		expect(resolveTuning({ director: { blastNeedsWin: 'false' } }).director.blastNeedsWin).toBe(true);
		expect(resolveTuning({ director: { blastNeedsWin: false } }).director.blastNeedsWin).toBe(false);
	});

	it('a pair with the low end above the high end falls back to the default pair', () => {
		expect(resolveTuning({ director: { idleMs: [900_000, 400_000] } }).director.idleMs).toEqual([360_000, 720_000]);
		expect(resolveTuning({ director: { gateDistance: [45, 20] } }).director.gateDistance).toEqual([35, 50]);
		expect(resolveTuning({ director: { gateDistance: [20, 25] } }).director.gateDistance).toEqual([20, 25]);
	});

	it('the resume distance stays below the hold distance', () => {
		// Catches a hold that never resumes (resume >= hold would flip every tick or never).
		const d = (x: unknown) => resolveTuning(x).director;
		expect(d({ director: { nearDistance: 30 } })).toMatchObject({ nearDistance: 50, resumeDistance: 40 });
		expect(d({ director: { nearDistance: 30, resumeDistance: 20 } })).toMatchObject({ nearDistance: 30, resumeDistance: 20 });
		expect(d({ director: { resumeDistance: 90 } })).toMatchObject({ nearDistance: 50, resumeDistance: 40 });
		expect(d({ director: { nearDistance: 80, resumeDistance: 60 } })).toMatchObject({ nearDistance: 80, resumeDistance: 60 });
	});

	it('the e2e fast timers lie inside the ranges (they come back unchanged)', () => {
		const fast = { director: { armedMs: [20_000, 20_000], idleMs: [20_000, 20_000], warnMs: 5_000, warnLateMs: 5_000, spawnWindowMs: 4_000, attackMs: 3_000, nearDistance: 100, resumeDistance: 90 } };
		const t = resolveTuning(fast);
		expect(t.director).toMatchObject(fast.director);
	});

	it('every leaf of the defaults reads an override inside its range back, and clamps one outside it', () => {
		// One test over every key: the clamp is data-driven, so a key added without a range or with the wrong type of default shows here.
		for (const [path, key, v] of leaves(DEFAULT_TUNING as unknown as Obj)) {
			if (typeof v === 'boolean') continue;
			const r = rangeOf(path, key);
			const pair = Array.isArray(v);
			const mid = r[2] ? Math.round((r[0] + r[1]) / 2) : (r[0] + r[1]) / 2;
			if (key === 'nearDistance' || key === 'resumeDistance') continue; // covered above: they check each other
			const inside = pair ? [mid, mid] : mid;
			expect(get(resolveTuning(withLeaf(path, inside)), path), path.join('.')).toEqual(inside);
			const low = get(resolveTuning(withLeaf(path, pair ? [-1e12, -1e12] : -1e12)), path);
			const high = get(resolveTuning(withLeaf(path, pair ? [1e12, 1e12] : 1e12)), path);
			expect(low, path.join('.')).toEqual(pair ? [r[0], r[0]] : r[0]);
			expect(high, path.join('.')).toEqual(pair ? [r[1], r[1]] : r[1]);
		}
	});

	it('unknown keys and a malformed record read as the defaults; a record with v other than 1 too; v: 1 is accepted', () => {
		expect(resolveTuning({ nonsense: 1, director: { nope: 2 } })).toEqual(DEFAULT_TUNING);
		for (const bad of [null, undefined, 7, 'x', [], [1, 2], true]) expect(resolveTuning(bad)).toEqual(DEFAULT_TUNING);
		expect(resolveTuning({ v: 2, director: { warnMs: 20_000 } })).toEqual(DEFAULT_TUNING);
		expect(resolveTuning({ v: 1, director: { warnMs: 20_000 } }).director.warnMs).toBe(20_000);
		expect(resolveTuning({ director: { warnMs: 20_000 } }).director.warnMs).toBe(20_000);
	});

	it('reads own keys only: a record that inherits its groups from a prototype is ignored', () => {
		// Catches a plain o[k] read: an inherited director would be taken as the override.
		const inherited: Obj = Object.create({ director: { warnMs: 20_000 }, mobs: { zombie: { hp: 99 } } });
		expect(resolveTuning(inherited)).toEqual(DEFAULT_TUNING);
		const nested: Obj = { director: Object.create({ warnMs: 20_000 }) };
		expect(resolveTuning(nested).director.warnMs).toBe(90_000);
	});

	it('returns a fresh copy: changing it changes neither the defaults nor the next result, and __proto__ in the record does nothing', () => {
		const a = resolveTuning(undefined);
		a.director.warnMs = 1;
		a.director.armedMs = [1, 2];
		a.mobs.zombie.hp = 99;
		expect(DEFAULT_TUNING.director.warnMs).toBe(90_000);
		expect(DEFAULT_TUNING.director.armedMs).toEqual([120_000, 240_000]);
		expect(DEFAULT_TUNING.mobs.zombie.hp).toBe(10);
		expect(resolveTuning(undefined).director.warnMs).toBe(90_000);
		const evil = JSON.parse('{"__proto__":{"polluted":1},"director":{"__proto__":{"warnMs":5000}}}') as unknown;
		const t: Tuning = resolveTuning(evil);
		expect(t.director.warnMs).toBe(90_000);
		expect(({} as Obj).polluted).toBeUndefined();
	});
});

/**
 * The source with its comments removed (line and block), so a comment that names a key does not count as a read.
 * A small scanner: it skips string and template literals (so `'//'` in a string stays) and does not parse regex literals or `${}` holes,
 * which the rules code does not need. Exported only for the self-test below.
 */
export function stripComments(src: string): string {
	let out = '';
	let i = 0;
	while (i < src.length) {
		const c = src[i]!;
		const n = src[i + 1];
		if (c === '/' && n === '/') {
			while (i < src.length && src[i] !== '\n') i++;
		} else if (c === '/' && n === '*') {
			const end = src.indexOf('*/', i + 2);
			i = end < 0 ? src.length : end + 2;
			out += ' ';
		} else if (c === "'" || c === '"' || c === '`') {
			let j = i + 1;
			while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
			out += src.slice(i, j + 1);
			i = j + 1;
		} else {
			out += c;
			i++;
		}
	}
	return out;
}

describe('no dead key (final review 1, finding 2)', () => {
	// Six keys once sat in the table and did nothing: an override such as maxDrop 1 changed nothing and said nothing. Every leaf of the
	// defaults must be read by the rules code (mods/siege/**, no tests, not tuning.ts itself) as `.key` or as a destructured `key`.
	const root = new URL('.', import.meta.url).pathname;
	const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
	const code = files(root).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('tuning.ts')).map((f) => stripComments(readFileSync(f, 'utf8'))).join('\n');
	// mob and defence rows are keyed by name; their own fields are leaves too.
	it('stripComments removes line and block comments and keeps string contents', () => {
		const src = "const a = x.keep; // dead: x.gone\n/* x.gone2 */ const u = 'http://x.gone3'; /** x.gone4\n * x.gone5 */ let q = `a//b`;";
		const out = stripComments(src);
		expect(out).toContain('x.keep');
		expect(out).toContain("'http://x.gone3'");
		expect(out).toContain('`a//b`');
		expect(out).not.toMatch(/x\.gone\b/);
		for (const dead of ['gone2', 'gone4', 'gone5']) expect(out).not.toContain(dead);
	});
	it('a key named only in a comment is not read (the regex finds nothing once comments are stripped)', () => {
		const re = (key: string): RegExp => new RegExp(`\\.${key}\\b|[{,]\\s*${key}\\s*[,}:]|\\['${key}'\\]`);
		const src = 'const a = 5; // reads cfg.attackMs here\n/* { attackMs } */';
		expect(re('attackMs').test(src)).toBe(true); // raw source: the comment fools the regex
		expect(re('attackMs').test(stripComments(src))).toBe(false);
	});
	it.each([...new Set(leaves(DEFAULT_TUNING as unknown as Obj).map(([, k]) => k))])('the key %s is read by the rules', (key) => {
		expect(new RegExp(`\\.${key}\\b|[{,]\\s*${key}\\s*[,}:]|\\['${key}'\\]`).test(code)).toBe(true);
	});
});
