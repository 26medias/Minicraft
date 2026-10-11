import { AIR, BLOCK_BY_NAME, DEFAULT_HOTBAR, type BlockDef, type BlockId } from '../data/blocks.data';
import type { Recipe } from '../data/recipes.data';
import type { PackDef } from '../mods/types';

/** The ids `[lo, hi]` (both included) of a pack the world lists. */
export type IdRange = readonly [lo: number, hi: number];

/**
 * Spec §5 `catalogMax`: the server rejects ops with ids above its catalog, so for
 * this session those blocks are hidden. The rows keep their index (BLOCKS[id]
 * stays aligned) and are marked retired, which the Blocks tab and
 * resolveHotbar already skip.
 *
 * Spec C section 8: `catalogMax` stays 1009 on the wire, but the packs a world lists add their own id ranges. An id is legal when it is at
 * most `catalogMax` or lies in a range of `ranges`. Without ranges nothing changes. The ids in the gap between the core and a pack stay illegal.
 */
const legal = (id: number, catalogMax: number, ranges: readonly IdRange[] | undefined): boolean => {
	if (id <= catalogMax) return true;
	if (ranges !== undefined) for (const r of ranges) if (id >= r[0] && id <= r[1]) return true;
	return false;
};

/** The id range of each compiled pack that the world lists; [] for an old server (`mods` undefined) or a name this build does not know. */
export function listedPackRanges(mods: readonly string[] | undefined, packs: readonly PackDef[]): IdRange[] {
	if (mods === undefined) return [];
	return packs.filter((p) => mods.includes(p.name)).map((p): IdRange => [p.idRange[0], p.idRange[1]]);
}

export function catalogBlocks(blocks: BlockDef[], catalogMax: number, ranges?: readonly IdRange[]): BlockDef[] {
	if (blocks.length - 1 <= catalogMax) return blocks;
	return blocks.map((b, i) => (b && !legal(i, catalogMax, ranges) ? { ...b, retired: true } : b));
}

/** A hotbar id that is not legal becomes that slot's default (or empty when the default is not legal either). */
export function catalogHotbar(saved: BlockId[] | undefined, catalogMax: number, ranges?: readonly IdRange[]): BlockId[] | undefined {
	if (!saved) return saved;
	return saved.map((id, i) => {
		if (legal(id, catalogMax, ranges)) return id;
		const d = DEFAULT_HOTBAR[i];
		return d !== undefined && legal(d, catalogMax, ranges) ? d : AIR;
	});
}

/** A recipe that makes a block that is not legal is not offered: the server would reject placing it (4003). */
export function catalogRecipes(recipes: readonly Recipe[], catalogMax: number, ranges?: readonly IdRange[]): readonly Recipe[] {
	return recipes.filter((r) => r.output.kind !== 'block' || legal(BLOCK_BY_NAME[r.output.name]?.id ?? Infinity, catalogMax, ranges));
}
