// The whole-world map's terrain (docs/map.md): every chunk generated from the seed, exactly as the
// game would, reduced to its column summary. DOM-free: it runs in map.worker.ts.
import { Chunk } from '../engine/world/chunk';
import type { WorldHeight } from '../engine/world/coords';
import { WORLD_CHUNKS_X, WORLD_CHUNKS_Z } from '../engine/world/coords';
import { generateChunk } from '../engine/world/generation';
import { buildColumns, type ColumnEntry } from './minimap-model';

/** One generated chunk's columns, as the worker posts it. */
export type GenColumns = { cx: number; cz: number; top: Uint16Array; floor: Uint16Array; topY: Uint16Array };

/** The worker's request: the world to draw, and the chunks in the order to draw them. */
export type MapGenRequest = { seed: number; genVersion: number; height: WorldHeight; order: Array<[number, number]> };

/** Generates chunk (cx, cz) of this world and returns its column summary. */
export function generatedColumns(seed: number, genVersion: number, height: WorldHeight, cx: number, cz: number): GenColumns {
	const chunk = new Chunk(cx, cz, height);
	generateChunk(chunk, seed, genVersion);
	const e: ColumnEntry = buildColumns(chunk);
	return { cx, cz, top: e.top, floor: e.floor, topY: e.topY };
}

/** Every chunk of the world, nearest to (px, pz) first: the map fills in from where the player is. */
export function drawOrder(px: number, pz: number): Array<[number, number]> {
	const out: Array<[number, number]> = [];
	for (let cx = 0; cx < WORLD_CHUNKS_X; cx++) for (let cz = 0; cz < WORLD_CHUNKS_Z; cz++) out.push([cx, cz]);
	const d = ([cx, cz]: [number, number]) => Math.hypot(cx * 16 + 8 - px, cz * 16 + 8 - pz);
	return out.sort((a, b) => d(a) - d(b));
}
