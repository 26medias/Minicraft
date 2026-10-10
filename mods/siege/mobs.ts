/**
 * The mobs as data (spec B 5.3). The numbers come from `tuning.ts`; `mobDefs(tuning)` builds the rows from a resolved tuning.
 * `model` names a row of the pack's `mobModels`; `drop` is a block of the pack that is an item only.
 * Move kinds `digger` and `flyer` are reserved for the follow-up pack rows (the navigator knows `walker` and `climber`).
 */
import type { Tuning } from './tuning';

export type MobMove = 'walker' | 'climber' | 'digger' | 'flyer';
export type MobDef = {
	name: string;
	label: string;
	model: string;
	move: MobMove;
	hp: number;
	/** Blocks per second. */
	speed: number;
	/** The research level from which this kind joins a wave. */
	fromLevel: number;
	/** Weight among the kinds a wave may use. */
	weight: number;
	/** Cells of head room: the standable test uses it. */
	height: number;
	drop: { item: string; label: string; count: number };
};

export function mobDefs(t: Tuning): readonly MobDef[] {
	const m = t.mobs;
	return [
		{ name: 'zombie', label: 'Zombie', model: 'zombie', move: 'walker', ...m.zombie, drop: { item: 'bone', label: 'Bone', count: 1 } },
		{ name: 'runner', label: 'Runner', model: 'runner', move: 'walker', ...m.runner, drop: { item: 'bone', label: 'Bone', count: 1 } },
		{ name: 'crawler', label: 'Crawler', model: 'crawler', move: 'climber', ...m.crawler, drop: { item: 'string', label: 'String', count: 1 } },
	];
}
