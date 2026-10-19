import { describe, it, expect } from 'vitest';
import { AIR, BLOCK_BY_NAME, BLOCKS, DEFAULT_HOTBAR } from '../data/blocks.data';
import type { Inventory, PlayerTools } from '../data/crafting.data';
import { RECIPES, type Recipe } from '../data/recipes.data';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';
import { ACTIVE_PACKS, packByName, packRecipes } from '../mods/registry';
import {
	badgeText, blockTileView, craftCards, hotbarBadges, keycapLabel, pickaxeRow,
	CRAFT_TABS, CRAFT_TAB_DEFS, CORE_TAB_DEFS, NO_DOTS, craftTabViews, readyRecipeIds, resolveCraftTab, stepDots, tabRecipes, visibleCraftTabs, worldCraftTabs, type CraftDots,
} from './craft-model';

const id = (name: string) => BLOCK_BY_NAME[name].id;
const def = (name: string) => BLOCK_BY_NAME[name];
const HAND: PlayerTools = { owned: [0], equipped: 0 };
const pickaxeRecipe = (tier: number) => RECIPES.find((r) => r.output.kind === 'pickaxe' && r.output.tier === tier)!;
const blockRecipe = (name: string) => RECIPES.find((r) => r.output.kind === 'block' && r.output.name === name)!;
/** Exactly enough of every ingredient, all on the first anyOf name. */
function enough(r: Recipe, minus = 0): Inventory {
	const inv: Inventory = {};
	for (const n of r.needs) inv[n.anyOf[0]] = (inv[n.anyOf[0]] ?? 0) + n.count;
	if (minus) inv[r.needs[0].anyOf[0]] -= minus;
	return inv;
}


// Two packs are compiled in (the test pack and the pending siege): tabs come from the packs by name, in compiled order, never by index.
const PROBE = packByName('probe');
const COMPILED_TABS = ACTIVE_PACKS.flatMap((p) => p.craftTabs.map((t) => ({ id: `${p.name}:${t.id}`, title: t.title, iconBlock: t.iconBlock })));

describe('Blocks tab tiles (spec §3, §9)', () => {
	it('crafted-only blocks are hidden from the Blocks tab at count 0, in every world', () => {
		// Catches no filter at all (Big/Mega TNT pickable for free) and a filter applied only in must-mine worlds.
		for (const mustMine of [false, true]) {
			expect(blockTileView(def('big_tnt'), {}, mustMine).visible).toBe(false);
			expect(blockTileView(def('mega_tnt'), { mega_tnt: 0 }, mustMine).visible).toBe(false);
			expect(blockTileView(def('big_tnt'), { big_tnt: 1 }, mustMine)).toEqual({ visible: true, badge: '1', dimmed: false });
		}
	});

	it('plain TNT and counted blocks stay visible at 0; only must-mine dims counted blocks at 0', () => {
		// Catches hiding every block at 0 (the grid would be empty in a new world) and dimming in unlimited worlds.
		expect(blockTileView(def('tnt'), {}, false)).toEqual({ visible: true, badge: null, dimmed: false });
		expect(blockTileView(def('stone'), {}, false)).toEqual({ visible: true, badge: null, dimmed: false });
		expect(blockTileView(def('stone'), {}, true)).toEqual({ visible: true, badge: null, dimmed: true });
		expect(blockTileView(def('stone'), { stone: 12 }, true)).toEqual({ visible: true, badge: '12', dimmed: false });
		// cobblestone is free in must-mine worlds: never dimmed; shows a count if he has some.
		expect(blockTileView(def('cobblestone'), {}, true)).toEqual({ visible: true, badge: null, dimmed: false });
		expect(blockTileView(def('cobblestone'), { cobblestone: 3 }, true).badge).toBe('3');
	});

	it('badges cap at 999+', () => {
		// Catches a 4-digit count overflowing the 48 px tile.
		expect(badgeText(999)).toBe('999');
		expect(badgeText(1000)).toBe('999+');
	});
});

