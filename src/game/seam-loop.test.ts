import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync, existsSync } from 'node:fs';
import { makeLoop } from './test-loop';
import { chunkIndex } from '../engine/world/coords';
import { BLOCK_BY_NAME, AIR } from '../data/blocks.data';
import { MpSync } from '../net/mp-sync';
import { LightRegistry } from '../engine/render/light-registry';
import { ChunkJobs } from '../engine/world/chunk-jobs';
import { inlineWorkerFactory } from '../engine/world/chunk-jobs.test-utils';
import { buildUvTable, uvFromTable, type AtlasJson } from '../engine/render/uv-table';
import type { World } from '../engine/world/world';

const STONE = BLOCK_BY_NAME['stone'].id;
const TNT = BLOCK_BY_NAME['tnt'].id;
const LAMP = BLOCK_BY_NAME['lamp'].id;
const CZ = 18;
if (!existsSync('public/atlas.json')) throw new Error('public/atlas.json missing: run npm run build-atlas (it is gitignored)');
const table = buildUvTable(JSON.parse(readFileSync('public/atlas.json', 'utf8')) as AtlasJson);
const flush = () => new Promise((r) => setTimeout(r, 0));

function opsOf(world: World) {
	const sent: Array<{ t: string; ops?: number[][] }> = [];
	const store = new Map<string, string>();
	const sync = new MpSync(world, null, (m) => sent.push(m as { t: string; ops?: number[][] }), () => ({}),
		{ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) });
	world.onLocalWrite = sync.record;
	return () => { sync.flushFrame(); return sent.filter((m) => m.t === 'edit').flatMap((m) => m.ops!); };
}
function clear(world: World, cxs: number[]) {
	for (const cx of cxs) { const c = world.ensureChunk(cx, CZ); c.blocks.fill(AIR); c.liquidFrontier.clear(); c.fluidMeta.clear(); c.hasLiquid = false; }
}

