import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BLOCKS } from '../data/blocks.data';
import { EARN_START_TAB } from '../data/earn/branches.data';
import { RECIPES, type Recipe } from '../data/recipes.data';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { ACTIVE_PACKS } from '../mods/registry';
import { Inventory } from './inventory';
import { craftCards, searchCraftCards, worldCraftTabs } from './craft-model';
import { earnCraftSet } from './craft-view';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { lintKidString } from './kid-strings';

// U2: the search box of the Craft panel (an earn world only). The model function first, then the box on a fake DOM.
const earn = earnCraftSet('earn');
const ALL: readonly Recipe[] = [...RECIPES, ...earn.recipes, ...CORE_RESEARCH_RECIPES];
const titleOf = (r: Recipe): string => craftCards([r], {}, { owned: [0], equipped: 0 }, new Set(['wood_strip', 'stone_cut', 'work_tools']))[0].title;

describe('searchCraftCards (the model)', () => {
	it('finds the Crafting Table by the word "table", and every hit has the word in its TITLE', () => {
		// Catches: a search over the ingredients or the lines (the Crafting Table is an ingredient of 20 cards), or one that misses the card.
		const hits = searchCraftCards(ALL, 'table');
		expect(hits.map((r) => r.id)).toContain('e_crafting_table');
		expect(hits.length).toBeGreaterThan(1);
		for (const r of hits) expect(titleOf(r).toLowerCase(), r.id).toContain('table');
	});

	it('searches ALL tabs at once: the hits of "stone" sit on the pickaxes tab, the Start tab and a branch tab', () => {
		// Catches: a search that only filters the open tab.
		const tabs = new Set(searchCraftCards(ALL, 'stone').map((r) => r.tab));
		expect(tabs.has('pickaxes')).toBe(true);
		expect(tabs.has(EARN_START_TAB)).toBe(true);
		expect(tabs.has('earn:stone')).toBe(true);
	});

	it('is case-insensitive and ignores spaces around the word', () => {
		expect(searchCraftCards(ALL, '  TaBLe ').map((r) => r.id)).toEqual(searchCraftCards(ALL, 'table').map((r) => r.id));
	});

	it('a blank query matches every recipe (the screen shows the tab instead: it does not call this)', () => {
		expect(searchCraftCards(ALL, '')).toHaveLength(ALL.length);
		expect(searchCraftCards(ALL, '   ')).toHaveLength(ALL.length);
	});

	it('finds a research card by its label, and a pickaxe by its label', () => {
		const shiny = searchCraftCards(ALL, 'shiny stone');
		expect(shiny.map((r) => r.id)).toEqual(['stone_polish']);
		expect(shiny[0].output.kind).toBe('research');
		const picks = searchCraftCards(ALL, 'pickaxe');
		expect(picks.length).toBe(RECIPES.filter((r) => r.output.kind === 'pickaxe').length);
		for (const r of picks) expect(r.output.kind).toBe('pickaxe');
	});

	it('a word that no title has gives an empty list', () => {
		expect(searchCraftCards(ALL, 'zzzzqq')).toEqual([]);
	});

	it('keeps the order of the list it gets (the Crafting Table is the first table: the Start tab lists it first)', () => {
		const ids = ALL.map((r) => r.id);
		const hits = searchCraftCards(ALL, 'table').map((r) => ids.indexOf(r.id));
		expect(hits).toEqual([...hits].sort((a, b) => a - b));
		expect(searchCraftCards(ALL, 'table')[0].id).toBe('e_crafting_table');
	});
});

