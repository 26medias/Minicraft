import { describe, it, expect } from 'vitest';
import { BLOCK_BY_NAME, BLOCKS } from '../data/blocks.data';
import { yawDir } from '../game/blast-shapes';
import { baseIdOf, facingFromYaw, isItemOnly, itemNameOf, needsTurn, nextFacingId, variantId, variantInfo } from './variants';

// The test pack (root vitest has it): probe_shooter 65000 facing (8 ids), probe_mine 65008 empty-only (2), probe_ingredient 65010 plain itemOnly.
const SHOOTER = 65000, MINE = 65008, INGREDIENT = 65010;
const stone = BLOCK_BY_NAME['stone'].id;
const FACINGS = [0, 1, 2, 3] as const;

describe('baseIdOf / itemNameOf (spec §4: one base-item rule)', () => {
	it('every one of the 8 shooter ids and both mine ids map to the row\'s first id and name', () => {
		// Catches a variant that keeps its own item (a count under "probe_shooter__e" and a hotbar full of variants).
		for (let i = 0; i < 8; i++) {
			expect(baseIdOf(SHOOTER + i), `shooter +${i}`).toBe(SHOOTER);
			expect(itemNameOf(SHOOTER + i), `shooter +${i}`).toBe('probe_shooter');
		}
		for (let i = 0; i < 2; i++) {
			expect(baseIdOf(MINE + i)).toBe(MINE);
			expect(itemNameOf(MINE + i)).toBe('probe_mine');
		}
	});

	it('a plain pack block, a core block, air and an id nobody knows are their own base', () => {
		expect(baseIdOf(INGREDIENT)).toBe(INGREDIENT);
		expect(itemNameOf(INGREDIENT)).toBe('probe_ingredient');
		expect(baseIdOf(stone)).toBe(stone);
		expect(itemNameOf(stone)).toBe('stone');
		expect(baseIdOf(0)).toBe(0);
		// 65500 is above every dev id: BLOCKS has no row there (a save from a build with more packs). Nothing throws.
		expect(BLOCKS[65500]).toBeUndefined();
		expect(baseIdOf(65500)).toBe(65500);
		expect(itemNameOf(65500)).toBe('');
	});
});

describe('needsTurn (the "Press R" flag of a pack row)', () => {
	it('is true for every id of a row whose pack sets it (the probe shooter), false for the mine, a plain block and a core block', () => {
		for (let i = 0; i < 8; i++) expect(needsTurn(SHOOTER + i), `shooter +${i}`).toBe(true);
		for (const id of [MINE, MINE + 1, INGREDIENT, stone, 0, 65500]) expect(needsTurn(id), String(id)).toBe(false);
		// the siege: the Pebble Shooter must be turned, the turrets and the cannon aim themselves
		expect(needsTurn(BLOCK_BY_NAME['pebble_shooter'].id)).toBe(true);
		for (const name of ['berry_turret', 'arc_cannon', 'big_berry_turret', 'pop_mine']) expect(needsTurn(BLOCK_BY_NAME[name].id), name).toBe(false);
	});
});

describe('variantId / variantInfo', () => {
	it('a facing row is base + facing + 4 × empty', () => {
		// Catches an id formula that is off by one: the placed block would be another facing or another row.
		for (const f of FACINGS) {
			expect(variantId(SHOOTER, f, false)).toBe(SHOOTER + f);
			expect(variantId(SHOOTER, f, true)).toBe(SHOOTER + 4 + f);
		}
	});

	it('an empty-only row has no facing: full is the base, empty is base + 1, whatever facing is asked', () => {
		for (const f of FACINGS) {
			expect(variantId(MINE, f, false)).toBe(MINE);
			expect(variantId(MINE, f, true)).toBe(MINE + 1);
		}
	});

	it('a plain block and a core block come back unchanged', () => {
		expect(variantId(INGREDIENT, 2, false)).toBe(INGREDIENT);
		expect(variantId(stone, 3, false)).toBe(stone);
	});

	it('takes any id of the row as its base (a variant id is resolved first)', () => {
		expect(variantId(SHOOTER + 6, 1, false)).toBe(SHOOTER + 1);
	});

	it('variantInfo names base, facing and empty of every id, and is null for a block with no variants', () => {
		for (const f of FACINGS) {
			expect(variantInfo(SHOOTER + f)).toEqual({ base: SHOOTER, facing: f, empty: false });
			expect(variantInfo(SHOOTER + 4 + f)).toEqual({ base: SHOOTER, facing: f, empty: true });
		}
		expect(variantInfo(MINE)).toEqual({ base: MINE, facing: null, empty: false });
		expect(variantInfo(MINE + 1)).toEqual({ base: MINE, facing: null, empty: true });
		expect(variantInfo(INGREDIENT)).toBeNull();
		expect(variantInfo(stone)).toBeNull();
		expect(variantInfo(65500)).toBeNull();
	});
});

