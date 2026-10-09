import { describe, expect, it } from 'vitest';
import { Chunk } from '../engine/world/chunk';
import { AIR, BLOCK_BY_NAME, WATER } from '../data/blocks.data';
import {
	ColumnCache,
	DARK_GREY,
	LARGE_TAG_BLOCKS,
	MAP_CELLS,
	MAP_RADIUS_BLOCKS,
	MIN_TAG_PX,
	columnColor,
	fillMap,
	heightArrow,
	mapRotation,
	kingdomLabel,
	minimapKingdom,
	minimapTagRect,
	toMap,
	type MapWorld,
} from './minimap-model';
import type { GeoBox } from '../net/geotag-box';

const R_PX = 80;
const STONE = BLOCK_BY_NAME['stone'].id;
const SAND = BLOCK_BY_NAME['sand'].id;

/** A colour table where block id n has the colour (n, 2n, 3n) mod 256. */
function fakeTable(): Uint8Array {
	const t = new Uint8Array(4096 * 3);
	for (let id = 0; id < 4096; id++) {
		t[id * 3] = id & 0xff;
		t[id * 3 + 1] = (id * 2) & 0xff;
		t[id * 3 + 2] = (id * 3) & 0xff;
	}
	return t;
}

/** Rotates an image-space offset (x right = +x world, y down = +z world) by the canvas rotation. */
function rotate(x: number, y: number, a: number): [number, number] {
	return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
}

describe('toMap (T11)', () => {
	// Camera convention (camera.ts): forward = (-sin yaw, 0, -cos yaw). Facing +z is yaw = π.
	const FACING_PLUS_Z = Math.PI;

	it('maps a friend 10 blocks straight ahead to straight up the screen', () => {
		const p = toMap(0, 0, FACING_PLUS_Z, 0, 10, MAP_RADIUS_BLOCKS, R_PX);
		expect(p.x).toBeCloseTo(0, 6);
		expect(p.y).toBeCloseTo((-R_PX * 10) / 48, 6);
		expect(p.clamped).toBe(false);
	});

	it('puts the same friend to the side when the player turns 90°', () => {
		// Turning left (yaw + π/2) from facing +z means facing +x; the friend who was ahead is now on the right.
		const turnedLeft = toMap(0, 0, FACING_PLUS_Z + Math.PI / 2, 0, 10, MAP_RADIUS_BLOCKS, R_PX);
		expect(turnedLeft.x).toBeCloseTo((R_PX * 10) / 48, 6);
		expect(turnedLeft.y).toBeCloseTo(0, 6);
		// Turning right (yaw − π/2) means facing −x; the friend is then on the left.
		const turnedRight = toMap(0, 0, FACING_PLUS_Z - Math.PI / 2, 0, 10, MAP_RADIUS_BLOCKS, R_PX);
		expect(turnedRight.x).toBeCloseTo((-R_PX * 10) / 48, 6);
		expect(turnedRight.y).toBeCloseTo(0, 6);
	});

	it('maps a friend behind to straight down the screen, and uses the player position', () => {
		const p = toMap(100, 200, 0, 100, 210, MAP_RADIUS_BLOCKS, R_PX); // facing −z, friend at +z
		expect(p.x).toBeCloseTo(0, 6);
		expect(p.y).toBeCloseTo((R_PX * 10) / 48, 6);
	});

	it('clamps a friend 200 blocks away to the rim, in the right direction', () => {
		// Facing −z (yaw 0), the friend is 200 blocks east (+x): on the right, at the rim.
		const p = toMap(50, 50, 0, 250, 50, MAP_RADIUS_BLOCKS, R_PX);
		expect(p.clamped).toBe(true);
		expect(p.x).toBeCloseTo(R_PX, 6);
		expect(p.y).toBeCloseTo(0, 6);
		// Diagonal, after rotation: facing +z, the friend 200 ahead and 200 to the right.
		// Facing +z, right is −x (right = (cos yaw, −sin yaw) = (−1, 0)).
		const d = toMap(0, 0, Math.PI, -200, 200, MAP_RADIUS_BLOCKS, R_PX);
		expect(d.clamped).toBe(true);
		expect(Math.hypot(d.x, d.y)).toBeCloseTo(R_PX, 6);
		expect(d.x).toBeCloseTo(R_PX / Math.SQRT2, 6);
		expect(d.y).toBeCloseTo(-R_PX / Math.SQRT2, 6);
	});

	it('does not clamp a friend exactly on the radius, and clamps one just past it', () => {
		expect(toMap(0, 0, 0, 48, 0, MAP_RADIUS_BLOCKS, R_PX).clamped).toBe(false);
		expect(toMap(0, 0, 0, 48.01, 0, MAP_RADIUS_BLOCKS, R_PX).clamped).toBe(true);
	});

	it('agrees with the terrain image rotation for any yaw', () => {
		// The terrain image is drawn north-up (x right = +x, y down = +z) then rotated by mapRotation.
		// A dot must land where the image shows the friend's column.
		const scale = R_PX / MAP_RADIUS_BLOCKS;
		for (const yaw of [0, 0.4, 1.3, Math.PI, -2.2, 5.9]) {
			for (const [dx, dz] of [[10, 0], [0, 10], [-7, 3], [20, -30]]) {
				const p = toMap(3, 4, yaw, 3 + dx, 4 + dz, MAP_RADIUS_BLOCKS, R_PX);
				const [rx, ry] = rotate(dx * scale, dz * scale, mapRotation(yaw));
				expect(p.x).toBeCloseTo(rx, 6);
				expect(p.y).toBeCloseTo(ry, 6);
			}
		}
	});
});

