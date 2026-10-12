import { AIR, type BlockId } from '../data/blocks.data';
import { SHAPES, ALIGN_LABEL, type Align, type ShapeDef } from '../data/build-shapes.data';
import type { VoxelHit } from '../engine/input/raycast';
import { TREASURE_ID } from '../net/kingdom-box';
import { isItemOnly } from '../mods/variants';
import { placeCell } from './actions';
import { nextAlign, nextShape, ownedShapes, shapeCells, type Cell } from './shapes';

/**
 * The placing tool (T and R). It holds the chosen shape and alignment for the session (nothing is saved: a new session starts at
 * 1 block). The research it reads is the player's live set, so a shape learned now is on the T cycle at once.
 */
export class BuildTool {
	private shapeId = SHAPES[0].id;
	align: Align = 'flat';

	constructor(private readonly research: () => ReadonlySet<string>) {}

	/** The chosen shape; the 1-block shape when its research is not owned (a loaded session, a research that is gone). */
	shape(): ShapeDef {
		return ownedShapes(this.research()).find((s) => s.id === this.shapeId) ?? SHAPES[0];
	}

	/** True when a right click would place more than one cell. */
	active(): boolean {
		const s = this.shape();
		return s.long * s.short > 1;
	}

	/** T: the next owned shape. Returns it. */
	cycle(): ShapeDef {
		const next = nextShape(this.shape().id, this.research());
		this.shapeId = next.id;
		return next;
	}

	/** R: the next alignment. Returns it. */
	rotate(): Align {
		this.align = nextAlign(this.align);
		return this.align;
	}

	/** The text of the toast after T or R, e.g. "Place: 4x4, wall across". */
	describe(): string {
		const s = this.shape();
		return s.long * s.short > 1 ? `Place: ${s.label}, ${ALIGN_LABEL[this.align]}` : `Place: ${s.label}`;
	}

	/** True when the held block can go down in a shape: something to place, not an item that is never placed, not the treasure block (one only). */
	canShape(held: BlockId | undefined): held is BlockId {
		return held !== undefined && held !== AIR && !isItemOnly(held) && held !== TREASURE_ID;
	}

	/** The full grid for an aim: around the cell a plain place would fill. */
	cells(hit: VoxelHit, yaw: number): { cells: Cell[]; anchor: Cell } {
		const [x, y, z] = placeCell(hit);
		const anchor = { x, y, z };
		return { cells: shapeCells(anchor, this.shape(), this.align, yaw), anchor };
	}
}
