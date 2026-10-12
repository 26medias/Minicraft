/**
 * The placing shapes (the T key). A shape is a flat grid of `long` x `short` cells placed in one right click. `research` is the id that
 * unlocks it (a row of `research.data.ts`); the 1-block shape needs none. Adding a shape is adding a row here and a research row there.
 * Order is the order of the T key.
 */
export type ShapeDef = { id: string; label: string; long: number; short: number; research?: string };

export const SHAPES: readonly ShapeDef[] = Object.freeze([
	{ id: 'one', label: '1 block', long: 1, short: 1 },
	{ id: '2x4', label: '2x4', long: 4, short: 2, research: 'shape_2x4' },
	{ id: '4x4', label: '4x4', long: 4, short: 4, research: 'shape_4x4' },
	{ id: '4x10', label: '4x10', long: 10, short: 4, research: 'shape_4x10' },
	{ id: '10x10', label: '10x10', long: 10, short: 10, research: 'shape_10x10' },
]);

/** How the grid lies: `flat` on the ground, `across` a wall across the view, `away` a wall that goes away from the player. R turns through them. */
export type Align = 'flat' | 'across' | 'away';
export const ALIGNS: readonly Align[] = Object.freeze(['flat', 'across', 'away']);
export const ALIGN_LABEL: Readonly<Record<Align, string>> = Object.freeze({ flat: 'flat', across: 'wall across', away: 'wall away' });
