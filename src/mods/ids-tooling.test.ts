import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allocateIds, genModIdsForPack, lockErrors } from '../../scripts/gen-mod-ids';
import { checkModIds } from '../../scripts/check-mod-ids';
import { fixturePack } from './pack-fixture';

const made: string[] = [];
const temp = (tag: string): string => { const d = mkdtempSync(join(tmpdir(), `mc-ids-${tag}-`)); made.push(d); return d; };
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const rows = fixturePack().blocks;
const def = { blocks: rows, idRange: [5000, 5099] as const };

describe('allocateIds (spec §3.2: append-only)', () => {
	it('gives 8 ids to a facing row, 2 to empty-only, 1 to plain and item, from the start of the range', () => {
		// Catches a wrong row size: the next row would overlap a facing row's variants.
		expect(allocateIds(def, {})).toEqual({ fix_gun: 5000, fix_mine: 5008, fix_plain: 5010, fix_item: 5011 });
	});

	it('never edits an entry; a new row is appended after the highest reserved id', () => {
		const out = allocateIds(def, { fix_gun: 5000, fix_mine: 5008 });
		expect(out).toEqual({ fix_gun: 5000, fix_mine: 5008, fix_plain: 5010, fix_item: 5011 });
		// Existing ids stay even when they are out of order or sparse.
		expect(allocateIds(def, { fix_plain: 5050 })).toEqual({ fix_plain: 5050, fix_gun: 5051, fix_mine: 5059, fix_item: 5061 });
	});

	it('a row removed from pack.ts keeps its ids reserved (as 8, since its form is unknown)', () => {
		// Catches reusing a removed row's ids: an old save would load that row's blocks as a different block.
		const out = allocateIds({ ...def, blocks: rows.filter((b) => b.name !== 'fix_gun') }, { fix_gun: 5000 });
		expect(out.fix_gun).toBe(5000);
		expect(out.fix_mine).toBe(5008);
		expect(Object.keys(out)).toEqual(['fix_gun', 'fix_mine', 'fix_plain', 'fix_item']);
	});

	it('throws when the range is full', () => {
		expect(() => allocateIds({ ...def, idRange: [5000, 5005] }, {})).toThrow(/range/);
	});
});

describe('genModIdsForPack (writes ids.json and ids.lock.json)', () => {
	const read = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, number>;

	it('writes both files with the same entries, and a second run changes nothing', () => {
		const dir = temp('gen');
		genModIdsForPack(fixturePack(), dir);
		const first = readFileSync(join(dir, 'ids.json'), 'utf8');
		expect(read(dir, 'ids.json')).toEqual({ fix_gun: 5000, fix_mine: 5008, fix_plain: 5010, fix_item: 5011 });
		expect(readFileSync(join(dir, 'ids.lock.json'), 'utf8')).toBe(first);
		genModIdsForPack(fixturePack(), dir);
		expect(readFileSync(join(dir, 'ids.json'), 'utf8')).toBe(first);
	});

	it('refuses to run when ids.json differs from the lock (a hand edit) and writes nothing', () => {
		const dir = temp('hand');
		genModIdsForPack(fixturePack(), dir);
		const edited = { ...read(dir, 'ids.json'), fix_gun: 5200 };
		writeFileSync(join(dir, 'ids.json'), JSON.stringify(edited));
		expect(() => genModIdsForPack(fixturePack(), dir)).toThrow(/lock/);
		expect(read(dir, 'ids.lock.json').fix_gun).toBe(5000);
	});
});

describe('lockErrors (a hand edit goes red)', () => {
	const ids = { a: 1100, b: 1108 };
	it('is empty when ids.json equals the lock', () => {
		expect(lockErrors('p', ids, { ...ids })).toEqual([]);
	});
	it('names a rewritten id, an entry missing from the lock and an entry missing from ids.json', () => {
		expect(lockErrors('p', { a: 1101, b: 1108 }, ids).join('\n')).toMatch(/a: 1101 in ids.json, 1100 in the lock/);
		expect(lockErrors('p', { ...ids, c: 1110 }, ids).join('\n')).toMatch(/c is not in the lock/);
		expect(lockErrors('p', { a: 1100 }, ids).join('\n')).toMatch(/b is in the lock but not in ids.json/);
	});
});

