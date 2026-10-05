/**
 * The drawing kit every building generator uses: the Draft (cells being drawn), the seeded random generator, and the
 * shared helpers (walls, doors, windows, roofs, entrances, glass tiers, box floors). Pure: no world, no I/O.
 * Frame: x across the front, z from the front (z = 0, the street side) to the back, y up from the ground-floor layer.
 */
import { FURNITURE as F, type CityStyle, type TownStyle } from './styles.data.js';

export interface Blueprint {
	kind: string;
	/** The walls' footprint (x 0..w−1, z 0..d−1); the box below includes eaves and the door path. */
	w: number; d: number;
	cells: Map<string, string>;
	box: { x0: number; x1: number; y1: number; z0: number; z1: number };
	/** The door's x on the front wall (z = 0), or null for a building with no door (farm, stall, well). */
	doorX: number | null;
}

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
	finish(kind: string, w: number, d: number, doorX: number | null): Blueprint {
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
export function gableZ(dr: Draft, w: number, d: number, h: number, roof: string, gableWall: string, zFrom = 0): void {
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

/** A chimney from y = 1 at (x, z) to two above the roof's top. */
export function chimney(dr: Draft, x: number, z: number, top: number, b: string): void {
	for (let y = 1; y <= top + 2; y++) dr.set(x, y, z, b);
}

export function roofTop(dr: Draft): number {
	let top = 0;
	for (const k of dr.cells.keys()) top = Math.max(top, Number(k.split(',')[1]));
	return top;
}

export const edge = (x: number, z: number, w: number, d: number) => x === 0 || z === 0 || x === w - 1 || z === d - 1;

export const corner = (x: number, z: number, w: number, d: number) => (x === 0 || x === w - 1) && (z === 0 || z === d - 1);

/** A front entrance `n` wide from x, `h` high, and its path to the street. */
export function entrance(dr: Draft, s: CityStyle, x: number, n: number, h: number, floor = s.floor): void {
	for (let i = 0; i < n; i++) {
		for (let y = 1; y <= h; y++) dr.clear(x + i, y, 0);
		dr.set(x + i, 0, 0, floor);
		dr.set(x + i, 0, -1, s.sidewalk);
		dr.set(x + i, 0, -2, s.sidewalk);
	}
}

/**
 * One tier of a glass tower: walls from y = base + 1 for `floors` floors of `fh`, the columns (corners and every 4)
 * in trim, a solid band at each floor line, glass between; a floor slab inside at every floor line.
 */
export function glassTier(dr: Draft, s: CityStyle, x0: number, z0: number, w: number, d: number, base: number, floors: number, fh: number, glass: string, wall: string): void {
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

/** Floors of a box building: walls by `wallAt(x, z, yInFloor, floor)`, a slab inside at every floor line. */
export function floors(dr: Draft, s: CityStyle, x0: number, z0: number, w: number, d: number, base: number, n: number, fh: number, wallAt: (x: number, z: number, y: number, f: number) => string | null): void {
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
