import { GROUP_ORDER, type BlockDef, type BlockId } from '../data/blocks.data';
import type { Inventory } from '../data/crafting.data';
import { EARN_NEVER_GENERATED, earnCountedNames } from '../data/earn/rule';
import { inventoryRows } from './craft-model';

/**
 * What the Block Book shows (earn-every-block plan 6, Task 5). Pure: no DOM. `book-screen.ts` only draws this view.
 * The book lists the blocks he can FIND: the earn-counted blocks (380) minus the four ores that worldgen lists but never writes
 * (`EARN_NEVER_GENERATED`), so 100 percent is reachable. A block is `held` once its key is in the inventory, even at a count of 0.
 */
export const BOOK_TOTAL = 376;

export type BookEntry = { name: string; label: string; id: BlockId; held: boolean };
export type BookFamily = { group: string; entries: BookEntry[] };
export type BookView = { total: number; held: number; families: BookFamily[] };

/** The names the book lists. */
const BOOK_NAMES: ReadonlySet<string> = new Set(earnCountedNames().filter((n) => !EARN_NEVER_GENERATED.includes(n)));

/**
 * The families follow GROUP_ORDER; inside a family the order is the one of the Blocks tab (`inventoryRows`). A family with no entry is left out.
 * `blocks` is the catalog; a name that has no row in it is not listed.
 */
export function bookView(blocks: readonly BlockDef[], inv: Inventory): BookView {
	const families: BookFamily[] = [];
	let total = 0;
	let held = 0;
	for (const group of GROUP_ORDER) {
		const entries: BookEntry[] = [];
		for (const b of inventoryRows(blocks, group)) {
			if (!BOOK_NAMES.has(b.name)) continue;
			const isHeld = Object.prototype.hasOwnProperty.call(inv, b.name);
			entries.push({ name: b.name, label: b.label, id: b.id, held: isHeld });
			total++;
			if (isHeld) held++;
		}
		if (entries.length > 0) families.push({ group, entries });
	}
	return { total, held, families };
}
