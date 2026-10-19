import { describe, it, expect } from 'vitest';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { earnWorldFor } from '../data/earn/flag';
import { EARN_BIRTH_KIT } from '../data/earn/quests.earn.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { QUEST_RELEASES, earnLoadAction, ensureStats, questStep, runEarnLoad, type EarnLoad } from './earn-flow';
import { QUESTS, settle } from './quests';
import { emptyStats } from './stats';
import type { Release } from './quests';
import { Player } from './player';

const R1: ReadonlySet<Release> = new Set<Release>(['R1']);
const R12: ReadonlySet<Release> = new Set<Release>(['R1', 'R2']);
const HOUR = ['ob_dig', 'ob_planks', 'ob_bench', 'ob_wood_pick', 'ob_cobble', 'ob_furnace', 'ob_bricks', 'ob_stone_pick', 'ob_glass'];
const scan = () => new Map<string, number>([['bricks', 5], ['glass', 40]]);
const load = (over: Partial<EarnLoad> = {}): EarnLoad => ({ earnOn: true, mp: false, hasSave: false, scan: null, ...over });
const oldPlayer = (): Player => {
	const p = new Player([0, 0, 0]);
	p.hotbar = [BLOCK_BY_NAME['dirt'].id, BLOCK_BY_NAME['bricks'].id, 0, 0, 0, 0, 0, 0, 0];
	p.inventory = { dirt: 3 };
	p.research = new Set(['build_t']);
	return p;
};

describe('runEarnLoad: what happens at world load', () => {
	it('(a) a new earn world, solo: birth, and the player holds the kit', () => {
		const p = new Player([0, 0, 0]);
		expect(runEarnLoad(p, load())).toBe('birth');
		expect(p.inventory).toEqual({ ...EARN_BIRTH_KIT });
		expect([...p.research].sort()).toEqual([...EARN_ROOT_IDS].sort());
		expect(p.earn).toEqual({ v: 1 });
	});
	it('(b) an old earn world with no mark: the gift, from the scan, and the mark is set', () => {
		const p = oldPlayer();
		expect(runEarnLoad(p, load({ hasSave: true, scan }))).toBe('gift');
		expect(p.inventory.bricks).toBe(16); // the hotbar rule: 16
		expect(p.inventory.glass).toBe(16); // min(16, 40)
		expect(p.inventory.dirt).toBe(3); // a key is never overwritten
		expect(p.earn).toEqual({ v: 1 });
		expect(p.quests).toBeUndefined();
	});
	it('(c) an earn world with the mark: nothing changes', () => {
		const p = oldPlayer();
		p.earn = { v: 1 };
		const before = JSON.stringify({ i: p.inventory, r: [...p.research], h: p.hotbar, e: p.earn });
		expect(runEarnLoad(p, load({ hasSave: true, scan }))).toBe('none');
		expect(JSON.stringify({ i: p.inventory, r: [...p.research], h: p.hotbar, e: p.earn })).toBe(before);
	});
	it('(d) a world that is not an earn world is untouched, whatever the other inputs are (Review Focus 4)', () => {
		for (const l of [load({ earnOn: false }), load({ earnOn: false, hasSave: true, scan }), load({ earnOn: false, mp: true, mpExtrasShape: {} })]) {
			const p = oldPlayer();
			const before = JSON.stringify({ i: p.inventory, r: [...p.research], h: p.hotbar, e: p.earn, q: p.quests, s: p.stats });
			expect(runEarnLoad(p, l)).toBe('none');
			expect(JSON.stringify({ i: p.inventory, r: [...p.research], h: p.hotbar, e: p.earn, q: p.quests, s: p.stats })).toBe(before);
			expect(p.earn).toBeUndefined();
		}
	});
	it('(e) a multiplayer second member (extras with no hotbar, inventory or earn): birth, not a gift (Review Focus 3)', () => {
		const p = new Player([0, 0, 0]);
		expect(runEarnLoad(p, load({ mp: true, mpExtrasShape: {} }))).toBe('birth');
		expect(p.inventory).toEqual({ ...EARN_BIRTH_KIT });
	});
	it('a multiplayer member who has an inventory but no mark gets the gift with no scan (hotbar blocks only)', () => {
		const p = oldPlayer();
		expect(runEarnLoad(p, load({ mp: true, mpExtrasShape: { hotbar: [1], inventory: {} }, scan: null }))).toBe('gift');
		expect(p.inventory.bricks).toBe(16);
		expect(p.inventory.glass).toBeUndefined();
	});
	it('earnLoadAction takes the player mark as its second argument', () => {
		expect(earnLoadAction(load({ hasSave: true }), undefined)).toBe('gift');
		expect(earnLoadAction(load({ hasSave: true }), { v: 1 })).toBe('none');
		expect(earnLoadAction(load(), undefined)).toBe('birth');
	});
	it('worldgen 1 and 2 are not earn worlds, so the load does nothing (Review Focus 4)', () => {
		// Catches: `earnOn` computed from the saved flag alone.
		for (const gen of [1, 2]) {
			const earnOn = earnWorldFor(true, true, gen);
			expect(earnLoadAction(load({ earnOn }), undefined)).toBe('none');
			expect(earnLoadAction(load({ earnOn, hasSave: true }), undefined)).toBe('none');
		}
		expect(earnLoadAction(load({ earnOn: earnWorldFor(true, true, 3) }), undefined)).toBe('birth');
		expect(earnLoadAction(load({ earnOn: earnWorldFor(false, true, 3) }), undefined)).toBe('none');
	});
});

