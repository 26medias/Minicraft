import { AIR, BLOCK_BY_NAME, BLOCKS, type BlockDef, type BlockId } from '../data/blocks.data';
import { PICKAXES, type Inventory, type PlayerTools } from '../data/crafting.data';
import { RECIPES, type CraftTabDef, type Recipe } from '../data/recipes.data';
import { pickaxeIconName } from '../data/atlas-derive';
import { BUILD_TAB } from '../data/research.data';
import { countOf, isCraftedOnly, needsCount, needsCountName, type CountMode } from '../game/inventory';
import { craftState, haveOf, maxCraftQty, missingResearch } from '../game/crafting';
import { researchDef, researchLabel, researchTabOf } from '../game/research';
import { normalizeCode } from '../game/cheats';
import { ACTIVE_PACKS, packOf, packTabs } from '../mods/registry';
import type { PackDef } from '../mods/types';
import { isItemOnly, itemNameOf } from '../mods/variants';
import { EARN_NEVER_GENERATED } from '../data/earn/rule';
import { firstAccepted } from './block-info';
import { EARN_RESEARCH_ROWS } from '../data/earn/research.earn.data';
import { EARN_START_TAB } from '../data/earn/branches.data';
import { EARN_RECIPES } from '../data/earn/earn';
import { EARN_RECIPE_ROWS } from '../data/earn/recipes.earn.data';

/**
 * Where `Inventory.pointAt` sends him: the Craft card of a recipe (its tab, framed), the Research card of the tree, or a Craft tab as it is (`craft-tab`,
 * for a step with no recipe: the Start tab).
 */
export type PointTarget = { tab: 'craft' | 'research' | 'craft-tab'; id: string };

export type InventoryTab = 'blocks' | 'craft' | 'research' | 'quests' | 'stickers' | 'book';

/**
 * Which of the extra tabs of the I screen are on (an earn world turns Research and Quests on; an R2 world also turns Stickers and Book on; every
 * other world has Blocks and Craft only). A flag that is missing is off.
 */
export type ExtraTabs = { research: boolean; quests: boolean; stickers?: boolean; book?: boolean };

/** The tab the I screen can show: an extra tab that is off resolves to Blocks. Blocks and Craft are always on. */
export function resolveInventoryTab(tab: InventoryTab, enabled: ExtraTabs): InventoryTab {
	if (tab === 'research' && !enabled.research) return 'blocks';
	if (tab === 'quests' && !enabled.quests) return 'blocks';
	if (tab === 'stickers' && enabled.stickers !== true) return 'blocks';
	if (tab === 'book' && enabled.book !== true) return 'blocks';
	return tab;
}

/** Blocks-tab search: does a block's label contain the query? Case-insensitive, anywhere in the name; blank matches all. */
export function matchesSearch(label: string, query: string): boolean {
	const q = query.trim().toLowerCase();
	return q === '' || label.toLowerCase().includes(q);
}

/**
 * What a key does while the Blocks-tab search box has focus: Esc clears the text, or closes the I screen when the
 * box is already empty; Enter over a code-shaped query submits it (cheat codes spec §5: `code` Enter/NumpadEnter,
 * or `key` Enter from a virtual keyboard whose code is ''); an IME composition always types; every other key only
 * types, so digits, I, P, Tab and Shift never reach the game.
 */
export function searchKey(code: string, query: string, isComposing = false, key = ''): 'clear' | 'close' | 'submit' | 'type' {
	if (isComposing) return 'type';
	if (code === 'Escape') return query === '' ? 'close' : 'clear';
	if (code === 'Enter' || code === 'NumpadEnter' || key === 'Enter') return normalizeCode(query) === '' ? 'type' : 'submit';
	return 'type';
}

/** The title of a recipe's card: the block label, the research label, or the pickaxe label. */
export function recipeTitle(recipe: Recipe): string {
	const out = recipe.output;
	return out.kind === 'pickaxe' ? PICKAXES[out.tier].label : out.kind === 'research' ? researchLabel(out.id) : BLOCK_BY_NAME[out.name].label;
}

