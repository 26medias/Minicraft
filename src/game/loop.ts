import type { World, EditKind } from '../engine/world/world';
import type { Chunk } from '../engine/world/chunk';
import type { FpCamera } from '../engine/render/camera';
import type { Renderer } from '../engine/render/renderer';
import { EmberSpawner } from './embers';
import type { Player, Keys } from './player';
import { meshChunk, withoutTufts, type ChunkMeshResult, type UvFn } from '../engine/world/mesher';
import { computeChunkShadows, ensureShadowNeighbourhood, hashSunlit } from '../engine/world/shadows';
import type { ChunkJobs } from '../engine/world/chunk-jobs';
import { raycastVoxel, type VoxelHit } from '../engine/input/raycast';
import { AIR, BLOCKS, BLOCK_BY_NAME, WATER, isSolid, type BlockId, type Face } from '../data/blocks.data';
import type { ParticleSystem } from '../engine/render/particles';
import type { PrimedOverlay } from '../engine/render/primed-overlay';
import type { LightRegistry } from '../engine/render/light-registry';
import type { FaceHighlight } from '../engine/render/face-highlight';
import { canReplace, igniteTnt, placeBlock, placeCell, type PrimedEntry } from './actions';
import { tntKey, TNT_CHAIN_FUSE } from './tnt';
import { cellInBox, detonate, playerBox, yawDir } from './blast-shapes';
import { updateLightsForBlockChange } from '../engine/world/lighting';
import { RENDER_SPACE } from '../engine/render/render-space';
import { STREAM_PAUSE_EYE_Y } from '../engine/world/planet-view';
import { LiquidScheduler } from './liquid-scheduler';
import type { BuildTool } from './build-tool';
import { nextFacingId } from '../mods/variants';
import { chunkIndex, WORLD_CHUNKS_Z, chunkDistX, nearImageX, worldToChunk } from '../engine/world/coords';
import { planFrame, chebyshev, budgetFor, MESH_RADIUS, UNMOUNT_RADIUS, DATA_RADIUS } from './chunk-scheduler';
import { areaBounds, areaCells, inHeldZone, isMultiBlock, isRemovableId, miningDuration, removableCellsBy, type AreaBounds } from './tools';
import type { PickaxeTier } from '../data/crafting.data';
import type { ChunkOverlay } from '../engine/world/overlay';
import { applyRemoteOp } from '../engine/world/apply-remote';
import { intToColor, type Op } from '../net/protocol';
import type { KingdomStore } from '../net/kingdoms';
import { TREASURE_ID } from '../net/kingdom-box';

const LAMP_ID = BLOCK_BY_NAME['lamp'].id;
const BEDROCK_ID = BLOCK_BY_NAME['bedrock'].id;
/** Mod system spec §7.3: a mod writes at most this many cells per call and per tick (the host resets the tick counter with beginModTick). */
export const MOD_WRITE_CALL_MAX = 512;
export const MOD_WRITE_TICK_MAX = 2048;
/** The most cells one loseTreasure call may carry (a radius-8 TNT is about 2140). */
export const TREASURE_LOSE_MAX = 4096;
/** A lamp a mod places has no colour of its own: the warm white of the default light setting. */
const MOD_LAMP_COLOR = '#FFF5E0';
const FACE_OFFSET: Readonly<Record<Face, [number, number, number]>> = {
	px: [1, 0, 0], nx: [-1, 0, 0], py: [0, 1, 0], ny: [0, -1, 0], pz: [0, 0, 1], nz: [0, 0, -1],
};
/** Crafting spec §7: break particles for at most this many cells of one removeBlocks batch. */
const REMOVE_PARTICLE_CAP = 16;

/** Walk/physics ring; the mesh ring is MESH_RADIUS (src/engine/world/radii.ts). */
export const VIEW_RADIUS = 4;
const REACH = 6;

/** Spec §3.C.1: a chunk that just came into existence makes every already-shadowed 3×3 neighbour stale. The loop's arrival hook (not World.ensureChunk: gate 2). */
export function markChunkArrived(world: World, c: Chunk): void {
	for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
		const n = world.getChunk(c.cx + dx, c.cz + dz);
		if (n && n !== c) n.shadowsDirty = true;
	}
}

/** [+x, −x, +z, −z] via getChunk (never ensureChunk). */
function axisNeighbours(world: World, c: Chunk): (Chunk | undefined)[] {
	return [world.getChunk(c.cx + 1, c.cz), world.getChunk(c.cx - 1, c.cz), world.getChunk(c.cx, c.cz + 1), world.getChunk(c.cx, c.cz - 1)];
}

type MiningState = {
	target: { x: number; y: number; z: number };
	elapsed: number;
	duration: number;
	blockId: BlockId;
};

export type BlockBrokenEvent = {
	x: number;
	y: number;
	z: number;
	blockId: BlockId;
};

/** removeBlocks' rule for one cell: in bounds, solid, and breakable (hardness > 0 — bedrock never is). */
export function isRemovable(world: World, x: number, y: number, z: number): boolean {
	const r = world.resolve(x, y, z);
	if (!r) return false;
	return isRemovableId(world.getBlock(r.x, y, z));
}

/**
 * The cells of `cells` that removeBlocks would actually remove: what the area highlight glows. Like removeBlocks it
 * skips treasure blocks and, given `mayEdit`, cells in a foreign kingdom (kingdoms spec §6.2.4).
 */
export function removableCells(world: World, cells: ReadonlyArray<{ x: number; y: number; z: number }>, mayEdit?: (x: number, y: number, z: number) => boolean): Array<{ x: number; y: number; z: number }> {
	return removableCellsBy((x, y, z) => {
		if (!world.resolve(x, y, z) || (mayEdit && !mayEdit(x, y, z))) return -1;
		const id = world.getBlock(x, y, z);
		return id === TREASURE_ID ? -1 : id;
	}, cells);
}

/** Time a new chunk needs (generate + light, measured ≈ 7.5 ms median on v3): don't start one with less left. */
const CHUNK_GEN_RESERVE_MS = 10;

export class GameLoop {
	/** All keyed by the flat chunk index (coords.chunkIndex); only ever filled through World.chunkIndexOf. */
	private streamSet = new Set<number>();
	private editLane = new Set<number>();
	/**
	 * Crafting spec §7: chunks a batched removal touched besides its anchor. Drained after the edit lane (posted to the
	 * worker, or one synchronous mesh per frame without one); in-flight entries are skipped. A chunk leaves it only when
	 * its mesh is applied, so a dropped reply leaves it here to be posted again.
	 */
	private bulkLane = new Set<number>();
	/** Chunks dirtied only by shadow invalidation: re-meshed only when their sunlitHash changed (spec §3.E). */
	private shadowOnly = new Set<number>();
	/** Deadline of the current frame's stream budget (performance.now() ms), set before planFrame. */
	private frameDeadline = 0;
	/** Chunk objects whose liquid was already seeded (re-entry creates a new object, so it is seeded again). */
	private liquidSeeded = new WeakSet<Chunk>();
	private mountedChunks = new Set<number>();
	/** Posted to the worker, reply not yet in. Skipped by loadNearbyChunks and the stream order (spec §3.D). */
	private inFlightIndex = new Set<number>();
	/** The index mountStream could not post this frame (worker full): it must stay in the stream set. */
	private refusedIndex = -1;
	private lastPlayerChunk = -1;
	private lastPlayerPos: [number, number] | null = null;
	private horizontalSpeed = 0;
	private initialLoad = true;
	private moving = false;
	private editStartedAt = 0;
	private mining: MiningState | null = null;
	/** The mod host (mod system spec §7.4), set by main.ts; null when no pack is compiled in, in multiplayer and in tests. */
	modHost: { step(dtSeconds: number): void } | null = null;
	/** Cells written by setCell/setCells since the last beginModTick (cap MOD_WRITE_TICK_MAX). */
	private modWrites = 0;
	private aim: VoxelHit | null = null;
	private leftMouseDown = false;
	/**
	 * Spec §5 floor state. Armed (0.4 s) by a press, a release and a pickaxe switch; cleared by an
	 * area break, after which a target in that break's held zone gets the 0.25 s floor.
	 */
	private floorArmed = true;
	private lastArea: (AreaBounds & { face: Face }) | null = null;
	private primedTnt = new Map<string, PrimedEntry>();
	private scheduler: LiquidScheduler;
	private kingdomStore: KingdomStore | null = null;
	private kingdomUnsub: (() => void) | null = null;
	/** onDenied fired for the current press already (a held button over a foreign cell nopes once). */
	private deniedThisPress = false;
	/** The denied colour last given to the highlight (setDenied is called on a change only). */
	private deniedShown = false;
	/**
	 * Multiplayer (spec §6): server-sequenced ops waiting to be applied, at most REMOTE_OPS_PER_FRAME per frame. The target
	 * chunk is resolved at apply time (a chunk can be evicted while ops wait). `recolor`: the enqueue changed the lamp
	 * registry's colour for this cell, so the drain must relight even when id and fluid already match.
	 */
	private remoteQueue: Array<{ op: Op; recolor: boolean }> = [];
	/** Spec §6, G1: 2.1k ops cost 15 ms to apply plus 44 ms in the first tick; a radius-8 TNT is about 2.1k cells. */
	static readonly REMOTE_OPS_PER_FRAME = 2000;
	/** Multiplayer: set by main.ts (null in solo). Its overlay is updated at receive time, before queueing. */
	mp: { overlay: ChunkOverlay } | null = null;
	/** Multiplayer, set by main.ts: the connection is lost. The paused branch then neither drains nor simulates. */
	mpDisconnected = false;
	/** Set by main.ts while the play timer has frozen the game. The paused branch then neither drains nor simulates. */
	frozenByTimer = false;