describe('hotbar badges (spec §3)', () => {
	it('unlimited world: only crafted-only slots carry a badge, even with counts seeded', () => {
		// Catches "badge whenever count > 0": free TNT in an unlimited world must not look limited.
		const bar = [id('tnt'), id('big_tnt'), id('stone'), AIR, ...DEFAULT_HOTBAR.slice(0, 5)];
		const b = hotbarBadges(bar, { tnt: 3, stone: 7 }, false);
		expect(b[0]).toBeNull();
		expect(b[1]).toEqual({ text: '0', grey: true });
		expect(b[2]).toBeNull();
		expect(b[3]).toBeNull();
	});

	it('must-mine world: counted slots show the count, grey at 0; free blocks show nothing', () => {
		// Catches a badge on cobblestone/planks (free) and a grey slot that has a count.
		const bar = [id('stone'), id('dirt'), id('cobblestone'), id('oak_planks'), id('tnt'), AIR, AIR, AIR, AIR];
		const b = hotbarBadges(bar, { stone: 4, dirt: 0 }, true);
		expect(b.slice(0, 5)).toEqual([{ text: '4', grey: false }, { text: '0', grey: true }, null, null, { text: '0', grey: true }]);
	});
});

describe('craft cards (spec §9)', () => {
	it('one card per recipe, in recipe order; the 7 pickaxes are the icon cards', () => {
		// Catches a card list built from PICKAXES alone (no TNT or toy cards) or including the Hand.
		const cards = craftCards(RECIPES, {}, HAND);
		expect(cards.map((c) => c.recipeId)).toEqual(RECIPES.map((r) => r.id));
		expect(cards.filter((c) => c.picture.kind === 'icon').map((c) => c.outputKey)).toEqual([1, 2, 3, 4, 5, 6, 7].map((t) => `pickaxe:${t}`));
		expect(cards.find((c) => c.recipeId === blockRecipe('tnt').id)!.countLabel).toBe('×2');
		expect(cards.find((c) => c.recipeId === blockRecipe('slime_pad').id)!.countLabel).toBe('×2');
	});

	it('have sums every accepted variant; the bar fills to have/need and caps at 1', () => {
		// Catches `have` read from anyOf[0] only (deepslate ore would not count) and an uncapped bar.
		const r = pickaxeRecipe(4);
		const oreNeed = r.needs.find((n) => n.anyOf.length === 2)!;
		const [plain, deep] = oreNeed.anyOf;
		const card = craftCards([r], { [plain]: 5, [deep]: 3 }, HAND)[0];
		const ing = card.ingredients[r.needs.indexOf(oreNeed)];
		expect(ing).toMatchObject({ have: 8, need: oreNeed.count, short: true, label: BLOCK_BY_NAME[plain].label });
		expect(ing.fill).toBeCloseTo(8 / oreNeed.count);
		expect(ing.title).toContain(BLOCK_BY_NAME[deep].label);
		const rich = craftCards([r], { [plain]: 500 }, HAND)[0].ingredients[r.needs.indexOf(oreNeed)];
		expect(rich.fill).toBe(1);
	});

	it('ready with exactly enough; short by one is disabled; an owned pickaxe shows a check mark', () => {
		// Catches an off-by-one (have > need instead of >=) and an owned pickaxe still craftable.
		for (const r of RECIPES) {
			expect(craftCards([r], enough(r), HAND)[0].state).toBe('ready');
			expect(craftCards([r], enough(r, 1), HAND)[0].state).toBe('short');
		}
		const wood = pickaxeRecipe(1);
		expect(craftCards([wood], enough(wood), { owned: [0, 1], equipped: 1 })[0].state).toBe('owned');
	});

	it('an owned pickaxe card has no ingredient rows (catches red "0 / 8" bars under the check mark, which read as unfinished)', () => {
		const wood = pickaxeRecipe(1);
		expect(craftCards([wood], {}, { owned: [0, 1], equipped: 1 })[0].ingredients).toEqual([]);
		expect(craftCards([wood], {}, HAND)[0].ingredients).toHaveLength(1);
	});
});

