import { Buffer } from 'node:buffer';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { argv, exit } from 'node:process';
import sharp from 'sharp';
import { TEXTURE_TINTS } from './build-atlas-tints.js';

const ATLAS_SIZE = 1024;
const TILE = 16;
const PADDING = 8;                       // POT cell keeps mip 1–3 inside the tile's own padding
const CELL = TILE + PADDING * 2;         // 32
const TILES_PER_ROW = Math.floor(ATLAS_SIZE / CELL); // 32

const ASSETS_DIR = 'src/assets/blocks';

// `MC_NO_SHIPPED=1` builds the atlas of the game before any pack shipped: the committed no-pack golden (siege spec §10.2). A normal
// run has the shipped packs' tiles in it. `--devpack` adds the test pack's tiles (mod system spec §3.1). `--out <dir>` writes atlas.png and atlas.json there
// instead of public/ (the tests build into a temp dir and never touch the atlas on disk). Production never passes --devpack.
const DEVPACK_FLAG = argv.includes('--devpack');
const outArg = argv.indexOf('--out');
const OUT_DIR = outArg >= 0 ? argv[outArg + 1] : 'public';
const OUT_PNG = join(OUT_DIR, 'atlas.png');
const OUT_JSON = join(OUT_DIR, 'atlas.json');

function applyTint(raw: Uint8Array, tint: [number, number, number]): Uint8Array {
	const [tr, tg, tb] = tint;
	const out = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i += 4) {
		out[i + 0] = Math.round((raw[i + 0] * tr) / 255);
		out[i + 1] = Math.round((raw[i + 1] * tg) / 255);
		out[i + 2] = Math.round((raw[i + 2] * tb) / 255);
		out[i + 3] = raw[i + 3];
	}
	return out;
}

async function main() {
	// The flag must be set BEFORE anything that loads blocks.data: static imports hoist above this line, so these are dynamic.
	if (DEVPACK_FLAG) (globalThis as { __MC_DEVPACK__?: boolean }).__MC_DEVPACK__ = true;
	if (process.env.MC_NO_SHIPPED === '1') (globalThis as { __MC_NO_SHIPPED__?: boolean }).__MC_NO_SHIPPED__ = true;
	const { BLOCKS } = await import('../src/data/blocks.data.js');
	const { textureNames } = await import('../src/data/catalog-rules.js');
	const { DERIVED_TEXTURES, PICKAXE_TIERS, greyTint, iconOver, pickaxeIcon, pickaxeIconName, toySide } = await import('../src/data/atlas-derive.js');
	const { DECOR_TEXTURES } = await import('../src/data/texture-sources.js');
	const names = new Set<string>();
	for (const b of BLOCKS) {
		if (b.textures === null) continue;
		for (const name of textureNames(b.textures)) names.add(name);
	}
	// HUD / inventory icons that no block uses (spec §5); drawn, not read from disk.
	const icons = new Map<string, number>(PICKAXE_TIERS.map((t) => [pickaxeIconName(t), t]));
	for (const name of icons.keys()) names.add(name);
	for (const name of DECOR_TEXTURES) names.add(name);

	const sorted = [...names].sort();
	if (sorted.length > TILES_PER_ROW * TILES_PER_ROW) {
		throw new Error(`Atlas too small: ${sorted.length} tiles > ${TILES_PER_ROW ** 2} capacity`);
	}

	const canvas = sharp({
		create: {
			width: ATLAS_SIZE,
			height: ATLAS_SIZE,
			channels: 4,
			background: { r: 0, g: 0, b: 0, alpha: 0 },
		},
	});

	const composites: sharp.OverlayOptions[] = [];
	const tiles: Record<string, { u: number; v: number; w: number; h: number }> = {};

	for (let i = 0; i < sorted.length; i++) {
		const name = sorted[i];
		const col = i % TILES_PER_ROW;
		const row = Math.floor(i / TILES_PER_ROW);
		const x = col * CELL;
		const y = row * CELL;

		const derived = DERIVED_TEXTURES[name];
		const iconTier = icons.get(name);
		let pixels: Uint8Array;
		if (iconTier !== undefined) {
			pixels = pickaxeIcon(iconTier);
		} else {
			const raw = await readTile(derived ? derived.source : name);
			// Derived tiles (Big/Mega TNT): greyscale then tint, from the source's untinted pixels.
			const tint = TEXTURE_TINTS[name];
			pixels = derived ? greyTint(derived.icon ? toySide(raw, derived.icon) : raw, derived.tint, derived.targetLum) : tint ? applyTint(raw, tint) : raw;
			// The treasure block's crown goes over the tinted tile, in its own colour (kingdoms spec §3).
			if (derived?.over) pixels = iconOver(pixels, derived.over.icon, derived.over.colour);
		}

		const padded = padEdgeReplicate(pixels, TILE, PADDING);
		composites.push({
			input: padded,
			left: x,
			top: y,
			raw: { width: CELL, height: CELL, channels: 4 },
		});
		tiles[name] = { u: x + PADDING, v: y + PADDING, w: TILE, h: TILE };
	}

	await mkdir(dirname(OUT_PNG), { recursive: true });
	await canvas.composite(composites).png({ compressionLevel: 9 }).toFile(OUT_PNG);
	await writeFile(
		OUT_JSON,
		JSON.stringify({ size: ATLAS_SIZE, tileSize: TILE, tiles }, null, '\t'),
	);

	console.log(`Wrote ${sorted.length} tiles to ${OUT_PNG} (${ATLAS_SIZE}x${ATLAS_SIZE})`);
}

