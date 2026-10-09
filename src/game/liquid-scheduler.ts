// Four-phase liquid scheduler.
//
// Per tick (every TICK_INTERVAL seconds):
//   0. Sponge — every snapshot cell and its 6-axis neighbours are checked for a dry
//      SPONGE. Each one BFSes through connected liquid (water and lava alike) for up to
//      SPONGE_RADIUS hops, writes every reached cell to AIR, and becomes WET_SPONGE if it
//      absorbed anything. Runs before drain so a sponge against orphan flow still gets it.
//   1. Drain — BFS from every in-world source along same-type liquid; any flow cell
//      the BFS can't reach is "orphan". Of the orphans, only those at the *maximum*
//      current distance are written to AIR this tick — producing a visible ring-by-ring
//      "water flows back" cascade (outermost ring peels first, next tick reveals the
//      new outermost, etc.). Drains commit immediately and are remembered so Phase 2
//      spread can't regenerate what we just decided to drain. Every orphan (not only the
//      peeled ring) is recorded in `orphansThisTick`, and Phase 2 skips them as sources
//      of spread — otherwise inner orphans beside a hole (a sponge's, TNT's) refill it
//      while drain peels the rim and the puddle never settles.
//   2. Spread — from every liquid cell in the tick snapshot: fall vertically if the cell
//      below is AIR (falls never consume budget; sources never vacate; flows only vacate
//      when not fed by a same-type column above). Otherwise spread sideways if the cell's
//      `distance` is below the per-liquid budget (water = 4 hops from source, lava = 2).
//   3. Reaction — for every cell in the snapshot + 6-axis neighbours: if lava touches
//      water, lava becomes OBSIDIAN and all touching water becomes AIR. Single pass,
//      no chaining.
// Finally, decay the frontier of any voxel whose horizontal neighbours are all non-AIR
// (so fully-enclosed pool interiors cost zero per-tick work), except cells with a dry
// sponge on any side, which stay active so a trench reaching a sponge still triggers it.
//
// Kingdoms (kingdoms spec §4.3 R5, §6.2.5): with `kingdoms` set, liquid never flows from a cell into one whose
// kingdom differs from its own (or into one this client may not write), so a kingdom is a wall to liquid coming from
// outside and liquid may still flow out. Cells in a kingdom this client may not write are never simulated: they are
// dropped from the frontier when it is read, never written, the drain peels its farthest ring among writable cells
// only, the lava/water reaction is all-or-nothing and sponges skip them. `reseedBox` wakes them when the kingdom
// ends or moves.
//
// Every write site reports dirty chunks through markDirty/flushDirty, which also dirties
// the neighbouring chunk when the cell sits on a chunk edge.
//
// Sources carry no `fluidMeta` entry — the default rule is the storage win, so the
// world-gen ocean creates zero entries and costs zero drain-BFS work per tick.

import type { World } from '../engine/world/world';
import type { Chunk } from '../engine/world/chunk';
import { AIR, OBSIDIAN, WATER, LAVA, SPONGE, WET_SPONGE, isLiquid, BLOCK_BY_NAME } from '../data/blocks.data';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z, worldToChunk, wrapCx } from '../engine/world/coords';
import type { KingdomStore } from '../net/kingdoms';
import { boxSpanX, type GeoBox } from '../net/geotag-box';

/**
 * What a read returns for a voxel in a chunk that is outside the data ring AND not loaded (spec §3.E):
 * never AIR (spread would write there and regenerate the chunk), never a liquid (BFS would cross).
 * Retained (modified) chunks beyond the ring are still read for real.
 */
export const UNKNOWN_BLOCK = -1;

const TICK_INTERVAL = 0.5;
/** What a read outside the map returns: the world has a hard wall there, so liquid never "flows out" (it used to read AIR and re-attempted ~5.5k phantom writes every tick at the edge ring). */
const OUT_OF_WORLD = BLOCK_BY_NAME['bedrock'].id;
const WATER_BUDGET = 4;
const LAVA_BUDGET = 2;
const SPONGE_RADIUS = 7;   // BFS hops through liquid from the sponge cell

function budgetFor(id: number): number {
	return id === LAVA ? LAVA_BUDGET : WATER_BUDGET;
}

type Coord = { x: number; y: number; z: number };
type PendingWrite = { x: number; y: number; z: number; id: number; flowDistance: number | null };
// flowDistance: null means "regular write" (clears fluidMeta — used for AIR and source-restoration);
// number means "write as flow with that distance".

