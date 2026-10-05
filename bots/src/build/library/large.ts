/** Oversized, standalone lots. These deliberately do not belong to the 19x19 city family. */
import { Draft, entrance, floors, pick, seeded, type Blueprint } from './draft.js';
import { interior } from './interior.js';
import { FURNITURE as F, type CityStyle } from './styles.data.js';

function column(dr: Draft, s: CityStyle, x: number, z: number, base: number, h: number): void {
	dr.box(x - 1, base + 1, z - 1, x + 1, base + 1, z + 1, s.trim);
	dr.box(x, base + 2, z, x, base + h - 1, z, s.trim);
	dr.box(x - 1, base + h, z - 1, x + 1, base + h, z + 1, s.trim);
}

/** Large suites on either side of a five-block gallery, with a rear cross corridor for stairs. */
function suites(dr: Draft, s: CityStyle, w: number, d: number, n: number, fh: number, seed: number): void {
	const mid = (w - 1) / 2;
	for (let f = 0; f < n; f++) {
		const y = f * fh;
		for (const side of [-1, 1]) {
			const a = side < 0 ? 1 : mid + 3, b = side < 0 ? mid - 3 : w - 2;
			const wallX = side < 0 ? b : a;
			for (let z = 1; z < d - 9; z += 12) {
				const end = Math.min(z + 11, d - 10), centre = Math.floor((z + end) / 2);
				dr.box(a, y + 1, end, b, y + fh - 1, end, s.wall);
				dr.box(wallX, y + 1, z, wallX, y + fh - 1, end, s.wall);
				for (let dz = -1; dz <= 1; dz++) for (let h = 1; h <= 4; h++) dr.clear(wallX, y + h, centre + dz);
				const x = Math.floor((a + b) / 2);
				// Inlaid rug, suspended chandelier and furnishings leave wide routes around every suite.
				dr.box(a + 3, y, z + 2, b - 3, y, end - 2, s.awnings[(f + z + seed) % s.awnings.length]);
				dr.set(x, y + fh - 1, centre, s.post);
				dr.box(x - 1, y + fh - 2, centre, x + 1, y + fh - 2, centre, s.light);
				const type = (f + Math.floor(z / 12) + (side > 0 ? 1 : 0)) % 3;
				if (type === 0) {
					dr.box(a + 2, y + 1, z + 2, a + 4, y + 1, z + 2, F.bedHead);
					dr.box(a + 2, y + 1, z + 3, a + 4, y + 1, z + 5, F.bedFoot);
					dr.set(b - 2, y + 1, z + 2, F.chest);
				} else if (type === 1) {
					dr.box(a + 2, y + 1, z + 1, b - 2, y + 3, z + 1, F.shelf);
					dr.box(x - 2, y + 1, centre, x + 2, y + 1, centre + 1, F.table);
				} else {
					dr.box(x - 4, y + 1, centre, x + 4, y + 1, centre + 1, s.frame);
					for (let xx = x - 4; xx <= x + 4; xx += 2) for (const zz of [centre - 2, centre + 3]) dr.set(xx, y + 1, zz, F.pew);
					dr.set(a + 2, y + 1, z + 1, F.stove);
				}
			}
		}
	}
	interior(dr, { x0: 0, z0: 0, w, d, base: 0, n, fh, rooms: 'none' });
}

function mansion(s: CityStyle, seed: number, palace: boolean): Blueprint {
	const rng = seeded(seed), w = palace ? 81 : 65, d = palace ? 65 : 49;
	const n = palace ? 4 : 3, fh = 7, mid = (w - 1) / 2;
	const dr = new Draft(), wall = pick(rng, s.concrete), roof = pick(rng, s.roofs);
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);
	floors(dr, s, 0, 0, w, d, 0, n, fh, (x, z, y) =>
		y === fh || x % 8 === 0 && (z === 0 || z === d - 1) || z % 8 === 0 && (x === 0 || x === w - 1)
			? s.trim : y >= 2 && y <= 4 && (x % 8 >= 3 && x % 8 <= 5 || z % 8 >= 3 && z % 8 <= 5) ? s.window : wall);
	dr.box(0, n * fh, 0, w - 1, n * fh, d - 1, roof);
	for (const x of [0, w - 1]) dr.box(x, n * fh + 1, 0, x, n * fh + 2, d - 1, s.trim);
	for (const z of [0, d - 1]) dr.box(0, n * fh + 1, z, w - 1, n * fh + 2, z, s.trim);
	// Solid shallow hipped roof: no hidden, inaccessible attic above the furnished floors.
	for (let i = 0; i < 5; i++) dr.box(i, n * fh + i + 1, i, w - 1 - i, n * fh + i + 1, d - 1 - i, roof);
	// A raised central roof gives the palace a distinct silhouette without an inaccessible extra storey.
	if (palace) for (let i = 0; i < 6; i++) dr.box(mid - 12 + i, n * fh + i + 6, 12 + i, mid + 12 - i, n * fh + i + 6, d - 13 - i, roof);
	suites(dr, s, w, d, n, fh, Math.floor(rng() * 100));
	// Columned portico and a usable first-floor balcony distinguish the entrance.
	dr.box(mid - 10, 0, -6, mid + 10, 0, -1, s.floor);
	for (const x of [mid - 8, mid - 4, mid + 4, mid + 8]) column(dr, s, x, -4, 0, 6);
	dr.box(mid - 10, 7, -6, mid + 10, 7, -1, s.trim);
	dr.box(mid - 10, 8, -6, mid + 10, 8, -6, s.trim);
	for (const x of [mid - 10, mid + 10]) dr.box(x, 8, -5, x, 8, -1, s.trim);
	for (let x = mid - 2; x <= mid + 2; x++) for (let y = 8; y <= 11; y++) dr.clear(x, y, 0);
	entrance(dr, s, mid - 2, 5, 5);
	return dr.finish(palace ? 'palace_mansion' : 'estate_mansion', w, d, mid);
}

