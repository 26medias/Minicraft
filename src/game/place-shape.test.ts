// Right click with a placing shape: one batch, one count per cell, the cells it may not fill, and the ghost's cells equal the placed cells.
import { describe, it, expect } from 'vitest';
import { makeLoop } from './test-loop';
import { BLOCK_BY_NAME, AIR } from '../data/blocks.data';
import { SHAPES } from '../data/build-shapes.data';
import { BuildTool } from './build-tool';
import { tryPlaceShape } from './place-shape';
import type { VoxelHit } from '../engine/input/raycast';

const stone = BLOCK_BY_NAME['stone'].id;
const NORTH = 0;

/** The makeLoop fixture has only chunk (16,16) as air, at x,z 256..271; the floor is the world's edge, so a hit on a stone slab is built first. */
function setup(research: string[] = ['shape_2x4', 'shape_4x4', 'shape_4x10', 'shape_10x10']) {
	const h = makeLoop({ seed: 3 });
	h.player.position = [0.5, 250, 0.5];
	const x0 = 22 * 16, z0 = 12 * 16, y = 120;
	for (let x = x0 - 8; x < x0 + 18; x++) for (let z = z0 - 8; z < z0 + 18; z++) {
		for (let yy = y - 2; yy <= y + 6; yy++) h.world.setBlock(x, yy, z, AIR);
		h.world.setBlock(x, y, z, stone);
	}
	const own = new Set(research);
	const tool = new BuildTool(() => own);
	const hit: VoxelHit = { x: x0, y, z: z0 + 4, face: 'py' } as VoxelHit; // anchor = the cell above it
	const player = h.player as unknown as { hotbar: number[]; selected: number; inventory: Record<string, number> };
	player.hotbar = [stone];
	player.selected = 0;
	return { h, tool, hit, player, y, x0, z0 };
}
const pick = (tool: BuildTool, id: string) => { for (let i = 0; i < SHAPES.length && tool.shape().id !== id; i++) tool.cycle(); };
const args = (s: ReturnType<typeof setup>) => ({ loop: s.h.loop, player: s.h.player, tool: s.tool, hit: s.hit, mustMine: true, lampColor: '#fff', yaw: NORTH });

describe('tryPlaceShape', () => {
	it('places the 4x4 as 16 cells on one level, spends 16 and writes only the shape', () => {
		const s = setup();
		pick(s.tool, '4x4');
		s.player.inventory = { stone: 30 };
		const out = tryPlaceShape(args(s));
		expect(out).toMatchObject({ ok: true, placed: 16 });
		expect(s.player.inventory['stone']).toBe(14);
		let n = 0;
		for (let x = s.x0 - 8; x < s.x0 + 18; x++) for (let z = s.z0 - 8; z < s.z0 + 18; z++) if (s.h.world.getBlock(x, s.y + 1, z) === stone) n++;
		expect(n).toBe(16);
	});

	it('with 5 blocks held a 4x4 fills the 5 nearest cells and leaves 0', () => {
		const s = setup();
		pick(s.tool, '4x4');
		s.player.inventory = { stone: 5 };
		const out = tryPlaceShape(args(s));
		expect(out).toMatchObject({ ok: true, placed: 5 });
		expect(s.player.inventory['stone']).toBe(0);
		expect(s.h.world.getBlock(s.hit.x, s.y + 1, s.hit.z)).toBe(stone); // the anchor cell is the nearest
	});

	it('with none held it is refused as no-count and writes nothing', () => {
		const s = setup();
		pick(s.tool, '2x4');
		s.player.inventory = { stone: 0 };
		expect(tryPlaceShape(args(s))).toMatchObject({ ok: false, reason: 'no-count' });
		expect(s.h.world.getBlock(s.hit.x, s.y + 1, s.hit.z)).toBe(AIR);
	});

	it('skips solid cells and cells in the player, and is blocked when nothing is left', () => {
		const s = setup();
		pick(s.tool, '2x4');
		s.player.inventory = { stone: 50 };
		s.h.world.setBlock(s.hit.x, s.y + 1, s.hit.z, stone); // the anchor is taken
		const out = tryPlaceShape(args(s));
		expect(out.ok).toBe(true);
		expect(out.placed).toBe(7);
		// the player stands in the next shape: all its cells are in his box or solid
		const t = setup();
		pick(t.tool, '2x4');
		t.player.inventory = { stone: 50 };
		(t.h.player as unknown as { position: number[] }).position = [t.hit.x + 0.5, t.y + 1, t.hit.z + 0.5];
		const near = tryPlaceShape(args(t));
		expect(near.placed).toBeLessThan(8); // at least his own cell is skipped
		expect(t.h.world.getBlock(t.hit.x, t.y + 1, t.hit.z)).toBe(AIR);
	});

	it('the ghost cells are the cells that the click then writes', () => {
		const s = setup();
		pick(s.tool, '4x10');
		s.player.inventory = { stone: 99 };
		const { cells, anchor } = s.tool.cells(s.hit, NORTH);
		const ghost = s.h.loop.shapeFillable(cells, anchor, stone, 99).map((c) => `${c.x},${c.y},${c.z}`).sort();
		const out = tryPlaceShape(args(s));
		expect(out.placed).toBe(40);
		const written: string[] = [];
		for (const c of cells) if (s.h.world.getBlock(c.x, c.y, c.z) === stone) written.push(`${c.x},${c.y},${c.z}`);
		expect(written.sort()).toEqual(ghost);
	});

	it('a free block (no count in this world) is never limited by a count', () => {
		const s = setup();
		pick(s.tool, '10x10');
		s.player.inventory = {};
		const out = tryPlaceShape({ ...args(s), mustMine: false });
		expect(out).toMatchObject({ ok: true, placed: 100 });
	});
});