export class LiquidScheduler {
	private accumulator = 0;
	private changed = false;
	private orphansThisTick = new Set<string>();
	/** The world's kingdoms in multiplayer (set through `GameLoop.kingdoms`); null in solo: liquids ignore kingdoms. */
	kingdoms: KingdomStore | null = null;

	constructor(
		private world: World,
		private onChunkDirty: (cx: number, cz: number) => void,
		private onBlockChanged: (x: number, y: number, z: number) => void = () => {},
		/**
		 * The data ring (spec §3.E): inside it reads go through World.getBlock as before (ensureChunk on a
		 * never-generated chunk is fine, the evictor keeps it). Outside it a read must NEVER create a chunk —
		 * World.getBlock → ensureChunk would regenerate an evicted chunk silently, and the drain step's
		 * source-reachability BFS walks a whole connected sea, so it does reach that far. Default: no ring.
		 */
		private withinData: (x: number, z: number) => boolean = () => true,
	) {}

	/** Every block read of a tick goes through here: inside the ring = World.getBlock; outside = loaded chunks only, else UNKNOWN_BLOCK. */
	private read(x: number, y: number, z: number): number {
		// Planet spec §A2: resolve, never inBounds — on a wrap world x = 512 is x = 0.
		const r = this.world.resolve(x, y, z);
		if (!r) return OUT_OF_WORLD;
		x = r.x;
		if (this.withinData(x, z)) return this.world.getBlock(x, y, z);
		const { cx, cz, lx, lz } = worldToChunk(x, z);
		const c = this.world.getChunk(cx, cz);
		if (import.meta.env?.DEV && c === undefined && this.world.chunkInWorld(cx, cz)) this.outsideRingMisses++;
		return c === undefined ? UNKNOWN_BLOCK : c.get(lx, y, lz);
	}

	/** DEV counter: reads that landed on a dropped chunk outside the ring (answered UNKNOWN_BLOCK, never regenerated). */
	outsideRingMisses = 0;

	/** The store when it holds any kingdom, else null: the fast path for solo and for a world without kingdoms. */
	private get ks(): KingdomStore | null {
		const k = this.kingdoms;
		return k !== null && k.all().length > 0 ? k : null;
	}

	/** May this client write the cell: no kingdom there, or its own (kingdoms spec §4.3). */
	private writable(x: number, y: number, z: number): boolean {
		const ks = this.ks;
		return ks === null || ks.mayEdit(x, y, z);
	}

	/** R5: liquid never flows from `from` into `to` when `to` is in a kingdom other than `from`'s, or one this client may not write. */
	private blocked(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number): boolean {
		const ks = this.ks;
		if (ks === null) return false;
		const kt = ks.at(tx, ty, tz);
		if (kt === null) return false;
		return kt.owner !== ks.at(fx, fy, fz)?.owner || !ks.mayEdit(tx, ty, tz);
	}

	/** Liquid cells in every loaded chunk's frontier (tests compare a kingdom face with a stone wall by it). */
	get activeCount(): number {
		let n = 0;
		for (const c of this.world.allChunks()) n += c.liquidFrontier.size;
		return n;
	}

	/**
	 * A kingdom ended, moved or arrived: put the liquid cells of loaded chunks in `box` and one cell around it back in
	 * the frontier. Liquid a kingdom froze (dropped from the frontier while it was foreign) wakes this way; cells that
	 * are still foreign are dropped again at the next tick.
	 */
	reseedBox(box: GeoBox): void {
		const span = boxSpanX(box);
		for (let i = -1; i <= span; i++) {
			const x = box[0] + i;
			for (let y = box[1] - 1; y <= box[4] + 1; y++) {
				for (let z = box[2] - 1; z <= box[5] + 1; z++) this.world.markLiquidFrontier(x, y, z);
			}
		}
	}

