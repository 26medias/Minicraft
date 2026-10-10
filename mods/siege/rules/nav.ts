/**
 * The navigator (Treasure Siege spec B, section 7): 3D weighted A* over a `Reader`, for mobs that walk and mobs that climb.
 *
 * It is rules code. It imports types only, reads the world through the `Reader` (so it runs on the fake host, the browser
 * host and in the SDK bundle) and has no clock: a search is limited by an expansion count (ruling B13), never by time.
 *
 *   const nav = new Navigator(api);
 *   nav.request('gate:0', 'walker', gateCell, (c) => nearTreasure(c), treasureCell, 2);
 *   // every tick:
 *   nav.step(nav.pool);                       // spends at most `pool` expansions across at most 2 searches
 *   const r = nav.result('gate:0');           // undefined until the search ends
 *   if (r !== undefined) { r.path; r.reached; r.unreachable; nav.invalidate('gate:0'); }
 *
 * Contract:
 * - A key names one search. `request` with a key that is queued, running or finished (not yet invalidated) does nothing:
 *   ten mobs that ask for the same key share one search. Call `invalidate(key)` to drop a result or cancel a search, then
 *   ask again. Keys are `gate:<n>` for a gate-site try and `path:<gate>:<kind>` for a mob path.
 * - `isGoal` gets a scratch cell (canonical x). Read it, never keep it. It runs once per expansion.
 * - `path` starts at `from` and ends at the goal cell (`reached`) or at the expanded cell nearest to `hint` (not reached).
 *   `unreachable` is true only when the search ran out of cells, which proves no goal cell is reachable in the window.
 *   A search that hits the node cap (or the heap limit) has `reached` and `unreachable` both false.
 * - The window is the box of `from` and `hint`, plus a margin of 24, built on UNWRAPPED x (gate at x 500 and treasure at
 *   x 10 give a window about 22 wide, not 490). If the window is bigger than a slot, the margin shrinks; the slot does not.
 */
import type { Cell, ModApi } from '../../../src/mods/types';

export type Reader = Pick<ModApi, 'block' | 'isSolid' | 'blockInfo' | 'canonX' | 'dx' | 'height'>;
export type MoveKind = 'walker' | 'climber';
export type NavResult = { path: Cell[]; reached: boolean; unreachable: boolean; expansions: number };

export type NavOpts = {
	/** Expansions that `step()` spends when it gets no budget (the director's per-tick pool). Default 800. */
	pool?: number;
	/** Expansions after which one search stops with its best cell. Default 20000. */
	cap?: number;
	/** Cells of one pooled slot (window volume limit). Default 1_000_000. */
	slotCells?: number;
	/** Entries of the open-list heap of one slot. Default 262144 (a quarter of the slot cells for a smaller slot). A full heap ends the search like the cap. */
	heap?: number;
};

// Cell classes (the per-id table). FREE is passable air, WATER is a liquid cell, SOLID blocks, LAVA is a wall, UNKNOWN is unloaded.
const FREE = 0, WATER = 1, SOLID = 2, LAVA = 3, UNKNOWN = 4;
const UNSET = -1;

// Fixed on purpose: these costs and limits are NOT tuning keys (a key nobody read once sat in the table; see the "no dead key" test).
const MARGIN = 24;
const WEIGHT = 1.5;
const SQRT2 = Math.SQRT2, SQRT3 = Math.sqrt(3);
/** Extra cost of a step up, per block dropped, per block climbed. */
const UP_COST = 0.5, DROP_COST = 0.25, CLIMB_COST = 1.5, WATER_MULT = 3;
const MAX_DROP = 3;
const QUANTUM = 64;
const SLOTS = 2;
const HEAP_CAP = 262144;
const ID_RANGE = 65536;
const STAMP_LIMIT = 0xfffffff0;

type Slot = {
	g: Float32Array;
	parent: Int32Array;
	stamp: Uint32Array;
	hf: Float32Array;
	hn: Int32Array;
	/** Heap size. */
	hs: number;
	/** The stamp of the search that holds the slot: visited = gen, closed = gen + 1. */
	gen: number;
	busy: boolean;
};

type Search = {
	key: string;
	kind: MoveKind;
	body: 1 | 2;
	isGoal: (c: Cell) => boolean;
	from: Cell;
	hint: Cell;
	slot: Slot | null;
	gen: number;
	minX: number; minY: number; minZ: number;
	w: number; d: number; h: number;
	/** Hint in window space (unwrapped x). */
	hux: number; hy: number; hz: number;
	expansions: number;
	best: number;
	bestH: number;
	overflow: boolean;
};

