// The full-screen world map (docs/map.md): the explored-terrain image and the pan/zoom maths. No DOM.
import { AIR } from '../data/blocks.data';
import type { Chunk } from '../engine/world/chunk';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z, WORLD_CHUNKS_X, WORLD_CHUNKS_Z } from '../engine/world/coords';
import { ColumnCache, LIQUID_ALPHA, type MapWorld } from './minimap-model';

/** The world is finite: the map image is one pixel per column. */
export const MAP_W = CHUNK_SIZE_X * WORLD_CHUNKS_X;
export const MAP_H = CHUNK_SIZE_Z * WORLD_CHUNKS_Z;
/** Never-seen ground: a slate fog with a faint diagonal hatch, so it reads apart from off-world. */
export const UNEXPLORED: readonly [number, number, number] = [46, 52, 62];
export const UNEXPLORED_HATCH: readonly [number, number, number] = [56, 63, 75];

/** The fog colour of never-seen column (x, z): every 6th diagonal is a lighter hatch line. */
export function unexploredAt(x: number, z: number): readonly [number, number, number] {
	return (x + z) % 6 === 0 ? UNEXPLORED_HATCH : UNEXPLORED;
}

/**
 * Hill shading: a column higher than its north-west neighbour is lit, a lower one shaded, like the
 * sun in the north-west of a paper map. Per block of height difference, capped.
 */
export function shade(dy: number): number {
	return 1 + Math.max(-0.35, Math.min(0.35, dy * 0.06));
}

/**
 * Everything the player has seen this session, one pixel per column. A chunk is painted when it is
 * first loaded and again whenever its `rev` changes; an unloaded chunk keeps its last picture.
 */
export class WorldMapImage {
	readonly rgba = new Uint8ClampedArray(MAP_W * MAP_H * 4);
	/** Height per column, for the shading; −1 = not seen. */
	private readonly heights = new Int16Array(MAP_W * MAP_H).fill(-1);
	private readonly painted: ({ chunk: Chunk; rev: number } | undefined)[] = new Array(WORLD_CHUNKS_X * WORLD_CHUNKS_Z);
	private readonly cache = new ColumnCache();
	/** Bumped on every paint: the canvas re-uploads when it changes. */
	version = 0;

	constructor(private readonly table: Uint8Array) {
		for (let z = 0; z < MAP_H; z++) {
			for (let x = 0; x < MAP_W; x++) {
				const o = (z * MAP_W + x) * 4;
				const c = unexploredAt(x, z);
				this.rgba[o] = c[0];
				this.rgba[o + 1] = c[1];
				this.rgba[o + 2] = c[2];
				this.rgba[o + 3] = 255;
			}
		}
	}

	/** Whether chunk (cx, cz) has ever been painted. */
	explored(cx: number, cz: number): boolean {
		return this.painted[cx * WORLD_CHUNKS_Z + cz] !== undefined;
	}

	/** Paints up to `budget` loaded chunks that are new or changed, nearest to (px, pz) first. Returns the count. */
	update(world: MapWorld, px: number, pz: number, budget: number): number {
		const todo: Chunk[] = [];
		for (let cx = 0; cx < WORLD_CHUNKS_X; cx++) {
			for (let cz = 0; cz < WORLD_CHUNKS_Z; cz++) {
				const c = world.getChunk(cx, cz);
				if (!c) continue;
				const p = this.painted[cx * WORLD_CHUNKS_Z + cz];
				if (!p || p.chunk !== c || p.rev !== c.rev) todo.push(c);
			}
		}
		if (todo.length === 0) return 0;
		const pcx = px / CHUNK_SIZE_X - 0.5;
		const pcz = pz / CHUNK_SIZE_Z - 0.5;
		todo.sort((a, b) => Math.hypot(a.cx - pcx, a.cz - pcz) - Math.hypot(b.cx - pcx, b.cz - pcz));
		const batch = todo.slice(0, budget);
		this.cache.prepare(batch, batch.length);
		for (const c of batch) this.paint(c);
		this.version++;
		return batch.length;
	}

