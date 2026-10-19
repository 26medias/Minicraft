import type { Inventory, PlayerTools } from '../data/crafting.data';
import { EARN_ACHIEVEMENT_ROWS } from '../data/earn/achievements.earn.data';
import { EARN_RESEARCH_ROWS } from '../data/earn/research.earn.data';
import { earnCountedNames } from '../data/earn/rule';
import type { EarnAchievementRow, EarnResearchRow, EarnRule } from '../data/earn/types';
import type { EarnStats } from '../persistence/adapter';

/**
 * The sticker engine (earn-every-block spec §4.4, plan 6, Task 3). Pure: no DOM. A sticker is latched: once earned it stays, so a stale list can
 * never shrink `stickers` (`mergeStickers` is a union). Rewards are cosmetic: a sticker never gives a block, a count or a card.
 * Used only in an R2 world; the caller (main.ts) never runs it in another world.
 */

export type ProgressState = { inv: Inventory; research: ReadonlySet<string>; tools: PlayerTools; stats?: EarnStats };

/** The sticker rows and the research rows, for the callers that must not read the data files. */
export const STICKERS: readonly EarnAchievementRow[] = EARN_ACHIEVEMENT_ROWS;
export const STICKER_RESEARCH: readonly EarnResearchRow[] = EARN_RESEARCH_ROWS;

const EARN_NAMES: ReadonlySet<string> = new Set(earnCountedNames());
const hasKey = (inv: Inventory, name: string): boolean => Object.prototype.hasOwnProperty.call(inv, name);

/** The facts that every rule of one evaluation reads, computed once. */
type Facts = { paid: readonly EarnResearchRow[]; learnedPaid: number; variety: number };

function factsOf(research: readonly EarnResearchRow[], state: ProgressState): Facts {
	// A paid card has a cost. The three free roots are learned at birth and never count; the four Wide Placing cards and the siege research are
	// not rows of the earn tree, so they never count either.
	const paid = research.filter((r) => r.needs.length > 0);
	const learnedPaid = paid.filter((r) => state.research.has(r.id)).length;
	// The names he has held: a key exists once he held the block, even when its count is back at 0. Only earn names count (not water or lava).
	let variety = 0;
	for (const name of Object.keys(state.inv)) if (EARN_NAMES.has(name)) variety++;
	return { paid, learnedPaid, variety };
}

function ruleMet(rule: EarnRule, state: ProgressState, f: Facts): boolean {
	switch (rule.kind) {
		case 'pickaxe':
			return state.tools.owned.some((t) => t >= rule.tier);
		case 'branch': {
			const cards = f.paid.filter((r) => r.branch === rule.branch);
			return cards.length > 0 && cards.every((r) => state.research.has(r.id));
		}
		case 'scholar':
			return rule.n === 'all' ? f.paid.length > 0 && f.learnedPaid === f.paid.length : f.learnedPaid >= rule.n;
		case 'collect':
			return rule.blocks.length > 0 && rule.blocks.every((entry) => (Array.isArray(entry) ? entry.some((n) => hasKey(state.inv, n)) : hasKey(state.inv, entry)));
		case 'variety':
			return f.variety >= rule.n;
		case 'counter': {
			const v = state.stats?.[rule.stat];
			return typeof v === 'number' && v >= rule.n;
		}
		case 'made':
			return Array.isArray(state.stats?.made) && state.stats.made.includes(rule.block);
		default: {
			const never: never = rule;
			throw new Error(`unknown sticker rule: ${JSON.stringify(never)}`);
		}
	}
}

/** The sticker ids newly earned in this state, in data order. `earned` is not changed. */
export function evaluateStickers(rows: readonly EarnAchievementRow[], research: readonly EarnResearchRow[], state: ProgressState, earned: ReadonlySet<string>): string[] {
	const facts = factsOf(research, state);
	const fresh: string[] = [];
	for (const row of rows) if (!earned.has(row.id) && ruleMet(row.rule, state, facts)) fresh.push(row.id);
	return fresh;
}

/** The union: a stale list can never shrink `stickers`. Unknown ids are kept. */
export function mergeStickers(existing: readonly string[] | undefined, fresh: readonly string[]): string[] {
	return [...new Set([...(existing ?? []), ...fresh])];
}

/** What the sticker step reads and writes on the player. */
export type StickerPlayer = { inventory: Inventory; research: ReadonlySet<string>; tools: PlayerTools; stats: EarnStats | undefined; stickers: string[] | undefined };

/**
 * The sticker step of main.ts as a pure function with a memory. The function it returns evaluates the stickers for a player, merges the new ids
 * into `player.stickers` and returns them. It runs the evaluation only when the inventory, the research, the tools, the stats or the stickers
 * object is not the one it saw last time (every change in the game replaces these objects; the research set is also compared by size).
 * A step with nothing new does not touch `player.stickers` (no new save key).
 */
export function createStickerStep(rows: readonly EarnAchievementRow[] = STICKERS, research: readonly EarnResearchRow[] = STICKER_RESEARCH): (player: StickerPlayer) => string[] {
	let inv: Inventory | undefined;
	let res: ReadonlySet<string> | undefined;
	let resSize = -1;
	let tools: PlayerTools | undefined;
	let stats: EarnStats | undefined;
	let stickers: string[] | undefined;
	let seen = false;
	return (player) => {
		if (seen && player.inventory === inv && player.research === res && player.research.size === resSize && player.tools === tools && player.stats === stats && player.stickers === stickers) return [];
		const fresh = evaluateStickers(rows, research, { inv: player.inventory, research: player.research, tools: player.tools, stats: player.stats }, new Set(player.stickers ?? []));
		if (fresh.length > 0) player.stickers = mergeStickers(player.stickers, fresh);
		seen = true;
		inv = player.inventory;
		res = player.research;
		resSize = player.research.size;
		tools = player.tools;
		stats = player.stats;
		stickers = player.stickers;
		return fresh;
	};
}
