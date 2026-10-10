import type { MobBoxRole } from '../../mods/types';

/**
 * Mob role animation (siege spec §4): pure, no three. Everything derives from how far the mob was drawn to move,
 * so rules code sends poses and nothing else. A walking mob swings its limbs by role; a still one stands.
 * Angles are rotations about the limb pivot's x axis, radians; positive swings the limb forward (towards -z).
 */

/** Walk-cycle radians per block walked: one full leg cycle every ~2 blocks. */
export const STRIDE = 3.2;
/** Blocks per second at which the swing reaches full size (zombie 1.4 is a little over half, runner 2.4 nearly full). */
export const FULL_SWING_SPEED = 2.5;
/** A displacement bigger than this in one step is a teleport or a snap: it does not walk. */
export const MAX_STEP_BLOCKS = 2;

const LEG_SWING = 0.9;
const ARM_SWING = 0.7;
const INSECT_SWING = 0.6;
/** How far (blocks, before the model scale) the body and head dip at the widest part of a stride. */
const BOB = 0.03;

export type MobAnim = { phase: number; amount: number };

export function newMobAnim(): MobAnim {
	return { phase: 0, amount: 0 };
}

/** Advances the walk from `dist` blocks moved in `dt` seconds. */
export function stepMobAnim(s: MobAnim, dist: number, dt: number): void {
	if (!(dt > 0)) return;
	if (dist > MAX_STEP_BLOCKS) { s.amount = 0; return; }
	const target = Math.min(1, dist / dt / FULL_SWING_SPEED);
	s.amount += (target - s.amount) * (1 - Math.pow(0.6, 20 * dt));
	s.phase += dist * STRIDE;
}

/** `leg0..leg5`: even ones swing together, odd ones in opposition (two alternating tripods). */
function legIndex(role: MobBoxRole): number {
	return role.startsWith('leg') && role.length === 4 ? Number(role[3]) : -1;
}

/** The x rotation of a limb role; 0 for every other role. */
export function limbAngle(role: MobBoxRole, s: MobAnim): number {
	const a = s.amount;
	switch (role) {
		case 'legL': return Math.cos(s.phase) * LEG_SWING * a;
		case 'legR': return Math.cos(s.phase + Math.PI) * LEG_SWING * a;
		case 'armL': return Math.cos(s.phase + Math.PI) * ARM_SWING * a;
		case 'armR': return Math.cos(s.phase) * ARM_SWING * a;
		default: {
			const i = legIndex(role);
			if (i < 0) return 0;
			return Math.cos(s.phase + (i % 2 === 0 ? 0 : Math.PI)) * INSECT_SWING * a;
		}
	}
}

/** The vertical dip (blocks, <= 0) of the body and head; 0 for every other role. */
export function bodyBob(role: MobBoxRole, s: MobAnim): number {
	if (role !== 'body' && role !== 'head') return 0;
	return -Math.abs(Math.cos(s.phase)) * BOB * s.amount;
}