/**
 * The Craft search box (an earn world only): the recipes whose card TITLE has the query in it, from the whole list (every tab), in the order of the list.
 * It matches the title only (not the ingredients, not the lines), with `matchesSearch`. A blank query matches every recipe: the screen shows the tab then and does not call this.
 */
export function searchCraftCards(recipes: readonly Recipe[], query: string): Recipe[] {
	return recipes.filter((r) => matchesSearch(recipeTitle(r), query));
}

/** What a picture shows: a block's north face, or a named atlas tile (pickaxe icons). */
export type Picture = { kind: 'block'; id: BlockId } | { kind: 'icon'; name: string };

export type IngredientView = {
	picture: Picture;
	label: string;
	/** The block name the info bubble talks about: the first accepted block, a never-written one last (`firstAccepted`). */
	name: string;
	/** Every accepted block's label, for the tooltip ("Iron Ore or Deepslate Iron Ore"). */
	title: string;
	have: number;
	need: number;
	/** 0..1, width of the fill bar. */
	fill: number;
	short: boolean;
	/** Up to 3 accepted blocks for the chip (never-generated names last); `picture` stays the first name of the need. */
	pictures: Picture[];
};

export type CraftCardView = {
	recipeId: string;
	/** Stable selector for tests and the smoke run: 'pickaxe:4', 'block:big_tnt'. */
	outputKey: string;
	title: string;
	picture: Picture;
	/** "×2" when a recipe makes more than one; null otherwise. */
	countLabel: string | null;
	/** The blocks one craft makes (1 for a pickaxe or a research). */
	outputCount: number;
	/** How many times it can be crafted now (0 unless `ready`; 1 for a pickaxe or a research; at most 16: `MAX_QTY`). */
	maxQty: number;
	ingredients: IngredientView[];
	/**
	 * ready: button enabled; short: button disabled; owned: a check mark instead of the button, and no ingredient rows;
	 * locked (mod system spec §5): a research it needs is not owned yet: a lock and `locked`, no ingredient rows, no button.
	 */
	state: 'ready' | 'short' | 'owned' | 'locked';
	/**
	 * Only on a locked card: the FIRST unmet research, its picture, and the Craft tab it sits on ('' when no compiled pack has it).
	 * `silhouette` is the OUTPUT picture: an earn world paints it dim, so the child sees WHAT is locked.
	 */
	locked?: { researchId: string; picture: Picture; tab: string; silhouette: Picture };
};

const NO_RESEARCH: ReadonlySet<string> = new Set();

/** A research's picture: its iconBlock, else the first block of its pack, else nothing (a blank tile). */
function researchPicture(id: string): Picture {
	const found = researchDef(id);
	if (!found) return { kind: 'block', id: AIR };
	const name = found.def.iconBlock ?? found.pack?.blocks[0]?.name;
	const block = name === undefined ? undefined : BLOCK_BY_NAME[name];
	return { kind: 'block', id: block?.id ?? AIR };
}

/** The pictures of a cost chip: up to 3 of the accepted blocks. A name worldgen never writes goes last (the sort is stable). A name with no block is skipped. */
export function chipPictures(anyOf: readonly string[]): Picture[] {
	const sorted = [...anyOf].sort((a, b) => Number(EARN_NEVER_GENERATED.includes(a)) - Number(EARN_NEVER_GENERATED.includes(b)));
	const pictures: Picture[] = [];
	for (const name of sorted) {
		const block = BLOCK_BY_NAME[name];
		if (block !== undefined) pictures.push({ kind: 'block', id: block.id });
		if (pictures.length === 3) break;
	}
	return pictures;
}

export function badgeText(n: number): string {
	return n > 999 ? '999+' : String(n);
}

function outputPicture(recipe: Recipe): Picture {
	const out = recipe.output;
	if (out.kind === 'pickaxe') return { kind: 'icon', name: pickaxeIconName(out.tier) };
	if (out.kind === 'research') return researchPicture(out.id);
	return { kind: 'block', id: BLOCK_BY_NAME[out.name].id };
}

