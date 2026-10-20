import { describe, it, expect } from 'vitest';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { QUESTS, type QuestState, type Release } from '../game/quests';
import { lintKidString } from './kid-strings';
import { boardView, openPointing, pointKey, questTarget, trackerPin, trackerTarget, trackerView } from './quest-model';
import { EARN_START_TAB } from '../data/earn/branches.data';
import { EARN_RESEARCH_IDS } from '../data/earn/earn-research';
import { RECIPES } from '../data/recipes.data';
import { CORE_RESEARCH_RECIPES } from '../data/research.data';
import { earnCraftSet } from './craft-view';
import { worldCraftTabs } from './craft-model';
import { ACTIVE_PACKS } from '../mods/registry';
import { treeCard, treeRows } from './research-tree-model';

const HAND = { owned: [0], equipped: 0 };
const R1: ReadonlySet<Release> = new Set<Release>(['R1']);
const state = (inv: Record<string, number> = {}, research: string[] = [], tools = HAND): QuestState => ({ inv, research: new Set(research), tools });
const none: ReadonlySet<string> = new Set();
const quest = (id: string, st: QuestState = state(), done: ReadonlySet<string> = none) => trackerView({ kind: 'quest', id }, st, done)!;
const START_IDS = QUESTS.filter((q) => q.group === 'start').map((q) => q.id);

describe('trackerView', () => {
	it('a have quest shows the held count: Make 8 Planks with 5 planks is 5 / 8 and short', () => {
		// Catches: no count, a wrong need, `short` not set, the number lost from the label.
		const v = quest('ob_planks', state({ oak_planks: 5 }));
		expect(v.label).toBe('Make 8 Planks');
		expect(v.rows).toHaveLength(1);
		expect(v.rows[0]).toMatchObject({ have: 5, need: 8, short: true, label: BLOCK_BY_NAME.oak_planks.label });
		expect(v.rows[0].picture).toEqual({ kind: 'block', id: BLOCK_BY_NAME.oak_planks.id });
		expect(v.done).toBe(false);
	});
	it('a have quest adds the kinds of an `any` list, and is not short at the need', () => {
		// Catches: only the first kind counted (a child with birch planks would read 0 / 8).
		const v = quest('ob_planks', state({ oak_planks: 3, birch_planks: 5 }));
		expect(v.rows[0]).toMatchObject({ have: 8, need: 8, short: false });
	});
	it('a have-one quest reads 1 / 1 when the table was placed (the key is at 0), not 0 / 1 (playtest)', () => {
		const placed = quest('ob_bench', state({ crafting_table: 0 }));
		expect(placed.rows[0]).toMatchObject({ have: 1, need: 1, short: false });
		expect(quest('ob_bench', state({})).rows[0]).toMatchObject({ have: 0, need: 1, short: true });
		expect(quest('ob_planks', state({ oak_planks: 0 })).rows[0]).toMatchObject({ have: 0, need: 8, short: true });
	});
	it('a learn quest shows the cost rows of its card, the same as the tree', () => {
		// Catches: no rows for a learn quest, the rows of another card, a cost that differs from the tree's.
		const inv = { crafting_table: 1, granite: 2 };
		const v = quest('stone_stone_polish_learn', state(inv, ['stone_cut']));
		const rows = treeRows();
		const costs = treeCard(rows.find((r) => r.id === 'stone_polish')!, rows, new Set(['stone_cut']), inv, HAND).costs;
		expect(v.rows).toHaveLength(4); // 3 stone kinds and the table
		expect(v.rows.map((r) => [r.label, r.have, r.need])).toEqual(costs.map((c) => [c.label, c.have, c.need]));
		expect(v.rows.find((r) => r.label === BLOCK_BY_NAME.granite.label)).toMatchObject({ have: 2, need: 6, short: true });
		expect(v.rows.find((r) => r.label === BLOCK_BY_NAME.crafting_table.label)).toMatchObject({ have: 1, need: 1, short: false });
	});
	it('a pickaxe quest shows one row, 0 / 1 until he owns the tier or a higher one', () => {
		// Catches: no row, a row for the equipped tier instead of the owned list, a tier below counting.
		expect(quest('ob_wood_pick', state({}, [], HAND)).rows[0]).toMatchObject({ have: 0, need: 1, short: true });
		expect(quest('ob_wood_pick', state({}, [], { owned: [0, 1], equipped: 0 })).rows).toHaveLength(1);
		expect(quest('ob_wood_pick', state({}, [], { owned: [0, 1], equipped: 0 })).rows[0]).toMatchObject({ have: 1, short: false });
		expect(quest('ob_wood_pick', state({}, [], { owned: [0, 3], equipped: 0 })).rows[0]).toMatchObject({ have: 1 }); // a higher tier counts
		expect(quest('ob_stone_pick', state({}, [], { owned: [0, 1], equipped: 1 })).rows[0]).toMatchObject({ have: 0, short: true }); // a lower tier does not
	});
	it('a pinned card shows its cost; a learned card is done and has no rows', () => {
		// Catches: a card pin that draws nothing, rows kept on a learned card.
		const open = trackerView({ kind: 'card', id: 'stone_polish' }, state({}, ['stone_cut']), none)!;
		expect(open).toMatchObject({ kind: 'card', id: 'stone_polish', label: 'Shiny Stone', done: false });
		expect(open.rows).toHaveLength(4);
		const learned = trackerView({ kind: 'card', id: 'stone_polish' }, state({}, ['stone_cut', 'stone_polish']), none)!;
		expect(learned.done).toBe(true);
		expect(learned.rows).toEqual([]);
	});
	it('a done quest is done and has no rows, even when the blocks are gone (latched)', () => {
		// Catches: rows on a done quest, `done` read from the blocks instead of the list.
		const v = quest('ob_planks', state({ oak_planks: 0 }), new Set(['ob_planks']));
		expect(v.done).toBe(true);
		expect(v.rows).toEqual([]);
	});
	it('a null pin gives null; so does an id that is no quest and no card', () => {
		expect(trackerView(null, state(), none)).toBeNull();
		expect(trackerView({ kind: 'quest', id: 'nope' }, state(), none)).toBeNull();
		expect(trackerView({ kind: 'card', id: 'nope' }, state(), none)).toBeNull();
	});
	it('the label of every first-hour quest names its number, and the label and line pass the kid lint', () => {
		// Catches: a label rewritten without its number ("Make Planks").
		expect(quest('ob_cobble').label).toBe('Get 16 Cobblestone');
		expect(quest('ob_bricks').label).toBe('Make 8 Stone Bricks');
		for (const id of START_IDS) {
			const v = quest(id);
			expect(lintKidString(v.label), id).toEqual([]);
			expect(lintKidString(v.line), id).toEqual([]);
		}
	});
});

