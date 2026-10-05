/**
 * A selector makes a build bot's choices among options the code has already judged safe. The rules selector takes the
 * code's own answer; the Jev selector asks Jev and falls back to that answer on any failure. Every question keeps the
 * bot builder's guide's budget (docs/bot-builders-guide.md, "Rules for a question"): 2–3 options, and state + question
 * + options within QUESTION_WORDS words.
 */

export interface Choice<T> { label: string; value: T }

export interface Selector {
	readonly name: 'rules' | 'jev';
	/**
	 * One of `options`; `fallback` is the index the code would take. Never throws. With fewer than 2 options it returns
	 * the fallback without asking; more than 3 are cut to the first 3 (the fallback is kept among them).
	 */
	choose<T>(what: string, state: string, question: string, options: readonly Choice<T>[], fallback: number): Promise<T>;
}

export const QUESTION_WORDS = 60;
export const MAX_OPTIONS = 3;

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** The options actually offered (at most 3, the fallback among them) and the fallback's index there. */
export function offered<T>(options: readonly Choice<T>[], fallback: number): { options: Choice<T>[]; fallback: number } {
	const fb = Math.min(Math.max(0, fallback), options.length - 1);
	if (options.length <= MAX_OPTIONS) return { options: [...options], fallback: fb };
	const keep = options.slice(0, MAX_OPTIONS);
	if (fb >= MAX_OPTIONS) keep[MAX_OPTIONS - 1] = options[fb];
	return { options: keep, fallback: fb >= MAX_OPTIONS ? MAX_OPTIONS - 1 : fb };
}

/** The state trimmed (whole sentences dropped from the end) so state + question + options fit QUESTION_WORDS. */
export function fitState(state: string, question: string, labels: readonly string[]): { state: string; trimmed: boolean } {
	const fixed = words(question) + labels.reduce((n, l) => n + words(l), 0);
	let s = state;
	let trimmed = false;
	while (s && words(s) + fixed > QUESTION_WORDS) {
		const cut = s.replace(/\s*[^.]*\.?\s*$/, '');
		s = cut === s ? '' : cut;
		trimmed = true;
	}
	return { state: s, trimmed };
}

/** The rules selector: always the code's answer. */
export const rulesSelector: Selector = {
	name: 'rules',
	async choose(_what, _state, _question, options, fallback) {
		return offered(options, fallback).options[offered(options, fallback).fallback].value;
	},
};