	onBlockBroken: ((ev: BlockBrokenEvent) => void) | null = null;
	/**
	 * The solo treasure (mod system spec §7.3, §8), set by main.ts in single player: `player.treasure` just changed here. 'placed' (placeBlock or
	 * a shift-place), 'back' (mined, or shift-replaced by another block: the count is updated by the caller after this), 'lost'
	 * (loseTreasure). Never fired in multiplayer, where the KingdomStore owns the treasure.
	 */
	onTreasure: ((ev: 'placed' | 'back' | 'lost') => void) | null = null;
	/**
	 * Kingdoms spec §6.2.2–3: a hand action refused because of a kingdom (a mine click, an ignite), once per click;
	 * main.ts plays the "nope". A refused place is reported by tryPlace's reason 'kingdom' instead, never here.
	 */
	onDenied: (() => void) | null = null;
	/**
	 * The placing shape (the T key), set by main.ts: the chosen shape and the held block when a right click would place more than one
	 * cell, else null. The loop draws the cells that click would fill (the ghost) in place of the pickaxe's area glow.
	 */
	shapeProbe: (() => { tool: BuildTool; id: BlockId; limit: number } | null) | null = null;
	/**
	 * Crafting spec §2/§7: the blocks one batch removed. Fired by a TNT detonation (without the detonating TNT's own cell;
	 * chain-primed TNT is never removed by a blast) and by area mining. Single-block mining keeps onBlockBroken.
	 */
	onBlocksRemoved: ((removed: BlockBrokenEvent[]) => void) | null = null;
	onWorldMutated: (() => void) | null = null;
	onMiningProgress: ((progress: number) => void) | null = null;
	onFlyStateChange: ((tier: number | null) => void) | null = null;

	/**
	 * Set by the play-time limit. While true, tick() only syncs the camera and
	 * keeps loading/meshing chunks: no physics, mining, particles, or simulation.
	 * Chunks keep loading so a world opened straight into a break is not empty sky.
	 */
	paused = false;

	/** Read by the F3 overlay (Task 7) and the bench (Task 8). Stub in this task; Tasks 4/5/6 fill the fields. */
	/**
	 * `lastEditMs`: click-to-mounted latency, including the wait for the next tick (informational).
	 * `lastEditWorkMs`: main-thread time spent re-meshing the edit lane in that tick (the bench's edit gate).
	 */
	/** `lightMs`: cumulative main-thread light work (removeBlocks + applyLightUpdate), read per frame by the bench. */
	stats = { streamQueue: 0, editQueue: 0, bulkQueue: 0, lastEditMs: -1, lastEditWorkMs: -1, mounted: 0, data: 0, workerInFlight: 0, lightMs: 0 };

	/**
	 * F3 overlay hook (spec §3.F). Called at the end of every tick, paused or not, with the clamped
	 * `dt`, this tick's main-thread duration and the RAW `performance.now()` delta since the last
	 * tick (`renderer.frame` clamps `dt` at 100 ms, so a 400 ms hitch would otherwise read as 100).
	 */
	onFrame: ((dt: number, tickMs: number, frameMs: number) => void) | null = null;
	/** Multiplayer (plan I1): a local TNT detonated at (x, y, z); main.ts sends `fx:boom`/`fx:firework`. null in solo. */
	onDetonate: ((x: number, y: number, z: number, effect: 'firework' | null, blockId: BlockId) => void) | null = null;
	private lastFrameAt = -1;
	private embers = new EmberSpawner();
	private embersOn = true;
	/** What the main thread meshes with: baseUvFor, or withoutTufts(baseUvFor) while tufts are off. */
	private uvFor: UvFn;
	/** A block read that never generates a chunk (air where none is loaded): the per-frame effects use it. */
	private peek = (x: number, y: number, z: number): BlockId => {
		if (y < 0 || y >= this.world.height) return 0;
		x = this.world.canonX(x);
		const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
		return this.world.getChunk(cx, cz)?.get(x - cx * 16, y, z - cz * 16) ?? 0;
	};

	constructor(
		private world: World,
		private renderer: Renderer,
		private cam: FpCamera,
		private player: Player,
		private keys: Keys,
		private readonly baseUvFor: UvFn,
		private particles: ParticleSystem | null = null,
		private overlay: PrimedOverlay | null = null,
		private lights: LightRegistry | null = null,
		private highlight: FaceHighlight | null = null,
		private jobs: ChunkJobs | null = null,
	) {
		this.uvFor = baseUvFor;
		this.scheduler = new LiquidScheduler(
			this.world,
			(cx, cz) => this.markChunkDirty(cx, cz),
			// Liquid light changes are never under the crosshair: spread their re-mesh over frames (final review:
			// a lake refilling a Mega crater re-meshed 4 chunks per liquid tick on the main thread).
			(x, y, z) => this.applyLightUpdate(x, y, z, 'bulk'),
			// DEV assertion (spec §3.E): no scheduler read may reach beyond the data ring of the CURRENT player chunk.
			(x, z) => {
				const pcx = Math.floor(this.player.position[0] / 16), pcz = Math.floor(this.player.position[2] / 16);
				return Math.max(chunkDistX(Math.floor(x / 16), pcx, this.world.wraps), Math.abs(Math.floor(z / 16) - pcz)) <= DATA_RADIUS;
			},
		);
		if (this.jobs) {
			this.jobs.onReply = (job, sunlit, mesh) => this.onJobReply(job.chunk, sunlit, mesh);
			this.jobs.onDropped = (job) => this.onJobDropped(job.cx, job.cz);
		}
	}

	/**
	 * Kingdoms (multiplayer; null in solo, set by main.ts): every local write path asks it. Setting it also hands it to
	 * the liquid scheduler and reseeds the liquid in every box that changes (a kingdom that ends or moves wakes the
	 * liquid it froze); setting it again drops the previous store's listener.
	 */
	get kingdoms(): KingdomStore | null {
		return this.kingdomStore;
	}

	set kingdoms(store: KingdomStore | null) {
		this.kingdomUnsub?.();
		this.kingdomUnsub = null;
		this.kingdomStore = store;
		this.scheduler.kingdoms = store;
		if (store) this.kingdomUnsub = store.addListener((boxes) => boxes.forEach((b) => this.scheduler.reseedBox(b)));
		if (!store && this.deniedShown) {
			this.deniedShown = false;
			this.highlight?.setDenied(false);
		}
	}

	/** True when this client may change the cell: no kingdoms (solo), no kingdom there, or my own. */
	private mayEdit = (x: number, y: number, z: number): boolean => this.kingdomStore?.mayEdit(x, y, z) ?? true;

	/**
	 * Kingdoms spec §6.2.1: would writing `id` at (x, y, z) be refused? A foreign cell always is; a treasure block also
	 * is wherever `treasureRefusal` objects. Solo has no store: the treasure is refused until the player has been granted one
	 * (`player.treasure` is not undefined; pack on or off, mod system spec §8), and then it goes anywhere.
	 */
	kingdomRefuses(x: number, y: number, z: number, id: BlockId): boolean {
		const k = this.kingdomStore;
		if (!k) return id === TREASURE_ID && this.player.treasure === undefined;
		if (!k.mayEdit(x, y, z)) return true;
		return id === TREASURE_ID && k.treasureRefusal(x, y, z) !== null;
	}

	/** onDenied, at most once per press. */
	private noteDenied(): void {
		if (this.deniedThisPress) return;
		this.deniedThisPress = true;
		this.onDenied?.();
	}

	/** Spec §3.D "wanted": within MESH_RADIUS of the CURRENT player chunk (the enqueue ring, not the evictor's). */
	private wanted(i: number): boolean {
		return chebyshev(i, Math.floor(this.player.position[0] / 16), Math.floor(this.player.position[2] / 16), this.world.wraps) <= MESH_RADIUS;
	}

	/** Fresh reply (all 9 slots checked by ChunkJobs): store sunlit, mount, and re-dirty mounted axis neighbours shadowOnly if the sunlit changed. */
	private onJobReply(c: Chunk, sunlit: Uint8Array, mesh: ChunkMeshResult): void {
		const idx = chunkIndex(c.cx, c.cz);
		this.inFlightIndex.delete(idx);
		// A fresh reply means nothing in its 3×3 changed since the post, so a bulk chunk is done (or unwanted).
		this.bulkLane.delete(idx);
		if (!this.wanted(idx)) return; // player left: do not mount what the evictor would drop next frame
		const before = c.sunlitHash;
		c.sunlit.set(sunlit);
		c.sunlitHash = hashSunlit(sunlit);
		c.shadowsDirty = false;
		this.renderer.mountChunkMesh(c, mesh);
		this.mountedChunks.add(idx);
		// Seams (spec §3.D): mounted axis neighbours sample this chunk's final sunlit at their border
		// corners → re-dirty them shadowOnly; the sunlitHash compare keeps most from re-meshing.
		// Crafting spec §7, no drop cascade: only when this chunk's sunlit CHANGED. With 9-slot freshness a rev bump
		// drops every in-flight job whose 3×3 holds the neighbour, so an unconditional bump made a blast's bulk replies
		// invalidate each other in turn; with the hash unchanged the in-flight jobs copied valid data.
		if (c.sunlitHash === before) return;
		for (const n of axisNeighbours(this.world, c)) {
			if (n && this.mountedChunks.has(chunkIndex(n.cx, n.cz))) {
				n.shadowsDirty = true;
				n.rev++;
				this.markChunkDirty(n.cx, n.cz, { shadowOnly: true });
			}
		}
	}

	/**
	 * Invariant (spec §3.D): a chunk stays dirty until a reply is applied — a dropped reply re-dirties it. A bulk chunk is
	 * still in the bulk lane (crafting spec §7: dropped bulk chunks go back to the bulk lane, not the stream set).
	 */
	private onJobDropped(cx: number, cz: number): void {
		const idx = chunkIndex(cx, cz);
		this.inFlightIndex.delete(idx);
		if (this.bulkLane.has(idx)) return;
		if (this.wanted(idx)) this.streamSet.add(idx);
	}

	/**
	 * The Graphics settings the loop owns. Tufts on/off re-meshes every mounted chunk through the bulk
	 * lane (spread over frames, on the worker when there is one); embers just stop or start.
	 */
	setGraphics(s: { tufts: boolean; embers: boolean }): void {
		this.embersOn = s.embers;
		const tufts = this.uvFor === this.baseUvFor;
		if (s.tufts === tufts) return;
		this.uvFor = s.tufts ? this.baseUvFor : withoutTufts(this.baseUvFor);
		this.jobs?.setTufts(s.tufts);
		for (const i of this.mountedChunks) this.markChunkBulk(Math.floor(i / WORLD_CHUNKS_Z), i % WORLD_CHUNKS_Z);
	}

