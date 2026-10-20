import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { stripComments } from './strip-comments.test-utils';

describe('stripComments (so a source scan cannot be fooled by a comment)', () => {
	it('blanks a line comment, a trailing comment, a block comment and a JSDoc', () => {
		const src = [
			'// player.stats = extras.stats;',
			'const a = 1; // player.stats = extras.stats;',
			'/* player.stats = extras.stats; */',
			'/**',
			' * player.stats = extras.stats;',
			' */',
			'function f() { return 2; }',
		].join('\n');
		const out = stripComments(src);
		expect(out).not.toMatch(/player\.stats/);
		expect(out).toContain('const a = 1;');
		expect(out).toContain('function f() { return 2; }');
	});
	it('a commented line does not match, and the same line uncommented does', () => {
		const re = /player\.stats = extras\.stats;/;
		expect(re.test(stripComments('// player.stats = extras.stats;\nconst x = 1;'))).toBe(false);
		expect(re.test(stripComments('player.stats = extras.stats;\nconst x = 1;'))).toBe(true);
		expect(re.test(stripComments('player.stats = extras.stats; // kept'))).toBe(true);
		expect(re.test(stripComments('/* off */ player.stats = extras.stats;'))).toBe(true);
	});
	it('keeps the length and every newline, so offsets and line numbers do not move', () => {
		const src = 'a(); // one\n/* two\nthree */\nb();\n';
		const out = stripComments(src);
		expect(out.length).toBe(src.length);
		expect([...out].map((c) => c === '\n')).toEqual([...src].map((c) => c === '\n'));
	});
	it('does not take // inside a string, a template or a regex literal for a comment', () => {
		const src = [
			"const u = 'https://example.test/a'; // note",
			'const t = `http://x.test/${1}`;',
			'const r = /\\/\\/ not a comment/;',
			'const s = "a /* b */ c";',
		].join('\n');
		const out = stripComments(src);
		expect(out).toContain("'https://example.test/a'");
		expect(out).toContain('`http://x.test/${1}`');
		expect(out).toContain('/\\/\\/ not a comment/');
		expect(out).toContain('"a /* b */ c"');
		expect(out).not.toContain('note');
	});
	it('a source with no comment comes back unchanged', () => {
		const src = 'const a = 1;\nconst b = `x`;\n';
		expect(stripComments(src)).toBe(src);
	});
	it('keeps every line of the real main.ts that holds code, and drops its comments', () => {
		const main = readFileSync('src/main.ts', 'utf8');
		const out = stripComments(main);
		expect(out.length).toBe(main.length);
		expect(out).toMatch(/const mustMine: CountMode = earnWorld\(mustMineSaved, world\.genVersion\)/);
		expect(out.split('\n').length).toBe(main.split('\n').length);
		expect(out.length - out.replace(/\/\//g, '').length).toBeLessThan(main.length - main.replace(/\/\//g, '').length); // fewer "//" pairs left than in the source
	});
});