describe('pickaxe row and keycap', () => {
	it('owned pickaxes ascending, equipped one flagged', () => {
		// Catches save order leaking into the row and a row that frames the highest tier instead of the equipped one.
		const row = pickaxeRow({ owned: [4, 0, 1], equipped: 1 });
		expect(row.map((p) => p.tier)).toEqual([0, 1, 4]);
		expect(row.map((p) => p.equipped)).toEqual([false, true, false]);
		expect(row[2].icon).toBe('pickaxe_4');
	});

	it('keycap shows the bound key; unbound shows nothing', () => {
		// Catches a hard-coded "P" after he rebinds cyclePickaxe, and "undefined" when unbound.
		expect(keycapLabel('KeyP')).toBe('P');
		expect(keycapLabel('KeyO')).toBe('O');
		expect(keycapLabel('Digit0')).toBe('0');
		expect(keycapLabel('')).toBe('');
	});
});

it('every BLOCKS row used as a picture exists (no retired ids on cards)', () => {
	// Catches an ingredient name with no block (a typo in recipes would render an empty icon).
	for (const c of craftCards(RECIPES, {}, HAND)) {
		for (const i of c.ingredients) if (i.picture.kind === 'block') expect(BLOCKS[i.picture.id].retired).toBeUndefined();
	}
});

describe('Craft icon tabs (toys spec §5)', () => {
	const recipeId = (name: string) => blockRecipe(name).id;
	const dotsOf = (d: CraftDots) => Object.fromEntries(craftTabViews(RECIPES, d, 'pickaxes').map((v) => [v.tab, v.dot]));
	const ids = (...names: string[]) => new Set(names.map(recipeId));

	it('the core tabs in order — Pickaxes (iron pickaxe), Boom (TNT), Toys (slime) — each with 10 cards or fewer, then the compiled packs\' tabs', () => {
		// Catches a missing tab, a core tab over the 10 cards that fit 1280×720 without scrolling, a recipe on no tab, and a pack tab ahead of the core ones.
		// (This project has the test pack and the pending siege compiled: their tabs follow the core three. The nopack project pins the bare three.)
		expect(CRAFT_TABS.map((t) => t.tab)).toEqual(['pickaxes', 'boom', 'toys', 'build', ...COMPILED_TABS.map((t) => t.id)]);
		expect(COMPILED_TABS.map((t) => t.id)).toEqual(expect.arrayContaining(['probe:research', 'probe:defence', 'siege:research', 'siege:defence']));
		const core = CRAFT_TABS.slice(0, 4);
		expect(core.map((t) => t.picture)).toEqual([
			{ kind: 'icon', name: 'pickaxe_4' }, { kind: 'block', id: id('tnt') }, { kind: 'block', id: id('slime_pad') }, { kind: 'block', id: id('bricks') },
		]);
		// The Build tab holds research only (CORE_RESEARCH_RECIPES), so RECIPES, the pickaxes and blocks, puts nothing on it.
		const counts = core.map((t) => tabRecipes(RECIPES, t.tab).length);
		expect(counts).toEqual([7, 8, 2, 0]);
		expect(tabRecipes(CORE_RESEARCH_RECIPES, 'build')).toHaveLength(4);
		for (const n of counts) expect(n).toBeLessThanOrEqual(10);
		expect(counts.reduce((a, b) => a + b)).toBe(RECIPES.length);
		expect(tabRecipes(RECIPES, 'toys').map((r) => r.id)).toEqual([recipeId('slime_pad'), recipeId('launch_pad')]);
	});

	it('exactly the given tab is active', () => {
		// Catches the active flag taken from the first tab instead of the remembered one.
		expect(craftTabViews(RECIPES, NO_DOTS, 'toys').map((v) => v.active)).toEqual([false, false, true, false]);
	});

	it('ready ids: exactly-enough counts are ready, an owned pickaxe is not', () => {
		// Catches the dot rule fed by "has any ingredient" (a dot for 1 sand) and an owned pickaxe counted as new.
		const wood = pickaxeRecipe(1);
		expect([...readyRecipeIds(RECIPES, enough(wood), HAND)]).toEqual([wood.id]);
		expect(readyRecipeIds(RECIPES, enough(wood, 1), HAND).size).toBe(0);
		expect(readyRecipeIds(RECIPES, enough(wood), { owned: [0, 1], equipped: 1 }).size).toBe(0);
	});

	it('session start: nothing counts as seen, so every tab with a craftable recipe shows its dot', () => {
		// Catches starting "seen" from what is craftable at load (no dot would ever show for what he already has).
		const d = stepDots(NO_DOTS, RECIPES, ids('tnt', 'slime_pad'), null);
		expect(dotsOf(d)).toEqual({ pickaxes: false, boom: true, toys: true, build: false });
	});

	it('viewing a tab clears its dot, and only its dot', () => {
		// Catches viewing that never clears, and viewing one tab clearing all three.
		const start = stepDots(NO_DOTS, RECIPES, ids('tnt', 'slime_pad'), null);
		expect(dotsOf(stepDots(start, RECIPES, ids('tnt', 'slime_pad'), 'boom'))).toEqual({ pickaxes: false, boom: false, toys: true, build: false });
	});

	it('the dot stays clear while the same recipes stay craftable, and comes back when a new one becomes craftable', () => {
		// Catches "dot = anything craftable in the tab" (Boom green all day), and a dot that never returns once seen.
		let d = stepDots(NO_DOTS, RECIPES, ids('tnt'), 'boom');
		d = stepDots(d, RECIPES, ids('tnt'), null);
		expect(dotsOf(d).boom).toBe(false);
		d = stepDots(d, RECIPES, ids('tnt', 'big_tnt'), null);
		expect(dotsOf(d).boom).toBe(true);
	});

	it('a recipe that stops being craftable and becomes craftable again brings the dot back', () => {
		// Catches a permanent "seen" set: after crafting his TNT and mining more sand, Boom would never dot again.
		let d = stepDots(NO_DOTS, RECIPES, ids('tnt'), 'boom');
		d = stepDots(d, RECIPES, new Set(), null);
		d = stepDots(d, RECIPES, ids('tnt'), null);
		expect(dotsOf(d).boom).toBe(true);
	});

	it('a dot whose recipe is no longer craftable goes away', () => {
		// Catches a stale dot pointing him at a tab where nothing is craftable.
		let d = stepDots(NO_DOTS, RECIPES, ids('slime_pad'), null);
		d = stepDots(d, RECIPES, new Set(), null);
		expect(dotsOf(d).toys).toBe(false);
	});

	it('something that becomes craftable on the tab he is looking at gets no dot', () => {
		// Catches the view clearing applied before the new-ready step (crafting a Slime Pad would dot Toys for the Launch Pad he is looking at).
		let d = stepDots(NO_DOTS, RECIPES, ids('slime_pad'), 'toys');
		d = stepDots(d, RECIPES, ids('slime_pad', 'launch_pad'), 'toys');
		expect(dotsOf(d).toys).toBe(false);
		d = stepDots(d, RECIPES, ids('slime_pad', 'launch_pad'), null);
		expect(dotsOf(d).toys).toBe(false);
	});
});

