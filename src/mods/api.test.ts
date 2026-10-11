// Mod system S6.1 (spec §7.2, §7.4): the pure parts of the Mod API shared by both hosts. The browser host and the fake host
// run the same API on top of these, so the shared suite (api-suite.ts) checks them again through each host.
import { describe, it, expect } from 'vitest';
import { Stepper, STEP_MS, MAX_TICKS_PER_STEP, seededRandom, createModStorage, resolveGive, scanDown } from './api';
import { MOD_STORAGE_MAX_BYTES } from './storage-size';
import { BLOCK_BY_NAME } from '../data/blocks.data';

describe('Stepper: the fixed 100 ms step', () => {
	it('is 100 ms and at most 5 ticks per call', () => {
		expect(STEP_MS).toBe(100);
		expect(MAX_TICKS_PER_STEP).toBe(5);
	});

	// Spec §7.4: proved by simulation, the float form gives exactly 1000 ticks at every rate; rounding each frame to ms (8-11 per
	// second) or to microseconds (999 at four of six rates) does not. The epsilon is what makes the last tick of the 100 s fire.
	for (const hz of [30, 60, 75, 120, 144, 165]) {
		it(`${hz} Hz: float frames of 1000/hz ms give EXACTLY 1000 ticks over 100 s`, () => {
			let ticks = 0;
			const s = new Stepper(() => { ticks++; });
			for (let i = 0; i < hz * 100; i++) s.step(1000 / hz / 1000);
			expect(ticks).toBe(1000);
		});
	}

	it('at dt = 100 ms every frame is exactly one tick', () => {
		let ticks = 0;
		const s = new Stepper(() => { ticks++; });
		for (let i = 1; i <= 50; i++) {
			s.step(0.1);
			expect(ticks, `frame ${i}`).toBe(i);
		}
	});

	it('a 16.7 ms frame never ticks twice (it is at most one tick per call below 100 ms)', () => {
		let calls = 0, worst = 0, ticks = 0;
		const s = new Stepper(() => { calls++; });
		for (let i = 0; i < 6000; i++) { calls = 0; s.step(1 / 60); worst = Math.max(worst, calls); ticks += calls; }
		expect(worst).toBe(1);
		expect(ticks).toBe(1000);
	});

	it('a long frame ticks at most 5 times and does not catch up afterwards', () => {
		let ticks = 0;
		const s = new Stepper(() => { ticks++; });
		s.step(2); // 20 steps of time
		expect(ticks).toBe(5);
		s.step(0.01);
		expect(ticks).toBe(5); // the rest was dropped, not queued
		s.step(0.1);
		expect(ticks).toBe(6);
	});

	it('ignores zero, negative and NaN frames', () => {
		let ticks = 0;
		const s = new Stepper(() => { ticks++; });
		s.step(0); s.step(-1); s.step(NaN); s.step(Infinity * 0);
		s.step(0.05); s.step(0.05);
		expect(ticks).toBe(1);
	});

	it('reset() drops the part of a step already collected', () => {
		let ticks = 0;
		const s = new Stepper(() => { ticks++; });
		s.step(0.09);
		s.reset();
		s.step(0.02);
		expect(ticks).toBe(0);
	});
});

describe('seededRandom', () => {
	const run = (seed: number, name: string) => { const r = seededRandom(seed, name); return Array.from({ length: 8 }, r); };
	it('is reproducible and inside [0, 1)', () => {
		expect(run(7, 'probe')).toEqual(run(7, 'probe'));
		expect(run(7, 'probe').every((v) => v >= 0 && v < 1)).toBe(true);
	});
	it('differs for another seed and for another mod name', () => {
		expect(run(8, 'probe')).not.toEqual(run(7, 'probe'));
		expect(run(7, 'probe2')).not.toEqual(run(7, 'probe'));
	});
});

describe('createModStorage: a refused scope (Mod API v3)', () => {
	it('set returns false and stores nothing once the scope is refused; get still works; a bad key still throws', () => {
		let rec: Record<string, unknown> = { kept: 1 }, refused = false, changes = 0;
		const st = createModStorage({ get: () => rec, set: (n) => { rec = n; }, refused: () => refused }, () => { changes++; });
		expect(st.set('a', 1)).toBe(true);
		refused = true;
		expect(st.set('b', 2)).toBe(false);
		expect(st.set('a', undefined)).toBe(false);
		expect(rec).toEqual({ kept: 1, a: 1 });
		expect(changes).toBe(1);
		expect(st.get('a')).toBe(1);
		expect(() => st.set('bad key', 1)).toThrow(TypeError);
	});
});