/** The have / need chips of a recipe, one per ingredient, whatever its state. `craftCards` hides them on an owned or a locked card; the research tree shows them on a selected card. */
export function ingredientViews(recipe: Recipe, inv: Inventory): IngredientView[] {
	return recipe.needs.map((n): IngredientView => {
		const have = haveOf(n, inv);
		const first = BLOCK_BY_NAME[n.anyOf[0]];
		return {
			picture: { kind: 'block', id: first.id },
			label: first.label,
			name: firstAccepted(n.anyOf),
			title: n.anyOf.map((name) => BLOCK_BY_NAME[name]?.label ?? name).join(' or '),
			have,
			need: n.count,
			fill: Math.min(1, have / n.count),
			short: have < n.count,
			pictures: chipPictures(n.anyOf),
		};
	});
}

/**
 * One card per recipe, in recipe order (core: 7 pickaxes then 3 TNT; packs: their recipes and research). `research` is the
 * player's set: a recipe whose `requires` are not all owned is `locked`. A learned research and an owned pickaxe show only a check.
 */
export function craftCards(recipes: readonly Recipe[], inv: Inventory, tools: PlayerTools, research: ReadonlySet<string> = NO_RESEARCH): CraftCardView[] {
	return recipes.map((recipe) => {
		const ingredients = ingredientViews(recipe, inv);
		const out = recipe.output;
		const state = craftState(recipe, inv, tools, research);
		const card: CraftCardView = {
			recipeId: recipe.id,
			outputKey: out.kind === 'pickaxe' ? `pickaxe:${out.tier}` : out.kind === 'research' ? `research:${out.id}` : `block:${out.name}`,
			title: recipeTitle(recipe),
			picture: outputPicture(recipe),
			countLabel: out.kind === 'block' && out.count > 1 ? `×${out.count}` : null,
			outputCount: out.kind === 'block' ? out.count : 1,
			maxQty: state === 'ready' ? maxCraftQty(recipe, inv, tools, research) : 0,
			// An owned card shows only its check mark, a locked one only its lock: red "0 / 8" bars under either read as "not done" (gate 2 playtest).
			ingredients: state === 'owned' || state === 'locked' ? [] : ingredients,
			state,
		};
		if (state === 'locked') {
			const researchId = missingResearch(recipe, research)[0];
			const found = researchDef(researchId);
			card.locked = { researchId, picture: researchPicture(researchId), tab: found ? researchTabOf(found) : '', silhouette: outputPicture(recipe) };
		}
		return card;
	});
}

const EARN_PARENTS: ReadonlyMap<string, readonly string[]> = new Map(EARN_RESEARCH_ROWS.map((r) => [r.id, r.requires]));

/**
 * An earn world only (the caller decides): the Craft grid does not draw a wall of padlocks (playtest: the Colors tab had 104 cards, 103 locked).
 * Every card that is not locked stays. A locked card stays when the research card it waits for (`locked.researchId`, the first one he has not
 * learned) can be learned NOW, because every parent of that card is learned. That is one step ahead: a locked block card behind a card he can
 * learn, or a locked research card whose missing parent he can learn. All other locked cards are hidden and counted.
 * (A locked research card cannot have "all its own parents learned": it is locked because one is missing. So its gate is its first missing parent.)
 * `keepId` is a recipe id that stays whatever its state (the card the tracker points at). A card whose gate is not an earn card stays.
 */
export function collapseLocked(cards: readonly CraftCardView[], research: ReadonlySet<string>, keepId: string | null = null): { shown: CraftCardView[]; hidden: number } {
	const shown: CraftCardView[] = [];
	let hidden = 0;
	for (const c of cards) {
		if (c.state !== 'locked' || c.locked === undefined || c.recipeId === keepId) { shown.push(c); continue; }
		const parents = EARN_PARENTS.get(c.locked.researchId);
		if (parents === undefined || parents.every((p) => research.has(p))) shown.push(c);
		else hidden++;
	}
	return { shown, hidden };
}

