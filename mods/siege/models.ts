/**
 * Mob models and projectile looks (spec B 4 and 5.3). Boxes are whole units of 1/16 block. The frame of a model: the origin is
 * the middle of the mob's feet, y is up, and the front looks toward -z (yaw 0). Each box is written by its BOTTOM-CENTRE `at`
 * (x, y, z from the origin); `box()` turns it into the `pos` of a `MobBox`, in the one place that knows the convention.
 * A `pivot` is a point in the same frame: the joint a limb swings from.
 * The heads (eyes), the beetle's back and the gate use marks and accents; every other box is one flat colour, so a model packs into a small texture.
 *
 * The models: `zombie` (green), `runner` (red, a little smaller), `crawler` (a round purple beetle with yellow back spots: body, head, six legs
 * `leg0..leg5`; the even legs and the odd legs make the two tripods of its walk), `gate` (a stone-green portal arch with eyes, a dark starry doorway and a tall beam).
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

// ---- The gate. Inspired by an end portal: a dark stone-green frame with glowing eyes, a black-teal doorway with pale star specks, a bright beam. ----

type Mark = NonNullable<MobBox['marks']>[number];

/** A small whole-number hash of a cell, so the same gate is drawn on every client and in every run (no `Math.random`). */
function hash(x: number, y: number, seed: number): number {
	let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(seed + 1, 1274126177);
	h = Math.imul(h ^ (h >>> 13), 1103515245);
	return ((h ^ (h >>> 16)) >>> 0) % 1000;
}

/** Joins the cells of one row that have the same colour into one mark each (a model with fewer marks is a smaller pack). */
function runs(face: Mark['face'], w: number, h: number, cell: number, pick: (cx: number, cy: number) => number | null): Mark[] {
	const out: Mark[] = [];
	for (let cy = 0; cy * cell < h; cy++) {
		let start = 0, color: number | null = null;
		const flush = (end: number): void => {
			if (color !== null) out.push({ face, rect: [start * cell, cy * cell, Math.min(end * cell, w) - start * cell, Math.min(cell, h - cy * cell)], color });
		};
		const cols = Math.ceil(w / cell);
		for (let cx = 0; cx <= cols; cx++) {
			const c = cx < cols ? pick(cx, cy) : null;
			if (c !== color) { flush(cx); start = cx; color = c; }
		}
	}
	return out;
}

const STONE = { base: 0x2b3d34, light: 0x38503f, dark: 0x22312a, mortar: 0x141d19 };

/** Mottled dark stone on one face: patches of 2 units in a lighter and a darker green, and a mortar line between the courses. */
function stone(face: Mark['face'], w: number, h: number, seed: number, course = 0): Mark[] {
	const patches = runs(face, w, h, 2, (cx, cy) => {
		const r = hash(cx, cy, seed);
		return r < 170 ? STONE.light : r < 340 ? STONE.dark : null;
	});
	const lines: Mark[] = [];
	if (course > 0) for (let y = course - 1; y < h - 1; y += course) lines.push({ face, rect: [0, y, w, 1], color: STONE.mortar });
	return [...patches, ...lines];
}

/** An eye in a socket, in the middle of a face w wide: a dark socket, a green glow, a pale iris and a dark pupil. */
function eye(face: Mark['face'], w: number, top: number): Mark[] {
	const x = (w - 10) / 2;
	return [
		{ face, rect: [x, top, 10, 10], color: 0x0b1210 },
		{ face, rect: [x + 1, top + 1, 8, 8], color: 0x1f7a58 },
		{ face, rect: [x + 2, top + 2, 6, 6], color: 0x62f0b4 },
		{ face, rect: [x + 3, top + 3, 4, 4], color: 0xcaffe8 },
		{ face, rect: [x + 4, top + 4, 2, 2], color: 0x0c4a3c },
	];
}

const DEEP = { black: 0x02090c, base: 0x05161c, mid: 0x0a2c34, glow: 0x0f4650, rim: 0x14646a, star: 0xcdfff4, starDim: 0x7fe2d6 };

/**
 * The doorway surface, one face: dark teal with slow swirling bands of a slightly lighter teal, a glow along the rim and a few pale
 * star specks. A spiral of two arms plus a sine ripple decides the band of every 2-unit cell. The two faces get different seeds, so the stars differ.
 */
