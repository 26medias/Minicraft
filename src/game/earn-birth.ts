import { AIR, BLOCK_BY_NAME, HOTBAR_SIZE, type BlockId } from '../data/blocks.data';
import type { Inventory } from '../data/crafting.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { EARN_BIRTH_KIT } from '../data/earn/quests.earn.data';
import type { EarnMark } from '../persistence/adapter';
import type { Player } from './player';

/** The start bar of a NEW earn world: the five blocks he can mine at once, then four empty slots (spec §4.1). */
export const START_BAR_NAMES: readonly string[] = Object.freeze(['grass_block', 'dirt', 'stone', 'sand', 'oak_log']);

export type BirthState = { inventory: Inventory; research: string[]; hotbar: BlockId[]; selected: number; earn: EarnMark };

/** The birth state of a new earn world. Fresh objects on each call. */
export function birthState(): BirthState {
	const hotbar: BlockId[] = Array<BlockId>(HOTBAR_SIZE).fill(AIR);
	START_BAR_NAMES.forEach((n, i) => { hotbar[i] = BLOCK_BY_NAME[n].id; });
	return { inventory: { ...EARN_BIRTH_KIT }, research: [...EARN_ROOT_IDS], hotbar, selected: 0, earn: { v: 1 } };
}

/**
 * Does this `earn` value mark a world? Only a record with a `v`: `{}` is not a mark (the API keeps an empty record that a client sent), so a save with
 * `earn: {}` gets the birth or the gift like a save with none (engine review). `null` and other types are not marks.
 */
export function isEarnMarked(earn: unknown): boolean {
	return typeof earn === 'object' && earn !== null && (earn as EarnMark).v !== undefined;
}

/** Is this a NEW earn world? Solo: no save and no multiplayer. Multiplayer: his extras have no hotbar, no inventory and no earn. */
export function isNewEarnWorld(a: { mp: boolean; hasSave: boolean; extras?: { hotbar?: unknown; inventory?: unknown; earn?: unknown } }): boolean {
	if (!a.mp) return !a.hasSave;
	const e = a.extras;
	return e === undefined || (e.hotbar === undefined && e.inventory === undefined && !isEarnMarked(e.earn));
}

/** Writes the birth state onto a player (inventory, research, hotbar, selected, earn). Never called for a world that already has an `earn` mark. */
export function applyBirth(player: Pick<Player, 'inventory' | 'research' | 'hotbar' | 'selected' | 'earn'>): void {
	const b = birthState();
	// Merge: a name that already has a key (the treasure block of a multiplayer join) keeps its count.
	player.inventory = { ...b.inventory, ...player.inventory };
	player.research = new Set(b.research);
	player.hotbar = b.hotbar;
	player.selected = b.selected;
	player.earn = b.earn;
}
