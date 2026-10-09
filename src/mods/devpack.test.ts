import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { DEVPACK } from './devpack';

describe('the dev flag (spec §3.1)', () => {
	it('is true under the root vitest project, which defines __MC_DEVPACK__ as true', () => {
		// Catches vitest.config.ts losing its `define`: the test pack would vanish from BLOCKS in every root test.
		expect(DEVPACK).toBe(true);
	});

	it('is false and does not throw under tsx with no define (the typeof guard)', () => {
		// Catches a bare `__MC_DEVPACK__` read: scripts and the bot SDK have no define, so the bare name throws a ReferenceError.
		const run = spawnSync('npx', ['tsx', '-e', `import { DEVPACK } from './src/mods/devpack.ts'; console.log('devpack=' + DEVPACK);`], { encoding: 'utf8' });
		expect(run.stderr).toBe('');
		expect(run.stdout.trim()).toBe('devpack=false');
		expect(run.status).toBe(0);
	});
});
