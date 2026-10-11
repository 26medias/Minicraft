import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildCanary, canaryEnv, checkCanary, checkDist, checkShipped, MOD_CANARY, MOD_TOKEN_ENV_NAMES, pendingNeedles, PLAYER_CANARY, tileNames } from '../../scripts/check-dist';
import { PENDING_PACKS } from './pending';
import { SHIPPED_ALL } from './shipped';
import type { PackDef } from './types';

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

	it('flags a pending pack\'s tile in a folder (the negative check), by default and with explicit needles', () => {
		// Catches the negative check dropped: a pending pack compiled into a production bundle would pass unseen until its flip.
		const dirty = temp('pending'), clean = temp('pending-clean');
		writeFileSync(join(dirty, 'a.js'), 'const t = "siege_pebble_shooter_front";');
		writeFileSync(join(clean, 'a.js'), 'const t = "pebble";');
		expect(checkDist([dirty], ['siege_pebble_shooter_front']).join('\n')).toMatch(/a\.js: contains "siege_pebble_shooter_front" \(a pending pack is in a production build\)/);
		expect(checkDist([clean], ['siege_pebble_shooter_front'])).toEqual([]);
		// The default needles are the tiles of whatever is pending now: a folder holding one of them is flagged with no needles given.
		expect(pendingNeedles()).toEqual(tileNames(PENDING_PACKS));
		const withPending = temp('pending-default');
		writeFileSync(join(withPending, 'a.js'), `const t = ${JSON.stringify(pendingNeedles())};`);
		expect(checkDist([withPending]).length > 0).toBe(PENDING_PACKS.length > 0);
	});

	it('the positive checks: every tile of a shipped pack is a key of dist/atlas.json, and the site and SDK bundles hold its label', () => {
		// Catches a shipped pack missing from the atlas (new bundle + old atlas crashes every world) or from a bundle.
		const pack = { name: 'siege', label: 'Treasure Siege', derivedTextures: { siege_a: {}, siege_b: {} } } as unknown as PackDef;
		const site = temp('pos-site'), sdk = temp('pos-sdk');
		writeFileSync(join(site, 'atlas.json'), '{"tiles":{"siege_a":{},"siege_b":{}}}');
		writeFileSync(join(site, 'app.js'), 'x="Treasure Siege"');
		writeFileSync(join(sdk, 'index.js'), 'y="Treasure Siege"');
		expect(checkShipped([pack], site, sdk)).toEqual([]);
		expect(checkShipped([], site, sdk)).toEqual([]);
		writeFileSync(join(site, 'atlas.json'), '{"tiles":{"siege_a":{},"siege_b_empty":{}}}');
		expect(checkShipped([pack], site, sdk).join('\n')).toMatch(/has no tile "siege_b"/);
		writeFileSync(join(site, 'atlas.json'), '{"tiles":{"siege_a":{},"siege_b":{}}}');
		writeFileSync(join(sdk, 'index.js'), 'y="Mods"');
		expect(checkShipped([pack], site, sdk).join('\n')).toMatch(/SDK bundle does not hold the label "Treasure Siege"/);
		expect(checkShipped([pack], site, null)).toEqual([]);
		writeFileSync(join(site, 'app.js'), 'x="Mods"');
		expect(checkShipped([pack], site, null).join('\n')).toMatch(/site bundle does not hold the label/);
		rmSync(join(site, 'atlas.json'));
		expect(checkShipped([pack], site, null).join('\n')).toMatch(/atlas\.json: does not exist/);
	});

	it('the label must be in the MAIN bundle: a worker or a source map that holds it does not count (final review 2, N6)', () => {
		// The three workers also carry the whole siege pack, so "any file holds the label" passed with the label gone from index-*.js.
		const pack = { name: 'siege', label: 'Treasure Siege', derivedTextures: { siege_a: {} } } as unknown as PackDef;
		const site = temp('label-main');
		writeFileSync(join(site, 'atlas.json'), '{"tiles":{"siege_a":{}}}');
		writeFileSync(join(site, 'index-ABC.js'), 'x="Mods"');
		writeFileSync(join(site, 'chunk.worker-ABC.js'), 'w="Treasure Siege"');
		writeFileSync(join(site, 'map.worker-ABC.js'), 'w="Treasure Siege"');
		writeFileSync(join(site, 'index-ABC.js.map'), '{"sourcesContent":["Treasure Siege"]}');
		expect(checkShipped([pack], site, null).join('\n')).toMatch(/site bundle does not hold the label "Treasure Siege"/);
		writeFileSync(join(site, 'index-ABC.js'), 'x="Treasure Siege"');
		expect(checkShipped([pack], site, null)).toEqual([]);
		// the SDK folder: a map does not count there either
		const sdk = temp('label-sdk');
		writeFileSync(join(sdk, 'index.js.map'), '{"sourcesContent":["Treasure Siege"]}');
		writeFileSync(join(sdk, 'index.js'), 'y="Mods"');
		expect(checkShipped([pack], site, sdk).join('\n')).toMatch(/SDK bundle does not hold the label/);
	});

	it('with an index.html, the label must be in the entry bundle that the page loads: a comment, a lazy chunk or an unlisted file does not count', () => {
		// Catches "any non-worker file holds the label": a label left in an index.html comment, or only in a lazy chunk, passed the gate.
		const pack = { name: 'siege', label: 'Treasure Siege', derivedTextures: { siege_a: {} } } as unknown as PackDef;
		const page = (scripts: string): string => `<!doctype html><html><head><!-- Treasure Siege (a comment) <script type="module" src="./assets/old.js"></script> -->${scripts}</head><body></body></html>`;
		const site = temp('label-entry');
		mkdirSync(join(site, 'assets'));
		writeFileSync(join(site, 'atlas.json'), '{"tiles":{"siege_a":{}}}');
		writeFileSync(join(site, 'index.html'), page('<script type="module" crossorigin src="./assets/index-A.js"></script>'));
		writeFileSync(join(site, 'assets', 'index-A.js'), 'import("./lazy-L.js");const x="Mods";');
		// 1. the label is only in an index.html comment (and in a file that the comment names)
		writeFileSync(join(site, 'assets', 'old.js'), 'o="Treasure Siege"');
		expect(checkShipped([pack], site, null).join('\n')).toMatch(/site bundle does not hold the label "Treasure Siege"/);
		// 2. the label is only in a different chunk: lazy (a dynamic import) is not loaded at start
		writeFileSync(join(site, 'assets', 'lazy-L.js'), 'l="Treasure Siege"');
		expect(checkShipped([pack], site, null).join('\n')).toMatch(/site bundle does not hold the label/);
		// 3. a static import of that chunk makes it part of the entry bundle (minified and spaced forms, and a re-export)
		writeFileSync(join(site, 'assets', 'index-A.js'), 'import{a as b}from"./lazy-L.js";const x="Mods";');
		expect(checkShipped([pack], site, null)).toEqual([]);
		writeFileSync(join(site, 'assets', 'index-A.js'), 'import "./mid-M.js"; const x = "Mods";');
		writeFileSync(join(site, 'assets', 'mid-M.js'), 'export { q } from "./lazy-L.js";');
		expect(checkShipped([pack], site, null)).toEqual([]);
		// 4. the label in the entry file itself; a worker import is never followed; a remote script is not our bundle
		writeFileSync(join(site, 'assets', 'index-A.js'), 'import "./w.worker-X.js"; const x = "Mods";');
		writeFileSync(join(site, 'assets', 'w.worker-X.js'), 'w="Treasure Siege"');
		expect(checkShipped([pack], site, null).join('\n')).toMatch(/does not hold the label/);
		writeFileSync(join(site, 'assets', 'index-A.js'), 'const x = "Treasure Siege";');
		expect(checkShipped([pack], site, null)).toEqual([]);
		// 5. an index.html with no script at all holds nothing
		writeFileSync(join(site, 'index.html'), page('<script src="https://cdn.example/x.js"></script>'));
		expect(checkShipped([pack], site, null).join('\n')).toMatch(/does not hold the label/);
	});

	it('the quoted labels of the test pack are needles too: "Probe" and "Probe Shooter" (D2); a library word such as numLightProbes, and the identifier probe, are not', () => {
		for (const bad of ['x="Probe"', 'x="Probe Shooter"']) {
			const d = temp('bare');
			writeFileSync(join(d, 'a.js'), bad);
			expect(checkDist([d]).length, bad).toBeGreaterThan(0);
		}
		const ok = temp('bare-ok');
		writeFileSync(join(ok, 'a.js'), 'const n = ",t.numLightProbes>0?"; const p = "probes"; const q = "Probe-free"; const names = ["PrimedOverlay","probe","pulse"];');
		expect(checkDist([ok])).toEqual([]);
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

	/** What a good site folder holds for the shipped packs: every tile as an atlas key and every label in a bundle (nothing when none ships). */
	const goodSite = (dir: string): void => {
		writeFileSync(join(dir, 'a.js'), `const x = "shooter"; const labels = ${JSON.stringify(SHIPPED_ALL.map((p) => p.label))};`);
		writeFileSync(join(dir, 'atlas.json'), JSON.stringify({ tiles: Object.fromEntries(SHIPPED_ALL.flatMap((p) => Object.keys(p.derivedTextures)).map((t) => [t, {}])) }));
	};

	it('--site-only checks dist/ alone (the postbuild step); with no flag the SDK dist is required too and a missing one fails closed', () => {
		const clean = temp('site-clean');
		goodSite(clean);
		const cwd = siteWith(clean);
		const site = runIn(cwd, '--site-only');
		expect(site.status, site.stderr).toBe(0);
		expect(site.stdout).toMatch(/check-dist: ok \(dist\)/);
		const both = runIn(cwd);
		expect(both.status).toBe(1);
		expect(both.stderr).toMatch(/packages\/minicraft-bot\/dist: does not exist/);
	});

	it('--site-only fails when a shipped pack\'s tile or label is missing from dist/ (the positive check), and passes when all are there', () => {
		// Catches a site built from the wrong tree (siege not shipped) or deployed with an old atlas: the CLI must say which.
		expect(SHIPPED_ALL.length, 'a pack ships').toBeGreaterThan(0);
		const label = SHIPPED_ALL[0].label, tile = Object.keys(SHIPPED_ALL[0].derivedTextures)[0];
		const noTile = temp('site-no-tile');
		goodSite(noTile);
		writeFileSync(join(noTile, 'atlas.json'), '{"tiles":{}}');
		const r1 = runIn(siteWith(noTile), '--site-only');
		expect(r1.status).toBe(1);
		expect(r1.stderr).toContain(`has no tile "${tile}"`);
		const noLabel = temp('site-no-label');
		goodSite(noLabel);
		writeFileSync(join(noLabel, 'a.js'), 'const x = "shooter";');
		const r2 = runIn(siteWith(noLabel), '--site-only');
		expect(r2.status).toBe(1);
		expect(r2.stderr).toContain(`does not hold the label "${label}"`);
		const good = temp('site-good');
		goodSite(good);
		expect(runIn(siteWith(good), '--site-only').status).toBe(0);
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


// ---- The canary check (siege spec C section 11, plan C5.2): the mod token must reach no bundle ----

describe('check-dist --canary (siege spec C section 11)', () => {
	/** Three canary output folders that pass: the site holds the player canary, the host holds its label. */
	function clean(): { site: string; sdk: string; host: string } {
		const site = temp('can-site'), sdk = temp('can-sdk'), host = temp('can-host');
		writeFileSync(join(site, 'index.js'), `const t = "${PLAYER_CANARY}";`);
		writeFileSync(join(sdk, 'index.js'), 'export const x = 1;');
		writeFileSync(join(host, 'modhost.mjs'), 'const label = "Treasure Siege";');
		return { site, sdk, host };
	}

	it('the canary values and the names a source could use are the ones of the plan', () => {
		expect(PLAYER_CANARY).toBe('player-canary');
		expect(MOD_CANARY).toBe('mod-canary-7f3a');
		expect([...MOD_TOKEN_ENV_NAMES].sort()).toEqual(['MC_MOD_TOKEN', 'VITE_MC_MOD_TOKEN', 'VITE_MINICRAFT_MOD_TOKEN', 'VITE_MOD_TOKEN']);
		const env = canaryEnv({ PATH: '/bin' });
		expect(env.VITE_MINICRAFT_MP_TOKEN).toBe(PLAYER_CANARY);
		for (const n of MOD_TOKEN_ENV_NAMES) expect(env[n], n).toBe(MOD_CANARY);
		// A token already in the shell never leaks into the canary build as a real value.
		expect(canaryEnv({ MC_TOKEN: 'real', MC_MOD_TOKEN: 'real-mod', VITE_MINICRAFT_API_URL: 'https://x' }).MC_MOD_TOKEN).toBe(MOD_CANARY);
		expect(canaryEnv({ VITE_MINICRAFT_API_URL: 'https://x' }).VITE_MINICRAFT_API_URL).toBe('');
	});

	it('passes three clean folders', () => {
		expect(checkCanary(clean())).toEqual([]);
	});

	it('reports the mod canary in the site, the SDK or the host (js, map, json, html alike)', () => {
		for (const [where, file] of [['site', 'a.js'], ['site', 'a.js.map'], ['sdk', 'b.mjs'], ['host', 'c.json'], ['site', 'index.html']] as const) {
			const dirs = clean();
			writeFileSync(join(dirs[where], file), `x = "${MOD_CANARY}"`);
			const errs = checkCanary(dirs).join('\n');
			expect(errs, `${where}/${file}`).toContain(`${file}: contains the mod token canary`);
		}
	});

	it('the positive control: a site without the player canary fails (the build may not inline values, or the search may be blind)', () => {
		const dirs = clean();
		writeFileSync(join(dirs.site, 'index.js'), 'const t = "";');
		expect(checkCanary(dirs).join('\n')).toMatch(/positive control missing/);
	});

	it('fails closed: a missing or empty folder is an error, for each of the three', () => {
		for (const where of ['site', 'sdk', 'host'] as const) {
			const dirs = clean();
			dirs[where] = join(temp('gone'), 'nope');
			expect(checkCanary(dirs).join('\n'), where).toMatch(/does not exist \(fail closed/);
			const empty = clean();
			empty[where] = temp('can-empty');
			expect(checkCanary(empty).join('\n'), where).toMatch(/holds no file \(fail closed\)/);
		}
	});

	it('the host bundle must be modhost.mjs, hold the label "Treasure Siege" and no probe_ name', () => {
		const noFile = clean();
		rmSync(join(noFile.host, 'modhost.mjs'));
		writeFileSync(join(noFile.host, 'other.mjs'), '// "Treasure Siege"');
		expect(checkCanary(noFile).join('\n')).toMatch(/modhost\.mjs: does not exist/);
		const noLabel = clean();
		writeFileSync(join(noLabel.host, 'modhost.mjs'), 'const label = "Mods";');
		expect(checkCanary(noLabel).join('\n')).toMatch(/modhost\.mjs: does not hold the label "Treasure Siege"/);
		const probe = clean();
		writeFileSync(join(probe.host, 'modhost.mjs'), 'const label = "Treasure Siege"; const t = "probe_shooter";');
		expect(checkCanary(probe).join('\n')).toMatch(/modhost\.mjs: contains "probe_"/);
	});

	it('a real build of the site, the SDK and the host with the canary values leaks no mod token, and the site holds the player canary', () => {
		const root = temp('can-real');
		const dirs = buildCanary(root);
		expect(checkCanary(dirs)).toEqual([]);
	}, 300_000);
});
