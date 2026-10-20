import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { EARN_FIELD_MAX_BYTES, EARN_PLAYER_FIELDS, playerSave, resolvePlayerExtras } from './player-extras';
import { Player } from './player';
import type { EarnQuests, PlayerSave } from '../persistence/adapter';
import { QUEST_RELEASES, questStep } from './earn-flow';
import { QUESTS } from './quests';
import { trackerPin } from '../ui/quest-model';

const BASE: PlayerSave = { x: 0, y: 60, z: 0, yaw: 0, pitch: 0, hotbar: [1], selected: 0 };
const VALUE = {
	stats: { mined: 12, made: ['glass'], futureKey: { deep: 1 } },
	stickers: ['pick_1', 'pick_2'],
	quests: { done: ['ob_dig'], pinned: null, futureKey: 1 },
	earn: { v: 1, futureKey: true },
};
const EMPTY = { stats: {}, stickers: [], quests: {}, earn: {} };
const junk = (extra: Record<string, unknown>) => ({ ...BASE, ...extra }) as unknown as PlayerSave;
/** A plain object whose JSON text is exactly `bytes` long: `{"a":"xxx"}` is 8 bytes of frame. */
const recordOfBytes = (bytes: number) => ({ a: 'x'.repeat(bytes - 8) });
/** A list of strings whose JSON text is exactly `bytes` long (`["..."]` is 4 bytes of frame). */
const stickersOfBytes = (bytes: number) => ['y'.repeat(bytes - 4)];
const bad2 = () => ['a', 7, 'a', null, 'b'];
const OVER = (f: (typeof EARN_PLAYER_FIELDS)[number], bytes: number) => (f === 'stickers' ? stickersOfBytes(bytes) : recordOfBytes(bytes));

