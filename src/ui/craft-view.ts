/**
 * The Craft screen's view of a world's packs (mod system spec §4, §5). It was part of the Mods panel; the panel is gone (no switches,
 * 2026-10-12) and this is what stays: which recipes and tabs the packs that run add to the Craft screen.
 */
import type { CraftTabDef, Recipe } from '../data/recipes.data';
import { packRecipes } from '../mods/registry';
import type { PackDef } from '../mods/types';
import { worldCraftTabs } from './craft-model';
import type { CountMode } from '../game/inventory';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { EARN_START_TAB_DEF, EARN_TAB_DEFS } from '../data/earn/branches.data';

/** What `Inventory.setPacks` takes, for the packs running now. */
export type CraftSet = { recipes: readonly Recipe[]; tabs: CraftTabDef[]; isPackOn: (pack: string) => boolean };

/**
 * The Craft screen's view of a world's packs (spec §4, §5): `set(running)` gives the recipes (core plus those of the packs running),
 * tabs and the pack test for the rows; `recipe(id)` resolves a Craft press against the same list, so a pack recipe is craftable while
 * its pack is on and unknown once it is off. Blocks, counts and the treasure are not touched by a switch. `extraTabs` (the branch tabs of
 * an earn world) survive every `set`, so `refreshPacks` never drops them; they sit after the core tabs and before the pack tabs.
 */
export function createCraftView(core: readonly Recipe[], packs: readonly PackDef[], extraTabs: readonly CraftTabDef[] = []) {
	let recipes = core;
	return {
		set(running: readonly string[]): CraftSet {
			const on = packs.filter((p) => running.includes(p.name));
			recipes = [...core, ...packRecipes(on)];
			return { recipes, tabs: worldCraftTabs(on, extraTabs), isPackOn: (pack) => on.some((p) => p.name === pack) };
		},
		recipe(id: string): Recipe | undefined {
			return recipes.find((r) => r.id === id);
		},
	};
}

/** What an earn world adds to the Craft screen. Research cards come FIRST (the way forward must not sit at the bottom of a 100-card tab); a world that is not an earn world adds nothing. */
export function earnCraftSet(mustMine: CountMode): { recipes: readonly Recipe[]; tabs: readonly CraftTabDef[] } {
	return mustMine === 'earn' ? { recipes: [...EARN_RESEARCH_RECIPES, ...EARN_RECIPES], tabs: [EARN_START_TAB_DEF, ...EARN_TAB_DEFS] } : { recipes: [], tabs: [] };
}
