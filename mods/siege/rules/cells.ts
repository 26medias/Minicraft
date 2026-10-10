/**
 * Cell reads of the siege rules (spec B section 7): what a cell is (free, water, solid, lava, not loaded), whether a mob can
 * stand in it, and the one `nearTreasure` shape. The navigator has its own copy of the cell classes for speed; this one serves
 * the director (gate sites) and the mob AI (next-cells validation), and mirrors the navigator's standing rules so a path the
 * navigator found is a path this module accepts.
 *
 * Rules code: it reads the world only through the Mod API reads, keeps a per-id class table (`blockInfo` allocates) and has no clock.
 */
import type { Cell, ModApi } from '../../../src/mods/types';

export type CellApi = Pick<ModApi, 'block' | 'blockInfo' | 'canonX' | 'dx'>;

export const FREE = 0, WATER = 1, SOLID = 2, LAVA = 3, UNKNOWN = 4;
const UNSET = -1;
const ID_RANGE = 65536;

/** `ok`: a body can stand or hang here. `hold`: a cell it needs is not loaded. `bad`: it can not. */
export type Stand = 'ok' | 'hold' | 'bad';

export class Cells {
	private readonly cache = new Int8Array(ID_RANGE).fill(UNSET);

	constructor(private readonly api: CellApi) {}

	/** The class of the cell: FREE, WATER, SOLID, LAVA or UNKNOWN (unloaded). */
	cls(x: number, y: number, z: number): number {
		const id = this.api.block(x, y, z);
		if (id < 0) return UNKNOWN;
		if (id >= ID_RANGE) return this.classify(id);
		const c = this.cache[id];
		if (c !== UNSET) return c;
		return (this.cache[id] = this.classify(id));
	}

	private classify(id: number): number {
		const info = this.api.blockInfo(id);
		if (info.liquid === 'lava') return LAVA;
		if (info.liquid === 'water') return WATER;
		return info.solid ? SOLID : FREE;
	}

	/** True when a solid block touches the column on one of its four sides at level `y`. */
	hugs(x: number, y: number, z: number): boolean {
		return this.cls(x + 1, y, z) === SOLID || this.cls(x - 1, y, z) === SOLID || this.cls(x, y, z + 1) === SOLID || this.cls(x, y, z - 1) === SOLID;
	}

	/**
	 * Can a body of `height` cells (1 or 2) stand with its feet in this cell? Walkers need solid ground below; a climber may also
	 * hang on a wall (a solid block beside the column one level below, at or above the feet). Water at the feet is shallow water
	 * (a humanoid wades; the head must be free); lava anywhere in the body is `bad`; an unloaded cell it needs is `hold`.
	 */
	stand(x: number, y: number, z: number, height: number, climber: boolean): Stand {
		const below = this.cls(x, y - 1, z), feet = this.cls(x, y, z), head = height >= 2 ? this.cls(x, y + 1, z) : FREE;
		if (below === UNKNOWN || feet === UNKNOWN || head === UNKNOWN) return 'hold';
		if (feet === LAVA || head === LAVA || feet === SOLID || head === SOLID) return 'bad';
		if (below === SOLID) return (height >= 2 ? feet <= WATER && head === FREE : feet === FREE) ? 'ok' : 'bad';
		if (climber && (this.hugs(x, y - 1, z) || this.hugs(x, y, z) || this.hugs(x, y + 1, z))) return 'ok';
		return 'bad';
	}

	/** True when a body in this cell has a solid block in its feet or head cell. */
	blocked(x: number, y: number, z: number, height: number): boolean {
		return this.cls(x, y, z) === SOLID || (height >= 2 && this.cls(x, y + 1, z) === SOLID);
	}

	/** True when cell `c` shares a face with the treasure cell `t` (the 6-neighbourhood; x by the wrapped delta). */
	faceAdjacent(x: number, y: number, z: number, t: Cell): boolean {
		return Math.abs(this.api.dx(x, t.x)) + Math.abs(y - t.y) + Math.abs(z - t.z) === 1;
	}

	/** `nearTreasure`: the feet cell or the head cell of a body (`height` cells tall, feet at (x, y, z)) is face-adjacent to the treasure. */
	near(x: number, y: number, z: number, height: number, t: Cell): boolean {
		return this.faceAdjacent(x, y, z, t) || (height >= 2 && this.faceAdjacent(x, y + 1, z, t));
	}
}
