import { describe, it, expect } from 'vitest';
import { CORE_TAB_DEFS, craftTabViews, visibleCraftTabs, worldCraftTabs } from './craft-model';
import { earnCraftSet } from './craft-view';
import { EARN_BRANCHES, EARN_TAB_DEFS, earnTab } from '../data/earn/branches.data';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { ACTIVE_PACKS } from '../mods/registry';
import { RECIPES } from '../data/recipes.data';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';

describe('Craft tabs of an earn world (spec §4.2)', () => {
	it('EARN_TAB_DEFS is one tab per branch, with the branch icon', () => {
		expect(EARN_TAB_DEFS.map((t) => t.id)).toEqual(EARN_BRANCHES.map((b) => earnTab(b.id)));
		expect(EARN_TAB_DEFS.every((t) => t.iconBlock !== undefined && t.title.length > 0)).toBe(true);
	});

	it('worldCraftTabs without extra tabs is exactly what it was (a world that is not an earn world)', () => {
		// Catches: a change in the default list (every old world would show new tabs).
		expect(worldCraftTabs([]).map((t) => t.id)).toEqual(CORE_TAB_DEFS.map((t) => t.id));
	});

	it('core tabs first, then the extra tabs, then the pack tabs', () => {
		const ids = worldCraftTabs(ACTIVE_PACKS, EARN_TAB_DEFS).map((t) => t.id);
		expect(ids.slice(0, 4)).toEqual(['pickaxes', 'boom', 'toys', 'build']);
		expect(ids.slice(4, 15)).toEqual(EARN_TAB_DEFS.map((t) => t.id));
		expect(ids.length).toBe(15 + ACTIVE_PACKS.flatMap((p) => p.craftTabs ?? []).length);
	});

	it('every branch tab has cards, so none is hidden', () => {
		// Catches: a branch with no recipe or card (visibleCraftTabs hides an empty non-core tab).
		const all = [...RECIPES, ...CORE_RESEARCH_RECIPES, ...earnCraftSet('earn').recipes];
		const visible = visibleCraftTabs(all, worldCraftTabs([], EARN_TAB_DEFS)).map((t) => t.id);
		for (const t of EARN_TAB_DEFS) expect(visible, t.id).toContain(t.id);
		expect(craftTabViews(all, { lastReady: new Set(), dotted: new Set() }, 'pickaxes', worldCraftTabs([], EARN_TAB_DEFS)).length).toBe(15);
	});
});

describe('earnCraftSet (Review Focus 1)', () => {
	it('adds nothing in any world that is not an earn world', () => {
		// Catches: `earnOn = true` (every world would show 376 new cards).
		for (const m of [false, true] as const) expect(earnCraftSet(m)).toEqual({ recipes: [], tabs: [] });
	});
	it('in an earn world: 54 cards first, then the 322 recipes, and the 11 branch tabs', () => {
		const s = earnCraftSet('earn');
		expect(s.recipes.length).toBe(376);
		expect(s.recipes.slice(0, 54)).toEqual(EARN_RESEARCH_RECIPES);
		expect(s.recipes.slice(54)).toEqual(EARN_RECIPES);
		expect(s.tabs).toEqual(EARN_TAB_DEFS);
	});
});
