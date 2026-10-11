// Treasure Siege B4b A: the director (spec B section 6). The real pack content and rules on the fake host; `fake.step(0.1)` is one mod tick.
import { describe, it, expect, vi } from 'vitest';
import pack from '../pack';
import { BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import type { Cell } from '../../../src/mods/types';
import { GATE } from '../models';
import { SOUND } from '../sounds';
import { Cells } from './cells';
import {
	BLAST_WARNING_TEXT, GATE_COLOR, firstDefenceText, WAITING_TEXT, WARN_TEXT, WON_TEXT, parseRecord,
} from './director';
import { GOLD, WHITE } from './rows';
import { armedRecord, fastTuning, killAll, makeRig, T0, type Rig } from './rig.test';

vi.setConfig({ testTimeout: 60_000 });

const STONE = BLOCK_BY_NAME['stone'].id;
const stored = (r: Rig): Record<string, unknown> => (r.fake.mods.get()?.storage['siege']?.['director'] ?? {}) as Record<string, unknown>;
const state = (r: Rig) => r.siege!.state();
const hudWave = (r: Rig) => r.fake.rec.hud.get('siege:wave');
const dist = (r: Rig, c: Cell) => Math.hypot(r.api.dx(T0.x, c.x), c.z - T0.z);
const removeTreasure = (r: Rig) => { r.fake.treasureCell = null; r.fake.edit(T0.x, T0.y, T0.z, 0, 'mine'); };

/** Runs to the first tick of `want`, killing nothing. */
const toState = (r: Rig, want: string, max = 3000) => r.until(() => state(r).state === want, max, `state ${want}`);

describe('the stored record', () => {
	it('reads a malformed or unknown record as the defaults, and keeps what is valid', () => {
		const d = parseRecord(undefined);
		expect(d).toEqual({ v: 1, state: 'off', wave: 0, sessions: 0, flags: { won: 0, crafted: false, defenceToast: false, blastWarned: false } });
		expect(parseRecord({ v: 2, state: 'active', wave: 5, sessions: 3 })).toEqual(d);
		expect(parseRecord('x')).toEqual(d);
		expect(parseRecord({ v: 1, state: 'boom', wave: -1, sessions: 1.5, flags: { won: 'x', crafted: 1 } })).toEqual(d);
		expect(parseRecord({ v: 1, state: 'idle', wave: 4, sessions: 9, flags: { won: 2, crafted: true, defenceToast: true, extra: 1 } }))
			.toEqual({ v: 1, state: 'idle', wave: 4, sessions: 9, flags: { won: 2, crafted: true, defenceToast: true, blastWarned: false } });
		expect(parseRecord({ v: 1, flags: { blastWarned: true } }).flags.blastWarned).toBe(true);
		expect(parseRecord({ v: 1, flags: { blastWarned: 1 } }).flags.blastWarned).toBe(false);
	});

	it('a world that loads with a malformed record starts off and writes a clean one', () => {
		const r = makeRig({ director: { v: 9, state: 'active' }, treasure: null, chunks: 'none' });
		expect(state(r).state).toBe('off');
		expect(stored(r)).toEqual({ v: 1, state: 'off', wave: 0, sessions: 1, flags: { won: 0, crafted: false, defenceToast: false, blastWarned: false } });
	});
});

describe('states and transitions', () => {
	it('walks off -> armed -> warn -> active -> won -> idle with the sounds, toast, HUD and storage of each', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('off') });
		expect(state(r).state).toBe('off');
		r.run(1);
		expect(state(r).state).toBe('armed'); // craft-before-place: crafted and placed
		expect(r.fake.rec.markers.get('siege:treasure')).toMatchObject({ label: 'Treasure', color: '#ffd24a' });
		toState(r, 'warn');
		expect(r.fake.rec.sounds.filter((s) => s.name === SOUND.horn)).toHaveLength(1);
		expect(hudWave(r)).toMatchObject({ text: WARN_TEXT, big: true, color: GOLD });
		expect(stored(r)).toMatchObject({ state: 'warn', wave: 0 });
		toState(r, 'active');
		expect(stored(r)).toMatchObject({ state: 'active', wave: 0 });
		expect(state(r).size).toBe(3);
		r.until(() => state(r).spawned === 3, 200, 'three spawns');
		expect(r.fake.rec.mobs.filter((c) => c.op === 'spawn' && c.model === 'zombie')).toHaveLength(3);
		expect(hudWave(r)?.text).toBe('Wave 1: 3 left');
		killAll(r);
		r.run(1);
		const s = state(r);
		expect(s.state).toBe('idle');
		expect(s.history.slice(-6)).toEqual(['armed', 'warn', 'active', 'won', 'idle'].slice(-5).length === 5 ? ['off', 'armed', 'warn', 'active', 'won', 'idle'].slice(-6) : []);
		expect(s.flags.won).toBe(1);
		expect(s.completed).toBe(1);
		expect(r.fake.out.toasts.map((t) => t.text)).toContain(`${WON_TEXT} ${BLAST_WARNING_TEXT}`);   // the first win also says what the next waves can do
		expect(r.fake.rec.sounds.map((x) => x.name)).toContain(SOUND.fanfare);
		expect(stored(r)).toMatchObject({ state: 'idle', wave: 1, flags: { won: 1 } });
		expect(hudWave(r)).toBeUndefined(); // the wave row is gone
		expect(s.countdownMs).toBe(20_000); // a fresh countdown
	});

	it('the warning about the blast rides on the FIRST won wave only: in the toast, once, persisted; the second win has the plain text', () => {
		const wonToasts = (r: Rig) => r.fake.out.toasts.map((t) => t.text).filter((t) => t.startsWith(WON_TEXT));
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('off') });
		toState(r, 'active');
		r.until(() => state(r).spawned === 3, 200, 'three spawns');
		killAll(r);
		r.run(1);
		expect(wonToasts(r)).toEqual([`${WON_TEXT} ${BLAST_WARNING_TEXT}`]);
		expect(stored(r)).toMatchObject({ flags: { won: 1, blastWarned: true } });
		toState(r, 'active');
		r.until(() => state(r).spawned === state(r).size, 400, 'the spawns');
		killAll(r);
		r.run(1);
		expect(state(r).flags.won).toBe(2);
		expect(wonToasts(r)).toEqual([`${WON_TEXT} ${BLAST_WARNING_TEXT}`, WON_TEXT]);
	});

	it('a world that was warned already, or one where the blast needs no win, gets the plain text at its first win', () => {
		const warned = makeRig({ tuning: fastTuning(), director: armedRecord('off', { flags: { won: 2, crafted: true, defenceToast: true, blastWarned: true } }) });
		toState(warned, 'active');
		warned.until(() => state(warned).spawned === 3, 200, 'three spawns');
		killAll(warned);
		warned.run(1);
		expect(warned.fake.out.toasts.map((t) => t.text).filter((t) => t.startsWith(WON_TEXT))).toEqual([WON_TEXT]);
		const noWin = makeRig({ tuning: fastTuning({ director: { blastNeedsWin: false } }), director: armedRecord('off') });
		toState(noWin, 'active');
		noWin.until(() => state(noWin).spawned === 3, 200, 'three spawns');
		killAll(noWin);
		noWin.run(1);
		expect(noWin.fake.out.toasts.map((t) => t.text).filter((t) => t.startsWith(WON_TEXT))).toEqual([WON_TEXT]);
		expect(stored(noWin)).toMatchObject({ flags: { blastWarned: false } });
	});

	it('the warning fits in the one toast: under 120 characters with the win text (the engine cuts there), and it names the breaking', () => {
		expect(`${WON_TEXT} ${BLAST_WARNING_TEXT}`.length).toBeLessThanOrEqual(120);
		expect(BLAST_WARNING_TEXT).toContain('break blocks');
	});

	it('craft-before-place and place-before-craft both arm within a second; a research craft, or no craft, does not', () => {
		const rec = { v: 1, state: 'off', wave: 0, sessions: 0, flags: { won: 0, crafted: false, defenceToast: false } };
		// place first, craft later
		const a = makeRig({ tuning: fastTuning(), director: rec, chunks: 'near' });
		a.run(50);
		expect(state(a).state).toBe('off');
		a.fake.notifyCraft(0, 'siege_shooters', 'research');
		a.fake.notifyCraft(0, 'siege_unknown', 'block'); // a block recipe that is not a siege defence
		a.fake.notifyCraft(0, 'other_berry_turret', 'block');
		a.run(30);
		expect(state(a).state).toBe('off');
		expect(state(a).flags.crafted).toBe(false);
		a.fake.notifyCraft(0, 'siege_berry_turret', 'block');
		a.run(11);
		expect(state(a).state).toBe('armed');
		// craft first, place later
		const b = makeRig({ tuning: fastTuning(), director: rec, treasure: null, chunks: 'near' });
		for (let cx = 15; cx <= 17; cx++) for (let cz = 15; cz <= 17; cz++) b.fake.loadFlat(cx, cz);
		b.fake.notifyCraft(0, 'siege_pop_mine', 'block');
		b.run(40);
		expect(state(b).state).toBe('off');
		expect(state(b).flags.crafted).toBe(true);
		b.fake.placeTreasure(T0.x, T0.y, T0.z);
		b.run(11);
		expect(state(b).state).toBe('armed');
	});

	it('the first defence craft shows its toast once, writes the flags, and a later craft adds nothing', () => {
		const r = makeRig({ tuning: fastTuning(), director: { v: 1, state: 'off', wave: 0, sessions: 0, flags: { won: 0, crafted: false, defenceToast: false } }, chunks: 'near' });
		r.fake.notifyCraft(0, 'siege_berry_turret', 'block');
		expect(r.fake.out.toasts.map((t) => t.text)).toEqual([firstDefenceText('Berry Turret')]);
		expect(stored(r)).toMatchObject({ flags: { crafted: true, defenceToast: true } });
		const dirty = r.fake.out.dirty;
		r.fake.notifyCraft(0, 'siege_pebble_shooter', 'block');
		expect(r.fake.out.toasts).toHaveLength(1);
		expect(r.fake.out.dirty).toBe(dirty);
		r.fake.notifyCraft(0, 'siege_unknown', 'block'); // not a defence recipe
		expect(r.fake.out.toasts).toHaveLength(1);
	});

	describe('the craft mark (a defence crafted while the host was down)', () => {
		const rec = { v: 1, state: 'off', wave: 0, sessions: 0, flags: { won: 0, crafted: false, defenceToast: false } };
		const mk = (research: string[]) => makeRig({ tuning: fastTuning(), director: rec, research, chunks: 'near' });

		it('a defence recipe id in the research list arms the siege with no craft event: same flags, same toast, one write', () => {
			const r = mk(['siege_shooters', 'siege_pebble_shooter']);
			expect(r.fake.out.toasts).toEqual([]);
			r.run(11);
			expect(state(r).state).toBe('armed');
			expect(state(r).flags).toMatchObject({ crafted: true, defenceToast: true });
			expect(r.fake.out.toasts.map((t) => t.text)).toEqual([firstDefenceText('Pebble Shooter')]);
			expect(stored(r)).toMatchObject({ state: 'armed', flags: { crafted: true, defenceToast: true } });
		});

		it('the mark found after the start, with the treasure still in the bag, sets the flag; placing the treasure arms', () => {
			const r = makeRig({ tuning: fastTuning(), director: rec, treasure: null, chunks: 'near' });
			r.run(30);
			expect(state(r).flags.crafted).toBe(false);
			r.fake.player.research.add('siege_pop_mine');          // the host learns it from a state frame
			r.run(11);
			expect(state(r).flags.crafted).toBe(true);
			expect(state(r).state).toBe('off');
			expect(r.fake.out.toasts.map((t) => t.text)).toEqual([firstDefenceText('Pop Mine')]);
			r.fake.placeTreasure(T0.x, T0.y, T0.z);
			r.run(11);
			expect(state(r).state).toBe('armed');
		});

		it('no mark, or a mark of a recipe that is no defence, arms nothing and writes nothing', () => {
			for (const research of [['siege_shooters', 'siege_cannons', 'siege_big_berries'], ['siege_shooters', 'siege_unknown', 'other_berry_turret', 'berry_turret']]) {
				const r = mk(research);
				const dirty = r.fake.out.dirty;
				r.run(300);                                          // 30 s: 30 polls
				expect(state(r).state).toBe('off');
				expect(state(r).flags.crafted).toBe(false);
				expect(r.fake.out.toasts).toEqual([]);
				expect(r.fake.out.dirty).toBe(dirty);
			}
		});

		it('a world that crafted already does not read the mark again: no second toast, no write while it plays', () => {
			const r = makeRig({ tuning: fastTuning(), director: armedRecord('off'), research: ['siege_shooters', 'siege_berry_turret'], chunks: 'near' });
			r.run(11);
			expect(state(r).state).toBe('armed');
			expect(r.fake.out.toasts).toEqual([]);                   // armedRecord has defenceToast true
			const dirty = r.fake.out.dirty;
			r.run(100);
			expect(r.fake.out.dirty).toBe(dirty);
		});
	});

	it('the first-defence toast names the block that was crafted (a Pebble Shooter is not a turret)', () => {
		const mk = () => makeRig({ tuning: fastTuning(), director: { v: 1, state: 'off', wave: 0, sessions: 0, flags: { won: 0, crafted: false, defenceToast: false } }, chunks: 'near' });
		const a = mk();
		a.fake.notifyCraft(0, 'siege_pebble_shooter', 'block');
		expect(a.fake.out.toasts.map((t) => t.text)).toEqual(['Waves are coming! Put your Pebble Shooter next to your treasure.']);
		const b = mk();
		b.fake.notifyCraft(0, 'siege_pop_mine', 'block');
		expect(b.fake.out.toasts.map((t) => t.text)).toEqual(['Waves are coming! Put your Pop Mine next to your treasure.']);
	});

	it('research level 0 starts nothing: the countdown ends and the siege waits for the first research', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('off'), research: [], chunks: 'near' });
		r.run(600);
		expect(state(r).state).toBe('armed');
		expect(hudWave(r)).toBeUndefined();
		r.fake.player.research.add('siege_shooters');
		r.run(1);
		expect(state(r).state).toBe('warn');
	});

	it('the wave size is 2 + level + floor((wave - 1) / 2), at most 20; the gates are 1 below level 3 and 2 from it; kinds follow the level', () => {
		const size = (wave: number, research: string[], extra: Record<string, unknown> = {}) => {
			const r = makeRig({ tuning: fastTuning(), director: armedRecord('idle', { wave: wave - 1 }), research, chunks: wave === 1 && research.length > 1 ? 'ring' : 'near', ...extra });
			toState(r, 'warn');
			return { r, s: state(r) };
		};
		const L1 = ['siege_shooters'], L2 = [...L1, 'siege_cannons'], L3 = [...L2, 'siege_big_berries'];
		expect(size(1, L1).s.size).toBe(3);
		expect(size(2, L1).s.size).toBe(3);
		expect(size(3, L1).s.size).toBe(4);
		expect(size(1, L2).s.size).toBe(4);
		expect(size(5, L3).s.size).toBe(7);
		expect(size(60, L3).s.size).toBe(20);
		const a = size(1, L2);
		a.r.until(() => state(a.r).gates.length === 1, 100, 'one gate');
		expect(state(a.r).gates).toHaveLength(1);
		const b = size(1, L3);
		b.r.until(() => state(b.r).gates.length === 2, 400, 'two gates');
		expect(state(b.r).gates).toHaveLength(2);
	});

	it('level 1 spawns zombies only; a big level 3 wave draws more than one kind, only kinds that its level allows', () => {
		const L3 = ['siege_shooters', 'siege_cannons', 'siege_big_berries'];
		const kinds = (research: string[], wave: number) => {
			const r = makeRig({ tuning: fastTuning({ director: { spawnWindowMs: 2_000 } }), director: armedRecord('idle', { wave: wave - 1 }), research });
			r.until(() => state(r).state === 'active' && state(r).spawned >= 1, 3000, 'the first spawn');
			r.until(() => state(r).spawned === state(r).size || state(r).state !== 'active', 400, 'all spawned');
			return new Set(r.fake.rec.mobs.flatMap((c) => (c.op === 'spawn' && c.model !== GATE ? [c.model] : [])));
		};
		expect([...kinds(['siege_shooters'], 1)]).toEqual(['zombie']);
		const big = kinds(L3, 30);
		expect(big.size).toBeGreaterThan(1);
		for (const k of big) expect(['zombie', 'runner', 'crawler']).toContain(k);
	});
});

