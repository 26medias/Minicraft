import { ALIGNS, SHAPES, type Align, type ShapeDef } from '../data/build-shapes.data';
import { CORE_RESEARCH } from '../data/research.data';
import { yawDir } from './blast-shapes';

/** Placing shapes (the T and R keys). Pure: the grid a right click fills, and the choice of the next shape and alignment. */

export type Cell = { x: number; y: number; z: number };
type Axis = 0 | 1 | 2;

/** The horizontal axis the camera looks along: x for east or west, z for north or south. */
function lookAxis(yaw: number): Axis {
	const d = yawDir(yaw);
	return d === 'px' || d === 'nx' ? 0 : 2;
}

/** Offsets of a run of `n` cells centred on 0 (the same rule as the pickaxe area: the extra cell goes to the positive side). */
function span(n: number): number[] {
	const out: number[] = [];
	for (let i = -((n - 1) >> 1); i <= n >> 1; i++) out.push(i);
	return out;
}

/**
 * The cells of `shape` around `anchor` (the cell a plain place would fill), lying as `align` says for a camera at `yaw`.
 * `flat` spans the look axis (long side) and the side axis; `across` is a wall across the view: the side axis (long) and up;
 * `away` is a wall that goes away from the player: the look axis (long) and up. The 1-block shape is the anchor alone.
 */
export function shapeCells(anchor: Cell, shape: ShapeDef, align: Align, yaw: number): Cell[] {
	const look = lookAxis(yaw);
	const side: Axis = look === 0 ? 2 : 0;
	const [longAxis, shortAxis]: [Axis, Axis] = align === 'flat' ? [look, side] : align === 'across' ? [side, 1] : [look, 1];
	const out: Cell[] = [];
	for (const i of span(shape.long)) {
		for (const j of span(shape.short)) {
			const p: [number, number, number] = [anchor.x, anchor.y, anchor.z];
			p[longAxis] += i;
			p[shortAxis] += j;
			out.push({ x: p[0], y: p[1], z: p[2] });
		}
	}
	return out;
}

/** The shapes the player may use: the 1-block shape and every shape whose research is owned, in T order. */
export function ownedShapes(research: ReadonlySet<string>): ShapeDef[] {
	return SHAPES.filter((s) => s.research === undefined || research.has(s.research));
}

/** T: the owned shape after `current`, wrapping to the first. An id that is no longer owned or unknown starts at the first. */
export function nextShape(current: string, research: ReadonlySet<string>): ShapeDef {
	const owned = ownedShapes(research);
	const at = owned.findIndex((s) => s.id === current);
	return owned[(at + 1) % owned.length];
}

/** R (no turnable block aimed): flat → across → away → flat. */
export function nextAlign(current: Align): Align {
	return ALIGNS[(ALIGNS.indexOf(current) + 1) % ALIGNS.length];
}

/** Every shape that has a research has a research row (a data check for the tests, and a guard for a new row). */
export function shapesHaveResearch(): boolean {
	return SHAPES.every((s) => s.research === undefined || CORE_RESEARCH.some((r) => r.id === s.research));
}
