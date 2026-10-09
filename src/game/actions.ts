import type { World } from '../engine/world/world';
import type { VoxelHit } from '../engine/input/raycast';
import type { BlockId } from '../data/blocks.data';
import { AIR, BLOCKS, isSolid } from '../data/blocks.data';
import { tntKey, tntSpec, type TunnelDir } from './tnt';
import { nearImageX } from '../engine/world/coords';

const FACE_NORMAL: Record<string, [number, number, number]> = {
	px: [1, 0, 0],
	nx: [-1, 0, 0],
	py: [0, 1, 0],
	ny: [0, -1, 0],
	pz: [0, 0, 1],
	nz: [0, 0, -1],
};

export function mineBlock(world: World, hit: VoxelHit): BlockId | null {
	const existing = world.getBlock(hit.x, hit.y, hit.z);
	if (!isSolid(existing)) return null;
	world.setBlock(hit.x, hit.y, hit.z, AIR);
	return existing;
}

/** The cell a plain place against the aimed face fills (x not canonicalised). */
export function placeCell(hit: VoxelHit): [number, number, number] {
	const [nx, ny, nz] = FACE_NORMAL[hit.face];
	return [hit.x + nx, hit.y + ny, hit.z + nz];
}

export function placeBlock(
	world: World,
	hit: VoxelHit,
	block: BlockId,
	playerAabb: { position: [number, number, number]; size: [number, number, number] },
): boolean {
	const [tx, ty, tz] = placeCell(hit);

	if (isSolid(world.getBlock(tx, ty, tz))) return false;
	// Planet spec §A2: the player box is in the player's frame; test the target's nearest image to it.
	if (intersectsAabb(nearImageX(tx, playerAabb.position[0], world.wraps), ty, tz, playerAabb)) return false;

	world.setBlock(tx, ty, tz, block); // World canonicalises tx
	return true;
}

/**
 * Shift + right click: may the block under the crosshair be overwritten by `block`?
 * Same mineability guard as GameLoop.updateMining; a same-id replace is refused so
 * the click is a true no-op (world.setBlock would flag the chunk modified).
 */
export function canReplace(world: World, hit: VoxelHit, block: BlockId): boolean {
	const existing = world.getBlock(hit.x, hit.y, hit.z);
	const def = BLOCKS[existing];
	if (!def || !isSolid(existing) || def.hardness <= 0) return false;
	return existing !== block;
}

/**
 * A lit TNT. `radius` and `blockId` are fixed at priming (spec §6); `fuse` counts down. `dir` (toys spec §3.4): a Tunnel's
 * direction, fixed at priming; present only on Tunnel entries. Nothing here is saved.
 */
export type PrimedEntry = { x: number; y: number; z: number; fuse: number; radius: number; blockId: BlockId; dir?: TunnelDir };

/** Primes the aimed TNT of any tier with its own fuse and radius; a Tunnel also keeps `dir`. False on non-TNT or already primed. */
export function igniteTnt(
	world: World,
	hit: VoxelHit,
	registry: Map<string, PrimedEntry>,
	dir: TunnelDir = 'px',
): boolean {
	const id = world.getBlock(hit.x, hit.y, hit.z);
	const spec = BLOCKS[id]?.tnt;
	if (!tntSpec(id) || !spec) return false;
	const k = tntKey(hit.x, hit.y, hit.z);
	if (registry.has(k)) return false;
	const entry: PrimedEntry = { x: hit.x, y: hit.y, z: hit.z, fuse: spec.fuse, radius: spec.radius, blockId: id };
	if (spec.shape === 'tunnel') entry.dir = dir;
	registry.set(k, entry);
	return true;
}

function intersectsAabb(
	bx: number,
	by: number,
	bz: number,
	aabb: { position: [number, number, number]; size: [number, number, number] },
): boolean {
	const [px, py, pz] = aabb.position;
	const [sx, sy, sz] = aabb.size;
	const minX = px - sx / 2,
		maxX = px + sx / 2;
	const minY = py,
		maxY = py + sy;
	const minZ = pz - sz / 2,
		maxZ = pz + sz / 2;
	return bx < maxX && bx + 1 > minX && by < maxY && by + 1 > minY && bz < maxZ && bz + 1 > minZ;
}
