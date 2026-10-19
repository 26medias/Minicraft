import { applyBirth, isNewEarnWorld } from './earn-birth';
import { applyGift } from './earn-gift';
import type { Player } from './player';
import { QUESTS, mergeDone, settle, type Release } from './quests';

/**
 * The earn flow of main.ts as pure functions (earn-every-block spec §4.1, §5): what to do when a world loads, and the quest step.
 * Nothing here runs unless `earnOn` is true; main.ts passes `mustMine === 'earn'`.
 */
export type EarnLoad = {
	earnOn: boolean;
	mp: boolean;
	hasSave: boolean;
	/** Multiplayer only: the extras he came back with (new-world detection reads which fields exist). */
	mpExtrasShape?: { hotbar?: unknown; inventory?: unknown; earn?: unknown };
	/** Solo with a save: counts the blocks placed in the saved chunks. null in multiplayer and in a new world. */
	scan: (() => ReadonlyMap<string, number>) | null;
};

/** What to do at world load. 'birth': a NEW earn world. 'gift': an old earn world with no mark. 'none': not an earn world, or already marked (`earn` is the player's `earn` field). */
export function earnLoadAction(l: EarnLoad, earn: unknown): 'birth' | 'gift' | 'none' {
	if (!l.earnOn) return 'none';
	if (isNewEarnWorld({ mp: l.mp, hasSave: l.hasSave, extras: l.mpExtrasShape })) return 'birth';
	return earn === undefined ? 'gift' : 'none';
}

/** Runs the action on the player. Returns what ran. */
export function runEarnLoad(player: Player, l: EarnLoad): 'birth' | 'gift' | 'none' {
	const action = earnLoadAction(l, player.earn);
	if (action === 'birth') applyBirth(player);
	else if (action === 'gift') applyGift(player, l.scan ? l.scan() : null);
	return action;
}

/** The quest step: settles the quests for this player state, merges them into `player.quests`, returns the NEW ids (for toasts and markDirty). */
export function questStep(player: Player, releases: ReadonlySet<Release>): string[] {
	const quests = player.quests ?? { done: [] };
	const fresh = settle(QUESTS, new Set(quests.done ?? []), { inv: player.inventory, research: player.research, tools: player.tools, stats: player.stats }, releases);
	if (fresh.length === 0) return [];
	player.quests = { ...quests, done: mergeDone(quests.done, fresh) };
	return fresh;
}
