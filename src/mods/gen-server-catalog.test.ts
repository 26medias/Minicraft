import { describe, it, expect } from 'vitest';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CATALOG = 'server/internal/proto/catalog_gen.go';
const MODS = 'server/internal/proto/mods_gen.go';

/** Runs `gen-server-catalog --check` on the two given Go files. */
function check(catalogFile: string, modsFile: string): { status: number | null; out: string } {
	const r = spawnSync('npx', ['tsx', 'scripts/gen-server-catalog.ts', '--check', '--file', catalogFile, '--mods-file', modsFile], { encoding: 'utf8' });
	return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/** Copies the committed files to a temp folder and edits one of them. */
function tempCopies(edit: (file: 'catalog' | 'mods', text: string) => string) {
	const dir = mkdtempSync(join(tmpdir(), 'gen-server-catalog-'));
	const catalog = join(dir, 'catalog_gen.go');
	const mods = join(dir, 'mods_gen.go');
	copyFileSync(CATALOG, catalog);
	copyFileSync(MODS, mods);
	writeFileSync(catalog, edit('catalog', readFileSync(catalog, 'utf8')));
	writeFileSync(mods, edit('mods', readFileSync(mods, 'utf8')));
	return { catalog, mods };
}

describe('gen-server-catalog --check (spec C C26)', () => {
	it('passes on the committed files', () => {
		const r = check(CATALOG, MODS);
		expect(r.out).toMatch(/up to date/);
		expect(r.status).toBe(0);
	}, 60_000);

	it('fails when the siege range in mods_gen.go is changed (Hi 1298)', () => {
		const c = tempCopies((f, t) => (f === 'mods' ? t.replace('Hi: 1299', 'Hi: 1298') : t));
		expect(readFileSync(c.mods, 'utf8')).toContain('Hi: 1298');
		const r = check(c.catalog, c.mods);
		expect(r.status).toBe(1);
		expect(r.out).toMatch(/mods_gen\.go/);
	}, 60_000);

	it('fails when BedrockID in catalog_gen.go is changed (34)', () => {
		const c = tempCopies((f, t) => (f === 'catalog' ? t.replace(/BedrockID = \d+/, 'BedrockID = 34') : t));
		expect(readFileSync(c.catalog, 'utf8')).toContain('BedrockID = 34');
		const r = check(c.catalog, c.mods);
		expect(r.status).toBe(1);
		expect(r.out).toMatch(/catalog_gen\.go/);
	}, 60_000);

	it('the committed catalog_gen.go holds a BedrockID read from the bedrock row', () => {
		expect(readFileSync(CATALOG, 'utf8')).toMatch(/const BedrockID = \d+/);
	});
});
