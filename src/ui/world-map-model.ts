// The full-screen world map (docs/map.md): the explored-terrain image and the pan/zoom maths. No DOM.
import { AIR } from '../data/blocks.data';
import type { Chunk } from '../engine/world/chunk';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z, WORLD_CHUNKS_X, WORLD_CHUNKS_Z } from '../engine/world/coords';
import { ColumnCache, LIQUID_ALPHA, kingdomLabel, type ColumnEntry, type MapWorld } from './minimap-model';
import { splitSeam, type GeoBox } from '../net/geotag-box';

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
 * The world map, one pixel per column. Two sources: the whole world generated from the seed (the
 * map worker, `paintGenerated`), and the chunks this session has loaded (`update`), which win: they
 * carry the edits. A loaded chunk is painted when first seen and again whenever its `rev` changes; an
 * unloaded chunk keeps its last picture. Columns from neither are fog.
 */
export class WorldMapImage {
	readonly rgba = new Uint8ClampedArray(MAP_W * MAP_H * 4);
	/** Height per column, for the shading; −1 = not drawn yet (fog). */
	private readonly heights = new Int16Array(MAP_W * MAP_H).fill(-1);
	/** Unshaded colour per column (RGB), so a neighbour arriving later can re-shade the edge. */
	private readonly base = new Uint8ClampedArray(MAP_W * MAP_H * 3);
	/** 1 = never shaded (water, lava, empty). */
	private readonly flat = new Uint8Array(MAP_W * MAP_H);
	private readonly painted: ({ chunk: Chunk; rev: number } | undefined)[] = new Array(WORLD_CHUNKS_X * WORLD_CHUNKS_Z);
	private readonly generated = new Uint8Array(WORLD_CHUNKS_X * WORLD_CHUNKS_Z);
	/** Chunks drawn from the generator so far (the "Drawing the world…" progress). */
	generatedCount = 0;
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

	/** Whether chunk (cx, cz) has been painted from a loaded chunk. */
	explored(cx: number, cz: number): boolean {
		return this.painted[cx * WORLD_CHUNKS_Z + cz] !== undefined;
	}

	/** Whether chunk (cx, cz) shows terrain at all (loaded or generated), not fog. */
	drawn(cx: number, cz: number): boolean {
		return this.explored(cx, cz) || this.generated[cx * WORLD_CHUNKS_Z + cz] === 1;
	}

	/** A chunk from the map worker. Never over a loaded chunk's picture: that one has the edits. */
	paintGenerated(cx: number, cz: number, e: Pick<ColumnEntry, 'top' | 'floor' | 'topY'>): void {
		const i = cx * WORLD_CHUNKS_Z + cz;
		if (this.generated[i] === 1) return;
		this.generated[i] = 1;
		this.generatedCount++;
		if (this.painted[i] !== undefined) return;
		this.paintColumns(cx, cz, e);
		this.version++;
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
		this.paintColumns(c.cx, c.cz, e);
	}

	private paintColumns(cx: number, cz: number, e: Pick<ColumnEntry, 'top' | 'floor' | 'topY'>): void {
		const t = this.table;
		const x0 = cx * CHUNK_SIZE_X;
		const z0 = cz * CHUNK_SIZE_Z;
		for (let lz = 0; lz < CHUNK_SIZE_Z; lz++) {
			for (let lx = 0; lx < CHUNK_SIZE_X; lx++) {
				const col = lz * CHUNK_SIZE_X + lx;
				const i = (z0 + lz) * MAP_W + x0 + lx;
				const top = e.top[col];
				const floor = e.floor[col];
				const o = i * 3;
				if (top === AIR) {
					// An empty column (nothing down to the bottom): fog, never shaded.
					const f = unexploredAt(x0 + lx, z0 + lz);
					this.base[o] = f[0]; this.base[o + 1] = f[1]; this.base[o + 2] = f[2];
					this.heights[i] = 0;
					this.flat[i] = 1;
				} else if (floor !== AIR) {
					// Water and lava over their floor, kept flat so lakes read as lakes.
					const a = top * 3, fl = floor * 3;
					this.base[o] = LIQUID_ALPHA * t[a] + (1 - LIQUID_ALPHA) * t[fl];
					this.base[o + 1] = LIQUID_ALPHA * t[a + 1] + (1 - LIQUID_ALPHA) * t[fl + 1];
					this.base[o + 2] = LIQUID_ALPHA * t[a + 2] + (1 - LIQUID_ALPHA) * t[fl + 2];
					this.heights[i] = e.topY[col];
					this.flat[i] = 1;
				} else {
					const a = top * 3;
					this.base[o] = t[a]; this.base[o + 1] = t[a + 1]; this.base[o + 2] = t[a + 2];
					this.heights[i] = e.topY[col];
					this.flat[i] = 0;
				}
			}
		}
		// This chunk, plus the first column and row of its east and south neighbours: their shading
		// reads this chunk's heights, and the chunks may arrive in any order.
		this.shadeRect(x0, z0, Math.min(MAP_W, x0 + CHUNK_SIZE_X + 1), Math.min(MAP_H, z0 + CHUNK_SIZE_Z + 1));
	}

