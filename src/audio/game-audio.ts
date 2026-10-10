import { BLOCKS, WATER, type BlockId } from '../data/blocks.data';
import { worldToChunk, wrapDeltaX } from '../engine/world/coords';
import { SEA_LEVEL } from '../engine/world/generation';
import { SEA_LEVEL_V2 } from '../engine/world/generation.v2';
import type { World } from '../engine/world/world';
import type { Player } from '../game/player';
import { blockSound } from './block-sounds';
import { waterLevels, windLevels, type Sampler } from './ambience';
import { audioContext, loadSounds, setDuck, soundsReady, startLoop, playSound, type LoopHandle } from './engine';
import { music } from './music';
import { distanceGain, hitsDue, makeBoomGate, makeSplashDetector, makeThrottle, PICKUP_EVERY_MS } from './rules';
import { hitSound, placeSound, SOUND_VOLUME, type SoundName } from './sounds.data';
import type { SoundDef } from '../mods/types';
import { playSynth } from './synth';

type MiningNow = { x: number; y: number; z: number; blockId: BlockId; elapsedMs: number; durationMs: number } | null;

const SCAN_EVERY_MS = 250;
const REMOTE_EVERY_MS = 150;
/** Edits that arrive while joining are the world catching up, not a friend at work (kid-lens (c)). */
const REMOTE_QUIET_MS = 3000;

/**
 * Everything the game sounds like (sound spec): one per world, fed by main.ts from the loop's
 * hooks and the per-frame callback. The local player's own sounds are not positioned; everyone
 * else's fade with distance.
 */
export class GameAudio {
	private readonly sea: number;
	private readonly sampler: Sampler;
	private loops: Record<'lake' | 'stream' | 'waterfall' | 'light' | 'strong', LoopHandle> | null = null;
	private lastScan = -Infinity;
	private mineKey = '';
	private hitsPlayed = 0;
	private readonly pickupGate = makeThrottle(PICKUP_EVERY_MS);
	private readonly boomGate = makeBoomGate();
	private readonly splash = makeSplashDetector();
	private readonly remoteGate = makeThrottle(REMOTE_EVERY_MS);
	private remotePending: { sound: SoundName; d: number } | null = null;
	private lastVy = 0;
	/** The packs' synthesized sounds by name (siege spec B §4); `at` and `local` look here first, then at the files. */
	private readonly synths = new Map<string, SoundDef>();
	private readonly startedAt = performance.now();
	private silenced = false;
	/** The last scan's targets, for the dev oracle (sound-smoke). */
	private last = { lake: 0, stream: 0, waterfall: 0, light: 0, strong: 0 };

	constructor(private readonly world: World, private readonly player: Player) {
		this.sea = world.genVersion === 1 ? SEA_LEVEL : SEA_LEVEL_V2;
		this.sampler = {
			water: (x, y, z) => {
				if (y < 0 || y >= world.height) return 'none';
				const { cx, cz, lx, lz } = worldToChunk(x, z);
				const c = world.getChunk(cx, cz);
				if (!c || c.get(lx, y, lz) !== WATER) return 'none';
				return c.isFlow(lx, y, lz) ? 'flow' : 'source';
			},
			open: (x, y, z) => {
				if (y >= world.height) return true;
				if (y < 0) return false;
				const { cx, cz, lx, lz } = worldToChunk(x, z);
				const c = world.getChunk(cx, cz);
				if (!c) return false;
				const id = c.get(lx, y, lz);
				return id !== WATER && !BLOCKS[id]?.solid;
			},
			air: (x, y, z) => {
				if (y >= world.height) return true;
				if (y < 0) return false;
				const { cx, cz, lx, lz } = worldToChunk(x, z);
				const c = world.getChunk(cx, cz);
				return !!c && c.get(lx, y, lz) === 0;
			},
		};
	}

	/** Entering the world: decode the files; the music is already going since the menu's first click. */
	begin(): void {
		void loadSounds();
		music.start();
	}

	/** Pause menu, inventory: the world keeps sounding at half volume (spec §3). */
	setPaused(paused: boolean): void {
		setDuck(paused ? 0.5 : 1);
	}