const ORTH = [1, 0, -1, 0, 0, 1, 0, -1];
const DIAG = [1, 1, 1, -1, -1, 1, -1, -1];

export class Navigator {
	readonly pool: number;
	private readonly reader: Reader;
	private readonly cap: number;
	private readonly slotCells: number;
	private readonly heapCap: number;
	private readonly slots: (Slot | null)[] = [null, null];
	private readonly cache = new Int8Array(ID_RANGE).fill(UNSET);
	private readonly searches = new Map<string, Search>();
	private readonly results = new Map<string, NavResult>();
	private queue: Search[] = [];
	private active: Search[] = [];
	private readonly scratch: Cell = { x: 0, y: 0, z: 0 };
	/** Canonical x of the column left, here and right of the cell being expanded. */
	private readonly cxs = new Int32Array(3);

	constructor(reader: Reader, opts: NavOpts = {}) {
		this.reader = reader;
		this.pool = opts.pool ?? 800;
		this.cap = opts.cap ?? 20000;
		this.slotCells = opts.slotCells ?? 1_000_000;
		this.heapCap = opts.heap ?? Math.min(HEAP_CAP, Math.max(1024, this.slotCells >> 2));
	}

	/** Queues a search. Does nothing when `key` is already queued, running or finished (see the contract above). */
	request(key: string, kind: MoveKind, from: Cell, isGoal: (c: Cell) => boolean, hint: Cell, body: 1 | 2): void {
		if (this.searches.has(key) || this.results.has(key)) return;
		const s: Search = {
			key, kind, body, isGoal,
			from: { x: Math.floor(from.x), y: Math.floor(from.y), z: Math.floor(from.z) },
			hint: { x: Math.floor(hint.x), y: Math.floor(hint.y), z: Math.floor(hint.z) },
			slot: null, gen: 0, minX: 0, minY: 0, minZ: 0, w: 0, d: 0, h: 0, hux: 0, hy: 0, hz: 0,
			expansions: 0, best: -1, bestH: Infinity, overflow: false,
		};
		this.searches.set(key, s);
		this.queue.push(s);
	}

	/**
	 * Spends at most `budget` expansions in total, shared between the searches in flight (at most 2; the rest wait in the
	 * queue). Returns the expansions spent. A search that does not end keeps its state and goes on at the next call.
	 */
	step(budget: number = this.pool): number {
		let left = Math.floor(budget);
		if (!(left > 0)) return 0;
		const total = left;
		this.admit();
		while (left > 0 && this.active.length > 0) {
			for (let i = 0; i < this.active.length && left > 0; i++) left -= this.run(this.active[i], Math.min(QUANTUM, left));
			this.reap();
			this.admit();
		}
		return total - left;
	}

	/** The finished result of `key`, or undefined while it is queued, running or unknown. */
	result(key: string): NavResult | undefined {
		return this.results.get(key);
	}

	/** Drops the result of `key`, or cancels its search. A new `request` with that key starts afresh. */
	invalidate(key: string): void {
		this.results.delete(key);
		const s = this.searches.get(key);
		if (s === undefined) return;
		this.searches.delete(key);
		this.queue = this.queue.filter((q) => q !== s);
		this.active = this.active.filter((a) => a !== s);
		if (s.slot !== null) { s.slot.busy = false; s.slot = null; }
	}

	/** Searches running now (0 to 2). */
	inFlight(): number { return this.active.length; }
	/** Searches waiting for a slot. */
	queued(): number { return this.queue.length; }
	/** The pooled arrays, so a test can check that no search allocates (null until the slot is first used). */
	slotArrays(i: number): { g: Float32Array; parent: Int32Array; stamp: Uint32Array; hf: Float32Array; hn: Int32Array; gen: number } | null {
		const sl = this.slots[i];
		return sl === null ? null : { g: sl.g, parent: sl.parent, stamp: sl.stamp, hf: sl.hf, hn: sl.hn, gen: sl.gen };
	}

	// ---- scheduling ----

	private admit(): void {
		while (this.queue.length > 0 && this.active.length < SLOTS) {
			const s = this.queue.shift()!;
			const slot = this.takeSlot();
			if (slot === null) { this.queue.unshift(s); return; }
			if (this.begin(s, slot)) this.active.push(s);
			else { slot.busy = false; this.searches.delete(s.key); this.results.set(s.key, { path: [], reached: false, unreachable: false, expansions: 0 }); }
		}
	}

