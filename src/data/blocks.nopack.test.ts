// The "no pack, nothing changes" project (vitest.nopack.config.ts, flag false): the production shape, compared with
// the golden values captured from the unmodified tree (src/mods/nopack.golden.json, mod system plan W0). A failure
// here means a world with no pack would play or save differently from today.
import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BLOCKS } from './blocks.data';
import { DERIVED_TEXTURES, CORE_DERIVED_TEXTURES } from './atlas-derive';
import { ACTIVE_PACKS, hasFacingBlocks, packOf } from '../mods/registry';
import { DEVPACK } from '../mods/devpack';
import { buildUvTable, type AtlasJson } from '../engine/render/uv-table';
import golden from '../mods/nopack.golden.json';

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

describe('no-pack parity: the block catalog', () => {
	it('the flag is off and no pack is compiled in', () => {
		expect(DEVPACK).toBe(false);
		expect(ACTIVE_PACKS).toEqual([]);
		expect(hasFacingBlocks()).toBe(false);
		expect(packOf(65000)).toBeUndefined();
	});

	it('BLOCKS has 1010 entries and the same id/name hash as the golden capture', () => {
		// Catches a pack block or a tombstone leaking into BLOCKS without the flag: every save, UV table and colour table would grow.
		expect(BLOCKS.length).toBe(golden.blocks.length);
		expect(BLOCKS.length).toBe(1010);
		expect(BLOCKS.filter((b) => b).length).toBe(golden.blocks.liveCount);
		expect(sha256(JSON.stringify(BLOCKS.map((b) => (b ? [b.id, b.name] : null))))).toBe(golden.blocks.hash);
	});

	it('no block carries a variant field', () => {
		expect(BLOCKS.filter((b) => b.variant !== undefined || b.variantOf !== undefined)).toEqual([]);
	});

	it('DERIVED_TEXTURES is exactly the core rows', () => {
		expect(Object.keys(DERIVED_TEXTURES).sort()).toEqual(Object.keys(CORE_DERIVED_TEXTURES).sort());
	});

	it('the no-ship atlas is the one the golden hashed, and its UV table has the 1010-block size', () => {
		// public/atlas.* is the NORMAL atlas, which holds the shipped packs' tiles. The golden is the atlas of the game before any pack
		// shipped, so it is built here into a temp folder with the guard on (MC_NO_SHIPPED=1): any change to build-atlas that moves a
		// tile moves these hashes.
		const dir = mkdtempSync(join(tmpdir(), 'mc-nopack-atlas-'));
		try {
			const r = spawnSync(resolve('node_modules/.bin/tsx'), ['scripts/build-atlas.ts', '--out', dir], { encoding: 'utf8', env: { ...process.env, MC_NO_SHIPPED: '1' } });
			expect(r.status, r.stderr).toBe(0);
			expect(sha256(readFileSync(join(dir, 'atlas.json')))).toBe(golden.atlas.jsonSha256);
			expect(sha256(readFileSync(join(dir, 'atlas.png')))).toBe(golden.atlas.pngSha256);
			const atlas = JSON.parse(readFileSync(join(dir, 'atlas.json'), 'utf8')) as AtlasJson;
			expect(buildUvTable(atlas).length).toBe(1010 * 6 * 4 + 4);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 60_000);

	it('importing the data modules prints nothing', async () => {
		// Catches a debug console.log in the registry or the pack merge: it would print in every player's console.
		const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
		try {
			vi.resetModules();
			await import('./blocks.data');
			await import('./atlas-derive');
			await import('../mods/registry');
			await import('../engine/render/uv-table');
			for (const s of spies) expect(s).not.toHaveBeenCalled();
		} finally {
			for (const s of spies) s.mockRestore();
		}
	});
});
