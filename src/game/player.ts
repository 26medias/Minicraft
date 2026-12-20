import * as THREE from 'three';
import type { World } from '../engine/world/world';
import { moveWithCollisions } from '../engine/physics/collision';
import type { BlockId } from '../data/blocks.data';
import { isLiquid } from '../data/blocks.data';
import type { Inventory, PlayerTools } from '../data/crafting.data';
import type { EarnMark, EarnQuests, EarnStats } from '../persistence/adapter';
import { GRAVITY, JUMP_SPEED, MIN_BOUNCE_VY, padResponse, padUnderFeet } from './pads';
import { flyBoost } from '../engine/world/planet-view';
import { EYE_HEIGHT, FLY_SPEED, FLY_TIER_DEFAULT, WALK_SPEED } from './player-constants';
import { findSafeSpawn, sanitizeSpawn, VOID_FLOOR_Y } from './safe-spawn';

// Spawn safety lives in a three-free module (shared with the bot SDK); re-exported so every importer is unchanged.
export { findSafeSpawn, sanitizeSpawn, skyCeilingY, VOID_FLOOR_Y } from './safe-spawn';

const SIZE: [number, number, number] = [0.6, 1.8, 0.6];
const MAX_STEP = 0.4; // max displacement per physics sub-step (blocks)
const FLY_TIER_MIN = 1;
const FLY_TIER_MAX = 5;

export type TouchInput = {
	stick: { x: number; y: number };
	jump: boolean;
	jumpPressed: boolean;
	sneak: boolean;
};

export type Keys = {
	touch?: TouchInput;
	forward: boolean;
	back: boolean;
	left: boolean;
	right: boolean;
	jump: boolean;
	/** Shift (toys spec §4): stops pads. Optional so every existing Keys literal stays valid; absent = not held. */
	sneak?: boolean;
};

export class Player {
	position: [number, number, number];
	vy = 0;
	grounded = false;
	hotbar: BlockId[] = [];
	selected = 0;
	/** Crafting counts by block name; replaced from the save by resolvePlayerExtras. */
	inventory: Inventory = {};
	/** Owned and equipped pickaxe tiers; 0 (the hand) is always owned. */
	tools: PlayerTools = { owned: [0], equipped: 0 };
	/** Learned research ids (mod system spec §5); replaced from the save by resolvePlayerExtras. Unknown ids are kept. */
	research: Set<string> = new Set();
	/**
	 * The solo treasure (mod system spec §8): undefined = never granted, null = granted and not placed, a cell = placed.
	 * Loaded from the save by main.ts; the grant and the place/mine hooks are S7's.
	 */
	treasure: { x: number; y: number; z: number } | null | undefined = undefined;
	/** Earn fields (earn-every-block spec §5): undefined = the world never had one. Loaded by main.ts, saved by playerSave. */
	stats: EarnStats | undefined = undefined;
	stickers: string[] | undefined = undefined;
	quests: EarnQuests | undefined = undefined;
	earn: EarnMark | undefined = undefined;
	flying = false;
	flySpeedTier = FLY_TIER_DEFAULT;
	swimming = false;
	/**
	 * Toys spec §3.2: the column (x, z) of the Launch Pad that last threw him, or null when armed. It re-arms once
	 * his feet leave that column, so landing back on the pad does not throw him again. Not saved: a load starts armed.
	 */
	launchedFrom: [number, number] | null = null;
	/** Planet spec §C4: the y clamp; null = skyCeilingY(height). Set by main.ts on wrap worlds with far land on. */
	ceiling: number | null = null;
	/** Planet worlds with far land on: flying up and down is boosted with altitude, a shallow glide barely (never sideways). */
	planetBoost = false;
	readonly height: number;

	constructor(spawn: [number, number, number], height = 64) {
		this.height = height;
		this.position = sanitizeSpawn(spawn, height);
	}

	eyePosition(): [number, number, number] {
		return [this.position[0], this.position[1] + EYE_HEIGHT, this.position[2]];
	}

	toggleFly() {
		this.flying = !this.flying;
		this.vy = 0;
	}

	adjustFlySpeed(delta: number) {
		if (!this.flying) return;
		this.flySpeedTier = Math.max(
			FLY_TIER_MIN,
			Math.min(FLY_TIER_MAX, this.flySpeedTier + delta),
		);
	}

