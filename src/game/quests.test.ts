import { describe, it, expect } from 'vitest';
import { EARN_QUEST_ROWS, EARN_OPEN_ORDER } from '../data/earn/quests.earn.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { board, goalMet, haveProgress, mergeDone, questLabel, questToastText, resolvePin, settle, type QuestState, type Release } from './quests';
import { lintKidString } from '../ui/kid-strings';
import { birthState } from './earn-birth';

const R1: ReadonlySet<Release> = new Set<Release>(['R1']);
const R12: ReadonlySet<Release> = new Set<Release>(['R1', 'R2']);
const HAND = { owned: [0], equipped: 0 };
const birth = (): QuestState => { const b = birthState(); return { inv: b.inventory, research: new Set(b.research), tools: HAND }; };
const run = (s: QuestState, done: string[] = [], rel: ReadonlySet<Release> = R1) => settle(EARN_QUEST_ROWS, new Set(done), s, rel);

describe('quests at birth (Review Focus 2)', () => {
	it('no quest is done at birth, in R1 or R2', () => {
		// Catches: a quest the kit already meets (the kit holds 16 logs and 2 coal ore; no first-hour quest asks for logs).
		expect(run(birth())).toEqual([]);
		expect(run(birth(), [], R12)).toEqual([]);
	});
});

describe('the first hour, step by step', () => {
	it('mining 10 stone completes Dig! and nothing else', () => {
		const s = birth();
		s.inv = { ...s.inv, stone: 10 };
		expect(run(s)).toEqual(['ob_dig']);
	});
	it('a quest does not complete before its parents, but a cascade finishes in one call', () => {
		// He holds 8 planks and a table already: Make 8 Planks and A Workbench are met, but both wait for Dig!.
		const s = birth();
		s.inv = { ...s.inv, oak_planks: 8, crafting_table: 1 };
		expect(run(s)).toEqual([]);
		s.inv = { ...s.inv, stone: 10 };
		expect(run(s)).toEqual(['ob_dig', 'ob_planks', 'ob_bench']);
	});
	it('a cascade finishes in one call whatever the data order (gate 2: the data is in dependency order, so a single pass would pass)', () => {
		const s = birth();
		s.inv = { ...s.inv, stone: 10, oak_planks: 8, crafting_table: 1 };
		const reversed = [...EARN_QUEST_ROWS].reverse();
		expect(settle(reversed, new Set(), s, R1).sort()).toEqual(['ob_bench', 'ob_dig', 'ob_planks']);
	});
	it('a learn goal and a made goal need the right card and the right block', () => {
		const learn = EARN_QUEST_ROWS.find((q) => q.id === 'stone_stone_polish_learn')!.goal[0];
		expect(goalMet(learn, { ...birth(), research: new Set(['wood_graft']) })).toBe(false);
		const made = EARN_QUEST_ROWS.find((q) => q.id === 'stone_make')!.goal[0];
		expect(goalMet(made, { ...birth(), stats: { made: ['glass'] } })).toBe(false);
		expect(goalMet(made, { ...birth(), stats: { made: ['polished_granite'] } })).toBe(true);
	});
	it('a pickaxe goal is met by this tier or a higher one', () => {
		const g = EARN_QUEST_ROWS.find((q) => q.id === 'ob_wood_pick')!.goal[0];
		expect(goalMet(g, { ...birth(), tools: { owned: [0, 2], equipped: 2 } })).toBe(true);
		expect(goalMet(g, birth())).toBe(false);
	});
	it('an any-of have goal adds the counts of its names', () => {
		const g = EARN_QUEST_ROWS.find((q) => q.id === 'ob_planks')!.goal[0];
		expect(goalMet(g, { ...birth(), inv: { oak_planks: 5, birch_planks: 3 } })).toBe(true);
		expect(goalMet(g, { ...birth(), inv: { oak_planks: 5, birch_planks: 2 } })).toBe(false);
	});
	it('the full first hour completes in order', () => {
		const s = birth();
		s.inv = { stone: 10, oak_planks: 8, crafting_table: 1, cobblestone: 16, furnace: 1, stone_bricks: 8, glass: 4 };
		s.tools = { owned: [0, 1, 2], equipped: 2 };
		expect(run(s)).toEqual(['ob_dig', 'ob_planks', 'ob_bench', 'ob_wood_pick', 'ob_cobble', 'ob_furnace', 'ob_bricks', 'ob_stone_pick', 'ob_glass']);
	});
});