describe('trackerPin', () => {
	const done: ReadonlySet<string> = new Set(['ob_dig']);
	it('with no pin the tracker follows the current first-hour step', () => {
		expect(trackerPin(undefined, QUESTS, done, new Set(), R1)).toEqual({ kind: 'quest', id: 'ob_planks' });
	});
	it('a pinned card that is not learned stays pinned', () => {
		expect(trackerPin('card:stone_polish', QUESTS, done, new Set(['stone_cut']), R1)).toEqual({ kind: 'card', id: 'stone_polish' });
	});
	it('a pinned card he has already learned is hidden: the next auto item shows instead (gate note 2)', () => {
		// Catches: resolvePin taking any card: id, so a learned card stays on the tracker for ever.
		expect(trackerPin('card:stone_polish', QUESTS, done, new Set(['stone_cut', 'stone_polish']), R1)).toEqual({ kind: 'quest', id: 'ob_planks' });
	});
	it('a pinned card that does not exist is ignored', () => {
		expect(trackerPin('card:nope', QUESTS, done, new Set(), R1)).toEqual({ kind: 'quest', id: 'ob_planks' });
	});
	it("'none' clears it: no pin, no auto item", () => {
		expect(trackerPin('none', QUESTS, done, new Set(), R1)).toBeNull();
	});
	it('a pinned quest that is not done stays pinned', () => {
		expect(trackerPin('quest:ob_glass', QUESTS, done, new Set(), R1)).toEqual({ kind: 'quest', id: 'ob_glass' });
	});
});

describe('trackerTarget', () => {
	it('a card pin and a learn quest open the Research card', () => {
		expect(trackerTarget(quest('stone_stone_polish_learn'))).toEqual({ tab: 'research', id: 'stone_polish' });
		expect(trackerTarget(trackerView({ kind: 'card', id: 'wood_graft' }, state(), none)!)).toEqual({ tab: 'research', id: 'wood_graft' });
	});
	it('a have quest of a craftable block opens the Craft card of its recipe', () => {
		expect(trackerTarget(quest('ob_bench'))).toEqual({ tab: 'craft', id: 'e_crafting_table' });
		expect(trackerTarget(quest('ob_furnace'))).toEqual({ tab: 'craft', id: 'e_furnace' });
		expect(trackerTarget(quest('ob_planks'))).toEqual({ tab: 'craft', id: 'e_oak_planks' });
	});
	it('a pickaxe quest opens the pickaxe recipe', () => {
		expect(trackerTarget(quest('ob_wood_pick'))).toEqual({ tab: 'craft', id: 'wood_pickaxe' });
		expect(trackerTarget(quest('ob_stone_pick'))).toEqual({ tab: 'craft', id: 'stone_pickaxe' });
	});
	it('a mined block has no recipe: the target is the Start tab of the Craft screen', () => {
		expect(trackerTarget(quest('ob_dig'))).toEqual({ tab: 'craft-tab', id: EARN_START_TAB });
	});
	it('the tracker and questTarget give the same target for every quest', () => {
		// Catches: two mappings that drift apart (the board and the tracker must open the same card).
		for (const q of QUESTS) expect(trackerTarget(quest(q.id)), q.id).toEqual(questTarget(q.id));
	});
});

