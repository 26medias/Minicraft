/** Columns, directions and boxes, and the frame a blueprint is drawn in (x right, z back from the front). */
import type { Blueprint } from '../library/draft.js';

export interface Col { x: number; z: number }

export interface Dir { x: number; z: number }

export interface Box { x0: number; x1: number; z0: number; z1: number }

export const ck = (x: number, z: number) => `${x},${z}`;

/** Local (lx, lz) of a building to world columns: x along `right`, z along `back` (away from the street). */
export function toWorld(p: { origin: Col; front: Dir }, lx: number, lz: number): Col {
	const back = { x: -p.front.x, z: -p.front.z };
	const right = { x: -p.front.z, z: p.front.x };
	return { x: p.origin.x + lx * right.x + lz * back.x, z: p.origin.z + lx * right.z + lz * back.z };
}

export function worldBox(bp: Blueprint, p: { origin: Col; front: Dir }): Box {
	const a = toWorld(p, bp.box.x0, bp.box.z0), b = toWorld(p, bp.box.x1, bp.box.z1);
	return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) };
}

export const boxCols = (b: Box): Col[] => {
	const out: Col[] = [];
	for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) out.push({ x, z });
	return out;
};

/** A street's columns: `start + dir·k`, `half` cells each side of its centre line (default 1). */
export function streetCols(s: { start: Col; dir: Dir; len: number; half?: number }): Col[] {
	const p = { x: -s.dir.z, z: s.dir.x };
	const h = s.half ?? 1;
	const out: Col[] = [];
	for (let k = 0; k < s.len; k++) for (let o = -h; o <= h; o++) out.push({ x: s.start.x + s.dir.x * k + p.x * o, z: s.start.z + s.dir.z * k + p.z * o });
	return out;
}
