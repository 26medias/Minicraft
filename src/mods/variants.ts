/**
 * Facing variants and the one base-item rule (mod system spec §4). A pack row is one inventory ITEM (its first id,
 * which keeps the row's name) and up to 8 placed ids: every place that turns a block id into an item goes through
 * `baseIdOf` / `itemNameOf`. Pure reads of `BLOCKS`; no state.
 */
import { BLOCKS, BLOCK_BY_NAME } from '../data/blocks.data';
import { yawDir } from '../game/blast-shapes';
import { ACTIVE_PACKS } from './registry';

type Facing = 0 | 1 | 2 | 3;

/** The first id of the row an id belongs to (the inventory item). Core ids, plain pack ids and unknown ids are their own base. */
export function baseIdOf(id: number): number {
	const of = BLOCKS[id]?.variantOf;
	return of === undefined ? id : BLOCK_BY_NAME[of].id;
}

/** The item name of an id: the row's name. '' for an id no block has (a save from a build with more packs). */
export function itemNameOf(id: number): string {
	return BLOCKS[baseIdOf(id)]?.name ?? '';
}

/**
 * The id of a row's block with this facing and fullness. A facing row is base + facing + 4 × empty; an empty-only row
 * ignores `facing` (full = base, empty = base + 1); a plain or core block is its own id. Any id of the row is accepted.
 */
export function variantId(base: number, facing: Facing, empty: boolean): number {
	const b = baseIdOf(base);
	const v = BLOCKS[b]?.variant;
	if (v === undefined) return b;
	if (v.facing === null) return b + (empty ? 1 : 0);
	return b + facing + (empty ? 4 : 0);
}

/** Which row, facing and fullness an id is; null for a block that has no variants (core, plain, unknown). */
export function variantInfo(id: number): { base: number; facing: Facing | null; empty: boolean } | null {
	const v = BLOCKS[id]?.variant;
	if (v === undefined) return null;
	return { base: baseIdOf(id), facing: v.facing, empty: v.empty };
}

const FACING_OF_DIR = { nz: 0, px: 1, pz: 2, nx: 3 } as const;

/** N, E, S, W (0..3) from the way the camera looks: the block faces AWAY from the player, its front on the side he looks toward. */
export function facingFromYaw(yaw: number): Facing {
	return FACING_OF_DIR[yawDir(yaw) as keyof typeof FACING_OF_DIR];
}

/** The same block turned one step (N→E→S→W→N), empty kept. Null when the id has no facing (empty-only, plain, core, unknown). */
export function nextFacingId(id: number): number | null {
	const info = variantInfo(id);
	if (info === null || info.facing === null) return null;
	return variantId(info.base, ((info.facing + 1) % 4) as Facing, info.empty);
}

const ITEM_ONLY: ReadonlySet<string> = new Set(ACTIVE_PACKS.flatMap((p) => p.blocks.filter((b) => b.itemOnly).map((b) => b.name)));

/** True for a pack block that is an inventory item and never a placed block (a mob drop). Names are unique across packs. */
export function isItemOnly(id: number): boolean {
	return ITEM_ONLY.has(itemNameOf(id));
}

const NEEDS_TURN: ReadonlySet<string> = new Set(ACTIVE_PACKS.flatMap((p) => p.blocks.filter((b) => b.needsTurn === true).map((b) => b.name)));

/** True for a facing block whose pack says the player must turn it with R to aim it (`PackBlock.needsTurn`). Any id of the row counts. */
export function needsTurn(id: number): boolean {
	return NEEDS_TURN.has(itemNameOf(id));
}
