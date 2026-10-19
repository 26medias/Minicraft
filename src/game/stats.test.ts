// The counters of the progress layer R2 (earn-every-block plan 6, Task 1). Pure: every bump returns a NEW object.
import { describe, it, expect } from 'vitest';
import { AIR, BLOCKS, BLOCK_BY_NAME, LAVA, WATER } from '../data/blocks.data';
import { MADE_MAX, bumpCrafted, bumpMined, bumpPlaced, emptyStats } from './stats';

const id = (name: string) => BLOCK_BY_NAME[name].id;

describe('emptyStats', () => {
	it('has zero counters and an empty made list, fresh on each call', () => {
		expect(emptyStats()).toEqual({ mined: 0, placed: 0, crafted: 0, made: [] });
		expect(emptyStats().made).not.toBe(emptyStats().made);
	});
});

describe('bumpMined', () => {
	it('counts named blocks and skips air and liquids', () => {
		// Catches (Review Focus 2): a counter that counts air or a liquid.
		const s = bumpMined(emptyStats(), [id('stone'), id('stone'), AIR, WATER, LAVA, id('oak_log')]);
		expect(s.mined).toBe(3);
	});
	it('skips air alone', () => {
		expect(bumpMined(emptyStats(), [AIR, AIR]).mined).toBe(0);
	});
	it('skips each liquid alone', () => {
		expect(bumpMined(emptyStats(), [WATER]).mined).toBe(0);
		expect(bumpMined(emptyStats(), [LAVA]).mined).toBe(0);
	});
	it('skips an id that no block has', () => {
		expect(bumpMined(emptyStats(), [BLOCKS.length + 5, -1]).mined).toBe(0);
	});
	it('counts a variant id once, as its item', () => {
		const variant = BLOCKS.find((b) => b !== undefined && b.variantOf !== undefined);
		expect(variant, 'the root test project has the test pack, which has variant rows').toBeDefined();
		expect(bumpMined(emptyStats(), [variant!.id]).mined).toBe(1);
	});
	it('does not change its argument and returns a new object', () => {
		// Catches: a bump that writes into the player's live stats object (the references would not differ).
		const before = emptyStats();
		const frozen = JSON.stringify(before);
		const after = bumpMined(before, [id('stone')]);
		expect(JSON.stringify(before)).toBe(frozen);
		expect(after).not.toBe(before);
		expect(after.made).not.toBe(before.made);
	});
	it('treats a missing mined as 0 and keeps unknown keys', () => {
		const s = bumpMined({ keep: 'me', made: ['glass'] }, [id('stone')]);
		expect(s).toEqual({ keep: 'me', made: ['glass'], mined: 1 });
	});
	it('adds to what is there', () => {
		expect(bumpMined({ mined: 41 }, [id('stone')]).mined).toBe(42);
	});
	it('clamps at 1e9 and repairs a bad saved number', () => {
		expect(bumpMined({ mined: 999_999_999 }, [id('stone'), id('stone'), id('stone')]).mined).toBe(1e9);
		expect(bumpMined({ mined: Number.NaN }, [id('stone')]).mined).toBe(1);
		expect(bumpMined({ mined: -5 }, [id('stone')]).mined).toBe(1);
		expect(bumpMined({ mined: 'x' as unknown as number }, [id('stone')]).mined).toBe(1);
	});
});

describe('bumpPlaced', () => {
	it('adds n for a positive integer', () => {
		expect(bumpPlaced(emptyStats(), 4).placed).toBe(4);
		expect(bumpPlaced({ placed: 10 }, 1).placed).toBe(11);
	});
	it('leaves placed unchanged for 0, a negative, a float and NaN', () => {
		for (const n of [0, -3, 1.5, Number.NaN, Infinity]) expect(bumpPlaced({ placed: 7 }, n).placed, String(n)).toBe(7);
	});
	it('does not add a placed key when nothing is added to a stats without one', () => {
		// A bad n must not turn "no counter" into a counter of 0 that was never earned.
		expect(bumpPlaced({}, 0)).toEqual({});
	});
	it('does not change its argument and returns a new object', () => {
		const before = { placed: 1 };
		const after = bumpPlaced(before, 2);
		expect(before).toEqual({ placed: 1 });
		expect(after).not.toBe(before);
	});
	it('clamps at 1e9', () => {
		expect(bumpPlaced({ placed: 999_999_999 }, 50).placed).toBe(1e9);
	});
	it('keeps unknown keys', () => {
		expect(bumpPlaced({ other: [1] }, 1)).toEqual({ other: [1], placed: 1 });
	});
});

