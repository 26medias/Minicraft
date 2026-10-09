/**
 * The mod event queue (mod system spec §7.3): block edits and tracked adds/removes wait here and are delivered at the start
 * of the next tick, so a mod cannot recurse into its own writes. Both hosts (browser and fake) use this one module, so their
 * cap and their `overflow` cannot drift.
 *
 *   const q = new EditQueue();                  // cap EDIT_QUEUE_MAX (4096)
 *   const off = feedFromWorld(world, q);        // the World funnel -> BlockEdits in q (register only when a pack is on)
 *   ...                                         // tracked.ts pushes { kind: 'tracked', ... } into the same q
 *   dispatchQueue(q.drain(), instance);         // at the tick start: onBlockEdit / onTracked
 *
 * The queue holds at most EDIT_QUEUE_MAX items. The first one past the cap and everything after it is dropped, and the
 * next `drain()` ends with exactly one `{ kind: 'overflow' }` ("the queue was cut; rescan tracked()"). A mod ignores its
 * own `mod` events (the host's rule, not the queue's).
 */
import type { World } from '../engine/world/world';
import type { BlockEdit } from './types';

export const EDIT_QUEUE_MAX = 4096;

/** A position of a tracked row entered (`added`) or left the set. `row` is the base block name; the host uses it to find the pack. */
export type TrackedItem = { kind: 'tracked'; row: string; x: number; y: number; z: number; id: number; added: boolean };
export type QueueItem = BlockEdit | TrackedItem;

export class EditQueue {
	private items: QueueItem[] = [];
	private cut = false;

	constructor(private readonly cap = EDIT_QUEUE_MAX) {}

	/** True once the queue holds `cap` items: callers check it first so a dropped event is never built. */
	get full(): boolean {
		return this.items.length >= this.cap;
	}

	get size(): number {
		return this.items.length;
	}

	push(item: QueueItem): void {
		if (this.items.length >= this.cap) this.cut = true;
		else this.items.push(item);
	}

	/** An item was dropped without being built (the queue was full): the next drain ends with an overflow. */
	noteDropped(): void {
		this.cut = true;
	}

	/** Everything queued, oldest first, then one overflow if anything was dropped. Empties the queue. */
	drain(): QueueItem[] {
		const out = this.items;
		if (this.cut) out.push({ kind: 'overflow' });
		this.items = [];
		this.cut = false;
		return out;
	}
}

/** Queue every labelled write of `world` as a BlockEdit. Returns the unsubscribe function. Past the cap no event object is built. */
export function feedFromWorld(world: World, queue: EditQueue): () => void {
	return world.addEditListener((x, y, z, oldId, newId, kind) => {
		if (queue.full) {
			queue.noteDropped();
			return;
		}
		queue.push({ x, y, z, oldId, newId, kind });
	});
}

type Hooks = {
	onBlockEdit?(e: BlockEdit): void;
	onTracked?(e: { x: number; y: number; z: number; id: number; added: boolean }): void;
};

/** Deliver drained items to a mod instance: edits and overflow to onBlockEdit, tracked items to onTracked (without `row`). */
export function dispatchQueue(items: readonly QueueItem[], target: Hooks): void {
	for (const e of items) {
		if (e.kind === 'tracked') target.onTracked?.({ x: e.x, y: e.y, z: e.z, id: e.id, added: e.added });
		else target.onBlockEdit?.(e);
	}
}
