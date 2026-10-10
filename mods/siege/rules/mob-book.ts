/**
 * The live mobs of one siege (spec B 6 and 8). One place holds them: the mob AI adds, moves and removes, the defences read
 * and hurt. The engine only draws a pose (`api.mobs`); everything the rules know about a mob (hp, wave, gate) lives here.
 * Positions are the FEET of the mob, with a canonical x.
 */
import type { ModApi } from '../../../src/mods/types';
import type { MobDef } from '../mobs';

export type Mob = {
	/** The engine id from `api.mobs.spawn`. */
	id: number;
	def: MobDef;
	x: number; y: number; z: number;
	yaw: number;
	hp: number;
	/** The wave number it belongs to (1 for the first wave). */
	wave: number;
	/** The gate it came from. */
	gate: number;
};

export type BookApi = Pick<ModApi, 'mobs' | 'canonX'>;

export class MobBook {
	private readonly byId = new Map<number, Mob>();
	private list: Mob[] = [];
	private dirty = false;

	constructor(private readonly api: BookApi) {}

	/** Spawns a mob; null when the engine refuses (box cap, no renderer). */
	add(def: MobDef, x: number, y: number, z: number, yaw: number, wave: number, gate: number): Mob | null {
		const cx = this.api.canonX(x);
		const id = this.api.mobs.spawn(def.model, cx, y, z, { yaw });
		if (id < 0) return null;
		const mob: Mob = { id, def, x: cx, y, z, yaw, hp: def.hp, wave, gate };
		this.byId.set(id, mob);
		this.dirty = true;
		return mob;
	}

	get(id: number): Mob | undefined {
		return this.byId.get(id);
	}

	/** The live mobs in the order they were added. Do not keep the array across ticks. */
	all(): readonly Mob[] {
		if (this.dirty) {
			this.list = [...this.byId.values()];
			this.dirty = false;
		}
		return this.list;
	}

	count(): number {
		return this.byId.size;
	}

	move(mob: Mob, x: number, y: number, z: number, yaw: number): void {
		mob.x = this.api.canonX(x);
		mob.y = y;
		mob.z = z;
		mob.yaw = yaw;
		this.api.mobs.move(mob.id, mob.x, y, z, yaw);
	}

	/**
	 * Takes `amount` hit points. A mob that is still alive flashes; a mob at 0 is removed with a puff and `killed` is true:
	 * the caller gives the drop. An unknown id (already gone) returns null.
	 */
	hurt(id: number, amount: number): { mob: Mob; killed: boolean } | null {
		const mob = this.byId.get(id);
		if (!mob) return null;
		mob.hp -= amount;
		if (mob.hp > 0) {
			this.api.mobs.hurt(id);
			return { mob, killed: false };
		}
		this.remove(id, 'puff');
		return { mob, killed: true };
	}

	remove(id: number, how: 'puff' | 'silent'): void {
		if (!this.byId.delete(id)) return;
		this.dirty = true;
		this.api.mobs.remove(id, how);
	}

	/** Removes every mob without a puff (the wave is over, the pack is off). */
	clear(): void {
		this.byId.clear();
		this.dirty = true;
		this.api.mobs.clear();
	}
}
