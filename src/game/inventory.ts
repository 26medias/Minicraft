import { AIR, BLOCKS, type BlockId } from '../data/blocks.data';
import { CRAFTED_ONLY, STARTING_COUNT, WORLDGEN_BLOCKS, packCountedNames, packCraftedOnly, type Inventory } from '../data/crafting.data';
import { earnCounted } from '../data/earn/rule';
import { RECIPES } from '../data/recipes.data';
import { ACTIVE_PACKS } from '../mods/registry';
import type { PackDef } from '../mods/types';
import { baseIdOf, itemNameOf } from '../mods/variants';

/**
 * Per-block counts (spec §2, §3). Pure: every function returns a new Inventory and never mutates
 * its argument. `start` is the count of a key that was never touched (STARTING_COUNT); it is a
 * parameter so tests can inject a non-zero start.
 */

/** The core counted set (spec §3): worldgen blocks, every recipe ingredient name, every recipe block output. */
const CORE_COUNTED: ReadonlySet<string> = new Set([
	...WORLDGEN_BLOCKS,
	...RECIPES.flatMap((r) => r.needs.flatMap((n) => n.anyOf)),
	...RECIPES.flatMap((r) => (r.output.kind === 'block' ? [r.output.name] : [])),
]);

/** The counted set with these packs' names added (mod system spec §5). Exported so a test can build it from a fixture pack. */
export const countedSet = (packs: readonly PackDef[]): ReadonlySet<string> => new Set([...CORE_COUNTED, ...packCountedNames(packs)]);
/** The crafted-only set with these packs' craftedOnly blocks added (mod system spec §5). */
export const craftedOnlySet = (packs: readonly PackDef[]): ReadonlySet<string> => new Set([...CRAFTED_ONLY, ...packCraftedOnly(packs)]);

/** Built from the COMPILED packs, not the world's switches: switching a pack off never turns its block into a free one. */
const COUNTED = countedSet(ACTIVE_PACKS);
const CRAFTED = craftedOnlySet(ACTIVE_PACKS);

/** The item an id is counted under (mod system spec §4): a pack variant is its row's base item. */
const nameOf = (id: BlockId): string | undefined => (BLOCKS[id] ? itemNameOf(id) : undefined);

/** Kingdoms spec §5: a player never holds more than one treasure block, whatever they mine. */
const MAX_COUNT: Readonly<Record<string, number>> = { treasure_block: 1 };

export function countOf(inv: Inventory, name: string, start: number = STARTING_COUNT): number {
	return inv[name] ?? start;
}

export function isCounted(name: string): boolean {
	return COUNTED.has(name);
}

/** Counted by the core alone (no pack): what the pack check measures a pack's recipe inputs against. */
export function isCoreCounted(name: string): boolean {
	return CORE_COUNTED.has(name);
}

export function isCraftedOnly(name: string): boolean {
	return CRAFTED.has(name);
}

/**
 * How a world counts blocks (earn-every-block spec §2): `false` = every counted block is free (an unlimited world), `true` = the old
 * must-mine rule (the 66 counted blocks), `'earn'` = the earn rule (the 380 core blocks). The parameter keeps its name `mustMine`.
 */
export type CountMode = boolean | 'earn';

/** Is this name counted in this mode? A pack-counted name counts in every must-mine mode; `'earn'` adds the core catalog (src/data/earn/rule.ts). */
export function isCountedIn(name: string, mode: CountMode): boolean {
	if (mode === false) return false;
	return isCounted(name) || (mode === 'earn' && earnCounted(name));
}

/** Name form of needsCount, for names that have no block id yet (big_tnt before Phase D) and for recipe checks. */
export function needsCountName(name: string, mustMine: CountMode): boolean {
	return isCraftedOnly(name) || isCountedIn(name, mustMine);
}

/** Spec §3: crafted-only anywhere, or a counted block in a must-mine world. */
export function needsCount(blockId: BlockId, mustMine: CountMode): boolean {
	const name = nameOf(blockId);
	return name !== undefined && needsCountName(name, mustMine);
}

/** A plain place and a shift-replace are refused exactly when this is false (spec §2). */
export function canPlace(inv: Inventory, blockId: BlockId, mustMine: CountMode, start: number = STARTING_COUNT): boolean {
	if (!needsCount(blockId, mustMine)) return true;
	return countOf(inv, nameOf(blockId)!, start) > 0;
}

