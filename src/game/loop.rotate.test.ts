// Mod system S5b (spec §4, §7.3; Review Focus 3): GameLoop.rotateAimed turns the aimed facing block N→E→S→W→N, keeping `empty`.
// The root project has the test pack: probe_shooter 65000 (facing: 65000..65007 = N,E,S,W full then N,E,S,W empty),
// probe_mine 65008 (empty-only), probe_ingredient 65010 (plain).
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { makeLoop } from './test-loop';
import { AIR, BLOCK_BY_NAME, isSolid } from '../data/blocks.data';
import { chunkIndex } from '../engine/world/coords';
import { ChunkJobs } from '../engine/world/chunk-jobs';
import { manualWorkerFactory } from '../engine/world/chunk-jobs.test-utils';
import { buildUvTable, uvFromTable, type AtlasJson } from '../engine/render/uv-table';
import { spawnV3 } from '../engine/world/v3/spawn';
import type { EditKind } from '../engine/world/world';

const mesh = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../engine/world/mesher', async (importOriginal) => {
	const m = await importOriginal<typeof import('../engine/world/mesher')>();
	return { ...m, meshChunk: (...a: Parameters<typeof m.meshChunk>) => { mesh.calls++; return m.meshChunk(...a); } };
});

const SHOOTER = 65000, MINE = 65008, INGREDIENT = 65010;
const stone = BLOCK_BY_NAME['stone'].id;
type Harness = ReturnType<typeof makeLoop>;
type Ev = { x: number; y: number; z: number; oldId: number; newId: number; kind: EditKind };
type Lanes = { editLane: Set<number>; bulkLane: Set<number>; aim: unknown };

/** Chunk (16,16) is cleared air (x, z 256..271). The player flies at (264.5, 40, 270.5) looking -z: the eye ray crosses (264, 41, 267). */
function rig(): Harness & { events: Ev[]; mutated: () => number } {
	const h = makeLoop();
	h.player.flying = true;
	h.player.position = [264.5, 40, 270.5];
	const events: Ev[] = [];
	h.world.addEditListener((x, y, z, oldId, newId, kind) => events.push({ x, y, z, oldId, newId, kind }));
	let mutated = 0;
	h.loop.onWorldMutated = () => { mutated++; };
	return Object.assign(h, { events, mutated: () => mutated });
}
const aimAt = (h: Harness, x: number, y: number, z: number) => { (h.loop as unknown as Lanes).aim = { x, y, z, face: 'py', distance: 1 }; };
const clearLanes = (h: Harness) => { const l = h.loop as unknown as Lanes; l.editLane.clear(); l.bulkLane.clear(); };

describe('rotateAimed: the turn', () => {
	it('a full shooter goes N→E→S→W→N, asserting the id after every press', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, SHOOTER);
		aimAt(h, 264, 41, 267);
		const seen: number[] = [];
		for (let i = 0; i < 4; i++) {
			expect(h.loop.rotateAimed(), `press ${i + 1}`).toBe(true);
			seen.push(h.world.getBlock(264, 41, 267));
		}
		expect(seen).toEqual([SHOOTER + 1, SHOOTER + 2, SHOOTER + 3, SHOOTER]);
	});

	it('an empty shooter keeps `empty`: E→S→W→N of the empty set', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, SHOOTER + 4);
		aimAt(h, 264, 41, 267);
		const seen: number[] = [];
		for (let i = 0; i < 4; i++) {
			expect(h.loop.rotateAimed()).toBe(true);
			seen.push(h.world.getBlock(264, 41, 267));
		}
		expect(seen).toEqual([SHOOTER + 5, SHOOTER + 6, SHOOTER + 7, SHOOTER + 4]);
	});

	it('runs in the kind scope `rotate`, one event per press, and leaves no scope open', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, SHOOTER + 3);
		aimAt(h, 264, 41, 267);
		h.loop.rotateAimed();
		expect(h.events).toEqual([{ x: 264, y: 41, z: 267, oldId: SHOOTER + 3, newId: SHOOTER, kind: 'rotate' }]);
		h.world.setBlock(262, 41, 262, stone); // an unlabelled write after the scope: not reported
		expect(h.events).toHaveLength(1);
	});

	it('marks the autosave dirty once per turn (the new facing must be saved)', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, SHOOTER);
		aimAt(h, 264, 41, 267);
		h.loop.rotateAimed();
		expect(h.mutated()).toBe(1);
	});

	it('re-meshes the aimed chunk on the edit lane and does not relight (variants share light)', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, SHOOTER);
		aimAt(h, 264, 41, 267);
		clearLanes(h);
		const l = h.loop as unknown as Lanes;
		const spy = vi.spyOn(h.loop as unknown as { applyLightUpdate: () => void }, 'applyLightUpdate');
		h.loop.rotateAimed();
		expect([...l.editLane]).toEqual([chunkIndex(16, 16)]);
		expect(l.bulkLane.size).toBe(0);
		expect(spy).not.toHaveBeenCalled();
	});
});