	/**
	 * `edit`: the chunk goes to the budget-exempt edit lane, re-meshed on the next tick before any
	 * streaming. `shadowOnly`: dirtied only by shadow invalidation; the stream lane re-meshes it only
	 * when its sunlitHash changed.
	 */
	markChunkDirty(cx: number, cz: number, opts?: { edit?: boolean; shadowOnly?: boolean }) {
		const i = this.world.chunkIndexOf(cx, cz);
		if (i < 0) return;
		if (opts?.edit) {
			this.editLane.add(i);
			if (!this.editStartedAt) this.editStartedAt = performance.now();
		} else {
			this.streamSet.add(i);
			if (opts?.shadowOnly) this.shadowOnly.add(i);
		}
	}

	/** `lane` 'bulk': the touched chunks re-mesh through the bulk lane instead of synchronously (liquid updates). */
	/** Queue a chunk in the bulk lane (spread re-mesh), unless it is already in the edit lane this frame. */
	private markChunkBulk(cx: number, cz: number): void {
		const i = this.world.chunkIndexOf(cx, cz);
		if (i < 0 || this.editLane.has(i)) return;
		// It must re-mesh whatever its sunlit does: a shadowOnly flag would let the sunlitHash skip drop it.
		this.shadowOnly.delete(i);
		this.bulkLane.add(i);
		this.streamSet.delete(i);
	}

	applyLightUpdate(x: number, y: number, z: number, lane: 'edit' | 'bulk' = 'edit'): void {
		x = this.world.canonX(x);
		const getLampColor = (lx: number, ly: number, lz: number): string | null =>
			this.lights?.getColor(lx, ly, lz) ?? null;
		const t0 = performance.now();
		const touched = updateLightsForBlockChange(this.world, x, y, z, getLampColor);
		this.stats.lightMs += performance.now() - t0;
		for (const c of touched) {
			if (lane === 'edit') this.markChunkDirty(c.cx, c.cz, { edit: true });
			else this.markChunkBulk(c.cx, c.cz);
			c.shadowsDirty = true;
			c.rev++;
		}
		// Also flag chunks in the shadow direction (SE of the edit) since a placed/removed
		// block can shadow further SE.
		const edited = this.world.getChunk(Math.floor(x / 16), Math.floor(z / 16));
		if (edited) {
			edited.shadowsDirty = true;
			edited.rev++;
			const seNeighbors = [
				this.world.getChunk(edited.cx + 1, edited.cz),
				this.world.getChunk(edited.cx, edited.cz + 1),
				this.world.getChunk(edited.cx + 1, edited.cz + 1),
			];
			for (const n of seNeighbors) {
				if (n) {
					n.shadowsDirty = true;
					n.rev++;
					this.markChunkDirty(n.cx, n.cz, { shadowOnly: true });
				}
			}
		}
	}

	/**
	 * Mark the chunk containing a world block + any neighbor chunks if the block sits on a chunk
	 * edge. All go to the edit lane: both sides of a shared face must re-mesh for it to appear.
	 */
	markChunkDirtyAround(wx: number, wz: number) {
		wx = this.world.canonX(wx);
		const cx = Math.floor(wx / 16);
		const cz = Math.floor(wz / 16);
		const edit = { edit: true };
		this.markChunkDirty(cx, cz, edit);
		const lx = wx - cx * 16,
			lz = wz - cz * 16;
		if (lx === 0) this.markChunkDirty(cx - 1, cz, edit);
		if (lx === 15) this.markChunkDirty(cx + 1, cz, edit);
		if (lz === 0) this.markChunkDirty(cx, cz - 1, edit);
		if (lz === 15) this.markChunkDirty(cx, cz + 1, edit);
	}

	setLeftMouseDown(down: boolean) {
		// A press is ignored while paused; a release is always honoured so a
		// freeze can clear in-progress mining.
		if (down && this.paused) return;
		this.leftMouseDown = down;
		this.floorArmed = true;
		this.deniedThisPress = false;
		if (!down) this.mining = null;
	}

	/**
	 * Spec §5: called after `player.tools.equipped` changes (P, or a click in the I screen). Re-arms
	 * the 0.4 s floor and drops the mine in progress, so the next tick restarts it at the new tier's
	 * time from zero.
	 */
	onPickaxeChanged(): void {
		this.floorArmed = true;
		this.mining = null;
	}

	/** The equipped pickaxe tier (Phase B resolves `player.tools` on load). */
	private equippedTier(): PickaxeTier {
		return this.player.tools.equipped as PickaxeTier;
	}

	/** 0..1 if mining in progress, 0 otherwise. Consumed by the HUD to draw the progress ring. */
	miningProgress(): number {
		return this.mining ? Math.min(1, this.mining.elapsed / this.mining.duration) : 0;
	}

	/**
	 * The block being mined right now, for the crack overlay and the multiplayer `fx mine`; null when idle.
	 * `cells` is every cell an area tool will actually remove (the highlight's set, computed the same way —
	 * removableCells skips air, liquids, hardness-0 and out-of-bounds cells); a single-cell tool always gets
	 * just the target. `tier` and `face` let `main.ts` tell friends the area too (spec: friends see every
	 * block an area tool is cracking). `MiningState` keeps no face of its own, so this reads the current
	 * aim's, which still points at the target: `updateMining` drops `this.mining` the instant the aim leaves it.
	 */
	miningInfo(): { x: number; y: number; z: number; blockId: BlockId; durationMs: number; elapsedMs: number; cells: ReadonlyArray<{ x: number; y: number; z: number }>; tier: PickaxeTier; face: Face } | null {
		const m = this.mining;
		if (!m) return null;
		const tier = this.equippedTier();
		const onTarget = this.aim && this.aim.x === m.target.x && this.aim.y === m.target.y && this.aim.z === m.target.z;
		const face = this.aim!.face; // never null while m is: updateMining nulls `mining` the instant the aim leaves the target
		// An aimed treasure is mined alone, whatever the tier (kingdoms spec §3).
		const cells = onTarget && isMultiBlock(tier) && m.blockId !== TREASURE_ID
			? removableCells(this.world, areaCells(m.target, face, tier), this.mayEdit)
			: [{ ...m.target }];
		return { ...m.target, blockId: m.blockId, durationMs: m.duration * 1000, elapsedMs: m.elapsed * 1000, cells, tier, face };
	}

	/**
	 * Called from main.ts on 'ignite' keydown with the camera's yaw. Returns true if a TNT was newly primed.
	 * A Tunnel TNT takes its direction from the yaw, snapped to ±x or ±z (toys spec §3.4).
	 */
	ignite(hit: VoxelHit, yaw: number): boolean {
		// Kingdoms spec §6.2.3: a TNT in a foreign kingdom cannot be lit.
		if (!this.mayEdit(hit.x, hit.y, hit.z)) {
			this.onDenied?.();
			return false;
		}
		const ok = igniteTnt(this.world, hit, this.primedTnt, yawDir(yaw));
		if (ok) this.overlay?.add(hit.x, hit.y, hit.z);
		return ok;
	}

	/**
	 * Everything that must happen when the block at (x,y,z) stops existing:
	 * a primed TNT loses its fuse, a lamp loses its light, and break particles
	 * spawn. Shared by mining completion and shift-to-replace. Call before the
	 * world write.
	 */
	private clearBlockEffects(x: number, y: number, z: number, oldId: BlockId, particles = true): void {
		const k = tntKey(x, y, z);
		if (this.primedTnt.delete(k)) this.overlay?.remove(x, y, z);
		if (oldId === LAMP_ID) this.lights?.remove(x, y, z);
		if (particles) this.particles?.spawnBreak(x, y, z, oldId);
	}

	/**
	 * Crafting spec §7: remove a batch of blocks — a TNT blast, an area break. Out-of-bounds, air, liquid and hardness-0
	 * cells (bedrock) are skipped here. Per cell, in order: clearBlockEffects (a primed fuse, a lamp's light; particles for
	 * at most REMOVE_PARTICLE_CAP cells, spread over the batch), world.setBlock(AIR) — never chunk.set: setBlock wakes liquids and sets
	 * `modified` — and updateLightsForBlockChange called DIRECTLY. applyLightUpdate would send every chunk the light
	 * touched to the synchronous edit lane. Light stays per block: exact and cheap, where a bounding-box relight misses
	 * sunlight columns below the box.
	 *
	 * Routing, with the rev/shadowsDirty bumps applyLightUpdate makes: only the anchor's chunk (the aimed block, the TNT
	 * origin) goes to the edit lane. Every other chunk the batch touched — each cell's chunk and its edge neighbours, every
	 * chunk the light touched — goes to the bulk lane. The south-east shadow neighbours stay shadow-only (stream lane with
	 * the sunlitHash skip), as for a single edit. Single-block mine, place and replace never come here. The caller applies
	 * counts from `removed`.
	 *
	 * Kingdoms spec §6.2.4: a cell in a foreign kingdom and every treasure block are skipped (an aimed treasure is mined
	 * alone by updateMining and never comes here), so neither is ever reported in `removed`.
	 */
	removeBlocks(cells: Array<{ x: number; y: number; z: number }>, anchor: { x: number; y: number; z: number }, kind: EditKind = 'blast'): { removed: BlockBrokenEvent[] } {
		const removed: BlockBrokenEvent[] = [];
		const stride = Math.max(1, Math.ceil(cells.length / REMOVE_PARTICLE_CAP));
		let k = 0;
		const batch = this.newBatch();
		// Mod system spec §7.3: the whole batch is one kind scope (`blast` for TNT, `mine` for an area tool); one closure per batch.
		this.world.withKind(kind, () => {
			for (const cell of cells) {
				const r = this.world.resolve(cell.x, cell.y, cell.z);
				if (!r || !isRemovable(this.world, r.x, r.y, r.z) || !this.mayEdit(r.x, r.y, r.z)) continue;
				const { x, y, z } = r;
				const id = this.world.getBlock(x, y, z);
				if (id === TREASURE_ID) continue;
				// Spread the capped particles over the whole batch: detonate() lists cells bottom-up, so the first 16 are buried.
				this.clearBlockEffects(x, y, z, id, k++ % stride === 0);
				this.world.setBlock(x, y, z, AIR);
				removed.push({ x, y, z, blockId: id });
				this.batchCell(batch, x, y, z);
			}
		});
		if (removed.length > 0) this.routeBatch(batch, anchor);
		return { removed };
	}

