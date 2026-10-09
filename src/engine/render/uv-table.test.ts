import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { buildUvTable, uvFromTable, TUFT_TILE, type AtlasJson } from './uv-table';
import { BLOCKS, faceTexture, type Face } from '../../data/blocks.data';
import { isDevPackBlock } from '../../mods/registry';
import { fixturePack } from '../../mods/pack-fixture';

if (!existsSync('public/atlas.json')) throw new Error('public/atlas.json missing: run npm run build-atlas (it is gitignored)');
const atlas = JSON.parse(readFileSync('public/atlas.json', 'utf8')) as AtlasJson;
const FACES: Face[] = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];

describe('uv table (spec §6.3)', () => {
	it('equals the reference formula for every textured block face (mutant: swap two faces)', () => {
		const t = buildUvTable(atlas);
		const uv = uvFromTable(t);
		for (const b of BLOCKS) {
			// A dev pack's block has no tile in this atlas (built without the dev flag): it gets the placeholder, checked below.
			if (isDevPackBlock(b.id)) continue;
			for (const face of FACES) {
				const name = faceTexture(b.id, face);
				if (!name) continue;
				const r = atlas.tiles[name];
				expect(uv(b.id, face)).toEqual([r.u / atlas.size, 1 - (r.v + r.h) / atlas.size, (r.u + r.w) / atlas.size, 1 - r.v / atlas.size]);
			}
		}
		expect(t.length).toBe(BLOCKS.length * 6 * 4 + 4);
	});

	it('a dev pack\'s block gets the first atlas tile as a placeholder; every other block is untouched', () => {
		// Catches the placeholder leaking onto core blocks (a missing core tile would hide behind it) and a dev block left NaN (it would throw at draw time).
		const t = buildUvTable(atlas);
		const first = Object.values(atlas.tiles)[0];
		const uv = uvFromTable(t);
		const probe = BLOCKS.find((b) => b.name === 'probe_shooter')!;
		for (const face of FACES) expect(uv(probe.id, face)).toEqual([first.u / atlas.size, 1 - (first.v + first.h) / atlas.size, (first.u + first.w) / atlas.size, 1 - first.v / atlas.size]);
		const stone = BLOCKS.find((b) => b.name === 'stone')!;
		expect(uv(stone.id, 'px')).not.toEqual(uv(probe.id, 'px'));
	});

	it('a SHIPPED pack\'s missing tile still throws "Atlas missing tile" (only dev packs are tolerated)', async () => {
		// Catches tolerating every pack: a shipped pack with no atlas tile would draw the placeholder in the kid\'s world.
		vi.resetModules();
		vi.doMock('../../mods/shipped', () => ({ SHIPPED_PACKS: [fixturePack()] }));
		try {
			const uv = await import('./uv-table');
			expect(() => uv.buildUvTable(atlas)).toThrow(/Atlas missing tile fix_gun_/);
		} finally {
			vi.doUnmock('../../mods/shipped');
			vi.resetModules();
		}
	});

	it('carries the grass-tuft sprite at the end; an atlas without it gives no tuft', () => {
		const r = atlas.tiles[TUFT_TILE];
		expect(uvFromTable(buildUvTable(atlas)).tuft).toEqual([r.u / atlas.size, 1 - (r.v + r.h) / atlas.size, (r.u + r.w) / atlas.size, 1 - r.v / atlas.size]);
		const without = { ...atlas, tiles: { ...atlas.tiles } };
		delete without.tiles[TUFT_TILE];
		expect(uvFromTable(buildUvTable(without)).tuft).toBeUndefined();
	});
});
