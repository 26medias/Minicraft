import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { World } from './world';
import { Chunk } from './chunk';
import { indexOf } from './coords';
import { BLOCK_BY_NAME, AIR } from '../../data/blocks.data';
import { fillChunkLights, updateLightsForBlockChange, chunkAtWorld } from './lighting';
import { computeChunkShadows } from './shadows';
import { meshChunk } from './mesher';
import { snapshotFor } from './chunk-jobs';
import { handleMessage } from './chunk.worker';
import { buildUvTable, uvFromTable, type AtlasJson } from '../render/uv-table';

const STONE = BLOCK_BY_NAME['stone'].id;
const LAMP = BLOCK_BY_NAME['lamp'].id;
const CZ = 5; // well away from the z walls
const wrapWorld = () => new World(1, { height: 256, genVersion: 3, saveVersion: 3 });

/** Clears a chunk to air with a stone floor at y = 60, then relights it. */
function flat(w: World, cx: number, cz: number): Chunk {
	const c = w.ensureChunk(cx, cz);
	c.blocks.fill(AIR);
	for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) c.blocks[indexOf(x, 60, z)] = STONE;
	c.fluidMeta.clear(); c.liquidFrontier.clear(); c.hasLiquid = false;
	return c;
}
function relight(w: World, cs: Chunk[]) { for (const c of cs) { c.lights.fill(0); fillChunkLights(w, c); } }

describe('lighting across the seam (spec §A2, §7 test 4)', () => {
	// Red on main: chunkAtWorld(512 / -1) is undefined, so the lamp never reaches x = 0.
	it('a lamp at x = 511 lights x = 0 exactly as far as it lights x = 510; removing it clears both', () => {
		const w = wrapWorld();
		const a = flat(w, 31, CZ), b = flat(w, 0, CZ);
		relight(w, [a, b]);
		const z = CZ * 16 + 8;
		w.setBlock(511, 70, z, LAMP);
		updateLightsForBlockChange(w, 511, 70, z);
		const west = a.getBlockR(14, 70, 8);  // x = 510
		const east = b.getBlockR(0, 70, 8);   // x = 0 (across the seam)
		expect(west).toBeGreaterThan(0);
		expect(east).toBe(west);
		expect(b.getBlockR(3, 70, 8)).toBe(a.getBlockR(11, 70, 8)); // 4 blocks either side
		// Red on a build that wraps propagation but not removal: x = 0 keeps stale light.
		w.setBlock(511, 70, z, AIR);
		updateLightsForBlockChange(w, 511, 70, z);
		expect(b.getBlockR(0, 70, 8)).toBe(0);
		expect(a.getBlockR(14, 70, 8)).toBe(0);
	});

	/** Two flat chunks (west, east) with a stone roof at y = 80: dark underneath until something opens. */
	function roofed(w: World, west: number, east: number): [Chunk, Chunk] {
		const cs = [flat(w, west, CZ), flat(w, east, CZ)];
		for (const c of cs) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) c.blocks[indexOf(x, 80, z)] = STONE;
		return cs as [Chunk, Chunk];
	}
	const same = (p: Chunk, q: Chunk) => Buffer.from(p.lights.buffer).equals(Buffer.from(q.lights.buffer));

	// Red on a build that leaves propagateSkylight's nx raw: sky through the hole at x = 511 stops at the seam.
	it('sky through a roof hole at x = 511 spreads into chunk 0 exactly like 255 → 256', () => {
		const w = wrapWorld();
		const [s31, s0] = roofed(w, 31, 0), [i15, i16] = roofed(w, 15, 16);
		relight(w, [s31, s0, i15, i16]);
		const z = CZ * 16 + 8;
		for (const x of [511, 255]) { w.setBlock(x, 80, z, AIR); updateLightsForBlockChange(w, x, 80, z); }
		expect(s0.getSky(0, 79, 8)).toBeGreaterThan(0);
		expect(same(s0, i16)).toBe(true);
		expect(same(s31, i15)).toBe(true);
	});

	// Red on a build that leaves refloodFromNeighbors' nx raw: the broken wall cell at x = 511 stays dark.
	it('breaking a wall at x = 511 lets lamp light in from x = 0 exactly like 255 ← 256', () => {
		const w = wrapWorld();
		const [s31, s0] = roofed(w, 31, 0), [i15, i16] = roofed(w, 15, 16);
		for (const [wall, lamp] of [[s31, s0], [i15, i16]]) {
			for (let z = 0; z < 16; z++) for (let y = 61; y < 80; y++) wall.blocks[indexOf(15, y, z)] = STONE;
			lamp.blocks[indexOf(1, 70, 8)] = LAMP;
		}
		relight(w, [s31, s0, i15, i16]);
		const z = CZ * 16 + 8;
		for (const x of [511, 255]) { w.setBlock(x, 70, z, AIR); updateLightsForBlockChange(w, x, 70, z); }
		expect(s31.getBlockR(15, 70, 8)).toBeGreaterThan(0);
		expect(same(s31, i15)).toBe(true);
		expect(same(s0, i16)).toBe(true);
	});

	// Red on a build without the canonX at the top of updateLightsForBlockChange: lx = -1 - 31·16 reads garbage.
	it('a lamp changed at raw x = -1 lights like x = 511 and asks its colour at 511', () => {
		const w = wrapWorld();
		const a = flat(w, 31, CZ), b = flat(w, 0, CZ);
		relight(w, [a, b]);
		const z = CZ * 16 + 8;
		const asked: number[] = [];
		w.setBlock(-1, 70, z, LAMP);
		updateLightsForBlockChange(w, -1, 70, z, (x) => { asked.push(x); return '#FF0000'; });
		expect(asked).toEqual([511]);
		expect(a.getBlockR(15, 70, 8)).toBeGreaterThan(0);
		expect(b.getBlockR(0, 70, 8)).toBe(a.getBlockR(14, 70, 8));
		expect(b.getBlockG(0, 70, 8)).toBe(0);
	});
});

