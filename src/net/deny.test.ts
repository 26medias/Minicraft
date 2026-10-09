// Kingdoms plan T7: planDenyRestore (kingdoms spec §6.3), against the real MpSync for the pending and touched cases.
import { describe, it, expect, vi } from 'vitest';
import { World } from '../engine/world/world';
import { BLOCK_BY_NAME } from '../data/blocks.data';
import { MpSync, type StorageLike } from './mp-sync';
import { planDenyRestore } from './deny';
import type { Op } from './protocol';

const STONE = BLOCK_BY_NAME['stone'].id;
const DIRT = BLOCK_BY_NAME['dirt'].id;
const GEN = BLOCK_BY_NAME['sand'].id; // any id the cell does not hold: the generated value
const Y = 70;

class MemStorage implements StorageLike {
	m = new Map<string, string>();
	getItem(k: string): string | null { return this.m.get(k) ?? null; }
	setItem(k: string, v: string): void { this.m.set(k, v); }
	removeItem(k: string): void { this.m.delete(k); }
}

function setup() {
	const world = World.create(3);
	world.ensureChunk(0, 0);
	const sync = new MpSync(world, null, () => {}, () => ({}), new MemStorage());
	world.onLocalWrite = (x, y, z) => sync.record(x, y, z);
	return { world, sync };
}

const noOverlay = () => null;
const loaded = () => true;

describe('planDenyRestore (kingdoms spec §6.3)', () => {
	it('restores to the overlay value when the overlay has the cell, without generating', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		sync.flushFrame(); // cid 1
		const generated = vi.fn((x: number, y: number, z: number): Op => [x, y, z, GEN, 0, 0]);
		const ops = planDenyRestore(
			{ cid: 1, cells: [[5, Y, 5]] },
			sync,
			(x, y, z) => [x, y, z, DIRT, 0, 0],
			loaded,
			generated,
		);
		expect(ops).toEqual([[5, Y, 5, DIRT, 0, 0]]);
		expect(generated).not.toHaveBeenCalled();
	});

	it('restores to the generated value when the overlay does not have the cell', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		sync.flushFrame();
		const ops = planDenyRestore({ cid: 1, cells: [[5, Y, 5]] }, sync, noOverlay, loaded, (x, y, z) => [x, y, z, GEN, 0, 0]);
		expect(ops).toEqual([[5, Y, 5, GEN, 0, 0]]);
	});

	it('skips a cell in an unloaded chunk and never generates it (it rebuilds from the seed and the overlay)', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		world.setBlock(6, Y, 6, STONE);
		sync.flushFrame();
		const generated = vi.fn((x: number, y: number, z: number): Op => [x, y, z, GEN, 0, 0]);
		const ops = planDenyRestore(
			{ cid: 1, cells: [[5, Y, 5], [6, Y, 6]] },
			sync,
			(x, y, z) => (x === 6 ? [x, y, z, DIRT, 0, 0] : null),
			(x) => x !== 5 && x !== 6, // both unloaded
			generated,
		);
		expect(ops).toEqual([]);
		expect(generated).not.toHaveBeenCalled();
		// The positive control: the same cells in loaded chunks are restored.
		const both = planDenyRestore({ cid: 1, cells: [[5, Y, 5], [6, Y, 6]] }, sync, (x, y, z) => (x === 6 ? [x, y, z, DIRT, 0, 0] : null), loaded, generated);
		expect(both).toEqual([[5, Y, 5, GEN, 0, 0], [6, Y, 6, DIRT, 0, 0]]);
	});

	it('keeps a cell that has a newer pending write (sent after the denied batch)', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		world.setBlock(6, Y, 6, STONE);
		sync.flushFrame(); // cid 1
		world.setBlock(5, Y, 5, DIRT);
		sync.flushFrame(); // cid 2 (5,Y,5) only
		const ops = planDenyRestore({ cid: 1, cells: [[5, Y, 5], [6, Y, 6]] }, sync, noOverlay, loaded, (x, y, z) => [x, y, z, GEN, 0, 0]);
		expect(ops).toEqual([[6, Y, 6, GEN, 0, 0]]);
		// The newer write is still pending: its own echo or deny settles it.
		expect([...sync.pendingCells()]).toEqual([[5, Y, 5]]);
	});

	it('keeps a cell with an unsent write still waiting in touched', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		world.setBlock(6, Y, 6, STONE);
		sync.flushFrame(); // cid 1
		world.setBlock(5, Y, 5, DIRT); // not flushed yet
		const ops = planDenyRestore({ cid: 1, cells: [[5, Y, 5], [6, Y, 6]] }, sync, noOverlay, loaded, (x, y, z) => [x, y, z, GEN, 0, 0]);
		expect(ops).toEqual([[6, Y, 6, GEN, 0, 0]]);
	});

	it('clears the pending entries of the denied cid (and only those)', () => {
		const { world, sync } = setup();
		world.setBlock(5, Y, 5, STONE);
		world.setBlock(6, Y, 6, STONE);
		world.setBlock(7, Y, 7, STONE);
		sync.flushFrame(); // cid 1
		world.setBlock(7, Y, 7, DIRT);
		sync.flushFrame(); // cid 2 (7,Y,7)
		planDenyRestore({ cid: 1, cells: [[5, Y, 5], [6, Y, 6], [7, Y, 7]] }, sync, noOverlay, (x) => x !== 6, (x, y, z) => [x, y, z, GEN, 0, 0]);
		// (6,Y,6) is in an unloaded chunk: not restored, but its pending entry is still cleared (no echo will come).
		expect([...sync.pendingCells()]).toEqual([[7, Y, 7]]);
	});
});
