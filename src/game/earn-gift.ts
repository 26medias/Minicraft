import { AIR, BLOCKS } from '../data/blocks.data';
import { WORLDGEN_BLOCKS, type Inventory } from '../data/crafting.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { CORE_ID_LIMIT, earnCounted } from '../data/earn/rule';
import { isItemOnly, itemNameOf } from '../mods/variants';
import { isEarnMarked } from './earn-birth';
import type { Player } from './player';

/** The most of one block the one-time gift gives (spec §5). */
export const GIFT_MAX = 16;

/**
 * Which ids a scan counts, built once. An id is counted when it is a core id (below CORE_ID_LIMIT: a pack block follows the
 * pack rules), the earn rule counts its name (so not air, water, lava, bedrock, the treasure block, a retired row, a variant row),
 * it is not item-only, and worldgen never writes it (terrain was not placed by anyone). Ids above the catalog stay 0.
 */
const PLACED: Uint8Array = (() => {
	const terrain: ReadonlySet<string> = new Set(WORLDGEN_BLOCKS);
	const t = new Uint8Array(CORE_ID_LIMIT);
	for (const b of BLOCKS) {
		if (!b || b.id >= CORE_ID_LIMIT || b.id === AIR || isItemOnly(b.id)) continue;
		if (terrain.has(b.name) || !earnCounted(b.name)) continue;
		t[b.id] = 1;
	}
	return t;
})();

/** Counts of every block in saved chunks that worldgen never writes (and that is not water, lava, bedrock or air): each was placed by someone. Names from the catalog; ids from 1100 and item-only blocks are skipped. */
export function scanPlacedBlocks(chunks: Iterable<{ blocks: Uint16Array }>): Map<string, number> {
	const perId = new Uint32Array(CORE_ID_LIMIT);
	for (const { blocks } of chunks) {
		for (let i = 0; i < blocks.length; i++) {
			const v = blocks[i];
			if (v < CORE_ID_LIMIT && PLACED[v] === 1) perId[v]++;
		}
	}
	const out = new Map<string, number>();
	for (let v = 0; v < CORE_ID_LIMIT; v++) {
		if (perId[v] > 0) out.set(BLOCKS[v].name, perId[v]);
	}
	return out;
}

const hasKey = (inv: Inventory, name: string): boolean => Object.prototype.hasOwnProperty.call(inv, name);

/**
 * The gift: for each name with NO key in `inv`: min(GIFT_MAX, found) from the scan, and GIFT_MAX for each name in `hotbarNames`.
 * Never touches a name that has a key (even at 0). Never `treasure_block` (the earn rule does not count it). Returns a NEW inventory.
 */
export function giftFor(inv: Inventory, found: ReadonlyMap<string, number>, hotbarNames: readonly string[]): Inventory {
	const out: Inventory = { ...inv };
	for (const [name, n] of found) {
		if (hasKey(inv, name) || !earnCounted(name) || n <= 0) continue;
		out[name] = Math.min(GIFT_MAX, n);
	}
	// The hotbar rule wins over a small count in the scan.
	for (const name of hotbarNames) {
		if (hasKey(inv, name) || !earnCounted(name)) continue;
		out[name] = GIFT_MAX;
	}
	return out;
}

/**
 * Runs the gift on a player once: no-op when `player.earn` is a mark (a record with a `v`; `{}` is not one). Gives the free roots, sets `earn = { v: 1 }`. `found` is null in
 * multiplayer (no scan): only the hotbar blocks are given (the inventory blocks already have keys). Returns true when it ran.
 */
export function applyGift(player: Pick<Player, 'inventory' | 'research' | 'hotbar' | 'earn'>, found: ReadonlyMap<string, number> | null): boolean {
	if (isEarnMarked(player.earn)) return false;
	const hotbarNames = player.hotbar.filter((b) => b !== AIR).map((b) => itemNameOf(b)).filter((n) => n !== '');
	player.inventory = giftFor(player.inventory, found ?? new Map<string, number>(), hotbarNames);
	player.research = new Set([...player.research, ...EARN_ROOT_IDS]);
	player.earn = { v: 1 };
	return true;
}
