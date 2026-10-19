import { AIR, BLOCK_BY_NAME, type BlockId } from '../data/blocks.data';
import { STARTING_COUNT, type Inventory, type PlayerTools } from '../data/crafting.data';
import type { Recipe } from '../data/recipes.data';
import { canCraft, craft } from './crafting';
import { researchLabel } from './research';
import { itemNameOf } from '../mods/variants';
import { countOf, needsCount, type CountMode } from './inventory';
import type { EarnStats } from '../persistence/adapter';
import { bumpCrafted } from './stats';

/**
 * Where a crafted block goes (spec §9): the slot already holding it, else the first empty slot, else the
 * first other slot whose block needs a count and is at 0 (a greyed slot), else the selected slot. In a
 * must-mine world the bar starts full of greyed blocks, so without the third step every craft would
 * replace the block in his hand (gate-2 playtest; parent's decision).
 * In an earn world (spec §4.1) the last step is dropped: the result is -1, the count stays in the inventory (the Blocks tab lists it) and
 * the block in his hand stays. `keepSelectedFallback` brings the last step back (the treasure block must reach the bar).
 */
export function craftedBlockSlot(
	hotbar: BlockId[],
	selected: number,
	id: BlockId,
	inv: Inventory,
	mustMine: CountMode,
	keepSelectedFallback: boolean = mustMine !== 'earn',
): number {
	const holding = hotbar.indexOf(id);
	if (holding >= 0) return holding;
	const empty = hotbar.indexOf(AIR);
	if (empty >= 0) return empty;
	const greyed = hotbar.findIndex((b, i) => i !== selected && needsCount(b, mustMine) && countOf(inv, itemNameOf(b)) === 0);
	if (greyed >= 0) return greyed;
	return keepSelectedFallback ? selected : -1;
}

/** The toast when a crafted block has no slot on the bar (earn worlds): the count is in the bag. */
export const BAG_TOAST = 'Made it! Find it in Blocks.';

export type CraftOutcome =
	| { ok: false }
	| { ok: true; kind: 'pickaxe'; tier: number }
	| { ok: true; kind: 'block'; slot: number } // slot is -1 when the block is in the bag and not on the bar (earn worlds)
	| { ok: true; kind: 'research'; id: string; label: string };

/**
 * The Craft button (spec §9), headless. Re-checks canCraft, then takes the ingredients and adds
 * the output. A pickaxe is owned and equipped (spec §5). A block goes to the hotbar by the §9 rule
 * through craftedBlockSlot, never through the must-mine auto-hotbar (spec §3: crafting does not
 * trigger it). Mutates `player`; calls `markDirty` once on success, never on a refusal.
 * A research (mod system spec §5) adds its id to `player.research` and spends the ingredients; it never touches the bar. The
 * outcome carries the label for the "You learned …!" toast. A recipe with `requires` is refused until that research is owned.
 * `qty` (spec §4.2, default 1) crafts a block recipe that many times at once; a quantity above the maximum is refused.
 * R2: a block recipe bumps `player.stats` (crafted += qty * count, the name into `made`) when the player has stats.
 */
export function applyCraft(
	player: { inventory: Inventory; tools: PlayerTools; hotbar: BlockId[]; selected: number; research?: Set<string>; stats?: EarnStats },
	recipe: Recipe,
	mustMine: CountMode,
	markDirty: () => void,
	qty: number = 1,
): CraftOutcome {
	const owned = player.research ?? new Set<string>();
	if (!canCraft(recipe, player.inventory, player.tools, STARTING_COUNT, owned)) return { ok: false };
	const out = craft(recipe, player.inventory, player.tools, STARTING_COUNT, owned, qty);
	if (out.inv === player.inventory) return { ok: false }; // a quantity above the maximum crafts nothing
	player.inventory = out.inv;
	let result: CraftOutcome;
	if (recipe.output.kind === 'research') {
		player.research = new Set(out.research);
		result = { ok: true, kind: 'research', id: recipe.output.id, label: researchLabel(recipe.output.id) };
	} else if (recipe.output.kind === 'pickaxe') {
		player.tools = { owned: out.tools.owned, equipped: recipe.output.tier };
		result = { ok: true, kind: 'pickaxe', tier: recipe.output.tier };
	} else {
		player.tools = out.tools;
		const id = BLOCK_BY_NAME[recipe.output.name].id;
		const slot = craftedBlockSlot(player.hotbar, player.selected, id, player.inventory, mustMine);
		if (slot >= 0) player.hotbar = player.hotbar.map((b, i) => (i === slot ? id : b));
		result = { ok: true, kind: 'block', slot };
		// R2 counter (earn plan 6): the blocks made, and the name goes into `made`. A research card and a pickaxe count nothing. `craft()` floors the
		// quantity and makes 1 for a bad one, so the same rule is used here. Only a world with stats counts.
		if (player.stats !== undefined) player.stats = bumpCrafted(player.stats, recipe.output.name, Number.isFinite(qty) ? Math.max(1, Math.floor(qty)) : 1, recipe.output.count);
	}
	markDirty();
	return result;
}

/**
 * The Mod API's `give` (mod system spec §7.2), headless. The count goes into the inventory. With `onBar` the block also goes on the FIRST
 * EMPTY hotbar slot (nothing when it is already on the bar); a full bar is left alone, so a held or occupied slot is never replaced.
 * (A crafted block uses craftedBlockSlot, which may take a greyed slot or the selected one: a mod give does not.) False for an unknown item.
 */
export function applyModGive(player: { inventory: Inventory; hotbar: BlockId[] }, itemName: string, count: number, onBar: boolean): boolean {
	const id = BLOCK_BY_NAME[itemName]?.id;
	if (id === undefined) return false;
	player.inventory = { ...player.inventory, [itemName]: countOf(player.inventory, itemName) + count };
	if (onBar && !player.hotbar.includes(id)) {
		const slot = player.hotbar.indexOf(AIR);
		if (slot >= 0) player.hotbar = player.hotbar.map((b, i) => (i === slot ? id : b));
	}
	return true;
}
