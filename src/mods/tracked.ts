/**
 * The tracked index (mod system spec §7.3): every block of the rows a pack asks the engine to follow
 * (`PackDef.trackedBlocks`, base names), kept up to date from the World edit funnel, so a mod reads `tracked()` instead of
 * scanning the world. It is a self-contained module; the host (S6) owns one per loaded world.
 *
 * API
 *   const idx = createTrackedIndex(world, queue, rows);
 *     rows   base block names (BLOCK_BY_NAME), e.g. the union of `trackedBlocks` of the packs that are ON in this world.
 *            A row is the base block and all its variants (`BlockDef.variantOf`). An unknown name is ignored.
 *     queue  the shared EditQueue (edit-queue.ts): an add or a remove is queued as { kind: 'tracked', row, x, y, z, id, added }
 *            and delivered at the next mod tick (dispatchQueue -> onTracked, without `row`).
 *   idx.tracked(rows?)  Iterable<{x, y, z, id}> of the current set (frozen cells, canonical x), optionally only some rows.
 *                       Not capped: the queue may overflow, the set never does ("rescan tracked()").
 *   idx.size, idx.active
 *   idx.setRows(rows)   change the rows (a pack was switched on or off). [] = inactive; otherwise rebuild() with the new rows.
 *   idx.rebuild()       drop the set and scan `world.modifiedChunks()` again. Emits no event: a mod reads tracked() at init.
 *                       Call it after `applySave` (applySave(world, save, () => idx.rebuild()) does) and when a pack is switched on.
 *   idx.dispose()       unregister the listener and clear.
 *
 * Costs nothing without a pack: with no rows (no pack on in this world) the index is `active === false`, registers NO World
 * listener, builds no table and scans nothing. The host calls createTrackedIndex only when a pack is on, or with [].
 *
 * Rules: keyed by ROW, so a variant change at a position (a rotate, a replace by another variant of the row) keeps the
 * position and queues nothing; a position that enters a row is `added`, one that leaves it (mined, blasted, replaced by
 * another row or by anything else) is `removed` with the id it had. Only labelled writes reach it (the funnel drops
 * writes with no kind: liquid flow, drains), and only modified chunks are scanned (generated terrain holds no defence;
 * in solo every modified chunk is pinned, so the set covers the whole world).
 */
import type { World } from '../engine/world/world';
import { BLOCKS, BLOCK_BY_NAME } from '../data/blocks.data';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z } from '../engine/world/coords';
import type { EditQueue } from './edit-queue';

export type TrackedCell = Readonly<{ x: number; y: number; z: number; id: number }>;

export interface TrackedIndex {
	readonly active: boolean;
	readonly size: number;
	tracked(rows?: readonly string[]): Iterable<TrackedCell>;
	setRows(rows: readonly string[]): void;
	rebuild(): void;
	dispose(): void;
}

const ID_SPACE = 65536;
/** One number per cell: x and z are below 512 and y below 256 in every world (coords.ts). */
const cellKey = (x: number, y: number, z: number): number => (y * 512 + z) * 512 + x;

export function createTrackedIndex(world: World, queue: EditQueue, rows: readonly string[] = []): TrackedIndex {
	let names: string[] = [];
	/** id -> row number + 1 (0: not tracked). Rebuilt by setRows. */
	let rowOf = new Uint8Array(0);
	const cells = new Map<number, { cell: TrackedCell; row: number }>();
	let off: (() => void) | null = null;

	const push = (row: number, x: number, y: number, z: number, id: number, added: boolean): void => {
		if (queue.full) queue.noteDropped();
		else queue.push({ kind: 'tracked', row: names[row], x, y, z, id, added });
	};

	const onEdit = (x: number, y: number, z: number, oldId: number, newId: number): void => {
		const was = rowOf[oldId] - 1, now = rowOf[newId] - 1; // -1: not tracked (an id past the table reads undefined -> NaN, falsy below)
		if (!(was >= 0) && !(now >= 0)) return;
		const key = cellKey(x, y, z);
		if (was === now) { // a variant change inside the row: same position, new id, no event
			cells.set(key, { cell: Object.freeze({ x, y, z, id: newId }), row: now });
			return;
		}
		if (was >= 0) {
			cells.delete(key);
			push(was, x, y, z, oldId, false);
		}
		if (now >= 0) {
			cells.set(key, { cell: Object.freeze({ x, y, z, id: newId }), row: now });
			push(now, x, y, z, newId, true);
		}
	};

	function scan(): void {
		cells.clear();
		for (const c of world.modifiedChunks()) {
			const blocks = c.blocks, baseX = c.cx * CHUNK_SIZE_X, baseZ = c.cz * CHUNK_SIZE_Z;
			for (let i = 0; i < blocks.length; i++) {
				const r = rowOf[blocks[i]];
				if (r === 0 || r === undefined) continue;
				const lx = i & 15, lz = (i >> 4) & 15, y = i >> 8;
				const x = baseX + lx, z = baseZ + lz;
				cells.set(cellKey(x, y, z), { cell: Object.freeze({ x, y, z, id: blocks[i] }), row: r - 1 });
			}
		}
	}

	function setRows(next: readonly string[]): void {
		const known = next.filter((n, i) => BLOCK_BY_NAME[n] !== undefined && next.indexOf(n) === i);
		cells.clear();
		if (known.length === 0) {
			names = [];
			rowOf = new Uint8Array(0);
			off?.();
			off = null;
			return;
		}
		names = known;
		rowOf = new Uint8Array(ID_SPACE);
		known.forEach((name, row) => {
			rowOf[BLOCK_BY_NAME[name].id] = row + 1;
		});
		for (const b of BLOCKS) if (b !== undefined && b.variantOf !== undefined) {
			const row = known.indexOf(b.variantOf);
			if (row >= 0) rowOf[b.id] = row + 1;
		}
		off ??= world.addEditListener(onEdit);
		scan();
	}

	setRows(rows);

	return {
		get active() { return off !== null; },
		get size() { return cells.size; },
		*tracked(only?: readonly string[]) {
			const want = only === undefined ? null : new Set(only);
			for (const { cell, row } of cells.values()) if (want === null || want.has(names[row])) yield cell;
		},
		setRows,
		rebuild() {
			if (off !== null) scan();
		},
		dispose() {
			setRows([]);
		},
	};
}