describe('bumpCrafted', () => {
	it('adds qty * count to crafted and puts the block in made once', () => {
		const a = bumpCrafted(emptyStats(), 'bricks', 3, 4);
		expect(a.crafted).toBe(12);
		expect(a.made).toEqual(['bricks']);
		const b = bumpCrafted(a, 'bricks', 1, 4);
		expect(b.crafted).toBe(16);
		expect(b.made).toEqual(['bricks']); // Catches: the same name twice in made.
	});
	it('adds a second name after the first, in order', () => {
		const s = bumpCrafted(bumpCrafted(emptyStats(), 'bricks', 1, 1), 'glass', 1, 1);
		expect(s.made).toEqual(['bricks', 'glass']);
	});
	it('ignores for made a name that is not a block, and the Object prototype names', () => {
		// Catches (Review Focus 1): only real blocks go into made.
		for (const name of ['not_a_block', '', 'constructor', '__proto__', 'toString']) {
			const s = bumpCrafted(emptyStats(), name, 1, 1);
			expect(s.made, name).toEqual([]);
		}
	});
	it('ignores for made a real block that the earn catalog does not count (water, bedrock, the treasure block)', () => {
		// Catches: a crafted pack block or a free block using up one of the 380 slots, so the last earn block could never join made.
		for (const name of ['water', 'bedrock', 'treasure_block', 'air']) expect(bumpCrafted(emptyStats(), name, 1, 1).made, name).toEqual([]);
	});
	it('refuses a bad qty or count', () => {
		for (const [q, c] of [[0, 1], [1, 0], [-1, 1], [1.5, 1], [1, 2.5], [Number.NaN, 1], [1, Number.NaN]] as [number, number][]) {
			const s = bumpCrafted({ crafted: 5, made: ['glass'] }, 'bricks', q, c);
			expect(s, `${q} ${c}`).toEqual({ crafted: 5, made: ['glass'] });
		}
	});
	it('never grows made past MADE_MAX, and still counts crafted', () => {
		expect(MADE_MAX).toBe(380);
		const full = Array.from({ length: MADE_MAX }, (_, i) => `n${i}`);
		const s = bumpCrafted({ crafted: 1, made: full }, 'bricks', 1, 1);
		expect(s.made).toHaveLength(MADE_MAX);
		expect(s.made).not.toContain('bricks');
		expect(s.crafted).toBe(2);
		const one = bumpCrafted({ made: full.slice(0, MADE_MAX - 1) }, 'bricks', 1, 1);
		expect(one.made).toHaveLength(MADE_MAX);
		expect(one.made).toContain('bricks');
	});
	it('does not change its argument and returns a new object, with a new made array', () => {
		// Catches: a push into the live made array.
		const before = { crafted: 1, made: ['glass'] };
		const after = bumpCrafted(before, 'bricks', 1, 1);
		expect(before).toEqual({ crafted: 1, made: ['glass'] });
		expect(after).not.toBe(before);
		expect(after.made).not.toBe(before.made);
	});
	it('treats a missing or bad made as empty, and keeps unknown keys', () => {
		expect(bumpCrafted({ extra: 1 }, 'glass', 1, 1)).toEqual({ extra: 1, crafted: 1, made: ['glass'] });
		expect(bumpCrafted({ made: 'oops' as unknown as string[] }, 'glass', 1, 1).made).toEqual(['glass']);
	});
	it('clamps crafted at 1e9', () => {
		expect(bumpCrafted({ crafted: 999_999_999 }, 'glass', 10, 4).crafted).toBe(1e9);
	});
});
