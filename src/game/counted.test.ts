import { describe, it, expect } from 'vitest';
import { CRAFTED_ONLY, WORLDGEN_BLOCKS } from '../data/crafting.data';
import { fixturePack } from '../mods/pack-fixture';
import { canPlace, countedSet, craftedOnlySet, isCoreCounted, isCounted, isCraftedOnly, needsCount, needsCountName, onPlaced } from './inventory';

// Mod system spec §5: COUNTED and CRAFTED_ONLY are built from the COMPILED packs (the test pack, in this project).
describe('the counted and crafted-only sets with packs', () => {
	it('the test pack\'s blocks, inputs and drop are counted; its blocks are crafted-only; the core sets are untouched', () => {
		// Catches a set built from the core alone: a pack block could then be placed for free in a must-mine world.
		for (const n of ['probe_shooter', 'probe_mine', 'probe_ingredient']) expect(isCounted(n), n).toBe(true);
		for (const n of ['probe_shooter', 'probe_mine']) expect(isCraftedOnly(n), n).toBe(true);
		expect(isCounted('dirt')).toBe(true);
		expect(isCounted('cobblestone')).toBe(false);
		expect(isCraftedOnly('stone')).toBe(false);
		expect([...CRAFTED_ONLY]).toHaveLength(10); // the exported core list is not widened
	});

	it('a pack block needs a count in every world, counted or not by the world\'s mode', () => {
		expect(needsCountName('probe_shooter', false)).toBe(true);
		expect(needsCountName('probe_shooter', true)).toBe(true);
		expect(needsCountName('probe_ingredient', true)).toBe(true);
	});

	it('the core-only test ignores packs', () => {
		expect(isCoreCounted('stone')).toBe(true);
		expect(isCoreCounted('probe_shooter')).toBe(false);
		expect(isCoreCounted('probe_ingredient')).toBe(false);
	});

	it('countedSet adds recipe inputs, recipe block outputs, research inputs and itemOnly names, and nothing else', () => {
		const fix = fixturePack();
		const set = countedSet([fix]);
		for (const n of ['fix_plain', 'fix_mine', 'fix_gun', 'fix_item']) expect(set.has(n), n).toBe(true);
		for (const n of WORLDGEN_BLOCKS) expect(set.has(n), n).toBe(true);
		expect(set.has('fix_gun__e')).toBe(false); // a variant is never an item
		expect(set.has('fix_research')).toBe(false); // research is not an inventory block
		expect(countedSet([]).has('fix_item')).toBe(false);
	});

	it('an itemOnly block is counted even when no recipe uses it, and a research input that is a core block is counted', () => {
		const lone = fixturePack({ recipes: [], research: [{ id: 'r', label: 'R', tier: 1, needs: [{ anyOf: ['cobblestone'], count: 1 }] }] });
		const set = countedSet([lone]);
		expect(set.has('fix_item')).toBe(true);
		expect(set.has('cobblestone')).toBe(true);
		expect(set.has('fix_gun')).toBe(false); // no recipe makes it here
	});

	it('craftedOnlySet adds the pack blocks whose craftedOnly is not false, nothing for the core list', () => {
		const fix = fixturePack();
		expect([...craftedOnlySet([])].sort()).toEqual([...CRAFTED_ONLY].sort());
		const set = craftedOnlySet([fix]);
		for (const n of ['fix_gun', 'fix_mine', 'fix_plain']) expect(set.has(n), n).toBe(true);
		for (const n of CRAFTED_ONLY) expect(set.has(n), n).toBe(true);
		const free = fixturePack({ blocks: fix.blocks.map((b) => (b.name === 'fix_plain' ? { ...b, craftedOnly: false } : b)) });
		expect(craftedOnlySet([free]).has('fix_plain')).toBe(false);
		expect(craftedOnlySet([free]).has('fix_gun')).toBe(true);
	});

	it('probe_shooter costs a count in every world and every id of its row spends the base count', () => {
		// Catches a pack block placeable for free: the test pack's shooter would then be a free turret.
		for (const mustMine of [false, true]) {
			expect(canPlace({}, 65000, mustMine), `mustMine=${mustMine}`).toBe(false);
			expect(canPlace({ probe_shooter: 1 }, 65000, mustMine)).toBe(true);
			for (let i = 0; i < 8; i++) expect(needsCount(65000 + i, mustMine), `+${i}`).toBe(true);
		}
		expect(onPlaced({ probe_shooter: 3 }, 65005, false)).toEqual({ probe_shooter: 2 });
	});

	it('the world\'s switch cannot make a pack block free: the rule is built from the compiled packs and reads no switch', () => {
		// Nothing in inventory.ts takes an isPackOn: switching the pack off hides recipes and rows only, never the count.
		expect(needsCountName('probe_shooter', false)).toBe(true);
		expect(canPlace({ probe_shooter: 0 }, 65000, false)).toBe(false);
	});

	it('probe_ingredient is counted (a mob drop is mined and spent like any block) and has a count even though it can never be placed', () => {
		expect(isCounted('probe_ingredient')).toBe(true);
		expect(needsCountName('probe_ingredient', true)).toBe(true);
	});
});
