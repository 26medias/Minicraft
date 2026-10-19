import { AIR, type BlockId } from '../data/blocks.data';
import { STARTING_COUNT } from '../data/crafting.data';
import type { World } from '../engine/world/world';
import type { VoxelHit } from '../engine/input/raycast';
import type { GameLoop } from './loop';
import type { Player } from './player';
import { autoHotbar, canPlace, onPlaced, onRemoved, onReplaced, type CountMode } from './inventory';
import { placeCell } from './actions';
import { facingFromYaw, isItemOnly, variantId } from '../mods/variants';

/** 'kingdom' (kingdoms spec §6.2.1): the target is in a foreign kingdom, or a treasure block cannot go there. */
export type PlaceResult = { ok: boolean; reason?: 'no-count' | 'blocked' | 'kingdom' };

/**
 * Right click (spec §2), extracted from main.ts: the selected hotbar block → count refusal → world
 * write → count update. `shift` replaces the aimed block instead of building on its face, and is
 * refused exactly when a plain place would be. Mutates `player.inventory` only on success.
 * 'blocked': empty slot, occupied target, player in the way, or an unreplaceable block. 'kingdom': see PlaceResult;
 * checked here, before any write, so nothing is spent.
 * `yaw` (mod system spec §4) is the camera's: the bar holds a pack row's base item, and the block written is the variant that
 * faces away from the player (a plain place and a shift-replace alike). Without a yaw the base id (north) is written. An
 * `itemOnly` block is refused ('blocked'). The count is spent on the base name (inventory.ts reads every id through its item).
 */
export function tryPlace(args: { loop: GameLoop; world: World; player: Player; hit: VoxelHit; shift: boolean; mustMine: CountMode; lampColor: string; yaw?: number }): PlaceResult {
	const { loop, world, player, hit, shift, mustMine, lampColor, yaw = 0 } = args;
	const held = player.hotbar[player.selected];
	if (held === undefined || held === AIR) return { ok: false, reason: 'blocked' };
	if (isItemOnly(held)) return { ok: false, reason: 'blocked' };
	if (!canPlace(player.inventory, held, mustMine)) return { ok: false, reason: 'no-count' };
	const id = variantId(held, facingFromYaw(yaw), false);
	const [tx, ty, tz] = shift ? [hit.x, hit.y, hit.z] : placeCell(hit);
	if (loop.kingdomRefuses(tx, ty, tz, id)) return { ok: false, reason: 'kingdom' };
	if (shift) {
		const oldId = world.getBlock(hit.x, hit.y, hit.z);
		if (!loop.replaceBlock(hit, id, lampColor)) return { ok: false, reason: 'blocked' };
		player.inventory = onReplaced(player.inventory, id, oldId, mustMine);
		return { ok: true };
	}
	if (!loop.placeBlock(hit, id, lampColor)) return { ok: false, reason: 'blocked' };
	player.inventory = onPlaced(player.inventory, id, mustMine);
	return { ok: true };
}

/**
 * Blocks the player's actions removed (single mine, area mine, TNT): +1 each, then the must-mine
 * auto-hotbar. Mutates `player.inventory` and, when a slot changes, `player.hotbar`. Returns true
 * when the hotbar changed (the caller refreshes the HUD). The caller marks the save dirty.
 */
export function applyRemoved(
	player: { inventory: Player['inventory']; hotbar: BlockId[]; selected: number },
	blockIds: BlockId[],
	mustMine: CountMode,
	start: number = STARTING_COUNT,
): boolean {
	const { inv, rose } = onRemoved(player.inventory, blockIds, start);
	player.inventory = inv;
	const bar = autoHotbar(player.hotbar, player.selected, inv, rose, mustMine, start);
	if (!bar) return false;
	player.hotbar = bar;
	return true;
}
