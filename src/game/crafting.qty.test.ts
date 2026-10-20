import { describe, it, expect } from 'vitest';
import { craft, maxCraftQty } from './crafting';
import { one, type Recipe } from '../data/recipes.data';
import { EARN_RECIPES } from '../data/earn/earn';

const planks: Recipe = { id: 'p', output: { kind: 'block', name: 'oak_planks', count: 4 }, needs: [{ anyOf: ['oak_log', 'birch_log'], count: 1 }], tab: 'earn:wood' };
const HAND = { owned: [0], equipped: 0 };

describe('craft quantity (spec §4.2)', () => {
	it('maxCraftQty is the smallest floor(have / need) over the needs', () => {
		// Stock chosen so that min and max differ (9 / 4 = 2, 12 / 3 = 4): gate 2 found the first stock (8 / 3 = 2) made them agree.
		const r: Recipe = { ...planks, needs: [one('stone', 4), one('sand', 3)] };
		expect(maxCraftQty(r, { stone: 9, sand: 12 }, HAND)).toBe(2);
		expect(maxCraftQty(r, { stone: 40, sand: 5 }, HAND)).toBe(1);
		expect(maxCraftQty(r, { stone: 9, sand: 2 }, HAND)).toBe(0);
	});
	it('an any-of need adds the counts of its names', () => {
		expect(maxCraftQty(planks, { oak_log: 3, birch_log: 2 }, HAND)).toBe(5);
	});
	it('is at most 16 (Make max must not burn every log: 30 logs became 124 planks in the playtest)', () => {
		expect(maxCraftQty(planks, { oak_log: 5000 }, HAND)).toBe(16);
		expect(maxCraftQty(planks, { oak_log: 30 }, HAND)).toBe(16);
		expect(maxCraftQty(planks, { oak_log: 16 }, HAND)).toBe(16);
		expect(maxCraftQty(planks, { oak_log: 15 }, HAND)).toBe(15);
	});
	it('a qty of 17 crafts nothing and leaves the logs', () => {
		const out = craft(planks, { oak_log: 30 }, HAND, 0, new Set(), 17);
		expect(out.inv.oak_log).toBe(30);
		expect(out.inv.oak_planks).toBeUndefined();
	});
	it('crafting qty 5 takes 5 logs and adds 20 planks (Review Focus 4: never negative)', () => {
		const out = craft(planks, { oak_log: 3, birch_log: 2 }, HAND, 0, new Set(), 5);
		expect(out.inv.oak_planks).toBe(20);
		expect(out.inv.oak_log).toBe(0);
		expect(out.inv.birch_log).toBe(0);
		expect(Object.values(out.inv).every((n) => n >= 0)).toBe(true);
	});
	it('qty above the maximum crafts nothing', () => {
		// Catches: a partial craft that takes ingredients and gives less.
		const inv = { oak_log: 2 };
		expect(craft(planks, inv, HAND, 0, new Set(), 3).inv).toBe(inv);
	});
	it('a zero, negative or fractional qty is treated as 1 (gate 2: qty -2 gave negative planks)', () => {
		for (const q of [0, -2, 0.4, Number.NaN]) {
			const out = craft(planks, { oak_log: 3 }, HAND, 0, new Set(), q);
			expect(out.inv.oak_planks, `qty ${q}`).toBe(4);
			expect(out.inv.oak_log, `qty ${q}`).toBe(2);
		}
	});
	it('a pickaxe and a research are always 1', () => {
		const pick: Recipe = { id: 'w', output: { kind: 'pickaxe', tier: 1 }, needs: [one('oak_log', 8)], tab: 'pickaxes' };
		expect(maxCraftQty(pick, { oak_log: 99 }, HAND)).toBe(1);
		const card: Recipe = { id: 'c', output: { kind: 'research', id: 'x' }, needs: [one('stone', 1)], tab: 'earn:stone' };
		expect(maxCraftQty(card, { stone: 99 }, HAND)).toBe(1);
	});
	it('a recipe that is not ready has max 0, and qty 1 behaves as before', () => {
		expect(maxCraftQty(planks, {}, HAND)).toBe(0);
		expect(craft(planks, { oak_log: 1 }, HAND)).toEqual(craft(planks, { oak_log: 1 }, HAND, 0, new Set(), 1));
	});
	it('no earn recipe uses one name in two needs, so floor(have / need) per need is exact', () => {
		for (const r of EARN_RECIPES) {
			const names = r.needs.flatMap((n) => n.anyOf);
			expect(new Set(names).size, r.id).toBe(names.length);
		}
	});
});
