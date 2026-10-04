/**
 * The city's big and civic buildings, as blueprints (same frame as blueprints.ts: x across the front, z from the front
 * (z = 0, the street side) to the back, y up from the ground floor; the door path at z = −1, −2). Everything fits a
 * city block (19 × 19, so at most 17 deep behind the path) and stays under ~100 high.
 */
import { Draft, pick, seeded, type Blueprint } from './blueprints.js';
import { FURNITURE as F, type CityStyle } from './styles.data.js';

export type LandmarkKind = 'supertall' | 'round_tower' | 'hotel' | 'hospital' | 'fire_station' | 'school' | 'city_hall' | 'mall' | 'stadium';
export const LANDMARK_KINDS: readonly LandmarkKind[] = ['supertall', 'round_tower', 'hotel', 'hospital', 'fire_station', 'school', 'city_hall', 'mall', 'stadium'];
export const LANDMARK_NAMES: Readonly<Record<LandmarkKind, string>> = {
	supertall: 'a supertall tower', round_tower: 'a round glass tower', hotel: 'a hotel with a rooftop pool', hospital: 'the hospital',
	fire_station: 'the fire station', school: 'the school', city_hall: 'the city hall', mall: 'a shopping mall', stadium: 'the stadium',
};

/** The tallest a blueprint may be: the world ends at 256, and cities stand around 120–140. */
export const MAX_HEIGHT = 100;

const edge = (x: number, z: number, w: number, d: number) => x === 0 || z === 0 || x === w - 1 || z === d - 1;

/** A front entrance `n` wide from x, `h` high, and its path to the street. */
function entrance(dr: Draft, s: CityStyle, x: number, n: number, h: number, floor = s.floor): void {
	for (let i = 0; i < n; i++) {
		for (let y = 1; y <= h; y++) dr.clear(x + i, y, 0);
		dr.set(x + i, 0, 0, floor);
		dr.set(x + i, 0, -1, s.sidewalk);
		dr.set(x + i, 0, -2, s.sidewalk);
	}
}

/** Floors of a box building: walls by `wallAt(x, z, yInFloor, floor)`, a slab inside at every floor line. */
function floors(dr: Draft, s: CityStyle, x0: number, z0: number, w: number, d: number, base: number, n: number, fh: number, wallAt: (x: number, z: number, y: number, f: number) => string | null): void {
	for (let f = 0; f < n; f++) {
		const yb = base + f * fh;
		for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
			if (!edge(x, z, w, d)) {
				if (yb > 0) dr.set(x0 + x, yb, z0 + z, s.floor);
				continue;
			}
			for (let y = 1; y <= fh; y++) {
				const b = wallAt(x, z, y, f);
				if (b) dr.set(x0 + x, yb + y, z0 + z, b);
				else dr.clear(x0 + x, yb + y, z0 + z);
			}
		}
		if (f % 2 === 1) dr.set(x0 + Math.floor(w / 2), yb + fh - 1, z0 + Math.floor(d / 2), F.lamp);
	}
}

const corner = (x: number, z: number, w: number, d: number) => (x === 0 || x === w - 1) && (z === 0 || z === d - 1);

export type RoomKind = 'apartment' | 'hotel' | 'office' | 'hospital' | 'school' | 'none';

export interface InteriorOpts {
	/** The outer box of the floors (walls included), in the blueprint's frame. */
	x0: number; z0: number; w: number; d: number;
	/** The floor layer of the first floor, the number of floors and their height. */
	base: number; n: number; fh: number;
	rooms: RoomKind;
	/** Floors below this one get no rooms (garages, shops, an open lobby). Default 0 with a lobby (no front rooms) on floor 0. */
	roomsFrom?: number;
	/** The stairs' first step (x, then 2 wide in z from z), default the back-left corner inside. */
	stair?: { x: number; z: number };
	/** Stairs on the top floor too (up into a tier above). */
	up?: boolean;
}

/**
 * Rooms and stairs inside a box of floors (Noah wanted to walk into the buildings): on each floor a corridor across
 * the middle, rooms in front and behind it (walls with a doorway each, furniture by kind), the ground floor's front
 * left open as a lobby; and stairs of full blocks (one jump each) climbing fh − 1 steps along x, 2 wide, with the
 * floor above cut open over them. The stairs, their headroom and the landing are cleared last, so nothing blocks them.
 */
