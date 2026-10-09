import { describe, expect, it } from 'vitest';
import { Chunk } from '../engine/world/chunk';
import { BLOCK_BY_NAME, WATER } from '../data/blocks.data';
import {
	LARGE_TAG_PX,
	MAP_H,
	MAP_W,
	MAX_SCALE,
	MIN_TAG_PX_MAP,
	TAG_LABEL_SCALE,
	UNEXPLORED,
	unexploredAt,
	WorldMapImage,
	clampView,
	headingOnMap,
	kingdomLabels,
	kingdomOnScreen,
	placeLabels,
	minScale,
	openingView,
	panBy,
	screenToWorld,
	shade,
	showTagLabel,
	tagFootprints,
	tagOnScreen,
	worldToScreen,
	zoomAt,
} from './world-map-model';
import { ColumnCache, type MapWorld } from './minimap-model';
import type { GeoBox } from '../net/geotag-box';

const STONE = BLOCK_BY_NAME['stone'].id;
const GRASS = BLOCK_BY_NAME['grass_block'].id;
const SAND = BLOCK_BY_NAME['sand'].id;

/** Block id n has the colour (100, 100, 100) for stone-like ids, so shading is easy to read. */
function greyTable(): Uint8Array {
	return new Uint8Array(4096 * 3).fill(100);
}

function flatChunk(cx: number, cz: number, top: number, topY = 10): Chunk {
	const c = new Chunk(cx, cz, 64);
	for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
		for (let y = 0; y < topY; y++) c.set(x, y, z, STONE);
		c.set(x, topY, z, top);
	}
	return c;
}

function worldOf(chunks: Chunk[]): MapWorld & { chunks: Map<string, Chunk> } {
	const map = new Map(chunks.map((c) => [`${c.cx},${c.cz}`, c]));
	return { chunks: map, getChunk: (cx, cz) => map.get(`${cx},${cz}`) };
}

const px = (img: WorldMapImage, x: number, z: number) => Array.from(img.rgba.slice((z * MAP_W + x) * 4, (z * MAP_W + x) * 4 + 3));

describe('WorldMapImage', () => {
	it('starts unexplored, paints loaded chunks, and keeps a chunk after it unloads', () => {
		const img = new WorldMapImage(greyTable());
		expect(px(img, 5, 5)).toEqual([...UNEXPLORED]);
		expect(px(img, 5, 7)).toEqual([...unexploredAt(5, 7)]);
		expect(unexploredAt(5, 7)).not.toEqual(UNEXPLORED); // a hatch line
		const w = worldOf([flatChunk(0, 0, GRASS)]);
		expect(img.update(w, 8, 8, 4)).toBe(1);
		expect(img.explored(0, 0)).toBe(true);
		expect(px(img, 5, 5)).toEqual([100, 100, 100]); // flat: no shading
		w.chunks.clear();
		expect(img.update(w, 8, 8, 4)).toBe(0);
		expect(px(img, 5, 5)).toEqual([100, 100, 100]);
	});

	it('repaints only a chunk whose rev changed, nearest first within the budget', () => {
		const img = new WorldMapImage(greyTable());
		const near = flatChunk(0, 0, GRASS);
		const far = flatChunk(10, 10, GRASS);
		const w = worldOf([far, near]);
		const v0 = img.version;
		expect(img.update(w, 8, 8, 1)).toBe(1);
		expect(img.explored(0, 0) && !img.explored(10, 10)).toBe(true);
		expect(img.version).toBe(v0 + 1);
		expect(img.update(w, 8, 8, 1)).toBe(1);
		expect(img.update(w, 8, 8, 4)).toBe(0); // nothing changed
		near.set(3, 30, 3, SAND);
		near.rev++;
		expect(img.update(w, 8, 8, 4)).toBe(1);
	});

	it('shades a slope: higher than the north-west neighbour is lighter, lower is darker; water stays flat', () => {
		const img = new WorldMapImage(greyTable());
		const c = flatChunk(0, 0, GRASS, 10);
		c.set(5, 13, 5, STONE); // a 3-block bump at (5, 5)
		c.set(9, 10, 9, WATER); // water over stone at y 9
		img.update(worldOf([c]), 8, 8, 4);
		expect(px(img, 5, 5)[0]).toBeGreaterThan(100);
		expect(px(img, 6, 6)[0]).toBeLessThan(100); // south-east of the bump: in its shadow
		expect(px(img, 9, 9)).toEqual([100, 100, 100]);
		expect(shade(0)).toBe(1);
		expect(shade(100)).toBeCloseTo(1.35);
		expect(shade(-100)).toBeCloseTo(0.65);
	});
});

