// The sticker engine (earn-every-block plan 6, Task 3). The tests use the REAL rows of the earn data.
import { describe, it, expect } from 'vitest';
import { EARN_ACHIEVEMENT_ROWS } from '../data/earn/achievements.earn.data';
import { EARN_RESEARCH_ROWS } from '../data/earn/research.earn.data';
import { EARN_BRANCHES } from '../data/earn/branches.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { EARN_NEVER_GENERATED, earnCountedNames } from '../data/earn/rule';
import type { EarnAchievementRow, EarnRule } from '../data/earn/types';
import { CORE_RESEARCH } from '../data/research.data';
import { birthState } from './earn-birth';
import { QUESTS } from './quests';
import { createStickerStep, evaluateStickers, mergeStickers, STICKERS, STICKER_RESEARCH, type ProgressState, type StickerPlayer } from './progress';
import { emptyStats } from './stats';

const HAND = { owned: [0], equipped: 0 };
const NONE: ReadonlySet<string> = new Set();
const PAID = EARN_RESEARCH_ROWS.filter((r) => r.needs.length > 0);
const row = (id: string): EarnAchievementRow => EARN_ACHIEVEMENT_ROWS.find((r) => r.id === id)!;
const eval1 = (s: ProgressState, earned: ReadonlySet<string> = NONE): string[] => evaluateStickers(EARN_ACHIEVEMENT_ROWS, EARN_RESEARCH_ROWS, s, earned);
const state = (over: Partial<ProgressState> = {}): ProgressState => ({ inv: {}, research: new Set(EARN_ROOT_IDS), tools: HAND, ...over });
const has = (s: ProgressState, id: string): boolean => eval1(s).includes(id);

describe('the data the engine reads', () => {
	it('58 stickers and 54 research cards, 51 of them paid, with at least one paid card in every branch', () => {
		// Catches: a branch with no paid card (its Master sticker would be earned at birth, with nothing to learn).
		expect(EARN_ACHIEVEMENT_ROWS.length).toBe(58);
		expect(EARN_RESEARCH_ROWS.length).toBe(54);
		expect(PAID.length).toBe(54 - EARN_ROOT_IDS.length);
		for (const b of EARN_BRANCHES) expect(PAID.filter((r) => r.branch === b.id).length, b.id).toBeGreaterThan(0);
	});
	it('the module exports the same rows', () => {
		expect(STICKERS).toBe(EARN_ACHIEVEMENT_ROWS);
		expect(STICKER_RESEARCH).toBe(EARN_RESEARCH_ROWS);
	});
});

describe('nothing is earned at birth (Review Focus 3)', () => {
	it('the birth state with empty stats earns no sticker', () => {
		const b = birthState();
		expect(eval1({ inv: b.inventory, research: new Set(b.research), tools: HAND, stats: emptyStats() })).toEqual([]);
		expect(eval1({ inv: b.inventory, research: new Set(b.research), tools: HAND })).toEqual([]);
	});
	it('an empty state earns nothing, and no rule is met by an empty bag, no research and no stats', () => {
		expect(eval1({ inv: {}, research: new Set(), tools: HAND })).toEqual([]);
	});
});

describe('pickaxe', () => {
	it('earns pick_3 with tier 3 and not with tier 2', () => {
		expect(has(state({ tools: { owned: [0, 1, 2, 3], equipped: 3 } }), 'pick_3')).toBe(true);
		expect(has(state({ tools: { owned: [0, 1, 2], equipped: 2 } }), 'pick_3')).toBe(false);
	});
	it('a higher tier earns every lower tier sticker (>=, not ===), and not the higher ones', () => {
		// Catches (gate 2 mutant): `===` for the tier. A cheat can give tier 5 with none of the lower ones in `owned`.
		const got = eval1(state({ tools: { owned: [0, 5], equipped: 5 } }));
		for (const t of [1, 2, 3, 4, 5]) expect(got, `pick_${t}`).toContain(`pick_${t}`);
		for (const t of [6, 7]) expect(got, `pick_${t}`).not.toContain(`pick_${t}`);
	});
});

