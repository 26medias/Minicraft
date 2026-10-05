import type { WorldSave } from './adapter';
import { WORLD_CHUNKS_X, WORLD_CHUNKS_Z, blocksPerChunk, wrapX } from '../engine/world/coords';

/**
 * Planet spec §A7: every chunk of a snapshot is in the world and the right length, or the whole save is refused
 * (a stray cx = 32 written to localStorage makes applySave refuse the world on the next load). null = ok.
 */
export function checkSnapshot(save: WorldSave, _wraps: boolean): string | null {
	const len = blocksPerChunk(save.height);
	for (const c of save.chunks) {
		if (!Number.isInteger(c.cx) || !Number.isInteger(c.cz) || c.cx < 0 || c.cx >= WORLD_CHUNKS_X || c.cz < 0 || c.cz >= WORLD_CHUNKS_Z) {
			return `chunk ${String(c.cx)},${String(c.cz)} is outside the world`;
		}
		if (c.blocks.length !== len) return `chunk ${c.cx},${c.cz} has length ${c.blocks.length}, needs ${len}`;
	}
	return null;
}

/** Wrap worlds: the saved player x is canonical (normalised, never a reason to refuse). */
export function canonicalPlayer(save: WorldSave, wraps: boolean): WorldSave {
	if (!wraps || !save.player || !Number.isFinite(save.player.x)) return save;
	const x = wrapX(save.player.x);
	return x === save.player.x ? save : { ...save, player: { ...save.player, x } };
}