describe('a "have one" goal is also met by a block he held once and placed (playtest: A Workbench 0 / 1 after he placed his table)', () => {
	const bench = EARN_QUEST_ROWS.find((q) => q.id === 'ob_bench')!.goal[0];
	const furnace = EARN_QUEST_ROWS.find((q) => q.id === 'ob_furnace')!.goal[0];
	it('the bag holds one: met (unchanged)', () => {
		expect(goalMet(bench, { ...birth(), inv: { crafting_table: 1 } })).toBe(true);
	});
	it('the key exists at 0 (he placed it): met', () => {
		expect(goalMet(bench, { ...birth(), inv: { crafting_table: 0 } })).toBe(true);
		expect(goalMet(furnace, { ...birth(), inv: { furnace: 0 } })).toBe(true);
	});
	it('no key: not met', () => {
		expect(goalMet(bench, { ...birth(), inv: {} })).toBe(false);
		expect(goalMet(bench, { ...birth(), inv: { furnace: 0, oak_planks: 9 } })).toBe(false);
	});
	it('a goal with n above 1 is NOT met by a key at 0 (hold 10 stone means hold 10)', () => {
		const dig = EARN_QUEST_ROWS.find((q) => q.id === 'ob_dig')!.goal[0];
		expect(goalMet(dig, { ...birth(), inv: { stone: 0 } })).toBe(false);
		expect(goalMet(dig, { ...birth(), inv: { stone: 9 } })).toBe(false);
	});
	it('an any-of goal with n = 1 is met by the key of any of its names', () => {
		expect(goalMet({ kind: 'have', any: ['oak_planks', 'birch_planks'], n: 1 }, { ...birth(), inv: { birch_planks: 0 } })).toBe(true);
		expect(goalMet({ kind: 'have', any: ['oak_planks', 'birch_planks'], n: 1 }, { ...birth(), inv: { stone: 0 } })).toBe(false);
	});
	it('a table placed before the quest opened still completes A Workbench', () => {
		const s = birth();
		s.inv = { ...s.inv, stone: 10, oak_planks: 8, crafting_table: 0 };
		expect(run(s)).toEqual(['ob_dig', 'ob_planks', 'ob_bench']);
	});
});

describe('the long goal id big_house is the Iron Pickaxe quest (a hold-100 goal rewarded hoarding, against the core loop)', () => {
	const q = EARN_QUEST_ROWS.find((x) => x.id === 'big_house')!;
	it('keeps its id and its place, and asks for the Iron Pickaxe', () => {
		expect(q).toMatchObject({ label: 'Iron Pickaxe', icon: 'iron_block', line: 'Craft the Iron Pickaxe.', group: 'goals', release: 'R1', after: ['ob_bricks'] });
		expect(q.goal).toEqual([{ kind: 'pickaxe', tier: 4 }]);
		expect(lintKidString(q.label)).toEqual([]);
		expect(lintKidString(q.line)).toEqual([]);
	});
	it('holding 100 stone bricks does not complete it; the Iron Pickaxe does; a Copper Pickaxe does not', () => {
		const s = birth();
		s.inv = { stone_bricks: 100 };
		expect(goalMet(q.goal[0], s)).toBe(false);
		expect(goalMet(q.goal[0], { ...s, tools: { owned: [0, 1, 2, 3], equipped: 3 } })).toBe(false);
		expect(goalMet(q.goal[0], { ...s, tools: { owned: [0, 4], equipped: 4 } })).toBe(true);
	});
	it('no R1 quest asks the player to hold a big stack (a hoard)', () => {
		for (const x of EARN_QUEST_ROWS) for (const g of x.goal) if (g.kind === 'have') expect(g.n, x.id).toBeLessThanOrEqual(16);
	});
});

describe('latching (Review Focus 5)', () => {
	it('a done quest stays done: settle never returns a quest that is done, and mergeDone never shrinks', () => {
		const s = birth(); // he has spent everything
		expect(run(s, ['ob_dig'])).toEqual([]);
		expect(mergeDone(['ob_dig', 'ob_planks'], ['ob_bench'])).toEqual(['ob_dig', 'ob_planks', 'ob_bench']);
		// A stale list (an older client) must not drop ids: the merge is a union.
		expect(mergeDone(['ob_dig', 'ob_planks'], [])).toEqual(['ob_dig', 'ob_planks']);
		expect(mergeDone(undefined, ['a'])).toEqual(['a']);
		expect(mergeDone(['a', 'a'], ['a', 'b'])).toEqual(['a', 'b']);
	});
});

