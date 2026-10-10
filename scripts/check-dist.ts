/**
 * Fails when a production build carries the test pack (mod system spec §3.1):
 *   npx tsx scripts/check-dist.ts [dir ...]        (default: dist and packages/minicraft-bot/dist)
 *   npx tsx scripts/check-dist.ts --site-only      (dist only: the `postbuild` step of `npm run build`, which does not build the SDK)
 * Scans every text file (js, map, json, html, css, d.ts) for the test pack's names (`probe_` covers its blocks, tiles
 * and research), its module paths (`_test/pack.ts`, `_test/ids.json`, `_test/rules`) and a dev-pack atlas (atlas.json
 * holds `probe_` tiles). It FAILS CLOSED: a folder that is missing or holds no file is an error, so the gate cannot
 * pass because the SDK was not built (run `npm run build` and `npm run build:bot` first).
 * The needles are NOT a list of the registry's import line: a source map may quote `import testPack from '../../mods/_test/pack'`.
 *
 * Siege spec §10.2, two more checks that read the pack lists (src/mods/pending.ts and shipped.ts):
 *   - NEGATIVE: the tile names of every PENDING pack must not appear in a production bundle (a pending pack is compiled under the dev
 *     flag only; this proves the one-pure-function pattern of its module still lets Rollup drop it). Vacuous once nothing is pending.
 *   - POSITIVE: for every SHIPPED pack, `dist/atlas.json` holds each of its tiles (literal `"tile"` needles) and the site bundle (and,
 *     without --site-only, the SDK bundle) holds its label. Run with `MC_NO_SHIPPED=1` in the environment the check reads the full list
 *     anyway (`SHIPPED_ALL`), so a bad build cannot hide by emptying the list.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PENDING_PACKS } from '../src/mods/pending';
import { SHIPPED_ALL } from '../src/mods/shipped';
import type { PackDef } from '../src/mods/types';

// `probe_` covers the test pack's blocks, tiles and research. The quoted labels ("Probe", "Probe Shooter") cover what `probe_` does not;
// quoted, so a library word such as numLightProbes does not match. The bare pack name "probe" is NOT a needle: a source map's `names`
// list holds an identifier called `probe` (the real game), so it would fail every build.
export const NEEDLES = ['probe_', '"Probe"', '"Probe Shooter"', '_test/pack.ts', '_test/ids.json', '_test/rules'] as const;
const TEXT = /\.(js|mjs|cjs|map|json|html|css|txt|webmanifest|ts)$/;

function files(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const p = join(dir, e.name);
		return e.isDirectory() ? files(p) : [p];
	});
}

/** Every tile name of the packs: they start with the pack name and are string literals in the bundle that draws them. */
export const tileNames = (packs: readonly PackDef[]): string[] => packs.flatMap((p) => Object.keys(p.derivedTextures));
/** Needles that must be absent from a production bundle: the tiles of the pending packs. */
export const pendingNeedles = (): string[] => tileNames(PENDING_PACKS);

/** The problems found in these folders (empty = clean). `absent` are extra needles that must not appear (default: the pending packs' tiles). */
export function checkDist(dirs: readonly string[], absent: readonly string[] = pendingNeedles()): string[] {
	const errs: string[] = [];
	for (const dir of dirs) {
		if (!existsSync(dir) || !statSync(dir).isDirectory()) { errs.push(`${dir}: does not exist (fail closed: build it first)`); continue; }
		const all = files(dir);
		if (all.length === 0) { errs.push(`${dir}: holds no file (fail closed)`); continue; }
		for (const f of all) {
			if (!TEXT.test(f)) continue;
			const text = readFileSync(f, 'utf8');
			for (const needle of NEEDLES) if (text.includes(needle)) errs.push(`${f}: contains "${needle}" (the test pack is in a production build)`);
			for (const needle of absent) if (text.includes(needle)) errs.push(`${f}: contains "${needle}" (a pending pack is in a production build)`);
		}
	}
	return errs;
}

/** Reads a file, or '' when it does not exist. */
const readOrEmpty = (f: string): string => (existsSync(f) && statSync(f).isFile() ? readFileSync(f, 'utf8') : '');

