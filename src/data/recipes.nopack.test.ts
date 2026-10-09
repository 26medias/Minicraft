// No-pack parity (see blocks.nopack.test.ts): recipes, craft tabs and the counted sets.
import { describe, it, expect } from 'vitest';
import { RECIPES } from './recipes.data';
import { WORLDGEN_BLOCKS, CRAFTED_ONLY } from './crafting.data';
import { BLOCKS } from './blocks.data';
import { CRAFT_TABS } from '../ui/craft-model';
import { isCounted } from '../game/inventory';
import { packRecipes, packTabs, ACTIVE_PACKS } from '../mods/registry';
import golden from '../mods/nopack.golden.json';

describe('no-pack parity: recipes and counts', () => {
	it('RECIPES are the 17 golden ids on the golden tabs, in order', () => {
		expect(RECIPES.map((r) => ({ id: r.id, tab: r.tab }))).toEqual(golden.recipes);
		expect(RECIPES.length).toBe(17);
	});

	it('the Craft screen has the three golden tabs and no pack recipe or tab is merged in', () => {
		expect(CRAFT_TABS.map((t) => ({ tab: t.tab, title: t.title }))).toEqual(golden.craftTabs);
		expect(packRecipes(ACTIVE_PACKS)).toEqual([]);
		expect(packTabs(ACTIVE_PACKS)).toEqual([]);
	});

	it('CRAFTED_ONLY is the golden 10 and the counted set is the golden 66 names', () => {
		// Catches a pack block (or its item-only drop) leaking into the counted set: a core block would then need a count to place.
		expect([...CRAFTED_ONLY]).toEqual(golden.craftedOnly);
		const names = new Set<string>([
			...BLOCKS.filter((b) => b).map((b) => b.name),
			...RECIPES.flatMap((r) => r.needs.flatMap((n) => n.anyOf)),
			...WORLDGEN_BLOCKS,
		]);
		const counted = [...names].filter((n) => isCounted(n)).sort();
		expect(counted).toEqual(golden.counted);
		expect(counted.length).toBe(66);
	});
});
