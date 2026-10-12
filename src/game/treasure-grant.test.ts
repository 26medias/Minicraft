// Kingdoms plan T7: the treasure invariant (kingdoms spec §3.1): owner of a kingdom → 0, otherwise 1.
import { describe, it, expect } from 'vitest';
import { KingdomStore } from '../net/kingdoms';
import { kingdomBox } from '../net/kingdom-box';
import type { Kingdom } from '../net/protocol';
import { kingdomMadeText, placedText, treasureGrant, TREASURE_TEXT } from './treasure-grant';

const H = 256;
function k(owner: string, x: number, y = 64, z = 100): Kingdom {
	return { owner, name: owner.toUpperCase(), skin: 'sky', x, y, z, box: kingdomBox(x, y, z, H), created: 1 };
}
function store(list: Kingdom[] | undefined, youKey: string | undefined): KingdomStore {
	const s = new KingdomStore(H);
	s.reset(list, youKey);
	return s;
}

describe('treasureGrant (kingdoms spec §3.1)', () => {
	it('a new player (no kingdom, no inventory key) gets one, on the hotbar, with the hint', () => {
		expect(treasureGrant({}, store([], 'noah'), false)).toEqual({ count: 1, granted: true, hint: true });
	});

	it('an owner whose extras still say 1 (reconnect before the flush) gets 0, no hint', () => {
		const s = store([k('noah', 100)], 'noah');
		expect(treasureGrant({ treasure_block: 1 }, s, false)).toEqual({ count: 0, granted: false, hint: false });
	});

	it('a non-owner at 0 (a denied treasure, a reload) gets it back', () => {
		const s = store([k('emma', 100)], 'noah');
		expect(treasureGrant({ treasure_block: 0 }, s, false)).toEqual({ count: 1, granted: true, hint: true });
	});

	it('a non-owner already at 1 keeps it: no grant, but the hint', () => {
		const s = store([k('emma', 100)], 'noah');
		expect(treasureGrant({ treasure_block: 1 }, s, false)).toEqual({ count: 1, granted: false, hint: true });
	});

	it('a treasure op still in flight counts as owning: 0, never a phantom second one', () => {
		expect(treasureGrant({ treasure_block: 0 }, store([], 'noah'), true)).toEqual({ count: 0, granted: false, hint: false });
	});

	it('an owner whose stale write onto its own center was refused stays at 0', () => {
		const s = store([k('noah', 100)], 'noah');
		expect(treasureGrant({ treasure_block: 0 }, s, false)).toEqual({ count: 0, granted: false, hint: false });
	});

	it('an old server (disabled store) leaves the inventory alone: no grant, no hint', () => {
		expect(treasureGrant({}, store(undefined, undefined), false)).toEqual({ count: null, granted: false, hint: false });
		expect(treasureGrant({ treasure_block: 3 }, store(undefined, undefined), false)).toEqual({ count: null, granted: false, hint: false });
	});

	it('a count above 1 is clamped to 1 (not a grant)', () => {
		expect(treasureGrant({ treasure_block: 4 }, store([], 'noah'), false)).toEqual({ count: 1, granted: false, hint: true });
	});

	it('matches by youKey: a kingdom owned by the same display name under another key is not mine', () => {
		const s = store([k('noah', 100)], 'noah2');
		expect(treasureGrant({}, s, false).count).toBe(1);
	});
});

describe('the siege first-step hint and the core shape research', () => {
	// A shape research (the Build tab) is not a siege research: the player who has only learned a shape still needs the hint.
	it('kingdomMadeText and placedText still give the hint when the only research is a core shape', () => {
		expect(kingdomMadeText('Noah', { on: true, research: new Set(['shape_2x4']), key: 'I' })).toMatch(/Craft, to make shooters/);
		expect(placedText(new Set(['shape_2x4', 'shape_4x4']), 'I')).toMatch(/Craft, to make shooters/);
	});

	it('and give no hint once a pack research is owned (or an id nobody knows is kept)', () => {
		expect(kingdomMadeText('Noah', { on: true, research: new Set(['shape_2x4', 'siege_shooters']), key: 'I' })).toBe('You made the Kingdom of Noah!');
		expect(placedText(new Set(['siege_shooters']), 'I')).toBe(TREASURE_TEXT.placed);
		expect(placedText(new Set(['some_future_research']), 'I')).toBe(TREASURE_TEXT.placed);
	});
});
