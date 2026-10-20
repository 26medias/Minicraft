import type { Inventory, PlayerTools } from '../data/crafting.data';
import { EARN_OPEN_ORDER, EARN_QUEST_ROWS } from '../data/earn/quests.earn.data';
import type { EarnGoal, EarnQuestRow } from '../data/earn/types';
import type { EarnStats } from '../persistence/adapter';
import { countOf } from './inventory';

/**
 * The quest engine (earn-every-block spec §3, D3, D11). Pure: no DOM, no player. The quest data is read from
 * `quests.earn.data.ts` only here. Quests are suggestions: no timer, no failure, no loss. A done quest stays done.
 */

export type QuestState = { inv: Inventory; research: ReadonlySet<string>; tools: PlayerTools; stats?: EarnStats };
export type Release = 'R1' | 'R2';

/** The quest rows and the order the chains open in, for the callers that must not read the data file. */
export const QUESTS: readonly EarnQuestRow[] = EARN_QUEST_ROWS;
export const QUEST_OPEN_ORDER: readonly string[] = EARN_OPEN_ORDER;

/** The label of a quest id ('' for an id that is not a quest). */
export function questLabel(id: string): string {
	return EARN_QUEST_ROWS.find((q) => q.id === id)?.label ?? '';
}

/** The toast for quests that just completed: the label of one quest, or a count (no "!!" after a label that ends with "!"). */
export function questToastText(ids: readonly string[]): string {
	if (ids.length !== 1) return `${ids.length} quests done!`;
	const label = questLabel(ids[0]);
	return `Quest done: ${label}${label.endsWith('!') ? '' : '!'}`;
}

/** The first-hour group and the group of the long goals. Every other group is a chain. */
const START = 'start';
const GOALS = 'goals';
/** The long goals show after this many other quests are done. */
const GOALS_AFTER = 8;
/** The board shows the next quest of this many chains at most. */
const MAX_CHAINS = 3;

/**
 * How much of a `have` goal he has: the summed count of its names, or 1 when `n` is 1 and an inventory key of one of its names exists
 * (he held it once, then placed it: a table put down before the quest opened must still count; playtest). The tracker reads this too.
 */
export function haveProgress(g: Extract<EarnGoal, { kind: 'have' }>, inv: Inventory): number {
	const sum = g.any.reduce((total, name) => total + countOf(inv, name), 0);
	return sum < 1 && g.n === 1 && g.any.some((name) => Object.hasOwn(inv, name)) ? 1 : sum;
}

/** One goal. `made` reads `stats.made`, `mined` reads `stats.mined`: both false without `stats` (R1 has no counters). */
export function goalMet(g: EarnGoal, s: QuestState): boolean {
	switch (g.kind) {
		case 'have': return haveProgress(g, s.inv) >= g.n;
		case 'learn': return s.research.has(g.research);
		case 'pickaxe': return s.tools.owned.some((t) => t >= g.tier);
		case 'made': return s.stats?.made?.includes(g.block) === true;
		case 'mined': return (s.stats?.mined ?? 0) >= g.n;
	}
}

/**
 * Latched settle: the quests that are done after this step, as a list of NEW ids, in the order they completed. A quest completes when its
 * release is enabled, every `after` quest is done (or completes in the same call) and every goal is met. It repeats until nothing changes, so a
 * cascade finishes in one call whatever the data order. `done` is not changed.
 */
export function settle(quests: readonly EarnQuestRow[], done: ReadonlySet<string>, s: QuestState, releases: ReadonlySet<Release>): string[] {
	const have = new Set(done);
	const fresh: string[] = [];
	let changed = true;
	while (changed) {
		changed = false;
		for (const q of quests) {
			if (have.has(q.id) || !releases.has(q.release)) continue;
			if (!q.after.every((a) => have.has(a))) continue;
			if (!q.goal.every((g) => goalMet(g, s))) continue;
			have.add(q.id);
			fresh.push(q.id);
			changed = true;
		}
	}
	return fresh;
}

