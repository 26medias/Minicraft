/**
 * Road profiles: the surface height of every column of a run, graded. The grade rule (spec §2): a step is exactly one
 * block, and after a step the next two transitions are flat, so a road rises at most 1 block per 3 columns.
 */

/** The cap on how low the road may go: one height for every column, or one per column (a bridge over water: waterTop + 1). */
export interface ProfileOpts { floor?: number | number[] }

/** Flat transitions that must follow a step. */
const FLAT_AFTER_STEP = 2;

/** Weights: a block of cut or fill dwarfs a step, so steps only break ties. */
const W_BLOCK = 1000;
const W_STEP = 1;

/** Whether `y` obeys the grade rule: steps of at most 1, and at least 3 transitions between two steps (a literal: the DP's oracle must not share its constant). */
export function gradeOk(y: readonly number[]): boolean {
	let lastStep = -Infinity;
	for (let t = 0; t < y.length - 1; t++) {
		const d = Math.abs(y[t + 1] - y[t]);
		if (d > 1) return false;
		if (d === 1) {
			if (t - lastStep < 3) return false;
			lastStep = t;
		}
	}
	return true;
}

/**
 * The height of each column of a run: the grade-legal profile from `y0` (first column) to `y1` (last column) that
 * minimises cut plus fill, Σ|y[i] − ground[i]|, never below `opts.floor`. Null when no legal profile exists (the
 * ends differ by more than the grade allows over the run's length, or an end is below the floor). Ties go to the
 * lower profile with fewer steps; the result is deterministic.
 */
export function gradeProfile(ground: number[], y0: number, y1: number, opts: ProfileOpts = {}): number[] | null {
	const n = ground.length;
	if (n === 0) return [];
	const floorAt = (i: number): number => (typeof opts.floor === 'number' ? opts.floor : opts.floor?.[i] ?? -Infinity);
	if (y0 < floorAt(0) || y1 < floorAt(n - 1)) return null;
	if (n === 1) return y0 === y1 ? [y0] : null;
	let lo = Math.min(y0, y1), hi = Math.max(y0, y1);
	for (let i = 0; i < n; i++) {
		lo = Math.min(lo, ground[i]);
		hi = Math.max(hi, ground[i], Number.isFinite(floorAt(i)) ? floorAt(i) : hi);
	}
	const H = hi - lo + 1, S = FLAT_AFTER_STEP + 1;
	// cost[(i * H + (y - lo)) * S + need]: the cheapest way to stand at height y in column i with `need` flat transitions owed.
	const cost = new Float64Array(n * H * S).fill(Infinity);
	const from = new Int32Array(n * H * S).fill(-1);
	const at = (i: number, y: number, need: number) => (i * H + (y - lo)) * S + need;
	cost[at(0, y0, 0)] = Math.abs(y0 - ground[0]) * W_BLOCK;
	for (let i = 0; i + 1 < n; i++) {
		const f = floorAt(i + 1);
		for (let y = lo; y <= hi; y++) {
			for (let need = 0; need < S; need++) {
				const here = at(i, y, need);
				const c = cost[here];
				if (c === Infinity) continue;
				const relax = (y2: number, need2: number, extra: number) => {
					if (y2 < lo || y2 > hi || y2 < f) return;
					const next = at(i + 1, y2, need2);
					const c2 = c + Math.abs(y2 - ground[i + 1]) * W_BLOCK + extra;
					if (c2 < cost[next]) {
						cost[next] = c2;
						from[next] = here;
					}
				};
				relax(y, Math.max(need - 1, 0), 0);
				if (need === 0) {
					relax(y - 1, FLAT_AFTER_STEP, W_STEP);
					relax(y + 1, FLAT_AFTER_STEP, W_STEP);
				}
			}
		}
	}
	let best = -1;
	for (let need = 0; need < S; need++) {
		const k = at(n - 1, y1, need);
		if (cost[k] < (best < 0 ? Infinity : cost[best])) best = k;
	}
	if (best < 0) return null;
	const out = new Array<number>(n);
	for (let i = n - 1, k = best; i >= 0; i--) {
		out[i] = lo + (Math.floor(k / S) % H);
		k = from[k];
	}
	return out;
}
