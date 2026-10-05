/** The ground questions every planner asks: where the surface is, what may be paved or built on, how far from kids. */
import type { Ownership } from '../../brain2/ownership.js';
import { groundTop } from '../../brain2/behaviours/site-search.js';
import { LIMITS } from '../../brain2/data/limits.data.js';
import type { WorldView } from '../../port.js';
import type { Vec3 } from '../../types.js';
import type { Blueprint } from '../library/draft.js';
import { LIBRARY } from '../library/registry.js';
import { ck, type Col } from './geometry.js';
import type { PlacedBuilding } from './state.js';

export const MAX_FILL = 4;

export const MAX_CUT = 3;

/** Kid-edited columns near the town area, bucketed by chunk, for the "12 from a kid's cell" rule. */
export class KidMap {
	private readonly buckets = new Map<string, Col[]>();
	constructor(world: WorldView, own: Ownership, centre: Col, r: number) {
		const c0x = Math.floor((centre.x - r) / 16), c1x = Math.floor((centre.x + r) / 16);
		const c0z = Math.floor((centre.z - r) / 16), c1z = Math.floor((centre.z + r) / 16);
		for (let cx = c0x; cx <= c1x; cx++) for (let cz = c0z; cz <= c1z; cz++) {
			for (const [x, y, z] of world.editedCellsInChunk(cx, cz)) {
				if (own.classify(x, y, z) !== 'kid') continue;
				const k = ck(cx, cz);
				const list = this.buckets.get(k) ?? [];
				list.push({ x, z });
				this.buckets.set(k, list);
			}
		}
	}
	near(x: number, z: number, r: number): boolean {
		for (let cx = Math.floor((x - r) / 16); cx <= Math.floor((x + r) / 16); cx++)
			for (let cz = Math.floor((z - r) / 16); cz <= Math.floor((z + r) / 16); cz++)
				for (const c of this.buckets.get(ck(cx, cz)) ?? []) if (Math.hypot(c.x - x, c.z - z) <= r) return true;
		return false;
	}
	get size(): number {
		let n = 0;
		for (const l of this.buckets.values()) n += l.length;
		return n;
	}
}

export interface TerrainCtx {
	world: WorldView; own: Ownership; spawn: Vec3; kids: KidMap;
	/** Boxes to keep off: other bots' builds, the foreman's plan, this bot's earlier towns. */
	avoid: ReadonlyArray<{ min: Vec3; max: Vec3 }>;
	/** How far plans keep from the KidMap's cells (default LIMITS.SITE_KID_DIST, 12; a city keeps KID_BUILD_GAP from protected builds). */
	kidDist?: number;
}

export const isTree = (name: string | null) => !!name && (name.endsWith('_log') || name.endsWith('_wood') || name.endsWith('_stem'));

const isIce = (name: string | null) => name === 'ice' || name === 'packed_ice' || name === 'blue_ice';

/** Cached terrain questions over one world view. */
export class Terrain {
	private readonly tops = new Map<string, number>();
	private readonly surf = new Map<string, number | string>();
	constructor(readonly c: TerrainCtx) {}

	top(x: number, z: number): number {
		const k = ck(x, z);
		let v = this.tops.get(k);
		if (v === undefined) {
			v = groundTop(this.c.world, x, z);
			this.tops.set(k, v);
		}
		return v;
	}

	avoided(x: number, z: number): boolean {
		return this.c.avoid.some((b) => x >= b.min.x - 1 && x <= b.max.x + 1 && z >= b.min.z - 1 && z <= b.max.z + 1);
	}

	/** The ground height of a column a street or a plaza may pave, or why not. */
	surface(x: number, z: number): number | string {
		const k = ck(x, z);
		const hit = this.surf.get(k);
		if (hit !== undefined) return hit;
		const v = this.judgeSurface(x, z);
		this.surf.set(k, v);
		return v;
	}

	private judgeSurface(x: number, z: number): number | string {
		const { world, own } = this.c;
		const g = this.top(x, z);
		if (g < 1) return 'no ground';
		if (Math.hypot(x - this.c.spawn.x, z - this.c.spawn.z) < LIMITS.SITE_SPAWN_DIST) return 'spawn';
		if (this.avoided(x, z)) return 'builds';
		if (own.classify(x, g, z) !== 'natural') return 'not-natural';
		// Ice over a lake is not ground.
		if (isIce(world.blockName(world.getBlock(x, g, z))) || world.isLiquid(world.getBlock(x, g - 1, z))) return 'liquid';
		for (let y = g + 1; y <= g + 3; y++) {
			const b = world.getBlock(x, y, z);
			if (world.isLiquid(b)) return 'liquid';
			if (b !== 0 && own.classify(x, y, z) !== 'natural') return 'not-natural';
			if (isTree(world.blockName(b))) return 'tree';
		}
		if (this.c.kids.near(x, z, this.c.kidDist ?? LIMITS.SITE_KID_DIST)) return 'kid-cells';
		return g;
	}

