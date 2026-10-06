/**
 * Routing a road between two heights: an A* over columns (4-connected, direction-aware), then a graded profile along
 * the path (road-profile.ts), then the kind of every stretch: `ground` (graded cut and fill), `tunnel` (a deep cut,
 * bored) or `bridge` (water, or a dry gap too deep to fill). Pure given a `RoadFacts`; `WorldFacts` reads a world.
 */
import { groundTop } from '../../brain2/behaviours/site-search.js';
import type { WorldView } from '../../port.js';
import type { Slicer } from '../../shared/slice.js';
import { ck, type Box, type Col } from '../engine/geometry.js';
import { waterTop as waterTopOf } from '../engine/terrain.js';
import { gradeProfile } from '../library/road-profile.js';

export type { Col };

export type RunKind = 'ground' | 'tunnel' | 'bridge';

/** A straight (tunnel, bridge) or bendy (ground) stretch of the route, one profile height per column. */
export type Run = {
	kind: RunKind;
	/** The centre-line columns, in order. */
	cols: Col[];
	/** The road surface block's y per column. */
	y: number[];
	/** The ground's top block y per column (the lake bed or the gap's bottom under a bridge). */
	ground: number[];
	/** A bridge run's architecture (library/bridges.ts `BridgeKind`; the planner sets it from the span). */
	bridge?: 'deck' | 'pier' | 'arch' | 'suspension';
	/** A bridge run's floor under each column, where its piers stand (equal to `ground`). */
	floor?: number[];
};

/** The whole route: runs in order, adjacent columns, `length` columns in all. */
export type Route = { runs: Run[]; length: number };

export type RouteErr = { err: 'unroutable' | 'too-steep' };

export type CellKind = 'air' | 'solid' | 'liquid';

/** What the router asks of the world, column by column. */
export interface RoadFacts {
	/** The y of the topmost solid ground block (looking through trees), or −1 where there is none. */
	top(x: number, z: number): number;
	/** The y of the topmost water cell when a column's top is water, else null. */
	waterTop(x: number, z: number): number | null;
	/** Columns the road must not use: the kid ring, other districts' builds, the spawn area. */
	blocked(x: number, z: number): boolean;
	/** One cell: solid, liquid (water or lava), or air (including plants). */
	cellAt(x: number, y: number, z: number): CellKind;
}

/** The costs and limits of the search and of the run decisions (spec §3.3). */
export const ROAD_COST = {
	/** Search nodes expanded before giving up (`unroutable`). */
	NODE_CAP: 40000,
	/** The box around the two ends the search may use. */
	MARGIN: 24,
	/** A ground column. */
	GROUND: 1,
	/** A bridge column (water under the road's width). */
	BRIDGE: 3,
	/** A block of rock a tunnel removes; a tunnel column is a 4-high prism. */
	ROCK: 2,
	/** A turn (a bend is dearer on a wet column: bridges and tunnels are straight). */
	TURN: 3,
	TURN_WET: 12,
	/** An end within this many columns of the x seam (0 or 511) is `unroutable` (no wrap in v1). */
	SEAM: 24,
	/** A tunnel or bridge run is at least this many columns. */
	MIN_RUN: 4,
	/** A cut deeper than this for TUNNEL_COLS columns or more is a tunnel. */
	TUNNEL_DEPTH: 3,
	TUNNEL_COLS: 6,
	/** A dry gap needing more fill than this is a bridge. */
	FILL_MAX: 6,
	/** The tallest pier. */
	PIER_MAX: 20,
	/** Searches redone after a refused tunnel. */
	RETRIES: 4,
} as const;

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

const WORLD = 512;

/**
 * Every column the road of the whole path covers: within `half` of a centre column, with the centre it follows (the
 * nearest; ties to the earlier) and whether it is an outer lane (`half` 2 or more: a lateral offset of `half`; at a
 * bend, a Chebyshev distance of `half`). Take the footprint of the whole path, never of one run (a run's own squares
 * would overlap the next run's). Columns beyond the path's two end columns (the neighbouring road's) are left out.
 */