export function interior(dr: Draft, o: InteriorOpts): void {
	const ix0 = o.x0 + 1, ix1 = o.x0 + o.w - 2, iz0 = o.z0 + 1, iz1 = o.z0 + o.d - 2;
	const L = o.fh - 1;
	const sx = o.stair?.x ?? ix0, sz = o.stair?.z ?? iz1 - 1;
	// x = sx: the open cell you step up from; sx + 1 .. sx + L: the steps; sx + L + 1: the landing on the floor above.
	const inStairs = (x: number, z: number) => x >= sx && x <= sx + L + 1 && z >= sz && z <= sz + 1;
	const deep = iz1 - iz0 >= 4;
	const zc = iz0 + Math.floor((iz1 - iz0) / 2);
	const zf = zc - 1, zb = zc + 1;
	const RW = 4;
	const steps: Array<[number, number, number]> = [];
	const clear: Array<[number, number, number]> = [];
	for (let f = 0; f < o.n; f++) {
		const yb = o.base + f * o.fh;
		const wall = (x: number, z: number) => {
			if (inStairs(x, z)) return;
			for (let y = yb + 1; y < yb + o.fh; y++) dr.set(x, y, z, 'white_concrete');
		};
		// Doorways the height of the wall: room to jump onto a step or a bed just inside.
		const door = (x: number, z: number) => {
			for (let y = yb + 1; y < yb + o.fh; y++) dr.clear(x, y, z);
		};
		if (o.rooms !== 'none' && deep && f >= (o.roomsFrom ?? 0)) {
			const lobby = f === 0 && o.roomsFrom === undefined;
			// The corridor's walls, and the walls between rooms.
			for (let x = ix0; x <= ix1; x++) {
				if (!lobby) wall(x, zf);
				wall(x, zb);
			}
			const cuts: number[] = [];
			for (let x = ix0 + RW; x < ix1; x += RW) cuts.push(x);
			for (const x of cuts) {
				if (!lobby) for (let z = iz0; z < zf; z++) wall(x, z);
				for (let z = zb + 1; z <= iz1; z++) wall(x, z);
			}
			// One doorway per room, and its furniture against the outer wall.
			const edges = [ix0 - 1, ...cuts, ix1 + 1];
			for (let i = 0; i + 1 < edges.length; i++) {
				const a = edges[i] + 1, b = edges[i + 1] - 1;
				if (b < a) continue;
				const m = Math.floor((a + b) / 2);
				if (!lobby) door(m, zf);
				// The room with the stairs opens right in front of their first step.
				door(sz > zc && a <= sx && sx <= b ? sx : m, zb);
				if (!lobby) furnish(dr, o.rooms, a, b, iz0, 1, yb + 1, f);
				if (!inStairs(b, iz1) && !inStairs(a, iz1)) furnish(dr, o.rooms, a, b, iz1, -1, yb + 1, f);
			}
		}
		if (f < o.n - 1 || o.up) {
			// Floors of 4 or more: 2 wide, each flight right above the last. Floors of 3 are too low for that: 1 wide,
			// zig-zagging, each flight starting where the one below arrives, in the other row and the other way.
			const zig = o.fh < 4;
			const back = zig && f % 2 === 1;
			const rows = zig ? [back ? 1 : 0] : [0, 1];
			const at = (i: number) => (back ? sx + L + 1 - i : sx + i); // i = 0: where you step up from; L + 1: the landing
			for (const dz of rows) {
				const z = sz + dz;
				for (let y = yb + 1; y <= yb + 3; y++) clear.push([at(0), y, z]);
				for (let i = 1; i <= L; i++) {
					steps.push([at(i), yb + i, z]);
					for (let y = yb + i + 1; y <= yb + o.fh + 2; y++) clear.push([at(i), y, z]);
				}
				for (let y = yb + o.fh + 1; y <= yb + o.fh + 3; y++) clear.push([at(L + 1), y, z]);
			}
		}
	}
	for (const [x, y, z] of clear) dr.clear(x, y, z);
	for (const [x, y, z] of steps) dr.set(x, y, z, 'polished_andesite');
}