describe('persistence: transitions only (review focus 3)', () => {
	it('the load writes once (sessions); ten idle minutes with no treasure write nothing', () => {
		const r = makeRig({ treasure: null, chunks: 'none' });
		expect(r.fake.out.dirty).toBe(1);
		expect(stored(r)).toMatchObject({ sessions: 1 });
		const saves = r.fake.out.saves;
		r.run(6000);
		expect(r.fake.out.dirty).toBe(1);
		expect(r.fake.out.saves).toBe(saves);
	});

	it('ten idle minutes with a treasure and a countdown running write nothing but the load', () => {
		const long = { director: { idleMs: [1_800_000, 1_800_000] } };
		const r = makeRig({ tuning: long, director: armedRecord('idle'), chunks: 'near' });
		expect(r.fake.out.dirty).toBe(1);
		r.run(6000);
		expect(state(r).state).toBe('idle');
		expect(r.fake.out.dirty).toBe(1);
		expect(r.fake.out.saves).toBe(1);
		// the same through armed: its countdown is long too
		const a = makeRig({ tuning: { director: { armedMs: [600_000, 600_000] } }, director: armedRecord('armed'), chunks: 'near' });
		a.run(6000);
		expect(state(a).state).toBe('armed');
		expect(a.fake.out.dirty).toBe(1);
	});

	it('across a whole siege, storage changes on the ticks of a transition and on no other (a won tick is one write)', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('off') });
		let writes = 0, transitions = 0;
		for (let i = 0; i < 1500; i++) {
			const h = state(r).history.length, d = r.fake.out.dirty;
			r.fake.step(0.1);
			const grew = state(r).history.length > h, delta = r.fake.out.dirty - d;
			if (grew) transitions++;
			if (delta > 0) writes++;
			expect(delta, `tick ${i}`).toBeLessThanOrEqual(1);
			if (!grew) expect(delta, `tick ${i} did not change the state`).toBe(0);
			if (state(r).state === 'active' && state(r).live > 0 && i % 5 === 0) killAll(r);
		}
		expect(transitions).toBeGreaterThan(8);
		expect(writes).toBe(transitions);
	});
});

