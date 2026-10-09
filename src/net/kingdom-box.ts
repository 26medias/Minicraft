/**
 * Kingdom boxes (kingdoms spec §4.1): the cube a treasure block claims. Pure, like `geotag-box.ts`:
 * no engine, DOM or network imports, so the bot SDK may import it. The Go twin is in
 * `server/internal/hub`; both check `kingdom-box.vectors.json`, so the two cannot drift.
 */
import type { GeoBox } from './geotag-box';

export { boxContains, boxOverlaps } from './geotag-box';

/** The treasure block's id (`TreasureID` in the generated `catalog_gen.go`). Never renumber. */
export const TREASURE_ID = 1009;
/** A kingdom reaches 15 cells from its treasure on every axis: 31 cells a side. */
export const KINGDOM_RADIUS = 15;

/** The world's x/z size (`WorldSize` in the Go proto). */
const SIZE = 512;

const wrapX = (x: number) => ((x % SIZE) + SIZE) % SIZE;

/**
 * The inclusive box around the treasure cell (x, y, z). x wraps, so near the seam it is a seam box
 * (`x0 > x1`); y is clamped to `[0, height - 1]` and z to `[0, 511]` (R4: clamped, not refused).
 * `x` may be off the 0…511 range.
 */
export function kingdomBox(x: number, y: number, z: number, height: number): GeoBox {
	return [
		wrapX(x - KINGDOM_RADIUS),
		Math.max(0, y - KINGDOM_RADIUS),
		Math.max(0, z - KINGDOM_RADIUS),
		wrapX(x + KINGDOM_RADIUS),
		Math.min(height - 1, y + KINGDOM_RADIUS),
		Math.min(SIZE - 1, z + KINGDOM_RADIUS),
	];
}