describe('map view', () => {
	const W = 1000, H = 600;

	it('screen and world coordinates are inverse, north up', () => {
		const v = { cx: 100, cz: 200, scale: 4 };
		expect(worldToScreen(v, W, H, 100, 200)).toEqual({ x: 500, y: 300 });
		expect(worldToScreen(v, W, H, 100, 190).y).toBe(260); // north (−z) is up
		const p = screenToWorld(v, W, H, 123, 456);
		const back = worldToScreen(v, W, H, p.x, p.z);
		expect(back.x).toBeCloseTo(123);
		expect(back.y).toBeCloseTo(456);
	});

	it('zooms around the cursor: the point under it stays put', () => {
		const v = { cx: 256, cz: 256, scale: 2 };
		const before = screenToWorld(v, W, H, 700, 150);
		const z = zoomAt(v, W, H, 2, 700, 150);
		expect(z.scale).toBe(4);
		const after = screenToWorld(z, W, H, 700, 150);
		expect(after.x).toBeCloseTo(before.x);
		expect(after.z).toBeCloseTo(before.z);
	});

	it('clamps the zoom between "whole world" and MAX_SCALE, and the centre inside the world', () => {
		expect(zoomAt({ cx: 256, cz: 256, scale: 4 }, W, H, 1000, 500, 300).scale).toBe(MAX_SCALE);
		expect(zoomAt({ cx: 256, cz: 256, scale: 4 }, W, H, 0.0001, 500, 300).scale).toBeCloseTo(minScale(W, H));
		expect(minScale(W, H) * MAP_H).toBeLessThanOrEqual(H);
		const far = clampView({ cx: -500, cz: 9000, scale: 4 }, W, H);
		expect([far.cx, far.cz]).toEqual([0, MAP_H]);
	});

	it('dragging moves the ground with the mouse', () => {
		const v = { cx: 256, cz: 256, scale: 4 };
		const under = screenToWorld(v, W, H, 400, 300);
		const moved = panBy(v, W, H, 40, -20);
		const now = screenToWorld(moved, W, H, 440, 280);
		expect(now.x).toBeCloseTo(under.x);
		expect(now.z).toBeCloseTo(under.z);
	});

	it('the player arrow points where the camera looks', () => {
		// yaw 0 looks −z (north, up); yaw π/2 looks −x (west, left): −90° clockwise from up.
		expect(headingOnMap(0)).toBeCloseTo(0);
		expect(headingOnMap(Math.PI / 2)).toBeCloseTo(-Math.PI / 2);
		expect(openingView(10, 20, W, H)).toEqual({ cx: 10, cz: 20, scale: 2 });
	});
});

describe('the generated whole-world layer', () => {
	const cols = (top: number, y: number) => {
		const c = flatChunk(0, 0, top, y);
		const e = (() => { const cache = new ColumnCache(); cache.prepare([c], 1); return cache.lookup(c)!; })();
		return { top: e.top, floor: e.floor, topY: e.topY };
	};

	it('fills fog with generated terrain, but never paints over a loaded chunk', () => {
		const img = new WorldMapImage(greyTable());
		img.paintGenerated(3, 3, cols(GRASS, 10));
		expect(img.drawn(3, 3) && !img.explored(3, 3)).toBe(true);
		expect(img.generatedCount).toBe(1);
		expect(px(img, 3 * 16 + 5, 3 * 16 + 5)).toEqual([100, 100, 100]);

		// A loaded chunk with a bump wins, and a later generated message for it changes nothing.
		const real = flatChunk(5, 5, GRASS, 10);
		real.set(4, 14, 4, STONE);
		img.update(worldOf([real]), 88, 88, 4);
		const bump = px(img, 5 * 16 + 4, 5 * 16 + 4);
		img.paintGenerated(5, 5, cols(GRASS, 10));
		expect(px(img, 5 * 16 + 4, 5 * 16 + 4)).toEqual(bump);
		expect(bump[0]).toBeGreaterThan(100);
	});

	it('re-shades a neighbour edge when the chunk next to it arrives later', () => {
		const img = new WorldMapImage(greyTable());
		img.paintGenerated(1, 0, cols(GRASS, 20)); // east chunk first: its west edge has no NW yet
		expect(px(img, 16, 5)).toEqual([100, 100, 100]);
		img.paintGenerated(0, 0, cols(GRASS, 10)); // now its NW neighbours are 10 lower: lit
		expect(px(img, 16, 5)[0]).toBeGreaterThan(100);
		expect(px(img, 17, 5)).toEqual([100, 100, 100]); // inside the flat chunk: unchanged
	});
});

