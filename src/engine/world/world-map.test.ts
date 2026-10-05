import { describe, expect, it } from 'vitest';
import { buildEstimate, emptyMap, estimateTop, patchChunk, raiseCell, MAP_SIZE } from './world-map';
import { handleMapMessage } from './world-map.worker';
import { Chunk } from './chunk';
import { generateChunk } from './generation';
import { BLOCKS, BLOCK_BY_NAME } from '../../data/blocks.data';
import { column, columnFor, BIOME } from './v3/columns';

// A colour table where every id is distinct in its red channel (id & 255) — enough to read ids back.
const table = new Uint8Array(BLOCKS.length * 3);
for (let id = 0; id < BLOCKS.length; id++) { table[id * 3] = id & 255; table[id * 3 + 1] = (id >> 8) & 255; table[id * 3 + 2] = 7; }
const texelY = (m: { rgba: Uint8Array }, x: number, z: number) => m.rgba[(z * MAP_SIZE + x) * 4 + 3];

describe('world map', () => {
	it('the column estimate is within ~2 blocks of the real top on average (seed 3)', { timeout: 30_000 }, () => {
		const m = buildEstimate(3, table, (s, x, z) => columnFor(3, s, x, z));
		let n = 0, sum = 0;
		for (const [cx, cz] of [[16, 16], [10, 20], [20, 10], [5, 5], [25, 25], [12, 12], [18, 22], [22, 18]]) {
			const est = m.rgba.slice();
			const c = new Chunk(cx, cz, 256);
			generateChunk(c, 3, 3);
			patchChunk(m, c, table);
			for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
				const o = ((cz * 16 + lz) * MAP_SIZE + cx * 16 + lx) * 4;
				sum += Math.abs(est[o + 3] - m.rgba[o + 3]);
				n++;
			}
		}
		expect(sum / n).toBeLessThan(3); // measured 1.87
	});

	it('a patch writes the real top block and bumps the tile rev only when a texel changed', () => {
		const m = emptyMap();
		const c = new Chunk(4, 7, 256);
		const stone = BLOCK_BY_NAME['stone'].id;
		for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) for (let y = 0; y <= 130; y++) c.blocks[y * 256 + lz * 16 + lx] = stone;
		c.blocks[200 * 256 + 3 * 16 + 5] = stone; // a pillar top at (5, 200, 3)
		expect(patchChunk(m, c, table)).toBe(true);
		expect(m.rev[4 * 32 + 7]).toBe(1);
		expect(texelY(m, 4 * 16 + 5, 7 * 16 + 3)).toBe(200);
		expect(texelY(m, 4 * 16, 7 * 16)).toBe(130);
		expect(m.rgba[((7 * 16) * MAP_SIZE + 4 * 16) * 4]).toBe(stone & 255);
		expect(patchChunk(m, c, table)).toBe(false);
		expect(m.rev[4 * 32 + 7]).toBe(1);
	});

	it('an overlay cell raises a column (a friend’s build) but never lowers it', () => {
		const m = emptyMap();
		const stone = BLOCK_BY_NAME['stone'].id;
		m.rgba[(100 * MAP_SIZE + 90) * 4 + 3] = 130;
		expect(raiseCell(m, 90, 170, 100, stone, table)).toBe(true);
		expect(texelY(m, 90, 100)).toBe(170);
		expect(m.rev[(90 >> 4) * 32 + (100 >> 4)]).toBe(1);
		expect(raiseCell(m, 90, 150, 100, stone, table)).toBe(false); // below the top: no change
		expect(raiseCell(m, 90, 180, 100, 0, table)).toBe(false); // AIR (a removal) never lowers or raises
		expect(texelY(m, 90, 100)).toBe(170);
	});

	it('a v4 map shows open sea at the seam where v3 has land (seed 102, z 429)', { timeout: 30_000 }, () => {
		// gate 1 (rigour B1): seed 102 has land at x = 0, z = 429 (h 140) under v3.
		expect(column(102, 0, 429).h).toBeGreaterThanOrEqual(120);
		const m4 = buildEstimate(102, table, (s, x, z) => columnFor(4, s, x, z));
		const water = BLOCK_BY_NAME['water'].id, ice = BLOCK_BY_NAME['ice'].id;
		for (const x of [0, 1, 2, 3, 508, 509, 510, 511]) {
			const id = m4.rgba[(429 * MAP_SIZE + x) * 4] | (m4.rgba[(429 * MAP_SIZE + x) * 4 + 1] << 8);
			expect([water, ice]).toContain(id);
		}
	});

	it('v4 sea ice is cut at the seam: a snowy sea column flagged noIce is water, as the generator places it', () => {
		// Red if estimateTop ignores Col.noIce (generate.ts: ice only when snowy && !noIce).
		const water = BLOCK_BY_NAME['water'].id, ice = BLOCK_BY_NAME['ice'].id;
		const sea = { ...column(102, 0, 429), h: 100, land: BIOME.snowy };
		expect(estimateTop({ ...sea, noIce: false }).id).toBe(ice);
		expect(estimateTop({ ...sea, noIce: true }).id).toBe(water);
	});

	it('the worker echoes the token and transfers the map buffer', () => {
		let reply: { token: number; rgba: Uint8Array } | null = null, transfer: ArrayBuffer[] = [];
		handleMapMessage({ token: 42, seed: 3, gen: 3, table }, (r, t) => { reply = r; transfer = t; });
		expect(reply!.token).toBe(42);
		expect(reply!.rgba.length).toBe(MAP_SIZE * MAP_SIZE * 4);
		expect(transfer).toEqual([reply!.rgba.buffer]);
		// Same bytes as the main-thread build: the worker is a thin wrapper.
		expect(reply!.rgba).toEqual(buildEstimate(3, table, (s, x, z) => columnFor(3, s, x, z)).rgba);
	}, 30_000);
});