/** Furniture against a room's outer wall (row z, facing `dir` into the room), from x = a to b. */
function furnish(dr: Draft, kind: RoomKind, a: number, b: number, z: number, dir: number, y: number, f: number): void {
	switch (kind) {
		case 'apartment':
			if (f % 2 === 0) {
				dr.set(a, y, z, F.bedHead);
				dr.set(a, y, z + dir, F.bedFoot);
				dr.set(b, y, z, F.chest);
			} else {
				dr.set(a, y, z, F.table);
				dr.set(Math.min(a + 1, b), y, z, F.stove);
				dr.set(b, y, z, F.chest);
			}
			break;
		case 'hotel':
			dr.set(a, y, z, F.bedHead);
			dr.set(a, y, z + dir, F.bedFoot);
			if (b > a) dr.set(b, y, z, F.lamp);
			break;
		case 'office':
			dr.set(a, y, z, F.table);
			if (b > a) dr.set(b, y, z, F.shelf);
			break;
		case 'hospital':
			dr.set(a, y, z, F.bedHead);
			dr.set(a, y, z + dir, F.bedFoot);
			if (b > a) dr.set(b, y, z, 'white_concrete');
			break;
		case 'school':
			for (let x = a; x <= b; x += 2) dr.set(x, y, z + dir, F.table);
			break;
		case 'none':
			break;
	}
}

/** A supertall: a 15 × 15 two-storey podium, a 9 × 9 glass shaft of 14–18 floors, a crown and a spire. */
export function supertall(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 15, d = 15;
	const glass = pick(rng, s.glass), wall = pick(rng, s.concrete);
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);
	floors(dr, s, 0, 0, w, d, 0, 2, 5, (x, z, y) => (corner(x, z, w, d) || x % 5 === 0 || z % 5 === 0 ? s.trim : y === 5 ? wall : glass));
	dr.box(0, 10, 0, w - 1, 10, d - 1, wall);
	// The shaft: columns at its corners and middles, glass between, a band every 2 floors.
	const n = 14 + Math.floor(rng() * 5), fh = 4, x0 = 3, base = 10;
	floors(dr, s, x0, x0, 9, 9, base, n, fh, (x, z, y, f) => (corner(x, z, 9, 9) || x === 4 || z === 4 ? s.trim : y === fh && f % 2 === 1 ? wall : glass));
	let top = base + n * fh;
	dr.box(x0, top, x0, x0 + 8, top, x0 + 8, wall);
	// The crown: 7 × 7 then 5 × 5 of glass, then the spire with a beacon.
	floors(dr, s, 4, 4, 7, 7, top, 1, 4, (x, z) => (corner(x, z, 7, 7) ? s.trim : glass));
	top += 4;
	dr.box(4, top, 4, 10, top, 10, s.trim);
	floors(dr, s, 5, 5, 5, 5, top, 1, 3, (x, z) => (corner(x, z, 5, 5) ? s.trim : glass));
	top += 3;
	dr.box(5, top, 5, 9, top, 9, s.trim);
	const spire = Math.min(10, MAX_HEIGHT - top - 1);
	for (let y = top + 1; y < top + spire; y++) dr.set(7, y, 7, 'iron_bars');
	dr.set(7, top + spire, 7, s.beacon);
	// Offices: the podium's upper floor, then every floor of the shaft, one stairwell all the way up.
	// The stairwell (x 5..9, z 8..9) lies inside the shaft and the crown: it climbs into the crown too.
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n: 2, fh: 5, rooms: 'office', roomsFrom: 1, stair: { x: 5, z: 8 }, up: true });
	interior(dr, { x0, z0: x0, w: 9, d: 9, base, n, fh, rooms: 'office', roomsFrom: 0, stair: { x: 5, z: 8 }, up: true });
	entrance(dr, s, 6, 3, 4);
	for (let x = 4; x <= 10; x++) dr.set(x, 5, -1, s.trim); // a canopy
	dr.set(2, 1, 2, 'pink_wool');
	dr.set(12, 1, 2, F.chest);
	return dr.finish('supertall', w, d, 7);
}

