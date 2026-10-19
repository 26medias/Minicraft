import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';

describe('no earn source file names the dev test pack', () => {
	it('no file that can reach a production bundle contains "probe_"', () => {
		// Catches: a comment like "isCoreCounted('probe_...')" in rule.ts. inventory.ts imports it from Task 8, and src/mods/dist-check.test.ts
		// then fails the production-shape build ("the test pack is in a production build"). Test files and test utilities are not bundled.
		const dir = 'src/data/earn';
		const bundled = readdirSync(dir).filter((f) => f.endsWith('.ts') && !/\.test\.ts$|\.test-util\.ts$|\.mutants\.ts$/.test(f));
		expect(bundled.length).toBeGreaterThan(3);
		for (const f of bundled) expect(readFileSync(`${dir}/${f}`, 'utf8'), f).not.toContain('probe_');
	});
});
