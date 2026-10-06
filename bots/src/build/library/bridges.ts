/**
 * Bridge generators: pure functions from a run (its columns, the deck height and the ground and floor under each
 * column) to the edits that build a bridge. No world, no I/O. Four kinds by span: `deck` (flat, no piers), `pier`
 * (legs every 6 columns), `arch` (stone arches between piers every 12) and `suspension` (two towers, hanging cables).
 *
 * Frame of a run: column i (0..n-1) along the run, offset o (-half..half) across it, `at(i, o)` the world column.
 * The deck block of column i sits at y[i] (a walker stands on y[i] + 1). Rails stand on the two edge columns
 * (o = ±half) at y[i] + 1. Everything stays inside the run's columns ± half.
 *
 * Under the deck, per column: `ground[i]` is the top of what a road would have stood on (the water surface over water,
 * the terrain over a dry gap) and `floor[i]` the top solid cell under it (the bed; default `ground[i]`). The cells
 * floor[i] + 1 .. ground[i] are water, so an edit there is marked `over: 'water'`; a cell at or below floor[i] is
 * terrain and is never edited.
 */
import type { Op } from '../engine/ops.js';
import type { Col } from '../engine/geometry.js';

export type BridgeKind = 'deck' | 'pier' | 'arch' | 'suspension';

/** An edit; `over: 'water'` marks a placement into water (the engine allows it for bridge cells only). */
export interface BridgeOp extends Op { over?: 'water' }

/** The blocks a bridge uses (the six style slots, a lamp post and its light). A TownStyle / RoadStyle satisfies it. */
export interface BridgeStyle { deck: string; rail: string; pier: string; arch: string; cable: string; tower: string; post: string; light: string }

/** A bridge run: `cols` straight and unit-stepped (all x or all z changing), `y` the deck height per column. A router `Run` satisfies it. */
export interface BridgeRun { cols: Col[]; y: number[]; ground: number[]; floor?: number[] }

export interface BridgeErr { err: string }

/** Inclusive span (columns) each kind is built for. */
export const BRIDGE_SPANS: Readonly<Record<BridgeKind, readonly [number, number]>> = {
	deck: [1, 8],
	pier: [9, 24],
	arch: [25, 60],
	suspension: [61, 160],
};

/** The tallest pier leg (deck to floor, in blocks) a generator will build; a taller one is an error for the router to avoid. */
export const PIER_MAX = 20;

/** The same for a suspension tower's foot (its legs also rise above the deck, so the limit is higher). */
export const TOWER_BASE_MAX = 40;

/** The kinds a generator exists for in this build. */
const BUILT: readonly BridgeKind[] = ['deck', 'pier', 'arch', 'suspension'];

/** The architecture for a span of `span` columns, or null when none is built for it (a longer span is unroutable). */
export function chooseBridge(span: number): BridgeKind | null {
	for (const k of BUILT) if (span >= BRIDGE_SPANS[k][0] && span <= BRIDGE_SPANS[k][1]) return k;
	return null;
}

// ---- the frame and the cell collector --------------------------------------------------------------------------------

interface Frame {
	n: number;
	half: number;
	y: number[];
	ground: number[];
	floor: number[];
	at(i: number, o: number): Col;
}

