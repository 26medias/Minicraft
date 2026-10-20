import { describe, it, expect } from 'vitest';
import { CORE_TAB_DEFS, chipPictures, resolveInventoryTab, craftCards, craftTabViews, initialDots, stepDots, tabRowCount, visibleCraftTabs, worldCraftTabs } from './craft-model';
import { earnCraftSet } from './craft-view';
import { EARN_BRANCHES, EARN_START_TAB, EARN_START_TAB_DEF, EARN_TAB_DEFS, earnTab } from '../data/earn/branches.data';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { ACTIVE_PACKS } from '../mods/registry';
import { RECIPES } from '../data/recipes.data';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';
import { BLOCK_BY_NAME } from '../data/blocks.data';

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

	it('the Start tab is FIRST, before Pickaxes, and the other tabs keep their order (an earn world)', () => {
		// Catches: the Start tab appended after the core tabs (a child would see Pickaxes first), or the pack tabs moved.
		const ids = worldCraftTabs(ACTIVE_PACKS, earnCraftSet('earn').tabs).map((t) => t.id);
		expect(ids[0]).toBe(EARN_START_TAB);
		expect(ids.slice(1, 5)).toEqual(['pickaxes', 'boom', 'toys', 'build']);
		expect(ids.slice(5, 16)).toEqual(EARN_TAB_DEFS.map((t) => t.id));
		expect(ids.length).toBe(16 + ACTIVE_PACKS.flatMap((p) => p.craftTabs ?? []).length);
	});

	it('the Start tab is drawn, has the crafting table icon and can carry a dot', () => {
		// Catches: a Start tab with no recipe on it (hidden), or a dot rule that skips it.
		const all = [...RECIPES, ...CORE_RESEARCH_RECIPES, ...earnCraftSet('earn').recipes];
		const tabs = worldCraftTabs([], earnCraftSet('earn').tabs);
		const views = craftTabViews(all, { lastReady: new Set(), dotted: new Set(['e_crafting_table']) }, EARN_START_TAB, tabs);
		expect(views[0]).toMatchObject({ tab: EARN_START_TAB, title: 'Start', active: true, dot: true });
		expect(views[0].picture).toEqual({ kind: 'block', id: BLOCK_BY_NAME.crafting_table.id });
		expect(views.length).toBe(16);
		expect(views.slice(1).every((v) => !v.dot && !v.active)).toBe(true);
	});

	it('every branch tab has cards, so none is hidden', () => {
		// Catches: a branch with no recipe or card (visibleCraftTabs hides an empty non-core tab).
		const all = [...RECIPES, ...CORE_RESEARCH_RECIPES, ...earnCraftSet('earn').recipes];
		const visible = visibleCraftTabs(all, worldCraftTabs([], EARN_TAB_DEFS)).map((t) => t.id);
		for (const t of EARN_TAB_DEFS) expect(visible, t.id).toContain(t.id);
		expect(craftTabViews(all, { lastReady: new Set(), dotted: new Set() }, 'pickaxes', worldCraftTabs([], EARN_TAB_DEFS)).length).toBe(15);
		expect(craftTabViews(all, { lastReady: new Set(), dotted: new Set() }, 'pickaxes', worldCraftTabs([], earnCraftSet('earn').tabs)).length).toBe(16);
	});
});