export function footprint(cols: readonly Col[], half: number): Array<{ x: number; z: number; i: number; edge: boolean }> {
	const best = new Map<string, { x: number; z: number; i: number; d2: number; dx: number; dz: number }>();
	cols.forEach((c, i) => {
		for (let dx = -half; dx <= half; dx++) {
			for (let dz = -half; dz <= half; dz++) {
				const x = c.x + dx, z = c.z + dz, d2 = dx * dx + dz * dz, k = ck(x, z);
				const prev = best.get(k);
				if (!prev || d2 < prev.d2) best.set(k, { x, z, i, d2, dx, dz });
			}
		}
	});
	const edge = (b: { i: number; dx: number; dz: number }) => {
		if (half < 2) return false;
		const p = cols[Math.max(0, b.i - 1)], q = cols[Math.min(cols.length - 1, b.i + 1)];
		const ax = Math.sign(q.x - p.x), az = Math.sign(q.z - p.z);
		const lateral = az === 0 && ax !== 0 ? b.dz : ax === 0 && az !== 0 ? b.dx : Math.max(Math.abs(b.dx), Math.abs(b.dz));
		return Math.abs(lateral) === half;
	};
	// Beyond an end: the offset points further out than the end column, along the path's first or last step.
	const beyond = (b: { i: number; dx: number; dz: number }) => {
		const n = cols.length;
		if (n < 2 || (b.i !== 0 && b.i !== n - 1)) return false;
		const o = b.i === 0 ? cols[0] : cols[n - 1], p = b.i === 0 ? cols[1] : cols[n - 2];
		return b.dx * Math.sign(o.x - p.x) + b.dz * Math.sign(o.z - p.z) > 0;
	};
	return [...best.values()].filter((b) => !beyond(b)).sort((a, b) => a.i - b.i || a.x - b.x || a.z - b.z).map((b) => ({ x: b.x, z: b.z, i: b.i, edge: edge(b) }));
}

/** The cells a tunnel along straight `cols` removes: per column the width `2·half+1`, from the floor up to the cell 3 above the highest floor of its neighbours (a step's lower side needs the jump's room). */
export function prismCells(cols: readonly Col[], y: readonly number[], half: number): Array<{ x: number; y: number; z: number; i: number; k: number }> {
	const dx = cols.length > 1 ? Math.sign(cols[1].x - cols[0].x) : 1;
	const dz = cols.length > 1 ? Math.sign(cols[1].z - cols[0].z) : 0;
	const out: Array<{ x: number; y: number; z: number; i: number; k: number }> = [];
	for (let i = 0; i < cols.length; i++) {
		const top = Math.max(y[i], y[i - 1] ?? y[i], y[i + 1] ?? y[i]) + 3 + (i === 0 || i === cols.length - 1 ? 1 : 0);
		for (let k = -half; k <= half; k++) for (let yy = y[i]; yy <= top; yy++) out.push({ x: cols[i].x - dz * k, y: yy, z: cols[i].z + dx * k, i, k });
	}
	return out;
}

/** Air cells in the prism's shell that are one connected hollow bigger than this are a cave. */
const CAVE_CELLS = 12;

/**
 * Why a tunnel along straight `cols` at heights `y` must not be bored, or null: a liquid (water or lava) in its clear
 * volume or the one-cell shell around it (the blast would let it in), or a cave: more than 12 connected underground
 * air cells touching the volume or its shell. `own` holds the keys (`x,y,z`) of the road's own prisms (this run's and the
 * route's other tunnel pieces'): air there is the road's bore, not a cave, so a resumed or later element is not refused for it.
 */
export function tunnelFlaws(read: Pick<RoadFacts, 'cellAt' | 'top'>, cols: readonly Col[], y: readonly number[], half: number, own?: ReadonlySet<string>): string | null {
	const cells = prismCells(cols, y, half);
	const mine = new Set<string>(own);
	for (const c of cells) mine.add(`${c.x},${c.y},${c.z}`);
	const near = new Map<string, { x: number; y: number; z: number }>();
	for (const c of cells) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) {
		const p = { x: c.x + a, y: c.y + b, z: c.z + d };
		near.set(`${p.x},${p.y},${p.z}`, p);
	}
	for (const p of near.values()) if (read.cellAt(p.x, p.y, p.z) === 'liquid') return `liquid at ${p.x},${p.y},${p.z}`;
	const hollow = (x: number, yy: number, z: number) => !mine.has(`${x},${yy},${z}`) && read.cellAt(x, yy, z) === 'air' && yy < read.top(x, z);
	const seen = new Set<string>();
	for (const [k0, p0] of near) {
		if (seen.has(k0) || !hollow(p0.x, p0.y, p0.z)) continue;
		let n = 0;
		const queue = [p0];
		seen.add(k0);
		while (queue.length && n <= CAVE_CELLS) {
			const p = queue.pop()!;
			n++;
			for (const [a, b, d] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
				const q = { x: p.x + a, y: p.y + b, z: p.z + d }, k = `${q.x},${q.y},${q.z}`;
				if (seen.has(k) || !hollow(q.x, q.y, q.z)) continue;
				seen.add(k);
				queue.push(q);
			}
		}
		if (n > CAVE_CELLS) return `cave pocket at ${p0.x},${p0.y},${p0.z}`;
	}
	return null;
}