	private paint(c: Chunk): void {
		const e = this.cache.lookup(c);
		if (!e) return;
		this.painted[c.cx * WORLD_CHUNKS_Z + c.cz] = { chunk: c, rev: e.rev };
		const t = this.table;
		const x0 = c.cx * CHUNK_SIZE_X;
		const z0 = c.cz * CHUNK_SIZE_Z;
		// Heights first, so the shading below sees this chunk's own north-west neighbours.
		for (let lz = 0; lz < CHUNK_SIZE_Z; lz++) {
			for (let lx = 0; lx < CHUNK_SIZE_X; lx++) {
				const col = lz * CHUNK_SIZE_X + lx;
				this.heights[(z0 + lz) * MAP_W + x0 + lx] = e.top[col] === AIR ? 0 : e.topY[col];
			}
		}
		for (let lz = 0; lz < CHUNK_SIZE_Z; lz++) {
			for (let lx = 0; lx < CHUNK_SIZE_X; lx++) {
				const col = lz * CHUNK_SIZE_X + lx;
				const wx = x0 + lx;
				const wz = z0 + lz;
				const o = (wz * MAP_W + wx) * 4;
				const top = e.top[col];
				const floor = e.floor[col];
				let r: number, g: number, b: number;
				if (top === AIR) {
					// An empty column (nothing at all, down to the bottom): drawn like fog.
					[r, g, b] = unexploredAt(wx, wz);
				} else if (floor !== AIR) {
					// Water stays flat: no shading, so lakes read as lakes.
					const a = top * 3, f = floor * 3;
					r = LIQUID_ALPHA * t[a] + (1 - LIQUID_ALPHA) * t[f];
					g = LIQUID_ALPHA * t[a + 1] + (1 - LIQUID_ALPHA) * t[f + 1];
					b = LIQUID_ALPHA * t[a + 2] + (1 - LIQUID_ALPHA) * t[f + 2];
				} else {
					const a = top * 3;
					const h = this.heights[wz * MAP_W + wx];
					const nw = wx > 0 && wz > 0 ? this.heights[(wz - 1) * MAP_W + wx - 1] : -1;
					const k = nw < 0 ? 1 : shade(h - nw);
					r = t[a] * k; g = t[a + 1] * k; b = t[a + 2] * k;
				}
				this.rgba[o] = r;
				this.rgba[o + 1] = g;
				this.rgba[o + 2] = b;
			}
		}
	}
}

/** What part of the world the map shows: its centre in blocks, and screen pixels per block. */
export type MapView = { cx: number; cz: number; scale: number };

export const MAX_SCALE = 16;

/** The smallest zoom: the whole world fits the screen, with a margin. */
export function minScale(w: number, h: number): number {
	return Math.min(w / MAP_W, h / MAP_H) * 0.9;
}

/** World (x, z) → screen (x, y) on a w × h screen. North (−z) is up. */
export function worldToScreen(v: MapView, w: number, h: number, x: number, z: number): { x: number; y: number } {
	return { x: w / 2 + (x - v.cx) * v.scale, y: h / 2 + (z - v.cz) * v.scale };
}

export function screenToWorld(v: MapView, w: number, h: number, sx: number, sy: number): { x: number; z: number } {
	return { x: v.cx + (sx - w / 2) / v.scale, z: v.cz + (sy - h / 2) / v.scale };
}

/** Keeps the zoom in range and the centre inside the world, so the map can never be lost off screen. */
export function clampView(v: MapView, w: number, h: number): MapView {
	const scale = Math.max(minScale(w, h), Math.min(MAX_SCALE, v.scale));
	return { cx: Math.max(0, Math.min(MAP_W, v.cx)), cz: Math.max(0, Math.min(MAP_H, v.cz)), scale };
}

/** Zooms by `factor`, keeping the world point under screen (sx, sy) where it is. */
export function zoomAt(v: MapView, w: number, h: number, factor: number, sx: number, sy: number): MapView {
	const anchor = screenToWorld(v, w, h, sx, sy);
	const scale = Math.max(minScale(w, h), Math.min(MAX_SCALE, v.scale * factor));
	// The anchor stays under the cursor: cx = anchor.x − (sx − w/2) / scale.
	return clampView({ cx: anchor.x - (sx - w / 2) / scale, cz: anchor.z - (sy - h / 2) / scale, scale }, w, h);
}

/** Drags the map by (dx, dy) screen pixels: the ground follows the mouse. */
export function panBy(v: MapView, w: number, h: number, dx: number, dy: number): MapView {
	return clampView({ cx: v.cx - dx / v.scale, cz: v.cz - dy / v.scale, scale: v.scale }, w, h);
}

/**
 * The screen angle of a player's facing for a north-up map, in radians clockwise from up. The
 * camera looks along (−sin yaw, −cos yaw) in (x, z) (camera.ts), and +z is down on the map.
 */
export function headingOnMap(yaw: number): number {
	return -yaw;
}

/** The view a map opens with: centred on the player, close enough to see the neighbourhood. */
export function openingView(px: number, pz: number, w: number, h: number): MapView {
	return clampView({ cx: px, cz: pz, scale: 4 }, w, h);
}