	/** Quit or the play-time lock: everything fades out, and stays out. */
	silence(): void {
		this.silenced = true;
		music.stop();
		if (this.loops) for (const l of Object.values(this.loops)) l.stop();
		this.loops = null;
	}

	private material(id: BlockId) {
		const def = BLOCKS[id];
		return def ? blockSound(def) : 'stone';
	}

	/** From the ear to (x, y, z) plus `centre` on each axis: 0.5 for a block's corner coordinates, 0 for an entity's centre. */
	private dist(x: number, y: number, z: number, centre = 0.5): number {
		const [ex, ey, ez] = this.player.eyePosition();
		const dx = x + centre - ex;
		// Planet §A3: a sound just across the seam is near, not 511 blocks away.
		return Math.hypot(this.world.wraps ? wrapDeltaX(dx) : dx, y + centre - ey, z + centre - ez);
	}

	// --- The local player ---------------------------------------------------------------------

	/** Every frame, with the loop's mining info and whether the world is paused. */
	frame(now: number, mi: MiningNow, paused: boolean): void {
		if (this.silenced) return;
		if (!paused) {
			this.mining(mi);
			this.water(now);
		}
		this.flushRemote(now);
		if (now - this.lastScan >= SCAN_EVERY_MS) {
			this.lastScan = now;
			this.ambience();
		}
	}

	private mining(mi: MiningNow): void {
		if (!mi) {
			this.mineKey = '';
			return;
		}
		const key = `${mi.x},${mi.y},${mi.z},${mi.durationMs}`;
		if (key !== this.mineKey) {
			this.mineKey = key;
			this.hitsPlayed = 0;
		}
		const due = hitsDue(mi.elapsedMs, mi.durationMs);
		if (due > this.hitsPlayed) {
			this.hitsPlayed = due;
			playSound(hitSound(this.material(mi.blockId)));
		}
	}

	/**
	 * Blocks went into the inventory (a break, an area break, a blast). A break itself makes no sound
	 * (Julien, 2026-09-26: the break sound was annoying); the hits stop and the pickup pops.
	 */
	pickup(): void {
		if (this.silenced) return;
		if (this.pickupGate(performance.now())) playSound('pickup');
	}

	placed(id: BlockId): void {
		if (this.silenced) return;
		playSound(placeSound(this.material(id)));
	}

	/** Any TNT blast, ours or a friend's (fireworks have no boom). */
	boom(x: number, y: number, z: number): void {
		if (this.silenced) return;
		const g = distanceGain(this.dist(x, y, z), 64);
		if (g > 0 && this.boomGate(performance.now())) playSound('tnt', g);
	}

	/**
	 * A blast that no other boom can silence: the treasure falling (siege spec B §4, `fx.blast`). Same sound and falloff as
	 * `boom`, but it skips the boom gate, so a mine cascade that filled the gate cannot swallow it, and it does not use a
	 * gate slot. (x, y, z) is the blast's centre, not a block corner. Range 64 like `boom`.
	 */
	boomNow(x: number, y: number, z: number): void {
		if (this.silenced) return;
		const g = distanceGain(this.dist(x, y, z, 0), 64);
		if (g > 0) playSound('tnt', g);
	}

	// --- Mod sounds -----------------------------------------------------------------------------

	/** Makes a pack's sounds playable by name through `at` and `local` (a later row of the same name replaces the earlier). */
	registerSynths(defs: readonly SoundDef[]): void {
		for (const d of defs) this.synths.set(d.name, d);
	}

	/** Forgets every registered pack sound (pack off, world exit). */
	clearSynths(): void {
		this.synths.clear();
	}

	private playNamed(name: string, gain: number): void {
		const def = this.synths.get(name);
		if (def) playSynth(def, { gain });
		else if (Object.hasOwn(SOUND_VOLUME, name)) playSound(name as SoundName, gain);
	}

	/**
	 * A sound at an ENTITY position (x, y, z are its centre: no +0.5 block-centre offset), quieter with distance: it fades to
	 * nothing at `range` blocks (default 32), the short way round the seam on a planet. `name` is a registered pack sound or an
	 * engine file sound such as `tnt`; anything else is silent. `gain` multiplies the result.
	 */
	at(name: string, x: number, y: number, z: number, range = 32, gain = 1): void {
		if (this.silenced) return;
		const g = distanceGain(this.dist(x, y, z, 0), range) * gain;
		if (g > 0) this.playNamed(name, g);
	}