/** Facts read from a world, cached (columns stay cached across the engine's radius retries). */
export class WorldFacts implements RoadFacts {
	private readonly tops = new Map<string, number>();
	private readonly waters = new Map<string, number | null>();
	constructor(readonly world: WorldView, private readonly isBlocked: (x: number, z: number) => boolean = () => false) {}

	top(x: number, z: number): number {
		const k = ck(x, z);
		let v = this.tops.get(k);
		if (v === undefined) this.tops.set(k, (v = groundTop(this.world, x, z)));
		return v;
	}

	waterTop(x: number, z: number): number | null {
		const k = ck(x, z);
		let v = this.waters.get(k);
		if (v === undefined) this.waters.set(k, (v = waterTopOf(this.world, x, z)));
		return v;
	}

	/** Blocked by the caller, or a column whose water is lava: a road never bridges lava (the piers would be refused). */
	blocked(x: number, z: number): boolean {
		if (this.isBlocked(x, z)) return true;
		const wt = this.waterTop(x, z);
		return wt !== null && this.world.blockName(this.world.getBlock(x, wt, z)) === 'lava';
	}

	cellAt(x: number, y: number, z: number): CellKind {
		const v = this.world.getBlock(x, y, z);
		return this.world.isLiquid(v) ? 'liquid' : this.world.isSolid(v) ? 'solid' : 'air';
	}

	/** The columns cached so far. */
	get cached(): number {
		return this.tops.size;
	}

	/** Reads the ground and water of every column of `box`, yielding to the event loop per the slicer; columns already read are not read again. */
	async fill(box: Box, slicer: Slicer): Promise<void> {
		for (let x = box.x0; x <= box.x1; x++) {
			for (let z = box.z0; z <= box.z1; z++) {
				this.top(x, z);
				this.waterTop(x, z);
			}
			await slicer.due();
		}
	}
}

/** Splits a run into elements of at most `max` columns (even pieces), so the engine's kid and build protection, which reads around an element, stays tight. */
export function splitRun(run: Run, max = 60): Run[] {
	const n = run.cols.length;
	const parts = Math.max(1, Math.ceil(n / max));
	const out: Run[] = [];
	for (let p = 0; p < parts; p++) {
		const a = Math.floor((p * n) / parts), b = Math.floor(((p + 1) * n) / parts);
		out.push({ ...run, cols: run.cols.slice(a, b), y: run.y.slice(a, b), ground: run.ground.slice(a, b), floor: run.floor?.slice(a, b) });
		if (!run.floor) delete out[p].floor;
	}
	return out;
}

class Heap {
	private readonly f: number[] = [];
	private readonly v: number[] = [];
	get size(): number {
		return this.f.length;
	}
	push(f: number, v: number): void {
		let i = this.f.length;
		this.f.push(f);
		this.v.push(v);
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (this.f[p] <= f) break;
			this.f[i] = this.f[p];
			this.v[i] = this.v[p];
			i = p;
		}
		this.f[i] = f;
		this.v[i] = v;
	}
	pop(): number {
		const top = this.v[0], lf = this.f.pop()!, lv = this.v.pop()!;
		const n = this.f.length;
		if (n > 0) {
			let i = 0;
			for (;;) {
				let c = 2 * i + 1;
				if (c >= n) break;
				if (c + 1 < n && this.f[c + 1] < this.f[c]) c++;
				if (this.f[c] >= lf) break;
				this.f[i] = this.f[c];
				this.v[i] = this.v[c];
				i = c;
			}
			this.f[i] = lf;
			this.v[i] = lv;
		}
		return top;
	}
}

type End = Col & { y: number };

/**
 * Routes a road of half-width `half` from `start` to `goal` (their `y` is the road surface block's height: the end
 * roads' block y, one below the standing cell). A bot's 160-block reach and the seam rule are the caller's and this
 * function's: an end within 24 columns of the x seam is `unroutable`. `too-steep`: the ends differ by more than the
 * grade allows. The runs cover the path column by column. `opts.nodeCap` lowers the search cap (tests).
 */
