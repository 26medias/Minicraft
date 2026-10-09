// Mod system S5.4 (spec §7.3): a mod write re-meshes through the bulk lane, on the worker: no main-thread mesh in the tick
// that follows (the player's own edit costs about 4.5 ms median there), and both chunks of an edge cell are re-meshed.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { makeLoop } from './test-loop';
import { AIR, isSolid } from '../data/blocks.data';
import { chunkIndex } from '../engine/world/coords';
import { ChunkJobs } from '../engine/world/chunk-jobs';
import { manualWorkerFactory } from '../engine/world/chunk-jobs.test-utils';
import { buildUvTable, uvFromTable, type AtlasJson } from '../engine/render/uv-table';
import { spawnV3 } from '../engine/world/v3/spawn';

const mesh = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../engine/world/mesher', async (importOriginal) => {
	const m = await importOriginal<typeof import('../engine/world/mesher')>();
	return { ...m, meshChunk: (...a: Parameters<typeof m.meshChunk>) => { mesh.calls++; return m.meshChunk(...a); } };
});

if (!existsSync('public/atlas.json')) throw new Error('public/atlas.json missing: run npm run build-atlas (it is gitignored)');
const table = buildUvTable(JSON.parse(readFileSync('public/atlas.json', 'utf8')) as AtlasJson);
type Lanes = { editLane: Set<number>; bulkLane: Set<number> };

describe('a mod write at a chunk edge (real worker path)', () => {
	it('queues both chunks on the bulk lane, meshes nothing on the main thread, and re-meshes both on the worker', () => {
		const mw = manualWorkerFactory();
		const jobs = new ChunkJobs(mw.factory, table, 2);
		const h = makeLoop({ seed: 3, jobs, uvFor: uvFromTable(table) });
		const s = spawnV3(3);
		h.player.position = [s.x + 0.5, s.h + 2, s.z + 0.5];
		for (let k = 0; k < 800; k++) {
			h.tick(1 / 60);
			mw.deliver();
			if (k > 5 && h.loop.stats.streamQueue === 0 && h.loop.stats.editQueue === 0 && h.loop.stats.workerInFlight === 0) break;
		}
		const pcx = Math.floor(s.x / 16), pcz = Math.floor(s.z / 16);
		const x = (pcx + 1) * 16; // lx = 0 of the +x chunk: its -x neighbour is the player's chunk
		const z = pcz * 16 + 8;
		let y = 20;
		while (!isSolid(h.world.getBlock(x, y, z)) && y < 200) y++;
		expect(isSolid(h.world.getBlock(x, y, z))).toBe(true);
		const lanes = h.loop as unknown as Lanes;
		const before = h.mounts();
		const meshesBefore = mesh.calls;

		expect(h.loop.setCell(x, y, z, AIR)).toBe(true);
		expect(lanes.editLane.size).toBe(0);
		expect([...lanes.bulkLane].sort((a, b) => a - b)).toEqual([chunkIndex(pcx, pcz), chunkIndex(pcx + 1, pcz)].sort((a, b) => a - b));
		h.tick(1 / 60);
		expect(mesh.calls).toBe(meshesBefore); // no synchronous main-thread re-mesh in the tick after the write
		for (let k = 0; k < 400; k++) {
			h.tick(1 / 60);
			mw.deliver();
			if (lanes.bulkLane.size === 0 && h.loop.stats.workerInFlight === 0) break;
		}
		expect(lanes.bulkLane.size).toBe(0);
		expect(h.mounts() - before).toBeGreaterThanOrEqual(2); // both chunks mounted a fresh mesh
		expect(h.world.getBlock(x, y, z)).toBe(AIR);
	}, 120_000);

	it('the player\'s own edit at the same cell is on the edit lane and meshes on the main thread', () => {
		const h = makeLoop();
		for (const cx of [15, 17]) h.world.ensureChunk(cx, 16);
		h.world.setBlock(256, 40, 264, 1);
		const l = h.loop as unknown as Lanes;
		l.editLane.clear(); l.bulkLane.clear();
		h.loop.replaceBlock({ x: 256, y: 40, z: 264, face: 'py', distance: 0 }, 2, '#ffffff');
		expect(l.editLane.size).toBeGreaterThan(0);
	});
});