/** A round glass tower: 13 across, 12–18 floors, a coloured band spiralling up, a stepped dome. */
export function roundTower(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const R = 6, w = 13, c = 6;
	const n = 12 + Math.floor(rng() * 7), fh = 4;
	const glass = pick(rng, s.glass), band = pick(rng, ['blue_concrete', 'cyan_concrete', 'orange_terracotta', 'red_concrete', 'lime_concrete']);
	const dr = new Draft();
	const inside = (x: number, z: number, r: number) => (x - c) ** 2 + (z - c) ** 2 <= r * r + r * 0.8;
	const rim = (x: number, z: number, r: number) => inside(x, z, r) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => !inside(x + dx, z + dz, r));
	for (let x = 0; x < w; x++) for (let z = 0; z < w; z++) if (inside(x, z, R)) dr.set(x, 0, z, s.floor);
	for (let f = 0; f < n; f++) {
		const yb = f * fh;
		for (let x = 0; x < w; x++) for (let z = 0; z < w; z++) {
			if (!inside(x, z, R)) continue;
			if (!rim(x, z, R)) {
				if (f > 0) dr.set(x, yb, z, s.floor);
				continue;
			}
			// The spiral: a band in one twelfth of the turn, a little further round each floor.
			const sector = Math.floor(((Math.atan2(z - c, x - c) + Math.PI) / (2 * Math.PI)) * 12);
			const inBand = (sector + f) % 12 < 2;
			for (let y = 1; y <= fh; y++) dr.set(x, yb + y, z, y === fh ? s.trim : inBand ? band : glass);
		}
		if (f % 2 === 1) dr.set(c, yb + fh - 1, c, F.lamp);
	}
	interior(dr, { x0: 0, z0: 0, w, d: w, base: 0, n, fh, rooms: 'none', stair: { x: 4, z: 7 } });
	let top = n * fh;
	for (const r of [R, R - 1, R - 3, R - 5]) {
		top++;
		for (let x = 0; x < w; x++) for (let z = 0; z < w; z++) if (inside(x, z, r)) dr.set(x, top, z, r === R ? s.trim : glass);
	}
	dr.set(c, top + 1, c, s.beacon);
	entrance(dr, s, c - 1, 3, 3);
	return dr.finish('round_tower', w, w, c);
}

/** A hotel: 13 × 13, 10–14 floors of 3, balconies all round, a rooftop pool with sunshades. */
export function hotel(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 13, d = 13, fh = 3, n = 10 + Math.floor(rng() * 5);
	const wall = pick(rng, s.concrete), glass = pick(rng, s.glass), shade = pick(rng, ['red_wool', 'orange_wool', 'yellow_wool', 'lime_wool']);
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);
	floors(dr, s, 0, 0, w, d, 0, n, fh, (x, z, y) => (corner(x, z, w, d) ? s.trim : y === 2 && (x + z) % 2 === 1 ? glass : wall));
	// Balconies on every other floor, on all four sides.
	for (let f = 1; f < n; f += 2) {
		const yb = f * fh;
		for (let i = 2; i < 11; i += 3) {
			for (const [bx, bz] of [[i, -1], [i, d], [-1, i], [w, i]]) {
				dr.set(bx, yb, bz, s.trim);
				dr.set(bx, yb + 1, bz, 'iron_bars');
			}
		}
	}
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n, fh, rooms: 'hotel' });
	const top = n * fh;
	dr.box(0, top, 0, w - 1, top, d - 1, s.trim);
	for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) if (edge(x, z, w, d)) dr.set(x, top + 1, z, s.trim);
	// The pool, sunk into the roof, and two sunshades.
	dr.box(3, top, 3, 9, top, 7, s.water);
	for (const [x, z] of [[3, 9], [9, 9]]) {
		dr.set(x, top + 1, z, 'iron_bars');
		dr.box(x - 1, top + 2, z - 1, x + 1, top + 2, z + 1, shade);
	}
	entrance(dr, s, 5, 3, 2);
	for (let x = 4; x <= 8; x++) dr.set(x, 3, -1, shade); // an awning over the door
	return dr.finish('hotel', w, d, 6);
}