	private reap(): void {
		let w = 0;
		for (let i = 0; i < this.active.length; i++) if (this.searches.has(this.active[i].key) && this.active[i].slot !== null) this.active[w++] = this.active[i];
		this.active.length = w;
	}

	private takeSlot(): Slot | null {
		for (let i = 0; i < SLOTS; i++) {
			let sl = this.slots[i];
			if (sl === null) {
				const n = this.slotCells;
				sl = { g: new Float32Array(n), parent: new Int32Array(n), stamp: new Uint32Array(n), hf: new Float32Array(this.heapCap), hn: new Int32Array(this.heapCap), hs: 0, gen: 0, busy: false };
				this.slots[i] = sl;
			}
			if (!sl.busy) { sl.busy = true; return sl; }
		}
		return null;
	}

	/** Sizes the window, takes a fresh stamp and pushes the start. False when even a margin of 0 does not fit a slot. */
	private begin(s: Search, slot: Slot): boolean {
		const { from, hint } = s;
		const r = this.reader;
		if (from.y < 0 || from.y >= r.height) return false;
		const hx = from.x + r.dx(from.x, hint.x);
		let m = MARGIN;
		for (;;) {
			s.minX = Math.min(from.x, hx) - m;
			s.minY = Math.max(0, Math.min(from.y, hint.y) - m);
			s.minZ = Math.max(0, Math.min(from.z, hint.z) - m);
			s.w = Math.max(from.x, hx) + m - s.minX + 1;
			s.h = Math.min(r.height - 1, Math.max(from.y, hint.y) + m) - s.minY + 1;
			s.d = Math.max(from.z, hint.z) + m - s.minZ + 1;
			if (s.w * s.h * s.d <= this.slotCells) break;
			if (m === 0) return false;
			m--;
		}
		s.hux = hx; s.hy = hint.y; s.hz = hint.z;
		if (slot.gen >= STAMP_LIMIT) { slot.stamp.fill(0); slot.gen = 0; }
		slot.gen += 2;
		s.gen = slot.gen;
		slot.hs = 0;
		s.slot = slot;
		const start = ((from.y - s.minY) * s.d + (from.z - s.minZ)) * s.w + (from.x - s.minX);
		slot.stamp[start] = s.gen;
		slot.g[start] = 0;
		slot.parent[start] = -1;
		this.push(slot, 0, start);
		return true;
	}

	private finish(s: Search, goal: number, exhausted: boolean): void {
		const slot = s.slot!;
		const node = goal >= 0 ? goal : s.best;
		const path: Cell[] = [];
		for (let n = node; n >= 0; n = slot.parent[n]) {
			const wx = n % s.w, q = (n - wx) / s.w, wz = q % s.d, wy = (q - wz) / s.d;
			path.push({ x: this.reader.canonX(wx + s.minX), y: wy + s.minY, z: wz + s.minZ });
		}
		path.reverse();
		slot.busy = false;
		s.slot = null;
		this.searches.delete(s.key);
		this.results.set(s.key, { path, reached: goal >= 0, unreachable: goal < 0 && exhausted, expansions: s.expansions });
	}

	// ---- the search ----

	/** Runs up to `n` expansions of `s`. Returns the expansions spent; a search that ends has no slot afterwards. */
	private run(s: Search, n: number): number {
		const slot = s.slot!;
		const { stamp, g } = slot;
		const closed = s.gen + 1;
		const goalCell = this.scratch;
		const reader = this.reader;
		const w = s.w, d = s.d;
		let spent = 0;
		while (spent < n) {
			if (slot.hs === 0) { this.finish(s, -1, true); return spent; }
			const node = this.pop(slot);
			if (stamp[node] === closed) continue;
			stamp[node] = closed;
			spent++;
			s.expansions++;
			const wx = node % w, q = (node - wx) / w, wz = q % d, wy = (q - wz) / d;
			const ux = wx + s.minX, y = wy + s.minY, z = wz + s.minZ;
			goalCell.x = reader.canonX(ux); goalCell.y = y; goalCell.z = z;
			if (s.isGoal(goalCell)) { this.finish(s, node, false); return spent; }
			const hh = this.heuristic(s, ux, y, z);
			if (hh < s.bestH || (hh === s.bestH && g[node] < g[s.best])) { s.bestH = hh; s.best = node; }
			if (s.expansions >= this.cap) { this.finish(s, -1, false); return spent; }
			this.expand(s, slot, node, ux, y, z, g[node]);
			if (s.overflow) { this.finish(s, -1, false); return spent; }
		}
		return spent;
	}

