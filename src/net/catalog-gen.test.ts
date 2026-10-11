import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BASE_BLOCKS } from '../data/blocks.base.data';
import { CATALOG_BLOCKS } from '../data/blocks.catalog.data';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { EXTRA_BLOCKS } from '../data/blocks.extra.data';
import { ACTIVE_PACKS, packBlocks } from '../mods/registry';
import { TREASURE_ID } from './kingdom-box';

const GO = 'server/internal/proto/catalog_gen.go';
const TSX = resolve('node_modules/.bin/tsx');
/** The highest id of the core rows: BASE, CATALOG and EXTRA (ruling A16). */
const coreMax = [...BASE_BLOCKS, ...CATALOG_BLOCKS, ...EXTRA_BLOCKS].reduce((a, b) => Math.max(a, b.id), 0);

const made: string[] = [];
const temp = (): string => { const d = mkdtempSync(join(tmpdir(), 'mc-catalog-')); made.push(d); return d; };
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

/**
 * The server rejects ops with ids above its generated CatalogMax (spec §5, G12). A block added
 * without `npm run gen-server-catalog` would make the server kick every edit that places it, so
 * the committed Go constant must match the catalog.
 */
describe('server/internal/proto/catalog_gen.go', () => {
	it('CatalogMax equals the highest CORE block id (run `npm run gen-server-catalog`), and stays 1009 with packs compiled in', () => {
		const src = readFileSync(GO, 'utf8');
		const m = /^const CatalogMax = (\d+)$/m.exec(src);
		expect(m, 'catalog_gen.go has no `const CatalogMax = N` line').not.toBeNull();
		expect(Number(m![1])).toBe(coreMax);
		expect(coreMax).toBe(1009);
	});

	it('TreasureID equals the treasure_block row id, and TREASURE_ID agrees (kingdoms spec §3)', () => {
		// Catches the Go constant hard-coded or left stale after a renumber: the server would create
		// kingdoms on the wrong block (or never), while every client looks for 1009.
		const src = readFileSync(GO, 'utf8');
		const m = /^const TreasureID = (\d+)$/m.exec(src);
		expect(m, 'catalog_gen.go has no `const TreasureID = N` line').not.toBeNull();
		expect(Number(m![1])).toBe(BLOCK_BY_NAME['treasure_block'].id);
		expect(TREASURE_ID).toBe(BLOCK_BY_NAME['treasure_block'].id);
	});

	it('no pack id is at or below CatalogMax (a pack block would then pass the server\'s id filter as a core block)', () => {
		// Catches a pack range that drifts into the core: its ids would be accepted by an old server and mean another block.
		for (const p of ACTIVE_PACKS) {
			expect(p.idRange[0], p.name).toBeGreaterThan(coreMax);
			for (const b of packBlocks([p])) expect(b.id, b.name).toBeGreaterThan(coreMax);
		}
	});
});

describe('gen-server-catalog --check (subprocess)', () => {
	const run = (cwd: string, script: string, ...args: string[]) => spawnSync(TSX, [script, ...args], { cwd, encoding: 'utf8' });

	it('exits 0 on the committed Go file and never writes it', () => {
		const before = readFileSync(GO, 'utf8');
		const r = run(process.cwd(), 'scripts/gen-server-catalog.ts', '--check');
		expect(r.status, r.stderr).toBe(0);
		expect(r.stdout).toMatch(/is up to date \(CatalogMax = 1009/);
		expect(readFileSync(GO, 'utf8')).toBe(before);
	});

	it('exits 1 when the Go file is edited, and leaves the edited file as it found it (it never writes)', () => {
		// Catches a --check that regenerates the file (a CI run would then "fix" a stale file instead of failing).
		const dir = temp();
		const file = join(dir, 'catalog_gen.go');
		writeFileSync(file, readFileSync(GO, 'utf8').replace('CatalogMax = 1009', 'CatalogMax = 1010'));
		const edited = readFileSync(file, 'utf8');
		const r = run(process.cwd(), 'scripts/gen-server-catalog.ts', '--check', '--file', file);
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/differs from the catalog \(CatalogMax = 1009/);
		expect(readFileSync(file, 'utf8')).toBe(edited);
		expect(readFileSync(GO, 'utf8')).toMatch(/CatalogMax = 1009/);
	});

	it('exits 1 when a pack id is added to the core rows (the max would move), in a temp copy of the sources', () => {
		// The instrument for ruling A16: the same script, run on core rows that hold a pack id, must disagree with the committed Go file.
		const dir = temp();
		mkdirSync(join(dir, 'scripts'));
		mkdirSync(join(dir, 'src/data'), { recursive: true });
		copyFileSync('scripts/gen-server-catalog.ts', join(dir, 'scripts/gen-server-catalog.ts'));
		for (const f of ['blocks.base.data.ts', 'blocks.catalog.data.ts', 'blocks.extra.data.ts']) copyFileSync(`src/data/${f}`, join(dir, 'src/data', f));
		cpSync('server/internal/proto', join(dir, 'server/internal/proto'), { recursive: true });
		// The script also reads the shipped packs (mods_gen.go, C0a.3): link the pack code, which this test does not change.
		symlinkSync(resolve('src/mods'), join(dir, 'src/mods'));
		symlinkSync(resolve('mods'), join(dir, 'mods'));
		const extra = join(dir, 'src/data/blocks.extra.data.ts');
		const rogue = `{ id: 65000, name: 'rogue_pack_block', label: 'Rogue', solid: true, transparent: false, translucent: false, group: 'basics', hardness: 1, lightLevel: 0, lightFilter: 15, liquid: 'none', textures: null },\n\t`;
		writeFileSync(extra, readFileSync(extra, 'utf8').replace('export const EXTRA_BLOCKS: BlockDef[] = [\n\t', `export const EXTRA_BLOCKS: BlockDef[] = [\n\t${rogue}`));
		const ok = run(process.cwd(), 'scripts/gen-server-catalog.ts', '--check');
		expect(ok.status).toBe(0);
		const r = run(dir, join(dir, 'scripts/gen-server-catalog.ts'), '--check');
		expect(r.status, r.stdout + r.stderr).toBe(1);
		expect(r.stderr).toMatch(/CatalogMax = 65000/);
	});
});
