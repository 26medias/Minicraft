import type { MobBox, MobModelDef } from '../../mods/types';

/** Test models for the mob renderer: shaped like the siege mobs, owned by no pack. Units of 1/16 block; `pos` is the bottom centre of a box. */

const SKIN = 0x6fbf5a;
const EYE = 0x202020;

function humanoidBoxes(skin: number, shirt: number, pants: number): MobBox[] {
	return [
		{ role: 'head', size: [8, 8, 8], pos: [0, 24, 0], color: skin, marks: [
			{ face: 'front', rect: [1, 3, 2, 1], color: EYE },
			{ face: 'front', rect: [5, 3, 2, 1], color: EYE },
			{ face: 'top', rect: [0, 0, 8, 3], color: 0x3a2a1a },
		] },
		{ role: 'body', size: [8, 12, 4], pos: [0, 12, 0], color: shirt },
		{ role: 'armL', size: [4, 12, 4], pos: [-6, 12, 0], color: skin, accent: shirt },
		{ role: 'armR', size: [4, 12, 4], pos: [6, 12, 0], color: skin, accent: shirt },
		{ role: 'legL', size: [4, 12, 4], pos: [-2, 0, 0], color: pants },
		{ role: 'legR', size: [4, 12, 4], pos: [2, 0, 0], color: pants },
	];
}

export const HUMANOID: MobModelDef = { name: 'zombie', scale: 1, boxes: humanoidBoxes(SKIN, 0x3b6ea5, 0x35405a) };
export const RUNNER: MobModelDef = { name: 'runner', scale: 1, boxes: humanoidBoxes(0xc94a3a, 0x8a2a2a, 0x4a2a2a) };

/** A beetle: body, head, six legs. Legs 0..2 on the left, 3..5 on the right, front to back. */
export const CRAWLER: MobModelDef = {
	name: 'crawler', scale: 1, boxes: [
		{ role: 'body', size: [6, 4, 10], pos: [0, 3, 0], color: 0x6a3a8a },
		{ role: 'head', size: [5, 4, 5], pos: [0, 3, -7], color: 0x4a2a6a, marks: [
			{ face: 'front', rect: [0, 1, 1, 1], color: 0xffee88 },
			{ face: 'front', rect: [4, 1, 1, 1], color: 0xffee88 },
		] },
		...[0, 1, 2, 3, 4, 5].map((i): MobBox => ({
			role: `leg${i}` as MobBox['role'], size: [1, 3, 1], pos: [i < 3 ? -4 : 4, 0, -3 + (i % 3) * 3], color: 0x2a1a3a,
		})),
	],
};

/** The gate beam: 24 blocks tall, static, seen through the fog. */
export const BEAM: MobModelDef = {
	name: 'beam', scale: 1, fog: false, boxes: [
		{ role: 'static', size: [4, 384, 4], pos: [0, 0, 0], color: 0xb050ff },
		{ role: 'static', size: [16, 2, 4], pos: [0, 3, 0], color: 0xb050ff },
	],
};

/** `n` flat legs-only boxes: a model of known box count for the cap tests. */
export function boxesModel(name: string, n: number): MobModelDef {
	return {
		name, scale: 1,
		boxes: Array.from({ length: n }, (_, i): MobBox => ({ role: i === 0 ? 'body' : 'static', size: [2, 2, 2], pos: [i, 0, 0], color: 0x808080 })),
	};
}