describe('heightArrow (T11)', () => {
	it('shows ▲/▼ only beyond 8 blocks', () => {
		expect(heightArrow(9)).toBe('▲');
		expect(heightArrow(-9)).toBe('▼');
		expect(heightArrow(8)).toBe('');
		expect(heightArrow(-8)).toBe('');
		expect(heightArrow(8.5)).toBe('▲');
		expect(heightArrow(0)).toBe('');
	});
});

describe('columnColor (T11)', () => {
	it('returns the table entry for a known block id', () => {
		const t = fakeTable();
		expect(columnColor(STONE, t)).toEqual([STONE & 0xff, (STONE * 2) & 0xff, (STONE * 3) & 0xff]);
		expect(columnColor(WATER, t)).toEqual([17, 34, 51]);
	});
});

/** A world made of the given chunks; getChunk never creates one. */
function fakeWorld(chunks: Chunk[], height: 64 | 256 = 64): MapWorld & { calls: number } {
	const byKey = new Map(chunks.map((c) => [`${c.cx},${c.cz}`, c]));
	const w = {
		height,
		calls: 0,
		getChunk(cx: number, cz: number) {
			w.calls++;
			return byKey.get(`${cx},${cz}`);
		},
	};
	return w;
}

function flatChunk(cx: number, cz: number, top: number, topY = 10): Chunk {
	const c = new Chunk(cx, cz, 64);
	for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
		for (let y = 0; y < topY; y++) c.set(x, y, z, STONE);
		c.set(x, topY, z, top);
	}
	return c;
}

describe('ColumnCache', () => {
	it('records the highest non-air block per column, and the floor under a liquid', () => {
		const c = flatChunk(0, 0, WATER);
		c.set(3, 9, 4, SAND);
		c.set(5, 20, 6, STONE); // a floating block is still the highest
		const cache = new ColumnCache();
		cache.prepare([c], 4);
		const e = cache.lookup(c)!;
		expect(e.top[4 * 16 + 3]).toBe(WATER);
		expect(e.floor[4 * 16 + 3]).toBe(SAND);
		expect(e.top[6 * 16 + 5]).toBe(STONE);
		expect(e.top[0]).toBe(WATER);
		expect(e.floor[0]).toBe(STONE);
	});

	it('rebuilds at most the budget per call, and only chunks whose rev changed', () => {
		const chunks = [0, 1, 2, 3, 4, 5].map((i) => flatChunk(i, 0, STONE));
		const cache = new ColumnCache();
		expect(cache.prepare(chunks, 4)).toBe(4);
		expect(cache.prepare(chunks, 4)).toBe(2);
		expect(cache.prepare(chunks, 4)).toBe(0);
		chunks[2].set(1, 30, 1, SAND);
		expect(cache.prepare(chunks, 4)).toBe(1);
		expect(cache.lookup(chunks[2])!.top[1 * 16 + 1]).toBe(SAND);
	});

	it('keeps serving a stale entry until its rebuild, and treats a replaced chunk object as new', () => {
		const a = flatChunk(0, 0, STONE);
		const cache = new ColumnCache();
		cache.prepare([a], 4);
		a.set(0, 30, 0, SAND);
		expect(cache.lookup(a)!.top[0]).toBe(STONE); // stale, not missing
		// Same coordinates and same rev, but a different object (dropped and regenerated).
		const b = flatChunk(0, 0, SAND);
		b.rev = cache.lookup(a)!.rev;
		expect(cache.lookup(b)).toBeUndefined();
		expect(cache.prepare([b], 4)).toBe(1);
		expect(cache.lookup(b)!.top[0]).toBe(SAND);
	});

	it('finds the same tops on a block buffer that is not 4-byte aligned', () => {
		const aligned = flatChunk(0, 0, SAND, 30);
		aligned.set(15, 40, 15, STONE); // a lone high block in the last cell of its layer
		const buf = new Uint16Array(aligned.blocks.length + 1);
		const unaligned = new Uint16Array(buf.buffer, 2, aligned.blocks.length);
		unaligned.set(aligned.blocks);
		const odd = Chunk.over(0, 0, 64, unaligned);
		const cache = new ColumnCache();
		cache.prepare([aligned, odd], 4);
		expect(Array.from(cache.lookup(odd)!.top)).toEqual(Array.from(cache.lookup(aligned)!.top));
		expect(cache.lookup(aligned)!.top[255]).toBe(STONE);
		expect(cache.lookup(aligned)!.top[0]).toBe(SAND);
	});

	it('records AIR for an empty column', () => {
		const c = new Chunk(0, 0, 64);
		const cache = new ColumnCache();
		cache.prepare([c], 4);
		expect(cache.lookup(c)!.top[0]).toBe(AIR);
	});
});

