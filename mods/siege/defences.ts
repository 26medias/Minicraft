/**
 * The five defences as data (spec B 5.2). The numbers come from `tuning.ts`; this file only says what each kind does.
 * `defenceDefs(tuning)` builds the rows from a resolved tuning, so a test or an override changes them in one place.
 * The `block` of a row is the pack block (its first id is the item; the other facings and the empty variants share the row).
 */
import type { Tuning } from './tuning';

export type DefenceDef = {
	block: string;
	label: string;
	trigger:
		| { kind: 'touch' }
		| { kind: 'distance'; range: number; needLine?: boolean }
		/** `vertical`: how many blocks above or below the defence a target may be (the cone is in yaw only). */
		| { kind: 'sight'; range: number; coneDeg: number; vertical: number };
	aim: { kind: 'none' } | { kind: 'fixed' } | { kind: 'auto' };
	payload:
		| { kind: 'projectile'; damage: number; speed: number; look: string; splash?: number; arc?: number }
		| { kind: 'blast'; radius: number; damage: number; selfDestruct?: boolean };
	/** Shots per minute; 0 = no cooldown (the mine). */
	rate: number;
	/** Shots in a full defence; 0 = unlimited. */
	ammo: number;
	targets: readonly ('ground' | 'air')[];
};

/** The block names of the defences, in the order the Defence tab and the tracked index use. */
export const DEFENCE_BLOCKS = ['berry_turret', 'pebble_shooter', 'pop_mine', 'arc_cannon', 'big_berry_turret'] as const;
export type DefenceBlock = (typeof DEFENCE_BLOCKS)[number];

export function defenceDefs(t: Tuning): readonly DefenceDef[] {
	const d = t.defences;
	return [
		{
			block: 'berry_turret', label: 'Berry Turret',
			/** A lobbed berry: it flies over a ridge, so no line is needed (a playtest: the turret went blind behind a hill). */
			trigger: { kind: 'distance', range: d.berry_turret.range, needLine: false },
			aim: { kind: 'auto' },
			payload: { kind: 'projectile', damage: d.berry_turret.damage, speed: d.berry_turret.shotSpeed, look: 'berry' },
			rate: d.berry_turret.rate, ammo: d.berry_turret.ammo, targets: ['ground'],
		},
		{
			block: 'pebble_shooter', label: 'Pebble Shooter',
			trigger: { kind: 'sight', range: d.pebble_shooter.range, coneDeg: d.pebble_shooter.coneDeg, vertical: d.pebble_shooter.vertical },
			aim: { kind: 'fixed' },
			payload: { kind: 'projectile', damage: d.pebble_shooter.damage, speed: d.pebble_shooter.shotSpeed, look: 'pebble' },
			rate: d.pebble_shooter.rate, ammo: d.pebble_shooter.ammo, targets: ['ground'],
		},
		{
			block: 'pop_mine', label: 'Pop Mine',
			trigger: { kind: 'touch' },
			aim: { kind: 'none' },
			payload: { kind: 'blast', radius: d.pop_mine.radius, damage: d.pop_mine.damage, selfDestruct: true },
			rate: 0, ammo: d.pop_mine.ammo, targets: ['ground'],
		},
		{
			block: 'arc_cannon', label: 'Arc Cannon',
			trigger: { kind: 'distance', range: d.arc_cannon.range, needLine: false },
			aim: { kind: 'auto' },
			payload: { kind: 'projectile', damage: d.arc_cannon.damage, speed: d.arc_cannon.shotSpeed, look: 'ball', splash: d.arc_cannon.splash, arc: d.arc_cannon.arc },
			rate: d.arc_cannon.rate, ammo: d.arc_cannon.ammo, targets: ['ground'],
		},
		{
			block: 'big_berry_turret', label: 'Big Berry Turret',
			trigger: { kind: 'distance', range: d.big_berry_turret.range, needLine: true },
			aim: { kind: 'auto' },
			payload: { kind: 'projectile', damage: d.big_berry_turret.damage, speed: d.big_berry_turret.shotSpeed, look: 'berry' },
			rate: d.big_berry_turret.rate, ammo: d.big_berry_turret.ammo, targets: ['ground'],
		},
	];
}