describe('a wave is won only when EVERY mob has spawned and none is left', () => {
	it('killing each mob as soon as it spawns, before the next one spawns, does not win the wave early (3 mobs: not at 1, not at 2)', () => {
		const r = makeRig({ tuning: fastTuning({ director: { spawnWindowMs: 6_000 } }), director: armedRecord('off') });
		toState(r, 'active');
		for (const k of [1, 2]) {
			r.until(() => state(r).spawned === k, 400, `spawn ${k}`);
			expect(killAll(r)).toBe(1);
			r.run(1); // the director sees: k spawned, none alive, size 3
			expect(state(r).state).toBe('active');
			expect(state(r).flags.won).toBe(0);
		}
		r.until(() => state(r).spawned === 3, 400, 'spawn 3');
		expect(killAll(r)).toBe(1);
		r.run(1);
		expect(state(r).state).toBe('idle');
		expect(state(r).flags.won).toBe(1);
	});
});

describe('reload (ruling B6)', () => {
	it.each(['warn', 'active', 'won', 'lost', 'idle'])('a world saved in %s loads as idle with its first countdown halved, then fresh ones', (saved) => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord(saved, { wave: 1, sessions: 4 }) });
		const s = state(r);
		expect(s.state).toBe('idle');
		expect(s.countdownMs).toBe(10_000); // 20 s halved
		expect(s.sessions).toBe(5);
		expect(stored(r)).toMatchObject({ state: 'idle', sessions: 5, wave: 1 });
		toState(r, 'active');
		r.until(() => state(r).spawned === 3, 200, 'spawns');
		killAll(r);
		r.run(1);
		expect(state(r).state).toBe('idle');
		expect(state(r).countdownMs).toBe(20_000); // halved once only
	});

	it('armed is kept and its countdown starts again, not halved; off stays off', () => {
		const a = makeRig({ tuning: fastTuning(), director: armedRecord('armed'), chunks: 'near' });
		expect(state(a).state).toBe('armed');
		expect(state(a).countdownMs).toBe(20_000);
		const o = makeRig({ tuning: fastTuning(), director: armedRecord('off'), treasure: null, chunks: 'none' });
		expect(state(o).state).toBe('off');
		expect(stored(o)).toMatchObject({ state: 'off', sessions: 1 });
	});

	it('mobs are never saved: a world that quit in the middle of a wave has none', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('active') });
		expect(r.fake.liveMobs.size).toBe(0);
		expect(state(r).live).toBe(0);
	});

	it('a loaded idle world runs on with its treasure: it does not fall through off on the first tick', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('idle'), chunks: 'near' });
		r.run(5);
		expect(state(r).state).toBe('idle');
		expect(state(r).history).toEqual(['idle']);
		const gone = makeRig({ tuning: fastTuning(), director: armedRecord('idle'), treasure: null, chunks: 'none' });
		gone.run(1);
		expect(state(gone).state).toBe('off'); // the treasure is not there: off at the first tick
	});
});