describe('createModStorage', () => {
	function make() {
		let rec: Record<string, unknown> = {};
		let changes = 0;
		const api = createModStorage({ get: () => rec, set: (n) => { rec = n; } }, () => { changes++; });
		return { api, rec: () => rec, changes: () => changes };
	}
	it('keeps keyed JSON, hands out copies and lists keys', () => {
		const { api } = make();
		expect(api.set('a', { n: [1, 2] })).toBe(true);
		const got = api.get('a') as { n: number[] };
		got.n.push(3);
		expect(api.get('a')).toEqual({ n: [1, 2] });
		expect(api.keys()).toEqual(['a']);
		expect(api.get('missing')).toBeUndefined();
	});
	it('a bad key throws TypeError on get and on set', () => {
		const { api } = make();
		for (const k of ['', 'a b', '__proto__', 'constructor', 'prototype', 'x'.repeat(65)]) {
			expect(() => api.get(k), k).toThrow(TypeError);
			expect(() => api.set(k, 1), k).toThrow(TypeError);
		}
	});
	it('reports a change once: the same value again is true and not dirty', () => {
		const { api, changes } = make();
		api.set('a', { x: 1 });
		api.set('a', { x: 1 });
		expect(changes()).toBe(1);
		api.set('a', { x: 2 });
		expect(changes()).toBe(2);
	});
	it('refuses a write past 64 KiB of UTF-8 bytes with false and changes nothing', () => {
		const { api, rec, changes } = make();
		expect(api.set('big', 'é'.repeat(40000))).toBe(false); // 80000 bytes
		expect(rec()).toEqual({});
		expect(changes()).toBe(0);
		const fits = 'a'.repeat(MOD_STORAGE_MAX_BYTES - JSON.stringify({ k: '' }).length);
		expect(api.set('k', fits)).toBe(true);
		expect(api.bytes()).toBe(MOD_STORAGE_MAX_BYTES);
		expect(api.set('k', fits + 'a')).toBe(false);
		expect(api.set('other', 1)).toBe(false); // no room left either
	});
	it('undefined removes the key; a value JSON cannot hold throws TypeError', () => {
		const { api } = make();
		api.set('a', 1);
		expect(api.set('a', undefined)).toBe(true);
		expect(api.keys()).toEqual([]);
		const loop: Record<string, unknown> = {};
		loop.self = loop;
		expect(() => api.set('a', loop)).toThrow(TypeError);
	});
});

describe('resolveGive', () => {
	const ctx = (off: string[] = []) => ({ isPackOn: (p: string) => !off.includes(p) });
	it('maps a variant name to its base item', () => {
		expect(resolveGive('probe_shooter__e', 2, undefined, ctx())).toEqual({ item: 'probe_shooter', hotbar: false });
		expect(resolveGive('probe_mine__empty', 1, true, ctx())).toEqual({ item: 'probe_mine', hotbar: true });
	});
	it('hotbar defaults to false and is ignored for an itemOnly block', () => {
		expect(resolveGive('dirt', 1, undefined, ctx())?.hotbar).toBe(false);
		expect(resolveGive('dirt', 1, true, ctx())?.hotbar).toBe(true);
		expect(resolveGive('probe_ingredient', 1, true, ctx())?.hotbar).toBe(false);
	});
	it('refuses unknown names, air, odd counts, the treasure (always) and a pack that is off', () => {
		expect(resolveGive('nope', 1, false, ctx())).toBeNull();
		expect(resolveGive('constructor', 1, false, ctx())).toBeNull();
		expect(resolveGive('air', 1, false, ctx())).toBeNull();
		expect(resolveGive(5 as unknown as string, 1, false, ctx())).toBeNull();
		for (const c of [0, -1, 1.5, NaN, Infinity, '2' as unknown as number]) expect(resolveGive('dirt', c, false, ctx()), String(c)).toBeNull();
		expect(resolveGive('treasure_block', 1, false, ctx())).toBeNull(); // only the grant and loseTreasure create the treasure
		expect(resolveGive('treasure_block', 1, true, ctx())).toBeNull();
		expect(resolveGive('treasure_block', 2, false, ctx())).toBeNull();
		expect(resolveGive('probe_shooter', 1, false, ctx(['probe']))).toBeNull();
		expect(resolveGive('probe_shooter__w_empty', 1, false, ctx(['probe']))).toBeNull();
		expect(resolveGive('dirt', 1, false, ctx(['probe']))).not.toBeNull();
	});
});

describe('scanDown', () => {
	it('is the first solid cell from the top, leaves included, -1 when none', () => {
		const stone = BLOCK_BY_NAME['stone'].id, leaves = BLOCK_BY_NAME['oak_leaves'].id, glass = BLOCK_BY_NAME['glass'].id;
		const col = (m: Record<number, number>) => (y: number) => m[y] ?? 0;
		expect(scanDown(col({ 3: stone, 9: leaves }), 16)).toBe(9);
		expect(scanDown(col({ 3: stone }), 16)).toBe(3);
		expect(scanDown(col({}), 16)).toBe(-1);
		expect(scanDown(col({ 5: glass }), 16)).toBe(5); // glass is solid in this game: it stops the scan
	});
});
