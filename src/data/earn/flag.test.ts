import { describe, it, expect } from 'vitest';
import { EARN_ALL, devEarnOverride, earnWorld, earnWorldFor } from './flag';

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

describe('the flag is off until the flip (R1 phases 1 to 5)', () => {
	it('EARN_ALL is false and earnWorld is false for every input (node has no localStorage)', () => {
		// This test is UPDATED in the flip phase (phase 6), on purpose.
		expect(EARN_ALL).toBe(false);
		for (const gen of [1, 2, 3, 4]) for (const m of [true, false]) expect(earnWorld(m, gen), `${m} ${gen}`).toBe(false);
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
