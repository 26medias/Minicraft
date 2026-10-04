/**
 * The town's buildings as blueprints: pure functions of a style and a seed. Local frame: x across the front, z from
 * the front (z = 0, the door side, facing −z: the street) to the back, y up from the floor layer (y = 0 replaces the
 * ground's top block). Cells may stick out by one (roof eaves, flower boxes, the door path at z = −1 and −2). Every
 * cell of the blueprint's box that is not listed is meant to be air (doors, rooms, the space under the eaves).
 */
import { FURNITURE as F, type TownStyle } from './styles.data.js';

export type BuildingKind = 'house' | 'house_big' | 'blacksmith' | 'library' | 'church' | 'farm' | 'stall' | 'well'
	| 'skyscraper' | 'office' | 'apartment' | 'mansion' | 'park'
	| 'supertall' | 'round_tower' | 'hotel' | 'hospital' | 'fire_station' | 'school' | 'city_hall' | 'mall' | 'stadium';

export interface Blueprint {
	kind: BuildingKind;
	/** The walls' footprint (x 0..w−1, z 0..d−1); the box below includes eaves and the door path. */
	w: number; d: number;
	cells: Map<string, string>;
	box: { x0: number; x1: number; y1: number; z0: number; z1: number };
	/** The door's x on the front wall (z = 0), or null for a building with no door (farm, stall, well). */
	doorX: number | null;
}

export const BUILDING_NAMES: Readonly<Record<BuildingKind, string>> = {
	house: 'a cottage', house_big: 'a family house', blacksmith: "the blacksmith's forge", library: 'the library',
	church: 'the church with its bell tower', farm: 'a farm field', stall: 'a market stall', well: 'the village well',
	skyscraper: 'a skyscraper', office: 'an office tower', apartment: 'an apartment building', mansion: 'a big mansion', park: 'a city park',
	supertall: 'a supertall tower', round_tower: 'a round glass tower', hotel: 'a hotel with a rooftop pool', hospital: 'the hospital',
	fire_station: 'the fire station', school: 'the school', city_hall: 'the city hall', mall: 'a shopping mall', stadium: 'the stadium',
};

const k3 = (x: number, y: number, z: number) => `${x},${y},${z}`;

/** A seeded generator (mulberry32): the same seed always draws the same building. */
export function seeded(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export class Draft {
	readonly cells = new Map<string, string>();
	set(x: number, y: number, z: number, b: string): void {
		this.cells.set(k3(x, y, z), b);
	}
	clear(x: number, y: number, z: number): void {
		this.cells.delete(k3(x, y, z));
	}
	has(x: number, y: number, z: number): boolean {
		return this.cells.has(k3(x, y, z));
	}
	box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, b: string): void {
		for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) this.set(x, y, z, b);
	}
	finish(kind: BuildingKind, w: number, d: number, doorX: number | null): Blueprint {
		let x0 = Infinity, x1 = -Infinity, y1 = 0, z0 = Infinity, z1 = -Infinity;
		for (const k of this.cells.keys()) {
			const [x, y, z] = k.split(',').map(Number);
			x0 = Math.min(x0, x); x1 = Math.max(x1, x); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
		}
		return { kind, w, d, cells: this.cells, box: { x0, x1, y1, z0, z1 }, doorX };
	}
}

export const pick = <T>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length) % xs.length];

/** Floor (foundation ring, floor inside) and walls with log corners, from y = 1 to `h`. */
export function shell(dr: Draft, s: TownStyle, w: number, d: number, h: number, wall: string, beam: boolean): void {
	for (let x = 0; x < w; x++) {
		for (let z = 0; z < d; z++) {
			const edge = x === 0 || z === 0 || x === w - 1 || z === d - 1;
			dr.set(x, 0, z, edge ? s.foundation : s.floor);
			if (!edge) continue;
			const corner = (x === 0 || x === w - 1) && (z === 0 || z === d - 1);
			for (let y = 1; y <= h; y++) dr.set(x, y, z, corner || (beam && y === h) ? s.frame : wall);
		}
	}
}

