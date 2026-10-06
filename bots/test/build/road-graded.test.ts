// gradedOps: the edits of a graded road, as lists and as applied to a world.
import { describe, expect, it } from 'vitest';
import { blockId } from 'minicraft-bot';
import { gradedOps, type GradedCol } from '../../src/build/engine/ops.js';
import { CITY_STYLES } from '../../src/build/library/styles.data.js';
import { HeightWorld, applyOps } from './road-world.js';

const style = CITY_STYLES[0];
const id = (n: string) => blockId(n)!;

describe('gradedOps', () => {
	// Red on: clearing from max(g, y) + 3 instead of + 4 (the cell above a step's jump stays), or not at all.
	it('clears from the lower of ground and surface up to four above the higher', () => {
		const ops = gradedOps([{ x: 5, z: 5, g: 10, y: 12 }], 1, style);
		const clears = ops.filter((o) => o.b === null).map((o) => o.y);
		expect(clears).toEqual([16, 15, 14, 13, 12, 11]);
		const cut = gradedOps([{ x: 5, z: 5, g: 14, y: 11 }], 1, style).filter((o) => o.b === null).map((o) => o.y);
		expect(cut).toEqual([18, 17, 16, 15, 14, 13, 12, 11]);
	});

	// Red on: a mutant that skips the foundation (the surface would float) or puts it on the surface cell.
	it('fills the foundation from the ground up to the surface where the road is above ground', () => {
		const places = gradedOps([{ x: 5, z: 5, g: 10, y: 13 }], 1, style).filter((o) => o.b !== null);
		expect(places).toEqual([
			{ x: 5, y: 11, z: 5, b: style.foundation },
			{ x: 5, y: 12, z: 5, b: style.foundation },
			{ x: 5, y: 13, z: 5, b: style.road },
		]);
		expect(gradedOps([{ x: 5, z: 5, g: 10, y: 10 }], 1, style).filter((o) => o.b !== null)).toEqual([{ x: 5, y: 10, z: 5, b: style.road }]);
	});

	// Red on: a mutant that clears only above y (a paved cut would hold the old ground block and the paving be skipped).
	it('clears the ground cell it paves, and all clears come before all places, top down', () => {
		const ops = gradedOps([{ x: 1, z: 1, g: 10, y: 10 }, { x: 2, z: 1, g: 9, y: 10 }], 1, style);
		const firstPlace = ops.findIndex((o) => o.b !== null);
		expect(ops.slice(0, firstPlace).every((o) => o.b === null)).toBe(true);
		expect(ops.slice(firstPlace).every((o) => o.b !== null)).toBe(true);
		expect(ops.some((o) => o.b === null && o.x === 1 && o.y === 10)).toBe(true);
		const ys = ops.slice(0, firstPlace).map((o) => o.y);
		expect(ys).toEqual([...ys].sort((a, b) => b - a));
	});

	// Red on: a mutant without the dedupe (a shared column of two elements placed twice).
	it('does one column once, and skips a column with no ground', () => {
		const c: GradedCol = { x: 1, z: 1, g: 10, y: 10 };
		expect(gradedOps([c, c, { x: 2, z: 2, g: -1, y: 10 }], 1, style).filter((o) => o.b !== null)).toHaveLength(1);
	});

	// Red on: a mutant that ignores `trees` (a trunk 6 high would stay in the road).
	it('clears a whole tree with opts.trees', () => {
		const ys = gradedOps([{ x: 1, z: 1, g: 10, y: 10 }], 1, style, { trees: true }).filter((o) => o.b === null).map((o) => o.y);
		expect(Math.max(...ys)).toBe(20);
	});

	// Red on: a mutant that paves the sidewalk on a 3-wide road, or never.
	it('paves the outer lane with the sidewalk only on a road 5 wide', () => {
		const col = { x: 1, z: 1, g: 10, y: 10, edge: true };
		expect(gradedOps([col], 2, style).find((o) => o.b)!.b).toBe(style.sidewalk);
		expect(gradedOps([col], 1, style).find((o) => o.b)!.b).toBe(style.road);
		expect(gradedOps([{ ...col, edge: false }], 2, style).find((o) => o.b)!.b).toBe(style.road);
	});

	// Red on: any of the above going wrong in the world: a floating surface, a block left in the headroom, a hole in the fill.
	it('on a world: a cut, a flat and a fill column end up as a solid road with 4 free cells above', () => {
		const ground = (x: number) => (x === 10 ? 66 : x === 11 ? 64 : 62);
		const world = new HeightWorld((x) => ground(x));
		world.set(12, 63, 5, 'oak_log');
		world.set(12, 64, 5, 'oak_log');
		const cols: GradedCol[] = [10, 11, 12].map((x) => ({ x, z: 5, g: ground(x), y: 64 }));
		applyOps(world, gradedOps(cols, 1, style));
		for (const c of cols) {
			expect(world.getBlock(c.x, 64, 5)).toBe(id(style.road));
			for (let y = 65; y <= 68; y++) expect(world.getBlock(c.x, y, 5)).toBe(0);
			for (let y = 55; y < 64; y++) expect(world.isSolid(world.getBlock(c.x, y, 5))).toBe(true);
		}
		expect(world.getBlock(12, 63, 5)).toBe(id(style.foundation));
	});
});
