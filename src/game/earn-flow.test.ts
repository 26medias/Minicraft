import { describe, it, expect } from 'vitest';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { earnWorldFor } from '../data/earn/flag';
import { EARN_BIRTH_KIT } from '../data/earn/quests.earn.data';
import { EARN_ROOT_IDS } from '../data/earn/earn-research';
import { QUEST_RELEASES, earnLoadAction, ensureStats, questStep, runEarnLoad, type EarnLoad } from './earn-flow';
import { QUESTS, QUEST_OPEN_ORDER, board, settle } from './quests';
import { emptyStats } from './stats';
import type { Release } from './quests';
import { Player } from './player';
import { EARN_RECIPES } from '../data/earn/earn';
import { earnCountedNames } from '../data/earn/rule';
import { EARN_ACHIEVEMENT_ROWS } from '../data/earn/achievements.earn.data';
import { applyCraft } from './craft-apply';
import { applyRemoved, tryPlace } from './place';
import { createStickerStep } from './progress';
import { EARN_FIELD_MAX_BYTES, EARN_PLAYER_FIELDS, playerSave, resolvePlayerExtras } from './player-extras';
import { makeLoop } from './test-loop';
import { AIR } from '../data/blocks.data';
import type { VoxelHit } from '../engine/input/raycast';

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
	it('an empty mark `{}` is no mark: an old world gets the gift, a new multiplayer member gets the birth (engine review)', () => {
		// Catches: `earn === undefined` for `earn?.v === undefined`.
		expect(earnLoadAction(load({ hasSave: true }), {})).toBe('gift');
		expect(earnLoadAction(load({ hasSave: true }), { futureKey: 1 })).toBe('gift');
		expect(earnLoadAction(load({ hasSave: true }), { v: 0 })).toBe('none');
		expect(earnLoadAction(load({ hasSave: true }), { v: 1 })).toBe('none');
		expect(earnLoadAction(load({ hasSave: true }), null)).toBe('gift');
		expect(earnLoadAction(load({ hasSave: true }), 7)).toBe('gift');
		const p = oldPlayer();
		p.earn = {};
		expect(runEarnLoad(p, load({ hasSave: true, scan: null }))).toBe('gift');
		expect(p.earn).toEqual({ v: 1 });
		const q = new Player([0, 0, 0]);
		q.earn = {};
		expect(runEarnLoad(q, load({ mp: true, mpExtrasShape: { earn: {} } }))).toBe('birth');
		expect(q.earn).toEqual({ v: 1 });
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

describe('the R2 quests are on with R2 and invisible without it (earn plan 6, Task 6)', () => {
	const r2 = QUESTS.filter((q) => q.release === 'R2');
	const makes = r2.filter((q) => q.goal.some((g) => g.kind === 'made'));
	const doneExcept = (id: string): Set<string> => new Set(QUESTS.filter((q) => q.id !== id).map((q) => q.id));
	const shown = (b: ReturnType<typeof board>): string[] => [...b.firstHour.map((x) => x.id), ...b.chains.map((c) => c.quest.id), ...b.goals.map((g) => g.id)];
	it('R2 holds the 12 make quests and Big Dig, and no other quest', () => {
		// Catches: a quest moved to R2 that does not need a counter, or a counter quest left in R1 (it could never be done).
		expect(r2).toHaveLength(13);
		expect(makes).toHaveLength(12);
		expect(makes.every((q) => q.id.endsWith('_make'))).toBe(true);
		expect(r2.filter((q) => !makes.includes(q)).map((q) => q.id)).toEqual(['big_dig']);
		expect(QUESTS.filter((q) => q.release === 'R1').flatMap((q) => q.goal).every((g) => g.kind !== 'made' && g.kind !== 'mined')).toBe(true);
	});
	it('with R2 on each make quest is the next card of its own chain once the rest is done, and Big Dig is a big goal', () => {
		// Catches: a make quest that the board never shows (a chain that skips it).
		for (const q of makes) {
			const b = board(QUESTS, doneExcept(q.id), QUEST_RELEASES(true), QUEST_OPEN_ORDER);
			expect(b.chains.map((c) => c.quest.id), q.id).toEqual([q.id]);
		}
		const g = board(QUESTS, doneExcept('big_dig'), QUEST_RELEASES(true), QUEST_OPEN_ORDER);
		expect(g.goals.map((x) => x.id)).toEqual(['big_dig']);
	});
	it('with R2 off the board never shows one of the 13', () => {
		// Catches (Review Focus 7): a counter quest on the board of a world that has no counter.
		const hidden = new Set(r2.map((q) => q.id));
		const b = board(QUESTS, new Set(), QUEST_RELEASES(false), QUEST_OPEN_ORDER);
		expect(shown(b).filter((id) => hidden.has(id))).toEqual([]);
		for (const q of makes) expect(shown(board(QUESTS, doneExcept(q.id), QUEST_RELEASES(false), QUEST_OPEN_ORDER)), q.id).toEqual([]);
	});
	it('the board never stalls with R2 on: walk the whole list in the open order', () => {
		// Catches: a quest whose `after` is never done, so a chain stops with quests left.
		const rel = QUEST_RELEASES(true);
		const enabled = QUESTS.filter((q) => rel.has(q.release));
		const done = new Set<string>();
		for (let i = 0; i < enabled.length; i++) {
			const b = board(QUESTS, done, rel, QUEST_OPEN_ORDER);
			const next = b.firstHour.find((x) => x.current)?.id ?? b.chains[0]?.quest.id ?? b.goals[0]?.id;
			expect(next, `step ${i}: done ${done.size} of ${enabled.length}`).toBeDefined();
			done.add(next!);
		}
		expect(done.size).toBe(enabled.length);
	});
	it('Big Dig completes from stats.mined with R2 only, and not from an empty or missing counter', () => {
		const st = (stats?: { mined?: number }) => ({ inv: {}, research: new Set<string>(), tools: { owned: [0, 1, 2], equipped: 2 }, stats });
		const bigDig = QUESTS.find((q) => q.id === 'big_dig')!;
		const need = bigDig.goal.find((g) => g.kind === 'mined')!;
		const n = need.kind === 'mined' ? need.n : 0;
		const done = new Set(bigDig.after);
		expect(settle(QUESTS, done, st({ mined: n }), R12)).toContain('big_dig');
		expect(settle(QUESTS, done, st({ mined: n - 1 }), R12)).not.toContain('big_dig');
		expect(settle(QUESTS, done, st(), R12)).not.toContain('big_dig');
		expect(settle(QUESTS, done, st({ mined: n }), R1)).not.toContain('big_dig');
	});
});

describe('a mine, a craft and a place with R2 off save no R2 key (earn plan 6, Task 6, Review Focus 7)', () => {
	const stone = BLOCK_BY_NAME['stone'].id;
	const dirt = BLOCK_BY_NAME['dirt'].id;
	const base: VoxelHit = { x: 264, y: 38, z: 268, face: 'py', distance: 3 };
	/** One earn world session: load, ensureStats, mine, craft, place, the sticker step; then the save. */
	function session(r2On: boolean) {
		const { loop, world, player } = makeLoop();
		player.flying = true;
		player.position = [264.5, 40, 270.5];
		world.setBlock(264, 38, 268, dirt);
		runEarnLoad(player, load());
		ensureStats(player, r2On);
		const step = r2On ? createStickerStep() : null;
		applyRemoved(player, [stone, stone], 'earn'); // a mine
		const planks = EARN_RECIPES.find((r) => r.id === 'e_oak_planks')!;
		player.inventory = { ...player.inventory, oak_log: 5 };
		expect(applyCraft(player, planks, 'earn', () => {}, 1)).toMatchObject({ ok: true, kind: 'block' }); // a craft
		player.hotbar = [stone, ...Array(8).fill(AIR)];
		player.selected = 0;
		expect(tryPlace({ loop, world, player, hit: base, shift: false, mustMine: 'earn', lampColor: '#ffffff' })).toEqual({ ok: true }); // a place
		step?.(player);
		return { player, save: playerSave(player, 0, 0) };
	}
	it('R2 off: the save has no stats and no stickers, and the player has none', () => {
		// Catches: a counter or a sticker written in a world that is not an R2 world (a stale version-4 client would erase them).
		const { player, save } = session(false);
		expect(player.stats).toBeUndefined();
		expect(player.stickers).toBeUndefined();
		expect('stats' in save).toBe(false);
		expect('stickers' in save).toBe(false);
		expect(JSON.stringify(save)).not.toMatch(/"stats"|"stickers"/);
		expect(save.earn).toEqual({ v: 1 }); // the earn mark and the inventory still save, as before
		expect(save.inventory?.oak_planks).toBe(4);
	});
	it('the same session with R2 on does save them (the control that lets the test above fail)', () => {
		// Catches: an R2-off test that passes only because the helpers never count.
		const { player, save } = session(true);
		expect(player.stats).toMatchObject({ mined: 2, placed: 1, crafted: 4, made: ['oak_planks'] });
		expect(save.stats).toMatchObject({ mined: 2, placed: 1, crafted: 4, made: ['oak_planks'] });
		expect(save.stickers).toEqual(expect.arrayContaining(['mined_1', 'crafted_1']));
	});
});

describe('R2 data fits the API cap and survives a save round trip (earn plan 6, Task 6)', () => {
	const jsonBytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
	const full = () => {
		const p = new Player([0, 0, 0]);
		const made = earnCountedNames();
		p.stats = { mined: 999_999, placed: 999_999, crafted: 999_999, made };
		p.stickers = EARN_ACHIEVEMENT_ROWS.map((r) => r.id);
		p.earn = { v: 1 };
		return { p, made };
	};
	it('the late-game player has 380 made names, 58 stickers, and every field is far under 32768 bytes', () => {
		// Catches: a stats object that grows past the API cap, so the save drops it and he loses his counters.
		const { p, made } = full();
		expect(made).toHaveLength(380);
		expect(p.stickers).toHaveLength(58);
		expect(jsonBytes(p.stats)).toBeLessThan(8000);
		expect(jsonBytes(p.stickers)).toBeLessThan(1500);
		expect(jsonBytes(p.stats)).toBeLessThan(EARN_FIELD_MAX_BYTES);
	});
	it('playerSave writes both fields and resolvePlayerExtras gives them back equal, as copies', () => {
		const { p } = full();
		const save = playerSave(p, 0, 0);
		expect(save.stats).toEqual(p.stats);
		expect(save.stickers).toEqual(p.stickers);
		expect(save.stats).not.toBe(p.stats);
		const back = resolvePlayerExtras(JSON.parse(JSON.stringify(save)), true);
		expect(back.stats).toEqual(p.stats);
		expect(back.stickers).toEqual(p.stickers);
		for (const f of EARN_PLAYER_FIELDS) if (f in save) expect(jsonBytes(save[f as keyof typeof save]), f).toBeLessThan(EARN_FIELD_MAX_BYTES);
	});
});

