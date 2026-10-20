import type { Recipe } from '../recipes.data';
import { EARN_START_TAB, earnTab } from './branches.data';
import { EARN_ROOT_IDS } from './earn-research';
import { EARN_QUEST_ROWS } from './quests.earn.data';
import { EARN_RECIPE_ROWS } from './recipes.earn.data';
import type { EarnRecipeRow } from './types';

/** A recipe known at the start: no research card, or the card is one of the three free roots (learned at birth). It sits on the Start tab. */
const knownAtStart = (research: string | null): boolean => research === null || EARN_ROOT_IDS.includes(research);

/** The blocks the first-hour quests ask for, in quest order (stone, planks, the table, ...). */
const FIRST_HOUR_BLOCKS: readonly string[] = EARN_QUEST_ROWS.filter((q) => q.group === 'start').flatMap((q) => q.goal.flatMap((g) => (g.kind === 'have' ? [g.any[0]] : [])));
const LAST = FIRST_HOUR_BLOCKS.length;
/** Where a row goes: the recipes of the first-hour blocks come first, in quest order, so the Start tab shows the table on its first screen. Every other row keeps its place (the sort is stable). */
const firstHourRank = (r: EarnRecipeRow): number => {
	const i = r.alt === true || !knownAtStart(r.research) ? -1 : FIRST_HOUR_BLOCKS.indexOf(r.out);
	return i < 0 ? LAST : i;
};

/**
 * The block recipes of the earn tree: 314 main rows and 8 backups. NOT part of RECIPES: `inventory.ts` builds the OLD counted set from RECIPES,
 * the bots' landscaper reads RECIPES, and `nopack.golden.json` pins its 17 rows. Moving these rows into RECIPES would change the live rule.
 */
export const EARN_RECIPES: readonly Recipe[] = Object.freeze(
	[...EARN_RECIPE_ROWS].sort((a, b) => firstHourRank(a) - firstHourRank(b)).map((r): Recipe => {
		const recipe: Recipe = { id: r.id, output: { kind: 'block', name: r.out, count: r.count }, needs: r.needs.map((n) => ({ anyOf: [...n.anyOf], count: n.count })), tab: knownAtStart(r.research) ? EARN_START_TAB : earnTab(r.branch) };
		if (r.research !== null) recipe.requires = [r.research];
		return recipe;
	}),
);