describe('branch', () => {
	const wood = PAID.filter((r) => r.branch === 'wood').map((r) => r.id);
	it('earns master_wood with every paid wood card, and not with one missing', () => {
		expect(has(state({ research: new Set([...EARN_ROOT_IDS, ...wood]) }), 'master_wood')).toBe(true);
		expect(has(state({ research: new Set([...EARN_ROOT_IDS, ...wood.slice(1)]) }), 'master_wood')).toBe(false);
	});
	it('the free roots do not count: all paid cards but one, with the roots, is one step short', () => {
		expect(wood.length).toBeGreaterThan(1);
		expect(has(state({ research: new Set([...EARN_ROOT_IDS, ...wood.slice(0, -1)]) }), 'master_wood')).toBe(false);
	});
	it('the Wide Placing cards and unknown ids are never needed and never earn anything', () => {
		const r = new Set([...EARN_ROOT_IDS, ...wood, ...CORE_RESEARCH.map((c) => c.id), 'some_pack_card']);
		const got = eval1(state({ research: r }));
		expect(got).toContain('master_wood');
		expect(got).not.toContain('master_stone');
	});
});

describe('scholar', () => {
	it('earns scholar_10 with 10 paid cards and not with 9', () => {
		expect(has(state({ research: new Set([...EARN_ROOT_IDS, ...PAID.slice(0, 10).map((r) => r.id)]) }), 'scholar_10')).toBe(true);
		expect(has(state({ research: new Set([...EARN_ROOT_IDS, ...PAID.slice(0, 9).map((r) => r.id)]) }), 'scholar_10')).toBe(false);
	});
	it('scholar_all needs every paid card', () => {
		expect(has(state({ research: new Set(EARN_RESEARCH_ROWS.map((r) => r.id)) }), 'scholar_all')).toBe(true);
		expect(has(state({ research: new Set([...EARN_ROOT_IDS, ...PAID.slice(1).map((r) => r.id)]) }), 'scholar_all')).toBe(false);
	});
	it('counts only paid cards: the 3 roots and the 4 shape cards earn nothing', () => {
		// Catches (Review Focus 3, mutant): scholar counting the roots (scholar_1 would be earned at birth).
		const roots = EARN_ROOT_IDS;
		expect(roots.length).toBe(3);
		const r = new Set([...roots, ...CORE_RESEARCH.map((c) => c.id)]);
		expect(r.size).toBe(7);
		expect(eval1(state({ research: r }))).toEqual([]);
		expect(has(state({ research: new Set([...r, PAID[0].id]) }), 'scholar_1')).toBe(true);
	});
});

describe('collect', () => {
	const copper = row('col_copper').rule as Extract<EarnRule, { kind: 'collect' }>;
	const names = copper.blocks as string[];
	it('earns col_copper with a key for each of the 4 ages, and not with one missing', () => {
		expect(has(state({ inv: Object.fromEntries(names.map((n) => [n, 3])) }), 'col_copper')).toBe(true);
		expect(has(state({ inv: Object.fromEntries(names.slice(1).map((n) => [n, 3])) }), 'col_copper')).toBe(false);
	});
	it('a key at count 0 still counts (he held it once)', () => {
		// Catches (gate 2 mutant): `inv[name] > 0` instead of "the key exists".
		expect(has(state({ inv: Object.fromEntries(names.map((n) => [n, 0])) }), 'col_copper')).toBe(true);
	});
	it('an entry that is an array accepts either name: iron or deepslate iron', () => {
		expect(has(state({ inv: { deepslate_iron_ore: 1 } }), 'first_iron')).toBe(true);
		expect(has(state({ inv: { iron_ore: 1 } }), 'first_iron')).toBe(true);
		expect(has(state({ inv: { gold_ore: 1 } }), 'first_iron')).toBe(false);
	});
	it('either ore variant earns the diamond sticker (the plain one is never generated)', () => {
		expect(has(state({ inv: { deepslate_diamond_ore: 1 } }), 'first_diamond')).toBe(true);
		expect(has(state({ inv: { diamond_ore: 1 } }), 'first_diamond')).toBe(true);
		expect(has(state({ inv: { diamond_block: 1 } }), 'first_diamond')).toBe(false);
	});
	it('the Ore Hunter needs one of each of the 8 ores, either variant', () => {
		const rule = row('col_ores').rule as Extract<EarnRule, { kind: 'collect' }>;
		const inv = Object.fromEntries((rule.blocks as string[][]).map((e) => [e[1], 1])); // the deepslate variant of each
		expect(has(state({ inv }), 'col_ores')).toBe(true);
		const short = { ...inv };
		delete short[(rule.blocks as string[][])[0][1]];
		expect(has(state({ inv: short }), 'col_ores')).toBe(false);
	});
	it('an inherited object key is not a held block', () => {
		// Catches: `name in inv` for a name such as "constructor"; no sticker asks for one, so this proves the key test is an own-key test.
		const inv = Object.create({ copper_block: 1, exposed_copper: 1, weathered_copper: 1, oxidized_copper: 1 }) as Record<string, number>;
		expect(has(state({ inv }), 'col_copper')).toBe(false);
	});
});