function frameOf(kind: BridgeKind, run: BridgeRun, half: number): Frame | BridgeErr {
	const { cols, y, ground } = run;
	const n = cols.length;
	if (n < 2) return { err: 'bridge-too-short' };
	if (y.length !== n || ground.length !== n || (run.floor && run.floor.length !== n)) return { err: 'bridge-arrays' };
	const dx = cols[1].x - cols[0].x, dz = cols[1].z - cols[0].z;
	if (Math.abs(dx) + Math.abs(dz) !== 1) return { err: 'bridge-not-straight' };
	for (let i = 1; i < n; i++) if (cols[i].x - cols[i - 1].x !== dx || cols[i].z - cols[i - 1].z !== dz) return { err: 'bridge-not-straight' };
	const [lo, hi] = BRIDGE_SPANS[kind];
	if (n < lo || n > hi) return { err: `bridge-span: ${kind} is for ${lo}..${hi} columns, got ${n}` };
	for (let i = 0; i < n; i++) if (y[i] <= ground[i]) return { err: `bridge-below-ground at column ${i}` };
	// One block of rise per three columns: no two steps within three columns of each other.
	for (let i = 0; i < n; i++) for (let j = i + 1; j <= Math.min(n - 1, i + 3); j++) {
		if (Math.abs(y[j] - y[i]) > 1) return { err: `bridge-grade at column ${i}` };
	}
	const floor = run.floor ? run.floor.map((f, i) => Math.min(f, ground[i])) : ground.slice();
	const px = -dz, pz = dx;
	return { n, half, y, ground, floor, at: (i, o) => ({ x: cols[i].x + px * o, z: cols[i].z + pz * o }) };
}

interface Cell extends BridgeOp { i: number; o: number }

/** Collects the cells of a bridge: a later put on the same cell wins; terrain cells are skipped; the order is bottom up, then along the run. */
class Cells {
	private readonly cells = new Map<string, Cell>();
	constructor(private readonly f: Frame) {}
	put(i: number, o: number, y: number, b: string): void {
		if (i < 0 || i >= this.f.n || y <= this.f.floor[i]) return;
		const c = this.f.at(i, o);
		const cell: Cell = { x: c.x, y, z: c.z, b, i, o };
		if (y <= this.f.ground[i]) cell.over = 'water';
		this.cells.set(`${c.x},${y},${c.z}`, cell);
	}
	ops(): BridgeOp[] {
		return [...this.cells.values()]
			.sort((a, b) => a.y - b.y || a.i - b.i || a.o - b.o)
			.map((c): BridgeOp => c.over ? { x: c.x, y: c.y, z: c.z, b: c.b, over: c.over } : { x: c.x, y: c.y, z: c.z, b: c.b });
	}
}

/** The deck across the full width and a railing on both edge columns, along the whole run. */
function deckAndRails(f: Frame, st: BridgeStyle, c: Cells): void {
	for (let i = 0; i < f.n; i++) {
		for (let o = -f.half; o <= f.half; o++) c.put(i, o, f.y[i], st.deck);
		for (const s of [-1, 1]) c.put(i, s * f.half, f.y[i] + 1, st.rail);
	}
}

/** A lamp on each rail at column i: a post above the rail and the light on top (three cells above the deck). */
function lamps(f: Frame, st: BridgeStyle, c: Cells, i: number): void {
	for (const s of [-1, 1]) {
		c.put(i, s * f.half, f.y[i] + 2, st.post);
		c.put(i, s * f.half, f.y[i] + 3, st.light);
	}
}

/**
 * The m + 1 column indices of m equal bays across columns 0..n-1 (bay width nearest `width`, at least `minBays` bays),
 * mirror-symmetric: the edge k and the edge m - k are mirror images. An odd span (even n) has no centre column, so it
 * needs an odd bay count.
 */
export function bayEdges(n: number, width: number, minBays: number): number[] {
	const span = n - 1;
	let m = -1;
	for (let k = minBays; k <= span; k++) {
		if (span % 2 === 1 && k % 2 === 0) continue;
		if (m < 0 || Math.abs(span / k - width) < Math.abs(span / m - width)) m = k;
	}
	if (m < 0) m = Math.max(1, span);
	const pos = (k: number): number => 2 * k <= m ? Math.floor((2 * k * span + m) / (2 * m)) : span - Math.floor((2 * (m - k) * span + m) / (2 * m));
	return Array.from({ length: m + 1 }, (_, k) => pos(k));
}

/** The error for a leg taller than `max` (PIER_MAX for piers, TOWER_BASE_MAX for towers) at one of the columns, or null. */
function tallLeg(f: Frame, cols: number[], max = PIER_MAX): BridgeErr | null {
	for (const i of cols) if (f.y[i] - f.floor[i] - 1 > max) return { err: `pier-too-tall at column ${i}: ${f.y[i] - f.floor[i] - 1} blocks (max ${max})` };
	return null;
}