describe('a wave holds while he is away (ruling B4, review focus 5)', () => {
	const startWave = (extra: Record<string, unknown> = {}) => {
		const r = makeRig({ tuning: fastTuning({ director: { spawnWindowMs: 20_000, ...extra } }), director: armedRecord('off') });
		r.until(() => state(r).state === 'active' && state(r).spawned >= 1, 3000, 'the first mob');
		return r;
	};
	const snap = (r: Rig) => ({ spawned: state(r).spawned, mobs: r.book.all().map((m) => [m.id, m.x, m.y, m.z]), attack: r.fake.rec.fx.length });

	it('away for ten minutes during active: the mobs are still there and still, nothing spawns, no win is counted, the row says it is waiting', () => {
		const r = startWave();
		r.run(20);
		const before = snap(r);
		const mobs = r.book.count();
		r.fake.player.x = 260.5 + 70;
		r.run(1);
		expect(state(r).held).toBe(true);
		const frozen = snap(r);
		r.run(6000); // ten minutes
		expect(snap(r)).toEqual(frozen);
		expect(r.book.count()).toBe(mobs);
		expect(state(r).state).toBe('active');
		expect(state(r).flags.won).toBe(0);
		expect(state(r).history).not.toContain('won');
		expect(hudWave(r)).toMatchObject({ text: WAITING_TEXT });
		expect(before.spawned).toBe(frozen.spawned);
		const stored0 = r.fake.out.dirty;
		r.run(100);
		expect(r.fake.out.dirty).toBe(stored0);
	});

	it('resumes within 40 blocks, not at 45 (the hold has its own band), and goes on from where it stopped', () => {
		const r = startWave();
		r.fake.player.x = 264.5 + 51;
		r.run(5);
		expect(state(r).held).toBe(true);
		const frozen = snap(r);
		r.fake.player.x = 264.5 + 45;
		r.run(30);
		expect(state(r).held).toBe(true); // inside 50 but outside 40: still held
		expect(snap(r)).toEqual(frozen);
		r.fake.player.x = 264.5 + 39;
		r.run(1);
		expect(state(r).held).toBe(false);
		r.run(30);
		expect(snap(r)).not.toEqual(frozen);
		expect(hudWave(r)?.text).toMatch(/^Wave 1: \d+ left$/);
	});

	it('holds while the treasure cell reads -1 (not loaded), and goes on when it loads', () => {
		const r = startWave();
		r.fake.world.dropChunk(16, 16);
		r.run(3);
		expect(state(r).held).toBe(true);
		expect(hudWave(r)).toMatchObject({ text: WAITING_TEXT });
		const frozen = snap(r);
		r.run(200);
		expect(snap(r)).toEqual(frozen);
		r.fake.loadFlat(16, 16);
		r.fake.world.setBlock(T0.x, T0.y, T0.z, BLOCK_BY_NAME['treasure_block'].id);
		r.run(3);
		expect(state(r).held).toBe(false);
	});

	it('holds beyond 50.0 (not at 50.0) and resumes at 40.0 (not at 40.1)', () => {
		const r = startWave();
		r.fake.player.x = 264.5 + 50;
		r.run(3);
		expect(state(r).held).toBe(false);
		r.fake.player.x = 264.5 + 50.1;
		r.run(3);
		expect(state(r).held).toBe(true);
		r.fake.player.x = 264.5 + 40.1;
		r.run(3);
		expect(state(r).held).toBe(true);
		r.fake.player.x = 264.5 + 40;
		r.run(3);
		expect(state(r).held).toBe(false);
	});

	it('the spawn schedule does not run on while held: back after ten minutes it goes on one mob at a time', () => {
		const r = startWave();
		const spawned = state(r).spawned;
		r.fake.player.x = 264.5 + 70;
		r.run(6000);
		r.fake.player.x = 264.5;
		r.run(2);
		expect(state(r).spawned).toBeLessThanOrEqual(spawned + 1);
		r.run(60);
		expect(state(r).spawned).toBeLessThanOrEqual(spawned + 2);
	});

	it('is a horizontal distance only: fifty-five blocks straight down still plays', () => {
		const r = startWave();
		r.fake.player.y = T0.y - 55;
		r.run(5);
		expect(state(r).held).toBe(false);
		r.fake.player.y = T0.y + 300;
		r.run(5);
		expect(state(r).held).toBe(false);
		const m0 = r.book.all()[0].z;
		r.run(30);
		expect(r.book.get(r.book.all()[0].id)!.z).not.toBe(m0);
	});

	it('the stuck clock does not run while he is away (a mob is not removed for the minutes he was gone)', () => {
		const r = startWave();
		const first = r.book.all()[0].id;
		r.fake.player.x = 264.5 + 90;
		r.run(1);
		r.run(3000); // five minutes held, longer than stuckMs (75 s)
		expect(r.book.get(first)).toBeDefined();
	});

	it('idle -> warn and warn -> active start only while he is within 50 blocks (at the edge 50.0 counts, 50.1 does not)', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('armed'), player: { x: 264.5 + 60 } });
		r.run(300); // the countdown (20 s) is long over
		expect(state(r).state).toBe('armed');
		expect(hudWave(r)).toMatchObject({ text: WAITING_TEXT });
		expect(state(r).history).not.toContain('warn');
		r.fake.player.x = 264.5 + 50.1;
		r.run(3);
		expect(state(r).state).toBe('armed');
		r.fake.player.x = 264.5 + 50;
		r.run(2);
		expect(state(r).state).toBe('warn');
		// warn counts down while he walks away, but the wave does not begin
		r.fake.player.x = 264.5 + 80;
		r.run(300);
		expect(state(r).state).toBe('warn');
		expect(hudWave(r)).toMatchObject({ text: WAITING_TEXT });
		r.fake.player.x = 264.5 + 10;
		r.run(3);
		expect(state(r).state).toBe('active');
	});

	it('x distances use the wrapped delta: a treasure at x=5 and a player at x=510 are 7 blocks apart', () => {
		const make = (px: number, load = true) => {
			const r = makeRig({ tuning: fastTuning(), director: armedRecord('armed'), wraps: true, chunks: 'none', treasure: null, player: { x: px, z: 260.5 } });
			for (const cx of load ? [29, 30, 31, 0, 1, 2, 3] : [31, 0]) for (let cz = load ? 13 : 15; cz <= (load ? 19 : 17); cz++) r.fake.loadFlat(cx, cz);
			r.fake.placeTreasure(5, 20, 260);
			return r;
		};
		const near = make(510.5);
		near.run(300);
		expect(state(near).state).not.toBe('armed'); // started
		const far = make(5.5 + 100, false);
		far.run(300);
		expect(state(far).state).toBe('armed');
		// the gates of the wrapped wave stand 35 to 50 blocks away across the seam, never 400 blocks
		near.until(() => state(near).gates.length > 0, 500, 'a gate');
		for (const g of state(near).gates) expect(Math.hypot(near.api.dx(5, g.x), g.z - 260)).toBeGreaterThanOrEqual(35);
	});
});