function portal(face: Mark['face'], w: number, h: number, seed: number): Mark[] {
	const cw = w / 2, ch = h / 2;
	const swirl = runs(face, w, h, 2, (cx, cy) => {
		const edge = Math.min(cx, cy, cw - 1 - cx, ch - 1 - cy);
		if (edge === 0) return DEEP.rim;
		if (edge === 1) return DEEP.mid;
		const u = cx - cw / 2, v = cy - ch / 2;
		const f = 1.3 * Math.sin(2 * Math.atan2(v, u) + 0.32 * Math.hypot(u, v) + seed) + 0.7 * Math.sin(0.5 * u + 0.4 * v + 2 * seed);
		return f > 1.6 ? DEEP.glow : f > 0.9 ? DEEP.mid : f < -0.9 ? DEEP.black : null;
	});
	const stars: Mark[] = [];
	for (let k = 0; k < 14; k++) {
		const x = 4 + (hash(k, 1, seed) % (w - 9)), y = 4 + (hash(k, 2, seed) % (h - 9));
		const big = k < 5;
		stars.push({ face, rect: [x, y, big ? 2 : 1, big ? 2 : 1], color: big ? DEEP.star : DEEP.starDim });
	}
	return [...swirl, ...stars];
}

/**
 * The gate: a stone-green portal arch about 4.75 blocks tall and 4 wide (two pillars, a lintel, two crowns, a threshold) with a black-teal
 * doorway between the pillars and a beam 24 blocks tall in the middle. The frame is dark stone with a glowing eye in each pillar; the
 * doorway is dark with pale star specks; the beam is flat, bright mint and 6/16 block wide, seen through the fog. Both sides of the arch
 * are drawn (`front` toward -z and `back` toward +z). The beam is the first box and its colour is shared with nothing else, so the owner
 * colour band (a tinted gate, multiplayer) turns the whole beam into the owner's colour. Static; there is no translucent material and no
 * shimmer, so the glow is colour only.
 */
function gate(): MobModelDef {
	const beam = 0x8affd0;
	const face = (w: number, h: number, seed: number, course: number, extra: (f: Mark['face']) => Mark[] = () => []): Mark[] =>
		(['front', 'back'] as const).flatMap((f, i) => [...stone(f, w, h, seed + i, course), ...extra(f)]);
	const pillar: Mark[] = [
		...face(12, 56, 3, 14, (f) => eye(f, 12, 20)),
		...stone('side', 8, 56, 9, 14),
	];
	const lintel: Mark[] = [
		...face(64, 8, 5, 0, (f) => [
			{ face: f, rect: [27, 0, 1, 8], color: STONE.mortar }, { face: f, rect: [36, 0, 1, 8], color: STONE.mortar },
			{ face: f, rect: [31, 3, 2, 2], color: 0x62f0b4 },
		]),
		...stone('side', 8, 8, 6),
	];
	const crown: Mark[] = [
		...face(12, 10, 7, 0),
		...stone('side', 12, 10, 8),
		{ face: 'top' as const, rect: [0, 0, 12, 12], color: STONE.mortar },
		{ face: 'top' as const, rect: [2, 2, 8, 8], color: 0x1f7a58 },
		{ face: 'top' as const, rect: [4, 4, 4, 4], color: 0x8affd0 },
	];
	return {
		name: GATE, scale: 1, fog: false, boxes: [
			box('static', [6, 384, 6], [0, 0, 0], beam),
			box('static', [68, 2, 12], [0, 0, 0], STONE.base, { marks: stone('top', 68, 12, 11) }),
			box('static', [12, 56, 8], [-26, 2, 0], STONE.base, { marks: pillar }),
			box('static', [12, 56, 8], [26, 2, 0], STONE.base, { marks: pillar }),
			box('static', [64, 8, 8], [0, 58, 0], STONE.base, { marks: lintel }),
			box('static', [12, 10, 12], [-26, 66, 0], STONE.base, { marks: crown }),
			box('static', [12, 10, 12], [26, 66, 0], STONE.base, { marks: crown }),
			box('static', [40, 56, 2], [0, 2, 0], DEEP.base, { marks: [...portal('front', 40, 56, 1), ...portal('back', 40, 56, 4)] }),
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