export const estateMansion = (s: CityStyle, seed: number): Blueprint => mansion(s, seed, false);
export const palaceMansion = (s: CityStyle, seed: number): Blueprint => mansion(s, seed, true);

export function romanVilla(s: CityStyle, seed: number): Blueprint {
	const dr = new Draft(), w = 49, d = 49, fh = 7, rng = seeded(seed);
	const roof = pick(rng, s.roofs);
	dr.box(0, 0, 0, w - 1, 0, d - 1, s.floor);
	floors(dr, s, 0, 0, w, d, 0, 2, fh, (x, z, y) => y === fh ? s.trim : y >= 2 && y <= 4 && (x % 6 === 3 || z % 6 === 3) ? s.window : s.wall);
	dr.box(0, 14, 0, 48, 14, 48, roof);
	suites(dr, s, w, d, 2, fh, Math.floor(rng() * 100));
	// Open-air peristyle, surrounded by upper galleries and the front/rear suites.
	for (let x = 14; x <= 34; x++) for (let z = 14; z <= 34; z++) for (let y = 1; y <= 14; y++) dr.clear(x, y, z);
	for (const x of [13, 35]) for (let z = 13; z <= 35; z += 11) column(dr, s, x, z, 0, 6);
	for (const z of [13, 35]) dr.box(12, 7, z, 36, 7, z, s.trim);
	for (const x of [13, 35]) dr.box(x, 7, 12, x, 7, 36, s.trim);
	dr.box(20, 0, 20, 28, 0, 28, s.trim);
	dr.box(21, 0, 21, 27, 0, 27, s.water);
	for (const x of [16, 32]) for (const z of [16, 32]) dr.set(x, 1, z, s.leaves);
	// Side passages keep both storeys connected around the courtyard opening.
	for (const x of [10, 38]) for (let z = 3; z <= 44; z++) for (const base of [0, 7]) {
		for (let dx = -1; dx <= 1; dx++) for (let y = 1; y <= 3; y++) dr.clear(x + dx, base + y, z);
	}
	for (const x of [13, 35]) dr.box(x, 8, 14, x, 8, 34, s.trim);
	entrance(dr, s, 22, 5, 5);
	return dr.finish('roman_villa', w, d, 24);
}

export function romanTemple(s: CityStyle, seed: number): Blueprint {
	const dr = new Draft(), w = 49, d = 65, roof = pick(seeded(seed), s.roofs);
	dr.box(0, 0, 0, 48, 0, 64, s.foundation);
	// Broad stepped podium, with a processional stair rising from the front path.
	dr.box(3, 1, 6, 45, 1, 62, s.stone);
	dr.box(4, 2, 7, 44, 2, 61, s.trim);
	dr.box(5, 3, 8, 43, 3, 60, s.floor);
	for (let i = 1; i <= 3; i++) dr.box(18, i, i + 2, 30, i, 8, s.trim);
	for (const x of [7, 41]) for (let z = 11; z <= 59; z += 6) column(dr, s, x, z, 3, 12);
	for (const z of [11, 59]) for (let x = 13; x <= 35; x += 6) column(dr, s, x, z, 3, 12);
	dr.box(5, 16, 9, 43, 16, 61, s.trim);
	// Cella inside the colonnade; the public entrance is six blocks tall.
	for (const x of [13, 35]) dr.box(x, 4, 23, x, 15, 53, s.wall);
	for (const z of [23, 53]) dr.box(13, 4, z, 35, 15, z, s.wall);
	for (let x = 21; x <= 27; x++) for (let y = 4; y <= 9; y++) dr.clear(x, y, 23);
	dr.box(21, 4, 46, 27, 5, 49, s.trim);
	dr.set(24, 6, 48, s.light);
	// A low classical pediment (one rise per three blocks), not a steep cottage roof.
	for (let i = 0; i <= 20; i++) {
		const y = 17 + Math.floor(i / 3);
		for (const x of [4 + i, 44 - i]) dr.box(x, y, 8, x, y, 62, roof);
		for (const z of [9, 61]) dr.box(4 + i, 17, z, 4 + i, y - 1, z, s.trim);
		for (const z of [9, 61]) dr.box(44 - i, 17, z, 44 - i, y - 1, z, s.trim);
	}
	entrance(dr, s, 22, 5, 3);
	return dr.finish('roman_temple', w, d, 24);
}