describe('every pack in mods/ keeps ids.json equal to ids.lock.json', () => {
	const packs = readdirSync('mods', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
	it('lists the test pack and the pending siege', () => {
		expect(packs).toContain('_test');
		expect(packs).toContain('siege');
	});
	for (const name of packs) {
		it(`${name}: ids.json equals ids.lock.json`, () => {
			const ids = JSON.parse(readFileSync(`mods/${name}/ids.json`, 'utf8')) as Record<string, number>;
			const lock = JSON.parse(readFileSync(`mods/${name}/ids.lock.json`, 'utf8')) as Record<string, number>;
			expect(lockErrors(name, ids, lock)).toEqual([]);
		});
	}
});

describe('check-mod-ids --base (fails closed)', () => {
	const git = (cwd: string, ...args: string[]) => {
		const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
		if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
		return r.stdout;
	};
	const write = (repo: string, rel: string, data: unknown) => {
		mkdirSync(join(repo, rel, '..'), { recursive: true });
		writeFileSync(join(repo, rel), typeof data === 'string' ? data : JSON.stringify(data));
	};
	/** A repo whose branch `staging` holds mods/p with the given files, then returns it checked out on `work`. */
	function repo(files: Record<string, unknown>): string {
		const dir = temp('git');
		git(dir, 'init', '-b', 'staging');
		write(dir, 'README', 'x');
		for (const [rel, data] of Object.entries(files)) write(dir, rel, data);
		git(dir, 'add', '-A');
		git(dir, 'commit', '-m', 'base');
		git(dir, 'checkout', '-b', 'work');
		return dir;
	}
	const both = (ids: Record<string, number>) => ({ 'mods/p/ids.json': ids, 'mods/p/ids.lock.json': ids });

	it('passes when the working copy only appends', () => {
		const dir = repo(both({ a: 1100 }));
		write(dir, 'mods/p/ids.json', { a: 1100, b: 1101 });
		write(dir, 'mods/p/ids.lock.json', { a: 1100, b: 1101 });
		expect(checkModIds({ repo: dir, base: 'staging' })).toEqual([]);
	});

	it('passes for a brand new pack and for a base with no mods folder at all', () => {
		const dir = repo({});
		write(dir, 'mods/new/ids.json', { a: 1100 });
		write(dir, 'mods/new/ids.lock.json', { a: 1100 });
		expect(checkModIds({ repo: dir, base: 'staging' })).toEqual([]);
	});

	it('fails when an id was rewritten, in ids.json or in the lock', () => {
		const dir = repo(both({ a: 1100 }));
		write(dir, 'mods/p/ids.json', { a: 1101 });
		expect(checkModIds({ repo: dir, base: 'staging' }).join('\n')).toMatch(/p: a was 1100 at staging, now 1101 in ids.json/);
		write(dir, 'mods/p/ids.json', { a: 1100 });
		write(dir, 'mods/p/ids.lock.json', { a: 1105 });
		expect(checkModIds({ repo: dir, base: 'staging' }).join('\n')).toMatch(/now 1105 in ids.lock.json/);
	});

	it('fails when an entry or a whole pack folder was removed', () => {
		const dir = repo(both({ a: 1100, b: 1101 }));
		write(dir, 'mods/p/ids.json', { a: 1100 });
		write(dir, 'mods/p/ids.lock.json', { a: 1100 });
		expect(checkModIds({ repo: dir, base: 'staging' }).join('\n')).toMatch(/p: b was 1101 at staging and is gone from ids.json/);
		rmSync(join(dir, 'mods/p'), { recursive: true });
		expect(checkModIds({ repo: dir, base: 'staging' }).join('\n')).toMatch(/p: the pack folder exists at staging and is gone/);
	});

	it('FAILS CLOSED when the base has the pack folder but not its ids copy, and when the base ref does not exist', () => {
		// Catches a check that skips what it cannot read: a pack that rewrote ids would pass because the base copy was missing.
		const dir = repo({ 'mods/p/pack.ts': 'x', 'mods/p/ids.lock.json': { a: 1100 } });
		write(dir, 'mods/p/ids.json', { a: 1100 });
		expect(checkModIds({ repo: dir, base: 'staging' }).join('\n')).toMatch(/p: ids.json is missing at staging/);
		expect(checkModIds({ repo: dir, base: 'nope' }).join('\n')).toMatch(/base ref nope/);
	});

	it('the real repo passes against staging (no pack there yet) and the CLI exits 0', () => {
		const run = spawnSync('npx', ['tsx', 'scripts/check-mod-ids.ts', '--base', 'staging'], { encoding: 'utf8' });
		expect(run.stdout + run.stderr).toMatch(/check-mod-ids: ok/);
		expect(run.status).toBe(0);
		const bad = spawnSync('npx', ['tsx', 'scripts/check-mod-ids.ts', '--base', 'no-such-ref'], { encoding: 'utf8' });
		expect(bad.status).toBe(1);
		expect(existsSync('mods/_test/ids.json')).toBe(true);
	});
});
