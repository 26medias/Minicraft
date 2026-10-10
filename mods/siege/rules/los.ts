/**
 * Line of sight for the defences (spec B 8): steps `block()` along the segment and says whether anything solid stands in
 * the way. An unloaded cell (`block() = -1`) blocks, so a shot never flies into the dark.
 *
 * The segment runs in UNWRAPPED x (the caller passes `ax + api.dx(ax, bx)` as the end), so a shot across the planet seam is
 * a short segment; `block()` canonicalises x itself. The cell the segment starts in (the shooter) and the cell it ends in
 * (the target), plus one extra cell (the target's feet), are skipped: the shooter is a solid block, and a mob that stands
 * in a doorway must not block its own shot.
 *
 * `seeThrough` names block ids that never block (the Treasure Block and the pack's own defences): a shooter on the far side of the
 * treasure still sees the mobs. Walls and ground still block.
 *
 * One instance is reused for every test of a tick: it holds a per-id solid table and does not allocate while it runs.
 */
import type { ModApi } from '../../../src/mods/types';

export type LosReader = Pick<ModApi, 'block' | 'blockInfo'>;

const ID_RANGE = 65536;
/** Unknown, open, solid. */
const UNSET = 0, OPEN = 1, SOLID = 2;

export class LineOfSight {
	private readonly kind = new Uint8Array(ID_RANGE);

	constructor(private readonly reader: LosReader, private readonly step: number, private readonly seeThrough: ReadonlySet<number> = new Set()) {}

	/** Nothing solid (and nothing unloaded) between a and b, apart from the skipped cells. (ex, ey, ez) is the extra skipped cell, as a point inside it. */
	clear(ax: number, ay: number, az: number, bx: number, by: number, bz: number, ex: number, ey: number, ez: number): boolean {
		const tx = Math.floor(bx), ty = Math.floor(by), tz = Math.floor(bz);
		const fx = Math.floor(ex), fy = Math.floor(ey), fz = Math.floor(ez);
		const dx = bx - ax, dy = by - ay, dz = bz - az;
		const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
		const n = Math.max(1, Math.ceil(len / this.step));
		// The last cell looked at: a step that stays in it is not read again. The line starts in the shooter's cell, so that
		// cell counts as already seen (this is what skips it).
		let px = Math.floor(ax), py = Math.floor(ay), pz = Math.floor(az);
		for (let i = 1; i < n; i++) {
			const t = i / n;
			const cx = Math.floor(ax + dx * t), cy = Math.floor(ay + dy * t), cz = Math.floor(az + dz * t);
			if (cx === px && cy === py && cz === pz) continue;
			px = cx; py = cy; pz = cz;
			if (cx === tx && cy === ty && cz === tz) continue;
			if (cx === fx && cy === fy && cz === fz) continue;
			const id = this.reader.block(cx, cy, cz);
			if (id < 0) return false;
			if (this.solid(id)) return false;
		}
		return true;
	}

	private solid(id: number): boolean {
		let k = this.kind[id];
		if (k === UNSET) {
			k = this.reader.blockInfo(id).solid && !this.seeThrough.has(id) ? SOLID : OPEN;
			this.kind[id] = k;
		}
		return k === SOLID;
	}
}