	/**
	 * Toys spec §3.5 / §3.7: write `blockId` into a batch of cells (dome glass, lake water), the mirror of removeBlocks.
	 * Skips out-of-bounds cells, every cell that is not AIR (solid blocks, liquids) and every cell the player's box
	 * overlaps. Per cell: world.setBlock (wakes liquids, sets `modified`) and the per-block light update; then the anchor
	 * chunk goes to the edit lane and every other touched chunk to the bulk lane, exactly as removeBlocks routes.
	 * Placed blocks are free: nothing is counted and no event fires. Not for lamps (no light registry colour is set).
	 * Cells in a foreign kingdom are skipped (kingdoms spec §6.2.4).
	 */
	placeBlocks(cells: ReadonlyArray<{ x: number; y: number; z: number }>, blockId: BlockId, anchor: { x: number; y: number; z: number }): { placed: Array<{ x: number; y: number; z: number }> } {
		const placed: Array<{ x: number; y: number; z: number }> = [];
		const box = playerBox(this.player.position);
		const batch = this.newBatch();
		const px = this.player.position[0];
		// Mod system spec §7.3: a built blast shape (dome, lake) is `blast`, like the crater next to it.
		this.world.withKind('blast', () => {
			for (const cell of cells) {
				const r = this.world.resolve(cell.x, cell.y, cell.z);
				if (!r) continue;
				const { x, y, z } = r;
				if (this.world.getBlock(x, y, z) !== AIR || cellInBox(nearImageX(x, px, this.world.wraps), y, z, box) || !this.mayEdit(x, y, z)) continue;
				this.world.setBlock(x, y, z, blockId);
				placed.push({ x, y, z });
				this.batchCell(batch, x, y, z);
			}
		});
		if (placed.length > 0) this.routeBatch(batch, anchor);
		return { placed };
	}

	/**
	 * The cells of a placing shape that a right click would fill (the T key): the world has a cell there (`resolve` fixes the seam) that is non-solid (air or a liquid, as a
	 * plain place allows), no part of the player is in it, and the kingdom rule lets `id` go in. Nearest to `anchor` first, at most `limit`
	 * of them (the blocks he holds). The cells keep the coordinates they came with (the ghost draws them as they are).
	 */
	shapeFillable(cells: ReadonlyArray<{ x: number; y: number; z: number }>, anchor: { x: number; y: number; z: number }, id: BlockId, limit: number): Array<{ x: number; y: number; z: number }> {
		const box = playerBox(this.player.position);
		const px = this.player.position[0];
		const near = (c: { x: number; y: number; z: number }) => Math.abs(c.x - anchor.x) + Math.abs(c.y - anchor.y) + Math.abs(c.z - anchor.z);
		const out: Array<{ x: number; y: number; z: number }> = [];
		for (const cell of [...cells].sort((a, b) => near(a) - near(b))) {
			if (out.length >= limit) break;
			const r = this.world.resolve(cell.x, cell.y, cell.z);
			if (!r) continue;
			const got = this.world.getBlock(r.x, r.y, r.z);
			if (got < 0 || isSolid(got) || cellInBox(nearImageX(r.x, px, this.world.wraps), r.y, r.z, box) || this.kingdomRefuses(r.x, r.y, r.z, id)) continue;
			out.push(cell);
		}
		return out;
	}

	/**
	 * Right click with a placing shape (the T key): write `id` into the cells shapeFillable accepts, as one batch (one routing, one
	 * multiplayer edit). Each cell is a `place` write. Returns the cells written; the caller spends one count for each. A lamp registers its
	 * colour before the light update reads it. Fires onWorldMutated once. Not for the treasure block (the caller places that one alone).
	 */
	placeShape(cells: ReadonlyArray<{ x: number; y: number; z: number }>, anchor: { x: number; y: number; z: number }, id: BlockId, lampColor: string, limit: number): Array<{ x: number; y: number; z: number }> {
		const fill = this.shapeFillable(cells, anchor, id, limit);
		const placed: Array<{ x: number; y: number; z: number }> = [];
		const batch = this.newBatch();
		this.world.withKind('place', () => {
			for (const cell of fill) {
				const r = this.world.resolve(cell.x, cell.y, cell.z);
				if (!r) continue;
				this.world.setBlock(r.x, r.y, r.z, id);
				if (this.world.getBlock(r.x, r.y, r.z) !== id) continue; // the world's edit guard refused the write
				if (id === LAMP_ID) this.lights?.add(r.x, r.y, r.z, lampColor);
				placed.push(r);
				this.batchCell(batch, r.x, r.y, r.z);
			}
		});
		if (placed.length > 0) {
			this.routeBatch(batch, anchor);
			this.onWorldMutated?.();
		}
		return placed;
	}

	/** One batch's bookkeeping: chunks whose blocks or light changed (or that border a changed cell), and SE shadow neighbours. */
	private newBatch(): { dirty: Set<number>; shadow: Map<number, Chunk> } {
		return { dirty: new Set<number>(), shadow: new Map<number, Chunk>() };
	}

	/** After the world write of one batch cell: the per-block light update and the chunk bookkeeping (removeBlocks' loop body). */
	private batchCell(batch: { dirty: Set<number>; shadow: Map<number, Chunk> }, x: number, y: number, z: number): void {
		const { dirty, shadow } = batch;
		const getLampColor = (lx: number, ly: number, lz: number): string | null => this.lights?.getColor(lx, ly, lz) ?? null;
		const t0 = performance.now();
		const touched = updateLightsForBlockChange(this.world, x, y, z, getLampColor);
		this.stats.lightMs += performance.now() - t0;
		for (const c of touched) {
			c.shadowsDirty = true;
			c.rev++;
			dirty.add(chunkIndex(c.cx, c.cz));
		}
		const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
		const lx = x - cx * 16, lz = z - cz * 16;
		dirty.add(chunkIndex(cx, cz));
		for (const [ex, ez, on] of [[cx - 1, cz, lx === 0], [cx + 1, cz, lx === 15], [cx, cz - 1, lz === 0], [cx, cz + 1, lz === 15]] as const) {
			const i = on ? this.world.chunkIndexOf(ex, ez) : -1;
			if (i >= 0) dirty.add(i);
		}
		const edited = this.world.getChunk(cx, cz)!;
		edited.shadowsDirty = true;
		edited.rev++;
		for (const n of [this.world.getChunk(cx + 1, cz), this.world.getChunk(cx, cz + 1), this.world.getChunk(cx + 1, cz + 1)]) {
			if (!n) continue;
			n.shadowsDirty = true;
			n.rev++;
			shadow.set(chunkIndex(n.cx, n.cz), n);
		}
	}

	/** A batch's lanes: the anchor's chunk to the edit lane, every other dirty chunk to the bulk lane, SE shadow neighbours shadow-only. */
	private routeBatch(batch: { dirty: Set<number>; shadow: Map<number, Chunk> }, anchor: { x: number; y: number; z: number }, anchorLane: 'edit' | 'bulk' = 'edit'): void {
		const { dirty, shadow } = batch;
		const a = this.world.chunkIndexOf(Math.floor(this.world.canonX(anchor.x) / 16), Math.floor(anchor.z / 16));
		for (const i of dirty) {
			// It must re-mesh whatever its sunlit does: a shadowOnly flag would let the sunlitHash skip drop it.
			this.shadowOnly.delete(i);
			// `anchorLane` 'bulk' (a mod write, spec §7.3): the anchor's chunk is not under the crosshair, so it spreads too.
			if (i === a && anchorLane === 'edit') {
				this.editLane.add(i);
				if (!this.editStartedAt) this.editStartedAt = performance.now();
			} else {
				this.bulkLane.add(i);
				this.streamSet.delete(i);
			}
		}
		for (const [i, n] of shadow) if (!dirty.has(i)) this.markChunkDirty(n.cx, n.cz, { shadowOnly: true });
	}

	/**
	 * The mod write path (mod system spec §7.3, §7.2): one cell. True when the cell now holds `id` (including when it
	 * already did); false for a refusal. Refused: a non-integer or unknown id, a cell outside the world, in a chunk that is
	 * not loaded (never generated), any cell whose old or new id is the treasure (1009) or bedrock, a cell the editGuard
	 * refuses, a solid block inside the player (nearest image on a wrap world), and any write past the per-tick budget.
	 * Per written cell: the old block's effects end (a primed TNT, a lamp's light; no particles), a mine on this cell is
	 * cancelled (no dupe), the write is labelled `mod` and goes through World (so editGuard applies), a new lamp registers
	 * its light, and the light update runs. Never applyRemoved/onPlaced: a mod write gives no count and takes none.
	 * Chunks re-mesh through the BULK lane, the anchor's chunk too: a mod write is never under the crosshair.
	 */
	setCell(x: number, y: number, z: number, id: number): boolean {
		const batch = this.newBatch();
		const r = this.writeModCell(batch, x, y, z, id);
		if (r === 'written') {
			this.dropUnloaded(batch);
			this.routeBatch(batch, { x, y, z }, 'bulk');
			this.onWorldMutated?.();
		}
		return r !== 'refused';
	}

	/**
	 * setCell for a list: the first MOD_WRITE_CALL_MAX entries only, and no more than MOD_WRITE_TICK_MAX written cells per
	 * tick. Returns how many cells now hold the requested id (a refused or over-budget cell is not counted). One routing
	 * pass and one onWorldMutated for the whole call.
	 */
	setCells(cells: ReadonlyArray<{ x: number; y: number; z: number; id: number }>): number {
		const batch = this.newBatch();
		const n = Math.min(cells.length, MOD_WRITE_CALL_MAX);
		let ok = 0, anchor: { x: number; y: number; z: number } | null = null;
		for (let i = 0; i < n; i++) {
			const c = cells[i];
			const r = this.writeModCell(batch, c.x, c.y, c.z, c.id);
			if (r === 'refused') continue;
			ok++;
			if (r === 'written') anchor ??= { x: c.x, y: c.y, z: c.z };
		}
		if (anchor) {
			this.dropUnloaded(batch);
			this.routeBatch(batch, anchor, 'bulk');
			this.onWorldMutated?.();
		}
		return ok;
	}

