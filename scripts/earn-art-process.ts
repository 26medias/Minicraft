import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { argv, cwd, exit } from 'node:process';
import sharp from 'sharp';
import { EARN_ACHIEVEMENT_ROWS } from '../src/data/earn/achievements.earn.data.js';
import { EARN_RESEARCH } from '../src/data/earn/earn-research.js';

/**
 * One-shot: turns the 1024 px generated originals (outside git) into the 128 px WebP files the game ships (earn plan 7, Task 1).
 *   npm run earn-art [-- <originals dir>]
 * The originals are `st_<sticker id>.png` (58) and `rs_<research id>.png` (58: the 54 earn cards and the 4 Wide Placing cards). For each file:
 * crop to the box of the pixels with alpha above 8, pad to a square with transparent borders, resize to 128 x 128 (Lanczos), write WebP
 * (quality 84, effort 6, alpha kept) to `src/assets/earn/stickers/<id>.webp` or `src/assets/earn/research/<id>.webp`.
 * It refuses when an expected original is missing (or an original has no id), and when an output is above 40 KB. Running it twice gives the same files.
 */

const SIZE = 128;
const ALPHA_MIN = 8;
const QUALITY = 84;
const EFFORT = 6;
const MAX_BYTES = 40 * 1024;
const DEFAULT_SOURCE = 'docs/superpowers/specs/earn-blocks-draft/art-source';
const OUT_DIR = 'src/assets/earn';
/** The Wide Placing cards are core research (`src/data/research.data.ts`), not earn cards: they have art too. */
const SHAPE_IDS = ['shape_2x4', 'shape_4x4', 'shape_4x10', 'shape_10x10'];

type Kind = { prefix: 'st' | 'rs'; dir: 'stickers' | 'research'; ids: string[] };
const KINDS: Kind[] = [
	{ prefix: 'st', dir: 'stickers', ids: EARN_ACHIEVEMENT_ROWS.map((r) => r.id) },
	{ prefix: 'rs', dir: 'research', ids: [...EARN_RESEARCH.map((r) => r.id), ...SHAPE_IDS] },
];

/** The box [left, top, width, height] of the pixels with alpha above ALPHA_MIN, or null when there is none. */
function alphaBox(rgba: Buffer, width: number, height: number): { left: number; top: number; width: number; height: number } | null {
	let x0 = width, y0 = height, x1 = -1, y1 = -1;
	for (let y = 0; y < height; y++) {
		const row = y * width * 4;
		for (let x = 0; x < width; x++) {
			if (rgba[row + x * 4 + 3] > ALPHA_MIN) {
				if (x < x0) x0 = x;
				if (x > x1) x1 = x;
				if (y < y0) y0 = y;
				y1 = y;
			}
		}
	}
	return x1 < 0 ? null : { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

async function convert(file: string): Promise<Buffer> {
	const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const box = alphaBox(data, info.width, info.height);
	if (box === null) throw new Error(`${file}: the image is fully transparent`);
	return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
		.extract(box)
		.resize(SIZE, SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: 'lanczos3' })
		.webp({ quality: QUALITY, effort: EFFORT })
		.toBuffer();
}

async function main(): Promise<void> {
	const source = resolve(cwd(), argv[2] ?? DEFAULT_SOURCE);
	if (!existsSync(source)) {
		console.error(`The folder of the originals does not exist: ${source}`);
		exit(1);
	}
	const present = new Set(readdirSync(source).filter((f) => f.endsWith('.png')));
	const missing: string[] = [];
	const unknown: string[] = [];
	for (const k of KINDS) {
		for (const id of k.ids) if (!present.has(`${k.prefix}_${id}.png`)) missing.push(`${k.prefix}_${id}.png`);
		const known = new Set(k.ids.map((id) => `${k.prefix}_${id}.png`));
		for (const f of present) if (f.startsWith(`${k.prefix}_`) && !known.has(f)) unknown.push(f);
	}
	if (missing.length > 0 || unknown.length > 0) {
		if (missing.length > 0) console.error(`Missing originals (${missing.length}): ${missing.join(', ')}`);
		if (unknown.length > 0) console.error(`Originals with no sticker or research id (${unknown.length}): ${unknown.join(', ')}`);
		exit(1);
	}

	const counts: Record<string, number> = {};
	let total = 0;
	let largest = { file: '', bytes: 0 };
	const tooBig: string[] = [];
	for (const k of KINDS) {
		const dir = join(OUT_DIR, k.dir);
		mkdirSync(dir, { recursive: true });
		for (const id of k.ids) {
			const out = await convert(join(source, `${k.prefix}_${id}.png`));
			const path = join(dir, `${id}.webp`);
			if (out.length > MAX_BYTES) tooBig.push(`${path} (${out.length} bytes)`);
			else writeFileSync(path, out);
			total += out.length;
			if (out.length > largest.bytes) largest = { file: path, bytes: out.length };
		}
		counts[k.dir] = k.ids.length;
	}
	if (tooBig.length > 0) {
		console.error(`Outputs above ${MAX_BYTES / 1024} KB (not written): ${tooBig.join(', ')}`);
		exit(1);
	}
	const onDisk = KINDS.reduce((n, k) => n + readdirSync(join(OUT_DIR, k.dir)).reduce((m, f) => m + statSync(join(OUT_DIR, k.dir, f)).size, 0), 0);
	console.log(`${counts.stickers} stickers, ${counts.research} research; ${Math.round(total / 1024)} KB in all (${onDisk} bytes on disk); largest ${largest.file} ${(largest.bytes / 1024).toFixed(1)} KB`);
}

void main();
