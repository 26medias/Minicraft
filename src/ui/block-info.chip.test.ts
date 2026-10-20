import { describe, it, expect } from 'vitest';
import { chipTarget, type InfoCtx } from './block-info';

const ROOTS = ['wood_strip', 'stone_cut', 'work_tools'];
const ctx = (research: readonly string[] = ROOTS, inv: Record<string, number> = {}): InfoCtx => ({ inv, tools: { owned: [0], equipped: 0 }, research: new Set(research) });

describe('chipTarget (U4): where a tap on a chip goes', () => {
	it('a block with a main recipe he can use opens that recipe in the Craft tab', () => {
		expect(chipTarget('crafting_table', ctx())).toEqual({ tab: 'craft', id: 'e_crafting_table' });
		expect(chipTarget('oak_planks', ctx())).toEqual({ tab: 'craft', id: 'e_oak_planks' });
		expect(chipTarget('polished_granite', ctx([...ROOTS, 'stone_polish']))).toEqual({ tab: 'craft', id: 'e_polished_granite' });
	});

	it('the count does not matter: a block he holds still opens its recipe', () => {
		expect(chipTarget('crafting_table', ctx(ROOTS, { crafting_table: 3 }))).toEqual({ tab: 'craft', id: 'e_crafting_table' });
	});

	it('an old core recipe is a main recipe too (tnt)', () => {
		expect(chipTarget('tnt', ctx())).toEqual({ tab: 'craft', id: 'tnt' });
	});

	it('a block whose recipe is locked opens the research card that unlocks it', () => {
		expect(chipTarget('polished_granite', ctx())).toEqual({ tab: 'research', id: 'stone_polish' });
		expect(chipTarget('jungle_log', ctx())).toEqual({ tab: 'research', id: 'wood_graft' });
	});

	it('a block that is only mined has no target (the bubble shows its hint)', () => {
		for (const n of ['granite', 'diorite', 'andesite', 'oak_log', 'deepslate_diamond_ore', 'dirt']) expect(chipTarget(n, ctx()), n).toBeNull();
	});

	it('a block that only a backup row makes has no target (red sand is mined)', () => {
		expect(chipTarget('red_sand', ctx())).toBeNull();
	});

	it('a block nobody can get, a free block and an unknown name have no target', () => {
		for (const n of ['diamond_ore', 'redstone_ore', 'water', 'lava', 'bedrock', 'no_such_block']) expect(chipTarget(n, ctx()), n).toBeNull();
	});
});