/** A door two blocks high on the front wall, and the path from it to the street (z = −1, −2). */
export function door(dr: Draft, s: TownStyle, x: number): void {
	dr.clear(x, 1, 0);
	dr.clear(x, 2, 0);
	dr.set(x, 0, 0, s.floor);
	dr.set(x, 0, -1, s.road);
	dr.set(x, 0, -2, s.road);
}

/** A window `tall` blocks high at (x, y, z) on a wall. */
export function windowAt(dr: Draft, s: TownStyle, x: number, y: number, z: number, tall = 1, glass = s.window): void {
	for (let i = 0; i < tall; i++) dr.set(x, y + i, z, glass);
}

/**
 * A pitched roof over walls of height `h`, the ridge along x (eaves over the front and the back): rows of roof
 * blocks stepping up one per row, one block of overhang all round, the gable ends filled with `gableWall`.
 */
export function gableX(dr: Draft, w: number, d: number, h: number, roof: string, gableWall: string): void {
	for (let i = 0; ; i++) {
		const zf = -1 + i, zb = d - i;
		if (zf > zb) break;
		const y = h + i;
		for (let x = -1; x <= w; x++) {
			dr.set(x, y, zf, roof);
			dr.set(x, y, zb, roof);
		}
		if (i >= 1) for (let z = zf + 1; z < zb; z++) {
			dr.set(0, y, z, gableWall);
			dr.set(w - 1, y, z, gableWall);
		}
	}
}

/** The same with the ridge along z (gable ends on the front and the back), from z = `zFrom` to the back. */
function gableZ(dr: Draft, w: number, d: number, h: number, roof: string, gableWall: string, zFrom = 0): void {
	for (let i = 0; ; i++) {
		const xl = -1 + i, xr = w - i;
		if (xl > xr) break;
		const y = h + i;
		for (let z = zFrom; z <= d; z++) {
			dr.set(xl, y, z, roof);
			dr.set(xr, y, z, roof);
		}
		if (i >= 1) for (let x = xl + 1; x < xr; x++) {
			dr.set(x, y, d - 1, gableWall);
			if (zFrom === 0) dr.set(x, y, 0, gableWall);
		}
	}
}

/** A flat roof with a low parapet (desert houses). */
export function flatRoof(dr: Draft, w: number, d: number, h: number, roof: string, rim: string): void {
	dr.box(0, h + 1, 0, w - 1, h + 1, d - 1, roof);
	for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
		const edge = x === 0 || z === 0 || x === w - 1 || z === d - 1;
		if (edge && (x + z) % 2 === 0) dr.set(x, h + 2, z, rim);
	}
}

function roofFor(dr: Draft, s: TownStyle, rng: () => number, w: number, d: number, h: number, wall: string): void {
	if (s.roofKind === 'flat') flatRoof(dr, w, d, h, pick(rng, s.roofs), s.frame);
	else gableX(dr, w, d, h, pick(rng, s.roofs), wall);
}

/** A chimney from y = 1 at (x, z) to two above the roof's top. */
export function chimney(dr: Draft, x: number, z: number, top: number, b: string): void {
	for (let y = 1; y <= top + 2; y++) dr.set(x, y, z, b);
}

/** Flower boxes (leaf blocks) under the two front windows. */
function flowerBoxes(dr: Draft, xs: readonly number[]): void {
	for (const x of xs) dr.set(x, 1, -1, 'flowering_azalea_leaves');
}

export function roofTop(dr: Draft): number {
	let top = 0;
	for (const k of dr.cells.keys()) top = Math.max(top, Number(k.split(',')[1]));
	return top;
}

/** A cottage: 7 × 7, a bed, a crafting table, a furnace, a chest and a lamp; pitched (or flat) roof. */
export function house(s: TownStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 7, d = 7, h = 4, dx = 3;
	const dr = new Draft();
	const wall = rng() < 0.25 ? s.stone : s.wall;
	shell(dr, s, w, d, h, wall, rng() < 0.6);
	door(dr, s, dx);
	for (const x of [1, 5]) windowAt(dr, s, x, 2, 0);
	for (const z of [2, 4]) {
		windowAt(dr, s, 0, 2, z);
		windowAt(dr, s, w - 1, 2, z);
	}
	windowAt(dr, s, 3, 2, d - 1);
	roofFor(dr, s, rng, w, d, h, wall);
	// Inside: the bed against the back wall, the kitchen in the other corner.
	const left = rng() < 0.5;
	const bx = left ? 1 : 5, kx = left ? 5 : 1;
	dr.set(bx, 1, 5, F.bedHead);
	dr.set(bx, 1, 4, F.bedFoot);
	dr.set(kx, 1, 5, F.table);
	dr.set(kx, 1, 4, F.stove);
	dr.set(3 + (left ? 1 : -1), 1, 5, F.chest);
	dr.set(3, h, 3, F.lamp);
	if (s.roofKind === 'gable' && rng() < 0.6) chimney(dr, kx, 4, roofTop(dr) - 1, s.foundation);
	if (rng() < 0.6) flowerBoxes(dr, [1, 5]);
	return dr.finish('house', w, d, dx);
}