/** The hospital: 15 × 13, 4 floors, ribbon windows, a red cross on the front, a helipad on the roof. */
export function hospital(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 15, d = 13, fh = 4, n = 4;
	const glass = pick(rng, ['light_blue_stained_glass', 'glass']);
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, 'white_concrete');
	floors(dr, s, 0, 0, w, d, 0, n, fh, (x, z, y) => (corner(x, z, w, d) ? s.trim : y === 2 || y === 3 ? glass : 'white_concrete'));
	// The red cross over the door, on floors 2–3.
	const cx = 7, cy = 10;
	for (let i = -2; i <= 2; i++) {
		dr.set(cx + i, cy, 0, 'red_concrete');
		dr.set(cx, cy + i, 0, 'red_concrete');
	}
	const top = n * fh;
	dr.box(0, top, 0, w - 1, top, d - 1, 'white_concrete');
	for (let x = 4; x <= 10; x++) for (let z = 3; z <= 9; z++) dr.set(x, top, z, (x === 5 || x === 9) && z >= 4 && z <= 8 ? 'red_concrete' : x >= 5 && x <= 9 && z === 6 ? 'red_concrete' : 'white_concrete');
	for (const [x, z] of [[4, 3], [10, 3], [4, 9], [10, 9]]) dr.set(x, top + 1, z, s.light);
	entrance(dr, s, 6, 3, 3, 'white_concrete');
	for (let x = 4; x <= 10; x++) for (const z of [-1, -2]) dr.set(x, 4, z, 'white_concrete'); // the ambulance bay roof
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n, fh, rooms: 'hospital' });
	return dr.finish('hospital', w, d, 7);
}

/** The fire station: 13 × 11 of red brick, three garage doors with fire trucks, a hose tower with a siren. */
export function fireStation(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 13, d = 11, fh = 5;
	const brick = pick(rng, ['red_terracotta', 'bricks']);
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, 'smooth_stone');
	floors(dr, s, 0, 0, w, d, 0, 2, fh, (x, z, y, f) => (corner(x, z, w, d) ? s.trim : f === 1 && y === 2 && x % 3 === 1 ? 'glass' : y === fh ? s.trim : brick));
	// Three garage doors, 3 wide and 4 high, and a truck in each.
	for (const gx of [1, 5, 9]) {
		for (let x = gx; x < gx + 3; x++) {
			for (let y = 1; y <= 4; y++) dr.clear(x, y, 0);
			dr.set(x, 0, -1, s.sidewalk);
			dr.set(x, 0, -2, s.sidewalk);
		}
		for (let z = 2; z <= 6; z++) for (let x = gx; x < gx + 3; x++) dr.set(x, 2, z, z === 2 ? 'white_concrete' : 'red_concrete');
		for (const z of [3, 6]) for (const x of [gx, gx + 2]) dr.set(x, 1, z, 'black_concrete');
		dr.set(gx + 1, 3, 3, 'redstone_lamp');
	}
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n: 2, fh, rooms: 'office', roomsFrom: 1 });
	const top = 2 * fh;
	dr.box(0, top, 0, w - 1, top, d - 1, s.trim);
	// The hose tower at the back corner.
	for (let y = top + 1; y <= top + 8; y++) for (let x = 9; x <= 11; x++) for (let z = 7; z <= 9; z++) if (x !== 10 || z !== 8) dr.set(x, y, z, y === top + 8 ? s.trim : brick);
	dr.set(10, top + 9, 8, 'redstone_lamp');
	return dr.finish('fire_station', w, d, 6);
}

/** The school: 17 × 11, 3 floors, rows of windows, a clock on the front, desks inside, a flag on the roof. */
export function school(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 17, d = 11, fh = 4, n = 3;
	const wall = pick(rng, ['orange_terracotta', 'yellow_terracotta', 'bricks']);
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);
	floors(dr, s, 0, 0, w, d, 0, n, fh, (x, z, y) => (corner(x, z, w, d) ? s.trim : (y === 2 || y === 3) && (x + z) % 2 === 0 ? 'glass' : y === fh ? s.trim : wall));
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n, fh, rooms: 'school' });
	const top = n * fh;
	dr.box(0, top, 0, w - 1, top, d - 1, s.trim);
	// The clock over the entrance, on a raised gable.
	dr.box(6, top + 1, 0, 10, top + 3, 0, wall);
	dr.box(7, top + 1, 0, 9, top + 3, 0, 'white_concrete');
	dr.set(8, top + 2, 0, 'black_concrete');
	dr.set(8, top + 3, 0, 'black_concrete');
	dr.set(9, top + 2, 0, 'black_concrete');
	// The flag.
	for (let y = top + 1; y <= top + 6; y++) dr.set(15, y, 9, 'iron_bars');
	dr.box(13, top + 5, 9, 14, top + 6, 9, pick(rng, ['red_wool', 'blue_wool', 'lime_wool']));
	entrance(dr, s, 7, 3, 3);
	return dr.finish('school', w, d, 8);
}

