import { describe, it, expect } from 'vitest';
import { playerRows, voiceIcon } from './player-list-model';

describe('playerRows', () => {
	it('puts you first, then the others by id, and never lists you twice', () => {
		const me = { id: 3, name: 'Noah', skin: 'milo', voice: true, bot: false };
		const rows = playerRows(me, [
			{ id: 5, name: 'Léa', skin: 'jj', voice: false, bot: false },
			{ id: 3, name: 'Noah', skin: 'milo', voice: false, bot: false },
			{ id: 1, name: 'Laya', skin: 'chip', voice: false, bot: true },
		]);
		expect(rows.map((r) => [r.id, r.self, r.voice])).toEqual([
			[3, true, true],
			[1, false, false],
			[5, false, false],
		]);
	});

	it('shows a speaker while streaming, a muted speaker otherwise', () => {
		expect(voiceIcon(true)).toBe('🔊');
		expect(voiceIcon(false)).toBe('🔇');
	});
});