// ---- the generators --------------------------------------------------------------------------------------------------

function deckOps(f: Frame, st: BridgeStyle, c: Cells): null {
	deckAndRails(f, st, c);
	return null;
}

/** Piers about every 6 columns: two legs (under the rails) down to the floor, a cross beam under the deck, a lamp on each rail above. */
function pierOps(f: Frame, st: BridgeStyle, c: Cells): BridgeErr | null {
	const piers = bayEdges(f.n, 6, 2).slice(1, -1);
	const tall = tallLeg(f, piers);
	if (tall) return tall;
	deckAndRails(f, st, c);
	for (const p of piers) {
		const top = f.y[p] - 1;
		for (const s of [-1, 1]) for (let y = f.floor[p] + 1; y <= top; y++) c.put(p, s * f.half, y, st.pier);
		if (top > f.floor[p]) for (let o = -f.half + 1; o <= f.half - 1; o++) c.put(p, o, top, st.pier);
		lamps(f, st, c, p);
	}
	return null;
}

/**
 * Stone arches between piers about every 12 columns, a deck on top. The piers (the two ends and the bay edges) are two
 * legs under the rails, 3 columns thick (2 at an end), with a cross beam under the deck and a lamp on each rail. Each bay
 * is a barrel of one stone: a half-ellipse as high as the room under the deck allows, its crown touching the deck's
 * underside at the bay's lowest deck column, with the outer edges filled up to the deck (the spandrel walls) and the
 * middle left hollow. Cells inside the bed are skipped, so an arch standing in a shallow valley meets the ground.
 */
function archOps(f: Frame, st: BridgeStyle, c: Cells): BridgeErr | null {
	const edges = bayEdges(f.n, 12, 2);
	const last = f.n - 1;
	const range = (e: number): [number, number] => e === 0 ? [0, 1] : e === last ? [last - 1, last] : [e - 1, e + 1];
	const legCols = edges.flatMap((e) => { const [a, b] = range(e); return Array.from({ length: b - a + 1 }, (_, k) => a + k); });
	const tall = tallLeg(f, legCols);
	if (tall) return tall;
	deckAndRails(f, st, c);
	for (const e of edges) {
		const [a, b] = range(e);
		for (let i = a; i <= b; i++) {
			const top = f.y[i] - 1;
			for (const s of [-1, 1]) for (let y = f.floor[i] + 1; y <= top; y++) c.put(i, s * f.half, y, st.arch);
			if (top > f.floor[i]) for (let o = -f.half + 1; o <= f.half - 1; o++) c.put(i, o, top, st.arch);
		}
		if (e !== 0 && e !== last) lamps(f, st, c, e);
	}
	for (let k = 0; k + 1 < edges.length; k++) {
		const ra = range(edges[k])[1] + 1, rb = range(edges[k + 1])[0] - 1;
		if (rb < ra) continue;
		let ymin = Infinity, gmax = -Infinity;
		for (let i = ra; i <= rb; i++) {
			ymin = Math.min(ymin, f.y[i]);
			gmax = Math.max(gmax, f.ground[i]);
		}
		const hw = (rb - ra + 2) / 2;
		const rise = Math.max(0, Math.min(Math.floor(hw), ymin - 3 - gmax));
		const ys = ymin - 2 - rise;
		const cc = (ra + rb) / 2;
		// The ring's lowest cell per column: the springing line plus the height of the half-ellipse there.
		const ring = (i: number): number => ys + 1 + (rise > 0 ? Math.round(rise * Math.sqrt(Math.max(0, 1 - ((i - cc) / hw) ** 2)) + 1e-9) : 0);
		for (let i = ra - 1; i <= rb + 1; i++) {
			const inside = i >= ra && i <= rb;
			const r = ring(Math.min(rb, Math.max(ra, i)));
			// Up to the higher neighbour's cell, so the ring is one connected curve; the column beside a pier holds the springer.
			const t = inside ? Math.max(r, ring(Math.max(ra, i - 1)), ring(Math.min(rb, i + 1))) : r;
			for (let y = r; y <= t; y++) for (let o = -f.half; o <= f.half; o++) c.put(i, o, y, st.arch);
			if (inside) for (let y = t + 1; y < f.y[i]; y++) for (const s of [-1, 1]) c.put(i, s * f.half, y, st.arch);
		}
	}
	return null;
}

