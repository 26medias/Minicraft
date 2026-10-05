/**
 * Geotag boxes: the wrap-aware box maths shared by the site and the bot SDK (spec §3.2). Pure: no
 * imports from the engine, the DOM or the network, so the SDK bundle guard allows it.
 *
 * A box is `[x0, y0, z0, x1, y1, z1]`, inclusive integer block bounds. `x0 > x1` is a **seam box**:
 * it covers x0..511 and 0..x1 (every world the server hosts wraps east-west, WORLD_SIZE 512). z
 * and y never wrap. The span on each axis is at most 256 blocks. `boxError` is the TS twin of
 * `BoxCheck` in `server/internal/proto/tags.go`; both load `geotag-box.vectors.json`, so the two
 * cannot drift.
 */

/** The world's x/z size in blocks (`WorldSize` in `server/internal/proto/proto.go`). */
const SIZE = 512;
/** The largest extent of a box on any axis. */
const MAX_SPAN = 256;

/** `[x0, y0, z0, x1, y1, z1]`, inclusive; `x0 > x1` crosses the east-west seam. */
export type GeoBox = [number, number, number, number, number, number];

/**
 * `null` when `box` is valid for a world `height` blocks tall, else the wire `err` code
 * `'bad-box'`. Takes `unknown` so a decoded frame can be checked as it is: anything that is not
 * six integers (a string, a float, a NaN, a short array) is bad.
 */
export function boxError(box: unknown, height: number): 'bad-box' | null {
	if (!Array.isArray(box) || box.length !== 6) return 'bad-box';
	for (const v of box) if (typeof v !== 'number' || !Number.isInteger(v)) return 'bad-box';
	const [x0, y0, z0, x1, y1, z1] = box as number[];
	if (x0 < 0 || x0 >= SIZE || x1 < 0 || x1 >= SIZE || z0 < 0 || z0 >= SIZE || z1 < 0 || z1 >= SIZE) return 'bad-box';
	if (y0 < 0 || y0 >= height || y1 < 0 || y1 >= height) return 'bad-box';
	if (y0 > y1 || z0 > z1) return 'bad-box';
	if (boxSpanX(box as GeoBox) > MAX_SPAN || y1 - y0 + 1 > MAX_SPAN || z1 - z0 + 1 > MAX_SPAN) return 'bad-box';
	return null;
}

/** The x extent in blocks, a seam box included: `((x1 - x0 + 512) mod 512) + 1`. */
export function boxSpanX(box: GeoBox): number {
	return ((box[3] - box[0] + SIZE) % SIZE) + 1;
}

/**
 * The x centre of the footprint in block-edge units (block x covers `[x, x + 1)`), in `[0, 512)`.
 * A seam box 505..6 is centred on 0 (the seam itself); a caller picks the nearest image of it
 * with `nearImageX` and draws `boxSpanX` blocks around it.
 */
export function boxCentreX(box: GeoBox): number {
	return (box[0] + boxSpanX(box) / 2) % SIZE;
}

/**
 * The canonical x ranges the box covers, as `[from, toExclusive)`: one range, or two for a seam
 * box (`[x0, 512)` then `[0, x1 + 1)`). The M map draws one rectangle per range.
 */
export function splitSeam(box: GeoBox): Array<[number, number]> {
	const [x0, , , x1] = box;
	if (x0 <= x1) return [[x0, x1 + 1]];
	return [
		[x0, SIZE],
		[0, x1 + 1],
	];
}

/** Is the integer block (x, y, z) inside the box? `x` is canonical (0..511). */
export function boxContains(box: GeoBox, x: number, y: number, z: number): boolean {
	if (y < box[1] || y > box[4] || z < box[2] || z > box[5]) return false;
	return (((x - box[0]) % SIZE) + SIZE) % SIZE < boxSpanX(box);
}

/** Do two boxes share at least one block? Wrap-aware in x, 3D. */
export function boxOverlaps(a: GeoBox, b: GeoBox): boolean {
	if (a[1] > b[4] || b[1] > a[4] || a[2] > b[5] || b[2] > a[5]) return false;
	for (const [af, at] of splitSeam(a)) {
		for (const [bf, bt] of splitSeam(b)) if (af < bt && bf < at) return true;
	}
	return false;
}

/**
 * The tight box around canonical cells `[x, y, z]` (x, z in 0..511): the smallest cover, which
 * may cross the seam (cells at x 511 and 0 give `x0 = 511, x1 = 0`). Throws a `RangeError` when
 * there are no cells, a cell is not a canonical integer cell, or the cover is wider than 256
 * on any axis.
 */
export function boxOf(cells: Array<[number, number, number]>): GeoBox {
	if (cells.length === 0) throw new RangeError('boxOf: no cells');
	let y0 = Infinity;
	let y1 = -Infinity;
	let z0 = Infinity;
	let z1 = -Infinity;
	const xs = new Set<number>();
	for (const [x, y, z] of cells) {
		if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || x < 0 || x >= SIZE || z < 0 || z >= SIZE || y < 0) {
			throw new RangeError(`boxOf: not a canonical cell: [${x}, ${y}, ${z}]`);
		}
		xs.add(x);
		if (y < y0) y0 = y;
		if (y > y1) y1 = y;
		if (z < z0) z0 = z;
		if (z > z1) z1 = z;
	}
	if (y1 - y0 + 1 > MAX_SPAN || z1 - z0 + 1 > MAX_SPAN) throw new RangeError('boxOf: the cells span more than 256 blocks in y or z');
	// The smallest cover of the x values on the 512-ring starts right after the biggest empty gap.
	const sorted = [...xs].sort((a, b) => a - b);
	let x0 = sorted[0];
	let x1 = sorted[sorted.length - 1];
	if (sorted.length > 1) {
		let bestGap = 0;
		for (let i = 0; i < sorted.length; i++) {
			const next = sorted[(i + 1) % sorted.length];
			const gap = (next - sorted[i] + SIZE) % SIZE;
			if (gap > bestGap) {
				bestGap = gap;
				x0 = next;
				x1 = sorted[i];
			}
		}
	}
	const box: GeoBox = [x0, y0, z0, x1, y1, z1];
	if (boxSpanX(box) > MAX_SPAN) throw new RangeError('boxOf: the cells span more than 256 blocks in x');
	return box;
}
