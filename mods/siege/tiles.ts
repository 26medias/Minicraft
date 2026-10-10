/**
 * The blocks of the Treasure Siege and their code-drawn tiles (spec B 5.1): 4 x 12 + 6 + 2 = 56 tiles.
 * Each tile is a real licensed PNG from `src/assets/blocks` (the `source`), tinted, with an 8 x 7 picture on the front.
 * The pictures are for a seven-year-old: a barrel, a berry, a ball, a spiky round mine, a bone, a ball of string.
 * Top arrows and the grey "empty" look come from the helpers.
 */
import type { DerivedTexture } from '../../src/data/atlas-derive';
import { emptyOnlyTiles, facingTiles, plainTile } from '../../src/mods/tiles';
import type { PackBlock } from '../../src/mods/types';

/** A barrel seen from the front, with a pebble in it. */
const ICON_SHOOTER = [
	'..####..', '.#....#.', '#......#', '#..##..#', '#......#', '.#....#.', '..####..',
];
/** A berry with a stem. */
const ICON_BERRY = [
	'...##...', '.######.', '########', '##.#####', '########', '.######.', '..####..',
];
/** A ball on a base. */
const ICON_CANNON = [
	'..####..', '.######.', '.######.', '.######.', '..####..', '########', '########',
];
/** A big berry with two leaves. */
const ICON_BIG_BERRY = [
	'#..##..#', '.######.', '########', '##.#####', '########', '########', '.######.',
];
/** A round mine with spikes. */
const ICON_MINE = [
	'#..##..#', '.######.', '.######.', '########', '.######.', '.######.', '#..##..#',
];
/** A bone with a knob at each end. */
const ICON_BONE = [
	'.....###', '....####', '...###..', '..###...', '.###....', '####....', '###.....',
];
/** A ball of string. */
const ICON_STRING = [
	'..####..', '.#.##.#.', '#.#..#.#', '##....##', '#.#..#.#', '.#.##.#.', '..####..',
];

/** The pack's block rows and the tile rows they use. Called inside the pack function (a pure call that a build can drop). */
export function siegeBlocks(): { blocks: PackBlock[]; derivedTextures: Record<string, DerivedTexture> } {
	const shooter = facingTiles('siege_pebble_shooter', 'cobblestone', [0x90, 0x90, 0x98], ICON_SHOOTER);
	const turret = facingTiles('siege_berry_turret', 'mossy_cobblestone', [0xc8, 0x38, 0x4c], ICON_BERRY);
	const cannon = facingTiles('siege_arc_cannon', 'cobbled_deepslate', [0x58, 0x60, 0x78], ICON_CANNON);
	const big = facingTiles('siege_big_berry_turret', 'bricks', [0xa0, 0x20, 0x60], ICON_BIG_BERRY);
	const mine = emptyOnlyTiles('siege_pop_mine', 'copper_block', [0xd0, 0x70, 0x30], ICON_MINE);
	const bone = plainTile('siege_bone', 'gravel', [0x70, 0x68, 0x58], ICON_BONE);
	const string = plainTile('siege_string', 'smooth_basalt', [0x50, 0x60, 0x90], ICON_STRING);
	return {
		blocks: [
			{ name: 'pebble_shooter', label: 'Pebble Shooter', hardness: 1, form: 'facing', needsTurn: true, tiles: shooter.tiles },
			{ name: 'berry_turret', label: 'Berry Turret', hardness: 1, form: 'facing', tiles: turret.tiles },
			{ name: 'pop_mine', label: 'Pop Mine', hardness: 0.5, form: 'empty-only', tiles: mine.tiles },
			{ name: 'arc_cannon', label: 'Arc Cannon', hardness: 1, form: 'facing', tiles: cannon.tiles },
			{ name: 'big_berry_turret', label: 'Big Berry Turret', hardness: 1, form: 'facing', tiles: big.tiles },
			{ name: 'bone', label: 'Bone', form: 'plain', itemOnly: true, tiles: bone.tiles },
			{ name: 'string', label: 'String', form: 'plain', itemOnly: true, tiles: string.tiles },
		],
		derivedTextures: { ...shooter.rows, ...turret.rows, ...cannon.rows, ...big.rows, ...mine.rows, ...bone.rows, ...string.rows },
	};
}
