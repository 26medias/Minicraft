import { STARTING_COUNT, type Inventory, type PlayerTools } from '../data/crafting.data';
import type { Ingredient, Recipe } from '../data/recipes.data';
import { EARN_STATION_BLOCKS } from '../data/earn/rule';
import { countOf } from './inventory';

/** Summed count across an ingredient's `anyOf` (spec §4). */
export function haveOf(ing: Ingredient, inv: Inventory, start: number = STARTING_COUNT): number {
	return ing.anyOf.reduce((sum, name) => sum + countOf(inv, name, start), 0);
}

const NO_RESEARCH: ReadonlySet<string> = new Set();

/** The `requires` of a recipe that the player does not own yet, in the recipe's order: the first is the one a locked card shows. */
export function missingResearch(recipe: Recipe, research: ReadonlySet<string> = NO_RESEARCH): string[] {
	return (recipe.requires ?? []).filter((id) => !research.has(id));
}

/** Already done: a pickaxe he owns, or a research he has learned. Block recipes can be crafted again and again. */
function isDone(recipe: Recipe, tools: PlayerTools, research: ReadonlySet<string>): boolean {
	if (recipe.output.kind === 'pickaxe') return tools.owned.includes(recipe.output.tier);
	if (recipe.output.kind === 'research') return research.has(recipe.output.id);
	return false;
}

/**
 * What a Craft card shows (mod system spec §5): `owned` (a check mark), `locked` (a `requires` research is not owned yet),
 * `short` (an ingredient is missing) or `ready`. Without a `research` argument nothing is owned, so a gated recipe stays locked.
 */
export function craftState(
	recipe: Recipe,
	inv: Inventory,
	tools: PlayerTools,
	research: ReadonlySet<string> = NO_RESEARCH,
	start: number = STARTING_COUNT,
): 'owned' | 'locked' | 'short' | 'ready' {
	if (isDone(recipe, tools, research)) return 'owned';
	if (missingResearch(recipe, research).length > 0) return 'locked';
	return recipe.needs.every((ing) => haveOf(ing, inv, start) >= ing.count) ? 'ready' : 'short';
}

/**
 * False when the recipe is already done (a pickaxe he owns, a research he has learned), when a `requires` research is not
 * owned, or when any ingredient is short. `research` is the player's set; leaving it out means none owned.
 */
export function canCraft(recipe: Recipe, inv: Inventory, tools: PlayerTools, start: number = STARTING_COUNT, research: ReadonlySet<string> = NO_RESEARCH): boolean {
	return craftState(recipe, inv, tools, research, start) === 'ready';
}

/** Make max stops at 16 crafts, so a bag of logs is not all burned at once (playtest: 30 logs became 124 planks and 0 logs). */
export const MAX_QTY = 16;

/** How many times a recipe can be crafted at once: the smallest floor(have / need) over its needs, at most `MAX_QTY` (16). 0 when it is not ready; 1 for a pickaxe or a research. */
export function maxCraftQty(
	recipe: Recipe,
	inv: Inventory,
	tools: PlayerTools,
	research: ReadonlySet<string> = NO_RESEARCH,
	start: number = STARTING_COUNT,
): number {
	if (!canCraft(recipe, inv, tools, start, research)) return 0;
	if (recipe.output.kind !== 'block') return 1;
	return Math.min(MAX_QTY, ...recipe.needs.map((ing) => Math.floor(haveOf(ing, inv, start) / ing.count)));
}

/**
 * Pure. Takes each ingredient from `anyOf` in listed order (plain before deepslate), never below 0,
 * then adds the output: a block count, a pickaxe that is added to `owned` and equipped, or, for a research, its id in the
 * returned `research` set (a new Set; the inventory gets no key for it). A recipe that canCraft refuses returns the inputs
 * unchanged. A research does not take the station blocks (`EARN_STATION_BLOCKS`) it needs; it only has to hold them. Crafting reports no count rise: it never feeds the auto-hotbar (spec §3).
 * `qty` (spec §4.2) crafts a block recipe that many times at once: an integer, floored and at least 1 (a bad value is 1); a `qty`
 * above `maxCraftQty` crafts nothing. A pickaxe or a research ignores it.
 */
export function craft(
	recipe: Recipe,
	inv: Inventory,
	tools: PlayerTools,
	start: number = STARTING_COUNT,
	research: ReadonlySet<string> = NO_RESEARCH,
	qty: number = 1,
): { inv: Inventory; tools: PlayerTools; research?: ReadonlySet<string> } {
	if (!canCraft(recipe, inv, tools, start, research)) return { inv, tools };
	const q = recipe.output.kind === 'block' && Number.isFinite(qty) ? Math.max(1, Math.floor(qty)) : 1;
	if (q > maxCraftQty(recipe, inv, tools, research, start)) return { inv, tools };
	const next: Inventory = { ...inv };
	// A research card needs a station in the bag but does not spend it (playtest: learning Shiny Stone took the table from 1 to 0). A block or a pickaxe recipe spends it as before.
	const studies = recipe.output.kind === 'research';
	for (const ing of recipe.needs) {
		let left = ing.count * q;
		for (const name of ing.anyOf) {
			if (left === 0) break;
			if (studies && EARN_STATION_BLOCKS.includes(name)) continue;
			const have = countOf(next, name, start);
			const take = Math.min(have, left);
			if (take === 0) continue;
			next[name] = have - take;
			left -= take;
		}
	}
	if (recipe.output.kind === 'block') {
		next[recipe.output.name] = countOf(next, recipe.output.name, start) + recipe.output.count * q;
		return { inv: next, tools };
	}
	if (recipe.output.kind === 'research') return { inv: next, tools, research: new Set([...research, recipe.output.id]) };
	const tier = recipe.output.tier;
	return { inv: next, tools: { owned: [...tools.owned, tier].sort((a, b) => a - b), equipped: tier } };
}
