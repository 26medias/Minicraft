/**
 * Where a counted block is found in a world (earn spec, info bubble). The rule that turns worldgen numbers into the three words a child reads.
 * `where.data.ts` is written by `npm run earn-where` (scripts/earn-where.ts) from the real worldgen; this file is the rule and the types.
 * Pure: no game imports, so the data file and the bubble model can both use it.
 */
export type WhereKind = 'surface' | 'under' | 'deep';
export type WhereRow = { readonly where: WhereKind; readonly rare: boolean };

/** A cell is "near the surface" when it is this many cells (or fewer) below the highest cell that is not air and not water. */
export const SURFACE_NEAR = 3;
/** A block is `surface` when at least this share of its cells is near the surface. */
export const SURFACE_SHARE = 0.5;
/** A block that is not `surface` is `under` when its median depth is at most this, else `deep`. */
export const UNDER_MEDIAN = 30;
/** A block is rare when it has fewer cells than this per chunk, on average. */
export const RARE_PER_CHUNK = 2;

/** What the script measures for one block: its cells, the chunks of the sample, the cells within SURFACE_NEAR of the surface, and the median depth. */
export type WhereStats = { cells: number; chunks: number; near: number; median: number };

export function classifyWhere(s: WhereStats): WhereRow {
	const where: WhereKind = s.near >= s.cells * SURFACE_SHARE ? 'surface' : s.median <= UNDER_MEDIAN ? 'under' : 'deep';
	return { where, rare: s.cells < s.chunks * RARE_PER_CHUNK };
}

/** The median depth of a histogram (index = depth, value = cells): the first depth where the running total reaches half of all cells. 0 when empty. */
export function medianOf(hist: ArrayLike<number>): number {
	let total = 0;
	for (let i = 0; i < hist.length; i++) total += hist[i];
	if (total === 0) return 0;
	let run = 0;
	for (let i = 0; i < hist.length; i++) {
		run += hist[i];
		if (run * 2 >= total) return i;
	}
	return hist.length - 1;
}
