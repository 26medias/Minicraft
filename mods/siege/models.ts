/**
 * Mob models and projectile looks (spec B 4 and 5.3). Boxes are whole units of 1/16 block. The frame of a model: the origin is
 * the middle of the mob's feet, y is up, and the front looks toward -z (yaw 0). Each box is written by its BOTTOM-CENTRE `at`
 * (x, y, z from the origin); `box()` turns it into the `pos` of a `MobBox`, in the one place that knows the convention.
 * A `pivot` is a point in the same frame: the joint a limb swings from.
 * Only the heads (eyes) use marks and accents; every other box is one flat colour, so a model packs into a small texture.
 *
 * The models: `zombie` (green), `runner` (red, a little smaller), `crawler` (a round purple beetle with yellow back spots: body, head, six legs
 * `leg0..leg5`; the even legs and the odd legs make the two tripods of its walk), `gate` (an arch and a tall beam).
 */
import type { MobBox, MobModelDef, ProjectileDef } from '../../src/mods/types';

/** The model name of the gate (the pack check names it too). */
export const GATE = 'gate';

type Extra = { accent?: number; marks?: MobBox['marks']; pivot?: [number, number, number] };

/** A box from its bottom-centre. Widths and depths of centred boxes are even, so every number stays a whole unit. */
function box(role: MobBox['role'], size: [number, number, number], at: [number, number, number], color: number, extra: Extra = {}): MobBox {
	const b: MobBox = { role, size, pos: [at[0], at[1], at[2]], color };
	if (extra.pivot) b.pivot = extra.pivot;
	if (extra.accent !== undefined) b.accent = extra.accent;
	if (extra.marks) b.marks = extra.marks;
	return b;
}

/** A person with a round head: 32 units tall. Legs and arms swing from the hip and the shoulder. */
function humanoid(name: string, scale: number, c: { skin: number; shirt: number; pants: number; eye: number; pupil?: number; brow?: number; shine?: number }): MobModelDef {
	const eyes: NonNullable<MobBox['marks']> = [
		{ face: 'front', rect: [1, 3, 2, 2], color: c.eye },
		{ face: 'front', rect: [5, 3, 2, 2], color: c.eye },
		...(c.pupil === undefined ? [] : [
			{ face: 'front' as const, rect: [2, 4, 1, 1] as [number, number, number, number], color: c.pupil },
			{ face: 'front' as const, rect: [5, 4, 1, 1] as [number, number, number, number], color: c.pupil },
		]),
		// A white shine pixel in each dark eye reads as a goofy eye, not a hole (painted after the eye).
		...(c.shine === undefined ? [] : [
			{ face: 'front' as const, rect: [1, 3, 1, 1] as [number, number, number, number], color: c.shine },
			{ face: 'front' as const, rect: [5, 3, 1, 1] as [number, number, number, number], color: c.shine },
		]),
		{ face: 'front', rect: [2, 6, 4, 1], color: c.brow ?? 0x203018 },
	];
	return {
		name, scale, boxes: [
			box('legL', [4, 12, 4], [-2, 0, 0], c.pants, { pivot: [-2, 12, 0] }),
			box('legR', [4, 12, 4], [2, 0, 0], c.pants, { pivot: [2, 12, 0] }),
			box('body', [8, 12, 4], [0, 12, 0], c.shirt),
			box('armL', [4, 12, 4], [-6, 12, 0], c.skin, { pivot: [-6, 24, 0] }),
			box('armR', [4, 12, 4], [6, 12, 0], c.skin, { pivot: [6, 24, 0] }),
			box('head', [8, 8, 8], [0, 24, 0], c.skin, { marks: eyes }),
		],
	};
}

/** The beetle is drawn 1.4 times its box size: a 10-unit body is 0.875 block tall, so it is not lost in the grass tufts. */
export const CRAWLER_SCALE = 1.4;

function crawler(): MobModelDef {
	const leg = 0x3d1f5c, shell = 0x7a3fb0, dark = 0x4a2480, head = 0x5a2d8c, spot = 0xffe23a, eye = 0xffffff;
	// Legs stick out to the sides at three places along the body; the pivot is the end that joins the body.
	const sideLeg = (role: MobBox['role'], side: -1 | 1, z: number): MobBox =>
		box(role, [6, 4, 2], [side * 8, 0, z], leg, { pivot: [side * 5, 4, z] });
	return {
		name: 'crawler', scale: CRAWLER_SCALE, boxes: [
			box('body', [10, 6, 12], [0, 4, 0], shell, {
				accent: dark,
				marks: [
					{ face: 'top', rect: [1, 2, 3, 3], color: spot },
					{ face: 'top', rect: [6, 2, 3, 3], color: spot },
					{ face: 'top', rect: [3, 7, 4, 3], color: spot },
				],
			}),
			box('head', [6, 5, 6], [0, 4, -9], head, {
				marks: [
					{ face: 'front', rect: [1, 1, 1, 2], color: eye },
					{ face: 'front', rect: [4, 1, 1, 2], color: eye },
				],
			}),
			sideLeg('leg0', -1, -4), sideLeg('leg1', 1, -4),
			sideLeg('leg2', 1, 0), sideLeg('leg3', -1, 0),
			sideLeg('leg4', -1, 4), sideLeg('leg5', 1, 4),
		],
	};
}

/**
 * The gate: a portal doorway about 4.75 blocks tall and 4 wide (two feet, two pillars, a lintel, two finials) with a beam 24 blocks
 * tall in the middle: a bright purple beam 6/16 block wide, and a thin lighter panel between the pillars (there is no translucent
 * material, so the glow is a lighter colour; a box inside the beam would not show). Static, one texel per box, and seen through the fog.
 */
function gate(): MobModelDef {
	const stone = 0x9a4be0, frame = 0xc070ff, beam = 0xb060ff, panel = 0xdca8ff;
	return {
		name: GATE, scale: 1, fog: false, boxes: [
			box('static', [12, 2, 12], [-28, 0, 0], stone),
			box('static', [12, 2, 12], [28, 0, 0], stone),
			box('static', [8, 56, 8], [-28, 2, 0], frame),
			box('static', [8, 56, 8], [28, 2, 0], frame),
			box('static', [64, 8, 8], [0, 58, 0], frame),
			box('static', [12, 10, 12], [-28, 66, 0], stone),
			box('static', [12, 10, 12], [28, 66, 0], stone),
			box('static', [6, 384, 6], [0, 0, 0], beam),
			box('static', [48, 56, 2], [0, 2, 0], panel),
		],
	};
}

export function siegeModels(): MobModelDef[] {
	return [
		humanoid('zombie', 0.9, { skin: 0x5fa04a, shirt: 0x7a5a3a, pants: 0x3b4a6b, eye: 0x101010, shine: 0xffffff }),
		humanoid('runner', 0.85, { skin: 0xc04a3a, shirt: 0x802828, pants: 0x402020, eye: 0xfff0f0, pupil: 0x300808, brow: 0x501010 }),
		crawler(),
		gate(),
	];
}

/** Looks of the shots (a size in blocks and a colour). */
export function siegeProjectiles(): ProjectileDef[] {
	return [
		{ name: 'pebble', size: 0.2, color: 0xf5d58a, glow: true },
		{ name: 'berry', size: 0.22, color: 0xff3050, glow: true },
		{ name: 'ball', size: 0.3, color: 0xb8c4e8, glow: true },
	];
}