/**
 * Two towers a seventh of the way in from each end (two columns thick, two legs under the rails, joined by beams across
 * the top and part way down), a main cable over each rail from tower to tower hanging in a parabola, a shorter cable
 * from each tower down to the end of the deck, hangers of the cable block every 4 columns from the deck rail up to the
 * cable, a lamp each side of both approaches, and railings. The towers rise above the deck by n / 8 (8 to 22).
 */
function suspensionOps(f: Frame, st: BridgeStyle, c: Cells): BridgeErr | null {
	const n = f.n;
	const tA = Math.max(3, Math.round(n * 0.14));
	const tB = n - 2 - tA;
	const towerCols = [tA, tA + 1, tB, tB + 1];
	const tall = tallLeg(f, towerCols, TOWER_BASE_MAX);
	if (tall) return tall;
	const H = Math.min(22, Math.max(8, Math.round(n / 8)));
	const topA = Math.max(f.y[tA], f.y[tA + 1]) + H, topB = Math.max(f.y[tB], f.y[tB + 1]) + H;
	deckAndRails(f, st, c);
	// The cable's height per column (the cable block rides one above the tower tops).
	let maxY = -Infinity;
	for (let i = tA + 1; i <= tB; i++) maxY = Math.max(maxY, f.y[i]);
	const low = Math.min(maxY + 3, Math.min(topA, topB) - 2);
	const half = (tB - (tA + 1)) / 2;
	const cable = (i: number): number => {
		const left = i <= (n - 1) / 2;
		const e = left ? i : n - 1 - i;
		const top = (left ? topA : topB) + 1;
		if (e <= tA) {
			const y0 = f.y[left ? 0 : n - 1] + 2;
			return y0 + Math.round(((top - y0) * e) / tA);
		}
		const dd = left ? i - (tA + 1) : tB - i;
		return low + Math.round((top - low) * ((half - dd) / half) ** 2);
	};
	const hung = (i: number): boolean => {
		const e = Math.min(i, n - 1 - i);
		if (e === tA - 2) return false;
		if (e < tA) return e > 0 && e % 4 === 0;
		if (e <= tA + 1) return false;
		return (Math.min(i - (tA + 1), tB - i)) % 4 === 0;
	};
	for (const s of [-1, 1]) for (let i = 0; i < n; i++) {
		const yc = cable(i);
		const lower = [i - 1, i + 1].filter((j) => j >= 0 && j < n).map(cable).reduce((a, b) => Math.min(a, b), yc);
		for (let y = lower; y <= yc; y++) if (y > f.y[i] + 1) c.put(i, s * f.half, y, st.cable);
		if (hung(i)) for (let y = f.y[i] + 2; y < yc; y++) c.put(i, s * f.half, y, st.cable);
	}
	for (const i of [tA - 2, n - 1 - (tA - 2)]) lamps(f, st, c, i);
	for (const [cols, top] of [[[tA, tA + 1], topA], [[tB, tB + 1], topB]] as const) {
		const mid = top - Math.round(H * 0.45);
		for (const i of cols) {
			for (const s of [-1, 1]) for (let y = f.floor[i] + 1; y <= top; y++) c.put(i, s * f.half, y, st.tower);
			for (let o = -f.half + 1; o <= f.half - 1; o++) for (const y of [top, mid]) c.put(i, o, y, st.tower);
		}
	}
	return null;
}