describe('questStep: latching over three steps (Review Focus 5)', () => {
	it('(f) returns only the NEW ids, merges them, and never undoes a quest when he spends the blocks', () => {
		const p = new Player([0, 0, 0]);
		runEarnLoad(p, load());
		p.inventory = { ...p.inventory, stone: 10 };
		expect(questStep(p, R1)).toEqual(['ob_dig']);
		expect(p.quests?.done).toEqual(['ob_dig']);
		p.inventory = { ...p.inventory, oak_planks: 8 };
		expect(questStep(p, R1)).toEqual(['ob_planks']); // only the new id, not the whole list
		expect(p.quests?.done).toEqual(['ob_dig', 'ob_planks']);
		p.inventory = {}; // he spent everything
		expect(questStep(p, R1)).toEqual([]);
		expect(p.quests?.done).toEqual(['ob_dig', 'ob_planks']);
	});
	it('a stale list assigned between steps is repaired through the union, and the pin is kept', () => {
		const p = new Player([0, 0, 0]);
		runEarnLoad(p, load());
		p.inventory = { stone: 10, oak_planks: 8 };
		questStep(p, R1);
		expect(p.quests?.done).toEqual(['ob_dig', 'ob_planks']);
		p.quests = { done: ['ob_dig'], pinned: 'card:wood_bark' }; // a stale copy: shorter than what he had
		expect(questStep(p, R1)).toEqual(['ob_planks']); // the bag still meets it
		expect(p.quests?.done).toEqual(['ob_dig', 'ob_planks']);
		expect(p.quests?.pinned).toBe('card:wood_bark');
	});
	it('a step with nothing new does not touch player.quests (no new save key)', () => {
		const p = new Player([0, 0, 0]);
		runEarnLoad(p, load());
		expect(questStep(p, R1)).toEqual([]);
		expect(p.quests).toBeUndefined();
	});
	it('(g) stats reach settle: R1 never completes a made quest; R1 and R2 do', () => {
		const make = (): Player => {
			const p = new Player([0, 0, 0]);
			p.research = new Set([...EARN_ROOT_IDS, 'stone_polish']);
			p.quests = { done: [...HOUR, 'stone_stone_polish_learn'] };
			p.stats = { made: ['polished_granite'] };
			return p;
		};
		const a = make();
		expect(questStep(a, R1)).toEqual([]);
		expect(a.quests?.done).not.toContain('stone_make');
		const b = make();
		expect(questStep(b, R12)).toEqual(['stone_make']);
		expect(b.quests?.done).toContain('stone_make');
	});
});

