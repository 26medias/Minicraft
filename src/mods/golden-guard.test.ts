// scripts/capture-nopack-golden.ts must not write a golden from a game that has a shipped pack in it (siege spec §10.2).
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { goldenRefusal } from '../../scripts/lib/golden-guard';
import { SHIPPED_ALL } from './shipped';

describe('capture-nopack-golden refusal', () => {
	it('allows the 1010-block core with nothing shipped, and nothing else', () => {
		// Catches a rule loosened to "blocks >= 1010" or dropped: a poisoned golden (1136 blocks, 5 tabs) was measured once.
		expect(goldenRefusal(1010, 0)).toBeNull();
		expect(goldenRefusal(1010, 1)).toMatch(/MC_NO_SHIPPED=1/);
		expect(goldenRefusal(1136, 0)).toMatch(/1136/);
		expect(goldenRefusal(1009, 0)).toMatch(/1009/);
	});

	it('the script itself refuses without MC_NO_SHIPPED=1 once a pack ships, and accepts with it', () => {
		// --check runs the refusal only: it writes nothing. The env is always explicit, never inherited from the shell.
		const run = (noShipped: string) => spawnSync(resolve('node_modules/.bin/tsx'), ['scripts/capture-nopack-golden.ts', '--check'], { encoding: 'utf8', env: { ...process.env, MC_NO_SHIPPED: noShipped } });
		const bare = run(''), guarded = run('1');
		expect(guarded.status, guarded.stderr).toBe(0);
		expect(bare.status, bare.stderr).toBe(SHIPPED_ALL.length === 0 ? 0 : 1);
		if (SHIPPED_ALL.length > 0) expect(bare.stderr).toMatch(/refused/);
	}, 60_000);
});