/** The edits of a bridge of `kind` over `run`, bottom up, or an error (a shape the generator cannot build). Pure and deterministic. */
export function bridgeOps(kind: BridgeKind, run: BridgeRun, half: number, style: BridgeStyle): BridgeOp[] | BridgeErr {
	if (!BUILT.includes(kind)) return { err: `bridge-kind-not-built: ${kind}` };
	const f = frameOf(kind, run, half);
	if ('err' in f) return f;
	const c = new Cells(f);
	const e = kind === 'deck' ? deckOps(f, style, c) : kind === 'pier' ? pierOps(f, style, c) : kind === 'arch' ? archOps(f, style, c) : suspensionOps(f, style, c);
	if (e) return e;
	return c.ops();
}

// ---- a text view, for the tests and for people --------------------------------------------------------------------------

/** Style names that are their own glyph keys: the preview tells the slots apart without caring which block they are. */
export const PREVIEW_STYLE: BridgeStyle = { deck: 'deck', rail: 'rail', pier: 'pier', arch: 'arch', cable: 'cable', tower: 'tower', post: 'post', light: 'light' };

/** How deep the sample lake is, and how far its surface lies below the deck's underside, per kind (arches and towers need room under the deck). */
const SAMPLE_DEPTH: Readonly<Record<BridgeKind, number>> = { deck: 3, pier: 8, arch: 10, suspension: 14 };
const SAMPLE_CLEAR: Readonly<Record<BridgeKind, number>> = { deck: 0, pier: 0, arch: 7, suspension: 8 };

/** A sample run for the preview and the tests: `span` columns along +x from (100, 200), a flat deck at y 40 over a lake (the surface 39 - clear, the bed below). */
export function sampleRun(kind: BridgeKind, span: number): BridgeRun {
	const cols: Col[] = Array.from({ length: span }, (_, i) => ({ x: 100 + i, z: 200 }));
	const water = 39 - SAMPLE_CLEAR[kind];
	return { cols, y: cols.map(() => 40), ground: cols.map(() => water), floor: cols.map(() => water - SAMPLE_DEPTH[kind]) };
}

const GLYPHS: ReadonlyArray<readonly [keyof BridgeStyle, string]> = [
	['light', '*'], ['tower', 'T'], ['cable', 'c'], ['arch', 'A'], ['pier', 'H'], ['post', '|'], ['rail', '#'], ['deck', '='],
];

/**
 * A side view of the sample bridge, top row first: `=` deck, `#` rail, `H` pier, `A` arch, `T` tower, `c` cable,
 * `|` lamp post, `*` light, `~` water, `:` the bed. Columns run left to right; where several offsets share a cell the
 * first glyph in the priority light, tower, cable, arch, pier, post, rail, deck wins.
 */
export function previewBridge(kind: BridgeKind, span: number, half = 2): string {
	const run = sampleRun(kind, span);
	const ops = bridgeOps(kind, run, half, PREVIEW_STYLE);
	if ('err' in ops) return `error: ${ops.err}`;
	const glyphOf = new Map<string, string>(GLYPHS.map(([slot, g]) => [PREVIEW_STYLE[slot], g]));
	const rank = new Map<string, number>(GLYPHS.map(([slot], r) => [PREVIEW_STYLE[slot], r]));
	const best = new Map<string, string>();
	let top = 0;
	for (const op of ops) {
		const i = op.x - run.cols[0].x;
		const k = `${i},${op.y}`;
		const have = best.get(k);
		if (have === undefined || rank.get(op.b!)! < rank.get(have)!) best.set(k, op.b!);
		top = Math.max(top, op.y);
	}
	const bed = run.floor![0];
	const rows: string[] = [];
	for (let y = top; y >= bed; y--) {
		let row = '';
		for (let i = 0; i < span; i++) {
			const b = best.get(`${i},${y}`);
			row += b ? glyphOf.get(b)! : y <= run.floor![i] ? ':' : y <= run.ground[i] ? '~' : ' ';
		}
		rows.push(row.replace(/\s+$/, ''));
	}
	return rows.join('\n');
}