	/**
	 * The Mod API's loseTreasure (spec §7.2), solo only: the one way a mod removes the treasure. At most TREASURE_LOSE_MAX cells, and
	 * the player's placed treasure must be one of them (else false and nothing is written: this is not a free bulk write). Writes
	 * ONLY the given cells to air, with the usual mod-write refusals (unloaded chunk, bedrock, editGuard, malformed cell) except that
	 * the treasure cell itself may go, and no per-tick budget. Then `player.treasure` is null and 'lost' fires (main.ts gives the
	 * block back and shows the toast). A stale `player.treasure` (its cell no longer holds 1009) is dropped and nothing is written. A mod's setBlock/setBlocks onto 1009 stays refused.
	 */
	loseTreasure(cells: readonly { x: number; y: number; z: number }[]): boolean {
		const t = this.player.treasure;
		if (this.kingdomStore || !t || !Array.isArray(cells) || cells.length > TREASURE_LOSE_MAX) return false;
		const listed = (c: { x: number; y: number; z: number } | null): boolean => {
			if (c === null || typeof c !== 'object') return false;
			const r = Number.isInteger(c.x) && Number.isInteger(c.y) && Number.isInteger(c.z) ? this.world.resolve(c.x, c.y, c.z) : null;
			return r !== null && r.x === t.x && r.y === t.y && r.z === t.z;
		};
		if (!cells.some(listed)) return false;
		if (this.treasureCellIsStale(t)) {
			this.player.treasure = null; // a stale record: the cell no longer holds the treasure, so nothing is written over it
			return false;
		}
		const batch = this.newBatch();
		// The treasure's own cell first: when it cannot be written (an unloaded chunk) nothing at all is.
		if (this.writeModCell(batch, t.x, t.y, t.z, AIR, t) === 'refused') return false;
		for (const c of cells) {
			if (c === null || typeof c !== 'object') continue;
			this.writeModCell(batch, c.x, c.y, c.z, AIR, t);
		}
		this.dropUnloaded(batch);
		this.routeBatch(batch, t, 'bulk');
		this.player.treasure = null;
		this.onWorldMutated?.();
		this.onTreasure?.('lost');
		return true;
	}

	/** True when the treasure's chunk is loaded and the cell does not hold the treasure (1009). An unloaded chunk is not stale: the write is refused anyway. */
	private treasureCellIsStale(t: { x: number; y: number; z: number }): boolean {
		const r = this.world.resolve(t.x, t.y, t.z);
		if (!r) return false;
		const { cx, cz, lx, lz } = worldToChunk(r.x, r.z);
		const chunk = this.world.getChunk(cx, cz);
		return chunk !== undefined && chunk.get(lx, r.y, lz) !== TREASURE_ID;
	}

	/** The host calls this at the start of each mod tick: the 2048-cells-per-tick budget starts again. */
	beginModTick(): void {
		this.modWrites = 0;
	}

	/** A bulk-lane entry for a chunk that is not loaded would make the next mount generate it: a mod write never does (batchCell adds a border neighbour's index whether it exists or not). */
	private dropUnloaded(batch: { dirty: Set<number>; shadow: Map<number, Chunk> }): void {
		for (const i of batch.dirty) if (!this.world.getChunkByIndex(i)) batch.dirty.delete(i);
	}