	/**
	 * Seed a newly arrived (generated or loaded) chunk's liquid into the frontier. Only cells that can
	 * act in the next tick are added: a cell touching air (or an unknown chunk), a sponge, or the other
	 * liquid (reaction). Every other cell would pass through sponge/drain/spread/reaction untouched and be
	 * removed by decayFrontier at the end of that tick, so skipping it changes nothing but the cost (an
	 * ocean chunk used to add ~5k cells, and the first tick after a flight scanned up to 106k).
	 * A chunk holding any flow cell is seeded in full: the drain step needs its sources in the frontier.
	 */
	seedArrival(c: Chunk): void {
		const H = c.height;
		const b = c.blocks;
		const full = c.fluidMeta.size > 0;
		const baseX = c.cx * CHUNK_SIZE_X, baseZ = c.cz * CHUNK_SIZE_Z;
		const at = (lx: number, y: number, lz: number): number => {
			if (y < 0 || y >= H) return this.read(baseX + lx, y, baseZ + lz);
			if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return this.read(baseX + lx, y, baseZ + lz);
			return b[y * 256 + lz * 16 + lx];
		};
		for (let y = 0; y < H; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
			const idx = y * 256 + lz * 16 + lx;
			const here = b[idx];
			if (!isLiquid(here)) continue;
			if (full) { c.liquidFrontier.add(idx); continue; }
			const other = here === WATER ? LAVA : WATER;
			const n = [at(lx + 1, y, lz), at(lx - 1, y, lz), at(lx, y - 1, lz), at(lx, y, lz + 1), at(lx, y, lz - 1), at(lx, y + 1, lz)];
			let act = false;
			for (let k = 0; k < 6; k++) {
				const v = n[k];
				// air/unknown only counts on the five sides decayFrontier checks (liquid never flows up)
				if (k < 5 && (v === AIR || v === UNKNOWN_BLOCK)) { act = true; break; }
				if (v === SPONGE || v === other) { act = true; break; }
			}
			if (act) c.liquidFrontier.add(idx);
		}
	}

	tick(dt: number): boolean {
		this.accumulator += dt;
		if (this.accumulator < TICK_INTERVAL) return false;
		this.accumulator = 0;
		this.changed = false;

		// Snapshot the frontier BEFORE any mutation.
		const snapshot = this.takeSnapshot();

		// Phase 0: sponges. Runs on the pre-mutation snapshot so a sponge touching a
		// flow cell that drain is about to peel still gets to absorb it.
		this.applySpongeStep(snapshot);

		// Phase 3 first, on snapshot state: identify orphan flow cells (no source
		// reachable via same-type liquid BFS) and IMMEDIATELY drain the outermost ring.
		// Cells drained this way are remembered so Phase 1 doesn't refill them.
		const drainedThisTick = this.applyDrainStep();

		// Phase 1: spread, but skip any AIR cells that we just drained.
		this.applySpreadStep(snapshot, drainedThisTick);

		// Phase 2: reaction — scan snapshot ∪ 6-axis-neighbours for water/lava contact.
		this.applyReactionStep(snapshot);

		// Frontier maintenance — drop fully-enclosed pool interiors.
		this.decayFrontier();

		return this.changed;
	}

	private takeSnapshot(): Coord[] {
		const out: Coord[] = [];
		for (const c of this.world.allChunks()) this.collectFrontier(c, out);
		return out;
	}

	// -----------------------------------------------------------------------------------------

	private applySpongeStep(snapshot: Coord[]): void {
		if (snapshot.length === 0) return;
		const offsets: [number, number, number][] = [
			[0, 0, 0],
			[1, 0, 0], [-1, 0, 0],
			[0, 1, 0], [0, -1, 0],
			[0, 0, 1], [0, 0, -1],
		];
		const visited = new Set<string>();
		for (const t of snapshot) {
			for (const [dx, dy, dz] of offsets) {
				const x = this.world.canonX(t.x + dx), y = t.y + dy, z = t.z + dz;
				const k = `${x},${y},${z}`;
				if (visited.has(k)) continue;
				visited.add(k);
				if (this.read(x, y, z) !== SPONGE) continue;
				if (!this.writable(x, y, z)) continue;
				this.absorbFrom(x, y, z);
			}
		}
	}