// ---- Mod system spec §5: research cards, locked cards, pack tabs, the dot rule ----
describe('pack cards: research, locked and block (spec §5)', () => {
	const packs = packRecipes(ACTIVE_PACKS);
	const research = packs.find((r) => r.id === 'probe_research')!;
	const shooter = packs.find((r) => r.id === 'probe_shooter')!;
	const OWNED = new Set(['probe_research']);
	const card = (r: Recipe, inv: Inventory, own = new Set<string>()) => craftCards([r], inv, HAND, own)[0];
	const pic = (name: string) => ({ kind: 'block', id: id(name) });

	it('a research card shows its label and its iconBlock, with ingredient bars; ready when the ingredients are there', () => {
		const short = card(research, { dirt: 3 });
		expect(short).toMatchObject({ recipeId: 'probe_research', outputKey: 'research:probe_research', title: 'Probe Research', countLabel: null, state: 'short' });
		expect(short.picture).toEqual(pic('probe_ingredient'));
		expect(short.ingredients).toHaveLength(1);
		expect(short.ingredients[0]).toMatchObject({ have: 3, need: 4, short: true });
		expect(card(research, { dirt: 4 }).state).toBe('ready');
	});

	it('a learned research is a check mark with no ingredient rows', () => {
		// Catches red "0 / 4" bars under a check mark.
		const done = card(research, {}, OWNED);
		expect(done.state).toBe('owned');
		expect(done.ingredients).toEqual([]);
	});

	it('a gated recipe with its research missing is locked: no bars, the first unmet research\'s picture and tab, whatever the inventory holds', () => {
		// Catches a locked card that still shows bars (a promise it cannot keep) and one that shows the shooter instead of the research that opens it.
		const inv = { probe_ingredient: 8, dirt: 4 };
		const c = card(shooter, inv);
		expect(c.state).toBe('locked');
		expect(c.ingredients).toEqual([]);
		expect(c.locked).toEqual({ researchId: 'probe_research', picture: pic('probe_ingredient'), tab: 'probe:research', silhouette: pic('probe_shooter') });
		expect(c.title).toBe('Probe Shooter'); // kept for the tooltip; the card draws no text
		expect(card(shooter, {}).state).toBe('locked');
	});

	it('once the research is owned the same card is a normal one: bars, short or ready', () => {
		const shortCard = card(shooter, { probe_ingredient: 7, dirt: 4 }, OWNED);
		expect(shortCard.state).toBe('short');
		expect(shortCard.locked).toBeUndefined();
		expect(shortCard.ingredients.map((i) => [i.have, i.need])).toEqual([[7, 8], [4, 4]]);
		const ready = card(shooter, { probe_ingredient: 8, dirt: 4 }, OWNED);
		expect(ready.state).toBe('ready');
		expect(ready.picture).toEqual(pic('probe_shooter'));
		expect(ready.outputKey).toBe('block:probe_shooter');
	});

	it('with two requires the FIRST unmet one is shown; an owned first one moves the lock to the second', () => {
		const two: Recipe = { ...shooter, requires: ['probe_research', 'unknown_pack_research'] };
		expect(card(two, {}).locked?.researchId).toBe('probe_research');
		const second = card(two, {}, OWNED);
		expect(second.state).toBe('locked');
		// A research no compiled pack defines (a pack not in this build): still locked, a blank picture, no tab to jump to.
		expect(second.locked).toEqual({ researchId: 'unknown_pack_research', picture: { kind: 'block', id: AIR }, tab: '', silhouette: pic('probe_shooter') });
	});

	it('core cards are unchanged by research: a core recipe is never locked', () => {
		const wood = pickaxeRecipe(1);
		expect(craftCards([wood], enough(wood), HAND, OWNED)[0].state).toBe('ready');
		expect(craftCards(RECIPES, {}, HAND).every((c) => c.locked === undefined && c.state !== 'locked')).toBe(true);
	});

	it('cards of every pack recipe build with no throw (titles and pictures exist for the block and research outputs)', () => {
		const all = craftCards(packs, {}, HAND);
		expect(all.map((c) => c.recipeId)).toEqual(packs.map((r) => r.id));
		for (const c of all) expect(c.title.length).toBeGreaterThan(0);
	});
});