describe('ensureStats (earn plan 6, Task 2)', () => {
	it('creates empty stats only when R2 is on and the player has none', () => {
		const p = new Player([0, 0, 0]);
		ensureStats(p, true);
		expect(p.stats).toEqual(emptyStats());
	});
	it('never replaces stats that exist, and does not touch the object', () => {
		const p = new Player([0, 0, 0]);
		const mine = { mined: 7, made: ['glass'], extra: 1 };
		p.stats = mine;
		ensureStats(p, true);
		expect(p.stats).toBe(mine);
		expect(p.stats).toEqual({ mined: 7, made: ['glass'], extra: 1 });
	});
	it('does nothing when R2 is off: no stats key (Review Focus 7)', () => {
		// Catches: a counter object made in a world that is not an R2 world (it would reach the save).
		const p = new Player([0, 0, 0]);
		ensureStats(p, false);
		expect(p.stats).toBeUndefined();
		const mine = { mined: 3 };
		p.stats = mine;
		ensureStats(p, false);
		expect(p.stats).toBe(mine); // a stats that exists is left as it is, not removed
	});
	it('gives each player its own object', () => {
		const a = new Player([0, 0, 0]);
		const b = new Player([0, 0, 0]);
		ensureStats(a, true);
		ensureStats(b, true);
		expect(a.stats).not.toBe(b.stats);
		expect(a.stats!.made).not.toBe(b.stats!.made);
	});
});

describe('QUEST_RELEASES (earn plan 6, Task 2)', () => {
	it('is R1 alone with R2 off, and R1 and R2 with R2 on', () => {
		expect([...QUEST_RELEASES(false)]).toEqual(['R1']);
		expect([...QUEST_RELEASES(true)].sort()).toEqual(['R1', 'R2']);
	});
	it('returns the same set each time (main.ts passes it on every sync)', () => {
		expect(QUEST_RELEASES(true)).toBe(QUEST_RELEASES(true));
		expect(QUEST_RELEASES(false)).toBe(QUEST_RELEASES(false));
	});
});

describe('a made quest completes from stats.made and never from the inventory (earn plan 6, Review Focus 1)', () => {
	const state = (over: { stats?: { made?: string[]; mined?: number }; inv?: Record<string, number> }) => ({
		inv: over.inv ?? {},
		research: new Set([...EARN_ROOT_IDS, 'stone_polish']),
		tools: { owned: [0, 1, 2], equipped: 2 },
		stats: over.stats,
	});
	const done = new Set([...HOUR, 'stone_stone_polish_learn']);
	it('polished granite in the bag and no stats: stone_make stays open, with R1 and with R2', () => {
		// Catches: a made quest counted from the inventory (a mined, gifted or cheated block would complete it).
		const s = state({ inv: { polished_granite: 5 } });
		expect(settle(QUESTS, done, s, R1)).not.toContain('stone_make');
		expect(settle(QUESTS, done, s, R12)).not.toContain('stone_make');
	});
	it('polished granite in the bag and stats with no made: stays open', () => {
		expect(settle(QUESTS, done, state({ inv: { polished_granite: 5 }, stats: emptyStats() }), R12)).not.toContain('stone_make');
	});
	it('stats.made with polished_granite completes it, with R2 only', () => {
		const s = state({ stats: { made: ['polished_granite'] } });
		expect(settle(QUESTS, done, s, R12)).toContain('stone_make');
		expect(settle(QUESTS, done, s, R1)).not.toContain('stone_make');
	});
	it('every R2 quest is a made or mined quest, so R1 can never complete one', () => {
		const r2 = QUESTS.filter((q) => q.release === 'R2');
		expect(r2.length).toBe(13); // the 12 "make one" quests and Big Dig
		const everything = { inv: { stone: 999 }, research: new Set(['x']), tools: { owned: [0], equipped: 0 }, stats: { mined: 1e6, made: ['glass'] } };
		for (const q of r2) expect(settle([q], new Set(q.after), everything, R1), q.id).toEqual([]);
	});
});