/** A dry-land harbour model: blue-block basin, quays, piers, cargo sheds and a beacon. No liquid edits. */
export function romanPort(s: CityStyle, seed: number): Blueprint {
	const dr = new Draft(), w = 81, d = 65, rng = seeded(seed);
	dr.box(0, 0, 0, 80, 0, 64, s.plaza);
	// The basin is open: a port stands on the shore (registry: coastal), so the real sea shows below its piers.
	for (let x = 10; x <= 70; x++) for (let z = 14; z <= 53; z++) dr.clear(x, 0, z);
	for (const x of [17, 37, 57]) {
		dr.box(x, 1, 8, x + 6, 1, 45, s.floor);
		for (let z = 16; z <= 44; z += 7) for (const xx of [x, x + 6]) dr.set(xx, 2, z, s.post);
	}
	dr.box(3, 1, 7, 77, 1, 12, s.stone);
	for (let x = 6; x <= 62; x += 28) {
		dr.box(x, 1, 55, x + 12, 1, 63, s.floor);
		for (const xx of [x, x + 12]) dr.box(xx, 2, 55, xx, 7, 63, s.wall);
		dr.box(x, 2, 63, x + 12, 7, 63, s.wall);
		dr.box(x, 8, 55, x + 12, 8, 63, pick(rng, s.roofs));
		for (let xx = x + 2; xx < x + 11; xx += 3) dr.box(xx, 2, 60, xx + 1, 3, 61, F.chest);
	}
	// Beacon on the quay, a solid navigation monument rather than an inaccessible interior.
	dr.box(73, 1, 46, 79, 3, 52, s.trim);
	dr.box(75, 4, 48, 77, 17, 50, s.stone);
	dr.box(74, 18, 47, 78, 18, 51, s.trim);
	dr.box(75, 19, 48, 77, 20, 50, s.light);
	dr.box(74, 21, 47, 78, 21, 51, s.roofs[0]);
	entrance(dr, s, 38, 5, 3);
	return dr.finish('roman_port', w, d, 40);
}

export function romanColosseum(s: CityStyle, seed: number): Blueprint {
	const dr = new Draft(), w = 81, d = 65, stone = pick(seeded(seed), s.concrete);
	for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
		const r = Math.hypot((x - 40) / 40, (z - 32) / 32);
		if (r > 1) continue;
		dr.set(x, 0, z, r < 0.48 ? s.soil : s.floor);
		const gate = Math.abs(x - 40) <= 3;
		if (r >= 0.48 && r < 0.87 && !gate) {
			const height = Math.floor((r - 0.48) * 28) + 1;
			dr.box(x, 1, z, x, height, z, s.stone);
		}
		if (r >= 0.92) {
			const angle = Math.atan2((z - 32) / 32, (x - 40) / 40);
			const bay = ((angle / (2 * Math.PI) * 40) % 1 + 1) % 1;
			for (let y = 1; y <= 24; y++) {
				if (gate && y <= 5) continue;
				const h = y % 7;
				// Forty arched bays in three superimposed orders.
				if (y < 22 && bay > 0.22 && bay < 0.78 && h >= 1 && h <= (bay > 0.36 && bay < 0.64 ? 5 : 4)) continue;
				dr.set(x, y, z, h === 0 || y >= 22 ? s.trim : stone);
			}
		}
	}
	// Two radial stairs connect the arena and every seating terrace.
	for (const dir of [-1, 1]) for (let i = 19; i <= 34; i++) {
		const y = Math.max(0, Math.floor((i / 40 - 0.48) * 28) + 1);
		for (const dz of [-1, 0, 1]) dr.box(40 + dir * i, 0, 32 + dz, 40 + dir * i, y, 32 + dz, s.trim);
	}
	entrance(dr, s, 38, 5, 4);
	return dr.finish('roman_colosseum', w, d, 40);
}
