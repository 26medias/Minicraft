/**
 * The city's buildings, as blueprints (same frame as blueprints.ts: x across the front, z from the front (z = 0, the
 * door side, facing the street) to the back, y up from the ground floor). Skyscrapers with glass curtain walls, floors
 * every 4 blocks, setbacks and a roof antenna or a helipad; banded office towers; brick apartment buildings with
 * balconies and a water tower; two-storey mansions; parks with trees, paths and a fountain.
 */
import { blueprint, door, Draft, gableX, pick, roofTop, chimney, seeded, windowAt, type Blueprint, type BuildingKind } from './blueprints.js';
import { FURNITURE as F, type CityStyle, type TownStyle } from './styles.data.js';
import { interior, landmark, LANDMARK_KINDS, type LandmarkKind } from './city-landmarks.js';

export type CityKind = 'skyscraper' | 'office' | 'apartment' | 'mansion' | 'park' | LandmarkKind;
export const CITY_KINDS: readonly CityKind[] = ['skyscraper', 'office', 'apartment', 'mansion', 'park', ...LANDMARK_KINDS];
export const isCityKind = (k: BuildingKind): k is CityKind => (CITY_KINDS as readonly string[]).includes(k);

/** A wide entrance: `n` cells cleared on the front wall from x, and the path to the street in front of them. */
function entrance(dr: Draft, s: CityStyle, x: number, n: number, h: number): void {
	for (let i = 0; i < n; i++) {
		for (let y = 1; y <= h; y++) dr.clear(x + i, y, 0);
		dr.set(x + i, 0, 0, s.floor);
		dr.set(x + i, 0, -1, s.sidewalk);
		dr.set(x + i, 0, -2, s.sidewalk);
	}
}

/**
 * One tier of a glass tower: walls from y = base + 1 for `floors` floors of `fh`, the columns (corners and every 4)
 * in trim, a solid band at each floor line, glass between; a floor slab inside at every floor line.
 */
function glassTier(dr: Draft, s: CityStyle, x0: number, z0: number, w: number, d: number, base: number, floors: number, fh: number, glass: string, wall: string): void {
	const x1 = x0 + w - 1, z1 = z0 + d - 1;
	for (let f = 0; f < floors; f++) {
		const yb = base + f * fh;
		for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
			const edge = x === x0 || x === x1 || z === z0 || z === z1;
			if (!edge) {
				if (f > 0 || base > 0) dr.set(x, yb, z, s.floor);
				continue;
			}
			const column = (x === x0 || x === x1) && (z === z0 || z === z1) || ((x - x0) % 4 === 0 && (z === z0 || z === z1)) || ((z - z0) % 4 === 0 && (x === x0 || x === x1));
			for (let y = yb + 1; y <= yb + fh; y++) dr.set(x, y, z, column ? s.trim : y === yb + fh ? wall : glass);
		}
		if (f % 2 === 1) dr.set(x0 + Math.floor(w / 2), yb + fh - 1, z0 + Math.floor(d / 2), F.lamp);
	}
	// The top slab.
	dr.box(x0, base + floors * fh, z0, x1, base + floors * fh, z1, wall);
}

/** A skyscraper: 9–11 wide, 8–13 floors, maybe a setback tier, and an antenna with a beacon or a helipad on top. */
export function skyscraper(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = rng() < 0.5 ? 11 : 9, d = w, fh = 4;
	const floors = 8 + Math.floor(rng() * 6);
	const glass = pick(rng, s.glass), wall = pick(rng, s.concrete);
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);
	const setback = w >= 11 && rng() < 0.6;
	const low = setback ? floors - 3 : floors;
	glassTier(dr, s, 0, 0, w, d, 0, low, fh, glass, wall);
	// Offices on every floor, stairs where the setback tier (if any) can take them on.
	const stair = setback ? { x: 3, z: 6 } : undefined;
	const rooms = () => {
		interior(dr, { x0: 0, z0: 0, w, d, base: 0, n: low, fh, rooms: 'office', stair, up: setback });
		if (setback) interior(dr, { x0: 2, z0: 2, w: w - 4, d: d - 4, base: low * fh, n: 3, fh, rooms: 'office', roomsFrom: 0, stair });
	};
	const cx = Math.floor(w / 2), cz = Math.floor(d / 2);
	let top = low * fh, tw = w;
	if (setback) {
		glassTier(dr, s, 2, 2, w - 4, d - 4, top, 3, fh, glass, wall);
		top += 3 * fh;
		tw = w - 4;
	}
	// Parapet on the roof's edge.
	const off = (w - tw) / 2;
	for (let x = off; x < off + tw; x++) for (let z = off; z < off + tw; z++) {
		if (x === off || z === off || x === off + tw - 1 || z === off + tw - 1) dr.set(x, top + 1, z, s.trim);
	}
	if (rng() < 0.5) {
		for (let y = top + 1; y <= top + 7; y++) dr.set(cx, y, cz, 'iron_bars');
		dr.set(cx, top + 8, cz, s.beacon);
	} else {
		// A helipad: a yellow H in a white square, lights at the corners.
		dr.box(cx - 2, top, cz - 2, cx + 2, top, cz + 2, 'white_concrete');
		for (const dz of [-1, 0, 1]) {
			dr.set(cx - 1, top, cz + dz, 'yellow_concrete');
			dr.set(cx + 1, top, cz + dz, 'yellow_concrete');
		}
		dr.set(cx, top, cz, 'yellow_concrete');
		for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) dr.set(cx + dx, top + 1, cz + dz, s.light);
	}
	entrance(dr, s, cx - 1, 3, 3);
	dr.set(cx - 2, 3, -1, s.trim);
	dr.set(cx + 2, 3, -1, s.trim);
	for (let x = cx - 1; x <= cx + 1; x++) dr.set(x, 4, -1, s.trim); // a canopy over the door
	rooms();
	dr.set(2, 1, 2, F.chest);
	dr.set(w - 3, 1, 2, 'pink_wool'); // a lobby sofa
	return dr.finish('skyscraper', w, d, cx);
}

