import { AIR, BLOCKS, type BlockDef } from '../blocks.data';
import { isItemOnly } from '../../mods/variants';

/**
 * The earn rule (earn-every-block spec §2). CATALOG ONLY: it reads no recipe, research or quest, so `inventory.ts` may import it.
 * Ids below this are the core catalog; the same number starts the shipped packs (`SHIPPED_RANGE[0]` in src/mods/check.ts, kept equal by a test).
 * Do not name the dev test pack in this file: it reaches the production source map (see no-test-pack.test.ts).
 */
export const CORE_ID_LIMIT = 1100;
/** Never counted: water and lava are free, bedrock cannot be placed, and the treasure block keeps its own rule (docs/kingdoms.md). */
export const EARN_EXCLUDED: readonly string[] = Object.freeze(['air', 'water', 'lava', 'bedrock', 'treasure_block']);

/**
 * The rule over any list of rows: a core catalog block that is not a pack variant row, not retired, not item-only, and not excluded.
 * `itemOnly` is a parameter so a test can feed fake rows. Do NOT use "every row with retired === false": it would also count the pack rows.
 */
export function earnCountedFrom(blocks: readonly (BlockDef | undefined)[], itemOnly: (id: number) => boolean): string[] {
	return blocks
		.filter((b): b is BlockDef => !!b && b.id < CORE_ID_LIMIT && b.id !== AIR && !b.retired && b.variantOf === undefined && !itemOnly(b.id) && !EARN_EXCLUDED.includes(b.name))
		.map((b) => b.name);
}

/**
 * The four names worldgen lists but never writes (pinned in coverage.test.ts). A cost chip never leads with one of them:
 * a child who sees only `redstone_ore` on a card cannot find it in any world.
 */
export const EARN_NEVER_GENERATED: readonly string[] = Object.freeze(['redstone_ore', 'diamond_ore', 'deepslate_coal_ore', 'deepslate_emerald_ore']);

/** The names counted in an earn world, from the real catalog. */
export function earnCountedNames(): string[] {
	return earnCountedFrom(BLOCKS, isItemOnly);
}

const EARN_COUNTED: ReadonlySet<string> = new Set(earnCountedNames());

/** True when a block needs a count to be placed in an earn world (pack blocks follow the pack rules, not this one). */
export function earnCounted(name: string): boolean {
	return EARN_COUNTED.has(name);
}

/**
 * The four station blocks. A research card needs one in the bag but does not spend it (`craft()` in src/game/crafting.ts): learning is studying
 * at the table, not burning it. A block recipe that names a station still spends it. The checker (`earn-check.ts`) reads this list too.
 */
export const EARN_STATION_BLOCKS: readonly string[] = Object.freeze(['crafting_table', 'furnace', 'loom', 'smithing_table']);
