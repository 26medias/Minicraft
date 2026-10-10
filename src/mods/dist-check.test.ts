import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkDist } from '../../scripts/check-dist';

const made: string[] = [];
const temp = (tag: string): string => { const d = mkdtempSync(join(tmpdir(), `mc-dist-${tag}-`)); made.push(d); return d; };
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

/** A real Vite build of the game into a temp folder (never dist/), with the dev flag on or off. All three network variables blank. */
function viteBuild(flag: boolean): string {
	const out = temp(flag ? 'on' : 'off');
	const env = { ...process.env, VITE_MINICRAFT_API_URL: '', VITE_MINICRAFT_MP_URL: '', VITE_MINICRAFT_MP_TOKEN: '', ...(flag ? { MC_DEVPACK: 'test' } : { MC_DEVPACK: '' }) };
	const r = spawnSync(resolve('node_modules/.bin/vite'), ['build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { env, encoding: 'utf8' });
	expect(r.status, r.stderr).toBe(0);
	return out;
}

describe('check-dist (spec §3.1)', () => {
	it('flags a folder holding a test-pack name, and passes a clean one', () => {
		const dirty = temp('dirty'), clean = temp('clean');
		writeFileSync(join(dirty, 'a.js'), 'const x = "probe_shooter";');
		writeFileSync(join(dirty, 'b.js.map'), '{"sources":["../../mods/_test/pack.ts"]}');
		writeFileSync(join(clean, 'a.js'), 'const x = "shooter"; // import testPack from \'../../mods/_test/pack\'');
		expect(checkDist([dirty]).join('\n')).toMatch(/a\.js: contains "probe_"/);
		expect(checkDist([dirty]).join('\n')).toMatch(/b\.js\.map: contains "_test\/pack\.ts"/);
		expect(checkDist([clean])).toEqual([]);
	});

	it('fails closed on a missing or empty folder (the SDK was not built)', () => {
		// Catches a gate that passes because there was nothing to scan.
		const empty = temp('empty');
		expect(checkDist([join(empty, 'nope')]).join('\n')).toMatch(/does not exist \(fail closed/);
		expect(checkDist([empty]).join('\n')).toMatch(/holds no file \(fail closed\)/);
		mkdirSync(join(empty, 'sub'));
		expect(checkDist([empty]).join('\n')).toMatch(/holds no file/);
	});

	it('the CLI exits 1 on a dirty folder and 0 on a clean one, and names the folder it could not find', () => {
		const dirty = temp('cli-dirty'), clean = temp('cli-clean');
		writeFileSync(join(dirty, 'a.js'), 'probe_mine');
		writeFileSync(join(clean, 'a.js'), 'mine');
		const run = (...dirs: string[]) => spawnSync(resolve('node_modules/.bin/tsx'), ['scripts/check-dist.ts', ...dirs], { encoding: 'utf8' });
		expect(run(dirty).status).toBe(1);
		expect(run(clean).status).toBe(0);
		expect(run(join(clean, 'missing')).stderr).toMatch(/missing: does not exist/);
	});

	/** Runs the CLI in a temp working folder whose `dist` is `dist` (a folder made by the test) and which has no packages/ folder. */
	const runIn = (cwd: string, ...args: string[]) => spawnSync(resolve('node_modules/.bin/tsx'), [resolve('scripts/check-dist.ts'), ...args], { cwd, encoding: 'utf8' });
	const siteWith = (dist: string): string => { const cwd = temp('cwd'); symlinkSync(dist, join(cwd, 'dist')); return cwd; };

	it('--site-only checks dist/ alone (the postbuild step); with no flag the SDK dist is required too and a missing one fails closed', () => {
		const clean = temp('site-clean');
		writeFileSync(join(clean, 'a.js'), 'const x = "shooter";');
		const cwd = siteWith(clean);
		const site = runIn(cwd, '--site-only');
		expect(site.status, site.stderr).toBe(0);
		expect(site.stdout).toMatch(/check-dist: ok \(dist\)/);
		const both = runIn(cwd);
		expect(both.status).toBe(1);
		expect(both.stderr).toMatch(/packages\/minicraft-bot\/dist: does not exist/);
	});

	it('--site-only still fails on a dirty dist/ and when dist/ is missing', () => {
		const dirty = temp('site-dirty');
		writeFileSync(join(dirty, 'a.js'), 'const x = "probe_mine";');
		const r = runIn(siteWith(dirty), '--site-only');
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/a\.js: contains "probe_"/);
		const none = runIn(temp('nodist'), '--site-only');
		expect(none.status).toBe(1);
		expect(none.stderr).toMatch(/dist: does not exist/);
	});

	it('a production-shape build (flag off) has no test pack in the app, its workers or its source maps', () => {
		// The dead-code rule (spec §3.1): Rollup keeps a module whose top level calls a function. This is the proof, rebuilt on every test run.
		expect(checkDist([viteBuild(false)])).toEqual([]);
	}, 120_000);

	it('the instrument can go red: a build with the flag on carries the test pack and check-dist says so', () => {
		const viteBuildDir = viteBuild(true);
		const errs = checkDist([viteBuildDir]);
		expect(errs.length).toBeGreaterThan(0);
		expect(errs.join('\n')).toMatch(/contains "probe_"/);
		// The postbuild step (`--site-only`) sees it too: an exported MC_DEVPACK=test can not ship through `npm run build`.
		const r = runIn(siteWith(viteBuildDir), '--site-only');
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/contains "probe_"/);
	}, 120_000);
});