describe('facingFromYaw (spec §4: nz→0, px→1, pz→2, nx→3 through yawDir)', () => {
	const HALF = Math.PI / 2;
	// Forward is (−sin yaw, −cos yaw): yaw 0 looks −z (nz), −π/2 looks +x, π looks +z, π/2 looks −x.
	const table: Array<[string, number, 0 | 1 | 2 | 3]> = [
		['0 looks north', 0, 0],
		['−π/2 looks east', -HALF, 1],
		['π looks south', Math.PI, 2],
		['−π looks south', -Math.PI, 2],
		['π/2 looks west', HALF, 3],
		['0.7 is still north', 0.7, 0],
		['−0.7 is still north', -0.7, 0],
		['0.8 is west', 0.8, 3],
		['wraps: 2π is north', 2 * Math.PI, 0],
		['wraps: −2π is north', -2 * Math.PI, 0],
		['wraps: 5π/2 is west', 5 * HALF, 3],
		['wraps: −3π/2 is west', -3 * HALF, 3],
		['wraps: 101π is south', 101 * Math.PI, 2],
		['wraps: −99π/2 is west', -99 * HALF, 3],
		['wraps: −101π/2 is east', -101 * HALF, 1],
	];
	for (const [label, yaw, want] of table) {
		it(label, () => {
			// Catches a table that is off by one quarter turn (the block would face sideways or toward the player).
			expect(facingFromYaw(yaw)).toBe(want);
		});
	}

	it('agrees with yawDir for 720 yaws around the circle', () => {
		const map = { nz: 0, px: 1, pz: 2, nx: 3 } as const;
		for (let i = 0; i < 720; i++) {
			const yaw = (i / 720) * 4 * Math.PI - 2 * Math.PI + 0.001;
			expect(facingFromYaw(yaw), `yaw ${yaw}`).toBe(map[yawDir(yaw) as keyof typeof map]);
		}
	});
});

describe('nextFacingId (the R key turns N→E→S→W→N)', () => {
	it('turns a full facing block one step and wraps W to N', () => {
		expect(nextFacingId(SHOOTER)).toBe(SHOOTER + 1);
		expect(nextFacingId(SHOOTER + 1)).toBe(SHOOTER + 2);
		expect(nextFacingId(SHOOTER + 2)).toBe(SHOOTER + 3);
		expect(nextFacingId(SHOOTER + 3)).toBe(SHOOTER);
	});

	it('keeps empty: an empty block stays empty through all four turns', () => {
		// Catches a turn that fills the block (or empties it): R must never change what the mod stored in it.
		expect(nextFacingId(SHOOTER + 4)).toBe(SHOOTER + 5);
		expect(nextFacingId(SHOOTER + 7)).toBe(SHOOTER + 4);
		let id = SHOOTER + 5;
		for (let i = 0; i < 4; i++) id = nextFacingId(id)!;
		expect(id).toBe(SHOOTER + 5);
	});

	it('is null for an empty-only block, a plain block, a core block, air and an unknown id', () => {
		for (const id of [MINE, MINE + 1, INGREDIENT, stone, 0, 65500]) expect(nextFacingId(id), String(id)).toBeNull();
	});
});

describe('isItemOnly', () => {
	it('is true for an itemOnly pack block only', () => {
		expect(isItemOnly(INGREDIENT)).toBe(true);
		expect(isItemOnly(SHOOTER)).toBe(false);
		expect(isItemOnly(SHOOTER + 5)).toBe(false);
		expect(isItemOnly(MINE)).toBe(false);
		expect(isItemOnly(stone)).toBe(false);
		expect(isItemOnly(65500)).toBe(false);
	});
});
