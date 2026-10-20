import { describe, it, expect } from 'vitest';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { QUESTS, type QuestState, type Release } from '../game/quests';
import { lintKidString } from './kid-strings';
import { boardView, trackerPin, trackerTarget, trackerView } from './quest-model';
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
	it('a mined block has no recipe: no target, only the I screen opens', () => {
		expect(trackerTarget(quest('ob_dig'))).toBeNull();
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