describe('fillMap', () => {
	const px = 8.5, pz = 8.5; // centre cell = column (8, 8) of chunk (0, 0)
	const centre = (MAP_RADIUS_BLOCKS * MAP_CELLS + MAP_RADIUS_BLOCKS) * 4;

	it('paints unloaded columns dark grey, and never asks the world to create a chunk', () => {
		const w = fakeWorld([]);
		const img = new Uint8ClampedArray(MAP_CELLS * MAP_CELLS * 4);
		fillMap(img, w, px, pz, new ColumnCache(), fakeTable(), 4);
		expect([img[centre], img[centre + 1], img[centre + 2], img[centre + 3]]).toEqual([...DARK_GREY, 255]);
	});

	it('paints a column its top block colour, and a liquid at 70% over its floor', () => {
		const c = flatChunk(0, 0, STONE);
		c.set(8, 11, 8, WATER);
		c.set(9, 10, 8, SAND);
		const t = fakeTable();
		const img = new Uint8ClampedArray(MAP_CELLS * MAP_CELLS * 4);
		fillMap(img, fakeWorld([c]), px, pz, new ColumnCache(), t, 4);
		const [wr, wg, wb] = columnColor(WATER, t);
		const [sr, sg, sb] = columnColor(STONE, t);
		expect(img[centre]).toBe(Math.round(0.7 * wr + 0.3 * sr));
		expect(img[centre + 1]).toBe(Math.round(0.7 * wg + 0.3 * sg));
		expect(img[centre + 2]).toBe(Math.round(0.7 * wb + 0.3 * sb));
		// One cell to the right (+x) is the sand column.
		expect([img[centre + 4], img[centre + 5], img[centre + 6]]).toEqual(columnColor(SAND, t));
		// One cell up (−z) is plain stone.
		const up = centre - MAP_CELLS * 4;
		expect([img[up], img[up + 1], img[up + 2]]).toEqual(columnColor(STONE, t));
	});

	it('paints a loaded chunk not yet in the cache dark grey until its rebuild', () => {
		const c = flatChunk(0, 0, STONE);
		const img = new Uint8ClampedArray(MAP_CELLS * MAP_CELLS * 4);
		fillMap(img, fakeWorld([c]), px, pz, new ColumnCache(), fakeTable(), 0);
		expect([img[centre], img[centre + 1], img[centre + 2]]).toEqual([...DARK_GREY]);
	});

	it('rebuilds the nearest chunks first', () => {
		// The player stands in chunk (5, 5); the window spans chunks 2..8 on each axis.
		const chunks: Chunk[] = [];
		for (let cx = 2; cx <= 8; cx++) for (let cz = 2; cz <= 8; cz++) chunks.push(flatChunk(cx, cz, STONE));
		const cache = new ColumnCache();
		const img = new Uint8ClampedArray(MAP_CELLS * MAP_CELLS * 4);
		fillMap(img, fakeWorld(chunks), 5 * 16 + 8, 5 * 16 + 8, cache, fakeTable(), 1);
		const home = chunks.find((c) => c.cx === 5 && c.cz === 5)!;
		expect(cache.lookup(home)).toBeDefined();
		expect(chunks.filter((c) => cache.lookup(c)).length).toBe(1);
	});
});