	/**
	 * `lose` (loseTreasure only): the player's treasure cell. An old id of 1009 is refused everywhere EXCEPT that one cell, and the
	 * write is not counted against the per-tick budget (a blast is more than 2048 cells). Every other refusal stands.
	 */
	private writeModCell(batch: { dirty: Set<number>; shadow: Map<number, Chunk> }, x: number, y: number, z: number, id: number, lose?: { x: number; y: number; z: number }): 'written' | 'same' | 'refused' {
		if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || !Number.isInteger(id) || BLOCKS[id] === undefined) return 'refused';
		const r = this.world.resolve(x, y, z);
		if (!r) return 'refused';
		const { cx, cz, lx, lz } = worldToChunk(r.x, r.z);
		const chunk = this.world.getChunk(cx, cz);
		if (!chunk) return 'refused'; // never generate a chunk for a mod
		const oldId = chunk.get(lx, r.y, lz);
		const treasureCell = lose !== undefined && r.x === lose.x && r.y === lose.y && r.z === lose.z;
		if (id === TREASURE_ID || (oldId === TREASURE_ID && !treasureCell) || id === BEDROCK_ID || oldId === BEDROCK_ID) return 'refused';
		if (this.world.editGuard && !this.world.editGuard(r.x, r.y, r.z)) return 'refused';
		if (isSolid(id) && cellInBox(nearImageX(r.x, this.player.position[0], this.world.wraps), r.y, r.z, playerBox(this.player.position))) return 'refused';
		if (oldId === id) return 'same';
		if (lose === undefined) {
			if (this.modWrites >= MOD_WRITE_TICK_MAX) return 'refused';
			this.modWrites++;
		}
		const m = this.mining;
		if (m && m.target.x === r.x && m.target.y === r.y && m.target.z === r.z) this.mining = null;
		this.clearBlockEffects(r.x, r.y, r.z, oldId, false);
		this.world.withKind('mod', () => this.world.setBlock(r.x, r.y, r.z, id));
		// lights.add must precede the light update, which reads the colour back.
		if (id === LAMP_ID) this.lights?.add(r.x, r.y, r.z, MOD_LAMP_COLOR);
		this.batchCell(batch, r.x, r.y, r.z);
		return 'written';
	}

	/**
	 * Shift + right click: overwrite the aimed block with `newId`. Returns false
	 * (and touches nothing) when canReplace refuses. Fires onWorldMutated, not
	 * onBlockBroken: nothing was mined.
	 */
	replaceBlock(hit: VoxelHit, newId: BlockId, lampColor: string): boolean {
		if (!canReplace(this.world, hit, newId) || this.kingdomRefuses(hit.x, hit.y, hit.z, newId)) return false;
		const { x, y, z } = hit;
		const oldId = this.world.getBlock(x, y, z);
		const m = this.mining;
		if (m && m.target.x === x && m.target.y === y && m.target.z === z) this.mining = null;
		this.clearBlockEffects(x, y, z, oldId);
		this.world.withKind('replace', () => this.world.setBlock(x, y, z, newId));
		// lights.add must precede applyLightUpdate, which reads the colour back.
		if (newId === LAMP_ID) this.lights?.add(x, y, z, lampColor);
		this.markChunkDirtyAround(x, z);
		this.applyLightUpdate(x, y, z);
		this.onWorldMutated?.();
		if (oldId === TREASURE_ID) this.soloTreasureBack();
		if (newId === TREASURE_ID) this.soloTreasurePlaced(x, y, z);
		return true;
	}

	/** The aimed cell and its block (mod system spec §7.2 `aim`), or null: nothing aimed, or paused (the aim is the last live tick's). */
	aimedCell(): { x: number; y: number; z: number; id: number } | null {
		const hit = this.aim;
		if (!hit || this.paused) return null;
		return { x: hit.x, y: hit.y, z: hit.z, id: this.world.getBlock(hit.x, hit.y, hit.z) };
	}

	/**
	 * The R key (mod system spec §4): turn the aimed facing block one step (N→E→S→W→N, `empty` kept). Acts only on a block with a
	 * facing; an empty-only block, a plain block, air and nothing aimed return false and touch nothing (main.ts then plays no
	 * sound). Runs in the kind scope `rotate` and re-meshes through the edit lane around the cell (both chunks at a chunk edge).
	 * No relight: the variants of a row share their light. A mine in progress on this cell is dropped, as replaceBlock does.
	 * Fires onWorldMutated so the new facing is saved.
	 */
	rotateAimed(): boolean {
		const hit = this.aim;
		if (!hit || this.paused) return false; // while paused the aim is the last live tick's
		const { x, y, z } = hit;
		const oldId = this.world.getBlock(x, y, z);
		const newId = nextFacingId(oldId);
		if (newId === null || this.kingdomRefuses(x, y, z, newId)) return false;
		this.world.withKind('rotate', () => this.world.setBlock(x, y, z, newId));
		if (this.world.getBlock(x, y, z) !== newId) return false; // the world's edit guard refused the write
		const m = this.mining;
		if (m && m.target.x === x && m.target.y === y && m.target.z === z) this.mining = null;
		this.markChunkDirtyAround(x, z);
		this.onWorldMutated?.();
		return true;
	}

	/**
	 * Right click: build against the aimed face. Moved from main.ts unchanged (place.ts calls it):
	 * refused when the target cell is solid or inside the player; the lamp registers its colour
	 * before the relight reads it; the re-mesh is around the HIT column, as main.ts always did.
	 * Fires onWorldMutated (main.ts: autosave.markDirty, as the old handler did).
	 */
	placeBlock(hit: VoxelHit, id: BlockId, lampColor: string): boolean {
		const [tx, ty, tz] = placeCell(hit);
		if (this.kingdomRefuses(tx, ty, tz, id)) return false;
		if (!this.world.withKind('place', () => placeBlock(this.world, hit, id, { position: this.player.position, size: [0.6, 1.8, 0.6] }))) return false;
		const [dx, dy, dz] = FACE_OFFSET[hit.face];
		const x = this.world.canonX(hit.x + dx), y = hit.y + dy, z = hit.z + dz;
		if (id === LAMP_ID) this.lights?.add(x, y, z, lampColor);
		this.markChunkDirtyAround(hit.x, hit.z);
		this.applyLightUpdate(x, y, z);
		this.onWorldMutated?.();
		if (id === TREASURE_ID) this.soloTreasurePlaced(x, y, z);
		return true;
	}

	/** Solo only (mod system spec §7.3): a treasure was placed here. Direct hooks: they work with the pack off, when no host listens. */
	private soloTreasurePlaced(x: number, y: number, z: number): void {
		if (this.kingdomStore) return; // (every caller was let through by kingdomRefuses, so the player has been granted)
		this.player.treasure = { x: this.world.canonX(x), y, z };
		this.onTreasure?.('placed');
	}

	/** Solo only: the treasure left its cell (mined, or replaced by another block). */
	private soloTreasureBack(): void {
		if (this.kingdomStore || this.player.treasure === undefined) return;
		this.player.treasure = null;
		this.onTreasure?.('back');
	}

	/** Remote ops queued and not yet applied. */
	get remotePending(): number {
		return this.remoteQueue.length;
	}

	/**
	 * Spec §6: queue a server-sequenced batch. The overlay is updated now, for every op, loaded chunk or not (idempotent).
	 * The lamp registry too (gate-2 C3): an op with a colour registers or recolours its lamp, and an op on a registered
	 * lamp cell whose id is no longer a lamp unregisters it, at receive time, loaded or not. Chunk writes wait for
	 * drainRemote.
	 */
	enqueueRemote(ops: readonly Op[]): void {
		this.queueRemote(ops, true);
	}

	/**
	 * Kingdoms spec §6.3: restore cells the server denied, through the same drain path as enqueueRemote (lamp registry,
	 * primed TNT, relight, remesh, player lift) but WITHOUT the overlay write: a generated value is not the server's.
	 */
	restoreRemote(ops: readonly Op[]): void {
		this.queueRemote(ops, false);
	}

	private queueRemote(ops: readonly Op[], toOverlay: boolean): void {
		for (const op of ops) {
			const [x, y, z, id, fluid, color] = op;
			if (toOverlay) this.mp?.overlay.set(x, y, z, id, fluid, color);
			this.renderer.noteRemoteEdit?.(x, y, z, id); // far land on the globe, loaded chunk or not
			let recolor = false;
			if (this.lights) {
				const was = this.lights.getColor(x, y, z);
				const hex = intToColor(color);
				if (hex && id === LAMP_ID) {
					if (was === null) this.lights.add(x, y, z, hex);
					else if (was !== hex) this.lights.setColor(x, y, z, hex);
					recolor = was !== hex;
				} else if (was !== null && id !== LAMP_ID) {
					this.lights.remove(x, y, z);
				}
			}
			this.remoteQueue.push({ op, recolor });
		}
	}

	/**
	 * Spec §6 applyRemote: apply up to REMOTE_OPS_PER_FRAME queued ops through the batched path (batchCell per cell,
	 * routeBatch once). Per op: an op whose chunk is not loaded is skipped (the overlay already has it; never
	 * ensureChunk); an op whose id and fluid already match is a no-op unless its enqueue recoloured the lamp (re-gate: the
	 * check never compares colour, the registry was updated at enqueue); otherwise the cell's effects are cleared (a
	 * primed TNT and its fuse overlay; the lamp registry is enqueue's job), World.writeRemote (liquid wake, no local-write
	 * hook), then the relight. An op on the block being mined cancels the mine. Afterwards the player is lifted out of
	 * any solid a remote block put him in.
	 */
	drainRemote(): void {
		if (this.remoteQueue.length === 0) return;
		const n = Math.min(this.remoteQueue.length, GameLoop.REMOTE_OPS_PER_FRAME);
		const batch = this.newBatch();
		let anchor: { x: number; y: number; z: number } | null = null;
		for (let k = 0; k < n; k++) {
			const { op, recolor } = this.remoteQueue[k];
			const [x, y, z, id] = op;
			const r = applyRemoteOp(this.world, op);
			if (r.oldId === null) continue; // out of bounds or chunk not loaded
			if (!r.applied && !recolor) continue; // a colour-only op must still relight and cancel mining
			const m = this.mining;
			if (m && m.target.x === x && m.target.y === y && m.target.z === z) this.mining = null;
			if (r.oldId !== id && this.primedTnt.delete(tntKey(x, y, z))) this.overlay?.remove(x, y, z);
			this.batchCell(batch, x, y, z);
			anchor ??= { x, y, z };
		}
		this.remoteQueue.splice(0, n);
		if (anchor) this.routeBatch(batch, anchor);
		this.liftPlayerIfInside();
	}

	/**
	 * Spec §6 / T14 (re-gate C3): when the player's box overlaps a solid cell, search upward from floor(feetY) to
	 * height − 2 for the first feet height at which the whole box (every column the 0.6-wide box overlaps) overlaps no
	 * solid, with the same overlap test as this trigger. x and z are kept; vertical velocity is zeroed. In a 2-high
	 * tunnel filled at the feet this goes up through the ceiling: he ends up standing on top.
	 */
	private liftPlayerIfInside(): void {
		const p = this.player.position;
		if (!this.boxHitsSolid(p[0], p[1], p[2])) return;
		for (let y = Math.floor(p[1]); y <= this.world.height - 2; y++) {
			if (this.boxHitsSolid(p[0], y, p[2])) continue;
			this.player.position = [p[0], y, p[2]];
			this.player.vy = 0;
			return;
		}
	}

	/** Does the player's box with its feet at (x, y, z) overlap a solid cell? (cellInBox: touching faces do not.) */
	private boxHitsSolid(x: number, y: number, z: number): boolean {
		const box = playerBox([x, y, z]);
		for (let bx = Math.floor(box.min[0]); bx <= Math.floor(box.max[0]); bx++)
			for (let by = Math.floor(box.min[1]); by <= Math.floor(box.max[1]); by++)
				for (let bz = Math.floor(box.min[2]); bz <= Math.floor(box.max[2]); bz++)
					if (cellInBox(bx, by, bz, box) && this.world.resolve(bx, by, bz) !== null && isSolid(this.world.getBlock(bx, by, bz))) return true;
		return false;
	}

	start() {
		this.renderer.onTick((dt) => this.tick(dt));
	}

	private tick(dt: number) {
		const start = performance.now();
		const frameMs = this.lastFrameAt < 0 ? 0 : start - this.lastFrameAt;
		this.lastFrameAt = start;
		this.tickBody(dt);
		this.onFrame?.(dt, performance.now() - start, frameMs);
	}

	private tickBody(dt: number) {
		if (this.paused) {
			this.cam.sync(this.renderer.camera, RENDER_SPACE.offset());
			this.updateSpeed(dt);
			// Multiplayer (gate-2 + re-gate C3): an open inventory does not pause the shared world. Remote ops keep
			// landing and the simulation keeps running, unless the connection is lost or the play timer froze the game.
			if (this.mp && !this.mpDisconnected && !this.frozenByTimer) {
				this.drainRemote();
				this.simulate(dt);
				this.evict();
				this.overlay?.tick(dt);
				this.loadNearbyChunks();
				this.flushDirtyChunks();
			} else {
				this.loadNearbyChunks();
				this.flushDirtyChunks();
				this.evict();
			}
			this.highlight?.hide();
			return;
		}
		// Remote ops first (a no-op in solo, where nothing is ever queued): physics, the aim and mining then see them.
		this.drainRemote();
		// Use getLookDir() (full 3D, includes pitch) so that cursor-directed fly/swim
		// movement contributes a Y component. On-ground walking still only reads x/z
		// from this vector, so there's no horizontal-speed regression.
		const fwd = this.cam.getLookDir();
		const right = this.cam.getRight();
		const prevX = this.player.position[0];
		this.player.update(dt, this.world, this.keys, fwd, right);
		// Render space (spec §C1): a seam crossing becomes a lap, in the same tick as the wrap, before the camera sync and any mount.
		RENDER_SPACE.track(prevX, this.player.position[0]);
		const eye = this.player.eyePosition();
		this.cam.position.set(eye[0], eye[1], eye[2]);
		this.cam.sync(this.renderer.camera, RENDER_SPACE.offset());
		const medium = BLOCKS[this.peek(Math.floor(eye[0]), Math.floor(eye[1]), Math.floor(eye[2]))]?.liquid ?? 'none';
		this.renderer.setSubmerged(medium === 'none' ? null : medium);
		if (this.particles && this.embersOn) this.embers.tick(dt, this.peek, eye, (x, y, z) => this.particles?.spawnEmber(x, y, z));

		// One raycast per tick, shared by the highlight and mining. Must run after
		// the camera sync so it sees this frame's eye position. `fwd` is this
		// tick's look direction (yaw/pitch do not change inside a tick).
		this.aim = raycastVoxel(this.world, eye, [fwd.x, fwd.y, fwd.z], REACH);
		if (this.aim) {
			this.highlight?.show(this.aim.x, this.aim.y, this.aim.z, this.aim.face);
			const tunnel = this.tunnelPreview(this.aim);
			const ghost = this.shapeGhost(this.aim);
			if (tunnel) this.highlight?.setCells(tunnel, true);
			else if (ghost.length > 0) this.highlight?.setCells(ghost, true);
			else {
				const tier = this.equippedTier();
				// An aimed treasure is mined alone (kingdoms spec §3): the single-cell look.
				const multi = isMultiBlock(tier) && this.world.getBlock(this.aim.x, this.aim.y, this.aim.z) !== TREASURE_ID;
				// Glow exactly the cells the break will remove (same rule as removeBlocks), never the air in the area.
				this.highlight?.setCells(multi ? removableCells(this.world, areaCells(this.aim, this.aim.face, tier), this.mayEdit) : [], multi);
			}
			this.updateDenied(this.aim);
		} else this.highlight?.hide();

		this.updateMining(dt);
		this.onMiningProgress?.(this.miningProgress());
		this.onFlyStateChange?.(this.player.flying ? this.player.flySpeedTier : null);
		this.particles?.tick(dt);
		this.simulate(dt);
		this.evict();
		this.overlay?.tick(dt);
		this.updateSpeed(dt);
		this.loadNearbyChunks();
		this.flushDirtyChunks();
	}

	/** The ghost of the placing shape: the cells a right click on this aim would fill ([] when no shape is chosen or nothing would be filled). */
	private shapeGhost(hit: VoxelHit): Array<{ x: number; y: number; z: number }> {
		const probe = this.shapeProbe?.();
		if (!probe) return [];
		const { cells, anchor } = probe.tool.cells(hit, this.cam.yaw);
		return this.shapeFillable(cells, anchor, probe.id, probe.limit);
	}

	/**
	 * Kingdoms spec §6.4, the red target: the aimed cell is foreign, or the held block could not go in the cell a place
	 * would fill (foreign, or a treasure that `treasureRefusal` refuses). setDenied is called on a change only.
	 */
	private updateDenied(aim: VoxelHit): void {
		let denied = false;
		if (this.kingdomStore) {
			const id = this.player.hotbar[this.player.selected];
			if (!this.mayEdit(aim.x, aim.y, aim.z)) denied = true;
			else if (id !== undefined && id !== AIR) {
				const [tx, ty, tz] = placeCell(aim);
				denied = this.kingdomRefuses(tx, ty, tz, id);
			}
		}
		if (denied === this.deniedShown) return;
		this.deniedShown = denied;
		this.highlight?.setDenied(denied);
	}

	/**
	 * Toys spec §3.4: aimed at a primed Tunnel TNT, the cells its blast will remove (the origin first), in its stored
	 * direction; null for anything else. Nothing is primed by a preview (alreadyPrimed answers true for every cell).
	 */
	private tunnelPreview(hit: VoxelHit): Array<{ x: number; y: number; z: number }> | null {
		const e = this.primedTnt.get(tntKey(hit.x, hit.y, hit.z));
		if (!e?.dir) return null;
		return detonate(this.world, e.x, e.y, e.z, () => true, e.radius, { shape: 'tunnel', dir: e.dir, mayEdit: this.mayEdit }).destroyed;
	}

	/**
	 * Spec §3.E, after `simulate` (so no scheduler read of this tick lands on a dropped chunk): unmount
	 * meshes beyond UNMOUNT_RADIUS and clear every numeric set of the index (an entry left in
	 * mountedChunks would block the re-mesh on re-entry); drop UNMODIFIED data beyond DATA_RADIUS —
	 * modified chunks stay for the session (autosave.snapshot() is exactly world.modifiedChunks()).
	 * In multiplayer (world.modifiedPins false) modified chunks are dropped too.
	 */
	private evict() {
		const pcx = Math.floor(this.player.position[0] / 16), pcz = Math.floor(this.player.position[2] / 16);
		for (const i of this.mountedChunks) {
			if (chebyshev(i, pcx, pcz, this.world.wraps) > UNMOUNT_RADIUS) {
				const cx = Math.floor(i / WORLD_CHUNKS_Z), cz = i % WORLD_CHUNKS_Z;
				this.renderer.unmountChunk(cx, cz);
				this.mountedChunks.delete(i);
				this.streamSet.delete(i);
				this.shadowOnly.delete(i);
			}
		}
		// Queued work the player has left behind: an entry outside MESH_RADIUS is unwanted (same test as a worker
		// reply's wanted()). Mounting it would regenerate its whole 3×3, up to 17 chunks away, for nothing.
		for (const i of this.streamSet) if (chebyshev(i, pcx, pcz, this.world.wraps) > MESH_RADIUS) this.streamSet.delete(i);
		for (const i of this.shadowOnly) if (chebyshev(i, pcx, pcz, this.world.wraps) > MESH_RADIUS) this.shadowOnly.delete(i);
		for (const i of this.bulkLane) if (chebyshev(i, pcx, pcz, this.world.wraps) > MESH_RADIUS) this.bulkLane.delete(i);
		// Multiplayer (spec §6): `modified` does not pin; generation plus the overlay rebuild the chunk.
		for (const c of this.world.allChunks()) {
			if ((!c.modified || !this.world.modifiedPins) && Math.max(chunkDistX(c.cx, pcx, this.world.wraps), Math.abs(c.cz - pcz)) > DATA_RADIUS) {
				const i = chunkIndex(c.cx, c.cz);
				if (this.inFlightIndex.has(i)) continue; // its reply is still owed; onJobReply's wanted() discards it
				this.world.dropChunk(c.cx, c.cz);
			}
		}
		this.stats.mounted = this.mountedChunks.size;
		this.stats.data = this.world.chunkCount;
	}

	/** Horizontal speed (blocks/s) from the player's position delta this tick; feeds the `moving` flag. */
	private updateSpeed(dt: number) {
		const p = this.player.position;
		if (this.lastPlayerPos && dt > 0) {
			this.horizontalSpeed = Math.hypot(p[0] - this.lastPlayerPos[0], p[2] - this.lastPlayerPos[1]) / dt;
		} else {
			this.horizontalSpeed = 0;
		}
		this.lastPlayerPos = [p[0], p[2]];
	}

	private updateMining(dt: number) {
		if (!this.leftMouseDown) {
			this.mining = null;
			return;
		}

		const hit = this.aim;
		if (!hit) {
			this.mining = null;
			return;
		}

		// Cursor moved to a different voxel → cancel and possibly start a new mine.
		if (
			this.mining &&
			(this.mining.target.x !== hit.x ||
				this.mining.target.y !== hit.y ||
				this.mining.target.z !== hit.z)
		) {
			this.mining = null;
		}

		// Kingdoms spec §6.2.2: a foreign cell never starts a mine (no crack), and one in progress stops when a kingdom
		// arrives over it. One "nope" per click.
		if (!this.mayEdit(hit.x, hit.y, hit.z)) {
			if (this.mining || isRemovable(this.world, hit.x, hit.y, hit.z)) this.noteDenied();
			this.mining = null;
			return;
		}

		if (!this.mining) {
			const blockId = this.world.getBlock(hit.x, hit.y, hit.z);
			const def = BLOCKS[blockId];
			if (!def || !isSolid(blockId) || def.hardness <= 0) return;
			// Spec §5: only the aimed block's hardness counts. The held floor needs the button held since
			// the last area break AND the aim inside that break's held zone; anything else is armed.
			const tier = this.equippedTier();
			const held = !this.floorArmed && this.lastArea !== null && inHeldZone(this.lastArea, hit);
			this.mining = {
				target: { x: hit.x, y: hit.y, z: hit.z },
				elapsed: 0,
				duration: miningDuration(def.hardness, tier, isMultiBlock(tier) ? (held ? 'held' : 'armed') : 'none'),
				blockId,
			};
			return;
		}

		this.mining.elapsed += dt;
		if (this.mining.elapsed >= this.mining.duration) {
			const { target, blockId } = this.mining;
			this.mining = null;
			const tier = this.equippedTier();
			// Kingdoms spec §3: an aimed treasure is mined alone, whatever the tier (the owner gets it back, +1).
			if (isMultiBlock(tier) && blockId !== TREASURE_ID) {
				// Area break (spec §5, §7): the whole shape goes to removeBlocks, which skips air, liquids,
				// hardness-0 and out-of-bounds cells; the aimed block is the anchor (edit lane).
				const { removed } = this.removeBlocks(areaCells(target, hit.face, tier), target, 'mine');
				this.lastArea = { ...areaBounds(target, hit.face, tier), face: hit.face };
				this.floorArmed = false;
				if (removed.length > 0) this.onBlocksRemoved?.(removed);
				return;
			}
			this.clearBlockEffects(target.x, target.y, target.z, blockId);
			this.world.withKind('mine', () => this.world.setBlock(target.x, target.y, target.z, AIR));
			this.markChunkDirtyAround(target.x, target.z);
			this.applyLightUpdate(target.x, target.y, target.z);
			if (blockId === TREASURE_ID) this.soloTreasureBack();
			this.onBlockBroken?.({ x: target.x, y: target.y, z: target.z, blockId });
		}
	}

	/**
	 * The simulation-only slice of a tick, split out so autosave wiring can be tested
	 * without a WebGL renderer. Fires onWorldMutated when the sim changed a block:
	 * TNT and liquids mutate chunks without going through the place/break paths, so
	 * without this their edits are never marked dirty and are lost on tab close.
	 */
	simulate(dt: number): void {
		const liquidsChanged = this.scheduler.tick(dt);
		const tntChanged = this.updatePrimedTnt(dt);
		if (liquidsChanged || tntChanged) this.onWorldMutated?.();
		this.modHost?.step(dt); // mod system spec §7.4: the mods tick after liquids and TNT (never while paused in solo; null with no pack)
	}

	private updatePrimedTnt(dt: number): boolean {
		if (this.primedTnt.size === 0) return false;
		const expired: PrimedEntry[] = [];
		for (const entry of this.primedTnt.values()) {
			entry.fuse -= dt;
			if (entry.fuse <= 0) expired.push(entry);
		}
		for (const entry of expired) {
			const k = tntKey(entry.x, entry.y, entry.z);
			this.primedTnt.delete(k);
			this.overlay?.remove(entry.x, entry.y, entry.z);
			this.detonateAt(entry);
		}
		return expired.length > 0;
	}

	/**
	 * Radius, shape and a Tunnel's dir come from the entry (fixed at priming: the shape through its blockId), never from
	 * what sits at the origin now. Toys spec §4: removal first (counted, minus the origin), then the free builds.
	 */
	private detonateAt(entry: PrimedEntry): void {
		const { x: ox, y: oy, z: oz } = entry;
		const origin = { x: ox, y: oy, z: oz };
		const shape = BLOCKS[entry.blockId]?.tnt?.shape ?? 'sphere';
		// Kingdoms spec §6.2.4: the blast filters foreign cells itself, so Lake TNT's water and the dome see the real crater.
		const result = detonate(this.world, ox, oy, oz, (x, y, z) => this.primedTnt.has(tntKey(x, y, z)), entry.radius,
			{ shape, dir: entry.dir, player: playerBox(this.player.position), mayEdit: this.mayEdit });
		// Crafting spec §7: one batch anchored at the origin (edit lane); the rest of the blast goes to the bulk lane.
		const { removed } = this.removeBlocks(result.destroyed, origin);
		// The detonating TNT's own cell is not a mined block (spec §2: a lone TNT adds 0 TNT).
		const mined = removed.filter((r) => r.x !== ox || r.y !== oy || r.z !== oz);
		if (mined.length > 0) this.onBlocksRemoved?.(mined);
		// Toys spec §2: built blocks (dome glass, lake water) are free, never counted.
		if (result.build) this.placeBlocks(result.build.cells, result.build.blockId, origin);
		if (result.water) this.placeBlocks(result.water, WATER, origin);
		for (const { x, y, z, radius, blockId, dir } of result.primed) {
			// Chain fuse is 0.1 s for every tier; the chained TNT keeps ITS OWN radius (and a Tunnel its chained dir).
			const chained: PrimedEntry = { x, y, z, fuse: TNT_CHAIN_FUSE, radius, blockId };
			if (dir) chained.dir = dir;
			this.primedTnt.set(tntKey(x, y, z), chained);
			this.overlay?.add(x, y, z);
		}
		if (result.effect === 'firework') this.particles?.spawnFirework(ox + 0.5, oy + 0.5, oz + 0.5, true);
		else this.particles?.spawnBreak(ox, oy, oz, entry.blockId);
		this.onDetonate?.(ox, oy, oz, result.effect ?? null, entry.blockId);
	}

	/** Enqueues the MESH_RADIUS ring into the stream set (spec §3.B) and updates the `moving` flag. */
	private loadNearbyChunks() {
		const pcx = Math.floor(this.player.position[0] / 16);
		const pcz = Math.floor(this.player.position[2] / 16);
		const pc = this.world.chunkIndexOf(pcx, pcz);
		this.moving = pc !== this.lastPlayerChunk || this.horizontalSpeed > 0.5;
		this.lastPlayerChunk = pc;
		// Planet worlds (gate-2 engine N4): high above the world the far land covers the ground, so nothing new is
		// streamed or meshed under it; mounted chunks stay until evict() drops them. Not while he is coming down
		// (re-gate kid N1): a dive from orbit starts refilling the ring at once, ~2 s earlier than waiting for 450.
		if (this.world.wraps && this.player.eyePosition()[1] > STREAM_PAUSE_EYE_Y && this.player.vy >= 0) return;
		for (let dx = -MESH_RADIUS; dx <= MESH_RADIUS; dx++) {
			for (let dz = -MESH_RADIUS; dz <= MESH_RADIUS; dz++) {
				const i = this.world.chunkIndexOf(pcx + dx, pcz + dz);
				if (i < 0 || this.mountedChunks.has(i) || this.inFlightIndex.has(i)) continue;
				this.streamSet.add(i);
			}
		}
	}

	private onChunkArrived(c: Chunk): void {
		markChunkArrived(this.world, c);
	}

	/** `ensureShadowNeighbourhood` plus the arrival re-dirty for every neighbour it created. */
	/**
	 * Generate the chunk at `i` and its 3×3 one chunk at a time until this frame's budget is spent (always
	 * at least one, so a cold start still progresses). Returns true when all nine exist and the mount may
	 * proceed; false leaves the index queued for the next frame. Measured: the first streaming mount of a
	 * new world generated all nine in one ~85 ms task.
	 */
	private generatePaced(i: number): boolean {
		const cx = Math.floor(i / WORLD_CHUNKS_Z), cz = i % WORLD_CHUNKS_Z;
		// Worker path: the 3×3. Sync fallback: mountSync also re-shadows the 4 axis neighbours, and each of
		// those needs ITS 3×3 — pace that cross too, or it lands in one frame (12 chunks, measured).
		const reach = this.jobs ? [[0, 0]] : [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
		let made = 0;
		for (const [ox, oz] of reach) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
			const x = cx + ox + dx, z = cz + oz + dz;
			if (!this.world.chunkInWorld(x, z) || this.world.getChunk(x, z)) continue;
			// Start a chunk only with a chunk's worth of time left (one took 27 ms from 1.8 ms before the deadline).
			if (made > 0 && performance.now() > this.frameDeadline - CHUNK_GEN_RESERVE_MS) return false;
			this.onChunkArrived(this.world.ensureChunk(x, z));
			made++;
		}
		return !(made > 0 && performance.now() > this.frameDeadline - CHUNK_GEN_RESERVE_MS);
	}

	private ensureNeighbourhood(c: Chunk): void {
		const before: (Chunk | undefined)[] = [];
		for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) before.push(this.world.getChunk(c.cx + dx, c.cz + dz));
		ensureShadowNeighbourhood(this.world, c);
		let i = 0;
		for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++, i++) {
			if (before[i]) continue;
			const n = this.world.getChunk(c.cx + dx, c.cz + dz);
			if (n) this.onChunkArrived(n);
		}
	}

	/**
	 * Recomputes a dirty chunk's shadows (ensuring its 3×3 first). Returns false when the chunk was
	 * dirtied only by shadow invalidation, is already mounted and its sunlit did not change: no
	 * re-mesh is needed, so it also leaves the stream lane (spec §3.E sunlitHash compare).
	 */
	private reshadow(c: Chunk): boolean {
		const i = chunkIndex(c.cx, c.cz);
		const before = c.sunlitHash;
		this.ensureNeighbourhood(c);
		computeChunkShadows(this.world, c);
		if (this.shadowOnly.has(i) && before === c.sunlitHash && this.mountedChunks.has(i)) {
			this.shadowOnly.delete(i);
			this.streamSet.delete(i);
			return false;
		}
		return true;
	}

	/** Shared prologue of both mount paths: ensure the chunk (arrival re-dirty), liquid scan, ensure the 3×3. */
	private prepareChunk(i: number): Chunk {
		// Indices only ever come from World.chunkIndexOf, so (cx, cz) is in the world.
		const cx = Math.floor(i / WORLD_CHUNKS_Z),
			cz = i % WORLD_CHUNKS_Z;
		const existed = !!this.world.getChunk(cx, cz);
		const c = this.world.ensureChunk(cx, cz);
		if (!existed) this.onChunkArrived(c);
		// §3.C.1 precondition: the full 3×3 exists (generated + lit) before a chunk is shadowed;
		// any neighbour created here is an arrival and re-dirties ITS 3×3 (live for edits / re-entry).
		this.ensureNeighbourhood(c);
		// Seed liquid once per chunk object, after the 3×3 exists (border cells read their neighbours; reading
		// before would generate them without arrival bookkeeping). Only cells that can act are added (seedArrival).
		if (c.hasLiquid && !this.liquidSeeded.has(c)) {
			this.liquidSeeded.add(c);
			if (c.liquidFrontier.size === 0) this.scheduler.seedArrival(c);
		}
		return c;
	}

	/**
	 * Streaming mount through the worker (spec §3.D). Returns false when the worker is full: the
	 * chunk stays in the stream set and planFrame stops generating halos this frame.
	 */
	private mountStream(i: number): boolean {
		const c = this.prepareChunk(i);
		// A shadowOnly re-dirty of a mounted chunk: the sync compare decides whether a re-mesh is due
		// (≈ 0.7 ms); only a changed sunlit goes to the worker.
		if (this.shadowOnly.has(i) && c.shadowsDirty && !this.reshadow(c)) return true;
		// Shadow the axis neighbours first: the worker computes only the CENTRE's sunlit and samples
		// the neighbours' at border corners — all-zero neighbour sunlit gives every edge a dark seam.
		for (const n of axisNeighbours(this.world, c)) if (n && n.shadowsDirty) computeChunkShadows(this.world, n);
		if (this.jobs!.post(this.world, c)) {
			this.inFlightIndex.add(i);
			this.streamSet.delete(i);
			this.shadowOnly.delete(i);
			return true;
		}
		this.refusedIndex = i;
		return false;
	}

	/** Ensures, shadows and meshes one chunk on the main thread (edits; every chunk when there is no worker). */
	private mountSync(i: number): void {
		const c = this.prepareChunk(i);
		if (c.shadowsDirty && !this.reshadow(c)) return; // shadows unchanged: no re-mesh
		this.shadowOnly.delete(i);
		// Neighbors may have received shadow changes from edits near chunk boundaries; recompute if
		// dirty. A shadowOnly neighbour whose hash is unchanged leaves the stream lane here.
		for (const n of Object.values(this.world.neighbors(c))) {
			if (n && n.shadowsDirty) this.reshadow(n);
		}
		const result = meshChunk(c, this.world.neighbors(c), this.uvFor);
		this.renderer.mountChunkMesh(c, result);
		this.mountedChunks.add(i);
	}

	/**
	 * Crafting spec §7: a bulk chunk is posted to the worker — false when the worker is full: it waits for the next frame and
	 * never falls back to a synchronous mesh — or, without a worker, meshed here (planFrame caps that at one per frame).
	 * It re-meshes whatever its sunlit does, so it drops any shadowOnly flag first (the sunlitHash skip is for shadow-only
	 * work; a dark blast leaves the hash unchanged).
	 */
	private mountBulk(i: number): boolean {
		this.shadowOnly.delete(i);
		if (!this.jobs) {
			this.mountSync(i);
			this.bulkLane.delete(i);
			return true;
		}
		if (this.mountStream(i)) return true;
		this.refusedIndex = -1; // mountStream's marker is for the stream lane's bookkeeping
		return false;
	}

	/** Spec §3.B: edit lane first (budget-exempt, suppresses streaming), then the bulk lane (crafting spec §7), then nearest-first streaming under the adaptive budget. */
	private flushDirtyChunks() {
		if (this.editLane.size > 0 || this.bulkLane.size > 0 || this.streamSet.size > 0) {
			const pcx = Math.floor(this.player.position[0] / 16);
			const pcz = Math.floor(this.player.position[2] / 16);
			// A posted-but-unreplied chunk would be nearest again next frame and get posted twice.
			let stream = this.streamSet;
			if (this.inFlightIndex.size > 0) {
				stream = new Set<number>();
				for (const i of this.streamSet) if (!this.inFlightIndex.has(i)) stream.add(i);
			}
			// Bulk chunks stay in the lane while their job is in flight; skip them, as the stream set does.
			const bulk = new Set<number>();
			for (const i of this.bulkLane) if (!this.inFlightIndex.has(i)) bulk.add(i);
			this.refusedIndex = -1;
			this.frameDeadline = performance.now() + budgetFor(this.moving, this.initialLoad);
			let editWorkMs = 0;
			const r = planFrame(
				{
					editLane: this.editLane,
					bulk,
					bulkMax: this.jobs ? Infinity : 1,
					stream,
					playerCx: pcx,
					playerCz: pcz,
					moving: this.moving,
					initialLoad: this.initialLoad,
					wraps: this.world.wraps,
				},
				() => performance.now(),
				(i, lane) => {
					if (lane === 'bulk') return this.mountBulk(i);
					// Streaming only: generate the missing 3×3 a few chunks per frame (edits stay immediate).
					if (lane === 'stream' && !this.generatePaced(i)) {
						this.refusedIndex = i;
						return false;
					}
					if (this.jobs && lane === 'stream') return this.mountStream(i);
					if (lane === 'stream') return this.mountSync(i);
					const w0 = performance.now();
					const ok = this.mountSync(i);
					editWorkMs += performance.now() - w0;
					return ok;
				},
			);
			for (const i of r.edits) {
				this.editLane.delete(i);
				this.streamSet.delete(i);
				// Meshed just now; an in-flight bulk job for it stays owed (its reply is stale and re-queues it).
				if (!this.inFlightIndex.has(i)) this.bulkLane.delete(i);
			}
			for (const i of r.mounts) if (i !== this.refusedIndex) this.streamSet.delete(i);
			if (r.edits.length > 0) {
				this.stats.lastEditMs = performance.now() - this.editStartedAt;
				this.stats.lastEditWorkMs = editWorkMs;
				this.editStartedAt = 0;
			}
		}
		if (this.initialLoad && this.streamSet.size === 0 && this.inFlightIndex.size === 0) this.initialLoad = false;
		this.stats.streamQueue = this.streamSet.size;
		this.stats.workerInFlight = this.jobs ? this.jobs.inFlight() : 0;
		this.stats.editQueue = this.editLane.size;
		this.stats.bulkQueue = this.bulkLane.size;
		this.stats.mounted = this.mountedChunks.size;
	}
}

export type { Keys };
