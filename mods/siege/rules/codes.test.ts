// Treasure Siege: the test codes for parents ("Small wave", "Medium wave", "Big wave", "Wave now"; docs/siege.md). The director on the fake host,
// through `fake.notifyCode` like the I screen's search box does. Every test can go red: the numbers are told apart (warnMs 30 s against
// codeWarnMs 5 s, a 15-tick idle countdown against a 300-tick warning) so a code that took the normal path would be seen.
import { describe, it, expect, vi } from 'vitest';
import { SOUND } from '../sounds';
import { Caps } from './caps';
import { createSiege } from './siege';
import { DEFAULT_TUNING } from '../tuning';
import {
	CODE_BUSY_TEXT, CODE_FAR_TEXT, CODE_NO_DEFENCE_TEXT, CODE_NO_RESEARCH_TEXT, CODE_NO_TREASURE_TEXT, codeStartText, OTHER_WAVES_TEXT,
} from './director';
import { armedRecord, fastTuning, killAll, makeRig, T0, type Rig, type RigOpts } from './rig.test';

vi.setConfig({ testTimeout: 60_000 });

const state = (r: Rig) => r.siege!.state();
const stored = (r: Rig): Record<string, unknown> => (r.fake.mods.get()?.storage['siege']?.['director'] ?? {}) as Record<string, unknown>;
const code = (r: Rig, text: string): string | undefined => r.fake.notifyCode(0, text);
const zombies = (r: Rig) => r.fake.rec.mobs.filter((c) => c.op === 'spawn' && c.model === 'zombie').length;
const spawns = (r: Rig) => r.fake.rec.mobs.filter((c) => c.op === 'spawn' && ['zombie', 'runner', 'crawler'].includes(c.model as string));
const horns = (r: Rig) => r.fake.rec.sounds.filter((s) => s.name === SOUND.horn).length;

/** The normal warning is 30 s and the normal countdowns are 20 s (1 tick = 0.1 s), so a wave that took the normal path is 300 ticks, a code wave about 50. */
const tuning = (extra: Record<string, unknown> = {}) => fastTuning({ director: { warnMs: 30_000, warnLateMs: 30_000, ...extra } });
/** A rig whose siege is armed (a defence crafted, the treasure down) and whose first countdown is running. */
function armed(o: RigOpts = {}): Rig {
	const r = makeRig({ tuning: tuning(), director: armedRecord('off'), ...o });
	r.run(1);
	expect(state(r).state).toBe('armed');
	return r;
}
const toActive = (r: Rig) => r.until(() => state(r).state === 'active', 1000, 'the wave to begin');

