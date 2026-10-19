import { describe, it, expect } from 'vitest';
import { checkEarnDesign } from './earn-check';
import { realDesign, realWorld } from './earn-world.test-util';

describe('the design checker on the real data', () => {
	it('finds no problem', () => {
		// The control. If this is red, the data or the checker changed; read the first problem.
		const { problems } = checkEarnDesign(realDesign(), realWorld());
		expect(problems).toEqual([]);
	}, 120_000);

	it('reports the numbers of the spec table', () => {
		// Catches: a checker that stops counting (stats of build.mjs: 45, 32, 17, 30, 12). The spec §3 rule 5 quotes them.
		const { stats } = checkEarnDesign(realDesign(), realWorld());
		expect(stats).toMatchObject({
			freeBlocks: 314, recipes: 322, primary: 314, alt: 8, research: 54, paidCards: 51, startRecipes: 10,
			achievements: 58, quests: 38,
			cardsWith3to5Kinds: 45, cardsWith3to5MinedKinds: 32, cardsWith3to5RawKinds: 17, cardsWithCraftedCost: 30, cardsWithBigStack: 12,
		});
		expect([...(stats?.freeRoots ?? [])].sort()).toEqual(['stone_cut', 'wood_strip', 'work_tools']);
		expect([...(stats?.neverGenerated ?? [])].sort()).toEqual(['deepslate_coal_ore', 'deepslate_emerald_ore', 'diamond_ore', 'redstone_ore']);
	}, 120_000);
});