	/** A sound with no position (a UI-like cue from a pack), at `gain`. */
	local(name: string, gain = 1): void {
		if (this.silenced) return;
		this.playNamed(name, gain);
	}

	private water(now: number): void {
		const [px, py, pz] = this.player.position;
		const feetInWater = this.sampler.water(Math.floor(px), Math.floor(py), Math.floor(pz)) !== 'none';
		if (this.splash(now, feetInWater, this.lastVy)) playSound('splash');
		this.lastVy = this.player.vy;
	}

	// --- Other players --------------------------------------------------------------------------

	/**
	 * A friend's hand edit (main.ts checks isHandEdit, so blasts and water flow never get here): a
	 * place sounds, once per message at the nearest cell, at most one every 150 ms (kid-lens #1).
	 */
	remoteEdit(ops: readonly (readonly number[])[]): void {
		if (this.silenced) return;
		const solid = (id: number) => id > 0 && (BLOCKS[id]?.liquid ?? 'none') === 'none';
		for (const [x, y, z, id] of ops) {
			let sound: SoundName;
			// A friend's break is silent, like ours; only their places sound.
			if (solid(id)) sound = placeSound(this.material(id));
			else continue;
			const d = this.dist(x, y, z);
			if (!this.remotePending || d < this.remotePending.d) this.remotePending = { sound, d };
		}
	}

	/** A friend's pickaxe hit, at the puff rate. */
	remoteHit(blockId: BlockId, x: number, y: number, z: number): void {
		if (this.silenced) return;
		playSound(hitSound(this.material(blockId)), distanceGain(this.dist(x, y, z)));
	}

	private flushRemote(now: number): void {
		const p = this.remotePending;
		if (!p) return;
		if (now - this.startedAt < REMOTE_QUIET_MS) {
			this.remotePending = null;
			return;
		}
		if (!this.remoteGate(now)) return; // keep the nearest until the gate opens
		this.remotePending = null;
		playSound(p.sound, distanceGain(p.d));
	}

	// --- Nature ---------------------------------------------------------------------------------

	private ambience(): void {
		if (!this.loops) {
			if (!soundsReady()) return;
			const make = (n: SoundName) => startLoop(n);
			const l = { lake: make('amb_lake'), stream: make('amb_stream'), waterfall: make('amb_waterfall'), light: make('amb_wind_light'), strong: make('amb_wind_strong') };
			if (Object.values(l).some((h) => !h)) return;
			this.loops = l as NonNullable<GameAudio['loops']>;
		}
		const [ex, ey, ez] = this.player.eyePosition();
		const under = this.player.swimming;
		const w = waterLevels(this.sampler, ex, ey, ez);
		const k = under ? 0.3 : 1;
		this.loops.lake.setLevel(w.lake * k, 0.4);
		this.loops.stream.setLevel(w.stream * k, 0.4);
		this.loops.waterfall.setLevel(w.waterfall * k, 0.4);
		const wind = under ? { light: 0, strong: 0 } : windLevels(ey, this.sea, this.world.height, this.underSky(ex, ey, ez));
		this.loops.light.setLevel(wind.light, 1);
		this.loops.strong.setLevel(wind.strong, 1);
		this.last = { lake: w.lake * k, stream: w.stream * k, waterfall: w.waterfall * k, light: wind.light, strong: wind.strong };
	}

	/** Dev oracle: is sound running, are the files decoded, what the scan asked for. */
	debug(): { state: string; ready: boolean; loops: boolean; levels: GameAudio['last'] } {
		return { state: audioContext()?.state ?? 'none', ready: soundsReady(), loops: this.loops !== null, levels: { ...this.last } };
	}

	private underSky(ex: number, ey: number, ez: number): boolean {
		const x = Math.floor(ex), y = Math.floor(ey), z = Math.floor(ez);
		if (y >= this.world.height) return true;
		const { cx, cz, lx, lz } = worldToChunk(x, z);
		const c = this.world.getChunk(cx, cz);
		return !!c && y >= 0 && c.getSky(lx, y, lz) === 15;
	}
}
