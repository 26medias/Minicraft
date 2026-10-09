import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'mc-funnel-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const bench = (...args: string[]) => spawnSync(resolve('node_modules/.bin/tsx'), ['scripts/funnel-bench.ts', '--calls', '50000', '--runs', '2', ...args], { encoding: 'utf8' });

describe('scripts/funnel-bench.ts (plan gate 7)', () => {
	it('prints both figures and writes them with --json', () => {
		const out = join(dir, 'result.json');
		const r = bench('--json', out);
		expect(r.status, r.stderr).toBe(0);
		const line = JSON.parse(r.stdout.trim().split('\n')[0]) as { calls: number; setBlockNs: number; setBlockFlowNs: number };
		expect(line.calls).toBe(50000);
		expect(line.setBlockNs).toBeGreaterThan(0);
		expect(line.setBlockFlowNs).toBeGreaterThan(0);
		expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(line);
	});

	it('exits 1 over the +5 % limit and 0 under it', () => {
		// Catches a compare mode that always passes: S5 would then ship a funnel that slows every block write unseen.
		const tiny = join(dir, 'tiny.json'), huge = join(dir, 'huge.json');
		writeFileSync(tiny, JSON.stringify({ calls: 1, runs: 1, setBlockNs: 0.001, setBlockFlowNs: 0.001 }));
		writeFileSync(huge, JSON.stringify({ calls: 1, runs: 1, setBlockNs: 1e9, setBlockFlowNs: 1e9 }));
		const over = bench('--baseline', tiny);
		expect(over.status).toBe(1);
		expect(over.stderr).toMatch(/over the \+5 % limit/);
		expect(bench('--baseline', huge).status).toBe(0);
	});
});
