import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { NO_COUNT_HINT, shouldHintNoCount } from './place-hint';
import { lintKidString } from '../ui/kid-strings';
import { stripComments } from './strip-comments.test-utils';

describe('shouldHintNoCount', () => {
	it('is true the first time a block name is refused, then false for that name', () => {
		const seen = new Set<string>();
		expect(shouldHintNoCount(seen, 'oak_planks')).toBe(true);
		expect(shouldHintNoCount(seen, 'oak_planks')).toBe(false);
		expect(shouldHintNoCount(seen, 'oak_planks')).toBe(false);
	});
	it('a different block name gets its own hint', () => {
		const seen = new Set<string>();
		expect(shouldHintNoCount(seen, 'oak_planks')).toBe(true);
		expect(shouldHintNoCount(seen, 'glass')).toBe(true);
		expect(shouldHintNoCount(seen, 'glass')).toBe(false);
		expect([...seen].sort()).toEqual(['glass', 'oak_planks']);
	});
	it('a new session (a new set) hints again', () => {
		expect(shouldHintNoCount(new Set(), 'glass')).toBe(true);
		expect(shouldHintNoCount(new Set(), 'glass')).toBe(true);
	});
	it('the text is the one the playtest asked for, and a child can read it', () => {
		expect(NO_COUNT_HINT).toBe('Make it first. Press I.');
		expect(lintKidString(NO_COUNT_HINT)).toEqual([]);
	});
});

describe('main.ts wiring of the count-0 hint (a source scan)', () => {
	const main = stripComments(readFileSync('src/main.ts', 'utf8'));
	it('asks the hint only in an earn world, only for a no-count refusal, with the block name, and never in the cheat kind', () => {
		// Catches: the hint in every world, in the cheat kind (it would replace the toast before it), for a kingdom refusal, or on every click.
		expect(main).toMatch(/const noCountHinted = new Set<string>\(\);/);
		expect(main).toMatch(/placed\.reason === 'no-count' && mustMine === 'earn' && placing !== undefined && shouldHintNoCount\(noCountHinted, BLOCKS\[placing\]\.name\)/);
		expect(main).toMatch(/toasts\.show\(NO_COUNT_HINT, CHEAT_TOAST_COLOR\);/);
		expect(main).not.toMatch(/toasts\.show\(NO_COUNT_HINT, CHEAT_TOAST_COLOR, 'cheat'\)/);
	});
	it('still plays the soft nope for a no-count and a kingdom refusal', () => {
		expect(main).toMatch(/else if \(placed\.reason === 'no-count' \|\| placed\.reason === 'kingdom'\) \{\s*playNope\(\);/);
	});
});
