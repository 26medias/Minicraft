import type { ResearchDef } from '../mods/types';
import { one, ore, type Recipe } from './recipes.data';

/**
 * Core research (the Build tab). Research is a core mechanic: `player.research` holds ids, a research card is a recipe with output
 * `research`, and `requires` locks a card until the research it names is owned. A pack adds research of its own; these rows belong
 * to the game and work with no pack and in multiplayer (the browser crafts them, like a pickaxe). Adding a research is adding a row.
 */

/** The core Craft tab the cards sit on. */
export const BUILD_TAB = 'build';

export const CORE_RESEARCH: readonly ResearchDef[] = Object.freeze([
	{ id: 'shape_2x4', label: 'Wide Placing 2x4', tier: 1, iconBlock: 'bricks', needs: [one('stone', 24), ore('copper', 4)], learnedText: 'New: place 2x4 blocks! Press T.' },
	{ id: 'shape_4x4', label: 'Wide Placing 4x4', tier: 2, iconBlock: 'bricks', requires: ['shape_2x4'], needs: [one('stone', 48), ore('iron', 8)], learnedText: 'New: place 4x4 blocks! Press T.' },
	{ id: 'shape_4x10', label: 'Wide Placing 4x10', tier: 3, iconBlock: 'bricks', requires: ['shape_4x4'], needs: [ore('iron', 16), ore('gold', 4)], learnedText: 'New: place 4x10 blocks! Press T.' },
	{ id: 'shape_10x10', label: 'Wide Placing 10x10', tier: 4, iconBlock: 'bricks', requires: ['shape_4x10'], needs: [ore('gold', 12), ore('diamond', 4)], learnedText: 'New: place 10x10 blocks! Press T.' },
]);

/** The cards of CORE_RESEARCH, one recipe each, on the Build tab. */
export const CORE_RESEARCH_RECIPES: readonly Recipe[] = Object.freeze(
	CORE_RESEARCH.map((r): Recipe => {
		const recipe: Recipe = { id: r.id, output: { kind: 'research', id: r.id }, needs: [...r.needs], tab: BUILD_TAB };
		if (r.requires) recipe.requires = [...r.requires];
		return recipe;
	}),
);
