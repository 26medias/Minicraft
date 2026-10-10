import { describe, it, expect } from 'vitest';
import pack from './pack';
import { defenceDefs } from './defences';
import { mobDefs } from './mobs';
import { DEFAULT_TUNING } from './tuning';
import { BLAST_WARNING_TEXT, firstDefenceText, WAITING_TEXT, WARN_TEXT, WON_TEXT } from './rules/director';
import { ATTACK_TEXT, SOFT_NOTE } from './rules/mobs-ai';
import { placedText, TREASURE_TEXT } from '../../src/game/treasure-grant';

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
		...defenceDefs(DEFAULT_TUNING).map((d) => firstDefenceText(d.label)), BLAST_WARNING_TEXT, `${WON_TEXT} ${BLAST_WARNING_TEXT}`, WON_TEXT, WARN_TEXT, WAITING_TEXT, ATTACK_TEXT, SOFT_NOTE,
		// The engine toasts of the treasure that this pack uses (first placement with the next step, the short one, the bag words).
		placedText(new Set(), 'I'), placedText(new Set(), ''), placedText(new Set(['siege_shooters']), 'I'), TREASURE_TEXT.onBar, TREASURE_TEXT.pickedUp,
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
		// The playtest: the text said "turret" even when the child had crafted a Pebble Shooter or a Pop Mine. It names the block.
		expect(firstDefenceText('Berry Turret')).toBe('Waves are coming! Put your Berry Turret next to your treasure.');
		expect(firstDefenceText('Pebble Shooter')).toBe('Waves are coming! Put your Pebble Shooter next to your treasure.');
		for (const d of defenceDefs(DEFAULT_TUNING)) {
			expect(firstDefenceText(d.label).length, d.label).toBeLessThanOrEqual(120);
			if (!/turret/i.test(d.label)) expect(firstDefenceText(d.label), d.label).not.toMatch(/turret/i);
		}
		// "now" was wrong: the blast starts at wave 3 (and after a win), so the text says "can", not "now". The first win shows both sentences.
		expect(`${WON_TEXT} ${BLAST_WARNING_TEXT}`).toBe('You beat the wave! Well done. Big waves can break blocks near your treasure.');
		expect(BLAST_WARNING_TEXT).toBe('Big waves can break blocks near your treasure.');
		expect(BLAST_WARNING_TEXT).not.toMatch(/\bnow\b/i);
		expect(`${WON_TEXT} ${BLAST_WARNING_TEXT}`.length).toBeLessThanOrEqual(120);
	});

	it('the pack texts are exactly those the spec names', () => {
		expect(pack.label).toBe('Treasure Siege');
		expect(pack.research.map((r) => r.learnedText)).toEqual(['New: Pebble Shooter, Berry Turret, Pop Mine!', 'New: Arc Cannon!', 'New: Big Berry Turret!']);
	});
});
