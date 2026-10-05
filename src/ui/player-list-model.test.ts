import { describe, it, expect } from 'vitest';
import { playerRows, voiceIcon, voiceState, voiceTitle } from './player-list-model';

describe('playerRows', () => {
	it('puts you first, then the others by id, and never lists you twice', () => {
		const me = { id: 3, name: 'Noah', skin: 'milo', voice: true, ready: true, bot: false };
		const rows = playerRows(me, [
			{ id: 5, name: 'Léa', skin: 'jj', voice: false, ready: false, bot: false },
			{ id: 3, name: 'Noah', skin: 'milo', voice: false, ready: false, bot: false },
			{ id: 1, name: 'Laya', skin: 'chip', voice: false, ready: false, bot: true },
		]);
		expect(rows.map((r) => [r.id, r.self, r.voice])).toEqual([
			[3, true, true],
			[1, false, false],
			[5, false, false],
		]);
	});
});

describe('voice state', () => {
	it('talking, listening, or off', () => {
		expect(voiceState({ voice: true, ready: true })).toBe('on');
		expect(voiceState({ voice: false, ready: true })).toBe('ready');
		expect(voiceState({ voice: false, ready: false })).toBe('off');
		expect([voiceIcon('on'), voiceIcon('ready'), voiceIcon('off')]).toEqual(['🔊', '🔈', '🔇']);
		expect(voiceTitle('ready')).toBe('Can hear, microphone off');
	});
});