	/** Octile distance in 3D, times the weight. */
	private heuristic(s: Search, ux: number, y: number, z: number): number {
		let a = Math.abs(ux - s.hux), b = Math.abs(y - s.hy), c = Math.abs(z - s.hz), t: number;
		if (a < b) { t = a; a = b; b = t; }
		if (b < c) { t = b; b = c; c = t; }
		if (a < b) { t = a; a = b; b = t; }
		return (a - b) + (b - c) * SQRT2 + c * SQRT3;
	}

	private cls(x: number, y: number, z: number): number {
		const id = this.reader.block(x, y, z);
		if (id < 0) return UNKNOWN;
		if (id < ID_RANGE) {
			const c = this.cache[id];
			if (c !== UNSET) return c;
			return (this.cache[id] = this.classify(id));
		}
		return this.classify(id);
	}

	/** blockInfo allocates, so this runs once per id. */
	private classify(id: number): number {
		const info = this.reader.blockInfo(id);
		if (info.liquid === 'lava') return LAVA;
		if (info.liquid === 'water') return WATER;
		return info.solid ? SOLID : FREE;
	}

	/** 0 when a body can not stand here, else the cost multiplier (1 dry, 3 in shallow water). Deep water, lava and unloaded cells never stand. */
	private static stand(below: number, feet: number, head: number, body: 1 | 2): number {
		if (below !== SOLID) return 0;
		if (body === 1) return feet === FREE ? 1 : 0;
		if (head !== FREE) return 0;
		return feet === FREE ? 1 : feet === WATER ? WATER_MULT : 0;
	}

	private relax(s: Search, slot: Slot, from: number, g0: number, ux: number, y: number, z: number, cost: number): void {
		const wx = ux - s.minX, wy = y - s.minY, wz = z - s.minZ;
		if (wx < 0 || wx >= s.w || wy < 0 || wy >= s.h || wz < 0 || wz >= s.d) return;
		const n = (wy * s.d + wz) * s.w + wx;
		const st = slot.stamp[n];
		if (st === s.gen + 1) return;
		const ng = Math.fround(g0 + cost);
		if (st === s.gen && ng >= slot.g[n]) return;
		slot.stamp[n] = s.gen;
		slot.g[n] = ng;
		slot.parent[n] = from;
		if (slot.hs >= this.heapCap) { s.overflow = true; return; }
		this.push(slot, ng + WEIGHT * this.heuristic(s, ux, y, z), n);
	}

	/** True when a body can pass through the cells y0..y0+body-1 of a column. */
	private clear(cx: number, y0: number, z: number, body: 1 | 2): boolean {
		return this.cls(cx, y0, z) <= WATER && (body === 1 || this.cls(cx, y0 + 1, z) <= WATER);
	}