describe('Craft tabs with packs (spec §5)', () => {
	// The test pack's recipes only: the siege's tabs have no card here, so they must stay hidden (an empty pack tab is hidden).
	const packs = packRecipes([PROBE]);
	const all = [...RECIPES, ...packs];

	it('worldCraftTabs is the four core tabs then each pack\'s tabs as <pack>:<id>; no pack gives the four', () => {
		expect(worldCraftTabs([]).map((t) => t.id)).toEqual(['pickaxes', 'boom', 'toys', 'build']);
		expect(worldCraftTabs([PROBE]).map((t) => t.id)).toEqual(['pickaxes', 'boom', 'toys', 'build', 'probe:research', 'probe:defence']);
		expect(worldCraftTabs([PROBE]).slice(4).map((t) => t.title)).toEqual(['Research', 'Defence']);
		expect(worldCraftTabs(ACTIVE_PACKS).slice(4)).toEqual(COMPILED_TABS);
		expect(CORE_TAB_DEFS.map((t) => t.title)).toEqual(['Pickaxes', 'Boom', 'Toys', 'Build']);
		expect(CRAFT_TAB_DEFS).toEqual(worldCraftTabs(ACTIVE_PACKS));
	});

	it('a pack tab\'s picture is its iconBlock', () => {
		expect(CRAFT_TABS.slice(4).map((t) => t.picture)).toEqual(COMPILED_TABS.map((t) => ({ kind: 'block', id: id(t.iconBlock) })));
		expect(COMPILED_TABS.find((t) => t.id === 'probe:research')!.iconBlock).toBe('probe_ingredient');
		expect(COMPILED_TABS.find((t) => t.id === 'probe:defence')!.iconBlock).toBe('probe_shooter');
	});

	it('an empty pack tab is hidden, a core tab never is', () => {
		// Catches the pack tabs showing in a world whose pack is off (no recipes of it are passed) and a core tab that vanishes with an empty list.
		expect(craftTabViews(RECIPES, NO_DOTS, 'pickaxes').map((v) => v.tab)).toEqual(['pickaxes', 'boom', 'toys', 'build']);
		expect(craftTabViews(all, NO_DOTS, 'pickaxes').map((v) => v.tab)).toEqual(['pickaxes', 'boom', 'toys', 'build', 'probe:research', 'probe:defence']);
		expect(craftTabViews([], NO_DOTS, 'pickaxes').map((v) => v.tab)).toEqual(['pickaxes', 'boom', 'toys', 'build']);
		const onlyResearch = all.filter((r) => r.tab !== 'probe:defence');
		expect(craftTabViews(onlyResearch, NO_DOTS, 'pickaxes').map((v) => v.tab)).toEqual(['pickaxes', 'boom', 'toys', 'build', 'probe:research']);
		expect(visibleCraftTabs(onlyResearch, CRAFT_TAB_DEFS).map((t) => t.id)).toEqual(['pickaxes', 'boom', 'toys', 'build', 'probe:research']);
	});

	it('the active tab is flagged on a pack tab', () => {
		expect(craftTabViews(all, NO_DOTS, 'probe:defence').map((v) => v.active)).toEqual([false, false, false, false, false, true]);
	});

	it('resolveCraftTab keeps a visible tab and falls back to the first one when the active tab is gone', () => {
		const visible = visibleCraftTabs(RECIPES, CRAFT_TAB_DEFS);
		expect(resolveCraftTab('toys', visible)).toBe('toys');
		expect(resolveCraftTab('probe:defence', visible)).toBe('pickaxes');
		expect(resolveCraftTab('probe:defence', visibleCraftTabs(all, CRAFT_TAB_DEFS))).toBe('probe:defence');
		expect(resolveCraftTab('x', [])).toBe('x');
	});
});