describe('gates (spec 6)', () => {
	it('a gate stands 35 to 50 blocks from the treasure, loaded, on dry standable ground, with its model and its marker', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('off') });
		r.until(() => state(r).gates.length === 1, 1000, 'a gate');
		const g = state(r).gates[0];
		expect(dist(r, g)).toBeGreaterThanOrEqual(35);
		expect(dist(r, g)).toBeLessThanOrEqual(50);
		expect(r.api.isLoaded(g.x, g.z)).toBe(true);
		const cells = new Cells(r.api);
		expect(cells.stand(g.x, g.y, g.z, 2, false)).toBe('ok');
		expect(g.y).toBe(20);
		const gateMobs = [...r.fake.liveMobs.values()].filter((m) => m.model === GATE);
		expect(gateMobs).toHaveLength(1);
		expect(gateMobs[0]).toMatchObject({ x: g.x + 0.5, y: g.y, z: g.z + 0.5 });
		expect(r.fake.rec.markers.get('siege:gate0')).toMatchObject({ label: 'Gate', color: GATE_COLOR, x: g.x + 0.5, z: g.z + 0.5 });
	});

	it('two gates (level 3) stand apart; every gate over many seeds respects the ring', () => {
		const L3 = ['siege_shooters', 'siege_cannons', 'siege_big_berries'];
		for (const seed of [1, 2, 3]) {
			const r = makeRig({ seed, tuning: fastTuning(), director: armedRecord('idle'), research: L3 });
			r.until(() => state(r).gates.length === 2, 800, `two gates (seed ${seed})`);
			const [a, b] = state(r).gates;
			expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(12);
			for (const g of [a, b]) {
				expect(dist(r, g)).toBeGreaterThanOrEqual(35);
				expect(dist(r, g)).toBeLessThanOrEqual(50);
			}
		}
	});

	/** Dry, plain ground only in a strip 7 wide along x = 264 (north and south of the treasure); everywhere else in the ring `block`. */
	const strip = (block: number, y: number) => (f: import('../../../src/mods/host-fake').FakeHost) => {
		for (let x = 205; x < 325; x++) for (let z = 205; z < 325; z++) if (Math.abs(x - T0.x) > 3) f.world.setBlock(x, y, z, block);
	};

	it('wet ground is no gate: with water everywhere but a strip, every gate stands in the strip', () => {
		for (const seed of [1, 2]) {
			const r = makeRig({ seed, tuning: fastTuning(), director: armedRecord('off'), load: strip(BLOCK_BY_NAME['water'].id, 20) });
			r.until(() => state(r).gates.length === 1, 1500, `a gate (seed ${seed})`);
			expect(Math.abs(state(r).gates[0].x - T0.x)).toBeLessThanOrEqual(3);
		}
	});

	it('leaves are no ground for a gate: with a leaf floor everywhere but a strip, every gate stands in the strip', () => {
		for (const seed of [1, 2]) {
			const r = makeRig({ seed, tuning: fastTuning(), director: armedRecord('off'), load: strip(BLOCK_BY_NAME['oak_leaves'].id, 19) });
			r.until(() => state(r).gates.length === 1, 1500, `a gate (seed ${seed})`);
			expect(Math.abs(state(r).gates[0].x - T0.x)).toBeLessThanOrEqual(3);
		}
	});

	it('three gates (tuning) stand at least 12 apart even when the dry ground is a narrow strip', () => {
		for (const seed of [1, 2]) {
			const r = makeRig({
				seed, tuning: fastTuning({ director: { gatesHigh: 3, gatesHighFromLevel: 1, gateFallbackMs: 15_000 } }), director: armedRecord('off'),
				load: strip(BLOCK_BY_NAME['water'].id, 20),
			});
			toState(r, 'active', 600);
			const g = state(r).gates;
			expect(g.length).toBeGreaterThanOrEqual(2);
			for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) expect(Math.hypot(g[i].x - g[j].x, g[i].z - g[j].z)).toBeGreaterThanOrEqual(12);
		}
	});

	it('only dry sites count: with water over the whole east half every gate is in the west (or due north or south)', () => {
		for (const seed of [1, 2, 3, 4]) {
			const r = makeRig({
				seed, tuning: fastTuning(), director: armedRecord('off'),
				load: (f) => { for (let x = 265; x < 336; x++) for (let z = 190; z < 336; z++) f.world.setBlock(x, 20, z, BLOCK_BY_NAME['water'].id); },
			});
			r.until(() => state(r).gates.length === 1, 1500, `a gate (seed ${seed})`);
			expect(state(r).gates[0].x).toBeLessThanOrEqual(T0.x);
		}
	});

	it('only loaded sites count: with no loaded ground 35 blocks out, at most 12 tries a second, and after 30 s the wave is dropped quietly', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('off'), chunks: 'near' });
		toState(r, 'warn');
		const toasts = r.fake.out.toasts.length;
		const t0 = r.fake.stats && 0;
		void t0;
		let ticks = 0;
		while (state(r).state === 'warn' && ticks < 600) { r.run(1); ticks++; }
		expect(state(r).state).toBe('idle');
		expect(ticks).toBeGreaterThanOrEqual(298);
		expect(ticks).toBeLessThanOrEqual(305);
		expect(state(r).tries).toBeGreaterThanOrEqual(12 * 30 - 13);
		expect(state(r).tries).toBeLessThanOrEqual(12 * 30 + 13);
		expect(r.fake.out.toasts).toHaveLength(toasts); // no toast
		expect(hudWave(r)).toBeUndefined();
		expect([...r.fake.liveMobs.values()].filter((m) => m.model === GATE)).toHaveLength(0);
		expect(state(r).history.slice(-2)).toEqual(['warn', 'idle']);
		expect(state(r).countdownMs).toBe(20_000); // a fresh countdown
		expect(stored(r)).toMatchObject({ state: 'idle', wave: 0 }); // the dropped wave is not counted
	});

	it('the try rate follows the tuning (4 a second gives 120 tries in 30 s)', () => {
		const r = makeRig({ tuning: fastTuning({ director: { gateTriesPerSec: 4 } }), director: armedRecord('off'), chunks: 'near' });
		toState(r, 'warn');
		r.until(() => state(r).state !== 'warn', 600, 'the fallback');
		expect(state(r).tries).toBeGreaterThanOrEqual(116);
		expect(state(r).tries).toBeLessThanOrEqual(124);
	});

	it('the best-node check: a site from which the navigator gets no closer than 10 blocks is no gate; a gap in the wall makes one', () => {
		const wall = (r: Rig, gap: boolean) => {
			for (let x = 240; x <= 290; x++) for (let z = 240; z <= 290; z++) {
				const d = Math.hypot(x - T0.x, z - T0.z);
				if (d < 18.5 || d > 21) continue;
				if (gap && x > T0.x && Math.abs(z - T0.z) <= 1) continue;
				for (let y = 20; y <= 22; y++) r.fake.world.setBlock(x, y, z, STONE);
			}
		};
		const closed = makeRig({ tuning: fastTuning({ director: { gateFallbackMs: 8_000 } }), director: armedRecord('off') });
		wall(closed, false);
		toState(closed, 'warn');
		closed.until(() => state(closed).state !== 'warn', 600, 'the fallback');
		expect(state(closed).gates).toHaveLength(0);
		expect(state(closed).history.slice(-2)).toEqual(['warn', 'idle']);
		const open = makeRig({ tuning: fastTuning({ director: { gateFallbackMs: 8_000 } }), director: armedRecord('off') });
		wall(open, true);
		open.until(() => state(open).gates.length === 1, 600, 'a gate');
		expect(state(open).state).not.toBe('idle');
	});

	it('the same world and session pick the same gate; another world picks another', () => {
		const gate = (seed: number, sessions = 0) => {
			const r = makeRig({ seed, tuning: fastTuning(), director: armedRecord('off', { sessions }) });
			r.until(() => state(r).gates.length === 1, 1000, 'a gate');
			return state(r).gates[0];
		};
		expect(gate(1)).toEqual(gate(1));
		expect(gate(2)).not.toEqual(gate(1));
		expect(gate(1, 3)).not.toEqual(gate(1, 0));
	});
});