	/**
	 * The y of a deck (a pier, a dock, a bridge) one block above the water in this column, or why not: 'land' where
	 * there is no water, else the same reasons as `surface` (spawn, builds, kid-cells). Use it for any cell over water.
	 */
	deck(x: number, z: number): number | string {
		const v = this.surface(x, z);
		if (v !== 'liquid') return typeof v === 'number' ? 'land' : v;
		const w = waterTop(this.c.world, x, z);
		if (w === null) return 'liquid';
		if (this.c.kids.near(x, z, this.c.kidDist ?? LIMITS.SITE_KID_DIST)) return 'kid-cells';
		return w + 1;
	}
}

/** The y of the highest liquid (or ice) cell in a column of water, or null when its top is not water. */
export function waterTop(world: WorldView, x: number, z: number): number | null {
	for (let y = 255; y > 0; y--) {
		const v = world.getBlock(x, y, z);
		if (v === 0) continue;
		const n = world.blockName(v);
		return world.isLiquid(v) || n === 'ice' || n === 'packed_ice' || n === 'blue_ice' ? y : null;
	}
	return null;
}

/** Why a building cannot stand at this placement (null: it can). */
/** How much a lot's ground may differ from its floor, and whether trees in it may be cut (cities) or refuse it (villages). */
/** A coastal building (a port) needs at least this share of its lot over water. */
export const COASTAL_SHARE = 0.4;

const COASTAL = new Set(LIBRARY.filter((d) => d.coastal).map((d) => d.kind));

export interface LotLimits {
	maxCut: number; maxFill: number; trees: boolean;
	/**
	 * Water a lot may cover, at most this deep (estate bots, Julien 2026-10-05): the bot fills it with its foundation
	 * before anything else. Never lava, and only below the building's floor. Absent: no water at all.
	 */
	shallowWater?: number;
}

export const VILLAGE_LIMITS: LotLimits = { maxCut: MAX_CUT, maxFill: MAX_FILL, trees: false };

export function lotProblem(t: Terrain, bp: Blueprint, p: PlacedBuilding, taken: ReadonlySet<string>, lim: LotLimits = VILLAGE_LIMITS): string | null {
	const { world, own } = t.c;
	const b = p.box;
	for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) if (taken.has(ck(x, z))) return 'taken';
	const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
	if (Math.hypot(cx - t.c.spawn.x, cz - t.c.spawn.z) < LIMITS.SITE_SPAWN_DIST + (b.x1 - b.x0) / 2) return 'spawn';
	if (t.c.kids.near(cx, cz, (t.c.kidDist ?? LIMITS.SITE_KID_DIST) + Math.max(b.x1 - b.x0, b.z1 - b.z0) / 2)) return 'kid-cells';
	const top = p.floorY + bp.box.y1 + 1;
	if (top > 252) return 'too tall';
	const coastal = COASTAL.has(bp.kind);
	let wetCols = 0;
	for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) {
		if (t.avoided(x, z)) return 'builds';
		const g = t.top(x, z);
		if (g < 0) return 'no ground';
		if (isIce(world.blockName(world.getBlock(x, g, z))) || world.isLiquid(world.getBlock(x, g - 1, z))) return 'liquid';
		// Water over the ground: shallow, for a bot that fills it; any depth under a coastal building's deck.
		let wet = g;
		while ((lim.shallowWater || coastal) && world.isLiquid(world.getBlock(x, wet + 1, z))) {
			if (world.blockName(world.getBlock(x, wet + 1, z)) !== 'water') return 'liquid';
			wet++;
		}
		const deck = coastal && wet > g;
		if (deck) {
			wetCols++;
			if (wet >= p.floorY) return 'liquid';
			if (p.floorY - wet > lim.maxFill) return 'too steep (fill)';
		} else {
			if (g - p.floorY > lim.maxCut) return 'too steep (cut)';
			if (p.floorY - g > lim.maxFill) return 'too steep (fill)';
			if (wet - g > (lim.shallowWater ?? 0)) return 'deep water';
			if (wet > g && wet >= p.floorY) return 'liquid';
		}
		for (let y = Math.min(g, p.floorY); y <= top; y++) {
			if (y > g && y <= wet) continue;
			const v = world.getBlock(x, y, z);
			if (world.isLiquid(v)) return 'liquid';
			if (v === 0) continue;
			if (own.classify(x, y, z) !== 'natural') return 'not-natural';
			if (y > g && !lim.trees && isTree(world.blockName(v))) return 'tree';
		}
	}
	if (coastal && wetCols < COASTAL_SHARE * (b.x1 - b.x0 + 1) * (b.z1 - b.z0 + 1)) return 'not by the water';
	return null;
}

/** What lies around a centre (ground blocks and tree logs), for the style. */
export function landCounts(world: WorldView, c: Col, r = 20): Record<string, number> {
	const out: Record<string, number> = {};
	for (let dx = -r; dx <= r; dx += 2) for (let dz = -r; dz <= r; dz += 2) {
		const x = c.x + dx, z = c.z + dz;
		const g = groundTop(world, x, z);
		if (g < 0) continue;
		const name = world.blockName(world.getBlock(x, g, z));
		if (name) out[name] = (out[name] ?? 0) + 1;
		for (let y = g + 1; y <= g + 8; y++) {
			const n = world.blockName(world.getBlock(x, y, z));
			if (n && n.endsWith('_log')) {
				out[n] = (out[n] ?? 0) + 1;
				break;
			}
		}
	}
	return out;
}
