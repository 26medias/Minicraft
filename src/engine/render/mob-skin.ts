import * as THREE from 'three';
import type { MobBox } from '../../mods/types';
import { faceRects, FACE_ORDER, FACE_CORNERS, cornerPx, type Rect, type FaceName } from './skin-uv';

/**
 * Mob textures (siege spec §4, "Engine parts"). Pure packing plus one DataTexture builder. A mob model is a list
 * of integer boxes (units of 1/16 block); the engine lays the nets of all its boxes into ONE power-of-two RGBA
 * texture, so a mob costs one draw state per box and one texture upload per model.
 *
 * - Equal boxes share a rect: same size, same colour, same accent, same marks, same static flag.
 * - A box with no marks and no accent is flat: it uses ONE texel (every face maps to that texel's centre), and
 *   flat boxes of the same colour share it whatever their size. So a 24-block beam costs a texel, not a net.
 * - `accent` paints the top and bottom faces. `marks` paint a rect (face-local px, from the face's top-left) on
 *   the front face (-z), the back face (+z), the top face, or the two side faces (left and right). A mark is clipped to its face.
 * - The hurt texture is a whitened copy of the same layout (a white flash reads on every mob, the red one too, and not as
 *   blood). Static boxes never flash: their rects are copied unchanged, and a model of only static boxes has no hurt texture.
 */

/** The largest packed texture side. Over it the model is refused (a pack check keeps real models far below). */
export const MAX_MOB_TEXTURE = 2048;

export type PackedModel = {
	width: number;
	height: number;
	/** RGBA, rows top-down, uploaded with flipY false. */
	data: Uint8Array;
	/** The whitened copy; null when every box is static. */
	hurtData: Uint8Array | null;
	/** Per input box: the 48 uv values of its BoxGeometry. Boxes that share a rect share the same array. */
	uvs: Float32Array[];
	/** Per input box: the index into `rects`. */
	rectOf: number[];
	/** The distinct rects (net footprints, or 1x1 texels), in packing order. */
	rects: Rect[];
	/** Per rect: it is a flat one-texel rect. */
	flat: boolean[];
};

type Item = { key: string; w: number; h: number; flat: boolean; isStatic: boolean; box: MobBox; x: number; y: number };

function rgb(c: number): [number, number, number] {
	return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}

/** How far a hurt texel moves toward white (0 = unchanged, 1 = white). */
export const HURT_WHITE = 0.75;

/** The hurt colour of a texel: each channel moves most of the way to white, so the flash is brighter than the mob whatever its colour. */
export function hurtRgb(r: number, g: number, b: number): [number, number, number] {
	const w = (v: number): number => Math.min(255, Math.round(v + (255 - v) * HURT_WHITE));
	return [w(r), w(g), w(b)];
}

function nextPow2(n: number): number {
	let p = 1;
	while (p < n) p *= 2;
	return p;
}

/** Shelf packing of `items` (already sorted) into a strip `W` wide. Returns the height used, or -1 when one does not fit. */
function shelfPack(items: Item[], W: number): number {
	let x = 0, y = 0, shelf = 0;
	for (const it of items) {
		if (it.w > W) return -1;
		if (x + it.w > W) { y += shelf; x = 0; shelf = 0; }
		it.x = x; it.y = y;
		x += it.w;
		if (it.h > shelf) shelf = it.h;
	}
	return y + shelf;
}

function isInt(n: unknown): n is number {
	return typeof n === 'number' && Number.isInteger(n);
}

function itemKey(b: MobBox): string {
	const [w, h, d] = b.size;
	const st = b.role === 'static' ? 's' : 'm';
	if (!b.marks?.length && b.accent === undefined) return `flat|${st}|${b.color}`;
	return `net|${st}|${w}x${h}x${d}|${b.color}|${b.accent ?? ''}|${JSON.stringify(b.marks ?? [])}`;
}

/** Face rects of a net whose origin is (ox, oy), the same layout as the player skins. */
function netRects(ox: number, oy: number, b: MobBox): Record<FaceName, Rect> {
	const [w, h, d] = b.size;
	return faceRects(ox, oy, w, h, d);
}