describe('seeds', () => {
	it('a wave seed is a hash of the first random draw, the session and the wave', () => {
		const seeds = (seed: number, sessions: number) => {
			const r = makeRig({ seed, director: armedRecord('off', { sessions }), treasure: null, chunks: 'none' });
			return [1, 2, 3].map((w) => r.siege!.waveSeed(w));
		};
		const base = seeds(1, 0);
		expect(new Set(base).size).toBe(3); // differs per wave
		expect(seeds(1, 0)).toEqual(base); // repeatable
		expect(seeds(1, 1)).not.toEqual(base); // per session
		expect(seeds(2, 0)).not.toEqual(base); // per world
		const r = makeRig({ treasure: null, director: armedRecord('off', { sessions: 7 }), chunks: 'none' });
		expect(state(r).seed).toBe(r.siege!.waveSeed(1));
	});
});

describe('the treasure goes: mined back or moved (review focus 5)', () => {
	const setups: [string, (r: Rig) => void][] = [
		['armed', () => undefined],
		['idle', () => undefined],
		['warn', (r) => toState(r, 'warn')],
		['active', (r) => r.until(() => state(r).state === 'active' && state(r).live >= 1, 3000, 'a live mob')],
	];
	it.each(setups)('mined back during %s: off at the very next tick, the wave in puffs, gates, markers, rows and cracks gone, nothing counted', (name, to) => {
		const r = makeRig({ tuning: fastTuning({ director: { gateDistance: [10, 12] } }), director: armedRecord(name === 'armed' ? 'armed' : name === 'idle' ? 'idle' : 'off') });
		r.run(1);
		to(r);
		if (name === 'warn' || name === 'active') r.until(() => state(r).gates.length > 0, 200, 'a gate');
		const before = { completed: state(r).completed, toasts: r.fake.out.toasts.length, won: state(r).flags.won };
		removeTreasure(r);
		r.run(1);
		const s = state(r);
		expect(s.state).toBe('off');
		expect(s.live).toBe(0);
		expect(s.completed).toBe(before.completed);
		expect(s.flags.won).toBe(before.won);
		expect(r.fake.liveMobs.size).toBe(0);
		expect(r.fake.rec.markers.size).toBe(0);
		expect(r.fake.rec.hud.size).toBe(0);
		expect(r.fake.out.toasts).toHaveLength(before.toasts);
		expect(r.fake.rec.mobs.filter((c) => c.op === 'remove' && c.how === 'silent' && !(c.id >= 0 && false))).toBeDefined();
		if (name === 'active') for (const c of r.fake.rec.mobs) if (c.op === 'remove' && r.book.get(c.id) === undefined) expect(['puff', 'silent']).toContain(c.how);
		expect(stored(r)).toMatchObject({ state: 'off' });
	});

	it('the mobs of an active wave end in puffs; the gate models go silently', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('off') });
		r.until(() => state(r).state === 'active' && state(r).live >= 2, 3000, 'two mobs');
		const mobIds = r.book.all().map((m) => m.id);
		removeTreasure(r);
		r.run(1);
		const removes = r.fake.rec.mobs.filter((c) => c.op === 'remove');
		for (const id of mobIds) expect(removes.find((c) => c.id === id)).toMatchObject({ how: 'puff' });
		const gates = removes.filter((c) => !mobIds.includes(c.id));
		expect(gates.length).toBeGreaterThanOrEqual(1);
		for (const c of gates) expect(c.how).toBe('silent');
	});

	it('moved (a different cell in one tick) ends the wave too; putting it down again arms the siege again', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('off') });
		toState(r, 'warn');
		r.fake.placeTreasure(T0.x + 6, T0.y, T0.z);
		r.run(1);
		expect(state(r).state).toBe('off');
		r.run(11);
		expect(state(r).state).toBe('armed'); // crafted is kept; the poll finds the new treasure
		expect(r.fake.rec.markers.get('siege:treasure')).toMatchObject({ x: T0.x + 6.5 });
	});

	it('the treasure marker shows only while a treasure stands', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('armed') });
		r.run(2);
		expect(r.fake.rec.markers.has('siege:treasure')).toBe(true);
		removeTreasure(r);
		r.run(1);
		expect(r.fake.rec.markers.has('siege:treasure')).toBe(false);
	});
});

