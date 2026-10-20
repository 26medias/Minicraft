import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BLOCKS } from '../data/blocks.data';
import { EARN_START_TAB } from '../data/earn/branches.data';
import { RECIPES } from '../data/recipes.data';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { ACTIVE_PACKS } from '../mods/registry';
import { Inventory } from './inventory';
import { worldCraftTabs } from './craft-model';
import { earnCraftSet } from './craft-view';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { boardView } from './quest-model';

// U3: a tap on a step of the Quests board opens the thing to DO (the recipe, the research card, or the Start tab). Driven through a fake DOM.
const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;
const HAND = { owned: [0], equipped: 0 };
const ROOTS = ['wood_strip', 'stone_cut', 'work_tools'];
const earn = earnCraftSet('earn');
const R1 = new Set<'R1'>(['R1']);
const START = ['ob_dig', 'ob_planks', 'ob_bench', 'ob_wood_pick', 'ob_cobble', 'ob_furnace', 'ob_bricks', 'ob_stone_pick', 'ob_glass'];

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => { undo(); vi.restoreAllMocks(); });

function rig(done: string[] = []) {
	const container = new FakeEl('div');
	const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, [...RECIPES, ...earn.recipes, ...CORE_RESEARCH_RECIPES], worldCraftTabs(ACTIVE_PACKS, earn.tabs));
	const root = container.children[0];
	inv.enableTabs({ research: true, quests: true });
	inv.setState({ inv: {}, tools: HAND, mustMine: 'earn', research: new Set(ROOTS) });
	inv.setQuests(boardView(new Set(done), R1, null));
	inv.open();
	inv.setTab('quests');
	const q = (cls: string) => root.find((e) => e.has(cls));
	const tap = (id: string) => q('qb-step').concat(q('qb-card')).find((e) => e.dataset.quest === id)!.fire('click');
	return { inv, q, tap, framed: () => q('craft-card').filter((c) => c.has('highlight')).map((c) => c.dataset.recipe), rtSelected: () => q('rt-card').filter((c) => c.has('selected')).map((c) => c.dataset.card) };
}

describe('a tap on a step of the Quests board', () => {
	it('"A Workbench" opens the Craft tab on the Start tab with the Crafting Table card framed', () => {
		const h = rig();
		h.tap('ob_bench');
		expect(h.inv.activeTab).toBe('craft');
		expect(h.inv.activeCraftTab).toBe(EARN_START_TAB);
		expect(h.framed()).toEqual(['e_crafting_table']);
	});
	it('"Make 8 Planks" frames the planks card; "Wood Pickaxe" goes to the Pickaxes tab and frames the pickaxe', () => {
		const h = rig();
		h.tap('ob_planks');
		expect(h.framed()).toEqual(['e_oak_planks']);
		h.inv.setTab('quests');
		h.tap('ob_wood_pick');
		expect(h.inv.activeTab).toBe('craft');
		expect(h.inv.activeCraftTab).toBe('pickaxes');
		expect(h.framed()).toEqual(['wood_pickaxe']);
	});
	it('"Dig!" (mine stone, no recipe) opens the Craft tab on Start with no card framed', () => {
		const h = rig();
		h.inv.setCraftTab('boom');
		h.inv.setTab('quests');
		h.tap('ob_dig');
		expect(h.inv.activeTab).toBe('craft');
		expect(h.inv.activeCraftTab).toBe(EARN_START_TAB);
		expect(h.framed()).toEqual([]);
	});
	it('a chain card "Learn Shiny Stone" opens the Research tab on its card', () => {
		const h = rig(START);
		h.tap('stone_stone_polish_learn');
		expect(h.inv.activeTab).toBe('research');
		expect(h.rtSelected()).toEqual(['stone_polish']);
	});
	it('a done step is a tap target too', () => {
		const h = rig(['ob_dig', 'ob_planks']);
		h.tap('ob_planks');
		expect(h.inv.activeTab).toBe('craft');
		expect(h.framed()).toEqual(['e_oak_planks']);
	});
	it('a tap clears a Craft search that was left in the box', () => {
		const h = rig();
		h.inv.setTab('craft');
		const box = h.q('craft-search')[0];
		box.value = 'pickaxe';
		box.fire('input');
		h.inv.setTab('quests');
		h.tap('ob_bench');
		expect(box.value).toBe('');
		expect(h.framed()).toEqual(['e_crafting_table']);
	});
	it('the framed card is scrolled into view (a card in the third row of the Start tab must not stay below the fold)', () => {
		// Catches: a framed card that is out of sight in a tall tab. The real scroll is checked by the discover smoke.
		const scrolled: string[] = [];
		vi.spyOn(FakeEl.prototype, 'scrollIntoView').mockImplementation(function (this: FakeEl) { scrolled.push(this.dataset.recipe ?? ''); });
		const h = rig();
		h.tap('ob_glass');
		expect(scrolled).toContain('e_glass');
		expect(h.framed()).toEqual(['e_glass']);
	});

	it('the Blocks tab does not keep the title of the Craft tab on its name line', () => {
		// Catches: "Start" under the block tiles after the I key opened the Craft tab first (the screenshot of the discover smoke showed it).
		const h = rig();
		h.inv.setTab('craft');
		const name = () => h.q('inventory-name')[0].textContent;
		expect(name()).toBe('Start');
		h.inv.setTab('blocks');
		expect(name().trim()).toBe('');
	});
});
