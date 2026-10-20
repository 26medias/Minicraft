import { describe, it, expect } from 'vitest';
import { cleanEarnReport, earnReport } from './earn-report';
import { STICKER_RESEARCH } from './progress';

const six = { mined: 1, placed: 2, crafted: 3, cards: 4, stickers: 5, pinned: 1 };

describe('cleanEarnReport', () => {
	it('accepts the six integer fields and drops other keys', () => {
		expect(cleanEarnReport({ ...six, extra: 9, name: 'Noah' })).toEqual(six);
		expect(cleanEarnReport({ ...six, mined: 0, pinned: 0 })).toEqual({ ...six, mined: 0, pinned: 0 });
		expect(cleanEarnReport({ ...six, mined: 1e9 })).toEqual({ ...six, mined: 1e9 });
	});
	it('returns null for a non-object, a negative number, a float, a string, a missing field or a big number', () => {
		for (const bad of [null, undefined, 'x', 3, true, [1, 2, 3, 4, 5, 6]]) expect(cleanEarnReport(bad)).toBeNull();
		expect(cleanEarnReport({ ...six, mined: -1 })).toBeNull();
		expect(cleanEarnReport({ ...six, placed: 1.5 })).toBeNull();
		expect(cleanEarnReport({ ...six, crafted: '3' })).toBeNull();
		expect(cleanEarnReport({ ...six, cards: NaN })).toBeNull();
		expect(cleanEarnReport({ ...six, stickers: 1e9 + 1 })).toBeNull();
		expect(cleanEarnReport({ ...six, pinned: 2 })).toBeNull();
		expect(cleanEarnReport({ ...six, pinned: -1 })).toBeNull();
		const missing: Record<string, unknown> = { ...six };
		delete missing.mined;
		expect(cleanEarnReport(missing)).toBeNull();
	});
});

const paid = STICKER_RESEARCH.filter((r) => r.needs.length > 0);
const free = STICKER_RESEARCH.filter((r) => r.needs.length === 0);

describe('earnReport', () => {
	const player = (over: Record<string, unknown> = {}) => ({
		stats: { mined: 12, placed: 7, crafted: 3, made: ['oak_planks'] },
		stickers: ['a', 'b'],
		quests: { done: [], pinned: 'quest:x' as string | null | undefined },
		research: new Set<string>([...free.map((r) => r.id), paid[0].id, paid[1].id, 'wide_placing_1']),
		...over,
	});

	it('is null when R2 is off, whatever the player holds', () => {
		expect(earnReport(player(), false)).toBeNull();
	});
	it('counts the counters, the stickers, the PAID cards only, and the pin', () => {
		expect(earnReport(player(), true)).toEqual({ mined: 12, placed: 7, crafted: 3, cards: 2, stickers: 2, pinned: 1 });
	});
	it('the free root cards and other research never count as cards', () => {
		expect(earnReport(player({ research: new Set(free.map((r) => r.id)) }), true)?.cards).toBe(0);
		expect(earnReport(player({ research: new Set(['wide_placing_1', 'siege_x']) }), true)?.cards).toBe(0);
	});
	it('pinned is 0 for no pin, null, and none (cleared on purpose)', () => {
		for (const pinned of [undefined, null, 'none', '']) expect(earnReport(player({ quests: { done: [], pinned } }), true)?.pinned).toBe(0);
		expect(earnReport(player({ quests: undefined }), true)?.pinned).toBe(0);
		expect(earnReport(player({ quests: { done: [], pinned: 'card:stone_cut' } }), true)?.pinned).toBe(1);
	});
	it('missing stats and stickers read as 0 (a world that just turned R2 on)', () => {
		expect(earnReport(player({ stats: undefined, stickers: undefined }), true)).toMatchObject({ mined: 0, placed: 0, crafted: 0, stickers: 0 });
	});
	it('a bad saved counter reads as 0, never a crash or a bad report', () => {
		const r = earnReport(player({ stats: { mined: -4, placed: 2.7, crafted: 'x' } }), true);
		expect(r).toMatchObject({ mined: 0, placed: 2, crafted: 0 });
		expect(cleanEarnReport(r)).not.toBeNull();
	});
});