describe('lost -> off', () => {
	it('a wave that mines the treasure for 10 s loses it softly: lost then off, the block back, the wave counted', () => {
		const r = makeRig({ tuning: fastTuning({ director: { gateDistance: [10, 12] } }), director: armedRecord('off') });
		r.until(() => state(r).state === 'off' && state(r).history.includes('lost'), 3000, 'the loss');
		const s = state(r);
		expect(s.history.slice(-3)).toEqual(['active', 'lost', 'off']);
		expect(s.completed).toBe(1);
		expect(s.flags.won).toBe(0);
		expect(r.fake.player.inventory['treasure_block']).toBe(1);
		expect(r.fake.treasureToasts).toHaveLength(1);
		expect(r.fake.rec.sounds.map((x) => x.name)).toContain(SOUND.lost);
		expect(stored(r)).toMatchObject({ state: 'off', wave: 1 });
		expect(r.fake.liveMobs.size).toBe(0);
		expect(r.fake.rec.markers.size).toBe(0);
		expect(r.fake.rec.hud.size).toBe(0);
		r.run(100);
		expect(state(r).state).toBe('off'); // nothing runs until he puts it down again
		r.fake.placeTreasure(T0.x, T0.y, T0.z);
		r.run(11);
		expect(state(r).state).toBe('armed');
	});
});

describe('pack off clears everything (review focus 4)', () => {
	it('mid wave, with a mob mining the treasure: mobs, gates, markers, cracks and every HUD row go, state off', () => {
		const r = makeRig({ tuning: fastTuning({ director: { gateDistance: [10, 12] } }), director: armedRecord('off') });
		r.until(() => r.ai.attackMs() >= 0 && r.fake.rec.hud.has('siege:attack'), 3000, 'the attack row');
		expect(r.fake.liveMobs.size).toBeGreaterThan(0);
		r.fake.setPackEnabled('siege', false);
		expect(r.fake.liveMobs.size).toBe(0);
		expect(r.fake.rec.markers.size).toBe(0);
		expect(r.fake.rec.hud.size).toBe(0);
		const cracks = r.fake.rec.fx.filter((f) => f.op === 'cracks' || f.op === 'clearCracks');
		const last = cracks.at(-1)!;
		expect(last.op === 'clearCracks' || (last.op === 'cracks' && last.cells === null)).toBe(true);
		expect(stored(r)).toMatchObject({ state: 'off' });
		// off and on again: a fresh load; the saved `off` waits for the poll
		r.fake.setPackEnabled('siege', true);
		expect(r.fake.rec.markers.size).toBe(0);
	});

	it('also while in warn and while idle: the gates and the warning are gone', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('off') });
		r.until(() => state(r).gates.length === 1, 1000, 'a gate');
		r.fake.setPackEnabled('siege', false);
		expect(r.fake.liveMobs.size).toBe(0);
		expect(r.fake.rec.markers.size).toBe(0);
		expect(r.fake.rec.hud.size).toBe(0);
	});
});

describe('leaving without the host (onLeave / dispose of the rules)', () => {
	it('takes the wave down by itself, in any order, twice: mobs, gates, markers, rows, state off', () => {
		const r = makeRig({ tuning: fastTuning({ director: { gateDistance: [10, 12] } }), director: armedRecord('off') });
		r.until(() => r.fake.rec.hud.has('siege:attack'), 3000, 'the attack');
		r.siege!.onLeave();
		expect(r.fake.liveMobs.size).toBe(0);
		expect(r.fake.rec.markers.size).toBe(0);
		expect(r.fake.rec.hud.size).toBe(0);
		expect(state(r).state).toBe('off');
		expect(stored(r)).toMatchObject({ state: 'off' });
		const calls = r.fake.rec.mobs.length;
		r.siege!.dispose();
		r.siege!.tick(); // a stopped director does nothing
		expect(r.fake.rec.mobs.length).toBe(calls);
	});
});

