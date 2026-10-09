/**
 * Compares every pack's ids.json and ids.lock.json with the copy at the merge base (mod system spec §3.2):
 *   npx tsx scripts/check-mod-ids.ts --base staging
 * An id that was rewritten or removed since the base fails, because saves store ids. It FAILS CLOSED: a base ref
 * that does not resolve, or a pack folder that exists at the base without its ids copy, is an error, never a skip.
 * A pack that does not exist at the base is new and passes. Runs in the verification step.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

type Ids = Record<string, number>;
export type CheckModIdsOptions = { repo: string; base: string };

function git(repo: string, args: string[]): { ok: boolean; out: string } {
	const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
	return { ok: r.status === 0, out: r.stdout };
}

/** The problems found (empty = ok). */
export function checkModIds({ repo, base }: CheckModIdsOptions): string[] {
	if (!git(repo, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).ok) return [`check-mod-ids: base ref ${base} does not resolve (fail closed)`];
	const tree = git(repo, ['ls-tree', '-d', '--name-only', base, 'mods/']);
	const folders = tree.ok ? tree.out.split('\n').filter(Boolean).map((p) => p.replace(/^mods\//, '')) : [];
	const errs: string[] = [];
	for (const pack of folders) {
		if (!existsSync(join(repo, 'mods', pack))) { errs.push(`${pack}: the pack folder exists at ${base} and is gone (its ids must stay reserved)`); continue; }
		for (const file of ['ids.json', 'ids.lock.json']) {
			const show = git(repo, ['show', `${base}:mods/${pack}/${file}`]);
			if (!show.ok) { errs.push(`${pack}: ${file} is missing at ${base} (fail closed: cannot compare)`); continue; }
			const old = JSON.parse(show.out) as Ids;
			const path = join(repo, 'mods', pack, file);
			if (!existsSync(path)) { errs.push(`${pack}: ${file} is gone`); continue; }
			const now = JSON.parse(readFileSync(path, 'utf8')) as Ids;
			for (const [name, id] of Object.entries(old)) {
				if (!(name in now)) errs.push(`${pack}: ${name} was ${id} at ${base} and is gone from ${file}`);
				else if (now[name] !== id) errs.push(`${pack}: ${name} was ${id} at ${base}, now ${now[name]} in ${file}`);
			}
		}
	}
	return errs;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	const i = process.argv.indexOf('--base');
	const base = i >= 0 ? process.argv[i + 1] : undefined;
	if (!base) { console.error('usage: tsx scripts/check-mod-ids.ts --base <ref>'); process.exit(2); }
	const errs = checkModIds({ repo: process.cwd(), base });
	if (errs.length) { console.error(errs.join('\n')); process.exit(1); }
	console.log(`check-mod-ids: ok against ${base}`);
}