/** A family house: 9 × 7, two beds, a kitchen, a bookshelf, two lamps. */
export function houseBig(s: TownStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 9, d = 7, h = rng() < 0.4 ? 5 : 4, dx = 4;
	const dr = new Draft();
	const wall = rng() < 0.25 ? s.stone : s.wall;
	shell(dr, s, w, d, h, wall, true);
	// Posts in the middle of the long walls.
	for (let y = 1; y <= h; y++) {
		dr.set(4, y, d - 1, s.frame);
	}
	door(dr, s, dx);
	for (const x of [1, 2, 6, 7]) windowAt(dr, s, x, 2, 0, h >= 5 ? 2 : 1);
	for (const x of [2, 6]) windowAt(dr, s, x, 2, d - 1, h >= 5 ? 2 : 1);
	for (const z of [2, 4]) {
		windowAt(dr, s, 0, 2, z, 2);
		windowAt(dr, s, w - 1, 2, z, 2);
	}
	roofFor(dr, s, rng, w, d, h, wall);
	dr.set(1, 1, 5, F.bedHead);
	dr.set(1, 1, 4, F.bedFoot);
	dr.set(7, 1, 5, F.bedHead);
	dr.set(7, 1, 4, F.bedFoot);
	dr.set(3, 1, 5, F.table);
	dr.set(5, 1, 5, F.stove);
	dr.set(6, 1, 5, F.chest);
	dr.set(2, 1, 5, F.shelf);
	dr.set(2, h, 3, F.lamp);
	dr.set(6, h, 3, F.lamp);
	if (s.roofKind === 'gable') chimney(dr, 5, 5, roofTop(dr) - 1, s.foundation);
	if (rng() < 0.7) flowerBoxes(dr, [2, 6]);
	return dr.finish('house_big', w, d, dx);
}

/** The blacksmith: 9 × 7 of stone, an open workshop on the left (forge, anvil, smithing table), a room on the right. */
export function blacksmith(s: TownStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 9, d = 7, h = 4, dx = 6;
	const dr = new Draft();
	shell(dr, s, w, d, h, s.stone, true);
	for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) dr.set(x, 0, z, s.foundation);
	// The workshop: open on the front between two posts, and the wall between it and the room.
	for (let x = 1; x <= 3; x++) for (let y = 1; y <= 3; y++) dr.clear(x, y, 0);
	for (let y = 1; y <= 3; y++) dr.set(0, y, 0, s.frame);
	for (let z = 1; z < d - 1; z++) for (let y = 1; y <= h; y++) dr.set(4, y, z, s.stone);
	dr.clear(4, 1, 3);
	dr.clear(4, 2, 3);
	door(dr, s, dx);
	dr.set(2, 0, -1, s.road);
	dr.set(2, 0, -2, s.road);
	windowAt(dr, s, w - 1, 2, 3, 2);
	windowAt(dr, s, 7, 2, 0);
	windowAt(dr, s, 6, 2, d - 1);
	// The forge in the back corner, glowing, with its chimney; the anvil and the smithing table in front of it.
	dr.set(1, 1, 5, F.forge);
	dr.set(2, 1, 5, F.forge);
	dr.set(3, 1, 5, F.blast);
	dr.set(1, 1, 3, F.anvil);
	dr.set(3, 1, 2, F.smith);
	dr.set(5, 1, 5, F.chest);
	dr.set(7, 1, 5, F.stove);
	dr.set(7, 1, 1, F.chest);
	dr.set(6, h, 3, F.lamp);
	roofFor(dr, s, rng, w, d, h, s.stone);
	chimney(dr, 1, 5, roofTop(dr) - 1, 'bricks');
	dr.set(1, 1, 5, F.forge);
	return dr.finish('blacksmith', w, d, dx);
}

