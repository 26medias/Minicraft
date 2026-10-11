/**
 * What the Mod API v2 verbs draw and play in the browser (spec B §4), as the ports `HostDeps` takes: mobs (the `MobRenderer`),
 * effects (`ParticleSystem`), crack groups (`CrackOverlay`) and sounds (`GameAudio`). main.ts supplies the real engine objects; the
 * tests supply spies. The host never sees an engine class, and nothing here is built until a pack that needs it is on:
 *
 *   const drawing = createModDrawing({ packs, makeMobs, warm, particles, cracks, audio: () => gameAudio });
 *   drawing.prepare(enabledNames);     // after load and in the Mods panel's switch handler, BEFORE the pack starts
 *   deps.mobs = drawing.ports.mobs;    // closures: they read the renderer and the audio at call time
 *   loop.onFrame: drawing.update(dtMs, loop.paused, renderX)
 *
 * The lazy build (spec B §4): the mob renderer is made by `prepare` when an enabled pack declares `mobModels`, never on the first
 * `mobs.spawn` (that would put the first-draw hitch into the first zombie), and not at all while no such pack is on. `warm` runs
 * once, at that first build.
 *
 * Names are shared by all packs: models and sounds are registered as `<pack>:<name>`, so two packs can both have a `pop`. The pack
 * sees only its own names; the prefix is added here and nowhere else.
 */
import type * as THREE from 'three';
import type { ApiPort } from './api';
import type { Cell, MobModelDef, PackDef, SoundDef, Vec3 } from './types';

