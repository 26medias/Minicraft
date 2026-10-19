import type { VoxelHit } from '../engine/input/raycast';
import { facingFromYaw, variantId } from '../mods/variants';
import type { BuildTool } from './build-tool';
import type { GameLoop } from './loop';
import type { Player } from './player';
import { onPlacedMany, placeAllowance, type CountMode } from './inventory';
import type { PlaceResult } from './place';
import { bumpPlaced } from './stats';

/**
 * Right click while a placing shape is chosen (the T key). Like tryPlace, but for the grid of the shape: the cells it can fill are written as
 * one batch, and one count is spent for each cell written. With fewer blocks than cells it fills the nearest cells and stops; 'no-count'
 * only when he holds none. 'blocked' when no cell can be filled (this includes a shape that a foreign kingdom refuses whole: the ghost
 * shows nothing there). Mutates `player.inventory` on success only.
 */
export function tryPlaceShape(args: { loop: GameLoop; player: Player; tool: BuildTool; hit: VoxelHit; mustMine: CountMode; lampColor: string; yaw: number }): PlaceResult & { placed: number } {
	const { loop, player, tool, hit, mustMine, lampColor, yaw } = args;
	const held = player.hotbar[player.selected];
	if (!tool.canShape(held)) return { ok: false, reason: 'blocked', placed: 0 };
	const id = variantId(held, facingFromYaw(yaw), false);
	const limit = placeAllowance(player.inventory, id, mustMine);
	if (limit <= 0) return { ok: false, reason: 'no-count', placed: 0 };
	const { cells, anchor } = tool.cells(hit, yaw);
	const placed = loop.placeShape(cells, anchor, id, lampColor, limit);
	if (placed.length === 0) {
		// A shape that a foreign kingdom refuses whole is told like a single place there: the "nope" sound.
		const foreign = loop.kingdomRefuses(anchor.x, anchor.y, anchor.z, id);
		return { ok: false, reason: foreign ? 'kingdom' : 'blocked', placed: 0 };
	}
	player.inventory = onPlacedMany(player.inventory, id, mustMine, placed.length);
	// R2 counter (earn plan 6): one for each cell written. Only a world with stats counts.
	if (player.stats !== undefined) player.stats = bumpPlaced(player.stats, placed.length);
	return { ok: true, placed: placed.length };
}
