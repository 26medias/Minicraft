import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BLOCKS } from '../data/blocks.data';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RESEARCH_RECIPES } from '../data/earn/earn-research';
import { RECIPES, type CraftTabDef, type Recipe } from '../data/recipes.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import { ACTIVE_PACKS, mpActivePacks, packByName, packRecipes } from '../mods/registry';
import { Inventory } from './inventory';
import { CRAFT_TAB_DEFS, chipPictures, craftCards, readyRecipeIds, worldCraftTabs } from './craft-model';
import { earnCraftSet } from './craft-view';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { lintKidString } from './kid-strings';
import { boardView } from './quest-model';

// Mod system spec §5: the Craft screen's tabs, locked cards and Inventory.setPacks, driven through a fake DOM.
// Two packs are compiled in (the test pack and the pending siege). The world these tests draw has the test pack's recipes only, so the siege's
// two tabs have no card and stay hidden; a world with "the packs off" switches EVERY compiled pack off.
const PACK_RECIPES = packRecipes([packByName('probe')]);
const ALL = [...RECIPES, ...PACK_RECIPES];
const compiled = new Set(ACTIVE_PACKS.map((p) => p.name));
const allOff = (p: string): boolean => !compiled.has(p);
const atlas = {
	pngUrl: 'atlas.png', size: 1024, tileSize: 16,
	tileRect: () => ({ u: 0, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
} as unknown as LoadedAtlas;
const HAND = { owned: [0], equipped: 0 };

let undo: () => void;
beforeEach(() => { undo = installFakeDom(); });
afterEach(() => undo());

function build(recipes: readonly Recipe[] = ALL, tabs = CRAFT_TAB_DEFS) {
	const container = new FakeEl('div');
	const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, recipes, tabs);
	const root = container.children[0];
	const q = (cls: string) => root.find((e) => e.has(cls));
	return {
		inv, root, q,
		tabButtons: () => q('craft-tab'),
		shownTabs: () => q('craft-tab').filter((b) => b.style.display !== 'none').map((b) => b.dataset.craftTab),
		cards: () => q('craft-card'),
		card: (id: string) => q('craft-card').find((c) => c.dataset.recipe === id),
		grid: () => q('craft-grid')[0],
		tiles: () => q('inventory-tile').map((t) => t.dataset.block),
	};
}
const state = (inv: Record<string, number> = {}, research: string[] = []) => ({ inv, tools: HAND, mustMine: true, research: new Set(research) });

describe('Inventory: Blocks tab rows with packs (spec §4)', () => {
	it('lists the pack row once by its base item: no variant tile, no itemOnly tile', () => {
		const { tiles } = build();
		const names = tiles();
		expect(names).toContain('probe_shooter');
		expect(names).toContain('probe_mine');
		expect(names.filter((n) => n!.includes('__'))).toEqual([]);
		expect(names).not.toContain('probe_ingredient');
	});

	it('setPacks with the pack off drops its tiles; on again brings them back', () => {
		const h = build();
		h.inv.setPacks(BLOCKS, RECIPES, worldCraftTabs([]), allOff);
		expect(h.tiles().filter((n) => n!.startsWith('probe_'))).toEqual([]);
		expect(h.tiles()).toContain('stone');
		h.inv.setPacks(BLOCKS, ALL, worldCraftTabs(ACTIVE_PACKS));
		expect(h.tiles()).toContain('probe_shooter');
	});
});

describe('Inventory: Craft tabs (spec §5)', () => {
	it('draws a button per tab that has cards: the core three and the pack\'s two', () => {
		const h = build();
		expect(h.shownTabs()).toEqual(['pickaxes', 'boom', 'toys', 'build', 'probe:research', 'probe:defence']);
	});

	it('draws only the core four when no pack recipe is given (a pack tab with no cards is hidden)', () => {
		const h = build(RECIPES);
		expect(h.shownTabs()).toEqual(['pickaxes', 'boom', 'toys', 'build']);
	});

	it('every tab scrolls through the CSS class: no inline height or overflow is set (a pack tab and a core tab alike)', () => {
		// Updated on purpose (earn Plan 2, Task 2): this test pinned the inline style of a pack tab; the CSS scrolls every tab now.
		const h = build();
		h.inv.setTab('craft');
		for (const tab of ['probe:defence', 'boom']) {
			h.inv.setCraftTab(tab);
			expect(h.grid().style.overflowY ?? '', tab).toBe('');
			expect(h.grid().style.maxHeight ?? '', tab).toBe('');
		}
	});

	it('the scroll position resets on a tab switch only, not on a re-render caused by a craft', () => {
		// Catches: a reset on every render (the grid would jump to the top after each craft).
		const h = build();
		h.inv.open();
		h.inv.setTab('craft');
		h.inv.setCraftTab('pickaxes');
		h.grid().scrollTop = 120;
		h.inv.setState({ ...state({ stone: 1 }) });
		expect(h.grid().scrollTop).toBe(120);
		h.inv.setCraftTab('boom');
		expect(h.grid().scrollTop).toBe(0);
	});

	it('the name line shows the active Craft tab: a core tab and a branch tab', () => {
		// Catches: 17 icon tabs that look alike and no name for the active one.
		const earn = earnCraftSet('earn');
		const h = build([...ALL, ...earn.recipes], worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		h.inv.open();
		h.inv.setTab('craft');
		const name = () => h.q('inventory-name')[0].textContent;
		h.inv.setCraftTab('boom');
		expect(name()).toBe('Boom');
		h.inv.setCraftTab('earn:stone');
		expect(name()).toBe('Stone');
		h.inv.setCraftTab('earn:ice');
		expect(name()).toBe('Ice and Glass');
	});

	it('an earn world draws Start as the first Craft button and opens the Craft screen on it; every other world opens on Pickaxes', () => {
		// Catches: the Start tab last in the strip (he would scan 15 icons), or a Craft screen that opens on Pickaxes in an earn world.
		const earn = earnCraftSet('earn');
		const h = build([...ALL, ...earn.recipes], worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		h.inv.setState({ inv: {}, tools: HAND, mustMine: 'earn', research: new Set<string>() });
		h.inv.open();
		h.inv.setTab('craft');
		expect(h.inv.activeCraftTab).toBe('earn:start');
		expect(h.shownTabs()[0]).toBe('earn:start');
		expect(h.tabButtons()[0].has('active')).toBe(true);
		expect(h.cards().length).toBe(27);
		const plain = build();
		plain.inv.setState(state());
		plain.inv.open();
		plain.inv.setTab('craft');
		expect(plain.inv.activeCraftTab).toBe('pickaxes');
	});

	it('setPacks while a pack tab is active falls back to the first tab, hides the pack\'s buttons and shows the first tab\'s cards', () => {
		// Catches an active tab that points at a tab nobody draws: the screen would show an empty grid and no highlighted button.
		const h = build();
		h.inv.setTab('craft');
		h.inv.setCraftTab('probe:defence');
		expect(h.inv.activeCraftTab).toBe('probe:defence');
		h.inv.setPacks(BLOCKS, RECIPES, worldCraftTabs([]), allOff);
		expect(h.inv.activeCraftTab).toBe('pickaxes');
		expect(h.shownTabs()).toEqual(['pickaxes', 'boom', 'toys', 'build']);
		expect(h.cards().map((c) => c.dataset.output)).toEqual(RECIPES.filter((r) => r.tab === 'pickaxes').map((r) => `pickaxe:${(r.output as { tier: number }).tier}`));
		expect(h.tabButtons().find((b) => b.dataset.craftTab === 'pickaxes')!.has('active')).toBe(true);
	});

	it('setPacks keeps the active tab when it is still there, and brings the pack\'s tabs back when it is switched on', () => {
		const h = build(RECIPES);
		h.inv.setTab('craft');
		h.inv.setCraftTab('boom');
		h.inv.setPacks(BLOCKS, ALL, worldCraftTabs(ACTIVE_PACKS));
		expect(h.inv.activeCraftTab).toBe('boom');
		expect(h.shownTabs()).toEqual(['pickaxes', 'boom', 'toys', 'build', 'probe:research', 'probe:defence']);
	});

	it('when the active tab disappears while the screen is open, the tab he lands on counts as viewed (no dot on the cards in front of him)', () => {
		// Catches a dot step that still "views" the vanished tab: the pickaxes tab would show a dot for a card he is looking at.
		const h = build();
		h.inv.open();
		h.inv.setTab('craft');
		h.inv.setCraftTab('probe:defence');
		h.inv.setState(state({ oak_log: 8 })); // the wood pickaxe becomes craftable while he looks at another tab
		expect(h.tabButtons().find((b) => b.dataset.craftTab === 'pickaxes')!.has('dot')).toBe(true);
		h.inv.setPacks(BLOCKS, RECIPES, worldCraftTabs([]), allOff);
		expect(h.inv.activeCraftTab).toBe('pickaxes');
		expect(h.tabButtons().find((b) => b.dataset.craftTab === 'pickaxes')!.has('dot')).toBe(false);
	});

	it('learning the research dots the Defence tab: the dot rule sees the research the state carries', () => {
		const h = build();
		const dot = () => h.tabButtons().find((b) => b.dataset.craftTab === 'probe:defence')!.has('dot');
		h.inv.open();
		h.inv.setTab('craft');
		h.inv.setState(state({ probe_ingredient: 8, dirt: 4 }));
		expect(dot()).toBe(false); // locked: not craftable
		h.inv.setState(state({ probe_ingredient: 8, dirt: 4 }, ['probe_research']));
		expect(dot()).toBe(true);
	});

	it('the dots are recomputed for the new recipe list: a pack tab dots when its card turns craftable, not before', () => {
		const h = build();
		h.inv.setState(state({ dirt: 4 }));
		const dotOf = (tab: string) => h.tabButtons().find((b) => b.dataset.craftTab === tab)!.has('dot');
		h.inv.setTab('craft'); // opens on pickaxes, so probe:research is not being viewed
		expect(dotOf('probe:research')).toBe(true);
		h.inv.setPacks(BLOCKS, RECIPES, worldCraftTabs([]), allOff);
		expect(h.tabButtons().find((b) => b.dataset.craftTab === 'probe:research')?.has('dot') ?? false).toBe(false);
	});
});

describe('Inventory: cards (spec §5)', () => {
	const open = (research: string[] = [], inv: Record<string, number> = { probe_ingredient: 8, dirt: 4 }) => {
		const h = build();
		h.inv.setState(state(inv, research));
		h.inv.setTab('craft');
		return h;
	};

	it('a locked card is a lock and a picture: no text, no bars, no button', () => {
		const h = open();
		h.inv.setCraftTab('probe:defence');
		const c = h.card('probe_shooter')!;
		expect(c.has('locked')).toBe(true);
		expect(c.find((e) => e.has('craft-ing'))).toEqual([]);
		expect(c.find((e) => e.tag === 'button')).toEqual([]);
		expect(c.find((e) => e.has('craft-lock')).length).toBe(1);
		expect(c.find((e) => e.textContent.replace('🔒', '').trim() !== '')).toEqual([]);
	});

	it('tapping a locked card jumps to the Research tab and highlights the card of the research it needs', () => {
		// Catches a locked card that does nothing when a seven-year-old taps it.
		const h = open();
		h.inv.setCraftTab('probe:defence');
		h.card('probe_shooter')!.fire('click');
		expect(h.inv.activeCraftTab).toBe('probe:research');
		expect(h.card('probe_research')!.has('highlight')).toBe(true);
		expect(h.card('probe_research')!.style.outline).toBeTruthy();
	});

	it('the highlight goes when he picks a tab himself', () => {
		const h = open();
		h.inv.setCraftTab('probe:defence');
		h.card('probe_shooter')!.fire('click');
		h.inv.setCraftTab('boom');
		h.inv.setCraftTab('probe:research');
		expect(h.card('probe_research')!.has('highlight')).toBe(false);
	});

	it('after the research is learned the same card has bars and a button, and the research card shows its check mark', () => {
		const h = open(['probe_research']);
		h.inv.setCraftTab('probe:defence');
		const c = h.card('probe_shooter')!;
		expect(c.has('locked')).toBe(false);
		expect(c.has('ready')).toBe(true);
		expect(c.find((e) => e.has('craft-ing')).length).toBe(2);
		h.inv.setCraftTab('probe:research');
		expect(h.card('probe_research')!.has('owned')).toBe(true);
		expect(h.card('probe_research')!.find((e) => e.has('craft-owned')).length).toBe(1);
	});

	it('crafting the research he was sent to ends the highlight, even though the refresh inside onCraft re-renders the card', () => {
		const h = open([], { dirt: 4 });
		h.inv.open(); // the screen is up, so a state change re-renders
		h.inv.setCraftTab('probe:defence');
		// A locked card (no research owned yet in this state) sends him to the Research tab.
		h.card('probe_shooter')!.fire('click');
		expect(h.card('probe_research')!.has('highlight')).toBe(true);
		h.inv.onCraft = () => { h.inv.setState(state({}, ['probe_research'])); return true; };
		h.card('probe_research')!.find((e) => e.tag === 'button')[0].fire('click');
		expect(h.card('probe_research')!.has('highlight')).toBe(false);
		expect(h.card('probe_research')!.has('owned')).toBe(true);
	});

	it('the craft button of a ready card calls onCraft with the recipe id', () => {
		const h = open(['probe_research']);
		h.inv.setCraftTab('probe:defence');
		const got: string[] = [];
		h.inv.onCraft = (id) => { got.push(id); return true; };
		h.card('probe_shooter')!.find((e) => e.tag === 'button')[0].fire('click');
		expect(got).toEqual(['probe_shooter']);
	});
});

// Spec C section 8, changed 2026-10-12: in multiplayer the Craft screen and the Blocks tab follow the world's list (`mpActivePacks`). There is no player switch.
describe('Inventory.setPacks follows the world list in multiplayer', () => {
	const packsFor = (listed: string[]) => {
		const on = new Set(mpActivePacks(listed));
		return { tabs: worldCraftTabs(ACTIVE_PACKS.filter((p) => on.has(p.name))), isPackOn: (p: string) => on.has(p) };
	};

	it('the world lists no pack: no tile, no tab, no card of the pack', () => {
		const h = build();
		const none = packsFor([]);
		h.inv.setPacks(BLOCKS, RECIPES, none.tabs, none.isPackOn);
		expect(h.tiles().filter((n) => n!.startsWith('probe_'))).toEqual([]);
		expect(h.shownTabs()).toEqual(['pickaxes', 'boom', 'toys', 'build']);
	});

	it('the world lists the pack: the tiles and the tabs show with no other step', () => {
		// Red on: mpActivePacks asking for a player switch again (the list alone would then show nothing).
		const h = build();
		const on = packsFor(['probe']);
		h.inv.setPacks(BLOCKS, ALL, on.tabs, on.isPackOn);
		expect(h.tiles()).toContain('probe_shooter');
		expect(h.shownTabs()).toEqual(['pickaxes', 'boom', 'toys', 'build', 'probe:research', 'probe:defence']);
	});
});

describe('Inventory: locked earn cards and cost chips (spec §3 rule 6, §4.2)', () => {
	// An atlas whose rectangle tells the block: u = id * 16, so a painted element names the block it shows.
	const idAtlas = {
		pngUrl: 'atlas.png', size: 4096, tileSize: 16,
		tileRect: (id: number) => ({ u: id * 16, v: 0, w: 16, h: 16 }), tileRectByName: () => ({ u: 0, v: 0, w: 16, h: 16 }),
	} as unknown as LoadedAtlas;
	const bg = (id: number, px: number): string => `-${id * 16 * (px / 16)}px -0px`;
	const earn = earnCraftSet('earn');
	const earnState = (research: string[] = [], inv: Record<string, number> = {}, mustMine: boolean | 'earn' = 'earn') => ({ inv, tools: HAND, mustMine, research: new Set(research) });
	function rig(recipes: readonly Recipe[], tabs: readonly CraftTabDef[] = worldCraftTabs(ACTIVE_PACKS, earn.tabs)) {
		const container = new FakeEl('div');
		const inv = new Inventory(container as unknown as HTMLElement, idAtlas, BLOCKS, recipes, tabs);
		const root = container.children[0];
		inv.open();
		inv.setTab('craft');
		return { inv, card: (id: string) => root.find((e) => e.has('craft-card')).find((c) => c.dataset.recipe === id)! };
	}

	it('in an earn world a locked card has the dim OUTPUT picture, the research icon and the lock', () => {
		// Catches: the research picture in the silhouette layer (the child cannot see WHAT is locked), or a missing layer.
		// A recipe whose output block is not the icon of its research, so the two layers can be told apart by the block.
		const recipe = EARN_RECIPES.find((r) => {
			const l = craftCards([r], {}, HAND, new Set())[0].locked;
			return l !== undefined && l.picture.kind === 'block' && l.silhouette.kind === 'block' && l.picture.id !== l.silhouette.id;
		})!;
		const view = craftCards([recipe], {}, HAND, new Set())[0].locked!;
		const outId = (view.silhouette as { id: number }).id;
		const researchId = (view.picture as { id: number }).id;
		const h = rig([...RECIPES, ...earn.recipes]);
		h.inv.setState(earnState());
		h.inv.setCraftTab(recipe.tab);
		const c = h.card(recipe.id);
		expect(c.has('locked')).toBe(true);
		const sil = c.find((e) => e.has('craft-silhouette'));
		const icon = c.find((e) => e.has('craft-research-icon'));
		expect(sil.length).toBe(1);
		expect(icon.length).toBe(1);
		expect(sil[0].style.backgroundPosition).toBe(bg(outId, 40));
		expect(icon[0].style.backgroundPosition).toBe(bg(researchId, 24));
		expect(c.find((e) => e.has('craft-lock')).length).toBe(1);
	});

	it('a world that is not an earn world keeps the old locked card: one picture, no silhouette, no research icon (Review Focus 1)', () => {
		const h = rig(ALL, CRAFT_TAB_DEFS);
		h.inv.setState(earnState([], { probe_ingredient: 8, dirt: 4 }, true));
		h.inv.setCraftTab('probe:defence');
		const c = h.card('probe_shooter');
		expect(c.has('locked')).toBe(true);
		expect(c.find((e) => e.has('craft-silhouette'))).toEqual([]);
		expect(c.find((e) => e.has('craft-research-icon'))).toEqual([]);
		expect(c.find((e) => e.has('craft-pic')).length).toBe(1);
	});

	it('a cost row draws one icon per accepted block, up to 3, and never only the first', () => {
		const recipe = EARN_RECIPES.find((r) => r.needs.some((n) => n.anyOf.length > 1) && (r.requires?.length ?? 0) > 0)!;
		const h = rig([...RECIPES, ...earn.recipes]);
		h.inv.setState(earnState(recipe.requires ?? []));
		h.inv.setCraftTab(recipe.tab);
		const rows = h.card(recipe.id).find((e) => e.has('craft-ing'));
		expect(rows.length).toBe(recipe.needs.length);
		recipe.needs.forEach((n, i) => {
			const want = chipPictures(n.anyOf).length;
			expect(rows[i].find((e) => e.has('craft-ing-icon')).length, `${recipe.id} need ${i}`).toBe(want);
		});
		expect(recipe.needs.some((n) => chipPictures(n.anyOf).length >= 2)).toBe(true);
	});

	it('a world that is not an earn world draws one icon per cost row, as it always did (a core pickaxe has an any-of need)', () => {
		// Catches: the 3-icon chip drawn in every world (the pickaxe cards of every old world would change).
		const pick = RECIPES.find((r) => r.id === 'wood_pickaxe' || r.needs.some((n) => n.anyOf.length > 1))!;
		const h = rig(RECIPES, CRAFT_TAB_DEFS);
		h.inv.setState(earnState([], {}, true));
		h.inv.setCraftTab(pick.tab);
		const rows = h.card(pick.id).find((e) => e.has('craft-ing'));
		expect(rows.length).toBeGreaterThan(0);
		for (const r of rows) expect(r.find((e) => e.has('craft-ing-icon')).length).toBe(1);
		expect(pick.needs.some((n) => chipPictures(n.anyOf).length >= 2)).toBe(true);
	});
});

describe('Inventory: Make 1 and Make max (spec §4.2, Review Focus 1 and 4)', () => {
	const earn = earnCraftSet('earn');
	const planks = EARN_RECIPES.find((r) => r.id === 'e_oak_planks')!;
	const STONE = { owned: [0, 1, 2], equipped: 2 };
	const WOOD = { owned: [0, 1], equipped: 1 };
	function open(mustMine: boolean | 'earn', tools: { owned: number[]; equipped: number }, logs: number) {
		const h = build([...RECIPES, ...earn.recipes], worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		h.inv.setState({ inv: { oak_log: logs }, tools, mustMine, research: new Set<string>() });
		h.inv.setTab('craft');
		h.inv.setCraftTab('earn:start'); // the planks recipe is known at the start: it sits on the Start tab
		const buttons = () => h.card(planks.id)!.find((e) => e.tag === 'button');
		return { h, buttons, max: () => buttons().filter((b) => b.has('craft-max')), one: () => buttons().filter((b) => !b.has('craft-max')) };
	}

	it('an earn world with the stone pickaxe: Make 1 sends qty 1, Make max sends the maximum, and the label is the blocks he gets', () => {
		// Catches: a button that sends no quantity, one that sends the card count (4) instead of the craft count, a label with the craft count.
		const t = open('earn', STONE, 7);
		const got: Array<[string, number]> = [];
		t.h.inv.onCraft = (id, qty) => { got.push([id, qty]); return true; };
		expect(t.max().length).toBe(1);
		expect(t.max()[0].find((e) => e.textContent.startsWith('×')).map((e) => e.textContent)).toEqual(['×28']);
		t.one()[0].fire('click');
		t.max()[0].fire('click');
		expect(got).toEqual([[planks.id, 1], [planks.id, 7]]);
	});
	it('the quantity is capped at 16 in the click and in the label', () => {
		const t = open('earn', STONE, 500);
		const got: number[] = [];
		t.h.inv.onCraft = (_id, qty) => { got.push(qty); return true; };
		t.max()[0].fire('click');
		expect(got).toEqual([16]);
		expect(t.max()[0].find((e) => e.textContent.startsWith('×')).map((e) => e.textContent)).toEqual(['×64']);
	});
	it('no Make max button when only 1 can be made', () => {
		expect(open('earn', STONE, 1).max()).toEqual([]);
	});
	it('no Make max button before he owns the stone pickaxe (Review Focus 4: the 16 start logs)', () => {
		// Catches: Make max in the first hour (all start logs would turn into planks before the pickaxes).
		const t = open('earn', WOOD, 7);
		expect(t.one().length).toBe(1);
		expect(t.max()).toEqual([]);
	});
	it('no Make max button in a world that is not an earn world (Review Focus 1)', () => {
		const t = open(true, STONE, 7);
		expect(t.one().length).toBe(1);
		expect(t.max()).toEqual([]);
	});
	it('the old button still sends 1', () => {
		const t = open(true, STONE, 7);
		const got: number[] = [];
		t.h.inv.onCraft = (_id, qty) => { got.push(qty); return true; };
		t.one()[0].fire('click');
		expect(got).toEqual([1]);
	});
});

describe('Inventory: dots at session start (spec §4.2, Review Focus 1)', () => {
	const earn = earnCraftSet('earn');
	const EARN_ALL = [...RECIPES, ...earn.recipes];
	const needsOf = (r: Recipe): Record<string, number> => Object.fromEntries(r.needs.map((n) => [n.anyOf[0], n.count]));
	const lastRecipe = EARN_RECIPES.find((r) => r.id === 'e_glass')!; // earn:start, the tab he used last
	const card = EARN_RESEARCH_RECIPES.find((r) => r.id === 'wood_bark')!; // a research card, earn:wood
	const later = EARN_RESEARCH_RECIPES.find((r) => r.id === 'garden_grow')!; // a research card on earn:garden, ready only in the later step (its parent wood_strip is learned)
	const research = ['wood_strip'];
	const inv = { ...needsOf(lastRecipe), ...needsOf(card) };
	const earnState = (extra: Record<string, number> = {}) => ({ inv: { ...inv, ...extra }, tools: HAND, mustMine: 'earn' as const, research: new Set(research) });
	const dotted = (h: ReturnType<typeof build>) => h.tabButtons().filter((b) => b.has('dot')).map((b) => b.dataset.craftTab).sort();
	/** What he sees when he opens I and Craft on a tab with nothing ready: the buttons repaint on render. */
	const seen = (h: ReturnType<typeof build>) => {
		h.inv.setCraftTab('boom'); // while the screen is closed, so the tab he left does not count as viewed
		h.inv.open();
		h.inv.setTab('craft');
		return dotted(h);
	};
	const fresh = () => {
		const h = build(EARN_ALL, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		h.inv.setCraftTab(lastRecipe.tab); // the tab he used last (craftTab is what the session remembers)
		return h;
	};
	// Three research cards cost nothing (wood_strip, stone_cut, work_tools): they are ready in any bag, on the tabs earn:wood, earn:stone and earn:work.
	const CARD_TABS = ['earn:stone', 'earn:wood', 'earn:work'];

	it('the fixture: what is ready, and where', () => {
		const ready = readyRecipeIds(EARN_ALL, inv, HAND, new Set(research));
		for (const r of [lastRecipe, card]) expect(ready.has(r.id), r.id).toBe(true);
		expect(ready.has(later.id)).toBe(false);
		expect(ready.has('wood_pickaxe')).toBe(true); // a ready recipe on a tab that is neither the last used nor a card tab
		const cardTabs = [...ready].map((id) => EARN_ALL.find((r) => r.id === id)!).filter((r) => r.output.kind === 'research').map((r) => r.tab);
		expect([...new Set(cardTabs)].sort()).toEqual(CARD_TABS);
	});
	it('the first setState of an earn world dots the last used tab and the tabs with a ready research card, no other', () => {
		// Catches: no seed (the pickaxes tab would dot), a seed without the research cards, a seed in the constructor (it sees an empty state).
		const h = fresh();
		h.inv.setState(earnState());
		expect(dotted(h)).toEqual(['earn:start', ...CARD_TABS]); // painted at once, while the screen is closed
		expect(seen(h)).toEqual(['earn:start', ...CARD_TABS]); // and still so when he opens it
		expect(seen(h)).not.toContain('pickaxes');
	});
	it('a later setState that makes one more recipe ready dots its tab', () => {
		const h = fresh();
		h.inv.setState(earnState());
		h.inv.setState(earnState(needsOf(later)));
		expect(seen(h)).toEqual(['earn:garden', 'earn:start', ...CARD_TABS]);
	});
	it('setPacks after the first setState keeps the seeded dots (the real load order: syncHotbar, then refreshPacks)', () => {
		// Catches: setPacks wiping the seed (every ready tab would dot until the next count change).
		const h = fresh();
		h.inv.setState(earnState());
		h.inv.setPacks(BLOCKS, EARN_ALL, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		expect(dotted(h)).toEqual(['earn:start', ...CARD_TABS]);
	});
	it('a world that is not an earn world dots every ready tab at the first setState, as before', () => {
		// Catches: the seed running for every world (Review Focus 1).
		const h = build(EARN_ALL, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		h.inv.setCraftTab(lastRecipe.tab);
		h.inv.setState({ ...earnState(), mustMine: true });
		expect(seen(h)).toEqual(['earn:start', ...CARD_TABS, 'pickaxes']);
	});
});

describe('Inventory: the Research tab (earn plan 3, Task 3)', () => {
	const earn = earnCraftSet('earn');
	const ALL_EARN = [...RECIPES, ...earn.recipes];
	const earnState = (research: string[] = [], inv: Record<string, number> = {}) => ({ inv, tools: HAND, mustMine: 'earn' as const, research: new Set(research) });
	function rig() {
		const container = new FakeEl('div');
		const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, ALL_EARN, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		const root = container.children[0];
		const tabButtons = () => root.find((e) => e.has('inventory-tab'));
		return {
			inv, root,
			/** The tab buttons that are drawn (the others are display:none). */
			shown: () => tabButtons().filter((b) => b.style.display !== 'none').map((b) => b.dataset.tab),
			button: (tab: string) => tabButtons().find((b) => b.dataset.tab === tab)!,
			/** The panels that are drawn. */
			panels: () => root.find((e) => e.has('inventory-panel') && !e.has('hidden')),
			rtCards: () => root.find((e) => e.has('rt-card')),
			rtCard: (id: string) => root.find((e) => e.has('rt-card')).find((c) => c.dataset.card === id),
			pin: () => root.find((e) => e.has('rt-pin'))[0],
			learn: () => root.find((e) => e.has('rt-learn'))[0],
		};
	}

	it('by default the tab strip has two buttons, Blocks and Craft: no Research, no Quests (Review Focus 4)', () => {
		// Catches: the Research tab in a world that is not an earn world.
		const h = rig();
		expect(h.shown()).toEqual(['blocks', 'craft']);
	});

	it('enableTabs shows the Research button, then the Quests button, in that order', () => {
		const h = rig();
		h.inv.enableTabs({ research: true });
		expect(h.shown()).toEqual(['blocks', 'craft', 'research']);
		h.inv.enableTabs({ research: true, quests: true });
		expect(h.shown()).toEqual(['blocks', 'craft', 'research', 'quests']);
		h.inv.enableTabs({});
		expect(h.shown()).toEqual(['blocks', 'craft']);
	});

	it('setTab(research) while the tab is off leaves Blocks active, and the Research panel never draws', () => {
		const h = rig();
		h.inv.setTab('research');
		expect(h.inv.activeTab).toBe('blocks');
		expect(h.button('blocks').has('active')).toBe(true);
		expect(h.button('research').has('active')).toBe(false);
		expect(h.panels().some((p) => p.find((e) => e.has('rt-root')).length > 0)).toBe(false);
		h.inv.setTab('quests');
		expect(h.inv.activeTab).toBe('blocks');
	});

	it('turning the tab off while it is on screen falls back to Blocks', () => {
		const h = rig();
		h.inv.enableTabs({ research: true });
		h.inv.setTab('research');
		expect(h.inv.activeTab).toBe('research');
		h.inv.enableTabs({});
		expect(h.inv.activeTab).toBe('blocks');
	});

	it('the Research tab shows only the tree panel, and the tree has cards', () => {
		const h = rig();
		h.inv.enableTabs({ research: true });
		h.inv.setState(earnState());
		h.inv.open();
		h.inv.setTab('research');
		expect(h.inv.activeTab).toBe('research');
		expect(h.button('research').has('active')).toBe(true);
		const panels = h.panels();
		expect(panels.length).toBe(1);
		expect(panels[0].find((e) => e.has('rt-root')).length).toBe(1);
		expect(panels[0].has('craft-panel')).toBe(true); // a flex column, or the tree's flex layout does not work
		expect(h.rtCards().length).toBeGreaterThan(0);
		h.inv.setTab('craft');
		expect(h.panels().some((p) => p.find((e) => e.has('rt-root')).length > 0)).toBe(false);
	});

	it('the name line is drawn on Blocks and Craft only: on Research it would be an empty band above the strip', () => {
		const h = rig();
		const nameLine = () => h.root.find((e) => e.has('inventory-name'))[0];
		h.inv.enableTabs({ research: true, quests: true });
		expect(nameLine().style.display).toBe('');
		h.inv.setTab('craft');
		expect(nameLine().style.display).toBe('');
		h.inv.setTab('research');
		expect(nameLine().style.display).toBe('none');
		h.inv.setTab('quests');
		expect(nameLine().style.display).toBe('none');
		h.inv.setTab('blocks');
		expect(nameLine().style.display).toBe('');
	});

	it('pointAt(research) shows the tab and selects the card, in its own branch', () => {
		const h = rig();
		h.inv.enableTabs({ research: true });
		h.inv.setState(earnState());
		h.inv.open();
		h.inv.pointAt({ tab: 'research', id: 'stone_polish' });
		expect(h.inv.activeTab).toBe('research');
		expect(h.rtCard('stone_polish')?.has('selected')).toBe(true);
		expect(h.rtCard('wood_bark')).toBeUndefined(); // the stone branch is shown, not the wood branch
	});

	it('pointAt(research) while the tab is off does nothing', () => {
		const h = rig();
		h.inv.pointAt({ tab: 'research', id: 'stone_polish' });
		expect(h.inv.activeTab).toBe('blocks');
		// Nothing leaked into the tree: when the tab is turned on later, no card is selected and the default branch shows.
		h.inv.enableTabs({ research: true });
		h.inv.setState(earnState());
		h.inv.open();
		h.inv.setTab('research');
		expect(h.rtCards().some((c) => c.has('selected'))).toBe(false);
	});

	it('pointAt(craft) switches to the tab of that recipe and frames its card', () => {
		const recipe = EARN_RECIPES[EARN_RECIPES.length - 1];
		const h = rig();
		h.inv.setState(earnState());
		h.inv.open();
		h.inv.enableTabs({ research: true });
		h.inv.setTab('research');
		h.inv.pointAt({ tab: 'craft', id: recipe.id });
		expect(h.inv.activeTab).toBe('craft');
		expect(h.inv.activeCraftTab).toBe(recipe.tab);
		const card = h.root.find((e) => e.has('craft-card')).find((c) => c.dataset.recipe === recipe.id)!;
		expect(card.has('highlight')).toBe(true);
	});

	it('pointAt(craft) with an id no recipe has does nothing', () => {
		const h = rig();
		h.inv.setState(earnState());
		h.inv.open();
		const before = h.inv.activeCraftTab;
		h.inv.pointAt({ tab: 'craft', id: 'no_such_recipe' });
		expect(h.inv.activeTab).toBe('blocks');
		expect(h.inv.activeCraftTab).toBe(before);
	});

	it('a Pin tap on the tree calls onPinCard with the card id (F)', () => {
		const h = rig();
		const pinned: string[] = [];
		h.inv.onPinCard = (id) => pinned.push(id);
		h.inv.enableTabs({ research: true });
		h.inv.setState(earnState());
		h.inv.open();
		h.inv.pointAt({ tab: 'research', id: 'stone_polish' });
		h.pin().fire('click');
		expect(pinned).toEqual(['stone_polish']);
	});

	it('a Learn tap on the tree calls onLearn with the recipe id, and the tree draws what onLearn changed', () => {
		const h = rig();
		const learned: string[] = [];
		const research = new Set<string>();
		h.inv.onLearn = (id) => {
			learned.push(id);
			research.add(id);
			h.inv.setState({ ...earnState(), research });
			return true;
		};
		h.inv.enableTabs({ research: true });
		h.inv.setState(earnState());
		h.inv.open();
		h.inv.pointAt({ tab: 'research', id: 'stone_cut' }); // a free root card: ready from the start
		expect(h.learn().disabled).toBe(false);
		h.learn().fire('click');
		expect(learned).toEqual(['stone_cut']);
		expect(h.rtCard('stone_cut')?.has('learned')).toBe(true);
	});

	it('a closed I screen and a closed Research tab draw no tree (setVisible), and open draws it again', () => {
		// Catches: a tree that re-renders 58 cards on every hotbar sync while the screen is shut or another tab is on screen.
		const h = rig();
		const polishCost = { crafting_table: 1, granite: 6, diorite: 6, andesite: 6 };
		h.inv.enableTabs({ research: true });
		h.inv.setState(earnState());
		h.inv.open();
		h.inv.pointAt({ tab: 'research', id: 'stone_cut' }); // the stone branch
		expect(h.rtCard('stone_cut')?.has('ready')).toBe(true);
		h.inv.close();
		h.inv.setState(earnState(['stone_cut']));
		expect(h.rtCard('stone_cut')?.has('ready')).toBe(true); // stale: nothing was drawn while shut
		h.inv.open();
		expect(h.rtCard('stone_cut')?.has('learned')).toBe(true);
		h.inv.setTab('craft');
		h.inv.setState(earnState(['stone_cut'], polishCost));
		expect(h.rtCard('stone_polish')?.has('ready')).toBe(false); // stale: the Craft tab is on screen
		h.inv.setTab('research');
		expect(h.rtCard('stone_polish')?.has('ready')).toBe(true);
	});

	it('the Research tab keeps the branch he chose when it opens again (show() with no argument)', () => {
		const h = rig();
		h.inv.enableTabs({ research: true });
		h.inv.setState(earnState());
		h.inv.open();
		h.inv.pointAt({ tab: 'research', id: 'stone_polish' });
		h.inv.setTab('craft');
		h.inv.setTab('research');
		expect(h.rtCard('stone_polish')).toBeDefined();
	});

	it('the tab buttons pass the kid-string lint', () => {
		const h = rig();
		h.inv.enableTabs({ research: true, quests: true });
		for (const t of ['blocks', 'craft', 'research', 'quests']) expect(lintKidString(h.button(t).textContent)).toEqual([]);
	});
});

describe('Inventory: the Quests tab (earn plan 4, Task 5)', () => {
	const earn = earnCraftSet('earn');
	const ALL_EARN = [...RECIPES, ...earn.recipes];
	const R1 = new Set<'R1'>(['R1']);
	function rig() {
		const container = new FakeEl('div');
		const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, ALL_EARN, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		const root = container.children[0];
		return {
			inv, root,
			shown: () => root.find((e) => e.has('inventory-tab')).filter((b) => b.style.display !== 'none').map((b) => b.dataset.tab),
			panels: () => root.find((e) => e.has('inventory-panel') && !e.has('hidden')),
			board: () => root.find((e) => e.id === 'quest-board'),
		};
	}

	it('enableTabs({ quests: true }) shows the Quests tab; setTab(quests) shows the board panel and nothing else', () => {
		// Catches: a Quests tab that opens an empty panel, a board that draws on another tab.
		const h = rig();
		h.inv.enableTabs({ research: true, quests: true });
		expect(h.shown()).toEqual(['blocks', 'craft', 'research', 'quests']);
		h.inv.setQuests(boardView(new Set(['ob_dig']), R1, null));
		h.inv.open();
		h.inv.setTab('quests');
		expect(h.inv.activeTab).toBe('quests');
		const panels = h.panels();
		expect(panels).toHaveLength(1);
		expect(panels[0].find((e) => e.id === 'quest-board')).toHaveLength(1);
		expect(panels[0].has('craft-panel')).toBe(true); // a flex column, so the board scrolls inside the card
		expect(panels[0].find((e) => e.has('qb-step'))).toHaveLength(9);
		h.inv.setTab('craft');
		expect(h.panels().some((p) => p.find((e) => e.id === 'quest-board').length > 0)).toBe(false);
	});

	it('a world with the Quests tab off never shows the board', () => {
		// Catches: the board in a world that is not an earn world.
		const h = rig();
		h.inv.enableTabs({ research: true });
		expect(h.shown()).toEqual(['blocks', 'craft', 'research']);
		h.inv.setTab('quests');
		expect(h.inv.activeTab).toBe('blocks');
		expect(h.panels().some((p) => p.find((e) => e.id === 'quest-board').length > 0)).toBe(false);
	});

	it('a Pin tap on the board reaches onPinQuest', () => {
		const h = rig();
		h.inv.enableTabs({ quests: true });
		const pins: string[] = [];
		h.inv.onPinQuest = (p) => pins.push(p);
		h.inv.setQuests(boardView(new Set(['ob_dig']), R1, null));
		h.inv.setTab('quests');
		h.board()[0].find((e) => e.has('qb-pin'))[0].fire('click');
		expect(pins).toEqual(['quest:ob_planks']);
	});
});

describe('Inventory: the Stickers and Block Book tabs (earn plan 6, Task 5)', () => {
	const earn = earnCraftSet('earn');
	const ALL_EARN = [...RECIPES, ...earn.recipes];
	const earnState = (inv: Record<string, number> = {}) => ({ inv, tools: HAND, mustMine: 'earn' as const, research: new Set<string>() });
	function rig() {
		const container = new FakeEl('div');
		const inv = new Inventory(container as unknown as HTMLElement, atlas, BLOCKS, ALL_EARN, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		const root = container.children[0];
		return {
			inv, root,
			shown: () => root.find((e) => e.has('inventory-tab')).filter((b) => b.style.display !== 'none').map((b) => b.dataset.tab),
			button: (tab: string) => root.find((e) => e.has('inventory-tab')).find((b) => b.dataset.tab === tab)!,
			panels: () => root.find((e) => e.has('inventory-panel') && !e.has('hidden')),
			count: (cls: string) => root.find((e) => e.has(cls))[0]?.textContent,
		};
	}

	it('by default the strip has no Stickers and no Book tab (Review Focus 7: a world that is not an R2 world)', () => {
		// Catches: the two tabs in every world.
		const h = rig();
		expect(h.shown()).toEqual(['blocks', 'craft']);
		h.inv.enableTabs({ research: true, quests: true });
		expect(h.shown()).toEqual(['blocks', 'craft', 'research', 'quests']);
	});
	it('enableTabs({ stickers, book }) shows the two buttons after Quests, in that order', () => {
		const h = rig();
		h.inv.enableTabs({ research: true, quests: true, stickers: true, book: true });
		expect(h.shown()).toEqual(['blocks', 'craft', 'research', 'quests', 'stickers', 'book']);
		expect(h.button('stickers').textContent).toBe('Stickers');
		expect(h.button('book').textContent).toBe('Book');
		h.inv.enableTabs({ research: true, quests: true, stickers: true });
		expect(h.shown()).toEqual(['blocks', 'craft', 'research', 'quests', 'stickers']);
		h.inv.enableTabs({});
		expect(h.shown()).toEqual(['blocks', 'craft']);
	});
	it('setTab(stickers) or setTab(book) while the tab is off leaves Blocks active and draws nothing', () => {
		const h = rig();
		h.inv.enableTabs({ research: true, quests: true });
		h.inv.open();
		h.inv.setTab('stickers');
		expect(h.inv.activeTab).toBe('blocks');
		h.inv.setTab('book');
		expect(h.inv.activeTab).toBe('blocks');
		expect(h.root.find((e) => e.has('ss-card'))).toHaveLength(0);
		expect(h.root.find((e) => e.has('bk-tile'))).toHaveLength(0);
	});
	it('turning a tab off while it is on screen falls back to Blocks', () => {
		const h = rig();
		h.inv.enableTabs({ stickers: true, book: true });
		h.inv.setTab('book');
		expect(h.inv.activeTab).toBe('book');
		h.inv.enableTabs({ stickers: true });
		expect(h.inv.activeTab).toBe('blocks');
		h.inv.setTab('stickers');
		h.inv.enableTabs({});
		expect(h.inv.activeTab).toBe('blocks');
	});
	it('the Stickers tab shows only the sticker panel, 58 cards and the count "n / 58"; the earned list moves the count while it is open', () => {
		// Catches: a Stickers tab that opens an empty panel, a count that does not follow setStickers.
		const h = rig();
		h.inv.enableTabs({ stickers: true, book: true });
		h.inv.setState(earnState());
		h.inv.setStickers(['pick_1', 'mined_1']);
		h.inv.open();
		h.inv.setTab('stickers');
		expect(h.inv.activeTab).toBe('stickers');
		const panels = h.panels();
		expect(panels).toHaveLength(1);
		expect(panels[0].find((e) => e.id === 'sticker-screen')).toHaveLength(1);
		expect(panels[0].has('craft-panel')).toBe(true); // a flex column, so the screen scrolls inside the card
		expect(panels[0].find((e) => e.has('ss-card'))).toHaveLength(58);
		expect(h.count('ss-count')).toBe('2 / 58');
		h.inv.setStickers(['pick_1', 'mined_1', 'crafted_1']);
		expect(h.count('ss-count')).toBe('3 / 58');
		h.inv.setTab('craft');
		expect(h.panels().some((p) => p.find((e) => e.id === 'sticker-screen').length > 0)).toBe(false);
	});
	it('the Book tab shows only the book panel, 376 tiles and "n / 376"; a block he holds moves the count while it is open', () => {
		const h = rig();
		h.inv.enableTabs({ stickers: true, book: true });
		h.inv.setState(earnState({ stone: 0, dirt: 3 }));
		h.inv.open();
		h.inv.setTab('book');
		const panels = h.panels();
		expect(panels).toHaveLength(1);
		expect(panels[0].find((e) => e.id === 'block-book')).toHaveLength(1);
		expect(panels[0].has('craft-panel')).toBe(true);
		expect(panels[0].find((e) => e.has('bk-tile'))).toHaveLength(376);
		expect(h.count('bk-count')).toBe('2 / 376');
		h.inv.setState(earnState({ stone: 0, dirt: 3, glass: 1 }));
		expect(h.count('bk-count')).toBe('3 / 376');
	});
	it('the tabs draw only while they are on screen (the I screen is closed, or another tab is up: no work)', () => {
		// Catches: a 376-tile rebuild on every inventory change.
		const h = rig();
		h.inv.enableTabs({ stickers: true, book: true });
		h.inv.setState(earnState({ stone: 1 }));
		h.inv.setStickers(['pick_1']);
		expect(h.root.find((e) => e.has('ss-card'))).toHaveLength(0);
		expect(h.root.find((e) => e.has('bk-tile'))).toHaveLength(0);
		h.inv.open();
		expect(h.root.find((e) => e.has('bk-tile'))).toHaveLength(0); // Blocks is up
	});
	it('a tab that is not Stickers or Book keeps the name line off for the two new tabs', () => {
		const h = rig();
		h.inv.enableTabs({ stickers: true, book: true });
		h.inv.open();
		const name = h.root.find((e) => e.has('inventory-name'))[0];
		h.inv.setTab('stickers');
		expect(name.style.display).toBe('none');
		h.inv.setTab('book');
		expect(name.style.display).toBe('none');
		h.inv.setTab('blocks');
		expect(name.style.display).toBe('');
	});
});

