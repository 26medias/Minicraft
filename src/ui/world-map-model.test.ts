import { describe, expect, it } from 'vitest';
import { Chunk } from '../engine/world/chunk';
import { BLOCK_BY_NAME, WATER } from '../data/blocks.data';
import {
	MAP_H,
	MAP_W,
	MAX_SCALE,
	UNEXPLORED,
	unexploredAt,
	WorldMapImage,
	clampView,
	headingOnMap,
	minScale,
	openingView,
	panBy,
	screenToWorld,
	shade,
	worldToScreen,
	zoomAt,
} from './world-map-model';
import { ColumnCache, type MapWorld } from './minimap-model';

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