/** The core Craft tabs (toys spec §5), in display order. A pack's tabs follow as `<pack>:<id>` (CraftTabDef). */
export const CORE_TAB_DEFS: readonly CraftTabDef[] = Object.freeze([
	{ id: 'pickaxes', title: 'Pickaxes' },
	{ id: 'boom', title: 'Boom', iconBlock: 'tnt' },
	{ id: 'toys', title: 'Toys', iconBlock: 'slime_pad' },
	{ id: BUILD_TAB, title: 'Build', iconBlock: 'bricks' },
]);

/**
 * The tab list of a world: the core tabs, then `extra` (the branch tabs of an earn world), then the tabs of these packs (the packs that are on in the world).
 * The Start tab of an earn world is the one `extra` entry that goes FIRST, before the core tabs.
 */
export function worldCraftTabs(packs: readonly PackDef[], extra: readonly CraftTabDef[] = []): CraftTabDef[] {
	return [...extra.filter((t) => t.id === EARN_START_TAB), ...CORE_TAB_DEFS, ...extra.filter((t) => t.id !== EARN_START_TAB), ...packTabs(packs)];
}

/** How many rows the Craft tab strip needs at this width: as many buttons per row as fit (a button is 56 px, the gap 8 px), at least one per row. */
export function tabRowCount(tabCount: number, availableWidthPx: number, buttonPx = 56, gapPx = 8): number {
	if (tabCount <= 0) return 0;
	const perRow = Math.max(1, Math.floor((availableWidthPx + gapPx) / (buttonPx + gapPx)));
	return Math.ceil(tabCount / perRow);
}

/** Every tab of the COMPILED packs (all on): the default of the Craft screen until a world's switches are known. */
export const CRAFT_TAB_DEFS: readonly CraftTabDef[] = Object.freeze(worldCraftTabs(ACTIVE_PACKS));

export type CraftTabEntry = { tab: string; title: string; picture: Picture };

/** A tab as the screen draws it: the pickaxes tab shows the iron pickaxe, every other tab its iconBlock. */
export function craftTabEntry(def: CraftTabDef): CraftTabEntry {
	const picture: Picture = def.id === 'pickaxes'
		? { kind: 'icon', name: pickaxeIconName(4) }
		: { kind: 'block', id: (def.iconBlock === undefined ? undefined : BLOCK_BY_NAME[def.iconBlock])?.id ?? AIR };
	return { tab: def.id, title: def.title, picture };
}

/** The tabs of CRAFT_TAB_DEFS as entries: the core three, then the compiled packs' tabs. */
export const CRAFT_TABS: readonly CraftTabEntry[] = Object.freeze(CRAFT_TAB_DEFS.map(craftTabEntry));

const CORE_TAB_IDS: ReadonlySet<string> = new Set(CORE_TAB_DEFS.map((t) => t.id));

/** A tab's recipes, in recipe order. */
export function tabRecipes(recipes: readonly Recipe[], tab: string): Recipe[] {
	return recipes.filter((r) => r.tab === tab);
}

/** The tabs to draw: a core tab always, a pack tab only when some recipe sits on it (an empty one is hidden). */
export function visibleCraftTabs(recipes: readonly Recipe[], tabs: readonly CraftTabDef[] = CRAFT_TAB_DEFS): CraftTabDef[] {
	return tabs.filter((t) => CORE_TAB_IDS.has(t.id) || recipes.some((r) => r.tab === t.id));
}

/** The active tab if it is still drawn, else the first drawn one (a pack was switched off while its tab was open). */
export function resolveCraftTab(active: string, visible: readonly CraftTabDef[]): string {
	return visible.some((t) => t.id === active) ? active : (visible[0]?.id ?? active);
}

/** Ids of the recipes whose button would be enabled (craftState 'ready': enough of everything, research owned, not done). */
export function readyRecipeIds(recipes: readonly Recipe[], inv: Inventory, tools: PlayerTools, research: ReadonlySet<string> = NO_RESEARCH): Set<string> {
	return new Set(recipes.filter((r) => craftState(r, inv, tools, research) === 'ready').map((r) => r.id));
}