/** The city hall: 17 × 13, a portico of columns with a pediment, a stepped green-copper dome, a golden top. */
export function cityHall(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 17, d = 13, h = 7;
	const stone = pick(rng, ['smooth_quartz', 'quartz_block', 'polished_diorite']);
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, 'polished_andesite');
	// The hall behind the portico (z = 3..12).
	for (let x = 0; x < w; x++) for (let z = 3; z < d; z++) {
		if (!(x === 0 || z === 3 || x === w - 1 || z === d - 1)) {
			dr.set(x, 4, z, s.floor);
			continue;
		}
		for (let y = 1; y <= h; y++) dr.set(x, y, z, y % 4 === 2 && x % 3 === 1 ? 'glass' : y % 4 === 3 && x % 3 === 1 ? 'glass' : stone);
	}
	// The portico: columns at z = 0, a roof over z = 0..2, a pediment.
	for (let x = 1; x < w; x += 3) for (let y = 1; y <= h - 1; y++) dr.set(x, y, 0, 'quartz_pillar');
	dr.box(0, h, 0, w - 1, h, 2, stone);
	for (let i = 0; i < 4; i++) for (let x = i * 2; x < w - i * 2; x++) dr.set(x, h + 1 + i, 0, stone);
	dr.box(0, h, 3, w - 1, h, d - 1, stone);
	// The dome over the middle, in green copper, a gold ball on top, a flag.
	const c = 8, cz = 8;
	for (let r = 4, y = h + 1; r >= 1; r--, y++) {
		for (let x = c - r; x <= c + r; x++) for (let z = cz - r; z <= cz + r; z++) if ((x - c) ** 2 + (z - cz) ** 2 <= r * r + r) dr.set(x, y, z, 'oxidized_copper');
	}
	dr.set(c, h + 5, cz, 'gold_block');
	for (let y = h + 6; y <= h + 10; y++) dr.set(c, y, cz, 'iron_bars');
	dr.box(c + 1, h + 9, cz, c + 2, h + 10, cz, pick(rng, ['red_wool', 'blue_wool']));
	// The door in the hall's front wall, the path through the portico.
	for (let y = 1; y <= 3; y++) dr.clear(c, y, 3);
	for (let z = 0; z <= 3; z++) dr.set(c, 0, z, s.floor);
	dr.set(c, 0, -1, s.sidewalk);
	dr.set(c, 0, -2, s.sidewalk);
	for (const [x, z] of [[2, 10], [14, 10]]) dr.set(x, 1, z, F.shelf);
	dr.set(c, 1, 11, 'red_wool');
	interior(dr, { x0: 0, z0: 3, w, d: d - 3, base: 0, n: 2, fh: 4, rooms: 'none' });
	dr.set(c, 3, 7, F.lamp);
	return dr.finish('city_hall', w, d, c);
}

