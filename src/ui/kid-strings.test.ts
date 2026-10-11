import { describe, it, expect } from 'vitest';
import { KID_BANNED, KID_MAX_WORDS, lintKidString } from './kid-strings';

describe('lintKidString', () => {
	it('the ban list and the word limit are those of the spec', () => {
		expect(KID_BANNED).toEqual(['ammo', 'mod', 'mods', 'damage', 'health', 'kill', 'die', 'dead', 'blood', 'gore']);
		expect(KID_MAX_WORDS).toBe(12);
	});

	it('a sentence of 13 words is caught and one of 12 passes', () => {
		// Catches a lint that never matches (an empty list, a wrong split).
		expect(lintKidString('One two three four five six seven eight nine ten eleven twelve thirteen.')).toHaveLength(1);
		expect(lintKidString('One two three four five six seven eight nine ten eleven twelve.')).toEqual([]);
	});

	it('the limit is per sentence, not per string', () => {
		expect(lintKidString('One two three four five six. One two three four five six seven eight nine ten.')).toEqual([]);
	});

	it('each banned word is caught, also in upper case', () => {
		for (const w of KID_BANNED) {
			expect(lintKidString(`The ${w.toUpperCase()} is here.`), w).toHaveLength(1);
			expect(lintKidString(`The ${w} is here.`), w).toHaveLength(1);
		}
	});

	it('a banned word inside a longer word passes, and a short text with punctuation passes', () => {
		expect(lintKidString('A model')).toEqual([]);
		expect(lintKidString('Monsters walk to your Treasure Block. Build things that pop them.')).toEqual([]);
		expect(lintKidString('New: Pebble Shooter, Berry Turret, Pop Mine!')).toEqual([]);
	});
});
