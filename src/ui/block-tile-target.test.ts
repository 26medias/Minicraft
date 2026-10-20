import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BLOCKS } from '../data/blocks.data';
import { EARN_START_TAB } from '../data/earn/branches.data';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RECIPE_ROWS } from '../data/earn/recipes.earn.data';
import { EARN_RESEARCH_ROWS } from '../data/earn/research.earn.data';
import { RECIPES } from '../data/recipes.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { ACTIVE_PACKS } from '../mods/registry';
import { Inventory } from './inventory';
import { blockTileTarget, worldCraftTabs } from './craft-model';
import { earnCraftSet } from './craft-view';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';

// U5: a tap on a grey block tile of the Blocks tab (count 0) opens the recipe, or the research card when the recipe is locked.
const ROOTS = new Set(['wood_strip', 'stone_cut', 'work_tools']);
const NONE: ReadonlySet<string> = new Set();

describe('blockTileTarget (the model)', () => {
	it('crafting_table at 0 opens its recipe', () => {
		// Catches: a tile that does nothing for the one block the owner could not find.
		expect(blockTileTarget('crafting_table', {}, ROOTS)).toEqual({ tab: 'craft', id: 'e_crafting_table' });
		expect(blockTileTarget('crafting_table', { crafting_table: 0 }, ROOTS)).toEqual({ tab: 'craft', id: 'e_crafting_table' });
	});
	it('polished_granite at 0 with its research unlearned opens the research card', () => {
		expect(blockTileTarget('polished_granite', {}, ROOTS)).toEqual({ tab: 'research', id: 'stone_polish' });
		expect(blockTileTarget('polished_granite', {}, NONE)).toEqual({ tab: 'research', id: 'stone_polish' });
	});
	it('polished_granite at 0 with its research learned opens the recipe', () => {
		expect(blockTileTarget('polished_granite', {}, new Set([...ROOTS, 'stone_polish']))).toEqual({ tab: 'craft', id: 'e_polished_granite' });
	});
	it('stone at 0 has no recipe and no card: nothing (the tile assigns, as today)', () => {
		expect(blockTileTarget('stone', {}, ROOTS)).toBeNull();
		expect(blockTileTarget('dirt', { dirt: 0 }, ROOTS)).toBeNull();
	});
	it('any block with a count above 0 gives nothing (the tile assigns to the bar, as today)', () => {
		// Catches: a tap on a block he HAS that opens the Craft screen (he could never put it on the bar).
		expect(blockTileTarget('crafting_table', { crafting_table: 1 }, ROOTS)).toBeNull();
		expect(blockTileTarget('polished_granite', { polished_granite: 3 }, NONE)).toBeNull();
		expect(blockTileTarget('stone', { stone: 5 }, ROOTS)).toBeNull();
	});
	it('an old core recipe that makes a block opens it', () => {
		const core = RECIPES.find((r) => r.output.kind === 'block')!;
		expect(blockTileTarget((core.output as { name: string }).name, {}, ROOTS)).toEqual({ tab: 'craft', id: core.id });
	});
	it('a backup row (alt) of the earn tree is never the target: it is not the main recipe of its block', () => {
		const everything = new Set(EARN_RESEARCH_ROWS.map((c) => c.id));
		const altIds = new Set(EARN_RECIPE_ROWS.filter((r) => r.alt === true).map((r) => r.id));
		expect(altIds.size).toBe(8);
		for (const r of EARN_RECIPE_ROWS.filter((x) => x.alt === true)) {
			const t = blockTileTarget(r.out, {}, everything);
			if (t !== null && t.tab === 'craft') expect(altIds.has(t.id), r.out).toBe(false);
		}
	});
	it('every block with an earn recipe gives a target, and the target exists', () => {
		const ids = new Set(EARN_RECIPES.map((r) => r.id));
		let n = 0;
		for (const r of EARN_RECIPE_ROWS) {
			if (r.alt === true) continue;
			const t = blockTileTarget(r.out, {}, ROOTS)!;
			expect(t, r.out).not.toBeNull();
			if (t.tab === 'craft') expect(ids.has(t.id), r.out).toBe(true);
			n++;
		}
		expect(n).toBe(314);
	});
});

describe('the tile of the Blocks tab', () => {
	const atlas = {
		pngUrl: 'atlas.png', size: 1024, tileSize: 16,
		tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
	} as unknown as LoadedAtlas;
	const HAND = { owned: [0], equipped: 0 };
	const earn = earnCraftSet('earn');
	let undo: () => void;
	beforeEach(() => { undo = installFakeDom(); });
	afterEach(() => { undo(); vi.restoreAllMocks(); });

	function rig(mustMine: boolean | 'earn', inv: Record<string, number> = {}, research: Set<string> = new Set(ROOTS)) {
		const container = new FakeEl('div');
		const recipes = mustMine === 'earn' ? [...RECIPES, ...earn.recipes] : RECIPES;
		const tabs = mustMine === 'earn' ? worldCraftTabs(ACTIVE_PACKS, earn.tabs) : worldCraftTabs(ACTIVE_PACKS);
		const screen = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, recipes, tabs);
		const root = container.children[0];
		screen.enableTabs({ research: mustMine === 'earn', quests: mustMine === 'earn' });
		screen.setState({ inv, tools: HAND, mustMine, research });
		screen.open();
		const picked: number[] = [];
		screen.onPick = (id) => picked.push(id);
		const tile = (name: string) => root.find((e) => e.has('inventory-tile')).find((t) => t.dataset.block === name)!;
		return { screen, picked, tile, framed: () => root.find((e) => e.has('craft-card') && e.has('highlight')).map((c) => c.dataset.recipe), rtSelected: () => root.find((e) => e.has('rt-card') && e.has('selected')).map((c) => c.dataset.card) };
	}

	it('a tap on the dim Crafting Table tile opens the Craft tab on its recipe and does not assign the block', () => {
		const h = rig('earn');
		h.tile('crafting_table').fire('click');
		expect(h.screen.activeTab).toBe('craft');
		expect(h.screen.activeCraftTab).toBe(EARN_START_TAB);
		expect(h.framed()).toEqual(['e_crafting_table']);
		expect(h.picked).toEqual([]);
	});
	it('a tap on a dim tile whose recipe is locked opens the Research tab on its card', () => {
		const h = rig('earn');
		h.tile('polished_granite').fire('click');
		expect(h.screen.activeTab).toBe('research');
		expect(h.rtSelected()).toEqual(['stone_polish']);
		expect(h.picked).toEqual([]);
	});
	it('a tile with a count assigns to the bar, as today', () => {
		const h = rig('earn', { crafting_table: 2 });
		h.tile('crafting_table').fire('click');
		expect(h.screen.activeTab).toBe('blocks');
		expect(h.picked).toEqual([BLOCKS.find((b) => b.name === 'crafting_table')!.id]);
	});
	it('a mined block with no recipe assigns to the bar, as today (even at 0)', () => {
		const h = rig('earn');
		h.tile('stone').fire('click');
		expect(h.screen.activeTab).toBe('blocks');
		expect(h.picked).toEqual([BLOCKS.find((b) => b.name === 'stone')!.id]);
	});
	it('a world that is not an earn world keeps the old tap, even for a block with a recipe at 0', () => {
		// Catches: the tap rule in every world (the old worlds would jump to the Craft tab).
		const h = rig(true);
		h.tile('crafting_table').fire('click');
		expect(h.screen.activeTab).toBe('blocks');
		expect(h.picked).toHaveLength(1);
	});
});
