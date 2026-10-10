import { describe, it, expect } from 'vitest';
import pack from './pack';
import { defenceDefs } from './defences';
import { mobDefs } from './mobs';
import { DEFAULT_TUNING } from './tuning';
import { BLAST_WARNING_TEXT, FIRST_DEFENCE_TEXT, WAITING_TEXT, WARN_TEXT, WON_TEXT } from './rules/director';
import { ATTACK_TEXT, SOFT_NOTE } from './rules/mobs-ai';

/** Words a seven-year-old's screen must not hold (spec B section 9). */
const BANNED = ['ammo', 'mod', 'mods', 'damage', 'health', 'kill', 'die', 'dead', 'blood', 'gore'];
const MAX_WORDS = 12;

/** The problems with one kid-facing string: a sentence over 12 words, or a banned word. */
export function lint(s: string): string[] {
	const errs: string[] = [];
	for (const sentence of s.split(/[.!?]+/)) {
		const words = sentence.split(/\s+/).filter(Boolean);
		if (words.length > MAX_WORDS) errs.push(`sentence of ${words.length} words: "${sentence.trim()}"`);
	}
	for (const w of s.toLowerCase().split(/[^a-z]+/)) if (BANNED.includes(w)) errs.push(`banned word "${w}" in "${s}"`);
	return errs;
}

/** Every string of the pack a child can read: labels, the blurb, tab titles, learnedText, mob and defence names, drop names. */
function kidStrings(): string[] {
	return [
		pack.label, pack.blurb,
		...pack.blocks.map((b) => b.label),
		...pack.research.flatMap((r) => [r.label, ...(r.learnedText ? [r.learnedText] : [])]),
		...pack.craftTabs.map((t) => t.title),
		...mobDefs(DEFAULT_TUNING).flatMap((m) => [m.label, m.drop.label]),
		...defenceDefs(DEFAULT_TUNING).map((d) => d.label),
		// The words the rules show: the toasts and the HUD rows of the wave.
		FIRST_DEFENCE_TEXT, BLAST_WARNING_TEXT, `${WON_TEXT} ${BLAST_WARNING_TEXT}`, WON_TEXT, WARN_TEXT, WAITING_TEXT, ATTACK_TEXT, SOFT_NOTE,
	];
}

describe('the string lint (spec B section 9)', () => {
	it('every kid-facing string has sentences of at most 12 words and no banned word', () => {
		const strings = kidStrings();
		expect(strings.length).toBeGreaterThan(25);
		const errs = strings.flatMap(lint);
		expect(errs).toEqual([]);
	});

	it('the ban list is the one of the spec', () => {
		expect(BANNED).toEqual(['ammo', 'mod', 'mods', 'damage', 'health', 'kill', 'die', 'dead', 'blood', 'gore']);
		expect(MAX_WORDS).toBe(12);
	});

	it('the lint can fail: a long sentence and each banned word are caught, a short text with punctuation is not', () => {
		// Catches a lint that never matches (an empty list, a wrong split, a case mismatch).
		expect(lint('One two three four five six seven eight nine ten eleven twelve thirteen.')).toHaveLength(1);
		expect(lint('One two three four five six seven eight nine ten eleven twelve.')).toEqual([]);
		for (const w of BANNED) expect(lint(`The ${w.toUpperCase()} is here.`), w).toHaveLength(1);
		expect(lint('Monsters walk to your Treasure Block. Build things that pop them.')).toEqual([]);
		// A banned word inside a longer word is fine ("model", "kills" is not a listed word), a whole word is not.
		expect(lint('A model')).toEqual([]);
		expect(lint('New: Pebble Shooter, Berry Turret, Pop Mine!')).toEqual([]);
	});

	it('the words of the rules: the first-defence text says what to do, the win warning names the blast', () => {
		expect(FIRST_DEFENCE_TEXT).toBe('Waves are coming! Put your turret next to your treasure.');
		expect(BLAST_WARNING_TEXT).toBe('Be ready! A big wave can now break blocks near your treasure.');
		expect(`${WON_TEXT} ${BLAST_WARNING_TEXT}`.length).toBeLessThanOrEqual(120);
	});

	it('the pack texts are exactly those the spec names', () => {
		expect(pack.label).toBe('Treasure Siege');
		expect(pack.research.map((r) => r.learnedText)).toEqual(['New: Pebble Shooter, Berry Turret, Pop Mine!', 'New: Arc Cannon!', 'New: Big Berry Turret!']);
	});
});
