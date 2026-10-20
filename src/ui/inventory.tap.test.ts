import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BLOCKS } from '../data/blocks.data';
import { RECIPES } from '../data/recipes.data';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { ACTIVE_PACKS } from '../mods/registry';
import { Inventory } from './inventory';
import { CRAFT_TAB_DEFS, worldCraftTabs } from './craft-model';
import { earnCraftSet } from './craft-view';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';

// U4: a tap on an ingredient chip (Craft card, Research detail) goes where the block comes from. An earn world only.
const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;
const HAND = { owned: [0], equipped: 0 };
const ROOTS = ['wood_strip', 'stone_cut', 'work_tools'];
const earn = earnCraftSet('earn');

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); vi.useFakeTimers(); });
afterEach(() => { undo(); vi.useRealTimers(); });

function rig(isEarn = true, research: string[] = ROOTS) {
	const container = new FakeEl('div');
	const recipes = isEarn ? [...RECIPES, ...earn.recipes, ...CORE_RESEARCH_RECIPES] : [...RECIPES];
	const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, recipes, isEarn ? worldCraftTabs(ACTIVE_PACKS, earn.tabs) : CRAFT_TAB_DEFS);
	const root = container.children[0];
	if (isEarn) inv.enableTabs({ research: true, quests: true });
	inv.setState({ inv: {}, tools: HAND, mustMine: isEarn ? 'earn' : true, research: new Set(isEarn ? research : []) });
	inv.open();
	const q = (cls: string) => root.find((e) => e.has(cls));
	const shown = () => container.find((e) => e.has('info-bubble')).filter((b) => b.style.display === 'block');
	const lines = () => shown().flatMap((b) => b.find((e) => e.has('ib-line')).map((l) => l.textContent));
	const chip = (label: string) => q('rt-chip').find((c) => c.attrs['aria-label'] === label)!;
	return {
		inv, q, shown, lines, chip,
		framed: () => q('craft-card').filter((c) => c.has('highlight')).map((c) => c.dataset.recipe),
		selected: () => q('rt-card').filter((c) => c.has('selected')).map((c) => c.dataset.card),
	};
}

describe('a tap on a chip of the Research detail', () => {
	it('a mined block (granite): the bubble opens with its hint and closes after 4 seconds', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'research', id: 'stone_polish' });
		h.chip('Granite').fire('click');
		expect(h.inv.activeTab).toBe('research');
		expect(h.lines()).toEqual(['You have none.', 'Mine it.', 'Deep underground.']);
		vi.advanceTimersByTime(3999);
		expect(h.shown().length).toBe(1);
		vi.advanceTimersByTime(1);
		expect(h.shown().length).toBe(0);
	});

	it('any other action clears the timer: a hover on another chip keeps its own bubble past the 4 seconds', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'research', id: 'stone_polish' });
		h.chip('Granite').fire('click');
		vi.advanceTimersByTime(2000);
		h.chip('Diorite').fire('mouseenter');
		vi.advanceTimersByTime(10_000);
		expect(h.shown().length).toBe(1);
		expect(h.lines()[2]).toBe('Deep underground.');
	});

	it('a tab switch ends the held bubble', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'research', id: 'stone_polish' });
		h.chip('Granite').fire('click');
		h.inv.setTab('blocks');
		expect(h.shown().length).toBe(0);
	});

	it('a block with a recipe (the Crafting Table chip) opens that recipe in the Craft tab', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'research', id: 'stone_polish' });
		h.chip('Crafting Table').fire('click');
		expect(h.inv.activeTab).toBe('craft');
		expect(h.framed()).toEqual(['e_crafting_table']);
		expect(h.shown().length).toBe(0);
	});

	it('a block whose recipe is locked (Jungle Log) opens the research card that unlocks it', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'research', id: 'wood_rare' });
		h.chip('Jungle Log').fire('click');
		expect(h.inv.activeTab).toBe('research');
		expect(h.selected()).toEqual(['wood_graft']);
	});
});

describe('a tap on an ingredient chip of a Craft card', () => {
	it('the planks chip of the Crafting Table card opens the planks recipe', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'craft', id: 'e_crafting_table' });
		const card = h.q('craft-card').find((c) => c.dataset.recipe === 'e_crafting_table')!;
		card.find((e) => e.has('craft-ing'))[0].fire('click');
		expect(h.framed()).toEqual(['e_oak_planks']);
	});

	it('the Stone chip of the Cobblestone card (stone is mined) shows the held bubble', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'craft', id: 'e_cobblestone' });
		const card = h.q('craft-card').find((c) => c.dataset.recipe === 'e_cobblestone')!;
		card.find((e) => e.has('craft-ing'))[0].fire('click');
		expect(h.framed()).toEqual(['e_cobblestone']); // the screen did not move
		expect(h.lines()).toEqual(['You have none.', 'Mine it.', 'Easy to find. Dig down.']); // stone: very common in the where table, so no place word
		vi.advanceTimersByTime(4000);
		expect(h.shown().length).toBe(0);
	});
});

describe('a world that is not an earn world', () => {
	it('a chip is not tappable and shows no bubble', () => {
		const h = rig(false);
		h.inv.setTab('craft');
		h.inv.setCraftTab('pickaxes');
		const before = h.inv.activeCraftTab;
		h.q('craft-ing')[0].fire('click');
		expect(h.inv.activeCraftTab).toBe(before);
		expect(h.shown()).toEqual([]);
	});
});
