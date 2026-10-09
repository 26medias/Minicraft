// Kingdoms plan T7: getting out of a friend's kingdom (kingdoms spec §4.3, R10): exitSpot, safeSpawn, surfaceFinder.
import { describe, it, expect } from 'vitest';
import { KingdomStore } from '../net/kingdoms';
import { boxContains, kingdomBox } from '../net/kingdom-box';
import type { Kingdom } from '../net/protocol';
import { AIR, BLOCK_BY_NAME, WATER } from '../data/blocks.data';
import { exitSpot, safeSpawn, surfaceFinder } from './kingdom-exit';

const H = 256;
const STONE = BLOCK_BY_NAME['stone'].id;
const GROUND = 70;
function k(owner: string, x: number, y = 64, z = 100): Kingdom {
	return { owner, name: owner.toUpperCase(), skin: 'sky', x, y, z, box: kingdomBox(x, y, z, H), created: 1 };
}
function store(list: Kingdom[], youKey: string): KingdomStore {
	const s = new KingdomStore(H);
	s.reset(list, youKey);
	return s;
}
/** Flat ground: the highest solid block of every column is at GROUND. */
const flat = (_x: number, _z: number): number => GROUND;
const wrap = (x: number) => ((x % 512) + 512) % 512;
/** The spot's feet cell is outside the box, and the block under the feet is the column's surface. */
function expectOutsideOnGround(kd: Kingdom, s: { x: number; y: number; z: number }, surfaceY = flat) {
	expect(boxContains(kd.box, wrap(Math.floor(s.x)), Math.floor(s.y), Math.floor(s.z))).toBe(false);
	expect(s.y - 1).toBe(surfaceY(Math.floor(s.x), Math.floor(s.z)));
}

describe('exitSpot (kingdoms spec §4.3, R10)', () => {
	it('the player at the centre plus 3 east goes out the east face, on the ground', () => {
		const kd = k('emma', 100);
		const s = exitSpot(kd, 103.5, 100.5, flat);
		expect(s).toEqual({ x: 116.5, y: GROUND + 1, z: 100.5 });
		expectOutsideOnGround(kd, s);
	});

	it('picks the face nearest the player: west, then north', () => {
		const kd = k('emma', 100);
		expect(exitSpot(kd, 90.2, 100.5, flat)).toEqual({ x: 84.5, y: GROUND + 1, z: 100.5 });
		expect(exitSpot(kd, 101.5, 88.5, flat)).toEqual({ x: 101.5, y: GROUND + 1, z: 84.5 });
	});

	it('a seam box (centred at 505: 490…8) exits across the seam the short way', () => {
		const kd = k('emma', 505);
		expect(kd.box[0]).toBe(490);
		expect(kd.box[3]).toBe(8);
		// At x=3 the east face (x=9) is 6 away.
		const a = exitSpot(kd, 3.5, 100.5, flat);
		expect(a).toEqual({ x: 9.5, y: GROUND + 1, z: 100.5 });
		expectOutsideOnGround(kd, a);
		// At x=510 the east face is 11 away across the seam (and the west face 21): x wraps to 9.
		expect(exitSpot(kd, 510.5, 100.5, flat)).toEqual({ x: 9.5, y: GROUND + 1, z: 100.5 });
		// At x=495 the west face (489) is nearest.
		expect(exitSpot(kd, 495.5, 100.5, flat)).toEqual({ x: 489.5, y: GROUND + 1, z: 100.5 });
		// The player's x may come in off the 0…511 range.
		expect(exitSpot(kd, 3.5 + 512, 100.5, flat)).toEqual({ x: 9.5, y: GROUND + 1, z: 100.5 });
	});

	it('a column with no surface tries the next nearest face', () => {
		const kd = k('emma', 100);
		// East (13 away) has no ground; south (15) is next, then north (17), then west (19).
		const noEast = (x: number) => (x === 116 ? null : GROUND);
		const s = exitSpot(kd, 103.5, 101.5, noEast);
		expect(s).toEqual({ x: 103.5, y: GROUND + 1, z: 116.5 });
		expectOutsideOnGround(kd, s, noEast as (x: number, z: number) => number);
	});

	it('the surface height of the chosen column decides y', () => {
		const kd = k('emma', 100);
		const hill = (x: number) => (x === 116 ? 90 : GROUND);
		expect(exitSpot(kd, 103.5, 100.5, hill)).toEqual({ x: 116.5, y: 91, z: 100.5 });
	});

	it('never exits off the world on z: a box clamped at z=0 has no north face', () => {
		const kd = k('emma', 100, 64, 4);
		expect(kd.box[2]).toBe(0);
		const s = exitSpot(kd, 100.5, 1.5, flat);
		// North would be z=-1: skipped. South (z=20) is 19 away, east and west 16: east (ties go east, west, north, south).
		expect(s).toEqual({ x: 116.5, y: GROUND + 1, z: 1.5 });
	});

	it('with no surface anywhere it still returns a spot outside the box', () => {
		const kd = k('emma', 100);
		const s = exitSpot(kd, 103.5, 100.5, () => null);
		expect(boxContains(kd.box, wrap(Math.floor(s.x)), Math.floor(s.y), Math.floor(s.z))).toBe(false);
	});
});