/** The library: 9 × 9, tall windows, bookshelves along the walls, a map table. */
export function library(s: TownStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 9, d = 9, h = 5, dx = 4;
	const dr = new Draft();
	shell(dr, s, w, d, h, s.wall, true);
	for (let y = 1; y <= h; y++) for (const x of [2, 6]) dr.set(x, y, 0, s.frame);
	door(dr, s, dx);
	for (const x of [1, 3, 5, 7]) windowAt(dr, s, x, 2, 0, 2);
	for (const z of [2, 4, 6]) {
		windowAt(dr, s, 0, 2, z, 2);
		windowAt(dr, s, w - 1, 2, z, 2);
	}
	roofFor(dr, s, rng, w, d, h, s.wall);
	for (let z = 2; z <= 7; z++) for (let y = 1; y <= 3; y++) {
		if (z % 2 === 1) {
			dr.set(1, y, z, F.shelf);
			dr.set(7, y, z, F.shelf);
		}
	}
	for (let x = 1; x <= 7; x++) for (let y = 1; y <= 3; y++) if (x !== 4) dr.set(x, y, 7, F.shelf);
	dr.set(4, 1, 6, F.cartography);
	dr.set(3, 1, 4, F.table);
	dr.set(5, 1, 4, F.loom);
	dr.set(4, h, 2, F.lamp);
	dr.set(4, h, 5, F.lamp);
	return dr.finish('library', w, d, dx);
}

/** The church: a bell tower on the front (5 × 5, a gold bell, a lamp on its spire) and a nave behind it (7 × 11). */
export function church(s: TownStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 7, d = 12, h = 6, dx = 3;
	const dr = new Draft();
	const roof = pick(rng, s.roofs);
	// The nave, z = 4..11.
	for (let x = 0; x < w; x++) for (let z = 4; z < d; z++) {
		const edge = x === 0 || x === w - 1 || z === d - 1;
		dr.set(x, 0, z, edge ? s.foundation : s.stone);
		if (!edge) continue;
		const corner = (x === 0 || x === w - 1) && z === d - 1;
		for (let y = 1; y <= h; y++) dr.set(x, y, z, corner ? s.frame : s.stone);
	}
	for (const z of [6, 8, 10]) for (const x of [0, w - 1]) windowAt(dr, s, x, 2, z, 3, z === 8 ? F.glassB : F.glassA);
	windowAt(dr, s, 3, 3, d - 1, 2, F.glassA);
	if (s.roofKind === 'flat') flatRoof(dr, w, d, h, roof, s.frame);
	else gableZ(dr, w, d, h, roof, s.stone, 4);
	// The tower, x = 1..5, z = 0..4, walls to y = 11, a bell chamber open on four sides, a spire.
	const th = 11;
	for (let x = 1; x <= 5; x++) for (let z = 0; z <= 4; z++) {
		const edge = x === 1 || x === 5 || z === 0 || z === 4;
		dr.set(x, 0, z, edge ? s.foundation : s.stone);
		if (!edge) {
			for (let y = 1; y <= th + 1; y++) dr.clear(x, y, z);
			continue;
		}
		const corner = (x === 1 || x === 5) && (z === 0 || z === 4);
		for (let y = 1; y <= th; y++) dr.set(x, y, z, corner ? s.frame : s.stone);
	}
	for (const [x, z] of [[3, 0], [3, 4], [1, 2], [5, 2]] as const) for (let y = 9; y <= 10; y++) dr.clear(x, y, z);
	dr.box(1, th + 1, 0, 5, th + 1, 4, roof);
	dr.box(2, th + 2, 1, 4, th + 2, 3, roof);
	dr.set(3, th + 3, 2, roof);
	dr.set(3, th + 4, 2, F.lamp);
	dr.set(3, 9, 2, F.bell);
	dr.set(3, 10, 2, s.frame);
	dr.set(3, 11, 2, s.frame);
	// Door through the tower into the nave.
	door(dr, s, dx);
	dr.clear(3, 1, 4);
	dr.clear(3, 2, 4);
	windowAt(dr, s, 3, 5, 0, 2, F.glassA);
	// Pews, the altar, lamps.
	for (const z of [6, 7, 8]) for (const x of [1, 2, 4, 5]) dr.set(x, 1, z, F.pew);
	dr.set(3, 1, 10, F.altar);
	dr.set(2, 1, 10, F.lamp);
	dr.set(4, 1, 10, F.lamp);
	dr.set(3, h, 7, F.lamp);
	return dr.finish('church', w, d, dx);
}

