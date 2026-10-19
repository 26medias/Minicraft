import { describe, it, expect } from 'vitest';
import { EARN_ALL, EARN_R2, devEarnForcedOff, devEarnOverride, devEarnR2Override, earnR2World, earnR2WorldFor, earnWorld, earnWorldFor } from './flag';

describe('earnWorldFor (earn-every-block spec §2)', () => {
	const table: [boolean, boolean, number, boolean][] = [
		[true, true, 3, true],
		[true, true, 4, true],
		[true, true, 2, false], // worldgen 2 has no logs or coal (D10)
		[true, true, 1, false],
		[true, true, Number.NaN, false],
		[true, false, 3, false], // an unlimited world never changes
		[false, true, 3, false], // the flag is off
		[false, false, 3, false],
	];
	for (const [flag, mustMine, gen, want] of table) {
		it(`flag ${flag}, mustMine ${mustMine}, worldgen ${gen} -> ${want}`, () => {
			// Catches (Review Focus 5): a rule that ignores the world, the mode or the generator.
			expect(earnWorldFor(flag, mustMine, gen)).toBe(want);
		});
	}
});

describe('devEarnOverride (a dev build can see the earn rule before the flip)', () => {
	it("is on only when localStorage['minicraft:earn'] is '1'", () => {
		// vitest runs with import.meta.env.DEV true. A production build folds DEV to false, so the override is never on there.
		expect(devEarnOverride({ getItem: (k: string) => (k === 'minicraft:earn' ? '1' : null) })).toBe(true);
		expect(devEarnOverride({ getItem: () => null })).toBe(false);
		expect(devEarnOverride({ getItem: () => '0' })).toBe(false);
		expect(devEarnOverride(undefined)).toBe(false);
		expect(devEarnOverride({ getItem: () => { throw new Error('blocked'); } })).toBe(false);
	});
});

describe("devEarnForcedOff (a dev build can make a world under the OLD rule after the flip)", () => {
	it("is on only when localStorage['minicraft:earn'] is '0'", () => {
		// Catches: a smoke script that needs an old-rule world (the gift scenario) cannot make one once EARN_ALL is true.
		expect(devEarnForcedOff({ getItem: (k: string) => (k === 'minicraft:earn' ? '0' : null) })).toBe(true);
		expect(devEarnForcedOff({ getItem: () => null })).toBe(false);
		expect(devEarnForcedOff({ getItem: () => '1' })).toBe(false);
		expect(devEarnForcedOff(undefined)).toBe(false);
		expect(devEarnForcedOff({ getItem: () => { throw new Error('blocked'); } })).toBe(false);
	});
	it('forces earnWorld off even with the flag on, and leaves it on for any other value', () => {
		const real = globalThis.localStorage;
		try {
			const set = (v: string | null) => Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => v }, configurable: true });
			set('0');
			expect(earnWorld(true, 4)).toBe(false);
			set('1');
			expect(earnWorld(true, 4)).toBe(true);
			set(null);
			expect(earnWorld(true, 4)).toBe(true);
		} finally {
			if (real === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
			else Object.defineProperty(globalThis, 'localStorage', { value: real, configurable: true });
		}
	});
});

describe('the flag is on (R1 phase 6)', () => {
	it('EARN_ALL is true', () => expect(EARN_ALL).toBe(true));
	it('earnWorld is true only for a must-mine world on worldgen 3 or newer', () => {
		// Catches (Review Focus 1): an unlimited world or a world on worldgen 1 or 2 becoming an earn world.
		const table: [boolean, number, boolean][] = [[true, 3, true], [true, 4, true], [true, 2, false], [true, 1, false], [false, 3, false], [false, 4, false]];
		for (const [mustMine, gen, want] of table) expect(earnWorld(mustMine, gen), `${mustMine} ${gen}`).toBe(want);
	});
	it('the earn data does not reach the old lists', async () => {
		// Catches: a new earn row added to RECIPES or CORE_RESEARCH (the live rule would change: the order reviewer saw 24 tests red).
		const { RECIPES } = await import('../recipes.data');
		const { CORE_RESEARCH, CORE_RESEARCH_RECIPES } = await import('../research.data');
		const { isCoreCounted } = await import('../../game/inventory');
		const { BLOCKS } = await import('../blocks.data');
		expect(RECIPES.length).toBe(17);
		expect(CORE_RESEARCH.length).toBe(4);
		expect(CORE_RESEARCH_RECIPES.length).toBe(4);
		expect(BLOCKS.filter((b) => b && b.id < 1100 && isCoreCounted(b.name)).length).toBe(66);
	});
});

describe('R2 ships dark (earn-every-block plan 6)', () => {
	it('EARN_R2 is false', () => {
		// Catches: R2 turned on before Julien bumps the client version (a version-4 client would erase stats and stickers).
		expect(EARN_R2).toBe(false);
	});
	const table: [boolean, boolean, number, boolean][] = [
		[true, true, 3, true],
		[true, true, 4, true],
		[true, true, 2, false],
		[true, false, 3, false],
		[false, true, 3, false],
		[false, true, 4, false],
		[false, false, 3, false],
	];
	for (const [flag, mustMine, gen, want] of table) {
		it(`earnR2WorldFor: flag ${flag}, mustMine ${mustMine}, worldgen ${gen} -> ${want}`, () => {
			// Catches (Review Focus 7): R2 on in an unlimited world, on worldgen 2, or with the flag off.
			expect(earnR2WorldFor(flag, mustMine, gen)).toBe(want);
		});
	}
	it("devEarnR2Override is on only when localStorage['minicraft:earn2'] is '1'", () => {
		expect(devEarnR2Override({ getItem: (k: string) => (k === 'minicraft:earn2' ? '1' : null) })).toBe(true);
		expect(devEarnR2Override({ getItem: (k: string) => (k === 'minicraft:earn' ? '1' : null) })).toBe(false); // the R1 key is not the R2 key
		expect(devEarnR2Override({ getItem: () => null })).toBe(false);
		expect(devEarnR2Override({ getItem: () => '0' })).toBe(false);
		expect(devEarnR2Override(undefined)).toBe(false);
		expect(devEarnR2Override({ getItem: () => { throw new Error('blocked'); } })).toBe(false);
	});
	it('earnR2World: off by default; the dev override turns it on in an earn world only; the earn rule forced off wins', () => {
		const real = globalThis.localStorage;
		try {
			const set = (m: Record<string, string>) => Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (k: string) => m[k] ?? null }, configurable: true });
			set({});
			expect(earnR2World(true, 4)).toBe(false);
			set({ 'minicraft:earn2': '1' });
			expect(earnR2World(true, 4)).toBe(true);
			expect(earnR2World(false, 4)).toBe(false); // not an earn world
			expect(earnR2World(true, 2)).toBe(false);
			set({ 'minicraft:earn2': '1', 'minicraft:earn': '0' });
			expect(earnR2World(true, 4)).toBe(false); // the old rule is forced: no R2
		} finally {
			if (real === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
			else Object.defineProperty(globalThis, 'localStorage', { value: real, configurable: true });
		}
	});
});
