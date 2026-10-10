import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { ACTIVE_PACKS, isDevPack, packByName } from './registry';
import golden from './nopack.golden.json';

const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

type Atlas = { size: number; tiles: Record<string, { u: number; v: number; w: number; h: number }> };
/** Runs scripts/build-atlas.ts into a temp folder (never public/). */
function buildAtlas(...flags: string[]): { dir: string; atlas: Atlas } {
	const dir = mkdtempSync(join(tmpdir(), 'mc-atlas-'));
	made.push(dir);
	const r = spawnSync(resolve('node_modules/.bin/tsx'), ['scripts/build-atlas.ts', ...flags, '--out', dir], { encoding: 'utf8' });
	expect(r.status, r.stderr).toBe(0);
	return { dir, atlas: JSON.parse(readFileSync(join(dir, 'atlas.json'), 'utf8')) as Atlas };
}
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
// Selected by name: the order of ACTIVE_PACKS differs between the pending and the shipped state.
const pack = packByName('probe');
const probeTiles = Object.keys(pack.derivedTextures);
/** The tiles of every compiled pack that is not shipped (the test pack and the pending packs): --devpack adds them, a normal build does not. */
const devTiles = ACTIVE_PACKS.filter(isDevPack).flatMap((p) => Object.keys(p.derivedTextures));

describe('scripts/build-atlas.ts --devpack (spec §3.1)', () => {
	it('holds every probe tile, each at a distinct cell', () => {
		// Catches --devpack not setting the flag before the dynamic import: BLOCKS would have no test pack and the atlas no probe tile.
		const { atlas } = buildAtlas('--devpack');
		expect(probeTiles).toHaveLength(19);
		for (const t of probeTiles) expect(atlas.tiles[t], t).toBeDefined();
		// ...and the pending packs' tiles (the siege stub), so a dev run can draw them.
		expect(devTiles).toEqual(expect.arrayContaining(probeTiles));
		for (const t of devTiles) expect(atlas.tiles[t], t).toBeDefined();
		const cells = new Set(Object.values(atlas.tiles).map((r) => `${r.u},${r.v}`));
		expect(cells.size).toBe(Object.keys(atlas.tiles).length);
	}, 120_000);

	it('draws the packs\' derived rows with their pictures: a top tile holds the arrow colour, an empty tile its dark mark', async () => {
		// Catches build-atlas ignoring `over` for pack rows (a facing block with no arrow on top).
		const { dir, atlas } = buildAtlas('--devpack');
		const count = async (tile: string, rgb: number[]) => {
			const r = atlas.tiles[tile];
			const { data } = await sharp(join(dir, 'atlas.png')).extract({ left: r.u, top: r.v, width: r.w, height: r.h }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
			let n = 0;
			for (let i = 0; i < data.length; i += 4) if (rgb.every((c, k) => data[i + k] === c)) n++;
			return n;
		};
		expect(await count('probe_shooter_top_n', [0xf4, 0xf4, 0xf4])).toBeGreaterThanOrEqual(8);
		expect(await count('probe_shooter_side', [0xf4, 0xf4, 0xf4])).toBe(0);
		expect(await count('probe_shooter_front_empty', [0x30, 0x30, 0x30])).toBeGreaterThanOrEqual(8);
	}, 120_000);

	it('without --devpack the atlas has no probe tile and is byte-identical to the no-pack golden', () => {
		// The production build never passes --devpack: its atlas must not move by one byte (atlas hashes in nopack.golden.json).
		const { dir, atlas } = buildAtlas();
		for (const t of probeTiles) expect(atlas.tiles[t], t).toBeUndefined();
		for (const t of devTiles) expect(atlas.tiles[t], t).toBeUndefined();
		expect(sha(join(dir, 'atlas.json'))).toBe(golden.atlas.jsonSha256);
		expect(sha(join(dir, 'atlas.png'))).toBe(golden.atlas.pngSha256);
	}, 120_000);
});