/** A farm field: 9 × 7, a log border, a blue channel down the middle, rows of crops (pumpkins, melons, hay). */
export function farm(s: TownStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 9, d = 7;
	const dr = new Draft();
	const crops = [pick(rng, s.crops), pick(rng, s.crops)];
	for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
		const edge = x === 0 || z === 0 || x === w - 1 || z === d - 1;
		if (edge) dr.set(x, 0, z, s.frame);
		else if (z === 3) dr.set(x, 0, z, s.water);
		else {
			dr.set(x, 0, z, s.soil);
			if (x % 2 === 1) dr.set(x, 1, z, crops[z < 3 ? 0 : 1]);
		}
	}
	for (const [x, z] of [[0, 0], [w - 1, 0], [0, d - 1], [w - 1, d - 1]]) dr.set(x, 1, z, s.post);
	dr.set(0, 2, 0, s.light);
	dr.set(w - 1, 2, 0, s.light);
	dr.set(w - 1, 1, d - 1, F.hay);
	dr.set(w - 1, 2, d - 1, F.hay);
	return dr.finish('farm', w, d, null);
}

/** A market stall: 5 × 3, a wooden platform, four posts, a striped awning, a counter of barrels and hay. */
export function stall(s: TownStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 5, d = 3;
	const dr = new Draft();
	const a = pick(rng, s.awnings);
	const b = s.awnings.find((x) => x !== a) ?? 'white_wool';
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);
	for (const [x, z] of [[0, 0], [w - 1, 0], [0, d - 1], [w - 1, d - 1]]) for (let y = 1; y <= 2; y++) dr.set(x, y, z, s.post);
	for (let x = -1; x <= w; x++) for (let z = -1; z <= d; z++) dr.set(x, 3, z, (x + 2) % 2 === 0 ? a : b);
	dr.set(1, 1, 0, F.chest);
	dr.set(2, 1, 0, pick(rng, s.crops));
	dr.set(3, 1, 0, F.hay);
	dr.set(2, 2, 2, s.light);
	return dr.finish('stall', w, d, null);
}

/** The well in the plaza: 5 × 5, a stone rim around blue "water", four posts and a roof with a lamp. */
export function well(s: TownStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const n = 5;
	const dr = new Draft();
	const roof = pick(rng, s.roofs);
	for (let x = 0; x < n; x++) for (let z = 0; z < n; z++) {
		const edge = x === 0 || z === 0 || x === n - 1 || z === n - 1;
		dr.set(x, 0, z, edge ? s.foundation : s.water);
		if (edge) dr.set(x, 1, z, s.foundation);
	}
	for (const [x, z] of [[0, 0], [n - 1, 0], [0, n - 1], [n - 1, n - 1]]) for (let y = 2; y <= 3; y++) dr.set(x, y, z, s.post);
	dr.box(0, 4, 0, n - 1, 4, n - 1, roof);
	dr.set(2, 4, 2, s.light);
	dr.set(2, 5, 2, roof);
	return dr.finish('well', n, n, null);
}

export function blueprint(kind: BuildingKind, s: TownStyle, seed: number): Blueprint {
	switch (kind) {
		case 'house': return house(s, seed);
		case 'house_big': return houseBig(s, seed);
		case 'blacksmith': return blacksmith(s, seed);
		case 'library': return library(s, seed);
		case 'church': return church(s, seed);
		case 'farm': return farm(s, seed);
		case 'stall': return stall(s, seed);
		case 'well': return well(s, seed);
		default: throw new Error(`${kind} is a city building: use cityBlueprint`);
	}
}
