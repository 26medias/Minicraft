import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

// Plan 7, Task 4 (Review Focus 3): the shipped art is 128 px WebP, small. A 1024 px PNG by mistake would be 1.3 MB each.
const HERE = dirname(fileURLToPath(import.meta.url));
const SIZE = 128;
const MAX_BYTES = 40 * 1024;

const files = ['stickers', 'research'].flatMap((dir) => readdirSync(join(HERE, dir)).map((name) => ({ dir, name, path: join(HERE, dir, name) })));

describe('src/assets/earn: the shipped art files', () => {
	it('has 58 stickers and 58 research files, and nothing else', () => {
		expect(files.filter((f) => f.dir === 'stickers')).toHaveLength(58);
		expect(files.filter((f) => f.dir === 'research')).toHaveLength(58);
		expect(files.filter((f) => !f.name.endsWith('.webp')).map((f) => `${f.dir}/${f.name}`)).toEqual([]);
	});
	it('every file is under 40 KB', () => {
		const big = files.filter((f) => statSync(f.path).size >= MAX_BYTES).map((f) => `${f.dir}/${f.name}`);
		expect(big).toEqual([]);
	});
	it('every file is a real WebP (RIFF header), not a renamed PNG', () => {
		const bad = files.filter((f) => {
			const head = readFileSync(f.path).subarray(0, 12);
			return head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WEBP';
		});
		expect(bad.map((f) => `${f.dir}/${f.name}`)).toEqual([]);
	});
	it('every file is 128 x 128 with an alpha channel', async () => {
		const wrong: string[] = [];
		for (const f of files) {
			const m = await sharp(f.path).metadata();
			if (m.format !== 'webp' || m.width !== SIZE || m.height !== SIZE || m.hasAlpha !== true) wrong.push(`${f.dir}/${f.name}: ${m.format} ${m.width}x${m.height} alpha=${m.hasAlpha}`);
		}
		expect(wrong).toEqual([]);
	});
	it('every file has transparent corners (a cut-out badge, not a filled square)', async () => {
		const solid: string[] = [];
		for (const f of files) {
			const { data, info } = await sharp(f.path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
			const alphaAt = (x: number, y: number): number => data[(y * info.width + x) * 4 + 3];
			if (alphaAt(0, 0) > 8 && alphaAt(SIZE - 1, 0) > 8 && alphaAt(0, SIZE - 1) > 8 && alphaAt(SIZE - 1, SIZE - 1) > 8) solid.push(`${f.dir}/${f.name}`);
		}
		expect(solid).toEqual([]);
	});
});