describe('tag footprints on the M map (geotags)', () => {
	const SEAM: GeoBox = [505, 5, 250, 6, 5, 260];

	// Red on: drawing a seam box once (a single rect with a negative width, or only its east half).
	it('a seam box is two rectangles, [x0, 512) and [0, x1 + 1)', () => {
		const rects = tagFootprints(SEAM);
		expect(rects).toHaveLength(2);
		const sorted = [...rects].sort((a, b) => a.x0 - b.x0);
		expect(sorted[0]).toEqual({ x0: 0, x1: 7, z0: 250, z1: 261 });
		expect(sorted[1]).toEqual({ x0: 505, x1: 512, z0: 250, z1: 261 });
	});

	// Red on: footprints for a plain box that add 512 or split it.
	it('a plain box is one rectangle with an exclusive end', () => {
		expect(tagFootprints([100, 5, 250, 119, 5, 259])).toEqual([{ x0: 100, x1: 120, z0: 250, z1: 260 }]);
	});

	// Red on: placing the west half at x + 512 (it would land in the dark margin, off the image: screen x 1112+).
	it('both halves of a seam box land inside the world image on screen', () => {
		const view = { cx: 256, cz: 256, scale: 2 };
		const t = tagOnScreen(view, 1200, 600, SEAM);
		expect(t).not.toBeNull();
		expect(t!.rects).toHaveLength(2);
		const origin = worldToScreen(view, 1200, 600, 0, 0);
		const end = worldToScreen(view, 1200, 600, MAP_W, 0);
		const xs = t!.rects.map((r) => r.x).sort((a, b) => a - b);
		expect(xs[0]).toBeCloseTo(88, 6); // x = 0 .. 7 at scale 2, centre 256 at screen 600
		expect(xs[1]).toBeCloseTo(1098, 6); // x = 505 .. 512
		for (const r of t!.rects) {
			expect(r.x).toBeGreaterThanOrEqual(origin.x);
			expect(r.x + r.w).toBeLessThanOrEqual(end.x + 1e-6);
			expect(r.w).toBeCloseTo(14, 6);
		}
	});

	// Red on: culling the whole box when one half is off screen (or not culling a half that is).
	it('culls each half on its own', () => {
		const t = tagOnScreen({ cx: 500, cz: 256, scale: 2 }, 200, 600, SEAM);
		expect(t).not.toBeNull();
		expect(t!.rects).toHaveLength(1);
		expect(t!.rects[0].x).toBeCloseTo(110, 6); // 100 + (505 - 500) * 2
		expect(tagOnScreen({ cx: 100, cz: 256, scale: 2 }, 200, 600, [300, 5, 250, 310, 5, 260])).toBeNull();
	});

	// Red on: no minimum size (a door is 1 px at the opening zoom), or growing it off-centre.
	it('a one-block tag grows to MIN_TAG_PX_MAP around its centre', () => {
		const t = tagOnScreen({ cx: 50, cz: 50, scale: 1 }, 100, 100, [50, 5, 50, 50, 5, 50]);
		expect(t!.rects[0].w).toBe(MIN_TAG_PX_MAP);
		expect(t!.rects[0].x + t!.rects[0].w / 2).toBeCloseTo(50.5, 6);
		expect(t!.rects[0].y + t!.rects[0].h / 2).toBeCloseTo(50.5, 6);
	});

	// Red on: `large` computed in blocks (the same box must be an outline when zoomed in and a chip when zoomed out).
	it('large depends on the size on screen', () => {
		const box: GeoBox = [100, 5, 250, 109, 5, 259]; // 10 x 10 blocks
		expect(LARGE_TAG_PX).toBe(48);
		expect(tagOnScreen({ cx: 105, cz: 255, scale: 2 }, 600, 600, box)!.large).toBe(false); // 20 px
		expect(tagOnScreen({ cx: 105, cz: 255, scale: 6 }, 600, 600, box)!.large).toBe(true); // 60 px
	});

	it('the label anchor is the top centre of the widest rectangle', () => {
		const t = tagOnScreen({ cx: 256, cz: 256, scale: 2 }, 1200, 600, [100, 5, 250, 119, 5, 259]);
		expect(t!.anchor.x).toBeCloseTo(308, 6); // 600 + (100 - 256) * 2 + 40 / 2
		expect(t!.anchor.y).toBeCloseTo(288, 6); // 300 + (250 - 256) * 2
	});

	// Red on: a label drawn at every zoom (the whole-world view would be a wall of text), or with an empty label.
	it('shows a label only when zoomed in and the tag has one', () => {
		expect(TAG_LABEL_SCALE).toBe(6);
		expect(showTagLabel(5.9, 'Main St')).toBe(false);
		expect(showTagLabel(6, 'Main St')).toBe(true);
		expect(showTagLabel(16, '')).toBe(false);
	});
});