describe('questTarget (every quest step is tappable)', () => {
	const earn = earnCraftSet('earn');
	const recipeIds = new Set([...RECIPES, ...earn.recipes, ...CORE_RESEARCH_RECIPES].map((r) => r.id));
	const tabIds = new Set(worldCraftTabs(ACTIVE_PACKS, earn.tabs).map((t) => t.id));
	const R1_QUESTS = QUESTS.filter((q) => q.release === 'R1');

	it('there are 25 R1 quests, and each gives a target that exists', () => {
		// Catches: a quest with no target (a tap that does nothing), a recipe id that no list has, a research card that does not exist, a tab that is not drawn.
		expect(R1_QUESTS).toHaveLength(25);
		for (const q of R1_QUESTS) {
			const t = questTarget(q.id);
			expect(t, q.id).not.toBeNull();
			if (t!.tab === 'craft') expect(recipeIds.has(t!.id), `${q.id} -> ${t!.id}`).toBe(true);
			else if (t!.tab === 'research') expect(EARN_RESEARCH_IDS.has(t!.id), `${q.id} -> ${t!.id}`).toBe(true);
			else expect(tabIds.has(t!.id), `${q.id} -> ${t!.id}`).toBe(true);
		}
	});

	it('every quest of every release gives a target that exists', () => {
		for (const q of QUESTS) {
			const t = questTarget(q.id);
			expect(t, q.id).not.toBeNull();
			if (t!.tab === 'craft') expect(recipeIds.has(t!.id), `${q.id} -> ${t!.id}`).toBe(true);
		}
	});

	it('the first hour: stone has no recipe (the Start tab), the others open their recipe', () => {
		const want: Record<string, unknown> = {
			ob_dig: { tab: 'craft-tab', id: EARN_START_TAB },
			ob_planks: { tab: 'craft', id: 'e_oak_planks' },
			ob_bench: { tab: 'craft', id: 'e_crafting_table' },
			ob_wood_pick: { tab: 'craft', id: 'wood_pickaxe' },
			ob_cobble: { tab: 'craft', id: 'e_cobblestone' },
			ob_furnace: { tab: 'craft', id: 'e_furnace' },
			ob_bricks: { tab: 'craft', id: 'e_stone_bricks' },
			ob_stone_pick: { tab: 'craft', id: 'stone_pickaxe' },
			ob_glass: { tab: 'craft', id: 'e_glass' },
		};
		for (const [id, target] of Object.entries(want)) expect(questTarget(id), id).toEqual(target);
	});

	it('a learn quest opens the research card, the Iron Pickaxe goal opens the pickaxe, a made quest opens the recipe of the block', () => {
		expect(questTarget('stone_stone_polish_learn')).toEqual({ tab: 'research', id: 'stone_polish' });
		expect(questTarget('color_color_mix_learn')).toEqual({ tab: 'research', id: 'color_mix' });
		expect(questTarget('big_house')).toEqual({ tab: 'craft', id: 'iron_pickaxe' });
		expect(questTarget('color_make')).toEqual({ tab: 'craft', id: 'e_purple_wool' });
		expect(questTarget('big_dig')).toEqual({ tab: 'craft-tab', id: EARN_START_TAB });
	});

	it('a quest id that does not exist gives no target', () => {
		expect(questTarget('nope')).toBeNull();
	});
});