/**
 * The green-dot memory (toys spec §5). `lastReady`: the recipes craftable at the previous step. `dotted`: the recipes
 * that became craftable since their tab was last viewed and are still craftable.
 */
export type CraftDots = { lastReady: ReadonlySet<string>; dotted: ReadonlySet<string> };

/** Session start: nothing counts as seen, so the first step dots everything already craftable. */
export const NO_DOTS: CraftDots = Object.freeze({ lastReady: new Set<string>(), dotted: new Set<string>() });

/**
 * One step of the dot rule, called on every count change and on every tab view. A recipe that turns craftable is
 * dotted; a dotted recipe that stops being craftable loses it; the tab being viewed (`viewing`, null when the Craft
 * tab is not on screen) clears its recipes last, so nothing that turns craftable under his eyes gets a dot. A locked
 * recipe is never craftable, so the research that opens it is what turns it craftable (mod system spec §5).
 */
export function stepDots(prev: CraftDots, recipes: readonly Recipe[], ready: ReadonlySet<string>, viewing: string | null): CraftDots {
	const dotted = new Set<string>();
	for (const id of prev.dotted) if (ready.has(id)) dotted.add(id);
	for (const id of ready) if (!prev.lastReady.has(id)) dotted.add(id);
	if (viewing !== null) for (const r of tabRecipes(recipes, viewing)) dotted.delete(r.id);
	return { lastReady: new Set(ready), dotted };
}

/**
 * Earn worlds, session start (spec 4.2): the first step would dot every tab that holds a craftable recipe. Seed it instead:
 * `lastReady` is `ready` (nothing is new), and only the recipes of `lastTab` and the research cards carry a dot.
 */
export function initialDots(recipes: readonly Recipe[], ready: ReadonlySet<string>, lastTab: string): CraftDots {
	const dotted = new Set<string>();
	for (const r of recipes) if (ready.has(r.id) && (r.tab === lastTab || r.output.kind === 'research')) dotted.add(r.id);
	return { lastReady: ready, dotted };
}

export type CraftTabView = { tab: string; title: string; picture: Picture; active: boolean; dot: boolean };

/** The icon buttons: which one is active, which ones carry a dot. Only the tabs that are drawn (see visibleCraftTabs). */
export function craftTabViews(recipes: readonly Recipe[], dots: CraftDots, active: string, tabs: readonly CraftTabDef[] = CRAFT_TAB_DEFS): CraftTabView[] {
	return visibleCraftTabs(recipes, tabs).map(craftTabEntry).map((t) => ({
		...t,
		active: t.tab === active,
		dot: tabRecipes(recipes, t.tab).some((r) => dots.dotted.has(r.id)),
	}));
}

export type TileView = { visible: boolean; badge: string | null; dimmed: boolean };

/**
 * A Blocks-tab tile. Crafted-only blocks (Big/Mega TNT) are hidden at 0 in every world;
 * any block shows its count when > 0; in must-mine worlds a counted block at 0 is dimmed
 * but still assignable.
 */
export function blockTileView(def: BlockDef, inv: Inventory, mustMine: CountMode): TileView {
	const item = def.variantOf ?? def.name; // a variant is counted under its row's item
	const n = countOf(inv, item);
	return {
		visible: !(isCraftedOnly(item) && n === 0),
		badge: n > 0 ? badgeText(n) : null,
		dimmed: n === 0 && needsCountName(item, mustMine),
	};
}

/**
 * An earn world, a tap on a block tile of the Blocks tab: a block he does not hold (count 0) that can be made opens its recipe in the Craft tab, or
 * the Research card when the recipe is locked (the first card he has not learned). A block he holds, and a block with no recipe (stone), give null: the tile
 * assigns to the bar as it always did. The recipe is the main one of the earn tree (not a backup row), else an old core recipe that makes the block.
 */