/**
 * The files of the entry bundle of a site folder: the module scripts that `index.html` loads (`<script src>`; a script that sits in an HTML
 * comment does not count) plus every file they import STATICALLY (`import ... from "./x.js"`, `import "./x.js"`, `export ... from "./x.js"`).
 * A dynamic `import("./x.js")` is a lazy chunk and does not count, and neither does a worker. Returns null when the folder has no `index.html`
 * (the SDK folder), and the list may be empty when `index.html` has no usable script (the caller then reports the label as missing).
 */
export function entryBundle(dir: string): string[] | null {
	const html = join(dir, 'index.html');
	if (!existsSync(html)) return null;
	const page = readFileSync(html, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
	const seen = new Set<string>();
	const queue: string[] = [];
	for (const m of page.matchAll(/<script\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)) {
		if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(m[1]!)) continue; // a remote script is not our bundle
		queue.push(resolve(dir, m[1]!.replace(/^\/+/, '').split(/[?#]/)[0]!));
	}
	while (queue.length) {
		const f = queue.pop()!;
		if (seen.has(f) || !/\.(js|mjs|cjs)$/.test(f) || /\.worker[-.]/.test(f)) continue;
		seen.add(f);
		const text = readOrEmpty(f);
		for (const m of text.matchAll(/\b(?:from|import)\s*["'](\.{1,2}\/[^"']+)["']/g)) queue.push(resolve(f, '..', m[1]!));
	}
	return [...seen];
}

/**
 * True when the MAIN bundle under `dir` holds `needle`. With an `index.html` (the site) the main bundle is the entry bundle (`entryBundle`):
 * the scripts that page loads and their static imports. The three workers also carry the whole siege pack, a source map quotes the sources, and
 * a lazy chunk is not loaded at start, so none of them counts: a label lost from the entry bundle must not be found there.
 * A folder without `index.html` (the SDK) falls back to any code file that is not a worker and not a source map.
 */
function anyFileHolds(dir: string, needle: string): boolean {
	const entry = entryBundle(dir);
	if (entry !== null) return entry.some((f) => readOrEmpty(f).includes(needle));
	return files(dir).some((f) => {
		const name = f.slice(f.lastIndexOf('/') + 1);
		return /\.(js|mjs|cjs|html)$/.test(name) && !/\.worker[-.]/.test(name) && readFileSync(f, 'utf8').includes(needle);
	});
}

/**
 * The positive checks for shipped packs: the site's atlas holds every tile (as a quoted key), and the site bundle and the SDK bundle (when
 * given) hold each label (the site: in the entry bundle that `index.html` loads; the SDK: in a code file that is not a worker and not a source map). A dir that does not exist is reported by `checkDist`, not here.
 */
export function checkShipped(packs: readonly PackDef[], site: string, sdk: string | null): string[] {
	const errs: string[] = [];
	const atlas = join(site, 'atlas.json');
	const atlasText = existsSync(atlas) ? readFileSync(atlas, 'utf8') : null;
	for (const pack of packs) {
		if (atlasText === null) errs.push(`${atlas}: does not exist (the shipped pack ${pack.name} needs its tiles)`);
		else for (const tile of Object.keys(pack.derivedTextures)) if (!atlasText.includes(`"${tile}"`)) errs.push(`${atlas}: has no tile "${tile}" (pack ${pack.name} ships)`);
		for (const [where, dir] of [['site', site], ['SDK', sdk]] as const) {
			if (dir === null || !existsSync(dir) || !statSync(dir).isDirectory()) continue;
			if (!anyFileHolds(dir, pack.label)) errs.push(`${dir}: the ${where} bundle does not hold the label "${pack.label}" (pack ${pack.name} ships)`);
		}
	}
	return errs;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	const args = process.argv.slice(2);
	const siteOnly = args.includes('--site-only');
	const given = args.filter((a) => a !== '--site-only');
	const dirs = given.length ? given : siteOnly ? ['dist'] : ['dist', 'packages/minicraft-bot/dist'];
	const errs = checkDist(dirs);
	// Positive checks only for the default folders (a custom folder list is a unit-test or ad hoc call).
	if (given.length === 0) errs.push(...checkShipped(SHIPPED_ALL, 'dist', siteOnly ? null : 'packages/minicraft-bot/dist'));
	if (errs.length) { console.error(errs.slice(0, 20).join('\n')); process.exit(1); }
	console.log(`check-dist: ok (${dirs.join(', ')})`);
}