describe('resolvePlayerExtras keeps the earn fields', () => {
	for (const f of EARN_PLAYER_FIELDS) {
		it(`keeps ${f}, unknown keys inside it, as a copy`, () => {
			// Catches: a resolve that forgets the field (one test per field: remove one from the gate and this goes red).
			const r = resolvePlayerExtras(junk({ [f]: VALUE[f] }), true);
			expect(r[f]).toEqual(VALUE[f]);
			expect(r[f]).not.toBe(VALUE[f]);
		});

		it(`omits ${f} when the save has none, so an old world resolves to the old extras`, () => {
			const r = resolvePlayerExtras(BASE, false);
			expect(f in r).toBe(false);
			expect(r).toEqual({ inventory: {}, tools: { owned: [0], equipped: 0 }, mustMine: false });
		});

		it(`keeps an empty value of ${f}`, () => {
			// Catches: a truthiness test (an empty record is a value, not "never had one"), and a stricter shape check on `earn`.
			expect(resolvePlayerExtras(junk({ [f]: EMPTY[f] }), true)[f]).toEqual(EMPTY[f]);
		});

		it(`drops a ${f} of the wrong shape`, () => {
			for (const bad of ['text', 7, true, null]) expect(f in resolvePlayerExtras(junk({ [f]: bad }), true), `${f}=${String(bad)}`).toBe(false);
		});

		it(`${f}: exactly 32768 bytes is kept and 32769 is dropped (Review Focus 2)`, () => {
			// Catches: a cap one byte off (a 400 the client would retry for ever), no cap, and `>=` for `>`.
			expect(f in resolvePlayerExtras(junk({ [f]: OVER(f, 32768) }), true), 'at the cap').toBe(true);
			expect(f in resolvePlayerExtras(junk({ [f]: OVER(f, 32769) }), true), 'over the cap').toBe(false);
		});
	}

	it('the cap counts bytes, not characters', () => {
		// Catches: JSON.stringify(v).length. 20000 two-byte letters are 20000 characters and about 40000 bytes: the API would answer 400.
		expect('stats' in resolvePlayerExtras(junk({ stats: { a: 'é'.repeat(20000) } }), true)).toBe(false);
	});

	it('keeps only strings in stickers, once each', () => {
		expect(resolvePlayerExtras(junk({ stickers: ['a', 'a', 3, 'b', null] }), true).stickers).toEqual(['a', 'b']);
	});

	describe('a corrupt value inside quests or stats is dropped, and the rest is kept (engine review: `pinned: 123` and `done: 5` threw in syncHotbar)', () => {
		const quests = (q: Record<string, unknown>) => resolvePlayerExtras(junk({ quests: q }), true).quests as Record<string, unknown>;
		const stats = (st: Record<string, unknown>) => resolvePlayerExtras(junk({ stats: st }), true).stats as Record<string, unknown>;
		it('quests.pinned is kept only as a string or null', () => {
			expect('pinned' in quests({ pinned: 123, done: ['a'] })).toBe(false);
			expect(quests({ pinned: 123, done: ['a'] }).done).toEqual(['a']);
			expect(quests({ pinned: 'quest:ob_dig' }).pinned).toBe('quest:ob_dig');
			expect(quests({ pinned: null }).pinned).toBeNull();
			expect(quests({ pinned: '' }).pinned).toBe('');
			for (const bad of [123, {}, [], true, ['quest:a']]) expect('pinned' in quests({ pinned: bad, done: [] }), String(JSON.stringify(bad))).toBe(false);
		});
		it('quests.done is kept only as an array of strings, once each', () => {
			for (const bad of [5, {}, true, 'ob_dig', null]) expect('done' in quests({ done: bad, pinned: null }), JSON.stringify(bad)).toBe(false);
			expect(quests({ done: bad2(), pinned: 'none' })).toEqual({ done: ['a', 'b'], pinned: 'none' });
			expect(quests({ done: [] }).done).toEqual([]);
		});
		it('a bad key goes and the other keys stay, including keys this build does not know', () => {
			expect(quests({ done: 5, pinned: 123, futureKey: { deep: 1 } })).toEqual({ futureKey: { deep: 1 } });
			expect(quests({ done: 5, pinned: 'card:x' })).toEqual({ pinned: 'card:x' });
		});
		it('the reviewer values do not reach syncHotbar: done is iterable and pinned is a string or null', () => {
			for (const bad of [{ pinned: 123 }, { done: 5 }, { done: {} }, { done: true }]) {
				const q = quests(bad);
				expect(q.done === undefined || Array.isArray(q.done)).toBe(true);
				expect(q.pinned === undefined || q.pinned === null || typeof q.pinned === 'string').toBe(true);
				expect(() => new Set((q.done as string[] | undefined) ?? [])).not.toThrow();
			}
		});
		it('the path that main.ts runs on load (the quest step, the pin, the tracker view) does not throw on any of the reviewer values', () => {
			// Catches: a resolve that keeps `done: 5` (new Set(5) throws in questStep) or `pinned: 123` (123.startsWith throws in trackerPin).
			for (const bad of [{ pinned: 123 }, { done: 5 }, { done: {} }, { done: true }, { done: 5, pinned: 123 }]) {
				const p = new Player([0, 60, 0]);
				p.quests = quests(bad) as EarnQuests;
				const releases = QUEST_RELEASES(false);
				expect(() => questStep(p, releases), JSON.stringify(bad)).not.toThrow();
				expect(() => trackerPin(p.quests?.pinned, QUESTS, new Set(p.quests?.done ?? []), p.research, releases), JSON.stringify(bad)).not.toThrow();
			}
		});
		it('stats.mined, placed and crafted are kept only as finite numbers', () => {
			expect('mined' in stats({ mined: 'a', placed: 2 })).toBe(false);
			expect(stats({ mined: 'a', placed: 2 }).placed).toBe(2);
			for (const k of ['mined', 'placed', 'crafted']) {
				for (const bad of ['a', '5', {}, [], true, null, NaN]) expect(k in stats({ [k]: bad }), `${k}=${String(bad)}`).toBe(false);
				expect(stats({ [k]: 0 })[k]).toBe(0);
				expect(stats({ [k]: 12 })[k]).toBe(12);
			}
		});
		it('stats.made is kept only as an array of strings, once each', () => {
			for (const bad of ['x', 5, {}, true, null]) expect('made' in stats({ made: bad, mined: 1 }), JSON.stringify(bad)).toBe(false);
			expect(stats({ made: ['glass', 3, 'glass', null, 'dirt'] }).made).toEqual(['glass', 'dirt']);
			expect(stats({ made: 'x', mined: 3, futureKey: 1 })).toEqual({ mined: 3, futureKey: 1 });
		});
		it('a good value is unchanged', () => {
			expect(stats({ mined: 12, placed: 3, crafted: 4, made: ['glass'], futureKey: { deep: 1 } })).toEqual({ mined: 12, placed: 3, crafted: 4, made: ['glass'], futureKey: { deep: 1 } });
			expect(quests({ done: ['ob_dig'], pinned: null, futureKey: 1 })).toEqual({ done: ['ob_dig'], pinned: null, futureKey: 1 });
		});
	});

	it('a __proto__ key inside stats stays a plain data key and does not pollute Object.prototype', () => {
		// Catches (Review Focus 4): a copy that assigns the key onto a plain object. The check is on the prototype of the result, not on a global.
		const raw = JSON.parse('{"stats":{"__proto__":{"polluted":1},"mined":1}}') as Record<string, unknown>;
		const r = resolvePlayerExtras(junk(raw), true);
		expect(Object.getPrototypeOf(r.stats)).toBe(Object.prototype);
		expect((r.stats as Record<string, unknown>).polluted).toBeUndefined();
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
		expect(r.stats?.mined).toBe(1);
	});

	it('keeps a research id that no card has (an earn id with no card is harmless)', () => {
		expect(resolvePlayerExtras(junk({ research: ['stone_polish', 'earn_unknown_card'] }), true).research).toEqual(['stone_polish', 'earn_unknown_card']);
	});

	it('the client cap equals the API cap', () => {
		// Catches: the two numbers drifting apart. The API cannot be imported by the client, so read its source.
		const api = readFileSync(new URL('../../api/src/schema.ts', import.meta.url), 'utf8');
		expect(/EARN_FIELD_MAX_BYTES = (\d+)/.exec(api)?.[1]).toBe(String(EARN_FIELD_MAX_BYTES));
		expect(EARN_FIELD_MAX_BYTES).toBe(32768);
	});
});

