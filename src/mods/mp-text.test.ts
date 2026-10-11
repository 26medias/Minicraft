import { describe, it, expect } from 'vitest';
import { lintKidString } from '../ui/kid-strings';
import * as text from './mp-text';

describe('mp-text: the child strings of the multiplayer link', () => {
	it('holds the five strings of the plan, word for word', () => {
		expect(text.SLEEPING_TOAST).toBe('The siege is sleeping.');
		expect(text.AWAKE_TOAST).toBe('The siege is awake again.');
		expect(text.SLEEPING_LINE_PARENT).toBe('The siege is sleeping. Ask a parent to wake it up.');
		expect(text.SLEEPING_LINE_FRIEND).toBe('The siege is sleeping. Try again later.');
		expect(text.OFF_TOAST).toBe('The siege is off. Your blocks stay.');
	});

	it('holds the Parents panel strings of the plan, word for word', () => {
		expect(text.PARENTS_SLEEPING).toBe('The multiplayer server is sleeping.');
		expect(text.PARENTS_FAILED).toBe('Could not change it. Try again.');
		expect(text.PARENTS_RELOAD).toBe('Players reload once when you turn it on.');
		expect(text.PARENTS_NO_PIN).toBe('Anyone can use this. Set a PIN first.');
		expect(lintKidString(text.PARENTS_LOADING)).toEqual([]);
	});

	it('every exported string passes the kid-string lint (12 words a sentence, no banned word)', () => {
		const strings = Object.entries(text).filter(([, v]) => typeof v === 'string') as [string, string][];
		expect(strings.length).toBeGreaterThanOrEqual(5);
		for (const [name, s] of strings) expect(lintKidString(s), name).toEqual([]);
	});

	it('exports nothing but strings (so the lint above sees every export)', () => {
		for (const [name, v] of Object.entries(text)) expect(typeof v, name).toBe('string');
	});
});
