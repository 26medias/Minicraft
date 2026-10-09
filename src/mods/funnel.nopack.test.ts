// Mod system S5 / Review Focus 4 / Review Focus 6, in the no-pack project (__MC_DEVPACK__ false, ACTIVE_PACKS empty):
// with no pack on, the write path does no funnel work at all and nothing registers a listener.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ACTIVE_PACKS } from './registry';
import { createTrackedIndex } from './tracked';
import { EditQueue } from './edit-queue';
import { World } from '../engine/world/world';
import { Chunk } from '../engine/world/chunk';
import { makeLoop } from '../game/test-loop';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';

const stone = BLOCK_BY_NAME['stone'].id, tnt = BLOCK_BY_NAME['tnt'].id;
const GETS = 7; // markLiquidFrontier's reads around one write: the old id would be an eighth

afterEach(() => vi.restoreAllMocks());

function flat(): World {
	const w = new World(1);
	const c = w.ensureChunk(2, 2);
	c.blocks.fill(AIR);
	c.liquidFrontier.clear();
	return w;
}
function gets(f: () => void): number {
	const spy = vi.spyOn(Chunk.prototype, 'get');
	f();
	const n = spy.mock.calls.length;
	spy.mockRestore();
	return n;
}

describe('no pack: the funnel costs nothing', () => {
	it('is the no-pack build (the test pack is not compiled in)', () => {
		expect(ACTIVE_PACKS).toEqual([]);
	});

	it('World.setBlock and setBlockFlow read no old id and build no event, even inside a kind scope', () => {
		const w = flat();
		expect(gets(() => w.setBlock(40, 5, 40, stone))).toBe(GETS);
		expect(gets(() => w.withKind('place', () => w.setBlock(41, 5, 40, stone)))).toBe(GETS);
		expect(gets(() => w.withKind('world', () => w.setBlockFlow(42, 5, 40, BLOCK_BY_NAME['water'].id, 2)))).toBe(GETS);
	});

	it('a tracked index over no rows (no pack on) registers no listener and builds nothing', () => {
		const w = flat();
		const idx = createTrackedIndex(w, new EditQueue(), []);
		expect(idx.active).toBe(false);
		expect(idx.size).toBe(0);
		expect(gets(() => w.withKind('place', () => w.setBlock(40, 5, 40, stone)))).toBe(GETS);
	});

	it('a GameLoop registers no World listener, builds no queue, and its edits cost the same reads', () => {
		const add = vi.spyOn(World.prototype, 'addEditListener');
		const h = makeLoop();
		h.world.setBlock(262, 35, 262, stone);
		h.world.setBlock(260, 40, 260, tnt);
		h.world.setBlock(261, 40, 260, stone);
		expect(h.loop.placeBlock({ x: 262, y: 35, z: 262, face: 'py', distance: 0 }, stone, '#ffffff')).toBe(true);
		expect(h.loop.replaceBlock({ x: 262, y: 35, z: 262, face: 'py', distance: 0 }, BLOCK_BY_NAME['glass'].id, '#ffffff')).toBe(true);
		expect(h.loop.setCell(268, 40, 268, stone)).toBe(true);
		expect(h.loop.ignite({ x: 260, y: 40, z: 260, face: 'py', distance: 0 }, 0)).toBe(true);
		h.loop.simulate(3);
		expect(h.world.getBlock(261, 40, 260)).toBe(AIR); // the blast happened
		expect(add).not.toHaveBeenCalled();
	});

	it('a removeBlocks batch of 2000 cells reads no old id per cell (the same reads as before the funnel)', () => {
		const h = makeLoop();
		const cells: Array<{ x: number; y: number; z: number }> = [];
		for (let y = 1; y <= 8; y++) for (let x = 256; x <= 271; x++) for (let z = 256; z <= 271; z++) cells.push({ x, y, z });
		for (const c of cells) h.world.setBlock(c.x, c.y, c.z, stone);
		const noFunnel = gets(() => h.loop.removeBlocks(cells, cells[0]));
		for (const c of cells) h.world.setBlock(c.x, c.y, c.z, stone);
		h.world.addEditListener(() => {});
		const withFunnel = gets(() => h.loop.removeBlocks(cells, cells[0]));
		expect(withFunnel - noFunnel).toBe(cells.length); // exactly one extra read per cell, and only when a listener exists
	}, 60_000);
});