	update(dt: number, world: World, keys: Keys, forward: THREE.Vector3, right: THREE.Vector3) {
		// Tall worlds have unbreakable bedrock at y 0, so below it there is no way back up: put the player
		// on the surface of his column. Old 64-high worlds keep their void (he flies back up through his hole).
		if (world.height === 256 && this.position[1] < 0) {
			this.position = findSafeSpawn(world, [this.position[0], world.height - 1, this.position[2]]);
			this.vy = 0;
		}
		// Swim state (from Task 18) — keep this at the top so downstream logic sees it.
		const eye = this.eyePosition();
		const eyeBlock = world.getBlock(Math.floor(eye[0]), Math.floor(eye[1]), Math.floor(eye[2]));
		this.swimming = isLiquid(eyeBlock);

		const feetBlock = world.getBlock(
			Math.floor(this.position[0]),
			Math.floor(this.position[1]),
			Math.floor(this.position[2]),
		);
		const feetInLiquid = isLiquid(feetBlock);
		// Launch Pad re-arm: his feet have left the column of the pad that threw him.
		const lf = this.launchedFrom;
		if (lf && (Math.floor(this.position[0]) !== lf[0] || Math.floor(this.position[2]) !== lf[1])) this.launchedFrom = null;

		// Prefer the keyboard when both devices are active. Keep the stick's partial deflection
		// after normalizing the direction, including when the camera is pitched down on foot.
		const touch = keys.touch;
		const jump = keys.jump || !!touch?.jump || !!touch?.jumpPressed;
		if (touch) touch.jumpPressed = false; // even a tap between two frames gets one tick
		const sneak = keys.sneak === true || !!touch?.sneak;
		const keyboard = keys.forward || keys.back || keys.left || keys.right;
		const strafe = keyboard ? Number(keys.right) - Number(keys.left) : touch?.stick.x ?? 0;
		const ahead = keyboard ? Number(keys.forward) - Number(keys.back) : -(touch?.stick.y ?? 0);
		const amount = Math.min(1, Math.hypot(strafe, ahead));
		// On foot, project the look direction onto the ground before adding analog strafe.
		const in3D = this.flying || this.swimming;
		const flat = !keyboard && !in3D ? Math.hypot(forward.x, forward.z) || 1 : 1;
		let ix = forward.x / flat * ahead + right.x * strafe;
		let iy = in3D ? forward.y * ahead : 0;
		let iz = forward.z / flat * ahead + right.z * strafe;
		const mag = Math.hypot(ix, iy, iz);
		if (mag > 0) {
			ix = ix / mag * amount;
			iy = iy / mag * amount;
			iz = iz / mag * amount;
		}

		let speed: number;
		// FLY_SPEED at the default tier, scaled by the tier (exactly WALK_SPEED × tier for the integer tiers).
		if (this.flying) speed = (FLY_SPEED * this.flySpeedTier) / FLY_TIER_DEFAULT;
		else if (this.swimming) speed = WALK_SPEED * 0.6;
		else speed = WALK_SPEED;

		const vx = ix * speed * dt;
		const vz = iz * speed * dt;

		let vyStep: number;
		if (this.flying || this.swimming) {
			this.vy = iy * speed * (this.flying && this.planetBoost ? flyBoost(this.position[1], iy) : 1); // cursor-driven vertical; no gravity
			vyStep = this.vy * dt;
		} else {
			this.vy -= GRAVITY * dt;
			if (jump && (this.grounded || feetInLiquid)) this.vy = JUMP_SPEED;
			// Launch Pad: after the jump line, so a held jump cannot overwrite the launch.
			if (this.grounded && this.launchedFrom === null && padUnderFeet(world, this.position) === 'launch') {
				const up = padResponse(0, 'launch', jump, sneak);
				if (up > 0) {
					this.vy = up;
					this.launchedFrom = [Math.floor(this.position[0]), Math.floor(this.position[2])];
				}
			}
			vyStep = this.vy * dt;
		}

		const disp = Math.max(Math.abs(vx), Math.abs(vyStep), Math.abs(vz));
		const steps = Math.max(1, Math.ceil(disp / MAX_STEP));
		const sx = vx / steps,
			sy = vyStep / steps,
			sz = vz / steps;
		// Toys spec §3.1: the speed he lands with, read before collision zeroes it.
		const landingVy = this.vy;
		let grounded = false;
		for (let i = 0; i < steps; i++) {
			const r = moveWithCollisions(world, this.position, SIZE, [sx, sy, sz]);
			this.position = r.position;
			grounded = grounded || r.grounded;
			if (r.vy === 0) this.vy = 0;
			if (r.vx === 0 && r.vz === 0 && r.vy === 0) break;
		}
		// Slime Pad: a real landing bounces. Not grounded, so next frame's jump line cannot overwrite the bounce
		// (gate 1 measured a 19.7 bounce cut to 8.0). A soft landing, or sneak, leaves him standing.
		if (!this.flying && !this.swimming && grounded && landingVy < -MIN_BOUNCE_VY && padUnderFeet(world, this.position) === 'slime') {
			const up = padResponse(landingVy, 'slime', jump, sneak);
			if (up > 0) {
				this.vy = up;
				grounded = false;
			}
		}

		// Keep the player inside the world: z and y are clamped; on a wrap world x wraps. Leaving it
		// horizontally means there is no ground to land on, which is how an endless fall starts.
		const [cx, cy, cz] = sanitizeSpawn(this.position, world.height, { wraps: world.wraps, ceiling: this.ceiling ?? undefined });
		if (cy !== this.position[1]) {
			// Landing on the void floor or bumping the ceiling cancels vertical speed,
			// so the player rests there rather than accumulating velocity.
			this.vy = 0;
			if (cy === VOID_FLOOR_Y) grounded = true;
		}
		this.position = [cx, cy, cz];

		this.grounded = grounded;
	}
}
