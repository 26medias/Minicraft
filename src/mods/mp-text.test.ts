import { describe, it, expect } from 'vitest';
import { lintKidString } from '../ui/kid-strings';
import * as text from './mp-text';

describe('mp-text: the child strings of the multiplayer link', () => {
	it('holds the four strings of the link, word for word', () => {
		expect(text.SLEEPING_TOAST).toBe('The siege is sleeping.');
		expect(text.AWAKE_TOAST).toBe('The siege is awake again.');
		expect(text.SLEEPING_LINE_FRIEND).toBe('The siege is sleeping. Try again later.');
		expect(text.OFF_TOAST).toBe('The siege is off. Your blocks stay.');
	});

	it('has no Parents or switch words any more (no switches, 2026-10-12)', () => {
		expect(Object.keys(text).filter((k) => /PARENT|SWITCH|PANEL/i.test(k))).toEqual([]);
	});

	it('every exported string passes the kid-string lint (12 words a sentence, no banned word)', () => {
		const strings = Object.entries(text).filter(([, v]) => typeof v === 'string') as [string, string][];
		expect(strings.length).toBeGreaterThanOrEqual(4);
		for (const [name, s] of strings) expect(lintKidString(s), name).toEqual([]);
	});

	it('exports nothing but strings (so the lint above sees every export)', () => {
		for (const [name, v] of Object.entries(text)) expect(typeof v, name).toBe('string');
	});
});