/** The part of `MobRenderer` this module uses. */
export interface MobDraw {
	registerModel(def: MobModelDef): void;
	/** `tint`: the `#rrggbb` hint of the mod (multiplayer: the owner's colour); the renderer decides how to use it. */
	spawn(model: string, x: number, y: number, z: number, yaw: number, tint?: string): number;
	move(id: number, x: number, y: number, z: number, yaw: number): void;
	hurt(id: number): void;
	remove(id: number, how: 'puff' | 'silent'): void;
	update(dtMs: number, paused: boolean, renderX: (x: number) => number): void;
	warm(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void;
	dispose(): void;
}
/** The part of `ParticleSystem` this module uses. */
export interface FxDraw {
	spawnPuff(x: number, y: number, z: number, color?: number, n?: number): void;
	spawnBlast(x: number, y: number, z: number, radius?: number): void;
	spawnShot(p: { size: number; color: number; glow: boolean; arc: number; speed: number; from: Vec3; to: Vec3 }): void;
}
/** The part of `CrackOverlay` this module uses. */
export interface CrackDraw {
	setGroup(key: string, cells: ReadonlyArray<Cell>, stage: number): void;
	clearGroup(key: string): void;
	clearPrefix(prefix: string): void;
}
/** The part of `GameAudio` this module uses. */
export interface SoundDraw {
	at(name: string, x: number, y: number, z: number, range?: number, gain?: number): void;
	local(name: string, gain?: number): void;
	boomNow(x: number, y: number, z: number): void;
	registerSynths(defs: readonly SoundDef[]): void;
	clearSynths(): void;
}

/** A positional pack sound fades to nothing at this many blocks (spec B §4). */
export const SOUND_RANGE = 32;
/** The one engine sound a pack may play without a row of its own; it keeps its name. */
const ENGINE_SOUND = 'tnt';

/** How the engine names a pack's model or sound: `<pack>:<name>`. */
export const packedName = (pack: string, name: string): string => `${pack}:${name}`;

export const packedModels = (pack: PackDef): MobModelDef[] => pack.mobModels.map((m) => ({ ...m, name: packedName(pack.name, m.name) }));
export const packedSounds = (pack: PackDef): SoundDef[] => pack.sounds.map((s) => ({ ...s, name: packedName(pack.name, s.name) }));

export type DrawingEnv = {
	/** Every compiled pack (the shots read the pack's projectile rows). */
	packs: readonly PackDef[];
	/** Builds the real mob renderer. Called at most once, by `prepare`. */
	makeMobs(): MobDraw;
	/** Runs once, right after the first build (the first-draw warm-up of the renderer and the effects). */
	warm(mobs: MobDraw): void;
	particles: FxDraw;
	cracks: CrackDraw;
	/** Read at call time: the audio is built after the host. */
	audio(): SoundDraw | null;
};

export function createModDrawing(env: DrawingEnv) {
	let mobs: MobDraw | null = null;
	/** Who owns each live mob id, so a pack stopping takes down its own mobs and no other pack's. */
	const owner = new Map<number, string>();
	const packNamed = (name: string): PackDef | undefined => env.packs.find((p) => p.name === name);

	const ports: { mobs: NonNullable<ApiPort['mobs']>; fx: NonNullable<ApiPort['fx']>; sound: NonNullable<ApiPort['sound']> } = {
		mobs: {
			spawn: (pack, model, x, y, z, yaw, tint) => {
				if (mobs === null) return -1;
				const id = tint === undefined ? mobs.spawn(packedName(pack, model), x, y, z, yaw) : mobs.spawn(packedName(pack, model), x, y, z, yaw, tint);
				if (id >= 0) owner.set(id, pack);
				return id;
			},
			move: (id, x, y, z, yaw) => mobs?.move(id, x, y, z, yaw),
			hurt: (id) => mobs?.hurt(id),
			remove: (id, how) => {
				owner.delete(id);
				mobs?.remove(id, how);
			},
			clear: (pack) => {
				for (const [id, who] of [...owner]) {
					if (who !== pack) continue;
					owner.delete(id);
					mobs?.remove(id, 'silent');
				}
			},
		},
		fx: {
			shot: (pack, from, to, o) => {
				const look = packNamed(pack)?.projectiles.find((p) => p.name === o.look);
				if (look === undefined) return;
				env.particles.spawnShot({ size: look.size, color: look.color, glow: look.glow === true, arc: o.arc ?? 0, speed: o.speed, from, to });
			},
			puff: (x, y, z, o) => env.particles.spawnPuff(x, y, z, o.color, o.n),
			blast: (x, y, z, radius) => {
				env.particles.spawnBlast(x, y, z, radius);
				env.audio()?.boomNow(x, y, z); // gate-exempt: a mine cascade cannot silence the treasure blast
			},
			cracks: (key, cells, stage) => {
				if (cells === null) env.cracks.clearGroup(key);
				else env.cracks.setGroup(key, cells, stage);
			},
			clearCracks: (prefix) => env.cracks.clearPrefix(prefix),
		},
		sound: {
			// `to` is accepted and not used here: this module draws what it is given. In multiplayer the link (MpModLink) has already
			// kept only the sounds meant for this player (`decodeFrames(..., forPlayer)`); in solo there is one player.
			play: (pack, name, at, gain, _to) => {
				const audio = env.audio();
				if (audio === null) return;
				const played = name === ENGINE_SOUND ? ENGINE_SOUND : packedName(pack, name);
				if (at === null) audio.local(played, gain);
				else audio.at(played, at.x, at.y, at.z, SOUND_RANGE, gain);
			},
		},
	};

	return {
		ports,
		/**
		 * Gets ready for the packs named: their sounds are registered (and only theirs), and when one declares `mobModels` the mob
		 * renderer is built, once, with every model registered. Call it BEFORE a pack starts, so its `init` can already spawn.
		 * main.ts calls it twice at load: before `createHostFor` (the audio does not exist yet, so only the renderer is built) and again once
		 * the audio is built (the sounds are registered; the renderer part is a no-op: `registerModel` skips a model it holds, the warm-up runs once).
		 * With no such pack on nothing is built.
		 */
		prepare(enabled: readonly string[]): void {
			const on = env.packs.filter((p) => enabled.includes(p.name));
			const audio = env.audio();
			if (audio !== null) {
				audio.clearSynths();
				for (const p of on) if (p.sounds.length > 0) audio.registerSynths(packedSounds(p));
			}
			const withMobs = on.filter((p) => p.mobModels.length > 0);
			if (withMobs.length === 0) return;
			const first = mobs === null;
			mobs ??= env.makeMobs();
			for (const p of withMobs) for (const m of packedModels(p)) mobs.registerModel(m);
			if (first) env.warm(mobs);
		},
		/** Every frame, paused or not (the renderer keeps its own game clock and stops it while paused). */
		update(dtMs: number, paused: boolean, renderX: (x: number) => number): void {
			mobs?.update(dtMs, paused, renderX);
		},
		/** True once the renderer exists. */
		built: (): boolean => mobs !== null,
		/** The world ends: the renderer frees its geometry, materials and textures. */
		dispose(): void {
			mobs?.dispose();
			mobs = null;
			owner.clear();
		},
	};
}

export type ModDrawing = ReturnType<typeof createModDrawing>;
