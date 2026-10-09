/**
 * How many treasure blocks a player has (kingdoms spec §3.1): one while they own no kingdom in this world, none
 * while they own one. Checked at join (after `resolvePlayerExtras` and the sessionStorage stash override in
 * `main.ts`) and again after every denied treasure op. Pure: the caller writes the count into the inventory and,
 * on a grant, puts the block on the hotbar with `craftedBlockSlot` (`craft-apply.ts`).
 */
import type { Inventory } from '../data/crafting.data';
import { BLOCKS } from '../data/blocks.data';
import { TREASURE_ID } from '../net/kingdom-box';
import type { KingdomStore } from '../net/kingdoms';
import { countOf } from './inventory';

const TREASURE = BLOCKS[TREASURE_ID].name;

/**
 * The §3.1 invariant. Ownership comes from the store (matched by `welcome.youKey`), never from the inventory.
 *
 * @param ownsInFlight true when one of my in-flight cells (sent and not yet echoed or denied, or not sent yet)
 *   holds 1009 locally: that op may still create my kingdom, so it counts as owning (gate 2 U-a).
 * @returns `count`: the treasure count to set (null: leave the inventory alone, as against an old server whose
 *   store is disabled). `granted`: the count went up from 0, so the block also goes on the hotbar. `hint`: the
 *   player holds one and owns no kingdom (the first-time toast; the caller shows it once per session).
 */
export function treasureGrant(inv: Inventory, store: KingdomStore, ownsInFlight: boolean): { count: number | null; granted: boolean; hint: boolean } {
	if (!store.enabled) return { count: null, granted: false, hint: false };
	const owns = ownsInFlight || store.mine() !== null;
	const count = owns ? 0 : 1;
	return { count, granted: count > countOf(inv, TREASURE), hint: count === 1 };
}