describe('variety', () => {
	const names = earnCountedNames();
	const held = (n: number): Record<string, number> => Object.fromEntries(names.slice(0, n).map((x) => [x, 0]));
	it('earns var_50 with 50 earn names with a key and not with 49', () => {
		expect(has(state({ inv: held(50) }), 'var_50')).toBe(true);
		expect(has(state({ inv: held(49) }), 'var_50')).toBe(false);
	});
	it('water, lava and names that are not earn-counted add nothing', () => {
		// Catches (gate 2 mutant): variety counting every inventory key.
		const inv = { ...held(49), water: 5, lava: 2, bedrock: 1, not_a_block: 3, treasure_block: 1, air: 1 };
		expect(Object.keys(inv).length).toBeGreaterThan(50);
		expect(has(state({ inv }), 'var_50')).toBe(false);
		expect(has(state({ inv: { ...inv, [names[49]]: 1 } }), 'var_50')).toBe(true);
	});
	it('var_150 and var_300 follow the same count', () => {
		expect(has(state({ inv: held(150) }), 'var_150')).toBe(true);
		expect(has(state({ inv: held(149) }), 'var_150')).toBe(false);
		expect(names.length).toBeGreaterThanOrEqual(300);
		expect(has(state({ inv: held(300) }), 'var_300')).toBe(true);
		expect(has(state({ inv: held(299) }), 'var_300')).toBe(false);
	});
});

describe('counter', () => {
	it('earns placed_100 at 100 and 101 and not at 99', () => {
		expect(has(state({ stats: { placed: 100 } }), 'placed_100')).toBe(true);
		expect(has(state({ stats: { placed: 101 } }), 'placed_100')).toBe(true);
		expect(has(state({ stats: { placed: 99 } }), 'placed_100')).toBe(false);
	});
	it('each stat reads its own counter', () => {
		const s = state({ stats: { mined: 1000 } });
		expect(eval1(s).filter((id) => id.startsWith('placed_') || id.startsWith('crafted_'))).toEqual([]);
		expect(eval1(s)).toEqual(expect.arrayContaining(['mined_1', 'mined_1000']));
		expect(has(state({ stats: { crafted: 50 } }), 'crafted_50')).toBe(true);
	});
	it('no stats, an empty stats, a missing key or a bad value earns nothing', () => {
		for (const stats of [undefined, {}, emptyStats(), { mined: '5000' as unknown as number }, { placed: Number.NaN }]) expect(eval1(state({ stats })), JSON.stringify(stats)).toEqual([]);
	});
});

describe('made (Review Focus 1)', () => {
	it('first_glass is earned by stats.made containing glass', () => {
		expect(has(state({ stats: { made: ['glass'] } }), 'first_glass')).toBe(true);
		expect(has(state({ stats: { made: ['bricks'] } }), 'first_glass')).toBe(false);
	});
	it('first_glass is NOT earned by glass in the bag, by stats.mined or by the counters alone', () => {
		// Catches (mutant): a made sticker that reads the inventory; a mined, gifted or cheated block would earn it.
		expect(has(state({ inv: { glass: 4 } }), 'first_glass')).toBe(false);
		expect(has(state({ inv: { glass: 4 }, stats: emptyStats() }), 'first_glass')).toBe(false);
		expect(has(state({ stats: { mined: 99999, placed: 99999, crafted: 99999 } }), 'first_glass')).toBe(false);
	});
	it('a made list that is not an array earns nothing and does not throw', () => {
		expect(has(state({ stats: { made: 'glass' as unknown as string[] } }), 'first_glass')).toBe(false);
	});
});

