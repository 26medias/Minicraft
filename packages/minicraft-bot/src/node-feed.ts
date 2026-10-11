/**
 * The node feed (spec C section 7.1, C20): it is the host's `WorldBinding`. It turns what happens to the world into the items of the
 * `EditQueue`, and it OWNS the tracked table.
 *
 * - Edits of other authors (`session.on('edit')`, which `ModClient` fires for a server `edit` frame that changed a cell) get their kind from
 *   `inferKind(oldId, newId)`: a frame carries no kind. Edits of the host itself (author `ownAuthor`, 0) are tagged `mod`, and so are the
 *   labelled writes `NodePort` makes inside `withKind('mod')`; the rules skip them (the ammo swap of a defence must not read as a player's `replace`).
 * - Why not `createTrackedIndex`: with a bare chunk built from the overlay, `overlay.applyTo` writes `blocks` without marking the chunk
 *   modified, and the index scans only modified chunks. It would see 0 defences. So the feed keeps its own table, from the overlay (the
 *   snapshot and every later sequenced cell) and from every edit, for every cell of the world. The table does not depend on the windows.
 * - The snapshot builds the table and queues nothing.
 * - An op outside every window queues no edit, unless its old or new id is a tracked row: the table still changes, and the tracked add or
 *   remove is queued. So a bot that builds far away cannot overflow the queue. An op in a chunk that is not built has no old id (unknown):
 *   no rule has read that cell, so it is dropped unless it adds a tracked row.
 * - Zero cost until `attach`: no listener, no table.
 */
import type { ModSession } from './mod-client';
import type { ChunkWindows } from './chunk-window';
import type { WorldBinding } from '../../../src/mods/host-core';
import type { EditQueue } from '../../../src/mods/edit-queue';
import { inferKind } from '../../../src/mods/infer-kind';
import { BLOCKS, BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z, WORLD_CHUNKS_Z } from '../../../src/engine/world/coords';
import type { Cell, EditKind } from '../../../src/mods/types';

const ID_SPACE = 65536;
/** One number per cell: x and z are below 512 and y below 256 in every world. */
const cellKey = (x: number, y: number, z: number): number => (y * 512 + z) * 512 + x;

export function createNodeFeed(session: ModSession, windows: ChunkWindows, opts: { ownAuthor: number /* 0 */ }): { binding: WorldBinding; dispose(): void } {
	const world = session.world;
	let queue: EditQueue | null = null;
	let names: string[] = [];
	/** id -> row number + 1 (0: not tracked). */
	let rowOf = new Uint8Array(0);
	const table = new Map<number, { cell: Readonly<Cell & { id: number }>; row: number }>();
	let offs: Array<() => void> = [];

	const rowAt = (id: number): number => (rowOf[id] ?? 0) - 1;

	const push = (row: number, x: number, y: number, z: number, id: number, added: boolean): void => {
		if (queue === null) return;
		if (queue.full) queue.noteDropped();
		else queue.push({ kind: 'tracked', row: names[row], x, y, z, id, added });
	};

	/** One change of one cell, from any author. `oldId` null: the chunk is not built (the old value is unknown). */
	const change = (x: number, y: number, z: number, oldId: number | null, newId: number, by: number, label?: EditKind): void => {
		if (queue === null) return;
		const key = cellKey(x, y, z);
		const held = table.get(key);
		const old = oldId ?? held?.cell.id ?? null;
		const was = held !== undefined ? held.row : old !== null ? rowAt(old) : -1;
		const now = rowAt(newId);
		if (!windows.covers(x, z) && was < 0 && now < 0) return;
		if (old === null && now < 0) return;
		const oldKnown = old ?? 0;
		const kind: EditKind = label ?? (by === opts.ownAuthor ? 'mod' : inferKind(oldKnown, newId));
		if (queue.full) queue.noteDropped();
		else queue.push({ x, y, z, oldId: oldKnown, newId, kind });
		if (was < 0 && now < 0) return;
		if (was === now) {                       // a variant change inside the row: same position, new id, no tracked event
			table.set(key, { cell: Object.freeze({ x, y, z, id: newId }), row: now });
			return;
		}
		if (was >= 0) {
			table.delete(key);
			push(was, x, y, z, oldKnown, false);
		}
		if (now >= 0) {
			table.set(key, { cell: Object.freeze({ x, y, z, id: newId }), row: now });
			push(now, x, y, z, newId, true);
		}
	};

	/** The table from the overlay: every cell the server has sequenced (the snapshot, and every edit since). Queues nothing. */
	const scan = (): void => {
		table.clear();
		const flat = world.overlay?.flatCells();
		if (flat === undefined || rowOf.length === 0) return;
		for (let k = 0; k + 2 < flat.length; k += 3) {
			const row = rowAt(flat[k + 2]);
			if (row < 0) continue;
			const ci = flat[k], i = flat[k + 1];
			const cx = Math.floor(ci / WORLD_CHUNKS_Z), cz = ci % WORLD_CHUNKS_Z;
			const y = i >> 8, lz = (i >> 4) & 15, lx = i & 15;
			const x = cx * CHUNK_SIZE_X + lx, z = cz * CHUNK_SIZE_Z + lz;
			table.set(cellKey(x, y, z), { cell: Object.freeze({ x, y, z, id: flat[k + 2] }), row });
		}
	};

	const binding: WorldBinding = {
		attach(q) {
			queue = q;
			offs = [
				session.on('edit', (e: { x: number; y: number; z: number; oldId: number | null; newId: number; by: number }) => change(e.x, e.y, e.z, e.oldId, e.newId, e.by)),
				// The host's own labelled writes. NodePort writes inside withKind('mod'), so the label is `mod`; a test may write with another label.
				world.addEditListener((x, y, z, oldId, newId, kind) => change(x, y, z, oldId, newId, opts.ownAuthor, kind)),
			];
		},
		detach() {
			for (const off of offs) off();
			offs = [];
			queue = null;
			names = [];
			rowOf = new Uint8Array(0);
			table.clear();
		},
		setRows(rows) {
			const known = rows.filter((n, i) => BLOCK_BY_NAME[n] !== undefined && rows.indexOf(n) === i);
			if (known.length === 0) {
				names = [];
				rowOf = new Uint8Array(0);
				table.clear();
				return;
			}
			names = known;
			rowOf = new Uint8Array(ID_SPACE);
			known.forEach((name, row) => { rowOf[BLOCK_BY_NAME[name].id] = row + 1; });
			for (const b of BLOCKS) if (b !== undefined && b.variantOf !== undefined) {
				const row = known.indexOf(b.variantOf);
				if (row >= 0) rowOf[b.id] = row + 1;
			}
			scan();
		},
		*tracked(rows) {
			const want = new Set(rows);
			for (const { cell, row } of table.values()) if (want.has(names[row])) yield cell;
		},
	};

	return { binding, dispose: () => binding.detach() };
}