describe('the wave codes: size, spawns and the warning', () => {
	it.each([['Small wave', 3], ['Medium wave', 8], ['Big wave', 20]])('"%s" starts a wave of %i mobs now', (text, size) => {
		const r = armed();
		expect(state(r).countdownMs).toBeGreaterThan(10_000);   // the first countdown was running
		expect(code(r, text)).toBe(codeStartText(text.split(' ')[0].toLowerCase()));
		expect(state(r)).toMatchObject({ state: 'warn', size, wave: 1 });
		expect(horns(r)).toBe(1);
		toActive(r);
		r.until(() => state(r).spawned === size, 2000, 'every mob out of the gate');
		expect(spawns(r)).toHaveLength(size);
		expect(state(r).size).toBe(size);
		expect(state(r).live).toBe(size);
	});

	it('the warning is about 5 s, not the normal 30 s, and the big text and the gate work as in a real wave', () => {
		const r = armed();
		code(r, 'Small wave');
		expect(r.fake.rec.hud.get('siege:wave')).toMatchObject({ text: 'A wave is coming!', big: true });
		const ticks = toActive(r);
		expect(ticks).toBeGreaterThanOrEqual(49);
		expect(ticks).toBeLessThan(120);
		expect(state(r).gates.length).toBeGreaterThan(0);
		expect(r.fake.rec.markers.get('siege:gate0')).toBeDefined();
	});

	it('the codeWarnMs, codeSmall, codeMedium and codeBig of the tuning are what is used (no number is typed in the director)', () => {
		const r = armed({ tuning: tuning({ codeWarnMs: 12_000, codeSmall: 5, codeMedium: 6, codeBig: 7 }) });
		code(r, 'Medium wave');
		expect(state(r).size).toBe(6);
		expect(toActive(r)).toBeGreaterThanOrEqual(119);
		expect(DEFAULT_TUNING.director).toMatchObject({ codeWarnMs: 5_000, codeSmall: 3, codeMedium: 8, codeBig: 20 });
	});

	it('case, spaces and punctuation do not matter, like the core cheats; other text is not a code', () => {
		for (const text of ['small wave', 'SMALLWAVE', '  Small   wave!! ', 'small-wave']) {
			const r = armed();
			expect(code(r, text), text).toBe(codeStartText('small'));
			expect(state(r).size).toBe(3);
		}
		const r = armed();
		for (const text of ['Small waves', 'wave', 'Huge wave', '', '   ', 'Big Boom']) expect(code(r, text), text).toBeUndefined();
		expect(state(r).state).toBe('armed');
	});

	it('"Wave now" is a wave of the normal size (the formula, 2 + level), not a fixed one', () => {
		const l1 = armed();
		code(l1, 'Wave now');
		expect(state(l1).size).toBe(DEFAULT_TUNING.director.sizeBase + DEFAULT_TUNING.director.sizePerLevel * 1);
		const l2 = armed({ research: ['siege_shooters', 'siege_cannons'] });
		code(l2, 'wave now');
		expect(state(l2).size).toBe(DEFAULT_TUNING.director.sizeBase + DEFAULT_TUNING.director.sizePerLevel * 2);
		expect(toActive(l2)).toBeLessThan(120);
	});

	it('the mobs are those of the CURRENT research level: zombies only at level 1; the other kinds join at level 2', () => {
		const l1 = armed();
		code(l1, 'Big wave');
		toActive(l1);
		l1.until(() => state(l1).spawned === 20, 3000, 'twenty spawns');
		expect(zombies(l1)).toBe(20);
		const l2 = armed({ research: ['siege_shooters', 'siege_cannons'] });
		code(l2, 'Big wave');
		toActive(l2);
		l2.until(() => state(l2).spawned === 20, 3000, 'twenty spawns');
		expect(spawns(l2)).toHaveLength(20);
		expect(zombies(l2)).toBeLessThan(20);
	});

	it('the live cap holds: a wave of 20 still counts 20, but no more mobs than the cap are out at once', () => {
		const r = armed({ tuning: tuning({ liveMax: 10 }) });
		code(r, 'Big wave');
		toActive(r);
		r.until(() => state(r).spawned === 10, 3000, 'ten spawns');
		r.run(200);
		expect(state(r)).toMatchObject({ size: 20, spawned: 10, live: 10 });
		killAll(r);
		r.until(() => state(r).spawned === 20, 3000, 'the other ten');
		expect(state(r).size).toBe(20);
	});

	it('a siege that is off in the countdown of its first wave (a defence made, the treasure just down) takes the code as well', () => {
		const r = makeRig({ tuning: tuning(), director: armedRecord('off') });   // no tick yet: still `off`
		expect(state(r).state).toBe('off');
		expect(code(r, 'Small wave')).toBe(codeStartText('small'));
		expect(state(r)).toMatchObject({ state: 'warn', size: 3 });
		expect(toActive(r)).toBeLessThan(120);
	});
});

describe('the wave codes: when they do nothing', () => {
	it('a second code in the warning, or in the wave, only says so: one wave, one horn, the size it had', () => {
		const r = armed();
		code(r, 'Small wave');
		const history = [...state(r).history];
		expect(code(r, 'Big wave')).toBe(CODE_BUSY_TEXT);
		expect(code(r, 'Small wave')).toBe(CODE_BUSY_TEXT);
		expect(state(r)).toMatchObject({ state: 'warn', size: 3 });
		toActive(r);
		expect(code(r, 'Medium wave')).toBe(CODE_BUSY_TEXT);
		expect(code(r, 'Wave now')).toBe(CODE_BUSY_TEXT);
		r.until(() => state(r).spawned === 3, 1000, 'the spawns');
		r.run(50);
		expect(state(r)).toMatchObject({ state: 'active', size: 3, spawned: 3, wave: 1 });
		expect(state(r).history).toEqual([...history, 'active']);
		expect(horns(r)).toBe(1);
		expect(spawns(r)).toHaveLength(3);
	});

	it.each([
		['no treasure down', { treasure: null } as RigOpts, CODE_NO_TREASURE_TEXT],
		['no defence made yet', { director: armedRecord('off', { flags: { won: 0, crafted: false, defenceToast: false } }) } as RigOpts, CODE_NO_DEFENCE_TEXT],
		['nothing researched', { research: [] } as RigOpts, CODE_NO_RESEARCH_TEXT],
		['the player far from the treasure', { player: { x: T0.x + 60.5 } } as RigOpts, CODE_FAR_TEXT],
	])('%s: the toast says what to do, nothing starts, nothing is written', (_what, opts, text) => {
		const r = makeRig({ tuning: tuning(), director: armedRecord('off'), ...opts });
		r.run(2);
		const before = JSON.stringify(r.fake.mods.get());
		const dirty = r.fake.out.dirty, sounds = r.fake.rec.sounds.length, spawned = r.fake.rec.mobs.length;
		for (const t of ['Small wave', 'Medium wave', 'Big wave', 'Wave now']) expect(code(r, t), t).toBe(text);
		expect(['off', 'armed']).toContain(state(r).state);
		expect(JSON.stringify(r.fake.mods.get())).toBe(before);
		expect([r.fake.out.dirty, r.fake.rec.sounds.length, r.fake.rec.mobs.length]).toEqual([dirty, sounds, spawned]);
		expect(horns(r)).toBe(0);
	});

	it('another wave holds the cap (multiplayer rule): the code says so and starts nothing, then starts once the slot is free', () => {
		const r = makeRig({ siege: false, tuning: tuning({ wavesMax: 1 }), director: armedRecord('off') });
		const caps = new Caps({ wavesMax: 1, gateMax: 3 });
		caps.start(99);   // another owner's wave takes the world's only slot
		const s = createSiege(r.api, r.tuning, r.book, r.nav, { caps });
		expect(s.code('smallwave')).toBe(OTHER_WAVES_TEXT);
		expect(s.state().state).toBe('off');
		caps.end(99);
		expect(s.code('smallwave')).toBe(codeStartText('small'));
		expect(s.state().state).toBe('warn');
	});

	it('the pack switched off hears nothing, and no code is a reaction', () => {
		const r = armed();
		r.fake.setPackEnabled('siege', false);
		expect(code(r, 'Small wave')).toBeUndefined();
	});
});