/** A shopping mall: 17 × 11, a glass shop front with four shops under coloured awnings, a billboard on the roof. */
export function mall(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const w = 17, d = 11, fh = 5;
	const wall = pick(rng, s.concrete), glass = pick(rng, s.glass);
	const colours = ['red_wool', 'blue_wool', 'yellow_wool', 'lime_wool', 'magenta_wool', 'orange_wool', 'purple_wool'];
	const dr = new Draft();
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);
	floors(dr, s, 0, 0, w, d, 0, 2, fh, (x, z, y, f) => (corner(x, z, w, d) || (z === 0 && x % 4 === 0) ? s.trim : f === 0 && z === 0 && y <= 4 ? glass : y === 3 && x % 2 === 1 ? glass : wall));
	// Four shops: each an awning colour, a door, a counter.
	for (let i = 0; i < 4; i++) {
		const x0 = 1 + i * 4, col = colours[(i + Math.floor(rng() * colours.length)) % colours.length];
		for (let x = x0; x < x0 + 3; x++) dr.set(x, 4, -1, col);
		dr.clear(x0 + 1, 1, 0);
		dr.clear(x0 + 1, 2, 0);
		dr.set(x0 + 1, 0, -1, s.sidewalk);
		dr.set(x0 + 1, 0, -2, s.sidewalk);
		dr.set(x0, 1, 3, F.chest);
		dr.set(x0 + 2, 1, 3, pick(rng, ['pumpkin', 'melon', 'hay_block', 'bookshelf']));
	}
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n: 2, fh, rooms: 'office', roomsFrom: 1 });
	const top = 2 * fh;
	dr.box(0, top, 0, w - 1, top, d - 1, s.trim);
	// The billboard: two posts and a striped panel.
	for (const x of [5, 11]) for (let y = top + 1; y <= top + 3; y++) dr.set(x, y, 5, 'iron_bars');
	for (let x = 4; x <= 12; x++) for (let y = top + 4; y <= top + 6; y++) dr.set(x, y, 5, (x + y) % 3 === 0 ? 'white_wool' : colours[(x + Math.floor(rng() * 3)) % colours.length]);
	return dr.finish('mall', w, d, 6);
}

/** The stadium: 17 × 17, a green pitch with white lines, three tiers of seats all round, four floodlights. */
export function stadium(s: CityStyle, seed: number): Blueprint {
	const rng = seeded(seed);
	const n = 17, c = 8;
	const seatA = pick(rng, ['blue_concrete', 'red_concrete', 'yellow_concrete']), seatB = 'white_concrete';
	const dr = new Draft();
	for (let x = 0; x < n; x++) for (let z = 0; z < n; z++) {
		const ring = Math.min(x, z, n - 1 - x, n - 1 - z);
		if (ring >= 3) {
			// The pitch: lines round it, across the middle, a centre spot.
			const line = ring === 3 || x === c || (Math.abs(x - c) + Math.abs(z - c) === 2 && Math.abs(x - c) <= 2);
			dr.set(x, 0, z, line ? 'white_concrete' : (x + z) % 2 ? 'lime_concrete' : 'green_concrete');
			continue;
		}
		// Three tiers: the outer ring highest.
		const hgt = 3 - ring;
		dr.set(x, 0, z, s.trim);
		for (let y = 1; y <= hgt; y++) dr.set(x, y, z, y === hgt ? ((x + z) % 2 ? seatA : seatB) : s.trim);
	}
	// Goals at both ends.
	for (const z of [4, n - 5]) for (let x = c - 1; x <= c + 1; x++) dr.set(x, 1, z, 'iron_bars');
	// Floodlights at the corners.
	for (const [x, z] of [[0, 0], [n - 1, 0], [0, n - 1], [n - 1, n - 1]]) {
		for (let y = 4; y <= 10; y++) dr.set(x, y, z, 'iron_bars');
		dr.set(x, 11, z, s.light);
	}
	// The way in, through the front stands.
	for (let z = 0; z <= 2; z++) for (let y = 1; y <= 3; y++) dr.clear(c, y, z);
	for (let z = 0; z <= 2; z++) dr.set(c, 0, z, s.sidewalk);
	dr.set(c, 0, -1, s.sidewalk);
	dr.set(c, 0, -2, s.sidewalk);
	return dr.finish('stadium', n, n, c);
}

export function landmark(kind: LandmarkKind, s: CityStyle, seed: number): Blueprint {
	switch (kind) {
		case 'supertall': return supertall(s, seed);
		case 'round_tower': return roundTower(s, seed);
		case 'hotel': return hotel(s, seed);
		case 'hospital': return hospital(s, seed);
		case 'fire_station': return fireStation(s, seed);
		case 'school': return school(s, seed);
		case 'city_hall': return cityHall(s, seed);
		case 'mall': return mall(s, seed);
		case 'stadium': return stadium(s, seed);
	}
}
