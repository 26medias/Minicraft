import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import { PICKAXES } from '../data/crafting.data';
import { pickaxeIconName } from '../data/atlas-derive';
import { RECIPES } from '../data/recipes.data';
import { EARN_RECIPE_ROWS } from '../data/earn/recipes.earn.data';
import type { EarnGoal, EarnQuestRow } from '../data/earn/types';
import { QUESTS, QUEST_OPEN_ORDER, board, haveProgress, resolvePin, type QuestState, type Release } from '../game/quests';
import { EARN_START_TAB } from '../data/earn/branches.data';
import type { Picture, PointTarget } from './craft-model';
import { treeCard, treeRows, type TreeRow } from './research-tree-model';

/**
 * What the quest tracker and the Quests board show (earn-every-block spec §3, §4.4, D11). Pure: no DOM, no player.
 * `quest-tracker.ts` and `quest-board.ts` only draw these views.
 */

export type TrackerRow = { picture: Picture; label: string; have: number; need: number; short: boolean };
export type TrackerView = {
	kind: 'quest' | 'card';
	id: string;
	label: string;
	line: string;
	picture: Picture;
	rows: TrackerRow[];
	done: boolean;
};
export type Pin = { kind: 'quest' | 'card'; id: string };

const TREE_ROWS: readonly TreeRow[] = treeRows();

/** The picture of a block name: its block, or a blank tile for a name with no block. */
function blockPicture(name: string): Picture {
	return { kind: 'block', id: BLOCK_BY_NAME[name]?.id ?? AIR };
}

/** The rows of one goal: what he must hold or reach, with the count he has. */
function goalRows(g: EarnGoal, s: QuestState): TrackerRow[] {
	switch (g.kind) {
		case 'have': {
			const have = haveProgress(g, s.inv);
			const first = BLOCK_BY_NAME[g.any[0]];
			return [{ picture: blockPicture(g.any[0]), label: first?.label ?? g.any[0], have, need: g.n, short: have < g.n }];
		}
		case 'pickaxe': {
			const have = s.tools.owned.some((t) => t >= g.tier) ? 1 : 0;
			return [{ picture: { kind: 'icon', name: pickaxeIconName(g.tier) }, label: PICKAXES[g.tier]?.label ?? 'Pickaxe', have, need: 1, short: have < 1 }];
		}
		case 'made': {
			const have = s.stats?.made?.includes(g.block) === true ? 1 : 0;
			return [{ picture: blockPicture(g.block), label: BLOCK_BY_NAME[g.block]?.label ?? g.block, have, need: 1, short: have < 1 }];
		}
		case 'mined': {
			const have = s.stats?.mined ?? 0;
			return [{ picture: blockPicture('stone'), label: 'Blocks mined', have, need: g.n, short: have < g.n }];
		}
		case 'learn': return [];
	}
}

/** The cost rows of a research card (none once it is learned). */
function cardRows(cardId: string, s: QuestState): TrackerRow[] {
	const row = TREE_ROWS.find((r) => r.id === cardId);
	if (row === undefined) return [];
	return treeCard(row, TREE_ROWS, s.research, s.inv, s.tools).costs.map((c) => ({ picture: c.picture, label: c.label, have: c.have, need: c.need, short: c.short }));
}

/**
 * What the tracker draws. `learn` quests and pinned cards show the cost of their card; `have` quests show the held count; a `pickaxe` quest shows one
 * row (0 / 1). A done quest has no rows. null when nothing is pinned, or when the pin names a quest or a card that does not exist.
 */
export function trackerView(pin: Pin | null, state: QuestState, done: ReadonlySet<string>): TrackerView | null {
	if (pin === null) return null;
	if (pin.kind === 'card') {
		const row = TREE_ROWS.find((r) => r.id === pin.id);
		if (row === undefined) return null;
		const learned = state.research.has(row.id);
		return { kind: 'card', id: row.id, label: row.label, line: row.line, picture: blockPicture(row.icon), rows: learned ? [] : cardRows(row.id, state), done: learned };
	}
	const q = QUESTS.find((x) => x.id === pin.id);
	if (q === undefined) return null;
	const isDone = done.has(q.id);
	const rows = isDone ? [] : q.goal.flatMap((g) => (g.kind === 'learn' ? cardRows(g.research, state) : goalRows(g, state)));
	return { kind: 'quest', id: q.id, label: q.label, line: q.line, picture: blockPicture(q.icon), rows, done: isDone };
}

/**
 * The pin the tracker follows. A pinned card he has already learned, or a card that does not exist, is ignored (the tree's Pin button accepts any
 * card): the tracker shows the next auto item instead.
 */
