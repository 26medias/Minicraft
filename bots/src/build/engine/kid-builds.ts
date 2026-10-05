/**
 * Noah's builds, for the city bot (Julien's rule, 2026-10-04): a kid who helps should not freeze the city. A cluster of
 * at least KID_BUILD_MIN blocks a kid placed close together is a real build: protected (never touched, nothing planned
 * within a small gap of it) and joined to the city by a path. Anything smaller, and every cell a kid dug, counts as
 * natural ground: the city may clear it or build over it. The body buffer around a kid, the blast clearance and the
 * rest of judgeSafety are unchanged.
 *
 * `LenientOwnership` is the Ownership the city bot uses: it answers 'natural' for a kid cell that is not part of a
 * protected build, so every rule written against `classify` (judgeSafety's kid-cell buffer, the planners' natural
 * checks, the KidMap) sees only the protected builds.
 */
import { Ownership } from '../../brain2/ownership.js';
import type { WorldView } from '../../port.js';
import type { Box, Col } from './geometry.js';

export const KID_BUILD_MIN = 25;
/** Cells this close (in every axis) belong to the same build. */
export const KID_BUILD_LINK = 2;
/** Nothing the city plans comes closer than this to a protected build (a village keeps 12 from any kid cell). */
export const KID_BUILD_GAP = 3;

export interface KidBuild { key: string; cells: number; box: Box & { y0: number; y1: number } }

const k3 = (x: number, y: number, z: number) => `${x},${y},${z}`;

/**
 * The kid builds within `r` of `centre`: the kid-placed (non-air) cells, joined when within KID_BUILD_LINK of each
 * other, keeping the clusters of at least `min` cells.
 */
export function findKidBuilds(world: WorldView, isKid: (x: number, y: number, z: number) => boolean, centre: Col, r: number, min = KID_BUILD_MIN): { builds: KidBuild[]; cells: Set<string> } {
	const placed = new Map<string, [number, number, number]>();
	for (let cx = Math.floor((centre.x - r) / 16); cx <= Math.floor((centre.x + r) / 16); cx++) {
		for (let cz = Math.floor((centre.z - r) / 16); cz <= Math.floor((centre.z + r) / 16); cz++) {
			for (const [x, y, z] of world.editedCellsInChunk(cx, cz)) {
				if (world.getBlock(x, y, z) === 0 || !isKid(x, y, z)) continue;
				placed.set(k3(x, y, z), [x, y, z]);
			}
		}
	}
	const seen = new Set<string>();
	const builds: KidBuild[] = [];
	const cells = new Set<string>();
	for (const [k, start] of placed) {
		if (seen.has(k)) continue;
		const group: Array<[number, number, number]> = [];
		const queue = [start];
		seen.add(k);
		while (queue.length) {
			const c = queue.pop()!;
			group.push(c);
			const L = KID_BUILD_LINK;
			for (let dx = -L; dx <= L; dx++) for (let dy = -L; dy <= L; dy++) for (let dz = -L; dz <= L; dz++) {
				const nk = k3(c[0] + dx, c[1] + dy, c[2] + dz);
				if (seen.has(nk) || !placed.has(nk)) continue;
				seen.add(nk);
				queue.push(placed.get(nk)!);
			}
		}
		if (group.length < min) continue;
		const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
		for (const [x, y, z] of group) {
			box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x);
			box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
			box.z0 = Math.min(box.z0, z); box.z1 = Math.max(box.z1, z);
			cells.add(k3(x, y, z));
		}
		builds.push({ key: `${Math.round((box.x0 + box.x1) / 2)},${Math.round((box.z0 + box.z1) / 2)}`, cells: group.length, box });
	}
	return { builds, cells };
}

/** Whether (x, z) is within `gap` (across) of a build's box, at a height near it. */
export function nearBuild(builds: readonly KidBuild[], x: number, y: number, z: number, gap = KID_BUILD_GAP): boolean {
	return builds.some((b) => x >= b.box.x0 - gap && x <= b.box.x1 + gap && z >= b.box.z0 - gap && z <= b.box.z1 + gap && y >= b.box.y0 - gap && y <= b.box.y1 + gap);
}

/** Ownership for the city bot: a kid cell outside every protected build counts as natural. */
export class LenientOwnership extends Ownership {
	private protectedCells = new Set<string>();

	/** The kid cells (by the strict rule) of protected builds; refresh with `refresh`. */
	isProtected(x: number, y: number, z: number): boolean {
		return this.protectedCells.has(k3(x, y, z));
	}

	/** The strict classification (any kid edit is a kid cell). */
	strict(x: number, y: number, z: number): 'natural' | 'bot' | 'kid' {
		return super.classify(x, y, z);
	}

	override classify(x: number, y: number, z: number): 'natural' | 'bot' | 'kid' {
		const c = super.classify(x, y, z);
		return c === 'kid' && !this.protectedCells.has(k3(x, y, z)) ? 'natural' : c;
	}

	/** Finds the protected builds around `centre` again (a kid builds while the city grows). */
	refresh(world: WorldView, centre: Col, r: number): KidBuild[] {
		const { builds, cells } = findKidBuilds(world, (x, y, z) => super.classify(x, y, z) === 'kid', centre, r);
		this.protectedCells = cells;
		// Only the kid-cell sets depend on what is protected; the ownership checks per chunk stay valid (clearing those
		// made every refresh re-check every owned cell: seconds for a big city).
		this.forgetKids();
		return builds;
	}
}