describe('the loop across the seam (spec §A3, §7 tests 6 and 7)', () => {
	// Red on main: loadNearbyChunks uses chunkIndexOrNeg(32, …) = -1 and evict() measures 31 chunks, so chunk 0
	// is never enqueued from chunk 31 (and would be evicted at once).
	// Red on the mutant "evict's UNMOUNT chebyshev without wraps": chunk 0 is unmounted and remounted every frame,
	// so the mesh object changes (the identity assertion).
	it('a player in chunk 31 streams, meshes and keeps chunk 0 (synchronous path)', { timeout: 120_000 }, () => {
		const { world, tick, meshes } = makeLoop({ seed: 3, genVersion: 3, spawn: [504.5, 200, CZ * 16 + 8.5] });
		expect(world.wraps).toBe(true);
		const want = chunkIndex(0, CZ);
		let mountedAt = -1;
		for (let i = 0; i < 600 && mountedAt < 0; i++) { tick(1 / 60); if (meshes().has(want)) mountedAt = i; }
		expect(mountedAt).toBeGreaterThanOrEqual(0);
		for (let i = 0; i < 600; i++) tick(1 / 60); // let the whole ring settle
		const m0 = meshes().get(want);
		expect(m0).toBeDefined(); // mounted at the end of a tick (an unwrapped evict unmounts it every tick)
		for (let i = 0; i < 120; i++) { tick(1 / 60); expect(meshes().get(want)).toBe(m0); } // never unmounted and remounted
		expect(world.getChunk(0, CZ)).toBeDefined();
	});

	// The real game streams through the worker. Red on the mutant "wanted() without wraps": the worker reply for
	// chunk 0 is discarded as unwanted and the stream starves (nothing mounts); red on "planFrame without wraps":
	// chunk 0 is ordered as 31 chunks away and mounts after chunk 27.
	it('through the worker, chunk 0 mounts no later than chunk 27 for a player in chunk 31', { timeout: 120_000 }, async () => {
		const h = makeLoop({ seed: 3, genVersion: 3, spawn: [504.5, 200, CZ * 16 + 8.5], uvFor: uvFromTable(table), jobs: new ChunkJobs(inlineWorkerFactory(), table, 2) });
		const order: number[] = [];
		const seen = new Set<number>();
		const near = chunkIndex(0, CZ), far = chunkIndex(27, CZ);
		for (let i = 0; i < 3000 && !(seen.has(near) && seen.has(far)); i++) {
			h.tick(1 / 60);
			await flush();
			for (const k of h.meshes().keys()) if (!seen.has(k)) { seen.add(k); order.push(k); }
		}
		expect(seen.has(near)).toBe(true);
		expect(seen.has(far)).toBe(true);
		expect(order.indexOf(near)).toBeLessThan(order.indexOf(far));
	});

	// Red on main: removeBlocks / placeBlocks skip x = -1 and 512 (inBounds), so the op sets are empty.
	// Also the area-crack path (section-A review focus 6): area cells reach removeBlocks raw.
	it('remove and place across the seam produce canonical ops including the across-seam cell', () => {
		const { loop, world, player } = makeLoop({ seed: 3, genVersion: 3, spawn: [256.5, 200, 256.5] });
		clear(world, [31, 0]);
		player.position = [5.5, 100, CZ * 16 + 8.5];
		world.setBlock(511, 100, CZ * 16 + 2, STONE);
		const flushOps = opsOf(world);
		const z = CZ * 16 + 2;
		const { removed } = loop.removeBlocks([{ x: -1, y: 100, z }], { x: -1, y: 100, z });
		expect(removed).toEqual([{ x: 511, y: 100, z, blockId: STONE }]);
		const { placed } = loop.placeBlocks([{ x: 512, y: 101, z }], STONE, { x: 512, y: 101, z });
		expect(placed).toEqual([{ x: 0, y: 101, z }]);
		const ops = flushOps();
		expect(ops.some((o) => o[0] === 511 && o[1] === 100)).toBe(true);
		expect(ops.some((o) => o[0] === 0 && o[1] === 101)).toBe(true);
		expect(ops.every((o) => o[0] >= 0 && o[0] < 512)).toBe(true);
	});

	// Red on main: the blast is cut at the seam, so no op with x in 0..2 is produced.
	it('a TNT at x = 511 blasts both sides and every op is canonical', () => {
		const { loop, world, player } = makeLoop({ seed: 3, genVersion: 3, spawn: [256.5, 200, 256.5] });
		clear(world, [30, 31, 0, 1]);
		player.position = [256.5, 200, 256.5];
		const z = CZ * 16 + 8;
		for (let x = 506; x <= 517; x++) for (let y = 96; y <= 104; y++) for (let dz = -4; dz <= 4; dz++) world.setBlock(x, y, z + dz, STONE);
		world.setBlock(511, 100, z, TNT);
		const flushOps = opsOf(world);
		expect(loop.ignite({ x: 511, y: 100, z, face: 'py', distance: 1 }, 0)).toBe(true);
		loop.simulate(3.5);
		const ops = flushOps();
		expect(ops.some((o) => o[0] >= 0 && o[0] <= 2)).toBe(true);
		expect(ops.some((o) => o[0] >= 509 && o[0] <= 511)).toBe(true);
		expect(ops.every((o) => o[0] >= 0 && o[0] < 512)).toBe(true);
	});

	// Red on main: boxHitsSolid uses inBounds(-1) → false, so a remote block across the seam inside the player
	// never lifts him.
	it('a remote block at x = 511 inside a player standing at x = 0.1 lifts him', () => {
		const { loop, world, player } = makeLoop({ seed: 3, genVersion: 3, spawn: [256.5, 200, 256.5] });
		clear(world, [31, 0]);
		const z = CZ * 16 + 8;
		player.position = [0.1, 100, z + 0.5];
		loop.enqueueRemote([[511, 100, z, STONE, 0, 0], [511, 101, z, STONE, 0, 0]]);
		loop.drainRemote();
		expect(player.position[1]).toBeGreaterThanOrEqual(102);
	});

	// Section review focus: lamp colours are keyed by canonical x. Red on the mutant "GameLoop.placeBlock without
	// canonX": the lamp registers under x = -1, getColor(511, …) is null and the relight reads a white lamp.
	it('a lamp placed across the seam registers its colour at x = 511 and lights red', () => {
		const lights = new LightRegistry(new THREE.Scene());
		const { loop, world, player } = makeLoop({ seed: 3, genVersion: 3, spawn: [256.5, 200, 256.5], lights });
		clear(world, [31, 0]);
		const z = CZ * 16 + 8;
		player.position = [5.5, 100, z + 0.5];
		world.setBlock(0, 100, z, STONE);
		expect(loop.placeBlock({ x: 0, y: 100, z, face: 'nx', distance: 1 }, LAMP, '#ff0000')).toBe(true);
		expect(world.getBlock(511, 100, z)).toBe(LAMP);
		expect(lights.getColor(511, 100, z)).toBe('#ff0000');
		const c31 = world.getChunk(31, CZ)!;
		expect(c31.getBlockR(14, 100, 8)).toBeGreaterThan(c31.getBlockB(14, 100, 8));
	});
});