describe('every sticker can be earned (Review Focus 3)', () => {
	/** The smallest state that meets one rule. */
	function stateFor(rule: EarnRule): ProgressState {
		switch (rule.kind) {
			case 'pickaxe': return state({ tools: { owned: [0, rule.tier], equipped: rule.tier } });
			case 'branch': return state({ research: new Set([...EARN_ROOT_IDS, ...PAID.filter((r) => r.branch === rule.branch).map((r) => r.id)]) });
			case 'scholar': return state({ research: new Set([...EARN_ROOT_IDS, ...(rule.n === 'all' ? PAID : PAID.slice(0, rule.n)).map((r) => r.id)]) });
			case 'collect': return state({ inv: Object.fromEntries(rule.blocks.map((e) => [Array.isArray(e) ? e[0] : e, 0])) });
			case 'variety': return state({ inv: Object.fromEntries(earnCountedNames().slice(0, rule.n).map((n) => [n, 0])) });
			case 'counter': return state({ stats: { [rule.stat]: rule.n } });
			case 'made': return state({ stats: { made: [rule.block] } });
		}
	}
	for (const r of EARN_ACHIEVEMENT_ROWS) {
		it(`${r.id} is earned by the state that meets its rule`, () => {
			expect(eval1(stateFor(r.rule))).toContain(r.id);
		});
	}
	it('the 7 kinds are all used by the data', () => {
		expect(new Set(EARN_ACHIEVEMENT_ROWS.map((r) => r.rule.kind))).toEqual(new Set(['pickaxe', 'branch', 'scholar', 'collect', 'variety', 'counter', 'made']));
	});
	it('a collect rule never needs a never-generated ore alone (it has a twin to mine)', () => {
		for (const r of EARN_ACHIEVEMENT_ROWS) {
			if (r.rule.kind !== 'collect') continue;
			for (const e of r.rule.blocks) {
				const entry = Array.isArray(e) ? e : [e];
				expect(entry.some((n) => !EARN_NEVER_GENERATED.includes(n)), `${r.id}: ${entry.join('/')}`).toBe(true);
			}
		}
	});
	it('a made rule names a block that a recipe makes', async () => {
		const { EARN_RECIPE_ROWS } = await import('../data/earn/recipes.earn.data');
		const made = new Set(EARN_RECIPE_ROWS.map((r) => r.out));
		for (const r of EARN_ACHIEVEMENT_ROWS) if (r.rule.kind === 'made') expect(made.has(r.rule.block), r.id).toBe(true);
	});
});