describe('safeSpawn (kingdoms spec §4.3, R10)', () => {
	it('a spot inside a foreign kingdom moves outside the box onto solid ground', () => {
		const kd = k('emma', 100);
		const s = safeSpawn({ x: 103.5, y: 71, z: 100.5 }, store([kd], 'noah'), flat);
		expect(s).toEqual({ x: 116.5, y: GROUND + 1, z: 100.5 });
		expectOutsideOnGround(kd, s);
	});

	it('a spot in my own kingdom is unchanged', () => {
		const spot = { x: 103.5, y: 71, z: 100.5 };
		expect(safeSpawn(spot, store([k('noah', 100)], 'noah'), flat)).toEqual(spot);
	});

	it('a spot outside every kingdom is unchanged (including right next to one)', () => {
		const spot = { x: 116.5, y: 71, z: 100.5 };
		expect(safeSpawn(spot, store([k('emma', 100)], 'noah'), flat)).toEqual(spot);
	});

	it('a spot above the box (clamped y) is outside it and unchanged', () => {
		const spot = { x: 103.5, y: 80, z: 100.5 }; // box y is 49…79
		expect(safeSpawn(spot, store([k('emma', 100)], 'noah'), flat)).toEqual(spot);
	});

	it('an old server (disabled store) changes nothing', () => {
		const s = new KingdomStore(H);
		s.reset(undefined, undefined);
		s.upsert(k('emma', 100));
		const spot = { x: 103.5, y: 71, z: 100.5 };
		expect(safeSpawn(spot, s, flat)).toEqual(spot);
	});

	it('never moves the player into a touching foreign kingdom: it takes another face', () => {
		const a = k('emma', 100); // 85…115
		const b = k('lea', 131); // 116…146: touches a's east face
		const st = store([a, b], 'noah');
		const s = safeSpawn({ x: 112.5, y: 71, z: 100.5 }, st, flat);
		expect(st.at(Math.floor(s.x), Math.floor(s.y), Math.floor(s.z))).toBeNull();
		expectOutsideOnGround(a, s);
	});
});

describe('surfaceFinder', () => {
	/** A one-column fake world: `col` lists the ids from y=0 up; air above. */
	function fake(cols: Record<string, number[]>) {
		return {
			height: 64,
			getBlock: (x: number, y: number, z: number) => cols[`${x},${z}`]?.[y] ?? AIR,
		};
	}

	it('returns the highest solid block, and null for a column topped by liquid or empty', () => {
		const f = surfaceFinder(fake({
			'1,1': [STONE, STONE, STONE],
			'2,2': [STONE, STONE, WATER, WATER],
			'3,3': [],
		}));
		expect(f(1, 1)).toBe(2);
		expect(f(2, 2)).toBeNull();
		expect(f(3, 3)).toBeNull();
	});
});