/**
 * +1 per removed block (spec §2), whatever the block, capped by MAX_COUNT. `rose` lists each id (once, in first-seen
 * order) whose count went from 0 to more than 0 in this call: the auto-hotbar trigger. A variant is reported as its base id,
 * so the bar only ever holds the item (mod system spec §4).
 */
export function onRemoved(inv: Inventory, blockIds: BlockId[], start: number = STARTING_COUNT): { inv: Inventory; rose: BlockId[] } {
	const next: Inventory = { ...inv };
	const before = new Map<BlockId, number>(); // keyed by BASE id: eight facings are one item
	for (const id of blockIds) {
		const name = nameOf(id);
		if (name === undefined || id === AIR) continue;
		const c = countOf(next, name, start);
		const base = baseIdOf(id);
		if (!before.has(base)) before.set(base, c);
		next[name] = Math.min(c + 1, MAX_COUNT[name] ?? Infinity);
	}
	const rose: BlockId[] = [];
	for (const [id, c] of before) if (c === 0) rose.push(id);
	return { inv: next, rose };
}

/** −1, floor 0, only when placing needed a count. A free place returns the inventory unchanged (no key written). */
export function onPlaced(inv: Inventory, blockId: BlockId, mustMine: CountMode, start: number = STARTING_COUNT): Inventory {
	if (!needsCount(blockId, mustMine)) return inv;
	const name = nameOf(blockId)!;
	return { ...inv, [name]: Math.max(0, countOf(inv, name, start) - 1) };
}

/** Shift-replace: the placed block as onPlaced, the replaced block +1 always. */
export function onReplaced(inv: Inventory, placedId: BlockId, oldId: BlockId, mustMine: CountMode, start: number = STARTING_COUNT): Inventory {
	return onRemoved(onPlaced(inv, placedId, mustMine, start), [oldId], start).inv;
}
/**
 * Spec §3 auto-hotbar, must-mine worlds only. For each id in `rose` that is a counted block and is
 * not already on the bar, take the first slot other than `selected` that is (1) empty, else
 * (2) a counted block with no inventory key, else (3) a counted block at 0. Free blocks and slots
 * with a count are never replaced. Returns the new bar, or null when nothing moved.
 */
export function autoHotbar(
	hotbar: BlockId[],
	selected: number,
	inv: Inventory,
	rose: BlockId[],
	mustMine: CountMode,
	start: number = STARTING_COUNT,
): BlockId[] | null {
	if (!mustMine) return null;
	const bar = [...hotbar];
	let changed = false;
	const countedId = (id: BlockId) => id !== AIR && nameOf(id) !== undefined && isCountedIn(nameOf(id)!, mustMine);
	for (const risen of rose) {
		const id = baseIdOf(risen); // the bar holds items, never a variant (mod system spec §4)
		if (!countedId(id) || bar.includes(id)) continue;
		const pick = (ok: (slotId: BlockId) => boolean) => bar.findIndex((s, i) => i !== selected && ok(s));
		let slot = pick((s) => s === AIR);
		if (slot < 0) slot = pick((s) => countedId(s) && inv[nameOf(s)!] === undefined);
		if (slot < 0) slot = pick((s) => countedId(s) && countOf(inv, nameOf(s)!, start) === 0);
		if (slot < 0) continue;
		bar[slot] = id;
		changed = true;
	}
	return changed ? bar : null;
}

/** How many blocks of `blockId` a placing shape may spend: all of them for a free block, else the count held. */
export function placeAllowance(inv: Inventory, blockId: BlockId, mustMine: CountMode, start: number = STARTING_COUNT): number {
	return needsCount(blockId, mustMine) ? countOf(inv, nameOf(blockId)!, start) : Infinity;
}

/** onPlaced for `n` blocks at once (a placing shape): the count falls by `n`, never below 0. */
export function onPlacedMany(inv: Inventory, blockId: BlockId, mustMine: CountMode, n: number, start: number = STARTING_COUNT): Inventory {
	if (n <= 0 || !needsCount(blockId, mustMine)) return inv;
	const name = nameOf(blockId)!;
	return { ...inv, [name]: Math.max(0, countOf(inv, name, start) - n) };
}
