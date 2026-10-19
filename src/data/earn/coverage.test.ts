import { describe, it, expect } from 'vitest';
import { WORLDGEN_BLOCKS } from '../crafting.data';
import { RECIPES } from '../recipes.data';
import { EARN_RECIPE_ROWS } from './recipes.earn.data';
import { earnCountedNames } from './rule';
import { generatedBlockNames } from './earn-world.test-util';

describe('every counted block has a source (spec §2, §8 test 1)', () => {
	// The rule function is called directly, so the test does not depend on EARN_ALL. With the flag off a test of the live rule would be vacuous.
	const generated = generatedBlockNames();
	const mainRecipe = new Set(EARN_RECIPE_ROWS.filter((r) => !r.alt).map((r) => r.out));
	const oldRecipe = new Set(RECIPES.flatMap((r) => (r.output.kind === 'block' ? [r.output.name] : [])));
	const NEVER = ['deepslate_coal_ore', 'deepslate_emerald_ore', 'diamond_ore', 'redstone_ore'];

	it('each counted block is mined, or has a main recipe, apart from the four never-generated ores', () => {
		const noSource = earnCountedNames().filter((n) => !generated.has(n) && !mainRecipe.has(n) && !oldRecipe.has(n));
		expect(noSource.sort()).toEqual(NEVER);
	});

	it('the four never-generated names are pinned in BOTH directions', () => {
		// Catches: worldgen starting to write one (a person must decide what to do with its recipe and its sticker), or
		// worldgen ceasing to write another (a block would lose its only source).
		const never = WORLDGEN_BLOCKS.filter((n) => !generated.has(n));
		expect([...never].sort()).toEqual(NEVER);
	});

	it('witnesses: 20 hand-typed blocks have a main earn recipe', () => {
		for (const n of ['polished_granite', 'jungle_log', 'bookshelf', 'pumpkin', 'blue_ice', 'iron_block', 'purple_wool', 'gold_block', 'netherrack', 'purpur_block', 'redstone_lamp', 'brain_coral_block', 'sponge', 'lodestone', 'netherite_block', 'sea_lantern', 'beehive', 'cut_copper', 'bricks', 'quartz_block'])
			expect(mainRecipe.has(n), n).toBe(true);
	});

	it('no block that worldgen writes has a main recipe (only a backup row may exist)', () => {
		// Catches: a recipe that makes a mined block without the `alt` mark (a second source that is easier than mining).
		// Gate 2 found the first version of this test vacuous (it tested the opposite set): the mutant "main row for stone" must go red.
		for (const n of mainRecipe) expect(WORLDGEN_BLOCKS.includes(n) && generated.has(n), n).toBe(false);
	});

	it('the sample is not empty and holds rare blocks', () => {
		// Catches: a sample too small to see a rare block (a false "no source").
		for (const n of ['emerald_ore', 'budding_amethyst', 'cherry_log', 'deepslate_diamond_ore']) expect(generated.has(n), n).toBe(true);
	});
});