describe('sun shadows and meshing across the seam (spec §A2, §7 test 4)', () => {
	/** A 3×3 of flat chunks around (cx, CZ), with a stone pillar on the east edge (local x 15) of chunk cx-1. */
	// Chunks are taken from flat() (ensureChunk), not getChunk, so a getChunk that stops wrapping fails the
	// assertions below rather than this helper.
	function scene(w: World, cx: number): Chunk {
		const all: Chunk[] = [];
		let west: Chunk | undefined, mid: Chunk | undefined;
		for (let dx = -2; dx <= 2; dx++) for (let dz = -1; dz <= 1; dz++) {
			const c = flat(w, cx + dx, CZ + dz);
			all.push(c);
			if (dz === 0 && dx === -1) west = c;
			if (dz === 0 && dx === 0) mid = c;
		}
		for (let y = 61; y <= 90; y++) west!.blocks[indexOf(15, y, 8)] = STONE;
		relight(w, all);
		return mid!;
	}

	// Shadows fall toward +x (the sun is at -x, -z: SUN_DIR_RAW). The seam chunk 0 must be shaded by chunk 31
	// exactly as interior chunk 16 is shaded by chunk 15. Red on main: getChunk(-1) is undefined → chunk 0 all sunlit.
	it('chunk 0 is shaded by a pillar in chunk 31 exactly like chunk 16 by a pillar in chunk 15 (main thread)', () => {
		const w = wrapWorld();
		const seam = scene(w, 0);
		const interior = scene(w, 16);
		computeChunkShadows(w, seam);
		computeChunkShadows(w, interior);
		let shaded = 0;
		for (let i = 0; i < seam.sunlit.length; i++) if (seam.sunlit[i] === 0 && seam.blocks[i] === AIR && ((seam.lights[i] >> 12) & 0xf) > 0) shaded++;
		expect(shaded).toBeGreaterThan(0);
		expect(Buffer.from(seam.sunlit).equals(Buffer.from(interior.sunlit))).toBe(true);
	});

	// Red on a build that puts the wrap in shadows.ts (getChunk(wrapCx(...))): the worker's relative `at()` then
	// returns undefined for cx 31 and the worker path is all sunlit (gate 1, engine N3).
	it('the worker path gives the same sunlit for chunk 0 as the main thread', () => {
		const w = wrapWorld();
		const seam = scene(w, 0);
		computeChunkShadows(w, seam);
		const reference = seam.sunlit.slice();
		const atlas = JSON.parse(readFileSync('public/atlas.json', 'utf8')) as AtlasJson;
		handleMessage({ uvTable: buildUvTable(atlas) }, () => {});
		const { payload } = snapshotFor(w, seam);
		let got: Uint8Array | null = null;
		handleMessage(structuredClone(payload), (reply) => { got = reply.sunlit; });
		expect(got).not.toBeNull();
		expect(Buffer.from(got!).equals(Buffer.from(reference))).toBe(true);
	});

	// Red on main: neighbors(chunk 0).nx is undefined, so the face toward x = -1 is drawn whatever chunk 31 holds.
	it('meshing chunk 0 culls its west faces against a solid chunk 31', () => {
		const atlas = JSON.parse(readFileSync('public/atlas.json', 'utf8')) as AtlasJson;
		const uvFor = uvFromTable(buildUvTable(atlas));
		const w = wrapWorld();
		const c0 = flat(w, 0, CZ), c31 = flat(w, 31, CZ);
		for (let z = 0; z < 16; z++) for (let y = 61; y <= 70; y++) c0.blocks[indexOf(0, y, z)] = STONE;
		relight(w, [c0, c31]);
		const open = meshChunk(c0, w.neighbors(c0), uvFor).opaque!.indices.length;
		for (let z = 0; z < 16; z++) for (let y = 61; y <= 70; y++) c31.blocks[indexOf(15, y, z)] = STONE;
		const closed = meshChunk(c0, w.neighbors(c0), uvFor).opaque!.indices.length;
		expect(closed).toBeLessThan(open);
		expect(open - closed).toBe(16 * 10 * 6); // 160 west faces × 2 triangles × 3 indices
	});
});

describe('chunkAtWorld fails safe on a raw x (review: a wrapping chunkInWorld made x = -1 resolve to chunk 31 with lx = -497)', () => {
	// Red before the guard: on a wrap world chunkAtWorld(-1) returned chunk 31, so a caller that forgot canonX would
	// write light into the wrong cell instead of skipping.
	it('returns undefined outside [0, 512) and the chunk inside it, on wrap and non-wrap worlds', () => {
		const w = wrapWorld();
		w.ensureChunk(31, CZ); w.ensureChunk(0, CZ);
		const z = CZ * 16 + 3;
		expect(chunkAtWorld(w, -1, z)).toBeUndefined();
		expect(chunkAtWorld(w, 512, z)).toBeUndefined();
		expect(chunkAtWorld(w, 511, z)?.cx).toBe(31);
		expect(chunkAtWorld(w, 0, z)?.cx).toBe(0);
		const v2 = new World(1, { height: 64, genVersion: 1, saveVersion: 2 });
		v2.ensureChunk(0, CZ);
		expect(chunkAtWorld(v2, -1, z)).toBeUndefined();
		expect(chunkAtWorld(v2, 0, z)?.cx).toBe(0);
	});
});
