/**
 * Writes mods/<name>/ids.json and ids.lock.json for every pack (mod system spec §3.2): `npm run gen-mod-ids`.
 * APPEND-ONLY. It gives the next free ids inside the pack's idRange (8 for a facing row, 2 for empty-only, 1 for
 * plain and item rows), and never edits or removes an entry: a row removed from pack.ts keeps its ids reserved.
 * It refuses to run when ids.json and ids.lock.json differ (a hand edit); a unit test says the same for every pack.
 *
 *   npm run gen-mod-ids [-- <folder> ...]     (folders under mods/, default: all that have a pack.ts)
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { PackDef } from '../src/mods/types';

type Ids = Record<string, number>;
const ROW_SIZE = { plain: 1, 'empty-only': 2, facing: 8 } as const;

/** The ids.json entries with the rows of `def` added after the highest reserved id. Existing entries are returned unchanged. */
export function allocateIds(def: Pick<PackDef, 'blocks' | 'idRange'>, existing: Ids): Ids {
	const form = new Map(def.blocks.map((b) => [b.name, b.form] as const));
	// A removed row's form is unknown, so it reserves the largest size.
	const size = (name: string): number => ROW_SIZE[form.get(name) ?? 'facing'];
	const out: Ids = { ...existing };
	let next = def.idRange[0];
	for (const [name, id] of Object.entries(existing)) next = Math.max(next, id + size(name));
	for (const b of def.blocks) {
		if (b.name in out) continue;
		const n = ROW_SIZE[b.form];
		if (next + n - 1 > def.idRange[1]) throw new Error(`gen-mod-ids: the range ${def.idRange[0]}-${def.idRange[1]} has no room for ${b.name} (${n} ids from ${next})`);
		out[b.name] = next;
		next += n;
	}
	return out;
}

/** Problems with an ids.json against its lock: a rewritten id, an entry on one side only. Empty when they agree. */
export function lockErrors(pack: string, ids: Ids, lock: Ids): string[] {
	const errs: string[] = [];
	for (const [name, id] of Object.entries(ids)) {
		if (!(name in lock)) errs.push(`${pack}: ${name} is not in the lock`);
		else if (lock[name] !== id) errs.push(`${pack}: ${name}: ${id} in ids.json, ${lock[name]} in the lock`);
	}
	for (const name of Object.keys(lock)) if (!(name in ids)) errs.push(`${pack}: ${name} is in the lock but not in ids.json`);
	return errs;
}

const readIds = (file: string): Ids => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Ids) : {});
const text = (ids: Ids): string => JSON.stringify(ids, null, '\t') + '\n';

/** Reads ids.json and the lock in `dir`, appends the pack's new rows, writes both. Throws before writing when they disagree. */
export function genModIdsForPack(def: PackDef, dir: string): Ids {
	const ids = readIds(join(dir, 'ids.json')), lock = readIds(join(dir, 'ids.lock.json'));
	const errs = lockErrors(def.name, ids, lock);
	if (errs.length) throw new Error(`gen-mod-ids: ids.json differs from ids.lock.json (a hand edit?)\n${errs.join('\n')}`);
	const next = allocateIds(def, ids);
	writeFileSync(join(dir, 'ids.json'), text(next));
	writeFileSync(join(dir, 'ids.lock.json'), text(next));
	return next;
}

async function main(): Promise<void> {
	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
	const wanted = process.argv.slice(2);
	const folders = wanted.length ? wanted : readdirSync(join(root, 'mods'), { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(root, 'mods', d.name, 'pack.ts'))).map((d) => d.name);
	for (const folder of folders) {
		const dir = join(root, 'mods', folder);
		const def = (await import(pathToFileURL(join(dir, 'pack.ts')).href)).default as PackDef;
		const ids = genModIdsForPack(def, dir);
		console.log(`gen-mod-ids: ${folder} (${def.name}): ${Object.keys(ids).length} rows`);
	}
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