/** An office tower: 13 × 9, 4–6 floors, bands of windows, air-conditioning boxes on the roof. */
export function office(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 13, d = 9, fh = 4, floors = 4 + Math.floor(rng() * 3);
	const glass = pick(rng, s.glass), wall = pick(rng, s.concrete);
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);
	for (let f = 0; f < floors; f++) {
		const yb = f * fh;
		for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
			const edge = x === 0 || z === 0 || x === w - 1 || z === d - 1;
			if (!edge) {
				if (f > 0) dr.set(x, yb, z, s.floor);
				continue;
			}
			const corner = (x === 0 || x === w - 1) && (z === 0 || z === d - 1);
			for (let y = yb + 1; y <= yb + fh; y++) dr.set(x, y, z, corner ? s.trim : y === yb + 2 || y === yb + 3 ? glass : wall);
		}
		dr.set(3, yb + 3, 4, F.lamp);
		dr.set(9, yb + 3, 4, F.lamp);
	}
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n: floors, fh, rooms: 'office' });
	const top = floors * fh;
	dr.box(0, top, 0, w - 1, top, d - 1, wall);
	for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) if (x === 0 || z === 0 || x === w - 1 || z === d - 1) dr.set(x, top + 1, z, s.trim);
	for (const [x, z] of [[3, 3], [8, 4]]) dr.box(x, top + 1, z, x + 1, top + 2, z + 1, 'iron_block');
	entrance(dr, s, 5, 3, 3);
	return dr.finish('office', w, d, 6);
}

/** An apartment building: 9 × 9 of brick, 5–7 floors of 3, windows, balconies on the front, a water tower on top. */
export function apartment(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 9, d = 9, fh = 3, floors = 5 + Math.floor(rng() * 3);
	const brick = pick(rng, s.brick), glass = pick(rng, s.glass);
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);
	for (let f = 0; f < floors; f++) {
		const yb = f * fh;
		for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
			const edge = x === 0 || z === 0 || x === w - 1 || z === d - 1;
			if (!edge) {
				if (f > 0) dr.set(x, yb, z, s.floor);
				continue;
			}
			const corner = (x === 0 || x === w - 1) && (z === 0 || z === d - 1);
			for (let y = yb + 1; y <= yb + fh; y++) {
				const win = !corner && y === yb + 2 && ((x === 0 || x === w - 1) ? z % 2 === 0 : x % 2 === 0);
				dr.set(x, y, z, corner ? s.trim : win ? glass : brick);
			}
		}
		dr.set(4, yb + fh - 1, 4, F.lamp);
		// A balcony on each upper floor: a floor and a rail sticking out of the front.
		if (f > 0) for (const bx of [2, 6]) {
			dr.set(bx, yb, -1, s.trim);
			dr.set(bx, yb + 1, -1, 'iron_bars');
			dr.clear(bx, yb + 1, 0);
			dr.clear(bx, yb + 2, 0);
		}
	}
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n: floors, fh, rooms: 'apartment' });
	const top = floors * fh;
	dr.box(0, top, 0, w - 1, top, d - 1, s.trim);
	// The water tower: four posts and a wooden tank.
	for (const [x, z] of [[5, 5], [7, 5], [5, 7], [7, 7]]) for (let y = top + 1; y <= top + 2; y++) dr.set(x, y, z, 'spruce_log');
	dr.box(5, top + 3, 5, 7, top + 5, 7, 'spruce_planks');
	dr.set(6, top + 6, 6, 'spruce_planks');
	entrance(dr, s, 4, 1, 2);
	return dr.finish('apartment', w, d, 4);
}