describe('earnCraftSet (Review Focus 1)', () => {
	it('adds nothing in any world that is not an earn world', () => {
		// Catches: `earnOn = true` (every world would show 376 new cards).
		for (const m of [false, true] as const) expect(earnCraftSet(m)).toEqual({ recipes: [], tabs: [] });
	});
	it('in an earn world: 54 cards first, then the 322 recipes, and the Start tab and the 11 branch tabs', () => {
		const s = earnCraftSet('earn');
		expect(s.recipes.length).toBe(376);
		expect(s.recipes.slice(0, 54)).toEqual(EARN_RESEARCH_RECIPES);
		expect(s.recipes.slice(54)).toEqual(EARN_RECIPES);
		expect(s.tabs).toEqual([EARN_START_TAB_DEF, ...EARN_TAB_DEFS]);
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

describe('chip pictures (spec §3 rule 6, Review Focus 6)', () => {
	it('shows up to 3 names, and a never-generated name goes last', () => {
		const pics = chipPictures(['redstone_ore', 'deepslate_redstone_ore', 'granite', 'red_sand']);
		expect(pics.length).toBe(3);
		expect(pics[0]).toEqual({ kind: 'block', id: BLOCK_BY_NAME['deepslate_redstone_ore'].id });
		expect(pics.some((p) => p.kind === 'block' && p.id === BLOCK_BY_NAME['redstone_ore'].id)).toBe(false);
	});
	it('a need of one block has one picture; a need of only never-generated names still shows them', () => {
		expect(chipPictures(['stone']).length).toBe(1);
		expect(chipPictures(['diamond_ore']).length).toBe(1);
	});
	it('IngredientView carries the pictures and keeps the first as `picture`', () => {
		const recipe = EARN_RECIPES.find((r) => r.needs.some((n) => n.anyOf.length > 1))!;
		const card = craftCards([recipe], {}, { owned: [0], equipped: 0 }, new Set(recipe.requires))[0];
		for (const i of card.ingredients) expect(i.pictures.length).toBeGreaterThanOrEqual(1);
		expect(card.ingredients[0].picture).toEqual({ kind: 'block', id: BLOCK_BY_NAME[recipe.needs[0].anyOf[0]].id });
	});
});

describe('locked earn cards (spec §4.2)', () => {
	it('a locked earn recipe carries the output picture as `silhouette`, and its card tab', () => {
		// Catches: a locked card that shows only the lock (the child cannot see WHAT is locked) or the wrong research.
		const recipe = EARN_RECIPES.find((r) => r.id === 'e_polished_granite')!;
		const [card] = craftCards([recipe], {}, { owned: [0], equipped: 0 }, new Set());
		expect(card.state).toBe('locked');
		expect(card.locked?.silhouette).toEqual({ kind: 'block', id: BLOCK_BY_NAME['polished_granite'].id });
		expect(card.locked?.researchId).toBe('stone_polish');
		expect(card.locked?.tab).toBe(earnTab('stone'));
	});
});

describe('maxQty and outputCount on a card (spec §4.2)', () => {
	const HAND = { owned: [0], equipped: 0 };
	const planks = EARN_RECIPES.find((r) => r.id === 'e_oak_planks')!;
	it('maxQty is 3 for a ready block recipe with stock for 3, 0 when short', () => {
		// Catches: a card that always says 0 (no Make max button) or 1.
		expect(craftCards([planks], { oak_log: 3 }, HAND, new Set())[0].maxQty).toBe(3);
		expect(craftCards([planks], {}, HAND, new Set())[0].maxQty).toBe(0);
	});
	it('maxQty is 0 on a locked card and 1 on a ready pickaxe card', () => {
		const locked = EARN_RECIPES.find((r) => (r.requires?.length ?? 0) > 0)!;
		expect(craftCards([locked], { stone: 99 }, HAND, new Set())[0].maxQty).toBe(0);
		const wood = RECIPES.find((r) => r.output.kind === 'pickaxe' && r.output.tier === 1)!;
		const inv = Object.fromEntries(wood.needs.map((n) => [n.anyOf[0], n.count]));
		expect(craftCards([wood], inv, HAND, new Set())[0].maxQty).toBe(1);
	});
	it('outputCount is the blocks one craft makes (1 for a pickaxe)', () => {
		expect(craftCards([planks], {}, HAND, new Set())[0].outputCount).toBe(4);
		const wood = RECIPES.find((r) => r.output.kind === 'pickaxe')!;
		expect(craftCards([wood], {}, HAND, new Set())[0].outputCount).toBe(1);
	});
});

describe('initialDots (spec §4.2)', () => {
	const stoneRecipe = EARN_RECIPES.find((r) => r.id === 'e_polished_granite')!; // tab earn:stone
	const woodRecipe = EARN_RECIPES.find((r) => r.id === 'e_oak_wood')!; // tab earn:wood
	const card = EARN_RESEARCH_RECIPES.find((r) => r.id === 'wood_bark')!; // a research card, tab earn:wood
	const recipes = [stoneRecipe, woodRecipe, card];

	it('dots only the last used tab and the research cards; everything else is "already seen"', () => {
		// Catches: no seed (every ready recipe dots), a seed without the research cards, a seed that dots every tab.
		const ready = new Set([stoneRecipe.id, woodRecipe.id, card.id]);
		const d = initialDots(recipes, ready, 'earn:stone');
		expect([...d.dotted].sort()).toEqual([card.id, stoneRecipe.id].sort());
		expect(d.lastReady).toBe(ready);
	});
	it('a later step dots only what turns craftable after the start', () => {
		const d = initialDots(recipes, new Set([stoneRecipe.id]), 'earn:stone');
		const next = stepDots(d, recipes, new Set([stoneRecipe.id, woodRecipe.id]), null);
		expect([...next.dotted].sort()).toEqual([stoneRecipe.id, woodRecipe.id].sort());
	});
	it('what was ready at the start and is on another tab stays undotted at the next step (lastReady is the seed)', () => {
		// Catches: a lastReady that is empty (the first step after the start would dot every ready recipe).
		const d = initialDots(recipes, new Set([woodRecipe.id]), 'earn:stone');
		expect([...d.dotted]).toEqual([]);
		expect([...stepDots(d, recipes, new Set([woodRecipe.id]), null).dotted]).toEqual([]);
	});
});

describe('resolveInventoryTab (earn plan 3, Task 3)', () => {
	const tabs = ['blocks', 'craft', 'research', 'quests'] as const;
	it('every tab resolves to itself when its tab is on', () => {
		for (const t of tabs) expect(resolveInventoryTab(t, { research: true, quests: true })).toBe(t);
	});
	it('a tab that is off resolves to blocks; Blocks and Craft are always on', () => {
		expect(resolveInventoryTab('research', { research: false, quests: true })).toBe('blocks');
		expect(resolveInventoryTab('quests', { research: true, quests: false })).toBe('blocks');
		expect(resolveInventoryTab('blocks', { research: false, quests: false })).toBe('blocks');
		expect(resolveInventoryTab('craft', { research: false, quests: false })).toBe('craft');
	});
	it('one tab being on does not turn the other on', () => {
		// Catches: a resolver that reads one flag for both extra tabs.
		expect(resolveInventoryTab('research', { research: false, quests: true })).toBe('blocks');
		expect(resolveInventoryTab('quests', { research: true, quests: false })).toBe('blocks');
	});
});

describe('resolveInventoryTab with the Stickers and Book tabs (earn plan 6, Task 5)', () => {
	const off = { research: true, quests: true, stickers: false, book: false };
	it('Stickers and Book resolve to themselves only when their own flag is on', () => {
		expect(resolveInventoryTab('stickers', { ...off, stickers: true })).toBe('stickers');
		expect(resolveInventoryTab('book', { ...off, book: true })).toBe('book');
	});
	it('a tab that is off resolves to blocks, and one flag does not turn the other tab on', () => {
		// Catches: a resolver that reads one flag for both tabs, or that treats a missing flag as on.
		expect(resolveInventoryTab('stickers', off)).toBe('blocks');
		expect(resolveInventoryTab('book', off)).toBe('blocks');
		expect(resolveInventoryTab('stickers', { ...off, book: true })).toBe('blocks');
		expect(resolveInventoryTab('book', { ...off, stickers: true })).toBe('blocks');
		expect(resolveInventoryTab('stickers', { research: true, quests: true })).toBe('blocks');
		expect(resolveInventoryTab('book', { research: true, quests: true })).toBe('blocks');
	});
	it('Research and Quests keep their own flags', () => {
		expect(resolveInventoryTab('research', { research: false, quests: true, stickers: true, book: true })).toBe('blocks');
		expect(resolveInventoryTab('quests', { research: true, quests: false, stickers: true, book: true })).toBe('blocks');
	});
});