/** One 16×16 RGBA tile from src/assets/blocks (frame 0 of animated strips). */
async function readTile(name: string): Promise<Uint8Array> {
	const tilePath = join(ASSETS_DIR, `${name}.png`);
	// ensureAlpha() forces 4-channel RGBA regardless of the source PNG's channel count — Mojang's
	// Phase 1 assets mix RGB and RGBA, and padEdgeReplicate's stride math assumes 4 channels.
	// Animated textures are vertical strips of frames; take frame 0 rather than
	// squashing every frame into one tile (which is what water and lava did).
	const meta = await sharp(tilePath).metadata();
	const w = meta.width ?? TILE;
	let img = sharp(tilePath);
	if ((meta.height ?? w) > w) img = img.extract({ left: 0, top: 0, width: w, height: w });
	img = img.resize(TILE, TILE, { kernel: 'nearest' }).ensureAlpha();
	const raw = await img.raw().toBuffer({ resolveWithObject: true });
	if (raw.info.width !== TILE || raw.info.height !== TILE) {
		throw new Error(`Unexpected tile size for ${name}: ${raw.info.width}x${raw.info.height}`);
	}
	if (raw.info.channels !== 4) {
		throw new Error(`Expected 4-channel RGBA for ${name}, got ${raw.info.channels}`);
	}
	return new Uint8Array(raw.data);
}

function padEdgeReplicate(src: Uint8Array, size: number, pad: number): Buffer {
	const cell = size + pad * 2;
	const out = Buffer.alloc(cell * cell * 4);
	const read = (x: number, y: number) => {
		const cx = Math.max(0, Math.min(size - 1, x));
		const cy = Math.max(0, Math.min(size - 1, y));
		return (cy * size + cx) * 4;
	};
	for (let y = 0; y < cell; y++) {
		for (let x = 0; x < cell; x++) {
			const srcIdx = read(x - pad, y - pad);
			const dstIdx = (y * cell + x) * 4;
			out[dstIdx + 0] = src[srcIdx + 0];
			out[dstIdx + 1] = src[srcIdx + 1];
			out[dstIdx + 2] = src[srcIdx + 2];
			out[dstIdx + 3] = src[srcIdx + 3];
		}
	}
	return out;
}

main().catch((err) => {
	console.error(err);
	exit(1);
});
