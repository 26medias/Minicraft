import { applyBirth, isEarnMarked, isNewEarnWorld } from './earn-birth';
import { applyGift } from './earn-gift';
import type { Player } from './player';
import { QUESTS, mergeDone, settle, type Release } from './quests';
import { emptyStats } from './stats';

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

/** What to do at world load. 'birth': a NEW earn world. 'gift': an old earn world with no mark. 'none': not an earn world, or already marked (`earn` is the player's `earn` field; `{}` is no mark: it needs a `v`). */
export function earnLoadAction(l: EarnLoad, earn: unknown): 'birth' | 'gift' | 'none' {
	if (!l.earnOn) return 'none';
	if (isNewEarnWorld({ mp: l.mp, hasSave: l.hasSave, extras: l.mpExtrasShape })) return 'birth';
	return isEarnMarked(earn) ? 'none' : 'gift';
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

const RELEASES_R1: ReadonlySet<Release> = new Set<Release>(['R1']);
const RELEASES_R12: ReadonlySet<Release> = new Set<Release>(['R1', 'R2']);

/** The quest releases that are on: R1 alone, or R1 and R2 (the quests that need the counters) in an R2 world. The same set each time. */
export function QUEST_RELEASES(r2On: boolean): ReadonlySet<Release> {
	return r2On ? RELEASES_R12 : RELEASES_R1;
}

/**
 * The counters of an R2 world (earn plan 6): gives the player empty stats when R2 is on and he has none. Stats that exist are never replaced.
 * With R2 off it does nothing, so a world that is not an R2 world never gets a `stats` key.
 */
export function ensureStats(player: Pick<Player, 'stats'>, r2On: boolean): void {
	if (r2On && player.stats === undefined) player.stats = emptyStats();
}
