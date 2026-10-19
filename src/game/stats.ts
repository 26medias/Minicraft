import { AIR, BLOCKS, isLiquid, type BlockId } from '../data/blocks.data';
import { earnCounted } from '../data/earn/rule';
import type { EarnStats } from '../persistence/adapter';

/**
 * The counters of the progress layer R2 (earn-every-block spec §4.4, plan 6). Pure: no DOM, no player, and every function returns a NEW
 * object, so main.ts can tell by reference that the stats changed. Keys this build does not know are kept (the API keeps them).
 */

/**
 * `made` holds names of the earn catalog only (`earnCounted`: 380 names), so it can never hold more than 380 and a crafted pack block (a siege
 * block) cannot use up a slot that an earn block needs. 380 names stay far under the 32 KiB field cap.
 */
export const MADE_MAX = 380;
/** A counter never passes this. */
const COUNT_MAX = 1e9;

export function emptyStats(): Required<Pick<EarnStats, 'mined' | 'placed' | 'crafted' | 'made'>> {
	return { mined: 0, placed: 0, crafted: 0, made: [] };
}

/** A saved counter as a safe integer: a missing, negative, float, NaN or non-number value reads as what it can be, never a crash. */
function counter(v: unknown): number {
	return typeof v === 'number' && Number.isFinite(v) ? Math.min(COUNT_MAX, Math.max(0, Math.floor(v))) : 0;
}

/** A copy that shares nothing with `s` the bumps change or a caller might: the `made` list is copied too. */
const copy = (s: EarnStats): EarnStats => (Array.isArray(s.made) ? { ...s, made: [...s.made] } : { ...s });
const isCount = (n: number): boolean => Number.isInteger(n) && n >= 1;

/**
 * Blocks his own actions removed (single mine, area mine, blasts). Counts an id that a block has and that is not air and not a liquid.
 * A pack variant id counts once (it is one item). Shift-replace and remote edits never reach this function.
 */
export function bumpMined(s: EarnStats, ids: readonly BlockId[]): EarnStats {
	let n = 0;
	for (const id of ids) {
		if (id === AIR || BLOCKS[id] === undefined || isLiquid(id)) continue;
		n++;
	}
	return n === 0 ? copy(s) : { ...copy(s), mined: Math.min(COUNT_MAX, counter(s.mined) + n) };
}

/** `n` blocks placed (a placing shape counts the cells it wrote). A bad `n` (0, negative, float, NaN) changes nothing. */
export function bumpPlaced(s: EarnStats, n: number): EarnStats {
	return isCount(n) ? { ...copy(s), placed: Math.min(COUNT_MAX, counter(s.placed) + n) } : copy(s);
}

/** `qty` crafts of a recipe that makes `count` blocks: crafted grows by `qty * count`, and `made` gains the name once (while it has room). */
export function bumpCrafted(s: EarnStats, blockName: string, qty: number, count: number): EarnStats {
	if (!isCount(qty) || !isCount(count)) return copy(s);
	const made = Array.isArray(s.made) ? [...s.made] : [];
	if (earnCounted(blockName) && made.length < MADE_MAX && !made.includes(blockName)) made.push(blockName);
	return { ...s, crafted: Math.min(COUNT_MAX, counter(s.crafted) + qty * count), made };
}