/** The merge that latches: the union. A stale list can never shrink `done`. */
export function mergeDone(done: readonly string[] | undefined, fresh: readonly string[]): string[] {
	return [...new Set([...(done ?? []), ...fresh])];
}

export type BoardView = {
	/** The 9 steps; [] once all are done. */
	firstHour: { id: string; label: string; icon: string; done: boolean; current: boolean }[];
	/** The NEXT quest of up to 3 chains. */
	chains: { chain: string; quest: EarnQuestRow }[];
	/** Long goals, shown after 8 other quests are done. */
	goals: EarnQuestRow[];
	doneCount: number;
};

/** The next not-done quest whose `after` are all done, in data order, or undefined. */
const nextOpen = (rows: readonly EarnQuestRow[], done: ReadonlySet<string>): EarnQuestRow | undefined =>
	rows.find((q) => !done.has(q.id) && q.after.every((a) => done.has(a)));

export function board(quests: readonly EarnQuestRow[], done: ReadonlySet<string>, releases: ReadonlySet<Release>, openOrder: readonly string[]): BoardView {
	// A quest of a release that is not enabled is invisible and does not exist for its chain.
	const rows = quests.filter((q) => releases.has(q.release));
	const doneRows = rows.filter((q) => done.has(q.id));
	const start = rows.filter((q) => q.group === START);
	const hourDone = start.every((q) => done.has(q.id));
	const firstId = hourDone ? undefined : start.find((q) => !done.has(q.id))?.id;
	const firstHour = hourDone ? [] : start.map((q) => ({ id: q.id, label: q.label, icon: q.icon, done: done.has(q.id), current: q.id === firstId }));

	const groups: string[] = [];
	for (const q of rows) if (q.group !== START && q.group !== GOALS && !groups.includes(q.group)) groups.push(q.group);
	const ordered = [...openOrder.filter((g) => groups.includes(g)), ...groups.filter((g) => !openOrder.includes(g))];
	const chains: BoardView['chains'] = [];
	for (const chain of ordered) {
		if (chains.length >= MAX_CHAINS) break;
		const members = rows.filter((q) => q.group === chain);
		if (!members[0].after.every((a) => done.has(a))) continue; // the chain is not open yet
		const quest = nextOpen(members, done);
		if (quest) chains.push({ chain, quest });
	}

	const othersDone = doneRows.filter((q) => q.group !== GOALS).length;
	const goals = othersDone >= GOALS_AFTER ? rows.filter((q) => q.group === GOALS && !done.has(q.id) && q.after.every((a) => done.has(a))) : [];
	return { firstHour, chains, goals, doneCount: doneRows.length };
}

/**
 * What the tracker follows: his pin if it is valid and not done; else the next quest after a done pinned quest in its chain; else the first
 * board item. `'none'` = he cleared it: null. A quest of a release that is not enabled is never pinned and never a "next" quest.
 */
export function resolvePin(
	pinned: string | null | undefined,
	quests: readonly EarnQuestRow[],
	done: ReadonlySet<string>,
	b: BoardView,
	releases: ReadonlySet<Release>,
): { kind: 'quest' | 'card'; id: string } | null {
	if (pinned === 'none') return null;
	if (pinned) {
		if (pinned.startsWith('card:') && pinned.length > 5) return { kind: 'card', id: pinned.slice(5) };
		if (pinned.startsWith('quest:')) {
			const id = pinned.slice(6);
			const q = quests.find((x) => x.id === id);
			if (q && releases.has(q.release)) {
				if (!done.has(id)) return { kind: 'quest', id };
				const next = quests.find((x) => x.group === q.group && releases.has(x.release) && !done.has(x.id) && x.after.includes(id));
				if (next) return { kind: 'quest', id: next.id };
			}
		}
	}
	const auto = b.firstHour.find((x) => x.current)?.id ?? b.chains[0]?.quest.id ?? b.goals[0]?.id;
	return auto === undefined ? null : { kind: 'quest', id: auto };
}