describe('kingdoms on the M map', () => {
	const W = 1000;
	const H = 800;
	const SEAM: GeoBox = [490, 50, 100, 8, 80, 130]; // 490..511 then 0..8: 22 + 9 = 31 wide
	/** A fixed-width font: 7 px per character. */
	const measure = (text: string) => text.length * 7;
	const k = (name: string, box: GeoBox) => ({ name, box });

	// Red on: drawing a seam kingdom as one rectangle from x0 (it would run off the east edge into the dark margin
	// and leave the 0..8 part bare).
	it('a seam kingdom splits into two footprints, and the label hangs on the wider one', () => {
		const v = clampView({ cx: 256, cz: 256, scale: minScale(W, H) }, W, H);
		const s = kingdomOnScreen(v, W, H, SEAM)!;
		expect(s).not.toBeNull();
		expect(s.rects).toHaveLength(2);
		const east = worldToScreen(v, W, H, 490, 100);
		const west = worldToScreen(v, W, H, 0, 100);
		expect(s.rects[0].x).toBeCloseTo(east.x, 6);
		expect(s.rects[0].w).toBeCloseTo(22 * v.scale, 6);
		expect(s.rects[1].x).toBeCloseTo(west.x, 6);
		expect(s.rects[1].w).toBeCloseTo(9 * v.scale, 6);
		// The anchor is the centre of the wider half (the label sits on the kingdom, not on its top edge).
		expect(s.anchor.x).toBeCloseTo(east.x + 11 * v.scale, 6);
		expect(s.anchor.y).toBeCloseTo(east.y + 15.5 * v.scale, 6);
	});

	// Red on: gating kingdom labels on the geotag zoom (TAG_LABEL_SCALE): at the opening zoom there would be none.
	it('a label is placed at every zoom, even where geotag labels are hidden', () => {
		const box: GeoBox = [240, 50, 240, 270, 80, 270];
		for (const scale of [minScale(W, H), 1, 2, 4, MAX_SCALE]) {
			const v = clampView({ cx: 255.5, cz: 255.5, scale }, W, H);
			const labels = kingdomLabels(v, W, H, [k('Noah', box)], measure);
			expect(labels).toHaveLength(1);
			expect(labels[0].text).toBe('Kingdom of Noah');
			expect(labels[0].x).toBeCloseTo(W / 2, 6);
			expect(labels[0].y).toBeCloseTo(H / 2, 6);
		}
		expect(showTagLabel(minScale(W, H), 'a tag')).toBe(false);
	});

	// Red on: no overlap skipping (two touching kingdoms' labels drawn over each other at the opening zoom).
	it('a second label overlapping the first is skipped; zoomed in, both show', () => {
		const a = k('Noah', [100, 50, 100, 130, 80, 130]);
		const b = k('Leo', [131, 50, 100, 161, 80, 130]); // touching A's east face
		const out = clampView({ cx: 130, cz: 115, scale: minScale(W, H) }, W, H);
		expect(kingdomLabels(out, W, H, [a, b], measure).map((l) => l.text)).toEqual(['Kingdom of Noah']);
		const zoomed = clampView({ cx: 130, cz: 115, scale: 8 }, W, H);
		expect(kingdomLabels(zoomed, W, H, [a, b], measure).map((l) => l.text)).toEqual(['Kingdom of Noah', 'Kingdom of Leo']);
	});

	it('no label for a kingdom off screen', () => {
		const v = clampView({ cx: 50, cz: 50, scale: 8 }, W, H);
		expect(kingdomLabels(v, W, H, [k('Noah', [400, 50, 400, 430, 80, 430])], measure)).toEqual([]);
	});

	// Red on: a skipped label still blocking later ones (C only overlaps the skipped B, so it shows).
	it('placeLabels keeps the first, skips an overlap, and a skipped label blocks nothing', () => {
		const a = { x: 0, y: 0, w: 100, h: 16 };
		const b = { x: 60, y: 5, w: 100, h: 16 }; // overlaps a
		const c = { x: 120, y: 5, w: 50, h: 16 }; // overlaps only b
		const d = { x: 100, y: 0, w: 10, h: 16 }; // touches a's right edge: no shared pixel
		expect(placeLabels([a, b, c])).toEqual([true, false, true]);
		expect(placeLabels([a, d])).toEqual([true, true]);
		expect(placeLabels([])).toEqual([]);
	});
});