describe('learn goals and the releases', () => {
	it('learning a card completes its learn quest once the chain is open', () => {
		const after = ['ob_dig', 'ob_planks', 'ob_bench', 'ob_wood_pick', 'ob_cobble', 'ob_furnace', 'ob_bricks', 'ob_stone_pick', 'ob_glass'];
		const s = { ...birth(), research: new Set([...EARN_ROOT_IDS, 'stone_polish']) };
		expect(run(s, after)).toContain('stone_stone_polish_learn');
	});
	it('R2 quests (made, mined) are invisible in R1 and cannot complete there', () => {
		const s = { ...birth(), research: new Set([...EARN_ROOT_IDS, 'stone_polish']), stats: { made: ['polished_granite'], mined: 99999 } };
		const done = EARN_QUEST_ROWS.filter((q) => q.release === 'R1').map((q) => q.id);
		expect(settle(EARN_QUEST_ROWS, new Set(done), s, R1).filter((id) => EARN_QUEST_ROWS.find((q) => q.id === id)!.release === 'R2')).toEqual([]);
		expect(settle(EARN_QUEST_ROWS, new Set(done), s, R12)).toContain('stone_make');
	});
});

describe('the board (Review Focus 6)', () => {
	const hour = ['ob_dig', 'ob_planks', 'ob_bench', 'ob_wood_pick', 'ob_cobble', 'ob_furnace', 'ob_bricks', 'ob_stone_pick', 'ob_glass'];
	it('at birth: the first-hour list with Dig! as the current step, no chains yet', () => {
		const b = board(EARN_QUEST_ROWS, new Set(), R1, EARN_OPEN_ORDER);
		expect(b.firstHour.length).toBe(9);
		expect(b.firstHour.filter((x) => x.current).map((x) => x.id)).toEqual(['ob_dig']);
		expect(b.chains).toEqual([]);
	});
	it('after the first hour: the next quest of Stone, Wood and Workshop first (the open order), 3 chains at most', () => {
		const b = board(EARN_QUEST_ROWS, new Set(hour), R1, EARN_OPEN_ORDER);
		expect(b.firstHour).toEqual([]);
		expect(b.chains.map((c) => c.chain)).toEqual(['stone', 'wood', 'work']);
		expect(b.chains[0].quest.id).toBe('stone_stone_polish_learn');
	});
	it('a finished chain leaves the board and the next chain comes in', () => {
		const b = board(EARN_QUEST_ROWS, new Set([...hour, 'stone_stone_polish_learn']), R1, EARN_OPEN_ORDER);
		expect(b.chains.map((c) => c.chain)).toEqual(['wood', 'work', 'garden']);
	});
	it('the board never stalls: while a quest is left and open, something is shown (R1 and R2)', () => {
		// Walk the whole quest list: complete the first board item each step; the board must always show one until all are done.
		for (const rel of [R1, R12]) {
			const enabled = EARN_QUEST_ROWS.filter((q) => rel.has(q.release));
			const done = new Set<string>();
			for (let i = 0; i < enabled.length; i++) {
				const b = board(EARN_QUEST_ROWS, done, rel, EARN_OPEN_ORDER);
				const next = b.firstHour.find((x) => x.current)?.id ?? b.chains[0]?.quest.id ?? b.goals[0]?.id;
				expect(next, `step ${i} (${[...rel].join('')}): done ${done.size} of ${enabled.length}`).toBeDefined();
				done.add(next!);
			}
			expect(done.size).toBe(enabled.length);
		}
	});
	it('the long goals show only after 8 other quests are done (the boundary: 7, 8, 9)', () => {
		const goals = (n: number) => board(EARN_QUEST_ROWS, new Set(hour.slice(0, n)), R1, EARN_OPEN_ORDER).goals.map((q) => q.id);
		expect(goals(7)).toEqual([]);
		expect(goals(8)).toContain('big_house'); // big_house waits for ob_bricks (7th): open at 8
		expect(goals(9)).toContain('big_house');
	});
});