export function routeRoad(facts: RoadFacts, start: End, goal: End, half: number, opts: { nodeCap?: number } = {}): Route | RouteErr {
	const C = ROAD_COST;
	const near = (x: number) => x < C.SEAM || x > WORLD - 1 - C.SEAM;
	if (near(start.x) || near(goal.x)) return { err: 'unroutable' };
	const manhattan = Math.abs(goal.x - start.x) + Math.abs(goal.z - start.z);
	if (Math.abs(goal.y - start.y) > Math.ceil(manhattan / 3)) return { err: 'too-steep' };
	const extra = new Set<string>();
	for (let attempt = 0; attempt <= C.RETRIES; attempt++) {
		const path = search(facts, extra, start, goal, half, opts.nodeCap ?? C.NODE_CAP);
		if (!path) return { err: 'unroutable' };
		const r = shape(facts, path, start, goal, half);
		if ('retry' in r) {
			for (const c of r.retry) extra.add(ck(c.x, c.z));
			continue;
		}
		return r;
	}
	return { err: 'unroutable' };
}

/** The A*: the column path from start to goal, or null (no path, or the node cap). */
function search(facts: RoadFacts, extra: ReadonlySet<string>, start: End, goal: End, half: number, cap: number): Col[] | null {
	const C = ROAD_COST;
	const x0 = Math.max(0, Math.min(start.x, goal.x) - C.MARGIN), x1 = Math.min(WORLD - 1, Math.max(start.x, goal.x) + C.MARGIN);
	const z0 = Math.max(0, Math.min(start.z, goal.z) - C.MARGIN), z1 = Math.min(WORLD - 1, Math.max(start.z, goal.z) + C.MARGIN);
	const W = x1 - x0 + 1, H = z1 - z0 + 1;
	const exempt = (x: number, z: number) => [start, goal].some((e) => Math.abs(x - e.x) <= half + 1 && Math.abs(z - e.z) <= half + 1);
	const blockedAt = (x: number, z: number) => !exempt(x, z) && (extra.has(ck(x, z)) || facts.blocked(x, z));
	const L2 = (goal.x - start.x) ** 2 + (goal.z - start.z) ** 2 || 1;
	const yRef = (x: number, z: number) => {
		const t = Math.min(1, Math.max(0, ((x - start.x) * (goal.x - start.x) + (z - start.z) * (goal.z - start.z)) / L2));
		return start.y + (goal.y - start.y) * t;
	};
	const info = new Map<string, { cost: number; wet: boolean }>();
	const column = (x: number, z: number) => {
		const k = ck(x, z);
		let v = info.get(k);
		if (v) return v;
		v = { cost: Infinity, wet: false };
		info.set(k, v);
		if (x - half < 0 || z - half < 0 || x + half >= WORLD || z + half >= WORLD) return v;
		let wet = false;
		for (let dx = -half; dx <= half; dx++) {
			for (let dz = -half; dz <= half; dz++) {
				if (blockedAt(x + dx, z + dz)) return v;
				const wt = facts.waterTop(x + dx, z + dz);
				if (wt !== null) wet = true;
				else if (facts.top(x + dx, z + dz) < 1) return v;
			}
		}
		if (wet) return Object.assign(v, { cost: C.BRIDGE, wet: true });
		const gc = facts.top(x, z);
		let lateral = 0;
		for (let d = -half; d <= half; d++) lateral += Math.abs(facts.top(x + d, z) - gc) + Math.abs(facts.top(x, z + d) - gc);
		const ref = yRef(x, z);
		// A cut costs a block each, up to a tunnel's price (a 4-high prism of rock); a fill, up to a bridge column's.
		const cut = Math.min(Math.max(0, gc - ref), 4 * C.ROCK), fill = Math.min(Math.max(0, ref - gc), C.BRIDGE);
		return Object.assign(v, { cost: C.GROUND + lateral / 2 + cut + fill });
	};
	const at = (x: number, z: number, d: number) => ((x - x0) * H + (z - z0)) * 5 + d;
	const gScore = new Float64Array(W * H * 5).fill(Infinity);
	const parent = new Int32Array(W * H * 5).fill(-1);
	const closed = new Uint8Array(W * H * 5);
	const heap = new Heap();
	const h = (x: number, z: number) => (Math.abs(goal.x - x) + Math.abs(goal.z - z)) * C.GROUND;
	const s0 = at(start.x, start.z, 4);
	gScore[s0] = 0;
	heap.push(h(start.x, start.z), s0);
	let expanded = 0;
	while (heap.size) {
		const s = heap.pop();
		if (closed[s]) continue;
		closed[s] = 1;
		if (++expanded > cap) return null;
		const d = s % 5, cell = (s - d) / 5, x = x0 + Math.floor(cell / H), z = z0 + (cell % H);
		if (x === goal.x && z === goal.z) {
			const out: Col[] = [];
			for (let k = s; k >= 0; k = parent[k]) {
				const kd = k % 5, kc = (k - kd) / 5;
				out.push({ x: x0 + Math.floor(kc / H), z: z0 + (kc % H) });
			}
			return out.reverse();
		}
		const here = column(x, z);
		for (let nd = 0; nd < 4; nd++) {
			if (d < 4 && nd === (d + 2) % 4) continue;
			const nx = x + DIRS[nd][0], nz = z + DIRS[nd][1];
			if (nx < x0 || nx > x1 || nz < z0 || nz > z1) continue;
			const there = column(nx, nz);
			if (there.cost === Infinity) continue;
			const turn = d < 4 && nd !== d ? (here.wet || there.wet ? C.TURN_WET : C.TURN) : 0;
			const g = gScore[s] + there.cost + turn;
			const n = at(nx, nz, nd);
			if (g < gScore[n]) {
				gScore[n] = g;
				parent[n] = s;
				heap.push(g + h(nx, nz), n);
			}
		}
	}
	return null;
}

