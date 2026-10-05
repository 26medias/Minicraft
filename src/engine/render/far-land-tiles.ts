// Far land (spec §C3), pure part: chunk-sized tiles built from the world map, and which tiles to draw.
import { MAP_SIZE, type WorldMapData } from '../world/world-map';
import { SEA_Y } from '../world/planet-view';

/** Ice shelf beyond the z walls (picture only): a few blocks above sea, starting right at the wall. */
export const ICE_Y = SEA_Y + 3;
const ICE_RGB = [222, 238, 250] as const;
/** Skirts hang this far below a tile's edge cells, so a real chunk beside a lower or higher tile never shows a slit. */
export const SKIRT = 48;
/** Tiles are drawn out to this horizontal distance (< 256: one image per column). */
export const DISC = 248;

export type TileGeometry = { positions: Float32Array; colors: Float32Array; indices: Uint32Array };

/** sRGB byte → linear, for the vertex colours (the renderer outputs sRGB like the atlas-mapped chunks). */
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
	const c = i / 255;
	return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

type Cell = { y: number; r: number; g: number; b: number };

/** Cell (i, j) at step s: the highest column of its s × s square and that column's colour; the ice shelf outside 0 ≤ tz < 32. */
function cell(m: WorldMapData, tx: number, tz: number, s: number, i: number, j: number): Cell {
	if (tz < 0 || tz >= 32) return { y: ICE_Y, r: ICE_RGB[0], g: ICE_RGB[1], b: ICE_RGB[2] };
	let best = -1, bo = 0;
	for (let dz = 0; dz < s; dz++) for (let dx = 0; dx < s; dx++) {
		const o = ((tz * 16 + j * s + dz) * MAP_SIZE + tx * 16 + i * s + dx) * 4;
		if (m.rgba[o + 3] > best) { best = m.rgba[o + 3]; bo = o; }
	}
	return { y: best, r: m.rgba[bo], g: m.rgba[bo + 1], b: m.rgba[bo + 2] };
}

/**
 * One chunk tile in tile-local x/z (0..16) and world y: a block-top quad per cell, a wall wherever the next cell is
 * lower, a SKIRT-deep skirt round the tile. All cells one height and colour (open sea, ice shelf): one quad + 4 skirts.
 * `tx` is canonical (0..31); `tz` may be outside 0..31 (the ice shelf).
 */
export function buildTile(m: WorldMapData, tx: number, tz: number, s: 2 | 4 | 8): TileGeometry {
	const n = 16 / s;
	const cells: Cell[] = [];
	for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) cells.push(cell(m, tx, tz, s, i, j));
	const c0 = cells[0];
	const flat = cells.every((c) => c.y === c0.y && c.r === c0.r && c.g === c0.g && c.b === c0.b);
	const g = flat ? 1 : n, size = flat ? 16 : s;
	const at = (i: number, j: number) => (flat ? c0 : cells[j * n + i]);
	const pos: number[] = [], col: number[] = [], idx: number[] = [];
	const quad = (a: number[], b: number[], c: number[], d: number[], k: Cell, shade: number) => {
		const v = pos.length / 3;
		pos.push(...a, ...b, ...c, ...d);
		for (let q = 0; q < 4; q++) col.push(LINEAR[k.r] * shade, LINEAR[k.g] * shade, LINEAR[k.b] * shade);
		idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
	};
	for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) {
		const c = at(i, j), x0 = i * size, x1 = x0 + size, z0 = j * size, z1 = z0 + size, top = c.y + 1;
		quad([x0, top, z0], [x0, top, z1], [x1, top, z1], [x1, top, z0], c, 1); // top, CCW from +y
		const w = i > 0 ? at(i - 1, j).y + 1 : top - SKIRT;
		if (w < top) quad([x0, top, z0], [x0, w, z0], [x0, w, z1], [x0, top, z1], c, 0.8);
		const e = i < g - 1 ? at(i + 1, j).y + 1 : top - SKIRT;
		if (e < top) quad([x1, top, z1], [x1, e, z1], [x1, e, z0], [x1, top, z0], c, 0.8);
		const nn = j > 0 ? at(i, j - 1).y + 1 : top - SKIRT;
		if (nn < top) quad([x1, top, z0], [x1, nn, z0], [x0, nn, z0], [x0, top, z0], c, 0.7);
		const ss = j < g - 1 ? at(i, j + 1).y + 1 : top - SKIRT;
		if (ss < top) quad([x0, top, z1], [x0, ss, z1], [x1, ss, z1], [x1, top, z1], c, 0.7);
	}
	return { positions: new Float32Array(pos), colors: new Float32Array(col), indices: new Uint32Array(idx) };
}

/** LOD step for a tile `dist` blocks (3-D) from the camera. */
export function lodFor(dist: number): 2 | 4 | 8 {
	return dist < 160 ? 2 : dist < 320 ? 4 : 8;
}

export type TilePick = { tx: number; tz: number; ox: number; step: 2 | 4 | 8 };

/**
 * The tiles to draw around a camera at render x `camX`: chunk columns −16..16 from the camera's (render) chunk, z rows
 * −16..47 (the ice shelf reaches 256 past each wall), centre within DISC, not under a mounted chunk. `ox` is the
 * tile's render-space west edge (the image within the disc; two images of a column are ≥ 512 apart, so at most one is).
 */
export function selectTiles(camX: number, camY: number, camZ: number, isMounted: (chunkIndex: number) => boolean): TilePick[] {
	const out: TilePick[] = [];
	const pcx = Math.floor(camX / 16);
	for (let tz = -16; tz < 48; tz++) for (let k = -16; k <= 16; k++) {
		const rcx = pcx + k;
		const ox = rcx * 16;
		const dist = Math.hypot(ox + 8 - camX, tz * 16 + 8 - camZ);
		if (dist > DISC) continue;
		const tx = ((rcx % 32) + 32) % 32;
		if (tz >= 0 && tz < 32 && isMounted(tx * 32 + tz)) continue;
		out.push({ tx, tz, ox, step: lodFor(Math.hypot(dist, camY - 130)) });
	}
	return out;
}