export function trackerPin(pinned: string | null | undefined, quests: readonly EarnQuestRow[], done: ReadonlySet<string>, research: ReadonlySet<string>, releases: ReadonlySet<Release>): Pin | null {
	let wanted = pinned;
	if (wanted?.startsWith('card:')) {
		const id = wanted.slice(5);
		if (research.has(id) || !TREE_ROWS.some((r) => r.id === id)) wanted = null;
	}
	return resolvePin(wanted, quests, done, board(quests, done, releases, QUEST_OPEN_ORDER), releases);
}

/** The recipe that makes a block: the earn recipe (the main row, not a backup), else an old core recipe that makes it. */
function recipeIdOfBlock(name: string): string | undefined {
	return EARN_RECIPE_ROWS.find((r) => r.out === name && r.alt !== true)?.id ?? RECIPES.find((r) => r.output.kind === 'block' && r.output.name === name)?.id;
}

/**
 * The place a quest sends him to when he taps its step (the Quests board and the tracker use this one function): a `learn` quest opens the Research card;
 * a `pickaxe` quest opens the pickaxe recipe; a `have` or `made` quest of a block that can be crafted opens the Craft card of its recipe; every other quest
 * (mine stone, mine 5,000 blocks) has no recipe, so it opens the Start tab of the Craft screen. null only for a quest id that does not exist.
 */
export function questTarget(questId: string): PointTarget | null {
	const q = QUESTS.find((x) => x.id === questId);
	if (q === undefined) return null;
	for (const g of q.goal) {
		if (g.kind === 'learn') return { tab: 'research', id: g.research };
	}
	for (const g of q.goal) {
		if (g.kind === 'pickaxe') {
			const recipe = RECIPES.find((r) => r.output.kind === 'pickaxe' && r.output.tier === g.tier);
			if (recipe !== undefined) return { tab: 'craft', id: recipe.id };
		}
		const block = g.kind === 'have' ? g.any[0] : g.kind === 'made' ? g.block : undefined;
		if (block !== undefined) {
			const id = recipeIdOfBlock(block);
			if (id !== undefined) return { tab: 'craft', id };
		}
	}
	return { tab: 'craft-tab', id: EARN_START_TAB };
}

/** The Craft or Research card the tracker opens on a tap (`questTarget` for a quest; a pinned card opens its Research card). */
export function trackerTarget(view: TrackerView): PointTarget | null {
	return view.kind === 'card' ? { tab: 'research', id: view.id } : questTarget(view.id);
}

/** The text that tells two targets apart: `tab:id`. */
export const pointKey = (t: PointTarget): string => `${t.tab}:${t.id}`;

/**
 * The I key opens on what he needs (the tracker cannot be tapped while the mouse is locked). `lastPointedKey` is the key of the target the screen was
 * last pointed at ('' before the first time). When the tracked item names a target that is NOT that one, the screen points at it now, once; the same target
 * at the next open leaves the screen where he left it. No tracked item, or one with no target: no pointing, and the key it had stays. Pure.
 */
export function openPointing(lastPointedKey: string, view: TrackerView | null): { target: PointTarget | null; key: string } {
	const target = view === null ? null : trackerTarget(view);
	if (target === null) return { target: null, key: lastPointedKey };
	const key = pointKey(target);
	return key === lastPointedKey ? { target: null, key } : { target, key };
}

/** One quest on the board. `pin` is the value the Pin button writes. */
export type BoardItem = { id: string; label: string; line: string; picture: Picture; pin: string; pinned: boolean };
export type BoardPanelView = {
	/** The 9 steps; [] once all are done. */
	firstHour: (BoardItem & { done: boolean; current: boolean })[];
	/** The next quest of up to 3 chains. */
	chains: BoardItem[];
	/** The long goals (after 8 other quests). */
	goals: BoardItem[];
	doneCount: number;
	/** Every quest that is on (its release is enabled). */
	total: number;
};

/** What the Quests tab draws. `pin` is the item the tracker follows now (the outline). */
export function boardView(done: ReadonlySet<string>, releases: ReadonlySet<Release>, pin: Pin | null): BoardPanelView {
	const b = board(QUESTS, done, releases, QUEST_OPEN_ORDER);
	const item = (q: { id: string; label: string; line: string; icon: string }): BoardItem => ({
		id: q.id, label: q.label, line: q.line, picture: blockPicture(q.icon), pin: `quest:${q.id}`, pinned: pin?.kind === 'quest' && pin.id === q.id,
	});
	const byId = (id: string): EarnQuestRow => QUESTS.find((q) => q.id === id)!;
	return {
		firstHour: b.firstHour.map((s) => ({ ...item(byId(s.id)), done: s.done, current: s.current })),
		chains: b.chains.map((c) => item(c.quest)),
		goals: b.goals.map(item),
		doneCount: b.doneCount,
		total: QUESTS.filter((q) => releases.has(q.release)).length,
	};
}
