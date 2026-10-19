import { describe, it, expect } from 'vitest';
import { CORE_TAB_DEFS, craftTabViews, tabRowCount, visibleCraftTabs, worldCraftTabs } from './craft-model';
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

describe('tabRowCount (17 tabs on a small screen)', () => {
	it('17 tabs need two rows at 942 px and one row at 1130 px', () => {
		expect(tabRowCount(17, 942)).toBe(2);
		expect(tabRowCount(17, 1130)).toBe(1);
	});
	it('a button counts only when the whole button fits (16 buttons need 1016 px)', () => {
		// Catches: Math.ceil for Math.floor in the buttons-per-row step (the plan's first numbers did not: gate-2 numbers 942 and 1130 give the same rows either way).
		expect(tabRowCount(16, 1015)).toBe(2);
		expect(tabRowCount(16, 1016)).toBe(1);
	});
	it('6 tabs (today) are one row at any width of 400 px or more', () => {
		expect(tabRowCount(6, 400)).toBe(1);
	});
	it('a width below one button still gives one tab per row, never zero rows or a division by zero', () => {
		expect(tabRowCount(3, 10)).toBe(3);
		expect(tabRowCount(0, 500)).toBe(0);
	});
});
