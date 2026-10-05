// The world map (spec §C3): per column, the top block's colour and height, for the far land and the globe.
// Pure: no three, no DOM. The whole-world estimate is built in world-map.worker.ts; loaded chunks patch it.
import { isBeach, snowLine, SEA, BIOME, type Col } from './v3/columns';
import { V3 } from './v3/blocks';
import { AIR } from '../../data/blocks.data';
import type { Chunk } from './chunk';

export const MAP_SIZE = 512;
/** rgba: per column (row-major, z * 512 + x) the top block's sRGB colour and its y. rev: per chunk tile (cx * 32 + cz, as chunkIndex), bumped on change. */
export type WorldMapData = { rgba: Uint8Array; rev: Uint32Array };

export function emptyMap(): WorldMapData {
	return { rgba: new Uint8Array(MAP_SIZE * MAP_SIZE * 4), rev: new Uint32Array(32 * 32) };
}

/** The top block a column will have, from the 2-D column stack alone: the surface rules' precedence, trees as a leaf canopy. */
export function estimateTop(c: Col): { id: number; y: number } {
	// Sea ice as generate.ts places it: snowy sea, except where v4 cuts it at the seam (noIce).
	if (c.h < SEA) return { id: c.land === BIOME.snowy && !c.noIce ? V3.ice : V3.water, y: SEA };
	if (isBeach(c) || c.river > 0.6) return { id: c.land === BIOME.snowy || c.land === BIOME.taiga ? V3.gravel : V3.sand, y: c.h };
	if (c.land !== BIOME.snowy && c.h >= snowLine(c)) return { id: V3.snow_block, y: c.h };
	if (c.amp > 8) return { id: V3.stone, y: c.h };
	switch (c.land) {
		case BIOME.snowy: return { id: V3.snow_block, y: c.h };
		case BIOME.desert: return { id: V3.sand, y: c.h };
		case BIOME.badlands: return { id: c.h <= SEA + 8 ? V3.red_sand : V3.terracotta, y: c.h };
		case BIOME.forest: return { id: V3.oak_leaves, y: c.h + 5 };
		case BIOME.cherry: return { id: V3.cherry_leaves, y: c.h + 5 };
		case BIOME.taiga: return { id: V3.spruce_leaves, y: c.h + 6 };
		default: return { id: V3.grass_block, y: c.h };
	}
}

function put(m: WorldMapData, x: number, z: number, id: number, y: number, table: Uint8Array): void {
	const o = (z * MAP_SIZE + x) * 4;
	m.rgba[o] = table[id * 3];
	m.rgba[o + 1] = table[id * 3 + 1];
	m.rgba[o + 2] = table[id * 3 + 2];
	m.rgba[o + 3] = Math.max(0, Math.min(255, y));
}

/** The whole map from the column function (~1 µs a column; the worker runs it). `table`: buildColorTable's [r, g, b] per id. */
export function buildEstimate(seed: number, table: Uint8Array, col: (seed: number, wx: number, wz: number) => Col): WorldMapData {
	const m = emptyMap();
	for (let z = 0; z < MAP_SIZE; z++) for (let x = 0; x < MAP_SIZE; x++) {
		const t = estimateTop(col(seed, x, z));
		put(m, x, z, t.id, t.y, table);
	}
	return m;
}

/** Writes a chunk's 256 columns from its real blocks (what Noah built shows on the globe). True, and the tile's rev bumped, when a texel changed. */
export function patchChunk(m: WorldMapData, chunk: Chunk, table: Uint8Array): boolean {
	let changed = false;
	const bx = chunk.cx * 16, bz = chunk.cz * 16;
	for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
		let y = chunk.height - 1;
		while (y > 0 && chunk.get(lx, y, lz) === AIR) y--;
		const id = chunk.get(lx, y, lz);
		const o = ((bz + lz) * MAP_SIZE + bx + lx) * 4;
		const r = table[id * 3], g = table[id * 3 + 1], b = table[id * 3 + 2];
		if (m.rgba[o] !== r || m.rgba[o + 1] !== g || m.rgba[o + 2] !== b || m.rgba[o + 3] !== y) {
			m.rgba[o] = r;
			m.rgba[o + 1] = g;
			m.rgba[o + 2] = b;
			m.rgba[o + 3] = y;
			changed = true;
		}
	}
	if (changed) m.rev[chunk.cx * 32 + chunk.cz]++;
	return changed;
}

/**
 * Multiplayer: an edited cell from the server's overlay, for a chunk that is not generated yet. A block placed at or
 * above the column's current top raises it, so a friend's house shows from orbit; a removed block cannot lower an
 * estimate (that waits for the real chunk). True, and the tile's rev bumped, when the texel changed.
 */
export function raiseCell(m: WorldMapData, x: number, y: number, z: number, id: number, table: Uint8Array): boolean {
	if (id === AIR || x < 0 || x >= MAP_SIZE || z < 0 || z >= MAP_SIZE) return false;
	const o = (z * MAP_SIZE + x) * 4;
	if (y < m.rgba[o + 3]) return false;
	put(m, x, z, id, y, table);
	m.rev[(x >> 4) * 32 + (z >> 4)]++;
	return true;
}
