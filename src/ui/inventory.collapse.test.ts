import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BLOCKS } from '../data/blocks.data';
import { RECIPES, type CraftTabDef, type Recipe } from '../data/recipes.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { ACTIVE_PACKS, packByName, packRecipes } from '../mods/registry';
import { Inventory } from './inventory';
import { collapseLocked, craftCards, tabRecipes, worldCraftTabs, CRAFT_TAB_DEFS } from './craft-model';
import { earnCraftSet } from './craft-view';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { lintKidString } from './kid-strings';

// The Craft grid of an earn world collapses the padlocks that are far ahead into one "+N later" tile (playtest: 103 near-black squares on the Colors tab).
const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;
const HAND = { owned: [0], equipped: 0 };
const ROOTS = ['wood_strip', 'stone_cut', 'work_tools'];
const earn = earnCraftSet('earn');

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => undo());

function rig(recipes = [...RECIPES, ...earn.recipes], tabs: CraftTabDef[] = worldCraftTabs(ACTIVE_PACKS, earn.tabs)) {
	const container = new FakeEl('div');
	const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, recipes, tabs);
	const root = container.children[0];
	inv.open();
	inv.setTab('craft');
	const q = (cls: string) => root.find((e) => e.has(cls));
	return { inv, q, cards: () => q('craft-card'), more: () => q('craft-more'), grid: () => q('craft-grid')[0] };
}
const stateOf = (research: string[], mustMine: boolean | 'earn' = 'earn') => ({ inv: {}, tools: HAND, mustMine, research: new Set(research) });
const tabCards = (tab: string, research: string[]) => craftCards(tabRecipes([...RECIPES, ...earn.recipes], tab), {}, HAND, new Set(research));

describe('Inventory.renderCraft in an earn world collapses deep padlocks', () => {
	it('the Colors tab with the 3 roots draws fewer than 15 cards and one "+N later" tile', () => {
		const h = rig();
		h.inv.setState(stateOf(ROOTS));
		h.inv.setCraftTab('earn:color');
		const all = tabCards('earn:color', ROOTS);
		const want = collapseLocked(all, new Set(ROOTS));
		expect(h.cards().length).toBe(want.shown.length);
		expect(h.cards().length).toBeLessThan(15);
		expect(h.more().length).toBe(1);
		expect(h.more()[0].textContent).toBe(`+${want.hidden} later`);
		expect(h.cards().length + want.hidden).toBe(all.length);
	});
	it('the tile is the last child of the grid, plain text, no padlock, and passes the kid lint', () => {
		const h = rig();
		h.inv.setState(stateOf(ROOTS));
		h.inv.setCraftTab('earn:color');
		const kids = h.grid().children;
		expect(kids[kids.length - 1]).toBe(h.more()[0]);
		const text = h.more()[0].textContent;
		expect(text).toMatch(/^\+\d+ later$/);
		expect(lintKidString(text)).toEqual([]);
		expect(text.includes('🔒')).toBe(false);
		expect(h.more()[0].find((e) => e.has('craft-lock'))).toEqual([]);
	});
	it('learning Weaving makes its recipes appear unlocked, and the tile count falls by what opened', () => {
		const h = rig();
		h.inv.setState(stateOf(ROOTS));
		h.inv.setCraftTab('earn:color');
		const before = Number(h.more()[0].textContent.match(/\d+/)![0]);
		const weave = earn.recipes.filter((r) => r.requires?.[0] === 'color_weave');
		expect(weave.length).toBeGreaterThan(0);
		for (const r of weave) expect(h.cards().find((c) => c.dataset.recipe === r.id)!.has('locked')).toBe(true);
		h.inv.setState(stateOf([...ROOTS, 'color_weave']));
		for (const r of weave) {
			const c = h.cards().find((x) => x.dataset.recipe === r.id);
			expect(c, r.id).toBeDefined();
			expect(c!.has('locked'), r.id).toBe(false);
		}
		const after = Number(h.more()[0].textContent.match(/\d+/)![0]);
		expect(after).toBeLessThan(before);
	});
	it('with everything learned there is no tile', () => {
		const h = rig();
		const all = [...ROOTS, ...tabCards('earn:color', ROOTS).map((c) => c.outputKey).filter((k) => k.startsWith('research:')).map((k) => k.slice(9))];
		h.inv.setState(stateOf(all));
		h.inv.setCraftTab('earn:color');
		expect(h.more()).toEqual([]);
		expect(h.cards().filter((c) => c.has('locked'))).toEqual([]);
	});
	it('the card the tracker points at is drawn even when it is deep', () => {
		const h = rig();
		h.inv.setState(stateOf(ROOTS));
		const deep = tabCards('earn:color', ROOTS).find((c) => c.outputKey === 'research:color_kiln')!;
		expect(collapseLocked([deep], new Set(ROOTS)).hidden).toBe(1);
		h.inv.pointAt({ tab: 'craft', id: deep.recipeId });
		expect(h.cards().some((c) => c.dataset.recipe === deep.recipeId)).toBe(true);
	});
});

describe('every other tab and world is unchanged', () => {
	it('a core tab of an earn world draws all its cards and no tile', () => {
		const h = rig();
		h.inv.setState(stateOf(ROOTS));
		h.inv.setCraftTab('pickaxes');
		expect(h.cards().length).toBe(craftCards(tabRecipes([...RECIPES, ...earn.recipes], 'pickaxes'), {}, HAND, new Set(ROOTS)).length);
		expect(h.more()).toEqual([]);
	});
	it('a must-mine world that is not an earn world draws its locked cards as before, with no tile', () => {
		const all = [...RECIPES, ...earn.recipes];
		const h = rig(all, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		h.inv.setState(stateOf([], true));
		h.inv.setCraftTab('earn:color');
		// An old world has no earn tab, but the screen is built from the recipes it is given: the rule must key on the world, not on the tab.
		expect(h.more()).toEqual([]);
		expect(h.cards().length).toBe(tabCards('earn:color', []).length);
	});
	it('a pack tab of an earn world is not collapsed (a locked pack card is drawn, with no tile)', () => {
		const all = [...RECIPES, ...packRecipes([packByName('probe')])];
		const h = rig(all, [...CRAFT_TAB_DEFS]);
		h.inv.setState(stateOf([]));
		h.inv.setCraftTab('probe:defence');
		const locked = h.cards().filter((c) => c.has('locked'));
		expect(locked.length).toBeGreaterThan(0);
		expect(h.more()).toEqual([]);
	});
	it('a pack tab card that waits for a DEEP earn card is still drawn: the rule keys on the tab', () => {
		// Catches: collapsing in every tab of an earn world. The fake card sits on a pack tab and waits for Color Kiln, which is not learnable at birth.
		const fake: Recipe = { id: 'zz_pack_card', output: { kind: 'block', name: 'stone', count: 1 }, needs: [{ anyOf: ['stone'], count: 1 }], tab: 'probe:defence', requires: ['color_kiln'] };
		const h = rig([...RECIPES, ...packRecipes([packByName('probe')]), fake], [...CRAFT_TAB_DEFS]);
		h.inv.setState(stateOf(ROOTS));
		h.inv.setCraftTab('probe:defence');
		expect(h.cards().some((c) => c.dataset.recipe === 'zz_pack_card')).toBe(true);
		expect(h.more()).toEqual([]);
	});
});