describe('evaluateStickers returns only new ids, in data order, and changes nothing', () => {
	it('an earned id is not returned again', () => {
		const s = state({ stats: { mined: 1 } });
		expect(eval1(s)).toEqual(['mined_1']);
		expect(eval1(s, new Set(['mined_1']))).toEqual([]);
	});
	it('the ids come in the order of the rows', () => {
		const s = state({ tools: { owned: [0, 3], equipped: 3 }, stats: { mined: 1, placed: 100, crafted: 1 } });
		const got = eval1(s);
		const order = EARN_ACHIEVEMENT_ROWS.map((r) => r.id);
		expect(got).toEqual([...got].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
		expect(got.length).toBeGreaterThan(5);
	});
	it('does not change `earned` or the state', () => {
		const earned = new Set(['mined_1']);
		const s = state({ inv: { stone: 1 }, stats: { mined: 5, made: ['glass'] } });
		const before = JSON.stringify([s.inv, [...s.research], s.tools, s.stats]);
		eval1(s, earned);
		expect([...earned]).toEqual(['mined_1']);
		expect(JSON.stringify([s.inv, [...s.research], s.tools, s.stats])).toBe(before);
	});
});

describe('mergeStickers latches', () => {
	it('keeps the existing ids when the fresh list is empty (a stale list never shrinks)', () => {
		expect(mergeStickers(['a', 'b'], [])).toEqual(['a', 'b']);
	});
	it('starts from nothing', () => {
		expect(mergeStickers(undefined, ['x'])).toEqual(['x']);
		expect(mergeStickers(undefined, [])).toEqual([]);
	});
	it('is a union: no id twice, unknown ids kept, order kept', () => {
		expect(mergeStickers(['a', 'unknown_future_id'], ['b', 'a'])).toEqual(['a', 'unknown_future_id', 'b']);
	});
	it('does not change its arguments', () => {
		const existing = ['a'];
		mergeStickers(existing, ['b']);
		expect(existing).toEqual(['a']);
	});
});

describe('createStickerStep: the evaluation with a memory', () => {
	const player = (over: Partial<StickerPlayer> = {}): StickerPlayer => ({ inventory: {}, research: new Set(EARN_ROOT_IDS), tools: HAND, stats: undefined, stickers: undefined, ...over });
	it('awards, merges and returns the new ids, then returns nothing for the same objects', () => {
		const step = createStickerStep();
		const p = player({ stats: { mined: 1 } });
		expect(step(p)).toEqual(['mined_1']);
		expect(p.stickers).toEqual(['mined_1']);
		expect(step(p)).toEqual([]);
		expect(p.stickers).toEqual(['mined_1']);
	});
	it('evaluates again when the stats object is replaced, and awards only the new sticker', () => {
		const step = createStickerStep();
		const p = player({ stats: { mined: 1 } });
		step(p);
		p.stats = { mined: 1, placed: 100 };
		expect(step(p)).toEqual(['placed_100']);
		expect(p.stickers).toEqual(['mined_1', 'placed_100']);
	});
	it('evaluates again for a new inventory, new tools and new research', () => {
		const step = createStickerStep();
		const p = player();
		expect(step(p)).toEqual([]);
		p.inventory = { iron_ore: 0 };
		expect(step(p)).toEqual(['first_iron']);
		p.tools = { owned: [0, 1], equipped: 1 };
		expect(step(p)).toEqual(['pick_1']);
		p.research = new Set([...p.research, PAID[0].id]);
		expect(step(p)).toEqual(['scholar_1']);
	});
	it('skips the evaluation when nothing changed (the cost guard)', () => {
		// Catches: the step running on every call. A stats object that is changed in place is NOT seen: every change in the game replaces it.
		const step = createStickerStep();
		const p = player({ stats: { mined: 0 } });
		step(p);
		(p.stats as { mined: number }).mined = 5; // an in-place change: skipped on purpose
		expect(step(p)).toEqual([]);
		p.stats = { mined: 5 };
		expect(step(p)).toEqual(['mined_1']);
	});
	it('sees a research set that grew in place (compared by size too)', () => {
		const step = createStickerStep();
		const p = player();
		step(p);
		(p.research as Set<string>).add(PAID[0].id);
		expect(step(p)).toEqual(['scholar_1']);
	});
	it('a stale shorter stickers list assigned from outside is repaired by the union', () => {
		const step = createStickerStep();
		const p = player({ stats: { mined: 1, placed: 100 } });
		step(p);
		expect(p.stickers).toEqual(['placed_100', 'mined_1']); // data order: Building comes before Digging
		p.stickers = ['mined_1']; // a stale copy
		expect(step(p)).toEqual(['placed_100']);
		expect(p.stickers).toEqual(['mined_1', 'placed_100']); // the union keeps the old list first
	});
	it('a step with nothing new does not give the player a stickers key', () => {
		const step = createStickerStep();
		const p = player();
		expect(step(p)).toEqual([]);
		expect(p.stickers).toBeUndefined();
	});
	it('a step never changes the stats, the inventory, the research or the quests', () => {
		const step = createStickerStep();
		const p = player({ stats: { mined: 1, made: ['glass'] }, inventory: { stone: 3 } });
		const before = JSON.stringify([p.stats, p.inventory, [...p.research], p.tools]);
		step(p);
		expect(JSON.stringify([p.stats, p.inventory, [...p.research], p.tools])).toBe(before);
	});
	it('a burst of many stickers at once (an old world, a cheat) is returned in one list', () => {
		const step = createStickerStep();
		const p = player({ stats: { mined: 99999, placed: 99999, crafted: 99999 }, tools: { owned: [0, 7], equipped: 7 } });
		expect(step(p).length).toBeGreaterThanOrEqual(12);
	});
	it('a sticker is not a quest and a quest is not a sticker: the two lists use different ids', () => {
		const quest = new Set(QUESTS.map((q) => q.id));
		for (const r of EARN_ACHIEVEMENT_ROWS) expect(quest.has(r.id), r.id).toBe(false);
	});
});