describe('boardView', () => {
	it('lists the nine first-hour steps with the current one marked, until all are done', () => {
		const v = boardView(new Set(['ob_dig', 'ob_planks']), R1, null);
		expect(v.firstHour.map((s) => s.id)).toEqual(START_IDS);
		expect(v.firstHour.filter((s) => s.current).map((s) => s.id)).toEqual(['ob_bench']);
		expect(v.firstHour.filter((s) => s.done).map((s) => s.id)).toEqual(['ob_dig', 'ob_planks']);
		expect(v.doneCount).toBe(2);
		expect(boardView(new Set(START_IDS), R1, null).firstHour).toEqual([]);
	});
	it('after the first hour it shows up to three chains, the Stone chain first', () => {
		const v = boardView(new Set(START_IDS), R1, null);
		expect(v.chains.map((c) => c.id)).toEqual(['stone_stone_polish_learn', 'wood_wood_graft_learn', 'work_work_books_learn']);
	});
	it('the long goals show after 8 other quests are done, not before', () => {
		expect(boardView(new Set(START_IDS.slice(0, 7)), R1, null).goals).toEqual([]);
		expect(boardView(new Set(START_IDS), R1, null).goals.map((g) => g.id)).toEqual(['big_house']);
	});
	it('the pinned quest is marked, the others are not, and each Pin value is quest:<id>', () => {
		const v = boardView(new Set(START_IDS), R1, { kind: 'quest', id: 'wood_wood_graft_learn' });
		expect(v.chains.filter((c) => c.pinned).map((c) => c.id)).toEqual(['wood_wood_graft_learn']);
		expect(v.chains.map((c) => c.pin)).toEqual(v.chains.map((c) => `quest:${c.id}`));
		expect(boardView(new Set(START_IDS), R1, { kind: 'card', id: 'wood_graft' }).chains.some((c) => c.pinned)).toBe(false);
	});
	it('the total counts only the quests of an enabled release', () => {
		expect(boardView(none, R1, null).total).toBe(QUESTS.filter((q) => q.release === 'R1').length);
		expect(boardView(none, new Set<Release>(['R1', 'R2']), null).total).toBe(QUESTS.length);
	});
});

describe('ids', () => {
	it('no quest id equals a research card id (the pin kind tells them apart, but a clash would still be a trap)', () => {
		const cards = new Set(treeRows().map((r) => r.id));
		expect(QUESTS.filter((q) => cards.has(q.id)).map((q) => q.id)).toEqual([]);
	});
});

describe('openPointing (the I key opens on what he needs)', () => {
	const START = { tab: 'craft-tab', id: EARN_START_TAB } as const;

	it('the first open points at the tracked target, and a second open with the same target does not', () => {
		// Catches: no pointing at all (the owner pressed I and found no recipe), or a pointing at EVERY open (he could never leave the card).
		const first = openPointing('', quest('ob_dig'));
		expect(first.target).toEqual(START);
		expect(first.key).toBe(pointKey(START));
		expect(openPointing(first.key, quest('ob_dig'))).toEqual({ target: null, key: first.key });
	});

	it('a target that CHANGED is pointed at once: planks, then the table, then the wood pickaxe', () => {
		// The real chain: Dig is done, so the tracker asks for planks; with 8 planks it asks for the table; with the table, the wood pickaxe.
		const view = (inv: Record<string, number>, doneIds: string[]) => trackerView(trackerPin(undefined, QUESTS, new Set(doneIds), new Set(), R1), state(inv), new Set(doneIds));
		let key = '';
		const seen: unknown[] = [];
		for (const [inv, doneIds] of [[{ stone: 10 }, ['ob_dig']], [{ stone: 10 }, ['ob_dig']], [{ stone: 10, oak_planks: 8 }, ['ob_dig', 'ob_planks']], [{ stone: 10, oak_planks: 8, crafting_table: 1 }, ['ob_dig', 'ob_planks', 'ob_bench']]] as const) {
			const plan = openPointing(key, view(inv, [...doneIds]));
			key = plan.key;
			seen.push(plan.target);
		}
		expect(seen).toEqual([
			{ tab: 'craft', id: 'e_oak_planks' },
			null, // the same target again: no pointing
			{ tab: 'craft', id: 'e_crafting_table' },
			{ tab: 'craft', id: 'wood_pickaxe' },
		]);
	});

	it('no tracked item: nothing to point at, and the key it had stays', () => {
		expect(openPointing('craft:e_oak_planks', null)).toEqual({ target: null, key: 'craft:e_oak_planks' });
	});

	it('a pinned card points at its Research card', () => {
		const view = trackerView({ kind: 'card', id: 'wood_graft' }, state(), none)!;
		expect(openPointing('craft:e_oak_planks', view).target).toEqual({ tab: 'research', id: 'wood_graft' });
	});

	it('the key tells the tabs apart: the same id on another tab is another target', () => {
		expect(pointKey({ tab: 'craft', id: 'x' })).not.toBe(pointKey({ tab: 'research', id: 'x' }));
	});
});
