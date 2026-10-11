import { describe, it, expect } from 'vitest';
import { computeAway } from './mp-away';

// Spec C section 8: "away" is true while the tab is hidden, the Esc menu is open, the play-time timer froze the game, or the connection is lost.
const PLAYING = { tabHidden: false, escOpen: false, playTimeFrozen: false, connected: true };

describe('computeAway', () => {
	it('a player who is playing is not away', () => {
		expect(computeAway(PLAYING)).toBe(false);
	});

	it('each trigger alone makes the player away', () => {
		expect(computeAway({ ...PLAYING, tabHidden: true })).toBe(true);
		expect(computeAway({ ...PLAYING, escOpen: true })).toBe(true);
		expect(computeAway({ ...PLAYING, playTimeFrozen: true })).toBe(true);
		expect(computeAway({ ...PLAYING, connected: false })).toBe(true);
	});

	it('several triggers together are still away, and the answer is a boolean', () => {
		expect(computeAway({ tabHidden: true, escOpen: true, playTimeFrozen: true, connected: false })).toBe(true);
		expect(computeAway({ ...PLAYING, tabHidden: true, escOpen: true })).toBe(true);
		for (const s of [PLAYING, { ...PLAYING, escOpen: true }]) expect(typeof computeAway(s)).toBe('boolean');
	});
});
