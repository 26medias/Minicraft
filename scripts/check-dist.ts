/**
 * Fails when a production build carries the test pack (mod system spec §3.1):
 *   npx tsx scripts/check-dist.ts [dir ...]        (default: dist and packages/minicraft-bot/dist)
 *   npx tsx scripts/check-dist.ts --site-only      (dist only: the `postbuild` step of `npm run build`, which does not build the SDK)
 * Scans every text file (js, map, json, html, css, d.ts) for the test pack's names (`probe_` covers its blocks, tiles
 * and research), its module paths (`_test/pack.ts`, `_test/ids.json`, `_test/rules`) and a dev-pack atlas (atlas.json
 * holds `probe_` tiles). It FAILS CLOSED: a folder that is missing or holds no file is an error, so the gate cannot
 * pass because the SDK was not built (run `npm run build` and `npm run build:bot` first).
 * The needles are NOT a list of the registry's import line: a source map may quote `import testPack from '../../mods/_test/pack'`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const NEEDLES = ['probe_', '_test/pack.ts', '_test/ids.json', '_test/rules'] as const;
const TEXT = /\.(js|mjs|cjs|map|json|html|css|txt|webmanifest|ts)$/;

function files(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const p = join(dir, e.name);
		return e.isDirectory() ? files(p) : [p];
	});
}

/** The problems found in these folders (empty = clean). */
export function checkDist(dirs: readonly string[]): string[] {
	const errs: string[] = [];
	for (const dir of dirs) {
		if (!existsSync(dir) || !statSync(dir).isDirectory()) { errs.push(`${dir}: does not exist (fail closed: build it first)`); continue; }
		const all = files(dir);
		if (all.length === 0) { errs.push(`${dir}: holds no file (fail closed)`); continue; }
		for (const f of all) {
			if (!TEXT.test(f)) continue;
			const text = readFileSync(f, 'utf8');
			for (const needle of NEEDLES) if (text.includes(needle)) errs.push(`${f}: contains "${needle}" (the test pack is in a production build)`);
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
	if (errs.length) { console.error(errs.slice(0, 20).join('\n')); process.exit(1); }
	console.log(`check-dist: ok (${dirs.join(', ')})`);
}
