/**
 * Getting out of a friend's kingdom (kingdoms spec §4.3, R10): an owner can wall a friend in, and the friend cannot
 * dig out. A spawn spot inside a kingdom the player does not own is moved just outside it, and the Esc menu's
 * "Leave this kingdom" uses the same spot. Kept out of `mp-spawn.ts`, which the bot SDK allow-lists and bundles.
 */
import type { World } from '../engine/world/world';
import { AIR, isLiquid, isSolid } from '../data/blocks.data';
import type { KingdomStore } from '../net/kingdoms';
import type { Kingdom } from '../net/protocol';

type Spot = { x: number; y: number; z: number };
/** The column just beyond one face of the box (x unwrapped), and how far the player is from it. */
type Exit = { x: number; z: number; dist: number };

const SIZE = 512;
const wrapX = (x: number) => ((x % SIZE) + SIZE) % SIZE;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The four exit columns of `k`'s box, nearest to (x, z) first: east, west, north, south, each one step beyond its
 * face, level with the player along the face. Ties keep that order. A face at the z edge of the world has none.
 */
function exits(k: Kingdom, x: number, z: number): Exit[] {
	const [x0, , z0, x1, , z1] = k.box;
	const x1u = x1 >= x0 ? x1 : x1 + SIZE; // a seam box, unwrapped
	const fz = Math.floor(z);
	// The image of the player's x nearest the box, so a seam box is measured the short way.
	let px = Math.floor(x);
	px += SIZE * Math.round(((x0 + x1u) / 2 - px) / SIZE);
	const alongX = clamp(px, x0, x1u);
	const alongZ = clamp(fz, z0, z1);
	const out: Exit[] = [
		{ x: x1u + 1, z: alongZ, dist: x1u + 1 - px },
		{ x: x0 - 1, z: alongZ, dist: px - (x0 - 1) },
	];
	if (z0 > 0) out.push({ x: alongX, z: z0 - 1, dist: fz - (z0 - 1) });
	if (z1 < SIZE - 1) out.push({ x: alongX, z: z1 + 1, dist: z1 + 1 - fz });
	return out.sort((a, b) => a.dist - b.dist);
}

/**
 * The nearest safe standing spot just outside k's box, on the side nearest (x, z): the column one step beyond the
 * face, standing on that column's highest solid block. Wrap-aware on x; `x` may be off the 0…511 range. A column
 * with no surface tries the next nearest face.
 *
 * @param surfaceY the y of the column's highest solid block (null when it has none to stand on), asked with a
 *   canonical x. `surfaceFinder(world)` is one.
 * @param accept an extra condition on the spot (safeSpawn: not inside another foreign kingdom).
 * @returns feet position at the column's centre. With no acceptable column at all, the nearest face's column (on its
 *   surface if it has one, else level with the treasure): outside the box, if not on ground.
 */
export function exitSpot(
	k: Kingdom,
	x: number,
	z: number,
	surfaceY: (x: number, z: number) => number | null,
	accept?: (spot: Spot) => boolean,
): Spot {
	const options = exits(k, x, z);
	let fallback: Spot | null = null;
	for (const e of options) {
		const cx = wrapX(e.x);
		const s = surfaceY(cx, e.z);
		if (s === null) continue;
		const spot = { x: cx + 0.5, y: s + 1, z: e.z + 0.5 };
		if (!accept || accept(spot)) return spot;
		fallback ??= spot;
	}
	return fallback ?? { x: wrapX(options[0].x) + 0.5, y: k.y, z: options[0].z + 0.5 };
}

/**
 * A resolved spawn spot that lands inside a kingdom the player does not own is moved to its exitSpot (preferring a
 * face that does not land in another foreign kingdom, e.g. a touching one); anything else is returned unchanged.
 * Apply it after `store.reset(welcome…)`, right after resolveMpSpawn. With the player's own position it is also
 * the "Leave this kingdom" target.
 */
export function safeSpawn(spot: Spot, store: KingdomStore, surfaceY: (x: number, z: number) => number | null): Spot {
	const at = (s: Spot) => store.at(Math.floor(s.x), Math.floor(s.y), Math.floor(s.z));
	const k = store.enabled ? at(spot) : null;
	if (!k || store.isMine(k)) return spot;
	return exitSpot(k, spot.x, spot.z, surfaceY, (s) => store.mayEdit(Math.floor(s.x), Math.floor(s.y), Math.floor(s.z)));
}

/**
 * A `surfaceY` for exitSpot/safeSpawn over a world: scanning down from the top, the first solid block, or null when
 * the column is topped by a liquid (no dry footing) or is empty. Like findSafeSpawn, it reads through getBlock.
 */
export function surfaceFinder(world: { readonly height: number; getBlock: World['getBlock'] }): (x: number, z: number) => number | null {
	return (x, z) => {
		for (let y = world.height - 1; y >= 0; y--) {
			const id = world.getBlock(x, y, z);
			if (id === AIR) continue;
			if (isLiquid(id)) return null;
			if (isSolid(id)) return y;
		}
		return null;
	};
}
