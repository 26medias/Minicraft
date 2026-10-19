import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cwd } from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';
import { EARN_ACHIEVEMENT_ROWS } from '../data/earn/achievements.earn.data';
import { EARN_RESEARCH } from '../data/earn/earn-research';
import { artNames, artOrIcon, researchArtUrl, setArtLookupForTests, stickerArtUrl } from './earn-art';

const SHAPE_IDS = ['shape_2x4', 'shape_4x4', 'shape_4x10', 'shape_10x10'];
const sorted = (a: readonly string[]): string[] => [...a].sort();

afterEach(() => setArtLookupForTests(null));

describe('the art names match the ids', () => {
	it('every sticker id has a badge and every badge has a sticker id (58, both directions)', () => {
		// Catches: a renamed or missing file; a badge with no sticker (Review Focus 4).
		const names = artNames().stickers;
		expect(names).toHaveLength(58);
		expect(sorted(names)).toEqual(sorted(EARN_ACHIEVEMENT_ROWS.map((r) => r.id)));
	});
	it('every earn card and every Wide Placing card has an emblem and every emblem has a card (58, both directions)', () => {
		const names = artNames().research;
		expect(names).toHaveLength(58);
		expect(sorted(names)).toEqual(sorted([...EARN_RESEARCH.map((r) => r.id), ...SHAPE_IDS]));
	});
});

describe('the lookups', () => {
	it('a known id gives a non-empty URL; an unknown id gives undefined', () => {
		for (const id of ['pick_1', 'col_boom']) expect(stickerArtUrl(id)).toMatch(/\.webp/);
		for (const id of ['wood_strip', 'shape_10x10']) expect(researchArtUrl(id)).toMatch(/\.webp/);
		expect(stickerArtUrl('no_such')).toBeUndefined();
		expect(researchArtUrl('no_such')).toBeUndefined();
		// A sticker id is not a research id: the two sets do not mix.
		expect(researchArtUrl('pick_1')).toBeUndefined();
		expect(stickerArtUrl('wood_strip')).toBeUndefined();
		// Names that are on Object.prototype are not art.
		expect(stickerArtUrl('constructor')).toBeUndefined();
		expect(researchArtUrl('toString')).toBeUndefined();
	});
	it('the URL of every name is a distinct string', () => {
		const urls = [...artNames().stickers.map(stickerArtUrl), ...artNames().research.map(researchArtUrl)];
		expect(urls.every((u) => typeof u === 'string' && u.length > 0)).toBe(true);
		expect(new Set(urls).size).toBe(116);
	});
	it('artOrIcon says art for a URL and icon for undefined or an empty string', () => {
		expect(artOrIcon('a.webp')).toEqual({ kind: 'art', url: 'a.webp' });
		expect(artOrIcon(undefined)).toEqual({ kind: 'icon' });
		expect(artOrIcon('')).toEqual({ kind: 'icon' });
	});
	it('the test setter replaces the lookups, and null puts them back', () => {
		setArtLookupForTests({ sticker: () => undefined, research: () => 'x.webp' });
		expect(stickerArtUrl('pick_1')).toBeUndefined();
		expect(researchArtUrl('no_such')).toBe('x.webp');
		setArtLookupForTests(null);
		expect(stickerArtUrl('pick_1')).toMatch(/\.webp/);
	});
});

/** The files that the mod host and the bot SDK bundle: the glob must never be in them (the guard throws on it: packages/minicraft-bot/src/guard-plugin.ts). */
const SCANNED = ['src/data', 'src/game', 'src/net', 'src/mods', 'src/engine/world', 'mods'];
/** `import.meta.glob` and the bracket forms `import.meta['glob']`, `import.meta["glob"]`, `import.meta[`glob`]`, with spaces and line breaks anywhere. */
const GLOB = /import\s*\.\s*meta\s*(\.\s*glob|\[\s*['"`]\s*glob\s*['"`]\s*\])/;
/** A `?url` import is a second way to a hashed asset (the guard throws on it too). */
const URL_IMPORT = /['"`][^'"`\n]*\?url(&[^'"`\n]*)?['"`]/;

function sources(dir: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) {
			if (name !== 'node_modules') out.push(...sources(p));
		} else if (/\.(ts|tsx|mts|js|mjs)$/.test(name) && !/\.test\.[a-z]+$/.test(name) && !/\.test-util/.test(name)) {
			out.push(p);
		}
	}
	return out;
}

describe('the glob stays in src/ui', () => {
	it('the pattern catches the plain and the bracket forms (the instrument works)', () => {
		expect(GLOB.test("import.meta.glob('../x/*.webp')")).toBe(true);
		expect(GLOB.test("import.meta['glob']('../x/*.webp')")).toBe(true);
		expect(GLOB.test('import.meta["glob"](x)')).toBe(true);
		expect(GLOB.test('import . meta\n\t. glob(x)')).toBe(true);
		expect(GLOB.test('const meta = import.meta.url')).toBe(false);
		expect(URL_IMPORT.test("import x from './a.webp?url'")).toBe(true);
	});
	it('no file that the mod host or the bot SDK can bundle has a glob or a ?url import', () => {
		const files = SCANNED.flatMap((d) => sources(join(cwd(), d)));
		expect(files.length).toBeGreaterThan(50);
		const bad = files.filter((f) => {
			const text = readFileSync(f, 'utf8');
			return GLOB.test(text) || URL_IMPORT.test(text);
		});
		expect(bad).toEqual([]);
	});
});