	private expand(s: Search, slot: Slot, idx: number, ux: number, y: number, z: number, g0: number): void {
		const b = s.body, r = this.reader;
		const cx0 = r.canonX(ux);
		const cxs = this.cxs;
		cxs[0] = r.canonX(ux - 1); cxs[1] = cx0; cxs[2] = r.canonX(ux + 1);
		const roomAbove = this.cls(cx0, y + b, z) === FREE;
		for (let i = 0; i < 8; i += 2) {
			const sx = ORTH[i], sz = ORTH[i + 1];
			const ncx = cxs[1 + sx], nz = z + sz;
			const cm = this.cls(ncx, y - 1, nz), c0 = this.cls(ncx, y, nz), c1 = this.cls(ncx, y + 1, nz);
			const m = Navigator.stand(cm, c0, c1, b);
			if (m > 0) this.relax(s, slot, idx, g0, ux + sx, y, nz, m);
			else if (c0 === SOLID) {
				// Step up one block: head room above here, then standing on that block.
				if (roomAbove) {
					const up = Navigator.stand(c0, c1, b === 2 ? this.cls(ncx, y + 2, nz) : FREE, b);
					if (up > 0) this.relax(s, slot, idx, g0, ux + sx, y + 1, nz, up + UP_COST);
				}
			} else if (c0 === FREE && (b === 1 || c1 === FREE) && cm !== SOLID) {
				// Step off an edge and drop up to 3 blocks.
				let at = cm, over = c0;
				for (let k = 1; k <= MAX_DROP; k++) {
					const land = this.cls(ncx, y - k - 1, nz);
					const dm = Navigator.stand(land, at, over, b);
					if (dm > 0) { this.relax(s, slot, idx, g0, ux + sx, y - k, nz, dm + DROP_COST * k); break; }
					if (at !== FREE) break;
					// A climber also grabs a wall on the way down, so it can cross the top of a wall.
					if (s.kind === 'climber' && this.hugsColumn(ux + sx, ncx, y - k, nz)) { this.relax(s, slot, idx, g0, ux + sx, y - k, nz, 1 + DROP_COST * k); break; }
					over = at; at = land;
				}
			}
		}
		for (let i = 0; i < 8; i += 2) {
			const sx = DIAG[i], sz = DIAG[i + 1];
			const ncx = cxs[1 + sx], nz = z + sz;
			const cm = this.cls(ncx, y - 1, nz), c0 = this.cls(ncx, y, nz), c1 = this.cls(ncx, y + 1, nz);
			const m = Navigator.stand(cm, c0, c1, b);
			if (m > 0) {
				if (this.clear(cxs[1 + sx], y, z, b) && this.clear(cx0, y, nz, b)) this.relax(s, slot, idx, g0, ux + sx, y, nz, m * SQRT2);
			} else if (c0 === SOLID && roomAbove) {
				const up = Navigator.stand(c0, c1, b === 2 ? this.cls(ncx, y + 2, nz) : FREE, b);
				if (up > 0 && this.clear(cxs[1 + sx], y + 1, z, b) && this.clear(cx0, y + 1, nz, b)) this.relax(s, slot, idx, g0, ux + sx, y + 1, nz, up * SQRT2 + UP_COST);
			}
		}
		if (s.kind === 'climber') this.climb(s, slot, idx, g0, ux, y, z, cxs, roomAbove);
	}

	/** Climber: one block up or down where a solid block touches the column (at this level or the next one). */
	private climb(s: Search, slot: Slot, idx: number, g0: number, ux: number, y: number, z: number, cxs: Int32Array, roomAbove: boolean): void {
		const cx0 = cxs[1];
		const here = this.hugs(cxs, y, z);
		if (roomAbove && (here || this.hugs(cxs, y + 1, z))) this.relax(s, slot, idx, g0, ux, y + 1, z, CLIMB_COST);
		if (this.cls(cx0, y - 1, z) === FREE && (here || this.hugs(cxs, y - 1, z))) this.relax(s, slot, idx, g0, ux, y - 1, z, CLIMB_COST);
	}

	/** True when a solid block touches the column on one of its four sides at level `y`. */
	private hugs(cxs: Int32Array, y: number, z: number): boolean {
		return this.cls(cxs[2], y, z) === SOLID || this.cls(cxs[0], y, z) === SOLID || this.cls(cxs[1], y, z + 1) === SOLID || this.cls(cxs[1], y, z - 1) === SOLID;
	}

	/** True when a solid block touches column (ux, z) on one of its four sides at level `y` (`cx` is the canonical x of `ux`). */
	private hugsColumn(ux: number, cx: number, y: number, z: number): boolean {
		const r = this.reader;
		return this.cls(r.canonX(ux + 1), y, z) === SOLID || this.cls(r.canonX(ux - 1), y, z) === SOLID || this.cls(cx, y, z + 1) === SOLID || this.cls(cx, y, z - 1) === SOLID;
	}

	// ---- binary heap (lazy deletion: a cell can be in the heap more than once) ----

	private push(slot: Slot, f: number, n: number): void {
		const { hf, hn } = slot;
		let i = slot.hs++;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (hf[p] <= f) break;
			hf[i] = hf[p]; hn[i] = hn[p];
			i = p;
		}
		hf[i] = f; hn[i] = n;
	}

	private pop(slot: Slot): number {
		const { hf, hn } = slot;
		const top = hn[0];
		const last = --slot.hs;
		if (last > 0) {
			const f = hf[last], n = hn[last];
			let i = 0;
			for (;;) {
				let c = 2 * i + 1;
				if (c >= last) break;
				if (c + 1 < last && hf[c + 1] < hf[c]) c++;
				if (hf[c] >= f) break;
				hf[i] = hf[c]; hn[i] = hn[c];
				i = c;
			}
			hf[i] = f; hn[i] = n;
		}
		return top;
	}
}