describe('minimapTagRect (geotags)', () => {
	const CELL = R_PX / MAP_RADIUS_BLOCKS; // px per block, as Minimap computes it (RADIUS / MAP_RADIUS_BLOCKS)
	// The reference seam box: x 505..511 and 0..6 (14 wide), z 100..104.
	const SEAM: GeoBox = [505, 10, 100, 6, 12, 104];

	// Red on: placing the box by its raw x0 (505) instead of the nearest image of its centre: from x = 2 the box is
	// then 503 blocks away and is culled (null), so the seam box vanishes exactly where the player stands.
	it('a seam box seen from just east of the seam is drawn across it', () => {
		const r = minimapTagRect(SEAM, 2, 102, true, CELL);
		expect(r).not.toBeNull();
		expect(r!.x).toBeCloseTo(-9 * CELL, 6); // image at x = -7 .. 7, player at 2
		expect(r!.w).toBeCloseTo(14 * CELL, 6);
		expect(r!.y).toBeCloseTo(-2 * CELL, 6);
		expect(r!.h).toBeCloseTo(5 * CELL, 6);
		expect(r!.large).toBe(false);
	});

	// Red on: wrapping the player instead of the box (or using the x1 end for the image): from x = 509 the box is
	// 505..518 and starts 4 blocks west of the player; a mutant that picks the image by x1 puts it 508 blocks away.
	it('the same seam box seen from just west of the seam is drawn at its upper image', () => {
		const r = minimapTagRect(SEAM, 509, 102, true, CELL);
		expect(r).not.toBeNull();
		expect(r!.x).toBeCloseTo(-4 * CELL, 6);
		expect(r!.w).toBeCloseTo(14 * CELL, 6);
	});

	// Red on: any code that treats a seam box as "the other way round" (width x1 - x0 + 1 < 0).
	it('a seam box is far away from the middle of the world: culled', () => {
		expect(minimapTagRect(SEAM, 300, 102, true, CELL)).toBeNull();
	});

	// Red on: wrapping only boxes that look like they wrap (x0 > x1): box 10..20 seen from x = 508 is 14 blocks east.
	it('a plain box just across the seam is drawn at its near image', () => {
		const r = minimapTagRect([10, 0, 0, 20, 0, 0], 508, 0, true, CELL);
		expect(r).not.toBeNull();
		expect(r!.x).toBeCloseTo(14 * CELL, 6);
		expect(r!.w).toBeCloseTo(11 * CELL, 6);
	});

	it('a plain box is placed by plain subtraction', () => {
		const r = minimapTagRect([100, 0, 0, 110, 0, 0], 105, 0, true, CELL);
		expect(r!.x).toBeCloseTo(-5 * CELL, 6);
		expect(r!.w).toBeCloseTo(11 * CELL, 6);
	});

	// Red on: no culling, or culling on x0 only (a box whose near edge is off the square but whose far edge is in).
	it('culls by bounding box: wholly outside is null, a partial overlap is drawn', () => {
		expect(minimapTagRect([200, 0, 100, 210, 0, 110], 105, 105, true, CELL)).toBeNull(); // far east
		expect(minimapTagRect([0, 0, 100, 4, 0, 110], 105, 105, true, CELL)).toBeNull(); // far west
		expect(minimapTagRect([100, 0, 200, 110, 0, 210], 105, 105, true, CELL)).toBeNull(); // far south
		const partial = minimapTagRect([50, 0, 100, 60, 0, 110], 105, 105, true, CELL); // right edge at -45 blocks
		expect(partial).not.toBeNull();
		expect(partial!.x).toBeCloseTo(-55 * CELL, 6);
	});

	// Red on: no minimum size (a one-block door tag is 1.7 px and cannot be seen), or growing it off-centre.
	it('a one-block tag grows to MIN_TAG_PX around its own centre', () => {
		const r = minimapTagRect([50, 0, 50, 50, 0, 50], 45, 45, true, CELL);
		expect(r!.w).toBe(MIN_TAG_PX);
		expect(r!.h).toBe(MIN_TAG_PX);
		expect(r!.x + r!.w / 2).toBeCloseTo(5.5 * CELL, 6); // centre of the cell at +5 blocks
		expect(r!.y + r!.h / 2).toBeCloseTo(5.5 * CELL, 6);
	});

	// Red on: a large flag that ignores z, or one set from the pixel size (which changes with the map size).
	it('large means more than LARGE_TAG_BLOCKS on either side', () => {
		expect(LARGE_TAG_BLOCKS).toBe(24);
		expect(minimapTagRect([100, 0, 100, 109, 0, 109], 105, 105, true, CELL)!.large).toBe(false); // 10 x 10
		expect(minimapTagRect([100, 0, 100, 139, 0, 109], 105, 105, true, CELL)!.large).toBe(true); // 40 wide
		expect(minimapTagRect([100, 0, 100, 100, 0, 129], 105, 105, true, CELL)!.large).toBe(true); // 30 deep
		expect(minimapTagRect([100, 0, 100, 123, 0, 109], 105, 105, true, CELL)!.large).toBe(false); // 24 wide: not over
	});
});