describe('playerSave writes the earn fields', () => {
	const make = () => new Player([0, 60, 0]);
	const set = (p: Player, f: string, v: unknown) => { (p as unknown as Record<string, unknown>)[f] = v; };
	for (const f of EARN_PLAYER_FIELDS) {
		it(`writes ${f} once the player has it, as a copy, and omits it while it is undefined`, () => {
			const p = make();
			expect(f in playerSave(p, 0, 0)).toBe(false);
			set(p, f, VALUE[f]);
			const s = playerSave(p, 0, 0);
			expect(s[f]).toEqual(VALUE[f]);
			expect(s[f]).not.toBe(VALUE[f]);
		});

		it(`leaves ${f} out of the save when it is over 32768 bytes (the API keeps its stored copy)`, () => {
			// Catches (Review Focus 2): a field that grows in a session and gets a 400 on every save for ever.
			const p = make();
			set(p, f, OVER(f, 32769));
			expect(f in playerSave(p, 0, 0)).toBe(false);
			set(p, f, OVER(f, 32768));
			expect(f in playerSave(p, 0, 0)).toBe(true);
		});
	}

	it('an empty value is written (not dropped)', () => {
		const p = make();
		p.quests = {};
		p.stickers = [];
		const s = playerSave(p, 0, 0);
		expect(s.quests).toEqual({});
		expect(s.stickers).toEqual([]);
	});

	it('round trip: playerSave then JSON then resolvePlayerExtras returns every field', () => {
		const p = make();
		for (const f of EARN_PLAYER_FIELDS) set(p, f, VALUE[f]);
		const back = resolvePlayerExtras(JSON.parse(JSON.stringify(playerSave(p, 0, 0))) as PlayerSave, true);
		for (const f of EARN_PLAYER_FIELDS) expect(back[f], f).toEqual(VALUE[f]);
	});
});
