/** The village buildings: cottage, family house, blacksmith, library, church, farm, market stall, well. */
import { chimney, door, Draft, flatRoof, gableX, gableZ, pick, roofTop, seeded, shell, windowAt, type Blueprint } from './draft.js';
import { FURNITURE as F, type TownStyle } from './styles.data.js';

function roofFor(dr: Draft, s: TownStyle, rng: () => number, w: number, d: number, h: number, wall: string): void {
	if (s.roofKind === 'flat') flatRoof(dr, w, d, h, pick(rng, s.roofs), s.frame);
	else gableX(dr, w, d, h, pick(rng, s.roofs), wall);
}

/** Flower boxes (leaf blocks) under the two front windows. */
function flowerBoxes(dr: Draft, xs: readonly number[]): void {
	for (const x of xs) dr.set(x, 1, -1, 'flowering_azalea_leaves');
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
