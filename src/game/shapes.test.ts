// The placing shapes (the T and R keys): the grid each shape fills, the research gate, and the data rows that tie shapes to research.
import { describe, it, expect } from 'vitest';
import { SHAPES, ALIGNS } from '../data/build-shapes.data';
import { CORE_RESEARCH, CORE_RESEARCH_RECIPES, BUILD_TAB } from '../data/research.data';
import { isCounted } from './inventory';
import { nextAlign, nextShape, ownedShapes, shapeCells, shapesHaveResearch } from './shapes';
import { BuildTool } from './build-tool';
import { BLOCK_BY_NAME } from '../data/blocks.data';

const shape = (id: string) => SHAPES.find((s) => s.id === id)!;
const A = { x: 100, y: 50, z: 100 };
// yaw 0 looks toward -z (FpCamera forward is (−sin yaw, 0, −cos yaw)); yaw -PI/2 looks toward +x.
const NORTH = 0, EAST = -Math.PI / 2;
const span = (cells: { x: number; y: number; z: number }[], k: 'x' | 'y' | 'z') => new Set(cells.map((c) => c[k])).size;

describe('shapeCells', () => {
	it('every shape has long x short cells, all different, in every alignment', () => {
		for (const s of SHAPES) for (const a of ALIGNS) {
			const cells = shapeCells(A, s, a, NORTH);
			expect(cells, `${s.id} ${a}`).toHaveLength(s.long * s.short);
			expect(new Set(cells.map((c) => `${c.x},${c.y},${c.z}`)).size, `${s.id} ${a}`).toBe(cells.length);
		}
	});

	it('the 1-block shape is the anchor itself', () => {
		expect(shapeCells(A, shape('one'), 'flat', NORTH)).toEqual([A]);
	});

	it('flat lies on one level: long side along the look axis, short side across it', () => {
		const north = shapeCells(A, shape('2x4'), 'flat', NORTH);
		expect([span(north, 'y'), span(north, 'z'), span(north, 'x')]).toEqual([1, 4, 2]);
		const east = shapeCells(A, shape('2x4'), 'flat', EAST);
		expect([span(east, 'y'), span(east, 'x'), span(east, 'z')]).toEqual([1, 4, 2]);
	});

	it('across is a wall across the view: it is one cell deep along the look axis, long side sideways', () => {
		const north = shapeCells(A, shape('2x4'), 'across', NORTH);
		expect([span(north, 'z'), span(north, 'x'), span(north, 'y')]).toEqual([1, 4, 2]);
		const east = shapeCells(A, shape('2x4'), 'across', EAST);
		expect([span(east, 'x'), span(east, 'z'), span(east, 'y')]).toEqual([1, 4, 2]);
	});

	it('away is a wall that goes away from the player: one cell wide sideways, long side along the look axis', () => {
		const north = shapeCells(A, shape('2x4'), 'away', NORTH);
		expect([span(north, 'x'), span(north, 'z'), span(north, 'y')]).toEqual([1, 4, 2]);
		const east = shapeCells(A, shape('2x4'), 'away', EAST);
		expect([span(east, 'z'), span(east, 'x'), span(east, 'y')]).toEqual([1, 4, 2]);
	});

	it('is centred on the anchor, the extra cell of an even side going to the positive side', () => {
		const cells = shapeCells(A, shape('4x4'), 'flat', NORTH);
		expect(Math.min(...cells.map((c) => c.x))).toBe(A.x - 1);
		expect(Math.max(...cells.map((c) => c.x))).toBe(A.x + 2);
		const big = shapeCells(A, shape('10x10'), 'across', NORTH);
		expect(Math.min(...big.map((c) => c.y))).toBe(A.y - 4);
		expect(Math.max(...big.map((c) => c.y))).toBe(A.y + 5);
	});
});

describe('the T and R choices', () => {
	it('with no research only the 1-block shape is owned, and T stays on it', () => {
		expect(ownedShapes(new Set()).map((s) => s.id)).toEqual(['one']);
		expect(nextShape('one', new Set()).id).toBe('one');
	});

	it('T goes through the owned shapes in order and wraps; a shape that is not owned is skipped', () => {
		const have = new Set(['shape_2x4', 'shape_10x10']);
		expect(nextShape('one', have).id).toBe('2x4');
		expect(nextShape('2x4', have).id).toBe('10x10');
		expect(nextShape('10x10', have).id).toBe('one');
		expect(nextShape('4x4', have).id).toBe('one'); // a shape that is not owned restarts the cycle at 1 block
	});

	it('R goes flat, across, away and back', () => {
		expect(ALIGNS.map((a, i) => nextAlign(a) === ALIGNS[(i + 1) % 3])).toEqual([true, true, true]);
	});

	it('BuildTool reads the live research set: a shape learned now is on the cycle at once, and one that is lost falls back to 1 block', () => {
		const research = new Set<string>();
		const tool = new BuildTool(() => research);
		expect(tool.active()).toBe(false);
		tool.cycle();
		expect(tool.shape().id).toBe('one');
		research.add('shape_2x4');
		tool.cycle();
		expect(tool.shape().id).toBe('2x4');
		expect(tool.active()).toBe(true);
		research.clear();
		expect(tool.shape().id).toBe('one');
		expect(tool.active()).toBe(false);
	});

	it('a shape is refused for the treasure block, an empty hand and an item that is never placed', () => {
		const tool = new BuildTool(() => new Set());
		expect(tool.canShape(undefined)).toBe(false);
		expect(tool.canShape(0)).toBe(false);
		expect(tool.canShape(1009)).toBe(false);
		expect(tool.canShape(BLOCK_BY_NAME['stone'].id)).toBe(true);
	});

	it('describe names the shape and, for a real shape, the alignment', () => {
		const tool = new BuildTool(() => new Set(['shape_4x4', 'shape_2x4']));
		expect(tool.describe()).toBe('Place: 1 block');
		tool.cycle(); tool.cycle();
		expect(tool.describe()).toBe('Place: 4x4, flat');
		tool.rotate();
		expect(tool.describe()).toBe('Place: 4x4, wall across');
	});
});

describe('the rows (a new shape is a row in two files)', () => {
	it('every shape with a research has its research row, and the 1-block shape needs none', () => {
		expect(shapesHaveResearch()).toBe(true);
		expect(SHAPES[0].research).toBeUndefined();
		expect(SHAPES.slice(1).every((s) => s.research !== undefined)).toBe(true);
	});

	it('every research row is the research of one shape, is on the Build tab, and asks for blocks the game counts', () => {
		expect(CORE_RESEARCH.map((r) => r.id)).toEqual(SHAPES.slice(1).map((s) => s.research));
		for (const r of CORE_RESEARCH_RECIPES) {
			expect(r.tab).toBe(BUILD_TAB);
			expect(r.output).toEqual({ kind: 'research', id: r.id });
			for (const n of r.needs) for (const name of n.anyOf) expect(isCounted(name), `${r.id} needs ${name}`).toBe(true);
		}
	});

	it('the shapes are a ladder: each research needs the one before it, so the bigger ones are locked first', () => {
		const requires = CORE_RESEARCH.map((r) => r.requires?.[0]);
		expect(requires).toEqual([undefined, 'shape_2x4', 'shape_4x4', 'shape_4x10']);
		expect(SHAPES.map((s) => s.long * s.short)).toEqual([...SHAPES.map((s) => s.long * s.short)].sort((a, b) => a - b));
	});
});