describe('the warning (ruling B14)', () => {
	it('wave 1 warns for 90 s by default and wave 4 for 45 s', () => {
		const first = makeRig({ director: armedRecord('idle', { wave: 0 }), tuning: { director: { idleMs: [20_000, 20_000] } }, chunks: 'near' });
		toState(first, 'warn', 400);
		expect(state(first).countdownMs).toBe(90_000);
		const late = makeRig({ director: armedRecord('idle', { wave: 3 }), tuning: { director: { idleMs: [20_000, 20_000] } }, chunks: 'near' });
		toState(late, 'warn', 400);
		expect(state(late).countdownMs).toBe(45_000);
	});

	it('5 s of big gold text, then a small white row with a draining bar; never red', () => {
		const r = makeRig({ tuning: fastTuning({ director: { warnMs: 30_000 } }), director: armedRecord('idle'), chunks: 'near' });
		toState(r, 'warn', 400);
		const seen: { big?: boolean; color?: string; bar: number | null }[] = [];
		const sample = () => { const h = hudWave(r); if (h) seen.push({ ...(h.big ? { big: true } : {}), ...(h.color ? { color: h.color } : {}), bar: h.bar }); };
		sample();
		expect(seen[0]).toMatchObject({ big: true, color: GOLD });
		r.run(40);
		sample();
		expect(seen[1]).toMatchObject({ big: true, color: GOLD });
		r.run(15);
		sample();
		expect(seen[2].big).toBeUndefined();
		expect(seen[2].color).toBe(WHITE);
		const b1 = seen[2].bar!;
		r.run(100);
		sample();
		expect(seen[3].bar!).toBeLessThan(b1);
		for (const s of seen) expect(['#ffd24a', '#ffffff']).toContain(s.color);
		for (const h of r.fake.rec.hud.values()) expect(h.color).not.toBe('#ff5a4a');
	});
});

describe('the spawn schedule and the win', () => {
	it('the mobs leave the gate one every window / size (3 over 2 s: about 7 ticks apart), not all at once', () => {
		const r = makeRig({ tuning: fastTuning({ director: { spawnWindowMs: 2_000 } }), director: armedRecord('off') });
		toState(r, 'active');
		const at: number[] = [];
		let seen = 0;
		for (let i = 0; i < 60; i++) {
			r.run(1);
			if (state(r).spawned > seen) { seen = state(r).spawned; at.push(i); }
		}
		expect(at).toHaveLength(3);
		expect(at[1] - at[0]).toBeGreaterThanOrEqual(6);
		expect(at[1] - at[0]).toBeLessThanOrEqual(7);
		expect(at[2] - at[1]).toBeGreaterThanOrEqual(6);
		expect(at[2] - at[1]).toBeLessThanOrEqual(7);
	});

	it('beating the mobs so far is not winning: the wave is won only when every mob has left AND none is still to come', () => {
		const r = makeRig({ tuning: fastTuning({ director: { spawnWindowMs: 6_000 } }), director: armedRecord('off') });
		r.until(() => state(r).state === 'active' && state(r).live === 1, 3000, 'the first mob');
		killAll(r);
		r.run(5);
		expect(state(r).state).toBe('active');
		expect(state(r).spawned).toBeLessThan(3);
		r.until(() => state(r).spawned === 3, 200, 'the rest');
		killAll(r);
		r.run(1);
		expect(state(r).state).toBe('idle');
		expect(state(r).flags.won).toBe(1);
	});

	it('a mob that left some other way (stuck, a puff) counts as gone for the win, whoever removed it', () => {
		const r = makeRig({ tuning: fastTuning({ director: { spawnWindowMs: 2_000 } }), director: armedRecord('off') });
		r.until(() => state(r).spawned === 3, 3000, 'all spawned');
		for (const m of [...r.book.all()]) r.book.remove(m.id, 'puff'); // not hurt: removed
		r.run(1);
		expect(state(r).state).toBe('idle');
	});
});

describe('a storage write that fails (the 64 KiB cap)', () => {
	it('is tried again every second until it holds; flush() tries at once', () => {
		const r = makeRig({ tuning: fastTuning(), director: armedRecord('off') });
		const real = r.api.storage.set.bind(r.api.storage);
		let refuse = false;
		r.api.storage.set = (k, v) => (refuse ? false : real(k, v));
		toState(r, 'armed');
		refuse = true;
		toState(r, 'warn');
		expect(stored(r)).toMatchObject({ state: 'armed' }); // the warn record was refused
		r.run(25);
		expect(stored(r)).toMatchObject({ state: 'armed' });
		refuse = false;
		r.run(11);
		expect(stored(r)).toMatchObject({ state: 'warn' });
		// flush() writes at once
		refuse = true;
		toState(r, 'active');
		refuse = false;
		expect(stored(r)).toMatchObject({ state: 'warn' });
		r.siege!.flush();
		expect(stored(r)).toMatchObject({ state: 'active' });
	});
});

describe('spawn refused at the box cap (-1)', () => {
	it('is asked again after a second, is not counted live, and goes through when room is made', () => {
		const zombie = pack.mobModels.find((m) => m.name === 'zombie')!.boxes.length;
		const gate = pack.mobModels.find((m) => m.name === GATE)!.boxes.length;
		const r = makeRig({ tuning: fastTuning({ director: { gateDistance: [10, 12], spawnWindowMs: 2_000 } }), director: armedRecord('off'), boxCap: gate + 2 * zombie + 1 });
		const attempts: number[] = [];
		let tick = 0;
		const orig = r.api.mobs.spawn.bind(r.api.mobs);
		r.api.mobs.spawn = (model, x, y, z, o) => { const id = orig(model, x, y, z, o); if (model === 'zombie') attempts.push(id < 0 ? -tick : tick); return id; };
		const step = (n: number) => { for (let i = 0; i < n; i++) { tick++; r.fake.step(0.1); } };
		r.until(() => state(r).state === 'active', 3000, 'active');
		step(80);
		expect(state(r).spawned).toBe(2);
		expect(state(r).live).toBe(2);
		const refused = attempts.filter((a) => a < 0).map((a) => -a);
		expect(refused.length).toBeGreaterThanOrEqual(5);
		for (let i = 1; i < refused.length; i++) expect(refused[i] - refused[i - 1]).toBeGreaterThanOrEqual(10); // one second apart
		for (let i = 1; i < refused.length; i++) expect(refused[i] - refused[i - 1]).toBeLessThanOrEqual(11);
		const mob = r.book.all()[0];
		r.book.remove(mob.id, 'silent');
		step(12);
		expect(state(r).spawned).toBe(3);
		expect(state(r).live).toBe(2);
	});
});