export function packModel(boxes: readonly MobBox[]): PackedModel {
	const byKey = new Map<string, Item>();
	const items: Item[] = [];
	const itemOfBox: Item[] = [];
	boxes.forEach((b, i) => {
		if (b.size.length !== 3 || !b.size.every((n) => isInt(n) && n >= 1)) throw new Error(`mob box ${i}: size must be three whole numbers from 1`);
		const key = itemKey(b);
		let it = byKey.get(key);
		if (!it) {
			const flat = key.startsWith('flat');
			const [w, h, d] = b.size;
			it = { key, flat, isStatic: b.role === 'static', box: b, w: flat ? 1 : 2 * d + 2 * w, h: flat ? 1 : d + h, x: 0, y: 0 };
			byKey.set(key, it);
			items.push(it);
		}
		itemOfBox.push(it);
	});

	// Tallest first, then widest: the usual shelf order.
	const sorted = [...items].sort((a, b) => b.h - a.h || b.w - a.w);
	const maxW = sorted.reduce((m, it) => Math.max(m, it.w), 1);
	let best: { W: number; H: number } | null = null;
	for (let W = nextPow2(maxW); W <= MAX_MOB_TEXTURE; W *= 2) {
		const used = shelfPack(sorted, W);
		if (used < 0) continue;
		const H = nextPow2(used);
		if (H > MAX_MOB_TEXTURE) continue;
		if (!best || W * H < best.W * best.H || (W * H === best.W * best.H && Math.max(W, H) < Math.max(best.W, best.H))) best = { W, H };
	}
	if (!best) throw new Error(`mob model: its boxes do not fit a ${MAX_MOB_TEXTURE}px texture`);
	shelfPack(sorted, best.W); // leave the winning layout in the items
	const { W, H } = best;

	const data = new Uint8Array(W * H * 4);
	const put = (x: number, y: number, c: number): void => {
		const [r, g, b] = rgb(c);
		const k = (y * W + x) * 4;
		data[k] = r; data[k + 1] = g; data[k + 2] = b; data[k + 3] = 255;
	};
	const fill = (r: Rect, c: number): void => {
		for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) put(x, y, c);
	};
	const clipped = (face: Rect, m: [number, number, number, number]): Rect => {
		const x0 = Math.max(0, m[0]), y0 = Math.max(0, m[1]);
		const x1 = Math.min(face.w, m[0] + m[2]), y1 = Math.min(face.h, m[1] + m[3]);
		return { x: face.x + x0, y: face.y + y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
	};
	for (const it of items) {
		if (it.flat) { put(it.x, it.y, it.box.color); continue; }
		const r = netRects(it.x, it.y, it.box);
		for (const f of FACE_ORDER) fill(r[f], it.box.color);
		if (it.box.accent !== undefined) { fill(r.top, it.box.accent); fill(r.bottom, it.box.accent); }
		for (const m of it.box.marks ?? []) {
			const faces: FaceName[] = m.face === 'front' ? ['front'] : m.face === 'back' ? ['back'] : m.face === 'top' ? ['top'] : ['left', 'right'];
			for (const f of faces) fill(clipped(r[f], m.rect), m.color);
		}
	}

	let hurtData: Uint8Array | null = null;
	if (items.some((it) => !it.isStatic)) {
		hurtData = data.slice();
		for (const it of items) {
			if (it.isStatic) continue;
			for (let y = it.y; y < it.y + it.h; y++) {
				for (let x = it.x; x < it.x + it.w; x++) {
					const k = (y * W + x) * 4;
					const [r, g, b] = hurtRgb(data[k], data[k + 1], data[k + 2]);
					hurtData[k] = r; hurtData[k + 1] = g; hurtData[k + 2] = b;
				}
			}
		}
	}

	const rects: Rect[] = items.map((it) => ({ x: it.x, y: it.y, w: it.w, h: it.h }));
	const indexOf = new Map(items.map((it, i) => [it, i]));
	const uvOfItem = items.map((it) => {
		const out = new Float32Array(48);
		if (it.flat) {
			for (let k = 0; k < 24; k++) { out[k * 2] = (it.x + 0.5) / W; out[k * 2 + 1] = (it.y + 0.5) / H; }
			return out;
		}
		const r = netRects(it.x, it.y, it.box);
		FACE_ORDER.forEach((face, f) => {
			FACE_CORNERS[face].forEach((corner, k) => {
				const [px, py] = cornerPx(r[face], corner);
				out[(f * 4 + k) * 2] = px / W;
				out[(f * 4 + k) * 2 + 1] = py / H;
			});
		});
		return out;
	});

	return {
		width: W, height: H, data, hurtData,
		uvs: itemOfBox.map((it) => uvOfItem[indexOf.get(it)!]),
		rectOf: itemOfBox.map((it) => indexOf.get(it)!),
		rects,
		flat: items.map((it) => it.flat),
	};
}

/** A mob texture: nearest, no mipmaps, sRGB, unflipped (rows are top-down like the skins). */
export function mobTexture(data: Uint8Array, width: number, height: number): THREE.DataTexture {
	const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
	t.colorSpace = THREE.SRGBColorSpace;
	t.magFilter = THREE.NearestFilter;
	t.minFilter = THREE.NearestFilter;
	t.generateMipmaps = false;
	t.flipY = false;
	t.needsUpdate = true;
	return t;
}
