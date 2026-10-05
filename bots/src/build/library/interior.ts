/**
 * Rooms and stairs inside a stack of floors (Noah asked to walk into the buildings and up them). Every multi-storey
 * generator calls interior() after drawing its walls; the walk test proves every floor is reachable from the door.
 */
import { Draft } from './draft.js';
import { FURNITURE as F } from './styles.data.js';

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