describe('the wave codes: the schedule and the record', () => {
	it('after a code wave the normal idle countdown runs, and the next wave is a normal one (30 s warning, the formula size)', () => {
		const r = armed();
		code(r, 'Big wave');
		toActive(r);
		r.until(() => state(r).spawned === 20, 3000, 'twenty spawns');
		killAll(r);
		r.run(1);
		expect(state(r)).toMatchObject({ state: 'idle', completed: 1, countdownMs: 20_000 });
		expect(state(r).flags.won).toBe(1);
		const toWarn = r.until(() => state(r).state === 'warn', 1000, 'the next wave');
		expect(toWarn).toBeGreaterThanOrEqual(190);
		expect(toWarn).toBeLessThanOrEqual(215);
		expect(state(r)).toMatchObject({ wave: 2, size: 3 });
		expect(r.until(() => state(r).state === 'active', 1000, 'the next wave to begin')).toBeGreaterThanOrEqual(290);
	});

	it('the record keeps the shape of a normal wave at every step: same keys, no new one, and a wave is not saved mid-run', () => {
		const KEYS = ['flags', 'sessions', 'state', 'v', 'wave'], FLAGS = ['blastWarned', 'crafted', 'defenceToast', 'won'];
		const r = armed();
		code(r, 'Medium wave');
		const seen: string[] = [];
		for (let i = 0; i < 400 && state(r).spawned < 8; i++) {
			r.run(1);
			const rec = stored(r);
			expect(Object.keys(rec).sort()).toEqual(KEYS);
			expect(Object.keys(rec.flags as object).sort()).toEqual(FLAGS);
			seen.push(rec.state as string);
		}
		expect(seen).toContain('active');
		expect(r.fake.mods.get()?.storage['siege']).toEqual({ director: stored(r) });   // no other key (the cap-free storage holds the record only)
		// Loaded again in the middle of the wave: the B6 rule gives `idle`, as for a normal wave. The mobs are not saved.
		const r2 = makeRig({ tuning: tuning(), director: stored(r) });
		expect(state(r2).state).toBe('idle');
		expect(state(r2).live).toBe(0);
	});

	it('the wave is the next number and counts as won or lost like any other', () => {
		const r = armed();
		code(r, 'Small wave');
		toActive(r);
		r.until(() => state(r).spawned === 3, 1000, 'the spawns');
		expect(state(r).wave).toBe(1);
		killAll(r);
		r.run(1);
		expect(stored(r)).toMatchObject({ state: 'idle', wave: 1, flags: { won: 1, crafted: true } });
	});
});

describe('the wave codes through the rules as they ship (rules/index.ts)', () => {
	it('"Small wave" reaches the siege of player 0 and starts a wave; a non-code reaches nothing', () => {
		const r = makeRig({ real: true, tuning: tuning(), director: armedRecord('off') });
		r.run(1);
		expect(code(r, 'nothing')).toBeUndefined();
		expect(code(r, 'Small wave')).toBe(codeStartText('small'));
		expect(stored(r)).toMatchObject({ state: 'warn' });
		expect(code(r, 'Small wave')).toBe(CODE_BUSY_TEXT);
		r.run(80);
		expect(stored(r)).toMatchObject({ state: 'active' });
	});
});
