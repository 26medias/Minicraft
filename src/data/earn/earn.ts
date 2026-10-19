import type { Recipe } from '../recipes.data';
import { earnTab } from './branches.data';
import { EARN_RECIPE_ROWS } from './recipes.earn.data';

/**
 * The block recipes of the earn tree: 314 main rows and 8 backups. NOT part of RECIPES: `inventory.ts` builds the OLD counted set from RECIPES,
 * the bots' landscaper reads RECIPES, and `nopack.golden.json` pins its 17 rows. Moving these rows into RECIPES would change the live rule.
 */
export const EARN_RECIPES: readonly Recipe[] = Object.freeze(
	EARN_RECIPE_ROWS.map((r): Recipe => {
		const recipe: Recipe = { id: r.id, output: { kind: 'block', name: r.out, count: r.count }, needs: r.needs.map((n) => ({ anyOf: [...n.anyOf], count: n.count })), tab: earnTab(r.branch) };
		if (r.research !== null) recipe.requires = [r.research];
		return recipe;
	}),
);
