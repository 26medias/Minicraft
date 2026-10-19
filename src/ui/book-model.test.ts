import { describe, it, expect } from 'vitest';
import { BLOCKS, BLOCK_BY_NAME, GROUP_ORDER } from '../data/blocks.data';
import { EARN_NEVER_GENERATED, earnCountedNames } from '../data/earn/rule';
import { BOOK_TOTAL, bookView } from './book-model';
import { inventoryRows } from './craft-model';

const names = (inv: Record<string, number> = {}) => bookView(BLOCKS, inv).families.flatMap((f) => f.entries.map((e) => e.name));

describe('bookView (earn plan 6, Task 5)', () => {
	it('the total is 376: 380 counted blocks minus the four that worldgen never writes', () => {
		// Catches: a book that counts 380 (a 100 percent nobody can reach), or one that loses a block.
		expect(BOOK_TOTAL).toBe(376);
		expect(bookView(BLOCKS, {}).total).toBe(376);
		expect(earnCountedNames().length - EARN_NEVER_GENERATED.length).toBe(376);
		expect(names().length).toBe(376);
		expect(new Set(names()).size).toBe(376);
	});
	it('none of the four never-generated blocks is in any family', () => {
		// Catches (Review Focus 6): a block that cannot be found in any world.
		expect(EARN_NEVER_GENERATED).toHaveLength(4);
		const all = new Set(names());
		for (const n of EARN_NEVER_GENERATED) expect(all.has(n), n).toBe(false);
	});
	it('only earn-counted blocks are listed (no air, water, lava, bedrock, treasure block or pack block)', () => {
		const counted = new Set(earnCountedNames());
		for (const n of names()) expect(counted.has(n), n).toBe(true);
		for (const n of ['air', 'water', 'lava', 'bedrock', 'treasure_block']) expect(names()).not.toContain(n);
	});
	it('a block with a key at 0 is held (he held it once); a block with no key is not', () => {
		// Catches: a book that reads the count (a block he used up would go dark again), or one that treats a missing key as held.
		const v = bookView(BLOCKS, { stone: 0, dirt: 5 });
		const by = (n: string) => v.families.flatMap((f) => f.entries).find((e) => e.name === n)!;
		expect(by('stone').held).toBe(true);
		expect(by('dirt').held).toBe(true);
		expect(by('glass').held).toBe(false);
		expect(v.held).toBe(2);
	});
	it('held counts only entries: a never-generated ore in the inventory does not count', () => {
		// Catches: a held count above the total.
		expect(bookView(BLOCKS, { diamond_ore: 3, stone: 1 }).held).toBe(1);
	});
	it('a name in the inventory that is not a block (a stale key) does not count', () => {
		expect(bookView(BLOCKS, { not_a_block: 1 }).held).toBe(0);
	});
	it('every block held reads total of total', () => {
		const inv = Object.fromEntries(names().map((n) => [n, 1]));
		const v = bookView(BLOCKS, inv);
		expect(v.held).toBe(376);
		expect(v.families.flatMap((f) => f.entries).every((e) => e.held)).toBe(true);
	});
	it('the families follow GROUP_ORDER, and no family is empty', () => {
		const v = bookView(BLOCKS, {});
		const order = v.families.map((f) => f.group);
		expect(order).toEqual(GROUP_ORDER.filter((g) => order.includes(g)));
		for (const f of v.families) expect(f.entries.length, f.group).toBeGreaterThan(0);
		expect(v.families.reduce((n, f) => n + f.entries.length, 0)).toBe(376);
	});
	it('a family lists its blocks in the order of the Blocks tab (inventoryRows)', () => {
		// Catches: a book sorted another way than the Blocks tab, so the same block moves between two screens.
		const v = bookView(BLOCKS, {});
		const never = new Set(EARN_NEVER_GENERATED);
		const counted = new Set(earnCountedNames());
		for (const f of v.families) {
			const expected = inventoryRows(BLOCKS, f.group).filter((b) => counted.has(b.name) && !never.has(b.name)).map((b) => b.name);
			expect(f.entries.map((e) => e.name), f.group).toEqual(expected);
		}
	});
	it('every entry resolves to its block id and label', () => {
		for (const f of bookView(BLOCKS, {}).families) {
			for (const e of f.entries) {
				expect(BLOCK_BY_NAME[e.name].id, e.name).toBe(e.id);
				expect(BLOCK_BY_NAME[e.name].label, e.name).toBe(e.label);
			}
		}
	});
	it('does not change the inventory it reads', () => {
		const inv = { stone: 1 };
		bookView(BLOCKS, inv);
		expect(inv).toEqual({ stone: 1 });
	});
});