describe('resolvePin (D11)', () => {
	const hour = ['ob_dig', 'ob_planks', 'ob_bench', 'ob_wood_pick', 'ob_cobble', 'ob_furnace', 'ob_bricks', 'ob_stone_pick', 'ob_glass'];
	const view = (done: string[], rel: ReadonlySet<Release> = R1) => board(EARN_QUEST_ROWS, new Set(done), rel, EARN_OPEN_ORDER);
	const pin = (p: string | null, done: string[], rel: ReadonlySet<Release> = R1) => resolvePin(p, EARN_QUEST_ROWS, new Set(done), view(done, rel), rel);
	it('nothing pinned at birth: the first step; after the first hour: the Stone chain', () => {
		expect(pin(null, [])).toEqual({ kind: 'quest', id: 'ob_dig' });
		expect(pin(null, hour)).toEqual({ kind: 'quest', id: 'stone_stone_polish_learn' });
	});
	it('a pinned quest that is done moves to the next quest', () => {
		expect(pin('quest:ob_dig', ['ob_dig'])).toEqual({ kind: 'quest', id: 'ob_planks' });
	});
	it('in R1 a done pinned Stone learn quest does NOT advance to the R2 make quest (gate 2)', () => {
		// Catches: a "next quest" search over every row: stone_make is not on the R1 board and cannot complete there.
		const done = [...hour, 'stone_stone_polish_learn'];
		expect(pin('quest:stone_stone_polish_learn', done)).toEqual({ kind: 'quest', id: 'wood_wood_graft_learn' });
		expect(pin('quest:stone_stone_polish_learn', done, R12)).toEqual({ kind: 'quest', id: 'stone_make' });
	});
	it('a saved pin of a quest whose release is off is dropped', () => {
		expect(pin('quest:stone_make', hour)).toEqual({ kind: 'quest', id: 'stone_stone_polish_learn' });
		expect(pin('quest:big_dig', hour)).toEqual({ kind: 'quest', id: 'stone_stone_polish_learn' });
	});
	it('a pinned card stays pinned, and he can pin any card', () => {
		expect(pin('card:wood_bark', [])).toEqual({ kind: 'card', id: 'wood_bark' });
	});
	it("'none' means he cleared it: no auto pin", () => {
		expect(pin('none', [])).toBeNull();
	});
	it('an unknown pinned id falls back to auto', () => {
		expect(pin('quest:no_such', [])).toEqual({ kind: 'quest', id: 'ob_dig' });
	});
});

describe('the key rule of a "have" goal is for n === 1 only, and for any block name (gate review F2)', () => {
	const have = (any: string[], n: number) => ({ kind: 'have' as const, any, n });
	it('n = 2: a key at 0 or at 1 does not meet it, a count of 2 does', () => {
		// Catches: the key rule widened to `n <= 2` (a placed block would then count as two).
		const two = have(['oak_planks'], 2);
		expect(goalMet(two, { ...birth(), inv: { oak_planks: 0 } })).toBe(false);
		expect(goalMet(two, { ...birth(), inv: { oak_planks: 1 } })).toBe(false);
		expect(goalMet(two, { ...birth(), inv: { oak_planks: 2 } })).toBe(true);
		// goalMet alone cannot see the widened rule (a key gives progress 1, and 1 < 2): the tracker reads the progress, so pin it.
		expect(haveProgress(two, { oak_planks: 0 })).toBe(0);
		expect(haveProgress(two, { oak_planks: 1 })).toBe(1);
		expect(haveProgress(two, { oak_planks: 2 })).toBe(2);
	});
	it('n = 1 on a block that is not a station: a key at 0 meets it, no key does not (the rule is generic, not limited to stations)', () => {
		const one = have(['glass'], 1);
		expect(goalMet(one, { ...birth(), inv: { glass: 0 } })).toBe(true);
		expect(goalMet(one, { ...birth(), inv: {} })).toBe(false);
		expect(haveProgress(one, { glass: 0 })).toBe(1);
		expect(haveProgress(one, {})).toBe(0);
	});
});

describe('the quest toast (kid strings)', () => {
	it('names one quest, counts several, and passes the kid-string lint for every quest', () => {
		expect(questToastText(['ob_dig'])).toBe('Quest done: Dig!');
		expect(questToastText(['ob_planks'])).toBe('Quest done: Make 8 Planks!');
		expect(questToastText(['ob_dig', 'ob_planks'])).toBe('2 quests done!');
		for (const q of EARN_QUEST_ROWS) {
			expect(questLabel(q.id)).toBe(q.label);
			expect(lintKidString(questToastText([q.id])), q.id).toEqual([]);
		}
		expect(questLabel('no_such')).toBe('');
	});
});