describe('minimapKingdom (kingdoms)', () => {
	const CELL = R_PX / MAP_RADIUS_BLOCKS;
	// A 31-block kingdom centred on cell (110, 100): x 95..125, z 85..115. Its centre point is (110.5, 100.5).
	const BOX: GeoBox = [95, 50, 85, 125, 80, 115];

	// Red on: a footprint placed off the box's west/north edge, or one block short (x1 - x0).
	it('a player inside the kingdom: the footprint is the box, relative to the player', () => {
		const k = minimapKingdom(BOX, 100, 100, 0, true, CELL)!;
		expect(k).not.toBeNull();
		expect(k.rect.x).toBeCloseTo(-5 * CELL, 6);
		expect(k.rect.y).toBeCloseTo(-15 * CELL, 6);
		expect(k.rect.w).toBeCloseTo(31 * CELL, 6);
		expect(k.rect.h).toBeCloseTo(31 * CELL, 6);
	});

	// Red on: a label drawn in the rotated frame (upside down when the player faces south), or anchored on the
	// box's corner. The anchor is the box centre turned by the map rotation, exactly where a player dot standing on
	// the centre would be (toMap), so the text can be drawn upright.
	it('the label anchor is the box centre, in the upright (unrotated) frame', () => {
		for (const yaw of [0, Math.PI / 2, 2.1, -0.7, Math.PI]) {
			const k = minimapKingdom(BOX, 100, 100, yaw, true, CELL)!;
			const dot = toMap(100, 100, yaw, 110.5, 100.5, MAP_RADIUS_BLOCKS, R_PX);
			expect(dot.clamped).toBe(false);
			expect(k.label).not.toBeNull();
			expect(k.label!.x).toBeCloseTo(dot.x, 6);
			expect(k.label!.y).toBeCloseTo(dot.y, 6);
		}
	});

	// Red on: no image choice for the box (from x = 2 a seam kingdom 490..8 would be 488 blocks away and culled).
	it('a seam kingdom seen from just east of the seam is drawn across it', () => {
		const k = minimapKingdom([490, 50, 85, 8, 80, 115], 2, 100, 0, true, CELL)!;
		expect(k).not.toBeNull();
		expect(k.rect.x).toBeCloseTo(-24 * CELL, 6);
		expect(k.rect.w).toBeCloseTo(31 * CELL, 6);
		expect(k.label!.x).toBeCloseTo(-8.5 * CELL, 6); // centre x 505.5 → -6.5, player at 2
	});

	// Red on: a label kept when its anchor is off the round map (it would be a clipped stub of text on the rim).
	it('a kingdom near the player: drawn, and the label only while its centre is on the map', () => {
		const near = minimapKingdom([130, 50, 85, 160, 80, 115], 100, 100, 0, true, CELL)!; // centre 45.5 east
		expect(near).not.toBeNull();
		expect(near.rect.x).toBeCloseTo(30 * CELL, 6);
		expect(near.label).not.toBeNull();
		const edge = minimapKingdom([140, 50, 85, 170, 80, 115], 100, 100, 0, true, CELL)!; // centre 55.5 east
		expect(edge).not.toBeNull();
		expect(edge.label).toBeNull();
	});

	// Red on: culling by the bounding square only: this box overlaps the square's corner, but its nearest corner
	// is 56.6 blocks away, outside the round map.
	it('clips to the circle: a box in the corner of the square but off the round map is null', () => {
		expect(minimapKingdom([140, 50, 140, 170, 80, 170], 100, 100, 0, true, CELL)).toBeNull();
		expect(minimapKingdom([140, 50, 140, 170, 80, 170], 100, 100, 1.3, true, CELL)).toBeNull(); // whatever the yaw
		// Positive control: the same box moved 10 blocks in on both axes reaches the circle (nearest corner 42.4 away).
		expect(minimapKingdom([130, 50, 130, 160, 80, 160], 100, 100, 0, true, CELL)).not.toBeNull();
	});

	it('the label text', () => {
		expect(kingdomLabel('Noah')).toBe('Kingdom of Noah');
	});
});
