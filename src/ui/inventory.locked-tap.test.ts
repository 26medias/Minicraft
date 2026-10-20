import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BLOCKS } from '../data/blocks.data';
import { RECIPES, type CraftTabDef } from '../data/recipes.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { ACTIVE_PACKS, packByName, packRecipes } from '../mods/registry';
import { Inventory } from './inventory';
import { CRAFT_TAB_DEFS, worldCraftTabs } from './craft-model';
import { earnCraftSet } from './craft-view';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';

// Playtest: a tap on a locked card did nothing he could see. In an earn world it opens the Research tab on the card that unlocks it.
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
	inv.enableTabs({ research: true });
	inv.open();
	inv.setTab('craft');
	const q = (cls: string) => root.find((e) => e.has(cls));
	return { inv, q, card: (id: string) => q('craft-card').find((c) => c.dataset.recipe === id), rtCard: (id: string) => q('rt-card').find((c) => c.dataset.card === id) };
}
const earnState = (research: string[]) => ({ inv: {}, tools: HAND, mustMine: 'earn' as const, research: new Set(research) });

describe('a tap on a locked card in an earn world', () => {
	it('a locked block card opens the Research tab with the card that unlocks it selected', () => {
		const h = rig();
		h.inv.setState(earnState(ROOTS));
		h.inv.setCraftTab('earn:color');
		const recipe = earn.recipes.find((r) => r.requires?.[0] === 'color_weave')!;
		const card = h.card(recipe.id)!;
		expect(card.has('locked')).toBe(true);
		card.fire('click');
		expect(h.inv.activeTab).toBe('research');
		expect(h.rtCard('color_weave')?.has('selected')).toBe(true);
	});
	it('a locked research card opens the Research tab on the first card it waits for', () => {
		const h = rig();
		h.inv.setState(earnState(ROOTS));
		h.inv.setCraftTab('earn:color');
		const mix = h.card('color_mix')!;
		expect(mix.has('locked')).toBe(true);
		mix.fire('click');
		expect(h.inv.activeTab).toBe('research');
		expect(h.rtCard('color_weave')?.has('selected')).toBe(true);
	});
	it('the tap returns after pointAt: the Craft tab and the highlight stay as they were', () => {
		// Catches: a missing `return` after pointAt. The tap would then also set the highlight and switch the Craft tab behind the Research tab.
		const h = rig();
		h.inv.setState(earnState(ROOTS));
		h.inv.setCraftTab('earn:color');
		const craftTabBefore = h.inv.activeCraftTab;
		const highlightOf = () => (h.inv as unknown as { highlight: string | null }).highlight;
		expect(highlightOf()).toBeNull();
		const recipe = earn.recipes.find((r) => r.requires?.[0] === 'color_weave')!;
		h.card(recipe.id)!.fire('click');
		expect(h.inv.activeTab).toBe('research');
		expect(h.inv.activeCraftTab).toBe(craftTabBefore);
		expect(highlightOf()).toBeNull();
	});
});

describe('a tap on a locked card of a pack keeps the old behaviour', () => {
	it('it stays on the Craft screen and goes to the Craft tab of the research', () => {
		const all = [...RECIPES, ...packRecipes([packByName('probe')])];
		const h = rig(all, [...CRAFT_TAB_DEFS]);
		h.inv.setState({ inv: {}, tools: HAND, mustMine: true, research: new Set<string>() });
		h.inv.setCraftTab('probe:defence');
		const locked = h.q('craft-card').find((c) => c.has('locked'))!;
		expect(locked).toBeDefined();
		locked.fire('click');
		expect(h.inv.activeTab).toBe('craft');
	});
	it('a pack locked card in an earn world (research tab on) does not jump to the tree', () => {
		const all = [...RECIPES, ...packRecipes([packByName('probe')])];
		const h = rig(all, [...CRAFT_TAB_DEFS]);
		h.inv.setState(earnState([]));
		h.inv.setCraftTab('probe:defence');
		const locked = h.q('craft-card').find((c) => c.has('locked'))!;
		locked.fire('click');
		expect(h.inv.activeTab).toBe('craft');
	});
});