describe('the Craft search box on a fake DOM', () => {
	const atlas = {
		pngUrl: 'atlas.png', size: 1024, tileSize: 16,
		tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
	} as unknown as LoadedAtlas;
	const HAND = { owned: [0], equipped: 0 };
	const ROOTS = ['wood_strip', 'stone_cut', 'work_tools'];
	let undo: () => void;
	beforeEach(() => { undo = installFakeDom(); });
	afterEach(() => undo());

	function rig(mustMine: boolean | 'earn' = 'earn', research: string[] = ROOTS, inv: Record<string, number> = {}) {
		const container = new FakeEl('div');
		const recipes = mustMine === 'earn' ? ALL : RECIPES;
		const tabs = mustMine === 'earn' ? worldCraftTabs(ACTIVE_PACKS, earn.tabs) : worldCraftTabs(ACTIVE_PACKS);
		const screen = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, recipes, tabs);
		const root = container.children[0];
		screen.enableTabs({ research: mustMine === 'earn', quests: mustMine === 'earn' });
		screen.setState({ inv, tools: HAND, mustMine, research: new Set(research) });
		const q = (cls: string) => root.find((e) => e.has(cls));
		const box = () => q('craft-search')[0];
		const type = (text: string) => { box().value = text; box().fire('input'); };
		const key = (code: string, extra: Record<string, unknown> = {}) => {
			const spy = { stopPropagation: vi.fn(), preventDefault: vi.fn() };
			box().fire('keydown', { code, key: code.startsWith('Key') ? code.slice(3).toLowerCase() : code, ...spy, ...extra });
			return spy;
		};
		const cards = () => q('craft-card').map((c) => c.dataset.recipe!);
		return { screen, root, q, box, type, key, cards, card: (id: string) => q('craft-card').find((c) => c.dataset.recipe === id)!, activeTabs: () => q('craft-tab').filter((b) => b.has('active')).map((b) => b.dataset.craftTab) };
	}
	const open = (h: ReturnType<typeof rig>) => { h.screen.open(); h.screen.setTab('craft'); };

	it('an earn world has the box, with the placeholder "🔍 Search", and a world that is not an earn world has no box at all', () => {
		// Catches: the box in every world (the old worlds would show a new control).
		const h = rig('earn');
		expect(h.q('craft-search')).toHaveLength(1);
		expect(h.box().placeholder).toBe('🔍 Search');
		expect(h.box().tag).toBe('input');
		for (const mustMine of [false, true] as const) {
			const old = rig(mustMine);
			open(old);
			expect(old.q('craft-search'), String(mustMine)).toEqual([]);
		}
	});

	it('the box is the last item of the tab strip, also after the strip is rebuilt (a pack list change)', () => {
		// Catches: a box between the strip and the grid (it takes a row of its own at 1024x600 and clips the first row of cards), or a box lost when setPacks rebuilds the buttons.
		const h = rig('earn');
		const strip = () => h.q('craft-tabs')[0];
		expect(strip().children[strip().children.length - 1]).toBe(h.box());
		expect(strip().children.filter((c) => c.has('craft-tab')).length).toBe(worldCraftTabs(ACTIVE_PACKS, earn.tabs).length);
		h.screen.setPacks(BLOCKS, ALL, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		expect(h.q('craft-search')).toHaveLength(1);
		expect(strip().children[strip().children.length - 1]).toBe(h.box());
	});

	it('typing "table" shows the matching cards, Crafting Table first, and the strip shows no active tab; "stone" shows cards of every tab', () => {
		// Catches: a search that only filters the open tab, or a tab button that stays lit while the grid shows other tabs.
		const h = rig('earn', ROOTS, { oak_planks: 8 });
		open(h);
		expect(h.activeTabs()).toEqual([EARN_START_TAB]);
		h.type('table');
		const want = searchCraftCards(ALL, 'table').map((r) => r.id);
		expect(h.cards()).toEqual(want);
		expect(h.cards()[0]).toBe('e_crafting_table');
		expect(h.activeTabs()).toEqual([]);
		expect(h.card('e_crafting_table').has('ready')).toBe(true);
		expect(h.q('craft-empty')).toEqual([]);
		h.type('stone');
		expect(new Set(h.q('craft-card').map((c) => ALL.find((r) => r.id === c.dataset.recipe)!.tab)).size).toBeGreaterThan(2);
	});

	it('a locked card in the results shows locked, as always, and a tap still opens its research', () => {
		// "Smithing Table" needs the card Workshop Tools (a free root): unlearned here, the card is locked.
		const h = rig('earn', []);
		open(h);
		h.type('smithing');
		const locked = h.q('craft-card').find((c) => c.has('locked'))!;
		expect(locked).toBeDefined();
		locked.fire('click');
		expect(h.screen.activeTab).toBe('research');
	});

	it('clearing the box returns to the tab he was on', () => {
		const h = rig('earn');
		open(h);
		const before = h.cards();
		h.type('table');
		expect(h.cards()).not.toEqual(before);
		h.type('');
		expect(h.cards()).toEqual(before);
		expect(h.activeTabs()).toEqual([EARN_START_TAB]);
		h.type('   '); // only spaces: the same as empty
		expect(h.cards()).toEqual(before);
	});

	it('a word that nothing matches shows one short line, "Nothing found.", and no card', () => {
		const h = rig('earn');
		open(h);
		h.type('zzzzqq');
		expect(h.cards()).toEqual([]);
		const line = h.q('craft-empty');
		expect(line).toHaveLength(1);
		expect(line[0].textContent).toBe('Nothing found.');
		expect(lintKidString(line[0].textContent)).toEqual([]);
	});

	it('a tap on a tab button clears the text and shows that tab', () => {
		const h = rig('earn');
		open(h);
		h.type('table');
		h.q('craft-tab').find((b) => b.dataset.craftTab === 'boom')!.fire('click');
		expect(h.box().value).toBe('');
		expect(h.screen.activeCraftTab).toBe('boom');
		expect(h.activeTabs()).toEqual(['boom']);
	});

	it('pointAt on a recipe clears the text (a tap from the board or the tracker must not leave a search over the card)', () => {
		const h = rig('earn');
		open(h);
		h.type('pickaxe');
		h.screen.pointAt({ tab: 'craft', id: 'e_crafting_table' });
		expect(h.box().value).toBe('');
		expect(h.screen.activeCraftTab).toBe(EARN_START_TAB);
		expect(h.card('e_crafting_table').has('highlight')).toBe(true);
	});

	it('closing the screen clears the text, so the next open shows the tab', () => {
		const h = rig('earn');
		open(h);
		h.type('table');
		h.screen.close();
		expect(h.box().value).toBe('');
	});

	describe('keys typed in the box never reach the game', () => {
		it('every key stops at the box: it calls stopPropagation (digits, I, P, Tab, Shift all type)', () => {
			const h = rig('earn');
			open(h);
			for (const code of ['KeyI', 'KeyP', 'Digit3', 'Tab', 'ShiftLeft', 'Space', 'KeyW']) {
				const spy = h.key(code);
				expect(spy.stopPropagation, code).toHaveBeenCalled();
				expect(spy.preventDefault, code).not.toHaveBeenCalled(); // they type
			}
			const up = vi.fn();
			h.box().fire('keyup', { stopPropagation: up });
			expect(up).toHaveBeenCalled();
		});

		it('Esc clears the text first and keeps the screen open; a second Esc closes it', () => {
			const h = rig('earn');
			open(h);
			const closed = vi.fn();
			h.screen.onClose = closed;
			h.type('table');
			const first = h.key('Escape');
			expect(first.preventDefault).toHaveBeenCalled();
			expect(h.box().value).toBe('');
			expect(closed).not.toHaveBeenCalled();
			expect(h.activeTabs()).toEqual([EARN_START_TAB]);
			h.key('Escape');
			expect(closed).toHaveBeenCalledTimes(1);
		});

		it('Esc inside an IME composition only types', () => {
			const h = rig('earn');
			open(h);
			const closed = vi.fn();
			h.screen.onClose = closed;
			h.type('table');
			h.key('Escape', { isComposing: true });
			expect(h.box().value).toBe('table');
			expect(closed).not.toHaveBeenCalled();
		});

		it('a held letter does not repeat ("iiww"), and a held Backspace still does', () => {
			const h = rig('earn');
			open(h);
			expect(h.key('KeyI', { repeat: true, key: 'i' }).preventDefault).toHaveBeenCalled();
			expect(h.key('Backspace', { repeat: true, key: 'Backspace' }).preventDefault).not.toHaveBeenCalled();
		});

		it('Enter over a code-shaped text does not send a cheat code (the Craft box is not the Blocks box)', () => {
			// Catches: a copy of the Blocks handler that also submits codes. A code typed here must do nothing.
			const h = rig('earn');
			open(h);
			const onCode = vi.fn(() => true);
			h.screen.onSearchEnter = onCode;
			const closed = vi.fn();
			h.screen.onClose = closed;
			h.type('abcd-efgh');
			const enter = h.key('Enter', { key: 'Enter' });
			expect(onCode).not.toHaveBeenCalled();
			expect(closed).not.toHaveBeenCalled(); // Enter is not Esc
			expect(enter.preventDefault).not.toHaveBeenCalled();
			expect(h.box().value).toBe('abcd-efgh');
		});
	});

	it('opening the Craft tab does not take the focus (a tap on the box does), and the other tabs keep their own', () => {
		// Catches: autofocus on the Craft box: the I key would type "i" instead of closing, and the Blocks box would lose its focus rule.
		const h = rig('earn');
		const craftFocus = vi.fn();
		h.box().focus = craftFocus;
		const blocksBox = h.q('inventory-search')[0];
		const blocksFocus = vi.fn();
		blocksBox.focus = blocksFocus;
		h.screen.open(); // Blocks is the tab: its box takes the focus, as before
		expect(blocksFocus).toHaveBeenCalled();
		blocksFocus.mockClear();
		h.screen.setTab('craft');
		expect(craftFocus).not.toHaveBeenCalled();
		expect(blocksFocus).not.toHaveBeenCalled();
		h.screen.setTab('blocks');
		expect(blocksFocus).toHaveBeenCalled();
		expect(craftFocus).not.toHaveBeenCalled();
	});
});