	/** BFS from a dry sponge through connected liquid, up to SPONGE_RADIUS hops; every
	 *  liquid cell reached becomes AIR. The sponge turns wet only if it absorbed something. */
	private absorbFrom(sx: number, sy: number, sz: number): void {
		const dirs: [number, number, number][] = [
			[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
		];
		const seen = new Set<string>([`${sx},${sy},${sz}`]);
		const queue: { x: number; y: number; z: number; hops: number }[] = [{ x: sx, y: sy, z: sz, hops: 0 }];
		const absorbed: Coord[] = [];
		for (let h = 0; h < queue.length; h++) {
			const n = queue[h];
			if (n.hops >= SPONGE_RADIUS) continue;
			for (const [dx, dy, dz] of dirs) {
				const nx = this.world.canonX(n.x + dx), ny = n.y + dy, nz = n.z + dz;
				const k = `${nx},${ny},${nz}`;
				if (seen.has(k)) continue;
				seen.add(k);
				if (!isLiquid(this.read(nx, ny, nz))) continue;
				if (!this.writable(nx, ny, nz)) continue;   // never absorbed, never searched through
				absorbed.push({ x: nx, y: ny, z: nz });
				queue.push({ x: nx, y: ny, z: nz, hops: n.hops + 1 });
			}
		}
		if (absorbed.length === 0) return;

		const touched = new Set<string>();
		for (const c of absorbed) {
			this.world.setBlock(c.x, c.y, c.z, AIR);
			this.onBlockChanged(c.x, c.y, c.z);
			this.markDirty(touched, c.x, c.z);
		}
		this.writeLabelled(sx, sy, sz, WET_SPONGE);
		this.onBlockChanged(sx, sy, sz);
		this.markDirty(touched, sx, sz);
		this.changed = true;
		this.flushDirty(touched);
	}

	// -----------------------------------------------------------------------------------------

	private applySpreadStep(snapshot: Coord[], drainedThisTick: Set<string>): void {
		const pending: PendingWrite[] = [];
		for (const { x, y, z } of snapshot) {
			const here = this.read(x, y, z);
			if (!isLiquid(here)) continue;
			// Orphan flow (no source reachable) is being peeled by drain; it must not
			// spread into holes — e.g. a sponge's — or the puddle never settles.
			if (this.orphansThisTick.has(`${x},${y},${z}`)) continue;

			const isSource = !this.isFlowAt(x, y, z);
			const distance = isSource ? 0 : this.flowDistanceAt(x, y, z);
			const budget = budgetFor(here);

			// Fall rule: if the cell directly below is air, propagate downward.
			if (y > 0) {
				let below = this.read(x, y - 1, z);
				// A blocked cell below (a kingdom's top face) is a floor: the liquid spreads sideways instead.
				if (below === AIR && this.blocked(x, y, z, x, y - 1, z)) below = UNKNOWN_BLOCK;
				if (below === AIR && !drainedThisTick.has(`${x},${y - 1},${z}`)) {
					const above = this.read(x, y + 1, z);
					const sameTypeAbove = above === here;
					pending.push({ x, y: y - 1, z, id: here, flowDistance: distance });
					// Source never vacates. Flow vacates UNLESS fed by a same-type column above
					// (otherwise the column would flicker).
					if (!isSource && !sameTypeAbove) {
						pending.push({ x, y, z, id: AIR, flowDistance: null });
					}
					continue;
				}
			}

			// Sideways spread: only if budget remains.
			if (distance < budget) {
				const sideDirs: [number, number][] = [
					[1, 0], [-1, 0], [0, 1], [0, -1],
				];
				for (const [dx, dz] of sideDirs) {
					const nx = this.world.canonX(x + dx), nz = z + dz;
					if (this.read(nx, y, nz) !== AIR) continue;
					if (drainedThisTick.has(`${nx},${y},${nz}`)) continue;  // don't refill what we just drained
					// R5, per source and before commit merges duplicate writes (commit no longer knows the source).
					if (this.blocked(x, y, z, nx, y, nz)) continue;
					pending.push({ x: nx, y, z: nz, id: here, flowDistance: distance + 1 });
				}
			}
		}

		this.commit(pending);
	}

	// -----------------------------------------------------------------------------------------

	private applyReactionStep(snapshot: Coord[]): void {
		if (snapshot.length === 0) return;
		// Visit each snapshot cell + 6-axis neighbours; for any lava cell with a water neighbour,
		// convert lava → obsidian and water → air.
		const visited = new Set<string>();
		const reactionWrites: { x: number; y: number; z: number; id: number }[] = [];

		const offsets: [number, number, number][] = [
			[0, 0, 0],
			[1, 0, 0], [-1, 0, 0],
			[0, 1, 0], [0, -1, 0],
			[0, 0, 1], [0, 0, -1],
		];

		for (const t of snapshot) {
			for (const [dx, dy, dz] of offsets) {
				const x = this.world.canonX(t.x + dx), y = t.y + dy, z = t.z + dz;
				const k = `${x},${y},${z}`;
				if (visited.has(k)) continue;
				visited.add(k);

				if (this.read(x, y, z) !== LAVA) continue;
				// Found lava: check for any adjacent water voxel.
				const lavaWaterPairs: Coord[] = [];
				for (const [ddx, ddy, ddz] of [
					[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
				] as [number, number, number][]) {
					const wx = this.world.canonX(x + ddx), wy = y + ddy, wz = z + ddz;
					if (this.read(wx, wy, wz) === WATER) {
						lavaWaterPairs.push({ x: wx, y: wy, z: wz });
					}
				}
				if (lavaWaterPairs.length === 0) continue;
				// All or nothing: a reaction that would write any cell this client may not write writes none.
				if (!this.writable(x, y, z) || lavaWaterPairs.some((p) => !this.writable(p.x, p.y, p.z))) continue;

				reactionWrites.push({ x, y, z, id: OBSIDIAN });
				for (const wp of lavaWaterPairs) reactionWrites.push({ x: wp.x, y: wp.y, z: wp.z, id: AIR });
			}
		}

		const touchedChunks = new Set<string>();
		for (const w of reactionWrites) {
			if (this.read(w.x, w.y, w.z) === w.id) continue;
			this.writeLabelled(w.x, w.y, w.z, w.id);
			this.changed = true;
			this.onBlockChanged(w.x, w.y, w.z);
			this.markDirty(touchedChunks, w.x, w.z);
		}
		this.flushDirty(touchedChunks);
	}

	// -----------------------------------------------------------------------------------------

	private applyDrainStep(): Set<string> {
		this.orphansThisTick.clear();
		const drainedThisTick = new Set<string>();
		// Collect all candidate flow cells (across all chunks), grouped by liquid type.
		// A flow cell is orphan iff BFS from a same-type source never reaches it via
		// same-type liquid neighbours (6-axis; column-above counts). To make the cascade
		// visibly peel outside-in ring by ring, we only queue the orphan cells at the
		// *highest* current distance per type — next tick's pass will reveal the next
		// ring as the new outermost.

		// 1. Gather all flow candidates from every chunk's frontier.
		type Candidate = { x: number; y: number; z: number; id: number; distance: number; chunk: Chunk; idx: number };
		const candidates: Candidate[] = [];
		const sources: { x: number; y: number; z: number; id: number }[] = [];
		const flowSet = new Set<string>(); // keys for quick "is this cell a flow candidate" lookup
		for (const c of this.world.allChunks()) {
			const baseX = c.cx * CHUNK_SIZE_X;
			const baseZ = c.cz * CHUNK_SIZE_Z;
			for (const idx of c.liquidFrontier) {
				const { lx, y, lz } = unpackIndex(idx);
				const here = c.get(lx, y, lz);
				if (!isLiquid(here)) continue;
				const x = baseX + lx, z = baseZ + lz;
				if (!this.writable(x, y, z)) continue;
				if (c.isFlow(lx, y, lz)) {
					candidates.push({ x, y, z, id: here, distance: c.getFlowDistance(lx, y, lz), chunk: c, idx });
					flowSet.add(`${x},${y},${z}`);
				} else {
					sources.push({ x, y, z, id: here });
				}
			}
		}
		if (candidates.length === 0) return drainedThisTick;

		// 2. BFS pass A: seed from every source in the frontier; mark all reachable
		// same-type liquid cells as "alive". This covers the common case where the
		// source is still in the frontier (e.g. perimeter of a freshly-growing puddle).
		const reachable = new Set<string>();
		const queue: { x: number; y: number; z: number; id: number }[] = [];
		for (const s of sources) {
			reachable.add(`${s.x},${s.y},${s.z}`);
			queue.push(s);
		}
		// BFS step-offsets (6-axis).
		const bfsDirs: [number, number, number][] = [
			[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
		];
		// Head-index cursor instead of Array.shift(), which is O(n) per dequeue in V8.
		for (let h = 0; h < queue.length; h++) {
			const n = queue[h];
			for (const [dx, dy, dz] of bfsDirs) {
				const nx = this.world.canonX(n.x + dx), ny = n.y + dy, nz = n.z + dz;
				const k = `${nx},${ny},${nz}`;
				if (reachable.has(k)) continue;
				if (this.read(nx, ny, nz) !== n.id) continue;
				if (this.blocked(n.x, n.y, n.z, nx, ny, nz)) continue;   // a source outside never feeds a kingdom
				reachable.add(k);
				queue.push({ x: nx, y: ny, z: nz, id: n.id });
			}
		}
		// 3. BFS pass B: for each un-reached candidate, walk outward to build its
		// connected component (same-type liquid cells). If any cell in the component
		// is a source — including a source that decayed out of the frontier because
		// it's fully-enclosed — the whole component is fed, so mark all reachable.
		// Otherwise the whole component is orphan; collect *every* flow cell in it
		// (including interior cells that decayed out of the frontier) so they're all
		// candidates for ring-by-ring drain.
		const extraOrphans: Candidate[] = []; // non-frontier flow cells discovered during BFS
		for (const cand of candidates) {
			const rootK = `${cand.x},${cand.y},${cand.z}`;
			if (reachable.has(rootK)) continue;
			const localSeen = new Set<string>();
			const localFlowCells: { x: number; y: number; z: number; id: number }[] = [];
			const localQueue: { x: number; y: number; z: number; id: number }[] = [{ x: cand.x, y: cand.y, z: cand.z, id: cand.id }];
			localSeen.add(rootK);
			localFlowCells.push({ x: cand.x, y: cand.y, z: cand.z, id: cand.id });
			let foundSource = false;
			// This walk goes upstream (towards what could feed the candidate), so it steps n → nb only where liquid
			// may flow nb → n. Once it crossed a kingdom face, a found source feeds the candidate but not
			// necessarily every cell it saw (outside water does not feed a kingdom it touches).
			let crossed = false;
			for (let h = 0; h < localQueue.length; h++) {
				const n = localQueue[h];
				for (const [dx, dy, dz] of bfsDirs) {
					const nx = this.world.canonX(n.x + dx), ny = n.y + dy, nz = n.z + dz;
					const k = `${nx},${ny},${nz}`;
					if (localSeen.has(k)) continue;
					if (this.read(nx, ny, nz) !== cand.id) continue;
					if (this.blocked(nx, ny, nz, n.x, n.y, n.z)) continue;
					if (this.ks !== null && this.ks.at(nx, ny, nz)?.owner !== this.ks.at(n.x, n.y, n.z)?.owner) crossed = true;
					localSeen.add(k);
					if (!this.isFlowAt(nx, ny, nz)) {
						foundSource = true;
						reachable.add(k);
					} else {
						localFlowCells.push({ x: nx, y: ny, z: nz, id: cand.id });
						localQueue.push({ x: nx, y: ny, z: nz, id: cand.id });
					}
				}
			}
			if (foundSource) {
				if (crossed) reachable.add(rootK);
				else for (const k of localSeen) reachable.add(k);
			} else {
				// Entire component is orphan. Collect every flow cell including non-frontier ones.
				for (const fc of localFlowCells) {
					const kfc = `${fc.x},${fc.y},${fc.z}`;
					if (flowSet.has(kfc)) continue;  // already a frontier candidate
					// Find the chunk and idx for this position.
					const cx = Math.floor(fc.x / CHUNK_SIZE_X);
					const cz = Math.floor(fc.z / CHUNK_SIZE_Z);
					const ch = this.world.getChunk(cx, cz);
					if (!ch) continue;
					const lx = ((fc.x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
					const lz = ((fc.z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
					const idx = lz * CHUNK_SIZE_X + fc.y * CHUNK_SIZE_X * CHUNK_SIZE_Z + lx;
					extraOrphans.push({ x: fc.x, y: fc.y, z: fc.z, id: fc.id, distance: ch.getFlowDistance(lx, fc.y, lz), chunk: ch, idx });
					flowSet.add(kfc);
				}
			}
		}

		// 4. Partition candidates + extra-orphans into orphan buckets by liquid id.
		const orphansByType = new Map<number, Candidate[]>();
		// The farthest ring is chosen among the cells this client may write: an orphan in a foreign kingdom is never
		// drained here, and counting its distance would stall the outside puddle behind it for ever.
		for (const cand of candidates) {
			const k = `${cand.x},${cand.y},${cand.z}`;
			if (reachable.has(k)) continue;
			if (!this.writable(cand.x, cand.y, cand.z)) continue;
			let arr = orphansByType.get(cand.id);
			if (!arr) { arr = []; orphansByType.set(cand.id, arr); }
			arr.push(cand);
		}
		for (const eo of extraOrphans) {
			if (!this.writable(eo.x, eo.y, eo.z)) continue;
			let arr = orphansByType.get(eo.id);
			if (!arr) { arr = []; orphansByType.set(eo.id, arr); }
			arr.push(eo);
		}

		for (const [, arr] of orphansByType) for (const o of arr) this.orphansThisTick.add(`${o.x},${o.y},${o.z}`);

		// 5. For each type, find max distance among orphans and IMMEDIATELY drain only
		// those at that distance (writes AIR now). Result: one ring per tick, peeling
		// from the outside in. Cells drained are returned so Phase 2 (spread) can skip
		// them as write targets this same tick.
		const touchedChunks = new Set<string>();
		for (const [, arr] of orphansByType) {
			let maxDist = -1;
			for (const o of arr) if (o.distance > maxDist) maxDist = o.distance;
			for (const o of arr) {
				if (o.distance !== maxDist) continue;
				if (!this.writable(o.x, o.y, o.z)) continue;
				this.world.setBlock(o.x, o.y, o.z, AIR);
				this.changed = true;
				this.onBlockChanged(o.x, o.y, o.z);
				drainedThisTick.add(`${o.x},${o.y},${o.z}`);
				this.markDirty(touchedChunks, o.x, o.z);
			}
		}
		this.flushDirty(touchedChunks);
		return drainedThisTick;
	}

	// -----------------------------------------------------------------------------------------

	private decayFrontier(): void {
		for (const c of this.world.allChunks()) {
			const baseX = c.cx * CHUNK_SIZE_X;
			const baseZ = c.cz * CHUNK_SIZE_Z;
			const toRemove: number[] = [];
			for (const idx of c.liquidFrontier) {
				const { lx, y, lz } = unpackIndex(idx);
				const x = baseX + lx, z = baseZ + lz;
				if (!isLiquid(this.read(x, y, z)) || !this.writable(x, y, z)) {
					toRemove.push(idx);
					continue;
				}
				const xp = this.world.canonX(x + 1), xm = this.world.canonX(x - 1);
				const neighbours = [
					this.read(xp, y, z),
					this.read(xm, y, z),
					this.read(x, y - 1, z),
					this.read(x, y, z + 1),
					this.read(x, y, z - 1),
				];
				// The cell of neighbours[i] (read only when a kingdom could matter, so solo pays nothing).
				const nx = (i: number) => (i === 0 ? xp : i === 1 ? xm : x);
				const ny = (i: number) => (i === 2 ? y - 1 : y);
				const nz = (i: number) => (i === 3 ? z + 1 : i === 4 ? z - 1 : z);
				// An UNKNOWN neighbour (dropped chunk beyond the ring) may be air once re-entered: keep the cell.
				// Air the liquid may not flow into (a kingdom's face) is a wall: the cell must not stay awake for it.
				const hasAir = neighbours.some((n, i) =>
					n === UNKNOWN_BLOCK || (n === AIR && !this.blocked(x, y, z, nx(i), ny(i), nz(i))));
				if (hasAir) continue;
				// A liquid cell touching a dry sponge must stay in the frontier so the
				// sponge phase can see it next tick. Five sides are already in
				// `neighbours`; only the cell above needs an extra read (a sponge
				// resting on water is a legitimate trigger). A sponge this client may not write never fires.
				const touchesSponge =
					neighbours.some((n, i) => n === SPONGE && this.writable(nx(i), ny(i), nz(i))) ||
					(this.read(x, y + 1, z) === SPONGE && this.writable(x, y + 1, z));
				if (!touchesSponge) toRemove.push(idx);
			}
			for (const i of toRemove) c.liquidFrontier.delete(i);
		}
	}

	// -----------------------------------------------------------------------------------------

	/**
	 * World.setBlock, labelled `world` for the mods (spec §7.3) only when the new id is neither a liquid nor air: a wet sponge,
	 * obsidian, a cobblestone. Every other scheduler write (flow, drain, commit, absorb to air) has no kind and is dropped.
	 */
	private writeLabelled(x: number, y: number, z: number, id: number): void {
		if (id === AIR || isLiquid(id)) this.world.setBlock(x, y, z, id);
		else this.world.withKind('world', () => this.world.setBlock(x, y, z, id));
	}

	private commit(pending: PendingWrite[]): void {
		// Dedup: liquid beats AIR on the same coord; lower flowDistance wins among liquids.
		const map = new Map<string, PendingWrite>();
		for (const w of pending) {
			const k = `${w.x},${w.y},${w.z}`;
			const prev = map.get(k);
			if (prev === undefined) { map.set(k, w); continue; }
			if (prev.id === AIR && w.id !== AIR) { map.set(k, w); continue; }
			if (prev.id !== AIR && w.id !== AIR) {
				const a = prev.flowDistance ?? -1;
				const b = w.flowDistance ?? -1;
				if (b < a) map.set(k, w);
			}
		}

		const touchedChunks = new Set<string>();
		for (const [k, w] of map) {
			const [xs, ys, zs] = k.split(',');
			const x = Number(xs), y = Number(ys), z = Number(zs);
			if (!this.world.inBounds(x, y, z)) continue; // defence in depth: nothing lives outside the map
			const current = this.read(x, y, z);
			if (current === w.id && !isLiquid(w.id)) continue;
			if (w.flowDistance === null) {
				this.writeLabelled(x, y, z, w.id);
				this.changed = true;
			} else {
				this.world.setBlockFlow(x, y, z, w.id, w.flowDistance);
				this.changed = true;
			}
			this.onBlockChanged(x, y, z);
			this.markDirty(touchedChunks, x, z);
		}
		this.flushDirty(touchedChunks);
	}

	/** Record the chunk containing (x, z) as dirty, plus the adjacent chunk on any side
	 *  where the cell sits on the chunk edge — a liquid face in that neighbour may now
	 *  look into a hole and needs remeshing. */
	private markDirty(touched: Set<string>, x: number, z: number): void {
		const cx = Math.floor(x / CHUNK_SIZE_X);
		const cz = Math.floor(z / CHUNK_SIZE_Z);
		const lx = x - cx * CHUNK_SIZE_X;
		const lz = z - cz * CHUNK_SIZE_Z;
		// Canonical chunk x for the edge neighbour (planet spec §A2): chunk 31's east neighbour is chunk 0.
		const ex = (c: number) => (this.world.wraps ? wrapCx(c) : c);
		touched.add(`${cx},${cz}`);
		if (lx === 0) touched.add(`${ex(cx - 1)},${cz}`);
		else if (lx === CHUNK_SIZE_X - 1) touched.add(`${ex(cx + 1)},${cz}`);
		if (lz === 0) touched.add(`${cx},${cz - 1}`);
		else if (lz === CHUNK_SIZE_Z - 1) touched.add(`${cx},${cz + 1}`);
	}

	private flushDirty(touched: Set<string>): void {
		for (const ck of touched) {
			const [cxs, czs] = ck.split(',');
			this.onChunkDirty(Number(cxs), Number(czs));
		}
	}

	/** Reads the frontier, dropping the cells this client may not write (World keeps marking them; reseedBox wakes them). */
	private collectFrontier(c: Chunk, out: Coord[]): void {
		const baseX = c.cx * CHUNK_SIZE_X;
		const baseZ = c.cz * CHUNK_SIZE_Z;
		const ks = this.ks;
		for (const idx of c.liquidFrontier) {
			const { lx, y, lz } = unpackIndex(idx);
			const x = baseX + lx, z = baseZ + lz;
			if (ks !== null && !ks.mayEdit(x, y, z)) {
				c.liquidFrontier.delete(idx);   // deleting the current entry is safe while iterating a Set
				continue;
			}
			out.push({ x, y, z });
		}
	}

	private isFlowAt(x: number, y: number, z: number): boolean {
		const cx = Math.floor(x / CHUNK_SIZE_X);
		const cz = Math.floor(z / CHUNK_SIZE_Z);
		const c = this.world.getChunk(cx, cz);
		if (!c) return false;
		const lx = ((x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
		const lz = ((z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
		return c.isFlow(lx, y, lz);
	}

	private flowDistanceAt(x: number, y: number, z: number): number {
		const cx = Math.floor(x / CHUNK_SIZE_X);
		const cz = Math.floor(z / CHUNK_SIZE_Z);
		const c = this.world.getChunk(cx, cz);
		if (!c) return 0;
		const lx = ((x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
		const lz = ((z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
		return c.getFlowDistance(lx, y, lz);
	}
}

function unpackIndex(idx: number): { lx: number; y: number; lz: number } {
	const y = Math.floor(idx / (CHUNK_SIZE_X * CHUNK_SIZE_Z));
	const rem = idx - y * CHUNK_SIZE_X * CHUNK_SIZE_Z;
	const lz = Math.floor(rem / CHUNK_SIZE_X);
	const lx = rem - lz * CHUNK_SIZE_X;
	return { lx, y, lz };
}