/** A mansion: 13 × 11, two storeys, a porch with pillars, tall windows, a pitched roof with two chimneys. */
export function mansion(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 13, d = 11, h = 8, dx = 6;
	const wall = pick(rng, s.concrete), roof = pick(rng, s.roofs);
	const dr = new Draft();
	for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
		const edge = x === 0 || z === 0 || x === w - 1 || z === d - 1;
		dr.set(x, 0, z, edge ? s.foundation : s.floor);
		if (!edge) {
			dr.set(x, 4, z, s.floor);
			continue;
		}
		const corner = (x === 0 || x === w - 1) && (z === 0 || z === d - 1);
		for (let y = 1; y <= h; y++) dr.set(x, y, z, corner ? s.trim : y === 4 ? s.trim : wall);
	}
	for (const z of [2, 5, 8]) for (const x of [0, w - 1]) {
		windowAt(dr, s, x, 2, z, 2, 'glass');
		windowAt(dr, s, x, 6, z, 2, 'glass');
	}
	for (const x of [2, 4, 8, 10]) {
		windowAt(dr, s, x, 2, 0, 2, 'glass');
		windowAt(dr, s, x, 6, 0, 2, 'glass');
		windowAt(dr, s, x, 6, d - 1, 2, 'glass');
	}
	gableX(dr, w, d, h, roof, wall);
	door(dr, s, dx);
	dr.clear(dx, 3, 0);
	// The porch: two pillars and a little roof over the door.
	for (const x of [dx - 2, dx + 2]) for (let y = 1; y <= 3; y++) dr.set(x, y, -2, s.trim);
	for (let x = dx - 2; x <= dx + 2; x++) for (const z of [-1, -2]) dr.set(x, 4, z, s.trim);
	dr.set(dx, 0, -1, s.sidewalk);
	dr.set(dx, 0, -2, s.sidewalk);
	// Inside: living room downstairs, bedrooms upstairs.
	dr.set(2, 1, 8, 'red_wool');
	dr.set(3, 1, 8, 'red_wool');
	dr.set(2, 1, 2, F.shelf);
	dr.set(3, 1, 2, F.shelf);
	dr.set(9, 1, 2, F.table);
	dr.set(10, 1, 2, F.stove);
	// Bedrooms upstairs, and the stairs up to them.
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n: 2, fh: 4, rooms: 'apartment', roomsFrom: 1, stair: { x: 8, z: 8 } });
	dr.set(6, 3, 5, F.lamp);
	dr.set(6, 7, 5, F.lamp);
	const top = roofTop(dr);
	chimney(dr, 1, 5, top - 1, 'bricks');
	chimney(dr, w - 2, 5, top - 1, 'bricks');
	return dr.finish('mansion', w, d, dx);
}

/** A park: 17 × 17, a hedge with gaps, crossing paths, a fountain in the middle, four trees, benches and lamps. */
export function park(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const n = 17, c = 8;
	const dr = new Draft();
	for (let i = 0; i < n; i++) {
		dr.set(c, 0, i, 'gravel');
		dr.set(i, 0, c, 'gravel');
		for (const [x, z] of [[i, 0], [i, n - 1], [0, i], [n - 1, i]]) if (i !== c) dr.set(x, 1, z, s.leaves);
	}
	// The fountain.
	for (let x = c - 2; x <= c + 2; x++) for (let z = c - 2; z <= c + 2; z++) {
		const rim = x === c - 2 || x === c + 2 || z === c - 2 || z === c + 2;
		dr.set(x, 0, z, rim ? s.trim : s.water);
		if (rim) dr.set(x, 1, z, s.trim);
	}
	for (let y = 1; y <= 2; y++) dr.set(c, y, c, s.trim);
	dr.set(c, 3, c, s.water);
	// Trees.
	const trunk = pick(rng, ['oak_log', 'birch_log', 'oak_log']);
	for (const [tx, tz] of [[4, 4], [12, 4], [4, 12], [12, 12]]) {
		for (let y = 1; y <= 4; y++) dr.set(tx, y, tz, trunk);
		for (let x = tx - 1; x <= tx + 1; x++) for (let z = tz - 1; z <= tz + 1; z++) for (let y = 4; y <= 5; y++) if (x !== tx || z !== tz || y === 5) dr.set(x, y, z, s.leaves);
		dr.set(tx, 6, tz, s.leaves);
	}
	// Benches and lamps along the paths.
	for (const [x, z] of [[c - 4, c - 1], [c + 4, c + 1], [c - 1, c + 4], [c + 1, c - 4]]) dr.set(x, 1, z, 'spruce_planks');
	for (const [x, z] of [[c - 1, 2], [c + 1, n - 3], [2, c + 1], [n - 3, c - 1]]) {
		dr.set(x, 1, z, s.post);
		dr.set(x, 2, z, s.post);
		dr.set(x, 3, z, s.light);
	}
	return dr.finish('park', n, n, null);
}

/** Any building, village or city. */
export function anyBlueprint(kind: BuildingKind, s: TownStyle, seed: number): Blueprint {
	if (!isCityKind(kind)) return blueprint(kind, s, seed);
	const c = s as CityStyle;
	switch (kind) {
		case 'skyscraper': return skyscraper(c, seed);
		case 'office': return office(c, seed);
		case 'apartment': return apartment(c, seed);
		case 'mansion': return mansion(c, seed);
		case 'park': return park(c, seed);
		default: return landmark(kind, c, seed);
	}
}
