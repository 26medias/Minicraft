import type { PickaxeTier } from './crafting.data';

/** Block names; the count is summed across `anyOf` and taken in listed order (plain before deepslate). */
export type Ingredient = { anyOf: string[]; count: number };
/** The core Craft tabs (toys spec §5), in display order. Pack tabs are `<pack>:<id>` strings (CraftTabDef), never this union. */
export type CraftTab = 'pickaxes' | 'boom' | 'toys';
/** A Craft tab as data: core tabs keep their id and title; a pack's tab is `<pack>:<id>`. */
export type CraftTabDef = { id: string; title: string; iconBlock?: string };
type PickaxeOutput = { kind: 'pickaxe'; tier: PickaxeTier };
type BlockOutput = { kind: 'block'; name: string; count: number };
export type Recipe = {
	id: string;
	/** `research` (mod system spec §5): learning it adds `id` to the player's research; it never touches the inventory. */
	output: PickaxeOutput | BlockOutput | { kind: 'research'; id: string };
	needs: Ingredient[];
	/** Which icon tab shows its card. Required: a row with no tab would be on no tab, so never craftable. A pack's tab is `<pack>:<id>`. */
	tab: string;
	/** Research ids that must be owned before this recipe can be crafted (a pack's recipes and research). */
	requires?: string[];
};
/** A core recipe: no research, a core tab. RECIPES keeps this narrow type so core consumers read `.tier` and `.name` without a guard. */
export type CoreRecipe = Omit<Recipe, 'output' | 'tab'> & { output: PickaxeOutput | BlockOutput; tab: CraftTab };

/** True for a recipe that makes a pickaxe or a block (research has no card until the Craft screen learns it, S23.6). */
export const isCoreRecipe = (r: Recipe): r is CoreRecipe => r.output.kind !== 'research';

/** "any worldgen *_log" (spec §4). */
const LOGS = ['oak_log', 'birch_log', 'spruce_log', 'acacia_log', 'cherry_log'];
/** "X ore" = plain first, then deepslate. */
export const ore = (x: string, count: number): Ingredient => ({ anyOf: [`${x}_ore`, `deepslate_${x}_ore`], count });
export const one = (name: string, count: number): Ingredient => ({ anyOf: [name], count });

/** Spec §4. Adding a recipe is adding a row; every ingredient name must be a counted block (crafting.test.ts). */
export const RECIPES: readonly CoreRecipe[] = Object.freeze([
	{ id: 'wood_pickaxe', output: { kind: 'pickaxe', tier: 1 }, needs: [{ anyOf: LOGS, count: 8 }], tab: 'pickaxes' },
	{ id: 'stone_pickaxe', output: { kind: 'pickaxe', tier: 2 }, needs: [one('stone', 24), { anyOf: LOGS, count: 4 }], tab: 'pickaxes' },
	{ id: 'copper_pickaxe', output: { kind: 'pickaxe', tier: 3 }, needs: [ore('copper', 16), one('stone', 32)], tab: 'pickaxes' },
	{ id: 'iron_pickaxe', output: { kind: 'pickaxe', tier: 4 }, needs: [ore('iron', 16), one('stone', 48)], tab: 'pickaxes' },
	{ id: 'gold_pickaxe', output: { kind: 'pickaxe', tier: 5 }, needs: [ore('gold', 16), ore('redstone', 8)], tab: 'pickaxes' },
	{ id: 'diamond_pickaxe', output: { kind: 'pickaxe', tier: 6 }, needs: [ore('diamond', 8), ore('lapis', 6)], tab: 'pickaxes' },
	{ id: 'emerald_pickaxe', output: { kind: 'pickaxe', tier: 7 }, needs: [ore('emerald', 3), ore('diamond', 4), one('deepslate', 32)], tab: 'pickaxes' },
	{ id: 'tnt', output: { kind: 'block', name: 'tnt', count: 2 }, needs: [one('sand', 5), ore('coal', 4)], tab: 'boom' },
	{ id: 'big_tnt', output: { kind: 'block', name: 'big_tnt', count: 1 }, needs: [one('tnt', 2), ore('redstone', 4)], tab: 'boom' },
	{ id: 'mega_tnt', output: { kind: 'block', name: 'mega_tnt', count: 1 }, needs: [one('big_tnt', 2), ore('lapis', 4)], tab: 'boom' },
	// Toys spec §3.3–3.7, in the Boom tab's card order.
	{ id: 'tunnel_tnt', output: { kind: 'block', name: 'tunnel_tnt', count: 1 }, needs: [one('tnt', 2), ore('iron', 8)], tab: 'boom' },
	{ id: 'flatten_tnt', output: { kind: 'block', name: 'flatten_tnt', count: 1 }, needs: [one('big_tnt', 2), one('stone', 16)], tab: 'boom' },
	{ id: 'lake_tnt', output: { kind: 'block', name: 'lake_tnt', count: 1 }, needs: [one('tnt', 2), one('ice', 4)], tab: 'boom' },
	{ id: 'block_bomb', output: { kind: 'block', name: 'block_bomb', count: 1 }, needs: [one('tnt', 2), one('sand', 8)], tab: 'boom' },
	{ id: 'fireworks', output: { kind: 'block', name: 'fireworks', count: 3 }, needs: [one('sand', 1), ore('coal', 2)], tab: 'boom' },
	// Toys spec §3.1–3.2: the pads.
	{ id: 'slime_pad', output: { kind: 'block', name: 'slime_pad', count: 2 }, needs: [one('moss_block', 4), one('clay', 2)], tab: 'toys' },
	{ id: 'launch_pad', output: { kind: 'block', name: 'launch_pad', count: 1 }, needs: [one('slime_pad', 1), ore('redstone', 4)], tab: 'toys' },
]);