/** The profile and the runs of a path; or the columns of a refused tunnel to search around; or an error. */
function shape(facts: RoadFacts, path: Col[], start: End, goal: End, half: number): Route | RouteErr | { retry: Col[] } {
	const C = ROAD_COST;
	const n = path.length;
	const real = path.map((c) => facts.top(c.x, c.z));
	// The highest water under each column's width, and whether its centre is wet.
	const wt = path.map((c) => {
		let m = -Infinity;
		for (let dx = -half; dx <= half; dx++) for (let dz = -half; dz <= half; dz++) m = Math.max(m, facts.waterTop(c.x + dx, c.z + dz) ?? -Infinity);
		return m;
	});
	// The highest ground under each column's whole width: a deck must clear every bank cell its cross-section crosses (R3's `fitBridge` floors a bridge run the same way, so the two agree).
	const hi = path.map((c) => {
		let m = -Infinity;
		for (let dx = -half; dx <= half; dx++) for (let dz = -half; dz <= half; dz++) m = Math.max(m, facts.top(c.x + dx, c.z + dz));
		return m;
	});
	const dir = (i: number) => `${path[i + 1].x - path[i].x},${path[i + 1].z - path[i].z}`;
	// Columns forced to be a bridge to make a short one 4 long.
	const forced = new Set<number>();
	for (let round = 0; round <= 8; round++) {
		const deck = path.map((_, i) => wt[i] > -Infinity || forced.has(i));
		// A deck is one above the water and one above the highest ground under its width (its cell is never the ground's): a diagonal shore or a bank that rises under a side lane must not leave the deck at or below `ground`.
		const floor = path.map((_, i) => (wt[i] > -Infinity ? Math.max(wt[i] + 1, hi[i] + 1) : forced.has(i) ? hi[i] + 1 : 0));
		if (start.y < floor[0] || goal.y < floor[n - 1]) return { err: 'unroutable' };
		const fit1 = path.map((_, i) => (deck[i] ? floor[i] : real[i]));
		const y1 = gradeProfile(fit1, start.y, goal.y, { floor });
		if (!y1) return { err: 'too-steep' };
		// Bridge stretches are fitted level: at the highest of their floors and the two banks, so a deck is flat where it can be.
		const bridgeAt = (y: number[]) => (i: number) => deck[i] || y[i] - real[i] > C.FILL_MAX;
		const fit2 = [...fit1];
		const b1 = bridgeAt(y1);
		for (let a = 0; a < n; a++) {
			if (!b1(a)) continue;
			let b = a;
			while (b + 1 < n && b1(b + 1)) b++;
			let level = Math.max(...floor.slice(a, b + 1), y1[a - 1] ?? -Infinity, y1[b + 1] ?? -Infinity);
			if (!Number.isFinite(level)) level = y1[a];
			for (let i = a; i <= b; i++) fit2[i] = level;
			a = b;
		}
		let y = gradeProfile(fit2, start.y, goal.y, { floor }) ?? y1;
		// The kind of each column: water or a deep gap, a bridge; a deep cut over enough columns, a tunnel.
		const classify = (h: number[]): RunKind[] => {
			const isBridge = bridgeAt(h);
			const k: RunKind[] = path.map((_, i) => (isBridge(i) ? 'bridge' : 'ground'));
			for (let a = 0; a < n; ) {
				if (k[a] === 'bridge' || real[a] - h[a] <= C.TUNNEL_DEPTH) {
					a++;
					continue;
				}
				let b = a;
				while (b + 1 < n && k[b + 1] !== 'bridge' && real[b + 1] - h[b + 1] > C.TUNNEL_DEPTH) b++;
				if (b - a + 1 >= C.TUNNEL_COLS) for (let i = a; i <= b; i++) k[i] = 'tunnel';
				a = b + 1;
			}
			return k;
		};
		let kind = classify(y);
		if (kind.includes('tunnel')) {
			// Rock costs the same at any height: a tunnel is fitted along the straight line between the ends, not up inside the hill.
			const fit3 = [...fit2];
			kind.forEach((k, i) => {
				if (k === 'tunnel') fit3[i] = Math.round(start.y + ((goal.y - start.y) * i) / (n - 1));
			});
			const y3 = gradeProfile(fit3, start.y, goal.y, { floor });
			if (y3) {
				y = y3;
				kind = classify(y3);
			}
		}
		// Tunnels and bridges are straight and at least MIN_RUN long: pieces split at bends; a short tunnel is given back to the ground.
		let pieces: Array<{ kind: RunKind; a: number; b: number }> = [];
		let short: { kind: RunKind; a: number; b: number } | undefined;
		for (;;) {
			pieces = [];
			for (let i = 0; i < n; i++) {
				const last = pieces[pieces.length - 1];
				const joins = last && last.kind === kind[i] && (kind[i] === 'ground' || last.b === last.a || dir(last.b - 1) === dir(last.b));
				if (joins) last.b = i;
				else pieces.push({ kind: kind[i], a: i, b: i });
			}
			short = pieces.find((p) => p.kind !== 'ground' && p.b - p.a + 1 < C.MIN_RUN);
			if (short?.kind !== 'tunnel') break;
			for (let i = short.a; i <= short.b; i++) kind[i] = 'ground';
		}
		if (short) {
			// A short bridge takes the nearest dry column in line with it (its deck is then one above that ground).
			const line = short.b > short.a ? dir(short.a) : null;
			const after = short.b + 1 < n && kind[short.b + 1] === 'ground' && (!line || dir(short.b) === line);
			const before = short.a > 0 && kind[short.a - 1] === 'ground' && (!line || dir(short.a - 1) === line);
			if (after) forced.add(short.b + 1);
			else if (before) forced.add(short.a - 1);
			else return { err: 'unroutable' };
			continue;
		}
		const refused: Col[] = [];
		// A bridge or tunnel is drawn straight: a bend at its end leaves the pivot's footprint corner uncovered, so those pivots are blocked.
		for (const p of pieces) {
			if (p.kind === 'ground') continue;
			if (p.b < n - 1 && p.b > p.a && dir(p.b) !== dir(p.b - 1)) refused.push(path[p.b]);
			if (p.a > 0 && p.b > p.a && dir(p.a - 1) !== dir(p.a)) refused.push(path[p.a]);
		}
		for (const p of pieces) {
			const cols = path.slice(p.a, p.b + 1);
			if (p.kind === 'bridge' && cols.some((_, j) => y[p.a + j] - real[p.a + j] > C.PIER_MAX)) return { err: 'unroutable' };
			if (p.kind === 'tunnel' && tunnelFlaws(facts, cols, y.slice(p.a, p.b + 1), half)) refused.push(...cols);
		}
		if (refused.length) return { retry: refused };
		const runs: Run[] = pieces.map((p) => {
			const ground = real.slice(p.a, p.b + 1);
			const run: Run = { kind: p.kind, cols: path.slice(p.a, p.b + 1), y: y.slice(p.a, p.b + 1), ground };
			if (p.kind === 'bridge') run.floor = [...ground];
			return run;
		});
		return { runs, length: n };
	}
	return { err: 'unroutable' };
}