	private shadeRect(x0: number, z0: number, x1: number, z1: number): void {
		for (let z = z0; z < z1; z++) {
			for (let x = x0; x < x1; x++) {
				const i = z * MAP_W + x;
				const h = this.heights[i];
				if (h < 0) continue; // fog: left as it is
				const nw = x > 0 && z > 0 ? this.heights[(z - 1) * MAP_W + x - 1] : -1;
				const k = this.flat[i] === 1 || nw < 0 ? 1 : shade(h - nw);
				const o = i * 3, p = i * 4;
				this.rgba[p] = this.base[o] * k;
				this.rgba[p + 1] = this.base[o + 1] * k;
				this.rgba[p + 2] = this.base[o + 2] * k;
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

/** The view a map opens with: centred on the player, far enough out to see most of the world. */
export function openingView(px: number, pz: number, w: number, h: number): MapView {
	return clampView({ cx: px, cz: pz, scale: 2 }, w, h);
}

// ── geotags ──

/** A tag never draws smaller than this, in screen px. */
export const MIN_TAG_PX_MAP = 4;
/** A footprint bigger than this on screen (either side) is an outline plus a faint fill. */
export const LARGE_TAG_PX = 48;
/** Labels appear once the scale (px per block) reaches this, the same zoom where chunk lines appear. */
export const TAG_LABEL_SCALE = 6;

/** A footprint in blocks, half-open: x in [x0, x1), z in [z0, z1). */
export type MapRect = { x0: number; x1: number; z0: number; z1: number };
export type ScreenRect = { x: number; y: number; w: number; h: number };
export type TagScreen = { rects: ScreenRect[]; large: boolean; anchor: { x: number; y: number } };

/**
 * The box seen from above. The map is one non-repeating image, so a seam box is two rectangles
 * (`splitSeam`: [x0, 512) and [0, x1 + 1)); drawing it at x +/- 512 would land in the dark margin.
 */
export function tagFootprints(box: GeoBox): MapRect[] {
	return splitSeam(box).map(([from, to]) => ({ x0: from, x1: to, z0: box[2], z1: box[5] + 1 }));
}

/**
 * A cheap test (a few multiplications, no objects created): false means no part of the box can be on the w x h screen (it may say true
 * for a box that then turns out to be off screen, never the reverse). `tagOnScreen` runs it first, so with the M
 * map open and thousands of tags in the world, a tag that is off screen costs a few multiplications and no
 * objects (no seam ranges, no screen rectangles). The padding covers the growth to MIN_TAG_PX_MAP.
 */
export function tagMayShow(v: MapView, w: number, h: number, box: GeoBox): boolean {
	const s = v.scale;
	const ox = w / 2 - v.cx * s;
	const oz = h / 2 - v.cz * s;
	const pad = MIN_TAG_PX_MAP;
	if (oz + (box[5] + 1) * s + pad <= 0 || oz + box[2] * s - pad >= h) return false;
	if (box[0] <= box[3]) return ox + (box[3] + 1) * s + pad > 0 && ox + box[0] * s - pad < w;
	// A seam box is [x0, 512) and [0, x1 + 1): it may show if either half may.
	return (ox + 512 * s + pad > 0 && ox + box[0] * s - pad < w) || (ox + (box[3] + 1) * s + pad > 0 && ox - pad < w);
}

/**
 * The footprint's screen rectangles (each half of a seam box on its own, culled against the w x h
 * screen), whether it is large on screen, and where its label hangs (the top centre of the widest
 * rectangle). Null when nothing is on screen.
 */
export function tagOnScreen(v: MapView, w: number, h: number, box: GeoBox): TagScreen | null {
	if (!tagMayShow(v, w, h, box)) return null;
	const rects: ScreenRect[] = [];
	let large = false;
	let widest = -1;
	let anchor = { x: 0, y: 0 };
	for (const f of tagFootprints(box)) {
		const p = worldToScreen(v, w, h, f.x0, f.z0);
		let rw = (f.x1 - f.x0) * v.scale;
		let rh = (f.z1 - f.z0) * v.scale;
		let x = p.x;
		let y = p.y;
		if (rw > LARGE_TAG_PX || rh > LARGE_TAG_PX) large = true;
		if (rw < MIN_TAG_PX_MAP) {
			x -= (MIN_TAG_PX_MAP - rw) / 2;
			rw = MIN_TAG_PX_MAP;
		}
		if (rh < MIN_TAG_PX_MAP) {
			y -= (MIN_TAG_PX_MAP - rh) / 2;
			rh = MIN_TAG_PX_MAP;
		}
		if (x >= w || x + rw <= 0 || y >= h || y + rh <= 0) continue;
		rects.push({ x, y, w: rw, h: rh });
		if (rw > widest) {
			widest = rw;
			anchor = { x: x + rw / 2, y };
		}
	}
	return rects.length > 0 ? { rects, large, anchor } : null;
}

/** A label only when zoomed in and the tag has one. */
export function showTagLabel(scale: number, label: string): boolean {
	return scale >= TAG_LABEL_SCALE && label.length > 0;
}

// ── kingdoms ──

/** A kingdom label's box: this much padding either side of the text, and this tall (12 px text). */
export const KINGDOM_LABEL_PAD = 4;
export const KINGDOM_LABEL_H = 16;

export type KingdomScreen = { rects: ScreenRect[]; anchor: { x: number; y: number } };
export type KingdomLabel = { text: string; x: number; y: number; rect: ScreenRect };

/**
 * A kingdom's footprint on screen (each half of a seam box on its own, as `tagOnScreen`), and its label anchor: the
 * centre of the wider half, so the name sits on the kingdom. Null when nothing is on screen.
 */
export function kingdomOnScreen(v: MapView, w: number, h: number, box: GeoBox): KingdomScreen | null {
	const s = tagOnScreen(v, w, h, box);
	if (!s) return null;
	let widest = s.rects[0];
	for (const r of s.rects) if (r.w > widest.w) widest = r;
	return { rects: s.rects, anchor: { x: widest.x + widest.w / 2, y: widest.y + widest.h / 2 } };
}

/**
 * Greedy label placement: each label is kept unless it overlaps one already kept (a skipped label blocks nothing).
 * Rectangles that only touch do not overlap. Returns one flag per rectangle, in order.
 */
export function placeLabels(rects: readonly ScreenRect[]): boolean[] {
	const kept: ScreenRect[] = [];
	return rects.map((r) => {
		for (const k of kept) {
			if (r.x < k.x + k.w && k.x < r.x + r.w && r.y < k.y + k.h && k.y < r.y + r.h) return false;
		}
		kept.push(r);
		return true;
	});
}

/**
 * The "Kingdom of {name}" labels to draw, at every zoom (kingdoms spec R7, unlike geotag labels), centred on each
 * kingdom on screen, minus any that would overlap one placed before it. `measure` is the text width in px at the
 * label font (the canvas's `measureText`).
 */
export function kingdomLabels(
	v: MapView,
	w: number,
	h: number,
	kingdoms: readonly { name: string; box: GeoBox }[],
	measure: (text: string) => number,
): KingdomLabel[] {
	const all: KingdomLabel[] = [];
	for (const k of kingdoms) {
		const s = kingdomOnScreen(v, w, h, k.box);
		if (!s) continue;
		const { x, y } = s.anchor;
		if (x < 0 || x > w || y < 0 || y > h) continue;
		const text = kingdomLabel(k.name);
		const tw = measure(text);
		all.push({
			text,
			x,
			y,
			rect: { x: x - tw / 2 - KINGDOM_LABEL_PAD, y: y - KINGDOM_LABEL_H / 2, w: tw + 2 * KINGDOM_LABEL_PAD, h: KINGDOM_LABEL_H },
		});
	}
	const shown = placeLabels(all.map((l) => l.rect));
	return all.filter((_, i) => shown[i]);
}