describe('the new-available dot rule on pack cards (spec §5)', () => {
	const packs = packRecipes(ACTIVE_PACKS);
	const all = [...RECIPES, ...packs];
	const OWNED = new Set(['probe_research']);
	const dots = (d: CraftDots) => Object.fromEntries(craftTabViews(all, d, 'pickaxes').map((v) => [v.tab, v.dot]));
	const rich: Inventory = { dirt: 10, probe_ingredient: 8 };

	it('a locked recipe is never ready; learning the research makes it ready, and that dots its tab', () => {
		// Catches a ready set that ignores the gate (a dot on a locked card) and a dot that never appears when the research opens a card.
		const before = readyRecipeIds(all, rich, HAND, new Set());
		expect(before.has('probe_shooter')).toBe(false);
		expect(before.has('probe_research')).toBe(true);
		let d = stepDots(NO_DOTS, all, before, 'probe:research'); // he is looking at the Research tab
		expect(dots(d)).toMatchObject({ 'probe:research': false, 'probe:defence': false });
		const after = readyRecipeIds(all, rich, HAND, OWNED);
		expect(after.has('probe_shooter')).toBe(true);
		expect(after.has('probe_research')).toBe(false); // owned
		d = stepDots(d, all, after, 'probe:research');
		expect(dots(d)).toMatchObject({ 'probe:research': false, 'probe:defence': true });
	});

	it('viewing the Defence tab clears its dot, and only its dot', () => {
		let d = stepDots(NO_DOTS, all, readyRecipeIds(all, rich, HAND, OWNED), null);
		expect(dots(d)['probe:defence']).toBe(true);
		d = stepDots(d, all, readyRecipeIds(all, rich, HAND, OWNED), 'probe:defence');
		expect(dots(d)['probe:defence']).toBe(false);
	});

	it('the research card itself dots its tab when its ingredients arrive', () => {
		let d = stepDots(NO_DOTS, all, readyRecipeIds(all, { dirt: 3 }, HAND, new Set()), null);
		expect(dots(d)['probe:research']).toBe(false);
		d = stepDots(d, all, readyRecipeIds(all, { dirt: 4 }, HAND, new Set()), null);
		expect(dots(d)['probe:research']).toBe(true);
	});
});