describe('rotateAimed: the no-ops', () => {
	it('an empty-only block, a plain block, a core block, air and nothing aimed: false, no write, no event, no remesh, no save', () => {
		const h = rig();
		for (const [id, cell] of [[MINE, 267], [INGREDIENT, 266], [stone, 265], [AIR, 264]] as const) {
			h.world.setBlock(264, 41, cell, id);
			aimAt(h, 264, 41, cell);
			clearLanes(h);
			expect(h.loop.rotateAimed(), `id ${id}`).toBe(false);
			expect(h.world.getBlock(264, 41, cell)).toBe(id);
			expect((h.loop as unknown as Lanes).editLane.size).toBe(0);
		}
		(h.loop as unknown as Lanes).aim = null;
		expect(h.loop.rotateAimed()).toBe(false);
		expect(h.events).toEqual([]);
		expect(h.mutated()).toBe(0);
	});

	it('does nothing while the loop is paused (the aim is stale then)', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, SHOOTER);
		aimAt(h, 264, 41, 267);
		h.loop.paused = true;
		expect(h.loop.rotateAimed()).toBe(false);
		expect(h.world.getBlock(264, 41, 267)).toBe(SHOOTER);
		expect(h.mutated()).toBe(0);
	});

	it('does nothing when the world refuses the write (edit guard)', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, SHOOTER);
		aimAt(h, 264, 41, 267);
		h.world.editGuard = () => false;
		expect(h.loop.rotateAimed()).toBe(false);
		expect(h.world.getBlock(264, 41, 267)).toBe(SHOOTER);
		expect(h.mutated()).toBe(0);
	});

	it('does not cancel a mine in progress on another block (a no-op touches nothing)', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, stone);
		h.loop.setLeftMouseDown(true);
		h.tick(0.05);
		h.tick(0.05);
		const before = h.loop.miningProgress();
		expect(before).toBeGreaterThan(0);
		expect(h.loop.rotateAimed()).toBe(false); // aimed at stone
		expect(h.loop.miningProgress()).toBe(before);
	});
});

describe('rotateAimed: mining in progress on the aimed cell (Review Focus 3)', () => {
	it('cancels the mine, so the finished mine cannot remove the old facing or give a stale block', () => {
		const h = rig();
		h.world.setBlock(264, 41, 267, SHOOTER);
		h.loop.setLeftMouseDown(true);
		h.tick(0.01);
		h.tick(0.01);
		expect(h.loop.miningProgress()).toBeGreaterThan(0); // the aim came from a real raycast
		expect(h.loop.rotateAimed()).toBe(true);
		expect(h.world.getBlock(264, 41, 267)).toBe(SHOOTER + 1);
		expect(h.loop.miningProgress()).toBe(0);
		expect(h.loop.miningInfo()).toBeNull();
		// The mine restarts from zero on the new facing and finishes once: one block removed, the stale id never reported.
		const broken: number[] = [];
		h.loop.onBlockBroken = (e) => broken.push(e.blockId);
		for (let i = 0; i < 200 && h.world.getBlock(264, 41, 267) !== AIR; i++) h.tick(0.05);
		expect(h.world.getBlock(264, 41, 267)).toBe(AIR);
		expect(broken).toEqual([SHOOTER + 1]);
	}, 30_000);
});

describe('rotateAimed: a cell at a chunk edge (real worker path, Review Focus 3)', () => {
	if (!existsSync('public/atlas.json')) throw new Error('public/atlas.json missing: run npm run build-atlas (it is gitignored)');
	const table = buildUvTable(JSON.parse(readFileSync('public/atlas.json', 'utf8')) as AtlasJson);

	it('queues exactly the two chunks on the edit lane, re-meshes both in the next tick (two main-thread meshes, no more) and writes once', () => {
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
		const events: Ev[] = [];
		h.world.addEditListener((ex, ey, ez, oldId, newId, kind) => events.push({ x: ex, y: ey, z: ez, oldId, newId, kind }));
		h.world.setBlock(x, y, z, SHOOTER); // setup write, unlabelled
		aimAt(h, x, y, z);
		const l = h.loop as unknown as Lanes;
		clearLanes(h);
		const meshesBefore = mesh.calls;
		const mountsBefore = h.mounts();

		expect(h.loop.rotateAimed()).toBe(true);
		expect(h.world.getBlock(x, y, z)).toBe(SHOOTER + 1);
		expect([...l.editLane].sort((a, b) => a - b)).toEqual([chunkIndex(pcx, pcz), chunkIndex(pcx + 1, pcz)].sort((a, b) => a - b));
		expect(l.bulkLane.size).toBe(0);
		expect(events).toEqual([{ x, y, z, oldId: SHOOTER, newId: SHOOTER + 1, kind: 'rotate' }]);

		h.tick(1 / 60);
		expect(mesh.calls - meshesBefore).toBe(2); // both chunks, on the main thread, in one tick: bounded, like a player's edit
		expect(l.editLane.size).toBe(0);
		expect(h.mounts() - mountsBefore).toBeGreaterThanOrEqual(2); // both chunks mounted a fresh mesh
	}, 120_000);
});