export function blockTileTarget(name: string, inv: Inventory, research: ReadonlySet<string>): PointTarget | null {
	if (countOf(inv, name) > 0) return null;
	const mainId = EARN_RECIPE_ROWS.find((r) => r.out === name && r.alt !== true)?.id;
	const recipe = (mainId === undefined ? undefined : EARN_RECIPES.find((r) => r.id === mainId)) ?? RECIPES.find((r) => r.output.kind === 'block' && r.output.name === name);
	if (recipe === undefined) return null;
	const missing = missingResearch(recipe, research)[0];
	return missing === undefined ? { tab: 'craft', id: recipe.id } : { tab: 'research', id: missing };
}

export type HotbarBadge = { text: string; grey: boolean };

/** A slot shows its count only when its block needs a count to place; greyed at 0. */
export function hotbarBadges(hotbar: BlockId[], inv: Inventory, mustMine: CountMode): Array<HotbarBadge | null> {
	return hotbar.map((id) => {
		if (id === AIR || !BLOCKS[id] || !needsCount(id, mustMine)) return null;
		const n = countOf(inv, itemNameOf(id));
		return { text: badgeText(n), grey: n === 0 };
	});
}

export type PickaxeView = { tier: number; label: string; icon: string; equipped: boolean };

/** Owned pickaxes, ascending; the equipped one flagged. */
export function pickaxeRow(tools: PlayerTools): PickaxeView[] {
	return [...tools.owned].sort((a, b) => a - b).map((tier) => ({
		tier,
		label: PICKAXES[tier]?.label ?? `Tier ${tier}`,
		icon: pickaxeIconName(tier),
		equipped: tier === tools.equipped,
	}));
}

/** The HUD keycap for a key code: 'KeyP' → 'P', 'Digit3' → '3', unbound '' → '' (keycap hidden). */
export function keycapLabel(code: string): string {
	if (code === '') return '';
	const m = /^(?:Key|Digit|Numpad)(.+)$/.exec(code);
	return m ? m[1] : code;
}

const ORE_VARIANT = /^(deepslate|nether)_/;

/**
 * The blocks one Blocks-tab row shows, in display order. Every `*_ore` block is listed in the ORE row,
 * whatever its catalog group (deepslate and nether ores live in other groups because the group sets
 * their hardness), with each deepslate/nether variant right after its plain ore — a kid looking for
 * his diamonds finds all of them in one place. The raw metal blocks follow. BASICS keeps hand order;
 * other rows sort by label.
 * Mod system spec §4: a pack row is listed once, by its base item (no `variantOf` block, no `itemOnly` drop), and a block
 * of a pack that is off in this world is left out. `isPackOn` takes the pack's name; the default is every pack on (S8 passes the world's).
 */
export function inventoryRows(blocks: readonly BlockDef[], group: string, isPackOn: (pack: string) => boolean = () => true): BlockDef[] {
	const listed = (b: BlockDef): boolean => {
		if (b.variantOf !== undefined || isItemOnly(b.id)) return false;
		const pack = packOf(b.id);
		return pack === undefined || isPackOn(pack.name);
	};
	const live = blocks.filter((b) => b && b.id !== AIR && !b.retired && listed(b));
	const isOre = (b: BlockDef) => b.name.endsWith('_ore');
	if (group === 'ore') {
		const key = (b: BlockDef) => b.name.replace(ORE_VARIANT, '');
		const rank = (b: BlockDef) => (b.name.startsWith('deepslate_') ? 1 : b.name.startsWith('nether_') ? 2 : 0);
		const ores = live.filter(isOre).sort((a, b) => key(a).localeCompare(key(b)) || rank(a) - rank(b));
		// The rest of the catalog's ore group (raw copper/gold/iron blocks) follows the ores, by label.
		const rest = live.filter((b) => b.group === 'ore' && !isOre(b)).sort((a, b) => a.label.localeCompare(b.label));
		return [...ores, ...rest];
	}
	const rows = live.filter((b) => b.group === group && !isOre(b));
	// BASICS keeps hand order (grass, dirt, stone…); generated groups sort by label so a
	// regeneration that appends ids does not land new blocks at the end.
	if (group !== 'basics') rows.sort((a, b) => a.label.localeCompare(b.label));
	return rows;
}
