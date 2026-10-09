/**
 * A `deny` (kingdoms spec §6.3): the server refused some of this client's ops, which happens only in a race (a
 * write sent before the client knew about a kingdom) or for a stale write. Pure: the caller supplies the world
 * reads, and applies the result through `GameLoop.restoreRemote` (the remote-apply path without the overlay write).
 */
import type { Op } from './protocol';

/**
 * Which denied cells to restore, and to what. A cell is left alone when this client wrote it again after the
 * denied batch (`sync.hasNewerWrite`, which counts an unsent write too): that write is the player's latest intent,
 * and its own echo or deny settles the cell. Every denied cell's pending entry for `deny.cid` is cleared, restored
 * or not, since no echo will come for it.
 *
 * The value is the server's truth: the overlay's when it has the cell, otherwise the generated one. Cells in
 * unloaded chunks are skipped: they rebuild correctly from the seed and the overlay when they load.
 *
 * @param overlayValue the overlay's op for the cell, or null when the overlay does not have it.
 * @param isLoaded whether the chunk holding world column (x, z) is loaded.
 * @param generated the seed's value for the cell. Only called for loaded chunks without an overlay value; the
 *   caller implements it with one scratch generateChunk per chunk per deny (never ensureChunk).
 */
export function planDenyRestore(
	deny: { cid: number; cells: Array<[number, number, number]> },
	sync: { hasNewerWrite(x: number, y: number, z: number, cid: number): boolean; clearPending(x: number, y: number, z: number, cid: number): void },
	overlayValue: (x: number, y: number, z: number) => Op | null,
	isLoaded: (x: number, z: number) => boolean,
	generated: (x: number, y: number, z: number) => Op,
): Op[] {
	const ops: Op[] = [];
	for (const [x, y, z] of deny.cells) {
		const newer = sync.hasNewerWrite(x, y, z, deny.cid);
		sync.clearPending(x, y, z, deny.cid);
		if (newer || !isLoaded(x, z)) continue;
		ops.push(overlayValue(x, y, z) ?? generated(x, y, z));
	}
	return ops;
}
