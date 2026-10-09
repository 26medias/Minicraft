// Mod system spec §3.1, §10: the SDK is built from the game's modules, which now merge mod packs. It must (a) import in Node
// where nothing defines __MC_DEVPACK__ (the typeof guard), and (b) carry no test pack when built the normal way (the define).
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { botConfig } from '../vite.config';
import { buildCode, cleanup, tempDir } from './build-helpers';

afterAll(cleanup);

describe('the SDK and the dev flag', () => {
	it('1. a bundle built with NO define for __MC_DEVPACK__ imports in plain Node and has no test pack at run time', async () => {
		// Catches a bare `__MC_DEVPACK__` read in src/mods/devpack.ts: it throws a ReferenceError the moment the bundle loads.
		const out = tempDir('devpack-smoke');
		await build({ configFile: false, logLevel: 'silent', ...botConfig({ define: false, outDir: out }) });
		const url = pathToFileURL(join(out, 'index.js')).href;
		const run = spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(url)}); console.log(typeof m.BotClient, m.blockNames().includes('probe_shooter'));`], { encoding: 'utf8' });
		expect(run.stderr).toBe('');
		expect(run.stdout.trim()).toBe('function false');
		expect(run.status).toBe(0);
	}, 120_000);

	it('2. the normal SDK build defines the flag false, so the test pack is folded out of the bundle', async () => {
		// Catches the SDK config losing its define: the bundle would then carry the test pack's names and tiles to every bot.
		const code = await buildCode(botConfig({ write: false }));
		expect(code).toContain('class BotClient');
		expect(code).not.toContain('probe_');
	}, 120_000);

	it('3. positive control: a build with no define keeps the test pack code (so check 2 can go red)', async () => {
		const code = await buildCode(botConfig({ write: false, define: false }));
		expect(code).toContain('probe_shooter');
	}, 120_000);
});
